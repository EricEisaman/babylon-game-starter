// Flood-fill lake generation from a terrain heightfield.
// Cells below the water level are grouped into connected basins; each basin
// becomes a separate mesh clipped to the exact shoreline by marching squares.
// Vertices carry shoreDistance and waterDepth attributes so wave amplitude,
// foam, and depth fade can ramp from the shoreline per lake.
// Consumes only heightAt, bounds, and level: no terrain profile coupling.

import { Mesh, VertexData } from '@babylonjs/core';

import type { Scene } from '../../types/babylon_types';

export interface FloodfillBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface FloodfillLakeOptions {
  readonly name: string;
  readonly level: number;
  readonly bounds: FloodfillBounds;
  readonly heightAt: (x: number, z: number) => number;
  /** Grid spacing in meters. Default: longest bounds side / 256. */
  readonly cellSize?: number;
  /** Basins smaller than this area in square meters are discarded. Default 25. */
  readonly minArea?: number;
}

export interface FloodfillLake {
  readonly mesh: BABYLON.Mesh;
  readonly level: number;
  readonly area: number;
  readonly bounds: FloodfillBounds;
  readonly contains: (x: number, z: number) => boolean;
}

interface GridPoint {
  readonly x: number;
  readonly z: number;
  readonly h: number;
  readonly key: string;
  readonly col: number;
  readonly row: number;
}

export function createFloodfillLakes(scene: Scene, options: FloodfillLakeOptions): FloodfillLake[] {
  const { name, level, bounds, heightAt } = options;
  if (!Number.isFinite(level)) {
    throw new Error(`Water body "${name}" level must be a finite number, got ${level}`);
  }
  const width = bounds.maxX - bounds.minX;
  const depth = bounds.maxZ - bounds.minZ;
  if (!(width > 0) || !(depth > 0)) {
    throw new Error(`Water body "${name}" terrain bounds are empty`);
  }
  const cellSize = options.cellSize ?? Math.max(width, depth) / 256;
  if (!Number.isFinite(cellSize) || cellSize <= 0) {
    throw new Error(`Water body "${name}" cellSize must be positive, got ${cellSize}`);
  }
  const minArea = options.minArea ?? 25;
  const cols = Math.max(1, Math.round(width / cellSize));
  const rows = Math.max(1, Math.round(depth / cellSize));
  const stepX = width / cols;
  const stepZ = depth / rows;
  const nodeCols = cols + 1;
  const nodeRows = rows + 1;

  const nodeHeight = new Float32Array(nodeCols * nodeRows);
  for (let row = 0; row < nodeRows; row++) {
    const z = bounds.minZ + row * stepZ;
    for (let col = 0; col < nodeCols; col++) {
      nodeHeight[row * nodeCols + col] = heightAt(bounds.minX + col * stepX, z);
    }
  }
  const heightOf = (col: number, row: number): number => nodeHeight[row * nodeCols + col]!;

  // Shore distance transform over nodes: dry nodes are sources at 0,
  // wet nodes accumulate grid distance to the nearest dry node.
  const shoreCells = new Int32Array(nodeCols * nodeRows).fill(-1);
  const queue: number[] = [];
  for (let i = 0; i < nodeHeight.length; i++) {
    if (nodeHeight[i]! >= level) {
      shoreCells[i] = 0;
      queue.push(i);
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const index = queue[head]!;
    const col = index % nodeCols;
    const row = Math.floor(index / nodeCols);
    const next = shoreCells[index]! + 1;
    const neighbors: [number, number][] = [
      [col - 1, row],
      [col + 1, row],
      [col, row - 1],
      [col, row + 1]
    ];
    for (const [nc, nr] of neighbors) {
      if (nc < 0 || nr < 0 || nc >= nodeCols || nr >= nodeRows) continue;
      const ni = nr * nodeCols + nc;
      if (shoreCells[ni] === -1) {
        shoreCells[ni] = next;
        queue.push(ni);
      }
    }
  }

  // A cell floods when any corner sits below the level; clipping below
  // trims the polygon to the exact shoreline.
  const cellFlooded = new Uint8Array(cols * rows);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const lowest = Math.min(
        heightOf(col, row),
        heightOf(col + 1, row),
        heightOf(col, row + 1),
        heightOf(col + 1, row + 1)
      );
      cellFlooded[row * cols + col] = lowest < level ? 1 : 0;
    }
  }

  // Connected components over flooded cells, 4-connectivity so lakes that
  // touch only at a corner stay separate bodies.
  const componentOf = new Int32Array(cols * rows).fill(-1);
  const components: number[][] = [];
  for (let start = 0; start < cellFlooded.length; start++) {
    if (!cellFlooded[start] || componentOf[start] !== -1) continue;
    const id = components.length;
    const cells: number[] = [];
    const stack = [start];
    componentOf[start] = id;
    while (stack.length > 0) {
      const index = stack.pop()!;
      cells.push(index);
      const col = index % cols;
      const row = Math.floor(index / cols);
      const neighbors: [number, number][] = [
        [col - 1, row],
        [col + 1, row],
        [col, row - 1],
        [col, row + 1]
      ];
      for (const [nc, nr] of neighbors) {
        if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
        const ni = nr * cols + nc;
        if (cellFlooded[ni] && componentOf[ni] === -1) {
          componentOf[ni] = id;
          stack.push(ni);
        }
      }
    }
    components.push(cells);
  }

  const corner = (col: number, row: number): GridPoint => ({
    x: bounds.minX + col * stepX,
    z: bounds.minZ + row * stepZ,
    h: heightOf(col, row),
    key: `n:${col},${row}`,
    col,
    row
  });

  const clipCell = (col: number, row: number): GridPoint[] => {
    // Perimeter order a, b, d, c matches the terrain winding convention.
    let polygon = [
      corner(col, row),
      corner(col + 1, row),
      corner(col + 1, row + 1),
      corner(col, row + 1)
    ];
    const clipped: GridPoint[] = [];
    for (let i = 0; i < polygon.length; i++) {
      const current = polygon[i]!;
      const next = polygon[(i + 1) % polygon.length]!;
      const currentIn = current.h <= level;
      const nextIn = next.h <= level;
      if (currentIn) clipped.push(current);
      if (currentIn !== nextIn) {
        const t = (level - current.h) / (next.h - current.h);
        const keys = [current.key, next.key].sort();
        clipped.push({
          x: current.x + (next.x - current.x) * t,
          z: current.z + (next.z - current.z) * t,
          h: level,
          key: `x:${keys[0]}|${keys[1]}`,
          col: -1,
          row: -1
        });
      }
    }
    polygon = clipped;
    return polygon;
  };

  const lakes: FloodfillLake[] = [];
  components.forEach((cells, componentId) => {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const shoreDistance: number[] = [];
    const waterDepth: number[] = [];
    const vertexByKey = new Map<string, number>();
    let area = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    const vertexFor = (point: GridPoint): number => {
      const existing = vertexByKey.get(point.key);
      if (existing !== undefined) return existing;
      const index = positions.length / 3;
      positions.push(point.x, level, point.z);
      normals.push(0, 1, 0);
      uvs.push((point.x - bounds.minX) / width, (point.z - bounds.minZ) / depth);
      if (point.col >= 0) {
        shoreDistance.push(shoreCells[point.row * nodeCols + point.col]! * cellSize);
        waterDepth.push(Math.max(0, level - point.h));
      } else {
        shoreDistance.push(0);
        waterDepth.push(0);
      }
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
      minZ = Math.min(minZ, point.z);
      maxZ = Math.max(maxZ, point.z);
      vertexByKey.set(point.key, index);
      return index;
    };

    for (const cellIndex of cells) {
      const col = cellIndex % cols;
      const row = Math.floor(cellIndex / cols);
      const polygon = clipCell(col, row);
      if (polygon.length < 3) continue;
      let shoelace = 0;
      for (let i = 0; i < polygon.length; i++) {
        const a = polygon[i]!;
        const b = polygon[(i + 1) % polygon.length]!;
        shoelace += a.x * b.z - b.x * a.z;
      }
      area += Math.abs(shoelace) / 2;
      const fan = polygon.map(vertexFor);
      for (let i = 1; i + 1 < fan.length; i++) {
        indices.push(fan[0]!, fan[i]!, fan[i + 1]!);
      }
    }

    if (area < minArea || indices.length === 0) return;

    const data = new VertexData();
    data.positions = positions;
    data.normals = normals;
    data.uvs = uvs;
    data.indices = indices;
    const mesh = new Mesh(`${name}-${lakes.length + 1}`, scene);
    data.applyToMesh(mesh);
    mesh.setVerticesData('shoreDistance', new Float32Array(shoreDistance), false, 1);
    mesh.setVerticesData('waterDepth', new Float32Array(waterDepth), false, 1);
    mesh.receiveShadows = true;
    mesh.metadata = {
      waterMeshType: 'floodfillLake',
      waterShaderId: 'lake',
      waterLevel: level,
      lakeArea: area
    };

    lakes.push({
      mesh,
      level,
      area,
      bounds: { minX, maxX, minZ, maxZ },
      contains: (x: number, z: number): boolean => {
        const col = Math.floor((x - bounds.minX) / stepX);
        const row = Math.floor((z - bounds.minZ) / stepZ);
        if (col < 0 || row < 0 || col >= cols || row >= rows) return false;
        return componentOf[row * cols + col] === componentId;
      }
    });
  });

  return lakes;
}
