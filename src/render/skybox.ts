// ============================================================================
// KRUNKED KARTZ — PROCEDURAL MULTI-ERA SKY DOME
// Renders vibrant era-specific skies on a camera-centered dome:
//  - vr:      Synthwave horizon sun, glowing wireframe mountains, starry zenith
//  - super16: Crisp 16-bit stepped bands, fluffy pixel clouds, parallax hills
//  - advance: Warm fortress skyline silhouette, amber sunset glow & towers
//  - ultra64: Crisp daytime alpine snow-capped peaks, sun flare & bright clouds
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
    // ERA 0: VR SYNTHWAVE (Outrun sliced sun, neon mountains, starfield)
    // ------------------------------------------------------------------------
    if (y > 0.08) {
      vec2 starCell = floor(vec2(az * 42.0, y * 75.0));
      float h = hash12(starCell);
      if (h > 0.985) {
        float twinkle = 0.65 + 0.35 * sin(uTime * 3.5 + h * 120.0);
        col += vec3(0.85, 0.92, 1.0) * twinkle * smoothstep(0.08, 0.32, y);
      }
    }

    // Giant sliced retro horizon sun
    float sunRadius = 0.982;
    if (sunDot > sunRadius) {
      float sunGrad = clamp((dir.y - 0.02) / 0.28, 0.0, 1.0);
      vec3 sunCol = mix(vec3(1.0, 0.18, 0.58), vec3(1.0, 0.92, 0.32), sunGrad);
      float stripe = fract(dir.y * 42.0 - uTime * 0.18);
      float cut = smoothstep(0.06, 0.22, sunGrad);
      float sliceMask = step(0.18 * (1.0 - cut * 0.7), stripe);
      col = mix(col, sunCol, sliceMask);
    } else if (sunDot > 0.92) {
      float halo = pow((sunDot - 0.92) / 0.062, 2.0);
      col += uAccentGlow * halo * 0.45;
    }

    // Jagged glowing wireframe horizon mountains
    float mtnH = 0.03
      + 0.075 * abs(sin(az * 4.0 + 0.4))
      + 0.045 * abs(sin(az * 9.0 - 1.1))
      + 0.025 * abs(sin(az * 19.0));
    if (y < mtnH && y > -0.02) {
      float edgeDist = mtnH - y;
      vec3 mtnFill = mix(uSkyBottom * 0.65, vec3(0.08, 0.04, 0.18), 0.7);
      // Neon wireframe grid lines across mountain flank
      float wire = step(0.90, fract(az * 16.0)) + step(0.90, fract(y * 48.0));
      mtnFill += uAccentGlow * clamp(wire, 0.0, 1.0) * 0.35;
      float rim = smoothstep(0.012, 0.0, edgeDist);
      col = mix(mtnFill, uAccentGlow * 1.35, rim);
    }
    // Lower cyber horizon grid
    if (y <= -0.02) {
      float proj = 0.12 / max(0.02, -y);
      float gx = abs(fract(az * 10.0) - 0.5);
      float gz = abs(fract(proj - uTime * 0.25) - 0.5);
      float gridLine = smoothstep(0.45, 0.49, max(gx, gz));
      col += uAccentGlow * gridLine * 0.32 * smoothstep(-0.45, -0.02, y);
    }
  } else if (uEraMode < 1.5) {
    // ------------------------------------------------------------------------
    // ERA 1: SUPER 16-BIT (Fluffy pixel clouds + layered Mode-7 parallax hills)
    // ------------------------------------------------------------------------
    // Fluffy pixel-stepped cumulus clouds
    if (y > 0.08 && y < 0.55) {
      vec2 cuv = vec2(az * 3.2 + uTime * 0.018, (y - 0.08) * 10.5);
      vec2 pixCuv = floor(cuv * 10.0) / 10.0;
      float n = valueNoise(pixCuv * 1.4) * 0.65 + valueNoise(pixCuv * 3.1 + 4.2) * 0.35;
      float band = smoothstep(0.08, 0.18, y) * smoothstep(0.54, 0.34, y);
      if (n * band > 0.46) {
        float shade = smoothstep(0.46, 0.58, n * band);
        vec3 cloudCol = mix(mix(uSkyHorizon, vec3(0.82, 0.88, 1.0), 0.7), vec3(1.0), step(0.35, shade));
        col = cloudCol;
      }
    }

    // Two layers of rolling pixel hills along horizon
    float farHill = 0.055 + 0.042 * sin(az * 5.0 + 0.7) + 0.022 * sin(az * 11.0);
    float nearHill = 0.022 + 0.032 * sin(az * 7.0 - 1.2) + 0.015 * sin(az * 15.0 + 0.5);
    if (y < farHill && y > -0.04) {
      vec3 farCol = mix(uSkyHorizon, uSkyBottom * 0.9 + vec3(0.08, 0.24, 0.18), 0.55);
      col = farCol;
    }
    if (y < nearHill && y > -0.04) {
      vec3 nearCol = mix(uSkyBottom, vec3(0.16, 0.52, 0.24), 0.45);
      float topHighlight = smoothstep(0.009, 0.0, nearHill - y);
      col = mix(nearCol, nearCol * 1.25 + vec3(0.08, 0.12, 0.04), topHighlight);
    }
  } else if (uEraMode < 2.5) {
    // ------------------------------------------------------------------------
    // ERA 2: ADVANCE (Warm atmospheric skyline, castle/fortress towers & glow)
    // ------------------------------------------------------------------------
    // Warm horizon atmospheric glow
    float horizonGlow = exp(-abs(y) * 9.0);
    col += uSunColor * horizonGlow * 0.28;

    // Stepped horizon clouds
    if (y > 0.12 && y < 0.46) {
      vec2 cuv = floor(vec2(az * 5.0 + uTime * 0.015, y * 14.0) * 6.0) / 6.0;
      float cn = valueNoise(cuv * 1.6);
      if (cn > 0.62) {
        col = mix(col, mix(uSunColor, vec3(1.0, 0.92, 0.82), 0.5), 0.68);
      }
    }

    // Blocky fortress / skyline towers circling horizon
    float towerSlot = floor((az + 3.14159) * 14.0);
    float towerRand = hash12(vec2(towerSlot, 7.0));
    float towerH = 0.025 + step(0.42, towerRand) * (0.04 + towerRand * 0.08);
    // Battlement notches on top
    float notch = step(0.5, fract((az + 3.14159) * 42.0)) * 0.008;
    float fullH = towerH + notch;
    if (y < fullH && y > -0.03) {
      vec3 fortCol = mix(uSkyBottom * 0.5, vec3(0.14, 0.10, 0.18), 0.68);
      // Warm lit pixel windows on towers
      float wx = fract((az + 3.14159) * 42.0);
      float wy = fract(y * 72.0);
      float winMask = step(0.32, wx) * step(wx, 0.68) * step(0.35, wy) * step(wy, 0.72);
      float winOn = step(0.55, hash12(vec2(floor((az + 3.14159) * 42.0), floor(y * 72.0))));
      col = mix(fortCol, uAccentGlow * 1.2 + vec3(0.3, 0.2, 0.0), winMask * winOn * step(0.01, y));
    }
  } else {
    // ------------------------------------------------------------------------
    // ERA 3: ULTRA 64 (Crisp alpine snow-capped peaks, radiant sun flare & clouds)
    // ------------------------------------------------------------------------
    // Sun disc + crisp flare
    if (sunDot > 0.992) {
      col = mix(uSunColor, vec3(1.0), 0.85);
    } else if (sunDot > 0.90) {
      float flare = pow((sunDot - 0.90) / 0.092, 3.0);
      col += uSunColor * flare * 0.58;
    }

    // Crisp high-altitude arcade clouds
    if (y > 0.14 && y < 0.60) {
      vec2 cuv = vec2(az * 2.8 - uTime * 0.012, y * 7.5);
      float cn = valueNoise(cuv * 1.8) * 0.65 + valueNoise(cuv * 4.2 + 2.1) * 0.35;
      float band = smoothstep(0.14, 0.24, y) * smoothstep(0.60, 0.38, y);
      float mask = smoothstep(0.48, 0.58, cn * band);
      col = mix(col, vec3(0.98, 0.99, 1.0), mask * 0.86);
    }

    // Snow-capped jagged alpine mountain ring
    float ridge1 = 0.045
      + 0.085 * abs(sin(az * 3.0 + 0.8))
      + 0.042 * abs(sin(az * 8.0 - 0.4))
      + 0.022 * abs(sin(az * 17.0 + 1.3));
    if (y < ridge1 && y > -0.04) {
      float slopeDir = cos(az * 3.0 + 0.8) + 0.5 * cos(az * 8.0 - 0.4);
      vec3 rockLit = mix(uSkyBottom, vec3(0.38, 0.46, 0.62), 0.55);
      vec3 rockShadow = rockLit * 0.62;
      vec3 rockCol = slopeDir > 0.0 ? rockLit : rockShadow;
      // Snow cap near peaks
      float snowLine = ridge1 - 0.032 - 0.012 * sin(az * 13.0);
      float isSnow = smoothstep(snowLine - 0.008, snowLine + 0.008, y);
      vec3 snowCol = slopeDir > 0.0 ? vec3(0.98, 0.99, 1.0) : vec3(0.76, 0.85, 0.96);
      col = mix(rockCol, snowCol, isSnow * step(0.065, ridge1));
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
