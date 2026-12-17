// ============================================================================
// RETAIL SIM PARITY BEHAVIORAL BENCHMARKS
// Verifies boost uptime caps (no perma-mushroom chaining), competitive retail
// CPU AI & elastic rubberbanding across 50cc/100cc/150cc, off-road & 5-star
// physics trade-offs, and bit-for-bit FNV-1a replay determinism.
// ============================================================================

import { describe, expect, it } from 'vitest';
import {
  BOOST_CONFIG,
  GOLDEN_BOOST_LIFE_SEC,
  START_REV_CONFIG,
  compileTrackSpline,
  createEmptyInput,
  sampleSplineAtS,
  wrapAngle,
  yawFromDir,
  type InputFrame,
  type SpeedClassId,
} from '../src/contracts/index.js';
import { CHARACTERS, MISSIONS, TRACKS } from '../src/data/index.js';
import {
  createSimWorld,
  hashSimState,
  stepSimWorld,
  triggerDebugPowerup,
} from '../src/sim/index.js';
import { computeAiSpeedFactor } from '../src/sim/ai.js';
import { COUNTER_CURVATURE_GAIN, DRIFT_RADIUS, INNER_CURVATURE_GAIN } from '../src/sim/drift.js';
import { applyKartBoost } from '../src/sim/physics.js';
import { buildOracleDocument } from '../tools/oracle-dump.js';

interface RaceBenchResult {
  p1Rank: number;
  p1TimeSec: number;
  winnerTimeSec: number;
  topCpuTimeSec: number;
  boostUptimeRatio: number;
  perLapBoostRatios: number[];
  maxLapBoostRatio: number;
  goldenUptimeRatio: number;
  driftReleases: number;
  finalHash: string;
}

function runHeadlessBenchmarkRace(opts: {
  speedClass: SpeedClassId;
  trackIdx: number;
  playerMode: 'passive' | 'drifter';
  seed: number;
  laps?: number;
  noItems?: boolean;
}): RaceBenchResult {
  const track = TRACKS[opts.trackIdx];
  const compiled = compileTrackSpline(track, false);
  const world = createSimWorld({
    mode: 'quickRace',
    seed: opts.seed,
    speedClass: opts.speedClass,
    mirror: false,
    laps: opts.laps ?? 3,
    humanCount: 1,
    totalKarts: 8,
    track,
    compiledTrack: compiled,
    characters: CHARACTERS,
    selectedCharacterIds: ['racer-01'],
  });

  const p1 = world.state.karts[0];
  let raceTicks = 0;
  let boostTicks = 0;
  let goldenTicks = 0;
  let driftReleases = 0;
  const lapCount = opts.laps ?? 3;
  const lapTicks = new Array<number>(lapCount).fill(0);
  const lapBoostTicks = new Array<number>(lapCount).fill(0);

  const maxTicks = START_REV_CONFIG.countdownTotalTicks + 60 * 180;
  for (let t = 0; t < maxTicks; t++) {
    let input: Partial<InputFrame> = createEmptyInput();
    if (world.state.phase === 'countdown') {
      if (opts.playerMode === 'drifter' && world.state.countdownTicks <= 105) {
        input = { throttle: 1 };
      }
    } else if (world.state.phase === 'racing') {
      raceTicks++;
      const lookDist = Math.max(18, Math.min(40, 16 + Math.abs(p1.forwardSpeed) * 0.4));
      const lookS = (p1.splineT + lookDist / compiled.totalLength) % 1;
      const target = sampleSplineAtS(compiled, lookS);
      const desiredYaw = yawFromDir(target.x - p1.x, target.z - p1.z);
      const err = wrapAngle(desiredYaw - p1.yaw);
      const steer = Math.max(-1, Math.min(1, -err * 2.3));

      if (opts.playerMode === 'passive') {
        input = { throttle: 1, steer, hopDrift: false, useItem: false };
      } else {
        const near = sampleSplineAtS(compiled, (p1.splineT + 14 / compiled.totalLength) % 1);
        const far = sampleSplineAtS(compiled, (p1.splineT + 46 / compiled.totalLength) % 1);
        const curveSigned = wrapAngle(far.yaw - near.yaw);
        const curveAbs = Math.abs(curveSigned);
        let hopDrift = false;
        let driftSteer = steer;
        if (p1.driftState !== 'none') {
          const driftSign = p1.driftState === 'right' ? 1 : -1;
          const flipped = curveAbs > 0.25 && Math.sign(-curveSigned) !== driftSign;
          const straighten = curveAbs < 0.22 && Math.abs(err) < 0.22;
          const ready =
            (p1.driftTier >= 2 && curveAbs < 0.42) || (p1.driftTier >= 1 && curveAbs < 0.28);
          hopDrift = !(flipped || straighten || ready);
          if (hopDrift) {
            // Pure pursuit with the same look-ahead as the passive driver.
            // Convert the requested curvature to stick input only while drifting.
            const curvature = -2 * Math.sin(err) * driftSign * DRIFT_RADIUS / lookDist;
            const gain = curvature >= 1 ? INNER_CURVATURE_GAIN : COUNTER_CURVATURE_GAIN;
            driftSteer = driftSign * Math.max(-1, Math.min(1, (curvature - 1) / gain));
          }
        } else if (
          p1.grounded &&
          p1.forwardSpeed > 28 &&
          curveAbs > 0.34 &&
          Math.abs(steer) > 0.32 &&
          Math.sign(steer) === Math.sign(-curveSigned)
        ) {
          hopDrift = true;
        }
        const useItem = !opts.noItems && p1.heldItem !== null && Math.abs(driftSteer) < 0.55;
        input = { throttle: 1, steer: driftSteer, hopDrift, useItem };
      }
    }

    const evs = stepSimWorld(world, [input]);
    if (world.state.phase === 'racing') {
      const lapIdx = Math.min(lapCount - 1, p1.lap);
      lapTicks[lapIdx]++;
      if (p1.boostTimer > 0) {
        boostTicks++;
        lapBoostTicks[lapIdx]++;
      }
      if (p1.goldenTimer > 0) goldenTicks++;
      for (const e of evs) {
        if (e.type === 'driftRelease' && e.kartId === 0) driftReleases++;
      }
    }
    if (world.state.phase === 'finished') break;
  }

  expect(world.state.phase).toBe('finished');
  const sorted = [...world.state.karts].sort((a, b) => a.rank - b.rank);
  const topCpu = sorted.find((k) => !k.isHuman)!;
  const perLapBoostRatios = lapTicks.map((t, i) => (t > 0 ? lapBoostTicks[i] / t : 0));

  return {
    p1Rank: p1.rank,
    p1TimeSec: p1.finishTimeSec,
    winnerTimeSec: sorted[0].finishTimeSec,
    topCpuTimeSec: topCpu.finishTimeSec,
    boostUptimeRatio: raceTicks > 0 ? boostTicks / raceTicks : 0,
    perLapBoostRatios,
    maxLapBoostRatio: Math.max(...perLapBoostRatios),
    goldenUptimeRatio: raceTicks > 0 ? goldenTicks / raceTicks : 0,
    driftReleases,
    finalHash: hashSimState(world.state),
  };
}

describe('Retail Sim Parity Behavioral Benchmarks', () => {
  it('eliminates perma-mushroom chaining: normal races never exceed 80% boost uptime and boost3 never triggers Super Golden', () => {
    // 1. Non-stacking overwrite invariant on applyKartBoost
    const world = createSimWorld({
      mode: 'quickRace',
      seed: 8101,
      speedClass: 2,
      humanCount: 1,
      totalKarts: 2,
      track: TRACKS[0],
      characters: CHARACTERS,
    });
    const kart = world.state.karts[0];
    applyKartBoost(kart, 2, 3, BOOST_CONFIG.tierLifeSec[3]); // 2.0s Tier 3
    expect(kart.boostTimer).toBeCloseTo(2.0, 5);
    expect(kart.boostTier).toBe(3);

    // Hitting a Tier-1 pad (1.0s) while 2.0s Tier 3 is active must NOT stack or downgrade
    applyKartBoost(kart, 2, 1, BOOST_CONFIG.tierLifeSec[1]);
    expect(kart.boostTimer).toBeCloseTo(2.0, 5);
    expect(kart.boostTier).toBe(3);

    // Repeating Tier-3 item must overwrite/cap to 2.0s, never add to 4.0s
    applyKartBoost(kart, 2, 3, BOOST_CONFIG.tierLifeSec[3]);
    expect(kart.boostTimer).toBeCloseTo(2.0, 5);

    // 2. boost3 item grants 2.0s Tier 3 Nitro with zero goldenTimer
    for (let i = 0; i < START_REV_CONFIG.countdownTotalTicks; i++) {
      stepSimWorld(world, [createEmptyInput()]);
    }
    kart.boostTimer = 0;
    kart.boostTier = 0;
    triggerDebugPowerup(world, 'boost3', 0);
    stepSimWorld(world, [{ throttle: 1, useItem: true }]);
    expect(kart.goldenTimer).toBe(0);
    expect(kart.boostTier).toBe(3);
    expect(kart.boostTimer).toBeLessThanOrEqual(BOOST_CONFIG.tierLifeSec[3]);

    // 3. Full 3-lap races without item spam hold boost well below 80% uptime across speed classes
    const passive100 = runHeadlessBenchmarkRace({
      speedClass: 2,
      trackIdx: 0,
      playerMode: 'passive',
      seed: 1002,
    });
    const drifter100 = runHeadlessBenchmarkRace({
      speedClass: 2,
      trackIdx: 16,
      playerMode: 'drifter',
      seed: 2002,
    });
    const drifter150 = runHeadlessBenchmarkRace({
      speedClass: 3,
      trackIdx: 0,
      playerMode: 'drifter',
      seed: 1003,
    });
    const tri4Idx = TRACKS.findIndex((t) => t.id === 's16-triangle-4');
    const noItemTri4 = runHeadlessBenchmarkRace({
      speedClass: 2,
      trackIdx: tri4Idx,
      playerMode: 'drifter',
      seed: 1002,
      noItems: true,
    });

    expect(passive100.boostUptimeRatio).toBeLessThan(0.55);
    expect(drifter100.boostUptimeRatio).toBeLessThan(0.8);
    expect(drifter150.boostUptimeRatio).toBeLessThan(0.8);
    expect(passive100.maxLapBoostRatio).toBeLessThan(0.8);
    expect(drifter100.maxLapBoostRatio).toBeLessThan(0.8);
    expect(drifter150.maxLapBoostRatio).toBeLessThan(0.8);
    expect(noItemTri4.maxLapBoostRatio).toBeLessThan(0.8);
    expect(passive100.goldenUptimeRatio).toBe(0);
    expect(drifter100.goldenUptimeRatio).toBe(0);
    expect(drifter150.goldenUptimeRatio).toBe(0);
    expect(noItemTri4.goldenUptimeRatio).toBe(0);
  });

  it('proves passive full-throttle player loses decisively on 100cc and 150cc while clean drifter faces tight pack pressure', () => {
    // 50cc: clean drifter beats pack cleanly on VR Meloon 1
    const drifter50 = runHeadlessBenchmarkRace({
      speedClass: 1,
      trackIdx: 0,
      playerMode: 'drifter',
      seed: 1001,
    });
    expect(drifter50.p1Rank).toBeLessThanOrEqual(2);
    expect(drifter50.driftReleases).toBeGreaterThanOrEqual(4);

    // 100cc: passive driver loses decisively (back half, > 3s behind top CPU)
    const passive100Vr = runHeadlessBenchmarkRace({
      speedClass: 2,
      trackIdx: 0,
      playerMode: 'passive',
      seed: 1002,
    });
    const passive100S16 = runHeadlessBenchmarkRace({
      speedClass: 2,
      trackIdx: 16,
      playerMode: 'passive',
      seed: 2002,
    });
    expect(passive100Vr.p1Rank).toBeGreaterThanOrEqual(5);
    expect(passive100Vr.p1TimeSec - passive100Vr.topCpuTimeSec).toBeGreaterThan(3.0);
    expect(passive100S16.p1Rank).toBeGreaterThanOrEqual(6);
    expect(passive100S16.p1TimeSec - passive100S16.topCpuTimeSec).toBeGreaterThan(3.0);

    // 100cc: clean drifter beats passive decisively and finishes in tight pack contention
    const drifter100S16 = runHeadlessBenchmarkRace({
      speedClass: 2,
      trackIdx: 16,
      playerMode: 'drifter',
      seed: 2002,
    });
    expect(drifter100S16.p1TimeSec).toBeLessThan(passive100S16.p1TimeSec - 4.0);
    expect(drifter100S16.p1Rank).toBeLessThanOrEqual(3);
    expect(Math.abs(drifter100S16.p1TimeSec - drifter100S16.topCpuTimeSec)).toBeLessThan(4.0);

    // 150cc: passive driver gets crushed decisively (6th..8th, well behind leader)
    const passive150Vr = runHeadlessBenchmarkRace({
      speedClass: 3,
      trackIdx: 0,
      playerMode: 'passive',
      seed: 1003,
    });
    const passive150S16 = runHeadlessBenchmarkRace({
      speedClass: 3,
      trackIdx: 16,
      playerMode: 'passive',
      seed: 2003,
    });
    expect(passive150Vr.p1Rank).toBeGreaterThanOrEqual(6);
    expect(passive150Vr.p1TimeSec - passive150Vr.topCpuTimeSec).toBeGreaterThan(4.0);
    expect(passive150S16.p1Rank).toBeGreaterThanOrEqual(6);
    expect(passive150S16.p1TimeSec - passive150S16.topCpuTimeSec).toBeGreaterThan(4.0);

    // 150cc: clean drifter dramatically outperforms passive and battles tight pack pressure
    const drifter150Vr = runHeadlessBenchmarkRace({
      speedClass: 3,
      trackIdx: 0,
      playerMode: 'drifter',
      seed: 1003,
    });
    expect(drifter150Vr.p1TimeSec).toBeLessThan(passive150Vr.p1TimeSec - 3.5);
    expect(drifter150Vr.p1Rank).toBeLessThan(passive150Vr.p1Rank);
    expect(Math.abs(drifter150Vr.p1TimeSec - drifter150Vr.topCpuTimeSec)).toBeLessThan(5.0);
  });

  it('scales retail live-rank elastic rubberbanding across 25cc->150cc, Ultra64 catchup, and respects Super Golden', () => {
    const factors: number[] = [];
    for (const sc of [0, 1, 2, 3] as SpeedClassId[]) {
      const world = createSimWorld({
        mode: 'quickRace',
        seed: 9500 + sc,
        speedClass: sc,
        humanCount: 1,
        totalKarts: 8,
        track: TRACKS[0],
        characters: CHARACTERS,
      });
      const human = world.state.karts[0];
      const cpu2nd = world.state.karts[1];
      human.rank = 1;
      human.totalProgress = 1.45;
      cpu2nd.rank = 2;
      cpu2nd.totalProgress = 1.32;
      factors.push(computeAiSpeedFactor(world.state, cpu2nd, 'super16'));
    }

    // Strict progression across 25cc < 50cc < 100cc < 150cc
    expect(factors[0]).toBeLessThan(factors[1]);
    expect(factors[1]).toBeLessThan(factors[2]);
    expect(factors[2]).toBeLessThan(factors[3]);
    // 150cc chasing 1st-place human exceeds old weak +18% cap
    expect(factors[3]).toBeGreaterThan(1.18);

    // Ultra64 catchup surge exceeds non-Ultra, and drops cleanly when human is Super Golden
    const uWorld = createSimWorld({
      mode: 'quickRace',
      seed: 9510,
      speedClass: 2,
      humanCount: 1,
      totalKarts: 8,
      track: TRACKS[36],
      characters: CHARACTERS,
    });
    const uHuman = uWorld.state.karts[0];
    const uCpu = uWorld.state.karts[1];
    uHuman.rank = 1;
    uHuman.totalProgress = 1.5;
    uCpu.rank = 2;
    uCpu.totalProgress = 1.35;
    const normalCatchup = computeAiSpeedFactor(uWorld.state, uCpu, 'super16');
    const ultraCatchup = computeAiSpeedFactor(uWorld.state, uCpu, 'ultra64');
    expect(ultraCatchup).toBeGreaterThan(normalCatchup);

    uHuman.goldenTimer = 6.0;
    const goldenSuppressed = computeAiSpeedFactor(uWorld.state, uCpu, 'ultra64');
    expect(goldenSuppressed).toBeLessThan(ultraCatchup);
  });

  it('maintains bit-for-bit hashSimState() replay determinism across repeated seeded 50cc/100cc/150cc runs', () => {
    for (const sc of [1, 2, 3] as SpeedClassId[]) {
      const runA = runHeadlessBenchmarkRace({
        speedClass: sc,
        trackIdx: 0,
        playerMode: 'drifter',
        seed: 44000 + sc,
        laps: 1,
      });
      const runB = runHeadlessBenchmarkRace({
        speedClass: sc,
        trackIdx: 0,
        playerMode: 'drifter',
        seed: 44000 + sc,
        laps: 1,
      });
      expect(runA.finalHash).toMatch(/^[0-9a-f]{16}$/);
      expect(runA.finalHash).toBe(runB.finalHash);
      expect(runA.p1TimeSec).toBe(runB.p1TimeSec);
      expect(runA.p1Rank).toBe(runB.p1Rank);
    }
  });

  it('prevents CPU hazard stun softlocks on vr-loconut-2 and completes AI-only races cleanly', () => {
    const locTrack = TRACKS.find((t) => t.id === 'vr-loconut-2')!;
    const locCompiled = compileTrackSpline(locTrack, false);
    const w = createSimWorld({
      mode: 'quickRace',
      seed: 1001,
      speedClass: 2,
      mirror: false,
      laps: 3,
      humanCount: 0,
      totalKarts: 8,
      track: locTrack,
      compiledTrack: locCompiled,
      characters: CHARACTERS,
    });
    for (let i = 0; i < START_REV_CONFIG.countdownTotalTicks; i++) stepSimWorld(w);

    const hazPad = w.trackPads.find((p) => p.kind === 'hazard')!;
    const cpu = w.state.karts[0];
    const sm = sampleSplineAtS(locCompiled, hazPad.s);
    cpu.x = hazPad.x - sm.tx * (hazPad.radius + 0.3);
    cpu.z = hazPad.z - sm.tz * (hazPad.radius + 0.3);
    cpu.y = hazPad.y;
    cpu.prevX = cpu.x;
    cpu.prevZ = cpu.z;
    cpu.yaw = sm.yaw;
    cpu.vx = sm.tx * 5;
    cpu.vz = sm.tz * 5;
    cpu.forwardSpeed = 5;
    cpu.speedToMove = 35;
    cpu.boostTimer = 0;
    cpu.goldenTimer = 0;
    cpu.invulnTimer = 0;
    cpu.spinoutTimer = 0;
    cpu.grounded = true;

    let hits = 0;
    for (let t = 0; t < 60 * 15; t++) {
      const evs = stepSimWorld(w);
      for (const e of evs) {
        if (e.type === 'itemHit' && e.victimId === cpu.id) hits++;
      }
    }
    expect(hits).toBe(1);
    expect(Math.hypot(cpu.x - hazPad.x, cpu.z - hazPad.z)).toBeGreaterThan(25);

    const aiRace = createSimWorld({
      mode: 'quickRace',
      seed: 1001,
      speedClass: 2,
      mirror: false,
      laps: 3,
      humanCount: 0,
      totalKarts: 8,
      track: locTrack,
      compiledTrack: locCompiled,
      characters: CHARACTERS,
    });
    for (let t = 0; t < START_REV_CONFIG.countdownTotalTicks + 60 * 150; t++) {
      stepSimWorld(aiRace);
      if (aiRace.state.phase === 'finished') break;
    }
    expect(aiRace.state.phase).toBe('finished');
    expect(aiRace.state.karts.every((k) => k.finished)).toBe(true);
  });

  it('enforces goldenShroomQuota in mission-07 and mission-15 instead of granting Super Golden on every pickup', () => {
    for (const missionId of ['mission-07', 'mission-15']) {
      const mission = MISSIONS.find((m) => m.id === missionId)!;
      const track = TRACKS.find((t) => t.id === mission.trackId)!;
      expect(track.goldenShroomQuota).toBe(4);
      const w = createSimWorld({
        mode: 'mission',
        seed: 700,
        speedClass: mission.speedClass,
        humanCount: 1,
        totalKarts: 4,
        track,
        mission,
        characters: CHARACTERS,
      });
      for (let i = 0; i < START_REV_CONFIG.countdownTotalTicks; i++) {
        stepSimWorld(w, [createEmptyInput()]);
      }
      const kart = w.state.karts[0];
      const shrooms = w.state.pickups.filter((p) => p.kind === 'goldenShroom');
      expect(shrooms.length).toBeGreaterThanOrEqual(4);

      for (let i = 0; i < 4; i++) {
        kart.x = shrooms[i].x;
        kart.y = shrooms[i].y;
        kart.z = shrooms[i].z;
        kart.prevX = kart.x;
        kart.prevZ = kart.z;
        kart.vx = 0;
        kart.vy = 0;
        kart.vz = 0;
        kart.speedToMove = 0;
        kart.forwardSpeed = 0;
        kart.boostTimer = 0;
        kart.goldenTimer = 0;
        stepSimWorld(w, [createEmptyInput()]);

        if (i < 3) {
          expect(kart.goldenTimer).toBe(0);
          expect(kart.boostTimer).toBeCloseTo(BOOST_CONFIG.shroomSingleBoostSec, 1);
        } else {
          expect(kart.goldenTimer).toBeCloseTo(GOLDEN_BOOST_LIFE_SEC, 1);
        }
      }
    }
  });

  it('keeps oracle extracted sections cleanly separated from measured simConfig blocks', () => {
    const doc = buildOracleDocument();
    expect(doc.groundTruth.speedClasses.simConfig.provenance).toBe('measured');
    expect(doc.groundTruth.handling.simConfig.provenance).toBe('measured');
    expect(doc.groundTruth.drift.simConfig.provenance).toBe('measured');
    expect(doc.groundTruth.boostBalance.simConfig.provenance).toBe('measured');
    expect(doc.groundTruth.aiRubberband.simConfig.provenance).toBe('measured');
    expect(doc.groundTruth.spritesheet.simConfig.provenance).toBe('measured');
    expect(doc.groundTruth.aiRubberband.config.elastic150cc[1]).toBeCloseTo(0.55, 3);
    expect(doc.groundTruth.aiRubberband.config.ultraElastic[1]).toBeCloseTo(0.7, 3);
    expect(doc.groundTruth.aiRubberband.config.catchupMultiplier[0]).toBeCloseTo(4.0, 3);
  });
});
