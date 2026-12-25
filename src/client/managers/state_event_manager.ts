// ============================================================================
// STATE EVENT MANAGER
// Applies environment state-event bindings, dispatches per-event sound, and
// calls registered custom handlers. FSM producers emit payloads; this layer
// owns what each discrete event does.
// ============================================================================

import { STATE_EVENT_DEFAULTS, SOUND_EFFECT_GAINS } from '../config/assets';

import { AudioManager } from './audio_manager';
import { ProceduralStateAudio } from './state/procedural_state_audio';

import type { Environment } from '../types/environment';
import type {
  CameraStateEventName,
  CharacterStateEventName,
  EnvironmentStateEventsConfig,
  StateEventBinding,
  StateEventHandler,
  StateEventPayload,
  StateEventSoundConfig
} from '../types/state_events';

export type StateEventListener = (payload: StateEventPayload) => void;

export class StateEventManager {
  public static readonly managerName = 'state_event';
  private static environmentName = '';
  private static config: EnvironmentStateEventsConfig | null = null;
  private static readonly handlers = new Map<string, StateEventHandler>();
  private static readonly listeners = new Set<StateEventListener>();
  private static readonly loadingUrlSounds = new Map<string, Promise<void>>();
  private static readonly warned = new Set<string>();

  public static initialize(): void {
    // Producers own scene resources; this layer holds only bindings.
  }

  public static apply(environment: Environment): void {
    this.environmentName = environment.name;
    this.config = this.mergeConfig(environment.stateEvents);
    this.warned.clear();
    this.preloadUrlSounds();
  }

  public static clear(): void {
    this.environmentName = '';
    this.config = null;
    this.warned.clear();
  }

  public static dispose(): void {
    this.clear();
    this.handlers.clear();
    this.listeners.clear();
    this.loadingUrlSounds.clear();
    ProceduralStateAudio.dispose();
  }

  public static isApplied(): boolean {
    return this.config !== null;
  }

  public static registerHandler(id: string, handler: StateEventHandler): () => void {
    if (this.handlers.has(id)) {
      throw new Error(`State event handler "${id}" is already registered`);
    }
    this.handlers.set(id, handler);
    return () => {
      if (this.handlers.get(id) === handler) {
        this.handlers.delete(id);
      }
    };
  }

  public static subscribe(listener: StateEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public static emit(payload: StateEventPayload): boolean {
    if (!this.config || payload.environmentName !== this.environmentName) {
      return false;
    }
    const binding = this.bindingFor(payload);
    if (binding?.enabled === false) {
      return false;
    }

    for (const listener of this.listeners) {
      try {
        listener(payload);
      } catch (error) {
        console.error(`State event listener failed for ${payload.subject}.${payload.event}`, error);
      }
    }

    if (binding?.sound) {
      this.dispatchSound(payload, binding.sound);
    }
    if (binding?.handlerId) {
      this.dispatchHandler(payload, binding.handlerId);
    }
    return true;
  }

  private static bindingFor(payload: StateEventPayload): StateEventBinding | undefined {
    if (!this.config) {
      return undefined;
    }
    return payload.subject === 'camera'
      ? this.config.camera?.[payload.event as CameraStateEventName]
      : this.config.character?.[payload.event as CharacterStateEventName];
  }

  private static dispatchHandler(payload: StateEventPayload, handlerId: string): void {
    const handler = this.handlers.get(handlerId);
    if (!handler) {
      this.warnOnce(
        `handler:${handlerId}`,
        `State event handler "${handlerId}" is not registered for ${payload.subject}.${payload.event}`
      );
      return;
    }
    try {
      const result = handler(payload);
      if (result instanceof Promise) {
        void result.catch((error: unknown) => {
          console.error(`State event handler "${handlerId}" failed`, error);
        });
      }
    } catch (error) {
      console.error(`State event handler "${handlerId}" failed`, error);
    }
  }

  private static dispatchSound(payload: StateEventPayload, sound: StateEventSoundConfig): void {
    const intensity = this.intensity(payload);
    const volume = this.clamp((sound.volume ?? 1) * intensity, 0, 1);
    const pitch = sound.pitch ?? 1;

    if (sound.url) {
      const key = this.urlSoundKey(payload.subject, payload.event, sound);
      const existing = AudioManager.getSound(key);
      if (existing) {
        existing.setVolume(volume);
        existing.play();
        return;
      }
      void this.loadUrlSound(key, sound, volume).then(() => {
        const loaded = AudioManager.getSound(key);
        if (loaded) {
          loaded.setVolume(volume);
          loaded.play();
        }
      });
      return;
    }

    if (sound.name) {
      const existing = AudioManager.getSound(sound.name);
      if (!existing) {
        this.warnOnce(
          `name:${sound.name}`,
          `State event sound "${sound.name}" is not loaded for ${payload.subject}.${payload.event}`
        );
        return;
      }
      existing.setVolume(volume);
      existing.play();
      return;
    }

    if (sound.procedural) {
      const immersion = payload.next?.regions.immersion;
      const depthFeet = Number(
        payload.next?.context.depthFeet ?? payload.next?.context.depth ?? -999
      );
      const inWater = (immersion !== undefined && immersion !== 'dry') || depthFeet > -0.3;
      const size = this.clamp((intensity - 0.35) / 0.9, 0.08, 1);
      const dryLocomotionInWater =
        inWater &&
        (sound.procedural === 'land' || sound.procedural === 'step' || sound.procedural === 'jump');
      // A slow wade-in swooshes; only a fast entry earns the splash crack.
      const gentleSplash = sound.procedural === 'splash' && size < 0.9;
      const kind = dryLocomotionInWater || gentleSplash ? 'swoosh' : sound.procedural;
      const gain = Math.max(0, SOUND_EFFECT_GAINS[kind] ?? 1);
      ProceduralStateAudio.play(kind, { volume: volume * gain, pitch, size });
    }
  }

  private static preloadUrlSounds(): void {
    if (!this.config) {
      return;
    }
    const subjects = [
      ['camera', this.config.camera],
      ['character', this.config.character]
    ] as const;
    for (const [subject, bindings] of subjects) {
      for (const [event, binding] of Object.entries(bindings ?? {})) {
        const sound = binding?.sound;
        if (sound && sound.url) {
          const key = this.urlSoundKey(subject, event, sound);
          if (!AudioManager.getSound(key)) {
            void this.loadUrlSound(key, sound, sound.volume ?? 1);
          }
        }
      }
    }
  }

  private static urlSoundKey(subject: string, event: string, sound: StateEventSoundConfig): string {
    return sound.name ?? `state:${subject}:${event}:${sound.url}`;
  }

  private static loadUrlSound(
    key: string,
    sound: StateEventSoundConfig,
    volume: number
  ): Promise<void> {
    let loading = this.loadingUrlSounds.get(key);
    if (!loading) {
      loading = AudioManager.createSound(key, sound.url ?? '', {
        volume,
        loop: sound.loop ?? false
      }).catch((error: unknown) => {
        this.loadingUrlSounds.delete(key);
        this.warnOnce(
          `url:${key}`,
          `State event sound "${key}" could not be loaded from ${sound.url}: ${String(error)}`
        );
      });
      this.loadingUrlSounds.set(key, loading);
    }
    return loading;
  }

  private static intensity(payload: StateEventPayload): number {
    const speed = Math.hypot(payload.velocity.x, payload.velocity.y, payload.velocity.z);
    switch (payload.event) {
      case 'step':
        return this.clamp(speed / 4, 0.35, 1);
      case 'land':
        return this.clamp(Math.abs(payload.velocity.y) / 8, 0.35, 1.25);
      case 'enterWater':
      case 'emerge':
        return this.clamp(0.45 + speed / 10, 0.45, 1.25);
      case 'waistDeep':
      case 'chestDeep':
        return this.clamp(0.5 + speed / 12, 0.5, 1.1);
      default:
        return 1;
    }
  }

  private static mergeConfig(
    override: EnvironmentStateEventsConfig | undefined
  ): EnvironmentStateEventsConfig {
    return {
      camera: this.mergeSubject(STATE_EVENT_DEFAULTS.camera, override?.camera),
      character: this.mergeSubject(STATE_EVENT_DEFAULTS.character, override?.character)
    };
  }

  private static mergeSubject<T extends string>(
    defaults: Partial<Record<T, StateEventBinding>>,
    override: Partial<Record<T, StateEventBinding>> | undefined
  ): Partial<Record<T, StateEventBinding>> {
    const result: Partial<Record<T, StateEventBinding>> = { ...defaults };
    if (!override) {
      return result;
    }
    for (const [event, binding] of Object.entries(override) as Array<
      [T, StateEventBinding | undefined]
    >) {
      if (!binding) {
        continue;
      }
      const base = result[event];
      const merged: StateEventBinding = { ...base, ...binding };
      const sound = this.mergeSound(base?.sound, binding.sound);
      result[event] = sound === undefined ? merged : { ...merged, sound };
    }
    return result;
  }

  private static mergeSound(
    base: StateEventSoundConfig | false | undefined,
    override: StateEventSoundConfig | false | undefined
  ): StateEventSoundConfig | false | undefined {
    if (override === undefined) {
      return base;
    }
    if (override === false || base === false || base === undefined) {
      return override;
    }
    return { ...base, ...override };
  }

  private static warnOnce(key: string, message: string): void {
    if (this.warned.has(key)) {
      return;
    }
    this.warned.add(key);
    console.warn(message);
  }

  private static clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
  }
}
