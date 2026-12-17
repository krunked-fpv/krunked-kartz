import { describe, expect, it } from 'vitest';
import { SIM_DT, START_REV_CONFIG, type ArenaDef, type SpeedClassId } from '../src/contracts/index.js';
import { ARENAS, CHARACTERS, MISSIONS, getArenaDef } from '../src/data/index.js';
import { createSimWorld, stepSimWorld, triggerDebugPowerup } from '../src/sim/index.js';
import { BATTLE_MAX_TICKS, RELIC_WIN_SCORE } from '../src/sim/battle.js';
import { KART_RADIUS } from '../src/sim/collision.js';

const originalWidths = [144, 140, 148, 128, 124, 132, 140, 140, 144];
const modes = ['elimination', 'relic', 'gloveKO'] as const;

function cruise(arena: ArenaDef, speedClass: SpeedClassId = 2) {
  const world = createSimWorld({
    mode: 'battle', arena, speedClass, seed: 401, characters: CHARACTERS,
    humanCount: 2, totalKarts: 2,
  });
  for (let i = 0; i < START_REV_CONFIG.countdownTotalTicks; i++) stepSimWorld(world);
  const kart = world.state.karts[0];
  // Use a clear outside lane, away from the stationary second player and boost pads.
  Object.assign(kart, { x: arena.halfSize - 4, z: -arena.halfSize + KART_RADIUS, yaw: 0 });
  for (let i = 0; i < 180; i++) stepSimWorld(world, [{ throttle: 1 }]);
  kart.z = -arena.halfSize + KART_RADIUS;
  return world;
}

describe('Battle Mania', () => {
  it('expands every footprint and keeps all spawn rings, boxes and relics clear', () => {
    expect(ARENAS.map(a => 2 * a.halfSize)).toEqual(originalWidths.map(w => w * 1.75));
    for (const arena of ARENAS) {
      const { halfSize, spawnPoints, obstacles } = arena;
      const world = createSimWorld({
        mode: 'battle', battleMode: 'relic', arena, characters: CHARACTERS, humanCount: 0,
      });
      expect(spawnPoints).toHaveLength(8);
      for (const obs of obstacles) {
        expect(Math.abs(obs.x) + obs.hw).toBeLessThan(halfSize);
        expect(Math.abs(obs.z) + obs.hd).toBeLessThan(halfSize);
      }
      expect(world.state.pickups.find(p => p.kind === 'relic')).toMatchObject({ x: 0, z: 0 });
      for (const p of [...world.state.karts, ...world.state.pickups]) {
        expect(Math.max(Math.abs(p.x), Math.abs(p.z))).toBeLessThan(halfSize - 8);
        for (const obs of obstacles) {
          if (obs.isBoost || obs.isRamp) continue;
          const dx = Math.max(0, Math.abs(p.x - obs.x) - obs.hw);
          const dz = Math.max(0, Math.abs(p.z - obs.z) - obs.hd);
          expect(Math.hypot(dx, dz)).toBeGreaterThan(8);
        }
      }
      for (const [i, p] of spawnPoints.entries()) {
        expect(Math.hypot(p.x, p.z)).toBeCloseTo(halfSize - 14 * 1.75, 1);
        for (const q of spawnPoints.slice(i + 1)) {
          expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeGreaterThan(60);
        }
      }
    }
  });

  it('keeps mission geometry in sync with its launch object without resizing battle worlds', () => {
    for (const mission of MISSIONS.filter(m => m.arenaId)) {
      const arena = getArenaDef(mission.arenaId!);
      const index = ARENAS.findIndex(a => a.id === arena.id);
      const battle = createSimWorld({ mode: 'battle', arena, characters: CHARACTERS });
      const world = createSimWorld({ mode: 'mission', mission, arena, characters: CHARACTERS });
      expect(arena).toEqual(world.arena);
      expect(arena.halfSize * 2).toBe(originalWidths[index]);
      expect(battle.arena!.halfSize).toBe(arena.halfSize * 1.75);
      expect(getArenaDef(arena.id)).toEqual(battle.arena);
    }
  });

  it.each(ARENAS)('crosses $name in 6–9 seconds at cruise', arena => {
    for (const speedClass of [0, 1, 2, 3] as const) {
      const world = cruise(arena, speedClass);
      const kart = world.state.karts[0];
      const speed = kart.forwardSpeed;
      let ticks = 0;
      while (ticks * SIM_DT < 10) {
        ticks++;
        const events = stepSimWorld(world, [{ throttle: 1 }]);
        if (events.some(e => e.type === 'wallHit' && e.kartId === 0)) break;
      }
      expect(kart.z).toBeCloseTo(arena.halfSize - KART_RADIUS - 0.05, 2);
      expect(ticks * SIM_DT).toBeGreaterThanOrEqual(6);
      expect(ticks * SIM_DT).toBeLessThanOrEqual(9);
      expect(ticks * SIM_DT).toBeCloseTo((2 * arena.halfSize - 2 * KART_RADIUS) / speed, 1);
    }
  });

  it('can brake through a scaled item burst and steer in reverse', () => {
    const world = cruise(ARENAS[3]);
    const kart = world.state.karts[0];
    const speed = kart.forwardSpeed;
    triggerDebugPowerup(world, 'boost2', 0);
    for (let i = 0; i < 20; i++) stepSimWorld(world, [{ throttle: 1, useItem: i === 0 }]);
    expect(kart.forwardSpeed).toBeGreaterThan(speed * 1.15);
    expect(kart.forwardSpeed).toBeLessThan(speed * 1.35);
    for (let i = 0; i < 48; i++) stepSimWorld(world, [{ throttle: 1, brake: 1 }]);
    expect(kart.forwardSpeed).toBeLessThan(0);
    for (let i = 0; i < 30; i++) stepSimWorld(world, [{ brake: 1, steer: 1 }]);
    expect(kart.yaw).toBeGreaterThan(1);
  });

  it.each(ARENAS)('finishes all three bot matches on $name before timeout', arena => {
    for (const [i, battleMode] of modes.entries()) {
      const world = createSimWorld({
        mode: 'battle', battleMode, arena, speedClass: 2, humanCount: 0, totalKarts: 8,
        characters: CHARACTERS, seed: 5000 + ARENAS.indexOf(arena) * 10 + i,
      });
      const { state } = world;
      const idle = state.karts.map(() => 0);
      let longestStop = 0;
      for (let t = 0; t < START_REV_CONFIG.countdownTotalTicks + BATTLE_MAX_TICKS; t++) {
        stepSimWorld(world);
        if (state.phase === 'finished') break;
        if (state.phase !== 'racing') continue;
        for (const k of state.karts) {
          if (!k.alive) continue;
          const stalled = Math.hypot(k.vx, k.vz) < 3 ||
            Math.max(Math.abs(k.x), Math.abs(k.z)) > arena.halfSize - 2;
          idle[k.id] = stalled ? idle[k.id] + 1 : 0;
          longestStop = Math.max(longestStop, idle[k.id]);
        }
      }
      expect(longestStop * SIM_DT, battleMode).toBeLessThan(3);
      expect(state.phase, battleMode).toBe('finished');
      expect(state.raceTicks, battleMode).toBeLessThan(BATTLE_MAX_TICKS);
      const winner = state.karts.find(k => k.id === state.winnerKartId)!;
      if (battleMode === 'relic') expect(winner.battleScore).toBe(RELIC_WIN_SCORE);
      else expect(state.karts.filter(k => k.alive)).toEqual([winner]);
    }
  });
});
