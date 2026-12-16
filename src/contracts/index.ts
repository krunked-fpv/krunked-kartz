// ============================================================================
// KRUNKED KARTZ — LOCKED SHARED CONTRACTS & VERIFIED RETAIL GROUND TRUTH
// Single Source of Truth across @simcore, @content, @renderer, @uiux, @audio,
// @extractor, and @playtester. Zero DOM or Three.js runtime imports allowed.
// ============================================================================

export const KRUNKED_BRAND_NAME = 'Krunked Kartz';
export const PACKAGE_SLUG = 'krunked-kartz';
export const SAVE_KEY = 'krunked_kartz_save_v1';

// ----------------------------------------------------------------------------
// 1. SIMULATION TIMING & WORLD PHYSICS (extracted from Unity Time/PhysicsMgr)
// ----------------------------------------------------------------------------
export const SIM_HZ = 60 as const;
export const SIM_DT = 1 / 60;
export const GRAVITY = -9.81;
export const MAX_KARTS = 8 as const;
export const MAX_LOCAL_PLAYERS = 4 as const;
export const DEFAULT_LAPS = 3 as const;

// ----------------------------------------------------------------------------
// 2. TASTE_NOTES ROSTER INVARIANT (NON-NEGOTIABLE)
// ----------------------------------------------------------------------------
export const TASTE_BASE_NAMES = [
  'Josh',
  'krunked',
  'Scott',
  'Jared',
  'D-Love',
  'Panyard',
  'C-Wade',
  'Mowissa',
  'Violet',
  'Ozias',
] as const;

export function getTasteDisplayName(slotIndex: number): string {
  const base = TASTE_BASE_NAMES[slotIndex % TASTE_BASE_NAMES.length];
  const cycle = Math.floor(slotIndex / TASTE_BASE_NAMES.length);
  return cycle === 0 ? base : `${base} ${cycle + 1}`;
}

export const TASTE_NAME_REGEX =
  /^(Josh|krunked|Scott|Jared|D-Love|Panyard|C-Wade|Mowissa|Violet|Ozias)( [2-9]\d*)?$/;

// ----------------------------------------------------------------------------
// 3. SPEED CLASSES, 8-GEAR TRANSMISSION, HANDLING, DRIFT & SLIPSTREAM
// ----------------------------------------------------------------------------
export type SpeedClassId = 0 | 1 | 2 | 3;

export interface SpeedClassSpec {
  id: SpeedClassId;
  label: '25cc' | '50cc' | '100cc' | '150cc';
  speedMultiplier: number;
  baseTopGear: number;
  maxTopGear: number;
  boostForce: readonly [number, number, number]; // [Tier1, Tier2, Tier3]
}

export const SPEED_CLASSES: readonly SpeedClassSpec[] = [
  { id: 0, label: '25cc', speedMultiplier: 0.12, baseTopGear: 4, maxTopGear: 4, boostForce: [10, 15, 20] },
  { id: 1, label: '50cc', speedMultiplier: 0.13, baseTopGear: 4, maxTopGear: 5, boostForce: [15, 20, 25] },
  { id: 2, label: '100cc', speedMultiplier: 0.14, baseTopGear: 5, maxTopGear: 6, boostForce: [15, 20, 25] },
  { id: 3, label: '150cc', speedMultiplier: 0.15, baseTopGear: 5, maxTopGear: 7, boostForce: [15, 20, 25] },
] as const;

export interface GearSpec {
  gear: number;
  speedIncBy: number;
  ultraSpeedIncBy: number;
  speedToMoveMax: number;
  speedDecBy: number;
  speedSlowdown: number;
  slipSpeed: number;
}

export const GEARBOX_CURVE: readonly GearSpec[] = [
  { gear: 0, speedIncBy: 88, ultraSpeedIncBy: 164, speedToMoveMax: 32, speedDecBy: 64, speedSlowdown: 2, slipSpeed: 0 },
  { gear: 1, speedIncBy: 128, ultraSpeedIncBy: 256, speedToMoveMax: 128, speedDecBy: 64, speedSlowdown: 4, slipSpeed: 2 },
  { gear: 2, speedIncBy: 88, ultraSpeedIncBy: 164, speedToMoveMax: 256, speedDecBy: 64, speedSlowdown: 8, slipSpeed: 4 },
  { gear: 3, speedIncBy: 64, ultraSpeedIncBy: 128, speedToMoveMax: 300, speedDecBy: 64, speedSlowdown: 16, slipSpeed: 8 },
  { gear: 4, speedIncBy: 32, ultraSpeedIncBy: 64, speedToMoveMax: 356, speedDecBy: 64, speedSlowdown: 24, slipSpeed: 12 },
  { gear: 5, speedIncBy: 16, ultraSpeedIncBy: 32, speedToMoveMax: 400, speedDecBy: 64, speedSlowdown: 28, slipSpeed: 16 },
  { gear: 6, speedIncBy: 8, ultraSpeedIncBy: 16, speedToMoveMax: 456, speedDecBy: 64, speedSlowdown: 32, slipSpeed: 20 },
  { gear: 7, speedIncBy: 4, ultraSpeedIncBy: 8, speedToMoveMax: 520, speedDecBy: 24, speedSlowdown: 12, slipSpeed: 24 },
] as const;

export const STAR_TURN_MULTIPLIERS = [1.20, 1.25, 1.30, 1.40, 1.50] as const;

export const HANDLING_CONFIG = {
  slipSpeedMultiplier: 0.25,
  turningSidewaysForce: 0.55,
  steeringMultiplier2022: 1.50,
  ultraTurnStarBonus: 0.30,
  boostAccelMultiplier: 4.0,
  wallHeadOnDotThreshold: -0.4,
  wallDebounceSec: 0.1,
} as const;

export const DRIFT_CONFIG = {
  steeringOffsetTargetsDeg: [5, 20, 25, 30] as readonly [number, number, number, number],
  speedIn: 0.5,
  speedOut: 2.0,
  returnMult: 0.2,
  chargeGoalSec: 2.4, // Tuned retail staged drift charge ([1.5, 1.0, 0.5] -> ~0.53s T1, ~1.33s T2, ~2.93s T3)
  stageChargeRates: [1.5, 1.0, 0.5] as readonly [number, number, number],
  tier1Ratio: 1 / 3,
  tier2Ratio: 2 / 3,
  tier3Ratio: 1.0,
  boostLifeSec: [0, 1.0, 1.5, 2.0] as readonly [number, number, number, number],
  hopBaseSpeed: 5.8,
  hopEraMult: { vr: 1.2, super16: 1.2, advance: 1.25, ultra64: 1.4 } as const,
} as const;

export const TRICK_CONFIG = {
  windowSec: 0.28,
  animSec: 0.44,
  landingBoostLifeSec: 0.75,
  landingBoostTier: 1 as DriftTier,
  airPopVyBonus: 1.6,
} as const;

export const BOOST_CONFIG = {
  tierLifeSec: [0, 1.0, 1.5, 2.0] as readonly [number, number, number, number],
  padDefaultTier: 1 as DriftTier,
  ringSpeedBump: 8,
  ringChainFallbackBoostSec: 0.65,
  ringGoalBoostSec: 1.0,
  shroomSingleBoostSec: 0.75,
  goldenInitialBurstSec: 2.0,
  itemBoxRespawnTicks: 222, // Retail 3.0s hidden + ~0.7s grow-in to 0.5 scale @ 60Hz
  rouletteDurationSec: 1.65,
  rouletteEarlyLockDelaySec: 0.45,
  spinoutHumanSec: 1.0,
  spinoutCpuSec: 1.5,
} as const;

export const SLIPSTREAM_CONFIG = {
  buildRatePerSec: 1.0,
  decayRatePerSec: 0.5,
  graceSec: 1.0,
  windconeVisualSec: 0.5,
  triggerSec: 3.0,
  boostLifeSec: 3.5,
  nonUltraBoostTier: 1 as DriftTier,
  ultraBoostTier: 2 as DriftTier,
  maxDistMeters: 20,
  minDistMeters: 2.5,
  maxLateralMeters: 2.8,
} as const;

export const START_REV_CONFIG = {
  countdownTotalTicks: 180, // 3 seconds @ 60Hz (3-2-1-GO)
  sweetSpotMinGear: 4,
  sweetSpotMaxCharge: 1.15,
  overRevThreshold: 1.35,
  stallTicks: 42,
  shakeMin: 0.03,
  shakeMax: 0.10,
} as const;

// ----------------------------------------------------------------------------
// 4. GROUND SURFACES (exact 14-value e_groundType enum)
// ----------------------------------------------------------------------------
export const GroundType = {
  Nothing: 0,
  Road: 1,
  Grass: 2,
  Sand: 3,
  Water: 4,
  Snow: 5,
  Ice: 6,
  Lava: 7,
  ShallowWater: 8,
  BoostZone: 9,
  RechargeZone: 10,
  Pitfall: 11,
  Stuck: 12,
  Conveyor: 13,
} as const;

export type GroundTypeId = (typeof GroundType)[keyof typeof GroundType];
export const GROUND_TYPE_COUNT = 14 as const;

// ----------------------------------------------------------------------------
// 5. 11 POWERUPS & 8-RANK WEIGHTED POOLS (extracted from PowerupsManager)
// ----------------------------------------------------------------------------
export const POWERUP_IDS = [
  'boost1',
  'boost2',
  'boost3',
  'greenMelon',
  'tripleMelon',
  'pineapple',
  'gelato',
  'loconut',
  'pumpking',
  'tomato',
  'beetablokka',
] as const;

export type PowerupId = (typeof POWERUP_IDS)[number];

export const POSITION_ITEM_POOLS: readonly (readonly PowerupId[])[] = [
  // 1st (Pool 0)
  ['boost2', 'greenMelon', 'pineapple', 'gelato', 'loconut'],
  // 2nd (Pool 1)
  ['boost2', 'boost3', 'tripleMelon', 'pineapple', 'loconut', 'tomato', 'beetablokka'],
  // 3rd (Pool 2)
  ['boost2', 'boost3', 'tripleMelon', 'pineapple', 'loconut', 'beetablokka'],
  // 4th (Pool 3)
  ['boost3', 'boost3', 'tripleMelon', 'pineapple', 'loconut', 'pumpking', 'beetablokka'],
  // 5th (Pool 4)
  ['boost3', 'boost3', 'tripleMelon', 'loconut', 'pumpking', 'tomato', 'beetablokka'],
  // 6th (Pool 5)
  ['boost3', 'boost3', 'boost3', 'loconut', 'pumpking', 'beetablokka'],
  // 7th (Pool 6)
  ['boost3', 'loconut', 'pumpking', 'beetablokka'],
  // 8th (Pool 7)
  ['boost3'],
] as const;

export const RING_CHAIN_POWERUP_THRESHOLD = 6 as const;
export const GOLDEN_BOOST_LIFE_SEC = 9.0 as const;
export const GOLDEN_BLINK_WARN_SEC = 5.0 as const;

export interface PowerupDef {
  id: PowerupId;
  stripIndex: number;
  name: string;
  shortName: string;
  iconKey: string;
  canTrail: boolean;
  isOffensive: boolean;
  isDefensive: boolean;
  isBoost: boolean;
  durationSec: number;
  projectileSpeed: number;
  maxBounces: number;
  armDelaySec: number;
  description: string;
}

// ----------------------------------------------------------------------------
// 6. AI RUBBERBANDING & CUP SCORING
// ----------------------------------------------------------------------------
export const AI_RUBBERBAND_CONFIG = {
  turningSidewaysForce: [21, 18, 15, 12, 9, 6, 3, 2] as readonly number[],
  elastic25cc: [0.0, 0.25, 0.225, 0.20, 0.175, 0.15, 0.10, 0.05] as readonly number[],
  elastic50cc: [0.0, 0.25, 0.225, 0.20, 0.175, 0.15, 0.10, 0.05] as readonly number[],
  elastic100cc: [0.0, 0.35, 0.30, 0.25, 0.20, 0.15, 0.10, 0.05] as readonly number[],
  elastic150cc: [0.0, 0.55, 0.50, 0.45, 0.40, 0.35, 0.30, 0.25] as readonly number[],
  ultraElastic: [0.0, 0.70, 0.65, 0.60, 0.50, 0.40, 0.30, 0.20] as readonly number[],
  catchupMultiplier: [4.0, 3.6, 3.5, 3.1] as readonly number[],
  speedClassElasticScale: [0.5, 0.8, 1.0, 1.0] as readonly number[],
  superCatchupMultiplier: 1.7,
  aheadOfHumanEaseMultiplier: 0.2,
  elasticSpeedToMoveScale: 40,
  cpuEngineSpeedMultiplier: [
    [0.110, 0.113, 0.116, 0.119, 0.122],
    [0.120, 0.123, 0.126, 0.129, 0.132],
    [0.140, 0.143, 0.146, 0.149, 0.152],
    [0.160, 0.163, 0.166, 0.169, 0.172],
  ] as readonly (readonly [number, number, number, number, number])[],
} as const;

export const CUP_POINTS = [12, 10, 8, 6, 4, 3, 2, 1] as const;

// ----------------------------------------------------------------------------
// 7. CAMERA & SPRITESHEET RENDERER SPECS
// ----------------------------------------------------------------------------
export const CAMERA_CONFIG = {
  baseFovDeg: 48,
  boostMaxFovDeg: 62,
  brakeFovDeg: 44,
  localOffset: [0, 1.75, -7.15] as readonly [number, number, number],
  pitchDownDeg: 15.8,
  driftRollTiltDeg: 12,
  driftRollSpeedIn: 2.0,
  driftRollSpeedOut: 1.0,
  driftYawTiltDeg: 12,
  normalSteerYawDeg: -2,
} as const;

export const SPRITESHEET_CONFIG = {
  sheetWidth: 512,
  sheetHeight: 512,
  gridCols: 8,
  gridRows: 8,
  cellSize: 64,
  angleSlices: 25,
  centerAngleIndex: 12,
  flickerDistance: 2.0,
  lutSize: 8,
  rouletteStripWidth: 352,
  rouletteStripHeight: 32,
  rouletteItemCount: 11,
} as const;

// ----------------------------------------------------------------------------
// 8. CONTENT DEFINITIONS (CHARACTERS, TRACKS, CUPS, ARENAS, MISSIONS)
// ----------------------------------------------------------------------------
export type EraId = 'vr' | 'super16' | 'advance' | 'ultra64';
export type StarRating = 1 | 2 | 3 | 4 | 5;
export type RacerArchetype = 'Speedster' | 'All-Rounder' | 'Drifter' | 'Accel Ace' | 'Heavyweight';

export interface CharacterPalette {
  primary: string;
  secondary: string;
  trim: string;
  helmet: string;
  visor: string;
  skin: string;
  wheel: string;
  seat: string;
}

export type UnlockCondition =
  | { type: 'default' }
  | { type: 'cup'; cupId: string }
  | { type: 'missions'; count: number }
  | { type: 'trophies'; count: number };

export interface CharacterDef {
  id: string;
  slotIndex: number;
  displayName: string;
  sourceKartId: number;
  stats: {
    topSpeed: StarRating;
    accel: StarRating;
    handling: StarRating;
  };
  archetype: RacerArchetype;
  palette: CharacterPalette;
  spriteKey: string;
  paletteKey: string;
  hornPitchHz: number;
  unlockCondition: UnlockCondition;
}

export interface SplinePoint {
  x: number;
  y: number;
  z: number;
  halfWidth: number;
  bank?: number;
  surface?: GroundTypeId;
  offroadSurface?: GroundTypeId;
  offroadMargin?: number;
  wallLeft?: boolean;
  wallRight?: boolean;
  isJumpRamp?: boolean;
  rampImpulse?: number;
  isBoostPad?: boolean;
  boostTier?: 1 | 2 | 3;
  isCannon?: boolean;
  cannonTargetS?: number;
  isColorSwitch?: boolean;
  conveyorDir?: number;
}

export type TrackFeatureKind =
  | 'itemBox'
  | 'ring'
  | 'goldenShroom'
  | 'boostPad'
  | 'ramp'
  | 'hazard'
  | 'gate'
  | 'driftGate'
  | 'jewel'
  | 'enemy';

export interface TrackFeature {
  kind: TrackFeatureKind;
  s: number; // 0..1 normalized along loop
  lateralNorm: number; // -1..1 across road halfWidth (can exceed ±1 for shortcuts!)
  tier?: 1 | 2 | 3;
  radius?: number;
  label?: string;
}

export type SceneryKind =
  | 'pillar'
  | 'tree'
  | 'palm'
  | 'pine'
  | 'building'
  | 'arch'
  | 'crystal'
  | 'banner'
  | 'lamp'
  | 'rock'
  | 'grandstand'
  | 'ringGate'
  | 'cactus'
  | 'mushroom'
  | 'volcano'
  | 'ship';

export interface SceneryAnchor {
  kind: SceneryKind;
  s: number;
  lateralMult: number;
  scale?: number;
  color?: string;
}

export interface TrackTheme {
  skyTop: string;
  skyHorizon: string;
  skyBottom: string;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  roadColor: string;
  roadAltColor: string;
  roadLineColor: string;
  curbA: string;
  curbB: string;
  offroadColor: string;
  offroadAltColor: string;
  wallColor: string;
  wallAccent: string;
  ambientLight: string;
  sunColor: string;
  accentGlow: string;
  gridOverlay?: boolean;
  flatMode7?: boolean;
}

export interface TrackDef {
  id: string;
  name: string;
  cupId: string;
  trackIndexInCup: 0 | 1 | 2 | 3;
  era: EraId;
  sourceSceneId: string;
  sourceTrackIndex: number;
  laps: number;
  musicTrackId: string;
  theme: TrackTheme;
  controlPoints: SplinePoint[];
  features: TrackFeature[];
  scenery: SceneryAnchor[];
  ringQuota: number;
  goldenShroomQuota: number;
  parTimeSec: number;
  devGhostSeed: number;
}

export interface CupDef {
  id: string;
  name: string;
  era: EraId;
  cupIndex: number;
  sourceCupIndex: number;
  trackIds: [string, string, string, string];
  badgeColor: string;
  accentColor: string;
}

export type BattleModeType = 'elimination' | 'relic' | 'gloveKO';
export type ArenaLayoutKind = 'ultra3d' | 'super16' | 'cageManifold';
export type ManifoldShape = 'flat' | 'sphere' | 'cube' | 'donut';

export interface ArenaObstacle {
  x: number;
  y: number;
  z: number;
  hw: number;
  hh: number;
  hd: number;
  color: string;
  isRamp?: boolean;
  isBoost?: boolean;
}

export interface ArenaDef {
  id: string;
  name: string;
  era: EraId;
  layoutKind: ArenaLayoutKind;
  manifoldShape: ManifoldShape;
  sourceSceneId: string;
  halfSize: number;
  theme: TrackTheme;
  spawnPoints: Array<{ x: number; y: number; z: number; yaw: number }>;
  itemPadCoords: Array<{ x: number; y: number; z: number }>;
  obstacles: ArenaObstacle[];
  musicTrackId: string;
}

export type MissionType =
  | 'gates'
  | 'driftgates'
  | 'jewels'
  | 'driftboosts'
  | 'enemies'
  | 'avoidShards'
  | 'race'
  | 'bossFight';

export interface MissionDef {
  id: string;
  index: number;
  title: string;
  description: string;
  missionType: MissionType;
  trackId?: string;
  arenaId?: string;
  characterId: string;
  speedClass: SpeedClassId;
  targetCount: number;
  timeLimitSec: number;
  medalTimesSec: {
    bronze: number;
    silver: number;
    gold: number;
    master: number;
  };
  bossHp?: number;
}

// ----------------------------------------------------------------------------
// 9. INPUT, SIMULATION STATE, ENTITIES, EVENTS & GHOSTS
// ----------------------------------------------------------------------------
export type GameMode = 'grandPrix' | 'quickRace' | 'timeTrial' | 'battle' | 'mission';
export type SimPhase = 'countdown' | 'racing' | 'finished';
export type DriftDirection = 'none' | 'left' | 'right';
export type DriftTier = 0 | 1 | 2 | 3;

export interface InputFrame {
  steer: number; // -1..1
  throttle: number; // 0..1
  brake: number; // 0..1
  hopDrift: boolean;
  useItem: boolean;
  useItemHeld: boolean;
  aimBackward: boolean;
  lookBack: boolean;
  cameraToggle: boolean;
}

export function createEmptyInput(): InputFrame {
  return {
    steer: 0,
    throttle: 0,
    brake: 0,
    hopDrift: false,
    useItem: false,
    useItemHeld: false,
    aimBackward: false,
    lookBack: false,
    cameraToggle: false,
  };
}

export interface KartState {
  id: number;
  slot: number;
  characterId: string;
  displayName: string;
  isHuman: boolean;
  humanIndex: number; // 0..3 or -1 for CPU
  aiSkillTier: number; // 0..7
  alive: boolean;

  // Spatial kinematics
  x: number;
  y: number;
  z: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  prevYaw: number;
  pitch: number;
  roll: number;
  grounded: boolean;
  groundType: GroundTypeId;

  // Drivetrain
  speedToMove: number;
  gear: number;
  forwardSpeed: number;
  wheelSpinDist: number;
  tireFlickerFrame: 0 | 1;
  startRevCharge: number;
  startRevStallTicks: number;

  // Hop, Drift & Slipstream
  hopActive: boolean;
  hopTimer: number;
  prevHopInput: boolean;
  driftState: DriftDirection;
  driftAngleOffset: number; // radians
  driftChargeSec: number;
  driftTier: DriftTier;
  driftStallTimer: number;
  slipstreamTimer: number;
  slipstreamGraceTimer: number;
  slipstreamActive: boolean;

  // Ramp Trick-Boost
  trickWindowTimer: number;
  trickAnimTimer: number;
  trickLandingBoostPending: boolean;
  trickCount: number;

  // Incoming-Threat Lock-On Warning (deterministic sim detection)
  incomingThreat: IncomingThreatInfo | null;

  // Boost, Hazards & Recovery
  boostTimer: number;
  boostTier: DriftTier;
  boostForce: number;
  goldenTimer: number;
  spinoutTimer: number;
  squishTimer: number;
  invulnTimer: number;
  hitFlashTimer: number;
  wallDebounceTimer: number;
  respawnTimer: number;
  cannonTimer: number;
  cannonTargetS: number;
  safeX: number;
  safeY: number;
  safeZ: number;
  safeYaw: number;
  godMode: boolean;

  // Race Progress
  splineT: number;
  lap: number;
  maxCheckpoint: number;
  totalProgress: number;
  rank: number; // 1..8
  finished: boolean;
  finishTimeSec: number;
  lapStartTick: number;
  lapTimesSec: number[];
  wrongWay: boolean;
  rings: number;
  ringChain: number;
  goldenShrooms: number;

  // Weapons
  heldItem: PowerupId | null;
  rouletteTimer: number;
  rouletteTargetItem: PowerupId | null;
  rouletteDisplayItem: PowerupId | null;
  trailingItem: PowerupId | null;
  prevUseItemInput: boolean;
  orbitMelons: number;
  tomatoAmmoTimer: number;
  tomatoCooldownTicks: number;
  shieldActive: boolean;

  // Battle
  hp: number;
  maxHp: number;
  battleScore: number;
  hasRelic: boolean;
  relicHoldTicks: number;
  gloveEnergy: number;
  gloveCooldownTicks: number;
  glovePunchTicks: number;
  battleEliminated: boolean;

  // Render Cues (deterministic, read by renderer)
  visualSteer: number;
  visualLean: number;
  squashY: number;
  shakeOffset: number;
}

export type ProjectileKind =
  | 'greenMelon'
  | 'pineapple'
  | 'gelato'
  | 'loconut'
  | 'pumpking'
  | 'tomato'
  | 'shockwave'
  | 'shard'
  | 'bossHazard';

export interface IncomingThreatInfo {
  projectileId: number;
  kind: ProjectileKind;
  distance: number; // meters
  closingSpeed: number; // m/s
  urgency: number; // 0..1
  lateralOffset: number; // signed meters relative to kart heading
}

export interface PowerupEntity {
  id: number;
  kind: ProjectileKind;
  ownerKartId: number;
  x: number;
  y: number;
  z: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  radius: number;
  bouncesLeft: number;
  lifeTicks: number;
  armDelayTicks: number;
  targetKartId: number | null;
  splineT: number;
  active: boolean;
}

export type PickupKind =
  | 'itemBox'
  | 'ring'
  | 'goldenShroom'
  | 'jewel'
  | 'gate'
  | 'driftGate'
  | 'enemy'
  | 'relic';

export interface PickupEntity {
  id: number;
  kind: PickupKind;
  x: number;
  y: number;
  z: number;
  s: number;
  lateralNorm: number;
  radius: number;
  respawnTicks: number;
  active: boolean;
  collected: boolean;
  hp: number;
  yaw: number;
}

export type SimEvent =
  | { type: 'countdownTick'; value: 3 | 2 | 1 }
  | { type: 'raceGo' }
  | { type: 'hop'; kartId: number }
  | { type: 'kart_trick'; kartId: number; x: number; y: number; z: number }
  | { type: 'driftTierUp'; kartId: number; tier: 1 | 2 | 3 }
  | { type: 'driftRelease'; kartId: number; tier: 1 | 2 | 3 }
  | { type: 'boostTrigger'; kartId: number; tier: 1 | 2 | 3; source: 'pad' | 'item' | 'start' | 'ring' | 'shroom' | 'golden' | 'trick' }
  | { type: 'slipstreamTrigger'; kartId: number }
  | { type: 'wallHit'; kartId: number; x: number; y: number; z: number; intensity: number }
  | { type: 'kartBump'; kartA: number; kartB: number; x: number; y: number; z: number }
  | { type: 'itemRouletteStart'; kartId: number }
  | { type: 'itemRouletteLock'; kartId: number; item: PowerupId }
  | { type: 'itemUse'; kartId: number; item: PowerupId }
  | { type: 'itemHit'; victimId: number; attackerId: number; kind: ProjectileKind | PowerupId; x: number; y: number; z: number }
  | { type: 'shieldBlock'; kartId: number; x: number; y: number; z: number }
  | { type: 'explosion'; x: number; y: number; z: number; radius: number }
  | { type: 'ringCollect'; kartId: number; count: number; chain: number }
  | { type: 'ringChainBonus'; kartId: number }
  | { type: 'goldenShroomCollect'; kartId: number; count: number }
  | { type: 'lapComplete'; kartId: number; lap: number; lapTimeSec: number }
  | { type: 'finalLap'; kartId: number }
  | { type: 'kartFinish'; kartId: number; rank: number; finishTimeSec: number }
  | { type: 'pitfallRespawn'; kartId: number }
  | { type: 'cannonLaunch'; kartId: number }
  | { type: 'battleHit'; victimId: number; attackerId: number; remainingHp: number }
  | { type: 'battleKO'; victimId: number; attackerId: number }
  | { type: 'relicSteal'; thiefId: number; prevHolderId: number | null }
  | { type: 'glovePunch'; kartId: number; hit: boolean }
  | { type: 'missionProgress'; current: number; target: number }
  | { type: 'missionComplete'; timeSec: number; medal: TrophyRank }
  | { type: 'missionFail'; reason: string };

export interface GhostFrame {
  tick: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  driftTier: DriftTier;
  boostTier: DriftTier;
}

export interface GhostTape {
  trackId: string;
  mirror: boolean;
  characterId: string;
  finishTimeSec: number;
  bestLapSec: number;
  sampleIntervalTicks: number;
  frames: GhostFrame[];
}

export interface GhostPlaybackState {
  tape: GhostTape;
  x: number;
  y: number;
  z: number;
  yaw: number;
  driftTier: DriftTier;
  boostTier: DriftTier;
  active: boolean;
}

export interface SimState {
  tick: number;
  seed: number;
  rngState: number;
  mode: GameMode;
  speedClass: SpeedClassId;
  mirror: boolean;
  phase: SimPhase;
  countdownTicks: number;
  raceTicks: number;
  laps: number;
  trackId: string | null;
  arenaId: string | null;
  battleMode: BattleModeType | null;
  battleRound: number;
  battleTargetWins: number;
  missionId: string | null;
  missionType: MissionType | null;
  missionProgress: number;
  missionTarget: number;
  missionTimeLeftTicks: number;
  missionSucceeded: boolean;
  missionFailed: boolean;
  missionMedal: TrophyRank;
  bossHp: number;
  bossMaxHp: number;
  bossX: number;
  bossY: number;
  bossZ: number;
  bossYaw: number;
  humanCount: number;
  karts: KartState[];
  projectiles: PowerupEntity[];
  pickups: PickupEntity[];
  nextEntityId: number;
  events: SimEvent[];
  ghostPlayback: GhostPlaybackState | null;
  ghostRecordedFrames: GhostFrame[];
  winnerKartId: number | null;
  colorSwitchPhase: number;
}

// ----------------------------------------------------------------------------
// 10. RENDER, AUDIO, PACK, SAVE & DEBUG BRIDGE CONTRACTS
// ----------------------------------------------------------------------------
export type TargetFps = 30 | 60 | 90 | 120;
export type ResolutionMode = 'native' | 'retro320' | 'retro240';
export type CameraViewMode = 'chase' | 'cockpit';
export type AssetPackMode = 'builtin' | 'custom';
export type TrophyRank = 'none' | 'bronze' | 'silver' | 'gold' | 'master';
/** '3d' = articulated toon 3D Arcade karts, '2d' = 25-angle pixel billboard Retro karts. */
export type KartStyle = '3d' | '2d';

export interface RenderSettings {
  targetFps: TargetFps;
  classic60Snap: boolean;
  resolutionMode: ResolutionMode;
  cameraMode: CameraViewMode;
  showRearMirror: boolean;
  showMinimap: boolean;
  showControlHints: boolean;
  kartStyle: KartStyle;
}

export interface AudioSettings {
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  muted: boolean;
}

export interface PackSpriteMeta {
  path: string;
  width: number;
  height: number;
  cols?: number;
  rows?: number;
  angles?: number;
  sourceName?: string;
}

export interface PackPaletteMeta {
  path: string;
  width: number;
  height: number;
  sourceName?: string;
}

export interface PackAudioMeta {
  path: string;
  format: string;
  fallback?: boolean;
  sourceName?: string;
}

export interface PackManifest {
  version: number;
  mode: AssetPackMode;
  generatedAt: string;
  sourceDir?: string;
  sprites: Record<string, PackSpriteMeta>;
  palettes: Record<string, PackPaletteMeta>;
  audio: Record<string, PackAudioMeta>;
}

export interface KeyBindings {
  accelerate: string;
  brake: string;
  steerLeft: string;
  steerRight: string;
  hopDrift: string;
  useItem: string;
  aimBackward: string;
  lookBack: string;
  cameraToggle: string;
  pause: string;
}

export const DEFAULT_KEY_BINDINGS: KeyBindings = {
  accelerate: 'KeyW',
  brake: 'KeyS',
  steerLeft: 'KeyA',
  steerRight: 'KeyD',
  hopDrift: 'Space',
  useItem: 'KeyE',
  aimBackward: 'KeyQ',
  lookBack: 'Tab',
  cameraToggle: 'KeyC',
  pause: 'Escape',
};

export type GamepadPreset = 'arcade' | 'classic' | 'onehand';
export type TouchControlsMode = 'auto' | 'on' | 'off';
export type TouchLayoutStyle = 'stick' | 'buttons';
export type TouchpadSteerMode = 'auto' | 'on' | 'off';
export type GamepadGlyphFamily = 'xbox' | 'playstation' | 'nintendo' | 'generic';
export type ActiveInputDevice = 'keyboard' | 'gamepad' | 'touch' | 'touchpad';

export interface ControllerSettings {
  gamepadPreset: GamepadPreset;
  stickDeadzone: number;
  steeringSensitivity: number;
  autoAccelerate: boolean;
  touchAutoGas: boolean;
  rumbleEnabled: boolean;
  touchControlsMode: TouchControlsMode;
  touchLayout: TouchLayoutStyle;
  touchpadSteer: TouchpadSteerMode;
}

export const DEFAULT_CONTROLLER_SETTINGS: ControllerSettings = {
  gamepadPreset: 'arcade',
  stickDeadzone: 0.16,
  steeringSensitivity: 1.0,
  autoAccelerate: false,
  touchAutoGas: true,
  rumbleEnabled: true,
  touchControlsMode: 'auto',
  touchLayout: 'buttons',
  touchpadSteer: 'auto',
};

export interface ConnectedControllerInfo {
  slot: number;
  gamepadIndex: number;
  id: string;
  label: string;
  family: GamepadGlyphFamily;
  isStandardMapping: boolean;
  connected: boolean;
  axes: readonly [number, number, number, number];
  activeButtons: number[];
}

export interface InputDeviceStatus {
  activeDevice: ActiveInputDevice;
  activeGlyphFamily: GamepadGlyphFamily;
  isTouchCapable: boolean;
  isTeslaBrowser: boolean;
  connectedControllers: ConnectedControllerInfo[];
  touchOverlayActive: boolean;
  touchpadSteerValue: number;
}

export type MenuNavAction =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'confirm'
  | 'back'
  | 'tabPrev'
  | 'tabNext'
  | 'start';

export interface TouchInputSnapshot {
  steer: number;
  throttle: number;
  brake: number;
  hopDrift: boolean;
  useItemHeld: boolean;
  aimBackward: boolean;
  lookBack: boolean;
}

export interface TrackRecord {
  bestRaceSec: number | null;
  bestLapSec: number | null;
  bestCharacterId: string | null;
  ringGoalMet: boolean;
  shroomGoalMet: boolean;
  firstPlaceMet: boolean;
}

export interface SaveData {
  version: number;
  selectedCharacterId: string;
  selectedSpeedClass: SpeedClassId;
  mirrorUnlocked: boolean;
  preferredPackMode: AssetPackMode;
  renderSettings: RenderSettings;
  audioSettings: AudioSettings;
  keyBindings: KeyBindings;
  controllerSettings: ControllerSettings;
  cupTrophies: Record<string, TrophyRank>; // key: `${cupId}_${speedClass}_${mirror ? 'M' : 'N'}`
  trackRecords: Record<string, TrackRecord>; // key: `${trackId}_${mirror ? 'M' : 'N'}`
  missionMedals: Record<string, TrophyRank>; // key: missionId
  ghosts: Record<string, GhostTape>; // key: `${trackId}_${mirror ? 'M' : 'N'}`
  unlockedCharacters: string[];
  totalRacesCompleted: number;
  totalBattleWins: number;
}

export type UiScreenId =
  | 'title'
  | 'modeSelect'
  | 'characterSelect'
  | 'cupSelect'
  | 'trackSelect'
  | 'battleSelect'
  | 'missionSelect'
  | 'trophyRoom'
  | 'options'
  | 'racing'
  | 'paused'
  | 'raceResults'
  | 'cupPodium';

export interface GrandPrixSession {
  cupId: string;
  speedClass: SpeedClassId;
  mirror: boolean;
  humanCount: number;
  raceIndex: number; // 0..3
  pointsBySlot: number[];
  characterIdsBySlot: string[];
  displayNamesBySlot: string[];
  completed: boolean;
}

export interface DebugBridge {
  getState: () => SimState | null;
  getHash: () => string;
  getFps: () => number;
  getSimHz: () => number;
  getEntityCounts: () => { karts: number; projectiles: number; pickups: number };
  getMode: () => GameMode | null;
  getScreen: () => UiScreenId;
  getPackMode: () => AssetPackMode;
  warpTrack: (trackId: string, opts?: { speedClass?: SpeedClassId; mirror?: boolean; mode?: GameMode; humanCount?: number }) => void;
  warpArena: (arenaId: string, battleMode?: BattleModeType, humanCount?: number) => void;
  startMission: (missionId: string) => void;
  startGrandPrix: (cupId: string, speedClass?: SpeedClassId, mirror?: boolean, humanCount?: number) => void;
  startSplitScreen: (players: 2 | 3 | 4, trackId?: string, battleArenaId?: string) => void;
  openScreen: (screen: UiScreenId) => void;
  forcePowerup: (powerupId: PowerupId, kartSlot?: number) => void;
  setSpeedClass: (speedClass: SpeedClassId) => void;
  setMirror: (mirror: boolean) => void;
  setGodMode: (enabled: boolean) => void;
  instantWin: () => void;
  stepTicks: (count: number, inputs?: Partial<InputFrame>[]) => string;
  setPackMode: (mode: AssetPackMode) => Promise<void>;
  setRenderSettings: (patch: Partial<RenderSettings>) => void;
  /** Kart style chosen / resolved / actually drawn last frame + live GPU resource counts. */
  getKartRenderInfo: () => {
    kartStyle: KartStyle;
    effectiveKartStyle: KartStyle;
    renderedKartStyle: KartStyle | null;
    geometries: number;
    textures: number;
    calls: number;
    triangles: number;
  };
  getInputStatus: () => InputDeviceStatus;
  setControllerSettings: (patch: Partial<ControllerSettings>) => void;
  spawnIncomingThreat: (kind?: 'loconut' | 'pumpking' | 'greenMelon') => boolean;
  resetSave: () => void;
}

export interface QaTrickStateSnapshot {
  readonly phase: 'none' | 'window' | 'tricking';
  readonly windowSec: number;
  readonly animSec: number;
  readonly landingBoostPending: boolean;
  readonly trickCount: number;
}

export interface QaStateSnapshot {
  readonly screen: UiScreenId;
  readonly mode: GameMode | null;
  readonly era: EraId | null;
  readonly trackId: string | null;
  readonly lap: number;
  readonly maxLaps: number;
  readonly rank: number;
  readonly speed: number;
  readonly gear: number;
  readonly driftTier: DriftTier;
  readonly boostLife: number;
  readonly trickState: QaTrickStateSnapshot;
  readonly incomingThreat: Readonly<IncomingThreatInfo> | null;
  readonly pos: Readonly<{ x: number; y: number; z: number }>;
  readonly hp: number;
  readonly paused: boolean;
  readonly simTick: number;
  readonly stateHash: string;
  readonly fps: number;
  readonly targetFps: TargetFps;
}

export interface QaBridge {
  readonly getState: () => QaStateSnapshot;
}

export * from './splineMath.js';

declare global {
  interface Window {
    __KRUNKED_DEBUG__?: DebugBridge;
    __KRUNKED_QA__?: QaBridge;
  }
}
