import { Matrix, PostProcess, Texture } from '@babylonjs/core';

import { volumetricFogFragmentShader as fragmentShader } from './volumetric_fog_fragment';

import type { Color3, FreeCamera, RenderTargetTexture } from '../../types/babylon_types';

// ============================================================================
// VOLUMETRIC FOG
// Depth-based fog post-process owned by LightingManager. Settings resolve
// from LIGHTING_DEFAULTS plus the environment lighting section; this file
// holds no defaults of its own.
// ============================================================================

export interface VolumetricFogSettings {
  enabled: boolean;
  density: number;
  noiseSeed: number;
  noiseIntensity: number;
  color: Color3;
  underwaterColor: Color3;
  underwaterDensity: number;
  underwaterFactor: number;
  waterLevel: number;
  waterProfile: BABYLON.Texture | null;
  waterProfileRange: readonly [number, number, number];
  lensEffect: number;
  lensWetness: number;
  lensStrength: number;
  lensDrops: number;
}

export class VolumetricFog {
  private readonly postProcess: BABYLON.PostProcess;
  private readonly inverseView = Matrix.Identity();
  private time = 0;
  private settings: VolumetricFogSettings;

  constructor(
    private readonly camera: FreeCamera,
    depth: RenderTargetTexture,
    private readonly height: number,
    settings: VolumetricFogSettings
  ) {
    this.settings = settings;
    BABYLON.Effect.ShadersStore.volumetricFogFragmentShader = fragmentShader;
    this.postProcess = new PostProcess(
      'volumetricFog',
      'volumetricFog',
      [
        'clipPlanes',
        'projectionScale',
        'inverseView',
        'cameraPosition',
        'fogColor',
        'fogDensity',
        'noiseSeed',
        'noiseIntensity',
        'fogEnabled',
        'fogHeight',
        'fogTime',
        'underwaterColor',
        'underwaterDensity',
        'underwaterFactor',
        'waterLevel',
        'waterProfileRange',
        'waterProfileEnabled',
        'lensEffect',
        'lensWetness',
        'lensStrength',
        'lensDrops',
        'lensAspect'
      ],
      ['sceneDepth', 'waterProfile'],
      1,
      camera,
      Texture.BILINEAR_SAMPLINGMODE
    );
    this.postProcess.onApply = (effect) => {
      const projection = camera.getProjectionMatrix().m;
      camera.getViewMatrix().invertToRef(this.inverseView);
      effect.setTexture('sceneDepth', depth);
      effect.setFloat2('clipPlanes', camera.minZ, camera.maxZ);
      effect.setFloat2('projectionScale', projection[0]!, projection[5]!);
      effect.setMatrix('inverseView', this.inverseView);
      effect.setVector3('cameraPosition', camera.globalPosition);
      effect.setColor3('fogColor', this.settings.color);
      effect.setFloat('fogDensity', this.settings.density);
      effect.setFloat('noiseSeed', this.settings.noiseSeed);
      effect.setFloat('noiseIntensity', this.settings.noiseIntensity);
      effect.setFloat('fogEnabled', this.settings.enabled ? 1 : 0);
      effect.setFloat('fogHeight', this.height);
      effect.setFloat('fogTime', this.time);
      effect.setColor3('underwaterColor', this.settings.underwaterColor);
      effect.setFloat('underwaterDensity', this.settings.underwaterDensity);
      effect.setFloat('underwaterFactor', this.settings.underwaterFactor);
      effect.setFloat('waterLevel', this.settings.waterLevel);
      effect.setTexture('waterProfile', this.settings.waterProfile ?? depth);
      effect.setFloat3('waterProfileRange', ...this.settings.waterProfileRange);
      effect.setFloat('waterProfileEnabled', this.settings.waterProfile ? 1 : 0);
      effect.setFloat('lensEffect', this.settings.lensEffect);
      effect.setFloat('lensWetness', this.settings.lensWetness);
      effect.setFloat('lensStrength', this.settings.lensStrength);
      effect.setFloat('lensDrops', this.settings.lensDrops);
      const engine = camera.getEngine();
      const renderHeight = engine.getRenderHeight();
      effect.setFloat('lensAspect', renderHeight > 0 ? engine.getRenderWidth() / renderHeight : 1);
    };
  }

  update(settings: VolumetricFogSettings): void {
    this.settings = settings;
  }

  setTime(time: number): void {
    this.time = time;
  }

  dispose(): void {
    this.postProcess.dispose(this.camera);
  }
}
