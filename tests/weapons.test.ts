import { describe, expect, it } from 'vitest';
import {
  BOOST_CONFIG,
  GOLDEN_BOOST_LIFE_SEC,
  GroundType,
  POSITION_ITEM_POOLS,
  POWERUP_IDS,
  RING_CHAIN_POWERUP_THRESHOLD,
  START_REV_CONFIG,
  createEmptyInput,
  type ArenaDef,
  type PowerupId,
  type SimEvent,
  type SplinePoint,
  type TrackDef,
} from '../src/contracts/index.js';
import { CHARACTERS, makeTheme } from '../src/data/index.js';
import {
  createSimWorld,
  isPowerupTrailable,
  rollItemForRank,
  spawnDebugIncomingThreat,
  stepSimWorld,
  triggerDebugPowerup,
  type SimWorld,
} from '../src/sim/index.js';
import { PINEAPPLE_BLAST_RADIUS, TOMATO_DURATION_SEC } from '../src/sim/weapons.js';

function makeFlatArena(halfSize = 60): ArenaDef {
  return {
    id: 'test-weapons-arena',
    name: 'Weapons Range',
    era: 'super16',
    layoutKind: 'super16',
    manifoldShape: 'flat',
    sourceSceneId: 'test',
    halfSize,
    theme: makeTheme('super16', { flatMode7: true }),
    spawnPoints: [
      { x: 0, y: 0, z: 0, yaw: 0 },
      { x: 0, y: 0, z: 18, yaw: 0 },
      { x: 0, y: 0, z: 32, yaw: 0 },
      { x: 20, y: 0, z: 0, yaw: 0 },
    ],
    itemPadCoords: [],
    obstacles: [],
    musicTrackId: 'battle',
  };
}

function makeStraightLoopTrack(offroadSurface = GroundType.Sand): TrackDef {
  const pts: SplinePoint[] = [];
  const r = 180;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    pts.push({
      x: r * (1 - Math.cos(a)),
      y: 0,
      z: r * Math.sin(a),
      halfWidth: 14,
      offroadMargin: 16,
      surface: GroundType.Road,
      offroadSurface,
    });
  }
  return {
    id: 'test-weapons-track',
    name: 'Weapons Track',
    cupId: 'cup-s16-square',
    trackIndexInCup: 0,
    era: 'super16',
    sourceSceneId: 'test',
    sourceTrackIndex: 0,
    laps: 3,
    musicTrackId: 'race',
    theme: makeTheme('super16', { flatMode7: true }),
    controlPoints: pts,
    features: [],
    scenery: [],
    ringQuota: 10,
    goldenShroomQuota: 1,
    parTimeSec: 60,
    devGhostSeed: 777,
  };
}

function startActiveWorld(world: SimWorld): void {
  for (let i = 0; i < START_REV_CONFIG.countdownTotalTicks; i++) {
    stepSimWorld(world, [createEmptyInput(), createEmptyInput(), createEmptyInput()]);
  }
  expect(world.state.phase).toBe('racing');
}

describe('Powerups, 8-Rank Roulette Pools, Rings & Golden Shrooms', () => {
  it('rolls exact 8-rank POSITION_ITEM_POOLS distribution including guaranteed 8th-place boost3 comeback', () => {
    expect(POSITION_ITEM_POOLS).toHaveLength(8);
    expect(POWERUP_IDS).toHaveLength(11);

    const rng = { rngState: 0x12345678 };
    const samplesPerRank = 2400;

    for (let rank = 1; rank <= 8; rank++) {
      const pool = POSITION_ITEM_POOLS[rank - 1];
      const allowed = new Set<PowerupId>(pool);
      const counts = new Map<PowerupId, number>();

      for (let i = 0; i < samplesPerRank; i++) {
        const rolled = rollItemForRank(rng, rank);
        expect(allowed.has(rolled)).toBe(true);
        counts.set(rolled, (counts.get(rolled) ?? 0) + 1);
      }

      // Check expected weighted frequency for every unique item in this rank's pool
      const expectedWeights = new Map<PowerupId, number>();
      for (const item of pool) {
        expectedWeights.set(item, (expectedWeights.get(item) ?? 0) + 1);
      }

      for (const [item, weight] of expectedWeights.entries()) {
        const observedFreq = (counts.get(item) ?? 0) / samplesPerRank;
        const expectedFreq = weight / pool.length;
        expect(observedFreq).toBeGreaterThan(expectedFreq - 0.045);
        expect(observedFreq).toBeLessThan(expectedFreq + 0.045);
      }
    }

    // 8th place is 100% guaranteed boost3 comeback (and rank clamping >8 also yields boost3)
    for (let i = 0; i < 100; i++) {
      expect(rollItemForRank(rng, 8)).toBe('boost3');
      expect(rollItemForRank(rng, 99)).toBe('boost3');
    }
    // 1st place never rolls boost3
    const rank1Set = new Set(POSITION_ITEM_POOLS[0]);
    expect(rank1Set.has('boost3')).toBe(false);
  });

  it('implements retail boost1 (1.0s), boost2 (1.5s), boost3 (2.0s Tier-3 Nitro, NOT Super Golden), and Golden Shroom Super Golden (9.0s + invincible ram + off-road immunity)', () => {
    const world = createSimWorld({
      mode: 'battle',
      battleMode: 'elimination',
      seed: 2001,
      speedClass: 2,
      humanCount: 2,
      totalKarts: 2,
      arena: makeFlatArena(120),
      characters: [CHARACTERS[0], CHARACTERS[1]],
    });
    startActiveWorld(world);
    const k0 = world.state.karts[0];
    const k1 = world.state.karts[1];
    k1.x = 60;
    k1.z = 60;

    // boost1 -> 1.0s Tier 1
    triggerDebugPowerup(world, 'boost1', 0);
    let evs = stepSimWorld(world, [{ throttle: 1, useItem: true }, createEmptyInput()]);
    expect(evs.some((e) => e.type === 'boostTrigger' && e.tier === 1 && e.source === 'item')).toBe(true);
    expect(k0.boostTimer).toBeCloseTo(BOOST_CONFIG.tierLifeSec[1] - 1 / 60, 2);
    expect(k0.boostTier).toBe(1);
    expect(k0.goldenTimer).toBe(0);

    // Reset boost for boost2 -> 1.5s Tier 2
    k0.boostTimer = 0;
    k0.boostTier = 0;
    k0.boostForce = 0;
    stepSimWorld(world, [createEmptyInput(), createEmptyInput()]);

    triggerDebugPowerup(world, 'boost2', 0);
    evs = stepSimWorld(world, [{ throttle: 1, useItem: true }, createEmptyInput()]);
    expect(evs.some((e) => e.type === 'boostTrigger' && e.tier === 2 && e.source === 'item')).toBe(true);
    expect(k0.boostTimer).toBeCloseTo(BOOST_CONFIG.tierLifeSec[2] - 1 / 60, 2);
    expect(k0.boostTier).toBe(2);
    expect(k0.goldenTimer).toBe(0);

    // boost3 -> retail turboBoost(3): 2.0s Tier 3 Nitro (NOT 9.0s Super Golden!)
    k0.boostTimer = 0;
    k0.boostTier = 0;
    k0.boostForce = 0;
    stepSimWorld(world, [createEmptyInput(), createEmptyInput()]);
    triggerDebugPowerup(world, 'boost3', 0);
    evs = stepSimWorld(world, [{ throttle: 1, useItem: true }, createEmptyInput()]);
    expect(evs.some((e) => e.type === 'boostTrigger' && e.tier === 3 && e.source === 'item')).toBe(true);
    expect(k0.goldenTimer).toBe(0);
    expect(k0.boostTimer).toBeCloseTo(BOOST_CONFIG.tierLifeSec[3] - 1 / 60, 2);
    expect(k0.boostTier).toBe(3);

    // Super Golden (earned via track Golden Shroom goal) -> 9.0s invincible ram
    k0.goldenTimer = GOLDEN_BOOST_LIFE_SEC;
    k1.x = k0.x;
    k1.z = k0.z + 1.5;
    k1.vx = 0;
    k1.vz = 0;
    k1.invulnTimer = 0;
    evs = stepSimWorld(world, [{ throttle: 1 }, createEmptyInput()]);
    expect(evs.some((e) => e.type === 'itemHit' && e.victimId === 1 && e.attackerId === 0 && e.kind === 'boost3')).toBe(true);
    expect(k1.spinoutTimer).toBeGreaterThan(0);
    expect(k1.squishTimer).toBeGreaterThan(0);
    expect(k0.spinoutTimer).toBe(0);

    // Off-road immunity during active boost3 (within its 2.0s burst) on sand track
    const sandTrack = makeStraightLoopTrack(GroundType.Sand);
    const sandWorld = createSimWorld({
      mode: 'timeTrial',
      seed: 2002,
      speedClass: 2,
      humanCount: 1,
      totalKarts: 1,
      track: sandTrack,
      characters: [CHARACTERS[0]],
    });
    for (let i = 0; i < START_REV_CONFIG.countdownTotalTicks; i++) {
      stepSimWorld(sandWorld, [createEmptyInput()]);
    }
    triggerDebugPowerup(sandWorld, 'boost3', 0);
    stepSimWorld(sandWorld, [{ throttle: 1, useItem: true }]);
    const sk = sandWorld.state.karts[0];
    sk.x -= 18; // move offroad onto Sand
    for (let t = 0; t < 90; t++) {
      stepSimWorld(sandWorld, [{ throttle: 1 }]);
    }
    expect(sk.boostTimer).toBeGreaterThan(0.2);
    expect(sk.forwardSpeed).toBeGreaterThan(45);
  });

  it('implements greenMelon (bounces up to 5 + trailing rear shield) and tripleMelon (3 orbiting + sequential firing)', () => {
    const world = createSimWorld({
      mode: 'battle',
      battleMode: 'elimination',
      seed: 2010,
      humanCount: 2,
      totalKarts: 2,
      arena: makeFlatArena(22),
      characters: [CHARACTERS[0], CHARACTERS[1]],
    });
    startActiveWorld(world);
    const k0 = world.state.karts[0];
    const k1 = world.state.karts[1];
    k0.x = 0;
    k0.z = 0;
    k0.yaw = 0.65; // angled into perimeter walls
    k1.x = -18;
    k1.z = -18;

    // 1. greenMelon bounces up to 5 times then expires on the 6th wall hit
    triggerDebugPowerup(world, 'greenMelon', 0);
    stepSimWorld(world, [{ useItem: true }, createEmptyInput()]);
    const melon = world.state.projectiles.find((p) => p.kind === 'greenMelon');
    expect(melon).toBeDefined();
    expect(melon!.bouncesLeft).toBe(5);

    const seenBounceCounts = new Set<number>([melon!.bouncesLeft]);
    for (let t = 0; t < 240; t++) {
      stepSimWorld(world, [createEmptyInput(), createEmptyInput()]);
      const active = world.state.projectiles.find((p) => p.id === melon!.id);
      if (!active) break;
      seenBounceCounts.add(active.bouncesLeft);
    }
    expect(seenBounceCounts.has(5)).toBe(true);
    expect(seenBounceCounts.has(4)).toBe(true);
    expect(seenBounceCounts.has(0)).toBe(true);
    expect(world.state.projectiles.find((p) => p.id === melon!.id)).toBeUndefined();

    // 2. Trailing rear shield blocks incoming projectile behind kart
    expect(isPowerupTrailable('greenMelon')).toBe(true);
    k0.x = 0;
    k0.z = 0;
    k0.yaw = 0;
    k1.x = 0;
    k1.z = -8;
    k1.yaw = 0; // behind k0 facing k0's rear bumper!

    triggerDebugPowerup(world, 'greenMelon', 0);
    triggerDebugPowerup(world, 'greenMelon', 1);
    // k0 holds to trail; k1 taps to fire forward into k0's trailing shield
    const blockEvents: SimEvent[] = [];
    for (let t = 0; t < 25; t++) {
      blockEvents.push(
        ...stepSimWorld(world, [
          { useItemHeld: true },
          { useItem: t === 1 },
        ])
      );
      if (t === 0) expect(k0.trailingItem).toBe('greenMelon');
    }
    expect(blockEvents.some((e) => e.type === 'shieldBlock' && e.kartId === 0)).toBe(true);
    expect(k0.trailingItem).toBeNull();
    expect(k0.spinoutTimer).toBe(0);

    // 3. tripleMelon: 3 orbiting melons + sequential firing
    k0.invulnTimer = 0;
    stepSimWorld(world, [createEmptyInput(), createEmptyInput()]);
    triggerDebugPowerup(world, 'tripleMelon', 0);
    stepSimWorld(world, [{ useItem: true }, createEmptyInput()]);
    expect(k0.orbitMelons).toBe(3);

    // Fire all 3 melons sequentially on rising edge of useItem
    for (let expectedLeft = 2; expectedLeft >= 0; expectedLeft--) {
      stepSimWorld(world, [createEmptyInput(), createEmptyInput()]);
      const fireEvs = stepSimWorld(world, [{ useItem: true }, createEmptyInput()]);
      expect(k0.orbitMelons).toBe(expectedLeft);
      expect(fireEvs.some((e) => e.type === 'itemUse' && e.item === 'greenMelon')).toBe(true);
    }
  });

  it('implements pineapple (explosion shockwave + trailing shield) and gelato (arm delay + spinout + trailing shield)', () => {
    const world = createSimWorld({
      mode: 'battle',
      battleMode: 'elimination',
      seed: 2020,
      humanCount: 2,
      totalKarts: 2,
      arena: makeFlatArena(70),
      characters: [CHARACTERS[0], CHARACTERS[1]],
    });
    startActiveWorld(world);
    const k0 = world.state.karts[0];
    const k1 = world.state.karts[1];
    k0.x = 0;
    k0.z = 0;
    k0.yaw = 0;
    k1.x = 0;
    k1.z = 12;
    k1.yaw = 0;

    // 1. Pineapple explosion shockwave hits rival within PINEAPPLE_BLAST_RADIUS
    expect(isPowerupTrailable('pineapple')).toBe(true);
    triggerDebugPowerup(world, 'pineapple', 0);
    const blastEvs: SimEvent[] = [];
    for (let t = 0; t < 160; t++) {
      blastEvs.push(...stepSimWorld(world, [{ useItem: t === 0 }, createEmptyInput()]));
      if (blastEvs.some((e) => e.type === 'explosion')) break;
    }
    const expEv = blastEvs.find((e) => e.type === 'explosion');
    expect(expEv).toBeDefined();
    if (expEv && expEv.type === 'explosion') {
      expect(expEv.radius).toBe(PINEAPPLE_BLAST_RADIUS);
    }
    expect(world.state.projectiles.some((p) => p.kind === 'shockwave')).toBe(true);
    expect(k1.spinoutTimer).toBeGreaterThan(0);

    // Pineapple trailing shield check
    stepSimWorld(world, [createEmptyInput(), createEmptyInput()]);
    triggerDebugPowerup(world, 'pineapple', 0);
    stepSimWorld(world, [{ useItemHeld: true }, createEmptyInput()]);
    expect(k0.trailingItem).toBe('pineapple');
    stepSimWorld(world, [{ useItemHeld: false }, createEmptyInput()]);
    expect(k0.trailingItem).toBeNull();
    // Clear active projectiles
    world.state.projectiles.length = 0;

    // 2. Gelato: arm delay protects owner initially, then armed gelato spins out kart + supports trailing shield
    expect(isPowerupTrailable('gelato')).toBe(true);
    k0.spinoutTimer = 0;
    k0.invulnTimer = 0;
    k1.spinoutTimer = 0;
    k1.invulnTimer = 0;
    k0.x = 0;
    k0.z = 0;
    k0.yaw = 0;
    k1.x = 30;
    k1.z = 30;

    // Trailing gelato first, then release to drop behind kart
    triggerDebugPowerup(world, 'gelato', 0);
    stepSimWorld(world, [{ useItemHeld: true }, createEmptyInput()]);
    expect(k0.trailingItem).toBe('gelato');
    stepSimWorld(world, [{ useItemHeld: false }, createEmptyInput()]);
    expect(k0.trailingItem).toBeNull();

    const gelato = world.state.projectiles.find((p) => p.kind === 'gelato');
    expect(gelato).toBeDefined();
    expect(gelato!.armDelayTicks).toBeGreaterThan(0);

    // Move owner right onto freshly dropped gelato while armDelayTicks > 0: must NOT spin out owner!
    k0.x = gelato!.x;
    k0.z = gelato!.z;
    stepSimWorld(world, [createEmptyInput(), createEmptyInput()]);
    expect(k0.spinoutTimer).toBe(0);

    // Move owner away until armed (within 0.5s = 30 ticks)
    k0.x = 15;
    for (let t = 0; t < 30; t++) {
      stepSimWorld(world, [createEmptyInput(), createEmptyInput()]);
    }
    expect(gelato!.armDelayTicks).toBe(0);

    // Move k1 onto armed gelato -> triggers spinout!
    k1.x = gelato!.x;
    k1.z = gelato!.z;
    const gelatoHitEvs = stepSimWorld(world, [createEmptyInput(), createEmptyInput()]);
    expect(gelatoHitEvs.some((e) => e.type === 'itemHit' && e.victimId === 1 && e.kind === 'gelato')).toBe(true);
    expect(k1.spinoutTimer).toBeGreaterThan(0);
  });

  it('implements loconut (homing + trailing), pumpking (juggernaut), tomato (4.0s rapid-fire), and beetablokka (shield + knockback)', () => {
    const world = createSimWorld({
      mode: 'battle',
      battleMode: 'elimination',
      seed: 2030,
      humanCount: 3,
      totalKarts: 3,
      arena: makeFlatArena(90),
      characters: [CHARACTERS[0], CHARACTERS[1], CHARACTERS[2]],
    });
    startActiveWorld(world);
    const [k0, k1, k2] = world.state.karts;

    // 1. Loconut homing onto off-axis rival + trailing support
    expect(isPowerupTrailable('loconut')).toBe(true);
    k0.x = 0;
    k0.z = 0;
    k0.yaw = 0;
    k1.x = 12; // off-axis to the right so homing must curve!
    k1.z = 26;
    k1.yaw = 0;
    k2.x = -60;
    k2.z = -60;

    triggerDebugPowerup(world, 'loconut', 0);
    stepSimWorld(world, [{ useItemHeld: true }, createEmptyInput(), createEmptyInput()]);
    expect(k0.trailingItem).toBe('loconut');
    stepSimWorld(world, [{ useItemHeld: false }, createEmptyInput(), createEmptyInput()]);
    const loco = world.state.projectiles.find((p) => p.kind === 'loconut');
    expect(loco).toBeDefined();
    expect(loco!.targetKartId).toBe(k1.id);

    let locoHit = false;
    for (let t = 0; t < 120; t++) {
      const evs = stepSimWorld(world, [createEmptyInput(), createEmptyInput(), createEmptyInput()]);
      if (evs.some((e) => e.type === 'itemHit' && e.victimId === k1.id && e.kind === 'loconut')) {
        locoHit = true;
        break;
      }
    }
    expect(locoHit).toBe(true);

    // 2. Pumpking rolling juggernaut squishes multiple karts without vanishing on first hit
    world.state.projectiles.length = 0;
    k0.x = 0;
    k0.z = 0;
    k0.yaw = 0;
    k1.x = 0;
    k1.z = 10;
    k1.invulnTimer = 0;
    k1.spinoutTimer = 0;
    k1.squishTimer = 0;
    k2.x = 0;
    k2.z = 22;
    k2.invulnTimer = 0;
    k2.spinoutTimer = 0;
    k2.squishTimer = 0;

    triggerDebugPowerup(world, 'pumpking', 0);
    const pkEvs: SimEvent[] = [];
    for (let t = 0; t < 40; t++) {
      pkEvs.push(...stepSimWorld(world, [{ useItem: t === 0 }, createEmptyInput(), createEmptyInput()]));
    }
    expect(pkEvs.some((e) => e.type === 'itemHit' && e.victimId === k1.id && e.kind === 'pumpking')).toBe(true);
    expect(pkEvs.some((e) => e.type === 'itemHit' && e.victimId === k2.id && e.kind === 'pumpking')).toBe(true);
    expect(k1.squishTimer).toBeGreaterThan(0);
    expect(k2.squishTimer).toBeGreaterThan(0);

    // 3. Tomato 4.0s rapid-fire clock
    world.state.projectiles.length = 0;
    k1.x = 50;
    k2.x = -50;
    stepSimWorld(world, [createEmptyInput(), createEmptyInput(), createEmptyInput()]);
    triggerDebugPowerup(world, 'tomato', 0);

    let tomatoShots = 0;
    const firstEvs = stepSimWorld(world, [{ useItem: true, useItemHeld: true }, createEmptyInput(), createEmptyInput()]);
    expect(k0.tomatoAmmoTimer).toBeCloseTo(TOMATO_DURATION_SEC, 1);
    if (firstEvs.some((e) => e.type === 'itemUse' && e.item === 'tomato')) tomatoShots++;

    for (let t = 0; t < 250; t++) {
      const evs = stepSimWorld(world, [{ useItemHeld: true }, createEmptyInput(), createEmptyInput()]);
      if (evs.some((e) => e.type === 'itemUse' && e.item === 'tomato')) tomatoShots++;
    }
    expect(tomatoShots).toBeGreaterThanOrEqual(20); // ~4.0s / (10/60s) = ~24 shots
    expect(k0.tomatoAmmoTimer).toBe(0);

    // 4. Beetablokka shield blocks incoming hit + knockback pulse
    world.state.projectiles.length = 0;
    k0.x = 0;
    k0.z = 0;
    k0.yaw = 0;
    k0.invulnTimer = 0;
    k0.spinoutTimer = 0;
    k1.x = 4; // within BEETABLOKKA_PULSE_RADIUS (7.5m)
    k1.z = 0;
    k1.vx = 0;
    k1.vz = 0;
    k1.invulnTimer = 0;
    k1.spinoutTimer = 0;

    stepSimWorld(world, [createEmptyInput(), createEmptyInput(), createEmptyInput()]);
    triggerDebugPowerup(world, 'beetablokka', 0);
    const pulseEvs = stepSimWorld(world, [{ useItem: true }, createEmptyInput(), createEmptyInput()]);
    expect(k0.shieldActive).toBe(true);
    expect(pulseEvs.some((e) => e.type === 'itemHit' && e.victimId === k1.id && e.kind === 'beetablokka')).toBe(true);
    expect(k1.vx).toBeGreaterThan(5); // knocked radially outward (+X)
    expect(k1.spinoutTimer).toBeGreaterThan(0);

    // Now have k2 fire a greenMelon straight into shielded k0 -> shield absorbs hit cleanly!
    k2.x = 0;
    k2.z = 10;
    k2.yaw = Math.PI; // facing -Z toward k0
    k0.invulnTimer = 0;
    stepSimWorld(world, [createEmptyInput(), createEmptyInput(), createEmptyInput()]);
    triggerDebugPowerup(world, 'greenMelon', 2);

    const shieldEvs: SimEvent[] = [];
    for (let t = 0; t < 30; t++) {
      shieldEvs.push(...stepSimWorld(world, [createEmptyInput(), createEmptyInput(), { useItem: t === 0 }]));
    }
    expect(shieldEvs.some((e) => e.type === 'shieldBlock' && e.kartId === k0.id)).toBe(true);
    expect(k0.shieldActive).toBe(false);
    expect(k0.spinoutTimer).toBe(0);
  });

  it('grants ring mini-turbo, 6-chain bonus roulette item, and Golden Shroom boost collection', () => {
    const track = makeStraightLoopTrack();
    // Place 6 rings and 1 golden shroom right along the start straightaway
    track.features = [
      { kind: 'ring', s: 0.004, lateralNorm: 0 },
      { kind: 'ring', s: 0.009, lateralNorm: 0 },
      { kind: 'ring', s: 0.014, lateralNorm: 0 },
      { kind: 'ring', s: 0.019, lateralNorm: 0 },
      { kind: 'ring', s: 0.024, lateralNorm: 0 },
      { kind: 'ring', s: 0.029, lateralNorm: 0 },
      { kind: 'goldenShroom', s: 0.04, lateralNorm: 0 },
    ];

    const world = createSimWorld({
      mode: 'quickRace',
      seed: 2040,
      speedClass: 2,
      humanCount: 1,
      totalKarts: 1,
      track,
      characters: [CHARACTERS[0]],
    });
    for (let i = 0; i < START_REV_CONFIG.countdownTotalTicks; i++) {
      stepSimWorld(world, [createEmptyInput()]);
    }

    const kart = world.state.karts[0];
    const events: SimEvent[] = [];

    // Collect each ring sequentially by stepping through the straightaway
    const rings = world.state.pickups.filter((p) => p.kind === 'ring');
    expect(rings).toHaveLength(RING_CHAIN_POWERUP_THRESHOLD);

    for (let i = 0; i < rings.length; i++) {
      kart.x = rings[i].x;
      kart.z = rings[i].z;
      kart.y = rings[i].y - 0.5;
      const speedBefore = kart.speedToMove;
      events.push(...stepSimWorld(world, [{ throttle: 1 }]));
      expect(kart.rings).toBe(i + 1);
      // Retail RingGet: individual rings give a speed nudge WITHOUT chaining boostTimer!
      expect(kart.speedToMove).toBeGreaterThan(speedBefore);
      expect(kart.boostTimer).toBe(0);
      if (i < RING_CHAIN_POWERUP_THRESHOLD - 1) {
        expect(kart.ringChain).toBe(i + 1);
      }
    }

    // 6-ring chain triggered bonus roulette item and reset chain to 0
    expect(kart.ringChain).toBe(0);
    expect(events.some((e) => e.type === 'ringChainBonus' && e.kartId === 0)).toBe(true);
    expect(events.some((e) => e.type === 'itemRouletteStart' && e.kartId === 0)).toBe(true);
    expect(kart.rouletteTimer).toBeGreaterThan(0);

    // Let roulette spin down and lock an item from rank 1 pool
    for (let t = 0; t < 120; t++) {
      events.push(...stepSimWorld(world, [{ throttle: 1 }]));
    }
    expect(kart.heldItem).not.toBeNull();
    expect(POSITION_ITEM_POOLS[0]).toContain(kart.heldItem);

    // Collect Golden Shroom (track.goldenShroomQuota === 1 -> triggers retail SuperGolden!)
    const shroom = world.state.pickups.find((p) => p.kind === 'goldenShroom')!;
    kart.x = shroom.x;
    kart.z = shroom.z;
    kart.y = shroom.y - 0.5;
    kart.boostTimer = 0;
    const shroomEvs = stepSimWorld(world, [{ throttle: 1 }]);
    expect(kart.goldenShrooms).toBe(1);
    expect(shroom.collected).toBe(true);
    expect(shroom.active).toBe(false);
    expect(shroom.respawnTicks).toBe(0);
    expect(kart.goldenTimer).toBeCloseTo(GOLDEN_BOOST_LIFE_SEC, 1);
    expect(kart.boostTimer).toBeCloseTo(BOOST_CONFIG.goldenInitialBurstSec, 1);
    expect(shroomEvs.some((e) => e.type === 'goldenShroomCollect' && e.count === 1)).toBe(true);
    expect(shroomEvs.some((e) => e.type === 'boostTrigger' && e.source === 'golden' && e.tier === 3)).toBe(true);
  });

  it('detects incoming homing Locos, Pumpkings, and fast rear-closing projectiles while ignoring safe traps', () => {
    const world = createSimWorld({
      mode: 'battle',
      battleMode: 'elimination',
      seed: 2099,
      speedClass: 2,
      humanCount: 1,
      totalKarts: 3,
      arena: makeFlatArena(120),
      characters: CHARACTERS.slice(0, 3),
    });
    for (let i = 0; i < START_REV_CONFIG.countdownTotalTicks; i++) {
      stepSimWorld(world, [createEmptyInput()]);
    }

    const p1 = world.state.karts[0];
    p1.x = 0;
    p1.y = 0;
    p1.z = 0;
    p1.yaw = 0; // facing +Z
    p1.vx = 0;
    p1.vz = 18;

    // 1. Clean baseline: no projectiles -> no threat
    stepSimWorld(world, [{ throttle: 1 }]);
    expect(p1.incomingThreat).toBeNull();

    // 2. Stationary Gelato trap behind kart -> must NOT trigger lock-on warning
    world.state.projectiles.push({
      id: world.state.nextEntityId++,
      kind: 'gelato',
      ownerKartId: 1,
      x: 0,
      y: 0.7,
      z: -12,
      prevX: 0,
      prevY: 0.7,
      prevZ: -12,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      radius: 1.25,
      bouncesLeft: 0,
      lifeTicks: 300,
      armDelayTicks: 0,
      targetKartId: null,
      splineT: 0,
      active: true,
    });
    stepSimWorld(world, [{ throttle: 1 }]);
    expect(p1.incomingThreat).toBeNull();

    // 3. Homing Loconut locked onto P1 -> MUST trigger incomingThreat!
    world.state.projectiles.length = 0;
    const loco = spawnDebugIncomingThreat(world.state, 0, 'loconut');
    expect(loco).not.toBeNull();
    expect(p1.incomingThreat).not.toBeNull();
    expect(p1.incomingThreat!.kind).toBe('loconut');
    expect(p1.incomingThreat!.distance).toBeGreaterThan(15);
    expect(p1.incomingThreat!.urgency).toBeGreaterThan(0.1);

    // Advance a few ticks and verify threat closes distance
    const initialDist = p1.incomingThreat!.distance;
    for (let t = 0; t < 8; t++) {
      stepSimWorld(world, [{ throttle: 1 }]);
    }
    expect(p1.incomingThreat).not.toBeNull();
    expect(p1.incomingThreat!.distance).toBeLessThan(initialDist);

    // 4. Approaching rear Pumpking Juggernaut -> MUST trigger incomingThreat!
    world.state.projectiles.length = 0;
    spawnDebugIncomingThreat(world.state, 0, 'pumpking');
    expect(p1.incomingThreat).not.toBeNull();
    expect(p1.incomingThreat!.kind).toBe('pumpking');

    // 5. Fast rear-closing Green Melon -> MUST trigger incomingThreat!
    world.state.projectiles.length = 0;
    spawnDebugIncomingThreat(world.state, 0, 'greenMelon');
    expect(p1.incomingThreat).not.toBeNull();
    expect(p1.incomingThreat!.kind).toBe('greenMelon');

    // 6. Projectile flying AWAY from P1 -> must NOT trigger false alarm
    world.state.projectiles.length = 0;
    world.state.projectiles.push({
      id: world.state.nextEntityId++,
      kind: 'greenMelon',
      ownerKartId: 1,
      x: 0,
      y: 0.7,
      z: p1.z - 15,
      prevX: 0,
      prevY: 0.7,
      prevZ: p1.z - 15,
      vx: 0,
      vy: 0,
      vz: -85, // flying away (-Z)
      yaw: Math.PI,
      radius: 1.1,
      bouncesLeft: 3,
      lifeTicks: 300,
      armDelayTicks: 0,
      targetKartId: null,
      splineT: 0,
      active: true,
    });
    stepSimWorld(world, [{ throttle: 1 }]);
    expect(p1.incomingThreat).toBeNull();
  });
});
