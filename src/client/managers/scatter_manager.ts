// ============================================================================
// SCATTER MANAGER
// Trees, rocks, boulders, and later grass on procedural terrain. Opt-in per
// environment through the scatter section. Placement technique: Sigma
// Scattering Algorithm. TerrainManager owns terrain height and normal
// sampling; scatter owns its instanced meshes, materials, and proxy
// colliders. Visual meshes are always physics-ignored. SceneManager clears
// scatter before terrain.
// ============================================================================

import type { Scene } from '@babylonjs/core';

import { SCATTER_COLLECTIBLE_DEFAULTS, SCATTER_DEFAULTS } from '../config/assets';
import { WATER_ASSET_BASE_URL } from '../config/water';

import { LightingManager } from './lighting_manager';
import { PhysicsManager, type CompoundColliderShape } from './physics_manager';
import {
  createBoulderVariantGeometry,
  createStaticRocks,
  rockInstanceData
} from './scatter/boulder_geometry';
import { createLakeForest } from './scatter/lake_forest';
import { generateLakeRocks } from './scatter/lake_rocks';
import { mixScatterSeed } from './scatter/scatter_seed';
import { getLakeWorldSeed, level, rand } from './terrain/lake_world';
import { TerrainManager } from './terrain_manager';

import type { Environment, ItemInstance } from '../types/environment';
import type {
  ResolvedScatterKindConfig,
  ScatterCollectibleConfig,
  ScatterKindConfig,
  ScatterObjectConfig,
  ScatterObstacle,
  ScatterRockPlacement,
  ScatterTrunkPlacement
} from '../types/scatter';

const LAKE_FOREST_URL = `${WATER_ASSET_BASE_URL}lake-terrain/forest.webp`;
const LAKE_ROCK_URL = `${WATER_ASSET_BASE_URL}lake-terrain/rock_boulder_dry_diff.webp`;
/** Proxy compound chunk size in meters. */
const COLLIDER_CELL = 64;
/** Rocks below either threshold stay visual-only. */
const TINY_ROCK_HEIGHT = 0.35;
const TINY_ROCK_RADIUS = 0.3;
/** Proxy hull matches the displaced/cut visual surface. */
const ROCK_PROXY_SCALE = 1;
/** Rejection-sampling budget per scattered collectible instance. */
const COLLECTIBLE_PLACEMENT_ATTEMPTS = 96;

function resolveKind(
  value: ScatterKindConfig | false | undefined,
  defaults: { readonly scale: number; readonly collision: boolean }
): ResolvedScatterKindConfig | null {
  if (value === false) {
    return null;
  }
  return {
    count: value?.count ?? 1,
    minHeight: value?.minHeight ?? null,
    maxHeight: value?.maxHeight ?? null,
    maxSlope: value?.maxSlope ?? null,
    scale: value?.scale ?? defaults.scale,
    collision: value?.collision ?? defaults.collision
  };
}

export class ScatterManager {
  public static readonly managerName = 'scatter';
  private static scene: Scene | null = null;
  private static forestDispose: (() => void) | null = null;
  private static rockDispose: (() => void) | null = null;
  private static obstacles: ScatterObstacle[] = [];
  private static colliderBodies: BABYLON.PhysicsBody[] = [];
  /** Shared unit shapes referenced by every proxy chunk; owned here. */
  private static colliderShapes: BABYLON.PhysicsShape[] = [];
  private static colliderShapeCount = 0;
  private static applied = false;

  public static initialize(scene: BABYLON.Scene): void {
    this.scene = scene as unknown as Scene;
  }

  public static isApplied(): boolean {
    return this.applied;
  }

  /** Live waterline obstacles for vehicles. Empty when scatter is off. */
  public static getObstacles(): readonly ScatterObstacle[] {
    return this.obstacles;
  }

  /**
   * Applies only the declared scatter section. TerrainManager must apply
   * first. Idempotent: clears any previous application first.
   */
  public static apply(environment: Environment): void {
    if (!this.scene) {
      throw new Error('ScatterManager.apply before initialize');
    }
    this.validate(environment);
    this.clear();
    if (!environment.scatter) {
      return;
    }
    const config = environment.scatter;
    const seed = config.seed ?? SCATTER_DEFAULTS.seed;
    const trees = resolveKind(config.trees, SCATTER_DEFAULTS.trees);
    const rocksKind = resolveKind(config.rocks, SCATTER_DEFAULTS.rocks);
    const rocks = rocksKind ? generateLakeRocks(seed, getLakeWorldSeed(), rocksKind) : [];
    const forest = trees
      ? createLakeForest(
          this.scene,
          (x, z) => TerrainManager.heightAt(x, z),
          LAKE_FOREST_URL,
          {
            ambientIntensity: () => LightingManager.getAmbientIntensity(),
            sunIntensity: () => LightingManager.getSunIntensity(),
            sunDirectionToSun: () => LightingManager.getSunDirectionToSun(),
            shadowState: () => LightingManager.getSunShadowState(),
            addShadowCaster: (mesh) => {
              LightingManager.addShadowCaster(mesh);
            }
          },
          { seed, rocks, trees }
        )
      : null;
    if (forest) {
      for (const mesh of forest.meshes) {
        PhysicsManager.markIgnored(mesh);
      }
      this.forestDispose = forest.dispose;
    }
    const rockVisuals =
      rocks.length > 0
        ? createStaticRocks(this.scene, rocks, seed, LAKE_ROCK_URL, level, (mesh) => {
            LightingManager.addShadowCaster(mesh);
          })
        : null;
    if (rockVisuals) {
      for (const mesh of rockVisuals.meshes) {
        PhysicsManager.markIgnored(mesh);
      }
      this.rockDispose = rockVisuals.dispose;
    }
    this.buildProxyColliders(forest?.trunks ?? [], rocks, rocksKind?.collision ?? false, seed);
    this.obstacles = rocksKind?.collision
      ? rocks
          .filter((rock) => rock.topY > level(rock.z) - 0.15)
          .map((rock) => ({
            kind: 'rock' as const,
            x: rock.x,
            z: rock.z,
            width:
              Math.hypot(rock.rx * Math.cos(rock.rot), rock.rz * Math.sin(rock.rot)) * 1.05 + 0.45,
            length:
              Math.hypot(rock.rz * Math.cos(rock.rot), rock.rx * Math.sin(rock.rot)) * 1.05 + 1.04,
            topY: rock.topY
          }))
      : [];
    this.applied = true;
    console.log(
      `[scatter] applied ${environment.name} seed=${seed} trees=${trees ? 'on' : 'off'} trunks=${forest?.trunks.length ?? 0} ` +
        `rocks=${rocks.length} rockMeshes=${rockVisuals?.meshes.length ?? 0} ` +
        `collectibleKinds=${config.collectibles?.length ?? 0} obstacles=${this.obstacles.length} ` +
        `colliders=${this.colliderBodies.length} ` +
        `proxyShapes=${this.colliderShapeCount}`
    );
  }

  /**
   * Chunked static compounds from baked per-placement shapes: trunk
   * cylinders and rock convex hulls matching the rendered variant and
   * tilt. Children carry translation and rotation only, never scale, and
   * never share a shape instance. Trunks arrive empty when tree
   * collision is off.
   */
  private static buildProxyColliders(
    trunks: readonly ScatterTrunkPlacement[],
    rocks: readonly ScatterRockPlacement[],
    rocksCollision: boolean,
    seed: number
  ): void {
    const scene = this.scene as unknown as BABYLON.Scene;
    const chunks = new Map<string, { x: number; z: number; shapes: CompoundColliderShape[] }>();
    const chunkFor = (x: number, z: number) => {
      const cx = Math.floor(x / COLLIDER_CELL) * COLLIDER_CELL;
      const cz = Math.floor(z / COLLIDER_CELL) * COLLIDER_CELL;
      const key = `${cx}:${cz}`;
      let chunk = chunks.get(key);
      if (!chunk) {
        chunk = { x: cx, z: cz, shapes: [] };
        chunks.set(key, chunk);
      }
      return chunk;
    };
    for (const trunk of trunks) {
      const chunk = chunkFor(trunk.x, trunk.z);
      const height = trunk.height + 0.5;
      const shape = new BABYLON.PhysicsShapeCylinder(
        new BABYLON.Vector3(0, -height / 2, 0),
        new BABYLON.Vector3(0, height / 2, 0),
        trunk.radius,
        scene
      );
      this.colliderShapes.push(shape);
      chunk.shapes.push({
        shape,
        translation: new BABYLON.Vector3(
          trunk.x - chunk.x,
          trunk.y - 0.5 + height / 2,
          trunk.z - chunk.z
        )
      });
    }
    if (rocksCollision) {
      const instances = rockInstanceData(seed, rocks.length);
      const variantPositions = new Map<number, ArrayLike<number>>();
      rocks.forEach((rock, index) => {
        if (rock.topY - rock.baseY < TINY_ROCK_HEIGHT) return;
        if (Math.max(rock.rx, rock.rz) < TINY_ROCK_RADIUS) return;
        const instance = instances[index]!;
        let positions = variantPositions.get(instance.variant);
        if (!positions) {
          const loaded: ArrayLike<number> =
            createBoulderVariantGeometry(seed, instance.variant, true).positions ?? [];
          positions = loaded;
          variantPositions.set(instance.variant, loaded);
        }
        const scaled: number[] = [];
        for (let i = 0; i < positions.length; i += 3) {
          scaled.push(
            positions[i]! * rock.rx * ROCK_PROXY_SCALE,
            positions[i + 1]! * rock.ry * ROCK_PROXY_SCALE,
            positions[i + 2]! * rock.rz * ROCK_PROXY_SCALE
          );
        }
        const mesh = new BABYLON.Mesh('scatterRockProxy', scene);
        const data = new BABYLON.VertexData();
        data.positions = scaled;
        data.applyToMesh(mesh);
        const shape = new BABYLON.PhysicsShapeConvexHull(mesh, scene);
        mesh.dispose();
        this.colliderShapes.push(shape);
        const chunk = chunkFor(rock.x, rock.z);
        chunk.shapes.push({
          shape,
          translation: new BABYLON.Vector3(rock.x - chunk.x, rock.y, rock.z - chunk.z),
          rotation: BABYLON.Quaternion.FromEulerAngles(instance.tiltX, rock.rot, instance.tiltZ)
        });
      });
    }
    for (const [key, chunk] of chunks) {
      if (chunk.shapes.length === 0) continue;
      this.colliderShapeCount += chunk.shapes.length;
      this.colliderBodies.push(
        PhysicsManager.createCompoundCollider(
          `scatterProxy:${key}`,
          new BABYLON.Vector3(chunk.x, 0, chunk.z),
          chunk.shapes,
          { friction: 0.9 }
        )
      );
    }
  }

  /**
   * Generates deterministic collectible instances for one declared kind.
   * Placement and orientation are engine-owned; every other parameter
   * comes from the item and instance templates verbatim. The stream is
   * seeded by scatter seed plus item name, so adding a kind never
   * reshuffles another kind, and every client derives identical
   * positions, orientations, and instance ids.
   *
   * `bottomLift` is the distance from the instance origin to the model
   * bottom at template scale, supplied by CollectiblesManager from the
   * loaded basis bounds. The item bottom lands floatHeight above the
   * terrain minus the seeded penetration sample, along the placement
   * up axis.
   */
  public static generateCollectibleInstances(
    environment: Environment,
    config: ScatterCollectibleConfig,
    bottomLift: number
  ): ItemInstance[] {
    const seed = environment.scatter?.seed ?? SCATTER_DEFAULTS.seed;
    let salt = 0;
    for (const char of config.item.name) {
      salt = (Math.imul(salt, 31) + char.charCodeAt(0)) | 0;
    }
    const rng = rand(mixScatterSeed(seed, salt));
    const count = config.count ?? SCATTER_COLLECTIBLE_DEFAULTS.count;
    const minHeight = config.minHeight ?? SCATTER_COLLECTIBLE_DEFAULTS.minHeight;
    const maxHeight = config.maxHeight ?? null;
    const maxSlope = config.maxSlope ?? SCATTER_COLLECTIBLE_DEFAULTS.maxSlope;
    const alignment = config.alignment ?? SCATTER_COLLECTIBLE_DEFAULTS.alignment;
    const penetration = config.penetration ?? SCATTER_COLLECTIBLE_DEFAULTS.penetration;
    const floatHeight = config.floatHeight ?? SCATTER_COLLECTIBLE_DEFAULTS.floatHeight;
    const bounds = TerrainManager.getBounds();
    const instances: ItemInstance[] = [];
    for (let i = 0; i < count; i++) {
      for (let attempt = 0; attempt < COLLECTIBLE_PLACEMENT_ATTEMPTS; attempt++) {
        const x = bounds.minX + rng() * (bounds.maxX - bounds.minX);
        const z = bounds.minZ + rng() * (bounds.maxZ - bounds.minZ);
        const groundY = TerrainManager.heightAt(x, z);
        const heightAboveWater = groundY - TerrainManager.levelAt(z);
        if (heightAboveWater < minHeight) continue;
        if (maxHeight !== null && heightAboveWater > maxHeight) continue;
        const normal = TerrainManager.normalAt(x, z);
        const slope = Math.hypot(normal.x, normal.z) / normal.y;
        if (slope > maxSlope) continue;
        const yaw = rng() * Math.PI * 2;
        const sink = penetration[0] + rng() * (penetration[1] - penetration[0]);
        const offset = bottomLift + floatHeight - sink;
        let position: BABYLON.Vector3;
        let rotation: BABYLON.Vector3;
        if (alignment === 'terrain-normal') {
          const up = new BABYLON.Vector3(normal.x, normal.y, normal.z);
          position = new BABYLON.Vector3(x, groundY, z).add(up.scale(offset));
          const axisLength = Math.hypot(normal.z, normal.x);
          const align =
            axisLength > 0
              ? BABYLON.Quaternion.RotationAxis(
                  new BABYLON.Vector3(normal.z / axisLength, 0, -normal.x / axisLength),
                  Math.acos(Math.max(-1, Math.min(1, normal.y)))
                )
              : BABYLON.Quaternion.Identity();
          rotation = BABYLON.Quaternion.RotationAxis(up, yaw).multiply(align).toEulerAngles();
        } else {
          position = new BABYLON.Vector3(x, groundY + offset, z);
          rotation = new BABYLON.Vector3(0, yaw, 0);
        }
        instances.push({
          ...config.instance,
          position,
          rotation,
          instanceName: config.instance.instanceName
            ? `${config.instance.instanceName}-${instances.length + 1}`
            : undefined,
          behavior: config.instance.behavior ? { ...config.instance.behavior } : undefined
        });
        break;
      }
    }
    if (instances.length < count) {
      console.warn(
        `[scatter] collectible "${config.item.name}" placed ${instances.length}/${count}: ` +
          'height/slope filters exhausted the placement budget'
      );
    }
    return instances;
  }

  /** Removes every scatter-owned resource. Safe when nothing is applied. */
  public static clear(): void {
    for (const body of this.colliderBodies) {
      PhysicsManager.disposeCompoundCollider(body);
    }
    this.colliderBodies = [];
    for (const shape of this.colliderShapes) {
      shape.dispose();
    }
    this.colliderShapes = [];
    this.colliderShapeCount = 0;
    this.rockDispose?.();
    this.rockDispose = null;
    this.forestDispose?.();
    this.forestDispose = null;
    this.obstacles = [];
    this.applied = false;
  }

  public static dispose(): void {
    this.clear();
    this.scene = null;
  }

  private static validate(environment: Environment): void {
    if (!environment.scatter) {
      return;
    }
    if (environment.terrain?.type !== 'lake') {
      throw new Error(
        `Environment "${environment.name}" scatter requires lake terrain until generic ` +
          'heightmap scatter lands in Phase 3.3'
      );
    }
    const config = environment.scatter;
    if (config.seed !== undefined && !Number.isInteger(config.seed)) {
      throw new Error(`Scatter seed must be an integer: ${config.seed}`);
    }
    for (const kind of ['trees', 'rocks', 'boulders', 'grass'] as const) {
      const value = config[kind];
      if (value) {
        this.validateKind(kind, value);
      }
    }
    if (config.boulders) {
      this.validateObject('boulders', config.boulders);
      const { maxDynamic, activationDistance } = config.boulders;
      if (maxDynamic !== undefined && (!Number.isInteger(maxDynamic) || maxDynamic <= 0)) {
        throw new Error(`Scatter boulders maxDynamic must be a positive integer: ${maxDynamic}`);
      }
      if (
        activationDistance !== undefined &&
        (!Number.isFinite(activationDistance) || activationDistance <= 0)
      ) {
        throw new Error(
          `Scatter boulders activationDistance must be a finite number > 0: ${activationDistance}`
        );
      }
    }
    if (config.models) {
      const names = new Set<string>();
      for (const model of config.models) {
        if (!model.name.trim()) {
          throw new Error('Scatter model name must be non-empty');
        }
        if (names.has(model.name)) {
          throw new Error(`Duplicate scatter model name: ${model.name}`);
        }
        names.add(model.name);
        if (!model.url.trim()) {
          throw new Error(`Scatter model "${model.name}" url must be non-empty`);
        }
        this.validateKind(`model "${model.name}"`, model);
        this.validateObject(`model "${model.name}"`, model);
      }
    }
    if (config.collectibles) {
      const names = new Set((environment.items ?? []).map((item) => item.name));
      for (const collectible of config.collectibles) {
        this.validateCollectible(collectible, names);
      }
    }
    if (config.boulders) {
      throw new Error('Boulders land in Phase 3.5');
    }
    if (config.models && config.models.length > 0) {
      throw new Error('Scatter models land in Phase 3.5');
    }
    if (config.grass) {
      throw new Error('Grass scatter has no renderer yet');
    }
  }

  private static validateKind(label: string, value: ScatterKindConfig): void {
    if (value.count !== undefined && (!Number.isFinite(value.count) || value.count < 0)) {
      throw new Error(`Scatter ${label} count must be a finite number >= 0: ${value.count}`);
    }
    if (value.scale !== undefined && (!Number.isFinite(value.scale) || value.scale <= 0)) {
      throw new Error(`Scatter ${label} scale must be a finite number > 0: ${value.scale}`);
    }
    if (
      value.minHeight !== undefined &&
      value.maxHeight !== undefined &&
      value.minHeight > value.maxHeight
    ) {
      throw new Error(
        `Scatter ${label} minHeight ${value.minHeight} exceeds maxHeight ${value.maxHeight}`
      );
    }
    if (value.maxSlope !== undefined && (!Number.isFinite(value.maxSlope) || value.maxSlope < 0)) {
      throw new Error(`Scatter ${label} maxSlope must be a finite number >= 0: ${value.maxSlope}`);
    }
  }

  private static validateObject(label: string, value: ScatterObjectConfig): void {
    if (value.mode !== undefined && value.mode !== 'static' && value.mode !== 'dynamic') {
      throw new Error(`Scatter ${label} mode must be static or dynamic: ${value.mode}`);
    }
    if (
      value.alignment !== undefined &&
      value.alignment !== 'vertical' &&
      value.alignment !== 'terrain-normal'
    ) {
      throw new Error(
        `Scatter ${label} alignment must be vertical or terrain-normal: ${value.alignment}`
      );
    }
    if (value.mode === 'dynamic' && value.collision === false) {
      throw new Error(`Scatter ${label} dynamic mode requires collision`);
    }
    if (value.mode === 'dynamic' && value.colliderType === 'MESH') {
      throw new Error(`Scatter ${label} dynamic mode cannot use MESH collider`);
    }
    if (value.density !== undefined && (!Number.isFinite(value.density) || value.density <= 0)) {
      throw new Error(`Scatter ${label} density must be a finite number > 0: ${value.density}`);
    }
    if (value.friction !== undefined && (!Number.isFinite(value.friction) || value.friction < 0)) {
      throw new Error(`Scatter ${label} friction must be a finite number >= 0: ${value.friction}`);
    }
    if (value.penetration !== undefined) {
      const [min, max] = value.penetration;
      if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) {
        throw new Error(
          `Scatter ${label} penetration must be a finite [min, max] range: ${value.penetration}`
        );
      }
    }
  }

  private static validateCollectible(
    config: ScatterCollectibleConfig,
    names: Set<string>
  ): void {
    const { item, instance } = config;
    if (!item.name.trim()) {
      throw new Error('Scatter collectible item name must be non-empty');
    }
    if (names.has(item.name)) {
      throw new Error(
        `Scatter collectible name "${item.name}" collides with an authored or scattered item`
      );
    }
    names.add(item.name);
    if (!item.url.trim()) {
      throw new Error(`Scatter collectible "${item.name}" url must be non-empty`);
    }
    if (!Number.isFinite(item.minImpulseForCollection) || item.minImpulseForCollection < 0) {
      throw new Error(
        `Scatter collectible "${item.name}" minImpulseForCollection must be a finite number >= 0`
      );
    }
    if (
      item.creditValue !== undefined &&
      (!Number.isFinite(item.creditValue) || item.creditValue < 0)
    ) {
      throw new Error(`Scatter collectible "${item.name}" creditValue must be >= 0`);
    }
    if (!Number.isFinite(instance.scale) || instance.scale <= 0) {
      throw new Error(`Scatter collectible "${item.name}" instance scale must be > 0`);
    }
    if (!Number.isFinite(instance.mass) || instance.mass < 0) {
      throw new Error(`Scatter collectible "${item.name}" instance mass must be >= 0`);
    }
    if (config.count !== undefined && (!Number.isInteger(config.count) || config.count < 0)) {
      throw new Error(
        `Scatter collectible "${item.name}" count must be a non-negative integer: ${config.count}`
      );
    }
    if (
      config.minHeight !== undefined &&
      config.maxHeight !== undefined &&
      config.minHeight > config.maxHeight
    ) {
      throw new Error(
        `Scatter collectible "${item.name}" minHeight exceeds maxHeight`
      );
    }
    if (
      config.maxSlope !== undefined &&
      (!Number.isFinite(config.maxSlope) || config.maxSlope < 0)
    ) {
      throw new Error(`Scatter collectible "${item.name}" maxSlope must be >= 0`);
    }
    if (
      config.alignment !== undefined &&
      config.alignment !== 'vertical' &&
      config.alignment !== 'terrain-normal'
    ) {
      throw new Error(
        `Scatter collectible "${item.name}" alignment must be vertical or terrain-normal`
      );
    }
    if (config.penetration !== undefined) {
      const [min, max] = config.penetration;
      if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) {
        throw new Error(
          `Scatter collectible "${item.name}" penetration must be a finite [min, max] range`
        );
      }
    }
    if (
      config.floatHeight !== undefined &&
      (!Number.isFinite(config.floatHeight) || config.floatHeight < 0)
    ) {
      throw new Error(
        `Scatter collectible "${item.name}" floatHeight must be a finite number >= 0: ${config.floatHeight}`
      );
    }
  }
}
