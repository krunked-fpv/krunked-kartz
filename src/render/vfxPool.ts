// ============================================================================
// KRUNKED KARTZ — ZERO-ALLOCATION POOLED VFX, PICKUPS & PROJECTILES
// Uses pre-allocated THREE.InstancedMesh pools for:
//  - Drift sparks (Tier 1 cyan/yellow, Tier 2 bright green, Tier 3 fiery orange-red)
//  - Turbo flame exhaust puffs, slipstream windcone streaks, wall-hit bursts
//  - Expanding explosion shockwaves
//  - Rotating rainbow '?' Item Boxes, golden Rings, Golden Shrooms, Mission gates/
//    jewels/enemies, Battle Relic, Boss entity, and all 3D weapon projectiles!
// ============================================================================

import * as THREE from 'three';
import {
  SLIPSTREAM_CONFIG,
  type PickupEntity,
  type PowerupEntity,
  type SimState,
} from '../contracts/index.js';
import { forwardFromYaw, rightFromYaw } from '../contracts/splineMath.js';
import { createItemBoxTexture } from '../assets/proceduralArt.js';

const MAX_PARTICLES = 384;
const MAX_SHOCKWAVES = 20;
const MAX_ITEM_BOXES = 64;
const MAX_RINGS = 128;
const MAX_SHROOMS = 48;
const MAX_JEWELS = 64;
const MAX_GATES = 48;
const MAX_ENEMIES = 48;
const MAX_PROJECTILES = 96;

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  size: number;
  stretch: number;
  gravity: number;
  r: number;
  g: number;
  b: number;
}

interface ShockwaveSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  age: number;
  maxAge: number;
  maxRadius: number;
  r: number;
  g: number;
  b: number;
}

export class VfxAndEntityPool {
  readonly root = new THREE.Group();

  // Particle & shockwave pools
  private readonly particles: ParticleSlot[] = [];
  private particleCursor = 0;
  private readonly particleMesh: THREE.InstancedMesh;
  private readonly particleGeo: THREE.OctahedronGeometry;
  private readonly particleMat: THREE.MeshBasicMaterial;

  private readonly shockwaves: ShockwaveSlot[] = [];
  private shockwaveCursor = 0;
  private readonly shockwaveMesh: THREE.InstancedMesh;
  private readonly shockwaveGeo: THREE.TorusGeometry;
  private readonly shockwaveMat: THREE.MeshBasicMaterial;

  // World Pickups (InstancedMeshes)
  private readonly itemBoxTex: THREE.CanvasTexture;
  private readonly itemBoxGeo: THREE.BoxGeometry;
  private readonly itemBoxMat: THREE.MeshBasicMaterial;
  private readonly itemBoxMesh: THREE.InstancedMesh;

  private readonly ringGeo: THREE.TorusGeometry;
  private readonly ringMat: THREE.MeshLambertMaterial;
  private readonly ringMesh: THREE.InstancedMesh;

  private readonly shroomCapGeo: THREE.SphereGeometry;
  private readonly shroomCapMat: THREE.MeshLambertMaterial;
  private readonly shroomCapMesh: THREE.InstancedMesh;
  private readonly shroomStemGeo: THREE.CylinderGeometry;
  private readonly shroomStemMat: THREE.MeshLambertMaterial;
  private readonly shroomStemMesh: THREE.InstancedMesh;

  private readonly jewelGeo: THREE.OctahedronGeometry;
  private readonly jewelMat: THREE.MeshBasicMaterial;
  private readonly jewelMesh: THREE.InstancedMesh;

  private readonly gateGeo: THREE.TorusGeometry;
  private readonly gateMat: THREE.MeshBasicMaterial;
  private readonly gateMesh: THREE.InstancedMesh;

  private readonly enemyGeo: THREE.IcosahedronGeometry;
  private readonly enemyMat: THREE.MeshLambertMaterial;
  private readonly enemyMesh: THREE.InstancedMesh;

  private readonly relicGeo: THREE.OctahedronGeometry;
  private readonly relicMat: THREE.MeshBasicMaterial;
  private readonly relicMesh: THREE.Mesh;

  // Mission Boss visual
  private readonly bossGroup = new THREE.Group();
  private readonly bossCoreGeo: THREE.IcosahedronGeometry;
  private readonly bossCoreMat: THREE.MeshLambertMaterial;
  private readonly bossRingGeo: THREE.TorusGeometry;
  private readonly bossRingMat: THREE.MeshBasicMaterial;
  private readonly bossRingMesh: THREE.Mesh;

  // Projectiles (colored InstancedMesh spheres + shard cones)
  private readonly projOrbGeo: THREE.SphereGeometry;
  private readonly projOrbMat: THREE.MeshLambertMaterial;
  private readonly projOrbMesh: THREE.InstancedMesh;

  private readonly projShardGeo: THREE.ConeGeometry;
  private readonly projShardMat: THREE.MeshBasicMaterial;
  private readonly projShardMesh: THREE.InstancedMesh;

  // Zero-allocation scratch helpers
  private readonly dummy = new THREE.Object3D();
  private readonly tmpCol = new THREE.Color();
  private lastProcessedTick = -1;
  private rng = 0x9e3779b9;

  constructor() {
    // 1. Particle pool
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 0.4,
        size: 0.2,
        stretch: 1,
        gravity: 0,
        r: 1,
        g: 1,
        b: 1,
      });
    }
    this.particleGeo = new THREE.OctahedronGeometry(0.16, 0);
    this.particleMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    this.particleMesh = new THREE.InstancedMesh(this.particleGeo, this.particleMat, MAX_PARTICLES);
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particleMesh.count = 0;
    this.particleMesh.frustumCulled = false;
    this.root.add(this.particleMesh);

    // 2. Explosion shockwave pool
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      this.shockwaves.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        age: 0,
        maxAge: 0.45,
        maxRadius: 5,
        r: 1,
        g: 0.65,
        b: 0.1,
      });
    }
    this.shockwaveGeo = new THREE.TorusGeometry(1.0, 0.14, 8, 24);
    this.shockwaveGeo.rotateX(Math.PI / 2);
    this.shockwaveMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.shockwaveMesh = new THREE.InstancedMesh(this.shockwaveGeo, this.shockwaveMat, MAX_SHOCKWAVES);
    this.shockwaveMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shockwaveMesh.count = 0;
    this.shockwaveMesh.frustumCulled = false;
    this.root.add(this.shockwaveMesh);

    // 3. Rainbow '?' Item Boxes
    this.itemBoxTex = createItemBoxTexture();
    this.itemBoxGeo = new THREE.BoxGeometry(1.55, 1.55, 1.55);
    this.itemBoxMat = new THREE.MeshBasicMaterial({ map: this.itemBoxTex });
    this.itemBoxMesh = new THREE.InstancedMesh(this.itemBoxGeo, this.itemBoxMat, MAX_ITEM_BOXES);
    this.itemBoxMesh.count = 0;
    this.itemBoxMesh.frustumCulled = false;
    this.root.add(this.itemBoxMesh);

    // 4. Spinning Golden Rings
    this.ringGeo = new THREE.TorusGeometry(0.88, 0.22, 8, 16);
    this.ringMat = new THREE.MeshLambertMaterial({
      color: '#ffd624',
      emissive: new THREE.Color('#ff9d00'),
      emissiveIntensity: 0.55,
    });
    this.ringMesh = new THREE.InstancedMesh(this.ringGeo, this.ringMat, MAX_RINGS);
    this.ringMesh.count = 0;
    this.ringMesh.frustumCulled = false;
    this.root.add(this.ringMesh);

    // 5. Golden Shrooms
    this.shroomCapGeo = new THREE.SphereGeometry(0.75, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55);
    this.shroomCapMat = new THREE.MeshLambertMaterial({
      color: '#ffe142',
      emissive: new THREE.Color('#ffaa00'),
      emissiveIntensity: 0.48,
    });
    this.shroomCapMesh = new THREE.InstancedMesh(this.shroomCapGeo, this.shroomCapMat, MAX_SHROOMS);
    this.shroomCapMesh.count = 0;
    this.shroomCapMesh.frustumCulled = false;
    this.root.add(this.shroomCapMesh);

    this.shroomStemGeo = new THREE.CylinderGeometry(0.32, 0.42, 0.72, 8);
    this.shroomStemMat = new THREE.MeshLambertMaterial({ color: '#fff3cc' });
    this.shroomStemMesh = new THREE.InstancedMesh(this.shroomStemGeo, this.shroomStemMat, MAX_SHROOMS);
    this.shroomStemMesh.count = 0;
    this.shroomStemMesh.frustumCulled = false;
    this.root.add(this.shroomStemMesh);

    // 6. Mission Jewels
    this.jewelGeo = new THREE.OctahedronGeometry(0.85, 0);
    this.jewelMat = new THREE.MeshBasicMaterial({ color: '#42ffea' });
    this.jewelMesh = new THREE.InstancedMesh(this.jewelGeo, this.jewelMat, MAX_JEWELS);
    this.jewelMesh.count = 0;
    this.jewelMesh.frustumCulled = false;
    this.root.add(this.jewelMesh);

    // 7. Mission Gates / Drift Gates
    this.gateGeo = new THREE.TorusGeometry(3.8, 0.34, 8, 20, Math.PI);
    this.gateMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    this.gateMesh = new THREE.InstancedMesh(this.gateGeo, this.gateMat, MAX_GATES);
    this.gateMesh.count = 0;
    this.gateMesh.frustumCulled = false;
    this.root.add(this.gateMesh);

    // 8. Mission Enemies
    this.enemyGeo = new THREE.IcosahedronGeometry(1.1, 0);
    this.enemyMat = new THREE.MeshLambertMaterial({
      color: '#e62249',
      emissive: new THREE.Color('#660018'),
      emissiveIntensity: 0.6,
    });
    this.enemyMesh = new THREE.InstancedMesh(this.enemyGeo, this.enemyMat, MAX_ENEMIES);
    this.enemyMesh.count = 0;
    this.enemyMesh.frustumCulled = false;
    this.root.add(this.enemyMesh);

    // 9. Battle Relic Pickup
    this.relicGeo = new THREE.OctahedronGeometry(1.05, 0);
    this.relicMat = new THREE.MeshBasicMaterial({ color: '#ffe442' });
    this.relicMesh = new THREE.Mesh(this.relicGeo, this.relicMat);
    this.relicMesh.visible = false;
    this.root.add(this.relicMesh);

    // 10. Boss Entity Visual
    this.bossCoreGeo = new THREE.IcosahedronGeometry(3.2, 1);
    this.bossCoreMat = new THREE.MeshLambertMaterial({
      color: '#ff2b55',
      emissive: new THREE.Color('#99002e'),
      emissiveIntensity: 0.75,
    });
    this.bossRingGeo = new THREE.TorusGeometry(4.6, 0.42, 8, 24);
    this.bossRingMat = new THREE.MeshBasicMaterial({ color: '#ffd542' });
    this.bossGroup.add(new THREE.Mesh(this.bossCoreGeo, this.bossCoreMat));
    this.bossRingMesh = new THREE.Mesh(this.bossRingGeo, this.bossRingMat);
    this.bossGroup.add(this.bossRingMesh);
    this.bossGroup.visible = false;
    this.root.add(this.bossGroup);

    // 11. 3D Projectiles (Pixel-striped Orbs + Shards)
    const projTexCanvas = document.createElement('canvas');
    projTexCanvas.width = 32;
    projTexCanvas.height = 16;
    const pCtx = projTexCanvas.getContext('2d');
    if (pCtx) {
      pCtx.fillStyle = '#ffffff';
      pCtx.fillRect(0, 0, 32, 16);
      pCtx.fillStyle = '#a4b0b8';
      for (let x = 0; x < 32; x += 4) {
        pCtx.fillRect(x, 0, 2, 16);
      }
      pCtx.fillStyle = '#ffffff';
      pCtx.fillRect(0, 3, 32, 2);
    }
    const projOrbTex = new THREE.CanvasTexture(projTexCanvas);
    projOrbTex.magFilter = THREE.NearestFilter;
    projOrbTex.minFilter = THREE.NearestFilter;
    projOrbTex.generateMipmaps = false;
    projOrbTex.needsUpdate = true;

    this.projOrbGeo = new THREE.SphereGeometry(0.58, 10, 8);
    this.projOrbMat = new THREE.MeshLambertMaterial({ color: '#ffffff', map: projOrbTex });
    this.projOrbMesh = new THREE.InstancedMesh(this.projOrbGeo, this.projOrbMat, MAX_PROJECTILES);
    this.projOrbMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.projOrbMesh.count = 0;
    this.projOrbMesh.frustumCulled = false;
    this.root.add(this.projOrbMesh);

    this.projShardGeo = new THREE.ConeGeometry(0.55, 1.75, 5);
    this.projShardMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    this.projShardMesh = new THREE.InstancedMesh(this.projShardGeo, this.projShardMat, MAX_PROJECTILES);
    this.projShardMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.projShardMesh.count = 0;
    this.projShardMesh.frustumCulled = false;
    this.root.add(this.projShardMesh);

    // Pre-initialize instanceColor buffers once so WebGL never recompiles shaders mid-race
    const white = new THREE.Color(1, 1, 1);
    this.particleMesh.setColorAt(0, white);
    this.shockwaveMesh.setColorAt(0, white);
    this.gateMesh.setColorAt(0, white);
    this.projOrbMesh.setColorAt(0, white);
    this.projShardMesh.setColorAt(0, white);
  }

  private rand(): number {
    let x = this.rng | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rng = x;
    return ((x >>> 0) % 10000) / 10000;
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxAge: number,
    size: number,
    r: number,
    g: number,
    b: number,
    gravity = -9.5,
    stretch = 1
  ): void {
    const p = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
    p.active = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.age = 0;
    p.maxAge = maxAge;
    p.size = size;
    p.stretch = stretch;
    p.gravity = gravity;
    p.r = r;
    p.g = g;
    p.b = b;
  }

  private spawnShockwave(
    x: number,
    y: number,
    z: number,
    maxRadius: number,
    r: number,
    g: number,
    b: number,
    maxAge = 0.42
  ): void {
    const sw = this.shockwaves[this.shockwaveCursor];
    this.shockwaveCursor = (this.shockwaveCursor + 1) % MAX_SHOCKWAVES;
    sw.active = true;
    sw.x = x;
    sw.y = y;
    sw.z = z;
    sw.age = 0;
    sw.maxAge = maxAge;
    sw.maxRadius = maxRadius;
    sw.r = r;
    sw.g = g;
    sw.b = b;
  }

  reset(): void {
    for (let i = 0; i < MAX_PARTICLES; i++) this.particles[i].active = false;
    for (let i = 0; i < MAX_SHOCKWAVES; i++) this.shockwaves[i].active = false;
    this.particleMesh.count = 0;
    this.shockwaveMesh.count = 0;
    this.lastProcessedTick = -1;
  }

  update(state: SimState, dt: number, interpAlpha: number, timeSec: number): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const alpha = Math.max(0, Math.min(1, interpAlpha));

    // 1. Emit continuous kart VFX (drift sparks, turbo flames, slipstream windcone!)
    for (let i = 0; i < state.karts.length; i++) {
      const k = state.karts[i];
      if (!k.alive || k.battleEliminated) continue;

      const fwd = forwardFromYaw(k.yaw);
      const right = rightFromYaw(k.yaw);

      // Drift sparks from rear tires
      if (k.driftState !== 'none' && k.grounded && Math.abs(k.forwardSpeed) > 6) {
        let r = 1.0,
          g = 0.96,
          b = 0.55;
        let count = 1;
        let sz = 0.55;
        if (k.driftTier === 1) {
          // Tier 1: vibrant cyan / yellow
          const alt = this.rand() > 0.45;
          r = alt ? 0.08 : 1.0;
          g = alt ? 0.96 : 0.94;
          b = alt ? 1.0 : 0.25;
          count = 2;
          sz = 0.72;
        } else if (k.driftTier === 2) {
          // Tier 2: bright emerald green
          r = 0.22;
          g = 1.0;
          b = 0.34;
          count = 3;
          sz = 0.88;
        } else if (k.driftTier === 3) {
          // Tier 3: blazing fiery orange-red
          const alt = this.rand() > 0.38;
          r = 1.0;
          g = alt ? 0.36 : 0.1;
          b = alt ? 0.04 : 0.22;
          count = 4;
          sz = 1.08;
        }

        for (let s = 0; s < count; s++) {
          const side = s % 2 === 0 ? -0.78 : 0.78;
          const sx = k.x - fwd.x * 0.95 + right.x * side;
          const sy = k.y + 0.18;
          const szPos = k.z - fwd.z * 0.95 + right.z * side;
          const spread = (this.rand() - 0.5) * 4.5;
          this.spawnParticle(
            sx,
            sy,
            szPos,
            -fwd.x * (6 + this.rand() * 5) + right.x * spread,
            2.2 + this.rand() * 3.8,
            -fwd.z * (6 + this.rand() * 5) + right.z * spread,
            0.22 + this.rand() * 0.14,
            sz,
            r,
            g,
            b,
            -11.0
          );
        }
      }

      // Turbo boost & Golden exhaust flames (crisp, sleek dual-pipe pixel flames!)
      if (k.boostTimer > 0 || k.goldenTimer > 0) {
        const isGold = k.goldenTimer > 0;
        const r = isGold ? 1.0 : k.boostTier >= 3 ? 1.0 : k.boostTier === 2 ? 1.0 : 0.15;
        const g = isGold ? 0.86 : k.boostTier >= 3 ? 0.25 : k.boostTier === 2 ? 0.62 : 0.88;
        const b = isGold ? 0.2 : k.boostTier >= 3 ? 0.72 : k.boostTier === 2 ? 0.08 : 1.0;

        for (const pipe of [-0.34, 0.34]) {
          this.spawnParticle(
            k.x - fwd.x * 1.15 + right.x * pipe,
            k.y + 0.44,
            k.z - fwd.z * 1.15 + right.z * pipe,
            -fwd.x * (7 + this.rand() * 4) + (this.rand() - 0.5) * 1.0,
            0.35 + this.rand() * 0.7,
            -fwd.z * (7 + this.rand() * 4) + (this.rand() - 0.5) * 1.0,
            0.12 + this.rand() * 0.06,
            0.62 + this.rand() * 0.22,
            r,
            g,
            b,
            0.6,
            2.2
          );
        }
      }

      // Slipstream windcone streaks
      if (k.slipstreamActive || k.slipstreamTimer >= SLIPSTREAM_CONFIG.windconeVisualSec) {
        const side = (this.rand() - 0.5) * 2.1;
        this.spawnParticle(
          k.x + fwd.x * 1.6 + right.x * side,
          k.y + 0.55 + this.rand() * 0.85,
          k.z + fwd.z * 1.6 + right.z * side,
          -fwd.x * 18,
          0.1,
          -fwd.z * 18,
          0.18,
          0.42,
          0.78,
          0.96,
          1.0,
          0,
          3.4
        );
      }
    }

    // 2. Process deterministic SimEvents ONCE per simulation tick
    if (state.tick !== this.lastProcessedTick) {
      this.lastProcessedTick = state.tick;
      for (let i = 0; i < state.events.length; i++) {
        const ev = state.events[i];
        if (ev.type === 'wallHit' || ev.type === 'kartBump') {
          for (let p = 0; p < 10; p++) {
            const ang = this.rand() * Math.PI * 2;
            const spd = 4 + this.rand() * 7;
            this.spawnParticle(
              ev.x,
              ev.y + 0.55,
              ev.z,
              Math.cos(ang) * spd,
              2.5 + this.rand() * 4.5,
              Math.sin(ang) * spd,
              0.28 + this.rand() * 0.16,
              0.78,
              1.0,
              0.82,
              0.24,
              -14
            );
          }
        } else if (ev.type === 'explosion') {
          this.spawnShockwave(ev.x, ev.y + 0.4, ev.z, Math.max(4.5, ev.radius), 1.0, 0.52, 0.08, 0.45);
          this.spawnShockwave(ev.x, ev.y + 0.55, ev.z, Math.max(3.2, ev.radius * 0.72), 1.0, 0.94, 0.35, 0.32);
          for (let p = 0; p < 24; p++) {
            const ang = this.rand() * Math.PI * 2;
            const spd = 6 + this.rand() * 14;
            this.spawnParticle(
              ev.x,
              ev.y + 0.7,
              ev.z,
              Math.cos(ang) * spd,
              4 + this.rand() * 8,
              Math.sin(ang) * spd,
              0.38 + this.rand() * 0.28,
              1.4,
              1.0,
              p % 2 === 0 ? 0.42 : 0.88,
              0.12,
              -12
            );
          }
        } else if (ev.type === 'shieldBlock') {
          this.spawnShockwave(ev.x, ev.y + 0.8, ev.z, 3.6, 0.25, 0.92, 1.0, 0.3);
        } else if (ev.type === 'itemHit') {
          this.spawnShockwave(ev.x, ev.y + 0.6, ev.z, 3.0, 1.0, 0.28, 0.48, 0.28);
        }
      }
    }

    // 3. Integrate active particles into InstancedMesh
    let activeParticleCount = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.age += safeDt;
      if (p.age >= p.maxAge) {
        p.active = false;
        continue;
      }
      p.vy += p.gravity * safeDt;
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.z += p.vz * safeDt;

      const lifeT = 1.0 - p.age / p.maxAge;
      const sc = p.size * lifeT;
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(p.age * 7, p.age * 11, 0);
      this.dummy.scale.set(sc, sc, sc * p.stretch);
      this.dummy.updateMatrix();
      this.particleMesh.setMatrixAt(activeParticleCount, this.dummy.matrix);
      this.tmpCol.setRGB(p.r, p.g, p.b);
      this.particleMesh.setColorAt(activeParticleCount, this.tmpCol);
      activeParticleCount++;
    }
    this.particleMesh.count = activeParticleCount;
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;

    // 4. Integrate active shockwaves
    let activeShockCount = 0;
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) continue;
      sw.age += safeDt;
      if (sw.age >= sw.maxAge) {
        sw.active = false;
        continue;
      }
      const t = sw.age / sw.maxAge;
      const radius = 0.6 + sw.maxRadius * (1 - (1 - t) * (1 - t));
      const thick = Math.max(0.12, 1.0 - t);
      this.dummy.position.set(sw.x, sw.y, sw.z);
      this.dummy.rotation.set(0, timeSec * 4, 0);
      this.dummy.scale.set(radius, thick, radius);
      this.dummy.updateMatrix();
      this.shockwaveMesh.setMatrixAt(activeShockCount, this.dummy.matrix);
      this.tmpCol.setRGB(sw.r * (1 - t * 0.4), sw.g * (1 - t * 0.4), sw.b * (1 - t * 0.4));
      this.shockwaveMesh.setColorAt(activeShockCount, this.tmpCol);
      activeShockCount++;
    }
    this.shockwaveMesh.count = activeShockCount;
    this.shockwaveMesh.instanceMatrix.needsUpdate = true;
    if (this.shockwaveMesh.instanceColor) this.shockwaveMesh.instanceColor.needsUpdate = true;

    // 5. Sync Pickups (Item Boxes, Rings, Golden Shrooms, Gates, Jewels, Enemies, Relic)
    this.syncPickups(state.pickups, timeSec);

    // 6. Sync Mission Boss
    if (state.missionType === 'bossFight' && state.bossHp > 0) {
      this.bossGroup.visible = true;
      this.bossGroup.position.set(state.bossX, state.bossY + 3.4 + Math.sin(timeSec * 3.2) * 0.55, state.bossZ);
      this.bossGroup.rotation.y = state.bossYaw + timeSec * 0.8;
      this.bossRingMesh.rotation.x = timeSec * 2.2;
      this.bossRingMesh.rotation.y = timeSec * 1.6;
    } else {
      this.bossGroup.visible = false;
    }

    // 7. Sync 3D Projectiles
    this.syncProjectiles(state.projectiles, alpha, timeSec);
  }

  private syncPickups(pickups: readonly PickupEntity[], timeSec: number): void {
    let boxCount = 0;
    let ringCount = 0;
    let shroomCount = 0;
    let jewelCount = 0;
    let gateCount = 0;
    let enemyCount = 0;
    let relicFound = false;

    for (let i = 0; i < pickups.length; i++) {
      const pk = pickups[i];
      if (!pk.active || pk.collected) continue;

      switch (pk.kind) {
        case 'itemBox': {
          if (boxCount >= MAX_ITEM_BOXES) break;
          this.dummy.position.set(pk.x, pk.y + 1.25 + Math.sin(timeSec * 3.4 + pk.id) * 0.22, pk.z);
          this.dummy.rotation.set(timeSec * 1.4 + pk.id, timeSec * 2.1, Math.PI * 0.25);
          this.dummy.scale.setScalar(1.0);
          this.dummy.updateMatrix();
          this.itemBoxMesh.setMatrixAt(boxCount++, this.dummy.matrix);
          break;
        }
        case 'ring': {
          if (ringCount >= MAX_RINGS) break;
          this.dummy.position.set(pk.x, pk.y + 1.2 + Math.sin(timeSec * 4.2 + pk.id) * 0.16, pk.z);
          this.dummy.rotation.set(0, timeSec * 3.6 + pk.id * 0.7, 0);
          this.dummy.scale.setScalar(1.0);
          this.dummy.updateMatrix();
          this.ringMesh.setMatrixAt(ringCount++, this.dummy.matrix);
          break;
        }
        case 'goldenShroom': {
          if (shroomCount >= MAX_SHROOMS) break;
          const bob = Math.sin(timeSec * 4.0 + pk.id) * 0.18;
          this.dummy.position.set(pk.x, pk.y + 0.92 + bob, pk.z);
          this.dummy.rotation.set(0, timeSec * 2.4 + pk.id, 0);
          this.dummy.scale.setScalar(1.0);
          this.dummy.updateMatrix();
          this.shroomCapMesh.setMatrixAt(shroomCount, this.dummy.matrix);

          this.dummy.position.set(pk.x, pk.y + 0.56 + bob, pk.z);
          this.dummy.updateMatrix();
          this.shroomStemMesh.setMatrixAt(shroomCount, this.dummy.matrix);
          shroomCount++;
          break;
        }
        case 'jewel': {
          if (jewelCount >= MAX_JEWELS) break;
          this.dummy.position.set(pk.x, pk.y + 1.35 + Math.sin(timeSec * 4.5 + pk.id) * 0.24, pk.z);
          this.dummy.rotation.set(0.3, timeSec * 3.2 + pk.id, 0);
          this.dummy.scale.set(0.9, 1.35, 0.9);
          this.dummy.updateMatrix();
          this.jewelMesh.setMatrixAt(jewelCount++, this.dummy.matrix);
          break;
        }
        case 'gate':
        case 'driftGate': {
          if (gateCount >= MAX_GATES) break;
          this.dummy.position.set(pk.x, pk.y, pk.z);
          this.dummy.rotation.set(0, pk.yaw, 0);
          this.dummy.scale.setScalar(1.0);
          this.dummy.updateMatrix();
          this.gateMesh.setMatrixAt(gateCount, this.dummy.matrix);
          if (pk.kind === 'driftGate') {
            this.tmpCol.set('#ff3b9a');
          } else {
            this.tmpCol.set('#2bf5ff');
          }
          this.gateMesh.setColorAt(gateCount, this.tmpCol);
          gateCount++;
          break;
        }
        case 'enemy': {
          if (enemyCount >= MAX_ENEMIES) break;
          this.dummy.position.set(pk.x, pk.y + 1.15 + Math.abs(Math.sin(timeSec * 5 + pk.id)) * 0.4, pk.z);
          this.dummy.rotation.set(timeSec * 2.5, timeSec * 3.0 + pk.id, 0);
          this.dummy.scale.setScalar(1.0);
          this.dummy.updateMatrix();
          this.enemyMesh.setMatrixAt(enemyCount++, this.dummy.matrix);
          break;
        }
        case 'relic': {
          relicFound = true;
          this.relicMesh.visible = true;
          this.relicMesh.position.set(pk.x, pk.y + 1.45 + Math.sin(timeSec * 5.0) * 0.25, pk.z);
          this.relicMesh.rotation.set(0.25, timeSec * 3.5, 0);
          break;
        }
      }
    }

    this.itemBoxMesh.count = boxCount;
    this.itemBoxMesh.instanceMatrix.needsUpdate = true;

    this.ringMesh.count = ringCount;
    this.ringMesh.instanceMatrix.needsUpdate = true;

    this.shroomCapMesh.count = shroomCount;
    this.shroomCapMesh.instanceMatrix.needsUpdate = true;
    this.shroomStemMesh.count = shroomCount;
    this.shroomStemMesh.instanceMatrix.needsUpdate = true;

    this.jewelMesh.count = jewelCount;
    this.jewelMesh.instanceMatrix.needsUpdate = true;

    this.gateMesh.count = gateCount;
    this.gateMesh.instanceMatrix.needsUpdate = true;
    if (this.gateMesh.instanceColor) this.gateMesh.instanceColor.needsUpdate = true;

    this.enemyMesh.count = enemyCount;
    this.enemyMesh.instanceMatrix.needsUpdate = true;

    if (!relicFound) {
      this.relicMesh.visible = false;
    }
  }

  private syncProjectiles(
    projectiles: readonly PowerupEntity[],
    alpha: number,
    timeSec: number
  ): void {
    let orbCount = 0;
    let shardCount = 0;

    for (let i = 0; i < projectiles.length; i++) {
      const pr = projectiles[i];
      if (!pr.active) continue;

      const x = pr.prevX + (pr.x - pr.prevX) * alpha;
      const y = pr.prevY + (pr.y - pr.prevY) * alpha;
      const z = pr.prevZ + (pr.z - pr.prevZ) * alpha;
      const sc = Math.max(0.55, pr.radius * 1.05);

      if (pr.kind === 'shard' || pr.kind === 'bossHazard' || pr.kind === 'gelato') {
        if (shardCount >= MAX_PROJECTILES) continue;
        this.dummy.position.set(x, y + 0.65, z);
        this.dummy.rotation.set(pr.kind === 'gelato' ? 0 : timeSec * 4, pr.yaw + timeSec * 3, 0);
        this.dummy.scale.setScalar(sc);
        this.dummy.updateMatrix();
        this.projShardMesh.setMatrixAt(shardCount, this.dummy.matrix);
        if (pr.kind === 'gelato') this.tmpCol.set('#ff80c4');
        else if (pr.kind === 'bossHazard') this.tmpCol.set('#ff1c4a');
        else this.tmpCol.set('#c44bff');
        this.projShardMesh.setColorAt(shardCount, this.tmpCol);
        shardCount++;
      } else {
        if (orbCount >= MAX_PROJECTILES) continue;
        this.dummy.position.set(x, y + 0.65, z);
        this.dummy.rotation.set(timeSec * 6, pr.yaw + timeSec * 4, 0);
        this.dummy.scale.set(
          sc,
          pr.kind === 'shockwave' ? 0.25 : sc,
          sc
        );
        this.dummy.updateMatrix();
        this.projOrbMesh.setMatrixAt(orbCount, this.dummy.matrix);

        switch (pr.kind) {
          case 'greenMelon':
            this.tmpCol.set('#28cf52');
            break;
          case 'pineapple':
            this.tmpCol.set('#ffc119');
            break;
          case 'loconut':
            this.tmpCol.set('#8f4c22');
            break;
          case 'pumpking':
            this.tmpCol.set('#ff6f0f');
            break;
          case 'tomato':
            this.tmpCol.set('#f21b2e');
            break;
          case 'shockwave':
            this.tmpCol.set('#40f0ff');
            break;
          default:
            this.tmpCol.set('#ffffff');
            break;
        }
        this.projOrbMesh.setColorAt(orbCount, this.tmpCol);
        orbCount++;
      }
    }

    this.projOrbMesh.count = orbCount;
    this.projOrbMesh.instanceMatrix.needsUpdate = true;
    if (this.projOrbMesh.instanceColor) this.projOrbMesh.instanceColor.needsUpdate = true;

    this.projShardMesh.count = shardCount;
    this.projShardMesh.instanceMatrix.needsUpdate = true;
    if (this.projShardMesh.instanceColor) this.projShardMesh.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.particleGeo.dispose();
    this.particleMat.dispose();
    this.shockwaveGeo.dispose();
    this.shockwaveMat.dispose();
    this.itemBoxTex.dispose();
    this.itemBoxGeo.dispose();
    this.itemBoxMat.dispose();
    this.ringGeo.dispose();
    this.ringMat.dispose();
    this.shroomCapGeo.dispose();
    this.shroomCapMat.dispose();
    this.shroomStemGeo.dispose();
    this.shroomStemMat.dispose();
    this.jewelGeo.dispose();
    this.jewelMat.dispose();
    this.gateGeo.dispose();
    this.gateMat.dispose();
    this.enemyGeo.dispose();
    this.enemyMat.dispose();
    this.relicGeo.dispose();
    this.relicMat.dispose();
    this.bossCoreGeo.dispose();
    this.bossCoreMat.dispose();
    this.bossRingGeo.dispose();
    this.bossRingMat.dispose();
    this.projOrbGeo.dispose();
    this.projOrbMat.dispose();
    this.projShardGeo.dispose();
    this.projShardMat.dispose();
  }
}
