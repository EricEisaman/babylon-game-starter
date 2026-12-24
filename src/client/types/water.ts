// ============================================================================
// WATER TYPE DEFINITIONS
// ============================================================================

export type WaterTypeId = 'lake';

/**
 * One separate water body in an environment `water` array.
 * Omitting `meshes` generates the surface from the procedural terrain profile.
 * Naming meshes selects authored flat geometry, descendants included.
 * Defaults live in WATER_DEFAULTS in config/assets.ts.
 */
export interface WaterBodyConfig {
  readonly name: string;
  /** Default 'lake', the only type now. */
  readonly type?: WaterTypeId;
  /** Authored mesh names, descendants included. */
  readonly meshes?: readonly string[];
  /** Default 'shader'. 'model' keeps the authored material. */
  readonly material?: 'shader' | 'model';
  /** Calm water level override. */
  readonly level?: number;
}

export type FoamQuality = 'low' | 'medium' | 'high';

export type WaterShaderLanguage = 'glsl' | 'wgsl';

export interface WaterSkyPreset {
  readonly file: string;
  readonly label: string;
  readonly url: string;
}

export interface WaterParameterRange {
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly label: string;
  readonly section: 'waves' | 'effects' | 'lighting' | 'fog' | 'underwater' | 'optics' | 'toon';
}

export interface VolumetricFogConfig {
  readonly enabled: boolean;
  readonly density: number;
  readonly noiseSeed: number;
  readonly noiseIntensity: number;
  readonly color: readonly [number, number, number];
}

export interface WaterControlValues {
  // Mesh & waves
  readonly waterMeshScale: number;
  readonly waveAmplitude: number;
  readonly waveFrequency: number;
  readonly windDirection: number;
  readonly windSpeed: number;

  // Water color
  readonly waterColorR: number;
  readonly waterColorG: number;
  readonly waterColorB: number;
  readonly waterColorA: number;

  // Ripples & wake
  readonly rippleRadius: number;
  readonly rippleStrength: number;
  readonly rippleDamping: number;
  readonly ripplePropagation: number;
  readonly boatWakeStrength: number;
  readonly boatWakeRadius: number;

  // Crest & surface foam
  readonly crestFoamEnabled: number;
  readonly crestFoamThreshold: number;
  readonly foamIntensity: number;
  readonly foamWidth: number;
  readonly foamEdgeDistance: number;
  readonly foamNoiseFactor: number;
  readonly foamCellScale: number;
  readonly foamShredSlope: number;
  readonly foamFizzWeight: number;

  // Intersection foam
  readonly intersectionFoamEnabled: number;
  readonly intersectionFoamIntensity: number;
  readonly intersectionFoamWidth: number;
  readonly intersectionFoamFalloff: number;
  readonly intersectionFoamNoise: number;
  readonly intersectionFoamVerticalRange: number;

  // Underwater
  readonly underwaterEnabled: number;
  readonly underwaterTransitionDepth: number;
  readonly underwaterFogDensity: number;
  readonly underwaterHorizonMix: number;
  readonly underwaterColorR: number;
  readonly underwaterColorG: number;
  readonly underwaterColorB: number;

  // Lighting & SSAO
  readonly ssaoEnabled: number;
  readonly ssaoAmount: number;
  readonly ambientLightIntensity: number;
  readonly directionalLightIntensity: number;

  // Volumetric fog
  readonly volumetricFogEnabled: number;
  readonly volumetricFogDensity: number;
  readonly volumetricFogNoiseSeed: number;
  readonly volumetricFogNoiseIntensity: number;
  readonly volumetricFogColorR: number;
  readonly volumetricFogColorG: number;
  readonly volumetricFogColorB: number;

  // Toon & caustics
  readonly toonShadowColorR: number;
  readonly toonShadowColorG: number;
  readonly toonShadowColorB: number;
  readonly toonMidColorR: number;
  readonly toonMidColorG: number;
  readonly toonMidColorB: number;
  readonly toonLightColorR: number;
  readonly toonLightColorG: number;
  readonly toonLightColorB: number;
  readonly causticIntensity: number;

  // Optics & reflections
  readonly skyReflectionMix: number;
  readonly normalDetailStrength: number;
  readonly normalDistanceFalloff: number;
  readonly depthFadeDistance: number;
  readonly depthFadeExponent: number;
  readonly specularIntensity: number;

  // Sky & water type
  readonly skyPresetFile: string;
  readonly waterType: WaterTypeId;
}

export type WaterNumericParameterKey = Exclude<
  keyof WaterControlValues,
  'skyPresetFile' | 'waterType'
>;

export interface LakeRock {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rx: number;
  readonly ry: number;
  readonly rz: number;
  readonly rot: number;
}

export interface WakeRegion {
  readonly originX: number;
  readonly originZ: number;
  readonly inverseExtent: number;
  readonly cellSize: number;
}

export interface IntersectionFoamFieldResult {
  readonly texture: BABYLON.RawTexture;
  readonly bounds: [number, number, number, number];
  readonly maxDistance: number;
}

export interface WaterSurfaceSample {
  readonly height: number;
  readonly normal: BABYLON.Vector3;
}
