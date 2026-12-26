// ============================================================================
// BABYLON TYPE ALIASES
// Playground type acquisition resolves Babylon classes as values only in
// type-only imports, so derive instance types from the values here once.
// Identical to the class instance types under local tsc. Import Babylon
// class types from here; interfaces and pure types stay on @babylonjs/core.
// ============================================================================

// eslint-disable-next-line @typescript-eslint/consistent-type-imports
import {
  AbstractEngine as AbstractEngineClass,
  AbstractMesh as AbstractMeshClass,
  BaseTexture as BaseTextureClass,
  Camera as CameraClass,
  Color3 as Color3Class,
  EventState as EventStateClass,
  FreeCamera as FreeCameraClass,
  Light as LightClass,
  Matrix as MatrixClass,
  Mesh as MeshClass,
  Observer as ObserverClass,
  RawTexture as RawTextureClass,
  RenderTargetTexture as RenderTargetTextureClass,
  Scene as SceneClass,
  ShaderMaterial as ShaderMaterialClass,
  TargetCamera as TargetCameraClass,
  TransformNode as TransformNodeClass,
  UniformBuffer as UniformBufferClass
} from '@babylonjs/core';

export type AbstractEngine = InstanceType<typeof AbstractEngineClass>;
export type AbstractMesh = InstanceType<typeof AbstractMeshClass>;
export type BaseTexture = InstanceType<typeof BaseTextureClass>;
export type Camera = InstanceType<typeof CameraClass>;
export type Color3 = InstanceType<typeof Color3Class>;
export type EventState = InstanceType<typeof EventStateClass>;
export type FreeCamera = InstanceType<typeof FreeCameraClass>;
export type Light = InstanceType<typeof LightClass>;
export type Matrix = InstanceType<typeof MatrixClass>;
export type Mesh = InstanceType<typeof MeshClass>;
// Monaco resolves ObserverClass as any, and applying type arguments to
// typeof any is an error there, so rebuild the generic callback signature
// structurally instead of InstanceType<typeof ObserverClass<T>>.
export type Observer<T> = Omit<InstanceType<typeof ObserverClass>, 'callback'> & {
  callback: (eventData: T, eventState: EventState) => void;
};
export type RawTexture = InstanceType<typeof RawTextureClass>;
export type RenderTargetTexture = InstanceType<typeof RenderTargetTextureClass>;
export type Scene = InstanceType<typeof SceneClass>;
export type ShaderMaterial = InstanceType<typeof ShaderMaterialClass>;
export type TargetCamera = InstanceType<typeof TargetCameraClass>;
export type TransformNode = InstanceType<typeof TransformNodeClass>;
export type UniformBuffer = InstanceType<typeof UniformBufferClass>;
