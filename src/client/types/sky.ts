// ============================================================================
// SKY TYPE DEFINITIONS
// Authored sky, procedural skybox, and atmosphere state. Opt-in per
// environment; procedural terrain brings the procedural sky by default.
// Defaults live in SKY_DEFAULTS in config/assets.ts.
// ============================================================================

import type { BaseTexture } from '@babylonjs/core';

export type SkyKind = 'sphere' | 'box' | 'procedural';

export interface SkyConfig {
  /** Default 'sphere' for authored texture skies. */
  readonly type?: SkyKind;
  /** Authored sky texture URL for sphere and box skies. */
  readonly texture?: string;
  /** Y-axis rotation in radians. Default 0. */
  readonly rotationY?: number;
  /** Texture blur level. Default from SKY_DEFAULTS. */
  readonly blur?: number;
  /** Sky mesh size. Default from SKY_DEFAULTS. */
  readonly size?: number;
  /** Sphere segment count. Default from SKY_DEFAULTS. */
  readonly segments?: number;
  /** Environment map URL for image-based lighting. Procedural sky has a default. */
  readonly environmentMap?: string;
}

/**
 * What SkyManager publishes for LightingManager and SceneManager.
 * The environment texture is the image-based lighting source.
 */
export interface AtmosphereState {
  readonly kind: SkyKind | 'none';
  readonly mesh: BABYLON.Mesh | null;
  readonly environmentTexture: BaseTexture | null;
}

export interface SkyDefaults {
  readonly type: 'sphere' | 'box';
  readonly blur: number;
  readonly size: number;
  readonly segments: number;
  readonly procedural: {
    readonly environmentMap: string;
    readonly size: number;
    readonly blur: number;
    readonly clearColor: readonly [number, number, number, number];
    readonly fogColor: readonly [number, number, number];
    readonly fogDensity: number;
  };
}
