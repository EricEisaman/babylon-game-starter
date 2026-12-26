// Ported from sigma-water @ 833ee57
// packages/sigma-water-core/src/lib/lake/LakeTerrain.ts

import { Color3, Mesh, VertexBuffer, VertexData } from '@babylonjs/core';

import {
  center,
  level,
  LIP,
  noise,
  smooth,
  terrainHeight,
  TOE,
  width,
  ZMAX,
  ZMIN
} from './lake_world';
import { createTerrainMaterial } from './terrain_material';

import type { Scene } from '../../types/babylon_types';
import type { ResolvedTerrainTextures } from '../../types/terrain';

const bankOffsets = [
  0.34, 0.74, 1.25, 1.9, 2.7, 3.7, 4.9, 6.4, 8, 10, 12.5, 15.5, 19, 23, 28, 34, 42, 53, 65, 80, 98,
  124, 158, 204
];

function bedFraction(v: number, bias: number, weight: number): number {
  return v + (bias - 0.84 * weight * (1 - smooth(0.385, 0.86, v))) * v * (1 - v);
}

// Roots and shoreline objects follow the rendered triangles, not the analytic bed.
export function createTerrainSampler(mesh: BABYLON.Mesh): (x: number, z: number) => number {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (!positions || positions.length === 0) {
    throw new Error('Lake terrain has no vertex positions');
  }
  const p = positions;
  const count = p.length / 3;
  const xAt = (i: number): number => p[i * 3]!;
  const yAt = (i: number): number => p[i * 3 + 1]!;
  const zAt = (i: number): number => p[i * 3 + 2]!;
  let cols = 1;
  while (cols < count && zAt(cols) === zAt(0)) cols++;
  const last = count / cols - 1;

  return (x: number, z: number): number => {
    if (z < zAt(0) || z > zAt(last * cols)) return terrainHeight(x, z);
    let a = 0;
    let b = last;
    while (b - a > 1) {
      const mid = (a + b) >> 1;
      if (zAt(mid * cols) < z) a = mid;
      else b = mid;
    }
    const row = a * cols;
    const t = (z - zAt(row)) / (zAt(row + cols) - zAt(row));
    a = row;
    b = row + cols - 1;
    while (b - a > 1) {
      const mid = (a + b) >> 1;
      if ((1 - t) * xAt(mid) + t * xAt(mid + cols) < x) a = mid;
      else b = mid;
    }
    const sx = t * xAt(a + cols) + (1 - t) * xAt(b);
    const sy = t * yAt(a + cols) + (1 - t) * yAt(b);
    const i = x < sx ? a : a + cols;
    return sy + ((x - sx) * (yAt(i + 1) - yAt(i))) / (xAt(i + 1) - xAt(i));
  };
}

// Static, high-quality bed geometry from lake-ref's makeBed, before erosion.
export function createLakeTerrain(scene: Scene, textures: ResolvedTerrainTextures): BABYLON.Mesh {
  const positions: number[] = [];
  const uvs: number[] = [];
  const stages: number[] = [];
  const indices: number[] = [];
  const half = 22;
  const outer = Math.floor(0.75 * half);
  const inner = outer - 3;
  const side = half + bankOffsets.length;
  const cols = side * 2 + 1;
  let row = 0;
  for (let z = ZMIN - 98; z <= ZMAX + 107;) {
    const x0 = center(z);
    const radius = width(z);
    const ridge = smooth(207, 220, z) * (1 - smooth(246, 258, z));
    const align = smooth(206, 222, z) * (1 - smooth(244, 260, z));
    const bias = 0.59 * smooth(14, 55, radius);
    const limit = radius * bedFraction(outer / half, bias, ridge);
    for (let i = -side; i <= side; i++) {
      const u = bedFraction(Math.abs(i) / half, bias, ridge);
      const distance =
        Math.abs(i) <= half ? radius * u : radius + bankOffsets[Math.abs(i) - half - 1]!;
      let x = x0 + Math.sign(i) * distance;
      const shelf = align > 0 && Math.abs(i) < outer;
      if (shelf) {
        const crest = -6 + 0.25 * (232 - z);
        const k = Math.abs(i);
        const sign = Math.sign(i);
        const fixed = crest + sign * 27;
        const target =
          k <= inner
            ? crest + (sign * 27 * k) / inner
            : fixed + ((x0 + sign * limit - fixed) * (k - inner)) / (outer - inner);
        x += align * (target - x);
      }
      const edge = (shelf ? Math.abs(x - x0) : distance) - radius;
      const swash =
        (1 - smooth(0.08, 0.9, Math.abs(edge))) *
        (0.049 * noise(x * 2.41, z * 1.6) + 0.029 * noise(x * 0.67, z * 0.72));
      const y = terrainHeight(x, z, edge) + swash;
      const k = positions.length / 3;
      positions.push(x, y, z);
      uvs.push(x * 0.38, z * 0.38);
      stages.push(level(z));
      if (i > -side && row > 0) {
        indices.push(k - cols - 1, k - cols, k - 1, k - cols, k, k - 1);
      }
    }
    row++;
    z +=
      z < ZMIN || z > ZMAX
        ? 4.2
        : z > LIP - 1 && z < TOE + 1.2
          ? 0.12
          : z > -52 && z < 88
            ? 0.75
            : z > 160 && z < 216
              ? 0.91
              : z > -125 && z < 175
                ? 1.12
                : z >= 216 && z < 252
                  ? 0.9
                  : 1.8;
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.uvs = uvs;
  const mesh = new Mesh('lakeTerrain', scene);
  data.applyToMesh(mesh);
  mesh.setVerticesData('lakeStage', stages, false, 1);
  mesh.receiveShadows = true;

  // The source's full terrain shading and dynamic erosion are ported separately.
  // Rock and snow blend here only when the entry names those slots; by
  // default rock belongs to the mountains and snow is absent.
  mesh.material = createTerrainMaterial(scene, 'lakeTerrainBase', {
    baseColor: new Color3(0.62, 0.66, 0.57),
    diffuse: textures.ground,
    sand: textures.sand,
    rock: textures.rock.explicit ? textures.rock : null,
    snow: textures.snow.explicit ? textures.snow : null,
    bedMode: 'submerged',
    snowLine: 18
  });
  return mesh;
}
