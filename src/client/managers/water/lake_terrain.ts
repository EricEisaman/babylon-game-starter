// Ported from sigma-water @ 833ee57
// packages/sigma-water-core/src/lib/lake/LakeTerrain.ts
import type { BaseTexture, Scene, UniformBuffer } from '@babylonjs/core';
import {
  Color3,
  MaterialPluginBase,
  Mesh,
  StandardMaterial,
  Texture,
  VertexBuffer,
  VertexData
} from '@babylonjs/core';

import {
  center,
  level,
  LIP,
  noise,
  smooth,
  terrainHeight,
  TOE,
  width,
  ZMAX,
  ZMIN
} from './lake_world';

const bankOffsets = [
  0.34, 0.74, 1.25, 1.9, 2.7, 3.7, 4.9, 6.4, 8, 10, 12.5, 15.5, 19, 23, 28, 34, 42, 53, 65, 80, 98,
  124, 158, 204
];

function bedFraction(v: number, bias: number, weight: number): number {
  return v + (bias - 0.84 * weight * (1 - smooth(0.385, 0.86, v))) * v * (1 - v);
}

class LakeBedTexture extends MaterialPluginBase {
  constructor(
    material: StandardMaterial,
    private readonly sand: Texture
  ) {
    super(material, 'LakeBedTexture', 200);
    this._enable(true);
  }

  override getAttributes(attributes: string[]): void {
    attributes.push('lakeStage');
  }

  override getSamplers(samplers: string[]): void {
    samplers.push('lakeBedSampler');
  }

  override bindForSubMesh(buffer: UniformBuffer): void {
    buffer.setTexture('lakeBedSampler', this.sand);
  }

  override isReadyForSubMesh(): boolean {
    return this.sand.isReadyOrNotBlocking();
  }

  override hasTexture(texture: BaseTexture): boolean {
    return texture === this.sand;
  }

  override getActiveTextures(textures: BaseTexture[]): void {
    textures.push(this.sand);
  }

  override dispose(forceDisposeTextures?: boolean): void {
    if (forceDisposeTextures) {
      this.sand.dispose();
    }
  }

  override getCustomCode(shaderType: string): Record<string, string> | null {
    if (shaderType === 'vertex') {
      return {
        CUSTOM_VERTEX_DEFINITIONS: 'attribute float lakeStage; varying float vLakeStage;',
        CUSTOM_VERTEX_MAIN_BEGIN: 'vLakeStage = lakeStage;'
      };
    }
    if (shaderType === 'fragment') {
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: `
          uniform sampler2D lakeBedSampler;
          varying float vLakeStage;
          float lakeBedHash(vec2 p) {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
          }
          float lakeBedNoise(vec2 p) {
            vec2 cell = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(lakeBedHash(cell), lakeBedHash(cell + vec2(1.0, 0.0)), f.x),
              mix(lakeBedHash(cell + vec2(0.0, 1.0)), lakeBedHash(cell + vec2(1.0)), f.x), f.y);
          }
        `,
        CUSTOM_FRAGMENT_UPDATE_DIFFUSE: `
          float submergedBed = smoothstep(0.0, 0.12, vLakeStage - vPositionW.y);
          vec2 bedPoint = vPositionW.xz;
          vec3 sand = texture2D(lakeBedSampler, bedPoint * 0.53).rgb;
          float mud = lakeBedNoise(bedPoint * 0.18);
          sand *= mix(vec3(0.53, 0.49, 0.35), vec3(0.76, 0.68, 0.47), mud);

          vec2 rockGrid = bedPoint * 0.95;
          vec2 rockCell = floor(rockGrid);
          float rockSeed = lakeBedHash(rockCell);
          float rockSize = lakeBedHash(rockCell + 17.4);
          vec2 rockOffset = vec2(lakeBedHash(rockCell + 3.7), lakeBedHash(rockCell + 9.1)) * 0.20 - 0.10;
          vec2 rockPosition = fract(rockGrid) - 0.5 - rockOffset;
          float rockAngle = lakeBedHash(rockCell + 4.2) * 6.2831853;
          vec2 rockShape = mat2(cos(rockAngle), -sin(rockAngle), sin(rockAngle), cos(rockAngle))
            * rockPosition * vec2(1.0, mix(1.0, 1.7, rockSize));
          float rockRadius = mix(0.045, 0.27, rockSize * rockSize)
            * (0.84 + 0.32 * lakeBedNoise(bedPoint * 7.0));
          float rockEdge = max(0.01, fwidth(length(rockShape)));
          float rockMask = (1.0 - smoothstep(rockRadius - rockEdge, rockRadius + rockEdge, length(rockShape)))
            * step(0.86, rockSeed);
          float stoneGrain = lakeBedNoise(bedPoint * 8.0) * 0.36
            + lakeBedNoise(bedPoint * 23.0) * 0.16;
          float stoneShade = 0.25 + 0.22 * rockSeed + stoneGrain;
          vec3 stone = vec3(0.67, 0.70, 0.66) * stoneShade;
          vec3 lakeFloor = mix(sand, stone, rockMask);

          vec2 weedGrid = bedPoint * 0.8;
          vec2 weedCell = floor(weedGrid);
          float weedSeed = lakeBedHash(weedCell + 21.3);
          vec2 weed = fract(weedGrid) - 0.5
            - (vec2(lakeBedHash(weedCell + 7.3), lakeBedHash(weedCell + 13.7)) - 0.5) * 0.16;
          float bladeA = length(weed * vec2(4.0, 1.1));
          float bladeB = length(vec2(weed.x + weed.y * 0.55, weed.y) * vec2(4.6, 1.3));
          float bladeC = length(vec2(weed.x - weed.y * 0.65, weed.y) * vec2(4.6, 1.3));
          float blade = min(bladeA, min(bladeB, bladeC));
          float weedEdge = max(0.01, fwidth(blade));
          float weedMask = (1.0 - smoothstep(0.21 - weedEdge, 0.21 + weedEdge, blade))
            * step(0.57, weedSeed);
          lakeFloor = mix(lakeFloor, vec3(0.08, 0.18, 0.07) * mix(0.7, 1.3, weedSeed), weedMask * 0.8);
          baseColor.rgb = mix(baseColor.rgb, lakeFloor, submergedBed);
        `
      };
    }
    return null;
  }
}

// Roots and shoreline objects follow the rendered triangles, not the analytic bed.
export function createTerrainSampler(mesh: Mesh): (x: number, z: number) => number {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (!positions || positions.length === 0) {
    throw new Error('Lake terrain has no vertex positions');
  }
  const p = positions;
  const count = p.length / 3;
  const xAt = (i: number): number => p[i * 3]!;
  const yAt = (i: number): number => p[i * 3 + 1]!;
  const zAt = (i: number): number => p[i * 3 + 2]!;
  let cols = 1;
  while (cols < count && zAt(cols) === zAt(0)) cols++;
  const last = count / cols - 1;

  return (x: number, z: number): number => {
    if (z < zAt(0) || z > zAt(last * cols)) return terrainHeight(x, z);
    let a = 0;
    let b = last;
    while (b - a > 1) {
      const mid = (a + b) >> 1;
      if (zAt(mid * cols) < z) a = mid;
      else b = mid;
    }
    const row = a * cols;
    const t = (z - zAt(row)) / (zAt(row + cols) - zAt(row));
    a = row;
    b = row + cols - 1;
    while (b - a > 1) {
      const mid = (a + b) >> 1;
      if ((1 - t) * xAt(mid) + t * xAt(mid + cols) < x) a = mid;
      else b = mid;
    }
    const sx = t * xAt(a + cols) + (1 - t) * xAt(b);
    const sy = t * yAt(a + cols) + (1 - t) * yAt(b);
    const i = x < sx ? a : a + cols;
    return sy + ((x - sx) * (yAt(i + 1) - yAt(i))) / (xAt(i + 1) - xAt(i));
  };
}

// Static, high-quality bed geometry from lake-ref's makeBed, before erosion.
export function createLakeTerrain(scene: Scene, textureUrl: string, bedTextureUrl: string): Mesh {
  const positions: number[] = [];
  const uvs: number[] = [];
  const stages: number[] = [];
  const indices: number[] = [];
  const half = 22;
  const outer = Math.floor(0.75 * half);
  const inner = outer - 3;
  const side = half + bankOffsets.length;
  const cols = side * 2 + 1;
  let row = 0;
  for (let z = ZMIN - 98; z <= ZMAX + 107;) {
    const x0 = center(z);
    const radius = width(z);
    const ridge = smooth(207, 220, z) * (1 - smooth(246, 258, z));
    const align = smooth(206, 222, z) * (1 - smooth(244, 260, z));
    const bias = 0.59 * smooth(14, 55, radius);
    const limit = radius * bedFraction(outer / half, bias, ridge);
    for (let i = -side; i <= side; i++) {
      const u = bedFraction(Math.abs(i) / half, bias, ridge);
      const distance =
        Math.abs(i) <= half ? radius * u : radius + bankOffsets[Math.abs(i) - half - 1]!;
      let x = x0 + Math.sign(i) * distance;
      const shelf = align > 0 && Math.abs(i) < outer;
      if (shelf) {
        const crest = -6 + 0.25 * (232 - z);
        const k = Math.abs(i);
        const sign = Math.sign(i);
        const fixed = crest + sign * 27;
        const target =
          k <= inner
            ? crest + (sign * 27 * k) / inner
            : fixed + ((x0 + sign * limit - fixed) * (k - inner)) / (outer - inner);
        x += align * (target - x);
      }
      const edge = (shelf ? Math.abs(x - x0) : distance) - radius;
      const swash =
        (1 - smooth(0.08, 0.9, Math.abs(edge))) *
        (0.049 * noise(x * 2.41, z * 1.6) + 0.029 * noise(x * 0.67, z * 0.72));
      const y = terrainHeight(x, z, edge) + swash;
      const k = positions.length / 3;
      positions.push(x, y, z);
      uvs.push(x * 0.38, z * 0.38);
      stages.push(level(z));
      if (i > -side && row > 0) {
        indices.push(k - cols - 1, k - cols, k - 1, k - cols, k, k - 1);
      }
    }
    row++;
    z +=
      z < ZMIN || z > ZMAX
        ? 4.2
        : z > LIP - 1 && z < TOE + 1.2
          ? 0.12
          : z > -52 && z < 88
            ? 0.75
            : z > 160 && z < 216
              ? 0.91
              : z > -125 && z < 175
                ? 1.12
                : z >= 216 && z < 252
                  ? 0.9
                  : 1.8;
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.uvs = uvs;
  const mesh = new Mesh('lakeTerrain', scene);
  data.applyToMesh(mesh);
  mesh.setVerticesData('lakeStage', stages, false, 1);
  mesh.receiveShadows = true;

  // The source's full terrain shading and dynamic erosion are ported separately.
  const material = new StandardMaterial('lakeTerrainBase', scene);
  material.diffuseTexture = new Texture(textureUrl, scene);
  new LakeBedTexture(material, new Texture(bedTextureUrl, scene));
  material.diffuseColor = new Color3(0.62, 0.66, 0.57);
  material.specularColor = Color3.Black();
  mesh.material = material;
  return mesh;
}
