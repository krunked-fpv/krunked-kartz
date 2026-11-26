// ============================================================================
// KRUNKED KARTZ — PROCEDURAL 16-BIT/32-BIT PIXEL ART & TEXTURE GENERATOR
// Generates:
//  1) 512x512 (8x8 grid of 64x64) 25-angle + 2-frame tire flicker kart sheets
//  2) 8x8 (64-color) racer palette LUTs + shimmering Golden invincibility LUT
//  3) 352x32 (11 x 32x32) iconic powerup roulette strip + slice helpers
//  4) Nearest-filtered retro era road, offroad, curb, boost, ramp & prop textures
// ============================================================================

import * as THREE from 'three';
import {
  POWERUP_IDS,
  SPRITESHEET_CONFIG,
  type ArenaDef,
  type CharacterDef,
  type CharacterPalette,
  type EraId,
  type TrackTheme,
} from '../contracts/index.js';
import type { PackVisualAsset } from './packManager.js';
import { createPixelBannerCanvas, drawOutlinedText } from './bitmapFont.js';

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

export function parseHexColor(hex: string): Rgb {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16) || 0,
      g: parseInt(clean[1] + clean[1], 16) || 0,
      b: parseInt(clean[2] + clean[2], 16) || 0,
    };
  }
  const n = parseInt(clean.slice(0, 6), 16);
  if (Number.isNaN(n)) return { r: 200, g: 200, b: 200 };
  return {
    r: (n >> 16) & 255,
    g: (n >> 8) & 255,
    b: n & 255,
  };
}

function scaleRgb(c: Rgb, factor: number, lift = 0): Rgb {
  return {
    r: clampByte(c.r * factor + lift),
    g: clampByte(c.g * factor + lift),
    b: clampByte(c.b * factor + lift),
  };
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = Math.max(0, Math.min(1, t));
  return {
    r: clampByte(a.r + (b.r - a.r) * k),
    g: clampByte(a.g + (b.g - a.g) * k),
    b: clampByte(a.b + (b.b - a.b) * k),
  };
}

function rgbCss(c: Rgb): string {
  return `rgb(${c.r},${c.g},${c.b})`;
}

// Deterministic hash for crisp pixel dithering / road grain
function hash2d(x: number, y: number, seed = 1337): number {
  let n = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

// ============================================================================
// 1. 64x64 SOFTWARE Z-BUFFERED PIXEL-ART KART RASTERIZER (25 ANGLES x 2 FRAMES)
// ============================================================================

const CELL = SPRITESHEET_CONFIG.cellSize; // 64
const CELL_PIXELS = CELL * CELL;

// Reusable scratch buffers (zero GC churn when generating spritesheets!)
const zBuf = new Float32Array(CELL_PIXELS);
const colBuf = new Uint8ClampedArray(CELL_PIXELS * 4);
const matBuf = new Uint8Array(CELL_PIXELS);

const MAT_EMPTY = 0;
const MAT_TIRE = 1;
const MAT_HUB = 2;
const MAT_CHASSIS = 3;
const MAT_STRIPE = 4;
const MAT_CHROME = 5;
const MAT_SEAT = 6;
const MAT_DRIVER = 7;
const MAT_HELMET = 8;
const MAT_VISOR = 9;
const MAT_GLOVE = 10;
const MAT_EXHAUST_HOLE = 11;

interface KartStyleParams {
  bodyWidth: number;
  noseLength: number;
  rearTireRadius: number;
  rearTireWidth: number;
  frontTireRadius: number;
  spoilerHeight: number;
  spoilerWidth: number;
  accessory: number;
}

function styleForCharacter(char: CharacterDef): KartStyleParams {
  const acc = char.slotIndex % 6;
  switch (char.archetype) {
    case 'Speedster':
      return {
        bodyWidth: 0.56,
        noseLength: 1.05,
        rearTireRadius: 0.34,
        rearTireWidth: 0.25,
        frontTireRadius: 0.27,
        spoilerHeight: 0.56,
        spoilerWidth: 0.66,
        accessory: acc,
      };
    case 'Heavyweight':
      return {
        bodyWidth: 0.72,
        noseLength: 0.88,
        rearTireRadius: 0.40,
        rearTireWidth: 0.31,
        frontTireRadius: 0.32,
        spoilerHeight: 0.52,
        spoilerWidth: 0.78,
        accessory: acc,
      };
    case 'Drifter':
      return {
        bodyWidth: 0.64,
        noseLength: 0.96,
        rearTireRadius: 0.36,
        rearTireWidth: 0.28,
        frontTireRadius: 0.28,
        spoilerHeight: 0.64,
        spoilerWidth: 0.74,
        accessory: acc,
      };
    case 'Accel Ace':
      return {
        bodyWidth: 0.58,
        noseLength: 0.86,
        rearTireRadius: 0.35,
        rearTireWidth: 0.26,
        frontTireRadius: 0.27,
        spoilerHeight: 0.48,
        spoilerWidth: 0.62,
        accessory: acc,
      };
    default:
      // All-Rounder
      return {
        bodyWidth: 0.62,
        noseLength: 0.94,
        rearTireRadius: 0.36,
        rearTireWidth: 0.27,
        frontTireRadius: 0.28,
        spoilerHeight: 0.58,
        spoilerWidth: 0.70,
        accessory: acc,
      };
  }
}

interface ViewBasis {
  cosT: number;
  sinT: number;
  cosE: number;
  sinE: number;
  scale: number;
  cx: number;
  cy: number;
}

function projectPoint(
  lx: number,
  ly: number,
  lz: number,
  b: ViewBasis
): { px: number; py: number; depth: number } {
  // Exact match to kartSprites.ts theta = atan2(dot(toCam, right), dot(toCam, -fwd))
  // At theta=0 (behind): +lx -> right, +lz -> away (+depth)
  // At theta=+PI/2 (camera on kart's right): +lz -> right, +lx -> closer (-depth)
  const vx = lx * b.cosT + lz * b.sinT;
  const vz = -lx * b.sinT + lz * b.cosT;
  const vy = ly * b.cosE + vz * b.sinE;
  const depth = vz * b.cosE - ly * b.sinE;
  return {
    px: b.cx + vx * b.scale,
    py: b.cy - vy * b.scale,
    depth,
  };
}

function celShadeColor(base: Rgb, nx: number, ny: number, nz: number, glossy = false): Rgb {
  // Light coming from upper-left-front in screen space
  const ndl = nx * -0.42 + ny * 0.82 - nz * 0.38;
  if (glossy && ndl > 0.72) {
    return mixRgb(base, { r: 255, g: 255, b: 255 }, 0.78);
  }
  if (ndl > 0.34) {
    return scaleRgb(base, 1.18, 22);
  }
  if (ndl > -0.18) {
    return base;
  }
  return scaleRgb(base, 0.62, -6);
}

function plotPixel(
  ix: number,
  iy: number,
  depth: number,
  rgb: Rgb,
  matId: number
): void {
  if (ix < 1 || ix >= CELL - 1 || iy < 1 || iy >= CELL - 1) return;
  const idx = iy * CELL + ix;
  if (depth < zBuf[idx]) {
    zBuf[idx] = depth;
    matBuf[idx] = matId;
    const o = idx * 4;
    colBuf[o] = rgb.r;
    colBuf[o + 1] = rgb.g;
    colBuf[o + 2] = rgb.b;
    colBuf[o + 3] = 255;
  }
}

/**
 * Rasterizes a 3D ellipsoid in kart-local space into the 64x64 Z-buffer.
 */
function drawEllipsoid(
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
  color: Rgb,
  matId: number,
  b: ViewBasis,
  glossy = false,
  stripeColor?: Rgb,
  stripeHalfW = 0
): void {
  const center = projectPoint(cx, cy, cz, b);
  const maxR = Math.max(rx, ry, rz) * b.scale + 1.5;
  const minX = Math.max(1, Math.floor(center.px - maxR));
  const maxX = Math.min(CELL - 2, Math.ceil(center.px + maxR));
  const minY = Math.max(1, Math.floor(center.py - maxR));
  const maxY = Math.min(CELL - 2, Math.ceil(center.py + maxR));

  // Approximate projected 2D ellipse radii along screen X and Y
  const radX = Math.hypot(rx * b.cosT, rz * b.sinT) * b.scale;
  const radZ = Math.hypot(rx * b.sinT, rz * b.cosT);
  const radY = Math.hypot(ry * b.cosE, radZ * b.sinE) * b.scale;
  const invRadX = radX > 0.25 ? 1 / radX : 4;
  const invRadY = radY > 0.25 ? 1 / radY : 4;
  const depthScale = Math.max(radZ, ry * 0.5);

  for (let py = minY; py <= maxY; py++) {
    const dy = (center.py - py) * invRadY; // +1 at top
    const dy2 = dy * dy;
    if (dy2 > 1) continue;
    for (let px = minX; px <= maxX; px++) {
      const dx = (px - center.px) * invRadX;
      const d2 = dx * dx + dy2;
      if (d2 > 1) continue;
      const dz = Math.sqrt(1 - d2); // front hemisphere facing camera
      const depth = center.depth - dz * depthScale;

      let chosenColor = color;
      if (stripeColor && stripeHalfW > 0) {
        // Approximate kart-local X offset on surface for centered racing stripe
        const localOffX = dx * radX / b.scale * b.cosT + dz * radZ * b.sinT;
        if (Math.abs(localOffX) < stripeHalfW) {
          chosenColor = stripeColor;
        }
      }

      const shaded = celShadeColor(chosenColor, dx, dy, -dz, glossy);
      plotPixel(px, py, depth, shaded, matId);
    }
  }
}

/**
 * Rasterizes a 3D box in kart-local space by sampling its 6 visible faces cleanly
 * at sub-pixel resolution for crisp, zero-hole retro 3D geometry.
 */
function drawBox(
  cx: number,
  cy: number,
  cz: number,
  hx: number,
  hy: number,
  hz: number,
  color: Rgb,
  matId: number,
  b: ViewBasis,
  opts: {
    glossy?: boolean;
    topColor?: Rgb;
    frontColor?: Rgb;
    stripeColor?: Rgb;
    stripeHalfW?: number;
  } = {}
): void {
  const step = 0.72 / b.scale;
  const nxSteps = Math.max(2, Math.ceil((hx * 2) / step));
  const nySteps = Math.max(2, Math.ceil((hy * 2) / step));
  const nzSteps = Math.max(2, Math.ceil((hz * 2) / step));

  const shadeFace = (fnx: number, fny: number, fnz: number, faceBase: Rgb): Rgb => {
    // Rotate normal into screen space
    const vnx = fnx * b.cosT + fnz * b.sinT;
    const vnz = -fnx * b.sinT + fnz * b.cosT;
    const vny = fny * b.cosE + vnz * b.sinE;
    const vdepthN = vnz * b.cosE - fny * b.sinE;
    return celShadeColor(faceBase, vnx, vny, vdepthN, Boolean(opts.glossy));
  };

  // Top & Bottom (+Y / -Y)
  for (const sy of [1, -1]) {
    const ly = cy + sy * hy;
    const base = sy > 0 && opts.topColor ? opts.topColor : color;
    const shadedBase = shadeFace(0, sy, 0, base);
    const shadedStripe = opts.stripeColor ? shadeFace(0, sy, 0, opts.stripeColor) : shadedBase;
    for (let ix = 0; ix <= nxSteps; ix++) {
      const lx = cx - hx + (2 * hx * ix) / nxSteps;
      const isStripe = Boolean(opts.stripeColor && opts.stripeHalfW && Math.abs(lx) <= opts.stripeHalfW);
      const col = isStripe ? shadedStripe : shadedBase;
      for (let iz = 0; iz <= nzSteps; iz++) {
        const lz = cz - hz + (2 * hz * iz) / nzSteps;
        const p = projectPoint(lx, ly, lz, b);
        plotPixel(Math.round(p.px), Math.round(p.py), p.depth, col, isStripe ? MAT_STRIPE : matId);
      }
    }
  }

  // Front & Back (+Z / -Z)
  for (const sz of [1, -1]) {
    const lz = cz + sz * hz;
    const base = sz > 0 && opts.frontColor ? opts.frontColor : color;
    const shadedBase = shadeFace(0, 0, sz, base);
    const shadedStripe = opts.stripeColor ? shadeFace(0, 0, sz, opts.stripeColor) : shadedBase;
    for (let ix = 0; ix <= nxSteps; ix++) {
      const lx = cx - hx + (2 * hx * ix) / nxSteps;
      const isStripe = Boolean(opts.stripeColor && opts.stripeHalfW && Math.abs(lx) <= opts.stripeHalfW);
      const col = isStripe ? shadedStripe : shadedBase;
      for (let iy = 0; iy <= nySteps; iy++) {
        const ly = cy - hy + (2 * hy * iy) / nySteps;
        const p = projectPoint(lx, ly, lz, b);
        plotPixel(Math.round(p.px), Math.round(p.py), p.depth, col, isStripe ? MAT_STRIPE : matId);
      }
    }
  }

  // Left & Right (+X / -X)
  for (const sx of [1, -1]) {
    const lx = cx + sx * hx;
    const shaded = shadeFace(sx, 0, 0, color);
    for (let iy = 0; iy <= nySteps; iy++) {
      const ly = cy - hy + (2 * hy * iy) / nySteps;
      for (let iz = 0; iz <= nzSteps; iz++) {
        const lz = cz - hz + (2 * hz * iz) / nzSteps;
        const p = projectPoint(lx, ly, lz, b);
        plotPixel(Math.round(p.px), Math.round(p.py), p.depth, shaded, matId);
      }
    }
  }
}

/**
 * Rasterizes a chunky rubber tire cylinder aligned along the X axis (axle axis)
 * with animated tread grooves and recessed metallic hubcap!
 */
function drawWheel(
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  halfWidth: number,
  wheelRgb: Rgb,
  hubRgb: Rgb,
  frame: 0 | 1,
  b: ViewBasis
): void {
  const treadDark = scaleRgb(wheelRgb, 0.58);
  const treadLight = scaleRgb(wheelRgb, 1.32, 14);
  const hubBright = scaleRgb(hubRgb, 1.22, 24);
  const hubDark = scaleRgb(hubRgb, 0.65);

  const angleSteps = 22;
  const widthSteps = Math.max(4, Math.ceil((halfWidth * 2 * b.scale) / 0.72));

  // Tread cylinder surface
  for (let ai = 0; ai < angleSteps; ai++) {
    const ang = (ai / angleSteps) * Math.PI * 2;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const ly = cy + sa * radius;
    const lz = cz + ca * radius;
    const treadBand = ((ai + frame) & 1) === 0;
    const baseCol = treadBand ? wheelRgb : treadDark;

    // Normal is (0, sa, ca)
    const vnx = ca * b.sinT;
    const vnz = ca * b.cosT;
    const vny = sa * b.cosE + vnz * b.sinE;
    const vdn = vnz * b.cosE - sa * b.sinE;
    const shaded = celShadeColor(baseCol, vnx, vny, vdn, false);
    const edgeRim = celShadeColor(treadLight, vnx, vny, vdn, false);

    for (let wi = 0; wi <= widthSteps; wi++) {
      const lx = cx - halfWidth + (2 * halfWidth * wi) / widthSteps;
      const p = projectPoint(lx, ly, lz, b);
      const col = (wi === 0 || wi === widthSteps) && sa > 0.2 ? edgeRim : shaded;
      plotPixel(Math.round(p.px), Math.round(p.py), p.depth, col, MAT_TIRE);
    }
  }

  // Left & Right wheel sidewalls + hubcap disc
  const radialSteps = Math.max(4, Math.ceil((radius * b.scale) / 0.7));
  for (const side of [-1, 1]) {
    const lx = cx + side * halfWidth;
    const isOuter = (cx > 0 && side > 0) || (cx < 0 && side < 0);
    for (let ri = 0; ri <= radialSteps; ri++) {
      const rFrac = ri / radialSteps;
      const r = rFrac * radius;
      const ringSteps = Math.max(8, Math.ceil(r * b.scale * 7));
      for (let ai = 0; ai < ringSteps; ai++) {
        const ang = (ai / ringSteps) * Math.PI * 2;
        const ly = cy + Math.sin(ang) * r;
        const lz = cz + Math.cos(ang) * r;
        const p = projectPoint(lx, ly, lz, b);
        let col = wheelRgb;
        let mat = MAT_TIRE;
        if (isOuter && rFrac <= 0.56) {
          mat = MAT_HUB;
          const spoke = ((Math.floor((ang / Math.PI) * 3) + frame) & 1) === 0;
          col = rFrac < 0.22 ? hubDark : spoke ? hubBright : hubRgb;
        } else if (rFrac > 0.56 && rFrac < 0.72) {
          col = treadDark;
        }
        plotPixel(Math.round(p.px), Math.round(p.py), p.depth, col, mat);
      }
    }
  }
}

/**
 * Rasterizes a chrome exhaust pipe pointing rearward (-Z) with a dark hollow tip.
 */
function drawExhaustPipe(
  cx: number,
  cy: number,
  czStart: number,
  czEnd: number,
  radius: number,
  chromeRgb: Rgb,
  b: ViewBasis
): void {
  const lenSteps = 9;
  const ringSteps = 12;
  for (let i = 0; i <= lenSteps; i++) {
    const t = i / lenSteps;
    const lz = czStart + (czEnd - czStart) * t;
    const ly = cy + t * 0.14; // slight sporty upward angle
    const r = radius * (1 + t * 0.18);
    for (let ai = 0; ai < ringSteps; ai++) {
      const ang = (ai / ringSteps) * Math.PI * 2;
      const nx = Math.cos(ang);
      const ny = Math.sin(ang);
      const p = projectPoint(cx + nx * r, ly + ny * r, lz, b);
      const vnx = nx * b.cosT;
      const vny = ny * b.cosE;
      const col = celShadeColor(chromeRgb, vnx, vny, -0.5, true);
      plotPixel(Math.round(p.px), Math.round(p.py), p.depth, col, MAT_CHROME);
    }
  }
  // Dark hollow exhaust bore at rear tip
  const tipY = cy + 0.14;
  const boreRgb: Rgb = { r: 22, g: 18, b: 28 };
  for (let ri = 0; ri <= 2; ri++) {
    const r = (ri / 2) * radius * 0.72;
    for (let ai = 0; ai < 8; ai++) {
      const ang = (ai / 8) * Math.PI * 2;
      const p = projectPoint(cx + Math.cos(ang) * r, tipY + Math.sin(ang) * r, czEnd - 0.02, b);
      plotPixel(Math.round(p.px), Math.round(p.py), p.depth - 0.02, boreRgb, MAT_EXHAUST_HOLE);
    }
  }
}

/**
 * Draws a connecting cylinder/limb between two 3D kart-local points.
 */
function drawCapsule(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  radius: number,
  color: Rgb,
  matId: number,
  b: ViewBasis,
  glossy = false
): void {
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    drawEllipsoid(
      ax + (bx - ax) * t,
      ay + (by - ay) * t,
      az + (bz - az) * t,
      radius,
      radius,
      radius,
      color,
      matId,
      b,
      glossy
    );
  }
}

/**
 * Applies a crisp 1-pixel dark arcade silhouette outline and subtle interior crease lines.
 */
function applyPixelOutline(outRgba: Uint8ClampedArray): void {
  const outlineR = 14;
  const outlineG = 14;
  const outlineB = 24;

  for (let y = 1; y < CELL - 1; y++) {
    for (let x = 1; x < CELL - 1; x++) {
      const idx = y * CELL + x;
      const o = idx * 4;
      if (matBuf[idx] === MAT_EMPTY) {
        // Exterior silhouette outline if 4-connected neighbor is solid
        if (
          matBuf[idx - 1] !== MAT_EMPTY ||
          matBuf[idx + 1] !== MAT_EMPTY ||
          matBuf[idx - CELL] !== MAT_EMPTY ||
          matBuf[idx + CELL] !== MAT_EMPTY
        ) {
          outRgba[o] = outlineR;
          outRgba[o + 1] = outlineG;
          outRgba[o + 2] = outlineB;
          outRgba[o + 3] = 255;
        } else {
          outRgba[o] = 0;
          outRgba[o + 1] = 0;
          outRgba[o + 2] = 0;
          outRgba[o + 3] = 0;
        }
      } else {
        let r = colBuf[o];
        let g = colBuf[o + 1];
        let b = colBuf[o + 2];

        // Crisp subtle dark crease between helmet/visor/tires and body for 16-bit clarity
        const m = matBuf[idx];
        const mDown = matBuf[idx + CELL];
        if (
          mDown !== MAT_EMPTY &&
          mDown !== m &&
          zBuf[idx] < zBuf[idx + CELL] - 0.14 &&
          m !== MAT_STRIPE
        ) {
          r = Math.round(r * 0.58);
          g = Math.round(g * 0.58);
          b = Math.round(b * 0.62);
        }

        outRgba[o] = r;
        outRgba[o + 1] = g;
        outRgba[o + 2] = b;
        outRgba[o + 3] = 255;
      }
    }
  }
}

function renderKartCell(
  char: CharacterDef,
  angleIndex: number,
  frame: 0 | 1,
  outRgba: Uint8ClampedArray
): void {
  zBuf.fill(1e9);
  colBuf.fill(0);
  matBuf.fill(MAT_EMPTY);
  outRgba.fill(0);

  const pal = char.palette;
  const primary = parseHexColor(pal.primary);
  const secondary = parseHexColor(pal.secondary);
  const trim = parseHexColor(pal.trim);
  const helmet = parseHexColor(pal.helmet);
  const visor = parseHexColor(pal.visor);
  const skin = parseHexColor(pal.skin);
  const wheel = parseHexColor(pal.wheel);
  const seat = parseHexColor(pal.seat);
  const chrome: Rgb = { r: 215, g: 224, b: 238 };
  const axleMetal: Rgb = { r: 92, g: 100, b: 118 };

  const style = styleForCharacter(char);
  // Center index 12 = 0 rad (directly behind); wraps [-PI, +PI] across 0..24
  const theta = ((angleIndex - SPRITESHEET_CONFIG.centerAngleIndex) / 12) * Math.PI;
  const elev = 0.27; // Slight arcade top-down tilt (~15.5 deg)

  const basis: ViewBasis = {
    cosT: Math.cos(theta),
    sinT: Math.sin(theta),
    cosE: Math.cos(elev),
    sinE: Math.sin(elev),
    scale: 21.5,
    cx: 32,
    cy: 52.5 + (frame === 1 ? -0.35 : 0),
  };

  // Subtle vertical vibration on chassis/driver only (tires stay planted!)
  const vibY = frame === 1 ? 0.025 : 0;

  // --- 1. Axles & Floorpan ---
  const wheelTrackRear = style.bodyWidth + 0.16;
  const wheelTrackFront = style.bodyWidth + 0.08;
  drawCapsule(-wheelTrackRear, style.rearTireRadius, -0.56, wheelTrackRear, style.rearTireRadius, -0.56, 0.09, axleMetal, MAT_CHROME, basis);
  drawCapsule(-wheelTrackFront, style.frontTireRadius, 0.56, wheelTrackFront, style.frontTireRadius, 0.56, 0.08, axleMetal, MAT_CHROME, basis);

  // --- 2. Four Chunky Tires with Hubcaps ---
  drawWheel(-wheelTrackRear, style.rearTireRadius, -0.56, style.rearTireRadius, style.rearTireWidth * 0.5, wheel, trim, frame, basis);
  drawWheel(wheelTrackRear, style.rearTireRadius, -0.56, style.rearTireRadius, style.rearTireWidth * 0.5, wheel, trim, frame, basis);
  drawWheel(-wheelTrackFront, style.frontTireRadius, 0.56, style.frontTireRadius, 0.11, wheel, chrome, frame, basis);
  drawWheel(wheelTrackFront, style.frontTireRadius, 0.56, style.frontTireRadius, 0.11, wheel, chrome, frame, basis);

  // --- 3. Sculpted Racing Chassis, Side-Pods & Nose Cone ---
  const chassisY = 0.34 + vibY;
  // Main lower floor chassis
  drawBox(0, chassisY, -0.02, style.bodyWidth * 0.72, 0.16, 0.72, primary, MAT_CHASSIS, basis, {
    glossy: true,
    topColor: scaleRgb(primary, 1.08, 10),
    stripeColor: trim,
    stripeHalfW: 0.14,
  });

  // Left & Right aerodynamic side-pods
  drawBox(-style.bodyWidth * 0.76, chassisY + 0.04, -0.04, 0.18, 0.15, 0.44, secondary, MAT_CHASSIS, basis, {
    glossy: true,
    topColor: trim,
  });
  drawBox(style.bodyWidth * 0.76, chassisY + 0.04, -0.04, 0.18, 0.15, 0.44, secondary, MAT_CHASSIS, basis, {
    glossy: true,
    topColor: trim,
  });

  // Tapered front nose fairing + front bumper
  drawBox(0, chassisY + 0.06, 0.68, style.bodyWidth * 0.48, 0.14, style.noseLength * 0.34, primary, MAT_CHASSIS, basis, {
    glossy: true,
    frontColor: trim,
    stripeColor: trim,
    stripeHalfW: 0.14,
  });
  drawEllipsoid(0, chassisY + 0.02, 0.58 + style.noseLength * 0.38, style.bodyWidth * 0.46, 0.13, 0.24, primary, MAT_CHASSIS, basis, true, trim, 0.12);
  // Front bumper bar
  drawBox(0, chassisY - 0.06, 0.64 + style.noseLength * 0.38, style.bodyWidth * 0.64, 0.07, 0.10, trim, MAT_STRIPE, basis, { glossy: true });

  // --- 4. Rear Engine Block, Twin Chrome Exhausts & Rear Spoiler ---
  drawBox(0, chassisY + 0.14, -0.64, style.bodyWidth * 0.46, 0.19, 0.24, axleMetal, MAT_CHROME, basis, {
    topColor: secondary,
  });
  // Twin chrome rear exhaust pipes
  drawExhaustPipe(-0.24, chassisY + 0.18, -0.72, -1.06, 0.09, chrome, basis);
  drawExhaustPipe(0.24, chassisY + 0.18, -0.72, -1.06, 0.09, chrome, basis);

  // Rear Spoiler Struts + Wing
  const wingY = chassisY + style.spoilerHeight;
  drawBox(-style.spoilerWidth * 0.45, chassisY + style.spoilerHeight * 0.55, -0.74, 0.05, style.spoilerHeight * 0.45, 0.07, axleMetal, MAT_CHROME, basis);
  drawBox(style.spoilerWidth * 0.45, chassisY + style.spoilerHeight * 0.55, -0.74, 0.05, style.spoilerHeight * 0.45, 0.07, axleMetal, MAT_CHROME, basis);
  drawBox(0, wingY, -0.76, style.spoilerWidth, 0.06, 0.16, secondary, MAT_CHASSIS, basis, {
    glossy: true,
    topColor: trim,
    stripeColor: primary,
    stripeHalfW: 0.22,
  });
  // Wing endplates
  drawBox(-style.spoilerWidth, wingY, -0.76, 0.04, 0.12, 0.18, primary, MAT_CHASSIS, basis);
  drawBox(style.spoilerWidth, wingY, -0.76, 0.04, 0.12, 0.18, primary, MAT_CHASSIS, basis);

  // --- 5. Bucket Seat & Steering Wheel ---
  drawBox(0, chassisY + 0.30, -0.34, 0.34, 0.26, 0.12, seat, MAT_SEAT, basis);
  // Steering column + wheel
  drawCapsule(0, chassisY + 0.16, 0.48, 0, chassisY + 0.54, 0.24, 0.055, axleMetal, MAT_CHROME, basis);
  drawEllipsoid(0, chassisY + 0.56, 0.24, 0.20, 0.18, 0.07, wheel, MAT_TIRE, basis);

  // --- 6. Driver Torso, Shoulders, Arms & Racing Gloves ---
  const torsoY = chassisY + 0.48;
  drawEllipsoid(0, torsoY, -0.10, 0.32, 0.30, 0.24, secondary, MAT_DRIVER, basis, false, primary, 0.11);
  // Shoulders
  drawEllipsoid(-0.28, torsoY + 0.14, -0.06, 0.14, 0.14, 0.14, primary, MAT_DRIVER, basis);
  drawEllipsoid(0.28, torsoY + 0.14, -0.06, 0.14, 0.14, 0.14, primary, MAT_DRIVER, basis);
  // Arms gripping steering wheel
  drawCapsule(-0.28, torsoY + 0.10, -0.04, -0.18, chassisY + 0.56, 0.22, 0.085, secondary, MAT_DRIVER, basis);
  drawCapsule(0.28, torsoY + 0.10, -0.04, 0.18, chassisY + 0.56, 0.22, 0.085, secondary, MAT_DRIVER, basis);
  // Racing gloves on wheel
  drawEllipsoid(-0.18, chassisY + 0.56, 0.24, 0.10, 0.10, 0.10, trim, MAT_GLOVE, basis, true);
  drawEllipsoid(0.18, chassisY + 0.56, 0.24, 0.10, 0.10, 0.10, trim, MAT_GLOVE, basis, true);

  // --- 7. Expressive Oversized Arcade Helmet, Chin/Face & Glossy Visor ---
  const headY = torsoY + 0.50;
  // Main helmet dome with centered racing stripe
  drawEllipsoid(0, headY, -0.04, 0.39, 0.37, 0.39, helmet, MAT_HELMET, basis, true, trim, 0.09);
  // Subtle lower face/chin accent visible from front/side angles
  drawEllipsoid(0, headY - 0.13, 0.21, 0.22, 0.14, 0.18, skin, MAT_DRIVER, basis);
  // Bold wrap-around glossy racing visor
  drawEllipsoid(0, headY + 0.02, 0.17, 0.33, 0.16, 0.26, visor, MAT_VISOR, basis, true);
  // Visor bright pixel specular glint
  drawEllipsoid(-0.12, headY + 0.08, 0.39, 0.07, 0.05, 0.06, { r: 255, g: 255, b: 255 }, MAT_VISOR, basis, false);

  // --- 8. Distinct Slot-Based Helmet Accessories (gives 30 racers unmistakable personality!) ---
  switch (style.accessory) {
    case 0:
      // Aero top fin
      drawBox(0, headY + 0.36, -0.10, 0.05, 0.14, 0.24, trim, MAT_STRIPE, basis, { glossy: true });
      break;
    case 1:
      // Twin ear-pods / headphones
      drawEllipsoid(-0.39, headY, -0.04, 0.09, 0.14, 0.14, trim, MAT_STRIPE, basis, true);
      drawEllipsoid(0.39, headY, -0.04, 0.09, 0.14, 0.14, trim, MAT_STRIPE, basis, true);
      break;
    case 2:
      // Twin cyber antennae
      drawCapsule(-0.18, headY + 0.30, -0.08, -0.26, headY + 0.52, -0.18, 0.045, trim, MAT_STRIPE, basis, true);
      drawCapsule(0.18, headY + 0.30, -0.08, 0.26, headY + 0.52, -0.18, 0.045, trim, MAT_STRIPE, basis, true);
      break;
    case 3:
      // Trailing scarf / bandana fluttering behind helmet!
      drawBox(-0.08, headY - 0.18, -0.44 - (frame ? 0.04 : 0), 0.12, 0.06, 0.22, trim, MAT_STRIPE, basis);
      drawBox(0.10, headY - 0.22, -0.50 + (frame ? 0.04 : 0), 0.10, 0.05, 0.18, secondary, MAT_STRIPE, basis);
      break;
    case 4:
      // Crown / crest visor peak
      drawBox(0, headY + 0.26, 0.20, 0.26, 0.06, 0.18, trim, MAT_STRIPE, basis, { glossy: true });
      break;
    default:
      // Twin turbo horn crests
      drawEllipsoid(-0.22, headY + 0.32, 0.06, 0.10, 0.12, 0.10, primary, MAT_STRIPE, basis, true);
      drawEllipsoid(0.22, headY + 0.32, 0.06, 0.10, 0.12, 0.10, primary, MAT_STRIPE, basis, true);
      break;
  }

  applyPixelOutline(outRgba);
}

/**
 * Generates a 512x512 (8x8 grid of 64x64 cells) 25-angle + 2-frame tire flicker
 * retro pixel-art kart spritesheet for any CharacterDef.
 * Cells 0..24: Tire frame 0 (center 12 = rear view).
 * Cells 32..56: Tire frame 1 (alternating treads & engine vibration).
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
      renderKartCell(char, slice, frame, cellImg.data);
      const cellIdx = baseCell + slice;
      const col = cellIdx % SPRITESHEET_CONFIG.gridCols;
      const row = Math.floor(cellIdx / SPRITESHEET_CONFIG.gridCols);
      ctx.putImageData(cellImg, col * CELL, row * CELL);
    }
  }

  return canvas;
}

// ============================================================================
// 2. 8x8 (64-COLOR) PALETTE LUT GENERATORS (RACER + GOLDEN INVINCIBILITY)
// ============================================================================

export function generateRacerPaletteLut(char: CharacterDef): HTMLCanvasElement {
  const size = SPRITESHEET_CONFIG.lutSize; // 8
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const pal: CharacterPalette = char.palette;
  const baseRamps: Rgb[] = [
    { r: 44, g: 48, b: 64 }, // row 0: outline/dark neutrals
    parseHexColor(pal.primary),
    parseHexColor(pal.secondary),
    parseHexColor(pal.trim),
    parseHexColor(pal.helmet),
    parseHexColor(pal.visor),
    parseHexColor(pal.wheel),
    parseHexColor(pal.skin),
  ];

  const img = ctx.createImageData(size, size);
  for (let row = 0; row < size; row++) {
    const base = baseRamps[row];
    for (let col = 0; col < size; col++) {
      const t = col / (size - 1);
      const c =
        t < 0.5
          ? mixRgb(scaleRgb(base, 0.25), base, t * 2)
          : mixRgb(base, { r: 255, g: 255, b: 255 }, (t - 0.5) * 1.45);
      const idx = (row * size + col) * 4;
      img.data[idx] = c.r;
      img.data[idx + 1] = c.g;
      img.data[idx + 2] = c.b;
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * Generates an 8x8 (64-color) shimmering Gold / Amber / Sunburst / White LUT
 * monotonically sorted dark-to-bright so both pmap and full-RGBA Golden modes pop!
 */
export function generateGoldenPaletteLut(): HTMLCanvasElement {
  const size = SPRITESHEET_CONFIG.lutSize; // 8
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const stops: Array<{ t: number; c: Rgb }> = [
    { t: 0.0, c: { r: 46, g: 22, b: 4 } },
    { t: 0.16, c: { r: 124, g: 64, b: 6 } },
    { t: 0.35, c: { r: 214, g: 132, b: 12 } },
    { t: 0.56, c: { r: 255, g: 196, b: 24 } },
    { t: 0.78, c: { r: 255, g: 238, b: 112 } },
    { t: 0.92, c: { r: 255, g: 252, b: 205 } },
    { t: 1.0, c: { r: 255, g: 255, b: 255 } },
  ];

  const sampleStop = (t: number): Rgb => {
    for (let i = 0; i < stops.length - 1; i++) {
      if (t >= stops[i].t && t <= stops[i + 1].t) {
        const local = (t - stops[i].t) / Math.max(1e-5, stops[i + 1].t - stops[i].t);
        return mixRgb(stops[i].c, stops[i + 1].c, local);
      }
    }
    return stops[stops.length - 1].c;
  };

  const img = ctx.createImageData(size, size);
  for (let i = 0; i < 64; i++) {
    const t = i / 63;
    const c = sampleStop(t);
    const o = i * 4;
    img.data[o] = c.r;
    img.data[o + 1] = c.g;
    img.data[o + 2] = c.b;
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

// ============================================================================
// 3. 352x32 (11 x 32x32) PIXEL-ART POWERUP ROULETTE ICON STRIP
// Exact POWERUP_IDS order:
//   0: boost1      1: boost2      2: boost3      3: greenMelon  4: tripleMelon
//   5: pineapple   6: gelato      7: loconut     8: pumpking    9: tomato
//  10: beetablokka
// ============================================================================

function drawPixelDisc(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  fill: string,
  outline?: string
): void {
  const r2 = r * r;
  const o2 = (r + 1.2) * (r + 1.2);
  const bound = Math.ceil(r + 2);
  for (let dy = -bound; dy <= bound; dy++) {
    for (let dx = -bound; dx <= bound; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 <= r2) {
        ctx.fillStyle = fill;
        ctx.fillRect(Math.round(cx + dx), Math.round(cy + dy), 1, 1);
      } else if (outline && d2 <= o2) {
        ctx.fillStyle = outline;
        ctx.fillRect(Math.round(cx + dx), Math.round(cy + dy), 1, 1);
      }
    }
  }
}

function drawMiniMelon(ctx: CanvasRenderingContext2D, ox: number, oy: number, r: number): void {
  drawPixelDisc(ctx, ox, oy, r, '#24b84b', '#0d1b10');
  // Stripes
  ctx.fillStyle = '#0f6a28';
  for (let dy = -r + 2; dy <= r - 2; dy++) {
    const w = Math.floor(Math.sqrt(Math.max(0, r * r - dy * dy)));
    if (w > 2) {
      ctx.fillRect(Math.round(ox - w * 0.55), Math.round(oy + dy), 2, 1);
      ctx.fillRect(Math.round(ox + w * 0.35), Math.round(oy + dy), 2, 1);
    }
  }
  // Crisp highlight
  ctx.fillStyle = '#a8ff9e';
  ctx.fillRect(Math.round(ox - r * 0.45), Math.round(oy - r * 0.45), 3, 2);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(Math.round(ox - r * 0.45), Math.round(oy - r * 0.45), 1, 1);
}

function drawBoostCanister(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  bodyCol: string,
  glowCol: string,
  flameCol: string
): void {
  const w = Math.round(10 * scale);
  const h = Math.round(14 * scale);
  const x = Math.round(cx - w / 2);
  const y = Math.round(cy - h / 2);
  // Outline
  ctx.fillStyle = '#0c0e1a';
  ctx.fillRect(x - 1, y - 2, w + 2, h + 4);
  // Top cap
  ctx.fillStyle = '#d8e4f5';
  ctx.fillRect(x + 1, y - 1, w - 2, 2);
  // Main tank
  ctx.fillStyle = bodyCol;
  ctx.fillRect(x, y + 1, w, h - 2);
  // Highlight stripe
  ctx.fillStyle = glowCol;
  ctx.fillRect(x + 1, y + 2, Math.max(2, Math.floor(w * 0.32)), h - 4);
  // Flame burst below
  ctx.fillStyle = flameCol;
  ctx.fillRect(x + 1, y + h, w - 2, 3);
  ctx.fillStyle = '#fff9b0';
  ctx.fillRect(x + Math.floor(w / 2) - 1, y + h, 2, 4);
}

function drawPowerupIcon(ctx: CanvasRenderingContext2D, slot: number, ox: number): void {
  const cx = ox + 16;
  const cy = 16;

  switch (POWERUP_IDS[slot]) {
    case 'boost1': {
      // Single electric cyan nitro booster
      drawBoostCanister(ctx, cx, cy - 1, 1.15, '#00b4ff', '#9bf0ff', '#ff7b00');
      drawOutlinedText(ctx, '1', ox + 25, 22, { scale: 1, fill: '#ffffff', outline: '#090b14', align: 'center' });
      break;
    }
    case 'boost2': {
      // Twin blazing orange-gold nitro canisters
      drawBoostCanister(ctx, cx - 5, cy - 1, 0.9, '#ff7b00', '#ffe066', '#ff2d55');
      drawBoostCanister(ctx, cx + 5, cy - 1, 0.9, '#ff7b00', '#ffe066', '#ff2d55');
      drawOutlinedText(ctx, '2', ox + 26, 22, { scale: 1, fill: '#fff380', outline: '#090b14', align: 'center' });
      break;
    }
    case 'boost3': {
      // Triple super magenta-gold turbo cluster
      drawBoostCanister(ctx, cx - 7, cy + 1, 0.78, '#ff2e93', '#ffb3e6', '#ffd000');
      drawBoostCanister(ctx, cx + 7, cy + 1, 0.78, '#ff2e93', '#ffb3e6', '#ffd000');
      drawBoostCanister(ctx, cx, cy - 3, 0.88, '#ffb800', '#fff8a6', '#ff3b30');
      drawOutlinedText(ctx, '3', ox + 26, 22, { scale: 1, fill: '#fff8a6', outline: '#090b14', align: 'center' });
      break;
    }
    case 'greenMelon': {
      drawMiniMelon(ctx, cx, cy, 11);
      break;
    }
    case 'tripleMelon': {
      drawMiniMelon(ctx, cx, cy - 6, 6);
      drawMiniMelon(ctx, cx - 7, cy + 5, 6);
      drawMiniMelon(ctx, cx + 7, cy + 5, 6);
      break;
    }
    case 'pineapple': {
      // Golden Pineapple bomb with green crown & bright lit fuse spark
      // Green leaves
      ctx.fillStyle = '#113a18';
      ctx.fillRect(cx - 5, 2, 10, 7);
      ctx.fillStyle = '#2ad44f';
      ctx.fillRect(cx - 4, 3, 2, 5);
      ctx.fillRect(cx - 1, 2, 2, 6);
      ctx.fillRect(cx + 2, 3, 2, 5);
      // Golden oval body
      drawPixelDisc(ctx, cx, cy + 3, 9, '#f5a611', '#211306');
      ctx.fillStyle = '#ffd94a';
      ctx.fillRect(cx - 5, cy - 2, 8, 8);
      // Diamond grid
      ctx.fillStyle = '#a85d05';
      for (let py = cy - 3; py <= cy + 9; py += 3) {
        for (let px = cx - 6; px <= cx + 6; px += 4) {
          ctx.fillRect(px + ((py & 1) * 2), py, 1, 1);
        }
      }
      // Sparking bomb fuse on upper right
      ctx.fillStyle = '#ff3b30';
      ctx.fillRect(cx + 6, 4, 4, 4);
      ctx.fillStyle = '#fff98a';
      ctx.fillRect(cx + 7, 5, 2, 2);
      break;
    }
    case 'gelato': {
      // Triple-scoop colorful Gelato cone
      // Waffle cone
      ctx.fillStyle = '#331c08';
      for (let i = 0; i < 12; i++) {
        const w = Math.max(2, 12 - i);
        ctx.fillRect(Math.round(cx - w / 2) - 1, 17 + i, w + 2, 1);
      }
      ctx.fillStyle = '#d9913b';
      for (let i = 0; i < 11; i++) {
        const w = Math.max(1, 10 - i);
        ctx.fillRect(Math.round(cx - w / 2), 17 + i, w, 1);
      }
      // Mint & pink & cream scoops
      drawPixelDisc(ctx, cx - 4, 14, 5, '#68f0c8', '#141e28');
      drawPixelDisc(ctx, cx + 4, 14, 5, '#ff6ba9', '#141e28');
      drawPixelDisc(ctx, cx, 9, 5, '#fff4b8', '#141e28');
      // Cherry on top
      drawPixelDisc(ctx, cx, 4, 2, '#ff2442', '#1a0810');
      break;
    }
    case 'loconut': {
      // Wild homing Coconut with manic eyes & red speed ring
      drawPixelDisc(ctx, cx, cy, 11, '#7a4421', '#1a0d06');
      drawPixelDisc(ctx, cx - 1, cy - 1, 8, '#a05d2f');
      // Speed sparks around rim
      ctx.fillStyle = '#ff4136';
      ctx.fillRect(ox + 2, 6, 4, 2);
      ctx.fillRect(ox + 26, 22, 4, 2);
      // Wild uneven cartoon eyes
      drawPixelDisc(ctx, cx - 4, cy - 1, 3, '#ffffff', '#120a04');
      drawPixelDisc(ctx, cx + 4, cy - 2, 4, '#ffffff', '#120a04');
      ctx.fillStyle = '#120a04';
      ctx.fillRect(cx - 4, cy - 1, 2, 2);
      ctx.fillRect(cx + 4, cy - 2, 2, 2);
      // Grin
      ctx.fillStyle = '#240f06';
      ctx.fillRect(cx - 5, cy + 5, 10, 3);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(cx - 4, cy + 5, 2, 2);
      ctx.fillRect(cx + 2, cy + 5, 2, 2);
      break;
    }
    case 'pumpking': {
      // Regal Jack-o'-Lantern with golden crown & glowing eyes
      drawPixelDisc(ctx, cx, cy + 3, 10, '#f26a0c', '#1f0d04');
      ctx.fillStyle = '#ff9824';
      ctx.fillRect(cx - 5, cy - 4, 10, 14);
      // Ribs
      ctx.fillStyle = '#b84204';
      ctx.fillRect(cx - 4, cy - 5, 1, 16);
      ctx.fillRect(cx + 4, cy - 5, 1, 16);
      // Golden Crown on top!
      ctx.fillStyle = '#1f1202';
      ctx.fillRect(cx - 7, 2, 14, 7);
      ctx.fillStyle = '#ffd72e';
      ctx.fillRect(cx - 6, 5, 12, 3);
      ctx.fillRect(cx - 6, 3, 2, 3);
      ctx.fillRect(cx - 1, 2, 2, 4);
      ctx.fillRect(cx + 4, 3, 2, 3);
      ctx.fillStyle = '#ff2957';
      ctx.fillRect(cx - 1, 6, 2, 1);
      // Glowing yellow eyes & grin
      ctx.fillStyle = '#fff566';
      ctx.fillRect(cx - 5, cy, 3, 3);
      ctx.fillRect(cx + 2, cy, 3, 3);
      ctx.fillRect(cx - 5, cy + 6, 10, 2);
      ctx.fillStyle = '#1f0d04';
      ctx.fillRect(cx - 2, cy + 6, 1, 1);
      ctx.fillRect(cx + 1, cy + 6, 1, 1);
      break;
    }
    case 'tomato': {
      // Rapid-fire Tomato cluster with bright leafy calyx
      drawPixelDisc(ctx, cx, cy + 2, 10, '#e81c2c', '#26060b');
      drawPixelDisc(ctx, cx - 2, cy, 6, '#ff4554');
      // Specular shine
      ctx.fillStyle = '#ffd4d8';
      ctx.fillRect(cx - 5, cy - 3, 3, 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(cx - 5, cy - 3, 1, 1);
      // Green star stem
      ctx.fillStyle = '#0d3614';
      ctx.fillRect(cx - 6, 5, 12, 4);
      ctx.fillStyle = '#2fd64c';
      ctx.fillRect(cx - 5, 6, 10, 2);
      ctx.fillRect(cx - 1, 3, 2, 5);
      // Rapid-fire '+' badge
      drawOutlinedText(ctx, 'X3', ox + 24, 22, { scale: 1, fill: '#fff680', outline: '#1a0408', align: 'center' });
      break;
    }
    case 'beetablokka': {
      // Radiant cyan-violet hexagonal Energy Shield
      drawPixelDisc(ctx, cx, cy, 12, '#22d9ff', '#09152b');
      drawPixelDisc(ctx, cx, cy, 9, '#5e4bff');
      drawPixelDisc(ctx, cx, cy, 6, '#7af5ff');
      drawPixelDisc(ctx, cx, cy, 3, '#ffffff');
      // Shield chevron emblem
      ctx.fillStyle = '#181442';
      ctx.fillRect(cx - 1, cy - 4, 2, 8);
      ctx.fillRect(cx - 4, cy - 1, 8, 2);
      break;
    }
  }
}

export function generateRouletteStrip(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = SPRITESHEET_CONFIG.rouletteStripWidth; // 352
  canvas.height = SPRITESHEET_CONFIG.rouletteStripHeight; // 32
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.imageSmoothingEnabled = false;
  for (let i = 0; i < SPRITESHEET_CONFIG.rouletteItemCount; i++) {
    drawPowerupIcon(ctx, i, i * 32);
  }
  return canvas;
}

/**
 * Slices a single 32x32 icon canvas from a 352x32 roulette strip asset.
 */
export function sliceRouletteIconCanvas(
  strip: PackVisualAsset,
  stripIndex: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.imageSmoothingEnabled = false;
  const clamped = Math.max(0, Math.min(SPRITESHEET_CONFIG.rouletteItemCount - 1, Math.floor(stripIndex)));
  const srcW = strip instanceof HTMLCanvasElement ? strip.width : strip.naturalWidth || 352;
  const srcH = strip instanceof HTMLCanvasElement ? strip.height : strip.naturalHeight || 32;
  const cellW = srcW / SPRITESHEET_CONFIG.rouletteItemCount;
  ctx.drawImage(strip, clamped * cellW, 0, cellW, srcH, 0, 0, 32, 32);
  return canvas;
}

export function getRouletteIconDataUrl(strip: PackVisualAsset, stripIndex: number): string {
  return sliceRouletteIconCanvas(strip, stripIndex).toDataURL('image/png');
}

// ============================================================================
// 4. RETRO PIXEL-CRISP THREE.JS PROCEDURAL TEXTURES (NearestFilter, No Mips)
// ============================================================================

function toPixelTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createRoadTexture(theme: TrackTheme, era: EraId): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return toPixelTexture(canvas);

  ctx.imageSmoothingEnabled = false;
  const base = parseHexColor(theme.roadColor);
  const alt = parseHexColor(theme.roadAltColor);
  const line = parseHexColor(theme.roadLineColor);
  const glow = parseHexColor(theme.accentGlow);

  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let c = base;
      const n = hash2d(x >> 1, y >> 1, 71);

      if (era === 'vr' || theme.gridOverlay) {
        // Cyber VR glowing grid tarmac
        const isGrid = x % 16 === 0 || y % 16 === 0;
        const isSub = x % 8 === 0 || y % 8 === 0;
        if (isGrid) {
          c = mixRgb(base, glow, 0.72);
        } else if (isSub) {
          c = mixRgb(base, alt, 0.45);
        } else {
          c = n > 0.65 ? alt : base;
        }
      } else if (era === 'super16') {
        // Classic 16-bit Mode-7 dithered pixel tarmac
        const checker = ((x >> 2) + (y >> 2)) & 1;
        c = checker && n > 0.4 ? alt : base;
      } else if (era === 'advance') {
        // Chunky tiled speedway blocks with crisp pixel mortar
        const tileX = x % 32;
        const tileY = y % 32;
        const seam = tileX === 0 || tileY === 0;
        if (seam) {
          c = scaleRgb(base, 0.72);
        } else {
          c = n > 0.55 ? alt : base;
        }
      } else {
        // Ultra 64 crisp racing asphalt with subtle tire-track racing wear
        const wear = Math.abs(x - 36) < 10 || Math.abs(x - 92) < 10;
        c = n > 0.62 ? alt : base;
        if (wear && n > 0.35) {
          c = scaleRgb(c, 0.88);
        }
      }

      // Outer road edge strips
      if (x < 6 || x >= size - 6) {
        c = line;
      } else if ((x >= 6 && x < 8) || (x >= size - 8 && x < size - 6)) {
        c = scaleRgb(base, 0.55);
      }

      // Dashed center lane line
      if (x >= 61 && x <= 66 && y % 32 < 18) {
        c = era === 'vr' ? glow : line;
      }

      const o = (y * size + x) * 4;
      img.data[o] = c.r;
      img.data[o + 1] = c.g;
      img.data[o + 2] = c.b;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toPixelTexture(canvas, 1, 1);
}

export function createOffroadTexture(theme: TrackTheme, era: EraId): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return toPixelTexture(canvas);

  const a = parseHexColor(theme.offroadColor);
  const b = parseHexColor(theme.offroadAltColor);
  const glow = parseHexColor(theme.accentGlow);

  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let c = a;
      if (era === 'vr') {
        const grid = x % 16 === 0 || y % 16 === 0;
        c = grid ? mixRgb(a, glow, 0.65) : ((x >> 3) + (y >> 3)) & 1 ? b : a;
      } else if (era === 'super16' || theme.flatMode7) {
        // Bold Mode-7 checkered grass / sand squares
        const sq = ((x >> 4) + (y >> 4)) & 1;
        const n = hash2d(x >> 1, y >> 1, 303);
        c = sq ? b : a;
        if (n > 0.86) c = scaleRgb(c, 1.12, 8);
      } else {
        const stripe = ((y >> 3) & 1) === 0;
        const n = hash2d(x >> 1, y >> 1, 419);
        c = stripe ? a : b;
        if (n > 0.72) c = mixRgb(a, b, 0.5);
        else if (n < 0.14) c = scaleRgb(c, 0.85);
      }
      const o = (y * size + x) * 4;
      img.data[o] = c.r;
      img.data[o + 1] = c.g;
      img.data[o + 2] = c.b;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toPixelTexture(canvas, 1, 1);
}

export function createCurbTexture(theme: TrackTheme): THREE.CanvasTexture {
  const w = 16;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return toPixelTexture(canvas);

  const ca = parseHexColor(theme.curbA);
  const cb = parseHexColor(theme.curbB);
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const useA = y < 32;
    const base = useA ? ca : cb;
    for (let x = 0; x < w; x++) {
      let c = base;
      if (x === 0 || x === w - 1 || y === 0 || y === 32) {
        c = scaleRgb(base, 0.62);
      } else if (x >= 3 && x <= 7) {
        c = scaleRgb(base, 1.14, 12);
      }
      const o = (y * w + x) * 4;
      img.data[o] = c.r;
      img.data[o + 1] = c.g;
      img.data[o + 2] = c.b;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toPixelTexture(canvas, 1, 1);
}

export function createStartLineTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 32;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return toPixelTexture(canvas);

  ctx.imageSmoothingEnabled = false;
  const sq = 8;
  for (let y = 0; y < h; y += sq) {
    for (let x = 0; x < w; x += sq) {
      const black = ((x / sq + y / sq) & 1) === 0;
      ctx.fillStyle = black ? '#12131c' : '#fafbff';
      ctx.fillRect(x, y, sq, sq);
    }
  }
  // Crisp gold/crimson racing borders
  ctx.fillStyle = '#ffd54a';
  ctx.fillRect(0, 0, w, 2);
  ctx.fillRect(0, h - 2, w, 2);
  return toPixelTexture(canvas, 1, 1);
}

export function createBoostPadTexture(era: EraId): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return toPixelTexture(canvas);

  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = era === 'vr' ? '#090f28' : '#16142e';
  ctx.fillRect(0, 0, size, size);

  const bands = ['#00f5ff', '#39ff14', '#ffe600', '#ff3d7f'];
  // Stacked crisp forward-pointing pixel chevrons
  for (let i = 0; i < 4; i++) {
    const baseY = i * 16;
    ctx.fillStyle = bands[i % bands.length];
    for (let x = 6; x < size - 6; x++) {
      const dist = Math.abs(x - size / 2);
      const y = (baseY + Math.floor(dist * 0.52)) % size;
      ctx.fillRect(x, y, 1, 7);
    }
    ctx.fillStyle = '#ffffff';
    for (let x = 14; x < size - 14; x++) {
      const dist = Math.abs(x - size / 2);
      const y = (baseY + Math.floor(dist * 0.52)) % size;
      ctx.fillRect(x, y + 1, 1, 2);
    }
  }

  // Luminous neon rails on sides
  ctx.fillStyle = '#00f5ff';
  ctx.fillRect(0, 0, 4, size);
  ctx.fillRect(size - 4, 0, 4, size);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(1, 0, 1, size);
  ctx.fillRect(size - 2, 0, 1, size);

  return toPixelTexture(canvas, 1, 1);
}

export function createRampTexture(theme: TrackTheme): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return toPixelTexture(canvas);

  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#241838';
  ctx.fillRect(0, 0, size, size);

  // Diagonal hazard stripes on edges
  for (let y = 0; y < size; y += 8) {
    ctx.fillStyle = (y & 8) === 0 ? '#ffcc00' : '#181422';
    ctx.fillRect(0, y, 8, 8);
    ctx.fillRect(size - 8, y, 8, 8);
  }

  // Center bright launch arrows
  ctx.fillStyle = theme.accentGlow || '#ff9f1c';
  for (let row = 0; row < 2; row++) {
    const oy = row * 32 + 6;
    for (let x = 14; x < size - 14; x++) {
      const dist = Math.abs(x - size / 2);
      ctx.fillRect(x, oy + Math.floor(dist * 0.65), 1, 9);
    }
  }
  return toPixelTexture(canvas, 1, 1);
}

export function createColorSwitchTexture(): THREE.CanvasTexture {
  const w = 64;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return toPixelTexture(canvas);

  ctx.imageSmoothingEnabled = false;
  const spectrum = ['#ff2e63', '#ff9f1c', '#ffe600', '#2ee55e', '#00d9ff', '#9b5de5'];
  const stripeH = Math.ceil(h / spectrum.length);
  for (let i = 0; i < spectrum.length; i++) {
    ctx.fillStyle = spectrum[i];
    ctx.fillRect(0, i * stripeH, w, stripeH);
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(0, i * stripeH, w, 2);
  }
  // White checkered side borders
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 4, h);
  ctx.fillRect(w - 4, 0, 4, h);
  return toPixelTexture(canvas, 1, 1);
}

export function createGantryBannerTexture(
  trackName: string,
  theme: TrackTheme
): THREE.CanvasTexture {
  const canvas = createPixelBannerCanvas('KRUNKED KARTZ', trackName, 256, 64, {
    bgTop: '#1c1d3d',
    bgBottom: '#0c0d22',
    border: theme.accentGlow || '#ffd54a',
    accent: theme.curbA || '#ff3b5c',
    textTop: '#fff7ad',
    textBottom: '#ffae2b',
  });
  const tex = toPixelTexture(canvas, 1, 1);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createArenaFloorTexture(arena: ArenaDef): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return toPixelTexture(canvas);

  const a = parseHexColor(arena.theme.roadColor);
  const b = parseHexColor(arena.theme.roadAltColor);
  const line = parseHexColor(arena.theme.roadLineColor);
  const glow = parseHexColor(arena.theme.accentGlow);

  ctx.imageSmoothingEnabled = false;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tileCheck = ((x >> 5) + (y >> 5)) & 1;
      const border = x % 32 === 0 || y % 32 === 0;
      const fine = x % 16 === 0 || y % 16 === 0;
      let c = tileCheck ? a : b;
      if (arena.layoutKind === 'cageManifold' || arena.era === 'vr') {
        if (border) c = glow;
        else if (fine) c = mixRgb(c, line, 0.35);
      } else {
        if (border) c = mixRgb(c, line, 0.45);
        else if (hash2d(x >> 1, y >> 1, 911) > 0.78) c = scaleRgb(c, 1.08, 6);
      }
      const o = (y * size + x) * 4;
      img.data[o] = c.r;
      img.data[o + 1] = c.g;
      img.data[o + 2] = c.b;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toPixelTexture(canvas, 1, 1);
}

export function createItemBoxTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return toPixelTexture(canvas);

  ctx.imageSmoothingEnabled = false;
  // Vibrant diagonal rainbow prism background
  const cols = ['#ff3b6b', '#ff9f1c', '#ffe600', '#38e86b', '#00e5ff', '#9b5de5'];
  for (let y = 0; y < size; y += 2) {
    for (let x = 0; x < size; x += 2) {
      const band = Math.floor(((x + y) / 14)) % cols.length;
      ctx.fillStyle = cols[band];
      ctx.fillRect(x, y, 2, 2);
    }
  }
  // Luminous beveled frame
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, 4);
  ctx.fillRect(0, size - 4, size, 4);
  ctx.fillRect(0, 0, 4, size);
  ctx.fillRect(size - 4, 0, 4, size);

  ctx.fillStyle = '#151232';
  ctx.fillRect(4, 4, size - 8, 2);
  ctx.fillRect(4, size - 6, size - 8, 2);
  ctx.fillRect(4, 4, 2, size - 8);
  ctx.fillRect(size - 6, 4, 2, size - 8);

  // Giant bold pixel '?' in center
  drawOutlinedText(ctx, '?', size / 2, size / 2, {
    scale: 6,
    fill: '#ffffff',
    fillBottom: '#fff288',
    outline: '#140c2b',
    outlineWidth: 3,
    shadow: '#2b0d47',
    shadowOffsetX: 3,
    shadowOffsetY: 3,
    align: 'center',
    baseline: 'middle',
  });

  const tex = toPixelTexture(canvas, 1, 1);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createBillboardTexture(label: string, accentHex: string): THREE.CanvasTexture {
  const canvas = createPixelBannerCanvas(label, 'GO! GO! GO!', 192, 64, {
    bgTop: '#141936',
    bgBottom: '#0a0d1f',
    border: accentHex,
    accent: '#ffffff',
    textTop: '#ffffff',
    textBottom: accentHex,
  });
  const tex = toPixelTexture(canvas, 1, 1);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Generates a vibrant fallback CharacterDef when a canonical `kart/racer-XX` key is
 * queried without a matching character record.
 */
export function createFallbackCharacterForKey(key: string): CharacterDef {
  const match = key.match(/(\d+)/);
  const slot = match ? Math.max(0, parseInt(match[1], 10) - 1) : 0;
  const hue = (slot * 47) % 360;
  const hslHex = (h: number, s: number, l: number): string => {
    const c = new THREE.Color().setHSL(((h % 360) + 360) % 360 / 360, s, l);
    return '#' + c.getHexString();
  };
  const slotStr = String((slot % 30) + 1).padStart(2, '0');
  return {
    id: `fallback-${slotStr}`,
    slotIndex: slot,
    displayName: `Racer ${slotStr}`,
    sourceKartId: slot,
    stats: { topSpeed: 3, accel: 3, handling: 3 },
    archetype: (['All-Rounder', 'Speedster', 'Drifter', 'Accel Ace', 'Heavyweight'] as const)[slot % 5],
    palette: {
      primary: hslHex(hue, 0.85, 0.52),
      secondary: hslHex(hue + 140, 0.78, 0.48),
      trim: hslHex(hue + 55, 0.95, 0.64),
      helmet: hslHex(hue + 20, 0.82, 0.56),
      visor: hslHex(hue + 195, 0.9, 0.58),
      skin: '#f2c19c',
      wheel: '#262936',
      seat: '#1c1d28',
    },
    spriteKey: `kart/racer-${slotStr}`,
    paletteKey: `palette/racer-${slotStr}`,
    hornPitchHz: 440,
    unlockCondition: { type: 'default' },
  };
}

export { rgbCss };
