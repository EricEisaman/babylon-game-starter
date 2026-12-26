// ============================================================================
// PROCEDURAL STATE AUDIO
// Synthesized one-shots for state events when an environment does not name an
// existing sound or supply a sound URL. Splash and bubble sounds are layered
// and randomized per play so repeats do not sound identical; the size option
// (0..1, from event intensity) drives pitch, duration, and bubble count.
// ============================================================================

import type { ProceduralStateSound } from '../../types/state_events';

export interface ProceduralStateAudioOptions {
  readonly volume: number;
  readonly pitch: number;
  /** Event magnitude 0..1. Small is higher and shorter, large is lower and longer. */
  readonly size?: number;
}

interface NoiseOptions {
  readonly duration: number;
  readonly volume: number;
  readonly filterType: BiquadFilterType;
  readonly startFrequency: number;
  readonly endFrequency: number;
  readonly delay?: number;
  readonly q?: number;
  readonly attack?: number;
}

interface ToneOptions {
  readonly duration: number;
  readonly volume: number;
  readonly type: OscillatorType;
  readonly startFrequency: number;
  readonly endFrequency: number;
  readonly delay?: number;
  readonly attack?: number;
  /** Pitch sweep time when it differs from the gain duration (bubbles). */
  readonly sweepDuration?: number;
}

export class ProceduralStateAudio {
  private static context: AudioContext | null = null;
  private static master: GainNode | null = null;
  private static noiseBuffer: AudioBuffer | null = null;
  private static brownNoiseBuffer: AudioBuffer | null = null;
  private static warnedUnavailable = false;

  public static play(kind: ProceduralStateSound, options: ProceduralStateAudioOptions): void {
    const context = this.ensureContext();
    if (!context) {
      return;
    }
    if (context.state === 'suspended') {
      void context
        .resume()
        .then(() => {
          this.playInternal(kind, options);
        })
        .catch((error: unknown) => {
          console.warn('Procedural state audio could not resume', error);
        });
      return;
    }
    this.playInternal(kind, options);
  }

  public static dispose(): void {
    if (this.context) {
      void this.context.close();
    }
    this.context = null;
    this.master = null;
    this.noiseBuffer = null;
    this.brownNoiseBuffer = null;
    this.warnedUnavailable = false;
  }

  private static ensureContext(): AudioContext | null {
    if (this.context && this.master) {
      return this.context;
    }
    if (typeof window === 'undefined' || !window.AudioContext) {
      if (!this.warnedUnavailable) {
        console.warn('Procedural state audio is unavailable in this browser');
        this.warnedUnavailable = true;
      }
      return null;
    }
    const context = new window.AudioContext();
    this.context = context;

    // Master chain: gentle lowpass to tame harshness, a short feedback delay
    // as a cheap room, and a compressor so layered splashes do not clip.
    this.master = context.createGain();
    this.master.gain.value = 0.9;
    const lowpass = context.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 9000;
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 24;
    compressor.ratio.value = 8;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.24;
    this.master.connect(lowpass);
    lowpass.connect(compressor);
    compressor.connect(context.destination);

    const delay = context.createDelay(0.1);
    delay.delayTime.value = 0.037;
    const feedback = context.createGain();
    feedback.gain.value = 0.25;
    const wet = context.createGain();
    wet.gain.value = 0.15;
    lowpass.connect(delay);
    delay.connect(feedback);
    feedback.connect(delay);
    delay.connect(wet);
    wet.connect(compressor);

    return context;
  }

  private static playInternal(
    kind: ProceduralStateSound,
    options: ProceduralStateAudioOptions
  ): void {
    const volume = this.clamp(options.volume, 0, 1);
    const pitch = this.clamp(options.pitch, 0.25, 4) * this.rand(0.94, 1.06);
    const size = this.clamp(options.size ?? 0.5, 0, 1);
    if (volume <= 0) {
      return;
    }

    switch (kind) {
      case 'splash':
        this.splash(volume, pitch, size);
        break;
      case 'swoosh':
        this.swoosh(volume, pitch, size);
        break;
      case 'bubble':
        this.bubbles(volume, pitch, size);
        break;
      case 'drip': {
        const base = this.rand(520, 680) * pitch;
        this.tone({
          duration: 0.22,
          volume: volume * 0.5,
          type: 'sine',
          startFrequency: base,
          endFrequency: base * 0.7,
          attack: 0.015
        });
        this.tone({
          duration: 0.2,
          volume: volume * 0.32,
          type: 'sine',
          startFrequency: base * this.rand(0.8, 0.92),
          endFrequency: base * 0.62,
          delay: this.rand(0.12, 0.2),
          attack: 0.015
        });
        break;
      }
      case 'step':
        this.noise({
          duration: 0.1,
          volume: volume * 0.85,
          filterType: 'lowpass',
          startFrequency: 420 * pitch,
          endFrequency: 220 * pitch,
          attack: 0.02
        });
        break;
      case 'jump':
        this.noise({
          duration: 0.24,
          volume: volume * 0.85,
          filterType: 'bandpass',
          startFrequency: 380 * pitch,
          endFrequency: 820 * pitch,
          q: 0.6,
          attack: 0.04
        });
        break;
      case 'land':
        this.tone({
          duration: 0.24,
          volume: volume * 0.8,
          type: 'sine',
          startFrequency: 98 * pitch,
          endFrequency: 48 * pitch,
          attack: 0.02
        });
        this.noise({
          duration: 0.14,
          volume: volume * 0.35,
          filterType: 'lowpass',
          startFrequency: 300 * pitch,
          endFrequency: 150 * pitch,
          attack: 0.025
        });
        break;
    }
  }

  /**
   * Three layers: filtered-noise impact, bubble body, droplet tail.
   * Bubble timing is clustered early (pow curve) like a real decay.
   */
  private static splash(volume: number, pitch: number, size: number): void {
    // 1. Impact: low whoosh sweeping down, scaled by size. No crack layer;
    // even a fast entry stays soft.
    this.noise({
      duration: 0.18 + 0.25 * size,
      volume: volume * (0.28 + 0.32 * size),
      filterType: 'bandpass',
      startFrequency: (750 + 550 * size) * pitch,
      endFrequency: 220 * pitch,
      q: 0.7,
      attack: 0.03
    });
    // 2. Body: lower whoosh of displaced water.
    this.noise({
      duration: 0.3 + 0.7 * size,
      volume: volume * (0.25 + 0.45 * size),
      filterType: 'bandpass',
      startFrequency: 900 * pitch,
      endFrequency: 200 * pitch,
      q: 0.7,
      attack: 0.006
    });
    // 3. Bubbles: bigger splash, lower pitch, more of them.
    const bubbleCount = Math.round(4 + 12 * size);
    for (let index = 0; index < bubbleCount; index += 1) {
      const frequency = this.rand(300, 900) * (1.4 - size * 0.7) * pitch;
      this.tone({
        duration: this.rand(0.05, 0.12),
        volume: volume * this.rand(0.08, 0.22),
        type: 'sine',
        startFrequency: frequency,
        endFrequency: frequency * this.rand(1.6, 2.4),
        delay: 0.02 + Math.pow(Math.random(), 1.8) * (0.3 + 0.6 * size),
        attack: 0.004,
        sweepDuration: 0.08
      });
    }
    // 4. Droplets: sparse high ticks falling back down.
    const dropletCount = Math.round(2 + 10 * size);
    for (let index = 0; index < dropletCount; index += 1) {
      this.noise({
        duration: this.rand(0.02, 0.05),
        volume: volume * this.rand(0.01, 0.03 + 0.04 * size),
        filterType: 'bandpass',
        startFrequency: this.rand(2600, 5200) * pitch,
        endFrequency: this.rand(1800, 3000) * pitch,
        q: 2.5,
        delay: 0.15 + Math.pow(Math.random(), 0.7) * (0.5 + 0.8 * size),
        attack: 0.008
      });
    }
  }

  /** Submerged bubble cluster over a soft wash. */
  private static bubbles(volume: number, pitch: number, size: number): void {
    this.noise({
      duration: 0.5,
      volume: volume * 0.18,
      filterType: 'lowpass',
      startFrequency: 700 * pitch,
      endFrequency: 240 * pitch,
      attack: 0.02
    });
    const count = 6 + Math.round(6 * size);
    for (let index = 0; index < count; index += 1) {
      const frequency = this.rand(280, 760) * (1.3 - size * 0.5) * pitch;
      this.tone({
        duration: this.rand(0.05, 0.13),
        volume: volume * this.rand(0.1, 0.26),
        type: 'sine',
        startFrequency: frequency,
        endFrequency: frequency * this.rand(1.6, 2.4),
        delay: Math.pow(Math.random(), 1.5) * 0.55,
        attack: 0.004,
        sweepDuration: 0.08
      });
    }
  }

  /**
   * Gentle water swoosh: brown noise under a slow bandpass glide with a
   * swell envelope, LFO wobble, stereo sweep, and soft trailing bubbles.
   * Size acts as speed: faster is brighter and more bubbly.
   */
  private static swoosh(volume: number, pitch: number, size: number): void {
    const context = this.ensureContext();
    if (!context || !this.master) {
      return;
    }
    const speed = size;
    const duration = 0.65 + 0.75 * size;
    const start = context.currentTime + 0.01;

    const source = context.createBufferSource();
    source.buffer = this.getBrownNoiseBuffer(context);
    source.loop = true;
    source.playbackRate.value = this.rand(0.9, 1.1);

    const bandpass = context.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.Q.value = this.rand(0.6, 1.2);
    bandpass.frequency.setValueAtTime((250 + 150 * speed) * pitch, start);
    bandpass.frequency.exponentialRampToValueAtTime(
      (750 + 650 * speed) * pitch,
      start + duration * 0.45
    );
    bandpass.frequency.exponentialRampToValueAtTime(300 * pitch, start + duration);

    const lowpass = context.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = (1800 + 1100 * speed) * pitch;
    lowpass.Q.value = 0.3;

    const peak = volume * (0.55 + 0.45 * speed);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), start + duration * 0.4);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    const lfo = context.createOscillator();
    lfo.frequency.value = this.rand(5, 9);
    const lfoGain = context.createGain();
    lfoGain.gain.value = peak * 0.12;
    lfo.connect(lfoGain);
    lfoGain.connect(gain.gain);
    lfo.start(start);
    lfo.stop(start + duration + 0.1);

    const direction = Math.random() < 0.5 ? -1 : 1;
    const panner = context.createStereoPanner();
    panner.pan.setValueAtTime(-0.6 * direction, start);
    panner.pan.linearRampToValueAtTime(0.6 * direction, start + duration);

    source.connect(bandpass);
    bandpass.connect(lowpass);
    lowpass.connect(gain);
    gain.connect(panner);
    panner.connect(this.master);
    source.start(start, this.rand(0, 1));
    source.stop(start + duration + 0.1);

    const bubbleCount = 2 + Math.floor(4 * speed);
    for (let index = 0; index < bubbleCount; index += 1) {
      const frequency = this.rand(420, 900) * pitch;
      this.tone({
        duration: this.rand(0.05, 0.1),
        volume: volume * this.rand(0.02, 0.05),
        type: 'sine',
        startFrequency: frequency,
        endFrequency: frequency * this.rand(1.4, 1.9),
        delay: duration * this.rand(0.2, 0.9),
        attack: 0.02,
        sweepDuration: 0.06
      });
    }
  }

  private static noise(options: NoiseOptions): void {
    const context = this.ensureContext();
    if (!context || !this.master) {
      return;
    }
    const start = context.currentTime + (options.delay ?? 0);
    const source = context.createBufferSource();
    source.buffer = this.getNoiseBuffer(context);
    source.loop = true;
    source.playbackRate.value = this.rand(0.8, 1.2);
    const filter = context.createBiquadFilter();
    filter.type = options.filterType;
    filter.Q.value = options.q ?? 0.8;
    filter.frequency.setValueAtTime(Math.max(30, options.startFrequency), start);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(30, options.endFrequency),
      start + options.duration
    );
    const gain = context.createGain();
    this.envelope(gain, start, options.duration, options.volume, options.attack);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    source.start(start, this.rand(0, 1));
    source.stop(start + options.duration + 0.05);
  }

  private static tone(options: ToneOptions): void {
    const context = this.ensureContext();
    if (!context || !this.master) {
      return;
    }
    const start = context.currentTime + (options.delay ?? 0);
    const oscillator = context.createOscillator();
    oscillator.type = options.type;
    oscillator.frequency.setValueAtTime(Math.max(25, options.startFrequency), start);
    oscillator.frequency.exponentialRampToValueAtTime(
      Math.max(25, options.endFrequency),
      start + (options.sweepDuration ?? options.duration)
    );
    const gain = context.createGain();
    this.envelope(gain, start, options.duration, options.volume, options.attack);
    oscillator.connect(gain);
    gain.connect(this.master);
    oscillator.start(start);
    oscillator.stop(start + Math.max(options.duration, options.sweepDuration ?? 0) + 0.05);
  }

  private static envelope(
    gain: GainNode,
    start: number,
    duration: number,
    volume: number,
    attack = 0.015
  ): void {
    const peak = Math.max(0.0002, volume);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peak, start + Math.min(attack, duration * 0.5));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  }

  private static getNoiseBuffer(context: AudioContext): AudioBuffer {
    if (this.noiseBuffer) {
      return this.noiseBuffer;
    }
    const length = Math.ceil(context.sampleRate * 2);
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 22222;
    for (let index = 0; index < length; index += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[index] = (seed / 0xffffffff) * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  /** Brown-ish noise: softer and less hissy than white, for swooshes. */
  private static getBrownNoiseBuffer(context: AudioContext): AudioBuffer {
    if (this.brownNoiseBuffer) {
      return this.brownNoiseBuffer;
    }
    const length = Math.ceil(context.sampleRate * 3);
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 987654321;
    let last = 0;
    for (let index = 0; index < length; index += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const white = (seed / 0xffffffff) * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[index] = last * 3.5;
    }
    this.brownNoiseBuffer = buffer;
    return buffer;
  }

  private static rand(min: number, max: number): number {
    return min + Math.random() * (max - min);
  }

  private static clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
  }
}
