// ============================================================================
// TERRAIN MANAGER
// Owns the opt-in terrain section: seeded lake terrain with optional
// mountains, or heightmap terrain. Absent section, no runtime work.
// Defaults live in config/assets.ts; entries override only named fields.
// Scatter and water consume heightAt; they do not own terrain meshes.
// ============================================================================

import { HEIGHTMAP_TERRAIN_DEFAULTS, TERRAIN_DEFAULTS } from '../config/assets';

import { createHeightmapTerrain } from './terrain/heightmap_terrain';
import { createLakeMountains } from './terrain/lake_mountains';
import { createLakeTerrain, createTerrainSampler } from './terrain/lake_terrain';
import { LEGACY_TERRAIN_SEED, level, setLakeWorldSeed } from './terrain/lake_world';

import type { Mesh, Scene } from '../types/babylon_types';
import type { Environment } from '../types/environment';
import type {
  ResolvedTerrainTexture,
  ResolvedTerrainTextures,
  TerrainConfig,
  TerrainTextures,
  TerrainTextureSlot
} from '../types/terrain';

const TEXTURE_SLOTS: readonly TerrainTextureSlot[] = ['ground', 'rock', 'sand', 'snow'];

function fail(environmentName: string, message: string): never {
  throw new Error(`Environment "${environmentName}" terrain ${message}`);
}

function assertKnownFields(environmentName: string, config: TerrainConfig): void {
  const allowed =
    config.type === 'lake'
      ? ['type', 'seed', 'mountains', 'textures']
      : config.type === 'heightmap'
        ? ['type', 'heightmap', 'size', 'height', 'textures']
        : null;
  if (!allowed) {
    fail(environmentName, `has unknown type "${String((config as { type?: unknown }).type)}"`);
  }
  for (const field of Object.keys(config)) {
    if (!allowed.includes(field)) {
      fail(environmentName, `has unknown field "${field}" for type "${config.type}"`);
    }
  }
}

function resolveSlot(
  environmentName: string,
  slot: TerrainTextureSlot,
  textures: TerrainTextures | undefined
): ResolvedTerrainTexture {
  const entry = textures?.[slot];
  const normalized = typeof entry === 'string' ? { url: entry } : (entry ?? {});
  for (const field of Object.keys(normalized)) {
    if (!['url', 'normal', 'scale', 'tint'].includes(field)) {
      fail(environmentName, `texture "${slot}" has unknown field "${field}"`);
    }
  }
  const fallback = TERRAIN_DEFAULTS.textures[slot];
  const fallbackUrl = 'url' in fallback ? fallback.url : undefined;
  const fallbackTint = 'tint' in fallback ? fallback.tint : undefined;
  const url = normalized.url ?? fallbackUrl;
  const normal = normalized.normal;
  if (url !== undefined && (typeof url !== 'string' || url.length === 0)) {
    fail(environmentName, `texture "${slot}" url must be a non-empty string`);
  }
  if (normal !== undefined && (typeof normal !== 'string' || normal.length === 0)) {
    fail(environmentName, `texture "${slot}" normal must be a non-empty string`);
  }
  const scale = normalized.scale ?? fallback.scale;
  if (!Number.isFinite(scale) || scale <= 0) {
    fail(environmentName, `texture "${slot}" scale must be a positive number, got ${scale}`);
  }
  const tint = normalized.tint ?? fallbackTint ?? ([1, 1, 1] as const);
  if (
    !Array.isArray(tint) ||
    tint.length !== 3 ||
    tint.some((value) => !Number.isFinite(value) || value < 0)
  ) {
    fail(environmentName, `texture "${slot}" tint must be three non-negative numbers`);
  }
  return {
    url,
    normal,
    scale,
    tint: [tint[0], tint[1], tint[2]],
    explicit: entry !== undefined
  };
}

function resolveTextures(
  environmentName: string,
  textures: TerrainTextures | undefined
): ResolvedTerrainTextures {
  if (textures) {
    for (const slot of Object.keys(textures)) {
      if (!TEXTURE_SLOTS.includes(slot as TerrainTextureSlot)) {
        fail(environmentName, `has unknown texture slot "${slot}"`);
      }
    }
  }
  return {
    ground: resolveSlot(environmentName, 'ground', textures),
    rock: resolveSlot(environmentName, 'rock', textures),
    sand: resolveSlot(environmentName, 'sand', textures),
    snow: resolveSlot(environmentName, 'snow', textures)
  };
}

function positiveNumber(
  environmentName: string,
  field: string,
  value: number | undefined,
  fallback: number
): number {
  const resolved = value ?? fallback;
  if (!Number.isFinite(resolved) || resolved <= 0) {
    fail(environmentName, `${field} must be a positive number, got ${resolved}`);
  }
  return resolved;
}

export interface TerrainBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface TerrainNormal {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export class TerrainManager {
  public static readonly managerName = 'terrain';
  private static scene: Scene | null = null;
  private static terrainMesh: Mesh | null = null;
  private static mountainsMesh: Mesh | null = null;
  private static sampler: ((x: number, z: number) => number) | null = null;
  private static appliedKind: 'lake' | 'heightmap' | null = null;
  private static generation = 0;

  public static initialize(scene: BABYLON.Scene): void {
    this.scene = scene as unknown as Scene;
  }

  public static isApplied(): boolean {
    return this.appliedKind !== null;
  }

  public static getAppliedKind(): 'lake' | 'heightmap' | null {
    return this.appliedKind;
  }

  public static getTerrainMesh(): Mesh | null {
    return this.terrainMesh;
  }

  public static heightAt(x: number, z: number): number {
    if (!this.sampler) {
      throw new Error('TerrainManager.heightAt with no terrain applied');
    }
    return this.sampler(x, z);
  }

  /** Unit terrain normal from central differences over 1m. */
  public static normalAt(x: number, z: number): TerrainNormal {
    const dx = this.heightAt(x + 1, z) - this.heightAt(x - 1, z);
    const dz = this.heightAt(x, z + 1) - this.heightAt(x, z - 1);
    const length = Math.hypot(dx, 2, dz);
    return { x: -dx / length, y: 2 / length, z: -dz / length };
  }

  /** Water level for height filters. Heightmap terrain has none: 0. */
  public static levelAt(z: number): number {
    if (!this.appliedKind) {
      throw new Error('TerrainManager.levelAt with no terrain applied');
    }
    return this.appliedKind === 'lake' ? level(z) : 0;
  }

  /** World XZ bounds of the applied terrain mesh. */
  public static getBounds(): TerrainBounds {
    if (!this.terrainMesh) {
      throw new Error('TerrainManager.getBounds with no terrain applied');
    }
    this.terrainMesh.computeWorldMatrix(true);
    const box = this.terrainMesh.getBoundingInfo().boundingBox;
    return {
      minX: box.minimumWorld.x,
      maxX: box.maximumWorld.x,
      minZ: box.minimumWorld.z,
      maxZ: box.maximumWorld.z
    };
  }

  /**
   * Applies only the declared terrain section. Idempotent: clears any
   * previous application first. Heightmap decode is async.
   */
  public static async apply(environment: Environment): Promise<void> {
    if (!this.scene) {
      throw new Error('TerrainManager.apply before initialize');
    }
    const scene = this.scene;
    this.clear();
    const config = environment.terrain;
    if (!config) {
      return;
    }
    const generation = ++this.generation;
    assertKnownFields(environment.name, config);
    const textures = resolveTextures(environment.name, config.textures);

    if (config.type === 'lake') {
      const seed = config.seed ?? TERRAIN_DEFAULTS.seed;
      if (!Number.isInteger(seed)) {
        fail(environment.name, `seed must be an integer, got ${seed}`);
      }
      const mountains = config.mountains ?? TERRAIN_DEFAULTS.mountains;
      if (typeof mountains !== 'boolean') {
        fail(environment.name, `mountains must be a boolean, got ${String(mountains)}`);
      }
      // Forest, boat drive, water mesh, vehicles, and audio still read the
      // shared lake profile directly, so reseed before building anything.
      setLakeWorldSeed(seed);
      try {
        this.terrainMesh = createLakeTerrain(scene, textures);
        this.sampler = createTerrainSampler(this.terrainMesh);
        if (mountains) {
          this.mountainsMesh = createLakeMountains(scene, textures);
        }
      } catch (error) {
        this.clear();
        throw error;
      }
      this.appliedKind = 'lake';
      return;
    }

    if (typeof config.heightmap !== 'string' || config.heightmap.length === 0) {
      fail(environment.name, 'heightmap url is required');
    }
    const result = await createHeightmapTerrain(
      scene,
      environment.name,
      {
        heightmap: config.heightmap,
        size: positiveNumber(
          environment.name,
          'size',
          config.size,
          HEIGHTMAP_TERRAIN_DEFAULTS.size
        ),
        height: positiveNumber(
          environment.name,
          'height',
          config.height,
          HEIGHTMAP_TERRAIN_DEFAULTS.height
        )
      },
      textures
    );
    if (generation !== this.generation) {
      this.disposeMesh(result.mesh);
      return;
    }
    this.terrainMesh = result.mesh;
    this.sampler = result.heightAt;
    this.appliedKind = 'heightmap';
  }

  /** Removes terrain-owned meshes and restores the legacy lake seed. */
  public static clear(): void {
    this.generation++;
    this.disposeMesh(this.mountainsMesh);
    this.mountainsMesh = null;
    this.disposeMesh(this.terrainMesh);
    this.terrainMesh = null;
    this.sampler = null;
    this.appliedKind = null;
    setLakeWorldSeed(LEGACY_TERRAIN_SEED);
  }

  public static dispose(): void {
    this.clear();
    this.scene = null;
  }

  private static disposeMesh(mesh: Mesh | null): void {
    if (!mesh) {
      return;
    }
    const material = mesh.material;
    mesh.dispose();
    material?.dispose(false, true);
  }
}
