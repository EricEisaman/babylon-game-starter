// ============================================================================
// LAKE ROCK PLACEMENT
// Sigma Scattering Algorithm rock sites for lake terrain. Placement only:
// ScatterManager owns rendering, colliders, and the live obstacle registry.
// Seed 1 with terrain seed 1 reproduces the legacy shore and river rocks.
// ============================================================================

import {
  center,
  ground,
  LEGACY_TERRAIN_SEED,
  level,
  LIP,
  rand,
  rapids,
  width,
  ZMAX,
  ZMIN
} from '../terrain/lake_world';

import { mixScatterSeed } from './scatter_seed';

import type { ResolvedScatterKindConfig, ScatterRockPlacement } from '../../types/scatter';

function rockSeedFor(scatterSeed: number, terrainSeed: number): number {
  const terrainRockSeed =
    terrainSeed === LEGACY_TERRAIN_SEED ? 105922 : mixScatterSeed(terrainSeed, 0x105922);
  return scatterSeed === 1 ? terrainRockSeed : mixScatterSeed(terrainRockSeed, scatterSeed);
}

export function generateLakeRocks(
  scatterSeed: number,
  terrainSeed: number,
  options: ResolvedScatterKindConfig
): ScatterRockPlacement[] {
  const rng = rand(rockSeedFor(scatterSeed, terrainSeed));
  const rocks: ScatterRockPlacement[] = [];
  const boulder = (
    u: number,
    z: number,
    rx: number,
    ry: number,
    rz: number,
    top: number,
    angle = rng() * Math.PI
  ): void => {
    const x = center(z) + width(z) * u;
    const baseY = Math.abs(u) > 0.98 ? ground(x, z) : level(z);
    // Visual base reaches y - 0.95 * ry. Reject rocks the bed cannot
    // support, or deep-channel rocks hang mid-water.
    if (baseY + top - 1.95 * ry > ground(x, z) + 0.15) return;
    rocks.push({ x, y: baseY + top - ry, z, rx, ry, rz, rot: angle, baseY, topY: baseY + top });
  };

  for (const side of [-1, 1]) {
    for (let i = 0; i < Math.round(18 * options.count); i++) {
      const z = LIP - 5 + rng() * 13;
      const u = side * (1.03 + rng() * 0.58);
      const size = 1.7 + rng() * 3.9;
      boulder(u, z, size * 0.86, size * 1.32, size * 1.05, size * (0.56 + rng() * 0.77));
    }
    for (let i = 0; i < Math.round(81 * options.count); i++) {
      const z = ZMIN + rng() * (ZMAX - ZMIN);
      if (z > -43 && z < -31) continue;
      const u = side * (0.82 + rng() * 0.58);
      const size = 0.4 + 2.7 * rng() ** 1.6;
      boulder(u, z, size, size * (0.54 + rng() * 0.52), size * 0.89, size * (0.38 + rng() * 0.61));
      for (let j = 0; j < 5; j++) {
        const s = size * (0.09 + rng() * 0.36);
        boulder(
          u + side * (rng() - 0.5) * 0.34,
          z + (rng() - 0.5) * size * 3,
          s * 1.2,
          s * 0.86,
          s,
          s * (0.19 + rng() * 0.68)
        );
      }
    }
  }
  for (let i = 0; i < Math.round(176 * options.count); i++) {
    const z = -174 + rng() * 329;
    if ((z > -47 && z < 26) || rng() > 0.21 + 0.88 * rapids(z)) continue;
    const s = (0.28 + rng() ** 2 * 1.4) * (0.8 + 0.25 * rapids(z));
    const u = (rng() * 2 - 1) * 0.9;
    boulder(u, z, s, s * 0.9, s * 1.22, s * (rng() * 0.88 - 0.12));
    if (rng() > 0.42)
      boulder(u + rng() * 0.19, z + s * 1.16, s * 0.54, s * 0.55, s * 0.59, s * 0.28);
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
  if (options.count > 0) {
    for (const rock of composedRocks) boulder(...rock);
  }
  return rocks
    .filter((rock) => {
      const height = rock.baseY - level(rock.z);
      if (options.minHeight !== null && height < options.minHeight) return false;
      if (options.maxHeight !== null && height > options.maxHeight) return false;
      if (options.maxSlope !== null) {
        const base = ground(rock.x, rock.z);
        if (Math.abs(ground(rock.x, rock.z + 1) - base) > options.maxSlope) return false;
        if (Math.abs(ground(rock.x + 1, rock.z) - base) > options.maxSlope) return false;
      }
      return true;
    })
    .map((rock) => {
      if (options.scale === 1) return rock;
      const ry = rock.ry * options.scale;
      const topY = rock.baseY + (rock.topY - rock.baseY) * options.scale;
      return {
        ...rock,
        rx: rock.rx * options.scale,
        ry,
        rz: rock.rz * options.scale,
        y: topY - ry,
        topY
      };
    });
}
