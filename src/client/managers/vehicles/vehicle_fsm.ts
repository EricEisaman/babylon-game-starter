// ============================================================================
// VEHICLE FSM
// Orthogonal regions for every spawned vehicle: proximity (far/near with
// enter/exit hysteresis), control (unpossessed/possessed), and drive input
// (idle/driving). Continuous values (distance, speed, axis inputs) live in
// context; guards turn them into discrete transitions. The manager feeds
// context once per frame and runs side effects (physics pause, helm pin,
// audio, prompts) from the returned control transitions, so possession can
// only change through these guards: no scattered boolean flags to desync.
// ============================================================================

import { VEHICLES_CONFIG } from '../../config/vehicles';
import { FiniteStateMachine } from '../../state/finite_state_machine';

export interface VehicleRegions {
  proximity: 'far' | 'near';
  control: 'unpossessed' | 'possessed';
  drive: 'idle' | 'driving';
}

export interface VehicleContext {
  distanceMeters: number;
  speed: number;
  throttleInput: number;
  steerInput: number;
  /** Edge-triggered INTERACT press, consumed by one frame update. */
  interactPressed: boolean;
  /** Another vehicle already holds possession (single-operator rule). */
  anotherPossessed: boolean;
  operatorAvailable: boolean;
}

export interface VehicleRelationships {
  vehicleName: string | null;
  operatorId: string | null;
}

export type VehicleFsm = FiniteStateMachine<VehicleRegions, VehicleContext, VehicleRelationships>;

/** Why the drive command is unavailable, for HUD/prompt display (section 9). */
export type VehicleBlockedReason = 'tooFar' | 'boatMoving' | 'alreadyPossessed';

function blockedReason(
  regions: Readonly<VehicleRegions>,
  context: Readonly<VehicleContext>
): VehicleBlockedReason | null {
  if (regions.control === 'possessed') {
    return 'alreadyPossessed';
  }
  if (regions.proximity === 'far') {
    return 'tooFar';
  }
  const maxSpeed = VEHICLES_CONFIG.boat.possession.boardingMaxSpeed;
  if (maxSpeed !== null && context.speed > maxSpeed) {
    return 'boatMoving';
  }
  return null;
}

function canCommand(regions: Readonly<VehicleRegions>, context: Readonly<VehicleContext>): boolean {
  return (
    blockedReason(regions, context) === null &&
    context.operatorAvailable &&
    !context.anotherPossessed
  );
}

export function createVehicleFsm(name: string, nowMs: number): VehicleFsm {
  return new FiniteStateMachine<VehicleRegions, VehicleContext, VehicleRelationships>(
    {
      initialRegions: { proximity: 'far', control: 'unpossessed', drive: 'idle' },
      initialContext: {
        distanceMeters: Number.POSITIVE_INFINITY,
        speed: 0,
        throttleInput: 0,
        steerInput: 0,
        interactPressed: false,
        anotherPossessed: false,
        operatorAvailable: false
      },
      initialRelationships: { vehicleName: name, operatorId: null },
      derived: {
        near: ({ regions }) => regions.proximity === 'near',
        possessed: ({ regions }) => regions.control === 'possessed',
        driving: ({ regions }) => regions.drive === 'driving',
        canCommand: ({ regions, context }) => canCommand(regions, context),
        blockedReason: ({ regions, context }) => blockedReason(regions, context)
      },
      transitions: [
        {
          region: 'proximity',
          from: 'far',
          to: 'near',
          event: 'enterProximity',
          when: ({ snapshot }) =>
            snapshot.context.distanceMeters <=
            VEHICLES_CONFIG.boat.possession.enterRadiusMeters
        },
        {
          region: 'proximity',
          from: 'near',
          to: 'far',
          event: 'exitProximity',
          // Proximity cannot drop while possessed; the operator is at the helm.
          when: ({ snapshot }) =>
            snapshot.regions.control === 'unpossessed' &&
            snapshot.context.distanceMeters > VEHICLES_CONFIG.boat.possession.exitRadiusMeters
        },
        {
          region: 'control',
          from: 'unpossessed',
          to: 'possessed',
          event: 'possess',
          when: ({ snapshot }) =>
            snapshot.context.interactPressed && snapshot.derived.canCommand === true
        },
        {
          region: 'control',
          from: 'possessed',
          to: 'unpossessed',
          event: 'exit',
          when: ({ snapshot }) => snapshot.context.interactPressed
        },
        {
          region: 'drive',
          from: 'idle',
          to: 'driving',
          event: 'driveInput',
          when: ({ snapshot }) =>
            snapshot.regions.control === 'possessed' &&
            (snapshot.context.throttleInput !== 0 || snapshot.context.steerInput !== 0)
        },
        {
          region: 'drive',
          from: 'driving',
          to: 'idle',
          event: 'driveInputReleased',
          when: ({ snapshot }) =>
            snapshot.regions.control === 'unpossessed' ||
            (snapshot.context.throttleInput === 0 && snapshot.context.steerInput === 0)
        }
      ]
    },
    nowMs
  );
}
