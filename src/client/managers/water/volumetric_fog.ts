import type { FreeCamera, RenderTargetTexture } from '@babylonjs/core';
import { Color3, Effect, Matrix, PostProcess, Texture } from '@babylonjs/core';

import { volumetricFogFragmentShader as fragmentShader } from './volumetric_fog_fragment';

export const DEFAULT_VOLUMETRIC_FOG = {
  enabled: true,
  density: 0.012,
  noiseSeed: 4522,
  noiseIntensity: 0.25,
  color: [0.4, 0.4, 0.4]
} as const;

export interface VolumetricFogSettings {
  enabled: boolean;
  density: number;
  noiseSeed: number;
  noiseIntensity: number;
  color: Color3;
}

export class VolumetricFog {
  private readonly postProcess: PostProcess;
  private readonly inverseView = Matrix.Identity();
  private time = 0;
  private settings: VolumetricFogSettings = {
    ...DEFAULT_VOLUMETRIC_FOG,
    color: new Color3(...DEFAULT_VOLUMETRIC_FOG.color)
  };

  constructor(
    private readonly camera: FreeCamera,
    depth: RenderTargetTexture,
    private readonly height: number
  ) {
    Effect.ShadersStore.lakeVolumetricFogFragmentShader = fragmentShader;
    this.postProcess = new PostProcess(
      'lakeVolumetricFog',
      'lakeVolumetricFog',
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
        'fogTime'
      ],
      ['sceneDepth'],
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
