// ============================================================================
// CORE 60 HZ KART DRIVETRAIN, SURFACES, START-REV, SLIPSTREAM, RAMPS & CANNONS
// Pure deterministic simulation — zero DOM, zero Three.js, seeded PRNG only.
// ============================================================================

import {
  BOOST_CONFIG,
  DRIFT_CONFIG,
  GEARBOX_CURVE,
  GRAVITY,
  GroundType,
  HANDLING_CONFIG,
  SIM_DT,
  SLIPSTREAM_CONFIG,
  SPEED_CLASSES,
  SPRITESHEET_CONFIG,
  START_REV_CONFIG,
  TRICK_CONFIG,
  type ArenaDef,
  type CharacterDef,
  type DriftTier,
  type EraId,
  type GroundTypeId,
  type InputFrame,
  type KartState,
  type SimEvent,
  type SimState,
  type SpeedClassId,
  type TrackDef,
} from '../contracts/index.js';
import {
  forwardFromYaw,
  projectPointToSpline,
  rightFromYaw,
  sampleSplineAtS,
  splinePointWorldPos,
  wrapAngle,
  type CompiledTrack,
  type SplineProjection,
} from '../contracts/splineMath.js';
import {
  resolveTrackBoundaryCollision,
  sampleAndResolveArenaCollision,
} from './collision.js';
import { stepHopAndDrift } from './drift.js';

export interface TrackPadFeature {
  kind: 'boostPad' | 'ramp' | 'hazard';
  x: number;
  y: number;
  z: number;
  s: number;
  radius: number;
  tier: 1 | 2 | 3;
}

// Semi-implicit integration lands on tick 16 in every era (keep era-specific lift).
const HOP_FLIGHT_SEC = 16.5 * SIM_DT;
const RAMP_GRAVITY = GRAVITY * 2.4; // generous ~1.0s big-air jump ramp hangtime
const RESPAWN_DURATION_SEC = 0.95; // fast <= 1.2s pitfall/water/lava tow-back

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function sanitizeFinite(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

export function extractTrackPadFeatures(
  track: TrackDef,
  compiled: CompiledTrack
): TrackPadFeature[] {
  const result: TrackPadFeature[] = [];
  for (let i = 0; i < track.features.length; i++) {
    const f = track.features[i];
    if (f.kind === 'boostPad' || f.kind === 'ramp' || f.kind === 'hazard') {
      const pos = splinePointWorldPos(compiled, f.s, f.lateralNorm);
      result.push({
        kind: f.kind,
        x: pos.x,
        y: pos.y,
        z: pos.z,
        s: f.s,
        radius: f.radius ?? (f.kind === 'hazard' ? 2.6 : 4.2),
        tier: f.tier ?? (f.kind === 'boostPad' ? (BOOST_CONFIG.padDefaultTier as 1 | 2 | 3) : 1),
      });
    }
  }
  return result;
}

export function getGearForSpeedToMove(speedToMove: number): number {
  const s = Math.max(0, speedToMove);
  for (let i = 0; i < GEARBOX_CURVE.length; i++) {
    if (s <= GEARBOX_CURVE[i].speedToMoveMax) {
      return i;
    }
  }
  return GEARBOX_CURVE.length - 1;
}

export function computeKartBaseMaxSpeedToMove(
  speedClass: 0 | 1 | 2 | 3,
  topSpeedStars: number
): number {
  const spec = SPEED_CLASSES[speedClass];
  const starFrac = clamp((topSpeedStars - 1) / 4, 0, 1);
  const topGearFloat = spec.baseTopGear + (spec.maxTopGear - spec.baseTopGear) * starFrac;
  const lo = Math.floor(topGearFloat);
  const hi = Math.min(GEARBOX_CURVE.length - 1, Math.ceil(topGearFloat));
  const frac = topGearFloat - lo;
  const gearMax =
    GEARBOX_CURVE[lo].speedToMoveMax +
    (GEARBOX_CURVE[hi].speedToMoveMax - GEARBOX_CURVE[lo].speedToMoveMax) * frac;

  // Give 25cc (where baseTopGear === maxTopGear) a subtle star spread too
  const flatBonus = spec.baseTopGear === spec.maxTopGear ? (starFrac - 0.5) * 20 : 0;
  return gearMax + flatBonus;
}

/**
 * Steps a single kart during the 3-2-1-GO countdown (Start-Rev Boost charge + engine shake).
 */
export function stepCountdownKart(kart: KartState, input: InputFrame): void {
  kart.prevX = kart.x;
  kart.prevY = kart.y;
  kart.prevZ = kart.z;
  kart.prevYaw = kart.yaw;
  kart.prevHopInput = input.hopDrift;
  kart.prevUseItemInput = input.useItem || input.useItemHeld;

  const throttling = input.throttle > 0.2;
  if (throttling) {
    // Holding gas for ~1.5-2.0s lands cleanly inside sweet spot; holding full 3.0s over-revs!
    kart.startRevCharge = Math.min(1.75, kart.startRevCharge + 0.56 * SIM_DT);
    kart.gear = Math.min(7, Math.floor(kart.startRevCharge * 6.5));
    kart.speedToMove = kart.startRevCharge * 340;
    const shakeNorm = clamp(kart.startRevCharge / START_REV_CONFIG.overRevThreshold, 0, 1);
    kart.shakeOffset =
      START_REV_CONFIG.shakeMin +
      shakeNorm * (START_REV_CONFIG.shakeMax - START_REV_CONFIG.shakeMin);
  } else {
    kart.startRevCharge = Math.max(0, kart.startRevCharge - 0.85 * SIM_DT);
    kart.gear = Math.min(7, Math.floor(kart.startRevCharge * 6.5));
    kart.speedToMove = kart.startRevCharge * 340;
    kart.shakeOffset = kart.startRevCharge > 0.05 ? START_REV_CONFIG.shakeMin : 0;
  }

  kart.visualSteer += (clamp(input.steer, -1, 1) * 0.5 - kart.visualSteer) * 0.2;
  kart.squashY += (1 - kart.squashY) * 0.25;
}

/**
 * Resolves Start-Rev launch burst or Over-Rev stall for all karts at GO!
 */
export function resolveCountdownLaunch(state: SimState): void {
  const spec = SPEED_CLASSES[state.speedClass];

  for (let i = 0; i < state.karts.length; i++) {
    const kart = state.karts[i];
    const charge = kart.startRevCharge;
    const gear = kart.gear;

    kart.startRevCharge = 0;
    kart.shakeOffset = 0;

    if (charge > START_REV_CONFIG.overRevThreshold) {
      // Over-revved: engine stalls for 42 ticks
      kart.startRevStallTicks = START_REV_CONFIG.stallTicks;
      kart.speedToMove = 0;
      kart.gear = 0;
      kart.shakeOffset = START_REV_CONFIG.shakeMax;
    } else if (
      gear >= START_REV_CONFIG.sweetSpotMinGear &&
      charge <= START_REV_CONFIG.sweetSpotMaxCharge
    ) {
      // Sweet spot start boost!
      const tier: 1 | 2 = charge >= 0.9 ? 2 : 1;
      const life = tier === 2 ? 1.45 : 1.05;
      kart.boostTimer = Math.max(kart.boostTimer, life);
      kart.boostTier = Math.max(kart.boostTier, tier) as DriftTier;
      kart.boostForce = Math.max(kart.boostForce, spec.boostForce[tier - 1]);
      kart.speedToMove = GEARBOX_CURVE[3].speedToMoveMax;
      kart.gear = 3;
      state.events.push({
        type: 'boostTrigger',
        kartId: kart.id,
        tier,
        source: 'start',
      });
    } else if (charge > START_REV_CONFIG.sweetSpotMaxCharge) {
      // Slightly hot: mini Tier 1 burst
      kart.boostTimer = Math.max(kart.boostTimer, 0.7);
      kart.boostTier = Math.max(kart.boostTier, 1) as DriftTier;
      kart.boostForce = Math.max(kart.boostForce, spec.boostForce[0]);
      kart.speedToMove = GEARBOX_CURVE[2].speedToMoveMax;
      kart.gear = 2;
      state.events.push({
        type: 'boostTrigger',
        kartId: kart.id,
        tier: 1,
        source: 'start',
      });
    } else {
      kart.speedToMove = 0;
      kart.gear = 0;
    }
  }
}

export interface KartPhysicsContext {
  state: SimState;
  character: CharacterDef;
  era: EraId;
  compiledTrack: CompiledTrack | null;
  trackPads: readonly TrackPadFeature[];
  arena: ArenaDef | null;
  aiSpeedFactor: number;
}

/**
 * Retail non-stacking boost application helper:
 * - Never adds/extends durations beyond the incoming boost's life.
 * - Higher or equal tier upgrades tier/force and sets boostTimer = max(current, life).
 * - Lower tier never downgrades an active longer higher-tier boost, only refreshing
 *   if its duration exceeds the remaining timer.
 */
export function applyKartBoost(
  kart: KartState,
  speedClass: SpeedClassId,
  tier: 1 | 2 | 3,
  durationSec = BOOST_CONFIG.tierLifeSec[tier],
  forceOverride?: number
): boolean {
  const spec = SPEED_CLASSES[speedClass];
  const force = forceOverride ?? spec.boostForce[tier - 1];
  const prevTimer = kart.boostTimer;
  const prevTier = kart.boostTier;

  if (tier >= kart.boostTier) {
    kart.boostTier = tier;
    kart.boostForce = force;
    kart.boostTimer = Math.max(kart.boostTimer, durationSec);
  } else if (durationSec > kart.boostTimer) {
    kart.boostTier = tier;
    kart.boostForce = force;
    kart.boostTimer = durationSec;
  } else {
    return false;
  }

  return prevTimer < durationSec - 0.35 || tier > prevTier;
}

function triggerBoostPad(
  kart: KartState,
  state: SimState,
  tier: 1 | 2 | 3,
  durationSec = BOOST_CONFIG.tierLifeSec[tier]
): void {
  const shouldEmit = applyKartBoost(kart, state.speedClass, tier, durationSec);
  if (shouldEmit) {
    state.events.push({
      type: 'boostTrigger',
      kartId: kart.id,
      tier,
      source: 'pad',
    });
  }
}

function triggerPitfallRespawn(kart: KartState, state: SimState): void {
  if (kart.godMode) {
    // God mode immediately pops back onto safe road without losing speed
    kart.x = kart.safeX;
    kart.y = kart.safeY + 0.5;
    kart.z = kart.safeZ;
    kart.yaw = kart.safeYaw;
    kart.vy = 2;
    return;
  }
  if (kart.respawnTimer > 0) return;
  kart.respawnTimer = RESPAWN_DURATION_SEC;
  kart.driftState = 'none';
  kart.driftChargeSec = 0;
  kart.driftTier = 0;
  kart.driftStallTimer = 0;
  kart.trickWindowTimer = 0;
  kart.trickAnimTimer = 0;
  kart.trickLandingBoostPending = false;
  kart.boostTimer = 0;
  kart.boostTier = 0;
  kart.ringChain = 0;
  kart.speedToMove = 0;
  kart.forwardSpeed = 0;
  kart.vx *= 0.25;
  kart.vz *= 0.25;
  state.events.push({ type: 'pitfallRespawn', kartId: kart.id });
}

interface SurfacePhysicsProfile {
  speedCapMult: number;
  grip: number;
  isOffroad: boolean;
  isHazard: boolean;
  isBoost: boolean;
  isRecharge: boolean;
  isConveyor: boolean;
}

function getSurfaceProfile(groundType: GroundTypeId): SurfacePhysicsProfile {
  switch (groundType) {
    case GroundType.Road:
      return { speedCapMult: 1.0, grip: 1.0, isOffroad: false, isHazard: false, isBoost: false, isRecharge: false, isConveyor: false };
    case GroundType.Grass:
      return { speedCapMult: 0.52, grip: 0.85, isOffroad: true, isHazard: false, isBoost: false, isRecharge: false, isConveyor: false };
    case GroundType.Sand:
      return { speedCapMult: 0.48, grip: 0.80, isOffroad: true, isHazard: false, isBoost: false, isRecharge: false, isConveyor: false };
    case GroundType.Snow:
      return { speedCapMult: 0.56, grip: 0.65, isOffroad: true, isHazard: false, isBoost: false, isRecharge: false, isConveyor: false };
    case GroundType.Ice:
      return { speedCapMult: 0.96, grip: 0.22, isOffroad: false, isHazard: false, isBoost: false, isRecharge: false, isConveyor: false };
    case GroundType.ShallowWater:
      return { speedCapMult: 0.78, grip: 0.75, isOffroad: true, isHazard: false, isBoost: false, isRecharge: false, isConveyor: false };
    case GroundType.BoostZone:
      return { speedCapMult: 1.05, grip: 1.0, isOffroad: false, isHazard: false, isBoost: true, isRecharge: false, isConveyor: false };
    case GroundType.RechargeZone:
      return { speedCapMult: 1.06, grip: 1.0, isOffroad: false, isHazard: false, isBoost: false, isRecharge: true, isConveyor: false };
    case GroundType.Conveyor:
      return { speedCapMult: 1.0, grip: 0.85, isOffroad: false, isHazard: false, isBoost: false, isRecharge: false, isConveyor: true };
    case GroundType.Stuck:
      return { speedCapMult: 0.38, grip: 1.0, isOffroad: true, isHazard: false, isBoost: false, isRecharge: false, isConveyor: false };
    case GroundType.Water:
    case GroundType.Lava:
    case GroundType.Pitfall:
      return { speedCapMult: 0.5, grip: 0.8, isOffroad: true, isHazard: true, isBoost: false, isRecharge: false, isConveyor: false };
    case GroundType.Nothing:
    default:
      return { speedCapMult: 1.0, grip: 1.0, isOffroad: false, isHazard: false, isBoost: false, isRecharge: false, isConveyor: false };
  }
}

function openRampTrickWindow(kart: KartState): void {
  kart.trickWindowTimer = TRICK_CONFIG.windowSec;
  kart.trickLandingBoostPending = false;
}

function tryTriggerRampTrick(
  kart: KartState,
  state: SimState,
  hopRisingEdge: boolean,
  canControl: boolean
): void {
  if (
    !canControl ||
    kart.grounded ||
    kart.hopActive ||
    kart.trickWindowTimer <= 0 ||
    kart.trickLandingBoostPending ||
    !hopRisingEdge
  ) {
    return;
  }

  kart.trickWindowTimer = 0;
  kart.trickAnimTimer = TRICK_CONFIG.animSec;
  kart.trickLandingBoostPending = true;
  kart.trickCount++;
  kart.vy = Math.max(kart.vy, 3.2) + TRICK_CONFIG.airPopVyBonus;
  kart.squashY = 1.3;
  state.events.push({
    type: 'kart_trick',
    kartId: kart.id,
    x: kart.x,
    y: kart.y,
    z: kart.z,
  });
}

export function stepKartPhysics(
  kart: KartState,
  input: InputFrame,
  ctx: KartPhysicsContext
): SplineProjection | null {
  const { state, character, era, compiledTrack, trackPads, arena, aiSpeedFactor } = ctx;

  // Snapshot rising edge of Jump/Drift BEFORE stepHopAndDrift mutates prevHopInput!
  const hopRisingEdge = input.hopDrift && !kart.prevHopInput;

  // Snapshot previous frame transform for renderer interpolation
  kart.prevX = kart.x;
  kart.prevY = kart.y;
  kart.prevZ = kart.z;
  kart.prevYaw = kart.yaw;

  // Smooth squash recovery
  kart.squashY += (1.0 - kart.squashY) * Math.min(1, 10 * SIM_DT);

  // Decrement recovery / status timers
  if (kart.boostTimer > 0) {
    kart.boostTimer = Math.max(0, kart.boostTimer - SIM_DT);
    if (kart.boostTimer === 0) {
      kart.boostTier = 0;
      kart.boostForce = 0;
    }
  }
  if (kart.goldenTimer > 0) {
    kart.goldenTimer = Math.max(0, kart.goldenTimer - SIM_DT);
  }
  if (kart.spinoutTimer > 0) {
    kart.spinoutTimer = Math.max(0, kart.spinoutTimer - SIM_DT);
  }
  if (kart.squishTimer > 0) {
    kart.squishTimer = Math.max(0, kart.squishTimer - SIM_DT);
    if (kart.squishTimer > 0) {
      kart.squashY = Math.min(kart.squashY, 0.48);
    }
  }
  if (kart.invulnTimer > 0) {
    kart.invulnTimer = Math.max(0, kart.invulnTimer - SIM_DT);
  }
  if (kart.hitFlashTimer > 0) {
    kart.hitFlashTimer = Math.max(0, kart.hitFlashTimer - SIM_DT);
  }
  if (kart.wallDebounceTimer > 0) {
    kart.wallDebounceTimer = Math.max(0, kart.wallDebounceTimer - SIM_DT);
  }
  if (kart.trickWindowTimer > 0) {
    kart.trickWindowTimer = Math.max(0, kart.trickWindowTimer - SIM_DT);
  }
  if (kart.trickAnimTimer > 0) {
    kart.trickAnimTimer = Math.max(0, kart.trickAnimTimer - SIM_DT);
  }
  if (kart.startRevStallTicks > 0) {
    kart.startRevStallTicks--;
    kart.shakeOffset = kart.startRevStallTicks > 0 ? 0.065 : 0;
  } else {
    kart.shakeOffset = 0;
  }

  // Eliminated karts simply settle to rest
  if (!kart.alive || kart.battleEliminated) {
    kart.vx *= 0.85;
    kart.vz *= 0.85;
    kart.forwardSpeed *= 0.85;
    kart.speedToMove *= 0.85;
    kart.prevHopInput = input.hopDrift;
    return compiledTrack
      ? projectPointToSpline(compiledTrack, kart.x, kart.z, kart.splineT, kart.y)
      : null;
  }

  // 1. Active Pitfall/Water/Lava Tow-Back Respawn (<= 1.2s total!)
  if (kart.respawnTimer > 0) {
    kart.respawnTimer = Math.max(0, kart.respawnTimer - SIM_DT);
    const t = 1 - kart.respawnTimer / RESPAWN_DURATION_SEC;
    if (t < 0.35) {
      kart.y -= 5.0 * SIM_DT;
    } else {
      const liftT = (t - 0.35) / 0.65;
      const lerpAlpha = Math.min(1, 0.22 + liftT * 0.4);
      kart.x += (kart.safeX - kart.x) * lerpAlpha;
      kart.z += (kart.safeZ - kart.z) * lerpAlpha;
      const arcY = Math.sin(liftT * Math.PI) * 3.0;
      kart.y += (kart.safeY + arcY - kart.y) * lerpAlpha;
      kart.yaw = wrapAngle(kart.yaw + wrapAngle(kart.safeYaw - kart.yaw) * 0.25);
    }

    if (kart.respawnTimer <= 0) {
      kart.x = kart.safeX;
      kart.y = kart.safeY;
      kart.z = kart.safeZ;
      kart.yaw = kart.safeYaw;
      kart.vx = 0;
      kart.vy = 0;
      kart.vz = 0;
      kart.grounded = true;
      kart.hopActive = false;
      kart.speedToMove = 84; // smooth rolling restart
      kart.gear = getGearForSpeedToMove(kart.speedToMove);
      kart.invulnTimer = 1.6;
    }
    kart.prevHopInput = input.hopDrift;
    return compiledTrack
      ? projectPointToSpline(compiledTrack, kart.x, kart.z, kart.splineT, kart.y)
      : null;
  }

  // 2. Active Cannon Flight (guided fast spline arc to cannonTargetS)
  if (kart.cannonTimer > 0 && compiledTrack) {
    kart.cannonTimer = Math.max(0, kart.cannonTimer - SIM_DT);
    const deltaS = ((kart.cannonTargetS - kart.splineT) % 1 + 1) % 1;
    const stepS = Math.min(deltaS, (96 * SIM_DT) / compiledTrack.totalLength);
    const nextS = (kart.splineT + stepS) % 1;
    const sm = sampleSplineAtS(compiledTrack, nextS);

    const remainingDist = deltaS * compiledTrack.totalLength;
    const arcHeight = Math.min(12, Math.max(0, remainingDist * 0.12));

    kart.x = sm.x;
    kart.z = sm.z;
    kart.y = sm.y + (kart.cannonTimer > 0 ? Math.max(1.2, arcHeight) : 0);
    kart.yaw = sm.yaw;
    kart.splineT = nextS;
    kart.grounded = false;
    kart.forwardSpeed = 96;
    kart.speedToMove = 460;
    kart.vx = sm.tx * 96;
    kart.vz = sm.tz * 96;
    kart.vy = 0;

    if (kart.cannonTimer <= 0 || deltaS < 0.008) {
      const land = sampleSplineAtS(compiledTrack, kart.cannonTargetS);
      kart.cannonTimer = 0;
      kart.x = land.x;
      kart.y = land.y;
      kart.z = land.z;
      kart.yaw = land.yaw;
      kart.splineT = land.s;
      kart.grounded = true;
      kart.hopActive = false;
      triggerBoostPad(kart, state, 2, 1.0);
    }

    kart.prevHopInput = input.hopDrift;
    return projectPointToSpline(compiledTrack, kart.x, kart.z, kart.splineT, kart.y);
  }

  // 3. Hop & 3-Tier Drift Kinematics
  const driftRes = stepHopAndDrift(
    kart,
    input,
    character,
    era,
    state.speedClass,
    state.events
  );
  const battle = state.mode === 'battle';
  let yawDelta = driftRes.yawDelta;
  if (battle) {
    // Preserve steering direction (including reverse) and character handling.
    // Tighten drift arcs separately, since drift already scales with speed.
    const speed = Math.abs(kart.forwardSpeed);
    const lowSpeed = clamp(1 - speed / 36, 0, 1);
    yawDelta *= kart.driftState !== 'none' ? 2.7 : 1.45 + 0.55 * lowSpeed;
  }
  kart.yaw = wrapAngle(kart.yaw + yawDelta);

  // 4. Current surface lookup BEFORE acceleration
  let proj: SplineProjection | null = compiledTrack
    ? projectPointToSpline(compiledTrack, kart.x, kart.z, kart.splineT, kart.y)
    : null;

  let surfaceType: GroundTypeId = GroundType.Road;
  let conveyorPushX = 0;
  let conveyorPushZ = 0;

  if (proj) {
    const sm = proj.sample;
    const onRoad = Math.abs(proj.lateral) <= sm.halfWidth;
    if (onRoad) {
      surfaceType = sm.surface;
      if (sm.isColorSwitch) {
        // Alternating Chroma color-switch lane strip driven by state.colorSwitchPhase
        const activeLane = state.colorSwitchPhase === 0 ? proj.lateral < 0 : proj.lateral >= 0;
        surfaceType = activeLane ? GroundType.BoostZone : GroundType.Sand;
      }
      if (sm.isBoostPad) {
        surfaceType = GroundType.BoostZone;
      }
    } else {
      surfaceType = sm.offroadSurface;
    }

    if (surfaceType === GroundType.Conveyor) {
      const hLen = Math.hypot(sm.rx, sm.rz) || 1;
      const dir = sm.conveyorDir === 0 ? 1 : Math.sign(sm.conveyorDir);
      conveyorPushX = (sm.rx / hLen) * dir * 13.5;
      conveyorPushZ = (sm.rz / hLen) * dir * 13.5;
    }
  } else if (arena) {
    surfaceType = GroundType.Road;
  }

  const prevGroundType = kart.groundType;
  if (kart.grounded) {
    kart.groundType = surfaceType;
  }

  const surfaceProfile = getSurfaceProfile(kart.grounded ? surfaceType : GroundType.Road);
  const boostImmune = kart.boostTimer > 0 || kart.goldenTimer > 0 || kart.godMode;

  // Handle instant surface triggers while grounded
  if (kart.grounded) {
    if (surfaceProfile.isHazard && (!proj || Math.abs(proj.lateral) > proj.sample.halfWidth + 1.2)) {
      triggerPitfallRespawn(kart, state);
      return proj;
    }
    if (surfaceProfile.isBoost && prevGroundType !== GroundType.BoostZone) {
      const padTier = proj?.sample.boostTier ?? (BOOST_CONFIG.padDefaultTier as 1 | 2 | 3);
      triggerBoostPad(kart, state, padTier, BOOST_CONFIG.tierLifeSec[padTier]);
    }
    if (surfaceProfile.isRecharge) {
      kart.gloveEnergy = Math.min(100, kart.gloveEnergy + 45 * SIM_DT);
    }
    if (proj && proj.sample.isCannon && Math.abs(proj.lateral) <= proj.sample.halfWidth) {
      const deltaS = ((proj.sample.cannonTargetS - proj.s) % 1 + 1) % 1;
      const travelDist = Math.max(40, deltaS * compiledTrack!.totalLength);
      kart.cannonTargetS = proj.sample.cannonTargetS;
      kart.cannonTimer = clamp(travelDist / 96, 0.75, 2.2);
      kart.grounded = false;
      kart.driftState = 'none';
      kart.driftChargeSec = 0;
      kart.driftTier = 0;
      kart.driftStallTimer = 0;
      kart.trickWindowTimer = 0;
      kart.trickAnimTimer = 0;
      kart.trickLandingBoostPending = false;
      state.events.push({ type: 'cannonLaunch', kartId: kart.id });
      return proj;
    }
    if (proj && proj.sample.isJumpRamp && Math.abs(proj.lateral) <= proj.sample.halfWidth && kart.forwardSpeed > 15 && kart.vy <= 1) {
      kart.vy = proj.sample.rampImpulse;
      kart.grounded = false;
      kart.hopActive = false; // use ramp gravity for big air!
      kart.squashY = 1.26;
      openRampTrickWindow(kart);
    }

    // TrackFeature pads/ramps/hazards
    for (let i = 0; i < trackPads.length; i++) {
      const pad = trackPads[i];
      const dx = kart.x - pad.x;
      const dz = kart.z - pad.z;
      if (dx * dx + dz * dz <= pad.radius * pad.radius) {
        if (pad.kind === 'boostPad') {
          const prevDx = kart.prevX - pad.x;
          const prevDz = kart.prevZ - pad.z;
          const wasInsidePad = prevDx * prevDx + prevDz * prevDz <= pad.radius * pad.radius;
          if (!wasInsidePad) {
            triggerBoostPad(kart, state, pad.tier, BOOST_CONFIG.tierLifeSec[pad.tier]);
          }
        } else if (pad.kind === 'ramp' && kart.forwardSpeed > 14 && kart.vy <= 1) {
          kart.vy = 11.8;
          kart.grounded = false;
          kart.hopActive = false;
          kart.squashY = 1.25;
          openRampTrickWindow(kart);
        } else if (pad.kind === 'hazard' && !boostImmune && kart.invulnTimer <= 0) {
          const spinSec = kart.isHuman ? BOOST_CONFIG.spinoutHumanSec : BOOST_CONFIG.spinoutCpuSec;
          kart.spinoutTimer = Math.max(kart.spinoutTimer, spinSec);
          kart.invulnTimer = Math.max(kart.invulnTimer, spinSec + 1.2);
          kart.ringChain = 0;
          kart.speedToMove *= 0.45;
          kart.gear = 0;
          state.events.push({
            type: 'itemHit',
            victimId: kart.id,
            attackerId: -1,
            kind: 'gelato',
            x: kart.x,
            y: kart.y,
            z: kart.z,
          });
        }
      }
    }
  }

  // 5. 8-Gear Drivetrain Acceleration & Speed Computation
  const spec = SPEED_CLASSES[state.speedClass];
  const baseMaxSpeedToMove = computeKartBaseMaxSpeedToMove(
    state.speedClass,
    character.stats.topSpeed
  );

  let capMult = aiSpeedFactor;
  if (surfaceProfile.isOffroad && !boostImmune) {
    // Retail DirtMapManager scales off-road punishment sharply with speed class (25cc gentle -> 150cc punishing)
    const offroadClassScale =
      state.speedClass === 0 ? 1.12 : state.speedClass === 1 ? 1.02 : state.speedClass === 2 ? 0.94 : 0.84;
    capMult *= Math.min(0.85, surfaceProfile.speedCapMult * offroadClassScale);
    // Heavy off-road cancels active drift when not boosting (matches retail DirtMapManager)
    if (
      kart.driftState !== 'none' &&
      (surfaceType === GroundType.Grass ||
        surfaceType === GroundType.Sand ||
        surfaceType === GroundType.Snow ||
        surfaceType === GroundType.Stuck)
    ) {
      kart.driftState = 'none';
      kart.driftChargeSec = 0;
      kart.driftTier = 0;
    }
  } else if (!surfaceProfile.isOffroad) {
    capMult *= surfaceProfile.speedCapMult;
  }
  if (kart.squishTimer > 0 && !kart.godMode) {
    capMult *= 0.56;
  }
  if (kart.hasRelic) {
    capMult *= 0.94;
  }
  // Subtle ring top-speed reward (+0.3% per ring, capped at +4.5%)
  capMult *= 1 + Math.min(15, kart.rings) * 0.003;

  const effectiveMaxSpeedToMove = baseMaxSpeedToMove * capMult;
  kart.gear = getGearForSpeedToMove(kart.speedToMove);
  const gearSpec = GEARBOX_CURVE[kart.gear];

  const canDrive = kart.spinoutTimer <= 0 && kart.startRevStallTicks <= 0;
  // Clear 5-star acceleration spread (1★ = 0.78x .. 5★ = 1.30x)
  const accelStarMult = 0.78 + (character.stats.accel - 1) * 0.13;
  let baseInc = era === 'ultra64' ? gearSpec.ultraSpeedIncBy : gearSpec.speedIncBy;
  // Recover quickly after a dogfight turn, even in the long upper gears.
  if (battle) baseInc = Math.max(135, baseInc * 1.65);
  const boostAccelMult =
    kart.boostTimer > 0 || kart.goldenTimer > 0
      ? HANDLING_CONFIG.boostAccelMultiplier
      : 1.0;

  const throttle = clamp(input.throttle, 0, 1);
  const brake = clamp(input.brake, 0, 1);

  const battleBrake = battle && brake > 0.05;
  if (canDrive) {
    if (battleBrake) {
      // Brake wins over gas and pad auto-throttle. Hold through zero to reverse.
      kart.speedToMove = kart.speedToMove > 0
        ? Math.max(0, kart.speedToMove - 760 * brake * SIM_DT)
        : Math.max(-120, kart.speedToMove - 320 * brake * SIM_DT);
    } else if (throttle > 0.05 || kart.boostTimer > 0 || kart.goldenTimer > 0) {
      const effectiveThrottle = kart.boostTimer > 0 || kart.goldenTimer > 0 ? Math.max(throttle, 0.85) : throttle;
      if (kart.speedToMove < effectiveMaxSpeedToMove) {
        kart.speedToMove = Math.min(
          effectiveMaxSpeedToMove,
          kart.speedToMove + baseInc * accelStarMult * boostAccelMult * effectiveThrottle * SIM_DT
        );
      } else {
        // Crisp off-road drag slowdown scaled by speed class (bypassed when boosting/Super Golden!)
        const offroadBleedBonus =
          state.speedClass === 0 ? 110 : state.speedClass === 1 ? 165 : state.speedClass === 2 ? 220 : 285;
        const bleedRate = surfaceProfile.isOffroad && !boostImmune
          ? gearSpec.speedSlowdown * 12.0 + offroadBleedBonus
          : gearSpec.speedSlowdown * 3.0 + 30;
        kart.speedToMove = Math.max(
          effectiveMaxSpeedToMove,
          kart.speedToMove - bleedRate * SIM_DT
        );
      }
    } else if (brake > 0.05) {
      if (kart.speedToMove > 0) {
        kart.speedToMove = Math.max(
          0,
          kart.speedToMove - gearSpec.speedDecBy * 2.8 * brake * SIM_DT
        );
      } else {
        kart.speedToMove = Math.max(-96, kart.speedToMove - 92 * brake * SIM_DT);
      }
    } else {
      // Natural engine coasting deceleration
      const dec = (gearSpec.speedDecBy * 0.85 + gearSpec.speedSlowdown) * SIM_DT;
      if (kart.speedToMove > 0) {
        kart.speedToMove = Math.max(0, kart.speedToMove - dec);
      } else if (kart.speedToMove < 0) {
        kart.speedToMove = Math.min(0, kart.speedToMove + dec * 1.4);
      }
    }
  } else {
    // Spinning out or stalled: bleed speed smoothly
    kart.speedToMove *= Math.max(0, 1 - 3.6 * SIM_DT);
    if (kart.spinoutTimer > 0) {
      kart.visualSteer = Math.sin(kart.spinoutTimer * 18);
    }
  }

  // Recompute gear after speed update
  kart.gear = getGearForSpeedToMove(kart.speedToMove);

  // Convert drivetrain speedToMove into world meters/second + boost bonus
  let boostSpeedBonus = 0;
  if (kart.boostTimer > 0) {
    const taper = kart.boostTimer < 0.25 ? kart.boostTimer / 0.25 : 1.0;
    boostSpeedBonus = Math.max(boostSpeedBonus, kart.boostForce * 0.72 * taper);
  }
  if (kart.goldenTimer > 0) {
    boostSpeedBonus = Math.max(boostSpeedBonus, spec.boostForce[2] * 0.85);
  }

  let targetForwardSpeed = kart.speedToMove * spec.speedMultiplier + (battleBrake ? 0 : boostSpeedBonus);
  if (battle) {
    // Keep all eight gears. Limit the final drive to 65–70% of race pace, with
    // a tighter ceiling on short courts so fast karts still have room to react.
    const raceSpeed = baseMaxSpeedToMove * spec.speedMultiplier;
    const pace = 1 + (state.speedClass - 2) * 0.04 + (character.stats.topSpeed - 3) * 0.012;
    const courtSpeed = arena ? (2 * arena.halfSize / 6.5) * pace : Infinity;
    targetForwardSpeed *= Math.min(state.speedClass === 0 ? 0.70 : 0.65, courtSpeed / raceSpeed);
  }

  // 6. Horizontal Velocity Integration (with surface grip, Ice slip & powerslide)
  const fwd = forwardFromYaw(kart.yaw);
  const right = rightFromYaw(kart.yaw);

  const desiredVx = fwd.x * targetForwardSpeed + conveyorPushX;
  const desiredVz = fwd.z * targetForwardSpeed + conveyorPushZ;

  // Lateral grip controls how quickly sideways momentum aligns with heading
  // Ice drops grip to 0.22 for authentic slippery sliding; normal road is crisp!
  const gripFactor = kart.grounded ? surfaceProfile.grip : 0.18;
  const slipDrag =
    HANDLING_CONFIG.slipSpeedMultiplier * (gearSpec.slipSpeed / 24);
  const baseAlignRate = kart.grounded ? 11.5 * gripFactor * (1 - slipDrag * 0.45) : 1.6;
  // A drift hop keeps traction. Ordinary jumps and ramp tricks retain air control.
  const carving = kart.driftState !== 'none' && (kart.grounded || kart.hopActive);
  const alignRate = carving ? 22 * (kart.hopActive ? 1 : gripFactor)
    : battle && kart.grounded ? 18 : baseAlignRate;
  const alignAlpha = clamp(alignRate * SIM_DT, 0.03, 0.92);

  if (kart.spinoutTimer > 0) {
    kart.vx *= 1 - 2.6 * SIM_DT;
    kart.vz *= 1 - 2.6 * SIM_DT;
  } else {
    kart.vx += (desiredVx - kart.vx) * alignAlpha;
    kart.vz += (desiredVz - kart.vz) * alignAlpha;

    // Ordinary steering retains its small outward slip.
    if (!carving && kart.grounded && Math.abs(input.steer) > 0.2 && kart.forwardSpeed > 15) {
      const latPush =
        -input.steer *
        HANDLING_CONFIG.turningSidewaysForce *
        0.4 *
        (1 - gripFactor * 0.5);
      kart.vx += right.x * latPush * SIM_DT;
      kart.vz += right.z * latPush * SIM_DT;
    }
  }

  // Integrate XZ position
  kart.x += kart.vx * SIM_DT;
  kart.z += kart.vz * SIM_DT;

  // Track forward speed along true heading
  kart.forwardSpeed = kart.vx * fwd.x + kart.vz * fwd.z;
  kart.wheelSpinDist += Math.abs(kart.forwardSpeed) * SIM_DT;
  kart.tireFlickerFrame = (Math.floor(
    kart.wheelSpinDist / SPRITESHEET_CONFIG.flickerDistance
  ) & 1) as 0 | 1;

  // 7. Boundary / Wall / Arena Obstacle Resolution
  let groundY = 0;
  if (compiledTrack) {
    proj = projectPointToSpline(compiledTrack, kart.x, kart.z, kart.splineT, kart.y);
    proj = resolveTrackBoundaryCollision(kart, compiledTrack, proj, state.events);
    kart.splineT = proj.s;
    groundY = proj.elevationY;
  } else if (arena) {
    const arenaSample = sampleAndResolveArenaCollision(kart, arena, state.events);
    groundY = arenaSample.groundY;
    if (arenaSample.onBoost && kart.grounded) {
      triggerBoostPad(kart, state, 2, 1.0);
    }
    if (arenaSample.onRamp && kart.grounded && kart.forwardSpeed > 12 && kart.vy <= 1) {
      kart.vy = 11.0;
      kart.grounded = false;
      kart.hopActive = false;
      kart.squashY = 1.24;
      openRampTrickWindow(kart);
    }
  }

  // 7b. Ramp Trick-Boost input check while airborne off a ramp (!grounded && !hopActive)
  tryTriggerRampTrick(kart, state, hopRisingEdge, canDrive);

  // 8. Vertical Motion, Gravity & Ground Snapping
  const gravity = kart.hopActive
    ? -2 * DRIFT_CONFIG.hopBaseSpeed * DRIFT_CONFIG.hopEraMult[era] / HOP_FLIGHT_SEC
    : RAMP_GRAVITY;
  if (!kart.grounded) {
    kart.vy += gravity * SIM_DT;
    kart.y += kart.vy * SIM_DT;
    if (kart.y <= groundY) {
      kart.y = groundY;
      if (kart.vy < -4.0) {
        kart.squashY = 0.84;
      }
      kart.vy = 0;
      kart.grounded = true;
      kart.hopActive = false;
      kart.trickWindowTimer = 0;
      if (kart.trickLandingBoostPending) {
        kart.trickLandingBoostPending = false;
        const landingTier = TRICK_CONFIG.landingBoostTier as 1 | 2 | 3;
        applyKartBoost(
          kart,
          state.speedClass,
          landingTier,
          TRICK_CONFIG.landingBoostLifeSec,
          spec.boostForce[0] * 1.15
        );
        state.events.push({
          type: 'boostTrigger',
          kartId: kart.id,
          tier: landingTier,
          source: 'trick',
        });
      }
    }
  } else {
    // Follow road crests & dips cleanly without unintended air loss on smooth hills
    const dropDelta = kart.y - groundY;
    if (dropDelta > 1.35) {
      // Drove off an elevated drop-off/ramp crest
      kart.grounded = false;
      kart.hopActive = false;
      if (kart.forwardSpeed > 15) {
        openRampTrickWindow(kart);
        tryTriggerRampTrick(kart, state, hopRisingEdge, canDrive);
      }
    } else {
      kart.y = groundY;
      kart.vy = 0;
    }
  }

  // Pitch & Roll orientation from track geometry + drift lean
  if (proj) {
    const targetPitch = Math.asin(clamp(proj.sample.ty, -0.65, 0.65));
    const targetRoll = proj.sample.bank + kart.visualLean * 0.12;
    kart.pitch += (targetPitch - kart.pitch) * Math.min(1, 10 * SIM_DT);
    kart.roll += (targetRoll - kart.roll) * Math.min(1, 10 * SIM_DT);

    // Record safe respawn point whenever solidly on any non-hazard primary road surface
    const sm = proj.sample;
    const safeSurface =
      sm.surface !== GroundType.Water &&
      sm.surface !== GroundType.Lava &&
      sm.surface !== GroundType.Pitfall &&
      sm.surface !== GroundType.Nothing;
    if (
      kart.grounded &&
      safeSurface &&
      Math.abs(proj.lateral) <= sm.halfWidth * 0.88 &&
      !kart.wrongWay
    ) {
      const clampedSafeLat = clamp(proj.lateral, -sm.halfWidth * 0.55, sm.halfWidth * 0.55);
      const hLen = Math.hypot(sm.rx, sm.rz) || 1;
      kart.safeX = sm.x + (sm.rx / hLen) * clampedSafeLat;
      kart.safeY = sm.y + sm.ry * clampedSafeLat;
      kart.safeZ = sm.z + (sm.rz / hLen) * clampedSafeLat;
      kart.safeYaw = sm.yaw;
    }
  } else {
    kart.pitch *= 0.88;
    kart.roll += (kart.visualLean * 0.12 - kart.roll) * Math.min(1, 10 * SIM_DT);
    if (kart.grounded) {
      kart.safeX = kart.x;
      kart.safeY = kart.y;
      kart.safeZ = kart.z;
      kart.safeYaw = kart.yaw;
    }
  }

  // Hard NaN/Infinity safety clamp
  kart.x = sanitizeFinite(kart.x, kart.safeX);
  kart.y = sanitizeFinite(kart.y, kart.safeY);
  kart.z = sanitizeFinite(kart.z, kart.safeZ);
  kart.vx = sanitizeFinite(kart.vx, 0);
  kart.vy = sanitizeFinite(kart.vy, 0);
  kart.vz = sanitizeFinite(kart.vz, 0);
  kart.yaw = wrapAngle(sanitizeFinite(kart.yaw, kart.safeYaw));
  kart.speedToMove = sanitizeFinite(kart.speedToMove, 0);
  kart.forwardSpeed = sanitizeFinite(kart.forwardSpeed, 0);

  return proj;
}

/**
 * Updates slipstream drafting timers across all active karts (SLIPSTREAM_CONFIG):
 * - 1.0/s behind rival (2.5m..26m ahead, <= 3.8m lateral)
 * - 1.0s grace period before decaying at 0.5/s
 * - Windcone visuals at 0.5s; > 3.0s grants 3.5s Slipstream Boost!
 */
export function stepSlipstreams(state: SimState, era: EraId = 'super16'): void {
  const karts = state.karts;

  for (let i = 0; i < karts.length; i++) {
    const kart = karts[i];
    if (
      !kart.alive ||
      kart.battleEliminated ||
      kart.finished ||
      kart.respawnTimer > 0 ||
      kart.cannonTimer > 0 ||
      kart.spinoutTimer > 0
    ) {
      kart.slipstreamTimer = 0;
      kart.slipstreamGraceTimer = 0;
      kart.slipstreamActive = false;
      continue;
    }

    let inSlipstream = false;
    if (kart.forwardSpeed >= 20 && kart.boostTimer <= 0 && kart.goldenTimer <= 0) {
      const fwd = forwardFromYaw(kart.yaw);
      const right = rightFromYaw(kart.yaw);

      for (let j = 0; j < karts.length; j++) {
        if (i === j) continue;
        const other = karts[j];
        if (!other.alive || other.battleEliminated || other.respawnTimer > 0 || other.forwardSpeed < 16) {
          continue;
        }
        if (Math.abs(other.y - kart.y) > 4.0) continue;

        // Roughly same heading
        const headingDot = Math.cos(wrapAngle(other.yaw - kart.yaw));
        if (headingDot < 0.72) continue;

        const dx = other.x - kart.x;
        const dz = other.z - kart.z;
        const along = dx * fwd.x + dz * fwd.z;
        if (
          along < SLIPSTREAM_CONFIG.minDistMeters ||
          along > SLIPSTREAM_CONFIG.maxDistMeters
        ) {
          continue;
        }
        const lat = Math.abs(dx * right.x + dz * right.z);
        if (lat <= SLIPSTREAM_CONFIG.maxLateralMeters) {
          inSlipstream = true;
          break;
        }
      }
    }

    if (inSlipstream) {
      kart.slipstreamTimer += SLIPSTREAM_CONFIG.buildRatePerSec * SIM_DT;
      kart.slipstreamGraceTimer = SLIPSTREAM_CONFIG.graceSec;
      kart.slipstreamActive = kart.slipstreamTimer >= SLIPSTREAM_CONFIG.windconeVisualSec;

      if (kart.slipstreamTimer >= SLIPSTREAM_CONFIG.triggerSec) {
        const slipTier = (
          era === 'ultra64' ? SLIPSTREAM_CONFIG.ultraBoostTier : SLIPSTREAM_CONFIG.nonUltraBoostTier
        ) as 1 | 2 | 3;
        applyKartBoost(kart, state.speedClass, slipTier, SLIPSTREAM_CONFIG.boostLifeSec);
        kart.slipstreamTimer = 0;
        kart.slipstreamGraceTimer = 0;
        kart.slipstreamActive = false;
        state.events.push({ type: 'slipstreamTrigger', kartId: kart.id });
      }
    } else {
      if (kart.slipstreamGraceTimer > 0) {
        kart.slipstreamGraceTimer = Math.max(0, kart.slipstreamGraceTimer - SIM_DT);
      } else if (kart.slipstreamTimer > 0) {
        kart.slipstreamTimer = Math.max(
          0,
          kart.slipstreamTimer - SLIPSTREAM_CONFIG.decayRatePerSec * SIM_DT
        );
      }
      kart.slipstreamActive = kart.slipstreamTimer >= SLIPSTREAM_CONFIG.windconeVisualSec;
    }
  }
}
