// Shared terrain material: one diffuse slot on the StandardMaterial, plus a
// plugin that blends the remaining slots by submersion, altitude, and slope.
// Lake defaults preserve the current look: ground diffuse, sand bed below the
// water stage, rock on mountains, snow only when the entry names the slot.

import { Color3, MaterialPluginBase, StandardMaterial, Texture } from '@babylonjs/core';

import type { BaseTexture, Scene, UniformBuffer } from '../../types/babylon_types';
import type { ResolvedTerrainTexture } from '../../types/terrain';
export interface TerrainMaterialOptions {
  readonly baseColor: BABYLON.Color3;
  /** Diffuse slot: ground for terrain, rock for mountains. */
  readonly diffuse: ResolvedTerrainTexture;
  readonly sand?: ResolvedTerrainTexture | null;
  readonly rock?: ResolvedTerrainTexture | null;
  readonly snow?: ResolvedTerrainTexture | null;
  /** Sand placement: below the lake stage, low altitude, or none. */
  readonly bedMode: 'submerged' | 'lowland' | 'none';
  readonly sandLine?: number;
  readonly snowLine?: number;
  /** World-space tiling for plugin rock and snow samples. */
  readonly pluginUvScale?: number;
}

interface BlendSlot {
  readonly texture: BABYLON.Texture | null;
  readonly normalTexture: BABYLON.Texture | null;
  readonly scale: number;
  readonly tint: BABYLON.Color3;
}

function toBlendSlot(
  scene: Scene,
  slot: ResolvedTerrainTexture | null | undefined
): BlendSlot | null {
  if (!slot) {
    return null;
  }
  return {
    texture: slot.url ? new Texture(slot.url, scene) : null,
    normalTexture: slot.normal ? new Texture(slot.normal, scene) : null,
    scale: slot.scale,
    tint: new Color3(...slot.tint)
  };
}

class TerrainTextureBlend extends MaterialPluginBase {
  private readonly sand: BlendSlot | null;
  private readonly rock: BlendSlot | null;
  private readonly snow: BlendSlot | null;
  private readonly textures: BABYLON.Texture[] = [];

  constructor(
    material: BABYLON.StandardMaterial,
    scene: Scene,
    private readonly options: TerrainMaterialOptions
  ) {
    // Registration is deferred: the base constructor registers the plugin,
    // and registration queries getCustomCode before subclass fields exist.
    super(material, 'TerrainTextureBlend', 200, undefined, false);
    this.sand = toBlendSlot(scene, options.sand);
    this.rock = toBlendSlot(scene, options.rock);
    this.snow = toBlendSlot(scene, options.snow);
    for (const slot of [this.sand, this.rock, this.snow]) {
      if (slot?.texture) {
        this.textures.push(slot.texture);
      }
      if (slot?.normalTexture) {
        this.textures.push(slot.normalTexture);
      }
    }
    this._pluginManager._addPlugin(this);
    this._enable(true);
  }

  override getAttributes(attributes: string[]): void {
    if (this.options.bedMode === 'submerged') {
      attributes.push('lakeStage');
    }
  }

  override getSamplers(samplers: string[]): void {
    if (this.sand?.texture) samplers.push('terrainSandSampler');
    if (this.sand?.normalTexture) samplers.push('terrainSandNormalSampler');
    if (this.rock?.texture) samplers.push('terrainRockSampler');
    if (this.rock?.normalTexture) samplers.push('terrainRockNormalSampler');
    if (this.snow?.texture) samplers.push('terrainSnowSampler');
    if (this.snow?.normalTexture) samplers.push('terrainSnowNormalSampler');
  }

  override getUniforms(): {
    ubo: { name: string; size: number; type: string }[];
    fragment: string;
  } {
    const ubo: { name: string; size: number; type: string }[] = [];
    if (this.sand) {
      ubo.push(
        { name: 'terrainSandScale', size: 1, type: 'float' },
        { name: 'terrainSandTint', size: 3, type: 'vec3' }
      );
    }
    if (this.rock) {
      ubo.push(
        { name: 'terrainRockScale', size: 1, type: 'float' },
        { name: 'terrainRockTint', size: 3, type: 'vec3' }
      );
    }
    if (this.snow) {
      ubo.push(
        { name: 'terrainSnowScale', size: 1, type: 'float' },
        { name: 'terrainSnowTint', size: 3, type: 'vec3' },
        { name: 'terrainSnowLine', size: 1, type: 'float' }
      );
    }
    if (this.options.bedMode === 'lowland') {
      ubo.push({ name: 'terrainSandLine', size: 1, type: 'float' });
    }
    if (this.rock || this.snow) {
      ubo.push({ name: 'terrainPluginUvScale', size: 1, type: 'float' });
    }
    return {
      ubo,
      fragment: ubo.map((uniform) => `uniform ${uniform.type} ${uniform.name};`).join('\n')
    };
  }

  override bindForSubMesh(buffer: UniformBuffer): void {
    if (this.sand?.texture) buffer.setTexture('terrainSandSampler', this.sand.texture);
    if (this.sand?.normalTexture) {
      buffer.setTexture('terrainSandNormalSampler', this.sand.normalTexture);
    }
    if (this.rock?.texture) buffer.setTexture('terrainRockSampler', this.rock.texture);
    if (this.rock?.normalTexture) {
      buffer.setTexture('terrainRockNormalSampler', this.rock.normalTexture);
    }
    if (this.snow?.texture) buffer.setTexture('terrainSnowSampler', this.snow.texture);
    if (this.snow?.normalTexture) {
      buffer.setTexture('terrainSnowNormalSampler', this.snow.normalTexture);
    }
    if (this.sand) {
      buffer.updateFloat('terrainSandScale', this.sand.scale);
      buffer.updateColor3('terrainSandTint', this.sand.tint);
    }
    if (this.rock) {
      buffer.updateFloat('terrainRockScale', this.rock.scale);
      buffer.updateColor3('terrainRockTint', this.rock.tint);
    }
    if (this.snow) {
      buffer.updateFloat('terrainSnowScale', this.snow.scale);
      buffer.updateColor3('terrainSnowTint', this.snow.tint);
      buffer.updateFloat('terrainSnowLine', this.options.snowLine ?? 0);
    }
    if (this.options.bedMode === 'lowland') {
      buffer.updateFloat('terrainSandLine', this.options.sandLine ?? 0);
    }
    if (this.rock || this.snow) {
      buffer.updateFloat('terrainPluginUvScale', this.options.pluginUvScale ?? 0.38);
    }
  }

  override isReadyForSubMesh(): boolean {
    return this.textures.every((texture) => texture.isReadyOrNotBlocking());
  }

  override hasTexture(texture: BaseTexture): boolean {
    return this.textures.some((owned) => owned === texture);
  }

  override getActiveTextures(textures: BaseTexture[]): void {
    textures.push(...this.textures);
  }

  override dispose(forceDisposeTextures?: boolean): void {
    if (forceDisposeTextures) {
      for (const texture of this.textures) {
        texture.dispose();
      }
    }
  }

  private sandCode(): string {
    if (!this.sand) {
      return '';
    }
    const sample = this.sand.texture
      ? 'texture2D(terrainSandSampler, bedPoint * 0.53 * terrainSandScale).rgb'
      : 'vec3(1.0)';
    if (this.options.bedMode === 'lowland') {
      return `
        terrainSandMask = (1.0 - smoothstep(terrainSandLine - 2.0, terrainSandLine + 2.0, vPositionW.y)) * 0.9;
        vec2 bedPoint = terrainPoint;
        vec3 sand = ${sample} * terrainSandTint;
        baseColor.rgb = mix(baseColor.rgb, sand, terrainSandMask);
      `;
    }
    if (this.options.bedMode !== 'submerged') {
      return '';
    }
    return `
      float submergedBed = smoothstep(0.0, 0.12, vLakeStage - vPositionW.y);
      terrainSandMask = submergedBed;
      vec2 bedPoint = terrainPoint;
      vec3 sand = ${sample} * terrainSandTint;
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
    `;
  }

  private rockCode(): string {
    if (!this.rock) {
      return '';
    }
    const sample = this.rock.texture
      ? 'texture2D(terrainRockSampler, terrainPoint * terrainPluginUvScale * terrainRockScale).rgb * terrainRockTint'
      : 'terrainRockTint';
    return `
      terrainRockMask = (1.0 - smoothstep(0.52, 0.78, terrainUp)) * (1.0 - terrainSandMask);
      vec3 terrainRock = ${sample};
      baseColor.rgb = mix(baseColor.rgb, terrainRock, terrainRockMask);
    `;
  }

  private snowCode(): string {
    if (!this.snow) {
      return '';
    }
    const sample = this.snow.texture
      ? 'texture2D(terrainSnowSampler, terrainPoint * terrainPluginUvScale * terrainSnowScale).rgb * terrainSnowTint'
      : 'terrainSnowTint';
    return `
      terrainSnowMask = smoothstep(terrainSnowLine, terrainSnowLine + 10.0, vPositionW.y)
        * smoothstep(0.38, 0.78, terrainUp);
      vec3 terrainSnow = ${sample};
      baseColor.rgb = mix(baseColor.rgb, terrainSnow, terrainSnowMask);
    `;
  }

  private normalCode(): string {
    const parts: string[] = [];
    const perturb = (sampler: string, coords: string, mask: string, label: string): string => `
      {
        vec3 ${label}Normal = texture2D(${sampler}, ${coords}).rgb * 2.0 - 1.0;
        vec3 ${label}Ref = abs(normalW.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 ${label}Tangent = normalize(cross(${label}Ref, normalW));
        vec3 ${label}Bitangent = cross(normalW, ${label}Tangent);
        vec3 ${label}Perturbed = normalize(
          ${label}Tangent * ${label}Normal.x
          + ${label}Bitangent * ${label}Normal.y
          + normalW * ${label}Normal.z
        );
        normalW = normalize(mix(normalW, ${label}Perturbed, ${mask} * 0.85));
      }
    `;
    if (this.sand?.normalTexture) {
      parts.push(
        perturb(
          'terrainSandNormalSampler',
          'terrainPoint * 0.53 * terrainSandScale',
          'terrainSandMask',
          'sand'
        )
      );
    }
    if (this.rock?.normalTexture) {
      parts.push(
        perturb(
          'terrainRockNormalSampler',
          'terrainPoint * terrainPluginUvScale * terrainRockScale',
          'terrainRockMask',
          'rock'
        )
      );
    }
    if (this.snow?.normalTexture) {
      parts.push(
        perturb(
          'terrainSnowNormalSampler',
          'terrainPoint * terrainPluginUvScale * terrainSnowScale',
          'terrainSnowMask',
          'snow'
        )
      );
    }
    return parts.join('\n');
  }

  override getCustomCode(shaderType: string): Record<string, string> | null {
    if (shaderType === 'vertex') {
      if (this.options.bedMode !== 'submerged') {
        return null;
      }
      return {
        CUSTOM_VERTEX_DEFINITIONS: 'attribute float lakeStage; varying float vLakeStage;',
        CUSTOM_VERTEX_MAIN_BEGIN: 'vLakeStage = lakeStage;'
      };
    }
    if (shaderType !== 'fragment') {
      return null;
    }
    const declarations: string[] = [];
    if (this.sand?.texture) declarations.push('uniform sampler2D terrainSandSampler;');
    if (this.sand?.normalTexture) declarations.push('uniform sampler2D terrainSandNormalSampler;');
    if (this.rock?.texture) declarations.push('uniform sampler2D terrainRockSampler;');
    if (this.rock?.normalTexture) declarations.push('uniform sampler2D terrainRockNormalSampler;');
    if (this.snow?.texture) declarations.push('uniform sampler2D terrainSnowSampler;');
    if (this.snow?.normalTexture) declarations.push('uniform sampler2D terrainSnowNormalSampler;');
    if (this.options.bedMode === 'submerged') {
      declarations.push(
        'varying float vLakeStage;',
        `float lakeBedHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }`,
        `float lakeBedNoise(vec2 p) {
          vec2 cell = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(lakeBedHash(cell), lakeBedHash(cell + vec2(1.0, 0.0)), f.x),
            mix(lakeBedHash(cell + vec2(0.0, 1.0)), lakeBedHash(cell + vec2(1.0)), f.x), f.y);
        }`
      );
    }
    const code: Record<string, string> = {
      CUSTOM_FRAGMENT_DEFINITIONS: declarations.join('\n'),
      CUSTOM_FRAGMENT_MAIN_BEGIN: `
        float terrainSandMask = 0.0;
        float terrainRockMask = 0.0;
        float terrainSnowMask = 0.0;
      `,
      CUSTOM_FRAGMENT_UPDATE_DIFFUSE: `
        vec2 terrainPoint = vPositionW.xz;
        float terrainUp = clamp(normalize(vNormalW).y, 0.0, 1.0);
        ${this.sandCode()}
        ${this.rockCode()}
        ${this.snowCode()}
      `
    };
    const normals = this.normalCode();
    if (normals) {
      code.CUSTOM_FRAGMENT_BEFORE_LIGHTS = normals;
    }
    return code;
  }
}

export function createTerrainMaterial(
  scene: Scene,
  name: string,
  options: TerrainMaterialOptions
): BABYLON.StandardMaterial {
  const material = new StandardMaterial(name, scene);
  const diffuse = options.diffuse;
  if (diffuse.url) {
    const texture = new Texture(diffuse.url, scene);
    texture.uScale = diffuse.scale;
    texture.vScale = diffuse.scale;
    material.diffuseTexture = texture;
  }
  if (diffuse.normal) {
    const bump = new Texture(diffuse.normal, scene);
    bump.uScale = diffuse.scale;
    bump.vScale = diffuse.scale;
    material.bumpTexture = bump;
  }
  material.diffuseColor = new Color3(
    options.baseColor.r * diffuse.tint[0],
    options.baseColor.g * diffuse.tint[1],
    options.baseColor.b * diffuse.tint[2]
  );
  material.specularColor = Color3.Black();
  if (options.sand || options.rock || options.snow) {
    new TerrainTextureBlend(material, scene, options);
  }
  return material;
}
