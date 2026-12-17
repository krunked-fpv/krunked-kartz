import { describe, expect, it } from 'vitest';
import {
  BOOST_CONFIG,
  DRIFT_CONFIG,
  GEARBOX_CURVE,
  GOLDEN_BOOST_LIFE_SEC,
  GroundType,
  HANDLING_CONFIG,
  SLIPSTREAM_CONFIG,
  SPEED_CLASSES,
  STAR_TURN_MULTIPLIERS,
  START_REV_CONFIG,
  TRICK_CONFIG,
  compileTrackSpline,
  createEmptyInput,
  projectPointToSpline,
  sampleSplineAtS,
  wrapAngle,
  type ArenaDef,
  type CharacterDef,
  type EraId,
  type GroundTypeId,
  type InputFrame,
  type SimEvent,
  type SpeedClassId,
  type SplinePoint,
  type StarRating,
  type TrackDef,
} from '../src/contracts/index.js';
import { CHARACTERS, TRACKS, makeTheme } from '../src/data/index.js';
import { createSimWorld, stepSimWorld, triggerDebugPowerup, type SimWorld } from '../src/sim/index.js';
import { computeHandlingTurnMultiplier } from '../src/sim/drift.js';
import { computeKartBaseMaxSpeedToMove, getGearForSpeedToMove } from '../src/sim/physics.js';

function makeTestCharacter(
  id: string,
  topSpeed: StarRating,
  accel: StarRating,
  handling: StarRating
): CharacterDef {
  return {
    ...CHARACTERS[0],
    id,
    stats: { topSpeed, accel, handling },
  };
}

function makeOpenArena(halfSize = 10000, era: EraId = 'super16'): ArenaDef {
  return {
    id: `test-open-arena-${era}`,
    name: 'Open Proving Ground',
    era,
    layoutKind: 'super16',
    manifoldShape: 'flat',
    sourceSceneId: 'test',
    halfSize,
    theme: makeTheme(era),
    spawnPoints: [
      { x: 0, y: 0, z: 0, yaw: 0 },
      { x: 0, y: 0, z: 12, yaw: 0 },
      { x: 8, y: 0, z: 0, yaw: 0 },
      { x: -8, y: 0, z: 0, yaw: 0 },
    ],
    itemPadCoords: [],
    obstacles: [],
    musicTrackId: 'battle',
  };
}

function makeOvalTrack(opts: {
  id?: string;
  era?: EraId;
  radius?: number;
  halfWidth?: number;
  offroadMargin?: number;
  surface?: GroundTypeId;
  offroadSurface?: GroundTypeId;
  wallLeft?: boolean;
  wallRight?: boolean;
  isBoostPad?: boolean;
  conveyorDir?: number;
} = {}): TrackDef {
  const era = opts.era ?? 'super16';
  const r = opts.radius ?? 140;
  const pts: SplinePoint[] = [];
  const count = 16;
  for (let i = 0; i < count; i++) {
    // Closed circle tangent at i=0 points +Z: (r*(1-cos(a)), r*sin(a))
    const a = (i / count) * Math.PI * 2;
    pts.push({
      x: Number((r * (1 - Math.cos(a))).toFixed(3)),
      y: 0,
      z: Number((r * Math.sin(a)).toFixed(3)),
      halfWidth: opts.halfWidth ?? 14,
      offroadMargin: opts.offroadMargin ?? 12,
      surface: opts.surface ?? GroundType.Road,
      offroadSurface: opts.offroadSurface ?? GroundType.Grass,
      wallLeft: opts.wallLeft ?? false,
      wallRight: opts.wallRight ?? false,
      isBoostPad: opts.isBoostPad ?? false,
      conveyorDir: opts.conveyorDir ?? 0,
    });
  }

  return {
    id: opts.id ?? 'test-oval',
    name: 'Test Oval',
    cupId: 'cup-s16-square',
    trackIndexInCup: 0,
    era,
    sourceSceneId: 'test',
    sourceTrackIndex: 0,
    laps: 3,
    musicTrackId: 'race',
    theme: makeTheme(era, { flatMode7: true }),
    controlPoints: pts,
    features: [],
    scenery: [],
    ringQuota: 10,
    goldenShroomQuota: 1,
    parTimeSec: 60,
    devGhostSeed: 12345,
  };
}

function skipCountdown(world: SimWorld): void {
  for (let i = 0; i < START_REV_CONFIG.countdownTotalTicks; i++) {
    stepSimWorld(world, [createEmptyInput()]);
  }
  expect(world.state.phase).toBe('racing');
}

function stepMany(
  world: SimWorld,
  ticks: number,
  inputFn: (tickOffset: number) => Partial<InputFrame>[] = () => [{ throttle: 1 }]
): SimEvent[] {
  const collected: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    const evs = stepSimWorld(world, inputFn(i));
    collected.push(...evs);
  }
  return collected;
}

describe('Core Kart Physics & Kinematics', () => {
  it('scales 8-gear gearbox acceleration curve across 25cc, 50cc, 100cc, and 150cc', () => {
    expect(SPEED_CLASSES).toHaveLength(4);
    expect(GEARBOX_CURVE).toHaveLength(8);

    const topSpeedChar = makeTestCharacter('racer-speed-5', 5, 4, 3);
    const terminalSpeeds: number[] = [];

    for (const spec of SPEED_CLASSES) {
      const world = createSimWorld({
        mode: 'battle',
        battleMode: 'elimination',
        seed: 101 + spec.id,
        speedClass: spec.id,
        humanCount: 1,
        totalKarts: 2,
        arena: makeOpenArena(10000, 'super16'),
        characters: [topSpeedChar, CHARACTERS[1]],
      });
      // Keep opponent far away so karts don't bump
      world.state.karts[1].x = 5000;
      world.state.karts[1].z = 5000;

      skipCountdown(world);

      const seenGears = new Set<number>([world.state.karts[0].gear]);
      let prevSpeed = -1;
      for (let t = 0; t < 1900; t++) {
        stepSimWorld(world, [{ throttle: 1 }]);
        const k = world.state.karts[0];
        seenGears.add(k.gear);
        expect(k.speedToMove).toBeGreaterThanOrEqual(prevSpeed - 1e-6);
        prevSpeed = k.speedToMove;
      }

      const k = world.state.karts[0];
      const expectedSpeedToMove = computeKartBaseMaxSpeedToMove(spec.id, 5);
      expect(k.gear).toBe(getGearForSpeedToMove(expectedSpeedToMove));
      for (let g = 0; g <= spec.maxTopGear; g++) {
        expect(seenGears.has(g)).toBe(true);
      }
      expect(k.speedToMove).toBeCloseTo(expectedSpeedToMove, 1);
      const battleScale = spec.id === 0 ? 0.70 : 0.65;
      expect(k.forwardSpeed).toBeCloseTo(expectedSpeedToMove * spec.speedMultiplier * battleScale, 0);
      terminalSpeeds.push(k.forwardSpeed);
    }

    expect(terminalSpeeds[0]).toBeLessThan(terminalSpeeds[1]);
    expect(terminalSpeeds[1]).toBeLessThan(terminalSpeeds[2]);
    expect(terminalSpeeds[2]).toBeLessThan(terminalSpeeds[3]);

    // Ultra 64 uses ultraSpeedIncBy for faster gear climb than Super 16
    const runEraClimb = (era: EraId): number => {
      const world = createSimWorld({
        mode: 'battle',
        battleMode: 'elimination',
        seed: 202,
        speedClass: 3,
        humanCount: 1,
        totalKarts: 2,
        arena: makeOpenArena(10000, era),
        characters: [makeTestCharacter('racer-mid', 3, 3, 3), CHARACTERS[1]],
      });
      world.state.karts[1].x = 5000;
      skipCountdown(world);
      stepMany(world, 60, () => [{ throttle: 1 }]);
      return world.state.karts[0].speedToMove;
    };

    expect(runEraClimb('ultra64')).toBeGreaterThan(runEraClimb('super16'));
  });

  it('scales 5-star topSpeed, accel, and handling including Ultra 64 +0.3*(stars-1) turn bonus', () => {
    // 1. Top speed stars (150cc)
    const runTopSpeed = (stars: StarRating): number => {
      const world = createSimWorld({
        mode: 'battle',
        battleMode: 'elimination',
        seed: 301,
        speedClass: 3,
        humanCount: 1,
        totalKarts: 2,
        arena: makeOpenArena(10000, 'super16'),
        characters: [makeTestCharacter(`spd-${stars}`, stars, 3, 3), CHARACTERS[1]],
      });
      world.state.karts[1].x = 5000;
      skipCountdown(world);
      stepMany(world, 900, () => [{ throttle: 1 }]);
      return world.state.karts[0].forwardSpeed;
    };
    const spd1 = runTopSpeed(1);
    const spd3 = runTopSpeed(3);
    const spd5 = runTopSpeed(5);
    expect(spd5).toBeGreaterThan(spd3);
    expect(spd3).toBeGreaterThan(spd1);

    // 2. Acceleration stars
    const runAccel = (stars: StarRating): number => {
      const world = createSimWorld({
        mode: 'battle',
        battleMode: 'elimination',
        seed: 302,
        speedClass: 3,
        humanCount: 1,
        totalKarts: 2,
        arena: makeOpenArena(10000, 'super16'),
        characters: [makeTestCharacter(`acc-${stars}`, 3, stars, 3), CHARACTERS[1]],
      });
      world.state.karts[1].x = 5000;
      skipCountdown(world);
      stepMany(world, 90, () => [{ throttle: 1 }]);
      return world.state.karts[0].speedToMove;
    };
    const acc1 = runAccel(1);
    const acc3 = runAccel(3);
    const acc5 = runAccel(5);
    expect(acc5).toBeGreaterThan(acc3);
    expect(acc3).toBeGreaterThan(acc1);

    // 3. Handling stars + STAR_TURN_MULTIPLIERS + Ultra 64 +0.3*(stars-1) bonus
    for (let s = 1; s <= 5; s++) {
      const super16Mult = computeHandlingTurnMultiplier(s, 'super16');
      const ultra64Mult = computeHandlingTurnMultiplier(s, 'ultra64');
      const scale = HANDLING_CONFIG.steeringMultiplier2022 * 0.78;
      expect(super16Mult).toBeCloseTo(STAR_TURN_MULTIPLIERS[s - 1] * scale, 6);
      expect(ultra64Mult - super16Mult).toBeCloseTo(
        HANDLING_CONFIG.ultraTurnStarBonus * (s - 1) * scale,
        6
      );
    }

    const measureTurnRad = (stars: StarRating, era: EraId): number => {
      const world = createSimWorld({
        mode: 'battle',
        battleMode: 'elimination',
        seed: 303,
        speedClass: 2,
        humanCount: 1,
        totalKarts: 2,
        arena: makeOpenArena(10000, era),
        characters: [makeTestCharacter(`han-${stars}`, 3, 3, stars), CHARACTERS[1]],
      });
      world.state.karts[1].x = 5000;
      skipCountdown(world);
      stepMany(world, 120, () => [{ throttle: 1 }]);
      const yawBefore = world.state.karts[0].yaw;
      stepMany(world, 25, () => [{ throttle: 1, steer: 1 }]);
      const yawAfter = world.state.karts[0].yaw;
      // Steer right (+1) decreases yaw
      return wrapAngle(yawBefore - yawAfter);
    };

    const turn1 = measureTurnRad(1, 'super16');
    const turn3 = measureTurnRad(3, 'super16');
    const turn5 = measureTurnRad(5, 'super16');
    const turn5Ultra = measureTurnRad(5, 'ultra64');
    expect(turn1).toBeGreaterThan(0);
    expect(turn5).toBeGreaterThan(turn3);
    expect(turn3).toBeGreaterThan(turn1);
    expect(turn5Ultra).toBeGreaterThan(turn5 * 1.5);
  });

  it('triggers Start-Rev sweet-spot launch boost AND 42-tick over-rev stall', () => {
    // 1. Sweet spot: hold gas for last 105 ticks (1.75s -> charge ~0.98, gear 6)
    const sweetWorld = createSimWorld({
      mode: 'timeTrial',
      seed: 401,
      speedClass: 2,
      humanCount: 1,
      totalKarts: 1,
      track: makeOvalTrack(),
      characters: [CHARACTERS[0]],
    });

    const sweetEvents: SimEvent[] = [];
    for (let t = 0; t < START_REV_CONFIG.countdownTotalTicks; t++) {
      const revving = t >= 75;
      sweetEvents.push(...stepSimWorld(sweetWorld, [{ throttle: revving ? 1 : 0 }]));
    }

    const sweetKart = sweetWorld.state.karts[0];
    expect(sweetWorld.state.phase).toBe('racing');
    expect(sweetKart.startRevStallTicks).toBe(0);
    expect(sweetKart.boostTimer).toBeGreaterThan(1.0);
    expect(sweetKart.boostTier).toBe(2);
    expect(sweetKart.speedToMove).toBeGreaterThanOrEqual(GEARBOX_CURVE[3].speedToMoveMax);
    expect(sweetEvents.some((e) => e.type === 'raceGo')).toBe(true);
    expect(
      sweetEvents.some((e) => e.type === 'boostTrigger' && e.source === 'start' && e.kartId === 0)
    ).toBe(true);

    // 2. Over-rev: hold gas for all 180 ticks -> charge > 1.35 -> 42-tick stall
    const stallWorld = createSimWorld({
      mode: 'timeTrial',
      seed: 402,
      speedClass: 2,
      humanCount: 1,
      totalKarts: 1,
      track: makeOvalTrack(),
      characters: [CHARACTERS[0]],
    });

    for (let t = 0; t < START_REV_CONFIG.countdownTotalTicks; t++) {
      stepSimWorld(stallWorld, [{ throttle: 1 }]);
    }

    const stallKart = stallWorld.state.karts[0];
    expect(stallWorld.state.phase).toBe('racing');
    expect(stallKart.startRevStallTicks).toBe(START_REV_CONFIG.stallTicks);
    expect(stallKart.startRevStallTicks).toBe(42);
    expect(stallKart.boostTimer).toBe(0);
    expect(stallKart.speedToMove).toBe(0);

    // Stays stalled for 41 ticks despite full throttle
    stepMany(stallWorld, 41, () => [{ throttle: 1 }]);
    expect(stallKart.startRevStallTicks).toBe(1);
    expect(stallKart.speedToMove).toBe(0);

    // Tick 42 finishes stall; tick 43 drives forward cleanly
    stepSimWorld(stallWorld, [{ throttle: 1 }]);
    expect(stallKart.startRevStallTicks).toBe(0);
    stepMany(stallWorld, 15, () => [{ throttle: 1 }]);
    expect(stallKart.speedToMove).toBeGreaterThan(20);
  });

  it.each([
    ['vr', 0, -1, 'left'],
    ['super16', 8, 1, 'right'],
    ['advance', 30, -1, 'left'],
    ['ultra64', 31, 1, 'none'],
  ] as const)('allows one hop and 15 ticks of landing grace in %s (steer tick %i)', (era, turnTick, steer, expected) => {
    const world = createSimWorld({
      mode: 'battle', battleMode: 'elimination', seed: 411, speedClass: 2,
      humanCount: 1, totalKarts: 2, arena: makeOpenArena(10000, era), characters: CHARACTERS,
    });
    world.state.karts[1].x = 5000;
    skipCountdown(world);
    const kart = world.state.karts[0];
    stepMany(world, 65);
    if (turnTick === 0) stepSimWorld(world, [{ throttle: 1, steer }]);
    let hops = 0;
    for (let t = 0; t < 40; t++) {
      const events = stepSimWorld(world, [{ throttle: 1, steer: t >= turnTick ? steer : 0, hopDrift: true }]);
      hops += events.filter(e => e.type === 'hop' && e.kartId === 0).length;
      expect(kart.grounded).toBe(t >= 15);
      expect(kart.driftState).toBe(t >= turnTick ? expected : 'none');
    }
    expect(hops).toBe(1);
  });

  it.each([false, true])('carves tight, neutral and nearly straight arcs between real rails (mirror %s)', mirror => {
    const sign = mirror ? 1 : -1;
    function drive(radius: number, steer: number) {
      const track = makeOvalTrack({ radius, halfWidth: 12, wallLeft: true, wallRight: true });
      const world = createSimWorld({
        mode: 'timeTrial', seed: 42, speedClass: 2, mirror, humanCount: 1,
        totalKarts: 1, track, characters: [CHARACTERS[0]],
      });
      skipCountdown(world);
      const kart = world.state.karts[0];
      const spline = world.compiledTrack!;
      const start = sampleSplineAtS(spline, 0);
      Object.assign(kart, {
        x: start.x, z: start.z, yaw: start.yaw, splineT: 0, speedToMove: 350,
        forwardSpeed: 49, vx: 49 * start.tx, vz: 49 * start.tz,
      });
      let maxError = 0;
      const events = stepMany(world, 108, t => {
        const proj = projectPointToSpline(spline, kart.x, kart.z, kart.splineT, kart.y);
        maxError = Math.max(maxError, Math.abs(proj.lateral));
        return [{ throttle: 1, steer: sign * (t === 0 ? 0.2 : steer), hopDrift: true }];
      });
      expect(events.some(e => e.type === 'wallHit')).toBe(false);
      expect(maxError).toBeLessThan(5);
      expect(kart.forwardSpeed).toBeGreaterThan(48);
      return -sign * wrapAngle(Math.atan2(kart.vx, kart.vz) - start.yaw);
    }
    expect(drive(34, 1)).toBeGreaterThan(2.4);
    const neutral = drive(74, 0);
    expect(neutral).toBeGreaterThan(1.1);
    expect(neutral).toBeLessThan(1.35);
    expect(drive(1200, -1)).toBeLessThan(0.12);
  });

  it('charges from lock at 0.45/1.05/1.70s, 1.35x faster inward, and releases each tier', () => {
    const runDriftToTier = (targetTier: 1 | 2 | 3, steer = 0) => {
      const world = createSimWorld({
        mode: 'battle',
        battleMode: 'elimination',
        seed: 500 + targetTier,
        speedClass: 2,
        humanCount: 1,
        totalKarts: 2,
        arena: makeOpenArena(10000, 'super16'),
        characters: [CHARACTERS[1], CHARACTERS[0]],
      });
      world.state.karts[1].x = 5000;
      skipCountdown(world);

      // Reach cruise speed above MIN_DRIFT_SPEED
      stepMany(world, 120, () => [{ throttle: 1 }]);
      const kart = world.state.karts[0];
      expect(kart.forwardSpeed).toBeGreaterThan(20);

      // Press hopDrift + steer right to hop & enter right drift
      const hopEvents = stepSimWorld(world, [{ throttle: 1, steer: 1, hopDrift: true }]);
      expect(hopEvents.some((e) => e.type === 'hop' && e.kartId === 0)).toBe(true);
      expect(kart.hopActive).toBe(true);
      expect(kart.grounded).toBe(false);
      expect(kart.driftState).toBe('right');

      // Count the lock tick as part of the charge.
      const tierChargeAtHit: Record<number, number> = {};
      const tierTickAtHit: Record<number, number> = {};
      let ticks = 1;
      while (kart.driftTier < targetTier && ticks < 320) {
        const evs = stepSimWorld(world, [{ throttle: 1, steer, hopDrift: true }]);
        ticks++;
        for (const ev of evs) {
          if (ev.type === 'driftTierUp' && ev.kartId === 0) {
            tierChargeAtHit[ev.tier] = kart.driftChargeSec;
            tierTickAtHit[ev.tier] = ticks;
          }
        }
      }

      expect(kart.driftTier).toBe(targetTier);
      if (targetTier >= 1) {
        expect(tierChargeAtHit[1]).toBeCloseTo(DRIFT_CONFIG.chargeGoalSec * DRIFT_CONFIG.tier1Ratio, 1);
      }
      if (targetTier >= 2) {
        expect(tierChargeAtHit[2]).toBeCloseTo(DRIFT_CONFIG.chargeGoalSec * DRIFT_CONFIG.tier2Ratio, 1);
      }
      if (targetTier >= 3) {
        expect(tierChargeAtHit[3]).toBeCloseTo(DRIFT_CONFIG.chargeGoalSec * DRIFT_CONFIG.tier3Ratio, 1);
        expect(Object.values(tierTickAtHit)).toEqual(steer ? [20, 47, 76] : [27, 63, 102]);
      }

      // Release hopDrift to fire boost
      const releaseEvents = stepSimWorld(world, [{ throttle: 1, steer: 0, hopDrift: false }]);
      expect(
        releaseEvents.some((e) => e.type === 'driftRelease' && e.kartId === 0 && e.tier === targetTier)
      ).toBe(true);
      expect(kart.driftState).toBe('none');
      expect(kart.boostTier).toBe(targetTier);
      expect(kart.boostTimer).toBeCloseTo(BOOST_CONFIG.tierLifeSec[targetTier], 5);
    };

    runDriftToTier(1);
    runDriftToTier(2);
    runDriftToTier(3);
    runDriftToTier(3, 1);

    // Verify hop impulse scales with era multiplier (ultra64 1.4x > super16 1.2x)
    const getHopVy = (era: EraId): number => {
      const w = createSimWorld({
        mode: 'battle',
        battleMode: 'elimination',
        seed: 510,
        humanCount: 1,
        totalKarts: 2,
        arena: makeOpenArena(10000, era),
        characters: [CHARACTERS[0], CHARACTERS[1]],
      });
      w.state.karts[1].x = 5000;
      skipCountdown(w);
      stepSimWorld(w, [{ throttle: 1, hopDrift: true }]);
      // vy has 1 tick of hop gravity applied during stepKartPhysics
      return w.state.karts[0].vy;
    };
    expect(getHopVy('ultra64')).toBeGreaterThan(getHopVy('advance'));
    expect(getHopVy('advance')).toBeGreaterThan(getHopVy('super16'));
  });

  it('builds slipstream (3.0s -> 3.5s boost) and respects 1.0s grace period before decaying', () => {
    const world = createSimWorld({
      mode: 'battle',
      battleMode: 'elimination',
      seed: 601,
      speedClass: 2,
      humanCount: 2,
      totalKarts: 2,
      arena: makeOpenArena(10000, 'super16'),
      characters: [CHARACTERS[0], CHARACTERS[0]],
      selectedCharacterIds: [CHARACTERS[0].id, CHARACTERS[0].id],
    });
    skipCountdown(world);

    const trailer = world.state.karts[0];
    const leader = world.state.karts[1];
    // Place trailer 12m directly behind leader along +Z at equal cruising speed
    trailer.x = 0;
    trailer.z = 0;
    trailer.yaw = 0;
    trailer.speedToMove = 320;
    trailer.vz = 42;
    trailer.forwardSpeed = 42;

    leader.x = 0;
    leader.z = 12;
    leader.yaw = 0;
    leader.speedToMove = 320;
    leader.vz = 42;
    leader.forwardSpeed = 42;

    // Draft for 60 ticks (1.0s): windcone visual activates (>= 0.5s)
    stepMany(world, 60, () => [{ throttle: 1 }, { throttle: 1 }]);
    expect(trailer.slipstreamTimer).toBeCloseTo(1.0, 2);
    expect(trailer.slipstreamActive).toBe(true);
    expect(trailer.slipstreamGraceTimer).toBeCloseTo(SLIPSTREAM_CONFIG.graceSec, 2);

    // Break slipstream by moving leader laterally out of cone
    leader.x = 25;
    const savedTimer = trailer.slipstreamTimer;

    // Within 1.0s grace period (55 ticks): timer must NOT decay yet
    stepMany(world, 55, () => [{ throttle: 1 }, { throttle: 1 }]);
    expect(trailer.slipstreamTimer).toBeCloseTo(savedTimer, 5);
    expect(trailer.slipstreamGraceTimer).toBeGreaterThan(0);

    // Step 65 more ticks (past grace + ~1.0s decay @ 0.5/s)
    stepMany(world, 65, () => [{ throttle: 1 }, { throttle: 1 }]);
    expect(trailer.slipstreamGraceTimer).toBe(0);
    expect(trailer.slipstreamTimer).toBeLessThan(savedTimer - 0.35);

    // Now re-align directly behind leader and draft all the way to 3.0s trigger!
    trailer.slipstreamTimer = 0;
    trailer.slipstreamGraceTimer = 0;
    leader.x = trailer.x;
    leader.z = trailer.z + 10;

    let triggered = false;
    for (let t = 0; t < 185; t++) {
      // Keep leader consistently ~10m ahead so trailer stays inside drafting cone
      leader.x = trailer.x;
      leader.z = trailer.z + 10;
      const evs = stepSimWorld(world, [{ throttle: 1 }, { throttle: 1 }]);
      if (evs.some((e) => e.type === 'slipstreamTrigger' && e.kartId === 0)) {
        triggered = true;
        expect(t + 1).toBeGreaterThanOrEqual(178);
        expect(t + 1).toBeLessThanOrEqual(182);
        expect(trailer.boostTimer).toBeCloseTo(SLIPSTREAM_CONFIG.boostLifeSec, 2);
        // Retail SlipstreamBoost: Tier 1 on non-Ultra tracks (super16), Tier 2 on Ultra64
        expect(trailer.boostTier).toBe(SLIPSTREAM_CONFIG.nonUltraBoostTier);
        expect(trailer.slipstreamTimer).toBe(0);
        break;
      }
    }
    expect(triggered).toBe(true);
  });

  it('enforces ground surfaces: off-road drag, boost/golden immunity, ice slip, boost pad, conveyor, and <=1.2s pitfall/lava respawn', () => {
    const measureSteadySpeed = (
      surface: GroundTypeId,
      offroadSurface: GroundTypeId,
      placeOffroad: boolean,
      golden = false
    ): number => {
      const track = makeOvalTrack({ surface, offroadSurface, radius: 300, halfWidth: 14, offroadMargin: 20 });
      const compiled = compileTrackSpline(track, false);
      const world = createSimWorld({
        mode: 'timeTrial',
        seed: 701,
        speedClass: 2,
        humanCount: 1,
        totalKarts: 1,
        track,
        compiledTrack: compiled,
        characters: [CHARACTERS[0]],
      });
      skipCountdown(world);
      const kart = world.state.karts[0];
      // Start from cruising top speed so both on-road cruise and off-road drag settle cleanly
      kart.speedToMove = computeKartBaseMaxSpeedToMove(2, CHARACTERS[0].stats.topSpeed);
      if (golden) {
        // Super Golden overdrive (earned via Golden Shroom goal in retail) grants sustained off-road immunity
        kart.goldenTimer = GOLDEN_BOOST_LIFE_SEC;
      }
      for (let t = 0; t < 300; t++) {
        // Keep kart aligned on spline tangent at desired lateral offset
        const proj = projectPointToSpline(compiled, kart.x, kart.z, kart.splineT, kart.y);
        const targetLat = placeOffroad ? proj.sample.halfWidth + 4.5 : 0;
        const hLen = Math.hypot(proj.sample.rx, proj.sample.rz) || 1;
        kart.x = proj.sample.x + (proj.sample.rx / hLen) * targetLat;
        kart.z = proj.sample.z + (proj.sample.rz / hLen) * targetLat;
        kart.yaw = proj.sample.yaw;
        stepSimWorld(world, [{ throttle: 1 }]);
      }
      return kart.forwardSpeed;
    };

    const roadSpeed = measureSteadySpeed(GroundType.Road, GroundType.Grass, false, false);
    const grassSpeed = measureSteadySpeed(GroundType.Road, GroundType.Grass, true, false);
    const sandSpeed = measureSteadySpeed(GroundType.Road, GroundType.Sand, true, false);
    const goldenSandSpeed = measureSteadySpeed(GroundType.Road, GroundType.Sand, true, true);

    expect(grassSpeed).toBeLessThan(roadSpeed * 0.65);
    expect(sandSpeed).toBeLessThan(grassSpeed);
    expect(goldenSandSpeed).toBeGreaterThan(roadSpeed);

    // Ice slip: lateral slide persists much longer on Ice (grip 0.22) than Road (grip 1.0)
    const measureSlipRatio = (surface: GroundTypeId): number => {
      const track = makeOvalTrack({ surface, radius: 500, halfWidth: 60 });
      const world = createSimWorld({
        mode: 'timeTrial',
        seed: 702,
        speedClass: 2,
        humanCount: 1,
        totalKarts: 1,
        track,
        characters: [CHARACTERS[0]],
      });
      skipCountdown(world);
      stepMany(world, 120, () => [{ throttle: 1 }]);
      stepMany(world, 15, () => [{ throttle: 1, steer: 1 }]);
      const k = world.state.karts[0];
      const headingFwdX = Math.sin(k.yaw);
      const headingFwdZ = Math.cos(k.yaw);
      const speed = Math.hypot(k.vx, k.vz) || 1;
      const dot = (k.vx * headingFwdX + k.vz * headingFwdZ) / speed;
      return 1 - dot; // larger = more sideways slip!
    };
    expect(measureSlipRatio(GroundType.Ice)).toBeGreaterThan(measureSlipRatio(GroundType.Road) * 3);

    // Boost pad trigger
    const boostTrack = makeOvalTrack({ isBoostPad: true, radius: 300 });
    const boostWorld = createSimWorld({
      mode: 'timeTrial',
      seed: 703,
      humanCount: 1,
      totalKarts: 1,
      track: boostTrack,
      characters: [CHARACTERS[0]],
    });
    skipCountdown(boostWorld);
    const boostEvs = stepMany(boostWorld, 5, () => [{ throttle: 1 }]);
    expect(boostEvs.some((e) => e.type === 'boostTrigger' && e.source === 'pad')).toBe(true);
    expect(boostWorld.state.karts[0].boostTimer).toBeGreaterThan(0.5);

    // Conveyor lateral push
    const runConveyorLateral = (conveyorDir: number): number => {
      const track = makeOvalTrack({
        surface: conveyorDir === 0 ? GroundType.Road : GroundType.Conveyor,
        conveyorDir,
        radius: 500,
        halfWidth: 40,
      });
      const compiled = compileTrackSpline(track, false);
      const world = createSimWorld({
        mode: 'timeTrial',
        seed: 704,
        humanCount: 1,
        totalKarts: 1,
        track,
        compiledTrack: compiled,
        characters: [CHARACTERS[0]],
      });
      skipCountdown(world);
      const startProj = projectPointToSpline(compiled, world.state.karts[0].x, world.state.karts[0].z, 0);
      stepMany(world, 45, () => [createEmptyInput()]);
      const endProj = projectPointToSpline(compiled, world.state.karts[0].x, world.state.karts[0].z, 0);
      return endProj.lateral - startProj.lateral;
    };
    const neutralLat = runConveyorLateral(0);
    const pushRightLat = runConveyorLateral(1);
    const pushLeftLat = runConveyorLateral(-1);
    expect(pushRightLat).toBeGreaterThan(neutralLat + 3.0);
    expect(pushLeftLat).toBeLessThan(neutralLat - 3.0);

    // Pitfall & Lava <= 1.2s safe-point tow respawn
    for (const hazardSurface of [GroundType.Pitfall, GroundType.Lava] as const) {
      const pitTrack = makeOvalTrack({
        surface: GroundType.Road,
        offroadSurface: hazardSurface,
        halfWidth: 12,
        offroadMargin: 12,
      });
      const compiled = compileTrackSpline(pitTrack, false);
      const pitWorld = createSimWorld({
        mode: 'timeTrial',
        seed: 705,
        humanCount: 1,
        totalKarts: 1,
        track: pitTrack,
        compiledTrack: compiled,
        characters: [CHARACTERS[0]],
      });
      skipCountdown(pitWorld);
      const k = pitWorld.state.karts[0];
      // Drive briefly on safe road to record safe respawn point
      stepMany(pitWorld, 20, () => [{ throttle: 1 }]);
      const safeX = k.safeX;
      const safeZ = k.safeZ;

      // Move off road into Pitfall/Lava beyond halfWidth + 1.2
      const proj = projectPointToSpline(compiled, k.x, k.z, k.splineT, k.y);
      const hLen = Math.hypot(proj.sample.rx, proj.sample.rz) || 1;
      k.x = proj.sample.x + (proj.sample.rx / hLen) * (proj.sample.halfWidth + 4.0);
      k.z = proj.sample.z + (proj.sample.rz / hLen) * (proj.sample.halfWidth + 4.0);

      const evs = stepSimWorld(pitWorld, [{ throttle: 1 }]);
      expect(evs.some((e) => e.type === 'pitfallRespawn' && e.kartId === 0)).toBe(true);
      expect(k.respawnTimer).toBeGreaterThan(0);
      expect(k.respawnTimer).toBeLessThanOrEqual(1.2);

      // Must complete tow back to safe point within <= 72 ticks (1.2s @ 60Hz)
      let ticksToRecover = 0;
      while (k.respawnTimer > 0 && ticksToRecover < 75) {
        stepSimWorld(pitWorld, [{ throttle: 1 }]);
        ticksToRecover++;
      }
      expect(ticksToRecover).toBeLessThanOrEqual(72);
      expect(k.respawnTimer).toBe(0);
      expect(Math.hypot(k.x - safeX, k.z - safeZ)).toBeLessThan(2.0);
      expect(k.invulnTimer).toBeGreaterThan(0);
    }
  });

  it('prevents wall tunneling and sticking via swept anti-stick WallDeflect with zero NaN/Infinity', () => {
    // 1. Walled track head-on slam under Super Golden overdrive
    const walledTrack = makeOvalTrack({ wallLeft: true, wallRight: true, halfWidth: 12 });
    const compiled = compileTrackSpline(walledTrack, false);
    const trackWorld = createSimWorld({
      mode: 'timeTrial',
      seed: 801,
      speedClass: 3,
      humanCount: 1,
      totalKarts: 1,
      track: walledTrack,
      compiledTrack: compiled,
      characters: [CHARACTERS[2]],
    });
    skipCountdown(trackWorld);
    triggerDebugPowerup(trackWorld, 'boost3', 0);
    stepSimWorld(trackWorld, [{ throttle: 1, useItem: true }]);

    const k = trackWorld.state.karts[0];
    // Turn directly perpendicular toward right wall
    k.yaw = wrapAngle(k.yaw - Math.PI * 0.5);

    let wallHits = 0;
    for (let t = 0; t < 240; t++) {
      const evs = stepSimWorld(trackWorld, [{ throttle: 1, steer: 0.3 }]);
      if (evs.some((e) => e.type === 'wallHit')) wallHits++;

      expect(Number.isFinite(k.x)).toBe(true);
      expect(Number.isFinite(k.y)).toBe(true);
      expect(Number.isFinite(k.z)).toBe(true);
      expect(Number.isFinite(k.vx)).toBe(true);
      expect(Number.isFinite(k.vz)).toBe(true);

      const proj = projectPointToSpline(compiled, k.x, k.z, k.splineT, k.y);
      expect(Math.abs(proj.lateral)).toBeLessThanOrEqual(proj.sample.halfWidth + 0.25);
    }
    expect(wallHits).toBeGreaterThan(0);
    expect(Math.hypot(k.vx, k.vz)).toBeGreaterThan(1);

    // 2. Arena perimeter slam under boost3
    const smallArena = makeOpenArena(40, 'ultra64');
    const arenaWorld = createSimWorld({
      mode: 'battle',
      battleMode: 'elimination',
      seed: 802,
      speedClass: 3,
      humanCount: 1,
      totalKarts: 2,
      arena: smallArena,
      characters: [CHARACTERS[2], CHARACTERS[1]],
    });
    arenaWorld.state.karts[1].x = -30;
    arenaWorld.state.karts[1].z = -30;
    skipCountdown(arenaWorld);
    triggerDebugPowerup(arenaWorld, 'boost3', 0);
    stepSimWorld(arenaWorld, [{ throttle: 1, useItem: true }]);

    const ak = arenaWorld.state.karts[0];
    let arenaWallHits = 0;
    for (let t = 0; t < 240; t++) {
      const evs = stepSimWorld(arenaWorld, [{ throttle: 1 }]);
      if (evs.some((e) => e.type === 'wallHit' && e.kartId === 0)) arenaWallHits++;
      expect(Math.abs(ak.x)).toBeLessThanOrEqual(smallArena.halfSize);
      expect(Math.abs(ak.z)).toBeLessThanOrEqual(smallArena.halfSize);
      expect(Number.isFinite(ak.x) && Number.isFinite(ak.z)).toBe(true);
    }
    expect(arenaWallHits).toBeGreaterThan(0);
  });

  it('enforces monotonic 4-checkpoint lap progression and blocks reverse-lap exploits', () => {
    const track = makeOvalTrack({ radius: 90, halfWidth: 16 });
    const compiled = compileTrackSpline(track, false);
    const world = createSimWorld({
      mode: 'timeTrial',
      seed: 901,
      speedClass: 3,
      laps: 2,
      humanCount: 1,
      totalKarts: 1,
      track,
      compiledTrack: compiled,
      characters: [CHARACTERS[0]],
    });
    skipCountdown(world);
    const k = world.state.karts[0];

    // 1. Reverse-lap exploit attempt: cross start line forward slightly, then reverse back over it, then cross forward again
    stepMany(world, 90, () => [{ throttle: 1 }]);
    expect(k.splineT).toBeGreaterThan(0);
    expect(k.splineT).toBeLessThan(0.25);
    expect(k.lap).toBe(0);
    expect(k.maxCheckpoint).toBe(0);

    // Turn 180 deg and drive backward over finish line (s wraps 0.05 -> 0.92)
    k.yaw = wrapAngle(k.yaw + Math.PI);
    let sawWrongWay = false;
    for (let t = 0; t < 120; t++) {
      stepSimWorld(world, [{ throttle: 1 }]);
      if (k.wrongWay) sawWrongWay = true;
      if (k.splineT > 0.8 && k.splineT < 0.96) break;
    }
    expect(sawWrongWay).toBe(true);
    expect(k.splineT).toBeGreaterThan(0.75);
    expect(k.lap).toBe(0);
    expect(k.maxCheckpoint).toBe(0);

    // Turn forward again and drive across finish line (s wraps 0.92 -> 0.05) WITHOUT hitting checkpoints 1->2->3
    const proj = projectPointToSpline(compiled, k.x, k.z, k.splineT, k.y);
    k.yaw = proj.sample.yaw;
    k.vx = 0;
    k.vz = 0;
    const exploitEvents = stepMany(world, 120, () => [{ throttle: 1 }]);
    expect(k.splineT).toBeLessThan(0.25);
    expect(k.lap).toBe(0);
    expect(k.maxCheckpoint).toBe(0);
    expect(exploitEvents.some((e) => e.type === 'lapComplete')).toBe(false);

    // 2. Legitimate full lap via AI driving monotonically through checkpoints 0 -> 1 -> 2 -> 3 -> lap 1
    const legitWorld = createSimWorld({
      mode: 'timeTrial',
      seed: 902,
      speedClass: 3,
      laps: 1,
      humanCount: 0,
      totalKarts: 1,
      track,
      compiledTrack: compiled,
      characters: [CHARACTERS[0]],
    });
    const seenCheckpoints = new Set<number>();
    let sawLapComplete = false;
    for (let t = 0; t < 1800; t++) {
      const evs = stepSimWorld(legitWorld);
      seenCheckpoints.add(legitWorld.state.karts[0].maxCheckpoint);
      if (evs.some((e) => e.type === 'lapComplete')) sawLapComplete = true;
      if (legitWorld.state.phase === 'finished') break;
    }
    expect(seenCheckpoints.has(0)).toBe(true);
    expect(seenCheckpoints.has(1)).toBe(true);
    expect(seenCheckpoints.has(2)).toBe(true);
    expect(seenCheckpoints.has(3)).toBe(true);
    expect(sawLapComplete).toBe(true);
    expect(legitWorld.state.karts[0].lap).toBe(1);
    expect(legitWorld.state.karts[0].finished).toBe(true);
  });

  it('preserves exact X-flip and steering symmetry in Mirror Mode', () => {
    const track = TRACKS[0];
    const normalSpline = compileTrackSpline(track, false, 256);
    const mirrorSpline = compileTrackSpline(track, true, 256);

    for (let i = 0; i < normalSpline.sampleCount; i += 8) {
      const a = normalSpline.samples[i];
      const b = mirrorSpline.samples[i];
      expect(b.x).toBeCloseTo(-a.x, 3);
      expect(b.y).toBeCloseTo(a.y, 3);
      expect(b.z).toBeCloseTo(a.z, 3);
      expect(b.wallLeft).toBe(a.wallRight);
      expect(b.wallRight).toBe(a.wallLeft);
      expect(b.bank).toBeCloseTo(-a.bank, 4);
      expect(b.conveyorDir).toBeCloseTo(-a.conveyorDir, 4);
    }

    // Symmetrical mirrored driving physics check
    const normalWorld = createSimWorld({
      mode: 'timeTrial',
      seed: 1001,
      speedClass: 2,
      mirror: false,
      humanCount: 1,
      totalKarts: 1,
      track,
      characters: [CHARACTERS[1]],
    });
    const mirrorWorld = createSimWorld({
      mode: 'timeTrial',
      seed: 1001,
      speedClass: 2,
      mirror: true,
      humanCount: 1,
      totalKarts: 1,
      track,
      characters: [CHARACTERS[1]],
    });

    skipCountdown(normalWorld);
    skipCountdown(mirrorWorld);

    for (let t = 0; t < 240; t++) {
      const steerVal = t < 60 ? 0 : t < 130 ? 0.55 : t < 190 ? -0.4 : 0.25;
      const hop = t >= 70 && t <= 120;
      stepSimWorld(normalWorld, [{ throttle: 1, steer: steerVal, hopDrift: hop }]);
      stepSimWorld(mirrorWorld, [{ throttle: 1, steer: -steerVal, hopDrift: hop }]);
    }

    const kn = normalWorld.state.karts[0];
    const km = mirrorWorld.state.karts[0];
    expect(km.x).toBeCloseTo(-kn.x, 2);
    expect(km.y).toBeCloseTo(kn.y, 2);
    expect(km.z).toBeCloseTo(kn.z, 2);
    expect(Math.abs(wrapAngle(km.yaw + kn.yaw))).toBeLessThan(0.01);
    expect(km.forwardSpeed).toBeCloseTo(kn.forwardSpeed, 2);
  });

  it('triggers Ramp Trick-Boost within the ~0.28s airborne window and banks a ~0.85s landing mini-turbo', () => {
    const track = makeOvalTrack({ id: 'test-ramp-trick', radius: 140, halfWidth: 14 });
    track.features.push({ kind: 'ramp', s: 0.03, lateralNorm: 0, radius: 5.5 });

    const world = createSimWorld({
      mode: 'timeTrial',
      seed: 4201,
      speedClass: 2,
      humanCount: 1,
      totalKarts: 1,
      track,
      characters: [CHARACTERS[0]],
    });
    skipCountdown(world);

    const kart = world.state.karts[0];
    // Accelerate cleanly into the ramp without holding hop
    let launched = false;
    for (let t = 0; t < 180; t++) {
      stepSimWorld(world, [{ throttle: 1 }]);
      if (!kart.grounded && !kart.hopActive) {
        launched = true;
        break;
      }
    }
    expect(launched).toBe(true);
    expect(kart.trickWindowTimer).toBeGreaterThan(0);
    expect(kart.trickWindowTimer).toBeLessThanOrEqual(TRICK_CONFIG.windowSec + 1e-4);

    // Press Jump/Drift 4 ticks after launch (well inside the forgiving 0.28s window!)
    for (let t = 0; t < 4; t++) {
      stepSimWorld(world, [{ throttle: 1, hopDrift: false }]);
    }
    expect(kart.trickWindowTimer).toBeGreaterThan(0);

    const trickEvs = stepSimWorld(world, [{ throttle: 1, hopDrift: true }]);
    expect(trickEvs.some((e) => e.type === 'kart_trick' && e.kartId === kart.id)).toBe(true);
    expect(kart.trickAnimTimer).toBeGreaterThan(0);
    expect(kart.trickLandingBoostPending).toBe(true);
    expect(kart.trickCount).toBe(1);

    // Wait for touchdown and verify banked ~0.85s landing mini-turbo triggers cleanly!
    let sawLandingBoost = false;
    let landingBoostLife = 0;
    for (let t = 0; t < 180; t++) {
      const evs = stepSimWorld(world, [{ throttle: 1, hopDrift: false }]);
      if (evs.some((e) => e.type === 'boostTrigger' && e.kartId === kart.id && e.source === 'trick')) {
        sawLandingBoost = true;
        landingBoostLife = kart.boostTimer;
        break;
      }
    }
    expect(sawLandingBoost).toBe(true);
    expect(kart.grounded).toBe(true);
    expect(kart.trickLandingBoostPending).toBe(false);
    expect(landingBoostLife).toBeGreaterThanOrEqual(TRICK_CONFIG.landingBoostLifeSec - 0.05);

    // Negative check: missing the 0.28s window does NOT trigger a trick
    const missedWorld = createSimWorld({
      mode: 'timeTrial',
      seed: 4202,
      speedClass: 2,
      humanCount: 1,
      totalKarts: 1,
      track,
      characters: [CHARACTERS[0]],
    });
    skipCountdown(missedWorld);
    const mk = missedWorld.state.karts[0];
    for (let t = 0; t < 180; t++) {
      stepSimWorld(missedWorld, [{ throttle: 1 }]);
      if (!mk.grounded && !mk.hopActive) break;
    }
    expect(mk.trickWindowTimer).toBeGreaterThan(0);
    // Wait 24 ticks (~0.40s > 0.28s window) before pressing hop
    for (let t = 0; t < 24; t++) {
      stepSimWorld(missedWorld, [{ throttle: 1, hopDrift: false }]);
    }
    expect(mk.trickWindowTimer).toBe(0);
    const lateEvs = stepSimWorld(missedWorld, [{ throttle: 1, hopDrift: true }]);
    expect(lateEvs.some((e) => e.type === 'kart_trick')).toBe(false);
    expect(mk.trickLandingBoostPending).toBe(false);
    expect(mk.trickCount).toBe(0);
  });

  it('enters at low speed, survives a brief stall and cancels a sustained stop', () => {
    const world = createSimWorld({
      mode: 'timeTrial', seed: 456, speedClass: 2, humanCount: 1, totalKarts: 1,
      track: makeOvalTrack({}), characters: CHARACTERS,
    });
    skipCountdown(world);
    const kart = world.state.karts[0];
    kart.forwardSpeed = 9;
    kart.speedToMove = 65;
    const held = { hopDrift: true, steer: -1 };
    stepMany(world, 22, () => [{ ...held, throttle: 1 }]);
    expect(kart.driftTier).toBe(1);
    kart.speedToMove = kart.forwardSpeed = kart.vx = kart.vz = 0;
    stepMany(world, 20, () => [held]);
    expect(kart.driftState).toBe('left');
    expect(kart.driftTier).toBe(1);
    stepMany(world, 6, () => [held]);
    expect(kart.driftState).toBe('none');
    expect(kart.driftTier).toBe(0);
  });

  it('preserves drift charge through light glancing wall rubs while wiping on true head-on crunch', () => {
    const track = makeOvalTrack({
      id: 'test-drift-wall-rub',
      radius: 140,
      halfWidth: 18,
      wallLeft: true,
      wallRight: true,
    });
    const world = createSimWorld({
      mode: 'timeTrial',
      seed: 4301,
      speedClass: 2,
      humanCount: 1,
      totalKarts: 1,
      track,
      characters: [CHARACTERS[0]],
    });
    skipCountdown(world);

    const kart = world.state.karts[0];
    // Accelerate and build a solid Tier 1+ drift charge along the natural right curve of the oval
    stepMany(world, 65, () => [{ throttle: 1 }]);
    stepMany(world, 55, () => [{ throttle: 1, steer: 0.45, hopDrift: true }]);
    expect(kart.driftState).toBe('right');
    expect(kart.driftTier).toBeGreaterThanOrEqual(1);
    const chargeBeforeRub = kart.driftChargeSec;

    // Position kart right against the right guardrail at a glancing angle (parallel to wall)
    const proj = projectPointToSpline(world.compiledTrack!, kart.x, kart.z, kart.splineT, kart.y);
    const sm = proj.sample;
    const hLen = Math.hypot(sm.rx, sm.rz) || 1;
    const ux = sm.rx / hLen;
    const uz = sm.rz / hLen;
    kart.x = sm.x + ux * (sm.halfWidth - 0.3);
    kart.z = sm.z + uz * (sm.halfWidth - 0.3);
    kart.yaw = wrapAngle(sm.yaw - 0.14); // shallow ~8 deg rub toward wall
    kart.vx = Math.sin(kart.yaw) * 32;
    kart.vz = Math.cos(kart.yaw) * 32;
    kart.wallDebounceTimer = 0;

    const rubEvs = stepSimWorld(world, [{ throttle: 1, steer: 0.3, hopDrift: true }]);
    expect(rubEvs.some((e) => e.type === 'wallHit')).toBe(true);
    expect(kart.driftState).toBe('right');
    expect(kart.driftChargeSec).toBeGreaterThanOrEqual(chargeBeforeRub);
    expect(kart.driftTier).toBeGreaterThanOrEqual(1);
    const exit = stepMany(world, 12, () => [{ throttle: 1, steer: -1, hopDrift: true }]);
    expect(exit.some(e => e.type === 'wallHit')).toBe(false);
    expect(projectPointToSpline(world.compiledTrack!, kart.x, kart.z, kart.splineT, kart.y).lateral)
      .toBeLessThan(sm.halfWidth - 1.2);

    // Now test a true head-on crunch straight into the right guardrail -> MUST wipe drift!
    const proj2 = projectPointToSpline(world.compiledTrack!, kart.x, kart.z, kart.splineT, kart.y);
    const sm2 = proj2.sample;
    const hLen2 = Math.hypot(sm2.rx, sm2.rz) || 1;
    const ux2 = sm2.rx / hLen2;
    const uz2 = sm2.rz / hLen2;
    kart.x = sm2.x + ux2 * (sm2.halfWidth - 0.2);
    kart.z = sm2.z + uz2 * (sm2.halfWidth - 0.2);
    kart.yaw = Math.atan2(ux2, uz2); // aimed dead-on into right wall (dot = -1.0 < -0.4)
    kart.vx = ux2 * 28;
    kart.vz = uz2 * 28;
    kart.wallDebounceTimer = 0;

    stepSimWorld(world, [{ throttle: 1, steer: 0, hopDrift: true }]);
    expect(kart.driftState).toBe('none');
    expect(kart.driftChargeSec).toBe(0);
    expect(kart.driftTier).toBe(0);
  });

  it('emits finalLap SimEvent exactly on entering the final lap', () => {
    const track = makeOvalTrack({ id: 'test-final-lap', radius: 90, halfWidth: 14 });
    track.laps = 2;
    const world = createSimWorld({
      mode: 'timeTrial',
      seed: 4401,
      speedClass: 3,
      laps: 2,
      humanCount: 1,
      totalKarts: 1,
      track,
      characters: [CHARACTERS[0]],
    });
    skipCountdown(world);

    const kart = world.state.karts[0];
    const compiled = world.compiledTrack!;
    // Advance cleanly across checkpoints 0 -> 1 -> 2 -> 3 by crossing each boundary monotonically
    const transitions: Array<[number, number]> = [
      [0.22, 0.28],
      [0.47, 0.54],
      [0.72, 0.79],
      [0.92, 0.97],
    ];
    for (const [prevS, nextS] of transitions) {
      const idx = Math.floor(nextS * compiled.sampleCount) % compiled.sampleCount;
      const sm = compiled.samples[idx];
      kart.splineT = prevS;
      kart.x = sm.x;
      kart.y = sm.y;
      kart.z = sm.z;
      kart.yaw = sm.yaw;
      stepSimWorld(world, [{ throttle: 1 }]);
    }
    expect(kart.maxCheckpoint).toBe(3);

    // Cross start/finish line forward (prevS > 0.75 -> s < 0.25)
    const sNext = compiled.samples[6];
    kart.splineT = 0.97;
    kart.x = sNext.x;
    kart.y = sNext.y;
    kart.z = sNext.z;
    kart.yaw = sNext.yaw;
    const crossEvs = stepSimWorld(world, [{ throttle: 1 }]);
    expect(kart.lap).toBe(1);
    expect(crossEvs.some((e) => e.type === 'finalLap' && e.kartId === kart.id)).toBe(true);
  });
});
