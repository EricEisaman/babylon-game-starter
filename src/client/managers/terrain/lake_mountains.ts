// Ported from sigma-water @ 833ee57
// packages/sigma-water-core/src/lib/lake/LakeMountains.ts

import { Color3, Mesh, VertexData } from '@babylonjs/core';

import { noise, smooth } from './lake_world';
import { createTerrainMaterial } from './terrain_material';

import type { Scene } from '../../types/babylon_types';
import type { ResolvedTerrainTextures } from '../../types/terrain';

const { abs, cos, max, min, pow, sin, PI } = Math;
const TAU = 2 * PI;
type Crown = (x: number, z: number, height: number) => number;

function bevel(a: number, b: number, radius: number): number {
  const overlap = max(0, radius - abs(a - b));
  return min(a, b) - (overlap * overlap) / (4 * radius);
}

// Adapted from Sierra Water's makeMassifs.
export function createLakeMountains(scene: Scene, textures: ResolvedTerrainTextures): BABYLON.Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];

  const headwall: Crown = (x, z) => {
    const p = x + 0.16 * (z + 257);
    const cleft = 1 - smooth(0, 3.8, abs(p + 14));
    return (
      130.4 -
      0.17 * (p + 16) +
      0.081 * (z + 259) -
      3.8 * cleft -
      14.3 * (1 - smooth(-40, -34, p)) -
      4.4 * smooth(9, 17, p) -
      12.4 * smooth(17, 21, p) -
      4.5 * smooth(41, 45, p) +
      6.8 * smooth(47, 56, p)
    );
  };
  const westRim: Crown = (x, z) => {
    const p = x - 0.2 * (z - 391);
    return (
      77.3 +
      0.101 * (p + 92) -
      0.079 * (z - 390) -
      10.4 * smooth(-89, -83, p) -
      11.7 * smooth(-70, -65, p) +
      0.21 * (p + 100) * (1 - smooth(-119, -96, p)) -
      2.6 * (1 - smooth(0, 3.1, abs(p + 95)))
    );
  };
  const eastRim: Crown = (x, z) => {
    const p = x + 0.16 * (z - 390);
    return (
      70 +
      0.184 * (p - 48) -
      0.083 * (z - 398) -
      13.3 * (1 - smooth(24, 29, p)) -
      5.4 * smooth(60, 66, p) -
      6.2 * (1 - smooth(0, 3.1, abs(p - 46)))
    );
  };
  const valleyShoulder: Crown = (x, z, h) => {
    const p = abs(x) - 0.31 * (z - 141);
    return (
      h -
      5 +
      0.12 * (p - 135) +
      0.046 * (z - 125) -
      12 * (1 - smooth(108, 114, p)) -
      5 * (1 - smooth(0, 6, abs(p - 146))) -
      7.2 * (1 - smooth(0.7, 6.2, abs(p - 114)))
    );
  };
  const easternSpur: Crown = (x, z, h) => {
    const p = x - 0.17 * (z - 308);
    return (
      h -
      3 +
      0.18 * (p - 158) +
      0.085 * (z - 276) -
      9 * smooth(162, 174, p) -
      7.1 * (1 - smooth(0, 8, abs(p - 135)))
    );
  };

  function massif(
    x: number,
    z: number,
    rx: number,
    rz: number,
    h: number,
    angle: number,
    cap: number,
    segments: number,
    rows: number,
    cut: number,
    fin = 0,
    crown?: Crown
  ): void {
    const start = positions.length / 3;
    const stride = segments + 1;
    const sa = sin(angle),
      ca = cos(angle);
    for (let j = 0; j <= rows; j++) {
      const t = 1 - pow(1 - j / rows, 1.33);
      const shoulder = pow(max(0.000001, 1 - pow(t, cap)), 1 / cap);
      const r = shoulder * (1 - 0.31 * smooth(0, 0.45, t) - 0.11 * t);
      for (let i = 0; i <= segments; i++) {
        const a = (i / segments) * TAU,
          u = cos(a),
          v = sin(a);
        const col =
          0.55 * noise(u * 5.1 + x + t * 0.4, v * 5 + z + t * 0.34) +
          0.27 * noise(u * 13 + z + t, v * 16 + x + t);
        const block = noise(u * 8.3 + x + 2 * t, v * 8.2 + z + 6 * t);
        const ripple = noise(u * 21 + x + 4 * t, v * 22 + z + 17 * t);
        const grooves = pow(1 - abs(noise(u * 8.35 + z + t * 0.78, v * 7.7 + x + t * 0.28)), 4);
        const erosion = 1 - smooth(0.56, 1, t);
        const w =
          r *
          (1 +
            (0.247 * col + 0.092 * block + 0.035 * ripple - 0.096 * grooves) *
              (0.25 + 0.75 * erosion + 0.54 * abs(fin)));
        let dx = rx * (u * w + t * (0.15 + 0.26 * fin));
        if (fin > 0) dx = bevel(dx, rx * (0.9 - 0.43 * t + 0.042 * col), 0.78);
        const face =
          cut * (1 - 0.44 * t) +
          col * 0.117 +
          0.019 * block -
          0.039 * grooves +
          0.2 * (1 - smooth(0, 0.37, t));
        const dz = rz * (bevel(v * w, face, 0.071) - t * 0.05);
        const rake = u * w * (0.16 * sa + 0.11 + 0.31 * fin) + v * w * 0.056;
        const flake = abs(fin) * w * (0.09 * col - 0.062 * grooves) * t;
        let y =
          -14 +
          (h + 14) *
            (t + ((block * 0.025 + ripple * 0.011) * erosion + rake + flake) * smooth(0, 0.28, t));
        if (fin > 0) {
          const cleft = 1 - smooth(0.3, 1.48, abs(dx - rx * 0.32 - 0.19 * dz));
          const crest =
            h - 4.8 + 0.21 * dx - 0.28 * dz + 1.4 * noise(dx * 0.21, dz * 0.19) - 4.2 * cleft;
          y = bevel(y, crest, 0.56);
        }
        const wx = x + dx * ca + dz * sa,
          wz = z - dx * sa + dz * ca;
        const shelf = noise(wx * 0.045 + wz * 0.012 - y * 0.005, wz * 0.051 + y * 0.013);
        const split = 1 - smooth(0.014, 0.22, abs(shelf));
        const relief = smooth(0.19, 0.58, t) * (1 - smooth(0.84, 1, t));
        const band =
          1 - smooth(0.03, 0.22, abs(noise(wx * 0.024 + y * 0.003, y * 0.053 + wz * 0.021)));
        const gorge = split * (0.28 + 0.72 * relief);
        if (crown) {
          const roof =
            crown(wx, wz, h) +
            1.79 * noise(0.093 * wx, 0.081 * wz) +
            1.29 * noise(0.207 * wx, 0.224 * wz);
          y = bevel(y + 0.62 * min(0, roof - h) * smooth(0.18, 1, t), roof, 0.96);
        }
        y +=
          relief * (1.86 * shelf - 1.07 * band) +
          smooth(0.74, 0.985, t) * (0.63 * noise(wx * 0.61, wz * 0.61) - 1.24 * split);
        const step = relief * (1.37 * band + 1.35 * shelf - 3.43 * gorge);
        positions.push(wx + step * (u * ca + v * sa), y, wz + step * (v * ca - u * sa));
        uvs.push((a * (rx + rz)) / 32, y / 8);
        const shade = Math.max(
          0.38,
          Math.min(
            1,
            (0.64 + 0.36 * smooth(0.08, 0.77, t)) *
              (1 + 0.48 * col - 0.54 * grooves) *
              (1 - 0.4 * gorge - 0.18 * band * relief)
          )
        );
        colors.push(shade, shade, shade, 1);
        if (j > 0 && i < segments) {
          const k = start + j * stride + i;
          indices.push(k - stride, k + 1 - stride, k, k + 1 - stride, k + 1, k);
        }
      }
      const top = start + rows * stride;
      for (let i = 1; i < segments - 1; i++) indices.push(top, top + i, top + i + 1);
    }
  }

  massif(-13, -282, 138, 159, 141, -0.43, 4.6, 121, 42, 0.205, 0, headwall);
  massif(-154, -194, 115, 115, 92, 0.64, 3.62, 74, 28, 0.32);
  massif(-124, -367, 157, 128, 151, 0.31, 1.79, 80, 36, 0.49);
  massif(-103, -311, 98, 118, 122, 0.29, 2.23, 58, 32, 0.63);
  massif(148, -151, 112, 116, 79, -0.7, 3.1, 72, 27, 0.37);
  massif(-114, -51, 66, 83, 66, 0.61, 3.8, 53, 18, 0.55);
  massif(106, -29, 62, 99, 47, -0.75, 3.4, 48, 20, 0.58);
  massif(136, 119, 76, 106, 64, -1.14, 3.4, 66, 13, 0.36, 0, valleyShoulder);
  massif(-130, 126, 98, 102, 74, 1.26, 4.5, 48, 18, 0.32, 0, valleyShoulder);
  massif(-171, 246, 61, 119, 62, 2, 3.3, 42, 18, 0.48);
  massif(193, 278, 105, 156, 92, -2, 3.28, 48, 20, 0.32, 0, easternSpur);
  massif(-152, 416, 151, 97, 63, 3.74, 2.49, 49, 19, 0.24);
  massif(-102, 376, 62, 84, 53, 3.84, 1.82, 34, 14, 0.27, 0.87);
  massif(-79, 396, 39, 52, 89, 3.49, 3.94, 55, 18, 0.36, 0.83, westRim);
  massif(-70, 373, 21, 44, 64, 3.31, 2.5, 32, 14, 0.37, 0.83, westRim);
  massif(103, 429, 103, 125, 73, 2.86, 2.69, 62, 22, 0.229);
  massif(65, 396, 52, 86, 74, 2.39, 3.9, 42, 15, 0.27, -1.03, eastRim);
  massif(36, 414, 24, 62, 78, 2.94, 4.6, 45, 18, 0.34, -1.18, eastRim);
  massif(25, 393, 12, 32, 56, 2.72, 2.5, 27, 13, 0.28, -0.87, eastRim);

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.uvs = uvs;
  data.colors = colors;
  const mesh = new Mesh('lakeGraniteMountains', scene);
  data.applyToMesh(mesh);
  mesh.isPickable = false;
  mesh.material = createTerrainMaterial(scene, 'lakeMountainGranite', {
    baseColor: new Color3(0.24, 0.25, 0.25),
    diffuse: textures.rock,
    snow: textures.snow.explicit ? textures.snow : null,
    bedMode: 'none',
    snowLine: 78,
    pluginUvScale: 0.08
  });
  return mesh;
}
