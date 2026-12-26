// Registry in apply order. SceneManager clears and disposes in reverse.
// Apply results are consumed by SceneManager direct calls, not here.
// Adding a manager here without the full lifecycle fails typecheck.
import { LightingManager } from './lighting_manager';
import { OverlayManager } from './overlay_manager';
import { PhysicsManager } from './physics_manager';
import { ScatterManager } from './scatter_manager';
import { SkyManager } from './sky_manager';
import { StateEventManager } from './state_event_manager';
import { TerrainManager } from './terrain_manager';
import { UnderwaterManager } from './underwater_manager';
import { VehiclesManager } from './vehicles_manager';
import { WaterManager } from './water_manager';

import type { EnvironmentManager } from './environment_manager';

export const ENVIRONMENT_MANAGERS: readonly EnvironmentManager<unknown>[] = [
  SkyManager,
  LightingManager,
  TerrainManager,
  ScatterManager,
  WaterManager,
  StateEventManager,
  UnderwaterManager,
  PhysicsManager,
  VehiclesManager,
  OverlayManager
];
