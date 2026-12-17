// ============================================================================
// KRUNKED KARTZ — 3D TRACK & BATTLE ARENA GEOMETRY BUILDER
// Builds complete, watertight, retro-3D tracks from CompiledTrack and full
// Battle Arenas (including cyber Cage Manifolds) from ArenaDef.
// Features zero void tears, live countdown/GO gantry lights + fluttering
// checkered flags, animated instanced scenery (cheering grandstands, swaying
// foliage, bouncing mushrooms, erupting volcano embers, hovering crystal
// halos, spinning ring-gate energy rings, banking thruster ships), glowing
// boost/ramp guide rails, animated Water/Lava/Conveyor/Color-Switch surfaces,
// and vibrant pulsing Battle Arenas. Zero per-frame heap allocations!
// ============================================================================

import * as THREE from 'three';
import {
  GroundType,
  type ArenaDef,
  type EraId,
  type GroundTypeId,
  type SceneryAnchor,
  type SceneryKind,
  type SimState,
  type TrackDef,
} from '../contracts/index.js';
import { CEL_INK_HEX, HERO_CEL_PALETTES } from './kartGlbLoader.js';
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
import {
  createAwningTexture,
  createBarrierTexture,
  createBuildingFacadeTexture,
  createGrandstandFacadeTexture,
  createPropSpriteTexture,
  createPylonTexture,
  createTurnArrowSignTexture,
  getPropSpriteAspect,
  type PropSpriteKind,
} from '../assets/eraTrackArt.js';

export interface SceneGeometryHandle {
  root: THREE.Group;
  update: (timeSec: number, colorSwitchPhase: number, state?: SimState) => void;
  dispose: () => void;
}

// ============================================================================
// CEL-INK WORLD LOOK (same inked arcade universe as the hero karts)
//  - every lit world material gets the kart toon ramp: hard light bands from
//    the real sun + an era-tinted cool fill on shaded faces (never grey mud)
//  - landmark / scenery / barrier solids get an inverted-hull ink silhouette
//    whose weight is set in screen pixels (so it survives retro240 / retro320),
//    tapers with distance and melts into the fog instead of blobbing far props
// ============================================================================

/** Viewport height (px) of the view being rendered; drives the ink line weight. */
const WORLD_INK_VIEW_H: THREE.IUniform<number> = { value: 720 };

/**
 * Call right before each `renderer.render(worldScene, cam)` with that viewport's
 * height in buffer pixels (split-screen quadrants and the mirror inset differ).
 */
export function setWorldInkViewport(heightPx: number): void {
  WORLD_INK_VIEW_H.value = Number.isFinite(heightPx) && heightPx > 1 ? heightPx : 1;
}

const CEL_LAMBERT_CACHE_KEY = 'krunked-cel-lambert-v1';

/** Drop-in replacement for three's `lights_lambert_pars_fragment` chunk (r174 signature). */
const CEL_LAMBERT_PARS_FRAGMENT = /* glsl */ `
varying vec3 vViewPosition;

struct LambertMaterial {

	vec3 diffuseColor;
	float specularStrength;

};

uniform vec3 uCelLit;
uniform vec3 uCelShade;

void RE_Direct_Lambert( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {

	// Hard toon ramp (same band edges as the kart rigs) instead of a smooth N.L falloff
	float celNL = dot( geometryNormal, directLight.direction );
	float celBand = celNL > 0.36 ? 1.0 : ( celNL > -0.12 ? 0.58 : ( celNL > -0.55 ? 0.16 : 0.0 ) );
	vec3 celDiffuse = BRDF_Lambert( material.diffuseColor );

	reflectedLight.directDiffuse += celBand * directLight.color * mix( vec3( 1.0 ), uCelLit, step( 0.9, celBand ) ) * celDiffuse;

	// Era-tinted cool fill: shaded faces read as inked colour
	reflectedLight.indirectDiffuse += ( 1.0 - celBand ) * uCelShade * celDiffuse;

}

void RE_IndirectDiffuse_Lambert( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {

	reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );

}

#define RE_Direct				RE_Direct_Lambert
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Lambert
`;

const INK_VERT = /* glsl */ `
attribute vec3 inkNormal;
uniform float uInkViewH;
uniform float uInkWidth;
#include <fog_pars_vertex>
void main() {
  vec3 inkN = inkNormal;
  vec4 inkPos = vec4( position, 1.0 );
  #ifdef USE_INSTANCING
    mat3 inkIm = mat3( instanceMatrix );
    inkN /= vec3( dot( inkIm[ 0 ], inkIm[ 0 ] ), dot( inkIm[ 1 ], inkIm[ 1 ] ), dot( inkIm[ 2 ], inkIm[ 2 ] ) );
    inkN = inkIm * inkN;
    inkPos = instanceMatrix * inkPos;
  #endif
  vec4 mvPosition = modelViewMatrix * inkPos;
  vec3 inkViewN = normalize( normalMatrix * inkN );
  float inkDepth = max( -mvPosition.z, 0.05 );
  // Line weight in pixels: chunky up close, thinning with distance so far props never blob
  float inkPx = clamp( uInkViewH / 330.0, 1.2, 3.6 ) * mix( 1.0, 0.4, smoothstep( 70.0, 300.0, inkDepth ) );
  float inkW = inkPx * 2.0 * inkDepth / ( projectionMatrix[ 1 ][ 1 ] * uInkViewH );
  mvPosition.xyz += inkViewN * ( clamp( inkW, 0.012, 0.55 ) * uInkWidth );
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const INK_FRAG = /* glsl */ `
uniform vec3 uInkColor;
#include <fog_pars_fragment>
void main() {
  gl_FragColor = vec4( uInkColor, 1.0 );
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

interface CelWorld {
  readonly era: EraId;
  readonly uniforms: {
    readonly uCelLit: THREE.IUniform<THREE.Color>;
    readonly uCelShade: THREE.IUniform<THREE.Color>;
  };
  /** Shared inverted-hull silhouette material (dark ink; electric violet in the VR era). */
  readonly inkMat: THREE.ShaderMaterial;
  readonly inkColor: THREE.Color;
}

function createCelWorld(era: EraId): CelWorld {
  const pal = HERO_CEL_PALETTES[era] ?? HERO_CEL_PALETTES.ultra64;
  const white = new THREE.Color(1, 1, 1);
  // Lit band: a gentle push toward the era key tint (textures stay saturated)
  const lit = new THREE.Color(pal.lit).lerp(white, 0.5);
  // Shadow fill: the era shade hue at a fixed light level
  const shade = new THREE.Color(pal.shade);
  shade.multiplyScalar(1 / Math.max(shade.r, shade.g, shade.b, 1e-4)).lerp(white, 0.3).multiplyScalar(0.5);
  const inkColor = new THREE.Color(CEL_INK_HEX);
  // Dark ink vanishes against the VR void: its contours glow electric violet instead
  if (era === 'vr') inkColor.lerp(new THREE.Color(pal.rimB), 0.62);
  const inkMat = new THREE.ShaderMaterial({
    name: 'world-ink',
    vertexShader: INK_VERT,
    fragmentShader: INK_FRAG,
    side: THREE.BackSide,
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uInkColor: { value: inkColor },
      uInkViewH: WORLD_INK_VIEW_H,
      uInkWidth: { value: 1 },
    },
  });
  return { era, uniforms: { uCelLit: { value: lit }, uCelShade: { value: shade } }, inkMat, inkColor };
}

function applyCelLambert(mat: THREE.MeshLambertMaterial, cel: CelWorld): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCelLit = cel.uniforms.uCelLit;
    shader.uniforms.uCelShade = cel.uniforms.uCelShade;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_lambert_pars_fragment>',
      CEL_LAMBERT_PARS_FRAGMENT
    );
  };
  mat.customProgramCacheKey = () => CEL_LAMBERT_CACHE_KEY;
}

/**
 * Adds an `inkNormal` attribute: normals averaged across coincident vertices, so
 * hard-edged boxes / faceted polyhedra extrude a closed hull with no corner gaps.
 */
function ensureInkNormals(geo: THREE.BufferGeometry): boolean {
  if (geo.getAttribute('inkNormal')) return true;
  const pos = geo.getAttribute('position');
  const nrm = geo.getAttribute('normal');
  if (!pos || !nrm || pos.count === 0) return false;
  const count = pos.count;
  const slot = new Int32Array(count);
  const acc: number[] = [];
  const lookup = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(pos.getX(i) * 500)}_${Math.round(pos.getY(i) * 500)}_${Math.round(pos.getZ(i) * 500)}`;
    let s = lookup.get(key);
    if (s === undefined) {
      s = acc.length / 3;
      lookup.set(key, s);
      acc.push(0, 0, 0);
    }
    slot[i] = s;
    acc[s * 3] += nrm.getX(i);
    acc[s * 3 + 1] += nrm.getY(i);
    acc[s * 3 + 2] += nrm.getZ(i);
  }
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const s = slot[i] * 3;
    let x = acc[s];
    let y = acc[s + 1];
    let z = acc[s + 2];
    let len = Math.hypot(x, y, z);
    if (len < 1e-5) {
      // Opposed faces cancelled out (thin fins): keep the face normal
      x = nrm.getX(i);
      y = nrm.getY(i);
      z = nrm.getZ(i);
      len = Math.hypot(x, y, z) || 1;
    }
    out[i * 3] = x / len;
    out[i * 3 + 1] = y / len;
    out[i * 3 + 2] = z / len;
  }
  geo.setAttribute('inkNormal', new THREE.BufferAttribute(out, 3));
  return true;
}

/** Opaque, single-sided solids only: decals, ribbons, sprites, glows and wireframes stay ink-free. */
function isInkable(mesh: THREE.Mesh): boolean {
  if (mesh.userData.noInk) return false;
  const mat = mesh.material;
  if (Array.isArray(mat)) return false;
  if (mat.transparent || mat.alphaTest > 0 || mat.polygonOffset) return false;
  if (mat.side !== THREE.FrontSide || mat.blending !== THREE.NormalBlending) return false;
  if ((mat as THREE.MeshBasicMaterial).wireframe) return false;
  const geo = mesh.geometry;
  if (geo.type === 'PlaneGeometry' || geo.type === 'RingGeometry') return false;
  return geo.getAttribute('normal') !== undefined;
}

/**
 * Gives every inkable solid under `root` an inverted-hull ink silhouette. Hulls are
 * children of their source mesh and share its geometry (and, for instanced props,
 * its live instance matrices), so animated props stay inked at zero per-frame cost
 * and nothing new needs disposing beyond the shared ink material.
 */
function addInkHulls(root: THREE.Object3D, cel: CelWorld): void {
  const targets: THREE.Mesh[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && isInkable(mesh)) targets.push(mesh);
  });
  for (const src of targets) {
    if (!ensureInkNormals(src.geometry)) continue;
    let ink: THREE.Mesh;
    const inst = src as THREE.InstancedMesh;
    if (inst.isInstancedMesh) {
      const hull = new THREE.InstancedMesh(src.geometry, cel.inkMat, 0);
      hull.instanceMatrix = inst.instanceMatrix;
      hull.count = inst.count;
      ink = hull;
    } else {
      ink = new THREE.Mesh(src.geometry, cel.inkMat);
    }
    ink.name = 'ink-hull';
    ink.userData.noInk = true;
    ink.frustumCulled = src.frustumCulled;
    ink.matrixAutoUpdate = false;
    src.add(ink);
  }
}

/** Releases per-InstancedMesh GPU instance buffers (three only frees them on mesh.dispose()). */
function disposeInstancedMeshes(root: THREE.Object3D): void {
  root.traverse((o) => {
    const inst = o as THREE.InstancedMesh;
    if (inst.isInstancedMesh) inst.dispose();
  });
}

class ResourceTracker {
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];
  /** Cel-ink look shared by every material / hull in this scene. */
  readonly cel: CelWorld;

  constructor(era: EraId) {
    this.cel = createCelWorld(era);
    this.materials.push(this.cel.inkMat);
  }

  trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  trackMat<T extends THREE.Material>(m: T): T {
    const lambert = m as unknown as THREE.MeshLambertMaterial;
    if (lambert.isMeshLambertMaterial) applyCelLambert(lambert, this.cel);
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
 * Generates a crisp nearest-filtered translucent surface sheen texture for
 * Water shimmer, molten Lava pulse, or Conveyor directional treads.
 */
function createSurfaceOverlayTexture(kind: 'water' | 'lava' | 'conveyor'): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, size, size);
    if (kind === 'water') {
      // Sparkling pixel water ripples & white foam glints
      ctx.fillStyle = 'rgba(72, 224, 255, 0.24)';
      ctx.fillRect(0, 0, size, size);
      for (let y = 0; y < size; y += 8) {
        const shift = ((y >> 3) & 1) * 16;
        ctx.fillStyle = 'rgba(220, 252, 255, 0.62)';
        ctx.fillRect((4 + shift) % size, y + 1, 14, 2);
        ctx.fillRect((34 + shift) % size, y + 4, 10, 2);
        ctx.fillStyle = 'rgba(130, 240, 255, 0.42)';
        ctx.fillRect((18 + shift) % size, y + 2, 12, 2);
      }
    } else if (kind === 'lava') {
      // Incandescent molten veins & bright magma pockets
      ctx.fillStyle = 'rgba(255, 64, 16, 0.28)';
      ctx.fillRect(0, 0, size, size);
      for (let y = 0; y < size; y += 8) {
        const shift = ((y >> 3) * 11) % size;
        ctx.fillStyle = 'rgba(255, 198, 46, 0.72)';
        ctx.fillRect((shift + 6) % size, y + 2, 14, 3);
        ctx.fillStyle = 'rgba(255, 124, 24, 0.58)';
        ctx.fillRect((shift + 28) % size, y + 4, 18, 3);
      }
    } else {
      // Crisp industrial/cyber conveyor chevrons
      ctx.fillStyle = 'rgba(100, 145, 255, 0.16)';
      ctx.fillRect(0, 0, size, size);
      for (let i = 0; i < 4; i++) {
        const baseY = i * 16;
        ctx.fillStyle = 'rgba(164, 225, 255, 0.65)';
        for (let x = 8; x < size - 8; x++) {
          const dist = Math.abs(x - size / 2);
          const y = (baseY + Math.floor(dist * 0.45)) % size;
          ctx.fillRect(x, y, 1, 4);
        }
      }
      ctx.fillStyle = 'rgba(255, 214, 66, 0.75)';
      ctx.fillRect(0, 0, 3, size);
      ctx.fillRect(size - 3, 0, 3, size);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a crisp checkered racing flag texture for gantry rooftop flags.
 */
function createCheckeredFlagTexture(accentHex: string): THREE.CanvasTexture {
  const w = 64;
  const h = 40;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    const sq = 8;
    for (let y = 0; y < h; y += sq) {
      for (let x = 0; x < w; x += sq) {
        const dark = ((x / sq + y / sq) & 1) === 0;
        ctx.fillStyle = dark ? '#111420' : '#fafcff';
        ctx.fillRect(x, y, sq, sq);
      }
    }
    ctx.fillStyle = accentHex || '#ffd43b';
    ctx.fillRect(0, 0, w, 3);
    ctx.fillRect(0, h - 3, w, 3);
    ctx.fillRect(0, 0, 3, h);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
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
 * UVs: u runs ALONG the track (`uvPeriod` meters per texture repeat), v runs from the wall
 * base (0) to its top (1) on both vertical faces; the top cap samples the top trim row.
 */
function buildWallExtrusionGeometry(
  samples: readonly SplineSample[],
  side: -1 | 1,
  offsetFromCenter: (sm: SplineSample) => number,
  height: number,
  thickness: number,
  enabledFn: (sm: SplineSample) => boolean,
  uvPeriod = 6
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const n = samples.length;
  const closingDist =
    n > 1
      ? samples[n - 1].dist +
        Math.hypot(
          samples[0].x - samples[n - 1].x,
          samples[0].y - samples[n - 1].y,
          samples[0].z - samples[n - 1].z
        )
      : 1;

  // Per-corner v coordinates for the current quad (a, b, c, d) — set before each pushQuad
  const quadV = [0, 0, 0, 0];
  const pushQuad = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    d: THREE.Vector3,
    u0: number,
    u1: number
  ): void => {
    const base = positions.length / 3;
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
    // a & b sit on the s0 ring, c & d on the s1 ring
    uvs.push(u0, quadV[0], u0, quadV[1], u1, quadV[2], u1, quadV[3]);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  const setQuadV = (va: number, vb: number, vc: number, vd: number): void => {
    quadV[0] = va;
    quadV[1] = vb;
    quadV[2] = vc;
    quadV[3] = vd;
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

    const period = Math.max(0.5, uvPeriod);
    const u0 = s0.dist / period;
    const u1 = (i === n - 1 ? closingDist : s1.dist) / period;
    const capV = 0.985;

    if (side === 1) {
      setQuadV(0, 1, 1, 0);
      pushQuad(pIn0, pInTop0, pInTop1, pIn1, u0, u1);
      setQuadV(1, 0, 0, 1);
      pushQuad(pOutTop0, pOut0, pOut1, pOutTop1, u0, u1);
      setQuadV(capV, capV, capV, capV);
      pushQuad(pInTop0, pOutTop0, pOutTop1, pInTop1, u0, u1);
    } else {
      setQuadV(1, 0, 0, 1);
      pushQuad(pInTop0, pIn0, pIn1, pInTop1, u0, u1);
      setQuadV(0, 1, 1, 0);
      pushQuad(pOut0, pOutTop0, pOutTop1, pOut1, u0, u1);
      setQuadV(capV, capV, capV, capV);
      pushQuad(pOutTop0, pInTop0, pInTop1, pOutTop1, u0, u1);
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
 * Local +Z = T (forward), +Y = N (up), +X = -R (track left).
 */
function setBasisFromSample(obj: THREE.Object3D, sm: SplineSample): void {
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
 * Two intersecting upright quads (pivot at the base, y = 0..height) for alpha-tested
 * pixel-art billboards that read from every chase-camera angle.
 */
function createCrossQuadGeometry(width: number, height: number): THREE.BufferGeometry {
  const hw = width * 0.5;
  const positions = new Float32Array([
    -hw, 0, 0,   hw, 0, 0,   hw, height, 0,   -hw, height, 0,
    0, 0, -hw,   0, 0, hw,   0, height, hw,   0, height, -hw,
  ]);
  const normals = new Float32Array([
    0, 0, 1,  0, 0, 1,  0, 0, 1,  0, 0, 1,
    1, 0, 0,  1, 0, 0,  1, 0, 0,  1, 0, 0,
  ]);
  const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  return geo;
}

interface GantryController {
  group: THREE.Group;
  update: (timeSec: number, state?: SimState) => void;
}

/** Curb strip width between road edge and the inner guardrail (matches the barrier pass). */
const GANTRY_CURB_W = 1.35;
const GANTRY_TOWER_HALF = 0.7;
/** Extra air between barrier and tower so chase cameras never clip the post. */
const GANTRY_CAMERA_MARGIN = 1.6;
/** Track length checked on each side of the line (the towers' visual footprint). */
const GANTRY_SCAN_METRES = 14;

/**
 * Lateral distance (metres, symmetric) from the centreline to each start/finish
 * gantry tower centre: outside every inner guardrail / outer boundary wall within
 * ±14 m of the line plus a camera margin, and never tighter than the arch rule.
 */
export function computeGantryTowerOffset(compiled: CompiledTrack): number {
  const samples = compiled.samples;
  const L = Math.max(1, compiled.totalLength);
  let need = 0;
  for (let i = 0; i < samples.length; i++) {
    const sm = samples[i];
    const distM = Math.min(sm.s, 1 - sm.s) * L;
    if (distM > GANTRY_SCAN_METRES) continue;
    for (let side = 0; side < 2; side++) {
      const wall = side === 0 ? sm.wallLeft : sm.wallRight;
      const barrierOuter = sm.halfWidth + GANTRY_CURB_W + (wall ? 0.48 : sm.offroadMargin + 0.6);
      need = Math.max(need, barrierOuter + GANTRY_TOWER_HALF + GANTRY_CAMERA_MARGIN);
    }
  }
  const s0 = samples[0];
  if (s0) {
    const archHalfSpan = s0.halfWidth + Math.min(8, Math.max(3.5, s0.offroadMargin * 0.6)) + 1.5;
    need = Math.max(need, archHalfSpan + GANTRY_TOWER_HALF);
  }
  return need;
}

/**
 * Builds the iconic Start/Finish Checkered Line & Overhead `KRUNKED KARTZ` Gantry Arch
 * with live countdown-synced starting lights, GO green strobe, racing chase-light tower
 * bands, and twin fluttering rooftop checkered flags!
 */
function buildStartGantry(
  track: TrackDef,
  compiled: CompiledTrack,
  tracker: ResourceTracker
): GantryController {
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

  // Twin side gantry towers with 3 independently animated chase-light accent tiers,
  // planted outside the barriers (+ camera margin) so no era's guardrail or
  // boundary wall ever cuts through a post; a buried footing keeps raised roads grounded.
  const towerDist = computeGantryTowerOffset(compiled);
  const towerH = 9.2;
  const towerFooting = 6;
  const towerGeo = tracker.trackGeo(new THREE.BoxGeometry(1.4, towerH + towerFooting, 1.4));
  const towerMat = tracker.trackMat(
    new THREE.MeshLambertMaterial({ color: track.theme.wallColor })
  );
  const bandGeo = tracker.trackGeo(new THREE.BoxGeometry(1.6, 0.56, 1.6));
  const bandMats: THREE.MeshBasicMaterial[] = [];
  for (let b = 0; b < 3; b++) {
    bandMats.push(
      tracker.trackMat(new THREE.MeshBasicMaterial({ color: track.theme.accentGlow }))
    );
  }

  // Additive glow shells around each chase band: arcade neon bloom without a post pass
  const bandGlowGeo = tracker.trackGeo(new THREE.BoxGeometry(2.05, 0.92, 2.05));
  const bandGlowMats: THREE.MeshBasicMaterial[] = [];
  for (let b = 0; b < 3; b++) {
    bandGlowMats.push(
      tracker.trackMat(
        new THREE.MeshBasicMaterial({
          color: track.theme.accentGlow,
          transparent: true,
          opacity: 0.3,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      )
    );
  }

  for (const side of [-1, 1]) {
    const tower = new THREE.Mesh(towerGeo, towerMat);
    tower.position.set(side * towerDist, (towerH - towerFooting) * 0.5 - 0.4, 0);
    anchor.add(tower);

    for (let b = 0; b < 3; b++) {
      const band = new THREE.Mesh(bandGeo, bandMats[b]);
      band.position.set(side * towerDist, 1.8 + b * 2.8, 0);
      anchor.add(band);
      const bandGlow = new THREE.Mesh(bandGlowGeo, bandGlowMats[b]);
      bandGlow.position.copy(band.position);
      anchor.add(bandGlow);
    }
  }

  // Twin celebratory checkered flags fluttering atop the gantry towers!
  const poleGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.09, 0.12, 3.4, 6));
  const poleMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#d8e4ff' }));
  const finialGeo = tracker.trackGeo(new THREE.SphereGeometry(0.22, 8, 6));
  const finialMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#ffd84a' }));
  const flagTex = tracker.trackTex(createCheckeredFlagTexture(track.theme.accentGlow));
  const flagMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({ map: flagTex, side: THREE.DoubleSide })
  );

  const flagMeshes: Array<{ geo: THREE.PlaneGeometry; basePos: Float32Array; phase: number; flipX: number }> = [];
  for (const side of [-1, 1]) {
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.set(side * towerDist, towerH + 1.15, 0);
    anchor.add(pole);

    const finial = new THREE.Mesh(finialGeo, finialMat);
    finial.position.set(side * towerDist, towerH + 2.92, 0);
    anchor.add(finial);

    // 6-segment cloth strip anchored at x=0 and extending outward
    const flagGeo = tracker.trackGeo(new THREE.PlaneGeometry(2.6, 1.45, 6, 1));
    flagGeo.translate(1.3, 0, 0); // pin left edge at flagpole
    const posAttr = flagGeo.getAttribute('position') as THREE.BufferAttribute;
    const basePos = new Float32Array(posAttr.array as Float32Array);
    const flagMesh = new THREE.Mesh(flagGeo, flagMat);
    flagMesh.position.set(side * towerDist, towerH + 2.08, 0);
    // Point outer flag tips away from center beam for regal symmetry
    const flipX = side;
    flagMesh.scale.x = flipX;
    anchor.add(flagMesh);
    flagMeshes.push({ geo: flagGeo, basePos, phase: side < 0 ? 0 : 1.7, flipX });
  }

  // Overhead span beam + double-sided KRUNKED KARTZ pixel banner
  const spanW = towerDist * 2 + 1.4;
  const beamGeo = tracker.trackGeo(new THREE.BoxGeometry(spanW, 1.0, 1.1));
  const beam = new THREE.Mesh(beamGeo, towerMat);
  beam.position.set(0, towerH - 0.5, 0);
  anchor.add(beam);

  // Twin neon tubes along the beam's upper edges, lit by the top chase-band tier
  const tubeGeo = tracker.trackGeo(new THREE.BoxGeometry(spanW - 0.2, 0.16, 0.16));
  for (const face of [-1, 1]) {
    const tube = new THREE.Mesh(tubeGeo, bandMats[2]);
    tube.position.set(0, towerH + 0.08, face * 0.47);
    anchor.add(tube);
  }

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

  // Interactive Starting Light Pod underneath beam (3 bulbs left-to-right from grid view)
  const podGeo = tracker.trackGeo(new THREE.BoxGeometry(3.8, 0.92, 0.86));
  const podMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#141726' }));
  const pod = new THREE.Mesh(podGeo, podMat);
  pod.position.set(0, towerH - 1.62, -0.2);
  anchor.add(pod);

  const bulbGeo = tracker.trackGeo(new THREE.SphereGeometry(0.28, 10, 8));
  const haloGeo = tracker.trackGeo(new THREE.SphereGeometry(0.50, 10, 8));
  const bulbMats: THREE.MeshBasicMaterial[] = [];
  const haloMats: THREE.MeshBasicMaterial[] = [];
  const haloMeshes: THREE.Mesh[] = [];

  // In local basis (+X = -R = track LEFT), i=0 (+1.1) is LEFT, i=1 (0) is CENTER, i=2 (-1.1) is RIGHT
  for (let i = 0; i < 3; i++) {
    const bx = (1 - i) * 1.1;
    const bulbMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#281822' }));
    const bulb = new THREE.Mesh(bulbGeo, bulbMat);
    bulb.position.set(bx, towerH - 1.62, -0.60);
    anchor.add(bulb);

    // Matching rear-side lens so racers also see gantry beacon energy from ahead
    const rearBulb = new THREE.Mesh(bulbGeo, bulbMat);
    rearBulb.position.set(bx, towerH - 1.62, 0.22);
    rearBulb.scale.setScalar(0.8);
    anchor.add(rearBulb);

    const haloMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ff2e4c',
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.set(bx, towerH - 1.62, -0.64);
    anchor.add(halo);

    bulbMats.push(bulbMat);
    haloMats.push(haloMat);
    haloMeshes.push(halo);
  }

  group.add(anchor);
  addInkHulls(group, tracker.cel);

  // Pre-allocated scratch colors for zero per-frame allocations!
  const cOff = new THREE.Color('#271c2b');
  const cRed = new THREE.Color('#ff2244');
  const cAmber = new THREE.Color('#ffaa1c');
  const cRedGoldA = new THREE.Color('#ff441c');
  const cRedGoldB = new THREE.Color('#ffe047');
  const cGreen = new THREE.Color('#20ff66');
  const cGreenBright = new THREE.Color('#b6ffd0');
  const cGold = new THREE.Color('#ffd84a');
  const cCyan = new THREE.Color('#38f2ff');
  const cAccentBase = new THREE.Color(track.theme.accentGlow);
  const cAccentDim = new THREE.Color(track.theme.accentGlow).multiplyScalar(0.45);
  const cAccentHot = new THREE.Color('#ffffff');
  const tmpColor = new THREE.Color();

  const setBulb = (idx: number, col: THREE.Color, haloAlpha: number, haloScale: number): void => {
    bulbMats[idx].color.copy(col);
    haloMats[idx].color.copy(col);
    haloMats[idx].opacity = haloAlpha;
    haloMeshes[idx].scale.setScalar(haloScale);
  };

  return {
    group,
    update(timeSec: number, state?: SimState): void {
      // 1. Update 3 starting light bulbs synced to countdown / GO / racing / preview
      const isGoFlash = Boolean(state && state.phase === 'racing' && state.raceTicks < 120);
      if (state?.phase === 'countdown') {
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 18.0);
        if (state.countdownTicks > 120) {
          // Count 3: bulb 1 bright red
          setBulb(0, cRed, 0.52 + pulse * 0.25, 1.05 + pulse * 0.22);
          setBulb(1, cOff, 0.0, 0.8);
          setBulb(2, cOff, 0.0, 0.8);
        } else if (state.countdownTicks > 60) {
          // Count 2: bulbs 1 & 2 bright amber
          setBulb(0, cAmber, 0.55 + pulse * 0.25, 1.08 + pulse * 0.22);
          setBulb(1, cAmber, 0.55 + pulse * 0.25, 1.08 + pulse * 0.22);
          setBulb(2, cOff, 0.0, 0.8);
        } else {
          // Count 1: all 3 intense red-gold glow!
          tmpColor.lerpColors(cRedGoldA, cRedGoldB, 0.35 + pulse * 0.65);
          for (let i = 0; i < 3; i++) {
            setBulb(i, tmpColor, 0.68 + pulse * 0.28, 1.2 + pulse * 0.3);
          }
        }
      } else if (isGoFlash) {
        // GO! Vivid pulsing neon GREEN beacon flash across all 3 bulbs!
        const flash = 0.5 + 0.5 * Math.sin(timeSec * 24.0);
        tmpColor.lerpColors(cGreen, cGreenBright, flash * 0.72);
        const fadeOut = state ? Math.min(1, (120 - state.raceTicks) / 28) : 1;
        for (let i = 0; i < 3; i++) {
          setBulb(i, tmpColor, (0.62 + flash * 0.36) * fadeOut + 0.22, 1.28 + flash * 0.42);
        }
      } else if (state?.phase === 'racing') {
        // Active race: lively emerald/cyan chase across gantry lamps
        const wavePos = (timeSec * 3.2) % 3;
        for (let i = 0; i < 3; i++) {
          const dist = Math.min(Math.abs(wavePos - i), 3 - Math.abs(wavePos - i));
          const lit = Math.max(0, 1 - dist * 1.15);
          tmpColor.lerpColors(cGreen, cCyan, lit * 0.65);
          setBulb(i, tmpColor, 0.22 + lit * 0.35, 0.92 + lit * 0.25);
        }
      } else if (state?.phase === 'finished') {
        // Victory strobe!
        const strobe = Math.floor(timeSec * 10) % 3;
        for (let i = 0; i < 3; i++) {
          const hot = i === strobe;
          setBulb(i, hot ? cGold : cCyan, hot ? 0.72 : 0.28, hot ? 1.32 : 0.96);
        }
      } else {
        // Attract / preview mode (state === undefined): smooth arcade showcase cycle
        const cycle = timeSec % 4.0;
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 14.0);
        if (cycle < 1.0) {
          setBulb(0, cRed, 0.55 + pulse * 0.2, 1.1);
          setBulb(1, cOff, 0, 0.8);
          setBulb(2, cOff, 0, 0.8);
        } else if (cycle < 2.0) {
          setBulb(0, cAmber, 0.55 + pulse * 0.2, 1.12);
          setBulb(1, cAmber, 0.55 + pulse * 0.2, 1.12);
          setBulb(2, cOff, 0, 0.8);
        } else if (cycle < 2.9) {
          tmpColor.lerpColors(cRedGoldA, cRedGoldB, 0.4 + pulse * 0.6);
          setBulb(0, tmpColor, 0.68, 1.22);
          setBulb(1, tmpColor, 0.68, 1.22);
          setBulb(2, tmpColor, 0.68, 1.22);
        } else {
          tmpColor.lerpColors(cGreen, cGreenBright, pulse * 0.7);
          setBulb(0, tmpColor, 0.78, 1.35);
          setBulb(1, tmpColor, 0.78, 1.35);
          setBulb(2, tmpColor, 0.78, 1.35);
        }
      }

      // 2. Animate gantry tower accent trim bands with racing chase-light wave
      const chaseTier = (timeSec * (isGoFlash ? 9.5 : 4.2)) % 3;
      for (let b = 0; b < 3; b++) {
        const d = Math.min(Math.abs(chaseTier - b), 3 - Math.abs(chaseTier - b));
        const glow = Math.max(0, 1 - d * 1.1);
        if (isGoFlash) {
          tmpColor.lerpColors(cGreen, cGreenBright, glow);
        } else {
          tmpColor.lerpColors(cAccentDim, cAccentBase, 0.35 + glow * 0.65);
          if (glow > 0.65) {
            tmpColor.lerp(cAccentHot, (glow - 0.65) * 1.6);
          }
        }
        bandMats[b].color.copy(tmpColor);
        bandGlowMats[b].color.copy(tmpColor);
        bandGlowMats[b].opacity = 0.16 + glow * 0.3;
      }

      // 3. Flutter twin celebratory checkered flags smoothly in the wind (zero allocations!)
      for (let f = 0; f < flagMeshes.length; f++) {
        const fm = flagMeshes[f];
        const posAttr = fm.geo.getAttribute('position') as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const base = fm.basePos;
        for (let vi = 0; vi < posAttr.count; vi++) {
          const i3 = vi * 3;
          const bx = base[i3];
          const by = base[i3 + 1];
          const u = bx / 2.6; // 0 at flagpole, 1 at trailing edge
          const wave = Math.sin(timeSec * 7.2 - u * 4.8 + fm.phase) * u * 0.34;
          const lift = Math.cos(timeSec * 5.4 - u * 3.2 + fm.phase) * u * 0.12;
          arr[i3] = bx - u * u * 0.08 * Math.abs(wave);
          arr[i3 + 1] = by + lift;
          arr[i3 + 2] = wave;
        }
        posAttr.needsUpdate = true;
      }
    },
  };
}

interface SceneryFootprint {
  x: number;
  z: number;
  r: number;
}

interface SceneryController {
  group: THREE.Group;
  /** Horizontal footprints of every placed prop (used to keep corner signs from clipping props). */
  footprints: SceneryFootprint[];
  update: (timeSec: number) => void;
}

const CROWD_PALETTE = [
  '#ff3b5c',
  '#00e5ff',
  '#ffe600',
  '#38f56a',
  '#ff5cf4',
  '#ff9421',
  '#ffffff',
  '#9e6dff',
] as const;

const SCENERY_CAMERA_CLEARANCE_BUFFER = 4.4;
const SCENERY_ADJACENT_TRACK_BUFFER = 3.2;

/**
 * Conservative horizontal half-footprint (meters at scale=1.0) for each SceneryKind
 * so roadside props stay completely clear of the drivable road, shoulder, and chase camera.
 */
export function getSceneryHorizontalRadius(kind: SceneryKind): number {
  switch (kind) {
    case 'pillar':
      return 2.1;
    case 'tree':
      return 2.5;
    case 'pine':
      return 2.7;
    case 'palm':
      return 2.8;
    case 'building':
      return 5.1;
    case 'crystal':
      return 2.2;
    case 'banner':
      return 1.6;
    case 'lamp':
      return 1.4;
    case 'rock':
      return 2.7;
    case 'grandstand':
      return 3.6;
    case 'cactus':
      return 1.6;
    case 'mushroom':
      return 2.7;
    case 'volcano':
      return 14.5;
    case 'ship':
      return 6.8;
    case 'arch':
    case 'ringGate':
    default:
      return 0;
  }
}

export interface SafeSceneryPlacement {
  x: number;
  y: number;
  z: number;
  yaw: number;
  lateralMeters: number;
  sample: SplineSample;
  /** Signed horizontal curvature (rad/m) at the anchor; + = left-hand bend, - = right-hand. */
  curvature: number;
  /** True when a TALL structure could only be placed on the inside of a tight bend. */
  insideApex: boolean;
}

/** Tall roadside structures that can wall off the chase-camera sightline through an apex. */
const TALL_SCENERY_KINDS: ReadonlySet<SceneryKind> = new Set<SceneryKind>([
  'building',
  'pillar',
  'grandstand',
  'volcano',
]);
/** |curvature| (rad/m) above which a bend counts as tight for tall-prop biasing (~60 m radius). */
const TIGHT_BEND_CURVATURE = 0.016;
/** Extra back-row offset (m) when a tall prop is flipped to the outside, so it never stacks on its pair. */
const OUTSIDE_FLIP_BACK_ROW = 6.0;

/**
 * Signed horizontal curvature (rad / m) of the compiled spline around sample `index`, smoothed
 * across ±`halfWindowMeters`. Positive = LEFT-hand bend (yaw increasing), negative = RIGHT-hand.
 * The OUTSIDE of a bend is therefore the +R side for positive curvature and -R for negative.
 */
export function getTrackCurvatureAtIndex(
  compiled: CompiledTrack,
  index: number,
  halfWindowMeters = 12
): number {
  const samples = compiled.samples;
  const n = samples.length;
  if (n < 3) return 0;
  const spacing = Math.max(0.25, compiled.totalLength / n);
  const w = Math.max(1, Math.min(Math.floor(n / 3), Math.round(halfWindowMeters / spacing)));
  const i = ((index % n) + n) % n;
  const a = samples[(i - w + n) % n];
  const b = samples[(i + w) % n];
  let dy = b.yaw - a.yaw;
  while (dy > Math.PI) dy -= Math.PI * 2;
  while (dy < -Math.PI) dy += Math.PI * 2;
  return dy / (2 * w * spacing);
}

function getDrivableCorridorHalfWidth(sm: SplineSample, side: -1 | 1): number {
  const hasWall = side < 0 ? sm.wallLeft : sm.wallRight;
  if (hasWall) {
    // Curb + guardrail wall sits just outside halfWidth
    return sm.halfWidth + 2.0;
  }
  const margin = Math.max(4.5, sm.offroadMargin);
  return sm.halfWidth + margin;
}

function collidesWithAnyTrackSegment(
  compiled: CompiledTrack,
  wx: number,
  wy: number,
  wz: number,
  propRadius: number
): boolean {
  const samples = compiled.samples;
  const n = samples.length;
  // Check every 2nd sample (~256 points) for O(1) fast clearance validation
  for (let i = 0; i < n; i += 2) {
    const sm = samples[i];
    if (Math.abs(wy - sm.y) > 18) continue;
    const dx = wx - sm.x;
    const dz = wz - sm.z;
    const maxDrivable = sm.halfWidth + Math.max(4.5, sm.offroadMargin);
    const minDist = maxDrivable + SCENERY_ADJACENT_TRACK_BUFFER + propRadius;
    if (dx * dx + dz * dz < minDist * minDist) {
      return true;
    }
  }
  return false;
}

/**
 * Computes a collision-free world position for a trackside scenery anchor outside
 * the drivable road, off-road shoulder, and chase-camera clearance buffer across all 4 eras.
 * Returns null only if no safe side exists without encroaching on another track segment.
 */
export function resolveSafeSceneryPlacement(
  compiled: CompiledTrack,
  sc: SceneryAnchor
): SafeSceneryPlacement | null {
  const sm = sampleSplineAtS(compiled, sc.s);
  const scale = sc.scale ?? 1.0;
  const curvature = getTrackCurvatureAtIndex(compiled, sm.index);

  // Overhead spanning structures (arch & ringGate) are centered on the track spline
  if (sc.kind === 'arch' || sc.kind === 'ringGate') {
    return {
      x: sm.x,
      y: sm.y,
      z: sm.z,
      yaw: sm.yaw,
      lateralMeters: 0,
      sample: sm,
      curvature,
      insideApex: false,
    };
  }

  const mirrorSign = compiled.mirror ? -1 : 1;
  const rawSignedSide: -1 | 1 = (sc.lateralMult * mirrorSign) < 0 ? -1 : 1;
  const propRadius = getSceneryHorizontalRadius(sc.kind) * scale;
  const requestedAbsMeters = Math.abs(sc.lateralMult) * sm.halfWidth;

  // Extra sightline breathing room around the starting grid & finish gantry so chase camera
  // and rear-view mirror remain unobstructed on frame 1!
  const nearStartGrid = sc.s < 0.045 || sc.s > 0.92;
  const startGridExtra = nearStartGrid ? 3.5 : 0;

  // Ships hover 11m+ overhead; tall structures (pillars/buildings) get extra chase-camera breathing room
  const tallStructureExtra = sc.kind === 'building' || sc.kind === 'pillar' ? 2.5 : 0;
  const extraBuffer =
    sc.kind === 'ship' ? 2.5 : SCENERY_CAMERA_CLEARANCE_BUFFER + startGridExtra + tallStructureExtra;

  const hLen = Math.hypot(sm.rx, sm.rz) || 1;
  const ux = sm.rx / hLen;
  const uz = sm.rz / hLen;

  // Tall structures requested on the INSIDE of a tight bend are biased to the OUTER radius so
  // the chase cam keeps an airy sightline through the apex at speed.
  const tightBend = Math.abs(curvature) >= TIGHT_BEND_CURVATURE;
  const outsideSide: -1 | 1 = curvature > 0 ? 1 : -1;
  const isTall = TALL_SCENERY_KINDS.has(sc.kind);
  const preferOutside = isTall && tightBend && rawSignedSide !== outsideSide;
  const firstSide: -1 | 1 = preferOutside ? outsideSide : rawSignedSide;

  // Try preferred side first, then opposite side if inside-curve encroaches on adjacent track
  for (const side of [firstSide, (-firstSide as -1 | 1)] as const) {
    const corridor = getDrivableCorridorHalfWidth(sm, side);
    const minAbsMeters = corridor + extraBuffer + propRadius;
    // Flipped tall props sit one row further back so they never stack onto their paired prop
    const backRow = preferOutside && side === outsideSide ? OUTSIDE_FLIP_BACK_ROW + propRadius : 0;
    const finalAbsMeters = Math.max(requestedAbsMeters, minAbsMeters) + backRow;
    const signedMeters = side * finalAbsMeters;
    const wx = sm.x + ux * signedMeters;
    const wy = sm.y + sm.ry * signedMeters;
    const wz = sm.z + uz * signedMeters;

    if (!collidesWithAnyTrackSegment(compiled, wx, wy, wz, propRadius)) {
      return {
        x: wx,
        y: wy,
        z: wz,
        yaw: sm.yaw,
        lateralMeters: signedMeters,
        sample: sm,
        curvature,
        insideApex: isTall && tightBend && side !== outsideSide,
      };
    }
  }

  return null;
}

/**
 * Populates instanced & grouped animated scenery props for all 16 SceneryKind types!
 * Zero per-frame allocations in update(), clean ResourceTracker disposal.
 */
interface SceneryItem {
  anchor: SceneryAnchor;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  /** Vertical profile multiplier (< 1 for tall structures stranded on a tight inside apex). */
  heightMul: number;
  sm: SplineSample;
}

/** Brightness gain applied to instance tints of grey-painted pixel sprite crowns. */
const SPRITE_TINT_GAIN = 1.35;

function buildSceneryProps(
  track: TrackDef,
  compiled: CompiledTrack,
  tracker: ResourceTracker
): SceneryController {
  const group = new THREE.Group();
  const byKind = new Map<SceneryKind, SceneryItem[]>();
  const footprints: SceneryFootprint[] = [];
  const era = track.era;
  const isVr = era === 'vr';
  // 16-bit flat-plane & handheld eras dress foliage as crisp pixel-art cross-quad sprites
  const spriteFoliage = era === 'super16' || era === 'advance';

  for (const sc of track.scenery) {
    const placed = resolveSafeSceneryPlacement(compiled, sc);
    if (!placed) continue;
    let scale = sc.scale ?? 1.0;
    let heightMul = 1.0;
    if (placed.insideApex) {
      // Tall structure stuck on a tight inside apex: render it low-profile (never larger than
      // its placement footprint) so the chase cam stays airy at 220+ km/h.
      if (sc.kind === 'building' || sc.kind === 'pillar') heightMul = 0.5;
      else scale *= sc.kind === 'volcano' ? 0.6 : 0.72;
    }
    const list = byKind.get(sc.kind) ?? [];
    list.push({
      anchor: sc,
      x: placed.x,
      y: placed.y,
      z: placed.z,
      yaw: placed.yaw,
      scale,
      heightMul,
      sm: placed.sample,
    });
    byKind.set(sc.kind, list);
    if (sc.kind !== 'arch' && sc.kind !== 'ringGate') {
      footprints.push({ x: placed.x, z: placed.z, r: getSceneryHorizontalRadius(sc.kind) * scale });
    }
  }

  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  const whiteColor = new THREE.Color('#ffffff');
  const tintScratch = new THREE.Color();
  const updaters: Array<(timeSec: number) => void> = [];

  // VR-era additive neon wireframe shells mirroring solid instanced props (matrices copied
  // in-place every frame for animated sources — zero allocations).
  const neonShells: Array<{ src: THREE.InstancedMesh; dst: THREE.InstancedMesh; live: boolean }> = [];
  let neonShellMat: THREE.MeshBasicMaterial | null = null;
  const addNeonShell = (src: THREE.InstancedMesh, geo: THREE.BufferGeometry, live: boolean): void => {
    if (!isVr) return;
    if (!neonShellMat) {
      neonShellMat = tracker.trackMat(
        new THREE.MeshBasicMaterial({
          color: track.theme.accentGlow,
          wireframe: true,
          transparent: true,
          opacity: 0.7,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
    }
    const shellGeo = tracker.trackGeo(geo.clone().scale(1.05, 1.05, 1.05));
    const dst = new THREE.InstancedMesh(shellGeo, neonShellMat, src.count);
    (dst.instanceMatrix.array as Float32Array).set(src.instanceMatrix.array as Float32Array);
    dst.instanceMatrix.needsUpdate = true;
    group.add(dst);
    neonShells.push({ src, dst, live });
  };

  /**
   * Additive glow shell around an emissive instanced accent (fake neon bloom). Shares the
   * source's instance matrices, so it costs one draw call and no per-frame work.
   */
  const addGlowShell = (
    src: THREE.InstancedMesh,
    geo: THREE.BufferGeometry,
    grow: number,
    opacity: number
  ): THREE.MeshBasicMaterial => {
    const mat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: track.theme.accentGlow,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const shellGeo = tracker.trackGeo(geo.clone().scale(grow, grow, grow));
    const shell = new THREE.InstancedMesh(shellGeo, mat, 0);
    shell.instanceMatrix = src.instanceMatrix;
    shell.count = src.count;
    group.add(shell);
    return mat;
  };

  const makeInstanced = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    items: SceneryItem[],
    setup: (item: SceneryItem, idx: number, obj: THREE.Object3D) => void,
    colorFn?: (item: SceneryItem, idx: number, out: THREE.Color) => void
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

  /**
   * Pixel-art cross-quad foliage (untinted bark trunk + grey crown tinted per instance) with a
   * base-pivoted wind sway on the crown. Dimensions are meters at scale 1.0 and stay inside
   * getSceneryHorizontalRadius() for the kind.
   */
  const buildSpriteFoliage = (
    items: SceneryItem[],
    trunkKind: PropSpriteKind,
    crownKind: PropSpriteKind,
    trunkH: number,
    crownH: number,
    crownBaseY: number,
    defaultColors: readonly [string, string],
    swayAmp: number,
    swayFreq: number
  ): void => {
    const trunkTex = tracker.trackTex(createPropSpriteTexture(trunkKind, era));
    const crownTex = tracker.trackTex(createPropSpriteTexture(crownKind, era));
    const trunkGeo = tracker.trackGeo(
      createCrossQuadGeometry(trunkH * getPropSpriteAspect(trunkKind), trunkH)
    );
    const crownGeo = tracker.trackGeo(
      createCrossQuadGeometry(crownH * getPropSpriteAspect(crownKind), crownH)
    );
    const trunkMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({ map: trunkTex, alphaTest: 0.5, side: THREE.DoubleSide })
    );
    const crownMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({ map: crownTex, alphaTest: 0.5, side: THREE.DoubleSide })
    );
    makeInstanced(trunkGeo, trunkMat, items, (it, i, o) => {
      o.position.set(it.x, it.y - 0.05, it.z);
      o.rotation.set(0, it.yaw + i * 0.9, 0);
      o.scale.setScalar(it.scale);
    });
    const crownMesh = makeInstanced(
      crownGeo,
      crownMat,
      items,
      (it, i, o) => {
        o.position.set(it.x, it.y + crownBaseY * it.scale, it.z);
        o.rotation.set(0, it.yaw + i * 0.9, 0);
        o.scale.setScalar(it.scale);
      },
      (it, i, c) => {
        c.set(it.anchor.color ?? defaultColors[i % 2]).multiplyScalar(SPRITE_TINT_GAIN);
      }
    );
    // Stride 5: x, crownY, z, scale, yaw
    const sData = new Float32Array(items.length * 5);
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const o = i * 5;
      sData[o] = it.x;
      sData[o + 1] = it.y + crownBaseY * it.scale;
      sData[o + 2] = it.z;
      sData[o + 3] = it.scale;
      sData[o + 4] = it.yaw + i * 0.9;
    }
    updaters.push((timeSec: number) => {
      for (let i = 0; i < items.length; i++) {
        const o = i * 5;
        const sway = Math.sin(timeSec * swayFreq + i * 1.3) * swayAmp;
        const sway2 = Math.cos(timeSec * swayFreq * 0.8 + i * 0.7) * swayAmp * 0.8;
        dummy.position.set(sData[o], sData[o + 1], sData[o + 2]);
        dummy.rotation.set(sway, sData[o + 4], sway2);
        dummy.scale.setScalar(sData[o + 3]);
        dummy.updateMatrix();
        crownMesh.setMatrixAt(i, dummy.matrix);
      }
      crownMesh.instanceMatrix.needsUpdate = true;
    });
  };

  // --- TREE (gentle rhythmic wind sway on canopies!) ---
  const trees = byKind.get('tree');
  if (trees && trees.length > 0 && spriteFoliage) {
    buildSpriteFoliage(trees, 'treeTrunk', 'treeCrown', 3.4, 5.0, 2.4, ['#2fa84f', '#248f3e'], 0.07, 1.9);
  } else if (trees && trees.length > 0) {
    // Faceted flat-shaded low-poly canopies (VR adds a neon wireframe shell)
    const trunkGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.45, 0.65, 3.8, 6));
    const trunkMat = tracker.trackMat(
      new THREE.MeshLambertMaterial({ color: isVr ? '#2a1557' : '#6b4226', flatShading: true })
    );
    const crownGeo = tracker.trackGeo(new THREE.IcosahedronGeometry(2.3, 0));
    const crownMat = tracker.trackMat(
      new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true })
    );
    makeInstanced(trunkGeo, trunkMat, trees, (it, _, o) => {
      o.position.set(it.x, it.y + 1.9 * it.scale, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
    const crownMesh = makeInstanced(
      crownGeo,
      crownMat,
      trees,
      (it, i, o) => {
        o.position.set(it.x, it.y + 4.9 * it.scale, it.z);
        o.rotation.set(0, i * 1.1, 0);
        o.scale.set(it.scale, it.scale * 1.12, it.scale);
      },
      (it, i, c) => {
        c.set(it.anchor.color ?? (i % 2 === 0 ? '#2fa84f' : '#248f3e'));
        if (isVr) c.multiplyScalar(0.45);
      }
    );
    addNeonShell(crownMesh, crownGeo, true);
    const tData = new Float32Array(trees.length * 5);
    for (let i = 0; i < trees.length; i++) {
      const it = trees[i];
      const o = i * 5;
      tData[o] = it.x;
      tData[o + 1] = it.y + 4.9 * it.scale;
      tData[o + 2] = it.z;
      tData[o + 3] = it.scale;
      tData[o + 4] = i * 1.1;
    }
    updaters.push((timeSec: number) => {
      for (let i = 0; i < trees.length; i++) {
        const o = i * 5;
        const bx = tData[o];
        const by = tData[o + 1];
        const bz = tData[o + 2];
        const sc = tData[o + 3];
        const ph = tData[o + 4];
        const swayX = Math.sin(timeSec * 1.9 + ph) * 0.11;
        const swayZ = Math.cos(timeSec * 1.5 + ph * 0.7) * 0.09;
        dummy.position.set(bx + swayZ * 1.2 * sc, by, bz + swayX * 1.2 * sc);
        dummy.rotation.set(swayX, ph, swayZ);
        dummy.scale.set(sc, sc * 1.12, sc);
        dummy.updateMatrix();
        crownMesh.setMatrixAt(i, dummy.matrix);
      }
      crownMesh.instanceMatrix.needsUpdate = true;
    });
  }

  // --- PINE (gentle alpine breeze sway on pine tiers!) ---
  const pines = byKind.get('pine');
  if (pines && pines.length > 0 && spriteFoliage) {
    buildSpriteFoliage(pines, 'treeTrunk', 'pineCrown', 2.2, 8.0, 1.2, ['#1e6e3f', '#2c8a52'], 0.05, 1.7);
  } else if (pines && pines.length > 0) {
    const trunkGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.35, 0.55, 2.8, 6));
    const trunkMat = tracker.trackMat(
      new THREE.MeshLambertMaterial({ color: isVr ? '#2a1557' : '#5c3820', flatShading: true })
    );
    const cone1Geo = tracker.trackGeo(new THREE.ConeGeometry(2.5, 4.6, 6));
    const cone2Geo = tracker.trackGeo(new THREE.ConeGeometry(1.75, 3.8, 6));
    const pineMat = tracker.trackMat(
      new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true })
    );
    makeInstanced(trunkGeo, trunkMat, pines, (it, _, o) => {
      o.position.set(it.x, it.y + 1.4 * it.scale, it.z);
      o.rotation.set(0, 0, 0);
      o.scale.setScalar(it.scale);
    });
    const cone1Mesh = makeInstanced(
      cone1Geo,
      pineMat,
      pines,
      (it, _, o) => {
        o.position.set(it.x, it.y + 4.2 * it.scale, it.z);
        o.rotation.set(0, it.yaw, 0);
        o.scale.setScalar(it.scale);
      },
      (it, _, c) => {
        c.set(it.anchor.color ?? '#1e6e3f');
        if (isVr) c.multiplyScalar(0.45);
      }
    );
    const cone2Mesh = makeInstanced(
      cone2Geo,
      pineMat,
      pines,
      (it, _, o) => {
        o.position.set(it.x, it.y + 6.9 * it.scale, it.z);
        o.rotation.set(0, it.yaw + 0.5, 0);
        o.scale.setScalar(it.scale);
      },
      (it, _, c) => {
        c.set(it.anchor.color ?? '#2c8a52');
        if (isVr) c.multiplyScalar(0.45);
      }
    );
    addNeonShell(cone1Mesh, cone1Geo, true);
    addNeonShell(cone2Mesh, cone2Geo, true);
    const pData = new Float32Array(pines.length * 5);
    for (let i = 0; i < pines.length; i++) {
      const it = pines[i];
      const o = i * 5;
      pData[o] = it.x;
      pData[o + 1] = it.y;
      pData[o + 2] = it.z;
      pData[o + 3] = it.scale;
      pData[o + 4] = it.yaw;
    }
    updaters.push((timeSec: number) => {
      for (let i = 0; i < pines.length; i++) {
        const o = i * 5;
        const bx = pData[o];
        const by = pData[o + 1];
        const bz = pData[o + 2];
        const sc = pData[o + 3];
        const yaw = pData[o + 4];
        const sway = Math.sin(timeSec * 1.7 + i * 0.9) * 0.065;
        const sway2 = Math.cos(timeSec * 1.35 + i * 1.3) * 0.055;
        dummy.position.set(bx + sway2 * 0.5 * sc, by + 4.2 * sc, bz + sway * 0.5 * sc);
        dummy.rotation.set(sway, yaw, sway2);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        cone1Mesh.setMatrixAt(i, dummy.matrix);

        dummy.position.set(bx + sway2 * 1.15 * sc, by + 6.9 * sc, bz + sway * 1.15 * sc);
        dummy.rotation.set(sway * 1.45, yaw + 0.5, sway2 * 1.45);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        cone2Mesh.setMatrixAt(i, dummy.matrix);
      }
      cone1Mesh.instanceMatrix.needsUpdate = true;
      cone2Mesh.instanceMatrix.needsUpdate = true;
    });
  }

  // --- PALM (rhythmic tropical breeze sway on all palm fronds!) ---
  const palms = byKind.get('palm');
  if (palms && palms.length > 0 && spriteFoliage) {
    buildSpriteFoliage(palms, 'palmTrunk', 'palmCrown', 6.4, 3.7, 4.1, ['#38c754', '#2fb04a'], 0.09, 2.4);
  } else if (palms && palms.length > 0) {
    const trunkGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.28, 0.52, 6.2, 6));
    const trunkMat = tracker.trackMat(
      new THREE.MeshLambertMaterial({ color: isVr ? '#3a2a6e' : '#a87b4b', flatShading: true })
    );
    // Tapering faceted frond blade from the crown (z = 0) out to its tip (z = +2.7), kept
    // inside the palm's 2.8 m footprint radius.
    const frondGeo = tracker.trackGeo(new THREE.ConeGeometry(0.7, 2.7, 3));
    frondGeo.rotateX(Math.PI / 2);
    frondGeo.translate(0, 0, 1.35);
    frondGeo.scale(1, 0.3, 1);
    const frondMat = tracker.trackMat(
      new THREE.MeshLambertMaterial({ color: isVr ? '#1d6b52' : '#38c754', flatShading: true })
    );
    makeInstanced(trunkGeo, trunkMat, palms, (it, i, o) => {
      o.position.set(it.x, it.y + 3.0 * it.scale, it.z);
      o.rotation.set(0.14 * Math.sin(i), it.yaw, 0.14 * Math.cos(i));
      o.scale.setScalar(it.scale);
    });
    const frondsPerPalm = 6;
    const frondTotal = palms.length * frondsPerPalm;
    const frondMesh = new THREE.InstancedMesh(frondGeo, frondMat, frondTotal);
    // Yaw-first Euler so every frond droops outward along its own blade direction
    const frondDummy = new THREE.Object3D();
    frondDummy.rotation.order = 'YXZ';
    const palmData = new Float32Array(palms.length * 4);
    for (let i = 0; i < palms.length; i++) {
      const it = palms[i];
      const o = i * 4;
      palmData[o] = it.x;
      palmData[o + 1] = it.y + 6.0 * it.scale;
      palmData[o + 2] = it.z;
      palmData[o + 3] = it.scale;
      for (let f = 0; f < frondsPerPalm; f++) {
        const fAngle = (f / frondsPerPalm) * Math.PI * 2 + i * 0.7;
        frondDummy.position.set(it.x, it.y + 6.0 * it.scale, it.z);
        frondDummy.rotation.set(0.32, fAngle, 0);
        frondDummy.scale.setScalar(it.scale);
        frondDummy.updateMatrix();
        frondMesh.setMatrixAt(i * frondsPerPalm + f, frondDummy.matrix);
      }
    }
    frondMesh.instanceMatrix.needsUpdate = true;
    group.add(frondMesh);
    addNeonShell(frondMesh, frondGeo, true);

    updaters.push((timeSec: number) => {
      for (let i = 0; i < palms.length; i++) {
        const o = i * 4;
        const bx = palmData[o];
        const by = palmData[o + 1];
        const bz = palmData[o + 2];
        const sc = palmData[o + 3];
        const wind = Math.sin(timeSec * 2.4 + i * 0.85) * 0.16;
        const rustle = Math.cos(timeSec * 3.3 + i * 1.4) * 0.08;
        for (let f = 0; f < frondsPerPalm; f++) {
          const fAngle = (f / frondsPerPalm) * Math.PI * 2 + i * 0.7;
          // Wind lifts upwind fronds and presses downwind ones for a lively rustle
          const gust = wind * Math.cos(fAngle);
          frondDummy.position.set(bx, by, bz);
          frondDummy.rotation.set(0.32 + gust + (f & 1 ? rustle : -rustle), fAngle + rustle * 0.4, wind * 0.3);
          frondDummy.scale.setScalar(sc);
          frondDummy.updateMatrix();
          frondMesh.setMatrixAt(i * frondsPerPalm + f, frondDummy.matrix);
        }
      }
      frondMesh.instanceMatrix.needsUpdate = true;
    });
  }

  // --- PILLAR (luminous pulsing crown caps!) ---
  const pillars = byKind.get('pillar');
  if (pillars && pillars.length > 0) {
    // Era pylon wraps: VR glowing neon-banded pylons, 16-bit candy stripes, handheld hazard
    // stripes, ultra64 concrete with accent bands. Faceted (flat-shaded) 8-sided columns.
    const colGeo = tracker.trackGeo(new THREE.CylinderGeometry(1.0, 1.25, 11.5, 8));
    const pylonTex = tracker.trackTex(createPylonTexture(track.theme, era));
    const colMat = tracker.trackMat(
      isVr
        ? new THREE.MeshBasicMaterial({ map: pylonTex })
        : new THREE.MeshLambertMaterial({ map: pylonTex, flatShading: true })
    );
    const capGeo = tracker.trackGeo(new THREE.BoxGeometry(2.8, 0.9, 2.8));
    const capMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: track.theme.accentGlow }));
    makeInstanced(
      colGeo,
      colMat,
      pillars,
      (it, _, o) => {
        o.position.set(it.x, it.y + 5.6 * it.scale * it.heightMul, it.z);
        o.rotation.set(0, it.yaw, 0);
        o.scale.set(it.scale, it.scale * it.heightMul, it.scale);
      },
      (it, _, c) => {
        // Gentle tint keeps the painted wrap readable
        tintScratch.set(it.anchor.color ?? track.theme.wallColor);
        c.copy(whiteColor).lerp(tintScratch, isVr ? 0.15 : 0.3);
      }
    );
    const capMesh = makeInstanced(capGeo, capMat, pillars, (it, _, o) => {
      o.position.set(it.x, it.y + 11.4 * it.scale * it.heightMul, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
    const capGlowMat = addGlowShell(capMesh, capGeo, 1.3, 0.3);
    const capBase = new THREE.Color(track.theme.accentGlow);
    const capDim = capBase.clone().multiplyScalar(0.58);
    const capHot = capBase.clone().lerp(new THREE.Color('#ffffff'), 0.45);
    updaters.push((timeSec: number) => {
      const p = 0.5 + 0.5 * Math.sin(timeSec * 3.1);
      capMat.color.lerpColors(capDim, capHot, p);
      capGlowMat.opacity = 0.14 + p * 0.3;
    });
  }

  // --- BUILDING ---
  const buildings = byKind.get('building');
  if (buildings && buildings.length > 0) {
    const bGeo = tracker.trackGeo(new THREE.BoxGeometry(6.8, 18.0, 6.8));
    // Era facades: VR neon-lit window grids (unlit glow), 16-bit pixel brick + glass,
    // handheld arcade panels, ultra64 sunny stucco with sky-glass & striped awnings.
    const facadeTex = tracker.trackTex(createBuildingFacadeTexture(track.theme, era));
    facadeTex.repeat.set(1, 2.5);
    const bMat = tracker.trackMat(
      isVr
        ? new THREE.MeshBasicMaterial({ map: facadeTex })
        : new THREE.MeshLambertMaterial({ map: facadeTex })
    );
    const roofGeo = tracker.trackGeo(new THREE.BoxGeometry(7.1, 0.8, 7.1));
    const roofMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: track.theme.accentGlow }));
    makeInstanced(
      bGeo,
      bMat,
      buildings,
      (it, i, o) => {
        const hScale = (0.75 + ((i * 37) % 10) * 0.1) * it.heightMul;
        o.position.set(it.x, it.y + 9.0 * it.scale * hScale - 1.0, it.z);
        o.rotation.set(0, it.yaw, 0);
        o.scale.set(it.scale, it.scale * hScale, it.scale);
      },
      (it, i, c) => {
        tintScratch.set(
          it.anchor.color ??
            (i % 2 === 0 ? track.theme.wallColor : track.theme.roadAltColor)
        );
        c.copy(whiteColor).lerp(tintScratch, isVr ? 0.2 : 0.5);
      }
    );
    const roofMesh = makeInstanced(roofGeo, roofMat, buildings, (it, i, o) => {
      const hScale = (0.75 + ((i * 37) % 10) * 0.1) * it.heightMul;
      o.position.set(it.x, it.y + 18.0 * it.scale * hScale - 1.0, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
    const roofGlowMat = addGlowShell(roofMesh, roofGeo, 1.1, 0.24);
    const rBase = new THREE.Color(track.theme.accentGlow);
    const rDim = rBase.clone().multiplyScalar(0.62);
    const rBright = rBase.clone().lerp(new THREE.Color('#ffffff'), 0.35);
    updaters.push((timeSec: number) => {
      const p = 0.5 + 0.5 * Math.sin(timeSec * 2.5);
      roofMat.color.lerpColors(rDim, rBright, p);
      roofGlowMat.opacity = 0.12 + p * 0.24;
    });
  }

  // --- CRYSTAL (rhythmic luminous emissive pulse + hovering spinning halo ring!) ---
  const crystals = byKind.get('crystal');
  if (crystals && crystals.length > 0) {
    const crysGeo = tracker.trackGeo(new THREE.OctahedronGeometry(2.1, 0));
    const crysMat = tracker.trackMat(
      new THREE.MeshLambertMaterial({
        color: '#ffffff',
        emissive: new THREE.Color(track.theme.accentGlow),
        emissiveIntensity: 0.45,
        flatShading: true,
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

    const haloGeo = tracker.trackGeo(new THREE.TorusGeometry(1.85, 0.11, 6, 16));
    haloGeo.rotateX(Math.PI / 2);
    const haloMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: track.theme.accentGlow,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const haloMesh = makeInstanced(
      haloGeo,
      haloMat,
      crystals,
      (it, i, o) => {
        o.position.set(it.x, it.y + 3.4 * it.scale, it.z);
        o.rotation.set(0.24, i * 0.8, 0.14);
        o.scale.setScalar(it.scale);
      },
      (it, _, c) => c.set(it.anchor.color ?? track.theme.accentGlow)
    );
    const cData = new Float32Array(crystals.length * 4);
    for (let i = 0; i < crystals.length; i++) {
      const it = crystals[i];
      const o = i * 4;
      cData[o] = it.x;
      cData[o + 1] = it.y + 3.5 * it.scale;
      cData[o + 2] = it.z;
      cData[o + 3] = it.scale;
    }
    updaters.push((timeSec: number) => {
      const pulse = 0.5 + 0.5 * Math.sin(timeSec * 3.4);
      crysMat.emissiveIntensity = 0.36 + pulse * 0.52;
      haloMat.opacity = 0.52 + pulse * 0.38;
      for (let i = 0; i < crystals.length; i++) {
        const o = i * 4;
        const bx = cData[o];
        const by = cData[o + 1];
        const bz = cData[o + 2];
        const sc = cData[o + 3];
        const hover = Math.sin(timeSec * 2.6 + i * 1.1) * 0.55 * sc;
        dummy.position.set(bx, by + hover, bz);
        dummy.rotation.set(0.28 * Math.sin(timeSec * 1.5 + i), timeSec * 1.9 + i, 0.24 * Math.cos(timeSec * 1.3 + i));
        dummy.scale.setScalar(sc * (0.94 + pulse * 0.14));
        dummy.updateMatrix();
        haloMesh.setMatrixAt(i, dummy.matrix);
      }
      haloMesh.instanceMatrix.needsUpdate = true;
    });
  }

  // --- ROCK ---
  const rocks = byKind.get('rock');
  if (rocks && rocks.length > 0) {
    const rockGeo = tracker.trackGeo(new THREE.DodecahedronGeometry(2.2, 0));
    const rockMat = tracker.trackMat(
      new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true })
    );
    const rockMesh = makeInstanced(
      rockGeo,
      rockMat,
      rocks,
      (it, i, o) => {
        o.position.set(it.x, it.y + 1.2 * it.scale, it.z);
        o.rotation.set(i * 0.7, i * 1.3, 0.3);
        o.scale.set(it.scale * 1.2, it.scale * 0.85, it.scale);
      },
      (it, _, c) => {
        c.set(it.anchor.color ?? '#7d7a82');
        if (isVr) c.multiplyScalar(0.5);
      }
    );
    addNeonShell(rockMesh, rockGeo, false);
  }

  // --- LAMP (luminous warm pulse + glowing additive halo!) ---
  const lamps = byKind.get('lamp');
  if (lamps && lamps.length > 0) {
    const poleGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.16, 0.24, 7.0, 6));
    const poleMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#394054' }));
    const bulbGeo = tracker.trackGeo(new THREE.SphereGeometry(0.65, 8, 6));
    const bulbMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#fff3a1' }));
    const glowGeo = tracker.trackGeo(new THREE.SphereGeometry(1.25, 8, 6));
    const glowMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffe57a',
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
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
    makeInstanced(glowGeo, glowMat, lamps, (it, _, o) => {
      o.position.set(it.x, it.y + 7.2 * it.scale, it.z);
      o.rotation.set(0, 0, 0);
      o.scale.setScalar(it.scale);
    });
    const lampWarm = new THREE.Color('#ffd966');
    const lampBright = new THREE.Color('#ffffdf');
    updaters.push((timeSec: number) => {
      const p = 0.5 + 0.5 * Math.sin(timeSec * 3.8);
      bulbMat.color.lerpColors(lampWarm, lampBright, p);
      glowMat.opacity = 0.20 + p * 0.22;
    });
  }

  // --- CACTUS ---
  const cacti = byKind.get('cactus');
  if (cacti && cacti.length > 0) {
    const stemGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.45, 0.52, 4.8, 6));
    const armGeo = tracker.trackGeo(new THREE.BoxGeometry(2.4, 0.55, 0.55));
    const cactusMat = tracker.trackMat(
      new THREE.MeshLambertMaterial({ color: '#2ea848', flatShading: true })
    );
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

  // --- MUSHROOM (playful rhythmic bounce & squash-stretch on giant caps!) ---
  const shrooms = byKind.get('mushroom');
  if (shrooms && shrooms.length > 0) {
    const stalkGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.6, 0.85, 3.2, 7));
    const stalkMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#f5e8cc' }));
    const capGeo = tracker.trackGeo(
      new THREE.SphereGeometry(2.5, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55)
    );
    const capMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#ffffff' }));
    makeInstanced(stalkGeo, stalkMat, shrooms, (it, _, o) => {
      o.position.set(it.x, it.y + 1.6 * it.scale, it.z);
      o.rotation.set(0, 0, 0);
      o.scale.setScalar(it.scale);
    });
    const capMesh = makeInstanced(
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
    const mData = new Float32Array(shrooms.length * 4);
    for (let i = 0; i < shrooms.length; i++) {
      const it = shrooms[i];
      const o = i * 4;
      mData[o] = it.x;
      mData[o + 1] = it.y + 2.9 * it.scale;
      mData[o + 2] = it.z;
      mData[o + 3] = it.scale;
    }
    updaters.push((timeSec: number) => {
      for (let i = 0; i < shrooms.length; i++) {
        const o = i * 4;
        const bx = mData[o];
        const by = mData[o + 1];
        const bz = mData[o + 2];
        const sc = mData[o + 3];
        const bounce = Math.sin(timeSec * 4.0 + i * 1.15);
        const squash = bounce * 0.11;
        dummy.position.set(bx, by + Math.max(0, bounce) * 0.34 * sc, bz);
        dummy.rotation.set(0, 0, bounce * 0.05);
        dummy.scale.set(sc * (1 - squash * 0.55), sc * (1 + squash), sc * (1 - squash * 0.55));
        dummy.updateMatrix();
        capMesh.setMatrixAt(i, dummy.matrix);
      }
      capMesh.instanceMatrix.needsUpdate = true;
    });
  }

  // --- GRANDSTAND (grounded concrete base + stepped tiers + columns + canopy + CHEERING STADIUM-WAVE CROWD!) ---
  const stands = byKind.get('grandstand');
  if (stands && stands.length > 0) {
    const baseGeo = tracker.trackGeo(new THREE.BoxGeometry(4.8, 3.6, 12.2));
    // Pixel ad-board facade on the base & striped awning canopy (per-era palette)
    const facadeTex = tracker.trackTex(createGrandstandFacadeTexture(track.theme, era));
    facadeTex.repeat.set(1.5, 1);
    const baseMat = tracker.trackMat(new THREE.MeshLambertMaterial({ map: facadeTex }));
    const awningTex = tracker.trackTex(createAwningTexture(track.theme));
    awningTex.repeat.set(1, 4);
    const tier1Geo = tracker.trackGeo(new THREE.BoxGeometry(1.36, 1.0, 11.4));
    const tierSideGeo = tracker.trackGeo(new THREE.BoxGeometry(1.26, 1.0, 11.32));
    const tier1Mat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#e6eefc' }));
    const tier2Mat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: track.theme.curbA }));
    const tier3Mat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: track.theme.wallAccent }));
    const colGeo = tracker.trackGeo(new THREE.BoxGeometry(0.45, 3.0, 0.45));
    const colMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#9aa8c7' }));
    const canopyGeo = tracker.trackGeo(new THREE.BoxGeometry(6.0, 0.55, 12.8));
    const canopyMat = tracker.trackMat(new THREE.MeshLambertMaterial({ map: awningTex }));

    makeInstanced(baseGeo, baseMat, stands, (it, _, o) => {
      o.position.set(it.x, it.y + 1.8 * it.scale, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
    // 3 Stepped bleacher rows on top of base (non-overlapping to prevent end-cap Z-fighting)
    makeInstanced(tier1Geo, tier1Mat, stands, (it, _, o) => {
      o.position.set(it.x, it.y + 3.9 * it.scale, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
    makeInstanced(tierSideGeo, tier2Mat, stands, (it, _, o) => {
      o.position.set(
        it.x + Math.cos(it.yaw) * 1.35 * it.scale,
        it.y + 4.4 * it.scale,
        it.z - Math.sin(it.yaw) * 1.35 * it.scale
      );
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });
    makeInstanced(tierSideGeo, tier3Mat, stands, (it, _, o) => {
      o.position.set(
        it.x - Math.cos(it.yaw) * 1.35 * it.scale,
        it.y + 4.4 * it.scale,
        it.z + Math.sin(it.yaw) * 1.35 * it.scale
      );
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

    // Instanced cheering pixel spectator strips bouncing in an enthusiastic stadium wave!
    const rowsPerStand = 3;
    const colsPerRow = 6;
    const perStand = rowsPerStand * colsPerRow;
    const crowdTotal = stands.length * perStand;
    const crowdGeo = tracker.trackGeo(new THREE.BoxGeometry(0.66, 0.78, 1.38));
    const crowdMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#ffffff' }));
    const crowdMesh = new THREE.InstancedMesh(crowdGeo, crowdMat, crowdTotal);
    // Stride 6: x, baseY, z, yaw, scale, phase
    const crowdData = new Float32Array(crowdTotal * 6);
    const rowOffsets: Array<[number, number]> = [
      [-1.35, 5.18],
      [0.0, 4.72],
      [1.35, 5.18],
    ];
    let cIdx = 0;
    for (let si = 0; si < stands.length; si++) {
      const it = stands[si];
      const cosY = Math.cos(it.yaw);
      const sinY = Math.sin(it.yaw);
      for (let r = 0; r < rowsPerStand; r++) {
        const [lx, ly] = rowOffsets[r];
        for (let k = 0; k < colsPerRow; k++) {
          const lz = -4.5 + k * 1.8;
          const wx = it.x + (lx * cosY + lz * sinY) * it.scale;
          const wy = it.y + ly * it.scale;
          const wz = it.z + (-lx * sinY + lz * cosY) * it.scale;
          const phase = si * 1.9 + k * 0.65 + r * 0.35;

          const o = cIdx * 6;
          crowdData[o] = wx;
          crowdData[o + 1] = wy;
          crowdData[o + 2] = wz;
          crowdData[o + 3] = it.yaw;
          crowdData[o + 4] = it.scale;
          crowdData[o + 5] = phase;

          dummy.position.set(wx, wy, wz);
          dummy.rotation.set(0, it.yaw, 0);
          dummy.scale.setScalar(it.scale);
          dummy.updateMatrix();
          crowdMesh.setMatrixAt(cIdx, dummy.matrix);

          tmpColor.set(CROWD_PALETTE[(si * 5 + r * 3 + k) % CROWD_PALETTE.length]);
          crowdMesh.setColorAt(cIdx, tmpColor);
          cIdx++;
        }
      }
    }
    crowdMesh.instanceMatrix.needsUpdate = true;
    if (crowdMesh.instanceColor) crowdMesh.instanceColor.needsUpdate = true;
    group.add(crowdMesh);

    updaters.push((timeSec: number) => {
      for (let i = 0; i < crowdTotal; i++) {
        const o = i * 6;
        const wx = crowdData[o];
        const wy = crowdData[o + 1];
        const wz = crowdData[o + 2];
        const yaw = crowdData[o + 3];
        const sc = crowdData[o + 4];
        const ph = crowdData[o + 5];
        const wave = Math.max(0, Math.sin(timeSec * 8.0 + ph));
        const hop = wave * wave * 0.46 * sc;
        dummy.position.set(wx, wy + hop, wz);
        dummy.rotation.set(0, yaw, (wave - 0.3) * 0.12);
        dummy.scale.set(sc, sc * (1.0 + wave * 0.16), sc);
        dummy.updateMatrix();
        crowdMesh.setMatrixAt(i, dummy.matrix);
      }
      crowdMesh.instanceMatrix.needsUpdate = true;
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

  // --- VOLCANO (pulsing incandescent lava rim glow + rising glowing lava ember motes!) ---
  const volcanos = byKind.get('volcano');
  if (volcanos && volcanos.length > 0) {
    const coneGeo = tracker.trackGeo(new THREE.CylinderGeometry(3.8, 14.0, 22.0, 9));
    const coneMat = tracker.trackMat(
      new THREE.MeshLambertMaterial({ color: '#3b2429', flatShading: true })
    );
    const lavaGeo = tracker.trackGeo(new THREE.CylinderGeometry(3.6, 2.1, 1.1, 9));
    const lavaMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#ff521b' }));
    const rimGlowGeo = tracker.trackGeo(new THREE.TorusGeometry(3.75, 0.42, 6, 14));
    rimGlowGeo.rotateX(Math.PI / 2);
    const rimGlowMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ff9a24',
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );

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
    makeInstanced(rimGlowGeo, rimGlowMat, volcanos, (it, _, o) => {
      o.position.set(it.x, it.y + 20.3 * it.scale, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.setScalar(it.scale);
    });

    // Instanced rising glowing lava ember motes spiraling up above each volcano crater!
    const embersPerVolcano = Math.max(6, Math.min(14, Math.floor(168 / volcanos.length)));
    const emberTotal = volcanos.length * embersPerVolcano;
    const emberGeo = tracker.trackGeo(new THREE.OctahedronGeometry(0.55, 0));
    const emberMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const emberMesh = new THREE.InstancedMesh(emberGeo, emberMat, emberTotal);
    // Stride 7: cx, cy, cz, scale, phase, angleOff, speed
    const emberData = new Float32Array(emberTotal * 7);
    const emberCols = ['#ff3d0a', '#ff7b1c', '#ffd034', '#fff299'] as const;
    let eIdx = 0;
    for (let vi = 0; vi < volcanos.length; vi++) {
      const it = volcanos[vi];
      for (let k = 0; k < embersPerVolcano; k++) {
        const o = eIdx * 7;
        emberData[o] = it.x;
        emberData[o + 1] = it.y + 20.1 * it.scale;
        emberData[o + 2] = it.z;
        emberData[o + 3] = it.scale;
        emberData[o + 4] = (k / embersPerVolcano + vi * 0.27) % 1;
        emberData[o + 5] = k * 2.39996 + vi * 1.1; // golden angle spread
        emberData[o + 6] = 0.28 + ((k * 31 + vi * 7) % 10) * 0.025;
        tmpColor.set(emberCols[(k + vi) % emberCols.length]);
        emberMesh.setColorAt(eIdx, tmpColor);
        eIdx++;
      }
    }
    if (emberMesh.instanceColor) emberMesh.instanceColor.needsUpdate = true;
    group.add(emberMesh);

    const lavaLow = new THREE.Color('#ff340a');
    const lavaHigh = new THREE.Color('#ffcc33');
    updaters.push((timeSec: number) => {
      const heat = 0.5 + 0.5 * Math.sin(timeSec * 4.2);
      lavaMat.color.lerpColors(lavaLow, lavaHigh, heat * 0.72);
      rimGlowMat.opacity = 0.45 + heat * 0.45;
      for (let i = 0; i < emberTotal; i++) {
        const o = i * 7;
        const cx = emberData[o];
        const cy = emberData[o + 1];
        const cz = emberData[o + 2];
        const sc = emberData[o + 3];
        const ph = emberData[o + 4];
        const ang0 = emberData[o + 5];
        const spd = emberData[o + 6];
        const life = ((timeSec * spd + ph) % 1 + 1) % 1;
        const spread = (1.2 + life * 4.4) * sc;
        const ang = ang0 + timeSec * 1.25 + life * 2.4;
        const sizeEnv = Math.sin(life * Math.PI) * (1.2 - life * 0.55) * sc;
        dummy.position.set(
          cx + Math.cos(ang) * spread,
          cy + life * 17.5 * sc,
          cz + Math.sin(ang) * spread
        );
        dummy.rotation.set(timeSec * 3.0 + i, timeSec * 2.2 + ang0, 0);
        dummy.scale.setScalar(Math.max(0.01, sizeEnv));
        dummy.updateMatrix();
        emberMesh.setMatrixAt(i, dummy.matrix);
      }
      emberMesh.instanceMatrix.needsUpdate = true;
    });
  }

  // --- ARCH (pulsing neon accents spanning the track!) ---
  const arches = byKind.get('arch');
  if (arches && arches.length > 0) {
    // VR arches wear a segmented neon-grid wrap along the hoop
    let archGridTex: THREE.CanvasTexture | null = null;
    if (isVr) {
      archGridTex = tracker.trackTex(createPylonTexture(track.theme, era));
      archGridTex.repeat.set(7, 1);
    }
    const archMat = tracker.trackMat(
      new THREE.MeshLambertMaterial({
        color: isVr ? '#ffffff' : track.theme.wallAccent,
        map: archGridTex,
        emissive: new THREE.Color(track.theme.accentGlow),
        emissiveIntensity: 0.35,
      })
    );
    const archNeonMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({ color: track.theme.accentGlow })
    );
    const archGlowMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: track.theme.accentGlow,
        transparent: true,
        opacity: 0.3,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    for (const it of arches) {
      const shoulderPad = Math.max(3.5, Math.min(8.0, it.sm.offroadMargin * 0.6));
      const span = Math.max(18, (it.sm.halfWidth + shoulderPad + 1.5) * 2);
      const torusGeo = tracker.trackGeo(new THREE.TorusGeometry(span * 0.5, 0.72, 6, 18, Math.PI));
      const archMesh = new THREE.Mesh(torusGeo, archMat);
      archMesh.position.set(it.sm.x, it.sm.y - 0.2, it.sm.z);
      setBasisFromSample(archMesh, it.sm);
      group.add(archMesh);

      const trimGeo = tracker.trackGeo(new THREE.TorusGeometry(span * 0.5 - 0.72, 0.18, 6, 18, Math.PI));
      const trimMesh = new THREE.Mesh(trimGeo, archNeonMat);
      trimMesh.position.set(it.sm.x, it.sm.y - 0.2, it.sm.z);
      setBasisFromSample(trimMesh, it.sm);
      group.add(trimMesh);

      // Soft additive halo hugging the inner neon trim (same hoop radius, fatter tube)
      const glowGeo = tracker.trackGeo(new THREE.TorusGeometry(span * 0.5 - 0.72, 0.5, 6, 18, Math.PI));
      const glowMesh = new THREE.Mesh(glowGeo, archGlowMat);
      glowMesh.position.copy(trimMesh.position);
      glowMesh.quaternion.copy(trimMesh.quaternion);
      group.add(glowMesh);
    }
    const archBase = new THREE.Color(track.theme.accentGlow);
    const archDim = archBase.clone().multiplyScalar(0.55);
    const archBright = archBase.clone().lerp(new THREE.Color('#ffffff'), 0.45);
    updaters.push((timeSec: number) => {
      const p = 0.5 + 0.5 * Math.sin(timeSec * 3.4);
      archMat.emissiveIntensity = 0.28 + p * 0.48;
      archNeonMat.color.lerpColors(archDim, archBright, p);
      archGlowMat.opacity = 0.18 + p * 0.28;
    });
  }

  // --- RING GATE (spinning energy ring inside hoop + pulsing neon accents!) ---
  const ringGates = byKind.get('ringGate');
  if (ringGates && ringGates.length > 0) {
    const rgGeo = tracker.trackGeo(new THREE.TorusGeometry(9.5, 0.65, 8, 22));
    const rgMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: track.theme.accentGlow }));
    const innerGeo = tracker.trackGeo(new THREE.TorusGeometry(7.7, 0.26, 6, 20));
    const nodeGeo = tracker.trackGeo(new THREE.OctahedronGeometry(0.75, 0));
    const innerMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.88,
      })
    );
    const rgGlowGeo = tracker.trackGeo(new THREE.TorusGeometry(9.5, 1.0, 8, 22));
    const rgGlowMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: track.theme.accentGlow,
        transparent: true,
        opacity: 0.26,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const gateItems: Array<{ holder: THREE.Group; spinner: THREE.Group; baseY: number; phase: number }> = [];
    for (let i = 0; i < ringGates.length; i++) {
      const it = ringGates[i];
      // Scale ring gate from inner ring radius (7.7) so BOTH inner energy ring and outer arch
      // clear the road, curbs, and inner shoulder cleanly!
      const minInnerClearRadius =
        it.sm.halfWidth + Math.max(3.6, Math.min(7.5, it.sm.offroadMargin * 0.55));
      const gateScale = Math.max(it.scale, minInnerClearRadius / 7.2);
      const holder = new THREE.Group();
      const baseY = it.sm.y + 4.4 * gateScale;
      holder.position.set(it.sm.x, baseY, it.sm.z);
      setBasisFromSample(holder, it.sm);
      holder.scale.setScalar(gateScale);

      holder.add(new THREE.Mesh(rgGeo, rgMat));
      holder.add(new THREE.Mesh(rgGlowGeo, rgGlowMat));

      const spinner = new THREE.Group();
      spinner.add(new THREE.Mesh(innerGeo, innerMat));
      for (let k = 0; k < 4; k++) {
        const ang = (k * Math.PI) / 2;
        const node = new THREE.Mesh(nodeGeo, rgMat);
        node.position.set(Math.cos(ang) * 7.7, Math.sin(ang) * 7.7, 0);
        spinner.add(node);
      }
      holder.add(spinner);

      group.add(holder);
      gateItems.push({ holder, spinner, baseY, phase: i * 1.1 });
    }
    const rgBase = new THREE.Color(track.theme.accentGlow);
    const rgBright = rgBase.clone().lerp(new THREE.Color('#ffffff'), 0.5);
    const rgInnerA = new THREE.Color('#7cf6ff');
    const rgInnerB = new THREE.Color('#ffe866');
    updaters.push((timeSec: number) => {
      const p = 0.5 + 0.5 * Math.sin(timeSec * 4.2);
      rgMat.color.lerpColors(rgBase, rgBright, p * 0.7);
      // Halo keeps the saturated accent (the hoop itself flares toward white)
      rgGlowMat.opacity = 0.22 + p * 0.3;
      innerMat.color.lerpColors(rgInnerA, rgInnerB, 0.5 + 0.5 * Math.sin(timeSec * 3.0));
      for (let i = 0; i < gateItems.length; i++) {
        const g = gateItems[i];
        g.holder.position.y = g.baseY + Math.sin(timeSec * 1.8 + g.phase) * 0.42;
        g.spinner.rotation.z = timeSec * 2.4 + g.phase;
      }
    });
  }

  // --- SHIP (smooth banking patrol sway + glowing pulsing engine thruster cones!) ---
  const ships = byKind.get('ship');
  if (ships && ships.length > 0) {
    const hullGeo = tracker.trackGeo(new THREE.ConeGeometry(2.6, 11.0, 6));
    hullGeo.rotateX(Math.PI / 2);
    const wingGeo = tracker.trackGeo(new THREE.BoxGeometry(9.5, 0.45, 2.8));
    const thrusterGeo = tracker.trackGeo(new THREE.ConeGeometry(0.82, 3.6, 8));
    thrusterGeo.rotateX(-Math.PI / 2); // apex points rearward (-Z)
    thrusterGeo.translate(0, 0, -1.8); // pivot at engine nozzle!
    const hullMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#d8e2f2' }));
    const wingMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: track.theme.curbA }));
    const thrusterMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#3cf2ff',
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const shipItems: Array<{
      group: THREE.Group;
      thrusterL: THREE.Mesh;
      thrusterR: THREE.Mesh;
      baseX: number;
      baseY: number;
      baseZ: number;
      baseYaw: number;
      scale: number;
      phase: number;
    }> = [];
    for (let i = 0; i < ships.length; i++) {
      const it = ships[i];
      const shipGroup = new THREE.Group();
      const baseY = it.y + 11.0 * it.scale;
      shipGroup.position.set(it.x, baseY, it.z);
      shipGroup.rotation.y = it.yaw;
      shipGroup.scale.setScalar(it.scale);
      shipGroup.add(new THREE.Mesh(hullGeo, hullMat));
      shipGroup.add(new THREE.Mesh(wingGeo, wingMat));

      const thrusterL = new THREE.Mesh(thrusterGeo, thrusterMat);
      thrusterL.position.set(-1.15, 0, -5.2);
      shipGroup.add(thrusterL);

      const thrusterR = new THREE.Mesh(thrusterGeo, thrusterMat);
      thrusterR.position.set(1.15, 0, -5.2);
      shipGroup.add(thrusterR);

      group.add(shipGroup);
      shipItems.push({
        group: shipGroup,
        thrusterL,
        thrusterR,
        baseX: it.x,
        baseY,
        baseZ: it.z,
        baseYaw: it.yaw,
        scale: it.scale,
        phase: i * 1.45,
      });
    }
    const thrustCyan = new THREE.Color('#2ef2ff');
    const thrustHot = new THREE.Color('#fff199');
    updaters.push((timeSec: number) => {
      const flicker = 0.5 + 0.5 * Math.sin(timeSec * 22.0);
      thrusterMat.color.lerpColors(thrustCyan, thrustHot, flicker * 0.55);
      thrusterMat.opacity = 0.68 + flicker * 0.28;
      for (let i = 0; i < shipItems.length; i++) {
        const sh = shipItems[i];
        const patrol = Math.sin(timeSec * 1.15 + sh.phase);
        const bob = Math.sin(timeSec * 1.85 + sh.phase * 1.3);
        const rightX = Math.cos(sh.baseYaw);
        const rightZ = -Math.sin(sh.baseYaw);
        sh.group.position.set(
          sh.baseX + rightX * patrol * 2.2 * sh.scale,
          sh.baseY + bob * 1.15 * sh.scale,
          sh.baseZ + rightZ * patrol * 2.2 * sh.scale
        );
        sh.group.rotation.set(
          Math.cos(timeSec * 1.85 + sh.phase * 1.3) * 0.08,
          sh.baseYaw + Math.cos(timeSec * 1.15 + sh.phase) * 0.14,
          -Math.cos(timeSec * 1.15 + sh.phase) * 0.26
        );
        const tLen = 0.85 + 0.45 * (0.5 + 0.5 * Math.sin(timeSec * 24.0 + i * 1.7));
        sh.thrusterL.scale.set(1, 1, tLen);
        sh.thrusterR.scale.set(1, 1, tLen);
      }
    });
  }

  // Hand-inked silhouettes on every solid prop (sprites, glows and neon wire shells stay clean)
  addInkHulls(group, tracker.cel);

  return {
    group,
    footprints,
    update(timeSec: number): void {
      for (let i = 0; i < updaters.length; i++) {
        updaters[i](timeSec);
      }
      // Sync animated VR neon shells to their solid sources (in-place typed-array copy)
      for (let i = 0; i < neonShells.length; i++) {
        const shell = neonShells[i];
        if (!shell.live) continue;
        (shell.dst.instanceMatrix.array as Float32Array).set(
          shell.src.instanceMatrix.array as Float32Array
        );
        shell.dst.instanceMatrix.needsUpdate = true;
      }
      if (neonShellMat) {
        neonShellMat.opacity = 0.5 + 0.3 * (0.5 + 0.5 * Math.sin(timeSec * 2.8));
      }
    },
  };
}

// ============================================================================
// CORNER ARROW BOARDS (sharp hairpins only, outside of the bend)
// ============================================================================

/** |curvature| (rad/m) a bend must reach to count as a sharp hairpin (~24 m centerline radius). */
const SHARP_TURN_CURVATURE = 0.042;
/** Minimum total direction change (rad) across the sharp region (~55 degrees). */
const SHARP_TURN_MIN_TOTAL_YAW = 0.95;
const MAX_TURN_SIGNS = 36;
const TURN_SIGN_RADIUS = 1.8;
const TURN_SIGN_SPACING_M = 9;
const TURN_SIGN_W = 3.0;
const TURN_SIGN_H = 1.5;
const TURN_SIGN_BOTTOM = 1.9;

export interface CornerSignPlacement {
  x: number;
  y: number;
  z: number;
  /** World yaw the board face points along (toward approaching traffic). */
  faceYaw: number;
  /** True for right-hand bends (chevrons point to the driver's right). */
  pointsRight: boolean;
  /** Signed lateral meters from the sample centerline (outside of the bend). */
  lateralMeters: number;
  sample: SplineSample;
}

/**
 * Detects sharp hairpins from compiled spline yaw-per-meter and returns chevron board placements
 * on the OUTSIDE of each bend, honoring the same clearance rules as scenery (drivable corridor +
 * camera buffer + footprint, never within reach of any other track segment) and never clipping
 * an existing scenery footprint. Sharpest corners first, capped at MAX_TURN_SIGNS.
 */
export function computeCornerSignPlacements(
  compiled: CompiledTrack,
  avoid: readonly SceneryFootprint[] = []
): CornerSignPlacement[] {
  const samples = compiled.samples;
  const n = samples.length;
  if (n < 16) return [];
  const spacing = Math.max(0.25, compiled.totalLength / n);

  const k = new Float32Array(n);
  for (let i = 0; i < n; i++) k[i] = getTrackCurvatureAtIndex(compiled, i, 8);

  // 1. Group contiguous same-sign high-curvature regions around sharp peaks
  const visited = new Uint8Array(n);
  const corners: Array<{ start: number; len: number; peakK: number; sign: number }> = [];
  for (let i = 0; i < n; i++) {
    if (visited[i] || Math.abs(k[i]) < SHARP_TURN_CURVATURE) continue;
    const sign = k[i] > 0 ? 1 : -1;
    const keep = (idx: number): boolean => !visited[idx] && sign * k[idx] >= SHARP_TURN_CURVATURE * 0.5;
    let start = i;
    let end = i;
    for (let guard = 0; guard < n && keep((start - 1 + n) % n) && (start - 1 + n) % n !== end; guard++) {
      start = (start - 1 + n) % n;
    }
    for (let guard = 0; guard < n && keep((end + 1) % n) && (end + 1) % n !== start; guard++) {
      end = (end + 1) % n;
    }
    const len = ((end - start + n) % n) + 1;
    let turn = 0;
    let peakK = 0;
    for (let j = 0; j < len; j++) {
      const idx = (start + j) % n;
      visited[idx] = 1;
      turn += k[idx] * spacing;
      peakK = Math.max(peakK, sign * k[idx]);
    }
    if (Math.abs(turn) >= SHARP_TURN_MIN_TOTAL_YAW) corners.push({ start, len, peakK, sign });
  }
  corners.sort((a, b) => b.peakK - a.peakK);

  // 2. Spread 2-4 boards along each corner's outside edge
  const placements: CornerSignPlacement[] = [];
  const backSamples = Math.max(2, Math.round(24 / spacing));
  for (const corner of corners) {
    if (placements.length >= MAX_TURN_SIGNS) break;
    const count = Math.max(2, Math.min(4, Math.round((corner.len * spacing) / TURN_SIGN_SPACING_M)));
    const side: -1 | 1 = corner.sign > 0 ? 1 : -1; // outside of the bend
    for (let t = 0; t < count && placements.length < MAX_TURN_SIGNS; t++) {
      const idx = (corner.start + Math.floor(((t + 0.5) / count) * corner.len)) % n;
      const sm = samples[idx];
      const corridor = getDrivableCorridorHalfWidth(sm, side);
      const maxDrivable = sm.halfWidth + Math.max(4.5, sm.offroadMargin);
      let lateral = Math.max(
        corridor + SCENERY_CAMERA_CLEARANCE_BUFFER + TURN_SIGN_RADIUS,
        maxDrivable + SCENERY_ADJACENT_TRACK_BUFFER + TURN_SIGN_RADIUS + 0.5
      );
      const hLen = Math.hypot(sm.rx, sm.rz) || 1;
      const ux = sm.rx / hLen;
      const uz = sm.rz / hLen;
      for (let attempt = 0; attempt < 2; attempt++, lateral += 5) {
        const signed = side * lateral;
        const wx = sm.x + ux * signed;
        const wy = sm.y + sm.ry * signed;
        const wz = sm.z + uz * signed;
        if (collidesWithAnyTrackSegment(compiled, wx, wy, wz, TURN_SIGN_RADIUS)) continue;
        let blocked = false;
        for (const fp of avoid) {
          const minD = fp.r + TURN_SIGN_RADIUS + 0.8;
          const dx = fp.x - wx;
          const dz = fp.z - wz;
          if (dx * dx + dz * dz < minD * minD) {
            blocked = true;
            break;
          }
        }
        for (const p of placements) {
          const dx = p.x - wx;
          const dz = p.z - wz;
          if (dx * dx + dz * dz < 16) blocked = true;
        }
        if (blocked) continue;
        const ap = samples[(idx - backSamples + n) % n];
        placements.push({
          x: wx,
          y: wy,
          z: wz,
          faceYaw: Math.atan2(ap.x - wx, ap.z - wz),
          pointsRight: corner.sign < 0,
          lateralMeters: signed,
          sample: sm,
        });
        break;
      }
    }
  }
  return placements;
}

interface CornerSignController {
  group: THREE.Group;
  update: (timeSec: number) => void;
}

/**
 * Bold high-contrast instanced chevron arrow boards (shared texture, mirrored-UV variant for
 * left-hand bends) on posts with a dark backing panel, gently strobing for arcade punch.
 */
function buildCornerArrowSigns(
  track: TrackDef,
  compiled: CompiledTrack,
  tracker: ResourceTracker,
  avoid: readonly SceneryFootprint[]
): CornerSignController {
  const group = new THREE.Group();
  const placements = computeCornerSignPlacements(compiled, avoid);
  if (placements.length === 0) {
    return { group, update: () => undefined };
  }

  const signTex = tracker.trackTex(createTurnArrowSignTexture(track.theme, track.era));
  const boardGeoR = tracker.trackGeo(new THREE.PlaneGeometry(TURN_SIGN_W, TURN_SIGN_H));
  const boardGeoL = tracker.trackGeo(boardGeoR.clone());
  const uvL = boardGeoL.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uvL.count; i++) uvL.setX(i, 1 - uvL.getX(i));
  uvL.needsUpdate = true;
  const boardMat = tracker.trackMat(new THREE.MeshBasicMaterial({ map: signTex }));
  const backGeo = tracker.trackGeo(new THREE.BoxGeometry(TURN_SIGN_W + 0.24, TURN_SIGN_H + 0.24, 0.12));
  const backMat = tracker.trackMat(
    new THREE.MeshLambertMaterial({ color: track.era === 'vr' ? '#1a1238' : '#2a2d38' })
  );
  const postH = TURN_SIGN_BOTTOM + TURN_SIGN_H * 0.5;
  const postGeo = tracker.trackGeo(new THREE.BoxGeometry(0.16, postH, 0.16));
  const postMat = tracker.trackMat(
    new THREE.MeshLambertMaterial({ color: track.era === 'vr' ? track.theme.wallAccent : '#9aa3b5' })
  );

  const centerY = TURN_SIGN_BOTTOM + TURN_SIGN_H * 0.5;
  const dummy = new THREE.Object3D();
  const right = placements.filter((p) => p.pointsRight);
  const left = placements.filter((p) => !p.pointsRight);

  const addBoards = (geo: THREE.BufferGeometry, list: CornerSignPlacement[]): void => {
    if (list.length === 0) return;
    const mesh = new THREE.InstancedMesh(geo, boardMat, list.length);
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      dummy.position.set(p.x, p.y + centerY, p.z);
      dummy.rotation.set(0, p.faceYaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  };
  addBoards(boardGeoR, right);
  addBoards(boardGeoL, left);

  const backMesh = new THREE.InstancedMesh(backGeo, backMat, placements.length);
  const postMesh = new THREE.InstancedMesh(postGeo, postMat, placements.length * 2);
  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    const fx = Math.sin(p.faceYaw);
    const fz = Math.cos(p.faceYaw);
    // Local +X of the board in world space
    const lx = Math.cos(p.faceYaw);
    const lz = -Math.sin(p.faceYaw);
    dummy.rotation.set(0, p.faceYaw, 0);
    dummy.scale.setScalar(1);
    dummy.position.set(p.x - fx * 0.08, p.y + centerY, p.z - fz * 0.08);
    dummy.updateMatrix();
    backMesh.setMatrixAt(i, dummy.matrix);
    for (let s = 0; s < 2; s++) {
      const off = s === 0 ? -1.15 : 1.15;
      dummy.position.set(p.x + lx * off - fx * 0.2, p.y + postH * 0.5 - 0.05, p.z + lz * off - fz * 0.2);
      dummy.updateMatrix();
      postMesh.setMatrixAt(i * 2 + s, dummy.matrix);
    }
  }
  backMesh.instanceMatrix.needsUpdate = true;
  postMesh.instanceMatrix.needsUpdate = true;
  group.add(backMesh);
  group.add(postMesh);
  addInkHulls(group, tracker.cel);

  return {
    group,
    update(timeSec: number): void {
      // Punchy arcade strobe between full and ~75% brightness (no allocations)
      const p = 0.5 + 0.5 * Math.sin(timeSec * 5.5);
      const v = 0.76 + 0.24 * p * p;
      boardMat.color.setRGB(v, v, v);
    },
  };
}

/**
 * Helper to create a Boost Pad assembly with glowing neon side guide rails
 * so boost strips pop unmistakably ahead of the player.
 */
function createBoostPadMesh(
  padGeo: THREE.BufferGeometry,
  padMat: THREE.Material,
  railGeo: THREE.BufferGeometry,
  railMat: THREE.Material,
  halfPadW: number,
  cel: CelWorld
): THREE.Group {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(padGeo, padMat));
  const leftRail = new THREE.Mesh(railGeo, railMat);
  leftRail.position.set(-halfPadW, 0.07, 0);
  g.add(leftRail);
  const rightRail = new THREE.Mesh(railGeo, railMat);
  rightRail.position.set(halfPadW, 0.07, 0);
  g.add(rightRail);
  addInkHulls(g, cel);
  return g;
}

/**
 * Helper to create a Jump Ramp assembly with a glowing neon launch lip & side rails.
 */
function createRampMesh(
  rampGeo: THREE.BufferGeometry,
  rampMat: THREE.Material,
  lipGeo: THREE.BufferGeometry,
  lipMat: THREE.Material,
  rampHeight: number,
  rampLength: number,
  cel: CelWorld
): THREE.Group {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(rampGeo, rampMat));
  const lip = new THREE.Mesh(lipGeo, lipMat);
  lip.position.set(0, rampHeight + 0.05, rampLength * 0.5 - 0.08);
  g.add(lip);
  addInkHulls(g, cel);
  return g;
}

/**
 * Builds the complete 3D track scene from a TrackDef and CompiledTrack.
 */
export function buildTrackScene(
  track: TrackDef,
  compiled: CompiledTrack,
  _mirror: boolean
): SceneGeometryHandle {
  const tracker = new ResourceTracker(track.era);
  const cel = tracker.cel;
  const root = new THREE.Group();
  const samples = compiled.samples;
  const theme = track.theme;

  let minY = Infinity;
  let waterOffroadCount = 0;
  let lavaOffroadCount = 0;
  let hasWaterRoad = false;
  let hasLavaRoad = false;
  let hasConveyorRoad = false;
  let conveyorDirSum = 0;

  for (let i = 0; i < samples.length; i++) {
    const sm = samples[i];
    if (sm.y < minY) minY = sm.y;
    if (sm.offroadSurface === GroundType.Water || sm.offroadSurface === GroundType.ShallowWater) {
      waterOffroadCount++;
    } else if (sm.offroadSurface === GroundType.Lava) {
      lavaOffroadCount++;
    }
    if (sm.surface === GroundType.Water || sm.surface === GroundType.ShallowWater) {
      hasWaterRoad = true;
    }
    if (sm.surface === GroundType.Lava) {
      hasLavaRoad = true;
    }
    if (sm.surface === GroundType.Conveyor) {
      hasConveyorRoad = true;
      conveyorDirSum += sm.conveyorDir || 1;
    }
  }
  if (!Number.isFinite(minY)) minY = 0;

  // 1. Road Surface Ribbon
  const roadTex = tracker.trackTex(createRoadTexture(theme, track.era));
  const roadGeo = tracker.trackGeo(
    buildClosedRibbonGeometry(
      samples,
      (sm, _, out) => out.set(sm.x - sm.rx * sm.halfWidth, sm.y - sm.ry * sm.halfWidth, sm.z - sm.rz * sm.halfWidth),
      (sm, _, out) => out.set(sm.x + sm.rx * sm.halfWidth, sm.y + sm.ry * sm.halfWidth, sm.z + sm.rz * sm.halfWidth),
      20.0, // 128x256 era road tile spans ~20 m (10 m lane-dash cadence)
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
  // Slightly deeper asphalt + over-bright curbs: road / curb / shoulder read as three inked planes
  roadMat.color.setScalar(0.9);
  root.add(new THREE.Mesh(roadGeo, roadMat));

  // 2. Left & Right Raised Alternating Curbs
  const curbW = 1.35;
  const curbH = 0.16;
  const curbTex = tracker.trackTex(createCurbTexture(theme));
  const curbMat = tracker.trackMat(new THREE.MeshLambertMaterial({ map: curbTex }));
  curbMat.color.setScalar(1.16);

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

  // Curb bevel lip: shaded vertical face from road level up to the raised road-side curb edge
  const curbLipMat = tracker.trackMat(
    new THREE.MeshLambertMaterial({ map: curbTex, color: '#5c5c6a', side: THREE.DoubleSide })
  );
  for (const side of [-1, 1] as const) {
    const lipGeo = tracker.trackGeo(
      buildClosedRibbonGeometry(
        samples,
        (sm, _, out) => {
          const off = side * sm.halfWidth;
          out.set(sm.x + sm.rx * off, sm.y + sm.ry * off, sm.z + sm.rz * off);
        },
        (sm, _, out) => {
          const off = side * sm.halfWidth;
          out.set(sm.x + sm.rx * off + sm.nx * curbH, sm.y + sm.ry * off + sm.ny * curbH, sm.z + sm.rz * off + sm.nz * curbH);
        },
        4.5,
        undefined,
        (sm) => sm.surface === GroundType.Pitfall
      )
    );
    root.add(new THREE.Mesh(lipGeo, curbLipMat));
  }

  // Hand-inked contour lines hugging both curb edges (neon accent lines in the VR era)
  const edgeInkW = 0.2;
  const edgeInkMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({
      color: track.era === 'vr' ? theme.accentGlow : CEL_INK_HEX,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  for (const side of [-1, 1] as const) {
    // [inner offset, lift]: road-side line on the asphalt, outer line on the curb's far edge
    const lines: Array<[number, number]> = [
      [-edgeInkW, 0.014],
      [curbW - edgeInkW, curbH * 0.87 + 0.014],
    ];
    for (const [inner, lift] of lines) {
      const edgeGeo = tracker.trackGeo(
        buildClosedRibbonGeometry(
          samples,
          (sm, _, out) => {
            const off = side === -1 ? -(sm.halfWidth + inner + edgeInkW) : sm.halfWidth + inner;
            out.set(sm.x + sm.rx * off + sm.nx * lift, sm.y + sm.ry * off + sm.ny * lift, sm.z + sm.rz * off + sm.nz * lift);
          },
          (sm, _, out) => {
            const off = side === -1 ? -(sm.halfWidth + inner) : sm.halfWidth + inner + edgeInkW;
            out.set(sm.x + sm.rx * off + sm.nx * lift, sm.y + sm.ry * off + sm.ny * lift, sm.z + sm.rz * off + sm.nz * lift);
          },
          4.5,
          undefined,
          (sm) => sm.surface === GroundType.Pitfall
        )
      );
      root.add(new THREE.Mesh(edgeGeo, edgeInkMat));
    }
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
      addInkHulls(piers, cel);
    }
  }

  // 5. Inner Guardrails (wallLeft / wallRight) & Outer Boundary Walls — era-themed barrier skins:
  // vr neon-trimmed panels, super16 striped blocks, advance hazard rails, ultra64 armco + tyre stacks
  const railBarrierTex = tracker.trackTex(createBarrierTexture(theme, track.era, 'rail'));
  const boundaryBarrierTex = tracker.trackTex(createBarrierTexture(theme, track.era, 'boundary'));
  const makeBarrierMat = (map: THREE.Texture): THREE.Material =>
    tracker.trackMat(
      track.era === 'vr'
        ? new THREE.MeshBasicMaterial({ map })
        : new THREE.MeshLambertMaterial({ map })
    );
  const wallMat = makeBarrierMat(railBarrierTex);
  const boundaryWallMat = makeBarrierMat(boundaryBarrierTex);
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
          hasWallFn,
          3.2 // ~square texels on the 1.55 m rail face
        )
      );
      const wallMesh = new THREE.Mesh(wGeo, wallMat);
      root.add(wallMesh);
      addInkHulls(wallMesh, cel);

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
          outerFn,
          3.5
        )
      );
      const outerMesh = new THREE.Mesh(outerGeo, boundaryWallMat);
      root.add(outerMesh);
      addInkHulls(outerMesh, cel);
    }
  }

  // 6. Start / Finish Gantry Arch (live interactive countdown lights + chase bands + fluttering flags!)
  const gantry = buildStartGantry(track, compiled, tracker);
  root.add(gantry.group);

  // 7. Animated Boost Pads & Jump Ramps (with glowing neon edge guides & launch lips!)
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
  const boostRailGeo = tracker.trackGeo(new THREE.BoxGeometry(0.22, 0.14, 7.7));
  const boostRailMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({ color: '#00f5ff' })
  );

  let boostCooldown = 0;
  for (let i = 0; i < samples.length; i++) {
    if (boostCooldown > 0) {
      boostCooldown--;
      continue;
    }
    const sm = samples[i];
    if (sm.isBoostPad) {
      const pad = createBoostPadMesh(boostPadGeo, boostMat, boostRailGeo, boostRailMat, 2.24, cel);
      pad.position.set(sm.x + sm.nx * 0.06, sm.y + sm.ny * 0.06, sm.z + sm.nz * 0.06);
      setBasisFromSample(pad, sm);
      root.add(pad);
      boostCooldown = 5;
    }
  }

  const rampTex = tracker.trackTex(createRampTexture(theme));
  const rampMat = tracker.trackMat(new THREE.MeshLambertMaterial({ map: rampTex }));
  const rampGeo = tracker.trackGeo(createWedgeRampGeometry(5.2, 1.35, 7.2));
  const rampLipGeo = tracker.trackGeo(new THREE.BoxGeometry(5.32, 0.16, 0.24));
  const rampLipMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({ color: '#ffd93d' })
  );

  let rampCooldown = 0;
  for (let i = 0; i < samples.length; i++) {
    if (rampCooldown > 0) {
      rampCooldown--;
      continue;
    }
    const sm = samples[i];
    if (sm.isJumpRamp) {
      const ramp = createRampMesh(rampGeo, rampMat, rampLipGeo, rampLipMat, 1.35, 7.2, cel);
      ramp.position.set(sm.x, sm.y + 0.02, sm.z);
      setBasisFromSample(ramp, sm);
      root.add(ramp);
      rampCooldown = 6;
    }
  }

  for (const feat of track.features) {
    if (feat.kind === 'boostPad') {
      const pos = splinePointWorldPos(compiled, feat.s, feat.lateralNorm);
      const pad = createBoostPadMesh(boostPadGeo, boostMat, boostRailGeo, boostRailMat, 2.24, cel);
      pad.position.set(
        pos.x + pos.sample.nx * 0.065,
        pos.y + pos.sample.ny * 0.065,
        pos.z + pos.sample.nz * 0.065
      );
      setBasisFromSample(pad, pos.sample);
      root.add(pad);
    } else if (feat.kind === 'ramp') {
      const pos = splinePointWorldPos(compiled, feat.s, feat.lateralNorm);
      const ramp = createRampMesh(rampGeo, rampMat, rampLipGeo, rampLipMat, 1.35, 7.2, cel);
      ramp.position.set(pos.x, pos.y + 0.02, pos.z);
      setBasisFromSample(ramp, pos.sample);
      root.add(ramp);
    }
  }

  // 8. Animated Surface Ribbons (Water / Lava / Conveyor shimmer + Prism Color-Switch strips!)
  let waterOverlayTex: THREE.CanvasTexture | null = null;
  if (hasWaterRoad) {
    waterOverlayTex = tracker.trackTex(createSurfaceOverlayTexture('water'));
    const waterMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        map: waterOverlayTex,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    const waterGeo = tracker.trackGeo(
      buildClosedRibbonGeometry(
        samples,
        (sm, _, out) =>
          out.set(
            sm.x - sm.rx * (sm.halfWidth * 0.96) + sm.nx * 0.04,
            sm.y - sm.ry * (sm.halfWidth * 0.96) + sm.ny * 0.04,
            sm.z - sm.rz * (sm.halfWidth * 0.96) + sm.nz * 0.04
          ),
        (sm, _, out) =>
          out.set(
            sm.x + sm.rx * (sm.halfWidth * 0.96) + sm.nx * 0.04,
            sm.y + sm.ry * (sm.halfWidth * 0.96) + sm.ny * 0.04,
            sm.z + sm.rz * (sm.halfWidth * 0.96) + sm.nz * 0.04
          ),
        8.0,
        undefined,
        (sm) => sm.surface !== GroundType.Water && sm.surface !== GroundType.ShallowWater
      )
    );
    root.add(new THREE.Mesh(waterGeo, waterMat));
  }

  let lavaOverlayTex: THREE.CanvasTexture | null = null;
  let lavaOverlayMat: THREE.MeshBasicMaterial | null = null;
  if (hasLavaRoad) {
    lavaOverlayTex = tracker.trackTex(createSurfaceOverlayTexture('lava'));
    lavaOverlayMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        map: lavaOverlayTex,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    const lavaGeo = tracker.trackGeo(
      buildClosedRibbonGeometry(
        samples,
        (sm, _, out) =>
          out.set(
            sm.x - sm.rx * (sm.halfWidth * 0.96) + sm.nx * 0.04,
            sm.y - sm.ry * (sm.halfWidth * 0.96) + sm.ny * 0.04,
            sm.z - sm.rz * (sm.halfWidth * 0.96) + sm.nz * 0.04
          ),
        (sm, _, out) =>
          out.set(
            sm.x + sm.rx * (sm.halfWidth * 0.96) + sm.nx * 0.04,
            sm.y + sm.ry * (sm.halfWidth * 0.96) + sm.ny * 0.04,
            sm.z + sm.rz * (sm.halfWidth * 0.96) + sm.nz * 0.04
          ),
        8.0,
        undefined,
        (sm) => sm.surface !== GroundType.Lava
      )
    );
    root.add(new THREE.Mesh(lavaGeo, lavaOverlayMat));
  }

  let conveyorOverlayTex: THREE.CanvasTexture | null = null;
  const conveyorSign = conveyorDirSum >= 0 ? -1 : 1;
  if (hasConveyorRoad) {
    conveyorOverlayTex = tracker.trackTex(createSurfaceOverlayTexture('conveyor'));
    const convMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        map: conveyorOverlayTex,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      })
    );
    const convGeo = tracker.trackGeo(
      buildClosedRibbonGeometry(
        samples,
        (sm, _, out) =>
          out.set(
            sm.x - sm.rx * (sm.halfWidth * 0.90) + sm.nx * 0.045,
            sm.y - sm.ry * (sm.halfWidth * 0.90) + sm.ny * 0.045,
            sm.z - sm.rz * (sm.halfWidth * 0.90) + sm.nz * 0.045
          ),
        (sm, _, out) =>
          out.set(
            sm.x + sm.rx * (sm.halfWidth * 0.90) + sm.nx * 0.045,
            sm.y + sm.ry * (sm.halfWidth * 0.90) + sm.ny * 0.045,
            sm.z + sm.rz * (sm.halfWidth * 0.90) + sm.nz * 0.045
          ),
        6.5,
        undefined,
        (sm) => sm.surface !== GroundType.Conveyor
      )
    );
    root.add(new THREE.Mesh(convGeo, convMat));
  }

  const isWaterHeavyOffroad = waterOffroadCount > samples.length * 0.30;
  const isLavaHeavyOffroad = lavaOffroadCount > samples.length * 0.30;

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

  // 9. Living Animated Scenery Props
  const sceneryCtrl = buildSceneryProps(track, compiled, tracker);
  root.add(sceneryCtrl.group);

  // 10. Bold corner chevron arrow boards on the outside of sharp hairpins
  const cornerSigns = buildCornerArrowSigns(track, compiled, tracker, sceneryCtrl.footprints);
  root.add(cornerSigns.group);

  // Pre-allocated scratch colors for zero per-frame heap allocations!
  const prismTint = new THREE.Color();
  const railCyan = new THREE.Color('#00f5ff');
  const railLime = new THREE.Color('#6eff7a');
  const rampGold = new THREE.Color('#ffaa00');
  const rampHot = new THREE.Color('#fff59d');

  return {
    root,
    update(timeSec: number, colorSwitchPhase: number, state?: SimState): void {
      // Live Start/Finish gantry lights, chase bands & fluttering flags
      gantry.update(timeSec, state);

      // Punchy high-contrast fast forward-scrolling boost pad chevrons + glowing rails
      boostTex.offset.y = -(timeSec * 3.6) % 1;
      const guidePulse = 0.5 + 0.5 * Math.sin(timeSec * 7.5);
      boostRailMat.color.lerpColors(railCyan, railLime, guidePulse);
      rampLipMat.color.lerpColors(rampGold, rampHot, 0.5 + 0.5 * Math.sin(timeSec * 6.0));

      // Animated Water / Lava / Conveyor road & offroad surfaces
      if (waterOverlayTex) {
        waterOverlayTex.offset.x = Math.sin(timeSec * 1.3) * 0.14;
        waterOverlayTex.offset.y = (timeSec * 0.28) % 1;
      }
      if (lavaOverlayTex && lavaOverlayMat) {
        lavaOverlayTex.offset.x = Math.sin(timeSec * 0.8) * 0.08;
        lavaOverlayTex.offset.y = (timeSec * 0.14) % 1;
        lavaOverlayMat.opacity = 0.62 + 0.24 * (0.5 + 0.5 * Math.sin(timeSec * 4.0));
      }
      if (conveyorOverlayTex) {
        conveyorOverlayTex.offset.y = (conveyorSign * timeSec * 1.9) % 1;
      }
      if (isWaterHeavyOffroad) {
        offroadTex.offset.x = Math.sin(timeSec * 0.9) * 0.06;
        offroadTex.offset.y = (timeSec * 0.12) % 1;
        groundTex.offset.x = Math.sin(timeSec * 0.7) * 0.05;
        groundTex.offset.y = (timeSec * 0.10) % 1;
      } else if (isLavaHeavyOffroad) {
        offroadTex.offset.x = Math.sin(timeSec * 0.55) * 0.04;
        offroadTex.offset.y = (timeSec * 0.06) % 1;
        groundTex.offset.y = (timeSec * 0.04) % 1;
      }

      // Animate prism color-switching strips via state.colorSwitchPhase + pulse wave
      if (colorSwitchTex && colorSwitchMat) {
        colorSwitchTex.offset.y = (colorSwitchPhase * 0.42 + timeSec * 0.65) % 1;
        const hue = (((colorSwitchPhase * 0.18 + timeSec * 0.06) % 1) + 1) % 1;
        const light = 0.62 + 0.12 * Math.sin(timeSec * 5.2 + colorSwitchPhase * 2.0);
        prismTint.setHSL(hue, 0.90, light);
        colorSwitchMat.color.copy(prismTint);
        colorSwitchMat.opacity = 0.84 + 0.14 * (0.5 + 0.5 * Math.sin(timeSec * 6.0));
      }

      // Animate all living scenery props & strobe corner arrow boards
      sceneryCtrl.update(timeSec);
      cornerSigns.update(timeSec);
    },
    dispose(): void {
      disposeInstancedMeshes(root);
      tracker.disposeAll();
    },
  };
}

// ============================================================================
// BATTLE ARENA SCENE BUILDER (Ultra 3D, Super 16, and Cyber Cage Manifolds!)
// ============================================================================

export function buildArenaScene(arena: ArenaDef): SceneGeometryHandle {
  const tracker = new ResourceTracker(arena.era);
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

  // Center glowing holographic arena ring + breathing outer pulse halo!
  const centerRingGeo = tracker.trackGeo(new THREE.RingGeometry(hs * 0.14, hs * 0.18, 24));
  centerRingGeo.rotateX(-Math.PI / 2);
  const accentMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: theme.accentGlow }));
  const centerRing = new THREE.Mesh(centerRingGeo, accentMat);
  centerRing.position.y = 0.04;
  root.add(centerRing);

  const centerPulseGeo = tracker.trackGeo(new THREE.RingGeometry(hs * 0.185, hs * 0.225, 24));
  centerPulseGeo.rotateX(-Math.PI / 2);
  const centerPulseMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({
      color: theme.accentGlow,
      transparent: true,
      opacity: 0.6,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const centerPulseRing = new THREE.Mesh(centerPulseGeo, centerPulseMat);
  centerPulseRing.position.y = 0.05;
  root.add(centerPulseRing);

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

  // 4 Corner Towers with bobbing beacons & rotating glowing energy rings!
  const towerGeo = tracker.trackGeo(new THREE.BoxGeometry(3.2, 8.5, 3.2));
  const beaconGeo = tracker.trackGeo(new THREE.OctahedronGeometry(1.18, 0));
  const beaconRingGeo = tracker.trackGeo(new THREE.TorusGeometry(1.85, 0.12, 6, 20));
  const beaconRingMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({
      color: theme.wallAccent,
      transparent: true,
      opacity: 0.88,
    })
  );
  const beacons: Array<{ crystal: THREE.Mesh; ring: THREE.Mesh; baseY: number }> = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const tx = sx * (hs + 1.0);
      const tz = sz * (hs + 1.0);
      const tower = new THREE.Mesh(towerGeo, wallMat);
      tower.position.set(tx, 4.25, tz);
      root.add(tower);

      const crystal = new THREE.Mesh(beaconGeo, accentMat);
      crystal.position.set(tx, 9.9, tz);
      root.add(crystal);

      const ring = new THREE.Mesh(beaconRingGeo, beaconRingMat);
      ring.position.set(tx, 9.9, tz);
      root.add(ring);

      beacons.push({ crystal, ring, baseY: 9.9 });
    }
  }

  // 3. Arena Obstacles (Forts, Ramps with glowing launch lips, Boost Pads with neon edge strips)
  const boostTex = tracker.trackTex(createBoostPadTexture(arena.era));
  const boostMat = tracker.trackMat(new THREE.MeshBasicMaterial({ map: boostTex }));
  const boostEdgeMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#00f5ff' }));
  const rampTex = tracker.trackTex(createRampTexture(theme));
  const rampMat = tracker.trackMat(new THREE.MeshLambertMaterial({ map: rampTex }));
  const rampLipMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#ffd93d' }));

  for (const obs of arena.obstacles) {
    if (obs.isBoost) {
      const padGeo = tracker.trackGeo(new THREE.PlaneGeometry(obs.hw * 2, obs.hd * 2));
      padGeo.rotateX(-Math.PI / 2);
      const padY = Math.max(0.06, obs.y + obs.hh + 0.04);
      const pad = new THREE.Mesh(padGeo, boostMat);
      pad.position.set(obs.x, padY, obs.z);
      root.add(pad);

      // Luminous perimeter border rails around arena boost pad
      const borderXGeo = tracker.trackGeo(new THREE.BoxGeometry(obs.hw * 2 + 0.24, 0.14, 0.24));
      const borderZGeo = tracker.trackGeo(new THREE.BoxGeometry(0.24, 0.14, obs.hd * 2 + 0.24));
      for (const s of [-1, 1]) {
        const bx = new THREE.Mesh(borderXGeo, boostEdgeMat);
        bx.position.set(obs.x, padY + 0.05, obs.z + s * obs.hd);
        root.add(bx);
        const bz = new THREE.Mesh(borderZGeo, boostEdgeMat);
        bz.position.set(obs.x + s * obs.hw, padY + 0.05, obs.z);
        root.add(bz);
      }
    } else if (obs.isRamp) {
      const rampH = Math.max(1.2, obs.hh * 2);
      const wGeo = tracker.trackGeo(createWedgeRampGeometry(obs.hw * 2, rampH, obs.hd * 2));
      const ramp = new THREE.Mesh(wGeo, rampMat);
      const baseY = Math.max(0, obs.y - obs.hh);
      ramp.position.set(obs.x, baseY, obs.z);
      root.add(ramp);

      const lipGeo = tracker.trackGeo(new THREE.BoxGeometry(obs.hw * 2 + 0.14, 0.16, 0.22));
      const lip = new THREE.Mesh(lipGeo, rampLipMat);
      lip.position.set(obs.x, baseY + rampH + 0.04, obs.z + obs.hd - 0.08);
      root.add(lip);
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

  // 4. Pulsing Holographic Item Pad Floor Markers
  const padMarkGeo = tracker.trackGeo(new THREE.RingGeometry(1.0, 1.55, 8));
  padMarkGeo.rotateX(-Math.PI / 2);
  const padInnerGeo = tracker.trackGeo(new THREE.RingGeometry(0.45, 0.72, 8));
  padInnerGeo.rotateX(-Math.PI / 2);
  const padMarkMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({
      color: theme.accentGlow,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const padInnerMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({
      color: theme.wallAccent,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const padMarkers: Array<{ outer: THREE.Mesh; inner: THREE.Mesh }> = [];
  for (const padCoord of arena.itemPadCoords) {
    const outer = new THREE.Mesh(padMarkGeo, padMarkMat);
    outer.position.set(padCoord.x, padCoord.y + 0.04, padCoord.z);
    root.add(outer);

    const inner = new THREE.Mesh(padInnerGeo, padInnerMat);
    inner.position.set(padCoord.x, padCoord.y + 0.05, padCoord.z);
    root.add(inner);

    padMarkers.push({ outer, inner });
  }

  // 5. Cyber Cage Manifold Framing (sphere / cube / donut!) + counter-rotating inner accent ring!
  let cageMesh: THREE.Object3D | null = null;
  let innerCageRing: THREE.Object3D | null = null;
  let cageWireMat: THREE.MeshBasicMaterial | null = null;
  let innerCageMat: THREE.MeshBasicMaterial | null = null;

  if (arena.layoutKind === 'cageManifold') {
    cageWireMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: theme.accentGlow,
        wireframe: true,
        transparent: true,
        opacity: 0.38,
      })
    );
    innerCageMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: theme.wallAccent,
        wireframe: true,
        transparent: true,
        opacity: 0.30,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );

    if (arena.manifoldShape === 'sphere') {
      const domeGeo = tracker.trackGeo(new THREE.IcosahedronGeometry(hs * 1.48, 2));
      cageMesh = new THREE.Mesh(domeGeo, cageWireMat);
      cageMesh.position.y = hs * 0.28;
      root.add(cageMesh);

      const innerRingGeo = tracker.trackGeo(new THREE.TorusGeometry(hs * 1.24, hs * 0.08, 8, 32));
      innerCageRing = new THREE.Mesh(innerRingGeo, innerCageMat);
      innerCageRing.position.y = hs * 0.32;
      innerCageRing.rotation.x = Math.PI * 0.36;
      root.add(innerCageRing);
    } else if (arena.manifoldShape === 'cube') {
      const cubeGeo = tracker.trackGeo(new THREE.BoxGeometry(hs * 2.15, hs * 1.65, hs * 2.15, 6, 4, 6));
      cageMesh = new THREE.Mesh(cubeGeo, cageWireMat);
      cageMesh.position.y = hs * 0.72;
      root.add(cageMesh);

      const innerRingGeo = tracker.trackGeo(new THREE.TorusGeometry(hs * 1.18, hs * 0.075, 6, 24));
      innerRingGeo.rotateX(Math.PI / 2);
      innerCageRing = new THREE.Mesh(innerRingGeo, innerCageMat);
      innerCageRing.position.y = hs * 0.72;
      root.add(innerCageRing);
    } else if (arena.manifoldShape === 'donut') {
      const torusGeo = tracker.trackGeo(new THREE.TorusGeometry(hs * 1.15, hs * 0.36, 12, 28));
      torusGeo.rotateX(Math.PI / 2);
      cageMesh = new THREE.Mesh(torusGeo, cageWireMat);
      cageMesh.position.y = hs * 0.42;
      root.add(cageMesh);

      const innerTorusGeo = tracker.trackGeo(new THREE.TorusGeometry(hs * 1.15, hs * 0.21, 8, 24));
      innerTorusGeo.rotateX(Math.PI / 2);
      innerCageRing = new THREE.Mesh(innerTorusGeo, innerCageMat);
      innerCageRing.position.y = hs * 0.42;
      root.add(innerCageRing);
    }
  }

  // Hand-inked silhouettes on walls, towers, beacons, forts and ramps (floor decals,
  // holo rings and the wireframe cage are skipped automatically)
  addInkHulls(root, tracker.cel);

  // Pre-allocated scratch colors & base HSLs for zero per-frame heap allocations!
  const baseAccentHsl = { h: 0.5, s: 0.9, l: 0.55 };
  new THREE.Color(theme.accentGlow).getHSL(baseAccentHsl);
  const baseWallHsl = { h: 0.1, s: 0.9, l: 0.55 };
  new THREE.Color(theme.wallAccent).getHSL(baseWallHsl);
  const cShiftA = new THREE.Color();
  const cShiftB = new THREE.Color();
  const cBoostA = new THREE.Color('#00f5ff');
  const cBoostB = new THREE.Color('#5dff7a');
  const cRampA = new THREE.Color('#ffaa00');
  const cRampB = new THREE.Color('#fff59d');

  return {
    root,
    update(timeSec: number, _colorSwitchPhase = 0, _state?: SimState): void {
      // Fast punchy boost pad chevron scroll & neon edge pulse
      boostTex.offset.y = -(timeSec * 3.6) % 1;
      const pulseFast = 0.5 + 0.5 * Math.sin(timeSec * 6.8);
      boostEdgeMat.color.lerpColors(cBoostA, cBoostB, pulseFast);
      rampLipMat.color.lerpColors(cRampA, cRampB, 0.5 + 0.5 * Math.sin(timeSec * 5.6));

      // Pulsing holographic center ring
      const centerWave = 0.5 + 0.5 * Math.sin(timeSec * 3.2);
      centerRing.rotation.y = timeSec * 0.35;
      centerPulseRing.rotation.y = -timeSec * 0.55;
      centerPulseRing.scale.setScalar(0.95 + centerWave * 0.22);
      centerPulseMat.opacity = 0.28 + centerWave * 0.52;

      // Pulsing holographic item pad floor rings
      padMarkMat.opacity = 0.54 + 0.34 * (0.5 + 0.5 * Math.sin(timeSec * 4.0));
      padInnerMat.opacity = 0.44 + 0.42 * (0.5 + 0.5 * Math.cos(timeSec * 4.0));
      for (let i = 0; i < padMarkers.length; i++) {
        const pm = padMarkers[i];
        const w = Math.sin(timeSec * 3.6 + i * 0.85);
        pm.outer.scale.setScalar(1.0 + w * 0.11);
        pm.outer.rotation.y = timeSec * 0.8 + i * 0.4;
        pm.inner.scale.setScalar(1.0 - w * 0.14);
        pm.inner.rotation.y = -timeSec * 1.3 - i * 0.4;
      }

      // Corner tower beacons: lively vertical bob + rotating glowing energy rings!
      cShiftA.setHSL(
        (baseAccentHsl.h + Math.sin(timeSec * 0.9) * 0.04 + 1) % 1,
        Math.min(1, baseAccentHsl.s + 0.05),
        Math.min(0.82, baseAccentHsl.l + 0.08 * Math.sin(timeSec * 4.0))
      );
      accentMat.color.copy(cShiftA);
      for (let i = 0; i < beacons.length; i++) {
        const b = beacons[i];
        const bobY = b.baseY + Math.sin(timeSec * 2.8 + i * 1.57) * 0.58;
        b.crystal.position.y = bobY;
        b.crystal.rotation.y = timeSec * 2.4 + i;
        b.ring.position.y = bobY;
        b.ring.rotation.x = Math.PI * 0.34 + Math.sin(timeSec * 1.9 + i) * 0.32;
        b.ring.rotation.y = -timeSec * 2.1 + i * 0.9;
      }

      // Cyber Cage Manifold: smooth neon shimmer + counter-rotating inner accent ring!
      if (cageMesh && cageWireMat) {
        cageMesh.rotation.y = timeSec * 0.14;
        cShiftA.setHSL(
          (baseAccentHsl.h + Math.sin(timeSec * 0.55) * 0.09 + 1) % 1,
          Math.min(1, Math.max(0.75, baseAccentHsl.s)),
          0.54 + 0.10 * Math.sin(timeSec * 2.4)
        );
        cageWireMat.color.copy(cShiftA);
        cageWireMat.opacity = 0.30 + 0.16 * (0.5 + 0.5 * Math.sin(timeSec * 2.6));
      }
      if (innerCageRing && innerCageMat) {
        innerCageRing.rotation.y = -timeSec * 0.26;
        innerCageRing.rotation.z = Math.sin(timeSec * 0.7) * 0.18;
        cShiftB.setHSL(
          (baseWallHsl.h + Math.cos(timeSec * 0.65) * 0.10 + 1) % 1,
          Math.min(1, Math.max(0.78, baseWallHsl.s)),
          0.58 + 0.10 * Math.cos(timeSec * 2.8)
        );
        innerCageMat.color.copy(cShiftB);
        innerCageMat.opacity = 0.24 + 0.16 * (0.5 + 0.5 * Math.cos(timeSec * 3.1));
      }
    },
    dispose(): void {
      disposeInstancedMeshes(root);
      tracker.disposeAll();
    },
  };
}
