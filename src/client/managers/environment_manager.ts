// ============================================================================
// ENVIRONMENT MANAGER INTERFACE
// Every environment-scoped manager satisfies this shape or typecheck fails
// at the registry. initialize runs once, apply runs per environment load,
// clear removes everything apply created and is safe when nothing applied,
// dispose removes observers and releases the scene. SceneManager clears
// and disposes in reverse registry order. Each manager owns one config
// section; absent section means the system does not exist for that
// environment. ApplyResult is what apply produces for direct callers.
// The registry stores EnvironmentManager<unknown> because it only
// clears and disposes; SceneManager consumes results directly.
// ============================================================================

import type { CharacterController } from '../controllers/character_controller';
import type { AbstractMesh } from '../types/babylon_types';
import type { Environment } from '../types/environment';
import type { AtmosphereState } from '../types/sky';

export interface EnvironmentApplyContext {
  /** Produced by SkyManager.apply; required by LightingManager. */
  readonly atmosphere?: AtmosphereState;
  /** Meshes imported for authored-model environments; read by WaterManager. */
  readonly importedMeshes?: readonly AbstractMesh[];
}

export interface EnvironmentManager<ApplyResult = void> {
  readonly managerName: string;
  initialize(
    scene: BABYLON.Scene,
    camera?: BABYLON.Camera | null,
    characterController?: CharacterController | null
  ): void;
  apply(
    environment: Environment,
    context?: EnvironmentApplyContext
  ): ApplyResult | Promise<ApplyResult>;
  clear(): void;
  dispose(): void;
}
