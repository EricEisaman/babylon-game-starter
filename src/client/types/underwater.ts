// ============================================================================
// UNDERWATER TYPE DEFINITIONS
// Opt-in submersion tracking and effects. `underwater: {}` enables defaults.
// Defaults live in UNDERWATER_DEFAULTS in config/assets.ts.
// ============================================================================

export type UnderwaterMode = 'calm' | 'waves';

export type UnderwaterBubbleSource = 'camera' | 'character' | 'both';

export interface UnderwaterBubbleConfig {
  /** Max bubbles alive at once. */
  readonly count?: number;
  /** Base bubbles per second while submerged, before motion. */
  readonly rate?: number;
  /** Extra bubbles per second at full motion. */
  readonly speedRate?: number;
  /** Source speed in m/s where motion emission starts. */
  readonly minSpeed?: number;
  /** Source speed in m/s where motion emission saturates. */
  readonly maxSpeed?: number;
  /** Mean bubble diameter in meters. */
  readonly size?: number;
  /** Size variation, 0 uniform to 1 wide. */
  readonly sizeSpread?: number;
  /** Terminal rise speed in m/s for a mean size bubble. */
  readonly rise?: number;
  /** Fraction of source velocity a new bubble inherits. */
  readonly inherit?: number;
  /** Spawn radius around the source in meters. */
  readonly spread?: number;
  /** Max bubble lifetime in seconds. */
  readonly lifetime?: number;
  readonly opacity?: number;
  readonly color?: readonly [number, number, number];
  /** Lateral wobble strength. */
  readonly wobble?: number;
  readonly source?: UnderwaterBubbleSource;
}

export interface UnderwaterLensConfig {
  /** Droplet density on the lens, 0 none to 1 full. Default 1. */
  readonly drops?: number;
  /** Seconds droplets drip and fade after emergence. Default 3.5. */
  readonly dripTime?: number;
  /** Droplet refraction and highlight strength. Default 1. */
  readonly strength?: number;
}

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
  readonly bubbles?: boolean | UnderwaterBubbleConfig;
  /**
   * Camera lens split at the surface with droplets and drips that
   * fade in on emergence and out over dripTime. GPU cost per frame
   * in the volumetric fog shader. Default off, opt in per
   * environment. True enables defaults.
   */
  readonly lensEffect?: boolean | UnderwaterLensConfig;
  readonly light?: number | false;
}
