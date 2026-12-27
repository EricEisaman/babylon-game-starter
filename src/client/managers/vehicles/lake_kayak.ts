// Ported verbatim from sigma-water @ 833ee57
// packages/sigma-water-core/src/models/LakeKayak.ts (docs/project/PLAN.md phase D1).

import {
  Color3,
  Mesh,
  MeshBuilder,
  Quaternion,
  StandardMaterial,
  TransformNode,
  Vector3,
  VertexData
} from '@babylonjs/core';

import type { LakeLaunchModel } from './lake_launch';
import type { Scene } from '../../types/babylon_types';

const tau = 2 * Math.PI;
const beam = (z: number) =>
  0.342 * Math.max(0.00008, 1 - (z / 1.38) ** 2) ** 0.72 * (1 - 0.045 * z);
const rail = (z: number) => 0.064 + 0.033 * z + 0.127 * Math.abs(z / 1.38) ** 3.75;
const curve = (x: number, power: number) => Math.sign(x) * Math.abs(x) ** power;

function material(scene: Scene, name: string, color: number): BABYLON.StandardMaterial {
  const result = new StandardMaterial(name, scene);
  result.diffuseColor = Color3.FromHexString(`#${color.toString(16).padStart(6, '0')}`).scale(
    0.7 / Math.PI
  );
  result.specularColor = new Color3(0.2, 0.2, 0.2).scale(0.7 / Math.PI);
  result.specularPower = 48;
  return result;
}

function shell(scene: Scene, root: BABYLON.TransformNode): BABYLON.Mesh {
  const sides = 52,
    rows = 80;
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  for (let j = 0; j <= rows; j++) {
    const z = ((j / rows) * 2 - 1) * 1.38;
    for (let i = 0; i <= sides; i++) {
      const a = (tau * i) / sides,
        x = -beam(z) * curve(Math.sin(a), 0.91),
        up = Math.cos(a);
      const u = Math.abs(x) / beam(z);
      const channel = 0.011 * Math.exp(-((u - 0.61) ** 2) * 124) * smooth(0.45, 0.74, Math.abs(z));
      const deck =
        rail(z) +
        (0.057 + 0.071 * Math.exp(-((z - 0.325) ** 2) * 3.5)) *
          Math.sqrt(Math.max(0, 1 - u ** 2.55)) -
        channel;
      const y =
        up >= 0
          ? deck
          : rail(z) - (0.109 + 0.104 * Math.sqrt(Math.max(0, 1 - (z / 1.38) ** 2))) * (-up) ** 0.61;
      const color = Color3.FromHexString(
        up < -0.17 ? '#ab2f12' : up < -0.04 ? '#472725' : up < 0.09 ? '#ffa02b' : '#f36218'
      );
      const shade =
        0.94 *
        Math.max(0.4, Math.min(1, (Math.abs(z + 0.1) - 0.32) * 4 + 0.36 + Math.abs(x))) *
        (0.93 + 0.052 * Math.cos(28 * z - 5 * x) + 0.045 * Math.sin(42 * x + 35 * z));
      positions.push(x, y, z);
      colors.push(color.r * shade, color.g * shade, color.b * shade, 1);
      if (j < rows && i < sides) {
        const k = j * (sides + 1) + i;
        indices.push(k, k + sides + 1, k + 1, k + 1, k + sides + 1, k + sides + 2);
      }
    }
  }
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.colors = colors;
  const mesh = new Mesh('Sierra creek kayak shell', scene);
  data.applyToMesh(mesh);
  mesh.parent = root;
  const finish = material(scene, 'kayak shell finish', 0xffffff);
  finish.backFaceCulling = false;
  mesh.material = finish;
  return mesh;
}

function smooth(a: number, b: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function createLakeKayak(scene: Scene, name = 'lakeKayak'): LakeLaunchModel {
  const root = new TransformNode(name, scene);
  const hull = shell(scene, root);
  const materials = {
    black: material(scene, 'kayak rubber', 0x181e22),
    red: material(scene, 'kayak vest', 0xd34226),
    coat: material(scene, 'kayak dry top', 0x186e87),
    helmet: material(scene, 'kayak helmet', 0xf4ae31),
    skin: material(scene, 'kayak skin', 0xb27654),
    blade: material(scene, 'kayak paddle blades', 0xe27421)
  };
  const addOval = (
    name: string,
    parent: BABYLON.TransformNode,
    mat: BABYLON.StandardMaterial,
    position: BABYLON.Vector3,
    scale: BABYLON.Vector3
  ): BABYLON.Mesh => {
    const mesh = MeshBuilder.CreateSphere(name, { diameter: 1, segments: 16 }, scene);
    mesh.parent = parent;
    mesh.position.copyFrom(position);
    mesh.scaling.copyFrom(scale);
    mesh.material = mat;
    return mesh;
  };
  addOval(
    'Kayak cockpit skirt',
    root,
    materials.black,
    new Vector3(0, 0.2, -0.08),
    new Vector3(0.55, 0.1, 0.94)
  );
  addOval(
    'Kayak rear hatch',
    root,
    materials.black,
    new Vector3(0, 0.16, -0.84),
    new Vector3(0.24, 0.025, 0.24)
  );
  const body = new TransformNode('Paddler torso', scene);
  body.parent = root;
  body.position.set(0, 0.18, -0.177);
  addOval('Dry top', body, materials.coat, new Vector3(0, 0.29, 0), new Vector3(0.4, 0.43, 0.24));
  addOval(
    'Rescue vest',
    body,
    materials.red,
    new Vector3(0, 0.3, 0),
    new Vector3(0.36, 0.33, 0.31)
  );
  addOval(
    'Paddler neck',
    body,
    materials.skin,
    new Vector3(0, 0.51, 0),
    new Vector3(0.12, 0.14, 0.12)
  );
  const head = new TransformNode('Paddler head', scene);
  head.parent = body;
  head.position.set(0, 0.6, 0.035);
  addOval('Face', head, materials.skin, Vector3.Zero(), new Vector3(0.17, 0.22, 0.19));
  addOval(
    'Helmet',
    head,
    materials.helmet,
    new Vector3(0, 0.075, -0.01),
    new Vector3(0.22, 0.17, 0.25)
  );
  const paddle = new TransformNode('Paddle', scene);
  paddle.parent = root;
  const shaft = MeshBuilder.CreateCylinder(
    'Paddle shaft',
    { height: 1.31, diameter: 0.032, tessellation: 12 },
    scene
  );
  shaft.parent = paddle;
  shaft.material = materials.black;
  for (const side of [-1, 1]) {
    const blade = addOval(
      'Paddle blade',
      paddle,
      materials.blade,
      new Vector3(0, side * 0.81, 0),
      new Vector3(0.18, 0.48, 0.025)
    );
    blade.rotation.y = side * 0.205;
  }
  const arms = [-1, 1].map((side) => {
    const mesh = MeshBuilder.CreateCylinder(
      `Paddler arm ${side}`,
      { height: 1, diameter: 0.095, tessellation: 12 },
      scene
    );
    mesh.parent = root;
    mesh.material = materials.coat;
    return { mesh, side };
  });
  let phase = 0;
  let previousTime = 0;
  return {
    root,
    getPaddlePhase: () => phase,
    animate(time, steering = 0, speed = 0) {
      const dt = previousTime ? Math.min(0.08, Math.max(0, time - previousTime)) : 0;
      previousTime = time;
      phase += dt * Math.min(4.5, Math.max(0, speed) * 1.2);
      const s = Math.sin(phase),
        c = Math.cos(phase),
        drive = s * s;
      body.rotation.set(
        0.209 + 0.035 * Math.cos(2 * phase - 0.36),
        0.377 * Math.cos(phase - 0.16),
        0.086 * s + 0.058 * steering
      );
      paddle.position.set(
        -s * (0.167 - 0.25 * c * c - 0.102 * s * c),
        0.554 - 0.062 * drive,
        0.283 + 0.034 * c * c + 0.108 * s * c
      );
      const dy = 0.813 * s * (1 + 0.17 * c * c),
        dz = -c * (0.539 - 0.143 * drive + 0.394 * drive ** 4);
      const axis = new Vector3(Math.sqrt(Math.max(0, 1 - dy * dy - dz * dz)), dy, dz).normalize();
      paddle.rotationQuaternion ??= new Quaternion();
      Quaternion.FromUnitVectorsToRef(Vector3.Up(), axis, paddle.rotationQuaternion);
      for (const { mesh, side } of arms) {
        const shoulder = new Vector3(side * 0.199, 0.61, -0.177);
        const hand = paddle.position.add(axis.scale(side * 0.37));
        const delta = hand.subtract(shoulder);
        mesh.position.copyFrom(shoulder.add(hand).scale(0.5));
        mesh.scaling.y = delta.length();
        mesh.rotationQuaternion ??= new Quaternion();
        Quaternion.FromUnitVectorsToRef(Vector3.Up(), delta.normalize(), mesh.rotationQuaternion);
      }
    },
    dispose() {
      root.dispose(false, false);
      hull.material?.dispose();
      Object.values(materials).forEach((item) => {
        item.dispose();
      });
    }
  };
}
