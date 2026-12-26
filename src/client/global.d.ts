type BabylonAudioEngine =
  import('@babylonjs/core/AudioV2/abstractAudio/audioEngineV2').AudioEngineV2;
type CameraManagerGlobal = typeof import('./managers/camera_manager').CameraManager;
type ScenePerformanceStatsExport = import('./utils/scene_performance_stats').ScenePerformanceStats;
type HavokRuntime = ConstructorParameters<typeof BABYLON.HavokPlugin>[1];
type BabylonDebugApi = {
  BABYLON: typeof globalThis.BABYLON;
  engine: () => BABYLON.AbstractEngine | null;
  scene: () => BABYLON.Scene | null;
  logSceneStats: () => ScenePerformanceStatsExport | undefined;
};

  // BABYLON.* types alias the ESM @babylonjs/core declarations so they are
  // identical to named imports. Runtime global is installed by
  // '@babylonjs/core/Legacy/legacy' in main.ts (playground provides its own).
declare namespace BABYLON {
    export type AbstractEngine = import('@babylonjs/core').AbstractEngine;
    export type AbstractMesh = import('@babylonjs/core').AbstractMesh;
    export type AbstractSound = import('@babylonjs/core').AbstractSound;
    export type AnimationGroup = import('@babylonjs/core').AnimationGroup;
    export type BaseTexture = import('@babylonjs/core').BaseTexture;
    export type Camera = import('@babylonjs/core').Camera;
    export type CharacterSupportedState = import('@babylonjs/core').CharacterSupportedState;
    export type CharacterSurfaceInfo = import('@babylonjs/core').CharacterSurfaceInfo;
    export type Clamp = typeof import('@babylonjs/core').Clamp;
    export type Color3 = import('@babylonjs/core').Color3;
    export type Color4 = import('@babylonjs/core').Color4;
    export type Constants = typeof import('@babylonjs/core').Constants;
    export type DefaultRenderingPipeline = import('@babylonjs/core').DefaultRenderingPipeline;
    export type DepthRenderer = import('@babylonjs/core').DepthRenderer;
    export type DirectionalLight = import('@babylonjs/core').DirectionalLight;
    export type DracoCompression = typeof import('@babylonjs/core').DracoCompression;
    export type Effect = import('@babylonjs/core').Effect;
    export type Engine = import('@babylonjs/core').Engine;
    export type FreeCamera = import('@babylonjs/core').FreeCamera;
    export type GPUParticleSystem = import('@babylonjs/core').GPUParticleSystem;
    export type GlowLayer = import('@babylonjs/core').GlowLayer;
    export type HavokPlugin = import('@babylonjs/core').HavokPlugin;
    export type HemisphericLight = import('@babylonjs/core').HemisphericLight;
    export type HingeConstraint = import('@babylonjs/core').HingeConstraint;
    export type IParticleSystem = import('@babylonjs/core').IParticleSystem;
    export type ImportMeshAsync = typeof import('@babylonjs/core').ImportMeshAsync;
    export type KeyboardEventTypes = import('@babylonjs/core').KeyboardEventTypes;
    export type KeyboardInfo = import('@babylonjs/core').KeyboardInfo;
    export type Light = import('@babylonjs/core').Light;
    export type Matrix = import('@babylonjs/core').Matrix;
    export type Mesh = import('@babylonjs/core').Mesh;
    export type MeshBuilder = typeof import('@babylonjs/core').MeshBuilder;
    export type MeshoptCompression = typeof import('@babylonjs/core').MeshoptCompression;
    export type NodeMaterial = import('@babylonjs/core').NodeMaterial;
    export type NodeParticleSystemSet = import('@babylonjs/core').NodeParticleSystemSet;
    export type Nullable<T> = import('@babylonjs/core').Nullable<T>;
    export type Observer<T> = import('@babylonjs/core').Observer<T>;
    export type PBRMaterial = import('@babylonjs/core').PBRMaterial;
    export type Particle = import('@babylonjs/core').Particle;
    export type ParticleHelper = typeof import('@babylonjs/core').ParticleHelper;
    export type ParticleSystem = import('@babylonjs/core').ParticleSystem;
    export type PhysicsAggregate = import('@babylonjs/core').PhysicsAggregate;
    export type PhysicsBody = import('@babylonjs/core').PhysicsBody;
    export type PhysicsCharacterController = import('@babylonjs/core').PhysicsCharacterController;
    export type PhysicsConstraint = import('@babylonjs/core').PhysicsConstraint;
    export type PhysicsMotionType = import('@babylonjs/core').PhysicsMotionType;
    export type PhysicsShape = import('@babylonjs/core').PhysicsShape;
    export type PhysicsShapeContainer = import('@babylonjs/core').PhysicsShapeContainer;
    export type PhysicsShapeConvexHull = import('@babylonjs/core').PhysicsShapeConvexHull;
    export type PhysicsShapeCylinder = import('@babylonjs/core').PhysicsShapeCylinder;
    export type PhysicsShapeType = import('@babylonjs/core').PhysicsShapeType;
    export type Plane = import('@babylonjs/core').Plane;
    export type PointerEventTypes = import('@babylonjs/core').PointerEventTypes;
    export type PointerInfo = import('@babylonjs/core').PointerInfo;
    export type PostProcess = import('@babylonjs/core').PostProcess;
    export type Quaternion = import('@babylonjs/core').Quaternion;
    export type RawTexture = import('@babylonjs/core').RawTexture;
    export type RenderTargetTexture = import('@babylonjs/core').RenderTargetTexture;
    export type SSAO2RenderingPipeline = import('@babylonjs/core').SSAO2RenderingPipeline;
    export type Scalar = typeof import('@babylonjs/core').Scalar;
    export type Scene = import('@babylonjs/core').Scene;
    export type ScenePerformancePriority = import('@babylonjs/core').ScenePerformancePriority;
    export type ShaderLanguage = import('@babylonjs/core').ShaderLanguage;
    export type ShaderMaterial = import('@babylonjs/core').ShaderMaterial;
    export type ShadowGenerator = import('@babylonjs/core').ShadowGenerator;
    export type SolidParticleSystem = import('@babylonjs/core').SolidParticleSystem;
    export type StandardMaterial = import('@babylonjs/core').StandardMaterial;
    export type TargetCamera = import('@babylonjs/core').TargetCamera;
    export type Texture = import('@babylonjs/core').Texture;
    export type Tools = typeof import('@babylonjs/core').Tools;
    export type TransformNode = import('@babylonjs/core').TransformNode;
    export type Vector2 = import('@babylonjs/core').Vector2;
    export type Vector3 = import('@babylonjs/core').Vector3;
    export type Vector4 = import('@babylonjs/core').Vector4;
    export type VertexData = import('@babylonjs/core').VertexData;
    export type VolumetricLightScatteringPostProcess = import('@babylonjs/core').VolumetricLightScatteringPostProcess;
  }
declare var BABYLON: typeof import('@babylonjs/core');
declare var HK: HavokRuntime | undefined;
declare var HavokPhysics: (() => Promise<HavokRuntime>) | undefined;
declare var __babylonAudioEngine: BabylonAudioEngine | undefined;

  interface Navigator {
    readonly gpu?: object;
  }

  interface Window {
    __babylon?: BabylonDebugApi;
    CameraManager?: CameraManagerGlobal;
  }
