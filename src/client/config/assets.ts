// ============================================================================
// ASSETS CONFIGURATION
// ============================================================================

import { OBJECT_ROLE } from '../types/environment';

import { WATER_ASSET_BASE_URL } from './water';

import type { BehaviorConfig } from '../types/behaviors';
import type { Character } from '../types/character';
import type { EffectType } from '../types/effects';
import type { Environment, LightmappedMesh, PhysicsObject } from '../types/environment';
import type { LightingDefaults } from '../types/lighting';
import type {
  BoulderConfig,
  ScatterCollectibleConfig,
  ScatterConfig,
  ScatterModelConfig
} from '../types/scatter';
import type { SkyDefaults } from '../types/sky';
import type { EnvironmentStateEventsConfig, SoundEffectGains } from '../types/state_events';
import type { HeightmapTerrainConfig, LakeTerrainConfig } from '../types/terrain';
import type { UnderwaterConfig, UnderwaterLensConfig } from '../types/underwater';
import type { VehicleSpawnConfig } from '../types/vehicles';
import type { WaterBodyConfig } from '../types/water';

const EMPTY_LIGHTMAPPED_MESHES: readonly LightmappedMesh[] = [];
const EMPTY_PHYSICS_OBJECTS: readonly PhysicsObject[] = [];

/**
 * Beginner defaults for the opt-in environment systems. An environment
 * section overrides only the fields it names; an absent section does no work.
 */
export const TERRAIN_DEFAULTS = {
  type: 'lake',
  seed: 1,
  mountains: true,
  textures: {
    ground: { url: `${WATER_ASSET_BASE_URL}lake-terrain/dry_river_pebbles_diff.webp`, scale: 1 },
    rock: { url: `${WATER_ASSET_BASE_URL}lake-terrain/rock_boulder_dry_diff.webp`, scale: 1 },
    sand: { url: `${WATER_ASSET_BASE_URL}lake-terrain/gravelly_sand_diff.webp`, scale: 1 },
    snow: { tint: [0.92, 0.95, 1], scale: 1 }
  }
} as const satisfies LakeTerrainConfig;

export const HEIGHTMAP_TERRAIN_DEFAULTS = {
  size: 400,
  height: 60
} as const satisfies Pick<HeightmapTerrainConfig, 'size' | 'height'>;

export const SCATTER_DEFAULTS = {
  seed: 1,
  trees: { scale: 1, collision: true },
  rocks: { scale: 1, collision: true },
  boulders: false,
  grass: false
} as const satisfies ScatterConfig;

/** Collectible defaults, merged per declared scattered collectible. */
export const SCATTER_COLLECTIBLE_DEFAULTS = {
  count: 16,
  minHeight: 0,
  maxSlope: 1,
  alignment: 'vertical',
  penetration: [0, 0],
  floatHeight: 0
} as const satisfies Pick<
  ScatterCollectibleConfig,
  'count' | 'minHeight' | 'maxSlope' | 'alignment' | 'penetration' | 'floatHeight'
>;

/** Boulder defaults, merged only when an environment declares boulders. */
export const SCATTER_BOULDER_DEFAULTS = {
  count: 24,
  scale: 1,
  collision: true,
  mode: 'static',
  colliderType: 'CONVEX_HULL',
  density: 2700,
  friction: 0.9,
  penetration: [0, 0],
  alignment: 'terrain-normal',
  maxDynamic: 32,
  activationDistance: 80
} as const satisfies BoulderConfig;

/** Model defaults, merged per declared scatter model. */
export const SCATTER_MODEL_DEFAULTS = {
  count: 32,
  scale: 1,
  collision: true,
  mode: 'static',
  colliderType: 'CONVEX_HULL',
  density: 1000,
  friction: 0.9,
  penetration: [0, 0],
  alignment: 'vertical'
} as const satisfies Omit<ScatterModelConfig, 'name' | 'url'>;

export const WATER_DEFAULTS = {
  type: 'lake',
  material: 'shader'
} as const satisfies Omit<WaterBodyConfig, 'name'>;

export const UNDERWATER_DEFAULTS = {
  camera: 'calm',
  character: 'calm',
  fog: { color: [0.02, 0.16, 0.2], density: 0.32 },
  tint: { color: [0.05, 0.35, 0.42], strength: 0.35 },
  blur: 0.35,
  sound: { muffle: 0.75 },
  bubbles: {
    count: 240,
    rate: 5,
    speedRate: 70,
    minSpeed: 0.35,
    maxSpeed: 6.5,
    size: 0.038,
    sizeSpread: 0.7,
    rise: 0.55,
    inherit: 0.38,
    spread: 0.38,
    lifetime: 7,
    opacity: 0.6,
    color: [0.72, 0.94, 1],
    wobble: 0.65,
    source: 'both'
  },
  light: 0.55
} as const satisfies UnderwaterConfig;

/**
 * Lens effect defaults, used only when an environment opts in with
 * lensEffect. GPU cost per frame in the volumetric fog shader:
 * near plane lens line test plus droplet and drip layer.
 * Default off everywhere. See SKILL.md compute burden pattern.
 */
export const UNDERWATER_LENS_DEFAULTS = {
  drops: 1,
  dripTime: 3.5,
  strength: 1
} as const satisfies Required<UnderwaterLensConfig>;

/**
 * Gain per procedural sound effect type, multiplied with the per-event
 * volume and event intensity at dispatch. 1 is neutral. Tune a type here
 * instead of editing every event binding that uses it. Sound file URL
 * overrides are not affected; they keep their per-event volume.
 */
export const SOUND_EFFECT_GAINS: SoundEffectGains = {
  splash: 0.25,
  swoosh: 0.25,
  bubble: 1,
  drip: 1,
  step: 1,
  jump: 1,
  land: 1
};

export const STATE_EVENT_DEFAULTS = {
  camera: {
    enterWater: { sound: { procedural: 'splash', volume: 0.55 } },
    exitWater: { sound: { procedural: 'drip', volume: 0.4 } }
  },
  character: {
    step: { sound: { procedural: 'step', volume: 0.18 } },
    jump: { sound: { procedural: 'jump', volume: 0.22 } },
    land: { sound: { procedural: 'land', volume: 0.35 } },
    fall: { sound: false },
    enterWater: { sound: { procedural: 'splash', volume: 0.65 } },
    waistDeep: { sound: { procedural: 'swoosh', volume: 0.4 } },
    chestDeep: { sound: { procedural: 'swoosh', volume: 0.45 } },
    submerged: { sound: { procedural: 'bubble', volume: 0.45 } },
    emerge: { sound: { procedural: 'splash', volume: 0.5 } },
    exitWater: { sound: { procedural: 'drip', volume: 0.35 } }
  }
} as const satisfies EnvironmentStateEventsConfig;

export const VEHICLE_DEFAULTS = {
  model: 'lakeLaunch',
  heading: 0,
  bow: '+z',
  skipper: true,
  auto: { drive: 3, stop: 3 }
} as const satisfies Partial<VehicleSpawnConfig>;

export const SKY_DEFAULTS = {
  type: 'sphere',
  blur: 0.3,
  size: 1000,
  segments: 32,
  procedural: {
    environmentMap: `${WATER_ASSET_BASE_URL}images/citrus_orchard_road_puresky_1k.exr`,
    size: 5000,
    blur: 0.3,
    clearColor: [0.7686, 0.8549, 0.9176, 1],
    fogColor: [0.6706, 0.749, 0.8549],
    fogDensity: 0.00388
  }
} as const satisfies SkyDefaults;

/**
 * Lighting defaults preserve the current Forest look. God-rays, ambient
 * occlusion, bloom, and glow are implemented but off until an environment
 * opts in through its lighting effects section.
 */
export const LIGHTING_DEFAULTS = {
  characterDirectLight: 0.3,
  ambient: {
    intensity: 0.45,
    skyColor: [0.7608, 0.8392, 0.9294],
    groundColor: [0.7216, 0.651, 0.5373],
    specular: 0.3
  },
  sun: {
    intensity: 4.4,
    color: [1, 0.9373, 0.8039],
    direction: [-0.035, -0.41, 0.94],
    specular: 0.3,
    range: 5000
  },
  shadows: {
    quality: 'high',
    darkness: 0.12,
    area: 152,
    near: 8,
    far: 310,
    bias: 0.00016,
    normalBias: 0.095,
    follow: {
      centerX: 0,
      height: 2,
      offsetZ: -10,
      step: 45,
      triggerDistance: 40,
      minZ: -160,
      maxZ: 265,
      distance: 160
    }
  },
  effects: {
    imageBased: { enabled: true, intensity: 0.55, characterIntensity: 0 },
    godRays: {
      enabled: false,
      quality: 'medium',
      exposure: 0.6,
      decay: 0.96815,
      weight: 0.58767,
      density: 0.926,
      sunDistance: 900,
      sunSize: 60
    },
    volumetric: {
      enabled: true,
      density: 0.012,
      noise: 0.25,
      seed: 4522,
      color: [0.4, 0.4, 0.4],
      heightOffset: 2
    },
    ambientOcclusion: { enabled: false, quality: 'medium', strength: 0.8 },
    bloom: { enabled: false, quality: 'medium', strength: 0.15, threshold: 0.9, radius: 64 },
    glow: { enabled: false, intensity: 1, blur: 32 },
    toneMapping: 'none',
    exposure: 1,
    contrast: 1
  }
} as const satisfies LightingDefaults;

/**
 * Circuit-hijack SynapticLab layout (monochrome.glb + cue zones + collectibles).
 * Loaded when `?sim=1` or `CONFIG.SIMULATION.ENABLED`.
 */
export const SIMULATION_LAB_ENVIRONMENT_NAME = 'SynapticLab';

const LEVEL_TEST_LIGHTMAPPED_MESHES = [
  { name: 'level_primitive0', level: 1.6 },
  { name: 'level_primitive1', level: 1.6 },
  { name: 'level_primitive2', level: 1.6 }
] as const satisfies readonly LightmappedMesh[];

/** Level Test interactive props (includes seesaw Cube.006 PIVOT_BEAM + Cube.007 anchor). */
const LEVEL_TEST_PHYSICS_OBJECTS = [
  {
    name: 'Cube',
    mass: 0.1,
    scale: 1,
    role: OBJECT_ROLE.DYNAMIC_BOX,
    effect: 'GLOW' satisfies EffectType
  },
  { name: 'Cube.001', mass: 0.1, scale: 1, role: OBJECT_ROLE.DYNAMIC_BOX },
  { name: 'Cube.002', mass: 0.1, scale: 1, role: OBJECT_ROLE.DYNAMIC_BOX },
  { name: 'Cube.003', mass: 0.1, scale: 1, role: OBJECT_ROLE.DYNAMIC_BOX },
  { name: 'Cube.004', mass: 0.1, scale: 1, role: OBJECT_ROLE.DYNAMIC_BOX },
  { name: 'Cube.005', mass: 0.1, scale: 1, role: OBJECT_ROLE.DYNAMIC_BOX },
  { name: 'Cube.006', mass: 0.01, scale: 1, role: OBJECT_ROLE.PIVOT_BEAM },
  { name: 'Cube.007', mass: 0, scale: 1, role: OBJECT_ROLE.DYNAMIC_BOX }
] as const satisfies readonly PhysicsObject[];

export const ASSETS = {
  CHARACTERS: [
    {
      name: 'Red',
      model:
        'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/models/characters/amongUs/red_v4.glb',
      locked: false,
      animations: {
        idle: 'idle',
        walk: 'walk',
        jump: 'jump'
      },
      scale: 1,
      directLight: 0.3, // How strongly direct lights affect this character (1 is normal)
      mass: 1.0, // Standard weight
      height: 1.8,
      radius: 0.6,
      speed: {
        inAir: 25.0,
        onGround: 25.0,
        boostMultiplier: 8.0
      },
      jumpHeight: 2.0,
      rotationSpeed: 0.05, // radians
      rotationSmoothing: 0.2,
      animationBlend: 200,
      jumpDelay: 200
    },
    {
      name: 'Tech Girl',
      model:
        'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/models/characters/techGirl/tech_girl_2.glb',
      locked: false,
      animations: {
        idle: 'idle',
        walk: 'run',
        jump: 'jump'
      },
      scale: 1.3,
      directLight: 1.1,
      mass: 0.8, // Lighter weight for agile character
      height: 1.8,
      radius: 0.55,
      speed: {
        inAir: 30.0, // Faster in air
        onGround: 30.0, // Faster on ground
        boostMultiplier: 8.0
      },
      jumpHeight: 2.5, // Higher jumps
      rotationSpeed: 0.06, // Faster rotation
      rotationSmoothing: 0.15, // Less smoothing for more responsive feel
      animationBlend: 200,
      jumpDelay: 200
    },
    {
      name: 'Lafoofoo',
      model: 'https://raw.githubusercontent.com/EricEisaman/assets/main/characters/Krysalia.glb',
      locked: false,
      animations: {
        idle: 'idle',
        walk: 'run',
        jump: 'jump'
      },
      scale: 1.35,
      directLight: 0.3,
      mass: 1.0, // Standard weight
      height: 1.8,
      radius: 0.6,
      speed: {
        inAir: 25.0,
        onGround: 25.0,
        boostMultiplier: 8.0
      },
      jumpHeight: 2.0,
      rotationSpeed: 0.05, // radians
      rotationSmoothing: 0.2,
      animationBlend: 200,
      jumpDelay: 200
    },
    {
      name: 'Zombie',
      model:
        'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/models/characters/zombie/zombie_2.glb',
      locked: false,
      animations: {
        idle: 'Idle',
        walk: 'Run_InPlace',
        jump: 'Jump'
      },
      scale: 1.35,
      directLight: 0.3,
      mass: 1.5, // Heavier weight for zombie character
      height: 2.0,
      radius: 0.6,
      speed: {
        inAir: 20.0, // Slower in air
        onGround: 20.0, // Slower on ground
        boostMultiplier: 8.0
      },
      jumpHeight: 2.5, // Lower jumps
      rotationSpeed: 0.04, // Slower rotation
      rotationSmoothing: 0.25, // More smoothing for sluggish feel
      animationBlend: 200,
      jumpDelay: 200
    },
    {
      name: 'Hulk',
      model:
        'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/models/characters/hulk/hulk.glb',
      locked: true,
      animations: {
        idle: 'idle',
        walk: 'run',
        jump: 'jump'
      },
      scale: 2.0,
      directLight: 0.3,
      mass: 10.0, // High mass for Hulk character
      height: 2.55,
      radius: 0.95,
      speed: {
        inAir: 30.0,
        onGround: 25.0,
        boostMultiplier: 8.0
      },
      jumpHeight: 11, // Lower jumps
      rotationSpeed: 0.04, // Slower rotation
      rotationSmoothing: 0.25, // More smoothing for sluggish feel
      animationBlend: 200,
      jumpDelay: 200,
      friction: 0.55
    }
  ] satisfies readonly Character[],
  ENVIRONMENTS: [
    {
      name: 'Level Test',
      model:
        'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/models/environments/levelTest/levelTest.glb',
      lightmap:
        'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/models/environments/levelTest/lightmap.jpg',
      scale: 1,
      lightmappedMeshes: LEVEL_TEST_LIGHTMAPPED_MESHES,
      physicsObjects: LEVEL_TEST_PHYSICS_OBJECTS,
      sky: {
        texture:
          'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/images/skies/cartoon-river-with-orange-sky.jpg',
        blur: 0.3
      },
      spawnPoint: new BABYLON.Vector3(3, 0.5, -8),
      spawnRotation: new BABYLON.Vector3(0, 0, 0),
      ambientSounds: [
        {
          url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/audio/ambience/space-ambience.mp3',
          volume: 0.2,
          position: new BABYLON.Vector3(-2, 1, -6),
          rollOff: 2,
          maxDistance: 40
        }
      ],
      particles: [
        {
          name: 'Magic Sparkles',
          position: new BABYLON.Vector3(-2, 0, -8), // Left of player start
          updateSpeed: 0.007,
          instanceName: 'magic-sparkles-particle',
          behavior: {
            triggerKind: 'proximity',
            radius: 3,
            checkPeriod: { type: 'interval', milliseconds: 5000 },
            action: {
              actionType: 'adjustCredits',
              amount: -5
            }
          } satisfies BehaviorConfig
        }
      ],
      items: [
        {
          name: 'Crate',
          url: 'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/models/items/stylized_crate_asset.glb',
          collectible: true,
          creditValue: 100,
          minImpulseForCollection: 0.5,
          instances: [
            {
              position: new BABYLON.Vector3(1, 0.5, -8),
              scale: 0.5,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 0.5,
              instanceName: 'test-crate',
              behavior: {
                triggerKind: 'proximity',
                triggerOutOfRange: true,
                radius: 4,
                edgeColor: new BABYLON.Color4(0, 1, 0, 1),
                edgeWidth: 10
              } satisfies BehaviorConfig
            },
            {
              position: new BABYLON.Vector3(5, 0.5, -8),
              scale: 0.5,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 0.5
            },
            {
              position: new BABYLON.Vector3(0, 0.5, -5),
              scale: 0.5,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 0.5
            },
            {
              position: new BABYLON.Vector3(1, 0.5, -11),
              scale: 0.5,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 0.5
            },
            {
              position: new BABYLON.Vector3(5, 3.5, -11),
              scale: 0.5,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 0.5
            }
          ]
        },
        {
          name: 'Super Jump',
          url: 'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/models/items/jump_collectible.glb',
          collectible: true,
          creditValue: 50,
          minImpulseForCollection: 0.5,
          inventory: true,
          thumbnail:
            'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/images/thumbnails/jump_collectible_thumb.webp',
          itemEffectKind: 'superJump',
          instances: [
            {
              position: new BABYLON.Vector3(-4, 0.5, -8),
              scale: 0.01,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 0.5
            }
          ]
        },
        {
          name: 'Invisibility',
          url: 'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/models/items/invisibility_collectible.glb',
          collectible: true,
          creditValue: 50,
          minImpulseForCollection: 0.5,
          inventory: true,
          thumbnail:
            'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/images/thumbnails/invisibility_collectible_thumb.webp',
          itemEffectKind: 'invisibility',
          instances: [
            {
              position: new BABYLON.Vector3(6, 0.5, -5),
              scale: 0.01,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 0.5
            }
          ]
        }
      ]
    },
    {
      // Ported from circuit-hijack SynapticLab @ bfd7160 (neutral BGS action type names).
      name: SIMULATION_LAB_ENVIRONMENT_NAME,
      model: 'https://raw.githubusercontent.com/EricEisaman/assets/main/environment/monochrome.glb',
      lightmap: '',
      scale: 1,
      lightmappedMeshes: EMPTY_LIGHTMAPPED_MESHES,
      physicsObjects: EMPTY_PHYSICS_OBJECTS,
      physics: { model: true },
      sky: {
        texture:
          'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/images/skies/cartoon-river-with-orange-sky.jpg',
        blur: 0.4
      },
      spawnPoint: new BABYLON.Vector3(0, 2.5, 0),
      spawnRotation: new BABYLON.Vector3(0, Math.PI, 0),
      cameraOffset: new BABYLON.Vector3(0, 1.2, -2.5),
      cutScene: {
        type: 'image',
        visualUrl:
          'https://raw.githubusercontent.com/EricEisaman/circuit-hijack/main/resources/Circuit-Hijack-Banner.png',
        fadeInEnabled: true,
        fadeOutEnabled: true,
        fadeDurationMs: 800,
        concurrent: true
      },
      backgroundMusic: {
        url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/audio/ambience/space-ambience.mp3',
        volume: 0.15
      },
      ambientSounds: [
        {
          url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/audio/ambience/space-ambience.mp3',
          volume: 0.08,
          position: new BABYLON.Vector3(0, 1, 0),
          rollOff: 2,
          maxDistance: 50
        }
      ],
      lights: [
        {
          type: 'ambient',
          name: 'SynapticLabAmbient',
          direction: new BABYLON.Vector3(0, 1, 0),
          color: new BABYLON.Color3(0.55, 0.45, 0.75),
          intensity: 0.85
        },
        {
          type: 'point',
          name: 'AccAnchorLight',
          position: new BABYLON.Vector3(-6, 3, 4),
          color: new BABYLON.Color3(0.4, 0.7, 1),
          intensity: 1.2,
          range: 12
        }
      ],
      particles: [
        {
          name: 'Magic Sparkles',
          position: new BABYLON.Vector3(5, 1.5, 3),
          updateSpeed: 0.01,
          instanceName: 'cue-sparkles-1',
          behavior: {
            triggerKind: 'proximity',
            radius: 4,
            checkPeriod: { type: 'interval', milliseconds: 2500 },
            edgeColor: new BABYLON.Color4(1, 0.35, 0.2, 1),
            edgeWidth: 8,
            action: {
              actionType: 'simulationPulse',
              pulseKind: 'craving',
              magnitude: 0.55
            }
          } satisfies BehaviorConfig
        },
        {
          name: 'Hyper',
          position: new BABYLON.Vector3(-4, 1.5, -5),
          updateSpeed: 0.012,
          instanceName: 'cue-hyper-2',
          behavior: {
            triggerKind: 'proximity',
            radius: 3.5,
            checkPeriod: { type: 'interval', milliseconds: 3000 },
            edgeColor: new BABYLON.Color4(1, 0.5, 0.1, 1),
            edgeWidth: 7,
            action: {
              actionType: 'simulationPulse',
              pulseKind: 'craving',
              magnitude: 0.5
            }
          } satisfies BehaviorConfig
        },
        {
          name: 'Sparkles',
          position: new BABYLON.Vector3(0, 1, 7),
          updateSpeed: 0.008,
          instanceName: 'cue-sparkles-3',
          behavior: {
            triggerKind: 'proximity',
            radius: 3,
            checkPeriod: { type: 'interval', milliseconds: 3500 },
            action: {
              actionType: 'simulationPulse',
              pulseKind: 'craving',
              magnitude: 0.45
            }
          } satisfies BehaviorConfig
        },
        {
          name: 'Magic Sparkles',
          position: new BABYLON.Vector3(-6, 1, 4),
          updateSpeed: 0.006,
          instanceName: 'acc-anchor-zone',
          behavior: {
            triggerKind: 'proximity',
            radius: 3.5,
            volumeZone: 'accAnchor',
            edgeColor: new BABYLON.Color4(0.3, 0.6, 1, 1),
            edgeWidth: 6,
            checkPeriod: { type: 'interval', milliseconds: 500 },
            action: {
              actionType: 'setCoupling',
              amount: 0.65
            }
          } satisfies BehaviorConfig
        },
        {
          name: 'Nebula Cloud',
          position: new BABYLON.Vector3(6, 1, -3),
          updateSpeed: 0.005,
          instanceName: 'safe-zone-nebula',
          behavior: {
            triggerKind: 'proximity',
            radius: 4,
            volumeZone: 'safe',
            edgeColor: new BABYLON.Color4(0.2, 0.9, 0.5, 1),
            edgeWidth: 5,
            checkPeriod: { type: 'interval', milliseconds: 1000 },
            action: {
              actionType: 'adjustSimulation',
              target: 'd2',
              amount: 0.02
            }
          } satisfies BehaviorConfig
        },
        {
          name: 'Smoke Trail',
          position: new BABYLON.Vector3(0, 1, -4),
          updateSpeed: 0.01,
          instanceName: 'withdrawal-zone',
          behavior: {
            triggerKind: 'proximity',
            radius: 3.5,
            edgeColor: new BABYLON.Color4(0.9, 0.15, 0.1, 1),
            edgeWidth: 7,
            checkPeriod: { type: 'interval', milliseconds: 4000 },
            action: {
              actionType: 'adjustSimulation',
              target: 'drugHunger',
              amount: 0.12
            }
          } satisfies BehaviorConfig
        }
      ],
      overlays: [
        {
          catalogName: 'Drug Hunger Vignette',
          driver: {
            type: 'simulation',
            input: 'drugHunger',
            threshold: 0.7,
            alsoRequiresLowAcc: true
          }
        }
      ],
      items: [
        {
          name: 'Dopamine Proxy',
          url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/items/gamma_crystal.glb',
          collectible: true,
          creditValue: 0,
          minImpulseForCollection: 0.2,
          collectRole: 'drug',
          instances: [
            {
              position: new BABYLON.Vector3(3, 1.2, -2),
              scale: 0.45,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 0.3,
              instanceName: 'drug-proxy-1',
              effect: 'GLOW' satisfies EffectType
            },
            {
              position: new BABYLON.Vector3(-2, 1.2, 6),
              scale: 0.4,
              rotation: new BABYLON.Vector3(0, 0.5, 0),
              mass: 0.3,
              instanceName: 'drug-proxy-2',
              effect: 'GLOW' satisfies EffectType
            }
          ]
        },
        {
          name: 'PFC Exercise',
          url: 'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/models/items/stylized_crate_asset.glb',
          collectible: true,
          creditValue: 0,
          minImpulseForCollection: 0.3,
          collectRole: 'pfcExercise',
          instances: [
            {
              position: new BABYLON.Vector3(7, 1, 0),
              scale: 0.35,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 0.4,
              instanceName: 'pfc-crate'
            }
          ]
        }
      ]
    },
    {
      name: 'Mushroom Village',
      cutScene: {
        type: 'image',
        visualUrl:
          'https://raw.githubusercontent.com/EricEisaman/assets/main/images/MushroomVillage.jpg',
        audioUrl:
          'https://raw.githubusercontent.com/EricEisaman/assets/main/audio/bgm/HappyCinematic.mp3',
        concurrent: true,
        fadeOutEnabled: true
      },
      model:
        'https://raw.githubusercontent.com/EricEisaman/assets/main/environment/mushroom_village.glb',
      lightmap: '',
      scale: 3.0,
      lightmappedMeshes: EMPTY_LIGHTMAPPED_MESHES,
      physicsObjects: EMPTY_PHYSICS_OBJECTS,
      physics: { model: true },
      sky: {
        texture:
          'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/images/skies/happy_fluffy_sky.png',
        blur: 0.2
      },
      transitionPosition: new BABYLON.Vector3(0, 35, 0),
      transitionRotation: new BABYLON.Vector3(0, 0, 0),
      spawnPoint: new BABYLON.Vector3(0, 35, 0),
      spawnRotation: new BABYLON.Vector3(0, 0, 0),
      lights: [
        {
          type: 'point',
          name: 'MushroomVillagePointLight',
          position: new BABYLON.Vector3(3, 2.5, 16.5),
          color: new BABYLON.Color3(0.83, 0.63, 0.63),
          intensity: 1.0,
          range: 100
        },
        {
          type: 'ambient',
          name: 'MushroomVillageHemisphericLight',
          direction: new BABYLON.Vector3(0, 1, 0),
          color: new BABYLON.Color3(0.95, 0.95, 0.98),
          intensity: 0.1
        }
      ],
      particles: [
        {
          name: 'Magic Sparkles',
          position: new BABYLON.Vector3(50, 33, -45), // Fire on top of building
          updateSpeed: 0.007
        }
      ],
      items: [
        {
          name: 'Gamma Crystal',
          url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/items/gamma_crystal.glb',
          collectible: true,
          creditValue: 500,
          minImpulseForCollection: 0.3,
          inventory: true,
          thumbnail:
            'https://raw.githubusercontent.com/EricEisaman/assets/main/items/gamma-crystal.png',
          itemEffectKind: 'gamma',
          instances: [
            {
              position: new BABYLON.Vector3(-15, 0.9, 5),
              scale: 1.0,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 500,
              friction: 0.9,
              instanceName: 'crystal-1'
            },
            {
              position: new BABYLON.Vector3(-28, 0.9, 5),
              scale: 1.0,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 500,
              friction: 0.9
            }
          ]
        },
        {
          name: 'Cave Portal',
          url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/items/portal.glb',
          collectible: false,
          creditValue: 0,
          minImpulseForCollection: 0.3,
          inventory: false,
          instances: [
            {
              position: new BABYLON.Vector3(55.5, 9.6, 65.6),
              scale: 1.0,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 500,
              friction: 0.9,
              behavior: {
                triggerKind: 'proximity',
                radius: 3,
                action: {
                  actionType: 'portal',
                  target: 'The Cave'
                }
              } satisfies BehaviorConfig
            }
          ]
        },
        {
          name: 'Boulder',
          url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/items/boulder.glb',
          collectible: false,
          creditValue: 500,
          minImpulseForCollection: 0.3,
          inventory: false,
          instances: [
            {
              position: new BABYLON.Vector3(47, 29, -28),
              scale: 1.0,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 500,
              colliderType: 'CONVEX_HULL',
              friction: 0.9
            },
            {
              position: new BABYLON.Vector3(48, 31, -20),
              scale: 1.0,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 500,
              colliderType: 'CONVEX_HULL',
              friction: 0.9
            }
          ]
        }
      ]
    },
    {
      name: 'Flat City',
      isDefault: false,
      cutScene: {
        type: 'video',
        visualUrl: 'https://raw.githubusercontent.com/EricEisaman/assets/main/videos/FlatCity.mp4',
        concurrent: false,
        fadeOutEnabled: true
      },
      model: 'https://raw.githubusercontent.com/EricEisaman/assets/main/environment/city-flat.glb',
      lightmap: '',
      scale: 1.0,
      lightmappedMeshes: EMPTY_LIGHTMAPPED_MESHES,
      physicsObjects: EMPTY_PHYSICS_OBJECTS,
      physics: { model: true },
      sky: {
        texture:
          'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/images/skies/happy_fluffy_sky.png',
        blur: 0.2
      },
      spawnPoint: new BABYLON.Vector3(89, 15, -161.5),
      spawnRotation: new BABYLON.Vector3(0, 0, 0),
      particles: [
        {
          name: 'Hyper',
          position: new BABYLON.Vector3(83, 19.4, -156.5),
          updateSpeed: 0.007
        }
      ]
    },
    {
      name: 'Dystopia',
      model: 'https://raw.githubusercontent.com/EricEisaman/assets/main/environment/dystopia.glb',
      lightmap: '',
      scale: 2,
      lightmappedMeshes: EMPTY_LIGHTMAPPED_MESHES,
      physicsObjects: EMPTY_PHYSICS_OBJECTS,
      physics: { model: true },
      sky: {
        texture:
          'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/images/skies/happy_fluffy_sky.png',
        blur: 0.2
      },
      spawnPoint: new BABYLON.Vector3(3, 0, 31),
      spawnRotation: new BABYLON.Vector3(0, 0, 0),
      fallRespawn: {
        onRespawnedHandlerId: 'dystopiaStripCreditsOnFallRespawn'
      },
      particles: [
        {
          name: 'Magic Sparkles',
          position: new BABYLON.Vector3(83, 11.4, -156.5), // Fire on top of building
          updateSpeed: 0.007
        }
      ]
    },
    {
      name: 'RV Life',
      model: 'https://raw.githubusercontent.com/EricEisaman/assets/main/environment/rv_life.glb',
      lightmap: '',
      scale: 2.3,
      lightmappedMeshes: EMPTY_LIGHTMAPPED_MESHES,
      physicsObjects: EMPTY_PHYSICS_OBJECTS,
      physics: { model: true },
      backgroundMusic: {
        url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/audio/bgm/HappyBirthdayJosh.mp3',
        volume: 0.1
      },
      sky: {
        texture:
          'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/images/skies/orange-desert-night.png',
        blur: 0.2
      },
      spawnPoint: new BABYLON.Vector3(0, 5, 0), // Higher spawn point for Firefox Reality
      spawnRotation: new BABYLON.Vector3(0, 0, 0),
      items: [
        {
          name: 'Present',
          url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/items/b_day_present.glb',
          collectible: true,
          creditValue: 500,
          minImpulseForCollection: 0.3,
          inventory: false,
          instances: [
            {
              position: new BABYLON.Vector3(5, 2, 3),
              scale: 1.0,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 10,
              colliderType: 'CONVEX_HULL',
              friction: 0.9
            },
            {
              position: new BABYLON.Vector3(-5, 2, 3),
              scale: 1.0,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 10,
              colliderType: 'CONVEX_HULL',
              friction: 0.9
            },
            {
              position: new BABYLON.Vector3(5, 2, -3),
              scale: 1.0,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 10,
              colliderType: 'CONVEX_HULL',
              friction: 0.9
            },
            {
              position: new BABYLON.Vector3(-5, 2, -3),
              scale: 1.0,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 10,
              colliderType: 'CONVEX_HULL',
              friction: 0.9
            },
            {
              position: new BABYLON.Vector3(7, 2, 3),
              scale: 1.0,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 10,
              colliderType: 'CONVEX_HULL',
              friction: 0.9
            },
            {
              position: new BABYLON.Vector3(-7, 2, 3),
              scale: 1.0,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 10,
              colliderType: 'CONVEX_HULL',
              friction: 0.9
            },
            {
              position: new BABYLON.Vector3(7, 2, -3),
              scale: 1.0,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 10,
              colliderType: 'CONVEX_HULL',
              friction: 0.9
            },
            {
              position: new BABYLON.Vector3(-7, 2, -3),
              scale: 1.0,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 10,
              colliderType: 'CONVEX_HULL',
              friction: 0.9
            }
          ]
        },
        {
          name: 'Cake',
          url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/items/birthday_cake.glb',
          collectible: false,
          creditValue: 500,
          minImpulseForCollection: 0.3,
          inventory: false,
          instances: [
            {
              position: new BABYLON.Vector3(5, 2, 1),
              scale: 1.0,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 5,
              colliderType: 'CONVEX_HULL',
              friction: 0.9
            }
          ]
        }
      ]
    },
    {
      name: 'Monochrome',
      model: 'https://raw.githubusercontent.com/EricEisaman/assets/main/environment/monochrome.glb',
      lightmap: '',
      scale: 1,
      lightmappedMeshes: EMPTY_LIGHTMAPPED_MESHES,
      physicsObjects: EMPTY_PHYSICS_OBJECTS,
      physics: { model: true },
      sky: {
        texture:
          'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/images/skies/happy_fluffy_sky.png',
        blur: 0.2
      },
      spawnPoint: new BABYLON.Vector3(1.5, 2, 0),
      spawnRotation: new BABYLON.Vector3(0, Math.PI, 0),
      cameraOffset: new BABYLON.Vector3(0, 1.1, -2.2),
      items: [
        {
          name: 'Rainbow Bright',
          url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/items/RainbowBright.glb',
          collectible: true,
          creditValue: 500,
          minImpulseForCollection: 0.3,
          inventory: false,
          instances: [
            {
              position: new BABYLON.Vector3(1.5, 2, -3),
              scale: 1.0,
              rotation: new BABYLON.Vector3(0, 0, 0),
              mass: 10,
              colliderType: 'CONVEX_HULL',
              friction: 0.9
            }
          ]
        }
      ],
      particles: [
        {
          name: 'Fog',
          position: new BABYLON.Vector3(0, 1.5, 0),
          fog: {
            radius: 20,
            voronoiSitesCount: 40,
            particleCount: 8000
          }
        }
      ]
    },
    {
      name: 'Mansion',
      isDefault: false,
      model:
        'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/models/environments/mansion/mansion.glb',
      lightmap: '',
      scale: 10,
      lightmappedMeshes: EMPTY_LIGHTMAPPED_MESHES,
      physicsObjects: EMPTY_PHYSICS_OBJECTS,
      physics: { model: true },
      sky: {
        texture:
          'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/images/skies/light-blue-sky-over-grassy-plain.png',
        blur: 0.2
      },
      spawnPoint: new BABYLON.Vector3(0, 15, -20),
      spawnRotation: new BABYLON.Vector3(0, 0, 0)
    },
    {
      // Gaussian-splat environment (not a standard mesh world). Roles:
      //   .ply  — visible Gaussian splat (no physics, not pickable)
      //   .collision.glb — dedicated invisible Havok + click-to-move collider
      //   .nav  — prebaked Recast navmesh
      // Authored in the same untransformed space; SceneManager skips GLB X-invert/lightmap.
      // Physics bodies attach only to colliderMesh inside loadSplatEnvironment — never to the splat.
      name: 'Tropical Compound',
      isDefault: false,
      model: '', // unused for splat environments (splat gate owns load)
      cameraOffset: new BABYLON.Vector3(0, 0.5, -4.5),
      splat: {
        url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/environment/splats/tropical_compound.ply'
      },
      colliderMesh: {
        url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/environment/splats/tropical_compound.collision.glb'
      },
      navmesh: {
        url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/environment/splats/tropical_compound.nav'
      },
      clickToMove: true,
      // Lets the player switch between third-person and top-down with the 2 key or Settings.
      cameraMode: 'cycle',
      // Starts overhead; the player can switch to third-person via the 2 key or Settings.
      initialCameraView: 'topDown',
      lightmap: '',
      scale: 2,
      // Drops the navmesh and physics-collider floor so they rest on the visible splat floor.
      // Kept equal so click picks map exactly onto the navmesh; tune together if height is off.
      navmeshOffsetY: -0.8,
      floorMeshOffsetY: -0.8,
      lightmappedMeshes: EMPTY_LIGHTMAPPED_MESHES,
      physicsObjects: EMPTY_PHYSICS_OBJECTS,
      physics: { model: true },
      sky: {
        texture:
          'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/images/skies/light-blue-sky-over-grassy-plain.png',
        blur: 0.2
      },
      // Snapped to the nearest navmesh point at load so the capsule starts on the floor.
      spawnPoint: new BABYLON.Vector3(0, 2, 0),
      spawnRotation: new BABYLON.Vector3(0, 0, 0)
    },
    {
      name: 'The Cave',
      locked: true,
      model: 'https://raw.githubusercontent.com/EricEisaman/assets/main/environment/the_cave.glb',
      lightmap: '',
      scale: 6,
      lightmappedMeshes: EMPTY_LIGHTMAPPED_MESHES,
      physicsObjects: EMPTY_PHYSICS_OBJECTS,
      physics: { model: true },
      sky: {
        texture:
          'https://raw.githubusercontent.com/EricEisaman/game-dev-1a/main/assets/images/skies/light-blue-sky-over-grassy-plain.png',
        blur: 0.2
      },
      spawnPoint: new BABYLON.Vector3(0, 2, 0),
      spawnRotation: new BABYLON.Vector3(0, 0, 0),
      lights: [
        {
          type: 'ambient',
          name: 'TheCaveHemisphericLight',
          direction: new BABYLON.Vector3(0, 1, 0),
          color: new BABYLON.Color3(0.55, 0.62, 0.72),
          intensity: 0.55
        }
      ]
    },
    {
      // Explicit opt-in systems. Removing a section removes that system.
      // Terrain collision registers as the named static 'lakeTerrain' MESH
      // collider so whole-model aggregates never reach water or helper meshes.
      name: 'Forest',
      isDefault: true,
      model: '', // unused with procedural terrain
      terrain: {
        type: 'lake',
        seed: 1,
        mountains: true,
        textures: {
          ground:
            'https://raw.githubusercontent.com/EricEisaman/assets/main/images/textures/rocky_trail_1k.blend/textures/rocky_trail_diff_1k.jpg',
          sand: {
            url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/images/textures/rocky_trail_1k.blend/textures/rocky_trail_diff_1k.jpg'
          }
        }
      },
      scatter: {
        seed: 1,
        trees: {},
        rocks: {},
        collectibles: [
          {
            item: {
              name: 'Glowing Gem',
              url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/items/gems/glowing_gem.glb',
              collectible: true,
              creditValue: 10,
              minImpulseForCollection: 0.2
            },
            instance: {
              scale: 0.01,
              mass: 0,
              instanceName: 'scattered-gem',
              effect: 'GLOW' satisfies EffectType
            },
            count: 100,
            minHeight: 0.25,
            maxSlope: 0.75,
            floatHeight: 0.5
          }
        ]
      },
      water: [{ name: 'lake' }],
      underwater: { lensEffect: true },
      ambientSounds: [
        {
          url: 'https://raw.githubusercontent.com/EricEisaman/sigma-sounds-library/main/media/ambiences/Nature/Deep%20Forest%20Stillness%20Ambience.mp3',
          volume: 0.25,
          positional: false,
          underwaterVolume: 0.001
        },
        {
          // Falls toe emitter: center(-34) ≈ -4.03, level(-34) ≈ 0.2 in
          // lake_world; inverse falloff carries up the river gauntlet.
          url: 'https://raw.githubusercontent.com/EricEisaman/sigma-sounds-library/main/media/ambiences/Nature/waterfall.mp3',
          volume: 0.1,
          positional: true,
          position: new BABYLON.Vector3(-4.03, 1.2, -34),
          minDistance: 12,
          rollOff: 0.8,
          underwaterVolume: 0.02
        }
      ],
      lightmap: '',
      scale: 1,
      lightmappedMeshes: EMPTY_LIGHTMAPPED_MESHES,
      physicsObjects: [
        {
          name: 'lakeTerrain',
          mass: 0,
          scale: 1,
          role: OBJECT_ROLE.DYNAMIC,
          colliderType: 'MESH',
          friction: 0.9
        }
      ],
      // East-shore overlook near the boat launch (DEFAULT_BOAT_X/Z); y is
      // terrainHeight(43, 170) ≈ 0.09 plus capsule clearance, facing the lake.
      spawnPoint: new BABYLON.Vector3(-25, 0, 153.66),
      spawnRotation: new BABYLON.Vector3(0, 0.355 * Math.PI, 0),
      cameraOffset: new BABYLON.Vector3(0, 1.2, -5),
      // Positions are the sigma-water defaults. The kayak shares the launch
      // drive corridor because LakeBoatDrive clamps every hull to z 166-246.
      vehicles: {
        boat: [
          {
            name: 'lake-launch-1',
            model: 'lakeLaunch',
            position: { x: 11.2, z: 168.2 },
            length: 4.1,
            y: 0.05,
            auto: true
          },
          {
            name: 'lake-kayak-1',
            model: 'lakeKayak',
            position: { x: 13, z: 175 },
            length: 2.76,
            y: 0.28
          }
        ]
      }
    },
    {
      name: 'Redrock Canyon',
      model: '',
      terrain: {
        type: 'heightmap',
        heightmap:
          'https://raw.githubusercontent.com/EricEisaman/terrakit/main/starter/04-redrock-canyon/04-redrock-canyon_2017_height16.png',
        size: 340,
        height: 95,
        textures: {
          ground: {
            url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/images/textures/rocky_trail_1k.blend/textures/rocky_trail_diff_1k.jpg',
            tint: [1.22, 0.72, 0.55],
            scale: 3
          },
          sand: {
            url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/images/textures/rocky_trail_1k.blend/textures/rocky_trail_diff_1k.jpg',
            tint: [1.3, 0.92, 0.68],
            scale: 2
          },
          rock: {
            url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/images/textures/rocky_trail_1k.blend/textures/rocky_trail_diff_1k.jpg',
            tint: [1.38, 0.6, 0.43],
            scale: 2
          },
          snow: {
            url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/images/textures/rocky_trail_1k.blend/textures/rocky_trail_diff_1k.jpg',
            tint: [1.45, 0.7, 0.52],
            scale: 2
          }
        }
      },
      lightmap: '',
      scale: 1,
      lightmappedMeshes: EMPTY_LIGHTMAPPED_MESHES,
      physicsObjects: [
        {
          name: 'heightmapTerrain',
          mass: 0,
          scale: 1,
          role: OBJECT_ROLE.DYNAMIC,
          colliderType: 'MESH',
          friction: 0.9
        }
      ],
      spawnPoint: new BABYLON.Vector3(-1.2, 60, -10),
      spawnRotation: new BABYLON.Vector3(0, 0.75 * Math.PI, 0),
      water: [{ name: 'canyon', level: 26 }],
      underwater: { lensEffect: true },
      ambientSounds: [
        {
          url: 'https://raw.githubusercontent.com/EricEisaman/sigma-sounds-library/main/media/ambiences/emo-goth-and-majestic/Ominous%20Crowd%20Wind%20Drone.mp3',
          volume: 0.25,
          positional: false,
          underwaterVolume: 0.001
        }
      ],
      stateEvents: {
        character: {
          enterWater: {
            sound: {
              url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/audio/effects/splash.mp3',
              volume: 0.8
            }
          }
        },
        camera: {
          enterWater: {
            sound: {
              url: 'https://raw.githubusercontent.com/EricEisaman/assets/main/audio/effects/splash.mp3',
              volume: 0.6
            }
          }
        }
      },
      fallRespawn: { minSafeY: -5 }
    }
  ] satisfies readonly Environment[]
} as const;
