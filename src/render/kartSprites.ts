// ============================================================================
// KRUNKED KARTZ — 25-ANGLE PIXEL-CRISP KART BILLBOARD & ATTACHMENTS RENDERER
// Renders up to 8 karts + Time Trial ghost kart via custom NearestFilter GLSL
// ShaderMaterials with automatic Built-In RGBA vs Custom Pack pmap+LUT support,
// Drift/Boost rim-energy aura sheen, Golden invincibility (<5s blink warning),
// visual-only damped spring squash/rebound, boost wheelie pop, countdown idle
// purr, victory hops, crisp pixel-stepped contact shadows, distance-scaled rival
// silhouette rim + readability lift, orbiting melons, trailing item,
// layered holographic Beeta-Blokka aura, Relic crown + halo & bouncy balloons!
// ============================================================================

import * as THREE from 'three';
import {
  GOLDEN_BLINK_WARN_SEC,
  MAX_KARTS,
  SPRITESHEET_CONFIG,
  TRICK_CONFIG,
  type CharacterDef,
  type KartState,
  type PowerupId,
  type SimState,
} from '../contracts/index.js';
import {
  projectPointToSpline,
  wrapAngle,
  type CompiledTrack,
} from '../contracts/splineMath.js';
import type { PackManager, PackVisualAsset } from '../assets/packManager.js';

const KART_VERT = /* glsl */ `
varying vec2 vLocalUv;
varying float vViewDepth;
void main() {
  vLocalUv = uv;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vViewDepth = -mvPos.z;
  gl_Position = projectionMatrix * mvPos;
}
`;

const KART_FRAG = /* glsl */ `
uniform sampler2D uSpriteTex;
uniform sampler2D uPaletteTex;
uniform sampler2D uGoldenLutTex;
uniform vec2 uCellOrigin;
uniform vec2 uCellSize;
uniform float uSpriteMode;    // 0 = Full RGBA, 1 = Grayscale/Red pmap, 2 = RG-UV pmap
uniform float uPmapScale;     // 63.5 for 0..255 gray ramp, 255.0 for 0..63 index ramp
uniform float uGoldenMix;     // 0..1 golden invincibility overlay
uniform float uFlashMix;      // 0..1 hit white flash
uniform float uGhostAlpha;    // 1.0 opaque, ~0.52 for Time Trial ghost
uniform float uTireFlicker;   // 0 or 1 fallback pixel shimmer when sheet lacks frame 1
uniform vec3 uAuraColor;      // Drift tier / boost / slipstream rim-energy glow tint
uniform float uAuraMix;       // 0..1 rim-energy aura intensity
uniform float uTime;
uniform float uReadBoost;     // 0 = main viewport, 1 = tiny rear-view mirror inset

varying vec2 vLocalUv;
varying float vViewDepth;

// Rival silhouette clarity: fades in with camera distance (karts closer than
// ~16 units look exactly as authored) and is forced up inside the mirror inset.
const float CLARITY_NEAR = 16.0;
const float CLARITY_FAR = 70.0;
const vec3 SILHOUETTE_RIM = vec3(0.035, 0.03, 0.07);

float bayer2(vec2 a) {
  a = floor(a);
  return fract(a.x * 0.5 + a.y * a.y * 0.75);
}

float bayer4(vec2 a) {
  return bayer2(0.5 * a) * 0.25 + bayer2(a);
}

vec3 sampleLutIndex(sampler2D lut, float idx) {
  float clamped = clamp(floor(idx + 0.25), 0.0, 63.0);
  float col = mod(clamped, 8.0);
  float row = floor(clamped / 8.0);
  vec2 lutUv = vec2((col + 0.5) / 8.0, 1.0 - (row + 0.5) / 8.0);
  return texture2D(lut, lutUv).rgb;
}

// Helper used ONLY for the aura rim (uAuraMix > 0.01) and the distant-rival silhouette
// rim (clarity > 0) to detect exact sprite silhouette edges identically across
// Built-In RGBA (0), Grayscale pmap (1), and RG-UV pmap (2)!
float samplePixelSolid(vec2 localUv) {
  if (localUv.x < 0.004 || localUv.x > 0.996 || localUv.y < 0.004 || localUv.y > 0.996) {
    return 0.0;
  }
  vec4 s = texture2D(uSpriteTex, uCellOrigin + localUv * uCellSize);
  if (s.a < 0.35) {
    return 0.0;
  }
  if (uSpriteMode < 0.5) {
    return 1.0;
  }
  vec2 lutUv;
  if (uSpriteMode < 1.5) {
    float idx = s.r * uPmapScale;
    float clamped = clamp(floor(idx + 0.25), 0.0, 63.0);
    lutUv = vec2((mod(clamped, 8.0) + 0.5) / 8.0, 1.0 - (floor(clamped / 8.0) + 0.5) / 8.0);
  } else {
    lutUv = vec2(
      (floor(s.r * 7.999) + 0.5) / 8.0,
      (floor(s.g * 7.999) + 0.5) / 8.0
    );
  }
  return step(0.5, texture2D(uPaletteTex, lutUv).a);
}

// 1-screen-pixel dark outline OUTSIDE the silhouette: an empty fragment becomes a
// rim pixel if any 4-neighbour (at least one texel, and at least one screen pixel
// away so it survives minification at distance) is solid sprite.
float silhouetteRim(vec2 uv, vec2 stepUv) {
  float n = samplePixelSolid(uv + vec2(-stepUv.x, 0.0));
  n = max(n, samplePixelSolid(uv + vec2(stepUv.x, 0.0)));
  n = max(n, samplePixelSolid(uv + vec2(0.0, -stepUv.y)));
  n = max(n, samplePixelSolid(uv + vec2(0.0, stepUv.y)));
  return n;
}

void main() {
  // Screen-space texel footprint must be taken before any discard / branching
  vec2 rimStepUv = clamp(fwidth(vLocalUv), vec2(1.0 / 64.0), vec2(0.125));
  float clarity = smoothstep(CLARITY_NEAR, CLARITY_FAR, vViewDepth);
  clarity = max(clarity, uReadBoost);
  // Never outline the translucent Time Trial ghost
  clarity *= step(0.98, uGhostAlpha);

  // Clamp slightly inside cell to prevent NearestFilter bleeding from adjacent cells
  vec2 insetUv = clamp(vLocalUv, vec2(0.004), vec2(0.996));
  // Subtle bottom-band horizontal jitter when custom sheet only has 1 tire frame
  if (uTireFlicker > 0.5 && insetUv.y < 0.28) {
    insetUv.x = clamp(insetUv.x + 0.015625, 0.004, 0.996);
  }
  vec2 atlasUv = uCellOrigin + insetUv * uCellSize;
  vec4 raw = texture2D(uSpriteTex, atlasUv);

  vec3 col = vec3(0.0);
  vec2 pmapLutUv = vec2(0.5);
  bool isPmap = uSpriteMode > 0.5;
  bool solid = raw.a >= 0.35;

  if (solid) {
    if (uSpriteMode < 0.5) {
      // Built-In Full RGBA spritesheet
      col = raw.rgb;
    } else if (uSpriteMode < 1.5) {
      // Grayscale / Red-channel 64-index pmap
      float idx = raw.r * uPmapScale;
      float clamped = clamp(floor(idx + 0.25), 0.0, 63.0);
      pmapLutUv = vec2((mod(clamped, 8.0) + 0.5) / 8.0, 1.0 - (floor(clamped / 8.0) + 0.5) / 8.0);
      vec4 lutSample = texture2D(uPaletteTex, pmapLutUv);
      solid = lutSample.a >= 0.5;
      col = lutSample.rgb;
    } else {
      // RG-UV 8x8 pmap (OpenGL flipY=true matches PNG row 0 at v=7.5/8 directly!)
      pmapLutUv = vec2(
        (floor(raw.r * 7.999) + 0.5) / 8.0,
        (floor(raw.g * 7.999) + 0.5) / 8.0
      );
      vec4 lutSample = texture2D(uPaletteTex, pmapLutUv);
      solid = lutSample.a >= 0.5;
      col = lutSample.rgb;
    }
  }

  if (!solid) {
    // Distant / mirror rivals: ordered-dithered dark 1px rim fades in with distance
    if (clarity > 0.04 && step(bayer4(gl_FragCoord.xy) + 0.03, clarity) > 0.5) {
      if (silhouetteRim(insetUv, rimStepUv) > 0.5) {
        gl_FragColor = vec4(SILHOUETTE_RIM, 1.0);
        return;
      }
    }
    discard;
  }

  // Golden Invincibility LUT swap + radiant sunburst sheen & metallic glint
  if (uGoldenMix > 0.01) {
    vec3 goldCol;
    float sparkle = pow(0.5 + 0.5 * sin(uTime * 16.0 + vLocalUv.y * 14.0 - vLocalUv.x * 7.0), 4.0);
    if (isPmap) {
      goldCol = texture2D(uGoldenLutTex, pmapLutUv).rgb;
      float sheen = 0.16 * (0.5 + 0.5 * sin(uTime * 14.0 + vLocalUv.y * 10.0 + vLocalUv.x * 5.0));
      goldCol = clamp(
        goldCol + vec3(sheen, sheen * 0.85, sheen * 0.25) + vec3(0.32, 0.28, 0.14) * sparkle,
        0.0,
        1.0
      );
    } else {
      float luma = dot(col, vec3(0.299, 0.587, 0.114));
      if (luma < 0.08) {
        // Preserve crisp dark pixel outline as rich bronze-black
        goldCol = vec3(0.18, 0.09, 0.01);
      } else {
        float wave = 0.13 * sin(uTime * 13.0 + vLocalUv.y * 9.0 - vLocalUv.x * 4.0);
        float rampIdx = clamp((luma * 0.92 + 0.08 + wave) * 63.0, 4.0, 63.0);
        goldCol = sampleLutIndex(uGoldenLutTex, rampIdx);
        goldCol = clamp(goldCol + vec3(0.28, 0.24, 0.12) * sparkle, 0.0, 1.0);
      }
    }
    col = mix(col, goldCol, uGoldenMix);
  }

  // Drift Charge / Boost / Slipstream Rim-Energy Sheen
  if (uAuraMix > 0.01) {
    const float px = 1.0 / 64.0;
    float nL = samplePixelSolid(insetUv + vec2(-px, 0.0));
    float nR = samplePixelSolid(insetUv + vec2(px, 0.0));
    float nD = samplePixelSolid(insetUv + vec2(0.0, -px));
    float nU = samplePixelSolid(insetUv + vec2(0.0, px));
    float rim = 1.0 - min(min(nL, nR), min(nD, nU));
    float sweep = 0.5 + 0.5 * sin(uTime * 19.0 - vLocalUv.y * 13.0 + vLocalUv.x * 4.5);
    float rimPulse = 0.78 + 0.22 * sin(uTime * 24.0 + vLocalUv.y * 8.0);
    float bodyTint = sweep * 0.16 * uAuraMix;
    float rimBlend = clamp(rim * 0.76 * rimPulse * uAuraMix, 0.0, 0.88);
    col = mix(col, uAuraColor, clamp(bodyTint + rimBlend, 0.0, 0.9));
    col = clamp(col + uAuraColor * rim * uAuraMix * 0.34, 0.0, 1.0);
  }

  // Distance readability lift: gentle saturation + contrast + brightness so rivals pop
  // against dark asphalt and bright crest skies (zero effect on close-up karts)
  if (clarity > 0.01) {
    float lum = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 lifted = mix(vec3(lum), col, 1.18);
    lifted = clamp((lifted - 0.5) * 1.12 + 0.5 + 0.055, 0.0, 1.0);
    col = mix(col, lifted, clarity * 0.75);
  }

  // Hit flash highlight
  if (uFlashMix > 0.01) {
    col = mix(col, vec3(1.0, 0.98, 0.92), uFlashMix);
  }

  // Holographic ghost tint for Time Trial ghost kart
  if (uGhostAlpha < 0.98) {
    float scan = 0.86 + 0.14 * sin(vLocalUv.y * 42.0 - uTime * 9.0);
    col = mix(col, vec3(0.45, 0.92, 1.0), 0.42) * scan;
  }

  gl_FragColor = vec4(col, uGhostAlpha);
}
`;

export interface SpriteTextureMeta {
  texture: THREE.Texture;
  spriteMode: 0 | 1 | 2;
  pmapScale: number;
  flickerCellOffset: number;
}

function makeDummy1x1Texture(r: number, g: number, b: number, a: number): THREE.DataTexture {
  const data = new Uint8Array([r, g, b, a]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

let inspectScratchCanvas: HTMLCanvasElement | null = null;
let inspectScratchCtx: CanvasRenderingContext2D | null = null;

/**
 * Inspects a loaded 512x512 spritesheet once at cache time to determine:
 *  - Whether it is full RGBA (Built-In) or indexed pmap (Custom Pack)
 *  - Whether it contains a second tire-flicker frame in cells 32..56 or 25..49
 * Always performs readback through a dedicated `willReadFrequently: true` 2D scratch
 * canvas so GPU-accelerated source canvases NEVER trigger Canvas2D readback warnings.
 */
export function inspectSpritesheetAsset(asset: PackVisualAsset): {
  spriteMode: 0 | 1 | 2;
  pmapScale: number;
  flickerCellOffset: number;
} {
  const isCanvas = typeof HTMLCanvasElement !== 'undefined' && asset instanceof HTMLCanvasElement;
  const w = isCanvas ? asset.width || 512 : (asset as HTMLImageElement).naturalWidth || asset.width || 512;
  const h = isCanvas ? asset.height || 512 : (asset as HTMLImageElement).naturalHeight || asset.height || 512;
  const cellW = Math.max(1, Math.floor(w / SPRITESHEET_CONFIG.gridCols));
  const cellH = Math.max(1, Math.floor(h / SPRITESHEET_CONFIG.gridRows));

  const sampleCell = (cellIdx: number): ImageData | null => {
    const col = cellIdx % SPRITESHEET_CONFIG.gridCols;
    const row = Math.floor(cellIdx / SPRITESHEET_CONFIG.gridCols);
    if ((row + 1) * cellH > h || (col + 1) * cellW > w) return null;
    try {
      if (typeof document === 'undefined') return null;
      if (!inspectScratchCanvas) {
        inspectScratchCanvas = document.createElement('canvas');
        inspectScratchCanvas.width = cellW;
        inspectScratchCanvas.height = cellH;
        inspectScratchCtx = inspectScratchCanvas.getContext('2d', { willReadFrequently: true });
      } else if (inspectScratchCanvas.width !== cellW || inspectScratchCanvas.height !== cellH) {
        inspectScratchCanvas.width = cellW;
        inspectScratchCanvas.height = cellH;
      }
      if (!inspectScratchCtx) return null;
      inspectScratchCtx.clearRect(0, 0, cellW, cellH);
      inspectScratchCtx.drawImage(
        asset,
        col * cellW,
        row * cellH,
        cellW,
        cellH,
        0,
        0,
        cellW,
        cellH
      );
      return inspectScratchCtx.getImageData(0, 0, cellW, cellH);
    } catch {
      return null;
    }
  };

  const cell12 = sampleCell(12);
  let opaqueCount = 0;
  let grayOrRedCount = 0;
  let rgOnlyCount = 0;
  let maxR = 0;
  let rgDiffCount = 0;

  if (cell12) {
    const d = cell12.data;
    for (let i = 0; i < d.length; i += 8) {
      const a = d[i + 3];
      if (a < 128) continue;
      opaqueCount++;
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      if (r > maxR) maxR = r;
      if ((Math.abs(r - g) <= 3 && Math.abs(g - b) <= 3) || (g <= 4 && b <= 4)) {
        grayOrRedCount++;
      }
      if (b <= 6) {
        rgOnlyCount++;
        if (Math.abs(r - g) > 10) rgDiffCount++;
      }
    }
  }

  let spriteMode: 0 | 1 | 2 = 0;
  let pmapScale = 63.5;

  if (opaqueCount > 16) {
    if (rgOnlyCount / opaqueCount >= 0.95 && rgDiffCount > 4) {
      spriteMode = 2;
    } else if (grayOrRedCount / opaqueCount >= 0.92) {
      spriteMode = 1;
      pmapScale = maxR <= 64 ? 255.0 : 63.5;
    }
  }

  // Detect second tire-flicker frame:
  // - Retail RG pmap sheets pack 0..24 (frame 0) + 25..49 (frame 1)
  // - Built-In RGBA sheets pack 0..24 (frame 0) + 32..56 (frame 1)
  let flickerCellOffset = 0;
  if (spriteMode === 2) {
    const c37 = sampleCell(37);
    if (c37 && cell12) {
      const bgR = c37.data[0];
      const bgG = c37.data[1];
      let fg = 0;
      for (let i = 0; i < c37.data.length; i += 16) {
        if (c37.data[i] !== bgR || c37.data[i + 1] !== bgG) fg++;
      }
      flickerCellOffset = fg > 16 ? 25 : 0;
    }
  } else {
    const hasOpaque = (cellIdx: number): boolean => {
      const img = sampleCell(cellIdx);
      if (!img) return false;
      const d = img.data;
      let count = 0;
      for (let i = 3; i < d.length; i += 16) {
        if (d[i] >= 128) count++;
      }
      return count > 16;
    };
    if (hasOpaque(44)) {
      flickerCellOffset = 32;
    } else if (hasOpaque(37)) {
      flickerCellOffset = 25;
    }
  }

  return { spriteMode, pmapScale, flickerCellOffset };
}

export function createNearestTextureFromAsset(asset: PackVisualAsset): THREE.Texture {
  const tex = new THREE.Texture(asset);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  // Keep raw sRGB bytes directly for pixel-exact ShaderMaterial rendering
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createKartShaderMaterial(
  spriteTex: THREE.Texture,
  paletteTex: THREE.Texture,
  goldenTex: THREE.Texture,
  spriteMode: 0 | 1 | 2 = 0,
  pmapScale = 63.5
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: KART_VERT,
    fragmentShader: KART_FRAG,
    transparent: true,
    depthWrite: true,
    depthTest: true,
    side: THREE.DoubleSide,
    uniforms: {
      uSpriteTex: { value: spriteTex },
      uPaletteTex: { value: paletteTex },
      uGoldenLutTex: { value: goldenTex },
      uCellOrigin: { value: new THREE.Vector2(0.5, 0.75) },
      uCellSize: {
        value: new THREE.Vector2(1 / SPRITESHEET_CONFIG.gridCols, 1 / SPRITESHEET_CONFIG.gridRows),
      },
      uSpriteMode: { value: spriteMode },
      uPmapScale: { value: pmapScale },
      uGoldenMix: { value: 0 },
      uFlashMix: { value: 0 },
      uGhostAlpha: { value: 1.0 },
      uTireFlicker: { value: 0 },
      uAuraColor: { value: new THREE.Color(0, 0, 0) },
      uAuraMix: { value: 0 },
      uTime: { value: 0 },
      uReadBoost: { value: 0 },
    },
  });
}

/**
 * Computes exact 25-angle slice index (`0..24`, center `12` = directly behind kart)
 * given kart world position, kart visual yaw, and active camera position.
 */
export function computeKartAngleSlice(
  kartX: number,
  kartZ: number,
  kartYaw: number,
  camX: number,
  camZ: number
): number {
  const dx = camX - kartX;
  const dz = camZ - kartZ;
  const fwdX = Math.sin(kartYaw);
  const fwdZ = Math.cos(kartYaw);
  const rightX = -Math.cos(kartYaw);
  const rightZ = Math.sin(kartYaw);
  // dot(toCam, -fwd) = +1 when camera is directly behind kart
  const backDot = -(dx * fwdX + dz * fwdZ);
  const rightDot = dx * rightX + dz * rightZ;
  const theta = Math.atan2(rightDot, backDot); // -PI..PI, 0 = directly behind
  const norm = (theta / Math.PI) * 12 + SPRITESHEET_CONFIG.centerAngleIndex;
  const idx = Math.round(norm);
  return Math.max(0, Math.min(SPRITESHEET_CONFIG.angleSlices - 1, idx));
}

export function setKartMaterialCell(
  mat: THREE.ShaderMaterial,
  angleSlice: number,
  tireFrame: 0 | 1,
  flickerCellOffset: number
): void {
  const cellIdx = angleSlice + (flickerCellOffset > 0 && tireFrame === 1 ? flickerCellOffset : 0);
  const col = cellIdx % SPRITESHEET_CONFIG.gridCols;
  const row = Math.floor(cellIdx / SPRITESHEET_CONFIG.gridCols);
  const origin = mat.uniforms.uCellOrigin.value as THREE.Vector2;
  origin.set(
    col / SPRITESHEET_CONFIG.gridCols,
    1.0 - (row + 1) / SPRITESHEET_CONFIG.gridRows
  );
  mat.uniforms.uTireFlicker.value = flickerCellOffset === 0 && tireFrame === 1 ? 1.0 : 0.0;
}

const SHADOW_TEX_W = 30;
const SHADOW_TEX_H = 36;
const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/**
 * Crisp pixel-stepped elliptical contact shadow (no canvas, no blur): a dark
 * core, a mid ring, and an ordered-dithered outer ring. NearestFilter keeps each
 * texel chunky at roughly 2x the kart sprite pixel size.
 */
export function createContactShadowTexture(): THREE.DataTexture {
  const w = SHADOW_TEX_W;
  const h = SHADOW_TEX_H;
  const data = new Uint8Array(w * h * 4);
  const cx = w * 0.5;
  const cy = h * 0.5;
  const rx = w * 0.5 - 0.5;
  const ry = h * 0.5 - 0.5;
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const nx = (px + 0.5 - cx) / rx;
      const ny = (py + 0.5 - cy) / ry;
      const r = Math.sqrt(nx * nx + ny * ny);
      let alpha = 0;
      if (r < 0.56) {
        alpha = 0.7;
      } else if (r < 0.8) {
        alpha = 0.48;
      } else if (r < 1.0) {
        // Outer ring: 50% ordered dither for a hard-edged but soft-reading falloff
        const b = BAYER4[(py & 3) * 4 + (px & 3)];
        alpha = b < 8 ? 0.4 : 0;
      }
      const o = (py * w + px) * 4;
      data[o] = 8;
      data[o + 1] = 10;
      data[o + 2] = 20;
      data[o + 3] = Math.round(alpha * 255);
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createMelonStripeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 16;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#2bd45a';
    ctx.fillRect(0, 0, 32, 16);
    ctx.fillStyle = '#0f6e2c';
    for (let x = 0; x < 32; x += 4) {
      ctx.fillRect(x, 0, 2, 16);
      ctx.fillStyle = '#18913d';
      ctx.fillRect((x + 1) % 32, 2, 1, 12);
      ctx.fillStyle = '#0f6e2c';
    }
    ctx.fillStyle = '#9dffb0';
    ctx.fillRect(4, 3, 5, 2);
    ctx.fillRect(20, 3, 4, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBalloonGlossTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 16;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#e8e8e8';
    ctx.fillRect(0, 0, 16, 16);
    ctx.fillStyle = '#b8b8c4';
    ctx.fillRect(0, 11, 16, 5);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(3, 3, 4, 3);
    ctx.fillRect(4, 2, 2, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const BALLOON_COLORS = ['#ff2e55', '#29d8ff', '#ffe033', '#39e668', '#c84bff'];

interface KartRenderSlot {
  active: boolean;
  baseVisible: boolean;
  slotIndex: number;
  x: number;
  y: number;
  z: number;
  visualYaw: number;
  visualLean: number;
  tireFrame: 0 | 1;
  flickerOffset: number;
  spriteKey: string;
  paletteKey: string;
  // Visual-only spring animation state (NEVER mutates SimState!)
  springInit: boolean;
  prevGrounded: boolean;
  airTimeSec: number;
  springY: number;
  springVelY: number;
  prevBoostTimer: number;
  prevBoostTier: number;
  boostWheelie: number;
  // Meshes & materials
  billboard: THREE.Mesh;
  material: THREE.ShaderMaterial;
  shadow: THREE.Mesh;
  shadowMat: THREE.MeshBasicMaterial;
  shieldAura: THREE.Mesh;
  shieldWire: THREE.Mesh;
  shieldRing: THREE.Mesh;
  relicCrown: THREE.Mesh;
  relicHalo: THREE.Mesh;
  trailingMesh: THREE.Mesh;
  trailingMat: THREE.MeshLambertMaterial;
  orbitMelons: THREE.Mesh[];
  balloons: THREE.Mesh[];
}

export class KartSpriteManager {
  readonly root = new THREE.Group();
  private readonly packManager: PackManager;
  private readonly spriteCache = new Map<string, SpriteTextureMeta>();
  private readonly paletteCache = new Map<string, THREE.Texture>();
  private goldenLutTex: THREE.Texture | null = null;
  private readonly dummyTex: THREE.DataTexture;

  private readonly billboardGeo: THREE.PlaneGeometry;
  private readonly shadowGeo: THREE.PlaneGeometry;
  private readonly shadowTex: THREE.DataTexture;
  private readonly melonGeo: THREE.SphereGeometry;
  private readonly melonMat: THREE.MeshLambertMaterial;
  private readonly trailGeo: THREE.SphereGeometry;
  private readonly shieldGeo: THREE.IcosahedronGeometry;
  private readonly shieldMat: THREE.MeshBasicMaterial;
  private readonly shieldWireGeo: THREE.IcosahedronGeometry;
  private readonly shieldWireMat: THREE.MeshBasicMaterial;
  private readonly shieldRingGeo: THREE.TorusGeometry;
  private readonly shieldRingMat: THREE.MeshBasicMaterial;
  private readonly relicGeo: THREE.OctahedronGeometry;
  private readonly relicMat: THREE.MeshBasicMaterial;
  private readonly relicHaloGeo: THREE.TorusGeometry;
  private readonly relicHaloMat: THREE.MeshBasicMaterial;
  private readonly balloonGeo: THREE.SphereGeometry;
  private readonly balloonMats: THREE.MeshLambertMaterial[];

  private readonly slots: KartRenderSlot[] = [];
  private readonly ghostSlot: KartRenderSlot;
  /**
   * True while the 3D Arcade rigs draw the karts: billboards + contact shadows stay
   * hidden, but shields, melons, balloons, relic crowns and trailing items still sync.
   */
  private billboardsHidden = false;

  // Scratch vectors (zero per-frame allocations!)
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpRollQuat = new THREE.Quaternion();
  private readonly tmpZAxis = new THREE.Vector3(0, 0, 1);

  constructor(packManager: PackManager) {
    this.packManager = packManager;
    this.dummyTex = makeDummy1x1Texture(255, 255, 255, 255);

    // Bottom-center pivoted kart quad (y=0 sits cleanly on tires!)
    this.billboardGeo = new THREE.PlaneGeometry(2.35, 2.35);
    this.billboardGeo.translate(0, 1.12, 0);

    // Sized to the kart's tire footprint (sprite body spans ~80% of the 2.35 quad)
    this.shadowGeo = new THREE.PlaneGeometry(1.95, 2.4);
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.shadowTex = createContactShadowTexture();

    const melonTex = createMelonStripeTexture();
    const balloonTex = createBalloonGlossTexture();
    this.melonGeo = new THREE.SphereGeometry(0.32, 10, 8);
    this.melonMat = new THREE.MeshLambertMaterial({ map: melonTex });
    this.trailGeo = new THREE.SphereGeometry(0.38, 10, 8);

    // Layered Beeta-Blokka Holographic Energy Bubble (translucent shell + outer wireframe + energy ring)
    this.shieldGeo = new THREE.IcosahedronGeometry(1.52, 1);
    this.shieldMat = new THREE.MeshBasicMaterial({
      color: '#3cf0ff',
      wireframe: false,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.shieldWireGeo = new THREE.IcosahedronGeometry(1.66, 1);
    this.shieldWireMat = new THREE.MeshBasicMaterial({
      color: '#a8fbff',
      wireframe: true,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    });

    this.shieldRingGeo = new THREE.TorusGeometry(1.74, 0.055, 6, 24);
    this.shieldRingGeo.rotateX(Math.PI / 2);
    this.shieldRingMat = new THREE.MeshBasicMaterial({
      color: '#7ef8ff',
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });

    // Relic Crown + Golden Halo Ring beneath it
    this.relicGeo = new THREE.OctahedronGeometry(0.45, 0);
    this.relicMat = new THREE.MeshBasicMaterial({ color: '#ffe03b' });

    this.relicHaloGeo = new THREE.TorusGeometry(0.68, 0.055, 6, 20);
    this.relicHaloGeo.rotateX(Math.PI / 2);
    this.relicHaloMat = new THREE.MeshBasicMaterial({
      color: '#ffef78',
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });

    this.balloonGeo = new THREE.SphereGeometry(0.24, 8, 6);
    this.balloonMats = BALLOON_COLORS.map(
      (hex) => new THREE.MeshLambertMaterial({ color: hex, map: balloonTex })
    );

    for (let i = 0; i < MAX_KARTS; i++) {
      this.slots.push(this.createSlot(i, false));
    }
    this.ghostSlot = this.createSlot(-1, true);
  }

  private createSlot(slotIndex: number, isGhost: boolean): KartRenderSlot {
    const material = createKartShaderMaterial(
      this.dummyTex,
      this.dummyTex,
      this.dummyTex,
      0,
      63.5
    );
    if (isGhost) {
      material.uniforms.uGhostAlpha.value = 0.52;
      material.depthWrite = false;
    }

    const billboard = new THREE.Mesh(this.billboardGeo, material);
    billboard.visible = false;
    billboard.frustumCulled = false;
    this.root.add(billboard);

    // Per-slot material so each kart's shadow can lighten independently while airborne
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -5,
      polygonOffsetUnits: -5,
    });
    if (isGhost) shadowMat.opacity = 0.6;
    const shadow = new THREE.Mesh(this.shadowGeo, shadowMat);
    shadow.visible = false;
    shadow.renderOrder = 2;
    this.root.add(shadow);

    const shieldAura = new THREE.Mesh(this.shieldGeo, this.shieldMat);
    shieldAura.visible = false;
    shieldAura.renderOrder = 5;
    this.root.add(shieldAura);

    const shieldWire = new THREE.Mesh(this.shieldWireGeo, this.shieldWireMat);
    shieldWire.visible = false;
    shieldWire.renderOrder = 6;
    this.root.add(shieldWire);

    const shieldRing = new THREE.Mesh(this.shieldRingGeo, this.shieldRingMat);
    shieldRing.visible = false;
    shieldRing.renderOrder = 6;
    this.root.add(shieldRing);

    const relicCrown = new THREE.Mesh(this.relicGeo, this.relicMat);
    relicCrown.visible = false;
    this.root.add(relicCrown);

    const relicHalo = new THREE.Mesh(this.relicHaloGeo, this.relicHaloMat);
    relicHalo.visible = false;
    relicHalo.renderOrder = 4;
    this.root.add(relicHalo);

    const trailingMat = new THREE.MeshLambertMaterial({ color: '#27c952' });
    const trailingMesh = new THREE.Mesh(this.trailGeo, trailingMat);
    trailingMesh.visible = false;
    this.root.add(trailingMesh);

    const orbitMelons: THREE.Mesh[] = [];
    for (let m = 0; m < 3; m++) {
      const melon = new THREE.Mesh(this.melonGeo, this.melonMat);
      melon.visible = false;
      this.root.add(melon);
      orbitMelons.push(melon);
    }

    const balloons: THREE.Mesh[] = [];
    for (let b = 0; b < 5; b++) {
      const bal = new THREE.Mesh(this.balloonGeo, this.balloonMats[b % this.balloonMats.length]);
      bal.visible = false;
      this.root.add(bal);
      balloons.push(bal);
    }

    return {
      active: false,
      baseVisible: false,
      slotIndex,
      x: 0,
      y: 0,
      z: 0,
      visualYaw: 0,
      visualLean: 0,
      tireFrame: 0,
      flickerOffset: 32,
      spriteKey: '',
      paletteKey: '',
      springInit: false,
      prevGrounded: true,
      airTimeSec: 0,
      springY: 0,
      springVelY: 0,
      prevBoostTimer: 0,
      prevBoostTier: 0,
      boostWheelie: 0,
      billboard,
      material,
      shadow,
      shadowMat,
      shieldAura,
      shieldWire,
      shieldRing,
      relicCrown,
      relicHalo,
      trailingMesh,
      trailingMat,
      orbitMelons,
      balloons,
    };
  }

  /** Hides kart billboards + shadows (3D Arcade style) while keeping attachments live. */
  setBillboardsHidden(hidden: boolean): void {
    if (this.billboardsHidden === hidden) return;
    this.billboardsHidden = hidden;
    if (hidden) {
      for (const slot of this.slots) {
        slot.billboard.visible = false;
        slot.shadow.visible = false;
      }
      this.ghostSlot.billboard.visible = false;
      this.ghostSlot.shadow.visible = false;
    }
  }

  /**
   * Resets visual-only per-kart spring state on race/track reload.
   */
  resetVisualState(): void {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      s.springInit = false;
      s.prevGrounded = true;
      s.airTimeSec = 0;
      s.springY = 0;
      s.springVelY = 0;
      s.prevBoostTimer = 0;
      s.prevBoostTier = 0;
      s.boostWheelie = 0;
    }
  }

  private resolveSprite(key: string): SpriteTextureMeta | null {
    const cached = this.spriteCache.get(key);
    if (cached) return cached;

    const asset = this.packManager.getSpriteCanvasOrImage(key);
    if (!asset) return null;

    const info = inspectSpritesheetAsset(asset);
    const texture = createNearestTextureFromAsset(asset);
    const meta: SpriteTextureMeta = {
      texture,
      spriteMode: info.spriteMode,
      pmapScale: info.pmapScale,
      flickerCellOffset: info.flickerCellOffset,
    };
    this.spriteCache.set(key, meta);
    return meta;
  }

  private resolvePalette(key: string): THREE.Texture {
    const cached = this.paletteCache.get(key);
    if (cached) return cached;

    const asset = this.packManager.getPaletteCanvasOrImage(key);
    if (!asset) return this.dummyTex;

    const tex = createNearestTextureFromAsset(asset);
    this.paletteCache.set(key, tex);
    return tex;
  }

  private resolveGoldenLut(): THREE.Texture {
    if (this.goldenLutTex) return this.goldenLutTex;
    const asset = this.packManager.getPaletteCanvasOrImage('palette/golden');
    if (!asset) return this.dummyTex;
    this.goldenLutTex = createNearestTextureFromAsset(asset);
    return this.goldenLutTex;
  }

  private bindSlotAssets(slot: KartRenderSlot, spriteKey: string, paletteKey: string): void {
    const goldenTex = this.resolveGoldenLut();
    slot.material.uniforms.uGoldenLutTex.value = goldenTex;

    if (slot.spriteKey !== spriteKey) {
      const spriteMeta = this.resolveSprite(spriteKey);
      if (spriteMeta) {
        slot.spriteKey = spriteKey;
        slot.flickerOffset = spriteMeta.flickerCellOffset;
        slot.material.uniforms.uSpriteTex.value = spriteMeta.texture;
        slot.material.uniforms.uSpriteMode.value = spriteMeta.spriteMode;
        slot.material.uniforms.uPmapScale.value = spriteMeta.pmapScale;
      }
    }

    if (slot.paletteKey !== paletteKey) {
      const palTex = this.resolvePalette(paletteKey);
      slot.paletteKey = paletteKey;
      slot.material.uniforms.uPaletteTex.value = palTex;
    }
  }

  private colorForTrailingItem(item: PowerupId): string {
    switch (item) {
      case 'greenMelon':
      case 'tripleMelon':
        return '#27c952';
      case 'pineapple':
        return '#ffbd1f';
      case 'gelato':
        return '#ff79b0';
      case 'loconut':
        return '#8c4c24';
      case 'pumpking':
        return '#ff6e14';
      case 'tomato':
        return '#f01f31';
      default:
        return '#40e8ff';
    }
  }

  /**
   * Synchronizes kart world transforms, visual springs, shader aura/golden/flash
   * uniforms, shadows, and attached weapons/aura/balloons ONCE per frame from SimState.
   */
  syncFromState(
    state: SimState,
    characters: Record<string, CharacterDef>,
    interpAlpha: number,
    compiledTrack: CompiledTrack | null,
    timeSec: number,
    dt = 1 / 60
  ): void {
    const alpha = Math.max(0, Math.min(1, interpAlpha));
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const isBattle = state.mode === 'battle';
    const isCountdown = state.phase === 'countdown';

    for (let i = 0; i < MAX_KARTS; i++) {
      const slot = this.slots[i];
      const kart: KartState | undefined = state.karts[i];

      if (!kart || !kart.alive || kart.battleEliminated) {
        slot.active = false;
        this.hideSlot(slot);
        continue;
      }

      slot.active = true;
      slot.slotIndex = kart.slot;

      const charDef = characters[kart.characterId];
      const fallbackIdx = String((kart.slot % 30) + 1).padStart(2, '0');
      const spriteKey = charDef?.spriteKey ?? `kart/racer-${fallbackIdx}`;
      const paletteKey = charDef?.paletteKey ?? `palette/racer-${fallbackIdx}`;
      this.bindSlotAssets(slot, spriteKey, paletteKey);

      // Update visual-only spring animation state (never mutates SimState!)
      if (!slot.springInit) {
        slot.springInit = true;
        slot.prevGrounded = kart.grounded;
        slot.airTimeSec = 0;
        slot.springY = 0;
        slot.springVelY = 0;
        slot.prevBoostTimer = kart.boostTimer;
        slot.prevBoostTier = kart.boostTier;
        slot.boostWheelie = 0;
      } else {
        // 1) Air-to-ground landing squash & rebound
        if (!kart.grounded) {
          slot.airTimeSec = Math.min(2.0, slot.airTimeSec + safeDt);
        } else {
          if (!slot.prevGrounded && slot.airTimeSec > 0.06) {
            const impact = Math.min(1.0, 0.36 + slot.airTimeSec * 1.45);
            slot.springVelY -= 4.9 * impact;
          }
          slot.airTimeSec = 0;
        }
        slot.prevGrounded = kart.grounded;

        // 2) Boost launch stretch / wheelie pop
        const boostTriggered =
          kart.boostTimer > slot.prevBoostTimer + 0.14 ||
          (kart.boostTimer > 0 && kart.boostTier > slot.prevBoostTier);
        if (boostTriggered) {
          const t = Math.max(1, kart.boostTier);
          slot.springVelY += 2.8 + t * 0.85;
          slot.boostWheelie = Math.max(slot.boostWheelie, 0.42 + t * 0.22);
        }
        slot.prevBoostTimer = kart.boostTimer;
        slot.prevBoostTier = kart.boostTier;

        // Integrate damped harmonic squash-and-stretch spring
        const accel = -195 * slot.springY - 16.5 * slot.springVelY;
        slot.springVelY += accel * safeDt;
        slot.springY = Math.max(-0.26, Math.min(0.24, slot.springY + slot.springVelY * safeDt));
        slot.boostWheelie = Math.max(0, slot.boostWheelie - safeDt * 2.75);
      }

      // Interpolated world position + start-rev chassis shake
      const ix = kart.prevX + (kart.x - kart.prevX) * alpha;
      const iy = kart.prevY + (kart.y - kart.prevY) * alpha;
      const iz = kart.prevZ + (kart.z - kart.prevZ) * alpha;
      const dYaw = wrapAngle(kart.yaw - kart.prevYaw);
      const interpYaw = kart.prevYaw + dYaw * alpha;

      const sinYaw = Math.sin(interpYaw);
      const cosYaw = Math.cos(interpYaw);
      const fwdX = sinYaw;
      const fwdZ = cosYaw;
      const rightX = -cosYaw;
      const rightZ = sinYaw;

      const shake =
        kart.shakeOffset !== 0
          ? Math.sin(timeSec * 68 + kart.id * 2.1) * kart.shakeOffset
          : 0;
      const wx = ix + rightX * shake;
      const wz = iz + rightZ * shake;

      // Visual yaw includes drift slip angle, steering angle, ramp trick 360° spin & spinout rotation!
      let visualYaw = interpYaw + kart.driftAngleOffset - kart.visualSteer * 0.14;
      let trickRollTilt = 0;
      let trickLiftY = 0;
      let trickSquashBoost = 0;
      if (kart.trickAnimTimer > 0) {
        const progress = Math.max(0, Math.min(1, 1 - kart.trickAnimTimer / TRICK_CONFIG.animSec));
        // Snappy eased 360° mid-air spin + barrel-tilt flair!
        const eased = 1 - Math.pow(1 - progress, 2.2);
        const dir = kart.id % 2 === 0 ? 1 : -1;
        visualYaw += dir * eased * Math.PI * 2;
        trickRollTilt = dir * Math.sin(progress * Math.PI) * 2.4;
        trickLiftY = Math.sin(progress * Math.PI) * 0.42;
        trickSquashBoost = Math.sin(progress * Math.PI) * 0.16;
      }
      if (kart.spinoutTimer > 0) {
        visualYaw += kart.spinoutTimer * Math.PI * 5.2;
      }

      // Idle engine purr during countdown + joyful podium hop bounce when finished!
      let extraLiftY = slot.boostWheelie * 0.12 + trickLiftY;
      let purrSquash = 0;
      let victorySquash = 0;

      if (isCountdown) {
        const revAmp = 1.0 + Math.min(1.5, kart.startRevCharge * 1.1);
        purrSquash = Math.sin(timeSec * 44 + kart.id * 1.9) * 0.018 * revAmp;
        extraLiftY += Math.abs(Math.sin(timeSec * 22 + kart.id * 1.3)) * 0.022 * revAmp;
      } else if (kart.finished && kart.rank <= 3) {
        const hopSpeed = kart.rank === 1 ? 4.4 : 3.8;
        const hopPhase = (timeSec * hopSpeed + kart.id * 0.37) % 1.0;
        const hopArc = Math.sin(hopPhase * Math.PI);
        const hopHeight = kart.rank === 1 ? 0.38 : 0.24;
        extraLiftY += hopArc * hopHeight;
        // Stretch near apex, slight squash near landing!
        victorySquash = (hopArc - 0.32) * 0.14;
      }

      // Subtle boost wheelie tilt sway added to visualLean
      const wheelieTilt =
        slot.boostWheelie > 0.01
          ? Math.sin(timeSec * 28 + kart.id) * 0.16 * slot.boostWheelie
          : 0;

      slot.x = wx;
      slot.y = iy;
      slot.z = wz;
      slot.visualYaw = visualYaw;
      slot.visualLean = kart.visualLean + wheelieTilt + trickRollTilt;
      slot.tireFrame = kart.tireFlickerFrame;

      // Invulnerability pulse (keep kart always visible with bright arcade pulse instead of hiding!)
      const invulnPulse =
        kart.invulnTimer > 0 && kart.goldenTimer <= 0 && Math.floor(timeSec * 14) % 2 === 0
          ? 0.52
          : 0;

      slot.baseVisible = true;
      slot.billboard.visible = !this.billboardsHidden;
      slot.billboard.position.set(wx, iy + extraLiftY, wz);

      // Squash & stretch hop bounce + damped landing spring + boost stretch + flattened squish timer
      const baseSquash = Number.isFinite(kart.squashY) && kart.squashY > 0.1 ? kart.squashY : 1.0;
      const combinedY = Math.max(
        0.55,
        Math.min(
          1.38,
          baseSquash +
            slot.springY +
            slot.boostWheelie * 0.11 +
            purrSquash +
            victorySquash +
            trickSquashBoost
        )
      );
      let scaleY = combinedY;
      let scaleX = 1.0 / Math.sqrt(Math.max(0.45, combinedY));
      if (kart.squishTimer > 0) {
        scaleY *= 0.44;
        scaleX *= 1.38;
      }
      slot.billboard.scale.set(scaleX, scaleY, 1.0);

      // Shader uniforms: Golden invincibility (with < 5.0s blink warning!), Hit flash, & Drift/Boost Aura!
      let goldenMix = 0;
      if (kart.goldenTimer > 0) {
        if (kart.goldenTimer < GOLDEN_BLINK_WARN_SEC) {
          const blinkHz = kart.goldenTimer < 2.0 ? 14 : 8;
          goldenMix = Math.sin(timeSec * blinkHz * Math.PI) > -0.1 ? 1.0 : 0.12;
        } else {
          goldenMix = 1.0;
        }
      }
      slot.material.uniforms.uGoldenMix.value = goldenMix;

      const auraCol = slot.material.uniforms.uAuraColor.value as THREE.Color;
      let auraMix = 0;
      if (goldenMix > 0.15) {
        auraCol.setRGB(1.0, 0.92, 0.36);
        auraMix = 0.52 * goldenMix;
      } else if (kart.trickAnimTimer > 0 || kart.trickLandingBoostPending) {
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 28 + kart.id);
        auraCol.setRGB(1.0, 0.86 - pulse * 0.18, 0.18 + pulse * 0.78);
        auraMix = kart.trickAnimTimer > 0 ? 0.92 : 0.62;
      } else if (kart.boostTimer > 0) {
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 22 + kart.id);
        if (kart.boostTier >= 3) {
          auraCol.setRGB(1.0, 0.28 + pulse * 0.26, 0.72 - pulse * 0.52);
          auraMix = 0.86;
        } else if (kart.boostTier === 2) {
          auraCol.setRGB(1.0, 0.62, 0.14);
          auraMix = 0.76;
        } else {
          auraCol.setRGB(0.14, 0.94, 1.0);
          auraMix = 0.64;
        }
      } else if (kart.slipstreamActive) {
        auraCol.setRGB(0.48, 0.96, 1.0);
        auraMix = 0.62;
      } else if (kart.driftState !== 'none' && kart.driftTier > 0) {
        const pulse = 0.1 * Math.sin(timeSec * 18 + kart.id);
        if (kart.driftTier === 1) {
          auraCol.setRGB(0.08, 0.96, 1.0);
          auraMix = 0.56 + pulse;
        } else if (kart.driftTier === 2) {
          auraCol.setRGB(0.18, 1.0, 0.42);
          auraMix = 0.7 + pulse;
        } else {
          auraCol.setRGB(1.0, 0.46, 0.08);
          auraMix = 0.86 + pulse;
        }
      }
      slot.material.uniforms.uAuraMix.value = auraMix;

      const hitFlash = kart.hitFlashTimer > 0 ? Math.min(1, kart.hitFlashTimer * 4) : 0;
      slot.material.uniforms.uFlashMix.value = Math.max(hitFlash, invulnPulse);
      slot.material.uniforms.uTime.value = timeSec;

      // Ground-projected contact shadow (always directly beneath kart even mid-air!)
      let groundY = iy;
      if (!kart.grounded) {
        if (compiledTrack) {
          const proj = projectPointToSpline(compiledTrack, wx, wz, kart.splineT, iy);
          groundY = Math.min(iy, proj.elevationY);
        } else {
          groundY = Math.min(iy, 0);
        }
      }
      const airHeight = Math.max(0, iy + extraLiftY - groundY);
      // Grounded: full-strength tight footprint. Airborne: shrinks and lightens with height.
      const shadowScale = Math.max(0.45, 0.96 - airHeight * 0.09);
      slot.shadowMat.opacity = Math.max(0.38, 1.0 - airHeight * 0.14);
      slot.shadow.visible = !this.billboardsHidden;
      slot.shadow.position.set(wx, groundY + 0.045, wz);
      slot.shadow.rotation.y = interpYaw;
      slot.shadow.scale.set(shadowScale * scaleX, 1, shadowScale);

      // Orbiting Melons (0..3)
      const melonCount = Math.min(3, Math.max(0, kart.orbitMelons));
      for (let m = 0; m < 3; m++) {
        const mesh = slot.orbitMelons[m];
        if (m < melonCount) {
          const ang = timeSec * 4.4 + (m * Math.PI * 2) / Math.max(1, melonCount);
          mesh.visible = true;
          mesh.position.set(
            wx + Math.cos(ang) * 1.65,
            iy + 0.78 + Math.sin(timeSec * 6.5 + m * 2.1) * 0.08,
            wz + Math.sin(ang) * 1.65
          );
          mesh.rotation.y = ang * 2;
        } else {
          mesh.visible = false;
        }
      }

      // Rear Trailed Shield Item
      if (kart.trailingItem) {
        slot.trailingMesh.visible = true;
        slot.trailingMat.color.set(this.colorForTrailingItem(kart.trailingItem));
        slot.trailingMesh.position.set(
          wx - fwdX * 1.85,
          iy + 0.56 + Math.sin(timeSec * 8) * 0.07,
          wz - fwdZ * 1.85
        );
        slot.trailingMesh.rotation.y = timeSec * 3.5;
      } else {
        slot.trailingMesh.visible = false;
      }

      // Layered Beeta-Blokka Holographic Shield Aura Bubble + Counter-Rotating Wireframe & Ring
      if (kart.shieldActive) {
        const cy = iy + 1.06 + extraLiftY * 0.5;
        const pulse = 1.0 + Math.sin(timeSec * 10) * 0.05;
        slot.shieldAura.visible = true;
        slot.shieldAura.position.set(wx, cy, wz);
        slot.shieldAura.rotation.set(timeSec * 1.1, timeSec * 2.2, 0);
        slot.shieldAura.scale.setScalar(pulse);

        slot.shieldWire.visible = true;
        slot.shieldWire.position.set(wx, cy, wz);
        slot.shieldWire.rotation.set(-timeSec * 0.85, -timeSec * 1.75, timeSec * 0.65);
        slot.shieldWire.scale.setScalar(1.0 + Math.cos(timeSec * 9) * 0.04);

        slot.shieldRing.visible = true;
        slot.shieldRing.position.set(wx, cy, wz);
        slot.shieldRing.rotation.set(
          Math.sin(timeSec * 2.4 + kart.id) * 0.42,
          timeSec * 3.6,
          Math.cos(timeSec * 2.1 + kart.id) * 0.35
        );
        slot.shieldRing.scale.setScalar(pulse);
      } else {
        slot.shieldAura.visible = false;
        slot.shieldWire.visible = false;
        slot.shieldRing.visible = false;
      }

      // Battle Relic Crown + Subtle Golden Halo Ring beneath it
      if (kart.hasRelic) {
        const crownY = iy + 2.68 + Math.sin(timeSec * 6) * 0.14;
        slot.relicCrown.visible = true;
        slot.relicCrown.position.set(wx, crownY, wz);
        slot.relicCrown.rotation.set(0.18, timeSec * 3.8, 0);

        slot.relicHalo.visible = true;
        slot.relicHalo.position.set(wx, crownY - 0.42, wz);
        slot.relicHalo.rotation.set(
          Math.sin(timeSec * 3.2) * 0.12,
          -timeSec * 2.8,
          Math.cos(timeSec * 2.6) * 0.12
        );
        const haloPulse = 1.0 + Math.sin(timeSec * 7.5) * 0.08;
        slot.relicHalo.scale.setScalar(haloPulse);
      } else {
        slot.relicCrown.visible = false;
        slot.relicHalo.visible = false;
      }

      // Battle HP Balloon Pips above karts (lively spring bounce + speed sway!)
      const hpCount = isBattle ? Math.min(5, Math.max(0, kart.hp)) : 0;
      const speedTrail = Math.min(0.45, Math.abs(kart.forwardSpeed) * 0.014);
      for (let b = 0; b < 5; b++) {
        const bal = slot.balloons[b];
        if (b < hpCount) {
          const spread = (b - (hpCount - 1) * 0.5) * 0.44;
          const phase = timeSec * 6.4 + b * 1.35 + kart.id * 0.7;
          const bob = Math.sin(phase) * 0.14 + Math.sin(phase * 2.0) * 0.03;
          const sway = Math.cos(phase * 0.75) * 0.06;
          const squash = Math.sin(phase) * 0.08;
          bal.visible = true;
          bal.position.set(
            wx - fwdX * (0.76 + speedTrail) + rightX * (spread + sway),
            iy + 2.4 + bob + extraLiftY * 0.65,
            wz - fwdZ * (0.76 + speedTrail) + rightZ * (spread + sway)
          );
          bal.scale.set(1.0 - squash * 0.5, 1.0 + squash, 1.0 - squash * 0.5);
        } else {
          bal.visible = false;
        }
      }
    }

    // Time Trial Translucent Ghost Kart
    const ghost = state.ghostPlayback;
    if (ghost && ghost.active) {
      this.ghostSlot.active = true;
      const charDef = characters[ghost.tape.characterId];
      this.bindSlotAssets(
        this.ghostSlot,
        charDef?.spriteKey ?? 'kart/racer-01',
        charDef?.paletteKey ?? 'palette/racer-01'
      );
      this.ghostSlot.x = ghost.x;
      this.ghostSlot.y = ghost.y;
      this.ghostSlot.z = ghost.z;
      this.ghostSlot.visualYaw = ghost.yaw;
      this.ghostSlot.visualLean = 0;
      this.ghostSlot.tireFrame = (Math.floor(timeSec * 12) & 1) as 0 | 1;
      this.ghostSlot.baseVisible = true;
      this.ghostSlot.billboard.visible = !this.billboardsHidden;
      this.ghostSlot.billboard.position.set(ghost.x, ghost.y, ghost.z);
      this.ghostSlot.billboard.scale.set(1, 1, 1);
      this.ghostSlot.material.uniforms.uAuraMix.value = 0;
      this.ghostSlot.material.uniforms.uTime.value = timeSec;
      this.ghostSlot.shadow.visible = !this.billboardsHidden;
      this.ghostSlot.shadow.position.set(ghost.x, ghost.y + 0.04, ghost.z);
      this.ghostSlot.shadow.rotation.y = ghost.yaw;
      this.ghostSlot.shadow.scale.set(0.85, 1, 0.85);
    } else {
      this.ghostSlot.active = false;
      this.hideSlot(this.ghostSlot);
    }
  }

  private hideSlot(slot: KartRenderSlot): void {
    slot.baseVisible = false;
    slot.billboard.visible = false;
    slot.shadow.visible = false;
    slot.shieldAura.visible = false;
    slot.shieldWire.visible = false;
    slot.shieldRing.visible = false;
    slot.relicCrown.visible = false;
    slot.relicHalo.visible = false;
    slot.trailingMesh.visible = false;
    for (let m = 0; m < slot.orbitMelons.length; m++) slot.orbitMelons[m].visible = false;
    for (let b = 0; b < slot.balloons.length; b++) slot.balloons[b].visible = false;
  }

  private orientSingleSlot(
    slot: KartRenderSlot,
    camPos: THREE.Vector3,
    hideKartSlot: number,
    readBoost: number
  ): void {
    if (!slot.active) return;

    const hiddenByCockpit = hideKartSlot >= 0 && slot.slotIndex === hideKartSlot;
    slot.billboard.visible = slot.baseVisible && !hiddenByCockpit && !this.billboardsHidden;
    if (!slot.billboard.visible) {
      return;
    }
    slot.material.uniforms.uReadBoost.value = readBoost;

    // Cylindrical Y-axis billboard facing active viewport camera
    const dx = camPos.x - slot.x;
    const dz = camPos.z - slot.z;
    const facingYaw = Math.atan2(dx, dz);

    this.tmpQuat.setFromAxisAngle(this.tmpUp, facingYaw);
    if (Math.abs(slot.visualLean) > 0.005) {
      this.tmpRollQuat.setFromAxisAngle(this.tmpZAxis, -slot.visualLean * 0.14);
      this.tmpQuat.multiply(this.tmpRollQuat);
    }
    slot.billboard.quaternion.copy(this.tmpQuat);

    // Exact 25-angle azimuth lookup relative to THIS camera!
    const angleSlice = computeKartAngleSlice(slot.x, slot.z, slot.visualYaw, camPos.x, camPos.z);
    setKartMaterialCell(slot.material, angleSlice, slot.tireFrame, slot.flickerOffset);
  }

  /**
   * Updates billboard facing & 25-angle UV slices for the active camera viewport.
   * Call once per split-screen viewport right before `renderer.render(...)`.
   * `readBoost` (0..1) forces rival silhouette clarity up for tiny insets such as
   * the rear-view mirror, where even nearby karts cover only a handful of pixels.
   */
  orientForCamera(cameraPos: THREE.Vector3, hideKartSlot = -1, readBoost = 0): void {
    for (let i = 0; i < this.slots.length; i++) {
      this.orientSingleSlot(this.slots[i], cameraPos, hideKartSlot, readBoost);
    }
    this.orientSingleSlot(this.ghostSlot, cameraPos, -1, readBoost);
  }

  /**
   * Flushes cached GPU sprite & palette textures for instant Built-In <-> Custom Pack hot-swap.
   */
  refreshAssets(): void {
    for (const meta of this.spriteCache.values()) {
      meta.texture.dispose();
    }
    this.spriteCache.clear();
    for (const tex of this.paletteCache.values()) {
      tex.dispose();
    }
    this.paletteCache.clear();
    if (this.goldenLutTex) {
      this.goldenLutTex.dispose();
      this.goldenLutTex = null;
    }
    for (const slot of this.slots) {
      slot.spriteKey = '';
      slot.paletteKey = '';
    }
    this.ghostSlot.spriteKey = '';
    this.ghostSlot.paletteKey = '';
  }

  dispose(): void {
    this.refreshAssets();
    this.dummyTex.dispose();
    this.billboardGeo.dispose();
    this.shadowGeo.dispose();
    this.shadowTex.dispose();
    this.melonGeo.dispose();
    this.melonMat.dispose();
    this.trailGeo.dispose();
    this.shieldGeo.dispose();
    this.shieldMat.dispose();
    this.shieldWireGeo.dispose();
    this.shieldWireMat.dispose();
    this.shieldRingGeo.dispose();
    this.shieldRingMat.dispose();
    this.relicGeo.dispose();
    this.relicMat.dispose();
    this.relicHaloGeo.dispose();
    this.relicHaloMat.dispose();
    this.balloonGeo.dispose();
    for (const m of this.balloonMats) m.dispose();
    for (const slot of this.slots) {
      slot.material.dispose();
      slot.shadowMat.dispose();
      slot.trailingMat.dispose();
    }
    this.ghostSlot.material.dispose();
    this.ghostSlot.shadowMat.dispose();
    this.ghostSlot.trailingMat.dispose();
  }
}
