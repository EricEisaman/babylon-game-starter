// ============================================================================
// VEHICLES MANAGER (docs/project/PLAN.md phases D + E)
// Static initialize-once / apply-per-environment / clear-on-switch pattern,
// same lifecycle contract as WaterManager (docs/project/PLAN.md §13).
//
// D1: spawn procedural lakeLaunch/lakeKayak from the environment vehicles
//     section (section 18). D2: LakeBoatDrive throttle/steering plus hull
//     flotation on sampled surface. E2/E3-lite: INTERACT possession — the
//     character capsule pins to the helm so the existing smooth-follow camera
//     tracks the boat, physics pauses, and LakeAudio motor/paddle runs.
//     Proximity/control/drive state lives in a per-vehicle FSM
//     (vehicles/vehicle_fsm.ts); this manager only feeds context and runs
//     side effects from its transitions.
// D3: the possessed hull feeds WaterManager.updateBoatWake each frame;
// after exit the same hull keeps feeding zero speed/throttle so the foam
// field disperses instead of freezing. Full state reporting (D4),
// exit-speed gating, cooldown,
// autonomous schedule (F), and GLB normalization (I3) remain open.
// ============================================================================

import { Quaternion, Vector3 } from '@babylonjs/core';

import { VEHICLE_DEFAULTS } from '../config/assets';
import { inputPromptLabel, INPUT_KEYS } from '../config/input_keys';
import { VEHICLES_CONFIG } from '../config/vehicles';
import { WATER_ASSET_BASE_URL, WATER_CONFIG } from '../config/water';
import { Notification } from '../utils/notification';

import { LightingManager } from './lighting_manager';
import { level } from './terrain/lake_world';
import { LakeAudio, type SoundState } from './vehicles/lake_audio';
import { LakeBoatDrive } from './vehicles/lake_boat_drive';
import { createLakeKayak } from './vehicles/lake_kayak';
import { createLakeLaunch, type LakeLaunchModel } from './vehicles/lake_launch';
import {
  createVehicleFsm,
  type VehicleBlockedReason,
  type VehicleFsm
} from './vehicles/vehicle_fsm';
import { WaterManager } from './water_manager';

import type { CharacterController } from '../controllers/character_controller';
import type { Observer, Scene, TransformNode } from '../types/babylon_types';
import type { Environment } from '../types/environment';
import type { BoatModelId, VehicleSpawnConfig, VehicleType } from '../types/vehicles';

interface SpawnedVehicle {
  readonly type: VehicleType;
  readonly name: string;
  readonly modelId: BoatModelId;
  readonly spawn: VehicleSpawnConfig;
  readonly model: LakeLaunchModel;
  /** Hull sampling frame in metres (spawn length, config width). */
  readonly length: number;
  readonly width: number;
  readonly yOffset: number;
}

export type VehicleCommandBlockReason = VehicleBlockedReason;

/** Per-vehicle proximity and command state exposed to possession code. */
export interface VehicleProximityState {
  readonly name: string;
  readonly type: VehicleType;
  /** Distance from the character to the vehicle interaction anchor. */
  readonly distanceMeters: number;
  /** Inside the enter/exit hysteresis band (enter radius to exit radius). */
  readonly near: boolean;
  /** True while this vehicle holds possession. */
  readonly possessed: boolean;
  /** True when the shared possession command may run for this vehicle. */
  readonly canCommand: boolean;
  /** Null when canCommand; otherwise the reason the command is disabled. */
  readonly blockedReason: VehicleCommandBlockReason | null;
}

interface VehicleRuntimeState {
  /** Proximity/control/drive regions plus distance and input context. */
  readonly fsm: VehicleFsm;
  /** Last command-availability value a notification was fired for. */
  notifiedCanCommand: boolean;
  /** Course yaw shared by drive and flotation (sigma boatHeadingYaw). */
  headingYaw: number;
  readonly drive: LakeBoatDrive;
  throttle: number;
  steering: number;
  speed: number;
  verticalVelocity: number;
}

export class VehiclesManager {
  public static readonly managerName = 'vehicles';
  private static scene: Scene | null = null;
  private static characterController: CharacterController | null = null;
  private static readonly vehicles: SpawnedVehicle[] = [];
  private static readonly runtimeStates = new Map<string, VehicleRuntimeState>();
  private static proximityObserver: Observer<Scene> | null = null;
  private static keyboardObserver: BABYLON.Observer<BABYLON.KeyboardInfo> | null = null;
  private static readonly keysDown = new Set<string>();
  /** Edge-triggered INTERACT press awaiting the next FSM update. */
  private static pendingInteractPressed = false;
  private static possessedName: string | null = null;
  // Hull that owns the single LakeWake field (D3); survives exit for decay.
  private static wakeVehicleName: string | null = null;
  private static lakeAudio: LakeAudio | null = null;
  private static elapsedTime = 0;

  public static initialize(scene: BABYLON.Scene): void {
    // BABYLON.* and @babylonjs/core types are distinct declarations in this
    // project; same cast WaterManager.initialize uses.
    this.scene = scene;
    this.proximityObserver ??= this.scene.onBeforeRenderObservable.add(() => {
      const dt = Math.min(0.08, (this.scene?.getEngine().getDeltaTime() ?? 0) / 1000);
      this.elapsedTime += dt;
      this.updateVehicleStates();
      this.updateVehicles(dt);
      this.updateAudio();
    });
    this.keyboardObserver ??= this.scene.onKeyboardObservable.add((kb: BABYLON.KeyboardInfo) => {
      // Same guard as sigma-water Home.tsx: never drive or possess while
      // typing into a form field (chat box, settings inputs).
      const target = kb.event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
      ) {
        return;
      }
      const key = kb.event.key.toLowerCase();
      if (kb.type === BABYLON.KeyboardEventTypes.KEYDOWN) {
        this.keysDown.add(key);
        if (INPUT_KEYS.INTERACT.some((k) => k === key)) {
          // Edge-triggered: key repeat must not toggle possession
          // repeatedly. The vehicle FSM consumes this once per frame.
          if (!kb.event.repeat) {
            this.pendingInteractPressed = true;
          }
        } else if (this.possessedName !== null && this.isDriveKey(key)) {
          // Drive keys must not scroll the page or trigger browser defaults.
          kb.event.preventDefault();
        }
      } else if (kb.type === BABYLON.KeyboardEventTypes.KEYUP) {
        this.keysDown.delete(key);
      }
    });
    // Sigma-water clears held drive inputs on window blur; without this a
    // stuck key keeps the boat driving after alt-tabbing.
    window.addEventListener('blur', this.clearKeysDown);
  }

  /**
   * Supplies the character controller used for proximity measurement and
   * possession. Called by SceneManager after setupCharacter; the controller
   * does not exist yet at initialize time.
   */
  public static setCharacterController(controller: CharacterController | null): void {
    this.characterController = controller;
  }

  /**
   * Spawns every vehicle declared in `environment.vehicles`. Called once per
   * environment load after WaterManager.apply so hull heights
   * sample the live wave-displaced surface. No-op when the section is absent.
   */
  public static apply(environment: Environment): void {
    this.exitPossession();
    const section = environment.vehicles;
    if (!section) {
      return;
    }
    // One vehicle at a time: only the configured default model spawns. The
    // lakeKayak spawn entry stays in assets.ts for the later model-switch
    // feature; non-default models are skipped until that lands.
    for (const spawn of section.boat ?? []) {
      if (spawn.meshes?.length) {
        throw new Error('Authored vehicle meshes land in Phase 7');
      }
      if (spawn.bow && spawn.bow !== VEHICLE_DEFAULTS.bow) {
        throw new Error('Vehicle bow normalization lands in Phase 7');
      }
      const model = spawn.model ?? VEHICLE_DEFAULTS.model;
      if (!(model in VEHICLES_CONFIG.boat.model.models)) {
        throw new Error('Vehicle model URLs land in Phase 7');
      }
      const modelId = model as BoatModelId;
      if (modelId !== VEHICLES_CONFIG.boat.model.defaultModelId) {
        continue;
      }
      this.spawnBoat(spawn, modelId);
    }
  }

  private static spawnBoat(spawn: VehicleSpawnConfig, modelId: BoatModelId): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    const definition = VEHICLES_CONFIG.boat.model.models[modelId];
    const model =
      modelId === 'lakeKayak'
        ? createLakeKayak(scene, spawn.name)
        : createLakeLaunch(scene, {
            name: spawn.name,
            showSkipper: spawn.skipper ?? VEHICLE_DEFAULTS.skipper
          });
    const root: TransformNode = model.root;

    // Hull sits on the sampled wave surface plus the model's waterline offset,
    // matching SigmaWater.setupSceneObjects (boatWaterHeight + boatYOffset).
    const surface = WaterManager.isWaterApplied()
      ? WaterManager.sampleWaterSurface(spawn.position.x, spawn.position.z)
      : { height: 0, normal: Vector3.Up() };
    const yOffset = spawn.y ?? definition.defaultYOffset;
    const scale = VEHICLES_CONFIG.boat.spawn.proceduralScale.value;
    root.position.set(spawn.position.x, surface.height + yOffset, spawn.position.z);
    const headingDegrees = spawn.heading ?? VEHICLE_DEFAULTS.heading;
    root.rotation.y = (headingDegrees * Math.PI) / 180;

    // Replicated root contract (section 18/19): unparented, bow +Z at heading 0.
    // proceduralScale is the WaterControls boat-scale parameter; it is 1 by
    // default and any non-1 value is a user tuning override.
    if (scale !== 1) {
      root.scaling.setAll(scale);
    }

    for (const mesh of root.getChildMeshes()) {
      LightingManager.addShadowCaster(mesh);
      mesh.isPickable = false;
    }

    const runtime: VehicleRuntimeState = {
      fsm: createVehicleFsm(spawn.name, performance.now()),
      notifiedCanCommand: false,
      headingYaw: (headingDegrees * Math.PI) / 180,
      drive: new LakeBoatDrive(),
      throttle: 0,
      steering: 0,
      speed: 0,
      verticalVelocity: 0
    };
    this.runtimeStates.set(spawn.name, runtime);
    this.vehicles.push({
      type: 'boat',
      name: spawn.name,
      modelId,
      spawn,
      model,
      length: (spawn.length ?? definition.lengthMeters) * scale,
      // Kayak beam is ~0.68 m; the launch fallback width comes from config.
      width:
        (modelId === 'lakeKayak' ? 0.7 : VEHICLES_CONFIG.boat.buoyancy.fallbackWidthAtScale1) *
        scale,
      yOffset
    });
  }

  // ------------------------------------------------------------------
  // Possession (section 9; E2 command + E3-lite state transfer)
  // ------------------------------------------------------------------

  /**
   * Control transition side effects. The FSM has already entered the
   * possessed region; this only mirrors the single-operator registry and
   * transfers the character to the helm.
   */
  private static handlePossess(vehicle: SpawnedVehicle): void {
    const state = this.runtimeStates.get(vehicle.name);
    const controller = this.characterController;
    if (!state) {
      return;
    }
    if (!controller) {
      state.fsm.setRegion('control', 'unpossessed', performance.now(), 'exit');
      return;
    }
    this.possessedName = vehicle.name;
    state.drive.reset();

    // Character becomes the vehicle: physics capsule pauses, the visible
    // model hides, and the capsule pins to the helm each frame so the
    // existing smooth-follow camera tracks the boat (§9 step 4-5, §19.9).
    controller.pausePhysics();
    controller.getPlayerMesh()?.setEnabled(false);
    this.pinCapsuleToHelm(vehicle);

    const label = VEHICLES_CONFIG.boat.model.models[vehicle.modelId].label;
    Notification.create({
      message: `${label}: ${inputPromptLabel('INTERACT', 'exit')} — WASD to drive`,
      delay: 0,
      duration: 3000,
      scene: this.scene as unknown as BABYLON.Scene,
      background: 'rgba(0, 120, 255, 0.9)',
      color: 'white'
    });

    void this.ensureAudio()
      .then((audio) => audio?.setEnabled(true))
      .catch((error: unknown) => {
        console.warn('[VehiclesManager] lake audio enable failed:', error);
      });
  }

  /** Forced exit for environment switch and dispose, through the FSM. */
  private static exitPossession(): void {
    const vehicle = this.vehicles.find((v) => v.name === this.possessedName);
    if (!vehicle) {
      this.possessedName = null;
      return;
    }
    const state = this.runtimeStates.get(vehicle.name);
    state?.fsm.setRegion('control', 'unpossessed', performance.now(), 'exit');
    this.handleExit(vehicle);
  }

  /** Exit transition side effects; the FSM is already unpossessed. */
  private static handleExit(vehicle: SpawnedVehicle): void {
    const state = this.runtimeStates.get(vehicle.name);
    const controller = this.characterController;
    if (state) {
      state.drive.reset();
      state.throttle = 0;
      state.steering = 0;
      state.speed = 0;
    }
    this.possessedName = null;
    this.keysDown.clear();

    if (controller) {
      // Disembark beside the hull on the starboard side, above the surface.
      const root = vehicle.model.root;
      const yaw = state?.headingYaw ?? root.rotation.y;
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);
      const surface = WaterManager.isWaterApplied()
        ? WaterManager.sampleWaterSurface(root.position.x, root.position.z).height
        : root.position.y;
      const disembark = new BABYLON.Vector3(
        root.position.x + rightX * 2.2,
        surface + 1.0,
        root.position.z + rightZ * 2.2
      );
      controller.setPosition(disembark);
      controller.resumePhysics();
      controller.getPlayerMesh()?.setEnabled(true);
      controller.resetInputDirection();
    }

    void this.lakeAudio?.setEnabled(false).catch(() => undefined);
  }

  /**
   * Pins the physics body to the boat helm so updatePosition carries the
   * display capsule (and the smooth-follow camera) with the hull. Writing
   * displayCapsule directly would be overwritten by updatePosition each frame.
   */
  private static pinCapsuleToHelm(vehicle: SpawnedVehicle): void {
    const controller = this.characterController;
    if (!controller) {
      return;
    }
    const p = vehicle.model.root.getAbsolutePosition();
    controller.setPosition(new BABYLON.Vector3(p.x, p.y + 0.9, p.z));
  }

  private static ensureAudio(): Promise<LakeAudio | null> {
    if (this.lakeAudio) {
      return Promise.resolve(this.lakeAudio);
    }
    this.lakeAudio = new LakeAudio(`${WATER_ASSET_BASE_URL}lake-sounds.mp3`);
    return Promise.resolve(this.lakeAudio);
  }

  // ------------------------------------------------------------------
  // Per-frame drive + flotation (sigma updateBoatDrive + applyBoatFlotation)
  // ------------------------------------------------------------------

  private static updateVehicles(dt: number): void {
    if (this.vehicles.length === 0) {
      return;
    }
    const applied = WaterManager.isWaterApplied();
    for (const vehicle of this.vehicles) {
      const state = this.runtimeStates.get(vehicle.name);
      if (!state) {
        continue;
      }
      const possessed = state.fsm.snapshot().regions.control === 'possessed';
      const isKayak = vehicle.modelId === 'lakeKayak';

      // Drive input only reaches the hull in the possessed region.
      const throttleInput = possessed ? this.axisInput(INPUT_KEYS.FORWARD, INPUT_KEYS.BACKWARD) : 0;
      const steerInput = possessed ? this.axisInput(INPUT_KEYS.RIGHT, INPUT_KEYS.LEFT) : 0;
      const boost =
        possessed && INPUT_KEYS.BOOST.some((k) => this.keysDown.has(k))
          ? VEHICLES_CONFIG.boat.boost.speedMultiplier
          : 1;

      const root = vehicle.model.root;
      // SigmaWater.updateBoatDrive gates on boatDriving: idleThrottleLever
      // is the zero-input cruise while possessed, not autonomous waypoints.
      // Unpossessed hulls hold position until F-phase autonomy (F1).
      if (possessed) {
        const pose = state.drive.update(
          root.position.x,
          root.position.z,
          state.headingYaw,
          throttleInput,
          steerInput,
          dt,
          isKayak,
          boost
        );
        root.position.x = pose.x;
        root.position.z = pose.z;
        state.headingYaw = pose.yaw;
        state.speed = state.drive.speed;
        state.throttle = state.drive.throttle;
        state.steering = state.drive.steering;
      }

      if (applied) {
        this.applyFlotation(vehicle, state, dt);
      }

      // D3 wake emission: the single LakeWake field follows the possessed
      // hull. After exit it keeps advancing from that hull at zero
      // speed/throttle so existing foam disperses instead of freezing.
      if (possessed) {
        this.wakeVehicleName = vehicle.name;
      }
      if (applied && vehicle.name === this.wakeVehicleName) {
        WaterManager.updateBoatWake(dt, {
          x: root.position.x,
          z: root.position.z,
          yaw: state.headingYaw,
          speed: possessed ? state.speed : 0,
          throttle: possessed ? state.throttle : 0,
          kayak: isKayak
        });
      }

      vehicle.model.animate(
        this.elapsedTime,
        possessed ? state.steering : 0,
        possessed ? state.speed : 0
      );

      if (possessed) {
        this.pinCapsuleToHelm(vehicle);
      }
    }
  }

  /** W/S + arrows forward-back, A/D + arrows left-right (sigma Home.tsx map). */
  private static isDriveKey(key: string): boolean {
    const driveKeys: readonly string[] = [
      ...INPUT_KEYS.FORWARD,
      ...INPUT_KEYS.BACKWARD,
      ...INPUT_KEYS.LEFT,
      ...INPUT_KEYS.RIGHT
    ];
    return driveKeys.includes(key);
  }

  private static readonly clearKeysDown = (): void => {
    VehiclesManager.keysDown.clear();
    VehiclesManager.pendingInteractPressed = false;
  };

  /** W/S forward-back, D/A right-left; returns -1, 0, or 1. */
  private static axisInput(positive: readonly string[], negative: readonly string[]): number {
    const pos = positive.some((k) => this.keysDown.has(k)) ? 1 : 0;
    const neg = negative.some((k) => this.keysDown.has(k)) ? 1 : 0;
    return pos - neg;
  }

  /**
   * SigmaWater.applyBoatFlotation (non-ripple path): five-point hull sampling
   * drives heave spring, pitch, and roll on the wave-displaced surface.
   */
  private static applyFlotation(
    vehicle: SpawnedVehicle,
    state: VehicleRuntimeState,
    dt: number
  ): void {
    const root = vehicle.model.root;
    const {
      heaveSpring,
      heaveDamping,
      pitchFactor,
      pitchLimit,
      rollFactor,
      rollLimit,
      rotationSlerpRate
    } = VEHICLES_CONFIG.boat.buoyancy;
    const boatX = root.position.x;
    const boatZ = root.position.z;
    const boatLength = Math.max(vehicle.length, 1.4);
    const boatWidth = Math.max(vehicle.width, 0.9);

    const headingYaw = state.headingYaw;
    const forwardX = Math.sin(headingYaw);
    const forwardZ = Math.cos(headingYaw);
    const rightX = forwardZ;
    const rightZ = -forwardX;

    const heightAt = (x: number, z: number) => WaterManager.getWaterSurfaceHeight(x, z);
    const centerHeight = heightAt(boatX, boatZ);
    const frontHeight = heightAt(
      boatX + forwardX * boatLength * 0.45,
      boatZ + forwardZ * boatLength * 0.45
    );
    const backHeight = heightAt(
      boatX - forwardX * boatLength * 0.45,
      boatZ - forwardZ * boatLength * 0.45
    );
    const leftHeight = heightAt(boatX - rightX * boatWidth * 0.5, boatZ - rightZ * boatWidth * 0.5);
    const rightHeight = heightAt(
      boatX + rightX * boatWidth * 0.5,
      boatZ + rightZ * boatWidth * 0.5
    );

    const targetY = centerHeight + vehicle.yOffset;
    const displacement = targetY - root.position.y;
    const acceleration = displacement * heaveSpring - state.verticalVelocity * heaveDamping;
    state.verticalVelocity += acceleration * dt;
    root.position.y += state.verticalVelocity * dt;

    const pitch = Math.max(
      -pitchLimit,
      Math.min(pitchLimit, Math.atan2(frontHeight - backHeight, boatLength) * pitchFactor)
    );
    const roll = Math.max(
      -rollLimit,
      Math.min(rollLimit, Math.atan2(rightHeight - leftHeight, boatWidth) * rollFactor)
    );

    const targetRotation = Quaternion.RotationYawPitchRoll(headingYaw, pitch, -roll);
    if (!root.rotationQuaternion) {
      root.rotationQuaternion = targetRotation;
    } else {
      root.rotationQuaternion = Quaternion.Slerp(
        root.rotationQuaternion,
        targetRotation,
        Math.min(dt * rotationSlerpRate, 1)
      );
    }
  }

  /** LakeAudio.update state for the possessed vehicle (sigma camera-space state). */
  private static updateAudio(): void {
    const audio = this.lakeAudio;
    const scene = this.scene;
    if (!audio || !scene?.activeCamera) {
      return;
    }
    const camera = scene.activeCamera;
    const vehicle = this.vehicles.find((v) => v.name === this.possessedName);
    const state = vehicle ? this.runtimeStates.get(vehicle.name) : undefined;
    if (!vehicle || !state) {
      return;
    }
    const position = camera.position;
    const surface = WaterManager.sampleVisibleLakeWaterHeight(position.x, position.z);
    const soundState: SoundState = {
      model: vehicle.modelId,
      driving: true,
      speed: state.speed,
      throttle: state.throttle,
      paddling: vehicle.modelId === 'lakeKayak' && state.throttle > 0,
      paddlePhase: vehicle.model.getPaddlePhase?.() ?? 0,
      underwater: surface !== null && position.y < surface,
      cameraY: position.y,
      cameraZ: position.z,
      waterHeight: surface ?? level(position.z),
      wind: WATER_CONFIG.wind.windSpeed.value,
      boost: INPUT_KEYS.BOOST.some((k) => this.keysDown.has(k))
    };
    audio.update(soundState);
  }

  // ------------------------------------------------------------------
  // Proximity (section 9)
  // ------------------------------------------------------------------

  /**
   * Per-frame FSM context feed (section 9): character distance to each
   * interaction anchor, live speed, raw axis inputs, and the consumed
   * INTERACT edge. Control transitions run possess/exit side effects;
   * command-availability toggles fire the prompt notifications.
   */
  private static updateVehicleStates(): void {
    const interactPressed = this.pendingInteractPressed;
    this.pendingInteractPressed = false;
    if (this.vehicles.length === 0) {
      return;
    }
    const controller = this.characterController;
    // CharacterController returns the global BABYLON.Vector3 declaration;
    // cast to the @babylonjs/core type DistanceSquared expects.
    const characterPosition = controller?.getPosition();
    const nowMs = performance.now();
    // One press, one control transition across every vehicle.
    let interactAvailable = interactPressed;

    for (const vehicle of this.vehicles) {
      const state = this.runtimeStates.get(vehicle.name);
      if (!state) {
        continue;
      }
      // Interaction anchor: vehicle root for now; the helm seat offset is an
      // E3 concern. getAbsolutePosition follows the moving hull.
      const anchor = vehicle.model.root.getAbsolutePosition();
      const distanceMeters = characterPosition
        ? Math.sqrt(Vector3.DistanceSquared(characterPosition, anchor))
        : Number.POSITIVE_INFINITY;

      const transitions = state.fsm.update(
        {
          distanceMeters,
          speed: state.speed,
          throttleInput: this.axisInput(INPUT_KEYS.FORWARD, INPUT_KEYS.BACKWARD),
          steerInput: this.axisInput(INPUT_KEYS.RIGHT, INPUT_KEYS.LEFT),
          interactPressed: interactAvailable,
          anotherPossessed: this.possessedName !== null && this.possessedName !== vehicle.name,
          operatorAvailable: controller !== null
        },
        { operatorId: this.possessedName === vehicle.name ? 'character' : null },
        nowMs
      );

      for (const transition of transitions) {
        if (transition.region !== 'control') {
          continue;
        }
        interactAvailable = false;
        if (transition.to === 'possessed') {
          this.handlePossess(vehicle);
        } else {
          this.handleExit(vehicle);
        }
      }

      // Notify on every command-availability toggle, same pattern as the
      // character/environment lock-unlock notifications. Possessed vehicles
      // toggle silently; the possess/exit prompts already cover that state.
      const snapshot = state.fsm.snapshot();
      const canCommand = snapshot.derived.canCommand === true;
      if (canCommand !== state.notifiedCanCommand) {
        state.notifiedCanCommand = canCommand;
        if (snapshot.regions.control !== 'possessed') {
          this.notifyCommandToggle(vehicle, canCommand);
        }
      }
    }
  }

  private static notifyCommandToggle(vehicle: SpawnedVehicle, available: boolean): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    const label = VEHICLES_CONFIG.boat.model.models[vehicle.modelId].label;
    Notification.create({
      message: available
        ? inputPromptLabel('INTERACT', `Drive the ${label}!`)
        : `${label} is no longer available to drive.`,
      delay: 0,
      duration: 2500,
      scene: scene,
      background: available ? 'rgba(0, 255, 136, 0.9)' : 'rgba(188, 70, 76, 0.9)',
      color: 'black'
    });
  }

  /**
   * Snapshot of every spawned vehicle's proximity and command state, read
   * from its FSM. The possession command and HUD read this.
   */
  public static getVehicleProximityStates(): VehicleProximityState[] {
    return this.vehicles.map((vehicle) => {
      const state = this.runtimeStates.get(vehicle.name);
      if (!state) {
        return {
          name: vehicle.name,
          type: vehicle.type,
          distanceMeters: Number.POSITIVE_INFINITY,
          near: false,
          possessed: false,
          canCommand: false,
          blockedReason: 'tooFar' as const
        };
      }
      const snapshot = state.fsm.snapshot();
      return {
        name: vehicle.name,
        type: vehicle.type,
        distanceMeters: snapshot.context.distanceMeters,
        near: snapshot.regions.proximity === 'near',
        possessed: snapshot.regions.control === 'possessed',
        canCommand: snapshot.derived.canCommand === true,
        blockedReason: this.commandBlockReason(state)
      };
    });
  }

  /** True when at least one vehicle can accept the possession command. */
  public static canCommandAnyVehicle(): boolean {
    return this.getVehicleProximityStates().some((state) => state.canCommand);
  }

  /** Name of the currently possessed vehicle, or null. */
  public static getPossessedVehicleName(): string | null {
    return this.possessedName;
  }

  private static commandBlockReason(state: VehicleRuntimeState): VehicleCommandBlockReason | null {
    const reason = state.fsm.snapshot().derived.blockedReason;
    return reason === 'tooFar' || reason === 'boatMoving' || reason === 'alreadyPossessed'
      ? reason
      : null;
  }

  /** Removes every spawned vehicle. Called on environment switch and dispose. */
  public static clear(): void {
    this.exitPossession();
    for (const vehicle of this.vehicles.splice(0)) {
      vehicle.model.dispose();
    }
    this.runtimeStates.clear();
    this.possessedName = null;
    this.wakeVehicleName = null;
    this.pendingInteractPressed = false;
  }

  public static dispose(): void {
    this.clear();
    this.lakeAudio?.dispose();
    this.lakeAudio = null;
    if (this.keyboardObserver && this.scene) {
      this.scene.onKeyboardObservable.remove(this.keyboardObserver);
      this.keyboardObserver = null;
    }
    if (this.proximityObserver && this.scene) {
      this.scene.onBeforeRenderObservable.remove(this.proximityObserver);
      this.proximityObserver = null;
    }
    this.keysDown.clear();
    this.pendingInteractPressed = false;
    window.removeEventListener('blur', this.clearKeysDown);
    this.scene = null;
    this.characterController = null;
  }
}
