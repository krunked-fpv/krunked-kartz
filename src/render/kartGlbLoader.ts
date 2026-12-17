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
//  - Every tier is shaded with smooth studio PBR at full dynamic range (the
//    embedded 1024 px textures already carry the inked lines): a kart-only
//    studio light rig + PMREM reflections, a subtle era-tinted grazing rim
//    sheen, and no outline shell (one draw per sculpted mesh).
//  - Albedo textures are served sRGB, trilinear and up to 16x anisotropic.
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
import type { EraId } from '../contracts/index.js';
import type { KartExhaustStyle, KartFxAnchors } from './kartRigBuilder.js';

// ============================================================================
// ERA PALETTES (shared look contract for karts, worlds, VFX, showcases)
// ============================================================================

/** The four race eras plus the neutral showcase studio (Select / Podium / Trophy Room). */
export type HeroCelEra = EraId | 'studio';

/** The one ink colour every world / prop / VFX outline uses (deep navy-violet, never pure black). */
export const CEL_INK_HEX = 0x09080f;

export interface HeroCelPalette {
  /** Fresnel rim on the camera-right side of the silhouette. */
  readonly rimA: number;
  /** Fresnel rim on the camera-left side (two-tone rim = arcade key/kicker pair). */
  readonly rimB: number;
  /** 0..1 era weight of the rim (karts scale it by HERO_RIM_SHEEN_STRENGTH: a subtle sheen). */
  readonly rimStrength: number;
  /** Lit band tint (multiplied into the albedo, kept near white so textures stay saturated). */
  readonly lit: number;
  /** Shadow band tint (cool / warm per era, mixed lightly into the shaded albedo). */
  readonly shade: number;
}

export const HERO_CEL_PALETTES: Readonly<Record<HeroCelEra, HeroCelPalette>> = Object.freeze({
  // Electric cyan / magenta vector glow
  vr: { rimA: 0x19e6ff, rimB: 0xff3df0, rimStrength: 0.95, lit: 0xf2f6ff, shade: 0x1b1450 },
  // Sunlit warm gold
  super16: { rimA: 0xffd257, rimB: 0xffb37a, rimStrength: 0.8, lit: 0xfff6dc, shade: 0x26205c },
  // Hot sunset amber with a pink kicker
  advance: { rimA: 0xff9a3c, rimB: 0xff4f7b, rimStrength: 0.88, lit: 0xffeed2, shade: 0x3a1a52 },
  // Crisp stadium-sky floodlight
  ultra64: { rimA: 0x8fd8ff, rimB: 0xeaf6ff, rimStrength: 0.82, lit: 0xfbfcff, shade: 0x1c2a5e },
  // Collectible-figure studio: cool key rim + warm kicker
  studio: { rimA: 0x9fe8ff, rimB: 0xffb86b, rimStrength: 0.9, lit: 0xfffaf0, shade: 0x221a52 },
});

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
  m.userData.heroFinish = { tier, rubber, golden: false } satisfies HeroFinishVariant;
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
      // Studio Clearcoat: satin dielectric paint under a restrained coat, so the painted
      // texture (faces, hair, inked lines) reads at full contrast instead of under glare
      m.metalness = Math.min(m.metalness, 0.1);
      m.roughness = Math.min(Math.max(m.roughness, 0.48), 0.62);
      m.clearcoat = Math.min(Math.max(m.clearcoat, 0.4), 0.5);
      m.clearcoatRoughness = 0.16;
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
  g.userData.heroFinish = { ...getHeroFinishVariant(base), golden: true } satisfies HeroFinishVariant;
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

// ============================================================================
// STUDIO FINISH (smooth PBR + kart-only studio light rig + subtle rim sheen)
// ----------------------------------------------------------------------------
// The tier materials are stock MeshPhysicalMaterial and their PBR result is
// left intact: the embedded 1024 px albedo (which already carries the concept
// art's inked lines and painterly shading) is lit smoothly at full dynamic
// range. Four small hooks are injected into the physical fragment shader:
//
//  1. Material guard: painted skin of the merged driver keeps a plain satin
//     finish (tier metal / gold sheen / pearl / clearcoat stay on the kart), and
//     near-black texels (tyres, roll cage, inked lines) stay matte rubber.
//  2. Studio rig: the scene's lights are tuned for the banded cel worlds (and
//     are cyan / gold in the showrooms), so karts drop them and are lit by a
//     fixed camera-relative key + fill + ambient through three's own BRDF,
//     plus the PMREM studio environment (diffuse IBL + reflections).
//  3. Rim sheen: a narrow grazing Fresnel lobe at ~20-25 % strength, tinted by
//     the active era, added on top of the finished colour. It lifts the
//     silhouette off dark roads and fades to a faint neutral edge on rubber.
//  4. Feedback: smooth Golden Invincibility shimmer, additive drift / boost /
//     slipstream / trick rim glow, and the hit / invulnerability flash.
// ============================================================================

/** Which finish variant a hero material compiles (stored in `material.userData.heroFinish`, survives clone()). */
export interface HeroFinishVariant {
  tier: HeroKartTier;
  rubber: boolean;
  golden: boolean;
}

/** Era look shared by every hero material of one KartModelManager (uniform objects are shared by reference). */
export interface HeroCelUniforms {
  readonly uCelRimA: { value: THREE.Color };
  readonly uCelRimB: { value: THREE.Color };
  /** x = rim sheen strength, y = time (s), z / w = spare. */
  readonly uCelFx: { value: THREE.Vector4 };
}

/** Per-kart state shared by that rig's materials: drift / boost aura and hit flash. */
export interface HeroCelRigUniforms {
  /** rgb = aura colour (display space, same values the toon rig uses), a = mix. */
  readonly uCelAura: { value: THREE.Vector4 };
  readonly uCelFlash: { value: number };
}

/**
 * Rim sheen strength at the silhouette edge, before the per-era palette weight
 * (`rimStrength`, 0.8-0.95): every era lands between 20 % and 24 %.
 */
export const HERO_RIM_SHEEN_STRENGTH = 0.25;
/** Fresnel exponent of the rim sheen: a narrow grazing lobe (45 deg faces get < 1 %). */
export const HERO_RIM_SHEEN_POWER = 4;

/**
 * Per-pixel "black rubber" mask of the merged AI-gen meshes (they have no tyre
 * material): linear-albedo luma below LUMA and channel spread below CHROMA.
 * The chroma gate keeps dark *coloured* paint (deep purple, navy, maroon) out
 * of the mask, so it keeps its tier clearcoat / specular.
 */
export const HERO_DARK_LUMA: readonly [number, number] = [0.018, 0.085];
export const HERO_DARK_CHROMA: readonly [number, number] = [0.02, 0.08];
/** Share of the drift / boost / slipstream aura colour that still lands on black rubber. */
export const HERO_AURA_DARK_KEEP = 0.15;

function smoothstep01(lo: number, hi: number, x: number): number {
  const k = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return k * k * (3 - 2 * k);
}

/** CPU mirror of the shader's `heroDark` (linear RGB albedo in, 0..1 rubber weight out). */
export function heroDarkMask(r: number, g: number, b: number): number {
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  return (
    (1 - smoothstep01(HERO_DARK_LUMA[0], HERO_DARK_LUMA[1], lum)) *
    (1 - smoothstep01(HERO_DARK_CHROMA[0], HERO_DARK_CHROMA[1], chroma))
  );
}

export function setHeroCelEra(u: HeroCelUniforms, era: HeroCelEra): void {
  const p = HERO_CEL_PALETTES[era] ?? HERO_CEL_PALETTES.studio;
  u.uCelRimA.value.setHex(p.rimA);
  u.uCelRimB.value.setHex(p.rimB);
  u.uCelFx.value.x = HERO_RIM_SHEEN_STRENGTH * p.rimStrength;
}

export function createHeroCelUniforms(era: HeroCelEra = 'studio'): HeroCelUniforms {
  const u: HeroCelUniforms = {
    uCelRimA: { value: new THREE.Color() },
    uCelRimB: { value: new THREE.Color() },
    uCelFx: { value: new THREE.Vector4(HERO_RIM_SHEEN_STRENGTH, 0, 0, 0) },
  };
  setHeroCelEra(u, era);
  return u;
}

export function createHeroCelRigUniforms(): HeroCelRigUniforms {
  return { uCelAura: { value: new THREE.Vector4(0, 0, 0, 0) }, uCelFlash: { value: 0 } };
}

export function getHeroFinishVariant(mat: THREE.Material): HeroFinishVariant {
  const v = (mat.userData as { heroFinish?: Partial<HeroFinishVariant> }).heroFinish;
  const tier = v && (v.tier === 1 || v.tier === 2) ? v.tier : 0;
  return { tier, rubber: !!(v && v.rubber), golden: !!(v && v.golden) };
}

const STUDIO_PARS_FRAG = /* glsl */ `
uniform vec3 uCelRimA;
uniform vec3 uCelRimB;
uniform vec4 uCelFx;
uniform vec4 uCelAura;
uniform float uCelFlash;
const vec3 HERO_LUMA = vec3( 0.2126, 0.7152, 0.0722 );
const vec3 HERO_KEY_DIR = vec3( -0.4161, 0.7925, 0.4458 );
const vec3 HERO_FILL_DIR = vec3( 0.6218, 0.1805, 0.7621 );
`;

/**
 * Runs right after the PhysicalMaterial struct is filled (before any lighting).
 * `diffuseColor` is the linear albedo (texture x colour).
 */
const STUDIO_MATERIAL_FRAG = /* glsl */ `
float heroSkin = 0.0;
float heroDark = 0.0;
#if ! defined( HERO_GOLDEN )
{
  vec3 heroAlbedo = diffuseColor.rgb;
  float heroLum = dot( heroAlbedo, HERO_LUMA );
  #if ! defined( HERO_RUBBER )
    // Painted skin / cloth of the merged driver: tier finishes belong on the kart, not the face
    float heroGR = heroAlbedo.g / max( heroAlbedo.r, 1e-4 );
    float heroBR = heroAlbedo.b / max( heroAlbedo.r, 1e-4 );
    heroSkin = smoothstep( 0.36, 0.44, heroGR ) * ( 1.0 - smoothstep( 0.68, 0.78, heroGR ) )
      * smoothstep( 0.14, 0.2, heroBR ) * ( 1.0 - smoothstep( 0.5, 0.6, heroBR ) )
      * smoothstep( 0.1, 0.18, heroLum );
    material.diffuseColor = mix( material.diffuseColor, heroAlbedo, heroSkin );
    material.specularColor = mix( material.specularColor, vec3( 0.04 ), heroSkin );
    material.roughness = mix( material.roughness, max( material.roughness, 0.62 ), heroSkin );
    #ifdef USE_SHEEN
      material.sheenColor *= 1.0 - heroSkin;
    #endif
    #ifdef USE_IRIDESCENCE
      material.iridescence *= 1.0 - heroSkin;
    #endif
  #endif
  // Near-black neutral paint (tyres, roll cage, inked lines of a merged mesh) stays matte: no
  // gloss streaks. Dark but coloured paint is not rubber and keeps its finish (chroma gate).
  float heroChroma = max( heroAlbedo.r, max( heroAlbedo.g, heroAlbedo.b ) ) - min( heroAlbedo.r, min( heroAlbedo.g, heroAlbedo.b ) );
  heroDark = ( 1.0 - smoothstep( HERO_DARK_LUMA_LO, HERO_DARK_LUMA_HI, heroLum ) ) * ( 1.0 - smoothstep( HERO_DARK_CHROMA_LO, HERO_DARK_CHROMA_HI, heroChroma ) );
  material.roughness = mix( material.roughness, max( material.roughness, 0.86 ), heroDark );
  material.specularColor *= 1.0 - 0.7 * heroDark;
  #ifdef USE_SHEEN
    material.sheenColor *= 1.0 - 0.7 * heroDark;
  #endif
  #ifdef USE_CLEARCOAT
    material.clearcoat *= ( 1.0 - 0.6 * heroSkin ) * ( 1.0 - 0.85 * heroDark );
  #endif
}
#endif
`;

/** Runs after <lights_fragment_begin>: swaps the scene's lights for the kart-only studio rig. */
const STUDIO_LIGHTS_FRAG = /* glsl */ `
{
  reflectedLight.directDiffuse = vec3( 0.0 );
  reflectedLight.directSpecular = vec3( 0.0 );
  #ifdef USE_CLEARCOAT
    clearcoatSpecularDirect = vec3( 0.0 );
  #endif
  #ifdef USE_SHEEN
    sheenSpecularDirect = vec3( 0.0 );
  #endif
  irradiance = vec3( HERO_STUDIO_AMBIENT );
  // Camera-relative softbox key (upper left) + cool fill (right): the kart reads the same
  // from the chase camera, the mirror, the Character Select turntable and the showrooms
  IncidentLight heroLight;
  heroLight.visible = true;
  heroLight.direction = HERO_KEY_DIR;
  heroLight.color = vec3( 1.0, 0.972, 0.93 ) * HERO_STUDIO_KEY;
  RE_Direct( heroLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  heroLight.direction = HERO_FILL_DIR;
  heroLight.color = vec3( 0.87, 0.93, 1.0 ) * HERO_STUDIO_FILL;
  RE_Direct( heroLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
}
`;

/**
 * Runs with the finished PBR `outgoingLight` in scope (linear working space;
 * three converts to sRGB afterwards). Everything here is additive except the
 * hit flash: the shaded texture underneath is never re-authored.
 */
const STUDIO_FINISH_FRAG = /* glsl */ `
{
  vec3 heroN = normal;
  vec3 heroV = normalize( vViewPosition );
  vec3 heroP = - vViewPosition;
  float heroFres = 1.0 - saturate( dot( heroN, heroV ) );

  // ---- soft highlight shoulder: white paint keeps its shading instead of clipping flat
  // (identity below 0.8, eases toward ~1.15; there is no tone mapping after this)
  float heroPeak = max( outgoingLight.r, max( outgoingLight.g, outgoingLight.b ) );
  float heroOver = max( heroPeak - 0.8, 0.0 );
  outgoingLight *= ( 0.8 + heroOver / ( 1.0 + heroOver / 0.35 ) ) / max( heroPeak, 0.8 );

  // ---- subtle grazing rim sheen (era tinted, kept off the grounded underside)
  float heroRim = pow( heroFres, HERO_RIM_POWER ) * smoothstep( -0.62, -0.2, dot( heroN, HERO_KEY_DIR ) );
  vec3 heroRimCol = mix( uCelRimB, uCelRimA, smoothstep( -0.3, 0.3, heroN.x ) );
  heroRimCol = mix( vec3( dot( heroRimCol, HERO_LUMA ) ), heroRimCol, HERO_RIM_SAT );
  #if HERO_TIER == 2
    // Gold-Trim: the edge light turns gold on the kart and stays neutral (and weaker) on skin
    heroRimCol = mix( heroRimCol, vec3( 1.0, 0.56, 0.085 ), 0.85 * ( 1.0 - heroSkin ) );
    heroRim *= 1.0 - 0.5 * heroSkin;
  #endif
  // Black rubber / dark paint: a faint neutral edge, never an era-coloured one
  heroRimCol = mix( heroRimCol, vec3( dot( heroRimCol, HERO_LUMA ) ), 0.9 * heroDark );
  heroRim *= 1.0 - 0.3 * heroDark;
  outgoingLight += heroRimCol * ( heroRim * uCelFx.x * HERO_RIM_GAIN );

  #ifdef HERO_GOLDEN
  {
    // Golden Invincibility: smooth travelling shimmer + sparkle sweep over the metallic gold
    float heroWave = 0.5 + 0.5 * sin( uCelFx.y * 13.0 + heroP.y * 5.0 - heroP.x * 3.0 );
    float heroSweep = pow( 0.5 + 0.5 * sin( ( heroP.x - heroP.y ) * 4.4 + uCelFx.y * 5.2 ), 14.0 );
    float heroBody = 0.3 + 0.7 * sqrt( saturate( dot( diffuseColor.rgb, HERO_LUMA ) ) );
    outgoingLight += vec3( 1.0, 0.58, 0.05 ) * heroBody * ( 0.16 + 0.2 * heroWave ) + vec3( 1.0, 0.9, 0.5 ) * ( heroSweep * 0.28 );
  }
  #endif

  if ( uCelAura.a > 0.01 ) {
    // Drift tier / boost / slipstream / trick: additive edge glow in the stage colour,
    // held off black rubber so tyres never pick up a blue / magenta cast
    vec3 heroAuraCol = uCelAura.rgb * uCelAura.rgb;
    float heroPulse = 0.85 + 0.15 * sin( uCelFx.y * 24.0 );
    outgoingLight += heroAuraCol * ( ( pow( heroFres, 2.5 ) * HERO_AURA_RIM * heroPulse + HERO_AURA_GLOW ) * uCelAura.a * mix( 1.0, HERO_AURA_DARK_KEEP, heroDark ) );
  }
  outgoingLight = mix( outgoingLight, vec3( 1.0, 0.955, 0.83 ), saturate( uCelFlash ) );
}
`;

const STUDIO_COMMON_CHUNK = '#include <common>';
const STUDIO_MATERIAL_CHUNK = '#include <lights_physical_fragment>';
const STUDIO_LIGHTS_CHUNK = '#include <lights_fragment_begin>';
const STUDIO_OUTPUT_CHUNK = '#include <opaque_fragment>';

/** Studio rig levels (three.js light units: a lit face shows albedo x level / pi). */
const STUDIO_KEY = 1.6;
const STUDIO_FILL = 0.45;
const STUDIO_AMBIENT = 0.4;

function studioDefines(v: HeroFinishVariant): string {
  // [rim gain, rim saturation, aura rim, aura glow]
  const p = v.rubber
    ? [0.4, 0.15, 0.25, 0.02]
    : v.golden
      ? [0.5, 0.5, 0.6, 0.07]
      : v.tier === 1
        ? [1, 0.7, 0.6, 0.07]
        : v.tier === 2
          ? [1.5, 0.8, 0.6, 0.07]
          : [1, 0.8, 0.6, 0.07];
  const f = (n: number): string => n.toFixed(4);
  return [
    `#define HERO_TIER ${v.tier}`,
    v.rubber ? '#define HERO_RUBBER' : '',
    v.golden ? '#define HERO_GOLDEN' : '',
    `#define HERO_STUDIO_KEY ${f(STUDIO_KEY)}`,
    `#define HERO_STUDIO_FILL ${f(STUDIO_FILL)}`,
    `#define HERO_STUDIO_AMBIENT ${f(STUDIO_AMBIENT)}`,
    `#define HERO_RIM_POWER ${f(HERO_RIM_SHEEN_POWER)}`,
    `#define HERO_RIM_GAIN ${f(p[0])}`,
    `#define HERO_RIM_SAT ${f(p[1])}`,
    `#define HERO_AURA_RIM ${f(p[2])}`,
    `#define HERO_AURA_GLOW ${f(p[3])}`,
    `#define HERO_AURA_DARK_KEEP ${f(HERO_AURA_DARK_KEEP)}`,
    `#define HERO_DARK_LUMA_LO ${f(HERO_DARK_LUMA[0])}`,
    `#define HERO_DARK_LUMA_HI ${f(HERO_DARK_LUMA[1])}`,
    `#define HERO_DARK_CHROMA_LO ${f(HERO_DARK_CHROMA[0])}`,
    `#define HERO_DARK_CHROMA_HI ${f(HERO_DARK_CHROMA[1])}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/** Pure string transform of the stock physical fragment shader (unit-testable without WebGL). */
export function injectHeroStudioFragment(fragmentShader: string, variant: HeroFinishVariant): string {
  for (const chunk of [STUDIO_COMMON_CHUNK, STUDIO_MATERIAL_CHUNK, STUDIO_LIGHTS_CHUNK, STUDIO_OUTPUT_CHUNK]) {
    if (!fragmentShader.includes(chunk)) return fragmentShader;
  }
  return fragmentShader
    .replace(STUDIO_COMMON_CHUNK, `${STUDIO_COMMON_CHUNK}\n${studioDefines(variant)}\n${STUDIO_PARS_FRAG}`)
    .replace(STUDIO_MATERIAL_CHUNK, `${STUDIO_MATERIAL_CHUNK}\n${STUDIO_MATERIAL_FRAG}`)
    .replace(STUDIO_LIGHTS_CHUNK, `${STUDIO_LIGHTS_CHUNK}\n${STUDIO_LIGHTS_FRAG}`)
    .replace(STUDIO_OUTPUT_CHUNK, `${STUDIO_FINISH_FRAG}\n${STUDIO_OUTPUT_CHUNK}`);
}

export function heroStudioProgramKey(variant: HeroFinishVariant): string {
  return `krunked-hero-studio/1:${variant.tier}:${variant.rubber ? 1 : 0}:${variant.golden ? 1 : 0}`;
}

/**
 * Installs the studio finish hook on one material. `clone()` drops
 * `onBeforeCompile`, so every per-slot / golden clone calls this again (the
 * variant rides along in `userData.heroFinish`); materials with the same
 * variant share one GPU program.
 */
export function installHeroStudioShader(
  mat: THREE.MeshPhysicalMaterial,
  shared: HeroCelUniforms,
  rig: HeroCelRigUniforms
): void {
  const variant = getHeroFinishVariant(mat);
  const key = heroStudioProgramKey(variant);
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCelRimA = shared.uCelRimA;
    shader.uniforms.uCelRimB = shared.uCelRimB;
    shader.uniforms.uCelFx = shared.uCelFx;
    shader.uniforms.uCelAura = rig.uCelAura;
    shader.uniforms.uCelFlash = rig.uCelFlash;
    shader.fragmentShader = injectHeroStudioFragment(shader.fragmentShader, variant);
  };
  mat.needsUpdate = true;
}

// ============================================================================
// TEXTURE CLARITY (embedded 1024 px albedo: sRGB, trilinear, anisotropic)
// ============================================================================

/** Anisotropic filtering cap for hero textures (clamped to what the GPU offers). */
export const HERO_MAX_ANISOTROPY = 16;

let heroTextureAnisotropy = 1;

/** `Math.min(16, renderer.capabilities.getMaxAnisotropy())`, tolerant of missing / broken contexts. */
export function resolveHeroAnisotropy(
  renderer: { capabilities: { getMaxAnisotropy(): number } } | null | undefined
): number {
  let max = 1;
  try {
    max = renderer ? renderer.capabilities.getMaxAnisotropy() : 1;
  } catch {
    max = 1;
  }
  return Number.isFinite(max) ? Math.max(1, Math.min(HERO_MAX_ANISOTROPY, Math.floor(max))) : 1;
}

/** Anisotropy level applied to hero textures on their next bind (1 until a renderer is known). */
export function setHeroTextureAnisotropy(level: number): void {
  heroTextureAnisotropy = Number.isFinite(level) ? Math.max(1, Math.min(HERO_MAX_ANISOTROPY, Math.floor(level))) : 1;
}

export function getHeroTextureAnisotropy(): number {
  return heroTextureAnisotropy;
}

/**
 * Crisp sampling for one hero texture: trilinear mipmaps + anisotropy (the
 * chase camera sees most of the kart at a grazing angle), and sRGB decoding
 * for colour maps. Returns true (and flags one re-upload) only if anything
 * actually changed, so steady re-binds cost nothing.
 */
export function prepareHeroTexture(tex: THREE.Texture, color: boolean, anisotropy: number): boolean {
  let changed = false;
  if (color && tex.colorSpace !== THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
    changed = true;
  }
  const ownMips = (tex as THREE.CompressedTexture).isCompressedTexture === true || (tex.mipmaps?.length ?? 0) > 0;
  if (!ownMips && !tex.generateMipmaps) {
    tex.generateMipmaps = true;
    changed = true;
  }
  if (tex.minFilter !== THREE.LinearMipmapLinearFilter) {
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    changed = true;
  }
  if (tex.magFilter !== THREE.LinearFilter) {
    tex.magFilter = THREE.LinearFilter;
    changed = true;
  }
  const level = Math.max(1, Math.min(HERO_MAX_ANISOTROPY, Math.floor(anisotropy) || 1));
  if (tex.anisotropy !== level) {
    tex.anisotropy = level;
    changed = true;
  }
  if (changed) tex.needsUpdate = true;
  return changed;
}

const HERO_COLOR_MAP_KEYS: ReadonlySet<string> = new Set(['map', 'emissiveMap', 'sheenColorMap', 'specularColorMap']);

/** Applies `prepareHeroTexture` to every texture slot of a hero material (the shared studio env excluded). */
function prepareHeroMaterialTextures(mat: THREE.Material, anisotropy: number): void {
  const rec = mat as unknown as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (key === 'envMap') continue;
    const v = rec[key] as THREE.Texture | null;
    if (v && (v as THREE.Texture).isTexture) prepareHeroTexture(v, HERO_COLOR_MAP_KEYS.has(key), anisotropy);
  }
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
  // Every hero surface attaches its renderer through here before binding: note what the GPU
  // offers so hero albedo is sampled at min(16, max) anisotropy from the first bind on
  const anisotropy = resolveHeroAnisotropy(renderer);
  if (anisotropy > heroTextureAnisotropy) heroTextureAnisotropy = anisotropy;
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
    // Crisp sampling before the first upload (colour space, trilinear mips, known anisotropy)
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of list) if (m) prepareHeroMaterialTextures(m, heroTextureAnisotropy);
    });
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
  private readonly celRig: HeroCelRigUniforms = createHeroCelRigUniforms();
  private spinF = 0;
  private spinR = 0;
  private disposed = false;

  constructor(
    readonly asset: HeroKartAsset,
    readonly tier: HeroKartTier,
    lib: HeroKartLibrary,
    envMap: THREE.Texture | null,
    /** Studio env strength for this surface (<1 where the scene already has its own lights). */
    private readonly envScale = 1,
    /** Era rim sheen tints shared by every rig of the owning manager. */
    private readonly cel: HeroCelUniforms = createHeroCelUniforms()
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
          installHeroStudioShader(own, this.cel, this.celRig);
          perSlot.set(shared, own);
          this.owned.push(own);
        }
        return own;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(map) : map(mesh.material);
      this.meshes.push(mesh);
      this.baseMats.push(mesh.material);
    });
    this.syncTextureQuality();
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
        installHeroStudioShader(g, this.cel, this.celRig);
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

  /**
   * Per-frame look state (no allocations): drift / boost / trick aura + hit flash
   * go to this rig's shader uniforms, and the golden clones keep their emissive shimmer.
   */
  updateMaterials(t: number, auraColor: THREE.Color, auraMix: number, flash: number): void {
    const mix = Math.max(0, Math.min(0.92, auraMix));
    this.celRig.uCelAura.value.set(auraColor.r, auraColor.g, auraColor.b, mix);
    this.celRig.uCelFlash.value = flash;
    if (this.golden) {
      for (let i = 0; i < this.ownedGold.length; i++) {
        const g = this.ownedGold[i];
        g.emissiveIntensity = 0.22 + 0.3 * Math.max(0, Math.sin(t * 13 + i * 0.9)) + flash * 0.8;
      }
    }
  }

  /**
   * Kept for the rig manager's per-viewport outline pass (it still weights the
   * procedural toon rigs' outlines). Hero karts no longer carry an ink shell:
   * their silhouette comes from the sculpt, the texture's own inked lines and
   * the rim sheen, so there is nothing to scale or cull here.
   */
  setInkView(_scale: number, _visible: boolean): void {}

  /** Applies the current anisotropy level to this rig's (shared) textures; re-uploads only on change. */
  private syncTextureQuality(): void {
    for (const m of this.owned) prepareHeroMaterialTextures(m, heroTextureAnisotropy);
  }

  /** Swaps the studio env (e.g. first renderer attach) without touching shared tier materials. */
  setEnvMap(env: THREE.Texture | null): void {
    // A renderer attaching late is also the first time its anisotropy limit is known
    this.syncTextureQuality();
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
