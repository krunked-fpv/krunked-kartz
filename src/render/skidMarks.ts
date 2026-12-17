// ============================================================================
// KRUNKED KARTZ — ZERO-ALLOCATION POOLED 3D SKIDMARKS & BOOST PLASMA RIBBONS
// Renders up to 512 flat road-hugging instanced quads (y + 0.045) with custom
// per-instance color/alpha/style attributes:
//  - Scorched twin-groove rubber on asphalt drifts
//  - Electric cyan / emerald / fiery orange-gold plasma streaks on drift tiers & boosts
//  - Icy shimmer streaks on Ice, foam wakes on Water, earthy ruts on Grass/Sand/Snow
// ============================================================================

import * as THREE from 'three';
import { GroundType, MAX_KARTS, type SimState } from '../contracts/index.js';
import type { KartAnchorProvider } from './kartFxAnchors.js';

const MAX_SKIDS = 512;
const SKID_Y_OFFSET = 0.045;
const REAR_OFFSET = 0.92;
const TIRE_HALF_TRACK = 0.72;
// Legacy sprite rear tyre sits 0.78 m back; marks start 0.14 m behind the contact patch
const LEGACY_REAR_WHEEL_Z = -0.78;
const MIN_SEG_DIST = 0.52;
const MAX_SEG_DIST = 7.5;

const SKID_VERT = /* glsl */ `
attribute vec4 aColorAlpha;
attribute float aStyle;

varying vec2 vUv;
varying vec4 vColorAlpha;
varying float vStyle;
varying float vViewZ;

void main() {
  vUv = uv;
  vColorAlpha = aColorAlpha;
  vStyle = aStyle;
  #ifdef USE_INSTANCING
    vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  #else
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  #endif
  vViewZ = mvPos.z;
  gl_Position = projectionMatrix * mvPos;
}
`;

const SKID_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec4 vColorAlpha;
varying float vStyle;
varying float vViewZ;

void main() {
  float edgeX = smoothstep(0.0, 0.22, vUv.x) * (1.0 - smoothstep(0.78, 1.0, vUv.x));
  float edgeY = smoothstep(0.0, 0.14, vUv.y) * (1.0 - smoothstep(0.86, 1.0, vUv.y));
  float distFade = 1.0 - smoothstep(110.0, 290.0, -vViewZ);

  vec3 col = vColorAlpha.rgb;
  float alpha = edgeX * edgeY * vColorAlpha.a * distFade;

  if (vStyle > 0.5 && vStyle < 1.5) {
    // Style 1: Electric drift plasma / boost overdrive ribbon with blazing hot core
    float core = pow(max(0.0, sin(vUv.x * 3.14159265)), 1.5);
    col = mix(col, vec3(1.0, 0.98, 0.94), core * 0.46);
    alpha *= (0.76 + 0.24 * core);
  } else if (vStyle >= 1.5) {
    // Style 2: Icy shimmer / water wake streak
    float glint = 0.8 + 0.2 * sin(vUv.y * 18.0 + vUv.x * 8.0);
    col = mix(col, vec3(1.0), 0.22 * glint);
    alpha *= glint;
  } else {
    // Style 0: Twin-groove rubber / offroad tread
    float groove = 0.76 + 0.24 * step(0.32, abs(vUv.x - 0.5) * 2.0);
    alpha *= groove;
  }

  if (alpha < 0.015) {
    discard;
  }

  gl_FragColor = vec4(col, alpha);
}
`;

interface SkidSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  width: number;
  length: number;
  age: number;
  maxAge: number;
  r: number;
  g: number;
  b: number;
  alpha: number;
  style: number; // 0 = rubber/rut, 1 = plasma/boost, 2 = ice/water shimmer
}

interface KartTireTracker {
  hasPrev: boolean;
  leftX: number;
  leftY: number;
  leftZ: number;
  rightX: number;
  rightY: number;
  rightZ: number;
}

export class SkidMarkPool {
  readonly mesh: THREE.InstancedMesh;

  private readonly geo: THREE.PlaneGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly slots: SkidSlot[] = [];
  private readonly trackers: KartTireTracker[] = [];
  private cursor = 0;
  /** 3D Arcade rigs: real per-chassis rear track (null = legacy billboard track) */
  private anchorProvider: KartAnchorProvider | null = null;

  private readonly colorAlphaArray = new Float32Array(MAX_SKIDS * 4);
  private readonly styleArray = new Float32Array(MAX_SKIDS);
  private readonly colorAlphaAttr: THREE.InstancedBufferAttribute;
  private readonly styleAttr: THREE.InstancedBufferAttribute;

  // Zero-allocation scratch object
  private readonly dummy = new THREE.Object3D();

  setAnchorProvider(provider: KartAnchorProvider | null): void {
    this.anchorProvider = provider;
  }

  constructor() {
    this.geo = new THREE.PlaneGeometry(1, 1);
    this.geo.rotateX(-Math.PI / 2);

    this.colorAlphaAttr = new THREE.InstancedBufferAttribute(this.colorAlphaArray, 4);
    this.colorAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('aColorAlpha', this.colorAlphaAttr);

    this.styleAttr = new THREE.InstancedBufferAttribute(this.styleArray, 1);
    this.styleAttr.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('aStyle', this.styleAttr);

    this.mat = new THREE.ShaderMaterial({
      vertexShader: SKID_VERT,
      fragmentShader: SKID_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });

    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, MAX_SKIDS);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;

    for (let i = 0; i < MAX_SKIDS; i++) {
      this.slots.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        width: 0.28,
        length: 0.8,
        age: 0,
        maxAge: 1.5,
        r: 0.1,
        g: 0.1,
        b: 0.12,
        alpha: 0.6,
        style: 0,
      });
    }

    for (let i = 0; i < MAX_KARTS; i++) {
      this.trackers.push({
        hasPrev: false,
        leftX: 0,
        leftY: 0,
        leftZ: 0,
        rightX: 0,
        rightY: 0,
        rightZ: 0,
      });
    }
  }

  private spawnQuad(
    x: number,
    y: number,
    z: number,
    yaw: number,
    width: number,
    length: number,
    maxAge: number,
    r: number,
    g: number,
    b: number,
    alpha: number,
    style: number
  ): void {
    const s = this.slots[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_SKIDS;
    s.active = true;
    s.x = x;
    s.y = y;
    s.z = z;
    s.yaw = yaw;
    s.width = width;
    s.length = length;
    s.age = 0;
    s.maxAge = maxAge;
    s.r = r;
    s.g = g;
    s.b = b;
    s.alpha = alpha;
    s.style = style;
  }

  reset(): void {
    for (let i = 0; i < MAX_SKIDS; i++) {
      this.slots[i].active = false;
    }
    for (let i = 0; i < this.trackers.length; i++) {
      this.trackers[i].hasPrev = false;
    }
    this.cursor = 0;
    this.mesh.count = 0;
  }

  update(state: SimState, dt: number, timeSec: number): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));

    // 1. Emit new rear-tire skid / plasma / wake segments for active grounded karts
    const kartCount = Math.min(state.karts.length, this.trackers.length);
    for (let i = 0; i < kartCount; i++) {
      const k = state.karts[i];
      const tr = this.trackers[i];

      if (
        !k.alive ||
        k.battleEliminated ||
        !k.grounded ||
        k.respawnTimer > 0 ||
        k.cannonTimer > 0 ||
        Math.abs(k.forwardSpeed) < 5.0
      ) {
        tr.hasPrev = false;
        continue;
      }

      const isGolden = k.goldenTimer > 0;
      const isBoosting = k.boostTimer > 0 || isGolden || k.slipstreamActive;
      const isDrifting = k.driftState !== 'none';
      const gt = k.groundType;
      const isIce = gt === GroundType.Ice;
      const isWater = gt === GroundType.Water || gt === GroundType.ShallowWater;
      const isLava = gt === GroundType.Lava;
      const isOffroad =
        gt === GroundType.Grass || gt === GroundType.Sand || gt === GroundType.Snow;

      const shouldEmit =
        isDrifting ||
        isBoosting ||
        isWater ||
        isLava ||
        (isIce && Math.abs(k.visualSteer) > 0.3) ||
        (isOffroad && Math.abs(k.forwardSpeed) > 10.5);

      if (!shouldEmit) {
        tr.hasPrev = false;
        continue;
      }

      const sinY = Math.sin(k.yaw);
      const cosY = Math.cos(k.yaw);
      // forward = (sinY, cosY), right = (-cosY, sinY)
      const anchors = this.anchorProvider ? this.anchorProvider(k.id) : null;
      // Same trailing gap behind the tyre as the legacy sprite (0.92 - 0.78 = 0.14 m)
      const rearOffset = anchors ? REAR_OFFSET - (anchors.rearWheel[2] - LEGACY_REAR_WHEEL_Z) : REAR_OFFSET;
      const halfTrack = anchors ? anchors.rearWheel[0] : TIRE_HALF_TRACK;
      const rearX = k.x - sinY * rearOffset;
      const rearZ = k.z - cosY * rearOffset;
      const rightX = -cosY * halfTrack;
      const rightZ = sinY * halfTrack;

      const lx = rearX - rightX;
      const lz = rearZ - rightZ;
      const rx = rearX + rightX;
      const rz = rearZ + rightZ;
      const ty = k.y + SKID_Y_OFFSET;

      if (!tr.hasPrev) {
        tr.hasPrev = true;
        tr.leftX = lx;
        tr.leftY = ty;
        tr.leftZ = lz;
        tr.rightX = rx;
        tr.rightY = ty;
        tr.rightZ = rz;
        continue;
      }

      const ldx = lx - tr.leftX;
      const ldz = lz - tr.leftZ;
      const lDist = Math.hypot(ldx, ldz);
      const rdx = rx - tr.rightX;
      const rdz = rz - tr.rightZ;
      const rDist = Math.hypot(rdx, rdz);
      const maxDist = lDist > rDist ? lDist : rDist;

      if (maxDist > MAX_SEG_DIST) {
        tr.leftX = lx;
        tr.leftY = ty;
        tr.leftZ = lz;
        tr.rightX = rx;
        tr.rightY = ty;
        tr.rightZ = rz;
        continue;
      }

      if (maxDist < MIN_SEG_DIST) {
        continue;
      }

      // Select surface / tier style & vibrant palette
      let r = 0.08;
      let g = 0.09;
      let b = 0.13;
      let alpha = 0.64;
      let width = 0.27;
      let maxAge = 1.95;
      let style = 0;

      if (isGolden) {
        r = 1.0;
        g = 0.88;
        b = 0.24;
        alpha = 0.9;
        width = 0.44;
        maxAge = 0.95;
        style = 1;
      } else if (k.boostTimer > 0) {
        style = 1;
        if (k.boostTier >= 3) {
          const pulse = Math.sin(timeSec * 24 + i) > 0;
          r = 1.0;
          g = pulse ? 0.32 : 0.56;
          b = pulse ? 0.74 : 0.1;
          width = 0.42;
          alpha = 0.88;
          maxAge = 0.85;
        } else if (k.boostTier === 2) {
          r = 1.0;
          g = 0.62;
          b = 0.12;
          width = 0.37;
          alpha = 0.84;
          maxAge = 0.78;
        } else {
          r = 0.12;
          g = 0.94;
          b = 1.0;
          width = 0.34;
          alpha = 0.8;
          maxAge = 0.72;
        }
      } else if (k.slipstreamActive) {
        r = 0.48;
        g = 0.96;
        b = 1.0;
        alpha = 0.76;
        width = 0.34;
        maxAge = 0.68;
        style = 1;
      } else if (isDrifting && k.driftTier > 0) {
        style = 1;
        if (k.driftTier === 1) {
          r = 0.08;
          g = 0.95;
          b = 1.0;
          width = 0.31;
          alpha = 0.78;
          maxAge = 1.05;
        } else if (k.driftTier === 2) {
          r = 0.18;
          g = 1.0;
          b = 0.42;
          width = 0.35;
          alpha = 0.84;
          maxAge = 1.15;
        } else {
          r = 1.0;
          g = 0.46;
          b = 0.08;
          width = 0.4;
          alpha = 0.9;
          maxAge = 1.25;
        }
      } else if (isIce) {
        r = 0.74;
        g = 0.96;
        b = 1.0;
        alpha = 0.72;
        width = 0.3;
        maxAge = 1.4;
        style = 2;
      } else if (isWater) {
        r = 0.68;
        g = 0.94;
        b = 1.0;
        alpha = 0.66;
        width = 0.36;
        maxAge = 0.65;
        style = 2;
      } else if (isLava) {
        r = 1.0;
        g = 0.34;
        b = 0.06;
        alpha = 0.78;
        width = 0.32;
        maxAge = 1.05;
        style = 1;
      } else if (gt === GroundType.Grass) {
        r = 0.2;
        g = 0.34;
        b = 0.14;
        alpha = 0.5;
        width = 0.29;
        maxAge = 1.65;
        style = 0;
      } else if (gt === GroundType.Sand) {
        r = 0.64;
        g = 0.48;
        b = 0.26;
        alpha = 0.52;
        width = 0.3;
        maxAge = 1.7;
        style = 0;
      } else if (gt === GroundType.Snow) {
        r = 0.72;
        g = 0.84;
        b = 0.96;
        alpha = 0.58;
        width = 0.3;
        maxAge = 1.75;
        style = 0;
      }

      if (lDist >= 0.15) {
        const lYaw = Math.atan2(ldx, ldz);
        this.spawnQuad(
          (tr.leftX + lx) * 0.5,
          (tr.leftY + ty) * 0.5,
          (tr.leftZ + lz) * 0.5,
          lYaw,
          width,
          lDist * 1.16 + 0.14,
          maxAge,
          r,
          g,
          b,
          alpha,
          style
        );
      }

      if (rDist >= 0.15) {
        const rYaw = Math.atan2(rdx, rdz);
        this.spawnQuad(
          (tr.rightX + rx) * 0.5,
          (tr.rightY + ty) * 0.5,
          (tr.rightZ + rz) * 0.5,
          rYaw,
          width,
          rDist * 1.16 + 0.14,
          maxAge,
          r,
          g,
          b,
          alpha,
          style
        );
      }

      tr.leftX = lx;
      tr.leftY = ty;
      tr.leftZ = lz;
      tr.rightX = rx;
      tr.rightY = ty;
      tr.rightZ = rz;
    }

    // 2. Age & pack active skids into GPU buffers
    let activeCount = 0;
    for (let i = 0; i < MAX_SKIDS; i++) {
      const s = this.slots[i];
      if (!s.active) continue;
      s.age += safeDt;
      if (s.age >= s.maxAge) {
        s.active = false;
        continue;
      }

      const t = s.age / s.maxAge;
      const fade = 1.0 - t * t;
      // Gently taper plasma ribbons as they vanish for sleek arcade plasma streaks
      const widthScale = s.style === 1 ? s.width * (0.45 + 0.55 * (1.0 - t)) : s.width;

      this.dummy.position.set(s.x, s.y, s.z);
      this.dummy.rotation.set(0, s.yaw, 0);
      this.dummy.scale.set(widthScale, 1.0, s.length);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(activeCount, this.dummy.matrix);

      const cIdx = activeCount * 4;
      this.colorAlphaArray[cIdx] = s.r;
      this.colorAlphaArray[cIdx + 1] = s.g;
      this.colorAlphaArray[cIdx + 2] = s.b;
      this.colorAlphaArray[cIdx + 3] = s.alpha * fade;
      this.styleArray[activeCount] = s.style;
      activeCount++;
    }

    this.mesh.count = activeCount;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.colorAlphaAttr.needsUpdate = true;
    this.styleAttr.needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
