// ============================================================================
// BATTLE MANIA (Elimination 3-HP, Relic Keep-Away, Power-Glove KO)
// ============================================================================

import {
  SIM_DT,
  type ArenaDef,
  type BattleModeType,
  type InputFrame,
  type KartState,
  type PickupEntity,
  type SimState,
} from '../contracts/index.js';
import { forwardFromYaw, wrapAngle, yawFromDir } from '../contracts/splineMath.js';
import { KART_RADIUS } from './collision.js';

export const BATTLE_START_HP = 3;
export const RELIC_WIN_SCORE = 60; // 30 seconds held (1 pt per 30 ticks)
export const BATTLE_MAX_TICKS = 60 * 120; // 2-minute round cap
export const GLOVE_ENERGY_COST = 25;
export const GLOVE_COOLDOWN_TICKS = 24;
export const GLOVE_PUNCH_TICKS = 10;
export const GLOVE_RANGE = 5.6;

export function initBattleEntities(
  state: SimState,
  arena: ArenaDef,
  battleMode: BattleModeType
): void {
  // Initialize kart battle stats
  for (let i = 0; i < state.karts.length; i++) {
    const k = state.karts[i];
    k.hp = BATTLE_START_HP;
    k.maxHp = BATTLE_START_HP;
    k.battleScore = 0;
    k.hasRelic = false;
    k.relicHoldTicks = 0;
    k.gloveEnergy = 100;
    k.gloveCooldownTicks = 0;
    k.glovePunchTicks = 0;
    k.battleEliminated = false;
    k.alive = true;
  }

  // Spawn arena item pads
  for (let i = 0; i < arena.itemPadCoords.length; i++) {
    const pt = arena.itemPadCoords[i];
    const box: PickupEntity = {
      id: state.nextEntityId++,
      kind: 'itemBox',
      x: pt.x,
      y: pt.y + 0.8,
      z: pt.z,
      s: 0,
      lateralNorm: 0,
      radius: 1.5,
      respawnTicks: 0,
      active: true,
      collected: false,
      hp: 1,
      yaw: 0,
    };
    state.pickups.push(box);
  }

  // Spawn center Relic pickup in Relic Keep-Away mode
  if (battleMode === 'relic') {
    state.pickups.push({
      id: state.nextEntityId++,
      kind: 'relic',
      x: 0,
      y: 1.1,
      z: 0,
      s: 0,
      lateralNorm: 0,
      radius: 1.8,
      respawnTicks: 0,
      active: true,
      collected: false,
      hp: 1,
      yaw: 0,
    });
  }
}

function dropRelicAt(state: SimState, x: number, y: number, z: number): void {
  let relic = state.pickups.find((p) => p.kind === 'relic');
  if (!relic) {
    relic = {
      id: state.nextEntityId++,
      kind: 'relic',
      x,
      y: y + 1.0,
      z,
      s: 0,
      lateralNorm: 0,
      radius: 1.8,
      respawnTicks: 0,
      active: true,
      collected: false,
      hp: 1,
      yaw: 0,
    };
    state.pickups.push(relic);
  } else {
    relic.x = x;
    relic.y = y + 1.0;
    relic.z = z;
    relic.active = true;
    relic.collected = false;
  }
}

export function handleBattleWeaponHit(
  state: SimState,
  victim: KartState,
  attackerId: number
): void {
  if (state.mode !== 'battle' || state.phase !== 'racing') return;
  if (!victim.alive || victim.battleEliminated || victim.godMode) return;

  const attacker = state.karts.find((k) => k.id === attackerId) ?? null;

  if (state.battleMode === 'relic') {
    if (victim.hasRelic) {
      victim.hasRelic = false;
      if (attacker && attacker.id !== victim.id && attacker.alive && !attacker.battleEliminated) {
        attacker.hasRelic = true;
        attacker.invulnTimer = 1.1;
        state.events.push({
          type: 'relicSteal',
          thiefId: attacker.id,
          prevHolderId: victim.id,
        });
      } else {
        dropRelicAt(state, victim.x, victim.y, victim.z);
      }
    }
    return;
  }

  // Elimination & GloveKO HP loss
  victim.hp = Math.max(0, victim.hp - 1);
  state.events.push({
    type: 'battleHit',
    victimId: victim.id,
    attackerId,
    remainingHp: victim.hp,
  });

  if (victim.hp <= 0) {
    victim.battleEliminated = true;
    victim.alive = false;
    if (attacker && attacker.id !== victim.id) {
      attacker.battleScore += 1;
    }
    state.events.push({
      type: 'battleKO',
      victimId: victim.id,
      attackerId,
    });
  }
}

export function handleBattleKartCollision(
  state: SimState,
  a: KartState,
  b: KartState
): void {
  if (state.mode !== 'battle' || state.battleMode !== 'relic' || state.phase !== 'racing') {
    return;
  }

  if (a.hasRelic && !b.hasRelic && a.invulnTimer <= 0 && !a.godMode) {
    a.hasRelic = false;
    b.hasRelic = true;
    b.invulnTimer = 1.25;
    a.invulnTimer = 0.6;
    state.events.push({
      type: 'relicSteal',
      thiefId: b.id,
      prevHolderId: a.id,
    });
  } else if (b.hasRelic && !a.hasRelic && b.invulnTimer <= 0 && !b.godMode) {
    b.hasRelic = false;
    a.hasRelic = true;
    a.invulnTimer = 1.25;
    b.invulnTimer = 0.6;
    state.events.push({
      type: 'relicSteal',
      thiefId: a.id,
      prevHolderId: b.id,
    });
  }
}

export function stepBattleGlovePunch(
  state: SimState,
  kart: KartState,
  input: InputFrame
): void {
  if (state.mode !== 'battle' || state.battleMode !== 'gloveKO') return;

  if (kart.gloveCooldownTicks > 0) kart.gloveCooldownTicks--;
  if (kart.glovePunchTicks > 0) kart.glovePunchTicks--;
  kart.gloveEnergy = Math.min(100, kart.gloveEnergy + 22 * SIM_DT);

  if (!kart.alive || kart.battleEliminated || state.phase !== 'racing') return;

  const punchPressed = (input.useItem || input.useItemHeld) && !kart.prevUseItemInput;
  const handsFree =
    kart.heldItem === null &&
    kart.trailingItem === null &&
    kart.orbitMelons === 0 &&
    kart.tomatoAmmoTimer <= 0;

  if (
    punchPressed &&
    handsFree &&
    kart.gloveCooldownTicks <= 0 &&
    kart.gloveEnergy >= GLOVE_ENERGY_COST
  ) {
    kart.gloveEnergy -= GLOVE_ENERGY_COST;
    kart.gloveCooldownTicks = GLOVE_COOLDOWN_TICKS;
    kart.glovePunchTicks = GLOVE_PUNCH_TICKS;

    // Short forward lunge impulse
    const fwd = forwardFromYaw(kart.yaw);
    kart.vx += fwd.x * 11;
    kart.vz += fwd.z * 11;

    let hitAny = false;
    for (let i = 0; i < state.karts.length; i++) {
      const target = state.karts[i];
      if (
        target.id === kart.id ||
        !target.alive ||
        target.battleEliminated ||
        target.invulnTimer > 0 ||
        target.goldenTimer > 0 ||
        target.godMode
      ) {
        continue;
      }

      const dx = target.x - kart.x;
      const dz = target.z - kart.z;
      const dist = Math.hypot(dx, dz);
      if (dist > GLOVE_RANGE) continue;

      const aimErr = Math.abs(wrapAngle(yawFromDir(dx, dz) - kart.yaw));
      if (aimErr > 0.85) continue;

      // Connected Power-Glove KO punch!
      hitAny = true;
      const nx = dist > 1e-4 ? dx / dist : fwd.x;
      const nz = dist > 1e-4 ? dz / dist : fwd.z;
      target.vx += nx * 28;
      target.vz += nz * 28;
      target.vy = Math.max(target.vy, 7.5);
      target.grounded = false;
      target.spinoutTimer = Math.max(target.spinoutTimer, 0.9);
      target.invulnTimer = 1.2;
      target.hitFlashTimer = 0.4;
      kart.battleScore += 1;

      handleBattleWeaponHit(state, target, kart.id);
    }

    state.events.push({ type: 'glovePunch', kartId: kart.id, hit: hitAny });
  }
}

export function stepBattleMode(state: SimState): void {
  if (state.mode !== 'battle' || state.phase !== 'racing') return;

  // 1. Relic pickup & hold scoring
  if (state.battleMode === 'relic') {
    const relic = state.pickups.find((p) => p.kind === 'relic' && p.active);
    if (relic) {
      relic.yaw = wrapAngle(relic.yaw + 2.5 * SIM_DT);
      const grabR = relic.radius + KART_RADIUS;
      for (let i = 0; i < state.karts.length; i++) {
        const k = state.karts[i];
        if (!k.alive || k.battleEliminated) continue;
        if (Math.hypot(k.x - relic.x, k.z - relic.z) <= grabR) {
          relic.active = false;
          relic.collected = true;
          k.hasRelic = true;
          k.invulnTimer = 1.0;
          state.events.push({
            type: 'relicSteal',
            thiefId: k.id,
            prevHolderId: null,
          });
          break;
        }
      }
    }

    for (let i = 0; i < state.karts.length; i++) {
      const k = state.karts[i];
      if (!k.alive || k.battleEliminated || !k.hasRelic) continue;
      k.relicHoldTicks++;
      if (k.relicHoldTicks % 30 === 0) {
        k.battleScore++;
      }
    }
  }

  // 2. Sort Battle Rankings
  const sorted = [...state.karts].sort((a, b) => {
    if (state.battleMode === 'relic') {
      if (b.battleScore !== a.battleScore) return b.battleScore - a.battleScore;
      if (a.hasRelic !== b.hasRelic) return a.hasRelic ? -1 : 1;
      return a.slot - b.slot;
    }
    const aAlive = a.alive && !a.battleEliminated;
    const bAlive = b.alive && !b.battleEliminated;
    if (aAlive !== bAlive) return aAlive ? -1 : 1;
    if (b.hp !== a.hp) return b.hp - a.hp;
    if (b.battleScore !== a.battleScore) return b.battleScore - a.battleScore;
    return a.slot - b.slot;
  });

  for (let i = 0; i < sorted.length; i++) {
    sorted[i].rank = i + 1;
  }

  // 3. Check Win / Round End Conditions
  let roundOver = false;
  if (state.battleMode === 'relic') {
    if (sorted[0] && sorted[0].battleScore >= RELIC_WIN_SCORE) {
      roundOver = true;
    } else if (state.raceTicks >= BATTLE_MAX_TICKS) {
      roundOver = true;
    }
  } else {
    const aliveKarts = state.karts.filter((k) => k.alive && !k.battleEliminated);
    const humans = state.karts.filter((k) => k.isHuman);
    const aliveHumans = humans.filter((k) => k.alive && !k.battleEliminated);

    if (aliveKarts.length <= 1) {
      roundOver = true;
    } else if (humans.length === 1 && aliveHumans.length === 0) {
      // Single-player eliminated: conclude match cleanly
      roundOver = true;
    } else if (state.raceTicks >= BATTLE_MAX_TICKS) {
      roundOver = true;
    }
  }

  if (roundOver) {
    state.phase = 'finished';
    state.winnerKartId = sorted[0]?.id ?? null;
    const finishSec = Math.max(SIM_DT, state.raceTicks * SIM_DT);
    for (let i = 0; i < sorted.length; i++) {
      sorted[i].finished = true;
      sorted[i].finishTimeSec = finishSec;
    }
  }
}
