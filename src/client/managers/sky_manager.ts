// ============================================================================
// SKY MANAGER
// Owns the authored sky mesh, the procedural skybox, the environment map,
// and the scene clear/fog state that comes with them. LightingManager reads
// the published AtmosphereState; WaterManager and TerrainManager own neither
// sky nor lights. Defaults live in SKY_DEFAULTS in config/assets.ts.
// ============================================================================

import { Color3, Color4, EXRCubeTexture, Scene } from '@babylonjs/core';

import { SKY_DEFAULTS } from '../config/assets';

import { PhysicsManager } from './physics_manager';

import type { BaseTexture, Mesh } from '../types/babylon_types';
import type { Environment } from '../types/environment';
import type { AtmosphereState, SkyConfig, SkyKind } from '../types/sky';

const ENVIRONMENT_MAP_SIZE = 512;

interface PreviousSceneState {
  readonly clearColor: BABYLON.Color4;
  readonly fogMode: number;
  readonly fogColor: BABYLON.Color3;
  readonly fogDensity: number;
  readonly environmentTexture: BaseTexture | null;
}

const NO_ATMOSPHERE: AtmosphereState = { kind: 'none', mesh: null, environmentTexture: null };

export class SkyManager {
  public static readonly managerName = 'sky';
  private static scene: BABYLON.Scene | null = null;
  private static coreScene: BABYLON.Scene | null = null;
  private static authoredMesh: BABYLON.Mesh | null = null;
  private static authoredTexture: BABYLON.Texture | null = null;
  private static proceduralMesh: Mesh | null = null;
  private static environmentTexture: BaseTexture | null = null;
  private static previous: PreviousSceneState | null = null;
  private static atmosphere: AtmosphereState = NO_ATMOSPHERE;

  public static initialize(scene: BABYLON.Scene): void {
    this.scene = scene;
    this.coreScene = scene as unknown as BABYLON.Scene;
  }

  public static getAtmosphere(): AtmosphereState {
    return this.atmosphere;
  }

  /**
   * Applies the environment sky section. Terrain brings the procedural sky
   * by default; an authored environment without a sky section gets none.
   * A sky section naming only an environmentMap applies image-based
   * lighting source with no visible sky mesh. Idempotent: clears first.
   */
  public static apply(environment: Environment): AtmosphereState {
    const scene = this.scene;
    const coreScene = this.coreScene;
    if (!scene || !coreScene) {
      throw new Error('SkyManager.apply before initialize');
    }
    this.clear();

    const sky = environment.sky;
    const kind = this.resolveKind(environment, sky);
    if (kind === 'procedural' && sky?.texture !== undefined) {
      throw new Error('Procedural sky does not take a texture; use environmentMap');
    }
    if ((kind === 'sphere' || kind === 'box') && !sky?.texture) {
      throw new Error(`Sky type '${kind}' requires a texture`);
    }

    const environmentMapUrl =
      kind === 'procedural'
        ? (sky?.environmentMap ?? SKY_DEFAULTS.procedural.environmentMap)
        : sky?.environmentMap;
    if (kind === 'procedural' || environmentMapUrl !== undefined) {
      this.savePreviousSceneState(coreScene);
    }
    if (environmentMapUrl !== undefined) {
      this.environmentTexture = new EXRCubeTexture(
        environmentMapUrl,
        coreScene,
        ENVIRONMENT_MAP_SIZE,
        false,
        true,
        false,
        true,
        undefined,
        undefined,
        false,
        true
      );
      coreScene.environmentTexture = this.environmentTexture;
    }

    if (kind === 'procedural') {
      this.applyProceduralSky(coreScene, sky);
    } else if (kind === 'sphere' || kind === 'box') {
      this.applyAuthoredSky(scene, kind, sky);
    }

    this.atmosphere = {
      kind,
      mesh: (this.proceduralMesh as unknown as BABYLON.Mesh | null) ?? this.authoredMesh,
      environmentTexture: this.environmentTexture
    };
    return this.atmosphere;
  }

  /** Removes the sky and restores scene state. Safe when nothing applied. */
  public static clear(): void {
    if (this.authoredMesh) {
      const material = this.authoredMesh.material;
      this.authoredMesh.dispose();
      material?.dispose();
      this.authoredMesh = null;
    }
    this.authoredTexture?.dispose();
    this.authoredTexture = null;
    if (this.proceduralMesh) {
      const material = this.proceduralMesh.material;
      this.proceduralMesh.dispose();
      material?.dispose();
      this.proceduralMesh = null;
    }
    if (this.coreScene && this.previous) {
      this.coreScene.clearColor = this.previous.clearColor;
      this.coreScene.fogMode = this.previous.fogMode;
      this.coreScene.fogColor = this.previous.fogColor;
      this.coreScene.fogDensity = this.previous.fogDensity;
      this.coreScene.environmentTexture = this.previous.environmentTexture;
    }
    this.previous = null;
    this.environmentTexture?.dispose();
    this.environmentTexture = null;
    this.atmosphere = NO_ATMOSPHERE;
  }

  public static dispose(): void {
    this.clear();
    this.scene = null;
    this.coreScene = null;
  }

  private static resolveKind(
    environment: Environment,
    sky: SkyConfig | undefined
  ): SkyKind | 'none' {
    if (sky?.type !== undefined) {
      return sky.type;
    }
    if (sky?.texture !== undefined) {
      return SKY_DEFAULTS.type;
    }
    if (sky?.environmentMap !== undefined) {
      return 'none';
    }
    if (sky !== undefined) {
      return environment.terrain !== undefined ? 'procedural' : SKY_DEFAULTS.type;
    }
    return environment.terrain !== undefined ? 'procedural' : 'none';
  }

  private static savePreviousSceneState(coreScene: BABYLON.Scene): void {
    this.previous = {
      clearColor: coreScene.clearColor.clone(),
      fogMode: coreScene.fogMode,
      fogColor: coreScene.fogColor.clone(),
      fogDensity: coreScene.fogDensity,
      environmentTexture: coreScene.environmentTexture
    };
  }

  private static applyProceduralSky(coreScene: BABYLON.Scene, sky: SkyConfig | undefined): void {
    const defaults = SKY_DEFAULTS.procedural;
    coreScene.clearColor = new Color4(...defaults.clearColor);
    coreScene.fogMode = Scene.FOGMODE_NONE;
    coreScene.fogColor = new Color3(...defaults.fogColor);
    coreScene.fogDensity = defaults.fogDensity;
    if (!this.environmentTexture) {
      throw new Error('Procedural sky requires an environment map');
    }
    this.proceduralMesh =
      coreScene.createDefaultSkybox(
        this.environmentTexture,
        true,
        sky?.size ?? defaults.size,
        sky?.blur ?? defaults.blur,
        false
      ) ?? null;
    if (this.proceduralMesh) {
      PhysicsManager.markIgnored(this.proceduralMesh);
      this.proceduralMesh.rotation.y = sky?.rotationY ?? 0;
    }
  }

  private static applyAuthoredSky(
    scene: BABYLON.Scene,
    kind: 'sphere' | 'box',
    sky: SkyConfig | undefined
  ): void {
    if (!sky?.texture) {
      throw new Error(`Sky type '${kind}' requires a texture`);
    }
    this.authoredTexture = new BABYLON.Texture(sky.texture, scene);
    const blur = sky.blur ?? SKY_DEFAULTS.blur;
    if (blur > 0) {
      this.authoredTexture.level = blur;
    }
    const size = sky.size ?? SKY_DEFAULTS.size;
    if (kind === 'sphere') {
      this.authoredMesh = BABYLON.MeshBuilder.CreateSphere(
        'skySphere',
        { diameter: size, segments: sky.segments ?? SKY_DEFAULTS.segments },
        scene
      );
      // Fix upside-down issue by rotating 180 degrees around X-axis.
      this.authoredMesh.rotation.x = Math.PI;
    } else {
      this.authoredTexture.coordinatesMode = BABYLON.Texture.SKYBOX_MODE;
      this.authoredMesh = BABYLON.MeshBuilder.CreateBox('skyBox', { size }, scene);
    }
    const material = new BABYLON.StandardMaterial(this.authoredMesh.name, scene);
    material.backFaceCulling = false;
    material.diffuseTexture = this.authoredTexture;
    material.disableLighting = true;
    material.emissiveTexture = this.authoredTexture;
    material.emissiveColor = new BABYLON.Color3(1, 1, 1);
    this.authoredMesh.material = material;
    this.authoredMesh.rotation.y = sky.rotationY ?? 0;
  }
}
