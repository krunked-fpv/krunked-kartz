// ============================================================================
// KRUNKED KARTZ — ERA TRACKSIDE PIXEL ART (NearestFilter, No Mips, sRGB)
// Crisp procedural canvas skins that dress the 4 eras' circuits:
//  1) Themed barrier skins (neon panels, striped blocks, hazard rails,
//     armco W-beams & painted tyre stacks)
//  2) Bold chevron corner arrow boards for sharp hairpins
//  3) Alpha-tested pixel sprites for cross-quad foliage (trunks + tintable crowns)
//  4) Building facades, pylon wraps, grandstand ad-boards & awnings
// ============================================================================

import * as THREE from 'three';
import type { EraId, TrackTheme } from '../contracts/index.js';

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function hexRgb(hex: string): Rgb {
  const clean = (hex || '').trim().replace(/^#/, '');
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16) || 0,
      g: parseInt(clean[1] + clean[1], 16) || 0,
      b: parseInt(clean[2] + clean[2], 16) || 0,
    };
  }
  const n = parseInt(clean.slice(0, 6), 16);
  if (Number.isNaN(n)) return { r: 200, g: 200, b: 200 };
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  return {
    r: clamp255(a.r + (b.r - a.r) * k),
    g: clamp255(a.g + (b.g - a.g) * k),
    b: clamp255(a.b + (b.b - a.b) * k),
  };
}

function shade(c: Rgb, f: number, lift = 0): Rgb {
  return { r: clamp255(c.r * f + lift), g: clamp255(c.g * f + lift), b: clamp255(c.b * f + lift) };
}

function grey(v: number): Rgb {
  const k = clamp255(v);
  return { r: k, g: k, b: k };
}

function hash(x: number, y: number, seed = 1337): number {
  let n = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5] as const;

/** Ordered 4x4 Bayer threshold in (0, 1) for crisp retro dithering. */
function bayer(x: number, y: number): number {
  return (BAYER4[((y & 3) << 2) | (x & 3)] + 0.5) / 16;
}

const INK: Rgb = { r: 18, g: 16, b: 26 };
const WHITE: Rgb = { r: 255, g: 255, b: 255 };

/** Tiny RGBA pixel raster blitted once into a canvas (no per-pixel fillRect churn). */
class PixelBuffer {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8ClampedArray;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.data = new Uint8ClampedArray(w * h * 4);
  }

  set(x: number, y: number, c: Rgb, a = 255): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const o = (y * this.w + x) * 4;
    this.data[o] = c.r;
    this.data[o + 1] = c.g;
    this.data[o + 2] = c.b;
    this.data[o + 3] = a;
  }
}

function bufferToTexture(buf: PixelBuffer, repeat: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = buf.w;
  canvas.height = buf.h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    const img = ctx.createImageData(buf.w, buf.h);
    img.data.set(buf.data);
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Paints a masked sprite: interior pixels via shadeFn, a crisp 1px outline ring around the
 * mask, and fully transparent background (alpha-tested in the material).
 */
function paintMaskedSprite(
  buf: PixelBuffer,
  mask: Uint8Array,
  shadeFn: (x: number, y: number) => Rgb,
  outline: Rgb
): void {
  const { w, h } = buf;
  const inside = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (inside(x, y)) {
        buf.set(x, y, shadeFn(x, y));
      } else if (inside(x - 1, y) || inside(x + 1, y) || inside(x, y - 1) || inside(x, y + 1)) {
        buf.set(x, y, outline);
      } else {
        buf.set(x, y, INK, 0);
      }
    }
  }
}

/** True when the pixel directly above (y-1) is outside the mask (sunlit rim). */
function isTopRim(mask: Uint8Array, w: number, x: number, y: number): boolean {
  return y === 0 || mask[(y - 1) * w + x] === 0;
}

// ============================================================================
// 1. THEMED BARRIER SKINS
// Canvas X runs ALONG the track, canvas Y runs from wall top (row 0) to base.
// ============================================================================

export type BarrierVariant = 'rail' | 'boundary';

export function createBarrierTexture(
  theme: TrackTheme,
  era: EraId,
  variant: BarrierVariant
): THREE.CanvasTexture {
  const W = 64;
  const H = 32;
  const buf = new PixelBuffer(W, H);
  const wall = hexRgb(theme.wallColor);
  const accent = hexRgb(theme.wallAccent);
  const curbA = hexRgb(theme.curbA);
  const curbB = hexRgb(theme.curbB);
  const glow = hexRgb(theme.accentGlow);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let c: Rgb;
      const n = hash(x, y, 4242);

      if (era === 'vr') {
        // Neon-trimmed cyber panels with faint circuit traces & glowing seams
        const base = shade(wall, 0.72);
        const px = x % 32;
        c = base;
        if ((y === 11 || y === 21) && px > 4 && px < 28 && hash(x >> 2, y, 5) > 0.3) {
          c = mix(base, accent, 0.3);
        }
        if ((px === 6 || px === 26) && y > 11 && y < 21) c = mix(base, accent, 0.22);
        if (n > 0.972) c = mix(base, accent, 0.5);
        if (px === 1) c = shade(base, 1.4, 12);
        else if (px === 31) c = shade(base, 0.5);
        else if (px === 0) c = mix(base, accent, 0.8);
        if (y === 0) c = mix(accent, WHITE, 0.55);
        else if (y === 1) c = accent;
        else if (y === 2) c = shade(base, 0.45);
        if (variant === 'boundary' && (y === 15 || y === 16)) {
          c = y === 15 ? mix(curbA, WHITE, 0.25) : curbA;
        }
        if (y >= H - 2) c = y === H - 1 ? shade(base, 0.5) : mix(accent, base, 0.3);
      } else if (era === 'super16') {
        // Bold striped block walls with chunky light-top / dark-bottom bevels
        const course = variant === 'boundary' ? 16 : 32;
        const row = Math.floor(y / course);
        const shifted = x + (row & 1) * 8;
        const bx = shifted % 16;
        const blockIdx = Math.floor(shifted / 16);
        const by = y % course;
        const baseC = ((blockIdx + row) & 1) === 0 ? accent : wall;
        c = baseC;
        if (n > 0.9) c = shade(baseC, 0.94);
        if (by <= 1 || bx === 1) c = shade(baseC, 1.16, 26);
        if (by >= course - 2 || bx === 15) c = shade(baseC, by === course - 1 ? 0.55 : 0.72);
        if (bx === 0 || by === 0) c = mix(baseC, INK, 0.62);
      } else if (era === 'advance') {
        // Sharp handheld-arcade hazard-striped rails with bolted steel beams
        const steel = mix(wall, { r: 188, g: 194, b: 210 }, 0.7);
        const hazardYellow = mix(accent, { r: 255, g: 214, b: 40 }, 0.35);
        const railAt = (ry: number): Rgb => {
          if (ry === 0) return mix(steel, WHITE, 0.6);
          if (ry <= 2) return shade(steel, 1.08, 6);
          if (ry === 3) return (x % 16 === 8 ? INK : x % 16 === 9 ? WHITE : steel);
          if (ry === 4) return shade(steel, 0.8);
          if (ry === 5) return shade(steel, 0.6);
          return INK;
        };
        if (y <= 6) {
          c = railAt(y);
        } else if (variant === 'rail' && y >= H - 7) {
          c = railAt(y - (H - 7));
        } else if (variant === 'rail' || (y >= 18 && y <= 27)) {
          const bandTop = variant === 'rail' ? 7 : 18;
          const bandBot = variant === 'rail' ? H - 8 : 27;
          const stripe = (((x + y) >> 3) & 1) === 0;
          c = stripe ? hazardYellow : { r: 26, g: 20, b: 24 };
          if (stripe && n > 0.93) c = shade(hazardYellow, 0.82); // worn paint chips
          if (y === bandTop || y === bandBot) c = INK;
        } else {
          // Concrete boundary wall body with fine aggregate
          c = shade(wall, 1.25 + (n - 0.5) * 0.12, 18);
          if (x % 32 === 0) c = shade(wall, 0.8);
          if (y === H - 1) c = shade(wall, 0.6);
        }
      } else {
        // Ultra 64: armco W-beam guardrail (rail) or painted tyre-stack wall (boundary)
        if (variant === 'rail') {
          const steel = mix(wall, { r: 204, g: 212, b: 224 }, 0.55);
          if (y <= 1) {
            c = y === 0 ? mix(accent, WHITE, 0.4) : accent;
          } else if (y <= 17) {
            const ry = (y - 2) % 8;
            const profile = [1.22, 1.1, 0.98, 0.84, 0.72, 0.86, 1.0, 1.12][ry];
            c = shade(steel, profile, ry === 0 ? 18 : 0);
            if (n > 0.95) c = shade(c, 0.9);
            // Amber reflector studs every 32px on the beam crest
            if (ry === 2 && (x % 32 === 14 || x % 32 === 15)) c = glow;
          } else {
            const px = x % 32;
            const isPost = px >= 13 && px <= 17;
            const back = mix({ r: 46, g: 58, b: 52 }, wall, 0.18);
            c = isPost
              ? px === 13
                ? shade(accent, 1.25, 20)
                : px === 17
                  ? shade(accent, 0.6)
                  : accent
              : shade(back, 1 - (y - 18) * 0.02);
            if (y === 18) c = INK;
            if (!isPost && y >= H - 3 && hash(x, y, 77) > 0.55) c = { r: 58, g: 138, b: 68 };
          }
        } else {
          const tx = x % 8;
          const ty = y % 8;
          const col = x >> 3;
          const dx = (tx - 3.5) / 4.0;
          const dy = (ty - 3.5) / 4.2;
          const inTyre = dx * dx * 0.55 + dy * dy <= 1.0 && !(tx === 0 && (ty === 0 || ty === 7));
          const paintIdx = col % 4;
          const rubber: Rgb = { r: 34, g: 35, b: 42 };
          const paint =
            paintIdx === 0 ? WHITE : paintIdx === 2 ? accent : paintIdx === 3 && (y >> 3) % 2 === 0 ? curbB : rubber;
          if (!inTyre) {
            c = { r: 12, g: 12, b: 16 };
          } else {
            c = paint;
            if (ty <= 1) c = shade(paint, 1.2, 30);
            else if (ty >= 6) c = shade(paint, 0.55);
            if (ty === 4) c = shade(c, 0.72); // tread groove
            if (n > 0.92) c = shade(c, 0.88);
          }
        }
      }
      buf.set(x, y, c);
    }
  }
  return bufferToTexture(buf, true);
}

// ============================================================================
// 2. CORNER CHEVRON ARROW BOARD (arrows point to the viewer's RIGHT)
// ============================================================================

export function createTurnArrowSignTexture(theme: TrackTheme, era: EraId): THREE.CanvasTexture {
  const W = 64;
  const H = 32;
  const buf = new PixelBuffer(W, H);

  let bg: Rgb;
  let arrow: Rgb;
  let edge: Rgb;
  let border: Rgb;
  if (era === 'vr') {
    bg = { r: 10, g: 8, b: 32 };
    arrow = hexRgb(theme.accentGlow);
    edge = mix(arrow, WHITE, 0.6);
    border = hexRgb(theme.curbA);
  } else if (era === 'super16') {
    bg = { r: 226, g: 34, b: 38 };
    arrow = WHITE;
    edge = { r: 92, g: 8, b: 14 };
    border = WHITE;
  } else if (era === 'advance') {
    bg = { r: 255, g: 210, b: 31 };
    arrow = { r: 20, g: 16, b: 24 };
    edge = { r: 150, g: 104, b: 0 };
    border = { r: 20, g: 16, b: 24 };
  } else {
    bg = { r: 246, g: 247, b: 250 };
    arrow = { r: 222, g: 30, b: 38 };
    edge = { r: 120, g: 10, b: 16 };
    border = { r: 222, g: 30, b: 38 };
  }

  const midY = (H - 1) * 0.5;
  const inArrow = (x: number, y: number): boolean => {
    if (y < 4 || y > H - 5) return false;
    for (let k = 0; k < 3; k++) {
      const left = 6 + k * 18 + (11 - Math.abs(y - midY)) * 0.62;
      const d = x - left;
      if (d >= 0 && d < 6.5) return true;
    }
    return false;
  };

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let c = bg;
      if (inArrow(x, y)) {
        c = arrow;
        // Bevelled highlight along the chevron's leading upper stroke
        if (!inArrow(x, y - 1)) c = mix(arrow, WHITE, era === 'advance' ? 0.15 : 0.35);
      } else if (inArrow(x - 1, y) || inArrow(x + 1, y) || inArrow(x, y - 1) || inArrow(x, y + 1)) {
        c = edge;
      } else if (era === 'vr' && (y & 3) === 0) {
        c = shade(bg, 1.6, 6); // holo scanlines
      }
      if (x <= 1 || y <= 1 || x >= W - 2 || y >= H - 2) c = border;
      if ((x === 2 || x === W - 3) && y > 1 && y < H - 2) c = shade(border, 0.6);
      buf.set(x, y, c);
    }
  }
  return bufferToTexture(buf, false);
}

// ============================================================================
// 3. ALPHA-TESTED PIXEL FOLIAGE SPRITES (cross-quad billboards)
// Crowns are painted in neutral greys so per-instance colour tints them;
// trunks carry their own bark palette (instance colour = white).
// ============================================================================

export type PropSpriteKind = 'treeCrown' | 'treeTrunk' | 'pineCrown' | 'palmCrown' | 'palmTrunk';

/** Pixel aspect (width / height) of each sprite so quads never stretch the art. */
export function getPropSpriteAspect(kind: PropSpriteKind): number {
  switch (kind) {
    case 'treeCrown':
      return 1;
    case 'treeTrunk':
      return 0.5;
    case 'pineCrown':
      return 32 / 48;
    case 'palmCrown':
      return 48 / 32;
    case 'palmTrunk':
      return 16 / 48;
    default:
      return 1;
  }
}

function crownBand(light: number, x: number, y: number): Rgb {
  const v = light + (bayer(x, y) - 0.5) * 0.22;
  if (v > 0.5) return grey(255);
  if (v > 0.1) return grey(218);
  if (v > -0.32) return grey(172);
  return grey(126);
}

export function createPropSpriteTexture(kind: PropSpriteKind, era: EraId): THREE.CanvasTexture {
  const sharp = era === 'advance';
  let W = 32;
  let H = 32;
  if (kind === 'treeTrunk') W = 16;
  if (kind === 'pineCrown') H = 48;
  if (kind === 'palmCrown') W = 48;
  if (kind === 'palmTrunk') {
    W = 16;
    H = 48;
  }
  const buf = new PixelBuffer(W, H);
  const mask = new Uint8Array(W * H);
  const crownOutline = grey(sharp ? 30 : 44);

  if (kind === 'treeCrown') {
    const lobes: Array<[number, number, number]> = [
      [16, 19, 10.5],
      [9, 15, 7.5],
      [23, 15, 7.5],
      [16, 9.5, 8],
      [10.5, 23, 6],
      [21.5, 23, 6],
    ];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        for (const [cx, cy, r] of lobes) {
          const dx = Math.abs(x + 0.5 - cx);
          const dy = Math.abs(y + 0.5 - cy);
          // Handheld-era crowns use a crisp octagonal metric for sharper silhouettes
          const d = sharp ? Math.max(dx, dy) * 0.62 + (dx + dy) * 0.4 : Math.hypot(dx, dy);
          if (d <= r) {
            mask[y * W + x] = 1;
            break;
          }
        }
      }
    }
    paintMaskedSprite(
      buf,
      mask,
      (x, y) => {
        let light = (-(x - 15.5) * 0.5 - (y - 14) * 0.9) / 14;
        if (hash(x >> 1, y >> 1, 811) > 0.78) light -= 0.38; // leaf clump shadows
        if (isTopRim(mask, W, x, y)) light += 0.45;
        return crownBand(light, x, y);
      },
      crownOutline
    );
  } else if (kind === 'pineCrown') {
    for (let t = 0; t < 4; t++) {
      const apexY = 1 + t * 10;
      const baseY = apexY + 15;
      const halfW = 6 + t * 3.1;
      for (let y = apexY; y <= Math.min(H - 1, baseY); y++) {
        const f = (y - apexY) / (baseY - apexY);
        const hw = f * halfW;
        for (let x = 0; x < W; x++) {
          const dx = Math.abs(x + 0.5 - 16);
          // Saw-tooth needle fringe on each tier's hem
          const notch = y >= baseY - 1 && ((x >> (sharp ? 1 : 2)) & 1) === 1 ? 1.5 : 0;
          if (dx <= hw - notch) mask[y * W + x] = 1;
        }
      }
    }
    paintMaskedSprite(
      buf,
      mask,
      (x, y) => {
        const tierPos = ((y - 1) % 10) / 10;
        let light = -(x - 15.5) / 9 * 0.7 + 0.1 - tierPos * 0.25;
        if (tierPos < 0.25 && y > 10) light -= 0.45; // shadow under the tier above
        if (hash(x, y >> 1, 233) > 0.86) light -= 0.3;
        return crownBand(light, x, y);
      },
      crownOutline
    );
  } else if (kind === 'palmCrown') {
    const cx = 24;
    const cy = 12;
    // [angle, length, droop] — arching side fronds, drooping low fronds & a short top tuft
    const fronds: Array<[number, number, number]> = [
      [Math.PI * 1.08, 20, 9],
      [Math.PI * 0.86, 21, 13],
      [Math.PI * 0.66, 15, 9],
      [Math.PI * 0.5, 8, 2],
      [Math.PI * 0.34, 15, 9],
      [Math.PI * 0.14, 21, 13],
      [-Math.PI * 0.08, 20, 9],
    ];
    for (let f = 0; f < fronds.length; f++) {
      const [a, len, droop] = fronds[f];
      for (let step = 0; step <= 40; step++) {
        const t = step / 40;
        const px = cx + Math.cos(a) * len * t;
        const py = cy - Math.sin(a) * len * t * 0.6 + t * t * droop;
        const rad = (1 - t) * 2.6 + 0.9;
        for (let oy = -3; oy <= 3; oy++) {
          for (let ox = -3; ox <= 3; ox++) {
            if (ox * ox + oy * oy > rad * rad) continue;
            const ix = Math.round(px + ox);
            const iy = Math.round(py + oy);
            if (ix >= 0 && iy >= 0 && ix < W && iy < H) mask[iy * W + ix] = 1;
          }
        }
        // Serrated leaflets hanging below each frond
        if (t > 0.25 && step % 3 === 0) {
          for (let k = 1; k <= (sharp ? 3 : 2); k++) {
            const ix = Math.round(px + (sharp ? k * 0.5 : 0));
            const iy = Math.round(py + 1 + k);
            if (ix >= 0 && iy >= 0 && ix < W && iy < H) mask[iy * W + ix] = 1;
          }
        }
      }
    }
    paintMaskedSprite(
      buf,
      mask,
      (x, y) => {
        const dCore = Math.hypot(x - cx, y - cy);
        if (dCore < 3.2) return grey(dCore < 1.6 ? 96 : 120); // shaded coconut cluster
        let light = 0.25 - (y - cy) / 10;
        if (isTopRim(mask, W, x, y)) light += 0.5;
        return crownBand(light, x, y);
      },
      crownOutline
    );
  } else {
    // Bark trunks (tree / palm) in their own palette
    const isPalm = kind === 'palmTrunk';
    const bark = isPalm ? { r: 186, g: 138, b: 82 } : sharp ? { r: 112, g: 62, b: 34 } : { r: 124, g: 76, b: 42 };
    const outline = isPalm ? { r: 70, g: 44, b: 22 } : { r: 44, g: 24, b: 14 };
    const centerAt = (y: number): number =>
      isPalm ? 7.5 + Math.sin((y / H) * 1.7) * 2.2 : 7.5; // palm crown sits centred atop the lean
    const halfAt = (y: number): number => {
      if (isPalm) return 1.6 + (y / H) * 1.2;
      if (y >= H - 5) return 2.6 + (y - (H - 5)) * 0.9; // root flare
      return 2.6;
    };
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (Math.abs(x + 0.5 - centerAt(y) - 0.5) <= halfAt(y)) mask[y * W + x] = 1;
      }
    }
    paintMaskedSprite(
      buf,
      mask,
      (x, y) => {
        const rel = (x + 0.5 - centerAt(y) - 0.5) / Math.max(1, halfAt(y));
        let c = rel < -0.45 ? shade(bark, 1.25, 14) : rel > 0.4 ? shade(bark, 0.66) : bark;
        if (isPalm) {
          const ring = y % 4;
          if (ring === 0) c = shade(c, 0.7);
          else if (ring === 1) c = shade(c, 1.12, 8);
        } else if (hash(x, y >> 2, 57) > 0.8) {
          c = shade(c, 0.78); // bark streaks
        }
        return c;
      },
      outline
    );
  }
  return bufferToTexture(buf, false);
}

// ============================================================================
// 4. BUILDING FACADES, PYLON WRAPS, GRANDSTAND AD-BOARDS & AWNINGS
// ============================================================================

export function createBuildingFacadeTexture(theme: TrackTheme, era: EraId): THREE.CanvasTexture {
  const S = 64;
  const buf = new PixelBuffer(S, S);
  const accent = hexRgb(theme.wallAccent);
  const glow = hexRgb(theme.accentGlow);
  const curbA = hexRgb(theme.curbA);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const n = hash(x, y, 606);
      let c: Rgb;
      if (era === 'vr') {
        const cx = x & 7;
        const cy = y & 7;
        const lit = hash(x >> 3, y >> 3, 31);
        c = { r: 30, g: 22, b: 58 };
        if (cx >= 2 && cx <= 5 && cy >= 2 && cy <= 5) {
          c = lit > 0.62 ? glow : lit > 0.4 ? curbA : lit > 0.3 ? mix(WHITE, glow, 0.3) : { r: 16, g: 12, b: 36 };
          if (lit > 0.3 && cy === 2) c = mix(c, WHITE, 0.35);
        }
        if (x % 32 === 0) c = accent;
        if (y <= 1) c = y === 0 ? mix(accent, WHITE, 0.5) : accent;
      } else if (era === 'super16') {
        c = grey(232);
        if ((y & 3) === 3 || (((y >> 2) & 1) === 0 ? x % 8 === 0 : x % 8 === 4)) c = grey(204); // brick courses
        const cx = x % 16;
        const cy = y % 16;
        if (cx >= 4 && cx <= 11 && cy >= 4 && cy <= 12) {
          c = cy === 4 || cx === 4 ? WHITE : { r: 112, g: 182, b: 255 };
          if (cx === 5 && cy === 5) c = WHITE;
          if (cx === 11 || cy === 12) c = { r: 52, g: 60, b: 92 };
        }
      } else if (era === 'advance') {
        c = grey(214 + (n - 0.5) * 10);
        const bx = x % 16;
        if (bx <= 1) c = bx === 0 ? shade(accent, 0.7) : accent;
        const cy = y % 12;
        if (bx >= 5 && bx <= 11 && cy >= 3 && cy <= 8) {
          const lit = hash(x >> 4, Math.floor(y / 12), 91) > 0.55;
          c = lit ? { r: 255, g: 209, b: 102 } : { r: 34, g: 28, b: 44 };
          if (cy === 3) c = mix(c, WHITE, 0.3);
        }
        if (cy === 11) c = grey(150);
      } else {
        // Sunny ultra64 stucco: sky-reflecting windows, white frames, striped ground-floor awning
        c = grey(240 + (n - 0.5) * 8);
        const cx = x % 16;
        const cy = y % 16;
        if (y < 52 && cx >= 3 && cx <= 12 && cy >= 4 && cy <= 11) {
          c = cy === 4 ? { r: 196, g: 232, b: 255 } : cy <= 6 ? { r: 128, g: 192, b: 244 } : { r: 72, g: 140, b: 214 };
          if (cx === 7 || cx === 8) c = WHITE; // mullion
        }
        if (y < 52 && cy === 15) c = grey(206);
        if (y >= 52) {
          c = ((x >> 2) & 1) === 0 ? accent : WHITE;
          if (y === 52) c = shade(c, 1.1, 20);
          if (y >= 58) c = y === 58 ? grey(60) : grey(98);
        }
      }
      buf.set(x, y, c);
    }
  }
  return bufferToTexture(buf, true);
}

export function createPylonTexture(theme: TrackTheme, era: EraId): THREE.CanvasTexture {
  const W = 32;
  const H = 64;
  const buf = new PixelBuffer(W, H);
  const accent = hexRgb(theme.wallAccent);
  const glow = hexRgb(theme.accentGlow);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const n = hash(x, y, 717);
      let c: Rgb;
      if (era === 'vr') {
        c = { r: 28, g: 20, b: 56 };
        if (x % 8 === 0) c = mix(c, glow, 0.3);
        const band = y % 16;
        if (band === 0) c = mix(glow, WHITE, 0.5);
        else if (band === 1) c = glow;
        else if (band === 2) c = mix(c, glow, 0.35);
      } else if (era === 'super16') {
        const stripe = (((x + y) >> 3) & 1) === 0;
        c = stripe ? accent : grey(244);
        if (((x + y) & 7) === 0) c = shade(c, 1.1, 18);
        if (((x + y) & 7) === 7) c = shade(c, 0.78);
      } else if (era === 'advance') {
        const seg = y % 32;
        if (seg <= 3) {
          c = seg === 0 ? grey(236) : seg === 3 ? grey(90) : grey(176);
        } else {
          c = (((x + y) >> 2) & 1) === 0 ? { r: 255, g: 206, b: 36 } : { r: 26, g: 20, b: 24 };
        }
      } else {
        c = grey(222 + (n - 0.5) * 14);
        if (y % 16 === 0) c = grey(178);
        if ((y >= 6 && y <= 9) || (y >= 54 && y <= 57)) c = y === 6 || y === 54 ? shade(accent, 1.15, 16) : accent;
      }
      buf.set(x, y, c);
    }
  }
  return bufferToTexture(buf, true);
}

export function createGrandstandFacadeTexture(theme: TrackTheme, era: EraId): THREE.CanvasTexture {
  const W = 64;
  const H = 32;
  const buf = new PixelBuffer(W, H);
  const boards = [hexRgb(theme.accentGlow), hexRgb(theme.curbA), hexRgb(theme.curbB), hexRgb(theme.wallAccent)];
  const body: Rgb = era === 'vr' ? { r: 26, g: 18, b: 52 } : era === 'advance' ? { r: 58, g: 46, b: 54 } : { r: 52, g: 60, b: 92 };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let c = body;
      if (y <= 2) c = y === 0 ? grey(236) : grey(170); // railing lip
      const panel = Math.floor(x / 16);
      const px = x % 16;
      if (y >= 7 && y <= 24 && px >= 1 && px <= 14) {
        const board = boards[panel % boards.length];
        c = board;
        if (y === 7 || px === 1) c = shade(board, 1.15, 22);
        if (y === 24 || px === 14) c = shade(board, 0.6);
        // Chunky pixel 'logo' glyph bars
        if (y >= 12 && y <= 19 && px >= 3 && px <= 12 && hash(px >> 1, (y - 12) >> 1, 300 + panel) > 0.42) {
          c = mix(board, era === 'vr' ? WHITE : INK, 0.78);
        }
      }
      if (y >= H - 3) c = shade(body, 0.6);
      buf.set(x, y, c);
    }
  }
  return bufferToTexture(buf, true);
}

/** Striped canopy awning; stripes alternate along canvas Y (texture v). */
export function createAwningTexture(theme: TrackTheme): THREE.CanvasTexture {
  const S = 32;
  const buf = new PixelBuffer(S, S);
  const a = hexRgb(theme.curbA);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const sy = y & 7;
      let c = ((y >> 3) & 1) === 0 ? a : grey(246);
      if (sy === 0) c = shade(c, 1.12, 18);
      else if (sy === 7) c = shade(c, 0.74);
      if (x === 0 || x === S - 1) c = shade(c, 0.85);
      buf.set(x, y, c);
    }
  }
  return bufferToTexture(buf, true);
}
