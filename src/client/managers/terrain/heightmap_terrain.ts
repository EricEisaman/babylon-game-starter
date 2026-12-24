// Heightmap terrain: luminance is elevation, black low and white high.
// The top of the image is +z. Sampling is bilinear in image space, both for
// mesh vertices and for heightAt queries between vertices.

import type { Scene } from '@babylonjs/core';
import { Color3, Mesh, VertexData } from '@babylonjs/core';

import { createTerrainMaterial } from './terrain_material';

import type { ResolvedTerrainTextures } from '../../types/terrain';

export interface HeightmapTerrainOptions {
  readonly heightmap: string;
  readonly size: number;
  readonly height: number;
}

export interface HeightmapTerrain {
  readonly mesh: Mesh;
  readonly heightAt: (x: number, z: number) => number;
}

const MAX_SEGMENTS = 256;

async function decodeHeightmap(
  environmentName: string,
  url: string
): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => {
        resolve();
      };
      image.onerror = () => {
        reject(new Error('image load failed'));
      };
      image.src = url;
    });
  } catch {
    throw new Error(`Environment "${environmentName}" terrain heightmap failed to load: ${url}`);
  }
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  if (!context || canvas.width === 0 || canvas.height === 0) {
    throw new Error(
      `Environment "${environmentName}" terrain heightmap could not be decoded: ${url}`
    );
  }
  context.drawImage(image, 0, 0);
  let pixels: ImageData;
  try {
    pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  } catch {
    throw new Error(
      `Environment "${environmentName}" terrain heightmap pixels are not readable (CORS): ${url}`
    );
  }
  return { data: pixels.data, width: canvas.width, height: canvas.height };
}

export async function createHeightmapTerrain(
  scene: Scene,
  environmentName: string,
  options: HeightmapTerrainOptions,
  textures: ResolvedTerrainTextures
): Promise<HeightmapTerrain> {
  const { data, width, height } = await decodeHeightmap(environmentName, options.heightmap);
  const luminanceAt = (pixelX: number, pixelY: number): number => {
    const offset = (pixelY * width + pixelX) * 4;
    return (0.2126 * data[offset]! + 0.7152 * data[offset + 1]! + 0.0722 * data[offset + 2]!) / 255;
  };
  const heightAt = (x: number, z: number): number => {
    const u = Math.min(1, Math.max(0, x / options.size + 0.5));
    const v = Math.min(1, Math.max(0, 0.5 - z / options.size));
    const pixelX = u * (width - 1);
    const pixelY = v * (height - 1);
    const x0 = Math.floor(pixelX);
    const y0 = Math.floor(pixelY);
    const x1 = Math.min(width - 1, x0 + 1);
    const y1 = Math.min(height - 1, y0 + 1);
    const tx = pixelX - x0;
    const ty = pixelY - y0;
    const top = luminanceAt(x0, y0) * (1 - tx) + luminanceAt(x1, y0) * tx;
    const bottom = luminanceAt(x0, y1) * (1 - tx) + luminanceAt(x1, y1) * tx;
    return (top * (1 - ty) + bottom * ty) * options.height;
  };

  const segments = Math.min(MAX_SEGMENTS, Math.max(1, Math.min(width, height) - 1));
  const half = options.size / 2;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let row = 0; row <= segments; row++) {
    const z = -half + (row / segments) * options.size;
    for (let col = 0; col <= segments; col++) {
      const x = -half + (col / segments) * options.size;
      positions.push(x, heightAt(x, z), z);
      uvs.push(x * 0.38, z * 0.38);
      if (row > 0 && col > 0) {
        const a = (row - 1) * (segments + 1) + (col - 1);
        const b = a + 1;
        const c = a + segments + 1;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
  }
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const vertexData = new VertexData();
  vertexData.positions = positions;
  vertexData.indices = indices;
  vertexData.normals = normals;
  vertexData.uvs = uvs;
  const mesh = new Mesh('heightmapTerrain', scene);
  vertexData.applyToMesh(mesh);
  mesh.receiveShadows = true;
  mesh.material = createTerrainMaterial(scene, 'heightmapTerrainBase', {
    baseColor: new Color3(0.62, 0.66, 0.57),
    diffuse: textures.ground,
    sand: textures.sand,
    rock: textures.rock,
    snow: textures.snow.explicit ? textures.snow : null,
    bedMode: 'lowland',
    sandLine: options.height * 0.08,
    snowLine: options.height * 0.68
  });
  return { mesh, heightAt };
}
