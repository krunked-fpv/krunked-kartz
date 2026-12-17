import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHARACTERS, TRACKS } from '../src/data/index.js';
import { compileTrackSpline, getTasteDisplayName } from '../src/contracts/index.js';
import {
  DRIFT_ROLL_RAD,
  DRIFT_SLIP_MAX_RAD,
  DRIFT_SLIP_MIN_RAD,
  KartModelManager,
  computeDriftSlipTarget,
  getChassisFxAnchors,
  stepDriftSlip,
} from '../src/render/kartModels.js';
import { DRIFT_SPARK_ALT_RGB, DRIFT_SPARK_RGB } from '../src/render/vfxPool.js';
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
  HERO_INK_NORMAL_ATTRIBUTE,
  HERO_KART_SLUGS,
  HeroKartLibrary,
  HeroKartRig,
  buildStudioEnvironmentScene,
  computeHeroNormalization,
  createHeroCelRigUniforms,
  createHeroCelUniforms,
  createHeroGoldenMaterial,
  createHeroTierMaterial,
  detectHeroRigMode,
  ensureHeroInkNormals,
  findHeroRigNodes,
  formatHeroManifestEntry,
  getHeroCelVariant,
  heroCelProgramKey,
  heroSlugForSlot,
  heroTierForSlot,
  injectHeroCelFragment,
  installHeroCelShader,
  parseHeroKartEntry,
  parseHeroKartManifest,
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
    // Only the hero body and its inverted-hull ink line draw (no procedural part leaks through)
    expect(visibleMeshes.map((m) => m.name).sort()).toEqual(['body', 'ink:body']);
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
    expect(t0.clearcoat).toBeGreaterThan(0.5);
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
// Cel-ink shading + inverted-hull outline
// ---------------------------------------------------------------------------

describe('cel-ink shader + ink outline', () => {
  const PHYSICAL_FRAG = THREE.ShaderLib.physical.fragmentShader;
  const src = () => new THREE.MeshStandardMaterial({ name: 'paint', color: 0x2255aa });

  it('tags every tier / rubber / golden variant and gives each its own program key (clones keep the tag)', () => {
    const t0 = createHeroTierMaterial(src(), 0, false);
    const t1 = createHeroTierMaterial(src(), 1, false);
    const t2 = createHeroTierMaterial(src(), 2, false);
    const rubber = createHeroTierMaterial(src(), 2, true);
    const gold = createHeroGoldenMaterial(t1);
    expect(getHeroCelVariant(t0)).toEqual({ tier: 0, rubber: false, golden: false });
    expect(getHeroCelVariant(t2.clone())).toEqual({ tier: 2, rubber: false, golden: false });
    expect(getHeroCelVariant(rubber)).toEqual({ tier: 2, rubber: true, golden: false });
    expect(getHeroCelVariant(gold)).toEqual({ tier: 1, rubber: false, golden: true });
    expect(getHeroCelVariant(t1).golden).toBe(false); // the base is never mutated by the golden clone
    const keys = [t0, t1, t2, rubber, gold].map((m) => heroCelProgramKey(getHeroCelVariant(m)));
    expect(new Set(keys).size).toBe(5);
    expect(getHeroCelVariant(new THREE.MeshPhysicalMaterial())).toEqual({ tier: 0, rubber: false, golden: false });
  });

  it('injects stepped bands, glints and the era rim into the stock physical shader exactly once', () => {
    expect(PHYSICAL_FRAG).toContain('#include <common>');
    expect(PHYSICAL_FRAG).toContain('#include <opaque_fragment>');
    const base = injectHeroCelFragment(PHYSICAL_FRAG, { tier: 0, rubber: false, golden: false });
    const metal = injectHeroCelFragment(PHYSICAL_FRAG, { tier: 1, rubber: false, golden: false });
    const trim = injectHeroCelFragment(PHYSICAL_FRAG, { tier: 2, rubber: false, golden: false });
    const gold = injectHeroCelFragment(PHYSICAL_FRAG, { tier: 0, rubber: false, golden: true });
    const rubber = injectHeroCelFragment(PHYSICAL_FRAG, { tier: 0, rubber: true, golden: false });
    for (const frag of [base, metal, trim, gold, rubber]) {
      expect(frag.split('uniform vec3 uCelRimA;')).toHaveLength(2);
      expect(frag.split('outgoingLight = celCol + totalEmissiveRadiance;')).toHaveLength(2);
      // The cel block runs on the finished PBR result, right before the opaque write + sRGB + fog
      expect(frag.indexOf('celCol + totalEmissiveRadiance')).toBeLessThan(frag.indexOf('#include <opaque_fragment>'));
      expect(frag.indexOf('celCol + totalEmissiveRadiance')).toBeGreaterThan(frag.indexOf('vec3 outgoingLight ='));
      expect(frag.indexOf('#include <opaque_fragment>')).toBeLessThan(frag.indexOf('#include <fog_fragment>'));
      // Balanced preprocessor + braces (a cheap guard against a broken edit)
      const count = (re: RegExp) => (frag.match(re) ?? []).length;
      expect(count(/^\s*#if/gm)).toBe(count(/^\s*#endif/gm));
      expect(count(/\{/g)).toBe(count(/\}/g));
    }
    expect(base).toContain('#define CEL_TIER 0');
    expect(metal).toContain('#define CEL_TIER 1');
    expect(trim).toContain('#define CEL_TIER 2');
    expect(gold).toContain('#define CEL_GOLDEN');
    expect(base).not.toContain('#define CEL_GOLDEN');
    expect(rubber).toContain('#define CEL_RUBBER');
    // The painted texture is the base band verbatim: albedo is never desaturated or replaced
    expect(base).toContain('vec3 celAlbedo = diffuseColor.rgb;');
    expect(base).toContain('celCol = mix( celCol, celAlbedo, celMid );');
    // Unknown shader layouts are left alone instead of half-patched
    expect(injectHeroCelFragment('void main() {}', { tier: 0, rubber: false, golden: false })).toBe('void main() {}');
  });

  it('binds the shared era uniforms by reference so one setCelEra() retints every hero material', () => {
    const shared = createHeroCelUniforms('vr');
    const rigU = createHeroCelRigUniforms();
    const a = createHeroTierMaterial(src(), 0, false);
    const b = createHeroTierMaterial(src(), 2, false);
    installHeroCelShader(a, shared, rigU);
    installHeroCelShader(b, shared, rigU);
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
    expect(sa.uniforms.uCelAura).toBe(rigU.uCelAura);
    expect(sa.fragmentShader).toContain('#define CEL_TIER 0');
    expect(sb.fragmentShader).toContain('#define CEL_TIER 2');
    // Era palettes: electric VR, warm gold Super 16-bit, sunset amber Advance, stadium-sky Ultra 64
    const rim = (era: keyof typeof HERO_CEL_PALETTES) => new THREE.Color().setHex(HERO_CEL_PALETTES[era].rimA);
    expect(shared.uCelRimA.value.getHex()).toBe(HERO_CEL_PALETTES.vr.rimA);
    expect(rim('vr').b).toBeGreaterThan(rim('vr').r * 4); // cyan
    expect(rim('super16').r).toBeGreaterThan(rim('super16').b * 2); // gold
    expect(rim('advance').r).toBeGreaterThan(rim('advance').b * 4); // amber
    expect(rim('ultra64').b).toBeGreaterThan(rim('ultra64').r); // sky
    expect(new Set(Object.values(HERO_CEL_PALETTES).map((p) => p.rimA)).size).toBe(5);
  });

  it('welds split vertices into smooth hull normals (no cracked outline on UV seams / hard edges)', () => {
    const geo = new THREE.BoxGeometry(1, 2, 3); // 24 verts: every corner is split 3 ways
    expect(ensureHeroInkNormals(geo)).toBe(true);
    const out = geo.getAttribute(HERO_INK_NORMAL_ATTRIBUTE);
    const pos = geo.getAttribute('position');
    expect(out.count).toBe(pos.count);
    const byCorner = new Map<string, string>();
    for (let i = 0; i < pos.count; i++) {
      const n = new THREE.Vector3(out.getX(i), out.getY(i), out.getZ(i));
      expect(n.length()).toBeCloseTo(1, 5);
      // Points outward along every axis of its corner
      expect(Math.sign(n.x)).toBe(Math.sign(pos.getX(i)));
      expect(Math.sign(n.y)).toBe(Math.sign(pos.getY(i)));
      expect(Math.sign(n.z)).toBe(Math.sign(pos.getZ(i)));
      const key = `${pos.getX(i)},${pos.getY(i)},${pos.getZ(i)}`;
      const val = `${n.x.toFixed(5)},${n.y.toFixed(5)},${n.z.toFixed(5)}`;
      if (byCorner.has(key)) expect(byCorner.get(key)).toBe(val);
      byCorner.set(key, val);
    }
    expect(byCorner.size).toBe(8);
    const attr = geo.getAttribute(HERO_INK_NORMAL_ATTRIBUTE);
    ensureHeroInkNormals(geo);
    expect(geo.getAttribute(HERO_INK_NORMAL_ATTRIBUTE)).toBe(attr); // computed once per cached geometry
    expect(ensureHeroInkNormals(new THREE.BufferGeometry())).toBe(false);
  });

  it('wraps each hero mesh in one BackSide ink hull that tracks aura / golden / flash and frees with the rig', async () => {
    const lib = libWith({ karts: { josh: { glb: 'josh.glb' }, scott: { glb: 'scott.glb' } } }, async (url) =>
      /scott/.test(url) ? riggedKart() : mergedKart()
    );
    const mgr = new KartModelManager({ heroLibrary: lib });
    const v = await bindShowcase(mgr, 0, 1);
    const rig = mgr.getHeroRigForKartIndex(1)!;
    const body = rig.instance.children[0] as THREE.Mesh;
    expect(rig.inkMeshes).toHaveLength(1);
    const ink = rig.inkMeshes[0];
    expect(ink.parent).toBe(body); // rides every pose of its mesh (Mode B wheels / driver included)
    expect(ink.geometry).toBe(body.geometry); // shared: zero extra vertex memory per slot
    expect(ink.material).toBe(rig.inkMaterial);
    expect(rig.inkMaterial.side).toBe(THREE.BackSide);
    expect(rig.inkMaterial.vertexShader).toContain(HERO_INK_NORMAL_ATTRIBUTE);
    expect(body.geometry.getAttribute(HERO_INK_NORMAL_ATTRIBUTE)).toBeTruthy();
    const inkCol = rig.inkMaterial.uniforms.uInkColor.value as THREE.Color;
    const baseInk = new THREE.Color().setHex(CEL_INK_HEX, THREE.LinearSRGBColorSpace);
    expect(inkCol.getHex(THREE.LinearSRGBColorSpace)).toBe(baseInk.getHex(THREE.LinearSRGBColorSpace));
    // The per-slot paint compiles the cel shader (clone() alone would have dropped the hook)
    const paint = body.material as THREE.MeshPhysicalMaterial;
    expect(paint.customProgramCacheKey()).toBe(heroCelProgramKey({ tier: 0, rubber: false, golden: false }));

    // Tier-3 drift: the ink line glows with the aura instead of staying black
    v.driftState = 'right';
    v.driftTier = 3;
    mgr.poseShowcase(char(0), v, 10, 0.2, 1 / 60);
    // (tier 3 of the drift ladder is neon magenta-purple: hot red + blue, almost no green)
    expect(inkCol.r).toBeGreaterThan(0.5);
    expect(inkCol.b).toBeGreaterThan(inkCol.g * 2);
    expect(inkCol.r).toBeGreaterThan(inkCol.g * 2);
    // Golden Invincibility: gold keyline + golden cel variant on the swapped clone
    v.driftState = 'none';
    v.driftTier = 0;
    v.goldenTimer = 8;
    mgr.poseShowcase(char(0), v, 11, 0.5, 1 / 60);
    expect(inkCol.r).toBeCloseTo(0.36, 5);
    expect(inkCol.b).toBeLessThan(0.05);
    expect((body.material as THREE.Material).customProgramCacheKey()).toBe(
      heroCelProgramKey({ tier: 0, rubber: false, golden: true })
    );
    v.goldenTimer = 0;
    v.hitFlashTimer = 1;
    mgr.poseShowcase(char(0), v, 12, 0.6, 1 / 60);
    expect(inkCol.r).toBeGreaterThan(0.5);
    expect(inkCol.b).toBeGreaterThan(0.5);
    v.hitFlashTimer = 0;
    mgr.poseShowcase(char(0), v, 13, 0.7, 1 / 60);
    expect(inkCol.getHex(THREE.LinearSRGBColorSpace)).toBe(baseInk.getHex(THREE.LinearSRGBColorSpace));

    // Distant rivals drop the hull draw; the tiny mirror inset thickens it instead
    const far = new THREE.Vector3(0, 2, 400);
    mgr.orientForCamera(far, -1, 0);
    expect(ink.visible).toBe(false);
    mgr.orientForCamera(far, -1, 1);
    expect(ink.visible).toBe(true);
    expect(rig.inkMaterial.uniforms.uInkScale.value).toBeGreaterThan(2);
    mgr.orientForCamera(new THREE.Vector3(0, 2, 6), -1, 0);
    expect(ink.visible).toBe(true);
    expect(rig.inkMaterial.uniforms.uInkScale.value).toBe(1);

    // Tiers keep their own keyline; Mode B gets one hull per split mesh
    await bindShowcase(mgr, 22, 2);
    const trim = mgr.getHeroRigForKartIndex(2)!;
    expect(trim.tier).toBe(2);
    expect(trim.inkMeshes).toHaveLength(8); // chassis, 4 wheels, steering wheel, driver, head
    const trimInk = trim.inkMaterial.uniforms.uInkColor.value as THREE.Color;
    expect(trimInk.r).toBeGreaterThan(trimInk.b * 4); // bronze, not navy

    let inkDisposed = 0;
    trim.inkMaterial.addEventListener('dispose', () => inkDisposed++);
    const hulls = trim.inkMeshes.slice();
    mgr.dispose();
    expect(inkDisposed).toBe(1);
    expect(hulls.every((h) => h.parent === null)).toBe(true);
    expect(lib.getStats().boundSlots).toBe(0);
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
