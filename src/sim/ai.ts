// ============================================================================
// ELASTIC RUBBERBANDING CPU AI (Spline Racing + Corner Drifting + Battle Arena)
// Uses AI_RUBBERBAND_CONFIG skill tiers and locked yaw steer sign convention:
//   Target to RIGHT -> err = wrapAngle(desiredYaw - kart.yaw) < 0 -> steer > 0
// ============================================================================

import {
  AI_RUBBERBAND_CONFIG,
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
 * Computes elastic rubberbanding speed multiplier from AI_RUBBERBAND_CONFIG.
 */
export function computeAiSpeedFactor(
  state: SimState,
  kart: KartState,
  era: EraId
): number {
  if (kart.isHuman) return 1.0;

  const tier = clamp(kart.aiSkillTier, 0, 7);
  // Base skill pace: tier 0 is fastest (~1.015), tier 7 is gentlest (~0.90)
  const baseSkillPace = 0.90 + (7 - tier) * 0.0165;

  if (state.mode === 'battle' || state.mode === 'timeTrial') {
    return baseSkillPace;
  }

  // Find leading human progress
  let humanBestProgress = -Infinity;
  for (let i = 0; i < state.karts.length; i++) {
    const k = state.karts[i];
    if (k.isHuman && k.totalProgress > humanBestProgress) {
      humanBestProgress = k.totalProgress;
    }
  }

  if (!Number.isFinite(humanBestProgress)) {
    return baseSkillPace;
  }

  const elasticTable =
    era === 'ultra64'
      ? AI_RUBBERBAND_CONFIG.ultraElastic
      : state.speedClass === 0
        ? AI_RUBBERBAND_CONFIG.elastic25cc
        : state.speedClass === 1
          ? AI_RUBBERBAND_CONFIG.elastic50cc
          : state.speedClass === 2
            ? AI_RUBBERBAND_CONFIG.elastic100cc
            : AI_RUBBERBAND_CONFIG.elastic150cc;

  const elastic = elasticTable[tier] ?? 0.2;
  const catchup = AI_RUBBERBAND_CONFIG.catchupMultiplier[state.speedClass] ?? 3.5;

  const gap = humanBestProgress - kart.totalProgress; // > 0 means AI is behind human

  if (gap > 0.035) {
    // AI behind human: elastic catch-up boost
    const bonus = Math.min(0.18, gap * elastic * catchup * 0.32);
    return baseSkillPace * (1 + bonus);
  }

  if (gap < -0.07) {
    // AI well ahead of human: gentle ease-off so races remain exciting
    const ease = Math.min(0.12, -gap * (0.28 + elastic * 0.2));
    return baseSkillPace * (1 - ease);
  }

  return baseSkillPace;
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
    kart.gloveEnergy >= 30
  ) {
    for (let i = 0; i < state.karts.length; i++) {
      const other = state.karts[i];
      if (other.id === kart.id || !other.alive || other.battleEliminated) continue;
      const dx = other.x - kart.x;
      const dz = other.z - kart.z;
      const d = Math.hypot(dx, dz);
      if (d <= 5.4) {
        const err = Math.abs(wrapAngle(yawFromDir(dx, dz) - kart.yaw));
        if (err < 0.55) {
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
  // Brief realistic reaction delay (~0.45s..0.9s) before firing newly rolled item
  if (mem.itemHoldTicks < 28 + kart.aiSkillTier * 4) return;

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

  const lookDist = clamp(16 + Math.abs(kart.forwardSpeed) * 0.42, 18, 44);
  const lookS = (kart.splineT + lookDist / compiled.totalLength) % 1;
  const targetSample = sampleSplineAtS(compiled, lookS);

  // Nudge preferred lane toward active boost pads, item boxes, or away from traps
  let desiredLatNorm = mem.preferredLatNorm;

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
  const steerGain = kart.driftState !== 'none' ? 1.85 : 2.35;
  input.steer = clamp(-err * steerGain, -1, 1);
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

  // Corner Drifting for skilled CPUs (tiers 0..5)
  const nearSample = sampleSplineAtS(compiled, (kart.splineT + 14 / compiled.totalLength) % 1);
  const farSample = sampleSplineAtS(compiled, (kart.splineT + 46 / compiled.totalLength) % 1);
  const curveSigned = wrapAngle(farSample.yaw - nearSample.yaw);
  const curveAbs = Math.abs(curveSigned);

  if (kart.driftState !== 'none') {
    // Release drift once corner straightens or Tier 2/3 reached on exit
    const straighten = curveAbs < 0.22 && Math.abs(err) < 0.22;
    const readyToRelease = kart.driftTier >= 2 && curveAbs < 0.36;
    input.hopDrift = !(straighten || readyToRelease);
  } else if (
    kart.aiSkillTier <= 5 &&
    kart.grounded &&
    kart.forwardSpeed > 30 &&
    curveAbs > 0.36 &&
    Math.abs(input.steer) > 0.38
  ) {
    input.hopDrift = true;
  }

  decideAiItemUse(state, kart, mem, compiled, input);
  return input;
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

  // 1. Relic mode priorities
  if (state.battleMode === 'relic') {
    if (kart.hasRelic) {
      // Evade nearest pursuer around mid-ring
      mem.roamAngle += 0.9 * (1 / 60);
      const orbitR = arena.halfSize * 0.62;
      targetX = Math.cos(mem.roamAngle) * orbitR;
      targetZ = Math.sin(mem.roamAngle) * orbitR;
      hasTarget = true;
    } else {
      // Check if someone holds relic
      const holder = state.karts.find((k) => k.alive && !k.battleEliminated && k.hasRelic);
      if (holder) {
        targetX = holder.x;
        targetZ = holder.z;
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
  if (!hasTarget && kart.heldItem === null && kart.rouletteTimer <= 0 && state.battleMode !== 'gloveKO') {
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
        hasTarget = true;
      }
    }
  }

  if (!hasTarget) {
    mem.roamAngle += 0.02;
    targetX = Math.cos(mem.roamAngle) * arena.halfSize * 0.5;
    targetZ = Math.sin(mem.roamAngle) * arena.halfSize * 0.5;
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
