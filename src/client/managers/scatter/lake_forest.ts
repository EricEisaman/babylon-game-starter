// Ported from sigma-water @ 833ee57
// packages/sigma-water-core/src/lib/lake/LakeForest.ts
// Deviation: createLakeForest returns { meshes, dispose } instead of Mesh[] so the
// starter lifecycle can remove the two scene.onBeforeRenderObservable observers
// (gust time + grass strip culling) on environment switch (docs/project/PLAN.md §13).
import {
  Material,
  Mesh,
  ShaderLanguage,
  ShaderMaterial,
  ShadowDepthWrapper,
  Texture,
  Vector3,
  VertexData
} from '@babylonjs/core';

import { LIGHTING_DEFAULTS } from '../../config/assets';
import {
  center,
  ground,
  level,
  noise,
  rand,
  smooth,
  width,
  ZMAX,
  ZMIN
} from '../terrain/lake_world';

import { forestFragmentShaderGLSL } from './forest_fragment_shader';
import { forestVertexShaderGLSL } from './forest_vertex_shader';
import { scatterStreamSeed } from './scatter_seed';

import type { Observer, Scene } from '../../types/babylon_types';
import type { SunShadowState } from '../../types/lighting';
import type {
  ResolvedScatterKindConfig,
  ScatterRockPlacement,
  ScatterTrunkPlacement
} from '../../types/scatter';

type Tint = [number, number, number];
type Tile = [number, number, number, number];
type Path = [number, number, number, number][];
type Random = () => number;

const { cos, sin, PI, abs, floor } = Math;
const AMBIENT_STRENGTH_DIVISOR = 1.21;
const outlines: [number, number][][] = [
  [
    [0, 0.55],
    [0.13, 1],
    [0.53, 0.88],
    [1, 0.11]
  ],
  [
    [0, 0.55],
    [0.22, 1],
    [0.62, 0.8],
    [1, 0.15]
  ],
  [
    [0, 0.37],
    [0.47, 0.98],
    [0.79, 0.77],
    [1, 0.21]
  ],
  [
    [0, 0.94],
    [0.41, 0.86],
    [1, 0.12]
  ],
  [
    [0, 0.51],
    [0.29, 1],
    [0.68, 0.82],
    [1, 0.31]
  ],
  [
    [0, 0.19],
    [0.257, 1],
    [0.78, 1],
    [1, 0.54]
  ]
];
const tiles: Tile[] = [...Array(20).keys()].map((i) => {
  const x = i >= 16 ? (i - 16) * 512 : i < 7 ? i * 320 : i === 15 ? 1792 : ((i - 7) % 4) * 512;
  const y = i >= 16 ? 2048 : i < 7 ? 0 : i < 11 || i === 15 ? 1024 : 1536;
  const w = i < 6 ? 320 : i === 6 ? 128 : i === 10 || i === 15 ? 256 : 512;
  const h = i < 7 ? 1024 : 512;
  return [(x + 5) / 2048, 1 - (y + h - 5) / 2560, (w - 10) / 2048, (h - 10) / 2560];
});

class ForestMaterial extends ShaderMaterial {
  readonly alphaCutOff = 0.22;

  constructor(
    scene: Scene,
    readonly atlas: BABYLON.Texture
  ) {
    super(
      'lakeForest',
      scene,
      { vertexSource: forestVertexShaderGLSL, fragmentSource: forestFragmentShaderGLSL },
      {
        attributes: ['position', 'normal', 'color', 'uv', 'flutter', 'billboard'],
        uniforms: [
          'worldViewProjection',
          'cameraPosition',
          'gustTime',
          'sunDirection',
          'sunMatrix',
          'ambientStrength',
          'sunStrength'
        ],
        samplers: ['foliageAtlas', 'sunDepth'],
        needAlphaTesting: true,
        shaderLanguage: ShaderLanguage.GLSL
      }
    );
  }

  override getAlphaTestTexture(): BABYLON.Texture {
    return this.atlas;
  }
}

// Source forest Patch geometry, accumulated into spatially bounded meshes.
class ForestPatch {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private uvs: number[] = [];
  private flutter: number[] = [];
  private billboards: number[] = [];
  private indices: number[] = [];

  private get count(): number {
    return this.positions.length / 3;
  }

  private point(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    tile: Tile,
    u: number,
    v: number,
    tint: Tint,
    light: number,
    movement: number,
    offset = 0
  ): void {
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.colors.push(tint[0] * light, tint[1] * light, tint[2] * light, 1);
    this.uvs.push(tile[0] + tile[2] * u, tile[1] + tile[3] * v);
    this.flutter.push(movement);
    this.billboards.push(offset);
  }

  private triangle(a: number, b: number, c: number): void {
    this.indices.push(a, c, b);
  }

  private quad(): void {
    const i = this.count - 4;
    this.triangle(i, i + 1, i + 2);
    this.triangle(i + 1, i + 3, i + 2);
  }

  foliage(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    angle: number,
    tileIndex: number,
    tint: Tint,
    leanX: number,
    leanZ: number,
    strength: number,
    single = false,
    crop = 0
  ): void {
    const tile = tiles[tileIndex]!;
    const dx = cos(angle),
      dz = sin(angle);
    const tree = tileIndex < 6;
    if (tree && single && crop === 0) {
      for (const [t, fraction] of outlines[tileIndex]!) {
        for (const side of [-1, 1]) {
          const s = side * fraction * 0.5;
          const a = s * w;
          this.point(
            x + dx * a + leanX * t,
            y + h * t,
            z + dz * a + leanZ * t,
            dx * s,
            1,
            dz * s,
            tile,
            0.5 + s * (dx < 0 ? -1 : 1),
            t,
            tint,
            0.44 + 0.57 * t,
            strength * t,
            a
          );
        }
        if (t > 0) this.quad();
      }
      return;
    }
    for (let top = 0; top <= 1; top++) {
      for (const side of [-1, 1]) {
        const a = side * w * (top || tree ? 0.5 : 0.36);
        const spread = side * (tree ? 0.53 : 0.86);
        this.point(
          x + dx * a + leanX * top,
          y + h * top,
          z + dz * a + leanZ * top,
          dx * spread,
          1,
          dz * spread,
          tile,
          (side * (single && dx < 0 ? -1 : 1) + 1) / 2,
          top || crop,
          tint,
          top ? 1.09 : tree ? 0.59 : 0.24,
          strength * top,
          single ? a : 0
        );
      }
    }
    this.quad();
  }

  tuft(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    a: number,
    id: number,
    tint: Tint,
    slant: number,
    bed: (x: number, z: number) => number,
    trim?: number,
    inlet = false
  ): void {
    const ax = cos(a),
      az = sin(a),
      tile = tiles[id]!,
      bank = trim !== undefined;
    const spread = w * (inlet ? 0.244 : bank ? 0.16 : 0.27),
      top = w * (bank ? 0.292 : 0.5);
    const left = bed(x - ax * spread, z - az * spread),
      right = bed(x + ax * spread, z + az * spread);
    const cap = h * (inlet ? 0.104 : 0.042);
    const rise = bank ? Math.min(cap, Math.max(-cap, (right - left) * 0.5)) : 0;
    const burial = inlet ? 0.08 + Math.max(0, 0.23 + level(z) - y) : 0.04;
    const root = bank ? Math.min(y, left + rise, right - rise) - burial : 0;
    for (let j = 0; j < 2; j++)
      for (const s of [-1, 1]) {
        const out = s * (j ? top : spread);
        const px = x + ax * out,
          pz = z + az * out;
        const elevation = bank
          ? (j ? y + h * (0.93 - trim) : root) + (rise * out) / spread
          : j
            ? y + h * (0.93 + s * 0.067)
            : s < 0
              ? left
              : right;
        this.point(
          px - j * az * slant,
          elevation - h * 0.106 - 0.013,
          pz + j * ax * slant,
          ax * s * 0.55 - az * 0.56,
          0.51 + j * 0.42,
          az * s * 0.55 + ax * 0.56,
          tile,
          (s + 1) / 2,
          j,
          tint,
          j ? 1.16 : bank ? 0.06 : 0.17,
          j * h * 0.095
        );
      }
    this.quad();
  }

  private stem(path: Path, bark: Tint, sides = 3): void {
    const tangent = new Vector3(),
      u = new Vector3(0, 0, 1),
      v = new Vector3();
    for (let j = 0; j < path.length; j++) {
      const [x, y, z, r] = path[j]!;
      const last = path[Math.max(0, j - 1)]!,
        next = path[Math.min(path.length - 1, j + 1)]!;
      tangent.set(next[0] - last[0], next[1] - last[1], next[2] - last[2]).normalize();
      if (abs(Vector3.Dot(tangent, u)) > 0.999) u.set(1, 0, 0);
      Vector3.CrossToRef(tangent, u, v);
      v.normalize();
      Vector3.CrossToRef(v, tangent, u);
      const first = this.count;
      for (let i = 0; i < sides; i++) {
        const a = (2 * PI * i) / sides;
        const p = u.scale(cos(a)).add(v.scale(sin(a)));
        this.point(
          x + p.x * r,
          y + p.y * r,
          z + p.z * r,
          p.x,
          p.y,
          p.z,
          tiles[6]!,
          i / sides,
          j / (path.length - 1),
          bark,
          0.85 + 0.12 * p.y,
          0
        );
        if (j > 0) {
          const l = first + i,
            m = first + ((i + 1) % sides);
          this.triangle(l - sides, m - sides, l);
          this.triangle(m - sides, m, l);
        }
      }
    }
  }

  spray(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    a: number,
    reach: number,
    roll: number,
    id: number,
    tint: Tint,
    light: number,
    detailed = false
  ): void {
    const tile = tiles[id]!,
      ax = cos(a),
      az = sin(a);
    const down = id === 18,
      steps = detailed ? 2 : 1,
      flip = ax < 0 ? -1 : 1;
    const flex = down ? 0.091 : 0.036;
    for (let j = 0; j <= steps; j++) {
      const t = j / steps,
        d = down ? 1 - t : t,
        arch = 4 * t * (1 - t);
      for (let i = -1; i <= 1; i++) {
        const s = 0.5 * w * i;
        const spread = s * (down ? 0.96 - 0.25 * d : 0.76 + 0.25 * d);
        const bow = h * (d * reach + arch * 0.094) - i * i * w * (0.15 + 0.108 * d);
        const py = y + (down ? t - 0.77 : t) * h + roll * s - i * i * 0.084 * h;
        const ny = down ? 0.17 + 0.96 * t : 0.31 + 0.81 * t;
        const radial = 1.03 - 0.61 * t;
        const ao = down ? 0.69 + 0.43 * t : 0.39 + 0.85 * t;
        this.point(
          x + ax * bow - az * spread,
          py,
          z + az * bow + ax * spread,
          ax * radial - az * i * 0.69,
          ny,
          az * radial + ax * i * 0.69,
          tile,
          (flip * i + 1) * 0.5,
          t,
          tint,
          light * ao,
          flex * d
        );
      }
      if (j > 0) {
        const n = this.count;
        for (let k = n - 3; k < n - 1; k++) {
          this.triangle(k - 3, k - 2, k);
          this.triangle(k - 2, k + 1, k);
        }
      }
    }
  }

  broadleaf(
    x: number,
    y: number,
    z: number,
    h: number,
    w: number,
    tint: Tint,
    rng: Random,
    side: number,
    alder: boolean
  ): void {
    const phase = 2 * PI * rng(),
      sw = sin(phase);
    const bark: Tint = alder ? [1.06, 1.28, 1.29] : [1.79, 2.41, 2.98];
    const bendX = h * (-side * 0.061 + 0.086 * sw),
      bendZ = h * (rng() - 0.5) * 0.23;
    const r = h * (0.009 + 0.008 * rng());
    const px = (t: number): number => x + t * bendX + 0.037 * h * sin(t * 5) * cos(phase);
    const pz = (t: number): number => z + t * bendZ + 0.037 * h * sin(t * 5) * sw;
    const start = 0.13 + 0.23 * rng();
    const path: Path = [-0.046, 0.031, start, 0.52, 0.82].map((t) => [
      px(t),
      y + t * h,
      pz(t),
      r * (1.08 - t) * (t < 0 ? 1.8 : 1)
    ]);
    this.stem(path, bark, 6);
    const count = 14;
    for (let j = 0; j < count; j++) {
      const t = (j + rng() * 0.86) / count,
        f = start + (0.76 - start) * t;
      const a = phase + j * 2.4 + (rng() - 0.5) * 1.43;
      const d = w * (0.16 + 0.14 * rng()) * (1 - 0.82 * t * t),
        sy = y + f * h;
      const k = sy < path[3]![1] ? 2 : 3;
      const u = (sy - path[k]![1]) / (path[k + 1]![1] - path[k]![1]);
      const sx = path[k]![0] * (1 - u) + path[k + 1]![0] * u;
      const sz = path[k]![2] * (1 - u) + path[k + 1]![2] * u;
      const ex = sx + cos(a) * d,
        ez = sz + sin(a) * d;
      const ey = sy + h * (0.058 + 0.097 * rng()) * (1 - 0.65 * t);
      const height = (0.22 + 0.18 * rng()) * h * (1 - 0.23 * t);
      const span = w * (0.54 + 0.31 * rng()) * (1 - 0.36 * t * t);
      const reach = 0.15 + 0.37 * rng(),
        roll = (rng() - 0.5) * 0.55;
      const light = (0.75 + 0.31 * t) * (0.78 + 0.41 * rng());
      this.stem(
        [
          [sx, sy, sz, r * 0.44],
          [ex, ey, ez, r * 0.093]
        ],
        bark
      );
      this.spray(ex, ey, ez, span, height, a, reach, roll, alder ? 17 : 16, tint, light, true);
    }
  }

  pine(
    x: number,
    y: number,
    z: number,
    h: number,
    tint: Tint,
    rng: Random,
    rootGround: ((x: number, z: number) => number) | null,
    lean = 0
  ): void {
    const open = rng() > 0.52,
      exposed = abs(lean) > 0.3;
    const girth = h * (0.008 + rng() * 0.0065) * (exposed ? 1.54 : 1);
    const radius = h * (0.126 + rng() * 0.086) * (exposed ? 1.79 : lean ? 1.21 : 1);
    const dx = ((rng() - 0.5) * 0.102 + lean) * h,
      dz = (rng() - 0.5) * h * 0.102;
    const start = open ? 0.27 + rng() * 0.26 : 0.04 + rng() * 0.15;
    const phase = rng() * PI * 2,
      bark: Tint = [1.07, 0.99, 0.93],
      sides = 8;
    const bowX = (rng() - 0.5) * girth * 4,
      bowZ = (rng() - 0.5) * girth * 4;
    const sweep = exposed ? 0.29 * dx : 0;
    const axisX = (f: number): number => x + dx * f + (bowX + sweep) * sin(PI * f);
    const axisZ = (f: number): number => z + dz * f + bowZ * sin(PI * f);
    const ring = (f: number, r: number, v: number, c: number): void => {
      const base = this.count;
      for (let i = 0; i <= sides; i++) {
        const a = (i * 2 * PI) / sides + phase;
        const lobe = r * (1 + (f < 0.03 ? 0.19 * cos(3 * a) : 0.032 * cos(3 * a)));
        this.point(
          axisX(f) + cos(a) * lobe,
          y + h * f,
          axisZ(f) + sin(a) * lobe,
          cos(a),
          0.11,
          sin(a),
          tiles[6]!,
          i / sides,
          v,
          bark,
          c,
          f * f * 0.054
        );
        if (v > 0 && i > 0) {
          const p = base + i;
          this.triangle(p - 1, p - sides - 2, p);
          this.triangle(p, p - sides - 2, p - sides - 1);
        }
      }
    };
    ring(-0.038, girth * 2.14, 0, 0.15);
    ring(0.042, girth, 0.2, 0.89);
    ring(0.42, girth * 0.68, 1, 0.83);
    ring(0.42, girth * 0.68, 0, 0.83);
    ring(0.716, girth * 0.36, 0.61, 0.68);
    ring(0.999, girth * 0.017, 1, 0.89);
    if (rootGround && h > 12) {
      for (let i = 0; i < 4; i++) {
        const a = phase + 1.57 * i,
          ax = cos(a),
          az = sin(a);
        const length = girth * (6 + 1.2 * sin(phase + i));
        for (let j = 0; j < 3; j++) {
          const t = j * 0.5,
            bend = j === 1 ? girth * 0.69 * sin(3 * a) : 0;
          const rx = x + ax * t * length - az * bend,
            rz = z + az * t * length + ax * bend;
          const ry = rootGround(rx, rz),
            size = girth * (1 - t * 0.98),
            base = this.count;
          for (let k = -1; k <= 1; k++) {
            this.point(
              rx - az * size * k * 0.89,
              ry - 0.08 + (k === 0 ? size * (j === 0 ? 2.84 : 0.96) : 0),
              rz + ax * size * k * 0.89,
              -az * k,
              0.81,
              ax * k,
              tiles[6]!,
              0.5 + k * 0.24,
              t,
              bark,
              k === 0 ? 0.82 : 0.26,
              0
            );
          }
          if (j > 0)
            for (let k = base; k < base + 2; k++) {
              this.triangle(k - 3, k - 2, k);
              this.triangle(k - 2, k + 1, k);
            }
        }
      }
    }
    const crown = lean ? 0.57 : 0.74;
    this.foliage(
      axisX(crown),
      y + h * crown,
      axisZ(crown),
      h * (lean ? 0.405 : 0.324),
      h * (1.006 - crown),
      phase,
      3,
      tint,
      axisX(1) - axisX(crown),
      axisZ(1) - axisZ(crown),
      0.049,
      true,
      crown
    );
    for (let i = 0; i < start * 23; i++) {
      const f = 0.045 + rng() * (start + 0.04),
        a = phase + i * 2.4 + rng();
      const ax = cos(a),
        az = sin(a),
        length = girth * (1.6 + rng() * 5.8);
      const lift = length * (rng() - 0.54) * 0.77,
        r = girth * (0.11 + 0.14 * rng());
      const base = this.count,
        oy = y + h * f,
        ox = axisX(f),
        oz = axisZ(f);
      for (let j = 0; j < 3; j++) {
        const u = (2 * j * PI) / 3;
        this.point(
          ox + ax * girth * 0.53 - az * sin(u) * r,
          oy + cos(u) * r,
          oz + az * girth * 0.53 + ax * sin(u) * r,
          -az * sin(u),
          cos(u),
          ax * sin(u),
          tiles[6]!,
          j * 0.5,
          0,
          bark,
          0.54,
          0
        );
      }
      this.point(
        ox + ax * length,
        oy + lift,
        oz + az * length,
        ax,
        0.35,
        az,
        tiles[6]!,
        0.5,
        0.3,
        bark,
        0.96,
        0.004
      );
      this.triangle(base, base + 1, base + 3);
      this.triangle(base + 1, base + 2, base + 3);
      this.triangle(base + 2, base, base + 3);
    }
    const count = floor(77 * (1.08 - start * 0.96) * (lean ? 1.23 : 1));
    const fullness = open ? 0.49 : 0.79,
      tilt = (rng() - 0.55) * 0.36;
    for (let i = 0; i < count; i++) {
      const t = (i + rng() * 0.95) / count,
        f = start + (0.994 - start) * t;
      const angle = phase + i * 2.39996 + rng() * 1.2,
        ax = cos(angle),
        az = sin(angle);
      const band = 1 + 0.15 * sin(phase + t * 23) + 0.12 * sin(phase + angle + t * 6);
      const exposure = exposed ? 0.91 + lean * ax : lean ? 0.71 + 0.29 * smooth(0.03, 0.38, t) : 1;
      const length = radius * band * (0.72 + 0.53 * rng()) * (1 - t) ** fullness * exposure + 0.19;
      const pitch = (rng() - 0.5) * 0.49 + 0.36 * t - 0.093 + tilt * (1 - t);
      const tile = tiles[t > 0.76 ? 8 : rng() < 0.37 ? 9 : rng() < 0.44 ? 8 : 7]!;
      const light = (0.64 + 0.53 * t) * (0.78 + rng() * 0.44);
      const roll = (rng() - 0.5) * 2.21,
        twist = (rng() - 0.5) * 1.52;
      const bend = (rng() - 0.5) * 0.45,
        sag = 0.07 + 0.14 * rng();
      for (let j = 0; j <= 2; j++) {
        const u = j * 0.5,
          arch = j === 1 ? 1 : 0,
          d = length * u - girth * (1 - f) * 0.32;
        const spread = length * (j === 0 ? 0.22 : j === 1 ? 0.39 : 0.32),
          a = roll + twist * u;
        for (const side of [-1, 1]) {
          const wing = side * spread,
            tx = sin(a) * wing + arch * bend * length;
          const ty = cos(a) * wing - arch * sag * length,
            offset = side * 0.49 * sin(a);
          this.point(
            axisX(f) + ax * d - az * tx,
            y + h * f + pitch * d + ty,
            axisZ(f) + az * d + ax * tx,
            ax * 0.61 - az * offset,
            0.79 + side * 0.35 * cos(a),
            az * 0.61 + ax * offset,
            tile,
            u,
            (side + 1) / 2,
            tint,
            light * (0.41 + 0.94 * u),
            f * f * 0.042 + u * 0.037
          );
        }
        if (j > 0) this.quad();
      }
      if (length > 1.64 && i % 3 === 0) {
        const a = angle + (i % 2 ? -0.74 : 0.69);
        const tx = axisX(f) + length * (ax * 0.5 - az * bend);
        const tz = axisZ(f) + length * (az * 0.5 + ax * bend);
        const ty = y + h * f + length * (pitch * 0.5 - sag),
          dx = cos(a),
          dz = sin(a);
        for (let j = 0; j < 2; j++)
          for (const side of [-1, 1]) {
            const d = j * length * 0.47,
              fan = length * (0.14 + 0.065 * j) * side;
            this.point(
              tx + dx * d - dz * fan * cos(roll),
              ty + d * (0.21 + 0.34 * t) + fan * sin(roll),
              tz + dz * d + dx * fan * cos(roll),
              dx * 0.72,
              0.7 + side * 0.25,
              dz * 0.72,
              tiles[8]!,
              j,
              (side + 1) * 0.5,
              tint,
              light * (0.62 + 0.46 * j),
              0.02 + 0.036 * j
            );
          }
        this.quad();
      }
    }
  }

  attach(scene: Scene, material: BABYLON.ShaderMaterial, name: string): BABYLON.Mesh {
    const data = new VertexData();
    data.positions = this.positions;
    data.normals = this.normals;
    data.colors = this.colors;
    data.uvs = this.uvs;
    data.indices = this.indices;
    const mesh = new Mesh(name, scene);
    data.applyToMesh(mesh);
    mesh.setVerticesData('flutter', this.flutter, false, 1);
    mesh.setVerticesData('billboard', this.billboards, false, 1);
    mesh.material = material;
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    return mesh;
  }
}

export interface LakeForestResult {
  readonly meshes: BABYLON.Mesh[];
  /** Trunk proxies for tree sites; empty when tree collision is off. */
  readonly trunks: readonly ScatterTrunkPlacement[];
  readonly dispose: () => void;
}

/** Lighting seams published by LightingManager; forest owns no lights. */
export interface LakeForestLighting {
  readonly ambientIntensity: () => number;
  readonly sunIntensity: () => number;
  readonly sunDirectionToSun: () => BABYLON.Vector3;
  readonly shadowState: () => SunShadowState | null;
  readonly addShadowCaster: (mesh: BABYLON.Mesh) => void;
}

export interface LakeForestOptions {
  readonly seed: number;
  readonly rocks: readonly ScatterRockPlacement[];
  readonly trees: ResolvedScatterKindConfig;
}

export function createLakeForest(
  scene: Scene,
  surfaceAt: (x: number, z: number) => number,
  atlasUrl: string,
  lighting: LakeForestLighting,
  options: LakeForestOptions
): LakeForestResult {
  const atlas = new Texture(atlasUrl, scene);
  atlas.anisotropicFilteringLevel = 2;
  const material = new ForestMaterial(scene, atlas);
  material.backFaceCulling = false;
  material.transparencyMode = Material.MATERIAL_ALPHATEST;
  material.setTexture('foliageAtlas', atlas);
  material.shadowDepthWrapper = new ShadowDepthWrapper(material, scene);
  material.setVector3('sunDirection', lighting.sunDirectionToSun());
  material.onBindObservable.add(() => {
    const shadow = lighting.shadowState();
    const effect = material.getEffect();
    if (!shadow || !effect) return;
    effect.setMatrix('sunMatrix', shadow.matrix);
    effect.setDepthStencilTexture('sunDepth', shadow.map);
  });
  let time = 0;
  const observers: Observer<Scene>[] = [];
  observers.push(
    scene.onBeforeRenderObservable.add(() => {
      time += scene.getEngine().getDeltaTime() / 1000;
      material.setFloat('gustTime', time);
      material.setFloat('ambientStrength', lighting.ambientIntensity() / AMBIENT_STRENGTH_DIVISOR);
      material.setFloat('sunStrength', lighting.sunIntensity() / LIGHTING_DEFAULTS.sun.intensity);
      material.setVector3('cameraPosition', scene.activeCamera?.globalPosition ?? Vector3.Zero());
    })
  );

  const patches = new Map<string, ForestPatch>();
  const patch = (x: number, z: number): ForestPatch => {
    const key = `${floor(z / 71)}:${floor(x / 100)}`;
    let batch = patches.get(key);
    if (!batch) {
      batch = new ForestPatch();
      patches.set(key, batch);
    }
    return batch;
  };
  const bins = new Map<number, ScatterRockPlacement[]>();
  for (const rock of options.rocks) {
    const m = Math.max(rock.rx, rock.rz) + 0.35;
    for (let k = floor((rock.z - m) / 6); k <= floor((rock.z + m) / 6); k++) {
      let bin = bins.get(k);
      if (!bin) {
        bin = [];
        bins.set(k, bin);
      }
      bin.push(rock);
    }
  }
  const blocked = (x: number, y: number, z: number, pad: number): boolean =>
    bins
      .get(floor(z / 6))
      ?.some(
        (r) =>
          y < r.y + r.ry * 0.86 &&
          abs(x - r.x) < r.rx + pad &&
          abs(z - r.z) < r.rz + pad &&
          ((x - r.x) / (r.rx + pad)) ** 2 + ((z - r.z) / (r.rz + pad)) ** 2 < 1.02
      ) ?? false;

  const trees = options.trees;
  const trunks: ScatterTrunkPlacement[] = [];
  const recordTrunk = (x: number, y: number, z: number, h: number): void => {
    if (!trees.collision) return;
    trunks.push({
      x,
      y,
      z,
      radius: Math.max(0.18, Math.min(0.55, h * 0.02)),
      height: Math.max(2.5, Math.min(9, h * 0.55))
    });
  };
  const heightOk = (y: number, z: number): boolean =>
    (trees.minHeight === null || y - level(z) >= trees.minHeight) &&
    (trees.maxHeight === null || y - level(z) <= trees.maxHeight);
  const slopeOk = (x: number, z: number): boolean => {
    if (trees.maxSlope === null) return true;
    const base = ground(x, z);
    return (
      abs(ground(x, z + 1) - base) <= trees.maxSlope &&
      abs(ground(x + 1, z) - base) <= trees.maxSlope
    );
  };

  const pick = rand(scatterStreamSeed(options.seed, 1437)),
    shape = rand(scatterStreamSeed(options.seed, 5327)),
    thinning = rand(scatterStreamSeed(options.seed, 9546));
  for (const side of [-1, 1]) {
    for (let row = ZMIN - 92; row < ZMAX + 70; row += 4.15) {
      for (let col = 0; col < 150; col += col < 42 ? 4.45 : 7.5) {
        const z = row + pick() * 3.92,
          distance = col + 1.32 + pick() * 3.58;
        const x = center(z) + side * (width(z) + distance),
          vigor = noise(x * 0.076, z * 0.076);
        if (pick() > ((col > 40 ? 0.57 : 0.72) + 0.39 * vigor) * trees.count) continue;
        const surface = ground(x, z);
        if (
          !heightOk(surface, z) ||
          !slopeOk(x, z) ||
          blocked(x, surface, z, 0.29) ||
          abs(ground(x, z + 1) - surface) > 1.5 ||
          abs(ground(x + 1, z) - surface) > 1.4
        )
          continue;
        const y = surfaceAt(x, z),
          h = (8.5 + pick() * 16.5 + 4.2 * vigor) * (pick() < 0.12 ? 0.51 : 1) * trees.scale;
        const shade = (0.82 + 0.45 * pick()) * (col < 22 ? 1.05 : 0.94);
        const warm = smooth(-0.34, 0.46, noise(x * 0.061, z * 0.081));
        const tint: Tint = [
          shade * (0.75 + warm * 0.47 + pick() * 0.24),
          shade * (0.92 + pick() * 0.19),
          shade * (0.73 + pick() * 0.32 - 0.16 * warm)
        ];
        const batch = patch(x, z);
        if (distance < 16 && row > -137 && row < 214) {
          recordTrunk(x, y, z, h);
          batch.pine(x, y - 0.12, z, h, tint, shape, distance < 4.4 ? surfaceAt : null);
        } else {
          const angle = shape() * PI,
            w = h * (0.29 + shape() * 0.19);
          let tile = floor(shape() * 5);
          const leanX = (shape() - 0.5) * h * 0.066,
            leanZ = (shape() - 0.5) * h * 0.066;
          let reach = 1;
          if (distance > 24 || z > 213) {
            const stand = noise(0.031 * x + 38, 0.039 * z),
              clearing = smooth(0.24, 0.72, stand);
            if (thinning() < 0.73 * clearing + (distance > 73 ? 0.21 : 0)) continue;
            reach = (1 - 0.54 * clearing) * (0.97 - 0.24 * stand);
            if (noise(0.031 * x, 0.034 * z) > 0.24) {
              tile = thinning() < 0.5 ? 0 : 3;
              tint[0] *= 0.78;
              tint[1] *= 0.88;
              tint[2] *= 1.32;
            }
          }
          recordTrunk(x, y, z, h * reach);
          batch.foliage(
            x,
            y - h * 0.052,
            z,
            w * reach,
            h * reach,
            angle,
            tile,
            tint,
            leanX,
            leanZ,
            0.061,
            true
          );
        }
      }
    }
  }
  const hues: Tint[] = [
    [0.58, 0.82, 1.06],
    [0.92, 0.97, 0.76],
    [0.52, 0.79, 0.78],
    [1.03, 1.02, 0.65]
  ];
  const lakeTrees = rand(scatterStreamSeed(options.seed, 11276)),
    headwaterTrees = rand(scatterStreamSeed(options.seed, 2043385462));
  const stands: [number, number, number, number, number, number, number][] = [
    [-67, 294, 27, 17, 24, 47, 0],
    [-76, 278, 22, 9, 12, 24, 2],
    [-42, 310, 14, 14, 32, 21, 1],
    [-34, 287, 17, 12, 13, 28, 2],
    [-22, 303, 13, 14, 9, 15, 3],
    [-18, 336, 26, 13, 19, 25, 0],
    [1, 325, 12, 14, 7, 10, 2],
    [22, 343, 21, 13, 13, 19, 0],
    [16, 331, 17, 13, 17, 21, 1],
    [40, 314, 15, 8, 9, 20, 2],
    [50, 326, 20, 17, 25, 31, 0],
    [62, 299, 26, 11, 17, 30, 3],
    [78, 315, 18, 15, 24, 27, 1],
    [84, 285, 13, 14, 12, 17, 2],
    [1, -264, 31, 21, 19, 48, 1],
    [-9, -243, 21, 11, 13, 24, 2]
  ];
  for (const [cx, cz, rx, rz, maximum, count, dominant] of stands) {
    const woods = cz > 0 ? lakeTrees : headwaterTrees,
      shade = 0.78 + 0.26 * woods();
    for (let i = 0; i < Math.round(count * trees.count); i++) {
      const a = woods() * PI * 2,
        r = Math.sqrt(woods());
      const x = cx + r * rx * cos(a),
        z = cz + r * rz * sin(a),
        y = surfaceAt(x, z);
      if (y < level(z) + 0.28 || !heightOk(y, z) || !slopeOk(x, z)) continue;
      const kind = woods() < 0.81 ? dominant : floor(woods() * 4);
      const gain = shade * (0.74 + woods() * 0.44),
        tint = hues[kind]!.map((c) => c * gain) as Tint;
      const tile =
        kind === 0 ? (woods() < 0.61 ? 0 : 3) : kind === 1 ? [1, 2, 4][floor(3 * woods())]! : 5;
      const gully = abs(x - 19 - 0.19 * (z - 300) + 6.4 * noise(x * 0.063, z * 0.087));
      const opening = smooth(274, 292, z) * (1 - smooth(12, 45, gully));
      const reach = z > 270 && kind === 2 && dominant <= 1 ? 0.61 : 1;
      const h =
        maximum *
        reach *
        (0.59 + 0.62 * woods()) *
        (1.07 - 0.38 * r * r) *
        (1 - 0.69 * opening) *
        trees.scale;
      const w = h * [0.35, 0.51, 0.88, 0.52][kind]! * (0.83 + 0.42 * woods());
      tint[0] *= 1 + 0.46 * opening;
      tint[1] *= 1 + 0.33 * opening;
      recordTrunk(x, y, z, h);
      patch(x, z).foliage(
        x,
        y - h * 0.044,
        z,
        w,
        h,
        woods() * PI,
        tile,
        tint,
        (woods() - 0.5) * h * 0.15,
        (woods() - 0.5) * h * 0.09,
        0.048,
        true
      );
    }
  }
  const thicket = rand(scatterStreamSeed(options.seed, 36352));
  for (let x = -87; x <= 87; x += 2.6 + 3 * thicket()) {
    let z = 268;
    while (z < 317 && surfaceAt(x, z) < level(z) + 0.47) z += 1.1;
    const h0 = 2.1 + 2.4 * thicket(),
      tint: Tint = thicket() < 0.38 ? [0.48, 0.66, 0.72] : [0.69, 0.72, 0.55];
    for (let i = 0; i < Math.round(14 * trees.count); i++) {
      const xx = x + (thicket() - 0.5) * 12,
        zz = z + thicket() ** 1.56 * 16 - 2,
        y = surfaceAt(xx, zz);
      if (
        y < level(zz) + 0.19 ||
        !heightOk(y, zz) ||
        !slopeOk(xx, zz) ||
        noise(xx * 0.113, zz * 0.09) < -0.26
      )
        continue;
      const h = h0 * (0.38 + 0.87 * thicket()) * trees.scale,
        a = thicket() * 2 * PI;
      patch(xx, zz).foliage(
        xx,
        y - 0.14 * h,
        zz,
        h * (1.46 + 0.51 * thicket()),
        h,
        a,
        i % 5 === 0 ? 16 : 17,
        tint,
        cos(a) * h * 0.27,
        sin(a) * h * 0.27,
        0.037,
        true
      );
    }
  }
  const grove = rand(scatterStreamSeed(options.seed, 71831));
  for (const side of [-1, 1]) {
    const positions =
      side < 0 ? [-12, 32, 65, 116, 177, -101, 152, 192] : [-22, -3, 54, -89, 99, 113, 153, 186];
    for (let j = 0; j < Math.round(41 * trees.count); j++) {
      const z0 = positions[j] ?? ZMIN + 18 + grove() * (ZMAX - ZMIN - 31);
      const distance = 1.6 + grove() * (j < positions.length ? 4 : 17);
      const gold = grove() ** 2,
        alder = grove() < 0.58,
        size = (5.6 + grove() * 9.3) * trees.scale;
      const count = floor(4 + grove() * 6);
      for (let k = 0; k < count; k++) {
        const z = z0 + (grove() - 0.5) * 13,
          d = Math.max(0.97, distance + (grove() - 0.5) * 7);
        const x = center(z) + side * (width(z) + d),
          y = surfaceAt(x, z);
        if (
          blocked(x, y, z, 0.25) ||
          !heightOk(y, z) ||
          !slopeOk(x, z) ||
          abs(ground(x, z + 0.65) - y) > 0.7
        )
          continue;
        const h = size * (0.47 + grove() * 0.64),
          w = h * ((alder ? 0.62 : 0.39) + grove() * 0.25);
        const tint: Tint = [0.73 + gold * 0.53, 0.89 + grove() * 0.21, 0.79 + grove() * 0.27],
          batch = patch(x, z);
        if (d < 7.6 && z > -134 && z < 217) {
          recordTrunk(x, y, z, h);
          batch.broadleaf(x, y - 0.079, z, h, w, tint, shape, side, alder);
        } else {
          const leanX = h * ((grove() - 0.5) * 0.28 - side * 0.087),
            leanZ = h * (grove() - 0.5) * 0.25;
          recordTrunk(x, y, z, h);
          batch.foliage(
            x,
            y - h * 0.048,
            z,
            w,
            h,
            grove() * PI,
            5,
            tint,
            leanX,
            leanZ,
            0.086,
            true
          );
        }
      }
    }
  }
  const understory = new Map<number, ForestPatch>(),
    r = rand(scatterStreamSeed(options.seed, 3025));
  const tuftPair = (
    batch: ForestPatch,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    angle: number,
    tile: number,
    tint: Tint,
    margin: number
  ): void => {
    if (z > -4.5 && z < 2.5 && x > center(z) && margin < 1.85) {
      const a = Math.atan2(
        surfaceAt(x + 0.04, z) - surfaceAt(x - 0.04, z),
        surfaceAt(x, z - 0.04) - surfaceAt(x, z + 0.04)
      );
      batch.tuft(x, y, z, w * 0.58, h * 0.73, a, tile, tint, 0.15 * h, surfaceAt, 0.03);
      batch.tuft(
        x,
        y,
        z,
        w * 0.46,
        h * 0.48,
        a + 0.86,
        tile === 12 ? 11 : tile,
        tint,
        0.19 * h,
        surfaceAt,
        0.03
      );
      return;
    }
    if (z > 157 && z < 210 && margin < 1.65) {
      const side = x < center(z) ? -1 : 1;
      const slope = center(z + 0.5) - center(z - 0.5) + side * (width(z + 0.5) - width(z - 0.5));
      if (abs(slope) > 0.68) {
        if (margin < 0.71 && tile !== 13) {
          const toe = -0.07 + 0.08 * sin(angle);
          const dx =
            (side * (toe - margin) * (1 - smooth(0.28, 0.71, margin))) / (1 + slope * slope);
          const tx = x + dx,
            tz = z - slope * dx,
            ty = surfaceAt(tx, tz);
          if (!blocked(tx, ty, tz, 0)) {
            x = tx;
            y = ty;
            z = tz;
          }
        }
        const yaw = Math.atan2(1, slope) + (side < 0 ? PI : 0) + 0.48 * sin(angle);
        const turn = sin(angle * 2) < 0 ? -1 : 1;
        batch.tuft(
          x,
          y,
          z,
          w * 0.8,
          h,
          yaw,
          tile,
          tint,
          h * (0.31 + 0.14 * cos(angle)),
          surfaceAt,
          0.018,
          true
        );
        batch.tuft(
          x,
          y,
          z,
          w * 0.54,
          h * 0.81,
          yaw + turn * (1.19 + 0.28 * cos(angle)),
          tile === 12 || tile === 13 ? 11 : tile,
          tint,
          h * (0.14 + 0.085 * cos(angle)),
          surfaceAt,
          0.09,
          true
        );
        return;
      }
    }
    batch.tuft(x, y, z, w, h, angle, tile, tint, 0.32 * h, surfaceAt);
    batch.tuft(
      x,
      y,
      z,
      w * 1.32,
      h * 0.81,
      angle + 2.23,
      tile === 13 ? 11 : tile,
      tint,
      0.46 * h,
      surfaceAt
    );
  };
  for (const side of [-1, 1]) {
    for (let i = 0; i < Math.round(1400 * trees.count); i++) {
      const z = ZMIN + r() * (ZMAX - ZMIN),
        distance = 0.61 + 22 * r() ** 1.66;
      const x = center(z) + side * (width(z) + distance),
        y = surfaceAt(x, z);
      if (
        blocked(x, y, z, 0) ||
        !heightOk(y, z) ||
        !slopeOk(x, z) ||
        abs(ground(x, z + 0.42) - y) > 0.69
      )
        continue;
      const lush = 0.77 + 0.4 * noise(x * 0.21, z * 0.25);
      const h = (0.63 + (distance > 1.9 ? 3.3 : 1.15) * r() ** 2) * lush * trees.scale;
      const gold = smooth(0.02, 0.6, noise(x * 0.12, z * 0.15));
      const hue = r(),
        tint: Tint = [0.66 + 0.33 * hue + gold * 0.72, 0.81 + gold * 0.11, 0.76 + 0.37 * r()];
      const angle = r() * 2 * PI,
        w = h * (1.09 + r() * 0.79),
        batch = patch(x, z);
      if (distance < 6.4 && z > -143 && z < 212 && h > 0.76) {
        for (let k = 0; k < 3; k++) {
          const a = angle + k * 2.24;
          batch.spray(
            x,
            y - 0.12 * h,
            z,
            w * 0.81,
            h * (k === 0 ? 1 : 0.64 + 0.24 * r()),
            a,
            0.28 + r() * 0.46,
            0.56 * (r() - 0.5),
            distance < 3.5 ? 19 : k === 2 ? 16 : 17,
            tint,
            1
          );
        }
      } else {
        batch.foliage(
          x,
          y - 0.11 * h,
          z,
          w,
          h,
          angle,
          distance < 3.5 || r() < 0.55 ? 15 : 10,
          tint,
          cos(angle) * h * 0.3,
          sin(angle) * h * 0.29,
          0.045,
          true
        );
      }
    }
    for (let i = 0; i < Math.round(11200 * trees.count); i++) {
      const z = ZMIN + r() * (ZMAX - ZMIN),
        distance = 0.21 + 10 * r() ** 1.72;
      const x = center(z) + side * (width(z) + distance),
        y = surfaceAt(x, z);
      if (
        y - level(z) < 0.042 ||
        !heightOk(y, z) ||
        !slopeOk(x, z) ||
        blocked(x, y, z, 0) ||
        abs(ground(x, z + 0.25) - y) > 0.44
      )
        continue;
      const lush = noise(x * 0.38, z * 0.38);
      if (lush < -0.54) continue;
      const sedge = distance < 1.6 && lush > 0.21 && noise(0.71 * x, 0.71 * z) > -0.17;
      const tile =
        lush > 0.48 && r() < 0.21
          ? 13
          : distance > 1.7 && r() < 0.28
            ? 14
            : sedge || r() < 0.17
              ? 12
              : 11;
      const tint: Tint = [0.91 - 0.21 * lush, 0.98, 0.79],
        h = (0.2 + 0.57 * r() + 0.21 * lush) * (sedge ? 1.39 : 1) * trees.scale;
      const angle = r() * 2 * PI,
        w = h * (1.44 + r() * 0.73),
        band = floor(z / 42);
      let batch = understory.get(band);
      if (!batch) {
        batch = new ForestPatch();
        understory.set(band, batch);
      }
      if (distance > 4.3 || z < -130 || z > 214) {
        batch.foliage(x, y - h * 0.12, z, w, h, angle, tile, tint, 0, 0, 0.06 * h, true);
      } else if (z >= 28.5 && z <= 83.5 && y - level(z) < 0.625) {
        const dir = x < center(z) ? 1 : -1,
          flower = tile === 13;
        const yaw = flower ? 1.5 + 0.29 * cos(angle) : 0.73 + 0.45 * sin(angle);
        const lean = flower ? -0.075 : 0.18 + 0.11 * sin(angle);
        batch.tuft(
          x,
          y,
          z,
          w * (flower ? 1.38 : 1),
          h,
          yaw,
          tile,
          tint,
          lean * dir * h,
          surfaceAt,
          tile === 12 ? 0.083 : 0
        );
        batch.tuft(
          x,
          y,
          z,
          w * 0.93,
          h * 0.81,
          2.31 + 0.31 * cos(angle),
          tile === 12 || flower ? 11 : tile,
          tint,
          0.14 * dir * h,
          surfaceAt,
          0.14
        );
      } else {
        tuftPair(batch, x, y, z, w, h, angle, tile, tint, distance);
      }
    }
  }
  const meshes = Array.from(patches, ([key, batch]) =>
    batch.attach(scene, material, `lakeForest:${key}`)
  );
  const grass = Array.from(understory, ([band, batch]) => ({
    band,
    mesh: batch.attach(scene, material, `lakeUnderstory:${band}`)
  }));
  for (const mesh of meshes) lighting.addShadowCaster(mesh);
  for (const strip of grass) lighting.addShadowCaster(strip.mesh);
  observers.push(
    scene.onBeforeRenderObservable.add(() => {
      const z = scene.activeCamera?.globalPosition.z;
      if (z === undefined) return;
      for (const strip of grass) strip.mesh.setEnabled(abs(z - 42 * (strip.band + 0.5)) < 176);
    })
  );
  const allMeshes = meshes.concat(grass.map((strip) => strip.mesh));
  return {
    meshes: allMeshes,
    trunks,
    dispose: () => {
      for (const observer of observers) {
        scene.onBeforeRenderObservable.remove(observer);
      }
      material.dispose(false, true);
      for (const mesh of allMeshes) {
        mesh.dispose();
      }
    }
  };
}
