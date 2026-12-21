// ============================================================================
// VEHICLES TYPE DEFINITIONS
// ============================================================================

export type VehicleType = 'boat';

export type BoatModelId = 'lakeLaunch' | 'lakeKayak';

/** Declared bow axis of a vehicle hull; normalization rotates bow to +Z. */
export type BowAxis = '+z' | '-z' | '+x' | '-x';

export interface VehicleModelOption<T extends string = BoatModelId> {
  readonly id: T;
  readonly type: VehicleType;
  readonly label: string;
  readonly defaultYOffset: number;
  readonly externalModelUrl?: string;
}

export interface VehicleParameterRange {
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly label: string;
}

export interface VehicleControlValues {
  readonly boatModel: BoatModelId;
  readonly boatX: number;
  readonly boatZ: number;
  readonly boatScale: number;
  readonly boatYOffset: number;
  readonly boatWakeStrength: number;
  readonly boatWakeRadius: number;
  readonly cameraDistance: number;
  readonly cameraHeight: number;
  readonly cameraAngle: number;
}

export type VehicleNumericParameterKey = Exclude<keyof VehicleControlValues, 'boatModel'>;

/**
 * Per-instance vehicle spawn entry in the environment's by-type vehicles
 * section (PLAN.md section 18). `model` selects a BoatModelDefinition from
 * VEHICLES_CONFIG; `modelUrl` is reserved for the phase-I GLB swap path and
 * is ignored while the procedural model path is active. `lengthMeters` and
 * `bowAxis` describe the normalized hull contract shared by procedural and
 * GLB instances; defaults come from the selected model definition.
 */
export interface VehicleSpawnConfig {
  readonly type: VehicleType;
  readonly name: string;
  readonly model: BoatModelId;
  readonly position: { readonly x: number; readonly z: number };
  readonly headingDegrees?: number;
  readonly lengthMeters?: number;
  readonly yOffset?: number;
  readonly bowAxis?: BowAxis;
  readonly modelUrl?: string | null;
  readonly showSkipper?: boolean;
  readonly autonomous?: {
    readonly enabled: boolean;
    readonly driveMinutes?: number;
    readonly stopMinutes?: number;
  };
}

/** By-type vehicles record carried on the environment config (section 18). */
export type VehicleEnvironmentSection = Partial<Record<VehicleType, readonly VehicleSpawnConfig[]>>;

export interface BoatModelHandle {
  readonly root: BABYLON.TransformNode;
  animate(timeSeconds: number, steering?: number, speed?: number): void;
  getPaddlePhase?(): number;
  dispose(): void;
}

export interface VehicleDriveInput {
  readonly throttle: number;
  readonly steering: number;
}

export interface BoatBoundsData {
  readonly min: BABYLON.Vector3;
  readonly max: BABYLON.Vector3;
  readonly center: BABYLON.Vector3;
  readonly extentX: number;
  readonly extentY: number;
  readonly extentZ: number;
}
