// ============================================================================
// STATE EVENT TYPES
// Discrete events emitted from camera and character state transitions.
// Continuous values stay in the FSM snapshot context; these bindings control
// per-event sound and custom handler dispatch.
// ============================================================================

import type {
  StateContext,
  StateRegions,
  StateRelationships,
  StateSnapshot,
  StateTransition
} from '../state/finite_state_machine';

export type StateSubject = 'camera' | 'character';

export type CameraStateEventName = 'enterWater' | 'exitWater';

export type CharacterStateEventName =
  | 'step'
  | 'jump'
  | 'land'
  | 'fall'
  | 'enterWater'
  | 'waistDeep'
  | 'chestDeep'
  | 'submerged'
  | 'emerge'
  | 'exitWater';

export type StateEventName = CameraStateEventName | CharacterStateEventName;

export type ProceduralStateSound =
  | 'splash'
  | 'swoosh'
  | 'bubble'
  | 'drip'
  | 'step'
  | 'jump'
  | 'land';

/** Gain per procedural sound effect type; omitted types use 1. */
export type SoundEffectGains = Partial<Record<ProceduralStateSound, number>>;

export interface StateEventSoundConfig {
  /** Existing AudioManager sound name. */
  readonly name?: string;
  /** Sound file URL. Loaded on first use and cached by event key. */
  readonly url?: string;
  /** Built-in synthesized sound, used when no name or URL is supplied. */
  readonly procedural?: ProceduralStateSound;
  readonly volume?: number;
  readonly pitch?: number;
  readonly loop?: boolean;
}

export interface StateEventBinding {
  readonly enabled?: boolean;
  /** False silences only this event. */
  readonly sound?: StateEventSoundConfig | false;
  /** Registered custom function, for oxygen, health, scoring, or game rules. */
  readonly handlerId?: string;
}

/**
 * Per-event overrides on top of the procedural defaults. Supplying a sound
 * URL replaces the synthesized sound for that event only:
 *
 *   stateEvents: {
 *     character: {
 *       land: { sound: { url: 'https://example.com/land.mp3', volume: 0.8 } },
 *       step: { sound: false }
 *     },
 *     camera: { enterWater: { sound: { url: 'https://example.com/splash.ogg' } } }
 *   }
 *
 * URLs are preloaded when the environment applies. Like textures, remote
 * files need a direct file link with CORS, not a repository blob page.
 */
export interface EnvironmentStateEventsConfig {
  readonly camera?: Partial<Record<CameraStateEventName, StateEventBinding>>;
  readonly character?: Partial<Record<CharacterStateEventName, StateEventBinding>>;
}

export interface StateVector3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface StateEventPayload {
  readonly subject: StateSubject;
  readonly event: StateEventName;
  readonly environmentName: string;
  readonly timeMs: number;
  readonly position: StateVector3;
  readonly velocity: StateVector3;
  readonly previous: StateSnapshot<StateRegions, StateContext, StateRelationships> | null;
  readonly next: StateSnapshot<StateRegions, StateContext, StateRelationships> | null;
  readonly transition: StateTransition<StateRegions, StateContext, StateRelationships> | null;
}

export type StateEventHandler = (payload: StateEventPayload) => void | Promise<void>;
