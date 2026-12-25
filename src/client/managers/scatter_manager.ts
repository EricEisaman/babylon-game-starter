// ============================================================================
// SCATTER MANAGER
// Trees, rocks, and later grass on procedural terrain. Opt-in per
// environment through the scatter section. TerrainManager owns terrain
// height and normal sampling; scatter owns its instanced meshes,
// materials, and proxy colliders. Visual meshes are always
// physics-ignored. SceneManager clears scatter before terrain.
// ============================================================================

import type { Scene } from '@babylonjs/core';

import { SCATTER_DEFAULTS } from '../config/assets';
import { WATER_ASSET_BASE_URL } from '../config/water';

import { LightingManager } from './lighting_manager';
import { PhysicsManager } from './physics_manager';
import { TerrainManager } from './terrain_manager';
import { createLakeForest } from './water/lake_forest';

import type { Environment } from '../types/environment';

const LAKE_FOREST_URL = `${WATER_ASSET_BASE_URL}lake-terrain/forest.webp`;

export class ScatterManager {
  public static readonly managerName = 'scatter';
  private static scene: Scene | null = null;
  private static forestDispose: (() => void) | null = null;
  private static applied = false;

  public static initialize(scene: BABYLON.Scene): void {
    this.scene = scene as unknown as Scene;
  }

  public static isApplied(): boolean {
    return this.applied;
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
    const forest = createLakeForest(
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
      }
    );
    for (const mesh of forest.meshes) {
      PhysicsManager.markIgnored(mesh);
    }
    this.forestDispose = forest.dispose;
    this.applied = true;
    console.log(`[scatter] applied ${environment.name} seed=${SCATTER_DEFAULTS.seed}`);
  }

  /** Removes every scatter-owned resource. Safe when nothing is applied. */
  public static clear(): void {
    this.forestDispose?.();
    this.forestDispose = null;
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
        `Environment "${environment.name}" scatter requires lake terrain until Phase 3`
      );
    }
    const config = environment.scatter;
    if (config.seed !== undefined && config.seed !== SCATTER_DEFAULTS.seed) {
      throw new Error('Scatter seed changes land in Phase 3');
    }
    for (const kind of ['trees', 'rocks'] as const) {
      const value = config[kind];
      if (
        value === false ||
        (value &&
          (value.count !== undefined ||
            value.minHeight !== undefined ||
            value.maxHeight !== undefined ||
            value.maxSlope !== undefined ||
            (value.scale !== undefined && value.scale !== 1)))
      ) {
        throw new Error('Scatter kind options land in Phase 3');
      }
    }
    if (config.grass) {
      throw new Error('Grass scatter lands in Phase 3');
    }
  }
}
