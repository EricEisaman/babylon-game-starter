// ============================================================================
// LIGHTING MANAGER
// Owns the default hemisphere, the beginner lighting rig (ambient, sun,
// shadows), authored environment lights, and lighting effects: image-based
// lighting, god-rays, volumetric fog, ambient occlusion, bloom, glow, tone
// mapping, exposure, and contrast. Terrain brings the rig by default; an
// authored environment opts in with a lighting section, or out with
// lighting: false. Defaults live in LIGHTING_DEFAULTS in config/assets.ts.
// SkyManager owns sky and atmosphere state; WaterManager owns neither
// lights nor sky and consumes the seams published here.
// ============================================================================

import {
  Color3,
  Constants,
  DefaultRenderingPipeline,
  DepthRenderer,
  DirectionalLight,
  GlowLayer,
  HemisphericLight,
  ImageProcessingConfiguration,
  MeshBuilder,
  PointLight,
  Quaternion,
  RectAreaLight,
  Scene,
  ShadowGenerator,
  SpotLight,
  SSAO2RenderingPipeline,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
  VolumetricLightScatteringPostProcess
} from '@babylonjs/core';

import { LIGHTING_DEFAULTS } from '../config/assets';
import { markSceneMaterialsLightDirty } from '../utils/engine_lights';

import { VolumetricFog, type VolumetricFogSettings } from './lighting/volumetric_fog';
import { PhysicsManager } from './physics_manager';

import type { EnvironmentApplyContext } from './environment_manager';
import type {
  AbstractMesh,
  Camera,
  FreeCamera,
  Light,
  Mesh,
  Observer,
  RenderTargetTexture
} from '../types/babylon_types';
import type { Character } from '../types/character';
import type { Environment } from '../types/environment';
import type {
  AmbientDefaults,
  AuthoredLightConfig,
  LightingConfig,
  LightingDefaults,
  Quality,
  ShadowDefaults,
  ShadowFollowConfig,
  SunDefaults,
  SunShadowState
} from '../types/lighting';
import type { AtmosphereState } from '../types/sky';

interface ResolvedShadows extends Omit<ShadowDefaults, 'follow'> {
  readonly follow: Required<ShadowFollowConfig> | null;
}

interface ResolvedLighting {
  readonly ambient: AmbientDefaults | null;
  readonly sun: SunDefaults | null;
  readonly shadows: ResolvedShadows | null;
  readonly effects: LightingDefaults['effects'];
}

interface PreviousImageProcessing {
  readonly toneMappingEnabled: boolean;
  readonly toneMappingType: number;
  readonly exposure: number;
  readonly contrast: number;
}

const SHADOW_MAP_SIZE: Record<Quality, number> = { low: 512, medium: 1024, high: 2048 };
const SHADOW_FILTERING_QUALITY: Record<Quality, number> = {
  low: ShadowGenerator.QUALITY_LOW,
  medium: ShadowGenerator.QUALITY_MEDIUM,
  high: ShadowGenerator.QUALITY_HIGH
};
const SSAO_RATIO: Record<Quality, { ssaoRatio: number; blurRatio: number }> = {
  low: { ssaoRatio: 0.25, blurRatio: 0.5 },
  medium: { ssaoRatio: 0.5, blurRatio: 1 },
  high: { ssaoRatio: 1, blurRatio: 1 }
};
const GOD_RAYS_QUALITY: Record<Quality, { ratio: number; samples: number }> = {
  low: { ratio: 0.25, samples: 50 },
  medium: { ratio: 0.5, samples: 100 },
  high: { ratio: 1, samples: 100 }
};
const BLOOM_SCALE: Record<Quality, number> = { low: 0.25, medium: 0.5, high: 1 };
const TONE_MAPPING_TYPE = {
  standard: ImageProcessingConfiguration.TONEMAPPING_STANDARD,
  aces: ImageProcessingConfiguration.TONEMAPPING_ACES,
  khronos: ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL
} as const;
const DEFAULT_SPOT_ANGLE = Math.PI / 3;
const DEFAULT_SPOT_EXPONENT = 2;
const DEFAULT_AREA_SIZE = 1;

const LIGHTING_PARAMETERS = new Set([
  'ambientLightIntensity',
  'directionalLightIntensity',
  'volumetricFogEnabled',
  'volumetricFogDensity',
  'volumetricFogNoiseSeed',
  'volumetricFogNoiseIntensity',
  'volumetricFogColorR',
  'volumetricFogColorG',
  'volumetricFogColorB',
  'ssaoEnabled',
  'ssaoAmount'
]);

export class LightingManager {
  public static readonly managerName = 'lighting';
  private static scene: BABYLON.Scene | null = null;
  private static camera: Camera | null = null;
  private static updateObserver: Observer<BABYLON.Scene> | null = null;
  private static defaultLight: BABYLON.HemisphericLight | null = null;
  private static ambientLight: BABYLON.HemisphericLight | null = null;
  private static sunLight: BABYLON.DirectionalLight | null = null;
  private static shadowGenerator: BABYLON.ShadowGenerator | null = null;
  private static authoredLights: Light[] = [];
  private static resolved: ResolvedLighting = resolveLighting(undefined);
  private static sunDirection = new Vector3(...LIGHTING_DEFAULTS.sun.direction).normalize();
  private static rigApplied = false;
  private static atmosphereKind: AtmosphereState['kind'] = 'none';
  private static shadowZ = Infinity;
  private static parameterState: Record<string, number> = {};
  private static volumetricSettings: VolumetricFogSettings | null = null;
  private static underwaterFog: {
    color: BABYLON.Color3;
    density: number;
    factor: number;
    waterLevel: number;
    lensEffect: number;
    lensWetness: number;
    lensStrength: number;
    lensDrops: number;
  } | null = null;
  private static volumetricFog: VolumetricFog | null = null;
  private static waterProfile: {
    texture: BABYLON.Texture;
    zMin: number;
    zMax: number;
    count: number;
  } | null = null;
  private static volumetricDepthRenderer: BABYLON.DepthRenderer | null = null;
  private static volumetricElapsedTime = 0;
  private static ssaoPipeline: BABYLON.SSAO2RenderingPipeline | null = null;
  private static godRays: BABYLON.VolumetricLightScatteringPostProcess | null = null;
  private static godRaysSunMesh: Mesh | null = null;
  private static bloomPipeline: BABYLON.DefaultRenderingPipeline | null = null;
  private static glowLayer: BABYLON.GlowLayer | null = null;
  private static previousEnvironmentIntensity: number | null = null;
  private static previousImageProcessing: PreviousImageProcessing | null = null;

  public static initialize(scene: BABYLON.Scene, camera?: BABYLON.Camera): void {
    this.scene = scene as unknown as BABYLON.Scene;
    this.camera = (camera ?? scene.activeCamera ?? null) as unknown as Camera | null;
    this.defaultLight ??= new HemisphericLight('light', Vector3.Up(), this.scene);
    if (this.updateObserver) {
      return;
    }
    this.updateObserver = this.scene.onBeforeRenderObservable.add(() => {
      this.update();
    });
  }

  public static setCamera(camera: BABYLON.Camera | null): void {
    this.camera = (camera ?? null) as unknown as Camera | null;
  }

  /**
   * Applies the environment lighting. Terrain brings the full rig unless
   * lighting is false; a lighting section opts an authored environment in.
   * Authored lights apply either way. The default hemisphere stays enabled
   * only when neither rig nor authored lights exist. Idempotent.
   */
  public static apply(environment: Environment, context?: EnvironmentApplyContext): void {
    const scene = this.scene;
    if (!scene) {
      throw new Error('LightingManager.apply before initialize');
    }
    this.clear();
    const atmosphere = context?.atmosphere;
    if (!atmosphere) {
      throw new Error('LightingManager.apply requires context.atmosphere from SkyManager');
    }

    const config = environment.lighting;
    const rig = config !== false && (environment.terrain !== undefined || config !== undefined);
    this.resolved = resolveLighting(config === false ? undefined : config);
    this.atmosphereKind = atmosphere.kind;
    const sun = this.resolved.sun ?? LIGHTING_DEFAULTS.sun;
    this.sunDirection = new Vector3(...sun.direction).normalize();
    this.seedParameterState();

    if (rig) {
      this.createAmbientLight();
      this.createSunLight();
      this.createShadows();
      this.applyEffects(atmosphere);
    } else if (config !== false && atmosphere.environmentTexture) {
      this.applyImageBasedLighting();
    }
    this.authoredLights = this.createAuthoredLights(environment.lights ?? []);
    this.rigApplied = rig;
    this.defaultLight?.setEnabled(!rig && this.authoredLights.length === 0);
    markSceneMaterialsLightDirty(scene as unknown as BABYLON.Scene);
  }

  /**
   * Removes rig, authored lights, and effects; re-enables the default
   * hemisphere and sweeps orphan lights (glTF imports) so the scene never
   * goes lightless mid-switch. Safe when nothing is applied.
   */
  public static clear(): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    this.disposeAmbientOcclusion();
    this.disposeGodRays();
    this.bloomPipeline?.dispose();
    this.bloomPipeline = null;
    this.glowLayer?.dispose();
    this.glowLayer = null;
    this.volumetricFog?.dispose();
    this.volumetricFog = null;
    this.underwaterFog = null;
    this.volumetricDepthRenderer?.dispose();
    this.volumetricDepthRenderer = null;
    this.volumetricSettings = null;
    this.volumetricElapsedTime = 0;

    if (this.previousImageProcessing) {
      const config = scene.imageProcessingConfiguration;
      config.toneMappingEnabled = this.previousImageProcessing.toneMappingEnabled;
      config.toneMappingType = this.previousImageProcessing.toneMappingType;
      config.exposure = this.previousImageProcessing.exposure;
      config.contrast = this.previousImageProcessing.contrast;
      this.previousImageProcessing = null;
    }
    if (this.previousEnvironmentIntensity !== null) {
      scene.environmentIntensity = this.previousEnvironmentIntensity;
      this.previousEnvironmentIntensity = null;
    }

    this.shadowGenerator?.dispose();
    this.shadowGenerator = null;
    this.sunLight?.dispose();
    this.sunLight = null;
    this.ambientLight?.dispose();
    this.ambientLight = null;
    for (const light of this.authoredLights) {
      light.dispose();
    }
    this.authoredLights = [];
    for (const anchor of this.authoredAnchors) {
      anchor.dispose();
    }
    this.authoredAnchors = [];
    this.rigApplied = false;
    this.atmosphereKind = 'none';
    this.shadowZ = Infinity;

    this.defaultLight?.setEnabled(true);
    const orphanLights = scene.lights.filter((light) => light !== this.defaultLight);
    for (const light of orphanLights) {
      light.dispose();
    }
    markSceneMaterialsLightDirty(scene as unknown as BABYLON.Scene);
  }

  public static dispose(): void {
    this.clear();
    if (this.scene && this.updateObserver) {
      this.scene.onBeforeRenderObservable.remove(this.updateObserver);
    }
    this.updateObserver = null;
    this.defaultLight?.dispose();
    this.defaultLight = null;
    this.scene = null;
    this.camera = null;
  }

  public static isRigApplied(): boolean {
    return this.rigApplied;
  }

  /** Registers a mesh as a shadow caster on the sun shadow map. */
  public static addShadowCaster(mesh: AbstractMesh): void {
    this.shadowGenerator?.addShadowCaster(mesh);
  }

  public static getShadowGenerator(): BABYLON.ShadowGenerator | null {
    return this.shadowGenerator;
  }

  /** Shadow map seam consumed by the water and forest shaders. */
  public static getSunShadowState(): SunShadowState | null {
    const map = this.shadowGenerator?.getShadowMapForRendering();
    if (!this.shadowGenerator || !map) {
      return null;
    }
    return { map, matrix: this.shadowGenerator.getTransformMatrix() };
  }

  /** Direction sunlight travels, normalized. */
  public static getSunDirection(): BABYLON.Vector3 {
    return this.sunDirection.clone();
  }

  /** Direction from the scene toward the sun, normalized. */
  public static getSunDirectionToSun(): BABYLON.Vector3 {
    return this.sunDirection.scale(-1);
  }

  public static getAmbientIntensity(): number {
    return (
      this.ambientLight?.intensity ??
      this.resolved.ambient?.intensity ??
      LIGHTING_DEFAULTS.ambient.intensity
    );
  }

  public static getSunIntensity(): number {
    return (
      this.sunLight?.intensity ?? this.resolved.sun?.intensity ?? LIGHTING_DEFAULTS.sun.intensity
    );
  }

  /** Image-based weight character materials take from the current rig. */
  public static getCharacterImageBasedIntensity(): number {
    return this.rigApplied ? this.resolved.effects.imageBased.characterIntensity : 0;
  }

  /**
   * Applies per-character directLight and imageBasedLight weights to PBR
   * materials. Every character import path must call this, local and
   * remote, on arrival and on character change, or the materials keep
   * their GLB defaults.
   */
  public static applyCharacterMaterialLighting(
    character: Character,
    meshes: readonly BABYLON.AbstractMesh[]
  ): void {
    // Character PBR materials take image-based light only at the weight the
    // environment lighting rig declares (characterIntensity, default 0):
    // metallic=1 exports like the Red astronaut mirror the sky into a
    // blown-out surface at full IBL. directLight and imageBasedLight are the
    // per-character weights from assets.ts.
    const directLight = character.directLight ?? LIGHTING_DEFAULTS.characterDirectLight;
    const imageBasedLight = character.imageBasedLight ?? this.getCharacterImageBasedIntensity();
    const seenMaterials = new Set<object>();
    for (const mesh of meshes) {
      const material = mesh.material;
      if (material instanceof BABYLON.PBRMaterial && !seenMaterials.has(material)) {
        seenMaterials.add(material);
        material.environmentIntensity = imageBasedLight;
        material.directIntensity = directLight;
      }
    }
  }

  private static createAmbientLight(): void {
    const scene = this.scene;
    const ambient = this.resolved.ambient;
    if (!scene || !ambient) {
      return;
    }
    const light = new HemisphericLight('ambientLight', Vector3.Up(), scene);
    light.diffuse = new Color3(...ambient.skyColor);
    light.groundColor = new Color3(...ambient.groundColor);
    light.intensity = ambient.intensity;
    light.specular = new Color3(ambient.specular, ambient.specular, ambient.specular);
    this.ambientLight = light;
  }

  private static createSunLight(): void {
    const scene = this.scene;
    const sun = this.resolved.sun;
    if (!scene || !sun) {
      return;
    }
    const light = new DirectionalLight('sunLight', this.sunDirection.clone(), scene);
    light.diffuse = new Color3(...sun.color);
    light.intensity = sun.intensity;
    light.specular = new Color3(sun.specular, sun.specular, sun.specular);
    light.range = sun.range;
    const follow = this.resolved.shadows?.follow ?? LIGHTING_DEFAULTS.shadows.follow;
    light.position = new Vector3(follow.centerX, follow.height, follow.offsetZ).subtract(
      this.sunDirection.scale(follow.distance)
    );
    this.sunLight = light;
  }

  private static createShadows(): void {
    const shadows = this.resolved.shadows;
    if (!this.sunLight || !shadows) {
      return;
    }
    this.sunLight.shadowFrustumSize = shadows.area;
    this.sunLight.shadowMinZ = shadows.near;
    this.sunLight.shadowMaxZ = shadows.far;
    const generator = new ShadowGenerator(SHADOW_MAP_SIZE[shadows.quality], this.sunLight);
    generator.usePercentageCloserFiltering = true;
    generator.filteringQuality = SHADOW_FILTERING_QUALITY[shadows.quality];
    generator.darkness = shadows.darkness;
    generator.bias = shadows.bias;
    generator.normalBias = shadows.normalBias;
    generator.setTransparencyShadow(true);
    this.shadowGenerator = generator;
  }

  private static applyImageBasedLighting(): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    this.previousEnvironmentIntensity ??= scene.environmentIntensity;
    const imageBased = this.resolved.effects.imageBased;
    scene.environmentIntensity = imageBased.enabled ? imageBased.intensity : 0;
  }

  private static applyImageProcessing(): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    const config = scene.imageProcessingConfiguration;
    this.previousImageProcessing ??= {
      toneMappingEnabled: config.toneMappingEnabled,
      toneMappingType: config.toneMappingType,
      exposure: config.exposure,
      contrast: config.contrast
    };
    const effects = this.resolved.effects;
    config.toneMappingEnabled = effects.toneMapping !== 'none';
    if (effects.toneMapping !== 'none') {
      config.toneMappingType = TONE_MAPPING_TYPE[effects.toneMapping];
    }
    config.exposure = effects.exposure;
    config.contrast = effects.contrast;
  }

  private static godRaysCamera: Camera | null = null;

  private static applyEffects(atmosphere: AtmosphereState): void {
    const effects = this.resolved.effects;
    if (atmosphere.environmentTexture) {
      this.applyImageBasedLighting();
    }
    this.applyImageProcessing();
    if (effects.godRays.enabled) {
      this.createGodRays();
    }
    if (effects.ambientOcclusion.enabled) {
      this.createAmbientOcclusion(effects.ambientOcclusion.strength);
    }
    if (effects.bloom.enabled) {
      this.createBloom();
    }
    if (effects.glow.enabled) {
      this.createGlow();
    }
  }

  private static createAmbientOcclusion(strength: number): void {
    if (this.ssaoPipeline) {
      return;
    }
    const scene = this.scene;
    const camera = this.camera;
    if (!scene || !camera) {
      throw new Error('LightingManager ambient occlusion requires scene and camera');
    }
    const geometryBuffer = scene.enableGeometryBufferRenderer();
    if (!geometryBuffer) {
      throw new Error('LightingManager ambient occlusion requires geometry buffer renderer');
    }
    const quality = this.resolved.effects.ambientOcclusion.quality;
    const pipeline = new SSAO2RenderingPipeline('ambientOcclusion', scene, SSAO_RATIO[quality], [
      camera
    ]);
    pipeline.totalStrength = Math.max(0, strength);
    this.ssaoPipeline = pipeline;
  }

  private static disposeAmbientOcclusion(): void {
    this.ssaoPipeline?.dispose(true);
    this.ssaoPipeline = null;
  }

  private static createGodRays(): void {
    const scene = this.scene;
    const camera = this.camera;
    if (!scene || !camera) {
      throw new Error('LightingManager god-rays require scene and camera');
    }
    const godRays = this.resolved.effects.godRays;
    const quality = GOD_RAYS_QUALITY[godRays.quality];
    const mesh = MeshBuilder.CreateSphere(
      'godRaysSun',
      { diameter: godRays.sunSize, segments: 16 },
      scene
    );
    const material = new StandardMaterial('godRaysSunMaterial', scene);
    material.emissiveColor = new Color3(1, 1, 1);
    material.disableLighting = true;
    mesh.material = material;
    mesh.isPickable = false;
    PhysicsManager.markIgnored(mesh);
    const postProcess = new VolumetricLightScatteringPostProcess(
      'godRays',
      quality.ratio,
      camera,
      mesh,
      quality.samples,
      Texture.BILINEAR_SAMPLINGMODE,
      scene.getEngine(),
      false
    );
    postProcess.exposure = godRays.exposure;
    postProcess.decay = godRays.decay;
    postProcess.weight = godRays.weight;
    postProcess.density = godRays.density;
    this.godRays = postProcess;
    this.godRaysSunMesh = mesh;
    this.godRaysCamera = camera;
  }

  private static disposeGodRays(): void {
    if (this.godRays && this.godRaysCamera) {
      this.godRays.dispose(this.godRaysCamera);
    }
    this.godRays = null;
    this.godRaysCamera = null;
    this.godRaysSunMesh?.material?.dispose();
    this.godRaysSunMesh?.dispose();
    this.godRaysSunMesh = null;
  }

  private static createBloom(): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    const bloom = this.resolved.effects.bloom;
    const pipeline = new DefaultRenderingPipeline(
      'lightingPipeline',
      true,
      scene,
      this.camera ? [this.camera] : undefined
    );
    pipeline.bloomEnabled = true;
    pipeline.bloomThreshold = bloom.threshold;
    pipeline.bloomWeight = bloom.strength;
    pipeline.bloomKernel = bloom.radius;
    pipeline.bloomScale = BLOOM_SCALE[bloom.quality];
    this.bloomPipeline = pipeline;
  }

  private static createGlow(): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    const glow = this.resolved.effects.glow;
    const layer = new GlowLayer('glow', scene, { blurKernelSize: glow.blur });
    layer.intensity = glow.intensity;
    this.glowLayer = layer;
  }

  private static update(): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    const follow = this.resolved.shadows?.follow;
    if (this.sunLight && follow && this.camera) {
      const cameraZ = this.camera.position.z;
      if (Math.abs(cameraZ - this.shadowZ) > follow.triggerDistance) {
        this.shadowZ = clamp(
          Math.round(cameraZ / follow.step) * follow.step + follow.offsetZ,
          follow.minZ,
          follow.maxZ
        );
        this.sunLight.position
          .set(follow.centerX, follow.height, this.shadowZ)
          .subtractInPlace(this.sunDirection.scale(follow.distance));
      }
    }
    if (this.volumetricFog) {
      this.volumetricElapsedTime += scene.getEngine().getDeltaTime() / 1000;
      this.volumetricFog.setTime(this.volumetricElapsedTime);
    }
    if (this.godRays && this.godRaysSunMesh && this.camera) {
      const position = this.camera.globalPosition.subtract(
        this.sunDirection.scale(this.resolved.effects.godRays.sunDistance)
      );
      this.godRaysSunMesh.position.copyFrom(position);
      this.godRays.setCustomMeshPosition(position);
    }
  }

  private static authoredAnchors: BABYLON.TransformNode[] = [];

  private static createAuthoredLights(configs: readonly AuthoredLightConfig[]): Light[] {
    return configs.map((config, index) => this.createAuthoredLight(config, index));
  }

  private static createAuthoredLight(config: AuthoredLightConfig, index: number): Light {
    const scene = this.scene;
    if (!scene) {
      throw new Error('LightingManager authored lights require scene');
    }
    const name = config.name ?? `${config.type}Light${index}`;
    let light: Light;
    switch (config.type) {
      case 'ambient': {
        const hemispheric = new HemisphericLight(name, vector(config.direction), scene);
        if (config.groundColor) {
          hemispheric.groundColor = color(config.groundColor);
        }
        light = hemispheric;
        break;
      }
      case 'sun':
        light = new DirectionalLight(name, vector(config.direction), scene);
        break;
      case 'point':
        light = new PointLight(name, vector(config.position), scene);
        if (config.radius !== undefined) {
          light.radius = config.radius;
        }
        break;
      case 'spot':
        light = new SpotLight(
          name,
          vector(config.position),
          vector(config.direction),
          config.angle ?? DEFAULT_SPOT_ANGLE,
          config.exponent ?? DEFAULT_SPOT_EXPONENT,
          scene
        );
        break;
      case 'area': {
        const anchor = new TransformNode(`${name}Anchor`, scene);
        anchor.position = vector(config.position);
        const direction = vector(config.direction).normalize();
        anchor.rotationQuaternion = Quaternion.FromLookDirectionLH(
          direction.scale(-1),
          Vector3.Up()
        );
        const areaLight = new RectAreaLight(
          name,
          Vector3.Zero(),
          config.width ?? DEFAULT_AREA_SIZE,
          config.height ?? DEFAULT_AREA_SIZE,
          scene
        );
        areaLight.parent = anchor;
        this.authoredAnchors.push(anchor);
        light = areaLight;
        break;
      }
    }
    light.diffuse = config.color ? color(config.color) : Color3.White();
    if (config.specular) {
      light.specular = color(config.specular);
    }
    light.intensity = config.intensity ?? 1;
    if ('range' in config && config.range !== undefined) {
      light.range = config.range;
    }
    return light;
  }

  /**
   * Attaches volumetric fog to a depth texture. WaterManager passes its
   * depth map and surface height when water exists; otherwise pass null
   * and LightingManager renders its own depth. No-op without the rig.
   */
  public static attachVolumetricDepth(
    depth: RenderTargetTexture | null,
    heightReference: number,
    waterProfile: {
      texture: BABYLON.Texture;
      zMin: number;
      zMax: number;
      count: number;
    } | null = null
  ): void {
    if (!this.rigApplied) {
      return;
    }
    this.waterProfile = waterProfile;
    const scene = this.scene;
    const camera = this.camera;
    if (!scene || !camera) {
      throw new Error('LightingManager volumetric fog requires scene and camera');
    }
    this.volumetricFog?.dispose();
    this.volumetricFog = null;
    this.volumetricDepthRenderer?.dispose();
    this.volumetricDepthRenderer = null;
    let texture = depth;
    if (!texture) {
      this.volumetricDepthRenderer = new DepthRenderer(
        scene,
        Constants.TEXTURETYPE_FLOAT,
        camera,
        true,
        Texture.NEAREST_SAMPLINGMODE,
        false,
        'lightingVolumetricDepth'
      );
      texture = this.volumetricDepthRenderer.getDepthMap();
    }
    this.volumetricSettings = this.buildVolumetricSettings();
    this.volumetricFog = new VolumetricFog(
      camera as unknown as FreeCamera,
      texture,
      heightReference + this.resolved.effects.volumetric.heightOffset,
      this.volumetricSettings
    );
    this.applyFogMode();
  }

  /**
   * Sets underwater fog for the volumetric shader, which accumulates it
   * over the underwater segment of each ray up to waterLevel.
   * Returns true when the volumetric path is active, so the caller knows
   * scene fog stays off and this is the underwater fog.
   */
  public static setUnderwaterFog(
    color: readonly [number, number, number] | null,
    density: number,
    factor: number,
    waterLevel = 0,
    lens: { wetness: number; strength: number; drops: number } | null = null
  ): boolean {
    const clamped = Math.min(1, Math.max(0, factor));
    const lensWetness = lens ? Math.min(1, Math.max(0, lens.wetness)) : 0;
    if (color && (clamped > 0 || lens)) {
      this.underwaterFog ??= {
        color: new Color3(),
        density: 0,
        factor: 0,
        waterLevel: 0,
        lensEffect: 0,
        lensWetness: 0,
        lensStrength: 1,
        lensDrops: 1
      };
      this.underwaterFog.color.copyFromFloats(color[0], color[1], color[2]);
      this.underwaterFog.density = Math.max(0, density);
      this.underwaterFog.factor = clamped;
      this.underwaterFog.waterLevel = waterLevel;
      this.underwaterFog.lensEffect = lens ? 1 : 0;
      this.underwaterFog.lensWetness = lensWetness;
      this.underwaterFog.lensStrength = lens ? Math.max(0, lens.strength) : 1;
      this.underwaterFog.lensDrops = lens ? Math.min(1, Math.max(0, lens.drops)) : 1;
    } else {
      this.underwaterFog = null;
    }
    if (this.volumetricFog) {
      this.volumetricSettings = this.buildVolumetricSettings();
      this.volumetricFog.update(this.volumetricSettings);
      this.applyFogMode();
    }
    return !!this.volumetricFog && (this.volumetricSettings?.enabled ?? false);
  }

  private static buildVolumetricSettings(): VolumetricFogSettings {
    const volumetric = this.resolved.effects.volumetric;
    const state = this.parameterState;
    const base: VolumetricFogSettings = {
      enabled: (state.volumetricFogEnabled ?? (volumetric.enabled ? 1 : 0)) >= 0.5,
      density: Math.max(0, state.volumetricFogDensity ?? volumetric.density),
      noiseSeed: state.volumetricFogNoiseSeed ?? volumetric.seed,
      noiseIntensity: Math.max(0, state.volumetricFogNoiseIntensity ?? volumetric.noise),
      color: new Color3(
        state.volumetricFogColorR ?? volumetric.color[0],
        state.volumetricFogColorG ?? volumetric.color[1],
        state.volumetricFogColorB ?? volumetric.color[2]
      ),
      underwaterColor: new Color3(),
      underwaterDensity: 0,
      underwaterFactor: 0,
      waterLevel: 0,
      waterProfile: this.waterProfile?.texture ?? null,
      waterProfileRange: this.waterProfile
        ? ([this.waterProfile.zMin, this.waterProfile.zMax, this.waterProfile.count] as const)
        : ([0, 1, 1] as const),
      lensEffect: 0,
      lensWetness: 0,
      lensStrength: 1,
      lensDrops: 1
    };
    const underwater = this.underwaterFog;
    if (!underwater || !base.enabled) {
      return base;
    }
    return {
      ...base,
      underwaterColor: underwater.color,
      underwaterDensity: underwater.density,
      underwaterFactor: underwater.factor,
      waterLevel: underwater.waterLevel,
      lensEffect: underwater.lensEffect,
      lensWetness: underwater.lensWetness,
      lensStrength: underwater.lensStrength,
      lensDrops: underwater.lensDrops
    };
  }

  private static applyFogMode(): void {
    const scene = this.scene;
    if (!scene || this.atmosphereKind !== 'procedural') {
      return;
    }
    scene.fogMode = this.volumetricSettings?.enabled ? Scene.FOGMODE_NONE : Scene.FOGMODE_EXP2;
  }

  private static seedParameterState(): void {
    const effects = this.resolved.effects;
    this.parameterState = {
      ambientLightIntensity:
        this.resolved.ambient?.intensity ?? LIGHTING_DEFAULTS.ambient.intensity,
      directionalLightIntensity: this.resolved.sun?.intensity ?? LIGHTING_DEFAULTS.sun.intensity,
      volumetricFogEnabled: effects.volumetric.enabled ? 1 : 0,
      volumetricFogDensity: effects.volumetric.density,
      volumetricFogNoiseSeed: effects.volumetric.seed,
      volumetricFogNoiseIntensity: effects.volumetric.noise,
      volumetricFogColorR: effects.volumetric.color[0],
      volumetricFogColorG: effects.volumetric.color[1],
      volumetricFogColorB: effects.volumetric.color[2],
      ssaoEnabled: effects.ambientOcclusion.enabled ? 1 : 0,
      ssaoAmount: effects.ambientOcclusion.strength
    };
  }

  public static isLightingParameter(key: string): boolean {
    return LIGHTING_PARAMETERS.has(key);
  }

  public static getParameter(key: string): number | undefined {
    return this.parameterState[key];
  }

  public static setParameter(key: string, value: number): void {
    if (!LIGHTING_PARAMETERS.has(key)) {
      throw new Error(`Unknown lighting parameter: ${key}`);
    }
    if (!Number.isFinite(value)) {
      throw new Error(`Lighting parameter ${key} must be finite`);
    }
    this.parameterState[key] = value;
    switch (key) {
      case 'ambientLightIntensity':
        if (this.ambientLight) {
          this.ambientLight.intensity = Math.max(0, value);
        }
        break;
      case 'directionalLightIntensity':
        if (this.sunLight) {
          this.sunLight.intensity = Math.max(0, value);
        }
        break;
      case 'ssaoEnabled':
        if (value >= 0.5 && this.rigApplied) {
          this.createAmbientOcclusion(
            this.parameterState.ssaoAmount ?? this.resolved.effects.ambientOcclusion.strength
          );
        } else {
          this.disposeAmbientOcclusion();
        }
        break;
      case 'ssaoAmount':
        if (this.ssaoPipeline) {
          this.ssaoPipeline.totalStrength = Math.max(0, value);
        }
        break;
      default:
        this.volumetricSettings = this.buildVolumetricSettings();
        this.volumetricFog?.update(this.volumetricSettings);
        this.applyFogMode();
        break;
    }
  }
}

function resolveLighting(config: LightingConfig | undefined): ResolvedLighting {
  const defaults: LightingDefaults = LIGHTING_DEFAULTS;
  const ambientConfig = config?.ambient === false ? undefined : config?.ambient;
  const sunConfig = config?.sun === false ? undefined : config?.sun;
  const shadowsConfig = config?.shadows === false ? undefined : config?.shadows;
  const effects = config?.effects;
  return {
    ambient: config?.ambient === false ? null : { ...defaults.ambient, ...ambientConfig },
    sun: config?.sun === false ? null : { ...defaults.sun, ...sunConfig },
    shadows:
      config?.shadows === false
        ? null
        : {
            ...defaults.shadows,
            ...shadowsConfig,
            follow: resolveFollow(shadowsConfig?.follow)
          },
    effects: {
      imageBased: mergeEffect(defaults.effects.imageBased, effects?.imageBased),
      godRays: mergeEffect(defaults.effects.godRays, effects?.godRays),
      volumetric: mergeEffect(defaults.effects.volumetric, effects?.volumetric),
      ambientOcclusion: mergeEffect(defaults.effects.ambientOcclusion, effects?.ambientOcclusion),
      bloom: mergeEffect(defaults.effects.bloom, effects?.bloom),
      glow: mergeEffect(defaults.effects.glow, effects?.glow),
      toneMapping: effects?.toneMapping ?? defaults.effects.toneMapping,
      exposure: effects?.exposure ?? defaults.effects.exposure,
      contrast: effects?.contrast ?? defaults.effects.contrast
    }
  };
}

function resolveFollow(
  follow: boolean | ShadowFollowConfig | undefined
): Required<ShadowFollowConfig> | null {
  if (follow === false) {
    return null;
  }
  const defaults = LIGHTING_DEFAULTS.shadows.follow;
  return follow === true || follow === undefined ? { ...defaults } : { ...defaults, ...follow };
}

function mergeEffect<T extends { enabled: boolean }>(
  defaults: T,
  config: boolean | Partial<T> | undefined
): T {
  if (config === undefined) {
    return { ...defaults };
  }
  if (typeof config === 'boolean') {
    return { ...defaults, enabled: config };
  }
  return { ...defaults, ...config };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function vector(value: BABYLON.Vector3): BABYLON.Vector3 {
  return value as unknown as BABYLON.Vector3;
}

function color(value: BABYLON.Color3): BABYLON.Color3 {
  return value;
}
