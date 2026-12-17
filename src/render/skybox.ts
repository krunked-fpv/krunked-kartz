// ============================================================================
// KRUNKED KARTZ — PROCEDURAL MULTI-ERA PIXEL SKY DOME
// Every sky direction is snapped to a virtual angular pixel grid (1280 columns
// around the horizon, square rows) so the backdrop reads as chunky 1x pixel art
// matching the kart sprites. Gradients are quantized into flat colour bands
// with 4x4 ordered (Bayer) dithering only at band boundaries; silhouettes are
// hard-edged with 2-3 flat shade bands, a lit 1px rim, and atmospheric depth
// (far layers hazier toward skyHorizon, near layers more saturated).
//  - vr:      neon sunset bands, sliced horizon sun with stepped halo rings,
//             pixel starfield, dithered aurora ribbon, 1px meteors, two-layer
//             wireframe mountains and a 1px scrolling cyber floor grid
//  - super16: banded 16-bit sky, plus-shaped sparkles, two-layer texel-stepped
//             pixel clouds, banded far/near parallax hills
//  - advance: sharp tiered sunset bands, hard sunset orb, wedge sunbeams,
//             stratus cloud bars, rising ember pixels, hazy far city tier and
//             near fortress skyline with blinking 2x2 windows & beacons
//  - ultra64: sunny banded sky, hard sun disc + stepped corona, two-layer
//             pixel cumulus, hazy far range, snow-capped alpine ridge, sea
//             strip with glints, and saturated near coastal headlands
// Cel-ink pass: the nearest silhouette layer of each daylight era carries a
// hand-inked contour (same ink as the karts / roadside props) and a two-band
// haze in the era's kart rim-light tint sits on the horizon, so the backdrop,
// the 3D world and the hero karts read as one inked arcade universe.
// ============================================================================

import * as THREE from 'three';
import type { EraId, TrackTheme } from '../contracts/index.js';
import { CEL_INK_HEX, HERO_CEL_PALETTES } from './kartGlbLoader.js';

const ERA_MODE_MAP: Record<EraId, number> = {
  vr: 0,
  super16: 1,
  advance: 2,
  ultra64: 3,
};

/** Horizon haze tint per era, taken from the hero kart rim-light pair. */
function eraHazeHex(era: EraId): number {
  const pal = HERO_CEL_PALETTES[era] ?? HERO_CEL_PALETTES.ultra64;
  return era === 'super16' ? pal.rimA : pal.rimB;
}

const SKY_VERT = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vWorldDir = normalize(position);
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPos;
}
`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uSkyTop;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyBottom;
uniform vec3 uAccentGlow;
uniform vec3 uSunColor;
uniform vec3 uRimHaze;
uniform vec3 uInk;
uniform float uTime;
uniform float uEraMode;
uniform float uPainted;

varying vec3 vWorldDir;

// Virtual sky pixel size in radians (1280 columns around the full horizon)
const float PIX = 6.2831853 / 1280.0;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float wrapAzDelta(float a, float b) {
  return mod(a - b + 3.14159265, 6.2831853) - 3.14159265;
}

// 4x4 ordered dither threshold in [0, 15/16]
float bayer2(vec2 a) {
  a = floor(a);
  return fract(a.x * 0.5 + a.y * a.y * 0.75);
}
float bayer4(vec2 a) {
  return bayer2(0.5 * a) * 0.25 + bayer2(a);
}

// Quantize t (0..1) into n flat bands; ordered dither only inside the top
// 'width' fraction of each band so boundaries step instead of blending.
float bandDither(float t, float n, float width, float bay) {
  float f = clamp(t, 0.0, 1.0) * n;
  float b = floor(f);
  float edge = clamp((f - b - (1.0 - width)) / max(width, 0.001), 0.0, 1.0);
  return min(n, b + step(bay + 0.03125, edge)) / n;
}

// Pixel-texel cloud field. tex = cloud texel id, ts = texel size in sky pixels,
// drift = whole-texel scroll offset (keeps motion pixel-stepped).
float cloudField(vec2 tex, vec2 ts, float drift, vec2 freq, float seed, float lo, float hi) {
  float tAz = (tex.x + drift + 0.5) * ts.x * PIX;
  float tY = (tex.y + 0.5) * ts.y * PIX;
  vec2 p = vec2(tAz * freq.x, tY * freq.y) + seed;
  float n = valueNoise(p) * 0.65 + valueNoise(p * 2.2 + 4.2) * 0.35;
  float env = smoothstep(lo, lo + 0.09, tY) * (1.0 - smoothstep(hi - 0.17, hi, tY));
  return n * env;
}

// --- Silhouette height functions (angular azimuth -> elevation) -------------
float vrFarRange(float az) {
  return 0.05 + 0.085 * abs(sin(az * 2.0 + 1.3)) + 0.03 * abs(sin(az * 7.0 + 0.2));
}
float vrNearRange(float az) {
  return 0.03 + 0.075 * abs(sin(az * 4.0 + 0.4)) + 0.045 * abs(sin(az * 9.0 - 1.1))
    + 0.025 * abs(sin(az * 19.0));
}
float u64FarRange(float az) {
  return 0.07 + 0.065 * abs(sin(az * 4.0 - 0.5)) + 0.034 * abs(sin(az * 10.0 + 1.4));
}
float u64Alpine(float az) {
  return 0.045 + 0.085 * abs(sin(az * 3.0 + 0.8)) + 0.042 * abs(sin(az * 8.0 - 0.4))
    + 0.022 * abs(sin(az * 17.0 + 1.3));
}
float u64Coast(float az) {
  return 0.006 + 0.03 * sin(az * 5.0 + 2.1) + 0.012 * sin(az * 13.0 + 0.4);
}
// Advance near fortress roofline (tower height + crenellation notch)
float advSkylineH(float az) {
  float slot = floor((az + 3.14159) * 14.0);
  float r = hash12(vec2(slot, 7.0));
  float h = 0.025 + step(0.42, r) * (0.04 + r * 0.08);
  return h + step(0.5, fract((az + 3.14159) * 42.0)) * 0.008;
}

// ============================================================================
// PAINTED SKY (3D Arcade): the same four era backdrops as smooth, anti-aliased
// cel paint. No pixel snapping, no dithering, no stair-stepped silhouettes:
// soft-edged flat gradient bands, puffy 3-tone cumulus wrapped seamlessly
// around the horizon, and far hazy silhouette layers that sit behind the real
// 3D landmark meshes. Everything hard-edged is resolved with screen-space
// derivatives so it stays clean from 720p to 4K. Classic pixel path: main().
// ============================================================================
const float TAU = 6.2831853;

// Anti-aliased step: 0 -> 1 across one screen pixel where d crosses 0
float aaStep(float d) {
  return clamp(d / max(fwidth(d), 1e-5) + 0.5, 0.0, 1.0);
}
// Anti-aliased contour of ~2*px screen pixels centred on d = 0
float aaLine(float d, float px) {
  return clamp(px + 0.5 - abs(d) / max(fwidth(d), 1e-5), 0.0, 1.0);
}
// n flat bands over t = 0..1 whose boundaries ease across 'soft' of a band
float celBands(float t, float n, float soft) {
  float f = clamp(t, 0.0, 1.0) * n;
  float b = floor(f);
  return min(n, b + smoothstep(1.0 - soft, 1.0, f - b)) / n;
}
// Value noise that tiles every 'period' cells in x (seamless around the horizon)
float valueNoiseWrap(vec2 p, float period) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float x0 = mod(i.x, period);
  float x1 = mod(i.x + 1.0, period);
  float a = hash12(vec2(x0, i.y));
  float b = hash12(vec2(x1, i.y));
  float c = hash12(vec2(x0, i.y + 1.0));
  float d = hash12(vec2(x1, i.y + 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbmWrap(vec2 p, float period) {
  float s = 0.0;
  float a = 0.5;
  for (int k = 0; k < 3; k++) {
    s += a * valueNoiseWrap(p, period);
    p = vec2(p.x * 2.0, p.y * 2.0 + 7.31);
    period *= 2.0;
    a *= 0.5;
  }
  return s / 0.875;
}
// Ridged (peaky) 1D noise around the horizon: u = 0..period
float ridgeWrap(float u, float period, float seed) {
  float s = 0.0;
  float a = 0.5;
  for (int k = 0; k < 3; k++) {
    float n = valueNoiseWrap(vec2(u, seed), period);
    s += a * (1.0 - abs(2.0 * n - 1.0));
    u *= 2.0;
    period *= 2.0;
    seed += 11.7;
    a *= 0.5;
  }
  return s / 0.875;
}

// One cel cloud layer wrapped around the horizon: rgb = paint, a = coverage.
// shaded > 0.5 adds a second sample for the sunlit crest / shaded underside.
vec4 paintCloudLayer(
  float az, float y, float period, float fy, float drift, float seed,
  float lo, float hi, float thresh, vec3 under, vec3 body, vec3 crest, float shaded
) {
  vec2 p = vec2((az / TAU + 0.5) * period + drift, y * fy + seed);
  float env = smoothstep(lo, lo + 0.05, y) * (1.0 - smoothstep(hi - 0.2, hi, y));
  float d = fbmWrap(p, period) * env;
  float m = aaStep(d - thresh);
  vec3 c = body;
  if (shaded > 0.5) {
    // Density change toward the sun / zenith: falling = lit crest, rising = underside
    float g = d - fbmWrap(p + vec2(0.1, 0.3), period) * env;
    c = mix(c, crest, smoothstep(0.03, 0.045, g));
    c = mix(c, under, smoothstep(0.022, 0.037, -g));
  } else {
    c = mix(crest, body, smoothstep(thresh + 0.01, thresh + 0.07, d));
  }
  return vec4(c, m);
}

// Layered hill paint: d = crest height - y (positive inside the silhouette)
vec3 paintHill(vec3 col, float d, vec3 base, float haze, float crestW) {
  vec3 c = mix(base, base * 0.8 + vec3(0.0, 0.01, 0.02), aaStep(d - crestW * 4.0));
  c = mix(base * 1.2 + vec3(0.06, 0.08, 0.02), c, aaStep(d - crestW));
  return mix(col, mix(c, uSkyHorizon, haze), aaStep(d));
}

// --- ERA 0: VR -------------------------------------------------------------
// Skyline roofline for slot-space u (one tower per unit) of a given layer seed
float vrSkylineH(float u, float seed, float tall) {
  float slot = floor(u);
  float fr = u - slot;
  float r = hash12(vec2(slot, seed));
  float gap = 0.06 + 0.16 * fract(r * 7.3);
  float inTower = step(gap, fr) * step(fr, 1.0 - gap);
  float h = 0.01 + inTower * step(0.3, r) * (0.014 + r * tall);
  // Setback crown on the taller towers + a needle spire on the tallest
  h += inTower * step(0.55, r) * step(0.3, fr) * step(fr, 0.7) * tall * 0.2;
  h += step(0.82, r) * step(abs(fr - 0.5), 0.03) * tall * 0.42;
  return h;
}

vec3 paintVr(vec3 dir, float az, float y, vec3 sunDir, float sunAng) {
  vec3 col = mix(uSkyHorizon, uSkyTop, celBands(pow(clamp(y, 0.0, 1.0), 0.55), 6.0, 0.3));

  // Neon sunset glow resting on the horizon in soft tiers
  float hz = 1.0 - clamp(y / 0.26, 0.0, 1.0);
  vec3 sunsetCol = mix(vec3(1.0, 0.22, 0.62), uAccentGlow, 0.25);
  col = mix(col, sunsetCol, celBands(hz * hz, 4.0, 0.45) * 0.58 * step(-0.02, y));

  // Round twinkling stars (stereographic cells: no seam, no grid snapping)
  vec2 sp = dir.xz / (1.0 + max(y, -0.5)) * 46.0;
  vec2 sid = floor(sp);
  float sh = hash12(sid);
  vec2 sc = sid + 0.5 + (vec2(hash12(sid + 7.7), hash12(sid + 3.1)) - 0.5) * 0.6;
  vec2 sdv = sp - sc;
  float sd = length(sdv);
  float sr = 0.04 + 0.055 * fract(sh * 91.7);
  float saa = length(fwidth(sp)) * 0.6;
  float twinkle = 0.55 + 0.45 * sin(uTime * (1.2 + fract(sh * 19.0) * 2.4) + sh * 40.0);
  float star = (1.0 - smoothstep(sr - saa, sr + saa, sd)) * step(0.6, sh);
  // 4-point glint on the brightest few
  float glint = (1.0 - smoothstep(0.0, sr * 0.3 + saa, min(abs(sdv.x), abs(sdv.y))))
    * (1.0 - smoothstep(sr, sr * 4.0, sd)) * step(0.94, sh);
  vec3 starTint = mix(vec3(0.78, 0.94, 1.0), vec3(1.0, 0.72, 0.95), fract(sh * 37.0));
  col = mix(col, starTint, clamp(star + glint, 0.0, 1.0) * twinkle * smoothstep(0.05, 0.2, y));

  // Smooth aurora ribbons: a bright core inside a wider veil, slow curtain shimmer
  float aCenter = 0.19 + 0.035 * sin(az * 3.0 + uTime * 0.42) + 0.018 * sin(az * 7.0 - uTime * 0.68);
  float aDist = abs(y - aCenter);
  float curtain = celBands(0.5 + 0.5 * sin(az * 16.0 + uTime * 1.2 + sin(az * 5.0 - uTime * 0.5) * 1.8), 3.0, 0.5);
  float colorWave = smoothstep(0.3, 0.7, 0.5 + 0.5 * sin(az * 2.0 - uTime * 0.55));
  vec3 auroraCol = mix(mix(vec3(0.06, 0.95, 1.0), uAccentGlow, 0.35), vec3(1.0, 0.18, 0.82), colorWave);
  float aurora = (1.0 - smoothstep(0.004, 0.012, aDist)) * 0.5 + (1.0 - smoothstep(0.012, 0.05, aDist)) * 0.26;
  col = mix(col, auroraCol, aurora * (0.35 + 0.65 * curtain) * smoothstep(0.07, 0.12, y));

  // Big sliced synthwave sun + tiered halo + one expanding ring
  float sunR = 0.19;
  float breath = 0.9 + 0.1 * sin(uTime * 2.2);
  vec3 haloTint = mix(vec3(1.0, 0.24, 0.72), uAccentGlow, 0.45);
  float disc = aaStep(sunR - sunAng);
  float haloT = 1.0 - clamp((sunAng - sunR) / 0.26, 0.0, 1.0);
  col = mix(col, haloTint, celBands(haloT, 3.0, 0.5) * 0.3 * breath * (1.0 - disc));
  float ringR = fract(uTime * 0.28) * 0.26;
  col = mix(col, haloTint, aaLine(sunAng - sunR - ringR, 0.8) * (1.0 - ringR / 0.26) * 0.55 * (1.0 - disc));
  float sunGrad = clamp(y / 0.3, 0.0, 1.0);
  vec3 sunCol = mix(vec3(1.0, 0.16, 0.58), vec3(1.0, 0.94, 0.34), celBands(sunGrad, 5.0, 0.35));
  float sliceCoord = y * 34.0 - uTime * 0.3;
  float tri = abs(fract(sliceCoord) - 0.5) * 2.0;
  float gapW = clamp(0.62 - sunGrad * 1.5, 0.0, 0.6);
  float sliceAa = fwidth(y * 34.0) * 2.0;
  float bar = 1.0 - smoothstep(1.0 - gapW - sliceAa, 1.0 - gapW + sliceAa, tri);
  bar = mix(1.0, bar, smoothstep(0.0, 0.06, gapW));
  sunCol = mix(sunCol, vec3(1.0, 0.92, 0.96), aaLine(sunAng - sunR + 0.003, 1.0) * 0.5);
  col = mix(col, sunCol, disc * bar);

  // Megacity skyline, far haze tier (silhouette only)
  float uFar = (az / TAU + 0.5) * 150.0;
  float hFar = vrSkylineH(uFar, 3.0, 0.045);
  vec3 cityCol = mix(uSkyBottom * 0.55, vec3(0.1, 0.05, 0.22), 0.7);
  vec3 farCity = mix(cityCol, mix(uSkyHorizon, sunsetCol, 0.35), 0.62);
  col = mix(col, farCity, aaStep(hFar - y) * step(-0.03, y));

  // Megacity skyline, main tier: lit window grid, neon roof rim, blinking beacons
  float uNear = (az / TAU + 0.5) * 96.0;
  float slot = floor(uNear);
  float fr = uNear - slot;
  float hNear = vrSkylineH(uNear, 7.0, 0.075);
  float dCity = hNear - y;
  vec3 nearCity = mix(cityCol, mix(uSkyHorizon, sunsetCol, 0.3), 0.3);
  vec2 wuv = vec2(fr * 7.0, y * 240.0);
  vec2 wf = fract(wuv);
  float wHash = hash12(floor(wuv) + slot * 13.37);
  float wMask = smoothstep(0.14, 0.3, wf.x) * smoothstep(0.86, 0.7, wf.x)
    * smoothstep(0.2, 0.38, wf.y) * smoothstep(0.8, 0.62, wf.y);
  float wBlink = 0.75 + 0.25 * sin(uTime * (0.4 + fract(wHash * 17.0)) + wHash * 30.0);
  vec3 wCol = mix(mix(uAccentGlow, vec3(1.0, 0.3, 0.85), step(0.82, wHash)), vec3(1.0, 0.9, 0.6), step(0.93, wHash));
  nearCity = mix(nearCity, wCol * wBlink, wMask * step(0.56, wHash) * step(0.004, y) * smoothstep(0.004, 0.009, dCity) * 0.8);
  nearCity = mix(nearCity, uAccentGlow, aaLine(dCity - 0.0016, 0.7) * 0.75);
  col = mix(col, nearCity, aaStep(dCity) * step(-0.03, y));
  float beaconR = hash12(vec2(slot, 7.0));
  float beacon = step(0.82, beaconR) * (1.0 - smoothstep(0.0025, 0.0045, length(vec2((fr - 0.5) * 0.065, y - hNear - 0.004))));
  col = mix(col, vec3(1.0, 0.3, 0.4), beacon * (0.5 + 0.5 * sin(uTime * 3.2 + slot * 2.7)));

  // Below the horizon: void floor with a subtle perspective grid
  col = mix(col, uSkyBottom, smoothstep(-0.008, -0.06, y));
  vec2 gp = dir.xz / max(-y, 0.004) * 0.35 + vec2(0.0, uTime * 0.25);
  vec2 gw = max(fwidth(gp), vec2(1e-4));
  vec2 gl = abs(fract(gp - 0.5) - 0.5) / gw;
  float gridLine = (1.0 - min(min(gl.x, gl.y), 1.0)) * clamp(1.0 - max(gw.x, gw.y) * 1.6, 0.0, 1.0);
  col = mix(col, uAccentGlow, gridLine * smoothstep(-0.012, -0.09, y) * 0.38);
  return col;
}

// --- ERA 1: SUPER16 --------------------------------------------------------
vec3 paintSuper16(float az, float y, float sunAng) {
  vec3 col = mix(uSkyHorizon, uSkyTop, celBands(pow(clamp(y, 0.0, 1.0), 0.7), 7.0, 0.3));

  // Sun glow in soft tiers + a small bright disc
  vec3 warm = mix(vec3(1.0, 0.98, 0.86), uSunColor, 0.45);
  col = mix(col, warm, celBands(1.0 - clamp(sunAng / 0.45, 0.0, 1.0), 4.0, 0.4) * 0.3);
  col = mix(col, mix(warm, vec3(1.0), 0.6), aaStep(0.055 - sunAng));

  // Two depths of puffy cumulus
  vec3 underCol = mix(uSkyHorizon, vec3(0.7, 0.8, 0.98), 0.7);
  vec4 cf = paintCloudLayer(az, y, 38.0, 14.0, uTime * 0.012, 3.1, 0.03, 0.7, 0.595,
    underCol, mix(uSkyHorizon, vec3(0.9, 0.95, 1.0), 0.62), mix(uSkyHorizon, vec3(1.0, 1.0, 0.98), 0.85), 0.0);
  col = mix(col, cf.rgb, cf.a * 0.9);
  vec4 cn = paintCloudLayer(az, y, 22.0, 7.5, uTime * 0.03, 0.0, 0.055, 0.8, 0.585,
    underCol, vec3(0.97, 0.98, 1.0), mix(vec3(1.0, 1.0, 0.97), uSunColor, 0.14), 1.0);
  col = mix(col, cn.rgb, cn.a);

  // Kart rim-light haze resting on the horizon
  col = mix(col, uRimHaze, celBands(1.0 - clamp(y / 0.1, 0.0, 1.0), 3.0, 0.5) * 0.2 * step(-0.04, y));

  // Three layers of smooth rolling hills, hazier with distance
  vec3 green = mix(uSkyBottom, vec3(0.2, 0.7, 0.28), 0.62);
  float hFar = 0.046 + 0.026 * sin(az * 5.0 + 0.7) + 0.014 * sin(az * 11.0) + 0.006 * sin(az * 23.0 + 1.0);
  col = paintHill(col, hFar - y, mix(green, vec3(0.3, 0.62, 0.66), 0.35), 0.58, 0.004);
  float hMid = 0.03 + 0.02 * sin(az * 7.0 - 1.2) + 0.01 * sin(az * 15.0 + 0.5) + 0.004 * sin(az * 31.0 + 2.0);
  col = paintHill(col, hMid - y, green, 0.36, 0.0045);
  float hNear = 0.013 + 0.013 * sin(az * 9.0 + 2.0) + 0.006 * sin(az * 21.0 - 0.7)
    + 0.0016 * abs(sin(az * 130.0));
  col = paintHill(col, hNear - y, green, 0.2, 0.005);
  col = mix(col, uInk, aaLine(hNear - y, 0.6) * 0.55);

  return mix(col, uSkyBottom, smoothstep(-0.008, -0.06, y));
}

// --- ERA 2: ADVANCE --------------------------------------------------------
float advCastleH(float az) {
  float u = (az / TAU + 0.5) * 44.0;
  float slot = floor(u);
  float fr = u - slot;
  float r = hash12(vec2(slot, 7.0));
  float inTower = step(0.22, fr) * step(fr, 0.78) * step(0.48, r);
  float h = 0.012 + 0.007 * sin(az * 6.0 + 1.0);
  h += inTower * (0.012 + r * 0.028 + 0.0035 * step(0.5, fract(fr * 9.0)));
  // Pointed roofs on the tallest keeps
  h += inTower * step(0.8, r) * max(0.0, 1.0 - abs(fr - 0.5) / 0.28) * 0.024;
  return h;
}

vec3 paintAdvance(vec3 dir, float az, float y, float sunAz) {
  vec3 col = mix(uSkyHorizon, uSkyTop, celBands(pow(clamp(y, 0.0, 1.0), 0.7), 6.0, 0.28));

  // Warm horizon glow tiers + hot kicker haze
  col = mix(col, uSunColor, celBands(1.0 - clamp(abs(y) / 0.22, 0.0, 1.0), 4.0, 0.4) * 0.3);
  col = mix(col, uRimHaze, celBands(1.0 - clamp(abs(y) / 0.09, 0.0, 1.0), 2.0, 0.5) * 0.2);

  // Low sunset orb: halo tiers, soft god-rays fanning out, hot core
  vec3 orbDir = vec3(sin(sunAz) * 0.995, 0.1, cos(sunAz) * 0.995);
  float orbAng = acos(clamp(dot(dir, orbDir), -1.0, 1.0));
  vec3 orbRight = normalize(cross(vec3(0.0, 1.0, 0.0), orbDir));
  vec3 orbUp = cross(orbDir, orbRight);
  float phi = atan(dot(dir, orbUp), dot(dir, orbRight));
  vec3 orbCol = mix(uSunColor, vec3(1.0, 0.95, 0.7), 0.5);
  vec3 beamCol = mix(uSunColor, vec3(1.0, 0.68, 0.22), 0.48);
  float rays = smoothstep(0.5, 0.85, 0.5 + 0.5 * sin(phi * 14.0 + uTime * 0.2))
    * (0.6 + 0.4 * sin(phi * 5.0 - uTime * 0.11));
  col = mix(col, beamCol, rays * (1.0 - smoothstep(0.07, 0.62, orbAng)) * step(0.0, y) * 0.22);
  col = mix(col, orbCol, celBands(1.0 - clamp((orbAng - 0.058) / 0.12, 0.0, 1.0), 3.0, 0.5) * 0.5);
  col = mix(col, orbCol, aaStep(0.058 - orbAng));
  col = mix(col, vec3(1.0, 0.98, 0.88), aaStep(0.038 - orbAng));

  // Long stratus streaks, lit amber from below
  vec4 st = paintCloudLayer(az, y, 12.0, 46.0, uTime * 0.01, 1.7, 0.045, 0.7, 0.56,
    vec3(1.0, 0.8, 0.38), mix(uSunColor, vec3(1.0, 0.9, 0.78), 0.5), mix(uSkyTop, uSunColor, 0.45), 1.0);
  col = mix(col, st.rgb, st.a * 0.85);

  vec3 fortCol = mix(uSkyBottom * 0.5, vec3(0.14, 0.1, 0.18), 0.68);

  // Far mesas: flat-topped plateaus stepping up in two shelves
  float mesaN = valueNoiseWrap(vec2((az / TAU + 0.5) * 18.0, 3.7), 18.0);
  float hMesa = 0.02 + 0.038 * smoothstep(0.42, 0.55, mesaN) + 0.02 * smoothstep(0.66, 0.74, mesaN)
    + 0.0025 * sin(az * 41.0);
  vec3 mesaCol = mix(fortCol, uSkyHorizon, 0.58);
  float dMesa = hMesa - y;
  mesaCol = mix(mix(mesaCol, uSunColor, 0.4), mesaCol, aaStep(dMesa - 0.004));
  col = mix(col, mesaCol, aaStep(dMesa) * step(-0.04, y));

  // Castle ridge: keeps, crenellations, pointed roofs, a few warm windows
  float hCastle = advCastleH(az);
  float dCastle = hCastle - y;
  vec3 castleCol = mix(fortCol, uSkyHorizon, 0.24);
  castleCol = mix(mix(castleCol, uSunColor, 0.5), castleCol, aaStep(dCastle - 0.0028));
  vec2 cw = vec2((az / TAU + 0.5) * 44.0 * 6.0, y * 210.0);
  vec2 cwf = fract(cw);
  float cwHash = hash12(floor(cw));
  float cwMask = smoothstep(0.25, 0.4, cwf.x) * smoothstep(0.75, 0.6, cwf.x)
    * smoothstep(0.2, 0.36, cwf.y) * smoothstep(0.8, 0.64, cwf.y);
  castleCol = mix(castleCol, vec3(1.0, 0.84, 0.4), cwMask * step(0.8, cwHash) * step(0.02, y)
    * smoothstep(0.006, 0.011, dCastle) * 0.85);
  col = mix(col, castleCol, aaStep(dCastle) * step(-0.04, y));
  col = mix(col, uInk, aaLine(dCastle, 0.6) * 0.5 * step(-0.04, y));

  return mix(col, uSkyBottom, smoothstep(-0.008, -0.06, y));
}

// --- ERA 3: ULTRA64 --------------------------------------------------------
vec3 paintUltra64(vec3 dir, float az, float y, vec3 sunDir, float sunAng, float dAzSun) {
  vec3 col = mix(uSkyHorizon, uSkyTop, celBands(pow(clamp(y, 0.0, 1.0), 0.62), 8.0, 0.3));

  // Sun disc, tiered halo and slow soft rays
  float sunR = 0.07;
  vec3 flareTint = mix(uSunColor, vec3(1.0, 0.98, 0.9), 0.55);
  float radial = clamp((sunAng - sunR) / 0.34, 0.0, 1.0);
  col = mix(col, flareTint, celBands(1.0 - radial, 4.0, 0.45) * 0.34);
  vec3 sunRight = normalize(cross(vec3(0.0, 1.0, 0.0), sunDir));
  vec3 sunUp = cross(sunDir, sunRight);
  float sunPhi = atan(dot(dir, sunUp), dot(dir, sunRight));
  col = mix(col, flareTint, smoothstep(0.62, 0.9, 0.5 + 0.5 * sin(sunPhi * 8.0 + uTime * 0.3)) * (1.0 - radial) * 0.2);
  float disc = aaStep(sunR - sunAng);
  col = mix(col, mix(uSunColor, vec3(1.0), 0.88), disc);
  col = mix(col, uSunColor, aaLine(sunAng - sunR + 0.003, 1.0) * 0.8);

  // Two depths of cumulus drifting the other way
  vec3 shadowCol = mix(uSkyHorizon, vec3(0.72, 0.82, 0.96), 0.65);
  vec4 cf = paintCloudLayer(az, y, 38.0, 14.0, -uTime * 0.01, 5.2, 0.05, 0.8, 0.605,
    shadowCol, mix(uSkyHorizon, vec3(0.97, 0.98, 1.0), 0.6), mix(uSkyHorizon, vec3(1.0), 0.88), 0.0);
  col = mix(col, cf.rgb, cf.a * 0.9);
  vec4 cn = paintCloudLayer(az, y, 22.0, 7.0, -uTime * 0.026, 0.0, 0.075, 0.8, 0.595,
    shadowCol, vec3(0.97, 0.98, 1.0), mix(vec3(1.0, 1.0, 0.97), uSunColor, 0.12), 1.0);
  col = mix(col, cn.rgb, cn.a);

  // Stadium floodlight haze on the horizon
  col = mix(col, uRimHaze, celBands(1.0 - clamp(y / 0.1, 0.0, 1.0), 3.0, 0.5) * 0.2 * step(0.0, y));

  // Farthest range: pale blue teeth almost lost in the haze
  float uRange = (az / TAU + 0.5) * 26.0;
  float hBack = 0.03 + 0.05 * ridgeWrap(uRange + 3.3, 26.0, 9.1);
  vec3 backCol = mix(mix(uSkyHorizon, vec3(0.52, 0.66, 0.9), 0.42), uSkyHorizon, 0.35);
  float dBack = hBack - y;
  backCol = mix(mix(uSkyHorizon, vec3(0.97, 0.98, 1.0), 0.75), backCol, aaStep(dBack - 0.012));
  col = mix(col, backCol, aaStep(dBack) * step(0.0, y));

  // Alpine range: ridged crest, slanted lit / shadow faces, jagged snow caps, valley haze
  float uAlp = (az / TAU + 0.5) * 18.0;
  float hAlp = 0.02 + 0.082 * ridgeWrap(uAlp, 18.0, 5.3);
  float dAlp = hAlp - y;
  float skew = uAlp + max(dAlp, 0.0) * 9.0;
  float slope = ridgeWrap(skew + 0.05, 18.0, 5.3) - ridgeWrap(skew, 18.0, 5.3);
  float lit = smoothstep(-0.004, 0.004, slope);
  vec3 rockLit = mix(mix(uSkyBottom, vec3(0.42, 0.52, 0.74), 0.6), uSkyHorizon, 0.28);
  vec3 rockCol = mix(rockLit * 0.7 + vec3(0.0, 0.02, 0.07), rockLit, lit);
  float snowLine = 0.026 + 0.008 * sin(az * 13.0) + 0.012 * (valueNoiseWrap(vec2(uAlp * 9.0, 2.0), 162.0) - 0.5);
  float snow = aaStep(snowLine - dAlp) * smoothstep(0.05, 0.064, hAlp);
  vec3 snowCol = mix(vec3(0.74, 0.85, 0.98), vec3(0.99, 0.995, 1.0), lit);
  vec3 alpCol = mix(rockCol, snowCol, snow);
  alpCol = mix(alpCol, mix(uSkyHorizon, vec3(0.9, 0.96, 1.0), 0.5), (1.0 - smoothstep(0.0, 0.03, y)) * 0.5);
  col = mix(col, alpCol, aaStep(dAlp) * step(0.0, y));
  col = mix(col, uInk, aaLine(dAlp, 0.5) * 0.36 * step(0.0, y));

  // Sea band under the horizon: tiered blues, bright horizon line, sun glitter
  float seaMask = step(y, 0.0);
  vec3 seaFar = mix(uSkyHorizon, vec3(0.12, 0.42, 0.74), 0.55);
  vec3 seaNear = mix(uSkyTop, vec3(0.04, 0.24, 0.52), 0.5);
  vec3 sea = mix(seaFar, seaNear, celBands(clamp(-y / 0.08, 0.0, 1.0), 3.0, 0.4));
  sea = mix(sea, mix(uSkyHorizon, vec3(1.0), 0.5), 1.0 - smoothstep(0.0, 0.0022, -y));
  float glit = valueNoise(vec2(dAzSun * 150.0, y * 1500.0 + uTime * 1.6));
  sea = mix(sea, vec3(1.0, 0.99, 0.94), smoothstep(0.7, 0.8, glit) * (1.0 - smoothstep(0.2, 0.62, abs(dAzSun))) * 0.85);
  col = mix(col, sea, seaMask);

  // Coastal headlands: grassy tops over a pale cliff band, inked crest
  float hCoast = 0.004 + 0.02 * sin(az * 5.0 + 2.1) + 0.008 * sin(az * 13.0 + 0.4) + 0.003 * sin(az * 29.0);
  float dCoast = hCoast - y;
  vec3 grass = mix(mix(uSkyBottom, vec3(0.26, 0.7, 0.3), 0.62), uSkyHorizon, 0.18);
  vec3 coastCol = mix(grass, grass * 0.72 + vec3(0.1, 0.07, 0.02), aaStep(dCoast - 0.009));
  coastCol = mix(grass * 1.2 + vec3(0.08, 0.1, 0.02), coastCol, aaStep(dCoast - 0.003));
  float coastMask = aaStep(dCoast) * step(-0.08, y);
  col = mix(col, coastCol, coastMask);
  col = mix(col, uInk, aaLine(dCoast, 0.6) * 0.55 * step(-0.08, y));

  return mix(col, uSkyBottom, smoothstep(-0.06, -0.1, y));
}

vec3 paintedSky(vec3 dir) {
  float y = dir.y;
  float az = atan(dir.x, dir.z);
  vec3 sunDir = normalize(vec3(0.28, uEraMode < 0.5 ? 0.14 : 0.24, 0.92));
  float sunAng = acos(clamp(dot(dir, sunDir), -1.0, 1.0));
  float sunAz = atan(sunDir.x, sunDir.z);
  // Single exit (an early return per era trips an HLSL "uninitialized" warning under ANGLE)
  vec3 col = vec3(0.0);
  if (uEraMode < 0.5) col = paintVr(dir, az, y, sunDir, sunAng);
  else if (uEraMode < 1.5) col = paintSuper16(az, y, sunAng);
  else if (uEraMode < 2.5) col = paintAdvance(dir, az, y, sunAz);
  else col = paintUltra64(dir, az, y, sunDir, sunAng, wrapAzDelta(az, sunAz));
  return col;
}

void main() {
  // --- 3D Arcade: smooth cel-painted vista (classic pixel sky continues below) ---
  if (uPainted > 0.5) {
    gl_FragColor = vec4(paintedSky(normalize(vWorldDir)), 1.0);
    return;
  }

  // --- Snap the view direction to the virtual pixel grid --------------------
  vec3 rawDir = normalize(vWorldDir);
  float rawAz = atan(rawDir.x, rawDir.z);
  float rawEl = asin(clamp(rawDir.y, -1.0, 1.0));
  vec2 pixId = floor(vec2(rawAz, rawEl) / PIX);
  float az = (pixId.x + 0.5) * PIX;
  float el = (pixId.y + 0.5) * PIX;
  float y = sin(el);
  float cosEl = cos(el);
  vec3 dir = vec3(sin(az) * cosEl, y, cos(az) * cosEl);
  float bay = bayer4(pixId);

  // --- Banded vertical gradient (era-specific band count / power / dither) --
  float nBands = 12.0;
  float gPow = 0.62;
  float dWidth = 0.4;
  if (uEraMode < 0.5) { nBands = 10.0; gPow = 0.6; dWidth = 0.45; }
  else if (uEraMode < 1.5) { nBands = 8.0; gPow = 0.72; dWidth = 0.4; }
  else if (uEraMode < 2.5) { nBands = 7.0; gPow = 0.7; dWidth = 0.22; }

  vec3 col;
  if (y >= 0.0) {
    col = mix(uSkyHorizon, uSkyTop, bandDither(pow(clamp(y, 0.0, 1.0), gPow), nBands, dWidth, bay));
  } else {
    col = mix(uSkyHorizon, uSkyBottom, bandDither(pow(clamp(-y, 0.0, 1.0), 0.55), 6.0, 0.4, bay));
  }

  vec3 sunDir = normalize(vec3(0.28, uEraMode < 0.5 ? 0.14 : 0.24, 0.92));
  float sunAng = acos(clamp(dot(dir, sunDir), -1.0, 1.0));
  float sunAz = atan(sunDir.x, sunDir.z);
  float dAzSun = wrapAzDelta(az, sunAz);

  if (uEraMode < 0.5) {
    // ------------------------------------------------------------------------
    // ERA 0: VR NEON GRID
    // ------------------------------------------------------------------------
    // Neon sunset bands hugging the horizon
    if (y > -0.01 && y < 0.24) {
      float hz = 1.0 - clamp(y / 0.24, 0.0, 1.0);
      float sb = bandDither(hz * hz, 4.0, 0.5, bay);
      vec3 sunsetCol = mix(vec3(1.0, 0.22, 0.62), uAccentGlow, 0.25);
      col = mix(col, sunsetCol, sb * 0.6);
    }

    // 1px twinkling starfield (hard on/off, dithered thinning near the lower limit)
    if (y > 0.1) {
      float h = hash12(pixId);
      if (h > 0.9968) {
        float on = step(0.22, fract(uTime * (0.35 + fract(h * 19.0) * 0.5) + h * 7.0));
        vec3 starTint = mix(vec3(0.78, 0.94, 1.0), vec3(1.0, 0.72, 0.95), fract(h * 37.0));
        float thin = y > 0.2 ? 1.0 : step(0.5, bay);
        col = mix(col, starTint, on * thin);
      }
    }

    // Dithered aurora ribbon: solid core + 50% ordered-dither fringe
    if (y > 0.12 && y < 0.5) {
      float auroraCenter = 0.27
        + 0.05 * sin(az * 3.0 + uTime * 0.42)
        + 0.025 * sin(az * 7.0 - uTime * 0.68);
      float d = abs(y - auroraCenter);
      float curtain = step(0.35, 0.5 + 0.5 * sin(az * 16.0 + uTime * 1.45 + sin(az * 5.0 - uTime * 0.5) * 1.8));
      float colorWave = step(0.5, 0.5 + 0.5 * sin(az * 2.5 - uTime * 0.55));
      vec3 auroraCol = mix(mix(vec3(0.06, 0.95, 1.0), uAccentGlow, 0.35), vec3(1.0, 0.18, 0.82), colorWave);
      float core = step(d, 0.009);
      float fringe = step(d, 0.026) * step(0.5, bay) * (1.0 - core);
      col = mix(col, auroraCol, (core * 0.5 + fringe * 0.32) * curtain);
    }

    // 1px shooting meteors with a dither-faded tail
    if (y > 0.14) {
      float cosY = max(0.32, cos(y * 1.5707963));
      for (int m = 0; m < 3; m++) {
        float fm = float(m);
        float period = 3.6 + fm * 1.45;
        float tOff = uTime + fm * 2.15;
        float cycle = floor(tOff / period);
        float localT = fract(tOff / period);
        if (localT < 0.32) {
          float prog = localT / 0.32;
          float rAz = hash12(vec2(cycle, fm * 9.3 + 1.7));
          float rY = hash12(vec2(cycle, fm * 13.1 + 4.2));
          float dirSign = mod(fm + cycle, 2.0) < 1.0 ? 1.0 : -1.0;
          float azSpeed = dirSign * 1.15;
          float ySpeed = -0.34;
          float headAz = (rAz * 2.0 - 1.0) * 3.14159265 + azSpeed * prog;
          float headY = 0.36 + rY * 0.40 + ySpeed * prog;
          vec2 delta = vec2(wrapAzDelta(az, headAz) * cosY, y - headY);
          vec2 sDir = normalize(vec2(azSpeed * 0.82, ySpeed));
          float along = dot(delta, sDir);
          float perp = abs(dot(delta, vec2(-sDir.y, sDir.x)));
          float tailLen = 0.22;
          float line = step(perp, PIX * 0.85) * step(-tailLen, along) * step(along, PIX);
          float tailBand = 1.0 - floor(clamp(-along / tailLen, 0.0, 1.0) * 3.0) / 3.0;
          float vis = step(0.06, prog) * step(prog, 0.85);
          vec3 meteorCol = fm < 0.5
            ? vec3(0.32, 0.98, 1.0)
            : (fm < 1.5 ? vec3(1.0, 0.32, 0.88) : vec3(1.0, 0.88, 0.38));
          vec3 c = along > -PIX * 3.0 ? vec3(1.0) : meteorCol;
          col = mix(col, c, line * step(bay, tailBand) * vis);
        }
      }
    }

    // Sliced retro horizon sun: banded disc, pixel-row slices, stepped halo rings
    float sunR = 0.19;
    float breath = 0.86 + 0.14 * step(0.0, sin(uTime * 2.2));
    vec3 haloTint = mix(vec3(1.0, 0.24, 0.72), uAccentGlow, 0.45);
    if (sunAng < sunR) {
      float sunGrad = clamp((y - 0.02) / 0.28, 0.0, 1.0);
      vec3 sunCol = mix(vec3(1.0, 0.16, 0.58), vec3(1.0, 0.94, 0.34), bandDither(sunGrad, 5.0, 0.5, bay));
      float sliceRow = mod(pixId.y - floor(uTime * 4.0), 8.0);
      float gapRows = floor(clamp(1.0 - sunGrad * 1.6, 0.0, 1.0) * 3.0 + 0.5);
      float slice = step(gapRows, sliceRow);
      float rim = step(sunR - PIX * 1.5, sunAng);
      col = mix(col, mix(sunCol, vec3(1.0, 0.9, 0.95), rim * 0.5 * breath), slice);
    } else if (sunAng < sunR + 0.22) {
      float radial = (sunAng - sunR) / 0.22;
      float halo = bandDither(1.0 - radial, 3.0, 0.5, bay);
      col = mix(col, haloTint, halo * 0.32 * breath);
      float ringR = fract(uTime * 0.28) * 0.22;
      float ring = step(abs(sunAng - sunR - ringR), PIX * 0.7) * step(bay, 1.0 - ringR / 0.22);
      col = mix(col, haloTint, ring * 0.7);
    }

    // Far wireframe range: hazy, lighter toward skyHorizon, accent rim
    float farH = vrFarRange(az);
    if (y < farH && y > -0.02) {
      vec3 farCol = mix(mix(uSkyBottom * 0.6, uAccentGlow, 0.18), uSkyHorizon, 0.5);
      float farDepth = (farH - y) / PIX;
      farCol = mix(farCol, farCol * 0.82, step(9.0 + bay * 4.0, farDepth));
      col = mix(farCol, mix(uAccentGlow, uSkyHorizon, 0.4), step(farDepth, 1.0));
    }

    // Near neon wireframe mountains: 2 flat bands, 1px wires, 1px scan line, bright rim
    float mtnH = vrNearRange(az);
    if (y < mtnH && y > -0.02) {
      float depthPx = (mtnH - y) / PIX;
      vec3 upper = mix(uSkyBottom * 0.65, vec3(0.12, 0.05, 0.24), 0.72);
      vec3 lower = upper * 0.62;
      vec3 mtnFill = mix(upper, lower, step(10.0 + bay * 5.0, depthPx));
      float wire = max(step(fract(az * 16.0), PIX * 16.0), step(fract(y * 48.0), PIX * 48.0));
      float wireOn = 0.76 + 0.24 * step(0.0, sin(uTime * 2.8 + az * 3.5));
      mtnFill = mix(mtnFill, uAccentGlow * 0.8, wire * 0.45 * wireOn);
      float scanY = fract(uTime * 0.24) * 0.19 - 0.015;
      float scan = step(abs(y - scanY), PIX * 0.6);
      mtnFill = mix(mtnFill, mix(uAccentGlow, vec3(1.0, 0.35, 0.92), 0.35), scan * 0.7);
      float rim = step(depthPx, 1.5);
      col = mix(mtnFill, uAccentGlow * (1.2 + 0.15 * step(0.0, sin(uTime * 3.2))), rim);
    }

    // Cyber floor grid: exactly-1px lines in perspective
    if (y <= -0.02) {
      float gx = step(fract(az * 10.0), PIX * 10.0);
      float proj = 0.12 / max(0.02, -y);
      float dProj = min(0.5, 0.12 * PIX / max(0.0004, y * y));
      float gz = step(fract(proj - uTime * 0.25), dProj);
      float fade = 1.0 - bandDither(clamp((-y - 0.02) / 0.43, 0.0, 1.0), 3.0, 0.5, bay);
      col = mix(col, uAccentGlow, max(gx, gz) * fade * 0.55);
    }
  } else if (uEraMode < 1.5) {
    // ------------------------------------------------------------------------
    // ERA 1: SUPER16 (16-bit banded sky, pixel clouds, parallax hills)
    // ------------------------------------------------------------------------
    // Plus-shaped sparkles in 6x6 pixel cells
    if (y > 0.2) {
      vec2 cell = floor(pixId / 6.0);
      vec2 lp = pixId - cell * 6.0 - 2.0;
      float sh = hash12(cell + 19.3);
      if (sh > 0.965) {
        float tw = fract(uTime * (0.5 + fract(sh * 23.0) * 0.6) + sh * 9.0);
        float m = abs(lp.x) + abs(lp.y);
        float sparkMask = (step(m, 0.5) + step(abs(m - 1.0), 0.1) * step(tw, 0.3)) * step(tw, 0.7);
        vec3 sparkCol = mix(vec3(1.0, 0.98, 0.85), uSunColor, 0.45);
        col = mix(col, sparkCol, clamp(sparkMask, 0.0, 1.0) * 0.9);
      }
    }

    // Back cloud layer (hazy, 2x2 texels, slow drift)
    if (y > 0.15 && y < 0.6) {
      vec2 tex = floor(pixId / 2.0);
      float drift = floor(uTime * 0.4);
      vec2 freq = vec2(6.1, 16.7);
      float d = cloudField(tex, vec2(2.0), drift, freq, 3.1, 0.15, 0.58);
      if (d > 0.47) {
        float dUp = cloudField(tex + vec2(0.0, 1.0), vec2(2.0), drift, freq, 3.1, 0.15, 0.58);
        vec3 bgBase = mix(uSkyHorizon, vec3(0.88, 0.94, 1.0), 0.6);
        vec3 bgRim = mix(vec3(1.0, 0.99, 0.92), uSunColor, 0.38);
        col = mix(bgBase, bgRim, step(dUp, 0.47) * 0.75);
      }
    }

    // Front cloud layer: shaded underside, two body tones, warm sunlit top rim
    if (y > 0.08 && y < 0.52) {
      vec2 tex = floor(pixId / 2.0);
      float drift = floor(uTime * 1.0);
      vec2 freq = vec2(4.2, 14.0);
      float d = cloudField(tex, vec2(2.0), drift, freq, 0.0, 0.08, 0.5);
      if (d > 0.45) {
        float dUp = cloudField(tex + vec2(0.0, 1.0), vec2(2.0), drift, freq, 0.0, 0.08, 0.5);
        float dDn = cloudField(tex - vec2(0.0, 1.0), vec2(2.0), drift, freq, 0.0, 0.08, 0.5);
        vec3 underCol = mix(uSkyHorizon, vec3(0.70, 0.80, 0.98), 0.7);
        vec3 midCol = mix(underCol, vec3(0.99, 0.99, 1.0), 0.6);
        vec3 bodyCol = mix(midCol, vec3(0.99, 0.99, 1.0), step(0.55 + (bay - 0.5) * 0.03, d));
        bodyCol = mix(bodyCol, underCol, step(dDn, 0.45));
        vec3 warmRim = mix(vec3(1.0, 0.98, 0.88), uSunColor, 0.52);
        col = mix(bodyCol, warmRim, step(dUp, 0.45));
      }
    }

    // Two flat bands of kart rim-light haze resting on the horizon
    if (y > -0.04 && y < 0.11) {
      float rh = bandDither(1.0 - clamp(y / 0.11, 0.0, 1.0), 2.0, 0.5, bay);
      col = mix(col, uRimHaze, rh * 0.2);
    }

    // Far hills: hazy, 2 bands + light rim
    float farHill = 0.062 + 0.044 * sin(az * 5.0 + 0.7) + 0.022 * sin(az * 11.0);
    if (y < farHill && y > -0.04) {
      float depthPx = (farHill - y) / PIX;
      vec3 farBase = mix(uSkyHorizon, uSkyBottom * 0.85 + vec3(0.08, 0.34, 0.28), 0.5);
      vec3 farCol = mix(farBase, farBase * 0.86, step(10.0 + bay * 4.0, depthPx));
      col = mix(farCol, farBase * 1.16 + vec3(0.05, 0.1, 0.08), step(depthPx, 1.5));
    }

    // Near hills: saturated, 3 bands with dithered boundaries + bright crest
    float nearHill = 0.028 + 0.034 * sin(az * 7.0 - 1.2) + 0.015 * sin(az * 15.0 + 0.5);
    if (y < nearHill && y > -0.04) {
      float depthPx = (nearHill - y) / PIX;
      vec3 nearBright = mix(uSkyBottom, vec3(0.20, 0.70, 0.28), 0.62);
      vec3 nearMid = nearBright * 0.82 + vec3(0.0, 0.02, 0.02);
      vec3 nearDeep = nearBright * 0.64 + vec3(0.0, 0.03, 0.04);
      vec3 nearCol = mix(nearBright, nearMid, step(6.0 + bay * 4.0, depthPx));
      nearCol = mix(nearCol, nearDeep, step(16.0 + bay * 4.0, depthPx));
      col = mix(nearCol, nearBright * 1.3 + vec3(0.14, 0.18, 0.04), step(depthPx, 1.5));
    } else if (y > -0.04 && y < nearHill + 1.5 * PIX) {
      // Hand-inked contour riding the nearest crest
      col = mix(col, uInk, 0.82);
    }
  } else if (uEraMode < 2.5) {
    // ------------------------------------------------------------------------
    // ERA 2: ADVANCE (sharp tiered arcade sunset backdrop)
    // ------------------------------------------------------------------------
    // Banded warm horizon glow
    float hg = bandDither(1.0 - clamp(abs(y) / 0.2, 0.0, 1.0), 3.0, 0.3, bay);
    col = mix(col, uSunColor, hg * 0.3);
    // Hot kicker haze (kart rim-light tint) hugging the skyline
    float rh = bandDither(1.0 - clamp(abs(y) / 0.09, 0.0, 1.0), 2.0, 0.5, bay);
    col = mix(col, uRimHaze, rh * 0.22);

    // Hard sunset orb with two stepped halo rings
    float orbD = length(vec2(dAzSun, y - 0.1));
    vec3 orbCol = mix(uSunColor, vec3(1.0, 0.95, 0.7), 0.5);
    if (orbD < 0.055) {
      col = mix(orbCol, vec3(1.0, 0.98, 0.88), step(orbD, 0.035));
    } else if (orbD < 0.11) {
      float ringMask = orbD < 0.08 ? step(0.5, bay) : step(0.75, bay);
      col = mix(col, orbCol, ringMask * 0.55);
    }

    // Hard-edged wedge sunbeams with ordered-dither vertical fade
    if (y > 0.0 && y < 0.55) {
      float fanAng = atan(dAzSun, max(0.03, y + 0.04));
      float beam = step(0.66, 0.5 + 0.5 * sin(fanAng * 12.0 + uTime * 0.24));
      float spread = step(abs(dAzSun), 1.3);
      float vf = step(bay, 1.0 - y / 0.55);
      vec3 beamCol = mix(uSunColor, vec3(1.0, 0.68, 0.22), 0.48);
      col = mix(col, beamCol, beam * spread * vf * 0.22);
    }

    // Stratus cloud bars: wide 3x2 texels, amber lit underside
    if (y > 0.12 && y < 0.48) {
      vec2 tex = floor(pixId / vec2(3.0, 2.0));
      float drift = floor(uTime * 0.5);
      vec2 freq = vec2(8.0, 22.0);
      float d = cloudField(tex, vec2(3.0, 2.0), drift, freq, 1.7, 0.12, 0.48);
      if (d > 0.5) {
        float dDn = cloudField(tex - vec2(0.0, 1.0), vec2(3.0, 2.0), drift, freq, 1.7, 0.12, 0.48);
        vec3 cloudFill = mix(uSunColor, vec3(1.0, 0.9, 0.78), 0.5);
        vec3 cloudRim = vec3(1.0, 0.8, 0.38);
        col = mix(col, mix(cloudFill, cloudRim, step(dDn, 0.5)), 0.8);
      }
    }

    // Rising ember pixels (1px per 4x4 cell, scrolling one row at a time)
    if (y > 0.02 && y < 0.5) {
      vec2 ep = vec2(pixId.x, pixId.y - floor(uTime * 8.0));
      vec2 eCell = floor(ep / 4.0);
      vec2 eLp = ep - eCell * 4.0;
      float eh = hash12(eCell + 41.2);
      if (eh > 0.975 && eLp.x == 1.0 && eLp.y == 1.0) {
        float on = step(0.3, fract(uTime * (1.5 + fract(eh * 31.0)) + eh * 5.0));
        col = mix(col, vec3(1.0, 0.76, 0.32), on * (y > 0.08 ? 0.9 : 0.9 * step(0.5, bay)));
      }
    }

    vec3 fortCol = mix(uSkyBottom * 0.5, vec3(0.14, 0.10, 0.18), 0.68);

    // Far city tier: hazy, lighter toward skyHorizon, sun-tinted roof rim
    float farSlot = floor((az + 3.14159) * 22.0);
    float farRand = hash12(vec2(farSlot, 3.0));
    float farTowerH = floor((0.045 + farRand * 0.06) / (2.0 * PIX)) * 2.0 * PIX;
    if (y < farTowerH && y > -0.03) {
      vec3 farCol = mix(fortCol, uSkyHorizon, 0.55);
      float depthPx = (farTowerH - y) / PIX;
      col = mix(farCol, mix(farCol, uSunColor, 0.45), step(depthPx, 1.0));
    }

    // Near fortress skyline: flat lit/shadow faces, 1px sunlit roof rim, 2x2 windows
    float towerSlot = floor((az + 3.14159) * 14.0);
    float towerRand = hash12(vec2(towerSlot, 7.0));
    float towerH = 0.025 + step(0.42, towerRand) * (0.04 + towerRand * 0.08);
    float notch = step(0.5, fract((az + 3.14159) * 42.0)) * 0.008;
    float fullH = towerH + notch;
    float slotFrac = fract((az + 3.14159) * 14.0);
    if (y < fullH && y > -0.03) {
      float depthPx = (fullH - y) / PIX;
      vec3 face = mix(fortCol * 1.25 + vec3(0.03, 0.02, 0.0), fortCol, step(0.3, slotFrac));
      face = mix(face, face * 0.78, step(18.0 + bay * 4.0, depthPx));
      face = mix(face, mix(face, uSunColor, 0.55), step(depthPx, 1.0));
      vec2 wp = mod(pixId, 4.0);
      float winMask = step(1.0, wp.x) * step(wp.x, 2.0) * step(1.0, wp.y) * step(wp.y, 2.0);
      float winHash = hash12(floor(pixId / 4.0));
      float winOn = step(0.53, winHash);
      float blink = step(0.3, fract(uTime * (0.3 + fract(winHash * 17.0) * 0.6) + winHash * 6.0));
      vec3 winCol = mix(uAccentGlow * 1.2 + vec3(0.32, 0.20, 0.02), vec3(1.0, 0.88, 0.42), 0.45);
      float winVis = winMask * winOn * step(0.01, y) * step(2.0, depthPx);
      col = mix(face, winCol * (0.7 + 0.3 * blink), winVis);
    } else if (y > -0.03 && y < 0.17) {
      // Hand-inked roofline + tower flanks, broken only by the 2x2 blinking
      // beacon atop the tallest towers
      float centerPx = abs(slotFrac - 0.5) / (14.0 * PIX);
      float isBeacon = step(0.74, towerRand) * step(centerPx, 1.0) * (1.0 - step(fullH + 2.0 * PIX, y));
      float beaconOn = step(0.0, sin(uTime * 3.8 + towerSlot * 2.7));
      float flankH = max(advSkylineH(az + PIX), advSkylineH(az - PIX));
      float inkLine = max(1.0 - step(fullH + 1.5 * PIX, y), 1.0 - step(flankH, y));
      col = mix(col, uInk, 0.8 * inkLine * (1.0 - isBeacon));
      col = mix(col, vec3(1.0, 0.55, 0.18), isBeacon * beaconOn);
    }
  } else {
    // ------------------------------------------------------------------------
    // ERA 3: ULTRA64 (sunny sky, layered mountains & coast)
    // ------------------------------------------------------------------------
    // Hard sun disc + 1px ring + stepped corona + dithered rotating rays
    float sunR = 0.072;
    vec3 flareTint = mix(uSunColor, vec3(1.0, 0.98, 0.90), 0.55);
    if (sunAng < sunR) {
      col = mix(mix(uSunColor, vec3(1.0), 0.88), uSunColor, step(sunR - PIX * 1.5, sunAng));
    } else if (sunAng < sunR + 0.3) {
      float radial = (sunAng - sunR) / 0.3;
      float corona = bandDither(1.0 - radial, 3.0, 0.5, bay);
      col = mix(col, flareTint, corona * 0.38);
      vec3 sunRight = normalize(cross(vec3(0.0, 1.0, 0.0), sunDir));
      vec3 sunUp = cross(sunDir, sunRight);
      float sunPhi = atan(dot(dir, sunUp), dot(dir, sunRight));
      float rays = step(0.82, 0.5 + 0.5 * sin(sunPhi * 8.0 + uTime * 0.48));
      col = mix(col, flareTint, rays * step(0.5, bay) * (1.0 - radial) * 0.45);
    }

    // Far high cloud layer: hazy and flat
    if (y > 0.18 && y < 0.68) {
      vec2 tex = floor(pixId / 2.0);
      float drift = -floor(uTime * 0.35);
      vec2 freq = vec2(6.8, 17.0);
      float d = cloudField(tex, vec2(2.0), drift, freq, 5.2, 0.2, 0.66);
      if (d > 0.52) {
        float dUp = cloudField(tex + vec2(0.0, 1.0), vec2(2.0), drift, freq, 5.2, 0.2, 0.66);
        vec3 farCloud = mix(uSkyHorizon, vec3(0.97, 0.98, 1.0), 0.6);
        col = mix(farCloud, vec3(1.0, 0.99, 0.95), step(dUp, 0.52) * 0.7);
      }
    }

    // Near cumulus: shadowed underside, white body, warm sunlit crest
    if (y > 0.1 && y < 0.52) {
      vec2 tex = floor(pixId / 2.0);
      float drift = -floor(uTime * 0.9);
      vec2 freq = vec2(4.4, 13.0);
      float d = cloudField(tex, vec2(2.0), drift, freq, 0.0, 0.1, 0.5);
      if (d > 0.48) {
        float dUp = cloudField(tex + vec2(0.0, 1.0), vec2(2.0), drift, freq, 0.0, 0.1, 0.5);
        float dDn = cloudField(tex - vec2(0.0, 1.0), vec2(2.0), drift, freq, 0.0, 0.1, 0.5);
        vec3 shadowCol = mix(uSkyHorizon, vec3(0.72, 0.82, 0.96), 0.65);
        vec3 bodyCol = mix(shadowCol, vec3(1.0), step(0.53 + (bay - 0.5) * 0.03, d) * 0.85 + 0.15);
        bodyCol = mix(bodyCol, shadowCol, step(dDn, 0.48));
        vec3 topCol = mix(vec3(1.0, 0.995, 0.96), uSunColor, 0.36);
        col = mix(bodyCol, topCol, step(dUp, 0.48));
      }
    }

    // Stadium floodlight haze: two flat bands of kart rim-light tint on the horizon
    if (y >= 0.0 && y < 0.1) {
      float rh = bandDither(1.0 - clamp(y / 0.1, 0.0, 1.0), 2.0, 0.5, bay);
      col = mix(col, uRimHaze, rh * 0.22);
    }

    // Far range: hazy blue, lit/shadow faces, pale dithered snow caps
    float farRidge = u64FarRange(az);
    if (y < farRidge && y >= 0.0) {
      float slope = u64FarRange(az + PIX) - u64FarRange(az - PIX);
      vec3 farLit = mix(uSkyHorizon, vec3(0.52, 0.66, 0.9), 0.42);
      vec3 farCol = slope > 0.0 ? farLit : mix(farLit * 0.86, uSkyHorizon, 0.15);
      float snow = step(farRidge - 0.022 + (bay - 0.5) * 2.0 * PIX, y);
      col = mix(farCol, mix(uSkyHorizon, vec3(0.96, 0.98, 1.0), 0.7), snow * 0.8);
    }

    // Mid alpine ridge: 3 flat rock bands, dithered snowline, sunlit 1px crest
    float ridge = u64Alpine(az);
    if (y < ridge && y >= 0.0) {
      float slope = u64Alpine(az + PIX) - u64Alpine(az - PIX);
      bool lit = slope > 0.0;
      float depthPx = (ridge - y) / PIX;
      vec3 rockLit = mix(uSkyBottom, vec3(0.42, 0.52, 0.74), 0.6);
      vec3 rockCol = lit ? rockLit : rockLit * 0.64 + vec3(0.0, 0.01, 0.04);
      rockCol = mix(rockCol, rockCol * 0.84, step(16.0 + bay * 4.0, depthPx));
      float snowLine = ridge - 0.034 - 0.012 * sin(az * 13.0);
      float isSnow = step(snowLine + (bay - 0.5) * 2.0 * PIX, y) * step(0.062, ridge);
      vec3 snowCol = lit ? vec3(0.99, 0.995, 1.0) : vec3(0.76, 0.86, 0.98);
      vec3 mtnCol = mix(rockCol, snowCol, isSnow);
      float crest = step(depthPx, 1.0) * (lit ? 1.0 : 0.0);
      mtnCol = mix(mtnCol, mix(vec3(1.0), uSunColor, 0.4), crest * 0.8);
      // Banded valley haze at the base (solid lower band + 50% dither band)
      float haze = y < 0.012 ? 0.32 : (y < 0.024 ? 0.32 * step(0.5, bay) : 0.0);
      col = mix(mtnCol, mix(uSkyHorizon, vec3(0.9, 0.96, 1.0), 0.5), haze);
    } else if (y >= 0.0 && y < ridge + 1.5 * PIX) {
      // Soft ink contour along the alpine crest (mid layer: lighter line weight)
      col = mix(col, uInk, 0.55);
    }

    // Sea strip below the horizon: banded, bright 1px horizon line, glint pixels
    if (y < 0.0 && y > -0.08) {
      vec3 seaFar = mix(uSkyHorizon, vec3(0.12, 0.42, 0.74), 0.55);
      vec3 seaNear = mix(uSkyTop, vec3(0.04, 0.24, 0.52), 0.5);
      vec3 sea = mix(seaFar, seaNear, bandDither(-y / 0.08, 3.0, 0.5, bay));
      sea = mix(sea, mix(uSkyHorizon, vec3(1.0), 0.5), step(-PIX, y));
      float glint = step(0.988, hash12(pixId + floor(uTime * 3.0) * 7.31));
      col = mix(sea, vec3(1.0, 0.99, 0.94), glint * step(abs(dAzSun), 0.6));
    }

    // Near coastal headlands: saturated, 2 bands + bright grass rim
    float coast = u64Coast(az);
    if (y < coast && y > -0.08) {
      float depthPx = (coast - y) / PIX;
      vec3 grass = mix(uSkyBottom, vec3(0.26, 0.70, 0.30), 0.62);
      vec3 cliff = grass * 0.7 + vec3(0.04, 0.02, 0.0);
      vec3 coastCol = mix(grass, cliff, step(5.0 + bay * 3.0, depthPx));
      col = mix(coastCol, grass * 1.25 + vec3(0.1, 0.12, 0.02), step(depthPx, 1.0));
    } else if (y > -0.08 && y < coast + 1.5 * PIX) {
      // Bold ink contour on the nearest headlands
      col = mix(col, uInk, 0.82);
    }
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

export class ProceduralSkybox {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.SphereGeometry;
  private readonly material: THREE.ShaderMaterial;

  constructor(theme: TrackTheme, era: EraId) {
    this.geometry = new THREE.SphereGeometry(920, 32, 20);
    this.material = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
      uniforms: {
        uSkyTop: { value: new THREE.Color(theme.skyTop) },
        uSkyHorizon: { value: new THREE.Color(theme.skyHorizon) },
        uSkyBottom: { value: new THREE.Color(theme.skyBottom) },
        uAccentGlow: { value: new THREE.Color(theme.accentGlow) },
        uSunColor: { value: new THREE.Color(theme.sunColor) },
        uRimHaze: { value: new THREE.Color(eraHazeHex(era)) },
        uInk: { value: new THREE.Color(CEL_INK_HEX) },
        uTime: { value: 0 },
        uEraMode: { value: ERA_MODE_MAP[era] ?? 3 },
        uPainted: { value: 0 },
      },
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -100;
  }

  updateTheme(theme: TrackTheme, era: EraId): void {
    this.material.uniforms.uSkyTop.value.set(theme.skyTop);
    this.material.uniforms.uSkyHorizon.value.set(theme.skyHorizon);
    this.material.uniforms.uSkyBottom.value.set(theme.skyBottom);
    this.material.uniforms.uAccentGlow.value.set(theme.accentGlow);
    this.material.uniforms.uSunColor.value.set(theme.sunColor);
    this.material.uniforms.uRimHaze.value.setHex(eraHazeHex(era));
    this.material.uniforms.uEraMode.value = ERA_MODE_MAP[era] ?? 3;
  }

  /**
   * 3D Arcade draws the high-resolution cel-painted vista; 2D Retro keeps the classic
   * 1x pixel-art sky. A uniform flip only: no GPU resources change.
   */
  setPainted(painted: boolean): void {
    this.material.uniforms.uPainted.value = painted ? 1 : 0;
  }

  /** Allocation-free per-viewport update (time uniform + camera-centred dome). */
  update(timeSec: number, cameraPos: THREE.Vector3): void {
    this.material.uniforms.uTime.value = timeSec;
    this.mesh.position.copy(cameraPos);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
