// ============================================================================
// KRUNKED KARTZ — GATE B HEADLESS FULL-CATALOG AUTONOMOUS SOAK VERIFIER
// Exercises all 48 tracks (Normal + Mirror = 96 runs), all 12 Grand Prix Cups,
// all 9 Battle Arenas x 3 modes (27 runs), all 16 Missions, and 900-tick
// FNV-1a bit-for-bit replay determinism across 4 core modes.
// ============================================================================

import { performance } from 'node:perf_hooks';
import {
  CUP_POINTS,
  START_REV_CONFIG,
  compileTrackSpline,
  projectPointToSpline,
  type BattleModeType,
  type GrandPrixSession,
  type InputFrame,
  type SimState,
} from '../../src/contracts/index.js';
import {
  ARENAS,
  ARENA_BY_ID,
  CHARACTERS,
  CUPS,
  MISSIONS,
  TRACKS,
  TRACK_BY_ID,
} from '../../src/data/index.js';
import {
  applyRaceToGrandPrixSession,
  computeCupStandings,
  computeTrophyRank,
  createSimWorld,
  hashSimState,
  stepSimWorld,
  type SimInitConfig,
} from '../../src/sim/index.js';

const LAPS_OVERRIDE = 1;
const MAX_TRACK_RACE_TICKS = 3600;
const BATTLE_SOAK_TICKS = 600;
const MISSION_SOAK_TICKS = 450;
const DETERMINISM_TICKS = 900;
const BATTLE_MODES: readonly BattleModeType[] = ['elimination', 'relic', 'gloveKO'];

const failures: string[] = [];

function fail(message: string): void {
  failures.push(message);
}

function assertFiniteKart(state: SimState, context: string): boolean {
  for (let i = 0; i < state.karts.length; i++) {
    const k = state.karts[i];
    if (
      !Number.isFinite(k.x) ||
      !Number.isFinite(k.y) ||
      !Number.isFinite(k.z) ||
      !Number.isFinite(k.vx) ||
      !Number.isFinite(k.vy) ||
      !Number.isFinite(k.vz) ||
      !Number.isFinite(k.yaw) ||
      !Number.isFinite(k.speedToMove) ||
      !Number.isFinite(k.forwardSpeed)
    ) {
      fail(`${context}: NaN/Infinity detected on kart[${k.id}] at tick ${state.tick}`);
      return false;
    }
    if (Math.abs(k.x) > 10000 || Math.abs(k.y) > 2000 || Math.abs(k.z) > 10000) {
      fail(
        `${context}: Out-of-bounds explosion on kart[${k.id}] (${k.x.toFixed(1)}, ${k.y.toFixed(1)}, ${k.z.toFixed(1)}) at tick ${state.tick}`
      );
      return false;
    }
  }
  for (let i = 0; i < state.projectiles.length; i++) {
    const p = state.projectiles[i];
    if (
      !Number.isFinite(p.x) ||
      !Number.isFinite(p.y) ||
      !Number.isFinite(p.z) ||
      !Number.isFinite(p.vx) ||
      !Number.isFinite(p.vy) ||
      !Number.isFinite(p.vz)
    ) {
      fail(`${context}: NaN/Infinity detected on projectile[${p.id}:${p.kind}] at tick ${state.tick}`);
      return false;
    }
  }
  return true;
}

// ----------------------------------------------------------------------------
// 1. ALL 48 TRACKS x NORMAL & MIRROR (96 FULL-LOOP AI SOAK RUNS)
// ----------------------------------------------------------------------------
function runTrackCatalogSoak(): Map<string, SimState> {
  const t0 = performance.now();
  const normalFinishedStates = new Map<string, SimState>();
  let passedRuns = 0;
  let totalTicksSimulated = 0;
  let maxRaceTicksObserved = 0;
  let slowestLabel = '';

  if (TRACKS.length !== 48) {
    fail(`Tracks catalog: expected 48 tracks, got ${TRACKS.length}`);
  }

  for (let idx = 0; idx < TRACKS.length; idx++) {
    const track = TRACKS[idx];
    for (const mirror of [false, true]) {
      const label = `${track.id} (${mirror ? 'Mirror' : 'Normal'})`;
      const compiled = compileTrackSpline(track, mirror);
      const world = createSimWorld({
        mode: 'quickRace',
        seed: track.devGhostSeed + (mirror ? 9001 : 0),
        speedClass: 3,
        mirror,
        laps: LAPS_OVERRIDE,
        humanCount: 0,
        totalKarts: 8,
        track,
        compiledTrack: compiled,
        characters: CHARACTERS,
      });

      let runOk = true;
      const maxSteps = START_REV_CONFIG.countdownTotalTicks + MAX_TRACK_RACE_TICKS;

      for (let step = 0; step < maxSteps; step++) {
        stepSimWorld(world);
        totalTicksSimulated++;

        // Periodic + full finite/bounds audit
        if (!assertFiniteKart(world.state, `Track ${label}`)) {
          runOk = false;
          break;
        }

        // Check lateral spline containment every 15 ticks during active racing
        if (world.state.phase === 'racing' && step % 15 === 0) {
          for (let kIdx = 0; kIdx < world.state.karts.length; kIdx++) {
            const k = world.state.karts[kIdx];
            if (k.respawnTimer > 0 || k.cannonTimer > 0) continue;
            const proj = projectPointToSpline(compiled, k.x, k.z, k.splineT, k.y);
            const maxAllowedLat = proj.sample.halfWidth + Math.max(4.5, proj.sample.offroadMargin) + 8.0;
            if (Math.abs(proj.lateral) > maxAllowedLat) {
              fail(
                `Track ${label}: kart[${k.id}] exceeded lateral corridor (|lat|=${Math.abs(proj.lateral).toFixed(2)} > ${maxAllowedLat.toFixed(2)}) at tick ${world.state.tick}, s=${k.splineT.toFixed(3)}`
              );
              runOk = false;
              break;
            }
          }
          if (!runOk) break;
        }

        if (world.state.phase === 'finished') {
          break;
        }
      }

      if (runOk) {
        if (world.state.phase !== 'finished') {
          const incomplete = world.state.karts
            .filter((k) => !k.finished)
            .map((k) => `k${k.id}(lap=${k.lap},cp=${k.maxCheckpoint},s=${k.splineT.toFixed(2)},spd=${k.forwardSpeed.toFixed(1)})`)
            .join(', ');
          fail(
            `Track ${label}: did not finish within ${MAX_TRACK_RACE_TICKS} race ticks — stuck/slow karts: ${incomplete}`
          );
        } else {
          const allCompletedLap = world.state.karts.every((k) => k.lap >= LAPS_OVERRIDE && k.finished);
          if (!allCompletedLap) {
            fail(`Track ${label}: phase=finished but not all karts completed >= ${LAPS_OVERRIDE} lap`);
          } else {
            passedRuns++;
            if (world.state.raceTicks > maxRaceTicksObserved) {
              maxRaceTicksObserved = world.state.raceTicks;
              slowestLabel = label;
            }
            if (!mirror) {
              normalFinishedStates.set(track.id, world.state);
            }
          }
        }
      }
    }
  }

  const elapsedMs = performance.now() - t0;
  console.log(
    `[verify:sim] 1. Tracks (Normal + Mirror): ${passedRuns}/${TRACKS.length * 2} passed in ${(elapsedMs / 1000).toFixed(2)}s (ticks=${totalTicksSimulated}, slowest=${slowestLabel} @ ${maxRaceTicksObserved} race ticks)`
  );
  return normalFinishedStates;
}

// ----------------------------------------------------------------------------
// 2. ALL 12 GRAND PRIX CUPS SCORING & TROPHY VALIDATION
// ----------------------------------------------------------------------------
function runGrandPrixCupValidation(normalFinishedStates: Map<string, SimState>): void {
  const t0 = performance.now();
  let passedCups = 0;

  if (CUPS.length !== 12) {
    fail(`Grand Prix Cups: expected 12 cups, got ${CUPS.length}`);
  }

  const expectedPointsPerRace = CUP_POINTS.reduce((a, b) => a + b, 0); // 46
  if (expectedPointsPerRace !== 46) {
    fail(`Grand Prix Cups: expected CUP_POINTS sum 46, got ${expectedPointsPerRace}`);
  }

  for (let c = 0; c < CUPS.length; c++) {
    const cup = CUPS[c];
    if (cup.trackIds.length !== 4) {
      fail(`Cup ${cup.id}: expected 4 tracks, got ${cup.trackIds.length}`);
      continue;
    }

    let session: GrandPrixSession = {
      cupId: cup.id,
      speedClass: 3,
      mirror: false,
      humanCount: 0,
      raceIndex: 0,
      pointsBySlot: [0, 0, 0, 0, 0, 0, 0, 0],
      characterIdsBySlot: CHARACTERS.slice(0, 8).map((ch) => ch.id),
      displayNamesBySlot: CHARACTERS.slice(0, 8).map((ch) => ch.displayName),
      completed: false,
    };

    let cupOk = true;
    for (let r = 0; r < 4; r++) {
      const tid = cup.trackIds[r];
      const raceState = normalFinishedStates.get(tid);
      if (!raceState) {
        fail(`Cup ${cup.id}: missing finished race state for track ${tid}`);
        cupOk = false;
        break;
      }
      session = applyRaceToGrandPrixSession(session, raceState);
    }

    if (!cupOk) continue;

    const standings = computeCupStandings(session);
    const totalPts = standings.reduce((acc, s) => acc + s.points, 0);

    if (!session.completed || session.raceIndex !== 4) {
      fail(`Cup ${cup.id}: session did not complete after 4 races`);
      continue;
    }
    if (totalPts !== expectedPointsPerRace * 4) {
      fail(`Cup ${cup.id}: expected total points ${expectedPointsPerRace * 4}, got ${totalPts}`);
      continue;
    }

    for (let i = 0; i < standings.length; i++) {
      if (standings[i].rank !== i + 1) {
        fail(`Cup ${cup.id}: invalid standing rank at index ${i}`);
        cupOk = false;
        break;
      }
      if (i > 0 && standings[i].points > standings[i - 1].points) {
        fail(`Cup ${cup.id}: standings not sorted descending`);
        cupOk = false;
        break;
      }
    }

    const topTrophy = computeTrophyRank(1, standings[0].points);
    const expectedTop = standings[0].points >= 48 ? 'master' : 'gold';
    if (
      topTrophy !== expectedTop ||
      computeTrophyRank(1, 48) !== 'master' ||
      computeTrophyRank(2, standings[1].points) !== 'silver' ||
      computeTrophyRank(3, standings[2].points) !== 'bronze' ||
      computeTrophyRank(4, standings[3].points) !== 'none'
    ) {
      fail(`Cup ${cup.id}: trophy rank computation mismatch`);
      cupOk = false;
    }

    if (cupOk) passedCups++;
  }

  const elapsedMs = performance.now() - t0;
  console.log(
    `[verify:sim] 2. Grand Prix Cups: ${passedCups}/${CUPS.length} passed in ${(elapsedMs / 1000).toFixed(2)}s`
  );
}

// ----------------------------------------------------------------------------
// 3. ALL 9 BATTLE ARENAS x 3 BATTLE MODES (27 RUNS x 600 TICKS)
// ----------------------------------------------------------------------------
function runBattleArenaSoak(): void {
  const t0 = performance.now();
  let passedRuns = 0;
  let totalTicks = 0;

  if (ARENAS.length !== 9) {
    fail(`Battle Arenas: expected 9 arenas, got ${ARENAS.length}`);
  }

  for (let aIdx = 0; aIdx < ARENAS.length; aIdx++) {
    const arena = ARENAS[aIdx];
    const bound = arena.halfSize + 1.0;

    for (let mIdx = 0; mIdx < BATTLE_MODES.length; mIdx++) {
      const battleMode = BATTLE_MODES[mIdx];
      const label = `${arena.id} [${battleMode}]`;

      const world = createSimWorld({
        mode: 'battle',
        battleMode,
        seed: 5000 + aIdx * 10 + mIdx,
        speedClass: 2,
        humanCount: 0,
        totalKarts: 8,
        arena,
        characters: CHARACTERS,
      });

      let runOk = true;
      const steps = START_REV_CONFIG.countdownTotalTicks + BATTLE_SOAK_TICKS;

      for (let t = 0; t < steps; t++) {
        stepSimWorld(world);
        totalTicks++;

        if (!assertFiniteKart(world.state, `Battle ${label}`)) {
          runOk = false;
          break;
        }

        for (let kIdx = 0; kIdx < world.state.karts.length; kIdx++) {
          const k = world.state.karts[kIdx];
          if (Math.abs(k.x) > bound || Math.abs(k.z) > bound) {
            fail(
              `Battle ${label}: kart[${k.id}] escaped arena bounds (x=${k.x.toFixed(2)}, z=${k.z.toFixed(2)}, limit=${bound}) at tick ${world.state.tick}`
            );
            runOk = false;
            break;
          }
          if (!Number.isFinite(k.hp) || !Number.isFinite(k.battleScore) || !Number.isFinite(k.gloveEnergy)) {
            fail(`Battle ${label}: non-finite battle stats on kart[${k.id}]`);
            runOk = false;
            break;
          }
        }
        if (!runOk) break;
      }

      if (runOk) {
        passedRuns++;
      }
    }
  }

  const elapsedMs = performance.now() - t0;
  console.log(
    `[verify:sim] 3. Battle Arenas (9 x 3 modes): ${passedRuns}/${ARENAS.length * BATTLE_MODES.length} passed in ${(elapsedMs / 1000).toFixed(2)}s (ticks=${totalTicks})`
  );
}

// ----------------------------------------------------------------------------
// 4. ALL 16 MISSIONS (450 ACTIVE TICKS EACH)
// ----------------------------------------------------------------------------
function runMissionsSoak(): void {
  const t0 = performance.now();
  let passedMissions = 0;
  let totalTicks = 0;

  if (MISSIONS.length !== 16) {
    fail(`Missions: expected 16 missions, got ${MISSIONS.length}`);
  }

  for (let i = 0; i < MISSIONS.length; i++) {
    const mission = MISSIONS[i];
    const track = mission.trackId ? TRACK_BY_ID[mission.trackId] : undefined;
    const arena = mission.arenaId ? ARENA_BY_ID[mission.arenaId] : undefined;
    const label = `${mission.id} (${mission.missionType})`;

    if (!track && !arena) {
      fail(`Mission ${label}: missing valid trackId/arenaId`);
      continue;
    }

    const world = createSimWorld({
      mode: 'mission',
      seed: 7000 + i,
      mission,
      track,
      arena,
      humanCount: 0,
      characters: CHARACTERS,
      selectedCharacterIds: [mission.characterId],
    });

    let ok = true;
    if (world.state.missionTarget < 1 || world.state.missionTimeLeftTicks <= 0) {
      fail(`Mission ${label}: invalid initial target/timer`);
      ok = false;
    }
    if (mission.missionType === 'bossFight' && world.state.bossHp <= 0) {
      fail(`Mission ${label}: bossHp not initialized`);
      ok = false;
    }

    const steps = START_REV_CONFIG.countdownTotalTicks + MISSION_SOAK_TICKS;
    for (let t = 0; ok && t < steps; t++) {
      stepSimWorld(world);
      totalTicks++;

      if (!assertFiniteKart(world.state, `Mission ${label}`)) {
        ok = false;
        break;
      }
      if (
        !Number.isFinite(world.state.bossX) ||
        !Number.isFinite(world.state.bossY) ||
        !Number.isFinite(world.state.bossZ) ||
        !Number.isFinite(world.state.missionProgress)
      ) {
        fail(`Mission ${label}: non-finite boss/progress state at tick ${world.state.tick}`);
        ok = false;
        break;
      }
      if (arena) {
        const bound = arena.halfSize + 1.0;
        for (let kIdx = 0; kIdx < world.state.karts.length; kIdx++) {
          const k = world.state.karts[kIdx];
          if (Math.abs(k.x) > bound || Math.abs(k.z) > bound) {
            fail(`Mission ${label}: kart[${k.id}] escaped arena bounds`);
            ok = false;
            break;
          }
        }
      }
      if (world.state.phase === 'finished') {
        if (!world.state.missionSucceeded && !world.state.missionFailed) {
          fail(`Mission ${label}: phase=finished without succeeded/failed flag`);
          ok = false;
        }
        break;
      }
    }

    if (ok) passedMissions++;
  }

  const elapsedMs = performance.now() - t0;
  console.log(
    `[verify:sim] 4. Mission Mania: ${passedMissions}/${MISSIONS.length} passed in ${(elapsedMs / 1000).toFixed(2)}s (ticks=${totalTicks})`
  );
}

// ----------------------------------------------------------------------------
// 5. BIT-FOR-BIT FNV-1a REPLAY DETERMINISM CHECK (900 TICKS x 4 MODES)
// ----------------------------------------------------------------------------
function buildReplayTape(length: number): Partial<InputFrame>[] {
  const tape: Partial<InputFrame>[] = new Array(length);
  for (let t = 0; t < length; t++) {
    const inCountdown = t < START_REV_CONFIG.countdownTotalTicks;
    tape[t] = {
      throttle: inCountdown ? (t >= 85 ? 1 : 0) : 1,
      steer: inCountdown ? 0 : Math.sin(t * 0.04) * 0.6,
      hopDrift: !inCountdown && t % 150 >= 30 && t % 150 <= 95,
      useItem: !inCountdown && t % 75 === 10,
    };
  }
  return tape;
}

function runReplay(config: SimInitConfig, tape: readonly Partial<InputFrame>[]): string {
  const world = createSimWorld(config);
  for (let t = 0; t < tape.length; t++) {
    stepSimWorld(world, [tape[t]]);
  }
  return hashSimState(world.state);
}

function runDeterminismVerification(): void {
  const t0 = performance.now();
  const tape = buildReplayTape(DETERMINISM_TICKS);
  const bossMission = MISSIONS.find((m) => m.missionType === 'bossFight') ?? MISSIONS[7];

  const cases: Array<{ name: string; config: SimInitConfig }> = [
    {
      name: 'Normal Race',
      config: {
        mode: 'grandPrix',
        seed: 91001,
        speedClass: 3,
        mirror: false,
        humanCount: 1,
        totalKarts: 8,
        track: TRACKS[0],
        characters: CHARACTERS,
      },
    },
    {
      name: 'Mirror Race',
      config: {
        mode: 'quickRace',
        seed: 91002,
        speedClass: 2,
        mirror: true,
        humanCount: 1,
        totalKarts: 8,
        track: TRACKS[0],
        characters: CHARACTERS,
      },
    },
    {
      name: 'Battle Arena',
      config: {
        mode: 'battle',
        battleMode: 'elimination',
        seed: 91003,
        speedClass: 2,
        humanCount: 1,
        totalKarts: 8,
        arena: ARENAS[0],
        characters: CHARACTERS,
      },
    },
    {
      name: 'Mission BossFight',
      config: {
        mode: 'mission',
        seed: 91004,
        mission: bossMission,
        arena: bossMission.arenaId ? ARENA_BY_ID[bossMission.arenaId] : ARENAS[0],
        humanCount: 1,
        characters: CHARACTERS,
        selectedCharacterIds: [bossMission.characterId],
      },
    },
  ];

  let passed = 0;
  const digests: string[] = [];

  for (const c of cases) {
    const hashA = runReplay(c.config, tape);
    const hashB = runReplay(c.config, tape);
    if (!/^[0-9a-f]{16}$/.test(hashA) || hashA !== hashB) {
      fail(`Determinism (${c.name}): hash mismatch (${hashA} !== ${hashB})`);
    } else {
      passed++;
      digests.push(`${c.name}=${hashA}`);
    }
  }

  const elapsedMs = performance.now() - t0;
  console.log(
    `[verify:sim] 5. Replay Determinism (${DETERMINISM_TICKS} ticks): ${passed}/${cases.length} passed in ${(elapsedMs / 1000).toFixed(2)}s [${digests.join(', ')}]`
  );
}

// ----------------------------------------------------------------------------
// MAIN RUNNER
// ----------------------------------------------------------------------------
function main(): void {
  const start = performance.now();
  console.log('[verify:sim] Starting Krunked Kartz Gate B Full-Catalog Autonomous Soak...');

  const normalFinishedStates = runTrackCatalogSoak();
  runGrandPrixCupValidation(normalFinishedStates);
  runBattleArenaSoak();
  runMissionsSoak();
  runDeterminismVerification();

  const totalSec = ((performance.now() - start) / 1000).toFixed(2);

  if (failures.length > 0) {
    console.error(`[verify:sim] FAILED with ${failures.length} error(s) in ${totalSec}s:`);
    for (const err of failures) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(`[verify:sim] Gate B Full-Catalog Soak PASSED (0 errors) in ${totalSec}s!`);
}

main();
