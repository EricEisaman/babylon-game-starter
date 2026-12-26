import { Constants, RawTexture, Texture } from '@babylonjs/core';

import type { Scene } from '../../types/babylon_types';

// Local launch wake, using the height/velocity/foam/air state and fixed-step
// pressure sources from lake-ref/src/wake.js.
export class LakeWake {
  private readonly size = 192;
  private readonly extent = 38.4;
  private readonly cell = this.extent / this.size;
  private readonly stepTime = 1 / 60;
  private current = new Float32Array(this.size * this.size * 4);
  private next = new Float32Array(this.current.length);
  private readonly texture: BABYLON.RawTexture | null;
  private originX = 0;
  private originZ = 0;
  private initialized = false;
  private active = false;
  private accumulator = 0;
  private time = 0;

  constructor(scene?: Scene) {
    this.texture = scene
      ? new RawTexture(
          this.current,
          this.size,
          this.size,
          Constants.TEXTUREFORMAT_RGBA,
          scene,
          false,
          false,
          Texture.BILINEAR_SAMPLINGMODE,
          Constants.TEXTURETYPE_FLOAT
        )
      : null;
    if (this.texture) {
      this.texture.name = 'lakeLaunchWake';
      this.texture.wrapU = Texture.CLAMP_ADDRESSMODE;
      this.texture.wrapV = Texture.CLAMP_ADDRESSMODE;
    }
  }

  getTexture(): BABYLON.RawTexture | null {
    return this.texture;
  }
  getRegion(): [number, number, number, number] {
    return [this.originX, this.originZ, this.initialized ? 1 / this.extent : 0, this.cell];
  }

  update(
    dt: number,
    x: number,
    z: number,
    yaw: number,
    speed: number,
    throttle: number,
    kayak = false
  ): void {
    if (speed > 0.01 || throttle > 0.01) this.active = true;
    if (!this.active) return;
    if (!this.initialized) {
      this.originX = x;
      this.originZ = z;
      this.initialized = true;
    }
    this.accumulator += Math.min(Math.max(dt, 0), 0.08);
    let updated = false;
    while (this.accumulator >= this.stepTime) {
      this.advance(x, z, yaw, speed, throttle, kayak);
      this.accumulator -= this.stepTime;
      updated = true;
    }
    if (updated) this.texture?.update(this.current);
  }

  private advance(
    x: number,
    z: number,
    yaw: number,
    speed: number,
    throttle: number,
    kayak: boolean
  ): void {
    const s = Math.sin(yaw),
      c = Math.cos(yaw);
    const shiftX = Math.round((x - this.extent * 0.15 * s - this.originX) / this.cell);
    const shiftZ = Math.round((z - this.extent * 0.15 * c - this.originZ) / this.cell);
    this.originX += shiftX * this.cell;
    this.originZ += shiftZ * this.cell;
    this.time += this.stepTime;
    const n = this.size,
      c2 = ((2.49 * this.stepTime) / this.cell) ** 2;
    const speedFactor = Math.min(1.25, Math.max(0, speed) * 0.124);
    const pressureLoad = speedFactor * (1.2 - 0.32 * smooth(0.43, 0.98, speedFactor));
    const head = (speed * speed) / (speed * speed + 2.82 * 9.81);
    const source = this.current,
      target = this.next;
    target.fill(0);
    const at = (i: number, j: number, channel: number): number =>
      i > 0 && i < n - 1 && j > 0 && j < n - 1 ? source[(j * n + i) * 4 + channel]! : 0;

    for (let j = 1; j < n - 1; j++) {
      const worldZ = this.originZ + (j / n - 0.5) * this.extent;
      for (let i = 1; i < n - 1; i++) {
        const worldX = this.originX + (i / n - 0.5) * this.extent;
        const oldX = i + shiftX,
          oldZ = j + shiftZ;
        const h = at(oldX, oldZ, 0),
          v = at(oldX, oldZ, 1);
        const lap =
          at(oldX + 1, oldZ, 0) +
          at(oldX - 1, oldZ, 0) +
          at(oldX, oldZ + 1, 0) +
          at(oldX, oldZ - 1, 0) -
          4 * h;
        let velocity = 0.9855 * v + c2 * lap;
        let foam =
          (0.76 * at(oldX, oldZ, 2) +
            0.06 *
              (at(oldX + 1, oldZ, 2) +
                at(oldX - 1, oldZ, 2) +
                at(oldX, oldZ + 1, 2) +
                at(oldX, oldZ - 1, 2))) *
          0.983;
        let air = at(oldX, oldZ, 3);
        const dx = worldX - x,
          dz = worldZ - z;
        const qx = dx * c - dz * s,
          qz = dx * s + dz * c;
        if (!kayak && Math.abs(qx) < 4.3 && qz < 3.53 && qz > -9) {
          const plane = smooth(0.43, 0.98, speedFactor);
          const absX = Math.abs(qx);
          const foreX = qx / 0.46,
            foreZ = (qz + 0.51 * plane - 1.17) / 0.72;
          const aftX = qx / 0.611,
            aftZ = (qz + 1.76) / 0.46;
          const chine =
            0.673 -
            0.2 * Math.max(0, qz + 0.51 * plane - 0.37) +
            0.041 * Math.min(0, qz + 0.51 * plane + 0.1);
          const railX = (absX - chine) / 0.159,
            railZ = (qz + 0.51 * plane - 0.47) / 0.73;
          const screwX = qx / 0.434,
            screwZ = (qz + 2.28) / 0.63;
          const railImpact = Math.exp(-railX * railX - railZ * railZ);
          const jet = Math.exp(-screwX * screwX - screwZ * screwZ);
          const forward =
            (1.42 * foreX ** 2 + 0.58 * foreZ ** 2 - 1) * Math.exp(-(foreX ** 2) - foreZ ** 2);
          const aft =
            (0.724 * aftX ** 2 + 1.276 * aftZ ** 2 - 1) * Math.exp(-(aftX ** 2) - aftZ ** 2);
          const edge = railX * 0.88827;
          const shoulder =
            (0.00215 * (1.89 * edge ** 2 + 0.11 * railZ ** 2 - 1) + 0.0038 * edge) *
            Math.exp(-(edge ** 2) - railZ ** 2);
          velocity += head * (0.00415 * forward + 0.00385 * aft + (0.82 + 0.47 * plane) * shoulder);
          const pulses = Math.sin(this.time * 27 + qz * 6.5) + Math.sin(this.time * 12.6 - qx * 11);
          const cornerX = (absX - 0.63) / 0.167,
            cornerZ = (qz + 1.98) / 0.24;
          const sideJets = Math.exp(-(cornerX ** 2) - cornerZ ** 2);
          const churn = Math.max(
            0,
            (0.184 * railImpact + 0.068 * sideJets) * pressureLoad * (1 + 0.177 * pulses)
          );
          foam += Math.min(1, churn) * (1 - foam);
          const ventilation =
            0.5 + 0.32 * Math.sin(7.9 * this.time) + 0.18 * Math.sin(13.1 * this.time + 2.3 * qx);
          air +=
            Math.max(0, throttle) *
            jet *
            (1.29 - 0.98 * smooth(0.08, 1.18, Math.abs(screwX))) *
            (0.069 + 0.196 * ventilation) *
            (1 - air);
        } else if (kayak && Math.abs(qx) < 1.72 && Math.abs(qz) < 2.1) {
          const phase = this.time * 3.6;
          const side = Math.sin(phase) < 0 ? -1 : 1;
          const stroke = Math.max(0, throttle) * Math.max(0, Math.sin(phase) ** 2);
          const bowX = qx / 0.23,
            bowZ = (qz - 0.79) / 0.44;
          const sternX = qx / 0.26,
            sternZ = (qz + 0.79) / 0.35;
          const bladeX = (qx - side * 0.8) / 0.123,
            bladeZ = (qz - 0.4 * Math.cos(phase)) / 0.189;
          const pressure = (a: number, b: number) => {
            const r = a * a + b * b;
            return (r - 1) * Math.exp(-r);
          };
          velocity +=
            (0.00447 * pressure(bowX, bowZ) + 0.0038 * pressure(sternX, sternZ)) *
              Math.min(1.33, speed * 0.26) +
            pressure(bladeX, bladeZ) * 0.0092 * stroke;
          const churn =
            Math.exp(-sternX * sternX - sternZ * sternZ) * 0.114 * Math.min(1.33, speed * 0.26) +
            Math.exp(-bladeX * bladeX - bladeZ * bladeZ) * 0.62 * stroke;
          foam += Math.min(1, churn) * (1 - foam);
        }
        const release = 0.028 * air;
        air -= release;
        const breaker = smooth(0.005, 0.021, -lap) * smooth(0.012, 0.084, h + velocity);
        foam += (release + 0.009 * breaker) * (1 - foam);
        const rim =
          1 - smooth(0.395, 0.498, Math.max(Math.abs(i / n - 0.5), Math.abs(j / n - 0.5)));
        const out = (j * n + i) * 4;
        target[out] = rim * clamp(h + velocity, -0.195, 0.195);
        target[out + 1] = rim * clamp(velocity, -0.04, 0.04);
        target[out + 2] = rim * clamp(foam, 0, 1);
        target[out + 3] = rim * clamp(air, 0, 1);
      }
    }
    this.current = target;
    this.next = source;
  }

  sample(x: number, z: number): [number, number] {
    if (!this.initialized) return [0, 0];
    const u = 0.5 + (x - this.originX) / this.extent;
    const v = 0.5 + (z - this.originZ) / this.extent;
    if (Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5)) >= 0.498) return [0, 0];
    const px = u * this.size - 0.5,
      pz = v * this.size - 0.5;
    const i = Math.floor(px),
      j = Math.floor(pz),
      fx = px - i,
      fz = pz - j;
    const at = (col: number, row: number, channel: number) =>
      this.current[
        (clamp(row, 0, this.size - 1) * this.size + clamp(col, 0, this.size - 1)) * 4 + channel
      ]!;
    const interpolate = (channel: number) =>
      (at(i, j, channel) * (1 - fx) + at(i + 1, j, channel) * fx) * (1 - fz) +
      (at(i, j + 1, channel) * (1 - fx) + at(i + 1, j + 1, channel) * fx) * fz;
    return [interpolate(0), interpolate(2)];
  }

  dispose(): void {
    this.texture?.dispose();
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function smooth(a: number, b: number, value: number): number {
  const t = clamp((value - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
