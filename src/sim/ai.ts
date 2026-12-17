// ============================================================================
// ELASTIC RUBBERBANDING CPU AI (Spline Racing + Corner Drifting + Battle Arena)
// Uses AI_RUBBERBAND_CONFIG skill tiers and locked yaw steer sign convention:
//   Target to RIGHT -> err = wrapAngle(desiredYaw - kart.yaw) < 0 -> steer > 0
// ============================================================================

import {
  AI_RUBBERBAND_CONFIG,
  SPEED_CLASSES,
  createEmptyInput,
  type ArenaDef,
  type EraId,
  type InputFrame,
  type KartState,
  type SimState,
} from '../contracts/index.js';
import {
  sampleSplineAtS,
  wrapAngle,
  yawFromDir,
  type CompiledTrack,
} from '../contracts/splineMath.js';
import { nextRange, type RngHolder } from './prng.js';
import { GLOVE_ENERGY_COST, GLOVE_RANGE } from './battle.js';
import type { TrackPadFeature } from './physics.js';

export interface AiKartMemory {
  preferredLatNorm: number;
  laneShiftTimerTicks: number;
  itemHoldTicks: number;
  countdownRevStartTick: number;
  roamAngle: number;
  stuckTicks: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function createAiMemories(count: number, rng: RngHolder): AiKartMemory[] {
  const list: AiKartMemory[] = [];
  for (let i = 0; i < count; i++) {
    list.push({
      preferredLatNorm: nextRange(rng, -0.5, 0.5),
      laneShiftTimerTicks: 90 + Math.floor(nextRange(rng, 0, 120)),
      itemHoldTicks: 0,
      // Top tiers rev near 105..125 ticks remaining for clean start boosts; lower tiers vary
      countdownRevStartTick: i <= 2 ? Math.floor(nextRange(rng, 95, 118)) : Math.floor(nextRange(rng, 35, 95)),
      roamAngle: nextRange(rng, 0, Math.PI * 2),
      stuckTicks: 0,
    });
  }
  return list;
}

/**
 * Computes authentic retail CPU speed & live-rank elastic rubberbanding from
 * CPUKartFollowSpline.SetKartCharacteristics + ElasticTetheringSuper/Ultra.
 *
 * Key retail mechanics matched:
 * - Speed-class engine scaling: 25cc/50cc forgiving, 100cc competitive, 150cc ruthless.
 * - Live race-position elastic lookup (rank 1..8) from elastic25cc/50cc/100cc/150cc & ultraElastic.
 * - Human-in-1st catchup surge (1.7x Super / [4.0, 3.6, 3.5, 3.1]x Ultra).
 * - Directly-ahead ease (0.2x) so passing duels remain tense and fair.
 * - Super Golden respect: zero elastic catchup while leading human is Super Golden.
 */
export function computeAiSpeedFactor(
  state: SimState,
  kart: KartState,
  era: EraId
): number {
  if (kart.isHuman) return 1.0;

  const sc = state.speedClass;
  const tier = clamp(kart.aiSkillTier, 0, 7);

  if (state.mode === 'battle' || state.mode === 'timeTrial') {
    return 0.94 + (7 - tier) * 0.014;
  }

  // 1. Retail CPU pace scaling across 25cc / 50cc / 100cc / 150cc.
  // Note: CPUs already inherit character topSpeed star scaling via computeKartBaseMaxSpeedToMove(),
  // so use the class-level neutral retail CPU engine ratio (3-star reference) without double-counting stars.
  const humanMult = SPEED_CLASSES[sc].speedMultiplier;
  const cpuClassRefMult = AI_RUBBERBAND_CONFIG.cpuEngineSpeedMultiplier[sc][2]; // 3-star class reference
  const classEngineRatio = cpuClassRefMult / humanMult;
  // Calibrate class bias so 25cc/50cc are welcoming, 100cc beats passive drivers cleanly, and 150cc is ruthless
  const classPaceBias = sc === 0 ? 0.90 : sc === 1 ? 0.922 : sc === 2 ? 0.958 : 0.935;
  // Spread the 7 CPU slots realistically while keeping the pack cohesive (no runaway leaders or stalled back-markers)
  const tierSpread = 1.0 + (2.5 - tier) * 0.009;
  const basePace = classEngineRatio * classPaceBias * tierSpread;

  // 2. Find leading human racer (rank, progress, Super Golden status)
  let humanBestProgress = -Infinity;
  let humanBestRank = 99;
  let humanIsGolden = false;
  for (let i = 0; i < state.karts.length; i++) {
    const k = state.karts[i];
    if (!k.isHuman) continue;
    if (k.goldenTimer > 0) humanIsGolden = true;
    if (k.totalProgress > humanBestProgress) {
      humanBestProgress = k.totalProgress;
    }
    if (k.rank < humanBestRank) {
      humanBestRank = k.rank;
    }
  }

  if (!Number.isFinite(humanBestProgress)) {
    return clamp(basePace, 0.85, 1.24);
  }

  // Retail ElasticTethering: zero rubberband while player is Super Golden
  if (humanIsGolden) {
    return clamp(basePace, 0.85, 1.18);
  }

  // 3. Retail live race-position elastic curve lookup (index = rank - 1)
  const rankIdx = clamp(kart.rank - 1, 0, 7);
  const isUltra = era === 'ultra64';
  const elasticTable = isUltra
    ? AI_RUBBERBAND_CONFIG.ultraElastic
    : sc === 0
      ? AI_RUBBERBAND_CONFIG.elastic25cc
      : sc === 1
        ? AI_RUBBERBAND_CONFIG.elastic50cc
        : sc === 2
          ? AI_RUBBERBAND_CONFIG.elastic100cc
          : AI_RUBBERBAND_CONFIG.elastic150cc;

  const classElasticScale = AI_RUBBERBAND_CONFIG.speedClassElasticScale[sc] ?? 1.0;
  let elasticAdj = (elasticTable[rankIdx] ?? 0) * classElasticScale;

  const gap = humanBestProgress - kart.totalProgress; // > 0 means CPU is behind human

  if (humanBestRank === kart.rank + 1) {
    // Retail: CPU immediately ahead of human eases elastic surge (0.2x) for fair overtaking duels
    elasticAdj *= AI_RUBBERBAND_CONFIG.aheadOfHumanEaseMultiplier;
    if (gap < -0.07) {
      const aheadEase = sc === 0 ? -1.0 : sc === 1 ? -0.8 : sc === 2 ? -0.75 : -0.60;
      elasticAdj = Math.min(elasticAdj, aheadEase * clamp((-gap - 0.07) / 0.11, 0, 1));
    }
  } else if (humanBestRank === 1 && kart.rank > 1) {
    // Retail: Human in 1st triggers elastic catchup surge!
    // Scale smoothly with gap so bumper-to-bumper stays fair while big leads get hunted down.
    const catchupMult = isUltra
      ? (AI_RUBBERBAND_CONFIG.catchupMultiplier[sc] ?? 3.5)
      : AI_RUBBERBAND_CONFIG.superCatchupMultiplier;
    const gapIntensity = clamp(0.60 + Math.max(0, gap) * 6.5, 0.60, 1.55);
    elasticAdj *= catchupMult * gapIntensity;
  } else if (humanBestRank > 4 && kart.rank === 1) {
    // Retail: Human struggling in 5th..8th -> 1st-place CPU eases off slightly
    // (gentle on 25cc/50cc, much tighter on 100cc/150cc so passive drivers still lose decisively!)
    const leaderEase = sc === 0 ? -1.4 : sc === 1 ? -1.0 : sc === 2 ? -0.55 : -0.46;
    elasticAdj = leaderEase;
  } else if (kart.rank < humanBestRank && gap < -0.04) {
    // CPUs already ahead of the human should not peloton-leapfrog away with full positive catchup
    elasticAdj *= AI_RUBBERBAND_CONFIG.aheadOfHumanEaseMultiplier;
    const leadGapThreshold = sc <= 2 ? -0.09 : -0.10;
    if (gap < leadGapThreshold) {
      const leadCap = sc === 0 ? -1.0 : sc === 1 ? -0.8 : sc === 2 ? -0.75 : -0.48;
      elasticAdj = Math.min(elasticAdj, leadCap * clamp((-gap + leadGapThreshold) / 0.11, 0, 1));
    }
  } else if (gap < -0.18 && sc <= 1) {
    // Mild ease on 25cc/50cc if CPU is way ahead of a beginner
    elasticAdj = Math.min(elasticAdj, -0.45);
  }

  // Retail CarMovementUltra converts elasticAdjustment via +elasticAdjustment * 40 on ~400 speedToMoveMax (~10% per 1.0)
  const elasticFactor = 1 + (elasticAdj * AI_RUBBERBAND_CONFIG.elasticSpeedToMoveScale) / 400;
  const maxFactor = sc === 0 ? 1.14 : sc === 1 ? 1.22 : sc === 2 ? 1.32 : 1.40;
  const minFactor = sc === 0 ? 0.80 : sc === 1 ? 0.85 : sc === 2 ? 0.88 : 0.90;
  return clamp(basePace * elasticFactor, minFactor, maxFactor);
}

function decideAiItemUse(
  state: SimState,
  kart: KartState,
  mem: AiKartMemory,
  compiledTrack: CompiledTrack | null,
  input: InputFrame
): void {
  // Power-Glove melee in gloveKO battle mode
  if (
    state.mode === 'battle' &&
    state.battleMode === 'gloveKO' &&
    kart.heldItem === null &&
    kart.gloveCooldownTicks <= 0 &&
    kart.gloveEnergy >= GLOVE_ENERGY_COST
  ) {
    for (let i = 0; i < state.karts.length; i++) {
      const other = state.karts[i];
      if (other.id === kart.id || !other.alive || other.battleEliminated) continue;
      const dx = other.x - kart.x;
      const dz = other.z - kart.z;
      const d = Math.hypot(dx, dz);
      if (d <= GLOVE_RANGE && other.invulnTimer <= 0 && other.goldenTimer <= 0) {
        const err = Math.abs(wrapAngle(yawFromDir(dx, dz) - kart.yaw));
        if (err < 0.8) {
          input.useItem = true;
          return;
        }
      }
    }
  }

  // Tomato rapid fire while active
  if (kart.tomatoAmmoTimer > 0 && kart.tomatoCooldownTicks <= 0) {
    input.useItem = true;
    input.useItemHeld = true;
    return;
  }

  // Keep aiming while armed. The generic empty-hand path resets itemHoldTicks.
  if (state.mode === 'battle' && kart.orbitMelons > 0) {
    if (++mem.itemHoldTicks >= 16 && !kart.prevUseItemInput) {
      input.useItem = hasBattleShot(state, kart) || mem.itemHoldTicks > 150;
      if (input.useItem) mem.itemHoldTicks = 0;
    }
    return;
  }

  // Orbiting melons firing at lined-up opponent
  if (kart.orbitMelons > 0 && kart.heldItem === null) {
    mem.itemHoldTicks++;
    if (mem.itemHoldTicks > 70) {
      for (let i = 0; i < state.karts.length; i++) {
        const other = state.karts[i];
        if (other.id === kart.id || !other.alive || other.battleEliminated) continue;
        const dx = other.x - kart.x;
        const dz = other.z - kart.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 38 && Math.abs(wrapAngle(yawFromDir(dx, dz) - kart.yaw)) < 0.24) {
          input.useItem = true;
          mem.itemHoldTicks = 0;
          return;
        }
      }
    }
  }

  if (kart.heldItem === null) {
    mem.itemHoldTicks = 0;
    return;
  }

  mem.itemHoldTicks++;
  // Faster item deployment on 100cc/150cc; gentler reaction delay on 25cc/50cc
  const baseDelay = state.speedClass >= 2 ? 18 : 28;
  const tierDelay = state.speedClass >= 2 ? 3 : 4;
  if (mem.itemHoldTicks < baseDelay + kart.aiSkillTier * tierDelay) return;

  const item = kart.heldItem;
  if (item === 'boost1' || item === 'boost2' || item === 'boost3') {
    // Fire boosts on straightaways or immediately if offroad
    if (Math.abs(input.steer) < 0.45 || mem.itemHoldTicks > 75) {
      input.useItem = true;
      mem.itemHoldTicks = 0;
    }
    return;
  }

  if (item === 'tripleMelon' || item === 'pumpking' || item === 'tomato') {
    input.useItem = true;
    mem.itemHoldTicks = 0;
    return;
  }

  if (item === 'beetablokka') {
    // Trigger if a rival or hostile projectile is nearby, or after brief hold
    let threatNearby = mem.itemHoldTicks > 150;
    if (!threatNearby) {
      for (let i = 0; i < state.karts.length; i++) {
        const other = state.karts[i];
        if (other.id === kart.id || !other.alive || other.battleEliminated) continue;
        if (Math.hypot(other.x - kart.x, other.z - kart.z) < 9.0) {
          threatNearby = true;
          break;
        }
      }
    }
    if (!threatNearby) {
      for (let i = 0; i < state.projectiles.length; i++) {
        const p = state.projectiles[i];
        if (!p.active || p.ownerKartId === kart.id) continue;
        if (Math.hypot(p.x - kart.x, p.z - kart.z) < 12.0) {
          threatNearby = true;
          break;
        }
      }
    }
    if (threatNearby) {
      input.useItem = true;
      mem.itemHoldTicks = 0;
    }
    return;
  }

  if (item === 'loconut') {
    if (kart.rank > 1 || state.mode === 'battle' || mem.itemHoldTicks > 120) {
      input.useItem = true;
      mem.itemHoldTicks = 0;
    }
    return;
  }

  if (item === 'gelato') {
    // Drop when someone is close behind, or after 2.5s
    for (let i = 0; i < state.karts.length; i++) {
      const other = state.karts[i];
      if (other.id === kart.id || !other.alive || other.battleEliminated) continue;
      const dist = Math.hypot(other.x - kart.x, other.z - kart.z);
      if (dist < 18) {
        input.useItem = true;
        input.aimBackward = true;
        mem.itemHoldTicks = 0;
        return;
      }
    }
    if (mem.itemHoldTicks > 150) {
      input.useItem = true;
      mem.itemHoldTicks = 0;
    }
    return;
  }

  // greenMelon / pineapple: shoot when lined up ahead, or drop backward if chased
  if (state.mode === 'battle') {
    input.useItem = hasBattleShot(state, kart) || mem.itemHoldTicks > 240;
    if (input.useItem) mem.itemHoldTicks = 0;
    return;
  }
  for (let i = 0; i < state.karts.length; i++) {
    const other = state.karts[i];
    if (other.id === kart.id || !other.alive || other.battleEliminated) continue;
    const dx = other.x - kart.x;
    const dz = other.z - kart.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 44) {
      const err = Math.abs(wrapAngle(yawFromDir(dx, dz) - kart.yaw));
      if (err < 0.22) {
        input.useItem = true;
        mem.itemHoldTicks = 0;
        return;
      }
      if (dist < 14 && err > Math.PI - 0.35 && compiledTrack) {
        input.useItem = true;
        input.aimBackward = true;
        mem.itemHoldTicks = 0;
        return;
      }
    }
  }

  if (mem.itemHoldTicks > 180) {
    input.useItem = true;
    mem.itemHoldTicks = 0;
  }
}

function computeTrackAiInput(
  state: SimState,
  kart: KartState,
  mem: AiKartMemory,
  compiled: CompiledTrack,
  trackPads: readonly TrackPadFeature[]
): InputFrame {
  const input = createEmptyInput();

  if (state.phase === 'countdown') {
    if (state.countdownTicks <= mem.countdownRevStartTick) {
      input.throttle = 1;
    }
    return input;
  }

  if (!kart.alive) return input;

  // Periodic racing-line variation
  mem.laneShiftTimerTicks--;
  if (mem.laneShiftTimerTicks <= 0) {
    mem.preferredLatNorm = nextRange(state, -0.58, 0.58);
    mem.laneShiftTimerTicks = 110 + Math.floor(nextRange(state, 0, 120));
  }

  const lookDist = clamp(16 + Math.abs(kart.forwardSpeed) * 0.44, 18, 48);
  const lookS = (kart.splineT + lookDist / compiled.totalLength) % 1;
  const targetSample = sampleSplineAtS(compiled, lookS);

  // Measure upcoming curvature for apex cutting & corner drifting
  const nearSample = sampleSplineAtS(compiled, (kart.splineT + 14 / compiled.totalLength) % 1);
  const farSample = sampleSplineAtS(compiled, (kart.splineT + 46 / compiled.totalLength) % 1);
  const curveSigned = wrapAngle(farSample.yaw - nearSample.yaw);
  const curveAbs = Math.abs(curveSigned);

  // Nudge preferred lane toward inside apex on bends, boost pads, item boxes, or away from traps
  let desiredLatNorm = mem.preferredLatNorm;
  if (curveAbs > 0.34 && state.speedClass >= 2 && kart.aiSkillTier <= 4) {
    // Positive curveSigned turns left (-right vector), negative turns right (+right vector)
    desiredLatNorm = -Math.sign(curveSigned) * 0.42;
  }

  if (targetSample.isColorSwitch) {
    desiredLatNorm = state.colorSwitchPhase === 0 ? -0.45 : 0.45;
  }

  // Seek nearby item box ahead when unarmed
  if (kart.heldItem === null && kart.rouletteTimer <= 0) {
    for (let i = 0; i < state.pickups.length; i++) {
      const pk = state.pickups[i];
      if (!pk.active || pk.kind !== 'itemBox') continue;
      const ds = ((pk.s - kart.splineT) % 1 + 1) % 1;
      if (ds > 0.005 && ds < 0.05) {
        desiredLatNorm = clamp(pk.lateralNorm, -0.7, 0.7);
        break;
      }
    }
  }

  // Seek boost pads ahead
  for (let i = 0; i < trackPads.length; i++) {
    const pad = trackPads[i];
    if (pad.kind !== 'boostPad') continue;
    const ds = ((pad.s - kart.splineT) % 1 + 1) % 1;
    if (ds > 0.004 && ds < 0.04) {
      const dx = pad.x - targetSample.x;
      const dz = pad.z - targetSample.z;
      const hLen = Math.hypot(targetSample.rx, targetSample.rz) || 1;
      const lat = (dx * targetSample.rx + dz * targetSample.rz) / hLen;
      desiredLatNorm = clamp(lat / targetSample.halfWidth, -0.72, 0.72);
      break;
    }
  }

  // Avoid dropped gelato traps ahead
  for (let i = 0; i < state.projectiles.length; i++) {
    const p = state.projectiles[i];
    if (!p.active || p.kind !== 'gelato') continue;
    const dist = Math.hypot(p.x - kart.x, p.z - kart.z);
    if (dist < 18) {
      desiredLatNorm = desiredLatNorm >= 0 ? -0.65 : 0.65;
      break;
    }
  }

  const hLen = Math.hypot(targetSample.rx, targetSample.rz) || 1;
  const latOffset = desiredLatNorm * targetSample.halfWidth * 0.74;
  const tx = targetSample.x + (targetSample.rx / hLen) * latOffset;
  const tz = targetSample.z + (targetSample.rz / hLen) * latOffset;

  const desiredYaw = yawFromDir(tx - kart.x, tz - kart.z);
  const err = wrapAngle(desiredYaw - kart.yaw);

  // Locked convention: negative err means target is to RIGHT -> positive steer!
  if (kart.driftState !== 'none') {
    // Active drift already turns naturally toward driftSign; bias steer smoothly to hold racing line without cutting inside off-road
    const driftSign = kart.driftState === 'right' ? 1 : -1;
    input.steer = clamp(-err * 2.5 - driftSign * 0.42, -1, 1);
  } else {
    input.steer = clamp(-err * 2.35, -1, 1);
  }
  // Keep full throttle when moving slowly so AI never stalls accelerating out of hairpins/reverse
  input.throttle = Math.abs(err) > 1.35 && kart.forwardSpeed > 10 ? 0.55 : 1.0;

  // Stuck / wrong-way recovery with forward-acceleration cooldown (zero reverse oscillation!)
  if (mem.stuckTicks < 0) {
    mem.stuckTicks++;
    input.throttle = 1.0;
    input.brake = 0;
  } else if (
    kart.forwardSpeed >= -1.0 &&
    kart.forwardSpeed < 2.8 &&
    state.raceTicks > 60 &&
    kart.spinoutTimer <= 0 &&
    kart.respawnTimer <= 0
  ) {
    mem.stuckTicks++;
    if (mem.stuckTicks > 40 && mem.stuckTicks <= 64) {
      input.throttle = 0;
      input.brake = 1;
      input.steer = err >= 0 ? 1 : -1;
    } else if (mem.stuckTicks > 64) {
      // Enter 45-tick forward grace cooldown so kart climbs smoothly back above 5 m/s
      mem.stuckTicks = -45;
    }
  } else if (kart.forwardSpeed > 5.0) {
    mem.stuckTicks = 0;
  }

  // Corner Drifting for skilled CPUs (tiers 0..4 on 100cc/150cc, tiers 0..2 on 25cc/50cc)
  const driftMaxTier = state.speedClass >= 2 ? 4 : 2;
  const driftCurveThreshold = state.speedClass >= 2 ? 0.36 : 0.44;

  if (kart.driftState !== 'none') {
    const driftSign = kart.driftState === 'right' ? 1 : -1;
    // Cancel/release if corner straightened, curve flipped sign, or mini-turbo is ready on exit
    const flippedCorner = curveAbs > 0.25 && Math.sign(-curveSigned) !== driftSign;
    const straighten = curveAbs < 0.22 && Math.abs(err) < 0.22;
    const readyToRelease =
      (kart.driftTier >= 2 && curveAbs < 0.42) || (kart.driftTier >= 1 && curveAbs < 0.28);
    input.hopDrift = !(flippedCorner || straighten || readyToRelease);
  } else if (
    kart.aiSkillTier <= driftMaxTier &&
    kart.grounded &&
    kart.forwardSpeed > 28 &&
    curveAbs > driftCurveThreshold &&
    Math.abs(input.steer) > 0.34 &&
    Math.sign(input.steer) === Math.sign(-curveSigned)
  ) {
    input.hopDrift = true;
  }

  decideAiItemUse(state, kart, mem, compiled, input);
  return input;
}

// Match the base projectile speeds in weapons.ts. Cap prediction because
// a rival can change direction well before a long-range shot arrives.
function battleLeadTime(distance: number, pineapple = false): number {
  return Math.min(0.6, distance / (pineapple ? 52 : 82));
}

function hasBattleShot(state: SimState, kart: KartState): boolean {
  for (const rival of state.karts) {
    if (rival === kart || !rival.alive || rival.invulnTimer > 0 || rival.goldenTimer > 0) continue;
    const dx = rival.x - kart.x;
    const dz = rival.z - kart.z;
    const distance = Math.hypot(dx, dz);
    if (distance > 72) continue;
    const lead = battleLeadTime(distance, kart.heldItem === 'pineapple');
    const yaw = yawFromDir(dx + rival.vx * lead, dz + rival.vz * lead);
    if (Math.abs(wrapAngle(yaw - kart.yaw)) < clamp(2.2 / distance, 0.055, 0.4)) return true;
  }
  return false;
}

// Route around the first solid across the sightline. A circular avoidance
// radius alone can pin a kart to the middle of a long, flat fort wall.
function steerBattleKart(kart: KartState, arena: ArenaDef, x: number, z: number, input: InputFrame): void {
  const limit = arena.halfSize - 3;
  let dx = clamp(x, -limit, limit) - kart.x;
  let dz = clamp(z, -limit, limit) - kart.z;
  let nearest = 1;
  let blocker: ArenaDef['obstacles'][number] | undefined;
  const dirX = dx || 1e-8;
  const dirZ = dz || 1e-8;
  for (const obs of arena.obstacles) {
    if (obs.isRamp || obs.isBoost) continue;
    const rx = obs.x - kart.x;
    const rz = obs.z - kart.z;
    const tx = (obs.hw + 2) / Math.abs(dirX);
    const tz = (obs.hd + 2) / Math.abs(dirZ);
    const cx = rx / dirX;
    const cz = rz / dirZ;
    const enter = Math.max(cx - tx, cz - tz, 0);
    if (enter < nearest && enter < Math.min(cx + tx, cz + tz)) {
      nearest = enter;
      blocker = obs;
    }
  }
  if (blocker) {
    const rx = kart.x - blocker.x;
    const rz = kart.z - blocker.z;
    const hw = blocker.hw + 5;
    const hd = blocker.hd + 5;
    // Head for a visible corner on the shorter side of the detour.
    if (Math.abs(rx) - blocker.hw > Math.abs(rz) - blocker.hd) {
      dx = Math.sign(rx) * hw - rx;
      dz = Math.sign(2 * rz + dz || 1) * hd - rz;
    } else {
      dx = Math.sign(2 * rx + dx || 1) * hw - rx;
      dz = Math.sign(rz) * hd - rz;
    }
  }
  const err = wrapAngle(yawFromDir(dx, dz) - kart.yaw);
  input.steer = clamp(-err * 3.2, -1, 1);
  // Partial throttle still accelerates. Brake into tight turns so the
  // turning circle fits inside the remaining distance to a box or rival.
  const turnSpeed = Math.max(9, Math.hypot(dx, dz) * 1.25);
  if (Math.abs(err) > 0.6 && kart.forwardSpeed > (Math.abs(err) > 1.3 ? 10 : turnSpeed)) {
    input.brake = 1;
  } else {
    input.throttle = 1;
  }
}

function computeArenaAiInput(
  state: SimState,
  kart: KartState,
  mem: AiKartMemory,
  arena: ArenaDef
): InputFrame {
  const input = createEmptyInput();

  if (state.phase === 'countdown') {
    if (state.countdownTicks <= mem.countdownRevStartTick) {
      input.throttle = 1;
    }
    return input;
  }

  if (!kart.alive || kart.battleEliminated) return input;

  let targetX = 0;
  let targetZ = 0;
  let hasTarget = false;
  const battle = state.mode === 'battle';
  const armed = battle && (kart.orbitMelons > 0 || kart.tomatoAmmoTimer > 0 || kart.goldenTimer > 0);
  const needsBox = !armed && kart.heldItem === null && kart.rouletteTimer <= 0;

  // 1. Relic mode priorities
  if (battle && state.battleMode === 'relic') {
    if (kart.hasRelic) {
      // Look ahead along the outer ring at the holder's actual pace.
      const angle = Math.atan2(kart.z, kart.x) + 0.5;
      const orbitR = arena.halfSize * 0.86;
      targetX = Math.cos(angle) * orbitR;
      targetZ = Math.sin(angle) * orbitR;
      hasTarget = true;
    } else {
      // Check if someone holds relic
      const holder = state.karts.find((k) => k.alive && !k.battleEliminated && k.hasRelic);
      if (holder) {
        // Closest rival tackles. Others cover passing lanes to either side
        // and intercept the carrier if they break away.
        const distance = Math.hypot(holder.x - kart.x, holder.z - kart.z);
        const closest = !state.karts.some(k => k !== holder && k !== kart && k.alive &&
          Math.hypot(holder.x - k.x, holder.z - k.z) < distance);
        const lead = battleLeadTime(distance);
        const flank = closest ? 0 : (kart.slot % 2 ? 1 : -1) * (10 + kart.aiSkillTier * 2);
        targetX = holder.x + holder.vx * lead + Math.cos(holder.yaw) * flank;
        targetZ = holder.z + holder.vz * lead - Math.sin(holder.yaw) * flank;
        hasTarget = true;
      } else {
        // Go grab relic pickup on arena floor
        const relic = state.pickups.find((pk) => pk.active && pk.kind === 'relic');
        if (relic) {
          targetX = relic.x;
          targetZ = relic.z;
          hasTarget = true;
        }
      }
    }
  }

  // 2. If unarmed (and not gloveKO), hunt nearest active item box
  if (!hasTarget && needsBox && state.battleMode !== 'gloveKO') {
    let bestD = Infinity;
    for (let i = 0; i < state.pickups.length; i++) {
      const pk = state.pickups[i];
      if (!pk.active || pk.kind !== 'itemBox') continue;
      const d = Math.hypot(pk.x - kart.x, pk.z - kart.z);
      if (d < bestD) {
        bestD = d;
        targetX = pk.x;
        targetZ = pk.z;
        hasTarget = true;
      }
    }
  }

  // 3. Hunt nearest alive opponent
  if (!hasTarget) {
    let bestD = Infinity;
    for (let i = 0; i < state.karts.length; i++) {
      const other = state.karts[i];
      if (other.id === kart.id || !other.alive || other.battleEliminated) continue;
      const d = Math.hypot(other.x - kart.x, other.z - kart.z);
      if (d < bestD) {
        bestD = d;
        targetX = other.x;
        targetZ = other.z;
        if (battle) {
          const lead = battleLeadTime(d, kart.heldItem === 'pineapple');
          targetX += other.vx * lead;
          targetZ += other.vz * lead;
        }
        hasTarget = true;
      }
    }
  }

  if (!hasTarget) {
    mem.roamAngle += 0.02;
    targetX = Math.cos(mem.roamAngle) * arena.halfSize * 0.5;
    targetZ = Math.sin(mem.roamAngle) * arena.halfSize * 0.5;
  }

  if (battle) {
    steerBattleKart(kart, arena, targetX, targetZ, input);
    decideAiItemUse(state, kart, mem, null, input);
    return input;
  }

  // Add wall & solid obstacle repulsion vector so arena AI navigates smoothly
  let vecX = targetX - kart.x;
  let vecZ = targetZ - kart.z;
  const vLen = Math.hypot(vecX, vecZ) || 1;
  vecX /= vLen;
  vecZ /= vLen;

  const wallMargin = arena.halfSize - 10;
  if (kart.x > wallMargin) vecX -= 1.6;
  if (kart.x < -wallMargin) vecX += 1.6;
  if (kart.z > wallMargin) vecZ -= 1.6;
  if (kart.z < -wallMargin) vecZ += 1.6;

  for (let i = 0; i < arena.obstacles.length; i++) {
    const obs = arena.obstacles[i];
    if (obs.isBoost || obs.isRamp) continue;
    const dx = kart.x - obs.x;
    const dz = kart.z - obs.z;
    const avoidR = Math.max(obs.hw, obs.hd) + 6.5;
    const dist = Math.hypot(dx, dz);
    if (dist < avoidR && dist > 1e-3) {
      const push = ((avoidR - dist) / avoidR) * 2.2;
      vecX += (dx / dist) * push;
      vecZ += (dz / dist) * push;
    }
  }

  const desiredYaw = yawFromDir(vecX, vecZ);
  const err = wrapAngle(desiredYaw - kart.yaw);
  input.steer = clamp(-err * 2.4, -1, 1);
  input.throttle = Math.abs(err) > 1.3 ? 0.55 : 0.95;

  decideAiItemUse(state, kart, mem, null, input);
  return input;
}

export function computeAiInput(
  state: SimState,
  kart: KartState,
  mem: AiKartMemory,
  compiledTrack: CompiledTrack | null,
  arena: ArenaDef | null,
  trackPads: readonly TrackPadFeature[]
): InputFrame {
  if (compiledTrack) {
    return computeTrackAiInput(state, kart, mem, compiledTrack, trackPads);
  }
  if (arena) {
    return computeArenaAiInput(state, kart, mem, arena);
  }
  return createEmptyInput();
}
