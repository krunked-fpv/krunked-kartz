import {
  DEFAULT_LAPS,
  GroundType,
  type SceneryAnchor,
  type SceneryKind,
  type SplinePoint,
  type TrackDef,
  type TrackFeature,
} from '../contracts/index.js';
import { makeTheme } from './palettes.js';

function makeItemRow(s: number): TrackFeature[] {
  return [
    { kind: 'itemBox', s, lateralNorm: -0.6 },
    { kind: 'itemBox', s, lateralNorm: -0.2 },
    { kind: 'itemBox', s, lateralNorm: 0.2 },
    { kind: 'itemBox', s, lateralNorm: 0.6 },
  ];
}

function makeRingArc(
  startS: number,
  endS: number,
  count: number,
  lateralStart: number,
  lateralEnd: number
): TrackFeature[] {
  const out: TrackFeature[] = [];
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0 : i / (count - 1);
    const s = (startS + (endS - startS) * t + 1) % 1;
    const lateralNorm = Number((lateralStart + (lateralEnd - lateralStart) * t).toFixed(3));
    out.push({ kind: 'ring', s: Number(s.toFixed(4)), lateralNorm });
  }
  return out;
}

function makeSceneryPairs(
  count: number,
  startS: number,
  endS: number,
  leftKind: SceneryKind,
  rightKind: SceneryKind,
  lateralMin: number,
  lateralMax: number,
  scaleMin: number,
  scaleMax: number,
  colors: readonly string[]
): SceneryAnchor[] {
  const anchors: SceneryAnchor[] = [];
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0 : i / (count - 1);
    const s = Number(((startS + (endS - startS) * t) % 1).toFixed(4));
    const wave = 0.5 + 0.5 * Math.sin(i * 1.7);
    const latL = Number((-(lateralMin + (lateralMax - lateralMin) * wave)).toFixed(2));
    const latR = Number((lateralMin + (lateralMax - lateralMin) * (1 - wave)).toFixed(2));
    const scaleL = Number((scaleMin + (scaleMax - scaleMin) * wave).toFixed(2));
    const scaleR = Number((scaleMin + (scaleMax - scaleMin) * (1 - wave)).toFixed(2));
    anchors.push(
      {
        kind: leftKind,
        s,
        lateralMult: latL,
        scale: scaleL,
        color: colors[i % colors.length],
      },
      {
        kind: rightKind,
        s: Number(((s + 0.008) % 1).toFixed(4)),
        lateralMult: latR,
        scale: scaleR,
        color: colors[(i + 1) % colors.length],
      }
    );
  }
  return anchors;
}

// ============================================================================
// TRACK 1 — VR ERA: Neon Horizon Circuit (vr-meloon-1)
// Twilight cyber void, neon grid overlay, sweeping banked S-curves, elevated
// neon bridge ramp, and double-boost homestretch.
// ============================================================================
const VR_MELOON_POINTS: SplinePoint[] = [
  { x: 0, y: 0, z: 0, halfWidth: 13.5, bank: 0, offroadSurface: GroundType.Grass, offroadMargin: 10 },
  { x: 0, y: 0, z: 70, halfWidth: 13.5, bank: 0, offroadSurface: GroundType.Grass, offroadMargin: 10 },
  { x: -30, y: 1, z: 132, halfWidth: 13, bank: -0.1, offroadSurface: GroundType.Grass, offroadMargin: 10 },
  { x: -92, y: 2, z: 158, halfWidth: 13, bank: -0.13, offroadSurface: GroundType.Grass, offroadMargin: 10 },
  { x: -154, y: 2, z: 132, halfWidth: 12.5, bank: -0.09, offroadSurface: GroundType.Grass, offroadMargin: 10 },
  { x: -186, y: 3, z: 74, halfWidth: 12.5, bank: 0, offroadSurface: GroundType.Grass, offroadMargin: 10 },
  { x: -178, y: 4, z: 14, halfWidth: 12.5, bank: 0.06, offroadSurface: GroundType.Grass, offroadMargin: 10 },
  { x: -176, y: 5, z: -44, halfWidth: 12.5, bank: 0, offroadSurface: GroundType.Grass, offroadMargin: 10 },
  { x: -196, y: 7, z: -100, halfWidth: 12, bank: -0.09, offroadSurface: GroundType.Grass, offroadMargin: 10 },
  { x: -206, y: 10, z: -156, halfWidth: 12, bank: -0.12, offroadSurface: GroundType.Grass, offroadMargin: 10 },
  {
    x: -172,
    y: 14,
    z: -198,
    halfWidth: 12,
    bank: -0.08,
    wallLeft: true,
    wallRight: true,
    offroadSurface: GroundType.Pitfall,
    offroadMargin: 4,
  },
  {
    x: -112,
    y: 16,
    z: -210,
    halfWidth: 12,
    bank: 0,
    wallLeft: true,
    wallRight: true,
    offroadSurface: GroundType.Pitfall,
    offroadMargin: 4,
    isJumpRamp: true,
    rampImpulse: 11.5,
  },
  {
    x: -52,
    y: 11,
    z: -202,
    halfWidth: 12.5,
    bank: 0,
    wallLeft: true,
    wallRight: true,
    offroadSurface: GroundType.Pitfall,
    offroadMargin: 4,
  },
  {
    x: -8,
    y: 5,
    z: -166,
    halfWidth: 13,
    bank: -0.09,
    wallLeft: true,
    wallRight: true,
    offroadSurface: GroundType.Grass,
    offroadMargin: 8,
  },
  {
    x: 12,
    y: 1,
    z: -116,
    halfWidth: 13.5,
    bank: -0.05,
    isBoostPad: true,
    boostTier: 2,
    offroadSurface: GroundType.Grass,
    offroadMargin: 10,
  },
  {
    x: 6,
    y: 0,
    z: -66,
    halfWidth: 13.5,
    bank: 0,
    offroadSurface: GroundType.Grass,
    offroadMargin: 10,
  },
  { x: 0, y: 0, z: -30, halfWidth: 13.5, bank: 0, offroadSurface: GroundType.Grass, offroadMargin: 10 },
];

const VR_MELOON_FEATURES: TrackFeature[] = [
  // 3 Item-box rows (4 boxes each)
  ...makeItemRow(0.14),
  ...makeItemRow(0.49),
  ...makeItemRow(0.82),
  // 24 Rings tracing apex lines (4 chains of 6)
  ...makeRingArc(0.05, 0.12, 6, 0.0, 0.45),
  ...makeRingArc(0.24, 0.34, 6, 0.45, -0.35),
  ...makeRingArc(0.58, 0.68, 6, -0.25, 0.15),
  ...makeRingArc(0.87, 0.95, 6, 0.0, 0.0),
  // Exactly 4 Golden Shrooms on bold risk lines
  { kind: 'goldenShroom', s: 0.20, lateralNorm: 0.78 },
  { kind: 'goldenShroom', s: 0.42, lateralNorm: -0.76 },
  { kind: 'goldenShroom', s: 0.72, lateralNorm: 0.0 },
  { kind: 'goldenShroom', s: 0.92, lateralNorm: -0.68 },
  // 4 Boost pads (including the double boost straight near finish!)
  { kind: 'boostPad', s: 0.37, lateralNorm: -0.22, tier: 2 },
  { kind: 'boostPad', s: 0.63, lateralNorm: 0.0, tier: 2 },
  { kind: 'boostPad', s: 0.87, lateralNorm: -0.28, tier: 2 },
  { kind: 'boostPad', s: 0.92, lateralNorm: 0.28, tier: 3 },
  // Jump ramp indicator aligned to elevated bridge crest
  { kind: 'ramp', s: 0.70, lateralNorm: 0.0 },
  // 10 Neon Cyber Gates for Mission 02 (Neon Gate Dash)
  { kind: 'gate', s: 0.07, lateralNorm: 0.0, label: 'G1' },
  { kind: 'gate', s: 0.17, lateralNorm: 0.4, label: 'G2' },
  { kind: 'gate', s: 0.27, lateralNorm: 0.35, label: 'G3' },
  { kind: 'gate', s: 0.37, lateralNorm: -0.35, label: 'G4' },
  { kind: 'gate', s: 0.47, lateralNorm: 0.3, label: 'G5' },
  { kind: 'gate', s: 0.57, lateralNorm: 0.15, label: 'G6' },
  { kind: 'gate', s: 0.68, lateralNorm: 0.0, label: 'G7' },
  { kind: 'gate', s: 0.77, lateralNorm: -0.15, label: 'G8' },
  { kind: 'gate', s: 0.87, lateralNorm: -0.15, label: 'G9' },
  { kind: 'gate', s: 0.95, lateralNorm: 0.0, label: 'G10' },
];

const VR_MELOON_SCENERY: SceneryAnchor[] = [
  ...makeSceneryPairs(12, 0.02, 0.96, 'pillar', 'crystal', 1.52, 2.25, 1.0, 1.8, ['#00f5ff', '#ff2bd6', '#9d4edd']),
  ...makeSceneryPairs(8, 0.06, 0.92, 'lamp', 'building', 1.75, 2.38, 1.1, 2.0, ['#00f5ff', '#ff4fd8', '#5e2bff']),
  ...makeSceneryPairs(6, 0.10, 0.88, 'ringGate', 'arch', 1.48, 1.85, 1.0, 1.35, ['#ff2bd6', '#00f5ff']),
];

// ============================================================================
// TRACK 2 — SUPER 16 ERA: Emerald Meadow Circuit (s16-square-1)
// Vibrant flat Mode-7 circuit (y = 0), red/white checkered curbs, striped
// emerald grass shortcut with hidden boost pad, Chroma color-switch strip!
// ============================================================================
const S16_SQUARE_POINTS: SplinePoint[] = [
  { x: 0, y: 0, z: 0, halfWidth: 13.5, offroadSurface: GroundType.Grass, offroadMargin: 14 },
  { x: 0, y: 0, z: 72, halfWidth: 13.5, offroadSurface: GroundType.Grass, offroadMargin: 14 },
  { x: -30, y: 0, z: 134, halfWidth: 13, offroadSurface: GroundType.Grass, offroadMargin: 14 },
  { x: -94, y: 0, z: 156, halfWidth: 13, offroadSurface: GroundType.Grass, offroadMargin: 14 },
  { x: -156, y: 0, z: 126, halfWidth: 13, offroadSurface: GroundType.Grass, offroadMargin: 14 },
  { x: -184, y: 0, z: 68, halfWidth: 13, offroadSurface: GroundType.Grass, offroadMargin: 14 },
  {
    x: -178,
    y: 0,
    z: 8,
    halfWidth: 13.5,
    isColorSwitch: true,
    offroadSurface: GroundType.Grass,
    offroadMargin: 14,
  },
  {
    x: -162,
    y: 0,
    z: -48,
    halfWidth: 13,
    isColorSwitch: true,
    offroadSurface: GroundType.Grass,
    offroadMargin: 14,
  },
  { x: -154, y: 0, z: -106, halfWidth: 12.5, offroadSurface: GroundType.Grass, offroadMargin: 16 },
  { x: -162, y: 0, z: -164, halfWidth: 12.5, offroadSurface: GroundType.Grass, offroadMargin: 16 },
  { x: -138, y: 0, z: -218, halfWidth: 12.5, offroadSurface: GroundType.Grass, offroadMargin: 18 },
  { x: -78, y: 0, z: -238, halfWidth: 13, offroadSurface: GroundType.Grass, offroadMargin: 18 },
  { x: -18, y: 0, z: -210, halfWidth: 13, offroadSurface: GroundType.Grass, offroadMargin: 16 },
  { x: 16, y: 0, z: -158, halfWidth: 13, offroadSurface: GroundType.Grass, offroadMargin: 14 },
  { x: 14, y: 0, z: -100, halfWidth: 13.5, offroadSurface: GroundType.Grass, offroadMargin: 14 },
  { x: 4, y: 0, z: -50, halfWidth: 13.5, offroadSurface: GroundType.Grass, offroadMargin: 14 },
  { x: 0, y: 0, z: -24, halfWidth: 13.5, offroadSurface: GroundType.Grass, offroadMargin: 14 },
];

const S16_SQUARE_FEATURES: TrackFeature[] = [
  // 3 Item-box rows (4 boxes each)
  ...makeItemRow(0.15),
  ...makeItemRow(0.47),
  ...makeItemRow(0.83),
  // 22 Rings tracing clean Mode-7 drift lines
  ...makeRingArc(0.05, 0.13, 6, 0.0, 0.5),
  ...makeRingArc(0.28, 0.38, 6, 0.0, -0.35),
  ...makeRingArc(0.58, 0.68, 6, 0.45, 0.5),
  ...makeRingArc(0.88, 0.95, 4, 0.0, 0.0),
  // Exactly 4 Golden Shrooms (including the off-road emerald shortcut!)
  { kind: 'goldenShroom', s: 0.20, lateralNorm: 0.85 },
  { kind: 'goldenShroom', s: 0.41, lateralNorm: -0.72 },
  { kind: 'goldenShroom', s: 0.67, lateralNorm: 1.36 }, // Inside grass shortcut reward!
  { kind: 'goldenShroom', s: 0.86, lateralNorm: -0.75 },
  // 4 Boost pads (including the hidden emerald grass shortcut pad!)
  { kind: 'boostPad', s: 0.34, lateralNorm: 0.0, tier: 2 },
  { kind: 'boostPad', s: 0.65, lateralNorm: 1.32, tier: 3 }, // Hidden grass shortcut turbo pad!
  { kind: 'boostPad', s: 0.77, lateralNorm: 0.25, tier: 2 },
  { kind: 'boostPad', s: 0.93, lateralNorm: 0.0, tier: 2 },
  // Drift gates highlighting prime sweeping corners
  { kind: 'driftGate', s: 0.19, lateralNorm: 0.35 },
  { kind: 'driftGate', s: 0.54, lateralNorm: -0.35 },
  { kind: 'driftGate', s: 0.66, lateralNorm: 0.4 },
  { kind: 'driftGate', s: 0.78, lateralNorm: 0.35 },
];

const S16_SQUARE_SCENERY: SceneryAnchor[] = [
  ...makeSceneryPairs(12, 0.02, 0.96, 'palm', 'pine', 1.58, 2.32, 1.0, 1.65, ['#22c55e', '#16a34a', '#4ade80']),
  ...makeSceneryPairs(8, 0.05, 0.92, 'tree', 'mushroom', 1.68, 2.38, 0.95, 1.5, ['#ff3b30', '#ffe135', '#2ecc71']),
  ...makeSceneryPairs(5, 0.01, 0.86, 'grandstand', 'banner', 1.52, 1.92, 1.0, 1.4, ['#e62929', '#ffffff', '#ffdd33']),
];

// ============================================================================
// TRACK 3 — ADVANCE ERA: Citadel Indoor Speedway (adv-knight-1)
// Warm stone & crimson royal speedway with glowing lava edge behind partial
// walls, flowing chicanes, and an explosive Royal Gallery triple boost chain!
// ============================================================================
const ADV_KNIGHT_POINTS: SplinePoint[] = [
  { x: 0, y: 0, z: 0, halfWidth: 13, bank: 0, wallLeft: true, wallRight: true, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: 0, y: 0, z: 66, halfWidth: 13, bank: 0, wallLeft: true, wallRight: true, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: -28, y: 1, z: 124, halfWidth: 12.5, bank: -0.1, wallLeft: true, wallRight: false, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: -86, y: 2, z: 148, halfWidth: 12.5, bank: -0.13, wallLeft: true, wallRight: false, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: -146, y: 3, z: 124, halfWidth: 12, bank: -0.08, wallLeft: true, wallRight: false, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: -180, y: 4, z: 72, halfWidth: 12, bank: 0, wallLeft: false, wallRight: true, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: -174, y: 5, z: 16, halfWidth: 12, bank: 0.04, wallLeft: false, wallRight: true, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: -172, y: 6, z: -38, halfWidth: 12, bank: 0, wallLeft: true, wallRight: false, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: -190, y: 6, z: -92, halfWidth: 12, bank: -0.09, wallLeft: true, wallRight: false, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: -196, y: 5, z: -150, halfWidth: 12, bank: -0.12, wallLeft: true, wallRight: false, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: -162, y: 4, z: -190, halfWidth: 12, bank: -0.08, wallLeft: true, wallRight: true, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  {
    x: -110,
    y: 3,
    z: -196,
    halfWidth: 12.5,
    bank: 0,
    wallLeft: true,
    wallRight: true,
    isBoostPad: true,
    boostTier: 2,
    offroadSurface: GroundType.Lava,
    offroadMargin: 6,
  },
  {
    x: -50,
    y: 2,
    z: -194,
    halfWidth: 12.5,
    bank: 0,
    wallLeft: true,
    wallRight: true,
    offroadSurface: GroundType.Lava,
    offroadMargin: 6,
  },
  {
    x: 6,
    y: 1,
    z: -170,
    halfWidth: 12.5,
    bank: -0.09,
    wallLeft: true,
    wallRight: false,
    offroadSurface: GroundType.Lava,
    offroadMargin: 6,
  },
  {
    x: 26,
    y: 0,
    z: -120,
    halfWidth: 13,
    bank: -0.09,
    wallLeft: true,
    wallRight: false,
    offroadSurface: GroundType.Lava,
    offroadMargin: 6,
  },
  { x: 14, y: 0, z: -68, halfWidth: 13, bank: 0, wallLeft: true, wallRight: true, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: 0, y: 0, z: -32, halfWidth: 13, bank: 0, wallLeft: true, wallRight: true, offroadSurface: GroundType.Lava, offroadMargin: 6 },
];

const ADV_KNIGHT_FEATURES: TrackFeature[] = [
  // 3 Item-box rows (4 boxes each)
  ...makeItemRow(0.15),
  ...makeItemRow(0.50),
  ...makeItemRow(0.84),
  // 22 Rings tracing citadel chicanes and boost gallery
  ...makeRingArc(0.06, 0.14, 6, 0.0, 0.45),
  ...makeRingArc(0.28, 0.40, 6, 0.35, -0.35),
  ...makeRingArc(0.65, 0.77, 6, 0.0, 0.0),
  ...makeRingArc(0.89, 0.95, 4, 0.1, 0.0),
  // Exactly 4 Golden Shrooms right near the bold magma edge lines
  { kind: 'goldenShroom', s: 0.21, lateralNorm: 0.78 },
  { kind: 'goldenShroom', s: 0.40, lateralNorm: -0.78 },
  { kind: 'goldenShroom', s: 0.72, lateralNorm: 0.65 },
  { kind: 'goldenShroom', s: 0.87, lateralNorm: 0.76 },
  // 5 Boost pads featuring the signature Royal Gallery Triple Boost Chain!
  { kind: 'boostPad', s: 0.45, lateralNorm: 0.0, tier: 1 },
  { kind: 'boostPad', s: 0.67, lateralNorm: -0.25, tier: 2 },
  { kind: 'boostPad', s: 0.72, lateralNorm: 0.25, tier: 2 },
  { kind: 'boostPad', s: 0.77, lateralNorm: 0.0, tier: 3 },
  { kind: 'boostPad', s: 0.93, lateralNorm: 0.0, tier: 2 },
];

const ADV_KNIGHT_SCENERY: SceneryAnchor[] = [
  ...makeSceneryPairs(11, 0.02, 0.96, 'arch', 'banner', 1.48, 1.98, 1.0, 1.5, ['#c91f37', '#f6c445', '#7e7167']),
  ...makeSceneryPairs(8, 0.06, 0.92, 'pillar', 'lamp', 1.55, 2.2, 1.0, 1.6, ['#ff8811', '#ffd166', '#4c4148']),
  ...makeSceneryPairs(6, 0.12, 0.88, 'rock', 'volcano', 1.9, 2.38, 1.2, 2.0, ['#e84a1b', '#5c4d4a']),
];

// ============================================================================
// TRACK 4 — ULTRA 64 ERA: Summit Stadium Raceway (u64-emerald-1)
// Dramatic 3D mountain climb, banked downhill hairpin, big-air jump ramp,
// boost cannon into the stadium homestretch, grandstands, pines & coastal vista!
// ============================================================================
const U64_EMERALD_POINTS: SplinePoint[] = [
  { x: 0, y: 0, z: 0, halfWidth: 14, bank: 0, offroadSurface: GroundType.Grass, offroadMargin: 12 },
  { x: 0, y: 0, z: 74, halfWidth: 14, bank: 0, offroadSurface: GroundType.Grass, offroadMargin: 12 },
  { x: -30, y: 3, z: 138, halfWidth: 13.5, bank: -0.1, offroadSurface: GroundType.Grass, offroadMargin: 12 },
  { x: -94, y: 8, z: 170, halfWidth: 13, bank: -0.13, offroadSurface: GroundType.Grass, offroadMargin: 10 },
  { x: -162, y: 14, z: 152, halfWidth: 12.5, bank: -0.12, offroadSurface: GroundType.Grass, offroadMargin: 10 },
  { x: -212, y: 19, z: 106, halfWidth: 12.5, bank: -0.1, offroadSurface: GroundType.Snow, offroadMargin: 10 },
  { x: -236, y: 22, z: 44, halfWidth: 12.5, bank: -0.06, offroadSurface: GroundType.Snow, offroadMargin: 10 },
  { x: -242, y: 21, z: -22, halfWidth: 12.5, bank: -0.13, offroadSurface: GroundType.Snow, offroadMargin: 10 },
  { x: -224, y: 16, z: -88, halfWidth: 13, bank: -0.16, offroadSurface: GroundType.Grass, offroadMargin: 10 },
  { x: -182, y: 11, z: -146, halfWidth: 13, bank: -0.14, offroadSurface: GroundType.Grass, offroadMargin: 10 },
  {
    x: -124,
    y: 8,
    z: -184,
    halfWidth: 13.5,
    bank: -0.06,
    isJumpRamp: true,
    rampImpulse: 13.5,
    offroadSurface: GroundType.Sand,
    offroadMargin: 12,
  },
  {
    x: -58,
    y: 4,
    z: -198,
    halfWidth: 14,
    bank: 0,
    offroadSurface: GroundType.Sand,
    offroadMargin: 14,
  },
  {
    x: 4,
    y: 3,
    z: -178,
    halfWidth: 13.5,
    bank: -0.12,
    offroadSurface: GroundType.Sand,
    offroadMargin: 12,
  },
  {
    x: 26,
    y: 2,
    z: -128,
    halfWidth: 13.5,
    bank: -0.08,
    isCannon: true,
    cannonTargetS: 0.96,
    wallLeft: true,
    wallRight: true,
    offroadSurface: GroundType.ShallowWater,
    offroadMargin: 10,
  },
  {
    x: 12,
    y: 1,
    z: -74,
    halfWidth: 14,
    bank: 0,
    offroadSurface: GroundType.Grass,
    offroadMargin: 12,
  },
  { x: 0, y: 0, z: -34, halfWidth: 14, bank: 0, offroadSurface: GroundType.Grass, offroadMargin: 12 },
];

const U64_EMERALD_FEATURES: TrackFeature[] = [
  // 3 Item-box rows (4 boxes each)
  ...makeItemRow(0.14),
  ...makeItemRow(0.48),
  ...makeItemRow(0.80),
  // 24 Rings tracing alpine climb, downhill hairpin & coastal landing
  ...makeRingArc(0.04, 0.12, 6, 0.0, 0.45),
  ...makeRingArc(0.26, 0.36, 6, 0.4, 0.3),
  ...makeRingArc(0.52, 0.62, 6, 0.5, 0.25),
  ...makeRingArc(0.71, 0.78, 6, 0.0, 0.0),
  // Exactly 4 Golden Shrooms on summit, hairpin, jump landing & stadium exit
  { kind: 'goldenShroom', s: 0.33, lateralNorm: 0.78 },
  { kind: 'goldenShroom', s: 0.56, lateralNorm: -0.76 },
  { kind: 'goldenShroom', s: 0.74, lateralNorm: 0.0 },
  { kind: 'goldenShroom', s: 0.96, lateralNorm: 0.68 },
  // 4 Boost pads (climb boost, downhill turbo, pre-ramp kicker, finish sprint)
  { kind: 'boostPad', s: 0.21, lateralNorm: 0.2, tier: 2 },
  { kind: 'boostPad', s: 0.59, lateralNorm: 0.3, tier: 2 },
  { kind: 'boostPad', s: 0.66, lateralNorm: 0.0, tier: 3 },
  { kind: 'boostPad', s: 0.96, lateralNorm: 0.0, tier: 2 },
  // Big-air jump ramp marker aligned to jump ramp segment
  { kind: 'ramp', s: 0.69, lateralNorm: 0.0 },
];

const U64_EMERALD_SCENERY: SceneryAnchor[] = [
  ...makeSceneryPairs(10, 0.02, 0.96, 'pine', 'tree', 1.56, 2.34, 1.0, 1.85, ['#1f7a3f', '#2d9d4e', '#46b868']),
  ...makeSceneryPairs(6, 0.01, 0.16, 'grandstand', 'banner', 1.52, 1.95, 1.1, 1.5, ['#18a0fb', '#ffcf24', '#ffffff']),
  ...makeSceneryPairs(6, 0.32, 0.64, 'rock', 'lamp', 1.65, 2.32, 1.1, 1.9, ['#8d99ae', '#edf2f4', '#ffcf24']),
  ...makeSceneryPairs(5, 0.68, 0.94, 'ship', 'arch', 1.65, 2.38, 1.1, 1.8, ['#18a0fb', '#e63946', '#ffcf24']),
];

export const TRACKS: readonly TrackDef[] = [
  {
    id: 'vr-meloon-1',
    name: 'Neon Horizon Circuit',
    cupId: 'cup-vr-meloon',
    trackIndexInCup: 0,
    era: 'vr',
    sourceSceneId: 'Track_VR_01',
    sourceTrackIndex: 0,
    laps: DEFAULT_LAPS,
    musicTrackId: 'vr',
    theme: makeTheme('vr', { gridOverlay: true }),
    controlPoints: VR_MELOON_POINTS,
    features: VR_MELOON_FEATURES,
    scenery: VR_MELOON_SCENERY,
    ringQuota: 18,
    goldenShroomQuota: 4,
    parTimeSec: 68,
    devGhostSeed: 1001,
  },
  {
    id: 's16-square-1',
    name: 'Emerald Meadow Circuit',
    cupId: 'cup-s16-square',
    trackIndexInCup: 0,
    era: 'super16',
    sourceSceneId: 'Track_S16_01',
    sourceTrackIndex: 1,
    laps: DEFAULT_LAPS,
    musicTrackId: 'super16',
    theme: makeTheme('super16', { flatMode7: true }),
    controlPoints: S16_SQUARE_POINTS,
    features: S16_SQUARE_FEATURES,
    scenery: S16_SQUARE_SCENERY,
    ringQuota: 18,
    goldenShroomQuota: 4,
    parTimeSec: 66,
    devGhostSeed: 2001,
  },
  {
    id: 'adv-knight-1',
    name: 'Citadel Indoor Speedway',
    cupId: 'cup-adv-knight',
    trackIndexInCup: 0,
    era: 'advance',
    sourceSceneId: 'Track_ADV_01',
    sourceTrackIndex: 2,
    laps: DEFAULT_LAPS,
    musicTrackId: 'advance',
    theme: makeTheme('advance'),
    controlPoints: ADV_KNIGHT_POINTS,
    features: ADV_KNIGHT_FEATURES,
    scenery: ADV_KNIGHT_SCENERY,
    ringQuota: 18,
    goldenShroomQuota: 4,
    parTimeSec: 68,
    devGhostSeed: 3001,
  },
  {
    id: 'u64-emerald-1',
    name: 'Summit Stadium Raceway',
    cupId: 'cup-u64-emerald',
    trackIndexInCup: 0,
    era: 'ultra64',
    sourceSceneId: 'Track_U64_01',
    sourceTrackIndex: 3,
    laps: DEFAULT_LAPS,
    musicTrackId: 'ultra64',
    theme: makeTheme('ultra64'),
    controlPoints: U64_EMERALD_POINTS,
    features: U64_EMERALD_FEATURES,
    scenery: U64_EMERALD_SCENERY,
    ringQuota: 20,
    goldenShroomQuota: 4,
    parTimeSec: 74,
    devGhostSeed: 4001,
  },
] as const;

export const TRACK_BY_ID: Record<string, TrackDef> = Object.fromEntries(
  TRACKS.map((track) => [track.id, track])
);

export function getTrackDef(id: string): TrackDef {
  return TRACK_BY_ID[id] ?? TRACKS[0];
}
