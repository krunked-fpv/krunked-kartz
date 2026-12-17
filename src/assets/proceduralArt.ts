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

// 1. Kart spritesheets live in ./kartArt.ts (multi-archetype chassis rasterizer).
export { generateKartSpritesheet } from './kartArt.js';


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
      // Mega Nitro: paired plasma jets behind a single stepped lightning bolt.
      drawBoostCanister(ctx, cx - 8, 13, 1, '#008bff', '#62ffff', '#00e5ff');
      drawBoostCanister(ctx, cx + 8, 13, 1, '#cd12ae', '#ff92eb', '#ff2bd6');
      for (const side of [-1, 1]) {
        const x = cx + side * 8;
        ctx.fillStyle = side < 0 ? '#00e5ff' : '#ff2bd6';
        ctx.fillRect(x - 3, 21, 6, 5);
        ctx.fillRect(x - 1, 26, 2, 4);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x - 1, 20, 2, 7);
      }
      const bolt = [
        [17, 2, 7], [15, 4, 7], [13, 6, 7], [11, 8, 7], [9, 10, 7],
        [7, 12, 17], [7, 14, 15], [15, 16, 5], [14, 18, 4],
        [13, 20, 3], [12, 22, 2], [11, 24, 1],
      ];
      for (const pad of [2, 0]) {
        ctx.fillStyle = pad ? '#170932' : '#ffffff';
        for (const [x, y, width] of bolt) {
          ctx.fillRect(ox + x - pad, y - pad, width + pad * 2, 2 + pad * 2);
        }
      }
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

const BAYER_4X4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5] as const;

/** Ordered 4x4 Bayer threshold in (0, 1) for crisp low-contrast retro dithering. */
function bayer4(x: number, y: number): number {
  return (BAYER_4X4[((y & 3) << 2) | (x & 3)] + 0.5) / 16;
}

/**
 * Seamlessly tiling smooth value noise in [0, 1] (cell size in px, period in cells) so large
 * tonal mottling breaks up visible texture repetition without any seams.
 */
function tileNoise(
  x: number,
  y: number,
  cell: number,
  periodX: number,
  periodY: number,
  seed: number
): number {
  const gx = x / cell;
  const gy = y / cell;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const h = (i: number, j: number): number =>
    hash2d(((i % periodX) + periodX) % periodX, ((j % periodY) + periodY) % periodY, seed);
  const a = h(x0, y0) + (h(x0 + 1, y0) - h(x0, y0)) * sx;
  const b = h(x0, y0 + 1) + (h(x0 + 1, y0 + 1) - h(x0, y0 + 1)) * sx;
  return a + (b - a) * sy;
}

/**
 * Era road surfaces (128 px across the road x 256 px along ~20 m of track):
 *  - vr: dark glowing cyber grid with node sparks & neon edge/lane lines
 *  - super16: banded flat tarmac (speed bands) with fine ordered-dither grain
 *  - advance: sharp painted circuit — clean grain, rubbered racing line, outlined paint
 *  - ultra64: sun-bleached asphalt with aggregate, tyre-wear lanes, patch seams & cracks
 * All low-contrast + dithered so NearestFilter stays crisp without shimmering stripes.
 */
export function createRoadTexture(theme: TrackTheme, era: EraId): THREE.CanvasTexture {
  const W = 128;
  const H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return toPixelTexture(canvas);

  ctx.imageSmoothingEnabled = false;
  const base = parseHexColor(theme.roadColor);
  const alt = parseHexColor(theme.roadAltColor);
  const line = parseHexColor(theme.roadLineColor);
  const glow = parseHexColor(theme.accentGlow);
  const white: Rgb = { r: 250, g: 250, b: 246 };
  const isGrid = era === 'vr' || Boolean(theme.gridOverlay);

  // Ultra 64 asphalt repair patches [x, y, w, h] & hairline crack pixels (deterministic)
  const patches: Array<[number, number, number, number]> = [
    [18, 22, 30, 44],
    [74, 120, 34, 26],
    [30, 178, 22, 52],
  ];
  const crackSet = new Set<number>();
  if (era === 'ultra64') {
    for (let k = 0; k < 4; k++) {
      let cx = 14 + Math.floor(hash2d(k, 3, 909) * 100);
      let cy = Math.floor(hash2d(k, 7, 909) * H);
      for (let step = 0; step < 34; step++) {
        crackSet.add(((cy + H) % H) * W + cx);
        cy += 1;
        const r = hash2d(k * 97 + step, 11, 919);
        cx += r < 0.33 ? -1 : r > 0.66 ? 1 : 0;
        cx = Math.max(12, Math.min(W - 13, cx));
      }
    }
  }
  const bleach: Rgb = { r: 156, g: 154, b: 148 };
  const sunBase = mixRgb(base, bleach, 0.24);
  const sunAlt = mixRgb(alt, bleach, 0.24);

  const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const grain = hash2d(x, y, 71);
      const mottle = tileNoise(x, y, 32, W / 32, H / 32, 19);
      const d = bayer4(x, y);
      let c: Rgb;
      // True on lane / edge paint pixels (receives subtle scuffing below)
      let painted = false;

      if (isGrid) {
        // Neon cyber grid: dithered deep tarmac + glowing grid lines & bright nodes
        c = mottle * 0.55 + (grain - 0.5) * 0.2 > d ? alt : base;
        const gx = x % 16 === 0;
        const gy = y % 16 === 0;
        if (gx || gy) c = mixRgb(base, glow, x % 64 === 0 || y % 64 === 0 ? 0.62 : 0.34);
        else if (x % 16 === 1 || y % 16 === 1) c = mixRgb(c, glow, 0.1);
        if (gx && gy) c = mixRgb(glow, white, 0.45);
        if (x < 5 || x >= W - 5) {
          c = x === 2 || x === W - 3 ? mixRgb(glow, white, 0.5) : glow;
          painted = true;
        } else if (x === 5 || x === W - 6) {
          c = scaleRgb(base, 0.5);
        }
        if (x >= 62 && x <= 65 && y % 128 < 60) {
          c = x === 62 || x === 65 ? glow : mixRgb(glow, white, 0.55);
          painted = true;
        }
      } else if (era === 'super16') {
        // Flat-plane banded tarmac: 16px speed bands with dithered band edges
        const band = (y >> 4) & 1;
        const by = y & 15;
        const bandEdge = by < 2 ? 0.5 : 1;
        const bandTone = band === 1 && bayer4(x, y) <= bandEdge ? scaleRgb(base, 1.07, 3) : base;
        c = grain * 0.55 + mottle * 0.25 > 0.62 + d * 0.2 ? mixRgb(bandTone, alt, 0.6) : bandTone;
        if (x < 6 || x >= W - 6) {
          c = ((y >> 4) & 1) === 0 ? line : white;
          painted = true;
        } else if (x === 6 || x === W - 7) {
          c = scaleRgb(base, 0.55);
        }
        if (x >= 62 && x <= 65 && y % 128 < 64) {
          c = line;
          painted = true;
        }
      } else if (era === 'advance') {
        // Sharp painted circuit: clean grain, rubbered racing line, outlined paint
        c = 0.12 + (grain - 0.5) * 0.35 + mottle * 0.18 > d ? alt : base;
        const rl = Math.abs(x - 46) / 9;
        if (rl < 1 && 1 - rl + mottle * 0.2 > d * 0.9) c = scaleRgb(c, 0.9);
        const edgeOuter = x >= 3 && x <= 6;
        const edgeOuterR = x >= W - 7 && x <= W - 4;
        const edgeInner = x === 8 || x === 9 || x === W - 10 || x === W - 9;
        if (edgeOuter || edgeOuterR) {
          c = white;
          painted = true;
        } else if (edgeInner) {
          c = line;
          painted = true;
        } else if (x <= 2 || x >= W - 3 || x === 7 || x === 10 || x === W - 8 || x === W - 11) {
          c = { r: 30, g: 26, b: 30 }; // crisp paint outline / gutter
        }
        const dashY = y % 128;
        if (x >= 62 && x <= 65 && dashY < 72) {
          c = line;
          painted = true;
        } else if ((x === 61 || x === 66) && dashY < 72) {
          c = scaleRgb(base, 0.62);
        } else if (x >= 61 && x <= 66 && (dashY === 72 || dashY === 127)) {
          c = scaleRgb(base, 0.62);
        }
      } else {
        // Sun-bleached asphalt: dithered mottle + light aggregate + tyre wear lanes
        c = mottle * 0.6 + (grain - 0.5) * 0.28 > d ? sunAlt : sunBase;
        if (grain > 0.955) c = scaleRgb(c, 1.16, 8);
        else if (grain < 0.03) c = scaleRgb(c, 0.84);
        const wearA = 1 - Math.abs(x - 38) / 10;
        const wearB = 1 - Math.abs(x - 90) / 10;
        const wear = Math.max(wearA, wearB);
        if (wear > 0 && wear * 0.75 + (mottle - 0.5) * 0.3 > d) c = scaleRgb(c, 0.86);
        for (const [px, py, pw, ph] of patches) {
          if (x >= px && x < px + pw && y >= py && y < py + ph) {
            const onSeam = x === px || x === px + pw - 1 || y === py || y === py + ph - 1;
            // Low-contrast fresher patch tarmac so seams read without drawing a tiling grid
            c = onSeam
              ? scaleRgb(sunBase, x === px || y === py ? 0.8 : 1.05, 2)
              : grain > 0.5 + d * 0.3
                ? mixRgb(sunAlt, base, 0.35)
                : mixRgb(sunBase, base, 0.45);
          }
        }
        if (crackSet.has(y * W + x)) c = scaleRgb(c, 0.66);
        const worn = hash2d(x >> 1, y >> 1, 515) < 0.12;
        if (x < 5 || x >= W - 5) {
          c = worn ? mixRgb(white, sunBase, 0.45) : white;
          painted = true;
        } else if (x === 5 || x === W - 6) {
          c = scaleRgb(sunBase, 0.62);
        }
        if (x >= 62 && x <= 65 && y % 128 < 64) {
          c = worn ? mixRgb(white, sunBase, 0.4) : white;
          painted = true;
        }
      }

      if (painted && !isGrid && grain < 0.04) c = scaleRgb(c, 0.92);

      const o = (y * W + x) * 4;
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
      const d = bayer4(x, y);
      const mottle = tileNoise(x, y, 16, size / 16, size / 16, 37);
      const n = hash2d(x, y, 419);
      if (era === 'vr') {
        // Deep cyber void: dithered haze, faint grid, sparse star glints
        c = mottle * 0.7 > d ? b : a;
        if (x % 16 === 0 || y % 16 === 0) c = mixRgb(a, glow, x % 32 === 0 && y % 32 === 0 ? 0.8 : 0.42);
        else if (n > 0.985) c = mixRgb(b, glow, 0.6);
      } else if (era === 'super16' || theme.flatMode7) {
        // Flat-plane mowed grass squares with dithered seams + bright tufts
        const sq = ((x >> 4) + (y >> 4)) & 1;
        const edge = (x & 15) === 0 || (y & 15) === 0;
        c = sq ? b : a;
        if (edge && d > 0.5) c = mixRgb(a, b, 0.5);
        if (n > 0.93) c = scaleRgb(c, 1.14, 10);
        else if (n < 0.05) c = scaleRgb(c, 0.86);
      } else if (era === 'advance') {
        // Handheld-era crisp speckled ground with dithered ridges
        c = mottle * 0.8 + (n - 0.5) * 0.3 > d ? b : a;
        if ((y + (x >> 3)) % 12 === 0 && mottle > 0.45) c = scaleRgb(c, 0.82);
        if (n > 0.96) c = scaleRgb(c, 1.15, 10);
      } else {
        // Sunny grass: smooth dithered mottle + 3px blade tufts (no stripes)
        c = mottle * 0.85 + (n - 0.5) * 0.2 > d ? b : a;
        const tuft = hash2d(x >> 2, y >> 2, 431);
        if (tuft > 0.82 && (x & 3) === 1 && (y & 3) <= 2) c = scaleRgb(b, 1.12, 8);
        else if (tuft < 0.1 && (x & 3) === 2 && (y & 3) >= 1) c = scaleRgb(a, 0.84);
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
    const by = y & 31;
    for (let x = 0; x < w; x++) {
      // Rounded rumble profile across the curb (bright crown, darker shoulders)
      const crown = 1 - Math.abs(x - 7.5) / 8;
      let c = scaleRgb(base, 0.9 + crown * 0.16, crown * 6);
      // Bevel: light top edge bands / dark bottom edge bands on every block
      if (by <= 1) {
        c = scaleRgb(base, 1.18, by === 0 ? 34 : 20);
      } else if (by >= 29) {
        c = scaleRgb(base, by === 31 ? 0.42 : 0.62);
      } else if (by === 2) {
        c = scaleRgb(base, 1.06, 8);
      }
      if (x === 0 || x === w - 1) {
        c = scaleRgb(c, 0.6);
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
  // Per-era glow ramps: [background, outer glow, mid glow, hot core, side rail]
  const ramps: Record<EraId, [string, string, string, string, string]> = {
    vr: ['#070b24', '#3b1d8f', '#00f5ff', '#ffffff', '#ff2bd6'],
    super16: ['#2a1206', '#b3240e', '#ff9f1c', '#fff3a0', '#ffdd33'],
    advance: ['#1a0a06', '#8a1a08', '#ff5a1f', '#ffe08a', '#f6c445'],
    ultra64: ['#121a30', '#1d5fb8', '#ffcf24', '#ffffff', '#18a0fb'],
  };
  const ramp = (ramps[era] ?? ramps.vr).map((hex) => parseHexColor(hex));
  const [bg, outer, mid, core, rail] = ramp;

  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let c = (y & 3) === 0 ? scaleRgb(bg, 1.35, 6) : bg;
      if (x >= 6 && x < size - 6) {
        // Two forward-pointing chevrons per tile with stepped outer/mid/core glow
        const rel = (((y - Math.abs(x - size / 2 + 0.5) * 0.6) % 32) + 32) % 32;
        if (rel < 2 || (rel >= 11 && rel < 13)) c = outer;
        else if (rel < 4 || (rel >= 9 && rel < 11)) c = mid;
        else if (rel < 9) c = core;
        else if (rel < 16) c = mixRgb(bg, outer, 0.35); // trailing glow wake
      }
      if (x < 4 || x >= size - 4) {
        c = x === 1 || x === size - 2 ? core : (y & 7) < 4 ? rail : scaleRgb(rail, 0.55);
      } else if (x === 4 || x === size - 5) {
        c = scaleRgb(bg, 0.6);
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
