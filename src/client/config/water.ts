// ============================================================================
// WATER CONFIGURATION
// Sigma-water lake parameters per docs/project/PLAN.md sections 4, 5, and 9 (A9 matrix).
// Values are exact WaterControls defaults, ranges, steps, labels, URL keys.
// ============================================================================

export interface WaterNumericParameter {
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly label: string;
  readonly urlKey: string;
}

export interface WaterSelectParameter<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly urlKey: string;
}

/** Pinned sigma-water asset root recorded in docs/project/PLAN.md section 4 (B1). */
export const WATER_ASSET_BASE_URL =
  'https://raw.githubusercontent.com/EricEisaman/sigma-water/' +
  '833ee574a4a68d1f1ee8380aaec42204384fde54/client/public/assets/';

export const WATER_CONFIG = {
  waterType: { value: 'lake', label: 'Shader Material', urlKey: 'wt' },
  mesh: {
    meshType: 'groundAdaptive',
    waterMeshScale: {
      value: 1.0,
      min: 0.1,
      max: 2.0,
      step: 0.01,
      label: 'Mesh Scale',
      urlKey: 'wms'
    }
  },
  waves: {
    waveAmplitude: {
      value: 1.8,
      min: 0.2,
      max: 4.0,
      step: 0.1,
      label: 'Wave Amplitude',
      urlKey: 'wa'
    },
    waveFrequency: {
      value: 1.2,
      min: 0.5,
      max: 3.0,
      step: 0.1,
      label: 'Wave Frequency',
      urlKey: 'wf'
    }
  },
  color: {
    waterColorR: {
      value: 0.17,
      min: 0,
      max: 1.5,
      step: 0.01,
      label: 'Water Color R',
      urlKey: 'wcr'
    },
    waterColorG: {
      value: 0.84,
      min: 0,
      max: 1.5,
      step: 0.01,
      label: 'Water Color G',
      urlKey: 'wcg'
    },
    waterColorB: {
      value: 0.73,
      min: 0,
      max: 1.5,
      step: 0.01,
      label: 'Water Color B',
      urlKey: 'wcb'
    },
    waterColorA: { value: 0.91, min: 0, max: 1, step: 0.01, label: 'Water Color A', urlKey: 'wca' }
  },
  ripple: {
    rippleRadius: {
      value: 3.2,
      min: 0.5,
      max: 8.0,
      step: 0.1,
      label: 'Disturbance Radius',
      urlKey: 'rr'
    },
    rippleStrength: {
      value: 0.35,
      min: 0.05,
      max: 1.0,
      step: 0.01,
      label: 'Disturbance Strength',
      urlKey: 'rs'
    },
    rippleDamping: {
      value: 0.965,
      min: 0.85,
      max: 0.999,
      step: 0.001,
      label: 'Energy Damping',
      urlKey: 'rd'
    },
    ripplePropagation: {
      value: 0.9,
      min: 0.1,
      max: 1.3,
      step: 0.01,
      label: 'Propagation Rate',
      urlKey: 'rp'
    }
  },
  wind: {
    windDirection: { value: 45, min: 0, max: 360, step: 5, label: 'Wind Direction', urlKey: 'wd' },
    windSpeed: { value: 0.6, min: 0.1, max: 2.0, step: 0.1, label: 'Wind Speed', urlKey: 'ws' }
  },
  crestFoam: {
    crestFoamEnabled: { value: 1, min: 0, max: 1, step: 1, label: 'Crest Foam', urlKey: 'cfe' },
    crestFoamThreshold: {
      value: 0.45,
      min: 0,
      max: 1.0,
      step: 0.01,
      label: 'Crest Foam Threshold',
      urlKey: 'cft'
    }
  },
  foam: {
    foamIntensity: {
      value: 0.6,
      min: 0,
      max: 1.5,
      step: 0.1,
      label: 'Foam Intensity',
      urlKey: 'fi'
    },
    foamWidth: { value: 2.1, min: 0.2, max: 3.0, step: 0.05, label: 'Foam Width', urlKey: 'fw' },
    foamNoiseFactor: {
      value: 0.45,
      min: 0,
      max: 1.0,
      step: 0.05,
      label: 'Foam Noise Blend',
      urlKey: 'fn'
    },
    foamCellScale: {
      value: 0.115,
      min: 0.02,
      max: 0.5,
      step: 0.005,
      label: 'Cell Size',
      urlKey: 'fcs'
    },
    foamShredSlope: {
      value: 0.56,
      min: 0,
      max: 1.2,
      step: 0.05,
      label: 'Foam Shred',
      urlKey: 'fss'
    },
    foamFizzWeight: {
      value: 0.28,
      min: 0,
      max: 1.0,
      step: 0.05,
      label: 'Foam Fizz',
      urlKey: 'ffz'
    },
    fallsFoamIntensity: {
      value: 1,
      min: 0,
      max: 2.0,
      step: 0.05,
      label: 'Falls Foam',
      urlKey: 'ffi'
    },
    fallsFoamReach: {
      value: 14,
      min: 0,
      max: 60,
      step: 1,
      label: 'Falls Foam Reach',
      urlKey: 'ffr'
    },
    fallsFoamHeight: {
      value: 1.5,
      min: 0,
      max: 20,
      step: 0.1,
      label: 'Falls Foam Height',
      urlKey: 'ffh'
    }
  },
  intersectionFoam: {
    intersectionFoamEnabled: {
      value: 1,
      min: 0,
      max: 1,
      step: 1,
      label: 'Mesh-Water Intersection Foam',
      urlKey: 'ife'
    },
    intersectionFoamIntensity: {
      value: 1,
      min: 0,
      max: 2.0,
      step: 0.05,
      label: 'Intersection Intensity',
      urlKey: 'ifi'
    },
    intersectionFoamWidth: {
      value: 1,
      min: 0.1,
      max: 3.0,
      step: 0.05,
      label: 'Intersection Width',
      urlKey: 'ifw'
    },
    intersectionFoamFalloff: {
      value: 1,
      min: 0.1,
      max: 3.0,
      step: 0.05,
      label: 'Intersection Falloff',
      urlKey: 'iff'
    },
    intersectionFoamNoise: {
      value: 0.45,
      min: 0,
      max: 1.0,
      step: 0.05,
      label: 'Intersection Noise',
      urlKey: 'ifn'
    },
    intersectionFoamVerticalRange: {
      value: 1.8,
      min: 0.2,
      max: 4.0,
      step: 0.05,
      label: 'Vertical Range',
      urlKey: 'ifv'
    }
  },
  // Registry keys preserved only; no UI default exists, so no value is invented.
  shorelineFoam: {
    islandShorelineBandWidth: null,
    islandShorelineFoamGain: null
  },
  surface: {
    specularIntensity: {
      value: 1.3,
      min: 0,
      max: 2.0,
      step: 0.05,
      label: 'Specular Intensity',
      urlKey: 'si'
    },
    skyReflectionMix: {
      value: 0.72,
      min: 0,
      max: 1.0,
      step: 0.05,
      label: 'Sky Reflection Mix',
      urlKey: 'srm'
    },
    normalDetailStrength: {
      value: 0.55,
      min: 0,
      max: 1.0,
      step: 0.05,
      label: 'Normal Detail',
      urlKey: 'nds'
    },
    normalDistanceFalloff: {
      value: 0.03,
      min: 0.005,
      max: 0.08,
      step: 0.0025,
      label: 'Normal Distance Falloff',
      urlKey: 'ndf'
    },
    depthFadeDistance: {
      value: 1.15,
      min: 0.35,
      max: 3.0,
      step: 0.05,
      label: 'Depth Fade Width',
      urlKey: 'dfd'
    },
    depthFadeExponent: {
      value: 1.65,
      min: 0.7,
      max: 3.0,
      step: 0.05,
      label: 'Depth Fade Curve',
      urlKey: 'dfe'
    }
  },
  toon: {
    toonShadowColorR: {
      value: 0.04,
      min: 0,
      max: 1.0,
      step: 0.01,
      label: 'Toon Shadow Color R',
      urlKey: 'tsr'
    },
    toonShadowColorG: {
      value: 0.18,
      min: 0,
      max: 1.0,
      step: 0.01,
      label: 'Toon Shadow Color G',
      urlKey: 'tsg'
    },
    toonShadowColorB: {
      value: 0.32,
      min: 0,
      max: 1.0,
      step: 0.01,
      label: 'Toon Shadow Color B',
      urlKey: 'tsb'
    },
    toonMidColorR: {
      value: 0.1,
      min: 0,
      max: 1.0,
      step: 0.01,
      label: 'Toon Mid Color R',
      urlKey: 'tmr'
    },
    toonMidColorG: {
      value: 0.42,
      min: 0,
      max: 1.0,
      step: 0.01,
      label: 'Toon Mid Color G',
      urlKey: 'tmg'
    },
    toonMidColorB: {
      value: 0.62,
      min: 0,
      max: 1.0,
      step: 0.01,
      label: 'Toon Mid Color B',
      urlKey: 'tmb'
    },
    toonLightColorR: {
      value: 0.4,
      min: 0,
      max: 1.0,
      step: 0.01,
      label: 'Toon Light Color R',
      urlKey: 'tlr'
    },
    toonLightColorG: {
      value: 0.82,
      min: 0,
      max: 1.0,
      step: 0.01,
      label: 'Toon Light Color G',
      urlKey: 'tlg'
    },
    toonLightColorB: {
      value: 0.95,
      min: 0,
      max: 1.0,
      step: 0.01,
      label: 'Toon Light Color B',
      urlKey: 'tlb'
    }
  },
  caustics: {
    causticIntensity: {
      value: 0.85,
      min: 0,
      max: 1.5,
      step: 0.1,
      label: 'Caustic Intensity',
      urlKey: 'ci'
    }
  },
  underwater: {
    underwaterEnabled: { value: 1, min: 0, max: 1, step: 1, label: 'Underwater', urlKey: 'uwe' },
    underwaterTransitionDepth: {
      value: 8,
      min: 0,
      max: 30.0,
      step: 0.5,
      label: 'Underwater Transition Depth',
      urlKey: 'utd'
    },
    underwaterFogDensity: {
      value: 0.32,
      min: 0,
      max: 1.0,
      step: 0.01,
      label: 'Underwater Fog Density',
      urlKey: 'ufd'
    },
    underwaterHorizonMix: {
      value: 0.38,
      min: 0,
      max: 1.0,
      step: 0.01,
      label: 'Underwater Horizon Mix',
      urlKey: 'uhm'
    },
    underwaterColorR: {
      value: 0.03,
      min: 0,
      max: 1.0,
      step: 0.01,
      label: 'Underwater Color R',
      urlKey: 'ucr'
    },
    underwaterColorG: {
      value: 0.16,
      min: 0,
      max: 1.0,
      step: 0.01,
      label: 'Underwater Color G',
      urlKey: 'ucg'
    },
    underwaterColorB: {
      value: 0.24,
      min: 0,
      max: 1.0,
      step: 0.01,
      label: 'Underwater Color B',
      urlKey: 'ucb'
    }
  },
  sky: {
    presetPathPrefix: 'images/',
    skyPresetFile: {
      value: 'citrus_orchard_road_puresky_1k.exr',
      label: 'Sky Preset',
      urlKey: 'spf'
    }
  },
  lighting: {
    ambientLightIntensity: {
      value: 0.45,
      min: 0,
      max: 2.5,
      step: 0.05,
      label: 'Ambient Lighting',
      urlKey: 'ali'
    },
    directionalLightIntensity: {
      value: 4.4,
      min: 0,
      max: 8,
      step: 0.05,
      label: 'Directional Lighting',
      urlKey: 'dli'
    }
  },
  fog: {
    volumetricFogEnabled: {
      value: 1,
      min: 0,
      max: 1,
      step: 1,
      label: 'Volumetric Fog',
      urlKey: 'vfe'
    },
    volumetricFogDensity: {
      value: 0.012,
      min: 0,
      max: 0.1,
      step: 0.001,
      label: 'Fog Density',
      urlKey: 'vfd'
    },
    volumetricFogNoiseSeed: {
      value: 4522,
      min: 0,
      max: 9999,
      step: 1,
      label: 'Fog Noise Seed',
      urlKey: 'vfs'
    },
    volumetricFogNoiseIntensity: {
      value: 0.25,
      min: 0,
      max: 1,
      step: 0.05,
      label: 'Fog Noise Intensity',
      urlKey: 'vfi'
    },
    volumetricFogColorR: {
      value: 0.4,
      min: 0,
      max: 1,
      step: 0.01,
      label: 'Fog Color R',
      urlKey: 'vfr'
    },
    volumetricFogColorG: {
      value: 0.4,
      min: 0,
      max: 1,
      step: 0.01,
      label: 'Fog Color G',
      urlKey: 'vfg'
    },
    volumetricFogColorB: {
      value: 0.4,
      min: 0,
      max: 1,
      step: 0.01,
      label: 'Fog Color B',
      urlKey: 'vfb'
    }
  },
  postProcess: {
    ssaoEnabled: {
      value: 0,
      min: 0,
      max: 1,
      step: 1,
      label: 'Screen-space ambient occlusion',
      urlKey: 'sao'
    },
    ssaoAmount: { value: 0.8, min: 0, max: 2, step: 0.05, label: 'Occlusion Amount', urlKey: 'saa' }
  }
} as const;

export type WaterConfig = typeof WATER_CONFIG;
