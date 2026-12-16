// ============================================================================
// KRUNKED KARTZ — 3D ARCADE KART RIG BUILDER
// Procedurally assembles chunky low-poly kart + driver rigs that mirror the
// exact chassis / headgear primitives of the built-in sprite rasterizer
// (src/assets/kartArt.ts): same art-space coordinates (+x right, +y up,
// +z forward, ground y = 0), same 6 chassis archetypes, same 10 headgear looks,
// champion aero kits and legend gold hubs.
//
// Every primitive is baked ONCE per racer into a handful of merged
// BufferGeometries (one per rig bone) carrying sRGB vertex colours, a decal
// atlas cell, glow/gloss flags and a smoothed "outline" normal stream used by
// the inverted-hull silhouette pass. Templates are cached per character and
// prewarmed at race load (KartModelManager.prewarm), so per-frame paths only
// ever bind cached geometry.
// ============================================================================

import * as THREE from 'three';
import type { CharacterDef } from '../contracts/index.js';
import {
  getKartLook,
  type KartChassisKind,
  type KartHeadgearKind,
  type KartLook,
} from '../assets/kartArt.js';

/** World metres per kartArt art-space metre (sprites render at ~0.79). */
export const KART_MODEL_SCALE = 0.86;

type C3 = readonly [number, number, number];
type V3 = readonly [number, number, number];

// ============================================================================
// DECAL ATLAS — 8x8 cells of 16x16 NearestFilter pixel art
// R = multiply on vertex colour, G = paint white, B = paint dark, A = cut-out
// ============================================================================

export const CELL_PLAIN = 0;
export const CELL_TREAD = 1;
export const CELL_TREAD_BLUR = 2;
const CELL_HUB = 3;
const CELL_VISOR = 4;
const CELL_TAIL = 5;
const CELL_CHECKER = 6;
const CELL_EYES = 7;
const CELL_GRILLE = 8;
const CELL_SHADES = 9;
const CELL_DIGIT0 = 10; // 10..19
const CELL_HEADLIGHT = 20;
const CELL_THRUSTER = 21;
const CELL_VENT = 22;
const CELL_SIDEWALL = 23;
export const CELL_KNOBBY = 24;
const CELL_EXHAUST = 25;

const ATLAS_CELLS = 8;
const CELL_PX = 16;
const ATLAS_PX = ATLAS_CELLS * CELL_PX;

const DIGIT_FONT: readonly string[] = [
  '111101101101111',
  '010110010010111',
  '111001111100111',
  '111001111001111',
  '101101111001001',
  '111100111001111',
  '111100111101111',
  '111001010010010',
  '111101111101111',
  '111101111001111',
];

let sharedAtlas: THREE.DataTexture | null = null;

/** Shared pixel-art decal atlas (built once, reused by every kart material). */
export function getKartDecalAtlas(): THREE.DataTexture {
  if (sharedAtlas) return sharedAtlas;
  const data = new Uint8Array(ATLAS_PX * ATLAS_PX * 4);
  const put = (cell: number, x: number, y: number, r: number, g: number, b: number, a = 255): void => {
    const cx = cell % ATLAS_CELLS;
    const cy = Math.floor(cell / ATLAS_CELLS);
    // y is authored top-down; geometry UVs have v = 0 at the bottom of a face
    const row = cy * CELL_PX + (CELL_PX - 1 - y);
    const o = (row * ATLAS_PX + cx * CELL_PX + x) * 4;
    data[o] = r;
    data[o + 1] = g;
    data[o + 2] = b;
    data[o + 3] = a;
  };
  const fill = (cell: number, fn: (x: number, y: number) => [number, number, number, number?]): void => {
    for (let y = 0; y < CELL_PX; y++) {
      for (let x = 0; x < CELL_PX; x++) {
        const [r, g, b, a] = fn(x, y);
        put(cell, x, y, r, g, b, a ?? 255);
      }
    }
  };
  // Default every cell to plain multiply-white
  for (let c = 0; c < ATLAS_CELLS * ATLAS_CELLS; c++) fill(c, () => [255, 0, 0]);

  // Crisp tread blocks (u wraps the tyre circumference)
  fill(CELL_TREAD, (x, y) => [y === 0 || y === 15 ? 196 : ((x >> 2) & 1) === 0 ? 255 : 128, 0, 0]);
  // Motion-blurred tread for high wheel speeds (no wagon-wheel strobing)
  fill(CELL_TREAD_BLUR, (x, y) => [y === 0 || y === 15 ? 190 : ((x >> 1) & 1) === 0 ? 214 : 196, 0, 0]);
  // Knobby off-road blocks in staggered lanes
  fill(CELL_KNOBBY, (x, y) => [((x >> 2) + (y >> 3)) & 1 ? 255 : 120, 0, 0]);
  // Spoked hub cap: 5 bright spokes, shiny centre, darker rim lip
  fill(CELL_HUB, (x, y) => {
    const dx = x - 7.5;
    const dy = y - 7.5;
    const rr = Math.hypot(dx, dy) / 7.5;
    if (rr < 0.26) return [255, 80, 0];
    if (rr > 0.86) return [170, 0, 0];
    const a = (Math.atan2(dy, dx) / (Math.PI * 2) + 1) % 1;
    return [(a * 5) % 1 < 0.34 ? 255 : 105, 0, 0];
  });
  // Tyre sidewall: dark core with a lighter outer ring
  fill(CELL_SIDEWALL, (x, y) => {
    const rr = Math.hypot(x - 7.5, y - 7.5) / 7.5;
    return rr > 0.74 ? [255, 46, 0] : [200, 0, 0];
  });
  // Visor: diagonal pixel glint streak upper-left + darker chin band
  fill(CELL_VISOR, (x, y) => {
    if (y >= 13) return [176, 0, 0];
    const d = x - y;
    if (x >= 2 && x <= 8 && y >= 2 && y <= 8 && (d === 0 || d === 1)) return [255, 235, 0];
    if (x === 10 && y === 3) return [255, 200, 0];
    return [255, 0, 0];
  });
  // Shades lens glint
  fill(CELL_SHADES, (x, y) => [255, (x >= 2 && x <= 4 && y >= 3 && y <= 4) || (x === 5 && y === 3) ? 255 : 0, 0]);
  // Taillight: crisp red rim + hot core
  fill(CELL_TAIL, (x, y) => {
    const edge = x === 0 || x === 15 || y === 0 || y === 15;
    if (edge) return [205, 0, 0];
    if (x >= 4 && x <= 11 && y >= 5 && y <= 10) return [255, 150, 0];
    return [255, 0, 0];
  });
  fill(CELL_HEADLIGHT, (x, y) => {
    const rr = Math.hypot(x - 7.5, y - 7.5) / 7.5;
    return [255, rr < 0.5 ? 210 : 70, 0];
  });
  fill(CELL_THRUSTER, (x, y) => {
    const rr = Math.hypot(x - 7.5, y - 7.5) / 7.5;
    if (rr < 0.42) return [255, 255, 0];
    if (rr < 0.74) return [255, 120, 0];
    return [150, 0, 0];
  });
  fill(CELL_EXHAUST, (x, y) => {
    const rr = Math.hypot(x - 7.5, y - 7.5) / 7.5;
    if (rr < 0.4) return [255, 0, 255]; // dark bore
    if (rr < 0.68) return [255, 150, 0]; // hot inner ring
    return [255, 0, 0];
  });
  fill(CELL_CHECKER, (x, y) => [(((x >> 2) + (y >> 2)) & 1) === 0 ? 255 : 82, 0, 0]);
  fill(CELL_GRILLE, (x, y) => [((y >> 1) & 1) === 0 ? 255 : 64, 0, 0]);
  fill(CELL_VENT, (x, y) => [((x >> 1) & 1) === 0 ? 255 : 92, 0, 0]);
  // Big friendly pixel eyes (cut-out quad): dark ovals with a white catch-light
  fill(CELL_EYES, (x, y) => {
    for (const ex of [3, 10]) {
      if (x >= ex && x <= ex + 2 && y >= 4 && y <= 11) {
        const corner = (y === 4 || y === 11) && (x === ex || x === ex + 2);
        if (corner) return [0, 0, 0, 0];
        if (x === ex && y === 5) return [255, 255, 0];
        return [255, 0, 255];
      }
    }
    return [0, 0, 0, 0];
  });
  // Racing-number digits: 3x5 font at 2x, white with a 1px dark keyline
  for (let d = 0; d < 10; d++) {
    const glyph = DIGIT_FONT[d];
    const on = (gx: number, gy: number): boolean => {
      const fx = Math.floor((gx - 5) / 2);
      const fy = Math.floor((gy - 3) / 2);
      if (gx < 5 || gy < 3 || fx < 0 || fx > 2 || fy < 0 || fy > 4) return false;
      return glyph[fy * 3 + fx] === '1';
    };
    fill(CELL_DIGIT0 + d, (x, y) => {
      if (on(x, y)) return [255, 255, 0];
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          if (on(x + ox, y + oy)) return [255, 0, 255];
        }
      }
      // Cut-out margin: digits are free-floating stencils over the panel
      return [0, 0, 0, 0];
    });
  }

  const tex = new THREE.DataTexture(data, ATLAS_PX, ATLAS_PX, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  sharedAtlas = tex;
  return tex;
}

// ============================================================================
// GEOMETRY ACCUMULATION
// ============================================================================

interface PrimOpts {
  cell?: number;
  /** Per geometry-group atlas cell (Box/hexa: +x,-x,+y,-y,+z,-z; cylinder: side, top, bottom). */
  cells?: readonly number[];
  uvRepeat?: readonly [number, number];
  glow?: boolean;
  gloss?: boolean;
  noOutline?: boolean;
}

class Bucket {
  readonly pos: number[] = [];
  readonly nrm: number[] = [];
  readonly col: number[] = [];
  readonly uv: number[] = [];
  readonly mat: number[] = [];
  readonly oPos: number[] = [];
  readonly oNrm: number[] = [];
}

export interface BakedPart {
  main: THREE.BufferGeometry;
  outline: THREE.BufferGeometry | null;
}

const tV = new THREE.Vector3();
const tN = new THREE.Vector3();
const tNm = new THREE.Matrix3();

function appendPrimitive(bk: Bucket, geo: THREE.BufferGeometry, m: THREE.Matrix4, color: C3, o: PrimOpts): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nrm = geo.getAttribute('normal') as THREE.BufferAttribute;
  const uvA = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const index = geo.getIndex();
  tNm.getNormalMatrix(m);
  const total = index ? index.count : pos.count;
  const groups = geo.groups.length > 0 ? geo.groups : [{ start: 0, count: total, materialIndex: 0 }];
  const glow = o.glow ? 1 : 0;
  const gloss = o.gloss ? 1 : 0;
  const ru = o.uvRepeat ? o.uvRepeat[0] : 1;
  const rv = o.uvRepeat ? o.uvRepeat[1] : 1;
  const firstVert = bk.pos.length / 3;
  for (const g of groups) {
    const cell = o.cells?.[g.materialIndex ?? 0] ?? o.cell ?? CELL_PLAIN;
    const end = Math.min(total, g.start + g.count);
    for (let i = g.start; i < end; i++) {
      const vi = index ? index.getX(i) : i;
      tV.fromBufferAttribute(pos, vi).applyMatrix4(m);
      tN.fromBufferAttribute(nrm, vi).applyMatrix3(tNm).normalize();
      bk.pos.push(tV.x, tV.y, tV.z);
      bk.nrm.push(tN.x, tN.y, tN.z);
      bk.col.push(color[0], color[1], color[2]);
      if (uvA) bk.uv.push(uvA.getX(vi) * ru, uvA.getY(vi) * rv);
      else bk.uv.push(0.5, 0.5);
      bk.mat.push(glow, gloss, cell);
    }
  }
  if (o.noOutline) return;
  // Inverted-hull stream: per-primitive position-welded smooth normals so hard
  // edges (boxes, cylinder caps) extrude without cracks.
  const lastVert = bk.pos.length / 3;
  const sums = new Map<string, number[]>();
  const keyOf = (vi: number): string =>
    `${Math.round(bk.pos[vi * 3] * 4000)},${Math.round(bk.pos[vi * 3 + 1] * 4000)},${Math.round(bk.pos[vi * 3 + 2] * 4000)}`;
  for (let vi = firstVert; vi < lastVert; vi++) {
    const k = keyOf(vi);
    let s = sums.get(k);
    if (!s) {
      s = [0, 0, 0];
      sums.set(k, s);
    }
    s[0] += bk.nrm[vi * 3];
    s[1] += bk.nrm[vi * 3 + 1];
    s[2] += bk.nrm[vi * 3 + 2];
  }
  for (let vi = firstVert; vi < lastVert; vi++) {
    const s = sums.get(keyOf(vi)) ?? [0, 1, 0];
    const len = Math.hypot(s[0], s[1], s[2]) || 1;
    bk.oPos.push(bk.pos[vi * 3], bk.pos[vi * 3 + 1], bk.pos[vi * 3 + 2]);
    bk.oNrm.push(s[0] / len, s[1] / len, s[2] / len);
  }
}

function bakeBucket(bk: Bucket): BakedPart {
  const main = new THREE.BufferGeometry();
  main.setAttribute('position', new THREE.Float32BufferAttribute(bk.pos, 3));
  main.setAttribute('normal', new THREE.Float32BufferAttribute(bk.nrm, 3));
  main.setAttribute('aCol', new THREE.Float32BufferAttribute(bk.col, 3));
  main.setAttribute('aUv', new THREE.Float32BufferAttribute(bk.uv, 2));
  main.setAttribute('aMat', new THREE.Float32BufferAttribute(bk.mat, 3));
  main.computeBoundingSphere();
  if (main.boundingSphere) main.boundingSphere.radius += 0.12;
  let outline: THREE.BufferGeometry | null = null;
  if (bk.oPos.length > 0) {
    outline = new THREE.BufferGeometry();
    outline.setAttribute('position', new THREE.Float32BufferAttribute(bk.oPos, 3));
    outline.setAttribute('aOutN', new THREE.Float32BufferAttribute(bk.oNrm, 3));
    outline.computeBoundingSphere();
    if (outline.boundingSphere) outline.boundingSphere.radius += 0.16;
  }
  return { main, outline };
}

// Unit primitives reused by every bake (never rendered directly)
const UNIT_SPHERE = new THREE.SphereGeometry(1, 12, 8);
const UNIT_SPHERE_LO = new THREE.SphereGeometry(1, 8, 6);
const UNIT_HEMI = new THREE.SphereGeometry(1, 12, 5, 0, Math.PI * 2, 0, Math.PI * 0.5);
const UNIT_CYL = new THREE.CylinderGeometry(1, 1, 1, 12, 1);
const UNIT_CYL_LO = new THREE.CylinderGeometry(1, 1, 1, 8, 1);
const UNIT_CONE4 = new THREE.ConeGeometry(1, 1, 4, 1);

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const tM = new THREE.Matrix4();
const tQ = new THREE.Quaternion();
const tQ2 = new THREE.Quaternion();
const tP = new THREE.Vector3();
const tS = new THREE.Vector3();
const tD = new THREE.Vector3();
const tE = new THREE.Euler();

/** 8-corner convex hexahedron with flat faces; corner index = ix + iy*2 + iz*4. */
function hexaGeometry(c: readonly number[]): THREE.BufferGeometry {
  const FACES = [
    [5, 1, 3, 7],
    [0, 4, 6, 2],
    [6, 7, 3, 2],
    [0, 1, 5, 4],
    [4, 5, 7, 6],
    [1, 0, 2, 3],
  ];
  let mx = 0;
  let my = 0;
  let mz = 0;
  for (let i = 0; i < 8; i++) {
    mx += c[i * 3] / 8;
    my += c[i * 3 + 1] / 8;
    mz += c[i * 3 + 2] / 8;
  }
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const geo = new THREE.BufferGeometry();
  const UV = [0, 0, 1, 0, 1, 1, 0, 1];
  for (let f = 0; f < 6; f++) {
    let ids = FACES[f].slice();
    const P = (k: number): [number, number, number] => [c[ids[k] * 3], c[ids[k] * 3 + 1], c[ids[k] * 3 + 2]];
    let a = P(0);
    let b = P(1);
    let cc = P(2);
    let d = P(3);
    const cross = (p: number[], q: number[], r: number[]): number[] => {
      const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2];
      const vx = r[0] - p[0], vy = r[1] - p[1], vz = r[2] - p[2];
      return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    };
    const n1 = cross(a, b, cc);
    const n2 = cross(a, cc, d);
    let nx = n1[0] + n2[0];
    let ny = n1[1] + n2[1];
    let nz = n1[2] + n2[2];
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) continue;
    const fcx = (a[0] + b[0] + cc[0] + d[0]) / 4 - mx;
    const fcy = (a[1] + b[1] + cc[1] + d[1]) / 4 - my;
    const fcz = (a[2] + b[2] + cc[2] + d[2]) / 4 - mz;
    if (nx * fcx + ny * fcy + nz * fcz < 0) {
      ids = [ids[0], ids[3], ids[2], ids[1]];
      a = P(0);
      b = P(1);
      cc = P(2);
      d = P(3);
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    nx /= len;
    ny /= len;
    nz /= len;
    const start = pos.length / 3;
    const tri = [0, 1, 2, 0, 2, 3];
    const pts = [a, b, cc, d];
    for (const t of tri) {
      pos.push(pts[t][0], pts[t][1], pts[t][2]);
      nrm.push(nx, ny, nz);
      uv.push(UV[t * 2], UV[t * 2 + 1]);
    }
    geo.addGroup(start, 6, f);
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return geo;
}

/** Bucket-aware primitive builder working in kartArt art-space coordinates. */
class RigBuilder {
  private readonly buckets = new Map<string, Bucket>();
  private cur: Bucket;

  constructor() {
    this.cur = this.bucket('chassis');
  }

  bucket(name: string): Bucket {
    let b = this.buckets.get(name);
    if (!b) {
      b = new Bucket();
      this.buckets.set(name, b);
    }
    return b;
  }

  use(name: string): void {
    this.cur = this.bucket(name);
  }

  bake(name: string): BakedPart | null {
    const b = this.buckets.get(name);
    if (!b || b.pos.length === 0) return null;
    return bakeBucket(b);
  }

  private add(geo: THREE.BufferGeometry, m: THREE.Matrix4, col: C3, o: PrimOpts = {}): void {
    appendPrimitive(this.cur, geo, m, col, o);
  }

  hexa(corners: readonly number[], col: C3, o?: PrimOpts): void {
    const g = hexaGeometry(corners);
    this.add(g, tM.identity(), col, o);
    g.dispose();
  }

  /** Bottom rectangle b=[x0,x1,z0,z1] at y0, top rectangle t at y1 (tapers, wedges, chamfers). */
  slab(y0: number, y1: number, b: readonly number[], t: readonly number[], col: C3, o?: PrimOpts): void {
    const c: number[] = [];
    for (let iz = 0; iz < 2; iz++) {
      for (let iy = 0; iy < 2; iy++) {
        for (let ix = 0; ix < 2; ix++) {
          const r = iy ? t : b;
          c.push(r[ix], iy ? y1 : y0, r[2 + iz]);
        }
      }
    }
    // reorder to corner index = ix + iy*2 + iz*4 (loop above already emits that order)
    this.hexa(c, col, o);
  }

  box(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, col: C3, o?: PrimOpts): void {
    const r = [cx - hx, cx + hx, cz - hz, cz + hz];
    this.slab(cy - hy, cy + hy, r, r, col, o);
  }

  ell(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, col: C3, o?: PrimOpts, lo = false): void {
    tM.compose(tP.set(cx, cy, cz), tQ.identity(), tS.set(rx, ry, rz));
    this.add(lo ? UNIT_SPHERE_LO : UNIT_SPHERE, tM, col, o);
  }

  /** Upper hemisphere (open bottom) tilted about X (+tilt leans the dome forward). */
  hemi(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, col: C3, o?: PrimOpts, tiltX = 0): void {
    tQ.setFromEuler(tE.set(tiltX, 0, 0));
    tM.compose(tP.set(cx, cy, cz), tQ, tS.set(rx, ry, rz));
    this.add(UNIT_HEMI, tM, col, o);
  }

  /** Axis cylinder: axis 'x' (wheels), 'y' (stacks), 'z' (pipes / thrusters). */
  cyl(axis: 'x' | 'y' | 'z', cx: number, cy: number, cz: number, ra: number, rb: number, half: number, col: C3, o?: PrimOpts, lo = false): void {
    if (axis === 'x') tQ.setFromEuler(tE.set(0, 0, -Math.PI / 2));
    else if (axis === 'z') tQ.setFromEuler(tE.set(Math.PI / 2, 0, 0));
    else tQ.identity();
    tM.compose(tP.set(cx, cy, cz), tQ, tS.set(ra, half * 2, rb));
    this.add(lo ? UNIT_CYL_LO : UNIT_CYL, tM, col, o);
  }

  cap(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, col: C3, o?: PrimOpts): void {
    tD.set(bx - ax, by - ay, bz - az);
    const len = tD.length();
    const g = new THREE.CapsuleGeometry(r, Math.max(0.0001, len), 2, 8);
    tQ.setFromUnitVectors(Y_AXIS, len > 1e-6 ? tD.normalize() : Y_AXIS);
    tM.compose(tP.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), tQ, tS.set(1, 1, 1));
    this.add(g, tM, col, o);
    g.dispose();
  }

  tube(pts: readonly V3[], r: number, col: C3, o?: PrimOpts): void {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      this.cap(a[0], a[1], a[2], b[0], b[1], b[2], r, col, o);
    }
  }

  /** 4-sided pyramid spike from base centre b to apex a with half-width w. */
  spike(bx: number, by: number, bz: number, ax: number, ay: number, az: number, w: number, col: C3, o?: PrimOpts): void {
    tD.set(ax - bx, ay - by, az - bz);
    const len = tD.length();
    tQ.setFromUnitVectors(Y_AXIS, tD.normalize());
    tQ2.setFromAxisAngle(Y_AXIS, Math.PI / 4);
    tQ.multiply(tQ2);
    tM.compose(tP.set(bx + (ax - bx) / 2, by + (ay - by) / 2, bz + (az - bz) / 2), tQ, tS.set(w * 1.41, len, w * 1.41));
    this.add(UNIT_CONE4, tM, col, o);
  }

  torusZ(cx: number, cy: number, cz: number, R: number, r: number, col: C3, o?: PrimOpts): void {
    const g = new THREE.TorusGeometry(R, r, 5, 14);
    tM.compose(tP.set(cx, cy, cz), tQ.identity(), tS.set(1, 1, 1));
    this.add(g, tM, col, o);
    g.dispose();
  }

  /** Flat decal quad in an XY plane facing +z (facing=1) or -z (facing=-1). u grows with +x. */
  decal(x0: number, y0: number, x1: number, y1: number, z: number, facing: 1 | -1, cell: number, col: C3, glow = false): void {
    const pos = [x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z];
    const uvs = [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1];
    if (facing < 0) {
      // reverse winding so the quad's front faces -z (u still grows with +x)
      const p2 = [x0, y0, z, x1, y1, z, x1, y0, z, x0, y0, z, x0, y1, z, x1, y1, z];
      const u2 = [0, 0, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1];
      pos.splice(0, pos.length, ...p2);
      uvs.splice(0, uvs.length, ...u2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const nz: number[] = [];
    for (let i = 0; i < 6; i++) nz.push(0, 0, facing);
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nz, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    this.add(g, tM.identity(), col, { cell, noOutline: true, glow });
    g.dispose();
  }
}

// ============================================================================
// PALETTE (sRGB 0..1, mirrors kartArt.buildPalette)
// ============================================================================

interface Pal {
  primary: C3;
  secondary: C3;
  trim: C3;
  helmet: C3;
  visor: C3;
  skin: C3;
  wheel: C3;
  seat: C3;
  hair: C3;
  chrome: C3;
  metal: C3;
  dark: C3;
  hub: C3;
  gold: C3;
  tail: C3;
  head: C3;
  bone: C3;
}

function hexC(h: string): C3 {
  const clean = h.trim().replace(/^#/, '');
  const full = clean.length === 3 ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2] : clean.slice(0, 6);
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return [0.78, 0.78, 0.78];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const sc = (c: C3, f: number, lift = 0): C3 => [
  Math.min(1, c[0] * f + lift),
  Math.min(1, c[1] * f + lift),
  Math.min(1, c[2] * f + lift),
];
const mixC = (a: C3, b: C3, t: number): C3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function buildPal(char: CharacterDef, look: KartLook): Pal {
  const p = char.palette;
  const helmet = hexC(p.helmet);
  const gold: C3 = [1, 0.8, 0.2];
  const chrome: C3 = [0.83, 0.87, 0.94];
  const trim = hexC(p.trim);
  return {
    primary: hexC(p.primary),
    secondary: hexC(p.secondary),
    trim,
    helmet,
    visor: hexC(p.visor),
    skin: hexC(p.skin),
    wheel: hexC(p.wheel),
    seat: hexC(p.seat),
    hair: look.hair ? hexC(look.hair) : helmet,
    chrome,
    metal: [0.34, 0.37, 0.46],
    dark: [0.12, 0.1, 0.16],
    hub: look.kitLevel === 2 ? gold : chrome,
    gold,
    tail: [1, 0.13, 0.23],
    head: [1, 0.96, 0.77],
    bone: mixC([0.96, 0.93, 0.82], trim, 0.18),
  };
}

// ============================================================================
// LAYOUT / ANCHOR CONTRACTS
// ============================================================================

export type KartExhaustStyle = 'single' | 'twin' | 'chimney' | 'thruster';

/** Kart-local VFX emitter anchors in WORLD metres (+x right, +y up, +z forward). */
export interface KartFxAnchors {
  readonly exhaustCount: 1 | 2;
  readonly exhaustStyle: KartExhaustStyle;
  /** [x,y,z] x exhaustCount (second triplet mirrors the first for twins). */
  readonly exhausts: Float32Array;
  /** Unit plume direction for the right/only pipe (x is mirrored for the left twin). */
  readonly exhaustDir: Float32Array;
  /** Right rear tyre contact patch (x mirrored for the left tyre). */
  readonly rearWheel: Float32Array;
  /** Flame plume width multiplier. */
  readonly plumeWidth: number;
}

export type AccessoryKind = 'scarf' | 'ponytail' | 'crown' | 'antenna';

export interface AccessoryLayout {
  kind: AccessoryKind;
  parent: 'head' | 'torso' | 'body';
  pivot: V3;
}

export interface WheelLayout {
  x: number;
  y: number;
  z: number;
  r: number;
  front: boolean;
  left: boolean;
}

export interface RigLayout {
  /** FL, FR, RL, RR (art space, wheel centres). */
  wheels: WheelLayout[];
  steerPivot: V3;
  steerTilt: number;
  gripHalf: number;
  hip: V3;
  recline: number;
  /** Right shoulder relative to the hip (left = mirrored x). */
  shoulder: V3;
  neck: V3;
  upperLen: number;
  foreLen: number;
  acc: Array<AccessoryLayout | null>;
  hover: boolean;
  /** Shadow footprint (world metres): full width, full length. */
  shadowW: number;
  shadowL: number;
}

export type RigPartId =
  | 'chassis'
  | 'steer'
  | 'wheelF'
  | 'wheelR'
  | 'torso'
  | 'head'
  | 'armU'
  | 'armF'
  | 'acc0'
  | 'acc1';

export interface RigTemplate {
  look: KartLook;
  parts: Record<'chassis' | 'steer' | 'wheelF' | 'wheelR' | 'torso' | 'head' | 'armU' | 'armF', BakedPart> & {
    acc0: BakedPart | null;
    acc1: BakedPart | null;
  };
  layout: RigLayout;
  anchors: KartFxAnchors;
}

// ============================================================================
// FX ANCHORS PER CHASSIS (art coords from kartArt pipe tips / rear wheels)
// ============================================================================

interface AnchorSpec {
  style: KartExhaustStyle;
  pipe: V3;
  twin: boolean;
  dir: V3;
  rear: V3;
  width: number;
}

const ANCHOR_SPECS: Record<KartChassisKind, AnchorSpec> = {
  pipeFrame: { style: 'single', pipe: [0.4, 0.55, -1.03], twin: false, dir: [0, 0.22, -1], rear: [0.66, 0.04, -0.58], width: 1.0 },
  openWheel: { style: 'single', pipe: [0, 0.46, -0.91], twin: false, dir: [0, 0.06, -1], rear: [0.7, 0.04, -0.62], width: 1.0 },
  monsterBuggy: { style: 'chimney', pipe: [0.22, 1.24, -0.84], twin: true, dir: [0, 1, -0.42], rear: [0.72, 0.04, -0.6], width: 0.9 },
  wedgeGT: { style: 'twin', pipe: [0.3, 0.22, -0.95], twin: true, dir: [0, 0.03, -1], rear: [0.62, 0.04, -0.58], width: 0.85 },
  hoverPod: { style: 'thruster', pipe: [0, 0.5, -1.0], twin: false, dir: [0, 0.03, -1], rear: [0.58, 0.04, -0.55], width: 1.65 },
  heavyCruiser: { style: 'chimney', pipe: [0.42, 1.35, -0.58], twin: true, dir: [0, 1, -0.38], rear: [0.7, 0.04, -0.64], width: 0.95 },
};

const anchorCache = new Map<KartChassisKind, KartFxAnchors>();

export function getChassisFxAnchors(chassis: KartChassisKind): KartFxAnchors {
  const hit = anchorCache.get(chassis);
  if (hit) return hit;
  const s = ANCHOR_SPECS[chassis];
  const S = KART_MODEL_SCALE;
  const exhausts = new Float32Array(6);
  exhausts[0] = s.pipe[0] * S;
  exhausts[1] = s.pipe[1] * S;
  exhausts[2] = s.pipe[2] * S;
  exhausts[3] = -s.pipe[0] * S;
  exhausts[4] = s.pipe[1] * S;
  exhausts[5] = s.pipe[2] * S;
  const dl = Math.hypot(s.dir[0], s.dir[1], s.dir[2]) || 1;
  const anchors: KartFxAnchors = Object.freeze({
    exhaustCount: s.twin ? 2 : 1,
    exhaustStyle: s.style,
    exhausts,
    exhaustDir: new Float32Array([s.dir[0] / dl, s.dir[1] / dl, s.dir[2] / dl]),
    rearWheel: new Float32Array([s.rear[0] * S, s.rear[1] * S, s.rear[2] * S]),
    plumeWidth: s.width,
  });
  anchorCache.set(chassis, anchors);
  return anchors;
}

// ============================================================================
// SHARED PIECES
// ============================================================================

interface ChassisResult {
  wheels: WheelLayout[];
  front: { r: number; hw: number };
  rear: { r: number; hw: number };
  knobby: boolean;
  seatY: number;
  seatZ: number;
  gripY: number;
  gripZ: number;
  recline: number;
}

/**
 * Rear racing number. Each digit is a square stencil quad (glyph = 10/16 of `h`
 * tall, cut-out margins) advanced by h/2 so 2-digit numbers sit snug.
 */
function numberPlate(b: RigBuilder, num: number, cx: number, cy: number, z: number, h: number, plate: C3): void {
  const digits = String(num);
  const adv = h * 0.5;
  const first = cx - (adv * (digits.length - 1)) / 2;
  for (let i = 0; i < digits.length; i++) {
    const mx = first + i * adv;
    b.decal(mx - h / 2, cy - h / 2, mx + h / 2, cy + h / 2, z - i * 0.0015, -1, CELL_DIGIT0 + Number(digits[i]), plate);
  }
}

function taillight(b: RigBuilder, P: Pal, cx: number, cy: number, z: number, hx: number, hy: number): void {
  b.box(cx, cy, z + 0.012, hx, hy, 0.016, P.tail, { glow: true, cells: [CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_TAIL] });
}

function headlight(b: RigBuilder, P: Pal, cx: number, cy: number, z: number, hx: number, hy: number): void {
  b.box(cx, cy, z - 0.012, hx, hy, 0.016, P.head, { glow: true, cells: [CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_HEADLIGHT, CELL_PLAIN] });
}

function exhaustTip(b: RigBuilder, P: Pal, cx: number, cy: number, cz: number, r: number, len: number): void {
  // cylinder along z: group 1 = top cap (+z after rotation? -> faces -y before) — use per-group cells for both caps
  b.cyl('z', cx, cy, cz, r, r, len, P.chrome, { gloss: true, cells: [CELL_PLAIN, CELL_EXHAUST, CELL_EXHAUST] }, true);
}

function steeringColumn(b: RigBuilder, P: Pal, m: ChassisResult, baseY: number, baseZ: number): void {
  b.cap(0, baseY, baseZ, 0, m.gripY - 0.03, m.gripZ + 0.06, 0.035, P.metal);
}

// ============================================================================
// CHASSIS ARCHETYPES (art space mirrors kartArt.ts)
// ============================================================================

function chassisPipeFrame(b: RigBuilder, P: Pal, kit: number, num: number): ChassisResult {
  const rz = -0.58;
  const fz = 0.66;
  b.use('chassis');
  b.cap(-0.6, 0.33, rz, 0.6, 0.33, rz, 0.045, P.metal);
  b.cap(-0.55, 0.26, fz, 0.55, 0.26, fz, 0.04, P.metal);
  b.box(0, 0.19, 0.02, 0.4, 0.035, 0.7, sc(P.seat, 0.9));
  const rail = { gloss: true };
  b.tube([[-0.44, 0.24, -0.74], [-0.44, 0.24, 0.5], [-0.2, 0.24, 0.86], [0.2, 0.24, 0.86], [0.44, 0.24, 0.5], [0.44, 0.24, -0.74]], 0.045, P.chrome, rail);
  for (const s of [-1, 1]) {
    b.tube([[s * 0.46, 0.25, -0.3], [s * 0.62, 0.27, -0.12], [s * 0.62, 0.27, 0.28], [s * 0.46, 0.25, 0.44]], 0.045, P.trim, rail);
  }
  // Low nose fairing with number-board chamfer + trim stripe
  b.slab(0.21, 0.39, [-0.36, 0.36, 0.66, 0.94], [-0.31, 0.31, 0.66, 0.84], P.primary, { gloss: true });
  b.box(0, 0.392, 0.75, 0.09, 0.008, 0.09, P.trim);
  // Upright knee fairing / number panel
  b.slab(0.28, 0.56, [-0.27, 0.27, 0.43, 0.53], [-0.25, 0.25, 0.43, 0.49], P.primary, { gloss: true });
  b.cyl('z', 0, 0.42, 0.53, 0.1, 0.1, 0.008, P.trim, {}, true);
  // Side pods
  for (const s of [-1, 1]) {
    const xi = s * 0.37;
    const xo = s * 0.57;
    const xti = s * 0.37;
    const xto = s * 0.53;
    b.slab(0.23, 0.41, [Math.min(xi, xo), Math.max(xi, xo), -0.32, 0.24], [Math.min(xti, xto), Math.max(xti, xto), -0.28, 0.2], P.secondary, { gloss: true });
  }
  // High-back bucket seat: body-colour shell + trim headrest stripe
  b.box(0, 0.5, -0.36, 0.22, 0.24, 0.06, P.primary, { gloss: true });
  b.box(0, 0.52, -0.423, 0.05, 0.2, 0.006, P.trim);
  b.box(0, 0.3, -0.24, 0.22, 0.06, 0.14, P.seat);
  // Exposed engine (right) with fins + upswept pipe
  b.box(0.24, 0.38, -0.6, 0.14, 0.13, 0.13, P.metal, { cell: CELL_VENT });
  b.box(0.24, 0.54, -0.6, 0.08, 0.04, 0.08, P.secondary, { gloss: true });
  b.tube([[0.34, 0.4, -0.66], [0.4, 0.42, -0.84], [0.4, 0.52, -0.94]], 0.05, P.chrome, rail);
  exhaustTip(b, P, 0.4, 0.55, -0.98, 0.058, 0.045);
  // Fuel tank (left)
  b.ell(-0.24, 0.36, -0.6, 0.12, 0.11, 0.13, P.primary, { gloss: true });
  // Rear bumper hoop + plate with taillights + racing number
  b.tube([[-0.36, 0.24, -0.74], [-0.46, 0.27, -0.9], [0.46, 0.27, -0.9], [0.36, 0.24, -0.74]], 0.045, P.chrome, rail);
  b.box(0, 0.36, -0.86, 0.32, 0.1, 0.04, P.primary, { gloss: true });
  numberPlate(b, num, 0, 0.365, -0.904, 0.24, P.primary);
  taillight(b, P, -0.235, 0.34, -0.905, 0.07, 0.05);
  taillight(b, P, 0.235, 0.34, -0.905, 0.07, 0.05);
  if (kit >= 1) {
    b.cap(-0.26, 0.4, -0.78, -0.26, 0.86, -0.82, 0.03, P.metal);
    b.cap(0.26, 0.4, -0.78, 0.26, 0.86, -0.82, 0.03, P.metal);
    b.slab(0.865, 0.935, [-0.48, 0.48, -0.94, -0.74], [-0.48, 0.48, -0.92, -0.78], P.secondary, { gloss: true });
    b.box(0, 0.936, -0.85, 0.12, 0.006, 0.07, P.trim);
    b.box(-0.49, 0.88, -0.84, 0.02, 0.08, 0.12, P.primary);
    b.box(0.49, 0.88, -0.84, 0.02, 0.08, 0.12, P.primary);
  }
  const m: ChassisResult = {
    wheels: [],
    front: { r: 0.26, hw: 0.11 },
    rear: { r: 0.33, hw: 0.14 },
    knobby: false,
    seatY: 0.36,
    seatZ: -0.2,
    gripY: 0.66,
    gripZ: 0.2,
    recline: 0,
  };
  m.wheels = wheelSet(0.6, 0.26, fz, 0.66, 0.33, rz);
  steeringColumn(b, P, m, 0.3, 0.46);
  return m;
}

function chassisOpenWheel(b: RigBuilder, P: Pal, kit: number, num: number): ChassisResult {
  const rz = -0.62;
  const fz = 0.72;
  b.use('chassis');
  for (const s of [-1, 1]) {
    b.cap(s * 0.2, 0.3, fz - 0.06, s * 0.54, 0.28, fz, 0.026, P.dark);
    b.cap(s * 0.2, 0.36, fz + 0.06, s * 0.54, 0.3, fz, 0.026, P.dark);
    b.cap(s * 0.26, 0.34, rz + 0.08, s * 0.56, 0.36, rz, 0.032, P.dark);
  }
  // Monocoque tub with tapered shoulders
  b.slab(0.2, 0.44, [-0.22, 0.22, -0.6, 0.56], [-0.15, 0.15, -0.6, 0.5], P.primary, { gloss: true });
  b.box(0, 0.442, -0.05, 0.055, 0.006, 0.5, P.trim);
  // Pointed nose cone
  b.hexa([
    -0.15, 0.19, 0.54, 0.15, 0.19, 0.54, -0.1, 0.36, 0.54, 0.1, 0.36, 0.54,
    -0.05, 0.19, 1.14, 0.05, 0.19, 1.14, -0.03, 0.25, 1.1, 0.03, 0.25, 1.1,
  ], P.primary, { gloss: true });
  b.box(0, 0.33, 0.8, 0.045, 0.012, 0.22, P.trim);
  // Front wing + endplates
  b.slab(0.085, 0.125, [-0.6, 0.6, 1.02, 1.22], [-0.6, 0.6, 1.02, 1.14], P.secondary, { gloss: true });
  b.box(-0.6, 0.15, 1.12, 0.02, 0.06, 0.11, P.trim);
  b.box(0.6, 0.15, 1.12, 0.02, 0.06, 0.11, P.trim);
  // Side pods with dark intakes
  for (const s of [-1, 1]) {
    b.slab(0.17, 0.37, [s > 0 ? 0.22 : -0.46, s > 0 ? 0.46 : -0.22, -0.44, 0.16], [s > 0 ? 0.22 : -0.42, s > 0 ? 0.42 : -0.22, -0.4, 0.12], P.primary, { gloss: true });
    b.box(s * 0.34, 0.27, 0.165, 0.1, 0.08, 0.01, P.dark, { cell: CELL_GRILLE });
  }
  // Engine cover + airbox (number on its back)
  b.slab(0.31, 0.57, [-0.17, 0.17, -0.78, -0.34], [-0.1, 0.1, -0.7, -0.34], P.primary, { gloss: true });
  b.box(0, 0.68, -0.44, 0.1, 0.12, 0.12, P.secondary, { gloss: true });
  b.box(0, 0.7, -0.315, 0.07, 0.06, 0.008, P.dark);
  numberPlate(b, num, 0, 0.68, -0.563, 0.2, P.secondary);
  if (kit >= 1) b.slab(0.56, 0.88, [-0.02, 0.02, -0.9, -0.5], [-0.02, 0.02, -0.9, -0.66], P.trim);
  // Big high rear wing
  b.cap(-0.14, 0.44, -0.82, -0.14, 0.94, -0.86, 0.03, P.metal);
  b.cap(0.14, 0.44, -0.82, 0.14, 0.94, -0.86, 0.03, P.metal);
  b.slab(0.945, 1.015, [-0.6, 0.6, -0.99, -0.77], [-0.6, 0.6, -0.97, -0.81], P.secondary, { gloss: true });
  b.box(0, 1.016, -0.89, 0.14, 0.006, 0.08, P.trim);
  if (kit >= 1) b.box(0, 1.08, -0.94, 0.56, 0.02, 0.06, P.primary, { gloss: true });
  b.box(-0.61, 0.94, -0.88, 0.02, 0.14, 0.14, P.primary);
  b.box(0.61, 0.94, -0.88, 0.02, 0.14, 0.14, P.primary);
  // Diffuser, rain light, central exhaust
  b.slab(0.1, 0.22, [-0.3, 0.3, -0.9, -0.7], [-0.3, 0.3, -0.84, -0.7], P.dark);
  taillight(b, P, 0, 0.3, -0.905, 0.07, 0.035);
  exhaustTip(b, P, 0, 0.46, -0.86, 0.058, 0.06);
  const m: ChassisResult = {
    wheels: wheelSet(0.64, 0.28, fz, 0.7, 0.36, rz),
    front: { r: 0.28, hw: 0.13 },
    rear: { r: 0.36, hw: 0.17 },
    knobby: false,
    seatY: 0.3,
    seatZ: -0.12,
    gripY: 0.56,
    gripZ: 0.18,
    recline: 0.06,
  };
  steeringColumn(b, P, m, 0.4, 0.4);
  return m;
}

function chassisMonsterBuggy(b: RigBuilder, P: Pal, kit: number, num: number): ChassisResult {
  const rz = -0.6;
  const fz = 0.66;
  b.use('chassis');
  for (const s of [-1, 1]) {
    b.cap(s * 0.3, 0.52, rz + 0.1, s * 0.6, 0.44, rz, 0.042, P.metal);
    b.cap(s * 0.3, 0.52, fz - 0.1, s * 0.56, 0.4, fz, 0.042, P.metal);
    b.cap(s * 0.36, 0.78, rz + 0.06, s * 0.56, 0.5, rz, 0.052, P.trim, { gloss: true });
  }
  // Tub with skid-plate chamfers + trim stripe, number on the tail
  b.slab(0.47, 0.73, [-0.4, 0.4, -0.5, 0.5], [-0.4, 0.4, -0.64, 0.64], P.primary, { gloss: true });
  b.box(0, 0.732, 0, 0.08, 0.006, 0.6, P.trim);
  b.slab(0.43, 0.5, [-0.3, 0.3, -0.42, 0.44], [-0.3, 0.3, -0.48, 0.52], P.metal);
  numberPlate(b, num, 0, 0.61, -0.645, 0.24, P.primary);
  // Bull bar + headlights
  b.tube([[-0.3, 0.52, 0.66], [-0.3, 0.84, 0.72], [0.3, 0.84, 0.72], [0.3, 0.52, 0.66]], 0.047, P.chrome, { gloss: true });
  b.cap(-0.3, 0.66, 0.7, 0.3, 0.66, 0.7, 0.04, P.chrome, { gloss: true });
  headlight(b, P, -0.17, 0.6, 0.655, 0.07, 0.045);
  headlight(b, P, 0.17, 0.6, 0.655, 0.07, 0.045);
  // Roll cage
  b.tube([[-0.38, 0.7, -0.46], [-0.36, 1.16, -0.44], [0.36, 1.16, -0.44], [0.38, 0.7, -0.46]], 0.052, P.trim, { gloss: true });
  b.tube([[-0.36, 0.72, 0.4], [-0.36, 1.12, 0.08], [-0.36, 1.16, -0.44]], 0.046, P.trim, { gloss: true });
  b.tube([[0.36, 0.72, 0.4], [0.36, 1.12, 0.08], [0.36, 1.16, -0.44]], 0.046, P.trim, { gloss: true });
  b.box(0, 1.24, -0.44, 0.26 + kit * 0.06, 0.05, 0.04, P.dark, { cells: [CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_CHECKER, CELL_PLAIN] });
  // Rear engine block, intake scoop, twin vertical stacks
  b.slab(0.68, 0.96, [-0.26, 0.26, -0.82, -0.5], [-0.22, 0.22, -0.74, -0.5], P.primary, { gloss: true });
  b.box(0.265, 0.82, -0.66, 0.012, 0.12, 0.14, P.metal, { cell: CELL_VENT });
  b.box(-0.265, 0.82, -0.66, 0.012, 0.12, 0.14, P.metal, { cell: CELL_VENT });
  b.slab(0.94, 1.06, [-0.11, 0.11, -0.72, -0.52], [-0.1, 0.1, -0.72, -0.58], P.chrome, { gloss: true });
  for (const s of [-1, 1]) {
    b.cap(s * 0.2, 0.8, -0.82, s * 0.22, 1.16, -0.84, 0.052, P.chrome, { gloss: true });
    b.cyl('y', s * 0.22, 1.2, -0.84, 0.06, 0.06, 0.035, P.dark, { cells: [CELL_PLAIN, CELL_EXHAUST, CELL_PLAIN] }, true);
  }
  b.cap(-0.42, 0.5, -0.72, 0.42, 0.5, -0.72, 0.047, P.chrome, { gloss: true });
  taillight(b, P, -0.3, 0.64, -0.655, 0.065, 0.045);
  taillight(b, P, 0.3, 0.64, -0.655, 0.065, 0.045);
  b.box(0, 0.86, -0.32, 0.22, 0.2, 0.06, P.seat);
  const m: ChassisResult = {
    wheels: wheelSet(0.68, 0.4, fz, 0.72, 0.44, rz),
    front: { r: 0.4, hw: 0.17 },
    rear: { r: 0.44, hw: 0.19 },
    knobby: true,
    seatY: 0.66,
    seatZ: -0.16,
    gripY: 0.98,
    gripZ: 0.2,
    recline: 0,
  };
  steeringColumn(b, P, m, 0.7, 0.42);
  return m;
}

function chassisWedgeGT(b: RigBuilder, P: Pal, kit: number, num: number): ChassisResult {
  const rz = -0.58;
  const fz = 0.68;
  b.use('chassis');
  // Wedge body: sloped hood, tumblehome sides, raked deck
  b.slab(0.16, 0.58, [-0.5, 0.5, -0.9, 0.92], [-0.4, 0.4, -0.74, 0.34], P.primary, { gloss: true });
  // Hood + roof racing stripes
  b.slab(0.16, 0.585, [-0.07, 0.07, -0.74, 0.93], [-0.07, 0.07, -0.74, 0.345], P.trim, { gloss: true, cells: [CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_PLAIN] });
  for (const s of [-1, 1]) {
    b.box(s * 0.13, 0.584, -0.2, 0.02, 0.006, 0.52, P.secondary);
    // Side intake slats + pinstripe
    b.box(s * 0.462, 0.36, -0.31, 0.03, 0.09, 0.18, P.dark, { cell: CELL_GRILLE });
    b.box(s * 0.47, 0.37, 0.34, 0.012, 0.022, 0.42, P.trim);
    // Wheel-arch flares
    b.hemi(s * 0.55, 0.33, rz, 0.13, 0.3, 0.42, P.primary, { gloss: true });
    b.hemi(s * 0.52, 0.28, fz, 0.12, 0.26, 0.36, P.primary, { gloss: true });
  }
  // Low dark windscreen in front of the driver
  b.slab(0.52, 0.66, [-0.3, 0.3, 0.17, 0.27], [-0.28, 0.28, 0.17, 0.21], sc(P.visor, 0.55), { gloss: true, cells: [CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_VISOR, CELL_VISOR] });
  if (kit >= 1) b.slab(0.42, 0.52, [-0.12, 0.12, 0.34, 0.66], [-0.11, 0.11, 0.34, 0.56], P.secondary, { gloss: true, cells: [CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_GRILLE, CELL_PLAIN] });
  // Big rear spoiler
  b.box(-0.34, 0.7, -0.8, 0.035, 0.13, 0.06, P.secondary);
  b.box(0.34, 0.7, -0.8, 0.035, 0.13, 0.06, P.secondary);
  b.slab(0.825, 0.895, [-0.56, 0.56, -0.95, -0.69], [-0.56, 0.56, -0.93, -0.73], P.secondary, { gloss: true });
  b.box(0, 0.896, -0.83, 0.1, 0.006, 0.09, P.trim);
  b.box(-0.57, 0.84, -0.82, 0.02, 0.08, 0.14, P.trim);
  b.box(0.57, 0.84, -0.82, 0.02, 0.08, 0.14, P.trim);
  // Full-width taillight bar with the racing number badge in the middle
  taillight(b, P, -0.27, 0.44, -0.905, 0.17, 0.04);
  taillight(b, P, 0.27, 0.44, -0.905, 0.17, 0.04);
  b.box(0, 0.44, -0.898, 0.11, 0.07, 0.008, P.dark);
  numberPlate(b, num, 0, 0.44, -0.908, 0.16, P.dark);
  exhaustTip(b, P, -0.3, 0.22, -0.92, 0.048, 0.045);
  exhaustTip(b, P, 0.3, 0.22, -0.92, 0.048, 0.045);
  headlight(b, P, -0.3, 0.27, 0.9, 0.1, 0.026);
  headlight(b, P, 0.3, 0.27, 0.9, 0.1, 0.026);
  return {
    wheels: wheelSet(0.58, 0.28, fz, 0.62, 0.33, rz),
    front: { r: 0.28, hw: 0.13 },
    rear: { r: 0.33, hw: 0.16 },
    knobby: false,
    seatY: 0.36,
    seatZ: -0.2,
    gripY: 0.66,
    gripZ: 0.14,
    recline: 0.03,
  };
}

function chassisHoverPod(b: RigBuilder, P: Pal, kit: number, num: number): ChassisResult {
  b.use('chassis');
  // Pontoon skirts with glowing underlights
  for (const s of [-1, 1]) {
    b.ell(s * 0.58, 0.3, 0.02, 0.15, 0.12, 0.86, P.secondary, { gloss: true });
    b.ell(s * 0.58, 0.2, 0.02, 0.11, 0.025, 0.7, P.visor, { glow: true, noOutline: true }, true);
    taillight(b, P, s * 0.58, 0.32, -0.83, 0.05, 0.04);
    if (kit >= 1) b.slab(0.4, 0.44, [s > 0 ? 0.64 : -0.88, s > 0 ? 0.88 : -0.64, -0.62, -0.22], [s > 0 ? 0.64 : -0.86, s > 0 ? 0.86 : -0.64, -0.6, -0.3], P.trim, { gloss: true });
  }
  // Main pod hull + chrome belt line + trim spine
  b.ell(0, 0.5, 0.02, 0.46, 0.29, 0.98, P.primary, { gloss: true });
  b.ell(0, 0.46, 0.02, 0.468, 0.035, 0.99, P.chrome, { gloss: true, noOutline: true });
  b.ell(0, 0.52, 0.12, 0.06, 0.28, 0.86, P.trim, { gloss: true, noOutline: true });
  b.ell(0, 0.48, 0.99, 0.06, 0.05, 0.04, P.visor, { glow: true });
  // Wrap-around windscreen
  b.slab(0.75, 0.88, [-0.24, 0.24, 0.31, 0.37], [-0.22, 0.22, 0.31, 0.34], sc(P.visor, 0.7), { gloss: true, cells: [CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_VISOR, CELL_VISOR] });
  // Tail fin
  b.slab(0.7, 1.18, [-0.03, 0.03, -0.84, -0.48], [-0.025, 0.025, -0.8, -0.66], P.trim, { gloss: true });
  // Single wide oval thruster with glowing core
  b.cyl('z', 0, 0.5, -0.92, 0.26, 0.15, 0.07, P.chrome, { gloss: true, cells: [CELL_PLAIN, CELL_PLAIN, CELL_PLAIN] });
  b.decal(-0.24, 0.37, 0.24, 0.63, -0.996, -1, CELL_THRUSTER, P.visor, true);
  numberPlate(b, num, 0, 0.74, -0.86, 0.2, P.primary);
  return {
    wheels: wheelSet(0.54, 0.2, 0.6, 0.58, 0.22, -0.55),
    front: { r: 0.2, hw: 0.09 },
    rear: { r: 0.22, hw: 0.1 },
    knobby: false,
    seatY: 0.5,
    seatZ: -0.16,
    gripY: 0.8,
    gripZ: 0.18,
    recline: 0,
  };
}

function chassisHeavyCruiser(b: RigBuilder, P: Pal, kit: number, num: number): ChassisResult {
  const rz = -0.64;
  const fz = 0.74;
  b.use('chassis');
  b.slab(0.21, 0.55, [-0.5, 0.5, -0.94, 1.02], [-0.5, 0.5, -0.7, 0.8], P.primary, { gloss: true });
  b.box(0, 0.552, 0.45, 0.05, 0.006, 0.34, P.trim);
  for (const s of [-1, 1]) {
    b.box(s * 0.505, 0.4, 0.04, 0.008, 0.035, 0.9, P.chrome, { gloss: true });
    b.hemi(s * 0.68, 0.44, rz, 0.23, 0.48, 0.5, P.secondary, { gloss: true });
    b.hemi(s * 0.64, 0.38, fz, 0.2, 0.4, 0.42, P.secondary, { gloss: true });
    b.ell(s * 0.64, 0.66, fz + 0.3, 0.075, 0.07, 0.05, P.head, { glow: true });
    // Twin tall chrome stacks + tail fins + tall taillights
    b.cap(s * 0.4, 0.52, -0.52, s * 0.42, 1.28, -0.58, 0.066, P.chrome, { gloss: true });
    b.cyl('y', s * 0.42, 1.32, -0.58, 0.072, 0.072, 0.035, P.metal, { cells: [CELL_PLAIN, CELL_EXHAUST, CELL_PLAIN] }, true);
    b.slab(0.52, 0.76, [s > 0 ? 0.43 : -0.49, s > 0 ? 0.49 : -0.43, -0.92, -0.6], [s > 0 ? 0.43 : -0.49, s > 0 ? 0.49 : -0.43, -0.92, -0.78], P.secondary, { gloss: true });
    taillight(b, P, s * 0.42, 0.42, -0.945, 0.055, 0.09);
    if (kit >= 1) b.cap(s * 0.56, 0.2, -0.42, s * 0.56, 0.2, 0.46, 0.05, P.chrome, { gloss: true });
  }
  b.box(0, 0.42, 1.03, 0.3, 0.12, 0.02, P.chrome, { gloss: true, cells: [CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_GRILLE, CELL_PLAIN] });
  b.cap(-0.54, 0.24, 1.04, 0.54, 0.24, 1.04, 0.06, P.chrome, { gloss: true });
  b.cap(-0.54, 0.26, -0.96, 0.54, 0.26, -0.96, 0.06, P.chrome, { gloss: true });
  b.spike(0, 0.55, 0.82, 0, 0.67, 0.94, 0.04, P.gold, { gloss: true });
  b.box(0, 0.66, -0.32, 0.36, 0.18, 0.08, P.seat, { cell: CELL_VENT, uvRepeat: [2, 1] });
  numberPlate(b, num, 0, 0.4, -0.945, 0.22, P.primary);
  const m: ChassisResult = {
    wheels: wheelSet(0.66, 0.33, fz, 0.7, 0.4, rz),
    front: { r: 0.33, hw: 0.15 },
    rear: { r: 0.4, hw: 0.18 },
    knobby: false,
    seatY: 0.54,
    seatZ: -0.14,
    gripY: 0.86,
    gripZ: 0.24,
    recline: 0.02,
  };
  steeringColumn(b, P, m, 0.5, 0.5);
  return m;
}

function wheelSet(fx: number, fr: number, fz: number, rx: number, rr: number, rz: number): WheelLayout[] {
  return [
    { x: -fx, y: fr, z: fz, r: fr, front: true, left: true },
    { x: fx, y: fr, z: fz, r: fr, front: true, left: false },
    { x: -rx, y: rr, z: rz, r: rr, front: false, left: true },
    { x: rx, y: rr, z: rz, r: rr, front: false, left: false },
  ];
}

const CHASSIS_BUILDERS: Record<KartChassisKind, (b: RigBuilder, P: Pal, kit: number, num: number) => ChassisResult> = {
  pipeFrame: chassisPipeFrame,
  openWheel: chassisOpenWheel,
  monsterBuggy: chassisMonsterBuggy,
  wedgeGT: chassisWedgeGT,
  hoverPod: chassisHoverPod,
  heavyCruiser: chassisHeavyCruiser,
};

// ============================================================================
// WHEELS (built at the origin, hub cap on +x; left wheels mirror at runtime)
// ============================================================================

function buildWheel(b: RigBuilder, P: Pal, r: number, hw: number, knobby: boolean): void {
  b.cyl('x', 0, 0, 0, r, r, hw, knobby ? sc(P.wheel, 1.05) : P.wheel, {
    cells: [knobby ? CELL_KNOBBY : CELL_TREAD, CELL_SIDEWALL, CELL_SIDEWALL],
    uvRepeat: [knobby ? 5 : 7, 1],
  });
  b.cyl('x', hw + 0.004, 0, 0, r * 0.62, r * 0.62, 0.016, P.hub, { gloss: true, cells: [CELL_PLAIN, CELL_HUB, CELL_HUB] });
  b.ell(hw + 0.03, 0, 0, 0.03, r * 0.17, r * 0.17, P.trim, { gloss: true }, true);
}

// ============================================================================
// DRIVER + HEADGEAR
// ============================================================================

const HEAD_R = 0.28;

function face(b: RigBuilder, P: Pal, hx: number, hy: number, hz: number): void {
  b.ell(hx, hy, hz, HEAD_R, HEAD_R * 0.98, HEAD_R, P.skin);
  b.ell(hx - HEAD_R * 0.98, hy - 0.02, hz, 0.05, 0.08, 0.06, P.skin, {}, true);
  b.ell(hx + HEAD_R * 0.98, hy - 0.02, hz, 0.05, 0.08, 0.06, P.skin, {}, true);
  b.decal(hx - 0.15, hy - 0.08, hx + 0.15, hy + 0.12, hz + HEAD_R * 0.965, 1, CELL_EYES, P.skin);
}

/** Hair cap: dome tilted back so it frames the face and covers the nape. */
function hairCap(b: RigBuilder, col: C3, hx: number, hy: number, hz: number, o: PrimOpts = {}): void {
  b.hemi(hx, hy - 0.02, hz - 0.03, HEAD_R * 1.08, HEAD_R * 1.06, HEAD_R * 1.1, col, o, -0.42);
}

function buildHeadgear(b: RigBuilder, P: Pal, kind: KartHeadgearKind, hx: number, hy: number, hz: number): void {
  switch (kind) {
    case 'visorHelmet': {
      const hr = 0.34;
      b.ell(hx, hy, hz, hr, hr * 0.97, hr * 1.02, P.helmet, { gloss: true });
      b.slab(hy - 0.12, hy + 0.1, [hx - 0.27, hx + 0.27, hz + 0.16, hz + 0.33], [hx - 0.25, hx + 0.25, hz + 0.14, hz + 0.3], P.visor, {
        gloss: true,
        cells: [CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_VISOR, CELL_PLAIN],
      });
      b.ell(hx, hy + 0.06, hz - 0.02, 0.06, hr * 1.0, hr * 1.04, P.trim, { gloss: true, noOutline: true });
      b.cyl('y', hx, hy - hr * 0.78, hz, hr * 0.74, hr * 0.74, 0.03, P.trim, {}, true);
      break;
    }
    case 'hornedHelmet': {
      const hr = 0.35;
      b.ell(hx, hy, hz, hr, hr, hr * 1.02, P.helmet, { gloss: true });
      b.box(hx, hy + 0.02, hz + hr * 0.9, 0.19, 0.035, 0.03, P.visor, { glow: true });
      b.box(hx, hy - 0.1, hz + hr * 0.88, 0.035, 0.1, 0.03, P.visor, { glow: true });
      b.box(hx, hy + 0.32, hz - 0.02, 0.03, 0.05, 0.24, P.trim, { gloss: true });
      for (const s of [-1, 1]) {
        b.cap(hx + s * 0.28, hy + 0.1, hz, hx + s * 0.46, hy + 0.22, hz - 0.02, 0.07, P.bone, { gloss: true });
        b.cap(hx + s * 0.46, hy + 0.22, hz - 0.02, hx + s * 0.52, hy + 0.44, hz - 0.06, 0.05, P.bone, { gloss: true });
        b.spike(hx + s * 0.52, hy + 0.44, hz - 0.06, hx + s * 0.5, hy + 0.62, hz - 0.1, 0.04, P.bone, { gloss: true });
      }
      break;
    }
    case 'gogglesScarf': {
      face(b, P, hx, hy, hz);
      b.hemi(hx, hy + 0.01, hz - 0.02, HEAD_R * 1.1, HEAD_R * 1.04, HEAD_R * 1.1, P.helmet, { gloss: true }, -0.5);
      b.ell(hx, hy + 0.12, hz - 0.01, HEAD_R * 1.11, 0.035, HEAD_R * 1.11, P.seat, { noOutline: true });
      for (const s of [-1, 1]) {
        b.ell(hx + s * 0.27, hy - 0.1, hz - 0.02, 0.06, 0.13, 0.1, P.helmet);
        b.cyl('z', hx + s * 0.12, hy + 0.15, hz + 0.25, 0.085, 0.075, 0.03, P.trim, { cells: [CELL_PLAIN, CELL_VISOR, CELL_PLAIN] }, true);
      }
      break;
    }
    case 'backwardsCap': {
      face(b, P, hx, hy, hz);
      hairCap(b, P.hair, hx, hy - 0.03, hz);
      b.hemi(hx, hy + 0.05, hz, HEAD_R * 1.1, HEAD_R * 0.98, HEAD_R * 1.1, P.helmet, { gloss: true });
      b.box(hx, hy + 0.15, hz + HEAD_R * 0.98, 0.09, 0.07, 0.012, P.trim, { noOutline: true });
      b.slab(hy + 0.04, hy + 0.08, [hx - 0.17, hx + 0.17, hz - 0.52, hz - 0.26], [hx - 0.16, hx + 0.16, hz - 0.5, hz - 0.26], P.trim, { gloss: true });
      b.box(hx, hy + 0.11, hz - 0.29, 0.1, 0.03, 0.02, P.dark);
      b.ell(hx, hy + 0.32, hz, 0.04, 0.03, 0.04, P.trim, {}, true);
      break;
    }
    case 'spikyHair': {
      face(b, P, hx, hy, hz);
      hairCap(b, P.hair, hx, hy, hz, { gloss: true });
      const spikes: number[][] = [
        [0, 1, -0.2], [-0.62, 0.72, -0.2], [0.62, 0.72, -0.2], [0, 0.42, -0.9],
        [-0.5, 0.38, -0.76], [0.5, 0.38, -0.76], [0, 0.8, 0.6], [-0.36, 0.86, 0.36], [0.36, 0.86, 0.36],
      ];
      for (const d of spikes) {
        const l = Math.hypot(d[0], d[1], d[2]);
        const ux = d[0] / l;
        const uy = d[1] / l;
        const uz = d[2] / l;
        const reach = uz > 0.3 ? 0.46 : 0.58;
        b.spike(hx + ux * 0.2, hy + 0.04 + uy * 0.2, hz + uz * 0.2, hx + ux * reach, hy + 0.04 + uy * reach, hz + uz * reach, 0.1, P.hair, { gloss: true });
      }
      break;
    }
    case 'shades': {
      face(b, P, hx, hy, hz);
      hairCap(b, P.hair, hx, hy, hz, { gloss: true });
      b.ell(hx, hy + 0.25, hz + 0.1, 0.2, 0.12, 0.18, P.hair, { gloss: true });
      b.box(hx, hy + 0.03, hz + 0.27, 0.25, 0.055, 0.03, [0.09, 0.07, 0.13], {
        gloss: true,
        cells: [CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_PLAIN, CELL_SHADES, CELL_PLAIN],
      });
      for (const s of [-1, 1]) b.box(hx + s * 0.27, hy + 0.04, hz + 0.08, 0.015, 0.02, 0.18, P.dark);
      break;
    }
    case 'crown': {
      face(b, P, hx, hy, hz);
      hairCap(b, P.hair, hx, hy, hz, { gloss: true });
      b.ell(hx, hy - 0.12, hz - 0.12, HEAD_R * 1.12, HEAD_R * 1.2, HEAD_R * 0.9, P.hair, { gloss: true });
      b.ell(hx, hy - 0.34, hz - 0.16, 0.26, 0.18, 0.15, P.hair, { gloss: true });
      break;
    }
    case 'mohawk': {
      face(b, P, hx, hy, hz);
      const crest: number[][] = [[0.18, 0.4], [0.06, 0.52], [-0.08, 0.54], [-0.22, 0.46], [-0.32, 0.3]];
      for (const [zOff, h] of crest) {
        b.spike(hx, hy + 0.2, hz + zOff, hx, hy + 0.2 + h * 0.64, hz + zOff - 0.08, 0.075, P.hair, { gloss: true });
      }
      b.slab(hy + 0.18, hy + 0.3, [hx - 0.055, hx + 0.055, hz - 0.3, hz + 0.22], [hx - 0.05, hx + 0.05, hz - 0.28, hz + 0.2], P.hair, { gloss: true });
      b.ell(hx + 0.29, hy - 0.12, hz, 0.03, 0.03, 0.03, P.trim, { glow: true }, true);
      break;
    }
    case 'ponytail': {
      face(b, P, hx, hy, hz);
      hairCap(b, P.hair, hx, hy, hz, { gloss: true });
      b.ell(hx, hy + 0.1, hz - 0.01, HEAD_R * 1.1, 0.03, HEAD_R * 1.12, P.trim, { noOutline: true });
      break;
    }
    case 'headphones': {
      face(b, P, hx, hy, hz);
      hairCap(b, P.hair, hx, hy, hz, { gloss: true });
      b.tube([[hx - 0.3, hy + 0.02, hz], [hx - 0.24, hy + 0.28, hz], [hx, hy + 0.37, hz], [hx + 0.24, hy + 0.28, hz], [hx + 0.3, hy + 0.02, hz]], 0.036, P.dark, { gloss: true });
      for (const s of [-1, 1]) {
        b.cyl('x', hx + s * 0.31, hy - 0.02, hz, 0.12, 0.12, 0.055, P.trim, { gloss: true, cells: [CELL_PLAIN, CELL_HEADLIGHT, CELL_HEADLIGHT] });
      }
      break;
    }
  }
}

function buildAccessory(b: RigBuilder, P: Pal, kind: AccessoryKind, variant: number): void {
  switch (kind) {
    case 'scarf': {
      const col = variant === 0 ? P.trim : sc(P.trim, 0.82);
      if (variant === 0) b.tube([[0, 0, 0], [-0.04, 0.03, -0.24], [0.02, 0.07, -0.46]], 0.056, col, { gloss: true });
      else b.tube([[0, 0, 0], [0.06, -0.01, -0.2], [0.03, 0.04, -0.38]], 0.05, col, { gloss: true });
      break;
    }
    case 'ponytail': {
      b.ell(0, 0, 0, 0.075, 0.075, 0.065, P.trim, { gloss: true });
      b.cap(0, -0.02, -0.04, 0, -0.17, -0.25, 0.09, P.hair, { gloss: true });
      b.ell(0, -0.24, -0.31, 0.085, 0.11, 0.085, P.hair, { gloss: true });
      break;
    }
    case 'crown': {
      b.cyl('y', 0, 0, 0, 0.21, 0.21, 0.05, P.gold, { gloss: true });
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + Math.PI / 2;
        const px = Math.cos(a) * 0.16;
        const pz = Math.sin(a) * 0.16;
        b.spike(px, 0.03, pz, px, 0.21, pz, 0.055, P.gold, { gloss: true });
      }
      b.ell(0, 0.01, 0.21, 0.045, 0.04, 0.03, P.visor, { glow: true }, true);
      break;
    }
    case 'antenna': {
      b.cap(0, 0, 0, 0.06, 0.52, -0.16, 0.022, P.metal);
      b.ell(0.06, 0.55, -0.16, 0.05, 0.05, 0.05, P.trim, { glow: true }, true);
      break;
    }
  }
}

// ============================================================================
// TEMPLATE ASSEMBLY + CACHE
// ============================================================================

const templateCache = new Map<string, RigTemplate>();

const SHOULDER: V3 = [0.23, 0.42, 0.02];
const NECK: V3 = [0, 0.56, 0.02];
const UPPER_LEN = 0.25;
const FORE_LEN = 0.27;

function accessoryFor(look: KartLook): AccessoryLayout | null {
  switch (look.headgear) {
    case 'gogglesScarf':
      return { kind: 'scarf', parent: 'torso', pivot: [-0.07, 0.49, -0.14] };
    case 'ponytail':
      return { kind: 'ponytail', parent: 'head', pivot: [0, 0.32, -0.28] };
    case 'crown':
      return { kind: 'crown', parent: 'head', pivot: [0, 0.5, 0.01] };
    default:
      return null;
  }
}

/** True once a racer's rig template has been built (prewarm / cache query). */
export function hasKartRigTemplate(charId: string): boolean {
  return templateCache.has(charId);
}

export function getKartRigTemplate(char: CharacterDef): RigTemplate {
  const cached = templateCache.get(char.id);
  if (cached) return cached;

  const look = getKartLook(char);
  const P = buildPal(char, look);
  const b = new RigBuilder();
  const num = Math.max(0, Math.floor(char.slotIndex)) + 1;

  const m = CHASSIS_BUILDERS[look.chassis](b, P, look.kitLevel, num);

  // Steering wheel (local: ring in the XY plane facing the driver along -z)
  b.use('steer');
  b.torusZ(0, 0, 0, 0.155, 0.034, sc(P.wheel, 1.3, 0.05), { gloss: true });
  b.cyl('z', 0, 0, 0, 0.05, 0.05, 0.02, P.trim, { gloss: true }, true);
  b.box(0, -0.075, 0, 0.018, 0.075, 0.014, P.metal);
  b.box(0, 0, 0, 0.15, 0.014, 0.012, P.metal);

  // Wheels
  b.use('wheelF');
  buildWheel(b, P, m.front.r, m.front.hw, m.knobby);
  b.use('wheelR');
  buildWheel(b, P, m.rear.r, m.rear.hw, m.knobby);

  // Driver torso (local origin = hip pivot)
  b.use('torso');
  b.ell(0, 0.3, 0, 0.26, 0.27, 0.19, P.secondary, { gloss: true });
  b.box(0, 0.3, 0.165, 0.055, 0.17, 0.03, P.trim, { noOutline: true });
  b.box(0, 0.32, -0.168, 0.06, 0.17, 0.03, P.trim, { noOutline: true });
  b.ell(-0.22, 0.44, 0, 0.1, 0.09, 0.1, P.primary, { gloss: true });
  b.ell(0.22, 0.44, 0, 0.1, 0.09, 0.1, P.primary, { gloss: true });
  b.cap(0, 0.46, 0, 0, 0.6, 0.02, 0.08, P.skin);
  if (look.headgear === 'gogglesScarf') b.ell(0, 0.5, 0, 0.21, 0.075, 0.19, P.trim, { gloss: true });

  // Head (local origin = neck pivot; head centre sits 0.22 above it)
  b.use('head');
  buildHeadgear(b, P, look.headgear, 0, 0.22, 0.01);

  // Arms (unit-direction bones along +y; forearm carries the glove)
  b.use('armU');
  b.cap(0, 0, 0, 0, UPPER_LEN, 0, 0.074, P.secondary);
  b.use('armF');
  b.cap(0, 0, 0, 0, FORE_LEN - 0.04, 0, 0.066, P.secondary);
  b.cyl('y', 0, FORE_LEN - 0.07, 0, 0.078, 0.078, 0.025, P.trim, {}, true);
  b.ell(0, FORE_LEN, 0, 0.112, 0.108, 0.105, P.trim, { gloss: true });

  // Secondary-motion accessories
  const acc: Array<AccessoryLayout | null> = [null, null];
  const headAcc = accessoryFor(look);
  if (headAcc) {
    acc[0] = headAcc;
    b.use('acc0');
    buildAccessory(b, P, headAcc.kind, 0);
    if (headAcc.kind === 'scarf') {
      acc[1] = { kind: 'scarf', parent: 'torso', pivot: [0.07, 0.47, -0.14] };
      b.use('acc1');
      buildAccessory(b, P, 'scarf', 1);
    }
  }
  if (look.chassis === 'hoverPod') {
    const slot = acc[0] ? 1 : 0;
    acc[slot] = { kind: 'antenna', parent: 'body', pivot: [0.32, 0.72, -0.52] };
    b.use(slot === 0 ? 'acc0' : 'acc1');
    buildAccessory(b, P, 'antenna', 0);
  }

  const reqd = (name: string): BakedPart => {
    const part = b.bake(name);
    if (!part) throw new Error(`kart rig part ${name} missing for ${char.id}`);
    return part;
  };

  const S = KART_MODEL_SCALE;
  const maxX = Math.max(...m.wheels.map((w) => Math.abs(w.x) + (w.front ? m.front.hw : m.rear.hw)));
  const front = m.wheels[0];
  const rear = m.wheels[2];
  const layout: RigLayout = {
    wheels: m.wheels,
    steerPivot: [0, m.gripY, m.gripZ + 0.03],
    steerTilt: -0.62,
    gripHalf: 0.15,
    hip: [0, m.seatY, m.seatZ - m.recline],
    recline: m.recline,
    shoulder: SHOULDER,
    neck: NECK,
    upperLen: UPPER_LEN,
    foreLen: FORE_LEN,
    acc,
    hover: look.chassis === 'hoverPod',
    shadowW: maxX * 2 * S * 1.12,
    shadowL: (front.z + front.r - (rear.z - rear.r)) * S * 1.12,
  };

  const tpl: RigTemplate = {
    look,
    parts: {
      chassis: reqd('chassis'),
      steer: reqd('steer'),
      wheelF: reqd('wheelF'),
      wheelR: reqd('wheelR'),
      torso: reqd('torso'),
      head: reqd('head'),
      armU: reqd('armU'),
      armF: reqd('armF'),
      acc0: b.bake('acc0'),
      acc1: b.bake('acc1'),
    },
    layout,
    anchors: getChassisFxAnchors(look.chassis),
  };
  templateCache.set(char.id, tpl);
  return tpl;
}
