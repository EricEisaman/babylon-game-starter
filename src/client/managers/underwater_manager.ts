// ============================================================================
// UNDERWATER MANAGER
// Camera and character medium tracking through orthogonal FSM regions.
// Continuous depth, speed, and factor values live in FSM context; discrete
// transitions emit state events for sound and custom handlers.
// ============================================================================

import { UNDERWATER_DEFAULTS } from '../config/assets';
import { CHARACTER_STATES } from '../config/character_states';
import { FiniteStateMachine } from '../state/finite_state_machine';

import { StateEventManager } from './state_event_manager';
import { WaterManager } from './water_manager';

import type { CharacterController, CharacterStateTransition } from '../controllers/character_controller';
import type {
  StateContext,
  StateRegions,
  StateRelationships,
  StateTransition
} from '../state/finite_state_machine';
import type { Environment } from '../types/environment';
import type { CharacterStateEventName, StateEventName, StateSubject } from '../types/state_events';
import type { UnderwaterMode } from '../types/underwater';

const ENTER_DEPTH = 0.08;
const EXIT_DEPTH = -0.08;
const BAND_EXIT_DEPTH = -0.02;
const CAMERA_SUBMERGED_DEPTH = 0.35;
const CAMERA_DRY_DEPTH = 0.05;
const NO_SURFACE_DEPTH = -999;
const FACTOR_RESPONSE = 6;
const STEP_MIN_SPEED = 0.5;

type CameraRegions = {
  medium: string;
  immersion: string;
};

type CharacterRegions = {
  medium: string;
  immersion: string;
  support: string;
  locomotion: string;
};

type CameraContext = {
  depth: number;
  surfaceHeight: number | null;
  submergedFactor: number;
  speed: number;
  verticalVelocity: number;
  horizontalSpeed: number;
};

type CharacterContext = CameraContext & {
  depthFeet: number;
  depthWaist: number;
  depthChest: number;
  depthHead: number;
  height: number;
};

type MediumRelationships = {
  waterBodyId: string | null;
  environmentName: string | null;
  targetId: string | null;
};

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
  private static lastCameraPosition: BABYLON.Vector3 | null = null;
  private static stepDistance = 0;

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
    if (!this.updateObserver) {
      this.updateObserver = scene.onBeforeRenderObservable.add(() => {
        this.update();
      });
    }
  }

  public static setCamera(camera: BABYLON.Camera | null): void {
    this.camera = camera;
    this.lastCameraPosition = null;
  }

  public static apply(environment: Environment): void {
    if (!this.scene || !this.cameraFsm || !this.characterFsm) {
      throw new Error('UnderwaterManager.initialize must run before apply');
    }
    if (!environment.underwater && !environment.stateEvents) {
      this.clear();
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
    const nowMs = performance.now();
    this.cameraFsm.reset(nowMs, {}, { environmentName: environment.name, targetId: 'character' });
    this.characterFsm.reset(nowMs, {}, { environmentName: environment.name });
    this.cameraFactor = 0;
    this.characterFactor = 0;
    this.lastCameraPosition = null;
    this.stepDistance = 0;
    WaterManager.setUnderwaterFactor(0);
    console.log(
      `[state] tracking ${environment.name} camera=${this.cameraEnabled ? this.cameraMode : 'off'} character=${this.characterEnabled ? this.characterMode : 'off'}`
    );
  }

  public static clear(): void {
    this.applied = false;
    this.environment = null;
    this.cameraFactor = 0;
    this.characterFactor = 0;
    this.lastCameraPosition = null;
    this.stepDistance = 0;
    const nowMs = performance.now();
    this.cameraFsm?.reset(nowMs);
    this.characterFsm?.reset(nowMs);
    WaterManager.setUnderwaterFactor(0);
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
    }
    if (this.characterEnabled) {
      this.updateCharacter(nowMs, dt);
    } else {
      this.characterFactor = this.dampFactor(this.characterFactor, 0, dt);
    }
    WaterManager.setUnderwaterFactor(this.cameraFactor);
  }

  private static updateCamera(nowMs: number, dt: number): void {
    if (!this.camera || !this.cameraFsm || !this.environment) {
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
    transition: StateTransition<StateRegions, StateContext, StateRelationships> | null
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
            ? `depth=${Number(context.depth ?? 0).toFixed(2)}`
            : `feet=${Number(context.depthFeet ?? 0).toFixed(2)} head=${Number(context.depthHead ?? 0).toFixed(2)}`;
      console.log(`[state] ${subject} ${event} ${depth}`);
    }
  }

  private static surfaceAt(x: number, z: number, mode: UnderwaterMode): number | null {
    if (!WaterManager.isWaterApplied()) {
      return null;
    }
    const visible = WaterManager.sampleVisibleLakeWaterHeight(x, z);
    if (visible === null) {
      return null;
    }
    return mode === 'calm' ? WaterManager.getCalmWaterLevel() : visible;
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
