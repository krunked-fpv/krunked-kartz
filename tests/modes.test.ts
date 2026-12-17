import { describe, expect, it, vi } from 'vitest';
import { GameApp } from '../src/app/gameApp.js';
import { createDefaultSaveData } from '../src/app/saveManager.js';
import {
  CUP_POINTS,
  START_REV_CONFIG,
  createEmptyInput,
  type GrandPrixSession,
  type MissionDef,
  type MissionType,
  type SimEvent,
} from '../src/contracts/index.js';
import {
  ARENAS,
  ARENA_BY_ID,
  CHARACTERS,
  CUPS,
  MISSIONS,
  TRACKS,
  TRACK_BY_ID,
} from '../src/data/index.js';
import {
  GHOST_SAMPLE_INTERVAL_TICKS,
  applyRaceToGrandPrixSession,
  buildGhostTape,
  computeCupStandings,
  computeMissionMedal,
  computeTrophyRank,
  createSimWorld,
  generateDevGhostTape,
  stepSimWorld,
  triggerDebugPowerup,
  type SimWorld,
} from '../src/sim/index.js';
import { GLOVE_ENERGY_COST, RELIC_WIN_SCORE } from '../src/sim/battle.js';

function skipCountdown(world: SimWorld): void {
  const empty = world.state.karts.map(() => createEmptyInput());
  for (let i = 0; i < START_REV_CONFIG.countdownTotalTicks; i++) {
    stepSimWorld(world, empty);
  }
  expect(world.state.phase).toBe('racing');
}

describe('Game Modes: Grand Prix, Battle Mania, Mission Mania & Time Trial Ghosts', () => {
  it('computes Grand Prix 4-race cup standings, CUP_POINTS, and master/gold/silver/bronze/none trophy thresholds', () => {
    expect(CUP_POINTS).toEqual([12, 10, 8, 6, 4, 3, 2, 1]);

    const cup = CUPS[0];
    let session: GrandPrixSession = {
      cupId: cup.id,
      speedClass: 2,
      mirror: false,
      humanCount: 1,
      raceIndex: 0,
      pointsBySlot: [0, 0, 0, 0, 0, 0, 0, 0],
      characterIdsBySlot: CHARACTERS.slice(0, 8).map((c) => c.id),
      displayNamesBySlot: CHARACTERS.slice(0, 8).map((c) => c.displayName),
      completed: false,
    };

    // Simulate 4 races where slot 0 sweeps 1st place (4 * 12 = 48 pts!)
    for (let r = 0; r < 4; r++) {
      const world = createSimWorld({
        mode: 'grandPrix',
        seed: 3000 + r,
        speedClass: 2,
        track: TRACK_BY_ID[cup.trackIds[r]],
        characters: CHARACTERS.slice(0, 8),
      });
      // Assign explicit finishing order: slot 0 = 1st, slot 1 = 2nd, ..., slot 7 = 8th
      for (let i = 0; i < 8; i++) {
        world.state.karts[i].rank = i + 1;
      }
      session = applyRaceToGrandPrixSession(session, world.state);
      expect(session.raceIndex).toBe(r + 1);
      expect(session.completed).toBe(r === 3);
    }

    expect(session.completed).toBe(true);
    const standings = computeCupStandings(session);
    expect(standings).toHaveLength(8);
    expect(standings[0].slot).toBe(0);
    expect(standings[0].points).toBe(48);
    expect(standings[1].points).toBe(40);
    expect(standings[2].points).toBe(32);
    expect(standings[7].points).toBe(4);
    expect(standings.reduce((acc, e) => acc + e.points, 0)).toBe(46 * 4);

    // Trophy rank thresholds
    expect(computeTrophyRank(1, 48)).toBe('master');
    expect(computeTrophyRank(1, 46)).toBe('gold');
    expect(computeTrophyRank(1)).toBe('gold');
    expect(computeTrophyRank(2, 40)).toBe('silver');
    expect(computeTrophyRank(3, 32)).toBe('bronze');
    expect(computeTrophyRank(4, 24)).toBe('none');
    expect(computeTrophyRank(8, 4)).toBe('none');
  });

  it('supports all 3 Battle Mania modes: elimination (3-HP KO), relic (hold & tackle steal), and gloveKO (punch & energy KO)', () => {
    const arena = ARENAS[0];

    // 1. Elimination: 3-HP KO & survivor winner
    const elimWorld = createSimWorld({
      mode: 'battle',
      battleMode: 'elimination',
      seed: 3101,
      humanCount: 2,
      totalKarts: 2,
      arena,
      characters: [CHARACTERS[0], CHARACTERS[1]],
    });
    skipCountdown(elimWorld);
    const [e0, e1] = elimWorld.state.karts;
    expect(e0.hp).toBe(3);
    expect(e1.hp).toBe(3);

    const elimEvents: SimEvent[] = [];
    for (let hit = 0; hit < 3; hit++) {
      e0.x = 0;
      e0.z = -10;
      e0.yaw = 0;
      e1.x = 0;
      e1.z = -4;
      e1.invulnTimer = 0;
      e1.spinoutTimer = 0;
      elimWorld.state.projectiles.length = 0;
      stepSimWorld(elimWorld, [createEmptyInput(), createEmptyInput()]);
      triggerDebugPowerup(elimWorld, 'greenMelon', 0);
      for (let t = 0; t < 20; t++) {
        elimEvents.push(...stepSimWorld(elimWorld, [{ useItem: t === 0 }, createEmptyInput()]));
        if (elimWorld.state.phase === 'finished') break;
      }
    }
    expect(elimEvents.filter((e) => e.type === 'battleHit').length).toBe(3);
    expect(elimEvents.some((e) => e.type === 'battleKO' && e.victimId === 1 && e.attackerId === 0)).toBe(true);
    expect(e1.hp).toBe(0);
    expect(e1.battleEliminated).toBe(true);
    expect(e0.battleScore).toBe(1);
    expect(elimWorld.state.phase).toBe('finished');
    expect(elimWorld.state.winnerKartId).toBe(0);

    // 2. Relic Keep-Away: grab, hold-to-score, tackle steal, and win at RELIC_WIN_SCORE
    const relicWorld = createSimWorld({
      mode: 'battle',
      battleMode: 'relic',
      seed: 3102,
      humanCount: 2,
      totalKarts: 2,
      arena,
      characters: [CHARACTERS[0], CHARACTERS[1]],
    });
    skipCountdown(relicWorld);
    const [r0, r1] = relicWorld.state.karts;
    const relic = relicWorld.state.pickups.find((p) => p.kind === 'relic')!;
    expect(relic).toBeDefined();

    // r0 picks up relic
    r0.x = relic.x;
    r0.z = relic.z;
    r1.x = 40;
    r1.z = 40;
    let evs = stepSimWorld(relicWorld, [createEmptyInput(), createEmptyInput()]);
    expect(r0.hasRelic).toBe(true);
    expect(evs.some((e) => e.type === 'relicSteal' && e.thiefId === 0 && e.prevHolderId === null)).toBe(true);

    // Hold for 60 ticks -> +2 points (1 pt per 30 ticks)
    for (let t = 0; t < 60; t++) {
      stepSimWorld(relicWorld, [createEmptyInput(), createEmptyInput()]);
    }
    expect(r0.battleScore).toBe(2);

    // Tackle steal: r1 collides with r0 on flat ground after r0.invulnTimer expires
    r0.x = 0;
    r0.y = 0;
    r0.z = -34;
    r0.vx = 0;
    r0.vy = 0;
    r0.vz = 0;
    r0.boostTimer = 0;
    r0.grounded = true;
    r0.invulnTimer = 0;
    r1.x = r0.x + 0.8;
    r1.y = 0;
    r1.z = r0.z;
    r1.vx = 0;
    r1.vy = 0;
    r1.vz = 0;
    r1.boostTimer = 0;
    r1.grounded = true;
    evs = stepSimWorld(relicWorld, [createEmptyInput(), createEmptyInput()]);
    expect(r0.hasRelic).toBe(false);
    expect(r1.hasRelic).toBe(true);
    expect(evs.some((e) => e.type === 'relicSteal' && e.thiefId === 1 && e.prevHolderId === 0)).toBe(true);

    // Holding to RELIC_WIN_SCORE ends match with r1 winning
    r1.battleScore = RELIC_WIN_SCORE - 1;
    r1.relicHoldTicks = 29;
    r0.x = -40;
    stepSimWorld(relicWorld, [createEmptyInput(), createEmptyInput()]);
    expect(relicWorld.state.phase).toBe('finished');
    expect(relicWorld.state.winnerKartId).toBe(1);

    // 3. Power-Glove KO: melee punch consumes energy, knocks out opponent in 3 hits
    const gloveWorld = createSimWorld({
      mode: 'battle',
      battleMode: 'gloveKO',
      seed: 3103,
      humanCount: 2,
      totalKarts: 2,
      arena,
      characters: [CHARACTERS[0], CHARACTERS[1]],
    });
    skipCountdown(gloveWorld);
    const [g0, g1] = gloveWorld.state.karts;

    const gloveEvs: SimEvent[] = [];
    for (let hit = 0; hit < 3; hit++) {
      g0.x = 0;
      g0.z = 0;
      g0.yaw = 0;
      g0.gloveCooldownTicks = 0;
      g0.gloveEnergy = 100;
      g1.x = 0;
      g1.z = 3.2; // inside GLOVE_RANGE (5.6m) & front cone
      g1.invulnTimer = 0;
      g1.vx = 0;
      g1.vz = 0;

      stepSimWorld(gloveWorld, [createEmptyInput(), createEmptyInput()]);
      const ev = stepSimWorld(gloveWorld, [{ useItem: true }, createEmptyInput()]);
      gloveEvs.push(...ev);
      if (hit === 0) {
        expect(g0.gloveEnergy).toBeCloseTo(100 - GLOVE_ENERGY_COST, 0);
        expect(g1.vz).toBeGreaterThan(15);
      }
    }
    expect(gloveEvs.filter((e) => e.type === 'glovePunch' && e.hit).length).toBe(3);
    expect(gloveEvs.some((e) => e.type === 'battleKO' && e.victimId === 1)).toBe(true);
    expect(gloveWorld.state.phase).toBe('finished');
    expect(gloveWorld.state.winnerKartId).toBe(0);
  });

  it('covers all 8 Mission Mania archetypes (completion, timeout/HP failure, and medal grading)', () => {
    const allTypes: MissionType[] = [
      'gates',
      'driftgates',
      'jewels',
      'driftboosts',
      'enemies',
      'avoidShards',
      'race',
      'bossFight',
    ];

    const byType = new Map<MissionType, MissionDef>();
    for (const m of MISSIONS) {
      if (!byType.has(m.missionType)) byType.set(m.missionType, m);
    }
    for (const t of allTypes) {
      expect(byType.has(t)).toBe(true);
    }

    // Medal grading boundaries
    const sampleMedals = { bronze: 50, silver: 40, gold: 30, master: 20 };
    expect(computeMissionMedal(18, sampleMedals)).toBe('master');
    expect(computeMissionMedal(25, sampleMedals)).toBe('gold');
    expect(computeMissionMedal(35, sampleMedals)).toBe('silver');
    expect(computeMissionMedal(48, sampleMedals)).toBe('bronze');

    const spawnMission = (m: MissionDef): SimWorld => {
      const world = createSimWorld({
        mode: 'mission',
        seed: 3200 + m.index,
        mission: m,
        track: m.trackId ? TRACK_BY_ID[m.trackId] : undefined,
        arena: m.arenaId ? ARENA_BY_ID[m.arenaId] : undefined,
        characters: CHARACTERS,
        selectedCharacterIds: [m.characterId],
      });
      skipCountdown(world);
      return world;
    };

    // 1. gates (completion + timeout failure)
    const gatesMission = byType.get('gates')!;
    const gatesWorld = spawnMission(gatesMission);
    const gates = gatesWorld.state.pickups.filter((p) => p.kind === 'gate');
    expect(gates).toHaveLength(gatesMission.targetCount);
    for (const gate of gates) {
      gatesWorld.state.karts[0].x = gate.x;
      gatesWorld.state.karts[0].z = gate.z;
      stepSimWorld(gatesWorld, [createEmptyInput()]);
    }
    expect(gatesWorld.state.missionSucceeded).toBe(true);
    expect(gatesWorld.state.phase).toBe('finished');
    expect(gatesWorld.state.missionMedal).toBe('master');

    const gatesTimeout = spawnMission(gatesMission);
    gatesTimeout.state.missionTimeLeftTicks = 1;
    const failEvs = stepSimWorld(gatesTimeout, [createEmptyInput()]);
    expect(gatesTimeout.state.missionFailed).toBe(true);
    expect(failEvs.some((e) => e.type === 'missionFail')).toBe(true);

    // 2. driftgates (requires active drift or boost)
    const dgMission = byType.get('driftgates')!;
    const dgWorld = spawnMission(dgMission);
    const dGates = dgWorld.state.pickups.filter((p) => p.kind === 'driftGate');
    expect(dGates).toHaveLength(dgMission.targetCount);
    // Passing without drifting does NOT count
    dgWorld.state.karts[0].x = dGates[0].x;
    dgWorld.state.karts[0].z = dGates[0].z;
    dgWorld.state.karts[0].driftState = 'none';
    dgWorld.state.karts[0].boostTimer = 0;
    stepSimWorld(dgWorld, [createEmptyInput()]);
    expect(dgWorld.state.missionProgress).toBe(0);
    // Passing while drifting counts and completes mission
    for (const g of dGates) {
      dgWorld.state.karts[0].x = g.x;
      dgWorld.state.karts[0].z = g.z;
      dgWorld.state.karts[0].boostTimer = 1.0; // satisfies drift/boost gate condition
      stepSimWorld(dgWorld, [createEmptyInput()]);
    }
    expect(dgWorld.state.missionSucceeded).toBe(true);

    // 3. jewels
    const jewelsMission = byType.get('jewels')!;
    const jewelsWorld = spawnMission(jewelsMission);
    const jewels = jewelsWorld.state.pickups.filter((p) => p.kind === 'jewel');
    expect(jewels).toHaveLength(jewelsMission.targetCount);
    for (const j of jewels) {
      jewelsWorld.state.karts[0].x = j.x;
      jewelsWorld.state.karts[0].z = j.z;
      stepSimWorld(jewelsWorld, [createEmptyInput()]);
    }
    expect(jewelsWorld.state.missionSucceeded).toBe(true);

    // 4. driftboosts
    const dbMission = byType.get('driftboosts')!;
    const dbWorld = spawnMission(dbMission);
    const dbKart = dbWorld.state.karts[0];
    for (let i = 0; i < dbMission.targetCount; i++) {
      dbKart.forwardSpeed = 35;
      dbKart.speedToMove = 300;
      dbKart.driftState = 'right';
      dbKart.driftTier = 1;
      dbKart.driftChargeSec = 0.7;
      dbKart.prevHopInput = true;
      stepSimWorld(dbWorld, [{ throttle: 1, hopDrift: false }]);
    }
    expect(dbWorld.state.missionSucceeded).toBe(true);

    // 5. enemies
    const enemiesMission = byType.get('enemies')!;
    const enemiesWorld = spawnMission(enemiesMission);
    const enemies = enemiesWorld.state.pickups.filter((p) => p.kind === 'enemy');
    expect(enemies).toHaveLength(enemiesMission.targetCount);
    for (const en of enemies) {
      enemiesWorld.state.karts[0].x = en.x;
      enemiesWorld.state.karts[0].z = en.z;
      enemiesWorld.state.karts[0].boostTimer = 1.0; // boost-ram destroys enemy
      stepSimWorld(enemiesWorld, [createEmptyInput()]);
    }
    expect(enemiesWorld.state.missionSucceeded).toBe(true);

    // 6. avoidShards (spawns shards, succeeds on surviving timer, fails on 0 HP)
    const shardsMission = byType.get('avoidShards')!;
    const shardsWorld = spawnMission(shardsMission);
    let sawShard = false;
    for (let t = 0; t < 30; t++) {
      stepSimWorld(shardsWorld, [createEmptyInput()]);
      if (shardsWorld.state.projectiles.some((p) => p.kind === 'shard')) sawShard = true;
    }
    expect(sawShard).toBe(true);
    shardsWorld.state.missionTimeLeftTicks = 1;
    stepSimWorld(shardsWorld, [createEmptyInput()]);
    expect(shardsWorld.state.missionSucceeded).toBe(true);

    const shardsFail = spawnMission(shardsMission);
    shardsFail.state.karts[0].hp = 0;
    stepSimWorld(shardsFail, [createEmptyInput()]);
    expect(shardsFail.state.missionFailed).toBe(true);

    // 7. race (1st wins, 2nd fails)
    const raceMission = byType.get('race')!;
    const raceWin = spawnMission(raceMission);
    expect(raceWin.state.karts.length).toBe(4);
    raceWin.state.karts[0].lap = raceWin.state.laps;
    raceWin.state.karts[0].finished = true;
    raceWin.state.karts[0].finishTimeSec = 30;
    raceWin.state.karts[0].totalProgress = 100;
    stepSimWorld(raceWin, [createEmptyInput()]);
    expect(raceWin.state.missionSucceeded).toBe(true);

    const raceLose = spawnMission(raceMission);
    raceLose.state.karts[1].finished = true;
    raceLose.state.karts[1].finishTimeSec = 25;
    raceLose.state.karts[0].finished = true;
    raceLose.state.karts[0].finishTimeSec = 30;
    stepSimWorld(raceLose, [createEmptyInput()]);
    expect(raceLose.state.missionFailed).toBe(true);

    // 8. bossFight (boss HP damage via boost-ram -> victory; player 0 HP -> defeat)
    const bossMission = byType.get('bossFight')!;
    const bossWorld = spawnMission(bossMission);
    expect(bossWorld.state.bossHp).toBe(bossMission.bossHp);
    const bk = bossWorld.state.karts[0];
    let bossHits = 0;
    for (let t = 0; t < 40 && !bossWorld.state.missionSucceeded; t++) {
      bk.x = bossWorld.state.bossX;
      bk.z = bossWorld.state.bossZ;
      bk.boostTimer = 1.5;
      bk.invulnTimer = 0;
      const before = bossWorld.state.bossHp;
      stepSimWorld(bossWorld, [createEmptyInput()]);
      if (bossWorld.state.bossHp < before) bossHits++;
    }
    expect(bossHits).toBe(bossMission.bossHp);
    expect(bossWorld.state.bossHp).toBe(0);
    expect(bossWorld.state.missionSucceeded).toBe(true);

    const bossFail = spawnMission(bossMission);
    bossFail.state.karts[0].hp = 0;
    stepSimWorld(bossFail, [createEmptyInput()]);
    expect(bossFail.state.missionFailed).toBe(true);
  });

  it('records Time Trial ghosts (buildGhostTape), interpolates ghostPlayback, and generates deterministic Dev Ghosts', () => {
    const track = TRACKS[0];
    const recWorld = createSimWorld({
      mode: 'timeTrial',
      seed: 3301,
      speedClass: 2,
      laps: 1,
      humanCount: 1,
      totalKarts: 1,
      track,
      characters: [CHARACTERS[0]],
    });
    skipCountdown(recWorld);

    for (let t = 0; t < 120; t++) {
      stepSimWorld(recWorld, [{ throttle: 1, steer: t > 40 ? 0.2 : 0 }]);
    }

    const tape = buildGhostTape(recWorld, 0);
    expect(tape).not.toBeNull();
    expect(tape!.trackId).toBe(track.id);
    expect(tape!.mirror).toBe(false);
    expect(tape!.characterId).toBe(CHARACTERS[0].id);
    expect(tape!.sampleIntervalTicks).toBe(GHOST_SAMPLE_INTERVAL_TICKS);
    expect(tape!.frames.length).toBeGreaterThan(30);
    expect(tape!.frames[0].tick).toBe(0);
    expect(tape!.frames[1].tick).toBe(GHOST_SAMPLE_INTERVAL_TICKS);

    // Load recorded tape into a playback world and verify smooth interpolation between keyframes
    const playWorld = createSimWorld({
      mode: 'timeTrial',
      seed: 3302,
      speedClass: 2,
      laps: 1,
      humanCount: 1,
      totalKarts: 1,
      track,
      characters: [CHARACTERS[1]],
      ghostTape: tape,
    });
    expect(playWorld.state.ghostPlayback).not.toBeNull();
    expect(playWorld.state.ghostPlayback!.x).toBeCloseTo(tape!.frames[0].x, 5);

    skipCountdown(playWorld);
    // Advance to raceTicks = 10 (between frame tick 9 and tick 12!)
    for (let t = 0; t < 10; t++) {
      stepSimWorld(playWorld, [{ throttle: 1 }]);
    }
    const f9 = tape!.frames.find((f) => f.tick === 9)!;
    const f12 = tape!.frames.find((f) => f.tick === 12)!;
    const alpha = (10 - 9) / (12 - 9);
    const pb = playWorld.state.ghostPlayback!;
    expect(pb.active).toBe(true);
    expect(pb.x).toBeCloseTo(f9.x + (f12.x - f9.x) * alpha, 4);
    expect(pb.z).toBeCloseTo(f9.z + (f12.z - f9.z) * alpha, 4);

    // Advance past end of tape -> clamps cleanly to last frame
    for (let t = 0; t < 130; t++) {
      stepSimWorld(playWorld, [{ throttle: 1 }]);
    }
    const last = tape!.frames[tape!.frames.length - 1];
    expect(pb.x).toBeCloseTo(last.x, 5);
    expect(pb.z).toBeCloseTo(last.z, 5);

    // generateDevGhostTape is deterministic and works for both Normal and Mirror modes
    const shortTrack = { ...track, laps: 1 };
    const devA = generateDevGhostTape(shortTrack, CHARACTERS[0], 2, false);
    const devB = generateDevGhostTape(shortTrack, CHARACTERS[0], 2, false);
    const devMirror = generateDevGhostTape(shortTrack, CHARACTERS[0], 2, true);

    expect(devA.frames.length).toBeGreaterThan(20);
    expect(devA.finishTimeSec).toBeGreaterThan(5);
    expect(devA).toEqual(devB);
    expect(devMirror.mirror).toBe(true);
    expect(devMirror.frames.length).toBeGreaterThan(20);
  });

  it('rolls back Grand Prix cup progress on Retry instead of awarding duplicate points or skipping tracks', () => {
    const cup = CUPS[0];
    const saveData = createDefaultSaveData();
    const recordCupTrophy = vi.fn().mockReturnValue([]);
    const showScreen = vi.fn();
    const setFinishSummary = vi.fn();
    const app = Object.assign(Object.create(GameApp.prototype), {
      godModeEnabled: false,
      devGhostCache: new Map(),
      gpSession: null,
      gpSessionBeforeCurrentRace: null,
      world: null,
      isAttractMode: false,
      activeMode: null,
      activeLaunch: null,
      finishDelayTicks: -1,
      finishProcessed: false,
      accumulator: 0,
      forceRenderNext: false,
      renderer: { loadTrackScene: vi.fn(), prewarmKartModels: vi.fn() },
      ui: {
        configureTrack: vi.fn(),
        showScreen,
        setFinishSummary,
      },
      input: { setRacingMode: vi.fn() },
      audio: {
        stopMusic: vi.fn(),
        setMusicContext: vi.fn(),
        pauseEngine: vi.fn(),
      },
      saveManager: {
        getData: () => saveData,
        recordTrackResult: vi.fn().mockReturnValue({ isNewBestRace: false, isNewBestLap: false }),
        recordCupTrophy,
      },
      packManager: { getStatus: vi.fn().mockReturnValue({ mode: 'builtin' }) },
    }) as Record<string, unknown>;

    const launchGrandPrix = (app as unknown as {
      launchGrandPrix: (
        cupId: string,
        opts: { characterIds: string[]; speedClass: 0 | 1 | 2 | 3; mirror: boolean; humanCount: number }
      ) => void;
    }).launchGrandPrix.bind(app);
    const finalizeFinishedSession = (app as unknown as {
      finalizeFinishedSession: () => void;
    }).finalizeFinishedSession.bind(app);
    const restartCurrent = (app as unknown as { restartCurrent: () => void }).restartCurrent.bind(app);
    const advanceGrandPrixRace = (app as unknown as {
      advanceGrandPrixRace: () => void;
    }).advanceGrandPrixRace.bind(app);

    const finishWithP1First = () => {
      const world = app.world as SimWorld;
      world.state.phase = 'finished';
      world.state.karts.forEach((k, idx) => {
        k.rank = idx + 1;
        k.finished = true;
        k.finishTimeSec = 60 + idx;
      });
      finalizeFinishedSession();
    };

    launchGrandPrix(cup.id, {
      characterIds: [CHARACTERS[1].id],
      speedClass: 2,
      mirror: false,
      humanCount: 1,
    });
    expect((app.world as SimWorld).state.trackId).toBe(cup.trackIds[0]);

    // Finish Race 1 and retry it 3 more times — cup must stay at Race 1/4 with 12 pts and no trophy!
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt > 0) {
        restartCurrent();
        expect((app.world as SimWorld).state.trackId).toBe(cup.trackIds[0]);
      }
      finishWithP1First();
      const session = app.gpSession as GrandPrixSession;
      expect(session.raceIndex).toBe(1);
      expect(session.completed).toBe(false);
      expect(session.pointsBySlot[0]).toBe(12);
      expect(recordCupTrophy).not.toHaveBeenCalled();
      expect(showScreen).toHaveBeenLastCalledWith('raceResults', saveData, { mode: 'builtin' });
    }

    // Advancing goes to Track 2, and retrying mid-race or post-race keeps Race 2's state clean
    advanceGrandPrixRace();
    expect((app.world as SimWorld).state.trackId).toBe(cup.trackIds[1]);
    // Mid-race pause restart before finishing keeps Race 1's 12 points intact
    restartCurrent();
    expect((app.world as SimWorld).state.trackId).toBe(cup.trackIds[1]);
    expect((app.gpSession as GrandPrixSession).raceIndex).toBe(1);
    expect((app.gpSession as GrandPrixSession).pointsBySlot[0]).toBe(12);

    finishWithP1First();
    expect((app.gpSession as GrandPrixSession).raceIndex).toBe(2);
    expect((app.gpSession as GrandPrixSession).pointsBySlot[0]).toBe(24);

    // Retry Race 2 after finishing -> stays on Track 2 and re-scores to 24 (never 36)
    restartCurrent();
    expect((app.world as SimWorld).state.trackId).toBe(cup.trackIds[1]);
    finishWithP1First();
    expect((app.gpSession as GrandPrixSession).raceIndex).toBe(2);
    expect((app.gpSession as GrandPrixSession).pointsBySlot[0]).toBe(24);

    // Completing Tracks 3 and 4 awards the Master trophy on Track 4
    advanceGrandPrixRace();
    expect((app.world as SimWorld).state.trackId).toBe(cup.trackIds[2]);
    finishWithP1First();
    advanceGrandPrixRace();
    expect((app.world as SimWorld).state.trackId).toBe(cup.trackIds[3]);
    finishWithP1First();

    expect((app.gpSession as GrandPrixSession).completed).toBe(true);
    expect((app.gpSession as GrandPrixSession).pointsBySlot[0]).toBe(48);
    expect(recordCupTrophy).toHaveBeenCalledTimes(1);
    expect(recordCupTrophy).toHaveBeenCalledWith(cup.id, 2, false, 'master');
    expect(showScreen).toHaveBeenLastCalledWith('cupPodium', saveData, { mode: 'builtin' });
  });
});
