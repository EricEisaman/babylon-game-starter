// ============================================================================
// TERRAIN TYPE DEFINITIONS
// Procedural terrain is opt-in per environment. Absent section, no work.
// Defaults live in TERRAIN_DEFAULTS and HEIGHTMAP_TERRAIN_DEFAULTS in
// config/assets.ts.
// ============================================================================

export interface TerrainTextureConfig {
  readonly url?: string;
  readonly normal?: string;
  /** Tiling scale. Default 1. */
  readonly scale?: number;
  /** Color multiplier, or the snow color when no snow URL is set. */
  readonly tint?: readonly [number, number, number];
}

export interface TerrainTextures {
  readonly ground?: string | TerrainTextureConfig;
  readonly rock?: string | TerrainTextureConfig;
  readonly sand?: string | TerrainTextureConfig;
  readonly snow?: string | TerrainTextureConfig;
}

export interface LakeTerrainConfig {
  readonly type: 'lake';
  /** Default seed reproduces the current valley. */
  readonly seed?: number;
  readonly mountains?: boolean;
  readonly textures?: TerrainTextures;
}

export interface HeightmapTerrainConfig {
  readonly type: 'heightmap';
  /** User image URL. Luminance is elevation: black low, white high. */
  readonly heightmap: string;
  /** Square world size in meters. Default in HEIGHTMAP_TERRAIN_DEFAULTS. */
  readonly size?: number;
  /** White-pixel elevation in meters. Default in HEIGHTMAP_TERRAIN_DEFAULTS. */
  readonly height?: number;
  readonly textures?: TerrainTextures;
}

export type TerrainConfig = LakeTerrainConfig | HeightmapTerrainConfig;

export type TerrainTextureSlot = 'ground' | 'rock' | 'sand' | 'snow';

/** A texture slot after defaults and the environment entry are merged. */
export interface ResolvedTerrainTexture {
  readonly url?: string;
  readonly normal?: string;
  readonly scale: number;
  readonly tint: readonly [number, number, number];
  /** True when the environment entry named this slot. */
  readonly explicit: boolean;
}

export type ResolvedTerrainTextures = Record<TerrainTextureSlot, ResolvedTerrainTexture>;
