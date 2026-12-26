// ============================================================================
// UNDERWATER MANAGER
// Camera and character medium tracking through orthogonal FSM regions.
// Continuous depth, speed, and factor values live in FSM context; discrete
// transitions emit state events for sound and custom handlers.
// ============================================================================

import { UNDERWATER_DEFAULTS, UNDERWATER_LENS_DEFAULTS } from '../config/assets';
import { CHARACTER_STATES } from '../config/character_states';
import { FiniteStateMachine } from '../state/finite_state_machine';

import { AudioManager } from './audio_manager';
import { LightingManager } from './lighting_manager';
import { StateEventManager } from './state_event_manager';
import {
  UnderwaterBubbles,
  resolveUnderwaterBubbles,
  type UnderwaterBubbleSourceState
} from './underwater_bubbles';
import { WaterManager } from './water_manager';

import type {
  CharacterController,
  CharacterStateTransition
} from '../controllers/character_controller';
import type { StateTransition } from '../state/finite_state_machine';
import type { Environment } from '../types/environment';
import type { CharacterStateEventName, StateEventName, StateSubject } from '../types/state_events';
import type { UnderwaterLensConfig, UnderwaterMode } from '../types/underwater';

const ENTER_DEPTH = 0.08;
const EXIT_DEPTH = -0.08;
const BAND_EXIT_DEPTH = -0.02;
const CAMERA_SUBMERGED_DEPTH = 0.35;
const CAMERA_DRY_DEPTH = 0.05;
const NO_SURFACE_DEPTH = -999;
const FACTOR_RESPONSE = 6;
const STEP_MIN_SPEED = 0.5;

interface CameraRegions {
  medium: string;
  immersion: string;
}

interface CharacterRegions {
  medium: string;
  immersion: string;
  support: string;
  locomotion: string;
}

interface CameraContext {
  depth: number;
  surfaceHeight: number | null;
  submergedFactor: number;
  speed: number;
  verticalVelocity: number;
  horizontalSpeed: number;
}

type CharacterContext = CameraContext & {
  depthFeet: number;
  depthWaist: number;
  depthChest: number;
  depthHead: number;
  height: number;
};

interface MediumRelationships {
  waterBodyId: string | null;
  environmentName: string | null;
  targetId: string | null;
}

type CameraFsm = FiniteStateMachine<CameraRegions, CameraContext, MediumRelationships>;
type CharacterFsm = FiniteStateMachine<CharacterRegions, CharacterContext, MediumRelationships>;

const IMMERSION_ORDER: Record<string, number> = {
  dry: 0,
  feet: 1,
  waist: 2,
  chest: 3,
  submerged: 4
};

export class UnderwaterManager {
  public static readonly managerName = 'underwater';
  private static scene: BABYLON.Scene | null = null;
  private static camera: BABYLON.Camera | null = null;
  private static characterController: CharacterController | null = null;
  private static updateObserver: BABYLON.Observer<BABYLON.Scene> | null = null;
  private static environment: Environment | null = null;
  private static applied = false;
  private static cameraEnabled = true;
  private static characterEnabled = true;
  private static cameraMode: UnderwaterMode = UNDERWATER_DEFAULTS.camera;
  private static characterMode: UnderwaterMode = UNDERWATER_DEFAULTS.character;
  private static cameraFsm: CameraFsm | null = null;
  private static characterFsm: CharacterFsm | null = null;
  private static cameraFactor = 0;
  private static characterFactor = 0;
  private static fogColor: readonly [number, number, number] | null = null;
  private static fogDensity = 0;
  private static baseClearColor: BABYLON.Color4 | null = null;
  private static baseFogColor: BABYLON.Color3 | null = null;
  private static baseFogDensity = 0;
  private static baseFogMode = BABYLON.Scene.FOGMODE_NONE;
  private static lastCameraPosition: BABYLON.Vector3 | null = null;
  private static stepDistance = 0;
  private static bubbles: UnderwaterBubbles | null = null;
  private static cameraBubbleSource: UnderwaterBubbleSourceState | null = null;
  private static characterBubbleSource: UnderwaterBubbleSourceState | null = null;
  private static cameraSurfaceHeight: number | null = null;
  private static lensSettings: Required<UnderwaterLensConfig> | null = null;
  private static lensWetness = 0;
  private static cameraDepth = NO_SURFACE_DEPTH;

  public static initialize(
    scene: BABYLON.Scene,
    camera: BABYLON.Camera | null,
    characterController: CharacterController | null
  ): void {
    this.scene = scene;
    this.camera = camera;
    this.setCharacterController(characterController);
    const nowMs = performance.now();
    this.cameraFsm ??= this.createCameraFsm(nowMs);
    this.characterFsm ??= this.createCharacterFsm(nowMs);
    this.updateObserver ??= scene.onBeforeRenderObservable.add(() => {
      this.update();
    });
  }

  public static setCamera(camera: BABYLON.Camera | null): void {
    this.camera = camera;
    this.lastCameraPosition = null;
    this.cameraBubbleSource = null;
  }

  public static apply(environment: Environment): void {
    if (!this.scene || !this.cameraFsm || !this.characterFsm) {
      throw new Error('UnderwaterManager.initialize must run before apply');
    }
    if (!environment.underwater && !environment.stateEvents) {
      // Sky and lighting already applied this environment; do not restore
      // the previous environment base values over them.
      this.clear(false);
      return;
    }
    this.environment = environment;
    this.applied = true;
    this.cameraEnabled = environment.underwater?.camera !== false;
    this.characterEnabled = environment.underwater?.character !== false;
    this.cameraMode =
      environment.underwater?.camera === false
        ? UNDERWATER_DEFAULTS.camera
        : (environment.underwater?.camera ?? UNDERWATER_DEFAULTS.camera);
    this.characterMode =
      environment.underwater?.character === false
        ? UNDERWATER_DEFAULTS.character
        : (environment.underwater?.character ?? UNDERWATER_DEFAULTS.character);
    const bubbleSettings = resolveUnderwaterBubbles(
      environment.underwater?.bubbles,
      environment.name
    );
    const fog = environment.underwater?.fog;
    this.fogColor = fog === false ? null : (fog?.color ?? UNDERWATER_DEFAULTS.fog.color);
    this.fogDensity = fog === false ? 0 : (fog?.density ?? UNDERWATER_DEFAULTS.fog.density);
    if (!Number.isFinite(this.fogDensity) || this.fogDensity < 0) {
      throw new Error(
        `Environment "${environment.name}" underwater fog density must be finite and >= 0, got ${this.fogDensity}`
      );
    }
    if (
      this.fogColor &&
      (this.fogColor.length !== 3 ||
        this.fogColor.some((value) => !Number.isFinite(value) || value < 0))
    ) {
      throw new Error(
        `Environment "${environment.name}" underwater fog color must be three finite values >= 0`
      );
    }
    const lens = environment.underwater?.lensEffect;
    this.lensSettings = lens
      ? {
          drops:
            lens === true
              ? UNDERWATER_LENS_DEFAULTS.drops
              : (lens.drops ?? UNDERWATER_LENS_DEFAULTS.drops),
          dripTime:
            lens === true
              ? UNDERWATER_LENS_DEFAULTS.dripTime
              : (lens.dripTime ?? UNDERWATER_LENS_DEFAULTS.dripTime),
          strength:
            lens === true
              ? UNDERWATER_LENS_DEFAULTS.strength
              : (lens.strength ?? UNDERWATER_LENS_DEFAULTS.strength)
        }
      : null;
    if (
      this.lensSettings &&
      (!Number.isFinite(this.lensSettings.drops) ||
        this.lensSettings.drops < 0 ||
        this.lensSettings.drops > 1 ||
        !Number.isFinite(this.lensSettings.dripTime) ||
        this.lensSettings.dripTime <= 0 ||
        !Number.isFinite(this.lensSettings.strength) ||
        this.lensSettings.strength < 0)
    ) {
      throw new Error(
        `Environment "${environment.name}" underwater lensEffect needs drops 0 to 1, dripTime > 0, strength >= 0`
      );
    }
    this.lensWetness = 0;
    this.cameraDepth = NO_SURFACE_DEPTH;
    this.bubbles?.dispose();
    this.bubbles = bubbleSettings ? new UnderwaterBubbles(this.scene, bubbleSettings) : null;
    this.cameraBubbleSource = null;
    this.characterBubbleSource = null;
    this.cameraSurfaceHeight = null;
    this.baseClearColor = this.scene.clearColor.clone();
    this.baseFogColor = this.scene.fogColor.clone();
    this.baseFogDensity = this.scene.fogDensity;
    this.baseFogMode = this.scene.fogMode;
    const nowMs = performance.now();
    this.cameraFsm.reset(nowMs, {}, { environmentName: environment.name, targetId: 'character' });
    this.characterFsm.reset(nowMs, {}, { environmentName: environment.name });
    this.cameraFactor = 0;
    this.characterFactor = 0;
    this.lastCameraPosition = null;
    this.stepDistance = 0;
    WaterManager.setUnderwaterFactor(0);
    AudioManager.setAmbientUnderwater(false);
    this.applyFogBlend(0);
    console.log(
      `[state] tracking ${environment.name} camera=${this.cameraEnabled ? this.cameraMode : 'off'} character=${this.characterEnabled ? this.characterMode : 'off'} bubbles=${bubbleSettings ? bubbleSettings.source : 'off'} lens=${this.lensSettings ? 'on' : 'off'}`
    );
  }

  public static clear(restoreScene = true): void {
    this.applied = false;
    this.environment = null;
    this.cameraFactor = 0;
    this.characterFactor = 0;
    this.lastCameraPosition = null;
    this.stepDistance = 0;
    const nowMs = performance.now();
    this.cameraFsm?.reset(nowMs);
    this.characterFsm?.reset(nowMs);
    this.bubbles?.dispose();
    this.bubbles = null;
    this.cameraBubbleSource = null;
    this.characterBubbleSource = null;
    this.cameraSurfaceHeight = null;
    this.lensSettings = null;
    this.lensWetness = 0;
    this.cameraDepth = NO_SURFACE_DEPTH;
    LightingManager.setUnderwaterFog(null, 0, 0);
    if (restoreScene && this.scene && this.baseClearColor && this.baseFogColor) {
      this.scene.clearColor.copyFrom(this.baseClearColor);
      this.scene.fogColor.copyFrom(this.baseFogColor);
      this.scene.fogDensity = this.baseFogDensity;
      this.scene.fogMode = this.baseFogMode;
    }
    this.fogColor = null;
    this.fogDensity = 0;
    this.baseClearColor = null;
    this.baseFogColor = null;
    this.baseFogDensity = 0;
    this.baseFogMode = BABYLON.Scene.FOGMODE_NONE;
    WaterManager.setUnderwaterFactor(0);
    AudioManager.setAmbientUnderwater(false);
  }

  public static dispose(): void {
    if (this.scene && this.updateObserver) {
      this.scene.onBeforeRenderObservable.remove(this.updateObserver);
    }
    this.updateObserver = null;
    this.setCharacterController(null);
    this.clear();
    this.scene = null;
    this.camera = null;
  }

  public static isApplied(): boolean {
    return this.applied;
  }

  public static getCameraSnapshot() {
    return this.cameraFsm?.snapshot() ?? null;
  }

  public static getCharacterSnapshot() {
    return this.characterFsm?.snapshot() ?? null;
  }

  public static getCameraFactor(): number {
    return this.cameraFactor;
  }

  public static getCharacterFactor(): number {
    return this.characterFactor;
  }

  private static setCharacterController(controller: CharacterController | null): void {
    if (this.characterController === controller) {
      return;
    }
    this.characterController?.setStateTransitionHandler(null);
    this.characterController = controller;
    this.characterBubbleSource = null;
    this.characterController?.setStateTransitionHandler((transition) => {
      this.handleCharacterTransition(transition);
    });
  }

  private static update(): void {
    if (!this.applied || !this.scene || !this.environment) {
      return;
    }
    const nowMs = performance.now();
    const dt = Math.min(0.1, Math.max(0, this.scene.getEngine().getDeltaTime() / 1000));
    if (this.cameraEnabled) {
      this.updateCamera(nowMs, dt);
    } else {
      this.cameraFactor = this.dampFactor(this.cameraFactor, 0, dt);
      this.cameraBubbleSource = null;
    }
    if (this.characterEnabled) {
      this.updateCharacter(nowMs, dt);
    } else {
      this.characterFactor = this.dampFactor(this.characterFactor, 0, dt);
      this.characterBubbleSource = null;
    }
    this.updateLensWetness(dt);
    WaterManager.setUnderwaterFactor(this.cameraFactor);
    AudioManager.setAmbientUnderwater(this.cameraEnabled && this.cameraDepth > 0);
    this.applyFogBlend(this.cameraFactor);
    const bubbleSources = [this.cameraBubbleSource, this.characterBubbleSource].filter(
      (source): source is UnderwaterBubbleSourceState => source !== null
    );
    this.bubbles?.update(dt, bubbleSources);
  }

  /**
   * Lens wetness lives only in the band from the surface up to
   * roughly 0.3 m above it. Below the surface the lens is
   * submerged and droplets do not exist, so the view up
   * through the surface underside stays clean. Wetness is
   * full at the surface and fades to zero at 0.3 m above.
   * No lens config means no wetness and no cost.
   */
  private static updateLensWetness(dt: number): void {
    if (!this.lensSettings || !this.cameraEnabled) {
      this.lensWetness = 0;
      return;
    }
    if (this.cameraDepth >= 0) {
      this.lensWetness = 0;
      return;
    }
    const heightAbove = -this.cameraDepth;
    const band = 0.3;
    if (heightAbove > band) {
      this.lensWetness = this.clamp(this.lensWetness - dt / 0.45, 0, 1);
      return;
    }
    const target = this.clamp(1 - heightAbove / band, 0, 1);
    const rate = target > this.lensWetness ? dt / 0.15 : dt / 0.6;
    const delta = this.clamp(target - this.lensWetness, -rate, rate);
    this.lensWetness = this.clamp(this.lensWetness + delta, 0, 1);
  }

  private static applyFogBlend(factor: number): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    const clamped = this.clamp(factor, 0, 1);
    const volumetricActive = LightingManager.setUnderwaterFog(
      this.fogColor,
      this.fogDensity,
      clamped,
      this.cameraSurfaceHeight ?? WaterManager.getLakeLevel(),
      this.lensSettings
        ? {
            wetness: this.lensWetness,
            strength: this.lensSettings.strength,
            drops: this.lensSettings.drops
          }
        : null
    );
    if (!this.fogColor || !this.baseClearColor || !this.baseFogColor) {
      return;
    }
    const [red, green, blue] = this.fogColor;
    scene.clearColor.copyFromFloats(
      this.lerp(this.baseClearColor.r, red, clamped),
      this.lerp(this.baseClearColor.g, green, clamped),
      this.lerp(this.baseClearColor.b, blue, clamped),
      this.lerp(this.baseClearColor.a, 1, clamped)
    );
    scene.fogColor.copyFromFloats(
      this.lerp(this.baseFogColor.r, red, clamped),
      this.lerp(this.baseFogColor.g, green, clamped),
      this.lerp(this.baseFogColor.b, blue, clamped)
    );
    scene.fogDensity =
      this.baseFogDensity > 0 && this.fogDensity > 0
        ? Math.exp(this.lerp(Math.log(this.baseFogDensity), Math.log(this.fogDensity), clamped))
        : this.lerp(this.baseFogDensity, this.fogDensity, clamped);
    scene.fogMode =
      clamped > 0.001
        ? volumetricActive
          ? BABYLON.Scene.FOGMODE_NONE
          : BABYLON.Scene.FOGMODE_EXP2
        : this.baseFogMode;
  }

  private static lerp(start: number, end: number, amount: number): number {
    return start + (end - start) * amount;
  }

  private static updateCamera(nowMs: number, dt: number): void {
    if (!this.camera || !this.cameraFsm || !this.environment) {
      this.cameraBubbleSource = null;
      return;
    }
    const position = this.camera.globalPosition.clone();
    const velocity =
      this.lastCameraPosition && dt > 0
        ? position.subtract(this.lastCameraPosition).scale(1 / dt)
        : BABYLON.Vector3.Zero();
    this.lastCameraPosition = position.clone();

    const surfaceHeight = this.surfaceAt(position.x, position.z, this.cameraMode);
    const depth = surfaceHeight === null ? NO_SURFACE_DEPTH : surfaceHeight - position.y;
    const targetFactor = depth <= 0 ? 0 : this.clamp(depth / 0.6, 0, 1);
    this.cameraFactor = this.dampFactor(this.cameraFactor, targetFactor, dt);
    this.cameraSurfaceHeight = surfaceHeight;
    this.cameraDepth = depth;
    this.cameraBubbleSource = {
      kind: 'camera',
      position: position.clone(),
      velocity: velocity.clone(),
      forward: this.camera.getForwardRay().direction.clone(),
      surfaceHeight,
      depth,
      factor: this.cameraFactor
    };

    const transitions = this.cameraFsm.update(
      {
        depth,
        surfaceHeight,
        submergedFactor: this.cameraFactor,
        speed: velocity.length(),
        verticalVelocity: velocity.y,
        horizontalSpeed: Math.hypot(velocity.x, velocity.z)
      },
      {
        waterBodyId: surfaceHeight === null ? null : (this.environment.water?.[0]?.name ?? null),
        environmentName: this.environment.name,
        targetId: 'character'
      },
      nowMs
    );

    for (const transition of transitions) {
      if (transition.event === 'enterWater' || transition.event === 'exitWater') {
        this.emitEvent('camera', transition.event, position, velocity, transition);
      }
    }
  }

  private static updateCharacter(nowMs: number, dt: number): void {
    if (!this.characterController || !this.characterFsm || !this.environment) {
      this.characterBubbleSource = null;
      return;
    }
    const position = this.characterController.getPosition().clone();
    const velocity = this.characterController.getVelocity().clone();
    const height = this.characterController.getHeight();
    const surfaceHeight = this.surfaceAt(position.x, position.z, this.characterMode);
    const depthAt = (y: number): number =>
      surfaceHeight === null ? NO_SURFACE_DEPTH : surfaceHeight - y;
    const depthFeet = depthAt(position.y - height * 0.5);
    const depthWaist = depthAt(position.y);
    const depthChest = depthAt(position.y + height * 0.28);
    const depthHead = depthAt(position.y + height * 0.5);
    const targetFactor = depthHead <= 0 ? 0 : this.clamp(depthHead / 0.5, 0, 1);
    this.characterFactor = this.dampFactor(this.characterFactor, targetFactor, dt);
    const horizontalSpeed = Math.hypot(velocity.x, velocity.z);
    this.characterBubbleSource = {
      kind: 'character',
      position: position.clone().addInPlace(new BABYLON.Vector3(0, height * 0.28, 0)),
      velocity: velocity.clone(),
      forward: null,
      surfaceHeight,
      depth: depthChest,
      factor: this.clamp(Math.max(this.characterFactor, depthChest / 0.6), 0, 1)
    };

    const transitions = this.characterFsm.update(
      {
        depth: depthFeet,
        depthFeet,
        depthWaist,
        depthChest,
        depthHead,
        height,
        surfaceHeight,
        submergedFactor: this.characterFactor,
        speed: velocity.length(),
        verticalVelocity: velocity.y,
        horizontalSpeed
      },
      {
        waterBodyId: surfaceHeight === null ? null : (this.environment.water?.[0]?.name ?? null),
        environmentName: this.environment.name,
        targetId: null
      },
      nowMs
    );

    for (const transition of transitions) {
      if (transition.region !== 'immersion') {
        continue;
      }
      for (const event of this.immersionEvents(transition.from, transition.to)) {
        this.emitEvent('character', event, position, velocity, transition);
      }
    }

    const controllerState = this.characterController.getState();
    const support = controllerState === CHARACTER_STATES.ON_GROUND ? 'grounded' : 'airborne';
    const locomotion =
      controllerState === CHARACTER_STATES.START_JUMP
        ? 'jump'
        : controllerState === CHARACTER_STATES.IN_AIR
          ? velocity.y < -1
            ? 'fall'
            : 'airborne'
          : horizontalSpeed < 0.25
            ? 'idle'
            : horizontalSpeed < 4.5
              ? 'walk'
              : 'run';
    this.characterFsm.setRegion('support', support, nowMs);
    this.characterFsm.setRegion('locomotion', locomotion, nowMs);

    if (controllerState === CHARACTER_STATES.ON_GROUND && horizontalSpeed > STEP_MIN_SPEED) {
      this.stepDistance += horizontalSpeed * dt;
      const stride = this.clamp(height * 1.25, 1.6, 2.6);
      if (this.stepDistance >= stride) {
        this.stepDistance %= stride;
        this.emitEvent('character', 'step', position, velocity, null);
      }
    }
  }

  private static immersionEvents(from: string, to: string): CharacterStateEventName[] {
    if (to === 'dry') {
      return from === 'dry' ? [] : ['exitWater'];
    }
    const events: CharacterStateEventName[] = [];
    if (from === 'dry') {
      events.push('enterWater');
    }
    const fromOrder = IMMERSION_ORDER[from] ?? 0;
    const toOrder = IMMERSION_ORDER[to] ?? 0;
    if (toOrder > fromOrder) {
      if (to === 'waist') events.push('waistDeep');
      if (to === 'chest') events.push('chestDeep');
      if (to === 'submerged') events.push('submerged');
    } else if (from === 'submerged' && to !== 'submerged') {
      events.push('emerge');
    }
    return events;
  }

  private static handleCharacterTransition(transition: CharacterStateTransition): void {
    if (!this.applied || !this.characterEnabled || !this.environment) {
      return;
    }
    let event: CharacterStateEventName | null = null;
    if (transition.next === CHARACTER_STATES.START_JUMP) {
      event = 'jump';
    } else if (
      transition.previous === CHARACTER_STATES.IN_AIR &&
      transition.next === CHARACTER_STATES.ON_GROUND
    ) {
      event = 'land';
    } else if (
      transition.previous === CHARACTER_STATES.ON_GROUND &&
      transition.next === CHARACTER_STATES.IN_AIR
    ) {
      event = 'fall';
    }
    if (event) {
      this.emitEvent('character', event, transition.position, transition.velocity, null);
    }
  }

  private static emitEvent(
    subject: StateSubject,
    event: StateEventName,
    position: BABYLON.Vector3,
    velocity: BABYLON.Vector3,
    transition: StateTransition | null
  ): void {
    if (!this.environment) {
      return;
    }
    const snapshot =
      subject === 'camera' ? this.cameraFsm?.snapshot() : this.characterFsm?.snapshot();
    StateEventManager.emit({
      subject,
      event,
      environmentName: this.environment.name,
      timeMs: performance.now(),
      position: { x: position.x, y: position.y, z: position.z },
      velocity: { x: velocity.x, y: velocity.y, z: velocity.z },
      previous: transition?.previous ?? snapshot ?? null,
      next: transition?.next ?? snapshot ?? null,
      transition
    });
    if (event !== 'step') {
      const context = snapshot?.context as Partial<CharacterContext> | undefined;
      const depth =
        context?.surfaceHeight == null
          ? 'dry'
          : subject === 'camera'
            ? `depth=${(context.depth ?? 0).toFixed(2)}`
            : `feet=${(context.depthFeet ?? 0).toFixed(2)} head=${(context.depthHead ?? 0).toFixed(2)}`;
      console.log(`[state] ${subject} ${event} ${depth}`);
    }
  }

  private static surfaceAt(x: number, z: number, mode: UnderwaterMode): number | null {
    if (!WaterManager.isWaterApplied()) {
      return null;
    }
    return mode === 'calm'
      ? WaterManager.sampleCalmVisibleLakeWaterHeight(x, z)
      : WaterManager.sampleVisibleLakeWaterHeight(x, z);
  }

  private static createCameraFsm(nowMs: number): CameraFsm {
    return new FiniteStateMachine<CameraRegions, CameraContext, MediumRelationships>(
      {
        initialRegions: { medium: 'air', immersion: 'dry' },
        initialContext: {
          depth: NO_SURFACE_DEPTH,
          surfaceHeight: null,
          submergedFactor: 0,
          speed: 0,
          verticalVelocity: 0,
          horizontalSpeed: 0
        },
        initialRelationships: { waterBodyId: null, environmentName: null, targetId: 'character' },
        derived: {
          underwater: ({ regions }) => regions.medium === 'water',
          submerged: ({ regions }) => regions.immersion === 'submerged'
        },
        transitions: [
          {
            region: 'medium',
            from: 'air',
            to: 'water',
            event: 'enterWater',
            when: ({ snapshot }) => snapshot.context.depth > ENTER_DEPTH
          },
          {
            region: 'medium',
            from: 'water',
            to: 'air',
            event: 'exitWater',
            when: ({ snapshot }) => snapshot.context.depth < EXIT_DEPTH
          },
          {
            region: 'immersion',
            from: 'dry',
            to: 'submerged',
            when: ({ snapshot }) => snapshot.context.depth > CAMERA_SUBMERGED_DEPTH
          },
          {
            region: 'immersion',
            from: 'submerged',
            to: 'dry',
            when: ({ snapshot }) => snapshot.context.depth < CAMERA_DRY_DEPTH
          }
        ]
      },
      nowMs
    );
  }

  private static createCharacterFsm(nowMs: number): CharacterFsm {
    return new FiniteStateMachine<CharacterRegions, CharacterContext, MediumRelationships>(
      {
        initialRegions: {
          medium: 'air',
          immersion: 'dry',
          support: 'airborne',
          locomotion: 'airborne'
        },
        initialContext: {
          depth: NO_SURFACE_DEPTH,
          depthFeet: NO_SURFACE_DEPTH,
          depthWaist: NO_SURFACE_DEPTH,
          depthChest: NO_SURFACE_DEPTH,
          depthHead: NO_SURFACE_DEPTH,
          height: 1.8,
          surfaceHeight: null,
          submergedFactor: 0,
          speed: 0,
          verticalVelocity: 0,
          horizontalSpeed: 0
        },
        initialRelationships: { waterBodyId: null, environmentName: null, targetId: null },
        derived: {
          underwater: ({ regions }) => regions.medium === 'water',
          canBreathe: ({ regions }) => regions.immersion !== 'submerged',
          wading: ({ regions }) => regions.medium === 'water' && regions.support === 'grounded',
          diving: ({ regions }) => regions.medium === 'water' && regions.support === 'airborne'
        },
        transitions: [
          {
            region: 'medium',
            from: 'air',
            to: 'water',
            when: ({ snapshot }) => snapshot.context.depthFeet > ENTER_DEPTH
          },
          {
            region: 'medium',
            from: 'water',
            to: 'air',
            when: ({ snapshot }) => snapshot.context.depthFeet < EXIT_DEPTH
          },
          {
            region: 'immersion',
            to: 'dry',
            priority: 50,
            when: ({ snapshot }) => snapshot.context.depthFeet < EXIT_DEPTH
          },
          {
            region: 'immersion',
            to: 'submerged',
            priority: 40,
            when: ({ snapshot }) => snapshot.context.depthHead > ENTER_DEPTH
          },
          {
            region: 'immersion',
            to: 'chest',
            priority: 30,
            when: ({ snapshot }) =>
              snapshot.context.depthChest > ENTER_DEPTH &&
              snapshot.context.depthHead <= BAND_EXIT_DEPTH
          },
          {
            region: 'immersion',
            to: 'waist',
            priority: 20,
            when: ({ snapshot }) =>
              snapshot.context.depthWaist > ENTER_DEPTH &&
              snapshot.context.depthChest <= BAND_EXIT_DEPTH
          },
          {
            region: 'immersion',
            to: 'feet',
            priority: 10,
            when: ({ snapshot }) =>
              snapshot.context.depthFeet > ENTER_DEPTH &&
              snapshot.context.depthWaist <= BAND_EXIT_DEPTH
          }
        ]
      },
      nowMs
    );
  }

  private static dampFactor(current: number, target: number, dt: number): number {
    const next = current + (target - current) * (1 - Math.exp(-FACTOR_RESPONSE * dt));
    return Math.abs(next - target) < 0.001 ? target : next;
  }

  private static clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
  }
}
