import { RawTexture, Texture } from '@babylonjs/core';

import type { Scene } from '../../types/babylon_types';

const ATLAS_SIZE = 256;
const ATLAS_PIXEL_COUNT = ATLAS_SIZE * ATLAS_SIZE;

export function buildLakeSurfaceAtlasData(): Uint8Array {
  let seed = 0x719cada;
  const rng = (): number => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const randomTable = (): Float32Array => Float32Array.from({ length: ATLAS_PIXEL_COUNT }, rng);
  const random = randomTable();
  const foamX = randomTable();
  const foamY = randomTable();

  const tile = (x: number, y: number, cells: number, offset: number): number => {
    x *= cells;
    y *= cells;
    const i = Math.floor(x);
    const j = Math.floor(y);
    const wrap = cells - 1;
    const a = (i & wrap) + offset;
    const b = ((i + 1) & wrap) + offset;
    const c = ((j + 1) & wrap) * ATLAS_SIZE;
    const d = j * ATLAS_SIZE;
    x -= i;
    y -= j;
    x *= x * (3 - 2 * x);
    y *= y * (3 - 2 * y);
    return (
      (random[d + a]! * (1 - x) + random[d + b]! * x) * (1 - y) +
      (random[c + a]! * (1 - x) + random[c + b]! * x) * y
    );
  };

  const edge = (x: number, y: number): number => {
    x *= 16;
    y *= 16;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let d1 = 10;
    let d2 = 10;
    for (let j = iy - 1; j <= iy + 1; j += 1) {
      for (let i = ix - 1; i <= ix + 1; i += 1) {
        const p = (i & 15) + (j & 15) * 16;
        const dx = i + foamX[p]! - x;
        const dy = j + foamY[p]! - y;
        const distance = dx * dx + dy * dy;
        d2 = Math.min(d2, Math.max(d1, distance));
        d1 = Math.min(d1, distance);
      }
    }
    return Math.sqrt(d2) - Math.sqrt(d1);
  };

  const data = new Uint8Array(ATLAS_PIXEL_COUNT * 4);
  const height = new Float32Array(ATLAS_PIXEL_COUNT);
  const packed = (value: number): number => Math.min(255, Math.max(0, Math.round(255 * value)));

  for (let i = 0; i < ATLAS_PIXEL_COUNT; i += 1) {
    const u = (i & (ATLAS_SIZE - 1)) / ATLAS_SIZE;
    const v = (i >> 8) / ATLAS_SIZE;
    const x = u + 0.066 * tile(u, v, 8, 0) + 0.012 * tile(u, v, 16, 16);
    const y = v + 0.065 * tile(u, v, 8, 32) + 0.012 * tile(u, v, 16, 48);
    const a = tile(x, y, 4, 60);
    const b = tile(x, y, 8, 64);
    const c = tile(x, y, 16, 72);
    const d = tile(x, y, 32, 88);
    const e = tile(x, y, 64, 120);
    height[i] = 0.43 * b + 0.33 * c + 0.17 * d + 0.07 * e;
    data[4 * i + 2] = packed(a * 0.41 + b * 0.29 + c * 0.19 + d * 0.18 + e * 0.13 - 0.1);
    data[4 * i + 3] = packed(edge(x, y) * 1.64);
  }

  for (let i = 0; i < ATLAS_PIXEL_COUNT; i += 1) {
    const row = i & ~(ATLAS_SIZE - 1);
    const dx =
      height[row + ((i + 1) & (ATLAS_SIZE - 1))]! - height[row + ((i - 1) & (ATLAS_SIZE - 1))]!;
    const dz =
      height[(i + ATLAS_SIZE) & (ATLAS_PIXEL_COUNT - 1)]! -
      height[(i - ATLAS_SIZE) & (ATLAS_PIXEL_COUNT - 1)]!;
    data[4 * i] = packed(0.5 - dx * 3.6);
    data[4 * i + 1] = packed(0.5 - dz * 3.6);
  }

  return data;
}

export function sampleLakeAtlasBlue(data: Uint8Array, u: number, v: number): number {
  const x = (u - Math.floor(u)) * ATLAS_SIZE - 0.5;
  const y = (v - Math.floor(v)) * ATLAS_SIZE - 0.5;
  const i = Math.floor(x),
    j = Math.floor(y);
  const fx = x - i,
    fy = y - j;
  const at = (col: number, row: number) =>
    data[4 * ((row & (ATLAS_SIZE - 1)) * ATLAS_SIZE + (col & (ATLAS_SIZE - 1))) + 2]! / 255;
  return (
    (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) +
    (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy
  );
}

export function sampleLakeDisplacement(
  data: Uint8Array,
  x: number,
  z: number,
  time: number,
  amplitude: number
): number {
  const swell = sampleLakeAtlasBlue(data, x * 0.023 - 0.016 * time, z * 0.042 - 0.034 * time);
  const ripple = sampleLakeAtlasBlue(data, x * 0.053 + 0.013 * time, z * 0.067 - 0.087 * time);
  return 0.038 * amplitude * (swell + ripple - 1);
}

export function createLakeSurfaceAtlas(
  scene: Scene,
  data = buildLakeSurfaceAtlasData()
): BABYLON.RawTexture {
  const texture = RawTexture.CreateRGBATexture(
    data,
    ATLAS_SIZE,
    ATLAS_SIZE,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE
  );
  texture.wrapU = Texture.WRAP_ADDRESSMODE;
  texture.wrapV = Texture.WRAP_ADDRESSMODE;
  texture.anisotropicFilteringLevel = 2;
  return texture;
}
