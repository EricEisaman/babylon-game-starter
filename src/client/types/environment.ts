// ============================================================================
// ENVIRONMENT TYPE DEFINITIONS
// ============================================================================

import type { BehaviorConfig, FallRespawnConfig } from './behaviors';
import type { ItemEffectKind } from './config';
import type { EffectType, EnvironmentOverlayBinding, FogParticleConfig } from './effects';
import type { AuthoredLightConfig, LightingConfig } from './lighting';
import type { ScatterConfig } from './scatter';
import type { SkyConfig } from './sky';
import type { EnvironmentStateEventsConfig } from './state_events';
import type { TerrainConfig } from './terrain';
import type { UnderwaterConfig } from './underwater';
import type { VehicleEnvironmentSection } from './vehicles';
import type { WaterBodyConfig } from './water';

export const OBJECT_ROLE = {
  DYNAMIC_BOX: 'DYNAMIC_BOX',
  DYNAMIC: 'DYNAMIC',
  PIVOT_BEAM: 'PIVOT_BEAM'
} as const;

export type ObjectRole = (typeof OBJECT_ROLE)[keyof typeof OBJECT_ROLE];

export interface LightmappedMesh {
  readonly name: string;
  readonly level: number;
}

export type ColliderType = 'BOX' | 'SPHERE' | 'CAPSULE' | 'CYLINDER' | 'CONVEX_HULL' | 'MESH';

export type CutSceneType = 'image' | 'video';

/**
 * Per-environment camera behavior:
 * - `thirdPerson`: locked to the smooth-follow third-person camera.
 * - `topDown`: locked to the overhead top-down camera.
 * - `cycle`: starts in third person; the user can switch between third person and top down
 *   via the camera-mode key (2) or the Settings "Camera View" control.
 */
/** Concrete camera views. Add future modes here (e.g. 'firstPerson', 'isometric'). */
export type CameraViewMode = 'thirdPerson' | 'topDown';
/** Per-environment camera behavior: a concrete view, or 'cycle' to allow user switching. */
export type CameraMode = CameraViewMode | 'cycle';

export interface CutScene {
  readonly type: CutSceneType;
  readonly visualUrl: string;
  readonly audioUrl?: string;
  /**
   * When true, the target environment may load while this cutscene plays. When false or omitted,
   * the environment loads only after cutscene playback ends.
   */
  readonly concurrent?: boolean;
  /**
   * When true, the cutscene image or video opacity eases from 0 to 1 so the visual appears from black.
   */
  readonly fadeInEnabled?: boolean;
  /**
   * When true, the cutscene image or video opacity eases from 1 to 0 before the overlay is removed.
   */
  readonly fadeOutEnabled?: boolean;
  /** Duration in ms for each fade phase that is enabled; defaults to 600 when omitted. */
  readonly fadeDurationMs?: number;
}

export interface PhysicsConfig {
  /**
   * Whole authored model gets static MESH colliders, skipping physics-ignored
   * meshes. Absent or false means no model bodies: colliders come only from
   * named physicsObjects, lightmappedMeshes, terrain, or scatter.
   */
  readonly model?: boolean;
}

export interface PhysicsObject {
  readonly name: string;
  readonly mass: number;
  readonly scale: number;
  readonly role: ObjectRole;
  readonly colliderType?: ColliderType;
  readonly friction?: number;
  readonly effect?: EffectType;
  readonly behavior?: BehaviorConfig;
}

export interface EnvironmentParticle {
  readonly name: string; // Name of the particle snippet to use
  readonly position: BABYLON.Vector3; // Position where the particle should be created
  readonly updateSpeed?: number; // Optional update speed for the particle system
  readonly instanceName?: string; // Optional instance name for behavior registration
  readonly behavior?: BehaviorConfig; // Optional behavior configuration
  readonly fog?: Partial<FogParticleConfig>; // Per-instance fog overrides when using a fog snippet
}

export interface BackgroundMusicConfig {
  readonly url: string;
  readonly volume: number;
}

export interface AmbientSoundConfig {
  readonly url: string;
  readonly volume: number;
  /**
   * Positional sounds fade with distance from `position`. Set false for an
   * environment-wide bed heard everywhere at `volume`. Defaults to true.
   */
  readonly positional?: boolean;
  /** Required when positional; ignored when `positional` is false. */
  readonly position?: BABYLON.Vector3;
  readonly rollOff?: number; // Defaults to 1, positional only
  /** Distance where falloff starts; full volume inside it. Defaults to 1. */
  readonly minDistance?: number;
  readonly maxDistance?: number; // Linear distance model only, positional only
  /**
   * Volume forced while the camera is underwater, restored to `volume`
   * above the surface. Omit to leave the sound unchanged underwater.
   */
  readonly underwaterVolume?: number;
}

/**
 * Gaussian-splat environment assets. When `splat` is present the environment is a
 * "splat environment" (not a standard mesh world): the visible world is the splat,
 * Havok/click targets come from a **separate** invisible collider GLB, and navigation
 * comes from a prebaked Recast navmesh. Presence of `splat` selects
 * `SceneManager.loadSplatEnvironment` instead of `ImportMeshAsync(model)` +
 * `setupEnvironmentPhysics`. The three assets are authored in the same untransformed
 * (left-handed) space so the usual GLB X-invert/lightmap paths are skipped.
 */
export interface SplatAsset {
  readonly url: string;
}

export interface ColliderMeshAsset {
  readonly url: string;
}

export interface NavMeshAsset {
  readonly url: string;
}

export interface Environment {
  readonly name: string;
  readonly model: string;
  isDefault?: boolean;
  /** Visible Gaussian splat (.ply/.spz/.splat). Presence marks this as a splat environment (`model` unused). */
  readonly splat?: SplatAsset;
  /**
   * Dedicated invisible triangle mesh (.glb / prefer `*.collision.glb`) for Havok static MESH
   * bodies and click-to-move picks. Never the splat itself; loaded only on the splat path.
   */
  readonly colliderMesh?: ColliderMeshAsset;
  /** Prebaked Recast navmesh binary (.nav) consumed via recast-navigation's importNavMesh. */
  readonly navmesh?: NavMeshAsset;
  /** Procedural terrain. Presence replaces the authored model or splat world. */
  readonly terrain?: TerrainConfig;
  /** Trees, rocks, and later grass on procedural terrain. */
  readonly scatter?: ScatterConfig;
  /** Separate water bodies. Generated when meshes are omitted, authored when named. */
  readonly water?: readonly WaterBodyConfig[];
  /** Opt-in submersion tracking and effects. `{}` enables defaults. */
  readonly underwater?: UnderwaterConfig;
  /** Per-event sound and custom handler bindings for camera and character state. */
  readonly stateEvents?: EnvironmentStateEventsConfig;
  /** By-type vehicle spawns, spawned after water applies. */
  readonly vehicles?: VehicleEnvironmentSection;
  /** Enables hybrid click-to-move for this environment (requires `navmesh` + `colliderMesh`). */
  readonly clickToMove?: boolean;
  /**
   * World-space Y added to navmesh points (spawn snap + path waypoints) so the prebaked navmesh
   * can be nudged to sit on the visible floor. Applied after `scale`. Defaults to 0.
   */
  readonly navmeshOffsetY?: number;
  /**
   * World-space Y offset applied to the invisible collider mesh root (Havok + click pick target).
   * Applied after `scale`, independent of `navmeshOffsetY`. Defaults to 0.
   */
  readonly floorMeshOffsetY?: number;
  readonly lightmap: string;
  readonly scale: number;
  readonly lightmappedMeshes: readonly LightmappedMesh[];
  readonly physicsObjects: readonly PhysicsObject[];
  /** Opt-in environment physics. Absent means no whole-model colliders. */
  readonly physics?: PhysicsConfig;
  locked?: boolean; // Locked state - runtime state managed separately via EnvironmentLock utility
  /** Authored sky. Absent means no authored sky; terrain brings procedural sky by default. */
  readonly sky?: SkyConfig;
  /**
   * Beginner lighting rig. Terrain brings it by default; `false` opts out.
   * Authored environments opt in with `{}` or overrides. Absent keeps the
   * default hemisphere or authored `lights` behavior.
   */
  readonly lighting?: LightingConfig | false;
  readonly spawnPoint: BABYLON.Vector3; // Spawn point for this environment
  readonly spawnRotation: BABYLON.Vector3; // Spawn rotation for this environment
  readonly transitionPosition?: BABYLON.Vector3; // Optional transition position during environment change
  readonly transitionRotation?: BABYLON.Vector3; // Optional transition rotation during environment change
  readonly particles?: readonly EnvironmentParticle[]; // Optional environment particles
  readonly items?: readonly ItemConfig[]; // Optional items configuration for this environment
  readonly backgroundMusic?: BackgroundMusicConfig; // Optional looping non-positional BGM
  readonly ambientSounds?: readonly AmbientSoundConfig[]; // Optional ambient sounds, positional unless positional: false
  readonly lights?: readonly AuthoredLightConfig[]; // Authored environment lights
  readonly cameraOffset?: BABYLON.Vector3; // Optional camera offset for this environment
  /** Camera behavior for this environment (third person, top down, or user-cyclable). Defaults to `thirdPerson`. */
  readonly cameraMode?: CameraMode;
  /**
   * Starting view when `cameraMode` is 'cycle'. Ignored for non-cycle modes (those lock to the
   * mode itself). Defaults to 'thirdPerson'.
   */
  readonly initialCameraView?: CameraViewMode;
  /**
   * Top-down camera offset (when `topDownFollow`) or fixed world position (when not). Defaults to
   * `CONFIG.CAMERA.TOP_DOWN_OFFSET` (0,20,-1) — slightly behind the character to avoid a degenerate
   * straight-down look that makes the camera rotation flip.
   */
  readonly topDownCamera?: BABYLON.Vector3;
  /** When true, the top-down camera looks at the character; otherwise it looks straight down. Defaults to true. */
  readonly topDownLookAt?: boolean;
  /**
   * When true, the top-down camera follows the character (staying at `topDownCamera` above them).
   * When false, it stays at the fixed world position `topDownCamera`. Defaults to true.
   */
  readonly topDownFollow?: boolean;
  readonly cutScene?: CutScene; // Optional cutscene to play when switching to this environment
  /**
   * Optional fall-off-map tuning and per-environment `onRespawnedHandlerId`. Fall respawn to this
   * env’s spawn (or cross-env when configured) is always active without this block.
   */
  readonly fallRespawn?: FallRespawnConfig;
  /** Full-screen overlays (SFE / NME / dom) — cleared on every environment switch. */
  readonly overlays?: readonly EnvironmentOverlayBinding[];
}

export interface ItemConfig {
  readonly name: string;
  readonly url: string;
  readonly collectible: boolean;
  readonly creditValue?: number;
  readonly minImpulseForCollection: number;
  readonly instances: readonly ItemInstance[];
  readonly inventory?: boolean;
  readonly thumbnail?: string;
  readonly itemEffectKind?: ItemEffectKind;
  /** Optional simulation collect role when CONFIG.SIMULATION.ENABLED. */
  readonly collectRole?: string;
}

export interface ItemInstance {
  readonly position: BABYLON.Vector3;
  readonly scale: number;
  readonly rotation: BABYLON.Vector3;
  readonly mass: number;
  readonly colliderType?: ColliderType;
  readonly friction?: number;
  readonly instanceName?: string;
  readonly effect?: EffectType;
  readonly behavior?: BehaviorConfig;
  /** NME snippet id applied to spawned mesh (no #nm prefix in GLB name). */
  readonly materialSnippetId?: string;
}
