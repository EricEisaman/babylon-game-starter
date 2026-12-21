// ============================================================================
// VEHICLES MANAGER (PLAN.md phase D)
// Static initialize-once / apply-per-environment / clear-on-switch pattern,
// same lifecycle contract as WaterManager (PLAN.md §13). D1 scope: spawn the
// procedural lakeLaunch and lakeKayak models from the environment's by-type
// vehicles section (section 18). Drive, buoyancy, wake emission, possession,
// and autonomous schedule land in D2-D4 and E/F.
// ============================================================================

import type { Scene, TransformNode } from '@babylonjs/core';
import { Vector3 } from '@babylonjs/core';

import { VEHICLES_CONFIG } from '../config/vehicles';

import { createLakeKayak } from './vehicles/lake_kayak';
import { createLakeLaunch, type LakeLaunchModel } from './vehicles/lake_launch';
import { WaterManager } from './water_manager';

import type { Environment } from '../types/environment';
import type { BoatModelId, VehicleSpawnConfig, VehicleType } from '../types/vehicles';

interface SpawnedVehicle {
  readonly type: VehicleType;
  readonly name: string;
  readonly modelId: BoatModelId;
  readonly spawn: VehicleSpawnConfig;
  readonly model: LakeLaunchModel;
}

export class VehiclesManager {
  private static scene: Scene | null = null;
  private static readonly vehicles: SpawnedVehicle[] = [];

  public static initialize(scene: BABYLON.Scene): void {
    // BABYLON.* and @babylonjs/core types are distinct declarations in this
    // project; same cast WaterManager.initialize uses.
    this.scene = scene as unknown as Scene;
  }

  /**
   * Spawns every vehicle declared in `environment.vehicles`. Called once per
   * environment load after WaterManager.applyLakeEnvironment so hull heights
   * sample the live wave-displaced surface. No-op when the section is absent.
   */
  public static applyEnvironmentVehicles(environment: Environment): void {
    this.clearVehicles();
    const section = environment.vehicles;
    if (!section) {
      return;
    }
    for (const spawn of section.boat ?? []) {
      this.spawnBoat(spawn);
    }
  }

  private static spawnBoat(spawn: VehicleSpawnConfig): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    // Phase I owns the GLB path (modelUrl + normalization wrapper); until then
    // every instance resolves to its procedural model definition.
    const definition = VEHICLES_CONFIG.boat.model.models[spawn.model];
    const model =
      spawn.model === 'lakeKayak'
        ? createLakeKayak(scene, spawn.name)
        : createLakeLaunch(scene, {
            name: spawn.name,
            showSkipper: spawn.showSkipper
          });
    const root: TransformNode = model.root;

    // Hull sits on the sampled wave surface plus the model's waterline offset,
    // matching SigmaWater.setupSceneObjects (boatWaterHeight + boatYOffset).
    const surface = WaterManager.isApplied()
      ? WaterManager.sampleWaterSurface(spawn.position.x, spawn.position.z)
      : { height: 0, normal: Vector3.Up() };
    const yOffset = spawn.yOffset ?? definition.defaultYOffset;
    root.position.set(spawn.position.x, surface.height + yOffset, spawn.position.z);
    root.rotation.y =
      ((spawn.headingDegrees ?? VEHICLES_CONFIG.boat.spawn.defaultHeadingDegrees) * Math.PI) / 180;

    // Replicated root contract (section 18/19): unparented, bow +Z at heading 0.
    // proceduralScale is the WaterControls boat-scale parameter; it is 1 by
    // default and any non-1 value is a user tuning override.
    const scale = VEHICLES_CONFIG.boat.spawn.proceduralScale.value;
    if (scale !== 1) {
      root.scaling.setAll(scale);
    }

    for (const mesh of root.getChildMeshes()) {
      WaterManager.addShadowCaster(mesh);
      mesh.isPickable = false;
    }

    this.vehicles.push({
      type: 'boat',
      name: spawn.name,
      modelId: spawn.model,
      spawn,
      model
    });
  }

  /** Removes every spawned vehicle. Called on environment switch and dispose. */
  public static clearVehicles(): void {
    for (const vehicle of this.vehicles.splice(0)) {
      vehicle.model.dispose();
    }
  }

  public static dispose(): void {
    this.clearVehicles();
    this.scene = null;
  }
}
