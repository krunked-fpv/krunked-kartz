// ============================================================================
// ALL 11 POWERUPS, 8-RANK ROULETTE POOLS, HOLD-TO-TRAIL, PROJECTILES & PICKUPS
// ============================================================================

import {
  BOOST_CONFIG,
  GOLDEN_BOOST_LIFE_SEC,
  GRAVITY,
  POSITION_ITEM_POOLS,
  POWERUP_IDS,
  RING_CHAIN_POWERUP_THRESHOLD,
  SIM_DT,
  type ArenaDef,
  type IncomingThreatInfo,
  type InputFrame,
  type KartState,
  type PowerupEntity,
  type PowerupId,
  type ProjectileKind,
  type SimState,
} from '../contracts/index.js';
import {
  forwardFromYaw,
  projectPointToSpline,
  rightFromYaw,
  sampleSplineAtS,
  wrapAngle,
  yawFromDir,
  type CompiledTrack,
} from '../contracts/splineMath.js';
import { KART_RADIUS, stepBounceProjectileWalls } from './collision.js';
import { applyKartBoost, computeKartBaseMaxSpeedToMove } from './physics.js';
import { nextInt, type RngHolder } from './prng.js';

export const ITEM_BOX_RESPAWN_TICKS = BOOST_CONFIG.itemBoxRespawnTicks; // 3.7s @ 60Hz (retail 3.0s hidden + ~0.7s scale-in)
export const RING_RESPAWN_TICKS = 600; // 10.0s so rings refresh on subsequent laps
export const ROULETTE_DURATION_SEC = BOOST_CONFIG.rouletteDurationSec;
export const TOMATO_DURATION_SEC = 4.0;
export const TOMATO_COOLDOWN_TICKS = 10;
export const PINEAPPLE_BLAST_RADIUS = 9.5;
export const BEETABLOKKA_PULSE_RADIUS = 7.5;

const TRAILABLE_ITEMS = new Set<PowerupId>([
  'greenMelon',
  'pineapple',
  'gelato',
  'loconut',
  'beetablokka',
]);

export function isPowerupTrailable(id: PowerupId): boolean {
  return TRAILABLE_ITEMS.has(id);
}

/**
 * Exact 8-rank weighted item roulette using POSITION_ITEM_POOLS.
 */
export function rollItemForRank(rng: RngHolder, rank: number): PowerupId {
  const poolIdx = Math.max(0, Math.min(POSITION_ITEM_POOLS.length - 1, Math.floor(rank) - 1));
  const pool = POSITION_ITEM_POOLS[poolIdx];
  return pool[nextInt(rng, pool.length)];
}

export interface WeaponCallbacks {
  onWeaponHit?: (victim: KartState, attackerId: number, kind: ProjectileKind | PowerupId) => void;
  onEnemyHit?: (pickupId: number, attackerId: number) => void;
  onBossHit?: (attackerId: number) => void;
}

function findHomingTarget(
  state: SimState,
  shooter: KartState,
  compiledTrack: CompiledTrack | null
): number | null {
  let bestId: number | null = null;
  let bestScore = Infinity;

  for (let i = 0; i < state.karts.length; i++) {
    const other = state.karts[i];
    if (
      other.id === shooter.id ||
      !other.alive ||
      other.battleEliminated ||
      other.respawnTimer > 0
    ) {
      continue;
    }

    if (compiledTrack && state.mode !== 'battle') {
      // Prefer closest rival ahead on track
      const aheadProgress = other.totalProgress - shooter.totalProgress;
      const dist = Math.hypot(other.x - shooter.x, other.z - shooter.z);
      if (aheadProgress > -0.01 && aheadProgress < 0.6) {
        const score = aheadProgress * 1000 + dist * 0.2;
        if (score < bestScore) {
          bestScore = score;
          bestId = other.id;
        }
      }
    } else {
      const dist = Math.hypot(other.x - shooter.x, other.z - shooter.z);
      if (dist < bestScore) {
        bestScore = dist;
        bestId = other.id;
      }
    }
  }

  // Fallback to closest rival in any direction if shooter is in 1st place
  if (bestId === null) {
    for (let i = 0; i < state.karts.length; i++) {
      const other = state.karts[i];
      if (other.id === shooter.id || !other.alive || other.battleEliminated) continue;
      const dist = Math.hypot(other.x - shooter.x, other.z - shooter.z);
      if (dist < bestScore) {
        bestScore = dist;
        bestId = other.id;
      }
    }
  }

  return bestId;
}

function spawnProjectile(
  state: SimState,
  owner: KartState,
  kind: ProjectileKind,
  aimBackward: boolean,
  compiledTrack: CompiledTrack | null
): PowerupEntity {
  const fwd = forwardFromYaw(owner.yaw);
  const dirSign = aimBackward ? -1 : 1;
  const spawnDist = kind === 'gelato' ? -2.3 : dirSign * 2.2;
  const x = owner.x + fwd.x * spawnDist;
  const y = owner.y + 0.7;
  const z = owner.z + fwd.z * spawnDist;
  const yaw = aimBackward ? wrapAngle(owner.yaw + Math.PI) : owner.yaw;

  let speed = 82;
  let vy = 0;
  let radius = 1.1;
  let bouncesLeft = 4;
  let lifeTicks = 420;
  let armDelayTicks = 8;
  let targetKartId: number | null = null;

  switch (kind) {
    case 'greenMelon':
      speed = Math.max(82, Math.abs(owner.forwardSpeed) + 26);
      bouncesLeft = 5;
      lifeTicks = 480;
      radius = 1.1;
      break;
    case 'pineapple':
      speed = aimBackward ? 8 : Math.max(52, Math.abs(owner.forwardSpeed) + 16);
      vy = aimBackward ? 3.0 : 8.5;
      bouncesLeft = 1;
      lifeTicks = 150; // 2.5s fuse
      radius = 1.2;
      break;
    case 'gelato':
      speed = 0;
      bouncesLeft = 0;
      lifeTicks = 1800; // 30s road trap
      radius = 1.25;
      armDelayTicks = 14;
      break;
    case 'loconut':
      speed = Math.max(88, Math.abs(owner.forwardSpeed) + 30);
      bouncesLeft = 2;
      lifeTicks = 420;
      radius = 1.15;
      targetKartId = aimBackward ? null : findHomingTarget(state, owner, compiledTrack);
      break;
    case 'pumpking':
      speed = Math.max(92, Math.abs(owner.forwardSpeed) + 32);
      bouncesLeft = 12;
      lifeTicks = 480;
      radius = 2.6;
      break;
    case 'tomato':
      speed = Math.max(96, Math.abs(owner.forwardSpeed) + 34);
      bouncesLeft = 1;
      lifeTicks = 180;
      radius = 0.95;
      break;
    default:
      speed = 60;
      bouncesLeft = 0;
      lifeTicks = 180;
      break;
  }

  const vx = kind === 'gelato' ? 0 : fwd.x * dirSign * speed;
  const vz = kind === 'gelato' ? 0 : fwd.z * dirSign * speed;

  const proj: PowerupEntity = {
    id: state.nextEntityId++,
    kind,
    ownerKartId: owner.id,
    x,
    y,
    z,
    prevX: x,
    prevY: y,
    prevZ: z,
    vx,
    vy,
    vz,
    yaw,
    radius,
    bouncesLeft,
    lifeTicks,
    armDelayTicks,
    targetKartId,
    splineT: owner.splineT,
    active: true,
  };

  state.projectiles.push(proj);
  return proj;
}

function detonatePineapple(
  state: SimState,
  source: PowerupEntity,
  callbacks: WeaponCallbacks
): void {
  source.active = false;
  const x = source.x;
  const y = source.y;
  const z = source.z;
  const radius = PINEAPPLE_BLAST_RADIUS;

  state.events.push({ type: 'explosion', x, y, z, radius });

  // Visual shockwave entity for renderer VFX
  state.projectiles.push({
    id: state.nextEntityId++,
    kind: 'shockwave',
    ownerKartId: source.ownerKartId,
    x,
    y,
    z,
    prevX: x,
    prevY: y,
    prevZ: z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0,
    radius,
    bouncesLeft: 0,
    lifeTicks: 18,
    armDelayTicks: 0,
    targetKartId: null,
    splineT: source.splineT,
    active: true,
  });

  // Damage all karts in blast radius
  for (let i = 0; i < state.karts.length; i++) {
    const k = state.karts[i];
    if (!k.alive || k.battleEliminated || k.respawnTimer > 0 || k.cannonTimer > 0) continue;
    if (k.id === source.ownerKartId && source.armDelayTicks > 0) continue;
    const dx = k.x - x;
    const dz = k.z - z;
    const dist = Math.hypot(dx, dz);
    if (dist <= radius + KART_RADIUS) {
      applyWeaponImpactToKart(state, k, source.ownerKartId, 'pineapple', x, z, callbacks);
    }
  }

  // Damage mission enemies in blast radius
  for (let i = 0; i < state.pickups.length; i++) {
    const pk = state.pickups[i];
    if (!pk.active || pk.kind !== 'enemy') continue;
    if (Math.hypot(pk.x - x, pk.z - z) <= radius + pk.radius) {
      callbacks.onEnemyHit?.(pk.id, source.ownerKartId);
    }
  }

  // Damage boss if in blast radius
  if (state.bossHp > 0 && Math.hypot(state.bossX - x, state.bossZ - z) <= radius + 3.5) {
    callbacks.onBossHit?.(source.ownerKartId);
  }
}

function triggerBeetablokkaPulse(
  state: SimState,
  owner: KartState,
  callbacks: WeaponCallbacks
): void {
  owner.shieldActive = true;
  const r = BEETABLOKKA_PULSE_RADIUS;

  // Radial knockback to nearby rivals
  for (let i = 0; i < state.karts.length; i++) {
    const other = state.karts[i];
    if (other.id === owner.id || !other.alive || other.battleEliminated || other.respawnTimer > 0) {
      continue;
    }
    const dx = other.x - owner.x;
    const dz = other.z - owner.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= r && dist > 1e-4) {
      const nx = dx / dist;
      const nz = dz / dist;
      const strength = 22 * (1 - dist / (r + 1));
      other.vx += nx * strength;
      other.vz += nz * strength;
      other.vy = Math.max(other.vy, 5.0);
      if (other.invulnTimer <= 0 && other.goldenTimer <= 0 && !other.godMode) {
        other.spinoutTimer = Math.max(other.spinoutTimer, 0.75);
        other.speedToMove *= 0.65;
        state.events.push({
          type: 'itemHit',
          victimId: other.id,
          attackerId: owner.id,
          kind: 'beetablokka',
          x: other.x,
          y: other.y,
          z: other.z,
        });
        callbacks.onWeaponHit?.(other, owner.id, 'beetablokka');
      }
    }
  }

  // Clear enemy projectiles within pulse radius
  for (let i = 0; i < state.projectiles.length; i++) {
    const p = state.projectiles[i];
    if (!p.active || p.ownerKartId === owner.id || p.kind === 'shockwave') continue;
    if (Math.hypot(p.x - owner.x, p.z - owner.z) <= r) {
      p.active = false;
      state.events.push({
        type: 'shieldBlock',
        kartId: owner.id,
        x: p.x,
        y: p.y,
        z: p.z,
      });
    }
  }
}

function activatePowerup(
  state: SimState,
  kart: KartState,
  item: PowerupId,
  aimBackward: boolean,
  compiledTrack: CompiledTrack | null,
  callbacks: WeaponCallbacks
): void {
  state.events.push({ type: 'itemUse', kartId: kart.id, item });

  switch (item) {
    case 'boost1':
      applyKartBoost(kart, state.speedClass, 1, BOOST_CONFIG.tierLifeSec[1]);
      state.events.push({ type: 'boostTrigger', kartId: kart.id, tier: 1, source: 'item' });
      break;
    case 'boost2':
      applyKartBoost(kart, state.speedClass, 2, BOOST_CONFIG.tierLifeSec[2]);
      state.events.push({ type: 'boostTrigger', kartId: kart.id, tier: 2, source: 'item' });
      break;
    case 'boost3':
      // Retail carController.PowerupsControlsP0 -> turboBoost(3): 2.0s Tier-3 Nitro (NOT 9s Super Golden!)
      applyKartBoost(kart, state.speedClass, 3, BOOST_CONFIG.tierLifeSec[3]);
      state.events.push({ type: 'boostTrigger', kartId: kart.id, tier: 3, source: 'item' });
      break;
    case 'greenMelon':
      spawnProjectile(state, kart, 'greenMelon', aimBackward, compiledTrack);
      break;
    case 'tripleMelon':
      kart.orbitMelons = 3;
      break;
    case 'pineapple':
      spawnProjectile(state, kart, 'pineapple', aimBackward, compiledTrack);
      break;
    case 'gelato':
      spawnProjectile(state, kart, 'gelato', true, compiledTrack);
      break;
    case 'loconut':
      spawnProjectile(state, kart, 'loconut', aimBackward, compiledTrack);
      break;
    case 'pumpking':
      spawnProjectile(state, kart, 'pumpking', false, compiledTrack);
      break;
    case 'tomato':
      kart.tomatoAmmoTimer = TOMATO_DURATION_SEC;
      kart.tomatoCooldownTicks = TOMATO_COOLDOWN_TICKS;
      spawnProjectile(state, kart, 'tomato', aimBackward, compiledTrack);
      break;
    case 'beetablokka':
      triggerBeetablokkaPulse(state, kart, callbacks);
      break;
  }
}

export function applyWeaponImpactToKart(
  state: SimState,
  victim: KartState,
  attackerId: number,
  kind: ProjectileKind | PowerupId,
  impactX: number,
  impactZ: number,
  callbacks: WeaponCallbacks
): boolean {
  if (!victim.alive || victim.battleEliminated || victim.respawnTimer > 0 || victim.cannonTimer > 0) {
    return false;
  }

  if (victim.godMode || victim.goldenTimer > 0 || victim.invulnTimer > 0) {
    return false;
  }

  // Beeta-Blokka Shield absorbs one hit completely!
  if (victim.shieldActive && kind !== 'pumpking') {
    victim.shieldActive = false;
    victim.invulnTimer = 0.6;
    state.events.push({
      type: 'shieldBlock',
      kartId: victim.id,
      x: victim.x,
      y: victim.y,
      z: victim.z,
    });
    return true;
  }

  // Orbiting melon intercepts non-AOE projectiles
  if (victim.orbitMelons > 0 && kind !== 'pumpking' && kind !== 'shockwave') {
    victim.orbitMelons--;
    victim.invulnTimer = 0.45;
    state.events.push({
      type: 'shieldBlock',
      kartId: victim.id,
      x: victim.x,
      y: victim.y,
      z: victim.z,
    });
    return true;
  }

  // Apply impact physics
  const dx = victim.x - impactX;
  const dz = victim.z - impactZ;
  const dist = Math.hypot(dx, dz) || 1;
  const knockX = dx / dist;
  const knockZ = dz / dist;

  victim.driftState = 'none';
  victim.driftChargeSec = 0;
  victim.driftTier = 0;
  victim.driftStallTimer = 0;
  victim.trickWindowTimer = 0;
  victim.trickAnimTimer = 0;
  victim.trickLandingBoostPending = false;
  victim.boostTimer = 0;
  victim.boostTier = 0;
  victim.ringChain = 0;

  const baseSpin = victim.isHuman ? BOOST_CONFIG.spinoutHumanSec : BOOST_CONFIG.spinoutCpuSec;
  if (kind === 'pumpking') {
    victim.squishTimer = Math.max(victim.squishTimer, 2.0);
    victim.spinoutTimer = Math.max(victim.spinoutTimer, victim.isHuman ? 0.85 : 1.15);
    victim.speedToMove *= 0.35;
    victim.gear = 0;
    victim.vx += knockX * 14;
    victim.vz += knockZ * 14;
  } else if (kind === 'pineapple' || kind === 'shockwave') {
    victim.spinoutTimer = Math.max(victim.spinoutTimer, victim.isHuman ? 1.25 : 1.6);
    victim.vy = Math.max(victim.vy, 9.0);
    victim.grounded = false;
    victim.speedToMove *= 0.25;
    victim.gear = 0;
    victim.vx += knockX * 18;
    victim.vz += knockZ * 18;
  } else {
    victim.spinoutTimer = Math.max(victim.spinoutTimer, baseSpin);
    victim.speedToMove *= 0.4;
    victim.gear = 0;
    victim.vx += knockX * 9;
    victim.vz += knockZ * 9;
  }

  victim.invulnTimer = Math.max(victim.invulnTimer, victim.spinoutTimer + 0.5);
  victim.hitFlashTimer = 0.45;

  state.events.push({
    type: 'itemHit',
    victimId: victim.id,
    attackerId,
    kind,
    x: victim.x,
    y: victim.y,
    z: victim.z,
  });

  callbacks.onWeaponHit?.(victim, attackerId, kind);
  return true;
}

export function stepKartWeapons(
  kart: KartState,
  input: InputFrame,
  state: SimState,
  compiledTrack: CompiledTrack | null,
  callbacks: WeaponCallbacks
): void {
  const inputDown = input.useItem || input.useItemHeld;
  const usePressed = inputDown && !kart.prevUseItemInput;
  const useReleased = !inputDown && kart.prevUseItemInput;

  // Update rapid-fire tomato clock
  if (kart.tomatoAmmoTimer > 0) {
    kart.tomatoAmmoTimer = Math.max(0, kart.tomatoAmmoTimer - SIM_DT);
  }
  if (kart.tomatoCooldownTicks > 0) {
    kart.tomatoCooldownTicks--;
  }

  if (!kart.alive || kart.battleEliminated || kart.respawnTimer > 0) {
    kart.prevUseItemInput = inputDown;
    return;
  }

  // 1. Item Roulette ticking + optional early lock
  if (kart.rouletteTimer > 0) {
    kart.rouletteTimer = Math.max(0, kart.rouletteTimer - SIM_DT);
    kart.rouletteDisplayItem =
      POWERUP_IDS[Math.floor((state.tick + kart.id * 3) / 4) % POWERUP_IDS.length];

    const earlyLock =
      usePressed && kart.rouletteTimer < ROULETTE_DURATION_SEC - BOOST_CONFIG.rouletteEarlyLockDelaySec;
    if (kart.rouletteTimer <= 0 || earlyLock) {
      const locked = kart.rouletteTargetItem ?? rollItemForRank(state, kart.rank);
      kart.heldItem = locked;
      kart.rouletteTimer = 0;
      kart.rouletteTargetItem = null;
      kart.rouletteDisplayItem = locked;
      state.events.push({ type: 'itemRouletteLock', kartId: kart.id, item: locked });
    }
    kart.prevUseItemInput = inputDown;
    return;
  }

  // 2. Trailing item release -> fire/drop
  if (kart.trailingItem !== null) {
    if (useReleased || !input.useItemHeld) {
      const itemToFire = kart.trailingItem;
      kart.trailingItem = null;
      activatePowerup(state, kart, itemToFire, input.aimBackward, compiledTrack, callbacks);
    }
    kart.prevUseItemInput = inputDown;
    return;
  }

  // 3. Held item activation or start trailing
  if (kart.heldItem !== null && usePressed) {
    const item = kart.heldItem;
    if (isPowerupTrailable(item) && input.useItemHeld && !input.useItem) {
      // Explicit hold-only enters trailing rear shield
      kart.trailingItem = item;
      kart.heldItem = null;
    } else if (isPowerupTrailable(item) && input.useItemHeld) {
      // Hold button down to trail behind kart until released!
      kart.trailingItem = item;
      kart.heldItem = null;
    } else {
      // Instant tap fires/activates immediately
      kart.heldItem = null;
      activatePowerup(state, kart, item, input.aimBackward, compiledTrack, callbacks);
    }
    kart.prevUseItemInput = inputDown;
    return;
  }

  // 4. Orbiting Triple Melon single-fire
  if (kart.orbitMelons > 0 && usePressed) {
    kart.orbitMelons--;
    spawnProjectile(state, kart, 'greenMelon', input.aimBackward, compiledTrack);
    state.events.push({ type: 'itemUse', kartId: kart.id, item: 'greenMelon' });
    kart.prevUseItemInput = inputDown;
    return;
  }

  // 5. Active Tomato Rapid-Fire Clock
  if (kart.tomatoAmmoTimer > 0 && inputDown && kart.tomatoCooldownTicks <= 0) {
    kart.tomatoCooldownTicks = TOMATO_COOLDOWN_TICKS;
    spawnProjectile(state, kart, 'tomato', input.aimBackward, compiledTrack);
    state.events.push({ type: 'itemUse', kartId: kart.id, item: 'tomato' });
  }

  kart.prevUseItemInput = inputDown;
}

export function stepProjectiles(
  state: SimState,
  compiledTrack: CompiledTrack | null,
  arena: ArenaDef | null,
  callbacks: WeaponCallbacks
): void {
  const projs = state.projectiles;

  for (let i = 0; i < projs.length; i++) {
    const p = projs[i];
    if (!p.active) continue;

    p.prevX = p.x;
    p.prevY = p.y;
    p.prevZ = p.z;
    p.lifeTicks--;
    if (p.armDelayTicks > 0) p.armDelayTicks--;

    if (p.kind === 'shockwave') {
      if (p.lifeTicks <= 0) p.active = false;
      continue;
    }

    if (p.lifeTicks <= 0) {
      if (p.kind === 'pineapple') {
        detonatePineapple(state, p, callbacks);
      } else {
        p.active = false;
      }
      continue;
    }

    // Specialized guidance per projectile kind
    if (p.kind === 'loconut' && p.targetKartId !== null) {
      const target = state.karts.find((k) => k.id === p.targetKartId && k.alive && !k.battleEliminated);
      if (target) {
        const dx = target.x - p.x;
        const dz = target.z - p.z;
        const dist = Math.hypot(dx, dz);
        const speed = Math.hypot(p.vx, p.vz) || 88;
        let desiredYaw = yawFromDir(dx, dz);

        // On tracks, follow spline centerline until close to target so it navigates turns!
        if (compiledTrack && dist > 26) {
          const lookS = (p.splineT + 18 / compiledTrack.totalLength) % 1;
          const sm = sampleSplineAtS(compiledTrack, lookS);
          desiredYaw = yawFromDir(sm.x - p.x, sm.z - p.z);
        }

        // Smooth slerp angular turn toward target
        const diff = wrapAngle(desiredYaw - p.yaw);
        const maxTurn = 4.6 * SIM_DT;
        p.yaw = wrapAngle(p.yaw + Math.max(-maxTurn, Math.min(maxTurn, diff)));
        const fwd = forwardFromYaw(p.yaw);
        p.vx = fwd.x * speed;
        p.vz = fwd.z * speed;
      }
    } else if (p.kind === 'pumpking' && compiledTrack) {
      // Rolling Pumpking Juggernaut tracks spline centerline smoothly
      const speed = Math.hypot(p.vx, p.vz) || 92;
      const lookS = (p.splineT + 20 / compiledTrack.totalLength) % 1;
      const sm = sampleSplineAtS(compiledTrack, lookS);
      const desiredYaw = yawFromDir(sm.x - p.x, sm.z - p.z);
      const diff = wrapAngle(desiredYaw - p.yaw);
      const maxTurn = 5.2 * SIM_DT;
      p.yaw = wrapAngle(p.yaw + Math.max(-maxTurn, Math.min(maxTurn, diff)));
      const fwd = forwardFromYaw(p.yaw);
      p.vx = fwd.x * speed;
      p.vz = fwd.z * speed;
    }

    // Integrate motion
    p.x += p.vx * SIM_DT;
    p.z += p.vz * SIM_DT;

    if (p.kind === 'pineapple' || p.kind === 'shard' || p.kind === 'bossHazard') {
      p.vy += GRAVITY * 2.4 * SIM_DT;
      p.y += p.vy * SIM_DT;
    }

    // Ground & wall collisions
    const wallRes = stepBounceProjectileWalls(
      p.x,
      p.z,
      p.vx,
      p.vz,
      p.radius,
      compiledTrack,
      arena,
      p.splineT
    );
    p.x = wallRes.x;
    p.z = wallRes.z;
    p.vx = wallRes.vx;
    p.vz = wallRes.vz;
    p.splineT = wallRes.s;
    if (p.kind === 'gelato' || p.kind === 'greenMelon' || p.kind === 'loconut' || p.kind === 'pumpking' || p.kind === 'tomato') {
      p.y = wallRes.y + (p.kind === 'pumpking' ? 1.5 : 0.7);
    } else if (p.y < wallRes.y + 0.6) {
      p.y = wallRes.y + 0.6;
      if (p.kind === 'pineapple') {
        // Uphill slopes can catch a rising lob immediately after throw; only count downward impacts as bounces
        if (p.vy > 0 && p.armDelayTicks > 0) {
          p.vy = Math.max(p.vy, 5.5);
        } else if (p.bouncesLeft > 0) {
          p.bouncesLeft--;
          p.vy = Math.max(4.0, Math.abs(p.vy) * 0.45);
          p.vx *= 0.65;
          p.vz *= 0.65;
        } else {
          detonatePineapple(state, p, callbacks);
          continue;
        }
      } else if (p.kind === 'shard') {
        p.active = false;
        continue;
      } else {
        p.vy = 0;
      }
    }

    if (Math.hypot(p.vx, p.vz) > 1) {
      p.yaw = yawFromDir(p.vx, p.vz);
    }

    if (wallRes.bounced) {
      if (p.kind === 'pineapple') {
        detonatePineapple(state, p, callbacks);
        continue;
      }
      if (p.bouncesLeft > 0) {
        p.bouncesLeft--;
      } else {
        p.active = false;
        continue;
      }
    }

    // Pumpking smashes rival traps/projectiles along its path!
    if (p.kind === 'pumpking') {
      for (let j = 0; j < projs.length; j++) {
        if (i === j) continue;
        const other = projs[j];
        if (!other.active || other.kind === 'pumpking' || other.kind === 'shockwave') continue;
        if (Math.hypot(other.x - p.x, other.z - p.z) <= p.radius + other.radius) {
          other.active = false;
        }
      }
    }

    // Check collisions with karts (and rear trailing shields FIRST)
    for (let kIdx = 0; kIdx < state.karts.length; kIdx++) {
      const kart = state.karts[kIdx];
      if (!kart.alive || kart.battleEliminated || kart.respawnTimer > 0 || kart.cannonTimer > 0) {
        continue;
      }
      if (p.ownerKartId === kart.id && p.armDelayTicks > 0) continue;
      if (Math.abs(kart.y - p.y) > 3.2) continue;

      // 1. Rear trailing shield check
      if (kart.trailingItem !== null && p.kind !== 'pumpking') {
        const fwd = forwardFromYaw(kart.yaw);
        const trailX = kart.x - fwd.x * 2.15;
        const trailZ = kart.z - fwd.z * 2.15;
        if (Math.hypot(p.x - trailX, p.z - trailZ) <= p.radius + 1.45) {
          const consumedTrail = kart.trailingItem;
          kart.trailingItem = null;
          if (consumedTrail === 'pineapple' || p.kind === 'pineapple') {
            detonatePineapple(state, p, callbacks);
          } else {
            p.active = false;
          }
          state.events.push({
            type: 'shieldBlock',
            kartId: kart.id,
            x: trailX,
            y: kart.y + 0.6,
            z: trailZ,
          });
          break;
        }
      }

      // 2. Direct kart body hit
      const hitDist = p.radius + KART_RADIUS;
      if (Math.hypot(p.x - kart.x, p.z - kart.z) <= hitDist) {
        if (p.kind === 'pineapple') {
          detonatePineapple(state, p, callbacks);
          break;
        }

        applyWeaponImpactToKart(state, kart, p.ownerKartId, p.kind, p.x, p.z, callbacks);

        if (p.kind !== 'pumpking') {
          p.active = false;
          break;
        }
      }
    }

    if (!p.active) continue;

    // Check collision with mission enemies
    for (let eIdx = 0; eIdx < state.pickups.length; eIdx++) {
      const pk = state.pickups[eIdx];
      if (!pk.active || pk.kind !== 'enemy') continue;
      if (Math.hypot(p.x - pk.x, p.z - pk.z) <= p.radius + pk.radius) {
        callbacks.onEnemyHit?.(pk.id, p.ownerKartId);
        if (p.kind === 'pineapple') {
          detonatePineapple(state, p, callbacks);
        } else if (p.kind !== 'pumpking') {
          p.active = false;
        }
        break;
      }
    }

    if (!p.active) continue;

    // Check collision with mission boss
    if (
      state.bossHp > 0 &&
      p.ownerKartId >= 0 &&
      p.kind !== 'bossHazard' &&
      Math.hypot(p.x - state.bossX, p.z - state.bossZ) <= p.radius + 3.2
    ) {
      callbacks.onBossHit?.(p.ownerKartId);
      if (p.kind === 'pineapple') {
        detonatePineapple(state, p, callbacks);
      } else if (p.kind !== 'pumpking') {
        p.active = false;
      }
    }
  }

  // Compact inactive projectiles to keep list tight and leak-free
  if (projs.length > 0) {
    let write = 0;
    for (let i = 0; i < projs.length; i++) {
      if (projs[i].active) {
        projs[write++] = projs[i];
      }
    }
    projs.length = write;
  }
}

export interface TrackPickupQuotas {
  ringQuota?: number;
  goldenShroomQuota?: number;
}

export function stepTrackPickups(state: SimState, quotas: TrackPickupQuotas = {}): void {
  const pickups = state.pickups;
  const karts = state.karts;
  const ringQuota = quotas.ringQuota ?? 20;
  const goldenShroomQuota = quotas.goldenShroomQuota ?? 4;

  for (let i = 0; i < pickups.length; i++) {
    const pk = pickups[i];

    // Respawn countdown for inactive boxes / rings
    if (!pk.active) {
      if (pk.respawnTicks > 0) {
        pk.respawnTicks--;
        if (pk.respawnTicks === 0) {
          pk.active = true;
          pk.collected = false;
        }
      }
      continue;
    }

    // Only handle race/arena standard pickups here (mission & relic handled in mission.ts / battle.ts)
    if (pk.kind !== 'itemBox' && pk.kind !== 'ring' && pk.kind !== 'goldenShroom') {
      continue;
    }

    const collectDist = pk.radius + KART_RADIUS;
    const collectDistSq = collectDist * collectDist;

    for (let kIdx = 0; kIdx < karts.length; kIdx++) {
      const kart = karts[kIdx];
      if (!kart.alive || kart.battleEliminated || kart.respawnTimer > 0 || kart.cannonTimer > 0) {
        continue;
      }
      if (Math.abs(kart.y - pk.y) > 3.0) continue;

      const dx = kart.x - pk.x;
      const dz = kart.z - pk.z;
      if (dx * dx + dz * dz > collectDistSq) continue;

      if (pk.kind === 'itemBox') {
        pk.active = false;
        pk.respawnTicks = ITEM_BOX_RESPAWN_TICKS;

        if (
          kart.heldItem === null &&
          kart.rouletteTimer <= 0 &&
          kart.trailingItem === null &&
          kart.orbitMelons === 0
        ) {
          kart.rouletteTimer = ROULETTE_DURATION_SEC;
          kart.rouletteTargetItem = rollItemForRank(state, kart.rank);
          kart.rouletteDisplayItem = POWERUP_IDS[0];
          state.events.push({ type: 'itemRouletteStart', kartId: kart.id });
        }
        break;
      }

      if (pk.kind === 'ring') {
        pk.active = false;
        pk.collected = true;
        pk.respawnTicks = RING_RESPAWN_TICKS;

        kart.rings++;
        kart.ringChain++;

        // Retail groundCoin -> RingGet: NO per-ring boostTimer chaining!
        // Grant a subtle instant speed nudge capped gently near cruising top speed.
        const maxRef = computeKartBaseMaxSpeedToMove(state.speedClass, 5) * 1.03;
        if (kart.speedToMove < maxRef) {
          kart.speedToMove = Math.min(maxRef, kart.speedToMove + BOOST_CONFIG.ringSpeedBump);
        }

        state.events.push({
          type: 'ringCollect',
          kartId: kart.id,
          count: kart.rings,
          chain: kart.ringChain,
        });

        // Retail Goal_RingGet: hitting track ringQuota grants a 1.0s Tier-1 turbo boost!
        if (ringQuota > 0 && kart.rings === ringQuota) {
          applyKartBoost(kart, state.speedClass, 1, BOOST_CONFIG.ringGoalBoostSec);
          state.events.push({
            type: 'boostTrigger',
            kartId: kart.id,
            tier: 1,
            source: 'ring',
          });
        }

        // 6-Ring Chain grants bonus roulette item (or brief Tier-1 mini-boost if armed)
        if (kart.ringChain >= RING_CHAIN_POWERUP_THRESHOLD) {
          kart.ringChain = 0;
          state.events.push({ type: 'ringChainBonus', kartId: kart.id });
          if (
            kart.heldItem === null &&
            kart.rouletteTimer <= 0 &&
            kart.trailingItem === null
          ) {
            kart.rouletteTimer = ROULETTE_DURATION_SEC * 0.65;
            kart.rouletteTargetItem = rollItemForRank(state, kart.rank);
            state.events.push({ type: 'itemRouletteStart', kartId: kart.id });
          } else {
            applyKartBoost(kart, state.speedClass, 1, BOOST_CONFIG.ringChainFallbackBoostSec);
            state.events.push({
              type: 'boostTrigger',
              kartId: kart.id,
              tier: 1,
              source: 'ring',
            });
          }
        }
        break;
      }

      if (pk.kind === 'goldenShroom') {
        pk.active = false;
        pk.collected = true;
        pk.respawnTicks = 0;

        kart.goldenShrooms++;
        const reachedGoal =
          goldenShroomQuota > 0 && kart.goldenShrooms === goldenShroomQuota;

        state.events.push({
          type: 'goldenShroomCollect',
          kartId: kart.id,
          count: kart.goldenShrooms,
        });

        if (reachedGoal) {
          // Retail goldenShroom.OnTriggerEnter -> SuperGolden() on reaching Golden Shroom goal!
          kart.goldenTimer = GOLDEN_BOOST_LIFE_SEC;
          applyKartBoost(kart, state.speedClass, 2, BOOST_CONFIG.goldenInitialBurstSec);
          state.events.push({
            type: 'boostTrigger',
            kartId: kart.id,
            tier: 3,
            source: 'golden',
          });
        } else {
          // Individual Golden Shroom before completing the quota: crisp Tier-1 pickup burst
          applyKartBoost(kart, state.speedClass, 1, BOOST_CONFIG.shroomSingleBoostSec);
          state.events.push({
            type: 'boostTrigger',
            kartId: kart.id,
            tier: 1,
            source: 'shroom',
          });
        }
        break;
      }
    }
  }
}

export function spawnHazardProjectile(
  state: SimState,
  kind: 'shard' | 'bossHazard',
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  radius = 1.4
): PowerupEntity {
  const entity: PowerupEntity = {
    id: state.nextEntityId++,
    kind,
    ownerKartId: -1,
    x,
    y,
    z,
    prevX: x,
    prevY: y,
    prevZ: z,
    vx,
    vy,
    vz,
    yaw: yawFromDir(vx, vz),
    radius,
    bouncesLeft: 0,
    lifeTicks: 240,
    armDelayTicks: 0,
    targetKartId: null,
    splineT: 0,
    active: true,
  };
  state.projectiles.push(entity);
  return entity;
}

/**
 * Deterministically tracks approaching homing Locos, Pumpkings, or fast rear-closing
 * projectiles threatening each kart so the HUD can surface a crisp Mario Kart-style
 * danger lock-on alert in time for rear-trailed shields or dodges.
 */
export function updateIncomingThreats(state: SimState): void {
  const karts = state.karts;
  const projs = state.projectiles;

  for (let kIdx = 0; kIdx < karts.length; kIdx++) {
    const kart = karts[kIdx];
    kart.incomingThreat = null;

    if (
      !kart.alive ||
      kart.battleEliminated ||
      kart.respawnTimer > 0 ||
      kart.cannonTimer > 0 ||
      kart.goldenTimer > 0
    ) {
      continue;
    }

    const fwd = forwardFromYaw(kart.yaw);
    const right = rightFromYaw(kart.yaw);
    let bestThreat: IncomingThreatInfo | null = null;
    let bestScore = -1;

    for (let pIdx = 0; pIdx < projs.length; pIdx++) {
      const p = projs[pIdx];
      if (!p.active || p.kind === 'shockwave' || p.kind === 'gelato') continue;
      if (p.ownerKartId === kart.id && p.armDelayTicks > 0) continue;
      if (Math.abs(kart.y - p.y) > 8.5) continue;

      const toKartX = kart.x - p.x;
      const toKartZ = kart.z - p.z;
      const dist = Math.hypot(toKartX, toKartZ);
      if (dist < 0.25 || dist > 56) continue;

      const dirToKartX = toKartX / dist;
      const dirToKartZ = toKartZ / dist;
      const relVx = p.vx - kart.vx;
      const relVz = p.vz - kart.vz;
      const closingSpeed = relVx * dirToKartX + relVz * dirToKartZ;

      // Positive behindDot means projectile is BEHIND kart (kart forward aligns with proj->kart)
      const behindDot = dirToKartX * fwd.x + dirToKartZ * fwd.z;
      // Signed lateral position of projectile relative to kart's right vector
      const projRelX = p.x - kart.x;
      const projRelZ = p.z - kart.z;
      const lateralOffset = projRelX * right.x + projRelZ * right.z;

      let isThreat = false;
      let priorityBoost = 0;

      if (p.kind === 'loconut' && p.targetKartId === kart.id) {
        // Homing Loconut actively locked onto this kart!
        if (dist <= 54) {
          isThreat = true;
          priorityBoost = 0.25;
        }
      } else if (p.kind === 'pumpking') {
        // Giant Pumpking Juggernaut rumbling up from behind!
        if (dist <= 48 && behindDot > 0.1 && closingSpeed > 3.5 && Math.abs(lateralOffset) <= 12) {
          isThreat = true;
          priorityBoost = 0.2;
        }
      } else if (
        p.kind === 'greenMelon' ||
        p.kind === 'pineapple' ||
        p.kind === 'tomato' ||
        p.kind === 'loconut' ||
        p.kind === 'bossHazard'
      ) {
        // Fast rear-closing projectile aligned with our rear corridor
        if (dist <= 40 && behindDot > 0.35 && closingSpeed > 10.0) {
          const relSpeedSq = relVx * relVx + relVz * relVz;
          if (relSpeedSq > 1) {
            const tClosest = Math.max(
              0,
              Math.min(2.5, (toKartX * relVx + toKartZ * relVz) / relSpeedSq)
            );
            const missX = toKartX - relVx * tClosest;
            const missZ = toKartZ - relVz * tClosest;
            const missDist = Math.hypot(missX, missZ);
            if (missDist <= p.radius + KART_RADIUS + 4.5) {
              isThreat = true;
            }
          }
        }
      }

      if (!isThreat) continue;

      const tti = closingSpeed > 1 ? dist / closingSpeed : dist / 28;
      const distNorm = Math.max(0, Math.min(1, 1 - dist / 52));
      const ttiNorm = Math.max(0, Math.min(1, 1 - tti / 2.2));
      const urgency = Math.max(0.12, Math.min(1, Math.max(distNorm, ttiNorm)));
      const score = urgency + priorityBoost;

      if (score > bestScore) {
        bestScore = score;
        bestThreat = {
          projectileId: p.id,
          kind: p.kind,
          distance: Math.round(dist * 10) / 10,
          closingSpeed: Math.round(Math.max(0, closingSpeed) * 10) / 10,
          urgency: Math.round(urgency * 100) / 100,
          lateralOffset: Math.round(lateralOffset * 10) / 10,
        };
      }
    }

    kart.incomingThreat = bestThreat;
  }
}

/**
 * Debug / Playtest helper: spawns a live homing or rear-closing threat projectile
 * ~26m behind the target kart so threat warning UI & shield blocks can be verified live.
 */
export function spawnDebugIncomingThreat(
  state: SimState,
  targetKartSlot = 0,
  kind: 'loconut' | 'pumpking' | 'greenMelon' = 'loconut'
): PowerupEntity | null {
  const target = state.karts[targetKartSlot];
  if (!target || !target.alive || target.battleEliminated) return null;

  const fwd = forwardFromYaw(target.yaw);
  const spawnDist = 26;
  const x = target.x - fwd.x * spawnDist;
  const y = target.y + (kind === 'pumpking' ? 1.5 : 0.7);
  const z = target.z - fwd.z * spawnDist;
  const speed = Math.max(82, Math.abs(target.forwardSpeed) + 28);

  const proj: PowerupEntity = {
    id: state.nextEntityId++,
    kind,
    ownerKartId: -1,
    x,
    y,
    z,
    prevX: x,
    prevY: y,
    prevZ: z,
    vx: fwd.x * speed,
    vy: 0,
    vz: fwd.z * speed,
    yaw: target.yaw,
    radius: kind === 'pumpking' ? 2.6 : 1.15,
    bouncesLeft: kind === 'pumpking' ? 12 : 3,
    lifeTicks: 300,
    armDelayTicks: 0,
    targetKartId: kind === 'loconut' ? target.id : null,
    splineT: target.splineT,
    active: true,
  };

  state.projectiles.push(proj);
  updateIncomingThreats(state);
  return proj;
}
