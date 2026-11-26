// ============================================================================
// MISSION MANIA (All 8 MissionTypes: gates, driftgates, jewels, driftboosts,
// enemies, avoidShards, race, bossFight) + Timer & Medal Grading
// ============================================================================

import {
  SIM_DT,
  SIM_HZ,
  type ArenaDef,
  type KartState,
  type MissionDef,
  type PickupEntity,
  type SimEvent,
  type SimState,
  type TrackDef,
  type TrophyRank,
} from '../contracts/index.js';
import {
  splinePointWorldPos,
  wrapAngle,
  yawFromDir,
  type CompiledTrack,
} from '../contracts/splineMath.js';
import { KART_RADIUS } from './collision.js';
import { nextRange } from './prng.js';
import { spawnHazardProjectile } from './weapons.js';

export function computeMissionMedal(
  elapsedSec: number,
  medalTimes: MissionDef['medalTimesSec']
): TrophyRank {
  if (elapsedSec <= medalTimes.master) return 'master';
  if (elapsedSec <= medalTimes.gold) return 'gold';
  if (elapsedSec <= medalTimes.silver) return 'silver';
  if (elapsedSec <= medalTimes.bronze) return 'bronze';
  return 'bronze';
}

export function initMissionEntities(
  state: SimState,
  mission: MissionDef,
  track: TrackDef | null,
  compiledTrack: CompiledTrack | null,
  arena: ArenaDef | null
): void {
  state.missionId = mission.id;
  state.missionType = mission.missionType;
  state.missionProgress = 0;
  state.missionTarget = Math.max(1, mission.targetCount);
  state.missionTimeLeftTicks = Math.max(60, Math.round(mission.timeLimitSec * SIM_HZ));
  state.missionSucceeded = false;
  state.missionFailed = false;
  state.missionMedal = 'none';

  const p1 = state.karts[0];
  if (p1) {
    const startHp = mission.missionType === 'bossFight' || mission.missionType === 'avoidShards' ? 5 : 3;
    p1.hp = startHp;
    p1.maxHp = startHp;
  }

  const mType = mission.missionType;

  // 1. Gates / Drift Gates
  if (mType === 'gates' || mType === 'driftgates') {
    const featureKind = mType === 'gates' ? 'gate' : 'driftGate';
    const existing = track?.features.filter((f) => f.kind === featureKind) ?? [];

    if (compiledTrack && existing.length >= mission.targetCount) {
      for (let i = 0; i < mission.targetCount; i++) {
        const f = existing[i];
        const pos = splinePointWorldPos(compiledTrack, f.s, f.lateralNorm);
        state.pickups.push({
          id: state.nextEntityId++,
          kind: featureKind,
          x: pos.x,
          y: pos.y + 1.0,
          z: pos.z,
          s: f.s,
          lateralNorm: f.lateralNorm,
          radius: f.radius ?? 6.5,
          respawnTicks: 0,
          active: true,
          collected: false,
          hp: 1,
          yaw: pos.yaw,
        });
      }
    } else if (compiledTrack) {
      for (let i = 0; i < mission.targetCount; i++) {
        const s = ((i + 0.6) / (mission.targetCount + 0.5)) % 1;
        const latNorm = (i % 2 === 0 ? 1 : -1) * 0.25;
        const pos = splinePointWorldPos(compiledTrack, s, latNorm);
        state.pickups.push({
          id: state.nextEntityId++,
          kind: featureKind,
          x: pos.x,
          y: pos.y + 1.0,
          z: pos.z,
          s,
          lateralNorm: latNorm,
          radius: 6.5,
          respawnTicks: 0,
          active: true,
          collected: false,
          hp: 1,
          yaw: pos.yaw,
        });
      }
    } else if (arena) {
      const r = arena.halfSize * 0.58;
      for (let i = 0; i < mission.targetCount; i++) {
        const ang = (i / mission.targetCount) * Math.PI * 2;
        state.pickups.push({
          id: state.nextEntityId++,
          kind: featureKind,
          x: Math.cos(ang) * r,
          y: 1.0,
          z: Math.sin(ang) * r,
          s: 0,
          lateralNorm: 0,
          radius: 6.5,
          respawnTicks: 0,
          active: true,
          collected: false,
          hp: 1,
          yaw: ang + Math.PI * 0.5,
        });
      }
    }
    return;
  }

  // 2. Jewels
  if (mType === 'jewels') {
    const existing = track?.features.filter((f) => f.kind === 'jewel') ?? [];
    if (compiledTrack && existing.length >= mission.targetCount) {
      for (let i = 0; i < mission.targetCount; i++) {
        const f = existing[i];
        const pos = splinePointWorldPos(compiledTrack, f.s, f.lateralNorm);
        state.pickups.push({
          id: state.nextEntityId++,
          kind: 'jewel',
          x: pos.x,
          y: pos.y + 0.9,
          z: pos.z,
          s: f.s,
          lateralNorm: f.lateralNorm,
          radius: f.radius ?? 2.4,
          respawnTicks: 0,
          active: true,
          collected: false,
          hp: 1,
          yaw: 0,
        });
      }
    } else if (compiledTrack) {
      for (let i = 0; i < mission.targetCount; i++) {
        const s = ((i + 0.4) / mission.targetCount) % 1;
        const latNorm = Math.sin(i * 1.7) * 0.55;
        const pos = splinePointWorldPos(compiledTrack, s, latNorm);
        state.pickups.push({
          id: state.nextEntityId++,
          kind: 'jewel',
          x: pos.x,
          y: pos.y + 0.9,
          z: pos.z,
          s,
          lateralNorm: latNorm,
          radius: 2.4,
          respawnTicks: 0,
          active: true,
          collected: false,
          hp: 1,
          yaw: 0,
        });
      }
    } else if (arena) {
      const r = arena.halfSize * 0.62;
      for (let i = 0; i < mission.targetCount; i++) {
        const ang = (i / mission.targetCount) * Math.PI * 2;
        const dist = i % 2 === 0 ? r : r * 0.48;
        state.pickups.push({
          id: state.nextEntityId++,
          kind: 'jewel',
          x: Math.cos(ang) * dist,
          y: 0.9,
          z: Math.sin(ang) * dist,
          s: 0,
          lateralNorm: 0,
          radius: 2.4,
          respawnTicks: 0,
          active: true,
          collected: false,
          hp: 1,
          yaw: 0,
        });
      }
    }
    return;
  }

  // 3. Enemies
  if (mType === 'enemies') {
    const existing = track?.features.filter((f) => f.kind === 'enemy') ?? [];
    if (compiledTrack && existing.length >= mission.targetCount) {
      for (let i = 0; i < mission.targetCount; i++) {
        const f = existing[i];
        const pos = splinePointWorldPos(compiledTrack, f.s, f.lateralNorm);
        state.pickups.push({
          id: state.nextEntityId++,
          kind: 'enemy',
          x: pos.x,
          y: pos.y + 0.8,
          z: pos.z,
          s: f.s,
          lateralNorm: f.lateralNorm,
          radius: f.radius ?? 2.3,
          respawnTicks: 0,
          active: true,
          collected: false,
          hp: 1,
          yaw: pos.yaw,
        });
      }
    } else if (compiledTrack) {
      for (let i = 0; i < mission.targetCount; i++) {
        const s = ((i + 0.5) / mission.targetCount) % 1;
        const latNorm = (i % 3 - 1) * 0.4;
        const pos = splinePointWorldPos(compiledTrack, s, latNorm);
        state.pickups.push({
          id: state.nextEntityId++,
          kind: 'enemy',
          x: pos.x,
          y: pos.y + 0.8,
          z: pos.z,
          s,
          lateralNorm: latNorm,
          radius: 2.3,
          respawnTicks: 0,
          active: true,
          collected: false,
          hp: 1,
          yaw: pos.yaw,
        });
      }
    } else if (arena) {
      const r = arena.halfSize * 0.52;
      for (let i = 0; i < mission.targetCount; i++) {
        const ang = (i / mission.targetCount) * Math.PI * 2;
        state.pickups.push({
          id: state.nextEntityId++,
          kind: 'enemy',
          x: Math.cos(ang) * r,
          y: 0.8,
          z: Math.sin(ang) * r,
          s: 0,
          lateralNorm: 0,
          radius: 2.3,
          respawnTicks: 0,
          active: true,
          collected: false,
          hp: 1,
          yaw: ang,
        });
      }
    }
    // Also spawn arena item boxes if in arena so player has weapons
    if (arena) {
      for (let i = 0; i < arena.itemPadCoords.length; i++) {
        const pt = arena.itemPadCoords[i];
        state.pickups.push({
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
        });
      }
    }
    return;
  }

  // 4. Boss Fight
  if (mType === 'bossFight') {
    const bossHp = mission.bossHp ?? Math.max(3, mission.targetCount);
    state.bossHp = bossHp;
    state.bossMaxHp = bossHp;
    state.missionTarget = bossHp;
    state.bossX = 0;
    state.bossY = 1.5;
    state.bossZ = 0;
    state.bossYaw = 0;

    if (arena) {
      for (let i = 0; i < arena.itemPadCoords.length; i++) {
        const pt = arena.itemPadCoords[i];
        state.pickups.push({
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
        });
      }
    }
    return;
  }

  // 5. Avoid Shards
  if (mType === 'avoidShards') {
    state.missionTarget = Math.max(1, Math.round(mission.timeLimitSec));
    return;
  }

  // 6. Race Mission
  if (mType === 'race') {
    state.missionTarget = Math.max(1, state.laps);
  }
}

export function damageMissionEnemy(
  state: SimState,
  pickupId: number,
  _attackerId: number
): void {
  if (state.mode !== 'mission' || state.phase !== 'racing') return;
  const enemy = state.pickups.find((p) => p.id === pickupId && p.active && p.kind === 'enemy');
  if (!enemy) return;

  enemy.hp -= 1;
  if (enemy.hp <= 0) {
    enemy.active = false;
    enemy.collected = true;
    state.missionProgress++;
    state.events.push({ type: 'explosion', x: enemy.x, y: enemy.y, z: enemy.z, radius: 4.5 });
    state.events.push({
      type: 'missionProgress',
      current: state.missionProgress,
      target: state.missionTarget,
    });
  }
}

export function damageMissionBoss(state: SimState, _attackerId: number): void {
  if (state.mode !== 'mission' || state.missionType !== 'bossFight' || state.phase !== 'racing') {
    return;
  }
  if (state.bossHp <= 0) return;

  state.bossHp = Math.max(0, state.bossHp - 1);
  state.missionProgress = state.bossMaxHp - state.bossHp;
  state.events.push({
    type: 'explosion',
    x: state.bossX,
    y: state.bossY,
    z: state.bossZ,
    radius: 6.5,
  });
  state.events.push({
    type: 'missionProgress',
    current: state.missionProgress,
    target: state.missionTarget,
  });
}

export function handleMissionPlayerHit(state: SimState, victim: KartState): void {
  if (state.mode !== 'mission' || state.phase !== 'racing' || !victim.isHuman || victim.godMode) {
    return;
  }
  if (state.missionType === 'avoidShards' || state.missionType === 'bossFight') {
    victim.hp = Math.max(0, victim.hp - 1);
    state.events.push({
      type: 'battleHit',
      victimId: victim.id,
      attackerId: -1,
      remainingHp: victim.hp,
    });
  }
}

function succeedMission(state: SimState, mission: MissionDef): void {
  const elapsedSec = Math.max(SIM_DT, state.raceTicks * SIM_DT);
  const medal = computeMissionMedal(elapsedSec, mission.medalTimesSec);
  state.missionSucceeded = true;
  state.missionFailed = false;
  state.missionMedal = medal;
  state.phase = 'finished';
  state.winnerKartId = state.karts[0]?.id ?? null;
  if (state.karts[0]) {
    state.karts[0].finished = true;
    state.karts[0].finishTimeSec = elapsedSec;
    state.karts[0].rank = 1;
  }
  state.events.push({ type: 'missionComplete', timeSec: elapsedSec, medal });
}

function failMission(state: SimState, reason: string): void {
  state.missionSucceeded = false;
  state.missionFailed = true;
  state.missionMedal = 'none';
  state.phase = 'finished';
  state.winnerKartId = null;
  state.events.push({ type: 'missionFail', reason });
}

export function stepMissionMode(
  state: SimState,
  mission: MissionDef,
  compiledTrack: CompiledTrack | null,
  arena: ArenaDef | null,
  eventsThisTick: readonly SimEvent[]
): void {
  if (state.mode !== 'mission' || state.phase !== 'racing') return;

  const p1 = state.karts[0];
  if (!p1) return;

  // Countdown mission timer
  if (state.missionTimeLeftTicks > 0) {
    state.missionTimeLeftTicks--;
  }

  const mType = mission.missionType;

  // 1. Drift Boosts mission: listen for P1 driftRelease events
  if (mType === 'driftboosts') {
    for (let i = 0; i < eventsThisTick.length; i++) {
      const ev = eventsThisTick[i];
      if (ev.type === 'driftRelease' && ev.kartId === p1.id) {
        state.missionProgress++;
        state.events.push({
          type: 'missionProgress',
          current: state.missionProgress,
          target: state.missionTarget,
        });
      }
    }
  }

  // 2. Gates / Drift Gates / Jewels / Enemies
  for (let i = 0; i < state.pickups.length; i++) {
    const pk: PickupEntity = state.pickups[i];
    if (!pk.active) continue;

    if (pk.kind === 'gate' || pk.kind === 'driftGate' || pk.kind === 'jewel') {
      const dist = Math.hypot(p1.x - pk.x, p1.z - pk.z);
      if (dist <= pk.radius + KART_RADIUS) {
        if (pk.kind === 'driftGate' && p1.driftState === 'none' && p1.boostTimer <= 0.15) {
          continue; // Must be drifting through drift gates!
        }
        pk.active = false;
        pk.collected = true;
        state.missionProgress++;
        state.events.push({
          type: 'missionProgress',
          current: state.missionProgress,
          target: state.missionTarget,
        });
      }
    } else if (pk.kind === 'enemy') {
      // Gentle patrol sway
      pk.yaw = wrapAngle(pk.yaw + 1.5 * SIM_DT);
      const dist = Math.hypot(p1.x - pk.x, p1.z - pk.z);
      if (dist <= pk.radius + KART_RADIUS) {
        if (p1.boostTimer > 0 || p1.goldenTimer > 0 || p1.godMode) {
          damageMissionEnemy(state, pk.id, p1.id);
        } else if (p1.invulnTimer <= 0) {
          p1.spinoutTimer = Math.max(p1.spinoutTimer, 0.9);
          p1.invulnTimer = 1.2;
          p1.speedToMove *= 0.45;
        }
      }
    }
  }

  // 3. Avoid Shards mission
  if (mType === 'avoidShards') {
    state.missionProgress = Math.min(
      state.missionTarget,
      Math.floor(state.raceTicks * SIM_DT)
    );

    if (state.raceTicks % 24 === 0) {
      let sx: number;
      let sz: number;
      if (compiledTrack) {
        const aheadS = (p1.splineT + nextRange(state, 0.03, 0.08)) % 1;
        const pos = splinePointWorldPos(compiledTrack, aheadS, nextRange(state, -0.75, 0.75));
        sx = pos.x;
        sz = pos.z;
      } else {
        const half = (arena?.halfSize ?? 60) * 0.85;
        sx = nextRange(state, -half, half);
        sz = nextRange(state, -half, half);
      }
      spawnHazardProjectile(state, 'shard', sx, p1.y + 18, sz, 0, -4, 0, 2.0);
    }

    if (p1.hp <= 0 && !p1.godMode) {
      failMission(state, 'Kart knocked out by shards');
      return;
    }

    if (state.missionTimeLeftTicks <= 0) {
      state.missionProgress = state.missionTarget;
      succeedMission(state, mission);
      return;
    }
    return;
  }

  // 4. Boss Fight mission
  if (mType === 'bossFight') {
    const orbitR = (arena?.halfSize ?? 55) * 0.36;
    const angle = state.raceTicks * SIM_DT * 0.65;
    state.bossX = Math.cos(angle) * orbitR;
    state.bossZ = Math.sin(angle * 1.3) * orbitR;
    state.bossY = 1.6 + Math.sin(angle * 3) * 0.4;
    state.bossYaw = yawFromDir(p1.x - state.bossX, p1.z - state.bossZ);

    // Boss fires dodgeable hazard orb after 2.5s grace window every 2.6s
    if (state.raceTicks > 150 && state.raceTicks % 156 === 0) {
      const dx = p1.x - state.bossX;
      const dz = p1.z - state.bossZ;
      const d = Math.hypot(dx, dz) || 1;
      spawnHazardProjectile(
        state,
        'bossHazard',
        state.bossX,
        state.bossY + 1.0,
        state.bossZ,
        (dx / d) * 24,
        4.2,
        (dz / d) * 24,
        1.25
      );
    }

    // Direct boost/golden ram damages boss!
    if (Math.hypot(p1.x - state.bossX, p1.z - state.bossZ) <= 3.6 + KART_RADIUS) {
      if (p1.boostTimer > 0 || p1.goldenTimer > 0 || p1.godMode) {
        if (p1.invulnTimer <= 0) {
          damageMissionBoss(state, p1.id);
          p1.invulnTimer = 1.2;
          const dx = p1.x - state.bossX;
          const dz = p1.z - state.bossZ;
          const d = Math.hypot(dx, dz) || 1;
          p1.vx = (dx / d) * 22;
          p1.vz = (dz / d) * 22;
        }
      } else if (p1.invulnTimer <= 0) {
        p1.spinoutTimer = Math.max(p1.spinoutTimer, 0.55);
        p1.invulnTimer = 2.0;
        handleMissionPlayerHit(state, p1);
      }
    }

    if (p1.hp <= 0 && !p1.godMode) {
      failMission(state, 'Defeated by the Boss');
      return;
    }
  }

  // 5. Race mission
  if (mType === 'race') {
    state.missionProgress = Math.min(state.missionTarget, p1.lap);
    if (p1.finished) {
      if (p1.rank === 1) {
        succeedMission(state, mission);
      } else {
        failMission(state, `Finished #${p1.rank} (1st required)`);
      }
      return;
    }
  }

  // Standard completion / timeout check
  if (mType !== 'race' && state.missionProgress >= state.missionTarget) {
    succeedMission(state, mission);
    return;
  }

  if (state.missionTimeLeftTicks <= 0) {
    failMission(state, 'Time expired');
  }
}
