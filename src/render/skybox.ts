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

void main() {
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
