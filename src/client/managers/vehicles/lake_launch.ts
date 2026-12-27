// Ported verbatim from sigma-water @ 833ee57
// packages/sigma-water-core/src/models/LakeLaunch.ts (docs/project/PLAN.md phase D1).

import {
  Color3,
  MaterialPluginBase,
  Mesh,
  MeshBuilder,
  StandardMaterial,
  TransformNode,
  Vector3,
  VertexData
} from '@babylonjs/core';

import type { Scene } from '../../types/babylon_types';

const HALF_LENGTH = 2.05;
const TAU = Math.PI * 2;
const COLORS = {
  mahogany: 0x9f5033,
  cedar: 0xbd7141,
  walnut: 0x743d27,
  ivory: 0xf6ebc2,
  navy: 0x10283a,
  hide: 0xdab48c,
  dark: 0x141c23,
  silver: 0xd9e0e1,
  bronze: 0xb87a3e
};

export interface LakeLaunchOptions {
  name?: string;
  position?: BABYLON.Vector3;
  heading?: number;
  /** Set false to omit the seated skipper. */
  showSkipper?: boolean;
}

export interface LakeLaunchModel {
  /** Root transform for positioning and orienting the 4.1 m runabout. */
  root: BABYLON.TransformNode;
  /** Rotate the propeller and rudder; time is in seconds. */
  animate(timeSeconds: number, steering?: number, speed?: number): void;
  getPaddlePhase?(): number;
  dispose(): void;
}

type PointFunction = (u: number, v: number) => [number, number, number];

function smooth(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function beam(z: number): number {
  return z < 0
    ? 0.76 - 0.096 * (z / HALF_LENGTH) ** 2
    : 0.76 * Math.max(0.00001, 1 - (z / HALF_LENGTH) ** 2.1) ** 0.79;
}

function railHeight(z: number): number {
  return 0.3 + 0.017 * z + 0.021 * z * z;
}

function stern(x: number): number {
  return -2.05 + 0.069 * (x / 0.668) ** 2;
}

function deckHeight(x: number, z: number): number {
  return railHeight(z) + 0.046 * (1 - (x / beam(z)) ** 2);
}

function opening(z: number): number {
  const reach = Math.min(z + 0.792, 0.618 - z);
  const d = Math.max(0, 1 - reach / 0.124);
  return 0.467 + 0.124 * Math.sqrt(Math.max(0, 1 - d * d));
}

function makeMaterial(
  scene: Scene,
  name: string,
  hex: number,
  roughness = 0.55,
  metallic = 0,
  alpha = 1
): BABYLON.StandardMaterial {
  const material = new StandardMaterial(name, scene);
  // The reference lights are calibrated for a physically based Lambert BRDF.
  material.diffuseColor = Color3.FromHexString(`#${hex.toString(16).padStart(6, '0')}`).scale(
    0.7 / Math.PI
  );
  material.specularColor =
    metallic > 0 ? new Color3(0.82, 0.75, 0.58) : new Color3(0.22, 0.2, 0.18);
  material.specularColor.scaleInPlace(0.7 / Math.PI);
  material.specularPower = 64 * (1 - roughness) + 8;
  material.alpha = alpha;
  if (alpha < 1) {
    material.backFaceCulling = false;
    material.disableDepthWrite = true;
  }
  return material;
}

interface LaunchMaterials {
  mahogany: BABYLON.StandardMaterial;
  cedar: BABYLON.StandardMaterial;
  walnut: BABYLON.StandardMaterial;
  ivory: BABYLON.StandardMaterial;
  navy: BABYLON.StandardMaterial;
  hide: BABYLON.StandardMaterial;
  dark: BABYLON.StandardMaterial;
  silver: BABYLON.StandardMaterial;
  chrome: BABYLON.StandardMaterial;
  bronze: BABYLON.StandardMaterial;
  glass: BABYLON.StandardMaterial;
  linen: BABYLON.StandardMaterial;
  denim: BABYLON.StandardMaterial;
  skin: BABYLON.StandardMaterial;
  red: BABYLON.StandardMaterial;
  green: BABYLON.StandardMaterial;
}

class LaunchWoodGrain extends MaterialPluginBase {
  constructor(material: BABYLON.StandardMaterial) {
    super(material, 'LaunchWoodGrain', 200);
    this._enable(true);
  }

  override getCustomCode(shaderType: string): Record<string, string> | null {
    if (shaderType === 'vertex') {
      return {
        CUSTOM_VERTEX_DEFINITIONS: 'varying vec3 launchWoodPoint; varying vec3 launchWoodNormal;',
        CUSTOM_VERTEX_MAIN_BEGIN: 'launchWoodPoint = position; launchWoodNormal = normal;'
      };
    }
    if (shaderType === 'fragment') {
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: 'varying vec3 launchWoodPoint; varying vec3 launchWoodNormal;',
        CUSTOM_FRAGMENT_UPDATE_DIFFUSE: `
          vec3 q = launchWoodPoint;
          vec3 woodNormal = abs(normalize(launchWoodNormal));
          bool deck = woodNormal.y >= max(woodNormal.x, woodNormal.z);
          bool transom = !deck && woodNormal.z > woodNormal.x;
          vec2 uv = deck ? q.xz : (transom ? q.yx : vec2(q.y - .057*q.z*q.z, q.z));
          uv.x *= deck ? 12.4 : 10.7;
          float id = floor(uv.x + .5);
          float seed = fract(sin(id*873.31 + 10.13)*437.03);
          float u = uv.y + 3.7*seed;
          float strip = uv.x + .062*sin(u*5.02 + uv.x*1.7) + .039*sin(u*9.77 + 7.*seed);
          float ring = sin(21.*strip + 7.92*seed + sin(5.14*strip - 4.*u));
          float fiber = sin(72.*strip + ring*2.2 + sin(7.7*u + 17.*strip));
          float resolution = max(.001, fwidth(uv.x));
          float edge = abs(fract(uv.x) - .5);
          float caulk = clamp((.024 + resolution*.5 - edge)/resolution, 0., min(.048/resolution, 1.));
          caulk *= 1. - smoothstep(.21, .74, resolution);
          ring *= 1. - smoothstep(.06, .25, resolution);
          float grain = 1. + .088*ring + .094*fiber*(1. - smoothstep(.02, .09, resolution));
          grain *= .855 + .29*seed + .056*sin(7.71*strip + seed);
          baseColor.rgb *= grain * (1. - caulk*(deck ? .25 : .61));
        `
      };
    }
    return null;
  }
}

function addGrid(
  scene: Scene,
  root: BABYLON.TransformNode,
  name: string,
  rows: number,
  columns: number,
  pointAt: PointFunction,
  material: BABYLON.StandardMaterial,
  reverse = false
): BABYLON.Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let row = 0; row <= rows; row++) {
    for (let column = 0; column <= columns; column++) {
      positions.push(...pointAt(row / rows, column / columns));
    }
  }
  const stride = columns + 1;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const a = row * stride + column;
      const b = a + stride;
      if (reverse) {
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      } else {
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const vertexData = new VertexData();
  vertexData.positions = positions;
  vertexData.indices = indices;
  vertexData.normals = normals;
  const mesh = new Mesh(name, scene);
  vertexData.applyToMesh(mesh);
  mesh.material = material;
  mesh.parent = root;
  mesh.isPickable = false;
  mesh.metadata = { model: 'lakeLaunch' };
  return mesh;
}

function addBox(
  scene: Scene,
  root: BABYLON.TransformNode,
  name: string,
  material: BABYLON.StandardMaterial,
  position: BABYLON.Vector3,
  size: BABYLON.Vector3,
  rotationZ = 0
): BABYLON.Mesh {
  const mesh = MeshBuilder.CreateBox(name, { width: size.x, height: size.y, depth: size.z }, scene);
  mesh.position.copyFrom(position);
  mesh.rotation.z = rotationZ;
  mesh.material = material;
  mesh.parent = root;
  mesh.isPickable = false;
  return mesh;
}

function addEllipsoid(
  scene: Scene,
  root: BABYLON.TransformNode,
  name: string,
  material: BABYLON.StandardMaterial,
  position: BABYLON.Vector3,
  diameter: BABYLON.Vector3
): BABYLON.Mesh {
  const mesh = MeshBuilder.CreateSphere(name, { diameter: 1, segments: 16 }, scene);
  mesh.scaling.copyFrom(diameter);
  mesh.position.copyFrom(position);
  mesh.material = material;
  mesh.parent = root;
  mesh.isPickable = false;
  return mesh;
}

function addTube(
  scene: Scene,
  root: BABYLON.TransformNode,
  name: string,
  material: BABYLON.StandardMaterial,
  points: BABYLON.Vector3[],
  diameter: number,
  close = false
): BABYLON.Mesh {
  const path = close && points.length > 2 ? [...points, points[0]!] : points;
  const mesh = MeshBuilder.CreateTube(
    name,
    {
      path,
      radius: diameter / 2,
      tessellation: 8,
      sideOrientation: Mesh.DOUBLESIDE
    },
    scene
  );
  mesh.material = material;
  mesh.parent = root;
  mesh.isPickable = false;
  return mesh;
}

function createHull(scene: Scene, root: BABYLON.TransformNode, materials: LaunchMaterials): void {
  const profile = (z: number) => {
    const turn = smooth(0.64, 2.06, z);
    return [
      [0, -0.276 + 0.26 * turn],
      [0.63, -0.17 + 0.154 * turn],
      [0.86, -0.093 + 0.079 * turn],
      [0.917, -0.018],
      [0.941, 0.003],
      [0.948, 0.029],
      [0.974, 0.097],
      [1, railHeight(z) - 0.068],
      [1, railHeight(z) - 0.026],
      [0.995, railHeight(z)],
      [0.978, railHeight(z) + 0.005]
    ] as const;
  };
  const section = (z: number, index: number, side: number): [number, number, number] => {
    const [fraction, y] = profile(z)[index]!;
    const x = fraction * beam(z) * side;
    const warpedZ = z + (stern(fraction * beam(z)) + 2.05) * (1 - smooth(-2.05, -1.15, z));
    return [x, y, warpedZ];
  };
  const bands = [
    { from: 0, to: 4, material: materials.navy },
    { from: 4, to: 5, material: materials.ivory },
    { from: 5, to: 9, material: materials.mahogany },
    { from: 9, to: 10, material: materials.walnut }
  ];
  for (const side of [-1, 1]) {
    for (const band of bands) {
      addGrid(
        scene,
        root,
        `Hull band ${side} ${band.from}`,
        band.to - band.from,
        76,
        (u, v) => {
          const z = -HALF_LENGTH + v * HALF_LENGTH * 2;
          const j = band.from + Math.round(u * (band.to - band.from));
          return section(z, j, side);
        },
        band.material,
        side > 0
      );
    }
  }

  // The cedar foredeck, stern deck, and narrow decks alongside the cockpit.
  for (const [z0, z1] of [
    [-2.05, -0.792],
    [-0.792, 0.618],
    [0.618, 2.05]
  ] as const) {
    const isCockpit = z0 === -0.792;
    for (const side of [-1, 1]) {
      addGrid(
        scene,
        root,
        `Cedar deck ${side} ${z0}`,
        isCockpit ? 3 : 12,
        36,
        (u, v) => {
          const z = z0 + (z1 - z0) * v;
          const halfBeam = beam(z);
          const start = isCockpit ? opening(z) : 0;
          const x = side * (start + u * (halfBeam - start));
          const worldZ = z + (stern(x) + 2.05) * (1 - smooth(-2.05, -1.15, z));
          return [x, deckHeight(x, z), worldZ];
        },
        isCockpit ? materials.mahogany : materials.cedar,
        side < 0
      );
    }
  }

  for (const side of [-1, 1]) {
    const railPoints: BABYLON.Vector3[] = [];
    for (let i = 0; i <= 42; i++) {
      const z = -2.05 + (4.1 * i) / 42;
      const [x, y, w] = section(z, 9, side);
      railPoints.push(new Vector3(x, y - 0.01, w));
    }
    addTube(scene, root, `Dark rub rail ${side}`, materials.dark, railPoints, 0.021);
    addTube(
      scene,
      root,
      `Chrome rub rail ${side}`,
      materials.chrome,
      railPoints.map((p) => new Vector3(p.x + side * 0.013, p.y + 0.003, p.z)),
      0.014
    );
  }

  // Follow the source hull's chines across its curved stern.
  for (const side of [-1, 1]) {
    const spans = 14;
    const positions = [...section(-HALF_LENGTH, 0, side)];
    const indices: number[] = [];
    const [chineX, chineY] = section(-HALF_LENGTH, 1, side);
    for (let i = 0; i <= spans; i++) {
      const x = (chineX * i) / spans;
      positions.push(x, chineY, stern(x));
    }
    for (let i = 0; i < spans; i++) {
      if (side > 0) {
        indices.push(0, i + 2, i + 1);
      } else {
        indices.push(0, i + 1, i + 2);
      }
    }
    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    const vertexData = new VertexData();
    vertexData.positions = positions;
    vertexData.indices = indices;
    vertexData.normals = normals;
    const keel = new Mesh(`Stern keel ${side}`, scene);
    vertexData.applyToMesh(keel);
    keel.parent = root;
    keel.material = materials.navy;
    keel.isPickable = false;
    keel.metadata = { model: 'lakeLaunch' };

    for (const band of [
      { from: 1, to: 4, material: materials.navy },
      { from: 4, to: 5, material: materials.ivory },
      { from: 5, to: 10, material: materials.mahogany }
    ]) {
      addGrid(
        scene,
        root,
        `Stern band ${side} ${band.from}`,
        spans,
        band.to - band.from,
        (u, v) => {
          const index = band.from + Math.round(v * (band.to - band.from));
          const [outerX, y] = section(-HALF_LENGTH, index, side);
          const x = outerX * u;
          return [x, y, stern(x)];
        },
        band.material,
        side < 0
      );
    }
  }

  // Bright stem strip.
  addTube(
    scene,
    root,
    'Bow stem band',
    materials.chrome,
    [
      new Vector3(0, -0.046, 2.05),
      new Vector3(0, 0.089, 2.059),
      new Vector3(0, railHeight(2.05) - 0.02, 2.056),
      new Vector3(0, railHeight(2.05) + 0.015, 2.018)
    ],
    0.024
  );
}

function createCockpit(
  scene: Scene,
  root: BABYLON.TransformNode,
  materials: LaunchMaterials
): void {
  const lip: BABYLON.Vector3[] = [];
  for (let i = 0; i <= 16; i++) {
    lip.push(new Vector3(-opening(-0.792) + (2 * opening(-0.792) * i) / 16, 0, -0.792));
  }
  for (let i = 0; i <= 26; i++) {
    const z = -0.792 + (1.41 * i) / 26;
    lip.push(new Vector3(-opening(z), 0, z));
  }
  for (let i = 0; i <= 16; i++) {
    lip.push(new Vector3(opening(0.618) - (2 * opening(0.618) * i) / 16, 0, 0.618));
  }
  for (let i = 26; i >= 0; i--) {
    const z = -0.792 + (1.41 * i) / 26;
    lip.push(new Vector3(opening(z), 0, z));
  }
  addTube(
    scene,
    root,
    'Cockpit dark welt',
    materials.walnut,
    lip.map((p) => new Vector3(p.x, deckHeight(p.x, p.z) + 0.01, p.z)),
    0.044,
    true
  );
  addTube(
    scene,
    root,
    'Cockpit ivory piping',
    materials.ivory,
    lip.map((p) => new Vector3(p.x, deckHeight(p.x, p.z) + 0.027, p.z)),
    0.012,
    true
  );

  addGrid(
    scene,
    root,
    'Cockpit inner walls',
    lip.length,
    2,
    (u, v) => {
      const p = lip[Math.min(lip.length - 1, Math.round(u * (lip.length - 1)))]!;
      const top = deckHeight(p.x, p.z);
      return [p.x, 0.075 + v * (top - 0.075), p.z];
    },
    materials.mahogany
  );
  addBox(
    scene,
    root,
    'Cockpit floor',
    materials.dark,
    new Vector3(0, 0.064, -0.09),
    new Vector3(1.25, 0.045, 1.31)
  );
  addBox(
    scene,
    root,
    'Aft bench base',
    materials.walnut,
    new Vector3(0, 0.085, -0.38),
    new Vector3(1.08, 0.18, 0.48)
  );
  addBox(
    scene,
    root,
    'Aft bench cushion',
    materials.hide,
    new Vector3(0, 0.19, -0.36),
    new Vector3(1.02, 0.13, 0.43)
  );
  addBox(
    scene,
    root,
    'Aft bench backrest',
    materials.hide,
    new Vector3(0, 0.29, -0.65),
    new Vector3(1.02, 0.2, 0.13),
    -0.08
  );
  for (const side of [-1, 1]) {
    addBox(
      scene,
      root,
      `Cockpit armrest ${side}`,
      materials.walnut,
      new Vector3(side * 0.53, 0.205, -0.34),
      new Vector3(0.11, 0.1, 0.58),
      side * 0.05
    );
  }
  addBox(
    scene,
    root,
    'Dashboard',
    materials.walnut,
    new Vector3(0, 0.275, 0.47),
    new Vector3(1.18, 0.22, 0.18)
  );
  addBox(
    scene,
    root,
    'Instrument fascia',
    materials.cedar,
    new Vector3(0, 0.31, 0.36),
    new Vector3(1.1, 0.12, 0.03)
  );

  for (const x of [-0.39, -0.1, 0.2, 0.48]) {
    const gauge = MeshBuilder.CreateCylinder(
      `Dashboard gauge ${x}`,
      {
        diameter: 0.078,
        height: 0.014,
        tessellation: 24
      },
      scene
    );
    gauge.position.set(x, 0.319, 0.338);
    gauge.rotation.x = Math.PI / 2;
    gauge.material = materials.chrome;
    gauge.parent = root;
    const dial = MeshBuilder.CreateCylinder(
      `Gauge dial ${x}`,
      {
        diameter: 0.061,
        height: 0.016,
        tessellation: 24
      },
      scene
    );
    dial.position.set(x, 0.319, 0.326);
    dial.rotation.x = Math.PI / 2;
    dial.material = materials.ivory;
    dial.parent = root;
  }
}

function createWindshield(
  scene: Scene,
  root: BABYLON.TransformNode,
  materials: LaunchMaterials
): void {
  const panel = (u: number, t: number): [number, number, number] => [
    u * (0.624 - 0.026 * t),
    deckHeight(0.59 * u, 0.625) + 0.03 + 0.337 * t - 0.034 * u * u * t,
    0.65 - 0.176 * t - 0.38 * Math.abs(u) ** 2.64
  ];
  addGrid(
    scene,
    root,
    'Curved tinted windshield',
    32,
    8,
    (u, v) => panel(2 * v - 1, u),
    materials.glass
  );
  for (const t of [0, 0.027, 0.979, 1]) {
    const points = [...Array(33).keys()].map((i) => {
      const [x, y, z] = panel(i / 16 - 1, t);
      return new Vector3(x, y, z);
    });
    addTube(
      scene,
      root,
      `Windshield frame ${t}`,
      t === 0.027 || t === 0.979 ? materials.dark : materials.chrome,
      points,
      t === 0 ? 0.032 : 0.018
    );
  }
  for (const u of [-1, 0, 1]) {
    const points = [...Array(11).keys()].map((i) => {
      const [x, y, z] = panel(u, i / 10);
      return new Vector3(x, y, z);
    });
    addTube(
      scene,
      root,
      `Windshield upright ${u}`,
      materials.chrome,
      points,
      u === 0 ? 0.018 : 0.024
    );
  }
  const blade = [...Array(12).keys()].map((i) => {
    const [x, y, z] = panel(-0.72 + (0.55 * i) / 11, 0.12 + (0.023 * i) / 11);
    return new Vector3(x, y + 0.006, z + 0.008);
  });
  addTube(scene, root, 'Windshield wiper', materials.dark, blade, 0.011);
}

function createBrightwork(
  scene: Scene,
  root: BABYLON.TransformNode,
  materials: LaunchMaterials
): void {
  for (const side of [-1, 1]) {
    // Transom exhausts, lifting eyes, and side vents.
    const x = side * 0.432;
    const outlet = MeshBuilder.CreateCylinder(
      `Exhaust outlet ${side}`,
      {
        diameter: 0.096,
        height: 0.024,
        tessellation: 24
      },
      scene
    );
    outlet.position.set(x, 0.148, stern(x) - 0.02);
    outlet.rotation.x = Math.PI / 2;
    outlet.material = materials.chrome;
    outlet.parent = root;

    addBox(
      scene,
      root,
      `Engine vent bezel ${side}`,
      materials.chrome,
      new Vector3(side * 0.551, deckHeight(side * 0.551, -1.353) + 0.026, -1.353),
      new Vector3(0.21, 0.025, 0.35)
    );
    for (let vane = -3; vane <= 3; vane++) {
      addBox(
        scene,
        root,
        `Engine vent louver ${side} ${vane}`,
        materials.silver,
        new Vector3(side * 0.551, deckHeight(side * 0.551, -1.353) + 0.044, -1.353 + vane * 0.039),
        new Vector3(0.17, 0.012, 0.014)
      );
    }
    for (const z of [-1.79, -0.95, 1.22]) {
      const cleat = MeshBuilder.CreateTorus(
        `Deck cleat ${side} ${z}`,
        {
          diameter: 0.12,
          thickness: 0.018,
          tessellation: 16
        },
        scene
      );
      cleat.position.set(side * beam(z) * 0.875, deckHeight(side * beam(z) * 0.875, z) + 0.03, z);
      cleat.rotation.x = Math.PI / 2;
      cleat.material = materials.chrome;
      cleat.parent = root;
    }
  }
  for (const z of [-1.77, -0.98]) {
    const x = 0;
    addBox(
      scene,
      root,
      `Hatch hinge ${z}`,
      materials.chrome,
      new Vector3(x, deckHeight(x, z) + 0.014, z),
      new Vector3(0.46, 0.018, 0.025)
    );
  }
  addEllipsoid(
    scene,
    root,
    'Bow lamp base',
    materials.chrome,
    new Vector3(0, deckHeight(0, 1.79) + 0.04, 1.79),
    new Vector3(0.12, 0.06, 0.17)
  );
  for (const side of [-1, 1]) {
    addEllipsoid(
      scene,
      root,
      `Navigation light ${side}`,
      side > 0 ? materials.red : materials.green,
      new Vector3(side * 0.043, deckHeight(0, 1.79) + 0.075, 1.79),
      new Vector3(0.04, 0.05, 0.09)
    );
  }
}

function createRunningGear(
  scene: Scene,
  root: BABYLON.TransformNode,
  materials: LaunchMaterials
): { propeller: BABYLON.Mesh; rudder: BABYLON.Mesh } {
  addTube(
    scene,
    root,
    'Propeller shaft',
    materials.bronze,
    [new Vector3(0, -0.29, -1.61), new Vector3(0, -0.36, -1.43), new Vector3(0, -0.42, -1.27)],
    0.03
  );
  const propeller = new Mesh('Three blade bronze propeller', scene);
  const blades = [];
  for (let i = 0; i < 3; i++) {
    const angle = (TAU * i) / 3;
    const blade = MeshBuilder.CreateSphere(
      `Propeller blade ${i}`,
      { diameter: 1, segments: 12 },
      scene
    );
    blade.scaling.set(0.055, 0.13, 0.018);
    blade.position.set(0.07 * Math.cos(angle), 0.07 * Math.sin(angle), 0);
    blade.rotation.z = angle;
    blade.material = materials.bronze;
    blade.parent = propeller;
    blades.push(blade);
  }
  const hub = MeshBuilder.CreateCylinder(
    'Propeller hub',
    { diameter: 0.07, height: 0.12, tessellation: 16 },
    scene
  );
  hub.material = materials.bronze;
  hub.parent = propeller;
  propeller.position.set(0, -0.45, -1.61);
  propeller.parent = root;
  propeller.isPickable = false;
  const rudder = MeshBuilder.CreateBox(
    'Balanced spade rudder',
    { width: 0.025, height: 0.28, depth: 0.15 },
    scene
  );
  rudder.position.set(0, -0.48, -1.87);
  rudder.material = materials.bronze;
  rudder.parent = root;
  rudder.isPickable = false;
  return { propeller, rudder };
}

function createHelm(
  scene: Scene,
  root: BABYLON.TransformNode,
  materials: LaunchMaterials
): BABYLON.Mesh {
  const wheel = MeshBuilder.CreateTorus(
    'Bentwood three spoke helm',
    {
      diameter: 0.294,
      thickness: 0.03,
      tessellation: 32
    },
    scene
  );
  wheel.position.set(-0.274, 0.467, 0.157);
  wheel.rotation.x = Math.PI / 2;
  wheel.material = materials.mahogany;
  wheel.parent = root;
  for (let i = 0; i < 3; i++) {
    const angle = (TAU * i) / 3;
    addTube(
      scene,
      root,
      `Helm spoke ${i}`,
      materials.chrome,
      [
        new Vector3(-0.274, 0.467, 0.157),
        new Vector3(-0.274 + 0.135 * Math.sin(angle), 0.467 + 0.135 * Math.cos(angle), 0.157)
      ],
      0.009
    );
  }
  const hub = MeshBuilder.CreateCylinder(
    'Helm hub',
    { diameter: 0.08, height: 0.035, tessellation: 20 },
    scene
  );
  hub.position.copyFrom(wheel.position);
  hub.rotation.x = Math.PI / 2;
  hub.material = materials.chrome;
  hub.parent = root;
  return wheel;
}

function createSkipper(
  scene: Scene,
  root: BABYLON.TransformNode,
  materials: LaunchMaterials
): void {
  // A deliberately simplified seated skipper, retaining the source pose,
  // cap, sunglasses, flotation vest, and hands-on-helm silhouette.
  const x = -0.274;
  const z = -0.36;
  addEllipsoid(
    scene,
    root,
    'Skipper trousers',
    materials.navy,
    new Vector3(x, 0.29, z - 0.05),
    new Vector3(0.35, 0.18, 0.34)
  );
  addEllipsoid(
    scene,
    root,
    'Skipper chambray shirt',
    materials.linen,
    new Vector3(x, 0.43, z),
    new Vector3(0.31, 0.31, 0.25)
  );
  addEllipsoid(
    scene,
    root,
    'Skipper flotation vest',
    materials.denim,
    new Vector3(x, 0.43, z + 0.015),
    new Vector3(0.36, 0.26, 0.28)
  );
  addBox(
    scene,
    root,
    'Skipper vest trim',
    materials.cedar,
    new Vector3(x, 0.51, z + 0.15),
    new Vector3(0.26, 0.018, 0.015)
  );
  addEllipsoid(
    scene,
    root,
    'Skipper neck',
    materials.skin,
    new Vector3(x, 0.59, z + 0.025),
    new Vector3(0.11, 0.1, 0.11)
  );
  addEllipsoid(
    scene,
    root,
    'Skipper head',
    materials.skin,
    new Vector3(x, 0.66, z + 0.04),
    new Vector3(0.15, 0.19, 0.14)
  );
  addEllipsoid(
    scene,
    root,
    'Skipper hair',
    materials.dark,
    new Vector3(x, 0.715, z + 0.015),
    new Vector3(0.15, 0.07, 0.14)
  );
  addEllipsoid(
    scene,
    root,
    'Skipper cap crown',
    materials.hide,
    new Vector3(x, 0.775, z + 0.035),
    new Vector3(0.18, 0.09, 0.16)
  );
  addBox(
    scene,
    root,
    'Skipper cap brim',
    materials.hide,
    new Vector3(x, 0.752, z + 0.12),
    new Vector3(0.19, 0.018, 0.13)
  );
  for (const side of [-1, 1]) {
    addEllipsoid(
      scene,
      root,
      `Skipper sunglass lens ${side}`,
      materials.dark,
      new Vector3(x + side * 0.038, 0.681, z + 0.108),
      new Vector3(0.054, 0.026, 0.014)
    );
    const shoulder = new Vector3(x + side * 0.15, 0.54, z + 0.02);
    const hand = new Vector3(
      -0.274 + side * 0.147 * Math.cos(0.643),
      0.467 + 0.147 * Math.sin(0.643),
      0.157
    );
    const elbow = Vector3.Lerp(shoulder, hand, 0.55).add(new Vector3(side * 0.035, -0.02, 0.03));
    addTube(scene, root, `Skipper sleeve ${side}`, materials.linen, [shoulder, elbow, hand], 0.09);
    addEllipsoid(
      scene,
      root,
      `Skipper hand ${side}`,
      materials.skin,
      hand,
      new Vector3(0.07, 0.05, 0.06)
    );
    addEllipsoid(
      scene,
      root,
      `Skipper shoe ${side}`,
      materials.dark,
      new Vector3(x + side * 0.12, 0.16, 0.22),
      new Vector3(0.12, 0.07, 0.2)
    );
  }
}

/**
 * Build the 4.1 m cedar lake runabout from Babylon meshes and materials.
 * The returned model owns its meshes and materials; call dispose() when removed.
 */
export function createLakeLaunch(scene: Scene, options: LakeLaunchOptions = {}): LakeLaunchModel {
  const root = new TransformNode(options.name ?? 'Lake cedar runabout', scene);
  root.position.copyFrom(options.position ?? Vector3.Zero());
  root.rotation.y = options.heading ?? 0;
  root.metadata = {
    model: 'lakeLaunch',
    lengthMeters: 4.1,
    bowDirection: '+z'
  };

  const materials: LaunchMaterials = {
    mahogany: makeMaterial(scene, 'Launch mahogany', COLORS.mahogany, 0.27),
    cedar: makeMaterial(scene, 'Launch cedar', COLORS.cedar, 0.3),
    walnut: makeMaterial(scene, 'Launch walnut', COLORS.walnut, 0.32),
    ivory: makeMaterial(scene, 'Launch ivory boot stripe', COLORS.ivory, 0.44),
    navy: makeMaterial(scene, 'Launch navy hull', COLORS.navy, 0.4),
    hide: makeMaterial(scene, 'Launch leather upholstery', COLORS.hide, 0.78),
    dark: makeMaterial(scene, 'Launch dark details', COLORS.dark, 0.5),
    silver: makeMaterial(scene, 'Launch silver details', COLORS.silver, 0.22, 0.72),
    chrome: makeMaterial(scene, 'Launch polished chrome', COLORS.silver, 0.14, 0.85),
    bronze: makeMaterial(scene, 'Launch bronze running gear', COLORS.bronze, 0.24, 0.68),
    glass: makeMaterial(scene, 'Launch tinted windshield', 0x8aa9a9, 0.18, 0.08, 0.24),
    linen: makeMaterial(scene, 'Skipper chambray', 0x748998, 0.8),
    denim: makeMaterial(scene, 'Skipper flotation vest', 0x344855, 0.7),
    skin: makeMaterial(scene, 'Skipper skin', 0xa66f50, 0.83),
    red: makeMaterial(scene, 'Port navigation light', 0xef4032, 0.26),
    green: makeMaterial(scene, 'Starboard navigation light', 0x119462, 0.26)
  };

  materials.bronze.diffuseColor.scaleInPlace(0.5);
  materials.bronze.specularColor.scaleInPlace(0.12);

  for (const material of [materials.mahogany, materials.cedar, materials.walnut]) {
    new LaunchWoodGrain(material);
  }

  createHull(scene, root, materials);
  createCockpit(scene, root, materials);
  createWindshield(scene, root, materials);
  createBrightwork(scene, root, materials);
  const runningGear = createRunningGear(scene, root, materials);
  createHelm(scene, root, materials);
  if (options.showSkipper !== false) createSkipper(scene, root, materials);

  let disposed = false;
  return {
    root,
    animate(timeSeconds: number, steering = 0, speed = 0): void {
      if (disposed) return;
      runningGear.propeller.rotation.z = timeSeconds * (3 + 1.86 * Math.max(0, speed));
      runningGear.rudder.rotation.y = 0.79 * Math.max(-1, Math.min(1, steering));
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      root.dispose(false, false);
      Object.values(materials).forEach((material) => material.dispose());
    }
  };
}
