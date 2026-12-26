// ============================================================================
// SCATTER TYPE DEFINITIONS
// Trees, rocks, boulders, URL models, collectibles, and later grass.
// Opt-in per environment. Config surface for the Sigma Scattering Algorithm.
// Defaults live in config/assets.ts.
// ============================================================================

import type { ColliderType, ItemConfig, ItemInstance } from './environment';

export interface ScatterKindConfig {
  /**
   * Density multiplier. 1 reproduces current placement, 0 places none.
   * Authored placements, such as composed river rocks, stay unless 0.
   * Generated objects (boulders, models) override this: count is absolute.
   */
  readonly count?: number;
  /** Terrain height above the water level, in meters. */
  readonly minHeight?: number;
  readonly maxHeight?: number;
  /** Max terrain rise over 1m. Caps authored rules, never loosens them. */
  readonly maxSlope?: number;
  readonly scale?: number;
  // Default by kind in SCATTER_DEFAULTS.
  readonly collision?: boolean;
}

export type ScatterMode = 'static' | 'dynamic';

/**
 * Placement orientation. Vertical keeps world up with seeded yaw.
 * Terrain-normal aligns local up to the terrain normal, then seeded yaw
 * around that normal. Dynamic objects use this as initial pose only.
 */
export type ScatterAlignment = 'vertical' | 'terrain-normal';

/**
 * Shared config for generated scatter objects: boulders and URL models.
 * Static objects join chunked compound proxy colliders. Dynamic objects get
 * individual rigid bodies, mass from density times volume, and multiplayer
 * registration under the environment-physics ownership model.
 */
export interface ScatterObjectConfig extends ScatterKindConfig {
  /** Absolute instance count. Default by kind. */
  readonly count?: number;
  /** Default static. Dynamic requires collision and a non-MESH collider. */
  readonly mode?: ScatterMode;
  /** Same vocabulary as items. Default CONVEX_HULL. */
  readonly colliderType?: ColliderType;
  /** Kilograms per cubic meter. Dynamic mass is density times volume. */
  readonly density?: number;
  readonly friction?: number;
  /**
   * Seeded sink depth range in meters, sampled per instance along the
   * placement up axis. Negative values hover. Dynamic objects spawn at
   * this depth and settle under physics, so keep dynamic ranges small.
   */
  readonly penetration?: readonly [number, number];
  readonly alignment?: ScatterAlignment;
}

/** Tree trunk proxy placement recorded during forest generation. */
export interface ScatterTrunkPlacement {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly height: number;
}

export interface BoulderConfig extends ScatterObjectConfig {
  // Cap on simultaneously awake dynamic boulders. Default by kind.
  readonly maxDynamic?: number;
  // Wake and simulate only near players and vehicles. Default by kind.
  readonly activationDistance?: number;
}

/** User-specified scatter object loaded from a model file URL. */
export interface ScatterModelConfig extends ScatterObjectConfig {
  /** Unique within the environment. Seeds placement and registration ids. */
  readonly name: string;
  readonly url: string;
}

/**
 * Collectible instance template: every ItemInstance parameter except
 * position and rotation, which the scattering engine owns.
 */
export type ScatterItemTemplate = Omit<ItemInstance, 'position' | 'rotation'>;

/**
 * Scattered collectible. `item` carries every ItemConfig parameter except
 * instances; `instance` carries every ItemInstance parameter except
 * position and rotation. The engine generates deterministic placements and
 * orientations, then CollectiblesManager spawns them through the exact
 * authored-item path: collection, physics, effects, behaviors, inventory,
 * credits, and multiplayer registration are identical.
 */
export interface ScatterCollectibleConfig {
  readonly item: Omit<ItemConfig, 'instances'>;
  readonly instance: ScatterItemTemplate;
  /** Absolute instance count. Default in SCATTER_COLLECTIBLE_DEFAULTS. */
  readonly count?: number;
  /** Terrain height above the water level, in meters. */
  readonly minHeight?: number;
  readonly maxHeight?: number;
  /** Max terrain rise over 1m. */
  readonly maxSlope?: number;
  /** Default vertical. Terrain-normal tilts the item with the slope. */
  readonly alignment?: ScatterAlignment;
  /**
   * Seeded sink depth range in meters along the placement up axis,
   * subtracted from floatHeight. Default [0, 0].
   */
  readonly penetration?: readonly [number, number];
  /**
   * How far the bottom of the item floats above the ground, in meters,
   * along the placement up axis. Default 0: the bottom rests on the
   * terrain. Massless collectibles hover and spin at this height;
   * massful ones spawn here and settle under physics.
   */
  readonly floatHeight?: number;
}

export interface ScatterConfig {
  /** Default seed reproduces current placement. */
  readonly seed?: number;
  readonly trees?: ScatterKindConfig | false;
  readonly rocks?: ScatterKindConfig | false;
  readonly boulders?: BoulderConfig | false;
  readonly models?: readonly ScatterModelConfig[];
  readonly collectibles?: readonly ScatterCollectibleConfig[];
  readonly grass?: ScatterKindConfig | false;
}

/** Kind config after defaults merge. Null height/slope: no filter. */
export interface ResolvedScatterKindConfig {
  readonly count: number;
  readonly minHeight: number | null;
  readonly maxHeight: number | null;
  readonly maxSlope: number | null;
  readonly scale: number;
  readonly collision: boolean;
}

export interface ResolvedScatterObjectConfig extends ResolvedScatterKindConfig {
  readonly mode: ScatterMode;
  readonly colliderType: ColliderType;
  readonly density: number;
  readonly friction: number;
  readonly penetration: readonly [number, number];
  readonly alignment: ScatterAlignment;
}

export interface ResolvedBoulderConfig extends ResolvedScatterObjectConfig {
  readonly maxDynamic: number;
  readonly activationDistance: number;
}

export interface ResolvedScatterModelConfig extends ResolvedScatterObjectConfig {
  readonly name: string;
  readonly url: string;
}

/** One placed rock ellipsoid. `y` is the ellipsoid center. */
export interface ScatterRockPlacement {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rx: number;
  readonly ry: number;
  readonly rz: number;
  readonly rot: number;
  readonly baseY: number;
  readonly topY: number;
}

/**
 * Live obstacle published by ScatterManager for vehicles. Width and length
 * are the padded half extents boat drive has always used for lake rocks.
 * Dynamic obstacles carry their registration id for impulse exchange.
 */
export interface ScatterObstacle {
  readonly kind: 'rock' | 'boulder' | 'model';
  readonly id?: string;
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly length: number;
  readonly topY: number;
}
