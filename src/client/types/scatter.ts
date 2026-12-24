// ============================================================================
// SCATTER TYPE DEFINITIONS
// Trees, rocks, and later grass on procedural terrain. Opt-in per environment.
// Defaults live in SCATTER_DEFAULTS in config/assets.ts.
// ============================================================================

export interface ScatterKindConfig {
  readonly count?: number;
  readonly minHeight?: number;
  readonly maxHeight?: number;
  readonly maxSlope?: number;
  readonly scale?: number;
}

export interface ScatterConfig {
  /** Default seed reproduces current placement. */
  readonly seed?: number;
  readonly trees?: ScatterKindConfig | false;
  readonly rocks?: ScatterKindConfig | false;
  readonly grass?: ScatterKindConfig | false;
}
