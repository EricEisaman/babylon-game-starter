// Ported verbatim from sigma-water @ 833ee57
// packages/sigma-water-core/src/lib/lake/LakeAudio.ts (docs/project/PLAN.md phases D/G).
// Deviation: imports rand/smooth from the ported lake_world and BoatModelId
// from starter types; ambience bank still fetches lake-sounds.mp3.
import { VEHICLES_CONFIG } from '../../config/vehicles';
import { rand, smooth } from '../terrain/lake_world';

import type { BoatModelId } from '../../types/vehicles';

const TAU = 2 * Math.PI;
const REFERENCE_RPM = 1920;

function normalizedBuffer(
  context: AudioContext,
  seconds: number,
  fill: (samples: Float32Array, rate: number) => void
): AudioBuffer {
  const rate = Math.min(32000, context.sampleRate);
  const buffer = context.createBuffer(1, Math.round(rate * seconds), rate);
  const samples = buffer.getChannelData(0);
  fill(samples, rate);
  let power = 0;
  for (let i = 0; i < samples.length; i++) power += samples[i]! * samples[i]!;
  const gain = Math.sqrt(samples.length / Math.max(power, 1e-6));
  for (let i = 0; i < samples.length; i++) samples[i] = samples[i]! * gain;
  return buffer;
}

function ring(
  samples: Float32Array,
  rate: number,
  start: number,
  hz: number,
  seconds: number,
  amplitude: number
): void {
  const omega = (TAU * hz) / rate;
  const damping = Math.exp(-1 / (seconds * rate));
  const pole = 2 * Math.cos(omega);
  let previous = -Math.sin(omega),
    current = 0;
  const count = Math.min(Math.ceil(5 * seconds * rate), samples.length);
  for (let i = 0; i < count; i++) {
    const idx = (start + i) % samples.length;
    samples[idx] = samples[idx]! + amplitude * current;
    const next = pole * current - previous;
    previous = current;
    current = next;
    amplitude *= damping;
  }
}

// The reference launch's cross-plane V8 exhaust and induction buffers.
function makeMotor(context: AudioContext): [AudioBuffer, AudioBuffer] {
  const random = rand(496239);
  const rate = Math.min(32000, context.sampleRate);
  const cylinders = [0.96, 0.43, 0.46, 1, 0.41, 0.83, 0.97, 0.37];
  const cycles = 40,
    seconds = (120 * cycles) / REFERENCE_RPM;
  const impulses: [number, number][] = [];
  for (let n = 0; n < cycles * 8; n++) {
    const t = (n * seconds) / (8 * cycles) + random() * 0.00043;
    impulses.push([Math.floor(t * rate), cylinders[n % 8]! * (0.72 + 0.56 * random())]);
  }
  const exhaust = normalizedBuffer(context, seconds, (samples) => {
    const air = rand(19399),
      length = Math.round(rate * 0.022);
    for (const [i, power] of impulses) {
      ring(samples, rate, i, 87 + random() * 13, 0.013, power * 0.78);
      ring(samples, rate, i, 158 + random() * 12, 0.0086, power * 0.55);
      ring(samples, rate, i, 349 + random() * 45, 0.0038, power * 0.23);
      ring(samples, rate, i + Math.floor(rate * 0.0057), 113, 0.009, -power * 0.47);
      let hiss = 0,
        low = 0;
      for (let j = 0; j < length; j++) {
        hiss += (air() * 2 - 1 - hiss) * 0.12;
        low += (hiss - low) * 0.015;
        const envelope = Math.min(1, (j * 800) / rate) * (1 - j / length);
        const idx = (i + j) % samples.length;
        samples[idx] = samples[idx]! + 2 * power * envelope * (hiss - low);
      }
    }
  });
  const induction = normalizedBuffer(context, seconds, (samples) => {
    for (const [i, power] of impulses) {
      const delay = Math.floor(rate * (0.001 + random() * 0.0008));
      let pressure = 0,
        slow = 0;
      for (let j = 0; j < rate * 0.011; j++) {
        pressure += (random() * 2 - 1 - pressure) * 0.35;
        slow += (pressure - slow) * 0.043;
        const idx = (i + j + delay) % samples.length;
        samples[idx] = samples[idx]! + power * (pressure - slow) * (1 - j / (rate * 0.011)) ** 3;
      }
      ring(samples, rate, i, 711 + 120 * random(), 0.0029, power * 0.047);
    }
  });
  for (const buffer of [exhaust, induction]) {
    const samples = buffer.getChannelData(0);
    let mean = 0;
    for (let i = 0; i < samples.length; i++) mean += samples[i]!;
    mean /= samples.length;
    for (let i = 0; i < samples.length; i++) samples[i] = samples[i]! - mean;
  }
  return [exhaust, induction];
}

export interface SoundState {
  model: BoatModelId;
  driving: boolean;
  speed: number;
  throttle: number;
  paddling: boolean;
  paddlePhase: number;
  underwater: boolean;
  cameraY: number;
  waterHeight: number;
  cameraZ: number;
  wind: number;
  /** Shift-boost flag: raises motor gain (starter addition, not in sigma-water). */
  boost: boolean;
}

export class LakeAudio {
  private readonly context = new AudioContext();
  private readonly abort = new AbortController();
  private readonly master = this.context.createGain();
  private readonly filter = this.context.createBiquadFilter();
  private readonly ambience = this.context.createGain();
  private readonly exhaust = this.context.createGain();
  private readonly induction = this.context.createGain();
  private readonly random = rand(235780);
  private bank: AudioBuffer | null = null;
  private motorSources: AudioBufferSourceNode[] = [];
  private enabled = false;
  private disposed = false;
  private paddleWet = false;
  private paddleSide = 0;
  private nextPaddle = 0;
  private lastUpdate = 0;

  constructor(private readonly soundUrl: string) {
    this.master.gain.value = 0;
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 21300;
    this.ambience.gain.value = 0;
    this.exhaust.gain.value = 0;
    this.induction.gain.value = 0;
    this.ambience.connect(this.filter);
    this.exhaust.connect(this.filter);
    this.induction.connect(this.filter);
    this.filter.connect(this.master).connect(this.context.destination);
  }

  async setEnabled(enabled: boolean): Promise<void> {
    if (this.disposed) throw new Error('Lake audio has been disposed');
    if (!enabled) {
      this.enabled = false;
      this.master.gain.setTargetAtTime(0, this.context.currentTime, 0.05);
      await this.context.suspend();
      return;
    }
    await this.context.resume();
    if (!this.bank) {
      const response = await fetch(this.soundUrl, { signal: this.abort.signal });
      if (!response.ok) throw new Error(`Failed to load lake audio (${response.status})`);
      const bank = await this.context.decodeAudioData(await response.arrayBuffer());
      if (bank.duration < 24) throw new Error('Lake audio recording is incomplete');
      if (this.disposed) throw new Error('Lake audio was disposed while loading');
      this.bank = bank;
      const lake = this.context.createBufferSource();
      lake.buffer = bank;
      lake.loop = true;
      lake.loopStart = 10;
      lake.loopEnd = 24;
      lake.connect(this.ambience);
      lake.start(0, 10 + this.random() * 10);
      const [exhaust, induction] = makeMotor(this.context);
      for (const [buffer, gain] of [
        [exhaust, this.exhaust],
        [induction, this.induction]
      ] as const) {
        const source = this.context.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.connect(gain);
        source.start();
        this.motorSources.push(source);
      }
    }
    this.enabled = true;
    this.lastUpdate = 0;
    this.master.gain.setTargetAtTime(0.86, this.context.currentTime, 0.22);
  }

  private playPaddle(
    offset: number,
    duration: number,
    volume: number,
    pan: number,
    rate: number
  ): void {
    if (!this.bank) return;
    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    const panner = this.context.createStereoPanner();
    source.buffer = this.bank;
    source.playbackRate.value = rate;
    gain.gain.value = volume;
    panner.pan.value = pan;
    source.connect(gain).connect(panner).connect(this.filter);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      panner.disconnect();
    };
    source.start(this.context.currentTime, offset, duration);
  }

  update(state: SoundState): void {
    if (!this.enabled || this.context.state !== 'running') return;
    const now = this.context.currentTime;
    if (now - this.lastUpdate < 0.027) return;
    this.lastUpdate = now;
    const fade = (param: AudioParam, value: number, time = 0.13) =>
      param.setTargetAtTime(value, now, time);
    const shore = smooth(126, 168, state.cameraZ);
    const height = Math.max(0, state.cameraY - state.waterHeight);
    fade(
      this.ambience.gain,
      ((0.028 + 0.107 * shore) * (0.74 + state.wind * 0.45)) / Math.hypot(1, height / 8),
      0.23
    );
    fade(this.filter.frequency, state.underwater ? 545 : 21300, 0.06);

    const driving = state.driving && state.model === 'lakeLaunch';
    const speed = driving ? Math.max(0, state.speed) : 0;
    const throttle = driving ? Math.max(0, Math.min(1, state.throttle)) : 0;
    const advance = Math.min(1, speed / 11.1);
    const slip = Math.max(0, throttle - advance);
    const load = driving ? 0.32 + 0.65 * Math.sqrt(throttle) + 0.25 * slip : 0;
    const rpm =
      660 + 2470 * (0.59 * advance + 0.41 * throttle) + 460 * Math.sqrt(throttle) + 534 * slip;
    const boostGain = state.boost ? VEHICLES_CONFIG.boat.boost.motorVolumeMultiplier : 1;
    fade(this.exhaust.gain, 0.044 * load * boostGain);
    fade(this.induction.gain, 0.011 * load * (0.44 + throttle) * boostGain);
    for (const source of this.motorSources) fade(source.playbackRate, rpm / REFERENCE_RPM, 0.103);

    const swing = state.paddling ? Math.sin(state.paddlePhase) : 0;
    const wet = smooth(0.56, 0.89, Math.abs(swing));
    const side = Math.sign(swing);
    if (this.paddleWet && (!state.paddling || wet < 0.045 || side !== this.paddleSide)) {
      if (state.paddling) {
        const lift = [0, 2, 3, 4, 5, 7][Math.floor(this.random() * 6)]!;
        this.playPaddle(
          lift * 1.2 + 0.624,
          0.456,
          0.087,
          0.27 * swing,
          0.934 + 0.136 * this.random()
        );
      }
      this.paddleWet = false;
    }
    if (state.paddling && wet > 0.12 && !this.paddleWet && now >= this.nextPaddle) {
      const entry = Math.floor(this.random() * 8);
      const velocity = Math.min(1.5, state.speed / 5);
      this.playPaddle(
        entry * 1.2 + 0.028,
        0.548,
        0.211 * (0.66 + 0.32 * velocity),
        0.27 * swing,
        (0.91 + 0.097 * velocity) * (0.963 + 0.071 * this.random())
      );
      this.paddleWet = true;
      this.paddleSide = side;
      this.nextPaddle = now + 0.23;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.enabled = false;
    this.abort.abort();
    void this.context.close().catch((error: unknown) => {
      console.error('Failed to close lake audio:', error);
    });
  }
}
