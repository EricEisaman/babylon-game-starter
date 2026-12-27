// Boat drive dynamics ported from sigma-water @ 833ee57
// packages/sigma-water-core/src/lib/lake/LakeBoatDrive.ts (docs/project/PLAN.md phase D2),
// extended with the waterway route: bounds are the passable interval
// containing the hull and assist steers toward a sampled lane target, so the
// same hull can run the lake and thread the river gauntlet to the falls.
// Serves both player drive input and the F-phase autonomous schedule.
import { VEHICLES_CONFIG } from '../../config/vehicles';
import { ScatterManager } from '../scatter_manager';
import { center, clamp, getLakeWorldSeed, smooth, width } from '../terrain/lake_world';

import { WaterwayRoute } from './waterway_route';

const shared = VEHICLES_CONFIG.boat.drive.shared;
const start = shared.routeStartZ;
const end = shared.routeEndZ;

let cachedRoute: WaterwayRoute | null = null;
let cachedObstacleCount = -1;
let cachedTerrainSeed = Number.NaN;

/**
 * Forest reach provider for the generic route planner. Rebuilt when the
 * obstacle field or terrain seed changes; deterministic for a given field,
 * so every client derives the same sampled lane.
 */
function route(): WaterwayRoute {
  const obstacles = ScatterManager.getObstacles();
  const terrainSeed = getLakeWorldSeed();
  if (
    cachedRoute &&
    cachedObstacleCount === obstacles.length &&
    cachedTerrainSeed === terrainSeed
  ) {
    return cachedRoute;
  }
  cachedRoute = new WaterwayRoute(
    {
      start,
      end,
      frameAt: (z) => ({
        x: center(z),
        z,
        halfWidth: width(z),
        normalX: 1,
        normalZ: 0
      })
    },
    obstacles.map((rock) => ({
      along: rock.z,
      offset: rock.x - center(rock.z),
      width: rock.width,
      length: rock.length
    })),
    shared.route,
    shared.routeSeed + terrainSeed * 7919
  );
  cachedObstacleCount = obstacles.length;
  cachedTerrainSeed = terrainSeed;
  return cachedRoute;
}

function bounds(z: number, x: number, kayak = false): { left: number; right: number } {
  const centerX = center(z);
  const interval = route().boundsAt(
    z,
    x - centerX,
    kayak ? shared.route.kayakBankInsetMax : shared.route.bankInsetMax
  );
  return { left: centerX + interval.left, right: centerX + interval.right };
}

function inwardAngle(x: number, z: number, yaw: number): number {
  const direction = Math.cos(yaw) >= 0 ? 1 : -1;
  const target = route().targetAt(
    z,
    direction,
    shared.route.targetLookAhead,
    shared.route.turnaroundDistance,
    shared.route.turnaroundLookBack
  );
  const delta = Math.atan2(target.x - x, target.z - z) - yaw;
  return Math.atan2(Math.sin(delta), Math.cos(delta));
}

const damp = (a: number, b: number, rate: number, dt: number): number =>
  b + (a - b) * Math.exp(-rate * dt);

export class LakeBoatDrive {
  speed = 0;
  throttle = 0;
  turn = 0;
  steering = 0;

  reset(): void {
    this.speed = 0;
    this.throttle = 0;
    this.turn = 0;
    this.steering = 0;
  }

  // `boost` scales the target speed (starter addition: Shift while driving);
  // default 1 preserves the sigma-water behavior exactly.
  update(
    x: number,
    z: number,
    yaw: number,
    throttleInput: number,
    steerInput: number,
    deltaTime: number,
    kayak = false,
    boost = 1
  ) {
    const dt = clamp(deltaTime, 0, 0.08);
    this.steering = damp(this.steering, clamp(steerInput, -1, 1), 9, dt);
    if (kayak) {
      const target = throttleInput > 0 ? 6.1 * boost : 0.12;
      this.speed = damp(this.speed, target, throttleInput > 0 ? 1.85 : 3.4, dt);
      this.throttle = throttleInput > 0 ? 1 : 0;
      const look = 2.6 + this.speed * 1.15;
      const px = x + Math.sin(yaw) * look,
        pz = z + Math.cos(yaw) * look;
      const ahead = bounds(clamp(pz, start, end), px, true);
      const clearance = Math.min(px - ahead.left, ahead.right - px, pz - start, end - pz);
      const assist = Math.min(
        0.85,
        Math.max(clamp((1.7 - clearance) / 3.2, 0, 1), smooth(8, 3, ahead.right - ahead.left))
      );
      const inward = inwardAngle(x, z, yaw);
      const rudder =
        this.steering * (1.2 + 0.055 * this.speed) * (1 - assist) +
        clamp(inward * 1.75, -1.86, 1.86) * assist;
      this.turn = damp(this.turn, rudder, 6.4, dt);
      yaw += this.turn * dt;
      const proposedX = x + dt * this.speed * Math.sin(yaw);
      const proposedZ = z + dt * this.speed * Math.cos(yaw);
      z = clamp(proposedZ, start, end);
      const bank = bounds(z, proposedX, true);
      x = clamp(proposedX, bank.left, bank.right);
      if (x !== proposedX || z !== proposedZ) this.speed *= Math.exp(-2.7 * dt);
      return { x, z, yaw };
    }
    const look = 4.6 + 1.7 * this.speed;
    const px = x + Math.sin(yaw) * look,
      pz = z + Math.cos(yaw) * look;
    const ahead = bounds(clamp(pz, start, end), px);
    const clearance = Math.min(px - ahead.left, ahead.right - px, pz - start, end - pz);
    const assist = Math.min(
      0.8,
      Math.max(smooth(4.4, -2.7, clearance), smooth(10, 4, ahead.right - ahead.left))
    );
    let inward = inwardAngle(x, z, yaw);
    if (Math.abs(inward) > 2.68)
      inward = Math.sign(this.turn || -this.steering || inward) * Math.abs(inward);
    const lever = throttleInput < 0 ? 0 : 0.52 + 0.48 * clamp(throttleInput, 0, 1);
    this.throttle = damp(
      this.throttle,
      lever * (1 - 0.39 * assist),
      throttleInput < 0 ? 4.2 : 2.55,
      dt
    );
    const target = (0.11 + 11.03 * this.throttle ** 0.96) * boost;
    this.speed +=
      clamp((target - this.speed) * 1.33 - 0.39 * this.speed * this.turn ** 2, -4.6, 3.6) * dt;
    const helm = 0.37 + 0.58 * smooth(0, 2.5, this.speed) - 0.023 * this.speed;
    const rudder = this.steering * helm * (1 - assist) + clamp(inward * 1.4, -1.01, 1.01) * assist;
    this.turn = damp(this.turn, rudder, 3.8, dt);
    yaw += this.turn * dt;
    const course = yaw - this.turn * clamp(0.024 * this.speed, 0, 0.19);
    const proposedZ = z + dt * this.speed * Math.cos(course);
    const proposedX = x + dt * this.speed * Math.sin(course);
    z = clamp(proposedZ, start, end);
    const bank = bounds(z, proposedX);
    x = clamp(proposedX, bank.left, bank.right);
    if (x !== proposedX || z !== proposedZ) this.speed *= Math.exp(-3.4 * dt);
    return { x, z, yaw };
  }
}
