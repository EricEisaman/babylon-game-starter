// ============================================================================
// TERRAIN TYPE DEFINITIONS
// Procedural terrain is opt-in per environment. Absent section, no work.
// Defaults live in TERRAIN_DEFAULTS in config/assets.ts.
// ============================================================================

export interface TerrainTextureConfig {
  readonly url?: string;
  readonly normal?: string;
  /** Tiling scale. Default 1. */
  readonly scale?: number;
}

export interface TerrainConfig {
  /** The only procedural terrain profile now. */
  readonly type: 'lake';
  /** Default seed reproduces the current valley. */
  readonly seed?: number;
  readonly mountains?: boolean;
  readonly textures?: {
    readonly ground?: string | TerrainTextureConfig;
    readonly rock?: string | TerrainTextureConfig;
    readonly sand?: string | TerrainTextureConfig;
    readonly snow?: string | TerrainTextureConfig;
  };
}
