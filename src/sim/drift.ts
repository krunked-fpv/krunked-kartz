// ============================================================================
// HOP + 3-TIER DRIFT CHARGE & STEERING KINEMATICS
// Follows locked coordinate convention:
//   Steer Right (+1) DECREASES yaw; Steer Left (-1) INCREASES yaw.
// ============================================================================

import {
  BOOST_CONFIG,
  DRIFT_CONFIG,
  HANDLING_CONFIG,
  SIM_DT,
  SPEED_CLASSES,
  STAR_TURN_MULTIPLIERS,
  type CharacterDef,
  type DriftTier,
  type EraId,
  type InputFrame,
  type KartState,
  type SimEvent,
  type SpeedClassId,
} from '../contracts/index.js';

const DEG_TO_RAD = Math.PI / 180;
const BASE_TURN_RAD_PER_SEC = 0.98;
// Radius in metres, so a boost changes the yaw rate without widening the line.
export const DRIFT_RADIUS = 74;
export const INNER_CURVATURE_GAIN = 1.2;
export const COUNTER_CURVATURE_GAIN = 0.94;
const MIN_DRIFT_SPEED = 8;
const DRIFT_STALL_CANCEL_SEC = 0.4;
const LANDING_GRACE_SEC = 0.25;
const TIER_DURATIONS = [0.45, 0.60, 0.65] as const;

export interface DriftStepResult {
  yawDelta: number;
  releasedBoostTier: DriftTier;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function computeHandlingTurnMultiplier(
  handlingStars: number,
  era: EraId
): number {
  const idx = clamp(Math.round(handlingStars) - 1, 0, STAR_TURN_MULTIPLIERS.length - 1);
  const starMult = STAR_TURN_MULTIPLIERS[idx];
  const ultraBonus =
    era === 'ultra64'
      ? HANDLING_CONFIG.ultraTurnStarBonus * (Math.round(handlingStars) - 1)
      : 0;
  // Scale steeringMultiplier2022 cleanly so 1★..5★ feel crisp without spinning wildly
  return (starMult + ultraBonus) * (HANDLING_CONFIG.steeringMultiplier2022 * 0.78);
}

export function stepHopAndDrift(
  kart: KartState,
  input: InputFrame,
  character: CharacterDef,
  era: EraId,
  speedClass: SpeedClassId,
  events: SimEvent[]
): DriftStepResult {
  const steer = clamp(input.steer, -1, 1);
  const hopPressed = input.hopDrift && !kart.prevHopInput;
  const canControl =
    kart.alive &&
    !kart.battleEliminated &&
    kart.spinoutTimer <= 0 &&
    kart.respawnTimer <= 0 &&
    kart.cannonTimer <= 0 &&
    kart.startRevStallTicks <= 0;

  let releasedBoostTier: DriftTier = 0;

  // Arm once per press. Count down only after touchdown and consume on lock,
  // so a crash or a ramp trick can't silently restart a held drift.
  if (!input.hopDrift || !canControl || (!kart.grounded && !kart.hopActive)) {
    kart.hopTimer = 0;
  }

  // 1. Trigger Hop on rising edge of hopDrift while grounded
  if (canControl && hopPressed && kart.grounded) {
    const eraHopMult = DRIFT_CONFIG.hopEraMult[era];
    kart.vy = DRIFT_CONFIG.hopBaseSpeed * eraHopMult;
    kart.grounded = false;
    kart.hopActive = true;
    kart.hopTimer = LANDING_GRACE_SEC;
    kart.squashY = 1.22;
    events.push({ type: 'hop', kartId: kart.id });
  }

  // 2. Steering can arrive before takeoff, during the hop or just after landing.
  if (
    kart.hopTimer > 0 &&
    kart.driftState === 'none' &&
    kart.forwardSpeed >= MIN_DRIFT_SPEED &&
    Math.abs(steer) > 0.14
  ) {
    kart.hopTimer = 0;
    kart.driftState = steer > 0 ? 'right' : 'left';
    kart.driftChargeSec = 0;
    kart.driftTier = 0;
    kart.driftStallTimer = 0;
  }

  if (kart.grounded && kart.hopTimer > 0) {
    kart.hopTimer = kart.hopTimer > SIM_DT + 1e-9 ? kart.hopTimer - SIM_DT : 0;
  }

  // 3. Maintain or release active drift
  if (kart.driftState !== 'none') {
    if (kart.forwardSpeed < MIN_DRIFT_SPEED * 0.65) {
      kart.driftStallTimer = Math.min(1.0, kart.driftStallTimer + SIM_DT);
    } else {
      kart.driftStallTimer = Math.max(0, kart.driftStallTimer - SIM_DT * 2.0);
    }

    const sustainedStall = kart.driftStallTimer >= DRIFT_STALL_CANCEL_SEC;
    const mustCancel = !canControl || sustainedStall;
    const playerReleased = !input.hopDrift;

    if (mustCancel || playerReleased) {
      if (playerReleased && !mustCancel && kart.driftTier > 0) {
        const tier = kart.driftTier as 1 | 2 | 3;
        const life = BOOST_CONFIG.tierLifeSec[tier];
        const force = SPEED_CLASSES[speedClass].boostForce[tier - 1];
        if (tier >= kart.boostTier) {
          kart.boostTier = tier;
          kart.boostForce = force;
          kart.boostTimer = Math.max(kart.boostTimer, life);
        } else if (life > kart.boostTimer) {
          kart.boostTier = tier;
          kart.boostForce = force;
          kart.boostTimer = life;
        }
        releasedBoostTier = tier;
        events.push({ type: 'driftRelease', kartId: kart.id, tier });
      }
      kart.driftState = 'none';
      kart.driftChargeSec = 0;
      kart.driftTier = 0;
      kart.driftStallTimer = 0;
    } else {
      // Charge from lock, including the hop. Keep the existing HUD scale
      // (one third per tier), carrying fractional ticks across thresholds.
      const driftSign = kart.driftState === 'right' ? 1 : -1;
      const innerFactor = steer * driftSign;
      const stageSize = DRIFT_CONFIG.chargeGoalSec / 3;
      if (kart.driftTier !== 3) {
        const duration = TIER_DURATIONS[kart.driftTier];
        const rate = 1 + (innerFactor > 0 ? 0.35 : 0.15) * innerFactor;
        kart.driftChargeSec += SIM_DT * rate * stageSize / duration;
        const goal = (kart.driftTier + 1) * stageSize;
        if (kart.driftChargeSec + 1e-9 >= goal) {
          const tier = (kart.driftTier + 1) as 1 | 2 | 3;
          const excessSec = Math.max(0, kart.driftChargeSec - goal) * duration / stageSize;
          kart.driftChargeSec = tier === 3 ? goal : goal + excessSec * stageSize / TIER_DURATIONS[tier];
          kart.driftTier = tier;
          events.push({ type: 'driftTierUp', kartId: kart.id, tier });
        }
      }

      // Smoothly ease driftAngleOffset toward DRIFT_CONFIG.steeringOffsetTargetsDeg
      const targets = DRIFT_CONFIG.steeringOffsetTargetsDeg;
      let targetDeg: number;
      if (innerFactor < -0.25) {
        targetDeg = targets[0]; // 5 deg (wide counter-steer)
      } else if (innerFactor < 0.35) {
        targetDeg = targets[1]; // 20 deg (neutral drift)
      } else if (kart.driftTier >= 2) {
        targetDeg = targets[3]; // 30 deg (deep inner charge)
      } else {
        targetDeg = targets[2]; // 25 deg (inner steer)
      }

      // Drifting right rotates nose inward (-yaw); drifting left rotates nose inward (+yaw)
      const targetOffsetRad = -driftSign * targetDeg * DEG_TO_RAD;
      const blendIn = Math.min(1, DRIFT_CONFIG.speedIn * 10.0 * SIM_DT);
      kart.driftAngleOffset += (targetOffsetRad - kart.driftAngleOffset) * blendIn;
    }
  } else {
    kart.driftStallTimer = 0;
    // Smoothly return drift angle offset toward 0
    const blendOut = Math.min(1, DRIFT_CONFIG.speedOut * 6.0 * SIM_DT);
    kart.driftAngleOffset += (0 - kart.driftAngleOffset) * blendOut;
    if (Math.abs(kart.driftAngleOffset) < 1e-4) {
      kart.driftAngleOffset = 0;
    }
  }

  // 4. Compute Yaw Steering Delta
  let yawDelta = 0;

  if (canControl) {
    const turnMult = computeHandlingTurnMultiplier(character.stats.handling, era);
    const absSpeed = Math.abs(kart.forwardSpeed);
    const speedAuthority = clamp(absSpeed / 9.0, 0.22, 1.0);

    if (kart.driftState !== 'none') {
      const driftSign = kart.driftState === 'right' ? 1 : -1;
      const innerFactor = clamp(steer * driftSign, -1, 1);
      // Preserve handling differences without multiplying Ultra's full road
      // steering bonus into a sustained drift. Tail-out is already rendered
      // by driftAngleOffset, so the physical heading stays tangent to the arc.
      const handling = clamp(1 + (turnMult - 1.52) * 0.16, 0.96, 1.12);
      const curvature = 1 + (innerFactor >= 0 ? INNER_CURVATURE_GAIN : COUNTER_CURVATURE_GAIN) * innerFactor;
      yawDelta = -driftSign * Math.max(0, kart.forwardSpeed) / DRIFT_RADIUS *
        handling * curvature * SIM_DT;
    } else {
      const reverseSign = kart.forwardSpeed < -0.5 ? -1 : 1;
      yawDelta = -steer * reverseSign * BASE_TURN_RAD_PER_SEC * turnMult * speedAuthority * SIM_DT;
    }

    // Visual render cues
    const targetVisualSteer =
      kart.driftState !== 'none'
        ? clamp((kart.driftState === 'right' ? 0.65 : -0.65) + steer * 0.45, -1, 1)
        : steer;
    kart.visualSteer += (targetVisualSteer - kart.visualSteer) * Math.min(1, 12 * SIM_DT);

    const targetVisualLean =
      kart.driftState !== 'none'
        ? (kart.driftState === 'right' ? 1 : -1) * (0.65 + 0.35 * clamp(steer * (kart.driftState === 'right' ? 1 : -1), -1, 1))
        : steer * 0.45 * speedAuthority;
    kart.visualLean += (targetVisualLean - kart.visualLean) * Math.min(1, 10 * SIM_DT);
  } else {
    kart.visualSteer *= 0.85;
    kart.visualLean *= 0.85;
  }

  kart.prevHopInput = input.hopDrift;

  return {
    yawDelta,
    releasedBoostTier,
  };
}
