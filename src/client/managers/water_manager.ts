// ============================================================================
// WATER MANAGER — sigma-water lake port (PLAN.md phase C)
// Public entry point patterned after OverlayManager: initialize once per scene,
// apply/clear per environment, update via onBeforeRenderObservable.
// Ported from sigma-water SigmaWater.ts at locked commit 833ee57; boat, wake
// emission, intersection foam, underwater detection, terrain, forest,
// mountains, sky, and audio belong to later phases (C3-C6, D, G).
// ============================================================================

import {
  Color3,
  Color4,
  Constants,
  DepthRenderer,
  DirectionalLight,
  EXRCubeTexture,
  FreeCamera,
  HemisphericLight,
  Matrix,
  Plane,
  RenderTargetTexture,
  Scene,
  ShaderLanguage,
  ShadowGenerator,
  SSAO2RenderingPipeline,
  Texture,
  Vector3,
  type AbstractEngine,
  type AbstractMesh,
  type BaseTexture,
  type Camera,
  type Mesh,
  type Observer,
  type RawTexture,
  type ShaderMaterial,
  type TargetCamera
} from '@babylonjs/core';

import { WATER_CONFIG, WATER_ASSET_BASE_URL } from '../config/water';
import { devLog } from '../utils/dev_log';

import { createLakeForest } from './water/lake_forest';
import { createLakeMountains } from './water/lake_mountains';
import {
  buildLakeSurfaceAtlasData,
  createLakeSurfaceAtlas,
  sampleLakeDisplacement
} from './water/lake_surface_atlas';
import { createTerrainSampler, createLakeTerrain } from './water/lake_terrain';
import { LakeWake } from './water/lake_wake';
import { createLakeWaterMesh, sampleLakeWaterMeshHeight } from './water/lake_water_mesh';
import { level } from './water/lake_world';
import { SHADER_DEFINITIONS } from './water/shader_definitions';
import {
  filterParameterStateForShader,
  isParameterSupportedForShader
} from './water/shader_parameter_filter';
import { ShaderRegistry } from './water/shader_registry';
import { DEFAULT_VOLUMETRIC_FOG, VolumetricFog } from './water/volumetric_fog';

const DEFAULT_BOAT_X = 11.2;
const DEFAULT_BOAT_Z = 168.2;
const LAKE_LEVEL = level(DEFAULT_BOAT_Z);
const DEFAULT_AMBIENT_LIGHT = 0.45;
const DEFAULT_DIRECTIONAL_LIGHT = 4.4;
const LAKE_ENVIRONMENT_MAP_URL = `${WATER_ASSET_BASE_URL}images/citrus_orchard_road_puresky_1k.exr`;
const LAKE_TERRAIN_URL = `${WATER_ASSET_BASE_URL}lake-terrain/dry_river_pebbles_diff.webp`;
const LAKE_BED_URL = `${WATER_ASSET_BASE_URL}lake-terrain/gravelly_sand_diff.webp`;
const LAKE_MOUNTAIN_URL = `${WATER_ASSET_BASE_URL}lake-terrain/rock_boulder_dry_diff.webp`;
const LAKE_FOREST_URL = `${WATER_ASSET_BASE_URL}lake-terrain/forest.webp`;

function collectNumericParameters(): Record<string, number> {
  const out: Record<string, number> = {};
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') {
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      if (value && typeof value === 'object' && 'value' in value) {
        const candidate = (value as { value: unknown }).value;
        if (typeof candidate === 'number') {
          out[key] = candidate;
        }
      } else if (value && typeof value === 'object') {
        walk(value);
      }
    }
  };
  walk(WATER_CONFIG);
  return out;
}

export class WaterManager {
  private static scene: Scene | null = null;
  private static camera: Camera | null = null;
  private static updateObserver: Observer<Scene> | null = null;
  private static resizeObserver: Observer<AbstractEngine> | null = null;

  private static oceanMesh: Mesh | null = null;
  private static terrainMesh: Mesh | null = null;
  private static mountainsMesh: Mesh | null = null;
  private static forestDispose: (() => void) | null = null;
  private static environmentMapTexture: BaseTexture | null = null;
  private static lakeReflectionTarget: RenderTargetTexture | null = null;
  private static lakeRefractionTarget: RenderTargetTexture | null = null;
  private static lakeReflectionDepthRenderer: DepthRenderer | null = null;
  private static lakeRefractionDepthRenderer: DepthRenderer | null = null;
  private static lakeSurfaceAtlas: RawTexture | null = null;
  private static lakeSurfaceAtlasData: Uint8Array | null = null;
  private static shadowGenerator: ShadowGenerator | null = null;
  private static ambientLight: HemisphericLight | null = null;
  private static directionalLight: DirectionalLight | null = null;
  private static readonly shadowBoundMaterials = new WeakSet<ShaderMaterial>();
  private static shadowFollowObserver: Observer<Scene> | null = null;
  private static skyboxMesh: Mesh | null = null;
  private static shaderRegistry: ShaderRegistry | null = null;
  private static reflectionCamera: FreeCamera | null = null;
  private static parameterState: Record<string, number> = {};
  private static lastFrameTimeMs = 0;
  private static elapsedTime = 0;
  private static underwaterFactor = 0;
  private static lakeWake: LakeWake | null = null;
  private static ssaoPipeline: SSAO2RenderingPipeline | null = null;
  private static volumetricFog: VolumetricFog | null = null;
  private static applied = false;

  private static readonly previousSceneState: {
    clearColor: Color4 | null;
    fogMode: number | null;
    fogColor: Color3 | null;
    fogDensity: number | null;
    environmentIntensity: number | null;
    environmentTexture: BaseTexture | null;
  } = {
    clearColor: null,
    fogMode: null,
    fogColor: null,
    fogDensity: null,
    environmentIntensity: null,
    environmentTexture: null
  };

  public static initialize(scene: BABYLON.Scene, camera?: BABYLON.Camera): void {
    this.scene = scene as unknown as Scene;
    this.camera = (camera ?? scene.activeCamera ?? null) as unknown as Camera | null;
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

  public static isApplied(): boolean {
    return this.applied;
  }

  public static getOceanMesh(): Mesh | null {
    return this.oceanMesh;
  }

  /** Registers a mesh as a shadow caster on the lake shadow map (vehicles, D-phase). */
  public static addShadowCaster(mesh: AbstractMesh): void {
    this.shadowGenerator?.addShadowCaster(mesh);
  }

  public static getWaterSurfaceHeight(x: number, z: number): number {
    return this.sampleLakeWaterHeight(x, z);
  }

  public static sampleWaterSurface(x: number, z: number): { height: number; normal: Vector3 } {
    const sampleDistance = 0.6;
    const heightAt = (px: number, pz: number) => this.sampleLakeWaterHeight(px, pz);
    const height = heightAt(x, z);
    const left = heightAt(x - sampleDistance, z);
    const right = heightAt(x + sampleDistance, z);
    const down = heightAt(x, z - sampleDistance);
    const up = heightAt(x, z + sampleDistance);
    const normal = new Vector3(
      -(right - left) / (sampleDistance * 2),
      1,
      -(up - down) / (sampleDistance * 2)
    ).normalize();
    return { height, normal };
  }

  private static sampleLakeWaterHeight(x: number, z: number): number {
    const data = this.lakeSurfaceAtlasData;
    if (!data) {
      throw new Error('Lake surface atlas is not initialized');
    }
    const displacement = (px: number, pz: number) =>
      sampleLakeDisplacement(
        data,
        px,
        pz,
        this.elapsedTime,
        this.parameterState.waveAmplitude ?? 1.2
      ) +
      0.61 * (this.lakeWake?.sample(px, pz)[0] ?? 0);
    return sampleLakeWaterMeshHeight(x, z, displacement) ?? level(z) + displacement(x, z);
  }

  /**
   * Wave-displaced surface height where the lake mesh actually exists at (x, z);
   * null outside the mesh. Used by boat/wake phases (C3, D) for hull queries.
   */
  public static sampleVisibleLakeWaterHeight(x: number, z: number): number | null {
    const data = this.lakeSurfaceAtlasData;
    if (!data) {
      throw new Error('Lake surface atlas is not initialized');
    }
    return sampleLakeWaterMeshHeight(
      x,
      z,
      (px, pz) =>
        sampleLakeDisplacement(
          data,
          px,
          pz,
          this.elapsedTime,
          this.parameterState.waveAmplitude ?? 1.2
        ) +
        0.61 * (this.lakeWake?.sample(px, pz)[0] ?? 0)
    );
  }

  /**
   * Applies the lake water environment: lights, shadow, water mesh, shader
   * registry, render targets, surface atlas, and wake field. Idempotent —
   * clears any previous application first. Called once per environment that
   * declares the lake (H1 wires the environment entry).
   */
  public static applyLakeEnvironment(): void {
    if (!this.scene) {
      return;
    }
    if (this.applied) {
      this.clearLakeEnvironment();
    }

    const scene = this.scene;
    this.previousSceneState.clearColor = scene.clearColor.clone();
    this.previousSceneState.fogMode = scene.fogMode;
    this.previousSceneState.fogColor = scene.fogColor.clone();
    this.previousSceneState.fogDensity = scene.fogDensity;
    this.previousSceneState.environmentIntensity = scene.environmentIntensity;
    this.previousSceneState.environmentTexture = scene.environmentTexture;

    scene.clearColor = new Color4(0.7686, 0.8549, 0.9176, 1.0);
    scene.fogMode = Scene.FOGMODE_NONE;
    scene.fogColor = new Color3(0.6706, 0.749, 0.8549);
    scene.fogDensity = 0.00388;

    this.parameterState = collectNumericParameters();
    this.setupLighting();
    this.applyEnvironmentMap();
    this.createLakeWorld();
    this.createOceanMesh();
    this.lastFrameTimeMs = performance.now();
    this.elapsedTime = 0;
    this.applied = true;
  }

  /**
   * Removes every lake-owned resource. Safe to call when nothing is applied.
   */
  public static clearLakeEnvironment(): void {
    if (!this.scene) {
      return;
    }
    const scene = this.scene;

    this.ssaoPipeline?.dispose(true);
    this.ssaoPipeline = null;
    this.volumetricFog?.dispose();
    this.volumetricFog = null;
    this.lakeWake?.dispose();
    this.lakeWake = null;
    this.lakeReflectionDepthRenderer?.dispose();
    this.lakeReflectionDepthRenderer = null;
    this.lakeRefractionDepthRenderer?.dispose();
    this.lakeRefractionDepthRenderer = null;
    this.lakeReflectionTarget?.dispose();
    this.lakeReflectionTarget = null;
    this.lakeRefractionTarget?.dispose();
    this.lakeRefractionTarget = null;
    this.lakeSurfaceAtlas?.dispose();
    this.lakeSurfaceAtlas = null;
    this.lakeSurfaceAtlasData = null;
    this.reflectionCamera?.dispose();
    this.reflectionCamera = null;
    this.skyboxMesh?.dispose();
    this.skyboxMesh = null;
    this.forestDispose?.();
    this.forestDispose = null;
    for (const mesh of [this.mountainsMesh, this.terrainMesh]) {
      if (!mesh) {
        continue;
      }
      const material = mesh.material;
      mesh.dispose();
      material?.dispose(false, true);
    }
    this.mountainsMesh = null;
    this.terrainMesh = null;
    this.environmentMapTexture?.dispose();
    this.environmentMapTexture = null;
    this.oceanMesh?.dispose();
    this.oceanMesh = null;
    this.shaderRegistry?.dispose();
    this.shaderRegistry = null;
    this.shadowGenerator?.dispose();
    this.shadowGenerator = null;

    if (this.shadowFollowObserver) {
      scene.onBeforeRenderObservable.remove(this.shadowFollowObserver);
      this.shadowFollowObserver = null;
    }
    if (this.resizeObserver) {
      scene.getEngine().onResizeObservable.remove(this.resizeObserver);
      this.resizeObserver = null;
    }

    this.directionalLight?.dispose();
    this.directionalLight = null;
    this.ambientLight?.dispose();
    this.ambientLight = null;

    const prev = this.previousSceneState;
    if (prev.clearColor) scene.clearColor = prev.clearColor;
    if (prev.fogMode !== null) scene.fogMode = prev.fogMode;
    if (prev.fogColor) scene.fogColor = prev.fogColor;
    if (prev.fogDensity !== null) scene.fogDensity = prev.fogDensity;
    if (prev.environmentIntensity !== null) scene.environmentIntensity = prev.environmentIntensity;
    scene.environmentTexture = prev.environmentTexture;
    prev.environmentTexture = null;
    prev.clearColor = null;
    prev.fogMode = null;
    prev.fogColor = null;
    prev.fogDensity = null;
    prev.environmentIntensity = null;

    this.parameterState = {};
    this.applied = false;
  }

  public static dispose(): void {
    this.clearLakeEnvironment();
    if (this.scene && this.updateObserver) {
      this.scene.onBeforeRenderObservable.remove(this.updateObserver);
    }
    this.updateObserver = null;
    this.scene = null;
    this.camera = null;
  }

  private static setupLighting(): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }

    const light = new DirectionalLight(
      'lakeSunLight',
      new Vector3(-0.035, -0.41, 0.94).normalize(),
      scene
    );
    light.diffuse = new Color3(1, 0.9373, 0.8039);
    light.intensity = this.parameterState.directionalLightIntensity ?? DEFAULT_DIRECTIONAL_LIGHT;
    // The 4.4-intensity sun is authored for diffuse/custom-shaded lake geometry
    // (terrain/mountains specularColor=Black, forest/water are custom shaders).
    // PBR characters with metallic≈1 (e.g. the Red astronaut export) turn that
    // into a blown-out mirror; damping specular leaves them lit but not hot.
    light.specular = new Color3(0.3, 0.3, 0.3);
    this.directionalLight = light;
    light.range = 5000;

    const hemisphere = new HemisphericLight('lakeSkyFill', Vector3.Up(), scene);
    hemisphere.diffuse = new Color3(0.7608, 0.8392, 0.9294);
    hemisphere.groundColor = new Color3(0.7216, 0.651, 0.5373);
    hemisphere.intensity = this.parameterState.ambientLightIntensity ?? DEFAULT_AMBIENT_LIGHT;
    hemisphere.specular = new Color3(0.3, 0.3, 0.3);
    this.ambientLight = hemisphere;

    light.shadowFrustumSize = 152;
    light.shadowMinZ = 8;
    light.shadowMaxZ = 310;
    this.shadowGenerator = new ShadowGenerator(2048, light);
    this.shadowGenerator.usePercentageCloserFiltering = true;
    this.shadowGenerator.filteringQuality = ShadowGenerator.QUALITY_HIGH;
    this.shadowGenerator.bias = 0.00016;
    this.shadowGenerator.normalBias = 0.095;
    this.shadowGenerator.setDarkness(0.12);
    let shadowZ = Infinity;
    this.shadowFollowObserver = scene.onBeforeRenderObservable.add(() => {
      const z = this.camera?.position.z;
      if (z === undefined || Math.abs(z - shadowZ) <= 40) {
        return;
      }
      shadowZ = Math.max(-160, Math.min(265, Math.round(z / 45) * 45 - 10));
      light.position.set(0, 2, shadowZ).subtractInPlace(light.direction.scale(160));
    });
  }

  /**
   * SigmaWater.setupEnvironment / applyEnvironmentMap: EXR puresky as IBL source,
   * environmentIntensity 1.2, and the default skybox. The EXR decodes async inside
   * Babylon; scene.environmentTexture is assigned immediately like the source.
   */
  private static applyEnvironmentMap(): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    try {
      const envTexture = new EXRCubeTexture(
        LAKE_ENVIRONMENT_MAP_URL,
        scene,
        512,
        false,
        true,
        false,
        true,
        undefined,
        undefined,
        false,
        true
      );
      scene.environmentTexture = envTexture;
      // Sigma-water uses 1.2, but its scene has no PBR character: environmentTexture
      // only feeds IBL on PBR materials here, which blew the character out relative
      // to the diffuse/custom-shaded lake world. Kept lower for starter parity.
      scene.environmentIntensity = 0.55;
      this.environmentMapTexture = envTexture;
      this.skyboxMesh = scene.createDefaultSkybox(envTexture, true, 5000, 0.3, false) ?? null;
      if (this.skyboxMesh) {
        this.markWaterPhysicsIgnored(this.skyboxMesh);
      }
    } catch (error) {
      devLog('[WaterManager] lake environment map failed', error);
    }
  }

  /**
   * SigmaWater.initialize world builders, in source order: terrain (also feeds the
   * forest ground sampler), mountains, then the instanced-look forest. The terrain
   * mesh keeps its 'lakeTerrain' name so assets.ts physicsObjects can bind the
   * named static MESH collider (PLAN.md §13).
   */
  private static createLakeWorld(): void {
    const scene = this.scene;
    if (!scene || !this.shadowGenerator) {
      return;
    }
    this.terrainMesh = createLakeTerrain(scene, LAKE_TERRAIN_URL, LAKE_BED_URL);
    this.mountainsMesh = createLakeMountains(scene, LAKE_MOUNTAIN_URL);
    const forest = createLakeForest(
      scene,
      createTerrainSampler(this.terrainMesh),
      LAKE_FOREST_URL,
      this.shadowGenerator
    );
    this.forestDispose = forest.dispose;
  }

  private static createOceanMesh(): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }

    this.oceanMesh = createLakeWaterMesh(scene);
    this.markWaterPhysicsIgnored(this.oceanMesh);

    this.shaderRegistry = new ShaderRegistry(scene, {
      shaderLanguage: ShaderLanguage.GLSL,
      preferFallbackShader: true
    });
    this.shaderRegistry.registerBatch(SHADER_DEFINITIONS);

    this.createLakeRenderTargets();
    const camera = this.camera;
    const depthMap = this.lakeRefractionDepthRenderer?.getDepthMap() ?? null;
    if (camera && depthMap) {
      this.volumetricFog = new VolumetricFog(
        camera as unknown as FreeCamera,
        depthMap,
        LAKE_LEVEL + 2
      );
    }
    this.lakeSurfaceAtlasData = buildLakeSurfaceAtlasData();
    this.lakeSurfaceAtlas = createLakeSurfaceAtlas(scene, this.lakeSurfaceAtlasData);
    this.lakeWake = new LakeWake(scene);

    this.applyShader();
    this.bindLakeRenderResources();

    scene.onAfterRenderObservable.addOnce(() => {
      this.verifyRenderStateAndRecover();
    });
  }

  /**
   * Section 7 physics exclusion: no body, no aggregate, no picking.
   */
  private static markWaterPhysicsIgnored(mesh: AbstractMesh): void {
    mesh.checkCollisions = false;
    mesh.isPickable = false;
    mesh.metadata = {
      ...(mesh.metadata ?? {}),
      physicsIgnore: true
    };
    for (const child of mesh.getChildMeshes()) {
      child.checkCollisions = false;
      child.isPickable = false;
      child.metadata = { ...(child.metadata ?? {}), physicsIgnore: true };
    }
  }

  private static createLakeRenderTargets(): void {
    const scene = this.scene;
    const engine = scene?.getEngine();
    if (!scene || !engine) {
      throw new Error('Scene and engine must be initialized before lake render targets');
    }

    const width = Math.max(1, engine.getRenderWidth());
    const height = Math.max(1, engine.getRenderHeight());
    const withoutWater = (mesh: AbstractMesh): boolean => mesh !== this.oceanMesh;

    this.lakeRefractionTarget = new RenderTargetTexture(
      'lakeRefractionColor',
      { width, height },
      scene,
      false,
      true,
      Constants.TEXTURETYPE_UNSIGNED_BYTE,
      false,
      Texture.BILINEAR_SAMPLINGMODE,
      true
    );
    this.lakeRefractionTarget.renderListPredicate = withoutWater;
    if (this.camera) {
      this.lakeRefractionTarget.activeCamera = this.camera;
    }

    this.lakeReflectionTarget = new RenderTargetTexture(
      'lakeReflectionColor',
      { width: 768, height: 512 },
      scene,
      true,
      true,
      Constants.TEXTURETYPE_UNSIGNED_BYTE,
      false,
      Texture.TRILINEAR_SAMPLINGMODE,
      true
    );
    this.lakeReflectionTarget.renderListPredicate = withoutWater;

    this.reflectionCamera = new FreeCamera('lakeReflectionCamera', new Vector3(0, -50, 0), scene);
    if (this.camera) {
      this.reflectionCamera.minZ = this.camera.minZ;
      this.reflectionCamera.maxZ = this.camera.maxZ;
    }
    this.lakeReflectionTarget.activeCamera = this.reflectionCamera;

    this.lakeRefractionDepthRenderer = new DepthRenderer(
      scene,
      Constants.TEXTURETYPE_FLOAT,
      this.camera,
      true,
      Texture.NEAREST_SAMPLINGMODE,
      false,
      'lakeRefractionDepth'
    );
    this.lakeRefractionDepthRenderer.getDepthMap().renderListPredicate = withoutWater;

    this.lakeReflectionDepthRenderer = new DepthRenderer(
      scene,
      Constants.TEXTURETYPE_FLOAT,
      this.reflectionCamera,
      true,
      Texture.NEAREST_SAMPLINGMODE,
      false,
      'lakeReflectionDepth'
    );
    this.lakeReflectionDepthRenderer.getDepthMap().renderListPredicate = withoutWater;

    const reflectedClipPlane = new Plane(0, 1, 0, -LAKE_LEVEL + 0.12);
    const applyReflectionClip = (target: RenderTargetTexture): void => {
      let previousClipPlane: Plane | null = null;
      target.onBeforeRenderObservable.add(() => {
        previousClipPlane = scene.clipPlane;
        scene.clipPlane = reflectedClipPlane;
      });
      target.onAfterRenderObservable.add(() => {
        scene.clipPlane = previousClipPlane;
      });
    };
    applyReflectionClip(this.lakeReflectionTarget);
    applyReflectionClip(this.lakeReflectionDepthRenderer.getDepthMap());

    scene.customRenderTargets.push(
      this.lakeRefractionDepthRenderer.getDepthMap(),
      this.lakeRefractionTarget,
      this.lakeReflectionDepthRenderer.getDepthMap(),
      this.lakeReflectionTarget
    );

    this.resizeObserver = engine.onResizeObservable.add(() => {
      this.resizeLakeRenderTargets();
    });
  }

  private static resizeLakeRenderTargets(): void {
    const engine = this.scene?.getEngine();
    if (!engine) {
      return;
    }
    const size = {
      width: Math.max(1, engine.getRenderWidth()),
      height: Math.max(1, engine.getRenderHeight())
    };
    this.lakeRefractionTarget?.resize(size);
    this.lakeRefractionDepthRenderer?.getDepthMap().resize(size);
    this.lakeReflectionTarget?.resize({ width: 768, height: 512 });
    this.lakeReflectionDepthRenderer?.getDepthMap().resize({ width: 768, height: 512 });
  }

  private static bindLakeRenderResources(): void {
    if (
      !this.shaderRegistry ||
      !this.lakeSurfaceAtlas ||
      !this.lakeRefractionTarget ||
      !this.lakeReflectionTarget ||
      !this.lakeRefractionDepthRenderer ||
      !this.lakeReflectionDepthRenderer
    ) {
      return;
    }

    const refractionDepth = this.lakeRefractionDepthRenderer.getDepthMap();
    const reflectionDepth = this.lakeReflectionDepthRenderer.getDepthMap();
    const material = this.shaderRegistry.getManager().getContext('lake')?.getMaterial();
    if (material && !this.shadowBoundMaterials.has(material)) {
      material.onBindObservable.add(() => {
        const shadowMap = this.shadowGenerator?.getShadowMapForRendering();
        const effect = material.getEffect();
        if (!shadowMap || !effect || !this.shadowGenerator) {
          return;
        }
        effect.setMatrix('sunShadowMatrix', this.shadowGenerator.getTransformMatrix());
        effect.setDepthStencilTexture('sunShadowMap', shadowMap);
      });
      this.shadowBoundMaterials.add(material);
    }
    this.shaderRegistry.setUniforms({
      surfaceAtlas: this.lakeSurfaceAtlas,
      wakeMap: this.lakeWake?.getTexture() ?? undefined,
      refractionTexture: this.lakeRefractionTarget,
      refractionDepth,
      reflectionTexture: this.lakeReflectionTarget,
      reflectionDepth,
      clipPlanes: [this.camera?.minZ ?? 0.1, this.camera?.maxZ ?? 1400],
      terrainScale: 1,
      absorptionCoefficients: [0.298, 0.058, 0.044],
      beamLoss: 0.22,
      diffuseLoss: 0.03,
      refractiveIndex: 1.333,
      sunDirection: [0.035, 0.41, -0.94]
    });
  }

  private static applyShader(): void {
    if (!this.oceanMesh || !this.shaderRegistry) {
      return;
    }
    this.shaderRegistry.switchTo('lake', this.oceanMesh);
    this.shaderRegistry.setUniforms(
      filterParameterStateForShader(this.parameterState, 'lake', 'glsl')
    );
    this.shaderRegistry.setUniform('time', this.elapsedTime);
    this.bindLakeRenderResources();
    if (!this.oceanMesh.material) {
      throw new Error('Shader application completed without material assignment (lake)');
    }
  }

  private static updateLakeCameraState(): void {
    const camera = this.camera as TargetCamera | null;
    const target = camera?.getTarget?.();
    if (!camera || !target || !this.reflectionCamera || !this.shaderRegistry) {
      return;
    }

    this.reflectionCamera.position.set(
      camera.position.x,
      2 * LAKE_LEVEL - camera.position.y,
      camera.position.z
    );
    this.reflectionCamera.upVector.set(camera.upVector.x, -camera.upVector.y, camera.upVector.z);
    this.reflectionCamera.minZ = camera.minZ;
    this.reflectionCamera.maxZ = camera.maxZ;
    this.reflectionCamera.fov = camera.fov;
    this.reflectionCamera.setTarget(new Vector3(target.x, 2 * LAKE_LEVEL - target.y, target.z));
    this.reflectionCamera.unfreezeProjectionMatrix();
    const reflectedProjectionValues = Array.from(this.reflectionCamera.getProjectionMatrix().m);
    reflectedProjectionValues[0]! *= 0.805;
    reflectedProjectionValues[5]! *= 0.72;
    this.reflectionCamera.freezeProjectionMatrix(Matrix.FromArray(reflectedProjectionValues));

    const mirrorMatrix = this.reflectionCamera.getTransformationMatrix().clone();
    const mirrorInverse = mirrorMatrix.clone();
    mirrorInverse.invert();
    this.shaderRegistry.setUniform('reflectionMatrix', mirrorMatrix);
    this.shaderRegistry.setUniform('mirrorInverse', mirrorInverse);
    this.shaderRegistry.setUniform('viewMatrix', camera.getViewMatrix());
    this.shaderRegistry.setUniform('projectionMatrix', camera.getProjectionMatrix());
    this.shaderRegistry.setUniform('clipPlanes', [camera.minZ, camera.maxZ]);
    this.shaderRegistry.setUniform('submerged', this.underwaterFactor > 0.5);
  }

  private static verifyRenderStateAndRecover(): void {
    if (!this.oceanMesh || !this.shaderRegistry) {
      return;
    }
    const activeId = this.shaderRegistry.getActiveId();
    const hasMaterial = !!this.oceanMesh.material;
    if (!activeId || !hasMaterial) {
      devLog(
        `[WaterManager] Render health check failed, recovering with shader: ${activeId ?? 'lake'}`
      );
      this.applyShader();
      return;
    }
    devLog(`[WaterManager] Render health check passed (shader=${activeId})`);
  }

  private static update(): void {
    if (!this.applied || !this.shaderRegistry || !this.scene) {
      return;
    }

    const now = performance.now();
    const deltaTime = Math.max(0, (now - this.lastFrameTimeMs) / 1000);
    this.lastFrameTimeMs = now;
    this.elapsedTime += deltaTime;
    this.volumetricFog?.setTime(this.elapsedTime);

    this.shaderRegistry.update(deltaTime);
    this.shaderRegistry.setUniform('time', this.elapsedTime);
    const sunIntensity =
      (this.directionalLight?.intensity ?? DEFAULT_DIRECTIONAL_LIGHT) / DEFAULT_DIRECTIONAL_LIGHT;
    this.shaderRegistry.setUniform('sunColor', [
      sunIntensity,
      0.94 * sunIntensity,
      0.8 * sunIntensity
    ]);
    this.updateLakeCameraState();

    if (this.camera) {
      const p = this.camera.position;
      this.shaderRegistry.setUniform('cameraPosition', [p.x, p.y, p.z]);
    }
  }

  /**
   * Parameter application ported from SigmaWater.updateParameter. Boat, wake,
   * ripple-flux, foam-field, and adaptive-retier branches are owned by later
   * phases (C2/C3/D) and intentionally absent; every other branch is preserved.
   */
  public static setParameter(key: string, value: number): void {
    if (!this.applied) {
      this.parameterState[key] = value;
      return;
    }

    if (key === 'ambientLightIntensity' || key === 'directionalLightIntensity') {
      if (!Number.isFinite(value) || value < 0) {
        throw new Error('Light intensity must be a non-negative number');
      }
      const light = key === 'ambientLightIntensity' ? this.ambientLight : this.directionalLight;
      if (!light) {
        throw new Error('Lighting is not initialized');
      }
      light.intensity = value;
      this.parameterState[key] = value;
      return;
    }

    if (key.startsWith('volumetricFog')) {
      if (!Number.isFinite(value)) {
        throw new Error('Fog settings must be finite numbers');
      }
      this.parameterState[key] = value;
      const enabled =
        (this.parameterState.volumetricFogEnabled ?? Number(DEFAULT_VOLUMETRIC_FOG.enabled)) >= 0.5;
      if (this.scene) {
        this.scene.fogMode = enabled ? Scene.FOGMODE_NONE : Scene.FOGMODE_EXP2;
      }
      const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
      this.volumetricFog?.update({
        enabled,
        density: clamp(
          this.parameterState.volumetricFogDensity ?? DEFAULT_VOLUMETRIC_FOG.density,
          0,
          0.1
        ),
        noiseSeed: clamp(
          this.parameterState.volumetricFogNoiseSeed ?? DEFAULT_VOLUMETRIC_FOG.noiseSeed,
          0,
          9999
        ),
        noiseIntensity: clamp(
          this.parameterState.volumetricFogNoiseIntensity ?? DEFAULT_VOLUMETRIC_FOG.noiseIntensity,
          0,
          1
        ),
        color: new Color3(
          clamp(this.parameterState.volumetricFogColorR ?? DEFAULT_VOLUMETRIC_FOG.color[0], 0, 1),
          clamp(this.parameterState.volumetricFogColorG ?? DEFAULT_VOLUMETRIC_FOG.color[1], 0, 1),
          clamp(this.parameterState.volumetricFogColorB ?? DEFAULT_VOLUMETRIC_FOG.color[2], 0, 1)
        )
      });
      return;
    }

    this.parameterState[key] = value;

    if (key === 'ssaoEnabled') {
      if (value >= 0.5 && !this.ssaoPipeline) {
        const scene = this.scene;
        const camera = this.camera;
        if (!scene || !camera) {
          this.parameterState.ssaoEnabled = 0;
          throw new Error('Ambient occlusion requires an initialized scene');
        }
        const geometry = scene.enableGeometryBufferRenderer();
        if (!geometry?.isSupported) {
          scene.disableGeometryBufferRenderer();
          this.parameterState.ssaoEnabled = 0;
          throw new Error('Screen-space ambient occlusion is not supported by this renderer');
        }
        try {
          this.ssaoPipeline = new SSAO2RenderingPipeline(
            'lakeSSAO',
            scene,
            { ssaoRatio: 0.5, blurRatio: 1 },
            [camera],
            true
          );
          this.ssaoPipeline.totalStrength = Math.max(
            0,
            Math.min(2, this.parameterState.ssaoAmount ?? 0.8)
          );
        } catch (error) {
          scene.disableGeometryBufferRenderer();
          this.parameterState.ssaoEnabled = 0;
          throw error;
        }
      } else if (value < 0.5 && this.ssaoPipeline) {
        this.ssaoPipeline.dispose(true);
        this.ssaoPipeline = null;
      }
      return;
    }

    if (key === 'ssaoAmount') {
      if (this.ssaoPipeline) {
        this.ssaoPipeline.totalStrength = Math.max(0, Math.min(2, value));
      }
      return;
    }

    if (
      key === 'rippleRadius' ||
      key === 'rippleStrength' ||
      key === 'boatWakeStrength' ||
      key === 'boatWakeRadius'
    ) {
      return;
    }

    if (key === 'rippleDamping' || key === 'ripplePropagation') {
      return;
    }

    if (
      !isParameterSupportedForShader(key, 'lake', 'glsl') ||
      !this.shaderRegistry ||
      !this.oceanMesh
    ) {
      return;
    }

    this.shaderRegistry.setUniform(key, value);
  }

  public static getParameter(key: string): number | undefined {
    return this.parameterState[key];
  }

  public static getElapsedTime(): number {
    return this.elapsedTime;
  }

  public static getLakeLevel(): number {
    return LAKE_LEVEL;
  }

  public static getDefaultBoatPosition(): { x: number; z: number } {
    return { x: DEFAULT_BOAT_X, z: DEFAULT_BOAT_Z };
  }

  public static getAssetBaseUrl(): string {
    return WATER_ASSET_BASE_URL;
  }
}
