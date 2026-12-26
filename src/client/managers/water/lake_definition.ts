import { lakeFragmentShaderGLSL } from './lake_fragment_shader';
import { lakeVertexShaderGLSL } from './lake_vertex_shader';

import type { ShaderRegistryEntry } from './shader_registry';

/**
 * Phase One GLSL lake shader definition.
 * Exact port of sigma-water shaders/definitions/lake.ts at locked commit 833ee57.
 */
export const lakeDefinition: ShaderRegistryEntry = {
  id: 'lake',
  displayName: 'Lake',
  description: 'Lake profile using the shared GLSL surface and optics core',

  features: {
    supportsFoam: true,
    supportsCaustics: false,
    supportsCollisions: true,
    supportsWake: true
  },

  shader: {
    vertex: lakeVertexShaderGLSL,
    fragment: lakeFragmentShaderGLSL
  },

  babylon: {
    uniforms: [
      // Time and camera
      'time',
      'cameraPosition',
      'clipPlanes',
      'viewMatrix',
      'projectionMatrix',

      // Wave parameters (atlas and displacement)
      'waveAmplitude',
      'waveFrequency',

      'foamColor',

      // Optics - spectral absorption (from lake-optics.js)
      'absorptionCoefficients', // vec3(0.298, 0.058, 0.044)
      'beamLoss', // 0.22
      'diffuseLoss', // 0.03
      'refractiveIndex', // 1.333

      // Specular and glint
      'specularIntensity',
      'sunDirection',
      'sunColor',

      // Foam parameters
      'foamIntensity',
      'foamWidth',
      'foamEdgeDistance',
      'foamNoiseFactor',
      'fallsFoamIntensity',
      'fallsFoamReach',
      'fallsFoamHeight',
      'fallsLip',
      'fallsToe',
      'fallsDrop',

      // Underwater (Snell window)
      'underwaterFactor',
      'submerged',
      'climate',
      'sunWater',

      // Render target matrices and utilities
      'reflectionMatrix',
      'mirrorInverse',
      'terrainScale',
      'wakeRegion',
      'sunShadowMatrix',
      'waterColorR',
      'waterColorG',
      'waterColorB',
      'waterColorA'
    ],
    samplers: [
      'surfaceAtlas', // 256x256 periodic tile: normals, intensity, foam edge
      'refractionTexture', // Scene color behind water
      'refractionDepth', // Perspective depth for refraction
      'reflectionTexture', // Mirrored scene
      'reflectionDepth', // Mirror depth texture
      'wakeMap',
      'sunShadowMap'
    ],
    attributes: ['position', 'normal', 'uv'],
    uniformBuffers: ['Scene', 'Mesh']
  },

  defaults: {
    time: 0,
    cameraPosition: [0, 50, -100],
    clipPlanes: [0.1, 1000],
    viewMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    projectionMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],

    waveAmplitude: 1.2,
    waveFrequency: 0.8,

    foamColor: [0.78, 0.88, 0.95],

    // Spectral absorption from lake-optics.js
    absorptionCoefficients: [0.298, 0.058, 0.044],
    beamLoss: 0.22,
    diffuseLoss: 0.03,
    refractiveIndex: 1.333,

    specularIntensity: 1.3,
    sunDirection: [0.035, 0.41, -0.94],
    sunColor: [1, 0.94, 0.8],

    foamIntensity: 0.6,
    foamWidth: 2.1,
    foamEdgeDistance: 1.0,
    // Config-owned, pushed by applyShader after material creation.
    foamNoiseFactor: 0,
    fallsFoamIntensity: 0,
    fallsFoamReach: 0,
    fallsFoamHeight: 0,
    // World-derived, set from lake_world constants in applyShader.
    fallsLip: 0,
    fallsToe: 0,
    fallsDrop: 0,

    underwaterFactor: 0,
    submerged: false,
    climate: [0, 0, 1, 0],
    sunWater: [1.371250417508884, 0.0929607691634532, 0.12620027434842274, 1],

    reflectionMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    mirrorInverse: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    terrainScale: 1,
    wakeRegion: [0, 0, 0, 0.2],
    sunShadowMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    waterColorR: 0.17,
    waterColorG: 0.84,
    waterColorB: 0.73,
    waterColorA: 0.91
  }
};
