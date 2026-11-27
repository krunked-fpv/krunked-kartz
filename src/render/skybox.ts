// ============================================================================
// KRUNKED KARTZ — PROCEDURAL MULTI-ERA SKY DOME
// Renders vibrant living era-specific skies on a camera-centered dome:
//  - vr:      Synthwave horizon sun + breathing glow rings, shooting neon
//             meteors, shimmering aurora ribbon, pulsing wireframe mountains
//  - super16: Crisp 16-bit stepped bands, multi-layer sunlit pixel clouds,
//             twinkling sky sparkles, rich Mode-7 parallax hills
//  - advance: Golden-amber crepuscular sunbeams, pulsing fortress skyline
//             windows & beacons, rising sunset ember glints
//  - ultra64: Two-layer sunlit alpine clouds, radiant sun-flare corona rays,
//             crisp snow-capped peaks with atmospheric ridge glow
// ============================================================================

import * as THREE from 'three';
import type { EraId, TrackTheme } from '../contracts/index.js';

const ERA_MODE_MAP: Record<EraId, number> = {
  vr: 0,
  super16: 1,
  advance: 2,
  ultra64: 3,
};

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
uniform float uTime;
uniform float uEraMode;

varying vec3 vWorldDir;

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

void main() {
  vec3 dir = normalize(vWorldDir);
  float y = dir.y;
  float az = atan(dir.x, dir.z); // -PI..PI

  // Base vertical sky gradient
  float upT = clamp(y, 0.0, 1.0);
  float downT = clamp(-y, 0.0, 1.0);
  float bandedUp = uEraMode > 0.5 && uEraMode < 1.5
    ? floor(pow(upT, 0.72) * 14.0) / 14.0
    : pow(upT, 0.65);

  vec3 col = y >= 0.0
    ? mix(uSkyHorizon, uSkyTop, bandedUp)
    : mix(uSkyHorizon, uSkyBottom, pow(downT, 0.55));

  // Direction toward decorative sun
  vec3 sunDir = normalize(vec3(0.28, uEraMode < 0.5 ? 0.14 : 0.24, 0.92));
  float sunDot = dot(dir, sunDir);

  if (uEraMode < 0.5) {
    // ------------------------------------------------------------------------
    // ERA 0: VR SYNTHWAVE (Outrun sun, breathing glow rings, aurora, meteors,
    //        pulsing neon wireframe mountains & scrolling cyber horizon grid)
    // ------------------------------------------------------------------------
    if (y > 0.08) {
      // Primary crisp twinkling starfield
      vec2 starCell = floor(vec2(az * 42.0, y * 75.0));
      float h = hash12(starCell);
      if (h > 0.984) {
        float twinkle = 0.60 + 0.40 * sin(uTime * (3.2 + fract(h * 19.0) * 3.0) + h * 120.0);
        vec3 starTint = mix(vec3(0.78, 0.94, 1.0), vec3(1.0, 0.72, 0.95), fract(h * 37.0));
        col += starTint * twinkle * smoothstep(0.08, 0.30, y);
      }

      // Secondary deeper diamond star dust
      vec2 dustCell = floor(vec2(az * 84.0 + 7.0, y * 130.0));
      float hd = hash12(dustCell + 13.7);
      if (hd > 0.991) {
        float tw2 = 0.5 + 0.5 * sin(uTime * 5.0 + hd * 200.0);
        col += vec3(0.65, 0.85, 1.0) * tw2 * 0.55 * smoothstep(0.14, 0.42, y);
      }
    }

    // Gentle shimmering synthwave aurora ribbon above the jagged mountains
    if (y > 0.11 && y < 0.56) {
      float auroraCenter = 0.26
        + 0.055 * sin(az * 3.0 + uTime * 0.42)
        + 0.028 * sin(az * 7.0 - uTime * 0.68)
        + 0.015 * cos(az * 11.0 + uTime * 0.95);
      float ribbonDist = abs(y - auroraCenter);
      float ribbonEnv = exp(-ribbonDist * 20.0) * smoothstep(0.11, 0.20, y) * smoothstep(0.56, 0.36, y);
      float curtains = 0.55 + 0.45 * sin(az * 16.0 + uTime * 1.45 + sin(az * 5.0 - uTime * 0.5) * 1.8);
      float colorWave = 0.5 + 0.5 * sin(az * 2.5 - uTime * 0.55 + y * 5.0);
      vec3 auroraCol = mix(
        mix(vec3(0.06, 0.95, 1.0), uAccentGlow, 0.35),
        vec3(1.0, 0.18, 0.82),
        colorWave
      );
      col += auroraCol * ribbonEnv * curtains * 0.40;
    }

    // Animated shooting neon meteors / light-streaks zipping across starry zenith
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
          float startAz = (rAz * 2.0 - 1.0) * 3.14159265;
          float startY = 0.36 + rY * 0.40;
          float azSpeed = dirSign * 1.15;
          float ySpeed = -0.34;
          float headAz = startAz + azSpeed * prog;
          float headY = startY + ySpeed * prog;

          float dAz = wrapAzDelta(az, headAz);
          vec2 delta = vec2(dAz * cosY, y - headY);
          vec2 sDir = normalize(vec2(azSpeed * 0.82, ySpeed));
          float along = dot(delta, sDir);
          float perp = abs(dot(delta, vec2(-sDir.y, sDir.x)));

          float fade = smoothstep(0.0, 0.14, prog) * smoothstep(1.0, 0.68, prog);
          float tailLen = 0.24;
          float tailMask = smoothstep(-tailLen, 0.0, along) * smoothstep(0.016, -0.002, along);
          float core = exp(-perp * 270.0) * tailMask;
          float bloom = exp(-perp * 72.0) * tailMask * 0.42;
          float headSpark = exp(-length(delta) * 95.0) * 1.35;
          vec3 meteorCol = fm < 0.5
            ? vec3(0.32, 0.98, 1.0)
            : (fm < 1.5 ? vec3(1.0, 0.32, 0.88) : vec3(1.0, 0.88, 0.38));
          col += (meteorCol * (bloom + core) + vec3(1.0) * (core * 0.85 + headSpark)) * fade;
        }
      }
    }

    // Giant sliced retro horizon sun + subtle breathing glow rings
    float sunRadius = 0.982;
    float sunBreath = 0.86 + 0.14 * sin(uTime * 2.2);
    if (sunDot > sunRadius) {
      float sunGrad = clamp((dir.y - 0.02) / 0.28, 0.0, 1.0);
      vec3 sunCol = mix(vec3(1.0, 0.16, 0.58), vec3(1.0, 0.94, 0.34), sunGrad);
      float stripe = fract(dir.y * 42.0 - uTime * 0.18);
      float cut = smoothstep(0.06, 0.22, sunGrad);
      float sliceMask = step(0.18 * (1.0 - cut * 0.7), stripe);
      float rimGlow = smoothstep(sunRadius + 0.006, sunRadius, sunDot);
      col = mix(col, sunCol + vec3(0.28, 0.10, 0.22) * rimGlow * sunBreath, sliceMask);
    } else if (sunDot > 0.905) {
      float radial = clamp((sunRadius - sunDot) / 0.077, 0.0, 1.0);
      float halo = pow(1.0 - radial, 2.2) * sunBreath;
      // Subtle concentric breathing neon glow rings expanding gently from the sun
      float ringWave = fract(radial * 2.8 - uTime * 0.28);
      float ringPulse = exp(-abs(ringWave - 0.45) * 26.0) * pow(1.0 - radial, 1.5);
      float innerRing = exp(-abs(radial - (0.14 + 0.03 * sin(uTime * 2.2))) * 42.0);
      vec3 haloTint = mix(vec3(1.0, 0.24, 0.72), uAccentGlow, 0.45);
      col += uAccentGlow * halo * 0.42 + haloTint * (ringPulse * 0.34 + innerRing * 0.36);
    }

    // Jagged glowing wireframe horizon mountains with pulsing neon scan-lines
    float mtnH = 0.03
      + 0.075 * abs(sin(az * 4.0 + 0.4))
      + 0.045 * abs(sin(az * 9.0 - 1.1))
      + 0.025 * abs(sin(az * 19.0));
    if (y < mtnH && y > -0.02) {
      float edgeDist = mtnH - y;
      vec3 mtnFill = mix(uSkyBottom * 0.65, vec3(0.08, 0.04, 0.18), 0.72);
      // Pulsing neon wireframe grid lines across mountain flank
      float wire = step(0.90, fract(az * 16.0)) + step(0.90, fract(y * 48.0));
      float wireBreath = 0.76 + 0.24 * sin(uTime * 2.8 + az * 3.5);
      // Rising glowing neon horizontal scan-line sweeping up the mountain range
      float scanY = fract(uTime * 0.24) * 0.19 - 0.015;
      float scanLine = exp(-abs(y - scanY) * 85.0);
      float scanLine2 = exp(-abs(y - fract(uTime * 0.24 + 0.5) * 0.19 + 0.015) * 110.0) * 0.55;
      mtnFill += uAccentGlow * clamp(wire, 0.0, 1.0) * 0.36 * wireBreath;
      mtnFill += mix(uAccentGlow, vec3(1.0, 0.35, 0.92), 0.35) * (scanLine + scanLine2) * 0.52;
      float rim = smoothstep(0.013, 0.0, edgeDist);
      col = mix(mtnFill, uAccentGlow * (1.28 + 0.22 * sin(uTime * 3.2)), rim);
    }
    // Lower cyber horizon grid
    if (y <= -0.02) {
      float proj = 0.12 / max(0.02, -y);
      float gx = abs(fract(az * 10.0) - 0.5);
      float gz = abs(fract(proj - uTime * 0.25) - 0.5);
      float gridLine = smoothstep(0.45, 0.49, max(gx, gz));
      col += uAccentGlow * gridLine * 0.35 * smoothstep(-0.45, -0.02, y);
    }
  } else if (uEraMode < 1.5) {
    // ------------------------------------------------------------------------
    // ERA 1: SUPER 16-BIT (Two-layer sunlit pixel clouds, twinkling sparkles,
    //        and crisp vibrant Mode-7 rolling parallax hills)
    // ------------------------------------------------------------------------
    // Subtle twinkling 16-bit pixel sky sparkles in upper sky
    if (y > 0.22) {
      vec2 spUv = vec2(az * 28.0, y * 46.0);
      vec2 spCell = floor(spUv);
      vec2 spF = fract(spUv) - 0.5;
      float sh = hash12(spCell + 19.3);
      if (sh > 0.984) {
        float diamond = abs(spF.x) + abs(spF.y);
        float tw = pow(0.5 + 0.5 * sin(uTime * (3.8 + fract(sh * 23.0) * 2.5) + sh * 95.0), 2.0);
        float sparkMask = step(diamond, 0.16 + tw * 0.22);
        vec3 sparkCol = mix(vec3(1.0, 0.98, 0.85), uSunColor, 0.45);
        col = mix(col, sparkCol, sparkMask * tw * 0.85 * smoothstep(0.22, 0.36, y));
      }
    }

    // Background slower-drifting fluffy pixel clouds
    if (y > 0.15 && y < 0.58) {
      vec2 bgUv = vec2(az * 4.2 + uTime * 0.013, (y - 0.15) * 11.5);
      vec2 pixBg = floor(bgUv * 11.0) / 11.0;
      float nb = valueNoise(pixBg * 1.45 + 3.1) * 0.65 + valueNoise(pixBg * 3.2 + 7.4) * 0.35;
      float bandB = smoothstep(0.15, 0.25, y) * smoothstep(0.58, 0.40, y);
      float valB = nb * bandB;
      if (valB > 0.47) {
        float nbUp = valueNoise((pixBg + vec2(0.0, 0.24)) * 1.45 + 3.1) * 0.65
          + valueNoise((pixBg + vec2(0.0, 0.24)) * 3.2 + 7.4) * 0.35;
        float sunRimB = step(nbUp * bandB, 0.49);
        vec3 bgBase = mix(uSkyHorizon, vec3(0.88, 0.94, 1.0), 0.72);
        vec3 bgRim = mix(vec3(1.0, 0.99, 0.92), uSunColor, 0.38);
        col = mix(bgBase, bgRim, sunRimB * 0.75);
      }
    }

    // Foreground faster-drifting fluffy pixel cumulus clouds with warm sunlit rims
    if (y > 0.08 && y < 0.50) {
      vec2 fgUv = vec2(az * 3.0 + uTime * 0.030, (y - 0.08) * 10.2);
      vec2 pixFg = floor(fgUv * 9.0) / 9.0;
      float n = valueNoise(pixFg * 1.38) * 0.65 + valueNoise(pixFg * 3.05 + 4.2) * 0.35;
      float band = smoothstep(0.08, 0.18, y) * smoothstep(0.50, 0.31, y);
      float density = n * band;
      if (density > 0.45) {
        float nTop = valueNoise((pixFg + vec2(0.0, 0.26)) * 1.38) * 0.65
          + valueNoise((pixFg + vec2(0.0, 0.26)) * 3.05 + 4.2) * 0.35;
        float topRim = step(nTop * band, 0.47);
        float shade = smoothstep(0.45, 0.57, density);
        vec3 underCol = mix(uSkyHorizon, vec3(0.75, 0.85, 0.99), 0.72);
        vec3 bodyCol = mix(underCol, vec3(0.99, 0.99, 1.0), step(0.32, shade));
        vec3 warmRimCol = mix(vec3(1.0, 0.98, 0.88), uSunColor, 0.52);
        col = mix(bodyCol, warmRimCol, topRim);
      }
    }

    // Two vibrant layers of crisp 16-bit rolling pixel hills along horizon
    float azQ = floor(az * 72.0) / 72.0;
    float farHill = 0.058 + 0.044 * sin(azQ * 5.0 + 0.7) + 0.022 * sin(azQ * 11.0);
    float nearHill = 0.024 + 0.034 * sin(azQ * 7.0 - 1.2) + 0.015 * sin(azQ * 15.0 + 0.5);
    if (y < farHill && y > -0.04) {
      vec3 farBase = mix(uSkyHorizon, uSkyBottom * 0.85 + vec3(0.08, 0.34, 0.28), 0.62);
      float farCrest = smoothstep(0.012, 0.0, farHill - y);
      col = mix(farBase, farBase * 1.22 + vec3(0.06, 0.14, 0.10), farCrest);
    }
    if (y < nearHill && y > -0.04) {
      float hillDepth = clamp((nearHill - y) / 0.085, 0.0, 1.0);
      float hillBand = floor(hillDepth * 3.0) / 3.0;
      vec3 nearBright = mix(uSkyBottom, vec3(0.20, 0.66, 0.28), 0.56);
      vec3 nearDeep = nearBright * 0.76 + vec3(0.0, 0.04, 0.04);
      vec3 nearCol = mix(nearBright, nearDeep, hillBand);
      float topHighlight = smoothstep(0.009, 0.0, nearHill - y);
      col = mix(nearCol, nearBright * 1.32 + vec3(0.14, 0.18, 0.04), topHighlight);
    }
  } else if (uEraMode < 2.5) {
    // ------------------------------------------------------------------------
    // ERA 2: ADVANCE (Golden-amber crepuscular sunbeams, pulsing fortress
    //        skyline windows & beacons, rising sunset ember glints)
    // ------------------------------------------------------------------------
    float sunAz = atan(sunDir.x, sunDir.z);
    float dAzSun = wrapAzDelta(az, sunAz);

    // Warm horizon atmospheric glow + low sunset orb glow
    float horizonGlow = exp(-abs(y) * 8.5);
    col += uSunColor * horizonGlow * 0.32;
    float sunsetOrb = exp(-length(vec2(dAzSun * 1.35, (y - 0.10) * 2.3)) * 4.2);
    col += mix(uSunColor, vec3(1.0, 0.76, 0.32), 0.5) * sunsetOrb * 0.38;

    // Warm golden-amber crepuscular sunbeams fanning up from the horizon
    if (y > -0.02 && y < 0.68) {
      float fanAng = atan(dAzSun, max(0.03, y + 0.04));
      float beam1 = pow(0.5 + 0.5 * sin(fanAng * 12.0 + uTime * 0.24), 3.0);
      float beam2 = pow(0.5 + 0.5 * sin(fanAng * 20.0 - uTime * 0.17 + 1.1), 4.0);
      float beamSpread = smoothstep(1.45, 0.0, abs(dAzSun));
      float beamVert = smoothstep(-0.02, 0.07, y) * exp(-max(0.0, y) * 3.1);
      vec3 beamCol = mix(uSunColor, vec3(1.0, 0.68, 0.22), 0.48);
      col += beamCol * (beam1 * 0.65 + beam2 * 0.35) * beamSpread * beamVert * 0.52;
    }

    // Stepped warm horizon clouds with sunlit amber lower edge
    if (y > 0.12 && y < 0.48) {
      vec2 cuv = floor(vec2(az * 5.0 + uTime * 0.016, y * 14.0) * 6.0) / 6.0;
      float cn = valueNoise(cuv * 1.6);
      if (cn > 0.61) {
        float cnLow = valueNoise((cuv - vec2(0.0, 0.25)) * 1.6);
        float warmEdge = step(cnLow, 0.61);
        vec3 cloudFill = mix(uSunColor, vec3(1.0, 0.90, 0.78), 0.50);
        vec3 cloudRim = vec3(1.0, 0.80, 0.38);
        col = mix(col, mix(cloudFill, cloudRim, warmEdge * 0.7), 0.70);
      }
    }

    // Subtle rising ember / dust glints drifting upward in the sunset sky
    if (y > 0.02 && y < 0.55) {
      float sway = sin(y * 18.0 + uTime * 0.95) * 0.014;
      vec2 emUv = vec2((az + sway) * 36.0, (y - uTime * 0.036) * 58.0);
      vec2 emCell = floor(emUv);
      vec2 emF = fract(emUv) - 0.5;
      float eh = hash12(emCell + 41.2);
      if (eh > 0.978) {
        float pulse = 0.45 + 0.55 * sin(uTime * (4.5 + fract(eh * 31.0) * 3.0) + eh * 80.0);
        float dist = length(emF);
        float glint = smoothstep(0.28, 0.04, dist) * pulse;
        float vertFade = smoothstep(0.02, 0.12, y) * smoothstep(0.55, 0.26, y);
        col += vec3(1.0, 0.76, 0.32) * glint * vertFade * 0.85;
      }
    }

    // Blocky fortress / skyline towers circling horizon with pulsing beacon windows
    float towerSlot = floor((az + 3.14159) * 14.0);
    float towerRand = hash12(vec2(towerSlot, 7.0));
    float towerH = 0.025 + step(0.42, towerRand) * (0.04 + towerRand * 0.08);
    float notch = step(0.5, fract((az + 3.14159) * 42.0)) * 0.008;
    float fullH = towerH + notch;
    if (y < fullH && y > -0.03) {
      vec3 fortCol = mix(uSkyBottom * 0.5, vec3(0.14, 0.10, 0.18), 0.68);
      // Warm backlit sunset rim along tower roofline
      float roofRim = smoothstep(0.008, 0.0, fullH - y);
      fortCol += uSunColor * roofRim * 0.38;

      // Softly pulsing / blinking warm beacon windows on towers
      float wx = fract((az + 3.14159) * 42.0);
      float wy = fract(y * 72.0);
      float winMask = step(0.32, wx) * step(wx, 0.68) * step(0.35, wy) * step(wy, 0.72);
      vec2 winId = vec2(floor((az + 3.14159) * 42.0), floor(y * 72.0));
      float winHash = hash12(winId);
      float winOn = step(0.53, winHash);
      float winSpeed = 1.6 + fract(winHash * 17.0) * 3.4;
      float winPulse = 0.42 + 0.58 * (0.5 + 0.5 * sin(uTime * winSpeed + winHash * 65.0));
      // Occasional top-floor warm amber beacon blink
      float isBlinkBeacon = step(0.84, winHash);
      float blink = mix(winPulse, step(0.35, fract(uTime * 0.85 + winHash * 11.0)), isBlinkBeacon * 0.65);
      vec3 winCol = mix(uAccentGlow * 1.2 + vec3(0.32, 0.20, 0.02), vec3(1.0, 0.88, 0.42), 0.45);
      col = mix(fortCol, winCol * (0.65 + 0.55 * blink), winMask * winOn * step(0.01, y));
    } else if (towerRand > 0.74 && y >= fullH && y < fullH + 0.016) {
      // Softly blinking warm beacon spire atop the tallest fortress towers
      float centerDist = abs(fract((az + 3.14159) * 14.0) - 0.5);
      if (centerDist < 0.08) {
        float beaconPulse = 0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * 3.8 + towerSlot * 2.7));
        float bGlow = exp(-length(vec2(centerDist * 16.0, (y - (fullH + 0.007)) * 140.0)) * 2.2);
        col += vec3(1.0, 0.55, 0.18) * bGlow * beaconPulse * 1.15;
      }
    }
  } else {
    // ------------------------------------------------------------------------
    // ERA 3: ULTRA 64 (Radiant sun-flare corona shimmer rays, two-layer sunlit
    //        alpine clouds, bright snow-capped peaks with atmospheric crispness)
    // ------------------------------------------------------------------------
    // Sun disc + radiant rotating sun-flare corona shimmer rays
    if (sunDot > 0.992) {
      col = mix(uSunColor, vec3(1.0), 0.88);
    } else if (sunDot > 0.80) {
      vec3 sunRight = normalize(cross(vec3(0.0, 1.0, 0.0), sunDir));
      vec3 sunUp = cross(sunDir, sunRight);
      float sunPhi = atan(dot(dir, sunUp), dot(dir, sunRight));

      float coreFlare = pow(clamp((sunDot - 0.90) / 0.092, 0.0, 1.0), 2.8);
      float rayEnv = pow(clamp((sunDot - 0.80) / 0.192, 0.0, 1.0), 2.2);
      float raysA = pow(0.5 + 0.5 * sin(sunPhi * 8.0 + uTime * 0.48), 4.0);
      float raysB = pow(0.5 + 0.5 * sin(sunPhi * 14.0 - uTime * 0.32 + 0.7), 5.0);
      float coronaRing = exp(-abs(sunDot - 0.968) * 145.0) * (0.72 + 0.28 * sin(uTime * 3.0 + sunPhi * 4.0));
      vec3 flareTint = mix(uSunColor, vec3(1.0, 0.98, 0.90), 0.55);
      col += uSunColor * coreFlare * 0.58 + flareTint * ((raysA * 0.55 + raysB * 0.45) * rayEnv * 0.42 + coronaRing * 0.28);
    }

    // Layer 1 (far high-altitude alpine cirrus clouds)
    if (y > 0.18 && y < 0.68) {
      vec2 cuvFar = vec2(az * 3.6 - uTime * 0.009, y * 9.0);
      float cnFar = valueNoise(cuvFar * 1.9 + 5.2) * 0.62 + valueNoise(cuvFar * 4.5 + 1.3) * 0.38;
      float bandFar = smoothstep(0.18, 0.30, y) * smoothstep(0.68, 0.44, y);
      float maskFar = smoothstep(0.50, 0.61, cnFar * bandFar);
      vec3 farCloudCol = mix(vec3(0.92, 0.96, 1.0), vec3(1.0, 0.99, 0.94), 0.45);
      col = mix(col, farCloudCol, maskFar * 0.58);
    }

    // Layer 2 (near crisp alpine cumulus clouds with sunlit silver-gold tops)
    if (y > 0.10 && y < 0.52) {
      vec2 cuvNear = vec2(az * 2.5 - uTime * 0.022, y * 7.2);
      float cn = valueNoise(cuvNear * 1.75) * 0.65 + valueNoise(cuvNear * 4.1 + 2.1) * 0.35;
      float cnUp = valueNoise((cuvNear + vec2(0.0, 0.26)) * 1.75) * 0.65
        + valueNoise((cuvNear + vec2(0.0, 0.26)) * 4.1 + 2.1) * 0.35;
      float band = smoothstep(0.10, 0.20, y) * smoothstep(0.52, 0.32, y);
      float mask = smoothstep(0.46, 0.56, cn * band);
      if (mask > 0.01) {
        float topCrest = clamp((cn - cnUp) * 3.8 + 0.35, 0.0, 1.0);
        vec3 cloudShadow = mix(uSkyHorizon, vec3(0.74, 0.84, 0.96), 0.65);
        vec3 cloudTop = mix(vec3(1.0, 0.995, 0.96), uSunColor, 0.36);
        vec3 cloudCol = mix(cloudShadow, cloudTop, smoothstep(0.22, 0.78, topCrest));
        col = mix(col, cloudCol, mask * 0.88);
      }
    }

    // Distant faint atmospheric alpine peaks peeking behind foreground ridge
    float farRidge = 0.068
      + 0.062 * abs(sin(az * 4.0 - 0.5))
      + 0.032 * abs(sin(az * 10.0 + 1.4));
    if (y < farRidge && y > -0.04) {
      vec3 farPeakCol = mix(uSkyHorizon, vec3(0.56, 0.72, 0.92), 0.55);
      float farSnow = smoothstep(farRidge - 0.024, farRidge - 0.004, y);
      col = mix(farPeakCol, mix(uSkyHorizon, vec3(0.95, 0.98, 1.0), 0.78), farSnow * 0.75);
    }

    // Snow-capped jagged alpine mountain ring with bright atmospheric crispness
    float ridge1 = 0.045
      + 0.085 * abs(sin(az * 3.0 + 0.8))
      + 0.042 * abs(sin(az * 8.0 - 0.4))
      + 0.022 * abs(sin(az * 17.0 + 1.3));
    if (y < ridge1 && y > -0.04) {
      float slopeDir = cos(az * 3.0 + 0.8) + 0.5 * cos(az * 8.0 - 0.4);
      vec3 rockLit = mix(uSkyBottom, vec3(0.40, 0.50, 0.68), 0.58);
      vec3 rockShadow = rockLit * 0.62;
      vec3 rockCol = slopeDir > 0.0 ? rockLit : rockShadow;
      // Snow cap near peaks
      float snowLine = ridge1 - 0.034 - 0.012 * sin(az * 13.0);
      float isSnow = smoothstep(snowLine - 0.008, snowLine + 0.008, y);
      vec3 snowCol = slopeDir > 0.0 ? vec3(0.99, 0.995, 1.0) : vec3(0.78, 0.88, 0.98);
      vec3 mtnCol = mix(rockCol, snowCol, isSnow * step(0.062, ridge1));
      // Crisp sunlit ice-gold rim highlight along alpine crest
      float crestRim = smoothstep(0.009, 0.0, ridge1 - y) * step(0.0, slopeDir);
      mtnCol += mix(vec3(0.92, 0.98, 1.0), uSunColor, 0.4) * crestRim * 0.35;
      // Bright crisp alpine valley mist hugging base of peaks
      float baseMist = smoothstep(0.055, -0.02, y);
      col = mix(mtnCol, mix(uSkyHorizon, vec3(0.90, 0.96, 1.0), 0.48), baseMist * 0.32);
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
    this.material.uniforms.uEraMode.value = ERA_MODE_MAP[era] ?? 3;
  }

  update(timeSec: number, cameraPos: THREE.Vector3): void {
    this.material.uniforms.uTime.value = timeSec;
    this.mesh.position.copy(cameraPos);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
