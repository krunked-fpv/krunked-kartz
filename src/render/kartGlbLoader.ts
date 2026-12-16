// ============================================================================
// KRUNKED KARTZ — HERO .GLB KART PIPELINE
// Manifest-driven sculpted kart + driver models that drop into every 3D kart
// surface (races, Character Select turntable, Results Podium, Trophy Room)
// through KartModelManager. Anything missing falls back silently to the
// procedural toon rig: the manifest is read first and only listed .glb files
// are ever fetched (zero blind requests, zero 404s, zero console noise).
//
//  - 10 base slugs (josh ... ozias) own an optional .glb + per-model fit
//    overrides; racer slots 11-20 / 21-30 reuse the same geometry with a
//    Championship Metallic / Gold-Trim PBR material tier (albedo untouched).
//  - Loaded scenes are cached once per URL and cloned per rig slot (shared
//    geometry + textures; only per-slot material clones are owned).
//  - A tiny procedural studio PMREM environment is generated once per
//    WebGLRenderer and assigned ONLY to kart materials (never scene.environment).
//  - Mode A (merged AI-gen mesh) vs Mode B (split-node rig with wheel_fl/fr/rl/rr,
//    driver, head, steering_wheel, exhaust_l/r) is detected per model.
//  - The F9 drawer can hot-swap a local file onto P1 (object URL only).
// ============================================================================

import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { KartExhaustStyle, KartFxAnchors } from './kartRigBuilder.js';

// ============================================================================
// ROSTER MAPPING
// ============================================================================

/** Base racer slugs in roster order (slot index % 10). */
export const HERO_KART_SLUGS = [
  'josh',
  'krunked',
  'scott',
  'jared',
  'd-love',
  'panyard',
  'c-wade',
  'mowissa',
  'violet',
  'ozias',
] as const;
export type HeroKartSlug = (typeof HERO_KART_SLUGS)[number];

/** 0 = base clearcoat (slots 1-10), 1 = Championship Metallic (11-20), 2 = Gold-Trim (21-30). */
export type HeroKartTier = 0 | 1 | 2;
export const HERO_TIER_NAMES: readonly string[] = ['Studio Clearcoat', 'Championship Metallic', 'Gold-Trim'];

export function heroSlugIndexForSlot(slotIndex: number): number {
  const s = Number.isFinite(slotIndex) ? Math.max(0, Math.floor(slotIndex)) : 0;
  return s % HERO_KART_SLUGS.length;
}

export function heroSlugForSlot(slotIndex: number): HeroKartSlug {
  return HERO_KART_SLUGS[heroSlugIndexForSlot(slotIndex)];
}

export function heroTierForSlot(slotIndex: number): HeroKartTier {
  const s = Number.isFinite(slotIndex) ? Math.max(0, Math.floor(slotIndex)) : 0;
  const tier = Math.floor(s / HERO_KART_SLUGS.length);
  return (tier <= 0 ? 0 : tier === 1 ? 1 : 2) as HeroKartTier;
}

// ============================================================================
// MANIFEST
// ============================================================================

type Triplet = readonly [number, number, number];

export interface HeroKartEntry {
  /** Path relative to the manifest basePath (null = procedural rig). */
  readonly glb: string | null;
  /** Multiplier on the auto-fit scale. */
  readonly scale: number;
  /** Extra yaw applied before fitting (models authored facing -Z/+X etc.). */
  readonly yawOffsetDeg: number;
  /** World metres added after seating the model's lowest point on y = 0. */
  readonly yOffset: number;
  /** Mode A exhaust tips, kart-local metres (+x right, +y up, +z forward). */
  readonly exhaustOffsets: readonly Triplet[] | null;
  /** Mode A right rear tyre contact patch, kart-local metres. */
  readonly rearTireOffsets: Triplet | null;
}

export interface HeroKartManifest {
  readonly basePath: string;
  readonly dracoDecoderPath: string;
  readonly karts: Readonly<Record<HeroKartSlug, HeroKartEntry>>;
}

export const HERO_MANIFEST_URL = 'models/karts/manifest.json';
export const DEFAULT_HERO_BASE_PATH = 'models/karts/';
export const DEFAULT_DRACO_DECODER_PATH = 'https://www.gstatic.com/draco/versioned/decoders/1.5.7/';

export const DEFAULT_HERO_ENTRY: HeroKartEntry = Object.freeze({
  glb: null,
  scale: 1,
  yawOffsetDeg: 0,
  yOffset: 0,
  exhaustOffsets: null,
  rearTireOffsets: null,
});

const SAFE_REL_PATH = /^(?!\/)(?!.*\.\.)(?!.*:)[\w\-./ ]+$/;

function finiteOr(v: unknown, fallback: number, lo: number, hi: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return n < lo ? lo : n > hi ? hi : n;
}

function parseTriplet(v: unknown): Triplet | null {
  if (!Array.isArray(v) || v.length !== 3) return null;
  const out = v.map((n) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(-10, Math.min(10, n)) : NaN));
  if (out.some((n) => Number.isNaN(n))) return null;
  return Object.freeze([out[0], out[1], out[2]]) as Triplet;
}

function wrapDeg(d: number): number {
  let w = ((d + 180) % 360 + 360) % 360 - 180;
  if (w === -180 && d > 0) w = 180;
  return w;
}

/** Normalises one (possibly partial / hostile) manifest entry. */
export function parseHeroKartEntry(raw: unknown): HeroKartEntry {
  if (!raw || typeof raw !== 'object') return DEFAULT_HERO_ENTRY;
  const r = raw as Record<string, unknown>;
  let glb: string | null = null;
  if (typeof r.glb === 'string') {
    const p = r.glb.trim();
    if (p && SAFE_REL_PATH.test(p) && /\.(glb|gltf)$/i.test(p)) glb = p;
  }
  let exhaustOffsets: Triplet[] | null = null;
  if (Array.isArray(r.exhaustOffsets)) {
    const list = r.exhaustOffsets.map(parseTriplet).filter((t): t is Triplet => t !== null).slice(0, 2);
    exhaustOffsets = list.length ? list : null;
  }
  return Object.freeze({
    glb,
    scale: finiteOr(r.scale, 1, 0.05, 20),
    yawOffsetDeg: wrapDeg(finiteOr(r.yawOffsetDeg, 0, -100000, 100000)),
    yOffset: finiteOr(r.yOffset, 0, -5, 5),
    exhaustOffsets: exhaustOffsets ? Object.freeze(exhaustOffsets) : null,
    rearTireOffsets: parseTriplet(r.rearTireOffsets),
  });
}

function slugKey(name: string): HeroKartSlug | null {
  const k = name.trim().toLowerCase().replace(/[\s_]+/g, '-');
  return (HERO_KART_SLUGS as readonly string[]).includes(k) ? (k as HeroKartSlug) : null;
}

/** Validates the drop-in manifest; anything unusable degrades to the procedural rig. */
export function parseHeroKartManifest(raw: unknown): HeroKartManifest {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  let basePath = DEFAULT_HERO_BASE_PATH;
  if (typeof r.basePath === 'string' && SAFE_REL_PATH.test(r.basePath.trim())) {
    basePath = r.basePath.trim();
    if (basePath && !basePath.endsWith('/')) basePath += '/';
  }
  let dracoDecoderPath = DEFAULT_DRACO_DECODER_PATH;
  if (typeof r.dracoDecoderPath === 'string') {
    const d = r.dracoDecoderPath.trim();
    if (/^https:\/\/[\w\-./]+\/$/i.test(d) || (SAFE_REL_PATH.test(d) && d.endsWith('/'))) dracoDecoderPath = d;
  }
  const karts = {} as Record<HeroKartSlug, HeroKartEntry>;
  for (const slug of HERO_KART_SLUGS) karts[slug] = DEFAULT_HERO_ENTRY;
  const src = r.karts && typeof r.karts === 'object' ? (r.karts as Record<string, unknown>) : {};
  for (const key of Object.keys(src)) {
    const slug = slugKey(key);
    if (slug) karts[slug] = parseHeroKartEntry(src[key]);
  }
  return Object.freeze({ basePath, dracoDecoderPath, karts: Object.freeze(karts) });
}

export const EMPTY_HERO_MANIFEST: HeroKartManifest = parseHeroKartManifest(null);

/** Formats a paste-ready manifest entry (`"karts": { ... }` member) for a slug. */
export function formatHeroManifestEntry(slug: HeroKartSlug, entry: HeroKartEntry): string {
  const round = (n: number, d = 3): number => Math.round(n * 10 ** d) / 10 ** d;
  const obj: Record<string, unknown> = {
    glb: `${slug}.glb`,
    scale: round(entry.scale),
    yawOffsetDeg: round(entry.yawOffsetDeg, 1),
    yOffset: round(entry.yOffset),
  };
  if (entry.exhaustOffsets) obj.exhaustOffsets = entry.exhaustOffsets.map((t) => t.map((n) => round(n)));
  if (entry.rearTireOffsets) obj.rearTireOffsets = entry.rearTireOffsets.map((n) => round(n));
  return JSON.stringify({ [slug]: obj }, null, 2);
}

// ============================================================================
// NORMALISATION (pure math)
// ============================================================================

export interface HeroBounds {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface HeroNormalization {
  scale: number;
  x: number;
  y: number;
  z: number;
  /** Fitted world-metre extents. */
  length: number;
  width: number;
  height: number;
}

/**
 * Uniform scale that fits the (yaw-corrected) model inside the target kart
 * length x width footprint (times the manifest `scale`), centred on x/z with the
 * lowest vertex seated flush on y = 0 (+ `yOffset`).
 */
export function computeHeroNormalization(
  b: HeroBounds,
  targetLength: number,
  targetWidth: number,
  entry: Pick<HeroKartEntry, 'scale' | 'yOffset'>,
  out: HeroNormalization = { scale: 1, x: 0, y: 0, z: 0, length: 0, width: 0, height: 0 }
): HeroNormalization {
  const len = Math.max(1e-4, b.maxZ - b.minZ);
  const wid = Math.max(1e-4, b.maxX - b.minX);
  const hgt = Math.max(0, b.maxY - b.minY);
  let s = Math.min(Math.max(0.05, targetLength) / len, Math.max(0.05, targetWidth) / wid) * entry.scale;
  if (!Number.isFinite(s) || s <= 0) s = 1;
  out.scale = s;
  out.x = -((b.minX + b.maxX) * 0.5) * s;
  out.z = -((b.minZ + b.maxZ) * 0.5) * s;
  out.y = -b.minY * s + entry.yOffset;
  out.length = len * s;
  out.width = wid * s;
  out.height = hgt * s;
  return out;
}

// ============================================================================
// MODE A / MODE B DETECTION
// ============================================================================

export const HERO_NODE_NAMES = [
  'wheel_fl',
  'wheel_fr',
  'wheel_rl',
  'wheel_rr',
  'driver',
  'head',
  'steering_wheel',
  'exhaust_l',
  'exhaust_r',
] as const;
export type HeroNodeName = (typeof HERO_NODE_NAMES)[number];
export type HeroRigMode = 'merged' | 'rigged';

function nodeNameMatches(name: string, key: string): 0 | 1 | 2 {
  const n = name.toLowerCase();
  if (n === key) return 2;
  if (!n.startsWith(key)) return 0;
  const next = n.charAt(key.length);
  return /[a-z]/.test(next) ? 0 : 1; // wheel_fl001 / driver_mesh yes, headlight no
}

/** Finds the optional Mode B rig nodes (exact names win over suffixed ones). */
export function findHeroRigNodes(root: THREE.Object3D): Partial<Record<HeroNodeName, THREE.Object3D>> {
  const found: Partial<Record<HeroNodeName, THREE.Object3D>> = {};
  const loose: Partial<Record<HeroNodeName, THREE.Object3D>> = {};
  root.traverse((o) => {
    if (o === root || !o.name) return;
    for (const key of HERO_NODE_NAMES) {
      const m = nodeNameMatches(o.name, key);
      if (m === 2 && !found[key]) found[key] = o;
      else if (m === 1 && !loose[key]) loose[key] = o;
    }
  });
  for (const key of HERO_NODE_NAMES) if (!found[key] && loose[key]) found[key] = loose[key];
  return found;
}

export function detectHeroRigMode(root: THREE.Object3D): HeroRigMode {
  const n = findHeroRigNodes(root);
  return n.wheel_fl || n.wheel_fr || n.wheel_rl || n.wheel_rr || n.driver || n.head || n.steering_wheel
    ? 'rigged'
    : 'merged';
}

// ============================================================================
// PBR MATERIAL TIERS (albedo preserved, never tinted)
// ============================================================================

const RUBBER_RE = /tire|tyre|rubber|tread/i;

export function isRubberSurface(materialName: string, meshName: string, underWheelNode: boolean): boolean {
  if (RUBBER_RE.test(materialName) || RUBBER_RE.test(meshName)) return true;
  // Wheel nodes: everything that isn't obviously a rim / hub reads as tyre
  return underWheelNode && !/rim|hub|chrome|metal|cap/i.test(`${materialName} ${meshName}`);
}

const GOLD_SHEEN = new THREE.Color().setHex(0xffc24a);
const GOLD_SPEC = new THREE.Color().setHex(0xffe0a0);

function toPhysical(src: THREE.Material): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial();
  if ((src as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) {
    m.copy(src as THREE.MeshPhysicalMaterial);
  } else if ((src as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
    THREE.MeshStandardMaterial.prototype.copy.call(m, src as THREE.MeshStandardMaterial);
    m.defines = { STANDARD: '', PHYSICAL: '' };
  } else {
    THREE.Material.prototype.copy.call(m, src);
    m.defines = { STANDARD: '', PHYSICAL: '' };
    const s = src as THREE.MeshBasicMaterial;
    if (s.color) m.color.copy(s.color);
    if (s.map) m.map = s.map;
    if (s.alphaMap) m.alphaMap = s.alphaMap;
    m.roughness = 0.55;
    m.metalness = 0;
  }
  m.envMap = null;
  return m;
}

/**
 * Builds the shared tier material for one source material. Colour + maps are
 * copied verbatim (no tint wash); only the PBR response changes.
 */
export function createHeroTierMaterial(src: THREE.Material, tier: HeroKartTier, rubber: boolean): THREE.MeshPhysicalMaterial {
  const m = toPhysical(src);
  m.name = `${src.name || 'hero'}#${HERO_TIER_NAMES[tier]}${rubber ? '/rubber' : ''}`;
  if (rubber) {
    m.metalness = 0;
    m.roughness = Math.max(m.roughness, 0.88);
    m.clearcoat = 0;
    m.specularIntensity = 0.35;
    m.envMapIntensity = 0.4;
    if (tier === 2) {
      // Gold-trim sidewall glint at grazing angles only
      m.sheen = 0.45;
      m.sheenColor.copy(GOLD_SHEEN);
      m.sheenRoughness = 0.4;
    }
    return m;
  }
  switch (tier) {
    case 0:
      m.roughness = Math.min(m.roughness, 0.62);
      m.clearcoat = Math.max(m.clearcoat, 0.65);
      m.clearcoatRoughness = 0.08;
      m.envMapIntensity = 1;
      break;
    case 1:
      // Championship Metallic: flake-like metal response + glass clearcoat + faint pearl
      m.metalness = Math.max(m.metalness, 0.42);
      m.roughness = Math.min(m.roughness, 0.3);
      m.clearcoat = 1;
      m.clearcoatRoughness = 0.03;
      m.iridescence = 0.22;
      m.iridescenceIOR = 1.45;
      m.envMapIntensity = 1.3;
      break;
    case 2:
      // Gold-Trim: gold specular + Fresnel sheen rim around the silhouette
      m.metalness = Math.max(m.metalness, 0.2);
      m.roughness = Math.min(m.roughness, 0.4);
      m.clearcoat = 1;
      m.clearcoatRoughness = 0.05;
      m.sheen = 1;
      m.sheenColor.copy(GOLD_SHEEN);
      m.sheenRoughness = 0.3;
      m.specularColor.copy(GOLD_SPEC);
      m.specularIntensity = 1;
      m.envMapIntensity = 1.2;
      break;
  }
  return m;
}

/** Golden Invincibility clone: metallic gold over the source albedo (detail kept). */
export function createHeroGoldenMaterial(base: THREE.MeshPhysicalMaterial): THREE.MeshPhysicalMaterial {
  const g = base.clone();
  g.name = `${base.name}#golden`;
  g.color.setHex(0xffc23d);
  g.metalness = 1;
  g.roughness = 0.2;
  g.clearcoat = 1;
  g.clearcoatRoughness = 0.04;
  g.emissive.setHex(0x7a4300);
  g.emissiveIntensity = 0.3;
  g.envMapIntensity = Math.max(base.envMapIntensity, 0.7) * 1.45;
  return g;
}

function collectTextures(mat: THREE.Material, into: Set<THREE.Texture>): void {
  const rec = mat as unknown as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (key === 'envMap') continue; // the studio env is shared and owned elsewhere
    const v = rec[key] as THREE.Texture | null;
    if (v && (v as THREE.Texture).isTexture) into.add(v);
  }
}

// ============================================================================
// STUDIO ENVIRONMENT (kart materials only)
// ============================================================================

/** Lightweight procedural photo-studio: dark cyc, softbox key, cool rim strips, warm bounce. */
export function buildStudioEnvironmentScene(): THREE.Scene {
  const scene = new THREE.Scene();
  const room = new THREE.Mesh(
    new THREE.BoxGeometry(24, 14, 24),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.045, 0.05, 0.068), side: THREE.BackSide })
  );
  room.position.y = 4;
  scene.add(room);
  const panel = (w: number, h: number, r: number, g: number, b: number, x: number, y: number, z: number): void => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), side: THREE.DoubleSide })
    );
    mesh.position.set(x, y, z);
    mesh.lookAt(0, 0.6, 0);
    scene.add(mesh);
  };
  panel(6, 4, 5.6, 5.45, 5.1, 3.5, 7.5, 5); // key softbox (front-right, high)
  panel(4, 4, 1.6, 1.75, 2.1, -7, 2.5, 4); // cool fill (front-left, low)
  panel(1.2, 9, 5.2, 6, 7, -7.5, 3, -6); // left rim strip
  panel(1.2, 9, 5.2, 6, 7, 7.5, 3, -6); // right rim strip
  panel(1.2, 16, 3, 3, 3.15, 0, 10.5, 0); // overhead strip: long clearcoat streak
  panel(10, 3, 2.4, 1.6, 0.9, 0, 1.2, -11); // warm kicker behind
  panel(22, 22, 0.32, 0.27, 0.22, 0, -2.9, 0); // warm floor bounce
  return scene;
}

function disposeSceneResources(scene: THREE.Object3D): void {
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) m.dispose();
  });
}

const studioEnvCache = new WeakMap<THREE.WebGLRenderer, THREE.Texture | null>();

/** One PMREM studio env per WebGL context, created on first hero bind (null if unsupported). */
export function getStudioEnvironment(renderer: THREE.WebGLRenderer | null): THREE.Texture | null {
  if (!renderer) return null;
  if (studioEnvCache.has(renderer)) return studioEnvCache.get(renderer) ?? null;
  let tex: THREE.Texture | null = null;
  const viewport = renderer.getViewport(new THREE.Vector4());
  const scissor = renderer.getScissor(new THREE.Vector4());
  const scissorTest = renderer.getScissorTest();
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const scene = buildStudioEnvironmentScene();
    const rt = pmrem.fromScene(scene, 0.035);
    tex = rt.texture;
    tex.name = 'kart-studio-env';
    disposeSceneResources(scene);
    pmrem.dispose();
  } catch {
    tex = null;
  }
  renderer.setViewport(viewport);
  renderer.setScissor(scissor);
  renderer.setScissorTest(scissorTest);
  studioEnvCache.set(renderer, tex);
  return tex;
}

export function disposeStudioEnvironment(renderer: THREE.WebGLRenderer | null): void {
  if (!renderer) return;
  const tex = studioEnvCache.get(renderer);
  tex?.dispose();
  studioEnvCache.delete(renderer);
}

// ============================================================================
// ASSET CACHE + LIBRARY
// ============================================================================

export interface HeroKartAsset {
  readonly key: string;
  readonly name: string;
  readonly template: THREE.Object3D;
  readonly mode: HeroRigMode;
  /** Rig slots currently drawing this asset. */
  refs: number;
  /** Replaced / cleared: GPU resources are released once refs reach 0. */
  retired: boolean;
  disposed: boolean;
  readonly tierMats: Map<string, THREE.MeshPhysicalMaterial>;
}

export type HeroLoadState = 'none' | 'loading' | 'ready' | 'failed';

export interface HeroModelLoadOptions {
  dracoDecoderPath: string;
}

export interface HeroKartLibraryOptions {
  manifestUrl?: string;
  /** Resolves to parsed JSON or null (never throws to the console). */
  fetchManifest?: (url: string) => Promise<unknown | null>;
  /** Loads a .glb and returns its scene root. */
  loadModel?: (url: string, opts: HeroModelLoadOptions) => Promise<THREE.Object3D>;
  /** Fetch the manifest automatically (default: only in a browser). */
  autoManifest?: boolean;
}

type MutableEntry = { -readonly [K in keyof HeroKartEntry]: HeroKartEntry[K] };

interface SlugRecord {
  state: HeroLoadState;
  asset: HeroKartAsset | null;
}

interface PreviewState {
  state: HeroLoadState;
  fileName: string;
  asset: HeroKartAsset | null;
  entry: MutableEntry;
  tuneVersion: number;
  error: string;
}

export interface HeroPreviewInfo {
  state: HeroLoadState;
  fileName: string;
  mode: HeroRigMode | null;
  entry: HeroKartEntry;
  error: string;
}

export interface HeroLibraryStats {
  manifestState: 'idle' | 'loading' | 'ready';
  manifestFetches: number;
  modelFetches: number;
  failures: number;
  liveAssets: number;
  boundSlots: number;
  bindsByLabel: Record<string, number>;
  preview: string | null;
  previewRefs: number;
}

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch === 'function';
}

function absoluteUrl(path: string): string {
  if (/^(https?:|blob:|data:)/i.test(path)) return path;
  if (typeof document !== 'undefined' && document.baseURI) {
    try {
      return new URL(path, document.baseURI).href;
    } catch {
      return path;
    }
  }
  return path;
}

async function defaultFetchManifest(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

interface LoaderBundle {
  gltf: import('three/examples/jsm/loaders/GLTFLoader.js').GLTFLoader;
  draco: import('three/examples/jsm/loaders/DRACOLoader.js').DRACOLoader;
}
let loaderBundle: Promise<LoaderBundle> | null = null;

/** GLTFLoader + DRACOLoader (+ meshopt), code-split and shared by every hero load. */
async function getLoaderBundle(): Promise<LoaderBundle> {
  loaderBundle ??= (async () => {
    const [{ GLTFLoader }, { DRACOLoader }, { MeshoptDecoder }] = await Promise.all([
      import('three/examples/jsm/loaders/GLTFLoader.js'),
      import('three/examples/jsm/loaders/DRACOLoader.js'),
      import('three/examples/jsm/libs/meshopt_decoder.module.js'),
    ]);
    const gltf = new GLTFLoader();
    const draco = new DRACOLoader();
    gltf.setDRACOLoader(draco); // decoder is only fetched if a mesh is actually Draco-compressed
    gltf.setMeshoptDecoder(MeshoptDecoder);
    return { gltf, draco };
  })();
  return loaderBundle;
}

async function defaultLoadModel(url: string, opts: HeroModelLoadOptions): Promise<THREE.Object3D> {
  const { gltf, draco } = await getLoaderBundle();
  draco.setDecoderPath(absoluteUrl(opts.dracoDecoderPath));
  const result = await gltf.loadAsync(url);
  return result.scene;
}

function disposeAsset(asset: HeroKartAsset): void {
  if (asset.disposed) return;
  asset.disposed = true;
  const textures = new Set<THREE.Texture>();
  const mats = new Set<THREE.Material>();
  asset.template.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of list) if (m) mats.add(m);
  });
  for (const m of asset.tierMats.values()) mats.add(m);
  for (const m of mats) {
    collectTextures(m, textures);
    m.dispose();
  }
  for (const t of textures) t.dispose();
  asset.tierMats.clear();
}

export class HeroKartLibrary {
  /** Bumped whenever anything a rig slot might bind changes (cheap per-frame check). */
  version = 0;

  private manifest: HeroKartManifest = EMPTY_HERO_MANIFEST;
  private manifestState: 'idle' | 'loading' | 'ready' = 'idle';
  private readonly records: SlugRecord[] = HERO_KART_SLUGS.map(() => ({ state: 'none' as HeroLoadState, asset: null }));
  private preview: PreviewState | null = null;
  private previewSerial = 0;
  private readonly binds = new Map<string, number>();
  private readonly manifestUrl: string;
  private readonly fetchManifestFn: (url: string) => Promise<unknown | null>;
  private readonly loadModelFn: (url: string, opts: HeroModelLoadOptions) => Promise<THREE.Object3D>;
  private readonly autoManifest: boolean;
  private readonly counters = { manifestFetches: 0, modelFetches: 0, failures: 0 };

  constructor(opts: HeroKartLibraryOptions = {}) {
    this.manifestUrl = opts.manifestUrl ?? HERO_MANIFEST_URL;
    this.fetchManifestFn = opts.fetchManifest ?? defaultFetchManifest;
    this.loadModelFn = opts.loadModel ?? defaultLoadModel;
    this.autoManifest = opts.autoManifest ?? isBrowser();
  }

  /** Fetches the manifest once (browser only by default). */
  ensureManifest(): void {
    if (this.manifestState !== 'idle' || !this.autoManifest) return;
    this.manifestState = 'loading';
    this.counters.manifestFetches++;
    this.fetchManifestFn(absoluteUrl(this.manifestUrl))
      .then((raw) => this.setManifest(raw))
      .catch(() => this.setManifest(null));
  }

  /** Installs a manifest (also used by tests). Unknown / missing data = procedural rigs. */
  setManifest(raw: unknown): void {
    this.manifest = parseHeroKartManifest(raw);
    this.manifestState = 'ready';
    this.version++;
  }

  getManifest(): HeroKartManifest {
    return this.manifest;
  }

  isManifestReady(): boolean {
    return this.manifestState === 'ready';
  }

  getSlugState(slug: HeroKartSlug): HeroLoadState {
    return this.records[HERO_KART_SLUGS.indexOf(slug)].state;
  }

  /** Kicks off the (single, manifest-listed) .glb load for a racer slot. Never fetches unlisted files. */
  request(slotIndex: number): void {
    if (this.manifestState !== 'ready') {
      this.ensureManifest();
      return;
    }
    const idx = heroSlugIndexForSlot(slotIndex);
    const rec = this.records[idx];
    if (rec.state !== 'none') return;
    const slug = HERO_KART_SLUGS[idx];
    const entry = this.manifest.karts[slug];
    if (!entry.glb) return;
    const url = absoluteUrl(this.manifest.basePath + entry.glb);
    rec.state = 'loading';
    this.counters.modelFetches++;
    this.loadModelFn(url, { dracoDecoderPath: this.manifest.dracoDecoderPath })
      .then((scene) => {
        rec.asset = this.makeAsset(url, entry.glb ?? slug, scene);
        rec.state = 'ready';
        this.version++;
      })
      .catch(() => {
        rec.state = 'failed'; // silent: the procedural rig simply stays
        this.counters.failures++;
        this.version++;
      });
  }

  private makeAsset(key: string, name: string, scene: THREE.Object3D): HeroKartAsset {
    scene.updateMatrixWorld(true);
    return {
      key,
      name,
      template: scene,
      mode: detectHeroRigMode(scene),
      refs: 0,
      retired: false,
      disposed: false,
      tierMats: new Map(),
    };
  }

  /** Ready hero asset for a racer slot (preview wins on the P1 slot), else null = procedural. */
  resolveAsset(slotIndex: number, usePreview: boolean): HeroKartAsset | null {
    if (usePreview && this.preview && this.preview.state === 'ready' && this.preview.asset) return this.preview.asset;
    const rec = this.records[heroSlugIndexForSlot(slotIndex)];
    if (rec.state === 'ready') return rec.asset;
    if (rec.state === 'none') this.request(slotIndex);
    return null;
  }

  resolveEntry(slotIndex: number, usePreview: boolean): HeroKartEntry {
    if (usePreview && this.preview && this.preview.state === 'ready' && this.preview.asset) return this.preview.entry;
    return this.manifest.karts[heroSlugForSlot(slotIndex)];
  }

  getEntryVersion(usePreview: boolean): number {
    return usePreview && this.preview ? this.preview.tuneVersion : 0;
  }

  /** Shared per-(source material, tier, rubber) PBR variant; cached on the asset, never mutated by slots. */
  getTierMaterial(asset: HeroKartAsset, src: THREE.Material, tier: HeroKartTier, rubber: boolean): THREE.MeshPhysicalMaterial {
    const key = `${src.uuid}:${tier}:${rubber ? 1 : 0}`;
    let m = asset.tierMats.get(key);
    if (!m) {
      m = createHeroTierMaterial(src, tier, rubber);
      asset.tierMats.set(key, m);
    }
    return m;
  }

  acquire(asset: HeroKartAsset, label: string): void {
    asset.refs++;
    this.binds.set(label, (this.binds.get(label) ?? 0) + 1);
  }

  release(asset: HeroKartAsset, label: string): void {
    asset.refs = Math.max(0, asset.refs - 1);
    this.binds.set(label, Math.max(0, (this.binds.get(label) ?? 0) - 1));
    if (asset.retired && asset.refs === 0) disposeAsset(asset);
  }

  private retire(asset: HeroKartAsset | null): void {
    if (!asset) return;
    asset.retired = true;
    if (asset.refs === 0) disposeAsset(asset);
  }

  // ---------------------------------------------------------------- preview

  /** Hot-swaps a local .glb onto P1 (object URL only, revoked after parsing). */
  async loadPreview(file: Blob, fileName = 'preview.glb'): Promise<boolean> {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return false;
    const url = URL.createObjectURL(file);
    try {
      return await this.loadPreviewFromUrl(url, fileName);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /** Loads a preview from an already-resolved URL (blob: / test URLs). */
  async loadPreviewFromUrl(url: string, fileName: string): Promise<boolean> {
    const serial = ++this.previewSerial;
    const prevEntry = this.preview?.entry;
    const entry: MutableEntry = {
      ...DEFAULT_HERO_ENTRY,
      scale: prevEntry?.scale ?? 1,
      yawOffsetDeg: prevEntry?.yawOffsetDeg ?? 0,
      yOffset: prevEntry?.yOffset ?? 0,
    };
    this.retire(this.preview?.asset ?? null);
    this.preview = { state: 'loading', fileName, asset: null, entry, tuneVersion: 0, error: '' };
    this.version++;
    try {
      const scene = await this.loadModelFn(url, { dracoDecoderPath: this.manifest.dracoDecoderPath });
      const asset = this.makeAsset(`preview:${serial}`, fileName, scene);
      if (serial !== this.previewSerial || !this.preview) {
        this.retire(asset);
        return false;
      }
      this.preview.asset = asset;
      this.preview.state = 'ready';
      this.version++;
      return true;
    } catch (err) {
      if (serial === this.previewSerial && this.preview) {
        this.preview.state = 'failed';
        this.preview.error = err instanceof Error ? err.message : String(err);
        this.counters.failures++;
        this.version++;
      }
      return false;
    }
  }

  clearPreview(): void {
    if (!this.preview) return;
    this.previewSerial++;
    this.retire(this.preview.asset);
    this.preview = null;
    this.version++;
  }

  /** Live fit tweaks from the F9 drawer. */
  tunePreview(patch: Partial<Pick<HeroKartEntry, 'scale' | 'yawOffsetDeg' | 'yOffset'>>): void {
    if (!this.preview) return;
    const e = this.preview.entry;
    if (patch.scale !== undefined) e.scale = finiteOr(patch.scale, e.scale, 0.05, 20);
    if (patch.yawOffsetDeg !== undefined) e.yawOffsetDeg = wrapDeg(finiteOr(patch.yawOffsetDeg, e.yawOffsetDeg, -100000, 100000));
    if (patch.yOffset !== undefined) e.yOffset = finiteOr(patch.yOffset, e.yOffset, -5, 5);
    this.preview.tuneVersion++;
    this.version++;
  }

  getPreviewInfo(): HeroPreviewInfo | null {
    const p = this.preview;
    if (!p) return null;
    return { state: p.state, fileName: p.fileName, mode: p.asset?.mode ?? null, entry: { ...p.entry }, error: p.error };
  }

  formatPreviewEntry(slug: HeroKartSlug): string {
    return formatHeroManifestEntry(slug, this.preview?.entry ?? DEFAULT_HERO_ENTRY);
  }

  getStats(): HeroLibraryStats {
    let live = 0;
    let bound = 0;
    for (const r of this.records) {
      if (r.asset && !r.asset.disposed) {
        live++;
        bound += r.asset.refs;
      }
    }
    const pa = this.preview?.asset ?? null;
    if (pa && !pa.disposed) {
      live++;
      bound += pa.refs;
    }
    return {
      manifestState: this.manifestState,
      manifestFetches: this.counters.manifestFetches,
      modelFetches: this.counters.modelFetches,
      failures: this.counters.failures,
      liveAssets: live,
      boundSlots: bound,
      bindsByLabel: Object.fromEntries(this.binds),
      preview: this.preview ? `${this.preview.fileName} (${this.preview.state})` : null,
      previewRefs: pa ? pa.refs : 0,
    };
  }

  /** Releases every cached asset (bound slots keep drawing until they unbind). */
  dispose(): void {
    this.clearPreview();
    for (const r of this.records) {
      this.retire(r.asset);
      r.asset = null;
      r.state = 'none';
    }
    this.version++;
  }
}

let sharedLibrary: HeroKartLibrary | null = null;

/** Process-wide hero library shared by the race renderer, turntable, podium and trophy room. */
export function getHeroKartLibrary(): HeroKartLibrary {
  if (!sharedLibrary) {
    sharedLibrary = new HeroKartLibrary();
    if (typeof window !== 'undefined') {
      const lib = sharedLibrary;
      (window as unknown as { __KRUNKED_HERO_KARTS__?: unknown }).__KRUNKED_HERO_KARTS__ = {
        stats: () => lib.getStats(),
        preview: () => lib.getPreviewInfo(),
      };
    }
  }
  return sharedLibrary;
}

// ============================================================================
// PER-SLOT HERO RIG (clone + materials + fit + Mode B node animation)
// ============================================================================

interface HeroNodeRig {
  node: THREE.Object3D;
  restPos: THREE.Vector3;
  restQuat: THREE.Quaternion;
  /** Rotation pivot (parent space). */
  pivot: THREE.Vector3;
  /** Kart axes (+X left, +Y up, +Z forward) expressed in parent space. */
  ax: THREE.Vector3;
  ay: THREE.Vector3;
  az: THREE.Vector3;
  /** Parent-space units per world metre. */
  perMetre: number;
  /** Wheel radius in world metres. */
  radius: number;
  front: boolean;
}

/** Per-frame inputs (one reusable object per manager; no allocations). */
export interface HeroPoseInput {
  /** Front wheel steer (art space, + = toward the kart's right). */
  wheelSteer: number;
  forwardSpeed: number;
  /** Countdown burnout rev rate for the rear wheels (rad/s, 0 = rolling). */
  burnoutRate: number;
  dt: number;
  t: number;
  /** Steering wheel turn (+ = clockwise from the seat). */
  wheelTurn: number;
  /** Driver lean into the turn (+ = right). */
  bank: number;
  crouch: number;
  /** Head look (+ = toward the right). */
  look: number;
  fist: number;
  punch: number;
  flail: number;
  wave: number;
}

export function createHeroPoseInput(): HeroPoseInput {
  return {
    wheelSteer: 0,
    forwardSpeed: 0,
    burnoutRate: 0,
    dt: 1 / 60,
    t: 0,
    wheelTurn: 0,
    bank: 0,
    crouch: 0,
    look: 0,
    fist: 0,
    punch: 0,
    flail: 0,
    wave: 0,
  };
}

interface MutableAnchors {
  exhaustCount: 1 | 2;
  exhaustStyle: KartExhaustStyle;
  exhausts: Float32Array;
  exhaustDir: Float32Array;
  rearWheel: Float32Array;
  plumeWidth: number;
}

const _m4a = new THREE.Matrix4();
const _m4b = new THREE.Matrix4();
const _box = new THREE.Box3();
const _boxB = new THREE.Box3();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _norm: HeroNormalization = { scale: 1, x: 0, y: 0, z: 0, length: 0, width: 0, height: 0 };
const KART_X = new THREE.Vector3(1, 0, 0);
const KART_Y = new THREE.Vector3(0, 1, 0);
const KART_Z = new THREE.Vector3(0, 0, 1);
const MAX_HERO_SPIN = 40;

/** obj -> ancestor transform (ancestor's own matrix excluded), from local matrices only. */
function matrixToAncestor(obj: THREE.Object3D, ancestor: THREE.Object3D, out: THREE.Matrix4): THREE.Matrix4 {
  out.identity();
  let o: THREE.Object3D | null = obj;
  while (o && o !== ancestor) {
    o.updateMatrix();
    out.premultiply(o.matrix);
    o = o.parent;
  }
  return out;
}

/** Bounds of every mesh under `obj`, expressed in `frame`'s local space. Empty box if no meshes. */
function boundsInFrame(obj: THREE.Object3D, frame: THREE.Object3D, out: THREE.Box3): THREE.Box3 {
  out.makeEmpty();
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const geo = mesh.geometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    if (!geo.boundingBox || geo.boundingBox.isEmpty()) return;
    _boxB.copy(geo.boundingBox).applyMatrix4(matrixToAncestor(mesh, frame, _m4a));
    out.union(_boxB);
  });
  return out;
}

function isUnder(o: THREE.Object3D, ancestors: Array<THREE.Object3D | undefined>): boolean {
  let p: THREE.Object3D | null = o;
  while (p) {
    if (ancestors.includes(p)) return true;
    p = p.parent;
  }
  return false;
}

/**
 * A hero .glb instance bound to one rig slot. Geometry + textures are shared
 * with the cached template; materials are per-slot clones of the shared tier
 * variants (so golden / aura / flash never touch cached originals).
 */
export class HeroKartRig {
  readonly instance: THREE.Object3D;
  readonly mode: HeroRigMode;
  entry: HeroKartEntry = DEFAULT_HERO_ENTRY;
  entryVersion = -1;
  fitKey: unknown = null;
  readonly anchors: KartFxAnchors;
  shadowW = 1;
  shadowL = 1.6;
  height = 1;
  golden = false;

  readonly wheels: HeroNodeRig[] = [];
  driver: HeroNodeRig | null = null;
  head: HeroNodeRig | null = null;
  steering: HeroNodeRig | null = null;
  private readonly nodes: Partial<Record<HeroNodeName, THREE.Object3D>>;

  private readonly meshes: THREE.Mesh[] = [];
  private readonly baseMats: Array<THREE.Material | THREE.Material[]> = [];
  private goldMats: Array<THREE.Material | THREE.Material[]> | null = null;
  private readonly owned: THREE.MeshPhysicalMaterial[] = [];
  private readonly ownedGold: THREE.MeshPhysicalMaterial[] = [];
  private readonly baseEmissive: THREE.Color[] = [];
  private spinF = 0;
  private spinR = 0;
  private disposed = false;

  constructor(
    readonly asset: HeroKartAsset,
    readonly tier: HeroKartTier,
    lib: HeroKartLibrary,
    envMap: THREE.Texture | null,
    /** Studio env strength for this surface (<1 where the scene already has its own lights). */
    private readonly envScale = 1
  ) {
    this.mode = asset.mode;
    this.instance = cloneSkinned(asset.template);
    this.instance.name = `hero:${asset.name}`;
    this.nodes = findHeroRigNodes(this.instance);
    const n = this.nodes;
    const wheelNodes = [n.wheel_fl, n.wheel_fr, n.wheel_rl, n.wheel_rr];
    const perSlot = new Map<THREE.Material, THREE.MeshPhysicalMaterial>();
    this.instance.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      const underWheel = isUnder(mesh, wheelNodes);
      const map = (src: THREE.Material): THREE.Material => {
        const shared = lib.getTierMaterial(asset, src, tier, isRubberSurface(src.name, mesh.name, underWheel));
        let own = perSlot.get(shared);
        if (!own) {
          own = shared.clone();
          own.envMap = envMap;
          own.envMapIntensity = shared.envMapIntensity * this.envScale;
          perSlot.set(shared, own);
          this.owned.push(own);
          this.baseEmissive.push(own.emissive.clone());
        }
        return own;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(map) : map(mesh.material);
      this.meshes.push(mesh);
      this.baseMats.push(mesh.material);
    });
    this.anchors = {
      exhaustCount: 2,
      exhaustStyle: 'twin',
      exhausts: new Float32Array(6),
      exhaustDir: new Float32Array([0, 0.06, -1]),
      rearWheel: new Float32Array(3),
      plumeWidth: 1,
    } satisfies MutableAnchors;
  }

  get rigged(): boolean {
    return this.mode === 'rigged';
  }

  /** Re-seats nodes at rest (bounds + node pivots must be measured unposed). */
  private restoreRest(): void {
    for (const r of this.allNodeRigs()) {
      r.node.position.copy(r.restPos);
      r.node.quaternion.copy(r.restQuat);
    }
  }

  private allNodeRigs(): HeroNodeRig[] {
    const list = this.wheels.slice();
    if (this.driver) list.push(this.driver);
    if (this.head) list.push(this.head);
    if (this.steering) list.push(this.steering);
    return list;
  }

  /**
   * Fits the instance into the kart frame: `norm` (child of `frame`, parent of
   * the instance) receives yaw offset + uniform scale + seat offset. Re-run when
   * the manifest/preview entry or target footprint changes (bind-time only).
   */
  fit(
    frame: THREE.Object3D,
    norm: THREE.Object3D,
    targetLength: number,
    targetWidth: number,
    entry: HeroKartEntry,
    entryVersion: number,
    fallback: KartFxAnchors
  ): void {
    this.restoreRest();
    if (this.instance.parent !== norm) norm.add(this.instance);
    this.entry = entry;
    this.entryVersion = entryVersion;
    norm.position.set(0, 0, 0);
    norm.scale.setScalar(1);
    norm.rotation.set(0, THREE.MathUtils.degToRad(entry.yawOffsetDeg), 0);
    const b = boundsInFrame(this.instance, frame, _box);
    if (b.isEmpty()) b.set(_v.set(-0.5, 0, -0.8), _v2.set(0.5, 1, 0.8));
    const n = computeHeroNormalization(
      { minX: b.min.x, minY: b.min.y, minZ: b.min.z, maxX: b.max.x, maxY: b.max.y, maxZ: b.max.z },
      targetLength,
      targetWidth,
      entry,
      _norm
    );
    norm.scale.setScalar(n.scale);
    norm.position.set(n.x, n.y, n.z);
    norm.updateMatrix();
    this.shadowW = n.width * 1.12;
    this.shadowL = n.length * 1.12;
    this.height = n.height;
    this.bindNodes(frame);
    this.resolveAnchors(frame, fallback);
  }

  private makeNodeRig(node: THREE.Object3D, frame: THREE.Object3D, pivotMode: 'center' | 'base', front: boolean): HeroNodeRig {
    const parent = node.parent ?? frame;
    // Parent space -> kart frame
    const toKart = parent === frame ? _m4b.identity() : matrixToAncestor(parent, frame, _m4b);
    const inv = _m4a.copy(toKart).invert();
    const ax = KART_X.clone().transformDirection(inv);
    const ay = KART_Y.clone().transformDirection(inv);
    const az = KART_Z.clone().transformDirection(inv);
    const sY = _v.setFromMatrixColumn(toKart, 1).length();
    const local = boundsInFrame(node, parent, new THREE.Box3());
    const pivot = new THREE.Vector3();
    if (local.isEmpty()) pivot.copy(node.position);
    else if (pivotMode === 'center') local.getCenter(pivot);
    else pivot.set((local.min.x + local.max.x) * 0.5, local.min.y, (local.min.z + local.max.z) * 0.5);
    const kartBox = boundsInFrame(node, frame, new THREE.Box3());
    const radius = kartBox.isEmpty() ? 0.2 : Math.max(0.05, (kartBox.max.y - kartBox.min.y) * 0.5);
    return {
      node,
      restPos: node.position.clone(),
      restQuat: node.quaternion.clone(),
      pivot,
      ax,
      ay,
      az,
      perMetre: sY > 1e-6 ? 1 / sY : 1,
      radius,
      front,
    };
  }

  private bindNodes(frame: THREE.Object3D): void {
    this.wheels.length = 0;
    this.driver = this.head = this.steering = null;
    if (!this.rigged) return;
    const n = this.nodes;
    const wheelDefs: Array<[THREE.Object3D | undefined, boolean]> = [
      [n.wheel_fl, true],
      [n.wheel_fr, true],
      [n.wheel_rl, false],
      [n.wheel_rr, false],
    ];
    for (const [node, front] of wheelDefs) if (node) this.wheels.push(this.makeNodeRig(node, frame, 'center', front));
    if (n.driver) this.driver = this.makeNodeRig(n.driver, frame, 'base', false);
    if (n.head) this.head = this.makeNodeRig(n.head, frame, 'base', false);
    if (n.steering_wheel) this.steering = this.makeNodeRig(n.steering_wheel, frame, 'center', false);
  }

  private nodeInKart(node: THREE.Object3D | undefined, frame: THREE.Object3D, contact: boolean, out: THREE.Vector3): boolean {
    if (!node) return false;
    const b = boundsInFrame(node, frame, _box);
    if (b.isEmpty()) {
      // Empty marker node: its origin is the anchor
      out.setFromMatrixPosition(matrixToAncestor(node, frame, _m4a));
    } else if (contact) {
      // Tyre contact patch: bottom centre
      out.set((b.min.x + b.max.x) * 0.5, b.min.y, (b.min.z + b.max.z) * 0.5);
    } else {
      // Pipe mesh: rear-most tip (exporters often leave mesh origins at the scene origin)
      out.set((b.min.x + b.max.x) * 0.5, (b.min.y + b.max.y) * 0.5, b.min.z);
    }
    return true;
  }

  /** Exhaust + rear tyre anchors: Mode B nodes, else manifest offsets, else the procedural chassis. */
  private resolveAnchors(frame: THREE.Object3D, fallback: KartFxAnchors): void {
    const a = this.anchors as unknown as MutableAnchors;
    a.exhaustDir[0] = fallback.exhaustDir[0];
    a.exhaustDir[1] = fallback.exhaustDir[1];
    a.exhaustDir[2] = fallback.exhaustDir[2];
    a.exhaustStyle = fallback.exhaustStyle;
    a.exhaustCount = fallback.exhaustCount;
    a.plumeWidth = fallback.plumeWidth;
    a.exhausts.set(fallback.exhausts);
    a.rearWheel.set(fallback.rearWheel);
    const n = this.nodes;
    const p = _v2;
    // Kart frame x is LEFT; anchors use +x = right.
    const hasR = this.nodeInKart(n.exhaust_r, frame, false, p);
    const ex = hasR ? p.clone() : this.nodeInKart(n.exhaust_l, frame, false, p) ? p.clone() : null;
    if (ex) {
      const both = !!(n.exhaust_l && n.exhaust_r);
      a.exhaustCount = both ? 2 : 1;
      a.exhaustStyle = both ? 'twin' : 'single';
      a.exhaustDir.set([0, 0.06, -0.998]);
      a.plumeWidth = 1;
      const xr = both ? Math.abs(ex.x) : -ex.x;
      a.exhausts.set([xr, ex.y, ex.z, -xr, ex.y, ex.z]);
    } else if (this.entry.exhaustOffsets && this.entry.exhaustOffsets.length) {
      const list = this.entry.exhaustOffsets;
      const twin = list.length > 1;
      const e = twin ? (list[0][0] >= list[1][0] ? list[0] : list[1]) : list[0];
      const xr = twin ? Math.abs(e[0]) : e[0];
      a.exhaustCount = twin ? 2 : 1;
      a.exhaustStyle = twin ? 'twin' : 'single';
      a.exhaustDir.set([0, 0.06, -0.998]);
      a.plumeWidth = 1;
      a.exhausts.set([xr, e[1], e[2], -xr, e[1], e[2]]);
    }
    if (this.nodeInKart(n.wheel_rr ?? n.wheel_rl, frame, true, p)) {
      a.rearWheel.set([Math.abs(p.x), Math.max(0, p.y) + 0.04, p.z]);
    } else if (this.entry.rearTireOffsets) {
      const r = this.entry.rearTireOffsets;
      a.rearWheel.set([Math.abs(r[0]), r[1], r[2]]);
    }
  }

  private static poseNode(r: HeroNodeRig, q: THREE.Quaternion, liftMetres: number): void {
    r.node.quaternion.multiplyQuaternions(q, r.restQuat);
    _v.subVectors(r.restPos, r.pivot).applyQuaternion(q).add(r.pivot);
    if (liftMetres !== 0) _v.addScaledVector(r.ay, liftMetres * r.perMetre);
    r.node.position.copy(_v);
  }

  /** Mode B: live wheel steer + spin, steering wheel, driver lean / crouch / fist-pump, head apex look. */
  poseNodes(p: HeroPoseInput): void {
    if (!this.rigged) return;
    const dt = p.dt;
    let rF = 0.2;
    let rR = 0.2;
    for (const w of this.wheels) {
      if (w.front) rF = w.radius;
      else rR = w.radius;
    }
    const rateF = Math.max(-MAX_HERO_SPIN, Math.min(MAX_HERO_SPIN, p.forwardSpeed / rF));
    const rateR = p.burnoutRate > 0 ? p.burnoutRate : Math.max(-MAX_HERO_SPIN, Math.min(MAX_HERO_SPIN, p.forwardSpeed / rR));
    this.spinF = (this.spinF + rateF * dt) % (Math.PI * 2);
    this.spinR = (this.spinR + rateR * dt) % (Math.PI * 2);
    for (const w of this.wheels) {
      // spin about the axle first, then steer about kart up (+steer = right = -yaw)
      _q2.setFromAxisAngle(w.ax, w.front ? this.spinF : this.spinR);
      if (w.front) _q.setFromAxisAngle(w.ay, -p.wheelSteer).multiply(_q2);
      else _q.copy(_q2);
      HeroKartRig.poseNode(w, _q, 0);
    }
    if (this.steering) {
      _q.setFromAxisAngle(this.steering.az, p.wheelTurn);
      HeroKartRig.poseNode(this.steering, _q, 0);
    }
    if (this.driver) {
      const d = this.driver;
      const flail = p.flail;
      const lean = p.bank * 0.55 + Math.sin(p.t * 15) * 0.28 * flail - p.punch * 0.08;
      const pitch = p.crouch * 0.32 - p.fist * 0.2 + Math.sin(p.t * 17) * 0.12 * flail;
      const twist = Math.sin(p.t * 11) * 0.3 * flail + p.punch * 0.16 + Math.sin(p.t * 9) * 0.05 * p.wave;
      _q.setFromAxisAngle(d.az, lean);
      _q2.setFromAxisAngle(d.ax, pitch);
      _q.multiply(_q2);
      _q2.setFromAxisAngle(d.ay, -twist);
      _q.multiply(_q2);
      const lift = p.fist * 0.07 + p.punch * 0.04 + Math.abs(Math.sin(p.t * 8)) * 0.04 * p.wave;
      HeroKartRig.poseNode(d, _q, lift);
    }
    if (this.head) {
      const h = this.head;
      _q.setFromAxisAngle(h.ay, -p.look);
      _q2.setFromAxisAngle(h.ax, p.crouch * 0.2 - p.fist * 0.22 + Math.sin(p.t * 17) * 0.1 * p.flail);
      _q.multiply(_q2);
      HeroKartRig.poseNode(h, _q, 0);
    }
  }

  /** Golden Invincibility swap (per-slot clones only; base materials restored exactly). */
  setGolden(on: boolean): void {
    if (on === this.golden) return;
    this.golden = on;
    if (on && !this.goldMats) {
      const map = new Map<THREE.Material, THREE.MeshPhysicalMaterial>();
      for (const own of this.owned) {
        const g = createHeroGoldenMaterial(own);
        map.set(own, g);
        this.ownedGold.push(g);
      }
      this.goldMats = this.baseMats.map((m) =>
        Array.isArray(m) ? m.map((x) => map.get(x) ?? x) : (map.get(m) ?? m)
      );
    }
    const src = on && this.goldMats ? this.goldMats : this.baseMats;
    for (let i = 0; i < this.meshes.length; i++) this.meshes[i].material = src[i];
  }

  /** Per-frame emissive: gold shimmer, drift / boost / trick aura, hit flash (no allocations). */
  updateMaterials(t: number, auraColor: THREE.Color, auraMix: number, flash: number): void {
    if (this.golden) {
      for (let i = 0; i < this.ownedGold.length; i++) {
        const g = this.ownedGold[i];
        g.emissiveIntensity = 0.22 + 0.3 * Math.max(0, Math.sin(t * 13 + i * 0.9)) + flash * 0.8;
      }
      return;
    }
    const a = Math.min(0.85, auraMix) * 0.55;
    for (let i = 0; i < this.owned.length; i++) {
      const m = this.owned[i];
      const b = this.baseEmissive[i];
      m.emissive.setRGB(
        Math.min(1, b.r + auraColor.r * a + flash * 0.85),
        Math.min(1, b.g + auraColor.g * a + flash * 0.83),
        Math.min(1, b.b + auraColor.b * a + flash * 0.78)
      );
    }
  }

  /** Swaps the studio env (e.g. first renderer attach) without touching shared tier materials. */
  setEnvMap(env: THREE.Texture | null): void {
    for (const m of this.owned) {
      if (m.envMap !== env) {
        m.envMap = env;
        m.needsUpdate = true;
      }
    }
    for (const m of this.ownedGold) {
      if (m.envMap !== env) {
        m.envMap = env;
        m.needsUpdate = true;
      }
    }
  }

  /** Detaches the instance and frees per-slot materials (shared geometry/textures stay cached). */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.instance.removeFromParent();
    for (let i = 0; i < this.meshes.length; i++) this.meshes[i].material = this.baseMats[i];
    for (const m of this.owned) m.dispose();
    for (const m of this.ownedGold) m.dispose();
    this.owned.length = 0;
    this.ownedGold.length = 0;
    this.goldMats = null;
  }
}
