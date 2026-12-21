// ============================================================================
// VEHICLES TYPE DEFINITIONS
// ============================================================================

export type VehicleType = 'boat';

export type BoatModelId = 'lakeLaunch' | 'lakeKayak';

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

export interface VehicleSpawnConfig {
  readonly type: VehicleType;
  readonly modelId: BoatModelId;
  readonly name?: string;
  readonly x?: number;
  readonly z?: number;
  readonly scale?: number;
  readonly yOffset?: number;
  readonly heading?: number;
  readonly showSkipper?: boolean;
}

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
