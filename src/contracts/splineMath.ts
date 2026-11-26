import {
  GroundType,
  type GroundTypeId,
  type SplinePoint,
  type TrackDef,
} from './index.js';

// ============================================================================
// LOCKED 3D COORDINATE CONVENTION (Three.js Right-Handed Y-Up)
// - Forward from yaw:  fwd   = ( Math.sin(yaw), 0, Math.cos(yaw) )
// - Right   from yaw:  right = (-Math.cos(yaw), 0, Math.sin(yaw) )
// - Steer Right (+1):  decreases yaw  (turns toward right vector)
// - Steer Left  (-1):  increases yaw  (turns toward -right vector)
// - Track Right:       normalize(cross(tangent, (0,1,0))) = (-tz, 0, tx)
// - Positive lateral:  RIGHT side of track; Negative lateral: LEFT side
// - Behind-kart cam:   kartPos - forward * 7.15 + (0, 1.75, 0)
// ============================================================================

export function forwardFromYaw(yaw: number): { x: number; z: number } {
  return { x: Math.sin(yaw), z: Math.cos(yaw) };
}

export function rightFromYaw(yaw: number): { x: number; z: number } {
  return { x: -Math.cos(yaw), z: Math.sin(yaw) };
}

export function yawFromDir(dx: number, dz: number): number {
  return Math.atan2(dx, dz);
}

export function wrapAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export interface SplineSample {
  index: number;
  s: number; // normalized [0, 1)
  dist: number; // arc length in meters from start
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  rx: number;
  ry: number;
  rz: number;
  nx: number;
  ny: number;
  nz: number;
  yaw: number;
  halfWidth: number;
  offroadMargin: number;
  bank: number;
  surface: GroundTypeId;
  offroadSurface: GroundTypeId;
  wallLeft: boolean;
  wallRight: boolean;
  isJumpRamp: boolean;
  rampImpulse: number;
  isBoostPad: boolean;
  boostTier: 1 | 2 | 3;
  isCannon: boolean;
  cannonTargetS: number;
  isColorSwitch: boolean;
  conveyorDir: number;
}

export interface CompiledTrack {
  trackId: string;
  mirror: boolean;
  samples: SplineSample[];
  totalLength: number;
  sampleCount: number;
}

export interface SplineProjection {
  s: number;
  sampleIndex: number;
  sample: SplineSample;
  lateral: number; // signed meters (+ = RIGHT, - = LEFT)
  lateralNorm: number; // lateral / halfWidth
  elevationY: number; // road surface height at lateral offset (accounting for bank)
  distSq: number;
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function compileTrackSpline(
  track: TrackDef,
  mirror = false,
  sampleCount = 512
): CompiledTrack {
  const pts: SplinePoint[] = track.controlPoints;
  const n = pts.length;
  const flatMode7 = Boolean(track.theme.flatMode7);
  const mirrorSign = mirror ? -1 : 1;

  // Step 1: Oversample raw closed Catmull-Rom curve for uniform arc-length parameterization
  const oversample = sampleCount * 4;
  interface RawPt {
    x: number;
    y: number;
    z: number;
    halfWidth: number;
    offroadMargin: number;
    bank: number;
    srcIdx: number;
    dist: number;
  }
  const raw: RawPt[] = new Array(oversample + 1);
  let accumDist = 0;

  for (let i = 0; i <= oversample; i++) {
    const u = (i / oversample) * n;
    const seg = Math.floor(u) % n;
    const t = u - Math.floor(u);
    const p0 = pts[(seg - 1 + n) % n];
    const p1 = pts[seg];
    const p2 = pts[(seg + 1) % n];
    const p3 = pts[(seg + 2) % n];

    const x = catmullRom(p0.x, p1.x, p2.x, p3.x, t) * mirrorSign;
    const y = flatMode7 ? 0 : catmullRom(p0.y, p1.y, p2.y, p3.y, t);
    const z = catmullRom(p0.z, p1.z, p2.z, p3.z, t);
    const halfWidth = Math.max(5, lerp(p1.halfWidth, p2.halfWidth, t));
    const offroadMargin = Math.max(0, lerp(p1.offroadMargin ?? 10, p2.offroadMargin ?? 10, t));
    const bank = flatMode7 ? 0 : lerp(p1.bank ?? 0, p2.bank ?? 0, t) * mirrorSign;

    if (i > 0) {
      const prev = raw[i - 1];
      accumDist += Math.hypot(x - prev.x, y - prev.y, z - prev.z);
    }
    raw[i] = { x, y, z, halfWidth, offroadMargin, bank, srcIdx: seg, dist: accumDist };
  }

  const totalLength = Math.max(1, accumDist);

  // Step 2: Resample uniformly by arc length
  const samples: SplineSample[] = new Array(sampleCount);
  let rawCursor = 0;

  for (let i = 0; i < sampleCount; i++) {
    const s = i / sampleCount;
    const targetDist = s * totalLength;
    while (rawCursor < oversample - 1 && raw[rawCursor + 1].dist < targetDist) {
      rawCursor++;
    }
    const a = raw[rawCursor];
    const b = raw[Math.min(oversample, rawCursor + 1)];
    const span = Math.max(1e-6, b.dist - a.dist);
    const frac = Math.min(1, Math.max(0, (targetDist - a.dist) / span));

    const srcPt = pts[a.srcIdx];
    const wallLeftRaw = srcPt.wallLeft ?? false;
    const wallRightRaw = srcPt.wallRight ?? false;

    samples[i] = {
      index: i,
      s,
      dist: targetDist,
      x: lerp(a.x, b.x, frac),
      y: lerp(a.y, b.y, frac),
      z: lerp(a.z, b.z, frac),
      tx: 0,
      ty: 0,
      tz: 1,
      rx: -1,
      ry: 0,
      rz: 0,
      nx: 0,
      ny: 1,
      nz: 0,
      yaw: 0,
      halfWidth: lerp(a.halfWidth, b.halfWidth, frac),
      offroadMargin: lerp(a.offroadMargin, b.offroadMargin, frac),
      bank: lerp(a.bank, b.bank, frac),
      surface: srcPt.surface ?? GroundType.Road,
      offroadSurface: srcPt.offroadSurface ?? GroundType.Grass,
      wallLeft: mirror ? wallRightRaw : wallLeftRaw,
      wallRight: mirror ? wallLeftRaw : wallRightRaw,
      isJumpRamp: Boolean(srcPt.isJumpRamp),
      rampImpulse: srcPt.rampImpulse ?? 11.5,
      isBoostPad: Boolean(srcPt.isBoostPad),
      boostTier: srcPt.boostTier ?? 2,
      isCannon: Boolean(srcPt.isCannon),
      cannonTargetS: srcPt.cannonTargetS ?? ((s + 0.12) % 1),
      isColorSwitch: Boolean(srcPt.isColorSwitch),
      conveyorDir: (srcPt.conveyorDir ?? 0) * mirrorSign,
    };
  }

  // Step 3: Compute smooth central-difference orthonormal basis (T, R, N) with banking
  for (let i = 0; i < sampleCount; i++) {
    const prev = samples[(i - 1 + sampleCount) % sampleCount];
    const next = samples[(i + 1) % sampleCount];
    const cur = samples[i];

    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    let tz = next.z - prev.z;
    const tLen = Math.hypot(tx, ty, tz) || 1;
    tx /= tLen;
    ty /= tLen;
    tz /= tLen;

    // Horizontal right = normalize(T x (0, 1, 0)) = (-tz, 0, tx)
    let rx = -tz;
    let ry = 0;
    let rz = tx;
    const rLen = Math.hypot(rx, rz) || 1;
    rx /= rLen;
    rz /= rLen;

    // Unbanked up = normalize(R x T)
    let nx = ry * tz - rz * ty;
    let ny = rz * tx - rx * tz;
    let nz = rx * ty - ry * tx;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;

    // Apply banking roll around tangent T
    if (Math.abs(cur.bank) > 1e-4) {
      const cb = Math.cos(cur.bank);
      const sb = Math.sin(cur.bank);
      const brx = rx * cb + nx * sb;
      const bry = ry * cb + ny * sb;
      const brz = rz * cb + nz * sb;
      const bnx = -rx * sb + nx * cb;
      const bny = -ry * sb + ny * cb;
      const bnz = -rz * sb + nz * cb;
      rx = brx;
      ry = bry;
      rz = brz;
      nx = bnx;
      ny = bny;
      nz = bnz;
    }

    cur.tx = tx;
    cur.ty = ty;
    cur.tz = tz;
    cur.rx = rx;
    cur.ry = ry;
    cur.rz = rz;
    cur.nx = nx;
    cur.ny = ny;
    cur.nz = nz;
    cur.yaw = yawFromDir(tx, tz);
  }

  return {
    trackId: track.id,
    mirror,
    samples,
    totalLength,
    sampleCount,
  };
}

export function sampleSplineAtS(compiled: CompiledTrack, sInput: number): SplineSample {
  const wrapped = ((sInput % 1) + 1) % 1;
  const fIdx = wrapped * compiled.sampleCount;
  const i0 = Math.floor(fIdx) % compiled.sampleCount;
  const i1 = (i0 + 1) % compiled.sampleCount;
  const t = fIdx - Math.floor(fIdx);
  const a = compiled.samples[i0];
  const b = compiled.samples[i1];

  const tx = lerp(a.tx, b.tx, t);
  const ty = lerp(a.ty, b.ty, t);
  const tz = lerp(a.tz, b.tz, t);
  const tLen = Math.hypot(tx, ty, tz) || 1;

  const rx = lerp(a.rx, b.rx, t);
  const ry = lerp(a.ry, b.ry, t);
  const rz = lerp(a.rz, b.rz, t);
  const rLen = Math.hypot(rx, ry, rz) || 1;

  const nx = lerp(a.nx, b.nx, t);
  const ny = lerp(a.ny, b.ny, t);
  const nz = lerp(a.nz, b.nz, t);
  const nLen = Math.hypot(nx, ny, nz) || 1;

  return {
    ...a,
    s: wrapped,
    dist: wrapped * compiled.totalLength,
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    z: lerp(a.z, b.z, t),
    tx: tx / tLen,
    ty: ty / tLen,
    tz: tz / tLen,
    rx: rx / rLen,
    ry: ry / rLen,
    rz: rz / rLen,
    nx: nx / nLen,
    ny: ny / nLen,
    nz: nz / nLen,
    yaw: yawFromDir(tx, tz),
    halfWidth: lerp(a.halfWidth, b.halfWidth, t),
    offroadMargin: lerp(a.offroadMargin, b.offroadMargin, t),
    bank: lerp(a.bank, b.bank, t),
  };
}

export function splinePointWorldPos(
  compiled: CompiledTrack,
  s: number,
  lateralNorm: number
): { x: number; y: number; z: number; yaw: number; sample: SplineSample } {
  const sample = sampleSplineAtS(compiled, s);
  const signedLateral = lateralNorm * sample.halfWidth * (compiled.mirror ? -1 : 1);
  return {
    x: sample.x + sample.rx * signedLateral,
    y: sample.y + sample.ry * signedLateral,
    z: sample.z + sample.rz * signedLateral,
    yaw: sample.yaw,
    sample,
  };
}

export function projectPointToSpline(
  compiled: CompiledTrack,
  x: number,
  z: number,
  hintS?: number,
  currentY?: number
): SplineProjection {
  const n = compiled.sampleCount;
  const samples = compiled.samples;
  let bestIdx = 0;
  let bestScore = Infinity;

  if (hintS !== undefined && Number.isFinite(hintS)) {
    // Search local window around hintS first (prevents jumping across bridges/overpasses!)
    const centerIdx = Math.floor((((hintS % 1) + 1) % 1) * n) % n;
    const windowRadius = Math.min(48, Math.floor(n / 4));
    for (let offset = -windowRadius; offset <= windowRadius; offset++) {
      const idx = (centerIdx + offset + n) % n;
      const sm = samples[idx];
      const dx = x - sm.x;
      const dz = z - sm.z;
      const dy = currentY !== undefined ? (currentY - sm.y) * 1.5 : 0;
      const score = dx * dx + dz * dz + dy * dy;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    }
    // If unexpectedly far (> 60m), do full fallback scan
    if (bestScore > 3600) {
      for (let i = 0; i < n; i++) {
        const sm = samples[i];
        const dx = x - sm.x;
        const dz = z - sm.z;
        const score = dx * dx + dz * dz;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
    }
  } else {
    for (let i = 0; i < n; i++) {
      const sm = samples[i];
      const dx = x - sm.x;
      const dz = z - sm.z;
      const score = dx * dx + dz * dz;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
  }

  const base = samples[bestIdx];
  const dx = x - base.x;
  const dz = z - base.z;
  const along = dx * base.tx + dz * base.tz;
  const segLen = compiled.totalLength / n;
  const refinedS = (((base.s + (along / Math.max(1e-4, segLen)) / n) % 1) + 1) % 1;
  const sample = sampleSplineAtS(compiled, refinedS);

  const rx = x - sample.x;
  const rz = z - sample.z;
  // Project onto horizontal right vector
  const hLen = Math.hypot(sample.rx, sample.rz) || 1;
  const lateral = (rx * sample.rx + rz * sample.rz) / hLen;
  const lateralNorm = lateral / Math.max(1, sample.halfWidth);
  const elevationY = sample.y + sample.ry * lateral;

  return {
    s: refinedS,
    sampleIndex: bestIdx,
    sample,
    lateral,
    lateralNorm,
    elevationY,
    distSq: rx * rx + rz * rz,
  };
}
