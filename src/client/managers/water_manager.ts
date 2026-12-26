// ============================================================================
// WATER MANAGER
// Opt-in water section applies only when an environment declares it.
// them. Absent sections do no work. TerrainManager owns terrain, SkyManager
// owns sky/atmosphere, and LightingManager owns lights/effects; water
// consumes their seams (heightAt, sun direction/intensity, shadow map,
// volumetric depth attach). Scatter and underwater live in their own
// managers.
// ============================================================================

import {
  Constants,
  DepthRenderer,
  FreeCamera,
  Matrix,
  Plane,
  RenderTargetTexture,
  ShaderLanguage,
  Texture,
  Vector3
} from '@babylonjs/core';

import { LIGHTING_DEFAULTS, WATER_DEFAULTS } from '../config/assets';
import { WATER_CONFIG, WATER_ASSET_BASE_URL } from '../config/water';
import { devLog } from '../utils/dev_log';

import { LightingManager } from './lighting_manager';
import { PhysicsManager } from './physics_manager';
import { DROP, level, LIP, TOE } from './terrain/lake_world';
import { TerrainManager } from './terrain_manager';
import { createFloodfillLakes, type FloodfillLake } from './water/floodfill_lakes';
import {
  buildLakeSurfaceAtlasData,
  createLakeSurfaceAtlas,
  sampleLakeDisplacement
} from './water/lake_surface_atlas';
import { LakeWake } from './water/lake_wake';
import {
  createLakeWaterMesh,
  createLakeWaterProfile,
  sampleLakeWaterMeshHeight,
  type LakeWaterProfile
} from './water/lake_water_mesh';
import { SHADER_DEFINITIONS } from './water/shader_definitions';
import {
  filterParameterStateForShader,
  isParameterSupportedForShader
} from './water/shader_parameter_filter';
import { ShaderRegistry } from './water/shader_registry';

import type { EnvironmentApplyContext } from './environment_manager';
import type {
  AbstractEngine,
  AbstractMesh,
  Camera,
  Mesh,
  Observer,
  RawTexture,
  Scene,
  ShaderMaterial,
  TargetCamera
} from '../types/babylon_types';
import type { Environment } from '../types/environment';

const DEFAULT_BOAT_X = 11.2;
const DEFAULT_BOAT_Z = 168.2;

// Read after TerrainManager reseeds the shared lake profile, never captured
// at module load.
function lakeLevel(): number {
  return level(DEFAULT_BOAT_Z);
}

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

/** Driving hull state fed to the LakeWake field each frame (D3). */
export interface BoatWakePose {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  throttle: number;
  kayak: boolean;
}

export class WaterManager {
  public static readonly managerName = 'water';
  private static scene: Scene | null = null;
  private static camera: Camera | null = null;
  private static updateObserver: Observer<Scene> | null = null;
  private static resizeObserver: Observer<AbstractEngine> | null = null;

  private static oceanMesh: Mesh | null = null;
  private static waterMeshes: Mesh[] = [];
  private static floodfillLakes: FloodfillLake[] = [];
  private static floodfillLevel: number | null = null;
  private static lakeReflectionTarget: BABYLON.RenderTargetTexture | null = null;
  private static lakeRefractionTarget: BABYLON.RenderTargetTexture | null = null;
  private static lakeReflectionDepthRenderer: BABYLON.DepthRenderer | null = null;
  private static lakeRefractionDepthRenderer: BABYLON.DepthRenderer | null = null;
  private static lakeSurfaceAtlas: RawTexture | null = null;
  private static lakeWaterProfile: LakeWaterProfile | null = null;
  private static lakeSurfaceAtlasData: Uint8Array | null = null;
  private static readonly shadowBoundMaterials = new WeakSet<ShaderMaterial>();
  private static shaderRegistry: ShaderRegistry | null = null;
  private static reflectionCamera: BABYLON.FreeCamera | null = null;
  private static parameterState: Record<string, number> = {};
  private static lastFrameTimeMs = 0;
  private static elapsedTime = 0;
  private static underwaterFactor = 0;
  private static lakeWake: LakeWake | null = null;
  private static applied = false;
  private static waterApplied = false;

  public static initialize(scene: BABYLON.Scene, camera?: BABYLON.Camera): void {
    this.scene = scene;
    this.camera = camera ?? scene.activeCamera ?? null;
    if (this.updateObserver) {
      return;
    }
    this.updateObserver = this.scene.onBeforeRenderObservable.add(() => {
      this.update();
    });
  }

  public static setCamera(camera: BABYLON.Camera | null): void {
    this.camera = camera ?? null;
  }

  public static isApplied(): boolean {
    return this.applied;
  }

  public static isWaterApplied(): boolean {
    return this.waterApplied;
  }

  public static getOceanMesh(): Mesh | null {
    return this.oceanMesh;
  }

  public static getWaterSurfaceHeight(x: number, z: number): number {
    return this.sampleLakeWaterHeight(x, z);
  }

  public static sampleWaterSurface(
    x: number,
    z: number
  ): { height: number; normal: BABYLON.Vector3 } {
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
    if (this.floodfillLevel !== null) {
      return this.floodfillLevel + displacement(x, z);
    }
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
    if (this.floodfillLevel !== null) {
      const floodfillLevel = this.floodfillLevel;
      return this.floodfillLakes.some((lake) => lake.contains(x, z))
        ? floodfillLevel +
            sampleLakeDisplacement(
              data,
              x,
              z,
              this.elapsedTime,
              this.parameterState.waveAmplitude ?? 1.2
            )
        : null;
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
   * Calm surface height where the water mesh exists; null outside it.
   * Same footprint as sampleVisibleLakeWaterHeight without wave
   * displacement. Calm still follows the river and falls profile;
   * it is not the flat lake plane.
   */
  public static sampleCalmVisibleLakeWaterHeight(x: number, z: number): number | null {
    if (this.floodfillLevel !== null) {
      return this.floodfillLakes.some((lake) => lake.contains(x, z)) ? this.floodfillLevel : null;
    }
    return sampleLakeWaterMeshHeight(x, z, () => 0);
  }

  /**
   * Applies only the declared water section. TerrainManager and
   * ScatterManager
   * must apply first. Authored water meshes arrive through importedMeshes
   * in Phase 4. Idempotent: clears any previous application first.
   */
  public static apply(environment: Environment, context?: EnvironmentApplyContext): void {
    const importedMeshes = context?.importedMeshes ?? [];
    if (!this.scene) {
      return;
    }
    const sections = this.validateSections(environment, importedMeshes);
    if (this.applied) {
      this.clear();
    }
    if (!sections.water) {
      return;
    }

    this.parameterState = sections.water ? collectNumericParameters() : {};
    if (sections.water && sections.floodfill) {
      this.createFloodfillWater(sections.floodfill.name, sections.floodfill.level);
    } else if (sections.water) {
      this.createOceanMesh();
    } else {
      LightingManager.attachVolumetricDepth(null, lakeLevel());
    }
    this.lastFrameTimeMs = performance.now();
    this.elapsedTime = 0;
    this.waterApplied = sections.water;
    this.applied = true;
  }

  private static validateSections(
    environment: Environment,
    importedMeshes: readonly AbstractMesh[]
  ): {
    water: boolean;
    floodfill: { name: string; level: number } | null;
  } {
    const bodies = environment.water ?? [];
    const water = bodies.length > 0;

    if (bodies.length > 1) {
      throw new Error('Multiple water bodies land in Phase 4');
    }
    const body = bodies[0];
    let floodfill: { name: string; level: number } | null = null;
    if (body) {
      if (!body.name) {
        throw new Error('Water body name is required');
      }
      if (body.type !== undefined && body.type !== WATER_DEFAULTS.type) {
        throw new Error(`Unsupported water type: ${body.type}`);
      }
      if (body.meshes?.length) {
        if (importedMeshes.length === 0) {
          throw new Error('Authored water meshes require imported environment meshes');
        }
        throw new Error('Authored water meshes land in Phase 4');
      }
      if (body.material !== undefined && body.material !== WATER_DEFAULTS.material) {
        throw new Error('Water material model opt-out lands in Phase 4');
      }
      if (body.level !== undefined) {
        if (!Number.isFinite(body.level)) {
          throw new Error(
            `Environment "${environment.name}" water level must be a finite number, got ${body.level}`
          );
        }
        if (!environment.terrain) {
          throw new Error(
            `Environment "${environment.name}" water level requires terrain to flood`
          );
        }
        floodfill = { name: body.name, level: body.level };
      } else if (environment.terrain?.type !== 'lake') {
        throw new Error(`Environment "${environment.name}" generated water requires lake terrain`);
      }
    }

    if (environment.underwater) {
      if (!water) {
        throw new Error('Underwater requires a water body');
      }
      const unsupported = Object.keys(environment.underwater).filter(
        (key) =>
          key !== 'camera' &&
          key !== 'character' &&
          key !== 'fog' &&
          key !== 'bubbles' &&
          key !== 'lensEffect'
      );
      if (unsupported.length > 0) {
        throw new Error(`Underwater effect options land in Phase 5: ${unsupported.join(', ')}`);
      }
    }

    return { water, floodfill };
  }

  /**
   * Removes every lake-owned resource. Safe to call when nothing is applied.
   */
  public static clear(): void {
    if (!this.scene) {
      return;
    }
    const scene = this.scene;

    this.lakeWake?.dispose();
    this.lakeWake = null;
    const ownedTargets = new Set<BABYLON.RenderTargetTexture>([
      ...(this.lakeReflectionDepthRenderer ? [this.lakeReflectionDepthRenderer.getDepthMap()] : []),
      ...(this.lakeRefractionDepthRenderer ? [this.lakeRefractionDepthRenderer.getDepthMap()] : []),
      ...(this.lakeReflectionTarget ? [this.lakeReflectionTarget] : []),
      ...(this.lakeRefractionTarget ? [this.lakeRefractionTarget] : [])
    ]);
    scene.customRenderTargets = scene.customRenderTargets.filter(
      (target) => !ownedTargets.has(target)
    );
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
    this.lakeWaterProfile?.texture.dispose();
    this.lakeWaterProfile = null;
    this.lakeSurfaceAtlasData = null;
    this.reflectionCamera?.dispose();
    this.reflectionCamera = null;
    for (const mesh of this.waterMeshes) {
      mesh.dispose();
    }
    this.waterMeshes = [];
    this.floodfillLakes = [];
    this.floodfillLevel = null;
    this.oceanMesh = null;
    this.shaderRegistry?.dispose();
    this.shaderRegistry = null;
    if (this.resizeObserver) {
      scene.getEngine().onResizeObservable.remove(this.resizeObserver);
      this.resizeObserver = null;
    }

    this.parameterState = {};
    this.waterApplied = false;
    this.applied = false;
  }

  public static dispose(): void {
    this.clear();
    if (this.scene && this.updateObserver) {
      this.scene.onBeforeRenderObservable.remove(this.updateObserver);
    }
    this.updateObserver = null;
    this.scene = null;
    this.camera = null;
  }

  private static createOceanMesh(): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }

    this.oceanMesh = createLakeWaterMesh(scene);
    this.waterMeshes = [this.oceanMesh];
    PhysicsManager.markIgnored(this.oceanMesh);

    this.shaderRegistry = new ShaderRegistry(scene, {
      shaderLanguage: ShaderLanguage.GLSL,
      preferFallbackShader: true
    });
    this.shaderRegistry.registerBatch(SHADER_DEFINITIONS);

    this.createLakeRenderTargets();
    this.lakeWaterProfile = createLakeWaterProfile(scene);
    LightingManager.attachVolumetricDepth(
      this.lakeRefractionDepthRenderer?.getDepthMap() ?? null,
      lakeLevel(),
      this.lakeWaterProfile
    );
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
   * Flood-fill lakes at a declared level over the applied terrain heightfield.
   * Each connected basin is a separate mesh sharing the lake shader material.
   * Wake is lake-profile specific and stays absent here; the shader disables
   * wake sampling when wakeRegion.z is 0.
   */
  private static createFloodfillWater(name: string, waterLevel: number): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    const terrainMesh = TerrainManager.getTerrainMesh();
    if (!terrainMesh) {
      throw new Error(`Water body "${name}" level requires applied terrain`);
    }
    const box = terrainMesh.getBoundingInfo().boundingBox;
    const lakes = createFloodfillLakes(scene, {
      name,
      level: waterLevel,
      bounds: {
        minX: box.minimum.x,
        maxX: box.maximum.x,
        minZ: box.minimum.z,
        maxZ: box.maximum.z
      },
      heightAt: (x, z) => TerrainManager.heightAt(x, z)
    });
    if (lakes.length === 0) {
      throw new Error(`Water body "${name}" level ${waterLevel} floods no terrain basin`);
    }
    this.floodfillLakes = lakes;
    this.floodfillLevel = waterLevel;
    this.waterMeshes = lakes.map((lake) => lake.mesh);
    this.oceanMesh = this.waterMeshes[0] ?? null;
    for (const mesh of this.waterMeshes) {
      PhysicsManager.markIgnored(mesh);
    }
    const totalArea = lakes.reduce((sum, lake) => sum + lake.area, 0);
    devLog(
      `[WaterManager] Floodfill water "${name}" level ${waterLevel}: ` +
        `${lakes.length} lakes, total area ${Math.round(totalArea)} m2`
    );

    this.shaderRegistry = new ShaderRegistry(scene, {
      shaderLanguage: ShaderLanguage.GLSL,
      preferFallbackShader: true
    });
    this.shaderRegistry.registerBatch(SHADER_DEFINITIONS);

    this.createLakeRenderTargets();
    LightingManager.attachVolumetricDepth(
      this.lakeRefractionDepthRenderer?.getDepthMap() ?? null,
      waterLevel
    );
    this.lakeSurfaceAtlasData = buildLakeSurfaceAtlasData();
    this.lakeSurfaceAtlas = createLakeSurfaceAtlas(scene, this.lakeSurfaceAtlasData);
    this.lakeWake = null;

    this.applyShader();
    this.bindLakeRenderResources();

    scene.onAfterRenderObservable.addOnce(() => {
      this.verifyRenderStateAndRecover();
    });
  }

  private static createLakeRenderTargets(): void {
    const scene = this.scene;
    const engine = scene?.getEngine();
    if (!scene || !engine) {
      throw new Error('Scene and engine must be initialized before lake render targets');
    }

    const width = Math.max(1, engine.getRenderWidth());
    const height = Math.max(1, engine.getRenderHeight());
    const withoutWater = (mesh: AbstractMesh): boolean => !this.waterMeshes.includes(mesh as Mesh);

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

    const reflectedClipPlane = new Plane(0, 1, 0, -lakeLevel() + 0.12);
    const applyReflectionClip = (target: BABYLON.RenderTargetTexture): void => {
      let previousClipPlane: BABYLON.Plane | null = null;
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

    // Babylon 9.40: neither DepthRenderer nor RenderTargetTexture registers
    // or unregisters itself in customRenderTargets. WaterManager owns
    // registration here and removal in clear().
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
        const shadow = LightingManager.getSunShadowState();
        const effect = material.getEffect();
        if (!shadow || !effect) {
          return;
        }
        effect.setMatrix('sunShadowMatrix', shadow.matrix);
        effect.setDepthStencilTexture('sunShadowMap', shadow.map);
      });
      this.shadowBoundMaterials.add(material);
    }
    this.shaderRegistry.setUniforms({
      surfaceAtlas: this.lakeSurfaceAtlas,
      wakeMap: this.lakeWake?.getTexture() ?? undefined,
      wakeRegion: this.lakeWake?.getRegion(),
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
      sunDirection: LightingManager.getSunDirectionToSun().asArray()
    });
  }

  private static applyShader(): void {
    if (!this.oceanMesh || !this.shaderRegistry) {
      return;
    }
    this.shaderRegistry.switchTo('lake', this.oceanMesh);
    for (const mesh of this.waterMeshes) {
      mesh.material = this.oceanMesh.material;
    }
    this.shaderRegistry.setUniforms(
      filterParameterStateForShader(this.parameterState, 'lake', 'glsl')
    );
    // Falls geometry is world-derived, not config. Floodfill water has
    // no falls, so DROP is zeroed there and falls foam disables itself.
    this.shaderRegistry.setUniform('fallsLip', LIP);
    this.shaderRegistry.setUniform('fallsToe', TOE);
    this.shaderRegistry.setUniform('fallsDrop', this.floodfillLevel === null ? DROP : 0);
    this.shaderRegistry.setUniform('time', this.elapsedTime);
    this.bindLakeRenderResources();
    if (!this.oceanMesh.material) {
      throw new Error('Shader application completed without material assignment (lake)');
    }
  }

  private static activeWaterLevel(): number {
    return this.floodfillLevel ?? lakeLevel();
  }

  private static updateLakeCameraState(): void {
    const camera = this.camera as TargetCamera | null;
    const target = camera?.getTarget?.();
    if (!camera || !target || !this.reflectionCamera || !this.shaderRegistry) {
      return;
    }

    this.reflectionCamera.position.set(
      camera.position.x,
      2 * this.activeWaterLevel() - camera.position.y,
      camera.position.z
    );
    this.reflectionCamera.upVector.set(camera.upVector.x, -camera.upVector.y, camera.upVector.z);
    this.reflectionCamera.minZ = camera.minZ;
    this.reflectionCamera.maxZ = camera.maxZ;
    this.reflectionCamera.fov = camera.fov;
    this.reflectionCamera.setTarget(
      new Vector3(target.x, 2 * this.activeWaterLevel() - target.y, target.z)
    );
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

    this.shaderRegistry.update(deltaTime);
    this.shaderRegistry.setUniform('time', this.elapsedTime);
    const sunIntensity = LightingManager.getSunIntensity() / LIGHTING_DEFAULTS.sun.intensity;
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
    if (LightingManager.isLightingParameter(key)) {
      LightingManager.setParameter(key, value);
      this.parameterState[key] = value;
      return;
    }
    if (!this.applied) {
      this.parameterState[key] = value;
      return;
    }

    this.parameterState[key] = value;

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
    if (LightingManager.isLightingParameter(key)) {
      return LightingManager.getParameter(key) ?? this.parameterState[key];
    }
    return this.parameterState[key];
  }

  /**
   * D3 wake emission: advance the LakeWake field from the driving hull pose
   * and publish its region. VehiclesManager owns pose, speed, and throttle;
   * this manager owns the simulation and shader uniforms. A zero
   * speed/throttle pose keeps foam dispersing after exit instead of
   * freezing in place. No-op where the lake profile (and wake) is absent.
   */
  public static updateBoatWake(deltaTime: number, pose: BoatWakePose): void {
    if (!this.lakeWake || !this.shaderRegistry) {
      return;
    }
    this.lakeWake.update(
      deltaTime,
      pose.x,
      pose.z,
      pose.yaw,
      pose.speed,
      pose.throttle,
      pose.kayak
    );
    this.shaderRegistry.setUniform('wakeRegion', this.lakeWake.getRegion());
  }

  public static getElapsedTime(): number {
    return this.elapsedTime;
  }

  public static getCalmWaterLevel(): number {
    return this.activeWaterLevel();
  }

  public static setUnderwaterFactor(factor: number): void {
    this.underwaterFactor = Math.min(1, Math.max(0, factor));
  }

  public static getLakeLevel(): number {
    return this.activeWaterLevel();
  }

  public static getDefaultBoatPosition(): { x: number; z: number } {
    return { x: DEFAULT_BOAT_X, z: DEFAULT_BOAT_Z };
  }

  public static getAssetBaseUrl(): string {
    return WATER_ASSET_BASE_URL;
  }
}
