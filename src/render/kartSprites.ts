// ============================================================================
// KRUNKED KARTZ — 25-ANGLE PIXEL-CRISP KART BILLBOARD & ATTACHMENTS RENDERER
// Renders up to 8 karts + Time Trial ghost kart via custom NearestFilter GLSL
// ShaderMaterials with automatic Built-In RGBA vs Custom Pack pmap+LUT support,
// Golden invincibility (<5s blink warning), 2-frame tire flicker, squash/hop,
// spinout rotation, start-rev shake, grounded contact shadows, orbiting melons,
// trailing shield item, Beeta-Blokka aura, Relic crown & Battle HP balloons!
// ============================================================================

import * as THREE from 'three';
import {
  GOLDEN_BLINK_WARN_SEC,
  MAX_KARTS,
  SPRITESHEET_CONFIG,
  type CharacterDef,
  type KartState,
  type PowerupId,
  type SimState,
} from '../contracts/index.js';
import {
  forwardFromYaw,
  projectPointToSpline,
  rightFromYaw,
  wrapAngle,
  type CompiledTrack,
} from '../contracts/splineMath.js';
import type { PackManager, PackVisualAsset } from '../assets/packManager.js';

const KART_VERT = /* glsl */ `
varying vec2 vLocalUv;
void main() {
  vLocalUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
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
uniform float uTime;

varying vec2 vLocalUv;

vec3 sampleLutIndex(sampler2D lut, float idx) {
  float clamped = clamp(floor(idx + 0.25), 0.0, 63.0);
  float col = mod(clamped, 8.0);
  float row = floor(clamped / 8.0);
  vec2 lutUv = vec2((col + 0.5) / 8.0, 1.0 - (row + 0.5) / 8.0);
  return texture2D(lut, lutUv).rgb;
}

void main() {
  // Clamp slightly inside cell to prevent NearestFilter bleeding from adjacent cells
  vec2 insetUv = clamp(vLocalUv, vec2(0.004), vec2(0.996));
  // Subtle bottom-band horizontal jitter when custom sheet only has 1 tire frame
  if (uTireFlicker > 0.5 && insetUv.y < 0.28) {
    insetUv.x = clamp(insetUv.x + 0.015625, 0.004, 0.996);
  }
  vec2 atlasUv = uCellOrigin + insetUv * uCellSize;
  vec4 raw = texture2D(uSpriteTex, atlasUv);

  if (raw.a < 0.35) {
    discard;
  }

  vec3 col;
  vec2 pmapLutUv = vec2(0.5);
  bool isPmap = uSpriteMode > 0.5;

  if (uSpriteMode < 0.5) {
    // Built-In Full RGBA spritesheet
    col = raw.rgb;
  } else if (uSpriteMode < 1.5) {
    // Grayscale / Red-channel 64-index pmap
    float idx = raw.r * uPmapScale;
    float clamped = clamp(floor(idx + 0.25), 0.0, 63.0);
    pmapLutUv = vec2((mod(clamped, 8.0) + 0.5) / 8.0, 1.0 - (floor(clamped / 8.0) + 0.5) / 8.0);
    vec4 lutSample = texture2D(uPaletteTex, pmapLutUv);
    if (lutSample.a < 0.5) {
      discard;
    }
    col = lutSample.rgb;
  } else {
    // RG-UV 8x8 pmap (OpenGL flipY=true matches PNG row 0 at v=7.5/8 directly!)
    pmapLutUv = vec2(
      (floor(raw.r * 7.999) + 0.5) / 8.0,
      (floor(raw.g * 7.999) + 0.5) / 8.0
    );
    vec4 lutSample = texture2D(uPaletteTex, pmapLutUv);
    if (lutSample.a < 0.5) {
      discard;
    }
    col = lutSample.rgb;
  }

  // Golden Invincibility LUT swap + shimmering sunburst sheen
  if (uGoldenMix > 0.01) {
    vec3 goldCol;
    if (isPmap) {
      goldCol = texture2D(uGoldenLutTex, pmapLutUv).rgb;
      float sheen = 0.14 * (0.5 + 0.5 * sin(uTime * 14.0 + vLocalUv.y * 10.0 + vLocalUv.x * 5.0));
      goldCol = clamp(goldCol + vec3(sheen, sheen * 0.85, sheen * 0.25), 0.0, 1.0);
    } else {
      float luma = dot(col, vec3(0.299, 0.587, 0.114));
      if (luma < 0.08) {
        // Preserve crisp dark pixel outline as rich bronze-black
        goldCol = vec3(0.16, 0.08, 0.01);
      } else {
        float wave = 0.12 * sin(uTime * 13.0 + vLocalUv.y * 9.0 - vLocalUv.x * 4.0);
        float rampIdx = clamp((luma * 0.92 + 0.08 + wave) * 63.0, 4.0, 63.0);
        goldCol = sampleLutIndex(uGoldenLutTex, rampIdx);
      }
    }
    col = mix(col, goldCol, uGoldenMix);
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

/**
 * Inspects a loaded 512x512 spritesheet once at cache time to determine:
 *  - Whether it is full RGBA (Built-In) or indexed pmap (Custom Pack)
 *  - Whether it contains a second tire-flicker frame in cells 32..56 or 25..49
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

  // Fast 1-cell scratch readback (64x64 instead of full 512x512 -> zero frame hitch on pack hot-swap!)
  let tmpCanvas: HTMLCanvasElement | null = null;
  let tmpCtx: CanvasRenderingContext2D | null = null;
  const srcCtx = isCanvas ? asset.getContext('2d') : null;

  const sampleCell = (cellIdx: number): ImageData | null => {
    const col = cellIdx % SPRITESHEET_CONFIG.gridCols;
    const row = Math.floor(cellIdx / SPRITESHEET_CONFIG.gridCols);
    if ((row + 1) * cellH > h || (col + 1) * cellW > w) return null;
    try {
      if (srcCtx) {
        return srcCtx.getImageData(col * cellW, row * cellH, cellW, cellH);
      }
      if (typeof document === 'undefined') return null;
      if (!tmpCanvas) {
        tmpCanvas = document.createElement('canvas');
        tmpCanvas.width = cellW;
        tmpCanvas.height = cellH;
        tmpCtx = tmpCanvas.getContext('2d', { willReadFrequently: true });
      }
      if (!tmpCtx) return null;
      tmpCtx.clearRect(0, 0, cellW, cellH);
      tmpCtx.drawImage(asset, col * cellW, row * cellH, cellW, cellH, 0, 0, cellW, cellH);
      return tmpCtx.getImageData(0, 0, cellW, cellH);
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
      // Confirm cell 37 has real non-background pixel variation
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
      uTime: { value: 0 },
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
  const fwd = forwardFromYaw(kartYaw);
  const right = rightFromYaw(kartYaw);
  // dot(toCam, -fwd) = +1 when camera is directly behind kart
  const backDot = -(dx * fwd.x + dz * fwd.z);
  const rightDot = dx * right.x + dz * right.z;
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

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 6, 32, 32, 30);
    grad.addColorStop(0, 'rgba(8, 10, 20, 0.72)');
    grad.addColorStop(0.65, 'rgba(8, 10, 20, 0.44)');
    grad.addColorStop(1, 'rgba(8, 10, 20, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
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
    // Pixel specular highlight band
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
  billboard: THREE.Mesh;
  material: THREE.ShaderMaterial;
  shadow: THREE.Mesh;
  shieldAura: THREE.Mesh;
  relicCrown: THREE.Mesh;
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
  private readonly shadowTex: THREE.CanvasTexture;
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private readonly melonGeo: THREE.SphereGeometry;
  private readonly melonMat: THREE.MeshLambertMaterial;
  private readonly trailGeo: THREE.SphereGeometry;
  private readonly shieldGeo: THREE.IcosahedronGeometry;
  private readonly shieldMat: THREE.MeshBasicMaterial;
  private readonly relicGeo: THREE.OctahedronGeometry;
  private readonly relicMat: THREE.MeshBasicMaterial;
  private readonly balloonGeo: THREE.SphereGeometry;
  private readonly balloonMats: THREE.MeshLambertMaterial[];

  private readonly slots: KartRenderSlot[] = [];
  private readonly ghostSlot: KartRenderSlot;

  // Scratch vectors (zero per-frame allocations!)
  private readonly tmpFwd = new THREE.Vector3();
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

    this.shadowGeo = new THREE.PlaneGeometry(2.1, 2.5);
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.shadowTex = createContactShadowTexture();
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -5,
      polygonOffsetUnits: -5,
    });

    const melonTex = createMelonStripeTexture();
    const balloonTex = createBalloonGlossTexture();
    this.melonGeo = new THREE.SphereGeometry(0.32, 10, 8);
    this.melonMat = new THREE.MeshLambertMaterial({ map: melonTex });
    this.trailGeo = new THREE.SphereGeometry(0.38, 10, 8);

    this.shieldGeo = new THREE.IcosahedronGeometry(1.55, 1);
    this.shieldMat = new THREE.MeshBasicMaterial({
      color: '#3cf0ff',
      wireframe: false,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.relicGeo = new THREE.OctahedronGeometry(0.45, 0);
    this.relicMat = new THREE.MeshBasicMaterial({ color: '#ffe03b' });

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

    const shadow = new THREE.Mesh(this.shadowGeo, this.shadowMat);
    shadow.visible = false;
    shadow.renderOrder = 2;
    this.root.add(shadow);

    const shieldAura = new THREE.Mesh(this.shieldGeo, this.shieldMat);
    shieldAura.visible = false;
    shieldAura.renderOrder = 5;
    this.root.add(shieldAura);

    const relicCrown = new THREE.Mesh(this.relicGeo, this.relicMat);
    relicCrown.visible = false;
    this.root.add(relicCrown);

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
      billboard,
      material,
      shadow,
      shieldAura,
      relicCrown,
      trailingMesh,
      trailingMat,
      orbitMelons,
      balloons,
    };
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
   * Synchronizes kart world transforms, shadows, golden/flash timers, and attached
   * weapons/aura/balloons ONCE per frame from SimState.
   */
  syncFromState(
    state: SimState,
    characters: Record<string, CharacterDef>,
    interpAlpha: number,
    compiledTrack: CompiledTrack | null,
    timeSec: number
  ): void {
    const alpha = Math.max(0, Math.min(1, interpAlpha));
    const isBattle = state.mode === 'battle';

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

      // Interpolated world position + start-rev chassis shake
      const ix = kart.prevX + (kart.x - kart.prevX) * alpha;
      const iy = kart.prevY + (kart.y - kart.prevY) * alpha;
      const iz = kart.prevZ + (kart.z - kart.prevZ) * alpha;
      const dYaw = wrapAngle(kart.yaw - kart.prevYaw);
      const interpYaw = kart.prevYaw + dYaw * alpha;

      // Apply start-rev shake laterally along kart right
      const right = rightFromYaw(interpYaw);
      const shake =
        kart.shakeOffset !== 0
          ? Math.sin(timeSec * 68 + kart.id * 2.1) * kart.shakeOffset
          : 0;
      const wx = ix + right.x * shake;
      const wz = iz + right.z * shake;

      // Visual yaw includes drift slip angle, steering angle, and 360° spinout rotation!
      let visualYaw = interpYaw + kart.driftAngleOffset - kart.visualSteer * 0.14;
      if (kart.spinoutTimer > 0) {
        visualYaw += kart.spinoutTimer * Math.PI * 5.2;
      }

      slot.x = wx;
      slot.y = iy;
      slot.z = wz;
      slot.visualYaw = visualYaw;
      slot.visualLean = kart.visualLean;
      slot.tireFrame = kart.tireFlickerFrame;

      // Invulnerability pulse (keep kart always visible with bright arcade pulse instead of hiding!)
      const invulnPulse =
        kart.invulnTimer > 0 && kart.goldenTimer <= 0 && Math.floor(timeSec * 14) % 2 === 0
          ? 0.52
          : 0;

      slot.baseVisible = true;
      slot.billboard.visible = true;
      slot.billboard.position.set(wx, iy, wz);

      // Squash & stretch hop bounce + flattened squish timer
      const baseSquash = Number.isFinite(kart.squashY) && kart.squashY > 0.1 ? kart.squashY : 1.0;
      let scaleY = baseSquash;
      let scaleX = 1.0 / Math.sqrt(Math.max(0.45, baseSquash));
      if (kart.squishTimer > 0) {
        scaleY *= 0.44;
        scaleX *= 1.38;
      }
      slot.billboard.scale.set(scaleX, scaleY, 1.0);

      // Shader uniforms: Golden invincibility (with < 5.0s blink warning!) & Hit/Invuln flash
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
      const airHeight = Math.max(0, iy - groundY);
      const shadowScale = Math.max(0.45, 1.0 - airHeight * 0.085);
      slot.shadow.visible = true;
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
          mesh.position.set(wx + Math.cos(ang) * 1.65, iy + 0.78, wz + Math.sin(ang) * 1.65);
          mesh.rotation.y = ang * 2;
        } else {
          mesh.visible = false;
        }
      }

      // Rear Trailed Shield Item
      if (kart.trailingItem) {
        const fwd = forwardFromYaw(interpYaw);
        slot.trailingMesh.visible = true;
        slot.trailingMat.color.set(this.colorForTrailingItem(kart.trailingItem));
        slot.trailingMesh.position.set(
          wx - fwd.x * 1.85,
          iy + 0.56 + Math.sin(timeSec * 8) * 0.06,
          wz - fwd.z * 1.85
        );
        slot.trailingMesh.rotation.y = timeSec * 3.5;
      } else {
        slot.trailingMesh.visible = false;
      }

      // Beeta-Blokka Shield Aura Bubble
      if (kart.shieldActive) {
        slot.shieldAura.visible = true;
        slot.shieldAura.position.set(wx, iy + 1.05, wz);
        slot.shieldAura.rotation.y = timeSec * 2.2;
        slot.shieldAura.rotation.x = timeSec * 1.1;
        const pulse = 1.0 + Math.sin(timeSec * 10) * 0.05;
        slot.shieldAura.scale.setScalar(pulse);
      } else {
        slot.shieldAura.visible = false;
      }

      // Battle Relic Crown / Orb hovering above holder
      if (kart.hasRelic) {
        slot.relicCrown.visible = true;
        slot.relicCrown.position.set(wx, iy + 2.65 + Math.sin(timeSec * 6) * 0.14, wz);
        slot.relicCrown.rotation.y = timeSec * 3.8;
      } else {
        slot.relicCrown.visible = false;
      }

      // Battle HP Balloon Pips above karts
      const hpCount = isBattle ? Math.min(5, Math.max(0, kart.hp)) : 0;
      const fwd = forwardFromYaw(interpYaw);
      for (let b = 0; b < 5; b++) {
        const bal = slot.balloons[b];
        if (b < hpCount) {
          const spread = (b - (hpCount - 1) * 0.5) * 0.44;
          bal.visible = true;
          bal.position.set(
            wx - fwd.x * 0.75 + right.x * spread,
            iy + 2.38 + Math.sin(timeSec * 5.2 + b * 1.3) * 0.1,
            wz - fwd.z * 0.75 + right.z * spread
          );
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
      this.ghostSlot.billboard.visible = true;
      this.ghostSlot.billboard.position.set(ghost.x, ghost.y, ghost.z);
      this.ghostSlot.billboard.scale.set(1, 1, 1);
      this.ghostSlot.material.uniforms.uTime.value = timeSec;
      this.ghostSlot.shadow.visible = true;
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
    slot.relicCrown.visible = false;
    slot.trailingMesh.visible = false;
    for (let m = 0; m < slot.orbitMelons.length; m++) slot.orbitMelons[m].visible = false;
    for (let b = 0; b < slot.balloons.length; b++) slot.balloons[b].visible = false;
  }

  private orientSingleSlot(
    slot: KartRenderSlot,
    camPos: THREE.Vector3,
    hideKartSlot: number
  ): void {
    if (!slot.active) return;

    const hiddenByCockpit = hideKartSlot >= 0 && slot.slotIndex === hideKartSlot;
    slot.billboard.visible = slot.baseVisible && !hiddenByCockpit;
    if (!slot.billboard.visible) {
      return;
    }

    // Cylindrical Y-axis billboard facing active viewport camera
    const dx = camPos.x - slot.x;
    const dz = camPos.z - slot.z;
    const facingYaw = Math.atan2(dx, dz);

    this.tmpFwd.set(0, 1, 0);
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
   */
  orientForCamera(cameraPos: THREE.Vector3, hideKartSlot = -1): void {
    for (let i = 0; i < this.slots.length; i++) {
      this.orientSingleSlot(this.slots[i], cameraPos, hideKartSlot);
    }
    this.orientSingleSlot(this.ghostSlot, cameraPos, -1);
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
    this.shadowMat.dispose();
    this.melonGeo.dispose();
    this.melonMat.dispose();
    this.trailGeo.dispose();
    this.shieldGeo.dispose();
    this.shieldMat.dispose();
    this.relicGeo.dispose();
    this.relicMat.dispose();
    this.balloonGeo.dispose();
    for (const m of this.balloonMats) m.dispose();
    for (const slot of this.slots) {
      slot.material.dispose();
      slot.trailingMat.dispose();
    }
    this.ghostSlot.material.dispose();
    this.ghostSlot.trailingMat.dispose();
  }
}
