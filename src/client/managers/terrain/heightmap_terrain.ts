// Heightmap terrain: luminance is elevation, black low and white high.
// The top of the image is +z. Sampling is bilinear in image space, both for
// mesh vertices and for heightAt queries between vertices.

import { Color3, Mesh, VertexData } from '@babylonjs/core';

import { createTerrainMaterial } from './terrain_material';

import type { Scene } from '../../types/babylon_types';
import type { ResolvedTerrainTextures } from '../../types/terrain';

export interface HeightmapTerrainOptions {
  readonly heightmap: string;
  readonly size: number;
  readonly height: number;
}

export interface HeightmapTerrain {
  readonly mesh: BABYLON.Mesh;
  readonly heightAt: (x: number, z: number) => number;
}

const MAX_SEGMENTS = 256;

interface DecodedHeightmap {
  readonly values: Uint16Array;
  readonly width: number;
  readonly height: number;
}

interface PngHeader {
  readonly width: number;
  readonly height: number;
  readonly bitDepth: number;
  readonly colorType: number;
  readonly interlace: number;
  readonly idat: Uint8Array[];
}

function parsePng(bytes: Uint8Array): PngHeader | null {
  if (
    bytes.length < 8 ||
    bytes[0] !== 137 ||
    bytes[1] !== 80 ||
    bytes[2] !== 78 ||
    bytes[3] !== 71 ||
    bytes[4] !== 13 ||
    bytes[5] !== 10 ||
    bytes[6] !== 26 ||
    bytes[7] !== 10
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let header: Omit<PngHeader, 'idat'> | null = null;
  const idat: Uint8Array[] = [];
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(
      bytes[offset + 4]!,
      bytes[offset + 5]!,
      bytes[offset + 6]!,
      bytes[offset + 7]!
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) {
      return null;
    }
    if (type === 'IHDR' && length >= 13) {
      header = {
        width: view.getUint32(dataStart),
        height: view.getUint32(dataStart + 4),
        bitDepth: bytes[dataStart + 8]!,
        colorType: bytes[dataStart + 9]!,
        interlace: bytes[dataStart + 12]!
      };
    } else if (type === 'IDAT') {
      idat.push(bytes.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }
  return header ? { ...header, idat } : null;
}

async function inflateZlib(
  environmentName: string,
  url: string,
  bytes: Uint8Array
): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error(
      `Environment "${environmentName}" terrain heightmap 16-bit PNG decode requires DecompressionStream: ${url}`
    );
  }
  const body = new Response(bytes as unknown as BodyInit).body;
  if (!body) {
    throw new Error(
      `Environment "${environmentName}" terrain heightmap could not be decoded: ${url}`
    );
  }
  const stream = body.pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

// Exact 16-bit grayscale PNG decode. Canvas ImageData is 8-bit and would
// quantize elevation into visible strata, so it is never used here.
async function decodePng16(
  environmentName: string,
  url: string,
  png: PngHeader
): Promise<DecodedHeightmap> {
  const compressedLength = png.idat.reduce((sum, chunk) => sum + chunk.length, 0);
  const compressed = new Uint8Array(compressedLength);
  let write = 0;
  for (const chunk of png.idat) {
    compressed.set(chunk, write);
    write += chunk.length;
  }
  const raw = await inflateZlib(environmentName, url, compressed);
  const rowBytes = png.width * 2;
  const expected = png.height * (rowBytes + 1);
  if (raw.length !== expected) {
    throw new Error(
      `Environment "${environmentName}" terrain heightmap PNG data is corrupt: ${url}`
    );
  }
  const values = new Uint16Array(png.width * png.height);
  let previous = new Uint8Array(rowBytes);
  for (let y = 0; y < png.height; y++) {
    const rowStart = y * (rowBytes + 1);
    const filter = raw[rowStart]!;
    const row = new Uint8Array(rowBytes);
    for (let i = 0; i < rowBytes; i++) {
      const value = raw[rowStart + 1 + i]!;
      const left = i >= 2 ? row[i - 2]! : 0;
      const up = previous[i]!;
      const upLeft = i >= 2 ? previous[i - 2]! : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = Math.floor((left + up) / 2);
      else if (filter === 4) predictor = paeth(left, up, upLeft);
      else if (filter !== 0) {
        throw new Error(
          `Environment "${environmentName}" terrain heightmap PNG filter ${filter} is unsupported: ${url}`
        );
      }
      row[i] = (value + predictor) & 0xff;
    }
    for (let x = 0; x < png.width; x++) {
      values[y * png.width + x] = (row[x * 2]! << 8) | row[x * 2 + 1]!;
    }
    previous = row;
  }
  return { values, width: png.width, height: png.height };
}

async function decodeViaCanvas(environmentName: string, url: string): Promise<DecodedHeightmap> {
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
  const values = new Uint16Array(canvas.width * canvas.height);
  for (let i = 0; i < values.length; i++) {
    const offset = i * 4;
    const luminance =
      0.2126 * pixels.data[offset]! +
      0.7152 * pixels.data[offset + 1]! +
      0.0722 * pixels.data[offset + 2]!;
    values[i] = Math.round(luminance * 257);
  }
  return { values, width: canvas.width, height: canvas.height };
}

async function decodeHeightmap(environmentName: string, url: string): Promise<DecodedHeightmap> {
  let bytes: Uint8Array;
  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch {
    throw new Error(`Environment "${environmentName}" terrain heightmap failed to load: ${url}`);
  }
  const png = parsePng(bytes);
  if (png && png.bitDepth === 16) {
    if (png.colorType !== 0 || png.interlace !== 0) {
      throw new Error(
        `Environment "${environmentName}" terrain heightmap 16-bit PNG colorType ${png.colorType} interlace ${png.interlace} is unsupported; refusing lossy decode: ${url}`
      );
    }
    return decodePng16(environmentName, url, png);
  }
  return decodeViaCanvas(environmentName, url);
}

export async function createHeightmapTerrain(
  scene: Scene,
  environmentName: string,
  options: HeightmapTerrainOptions,
  textures: ResolvedTerrainTextures
): Promise<HeightmapTerrain> {
  const { values, width, height } = await decodeHeightmap(environmentName, options.heightmap);
  const luminanceAt = (pixelX: number, pixelY: number): number =>
    values[pixelY * width + pixelX]! / 65535;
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
        indices.push(a, b, c, b, d, c);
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
