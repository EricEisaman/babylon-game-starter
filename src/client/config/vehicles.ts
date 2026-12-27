// ============================================================================
// VEHICLES CONFIGURATION
// Boat first vehicle type per docs/project/PLAN.md sections 6, 9, 10, and 18.
// Exact A8 values for A9 vehicle rows; source constants from LakeBoatDrive
// and SigmaWater flotation at the locked sigma-water commit. Values PLAN
// defers to later phases stay null here instead of being invented.
// ============================================================================

import type { BoatModelId, BowAxis } from '../types/vehicles';

export type { BowAxis };

export interface VehicleNumericParameter {
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly label: string;
  readonly urlKey: string;
}

export interface BoatModelDefinition {
  readonly id: BoatModelId;
  readonly label: string;
  readonly defaultYOffset: number;
  readonly lengthMeters: number;
  readonly bowAxis: BowAxis;
  // Null selects the procedural model. A user GLB swap sets a CORS-serving
  // raw.githubusercontent.com or jsDelivr GitHub CDN URL per section 18;
  // github.com blob page URLs are unsupported.
  readonly modelUrl: string | null;
}

export const VEHICLES_CONFIG = {
  boat: {
    type: 'boat',
    model: {
      // Type-level default only; per-instance boatModel and its bm URL key live in assets.ts.
      defaultModelId: 'lakeLaunch' satisfies BoatModelId,
      models: {
        lakeLaunch: {
          id: 'lakeLaunch',
          label: 'Cedar Runabout',
          defaultYOffset: 0.05,
          lengthMeters: 4.1,
          bowAxis: '+z',
          modelUrl: null
        },
        lakeKayak: {
          id: 'lakeKayak',
          label: 'Kayak and Paddler',
          defaultYOffset: 0.28,
          lengthMeters: 2.76,
          bowAxis: '+z',
          modelUrl: null
        }
      } satisfies Record<BoatModelId, BoatModelDefinition>
    },
    spawn: {
      defaultHeadingDegrees: 0,
      proceduralScale: {
        value: 1,
        min: 0.01,
        max: 2.0,
        step: 0.01,
        label: 'Boat Scale',
        urlKey: 'bs'
      } satisfies VehicleNumericParameter
    },
    drive: {
      shared: {
        maxDeltaTimeSeconds: 0.08,
        steeringDampingRate: 9,
        // Falls toe basin to far shore; the river gauntlet is between.
        routeStartZ: -29,
        routeEndZ: 246,
        routeSeed: 100,
        route: {
          stationSpacing: 1,
          laneSpacing: 1,
          wideLaneSpacing: 2.5,
          laneOffsetLimit: 9,
          edgeInset: 0.25,
          maxLaneChange: 1.6,
          bankInsetMax: 4.5,
          kayakBankInsetMax: 1.85,
          bankInsetFactor: 0.35,
          obstacleWidthPadding: 0.35,
          obstacleLengthPadding: 0.8,
          sampleRowSpacing: 1.16,
          targetLookAhead: 10,
          turnaroundDistance: 6,
          turnaroundLookBack: 12
        },
        headingYawMaxRate: 0.55,
        headingYawErrorFactor: 0.3,
        obstacle: {
          minZ: -29,
          clearanceBelowLevel: 0.15,
          widthScale: 1.05,
          widthPadding: 0.45,
          lengthScale: 1.05,
          lengthPadding: 1.04
        }
      },
      lakeLaunch: {
        reverseSupported: false,
        bounds: {
          sampleRowSpacing: 1.16,
          bankInset: 4.5,
          obstacleLengthPadding: 0.8,
          obstacleHalfWidthPadding: 0.35
        },
        idleThrottleLever: 0.52,
        throttleLeverRange: 0.48,
        assistThrottleReduction: 0.39,
        throttleDampingRate: 2.55,
        brakeDampingRate: 4.2,
        idleSpeed: 0.11,
        speedCoefficient: 11.03,
        speedExponent: 0.96,
        accelerationResponse: 1.33,
        turnSpeedLossCoefficient: 0.39,
        maxAcceleration: 3.6,
        maxDeceleration: 4.6,
        collisionSpeedDecayRate: 3.4,
        turnDampingRate: 3.8,
        helmBase: 0.37,
        helmSpeedGain: 0.58,
        helmSpeedRampMax: 2.5,
        helmSpeedFalloff: 0.023,
        assistClearanceStart: 4.4,
        assistClearanceEnd: -2.7,
        assistInwardGain: 1.4,
        assistTurnLimit: 1.01,
        inwardFlipThreshold: 2.68,
        lookAheadBase: 4.6,
        lookAheadSpeedFactor: 1.7,
        courseSlipFactor: 0.024,
        courseSlipMax: 0.19
      },
      lakeKayak: {
        reverseSupported: false,
        bounds: {
          sampleRowSpacing: 0.8,
          bankInset: 1.85,
          obstacleLengthPadding: 0.8,
          obstacleHalfWidthPadding: 0.35
        },
        targetSpeed: 6.1,
        idleSpeed: 0.12,
        accelerationDampingRate: 1.85,
        stoppingDampingRate: 3.4,
        lookAheadBase: 2.6,
        lookAheadSpeedFactor: 1.15,
        assistClearanceBase: 1.7,
        assistClearanceRange: 3.2,
        rudderBase: 1.2,
        rudderSpeedFactor: 0.055,
        assistInwardGain: 1.75,
        assistTurnLimit: 1.86,
        turnDampingRate: 6.4,
        collisionSpeedDecayRate: 2.7
      }
    },
    boost: {
      // Shift while possessed: scales the drive model's target speed and the
      // motor gain. Sigma-water Shift only boosted camera speed; boat boost
      // is a starter addition requested during D2 verification.
      speedMultiplier: 1.5,
      motorVolumeMultiplier: 1.6
    },
    buoyancy: {
      fallbackLengthAtScale1: 4.1,
      fallbackWidthAtScale1: 1.52,
      minLength: 1.4,
      minWidth: 0.9,
      sampleLengthFactor: 0.45,
      sampleWidthFactor: 0.5,
      heaveSpring: 9.0,
      heaveDamping: 4.2,
      pitchFactor: 0.72,
      pitchLimit: 0.28,
      rollFactor: 0.68,
      rollLimit: 0.28,
      rotationSlerpRate: 4.0
    },
    wake: {
      boatWakeStrength: {
        value: 0.24,
        min: 0,
        max: 1.0,
        step: 0.01,
        label: 'Boat Wake Strength',
        urlKey: 'bws'
      } satisfies VehicleNumericParameter,
      boatWakeRadius: {
        value: 2.4,
        min: 0.4,
        max: 6.0,
        step: 0.1,
        label: 'Boat Wake Radius',
        urlKey: 'bwr'
      } satisfies VehicleNumericParameter,
      sternOffsetMode: 'normalizedBounds',
      fieldModel: 'lakeWake',
      // D3: fixed-step LakeWake pressure sources fed by the possessed hull
      // (WaterManager.updateBoatWake); no frame emission rate is invented.
      // boatWakeStrength/Radius remain ripple-flux parameters, as in
      // sigma-water, and do not scale the LakeWake field.
      emissionRate: null
    },
    camera: {
      cameraDistance: {
        value: 12,
        min: 2,
        max: 300,
        step: 1,
        label: 'Distance',
        urlKey: 'cd'
      } satisfies VehicleNumericParameter,
      cameraHeight: {
        value: -3,
        min: -30,
        max: 600,
        step: 1,
        label: 'Height',
        urlKey: 'ch'
      } satisfies VehicleNumericParameter,
      cameraAngle: {
        value: 225,
        min: 0,
        max: 360,
        step: 5,
        label: 'Angle',
        urlKey: 'ca'
      } satisfies VehicleNumericParameter,
      // Decided with the camera transfer mechanism in E3.
      smoothing: null,
      topDownBehavior: null
    },
    possession: {
      // User-directed: boarding ability engages at 5 m (was planned 6 m).
      enterRadiusMeters: 5,
      exitRadiusMeters: 7.5,
      // Boarding and exit speed limits and cooldown are decided in E2 and E4.
      boardingMaxSpeed: null,
      exitMaxSpeed: null,
      // Prompt label derives from INPUT_KEYS.INTERACT via inputPromptLabel
      // (B4); possession state supplies the action text in E2.
      promptText: null,
      reEntryCooldownSeconds: null
    },
    autonomous: {
      enabled: true,
      initialMode: 'stopped',
      initialStopMinutes: 2,
      driveMinutes: 3,
      stopMinutes: 3,
      resumeMode: 'restartStoppedPeriod',
      holdDepartureWhenPlayerNear: true,
      // Autonomous target speed and route come from the F-phase audits.
      targetSpeed: null,
      routeMode: 'loop',
      waypoints: [],
      waypointArrivalRadiusMeters: null,
      steering: {
        slowForSharpTurns: true,
        sharpTurnSpeedFactor: null
      }
    },
    audio: {
      // Catalog references land in G1 and gains in G2; nothing is invented here.
      engine: { sound: null, gain: null },
      paddle: { sound: null, gain: null },
      waterMovement: { sound: null, gain: null },
      wake: { sound: null, gain: null },
      bump: { sound: null, gain: null },
      start: { sound: null, gain: null },
      stop: { sound: null, gain: null },
      enter: { sound: null, gain: null },
      exit: { sound: null, gain: null }
    }
  }
} as const;

export type VehiclesConfig = typeof VEHICLES_CONFIG;
export type BoatVehicleConfig = typeof VEHICLES_CONFIG.boat;
