import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHARACTERS, TRACKS } from '../src/data/index.js';
import { GroundType, compileTrackSpline, getTasteDisplayName } from '../src/contracts/index.js';
import {
  DRIFT_ROLL_RAD,
  DRIFT_SLIP_MAX_RAD,
  DRIFT_SLIP_MIN_RAD,
  KartModelManager,
  computeDriftSlipTarget,
  getChassisFxAnchors,
  stepDriftSlip,
} from '../src/render/kartModels.js';
import {
  BOOST_STREAK_FLANK_CLEARANCE_M,
  BOOST_STREAK_HALF_WIDTH,
  DRIFT_NEEDLE_MIN_ASPECT,
  DRIFT_NEEDLE_SLIM_HALF_WIDTH,
  DRIFT_POP_FLASH_GROW,
  DRIFT_SPARK_ALT_RGB,
  DRIFT_SPARK_RGB,
  DRIFT_SPARK_SIZES,
  DRIFT_SPARK_TRAIL_M,
  dustTintForSurface,
} from '../src/render/vfxPool.js';
import {
  SPAN_CLEAR_HEIGHT_M,
  computeGantryTowerOffset,
  computeRingGateScale,
  computeSpanClearHalfWidth,
  computeSpanFootOffset,
  getArchLegRadius,
  getArchTubeRadius,
  getRingGateFootOffset,
  getRingGateLegRadius,
  isSpanPlaceable,
  resolveSafeSceneryPlacement,
} from '../src/render/trackMesh.js';
import { createShowcaseKartView } from '../src/render/kartTurntable.js';
import { getKartLook } from '../src/assets/kartArt.js';
import {
  CEL_INK_HEX,
  DEFAULT_HERO_ENTRY,
  HERO_CEL_PALETTES,
  HERO_KART_SLUGS,
  HERO_AURA_DARK_KEEP,
  HERO_DARK_CHROMA,
  HERO_DARK_LUMA,
  HERO_RIM_SHEEN_POWER,
  HERO_RIM_SHEEN_STRENGTH,
  HeroKartLibrary,
  HeroKartRig,
  buildStudioEnvironmentScene,
  computeHeroNormalization,
  createHeroCelRigUniforms,
  createHeroCelUniforms,
  createHeroGoldenMaterial,
  createHeroTierMaterial,
  detectHeroRigMode,
  findHeroRigNodes,
  formatHeroManifestEntry,
  getHeroFinishVariant,
  getHeroTextureAnisotropy,
  heroSlugForSlot,
  heroDarkMask,
  heroStudioProgramKey,
  heroTierForSlot,
  injectHeroStudioFragment,
  installHeroStudioShader,
  parseHeroKartEntry,
  parseHeroKartManifest,
  prepareHeroTexture,
  resolveHeroAnisotropy,
  setHeroTextureAnisotropy,
  type HeroKartAsset,
} from '../src/render/kartGlbLoader.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const flush = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};

function box(name: string, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.name = name;
  m.position.set(x, y, z);
  return m;
}

/** Merged AI-gen style kart: one body mesh, origin off-centre, floating above y = 0. */
function mergedKart(map: THREE.Texture | null = null): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Meshy_kart';
  const paint = new THREE.MeshStandardMaterial({ name: 'paint', color: 0x3366cc, roughness: 0.9, map });
  g.add(box('body', 1.2, 0.8, 2.4, 0.3, 1.4, -0.5, paint));
  return g;
}

/** Split-node rigged kart (Mode B), authored facing +Z (right = -X). */
function riggedKart(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'kart_root';
  const paint = new THREE.MeshStandardMaterial({ name: 'paint', color: 0xcc2233 });
  const tire = new THREE.MeshStandardMaterial({ name: 'tire_rubber', color: 0x111111 });
  g.add(box('chassis', 1.2, 0.4, 2.0, 0, 0.45, 0, paint));
  g.add(box('wheel_fl', 0.25, 0.5, 0.5, 0.7, 0.25, 0.7, tire));
  g.add(box('wheel_fr', 0.25, 0.5, 0.5, -0.7, 0.25, 0.7, tire));
  g.add(box('wheel_rl', 0.25, 0.5, 0.5, 0.7, 0.25, -0.7, tire));
  g.add(box('wheel_rr', 0.25, 0.5, 0.5, -0.7, 0.25, -0.7, tire));
  const wheel = box('steering_wheel', 0.3, 0.3, 0.05, 0, 0.9, 0.35, paint);
  g.add(wheel);
  const driver = box('driver', 0.5, 0.6, 0.4, 0, 0.95, -0.1, paint);
  driver.add(box('head', 0.35, 0.35, 0.35, 0, 0.5, 0, paint));
  g.add(driver);
  const exL = new THREE.Object3D();
  exL.name = 'exhaust_l';
  exL.position.set(0.3, 0.5, -1.05);
  const exR = new THREE.Object3D();
  exR.name = 'exhaust_r';
  exR.position.set(-0.3, 0.5, -1.05);
  g.add(exL, exR);
  return g;
}

/** Minimal binary glTF writer: unit cube mesh instanced by named nodes (for the real GLTFLoader path). */
function buildGlb(
  nodes: Array<{ name: string; t: [number, number, number]; s?: [number, number, number]; mesh?: boolean; parent?: number }>
): ArrayBuffer {
  const pos = new Float32Array([
    -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5,
    -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5,
  ]);
  const idx = new Uint16Array([
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5,
  ]);
  const bin = new Uint8Array(pos.byteLength + idx.byteLength + 0);
  bin.set(new Uint8Array(pos.buffer), 0);
  bin.set(new Uint8Array(idx.buffer), pos.byteLength);
  const binPadded = new Uint8Array(Math.ceil(bin.byteLength / 4) * 4);
  binPadded.set(bin);
  const gltfNodes = nodes.map((n) => ({
    name: n.name,
    translation: n.t,
    ...(n.s ? { scale: n.s } : {}),
    ...(n.mesh === false ? {} : { mesh: 0 }),
  })) as Array<Record<string, unknown>>;
  const roots: number[] = [];
  nodes.forEach((n, i) => {
    if (n.parent === undefined) roots.push(i);
    else {
      const p = gltfNodes[n.parent];
      p.children = [...((p.children as number[]) ?? []), i];
    }
  });
  const json = {
    asset: { version: '2.0', generator: 'krunked-test' },
    scene: 0,
    scenes: [{ nodes: roots }],
    nodes: gltfNodes,
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ name: 'paint', pbrMetallicRoughness: { baseColorFactor: [0.8, 0.2, 0.1, 1], metallicFactor: 0, roughnessFactor: 0.8 } }],
    buffers: [{ byteLength: binPadded.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos.byteLength, target: 34962 },
      { buffer: 0, byteOffset: pos.byteLength, byteLength: idx.byteLength, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
      { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' },
    ],
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPadded = new Uint8Array(Math.ceil(jsonBytes.byteLength / 4) * 4).fill(0x20);
  jsonPadded.set(jsonBytes);
  const total = 12 + 8 + jsonPadded.byteLength + 8 + binPadded.byteLength;
  const out = new ArrayBuffer(total);
  const dv = new DataView(out);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonPadded.byteLength, true);
  dv.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(out, 20, jsonPadded.byteLength).set(jsonPadded);
  const o = 20 + jsonPadded.byteLength;
  dv.setUint32(o, binPadded.byteLength, true);
  dv.setUint32(o + 4, 0x004e4942, true);
  new Uint8Array(out, o + 8, binPadded.byteLength).set(binPadded);
  return out;
}

function parseGlb(buf: ArrayBuffer): Promise<THREE.Object3D> {
  return new Promise((resolve, reject) => new GLTFLoader().parse(buf, '', (g) => resolve(g.scene), reject));
}

const char = (slot: number) => CHARACTERS[slot];

function libWith(manifest: unknown, loadModel: (url: string) => Promise<THREE.Object3D>): HeroKartLibrary {
  const lib = new HeroKartLibrary({ autoManifest: false, loadModel });
  lib.setManifest(manifest);
  return lib;
}

async function bindShowcase(mgr: KartModelManager, slotIndexOfChar: number, viewSlot: number, frames = 2) {
  const v = createShowcaseKartView();
  v.slot = v.id = viewSlot;
  const c = char(slotIndexOfChar);
  mgr.poseShowcase(c, v, 0, 0, 1 / 60); // kicks the manifest-listed load
  await flush();
  for (let i = 1; i <= frames; i++) mgr.poseShowcase(c, v, i, i / 60, 1 / 60);
  return v;
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Roster mapping
// ---------------------------------------------------------------------------

describe('hero .glb roster mapping (10 base slugs -> 30 racers)', () => {
  it('maps every racer slot onto its base slug and a 3-tier material variant', () => {
    expect(HERO_KART_SLUGS).toHaveLength(10);
    for (let s = 0; s < 30; s++) {
      const base = getTasteDisplayName(s).split(' ')[0].toLowerCase();
      expect(heroSlugForSlot(s)).toBe(base);
      expect(heroTierForSlot(s)).toBe(Math.floor(s / 10));
      expect(CHARACTERS[s].slotIndex).toBe(s);
    }
    expect(heroSlugForSlot(14)).toBe('d-love'); // "D-Love 2"
    expect(heroTierForSlot(14)).toBe(1);
    expect(heroSlugForSlot(29)).toBe('ozias'); // "Ozias 3"
    expect(heroTierForSlot(29)).toBe(2);
  });

  it('shares one cached asset across slots 1/11/21 with distinct metallic + gold-trim materials', async () => {
    const loadModel = vi.fn(async () => mergedKart());
    const lib = libWith({ karts: { josh: { glb: 'josh.glb' } } }, loadModel);
    const mgr = new KartModelManager({ heroLibrary: lib });
    // poseShowcase shows one slot at a time: pose each racer, then read its binding
    const assets = new Set<HeroKartAsset>();
    for (const [i, slot] of [[0, 1], [10, 2], [20, 3]] as const) {
      await bindShowcase(mgr, i, slot, 1);
      const rig = mgr.getHeroRigForKartIndex(slot)!;
      expect(rig).toBeTruthy();
      expect(rig.tier).toBe(heroTierForSlot(i));
      assets.add(rig.asset);
    }
    expect(loadModel).toHaveBeenCalledTimes(1);
    expect(assets.size).toBe(1);
    const asset = [...assets][0];
    const tiers = new Set([...asset.tierMats.values()].map((m) => m.name.split('#')[1]));
    expect(tiers).toEqual(new Set(['Studio Clearcoat', 'Championship Metallic', 'Gold-Trim']));
    // Shared geometry: every slot instance draws the template's BufferGeometry
    const tplGeo = (asset.template.children[0] as THREE.Mesh).geometry;
    const instGeo = (mgr.getHeroRigForKartIndex(3)!.instance.children[0] as THREE.Mesh).geometry;
    expect(instGeo).toBe(tplGeo);
  });
});

// ---------------------------------------------------------------------------
// Manifest + zero blind fetches
// ---------------------------------------------------------------------------

describe('drop-in manifest', () => {
  it('ships public/models/karts/manifest.json covering all 10 slugs with valid on-disk .glb entries', () => {
    const dir = path.resolve(__dirname, '../public/models/karts');
    const file = path.join(dir, 'manifest.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const m = parseHeroKartManifest(raw);
    expect(Object.keys(raw.karts).sort()).toEqual([...HERO_KART_SLUGS].sort());
    for (const slug of HERO_KART_SLUGS) {
      const glb = m.karts[slug].glb;
      expect(glb).toBe(`${slug}.glb`);
      const stat = fs.statSync(path.join(dir, glb!));
      expect(stat.size).toBeGreaterThan(1024);
      expect(stat.size).toBeLessThanOrEqual(4 * 1024 * 1024);
    }
    expect(m.basePath).toBe('models/karts/');
  });

  it('sanitises hostile paths, clamps overrides and accepts display-name keys', () => {
    const m = parseHeroKartManifest({
      basePath: '../../etc',
      karts: {
        Josh: { glb: 'josh.glb', scale: 400, yawOffsetDeg: 540, yOffset: '0.25', exhaustOffsets: [[0.3, 0.5, -1], [1, 2]] },
        'D-Love': { glb: '../secret.glb' },
        scott: { glb: 'https://evil.example/x.glb' },
        jared: { glb: 'jared.obj' },
        unknown: { glb: 'x.glb' },
      },
    });
    expect(m.basePath).toBe('models/karts/');
    expect(m.karts.josh).toMatchObject({ glb: 'josh.glb', scale: 20, yawOffsetDeg: 180, yOffset: 0.25 });
    expect(m.karts.josh.exhaustOffsets).toEqual([[0.3, 0.5, -1]]);
    expect(m.karts['d-love'].glb).toBeNull();
    expect(m.karts.scott.glb).toBeNull();
    expect(m.karts.jared.glb).toBeNull();
    expect(parseHeroKartEntry(null)).toBe(DEFAULT_HERO_ENTRY);
  });

  it('formats a paste-ready entry that round-trips through the parser', () => {
    const json = formatHeroManifestEntry('josh', { ...DEFAULT_HERO_ENTRY, scale: 1.234567, yawOffsetDeg: 90, yOffset: -0.05 });
    const parsed = JSON.parse(json);
    expect(parsed).toEqual({ josh: { glb: 'josh.glb', scale: 1.235, yawOffsetDeg: 90, yOffset: -0.05 } });
    expect(parseHeroKartManifest({ karts: parsed }).karts.josh.glb).toBe('josh.glb');
  });

  it('never fetches a model the manifest does not list (and never before the manifest is read)', async () => {
    const fetchManifest = vi.fn(async () => ({ karts: { violet: { glb: 'violet.glb' } } }));
    const loadModel = vi.fn(async (_url: string) => mergedKart());
    const lib = new HeroKartLibrary({ autoManifest: true, fetchManifest, loadModel });
    // Before the manifest resolves: no model request at all
    for (let s = 0; s < 30; s++) expect(lib.resolveAsset(s, false)).toBeNull();
    expect(loadModel).not.toHaveBeenCalled();
    expect(fetchManifest).toHaveBeenCalledTimes(1);
    await flush();
    for (let s = 0; s < 30; s++) lib.request(s);
    for (let s = 0; s < 30; s++) lib.resolveAsset(s, false);
    expect(fetchManifest).toHaveBeenCalledTimes(1);
    expect(loadModel).toHaveBeenCalledTimes(1);
    expect(String(loadModel.mock.calls[0][0])).toMatch(/models\/karts\/violet\.glb$/);
    await flush();
    expect(lib.resolveAsset(8, false)).not.toBeNull();
    expect(lib.resolveAsset(18, false)).toBe(lib.resolveAsset(28, false));
    expect(lib.resolveAsset(0, false)).toBeNull();
    expect(lib.getStats().modelFetches).toBe(1);
  });

  it('falls back silently to the procedural rig when a listed model fails (no retry, no console)', async () => {
    const spies = [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'log')];
    const loadModel = vi.fn(async () => {
      throw new Error('404');
    });
    const lib = libWith({ karts: { josh: { glb: 'josh.glb' } } }, loadModel);
    const mgr = new KartModelManager({ heroLibrary: lib });
    await bindShowcase(mgr, 0, 1, 5);
    for (let i = 0; i < 5; i++) lib.request(0);
    expect(loadModel).toHaveBeenCalledTimes(1);
    expect(lib.getSlugState('josh')).toBe('failed');
    expect(mgr.getHeroRigForKartIndex(1)).toBeNull();
    expect(mgr.getAnchorsForKartIndex(1)).toBe(getChassisFxAnchors(getKartLook(char(0)).chassis));
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });

  it('does not touch the network in a non-browser environment (default library)', () => {
    const fetchSpy = vi.fn();
    const lib = new HeroKartLibrary({ fetchManifest: fetchSpy });
    lib.ensureManifest();
    lib.request(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(lib.isManifestReady()).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Normalisation
// ---------------------------------------------------------------------------

describe('auto-grounding + normalisation', () => {
  it('fits the footprint, centres x/z and seats minY flush on y = 0 (+ yOffset)', () => {
    const b = { minX: -2, maxX: 4, minY: 3, maxY: 5, minZ: 10, maxZ: 22 };
    const n = computeHeroNormalization(b, 2, 1.5, { scale: 1, yOffset: 0 });
    // length 12 -> 2 (s=1/6); width 6 -> 1.5 (s=1/4): the tighter fit wins
    expect(n.scale).toBeCloseTo(1 / 6, 6);
    expect(n.length).toBeCloseTo(2, 6);
    expect(n.width).toBeCloseTo(1, 6);
    expect(n.x).toBeCloseTo(-(1 * n.scale), 6);
    expect(n.z).toBeCloseTo(-(16 * n.scale), 6);
    expect(3 * n.scale + n.y).toBeCloseTo(0, 6);
    const lifted = computeHeroNormalization(b, 2, 1.5, { scale: 1.5, yOffset: 0.1 });
    expect(lifted.scale).toBeCloseTo(0.25, 6);
    expect(3 * lifted.scale + lifted.y).toBeCloseTo(0.1, 6);
  });

  it('applies yawOffsetDeg before fitting and grounds the real mesh bounds', () => {
    // Authored along +X (length 4 on X, 1 on Z), floating at y = 2..3
    const g = new THREE.Group();
    g.add(box('body', 4, 1, 1, 0, 2.5, 0, new THREE.MeshStandardMaterial()));
    const lib = new HeroKartLibrary({ autoManifest: false });
    const asset: HeroKartAsset = { key: 'k', name: 'k', template: g, mode: 'merged', refs: 0, retired: false, disposed: false, tierMats: new Map() };
    const rig = new HeroKartRig(asset, 0, lib, null);
    const frame = new THREE.Group();
    const norm = new THREE.Group();
    frame.add(norm);
    const entry = parseHeroKartEntry({ yawOffsetDeg: 90, yOffset: 0 });
    rig.fit(frame, norm, 2, 1.4, entry, 0, getChassisFxAnchors('pipeFrame'));
    frame.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(norm);
    expect(bb.max.z - bb.min.z).toBeCloseTo(2, 4); // length now runs along +Z
    expect(bb.max.x - bb.min.x).toBeCloseTo(0.5, 4);
    expect(bb.min.y).toBeCloseTo(0, 5);
    expect((bb.min.x + bb.max.x) / 2).toBeCloseTo(0, 5);
    expect((bb.min.z + bb.max.z) / 2).toBeCloseTo(0, 5);
    expect(rig.shadowL).toBeCloseTo(2 * 1.12, 4);
    rig.dispose();
  });
});

// ---------------------------------------------------------------------------
// Mode A vs Mode B
// ---------------------------------------------------------------------------

describe('Mode A (merged) vs Mode B (split-node rigged) binding', () => {
  it('detects named rig nodes (suffixes ok, lookalikes rejected)', () => {
    expect(detectHeroRigMode(mergedKart())).toBe('merged');
    expect(detectHeroRigMode(riggedKart())).toBe('rigged');
    const g = new THREE.Group();
    const a = new THREE.Object3D();
    a.name = 'Wheel_FL001';
    const h = new THREE.Object3D();
    h.name = 'headlight';
    g.add(a, h);
    const nodes = findHeroRigNodes(g);
    expect(nodes.wheel_fl).toBe(a);
    expect(nodes.head).toBeUndefined();
  });

  it('Mode A hides the procedural parts, banks into drifts and uses manifest exhaust / tyre anchors', async () => {
    const lib = libWith(
      { karts: { josh: { glb: 'josh.glb', exhaustOffsets: [[-0.28, 0.45, -0.95], [0.28, 0.45, -0.95]], rearTireOffsets: [0.6, 0.03, -0.55] } } },
      async () => mergedKart()
    );
    const mgr = new KartModelManager({ heroLibrary: lib });
    const v = await bindShowcase(mgr, 0, 1);
    const rig = mgr.getHeroRigForKartIndex(1)!;
    expect(rig.rigged).toBe(false);
    const slotRoot = mgr.root.children.find((c) => c.visible && c.type === 'Group')!;
    const visibleMeshes: THREE.Mesh[] = [];
    slotRoot.traverseVisible((o) => {
      if ((o as THREE.Mesh).isMesh) visibleMeshes.push(o as THREE.Mesh);
    });
    expect(visibleMeshes.length).toBeGreaterThan(0);
    // Only the hero body draws: one mesh, no outline shell, no procedural part leaking through
    expect(visibleMeshes.map((m) => m.name).sort()).toEqual(['body']);
    const anchors = mgr.getAnchorsForKartIndex(1)!;
    expect(anchors).toBe(rig.anchors);
    expect(anchors.exhaustCount).toBe(2);
    expect(anchors.exhausts[0]).toBeCloseTo(0.28, 5);
    expect(anchors.rearWheel[0]).toBeCloseTo(0.6, 5);
    // Drift bank: leaning right rolls the whole merged model toward the right
    const anim = rig.instance.parent!.parent!;
    v.visualLean = 1;
    v.driftState = 'right';
    v.driftTier = 1;
    for (let i = 3; i < 30; i++) mgr.poseShowcase(char(0), v, i, i / 60, 1 / 60);
    expect(anim.rotation.z).toBeGreaterThan(0.1);
    v.visualLean = -1;
    v.driftState = 'left';
    for (let i = 30; i < 60; i++) mgr.poseShowcase(char(0), v, i, i / 60, 1 / 60);
    expect(anim.rotation.z).toBeLessThan(-0.1);
  });

  it('Mode B steers + counter-steers front wheels, spins all wheels, turns the wheel and leans the driver', async () => {
    const lib = libWith({ karts: { scott: { glb: 'scott.glb' } } }, async () => riggedKart());
    const mgr = new KartModelManager({ heroLibrary: lib });
    const v = await bindShowcase(mgr, 2, 1);
    const rig = mgr.getHeroRigForKartIndex(1)!;
    expect(rig.rigged).toBe(true);
    expect(rig.wheels).toHaveLength(4);
    const fl = rig.wheels.find((w) => w.front)!;
    const rl = rig.wheels.find((w) => !w.front)!;
    const fwd = new THREE.Vector3();
    v.visualSteer = 1;
    v.visualLean = 0.8;
    for (let i = 3; i < 40; i++) mgr.poseShowcase(char(2), v, i, i / 60, 1 / 60);
    // Steering right: the front wheel's forward axis swings toward the kart's right (-X in the kart frame)
    fwd.set(0, 0, 1).applyQuaternion(fl.node.quaternion);
    expect(fwd.x).toBeLessThan(-0.25);
    fwd.set(0, 0, 1).applyQuaternion(rl.node.quaternion);
    expect(Math.abs(fwd.x)).toBeLessThan(1e-6);
    expect(rig.steering!.node.quaternion.angleTo(rig.steering!.restQuat)).toBeGreaterThan(0.5);
    expect(rig.driver!.node.quaternion.angleTo(rig.driver!.restQuat)).toBeGreaterThan(0.1);
    expect(rig.head!.node.quaternion.angleTo(rig.head!.restQuat)).toBeGreaterThan(0.1);
    // Rolling: the rear wheel spins about its axle and stays seated on its pivot
    v.forwardSpeed = 18;
    const before = rl.node.quaternion.clone();
    mgr.poseShowcase(char(2), v, 41, 41 / 60, 1 / 60);
    expect(rl.node.quaternion.angleTo(before)).toBeGreaterThan(0.1);
    expect(rl.node.position.distanceTo(rl.restPos)).toBeLessThan(1e-4);
    // Node-derived exhaust anchors (twin at the exhaust_l/r markers, scaled into world metres)
    const a = rig.anchors;
    expect(a.exhaustCount).toBe(2);
    expect(a.exhausts[0]).toBeGreaterThan(0.1);
    expect(a.exhausts[2]).toBeLessThan(-0.5);
    expect(a.rearWheel[1]).toBeLessThan(0.1);
  });

  it('binds a real binary .glb through GLTFLoader (Mode B nodes survive name sanitising)', async () => {
    const glb = buildGlb([
      { name: 'kart', t: [0, 0, 0], mesh: false },
      { name: 'chassis', t: [0, 0.45, 0], s: [1.2, 0.4, 2.0], parent: 0 },
      { name: 'wheel_fl', t: [0.7, 0.25, 0.7], s: [0.25, 0.5, 0.5], parent: 0 },
      { name: 'wheel_fr', t: [-0.7, 0.25, 0.7], s: [0.25, 0.5, 0.5], parent: 0 },
      { name: 'wheel_rl', t: [0.7, 0.25, -0.7], s: [0.25, 0.5, 0.5], parent: 0 },
      { name: 'wheel_rr', t: [-0.7, 0.25, -0.7], s: [0.25, 0.5, 0.5], parent: 0 },
      { name: 'driver', t: [0, 0.95, -0.1], s: [0.5, 0.6, 0.4], parent: 0 },
      { name: 'exhaust_r', t: [-0.3, 0.5, -1.05], mesh: false, parent: 0 },
    ]);
    const scene = await parseGlb(glb);
    expect(detectHeroRigMode(scene)).toBe('rigged');
    const lib = libWith({ karts: { ozias: { glb: 'ozias.glb' } } }, async () => scene);
    const mgr = new KartModelManager({ heroLibrary: lib });
    await bindShowcase(mgr, 29, 1);
    const rig = mgr.getHeroRigForKartIndex(1)!;
    expect(rig.tier).toBe(2);
    expect(rig.wheels).toHaveLength(4);
    expect(rig.anchors.exhaustCount).toBe(1);
    expect(rig.anchors.exhausts[0]).toBeGreaterThan(0); // exhaust_r sits on the kart's right
  });
});

// ---------------------------------------------------------------------------
// Materials: PBR tiers + Golden Invincibility
// ---------------------------------------------------------------------------

describe('PBR tiers + golden swap', () => {
  it('keeps source albedo (colour + map) untouched across tiers and never mutates the cached original', () => {
    const map = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const src = new THREE.MeshStandardMaterial({ name: 'paint', color: 0x2255aa, map, roughness: 0.9 });
    const before = src.color.getHex();
    const t0 = createHeroTierMaterial(src, 0, false);
    const t1 = createHeroTierMaterial(src, 1, false);
    const t2 = createHeroTierMaterial(src, 2, false);
    const rubber = createHeroTierMaterial(src, 0, true);
    for (const m of [t0, t1, t2, rubber]) {
      expect(m).toBeInstanceOf(THREE.MeshPhysicalMaterial);
      expect(m.color.getHex()).toBe(before);
      expect(m.map).toBe(map);
    }
    expect(t0.clearcoat).toBeGreaterThan(0.2); // restrained studio coat: the painted texture stays readable
    expect(t0.clearcoat).toBeLessThanOrEqual(0.5);
    expect(t1.metalness).toBeGreaterThan(t0.metalness);
    expect(t1.roughness).toBeLessThan(t0.roughness);
    expect(t2.sheen).toBe(1);
    expect(t2.sheenColor.r).toBeGreaterThan(t2.sheenColor.b);
    expect(rubber.roughness).toBeGreaterThanOrEqual(0.88);
    expect(rubber.clearcoat).toBe(0);
    expect(src.color.getHex()).toBe(before);
    expect(src).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect((src as THREE.MeshPhysicalMaterial).clearcoat).toBeUndefined();
  });

  it('swaps to cloned gold while invincible, blinks under 5 s, then restores the exact base materials', async () => {
    const tpl = mergedKart();
    const tplMat = (tpl.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    const tplHex = tplMat.color.getHex();
    const lib = libWith({ karts: { josh: { glb: 'josh.glb' } } }, async () => tpl);
    const mgr = new KartModelManager({ heroLibrary: lib });
    const v = await bindShowcase(mgr, 0, 1);
    const rig = mgr.getHeroRigForKartIndex(1)!;
    const mesh = rig.instance.children[0] as THREE.Mesh;
    const base = mesh.material as THREE.MeshPhysicalMaterial;
    const shared = [...rig.asset.tierMats.values()][0];
    const sharedHex = shared.color.getHex();
    expect(base).not.toBe(shared); // per-slot clone of the shared tier variant

    v.goldenTimer = 8;
    mgr.poseShowcase(char(0), v, 10, 0.5, 1 / 60);
    const gold = mesh.material as THREE.MeshPhysicalMaterial;
    expect(gold).not.toBe(base);
    expect(gold.metalness).toBe(1);
    expect(gold.map).toBe(base.map);
    expect(gold.color.r).toBeGreaterThan(gold.color.b * 2);

    // < 5 s warning: blink off at sin(8πt) = -1 (t = 0.1875), on at t = 0.0625
    v.goldenTimer = 3;
    mgr.poseShowcase(char(0), v, 11, 0.1875, 1 / 60);
    expect(mesh.material).toBe(base);
    mgr.poseShowcase(char(0), v, 12, 0.0625, 1 / 60);
    expect(mesh.material).toBe(gold);

    v.goldenTimer = 0;
    mgr.poseShowcase(char(0), v, 13, 0.7, 1 / 60);
    expect(mesh.material).toBe(base);
    expect(shared.color.getHex()).toBe(sharedHex);
    expect(tplMat.color.getHex()).toBe(tplHex);
    expect(tplMat).toBeInstanceOf(THREE.MeshStandardMaterial);
  });

  it('builds a lightweight studio env scene (key, rim strips, warm bounce) with disposable parts', () => {
    const scene = buildStudioEnvironmentScene();
    let meshes = 0;
    let hot = 0;
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      meshes++;
      const c = (m.material as THREE.MeshBasicMaterial).color;
      if (Math.max(c.r, c.g, c.b) > 4) hot++;
    });
    expect(meshes).toBeLessThanOrEqual(10);
    expect(hot).toBeGreaterThanOrEqual(3); // key softbox + 2 rim strips (+ overhead streak)
  });
});

// ---------------------------------------------------------------------------
// Studio PBR finish: smooth shading, subtle rim sheen, no cel bands, no ink hull
// ---------------------------------------------------------------------------

describe('studio PBR finish (smooth shading + subtle rim sheen, no ink hull)', () => {
  const PHYSICAL_FRAG = THREE.ShaderLib.physical.fragmentShader;
  const src = () => new THREE.MeshStandardMaterial({ name: 'paint', color: 0x2255aa });
  const VARIANTS = [
    { tier: 0, rubber: false, golden: false },
    { tier: 1, rubber: false, golden: false },
    { tier: 2, rubber: false, golden: false },
    { tier: 0, rubber: false, golden: true },
    { tier: 0, rubber: true, golden: false },
  ] as const;
  const mix1 = (a: number, b: number, k: number) => a + (b - a) * k;
  const defineOf = (frag: string, name: string): number => {
    const m = new RegExp(`#define ${name} ([-\\d.]+)`).exec(frag);
    expect(m, `missing #define ${name}`).toBeTruthy();
    return Number(m![1]);
  };

  afterEach(() => setHeroTextureAnisotropy(1));

  it('tags every tier / rubber / golden variant and gives each its own program key (clones keep the tag)', () => {
    const t0 = createHeroTierMaterial(src(), 0, false);
    const t1 = createHeroTierMaterial(src(), 1, false);
    const t2 = createHeroTierMaterial(src(), 2, false);
    const rubber = createHeroTierMaterial(src(), 2, true);
    const gold = createHeroGoldenMaterial(t1);
    expect(getHeroFinishVariant(t0)).toEqual({ tier: 0, rubber: false, golden: false });
    expect(getHeroFinishVariant(t2.clone())).toEqual({ tier: 2, rubber: false, golden: false });
    expect(getHeroFinishVariant(rubber)).toEqual({ tier: 2, rubber: true, golden: false });
    expect(getHeroFinishVariant(gold)).toEqual({ tier: 1, rubber: false, golden: true });
    expect(getHeroFinishVariant(t1).golden).toBe(false); // the base is never mutated by the golden clone
    const keys = [t0, t1, t2, rubber, gold].map((m) => heroStudioProgramKey(getHeroFinishVariant(m)));
    expect(new Set(keys).size).toBe(5);
    expect(getHeroFinishVariant(new THREE.MeshPhysicalMaterial())).toEqual({ tier: 0, rubber: false, golden: false });
  });

  it('keeps the stock smooth PBR result: no stepped colour bands, no posterised glints, no albedo re-authoring', () => {
    expect(PHYSICAL_FRAG).toContain('#include <common>');
    expect(PHYSICAL_FRAG).toContain('#include <opaque_fragment>');
    for (const v of VARIANTS) {
      const frag = injectHeroStudioFragment(PHYSICAL_FRAG, v);
      // Every hook lands exactly once
      expect(frag.split('uniform vec3 uCelRimA;')).toHaveLength(2);
      expect(frag.split('float heroSkin = 0.0;')).toHaveLength(2);
      expect(frag.split('IncidentLight heroLight;')).toHaveLength(2);
      expect(frag.split('float heroRim = ')).toHaveLength(2);
      // The finished PBR colour is only ever added to (rim sheen, shimmer, aura) or flashed:
      // it is never replaced by a band ramp built from the albedo
      expect(frag).not.toMatch(/outgoingLight\s*=\s*cel/);
      expect(frag).not.toContain('celCol');
      expect(frag).not.toContain('celLit');
      expect(frag).not.toContain('celGlint');
      expect(frag).not.toMatch(/CEL_SPEC_/);
      expect(frag).not.toMatch(/outgoingLight\s*=\s*(?!mix\( outgoingLight,)[^;]*hero/);
      // Stock three.js PBR accumulation + sheen / clearcoat compositing are all still there
      expect(frag).toContain('vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;');
      expect(frag).toContain('#include <lights_fragment_maps>'); // PMREM studio reflections
      // Order: material -> skin guard -> studio rig -> IBL ... finished colour -> rim sheen -> write
      const at = (s: string) => frag.indexOf(s);
      expect(at('#include <lights_physical_fragment>')).toBeLessThan(at('float heroSkin = 0.0;'));
      expect(at('float heroSkin = 0.0;')).toBeLessThan(at('#include <lights_fragment_begin>'));
      expect(at('#include <lights_fragment_begin>')).toBeLessThan(at('IncidentLight heroLight;'));
      expect(at('IncidentLight heroLight;')).toBeLessThan(at('#include <lights_fragment_maps>'));
      expect(at('vec3 outgoingLight =')).toBeLessThan(at('float heroRim = '));
      expect(at('float heroRim = ')).toBeLessThan(at('#include <opaque_fragment>'));
      expect(at('#include <opaque_fragment>')).toBeLessThan(at('#include <fog_fragment>'));
      // Balanced preprocessor + braces (a cheap guard against a broken edit)
      const count = (re: RegExp) => (frag.match(re) ?? []).length;
      expect(count(/^\s*#if/gm)).toBe(count(/^\s*#endif/gm));
      expect(count(/\{/g)).toBe(count(/\}/g));
    }
    const [base, metal, trim, gold, rubber] = VARIANTS.map((v) => injectHeroStudioFragment(PHYSICAL_FRAG, v));
    expect(base).toContain('#define HERO_TIER 0');
    expect(metal).toContain('#define HERO_TIER 1');
    expect(trim).toContain('#define HERO_TIER 2');
    expect(gold).toContain('#define HERO_GOLDEN');
    expect(base).not.toContain('#define HERO_GOLDEN');
    expect(rubber).toContain('#define HERO_RUBBER');
    // Unknown shader layouts are left alone instead of half-patched
    expect(injectHeroStudioFragment('void main() {}', VARIANTS[0])).toBe('void main() {}');
    expect(injectHeroStudioFragment(PHYSICAL_FRAG.replace('#include <lights_fragment_begin>', ''), VARIANTS[0])).toBe(
      PHYSICAL_FRAG.replace('#include <lights_fragment_begin>', '')
    );
  });

  it('lights karts with their own neutral studio rig instead of the banded world lights', () => {
    const frag = injectHeroStudioFragment(PHYSICAL_FRAG, VARIANTS[0]);
    // World sun / ambient / point lights (tuned for the cel worlds, cyan + gold in the Trophy Room) are dropped...
    expect(frag).toContain('reflectedLight.directDiffuse = vec3( 0.0 );');
    expect(frag).toContain('reflectedLight.directSpecular = vec3( 0.0 );');
    // ...and replaced by a key + fill through three's own physical BRDF (clearcoat / sheen included)
    expect(frag.match(/RE_Direct\( heroLight,/g)).toHaveLength(2);
    expect(defineOf(frag, 'HERO_STUDIO_KEY')).toBeGreaterThan(defineOf(frag, 'HERO_STUDIO_FILL') * 1.5);
    expect(defineOf(frag, 'HERO_STUDIO_AMBIENT')).toBeGreaterThan(0.3);
  });

  it('dials the era rim back to a subtle grazing sheen that never paints black tyres cyan / magenta', () => {
    // ~20-25 % strength on every era (was 80-95 %)
    expect(HERO_RIM_SHEEN_STRENGTH).toBeGreaterThanOrEqual(0.2);
    expect(HERO_RIM_SHEEN_STRENGTH).toBeLessThanOrEqual(0.25);
    for (const era of Object.keys(HERO_CEL_PALETTES) as Array<keyof typeof HERO_CEL_PALETTES>) {
      const u = createHeroCelUniforms(era);
      expect(u.uCelFx.value.x).toBeGreaterThanOrEqual(0.19);
      expect(u.uCelFx.value.x).toBeLessThanOrEqual(0.25);
    }
    // Narrow grazing lobe: a face 45 deg to the camera gets < 1 % of the edge value
    expect(HERO_RIM_SHEEN_POWER).toBeGreaterThanOrEqual(4);
    expect(Math.pow(1 - Math.cos(Math.PI / 4), HERO_RIM_SHEEN_POWER)).toBeLessThan(0.01);
    const base = injectHeroStudioFragment(PHYSICAL_FRAG, VARIANTS[0]);
    const rubber = injectHeroStudioFragment(PHYSICAL_FRAG, VARIANTS[4]);
    expect(base).toContain('pow( heroFres, HERO_RIM_POWER )');
    expect(defineOf(base, 'HERO_RIM_POWER')).toBe(HERO_RIM_SHEEN_POWER);
    // Additive sheen only (the paint underneath is never darkened or swapped for the rim colour)
    expect(base).toContain('outgoingLight += heroRimCol * ( heroRim * uCelFx.x * HERO_RIM_GAIN );');
    expect(defineOf(base, 'HERO_RIM_GAIN')).toBeLessThanOrEqual(1);
    // Named rubber (Mode B wheels): under half the gain and almost fully desaturated
    expect(defineOf(rubber, 'HERO_RIM_GAIN')).toBeLessThanOrEqual(0.45);
    expect(defineOf(rubber, 'HERO_RIM_SAT')).toBeLessThanOrEqual(0.2);
    // Merged AI-gen meshes have no tyre material: near-black albedo gets the same treatment per pixel
    expect(base).toContain('float heroDark = ');
    expect(base).toMatch(/heroRimCol = mix\( heroRimCol, vec3\( dot\( heroRimCol, HERO_LUMA \) \), [\d.]+ \* heroDark \);/);
    expect(base).toMatch(/heroRim \*= 1\.0 - [\d.]+ \* heroDark;/);
  });

  it('masks black rubber per pixel by luma AND chroma, and keeps the drift / boost aura colour off it', () => {
    const lin = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : Math.pow((v / 255 + 0.055) / 1.055, 2.4));
    const mask = (r: number, g: number, b: number) => heroDarkMask(lin(r), lin(g), lin(b));
    // Tyre rubber of the merged AI-gen atlases: near-black and neutral -> fully masked
    expect(mask(44, 44, 44)).toBeGreaterThan(0.9);
    expect(mask(50, 42, 38)).toBeGreaterThan(0.85); // warm-baked tyre (Panyard)
    expect(mask(10, 10, 12)).toBeGreaterThan(0.99);
    // Dark but coloured paint (Violet's deep purple frame, navy, maroon) is paint, not rubber:
    // it keeps its Championship Metallic / Gold-Trim clearcoat and specular
    expect(mask(60, 30, 110)).toBeLessThan(0.1);
    expect(mask(20, 30, 96)).toBeLessThan(0.1);
    expect(mask(100, 20, 24)).toBeLessThan(0.1);
    // Mid / bright paint is never masked
    expect(mask(128, 128, 128)).toBe(0);
    expect(mask(230, 120, 80)).toBe(0);
    expect(HERO_DARK_LUMA[0]).toBeLessThan(HERO_DARK_LUMA[1]);
    expect(HERO_DARK_CHROMA[0]).toBeLessThan(HERO_DARK_CHROMA[1]);

    // The shader evaluates the very same thresholds
    const base = injectHeroStudioFragment(PHYSICAL_FRAG, VARIANTS[0]);
    expect(defineOf(base, 'HERO_DARK_LUMA_LO')).toBe(HERO_DARK_LUMA[0]);
    expect(defineOf(base, 'HERO_DARK_LUMA_HI')).toBe(HERO_DARK_LUMA[1]);
    expect(defineOf(base, 'HERO_DARK_CHROMA_LO')).toBe(HERO_DARK_CHROMA[0]);
    expect(defineOf(base, 'HERO_DARK_CHROMA_HI')).toBe(HERO_DARK_CHROMA[1]);
    expect(base).toContain(
      'heroDark = ( 1.0 - smoothstep( HERO_DARK_LUMA_LO, HERO_DARK_LUMA_HI, heroLum ) ) * ( 1.0 - smoothstep( HERO_DARK_CHROMA_LO, HERO_DARK_CHROMA_HI, heroChroma ) );'
    );

    // Drift tier / boost aura: the stage colour is held off black rubber (it used to wash tyres magenta / blue)
    expect(HERO_AURA_DARK_KEEP).toBeGreaterThanOrEqual(0);
    expect(HERO_AURA_DARK_KEEP).toBeLessThanOrEqual(0.2);
    expect(defineOf(base, 'HERO_AURA_DARK_KEEP')).toBe(HERO_AURA_DARK_KEEP);
    expect(base).toContain('* uCelAura.a * mix( 1.0, HERO_AURA_DARK_KEEP, heroDark ) );');
    // Worst case: tier-3 drift magenta at 86 % mix, flat glow term on a 44-grey tyre texel
    const glow = defineOf(base, 'HERO_AURA_GLOW') * 0.86 * mix1(1, HERO_AURA_DARK_KEEP, mask(44, 44, 44));
    const tyre = lin(44);
    const toSrgb = (v: number) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
    const r = toSrgb(tyre + 1.0 * 1.0 * glow);
    const g = toSrgb(tyre + 0.18 * 0.18 * glow);
    expect(r - g).toBeLessThan(12); // was ~37 sRGB steps of magenta cast
  });

  it('keeps tier finishes off painted skin and keeps the Golden shimmer + drift / boost / hit feedback', () => {
    const [base, metal, trim, gold, rubber] = VARIANTS.map((v) => injectHeroStudioFragment(PHYSICAL_FRAG, v));
    for (const frag of [base, metal, trim]) {
      // Skin-tone guard: metal / gold sheen / pearl / clearcoat belong on the kart, not the driver's face
      expect(frag).toContain('material.specularColor = mix( material.specularColor, vec3( 0.04 ), heroSkin );');
      expect(frag).toContain('material.sheenColor *= 1.0 - heroSkin;');
      expect(frag).toContain('material.iridescence *= 1.0 - heroSkin;');
    }
    // Gold-Trim keeps its gold edge, masked off skin
    expect(trim).toContain('#if HERO_TIER == 2');
    expect(trim).toMatch(/heroRim \*= 1\.0 - [\d.]+ \* heroSkin;/);
    expect(defineOf(trim, 'HERO_RIM_GAIN')).toBeGreaterThan(defineOf(base, 'HERO_RIM_GAIN'));
    // Golden Invincibility: a smooth travelling shimmer (time-driven), not a 4-band ramp
    expect(gold).toContain('#ifdef HERO_GOLDEN');
    expect(gold).toContain('float heroWave = ');
    expect(gold).not.toMatch(/celG < /);
    // Drift / boost / slipstream aura: additive rim glow, far below the old 88 % repaint
    expect(base).toContain('if ( uCelAura.a > 0.01 )');
    expect(defineOf(base, 'HERO_AURA_RIM')).toBeLessThanOrEqual(0.7);
    expect(defineOf(base, 'HERO_AURA_GLOW')).toBeLessThanOrEqual(0.1);
    expect(defineOf(rubber, 'HERO_AURA_RIM')).toBeLessThan(defineOf(base, 'HERO_AURA_RIM'));
    expect(base).toContain('saturate( uCelFlash )');
  });

  it('binds the shared era uniforms by reference so one setCelEra() retints every hero material', () => {
    const shared = createHeroCelUniforms('vr');
    const rigU = createHeroCelRigUniforms();
    const a = createHeroTierMaterial(src(), 0, false);
    const b = createHeroTierMaterial(src(), 2, false);
    installHeroStudioShader(a, shared, rigU);
    installHeroStudioShader(b, shared, rigU);
    expect(a.customProgramCacheKey()).not.toBe(b.customProgramCacheKey());
    const compile = (m: THREE.Material) => {
      const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '', fragmentShader: PHYSICAL_FRAG };
      m.onBeforeCompile(shader as never, null as never);
      return shader;
    };
    const sa = compile(a);
    const sb = compile(b);
    expect(sa.uniforms.uCelRimA).toBe(shared.uCelRimA);
    expect(sb.uniforms.uCelRimA).toBe(shared.uCelRimA);
    expect(sa.uniforms.uCelFx).toBe(shared.uCelFx);
    expect(sa.uniforms.uCelAura).toBe(rigU.uCelAura);
    expect(sa.uniforms.uCelFlash).toBe(rigU.uCelFlash);
    expect(sa.fragmentShader).toContain('#define HERO_TIER 0');
    expect(sb.fragmentShader).toContain('#define HERO_TIER 2');
    // Era palettes: electric VR, warm gold Super 16-bit, sunset amber Advance, stadium-sky Ultra 64
    const rim = (era: keyof typeof HERO_CEL_PALETTES) => new THREE.Color().setHex(HERO_CEL_PALETTES[era].rimA);
    expect(shared.uCelRimA.value.getHex()).toBe(HERO_CEL_PALETTES.vr.rimA);
    expect(rim('vr').b).toBeGreaterThan(rim('vr').r * 4); // cyan
    expect(rim('super16').r).toBeGreaterThan(rim('super16').b * 2); // gold
    expect(rim('advance').r).toBeGreaterThan(rim('advance').b * 4); // amber
    expect(rim('ultra64').b).toBeGreaterThan(rim('ultra64').r); // sky
    expect(new Set(Object.values(HERO_CEL_PALETTES).map((p) => p.rimA)).size).toBe(5);
    // The shared world ink / palette contract (tracks, sky, VFX) is untouched by the kart de-fry
    expect(CEL_INK_HEX).toBe(0x09080f);
    expect(HERO_CEL_PALETTES.vr).toEqual({ rimA: 0x19e6ff, rimB: 0xff3df0, rimStrength: 0.95, lit: 0xf2f6ff, shade: 0x1b1450 });
  });

  it('draws hero meshes with no inverted-hull ink shell; aura / golden / flash ride the per-rig uniforms', async () => {
    const lib = libWith({ karts: { josh: { glb: 'josh.glb' }, scott: { glb: 'scott.glb' } } }, async (url) =>
      /scott/.test(url) ? riggedKart() : mergedKart()
    );
    const mgr = new KartModelManager({ heroLibrary: lib });
    const v = await bindShowcase(mgr, 0, 1);
    const rig = mgr.getHeroRigForKartIndex(1)!;
    const body = rig.instance.children[0] as THREE.Mesh;
    const hullsIn = (root: THREE.Object3D): THREE.Mesh[] => {
      const out: THREE.Mesh[] = [];
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        if (m.name.startsWith('ink:') || mats.some((x) => x.side === THREE.BackSide || (x as THREE.ShaderMaterial).isShaderMaterial)) out.push(m);
      });
      return out;
    };
    const meshCount = (root: THREE.Object3D): number => {
      let n = 0;
      root.traverse((o) => void ((o as THREE.Mesh).isMesh && n++));
      return n;
    };
    // One draw per sculpted mesh: no BackSide shell child, no hull normals baked onto the shared geometry
    expect(hullsIn(rig.instance)).toHaveLength(0);
    expect(body.children).toHaveLength(0);
    expect(meshCount(rig.instance)).toBe(1);
    expect(Object.keys(body.geometry.attributes).sort()).toEqual(['normal', 'position', 'uv']);
    expect('inkMeshes' in rig).toBe(false);
    expect('inkMaterial' in rig).toBe(false);
    // The per-slot paint compiles the studio finish (clone() alone would have dropped the hook)
    const paint = body.material as THREE.MeshPhysicalMaterial;
    expect(paint.customProgramCacheKey()).toBe(heroStudioProgramKey({ tier: 0, rubber: false, golden: false }));
    expect(paint.side).toBe(THREE.FrontSide);
    const compile = (m: THREE.Material) => {
      const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '', fragmentShader: PHYSICAL_FRAG };
      m.onBeforeCompile(shader as never, null as never);
      return shader.uniforms as Record<string, { value: never }>;
    };
    const aura = compile(paint).uCelAura.value as THREE.Vector4;
    const flash = compile(paint).uCelFlash as { value: number };
    expect(aura.w).toBe(0);

    // Tier-3 drift: neon magenta-purple aura (hot red + blue, almost no green) on this rig only
    v.driftState = 'right';
    v.driftTier = 3;
    mgr.poseShowcase(char(0), v, 10, 0.2, 1 / 60);
    expect(aura.w).toBeGreaterThan(0.5);
    expect(aura.x).toBeGreaterThan(aura.y * 2);
    expect(aura.z).toBeGreaterThan(aura.y * 2);
    // Golden Invincibility: swapped to the golden clone, which compiles the shimmer variant
    v.driftState = 'none';
    v.driftTier = 0;
    v.goldenTimer = 8;
    mgr.poseShowcase(char(0), v, 11, 0.5, 1 / 60);
    const gold = body.material as THREE.MeshPhysicalMaterial;
    expect(gold.customProgramCacheKey()).toBe(heroStudioProgramKey({ tier: 0, rubber: false, golden: true }));
    expect(compile(gold).uCelAura.value).toBe(aura);
    expect(gold.emissiveIntensity).toBeGreaterThan(0.2);
    v.goldenTimer = 0;
    v.hitFlashTimer = 1;
    mgr.poseShowcase(char(0), v, 12, 0.6, 1 / 60);
    expect(flash.value).toBeGreaterThan(0.5);
    v.hitFlashTimer = 0;
    mgr.poseShowcase(char(0), v, 13, 0.7, 1 / 60);
    expect(flash.value).toBe(0);
    expect(aura.w).toBe(0);
    expect(body.material).toBe(paint);

    // Per-viewport ink hooks from the rig manager are harmless no-ops now (near, far, mirror boost)
    mgr.orientForCamera(new THREE.Vector3(0, 2, 400), -1, 0);
    mgr.orientForCamera(new THREE.Vector3(0, 2, 400), -1, 1);
    mgr.orientForCamera(new THREE.Vector3(0, 2, 6), -1, 0);
    expect(hullsIn(rig.instance)).toHaveLength(0);
    expect(body.visible).toBe(true);

    // Mode B: one draw per split mesh, still no shells; named tyres compile the rubber variant
    await bindShowcase(mgr, 22, 2);
    const trim = mgr.getHeroRigForKartIndex(2)!;
    expect(trim.tier).toBe(2);
    expect(meshCount(trim.instance)).toBe(8); // chassis, 4 wheels, steering wheel, driver, head
    expect(hullsIn(trim.instance)).toHaveLength(0);
    const tyre = trim.instance.getObjectByName('wheel_rl') as THREE.Mesh;
    expect((tyre.material as THREE.Material).customProgramCacheKey()).toBe(
      heroStudioProgramKey({ tier: 2, rubber: true, golden: false })
    );

    let slotMatDisposed = 0;
    paint.addEventListener('dispose', () => slotMatDisposed++);
    gold.addEventListener('dispose', () => slotMatDisposed++);
    mgr.dispose();
    expect(slotMatDisposed).toBe(2);
    expect(lib.getStats().boundSlots).toBe(0);
  });

  it('serves every embedded albedo crisp: sRGB, trilinear mipmaps and up to 16x anisotropy', async () => {
    const fakeRenderer = (max: number) => ({ capabilities: { getMaxAnisotropy: () => max } });
    expect(resolveHeroAnisotropy(fakeRenderer(32))).toBe(16);
    expect(resolveHeroAnisotropy(fakeRenderer(16))).toBe(16);
    expect(resolveHeroAnisotropy(fakeRenderer(8))).toBe(8);
    expect(resolveHeroAnisotropy(fakeRenderer(Number.NaN))).toBe(1);
    expect(resolveHeroAnisotropy(null)).toBe(1);

    // A texture authored the way a careless exporter leaves it: linear-tagged, nearest, no mips
    const tex = new THREE.DataTexture(new Uint8Array(4 * 4 * 4), 4, 4);
    tex.colorSpace = THREE.NoColorSpace;
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    const v0 = tex.version;
    expect(prepareHeroTexture(tex, true, 8)).toBe(true);
    expect(tex.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(tex.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    expect(tex.magFilter).toBe(THREE.LinearFilter);
    expect(tex.generateMipmaps).toBe(true);
    expect(tex.anisotropy).toBe(8);
    expect(tex.version).toBeGreaterThan(v0); // re-uploaded once...
    const v1 = tex.version;
    expect(prepareHeroTexture(tex, true, 8)).toBe(false);
    expect(tex.version).toBe(v1); // ...and never again while nothing changes (flat GPU work on re-binds)
    // Data maps (normal / roughness) get the filtering but keep their linear colour space
    const data = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    data.colorSpace = THREE.NoColorSpace;
    prepareHeroTexture(data, false, 4);
    expect(data.colorSpace).toBe(THREE.NoColorSpace);
    expect(data.anisotropy).toBe(4);

    // End to end: the first renderer seen sets the level, every bound hero albedo picks it up
    const map = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    map.colorSpace = THREE.NoColorSpace;
    map.minFilter = THREE.NearestFilter;
    setHeroTextureAnisotropy(resolveHeroAnisotropy(fakeRenderer(16)));
    expect(getHeroTextureAnisotropy()).toBe(16);
    const lib = libWith({ karts: { josh: { glb: 'josh.glb' } } }, async () => mergedKart(map));
    const mgr = new KartModelManager({ heroLibrary: lib });
    await bindShowcase(mgr, 0, 1);
    const rig = mgr.getHeroRigForKartIndex(1)!;
    const paint = (rig.instance.children[0] as THREE.Mesh).material as THREE.MeshPhysicalMaterial;
    expect(paint.map).toBe(map); // shared, never cloned per slot
    expect(map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(map.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    expect(map.magFilter).toBe(THREE.LinearFilter);
    expect(map.anisotropy).toBe(16);
    // Balanced base finish: dielectric paint, satin (never mirror, never chalk), restrained clearcoat
    expect(paint.metalness).toBeLessThanOrEqual(0.1);
    expect(paint.roughness).toBeGreaterThanOrEqual(0.45);
    expect(paint.roughness).toBeLessThanOrEqual(0.7);
    expect(paint.clearcoat).toBeGreaterThan(0.2);
    expect(paint.clearcoat).toBeLessThanOrEqual(0.5);
    // Re-binding the same racer does not re-upload the texture
    const uploaded = map.version;
    mgr.dispose();
    const mgr2 = new KartModelManager({ heroLibrary: lib });
    await bindShowcase(mgr2, 0, 1);
    expect(map.version).toBe(uploaded);
    mgr2.dispose();
  });
});

// ---------------------------------------------------------------------------
// Tyre VFX clean-up: era-tinted dust + slim, grounded rear-tyre sparks
// ---------------------------------------------------------------------------
describe('tyre dust + rear-tyre spark sizing', () => {
  const luma = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const ROLLS = [0, 0.1, 0.25, 0.4, 0.55, 0.7, 0.85, 0.99];

  it('turns kick-up into cool indigo / cyan mist on VR neon tracks (no beige, tan, brown or turf-green balls)', () => {
    const out: [number, number, number] = [0, 0, 0];
    for (const gt of [GroundType.Road, GroundType.Grass, GroundType.Sand, GroundType.BoostZone, GroundType.Nothing]) {
      for (const roll of ROLLS) {
        const c = dustTintForSurface('vr', gt, roll, out);
        expect(c).toBe(out); // allocation-free
        expect(c[2]).toBeGreaterThan(c[0] * 1.5); // blue leads red: never warm
        expect(c[2]).toBeGreaterThanOrEqual(c[1]); // indigo .. cyan, never green
        expect(c[0]).toBeLessThan(0.4); // no sand / peach / beige
        expect(luma(c)).toBeLessThan(0.75);
      }
    }
    // Mostly dark indigo with the odd cyan glint
    const dark = ROLLS.filter((r) => luma(dustTintForSurface('vr', GroundType.Grass, r, out)) < 0.3).length;
    expect(dark).toBeGreaterThanOrEqual(ROLLS.length / 2);
    expect(ROLLS.some((r) => dustTintForSurface('vr', GroundType.Grass, r, out)[1] > 0.6)).toBe(true);
  });

  it('keeps the natural surface dust on every other era, and real snow / ice / lava everywhere', () => {
    const a: [number, number, number] = [0, 0, 0];
    const b: [number, number, number] = [0, 0, 0];
    for (const era of ['super16', 'advance', 'ultra64'] as const) {
      for (const roll of ROLLS) {
        const grass = dustTintForSurface(era, GroundType.Grass, roll, a);
        expect(grass[1] > grass[2] && grass[0] > grass[2]).toBe(true); // green blades or brown clods
        const sand = dustTintForSurface(era, GroundType.Sand, roll, a);
        expect(sand[0]).toBeGreaterThan(sand[2] * 1.5); // tan
      }
    }
    for (const gt of [GroundType.Snow, GroundType.Ice, GroundType.Lava]) {
      for (const roll of ROLLS) {
        expect([...dustTintForSurface('vr', gt, roll, a)]).toEqual([...dustTintForSurface('ultra64', gt, roll, b)]);
      }
    }
    // No era set yet (pool built before the first track loads): natural dust
    expect([...dustTintForSurface(null, GroundType.Sand, 0.9, a)]).toEqual([...dustTintForSurface('super16', GroundType.Sand, 0.9, b)]);
  });

  it('keeps rear-tyre sparks slim and smaller than the tyre, even on the tier-0 hop / drift entry', () => {
    const TYRE_RADIUS_M = 0.22; // smallest hero rear tyre
    for (const tier of [0, 1, 2, 3] as const) {
      const s = DRIFT_SPARK_SIZES[tier];
      // Needles: razor thin and at least 9:1 even when the shader falls back to its minimum reach
      expect(s.needleHalfWidth).toBeLessThanOrEqual(0.014);
      expect(DRIFT_NEEDLE_MIN_ASPECT).toBeGreaterThanOrEqual(9);
      // Thrown needles never stretch into a kart-length shard
      expect(s.thrownMaxLength).toBeLessThanOrEqual(0.7);
      // Bite flash + tier-up pop (flat camera-facing sprites): well inside the tyre, even fully grown
      expect(s.biteRadius).toBeLessThanOrEqual(TYRE_RADIUS_M * 0.45);
      expect(s.popFlashRadius * DRIFT_POP_FLASH_GROW).toBeLessThanOrEqual(TYRE_RADIUS_M);
      expect(s.popStarRadius).toBeLessThanOrEqual(TYRE_RADIUS_M * 0.7);
    }
    // The warm-white tier-0 bite is the quietest stage; the ladder still escalates
    for (let t = 1; t <= 3; t++) {
      expect(DRIFT_SPARK_SIZES[t].needleHalfWidth).toBeGreaterThan(DRIFT_SPARK_SIZES[t - 1].needleHalfWidth);
      expect(DRIFT_SPARK_SIZES[t].coneReach).toBeGreaterThan(DRIFT_SPARK_SIZES[t - 1].coneReach);
      expect(DRIFT_SPARK_SIZES[t].biteRadius).toBeGreaterThan(DRIFT_SPARK_SIZES[t - 1].biteRadius);
    }
    expect(DRIFT_SPARK_SIZES[0].biteRadius).toBeLessThanOrEqual(0.05);
    // Flat sprites sit behind the contact patch (never buried inside the tyre) and stay on the road
    expect(DRIFT_SPARK_TRAIL_M).toBeGreaterThanOrEqual(0.12);
    expect(DRIFT_SPARK_TRAIL_M).toBeLessThanOrEqual(0.3);
    // Every tyre spark is a "slim" needle (length-capped, 9:1 floor); only the chunky trick shards are not
    for (const s of DRIFT_SPARK_SIZES) expect(s.needleHalfWidth * 1.15).toBeLessThanOrEqual(DRIFT_NEEDLE_SLIM_HALF_WIDTH);
    // Boost / mini-turbo speed streaks: half the old width (0.020-0.032) and born clear of the tyre flank
    expect(BOOST_STREAK_HALF_WIDTH[1]).toBeLessThanOrEqual(0.016);
    expect(BOOST_STREAK_HALF_WIDTH[0]).toBeLessThan(BOOST_STREAK_HALF_WIDTH[1]);
    expect(BOOST_STREAK_HALF_WIDTH[1]).toBeLessThanOrEqual(DRIFT_NEEDLE_SLIM_HALF_WIDTH);
    expect(BOOST_STREAK_FLANK_CLEARANCE_M).toBeGreaterThanOrEqual(0.2); // > half a hero tyre's width
  });
});

// ---------------------------------------------------------------------------
// Preview hot-swap + GPU disposal + per-frame cost
// ---------------------------------------------------------------------------

describe('F9 preview hot-swap + GPU disposal', () => {
  it('rides on P1 only, retunes live and releases geometry / textures / materials once unbound', async () => {
    const map = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const tpl = mergedKart(map);
    const tplMesh = tpl.children[0] as THREE.Mesh;
    const disposed = { geo: 0, tex: 0, mat: 0, slotMat: 0 };
    tplMesh.geometry.addEventListener('dispose', () => disposed.geo++);
    map.addEventListener('dispose', () => disposed.tex++);
    (tplMesh.material as THREE.Material).addEventListener('dispose', () => disposed.mat++);

    const lib = new HeroKartLibrary({ autoManifest: false, loadModel: async () => tpl });
    lib.setManifest(null);
    const mgr = new KartModelManager({ heroLibrary: lib, label: 'turntable' });
    expect(await lib.loadPreviewFromUrl('blob:fake', 'mine.glb')).toBe(true);

    const p1 = createShowcaseKartView(); // slot 0 = the player's own pick
    mgr.poseShowcase(char(4), p1, 1, 0, 1 / 60);
    const rig = mgr.getHeroRigForKartIndex(0)!;
    expect(rig).toBeTruthy();
    expect(lib.getStats().bindsByLabel.turntable).toBe(1);
    const slotMat = (rig.instance.children[0] as THREE.Mesh).material as THREE.Material;
    slotMat.addEventListener('dispose', () => disposed.slotMat++);

    // Podium places (slots 1-3) never show the preview
    const podium = createShowcaseKartView();
    podium.slot = podium.id = 2;
    mgr.poseShowcase(char(4), podium, 2, 0, 1 / 60);
    expect(mgr.getHeroRigForKartIndex(2)).toBeNull();

    // Live retune: scale 2x doubles the fitted length (no re-clone)
    mgr.poseShowcase(char(4), p1, 3, 0, 1 / 60);
    const len1 = rig.shadowL;
    lib.tunePreview({ scale: 2, yawOffsetDeg: 0, yOffset: 0 });
    mgr.poseShowcase(char(4), p1, 4, 0, 1 / 60);
    expect(mgr.getHeroRigForKartIndex(0)).toBe(rig);
    expect(rig.shadowL).toBeCloseTo(len1 * 2, 4);
    expect(JSON.parse(lib.formatPreviewEntry('d-love'))['d-love'].scale).toBe(2);

    // Clear while bound: nothing is freed until the slot lets go
    lib.clearPreview();
    expect(disposed).toEqual({ geo: 0, tex: 0, mat: 0, slotMat: 0 });
    mgr.poseShowcase(char(4), p1, 5, 0, 1 / 60);
    expect(mgr.getHeroRigForKartIndex(0)).toBeNull();
    expect(disposed.geo).toBe(1);
    expect(disposed.tex).toBe(1);
    expect(disposed.mat).toBe(1);
    expect(disposed.slotMat).toBe(1);
    expect(lib.getStats().boundSlots).toBe(0);
  });

  it('manager dispose releases hero refs; steady frames skip all hero work (no re-resolve / re-clone)', async () => {
    const loadModel = vi.fn(async () => riggedKart());
    const lib = libWith({ karts: { josh: { glb: 'josh.glb' } } }, loadModel);
    const mgr = new KartModelManager({ heroLibrary: lib, label: 'race' });
    const v = await bindShowcase(mgr, 0, 1);
    const rig = mgr.getHeroRigForKartIndex(1);
    const resolve = vi.spyOn(lib, 'resolveAsset');
    const fitSpy = vi.spyOn(HeroKartRig.prototype, 'fit');
    for (let i = 10; i < 70; i++) mgr.poseShowcase(char(0), v, i, i / 60, 1 / 60);
    expect(resolve).not.toHaveBeenCalled();
    expect(fitSpy).not.toHaveBeenCalled();
    expect(mgr.getHeroRigForKartIndex(1)).toBe(rig);
    expect(lib.getStats().boundSlots).toBe(1);
    mgr.dispose();
    expect(lib.getStats().boundSlots).toBe(0);
    lib.dispose();
    expect(lib.getStats().liveAssets).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Lush Worlds & Props: drift pose + spark ladder
// ---------------------------------------------------------------------------
describe('power-slide pose + drift spark ladder', () => {
  const DEG = Math.PI / 180;

  it('draws a 22-28 deg slip the moment a drift is live, signed into the drift direction', () => {
    // The sim has barely started easing its own offset in: the drawn slide is already 22 deg
    expect(computeDriftSlipTarget('right', 0)).toBeCloseTo(-22 * DEG, 6);
    expect(computeDriftSlipTarget('left', 0)).toBeCloseTo(22 * DEG, 6);
    // A counter-steer shrinks the sim offset to 5 deg; the drawn slide never flattens out
    expect(computeDriftSlipTarget('right', -5 * DEG)).toBeCloseTo(-22 * DEG, 6);
    // Inside the band it simply follows the sim; past it, it is capped
    expect(computeDriftSlipTarget('left', 25 * DEG)).toBeCloseTo(25 * DEG, 6);
    expect(computeDriftSlipTarget('right', -30 * DEG)).toBeCloseTo(-28 * DEG, 6);
    expect(DRIFT_SLIP_MIN_RAD).toBeCloseTo(22 * DEG, 6);
    expect(DRIFT_SLIP_MAX_RAD).toBeCloseTo(28 * DEG, 6);
    // No drift: exactly the sim's offset (spin-outs / drift recovery are untouched)
    expect(computeDriftSlipTarget('none', 0.07)).toBe(0.07);
    expect(computeDriftSlipTarget('none', Number.NaN)).toBe(0);
  });

  it('snaps most of the slide in on frame 1, settles smoothly within 5 frames and eases out slower', () => {
    const target = computeDriftSlipTarget('right', 0);
    let slip = stepDriftSlip(0, target, true, 1 / 60);
    expect(slip).toBeLessThan(0);
    expect(Math.abs(slip)).toBeGreaterThan(Math.abs(target) * 0.45); // > 10 deg on frame 1
    expect(Math.abs(slip)).toBeLessThan(Math.abs(target)); // eased, never overshoots
    let prev = slip;
    for (let f = 2; f <= 5; f++) {
      slip = stepDriftSlip(slip, target, true, 1 / 60);
      expect(Math.abs(slip)).toBeGreaterThan(Math.abs(prev));
      prev = slip;
    }
    expect(Math.abs(slip)).toBeGreaterThan(Math.abs(target) * 0.95);
    // Frame-rate independent: two 120 Hz steps land where one 60 Hz step does
    const half = stepDriftSlip(stepDriftSlip(0, target, true, 1 / 120), target, true, 1 / 120);
    expect(half).toBeCloseTo(stepDriftSlip(0, target, true, 1 / 60), 9);
    // Release back to straight is gentler than the attack
    const released = stepDriftSlip(target, 0, false, 1 / 60);
    expect(Math.abs(released)).toBeGreaterThan(Math.abs(target) * 0.75);
    // The same follower drives the chassis roll (unit lean -> DRIFT_ROLL_RAD)
    expect(stepDriftSlip(0, 1, true, 1 / 60) * DRIFT_ROLL_RAD).toBeGreaterThan(0.07);
    expect(DRIFT_ROLL_RAD).toBeGreaterThan(6 * DEG);
    expect(DRIFT_ROLL_RAD).toBeLessThan(14 * DEG);
  });

  it('escalates sparks warm white -> electric cyan-blue -> orange-gold -> neon magenta-purple', () => {
    expect(DRIFT_SPARK_RGB).toHaveLength(4);
    expect(DRIFT_SPARK_ALT_RGB).toHaveLength(4);
    const [start, t1, t2, t3] = DRIFT_SPARK_RGB;
    // Drift start: warm white (every channel bright, red >= blue)
    expect(Math.min(...start)).toBeGreaterThan(0.8);
    expect(start[0]).toBeGreaterThanOrEqual(start[2]);
    // ...paired with a light blue second paint
    expect(DRIFT_SPARK_ALT_RGB[0][2]).toBeGreaterThan(DRIFT_SPARK_ALT_RGB[0][0]);
    // T1: electric cyan-blue
    expect(t1[2]).toBeGreaterThan(0.9);
    expect(t1[1]).toBeGreaterThan(0.5);
    expect(t1[0]).toBeLessThan(0.25);
    // T2: blazing orange-gold
    expect(t2[0]).toBeGreaterThan(0.9);
    expect(t2[1]).toBeGreaterThan(0.35);
    expect(t2[1]).toBeLessThan(0.75);
    expect(t2[2]).toBeLessThan(0.2);
    // T3: neon magenta-purple
    expect(t3[0]).toBeGreaterThan(0.85);
    expect(t3[2]).toBeGreaterThan(0.8);
    expect(t3[1]).toBeLessThan(0.3);
    // No stage may be mistaken for its neighbour
    for (let i = 1; i < DRIFT_SPARK_RGB.length; i++) {
      const a = DRIFT_SPARK_RGB[i - 1];
      const b = DRIFT_SPARK_RGB[i];
      expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeGreaterThan(0.6);
    }
  });
});

// ---------------------------------------------------------------------------
// Lush Worlds & Props: arches / ring gates / gantry never wipe across the chase camera
// ---------------------------------------------------------------------------
describe('span structures clear the chase-camera corridor', () => {
  const CAMERA_BUFFER = 4.4; // SCENERY_CAMERA_CLEARANCE_BUFFER
  /** Widest strip a kart can actually drive on that side (same rule as the scenery test). */
  const corridor = (sm: { halfWidth: number; offroadMargin: number }, wall: boolean): number =>
    wall ? sm.halfWidth + 2.0 : sm.halfWidth + Math.max(4.5, sm.offroadMargin);

  it('plants every authored arch leg and ring-gate hoop outside corridor + camera buffer on all 48 tracks (normal + mirror)', () => {
    expect(TRACKS).toHaveLength(48);
    expect(SPAN_CLEAR_HEIGHT_M).toBeGreaterThanOrEqual(8); // well above the 1.75 m chase camera
    let built = 0;
    let authored = 0;
    for (const track of TRACKS) {
      for (const mirror of [false, true]) {
        const compiled = compileTrackSpline(track, mirror, 256);
        for (const sc of track.scenery) {
          if (sc.kind !== 'arch' && sc.kind !== 'ringGate') continue;
          const placed = resolveSafeSceneryPlacement(compiled, sc);
          if (!placed) continue;
          authored++;
          const sm = placed.sample;
          const clear = computeSpanClearHalfWidth(compiled, sm);
          let foot: number;
          let legR: number;
          if (sc.kind === 'arch') {
            legR = getArchLegRadius(getArchTubeRadius(clear));
            foot = computeSpanFootOffset(compiled, sm, legR);
          } else {
            const scale = computeRingGateScale(clear);
            legR = getRingGateLegRadius(scale);
            foot = getRingGateFootOffset(scale);
          }
          if (!isSpanPlaceable(compiled, sm, foot, legR)) continue; // skipped, never squeezed in
          built++;
          // The leg's INNER surface (glow shell included) is outside both sides' corridor + buffer
          const inner = foot - legR;
          expect(inner).toBeGreaterThanOrEqual(clear - 1e-9);
          expect(inner).toBeGreaterThanOrEqual(corridor(sm, sm.wallLeft) + CAMERA_BUFFER - 1e-9);
          expect(inner).toBeGreaterThanOrEqual(corridor(sm, sm.wallRight) + CAMERA_BUFFER - 1e-9);
          // ...and of every sample within 10 m of track either way (a widening road cannot catch a leg)
          for (const other of compiled.samples) {
            let d = Math.abs(other.s - sm.s);
            if (d > 0.5) d = 1 - d;
            if (d * compiled.totalLength > 10) continue;
            expect(inner).toBeGreaterThanOrEqual(
              Math.max(corridor(other, other.wallLeft), corridor(other, other.wallRight)) + CAMERA_BUFFER - 1e-9
            );
          }
        }
      }
    }
    expect(authored).toBeGreaterThan(100);
    // Nearly every authored span survives the widening (a handful land on a neighbouring road)
    expect(built).toBeGreaterThan(authored * 0.9);
  });

  it('keeps the clearance rule itself honest anywhere on any track, and the gantry towers on the same buffer', () => {
    for (const track of TRACKS) {
      for (const mirror of [false, true]) {
        const compiled = compileTrackSpline(track, mirror, 256);
        for (let i = 0; i < compiled.samples.length; i += 8) {
          const sm = compiled.samples[i];
          const clear = computeSpanClearHalfWidth(compiled, sm);
          expect(clear).toBeGreaterThanOrEqual(
            Math.max(corridor(sm, sm.wallLeft), corridor(sm, sm.wallRight)) + CAMERA_BUFFER - 1e-9
          );
          // Arch: thicker hoops are pushed further out, never inward
          const legR = getArchLegRadius(getArchTubeRadius(clear));
          expect(legR).toBeGreaterThan(0.7);
          expect(computeSpanFootOffset(compiled, sm, legR) - legR).toBeCloseTo(clear, 9);
          // Ring gate: the hoop meets the road plane outside the clear half-width
          const scale = computeRingGateScale(clear);
          expect(getRingGateFootOffset(scale) - getRingGateLegRadius(scale)).toBeGreaterThanOrEqual(clear);
        }
        // Start/finish gantry: tower inner face (0.7 half-width) outside the barrier + camera buffer
        const offset = computeGantryTowerOffset(compiled);
        const L = compiled.totalLength;
        for (const sm of compiled.samples) {
          if (Math.min(sm.s, 1 - sm.s) * L > 14) continue;
          for (const wall of [sm.wallLeft, sm.wallRight]) {
            const barrierOuter = sm.halfWidth + 1.35 + (wall ? 0.48 : sm.offroadMargin + 0.6);
            expect(offset - 0.7).toBeGreaterThanOrEqual(barrierOuter + CAMERA_BUFFER - 1e-9);
          }
        }
      }
    }
  });
});
