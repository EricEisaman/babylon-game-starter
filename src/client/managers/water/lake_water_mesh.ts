import { Constants, Mesh, RawTexture, Texture, VertexData } from '@babylonjs/core';

import { center, clamp, level, smooth, width, ZMAX, ZMIN } from '../terrain/lake_world';

import type { Scene } from '../../types/babylon_types';

// Mesh extends this far past width(z) so edges bury under the bank.
const SHORELINE_OVERHANG = 1.05;

// lake-ref/src/swash.js: pack the outer columns toward the shoreline.
function waterColumn(i: number, n: number, w: number, z: number): number {
  const outer = w + SHORELINE_OVERHANG;
  const p = ((2 * i) / n - 1) * outer;
  if (z <= 160) return p;
  const step = (2 * outer) / n;
  const strength = 0.79 * smooth(160, 188, z) * smooth(0.35, 1.13, step);
  const d = outer - Math.abs(p);
  const t = clamp(1 - d / Math.min(0.75 * outer, Math.max(10, 8 * step)), 0, 1);
  return p + Math.sign(p) * strength * d * t * t;
}

// Lake reaches from water.js, plus river reaches below z=96.
const reaches = [
  { begin: 160, end: 202, spacing: 0.217, tiles: 4, columns: 144 },
  { begin: 202, end: 250, spacing: 0.331, tiles: 3, columns: 144 },
  { begin: 250, end: 328, spacing: 1.1, tiles: 1, columns: 144 },
  { begin: 96, end: 160, spacing: 0.43, tiles: 1, columns: 144 },
  // The channel bed stays below level(z) from z=96 down to the south
  // closure near z=-230, so the mesh follows it to z=-236 and buries the
  // end under rising terrain, same as the north end at z=328. Columns
  // scale down with channel width. The falls reach spans LIP..TOE with
  // fine spacing to follow the 12 m drop over 4 m.
  { begin: -32, end: 96, spacing: 0.43, tiles: 1, columns: 48 },
  { begin: -40, end: -32, spacing: 0.1, tiles: 1, columns: 48 },
  { begin: -236, end: -40, spacing: 0.8, tiles: 1, columns: 48 }
] as const;

export interface LakeWaterProfile {
  texture: BABYLON.RawTexture;
  zMin: number;
  zMax: number;
  count: number;
}

/**
 * Water volume profile along z for volumetric underwater fog: surface
 * level, channel center, and half width including shoreline overhang,
 * sampled at the finest reach spacing so the falls drop stays sharp.
 * Same footprint and height the mesh and surfaceAt use, minus wave
 * displacement. Nearest sampling; the shader interpolates manually
 * because float linear filtering is not universally available.
 */
export function createLakeWaterProfile(scene: Scene): LakeWaterProfile {
  const zMin = Math.min(...reaches.map((reach) => reach.begin));
  const zMax = Math.max(...reaches.map((reach) => reach.end));
  const spacing = Math.min(...reaches.map((reach) => reach.spacing));
  const count = Math.ceil((zMax - zMin) / spacing) + 1;
  const data = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const z = zMin + ((zMax - zMin) * i) / (count - 1);
    data[i * 4] = level(z);
    data[i * 4 + 1] = center(z);
    data[i * 4 + 2] = width(z) + SHORELINE_OVERHANG;
    data[i * 4 + 3] = 1;
  }
  const texture = RawTexture.CreateRGBATexture(
    data,
    count,
    1,
    scene,
    false,
    false,
    Texture.NEAREST_SAMPLINGMODE,
    Constants.TEXTURETYPE_FLOAT
  );
  texture.wrapU = Texture.CLAMP_ADDRESSMODE;
  texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  return { texture, zMin, zMax, count };
}

export function sampleLakeWaterMeshHeight(
  x: number,
  z: number,
  displacement: (x: number, z: number) => number
): number | null {
  const reach = reaches.find((item) => z >= item.begin && z <= item.end);
  if (!reach) return null;
  const columns: number = reach.columns;
  const rows = Math.ceil((reach.end - reach.begin) / reach.spacing);
  const row = Math.min(
    rows - 1,
    Math.floor(((z - reach.begin) * rows) / (reach.end - reach.begin))
  );
  const z0 = reach.begin + ((reach.end - reach.begin) * row) / rows;
  const z1 = reach.begin + ((reach.end - reach.begin) * (row + 1)) / rows;
  const t = (z - z0) / (z1 - z0);
  const columnX = (i: number, rowZ: number) =>
    center(rowZ) + waterColumn(i, columns, width(rowZ), rowZ);
  const atZ = (i: number) => columnX(i, z0) * (1 - t) + columnX(i, z1) * t;
  if (x < atZ(0) || x > atZ(columns)) return null;
  let low = 0,
    high = columns;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (atZ(mid) <= x) low = mid;
    else high = mid;
  }
  const x00 = columnX(low, z0),
    x10 = columnX(low + 1, z0);
  const x01 = columnX(low, z1),
    x11 = columnX(low + 1, z1);
  const boundary = x10 * (1 - t) + x01 * t;
  let points: [number, number][];
  if (x <= boundary)
    points = [
      [x00, z0],
      [x10, z0],
      [x01, z1]
    ];
  else
    points = [
      [x01, z1],
      [x10, z0],
      [x11, z1]
    ];
  const [[ax, az], [bx, bz], [cx, cz]] = points as [
    [number, number],
    [number, number],
    [number, number]
  ];
  const denominator = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
  const a = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / denominator;
  const b = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / denominator;
  const height = (px: number, pz: number) => level(pz) + displacement(px, pz);
  return a * height(ax, az) + b * height(bx, bz) + (1 - a - b) * height(cx, cz);
}

export function createLakeWaterMesh(scene: Scene): BABYLON.Mesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (const { begin, end, spacing, tiles, columns } of reaches) {
    const rows = Math.ceil((end - begin) / spacing);
    const span = columns / tiles;
    for (let first = 0; first < columns; first += span) {
      const base = positions.length / 3;
      const stride = span + 1;
      for (let j = 0; j <= rows; j++) {
        const z = begin + ((end - begin) * j) / rows;
        const x0 = center(z);
        const w = width(z);
        const y = level(z);
        for (let i = 0; i <= span; i++) {
          const dx = waterColumn(first + i, columns, w, z);
          positions.push(x0 + dx, y, z);
          normals.push(0, 1, 0);
          uvs.push(0.5 + (0.5 * dx) / w, (z - ZMIN) / (ZMAX - ZMIN));
        }
      }
      for (let band = 0; band < rows; band += 4) {
        for (let x = 0; x < span; x++) {
          for (let z = band; z < Math.min(rows, band + 4); z++) {
            const v = base + z * stride + x;
            // Babylon's front-face winding is the reverse of Three.js.
            indices.push(v, v + 1, v + stride, v + stride, v + 1, v + stride + 1);
          }
        }
      }
    }
  }

  const data = new VertexData();
  data.positions = positions;
  data.normals = normals;
  data.uvs = uvs;
  data.indices = indices;
  const mesh = new Mesh('lakeWater', scene);
  data.applyToMesh(mesh);
  mesh.receiveShadows = true;
  mesh.metadata = { waterMeshType: 'lakeReach', waterShaderId: 'lake' };
  return mesh;
}
