// ============================================================================
// KRUNKED KARTZ — BUILT-IN MULTI-ARCHETYPE KART SPRITESHEET RASTERIZER
//
// Sheet contract (unchanged, shared with Custom Packs):
//   512x512 = 8x8 grid of 64x64 cells, bottom-center pivot.
//   Cells 0..24  = tire frame 0, 25 view angles (center 12 = straight behind).
//   Cells 32..56 = tire frame 1 (tread / spoke / flutter flicker).
//
// Every pixel is ray-cast (orthographic, slight arcade top-down tilt) against
// analytic convex solids — chamfered boxes, ellipsoids, axis cylinders,
// capsules and pyramids — so silhouettes stay razor-crisp at every angle,
// faces resolve into clean flat shading bands, and a final pass adds a 1px
// #000000 exterior outline plus darkened interior creases.
//
// 6 chassis silhouettes x 10 driver headgear looks, mapped per TASTE_NOTES
// base name so every racer reads apart in Character Select and on track.
// ============================================================================

import { SPRITESHEET_CONFIG, type CharacterDef } from '../contracts/index.js';

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function hex(h: string): Rgb {
  const clean = h.trim().replace(/^#/, '');
  const full =
    clean.length === 3 ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2] : clean.slice(0, 6);
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return { r: 200, g: 200, b: 200 };
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function scaleRgb(c: Rgb, f: number, lift = 0): Rgb {
  return { r: clampByte(c.r * f + lift), g: clampByte(c.g * f + lift), b: clampByte(c.b * f + lift) };
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  return {
    r: clampByte(a.r + (b.r - a.r) * k),
    g: clampByte(a.g + (b.g - a.g) * k),
    b: clampByte(a.b + (b.b - a.b) * k),
  };
}

// Hue-shifted ramp anchors: shadows lean cool-violet, highlights lean warm-cream.
// (Also guarantees built-in sheets never look "grayscale" to the Custom Pack pmap
// auto-detector in kartSprites.inspectSpritesheetAsset.)
const RAMP_COOL: Rgb = { r: 38, g: 26, b: 92 };
const RAMP_WARM: Rgb = { r: 255, g: 246, b: 214 };
const OUTLINE: Rgb = { r: 0, g: 0, b: 0 };

// ============================================================================
// LOOKS: chassis archetype + driver headgear per TASTE_NOTES base name
// ============================================================================

export type KartChassisKind =
  | 'pipeFrame'
  | 'openWheel'
  | 'monsterBuggy'
  | 'wedgeGT'
  | 'hoverPod'
  | 'heavyCruiser';

export type KartHeadgearKind =
  | 'visorHelmet'
  | 'gogglesScarf'
  | 'backwardsCap'
  | 'spikyHair'
  | 'shades'
  | 'crown'
  | 'mohawk'
  | 'ponytail'
  | 'headphones'
  | 'hornedHelmet';

export interface KartLook {
  chassis: KartChassisKind;
  headgear: KartHeadgearKind;
  /** Hair colour ('' = reuse palette.helmet as dyed hair). */
  hair: string;
  /** 0 = stock, 1 = cup-champion kit, 2 = legend kit (gold hubs + extras). */
  kitLevel: 0 | 1 | 2;
}

// Indexed by slotIndex % 10 — same order as TASTE_BASE_NAMES.
const BASE_LOOKS: ReadonlyArray<Omit<KartLook, 'kitLevel'>> = [
  { chassis: 'pipeFrame', headgear: 'visorHelmet', hair: '#5a3418' }, // Josh
  { chassis: 'hoverPod', headgear: 'spikyHair', hair: '' }, // krunked
  { chassis: 'openWheel', headgear: 'gogglesScarf', hair: '#e8c060' }, // Scott
  { chassis: 'heavyCruiser', headgear: 'backwardsCap', hair: '#2a1a10' }, // Jared
  { chassis: 'wedgeGT', headgear: 'shades', hair: '#16121c' }, // D-Love
  { chassis: 'monsterBuggy', headgear: 'headphones', hair: '#7a4a22' }, // Panyard
  { chassis: 'openWheel', headgear: 'mohawk', hair: '' }, // C-Wade
  { chassis: 'hoverPod', headgear: 'ponytail', hair: '#c0502a' }, // Mowissa
  { chassis: 'pipeFrame', headgear: 'crown', hair: '#2b1840' }, // Violet
  { chassis: 'monsterBuggy', headgear: 'hornedHelmet', hair: '' }, // Ozias
];

export function getKartLook(char: CharacterDef): KartLook {
  const slot = Math.max(0, Math.floor(char.slotIndex)) | 0;
  const base = BASE_LOOKS[slot % BASE_LOOKS.length];
  const kitLevel = (Math.floor(slot / BASE_LOOKS.length) % 3) as 0 | 1 | 2;
  return { ...base, kitLevel };
}

// ============================================================================
// RASTER STATE (reusable scratch buffers — zero GC churn across 50 cells)
// ============================================================================

const CELL = SPRITESHEET_CONFIG.cellSize; // 64
const CELL_PIXELS = CELL * CELL;
const SCALE = 21.5; // pixels per kart-local meter (matches legacy sheet footprint)
const CX = 32;
const BASE_CY = 52.5; // ground line row (bottom-center pivot)
const ELEV = 0.27; // ~15.5 deg arcade top-down tilt

const zBuf = new Float32Array(CELL_PIXELS);
const colBuf = new Uint8ClampedArray(CELL_PIXELS * 4);
const matBuf = new Uint8Array(CELL_PIXELS);
const partBuf = new Uint16Array(CELL_PIXELS);
let partCounter = 0;

const MAT_EMPTY = 0;
const MAT_SOLID = 1;
const MAT_GLOW = 2; // emissive: never shaded or creased (taillights, thrusters, glints)

// View basis (rows of local->view rotation) + local-space light direction
let RX0 = 1, RX1 = 0, RX2 = 0;
let RY0 = 0, RY1 = 1, RY2 = 0;
let RD0 = 0, RD1 = 0, RD2 = 1;
let L0 = 0, L1 = 1, L2 = 0;
let CY = BASE_CY;

function setView(theta: number, cy: number): void {
  const cT = Math.cos(theta);
  const sT = Math.sin(theta);
  const cE = Math.cos(ELEV);
  const sE = Math.sin(ELEV);
  // Exact match to kartSprites.ts theta = atan2(dot(toCam, right), dot(toCam, -fwd)):
  // theta=0 camera behind (+x right, +z away), theta=+PI/2 camera on kart's right.
  RX0 = cT; RX1 = 0; RX2 = sT;
  RY0 = -sT * sE; RY1 = cE; RY2 = cT * sE;
  RD0 = -sT * cE; RD1 = -sE; RD2 = cT * cE;
  // Screen-space key light from upper-left, slightly toward the viewer
  let lx = -0.45, ly = 0.8, ld = -0.4;
  const inv = 1 / Math.hypot(lx, ly, ld);
  lx *= inv; ly *= inv; ld *= inv;
  L0 = lx * RX0 + ly * RY0 + ld * RD0;
  L1 = lx * RX1 + ly * RY1 + ld * RD1;
  L2 = lx * RX2 + ly * RY2 + ld * RD2;
  CY = cy;
}

// Hit scratch
let hT = 0;
let hNx = 0, hNy = 1, hNz = 0;
let hFace = 0;
let hPx = 0, hPy = 0, hPz = 0;

type Bounds = [number, number, number, number, number, number];
type HitTest = (ox: number, oy: number, oz: number) => boolean;
type Painter = () => Rgb;

function rasterize(b: Bounds, test: HitTest, paint: Painter, mat: number): void {
  let sx0 = 1e9, sx1 = -1e9, sy0 = 1e9, sy1 = -1e9;
  for (let i = 0; i < 8; i++) {
    const x = i & 1 ? b[3] : b[0];
    const y = i & 2 ? b[4] : b[1];
    const z = i & 4 ? b[5] : b[2];
    const px = CX + (x * RX0 + y * RX1 + z * RX2) * SCALE;
    const py = CY - (x * RY0 + y * RY1 + z * RY2) * SCALE;
    if (px < sx0) sx0 = px;
    if (px > sx1) sx1 = px;
    if (py < sy0) sy0 = py;
    if (py > sy1) sy1 = py;
  }
  const ix0 = Math.max(1, Math.floor(sx0) - 1);
  const ix1 = Math.min(CELL - 2, Math.ceil(sx1) + 1);
  const iy0 = Math.max(1, Math.floor(sy0) - 1);
  const iy1 = Math.min(CELL - 2, Math.ceil(sy1) + 1);
  const part = ++partCounter & 0xffff;

  for (let iy = iy0; iy <= iy1; iy++) {
    const vy = (CY - (iy + 0.5)) / SCALE;
    for (let ix = ix0; ix <= ix1; ix++) {
      const vx = (ix + 0.5 - CX) / SCALE;
      const ox = vx * RX0 + vy * RY0;
      const oy = vx * RX1 + vy * RY1;
      const oz = vx * RX2 + vy * RY2;
      if (!test(ox, oy, oz)) continue;
      const idx = iy * CELL + ix;
      if (hT >= zBuf[idx]) continue;
      hPx = ox + hT * RD0;
      hPy = oy + hT * RD1;
      hPz = oz + hT * RD2;
      const c = paint();
      zBuf[idx] = hT;
      matBuf[idx] = mat;
      partBuf[idx] = part;
      const o = idx * 4;
      colBuf[o] = c.r;
      colBuf[o + 1] = c.g;
      colBuf[o + 2] = c.b;
      colBuf[o + 3] = 255;
    }
  }
}

// ============================================================================
// SHADING — 5 clean cel bands with hue-shifted ramps
// ============================================================================

function shade(base: Rgb, gloss = false): Rgb {
  const ndl = hNx * L0 + hNy * L1 + hNz * L2;
  if (gloss && ndl > 0.8) return mixRgb(base, RAMP_WARM, 0.7);
  if (ndl > 0.36) return mixRgb(scaleRgb(base, 1.1, 10), RAMP_WARM, 0.14);
  if (ndl > -0.12) return base;
  if (ndl > -0.55) return mixRgb(scaleRgb(base, 0.76), RAMP_COOL, 0.14);
  return mixRgb(scaleRgb(base, 0.56), RAMP_COOL, 0.26);
}

const flat = (base: Rgb, gloss = false): Painter => () => shade(base, gloss);
const glow = (c: Rgb): Painter => () => c;

// ============================================================================
// SOLIDS — quadric (ellipsoid / axis cylinder) ∩ half-spaces
// ============================================================================

const Q_NONE = 0;
const Q_ELL = 1;
const Q_CYLX = 2;
const Q_CYLY = 3;
const Q_CYLZ = 4;

interface Solid {
  q: number;
  c: [number, number, number];
  r: [number, number, number];
  planes: number[]; // flat [nx, ny, nz, d] — inside when n·p <= d
  bounds: Bounds;
}

function testSolid(s: Solid, ox: number, oy: number, oz: number): boolean {
  let tEnter = -1e9;
  let tExit = 1e9;
  let face = -2;
  if (s.q !== Q_NONE) {
    let a = 0, b = 0, c = -1;
    if (s.q !== Q_CYLX) {
      const o = (ox - s.c[0]) / s.r[0], d = RD0 / s.r[0];
      a += d * d; b += 2 * o * d; c += o * o;
    }
    if (s.q !== Q_CYLY) {
      const o = (oy - s.c[1]) / s.r[1], d = RD1 / s.r[1];
      a += d * d; b += 2 * o * d; c += o * o;
    }
    if (s.q !== Q_CYLZ) {
      const o = (oz - s.c[2]) / s.r[2], d = RD2 / s.r[2];
      a += d * d; b += 2 * o * d; c += o * o;
    }
    if (a < 1e-12) {
      if (c > 0) return false;
    } else {
      const disc = b * b - 4 * a * c;
      if (disc < 0) return false;
      const sq = Math.sqrt(disc);
      tEnter = (-b - sq) / (2 * a);
      tExit = (-b + sq) / (2 * a);
      face = -1;
    }
  }
  const p = s.planes;
  for (let i = 0; i < p.length; i += 4) {
    const denom = p[i] * RD0 + p[i + 1] * RD1 + p[i + 2] * RD2;
    const num = p[i + 3] - (p[i] * ox + p[i + 1] * oy + p[i + 2] * oz);
    if (denom > -1e-9 && denom < 1e-9) {
      if (num < 0) return false;
      continue;
    }
    const t = num / denom;
    if (denom < 0) {
      if (t > tEnter) {
        tEnter = t;
        face = i >> 2;
      }
    } else if (t < tExit) {
      tExit = t;
    }
    if (tEnter > tExit) return false;
  }
  if (face === -2 || tEnter > tExit) return false;
  hT = tEnter;
  hFace = face;
  if (face === -1) {
    const px = ox + tEnter * RD0 - s.c[0];
    const py = oy + tEnter * RD1 - s.c[1];
    const pz = oz + tEnter * RD2 - s.c[2];
    const nx = s.q === Q_CYLX ? 0 : px / (s.r[0] * s.r[0]);
    const ny = s.q === Q_CYLY ? 0 : py / (s.r[1] * s.r[1]);
    const nz = s.q === Q_CYLZ ? 0 : pz / (s.r[2] * s.r[2]);
    const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
    hNx = nx * inv; hNy = ny * inv; hNz = nz * inv;
  } else {
    const i = face * 4;
    hNx = p[i]; hNy = p[i + 1]; hNz = p[i + 2];
  }
  return true;
}

function drawSolid(s: Solid, paint: Painter, mat = MAT_SOLID): void {
  rasterize(s.bounds, (ox, oy, oz) => testSolid(s, ox, oy, oz), paint, mat);
}

/** Axis-aligned box. Faces: 0:+x 1:-x 2:+y 3:-y 4:+z(front) 5:-z(rear). */
function box(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number): Solid {
  return {
    q: Q_NONE,
    c: [cx, cy, cz],
    r: [hx, hy, hz],
    planes: [1, 0, 0, cx + hx, -1, 0, 0, -(cx - hx), 0, 1, 0, cy + hy, 0, -1, 0, -(cy - hy), 0, 0, 1, cz + hz, 0, 0, -1, -(cz - hz)],
    bounds: [cx - hx, cy - hy, cz - hz, cx + hx, cy + hy, cz + hz],
  };
}

function ellipsoid(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number): Solid {
  return { q: Q_ELL, c: [cx, cy, cz], r: [rx, ry, rz], planes: [], bounds: [cx - rx, cy - ry, cz - rz, cx + rx, cy + ry, cz + rz] };
}

/** Cylinder along X (wheel axle axis). Faces: -1 tread, 0 = +x cap, 1 = -x cap. */
function cylX(cx: number, cy: number, cz: number, r: number, hw: number, rz = r): Solid {
  return {
    q: Q_CYLX,
    c: [cx, cy, cz],
    r: [1, r, rz],
    planes: [1, 0, 0, cx + hw, -1, 0, 0, -(cx - hw)],
    bounds: [cx - hw, cy - r, cz - rz, cx + hw, cy + r, cz + rz],
  };
}

/** Vertical cylinder. Faces: -1 side, 0 = top, 1 = bottom. */
function cylY(cx: number, cy: number, cz: number, rx: number, hh: number, rz = rx): Solid {
  return {
    q: Q_CYLY,
    c: [cx, cy, cz],
    r: [rx, 1, rz],
    planes: [0, 1, 0, cy + hh, 0, -1, 0, -(cy - hh)],
    bounds: [cx - rx, cy - hh, cz - rz, cx + rx, cy + hh, cz + rz],
  };
}

/** Cylinder along Z (pipes / thrusters). Faces: -1 side, 0 = front cap, 1 = rear cap. */
function cylZ(cx: number, cy: number, cz: number, rx: number, ry: number, hl: number): Solid {
  return {
    q: Q_CYLZ,
    c: [cx, cy, cz],
    r: [rx, ry, 1],
    planes: [0, 0, 1, cz + hl, 0, 0, -1, -(cz - hl)],
    bounds: [cx - rx, cy - ry, cz - hl, cx + rx, cy + ry, cz + hl],
  };
}

/** Adds a cutting half-space (keeps the side opposite the normal through point p). */
function cut(s: Solid, nx: number, ny: number, nz: number, px: number, py: number, pz: number): Solid {
  const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
  nx *= inv; ny *= inv; nz *= inv;
  s.planes.push(nx, ny, nz, nx * px + ny * py + nz * pz);
  return s;
}

/** 4-sided pyramid spike from base center b to apex a with half-width w. */
function spike(bx: number, by: number, bz: number, ax: number, ay: number, az: number, w: number): Solid {
  let dx = ax - bx, dy = ay - by, dz = az - bz;
  const len = Math.hypot(dx, dy, dz) || 1;
  dx /= len; dy /= len; dz /= len;
  // Orthonormal frame around the axis
  let ux = 0, uy = 1, uz = 0;
  if (Math.abs(dy) > 0.9) { ux = 1; uy = 0; }
  // u = normalize(u - d*(u·d)); v = d x u
  const ud = ux * dx + uy * dy + uz * dz;
  ux -= dx * ud; uy -= dy * ud; uz -= dz * ud;
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul; uy /= ul; uz /= ul;
  const vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux;
  const corners: number[][] = [];
  for (const [su, sv] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    corners.push([bx + (ux * su + vx * sv) * w, by + (uy * su + vy * sv) * w, bz + (uz * su + vz * sv) * w]);
  }
  const qx = bx + (ax - bx) * 0.25, qy = by + (ay - by) * 0.25, qz = bz + (az - bz) * 0.25;
  const planes: number[] = [];
  const pushPlane = (p0: number[], p1: number[], p2: number[]): void => {
    const e1x = p1[0] - p0[0], e1y = p1[1] - p0[1], e1z = p1[2] - p0[2];
    const e2x = p2[0] - p0[0], e2y = p2[1] - p0[1], e2z = p2[2] - p0[2];
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
    nx *= inv; ny *= inv; nz *= inv;
    let d = nx * p0[0] + ny * p0[1] + nz * p0[2];
    if (nx * qx + ny * qy + nz * qz > d) { nx = -nx; ny = -ny; nz = -nz; d = -d; }
    planes.push(nx, ny, nz, d);
  };
  const apex = [ax, ay, az];
  for (let i = 0; i < 4; i++) pushPlane(apex, corners[i], corners[(i + 1) & 3]);
  pushPlane(corners[0], corners[1], corners[2]);
  let x0 = ax, y0 = ay, z0 = az, x1 = ax, y1 = ay, z1 = az;
  for (const c of corners) {
    x0 = Math.min(x0, c[0]); y0 = Math.min(y0, c[1]); z0 = Math.min(z0, c[2]);
    x1 = Math.max(x1, c[0]); y1 = Math.max(y1, c[1]); z1 = Math.max(z1, c[2]);
  }
  return { q: Q_NONE, c: [bx, by, bz], r: [w, w, w], planes, bounds: [x0, y0, z0, x1, y1, z1] };
}

/** Sphere-swept segment (frame tubes, limbs, exhaust stacks). */
function drawCapsule(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  r: number, paint: Painter, mat = MAT_SOLID
): void {
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const baba = bax * bax + bay * bay + baz * baz;
  const bard = bax * RD0 + bay * RD1 + baz * RD2;
  const bounds: Bounds = [
    Math.min(ax, bx) - r, Math.min(ay, by) - r, Math.min(az, bz) - r,
    Math.max(ax, bx) + r, Math.max(ay, by) + r, Math.max(az, bz) + r,
  ];
  const sphereHit = (cx: number, cy: number, cz: number, ox: number, oy: number, oz: number): boolean => {
    const ocx = ox - cx, ocy = oy - cy, ocz = oz - cz;
    const b = ocx * RD0 + ocy * RD1 + ocz * RD2;
    const c = ocx * ocx + ocy * ocy + ocz * ocz - r * r;
    const h = b * b - c;
    if (h < 0) return false;
    hT = -b - Math.sqrt(h);
    return true;
  };
  rasterize(
    bounds,
    (ox, oy, oz) => {
      const oax = ox - ax, oay = oy - ay, oaz = oz - az;
      const baoa = bax * oax + bay * oay + baz * oaz;
      const rdoa = RD0 * oax + RD1 * oay + RD2 * oaz;
      const oaoa = oax * oax + oay * oay + oaz * oaz;
      const qa = baba - bard * bard;
      let hit = false;
      if (qa > 1e-9) {
        const qb = baba * rdoa - baoa * bard;
        const qc = baba * oaoa - baoa * baoa - r * r * baba;
        const h = qb * qb - qa * qc;
        if (h < 0) return false;
        const t = (-qb - Math.sqrt(h)) / qa;
        const y = baoa + t * bard;
        if (y > 0 && y < baba) {
          hT = t;
          hit = true;
        } else {
          hit = y <= 0 ? sphereHit(ax, ay, az, ox, oy, oz) : sphereHit(bx, by, bz, ox, oy, oz);
        }
      } else {
        // Ray parallel to the axis: nearest end cap sphere wins
        const ha = sphereHit(ax, ay, az, ox, oy, oz);
        const ta = hT;
        const hb = sphereHit(bx, by, bz, ox, oy, oz);
        if (ha && (!hb || ta < hT)) hT = ta;
        hit = ha || hb;
      }
      if (!hit) return false;
      const px = ox + hT * RD0, py = oy + hT * RD1, pz = oz + hT * RD2;
      let k = ((px - ax) * bax + (py - ay) * bay + (pz - az) * baz) / (baba || 1);
      k = k < 0 ? 0 : k > 1 ? 1 : k;
      const nx = px - ax - bax * k, ny = py - ay - bay * k, nz = pz - az - baz * k;
      const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
      hNx = nx * inv; hNy = ny * inv; hNz = nz * inv;
      hFace = -1;
      return true;
    },
    paint,
    mat
  );
}

/** Polyline of capsules (bent tubes, scarves, cages). */
function drawTube(pts: number[][], r: number, paint: Painter, mat = MAT_SOLID): void {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    drawCapsule(a[0], a[1], a[2], b[0], b[1], b[2], r, paint, mat);
  }
}

// ============================================================================
// KART PALETTE CONTEXT
// ============================================================================

interface KartPal {
  primary: Rgb;
  secondary: Rgb;
  trim: Rgb;
  helmet: Rgb;
  visor: Rgb;
  skin: Rgb;
  wheel: Rgb;
  seat: Rgb;
  hair: Rgb;
  chrome: Rgb;
  metal: Rgb;
  dark: Rgb;
  hub: Rgb;
  gold: Rgb;
  tail: Rgb;
  tailHot: Rgb;
  head: Rgb;
  flame: Rgb;
}

function buildPalette(char: CharacterDef, look: KartLook): KartPal {
  const p = char.palette;
  const helmet = hex(p.helmet);
  const gold: Rgb = { r: 255, g: 204, b: 51 };
  const chrome: Rgb = { r: 212, g: 222, b: 240 };
  return {
    primary: hex(p.primary),
    secondary: hex(p.secondary),
    trim: hex(p.trim),
    helmet,
    visor: hex(p.visor),
    skin: hex(p.skin),
    wheel: hex(p.wheel),
    seat: hex(p.seat),
    hair: look.hair ? hex(look.hair) : helmet,
    chrome,
    metal: { r: 86, g: 94, b: 118 },
    dark: { r: 30, g: 26, b: 42 },
    hub: look.kitLevel === 2 ? gold : chrome,
    gold,
    tail: { r: 255, g: 34, b: 58 },
    tailHot: { r: 255, g: 168, b: 150 },
    head: { r: 255, g: 246, b: 196 },
    flame: { r: 255, g: 150, b: 36 },
  };
}

// ============================================================================
// WHEELS — chunky tread blocks, light sidewall ring, spoked hubs (2-frame flicker)
// ============================================================================

function drawWheel(
  P: KartPal,
  cx: number, cy: number, cz: number,
  r: number, hw: number,
  frame: 0 | 1,
  knobby = false
): void {
  const tread = P.wheel;
  const treadDark = mixRgb(scaleRgb(P.wheel, 0.6), RAMP_COOL, 0.12);
  const sidewall = mixRgb(P.wheel, { r: 112, g: 118, b: 146 }, 0.32);
  const hubBright = scaleRgb(P.hub, 1.06, 8);
  const hubDark = mixRgb(scaleRgb(P.hub, 0.55), RAMP_COOL, 0.2);
  const blocks = knobby ? 10 : 14;
  const outerSign = cx >= 0 ? 1 : -1;
  drawSolid(cylX(cx, cy, cz, r, hw), () => {
    const dy = hPy - cy;
    const dz = hPz - cz;
    if (hFace === -1) {
      const ang = Math.atan2(dy, dz) / (Math.PI * 2) + 0.5;
      const k = Math.floor(ang * blocks + frame * 0.5);
      let base = (k & 1) === 0 ? tread : treadDark;
      if (knobby) {
        const lane = Math.floor(((hPx - cx) / hw + 1) * 1.5);
        base = ((k + lane) & 1) === 0 ? scaleRgb(tread, 1.25, 10) : treadDark;
      }
      if (Math.abs(hPx - cx) > hw * 0.8) base = sidewall;
      return shade(base);
    }
    const rho = Math.hypot(dy, dz) / r;
    const outer = Math.sign(hNx) === outerSign;
    if (rho > 0.8) return shade(sidewall);
    if (rho > 0.64) return shade(outer ? scaleRgb(P.hub, 0.82) : treadDark, outer);
    if (!outer) return shade(hubDark);
    if (rho < 0.2) return shade(P.trim, true);
    const a = Math.atan2(dy, dz) / (Math.PI * 2) + 0.5 + frame * 0.1;
    const spokeFrac = (a * 5) % 1;
    return shade(spokeFrac < 0.34 ? hubBright : hubDark, spokeFrac < 0.34);
  });
}

function drawTaillight(P: KartPal, cx: number, cy: number, cz: number, hx: number, hy: number): void {
  drawSolid(box(cx, cy, cz, hx, hy, 0.018), () => {
    // Hot core with a crisp red rim
    const ex = Math.abs(hPx - cx) / hx;
    const ey = Math.abs(hPy - cy) / hy;
    return ex < 0.45 && ey < 0.5 ? P.tailHot : P.tail;
  }, MAT_GLOW);
}

function drawHeadlight(P: KartPal, cx: number, cy: number, cz: number, hx: number, hy: number): void {
  drawSolid(box(cx, cy, cz, hx, hy, 0.018), glow(P.head), MAT_GLOW);
}

/** Exhaust tip pointing rearward: chrome sleeve + dark bore + hot orange inner ring. */
function drawExhaustTip(P: KartPal, cx: number, cy: number, cz: number, r: number, len: number): void {
  drawSolid(cylZ(cx, cy, cz, r, r, len), () => {
    if (hFace === 1) {
      const rho = Math.hypot(hPx - cx, hPy - cy) / r;
      if (rho < 0.42) return P.dark;
      if (rho < 0.7) return P.flame;
    }
    return shade(P.chrome, true);
  });
}

// ============================================================================
// CHASSIS ARCHETYPES
// Kart-local: +x right, +y up, +z forward, ground y = 0. Each returns the driver
// seat hip anchor + steering wheel grip point.
// ============================================================================

interface DriverMount {
  seatY: number;
  seatZ: number;
  gripY: number;
  gripZ: number;
  /** extra lean-back of the torso (F1 reclined) */
  recline: number;
}

function stripePaint(base: Rgb, stripe: Rgb, halfW: number, gloss = true): Painter {
  return () => shade(Math.abs(hPx) < halfW && hNy > 0.2 ? stripe : base, gloss);
}

function drawSteering(P: KartPal, m: DriverMount, colBaseY: number, colBaseZ: number): void {
  drawCapsule(0, colBaseY, colBaseZ, 0, m.gripY - 0.02, m.gripZ + 0.04, 0.035, flat(P.metal));
  drawSolid(ellipsoid(0, m.gripY, m.gripZ + 0.03, 0.17, 0.12, 0.035), flat(scaleRgb(P.wheel, 1.3, 12)));
}

function buildPipeFrame(P: KartPal, frame: 0 | 1, kit: number, vib: number): DriverMount {
  const rz = -0.58, fz = 0.66;
  drawWheel(P, -0.66, 0.33, rz, 0.33, 0.14, frame);
  drawWheel(P, 0.66, 0.33, rz, 0.33, 0.14, frame);
  drawWheel(P, -0.6, 0.26, fz, 0.26, 0.11, frame);
  drawWheel(P, 0.6, 0.26, fz, 0.26, 0.11, frame);

  const y = vib;
  // Axles
  drawCapsule(-0.6, 0.33, rz, 0.6, 0.33, rz, 0.045, flat(P.metal));
  drawCapsule(-0.55, 0.26, fz, 0.55, 0.26, fz, 0.04, flat(P.metal));
  // Floor pan + tubular perimeter frame
  drawSolid(box(0, 0.19 + y, 0.02, 0.4, 0.035, 0.7), flat(scaleRgb(P.seat, 0.9)));
  const rail = flat(P.chrome, true);
  drawTube([[-0.44, 0.24 + y, -0.74], [-0.44, 0.24 + y, 0.5], [-0.2, 0.24 + y, 0.86], [0.2, 0.24 + y, 0.86], [0.44, 0.24 + y, 0.5], [0.44, 0.24 + y, -0.74]], 0.042, rail);
  // Side nerf bars between wheels (trim)
  drawTube([[-0.46, 0.25 + y, -0.3], [-0.62, 0.27 + y, -0.12], [-0.62, 0.27 + y, 0.28], [-0.46, 0.25 + y, 0.44]], 0.042, flat(P.trim, true));
  drawTube([[0.46, 0.25 + y, -0.3], [0.62, 0.27 + y, -0.12], [0.62, 0.27 + y, 0.28], [0.46, 0.25 + y, 0.44]], 0.042, flat(P.trim, true));
  // Low front nose fairing with number-board chamfer
  drawSolid(cut(box(0, 0.3 + y, 0.8, 0.36, 0.09, 0.14), 0, 0.7, 0.7, 0, 0.36 + y, 0.9), stripePaint(P.primary, P.trim, 0.09));
  // Upright knee fairing / number panel
  drawSolid(cut(box(0, 0.42 + y, 0.48, 0.27, 0.14, 0.05), 0, 0.5, 0.86, 0, 0.5 + y, 0.5), () => {
    const onPanel = hFace === 4 || hNz > 0.5;
    if (onPanel && Math.hypot(hPx, hPy - (0.42 + y)) < 0.1) return shade(P.trim);
    return shade(P.primary, true);
  });
  // Side pods
  drawSolid(cut(box(-0.47, 0.32 + y, -0.04, 0.1, 0.09, 0.28), -0.6, 0.8, 0, -0.5, 0.38 + y, 0), flat(P.secondary, true));
  drawSolid(cut(box(0.47, 0.32 + y, -0.04, 0.1, 0.09, 0.28), 0.6, 0.8, 0, 0.5, 0.38 + y, 0), flat(P.secondary, true));
  // High-back bucket seat with body-colour shell + trim headrest stripe (reads from the chase cam)
  drawSolid(box(0, 0.5 + y, -0.36, 0.22, 0.24, 0.06), () => {
    if (hFace === 5 || hFace === 0 || hFace === 1) {
      return shade(Math.abs(hPx) < 0.05 ? P.trim : P.primary, true);
    }
    return shade(P.seat);
  });
  drawSolid(box(0, 0.3 + y, -0.24, 0.22, 0.06, 0.14), flat(P.seat));
  // Exposed engine (right) with cooling fins + upswept pipe
  drawSolid(box(0.24, 0.38 + y, -0.6, 0.14, 0.13, 0.13), () => {
    const fin = Math.floor((hPy - y) * 40) & 1;
    return shade(fin ? P.metal : scaleRgb(P.metal, 1.3, 14));
  });
  drawSolid(box(0.24, 0.54 + y, -0.6, 0.08, 0.04, 0.08), flat(P.secondary, true));
  drawTube([[0.34, 0.4 + y, -0.66], [0.4, 0.42 + y, -0.84], [0.4, 0.52 + y, -0.94]], 0.05, flat(P.chrome, true));
  drawExhaustTip(P, 0.4, 0.55 + y, -0.98, 0.055, 0.04);
  // Fuel tank (left)
  drawSolid(ellipsoid(-0.24, 0.36 + y, -0.6, 0.12, 0.11, 0.13), flat(P.primary, true));
  // Rear bumper hoop + plate with taillights
  drawTube([[-0.36, 0.24 + y, -0.74], [-0.46, 0.27 + y, -0.9], [0.46, 0.27 + y, -0.9], [0.36, 0.24 + y, -0.74]], 0.042, rail);
  drawSolid(cut(box(0, 0.36 + y, -0.86, 0.3, 0.09, 0.04), 0, 0.6, -0.8, 0, 0.42 + y, -0.88), stripePaint(P.primary, P.trim, 0.06));
  drawTaillight(P, -0.2, 0.34 + y, -0.905, 0.06, 0.035);
  drawTaillight(P, 0.2, 0.34 + y, -0.905, 0.06, 0.035);

  if (kit >= 1) {
    // Champion kit: compact rear wing on chrome struts
    drawCapsule(-0.26, 0.4 + y, -0.78, -0.26, 0.86 + y, -0.82, 0.03, flat(P.metal));
    drawCapsule(0.26, 0.4 + y, -0.78, 0.26, 0.86 + y, -0.82, 0.03, flat(P.metal));
    drawSolid(cut(box(0, 0.9 + y, -0.84, 0.48, 0.035, 0.1), 0, 0.6, -0.8, 0, 0.93 + y, -0.92), stripePaint(P.secondary, P.trim, 0.12));
    drawSolid(box(-0.49, 0.88 + y, -0.84, 0.02, 0.08, 0.12), flat(P.primary));
    drawSolid(box(0.49, 0.88 + y, -0.84, 0.02, 0.08, 0.12), flat(P.primary));
  }

  const m: DriverMount = { seatY: 0.36 + y, seatZ: -0.2, gripY: 0.66 + y, gripZ: 0.2, recline: 0 };
  drawSteering(P, m, 0.3 + y, 0.46);
  return m;
}

function buildOpenWheel(P: KartPal, frame: 0 | 1, kit: number, vib: number): DriverMount {
  const rz = -0.62, fz = 0.72;
  const y = vib;
  drawWheel(P, -0.7, 0.36, rz, 0.36, 0.17, frame);
  drawWheel(P, 0.7, 0.36, rz, 0.36, 0.17, frame);
  drawWheel(P, -0.64, 0.28, fz, 0.28, 0.13, frame);
  drawWheel(P, 0.64, 0.28, fz, 0.28, 0.13, frame);
  // Suspension wishbones
  const arm = flat(P.dark);
  for (const sx of [-1, 1]) {
    drawCapsule(sx * 0.2, 0.3 + y, fz - 0.06, sx * 0.54, 0.3, fz, 0.025, arm);
    drawCapsule(sx * 0.2, 0.36 + y, fz + 0.06, sx * 0.54, 0.34, fz, 0.025, arm);
    drawCapsule(sx * 0.26, 0.34 + y, rz + 0.08, sx * 0.56, 0.38, rz, 0.03, arm);
  }
  // Monocoque tub
  drawSolid(cut(cut(box(0, 0.32 + y, -0.02, 0.22, 0.12, 0.58), -0.8, 0.6, 0, -0.18, 0.4 + y, 0), 0.8, 0.6, 0, 0.18, 0.4 + y, 0), stripePaint(P.primary, P.trim, 0.06));
  // Pointed nose cone
  const nose = box(0, 0.27 + y, 0.84, 0.15, 0.08, 0.3);
  cut(nose, 0, 0.5, 0.86, 0, 0.3 + y, 1.06);
  cut(nose, 0.9, 0, 0.42, 0.1, 0, 1.0);
  cut(nose, -0.9, 0, 0.42, -0.1, 0, 1.0);
  drawSolid(nose, stripePaint(P.primary, P.trim, 0.05));
  // Front wing + endplates
  drawSolid(cut(box(0, 0.1, 1.12, 0.6, 0.025, 0.1), 0, 0.5, 0.86, 0, 0.11, 1.18), flat(P.secondary, true));
  drawSolid(box(-0.6, 0.15, 1.12, 0.02, 0.06, 0.11), flat(P.trim));
  drawSolid(box(0.6, 0.15, 1.12, 0.02, 0.06, 0.11), flat(P.trim));
  // Side pods with dark intakes
  for (const sx of [-1, 1]) {
    drawSolid(cut(box(sx * 0.34, 0.27 + y, -0.14, 0.12, 0.1, 0.3), sx * 0.7, 0.7, 0, sx * 0.4, 0.33 + y, 0), () =>
      hFace === 4 ? shade(P.dark) : shade(P.primary, true)
    );
  }
  // Engine cover + airbox above the driver's shoulders
  drawSolid(cut(box(0, 0.44 + y, -0.56, 0.17, 0.13, 0.22), 0, 0.6, -0.8, 0, 0.5 + y, -0.74), stripePaint(P.primary, P.trim, 0.05));
  drawSolid(cut(box(0, 0.68 + y, -0.44, 0.1, 0.12, 0.12), 0, 0.5, 0.86, 0, 0.78 + y, -0.36), () =>
    hFace === 4 ? shade(P.dark) : shade(P.secondary, true)
  );
  if (kit >= 1) {
    // Shark fin engine cover
    drawSolid(cut(box(0, 0.72 + y, -0.7, 0.02, 0.16, 0.2), 0, 0.6, 0.8, 0, 0.84 + y, -0.56), flat(P.trim));
  }
  // Rear wing (big & high) on struts
  drawCapsule(-0.14, 0.44 + y, -0.82, -0.14, 0.94 + y, -0.86, 0.03, flat(P.metal));
  drawCapsule(0.14, 0.44 + y, -0.82, 0.14, 0.94 + y, -0.86, 0.03, flat(P.metal));
  drawSolid(cut(box(0, 0.98 + y, -0.88, 0.6, 0.035, 0.11), 0, 0.6, -0.8, 0, 1.0 + y, -0.96), stripePaint(P.secondary, P.trim, 0.14));
  if (kit >= 1) {
    drawSolid(box(0, 1.08 + y, -0.94, 0.56, 0.02, 0.06), flat(P.primary, true));
  }
  drawSolid(box(-0.61, 0.94 + y, -0.88, 0.02, 0.14, 0.14), flat(P.primary));
  drawSolid(box(0.61, 0.94 + y, -0.88, 0.02, 0.14, 0.14), flat(P.primary));
  // Diffuser + rain light + central exhaust
  drawSolid(cut(box(0, 0.16, -0.8, 0.3, 0.06, 0.1), 0, -0.6, -0.8, 0, 0.12, -0.88), flat(P.dark));
  drawTaillight(P, 0, 0.3 + y, -0.905, 0.07, 0.035);
  drawExhaustTip(P, 0, 0.46 + y, -0.84, 0.055, 0.06);

  const m: DriverMount = { seatY: 0.3 + y, seatZ: -0.12, gripY: 0.56 + y, gripZ: 0.18, recline: 0.06 };
  drawSteering(P, m, 0.4 + y, 0.4);
  return m;
}

function buildMonsterBuggy(P: KartPal, frame: 0 | 1, kit: number, vib: number): DriverMount {
  const rz = -0.6, fz = 0.66;
  const y = vib;
  drawWheel(P, -0.72, 0.44, rz, 0.44, 0.19, frame, true);
  drawWheel(P, 0.72, 0.44, rz, 0.44, 0.19, frame, true);
  drawWheel(P, -0.68, 0.4, fz, 0.4, 0.17, frame, true);
  drawWheel(P, 0.68, 0.4, fz, 0.4, 0.17, frame, true);
  // Long-travel suspension arms + coil-overs
  for (const sx of [-1, 1]) {
    drawCapsule(sx * 0.3, 0.52 + y, rz + 0.1, sx * 0.6, 0.44, rz, 0.04, flat(P.metal));
    drawCapsule(sx * 0.3, 0.52 + y, fz - 0.1, sx * 0.56, 0.4, fz, 0.04, flat(P.metal));
    drawCapsule(sx * 0.36, 0.78 + y, rz + 0.06, sx * 0.56, 0.5, rz, 0.05, flat(P.trim, true));
  }
  // Tub with skid-plate chamfers
  const tub = box(0, 0.6 + y, 0, 0.4, 0.13, 0.64);
  cut(tub, 0, -0.6, 0.8, 0, 0.5 + y, 0.6);
  cut(tub, 0, -0.6, -0.8, 0, 0.5 + y, -0.6);
  drawSolid(tub, stripePaint(P.primary, P.trim, 0.08));
  drawSolid(cut(box(0, 0.47 + y, 0.02, 0.3, 0.03, 0.5), 0, -0.4, 0.9, 0, 0.45 + y, 0.5), flat(P.metal));
  // Bull bar
  const bar = flat(P.chrome, true);
  drawTube([[-0.3, 0.52 + y, 0.66], [-0.3, 0.84 + y, 0.72], [0.3, 0.84 + y, 0.72], [0.3, 0.52 + y, 0.66]], 0.045, bar);
  drawCapsule(-0.3, 0.66 + y, 0.7, 0.3, 0.66 + y, 0.7, 0.04, bar);
  drawHeadlight(P, -0.17, 0.6 + y, 0.65, 0.07, 0.04);
  drawHeadlight(P, 0.17, 0.6 + y, 0.65, 0.07, 0.04);
  // Roll cage: rear hoop behind the seat, A-pillars, side rails
  const cage = flat(P.trim, true);
  drawTube([[-0.38, 0.7 + y, -0.46], [-0.36, 1.16 + y, -0.44], [0.36, 1.16 + y, -0.44], [0.38, 0.7 + y, -0.46]], 0.05, cage);
  drawTube([[-0.36, 0.72 + y, 0.4], [-0.36, 1.12 + y, 0.08], [-0.36, 1.16 + y, -0.44]], 0.045, cage);
  drawTube([[0.36, 0.72 + y, 0.4], [0.36, 1.12 + y, 0.08], [0.36, 1.16 + y, -0.44]], 0.045, cage);
  // Light pod on the rear hoop (faces forward)
  drawSolid(box(0, 1.24 + y, -0.44, 0.26 + kit * 0.06, 0.05, 0.04), (() => {
    const housing = flat(P.dark);
    return () => (hFace === 4 && (Math.floor((hPx + 0.4) * 12) & 1) === 0 ? P.head : housing());
  })());
  // Rear engine block, intake scoop, twin vertical stacks
  drawSolid(cut(box(0, 0.82 + y, -0.66, 0.26, 0.14, 0.16), 0, 0.6, -0.8, 0, 0.92 + y, -0.78), () => {
    // Body-colour engine cowl with a trim stripe; finned metal only on the flanks
    if (Math.abs(hNx) > 0.7) {
      const fin = Math.floor((hPy - y) * 36) & 1;
      return shade(fin ? P.metal : scaleRgb(P.metal, 1.3, 14));
    }
    return shade(Math.abs(hPx) < 0.05 ? P.trim : P.primary, true);
  });
  drawSolid(cut(box(0, 1.0 + y, -0.62, 0.11, 0.06, 0.1), 0, 0.5, 0.86, 0, 1.04 + y, -0.56), flat(P.chrome, true));
  for (const sx of [-1, 1]) {
    drawCapsule(sx * 0.2, 0.8 + y, -0.82, sx * 0.22, 1.16 + y, -0.84, 0.05, flat(P.chrome, true));
    drawSolid(cylY(sx * 0.22, 1.2 + y, -0.84, 0.055, 0.03), () => (hFace === 0 ? P.dark : shade(P.dark)));
  }
  // Rear bumper + taillights
  drawCapsule(-0.42, 0.5 + y, -0.72, 0.42, 0.5 + y, -0.72, 0.045, bar);
  drawTaillight(P, -0.3, 0.64 + y, -0.645, 0.06, 0.04);
  drawTaillight(P, 0.3, 0.64 + y, -0.645, 0.06, 0.04);
  // Seat
  drawSolid(box(0, 0.86 + y, -0.32, 0.22, 0.2, 0.06), flat(P.seat));

  const m: DriverMount = { seatY: 0.66 + y, seatZ: -0.16, gripY: 0.98 + y, gripZ: 0.2, recline: 0 };
  drawSteering(P, m, 0.7 + y, 0.42);
  return m;
}

function buildWedgeGT(P: KartPal, frame: 0 | 1, kit: number, vib: number): DriverMount {
  const rz = -0.58, fz = 0.68;
  const y = vib;
  drawWheel(P, -0.62, 0.33, rz, 0.33, 0.16, frame);
  drawWheel(P, 0.62, 0.33, rz, 0.33, 0.16, frame);
  drawWheel(P, -0.58, 0.28, fz, 0.28, 0.13, frame);
  drawWheel(P, 0.58, 0.28, fz, 0.28, 0.13, frame);
  // Wedge body: sloped hood, tumblehome sides, chamfered chin
  const body = box(0, 0.37 + y, 0, 0.5, 0.21, 0.9);
  cut(body, 0, 0.963, 0.268, 0, 0.22 + y, 0.92);
  cut(body, 0.94, 0.34, 0, 0.5, 0.4 + y, 0);
  cut(body, -0.94, 0.34, 0, -0.5, 0.4 + y, 0);
  cut(body, 0, -0.6, 0.8, 0, 0.2 + y, 0.88);
  cut(body, 0, 0.6, -0.8, 0, 0.54 + y, -0.82);
  drawSolid(body, () => {
    const side = Math.abs(hNx) > 0.7;
    if (side && hPz > -0.5 && hPz < -0.12 && hPy < 0.46 + y && hPy > 0.26 + y) {
      // Dark side intake slats
      return (Math.floor((hPy - y) * 30) & 1) === 0 ? P.dark : shade(scaleRgb(P.dark, 1.6, 10));
    }
    if (side && Math.abs(hPy - (0.36 + y)) < 0.03) return shade(P.trim, true); // side pinstripe
    if (hNy > 0.4 && Math.abs(hPx) < 0.07) return shade(P.trim, true);
    if (hNy > 0.4 && Math.abs(hPx) > 0.11 && Math.abs(hPx) < 0.15) return shade(P.secondary, true);
    return shade(P.primary, true);
  });
  // Wheel-arch flares
  for (const sx of [-1, 1]) {
    drawSolid(cut(ellipsoid(sx * 0.56, 0.36 + y, rz, 0.14, 0.3, 0.42), 0, -1, 0, 0, 0.4 + y, 0), flat(P.primary, true));
    drawSolid(cut(ellipsoid(sx * 0.53, 0.3 + y, fz, 0.12, 0.26, 0.36), 0, -1, 0, 0, 0.34 + y, 0), flat(P.primary, true));
  }
  // Windscreen frame (low, dark tint) in front of the driver
  drawSolid(cut(box(0, 0.58 + y, 0.22, 0.3, 0.06, 0.05), 0, 0.6, 0.8, 0, 0.62 + y, 0.26), () => shade(scaleRgb(P.visor, 0.55), true));
  if (kit >= 1) {
    drawSolid(cut(box(0, 0.47 + y, 0.5, 0.12, 0.05, 0.16), 0, 0.5, 0.86, 0, 0.5 + y, 0.62), () => (hFace === 4 ? P.dark : shade(P.secondary, true)));
  }
  // Big rear spoiler
  drawSolid(box(-0.34, 0.7 + y, -0.8, 0.035, 0.13, 0.06), flat(P.secondary));
  drawSolid(box(0.34, 0.7 + y, -0.8, 0.035, 0.13, 0.06), flat(P.secondary));
  drawSolid(cut(box(0, 0.86 + y, -0.82, 0.56, 0.035, 0.13), 0, 0.6, -0.8, 0, 0.88 + y, -0.92), stripePaint(P.secondary, P.trim, 0.1));
  drawSolid(box(-0.57, 0.84 + y, -0.82, 0.02, 0.08, 0.14), flat(P.trim));
  drawSolid(box(0.57, 0.84 + y, -0.82, 0.02, 0.08, 0.14), flat(P.trim));
  // Full-width taillight bar with dark center badge
  drawSolid(box(0, 0.44 + y, -0.905, 0.44, 0.04, 0.015), () => {
    if (Math.abs(hPx) < 0.07) return P.dark;
    return Math.abs(hPx) > 0.3 ? P.tailHot : P.tail;
  }, MAT_GLOW);
  // Low twin exhausts under the bumper (small, wide-set)
  drawExhaustTip(P, -0.3, 0.22 + y, -0.9, 0.045, 0.04);
  drawExhaustTip(P, 0.3, 0.22 + y, -0.9, 0.045, 0.04);
  // Pop-up style headlight slits
  drawHeadlight(P, -0.3, 0.27 + y, 0.9, 0.1, 0.025);
  drawHeadlight(P, 0.3, 0.27 + y, 0.9, 0.1, 0.025);

  return { seatY: 0.36 + y, seatZ: -0.2, gripY: 0.66 + y, gripZ: 0.14, recline: 0.03 };
}

function buildHoverPod(P: KartPal, frame: 0 | 1, kit: number, vib: number): DriverMount {
  const rz = -0.55, fz = 0.6;
  const y = vib + (frame === 1 ? 0.015 : 0);
  drawWheel(P, -0.58, 0.22, rz, 0.22, 0.1, frame);
  drawWheel(P, 0.58, 0.22, rz, 0.22, 0.1, frame);
  drawWheel(P, -0.54, 0.2, fz, 0.2, 0.09, frame);
  drawWheel(P, 0.54, 0.2, fz, 0.2, 0.09, frame);
  // Pontoon skirts with glowing underlights
  for (const sx of [-1, 1]) {
    drawSolid(ellipsoid(sx * 0.58, 0.3 + y, 0.02, 0.15, 0.12, 0.86), () =>
      hNy < -0.35 ? P.visor : shade(P.secondary, true)
    );
    drawTaillight(P, sx * 0.58, 0.32 + y, -0.83, 0.05, 0.04);
    if (kit >= 1) {
      drawSolid(cut(box(sx * 0.76, 0.42 + y, -0.42, 0.12, 0.02, 0.2), 0, 0.3, -0.95, 0, 0.42, -0.58), flat(P.trim, true));
    }
  }
  // Main pod hull with chrome belt line
  drawSolid(ellipsoid(0, 0.5 + y, 0.02, 0.46, 0.29, 0.98), () => {
    if (Math.abs(hPy - (0.46 + y)) < 0.035) return shade(P.chrome, true);
    if (hNy > 0.5 && Math.abs(hPx) < 0.06 && hPz > 0.2) return shade(P.trim, true);
    return shade(P.primary, true);
  });
  // Nose sensor light
  drawSolid(ellipsoid(0, 0.48 + y, 0.99, 0.06, 0.05, 0.04), glow(P.visor), MAT_GLOW);
  // Wrap-around windscreen
  drawSolid(cut(box(0, 0.82 + y, 0.34, 0.24, 0.07, 0.03), 0, 0.5, 0.86, 0, 0.86 + y, 0.36), () => shade(scaleRgb(P.visor, 0.7), true));
  // Tail fin
  const fin = box(0, 0.94 + y, -0.66, 0.03, 0.24, 0.18);
  cut(fin, 0, 0.6, 0.8, 0, 1.0 + y, -0.56);
  drawSolid(fin, stripePaint(P.trim, P.secondary, 0.0));
  // Single wide oval thruster (glow core pulses on the flicker frame)
  drawSolid(cylZ(0, 0.5 + y, -0.92, 0.26, 0.15, 0.07), () => {
    if (hFace === 1) {
      const rho = Math.hypot((hPx) / 0.26, (hPy - (0.5 + y)) / 0.15);
      if (rho < 0.42) return frame === 0 ? { r: 255, g: 255, b: 255 } : P.visor;
      if (rho < 0.74) return frame === 0 ? P.visor : mixRgb(P.visor, { r: 255, g: 255, b: 255 }, 0.5);
      return shade(P.metal);
    }
    return shade(P.chrome, true);
  });
  // Whip antenna with glowing tip
  drawCapsule(0.32, 0.72 + y, -0.52, 0.38, 1.24 + y, -0.68, 0.022, flat(P.metal));
  drawSolid(ellipsoid(0.38, 1.27 + y, -0.68, 0.05, 0.05, 0.05), glow(P.trim), MAT_GLOW);

  return { seatY: 0.5 + y, seatZ: -0.16, gripY: 0.8 + y, gripZ: 0.18, recline: 0 };
}

function buildHeavyCruiser(P: KartPal, frame: 0 | 1, kit: number, vib: number): DriverMount {
  const rz = -0.64, fz = 0.74;
  const y = vib;
  drawWheel(P, -0.7, 0.4, rz, 0.4, 0.18, frame);
  drawWheel(P, 0.7, 0.4, rz, 0.4, 0.18, frame);
  drawWheel(P, -0.66, 0.33, fz, 0.33, 0.15, frame);
  drawWheel(P, 0.66, 0.33, fz, 0.33, 0.15, frame);
  // Long lower body with chamfered hood/deck
  const body = box(0, 0.38 + y, 0.04, 0.5, 0.17, 0.98);
  cut(body, 0, 0.7, 0.7, 0, 0.5 + y, 0.94);
  cut(body, 0, 0.7, -0.7, 0, 0.5 + y, -0.86);
  drawSolid(body, () => {
    if (Math.abs(hNx) > 0.7 && Math.abs(hPy - (0.4 + y)) < 0.035) return shade(P.chrome, true);
    if (hNy > 0.4 && Math.abs(hPx) < 0.05 && hPz > 0.2) return shade(P.trim, true);
    return shade(P.primary, true);
  });
  // Bulging fenders over every wheel
  for (const sx of [-1, 1]) {
    drawSolid(cut(ellipsoid(sx * 0.68, 0.42 + y, rz, 0.23, 0.48, 0.5), 0, -1, 0, 0, 0.44 + y, 0), flat(P.secondary, true));
    drawSolid(cut(ellipsoid(sx * 0.64, 0.36 + y, fz, 0.2, 0.4, 0.42), 0, -1, 0, 0, 0.38 + y, 0), flat(P.secondary, true));
    // Fender headlights
    drawSolid(ellipsoid(sx * 0.64, 0.66 + y, fz + 0.3, 0.075, 0.07, 0.05), glow(P.head), MAT_GLOW);
  }
  // Chrome waterfall grille + bumpers
  drawSolid(box(0, 0.42 + y, 1.03, 0.3, 0.12, 0.02), () =>
    hFace === 4 && (Math.floor((hPx + 0.3) / 0.06) & 1) === 1 ? P.dark : shade(P.chrome, true)
  );
  drawCapsule(-0.54, 0.24 + y, 1.04, 0.54, 0.24 + y, 1.04, 0.06, flat(P.chrome, true));
  drawCapsule(-0.54, 0.26 + y, -0.96, 0.54, 0.26 + y, -0.96, 0.06, flat(P.chrome, true));
  // Hood ornament
  drawSolid(spike(0, 0.55 + y, 0.82, 0, 0.66 + y, 0.94, 0.04), flat(P.gold, true));
  // Tuck-and-roll bench seat
  drawSolid(box(0, 0.66 + y, -0.32, 0.36, 0.18, 0.08), () => shade((Math.floor((hPx + 0.4) * 14) & 1) === 0 ? P.seat : scaleRgb(P.seat, 1.3, 12)));
  // Twin tall chrome stacks
  for (const sx of [-1, 1]) {
    drawCapsule(sx * 0.4, 0.52 + y, -0.52, sx * 0.42, 1.28 + y, -0.58, 0.065, flat(P.chrome, true));
    drawSolid(cylY(sx * 0.42, 1.32 + y, -0.58, 0.07, 0.03), () => (hFace === 0 ? P.dark : shade(P.metal)));
    // Tail fins + tall vertical taillights
    drawSolid(cut(box(sx * 0.46, 0.64 + y, -0.76, 0.03, 0.12, 0.16), 0, 0.6, 0.8, 0, 0.74 + y, -0.66), flat(P.secondary, true));
    drawTaillight(P, sx * 0.44, 0.44 + y, -0.935, 0.05, 0.08);
  }
  if (kit >= 1) {
    // Side pipes running the length of the body
    for (const sx of [-1, 1]) {
      drawCapsule(sx * 0.56, 0.2 + y, -0.42, sx * 0.56, 0.2 + y, 0.46, 0.05, flat(P.chrome, true));
    }
  }

  const m: DriverMount = { seatY: 0.54 + y, seatZ: -0.14, gripY: 0.86 + y, gripZ: 0.24, recline: 0.02 };
  drawSteering(P, m, 0.5 + y, 0.5);
  return m;
}

// ============================================================================
// DRIVER + HEADGEAR
// ============================================================================

function facePainter(P: KartPal, hx: number, hy: number, hz: number, r: number): Painter {
  const eye: Rgb = { r: 26, g: 16, b: 40 };
  return () => {
    const dx = (hPx - hx) / r;
    const dy = (hPy - hy) / r;
    const dz = (hPz - hz) / r;
    if (dz > 0.6 && Math.abs(Math.abs(dx) - 0.34) < 0.11 && dy > -0.06 && dy < 0.26) return eye;
    return shade(P.skin);
  };
}

/** Hair cap that leaves the face open (forehead cut). */
function hairCap(hx: number, hy: number, hz: number, r: number, frontCut = 0.16): Solid {
  const s = ellipsoid(hx, hy + 0.04, hz - 0.02, r * 1.08, r * 0.96, r * 1.08);
  cut(s, 0, -0.55, 0.84, hx, hy + 0.06, hz + frontCut);
  cut(s, 0, -1, 0, hx, hy - r * 0.45, hz);
  return s;
}

function drawHeadgear(P: KartPal, look: KartLook, hx: number, hy: number, hz: number, frame: 0 | 1): void {
  const r = 0.28;
  const head = (): void => {
    drawSolid(ellipsoid(hx, hy, hz, r, r * 0.98, r), facePainter(P, hx, hy, hz, r));
    drawSolid(ellipsoid(hx - r * 0.98, hy - 0.02, hz, 0.05, 0.08, 0.06), flat(P.skin));
    drawSolid(ellipsoid(hx + r * 0.98, hy - 0.02, hz, 0.05, 0.08, 0.06), flat(P.skin));
  };
  const flutter = frame === 0 ? 0 : 1;

  switch (look.headgear) {
    case 'visorHelmet': {
      const hr = 0.34;
      drawSolid(ellipsoid(hx, hy, hz, hr, hr * 0.97, hr * 1.02), () => {
        const dx = (hPx - hx) / hr, dy = (hPy - hy) / hr, dz = (hPz - hz) / hr;
        if (dz > 0.38 && dy > -0.4 && dy < 0.34) {
          if (dx < -0.08 && dx > -0.42 && dy > 0.1) return { r: 255, g: 255, b: 255 };
          return shade(P.visor, true);
        }
        if (Math.abs(dx) < 0.17 && dy > -0.1) return shade(P.trim, true);
        if (dy < -0.7) return shade(P.trim);
        return shade(P.helmet, true);
      });
      break;
    }
    case 'hornedHelmet': {
      const hr = 0.35;
      drawSolid(ellipsoid(hx, hy, hz, hr, hr, hr * 1.02), () => {
        const dx = (hPx - hx) / hr, dy = (hPy - hy) / hr, dz = (hPz - hz) / hr;
        if (dz > 0.5 && ((Math.abs(dy - 0.04) < 0.1 && Math.abs(dx) < 0.56) || (Math.abs(dx) < 0.1 && dy < 0.04 && dy > -0.5))) {
          return P.visor;
        }
        return shade(P.helmet, true);
      });
      // Crest ridge + curved horns
      drawSolid(box(hx, hy + 0.32, hz - 0.02, 0.03, 0.05, 0.24), flat(P.trim, true));
      const bone = mixRgb({ r: 244, g: 236, b: 210 }, P.trim, 0.18);
      for (const sx of [-1, 1]) {
        drawCapsule(hx + sx * 0.28, hy + 0.1, hz, hx + sx * 0.46, hy + 0.22, hz - 0.02, 0.07, flat(bone, true));
        drawCapsule(hx + sx * 0.46, hy + 0.22, hz - 0.02, hx + sx * 0.52, hy + 0.44, hz - 0.06, 0.05, flat(bone, true));
        drawSolid(spike(hx + sx * 0.52, hy + 0.44, hz - 0.06, hx + sx * 0.5, hy + 0.6, hz - 0.1, 0.04), flat(bone, true));
      }
      break;
    }
    case 'gogglesScarf': {
      head();
      // Leather aviator cap with ear flaps
      const cap = ellipsoid(hx, hy + 0.03, hz - 0.01, r * 1.1, r * 1.02, r * 1.1);
      cut(cap, 0, -0.5, 0.86, hx, hy + 0.12, hz + 0.18);
      drawSolid(cap, () => {
        const dy = (hPy - hy) / r;
        return shade(Math.abs(dy - 0.42) < 0.13 ? P.seat : P.helmet, true);
      });
      for (const sx of [-1, 1]) {
        drawSolid(ellipsoid(hx + sx * 0.27, hy - 0.1, hz - 0.02, 0.06, 0.13, 0.1), flat(P.helmet));
        // Goggle lenses pushed onto the forehead strap
        drawSolid(ellipsoid(hx + sx * 0.12, hy + 0.13, hz + 0.25, 0.085, 0.075, 0.06), () =>
          hNz > 0.55 ? shade(P.visor, true) : shade(P.trim)
        );
      }
      // Scarf knot + two streaming tails (flutter on the flicker frame)
      const scarf = flat(P.trim, true);
      const scarf2 = flat(scaleRgb(P.trim, 0.82), true);
      drawSolid(ellipsoid(hx, hy - 0.3, hz - 0.02, 0.2, 0.07, 0.18), scarf);
      drawTube([[hx - 0.06, hy - 0.3, hz - 0.18], [hx - 0.1 - flutter * 0.04, hy - 0.26, hz - 0.42], [hx - 0.06 + flutter * 0.06, hy - 0.2 - flutter * 0.04, hz - 0.66]], 0.055, scarf);
      drawTube([[hx + 0.06, hy - 0.32, hz - 0.18], [hx + 0.14 + flutter * 0.03, hy - 0.32, hz - 0.38], [hx + 0.1 - flutter * 0.05, hy - 0.28 + flutter * 0.04, hz - 0.56]], 0.05, scarf2);
      break;
    }
    case 'backwardsCap': {
      head();
      // Short hair visible under the cap at the sides/back
      drawSolid(cut(hairCap(hx, hy - 0.02, hz, r, 0.06), 0, 1, 0, hx, hy + 0.04, hz), flat(P.hair));
      const dome = ellipsoid(hx, hy + 0.05, hz, r * 1.1, r * 0.98, r * 1.1);
      cut(dome, 0, -1, 0, hx, hy + 0.04, hz);
      drawSolid(dome, () => {
        const dz = (hPz - hz) / r;
        if (dz > 0.55 && Math.abs(hPx - hx) < 0.09 && hPy < hy + 0.22) return shade(P.trim, true);
        return shade(P.helmet, true);
      });
      // Brim pointing backward + snapback strap + top button
      drawSolid(cut(box(hx, hy + 0.06, hz - 0.38, 0.17, 0.022, 0.12), 0, 0.4, -0.92, hx, hy + 0.07, hz - 0.46), flat(P.trim, true));
      drawSolid(box(hx, hy + 0.11, hz - 0.29, 0.1, 0.03, 0.02), flat(P.dark));
      drawSolid(ellipsoid(hx, hy + 0.32, hz, 0.04, 0.03, 0.04), flat(P.trim));
      break;
    }
    case 'spikyHair': {
      head();
      drawSolid(hairCap(hx, hy, hz, r), flat(P.hair, true));
      const spikes: number[][] = [
        [0, 1, -0.2], [-0.62, 0.72, -0.2], [0.62, 0.72, -0.2], [0, 0.42, -0.9],
        [-0.5, 0.38, -0.76], [0.5, 0.38, -0.76], [0, 0.8, 0.6], [-0.36, 0.86, 0.36], [0.36, 0.86, 0.36],
      ];
      for (const d of spikes) {
        const l = Math.hypot(d[0], d[1], d[2]);
        const ux = d[0] / l, uy = d[1] / l, uz = d[2] / l;
        const reach = uz > 0.3 ? 0.44 : 0.56;
        drawSolid(
          spike(hx + ux * 0.2, hy + 0.04 + uy * 0.2, hz + uz * 0.2, hx + ux * reach, hy + 0.04 + uy * reach, hz + uz * reach, 0.09),
          flat(P.hair, true)
        );
      }
      break;
    }
    case 'shades': {
      head();
      drawSolid(hairCap(hx, hy, hz, r, 0.12), flat(P.hair, true));
      // Pompadour roll
      drawSolid(ellipsoid(hx, hy + 0.25, hz + 0.1, 0.2, 0.12, 0.18), flat(P.hair, true));
      // Wrap shades with a glint
      drawSolid(box(hx, hy + 0.03, hz + 0.26, 0.25, 0.055, 0.03), () => {
        const lx = hPx - hx;
        if (hFace === 4 && lx < -0.12 && lx > -0.2 && hPy > hy + 0.04) return { r: 255, g: 255, b: 255 };
        return shade({ r: 22, g: 18, b: 34 }, true);
      });
      for (const sx of [-1, 1]) drawSolid(box(hx + sx * 0.27, hy + 0.04, hz + 0.08, 0.015, 0.02, 0.18), flat(P.dark));
      break;
    }
    case 'crown': {
      head();
      // Long flowing hair behind the head
      const hair = ellipsoid(hx, hy - 0.05, hz - 0.05, r * 1.14, r * 1.24, r * 1.08);
      cut(hair, 0, -0.45, 0.9, hx, hy + 0.06, hz + 0.12);
      drawSolid(hair, flat(P.hair, true));
      drawSolid(cut(ellipsoid(hx, hy - 0.32, hz - 0.14, 0.27, 0.2, 0.16), 0, 0, 1, hx, hy, hz + 0.02), flat(P.hair, true));
      // Gold crown band + 5 points + front gem
      drawSolid(cylY(hx, hy + 0.28, hz, 0.21, 0.05), flat(P.gold, true));
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + Math.PI / 2;
        const px = hx + Math.cos(a) * 0.16;
        const pz = hz + Math.sin(a) * 0.16;
        drawSolid(spike(px, hy + 0.3, pz, px, hy + 0.48, pz, 0.055), flat(P.gold, true));
      }
      drawSolid(ellipsoid(hx, hy + 0.29, hz + 0.21, 0.045, 0.04, 0.03), glow(P.visor), MAT_GLOW);
      break;
    }
    case 'mohawk': {
      head();
      // Shaved sides, tall crest running front-to-back
      const crest: number[][] = [[0.18, 0.4], [0.06, 0.52], [-0.08, 0.54], [-0.22, 0.46], [-0.32, 0.3]];
      for (const [zOff, h] of crest) {
        drawSolid(spike(hx, hy + 0.2, hz + zOff, hx, hy + 0.2 + h * 0.62, hz + zOff - 0.08, 0.07), flat(P.hair, true));
      }
      drawSolid(cut(box(hx, hy + 0.22, hz - 0.04, 0.055, 0.08, 0.26), 0, 1, 0, hx, hy + 0.3, hz), flat(P.hair, true));
      drawSolid(ellipsoid(hx + 0.29, hy - 0.12, hz, 0.03, 0.03, 0.03), glow(P.trim), MAT_GLOW);
      break;
    }
    case 'ponytail': {
      head();
      drawSolid(hairCap(hx, hy, hz, r), () => {
        const dy = (hPy - hy) / r;
        return shade(Math.abs(dy - 0.36) < 0.12 ? P.trim : P.hair, true);
      });
      const bob = flutter * 0.05;
      drawSolid(ellipsoid(hx, hy + 0.1, hz - 0.3, 0.07, 0.07, 0.06), flat(P.trim, true));
      drawCapsule(hx, hy + 0.08, hz - 0.34, hx + bob * 0.6, hy - 0.08 - bob, hz - 0.58, 0.09, flat(P.hair, true));
      drawSolid(ellipsoid(hx + bob, hy - 0.16 - bob, hz - 0.64, 0.08, 0.1, 0.08), flat(P.hair, true));
      break;
    }
    case 'headphones': {
      head();
      drawSolid(hairCap(hx, hy, hz, r), flat(P.hair, true));
      drawTube([[hx - 0.3, hy + 0.02, hz], [hx - 0.24, hy + 0.27, hz], [hx, hy + 0.36, hz], [hx + 0.24, hy + 0.27, hz], [hx + 0.3, hy + 0.02, hz]], 0.035, flat(P.dark, true));
      for (const sx of [-1, 1]) {
        drawSolid(cylX(hx + sx * 0.31, hy - 0.02, hz, 0.12, 0.055), () => {
          if (hFace !== -1 && Math.sign(hNx) === sx) {
            const rho = Math.hypot(hPy - (hy - 0.02), hPz - hz) / 0.12;
            if (rho < 0.5) return P.visor;
          }
          return shade(P.trim, true);
        });
      }
      break;
    }
  }
}

function drawDriver(P: KartPal, look: KartLook, m: DriverMount, frame: 0 | 1): void {
  const sy = m.seatY;
  const sz = m.seatZ - m.recline;
  // Racing-suit torso with chest stripe
  drawSolid(ellipsoid(0, sy + 0.3, sz, 0.26, 0.27, 0.19), () =>
    shade(Math.abs(hPx) < 0.055 ? P.trim : P.secondary, true)
  );
  // Shoulder pads
  drawSolid(ellipsoid(-0.22, sy + 0.44, sz, 0.1, 0.09, 0.1), flat(P.primary, true));
  drawSolid(ellipsoid(0.22, sy + 0.44, sz, 0.1, 0.09, 0.1), flat(P.primary, true));
  // Arms to the wheel + gloves
  drawCapsule(-0.23, sy + 0.42, sz + 0.02, -0.15, m.gripY, m.gripZ - 0.02, 0.07, flat(P.secondary));
  drawCapsule(0.23, sy + 0.42, sz + 0.02, 0.15, m.gripY, m.gripZ - 0.02, 0.07, flat(P.secondary));
  drawSolid(ellipsoid(-0.15, m.gripY, m.gripZ, 0.075, 0.075, 0.075), flat(P.trim, true));
  drawSolid(ellipsoid(0.15, m.gripY, m.gripZ, 0.075, 0.075, 0.075), flat(P.trim, true));
  // Neck
  drawCapsule(0, sy + 0.48, sz, 0, sy + 0.58, sz + 0.02, 0.08, flat(P.skin));
  // Head + headgear (big arcade head)
  drawHeadgear(P, look, 0, sy + 0.78, sz + 0.03, frame);
}

// ============================================================================
// OUTLINE / CREASE PASS
// ============================================================================

function applyPixelOutline(out: Uint8ClampedArray): void {
  const CREASE_DEPTH = 0.16;
  for (let y = 0; y < CELL; y++) {
    for (let x = 0; x < CELL; x++) {
      const idx = y * CELL + x;
      const o = idx * 4;
      const left = x > 0 ? idx - 1 : -1;
      const right = x < CELL - 1 ? idx + 1 : -1;
      const up = y > 0 ? idx - CELL : -1;
      const down = y < CELL - 1 ? idx + CELL : -1;
      if (matBuf[idx] === MAT_EMPTY) {
        const solidNeighbor =
          (left >= 0 && matBuf[left] !== MAT_EMPTY) ||
          (right >= 0 && matBuf[right] !== MAT_EMPTY) ||
          (up >= 0 && matBuf[up] !== MAT_EMPTY) ||
          (down >= 0 && matBuf[down] !== MAT_EMPTY);
        if (solidNeighbor) {
          out[o] = OUTLINE.r;
          out[o + 1] = OUTLINE.g;
          out[o + 2] = OUTLINE.b;
          out[o + 3] = 255;
        } else {
          out[o] = 0;
          out[o + 1] = 0;
          out[o + 2] = 0;
          out[o + 3] = 0;
        }
        continue;
      }
      let r = colBuf[o];
      let g = colBuf[o + 1];
      let b = colBuf[o + 2];
      if (matBuf[idx] !== MAT_GLOW) {
        // Interior crease: darken the FARTHER pixel where two different parts overlap
        const z = zBuf[idx];
        const part = partBuf[idx];
        let crease = false;
        for (const n of [left, right, up, down]) {
          if (n < 0 || matBuf[n] === MAT_EMPTY) continue;
          if (partBuf[n] !== part && z > zBuf[n] + CREASE_DEPTH) {
            crease = true;
            break;
          }
        }
        if (crease) {
          r = Math.round(r * 0.3 + RAMP_COOL.r * 0.12);
          g = Math.round(g * 0.3 + RAMP_COOL.g * 0.12);
          b = Math.round(b * 0.3 + RAMP_COOL.b * 0.12);
        }
      }
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = 255;
    }
  }
}

// ============================================================================
// CELL + SHEET
// ============================================================================

const CHASSIS_BUILDERS: Record<KartChassisKind, (P: KartPal, frame: 0 | 1, kit: number, vib: number) => DriverMount> = {
  pipeFrame: buildPipeFrame,
  openWheel: buildOpenWheel,
  monsterBuggy: buildMonsterBuggy,
  wedgeGT: buildWedgeGT,
  hoverPod: buildHoverPod,
  heavyCruiser: buildHeavyCruiser,
};

/**
 * Renders one 64x64 RGBA cell (pure typed-array work, no DOM) for a racer at a
 * given view slice (0..24, 12 = rear) and tire-flicker frame.
 */
export function renderKartCellRgba(
  char: CharacterDef,
  angleIndex: number,
  frame: 0 | 1,
  out: Uint8ClampedArray
): void {
  zBuf.fill(1e9);
  colBuf.fill(0);
  matBuf.fill(MAT_EMPTY);
  partBuf.fill(0);
  partCounter = 0;

  const look = getKartLook(char);
  const P = buildPalette(char, look);
  const theta = ((angleIndex - SPRITESHEET_CONFIG.centerAngleIndex) / 12) * Math.PI;
  setView(theta, BASE_CY);

  // Engine-idle vibration on body + driver only (tires stay planted)
  const vib = frame === 1 ? 0.02 : 0;
  const mount = CHASSIS_BUILDERS[look.chassis](P, frame, look.kitLevel, vib);
  drawDriver(P, look, mount, frame);

  applyPixelOutline(out);
}

/**
 * Generates a 512x512 (8x8 grid of 64x64 cells) 25-angle + 2-frame tire flicker
 * retro pixel-art kart spritesheet for any CharacterDef.
 * Cells 0..24: Tire frame 0 (center 12 = rear view).
 * Cells 32..56: Tire frame 1 (alternating treads, spokes & flutter).
 */
export function generateKartSpritesheet(char: CharacterDef): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = SPRITESHEET_CONFIG.sheetWidth;
  canvas.height = SPRITESHEET_CONFIG.sheetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.imageSmoothingEnabled = false;
  const cellImg = ctx.createImageData(CELL, CELL);

  for (let frame = 0 as 0 | 1; frame <= 1; frame = (frame + 1) as 0 | 1) {
    const baseCell = frame === 0 ? 0 : 32;
    for (let slice = 0; slice < SPRITESHEET_CONFIG.angleSlices; slice++) {
      renderKartCellRgba(char, slice, frame, cellImg.data);
      const cellIdx = baseCell + slice;
      const col = cellIdx % SPRITESHEET_CONFIG.gridCols;
      const row = Math.floor(cellIdx / SPRITESHEET_CONFIG.gridCols);
      ctx.putImageData(cellImg, col * CELL, row * CELL);
    }
  }

  return canvas;
}
