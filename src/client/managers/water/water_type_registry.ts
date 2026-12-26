/**
 * Sigma Water Core - Water Type Registry
 *
 * Framework-agnostic runtime definitions. This module must remain React-free.
 * Phase One: Lake water type only (GLSL/WebGL2)
 */

/**
 * Base contract for all water types in the system.
 * Any new water type must satisfy this interface.
 */
export interface IWater {
  readonly id: string;
  readonly meshType: WaterMeshTypeId;
  readonly displayName: string;
  readonly description: string;
  readonly supportsFoam: boolean;
  readonly supportsCaustics: boolean;
  readonly shaderControlKeys: readonly ShaderControlKey[];
  /** Controls consumed on CPU rather than declared as shader uniforms. */
  readonly cpuControlKeys?: readonly ShaderControlKey[];
}

/**
 * Backward-compatible alias.
 */
export type IWaterType = IWater;

export type WaterMeshTypeId = 'groundStandard' | 'groundDense' | 'groundAdaptive';

export type ShaderControlKey =
  | 'waveAmplitude'
  | 'waveFrequency'
  | 'waterColorR'
  | 'waterColorG'
  | 'waterColorB'
  | 'waterColorA'
  | 'rippleRadius'
  | 'rippleStrength'
  | 'rippleDamping'
  | 'ripplePropagation'
  | 'boatWakeStrength'
  | 'boatWakeRadius'
  | 'windDirection'
  | 'windSpeed'
  | 'crestFoamEnabled'
  | 'crestFoamThreshold'
  | 'foamIntensity'
  | 'foamWidth'
  | 'foamNoiseFactor'
  | 'foamCellScale'
  | 'foamShredSlope'
  | 'foamFizzWeight'
  | 'fallsFoamIntensity'
  | 'fallsFoamReach'
  | 'fallsFoamHeight'
  | 'intersectionFoamEnabled'
  | 'intersectionFoamIntensity'
  | 'intersectionFoamWidth'
  | 'intersectionFoamFalloff'
  | 'intersectionFoamNoise'
  | 'intersectionFoamVerticalRange'
  | 'underwaterEnabled'
  | 'underwaterTransitionDepth'
  | 'underwaterFogDensity'
  | 'underwaterHorizonMix'
  | 'underwaterColorR'
  | 'underwaterColorG'
  | 'underwaterColorB'
  | 'toonShadowColorR'
  | 'toonShadowColorG'
  | 'toonShadowColorB'
  | 'toonMidColorR'
  | 'toonMidColorG'
  | 'toonMidColorB'
  | 'toonLightColorR'
  | 'toonLightColorG'
  | 'toonLightColorB'
  | 'causticIntensity'
  | 'specularIntensity'
  | 'skyReflectionMix'
  | 'normalDetailStrength'
  | 'normalDistanceFalloff'
  | 'depthFadeDistance'
  | 'depthFadeExponent'
  | 'islandShorelineBandWidth'
  | 'islandShorelineFoamGain';

export const SHADER_CONTROL_KEYS: readonly ShaderControlKey[] = [
  'waveAmplitude',
  'waveFrequency',
  'waterColorR',
  'waterColorG',
  'waterColorB',
  'waterColorA',
  'rippleRadius',
  'rippleStrength',
  'rippleDamping',
  'ripplePropagation',
  'boatWakeStrength',
  'boatWakeRadius',
  'windDirection',
  'windSpeed',
  'crestFoamEnabled',
  'crestFoamThreshold',
  'foamIntensity',
  'foamWidth',
  'foamNoiseFactor',
  'foamCellScale',
  'foamShredSlope',
  'foamFizzWeight',
  'fallsFoamIntensity',
  'fallsFoamReach',
  'fallsFoamHeight',
  'intersectionFoamEnabled',
  'intersectionFoamIntensity',
  'intersectionFoamWidth',
  'intersectionFoamFalloff',
  'intersectionFoamNoise',
  'intersectionFoamVerticalRange',
  'underwaterEnabled',
  'underwaterTransitionDepth',
  'underwaterFogDensity',
  'underwaterHorizonMix',
  'underwaterColorR',
  'underwaterColorG',
  'underwaterColorB',
  'toonShadowColorR',
  'toonShadowColorG',
  'toonShadowColorB',
  'toonMidColorR',
  'toonMidColorG',
  'toonMidColorB',
  'toonLightColorR',
  'toonLightColorG',
  'toonLightColorB',
  'causticIntensity',
  'specularIntensity',
  'skyReflectionMix',
  'normalDetailStrength',
  'normalDistanceFalloff',
  'depthFadeDistance',
  'depthFadeExponent',
  'islandShorelineBandWidth',
  'islandShorelineFoamGain'
];

/**
 * Lake water type: procedural lake with realistic refraction, reflection, and shoreline foam.
 * Phase One: GLSL/WebGL2 only
 */
export const Lake: IWater = {
  id: 'lake',
  meshType: 'groundAdaptive',
  displayName: 'Lake',
  description: 'Procedural lake water with refraction, reflection, and dynamic shoreline foam',
  supportsFoam: true,
  supportsCaustics: false,
  shaderControlKeys: [
    'waveAmplitude',
    'waveFrequency',
    'waterColorR',
    'waterColorG',
    'waterColorB',
    'waterColorA',
    'foamIntensity',
    'foamWidth',
    'foamNoiseFactor',
    'fallsFoamIntensity',
    'fallsFoamReach',
    'fallsFoamHeight',
    'specularIntensity',
    'underwaterEnabled',
    'underwaterFogDensity',
    'underwaterColorR',
    'underwaterColorG',
    'underwaterColorB'
  ],
  cpuControlKeys: [
    'underwaterEnabled',
    'underwaterFogDensity',
    'underwaterColorR',
    'underwaterColorG',
    'underwaterColorB'
  ]
} as const;

export const WATER_TYPES = [Lake] as const;

export type WaterTypeId = (typeof WATER_TYPES)[number]['id'];

export type WaterType = WaterTypeId;

export function getWaterTypeById(id: WaterTypeId): IWater {
  const waterType = WATER_TYPES.find((wt) => wt.id === id);
  if (!waterType) {
    throw new Error(`Unknown water type: ${id}`);
  }
  return waterType;
}

export function serializeWaterTypeId(id: WaterTypeId): string {
  return id;
}

export function parseWaterTypeId(encoded: string): WaterTypeId {
  const id = encoded.trim().toLowerCase();
  try {
    getWaterTypeById(id);
    return id;
  } catch {
    return 'lake';
  }
}
