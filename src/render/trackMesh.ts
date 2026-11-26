// ============================================================================
// KRUNKED KARTZ — 3D TRACK & BATTLE ARENA GEOMETRY BUILDER
// Builds complete, watertight, retro-3D tracks from CompiledTrack and full
// Battle Arenas (including cyber Cage Manifolds) from ArenaDef.
// Zero void tears, vertex-aligned UVs, nearest-filtered pixel textures,
// instanced scenery props, animated boost pads & prism color-switch strips.
// ============================================================================

import * as THREE from 'three';
import {
  GroundType,
  type ArenaDef,
  type GroundTypeId,
  type SceneryAnchor,
  type SceneryKind,
  type TrackDef,
} from '../contracts/index.js';
import {
  sampleSplineAtS,
  splinePointWorldPos,
  type CompiledTrack,
  type SplineSample,
} from '../contracts/splineMath.js';
import {
  createArenaFloorTexture,
  createBillboardTexture,
  createBoostPadTexture,
  createColorSwitchTexture,
  createCurbTexture,
  createGantryBannerTexture,
  createOffroadTexture,
  createRampTexture,
  createRoadTexture,
  createStartLineTexture,
} from '../assets/proceduralArt.js';

export interface SceneGeometryHandle {
  root: THREE.Group;
  update: (timeSec: number, colorSwitchPhase: number) => void;
  dispose: () => void;
}

class ResourceTracker {
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  trackTex<T extends THREE.Texture>(t: T): T {
    this.textures.push(t);
    return t;
  }

  disposeAll(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.textures.length = 0;
  }
}

function surfaceTintColor(surface: GroundTypeId, target: THREE.Color): THREE.Color {
  switch (surface) {
    case GroundType.Ice:
      return target.set('#b8f4ff');
    case GroundType.Snow:
      return target.set('#f2f8ff');
    case GroundType.Sand:
      return target.set('#f7dfa8');
    case GroundType.Water:
    case GroundType.ShallowWater:
      return target.set('#6ad8ff');
    case GroundType.Lava:
      return target.set('#ff7b3b');
    case GroundType.Grass:
      return target.set('#c4f5be');
    case GroundType.BoostZone:
      return target.set('#fff39e');
    case GroundType.RechargeZone:
      return target.set('#96ffcb');
    case GroundType.Conveyor:
      return target.set('#c9d4ff');
    default:
      return target.set('#ffffff');
  }
}

/**
 * Helper to create an indexed ribbon BufferGeometry along the closed track loop.
 * Triangle winding (L0, R0, L1) and (R0, R1, L1) faces +N (UP) in our right-handed frame.
 */
function buildClosedRibbonGeometry(
  samples: readonly SplineSample[],
  computeLeft: (sm: SplineSample, idx: number, out: THREE.Vector3) => void,
  computeRight: (sm: SplineSample, idx: number, out: THREE.Vector3) => void,
  vScale: number,
  colorFn?: (sm: SplineSample, out: THREE.Color) => void,
  skipSegmentFn?: (sm: SplineSample, nextSm: SplineSample) => boolean
): THREE.BufferGeometry {
  const n = samples.length;
  const ringCount = n + 1; // duplicate seam ring for clean closed UVs
  const positions = new Float32Array(ringCount * 2 * 3);
  const normals = new Float32Array(ringCount * 2 * 3);
  const uvs = new Float32Array(ringCount * 2 * 2);
  const colors = colorFn ? new Float32Array(ringCount * 2 * 3) : null;
  const indices: number[] = [];

  const leftV = new THREE.Vector3();
  const rightV = new THREE.Vector3();
  const tmpCol = new THREE.Color();
  const totalLen =
    n > 1
      ? samples[n - 1].dist +
        Math.hypot(
          samples[0].x - samples[n - 1].x,
          samples[0].y - samples[n - 1].y,
          samples[0].z - samples[n - 1].z
        )
      : 1;

  for (let i = 0; i < ringCount; i++) {
    const idx = i % n;
    const sm = samples[idx];
    const dist = i === n ? totalLen : sm.dist;

    computeLeft(sm, idx, leftV);
    computeRight(sm, idx, rightV);

    const vBase = i * 2;
    const pBase = vBase * 3;
    positions[pBase] = leftV.x;
    positions[pBase + 1] = leftV.y;
    positions[pBase + 2] = leftV.z;
    positions[pBase + 3] = rightV.x;
    positions[pBase + 4] = rightV.y;
    positions[pBase + 5] = rightV.z;

    normals[pBase] = sm.nx;
    normals[pBase + 1] = sm.ny;
    normals[pBase + 2] = sm.nz;
    normals[pBase + 3] = sm.nx;
    normals[pBase + 4] = sm.ny;
    normals[pBase + 5] = sm.nz;

    const uvBase = vBase * 2;
    const vCoord = dist / Math.max(0.5, vScale);
    uvs[uvBase] = 0;
    uvs[uvBase + 1] = vCoord;
    uvs[uvBase + 2] = 1;
    uvs[uvBase + 3] = vCoord;

    if (colors && colorFn) {
      colorFn(sm, tmpCol);
      colors[pBase] = tmpCol.r;
      colors[pBase + 1] = tmpCol.g;
      colors[pBase + 2] = tmpCol.b;
      colors[pBase + 3] = tmpCol.r;
      colors[pBase + 4] = tmpCol.g;
      colors[pBase + 5] = tmpCol.b;
    }

    if (i < n) {
      const nextSm = samples[(idx + 1) % n];
      if (!skipSegmentFn || !skipSegmentFn(sm, nextSm)) {
        const l0 = vBase;
        const r0 = vBase + 1;
        const l1 = vBase + 2;
        const r1 = vBase + 3;
        indices.push(l0, r0, l1, r0, r1, l1);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (colors) {
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Extrudes crisp rectangular guardrail walls along segments where `enabledFn(sm)` is true.
 */
function buildWallExtrusionGeometry(
  samples: readonly SplineSample[],
  side: -1 | 1,
  offsetFromCenter: (sm: SplineSample) => number,
  height: number,
  thickness: number,
  enabledFn: (sm: SplineSample) => boolean
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const n = samples.length;

  const pushQuad = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    d: THREE.Vector3,
    v0: number,
    v1: number
  ): void => {
    const base = positions.length / 3;
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
    uvs.push(0, v0, 1, v0, 1, v1, 0, v1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  const pIn0 = new THREE.Vector3();
  const pOut0 = new THREE.Vector3();
  const pInTop0 = new THREE.Vector3();
  const pOutTop0 = new THREE.Vector3();
  const pIn1 = new THREE.Vector3();
  const pOut1 = new THREE.Vector3();
  const pInTop1 = new THREE.Vector3();
  const pOutTop1 = new THREE.Vector3();

  const fillRing = (
    sm: SplineSample,
    vIn: THREE.Vector3,
    vOut: THREE.Vector3,
    vInTop: THREE.Vector3,
    vOutTop: THREE.Vector3
  ): void => {
    const off = offsetFromCenter(sm);
    const inOff = side * off;
    const outOff = side * (off + thickness);
    vIn.set(sm.x + sm.rx * inOff, sm.y + sm.ry * inOff - 0.1, sm.z + sm.rz * inOff);
    vOut.set(sm.x + sm.rx * outOff, sm.y + sm.ry * outOff - 0.1, sm.z + sm.rz * outOff);
    vInTop.set(vIn.x + sm.nx * (height + 0.1), vIn.y + sm.ny * (height + 0.1), vIn.z + sm.nz * (height + 0.1));
    vOutTop.set(vOut.x + sm.nx * (height + 0.1), vOut.y + sm.ny * (height + 0.1), vOut.z + sm.nz * (height + 0.1));
  };

  for (let i = 0; i < n; i++) {
    const s0 = samples[i];
    const s1 = samples[(i + 1) % n];
    if (!enabledFn(s0)) continue;

    fillRing(s0, pIn0, pOut0, pInTop0, pOutTop0);
    fillRing(s1, pIn1, pOut1, pInTop1, pOutTop1);

    const v0 = s0.dist / 6;
    const v1 = (i === n - 1 ? s0.dist + 2 : s1.dist) / 6;

    if (side === 1) {
      // Right wall: inner face looks -R (left toward road), outer looks +R
      pushQuad(pIn0, pInTop0, pInTop1, pIn1, v0, v1);
      pushQuad(pOutTop0, pOut0, pOut1, pOutTop1, v0, v1);
      pushQuad(pInTop0, pOutTop0, pOutTop1, pInTop1, v0, v1);
    } else {
      // Left wall: inner face looks +R (right toward road), outer looks -R
      pushQuad(pInTop0, pIn0, pIn1, pInTop1, v0, v1);
      pushQuad(pOut0, pOutTop0, pOutTop1, pOut1, v0, v1);
      pushQuad(pOutTop0, pInTop0, pInTop1, pOutTop1, v0, v1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Helper to orient a 3D object aligned with a SplineSample's (R, N, T) basis.
 */
function setBasisFromSample(obj: THREE.Object3D, sm: SplineSample): void {
  // Basis columns: X = -R (so local +Z = T forward, +Y = N up, +X = N x T = -R? Wait!)
  // Check right-handedness: In our world, R x T = N, so T x N = R, N x R = T -> (R, T, N) is right-handed!
  // For standard Three.js object where +Z = forward (T), +Y = up (N):
  // +X = Y x Z = N x T = -R!
  const m = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(-sm.rx, -sm.ry, -sm.rz),
    new THREE.Vector3(sm.nx, sm.ny, sm.nz),
    new THREE.Vector3(sm.tx, sm.ty, sm.tz)
  );
  obj.quaternion.setFromRotationMatrix(m);
}

/**
 * Creates a crisp 3D wedge geometry rising along +Z (from z = -len/2 at y=0 to z = +len/2 at y=height).
 */
function createWedgeRampGeometry(width: number, height: number, length: number): THREE.BufferGeometry {
  const hw = width * 0.5;
  const hl = length * 0.5;
  // Vertices:
  // Back-bottom (low start at -Z): BL(-hw,0,-hl), BR(hw,0,-hl)
  // Front-bottom (+Z): FL(-hw,0,hl), FR(hw,0,hl)
  // Front-top (+Z launch lip): TL(-hw,height,hl), TR(hw,height,hl)
  const positions = new Float32Array([
    // Sloped top deck (CCW facing +Y, -Z)
    -hw, 0, -hl,  -hw, height, hl,   hw, height, hl,
    -hw, 0, -hl,   hw, height, hl,   hw, 0, -hl,
    // Front vertical face (CCW facing +Z)
    -hw, 0, hl,    hw, 0, hl,        hw, height, hl,
    -hw, 0, hl,    hw, height, hl,  -hw, height, hl,
    // Left triangular side (CCW facing -X)
    -hw, 0, -hl,  -hw, 0, hl,       -hw, height, hl,
    // Right triangular side (CCW facing +X)
    hw, 0, -hl,    hw, height, hl,   hw, 0, hl,
  ]);
  const uvs = new Float32Array([
    0, 0,  0, 1,  1, 1,
    0, 0,  1, 1,  1, 0,
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  1, 0,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the iconic Start/Finish Checkered Line & Overhead `KRUNKED KARTZ` Gantry Arch.
 */
function buildStartGantry(
  track: TrackDef,
  compiled: CompiledTrack,
  tracker: ResourceTracker
): THREE.Group {
  const group = new THREE.Group();
  const s0 = sampleSplineAtS(compiled, 0);
  const hw = s0.halfWidth;

  const anchor = new THREE.Group();
  anchor.position.set(s0.x, s0.y, s0.z);
  setBasisFromSample(anchor, s0);

  // Checkered start line strip slightly above road
  const lineTex = tracker.trackTex(createStartLineTexture());
  lineTex.repeat.set(Math.max(2, Math.round(hw / 3)), 1);
  const lineGeo = tracker.trackGeo(new THREE.PlaneGeometry(hw * 2, 3.2));
  lineGeo.rotateX(-Math.PI / 2);
  const lineMat = tracker.trackMat(
    new THREE.MeshLambertMaterial({
      map: lineTex,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  const lineMesh = new THREE.Mesh(lineGeo, lineMat);
  lineMesh.position.y = 0.045;
  anchor.add(lineMesh);

  // Twin side gantry towers
  const towerDist = hw + 2.1;
  const towerH = 9.2;
  const towerGeo = tracker.trackGeo(new THREE.BoxGeometry(1.4, towerH, 1.4));
  const towerMat = tracker.trackMat(
    new THREE.MeshLambertMaterial({ color: track.theme.wallColor })
  );
  const accentMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({ color: track.theme.accentGlow })
  );
  const bandGeo = tracker.trackGeo(new THREE.BoxGeometry(1.56, 0.55, 1.56));

  for (const side of [-1, 1]) {
    const tower = new THREE.Mesh(towerGeo, towerMat);
    tower.position.set(side * towerDist, towerH * 0.5 - 0.4, 0);
    anchor.add(tower);

    for (let b = 0; b < 3; b++) {
      const band = new THREE.Mesh(bandGeo, accentMat);
      band.position.set(side * towerDist, 1.8 + b * 2.8, 0);
      anchor.add(band);
    }
  }

  // Overhead span beam + double-sided KRUNKED KARTZ pixel banner
  const spanW = towerDist * 2 + 1.4;
  const beamGeo = tracker.trackGeo(new THREE.BoxGeometry(spanW, 1.0, 1.1));
  const beam = new THREE.Mesh(beamGeo, towerMat);
  beam.position.set(0, towerH - 0.5, 0);
  anchor.add(beam);

  const bannerW = Math.min(hw * 1.92, 18);
  const bannerH = bannerW * 0.25;
  const bannerTex = tracker.trackTex(createGantryBannerTexture(track.name, track.theme));
  const bannerGeo = tracker.trackGeo(new THREE.PlaneGeometry(bannerW, bannerH));
  const bannerMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({ map: bannerTex, side: THREE.DoubleSide })
  );

  const frontBanner = new THREE.Mesh(bannerGeo, bannerMat);
  frontBanner.position.set(0, towerH - 0.5, -0.62);
  frontBanner.rotation.y = Math.PI; // readable by karts approaching start line from behind (-Z)
  anchor.add(frontBanner);

  const backBanner = new THREE.Mesh(bannerGeo, bannerMat);
  backBanner.position.set(0, towerH - 0.5, 0.62);
  anchor.add(backBanner);

  // Starting light pod underneath beam
  const podGeo = tracker.trackGeo(new THREE.BoxGeometry(3.4, 0.75, 0.75));
  const podMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#141726' }));
  const pod = new THREE.Mesh(podGeo, podMat);
  pod.position.set(0, towerH - 1.55, -0.2);
  anchor.add(pod);

  const bulbGeo = tracker.trackGeo(new THREE.SphereGeometry(0.24, 8, 6));
  const bulbColors = ['#ff2e4c', '#ffbd2e', '#32ff6a'];
  for (let i = 0; i < 3; i++) {
    const bulbMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: bulbColors[i] }));
    const bulb = new THREE.Mesh(bulbGeo, bulbMat);
    bulb.position.set((i - 1) * 0.95, towerH - 1.55, -0.55);
    anchor.add(bulb);
  }

  group.add(anchor);
  return group;
}

/**
 * Populates instanced & grouped scenery props for all 16 SceneryKind types!
 */
function buildSceneryProps(
  track: TrackDef,
  compiled: CompiledTrack,
  tracker: ResourceTracker,
  animatedObjects: THREE.Object3D[]
): THREE.Group {
  const group = new THREE.Group();
  const byKind = new Map<SceneryKind, Array<{ anchor: SceneryAnchor; x: number; y: number; z: number; yaw: number; scale: number; sm: SplineSample }>>();

  for (const sc of track.scenery) {
    const pos = splinePointWorldPos(compiled, sc.s, sc.lateralMult);
    const list = byKind.get(sc.kind) ?? [];
    list.push({
      anchor: sc,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      yaw: pos.yaw,
      scale: sc.scale ?? 1.0,
      sm: pos.sample,
    });
    byKind.set(sc.kind, list);
  }

  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();

  const makeInstanced = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    items: Array<{ x: number; y: number; z: number; yaw: number; scale: number; anchor: SceneryAnchor }>,
    setup: (item: { x: number; y: number; z: number; yaw: number; scale: number; anchor: SceneryAnchor }, idx: number, obj: THREE.Object3D) => void,
    colorFn?: (item: { anchor: SceneryAnchor }, idx: number, out: THREE.Color) => void
  ): THREE.InstancedMesh => {
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    for (let i = 0; i < items.length; i++) {
      setup(items[i], i, dummy);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (colorFn) {
        colorFn(items[i], i, tmpColor);
        mesh.setColorAt(i, tmpColor);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh);
    return mesh;
  };

  // --- TREE ---
  const trees = byKind.get('tree');
  if (trees && trees.length > 0) {
    const trunkGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.45, 0.65, 3.8, 6));
    const trunkMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#6b4226' }));
    const crownGeo = tracker.trackGeo(new THREE.DodecahedronGeometry(2.3, 0));
    const crownMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#ffffff' }));
    makeInstanced(trunkGeo, trunkMat, trees, (it, _, o) => {
      o.position.set(it.x, it.y + 1.9 * it.scale, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
    makeInstanced(
      crownGeo,
      crownMat,
      trees,
      (it, i, o) => {
        o.position.set(it.x, it.y + 4.9 * it.scale, it.z);
        o.rotation.set(0, i * 1.1, 0);
        o.scale.set(it.scale, it.scale * 1.12, it.scale);
      },
      (it, i, c) => c.set(it.anchor.color ?? (i % 2 === 0 ? '#2fa84f' : '#248f3e'))
    );
  }

  // --- PINE ---
  const pines = byKind.get('pine');
  if (pines && pines.length > 0) {
    const trunkGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.35, 0.55, 2.8, 6));
    const trunkMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#5c3820' }));
    const cone1Geo = tracker.trackGeo(new THREE.ConeGeometry(2.5, 4.6, 6));
    const cone2Geo = tracker.trackGeo(new THREE.ConeGeometry(1.75, 3.8, 6));
    const pineMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#ffffff' }));
    makeInstanced(trunkGeo, trunkMat, pines, (it, _, o) => {
      o.position.set(it.x, it.y + 1.4 * it.scale, it.z);
      o.rotation.set(0, 0, 0);
      o.scale.setScalar(it.scale);
    });
    makeInstanced(
      cone1Geo,
      pineMat,
      pines,
      (it, _, o) => {
        o.position.set(it.x, it.y + 4.2 * it.scale, it.z);
        o.rotation.set(0, it.yaw, 0);
        o.scale.setScalar(it.scale);
      },
      (it, _, c) => c.set(it.anchor.color ?? '#1e6e3f')
    );
    makeInstanced(
      cone2Geo,
      pineMat,
      pines,
      (it, _, o) => {
        o.position.set(it.x, it.y + 6.9 * it.scale, it.z);
        o.rotation.set(0, it.yaw + 0.5, 0);
        o.scale.setScalar(it.scale);
      },
      (it, _, c) => c.set(it.anchor.color ?? '#2c8a52')
    );
  }

  // --- PALM ---
  const palms = byKind.get('palm');
  if (palms && palms.length > 0) {
    const trunkGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.28, 0.52, 6.2, 6));
    const trunkMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#a87b4b' }));
    const frondGeo = tracker.trackGeo(new THREE.BoxGeometry(0.8, 0.16, 4.6));
    const frondMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#38c754' }));
    makeInstanced(trunkGeo, trunkMat, palms, (it, i, o) => {
      o.position.set(it.x, it.y + 3.0 * it.scale, it.z);
      o.rotation.set(0.14 * Math.sin(i), it.yaw, 0.14 * Math.cos(i));
      o.scale.setScalar(it.scale);
    });
    for (let f = 0; f < 4; f++) {
      const fAngle = (f / 4) * Math.PI;
      makeInstanced(frondGeo, frondMat, palms, (it, i, o) => {
        o.position.set(it.x, it.y + 6.0 * it.scale, it.z);
        o.rotation.set(0.22, fAngle + i * 0.7, 0);
        o.scale.setScalar(it.scale);
      });
    }
  }

  // --- PILLAR ---
  const pillars = byKind.get('pillar');
  if (pillars && pillars.length > 0) {
    const colGeo = tracker.trackGeo(new THREE.CylinderGeometry(1.0, 1.25, 11.5, 8));
    const colMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#ffffff' }));
    const capGeo = tracker.trackGeo(new THREE.BoxGeometry(2.8, 0.9, 2.8));
    const capMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: track.theme.accentGlow }));
    makeInstanced(
      colGeo,
      colMat,
      pillars,
      (it, _, o) => {
        o.position.set(it.x, it.y + 5.6 * it.scale, it.z);
        o.rotation.set(0, it.yaw, 0);
        o.scale.setScalar(it.scale);
      },
      (it, _, c) => c.set(it.anchor.color ?? track.theme.wallColor)
    );
    makeInstanced(capGeo, capMat, pillars, (it, _, o) => {
      o.position.set(it.x, it.y + 11.4 * it.scale, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
  }

  // --- BUILDING ---
  const buildings = byKind.get('building');
  if (buildings && buildings.length > 0) {
    const bGeo = tracker.trackGeo(new THREE.BoxGeometry(6.8, 18.0, 6.8));
    const bMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#ffffff' }));
    const roofGeo = tracker.trackGeo(new THREE.BoxGeometry(7.1, 0.8, 7.1));
    const roofMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: track.theme.accentGlow }));
    makeInstanced(
      bGeo,
      bMat,
      buildings,
      (it, i, o) => {
        const hScale = 0.75 + ((i * 37) % 10) * 0.1;
        o.position.set(it.x, it.y + 9.0 * it.scale * hScale - 1.0, it.z);
        o.rotation.set(0, it.yaw, 0);
        o.scale.set(it.scale, it.scale * hScale, it.scale);
      },
      (it, i, c) =>
        c.set(
          it.anchor.color ??
            (i % 2 === 0 ? track.theme.wallColor : track.theme.roadAltColor)
        )
    );
    makeInstanced(roofGeo, roofMat, buildings, (it, i, o) => {
      const hScale = 0.75 + ((i * 37) % 10) * 0.1;
      o.position.set(it.x, it.y + 18.0 * it.scale * hScale - 1.0, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
  }

  // --- CRYSTAL ---
  const crystals = byKind.get('crystal');
  if (crystals && crystals.length > 0) {
    const crysGeo = tracker.trackGeo(new THREE.OctahedronGeometry(2.1, 0));
    const crysMat = tracker.trackMat(
      new THREE.MeshLambertMaterial({
        color: '#ffffff',
        emissive: new THREE.Color(track.theme.accentGlow),
        emissiveIntensity: 0.45,
      })
    );
    makeInstanced(
      crysGeo,
      crysMat,
      crystals,
      (it, i, o) => {
        o.position.set(it.x, it.y + 2.8 * it.scale, it.z);
        o.rotation.set(0.15, i * 0.9, 0.15);
        o.scale.set(it.scale * 0.78, it.scale * 1.9, it.scale * 0.78);
      },
      (it, _, c) => c.set(it.anchor.color ?? track.theme.accentGlow)
    );
  }

  // --- ROCK ---
  const rocks = byKind.get('rock');
  if (rocks && rocks.length > 0) {
    const rockGeo = tracker.trackGeo(new THREE.DodecahedronGeometry(2.2, 0));
    const rockMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#ffffff' }));
    makeInstanced(
      rockGeo,
      rockMat,
      rocks,
      (it, i, o) => {
        o.position.set(it.x, it.y + 1.2 * it.scale, it.z);
        o.rotation.set(i * 0.7, i * 1.3, 0.3);
        o.scale.set(it.scale * 1.2, it.scale * 0.85, it.scale);
      },
      (it, _, c) => c.set(it.anchor.color ?? '#7d7a82')
    );
  }

  // --- LAMP ---
  const lamps = byKind.get('lamp');
  if (lamps && lamps.length > 0) {
    const poleGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.16, 0.24, 7.0, 6));
    const poleMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#394054' }));
    const bulbGeo = tracker.trackGeo(new THREE.SphereGeometry(0.65, 8, 6));
    const bulbMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#fff3a1' }));
    makeInstanced(poleGeo, poleMat, lamps, (it, _, o) => {
      o.position.set(it.x, it.y + 3.5 * it.scale, it.z);
      o.rotation.set(0, 0, 0);
      o.scale.setScalar(it.scale);
    });
    makeInstanced(bulbGeo, bulbMat, lamps, (it, _, o) => {
      o.position.set(it.x, it.y + 7.2 * it.scale, it.z);
      o.rotation.set(0, 0, 0);
      o.scale.setScalar(it.scale);
    });
  }

  // --- CACTUS ---
  const cacti = byKind.get('cactus');
  if (cacti && cacti.length > 0) {
    const stemGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.45, 0.52, 4.8, 6));
    const armGeo = tracker.trackGeo(new THREE.BoxGeometry(2.4, 0.55, 0.55));
    const cactusMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#2ea848' }));
    makeInstanced(stemGeo, cactusMat, cacti, (it, _, o) => {
      o.position.set(it.x, it.y + 2.4 * it.scale, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
    makeInstanced(armGeo, cactusMat, cacti, (it, _, o) => {
      o.position.set(it.x, it.y + 3.0 * it.scale, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
  }

  // --- MUSHROOM ---
  const shrooms = byKind.get('mushroom');
  if (shrooms && shrooms.length > 0) {
    const stalkGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.6, 0.85, 3.2, 7));
    const stalkMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#f5e8cc' }));
    const capGeo = tracker.trackGeo(new THREE.SphereGeometry(2.5, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55));
    const capMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#ffffff' }));
    makeInstanced(stalkGeo, stalkMat, shrooms, (it, _, o) => {
      o.position.set(it.x, it.y + 1.6 * it.scale, it.z);
      o.rotation.set(0, 0, 0);
      o.scale.setScalar(it.scale);
    });
    makeInstanced(
      capGeo,
      capMat,
      shrooms,
      (it, _, o) => {
        o.position.set(it.x, it.y + 2.9 * it.scale, it.z);
        o.rotation.set(0, 0, 0);
        o.scale.setScalar(it.scale);
      },
      (it, i, c) => c.set(it.anchor.color ?? (i % 2 === 0 ? '#ff385c' : '#9c4dff'))
    );
  }

  // --- GRANDSTAND (grounded concrete base + stepped spectator tiers + 4 roof columns + canopy!) ---
  const stands = byKind.get('grandstand');
  if (stands && stands.length > 0) {
    const baseGeo = tracker.trackGeo(new THREE.BoxGeometry(4.8, 3.6, 12.2));
    const baseMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#39405e' }));
    const tier1Geo = tracker.trackGeo(new THREE.BoxGeometry(1.4, 1.0, 11.4));
    const tier1Mat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#e6eefc' }));
    const tier2Mat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: track.theme.curbA }));
    const tier3Mat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: track.theme.wallAccent }));
    const colGeo = tracker.trackGeo(new THREE.BoxGeometry(0.45, 3.0, 0.45));
    const colMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#9aa8c7' }));
    const canopyGeo = tracker.trackGeo(new THREE.BoxGeometry(6.0, 0.55, 12.8));
    const canopyMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: track.theme.curbA }));

    makeInstanced(baseGeo, baseMat, stands, (it, _, o) => {
      o.position.set(it.x, it.y + 1.8 * it.scale, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
    // 3 Stepped bleacher rows on top of base
    makeInstanced(tier1Geo, tier1Mat, stands, (it, _, o) => {
      o.position.set(it.x, it.y + 3.9 * it.scale, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
    makeInstanced(tier1Geo, tier2Mat, stands, (it, _, o) => {
      o.position.set(it.x + Math.cos(it.yaw) * 0.9 * it.scale, it.y + 4.4 * it.scale, it.z - Math.sin(it.yaw) * 0.9 * it.scale);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
    makeInstanced(tier1Geo, tier3Mat, stands, (it, _, o) => {
      o.position.set(it.x - Math.cos(it.yaw) * 0.9 * it.scale, it.y + 4.4 * it.scale, it.z + Math.sin(it.yaw) * 0.9 * it.scale);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
    // 4 Corner Support Columns connecting base solidly to canopy
    const colOffsets: Array<[number, number]> = [
      [-2.1, -5.6],
      [2.1, -5.6],
      [-2.1, 5.6],
      [2.1, 5.6],
    ];
    for (const [lx, lz] of colOffsets) {
      makeInstanced(colGeo, colMat, stands, (it, _, o) => {
        const c = Math.cos(it.yaw);
        const s = Math.sin(it.yaw);
        const wx = it.x + (lx * c + lz * s) * it.scale;
        const wz = it.z + (-lx * s + lz * c) * it.scale;
        o.position.set(wx, it.y + 5.0 * it.scale, wz);
        o.rotation.set(0, it.yaw, 0);
        o.scale.setScalar(it.scale);
      });
    }
    makeInstanced(canopyGeo, canopyMat, stands, (it, _, o) => {
      o.position.set(it.x, it.y + 6.5 * it.scale, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
  }

  // --- BANNER ---
  const banners = byKind.get('banner');
  if (banners && banners.length > 0) {
    const signTex = tracker.trackTex(createBillboardTexture('KRUNKED', track.theme.accentGlow));
    const signGeo = tracker.trackGeo(new THREE.BoxGeometry(0.4, 3.0, 8.4));
    const signMat = tracker.trackMat(new THREE.MeshBasicMaterial({ map: signTex }));
    const postGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.2, 0.2, 5.2, 6));
    const postMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#2b3042' }));
    makeInstanced(signGeo, signMat, banners, (it, _, o) => {
      o.position.set(it.x, it.y + 4.0 * it.scale, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
    makeInstanced(postGeo, postMat, banners, (it, _, o) => {
      o.position.set(it.x, it.y + 2.6 * it.scale, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
  }

  // --- VOLCANO ---
  const volcanos = byKind.get('volcano');
  if (volcanos && volcanos.length > 0) {
    const coneGeo = tracker.trackGeo(new THREE.CylinderGeometry(3.8, 14.0, 22.0, 9));
    const coneMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#3b2429' }));
    const lavaGeo = tracker.trackGeo(new THREE.CylinderGeometry(3.5, 2.0, 1.0, 9));
    const lavaMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#ff521b' }));
    makeInstanced(coneGeo, coneMat, volcanos, (it, _, o) => {
      o.position.set(it.x, it.y + 9.0 * it.scale, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
    makeInstanced(lavaGeo, lavaMat, volcanos, (it, _, o) => {
      o.position.set(it.x, it.y + 19.9 * it.scale, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
  }

  // --- ARCH & RING GATE (spanning track!) ---
  const arches = byKind.get('arch');
  if (arches && arches.length > 0) {
    const archMat = tracker.trackMat(
      new THREE.MeshLambertMaterial({
        color: track.theme.wallAccent,
        emissive: new THREE.Color(track.theme.accentGlow),
        emissiveIntensity: 0.35,
      })
    );
    for (const it of arches) {
      const span = Math.max(12, it.sm.halfWidth * 2.25);
      const torusGeo = tracker.trackGeo(new THREE.TorusGeometry(span * 0.5, 0.72, 6, 18, Math.PI));
      const archMesh = new THREE.Mesh(torusGeo, archMat);
      archMesh.position.set(it.sm.x, it.sm.y - 0.2, it.sm.z);
      setBasisFromSample(archMesh, it.sm);
      group.add(archMesh);
    }
  }

  const ringGates = byKind.get('ringGate');
  if (ringGates && ringGates.length > 0) {
    const rgGeo = tracker.trackGeo(new THREE.TorusGeometry(9.5, 0.65, 8, 20));
    const rgMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({ color: track.theme.accentGlow })
    );
    for (const it of ringGates) {
      const hoop = new THREE.Mesh(rgGeo, rgMat);
      hoop.position.set(it.sm.x, it.sm.y + 6.5 * it.scale, it.sm.z);
      setBasisFromSample(hoop, it.sm);
      group.add(hoop);
      animatedObjects.push(hoop);
    }
  }

  // --- SHIP (floating retro airship / starfighter) ---
  const ships = byKind.get('ship');
  if (ships && ships.length > 0) {
    const hullGeo = tracker.trackGeo(new THREE.ConeGeometry(2.6, 11.0, 6));
    hullGeo.rotateX(Math.PI / 2);
    const wingGeo = tracker.trackGeo(new THREE.BoxGeometry(9.5, 0.45, 2.8));
    const hullMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#d8e2f2' }));
    const wingMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: track.theme.curbA }));
    for (const it of ships) {
      const shipGroup = new THREE.Group();
      shipGroup.position.set(it.x, it.y + 11.0 * it.scale, it.z);
      shipGroup.rotation.y = it.yaw;
      shipGroup.scale.setScalar(it.scale);
      shipGroup.add(new THREE.Mesh(hullGeo, hullMat));
      shipGroup.add(new THREE.Mesh(wingGeo, wingMat));
      group.add(shipGroup);
      animatedObjects.push(shipGroup);
    }
  }

  return group;
}

/**
 * Builds the complete 3D track scene from a TrackDef and CompiledTrack.
 */
export function buildTrackScene(
  track: TrackDef,
  compiled: CompiledTrack,
  _mirror: boolean
): SceneGeometryHandle {
  const tracker = new ResourceTracker();
  const root = new THREE.Group();
  const samples = compiled.samples;
  const theme = track.theme;

  let minY = Infinity;
  for (let i = 0; i < samples.length; i++) {
    if (samples[i].y < minY) minY = samples[i].y;
  }
  if (!Number.isFinite(minY)) minY = 0;

  // 1. Road Surface Ribbon
  const roadTex = tracker.trackTex(createRoadTexture(theme, track.era));
  const roadGeo = tracker.trackGeo(
    buildClosedRibbonGeometry(
      samples,
      (sm, _, out) => out.set(sm.x - sm.rx * sm.halfWidth, sm.y - sm.ry * sm.halfWidth, sm.z - sm.rz * sm.halfWidth),
      (sm, _, out) => out.set(sm.x + sm.rx * sm.halfWidth, sm.y + sm.ry * sm.halfWidth, sm.z + sm.rz * sm.halfWidth),
      9.0,
      (sm, out) => surfaceTintColor(sm.surface, out),
      (sm) => sm.surface === GroundType.Pitfall
    )
  );
  const roadMat = tracker.trackMat(
    new THREE.MeshLambertMaterial({
      map: roadTex,
      vertexColors: true,
    })
  );
  root.add(new THREE.Mesh(roadGeo, roadMat));

  // 2. Left & Right Raised Alternating Curbs
  const curbW = 1.35;
  const curbH = 0.16;
  const curbTex = tracker.trackTex(createCurbTexture(theme));
  const curbMat = tracker.trackMat(new THREE.MeshLambertMaterial({ map: curbTex }));

  for (const side of [-1, 1] as const) {
    const curbGeo = tracker.trackGeo(
      buildClosedRibbonGeometry(
        samples,
        (sm, _, out) => {
          const off = side === -1 ? -(sm.halfWidth + curbW) : sm.halfWidth;
          const h = side === -1 ? curbH * 0.85 : curbH;
          out.set(sm.x + sm.rx * off + sm.nx * h, sm.y + sm.ry * off + sm.ny * h, sm.z + sm.rz * off + sm.nz * h);
        },
        (sm, _, out) => {
          const off = side === -1 ? -sm.halfWidth : sm.halfWidth + curbW;
          const h = side === -1 ? curbH : curbH * 0.85;
          out.set(sm.x + sm.rx * off + sm.nx * h, sm.y + sm.ry * off + sm.ny * h, sm.z + sm.rz * off + sm.nz * h);
        },
        4.5,
        undefined,
        (sm) => sm.surface === GroundType.Pitfall
      )
    );
    root.add(new THREE.Mesh(curbGeo, curbMat));
  }

  // 3. Textured Off-Road Shoulder & Wide Terrain Ground Skirt (Zero Void Tears!)
  const offroadTex = tracker.trackTex(createOffroadTexture(theme, track.era));
  const offroadMat = tracker.trackMat(
    new THREE.MeshLambertMaterial({
      map: offroadTex,
      vertexColors: true,
    })
  );

  for (const side of [-1, 1] as const) {
    const shoulderGeo = tracker.trackGeo(
      buildClosedRibbonGeometry(
        samples,
        (sm, _, out) => {
          const margin = Math.max(sm.offroadMargin, 14) + 22;
          const off = side === -1 ? -(sm.halfWidth + curbW + margin) : sm.halfWidth + curbW;
          const drop = side === -1 ? (theme.flatMode7 ? -0.05 : -2.2) : -0.04;
          out.set(sm.x + sm.rx * off, sm.y + sm.ry * off + drop, sm.z + sm.rz * off);
        },
        (sm, _, out) => {
          const margin = Math.max(sm.offroadMargin, 14) + 22;
          const off = side === -1 ? -(sm.halfWidth + curbW) : sm.halfWidth + curbW + margin;
          const drop = side === -1 ? -0.04 : (theme.flatMode7 ? -0.05 : -2.2);
          out.set(sm.x + sm.rx * off, sm.y + sm.ry * off + drop, sm.z + sm.rz * off);
        },
        12.0,
        (sm, out) => surfaceTintColor(sm.offroadSurface, out),
        (sm) => sm.surface === GroundType.Pitfall
      )
    );
    root.add(new THREE.Mesh(shoulderGeo, offroadMat));
  }

  // Vast horizon ground plane underneath track (eliminates any possible void tear!)
  const groundTex = tracker.trackTex(createOffroadTexture(theme, track.era));
  groundTex.repeat.set(96, 96);
  const groundPlaneGeo = tracker.trackGeo(new THREE.PlaneGeometry(1700, 1700));
  groundPlaneGeo.rotateX(-Math.PI / 2);
  const groundPlaneMat = tracker.trackMat(
    new THREE.MeshLambertMaterial({
      map: groundTex,
      color: theme.flatMode7 ? '#ffffff' : '#d2d8e8',
    })
  );
  const groundPlane = new THREE.Mesh(groundPlaneGeo, groundPlaneMat);
  groundPlane.position.y = theme.flatMode7 ? -0.18 : minY - 6.5;
  root.add(groundPlane);

  // 4. Elevated Bridge Piers (solid visual supports whenever road rises above terrain)
  if (!theme.flatMode7) {
    const pierLocations: Array<{ x: number; y: number; z: number; h: number }> = [];
    for (let i = 0; i < samples.length; i += 14) {
      const sm = samples[i];
      const elevAboveGround = sm.y - (minY - 6.5);
      if (elevAboveGround > 9.0) {
        pierLocations.push({ x: sm.x, y: minY - 6.5 + elevAboveGround * 0.5, z: sm.z, h: elevAboveGround });
      }
    }
    if (pierLocations.length > 0) {
      const pierGeo = tracker.trackGeo(new THREE.BoxGeometry(3.2, 1.0, 3.2));
      const pierMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: theme.wallColor }));
      const piers = new THREE.InstancedMesh(pierGeo, pierMat, pierLocations.length);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < pierLocations.length; i++) {
        const p = pierLocations[i];
        dummy.position.set(p.x, p.y - 0.3, p.z);
        dummy.scale.set(1, p.h, 1);
        dummy.updateMatrix();
        piers.setMatrixAt(i, dummy.matrix);
      }
      piers.instanceMatrix.needsUpdate = true;
      root.add(piers);
    }
  }

  // 5. Inner Guardrails (wallLeft / wallRight) & Outer Boundary Walls
  const wallMat = tracker.trackMat(
    new THREE.MeshLambertMaterial({
      color: theme.wallColor,
      emissive: new THREE.Color(track.era === 'vr' ? theme.wallAccent : '#000000'),
      emissiveIntensity: track.era === 'vr' ? 0.35 : 0,
    })
  );
  const accentRailMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({ color: theme.wallAccent })
  );

  for (const side of [-1, 1] as const) {
    const hasWallFn = (sm: SplineSample) => (side === -1 ? sm.wallLeft : sm.wallRight);
    const hasAny = samples.some(hasWallFn);
    if (hasAny) {
      const wGeo = tracker.trackGeo(
        buildWallExtrusionGeometry(
          samples,
          side,
          (sm) => sm.halfWidth + curbW,
          1.45,
          0.48,
          hasWallFn
        )
      );
      root.add(new THREE.Mesh(wGeo, wallMat));

      // Glowing/bright top rail cap ribbon
      const railRibbon = tracker.trackGeo(
        buildClosedRibbonGeometry(
          samples,
          (sm, _, out) => {
            const off = side * (sm.halfWidth + curbW + (side === 1 ? 0 : 0.52));
            out.set(sm.x + sm.rx * off + sm.nx * 1.48, sm.y + sm.ry * off + sm.ny * 1.48, sm.z + sm.rz * off + sm.nz * 1.48);
          },
          (sm, _, out) => {
            const off = side * (sm.halfWidth + curbW + (side === 1 ? 0.52 : 0));
            out.set(sm.x + sm.rx * off + sm.nx * 1.48, sm.y + sm.ry * off + sm.ny * 1.48, sm.z + sm.rz * off + sm.nz * 1.48);
          },
          6.0,
          undefined,
          (sm) => !hasWallFn(sm)
        )
      );
      root.add(new THREE.Mesh(railRibbon, accentRailMat));
    }

    // Outer shoulder boundary walls where no inner wall is placed
    const outerFn = (sm: SplineSample) =>
      !(side === -1 ? sm.wallLeft : sm.wallRight) && sm.offroadMargin > 0.5;
    if (samples.some(outerFn)) {
      const outerGeo = tracker.trackGeo(
        buildWallExtrusionGeometry(
          samples,
          side,
          (sm) => sm.halfWidth + curbW + sm.offroadMargin,
          1.65,
          0.6,
          outerFn
        )
      );
      root.add(new THREE.Mesh(outerGeo, wallMat));
    }
  }

  // 6. Start / Finish Gantry Arch
  root.add(buildStartGantry(track, compiled, tracker));

  // 7. Animated Boost Pads (from both spline flags and track features)
  const boostTex = tracker.trackTex(createBoostPadTexture(track.era));
  const boostMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({
      map: boostTex,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    })
  );
  const boostPadGeo = tracker.trackGeo(new THREE.PlaneGeometry(4.4, 7.6));
  boostPadGeo.rotateX(-Math.PI / 2);
  boostPadGeo.rotateY(Math.PI); // Align chevron tip (uv.y=1) with track forward (+Z)

  // Spline-flagged boost zones (place cleanly spaced pads along contiguous runs)
  let boostCooldown = 0;
  for (let i = 0; i < samples.length; i++) {
    if (boostCooldown > 0) {
      boostCooldown--;
      continue;
    }
    const sm = samples[i];
    if (sm.isBoostPad) {
      const pad = new THREE.Mesh(boostPadGeo, boostMat);
      pad.position.set(sm.x + sm.nx * 0.06, sm.y + sm.ny * 0.06, sm.z + sm.nz * 0.06);
      setBasisFromSample(pad, sm);
      root.add(pad);
      boostCooldown = 5;
    }
  }

  // Feature boost pads & jump ramps
  const rampTex = tracker.trackTex(createRampTexture(theme));
  const rampMat = tracker.trackMat(new THREE.MeshLambertMaterial({ map: rampTex }));
  const rampGeo = tracker.trackGeo(createWedgeRampGeometry(5.2, 1.35, 7.2));

  let rampCooldown = 0;
  for (let i = 0; i < samples.length; i++) {
    if (rampCooldown > 0) {
      rampCooldown--;
      continue;
    }
    const sm = samples[i];
    if (sm.isJumpRamp) {
      const ramp = new THREE.Mesh(rampGeo, rampMat);
      ramp.position.set(sm.x, sm.y + 0.02, sm.z);
      setBasisFromSample(ramp, sm);
      root.add(ramp);
      rampCooldown = 6;
    }
  }

  for (const feat of track.features) {
    if (feat.kind === 'boostPad') {
      const pos = splinePointWorldPos(compiled, feat.s, feat.lateralNorm);
      const pad = new THREE.Mesh(boostPadGeo, boostMat);
      pad.position.set(pos.x + pos.sample.nx * 0.065, pos.y + pos.sample.ny * 0.065, pos.z + pos.sample.nz * 0.065);
      setBasisFromSample(pad, pos.sample);
      root.add(pad);
    } else if (feat.kind === 'ramp') {
      const pos = splinePointWorldPos(compiled, feat.s, feat.lateralNorm);
      const ramp = new THREE.Mesh(rampGeo, rampMat);
      ramp.position.set(pos.x, pos.y + 0.02, pos.z);
      setBasisFromSample(ramp, pos.sample);
      root.add(ramp);
    }
  }

  // 8. Prism Color-Switching Road Strips (animated by state.colorSwitchPhase!)
  let colorSwitchTex: THREE.CanvasTexture | null = null;
  let colorSwitchMat: THREE.MeshBasicMaterial | null = null;
  if (samples.some((s) => s.isColorSwitch)) {
    colorSwitchTex = tracker.trackTex(createColorSwitchTexture());
    colorSwitchMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        map: colorSwitchTex,
        transparent: true,
        opacity: 0.92,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      })
    );
    const prismGeo = tracker.trackGeo(
      buildClosedRibbonGeometry(
        samples,
        (sm, _, out) =>
          out.set(
            sm.x - sm.rx * (sm.halfWidth * 0.88) + sm.nx * 0.05,
            sm.y - sm.ry * (sm.halfWidth * 0.88) + sm.ny * 0.05,
            sm.z - sm.rz * (sm.halfWidth * 0.88) + sm.nz * 0.05
          ),
        (sm, _, out) =>
          out.set(
            sm.x + sm.rx * (sm.halfWidth * 0.88) + sm.nx * 0.05,
            sm.y + sm.ry * (sm.halfWidth * 0.88) + sm.ny * 0.05,
            sm.z + sm.rz * (sm.halfWidth * 0.88) + sm.nz * 0.05
          ),
        8.0,
        undefined,
        (sm) => !sm.isColorSwitch
      )
    );
    root.add(new THREE.Mesh(prismGeo, colorSwitchMat));
  }

  // 9. Scenery Props
  const animatedObjects: THREE.Object3D[] = [];
  root.add(buildSceneryProps(track, compiled, tracker, animatedObjects));

  const prismTint = new THREE.Color();

  return {
    root,
    update(timeSec: number, colorSwitchPhase: number): void {
      // Animate forward-scrolling boost pad chevrons
      boostTex.offset.y = -(timeSec * 2.2) % 1;

      // Animate prism color-switching strips via state.colorSwitchPhase
      if (colorSwitchTex && colorSwitchMat) {
        colorSwitchTex.offset.y = (colorSwitchPhase * 0.35 + timeSec * 0.4) % 1;
        const hue = ((colorSwitchPhase * 0.16) % 1 + 1) % 1;
        prismTint.setHSL(hue, 0.85, 0.65);
        colorSwitchMat.color.copy(prismTint);
      }

      // Subtle motion for floating ships & decorative hoops
      for (let i = 0; i < animatedObjects.length; i++) {
        const obj = animatedObjects[i];
        obj.position.y += Math.sin(timeSec * 1.8 + i) * 0.008;
      }
    },
    dispose(): void {
      tracker.disposeAll();
    },
  };
}

// ============================================================================
// BATTLE ARENA SCENE BUILDER (Ultra 3D, Super 16, and Cyber Cage Manifolds!)
// ============================================================================

export function buildArenaScene(arena: ArenaDef): SceneGeometryHandle {
  const tracker = new ResourceTracker();
  const root = new THREE.Group();
  const hs = arena.halfSize;
  const theme = arena.theme;

  // 1. Arena Floor Plaza
  const floorTex = tracker.trackTex(createArenaFloorTexture(arena));
  const tiles = Math.max(4, Math.round((hs * 2) / 10));
  floorTex.repeat.set(tiles, tiles);
  const floorGeo = tracker.trackGeo(new THREE.PlaneGeometry(hs * 2, hs * 2));
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = tracker.trackMat(new THREE.MeshLambertMaterial({ map: floorTex }));
  root.add(new THREE.Mesh(floorGeo, floorMat));

  // Extended surrounding ground skirt (zero void tears outside arena walls!)
  const skirtTex = tracker.trackTex(createOffroadTexture(theme, arena.era));
  skirtTex.repeat.set(60, 60);
  const skirtGeo = tracker.trackGeo(new THREE.PlaneGeometry(1200, 1200));
  skirtGeo.rotateX(-Math.PI / 2);
  const skirtMat = tracker.trackMat(new THREE.MeshLambertMaterial({ map: skirtTex }));
  const skirt = new THREE.Mesh(skirtGeo, skirtMat);
  skirt.position.y = -0.35;
  root.add(skirt);

  // Center glowing arena ring
  const centerRingGeo = tracker.trackGeo(new THREE.RingGeometry(hs * 0.14, hs * 0.18, 24));
  centerRingGeo.rotateX(-Math.PI / 2);
  const accentMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: theme.accentGlow }));
  const centerRing = new THREE.Mesh(centerRingGeo, accentMat);
  centerRing.position.y = 0.04;
  root.add(centerRing);

  // 2. Perimeter Boundary Walls + Corner Towers
  const wallH = 3.6;
  const wallT = 1.6;
  const wallMat = tracker.trackMat(
    new THREE.MeshLambertMaterial({
      color: theme.wallColor,
      emissive: new THREE.Color(arena.era === 'vr' ? theme.wallAccent : '#000000'),
      emissiveIntensity: arena.era === 'vr' ? 0.35 : 0,
    })
  );
  const wallEdgeMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: theme.wallAccent }));

  const northSouthGeo = tracker.trackGeo(new THREE.BoxGeometry(hs * 2 + wallT * 2, wallH, wallT));
  const eastWestGeo = tracker.trackGeo(new THREE.BoxGeometry(wallT, wallH, hs * 2));
  const nsTrimGeo = tracker.trackGeo(new THREE.BoxGeometry(hs * 2 + wallT * 2, 0.38, wallT + 0.15));
  const ewTrimGeo = tracker.trackGeo(new THREE.BoxGeometry(wallT + 0.15, 0.38, hs * 2));

  for (const s of [-1, 1]) {
    const wNS = new THREE.Mesh(northSouthGeo, wallMat);
    wNS.position.set(0, wallH * 0.5, s * (hs + wallT * 0.5));
    root.add(wNS);
    const tNS = new THREE.Mesh(nsTrimGeo, wallEdgeMat);
    tNS.position.set(0, wallH + 0.12, s * (hs + wallT * 0.5));
    root.add(tNS);

    const wEW = new THREE.Mesh(eastWestGeo, wallMat);
    wEW.position.set(s * (hs + wallT * 0.5), wallH * 0.5, 0);
    root.add(wEW);
    const tEW = new THREE.Mesh(ewTrimGeo, wallEdgeMat);
    tEW.position.set(s * (hs + wallT * 0.5), wallH + 0.12, 0);
    root.add(tEW);
  }

  // 4 Corner Towers
  const towerGeo = tracker.trackGeo(new THREE.BoxGeometry(3.2, 8.5, 3.2));
  const beaconGeo = tracker.trackGeo(new THREE.OctahedronGeometry(1.15, 0));
  const beacons: THREE.Mesh[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const tower = new THREE.Mesh(towerGeo, wallMat);
      tower.position.set(sx * (hs + 1.0), 4.25, sz * (hs + 1.0));
      root.add(tower);

      const beacon = new THREE.Mesh(beaconGeo, accentMat);
      beacon.position.set(sx * (hs + 1.0), 9.8, sz * (hs + 1.0));
      root.add(beacon);
      beacons.push(beacon);
    }
  }

  // 3. Arena Obstacles (Forts, Ramps, Boost Pads)
  const boostTex = tracker.trackTex(createBoostPadTexture(arena.era));
  const boostMat = tracker.trackMat(new THREE.MeshBasicMaterial({ map: boostTex }));
  const rampTex = tracker.trackTex(createRampTexture(theme));
  const rampMat = tracker.trackMat(new THREE.MeshLambertMaterial({ map: rampTex }));

  for (const obs of arena.obstacles) {
    if (obs.isBoost) {
      const padGeo = tracker.trackGeo(new THREE.PlaneGeometry(obs.hw * 2, obs.hd * 2));
      padGeo.rotateX(-Math.PI / 2);
      const pad = new THREE.Mesh(padGeo, boostMat);
      pad.position.set(obs.x, Math.max(0.06, obs.y + obs.hh + 0.04), obs.z);
      root.add(pad);
    } else if (obs.isRamp) {
      const wGeo = tracker.trackGeo(createWedgeRampGeometry(obs.hw * 2, Math.max(1.2, obs.hh * 2), obs.hd * 2));
      const ramp = new THREE.Mesh(wGeo, rampMat);
      // obs.y is vertical center (obs.y - obs.hh = ground base!)
      ramp.position.set(obs.x, Math.max(0, obs.y - obs.hh), obs.z);
      root.add(ramp);
    } else {
      // obs.y is AABB center matching src/sim/collision.ts (top = obs.y + obs.hh, bottom = obs.y - obs.hh = 0)
      const centerY = Math.max(obs.hh, obs.y);
      const boxGeo = tracker.trackGeo(new THREE.BoxGeometry(obs.hw * 2, obs.hh * 2, obs.hd * 2));
      const boxMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: obs.color }));
      const mesh = new THREE.Mesh(boxGeo, boxMat);
      mesh.position.set(obs.x, centerY, obs.z);
      root.add(mesh);

      // Grounded plinth base strip + crisp luminous trim cap on top of obstacle
      const plinthGeo = tracker.trackGeo(new THREE.BoxGeometry(obs.hw * 2 + 0.3, 0.36, obs.hd * 2 + 0.3));
      const plinth = new THREE.Mesh(plinthGeo, wallMat);
      plinth.position.set(obs.x, Math.max(0.18, centerY - obs.hh + 0.18), obs.z);
      root.add(plinth);

      const capGeo = tracker.trackGeo(new THREE.BoxGeometry(obs.hw * 2 + 0.14, 0.24, obs.hd * 2 + 0.14));
      const cap = new THREE.Mesh(capGeo, wallEdgeMat);
      cap.position.set(obs.x, centerY + obs.hh + 0.12, obs.z);
      root.add(cap);
    }
  }

  // 4. Item Pad Floor Hologram Markers
  const padMarkGeo = tracker.trackGeo(new THREE.RingGeometry(1.0, 1.55, 8));
  padMarkGeo.rotateX(-Math.PI / 2);
  const padMarkMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({
      color: theme.accentGlow,
      transparent: true,
      opacity: 0.72,
    })
  );
  for (const padCoord of arena.itemPadCoords) {
    const marker = new THREE.Mesh(padMarkGeo, padMarkMat);
    marker.position.set(padCoord.x, padCoord.y + 0.04, padCoord.z);
    root.add(marker);
  }

  // 5. Cyber Cage Manifold Framing (sphere / cube / donut!)
  let cageMesh: THREE.Object3D | null = null;
  if (arena.layoutKind === 'cageManifold') {
    const wireMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: theme.accentGlow,
        wireframe: true,
        transparent: true,
        opacity: 0.36,
      })
    );
    if (arena.manifoldShape === 'sphere') {
      const domeGeo = tracker.trackGeo(new THREE.IcosahedronGeometry(hs * 1.48, 2));
      cageMesh = new THREE.Mesh(domeGeo, wireMat);
      cageMesh.position.y = hs * 0.28;
      root.add(cageMesh);
    } else if (arena.manifoldShape === 'cube') {
      const cubeGeo = tracker.trackGeo(new THREE.BoxGeometry(hs * 2.15, hs * 1.65, hs * 2.15, 6, 4, 6));
      cageMesh = new THREE.Mesh(cubeGeo, wireMat);
      cageMesh.position.y = hs * 0.72;
      root.add(cageMesh);
    } else if (arena.manifoldShape === 'donut') {
      const torusGeo = tracker.trackGeo(new THREE.TorusGeometry(hs * 1.15, hs * 0.36, 12, 28));
      torusGeo.rotateX(Math.PI / 2);
      cageMesh = new THREE.Mesh(torusGeo, wireMat);
      cageMesh.position.y = hs * 0.42;
      root.add(cageMesh);
    }
  }

  return {
    root,
    update(timeSec: number): void {
      boostTex.offset.y = -(timeSec * 2.2) % 1;
      for (let i = 0; i < beacons.length; i++) {
        beacons[i].rotation.y = timeSec * 2.2 + i;
      }
      if (cageMesh) {
        cageMesh.rotation.y = timeSec * 0.14;
      }
    },
    dispose(): void {
      tracker.disposeAll();
    },
  };
}
