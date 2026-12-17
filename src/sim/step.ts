// ============================================================================
// MAIN 60 HZ SIMULATION WORLD FACTORY, STEP LOOP & DEBUG CONTROLS
// 100% DOM-Free, Zero Three.js, strictly seeded Mulberry32 PRNG.
// ============================================================================

import {
  DEFAULT_LAPS,
  GroundType,
  MAX_KARTS,
  MAX_LOCAL_PLAYERS,
  SIM_DT,
  START_REV_CONFIG,
  createEmptyInput,
  type ArenaDef,
  type BattleModeType,
  type CharacterDef,
  type EraId,
  type GameMode,
  type GhostTape,
  type InputFrame,
  type KartState,
  type MissionDef,
  type PickupEntity,
  type PowerupId,
  type SimEvent,
  type SimState,
  type SpeedClassId,
  type TrackDef,
} from '../contracts/index.js';
import {
  compileTrackSpline,
  splinePointWorldPos,
  type CompiledTrack,
} from '../contracts/splineMath.js';
import { resolveArenaLayout } from '../data/arenas.js';
import {
  computeAiInput,
  computeAiSpeedFactor,
  createAiMemories,
  type AiKartMemory,
} from './ai.js';
import {
  handleBattleKartCollision,
  handleBattleWeaponHit,
  initBattleEntities,
  stepBattleGlovePunch,
  stepBattleMode,
} from './battle.js';
import { resolveKartKartCollisions } from './collision.js';
import {
  buildGhostTape,
  buildSplineFallbackGhostTape,
  createGhostPlaybackState,
  recordGhostSample,
  updateGhostPlayback,
} from './ghost.js';
import {
  damageMissionBoss,
  damageMissionEnemy,
  handleMissionPlayerHit,
  initMissionEntities,
  stepMissionMode,
} from './mission.js';
import {
  extractTrackPadFeatures,
  resolveCountdownLaunch,
  stepCountdownKart,
  stepKartPhysics,
  stepSlipstreams,
  type TrackPadFeature,
} from './physics.js';
import { normalizeSeed } from './prng.js';
import {
  updateKartRaceProgress,
  updateRaceRankingsAndCompletion,
} from './race.js';
import {
  spawnDebugIncomingThreat,
  stepKartWeapons,
  stepProjectiles,
  stepTrackPickups,
  updateIncomingThreats,
  type WeaponCallbacks,
} from './weapons.js';

export interface SimInitConfig {
  mode: GameMode;
  seed?: number;
  speedClass?: SpeedClassId;
  mirror?: boolean;
  laps?: number;
  humanCount?: number;
  totalKarts?: number;
  track?: TrackDef;
  compiledTrack?: CompiledTrack;
  arena?: ArenaDef;
  battleMode?: BattleModeType;
  battleRound?: number;
  battleTargetWins?: number;
  mission?: MissionDef;
  characters: readonly CharacterDef[];
  selectedCharacterIds?: readonly string[];
  ghostTape?: GhostTape | null;
}

export interface SimWorld {
  state: SimState;
  config: SimInitConfig;
  track: TrackDef | null;
  compiledTrack: CompiledTrack | null;
  trackPads: TrackPadFeature[];
  arena: ArenaDef | null;
  mission: MissionDef | null;
  characterMap: Record<string, CharacterDef>;
  era: EraId;
  aiMemories: AiKartMemory[];
}

const FALLBACK_CHARACTER: CharacterDef = {
  id: 'racer-01',
  slotIndex: 0,
  displayName: 'Josh',
  sourceKartId: 0,
  stats: { topSpeed: 3, accel: 3, handling: 3 },
  archetype: 'All-Rounder',
  palette: {
    primary: '#ff3344',
    secondary: '#ffffff',
    trim: '#ffd700',
    helmet: '#222233',
    visor: '#00e5ff',
    skin: '#f2c094',
    wheel: '#1c1c24',
    seat: '#333344',
  },
  spriteKey: 'kart/racer-01',
  paletteKey: 'palette/racer-01',
  hornPitchHz: 440,
  unlockCondition: { type: 'default' },
};

function normalizeInput(raw?: Partial<InputFrame>): InputFrame {
  if (!raw) return createEmptyInput();
  return {
    steer: Number.isFinite(raw.steer) ? (raw.steer as number) : 0,
    throttle: Number.isFinite(raw.throttle) ? (raw.throttle as number) : 0,
    brake: Number.isFinite(raw.brake) ? (raw.brake as number) : 0,
    hopDrift: Boolean(raw.hopDrift),
    useItem: Boolean(raw.useItem),
    useItemHeld: Boolean(raw.useItemHeld),
    aimBackward: Boolean(raw.aimBackward),
    lookBack: Boolean(raw.lookBack),
    cameraToggle: Boolean(raw.cameraToggle),
  };
}

function selectRosterForSlots(
  characters: readonly CharacterDef[],
  selectedCharacterIds: readonly string[] | undefined,
  humanCount: number,
  totalKarts: number
): CharacterDef[] {
  const pool = characters.length > 0 ? characters : [FALLBACK_CHARACTER];
  const byId = new Map<string, CharacterDef>();
  for (let i = 0; i < pool.length; i++) {
    byId.set(pool[i].id, pool[i]);
  }

  const chosen: CharacterDef[] = [];
  const usedIds = new Set<string>();

  // Assign human slots first
  for (let slot = 0; slot < humanCount; slot++) {
    const requestedId = selectedCharacterIds?.[slot];
    const match = requestedId ? byId.get(requestedId) : undefined;
    const def = match ?? pool[slot % pool.length];
    chosen.push(def);
    usedIds.add(def.id);
  }

  // Assign remaining CPU slots with distinct characters when available
  let cursor = 0;
  for (let slot = humanCount; slot < totalKarts; slot++) {
    let picked: CharacterDef | null = null;
    for (let tries = 0; tries < pool.length; tries++) {
      const candidate = pool[(cursor + tries) % pool.length];
      if (!usedIds.has(candidate.id)) {
        picked = candidate;
        cursor = (cursor + tries + 1) % pool.length;
        break;
      }
    }
    const def = picked ?? pool[slot % pool.length];
    chosen.push(def);
    usedIds.add(def.id);
  }

  return chosen;
}

function createInitialKart(
  slot: number,
  charDef: CharacterDef,
  isHuman: boolean,
  humanIndex: number,
  aiSkillTier: number,
  x: number,
  y: number,
  z: number,
  yaw: number,
  splineT: number,
  totalProgress: number
): KartState {
  return {
    id: slot,
    slot,
    characterId: charDef.id,
    displayName: charDef.displayName,
    isHuman,
    humanIndex,
    aiSkillTier,
    alive: true,

    x,
    y,
    z,
    prevX: x,
    prevY: y,
    prevZ: z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw,
    prevYaw: yaw,
    pitch: 0,
    roll: 0,
    grounded: true,
    groundType: GroundType.Road,

    speedToMove: 0,
    gear: 0,
    forwardSpeed: 0,
    wheelSpinDist: 0,
    tireFlickerFrame: 0,
    startRevCharge: 0,
    startRevStallTicks: 0,

    hopActive: false,
    hopTimer: 0,
    prevHopInput: false,
    driftState: 'none',
    driftAngleOffset: 0,
    driftChargeSec: 0,
    driftTier: 0,
    driftStallTimer: 0,
    slipstreamTimer: 0,
    slipstreamGraceTimer: 0,
    slipstreamActive: false,

    trickWindowTimer: 0,
    trickAnimTimer: 0,
    trickLandingBoostPending: false,
    trickCount: 0,
    incomingThreat: null,

    boostTimer: 0,
    boostTier: 0,
    boostForce: 0,
    goldenTimer: 0,
    spinoutTimer: 0,
    squishTimer: 0,
    invulnTimer: 0,
    hitFlashTimer: 0,
    wallDebounceTimer: 0,
    respawnTimer: 0,
    cannonTimer: 0,
    cannonTargetS: 0,
    safeX: x,
    safeY: y,
    safeZ: z,
    safeYaw: yaw,
    godMode: false,

    splineT,
    lap: 0,
    maxCheckpoint: 0,
    totalProgress,
    rank: slot + 1,
    finished: false,
    finishTimeSec: 0,
    lapStartTick: 0,
    lapTimesSec: [],
    wrongWay: false,
    rings: 0,
    ringChain: 0,
    goldenShrooms: 0,

    heldItem: null,
    rouletteTimer: 0,
    rouletteTargetItem: null,
    rouletteDisplayItem: null,
    trailingItem: null,
    prevUseItemInput: false,
    orbitMelons: 0,
    tomatoAmmoTimer: 0,
    tomatoCooldownTicks: 0,
    shieldActive: false,

    hp: 3,
    maxHp: 3,
    battleScore: 0,
    hasRelic: false,
    relicHoldTicks: 0,
    gloveEnergy: 100,
    gloveCooldownTicks: 0,
    glovePunchTicks: 0,
    battleEliminated: false,

    visualSteer: 0,
    visualLean: 0,
    squashY: 1,
    shakeOffset: 0,
  };
}

export function createSimWorld(config: SimInitConfig): SimWorld {
  const mode = config.mode;
  const mirror = Boolean(config.mirror);
  const speedClass: SpeedClassId = config.mission?.speedClass ?? config.speedClass ?? 2;
  const seed = normalizeSeed(config.seed ?? config.track?.devGhostSeed ?? 1337);

  const track = config.track ?? null;
  const compiledTrack =
    config.compiledTrack ?? (track ? compileTrackSpline(track, mirror) : null);
  const arena = config.arena ? resolveArenaLayout(config.arena, mode === 'mission') : null;
  const mission = config.mission ?? null;
  const battleMode: BattleModeType | null =
    mode === 'battle' ? (config.battleMode ?? 'elimination') : null;

  const defaultTotalKarts =
    mode === 'timeTrial'
      ? 1
      : mode === 'mission'
        ? mission?.missionType === 'race'
          ? 4
          : 1
        : MAX_KARTS;

  const totalKarts = Math.max(
    1,
    Math.min(MAX_KARTS, config.totalKarts ?? defaultTotalKarts)
  );
  const defaultHumans = mode === 'timeTrial' || mode === 'mission' ? 1 : 1;
  const humanCount = Math.max(
    0,
    Math.min(MAX_LOCAL_PLAYERS, totalKarts, config.humanCount ?? defaultHumans)
  );

  const laps = Math.max(1, config.laps ?? track?.laps ?? DEFAULT_LAPS);
  const era: EraId = track?.era ?? arena?.era ?? 'ultra64';

  const characterMap: Record<string, CharacterDef> = {};
  for (let i = 0; i < config.characters.length; i++) {
    const c = config.characters[i];
    characterMap[c.id] = c;
  }

  const slotChars = selectRosterForSlots(
    config.characters,
    config.selectedCharacterIds,
    humanCount,
    totalKarts
  );
  for (let i = 0; i < slotChars.length; i++) {
    characterMap[slotChars[i].id] = slotChars[i];
  }

  // Spawn karts on track starting grid or arena spawn ring
  const karts: KartState[] = [];
  for (let slot = 0; slot < totalKarts; slot++) {
    const isHuman = slot < humanCount;
    const humanIndex = isHuman ? slot : -1;
    // Spread CPU skill tiers 0..7 across the pack
    const aiSkillTier = isHuman ? 0 : Math.min(7, slot - humanCount);
    const charDef = slotChars[slot];

    let x = 0;
    let y = 0;
    let z = 0;
    let yaw = 0;
    let splineT = 0;
    let totalProgress = 0;

    if (compiledTrack) {
      const row = totalKarts === 1 ? 0 : Math.floor(slot / 2);
      const col = totalKarts === 1 ? 0 : slot % 2 === 0 ? -1 : 1;
      const distBehindStart = 5.5 + row * 7.2;
      splineT = (((1 - distBehindStart / compiledTrack.totalLength) % 1) + 1) % 1;
      const latNorm = col * 0.34;
      const spawn = splinePointWorldPos(compiledTrack, splineT, latNorm);
      x = spawn.x;
      y = spawn.y;
      z = spawn.z;
      yaw = spawn.yaw;
      totalProgress = splineT - 1.0;
    } else if (arena) {
      if (arena.spawnPoints.length > 0) {
        const pt = arena.spawnPoints[slot % arena.spawnPoints.length];
        x = pt.x;
        y = pt.y;
        z = pt.z;
        yaw = pt.yaw;
      } else {
        const ang = (slot / totalKarts) * Math.PI * 2;
        const r = arena.halfSize * 0.58;
        x = Math.cos(ang) * r;
        z = Math.sin(ang) * r;
        yaw = Math.atan2(-x, -z);
      }
    }

    karts.push(
      createInitialKart(
        slot,
        charDef,
        isHuman,
        humanIndex,
        aiSkillTier,
        x,
        y,
        z,
        yaw,
        splineT,
        totalProgress
      )
    );
  }

  const state: SimState = {
    tick: 0,
    seed,
    rngState: seed,
    mode,
    speedClass,
    mirror,
    phase: 'countdown',
    countdownTicks: START_REV_CONFIG.countdownTotalTicks,
    raceTicks: 0,
    laps,
    trackId: track?.id ?? null,
    arenaId: arena?.id ?? null,
    battleMode,
    battleRound: config.battleRound ?? 1,
    battleTargetWins: config.battleTargetWins ?? 3,
    missionId: mission?.id ?? null,
    missionType: mission?.missionType ?? null,
    missionProgress: 0,
    missionTarget: mission?.targetCount ?? 0,
    missionTimeLeftTicks: 0,
    missionSucceeded: false,
    missionFailed: false,
    missionMedal: 'none',
    bossHp: 0,
    bossMaxHp: 0,
    bossX: 0,
    bossY: 0,
    bossZ: 0,
    bossYaw: 0,
    humanCount,
    karts,
    projectiles: [],
    pickups: [],
    nextEntityId: 1,
    events: [],
    ghostPlayback: createGhostPlaybackState(config.ghostTape),
    ghostRecordedFrames: [],
    winnerKartId: null,
    colorSwitchPhase: 0,
  };

  // Populate Track pickups (item boxes, rings, golden shrooms)
  const trackPads: TrackPadFeature[] =
    track && compiledTrack ? extractTrackPadFeatures(track, compiledTrack) : [];

  if (track && compiledTrack) {
    for (let i = 0; i < track.features.length; i++) {
      const f = track.features[i];
      if (f.kind === 'itemBox' && mode !== 'timeTrial') {
        const pos = splinePointWorldPos(compiledTrack, f.s, f.lateralNorm);
        const pk: PickupEntity = {
          id: state.nextEntityId++,
          kind: 'itemBox',
          x: pos.x,
          y: pos.y + 0.85,
          z: pos.z,
          s: f.s,
          lateralNorm: f.lateralNorm,
          radius: f.radius ?? 1.55,
          respawnTicks: 0,
          active: true,
          collected: false,
          hp: 1,
          yaw: pos.yaw,
        };
        state.pickups.push(pk);
      } else if (f.kind === 'ring') {
        const pos = splinePointWorldPos(compiledTrack, f.s, f.lateralNorm);
        state.pickups.push({
          id: state.nextEntityId++,
          kind: 'ring',
          x: pos.x,
          y: pos.y + 0.9,
          z: pos.z,
          s: f.s,
          lateralNorm: f.lateralNorm,
          radius: f.radius ?? 1.65,
          respawnTicks: 0,
          active: true,
          collected: false,
          hp: 1,
          yaw: pos.yaw,
        });
      } else if (f.kind === 'goldenShroom') {
        const pos = splinePointWorldPos(compiledTrack, f.s, f.lateralNorm);
        state.pickups.push({
          id: state.nextEntityId++,
          kind: 'goldenShroom',
          x: pos.x,
          y: pos.y + 0.8,
          z: pos.z,
          s: f.s,
          lateralNorm: f.lateralNorm,
          radius: f.radius ?? 1.65,
          respawnTicks: 0,
          active: true,
          collected: false,
          hp: 1,
          yaw: pos.yaw,
        });
      }
    }
  }

  // Initialize Battle Arena entities
  if (mode === 'battle' && arena && battleMode) {
    initBattleEntities(state, arena, battleMode);
  }

  // Initialize Mission Mania entities
  if (mode === 'mission' && mission) {
    initMissionEntities(state, mission, track, compiledTrack, arena);
  }

  const aiMemories = createAiMemories(totalKarts, state);

  return {
    state,
    config,
    track,
    compiledTrack,
    trackPads,
    arena,
    mission,
    characterMap,
    era,
    aiMemories,
  };
}

export function stepSimWorld(
  world: SimWorld,
  humanInputs: readonly (Partial<InputFrame> | undefined)[] = []
): SimEvent[] {
  const { state, compiledTrack, arena, trackPads, characterMap, era, aiMemories, mission } = world;
  state.events = [];
  state.tick++;
  state.colorSwitchPhase = Math.floor(state.tick / 120) % 2;

  // Build resolved per-kart inputs
  const inputs: InputFrame[] = new Array(state.karts.length);
  for (let i = 0; i < state.karts.length; i++) {
    const kart = state.karts[i];
    if (kart.isHuman && !kart.finished && state.phase !== 'finished') {
      inputs[i] = normalizeInput(humanInputs[kart.humanIndex]);
    } else {
      inputs[i] = computeAiInput(state, kart, aiMemories[i], compiledTrack, arena, trackPads);
    }
  }

  // 1. COUNTDOWN PHASE (3 - 2 - 1 - GO!)
  if (state.phase === 'countdown') {
    if (state.countdownTicks === 180) {
      state.events.push({ type: 'countdownTick', value: 3 });
    } else if (state.countdownTicks === 120) {
      state.events.push({ type: 'countdownTick', value: 2 });
    } else if (state.countdownTicks === 60) {
      state.events.push({ type: 'countdownTick', value: 1 });
    }

    for (let i = 0; i < state.karts.length; i++) {
      stepCountdownKart(state.karts[i], inputs[i]);
    }

    state.countdownTicks--;
    updateGhostPlayback(state);

    if (state.countdownTicks <= 0) {
      state.countdownTicks = 0;
      state.phase = 'racing';
      resolveCountdownLaunch(state);
      state.events.push({ type: 'raceGo' });
      recordGhostSample(state, 0, true);
    }

    return state.events;
  }

  // 2. FINISHED PHASE (gentle victory autopilot cruise)
  if (state.phase === 'finished') {
    for (let i = 0; i < state.karts.length; i++) {
      const kart = state.karts[i];
      const charDef = characterMap[kart.characterId] ?? FALLBACK_CHARACTER;
      const cruiseInput = compiledTrack
        ? { ...inputs[i], throttle: 0.45, hopDrift: false, useItem: false, useItemHeld: false }
        : createEmptyInput();
      stepKartPhysics(kart, cruiseInput, {
        state,
        character: charDef,
        era,
        compiledTrack,
        trackPads,
        arena,
        aiSpeedFactor: 0.65,
      });
    }
    return state.events;
  }

  // 3. ACTIVE RACING / BATTLE / MISSION PHASE
  state.raceTicks++;

  const weaponCallbacks: WeaponCallbacks = {
    onWeaponHit: (victim, attackerId) => {
      if (state.mode === 'battle') {
        handleBattleWeaponHit(state, victim, attackerId);
      } else if (state.mode === 'mission') {
        handleMissionPlayerHit(state, victim);
      }
    },
    onEnemyHit: (pickupId, attackerId) => {
      damageMissionEnemy(state, pickupId, attackerId);
    },
    onBossHit: (attackerId) => {
      damageMissionBoss(state, attackerId);
    },
  };

  // Power-Glove melee punches & item activation
  for (let i = 0; i < state.karts.length; i++) {
    const kart = state.karts[i];
    const input = inputs[i];
    stepBattleGlovePunch(state, kart, input);
    stepKartWeapons(kart, input, state, compiledTrack, weaponCallbacks);
  }

  // Kart physics + monotonic race checkpoint progression
  for (let i = 0; i < state.karts.length; i++) {
    const kart = state.karts[i];
    const prevS = kart.splineT;
    const charDef = characterMap[kart.characterId] ?? FALLBACK_CHARACTER;
    const aiSpeedFactor = computeAiSpeedFactor(state, kart, era);

    const proj = stepKartPhysics(kart, inputs[i], {
      state,
      character: charDef,
      era,
      compiledTrack,
      trackPads,
      arena,
      aiSpeedFactor,
    });

    if (proj) {
      updateKartRaceProgress(state, kart, prevS, proj);
    }
  }

  // Slipstreaming behind rivals (non-Ultra = Tier 1, Ultra64 = Tier 2 per retail SlipstreamBoost)
  stepSlipstreams(state, era);

  // Kart-kart bumping, Golden Rams, Orbit Melons & Relic tackle steals
  resolveKartKartCollisions(state, {
    onGoldenRam: (attacker, victim) => {
      if (state.mode === 'battle') {
        handleBattleWeaponHit(state, victim, attacker.id);
      }
    },
    onKartCollision: (a, b) => {
      if (state.mode === 'battle') {
        handleBattleKartCollision(state, a, b);
      }
    },
  });

  // Projectiles, Incoming-Threat Detection & Track Pickups
  stepProjectiles(state, compiledTrack, arena, weaponCallbacks);
  updateIncomingThreats(state);
  stepTrackPickups(state, {
    ringQuota: world.track?.ringQuota,
    goldenShroomQuota: world.track?.goldenShroomQuota,
  });

  // Mode-specific win conditions & ranking
  if (state.mode === 'battle') {
    stepBattleMode(state);
  } else if (state.mode === 'mission' && mission) {
    if (mission.missionType === 'race') {
      updateRaceRankingsAndCompletion(state);
    }
    stepMissionMode(state, mission, compiledTrack, arena, state.events);
  } else {
    updateRaceRankingsAndCompletion(state);
  }

  // Time Trial Ghost recording & playback
  const justFinished = (state.phase as string) === 'finished';
  recordGhostSample(state, 0, justFinished);
  updateGhostPlayback(state);

  return state.events;
}

// ============================================================================
// DEBUG & TESTING HELPERS
// ============================================================================

export function triggerDebugPowerup(
  world: SimWorld,
  powerupId: PowerupId,
  kartSlot = 0
): void {
  const kart = world.state.karts[kartSlot];
  if (!kart) return;
  kart.heldItem = powerupId;
  kart.rouletteTimer = 0;
  kart.rouletteTargetItem = null;
  kart.rouletteDisplayItem = powerupId;
  world.state.events.push({
    type: 'itemRouletteLock',
    kartId: kart.id,
    item: powerupId,
  });
}

export function setKartGodMode(
  world: SimWorld,
  enabled: boolean,
  kartSlot = 0
): void {
  const kart = world.state.karts[kartSlot];
  if (!kart) return;
  kart.godMode = enabled;
}

export function triggerDebugIncomingThreat(
  world: SimWorld,
  kind: 'loconut' | 'pumpking' | 'greenMelon' = 'loconut',
  targetKartSlot = 0
): boolean {
  return spawnDebugIncomingThreat(world.state, targetKartSlot, kind) !== null;
}

export function triggerInstantWin(world: SimWorld): void {
  const { state } = world;
  const p1 = state.karts[0];
  if (!p1) return;

  const finishSec = Math.max(1.0, state.raceTicks * SIM_DT);

  if (state.mode === 'battle') {
    p1.alive = true;
    p1.battleEliminated = false;
    p1.battleScore = Math.max(p1.battleScore, 60);
    p1.rank = 1;
    p1.finished = true;
    p1.finishTimeSec = finishSec;
    for (let i = 1; i < state.karts.length; i++) {
      const k = state.karts[i];
      k.hp = 0;
      k.alive = false;
      k.battleEliminated = true;
      k.rank = i + 1;
      k.finished = true;
      k.finishTimeSec = finishSec;
    }
    state.phase = 'finished';
    state.winnerKartId = p1.id;
    return;
  }

  if (state.mode === 'mission') {
    state.missionProgress = Math.max(1, state.missionTarget);
    state.missionSucceeded = true;
    state.missionFailed = false;
    state.missionMedal = 'gold';
    p1.rank = 1;
    p1.finished = true;
    p1.finishTimeSec = finishSec;
    state.phase = 'finished';
    state.winnerKartId = p1.id;
    state.events.push({
      type: 'missionComplete',
      timeSec: finishSec,
      medal: 'gold',
    });
    return;
  }

  // Race / Time Trial instant win
  p1.lap = state.laps;
  p1.maxCheckpoint = 0;
  p1.finished = true;
  p1.finishTimeSec = finishSec;
  p1.totalProgress = state.laps + 100 - finishSec * 0.001;
  p1.rank = 1;
  if (p1.lapTimesSec.length === 0) {
    const perLap = finishSec / Math.max(1, state.laps);
    for (let l = 0; l < state.laps; l++) {
      p1.lapTimesSec.push(perLap);
    }
  }

  for (let i = 1; i < state.karts.length; i++) {
    const k = state.karts[i];
    k.finished = true;
    k.finishTimeSec = finishSec + i * 1.25;
    k.rank = i + 1;
    k.totalProgress = state.laps + 100 - k.finishTimeSec * 0.001;
  }

  state.phase = 'finished';
  state.winnerKartId = p1.id;
  recordGhostSample(state, 0, true);
  state.events.push({
    type: 'kartFinish',
    kartId: p1.id,
    rank: 1,
    finishTimeSec: finishSec,
  });
}

/**
 * Deterministically generates a genuine 60 Hz physics-driven Developer Ghost Tape
 * for Time Trial using `track.devGhostSeed`.
 */
export function generateDevGhostTape(
  track: TrackDef,
  character: CharacterDef,
  speedClassOrMirror: SpeedClassId | boolean = 2,
  mirrorArg = false
): GhostTape {
  const speedClass: SpeedClassId =
    typeof speedClassOrMirror === 'boolean' ? 2 : speedClassOrMirror;
  const mirror =
    typeof speedClassOrMirror === 'boolean' ? speedClassOrMirror : mirrorArg;

  const world = createSimWorld({
    mode: 'timeTrial',
    seed: track.devGhostSeed,
    speedClass,
    mirror,
    laps: track.laps,
    humanCount: 0,
    totalKarts: 1,
    track,
    characters: [character],
  });

  // Skip countdown cleanly in dev ghost generation by letting countdown tick normally
  const maxTicks = 9000;
  for (let t = 0; t < maxTicks; t++) {
    stepSimWorld(world);
    if (world.state.phase === 'finished') {
      break;
    }
  }

  const tape = buildGhostTape(world, 0);
  if (tape && world.state.phase === 'finished' && tape.frames.length >= 2) {
    return tape;
  }

  return buildSplineFallbackGhostTape(track, character, speedClass, mirror);
}
