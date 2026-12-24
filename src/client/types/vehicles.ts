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
 * Per-instance vehicle spawn entry in the environment vehicles section.
 * `model` is a built-in boat id or a model URL. `meshes` instead selects
 * contiguous authored meshes, descendants included, as this vehicle.
 * Defaults live in VEHICLE_DEFAULTS in config/assets.ts.
 */
export interface VehicleSpawnConfig {
  readonly name: string;
  readonly model?: BoatModelId | (string & {});
  readonly meshes?: readonly string[];
  readonly position: { readonly x: number; readonly z: number };
  /** Default 0. */
  readonly heading?: number;
  /** Hull length in metres. Default from the model. */
  readonly length?: number;
  /** Float height offset. Default from the model. */
  readonly y?: number;
  /** Default '+z'. */
  readonly bow?: BowAxis;
  /** Default true. */
  readonly skipper?: boolean;
  /** Default false. True uses default drive and stop minutes. */
  readonly auto?: boolean | { readonly drive?: number; readonly stop?: number };
}

/** By-type vehicles record carried on the environment config. */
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
