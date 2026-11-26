// ============================================================================
// KRUNKED KARTZ — 3D TROPHY ROOM & PODIUM SHOWCASE SCENE
// Displays a gleaming rotating showroom turntable with the selected character's
// 25-angle pixel-art kart spinning smoothly through all 25 angles, surrounded
// by sculpted 3D metallic Bronze / Silver / Gold / Master Cup trophies!
// ============================================================================

import * as THREE from 'three';
import type { CharacterDef, TrophyRank } from '../contracts/index.js';
import type { PackManager } from '../assets/packManager.js';
import {
  computeKartAngleSlice,
  createKartShaderMaterial,
  createNearestTextureFromAsset,
  inspectSpritesheetAsset,
  setKartMaterialCell,
} from './kartSprites.js';

interface CupPedestalEntry {
  group: THREE.Group;
  trophyMesh: THREE.Group;
  rank: TrophyRank;
}

const RANK_COLORS: Record<TrophyRank, { base: string; emissive: string; intensity: number }> = {
  none: { base: '#2b3048', emissive: '#0e1120', intensity: 0.1 },
  bronze: { base: '#cd7f32', emissive: '#4d2208', intensity: 0.35 },
  silver: { base: '#d9e4f2', emissive: '#3a4b66', intensity: 0.42 },
  gold: { base: '#ffd433', emissive: '#945b00', intensity: 0.55 },
  master: { base: '#63f5ff', emissive: '#8f3bff', intensity: 0.72 },
};

function createCheckeredFloorTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    const sq = 32;
    for (let y = 0; y < size; y += sq) {
      for (let x = 0; x < size; x += sq) {
        const dark = ((x / sq + y / sq) & 1) === 0;
        ctx.fillStyle = dark ? '#12162b' : '#1f2648';
        ctx.fillRect(x, y, sq, sq);
        ctx.fillStyle = dark ? '#181e3a' : '#28315c';
        ctx.fillRect(x + 2, y + 2, sq - 4, 2);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 10);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class TrophyRoomScene {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private readonly packManager: PackManager;

  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly dynamicDisposables: Array<{ dispose: () => void }> = [];

  private readonly turntableGroup = new THREE.Group();
  private readonly trophyRingGroup = new THREE.Group();
  private readonly pedestals: CupPedestalEntry[] = [];

  private readonly kartMesh: THREE.Mesh;
  private readonly kartMat: THREE.ShaderMaterial;
  private readonly dummyTex: THREE.DataTexture;
  private currentSpriteKey = '';
  private currentPaletteKey = '';
  private currentFlickerOffset = 32;
  private cachedSpriteTex: THREE.Texture | null = null;
  private cachedPaletteTex: THREE.Texture | null = null;
  private cachedGoldenTex: THREE.Texture | null = null;

  constructor(packManager: PackManager) {
    this.packManager = packManager;
    this.scene.background = new THREE.Color('#0a0d1f');
    this.scene.fog = new THREE.Fog('#0a0d1f', 16, 48);

    this.camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.2, 120);
    this.camera.position.set(0, 4.4, 10.6);
    this.camera.lookAt(0, 1.5, 0);

    // Showroom dramatic 3-point lighting
    const ambient = new THREE.AmbientLight('#8fa6e0', 0.85);
    this.scene.add(ambient);

    const keyLight = new THREE.DirectionalLight('#fff5db', 1.5);
    keyLight.position.set(6, 12, 8);
    this.scene.add(keyLight);

    const rimCyan = new THREE.PointLight('#2ee8ff', 2.4, 26);
    rimCyan.position.set(-7, 5, -4);
    this.scene.add(rimCyan);

    const rimGold = new THREE.PointLight('#ffbd33', 2.2, 26);
    rimGold.position.set(7, 5, -4);
    this.scene.add(rimGold);

    // Checkered glossy showroom floor
    const floorTex = createCheckeredFloorTexture();
    const floorGeo = new THREE.CircleGeometry(28, 36);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshLambertMaterial({ map: floorTex });
    this.scene.add(new THREE.Mesh(floorGeo, floorMat));
    this.disposables.push(floorTex, floorGeo, floorMat);

    // Glowing showroom halo rings
    const outerRingGeo = new THREE.TorusGeometry(6.8, 0.08, 8, 48);
    outerRingGeo.rotateX(Math.PI / 2);
    const outerRingMat = new THREE.MeshBasicMaterial({ color: '#38e8ff' });
    const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
    outerRing.position.y = 0.05;
    this.scene.add(outerRing);
    this.disposables.push(outerRingGeo, outerRingMat);

    // Center rotating turntable podium
    const baseGeo = new THREE.CylinderGeometry(2.7, 3.1, 0.45, 24);
    const baseMat = new THREE.MeshLambertMaterial({ color: '#212747' });
    const trimGeo = new THREE.TorusGeometry(2.75, 0.1, 8, 32);
    trimGeo.rotateX(Math.PI / 2);
    const trimMat = new THREE.MeshBasicMaterial({ color: '#ffd43b' });
    const topGeo = new THREE.CylinderGeometry(2.45, 2.55, 0.25, 24);
    const topMat = new THREE.MeshLambertMaterial({ color: '#2f3866' });

    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    baseMesh.position.y = 0.22;
    this.turntableGroup.add(baseMesh);

    const trimMesh = new THREE.Mesh(trimGeo, trimMat);
    trimMesh.position.y = 0.46;
    this.turntableGroup.add(trimMesh);

    const topMesh = new THREE.Mesh(topGeo, topMat);
    topMesh.position.y = 0.56;
    this.turntableGroup.add(topMesh);

    this.scene.add(this.turntableGroup);
    this.disposables.push(baseGeo, baseMat, trimGeo, trimMat, topGeo, topMat);

    // Selected Kart Billboard on top of turntable
    this.dummyTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
    this.dummyTex.needsUpdate = true;
    this.disposables.push(this.dummyTex);

    const kartGeo = new THREE.PlaneGeometry(3.1, 3.1);
    kartGeo.translate(0, 1.48, 0);
    this.kartMat = createKartShaderMaterial(this.dummyTex, this.dummyTex, this.dummyTex, 0, 63.5);
    this.kartMesh = new THREE.Mesh(kartGeo, this.kartMat);
    this.kartMesh.position.set(0, 0.68, 0);
    this.scene.add(this.kartMesh);
    this.disposables.push(kartGeo, this.kartMat);

    this.scene.add(this.trophyRingGroup);
  }

  private buildCupMesh(rank: TrophyRank): THREE.Group {
    const cup = new THREE.Group();
    const spec = RANK_COLORS[rank] ?? RANK_COLORS.none;
    const isLocked = rank === 'none';

    const metalMat = new THREE.MeshLambertMaterial({
      color: spec.base,
      emissive: new THREE.Color(spec.emissive),
      emissiveIntensity: spec.intensity,
      transparent: isLocked,
      opacity: isLocked ? 0.42 : 1.0,
    });
    const plinthMat = new THREE.MeshLambertMaterial({ color: '#1b1f38' });
    const baseGeo = new THREE.CylinderGeometry(0.45, 0.54, 0.28, 12);
    const stemGeo = new THREE.CylinderGeometry(0.14, 0.24, 0.58, 10);
    const bowlGeo = new THREE.CylinderGeometry(0.62, 0.26, 0.86, 12);
    const handleGeo = new THREE.TorusGeometry(0.28, 0.06, 6, 12);

    this.dynamicDisposables.push(metalMat, plinthMat, baseGeo, stemGeo, bowlGeo, handleGeo);

    const base = new THREE.Mesh(baseGeo, plinthMat);
    base.position.y = 0.14;
    cup.add(base);

    const stem = new THREE.Mesh(stemGeo, metalMat);
    stem.position.y = 0.56;
    cup.add(stem);

    const bowl = new THREE.Mesh(bowlGeo, metalMat);
    bowl.position.y = 1.24;
    cup.add(bowl);

    const leftH = new THREE.Mesh(handleGeo, metalMat);
    leftH.position.set(-0.56, 1.28, 0);
    cup.add(leftH);

    const rightH = new THREE.Mesh(handleGeo, metalMat);
    rightH.position.set(0.56, 1.28, 0);
    cup.add(rightH);

    // Master rank gets floating spinning star diamond above chalice!
    if (rank === 'master') {
      const starGeo = new THREE.OctahedronGeometry(0.32, 0);
      const starMat = new THREE.MeshBasicMaterial({ color: '#fff375' });
      this.dynamicDisposables.push(starGeo, starMat);
      const star = new THREE.Mesh(starGeo, starMat);
      star.position.y = 2.08;
      cup.add(star);
    }

    return cup;
  }

  load(
    characters: readonly CharacterDef[],
    selectedCharacterId: string,
    earnedTrophies: Record<string, TrophyRank>
  ): void {
    // Clear previous trophy pedestals
    while (this.trophyRingGroup.children.length > 0) {
      this.trophyRingGroup.remove(this.trophyRingGroup.children[0]);
    }
    this.pedestals.length = 0;
    for (const d of this.dynamicDisposables) d.dispose();
    this.dynamicDisposables.length = 0;

    // Collect highest earned trophies (or display 8 showcase pedestals minimum)
    const entries = Object.entries(earnedTrophies);
    const displayRanks: TrophyRank[] = [];
    for (let i = 0; i < Math.min(12, entries.length); i++) {
      displayRanks.push(entries[i][1]);
    }
    while (displayRanks.length < 8) {
      displayRanks.push('none');
    }

    const pedGeo = new THREE.CylinderGeometry(0.75, 0.92, 1.2, 12);
    const pedMat = new THREE.MeshLambertMaterial({ color: '#242b4f' });
    this.dynamicDisposables.push(pedGeo, pedMat);

    const count = displayRanks.length;
    const radius = 5.9;
    // Semicircular arc wrapping cleanly behind & beside the turntable
    for (let i = 0; i < count; i++) {
      const frac = count > 1 ? i / (count - 1) : 0.5;
      const angle = -Math.PI * 0.72 + frac * (Math.PI * 1.44);
      const px = Math.sin(angle) * radius;
      const pz = -Math.cos(angle) * radius;

      const group = new THREE.Group();
      group.position.set(px, 0, pz);

      const ped = new THREE.Mesh(pedGeo, pedMat);
      ped.position.y = 0.6;
      group.add(ped);

      const rank = displayRanks[i];
      const trophyMesh = this.buildCupMesh(rank);
      trophyMesh.position.y = 1.22;
      group.add(trophyMesh);

      this.trophyRingGroup.add(group);
      this.pedestals.push({ group, trophyMesh, rank });
    }

    const chosen =
      characters.find((c) => c.id === selectedCharacterId) ?? characters[0];
    if (chosen) {
      this.bindCharacter(chosen);
    }
  }

  private bindCharacter(char: CharacterDef): void {
    if (!this.cachedGoldenTex) {
      const gAsset = this.packManager.getPaletteCanvasOrImage('palette/golden');
      if (gAsset) {
        this.cachedGoldenTex = createNearestTextureFromAsset(gAsset);
        this.kartMat.uniforms.uGoldenLutTex.value = this.cachedGoldenTex;
      }
    }

    if (this.currentSpriteKey !== char.spriteKey) {
      const asset = this.packManager.getSpriteCanvasOrImage(char.spriteKey);
      if (asset) {
        this.cachedSpriteTex?.dispose();
        const info = inspectSpritesheetAsset(asset);
        this.cachedSpriteTex = createNearestTextureFromAsset(asset);
        this.currentSpriteKey = char.spriteKey;
        this.currentFlickerOffset = info.flickerCellOffset;
        this.kartMat.uniforms.uSpriteTex.value = this.cachedSpriteTex;
        this.kartMat.uniforms.uSpriteMode.value = info.spriteMode;
        this.kartMat.uniforms.uPmapScale.value = info.pmapScale;
      }
    }

    if (this.currentPaletteKey !== char.paletteKey) {
      const pAsset = this.packManager.getPaletteCanvasOrImage(char.paletteKey);
      if (pAsset) {
        this.cachedPaletteTex?.dispose();
        this.cachedPaletteTex = createNearestTextureFromAsset(pAsset);
        this.currentPaletteKey = char.paletteKey;
        this.kartMat.uniforms.uPaletteTex.value = this.cachedPaletteTex;
      }
    }
  }

  update(timeSec: number, selectedCharacter: CharacterDef, aspect: number): void {
    this.bindCharacter(selectedCharacter);

    // Gentle orbital showroom camera drift
    const camAngle = Math.sin(timeSec * 0.32) * 0.34;
    this.camera.position.set(
      Math.sin(camAngle) * 10.2,
      4.15 + Math.sin(timeSec * 0.7) * 0.2,
      Math.cos(camAngle) * 10.2
    );
    this.camera.lookAt(0, 1.65, -0.4);
    if (Math.abs(this.camera.aspect - aspect) > 0.001) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }

    // Spin turntable + cycle kart cleanly through ALL 25 pixel-art angles!
    const spinYaw = timeSec * 1.15;
    this.turntableGroup.rotation.y = spinYaw;

    // Orient billboard toward showroom camera
    const facingYaw = Math.atan2(this.camera.position.x, this.camera.position.z);
    this.kartMesh.rotation.set(0, facingYaw, 0);

    const slice = computeKartAngleSlice(0, 0, spinYaw, this.camera.position.x, this.camera.position.z);
    const tireFrame = (Math.floor(timeSec * 6) & 1) as 0 | 1;
    setKartMaterialCell(this.kartMat, slice, tireFrame, this.currentFlickerOffset);
    this.kartMat.uniforms.uTime.value = timeSec;

    // Spin earned cups gently on their pedestals
    for (let i = 0; i < this.pedestals.length; i++) {
      const p = this.pedestals[i];
      if (p.rank !== 'none') {
        p.trophyMesh.rotation.y = timeSec * 1.4 + i * 0.6;
        p.trophyMesh.position.y = 1.24 + Math.sin(timeSec * 2.5 + i) * 0.08;
      }
    }
  }

  refreshAssets(): void {
    this.cachedSpriteTex?.dispose();
    this.cachedSpriteTex = null;
    this.cachedPaletteTex?.dispose();
    this.cachedPaletteTex = null;
    this.cachedGoldenTex?.dispose();
    this.cachedGoldenTex = null;
    this.currentSpriteKey = '';
    this.currentPaletteKey = '';
  }

  dispose(): void {
    this.refreshAssets();
    for (const d of this.dynamicDisposables) d.dispose();
    this.dynamicDisposables.length = 0;
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}
