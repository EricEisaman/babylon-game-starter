// ============================================================================
// BOULDER GEOMETRY
// Seeded displaced icosphere variants for the Sigma Scattering Algorithm.
// One geometry recipe serves static rocks now and dynamic boulders later:
// static variants get a flattened base, dynamic variants stay round so they
// roll true. Same seed and variant index produce the same shape on every
// client; geometry is never sent over multiplayer.
// ============================================================================

import {
  Color3,
  MaterialPluginBase,
  Matrix,
  Mesh,
  Quaternion,
  StandardMaterial,
  Texture,
  Vector3,
  VertexData
} from '@babylonjs/core';

import { rand } from '../terrain/lake_world';

import { mixScatterSeed } from './scatter_seed';

import type { BaseTexture, Scene, UniformBuffer } from '../../types/babylon_types';
import type { ScatterRockPlacement } from '../../types/scatter';
type Vec3 = [number, number, number];

const VARIANT_COUNT = 8;
const DETAIL = 2;

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

function hash3(x: number, y: number, z: number): number {
  let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f);
  h ^= h >>> 13;
  h = Math.imul(h, 0x165667b1);
  h ^= h >>> 16;
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const w = zf * zf * (3 - 2 * zf);
  const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
  return lerp(
    lerp(
      lerp(hash3(xi, yi, zi), hash3(xi + 1, yi, zi), u),
      lerp(hash3(xi, yi + 1, zi), hash3(xi + 1, yi + 1, zi), u),
      v
    ),
    lerp(
      lerp(hash3(xi, yi, zi + 1), hash3(xi + 1, yi, zi + 1), u),
      lerp(hash3(xi, yi + 1, zi + 1), hash3(xi + 1, yi + 1, zi + 1), u),
      v
    ),
    w
  );
}

function icosphere(detail: number): { directions: Vec3[]; faces: [number, number, number][] } {
  const t = (1 + Math.sqrt(5)) / 2;
  const directions: Vec3[] = (
    [
      [-1, t, 0],
      [1, t, 0],
      [-1, -t, 0],
      [1, -t, 0],
      [0, -1, t],
      [0, 1, t],
      [0, -1, -t],
      [0, 1, -t],
      [t, 0, -1],
      [t, 0, 1],
      [-t, 0, -1],
      [-t, 0, 1]
    ] as Vec3[]
  ).map(normalize);
  let faces: [number, number, number][] = [
    [0, 11, 5],
    [0, 5, 1],
    [0, 1, 7],
    [0, 7, 10],
    [0, 10, 11],
    [1, 5, 9],
    [5, 11, 4],
    [11, 10, 2],
    [10, 7, 6],
    [7, 1, 8],
    [3, 9, 4],
    [3, 4, 2],
    [3, 2, 6],
    [3, 6, 8],
    [3, 8, 9],
    [4, 9, 5],
    [2, 4, 11],
    [6, 2, 10],
    [8, 6, 7],
    [9, 8, 1]
  ];
  for (let step = 0; step < detail; step++) {
    const midpoints = new Map<string, number>();
    const midpoint = (a: number, b: number): number => {
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      let index = midpoints.get(key);
      if (index === undefined) {
        const va = directions[a]!;
        const vb = directions[b]!;
        index = directions.length;
        directions.push(normalize([(va[0] + vb[0]) / 2, (va[1] + vb[1]) / 2, (va[2] + vb[2]) / 2]));
        midpoints.set(key, index);
      }
      return index;
    };
    const next: [number, number, number][] = [];
    for (const [a, b, c] of faces) {
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  return { directions, faces };
}

/**
 * Unit-radius boulder variant. Displacement is 3 octaves of value noise
 * along each vertex direction, then random plane cuts for fractured faces.
 * Indexed geometry with area-weighted vertex normals gives smooth shading
 * across facets; plane cuts still read in the silhouette.
 */
export function createBoulderGeometry(
  seed: number,
  flatten: boolean,
  detail = DETAIL
): BABYLON.VertexData {
  const rng = rand(seed);
  const offset: Vec3 = [rng() * 64, rng() * 64, rng() * 64];
  const variance = 0.55 + rng() * 0.45;
  const amplitudes = [0.16, 0.07, 0.025].map((a) => a * (0.3 + 0.7 * variance));
  const frequencies = [0.8, 2.1, 5.0];
  const planes: { normal: Vec3; offset: number }[] = [];
  const planeCount = 3 + Math.floor(rng() * 4);
  for (let i = 0; i < planeCount; i++) {
    let normal: Vec3 = [rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1];
    while (Math.hypot(normal[0], normal[1], normal[2]) < 0.2) {
      normal = [rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1];
    }
    planes.push({ normal: normalize(normal), offset: 0.8 + rng() * 0.16 });
  }

  const { directions, faces } = icosphere(detail);
  const displaced: Vec3[] = directions.map((d) => {
    let radius = 1;
    for (let octave = 0; octave < 3; octave++) {
      const f = frequencies[octave]!;
      radius +=
        amplitudes[octave]! *
        noise3(d[0] * f + offset[0], d[1] * f + offset[1], d[2] * f + offset[2]);
    }
    radius = Math.max(0.55, Math.min(1.45, radius));
    const p: Vec3 = [d[0] * radius, d[1] * radius, d[2] * radius];
    for (const plane of planes) {
      const distance =
        p[0] * plane.normal[0] + p[1] * plane.normal[1] + p[2] * plane.normal[2] - plane.offset;
      if (distance > 0) {
        p[0] -= distance * plane.normal[0];
        p[1] -= distance * plane.normal[1];
        p[2] -= distance * plane.normal[2];
      }
    }
    if (flatten) {
      p[1] = Math.max(p[1], -0.95);
    }
    return p;
  });

  const positions: number[] = [];
  for (const vertex of displaced) {
    positions.push(vertex[0], vertex[1], vertex[2]);
  }
  const normalSums: Vec3[] = displaced.map((): Vec3 => [0, 0, 0]);
  const indices: number[] = [];
  for (const face of faces) {
    const a = displaced[face[0]]!;
    const b = displaced[face[1]]!;
    const c = displaced[face[2]]!;
    // Babylon is left-handed: wind a, c, b so faces and normals point out.
    const ux = c[0] - a[0];
    const uy = c[1] - a[1];
    const uz = c[2] - a[2];
    const vx = b[0] - a[0];
    const vy = b[1] - a[1];
    const vz = b[2] - a[2];
    // Unnormalized cross product: magnitude is twice the triangle area,
    // so accumulation area-weights each face into its vertices.
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const index of face) {
      const sum = normalSums[index]!;
      sum[0] += nx;
      sum[1] += ny;
      sum[2] += nz;
    }
    indices.push(face[0], face[2], face[1]);
  }
  const normals: number[] = [];
  for (let i = 0; i < displaced.length; i++) {
    const sum = normalSums[i]!;
    // Degenerate neighborhoods at the flattened base fall back to radial.
    const normal =
      Math.hypot(sum[0], sum[1], sum[2]) > 1e-8 ? normalize(sum) : normalize(displaced[i]!);
    normals.push(normal[0], normal[1], normal[2]);
  }
  const data = new VertexData();
  data.positions = positions;
  data.normals = normals;
  data.indices = indices;
  return data;
}

class RockTriplanar extends MaterialPluginBase {
  private readonly texture: BABYLON.Texture;

  constructor(material: BABYLON.StandardMaterial, scene: Scene, textureUrl: string) {
    // Registration is deferred, matching TerrainTextureBlend.
    super(material, 'RockTriplanar', 200, undefined, false);
    this.texture = new Texture(textureUrl, scene);
    this.texture.wrapU = Texture.WRAP_ADDRESSMODE;
    this.texture.wrapV = Texture.WRAP_ADDRESSMODE;
    this._pluginManager._addPlugin(this);
    this._enable(true);
  }

  override getSamplers(samplers: string[]): void {
    samplers.push('rockTriplanarSampler');
  }

  override getUniforms(): {
    ubo: { name: string; size: number; type: string }[];
    fragment: string;
  } {
    return {
      ubo: [{ name: 'rockTriplanarScale', size: 1, type: 'float' }],
      fragment: 'uniform float rockTriplanarScale;'
    };
  }

  override bindForSubMesh(buffer: UniformBuffer): void {
    buffer.setTexture('rockTriplanarSampler', this.texture);
    buffer.updateFloat('rockTriplanarScale', 0.42);
  }

  override isReadyForSubMesh(): boolean {
    return this.texture.isReadyOrNotBlocking();
  }

  override hasTexture(texture: BaseTexture): boolean {
    return texture === this.texture;
  }

  override getActiveTextures(textures: BaseTexture[]): void {
    textures.push(this.texture);
  }

  override dispose(forceDisposeTextures?: boolean): void {
    if (forceDisposeTextures) {
      this.texture.dispose();
    }
    super.dispose(forceDisposeTextures);
  }

  override getCustomCode(shaderType: string): Record<string, string> | null {
    if (shaderType !== 'fragment') {
      return null;
    }
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: 'uniform sampler2D rockTriplanarSampler;',
      CUSTOM_FRAGMENT_UPDATE_DIFFUSE: `
        vec3 rockWeights = pow(abs(normalize(vNormalW)), vec3(4.0));
        rockWeights /= (rockWeights.x + rockWeights.y + rockWeights.z);
        vec3 rockTriplanar =
          texture2D(rockTriplanarSampler, vPositionW.zy * rockTriplanarScale).rgb * rockWeights.x +
          texture2D(rockTriplanarSampler, vPositionW.xz * rockTriplanarScale).rgb * rockWeights.y +
          texture2D(rockTriplanarSampler, vPositionW.xy * rockTriplanarScale).rgb * rockWeights.z;
        baseColor.rgb *= rockTriplanar;
      `
    };
  }
}

export function createRockMaterial(scene: Scene, textureUrl: string): BABYLON.StandardMaterial {
  const material = new StandardMaterial('scatterRock', scene);
  material.diffuseColor = new Color3(0.72, 0.7, 0.68);
  material.specularColor = Color3.Black();
  new RockTriplanar(material, scene, textureUrl);
  return material;
}

export interface StaticRocksResult {
  readonly meshes: BABYLON.Mesh[];
  readonly dispose: () => void;
}

export interface RockInstanceData {
  readonly variant: number;
  readonly tiltX: number;
  readonly tiltZ: number;
  readonly tint: number;
  readonly warm: number;
}

/**
 * Per-placement instance stream shared by visuals and proxy colliders, so
 * variant and tilt always match between the rendered rock and its hull.
 */
export function rockInstanceData(seed: number, count: number): RockInstanceData[] {
  const stream = rand(mixScatterSeed(seed, 0x5ca77e));
  return Array.from({ length: count }, () => ({
    variant: Math.floor(stream() * VARIANT_COUNT),
    tiltX: (stream() - 0.5) * 0.24,
    tiltZ: (stream() - 0.5) * 0.24,
    tint: 0.84 + stream() * 0.24,
    warm: stream()
  }));
}

/** Geometry for one seeded variant; proxy hulls use lower detail. */
export function createBoulderVariantGeometry(
  seed: number,
  variant: number,
  flatten: boolean,
  detail?: number
): BABYLON.VertexData {
  return createBoulderGeometry(mixScatterSeed(seed, 0xb001d + variant), flatten, detail);
}

/**
 * Thin-instanced static rocks at Sigma Scattering Algorithm placements.
 * One mesh per geometry variant; per-instance matrix carries the placement
 * ellipsoid, per-instance color carries tint and waterline wet darkening.
 */
export function createStaticRocks(
  scene: Scene,
  placements: readonly ScatterRockPlacement[],
  seed: number,
  textureUrl: string,
  waterLevelAt: (z: number) => number,
  addShadowCaster: (mesh: BABYLON.Mesh) => void
): StaticRocksResult {
  const material = createRockMaterial(scene, textureUrl);
  const matrices: number[][] = Array.from({ length: VARIANT_COUNT }, () => []);
  const colors: number[][] = Array.from({ length: VARIANT_COUNT }, () => []);
  const instances = rockInstanceData(seed, placements.length);
  placements.forEach((rock, index) => {
    const { variant, tiltX, tiltZ, tint, warm } = instances[index]!;
    const submerged = Math.max(
      0,
      Math.min(
        1,
        (waterLevelAt(rock.z) + 0.25 - rock.baseY) / Math.max(rock.topY - rock.baseY, 0.001)
      )
    );
    const shade = tint * (1 - 0.38 * submerged);
    const matrix = Matrix.Compose(
      new Vector3(rock.rx, rock.ry, rock.rz),
      Quaternion.FromEulerAngles(tiltX, rock.rot, tiltZ),
      new Vector3(rock.x, rock.y, rock.z)
    );
    matrices[variant]!.push(...matrix.m);
    colors[variant]!.push(shade * (0.96 + 0.08 * warm), shade, shade * (1.04 - 0.08 * warm), 1);
  });

  const meshes: BABYLON.Mesh[] = [];
  for (let variant = 0; variant < VARIANT_COUNT; variant++) {
    if (matrices[variant]!.length === 0) continue;
    const mesh = new Mesh(`lakeRocks:${variant}`, scene);
    createBoulderVariantGeometry(seed, variant, true).applyToMesh(mesh);
    mesh.material = material;
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    mesh.thinInstanceSetBuffer('matrix', new Float32Array(matrices[variant]!), 16);
    mesh.thinInstanceSetBuffer('color', new Float32Array(colors[variant]!), 4);
    mesh.thinInstanceRefreshBoundingInfo();
    addShadowCaster(mesh);
    meshes.push(mesh);
  }

  return {
    meshes,
    dispose: () => {
      for (const mesh of meshes) {
        mesh.dispose();
      }
      material.dispose(false, true);
    }
  };
}
