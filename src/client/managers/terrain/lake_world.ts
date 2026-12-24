// Port of lake-ref/src/world.js. Coordinates are metres, with z downstream.
export const ZMIN = -200;
export const ZMAX = 260;
export const FALL = -36;
export const DROP = 12;
export const LIP = -38;
export const TOE = -34;

export const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(x, hi));

export function smooth(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

export function rand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let v = Math.imul(s ^ (s >>> 15), 1 | s);
    v ^= v + Math.imul(v ^ (v >>> 7), 61 | v);
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };
}

export const LEGACY_TERRAIN_SEED = 1;

function mixSeed(seed: number, salt: number): number {
  let h = (seed | 0) ^ salt;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return (h ^ (h >>> 16)) | 0;
}

function noiseSeedFor(seed: number): number {
  return seed === LEGACY_TERRAIN_SEED ? 35881 : mixSeed(seed, 0x35881);
}

function rockSeedFor(seed: number): number {
  return seed === LEGACY_TERRAIN_SEED ? 105922 : mixSeed(seed, 0x105922);
}

function buildNoiseValues(seed: number): Float32Array {
  const rng = rand(seed);
  return Float32Array.from({ length: 65536 }, () => rng() * 2 - 1);
}

let activeSeed = LEGACY_TERRAIN_SEED;
let values = buildNoiseValues(noiseSeedFor(activeSeed));

export function getLakeWorldSeed(): number {
  return activeSeed;
}

/**
 * Reseeds the shared valley profile. Water, scatter, and vehicles still read
 * these functions directly, so TerrainManager reseeds before building and
 * resets to the legacy seed on clear. Seed 1 reproduces the current valley.
 */
export function setLakeWorldSeed(seed: number): void {
  if (!Number.isInteger(seed)) {
    throw new Error(`Terrain seed must be an integer, got ${seed}`);
  }
  if (seed === activeSeed) {
    return;
  }
  activeSeed = seed;
  values = buildNoiseValues(noiseSeedFor(seed));
  rebuildRocks(rockSeedFor(seed));
}

export function noise(x: number, z: number): number {
  const i = Math.floor(x);
  const j = Math.floor(z);
  x -= i;
  z -= j;
  x = x * x * (3 - 2 * x);
  z = z * z * (3 - 2 * z);
  const a = i & 255;
  const b = (i + 1) & 255;
  const c = (j & 255) << 8;
  const d = ((j + 1) & 255) << 8;
  return (
    (values[a + c]! * (1 - x) + values[b + c]! * x) * (1 - z) +
    (values[a + d]! * (1 - x) + values[b + d]! * x) * z
  );
}

const bell = (t: number): number => Math.exp(-t * t);

export function center(z: number): number {
  return (
    5.4 * Math.sin((z + 4) * 0.069) +
    2.2 * Math.sin(z * 0.108 + 0.2) +
    (1 - smooth(-152, -40, z) + smooth(66, 124, z)) * 17 * Math.sin(z * 0.042)
  );
}

export function rapids(z: number): number {
  return (
    smooth(18, 40, z) * (1 - smooth(72, 93, z)) +
    0.62 * smooth(-149, -122, z) * (1 - smooth(-92, -65, z)) +
    0.48 * bell((z - 116) / 8)
  );
}

export function width(z: number): number {
  const w =
    11.6 +
    1.45 * Math.sin(z * 0.103 - 1.78) +
    1.21 * Math.cos(z * 0.17) +
    1.08 * noise(7, z * 0.156) +
    0.53 * noise(42, z * 0.33);
  const neck = 1 - smooth(-51, LIP, z) + smooth(LIP, TOE + 0.7, z);
  return (
    7.6 + (w - 7.6) * neck + 3.4 * bell((z + 22) / 11) - 1.6 * rapids(z) + 67 * smooth(158, 231, z)
  );
}

export function level(z: number): number {
  const q = clamp(z - 148, 0, 18);
  return (
    -0.006 * (Math.min(z, 166) - (q * q) / 36) +
    DROP * (1 - smooth(LIP, TOE, z)) -
    4.5 * smooth(21, 87, z) +
    2.5 * (1 - smooth(-150, -74, z)) -
    0.74 * smooth(106, 125, z)
  );
}

export function moraine(x: number, z: number): number {
  if (z < 207 || z > 256 || x < -41 || x > 32) return 0;
  const l = x + 5;
  const bend = z - 232.6 + 0.24 * l + 0.006 * l * l;
  const roll = noise(x * 0.088 + 31, z * 0.113 + 78);
  const a = bend + 0.87 * roll;
  const main = 1 - smooth(0.21, 1, ((l + 1.7) * 0.034) ** 2 + (a * 0.075) ** 2 + 0.115 * roll);
  const spur =
    1 - smooth(0.2, 1, ((l - 11.5) * 0.064) ** 2 + ((a - 7.75) * 0.132) ** 2 + 0.061 * roll);
  const channel = 0.34 * bell((l - 5 - 0.43 * a) * 0.28) * smooth(-2, 6, a);
  return (1 - channel) * Math.max(main, 0.99 * spur);
}

function inlet(x: number, z: number, bank: number, cut: number, n: number, d: number): number {
  const curl = noise(0.121 * x, 0.084 * z) * 1.62 + 0.31 * n + 0.14 * d;
  const along = z - 167;
  const axis = 8.3 + 2.28 * Math.sin(0.178 * along) - 0.063 * along + curl;
  const b = x - axis;
  const positive = b > 0;
  const right = 3.26 + 0.025 * along + 1.6 * Math.sin(0.311 * along - 0.6);
  const left = 5.71 + 0.11 * along + 2.22 * Math.sin(0.211 * along + 1.83);
  const shoulder = positive ? right : left;
  const s = positive
    ? smooth(158, 166, z) * (1 - smooth(182, 202 + 0.48 * b, z))
    : smooth(162, 171, z) * (1 - smooth(185, 201 - 0.28 * b, z));
  const gravel = smooth(shoulder - 1.3, shoulder + 3.97, Math.abs(b));
  const shelf = Math.max(
    0.19,
    0.39 + smooth(3, 18, -bank) * 0.275 + 0.128 * n + 0.069 * d + 0.058 * curl
  );
  const bars = Math.max(gravel * s, 0.72 * (1 - smooth(1, 10 + 1.6 * curl, -bank)));
  const lobe = bell((z - 199 + 0.25 * x) * 0.104) * bell((x - 19) * 0.12);
  const bowl = 1.22 * bell((b + 1) * 0.16) * bell((z - 179) * 0.071);
  const basin = 1.54 * smooth(183, 221, z) * (1 - smooth(238, 274, z));
  const floor0 = cut + basin + bowl;
  const cap = 0.908 + 0.147 * n + 0.062 * d + 0.105 * curl;
  const floor = floor0 + (Math.max(0.665, cap) - floor0) * moraine(x, z);
  return cut + smooth(153, 162, z) * (floor - cut + (shelf - floor) * Math.max(bars, 0.96 * lobe));
}

export function ground(x: number, z: number): number {
  const dx = x - center(z);
  const w = width(z);
  const edge = Math.abs(dx) - w;
  const h = level(z);
  const r = rapids(z);
  const n = noise(x * 0.15, z * 0.15);
  const d = noise(x * 0.51, z * 0.51);
  if (edge < 0) {
    const u = dx / w;
    const thalweg = 0.38 * Math.sin(z * 0.072);
    const core =
      0.88 +
      0.94 * bell((u - thalweg) * 1.55) +
      1.38 * bell((z + 29) * 0.12) +
      1.5 * smooth(157, 239, z);
    const shelf = smooth(0, 1, -edge);
    const cut =
      (core * (1 - 0.49 * r) + (0.28 + 0.12 * r) * n + 0.15 * d + 0.07 * noise(x * 1.2, z * 1.2)) *
      (1 - 0.57 * bell((z + 39) * 0.36));
    const recess = 3.6 * smooth(LIP - 0.35, FALL - 0.5, z) * (1 - smooth(FALL, TOE + 1.6, z));
    const relief = z > 153 ? inlet(x, z, edge, cut, n, d) : cut;
    const bar =
      smooth(0, 5, -edge) * (1 - smooth(3, 9, -edge)) * bell((z + 2.4) * 0.115) * smooth(-2, 2, dx);
    return (
      h -
      Math.max(0.02, relief * (1 - 0.53 * bar)) * (1 - Math.exp(edge * 0.41)) -
      0.09 * shelf -
      recess
    );
  }
  const broad = noise(x * 0.035, z * 0.034);
  const bank =
    (0.24 + 0.13 * broad) * edge + 0.45 * n + 0.21 * d + 0.09 * noise(x * 1.33, z * 1.33);
  const steep = smooth(12, 55, edge) * edge * (0.22 + 0.21 * broad);
  return (
    h +
    (0.09 + Math.max(0.015, bank) + steep) * smooth(0, 0.83, edge) +
    smooth(0, 15, edge) * bell((z + 38) * 0.079) * (4.6 + 3.5 * n)
  );
}

export function depth(x: number, z: number): number {
  return Math.max(0, level(z) - ground(x, z));
}

export interface LakeRock {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  rot: number;
}

// Shore and river boulder sites from lake-ref/src/world.js.
export const rocks: LakeRock[] = [];
let rockRandom = rand(rockSeedFor(LEGACY_TERRAIN_SEED));
function boulder(
  u: number,
  z: number,
  rx: number,
  ry: number,
  rz: number,
  top: number,
  angle = rockRandom() * Math.PI
): void {
  const x = center(z) + width(z) * u;
  const y = (Math.abs(u) > 0.98 ? ground(x, z) : level(z)) + top - ry;
  rocks.push({ x, y, z, rx, ry, rz, rot: angle });
}
function rebuildRocks(seed: number): void {
  rockRandom = rand(seed);
  rocks.length = 0;
  for (const side of [-1, 1]) {
    for (let i = 0; i < 18; i++) {
      const z = LIP - 5 + rockRandom() * 13;
      const u = side * (1.03 + rockRandom() * 0.58);
      const size = 1.7 + rockRandom() * 3.9;
      boulder(u, z, size * 0.86, size * 1.32, size * 1.05, size * (0.56 + rockRandom() * 0.77));
    }
    for (let i = 0; i < 81; i++) {
      const z = ZMIN + rockRandom() * (ZMAX - ZMIN);
      if (z > -43 && z < -31) continue;
      const u = side * (0.82 + rockRandom() * 0.58);
      const size = 0.4 + 2.7 * rockRandom() ** 1.6;
      boulder(
        u,
        z,
        size,
        size * (0.54 + rockRandom() * 0.52),
        size * 0.89,
        size * (0.38 + rockRandom() * 0.61)
      );
      for (let j = 0; j < 5; j++) {
        const s = size * (0.09 + rockRandom() * 0.36);
        boulder(
          u + side * (rockRandom() - 0.5) * 0.34,
          z + (rockRandom() - 0.5) * size * 3,
          s * 1.2,
          s * 0.86,
          s,
          s * (0.19 + rockRandom() * 0.68)
        );
      }
    }
  }
  for (let i = 0; i < 176; i++) {
    const z = -174 + rockRandom() * 329;
    if ((z > -47 && z < 26) || rockRandom() > 0.21 + 0.88 * rapids(z)) continue;
    const s = (0.28 + rockRandom() ** 2 * 1.4) * (0.8 + 0.25 * rapids(z));
    const u = (rockRandom() * 2 - 1) * 0.9;
    boulder(u, z, s, s * 0.9, s * 1.22, s * (rockRandom() * 0.88 - 0.12));
    if (rockRandom() > 0.42)
      boulder(u + rockRandom() * 0.19, z + s * 1.16, s * 0.54, s * 0.55, s * 0.59, s * 0.28);
  }
  const composedRocks: [number, number, number, number, number, number][] = [
    [-0.55, -38.4, 1.42, 1.22, 1.7, 0.82],
    [0.36, -39, 1.05, 1.2, 1.3, 0.29],
    [0.68, -32.7, 2.85, 2.7, 1.85, 2.45],
    [-0.16, -31.3, 1.52, 1.45, 1.15, 0.5],
    [-0.78, -20.8, 2.44, 1.92, 2.7, 1.16],
    [-0.59, -19.9, 1.21, 0.87, 1.22, 0.66],
    [0.74, -13.7, 1.62, 1.63, 2.11, 1.51],
    [0.59, -12.6, 0.85, 1.22, 1.22, 0.46],
    [-0.2, -8.1, 0.76, 0.81, 1.34, 0.32],
    [-0.06, -7.4, 0.42, 0.63, 0.57, 0.13],
    [-0.54, -2.7, 1.51, 1.19, 1.54, 0.86],
    [-0.39, -1.76, 0.68, 0.74, 0.7, 0.39],
    [0.77, 2.4, 1.48, 1.26, 1.81, 1.02],
    [0.61, 3.12, 0.78, 0.95, 0.99, 0.38],
    [0.21, 7.45, 0.94, 1.45, 1.2, 0.44],
    [0.37, 7.92, 0.49, 0.72, 0.53, 0.21],
    [-0.7, 11, 2.2, 1.76, 1.62, 1.29],
    [-0.5, 11.9, 0.82, 0.93, 1.32, 0.51],
    [0.54, 15.8, 1.2, 1.5, 1.63, 0.79],
    [-0.16, 21, 1.06, 1.2, 1.6, 0.44]
  ];
  for (const rock of composedRocks) boulder(...rock);
}
rebuildRocks(rockSeedFor(LEGACY_TERRAIN_SEED));

// Port of terrainHeight in lake-ref/src/landscape.js.
export function terrainHeight(
  x: number,
  z: number,
  edge = Math.abs(x - center(z)) - width(z)
): number {
  let y = ground(x, z);
  if (edge > 23) {
    const mass = noise(0.017 * x + 8, 0.031 * z - 3);
    const step = DROP * (smooth(LIP, TOE, z) - smooth(FALL - 18, FALL + 19, z + 7 * mass));
    y += smooth(23, 49, edge) * step;
    const drain = z - 0.24 * x + 5.6 * noise(0.013 * x, 0.041 * z);
    const rib = noise(0.012 * x + 0.19, 0.084 * drain);
    const riblet = noise(0.017 * x + 0.57, 0.221 * drain + 0.22 * rib);
    const slot = 1 - smooth(0.018, 0.38, Math.abs(rib));
    const apron = smooth(32, 90, x) * smooth(78, 135, z) * (1 - smooth(171, 226, z));
    const mantle =
      level(z) +
      step +
      edge * (0.338 + 0.126 * mass - 0.16 * apron) +
      4.9 * rib +
      2.36 * riblet -
      2.58 * slot;
    y += smooth(32, 69, edge) * (0.54 + 0.35 * smooth(44, 92, edge)) * (mantle - y);
    const gully = Math.abs(z + 0.47 * x - 201 + 4 * mass);
    y -= 6.8 * apron * smooth(28, 49, edge) * (1 - smooth(3, 17, gully));
  }
  y -= smooth(74, 205, edge) * Math.max(0, y - 21);
  y -= smooth(210, 290, z) * smooth(36, 95, edge) * Math.max(0, y - 13);
  if (z > ZMAX || z < ZMIN) {
    const xz = noise(x * 0.031, z * 0.048);
    const delta = smooth(ZMAX, ZMAX + 30, z);
    const margin =
      z > ZMAX
        ? z - ZMAX + Math.abs(x) * 0.2 + delta * (14 * xz + 5 * Math.sin(x * 0.077))
        : ZMIN - z + Math.abs(x) * 0.25 + 7 * xz;
    const rise = smooth(z > ZMAX ? 17 : 13, z > ZMAX ? 65 : 47, margin);
    const hummock =
      delta * (4.8 + 7.5 * noise(0.013 * x + 6, 0.027 * z) + 0.078 * Math.abs(x) + 1.7 * xz);
    y += rise * Math.max(0, level(z) + 7 + hummock + 4.2 * xz + noise(x * 0.27, z * 0.13) - y);
    y -= 0.41 * delta * smooth(14, 54, -x) * Math.max(0, y - level(z));
    if (z > 274) {
      const d = Math.abs(x - 20 - 0.18 * (z - 300) + 4 * xz);
      const cove = smooth(274, 293, z) * (1 - smooth(18, 52, d));
      const fan = level(z) - 2.65 + smooth(292, 325, z + 3 * xz + 0.26 * d) * (5.45 + 1.75 * xz);
      y -= cove * Math.max(0, y - fan);
    }
  }
  return y;
}
