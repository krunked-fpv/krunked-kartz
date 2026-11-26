import {
  DEFAULT_LAPS,
  GroundType,
  type EraId,
  type GroundTypeId,
  type SceneryAnchor,
  type SceneryKind,
  type SplinePoint,
  type TrackDef,
  type TrackFeature,
  type TrackTheme,
} from '../contracts/index.js';
import { makeTheme } from './palettes.js';

// ============================================================================
// SHARED FEATURE & SCENERY BUILDERS
// ============================================================================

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
// 18 HANDCRAFTED NON-SELF-INTERSECTING CLOSED SPLINE SILHOUETTES
// Every silhouette begins on a clean straight start/finish segment at (0,0)
// heading +Z, with generous turning radii & >= 40m non-adjacent clearance.
// ============================================================================

type XZ = readonly [number, number];

type SilhouetteId =
  | 'sBoomerang'
  | 'wideLChicane'
  | 'hammerheadZ'
  | 'alpineHorseshoe'
  | 'cloverBend'
  | 'twinHairpinCanyon'
  | 'diamondSpeedway'
  | 'coastalBoomerang'
  | 'spiralClimb'
  | 'figureC'
  | 'doubleApexStadium'
  | 'crescentDunes'
  | 'castleSwitchback'
  | 'glacialRibbon'
  | 'skywayViaduct'
  | 'synthLoop'
  | 'tridentCircuit'
  | 'harborOvalChicane';

const SILHOUETTES: Record<SilhouetteId, readonly XZ[]> = {
  sBoomerang: [
    [0, 0], [0, 72], [-28, 134], [-96, 166], [-164, 142], [-196, 82],
    [-158, 22], [-118, -32], [-164, -96], [-198, -162], [-152, -214], [-80, -216],
    [-18, -182], [20, -124], [12, -62], [0, -32],
  ],
  wideLChicane: [
    [0, 0], [0, 74], [26, 138], [94, 168], [166, 152], [226, 108],
    [248, 38], [214, -22], [146, -42], [108, -96], [144, -158], [110, -214],
    [42, -216], [-12, -166], [-16, -96], [0, -36],
  ],
  hammerheadZ: [
    [0, 0], [0, 70], [-36, 136], [-108, 168], [-186, 160], [-244, 114],
    [-244, 42], [-186, 4], [-114, -20], [-92, -88], [-146, -148], [-128, -216],
    [-58, -234], [12, -196], [24, -124], [8, -54],
  ],
  alpineHorseshoe: [
    [0, 0], [0, 70], [-34, 138], [-108, 172], [-188, 162], [-250, 110],
    [-266, 32], [-236, -46], [-178, -98], [-124, -148], [-104, -216], [-36, -236],
    [28, -198], [42, -128], [22, -62], [0, -30],
  ],
  cloverBend: [
    [0, 0], [0, 68], [42, 134], [114, 160], [180, 122], [196, 50],
    [144, -10], [194, -76], [180, -150], [114, -190], [42, -166], [-28, -192],
    [-92, -160], [-92, -88], [-38, -58], [0, -38],
  ],
  twinHairpinCanyon: [
    [0, 0], [0, 70], [-34, 136], [-104, 164], [-174, 136], [-196, 68],
    [-156, 8], [-98, -34], [-46, -92], [-96, -150], [-168, -166], [-208, -222],
    [-168, -280], [-98, -278], [-32, -234], [6, -170], [14, -100], [0, -40],
  ],
  diamondSpeedway: [
    [0, 0], [0, 78], [50, 150], [126, 200], [204, 154], [256, 84],
    [286, 4], [248, -76], [192, -144], [126, -198], [54, -158], [4, -96],
    [0, -44],
  ],
  coastalBoomerang: [
    [0, 0], [0, 74], [-28, 146], [-88, 200], [-164, 212], [-234, 174],
    [-258, 102], [-220, 34], [-158, -12], [-116, -78], [-128, -152], [-84, -214],
    [-12, -220], [44, -172], [36, -98], [0, -42],
  ],
  spiralClimb: [
    [0, 0], [0, 70], [40, 138], [110, 182], [192, 180], [262, 134],
    [292, 58], [278, -22], [220, -78], [146, -72], [108, -120], [136, -186],
    [90, -238], [22, -230], [-14, -172], [-10, -102], [0, -44],
  ],
  figureC: [
    [0, 0], [0, 70], [-48, 134], [-124, 166], [-204, 152], [-260, 96],
    [-266, 14], [-226, -54], [-158, -76], [-116, -130], [-146, -198], [-92, -244],
    [-18, -230], [24, -170], [18, -96], [0, -42],
  ],
  doubleApexStadium: [
    [0, 0], [0, 78], [44, 150], [118, 184], [198, 166], [248, 104],
    [236, 26], [176, -18], [166, -92], [220, -152], [198, -220], [124, -242],
    [52, -212], [8, -152], [-4, -90], [0, -42],
  ],
  crescentDunes: [
    [0, 0], [0, 74], [-44, 144], [-118, 190], [-204, 198], [-278, 154],
    [-310, 76], [-284, -8], [-220, -68], [-142, -92], [-90, -148], [-30, -186],
    [26, -154], [24, -88], [0, -40],
  ],
  castleSwitchback: [
    [0, 0], [0, 82], [16, 154], [86, 176], [162, 168], [194, 104],
    [136, 56], [134, -18], [212, -46], [234, -118], [186, -180], [110, -188],
    [40, -156], [2, -104], [0, -48],
  ],
  glacialRibbon: [
    [0, 0], [0, 76], [-50, 142], [-128, 162], [-198, 120], [-246, 52],
    [-292, -18], [-284, -98], [-222, -154], [-142, -156], [-92, -102], [-56, -176],
    [12, -206], [66, -156], [42, -88], [0, -42],
  ],
  skywayViaduct: [
    [0, 0], [0, 84], [30, 164], [100, 206], [176, 184], [212, 114],
    [182, 36], [180, -46], [224, -118], [194, -196], [118, -224], [44, -192],
    [8, -124], [0, -56],
  ],
  synthLoop: [
    [0, 0], [0, 76], [-36, 148], [-114, 182], [-194, 162], [-238, 92],
    [-226, 10], [-174, -52], [-224, -118], [-196, -192], [-118, -216], [-42, -188],
    [16, -134], [16, -68], [0, -34],
  ],
  tridentCircuit: [
    [0, 0], [0, 76], [32, 152], [104, 194], [176, 160], [162, 84],
    [236, 52], [278, -16], [238, -88], [164, -84], [166, -162], [102, -208],
    [30, -178], [0, -112], [0, -52],
  ],
  harborOvalChicane: [
    [0, 0], [0, 78], [-32, 152], [-108, 186], [-188, 160], [-226, 90],
    [-218, 10], [-166, -42], [-210, -104], [-186, -178], [-110, -204], [-34, -172],
    [8, -108], [0, -46],
  ],
};

// ============================================================================
// PROCEDURAL TRACK RECIPE BUILDER (FOR 44 NEW WAVE-2 TRACKS)
// ============================================================================

interface SegmentPatch {
  /** Normalized progress range [startFrac, endFrac] over control point indices */
  from: number;
  to: number;
  surface?: GroundTypeId;
  offroadSurface?: GroundTypeId;
  offroadMargin?: number;
  halfWidthDelta?: number;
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

interface SceneryLayerSpec {
  pairs: number;
  startS: number;
  endS: number;
  leftKind: SceneryKind;
  rightKind: SceneryKind;
  lateralMin: number;
  lateralMax: number;
  scaleMin: number;
  scaleMax: number;
  colors: readonly string[];
}

interface TrackBlueprint {
  id: string;
  name: string;
  cupId: string;
  trackIndexInCup: 0 | 1 | 2 | 3;
  era: EraId;
  musicTrackId: string;
  silhouette: SilhouetteId;
  rotDeg: number;
  mirrorX?: boolean;
  scale?: number;
  aspectX?: number;
  halfWidth: number;
  defaultOffroad: GroundTypeId;
  defaultOffroadMargin: number;
  defaultWallLeft?: boolean;
  defaultWallRight?: boolean;
  /** Elevation pattern for 3D eras (ignored / forced 0 on super16!) */
  elevationPeak: number;
  elevationProfile?: 'crest' | 'ridge' | 'twin' | 'plateau' | 'valley';
  bankScale?: number;
  patches?: readonly SegmentPatch[];
  themeOverrides: Partial<TrackTheme>;
  itemRows?: readonly [number, number, number];
  ringArcs: readonly [number, number, number, number, number][];
  goldenShrooms: readonly [number, number][];
  boostPads: readonly [number, number, 1 | 2 | 3][];
  ramps?: readonly [number, number][];
  hazards?: readonly [number, number][];
  driftGates?: readonly [number, number][];
  sceneryLayers: readonly SceneryLayerSpec[];
  ringQuota: number;
  parTimeSec: number;
  devGhostSeed: number;
}

function evalElevation(
  frac: number,
  peak: number,
  profile: TrackBlueprint['elevationProfile']
): number {
  // Always keep start/finish zone flat (frac < 0.10 or frac > 0.88)
  if (peak <= 0 || frac < 0.09 || frac > 0.89) return 0;
  const u = (frac - 0.09) / 0.8; // 0..1 across track interior
  const envelope = Math.sin(u * Math.PI);
  switch (profile) {
    case 'twin':
      return Number((peak * envelope * (0.55 + 0.45 * Math.abs(Math.sin(u * Math.PI * 2)))).toFixed(1));
    case 'plateau': {
      const flat = Math.min(1, envelope * 1.65);
      return Number((peak * flat).toFixed(1));
    }
    case 'ridge':
      return Number((peak * Math.pow(envelope, 1.3) * (0.65 + 0.35 * Math.sin(u * Math.PI * 3))).toFixed(1));
    case 'valley':
      return Number((peak * envelope * (0.75 - 0.35 * Math.cos(u * Math.PI * 2))).toFixed(1));
    case 'crest':
    default:
      return Number((peak * Math.pow(envelope, 1.15)).toFixed(1));
  }
}

function buildTrackFromBlueprint(
  bp: TrackBlueprint,
  sourceTrackIndex: number
): TrackDef {
  const isFlat = bp.era === 'super16';
  const rawPts = SILHOUETTES[bp.silhouette];
  const n = rawPts.length;
  const rad = (bp.rotDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const scale = bp.scale ?? 1.0;
  const aspectX = bp.aspectX ?? 1.0;
  const mx = bp.mirrorX ? -1 : 1;

  // Step 1: Transform base 2D silhouette coordinates
  const transformed: Array<{ x: number; z: number }> = rawPts.map(([rx, rz]) => {
    const sx = rx * mx * scale * aspectX;
    const sz = rz * scale;
    const x = Number((sx * cos - sz * sin).toFixed(1));
    const z = Number((sx * sin + sz * cos).toFixed(1));
    return { x, z };
  });

  // Step 2: Construct SplinePoint array with curvature-based banking, elevation & segment patches
  const controlPoints: SplinePoint[] = transformed.map((pt, i) => {
    const frac = i / n;
    const y = isFlat ? 0 : evalElevation(frac, bp.elevationPeak, bp.elevationProfile);

    // Estimate turn direction from neighboring points for smooth banking on 3D tracks
    let bank = 0;
    if (!isFlat && i >= 2 && i <= n - 2) {
      const prev = transformed[(i - 1 + n) % n];
      const next = transformed[(i + 1) % n];
      const ax = pt.x - prev.x;
      const az = pt.z - prev.z;
      const bx = next.x - pt.x;
      const bz = next.z - pt.z;
      const la = Math.hypot(ax, az) || 1;
      const lb = Math.hypot(bx, bz) || 1;
      // Cross product Y component: positive means turning left, negative turning right
      const cross = (ax * bz - az * bx) / (la * lb);
      const scaleB = bp.bankScale ?? 0.14;
      bank = Number(Math.max(-0.15, Math.min(0.15, -cross * scaleB)).toFixed(3));
    }

    const sp: SplinePoint = {
      x: pt.x,
      y,
      z: pt.z,
      halfWidth: bp.halfWidth,
      bank,
      surface: GroundType.Road,
      offroadSurface: bp.defaultOffroad,
      offroadMargin: bp.defaultOffroadMargin,
    };
    if (bp.defaultWallLeft) sp.wallLeft = true;
    if (bp.defaultWallRight) sp.wallRight = true;

    if (bp.patches) {
      for (const patch of bp.patches) {
        if (frac >= patch.from && frac <= patch.to) {
          if (patch.surface !== undefined) sp.surface = patch.surface;
          if (patch.offroadSurface !== undefined) sp.offroadSurface = patch.offroadSurface;
          if (patch.offroadMargin !== undefined) sp.offroadMargin = patch.offroadMargin;
          if (patch.halfWidthDelta !== undefined) {
            sp.halfWidth = Math.max(9.5, bp.halfWidth + patch.halfWidthDelta);
          }
          if (patch.wallLeft !== undefined) sp.wallLeft = patch.wallLeft;
          if (patch.wallRight !== undefined) sp.wallRight = patch.wallRight;
          if (patch.isJumpRamp !== undefined && !isFlat) {
            sp.isJumpRamp = patch.isJumpRamp;
            sp.rampImpulse = patch.rampImpulse ?? 12.2;
          }
          if (patch.isBoostPad !== undefined) {
            sp.isBoostPad = patch.isBoostPad;
            sp.boostTier = patch.boostTier ?? 2;
          }
          if (patch.isCannon !== undefined && !isFlat) {
            sp.isCannon = patch.isCannon;
            sp.cannonTargetS = patch.cannonTargetS ?? Math.min(0.95, frac + 0.14);
          }
          if (patch.isColorSwitch !== undefined) sp.isColorSwitch = patch.isColorSwitch;
          if (patch.conveyorDir !== undefined) sp.conveyorDir = patch.conveyorDir;
        }
      }
    }

    // Enforce flat Mode-7 guarantee on Super 16-bit tracks
    if (isFlat) {
      sp.y = 0;
      sp.bank = 0;
    }

    return sp;
  });

  // Step 3: Build features (3 item-box rows = 12 boxes, 18-24 rings, 4 Golden Shrooms, boost pads, etc.)
  const rows = bp.itemRows ?? [0.15, 0.49, 0.82];
  const features: TrackFeature[] = [
    ...makeItemRow(rows[0]),
    ...makeItemRow(rows[1]),
    ...makeItemRow(rows[2]),
  ];

  for (const [s0, s1, count, lat0, lat1] of bp.ringArcs) {
    features.push(...makeRingArc(s0, s1, count, lat0, lat1));
  }
  for (const [s, lat] of bp.goldenShrooms) {
    features.push({ kind: 'goldenShroom', s, lateralNorm: lat });
  }
  for (const [s, lat, tier] of bp.boostPads) {
    features.push({ kind: 'boostPad', s, lateralNorm: lat, tier });
  }
  if (bp.ramps && !isFlat) {
    for (const [s, lat] of bp.ramps) {
      features.push({ kind: 'ramp', s, lateralNorm: lat });
    }
  }
  if (bp.hazards) {
    for (const [s, lat] of bp.hazards) {
      features.push({ kind: 'hazard', s, lateralNorm: lat });
    }
  }
  if (bp.driftGates) {
    for (const [s, lat] of bp.driftGates) {
      features.push({ kind: 'driftGate', s, lateralNorm: lat });
    }
  }

  // Step 4: Build scenery anchors (36-54 anchors per track)
  const scenery: SceneryAnchor[] = [];
  for (const layer of bp.sceneryLayers) {
    scenery.push(
      ...makeSceneryPairs(
        layer.pairs,
        layer.startS,
        layer.endS,
        layer.leftKind,
        layer.rightKind,
        layer.lateralMin,
        layer.lateralMax,
        layer.scaleMin,
        layer.scaleMax,
        layer.colors
      )
    );
  }

  const theme = makeTheme(bp.era, {
    ...bp.themeOverrides,
    ...(isFlat ? { flatMode7: true } : {}),
    ...(bp.era === 'vr' ? { gridOverlay: true } : {}),
  });

  return {
    id: bp.id,
    name: bp.name,
    cupId: bp.cupId,
    trackIndexInCup: bp.trackIndexInCup,
    era: bp.era,
    sourceSceneId: `level${sourceTrackIndex + 1}`,
    sourceTrackIndex,
    laps: DEFAULT_LAPS,
    musicTrackId: bp.musicTrackId,
    theme,
    controlPoints,
    features,
    scenery,
    ringQuota: bp.ringQuota,
    goldenShroomQuota: 4,
    parTimeSec: bp.parTimeSec,
    devGhostSeed: bp.devGhostSeed,
  };
}

// ============================================================================
// PRESERVED WAVE 1 FLAGSHIP TRACKS (Track 1 of Meloon, Square, Knight, Emerald)
// ============================================================================

const VR_MELOON_1_POINTS: SplinePoint[] = [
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

const VR_MELOON_1_FEATURES: TrackFeature[] = [
  ...makeItemRow(0.14),
  ...makeItemRow(0.49),
  ...makeItemRow(0.82),
  ...makeRingArc(0.05, 0.12, 6, 0.0, 0.45),
  ...makeRingArc(0.24, 0.34, 6, 0.45, -0.35),
  ...makeRingArc(0.58, 0.68, 6, -0.25, 0.15),
  ...makeRingArc(0.87, 0.95, 6, 0.0, 0.0),
  { kind: 'goldenShroom', s: 0.2, lateralNorm: 0.78 },
  { kind: 'goldenShroom', s: 0.42, lateralNorm: -0.76 },
  { kind: 'goldenShroom', s: 0.72, lateralNorm: 0.0 },
  { kind: 'goldenShroom', s: 0.92, lateralNorm: -0.68 },
  { kind: 'boostPad', s: 0.37, lateralNorm: -0.22, tier: 2 },
  { kind: 'boostPad', s: 0.63, lateralNorm: 0.0, tier: 2 },
  { kind: 'boostPad', s: 0.87, lateralNorm: -0.28, tier: 2 },
  { kind: 'boostPad', s: 0.92, lateralNorm: 0.28, tier: 3 },
  { kind: 'ramp', s: 0.7, lateralNorm: 0.0 },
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

const VR_MELOON_1_SCENERY: SceneryAnchor[] = [
  ...makeSceneryPairs(12, 0.02, 0.96, 'pillar', 'crystal', 1.52, 2.25, 1.0, 1.8, ['#00f5ff', '#ff2bd6', '#9d4edd']),
  ...makeSceneryPairs(8, 0.06, 0.92, 'lamp', 'building', 1.75, 2.38, 1.1, 2.0, ['#00f5ff', '#ff4fd8', '#5e2bff']),
  ...makeSceneryPairs(6, 0.1, 0.88, 'ringGate', 'arch', 1.48, 1.85, 1.0, 1.35, ['#ff2bd6', '#00f5ff']),
];

const S16_SQUARE_1_POINTS: SplinePoint[] = [
  { x: 0, y: 0, z: 0, halfWidth: 13.5, offroadSurface: GroundType.Grass, offroadMargin: 14 },
  { x: 0, y: 0, z: 76, halfWidth: 13.5, offroadSurface: GroundType.Grass, offroadMargin: 14 },
  { x: -38, y: 0, z: 138, halfWidth: 13, offroadSurface: GroundType.Grass, offroadMargin: 14 },
  { x: -112, y: 0, z: 152, halfWidth: 13, offroadSurface: GroundType.Grass, offroadMargin: 14 },
  { x: -178, y: 0, z: 112, halfWidth: 13, offroadSurface: GroundType.Grass, offroadMargin: 14 },
  { x: -190, y: 0, z: 48, halfWidth: 13, offroadSurface: GroundType.Grass, offroadMargin: 14 },
  {
    x: -135,
    y: 0,
    z: 8,
    halfWidth: 13.5,
    isColorSwitch: true,
    offroadSurface: GroundType.Grass,
    offroadMargin: 14,
  },
  {
    x: -88,
    y: 0,
    z: -42,
    halfWidth: 13,
    isColorSwitch: true,
    offroadSurface: GroundType.Grass,
    offroadMargin: 14,
  },
  { x: -135, y: 0, z: -98, halfWidth: 12.5, offroadSurface: GroundType.Grass, offroadMargin: 16 },
  { x: -182, y: 0, z: -154, halfWidth: 12.5, offroadSurface: GroundType.Grass, offroadMargin: 16 },
  { x: -145, y: 0, z: -214, halfWidth: 12.5, offroadSurface: GroundType.Grass, offroadMargin: 18 },
  { x: -72, y: 0, z: -222, halfWidth: 13, offroadSurface: GroundType.Grass, offroadMargin: 18 },
  { x: -8, y: 0, z: -184, halfWidth: 13, offroadSurface: GroundType.Grass, offroadMargin: 16 },
  { x: 26, y: 0, z: -124, halfWidth: 13, offroadSurface: GroundType.Grass, offroadMargin: 14 },
  { x: 14, y: 0, z: -64, halfWidth: 13.5, offroadSurface: GroundType.Grass, offroadMargin: 14 },
  { x: 0, y: 0, z: -28, halfWidth: 13.5, offroadSurface: GroundType.Grass, offroadMargin: 14 },
];

const S16_SQUARE_1_FEATURES: TrackFeature[] = [
  ...makeItemRow(0.15),
  ...makeItemRow(0.47),
  ...makeItemRow(0.83),
  ...makeRingArc(0.05, 0.13, 6, 0.0, 0.5),
  ...makeRingArc(0.28, 0.38, 6, 0.0, -0.35),
  ...makeRingArc(0.58, 0.68, 6, 0.45, 0.5),
  ...makeRingArc(0.88, 0.95, 4, 0.0, 0.0),
  { kind: 'goldenShroom', s: 0.2, lateralNorm: 0.85 },
  { kind: 'goldenShroom', s: 0.41, lateralNorm: -0.72 },
  { kind: 'goldenShroom', s: 0.67, lateralNorm: 1.36 },
  { kind: 'goldenShroom', s: 0.86, lateralNorm: -0.75 },
  { kind: 'boostPad', s: 0.34, lateralNorm: 0.0, tier: 2 },
  { kind: 'boostPad', s: 0.65, lateralNorm: 1.32, tier: 3 },
  { kind: 'boostPad', s: 0.77, lateralNorm: 0.25, tier: 2 },
  { kind: 'boostPad', s: 0.93, lateralNorm: 0.0, tier: 2 },
  { kind: 'driftGate', s: 0.19, lateralNorm: 0.35 },
  { kind: 'driftGate', s: 0.54, lateralNorm: -0.35 },
  { kind: 'driftGate', s: 0.66, lateralNorm: 0.4 },
  { kind: 'driftGate', s: 0.78, lateralNorm: 0.35 },
];

const S16_SQUARE_1_SCENERY: SceneryAnchor[] = [
  ...makeSceneryPairs(12, 0.02, 0.96, 'palm', 'pine', 1.58, 2.32, 1.0, 1.65, ['#22c55e', '#16a34a', '#4ade80']),
  ...makeSceneryPairs(8, 0.05, 0.92, 'tree', 'mushroom', 1.68, 2.38, 0.95, 1.5, ['#ff3b30', '#ffe135', '#2ecc71']),
  ...makeSceneryPairs(5, 0.01, 0.86, 'grandstand', 'banner', 1.52, 1.92, 1.0, 1.4, ['#e62929', '#ffffff', '#ffdd33']),
];

const ADV_KNIGHT_1_POINTS: SplinePoint[] = [
  { x: 0, y: 0, z: 0, halfWidth: 13, bank: 0, wallLeft: true, wallRight: true, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: 0, y: 0, z: 74, halfWidth: 13, bank: 0, wallLeft: true, wallRight: true, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: 42, y: 1, z: 132, halfWidth: 12.5, bank: 0.1, wallLeft: false, wallRight: true, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: 118, y: 2, z: 146, halfWidth: 12.5, bank: 0.12, wallLeft: false, wallRight: true, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: 192, y: 4, z: 112, halfWidth: 12, bank: 0.1, wallLeft: false, wallRight: true, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: 204, y: 5, z: 42, halfWidth: 12, bank: 0.08, wallLeft: true, wallRight: false, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: 146, y: 6, z: -4, halfWidth: 12, bank: -0.06, wallLeft: true, wallRight: false, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: 108, y: 6, z: -64, halfWidth: 12, bank: -0.08, wallLeft: false, wallRight: true, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: 174, y: 5, z: -116, halfWidth: 12, bank: 0.1, wallLeft: false, wallRight: true, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: 186, y: 4, z: -182, halfWidth: 12, bank: 0.12, wallLeft: true, wallRight: true, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  {
    x: 120,
    y: 3,
    z: -212,
    halfWidth: 12.5,
    bank: 0.05,
    wallLeft: true,
    wallRight: true,
    isBoostPad: true,
    boostTier: 2,
    offroadSurface: GroundType.Lava,
    offroadMargin: 6,
  },
  {
    x: 48,
    y: 2,
    z: -192,
    halfWidth: 12.5,
    bank: 0,
    wallLeft: true,
    wallRight: true,
    offroadSurface: GroundType.Lava,
    offroadMargin: 6,
  },
  {
    x: 4,
    y: 1,
    z: -136,
    halfWidth: 13,
    bank: 0.06,
    wallLeft: true,
    wallRight: false,
    offroadSurface: GroundType.Lava,
    offroadMargin: 6,
  },
  { x: -6, y: 0, z: -72, halfWidth: 13, bank: 0, wallLeft: true, wallRight: true, offroadSurface: GroundType.Lava, offroadMargin: 6 },
  { x: 0, y: 0, z: -32, halfWidth: 13, bank: 0, wallLeft: true, wallRight: true, offroadSurface: GroundType.Lava, offroadMargin: 6 },
];

const ADV_KNIGHT_1_FEATURES: TrackFeature[] = [
  ...makeItemRow(0.15),
  ...makeItemRow(0.5),
  ...makeItemRow(0.84),
  ...makeRingArc(0.06, 0.14, 6, 0.0, 0.45),
  ...makeRingArc(0.28, 0.4, 6, 0.35, -0.35),
  ...makeRingArc(0.65, 0.77, 6, 0.0, 0.0),
  ...makeRingArc(0.89, 0.95, 4, 0.1, 0.0),
  { kind: 'goldenShroom', s: 0.21, lateralNorm: 0.78 },
  { kind: 'goldenShroom', s: 0.4, lateralNorm: -0.78 },
  { kind: 'goldenShroom', s: 0.72, lateralNorm: 0.65 },
  { kind: 'goldenShroom', s: 0.87, lateralNorm: 0.76 },
  { kind: 'boostPad', s: 0.45, lateralNorm: 0.0, tier: 1 },
  { kind: 'boostPad', s: 0.67, lateralNorm: -0.25, tier: 2 },
  { kind: 'boostPad', s: 0.72, lateralNorm: 0.25, tier: 2 },
  { kind: 'boostPad', s: 0.77, lateralNorm: 0.0, tier: 3 },
  { kind: 'boostPad', s: 0.93, lateralNorm: 0.0, tier: 2 },
];

const ADV_KNIGHT_1_SCENERY: SceneryAnchor[] = [
  ...makeSceneryPairs(11, 0.02, 0.96, 'arch', 'banner', 1.48, 1.98, 1.0, 1.5, ['#c91f37', '#f6c445', '#7e7167']),
  ...makeSceneryPairs(8, 0.06, 0.92, 'pillar', 'lamp', 1.55, 2.2, 1.0, 1.6, ['#ff8811', '#ffd166', '#4c4148']),
  ...makeSceneryPairs(6, 0.12, 0.88, 'rock', 'volcano', 1.9, 2.38, 1.2, 2.0, ['#e84a1b', '#5c4d4a']),
];

const U64_EMERALD_1_POINTS: SplinePoint[] = [
  { x: 0, y: 0, z: 0, halfWidth: 14, bank: 0, offroadSurface: GroundType.Grass, offroadMargin: 12 },
  { x: 0, y: 0, z: 72, halfWidth: 14, bank: 0, offroadSurface: GroundType.Grass, offroadMargin: 12 },
  { x: -48, y: 4, z: 128, halfWidth: 13.5, bank: -0.1, offroadSurface: GroundType.Grass, offroadMargin: 12 },
  { x: -132, y: 10, z: 148, halfWidth: 13, bank: -0.12, offroadSurface: GroundType.Grass, offroadMargin: 10 },
  { x: -222, y: 17, z: 132, halfWidth: 12.5, bank: -0.1, offroadSurface: GroundType.Snow, offroadMargin: 10 },
  { x: -294, y: 22, z: 82, halfWidth: 12.5, bank: -0.12, offroadSurface: GroundType.Snow, offroadMargin: 10 },
  { x: -318, y: 21, z: 8, halfWidth: 12.5, bank: -0.14, offroadSurface: GroundType.Snow, offroadMargin: 10 },
  { x: -278, y: 15, z: -62, halfWidth: 13, bank: -0.12, offroadSurface: GroundType.Grass, offroadMargin: 10 },
  { x: -206, y: 10, z: -88, halfWidth: 13, bank: 0.04, offroadSurface: GroundType.Grass, offroadMargin: 10 },
  {
    x: -136,
    y: 8,
    z: -74,
    halfWidth: 13.5,
    bank: 0.08,
    isJumpRamp: true,
    rampImpulse: 13.5,
    offroadSurface: GroundType.Sand,
    offroadMargin: 12,
  },
  {
    x: -74,
    y: 4,
    z: -124,
    halfWidth: 14,
    bank: -0.1,
    offroadSurface: GroundType.Sand,
    offroadMargin: 14,
  },
  {
    x: -18,
    y: 3,
    z: -168,
    halfWidth: 13.5,
    bank: -0.12,
    offroadSurface: GroundType.Sand,
    offroadMargin: 12,
  },
  {
    x: 42,
    y: 2,
    z: -134,
    halfWidth: 13.5,
    bank: -0.1,
    isCannon: true,
    cannonTargetS: 0.96,
    wallLeft: true,
    wallRight: true,
    offroadSurface: GroundType.ShallowWater,
    offroadMargin: 10,
  },
  {
    x: 32,
    y: 1,
    z: -68,
    halfWidth: 14,
    bank: -0.05,
    offroadSurface: GroundType.Grass,
    offroadMargin: 12,
  },
  { x: 0, y: 0, z: -34, halfWidth: 14, bank: 0, offroadSurface: GroundType.Grass, offroadMargin: 12 },
];

const U64_EMERALD_1_FEATURES: TrackFeature[] = [
  ...makeItemRow(0.14),
  ...makeItemRow(0.48),
  ...makeItemRow(0.8),
  ...makeRingArc(0.04, 0.12, 6, 0.0, 0.45),
  ...makeRingArc(0.26, 0.36, 6, 0.4, 0.3),
  ...makeRingArc(0.52, 0.62, 6, 0.5, 0.25),
  ...makeRingArc(0.71, 0.78, 6, 0.0, 0.0),
  { kind: 'goldenShroom', s: 0.33, lateralNorm: 0.78 },
  { kind: 'goldenShroom', s: 0.56, lateralNorm: -0.76 },
  { kind: 'goldenShroom', s: 0.74, lateralNorm: 0.0 },
  { kind: 'goldenShroom', s: 0.96, lateralNorm: 0.68 },
  { kind: 'boostPad', s: 0.21, lateralNorm: 0.2, tier: 2 },
  { kind: 'boostPad', s: 0.59, lateralNorm: 0.3, tier: 2 },
  { kind: 'boostPad', s: 0.66, lateralNorm: 0.0, tier: 3 },
  { kind: 'boostPad', s: 0.96, lateralNorm: 0.0, tier: 2 },
  { kind: 'ramp', s: 0.69, lateralNorm: 0.0 },
];

const U64_EMERALD_1_SCENERY: SceneryAnchor[] = [
  ...makeSceneryPairs(10, 0.02, 0.96, 'pine', 'tree', 1.56, 2.34, 1.0, 1.85, ['#1f7a3f', '#2d9d4e', '#46b868']),
  ...makeSceneryPairs(6, 0.01, 0.16, 'grandstand', 'banner', 1.52, 1.95, 1.1, 1.5, ['#18a0fb', '#ffcf24', '#ffffff']),
  ...makeSceneryPairs(6, 0.32, 0.64, 'rock', 'lamp', 1.65, 2.32, 1.1, 1.9, ['#8d99ae', '#edf2f4', '#ffcf24']),
  ...makeSceneryPairs(5, 0.68, 0.94, 'ship', 'arch', 1.65, 2.38, 1.1, 1.8, ['#18a0fb', '#e63946', '#ffcf24']),
];

// ============================================================================
// 44 NEW WAVE-2 TRACK BLUEPRINTS (ORDERED BY CUP 1..12)
// ============================================================================

const WAVE2_BLUEPRINTS: Record<string, TrackBlueprint> = {
  // ---------------- CUP 1: MELOON CUP (VR) ----------------
  'vr-meloon-2': {
    id: 'vr-meloon-2',
    name: 'Pulse Vector Speedway',
    cupId: 'cup-vr-meloon',
    trackIndexInCup: 1,
    era: 'vr',
    musicTrackId: 'vr',
    silhouette: 'diamondSpeedway',
    rotDeg: 0,
    scale: 1.0,
    halfWidth: 13.5,
    defaultOffroad: GroundType.Grass,
    defaultOffroadMargin: 11,
    elevationPeak: 12,
    elevationProfile: 'crest',
    patches: [
      { from: 0.22, to: 0.36, surface: GroundType.RechargeZone },
      { from: 0.52, to: 0.66, isColorSwitch: true },
      { from: 0.78, to: 0.86, isBoostPad: true, boostTier: 2 },
    ],
    themeOverrides: {
      skyTop: '#050821',
      skyHorizon: '#0d3b66',
      fogColor: '#0c2447',
      roadColor: '#131b38',
      roadAltColor: '#1b264d',
      roadLineColor: '#39ff14',
      curbA: '#00f5ff',
      curbB: '#39ff14',
      offroadColor: '#09112b',
      offroadAltColor: '#11214a',
      wallColor: '#1a2f66',
      wallAccent: '#39ff14',
      accentGlow: '#39ff14',
    },
    ringArcs: [
      [0.05, 0.13, 6, -0.2, 0.35],
      [0.28, 0.38, 6, 0.0, 0.0],
      [0.54, 0.64, 6, -0.4, 0.4],
      [0.86, 0.94, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.23, 0.75], [0.48, -0.78], [0.69, 0.72], [0.91, -0.66]],
    boostPads: [[0.19, 0.25, 2], [0.44, -0.2, 2], [0.74, 0.0, 3], [0.91, 0.22, 2]],
    driftGates: [[0.24, 0.35], [0.47, 0.35], [0.72, -0.35]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'pillar', rightKind: 'lamp', lateralMin: 1.52, lateralMax: 2.15, scaleMin: 1.0, scaleMax: 1.65, colors: ['#39ff14', '#00f5ff', '#38bdf8'] },
      { pairs: 7, startS: 0.06, endS: 0.90, leftKind: 'building', rightKind: 'crystal', lateralMin: 1.8, lateralMax: 2.4, scaleMin: 1.1, scaleMax: 1.9, colors: ['#1464ff', '#00f5ff', '#39ff14'] },
      { pairs: 5, startS: 0.12, endS: 0.86, leftKind: 'ringGate', rightKind: 'banner', lateralMin: 1.5, lateralMax: 1.85, scaleMin: 1.0, scaleMax: 1.35, colors: ['#39ff14', '#00f5ff'] },
    ],
    ringQuota: 18,
    parTimeSec: 66,
    devGhostSeed: 1002,
  },

  'vr-meloon-3': {
    id: 'vr-meloon-3',
    name: 'Laser Lagoon Loop',
    cupId: 'cup-vr-meloon',
    trackIndexInCup: 2,
    era: 'vr',
    musicTrackId: 'vr',
    silhouette: 'coastalBoomerang',
    rotDeg: 15,
    scale: 0.96,
    halfWidth: 13.0,
    defaultOffroad: GroundType.Water,
    defaultOffroadMargin: 7,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 11,
    elevationProfile: 'valley',
    patches: [
      { from: 0.18, to: 0.34, surface: GroundType.ShallowWater, offroadSurface: GroundType.Sand, offroadMargin: 15, wallLeft: false, wallRight: false },
      { from: 0.56, to: 0.62, isJumpRamp: true, rampImpulse: 12.2, wallLeft: true, wallRight: true },
      { from: 0.68, to: 0.80, offroadSurface: GroundType.Sand, offroadMargin: 16, wallLeft: false, wallRight: false },
    ],
    themeOverrides: {
      skyTop: '#0d0630',
      skyHorizon: '#ff4d8d',
      skyBottom: '#062c43',
      fogColor: '#1f164a',
      roadColor: '#162542',
      roadAltColor: '#1e3257',
      roadLineColor: '#ff7eb6',
      curbA: '#00f5d4',
      curbB: '#ff5e9c',
      offroadColor: '#05445e',
      offroadAltColor: '#0c6980',
      wallColor: '#1e3a6e',
      wallAccent: '#00f5d4',
      accentGlow: '#00f5d4',
    },
    ringArcs: [
      [0.06, 0.14, 6, 0.0, 0.4],
      [0.24, 0.34, 6, -0.35, 0.25],
      [0.64, 0.74, 6, 0.25, -0.2],
      [0.88, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.25, 1.32], [0.46, -0.74], [0.62, 0.0], [0.75, -1.28]],
    boostPads: [[0.24, 1.28, 3], [0.42, 0.2, 2], [0.55, 0.0, 2], [0.89, 0.0, 2]],
    ramps: [[0.59, 0.0]],
    sceneryLayers: [
      { pairs: 10, startS: 0.03, endS: 0.96, leftKind: 'palm', rightKind: 'crystal', lateralMin: 1.56, lateralMax: 2.28, scaleMin: 1.0, scaleMax: 1.6, colors: ['#00f5d4', '#ff5e9c', '#38bdf8'] },
      { pairs: 7, startS: 0.08, endS: 0.90, leftKind: 'ship', rightKind: 'lamp', lateralMin: 1.72, lateralMax: 2.38, scaleMin: 1.0, scaleMax: 1.7, colors: ['#ff5e9c', '#00f5d4', '#ffe66d'] },
      { pairs: 5, startS: 0.14, endS: 0.84, leftKind: 'arch', rightKind: 'pillar', lateralMin: 1.5, lateralMax: 1.95, scaleMin: 1.0, scaleMax: 1.4, colors: ['#00f5d4', '#ff4d8d'] },
    ],
    ringQuota: 18,
    parTimeSec: 69,
    devGhostSeed: 1003,
  },

  'vr-meloon-4': {
    id: 'vr-meloon-4',
    name: 'Holo Melon Viaduct',
    cupId: 'cup-vr-meloon',
    trackIndexInCup: 3,
    era: 'vr',
    musicTrackId: 'vr',
    silhouette: 'skywayViaduct',
    rotDeg: -20,
    scale: 0.95,
    halfWidth: 12.5,
    defaultOffroad: GroundType.Pitfall,
    defaultOffroadMargin: 4,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 19,
    elevationProfile: 'plateau',
    patches: [
      { from: 0.22, to: 0.34, surface: GroundType.BoostZone, boostTier: 2 },
      { from: 0.70, to: 0.76, isCannon: true, cannonTargetS: 0.87 },
    ],
    themeOverrides: {
      skyTop: '#06031a',
      skyHorizon: '#420a5c',
      fogColor: '#1c0838',
      roadColor: '#1a1538',
      roadAltColor: '#251e4f',
      roadLineColor: '#4dff91',
      curbA: '#4dff91',
      curbB: '#ff2bd6',
      offroadColor: '#0b0521',
      offroadAltColor: '#170c3d',
      wallColor: '#261452',
      wallAccent: '#4dff91',
      accentGlow: '#4dff91',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.35],
      [0.24, 0.34, 6, 0.0, 0.0],
      [0.50, 0.62, 6, 0.4, -0.3],
      [0.89, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.18, -0.74], [0.42, 0.76], [0.64, -0.72], [0.91, 0.65]],
    boostPads: [[0.20, 0.0, 2], [0.46, 0.25, 2], [0.67, 0.0, 3], [0.92, 0.0, 2]],
    sceneryLayers: [
      { pairs: 9, startS: 0.02, endS: 0.96, leftKind: 'ringGate', rightKind: 'pillar', lateralMin: 1.5, lateralMax: 2.1, scaleMin: 1.0, scaleMax: 1.55, colors: ['#4dff91', '#ff2bd6', '#00f5ff'] },
      { pairs: 7, startS: 0.07, endS: 0.92, leftKind: 'building', rightKind: 'ship', lateralMin: 1.85, lateralMax: 2.45, scaleMin: 1.1, scaleMax: 1.9, colors: ['#4dff91', '#ff2bd6', '#7209b7'] },
      { pairs: 5, startS: 0.12, endS: 0.85, leftKind: 'crystal', rightKind: 'arch', lateralMin: 1.55, lateralMax: 2.0, scaleMin: 1.0, scaleMax: 1.5, colors: ['#4dff91', '#00f5ff'] },
    ],
    ringQuota: 18,
    parTimeSec: 70,
    devGhostSeed: 1004,
  },

  // ---------------- CUP 2: PANGAPPLE CUP (VR) ----------------
  'vr-pangapple-1': {
    id: 'vr-pangapple-1',
    name: 'Solar Grid Boulevard',
    cupId: 'cup-vr-pangapple',
    trackIndexInCup: 0,
    era: 'vr',
    musicTrackId: 'vr',
    silhouette: 'wideLChicane',
    rotDeg: 0,
    scale: 0.98,
    halfWidth: 13.5,
    defaultOffroad: GroundType.Sand,
    defaultOffroadMargin: 14,
    elevationPeak: 10,
    elevationProfile: 'crest',
    patches: [
      { from: 0.30, to: 0.40, surface: GroundType.BoostZone, boostTier: 2 },
      { from: 0.62, to: 0.74, offroadSurface: GroundType.Sand, offroadMargin: 18 },
    ],
    themeOverrides: {
      skyTop: '#16052e',
      skyHorizon: '#ff6d00',
      skyBottom: '#2d0b3a',
      fogColor: '#401442',
      roadColor: '#23163b',
      roadAltColor: '#311f52',
      roadLineColor: '#ffd60a',
      curbA: '#ff9e00',
      curbB: '#ff2bd6',
      offroadColor: '#381545',
      offroadAltColor: '#4f1e59',
      wallColor: '#3b1854',
      wallAccent: '#ffd60a',
      sunColor: '#ffb703',
      accentGlow: '#ffd60a',
    },
    ringArcs: [
      [0.06, 0.14, 6, 0.0, -0.4],
      [0.30, 0.40, 6, 0.0, 0.3],
      [0.56, 0.66, 6, 0.35, -0.35],
      [0.86, 0.94, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, -0.78], [0.46, 0.75], [0.68, -1.32], [0.89, 0.72]],
    boostPads: [[0.26, 0.0, 2], [0.66, -1.28, 3], [0.82, 0.25, 2], [0.93, 0.0, 2]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'palm', rightKind: 'pillar', lateralMin: 1.56, lateralMax: 2.25, scaleMin: 1.0, scaleMax: 1.7, colors: ['#ffb703', '#ff2bd6', '#ff6d00'] },
      { pairs: 7, startS: 0.05, endS: 0.92, leftKind: 'cactus', rightKind: 'lamp', lateralMin: 1.75, lateralMax: 2.38, scaleMin: 1.0, scaleMax: 1.6, colors: ['#ffd60a', '#ff9e00', '#ff2bd6'] },
      { pairs: 5, startS: 0.12, endS: 0.84, leftKind: 'arch', rightKind: 'banner', lateralMin: 1.52, lateralMax: 1.9, scaleMin: 1.0, scaleMax: 1.4, colors: ['#ffd60a', '#ff2bd6'] },
    ],
    ringQuota: 18,
    parTimeSec: 67,
    devGhostSeed: 1101,
  },

  'vr-pangapple-2': {
    id: 'vr-pangapple-2',
    name: 'Prism Factory Belt',
    cupId: 'cup-vr-pangapple',
    trackIndexInCup: 1,
    era: 'vr',
    musicTrackId: 'vr',
    silhouette: 'hammerheadZ',
    rotDeg: 10,
    scale: 0.94,
    halfWidth: 13.0,
    defaultOffroad: GroundType.Nothing,
    defaultOffroadMargin: 6,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 14,
    elevationProfile: 'twin',
    patches: [
      { from: 0.20, to: 0.34, surface: GroundType.Conveyor, conveyorDir: 1 },
      { from: 0.44, to: 0.56, surface: GroundType.RechargeZone },
      { from: 0.62, to: 0.74, surface: GroundType.Conveyor, conveyorDir: -1 },
      { from: 0.78, to: 0.88, isColorSwitch: true },
    ],
    themeOverrides: {
      skyTop: '#120826',
      skyHorizon: '#6b1d5c',
      fogColor: '#2d0f42',
      roadColor: '#211c3a',
      roadAltColor: '#2d264d',
      roadLineColor: '#ffbe0b',
      curbA: '#ffbe0b',
      curbB: '#00f5ff',
      offroadColor: '#140c29',
      offroadAltColor: '#221542',
      wallColor: '#362759',
      wallAccent: '#ffbe0b',
      accentGlow: '#ffbe0b',
    },
    ringArcs: [
      [0.06, 0.14, 6, 0.0, 0.35],
      [0.24, 0.34, 6, -0.35, -0.25],
      [0.64, 0.74, 6, 0.35, 0.25],
      [0.88, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.27, -0.74], [0.50, 0.78], [0.68, 0.74], [0.85, -0.7]],
    boostPads: [[0.18, 0.0, 2], [0.48, 0.0, 2], [0.76, -0.25, 2], [0.92, 0.2, 3]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'building', rightKind: 'pillar', lateralMin: 1.65, lateralMax: 2.3, scaleMin: 1.0, scaleMax: 1.8, colors: ['#ffbe0b', '#00f5ff', '#ff006e'] },
      { pairs: 7, startS: 0.06, endS: 0.90, leftKind: 'lamp', rightKind: 'banner', lateralMin: 1.52, lateralMax: 2.05, scaleMin: 1.0, scaleMax: 1.45, colors: ['#ffbe0b', '#00f5ff'] },
      { pairs: 5, startS: 0.14, endS: 0.86, leftKind: 'ringGate', rightKind: 'arch', lateralMin: 1.5, lateralMax: 1.85, scaleMin: 1.0, scaleMax: 1.35, colors: ['#ffbe0b', '#ff2bd6'] },
    ],
    ringQuota: 18,
    parTimeSec: 69,
    devGhostSeed: 1102,
  },

  'vr-pangapple-3': {
    id: 'vr-pangapple-3',
    name: 'Plasma Canyon Drift',
    cupId: 'cup-vr-pangapple',
    trackIndexInCup: 2,
    era: 'vr',
    musicTrackId: 'vr',
    silhouette: 'twinHairpinCanyon',
    rotDeg: -15,
    scale: 0.9,
    halfWidth: 12.8,
    defaultOffroad: GroundType.Sand,
    defaultOffroadMargin: 10,
    elevationPeak: 16,
    elevationProfile: 'ridge',
    patches: [
      { from: 0.32, to: 0.48, offroadSurface: GroundType.Lava, offroadMargin: 6, wallLeft: true, wallRight: false },
      { from: 0.50, to: 0.56, isJumpRamp: true, rampImpulse: 12.8, offroadSurface: GroundType.Lava, offroadMargin: 5, wallLeft: true, wallRight: true },
      { from: 0.62, to: 0.78, offroadSurface: GroundType.Lava, offroadMargin: 6, wallLeft: false, wallRight: true },
    ],
    themeOverrides: {
      skyTop: '#1a0624',
      skyHorizon: '#d9381e',
      skyBottom: '#2b0916',
      fogColor: '#4a1426',
      roadColor: '#26172e',
      roadAltColor: '#362140',
      roadLineColor: '#ff9500',
      curbA: '#ff3b30',
      curbB: '#ffd60a',
      offroadColor: '#45141c',
      offroadAltColor: '#661e26',
      wallColor: '#4a1d36',
      wallAccent: '#ff5e1a',
      sunColor: '#ff7b00',
      accentGlow: '#ff5e1a',
    },
    ringArcs: [
      [0.05, 0.13, 6, 0.0, 0.4],
      [0.24, 0.34, 6, 0.45, -0.25],
      [0.58, 0.68, 6, -0.35, 0.35],
      [0.86, 0.94, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.22, 0.8], [0.42, -0.76], [0.55, 0.0], [0.80, 0.76]],
    boostPads: [[0.28, 0.2, 2], [0.48, 0.0, 3], [0.74, -0.2, 2], [0.92, 0.0, 2]],
    ramps: [[0.53, 0.0]],
    driftGates: [[0.22, 0.35], [0.68, -0.35], [0.82, 0.3]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'rock', rightKind: 'crystal', lateralMin: 1.62, lateralMax: 2.32, scaleMin: 1.1, scaleMax: 1.9, colors: ['#ff5e1a', '#ffd60a', '#7c2d68'] },
      { pairs: 7, startS: 0.07, endS: 0.91, leftKind: 'volcano', rightKind: 'pillar', lateralMin: 1.85, lateralMax: 2.42, scaleMin: 1.0, scaleMax: 1.75, colors: ['#ff3b30', '#ff9500', '#4a1d36'] },
      { pairs: 5, startS: 0.14, endS: 0.84, leftKind: 'arch', rightKind: 'lamp', lateralMin: 1.5, lateralMax: 1.95, scaleMin: 1.0, scaleMax: 1.4, colors: ['#ff9500', '#ff3b30'] },
    ],
    ringQuota: 18,
    parTimeSec: 72,
    devGhostSeed: 1103,
  },

  'vr-pangapple-4': {
    id: 'vr-pangapple-4',
    name: 'Hyper Citrus Spire',
    cupId: 'cup-vr-pangapple',
    trackIndexInCup: 3,
    era: 'vr',
    musicTrackId: 'vr',
    silhouette: 'spiralClimb',
    rotDeg: 25,
    scale: 0.92,
    halfWidth: 12.5,
    defaultOffroad: GroundType.Pitfall,
    defaultOffroadMargin: 4,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 22,
    elevationProfile: 'plateau',
    patches: [
      { from: 0.24, to: 0.38, surface: GroundType.RechargeZone },
      { from: 0.66, to: 0.72, isCannon: true, cannonTargetS: 0.90 },
    ],
    themeOverrides: {
      skyTop: '#0d0424',
      skyHorizon: '#8a1c7c',
      fogColor: '#360d4a',
      roadColor: '#1d1236',
      roadAltColor: '#2a1a4c',
      roadLineColor: '#ffe600',
      curbA: '#ff8800',
      curbB: '#ffe600',
      offroadColor: '#140826',
      offroadAltColor: '#261142',
      wallColor: '#3a1a5e',
      wallAccent: '#ffe600',
      accentGlow: '#ff9e00',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.35],
      [0.26, 0.38, 6, -0.3, 0.3],
      [0.48, 0.60, 6, 0.35, 0.0],
      [0.86, 0.94, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, -0.74], [0.43, 0.76], [0.61, -0.72], [0.90, 0.65]],
    boostPads: [[0.22, 0.0, 2], [0.46, 0.25, 2], [0.64, 0.0, 3], [0.90, 0.0, 2]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'crystal', rightKind: 'pillar', lateralMin: 1.54, lateralMax: 2.2, scaleMin: 1.0, scaleMax: 1.8, colors: ['#ffe600', '#ff8800', '#ff2bd6'] },
      { pairs: 7, startS: 0.08, endS: 0.90, leftKind: 'building', rightKind: 'ringGate', lateralMin: 1.75, lateralMax: 2.38, scaleMin: 1.1, scaleMax: 1.9, colors: ['#ff9e00', '#ff2bd6', '#ffe600'] },
      { pairs: 5, startS: 0.14, endS: 0.86, leftKind: 'ship', rightKind: 'lamp', lateralMin: 1.6, lateralMax: 2.1, scaleMin: 1.0, scaleMax: 1.6, colors: ['#ffe600', '#ff2bd6'] },
    ],
    ringQuota: 18,
    parTimeSec: 71,
    devGhostSeed: 1104,
  },

  // ---------------- CUP 3: GELATO CUP (VR) ----------------
  'vr-gelato-1': {
    id: 'vr-gelato-1',
    name: 'Cryo Synth Glacier',
    cupId: 'cup-vr-gelato',
    trackIndexInCup: 0,
    era: 'vr',
    musicTrackId: 'vr_void',
    silhouette: 'glacialRibbon',
    rotDeg: 0,
    scale: 0.94,
    halfWidth: 13.5,
    defaultOffroad: GroundType.Snow,
    defaultOffroadMargin: 13,
    elevationPeak: 14,
    elevationProfile: 'twin',
    patches: [
      { from: 0.24, to: 0.44, surface: GroundType.Ice },
      { from: 0.60, to: 0.72, offroadSurface: GroundType.Snow, offroadMargin: 18 },
      { from: 0.74, to: 0.84, surface: GroundType.Ice },
    ],
    themeOverrides: {
      skyTop: '#040a24',
      skyHorizon: '#144272',
      skyBottom: '#0a1f3d',
      fogColor: '#0e294b',
      roadColor: '#192a4d',
      roadAltColor: '#223866',
      roadLineColor: '#72efdd',
      curbA: '#72efdd',
      curbB: '#b388ff',
      offroadColor: '#142647',
      offroadAltColor: '#1f3863',
      wallColor: '#29487d',
      wallAccent: '#72efdd',
      sunColor: '#a0e7ff',
      accentGlow: '#72efdd',
    },
    ringArcs: [
      [0.05, 0.13, 6, 0.0, 0.4],
      [0.28, 0.40, 6, 0.35, -0.35],
      [0.58, 0.68, 6, -0.25, 0.35],
      [0.86, 0.94, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.22, 0.76], [0.46, -0.78], [0.66, 1.32], [0.89, -0.72]],
    boostPads: [[0.20, 0.0, 2], [0.50, -0.2, 2], [0.64, 1.28, 3], [0.91, 0.0, 2]],
    sceneryLayers: [
      { pairs: 11, startS: 0.02, endS: 0.96, leftKind: 'crystal', rightKind: 'pine', lateralMin: 1.56, lateralMax: 2.3, scaleMin: 1.0, scaleMax: 1.85, colors: ['#72efdd', '#80ffdb', '#b388ff'] },
      { pairs: 7, startS: 0.07, endS: 0.92, leftKind: 'pillar', rightKind: 'lamp', lateralMin: 1.62, lateralMax: 2.2, scaleMin: 1.0, scaleMax: 1.6, colors: ['#72efdd', '#56cfe1', '#a0e7ff'] },
      { pairs: 4, startS: 0.15, endS: 0.85, leftKind: 'arch', rightKind: 'ringGate', lateralMin: 1.5, lateralMax: 1.85, scaleMin: 1.0, scaleMax: 1.35, colors: ['#72efdd', '#b388ff'] },
    ],
    ringQuota: 18,
    parTimeSec: 70,
    devGhostSeed: 1201,
  },

  'vr-gelato-2': {
    id: 'vr-gelato-2',
    name: 'Pastel Wave Arcade',
    cupId: 'cup-vr-gelato',
    trackIndexInCup: 1,
    era: 'vr',
    musicTrackId: 'vr_void',
    silhouette: 'cloverBend',
    rotDeg: 30,
    scale: 0.96,
    halfWidth: 13.5,
    defaultOffroad: GroundType.Grass,
    defaultOffroadMargin: 12,
    elevationPeak: 11,
    elevationProfile: 'crest',
    patches: [
      { from: 0.20, to: 0.32, isColorSwitch: true },
      { from: 0.48, to: 0.60, offroadSurface: GroundType.ShallowWater, offroadMargin: 12 },
      { from: 0.68, to: 0.80, isColorSwitch: true },
    ],
    themeOverrides: {
      skyTop: '#1b0b3b',
      skyHorizon: '#ff70a6',
      skyBottom: '#241447',
      fogColor: '#3c1e66',
      roadColor: '#251a4a',
      roadAltColor: '#332563',
      roadLineColor: '#72efdd',
      curbA: '#ff70a6',
      curbB: '#72efdd',
      offroadColor: '#1f1542',
      offroadAltColor: '#2f205e',
      wallColor: '#482d80',
      wallAccent: '#ff9ebb',
      sunColor: '#ffd6e0',
      accentGlow: '#ff70a6',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.4],
      [0.24, 0.34, 6, -0.45, 0.45],
      [0.52, 0.62, 6, 0.35, -0.35],
      [0.86, 0.94, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.18, -0.78], [0.42, 0.78], [0.64, -0.76], [0.90, 0.72]],
    boostPads: [[0.16, 0.0, 2], [0.44, 0.25, 2], [0.83, -0.2, 2], [0.93, 0.0, 3]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'mushroom', rightKind: 'crystal', lateralMin: 1.56, lateralMax: 2.28, scaleMin: 1.0, scaleMax: 1.65, colors: ['#ff70a6', '#72efdd', '#ffd166'] },
      { pairs: 7, startS: 0.06, endS: 0.92, leftKind: 'lamp', rightKind: 'banner', lateralMin: 1.55, lateralMax: 2.1, scaleMin: 1.0, scaleMax: 1.45, colors: ['#72efdd', '#ff70a6', '#c77dff'] },
      { pairs: 5, startS: 0.12, endS: 0.86, leftKind: 'ringGate', rightKind: 'arch', lateralMin: 1.5, lateralMax: 1.85, scaleMin: 1.0, scaleMax: 1.35, colors: ['#ff70a6', '#72efdd'] },
    ],
    ringQuota: 18,
    parTimeSec: 68,
    devGhostSeed: 1202,
  },

  'vr-gelato-3': {
    id: 'vr-gelato-3',
    name: 'Subzero Data Tunnel',
    cupId: 'cup-vr-gelato',
    trackIndexInCup: 2,
    era: 'vr',
    musicTrackId: 'vr_void',
    silhouette: 'figureC',
    rotDeg: -10,
    mirrorX: true,
    scale: 0.95,
    halfWidth: 12.8,
    defaultOffroad: GroundType.Pitfall,
    defaultOffroadMargin: 4,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 15,
    elevationProfile: 'plateau',
    patches: [
      { from: 0.22, to: 0.40, surface: GroundType.Ice },
      { from: 0.56, to: 0.72, surface: GroundType.Conveyor, conveyorDir: -1 },
    ],
    themeOverrides: {
      skyTop: '#03071e',
      skyHorizon: '#1d3557',
      fogColor: '#0b1936',
      roadColor: '#121d3d',
      roadAltColor: '#1a2a54',
      roadLineColor: '#48cae4',
      curbA: '#48cae4',
      curbB: '#ff006e',
      offroadColor: '#070e24',
      offroadAltColor: '#111d42',
      wallColor: '#1c2f63',
      wallAccent: '#48cae4',
      accentGlow: '#48cae4',
    },
    ringArcs: [
      [0.06, 0.15, 6, 0.0, -0.35],
      [0.28, 0.40, 6, -0.35, 0.35],
      [0.58, 0.70, 6, 0.35, 0.25],
      [0.86, 0.94, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, -0.74], [0.47, 0.75], [0.66, 0.74], [0.90, -0.7]],
    boostPads: [[0.18, 0.0, 2], [0.49, 0.0, 2], [0.76, -0.25, 2], [0.92, 0.2, 3]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'arch', rightKind: 'pillar', lateralMin: 1.5, lateralMax: 2.1, scaleMin: 1.0, scaleMax: 1.55, colors: ['#48cae4', '#ff006e', '#90e0ef'] },
      { pairs: 7, startS: 0.08, endS: 0.92, leftKind: 'crystal', rightKind: 'building', lateralMin: 1.78, lateralMax: 2.38, scaleMin: 1.0, scaleMax: 1.85, colors: ['#48cae4', '#0077b6', '#ff006e'] },
      { pairs: 5, startS: 0.14, endS: 0.84, leftKind: 'ringGate', rightKind: 'lamp', lateralMin: 1.5, lateralMax: 1.9, scaleMin: 1.0, scaleMax: 1.4, colors: ['#48cae4', '#ff006e'] },
    ],
    ringQuota: 18,
    parTimeSec: 69,
    devGhostSeed: 1203,
  },

  'vr-gelato-4': {
    id: 'vr-gelato-4',
    name: 'Aurora Frost Overpass',
    cupId: 'cup-vr-gelato',
    trackIndexInCup: 3,
    era: 'vr',
    musicTrackId: 'vr_void',
    silhouette: 'doubleApexStadium',
    rotDeg: 20,
    scale: 0.94,
    halfWidth: 13.0,
    defaultOffroad: GroundType.Snow,
    defaultOffroadMargin: 11,
    elevationPeak: 18,
    elevationProfile: 'ridge',
    patches: [
      { from: 0.22, to: 0.36, surface: GroundType.Ice },
      { from: 0.48, to: 0.64, surface: GroundType.RechargeZone, offroadSurface: GroundType.Pitfall, offroadMargin: 4, wallLeft: true, wallRight: true },
      { from: 0.65, to: 0.70, isJumpRamp: true, rampImpulse: 12.6, offroadSurface: GroundType.Pitfall, offroadMargin: 4, wallLeft: true, wallRight: true },
    ],
    themeOverrides: {
      skyTop: '#050821',
      skyHorizon: '#00b4d8',
      skyBottom: '#10002b',
      fogColor: '#132a4f',
      roadColor: '#182447',
      roadAltColor: '#223363',
      roadLineColor: '#64dfdf',
      curbA: '#64dfdf',
      curbB: '#c77dff',
      offroadColor: '#16284f',
      offroadAltColor: '#203b70',
      wallColor: '#2d3a73',
      wallAccent: '#64dfdf',
      sunColor: '#90f1ef',
      accentGlow: '#64dfdf',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.35],
      [0.26, 0.36, 6, -0.35, 0.35],
      [0.52, 0.62, 6, 0.0, 0.0],
      [0.86, 0.94, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, -0.76], [0.42, 0.78], [0.68, 0.0], [0.90, -0.7]],
    boostPads: [[0.18, 0.0, 2], [0.62, 0.0, 3], [0.87, -0.25, 2], [0.92, 0.25, 3]],
    ramps: [[0.67, 0.0]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'crystal', rightKind: 'arch', lateralMin: 1.54, lateralMax: 2.24, scaleMin: 1.0, scaleMax: 1.8, colors: ['#64dfdf', '#c77dff', '#80ffdb'] },
      { pairs: 7, startS: 0.07, endS: 0.92, leftKind: 'pine', rightKind: 'lamp', lateralMin: 1.65, lateralMax: 2.3, scaleMin: 1.0, scaleMax: 1.65, colors: ['#64dfdf', '#48bfe3', '#c77dff'] },
      { pairs: 5, startS: 0.14, endS: 0.86, leftKind: 'ship', rightKind: 'ringGate', lateralMin: 1.62, lateralMax: 2.15, scaleMin: 1.0, scaleMax: 1.6, colors: ['#64dfdf', '#c77dff'] },
    ],
    ringQuota: 18,
    parTimeSec: 71,
    devGhostSeed: 1204,
  },

  // ---------------- CUP 4: LOCONUT CUP (VR) ----------------
  'vr-loconut-1': {
    id: 'vr-loconut-1',
    name: 'Void Circuit Alpha',
    cupId: 'cup-vr-loconut',
    trackIndexInCup: 0,
    era: 'vr',
    musicTrackId: 'vr_void',
    silhouette: 'synthLoop',
    rotDeg: 0,
    scale: 0.96,
    halfWidth: 12.6,
    defaultOffroad: GroundType.Nothing,
    defaultOffroadMargin: 5,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 14,
    elevationProfile: 'twin',
    patches: [
      { from: 0.24, to: 0.38, surface: GroundType.RechargeZone },
      { from: 0.56, to: 0.70, isColorSwitch: true, offroadSurface: GroundType.Pitfall, offroadMargin: 4 },
    ],
    themeOverrides: {
      skyTop: '#03010a',
      skyHorizon: '#2b0538',
      skyBottom: '#060212',
      fogColor: '#140424',
      roadColor: '#120b24',
      roadAltColor: '#1b1136',
      roadLineColor: '#ffe600',
      curbA: '#ff006e',
      curbB: '#ffe600',
      offroadColor: '#080314',
      offroadAltColor: '#120729',
      wallColor: '#240c40',
      wallAccent: '#ff006e',
      sunColor: '#ff006e',
      accentGlow: '#ff006e',
    },
    ringArcs: [
      [0.05, 0.13, 6, 0.0, 0.4],
      [0.26, 0.36, 6, 0.3, -0.3],
      [0.58, 0.68, 6, -0.4, 0.4],
      [0.86, 0.94, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.19, 0.76], [0.46, -0.76], [0.72, 0.74], [0.90, -0.7]],
    boostPads: [[0.20, 0.0, 2], [0.48, 0.25, 2], [0.76, 0.0, 3], [0.92, 0.0, 2]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'pillar', rightKind: 'crystal', lateralMin: 1.54, lateralMax: 2.2, scaleMin: 1.0, scaleMax: 1.8, colors: ['#ff006e', '#ffe600', '#8338ec'] },
      { pairs: 7, startS: 0.06, endS: 0.92, leftKind: 'ringGate', rightKind: 'building', lateralMin: 1.72, lateralMax: 2.38, scaleMin: 1.1, scaleMax: 1.9, colors: ['#ff006e', '#8338ec', '#ffe600'] },
      { pairs: 5, startS: 0.14, endS: 0.86, leftKind: 'arch', rightKind: 'lamp', lateralMin: 1.5, lateralMax: 1.9, scaleMin: 1.0, scaleMax: 1.4, colors: ['#ffe600', '#ff006e'] },
    ],
    ringQuota: 18,
    parTimeSec: 69,
    devGhostSeed: 1301,
  },

  'vr-loconut-2': {
    id: 'vr-loconut-2',
    name: 'Mire Matrix Bog',
    cupId: 'cup-vr-loconut',
    trackIndexInCup: 1,
    era: 'vr',
    musicTrackId: 'vr_void',
    silhouette: 'tridentCircuit',
    rotDeg: 12,
    scale: 0.94,
    halfWidth: 12.8,
    defaultOffroad: GroundType.Stuck,
    defaultOffroadMargin: 13,
    elevationPeak: 11,
    elevationProfile: 'valley',
    patches: [
      { from: 0.26, to: 0.40, surface: GroundType.ShallowWater },
      { from: 0.56, to: 0.62, isJumpRamp: true, rampImpulse: 12.4, wallLeft: true, wallRight: true },
      { from: 0.72, to: 0.82, surface: GroundType.BoostZone, boostTier: 2 },
    ],
    themeOverrides: {
      skyTop: '#06120c',
      skyHorizon: '#2a4d14',
      skyBottom: '#0a1c12',
      fogColor: '#152e1c',
      roadColor: '#192421',
      roadAltColor: '#23332e',
      roadLineColor: '#b4ff1a',
      curbA: '#b4ff1a',
      curbB: '#a855f7',
      offroadColor: '#162912',
      offroadAltColor: '#24401c',
      wallColor: '#2c3d29',
      wallAccent: '#b4ff1a',
      sunColor: '#c8ff4d',
      accentGlow: '#b4ff1a',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.4],
      [0.28, 0.38, 6, -0.35, 0.3],
      [0.64, 0.74, 6, 0.25, -0.25],
      [0.86, 0.94, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.21, -0.78], [0.46, 0.78], [0.60, 0.0], [0.85, -0.74]],
    boostPads: [[0.20, 0.0, 2], [0.53, 0.0, 3], [0.74, 0.2, 2], [0.91, 0.0, 2]],
    ramps: [[0.59, 0.0]],
    hazards: [[0.44, 0.35], [0.80, -0.35]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'mushroom', rightKind: 'crystal', lateralMin: 1.56, lateralMax: 2.3, scaleMin: 1.0, scaleMax: 1.8, colors: ['#b4ff1a', '#a855f7', '#22c55e'] },
      { pairs: 7, startS: 0.07, endS: 0.90, leftKind: 'tree', rightKind: 'pillar', lateralMin: 1.65, lateralMax: 2.35, scaleMin: 1.0, scaleMax: 1.7, colors: ['#4ade80', '#a855f7', '#b4ff1a'] },
      { pairs: 5, startS: 0.15, endS: 0.85, leftKind: 'lamp', rightKind: 'arch', lateralMin: 1.5, lateralMax: 1.95, scaleMin: 1.0, scaleMax: 1.4, colors: ['#b4ff1a', '#a855f7'] },
    ],
    ringQuota: 18,
    parTimeSec: 71,
    devGhostSeed: 1302,
  },

  'vr-loconut-3': {
    id: 'vr-loconut-3',
    name: 'Magma Core Server',
    cupId: 'cup-vr-loconut',
    trackIndexInCup: 2,
    era: 'vr',
    musicTrackId: 'vr_void',
    silhouette: 'castleSwitchback',
    rotDeg: -25,
    scale: 0.96,
    halfWidth: 12.6,
    defaultOffroad: GroundType.Lava,
    defaultOffroadMargin: 6,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 14,
    elevationProfile: 'ridge',
    patches: [
      { from: 0.28, to: 0.44, surface: GroundType.Conveyor, conveyorDir: 1 },
      { from: 0.66, to: 0.78, isBoostPad: true, boostTier: 2 },
    ],
    themeOverrides: {
      skyTop: '#140308',
      skyHorizon: '#7a0c1b',
      skyBottom: '#1c050a',
      fogColor: '#3d0914',
      roadColor: '#1f151b',
      roadAltColor: '#2d1e26',
      roadLineColor: '#ff4d00',
      curbA: '#ff2a2a',
      curbB: '#ffbe0b',
      offroadColor: '#69120b',
      offroadAltColor: '#a3240d',
      wallColor: '#381e27',
      wallAccent: '#ff4d00',
      sunColor: '#ff6b35',
      accentGlow: '#ff4d00',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.35],
      [0.30, 0.42, 6, -0.35, -0.25],
      [0.64, 0.76, 6, 0.0, 0.0],
      [0.87, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, -0.74], [0.48, 0.76], [0.71, -0.72], [0.90, 0.7]],
    boostPads: [[0.22, 0.0, 2], [0.66, -0.25, 2], [0.72, 0.25, 2], [0.78, 0.0, 3], [0.92, 0.0, 2]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'building', rightKind: 'pillar', lateralMin: 1.62, lateralMax: 2.28, scaleMin: 1.0, scaleMax: 1.85, colors: ['#ff4d00', '#ffbe0b', '#381e27'] },
      { pairs: 7, startS: 0.08, endS: 0.92, leftKind: 'volcano', rightKind: 'crystal', lateralMin: 1.85, lateralMax: 2.42, scaleMin: 1.0, scaleMax: 1.75, colors: ['#ff2a2a', '#ff6b35', '#ffbe0b'] },
      { pairs: 5, startS: 0.14, endS: 0.86, leftKind: 'arch', rightKind: 'ringGate', lateralMin: 1.5, lateralMax: 1.88, scaleMin: 1.0, scaleMax: 1.38, colors: ['#ff4d00', '#ffbe0b'] },
    ],
    ringQuota: 18,
    parTimeSec: 70,
    devGhostSeed: 1303,
  },

  'vr-loconut-4': {
    id: 'vr-loconut-4',
    name: 'Omega Starframe Finale',
    cupId: 'cup-vr-loconut',
    trackIndexInCup: 3,
    era: 'vr',
    musicTrackId: 'vr_void',
    silhouette: 'alpineHorseshoe',
    rotDeg: 180,
    mirrorX: true,
    scale: 1.0,
    halfWidth: 12.6,
    defaultOffroad: GroundType.Pitfall,
    defaultOffroadMargin: 4,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 22,
    elevationProfile: 'plateau',
    patches: [
      { from: 0.18, to: 0.30, isColorSwitch: true },
      { from: 0.42, to: 0.54, surface: GroundType.RechargeZone },
      { from: 0.56, to: 0.62, isJumpRamp: true, rampImpulse: 13.0 },
      { from: 0.68, to: 0.72, isCannon: true, cannonTargetS: 0.91 },
    ],
    themeOverrides: {
      skyTop: '#050217',
      skyHorizon: '#3c096c',
      skyBottom: '#0c0529',
      fogColor: '#1f0842',
      roadColor: '#1a153d',
      roadAltColor: '#262057',
      roadLineColor: '#ffffff',
      curbA: '#ffd60a',
      curbB: '#00f5ff',
      offroadColor: '#0b0524',
      offroadAltColor: '#170c45',
      wallColor: '#2f1e6b',
      wallAccent: '#ffd60a',
      sunColor: '#fff3b0',
      accentGlow: '#00f5ff',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, 0.35],
      [0.24, 0.34, 6, -0.4, 0.4],
      [0.46, 0.56, 6, 0.0, 0.0],
      [0.91, 0.96, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, 0.74], [0.40, -0.76], [0.60, 0.0], [0.92, 0.66]],
    boostPads: [[0.34, 0.0, 2], [0.54, 0.0, 3], [0.70, 0.0, 3], [0.94, 0.0, 3]],
    ramps: [[0.59, 0.0]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'ringGate', rightKind: 'crystal', lateralMin: 1.52, lateralMax: 2.22, scaleMin: 1.0, scaleMax: 1.8, colors: ['#ffd60a', '#00f5ff', '#ff006e'] },
      { pairs: 8, startS: 0.06, endS: 0.92, leftKind: 'ship', rightKind: 'pillar', lateralMin: 1.72, lateralMax: 2.38, scaleMin: 1.1, scaleMax: 1.85, colors: ['#00f5ff', '#ffd60a', '#9d4edd'] },
      { pairs: 6, startS: 0.12, endS: 0.88, leftKind: 'arch', rightKind: 'lamp', lateralMin: 1.5, lateralMax: 1.9, scaleMin: 1.0, scaleMax: 1.45, colors: ['#ffd60a', '#00f5ff'] },
    ],
    ringQuota: 20,
    parTimeSec: 72,
    devGhostSeed: 1304,
  },

  // ---------------- CUP 5: SQUARE CUP (SUPER 16-BIT, FLAT MODE-7) ----------------
  's16-square-2': {
    id: 's16-square-2',
    name: 'Sunbeam Beach Loop',
    cupId: 'cup-s16-square',
    trackIndexInCup: 1,
    era: 'super16',
    musicTrackId: 'super16',
    silhouette: 'harborOvalChicane',
    rotDeg: 15,
    scale: 1.0,
    halfWidth: 14.0,
    defaultOffroad: GroundType.Sand,
    defaultOffroadMargin: 16,
    elevationPeak: 0,
    patches: [
      { from: 0.30, to: 0.48, surface: GroundType.ShallowWater, offroadSurface: GroundType.Water, offroadMargin: 8, wallLeft: false, wallRight: true },
      { from: 0.64, to: 0.78, offroadSurface: GroundType.Sand, offroadMargin: 19 },
    ],
    themeOverrides: {
      skyTop: '#0ea5e9',
      skyHorizon: '#bae6fd',
      skyBottom: '#0284c7',
      fogColor: '#bae6fd',
      roadColor: '#e9c46a',
      roadAltColor: '#f4d58d',
      roadLineColor: '#ffffff',
      curbA: '#ff595e',
      curbB: '#ffffff',
      offroadColor: '#f2cc8f',
      offroadAltColor: '#e0b36a',
      wallColor: '#ffffff',
      wallAccent: '#0ea5e9',
      accentGlow: '#ffca3a',
    },
    ringArcs: [
      [0.06, 0.14, 6, 0.0, 0.45],
      [0.32, 0.44, 6, 0.35, -0.25],
      [0.64, 0.74, 6, 0.4, 0.3],
      [0.88, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, 0.8], [0.42, -0.75], [0.70, 1.34], [0.89, -0.72]],
    boostPads: [[0.24, 0.0, 2], [0.68, 1.3, 3], [0.82, 0.2, 2], [0.93, 0.0, 2]],
    sceneryLayers: [
      { pairs: 12, startS: 0.02, endS: 0.96, leftKind: 'palm', rightKind: 'palm', lateralMin: 1.62, lateralMax: 2.38, scaleMin: 1.0, scaleMax: 1.65, colors: ['#22c55e', '#4ade80', '#16a34a'] },
      { pairs: 7, startS: 0.06, endS: 0.90, leftKind: 'rock', rightKind: 'banner', lateralMin: 1.68, lateralMax: 2.32, scaleMin: 1.0, scaleMax: 1.5, colors: ['#ff595e', '#ffca3a', '#0ea5e9'] },
      { pairs: 4, startS: 0.02, endS: 0.24, leftKind: 'grandstand', rightKind: 'lamp', lateralMin: 1.58, lateralMax: 2.0, scaleMin: 1.0, scaleMax: 1.35, colors: ['#ff595e', '#ffffff'] },
    ],
    ringQuota: 18,
    parTimeSec: 65,
    devGhostSeed: 2002,
  },

  's16-square-3': {
    id: 's16-square-3',
    name: 'Clover Park GP',
    cupId: 'cup-s16-square',
    trackIndexInCup: 2,
    era: 'super16',
    musicTrackId: 'super16',
    silhouette: 'cloverBend',
    rotDeg: -15,
    mirrorX: true,
    scale: 0.98,
    halfWidth: 13.5,
    defaultOffroad: GroundType.Grass,
    defaultOffroadMargin: 16,
    elevationPeak: 0,
    patches: [
      { from: 0.36, to: 0.46, surface: GroundType.BoostZone, boostTier: 2 },
      { from: 0.62, to: 0.78, offroadSurface: GroundType.Grass, offroadMargin: 19 },
    ],
    themeOverrides: {
      skyTop: '#2563eb',
      skyHorizon: '#93c5fd',
      skyBottom: '#16a34a',
      fogColor: '#93c5fd',
      roadColor: '#4b5563',
      roadAltColor: '#5c6675',
      roadLineColor: '#fde047',
      curbA: '#2563eb',
      curbB: '#fde047',
      offroadColor: '#16a34a',
      offroadAltColor: '#22c55e',
      wallColor: '#f8fafc',
      wallAccent: '#2563eb',
      accentGlow: '#fde047',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, 0.45],
      [0.34, 0.44, 6, 0.0, 0.0],
      [0.58, 0.68, 6, -0.4, 0.35],
      [0.88, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.22, 1.32], [0.49, -0.78], [0.71, -1.32], [0.90, 0.72]],
    boostPads: [[0.20, 1.28, 3], [0.54, 0.0, 2], [0.70, -1.28, 3], [0.93, 0.0, 2]],
    driftGates: [[0.21, 0.35], [0.52, -0.35], [0.76, 0.35]],
    sceneryLayers: [
      { pairs: 11, startS: 0.02, endS: 0.96, leftKind: 'tree', rightKind: 'pine', lateralMin: 1.62, lateralMax: 2.36, scaleMin: 1.0, scaleMax: 1.7, colors: ['#16a34a', '#22c55e', '#15803d'] },
      { pairs: 7, startS: 0.05, endS: 0.92, leftKind: 'mushroom', rightKind: 'banner', lateralMin: 1.66, lateralMax: 2.3, scaleMin: 0.95, scaleMax: 1.45, colors: ['#2563eb', '#fde047', '#ef4444'] },
      { pairs: 5, startS: 0.01, endS: 0.85, leftKind: 'grandstand', rightKind: 'lamp', lateralMin: 1.56, lateralMax: 1.98, scaleMin: 1.0, scaleMax: 1.4, colors: ['#2563eb', '#ffffff'] },
    ],
    ringQuota: 18,
    parTimeSec: 67,
    devGhostSeed: 2003,
  },

  's16-square-4': {
    id: 's16-square-4',
    name: 'Checkered Dunes Sprint',
    cupId: 'cup-s16-square',
    trackIndexInCup: 3,
    era: 'super16',
    musicTrackId: 'super16',
    silhouette: 'crescentDunes',
    rotDeg: 0,
    scale: 0.98,
    halfWidth: 13.5,
    defaultOffroad: GroundType.Sand,
    defaultOffroadMargin: 17,
    elevationPeak: 0,
    patches: [
      { from: 0.44, to: 0.56, surface: GroundType.BoostZone, boostTier: 2 },
    ],
    themeOverrides: {
      skyTop: '#0284c7',
      skyHorizon: '#fde68a',
      skyBottom: '#d97706',
      fogColor: '#fde68a',
      roadColor: '#9c6644',
      roadAltColor: '#b07d57',
      roadLineColor: '#fef3c7',
      curbA: '#dc2626',
      curbB: '#fef3c7',
      offroadColor: '#e9c46a',
      offroadAltColor: '#d4a348',
      wallColor: '#fef3c7',
      wallAccent: '#dc2626',
      sunColor: '#fef08a',
      accentGlow: '#f59e0b',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, 0.45],
      [0.26, 0.36, 6, 0.4, 0.35],
      [0.56, 0.66, 6, -0.35, 0.25],
      [0.87, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.23, 1.32], [0.49, 0.0], [0.68, -0.78], [0.89, 0.74]],
    boostPads: [[0.22, 1.28, 3], [0.46, 0.0, 2], [0.75, 0.25, 2], [0.92, 0.0, 3]],
    sceneryLayers: [
      { pairs: 11, startS: 0.02, endS: 0.96, leftKind: 'cactus', rightKind: 'rock', lateralMin: 1.62, lateralMax: 2.38, scaleMin: 1.0, scaleMax: 1.75, colors: ['#2ea848', '#c27d4a', '#b45309'] },
      { pairs: 7, startS: 0.06, endS: 0.90, leftKind: 'palm', rightKind: 'pillar', lateralMin: 1.72, lateralMax: 2.35, scaleMin: 1.0, scaleMax: 1.6, colors: ['#d97706', '#fef3c7', '#dc2626'] },
      { pairs: 5, startS: 0.02, endS: 0.84, leftKind: 'grandstand', rightKind: 'banner', lateralMin: 1.56, lateralMax: 1.98, scaleMin: 1.0, scaleMax: 1.4, colors: ['#dc2626', '#fef3c7'] },
    ],
    ringQuota: 18,
    parTimeSec: 66,
    devGhostSeed: 2004,
  },

  // ---------------- CUP 6: CIRCLE CUP (SUPER 16-BIT, FLAT MODE-7) ----------------
  's16-circle-1': {
    id: 's16-circle-1',
    name: 'Frostbite Lake Circuit',
    cupId: 'cup-s16-circle',
    trackIndexInCup: 0,
    era: 'super16',
    musicTrackId: 'super16_snow',
    silhouette: 'figureC',
    rotDeg: 0,
    scale: 0.96,
    halfWidth: 13.5,
    defaultOffroad: GroundType.Snow,
    defaultOffroadMargin: 15,
    elevationPeak: 0,
    patches: [
      { from: 0.24, to: 0.46, surface: GroundType.Ice, offroadSurface: GroundType.Water, offroadMargin: 7, wallLeft: true, wallRight: true },
      { from: 0.62, to: 0.78, offroadSurface: GroundType.Snow, offroadMargin: 18 },
    ],
    themeOverrides: {
      skyTop: '#1d4ed8',
      skyHorizon: '#dbeafe',
      skyBottom: '#e0f2fe',
      fogColor: '#dbeafe',
      roadColor: '#60a5fa',
      roadAltColor: '#7dd3fc',
      roadLineColor: '#ffffff',
      curbA: '#0284c7',
      curbB: '#ffffff',
      offroadColor: '#e2f1ff',
      offroadAltColor: '#c7e3ff',
      wallColor: '#ffffff',
      wallAccent: '#38bdf8',
      accentGlow: '#38bdf8',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, 0.4],
      [0.28, 0.40, 6, 0.3, -0.3],
      [0.60, 0.70, 6, -0.35, 0.35],
      [0.87, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, 0.76], [0.44, -0.74], [0.68, 1.32], [0.90, -0.72]],
    boostPads: [[0.18, 0.0, 2], [0.50, 0.0, 2], [0.66, 1.28, 3], [0.92, 0.0, 2]],
    sceneryLayers: [
      { pairs: 11, startS: 0.02, endS: 0.96, leftKind: 'pine', rightKind: 'crystal', lateralMin: 1.6, lateralMax: 2.34, scaleMin: 1.0, scaleMax: 1.75, colors: ['#1e6e3f', '#bae6fd', '#38bdf8'] },
      { pairs: 7, startS: 0.06, endS: 0.92, leftKind: 'rock', rightKind: 'lamp', lateralMin: 1.68, lateralMax: 2.3, scaleMin: 1.0, scaleMax: 1.5, colors: ['#93c5fd', '#ffffff', '#0284c7'] },
      { pairs: 5, startS: 0.04, endS: 0.86, leftKind: 'banner', rightKind: 'grandstand', lateralMin: 1.56, lateralMax: 1.98, scaleMin: 1.0, scaleMax: 1.4, colors: ['#0284c7', '#ffffff'] },
    ],
    ringQuota: 18,
    parTimeSec: 68,
    devGhostSeed: 2101,
  },

  's16-circle-2': {
    id: 's16-circle-2',
    name: 'Crystal Snow Driftway',
    cupId: 'cup-s16-circle',
    trackIndexInCup: 1,
    era: 'super16',
    musicTrackId: 'super16_snow',
    silhouette: 'sBoomerang',
    rotDeg: 40,
    scale: 0.98,
    halfWidth: 13.5,
    defaultOffroad: GroundType.Snow,
    defaultOffroadMargin: 16,
    elevationPeak: 0,
    patches: [
      { from: 0.20, to: 0.36, surface: GroundType.Ice },
      { from: 0.56, to: 0.72, surface: GroundType.Ice },
    ],
    themeOverrides: {
      skyTop: '#312e81',
      skyHorizon: '#c4b5fd',
      skyBottom: '#e0e7ff',
      fogColor: '#ddd6fe',
      roadColor: '#6366f1',
      roadAltColor: '#818cf8',
      roadLineColor: '#ffffff',
      curbA: '#a855f7',
      curbB: '#ffffff',
      offroadColor: '#eef2ff',
      offroadAltColor: '#dbeafe',
      wallColor: '#e0e7ff',
      wallAccent: '#818cf8',
      accentGlow: '#a5b4fc',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, 0.45],
      [0.24, 0.36, 6, 0.4, -0.4],
      [0.58, 0.68, 6, -0.35, 0.35],
      [0.87, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.22, 0.8], [0.46, -0.78], [0.68, 0.8], [0.90, -0.72]],
    boostPads: [[0.18, 0.0, 2], [0.42, -0.25, 2], [0.76, 0.25, 2], [0.92, 0.0, 3]],
    driftGates: [[0.22, 0.35], [0.46, -0.35], [0.68, 0.35]],
    sceneryLayers: [
      { pairs: 11, startS: 0.02, endS: 0.96, leftKind: 'crystal', rightKind: 'pine', lateralMin: 1.58, lateralMax: 2.34, scaleMin: 1.0, scaleMax: 1.8, colors: ['#c4b5fd', '#7dd3fc', '#3b82f6'] },
      { pairs: 7, startS: 0.06, endS: 0.90, leftKind: 'lamp', rightKind: 'pillar', lateralMin: 1.62, lateralMax: 2.22, scaleMin: 1.0, scaleMax: 1.55, colors: ['#a855f7', '#ffffff', '#6366f1'] },
      { pairs: 5, startS: 0.10, endS: 0.86, leftKind: 'arch', rightKind: 'banner', lateralMin: 1.52, lateralMax: 1.9, scaleMin: 1.0, scaleMax: 1.4, colors: ['#a855f7', '#ffffff'] },
    ],
    ringQuota: 18,
    parTimeSec: 69,
    devGhostSeed: 2102,
  },

  's16-circle-3': {
    id: 's16-circle-3',
    name: 'Tidepool Pier Circuit',
    cupId: 'cup-s16-circle',
    trackIndexInCup: 2,
    era: 'super16',
    musicTrackId: 'super16',
    silhouette: 'coastalBoomerang',
    rotDeg: -35,
    mirrorX: true,
    scale: 0.96,
    halfWidth: 13.0,
    defaultOffroad: GroundType.Water,
    defaultOffroadMargin: 8,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 0,
    patches: [
      { from: 0.16, to: 0.44, surface: GroundType.ShallowWater, offroadSurface: GroundType.Sand, offroadMargin: 16, wallLeft: false, wallRight: false },
      { from: 0.54, to: 0.80, offroadSurface: GroundType.Sand, offroadMargin: 16, wallLeft: false, wallRight: false },
    ],
    themeOverrides: {
      skyTop: '#0369a1',
      skyHorizon: '#7dd3fc',
      skyBottom: '#0284c7',
      fogColor: '#7dd3fc',
      roadColor: '#92623c',
      roadAltColor: '#a87449',
      roadLineColor: '#fef08a',
      curbA: '#f59e0b',
      curbB: '#ffffff',
      offroadColor: '#0284c7',
      offroadAltColor: '#0369a1',
      wallColor: '#78350f',
      wallAccent: '#fef08a',
      accentGlow: '#38bdf8',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.4],
      [0.26, 0.38, 6, -0.3, 0.35],
      [0.64, 0.74, 6, 0.35, -0.25],
      [0.88, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.28, -1.32], [0.50, 0.74], [0.71, 1.3], [0.90, -0.7]],
    boostPads: [[0.26, -1.28, 3], [0.52, 0.0, 2], [0.70, 1.26, 3], [0.92, 0.0, 2]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'palm', rightKind: 'pillar', lateralMin: 1.6, lateralMax: 2.34, scaleMin: 1.0, scaleMax: 1.65, colors: ['#22c55e', '#92623c', '#38bdf8'] },
      { pairs: 7, startS: 0.08, endS: 0.90, leftKind: 'ship', rightKind: 'lamp', lateralMin: 1.72, lateralMax: 2.38, scaleMin: 1.0, scaleMax: 1.7, colors: ['#f59e0b', '#ffffff', '#0284c7'] },
      { pairs: 5, startS: 0.04, endS: 0.85, leftKind: 'banner', rightKind: 'grandstand', lateralMin: 1.56, lateralMax: 1.98, scaleMin: 1.0, scaleMax: 1.4, colors: ['#f59e0b', '#ffffff'] },
    ],
    ringQuota: 18,
    parTimeSec: 68,
    devGhostSeed: 2103,
  },

  's16-circle-4': {
    id: 's16-circle-4',
    name: 'Glacier Mirror Ring',
    cupId: 'cup-s16-circle',
    trackIndexInCup: 3,
    era: 'super16',
    musicTrackId: 'super16_snow',
    silhouette: 'doubleApexStadium',
    rotDeg: -10,
    scale: 0.94,
    halfWidth: 13.5,
    defaultOffroad: GroundType.Snow,
    defaultOffroadMargin: 15,
    elevationPeak: 0,
    patches: [
      { from: 0.24, to: 0.44, surface: GroundType.Ice },
      { from: 0.66, to: 0.80, isColorSwitch: true },
    ],
    themeOverrides: {
      skyTop: '#0f172a',
      skyHorizon: '#38bdf8',
      skyBottom: '#1e3a8a',
      fogColor: '#67e8f9',
      roadColor: '#38bdf8',
      roadAltColor: '#7dd3fc',
      roadLineColor: '#fef08a',
      curbA: '#14b8a6',
      curbB: '#fef08a',
      offroadColor: '#e0f2fe',
      offroadAltColor: '#bae6fd',
      wallColor: '#f0f9ff',
      wallAccent: '#14b8a6',
      accentGlow: '#2dd4bf',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.4],
      [0.28, 0.40, 6, -0.35, 0.35],
      [0.66, 0.78, 6, -0.4, 0.4],
      [0.88, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, -0.78], [0.48, 0.76], [0.72, -0.76], [0.91, 0.72]],
    boostPads: [[0.18, 0.0, 2], [0.52, 0.25, 2], [0.84, 0.0, 2], [0.93, 0.0, 3]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'crystal', rightKind: 'pillar', lateralMin: 1.56, lateralMax: 2.3, scaleMin: 1.0, scaleMax: 1.8, colors: ['#2dd4bf', '#38bdf8', '#fef08a'] },
      { pairs: 7, startS: 0.06, endS: 0.92, leftKind: 'pine', rightKind: 'lamp', lateralMin: 1.66, lateralMax: 2.32, scaleMin: 1.0, scaleMax: 1.6, colors: ['#0d9488', '#7dd3fc', '#fef08a'] },
      { pairs: 5, startS: 0.10, endS: 0.86, leftKind: 'grandstand', rightKind: 'arch', lateralMin: 1.54, lateralMax: 1.96, scaleMin: 1.0, scaleMax: 1.4, colors: ['#14b8a6', '#fef08a'] },
    ],
    ringQuota: 18,
    parTimeSec: 69,
    devGhostSeed: 2104,
  },

  // ---------------- CUP 7: TRIANGLE CUP (SUPER 16-BIT, FLAT MODE-7) ----------------
  's16-triangle-1': {
    id: 's16-triangle-1',
    name: 'Ember Keep Causeway',
    cupId: 'cup-s16-triangle',
    trackIndexInCup: 0,
    era: 'super16',
    musicTrackId: 'super16_castle',
    silhouette: 'castleSwitchback',
    rotDeg: 0,
    scale: 0.98,
    halfWidth: 12.8,
    defaultOffroad: GroundType.Lava,
    defaultOffroadMargin: 6,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 0,
    patches: [
      { from: 0.30, to: 0.44, wallLeft: false, wallRight: true },
      { from: 0.66, to: 0.78, isBoostPad: true, boostTier: 2 },
    ],
    themeOverrides: {
      skyTop: '#1c0b19',
      skyHorizon: '#9a3412',
      skyBottom: '#431407',
      fogColor: '#7c2d12',
      roadColor: '#57534e',
      roadAltColor: '#68625c',
      roadLineColor: '#fde047',
      curbA: '#ea580c',
      curbB: '#fde047',
      offroadColor: '#dc2626',
      offroadAltColor: '#f97316',
      wallColor: '#44403c',
      wallAccent: '#f97316',
      sunColor: '#fb923c',
      accentGlow: '#f97316',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.35],
      [0.28, 0.38, 6, -0.35, 0.3],
      [0.64, 0.76, 6, 0.0, 0.0],
      [0.87, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, -0.75], [0.46, 0.75], [0.71, -0.72], [0.90, 0.7]],
    boostPads: [[0.22, 0.0, 2], [0.52, -0.2, 2], [0.74, 0.0, 3], [0.92, 0.0, 2]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'pillar', rightKind: 'arch', lateralMin: 1.52, lateralMax: 2.15, scaleMin: 1.0, scaleMax: 1.65, colors: ['#57534e', '#f97316', '#fde047'] },
      { pairs: 7, startS: 0.07, endS: 0.92, leftKind: 'volcano', rightKind: 'lamp', lateralMin: 1.82, lateralMax: 2.4, scaleMin: 1.0, scaleMax: 1.75, colors: ['#dc2626', '#f97316', '#44403c'] },
      { pairs: 5, startS: 0.12, endS: 0.86, leftKind: 'banner', rightKind: 'rock', lateralMin: 1.55, lateralMax: 2.1, scaleMin: 1.0, scaleMax: 1.5, colors: ['#ea580c', '#fde047'] },
    ],
    ringQuota: 18,
    parTimeSec: 68,
    devGhostSeed: 2201,
  },

  's16-triangle-2': {
    id: 's16-triangle-2',
    name: 'Mudbog Bayou Track',
    cupId: 'cup-s16-triangle',
    trackIndexInCup: 1,
    era: 'super16',
    musicTrackId: 'super16',
    silhouette: 'tridentCircuit',
    rotDeg: -20,
    mirrorX: true,
    scale: 0.95,
    halfWidth: 13.2,
    defaultOffroad: GroundType.Stuck,
    defaultOffroadMargin: 15,
    elevationPeak: 0,
    patches: [
      { from: 0.26, to: 0.42, surface: GroundType.ShallowWater },
      { from: 0.62, to: 0.76, offroadSurface: GroundType.Grass, offroadMargin: 18 },
    ],
    themeOverrides: {
      skyTop: '#134e4a',
      skyHorizon: '#5eead4',
      skyBottom: '#1e3a2f',
      fogColor: '#2dd4bf',
      roadColor: '#6b5b47',
      roadAltColor: '#7d6b54',
      roadLineColor: '#fef08a',
      curbA: '#84cc16',
      curbB: '#fef08a',
      offroadColor: '#4a3728',
      offroadAltColor: '#3a2b1f',
      wallColor: '#5c4632',
      wallAccent: '#84cc16',
      accentGlow: '#a3e635',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, 0.4],
      [0.28, 0.40, 6, 0.35, -0.35],
      [0.62, 0.72, 6, -0.3, 0.35],
      [0.87, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, 0.78], [0.48, -0.76], [0.69, 1.32], [0.90, -0.72]],
    boostPads: [[0.22, 0.0, 2], [0.54, 0.2, 2], [0.67, 1.28, 3], [0.92, 0.0, 2]],
    sceneryLayers: [
      { pairs: 11, startS: 0.02, endS: 0.96, leftKind: 'tree', rightKind: 'mushroom', lateralMin: 1.6, lateralMax: 2.34, scaleMin: 1.0, scaleMax: 1.75, colors: ['#65a30d', '#f59e0b', '#84cc16'] },
      { pairs: 7, startS: 0.06, endS: 0.92, leftKind: 'rock', rightKind: 'lamp', lateralMin: 1.66, lateralMax: 2.3, scaleMin: 1.0, scaleMax: 1.55, colors: ['#57534e', '#a3e635', '#fef08a'] },
      { pairs: 5, startS: 0.10, endS: 0.84, leftKind: 'banner', rightKind: 'pillar', lateralMin: 1.54, lateralMax: 1.98, scaleMin: 1.0, scaleMax: 1.4, colors: ['#84cc16', '#fef08a'] },
    ],
    ringQuota: 18,
    parTimeSec: 70,
    devGhostSeed: 2202,
  },

  's16-triangle-3': {
    id: 's16-triangle-3',
    name: 'Clockwork Foundry Flat',
    cupId: 'cup-s16-triangle',
    trackIndexInCup: 2,
    era: 'super16',
    musicTrackId: 'super16_castle',
    silhouette: 'hammerheadZ',
    rotDeg: 90,
    scale: 0.94,
    halfWidth: 13.0,
    defaultOffroad: GroundType.Stuck,
    defaultOffroadMargin: 8,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 0,
    patches: [
      { from: 0.20, to: 0.34, surface: GroundType.Conveyor, conveyorDir: 1 },
      { from: 0.44, to: 0.56, offroadSurface: GroundType.Lava, offroadMargin: 6 },
      { from: 0.62, to: 0.76, surface: GroundType.Conveyor, conveyorDir: -1, offroadSurface: GroundType.Lava, offroadMargin: 6 },
    ],
    themeOverrides: {
      skyTop: '#29150c',
      skyHorizon: '#b45309',
      skyBottom: '#451a03',
      fogColor: '#78350f',
      roadColor: '#475569',
      roadAltColor: '#64748b',
      roadLineColor: '#fbbf24',
      curbA: '#b45309',
      curbB: '#fbbf24',
      offroadColor: '#3f2e26',
      offroadAltColor: '#573a2c',
      wallColor: '#78350f',
      wallAccent: '#fbbf24',
      accentGlow: '#f59e0b',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, 0.35],
      [0.24, 0.34, 6, -0.35, -0.25],
      [0.64, 0.74, 6, 0.35, 0.25],
      [0.87, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.27, -0.74], [0.49, 0.76], [0.69, 0.74], [0.90, -0.7]],
    boostPads: [[0.18, 0.0, 2], [0.50, 0.0, 2], [0.78, -0.2, 2], [0.92, 0.2, 3]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'building', rightKind: 'pillar', lateralMin: 1.64, lateralMax: 2.3, scaleMin: 1.0, scaleMax: 1.8, colors: ['#b45309', '#475569', '#fbbf24'] },
      { pairs: 7, startS: 0.06, endS: 0.92, leftKind: 'lamp', rightKind: 'arch', lateralMin: 1.54, lateralMax: 2.05, scaleMin: 1.0, scaleMax: 1.45, colors: ['#fbbf24', '#f59e0b'] },
      { pairs: 5, startS: 0.14, endS: 0.86, leftKind: 'banner', rightKind: 'rock', lateralMin: 1.56, lateralMax: 2.15, scaleMin: 1.0, scaleMax: 1.5, colors: ['#b45309', '#fbbf24'] },
    ],
    ringQuota: 18,
    parTimeSec: 69,
    devGhostSeed: 2203,
  },

  's16-triangle-4': {
    id: 's16-triangle-4',
    name: 'Magma Bastion Circuit',
    cupId: 'cup-s16-triangle',
    trackIndexInCup: 3,
    era: 'super16',
    musicTrackId: 'super16_castle',
    silhouette: 'twinHairpinCanyon',
    rotDeg: 25,
    scale: 0.92,
    halfWidth: 12.8,
    defaultOffroad: GroundType.Lava,
    defaultOffroadMargin: 6,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 0,
    patches: [
      { from: 0.36, to: 0.48, surface: GroundType.BoostZone, boostTier: 2 },
      { from: 0.72, to: 0.82, surface: GroundType.BoostZone, boostTier: 3 },
    ],
    themeOverrides: {
      skyTop: '#240507',
      skyHorizon: '#b91c1c',
      skyBottom: '#450a0a',
      fogColor: '#7f1d1d',
      roadColor: '#3f3f46',
      roadAltColor: '#52525b',
      roadLineColor: '#fde047',
      curbA: '#dc2626',
      curbB: '#fde047',
      offroadColor: '#ea580c',
      offroadAltColor: '#facc15',
      wallColor: '#27272a',
      wallAccent: '#f97316',
      accentGlow: '#fb923c',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, 0.4],
      [0.36, 0.46, 6, 0.0, 0.0],
      [0.64, 0.74, 6, -0.35, 0.3],
      [0.88, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.22, 0.76], [0.48, -0.74], [0.70, 0.76], [0.90, -0.7]],
    boostPads: [[0.26, 0.2, 2], [0.42, 0.0, 2], [0.76, 0.0, 3], [0.92, 0.0, 2]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'volcano', rightKind: 'pillar', lateralMin: 1.72, lateralMax: 2.38, scaleMin: 1.0, scaleMax: 1.8, colors: ['#dc2626', '#f97316', '#3f3f46'] },
      { pairs: 7, startS: 0.06, endS: 0.92, leftKind: 'arch', rightKind: 'lamp', lateralMin: 1.52, lateralMax: 2.0, scaleMin: 1.0, scaleMax: 1.5, colors: ['#fde047', '#dc2626'] },
      { pairs: 5, startS: 0.14, endS: 0.86, leftKind: 'rock', rightKind: 'banner', lateralMin: 1.62, lateralMax: 2.2, scaleMin: 1.0, scaleMax: 1.6, colors: ['#52525b', '#f97316'] },
    ],
    ringQuota: 18,
    parTimeSec: 71,
    devGhostSeed: 2204,
  },

  // ---------------- CUP 8: DIAMOND CUP (SUPER 16-BIT, FLAT MODE-7) ----------------
  's16-diamond-1': {
    id: 's16-diamond-1',
    name: 'Chroma Boulevard 16',
    cupId: 'cup-s16-diamond',
    trackIndexInCup: 0,
    era: 'super16',
    musicTrackId: 'super16',
    silhouette: 'diamondSpeedway',
    rotDeg: 30,
    scale: 0.98,
    halfWidth: 13.5,
    defaultOffroad: GroundType.Grass,
    defaultOffroadMargin: 15,
    elevationPeak: 0,
    patches: [
      { from: 0.18, to: 0.30, isColorSwitch: true },
      { from: 0.44, to: 0.56, surface: GroundType.RechargeZone },
      { from: 0.68, to: 0.80, isColorSwitch: true },
    ],
    themeOverrides: {
      skyTop: '#1e1b4b',
      skyHorizon: '#818cf8',
      skyBottom: '#312e81',
      fogColor: '#a5b4fc',
      roadColor: '#3730a3',
      roadAltColor: '#4338ca',
      roadLineColor: '#fde047',
      curbA: '#ec4899',
      curbB: '#22d3ee',
      offroadColor: '#059669',
      offroadAltColor: '#10b981',
      wallColor: '#e0e7ff',
      wallAccent: '#ec4899',
      accentGlow: '#22d3ee',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.4],
      [0.24, 0.34, 6, -0.4, 0.4],
      [0.68, 0.78, 6, 0.4, -0.4],
      [0.87, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.19, -0.78], [0.48, 0.78], [0.74, -0.76], [0.90, 0.72]],
    boostPads: [[0.16, 0.0, 2], [0.46, 0.0, 2], [0.83, -0.2, 2], [0.93, 0.2, 3]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'crystal', rightKind: 'lamp', lateralMin: 1.56, lateralMax: 2.26, scaleMin: 1.0, scaleMax: 1.75, colors: ['#ec4899', '#22d3ee', '#fde047'] },
      { pairs: 7, startS: 0.06, endS: 0.92, leftKind: 'arch', rightKind: 'banner', lateralMin: 1.52, lateralMax: 2.02, scaleMin: 1.0, scaleMax: 1.45, colors: ['#ec4899', '#22d3ee', '#a855f7'] },
      { pairs: 5, startS: 0.02, endS: 0.86, leftKind: 'grandstand', rightKind: 'pillar', lateralMin: 1.56, lateralMax: 2.05, scaleMin: 1.0, scaleMax: 1.45, colors: ['#22d3ee', '#ec4899'] },
    ],
    ringQuota: 18,
    parTimeSec: 67,
    devGhostSeed: 2301,
  },

  's16-diamond-2': {
    id: 's16-diamond-2',
    name: 'Frost Castle Ramparts',
    cupId: 'cup-s16-diamond',
    trackIndexInCup: 1,
    era: 'super16',
    musicTrackId: 'super16_snow',
    silhouette: 'wideLChicane',
    rotDeg: 180,
    scale: 0.96,
    halfWidth: 13.0,
    defaultOffroad: GroundType.Snow,
    defaultOffroadMargin: 12,
    elevationPeak: 0,
    patches: [
      { from: 0.24, to: 0.44, surface: GroundType.Ice, wallLeft: true, wallRight: true },
      { from: 0.56, to: 0.74, offroadSurface: GroundType.Pitfall, offroadMargin: 4, wallLeft: true, wallRight: true },
    ],
    themeOverrides: {
      skyTop: '#0f172a',
      skyHorizon: '#475569',
      skyBottom: '#1e293b',
      fogColor: '#64748b',
      roadColor: '#64748b',
      roadAltColor: '#94a3b8',
      roadLineColor: '#7dd3fc',
      curbA: '#38bdf8',
      curbB: '#fbbf24',
      offroadColor: '#cbd5e1',
      offroadAltColor: '#e2e8f0',
      wallColor: '#334155',
      wallAccent: '#38bdf8',
      accentGlow: '#7dd3fc',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.35],
      [0.28, 0.40, 6, -0.35, 0.35],
      [0.60, 0.72, 6, 0.3, -0.3],
      [0.87, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, -0.76], [0.46, 0.76], [0.68, -0.74], [0.90, 0.72]],
    boostPads: [[0.18, 0.0, 2], [0.50, 0.2, 2], [0.78, 0.0, 3], [0.92, 0.0, 2]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'pillar', rightKind: 'crystal', lateralMin: 1.54, lateralMax: 2.22, scaleMin: 1.0, scaleMax: 1.75, colors: ['#7dd3fc', '#94a3b8', '#fbbf24'] },
      { pairs: 7, startS: 0.06, endS: 0.90, leftKind: 'arch', rightKind: 'pine', lateralMin: 1.56, lateralMax: 2.26, scaleMin: 1.0, scaleMax: 1.65, colors: ['#38bdf8', '#1e3a8a', '#e2e8f0'] },
      { pairs: 5, startS: 0.12, endS: 0.86, leftKind: 'banner', rightKind: 'lamp', lateralMin: 1.52, lateralMax: 1.98, scaleMin: 1.0, scaleMax: 1.4, colors: ['#38bdf8', '#fbbf24'] },
    ],
    ringQuota: 18,
    parTimeSec: 69,
    devGhostSeed: 2302,
  },

  's16-diamond-3': {
    id: 's16-diamond-3',
    name: 'Obsidian Pit Circuit',
    cupId: 'cup-s16-diamond',
    trackIndexInCup: 2,
    era: 'super16',
    musicTrackId: 'super16_castle',
    silhouette: 'synthLoop',
    rotDeg: -45,
    mirrorX: true,
    scale: 0.95,
    halfWidth: 12.6,
    defaultOffroad: GroundType.Pitfall,
    defaultOffroadMargin: 4,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 0,
    patches: [
      { from: 0.24, to: 0.40, surface: GroundType.Conveyor, conveyorDir: -1, offroadSurface: GroundType.Lava, offroadMargin: 5 },
      { from: 0.60, to: 0.76, offroadSurface: GroundType.Lava, offroadMargin: 5 },
    ],
    themeOverrides: {
      skyTop: '#170614',
      skyHorizon: '#7f1d1d',
      skyBottom: '#1c070b',
      fogColor: '#450a0a',
      roadColor: '#27272a',
      roadAltColor: '#3f3f46',
      roadLineColor: '#fbbf24',
      curbA: '#f59e0b',
      curbB: '#ef4444',
      offroadColor: '#991b1b',
      offroadAltColor: '#dc2626',
      wallColor: '#18181b',
      wallAccent: '#f59e0b',
      accentGlow: '#f59e0b',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.35],
      [0.26, 0.38, 6, 0.35, 0.25],
      [0.62, 0.74, 6, -0.35, 0.35],
      [0.87, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, -0.74], [0.46, 0.76], [0.70, -0.74], [0.90, 0.7]],
    boostPads: [[0.19, 0.0, 2], [0.50, -0.2, 2], [0.78, 0.0, 3], [0.92, 0.0, 2]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'pillar', rightKind: 'volcano', lateralMin: 1.65, lateralMax: 2.38, scaleMin: 1.0, scaleMax: 1.8, colors: ['#f59e0b', '#ef4444', '#27272a'] },
      { pairs: 7, startS: 0.06, endS: 0.92, leftKind: 'arch', rightKind: 'lamp', lateralMin: 1.5, lateralMax: 2.0, scaleMin: 1.0, scaleMax: 1.45, colors: ['#f59e0b', '#ef4444'] },
      { pairs: 5, startS: 0.14, endS: 0.86, leftKind: 'rock', rightKind: 'crystal', lateralMin: 1.6, lateralMax: 2.25, scaleMin: 1.0, scaleMax: 1.65, colors: ['#fbbf24', '#ef4444'] },
    ],
    ringQuota: 18,
    parTimeSec: 70,
    devGhostSeed: 2303,
  },

  's16-diamond-4': {
    id: 's16-diamond-4',
    name: 'Prism Star Road 16',
    cupId: 'cup-s16-diamond',
    trackIndexInCup: 3,
    era: 'super16',
    musicTrackId: 'super16_castle',
    silhouette: 'skywayViaduct',
    rotDeg: 60,
    scale: 0.96,
    halfWidth: 12.6,
    defaultOffroad: GroundType.Pitfall,
    defaultOffroadMargin: 4,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 0,
    patches: [
      { from: 0.20, to: 0.34, isColorSwitch: true, offroadSurface: GroundType.Nothing, offroadMargin: 4 },
      { from: 0.54, to: 0.68, surface: GroundType.BoostZone, boostTier: 2 },
      { from: 0.78, to: 0.88, isColorSwitch: true },
    ],
    themeOverrides: {
      skyTop: '#06031c',
      skyHorizon: '#4c1d95',
      skyBottom: '#0f0729',
      fogColor: '#2e1065',
      roadColor: '#4f46e5',
      roadAltColor: '#7c3aed',
      roadLineColor: '#fde047',
      curbA: '#fde047',
      curbB: '#22d3ee',
      offroadColor: '#0c0524',
      offroadAltColor: '#1e104d',
      wallColor: '#5b21b6',
      wallAccent: '#fde047',
      accentGlow: '#fde047',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.35],
      [0.24, 0.34, 6, -0.4, 0.4],
      [0.56, 0.66, 6, 0.0, 0.0],
      [0.88, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.18, -0.74], [0.44, 0.76], [0.70, -0.72], [0.91, 0.68]],
    boostPads: [[0.16, 0.0, 2], [0.48, 0.25, 2], [0.60, 0.0, 3], [0.92, -0.2, 2], [0.95, 0.2, 3]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'crystal', rightKind: 'ringGate', lateralMin: 1.54, lateralMax: 2.24, scaleMin: 1.0, scaleMax: 1.8, colors: ['#fde047', '#22d3ee', '#f472b6'] },
      { pairs: 7, startS: 0.07, endS: 0.92, leftKind: 'ship', rightKind: 'arch', lateralMin: 1.66, lateralMax: 2.34, scaleMin: 1.0, scaleMax: 1.75, colors: ['#fde047', '#a855f7', '#22d3ee'] },
      { pairs: 5, startS: 0.12, endS: 0.86, leftKind: 'pillar', rightKind: 'lamp', lateralMin: 1.54, lateralMax: 2.0, scaleMin: 1.0, scaleMax: 1.5, colors: ['#fde047', '#22d3ee'] },
    ],
    ringQuota: 20,
    parTimeSec: 70,
    devGhostSeed: 2304,
  },

  // ---------------- CUP 9: KNIGHT CUP (ADVANCE ERA) ----------------
  'adv-knight-2': {
    id: 'adv-knight-2',
    name: 'Sunstone Mirage Oasis',
    cupId: 'cup-adv-knight',
    trackIndexInCup: 1,
    era: 'advance',
    musicTrackId: 'advance',
    silhouette: 'crescentDunes',
    rotDeg: -30,
    mirrorX: true,
    scale: 0.98,
    halfWidth: 13.5,
    defaultOffroad: GroundType.Sand,
    defaultOffroadMargin: 15,
    elevationPeak: 14,
    elevationProfile: 'twin',
    patches: [
      { from: 0.28, to: 0.42, surface: GroundType.ShallowWater, offroadSurface: GroundType.Sand, offroadMargin: 18 },
      { from: 0.62, to: 0.68, isJumpRamp: true, rampImpulse: 12.6 },
    ],
    themeOverrides: {
      skyTop: '#3b0d36',
      skyHorizon: '#ff7b54',
      skyBottom: '#7c2d12',
      fogColor: '#d97757',
      roadColor: '#b07d56',
      roadAltColor: '#c48f65',
      roadLineColor: '#fff1c9',
      curbA: '#06b6d4',
      curbB: '#fde047',
      offroadColor: '#e2a856',
      offroadAltColor: '#cc8f3c',
      wallColor: '#7c4a2d',
      wallAccent: '#06b6d4',
      sunColor: '#ffd166',
      accentGlow: '#06b6d4',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.45],
      [0.30, 0.42, 6, -0.35, 0.3],
      [0.64, 0.74, 6, 0.0, 0.3],
      [0.87, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.22, -0.8], [0.36, -1.32], [0.65, 0.0], [0.89, 0.75]],
    boostPads: [[0.24, 0.0, 2], [0.35, -1.28, 3], [0.60, 0.0, 3], [0.92, 0.0, 2]],
    ramps: [[0.64, 0.0]],
    sceneryLayers: [
      { pairs: 11, startS: 0.02, endS: 0.96, leftKind: 'palm', rightKind: 'cactus', lateralMin: 1.6, lateralMax: 2.36, scaleMin: 1.0, scaleMax: 1.7, colors: ['#22c55e', '#d97706', '#06b6d4'] },
      { pairs: 7, startS: 0.06, endS: 0.90, leftKind: 'pillar', rightKind: 'rock', lateralMin: 1.68, lateralMax: 2.32, scaleMin: 1.0, scaleMax: 1.75, colors: ['#c48f65', '#7c4a2d', '#fde047'] },
      { pairs: 5, startS: 0.12, endS: 0.85, leftKind: 'arch', rightKind: 'banner', lateralMin: 1.52, lateralMax: 1.98, scaleMin: 1.0, scaleMax: 1.45, colors: ['#06b6d4', '#fde047'] },
    ],
    ringQuota: 18,
    parTimeSec: 69,
    devGhostSeed: 3002,
  },

  'adv-knight-3': {
    id: 'adv-knight-3',
    name: 'Toadstool Marsh Causeway',
    cupId: 'cup-adv-knight',
    trackIndexInCup: 2,
    era: 'advance',
    musicTrackId: 'advance',
    silhouette: 'sBoomerang',
    rotDeg: -45,
    scale: 0.96,
    halfWidth: 13.0,
    defaultOffroad: GroundType.Stuck,
    defaultOffroadMargin: 13,
    elevationPeak: 13,
    elevationProfile: 'crest',
    patches: [
      { from: 0.24, to: 0.38, surface: GroundType.ShallowWater },
      { from: 0.56, to: 0.68, offroadSurface: GroundType.Grass, offroadMargin: 18 },
      { from: 0.76, to: 0.84, surface: GroundType.BoostZone, boostTier: 2 },
    ],
    themeOverrides: {
      skyTop: '#1e1038',
      skyHorizon: '#4d7c4f',
      skyBottom: '#1c2b21',
      fogColor: '#365441',
      roadColor: '#7c5c43',
      roadAltColor: '#8f6b4e',
      roadLineColor: '#ffe066',
      curbA: '#e63946',
      curbB: '#f1faee',
      offroadColor: '#3d3428',
      offroadAltColor: '#2d4a2d',
      wallColor: '#5c4033',
      wallAccent: '#e63946',
      sunColor: '#ffd6a5',
      accentGlow: '#ff595e',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, 0.45],
      [0.26, 0.38, 6, 0.35, -0.35],
      [0.60, 0.70, 6, -0.3, 0.35],
      [0.87, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, 0.78], [0.46, -0.76], [0.63, 1.32], [0.89, -0.72]],
    boostPads: [[0.18, 0.0, 2], [0.61, 1.28, 3], [0.78, 0.0, 2], [0.92, 0.0, 2]],
    sceneryLayers: [
      { pairs: 11, startS: 0.02, endS: 0.96, leftKind: 'mushroom', rightKind: 'tree', lateralMin: 1.56, lateralMax: 2.34, scaleMin: 1.0, scaleMax: 1.85, colors: ['#e63946', '#a855f7', '#2d9d4e'] },
      { pairs: 7, startS: 0.06, endS: 0.92, leftKind: 'lamp', rightKind: 'rock', lateralMin: 1.62, lateralMax: 2.28, scaleMin: 1.0, scaleMax: 1.55, colors: ['#ffe066', '#5c4033', '#2d9d4e'] },
      { pairs: 5, startS: 0.12, endS: 0.86, leftKind: 'arch', rightKind: 'banner', lateralMin: 1.52, lateralMax: 1.98, scaleMin: 1.0, scaleMax: 1.4, colors: ['#e63946', '#ffe066'] },
    ],
    ringQuota: 18,
    parTimeSec: 69,
    devGhostSeed: 3003,
  },

  'adv-knight-4': {
    id: 'adv-knight-4',
    name: 'Crown Spire Fortress',
    cupId: 'cup-adv-knight',
    trackIndexInCup: 3,
    era: 'advance',
    musicTrackId: 'advance',
    silhouette: 'spiralClimb',
    rotDeg: -40,
    mirrorX: true,
    scale: 0.95,
    halfWidth: 12.6,
    defaultOffroad: GroundType.Lava,
    defaultOffroadMargin: 6,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 20,
    elevationProfile: 'plateau',
    patches: [
      { from: 0.22, to: 0.36, surface: GroundType.Conveyor, conveyorDir: 1 },
      { from: 0.48, to: 0.60, isColorSwitch: true },
      { from: 0.68, to: 0.74, isCannon: true, cannonTargetS: 0.90, offroadSurface: GroundType.Pitfall, offroadMargin: 4 },
    ],
    themeOverrides: {
      skyTop: '#1f081a',
      skyHorizon: '#9e1c36',
      skyBottom: '#2d0a12',
      fogColor: '#591422',
      roadColor: '#6b635e',
      roadAltColor: '#7d746e',
      roadLineColor: '#ffd700',
      curbA: '#b91c1c',
      curbB: '#ffd700',
      offroadColor: '#dc2626',
      offroadAltColor: '#f97316',
      wallColor: '#3f363c',
      wallAccent: '#ffd700',
      sunColor: '#ffbe0b',
      accentGlow: '#ffd700',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, 0.35],
      [0.24, 0.36, 6, -0.35, -0.25],
      [0.50, 0.60, 6, -0.4, 0.4],
      [0.86, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.19, 0.74], [0.43, -0.76], [0.63, 0.72], [0.90, -0.68]],
    boostPads: [[0.40, 0.0, 2], [0.64, 0.0, 3], [0.87, -0.25, 2], [0.91, 0.25, 2], [0.95, 0.0, 3]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'arch', rightKind: 'pillar', lateralMin: 1.5, lateralMax: 2.15, scaleMin: 1.0, scaleMax: 1.7, colors: ['#b91c1c', '#ffd700', '#6b635e'] },
      { pairs: 7, startS: 0.07, endS: 0.92, leftKind: 'banner', rightKind: 'lamp', lateralMin: 1.54, lateralMax: 2.1, scaleMin: 1.0, scaleMax: 1.5, colors: ['#ffd700', '#b91c1c', '#ff8811'] },
      { pairs: 6, startS: 0.12, endS: 0.88, leftKind: 'volcano', rightKind: 'building', lateralMin: 1.85, lateralMax: 2.42, scaleMin: 1.1, scaleMax: 1.9, colors: ['#dc2626', '#3f363c', '#ffd700'] },
    ],
    ringQuota: 20,
    parTimeSec: 72,
    devGhostSeed: 3004,
  },

  // ---------------- CUP 10: EMERALD CUP (ULTRA 64) ----------------
  'u64-emerald-2': {
    id: 'u64-emerald-2',
    name: 'Coral Harbor Boardwalk',
    cupId: 'cup-u64-emerald',
    trackIndexInCup: 1,
    era: 'ultra64',
    musicTrackId: 'ultra64_coast',
    silhouette: 'harborOvalChicane',
    rotDeg: -25,
    scale: 1.02,
    halfWidth: 14.0,
    defaultOffroad: GroundType.Sand,
    defaultOffroadMargin: 15,
    elevationPeak: 13,
    elevationProfile: 'crest',
    patches: [
      { from: 0.24, to: 0.40, surface: GroundType.ShallowWater, offroadSurface: GroundType.Water, offroadMargin: 8, wallLeft: false, wallRight: true },
      { from: 0.56, to: 0.62, isJumpRamp: true, rampImpulse: 13.0, offroadSurface: GroundType.Water, offroadMargin: 7, wallLeft: true, wallRight: true },
      { from: 0.68, to: 0.82, offroadSurface: GroundType.Sand, offroadMargin: 18 },
    ],
    themeOverrides: {
      skyTop: '#0284c7',
      skyHorizon: '#a5f3fc',
      skyBottom: '#0369a1',
      fogColor: '#bae6fd',
      roadColor: '#d6ccc2',
      roadAltColor: '#e3d5ca',
      roadLineColor: '#ffffff',
      curbA: '#fb7185',
      curbB: '#ffffff',
      offroadColor: '#f4d58d',
      offroadAltColor: '#e9c46a',
      wallColor: '#f8fafc',
      wallAccent: '#fb7185',
      accentGlow: '#38bdf8',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, 0.45],
      [0.28, 0.38, 6, 0.35, -0.3],
      [0.64, 0.74, 6, 0.0, 0.35],
      [0.88, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, 0.78], [0.46, -0.76], [0.60, 0.0], [0.74, 1.32]],
    boostPads: [[0.20, 0.0, 2], [0.54, 0.0, 3], [0.72, 1.28, 3], [0.92, 0.0, 2]],
    ramps: [[0.59, 0.0]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'palm', rightKind: 'lamp', lateralMin: 1.6, lateralMax: 2.34, scaleMin: 1.0, scaleMax: 1.75, colors: ['#22c55e', '#fb7185', '#38bdf8'] },
      { pairs: 7, startS: 0.08, endS: 0.92, leftKind: 'ship', rightKind: 'building', lateralMin: 1.75, lateralMax: 2.4, scaleMin: 1.0, scaleMax: 1.8, colors: ['#fb7185', '#f8fafc', '#0284c7'] },
      { pairs: 5, startS: 0.02, endS: 0.84, leftKind: 'grandstand', rightKind: 'arch', lateralMin: 1.54, lateralMax: 1.98, scaleMin: 1.0, scaleMax: 1.45, colors: ['#fb7185', '#ffffff'] },
    ],
    ringQuota: 18,
    parTimeSec: 70,
    devGhostSeed: 4002,
  },

  'u64-emerald-3': {
    id: 'u64-emerald-3',
    name: 'Redwood Canyon Run',
    cupId: 'cup-u64-emerald',
    trackIndexInCup: 2,
    era: 'ultra64',
    musicTrackId: 'ultra64',
    silhouette: 'alpineHorseshoe',
    rotDeg: 15,
    scale: 1.0,
    halfWidth: 13.5,
    defaultOffroad: GroundType.Grass,
    defaultOffroadMargin: 15,
    elevationPeak: 21,
    elevationProfile: 'ridge',
    patches: [
      { from: 0.28, to: 0.42, offroadSurface: GroundType.Stuck, offroadMargin: 12 },
      { from: 0.56, to: 0.62, isJumpRamp: true, rampImpulse: 13.2, wallLeft: true, wallRight: true },
      { from: 0.72, to: 0.82, surface: GroundType.BoostZone, boostTier: 2, offroadSurface: GroundType.Grass, offroadMargin: 18 },
    ],
    themeOverrides: {
      skyTop: '#1d4ed8',
      skyHorizon: '#93c5fd',
      skyBottom: '#14532d',
      fogColor: '#bae6fd',
      roadColor: '#4b5563',
      roadAltColor: '#5b6575',
      roadLineColor: '#fef08a',
      curbA: '#15803d',
      curbB: '#fef08a',
      offroadColor: '#166534',
      offroadAltColor: '#15803d',
      wallColor: '#78350f',
      wallAccent: '#fef08a',
      accentGlow: '#4ade80',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, 0.45],
      [0.26, 0.36, 6, 0.4, 0.25],
      [0.62, 0.74, 6, 0.0, -0.3],
      [0.88, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, 0.78], [0.46, -0.76], [0.60, 0.0], [0.76, 1.32]],
    boostPads: [[0.22, 0.0, 2], [0.54, 0.0, 3], [0.74, 1.28, 3], [0.92, 0.0, 2]],
    ramps: [[0.59, 0.0]],
    sceneryLayers: [
      { pairs: 12, startS: 0.02, endS: 0.96, leftKind: 'pine', rightKind: 'tree', lateralMin: 1.56, lateralMax: 2.36, scaleMin: 1.1, scaleMax: 2.0, colors: ['#14532d', '#166534', '#15803d'] },
      { pairs: 7, startS: 0.06, endS: 0.92, leftKind: 'rock', rightKind: 'mushroom', lateralMin: 1.66, lateralMax: 2.34, scaleMin: 1.0, scaleMax: 1.7, colors: ['#78716c', '#dc2626', '#f59e0b'] },
      { pairs: 5, startS: 0.04, endS: 0.86, leftKind: 'arch', rightKind: 'banner', lateralMin: 1.52, lateralMax: 1.98, scaleMin: 1.0, scaleMax: 1.45, colors: ['#15803d', '#fef08a'] },
    ],
    ringQuota: 18,
    parTimeSec: 72,
    devGhostSeed: 4003,
  },

  'u64-emerald-4': {
    id: 'u64-emerald-4',
    name: 'Breeze Island Resort',
    cupId: 'cup-u64-emerald',
    trackIndexInCup: 3,
    era: 'ultra64',
    musicTrackId: 'ultra64_coast',
    silhouette: 'tridentCircuit',
    rotDeg: 45,
    scale: 0.98,
    halfWidth: 13.8,
    defaultOffroad: GroundType.Sand,
    defaultOffroadMargin: 15,
    elevationPeak: 16,
    elevationProfile: 'twin',
    patches: [
      { from: 0.22, to: 0.36, surface: GroundType.ShallowWater },
      { from: 0.48, to: 0.54, isJumpRamp: true, rampImpulse: 12.8 },
      { from: 0.72, to: 0.78, isCannon: true, cannonTargetS: 0.88, offroadSurface: GroundType.Water, offroadMargin: 8, wallLeft: true, wallRight: true },
    ],
    themeOverrides: {
      skyTop: '#0369a1',
      skyHorizon: '#67e8f9',
      skyBottom: '#0e7490',
      fogColor: '#a5f3fc',
      roadColor: '#e2d4b7',
      roadAltColor: '#efe4cc',
      roadLineColor: '#ffffff',
      curbA: '#06b6d4',
      curbB: '#facc15',
      offroadColor: '#f6d58e',
      offroadAltColor: '#eab657',
      wallColor: '#f8fafc',
      wallAccent: '#06b6d4',
      accentGlow: '#facc15',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.45],
      [0.24, 0.36, 6, -0.35, 0.35],
      [0.54, 0.66, 6, 0.0, 0.3],
      [0.89, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.19, -0.78], [0.40, 0.78], [0.53, 0.0], [0.91, -0.68]],
    boostPads: [[0.20, 0.0, 2], [0.46, 0.0, 3], [0.69, 0.0, 3], [0.93, 0.0, 2]],
    ramps: [[0.51, 0.0]],
    sceneryLayers: [
      { pairs: 12, startS: 0.02, endS: 0.96, leftKind: 'palm', rightKind: 'tree', lateralMin: 1.6, lateralMax: 2.38, scaleMin: 1.0, scaleMax: 1.75, colors: ['#16a34a', '#22c55e', '#4ade80'] },
      { pairs: 7, startS: 0.08, endS: 0.92, leftKind: 'ship', rightKind: 'grandstand', lateralMin: 1.64, lateralMax: 2.36, scaleMin: 1.0, scaleMax: 1.7, colors: ['#06b6d4', '#facc15', '#ffffff'] },
      { pairs: 5, startS: 0.14, endS: 0.86, leftKind: 'arch', rightKind: 'lamp', lateralMin: 1.54, lateralMax: 1.98, scaleMin: 1.0, scaleMax: 1.45, colors: ['#06b6d4', '#facc15'] },
    ],
    ringQuota: 20,
    parTimeSec: 73,
    devGhostSeed: 4004,
  },

  // ---------------- CUP 11: RUBY CUP (ULTRA 64) ----------------
  'u64-ruby-1': {
    id: 'u64-ruby-1',
    name: 'Cinder Caldera Ridge',
    cupId: 'cup-u64-ruby',
    trackIndexInCup: 0,
    era: 'ultra64',
    musicTrackId: 'ultra64',
    silhouette: 'twinHairpinCanyon',
    rotDeg: -45,
    mirrorX: true,
    scale: 0.94,
    halfWidth: 13.0,
    defaultOffroad: GroundType.Lava,
    defaultOffroadMargin: 6,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 24,
    elevationProfile: 'ridge',
    patches: [
      { from: 0.32, to: 0.44, surface: GroundType.BoostZone, boostTier: 2 },
      { from: 0.56, to: 0.62, isJumpRamp: true, rampImpulse: 13.5 },
    ],
    themeOverrides: {
      skyTop: '#240814',
      skyHorizon: '#ea580c',
      skyBottom: '#431407',
      fogColor: '#9a3412',
      roadColor: '#3f383b',
      roadAltColor: '#52494d',
      roadLineColor: '#fde047',
      curbA: '#ef4444',
      curbB: '#fbbf24',
      offroadColor: '#dc2626',
      offroadAltColor: '#f97316',
      wallColor: '#292524',
      wallAccent: '#fb923c',
      sunColor: '#fdba74',
      accentGlow: '#f97316',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.4],
      [0.32, 0.42, 6, 0.0, 0.0],
      [0.64, 0.74, 6, 0.35, -0.35],
      [0.88, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.22, -0.76], [0.48, 0.76], [0.60, 0.0], [0.84, -0.74]],
    boostPads: [[0.24, 0.0, 2], [0.54, 0.0, 3], [0.76, 0.25, 2], [0.92, 0.0, 3]],
    ramps: [[0.59, 0.0]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'volcano', rightKind: 'rock', lateralMin: 1.75, lateralMax: 2.42, scaleMin: 1.1, scaleMax: 2.0, colors: ['#dc2626', '#44403c', '#f97316'] },
      { pairs: 7, startS: 0.06, endS: 0.92, leftKind: 'pillar', rightKind: 'lamp', lateralMin: 1.56, lateralMax: 2.15, scaleMin: 1.0, scaleMax: 1.65, colors: ['#fb923c', '#292524', '#fde047'] },
      { pairs: 5, startS: 0.14, endS: 0.86, leftKind: 'arch', rightKind: 'crystal', lateralMin: 1.52, lateralMax: 2.1, scaleMin: 1.0, scaleMax: 1.6, colors: ['#ef4444', '#fbbf24'] },
    ],
    ringQuota: 18,
    parTimeSec: 74,
    devGhostSeed: 4101,
  },

  'u64-ruby-2': {
    id: 'u64-ruby-2',
    name: 'Canyon Mesa Express',
    cupId: 'cup-u64-ruby',
    trackIndexInCup: 1,
    era: 'ultra64',
    musicTrackId: 'ultra64',
    silhouette: 'wideLChicane',
    rotDeg: 65,
    scale: 1.0,
    halfWidth: 13.6,
    defaultOffroad: GroundType.Sand,
    defaultOffroadMargin: 16,
    elevationPeak: 18,
    elevationProfile: 'plateau',
    patches: [
      { from: 0.24, to: 0.36, surface: GroundType.RechargeZone },
      { from: 0.44, to: 0.50, isJumpRamp: true, rampImpulse: 12.6 },
      { from: 0.62, to: 0.76, offroadSurface: GroundType.Sand, offroadMargin: 19 },
      { from: 0.78, to: 0.84, isJumpRamp: true, rampImpulse: 12.6 },
    ],
    themeOverrides: {
      skyTop: '#0369a1',
      skyHorizon: '#fed7aa',
      skyBottom: '#c2410c',
      fogColor: '#fdba74',
      roadColor: '#9a583a',
      roadAltColor: '#b06948',
      roadLineColor: '#fef3c7',
      curbA: '#dc2626',
      curbB: '#fbbf24',
      offroadColor: '#d97742',
      offroadAltColor: '#c25e2e',
      wallColor: '#7c2d12',
      wallAccent: '#fbbf24',
      accentGlow: '#f59e0b',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.45],
      [0.26, 0.36, 6, 0.0, 0.35],
      [0.54, 0.66, 6, 0.35, -0.3],
      [0.88, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, -0.78], [0.48, 0.0], [0.68, -1.32], [0.89, 0.74]],
    boostPads: [[0.22, 0.0, 2], [0.42, 0.0, 3], [0.66, -1.28, 3], [0.76, 0.0, 2], [0.92, 0.0, 2]],
    ramps: [[0.47, 0.0], [0.81, 0.0]],
    sceneryLayers: [
      { pairs: 11, startS: 0.02, endS: 0.96, leftKind: 'cactus', rightKind: 'rock', lateralMin: 1.62, lateralMax: 2.38, scaleMin: 1.1, scaleMax: 1.95, colors: ['#2ea848', '#b45309', '#9a3412'] },
      { pairs: 7, startS: 0.06, endS: 0.92, leftKind: 'pillar', rightKind: 'arch', lateralMin: 1.56, lateralMax: 2.2, scaleMin: 1.0, scaleMax: 1.7, colors: ['#c25e2e', '#fbbf24', '#7c2d12'] },
      { pairs: 5, startS: 0.04, endS: 0.86, leftKind: 'banner', rightKind: 'lamp', lateralMin: 1.54, lateralMax: 2.0, scaleMin: 1.0, scaleMax: 1.45, colors: ['#dc2626', '#fbbf24'] },
    ],
    ringQuota: 18,
    parTimeSec: 71,
    devGhostSeed: 4102,
  },

  'u64-ruby-3': {
    id: 'u64-ruby-3',
    name: 'Alpine Avalanche Pass',
    cupId: 'cup-u64-ruby',
    trackIndexInCup: 2,
    era: 'ultra64',
    musicTrackId: 'ultra64',
    silhouette: 'glacialRibbon',
    rotDeg: 135,
    mirrorX: true,
    scale: 0.96,
    halfWidth: 13.2,
    defaultOffroad: GroundType.Snow,
    defaultOffroadMargin: 13,
    elevationPeak: 24,
    elevationProfile: 'crest',
    patches: [
      { from: 0.26, to: 0.44, surface: GroundType.Ice, offroadSurface: GroundType.Pitfall, offroadMargin: 4, wallLeft: true, wallRight: true },
      { from: 0.56, to: 0.62, isJumpRamp: true, rampImpulse: 13.2, wallLeft: true, wallRight: true },
      { from: 0.68, to: 0.80, surface: GroundType.Ice },
    ],
    themeOverrides: {
      skyTop: '#1e3a8a',
      skyHorizon: '#e0f2fe',
      skyBottom: '#cbd5e1',
      fogColor: '#dbeafe',
      roadColor: '#64748b',
      roadAltColor: '#7c8ea6',
      roadLineColor: '#ffffff',
      curbA: '#ef4444',
      curbB: '#ffffff',
      offroadColor: '#f1f5f9',
      offroadAltColor: '#e2e8f0',
      wallColor: '#cbd5e1',
      wallAccent: '#ef4444',
      accentGlow: '#38bdf8',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.4],
      [0.28, 0.40, 6, -0.35, 0.35],
      [0.64, 0.76, 6, 0.3, -0.3],
      [0.88, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, -0.76], [0.46, 0.76], [0.60, 0.0], [0.89, 0.72]],
    boostPads: [[0.22, 0.0, 2], [0.54, 0.0, 3], [0.82, -0.25, 2], [0.92, 0.0, 2]],
    ramps: [[0.59, 0.0]],
    sceneryLayers: [
      { pairs: 11, startS: 0.02, endS: 0.96, leftKind: 'pine', rightKind: 'rock', lateralMin: 1.58, lateralMax: 2.34, scaleMin: 1.0, scaleMax: 1.9, colors: ['#166534', '#cbd5e1', '#94a3b8'] },
      { pairs: 7, startS: 0.06, endS: 0.92, leftKind: 'crystal', rightKind: 'lamp', lateralMin: 1.62, lateralMax: 2.26, scaleMin: 1.0, scaleMax: 1.75, colors: ['#7dd3fc', '#ef4444', '#ffffff'] },
      { pairs: 5, startS: 0.04, endS: 0.86, leftKind: 'banner', rightKind: 'arch', lateralMin: 1.52, lateralMax: 1.98, scaleMin: 1.0, scaleMax: 1.45, colors: ['#ef4444', '#ffffff'] },
    ],
    ringQuota: 18,
    parTimeSec: 73,
    devGhostSeed: 4103,
  },

  'u64-ruby-4': {
    id: 'u64-ruby-4',
    name: 'Turbine Sky Foundry',
    cupId: 'cup-u64-ruby',
    trackIndexInCup: 3,
    era: 'ultra64',
    musicTrackId: 'ultra64',
    silhouette: 'hammerheadZ',
    rotDeg: -60,
    mirrorX: true,
    scale: 0.96,
    halfWidth: 13.0,
    defaultOffroad: GroundType.Pitfall,
    defaultOffroadMargin: 4,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 22,
    elevationProfile: 'plateau',
    patches: [
      { from: 0.18, to: 0.32, surface: GroundType.Conveyor, conveyorDir: 1 },
      { from: 0.38, to: 0.50, surface: GroundType.RechargeZone },
      { from: 0.52, to: 0.62, surface: GroundType.Conveyor, conveyorDir: -1 },
      { from: 0.66, to: 0.72, isCannon: true, cannonTargetS: 0.82 },
    ],
    themeOverrides: {
      skyTop: '#1e3a5f',
      skyHorizon: '#fb923c',
      skyBottom: '#7c2d12',
      fogColor: '#fdba74',
      roadColor: '#475569',
      roadAltColor: '#64748b',
      roadLineColor: '#fbbf24',
      curbA: '#f97316',
      curbB: '#38bdf8',
      offroadColor: '#334155',
      offroadAltColor: '#1e293b',
      wallColor: '#334155',
      wallAccent: '#f97316',
      accentGlow: '#f97316',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.35],
      [0.20, 0.32, 6, -0.35, -0.25],
      [0.52, 0.62, 6, 0.35, 0.25],
      [0.85, 0.94, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.25, -0.74], [0.45, 0.76], [0.58, 0.74], [0.89, -0.7]],
    boostPads: [[0.16, 0.0, 2], [0.46, 0.0, 2], [0.64, 0.0, 3], [0.91, 0.0, 3]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'building', rightKind: 'pillar', lateralMin: 1.64, lateralMax: 2.34, scaleMin: 1.0, scaleMax: 1.9, colors: ['#475569', '#f97316', '#38bdf8'] },
      { pairs: 7, startS: 0.07, endS: 0.92, leftKind: 'ship', rightKind: 'arch', lateralMin: 1.66, lateralMax: 2.34, scaleMin: 1.0, scaleMax: 1.75, colors: ['#f97316', '#38bdf8', '#fbbf24'] },
      { pairs: 5, startS: 0.12, endS: 0.86, leftKind: 'lamp', rightKind: 'banner', lateralMin: 1.54, lateralMax: 2.0, scaleMin: 1.0, scaleMax: 1.45, colors: ['#f97316', '#fbbf24'] },
    ],
    ringQuota: 20,
    parTimeSec: 72,
    devGhostSeed: 4104,
  },

  // ---------------- CUP 12: SAPPHIRE CUP (ULTRA 64) ----------------
  'u64-sapphire-1': {
    id: 'u64-sapphire-1',
    name: 'Moonlit Bay Highway',
    cupId: 'cup-u64-sapphire',
    trackIndexInCup: 0,
    era: 'ultra64',
    musicTrackId: 'ultra64_coast',
    silhouette: 'coastalBoomerang',
    rotDeg: 120,
    scale: 1.0,
    halfWidth: 13.8,
    defaultOffroad: GroundType.Sand,
    defaultOffroadMargin: 14,
    elevationPeak: 14,
    elevationProfile: 'crest',
    patches: [
      { from: 0.24, to: 0.40, surface: GroundType.ShallowWater, offroadSurface: GroundType.Water, offroadMargin: 8, wallLeft: true, wallRight: false },
      { from: 0.56, to: 0.62, isJumpRamp: true, rampImpulse: 13.0, offroadSurface: GroundType.Water, offroadMargin: 7, wallLeft: true, wallRight: true },
    ],
    themeOverrides: {
      skyTop: '#020617',
      skyHorizon: '#1e3a8a',
      skyBottom: '#0c1938',
      fogColor: '#172554',
      roadColor: '#25324d',
      roadAltColor: '#314266',
      roadLineColor: '#fde047',
      curbA: '#38bdf8',
      curbB: '#fde047',
      offroadColor: '#1e293b',
      offroadAltColor: '#0f172a',
      wallColor: '#334155',
      wallAccent: '#fde047',
      ambientLight: '#a5b4fc',
      sunColor: '#e0f2fe',
      accentGlow: '#fde047',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, 0.45],
      [0.28, 0.38, 6, 0.35, -0.3],
      [0.64, 0.74, 6, 0.0, -0.35],
      [0.88, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, 0.78], [0.46, -0.76], [0.60, 0.0], [0.88, 0.74]],
    boostPads: [[0.20, 0.0, 2], [0.54, 0.0, 3], [0.78, -0.25, 2], [0.92, 0.0, 2]],
    ramps: [[0.59, 0.0]],
    sceneryLayers: [
      { pairs: 11, startS: 0.02, endS: 0.96, leftKind: 'lamp', rightKind: 'palm', lateralMin: 1.56, lateralMax: 2.3, scaleMin: 1.0, scaleMax: 1.7, colors: ['#fde047', '#38bdf8', '#1e40af'] },
      { pairs: 7, startS: 0.07, endS: 0.92, leftKind: 'building', rightKind: 'ship', lateralMin: 1.76, lateralMax: 2.4, scaleMin: 1.0, scaleMax: 1.85, colors: ['#1e3a8a', '#fde047', '#38bdf8'] },
      { pairs: 5, startS: 0.12, endS: 0.86, leftKind: 'arch', rightKind: 'grandstand', lateralMin: 1.54, lateralMax: 1.98, scaleMin: 1.0, scaleMax: 1.45, colors: ['#38bdf8', '#fde047'] },
    ],
    ringQuota: 18,
    parTimeSec: 71,
    devGhostSeed: 4201,
  },

  'u64-sapphire-2': {
    id: 'u64-sapphire-2',
    name: 'Starlight Observatory Loop',
    cupId: 'cup-u64-sapphire',
    trackIndexInCup: 1,
    era: 'ultra64',
    musicTrackId: 'ultra64_star',
    silhouette: 'doubleApexStadium',
    rotDeg: 85,
    mirrorX: true,
    scale: 0.96,
    halfWidth: 13.2,
    defaultOffroad: GroundType.Pitfall,
    defaultOffroadMargin: 4,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 21,
    elevationProfile: 'twin',
    patches: [
      { from: 0.22, to: 0.36, surface: GroundType.Ice },
      { from: 0.44, to: 0.56, surface: GroundType.RechargeZone },
      { from: 0.68, to: 0.80, isColorSwitch: true },
    ],
    themeOverrides: {
      skyTop: '#090524',
      skyHorizon: '#312e81',
      skyBottom: '#0f0c2e',
      fogColor: '#1e1b4b',
      roadColor: '#262b54',
      roadAltColor: '#343b70',
      roadLineColor: '#7dd3fc',
      curbA: '#38bdf8',
      curbB: '#fde047',
      offroadColor: '#121536',
      offroadAltColor: '#1e2454',
      wallColor: '#3730a3',
      wallAccent: '#7dd3fc',
      ambientLight: '#c7d2fe',
      sunColor: '#fef08a',
      accentGlow: '#7dd3fc',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, 0.4],
      [0.26, 0.38, 6, 0.35, -0.35],
      [0.68, 0.78, 6, -0.4, 0.4],
      [0.88, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, 0.76], [0.48, -0.76], [0.74, 0.74], [0.91, -0.7]],
    boostPads: [[0.18, 0.0, 2], [0.50, 0.0, 2], [0.84, 0.0, 3], [0.93, 0.0, 2]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'crystal', rightKind: 'pillar', lateralMin: 1.54, lateralMax: 2.26, scaleMin: 1.0, scaleMax: 1.85, colors: ['#7dd3fc', '#fde047', '#818cf8'] },
      { pairs: 7, startS: 0.06, endS: 0.92, leftKind: 'ringGate', rightKind: 'building', lateralMin: 1.72, lateralMax: 2.38, scaleMin: 1.0, scaleMax: 1.85, colors: ['#38bdf8', '#4338ca', '#fde047'] },
      { pairs: 5, startS: 0.14, endS: 0.86, leftKind: 'ship', rightKind: 'arch', lateralMin: 1.62, lateralMax: 2.1, scaleMin: 1.0, scaleMax: 1.6, colors: ['#7dd3fc', '#fde047'] },
    ],
    ringQuota: 20,
    parTimeSec: 72,
    devGhostSeed: 4202,
  },

  'u64-sapphire-3': {
    id: 'u64-sapphire-3',
    name: 'Nebula Orbit Viaduct',
    cupId: 'cup-u64-sapphire',
    trackIndexInCup: 2,
    era: 'ultra64',
    musicTrackId: 'ultra64_star',
    silhouette: 'skywayViaduct',
    rotDeg: -115,
    mirrorX: true,
    scale: 0.98,
    halfWidth: 12.8,
    defaultOffroad: GroundType.Nothing,
    defaultOffroadMargin: 4,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 22,
    elevationProfile: 'ridge',
    patches: [
      { from: 0.20, to: 0.34, isColorSwitch: true },
      { from: 0.44, to: 0.56, surface: GroundType.Conveyor, conveyorDir: 1, offroadSurface: GroundType.Pitfall, offroadMargin: 4 },
      { from: 0.64, to: 0.70, isJumpRamp: true, rampImpulse: 13.4, offroadSurface: GroundType.Pitfall, offroadMargin: 4 },
    ],
    themeOverrides: {
      skyTop: '#0b031f',
      skyHorizon: '#701a75',
      skyBottom: '#170633',
      fogColor: '#3b0764',
      roadColor: '#312352',
      roadAltColor: '#43306e',
      roadLineColor: '#f472b6',
      curbA: '#38bdf8',
      curbB: '#f472b6',
      offroadColor: '#15082e',
      offroadAltColor: '#250e4d',
      wallColor: '#4c1d95',
      wallAccent: '#f472b6',
      ambientLight: '#e9d5ff',
      sunColor: '#f9a8d4',
      accentGlow: '#f472b6',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, 0.4],
      [0.24, 0.34, 6, -0.4, 0.4],
      [0.46, 0.56, 6, -0.35, -0.25],
      [0.86, 0.95, 4, 0.0, 0.0],
    ],
    goldenShrooms: [[0.19, 0.74], [0.49, -0.74], [0.68, 0.0], [0.90, 0.7]],
    boostPads: [[0.18, 0.0, 2], [0.61, 0.0, 3], [0.80, -0.25, 2], [0.92, 0.25, 3]],
    ramps: [[0.67, 0.0]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'ringGate', rightKind: 'crystal', lateralMin: 1.54, lateralMax: 2.24, scaleMin: 1.0, scaleMax: 1.85, colors: ['#f472b6', '#38bdf8', '#c084fc'] },
      { pairs: 7, startS: 0.07, endS: 0.92, leftKind: 'ship', rightKind: 'pillar', lateralMin: 1.7, lateralMax: 2.38, scaleMin: 1.1, scaleMax: 1.85, colors: ['#38bdf8', '#f472b6', '#a855f7'] },
      { pairs: 5, startS: 0.14, endS: 0.86, leftKind: 'arch', rightKind: 'lamp', lateralMin: 1.52, lateralMax: 1.98, scaleMin: 1.0, scaleMax: 1.45, colors: ['#f472b6', '#38bdf8'] },
    ],
    ringQuota: 20,
    parTimeSec: 73,
    devGhostSeed: 4203,
  },

  'u64-sapphire-4': {
    id: 'u64-sapphire-4',
    name: 'Grand Celestial Speedway',
    cupId: 'cup-u64-sapphire',
    trackIndexInCup: 3,
    era: 'ultra64',
    musicTrackId: 'ultra64_star',
    silhouette: 'cloverBend',
    rotDeg: 100,
    scale: 1.02,
    halfWidth: 13.0,
    defaultOffroad: GroundType.Pitfall,
    defaultOffroadMargin: 4,
    defaultWallLeft: true,
    defaultWallRight: true,
    elevationPeak: 24,
    elevationProfile: 'plateau',
    patches: [
      { from: 0.16, to: 0.28, surface: GroundType.RechargeZone },
      { from: 0.34, to: 0.46, isColorSwitch: true },
      { from: 0.52, to: 0.58, isJumpRamp: true, rampImpulse: 13.6 },
      { from: 0.60, to: 0.66, surface: GroundType.BoostZone, boostTier: 2 },
      { from: 0.68, to: 0.73, isCannon: true, cannonTargetS: 0.91 },
    ],
    themeOverrides: {
      skyTop: '#05041a',
      skyHorizon: '#3730a3',
      skyBottom: '#0c0a2e',
      fogColor: '#1e1b4b',
      roadColor: '#312e81',
      roadAltColor: '#4338ca',
      roadLineColor: '#fde047',
      curbA: '#fde047',
      curbB: '#38bdf8',
      offroadColor: '#0f0c2e',
      offroadAltColor: '#1e1b4b',
      wallColor: '#4f46e5',
      wallAccent: '#fde047',
      ambientLight: '#e0e7ff',
      sunColor: '#fef08a',
      accentGlow: '#fde047',
    },
    ringArcs: [
      [0.05, 0.14, 6, 0.0, -0.4],
      [0.34, 0.44, 6, -0.4, 0.4],
      [0.58, 0.68, 6, 0.0, 0.0],
      [0.89, 0.96, 6, 0.0, 0.0],
    ],
    goldenShrooms: [[0.20, -0.76], [0.42, 0.76], [0.56, 0.0], [0.92, -0.68]],
    boostPads: [[0.26, 0.0, 2], [0.50, 0.0, 3], [0.68, 0.0, 3], [0.91, -0.25, 2], [0.95, 0.25, 3]],
    ramps: [[0.55, 0.0]],
    sceneryLayers: [
      { pairs: 10, startS: 0.02, endS: 0.96, leftKind: 'ringGate', rightKind: 'crystal', lateralMin: 1.54, lateralMax: 2.26, scaleMin: 1.0, scaleMax: 1.9, colors: ['#fde047', '#38bdf8', '#f472b6'] },
      { pairs: 8, startS: 0.06, endS: 0.92, leftKind: 'ship', rightKind: 'arch', lateralMin: 1.66, lateralMax: 2.38, scaleMin: 1.1, scaleMax: 1.85, colors: ['#fde047', '#38bdf8', '#a855f7'] },
      { pairs: 6, startS: 0.04, endS: 0.88, leftKind: 'grandstand', rightKind: 'pillar', lateralMin: 1.56, lateralMax: 2.08, scaleMin: 1.0, scaleMax: 1.5, colors: ['#fde047', '#38bdf8'] },
    ],
    ringQuota: 20,
    parTimeSec: 75,
    devGhostSeed: 4204,
  },
};

// ============================================================================
// ORDERED 48-TRACK MASTER CATALOG (12 SHIPPED CUPS x 4 UNIQUE TRACKS)
// ============================================================================

const TRACK_ORDER: readonly string[] = [
  // VR Retro (0..15)
  'vr-meloon-1', 'vr-meloon-2', 'vr-meloon-3', 'vr-meloon-4',
  'vr-pangapple-1', 'vr-pangapple-2', 'vr-pangapple-3', 'vr-pangapple-4',
  'vr-gelato-1', 'vr-gelato-2', 'vr-gelato-3', 'vr-gelato-4',
  'vr-loconut-1', 'vr-loconut-2', 'vr-loconut-3', 'vr-loconut-4',
  // Super 16-bit (16..31)
  's16-square-1', 's16-square-2', 's16-square-3', 's16-square-4',
  's16-circle-1', 's16-circle-2', 's16-circle-3', 's16-circle-4',
  's16-triangle-1', 's16-triangle-2', 's16-triangle-3', 's16-triangle-4',
  's16-diamond-1', 's16-diamond-2', 's16-diamond-3', 's16-diamond-4',
  // Advance (32..35)
  'adv-knight-1', 'adv-knight-2', 'adv-knight-3', 'adv-knight-4',
  // Ultra 64 (36..47)
  'u64-emerald-1', 'u64-emerald-2', 'u64-emerald-3', 'u64-emerald-4',
  'u64-ruby-1', 'u64-ruby-2', 'u64-ruby-3', 'u64-ruby-4',
  'u64-sapphire-1', 'u64-sapphire-2', 'u64-sapphire-3', 'u64-sapphire-4',
];

const FLAGSHIP_TRACKS: Record<string, Omit<TrackDef, 'sourceTrackIndex' | 'sourceSceneId'>> = {
  'vr-meloon-1': {
    id: 'vr-meloon-1',
    name: 'Neon Horizon Circuit',
    cupId: 'cup-vr-meloon',
    trackIndexInCup: 0,
    era: 'vr',
    laps: DEFAULT_LAPS,
    musicTrackId: 'vr',
    theme: makeTheme('vr', { gridOverlay: true }),
    controlPoints: VR_MELOON_1_POINTS,
    features: VR_MELOON_1_FEATURES,
    scenery: VR_MELOON_1_SCENERY,
    ringQuota: 18,
    goldenShroomQuota: 4,
    parTimeSec: 68,
    devGhostSeed: 1001,
  },
  's16-square-1': {
    id: 's16-square-1',
    name: 'Emerald Meadow Circuit',
    cupId: 'cup-s16-square',
    trackIndexInCup: 0,
    era: 'super16',
    laps: DEFAULT_LAPS,
    musicTrackId: 'super16',
    theme: makeTheme('super16', { flatMode7: true }),
    controlPoints: S16_SQUARE_1_POINTS,
    features: S16_SQUARE_1_FEATURES,
    scenery: S16_SQUARE_1_SCENERY,
    ringQuota: 18,
    goldenShroomQuota: 4,
    parTimeSec: 66,
    devGhostSeed: 2001,
  },
  'adv-knight-1': {
    id: 'adv-knight-1',
    name: 'Citadel Indoor Speedway',
    cupId: 'cup-adv-knight',
    trackIndexInCup: 0,
    era: 'advance',
    laps: DEFAULT_LAPS,
    musicTrackId: 'advance',
    theme: makeTheme('advance'),
    controlPoints: ADV_KNIGHT_1_POINTS,
    features: ADV_KNIGHT_1_FEATURES,
    scenery: ADV_KNIGHT_1_SCENERY,
    ringQuota: 18,
    goldenShroomQuota: 4,
    parTimeSec: 68,
    devGhostSeed: 3001,
  },
  'u64-emerald-1': {
    id: 'u64-emerald-1',
    name: 'Summit Stadium Raceway',
    cupId: 'cup-u64-emerald',
    trackIndexInCup: 0,
    era: 'ultra64',
    laps: DEFAULT_LAPS,
    musicTrackId: 'ultra64',
    theme: makeTheme('ultra64'),
    controlPoints: U64_EMERALD_1_POINTS,
    features: U64_EMERALD_1_FEATURES,
    scenery: U64_EMERALD_1_SCENERY,
    ringQuota: 20,
    goldenShroomQuota: 4,
    parTimeSec: 74,
    devGhostSeed: 4001,
  },
};

export const TRACKS: readonly TrackDef[] = TRACK_ORDER.map((id, idx) => {
  const flagship = FLAGSHIP_TRACKS[id];
  if (flagship) {
    return {
      ...flagship,
      sourceSceneId: `level${idx + 1}`,
      sourceTrackIndex: idx,
    };
  }
  const bp = WAVE2_BLUEPRINTS[id];
  if (!bp) {
    throw new Error(`Missing TrackBlueprint for "${id}"`);
  }
  return buildTrackFromBlueprint(bp, idx);
});

export const TRACK_BY_ID: Record<string, TrackDef> = Object.fromEntries(
  TRACKS.map((track) => [track.id, track])
);

export function getTrackDef(id: string): TrackDef {
  return TRACK_BY_ID[id] ?? TRACKS[0];
}
