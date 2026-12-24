// ============================================================================
// UNDERWATER TYPE DEFINITIONS
// Opt-in submersion tracking and effects. `underwater: {}` enables defaults.
// Defaults live in UNDERWATER_DEFAULTS in config/assets.ts.
// ============================================================================

export type UnderwaterMode = 'calm' | 'waves';

export interface UnderwaterConfig {
  /** Default 'calm'. False disables this tracker. */
  readonly camera?: UnderwaterMode | false;
  /** Default 'calm'. False disables this tracker. */
  readonly character?: UnderwaterMode | false;
  readonly fog?:
    | {
        readonly color?: readonly [number, number, number];
        readonly density?: number;
      }
    | false;
  readonly tint?:
    | {
        readonly color?: readonly [number, number, number];
        readonly strength?: number;
      }
    | false;
  readonly blur?: number | false;
  readonly sound?: { readonly muffle?: number } | false;
  readonly bubbles?: boolean;
  readonly light?: number | false;
}
