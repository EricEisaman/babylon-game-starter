// ============================================================================
// LIGHTING TYPE DEFINITIONS
// Beginner-facing lighting, shadow, and effects config. Terrain brings the
// full rig by default; authored environments opt in with a lighting section.
// Defaults live in LIGHTING_DEFAULTS in config/assets.ts.
// ============================================================================

import type { Matrix, RenderTargetTexture } from '@babylonjs/core';

export type Quality = 'low' | 'medium' | 'high';

export type ToneMapping = 'none' | 'standard' | 'aces' | 'khronos';

/** Red, green, blue, each 0 to 1. */
export type Rgb = readonly [number, number, number];

/** X, y, z direction. Normalized by LightingManager. */
export type Direction = readonly [number, number, number];

export interface AmbientConfig {
  readonly intensity?: number;
  readonly skyColor?: Rgb;
  readonly groundColor?: Rgb;
  /** Specular weight, 0 to 1. */
  readonly specular?: number;
}

export interface SunConfig {
  readonly intensity?: number;
  readonly color?: Rgb;
  /** Direction sunlight travels. */
  readonly direction?: Direction;
  /** Specular weight, 0 to 1. */
  readonly specular?: number;
  readonly range?: number;
}

export interface ShadowFollowConfig {
  readonly centerX?: number;
  readonly height?: number;
  readonly offsetZ?: number;
  /** Follow snap step along z. */
  readonly step?: number;
  /** Camera movement before the shadow area recenters. */
  readonly triggerDistance?: number;
  readonly minZ?: number;
  readonly maxZ?: number;
  /** Sun distance from the shadow area center. */
  readonly distance?: number;
}

export interface ShadowConfig {
  readonly quality?: Quality;
  /** Shadow darkness, 0 is black. */
  readonly darkness?: number;
  /** Shadow camera frustum size. */
  readonly area?: number;
  readonly near?: number;
  readonly far?: number;
  readonly bias?: number;
  readonly normalBias?: number;
  readonly follow?: boolean | ShadowFollowConfig;
}

export interface ImageBasedConfig {
  readonly enabled?: boolean;
  readonly intensity?: number;
  /** Image-based weight on character materials. Default 0. */
  readonly characterIntensity?: number;
}

export interface GodRaysConfig {
  readonly enabled?: boolean;
  readonly quality?: Quality;
  readonly exposure?: number;
  readonly decay?: number;
  readonly weight?: number;
  readonly density?: number;
}

export interface VolumetricConfig {
  readonly enabled?: boolean;
  readonly density?: number;
  readonly noise?: number;
  readonly seed?: number;
  readonly color?: Rgb;
  /** Fog height above the water level or ground reference. */
  readonly heightOffset?: number;
}

export interface AmbientOcclusionConfig {
  readonly enabled?: boolean;
  readonly quality?: Quality;
  readonly strength?: number;
}

export interface BloomConfig {
  readonly enabled?: boolean;
  readonly quality?: Quality;
  readonly strength?: number;
  readonly threshold?: number;
  readonly radius?: number;
}

export interface GlowConfig {
  readonly enabled?: boolean;
  readonly intensity?: number;
  readonly blur?: number;
}

export interface LightingEffectsConfig {
  readonly imageBased?: boolean | ImageBasedConfig;
  readonly godRays?: boolean | GodRaysConfig;
  readonly volumetric?: boolean | VolumetricConfig;
  readonly ambientOcclusion?: boolean | AmbientOcclusionConfig;
  readonly bloom?: boolean | BloomConfig;
  readonly glow?: boolean | GlowConfig;
  readonly toneMapping?: ToneMapping;
  readonly exposure?: number;
  readonly contrast?: number;
}

export interface LightingConfig {
  readonly ambient?: AmbientConfig | false;
  readonly sun?: SunConfig | false;
  readonly shadows?: ShadowConfig | false;
  readonly effects?: LightingEffectsConfig;
}

// Resolved defaults: every field present, from LIGHTING_DEFAULTS.

export interface AmbientDefaults {
  readonly intensity: number;
  readonly skyColor: Rgb;
  readonly groundColor: Rgb;
  readonly specular: number;
}

export interface SunDefaults {
  readonly intensity: number;
  readonly color: Rgb;
  readonly direction: Direction;
  readonly specular: number;
  readonly range: number;
}

export interface ShadowDefaults {
  readonly quality: Quality;
  readonly darkness: number;
  readonly area: number;
  readonly near: number;
  readonly far: number;
  readonly bias: number;
  readonly normalBias: number;
  readonly follow: Required<ShadowFollowConfig>;
}

export interface ImageBasedDefaults {
  readonly enabled: boolean;
  readonly intensity: number;
  readonly characterIntensity: number;
}

export interface GodRaysDefaults {
  readonly enabled: boolean;
  readonly quality: Quality;
  readonly exposure: number;
  readonly decay: number;
  readonly weight: number;
  readonly density: number;
  readonly sunDistance: number;
  readonly sunSize: number;
}

export interface VolumetricDefaults {
  readonly enabled: boolean;
  readonly density: number;
  readonly noise: number;
  readonly seed: number;
  readonly color: Rgb;
  readonly heightOffset: number;
}

export interface AmbientOcclusionDefaults {
  readonly enabled: boolean;
  readonly quality: Quality;
  readonly strength: number;
}

export interface BloomDefaults {
  readonly enabled: boolean;
  readonly quality: Quality;
  readonly strength: number;
  readonly threshold: number;
  readonly radius: number;
}

export interface GlowDefaults {
  readonly enabled: boolean;
  readonly intensity: number;
  readonly blur: number;
}

export interface LightingDefaults {
  readonly characterDirectLight: number;
  readonly ambient: AmbientDefaults;
  readonly sun: SunDefaults;
  readonly shadows: ShadowDefaults;
  readonly effects: {
    readonly imageBased: ImageBasedDefaults;
    readonly godRays: GodRaysDefaults;
    readonly volumetric: VolumetricDefaults;
    readonly ambientOcclusion: AmbientOcclusionDefaults;
    readonly bloom: BloomDefaults;
    readonly glow: GlowDefaults;
    readonly toneMapping: ToneMapping;
    readonly exposure: number;
    readonly contrast: number;
  };
}

// Authored environment lights, beginner names. The multiplayer wire format
// in types/multiplayer.ts is a separate contract.

export type AuthoredLightKind = 'ambient' | 'point' | 'sun' | 'spot' | 'area';

export interface BaseAuthoredLightConfig {
  readonly name?: string;
  readonly color?: BABYLON.Color3;
  readonly intensity?: number;
  readonly specular?: BABYLON.Color3;
}

export interface AmbientAuthoredLightConfig extends BaseAuthoredLightConfig {
  readonly type: 'ambient';
  readonly direction: BABYLON.Vector3;
  readonly groundColor?: BABYLON.Color3;
}

export interface PointAuthoredLightConfig extends BaseAuthoredLightConfig {
  readonly type: 'point';
  readonly position: BABYLON.Vector3;
  readonly range?: number;
  readonly radius?: number;
}

export interface SunAuthoredLightConfig extends BaseAuthoredLightConfig {
  readonly type: 'sun';
  readonly direction: BABYLON.Vector3;
  readonly range?: number;
}

export interface SpotAuthoredLightConfig extends BaseAuthoredLightConfig {
  readonly type: 'spot';
  readonly position: BABYLON.Vector3;
  readonly direction: BABYLON.Vector3;
  readonly angle?: number;
  readonly exponent?: number;
  readonly range?: number;
}

export interface AreaAuthoredLightConfig extends BaseAuthoredLightConfig {
  readonly type: 'area';
  readonly position: BABYLON.Vector3;
  readonly direction: BABYLON.Vector3;
  readonly width?: number;
  readonly height?: number;
}

export type AuthoredLightConfig =
  | AmbientAuthoredLightConfig
  | PointAuthoredLightConfig
  | SunAuthoredLightConfig
  | SpotAuthoredLightConfig
  | AreaAuthoredLightConfig;

/** Shadow map seam consumed by the water shader. */
export interface SunShadowState {
  readonly map: RenderTargetTexture;
  readonly matrix: Matrix;
}
