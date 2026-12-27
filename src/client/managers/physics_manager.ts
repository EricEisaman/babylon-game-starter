// ============================================================================
// PHYSICS MANAGER
// ============================================================================

import { CONFIG } from '../config/game_config';
import { OBJECT_ROLE } from '../types/environment';

import type { ColliderType, Environment } from '../types/environment';

/** One child shape of a compound collider, in collider-local space. */
export interface CompoundColliderShape {
  readonly shape: BABYLON.PhysicsShape;
  readonly translation?: BABYLON.Vector3;
  readonly rotation?: BABYLON.Quaternion;
  readonly scale?: BABYLON.Vector3;
}

export interface StaticColliderOptions {
  readonly friction?: number;
  /** Left unchanged when omitted. */
  readonly pickable?: boolean;
}

/**
 * Minimal structural mesh shape for physics-ignore. Global BABYLON meshes and
 * @babylonjs/core meshes are distinct type universes in this codebase; both
 * satisfy this shape, so managers never cast to mark or query exclusion.
 */
export interface PhysicsIgnorableNode {
  readonly name: string;
  readonly metadata: Record<string, unknown> | null;
  readonly parent: PhysicsIgnorableNode | null;
}

export interface PhysicsIgnorableMesh extends PhysicsIgnorableNode {
  checkCollisions: boolean;
  isPickable: boolean;
  metadata: Record<string, unknown> | null;
  readonly physicsBody?: { readonly isDisposed: boolean } | null;
  getChildMeshes(): PhysicsIgnorableMesh[];
}

/**
 * Owns the Havok engine binding and every environment physics body: named
 * physicsObjects, lightmapped meshes, pivot joints, explicit whole-model
 * colliders (`physics: { model: true }`), splat colliders, and compound
 * proxy colliders for scatter. There is no fallback: a mesh gets a body only
 * when config or a manager explicitly asks for one.
 *
 * Physics-ignore is the shared exclusion contract. Ignored meshes (water
 * surfaces, scatter visuals, helpers) never receive a body; asking for one
 * is a config error and throws.
 */
export class PhysicsManager {
  public static readonly managerName = 'physics';
  private static scene: BABYLON.Scene | null = null;
  private static readonly aggregates = new Set<BABYLON.PhysicsAggregate>();
  private static readonly constraints = new Set<BABYLON.PhysicsConstraint>();
  private static readonly compoundNodes = new Map<
    BABYLON.PhysicsBody,
    { readonly node: BABYLON.TransformNode; readonly container: BABYLON.PhysicsShapeContainer }
  >();

  public static initialize(scene: BABYLON.Scene): void {
    if (this.scene === scene) {
      return;
    }
    this.scene = scene;
    try {
      const hk = globalThis.HK;
      if (!hk) {
        throw new Error('HK runtime is not initialized on globalThis');
      }
      const physicsPlugin = new BABYLON.HavokPlugin(true, hk);
      scene.enablePhysics(CONFIG.PHYSICS.GRAVITY, physicsPlugin);
    } catch (error) {
      console.error('[PhysicsManager] Failed to initialize Havok physics:', error);
    }
  }

  /**
   * Marks a mesh and its descendants physics-ignored: no body, no aggregate,
   * no picking. Marking a mesh that already has a body is a wiring error.
   */
  public static markIgnored(mesh: PhysicsIgnorableMesh): void {
    for (const target of [mesh, ...mesh.getChildMeshes()]) {
      if (target.physicsBody && !target.physicsBody.isDisposed) {
        throw new Error(`Cannot mark physics-ignored, body already exists: ${target.name}`);
      }
      target.checkCollisions = false;
      target.isPickable = false;
      target.metadata = {
        ...(target.metadata ?? {}),
        physicsIgnore: true
      };
    }
  }

  public static isIgnored(mesh: PhysicsIgnorableMesh): boolean {
    let node: PhysicsIgnorableNode | null = mesh;
    while (node) {
      if (node.metadata?.physicsIgnore === true) {
        return true;
      }
      node = node.parent;
    }
    return false;
  }

  public static assertNotIgnored(mesh: PhysicsIgnorableMesh, context: string): void {
    if (this.isIgnored(mesh)) {
      throw new Error(`Physics-ignored mesh cannot receive a body (${context}): ${mesh.name}`);
    }
  }

  /**
   * Creates the environment's declared bodies. Caller clears the previous
   * environment first (loadEnvironment); splat environments use
   * setupSplatColliders instead and never call this.
   */
  public static apply(environment: Environment): void {
    this.requireScene();
    this.setupLightmappedBodies(environment);
    this.setupPhysicsObjects(environment);
    this.setupJoints(environment);
    if (environment.physics?.model) {
      this.setupModelColliders();
    }
  }

  /** Static MESH colliders for the invisible splat collider GLB. */
  public static setupSplatColliders(meshes: readonly BABYLON.AbstractMesh[]): void {
    this.requireScene();
    for (const mesh of meshes) {
      this.assertNotIgnored(mesh, 'splat collider');
      this.track(
        new BABYLON.PhysicsAggregate(mesh, BABYLON.PhysicsShapeType.MESH, {
          mass: 0,
          friction: 0.9
        })
      );
    }
  }

  /**
   * Static MESH collider for one mesh (terrain, authored ground). Returns the
   * existing body when the mesh already has one instead of stacking bodies.
   */
  public static createStaticMeshCollider(
    mesh: BABYLON.AbstractMesh,
    options: StaticColliderOptions = {}
  ): BABYLON.PhysicsBody {
    this.requireScene();
    this.assertNotIgnored(mesh, 'static mesh collider');
    if (mesh.physicsBody && !mesh.physicsBody.isDisposed) {
      return mesh.physicsBody;
    }
    const aggregate = this.track(
      new BABYLON.PhysicsAggregate(mesh, BABYLON.PhysicsShapeType.MESH, {
        mass: 0,
        friction: options.friction ?? 0.9
      })
    );
    if (options.pickable !== undefined) {
      mesh.isPickable = options.pickable;
    }
    this.optimizeStaticEnvironmentMesh(mesh);
    return aggregate.body;
  }

  /**
   * Static compound collider from proxy shapes (scatter trunks, rock
   * ellipsoids) under one tracked node. Visual meshes stay physics-ignored;
   * this node is the only body.
   */
  public static createCompoundCollider(
    name: string,
    position: BABYLON.Vector3,
    shapes: readonly CompoundColliderShape[],
    options: StaticColliderOptions = {}
  ): BABYLON.PhysicsBody {
    const scene = this.requireScene();
    if (shapes.length === 0) {
      throw new Error(`Compound collider requires at least one shape: ${name}`);
    }
    const node = new BABYLON.TransformNode(name, scene);
    node.position.copyFrom(position);
    const container = new BABYLON.PhysicsShapeContainer(scene);
    for (const child of shapes) {
      container.addChild(child.shape, child.translation, child.rotation, child.scale);
    }
    const aggregate = this.track(
      new BABYLON.PhysicsAggregate(node, container, {
        mass: 0,
        friction: options.friction ?? 0.9
      })
    );
    this.compoundNodes.set(aggregate.body, { node, container });
    return aggregate.body;
  }

  /**
   * Disposes one compound collider created by createCompoundCollider.
   * Tolerant of a body already removed by clear(). Child shapes are not
   * disposed: the caller owns them and may share unit shapes across chunks.
   */
  public static disposeCompoundCollider(body: BABYLON.PhysicsBody): void {
    for (const aggregate of this.aggregates) {
      if (aggregate.body === body) {
        this.aggregates.delete(aggregate);
        if (!aggregate.body.isDisposed) {
          aggregate.dispose();
        }
        break;
      }
    }
    const entry = this.compoundNodes.get(body);
    if (entry) {
      this.compoundNodes.delete(body);
      entry.container.dispose();
      entry.node.dispose();
    }
  }

  /** Disposes every body and constraint this manager created. */
  public static clear(): void {
    for (const constraint of this.constraints) {
      constraint.dispose();
    }
    this.constraints.clear();
    for (const aggregate of this.aggregates) {
      if (!aggregate.body.isDisposed) {
        aggregate.dispose();
      }
    }
    this.aggregates.clear();
    for (const entry of this.compoundNodes.values()) {
      entry.container.dispose();
      entry.node.dispose();
    }
    this.compoundNodes.clear();
  }

  public static dispose(): void {
    this.clear();
    this.scene = null;
  }

  private static requireScene(): BABYLON.Scene {
    if (!this.scene) {
      throw new Error('PhysicsManager.initialize(scene) must run before physics setup');
    }
    return this.scene;
  }

  private static track(aggregate: BABYLON.PhysicsAggregate): BABYLON.PhysicsAggregate {
    this.aggregates.add(aggregate);
    return aggregate;
  }

  private static setupLightmappedBodies(environment: Environment): void {
    if (!environment.lightmap) return;
    const scene = this.requireScene();

    environment.lightmappedMeshes.forEach((lightmappedMesh) => {
      const mesh = scene.getMeshByName(lightmappedMesh.name);
      if (!mesh) return;
      this.assertNotIgnored(mesh, 'lightmapped mesh');

      // Add friction to ground meshes - CRITICAL: both objects need friction for it to work
      this.track(
        new BABYLON.PhysicsAggregate(mesh, BABYLON.PhysicsShapeType.MESH, {
          mass: 0,
          friction: 0.9
        })
      );
      mesh.isPickable = false;
      this.optimizeStaticEnvironmentMesh(mesh);
    });
  }

  private static setupPhysicsObjects(environment: Environment): void {
    const scene = this.requireScene();

    environment.physicsObjects.forEach((physicsObject) => {
      // PIVOT_BEAM + hinge anchor are wired in setupJoints (single aggregate per mesh).
      if (physicsObject.role === OBJECT_ROLE.PIVOT_BEAM) {
        return;
      }

      const mesh = scene.getMeshByName(physicsObject.name);
      if (!mesh) return;
      this.assertNotIgnored(mesh, 'physicsObject');

      if (physicsObject.scale !== 1) {
        mesh.scaling.setAll(physicsObject.scale);
      }

      const shapeType = this.getPhysicsShapeType(physicsObject.colliderType);
      const options: { mass: number; friction?: number } = { mass: physicsObject.mass };
      if (physicsObject.friction !== undefined) {
        options.friction = physicsObject.friction;
      }
      const aggregate = this.track(new BABYLON.PhysicsAggregate(mesh, shapeType, options));

      // ANIMATED-default-then-promote (docs/multiplayer/MULTIPLAYER_SYNCH.md §6.2 rule 4): env physics
      // objects like the RV Life cake must spawn kinematic on every client until env
      // authority is established. `seedMotionTypesForEnv` promotes to DYNAMIC on the
      // resolved owner. Mass=0 bodies are genuinely static and left untouched.
      if (physicsObject.mass > 0 && aggregate.body && !aggregate.body.isDisposed) {
        try {
          aggregate.body.setMotionType(BABYLON.PhysicsMotionType.ANIMATED);
          aggregate.body.setLinearVelocity(BABYLON.Vector3.Zero());
          aggregate.body.setAngularVelocity(BABYLON.Vector3.Zero());
        } catch {
          /* body still initializing; seedMotionTypesForEnv will retry post-join. */
        }
      }

      if (physicsObject.mass === 0) {
        this.optimizeStaticEnvironmentMesh(mesh);
      }
    });
  }

  private static getPhysicsShapeType(
    colliderType: ColliderType | undefined
  ): BABYLON.PhysicsShapeType {
    if (!colliderType) {
      return BABYLON.PhysicsShapeType.BOX;
    }

    switch (colliderType) {
      case 'SPHERE':
        return BABYLON.PhysicsShapeType.SPHERE;
      case 'CAPSULE':
        return BABYLON.PhysicsShapeType.CAPSULE;
      case 'CYLINDER':
        return BABYLON.PhysicsShapeType.CYLINDER;
      case 'CONVEX_HULL':
        return BABYLON.PhysicsShapeType.CONVEX_HULL;
      case 'MESH':
        return BABYLON.PhysicsShapeType.MESH;
      case 'BOX':
        return BABYLON.PhysicsShapeType.BOX;
    }
  }

  private static setupJoints(environment: Environment): void {
    const scene = this.requireScene();
    const pivotBeams = environment.physicsObjects.filter(
      (obj) => obj.role === OBJECT_ROLE.PIVOT_BEAM
    );

    pivotBeams.forEach((pivotBeam) => {
      const beamMesh = scene.getMeshByName(pivotBeam.name);
      if (!beamMesh) return;
      this.assertNotIgnored(beamMesh, 'pivot beam');

      beamMesh.scaling.set(3, 0.05, 1);

      // Find a fixed mass object to attach the hinge to
      // Accept both DYNAMIC_BOX (backward compatibility) and DYNAMIC (generic role)
      const fixedMassObject = environment.physicsObjects.find(
        (obj) =>
          (obj.role === OBJECT_ROLE.DYNAMIC_BOX || obj.role === OBJECT_ROLE.DYNAMIC) &&
          obj.mass === 0
      );
      if (!fixedMassObject) return;

      const fixedMesh = scene.getMeshByName(fixedMassObject.name);
      if (!fixedMesh) return;
      this.assertNotIgnored(fixedMesh, 'hinge anchor');

      const fixedBody = this.ensurePhysicsBody(fixedMesh, BABYLON.PhysicsShapeType.BOX, {
        mass: 0,
        friction: 0.9
      });
      const beamBody = this.ensurePhysicsBody(beamMesh, BABYLON.PhysicsShapeType.BOX, {
        mass: pivotBeam.mass
      });
      if (!fixedBody || !beamBody) {
        return;
      }

      try {
        beamBody.setMotionType(BABYLON.PhysicsMotionType.DYNAMIC);
      } catch {
        /* body still initializing */
      }

      const joint = new BABYLON.HingeConstraint(
        new BABYLON.Vector3(0.75, 0, 0),
        new BABYLON.Vector3(-0.25, 0, 0),
        new BABYLON.Vector3(0, 0, -1),
        new BABYLON.Vector3(0, 0, 1),
        scene
      );

      fixedBody.addConstraint(beamBody, joint);
      this.constraints.add(joint);
    });
  }

  /**
   * Returns an existing physics body on the mesh or creates one aggregate (avoids duplicate bodies).
   */
  private static ensurePhysicsBody(
    mesh: BABYLON.AbstractMesh,
    shapeType: BABYLON.PhysicsShapeType,
    options: { mass: number; friction?: number }
  ): BABYLON.PhysicsBody | null {
    this.assertNotIgnored(mesh, 'ensurePhysicsBody');
    if (mesh.physicsBody && !mesh.physicsBody.isDisposed) {
      return mesh.physicsBody;
    }
    try {
      return this.track(new BABYLON.PhysicsAggregate(mesh, shapeType, options)).body;
    } catch {
      return null;
    }
  }

  /**
   * Explicit whole-model colliders for `physics: { model: true }`: one static
   * MESH body per authored geometry mesh, skipping physics-ignored meshes and
   * meshes that already received a named body.
   */
  private static setupModelColliders(): void {
    const scene = this.requireScene();
    const rootEnvironmentMesh = scene.getMeshByName('environment');
    if (!rootEnvironmentMesh) {
      throw new Error('physics.model requires an authored environment model');
    }

    const modelMeshes = [rootEnvironmentMesh, ...rootEnvironmentMesh.getChildMeshes()];
    modelMeshes.forEach((mesh) => {
      if (
        mesh instanceof BABYLON.Mesh &&
        mesh.geometry != null &&
        mesh.geometry.getTotalVertices() > 0 &&
        !this.isIgnored(mesh) &&
        !(mesh.physicsBody && !mesh.physicsBody.isDisposed)
      ) {
        // Add friction to ground meshes - CRITICAL: both objects need friction for it to work
        // The physics shape will automatically account for the mesh's current scaling
        this.track(
          new BABYLON.PhysicsAggregate(mesh, BABYLON.PhysicsShapeType.MESH, {
            mass: 0,
            friction: 0.9
          })
        );
        mesh.isPickable = false;
        this.optimizeStaticEnvironmentMesh(mesh);
      }
    });
  }

  /**
   * Freezes world matrix / bounding sync for static environment geometry.
   * Do not call material.freeze() here: lights and scene uniforms must keep updating (WebGPU bind groups).
   * Skips skinned meshes.
   */
  private static optimizeStaticEnvironmentMesh(mesh: BABYLON.AbstractMesh): void {
    if (!(mesh instanceof BABYLON.Mesh)) {
      return;
    }
    if (mesh.skeleton != null) {
      return;
    }
    mesh.freezeWorldMatrix();
    mesh.doNotSyncBoundingInfo = true;
  }
}
