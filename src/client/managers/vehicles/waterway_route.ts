// ============================================================================
// WATERWAY ROUTE
// Generic boat navigation over a waterway reach: a centerline frame sampled
// by along-coordinate, an obstacle field in along/offset space, and a lane
// graph whose nodes are candidate offsets inside passable intervals at each
// station. A backward dynamic program values every lane by margin, lane
// change, and center preference; sampling those values with a seeded RNG is
// the Markov lane ordering. Narrow reaches collapse to the one thread that
// fits, wide reaches open into stochastic lane choice. The reach provider
// owns geometry (Forest centerline today, hydrology network later); this
// module never sees environment constants.
// ============================================================================

export interface WaterwayFrame {
  readonly x: number;
  readonly z: number;
  readonly halfWidth: number;
  readonly normalX: number;
  readonly normalZ: number;
}

export interface WaterwayReach {
  readonly start: number;
  readonly end: number;
  frameAt(along: number): WaterwayFrame;
}

export interface WaterwayObstacle {
  readonly along: number;
  readonly offset: number;
  readonly width: number;
  readonly length: number;
}

export interface RouteClearance {
  readonly stationSpacing: number;
  readonly laneSpacing: number;
  readonly wideLaneSpacing: number;
  readonly laneOffsetLimit: number;
  readonly edgeInset: number;
  readonly maxLaneChange: number;
  readonly bankInsetMax: number;
  readonly bankInsetFactor: number;
  readonly obstacleWidthPadding: number;
  readonly obstacleLengthPadding: number;
  readonly sampleRowSpacing: number;
}

export interface RoutePoint {
  readonly along: number;
  readonly offset: number;
  readonly x: number;
  readonly z: number;
}

interface Interval {
  readonly left: number;
  readonly right: number;
}

interface LaneNode {
  readonly along: number;
  readonly offset: number;
  readonly intervalWidth: number;
}

interface LaneEdge {
  readonly from: LaneNode;
  readonly to: LaneNode;
  readonly minMargin: number;
  readonly laneChange: number;
}

interface ScoredEdge extends LaneEdge {
  readonly score: number;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (value: number, lo: number, hi: number): number => Math.max(lo, Math.min(value, hi));

export class WaterwayRoute {
  readonly points: readonly RoutePoint[];
  private readonly reach: WaterwayReach;
  private readonly obstacles: readonly WaterwayObstacle[];
  private readonly clearance: RouteClearance;
  private readonly obstacleWindow: number;

  constructor(
    reach: WaterwayReach,
    obstacles: readonly WaterwayObstacle[],
    clearance: RouteClearance,
    seed: number
  ) {
    this.reach = reach;
    this.clearance = clearance;
    this.obstacles = [...obstacles].sort((a, b) => a.along - b.along);
    this.obstacleWindow =
      this.obstacles.reduce((max, obstacle) => Math.max(max, obstacle.length), 0) +
      clearance.obstacleLengthPadding;
    this.points = this.sampleRoute(seed);
  }

  /** Passable offset intervals at an along-coordinate, obstacles removed. */
  offsetIntervalsAt(along: number, bankInsetMax = this.clearance.bankInsetMax): Interval[] {
    const frame = this.reach.frameAt(along);
    let left = -Infinity;
    let right = Infinity;
    for (let j = -2; j <= 2; j++) {
      const row = this.reach.frameAt(along + this.clearance.sampleRowSpacing * j);
      const inset = Math.min(bankInsetMax, row.halfWidth * this.clearance.bankInsetFactor);
      const shift = (row.x - frame.x) * frame.normalX + (row.z - frame.z) * frame.normalZ;
      left = Math.max(left, shift - row.halfWidth + inset);
      right = Math.min(right, shift + row.halfWidth - inset);
    }
    let intervals: Interval[] = [{ left, right }];
    for (const obstacle of this.nearbyObstacles(along)) {
      const dz =
        (along - obstacle.along) / (obstacle.length + this.clearance.obstacleLengthPadding);
      if (Math.abs(dz) >= 1) {
        continue;
      }
      const half = (obstacle.width + this.clearance.obstacleWidthPadding) * Math.sqrt(1 - dz * dz);
      const blockedLeft = obstacle.offset - half;
      const blockedRight = obstacle.offset + half;
      const next: Interval[] = [];
      for (const interval of intervals) {
        if (blockedRight <= interval.left || blockedLeft >= interval.right) {
          next.push(interval);
          continue;
        }
        if (blockedLeft > interval.left) {
          next.push({ left: interval.left, right: blockedLeft });
        }
        if (blockedRight < interval.right) {
          next.push({ left: blockedRight, right: interval.right });
        }
      }
      intervals = next;
    }
    return intervals.filter((interval) => interval.right > interval.left);
  }

  /** Offset interval containing the boat, or the nearest one. */
  boundsAt(along: number, offset: number, bankInsetMax?: number): Interval {
    const intervals = this.offsetIntervalsAt(along, bankInsetMax);
    if (intervals.length === 0) {
      return { left: -1, right: 1 };
    }
    let best = intervals[0]!;
    let bestDistance = Infinity;
    for (const interval of intervals) {
      if (offset >= interval.left && offset <= interval.right) {
        return interval;
      }
      const distance = offset < interval.left ? interval.left - offset : offset - interval.right;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = interval;
      }
    }
    return best;
  }

  offsetAt(along: number): number {
    const points = this.points;
    if (along <= points[0]!.along) {
      return points[0]!.offset;
    }
    let lo = 0;
    let hi = points.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (points[mid]!.along < along) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const b = points[lo]!;
    if (lo === 0) {
      return b.offset;
    }
    const a = points[lo - 1]!;
    const t = (along - a.along) / (b.along - a.along);
    return a.offset + (b.offset - a.offset) * clamp(t, 0, 1);
  }

  pointAt(along: number): { x: number; z: number } {
    const clamped = clamp(along, this.reach.start, this.reach.end);
    const frame = this.reach.frameAt(clamped);
    const offset = this.offsetAt(clamped);
    return {
      x: frame.x + frame.normalX * offset,
      z: frame.z + frame.normalZ * offset
    };
  }

  /**
   * Assist target ahead along the route. Near a terminus, heading into it,
   * the target flips to a point back along the route so assist helps the
   * turnaround instead of pinning the bow to the bank.
   */
  targetAt(
    along: number,
    direction: number,
    lookAhead: number,
    turnaroundDistance: number,
    turnaroundLookBack: number
  ): { x: number; z: number } {
    if (direction < 0 && along - this.reach.start < turnaroundDistance) {
      return this.pointAt(this.reach.start + turnaroundLookBack);
    }
    if (direction > 0 && this.reach.end - along < turnaroundDistance) {
      return this.pointAt(this.reach.end - turnaroundLookBack);
    }
    return this.pointAt(along + direction * lookAhead);
  }

  private nearbyObstacles(along: number): WaterwayObstacle[] {
    let lo = 0;
    let hi = this.obstacles.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.obstacles[mid]!.along < along - this.obstacleWindow) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const out: WaterwayObstacle[] = [];
    for (
      let i = lo;
      i < this.obstacles.length && this.obstacles[i]!.along <= along + this.obstacleWindow;
      i++
    ) {
      out.push(this.obstacles[i]!);
    }
    return out;
  }

  private marginAt(along: number, offset: number): number {
    const intervals = this.offsetIntervalsAt(along);
    if (intervals.length === 0) {
      return -5;
    }
    let best = -Infinity;
    for (const interval of intervals) {
      if (offset >= interval.left && offset <= interval.right) {
        return Math.min(offset - interval.left, interval.right - offset);
      }
      best = Math.max(
        best,
        offset < interval.left ? offset - interval.left : interval.right - offset
      );
    }
    return best;
  }

  private candidates(along: number, terminus: boolean): LaneNode[] {
    if (terminus) {
      return [{ along, offset: 0, intervalWidth: Infinity }];
    }
    const { edgeInset, laneOffsetLimit, laneSpacing, wideLaneSpacing } = this.clearance;
    const raw: { offset: number; intervalWidth: number }[] = [];
    for (const interval of this.offsetIntervalsAt(along)) {
      const width = interval.right - interval.left;
      if (width < 0.5) {
        raw.push({ offset: (interval.left + interval.right) / 2, intervalWidth: width });
        continue;
      }
      const rangeLo = Math.max(interval.left + edgeInset, -laneOffsetLimit);
      const rangeHi = Math.min(interval.right - edgeInset, laneOffsetLimit);
      if (rangeLo > rangeHi) {
        raw.push({
          offset: clamp((interval.left + interval.right) / 2, -laneOffsetLimit, laneOffsetLimit),
          intervalWidth: width
        });
        continue;
      }
      const step = width < 10 ? laneSpacing : wideLaneSpacing;
      raw.push({ offset: rangeLo, intervalWidth: width });
      raw.push({ offset: rangeHi, intervalWidth: width });
      raw.push({
        offset: clamp((interval.left + interval.right) / 2, rangeLo, rangeHi),
        intervalWidth: width
      });
      for (let offset = Math.ceil(rangeLo / step) * step; offset <= rangeHi; offset += step) {
        raw.push({ offset, intervalWidth: width });
      }
    }
    if (raw.length === 0) {
      raw.push({ offset: 0, intervalWidth: 0 });
    }
    raw.sort((a, b) => a.offset - b.offset);
    const nodes: LaneNode[] = [];
    for (const candidate of raw) {
      const last = nodes[nodes.length - 1];
      if (last && Math.abs(candidate.offset - last.offset) < 0.45) {
        continue;
      }
      nodes.push({ along, offset: candidate.offset, intervalWidth: candidate.intervalWidth });
    }
    return nodes;
  }

  private segmentMargin(from: LaneNode, to: LaneNode): number {
    let min = Infinity;
    const steps = Math.max(2, Math.ceil(Math.abs(to.along - from.along) * 2));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      min = Math.min(
        min,
        this.marginAt(
          from.along + (to.along - from.along) * t,
          from.offset + (to.offset - from.offset) * t
        )
      );
    }
    return min;
  }

  private sampleRoute(seed: number): RoutePoint[] {
    const { start, end } = this.reach;
    const alongs: number[] = [start];
    for (
      let along = start + this.clearance.stationSpacing;
      along < end;
      along += this.clearance.stationSpacing
    ) {
      alongs.push(along);
    }
    alongs.push(end);
    const stations = alongs.map((along, index) =>
      this.candidates(along, index === 0 || index === alongs.length - 1)
    );
    const adjacency: LaneEdge[][] = [];
    for (let i = 0; i < stations.length - 1; i++) {
      const pairs: LaneEdge[] = [];
      for (const from of stations[i]!) {
        for (const to of stations[i + 1]!) {
          pairs.push({
            from,
            to,
            minMargin: this.segmentMargin(from, to),
            laneChange: Math.abs(to.offset - from.offset)
          });
        }
      }
      let edges = pairs.filter((pair) => pair.laneChange <= this.clearance.maxLaneChange);
      if (edges.length === 0) {
        edges = [pairs.reduce((best, pair) => (pair.laneChange < best.laneChange ? pair : best))];
      }
      adjacency.push(edges);
    }
    const values = new Map<LaneNode, number>();
    const optionsByNode = new Map<LaneNode, ScoredEdge[]>();
    for (const node of stations[stations.length - 1]!) {
      values.set(node, 0);
    }
    for (let i = stations.length - 2; i >= 0; i--) {
      for (const node of stations[i]!) {
        const options: ScoredEdge[] = adjacency[i]!.filter(
          (edge) => edge.from === node && values.has(edge.to)
        ).map((edge) => ({
          ...edge,
          score:
            (edge.minMargin < 0 ? 20 * edge.minMargin : 0.8 * Math.min(edge.minMargin, 1.5)) -
            0.55 * edge.laneChange -
            0.06 * Math.abs(edge.to.offset) +
            values.get(edge.to)!
        }));
        optionsByNode.set(node, options);
        if (options.length > 0) {
          const max = Math.max(...options.map((option) => option.score));
          values.set(
            node,
            max + Math.log(options.reduce((sum, option) => sum + Math.exp(option.score - max), 0))
          );
        }
      }
    }
    const rng = mulberry32(seed);
    let node = stations[0]![0]!;
    const chosen: LaneNode[] = [node];
    for (let i = 0; i < stations.length - 1; i++) {
      const options = optionsByNode.get(node) ?? [];
      if (options.length === 0) {
        throw new Error('Waterway route graph disconnected');
      }
      const max = Math.max(...options.map((option) => option.score));
      const weights = options.map((option) => Math.exp(option.score - max));
      let pick = rng() * weights.reduce((sum, weight) => sum + weight, 0);
      let edge = options[options.length - 1]!;
      for (let k = 0; k < options.length; k++) {
        pick -= weights[k]!;
        if (pick <= 0) {
          edge = options[k]!;
          break;
        }
      }
      node = edge.to;
      chosen.push(node);
    }
    return chosen.map((lane) => {
      const frame = this.reach.frameAt(lane.along);
      return {
        along: lane.along,
        offset: lane.offset,
        x: frame.x + frame.normalX * lane.offset,
        z: frame.z + frame.normalZ * lane.offset
      };
    });
  }
}
