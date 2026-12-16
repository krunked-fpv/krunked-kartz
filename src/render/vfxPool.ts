// ============================================================================
// KRUNKED KARTZ — ZERO-ALLOCATION POOLED 3D VFX, SKIDMARKS, PICKUPS & PROJECTILES
// Uses pre-allocated THREE.InstancedMesh pools for:
//  - 768 dynamic particles (drift sparks, afterburner ember ribbons, terrain dust/
//    sand/snow puffs, water splash droplets, rainbow item-box shards, golden stars,
//    projectile trails, neon mission & victory confetti fountains!)
//  - 32 multi-mode shockwaves (ground blasts, tilted forward-facing sonic boom
//    rings on boosts/drift-releases/slipstreams/cannons, rising celebratory halos)
//  - 512 road-hugging 3D skidmarks & glowing boost plasma ribbons (SkidMarkPool)
//  - Animated rainbow '?' Item Boxes, glinting Rings, Golden Shrooms, Mission
//    gates/jewels/enemies, Battle Relic, reactive Boss entity & 3D projectiles!
// ============================================================================

import * as THREE from 'three';
import {
  GroundType,
  SLIPSTREAM_CONFIG,
  type KartState,
  type PickupEntity,
  type PowerupEntity,
  type SimState,
} from '../contracts/index.js';
import { createItemBoxTexture } from '../assets/proceduralArt.js';
import { SkidMarkPool } from './skidMarks.js';

const MAX_PARTICLES = 768;
const MAX_SHOCKWAVES = 32;
const MAX_ITEM_BOXES = 64;
const MAX_RINGS = 128;
const MAX_SHROOMS = 48;
const MAX_JEWELS = 64;
const MAX_GATES = 48;
const MAX_ENEMIES = 48;
const MAX_PROJECTILES = 96;
const MAX_PICKUP_TRACK = 512;

// Vivid rainbow palette for Item Box shatters, ring chain starbursts & victory confetti
const RAINBOW_RGB: readonly (readonly [number, number, number])[] = [
  [1.0, 0.22, 0.56], // hot magenta
  [0.12, 0.95, 1.0], // electric cyan
  [1.0, 0.88, 0.16], // sunlit gold
  [0.24, 1.0, 0.44], // neon emerald
  [1.0, 0.46, 0.12], // blazing orange
  [0.68, 0.34, 1.0], // arcade violet
];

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
  flatY: number;
  gravity: number;
  drag: number;
  isPuff: boolean;
  spinSeed: number;
  r: number;
  g: number;
  b: number;
}

// mode: 0 = flat ground shockwave, 1 = vertical/tilted forward sonic boom ring, 2 = rising halo
interface ShockwaveSlot {
  active: boolean;
  mode: 0 | 1 | 2;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  tilt: number;
  age: number;
  maxAge: number;
  startRadius: number;
  maxRadius: number;
  r: number;
  g: number;
  b: number;
}

export class VfxAndEntityPool {
  readonly root = new THREE.Group();

  // Road-hugging pooled 3D skidmarks & boost plasma ribbons
  private readonly skidMarks = new SkidMarkPool();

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
  private prevBossHp = -1;
  private bossFlashTimer = 0;

  // Projectiles (colored InstancedMesh spheres + shard cones)
  private readonly projOrbGeo: THREE.SphereGeometry;
  private readonly projOrbMat: THREE.MeshLambertMaterial;
  private readonly projOrbMesh: THREE.InstancedMesh;

  private readonly projShardGeo: THREE.ConeGeometry;
  private readonly projShardMat: THREE.MeshBasicMaterial;
  private readonly projShardMesh: THREE.InstancedMesh;

  // Zero-allocation pickup state tracker (detects itemBox breaks, gate passes, jewels, enemies)
  private readonly prevPickupIds = new Int32Array(MAX_PICKUP_TRACK);
  private readonly prevPickupLive = new Uint8Array(MAX_PICKUP_TRACK);
  private pickupsSeeded = false;

  // Zero-allocation scratch helpers & frame-rate independent continuous emitter clock
  private readonly dummy = new THREE.Object3D();
  private readonly tmpCol = new THREE.Color();
  private lastProcessedTick = -1;
  private emitAccum = 0;
  private rng = 0x9e3779b9;

  constructor() {
    // 0. Pooled 3D Skidmarks & Boost Plasma Ribbons
    this.root.add(this.skidMarks.mesh);

    // 1. Particle pool (768 dynamic slots)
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
        flatY: 1,
        gravity: 0,
        drag: 0,
        isPuff: false,
        spinSeed: 0,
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

    // 2. Multi-mode shockwave pool (32 slots)
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      this.shockwaves.push({
        active: false,
        mode: 0,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: 0,
        tilt: 0,
        age: 0,
        maxAge: 0.45,
        startRadius: 0.6,
        maxRadius: 5,
        r: 1,
        g: 0.65,
        b: 0.1,
      });
    }
    this.shockwaveGeo = new THREE.TorusGeometry(1.0, 0.085, 8, 28);
    this.shockwaveGeo.rotateX(Math.PI / 2);
    this.shockwaveMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.56,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.shockwaveMesh = new THREE.InstancedMesh(
      this.shockwaveGeo,
      this.shockwaveMat,
      MAX_SHOCKWAVES
    );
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
      emissiveIntensity: 0.58,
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
      emissiveIntensity: 0.52,
    });
    this.shroomCapMesh = new THREE.InstancedMesh(
      this.shroomCapGeo,
      this.shroomCapMat,
      MAX_SHROOMS
    );
    this.shroomCapMesh.count = 0;
    this.shroomCapMesh.frustumCulled = false;
    this.root.add(this.shroomCapMesh);

    this.shroomStemGeo = new THREE.CylinderGeometry(0.32, 0.42, 0.72, 8);
    this.shroomStemMat = new THREE.MeshLambertMaterial({ color: '#fff3cc' });
    this.shroomStemMesh = new THREE.InstancedMesh(
      this.shroomStemGeo,
      this.shroomStemMat,
      MAX_SHROOMS
    );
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
    this.projShardMesh = new THREE.InstancedMesh(
      this.projShardGeo,
      this.projShardMat,
      MAX_PROJECTILES
    );
    this.projShardMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.projShardMesh.count = 0;
    this.projShardMesh.frustumCulled = false;
    this.root.add(this.projShardMesh);

    // Pre-initialize instanceColor buffers once so WebGL never recompiles shaders mid-race
    const white = new THREE.Color(1, 1, 1);
    this.particleMesh.setColorAt(0, white);
    this.shockwaveMesh.setColorAt(0, white);
    this.itemBoxMesh.setColorAt(0, white);
    this.ringMesh.setColorAt(0, white);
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

  private findKartById(state: SimState, kartId: number): KartState | null {
    for (let i = 0; i < state.karts.length; i++) {
      if (state.karts[i].id === kartId) return state.karts[i];
    }
    return null;
  }

  private findLeadHumanKart(state: SimState): KartState | null {
    for (let i = 0; i < state.karts.length; i++) {
      const k = state.karts[i];
      if (k.isHuman && k.alive) return k;
    }
    return state.karts[0] ?? null;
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
    stretch = 1,
    flatY = 1,
    drag = 0,
    isPuff = false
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
    p.flatY = flatY;
    p.gravity = gravity;
    p.drag = drag;
    p.isPuff = isPuff;
    p.spinSeed = this.rand() * Math.PI * 2;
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
    maxAge = 0.42,
    mode: 0 | 1 | 2 = 0,
    yaw = 0,
    tilt = 0,
    vx = 0,
    vy = 0,
    vz = 0,
    startRadius = 0.55
  ): void {
    const sw = this.shockwaves[this.shockwaveCursor];
    this.shockwaveCursor = (this.shockwaveCursor + 1) % MAX_SHOCKWAVES;
    sw.active = true;
    sw.mode = mode;
    sw.x = x;
    sw.y = y;
    sw.z = z;
    sw.vx = vx;
    sw.vy = vy;
    sw.vz = vz;
    sw.yaw = yaw;
    sw.tilt = tilt;
    sw.age = 0;
    sw.maxAge = maxAge;
    sw.startRadius = startRadius;
    sw.maxRadius = maxRadius;
    sw.r = r;
    sw.g = g;
    sw.b = b;
  }

  /**
   * Fires dramatic vertical/tilted forward-facing sonic boom ring(s) + twin
   * streaming afterburner ember ribbons from the kart's dual exhaust pipes!
   */
  private emitBoostSonicAndAfterburners(
    k: KartState,
    r: number,
    g: number,
    b: number,
    ringRadius: number,
    doubleRing: boolean,
    emberCount: number
  ): void {
    const fwdX = Math.sin(k.yaw);
    const fwdZ = Math.cos(k.yaw);
    const rightX = -Math.cos(k.yaw);
    const rightZ = Math.sin(k.yaw);

    // Primary forward-facing tilted sonic boom ring (kart blasts right through it!)
    this.spawnShockwave(
      k.x - fwdX * 0.45,
      k.y + 0.95,
      k.z - fwdZ * 0.45,
      ringRadius,
      r,
      g,
      b,
      0.34,
      1,
      k.yaw,
      0.16,
      fwdX * 3.5,
      0.35,
      fwdZ * 3.5,
      0.65
    );

    if (doubleRing) {
      this.spawnShockwave(
        k.x - fwdX * 1.15,
        k.y + 0.9,
        k.z - fwdZ * 1.15,
        ringRadius * 0.72,
        1.0,
        0.96,
        0.82,
        0.26,
        1,
        k.yaw,
        0.12,
        fwdX * 1.5,
        0.2,
        fwdZ * 1.5,
        0.48
      );
    }

    // Twin streaming afterburner ember ribbons from left/right tailpipes
    const halfCount = Math.max(2, Math.floor(emberCount / 2));
    for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
      const pipe = sideIdx === 0 ? -0.38 : 0.38;
      for (let e = 0; e < halfCount; e++) {
        const speed = 10 + this.rand() * 11;
        const spread = (this.rand() - 0.5) * 2.2;
        const bright = this.rand() > 0.65;
        this.spawnParticle(
          k.x - fwdX * (1.1 + e * 0.14) + rightX * pipe,
          k.y + 0.45 + (this.rand() - 0.5) * 0.25,
          k.z - fwdZ * (1.1 + e * 0.14) + rightZ * pipe,
          -fwdX * speed + rightX * spread,
          0.6 + this.rand() * 1.6,
          -fwdZ * speed + rightZ * spread,
          0.22 + this.rand() * 0.16,
          0.78 + this.rand() * 0.35,
          bright ? 1.0 : r,
          bright ? 0.96 : g,
          bright ? 0.85 : b,
          -1.8,
          3.2
        );
      }
    }
  }

  /**
   * Fires a vibrant fluttering neon/rainbow confetti fountain!
   */
  private emitConfettiBurst(
    x: number,
    y: number,
    z: number,
    count: number,
    upSpeedMin: number,
    upSpeedMax: number,
    horizSpeed: number,
    maxAgeBase: number
  ): void {
    for (let i = 0; i < count; i++) {
      const c = RAINBOW_RGB[i % RAINBOW_RGB.length];
      const ang = this.rand() * Math.PI * 2;
      const spd = (0.35 + this.rand() * 0.65) * horizSpeed;
      this.spawnParticle(
        x + (this.rand() - 0.5) * 0.8,
        y + this.rand() * 0.5,
        z + (this.rand() - 0.5) * 0.8,
        Math.cos(ang) * spd,
        upSpeedMin + this.rand() * (upSpeedMax - upSpeedMin),
        Math.sin(ang) * spd,
        maxAgeBase + this.rand() * 0.55,
        0.95 + this.rand() * 0.5,
        c[0],
        c[1],
        c[2],
        -4.2,
        1.15,
        0.24,
        2.1
      );
    }
  }

  /**
   * Rainbow cube-shard shatter when an Item Box breaks (`active true -> false`)!
   */
  private emitItemBoxShatter(x: number, y: number, z: number): void {
    this.spawnShockwave(x, y, z, 2.5, 1.0, 0.92, 0.55, 0.24, 0, 0, 0, 0, 0, 0, 0.45);
    for (let i = 0; i < 22; i++) {
      const c = RAINBOW_RGB[i % RAINBOW_RGB.length];
      const ang = this.rand() * Math.PI * 2;
      const spd = 3.5 + this.rand() * 7.5;
      this.spawnParticle(
        x + (this.rand() - 0.5) * 0.9,
        y + (this.rand() - 0.5) * 0.9,
        z + (this.rand() - 0.5) * 0.9,
        Math.cos(ang) * spd,
        3.2 + this.rand() * 5.8,
        Math.sin(ang) * spd,
        0.38 + this.rand() * 0.26,
        1.05 + this.rand() * 0.45,
        c[0],
        c[1],
        c[2],
        -13.5,
        1.0,
        0.85,
        0.6
      );
    }
  }

  reset(): void {
    for (let i = 0; i < MAX_PARTICLES; i++) this.particles[i].active = false;
    for (let i = 0; i < MAX_SHOCKWAVES; i++) this.shockwaves[i].active = false;
    this.particleMesh.count = 0;
    this.shockwaveMesh.count = 0;
    this.skidMarks.reset();
    this.lastProcessedTick = -1;
    this.emitAccum = 0;
    this.pickupsSeeded = false;
    this.prevPickupIds.fill(-1);
    this.prevPickupLive.fill(0);
    this.prevBossHp = -1;
    this.bossFlashTimer = 0;
    this.bossCoreMat.color.set('#ff2b55');
    this.bossCoreMat.emissive.set('#99002e');
    this.bossCoreMat.emissiveIntensity = 0.75;
    this.bossGroup.scale.setScalar(1);
    this.bossGroup.visible = false;
  }

  update(state: SimState, dt: number, interpAlpha: number, timeSec: number): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const alpha = Math.max(0, Math.min(1, interpAlpha));

    // Update road-hugging skidmarks & boost plasma ribbons
    this.skidMarks.update(state, safeDt, timeSec);

    // Rate-normalize continuous VFX emission to 60Hz so high-refresh monitors stay balanced
    this.emitAccum += safeDt;
    const emitSteps = Math.min(2, Math.floor(this.emitAccum * 60));
    if (emitSteps > 0) {
      this.emitAccum -= emitSteps / 60;
      if (this.emitAccum > 0.05) this.emitAccum = 0;
    }

    // 1. Emit continuous kart VFX (drift sparks, turbo flames, golden sparkles,
    //    slipstream windcones, and terrain-aware dust/sand/snow/water splashes!)
    if (emitSteps > 0) {
      for (let i = 0; i < state.karts.length; i++) {
        const k = state.karts[i];
        if (!k.alive || k.battleEliminated || k.respawnTimer > 0) continue;

        const fwdX = Math.sin(k.yaw);
        const fwdZ = Math.cos(k.yaw);
        const rightX = -Math.cos(k.yaw);
        const rightZ = Math.sin(k.yaw);
        const absSpd = Math.abs(k.forwardSpeed);

        // A) Drift sparks from rear tires (T0 warm, T1 cyan/yellow, T2 emerald, T3 orange-gold-magenta)
        if (k.driftState !== 'none' && k.grounded && absSpd > 6) {
          let r = 1.0;
          let g = 0.96;
          let b = 0.55;
          let count = 1;
          let sz = 0.58;
          if (k.driftTier === 1) {
            const alt = this.rand() > 0.45;
            r = alt ? 0.08 : 1.0;
            g = alt ? 0.96 : 0.94;
            b = alt ? 1.0 : 0.25;
            count = 2;
            sz = 0.78;
          } else if (k.driftTier === 2) {
            const alt = this.rand() > 0.72;
            r = alt ? 0.68 : 0.2;
            g = 1.0;
            b = alt ? 0.58 : 0.36;
            count = 3;
            sz = 0.94;
          } else if (k.driftTier === 3) {
            const roll = this.rand();
            if (roll > 0.68) {
              r = 1.0;
              g = 0.2;
              b = 0.72;
            } else if (roll > 0.34) {
              r = 1.0;
              g = 0.74;
              b = 0.12;
            } else {
              r = 1.0;
              g = 0.34;
              b = 0.06;
            }
            count = 4;
            sz = 1.12;
          }

          for (let s = 0; s < count; s++) {
            const side = s % 2 === 0 ? -0.78 : 0.78;
            const sx = k.x - fwdX * 0.95 + rightX * side;
            const sy = k.y + 0.18;
            const szPos = k.z - fwdZ * 0.95 + rightZ * side;
            const spread = (this.rand() - 0.5) * 5.0;
            this.spawnParticle(
              sx,
              sy,
              szPos,
              -fwdX * (6.5 + this.rand() * 5.5) + rightX * spread,
              2.2 + this.rand() * 4.0,
              -fwdZ * (6.5 + this.rand() * 5.5) + rightZ * spread,
              0.22 + this.rand() * 0.14,
              sz,
              r,
              g,
              b,
              -11.5,
              1.9
            );
          }
        }

        // B) Turbo boost & Golden twin-pipe exhaust flames
        if (k.boostTimer > 0 || k.goldenTimer > 0) {
          const isGold = k.goldenTimer > 0;
          const r = isGold ? 1.0 : k.boostTier >= 3 ? 1.0 : k.boostTier === 2 ? 1.0 : 0.14;
          const g = isGold ? 0.88 : k.boostTier >= 3 ? 0.28 : k.boostTier === 2 ? 0.62 : 0.92;
          const b = isGold ? 0.22 : k.boostTier >= 3 ? 0.74 : k.boostTier === 2 ? 0.08 : 1.0;

          for (let pIdx = 0; pIdx < 2; pIdx++) {
            const pipe = pIdx === 0 ? -0.35 : 0.35;
            this.spawnParticle(
              k.x - fwdX * 1.15 + rightX * pipe,
              k.y + 0.44,
              k.z - fwdZ * 1.15 + rightZ * pipe,
              -fwdX * (8 + this.rand() * 5) + (this.rand() - 0.5) * 1.1,
              0.35 + this.rand() * 0.75,
              -fwdZ * (8 + this.rand() * 5) + (this.rand() - 0.5) * 1.1,
              0.13 + this.rand() * 0.07,
              0.68 + this.rand() * 0.26,
              r,
              g,
              b,
              0.5,
              2.6
            );
          }
        }

        // C) Golden invincibility streaming star sparkles!
        if (k.goldenTimer > 0) {
          for (let gIdx = 0; gIdx < 2; gIdx++) {
            const isWhite = this.rand() > 0.55;
            const side = (this.rand() - 0.5) * 2.0;
            this.spawnParticle(
              k.x - fwdX * (0.2 + this.rand() * 0.9) + rightX * side,
              k.y + 0.45 + this.rand() * 1.35,
              k.z - fwdZ * (0.2 + this.rand() * 0.9) + rightZ * side,
              -fwdX * (2.5 + this.rand() * 3.5) + rightX * (this.rand() - 0.5) * 2.2,
              1.4 + this.rand() * 2.4,
              -fwdZ * (2.5 + this.rand() * 3.5) + rightZ * (this.rand() - 0.5) * 2.2,
              0.32 + this.rand() * 0.22,
              0.72 + this.rand() * 0.35,
              1.0,
              isWhite ? 0.99 : 0.86,
              isWhite ? 0.9 : 0.16,
              -1.6,
              1.0,
              1.0,
              1.2
            );
          }
        }

        // D) Slipstream windcone streaks
        if (k.slipstreamActive || k.slipstreamTimer >= SLIPSTREAM_CONFIG.windconeVisualSec) {
          const side = (this.rand() - 0.5) * 2.1;
          this.spawnParticle(
            k.x + fwdX * 1.6 + rightX * side,
            k.y + 0.55 + this.rand() * 0.85,
            k.z + fwdZ * 1.6 + rightZ * side,
            -fwdX * 19,
            0.1,
            -fwdZ * 19,
            0.18,
            0.46,
            0.78,
            0.96,
            1.0,
            0,
            3.6
          );
        }

        // E) Surface-aware terrain kick-up (Grass/Sand/Snow dust clouds, Water splashes, Ice shavings, Lava embers!)
        if (k.grounded && absSpd > 5.5) {
          const gt = k.groundType;
          const isDrifting = k.driftState !== 'none';
          if (gt === GroundType.Water || gt === GroundType.ShallowWater) {
            const dropCount = isDrifting ? 3 : 2;
            for (let w = 0; w < dropCount; w++) {
              const side = w % 2 === 0 ? -0.76 : 0.76;
              const isFoam = this.rand() > 0.5;
              this.spawnParticle(
                k.x - fwdX * 0.88 + rightX * side,
                k.y + 0.18,
                k.z - fwdZ * 0.88 + rightZ * side,
                -fwdX * (3.2 + this.rand() * 3.5) + rightX * (side * (2.2 + this.rand() * 2.4)),
                3.4 + this.rand() * 3.8,
                -fwdZ * (3.2 + this.rand() * 3.5) + rightZ * (side * (2.2 + this.rand() * 2.4)),
                0.28 + this.rand() * 0.18,
                0.56 + this.rand() * 0.28,
                isFoam ? 0.88 : 0.24,
                isFoam ? 0.98 : 0.8,
                1.0,
                -16.5,
                1.45
              );
            }
          } else if (
            gt === GroundType.Grass ||
            gt === GroundType.Sand ||
            gt === GroundType.Snow
          ) {
            if (isDrifting || this.rand() < 0.65) {
              const side = this.rand() > 0.5 ? -0.76 : 0.76;
              let pr = 0.88;
              let pg = 0.78;
              let pb = 0.52;
              if (gt === GroundType.Grass) {
                const leaf = this.rand() > 0.45;
                pr = leaf ? 0.36 : 0.62;
                pg = leaf ? 0.78 : 0.55;
                pb = leaf ? 0.28 : 0.32;
              } else if (gt === GroundType.Sand) {
                const warm = this.rand() > 0.5;
                pr = warm ? 0.96 : 0.86;
                pg = warm ? 0.8 : 0.66;
                pb = warm ? 0.46 : 0.34;
              } else {
                const crisp = this.rand() > 0.45;
                pr = crisp ? 0.95 : 0.78;
                pg = crisp ? 0.98 : 0.91;
                pb = 1.0;
              }
              this.spawnParticle(
                k.x - fwdX * 0.95 + rightX * side,
                k.y + 0.22,
                k.z - fwdZ * 0.95 + rightZ * side,
                -fwdX * (2.2 + this.rand() * 2.8) + rightX * (side * (1.2 + this.rand() * 1.8)),
                1.6 + this.rand() * 2.1,
                -fwdZ * (2.2 + this.rand() * 2.8) + rightZ * (side * (1.2 + this.rand() * 1.8)),
                0.38 + this.rand() * 0.24,
                1.25 + this.rand() * 0.65,
                pr,
                pg,
                pb,
                -2.6,
                1.0,
                0.85,
                2.8,
                true
              );
            }
          } else if (gt === GroundType.Ice && (isDrifting || Math.abs(k.visualSteer) > 0.4)) {
            if (this.rand() < 0.7) {
              const side = this.rand() > 0.5 ? -0.76 : 0.76;
              this.spawnParticle(
                k.x - fwdX * 0.9 + rightX * side,
                k.y + 0.2,
                k.z - fwdZ * 0.9 + rightZ * side,
                -fwdX * (4 + this.rand() * 4) + rightX * (this.rand() - 0.5) * 3.5,
                1.8 + this.rand() * 2.4,
                -fwdZ * (4 + this.rand() * 4) + rightZ * (this.rand() - 0.5) * 3.5,
                0.24 + this.rand() * 0.14,
                0.55 + this.rand() * 0.25,
                0.76,
                0.96,
                1.0,
                -10.0,
                1.5
              );
            }
          } else if (gt === GroundType.Lava && this.rand() < 0.75) {
            const side = this.rand() > 0.5 ? -0.74 : 0.74;
            this.spawnParticle(
              k.x - fwdX * 0.9 + rightX * side,
              k.y + 0.22,
              k.z - fwdZ * 0.9 + rightZ * side,
              -fwdX * 3 + (this.rand() - 0.5) * 2.5,
              3.0 + this.rand() * 3.4,
              -fwdZ * 3 + (this.rand() - 0.5) * 2.5,
              0.3 + this.rand() * 0.18,
              0.68,
              1.0,
              0.42 + this.rand() * 0.35,
              0.08,
              -7.5,
              1.6
            );
          }
        }
      }
    }

    // 2. Process deterministic SimEvents ONCE per simulation tick
    if (state.tick !== this.lastProcessedTick) {
      this.lastProcessedTick = state.tick;
      for (let i = 0; i < state.events.length; i++) {
        const ev = state.events[i];
        switch (ev.type) {
          case 'driftTierUp': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            const fwdX = Math.sin(k.yaw);
            const fwdZ = Math.cos(k.yaw);
            const rearX = k.x - fwdX * 0.92;
            const rearY = k.y + 0.34;
            const rearZ = k.z - fwdZ * 0.92;

            let r = 0.08;
            let g = 0.96;
            let b = 1.0;
            let sparkCount = 16;
            if (ev.tier === 2) {
              r = 0.18;
              g = 1.0;
              b = 0.42;
              sparkCount = 20;
            } else if (ev.tier === 3) {
              r = 1.0;
              g = 0.52;
              b = 0.12;
              sparkCount = 26;
            }

            // Compact shockwave ring around rear tires so each tier pops!
            this.spawnShockwave(
              rearX,
              k.y + 0.22,
              rearZ,
              1.85 + ev.tier * 0.52,
              r,
              g,
              b,
              0.26,
              0,
              0,
              0,
              0,
              0,
              0,
              0.4
            );

            for (let s = 0; s < sparkCount; s++) {
              const ang = (s / sparkCount) * Math.PI * 2 + (this.rand() - 0.5) * 0.35;
              const spd = 4.5 + this.rand() * (4.5 + ev.tier * 1.8);
              let sr = r;
              let sg = g;
              let sb = b;
              if (ev.tier === 1 && s % 3 === 0) {
                sr = 1.0;
                sg = 0.96;
                sb = 0.35;
              } else if (ev.tier === 3 && s % 3 === 0) {
                sr = 1.0;
                sg = 0.2;
                sb = 0.74;
              } else if (ev.tier === 3 && s % 3 === 1) {
                sr = 1.0;
                sg = 0.84;
                sb = 0.16;
              }
              this.spawnParticle(
                rearX,
                rearY,
                rearZ,
                Math.cos(ang) * spd - fwdX * 2.0,
                2.8 + this.rand() * 4.5,
                Math.sin(ang) * spd - fwdZ * 2.0,
                0.26 + this.rand() * 0.18,
                0.85 + ev.tier * 0.14,
                sr,
                sg,
                sb,
                -12.5,
                2.1
              );
            }
            break;
          }

          case 'kart_trick': {
            // Snappy mid-air trick burst: golden-cyan starburst sparkles + rising trick ring!
            this.spawnShockwave(ev.x, ev.y + 0.85, ev.z, 3.6, 1.0, 0.88, 0.22, 0.36, 2);
            for (let p = 0; p < 18; p++) {
              const ang = (p / 18) * Math.PI * 2 + this.rand() * 0.25;
              const spd = 4.5 + this.rand() * 5.8;
              const rgb = RAINBOW_RGB[p % RAINBOW_RGB.length];
              this.spawnParticle(
                ev.x + Math.cos(ang) * 0.4,
                ev.y + 0.95,
                ev.z + Math.sin(ang) * 0.4,
                Math.cos(ang) * spd,
                2.5 + this.rand() * 4.2,
                Math.sin(ang) * spd,
                0.38 + this.rand() * 0.16,
                0.34,
                rgb[0],
                rgb[1],
                rgb[2],
                -7.5,
                1.6,
                1.0,
                1.2,
                false
              );
            }
            break;
          }

          case 'driftRelease': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            if (ev.tier === 1) {
              this.emitBoostSonicAndAfterburners(k, 0.12, 0.95, 1.0, 2.7, false, 12);
            } else if (ev.tier === 2) {
              this.emitBoostSonicAndAfterburners(k, 0.22, 1.0, 0.44, 3.3, true, 16);
            } else {
              this.emitBoostSonicAndAfterburners(k, 1.0, 0.44, 0.12, 4.0, true, 22);
            }
            break;
          }

          case 'boostTrigger': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            if (ev.source === 'ring') {
              // Sleek compact burst so rapid ring chains look super crisp
              this.emitBoostSonicAndAfterburners(k, 1.0, 0.88, 0.26, 2.1, false, 6);
            } else if (ev.source === 'golden') {
              this.emitBoostSonicAndAfterburners(k, 1.0, 0.88, 0.2, 4.3, true, 24);
            } else if (ev.tier >= 3) {
              this.emitBoostSonicAndAfterburners(k, 1.0, 0.34, 0.72, 4.0, true, 20);
            } else if (ev.tier === 2) {
              this.emitBoostSonicAndAfterburners(k, 1.0, 0.62, 0.12, 3.3, true, 16);
            } else {
              this.emitBoostSonicAndAfterburners(
                k,
                0.14,
                0.94,
                1.0,
                2.8,
                ev.source === 'start',
                12
              );
            }
            break;
          }

          case 'slipstreamTrigger': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            this.emitBoostSonicAndAfterburners(k, 0.52, 0.97, 1.0, 3.8, true, 18);
            break;
          }

          case 'cannonLaunch': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            this.emitBoostSonicAndAfterburners(k, 0.22, 0.95, 1.0, 5.0, true, 24);
            this.spawnShockwave(k.x, k.y + 0.5, k.z, 4.8, 1.0, 0.82, 0.2, 0.38);
            break;
          }

          case 'raceGo': {
            // Energetic GO! ignition burst from live karts' tailpipes
            // (Skip duplicate sonic ring for karts that already triggered a 'start' boostTrigger this tick!)
            for (let ki = 0; ki < state.karts.length; ki++) {
              const k = state.karts[ki];
              if (!k.alive) continue;
              if (k.isHuman && k.boostTimer <= 0) {
                this.emitBoostSonicAndAfterburners(k, 1.0, 0.9, 0.3, 3.0, false, 12);
              } else {
                const fwdX = Math.sin(k.yaw);
                const fwdZ = Math.cos(k.yaw);
                for (let e = 0; e < 4; e++) {
                  this.spawnParticle(
                    k.x - fwdX * 1.1,
                    k.y + 0.45,
                    k.z - fwdZ * 1.1,
                    -fwdX * (6 + this.rand() * 5) + (this.rand() - 0.5) * 2.0,
                    0.8 + this.rand() * 1.5,
                    -fwdZ * (6 + this.rand() * 5) + (this.rand() - 0.5) * 2.0,
                    0.22,
                    0.65,
                    1.0,
                    0.84,
                    0.26,
                    -3.0,
                    2.4
                  );
                }
              }
            }
            break;
          }

          case 'ringCollect': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            // Rising golden halo shockwave + sparkling gold star burst
            this.spawnShockwave(
              k.x,
              k.y + 0.35,
              k.z,
              2.2,
              1.0,
              0.88,
              0.2,
              0.34,
              2,
              0,
              0,
              0,
              3.4,
              0,
              0.65
            );
            for (let s = 0; s < 12; s++) {
              const ang = (s / 12) * Math.PI * 2 + this.rand() * 0.3;
              const spd = 2.6 + this.rand() * 3.8;
              const whiteStar = s % 3 === 0;
              this.spawnParticle(
                k.x,
                k.y + 1.0,
                k.z,
                Math.cos(ang) * spd,
                3.0 + this.rand() * 3.2,
                Math.sin(ang) * spd,
                0.34 + this.rand() * 0.2,
                0.82,
                1.0,
                whiteStar ? 0.99 : 0.86,
                whiteStar ? 0.9 : 0.16,
                -5.5,
                1.0
              );
            }
            break;
          }

          case 'ringChainBonus': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            // Grand rainbow-gold starburst + double rising halos!
            this.spawnShockwave(
              k.x,
              k.y + 0.3,
              k.z,
              3.8,
              1.0,
              0.9,
              0.22,
              0.48,
              2,
              0,
              0,
              0,
              4.2,
              0,
              0.8
            );
            this.spawnShockwave(
              k.x,
              k.y + 0.55,
              k.z,
              2.8,
              0.2,
              0.96,
              1.0,
              0.36,
              2,
              0,
              0,
              0,
              5.2,
              0,
              0.6
            );
            for (let s = 0; s < 28; s++) {
              const ang = (s / 28) * Math.PI * 2 + (this.rand() - 0.5) * 0.2;
              const spd = 4.2 + this.rand() * 6.5;
              const isGold = s % 2 === 0;
              const c = RAINBOW_RGB[s % RAINBOW_RGB.length];
              this.spawnParticle(
                k.x,
                k.y + 1.15,
                k.z,
                Math.cos(ang) * spd,
                4.2 + this.rand() * 5.2,
                Math.sin(ang) * spd,
                0.48 + this.rand() * 0.3,
                1.08,
                isGold ? 1.0 : c[0],
                isGold ? 0.9 : c[1],
                isGold ? 0.22 : c[2],
                -5.2,
                1.15,
                0.7,
                1.0
              );
            }
            break;
          }

          case 'goldenShroomCollect': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            // Radiant sunlit fountain burst!
            this.spawnShockwave(
              k.x,
              k.y + 0.35,
              k.z,
              3.5,
              1.0,
              0.86,
              0.2,
              0.44,
              2,
              0,
              0,
              0,
              3.8,
              0,
              0.7
            );
            for (let s = 0; s < 26; s++) {
              const ang = this.rand() * Math.PI * 2;
              const spd = 1.6 + this.rand() * 4.8;
              const bright = s % 3 === 0;
              this.spawnParticle(
                k.x,
                k.y + 0.85,
                k.z,
                Math.cos(ang) * spd,
                6.2 + this.rand() * 6.2,
                Math.sin(ang) * spd,
                0.52 + this.rand() * 0.32,
                1.05,
                1.0,
                bright ? 0.98 : 0.78,
                bright ? 0.86 : 0.12,
                -11.0,
                1.4
              );
            }
            break;
          }

          case 'missionProgress': {
            const k = this.findLeadHumanKart(state);
            if (!k) break;
            this.spawnShockwave(
              k.x,
              k.y + 0.45,
              k.z,
              3.0,
              0.2,
              0.96,
              1.0,
              0.36,
              2,
              0,
              0,
              0,
              3.2,
              0,
              0.65
            );
            this.emitConfettiBurst(k.x, k.y + 1.3, k.z, 18, 4.5, 8.2, 5.8, 0.72);
            break;
          }

          case 'kartFinish': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            const grand = k.isHuman || ev.rank <= 3;
            const confettiCount = grand ? 44 : 20;
            this.emitConfettiBurst(k.x, k.y + 1.5, k.z, confettiCount, 7.2, 12.5, 7.8, 1.05);
            this.spawnShockwave(
              k.x,
              k.y + 0.4,
              k.z,
              grand ? 4.8 : 3.2,
              1.0,
              0.9,
              0.24,
              0.55,
              2,
              0,
              0,
              0,
              4.2,
              0,
              0.8
            );
            if (grand) {
              this.spawnShockwave(
                k.x,
                k.y + 0.7,
                k.z,
                3.6,
                0.2,
                0.96,
                1.0,
                0.44,
                2,
                0,
                0,
                0,
                5.4,
                0,
                0.6
              );
            }
            break;
          }

          case 'missionComplete': {
            const k = this.findLeadHumanKart(state);
            if (!k) break;
            this.emitConfettiBurst(k.x, k.y + 1.6, k.z, 48, 7.5, 13.0, 8.2, 1.15);
            this.spawnShockwave(
              k.x,
              k.y + 0.4,
              k.z,
              5.2,
              1.0,
              0.88,
              0.22,
              0.58,
              2,
              0,
              0,
              0,
              4.5,
              0,
              0.9
            );
            this.spawnShockwave(
              k.x,
              k.y + 0.8,
              k.z,
              4.0,
              1.0,
              0.24,
              0.72,
              0.46,
              2,
              0,
              0,
              0,
              5.6,
              0,
              0.65
            );
            break;
          }

          case 'lapComplete':
          case 'finalLap': {
            const k = this.findKartById(state, ev.kartId);
            if (!k || !k.isHuman) break;
            const isFinal = ev.type === 'finalLap';
            this.spawnShockwave(
              k.x,
              k.y + 0.4,
              k.z,
              isFinal ? 4.2 : 2.8,
              1.0,
              isFinal ? 0.34 : 0.88,
              isFinal ? 0.16 : 0.24,
              0.42,
              2,
              0,
              0,
              0,
              3.6,
              0,
              0.7
            );
            this.emitConfettiBurst(
              k.x,
              k.y + 1.3,
              k.z,
              isFinal ? 22 : 10,
              4.5,
              8.0,
              5.5,
              0.68
            );
            break;
          }

          case 'wallHit':
          case 'kartBump': {
            const sparkCount = ev.type === 'wallHit' ? Math.min(16, 8 + Math.round(ev.intensity * 8)) : 12;
            for (let p = 0; p < sparkCount; p++) {
              const ang = this.rand() * Math.PI * 2;
              const spd = 4 + this.rand() * 7.5;
              this.spawnParticle(
                ev.x,
                ev.y + 0.55,
                ev.z,
                Math.cos(ang) * spd,
                2.5 + this.rand() * 4.8,
                Math.sin(ang) * spd,
                0.28 + this.rand() * 0.16,
                0.82,
                1.0,
                0.84,
                0.24,
                -14.5,
                1.8
              );
            }
            break;
          }

          case 'explosion': {
            const rad = Math.max(4.5, ev.radius);
            this.spawnShockwave(ev.x, ev.y + 0.4, ev.z, rad, 1.0, 0.52, 0.08, 0.46);
            this.spawnShockwave(ev.x, ev.y + 0.55, ev.z, rad * 0.72, 1.0, 0.94, 0.35, 0.34);
            this.spawnShockwave(
              ev.x,
              ev.y + 1.0,
              ev.z,
              rad * 0.8,
              1.0,
              0.3,
              0.12,
              0.36,
              1,
              this.rand() * Math.PI,
              0.55
            );
            for (let p = 0; p < 30; p++) {
              const ang = this.rand() * Math.PI * 2;
              const spd = 6 + this.rand() * 14.5;
              this.spawnParticle(
                ev.x,
                ev.y + 0.7,
                ev.z,
                Math.cos(ang) * spd,
                4.2 + this.rand() * 8.5,
                Math.sin(ang) * spd,
                0.38 + this.rand() * 0.3,
                1.45,
                1.0,
                p % 2 === 0 ? 0.42 : 0.9,
                0.12,
                -12.5,
                1.6
              );
            }
            break;
          }

          case 'shieldBlock': {
            this.spawnShockwave(ev.x, ev.y + 0.8, ev.z, 3.8, 0.25, 0.94, 1.0, 0.32);
            for (let s = 0; s < 14; s++) {
              const ang = (s / 14) * Math.PI * 2;
              const spd = 4.5 + this.rand() * 5.0;
              this.spawnParticle(
                ev.x,
                ev.y + 0.95,
                ev.z,
                Math.cos(ang) * spd,
                2.0 + this.rand() * 3.5,
                Math.sin(ang) * spd,
                0.28 + this.rand() * 0.16,
                0.78,
                0.45,
                0.96,
                1.0,
                -8.0,
                1.8
              );
            }
            break;
          }

          case 'itemHit': {
            this.spawnShockwave(ev.x, ev.y + 0.6, ev.z, 3.2, 1.0, 0.28, 0.48, 0.3);
            for (let s = 0; s < 14; s++) {
              const ang = this.rand() * Math.PI * 2;
              const spd = 4.5 + this.rand() * 7.5;
              this.spawnParticle(
                ev.x,
                ev.y + 0.8,
                ev.z,
                Math.cos(ang) * spd,
                3.2 + this.rand() * 4.5,
                Math.sin(ang) * spd,
                0.3 + this.rand() * 0.2,
                0.92,
                1.0,
                s % 2 === 0 ? 0.28 : 0.85,
                s % 2 === 0 ? 0.52 : 0.25,
                -13.0,
                1.6
              );
            }
            break;
          }

          case 'battleKO': {
            const k = this.findKartById(state, ev.victimId);
            if (!k) break;
            this.spawnShockwave(k.x, k.y + 0.7, k.z, 4.6, 1.0, 0.22, 0.45, 0.45);
            this.emitConfettiBurst(k.x, k.y + 1.5, k.z, 28, 5.5, 10.0, 7.5, 0.8);
            break;
          }

          case 'relicSteal': {
            const k = this.findKartById(state, ev.thiefId);
            if (!k) break;
            this.spawnShockwave(
              k.x,
              k.y + 0.5,
              k.z,
              3.4,
              1.0,
              0.9,
              0.24,
              0.42,
              2,
              0,
              0,
              0,
              3.8,
              0,
              0.7
            );
            for (let s = 0; s < 16; s++) {
              const ang = (s / 16) * Math.PI * 2;
              const spd = 3.5 + this.rand() * 4.5;
              this.spawnParticle(
                k.x,
                k.y + 1.4,
                k.z,
                Math.cos(ang) * spd,
                3.5 + this.rand() * 4.0,
                Math.sin(ang) * spd,
                0.42,
                0.9,
                1.0,
                0.92,
                0.24,
                -7.0,
                1.2
              );
            }
            break;
          }

          case 'glovePunch': {
            if (!ev.hit) break;
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            const fwdX = Math.sin(k.yaw);
            const fwdZ = Math.cos(k.yaw);
            this.spawnShockwave(
              k.x + fwdX * 1.4,
              k.y + 0.9,
              k.z + fwdZ * 1.4,
              3.4,
              1.0,
              0.38,
              0.16,
              0.28,
              1,
              k.yaw,
              0.08,
              fwdX * 5.0,
              0,
              fwdZ * 5.0,
              0.6
            );
            for (let s = 0; s < 14; s++) {
              const ang = this.rand() * Math.PI * 2;
              const spd = 4 + this.rand() * 8;
              this.spawnParticle(
                k.x + fwdX * 1.4,
                k.y + 0.9,
                k.z + fwdZ * 1.4,
                Math.cos(ang) * spd + fwdX * 4,
                2.5 + this.rand() * 4.0,
                Math.sin(ang) * spd + fwdZ * 4,
                0.28,
                0.95,
                1.0,
                s % 2 === 0 ? 0.82 : 0.25,
                0.15,
                -11.0,
                1.9
              );
            }
            break;
          }

          case 'pitfallRespawn': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            this.spawnShockwave(
              k.x,
              k.y + 0.2,
              k.z,
              2.8,
              0.24,
              0.94,
              1.0,
              0.38,
              2,
              0,
              0,
              0,
              3.5,
              0,
              0.6
            );
            break;
          }
        }
      }
    }

    // 3. Sync Pickups (detect Item Box shatter + gate/jewel/enemy bursts & animate!)
    this.syncPickups(state.pickups, timeSec);

    // 4. Sync Mission Boss (angry breathing pulse + white/crimson damage flash!)
    this.syncBoss(state, safeDt, timeSec);

    // 5. Sync 3D Projectiles + emit distinct continuous projectile trails!
    this.syncProjectiles(state.projectiles, alpha, timeSec, emitSteps > 0);

    // 6. Integrate active particles into InstancedMesh (after all spawns so instant-frame bursts show!)
    let activeParticleCount = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.age += safeDt;
      if (p.age >= p.maxAge) {
        p.active = false;
        continue;
      }

      if (p.drag > 0) {
        const damp = Math.max(0, 1.0 - p.drag * safeDt);
        p.vx *= damp;
        p.vy *= damp;
        p.vz *= damp;
      }
      p.vy += p.gravity * safeDt;
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.z += p.vz * safeDt;

      // Subtle fluttering drift on confetti pieces
      if (p.flatY < 0.5) {
        p.x += Math.sin(timeSec * 11.0 + p.spinSeed) * 1.45 * safeDt;
        p.z += Math.cos(timeSec * 9.5 + p.spinSeed) * 1.45 * safeDt;
      }

      const t = p.age / p.maxAge;
      const lifeT = 1.0 - t;
      const sc = p.isPuff ? p.size * (0.55 + 0.85 * t) * lifeT : p.size * lifeT;

      this.dummy.position.set(p.x, p.y, p.z);
      if (p.stretch > 1.35) {
        const spdSq = p.vx * p.vx + p.vy * p.vy + p.vz * p.vz;
        if (spdSq > 0.01) {
          const horiz = Math.hypot(p.vx, p.vz);
          this.dummy.rotation.order = 'YXZ';
          this.dummy.rotation.set(-Math.atan2(p.vy, horiz), Math.atan2(p.vx, p.vz), 0);
        } else {
          this.dummy.rotation.order = 'XYZ';
          this.dummy.rotation.set(p.age * 7 + p.spinSeed, p.age * 11, 0);
        }
      } else {
        this.dummy.rotation.order = 'XYZ';
        this.dummy.rotation.set(
          p.age * 7.5 + p.spinSeed,
          p.age * 11.5 + p.spinSeed * 1.3,
          p.age * 5.2
        );
      }
      this.dummy.scale.set(sc, sc * p.flatY, sc * p.stretch);
      this.dummy.updateMatrix();
      this.particleMesh.setMatrixAt(activeParticleCount, this.dummy.matrix);
      this.tmpCol.setRGB(p.r, p.g, p.b);
      this.particleMesh.setColorAt(activeParticleCount, this.tmpCol);
      activeParticleCount++;
    }
    this.dummy.rotation.order = 'XYZ';
    this.particleMesh.count = activeParticleCount;
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;

    // 7. Integrate active shockwaves (ground, forward sonic boom & rising halo)
    let activeShockCount = 0;
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) continue;
      sw.age += safeDt;
      if (sw.age >= sw.maxAge) {
        sw.active = false;
        continue;
      }

      sw.x += sw.vx * safeDt;
      sw.y += sw.vy * safeDt;
      sw.z += sw.vz * safeDt;

      const t = sw.age / sw.maxAge;
      const easeOut = 1.0 - (1.0 - t) * (1.0 - t);
      const radius = sw.startRadius + (sw.maxRadius - sw.startRadius) * easeOut;
      const thick = Math.max(0.08, (1.0 - t) * (sw.mode === 1 ? 1.15 : 1.0));

      this.dummy.position.set(sw.x, sw.y, sw.z);
      if (sw.mode === 1) {
        // Forward-facing tilted vertical sonic boom ring aligned cleanly to kart yaw!
        this.dummy.rotation.order = 'YXZ';
        this.dummy.rotation.set(Math.PI * 0.5 - sw.tilt, sw.yaw, sw.age * 4.5);
      } else {
        this.dummy.rotation.order = 'XYZ';
        this.dummy.rotation.set(0, timeSec * (sw.mode === 2 ? 5.2 : 4.0), 0);
      }
      this.dummy.scale.set(radius, thick, radius);
      this.dummy.updateMatrix();
      this.shockwaveMesh.setMatrixAt(activeShockCount, this.dummy.matrix);
      const fade = 1.0 - t * 0.55;
      this.tmpCol.setRGB(sw.r * fade, sw.g * fade, sw.b * fade);
      this.shockwaveMesh.setColorAt(activeShockCount, this.tmpCol);
      activeShockCount++;
    }
    this.dummy.rotation.order = 'XYZ';
    this.shockwaveMesh.count = activeShockCount;
    this.shockwaveMesh.instanceMatrix.needsUpdate = true;
    if (this.shockwaveMesh.instanceColor) this.shockwaveMesh.instanceColor.needsUpdate = true;
  }

  private syncBoss(state: SimState, safeDt: number, timeSec: number): void {
    if (state.missionType === 'bossFight' && state.bossHp > 0) {
      if (this.prevBossHp > 0 && state.bossHp < this.prevBossHp) {
        this.bossFlashTimer = 0.44;
        this.spawnShockwave(state.bossX, state.bossY + 3.2, state.bossZ, 8.5, 1.0, 0.92, 0.85, 0.36);
        this.spawnShockwave(state.bossX, state.bossY + 3.2, state.bossZ, 6.2, 1.0, 0.16, 0.28, 0.45);
        for (let s = 0; s < 24; s++) {
          const ang = this.rand() * Math.PI * 2;
          const spd = 6 + this.rand() * 12;
          const whiteHit = s % 2 === 0;
          this.spawnParticle(
            state.bossX,
            state.bossY + 3.4,
            state.bossZ,
            Math.cos(ang) * spd,
            3 + this.rand() * 7,
            Math.sin(ang) * spd,
            0.38 + this.rand() * 0.24,
            1.35,
            1.0,
            whiteHit ? 0.96 : 0.16,
            whiteHit ? 0.92 : 0.28,
            -11.0,
            1.6
          );
        }
      }
      this.prevBossHp = state.bossHp;
      this.bossFlashTimer = Math.max(0, this.bossFlashTimer - safeDt);

      const hpRatio = state.bossMaxHp > 0 ? state.bossHp / state.bossMaxHp : 1;
      const anger = Math.max(0, Math.min(1, 1 - hpRatio));
      const pulseFreq = 5.2 + anger * 8.5;
      const pulseAmp = 0.055 + anger * 0.085;
      const angryScale = 1.0 + Math.sin(timeSec * pulseFreq) * pulseAmp;

      let jitterX = 0;
      let jitterZ = 0;
      if (this.bossFlashTimer > 0) {
        const jAmp = this.bossFlashTimer * 1.25;
        jitterX = Math.sin(timeSec * 82) * jAmp;
        jitterZ = Math.cos(timeSec * 74) * jAmp;
        const flashWhite = Math.floor(timeSec * 28) % 2 === 0;
        if (flashWhite) {
          this.bossCoreMat.color.set('#ffffff');
          this.bossCoreMat.emissive.set('#ffffff');
          this.bossCoreMat.emissiveIntensity = 1.0;
        } else {
          this.bossCoreMat.color.set('#ff1238');
          this.bossCoreMat.emissive.set('#ff0022');
          this.bossCoreMat.emissiveIntensity = 1.0;
        }
      } else {
        this.bossCoreMat.color.set('#ff2b55');
        this.bossCoreMat.emissive.set('#99002e');
        this.bossCoreMat.emissiveIntensity = 0.72 + anger * 0.45 + Math.sin(timeSec * pulseFreq) * 0.18;
      }

      this.bossGroup.visible = true;
      this.bossGroup.position.set(
        state.bossX + jitterX,
        state.bossY + 3.4 + Math.sin(timeSec * (3.2 + anger * 2.5)) * 0.55,
        state.bossZ + jitterZ
      );
      this.bossGroup.scale.setScalar(angryScale + this.bossFlashTimer * 0.25);
      this.bossGroup.rotation.y = state.bossYaw + timeSec * (0.8 + anger * 1.4);
      this.bossRingMesh.rotation.x = timeSec * (2.2 + anger * 2.0);
      this.bossRingMesh.rotation.y = timeSec * (1.6 + anger * 1.8);
    } else {
      if (this.prevBossHp > 0 && state.bossHp <= 0 && state.missionType === 'bossFight') {
        // Boss defeated mega celebration burst!
        this.spawnShockwave(state.bossX, state.bossY + 3.2, state.bossZ, 12.0, 1.0, 0.85, 0.2, 0.6);
        this.emitConfettiBurst(state.bossX, state.bossY + 3.4, state.bossZ, 42, 7.0, 14.0, 10.0, 1.1);
      }
      this.prevBossHp = state.bossHp;
      this.bossFlashTimer = 0;
      this.bossGroup.visible = false;
    }
  }

  private syncPickups(pickups: readonly PickupEntity[], timeSec: number): void {
    let boxCount = 0;
    let ringCount = 0;
    let shroomCount = 0;
    let jewelCount = 0;
    let gateCount = 0;
    let enemyCount = 0;
    let relicFound = false;

    const trackLen = Math.min(pickups.length, MAX_PICKUP_TRACK);
    this.dummy.rotation.order = 'XYZ';

    for (let i = 0; i < pickups.length; i++) {
      const pk = pickups[i];
      const isLive = pk.active && !pk.collected;

      // Detect live -> broken/collected transitions (Item Box shatter, gates, jewels, enemies)
      if (i < trackLen) {
        if (this.pickupsSeeded && this.prevPickupIds[i] === pk.id && this.prevPickupLive[i] === 1 && !isLive) {
          if (pk.kind === 'itemBox') {
            this.emitItemBoxShatter(pk.x, pk.y + 1.25, pk.z);
          } else if (pk.kind === 'jewel') {
            this.spawnShockwave(pk.x, pk.y + 1.1, pk.z, 2.8, 0.26, 1.0, 0.92, 0.34, 2, 0, 0, 0, 3.0, 0, 0.5);
            this.emitConfettiBurst(pk.x, pk.y + 1.2, pk.z, 16, 4.0, 7.8, 5.4, 0.65);
          } else if (pk.kind === 'gate' || pk.kind === 'driftGate') {
            const isDrift = pk.kind === 'driftGate';
            this.spawnShockwave(
              pk.x,
              pk.y + 1.6,
              pk.z,
              4.2,
              isDrift ? 1.0 : 0.18,
              isDrift ? 0.24 : 0.96,
              isDrift ? 0.64 : 1.0,
              0.34,
              1,
              pk.yaw,
              0
            );
            this.emitConfettiBurst(pk.x, pk.y + 2.0, pk.z, 18, 4.2, 8.0, 6.2, 0.7);
          } else if (pk.kind === 'enemy') {
            this.spawnShockwave(pk.x, pk.y + 1.0, pk.z, 3.8, 1.0, 0.3, 0.25, 0.36);
            for (let s = 0; s < 18; s++) {
              const ang = this.rand() * Math.PI * 2;
              const spd = 4 + this.rand() * 8;
              this.spawnParticle(
                pk.x,
                pk.y + 1.1,
                pk.z,
                Math.cos(ang) * spd,
                3.5 + this.rand() * 5.5,
                Math.sin(ang) * spd,
                0.38 + this.rand() * 0.2,
                1.05,
                1.0,
                s % 2 === 0 ? 0.22 : 0.86,
                s % 2 === 0 ? 0.34 : 0.18,
                -12.5,
                1.3
              );
            }
          }
        }
        this.prevPickupIds[i] = pk.id;
        this.prevPickupLive[i] = isLive ? 1 : 0;
      }

      if (!isLive) continue;

      switch (pk.kind) {
        case 'itemBox': {
          if (boxCount >= MAX_ITEM_BOXES) break;
          const boxPulse = 1.0 + Math.sin(timeSec * 5.2 + pk.id * 1.1) * 0.085;
          this.dummy.position.set(pk.x, pk.y + 1.25 + Math.sin(timeSec * 3.4 + pk.id) * 0.22, pk.z);
          this.dummy.rotation.set(timeSec * 1.45 + pk.id, timeSec * 2.15, Math.PI * 0.25);
          this.dummy.scale.setScalar(boxPulse);
          this.dummy.updateMatrix();
          this.itemBoxMesh.setMatrixAt(boxCount, this.dummy.matrix);
          // Subtle pastel-rainbow iridescent hue shimmer preserving crystal-clear '?' legibility
          this.tmpCol.setHSL((timeSec * 0.28 + pk.id * 0.19) % 1.0, 0.32, 0.94);
          this.itemBoxMesh.setColorAt(boxCount, this.tmpCol);
          boxCount++;
          break;
        }
        case 'ring': {
          if (ringCount >= MAX_RINGS) break;
          const glint = Math.pow(0.5 + 0.5 * Math.sin(timeSec * 6.0 + pk.id * 1.7), 4);
          const ringScale = 1.0 + glint * 0.09;
          this.dummy.position.set(pk.x, pk.y + 1.2 + Math.sin(timeSec * 4.2 + pk.id) * 0.16, pk.z);
          this.dummy.rotation.set(
            Math.sin(timeSec * 3.1 + pk.id) * 0.22,
            timeSec * 3.6 + pk.id * 0.7,
            Math.cos(timeSec * 2.6 + pk.id) * 0.14
          );
          this.dummy.scale.setScalar(ringScale);
          this.dummy.updateMatrix();
          this.ringMesh.setMatrixAt(ringCount, this.dummy.matrix);
          this.tmpCol.setRGB(1.0, 0.9 + glint * 0.1, 0.65 + glint * 0.35);
          this.ringMesh.setColorAt(ringCount, this.tmpCol);
          ringCount++;
          break;
        }
        case 'goldenShroom': {
          if (shroomCount >= MAX_SHROOMS) break;
          const phase = timeSec * 4.2 + pk.id;
          const bob = Math.sin(phase) * 0.18;
          const sq = 1.0 + Math.cos(phase * 2.0) * 0.07;
          this.dummy.position.set(pk.x, pk.y + 0.92 + bob, pk.z);
          this.dummy.rotation.set(0, timeSec * 2.4 + pk.id, 0);
          this.dummy.scale.set(1.0 / Math.sqrt(sq), sq, 1.0 / Math.sqrt(sq));
          this.dummy.updateMatrix();
          this.shroomCapMesh.setMatrixAt(shroomCount, this.dummy.matrix);

          this.dummy.position.set(pk.x, pk.y + 0.56 + bob, pk.z);
          this.dummy.scale.setScalar(1.0);
          this.dummy.updateMatrix();
          this.shroomStemMesh.setMatrixAt(shroomCount, this.dummy.matrix);
          shroomCount++;
          break;
        }
        case 'jewel': {
          if (jewelCount >= MAX_JEWELS) break;
          const jPulse = 1.0 + Math.sin(timeSec * 5.8 + pk.id) * 0.09;
          this.dummy.position.set(pk.x, pk.y + 1.35 + Math.sin(timeSec * 4.5 + pk.id) * 0.24, pk.z);
          this.dummy.rotation.set(0.3, timeSec * 3.2 + pk.id, 0);
          this.dummy.scale.set(0.9 * jPulse, 1.35 * jPulse, 0.9 * jPulse);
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
          this.dummy.position.set(
            pk.x,
            pk.y + 1.15 + Math.abs(Math.sin(timeSec * 5 + pk.id)) * 0.4,
            pk.z
          );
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

    this.pickupsSeeded = true;

    this.itemBoxMesh.count = boxCount;
    this.itemBoxMesh.instanceMatrix.needsUpdate = true;
    if (this.itemBoxMesh.instanceColor) this.itemBoxMesh.instanceColor.needsUpdate = true;

    this.ringMesh.count = ringCount;
    this.ringMesh.instanceMatrix.needsUpdate = true;
    if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;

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
    timeSec: number,
    emitTrails: boolean
  ): void {
    let orbCount = 0;
    let shardCount = 0;
    this.dummy.rotation.order = 'XYZ';

    for (let i = 0; i < projectiles.length; i++) {
      const pr = projectiles[i];
      if (!pr.active) continue;

      const x = pr.prevX + (pr.x - pr.prevX) * alpha;
      const y = pr.prevY + (pr.y - pr.prevY) * alpha;
      const z = pr.prevZ + (pr.z - pr.prevZ) * alpha;
      const sc = Math.max(0.55, pr.radius * 1.05);

      // Distinct continuous projectile & powerup trails!
      if (emitTrails) {
        const py = y + 0.65;
        switch (pr.kind) {
          case 'pumpking':
          case 'pineapple': {
            const bright = this.rand() > 0.45;
            this.spawnParticle(
              x + (this.rand() - 0.5) * 0.35,
              py + (this.rand() - 0.5) * 0.25,
              z + (this.rand() - 0.5) * 0.35,
              -pr.vx * 0.14 + (this.rand() - 0.5) * 2.2,
              1.6 + this.rand() * 2.6,
              -pr.vz * 0.14 + (this.rand() - 0.5) * 2.2,
              0.24 + this.rand() * 0.16,
              0.72 + this.rand() * 0.3,
              1.0,
              bright ? 0.84 : 0.4,
              bright ? 0.18 : 0.06,
              -3.5,
              1.7
            );
            break;
          }
          case 'gelato': {
            if (this.rand() < 0.72) {
              const frosty = this.rand() > 0.35;
              this.spawnParticle(
                x + (this.rand() - 0.5) * 0.45,
                py + (this.rand() - 0.5) * 0.35,
                z + (this.rand() - 0.5) * 0.45,
                (this.rand() - 0.5) * 1.4,
                0.8 + this.rand() * 1.6,
                (this.rand() - 0.5) * 1.4,
                0.32 + this.rand() * 0.2,
                0.56 + this.rand() * 0.22,
                frosty ? 0.62 : 0.96,
                frosty ? 0.96 : 0.99,
                1.0,
                -1.2,
                1.0
              );
            }
            break;
          }
          case 'loconut': {
            const alt = this.rand() > 0.5;
            this.spawnParticle(
              x + (this.rand() - 0.5) * 0.3,
              py,
              z + (this.rand() - 0.5) * 0.3,
              -pr.vx * 0.18 + (this.rand() - 0.5) * 1.8,
              0.6 + this.rand() * 1.2,
              -pr.vz * 0.18 + (this.rand() - 0.5) * 1.8,
              0.22 + this.rand() * 0.14,
              0.72,
              1.0,
              alt ? 0.22 : 0.56,
              alt ? 0.78 : 0.14,
              -1.5,
              2.3
            );
            break;
          }
          case 'tomato': {
            if (this.rand() < 0.8) {
              this.spawnParticle(
                x + (this.rand() - 0.5) * 0.28,
                py,
                z + (this.rand() - 0.5) * 0.28,
                -pr.vx * 0.12 + (this.rand() - 0.5) * 2.4,
                1.4 + this.rand() * 2.2,
                -pr.vz * 0.12 + (this.rand() - 0.5) * 2.4,
                0.24 + this.rand() * 0.14,
                0.58,
                0.98,
                0.14 + this.rand() * 0.18,
                0.22,
                -13.5,
                1.3
              );
            }
            break;
          }
          case 'greenMelon': {
            const bright = this.rand() > 0.55;
            this.spawnParticle(
              x,
              py,
              z,
              -pr.vx * 0.22 + (this.rand() - 0.5) * 1.5,
              0.4 + this.rand() * 0.8,
              -pr.vz * 0.22 + (this.rand() - 0.5) * 1.5,
              0.18 + this.rand() * 0.1,
              0.66,
              bright ? 0.68 : 0.16,
              1.0,
              bright ? 0.76 : 0.42,
              -1.0,
              2.6
            );
            break;
          }
          case 'shard':
          case 'bossHazard': {
            if (this.rand() < 0.65) {
              const isBoss = pr.kind === 'bossHazard';
              this.spawnParticle(
                x,
                py,
                z,
                (this.rand() - 0.5) * 2.0,
                1.0 + this.rand() * 1.6,
                (this.rand() - 0.5) * 2.0,
                0.22,
                0.62,
                isBoss ? 1.0 : 0.78,
                isBoss ? 0.18 : 0.34,
                isBoss ? 0.32 : 1.0,
                -3.0,
                1.6
              );
            }
            break;
          }
          case 'shockwave': {
            if (this.rand() < 0.7) {
              this.spawnParticle(
                x + (this.rand() - 0.5) * 0.6,
                py,
                z + (this.rand() - 0.5) * 0.6,
                -pr.vx * 0.15,
                1.2,
                -pr.vz * 0.15,
                0.2,
                0.65,
                0.26,
                0.94,
                1.0,
                -2.0,
                2.0
              );
            }
            break;
          }
        }
      }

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
        this.dummy.scale.set(sc, pr.kind === 'shockwave' ? 0.25 : sc, sc);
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
    this.skidMarks.dispose();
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
