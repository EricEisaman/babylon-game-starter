// ============================================================================
// FINITE STATE MACHINE
// Orthogonal state regions with typed context and relationships. A subject
// can be in water, grounded, and running at the same time without creating a
// combined state for every permutation. Continuous values live in context;
// guards turn them into discrete transitions with hysteresis, dwell, and
// cooldown where needed.
// ============================================================================

export type StateValue = string | number | boolean | null;
export type StateRegions = Record<string, string>;
export type StateContext = Record<string, StateValue>;
export type StateRelationships = Record<string, string | null>;

export interface StateSnapshot<
  R extends Record<keyof R, string> = StateRegions,
  C extends Record<keyof C, StateValue> = StateContext,
  Rel extends Record<keyof Rel, string | null> = StateRelationships
> {
  readonly regions: Readonly<R>;
  readonly context: Readonly<C>;
  readonly relationships: Readonly<Rel>;
  readonly derived: Readonly<Record<string, StateValue>>;
  readonly enteredAtMs: Readonly<Record<keyof R, number>>;
}

export interface DerivedStateInput<
  R extends Record<keyof R, string> = StateRegions,
  C extends Record<keyof C, StateValue> = StateContext,
  Rel extends Record<keyof Rel, string | null> = StateRelationships
> {
  readonly regions: Readonly<R>;
  readonly context: Readonly<C>;
  readonly relationships: Readonly<Rel>;
}

export interface TransitionGuardInput<
  R extends Record<keyof R, string> = StateRegions,
  C extends Record<keyof C, StateValue> = StateContext,
  Rel extends Record<keyof Rel, string | null> = StateRelationships
> {
  readonly snapshot: StateSnapshot<R, C, Rel>;
  readonly region: keyof R & string;
  readonly from: string;
  readonly to: string;
  readonly nowMs: number;
  readonly timeInStateMs: number;
}

export interface StateTransitionDefinition<
  R extends Record<keyof R, string> = StateRegions,
  C extends Record<keyof C, StateValue> = StateContext,
  Rel extends Record<keyof Rel, string | null> = StateRelationships
> {
  readonly region: keyof R & string;
  readonly from?: string | readonly string[];
  readonly to: string;
  readonly event?: string;
  readonly priority?: number;
  readonly dwellMs?: number;
  readonly cooldownMs?: number;
  readonly when: (input: TransitionGuardInput<R, C, Rel>) => boolean;
}

export interface StateTransition<
  R extends Record<keyof R, string> = StateRegions,
  C extends Record<keyof C, StateValue> = StateContext,
  Rel extends Record<keyof Rel, string | null> = StateRelationships
> {
  readonly region: keyof R & string;
  readonly from: string;
  readonly to: string;
  readonly event: string | null;
  readonly nowMs: number;
  readonly previous: StateSnapshot<R, C, Rel>;
  readonly next: StateSnapshot<R, C, Rel>;
  readonly contextChanges: Readonly<Partial<C>>;
  readonly relationshipChanges: Readonly<Partial<Rel>>;
}

export interface FiniteStateMachineDefinition<
  R extends Record<keyof R, string> = StateRegions,
  C extends Record<keyof C, StateValue> = StateContext,
  Rel extends Record<keyof Rel, string | null> = StateRelationships
> {
  readonly initialRegions: R;
  readonly initialContext: C;
  readonly initialRelationships?: Rel;
  readonly transitions?: readonly StateTransitionDefinition<R, C, Rel>[];
  readonly derived?: Readonly<Record<string, (input: DerivedStateInput<R, C, Rel>) => StateValue>>;
}

export type StateTransitionListener<
  R extends Record<keyof R, string> = StateRegions,
  C extends Record<keyof C, StateValue> = StateContext,
  Rel extends Record<keyof Rel, string | null> = StateRelationships
> = (transition: StateTransition<R, C, Rel>) => void;

export class FiniteStateMachine<
  R extends Record<keyof R, string> = StateRegions,
  C extends Record<keyof C, StateValue> = StateContext,
  Rel extends Record<keyof Rel, string | null> = StateRelationships
> {
  private regions: R;
  private context: C;
  private relationships: Rel;
  private enteredAtMs: Record<keyof R, number>;
  private lastNowMs: number;
  private readonly candidateSinceMs = new Map<StateTransitionDefinition<R, C, Rel>, number>();
  private readonly lastFiredAtMs = new Map<StateTransitionDefinition<R, C, Rel>, number>();
  private readonly listeners = new Set<StateTransitionListener<R, C, Rel>>();

  public constructor(
    private readonly definition: FiniteStateMachineDefinition<R, C, Rel>,
    nowMs = 0
  ) {
    const regionNames = Object.keys(definition.initialRegions);
    if (regionNames.length === 0) {
      throw new Error('FiniteStateMachine requires at least one state region');
    }
    for (const transition of definition.transitions ?? []) {
      if (!(transition.region in definition.initialRegions)) {
        throw new Error(`FiniteStateMachine transition uses unknown region "${transition.region}"`);
      }
      if (transition.to.length === 0) {
        throw new Error(
          `FiniteStateMachine transition for "${transition.region}" has an empty target state`
        );
      }
    }

    this.regions = { ...definition.initialRegions };
    this.context = { ...definition.initialContext };
    this.relationships = { ...(definition.initialRelationships ?? ({} as Rel)) };
    this.enteredAtMs = Object.fromEntries(regionNames.map((region) => [region, nowMs])) as Record<
      keyof R,
      number
    >;
    this.lastNowMs = nowMs;
  }

  public snapshot(): StateSnapshot<R, C, Rel> {
    return {
      regions: { ...this.regions },
      context: { ...this.context },
      relationships: { ...this.relationships },
      derived: this.computeDerived(),
      enteredAtMs: { ...this.enteredAtMs }
    };
  }

  public subscribe(listener: StateTransitionListener<R, C, Rel>): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public update(
    contextPatch: Partial<C>,
    relationshipPatch: Partial<Rel>,
    nowMs: number
  ): readonly StateTransition<R, C, Rel>[] {
    this.assertMonotonic(nowMs);
    let pendingContextChanges = this.applyPatch(this.context, contextPatch);
    let pendingRelationshipChanges = this.applyPatch(this.relationships, relationshipPatch);
    const transitions: StateTransition<R, C, Rel>[] = [];

    for (const region of Object.keys(this.regions) as (keyof R & string)[]) {
      const from = this.currentRegionState(region);
      const candidates = (this.definition.transitions ?? [])
        .map((transition, index) => ({ transition, index }))
        .filter(({ transition }) => transition.region === region && transition.to !== from)
        .filter(({ transition }) => this.matchesFrom(transition.from, from))
        .sort((a, b) => {
          const priorityDelta = (b.transition.priority ?? 0) - (a.transition.priority ?? 0);
          return priorityDelta !== 0 ? priorityDelta : a.index - b.index;
        });

      let selected: StateTransitionDefinition<R, C, Rel> | null = null;
      for (const { transition } of candidates) {
        const guardPassed = transition.when({
          snapshot: this.snapshot(),
          region,
          from,
          to: transition.to,
          nowMs,
          timeInStateMs: nowMs - this.enteredAtMs[region]
        });
        if (!guardPassed) {
          this.candidateSinceMs.delete(transition);
          continue;
        }

        const lastFiredAt = this.lastFiredAtMs.get(transition);
        if (
          transition.cooldownMs !== undefined &&
          lastFiredAt !== undefined &&
          nowMs - lastFiredAt < transition.cooldownMs
        ) {
          continue;
        }

        const dwellMs = transition.dwellMs ?? 0;
        if (dwellMs > 0) {
          const since = this.candidateSinceMs.get(transition);
          if (since === undefined) {
            this.candidateSinceMs.set(transition, nowMs);
            continue;
          }
          if (nowMs - since < dwellMs) {
            continue;
          }
        }

        selected = transition;
        break;
      }

      if (selected) {
        this.candidateSinceMs.delete(selected);
        this.lastFiredAtMs.set(selected, nowMs);
        transitions.push(
          this.applyTransition(
            region,
            selected.to,
            nowMs,
            selected.event ?? null,
            pendingContextChanges,
            pendingRelationshipChanges
          )
        );
        pendingContextChanges = {};
        pendingRelationshipChanges = {};
      }
    }

    this.lastNowMs = nowMs;
    this.notify(transitions);
    return transitions;
  }

  public setRegion<K extends keyof R & string>(
    region: K,
    to: R[K],
    nowMs: number,
    event: string | null = null
  ): StateTransition<R, C, Rel> | null {
    this.assertMonotonic(nowMs);
    if (!(region in this.regions)) {
      throw new Error(`FiniteStateMachine cannot set unknown region "${region}"`);
    }
    this.lastNowMs = nowMs;
    if (this.regions[region] === to) {
      return null;
    }
    for (const transition of this.definition.transitions ?? []) {
      if (transition.region === region) {
        this.candidateSinceMs.delete(transition);
      }
    }
    const transition = this.applyTransition(region, to, nowMs, event, {}, {});
    this.notify([transition]);
    return transition;
  }

  public reset(
    nowMs: number,
    contextPatch: Partial<C> = {},
    relationshipPatch: Partial<Rel> = {}
  ): void {
    this.regions = { ...this.definition.initialRegions };
    this.context = { ...this.definition.initialContext, ...contextPatch };
    this.relationships = {
      ...(this.definition.initialRelationships ?? ({} as Rel)),
      ...relationshipPatch
    };
    this.enteredAtMs = Object.fromEntries(
      Object.keys(this.regions).map((region) => [region, nowMs])
    ) as Record<keyof R, number>;
    this.candidateSinceMs.clear();
    this.lastFiredAtMs.clear();
    this.lastNowMs = nowMs;
  }

  private currentRegionState(region: keyof R & string): string {
    const state = this.regions[region];
    if (state === undefined) {
      throw new Error(`FiniteStateMachine region "${region}" has no current state`);
    }
    return state;
  }

  private computeDerived(): Record<string, StateValue> {
    const input: DerivedStateInput<R, C, Rel> = {
      regions: { ...this.regions },
      context: { ...this.context },
      relationships: { ...this.relationships }
    };
    return Object.fromEntries(
      Object.entries(this.definition.derived ?? {}).map(([name, derive]) => [name, derive(input)])
    );
  }

  private matchesFrom(from: string | readonly string[] | undefined, current: string): boolean {
    if (from === undefined) {
      return true;
    }
    return typeof from === 'string' ? from === current : from.includes(current);
  }

  private applyPatch<T extends Record<string, StateValue>>(
    target: T,
    patch: Partial<T>
  ): Partial<T> {
    const changes: Partial<T> = {};
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || Object.is(target[key], value)) {
        continue;
      }
      target[key as keyof T] = value as T[keyof T];
      changes[key as keyof T] = value as T[keyof T];
    }
    return changes;
  }

  private applyTransition(
    region: keyof R & string,
    to: string,
    nowMs: number,
    event: string | null,
    contextChanges: Partial<C>,
    relationshipChanges: Partial<Rel>
  ): StateTransition<R, C, Rel> {
    const previous = this.snapshot();
    const from = this.currentRegionState(region);
    this.regions[region] = to as R[keyof R & string];
    this.enteredAtMs[region] = nowMs;
    return {
      region,
      from,
      to,
      event,
      nowMs,
      previous,
      next: this.snapshot(),
      contextChanges,
      relationshipChanges
    };
  }

  private notify(transitions: readonly StateTransition<R, C, Rel>[]): void {
    for (const transition of transitions) {
      for (const listener of this.listeners) {
        listener(transition);
      }
    }
  }

  private assertMonotonic(nowMs: number): void {
    if (!Number.isFinite(nowMs) || nowMs < this.lastNowMs) {
      throw new Error(
        `FiniteStateMachine time must be finite and monotonic, got ${nowMs} after ${this.lastNowMs}`
      );
    }
  }
}
