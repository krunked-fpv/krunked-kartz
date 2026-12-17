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
  type TrackTheme,
} from '../contracts/index.js';
import { CEL_INK_HEX, HERO_CEL_PALETTES } from './kartGlbLoader.js';
import {
  sampleSplineAtS,
  splinePointWorldPos,
  type CompiledTrack,
  type SplineSample,
} from '../contracts/splineMath.js';
import {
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
  /**
   * Shows (3D Arcade) or hides (2D Retro: the classic pixel sky carries the horizon)
   * the distant 3D vista landmarks. Visibility only: no GPU resources are created or freed.
   */
  setVistaStyle?: (painted: boolean) => void;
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
/** Extra air between barrier and tower (the scenery chase-camera buffer) so drifting chase cameras never clip the post. */
const GANTRY_CAMERA_MARGIN = 4.4;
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

// ============================================================================
// SPANNING STRUCTURES (arches / ring gates): strict chase-camera corridor clearance
// The chase camera trails 7.15 m behind the kart and swings to the outside of a
// drift, so anything standing inside the drivable corridor + camera buffer wipes
// across the lens. Legs therefore stand outside corridor + buffer on BOTH sides,
// rise vertically, and only close over the road above SPAN_CLEAR_HEIGHT_M.
// ============================================================================

/** Track length scanned on each side of a span anchor for the widest drivable corridor. */
const SPAN_SCAN_METRES = 10;
/** Stretch of track around the anchor that counts as "the road this span crosses". */
const SPAN_LOCAL_STRETCH_METRES = 40;
/** Extra lateral allowance per rad/m of bend (the camera swings outside), capped. */
const SPAN_CURVATURE_GAIN = 120;
const SPAN_CURVATURE_MAX_M = 4;
/** No part of a span may enter the corridor + camera buffer volume below this height (m). */
export const SPAN_CLEAR_HEIGHT_M = 9;

/** Along-track distance (metres, wrapped around the closed loop) between two samples. */
function loopDistanceMetres(compiled: CompiledTrack, a: SplineSample, b: SplineSample): number {
  let d = Math.abs(a.s - b.s);
  if (d > 0.5) d = 1 - d;
  return d * Math.max(1, compiled.totalLength);
}

/**
 * Half-width (metres from the centreline, symmetric) that a spanning structure must keep
 * completely clear below SPAN_CLEAR_HEIGHT_M: the widest drivable corridor (road + curb +
 * off-road shoulder, or road + guardrail) on either side within ±10 m of track around `sm`,
 * plus the chase-camera clearance buffer, plus an outside-swing allowance on bends.
 */
export function computeSpanClearHalfWidth(compiled: CompiledTrack, sm: SplineSample): number {
  const samples = compiled.samples;
  let corridor = Math.max(getDrivableCorridorHalfWidth(sm, -1), getDrivableCorridorHalfWidth(sm, 1));
  for (let i = 0; i < samples.length; i++) {
    const other = samples[i];
    if (loopDistanceMetres(compiled, sm, other) > SPAN_SCAN_METRES) continue;
    corridor = Math.max(
      corridor,
      getDrivableCorridorHalfWidth(other, -1),
      getDrivableCorridorHalfWidth(other, 1)
    );
  }
  const curvature = Math.abs(getTrackCurvatureAtIndex(compiled, sm.index));
  const swing = Math.min(SPAN_CURVATURE_MAX_M, curvature * SPAN_CURVATURE_GAIN);
  return corridor + SCENERY_CAMERA_CLEARANCE_BUFFER + swing;
}

/**
 * Lateral distance (metres, symmetric) from the centreline to the CENTRE of each leg of a
 * spanning structure at `sm`. `legRadius` is the leg's full horizontal half-extent
 * (tube + trim + glow shell), so the leg's inner surface sits on the clear half-width.
 */
export function computeSpanFootOffset(
  compiled: CompiledTrack,
  sm: SplineSample,
  legRadius: number
): number {
  return computeSpanClearHalfWidth(compiled, sm) + Math.max(0, legRadius);
}

/**
 * True when a span anchored at `sm` with leg centres at ±`footOffset` can be built: neither
 * leg, nor any point of the ground line between them, may stand inside the drivable corridor
 * (+ adjacent-track buffer) of ANOTHER part of the track (samples further than 40 m of track
 * length from the anchor). Unplaceable spans are skipped by the scene builder, never shrunk.
 */
export function isSpanPlaceable(
  compiled: CompiledTrack,
  sm: SplineSample,
  footOffset: number,
  legRadius: number
): boolean {
  const samples = compiled.samples;
  const hLen = Math.hypot(sm.rx, sm.rz) || 1;
  const ux = sm.rx / hLen;
  const uz = sm.rz / hLen;
  const steps = Math.max(2, Math.ceil((footOffset * 2) / 4));
  for (let i = 0; i < samples.length; i++) {
    const other = samples[i];
    if (loopDistanceMetres(compiled, sm, other) <= SPAN_LOCAL_STRETCH_METRES) continue;
    const maxDrivable = other.halfWidth + Math.max(4.5, other.offroadMargin);
    const minDist = maxDrivable + SCENERY_ADJACENT_TRACK_BUFFER + legRadius;
    const minDistSq = minDist * minDist;
    for (let k = 0; k <= steps; k++) {
      const lateral = -footOffset + (2 * footOffset * k) / steps;
      const wy = sm.y + sm.ry * lateral;
      if (Math.abs(wy - other.y) > 18) continue;
      const dx = sm.x + ux * lateral - other.x;
      const dz = sm.z + uz * lateral - other.z;
      if (dx * dx + dz * dz < minDistSq) return false;
    }
  }
  return true;
}

/** Arch tube radius (m) for a given leg-centre offset: wider spans get a sturdier hoop. */
export function getArchTubeRadius(footOffset: number): number {
  return Math.max(0.72, Math.min(1.25, footOffset * 0.045));
}
/** Full horizontal half-extent of an arch leg (tube + additive glow shell). */
export function getArchLegRadius(tubeRadius: number): number {
  return tubeRadius * ARCH_GLOW_GROW;
}
const ARCH_GLOW_GROW = 1.55;
/** Arch footing buried below the road so legs stay grounded on banked / raised roads (m). */
const ARCH_FOOTING_M = 6;

/**
 * "∩" arch centreline in the span's local frame (+X = track left, +Y = up): two dead-vertical
 * legs from the buried footing up to `legTop`, closed by a half-ellipse rising `capRise`.
 * Vertical legs mean the hoop never leans into the camera corridor below `legTop`.
 */
class ArchSpanCurve extends THREE.Curve<THREE.Vector3> {
  private readonly legLen: number;
  private readonly capLen: number;

  constructor(
    private readonly footOffset: number,
    private readonly legTop: number,
    private readonly capRise: number,
    private readonly zOffset = 0
  ) {
    super();
    this.legLen = legTop + ARCH_FOOTING_M;
    // Ramanujan half-perimeter of the cap ellipse
    const a = footOffset;
    const b = capRise;
    this.capLen = 0.5 * Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
  }

  override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const total = this.legLen * 2 + this.capLen;
    const d = Math.max(0, Math.min(1, t)) * total;
    if (d <= this.legLen) {
      return target.set(this.footOffset, -ARCH_FOOTING_M + d, this.zOffset);
    }
    if (d >= this.legLen + this.capLen) {
      const down = d - this.legLen - this.capLen;
      return target.set(-this.footOffset, this.legTop - down, this.zOffset);
    }
    const ang = ((d - this.legLen) / this.capLen) * Math.PI;
    return target.set(
      Math.cos(ang) * this.footOffset,
      this.legTop + Math.sin(ang) * this.capRise,
      this.zOffset
    );
  }
}

// Ring gate proportions in hoop-local units (scaled per gate). The spinner + its nodes hug
// the hoop so the innermost moving part defines the clear radius.
const RING_GATE_HOOP_R = 9.5;
const RING_GATE_HOOP_TUBE = 0.6;
const RING_GATE_GLOW_TUBE = 0.95;
const RING_GATE_SPIN_R = 8.55;
const RING_GATE_SPIN_TUBE = 0.2;
const RING_GATE_NODE_R = 0.5;
/** Innermost local radius any ring-gate part reaches. */
const RING_GATE_CLEAR_R = RING_GATE_SPIN_R - RING_GATE_NODE_R;
/** Hoop centre height above the road (m): mid-way through the protected 0..9 m band. */
const RING_GATE_CENTER_Y = SPAN_CLEAR_HEIGHT_M * 0.5;
/** Vertical bob amplitude (m) of the hovering hoop. */
const RING_GATE_BOB_M = 0.42;

/**
 * Uniform scale for a ring gate so that every part of the (bobbing) hoop and its spinner
 * stays outside `clearHalfWidth` everywhere between the road surface and SPAN_CLEAR_HEIGHT_M.
 */
export function computeRingGateScale(clearHalfWidth: number): number {
  const halfBand = SPAN_CLEAR_HEIGHT_M * 0.5 + RING_GATE_BOB_M;
  return Math.hypot(clearHalfWidth, halfBand) / RING_GATE_CLEAR_R;
}

/** Lateral distance from the centreline at which a ring gate scaled by `scale` meets the road plane. */
export function getRingGateFootOffset(scale: number): number {
  const r = RING_GATE_HOOP_R * scale;
  return Math.sqrt(Math.max(0, r * r - RING_GATE_CENTER_Y * RING_GATE_CENTER_Y));
}
/** Full horizontal half-extent of a ring gate's hoop tube (incl. glow shell) at `scale`. */
export function getRingGateLegRadius(scale: number): number {
  return RING_GATE_GLOW_TUBE * scale;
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
    if (sc.kind === 'arch' || sc.kind === 'ringGate') {
      // Spans keep the whole drivable corridor + chase-camera buffer clear; one whose legs
      // (or deck line) would land on another stretch of track is not built at all.
      const clear = computeSpanClearHalfWidth(compiled, placed.sample);
      let foot: number;
      let legR: number;
      if (sc.kind === 'arch') {
        legR = getArchLegRadius(getArchTubeRadius(clear));
        foot = clear + legR;
      } else {
        const gateScale = computeRingGateScale(clear);
        legR = getRingGateLegRadius(gateScale);
        foot = getRingGateFootOffset(gateScale);
      }
      if (!isSpanPlaceable(compiled, placed.sample, foot, legR)) continue;
    }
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
    // Cap + glow shell stay inside getSceneryHorizontalRadius('pillar') (2.1 m): 2.6 m box
    // => 1.84 m half-diagonal, glow shell x1.12 => 2.06 m
    const capGeo = tracker.trackGeo(new THREE.BoxGeometry(2.6, 0.9, 2.6));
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
    const capGlowMat = addGlowShell(capMesh, capGeo, 1.12, 0.34);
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
      archGridTex.wrapS = THREE.RepeatWrapping;
      archGridTex.repeat.set(14, 1);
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
      // Legs stand outside the drivable corridor + chase-camera buffer on both sides and rise
      // dead vertical to SPAN_CLEAR_HEIGHT_M before the cap closes over the road.
      const clear = computeSpanClearHalfWidth(compiled, it.sm);
      const tubeR = getArchTubeRadius(clear);
      const foot = clear + getArchLegRadius(tubeR);
      const capRise = Math.max(5.0, Math.min(11, foot * 0.3));
      const tubular = 32;
      const hoopCurve = new ArchSpanCurve(foot, SPAN_CLEAR_HEIGHT_M, capRise);
      const archGeo = tracker.trackGeo(new THREE.TubeGeometry(hoopCurve, tubular, tubeR, 6, false));
      const archMesh = new THREE.Mesh(archGeo, archMat);
      archMesh.position.set(it.sm.x, it.sm.y, it.sm.z);
      setBasisFromSample(archMesh, it.sm);
      group.add(archMesh);

      // Neon piping on both faces of the hoop + one soft additive halo around it
      for (const face of [-1, 1]) {
        const trimCurve = new ArchSpanCurve(foot, SPAN_CLEAR_HEIGHT_M, capRise, face * tubeR * 0.92);
        const trimGeo = tracker.trackGeo(new THREE.TubeGeometry(trimCurve, tubular, tubeR * 0.24, 4, false));
        const trimMesh = new THREE.Mesh(trimGeo, archNeonMat);
        trimMesh.position.copy(archMesh.position);
        trimMesh.quaternion.copy(archMesh.quaternion);
        trimMesh.userData.noInk = true;
        group.add(trimMesh);
      }
      const glowGeo = tracker.trackGeo(
        new THREE.TubeGeometry(hoopCurve, tubular, tubeR * ARCH_GLOW_GROW, 5, false)
      );
      const glowMesh = new THREE.Mesh(glowGeo, archGlowMat);
      glowMesh.position.copy(archMesh.position);
      glowMesh.quaternion.copy(archMesh.quaternion);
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
    const rgGeo = tracker.trackGeo(
      new THREE.TorusGeometry(RING_GATE_HOOP_R, RING_GATE_HOOP_TUBE, 7, 32)
    );
    const rgMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: track.theme.accentGlow }));
    const innerGeo = tracker.trackGeo(
      new THREE.TorusGeometry(RING_GATE_SPIN_R, RING_GATE_SPIN_TUBE, 5, 32)
    );
    const nodeGeo = tracker.trackGeo(new THREE.OctahedronGeometry(RING_GATE_NODE_R, 0));
    const innerMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.88,
      })
    );
    const rgGlowGeo = tracker.trackGeo(
      new THREE.TorusGeometry(RING_GATE_HOOP_R, RING_GATE_GLOW_TUBE, 6, 32)
    );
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
      // Sized from the chase-camera corridor: hoop, spinner and nodes all stay outside the
      // drivable corridor + camera buffer everywhere below SPAN_CLEAR_HEIGHT_M.
      const gateScale = computeRingGateScale(computeSpanClearHalfWidth(compiled, it.sm));
      const holder = new THREE.Group();
      const baseY = it.sm.y + RING_GATE_CENTER_Y;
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
        node.position.set(Math.cos(ang) * RING_GATE_SPIN_R, Math.sin(ang) * RING_GATE_SPIN_R, 0);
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
        g.holder.position.y = g.baseY + Math.sin(timeSec * 1.8 + g.phase) * RING_GATE_BOB_M;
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

// ============================================================================
// LUSH WORLDS: shared paint / flutter helpers (deterministic, tracker-owned)
// ============================================================================

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Deterministic 0..1 hash (never Math.random: a scene must rebuild identically). */
function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/** Small stable seed from an id string (FNV-1a folded to 0..99999). */
function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 100000;
}

interface PaintCanvas {
  canvas: HTMLCanvasElement;
  /** Null under headless / stub documents: callers must skip painting, never throw. */
  ctx: CanvasRenderingContext2D | null;
}

function createPaintCanvas(w: number, h: number): PaintCanvas {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  return { canvas, ctx };
}

/** Smooth (linear + mipmapped + anisotropic) sRGB canvas texture for large painted surfaces. */
function finishPaintTexture(canvas: HTMLCanvasElement, repeat: boolean, anisotropy = 8): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Crisp nearest-filtered sRGB canvas texture (matches the pixel-art curb / barrier skins). */
function finishPixelTexture(canvas: HTMLCanvasElement, repeat: boolean): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Kart / world ink colour as a CSS string for canvas painting. */
const CEL_INK_CSS = `#${new THREE.Color(CEL_INK_HEX).getHexString()}`;

const PAINT_MIX_A = new THREE.Color();
const PAINT_MIX_B = new THREE.Color();

/** CSS colour string for `a` blended toward `b` by `t`, with an optional alpha. */
function paintMix(a: string, b: string, t: number, alpha = 1): string {
  const hex = PAINT_MIX_A.set(a).lerp(PAINT_MIX_B.set(b), clamp01(t)).getHex();
  return `rgba(${(hex >> 16) & 255},${(hex >> 8) & 255},${hex & 255},${alpha})`;
}

function paintAlpha(color: string, alpha: number): string {
  return paintMix(color, color, 0, alpha);
}

function paintRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rr = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

/** Greyscale festival flag (tinted per instance): hoist sleeve, lower band, roundel. */
function createPennantFlagTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = createPaintCanvas(64, 40);
  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 64, 40);
    ctx.fillStyle = '#bdbdbd';
    ctx.fillRect(0, 27, 64, 13);
    ctx.fillStyle = '#7d7d7d';
    ctx.fillRect(0, 24, 64, 3);
    ctx.fillRect(0, 0, 64, 2);
    ctx.fillRect(0, 38, 64, 2);
    ctx.fillStyle = '#dcdcdc';
    ctx.fillRect(0, 0, 5, 40);
    ctx.fillStyle = '#8a8a8a';
    ctx.beginPath();
    ctx.arc(34, 12, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(34, 12, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  return finishPixelTexture(canvas, false);
}

/** Unit flag hanging from its hoist edge (x = 0..1), with a baked ripple toward the fly end. */
function createFlagGeometry(): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(1, 1, 5, 1);
  geo.translate(0.5, 0, 0);
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    p.setZ(i, Math.sin(x * Math.PI * 2.2) * 0.1 * x);
  }
  p.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/** Unit bunting pennant: 1 m wide at the string (y = 0), point hanging down to y = -1. */
function createPennantGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0, -1, 0, 0.5, 0, 0]), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 1, 0.5, 0, 1, 1]), 2));
  return geo;
}

interface FlutterItem {
  x: number;
  y: number;
  z: number;
  yaw: number;
  sx: number;
  sy: number;
  phase: number;
  color: string;
}

interface FlutterMesh {
  mesh: THREE.InstancedMesh;
  update: (timeSec: number) => void;
}

/**
 * Instanced flags (swing about the pole) or pennants (swing about their string) with a cheap
 * per-instance flutter: rest poses live in one Float32Array, so update() allocates nothing.
 */
function buildFlutterMesh(
  items: readonly FlutterItem[],
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  mode: 'flag' | 'pennant'
): FlutterMesh | null {
  const count = items.length;
  if (count === 0) return null;
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.userData.noInk = true;
  const data = new Float32Array(count * 7);
  const scratch = new THREE.Object3D();
  scratch.rotation.order = 'YXZ';
  const tint = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const it = items[i];
    const o = i * 7;
    data[o] = it.x;
    data[o + 1] = it.y;
    data[o + 2] = it.z;
    data[o + 3] = it.yaw;
    data[o + 4] = it.sx;
    data[o + 5] = it.sy;
    data[o + 6] = it.phase;
    mesh.setColorAt(i, tint.set(it.color));
  }
  const isFlag = mode === 'flag';
  const apply = (timeSec: number): void => {
    for (let i = 0; i < count; i++) {
      const o = i * 7;
      const ph = data[o + 6];
      scratch.position.set(data[o], data[o + 1], data[o + 2]);
      if (isFlag) {
        const swing = Math.sin(timeSec * 2.9 + ph) * 0.3 + Math.sin(timeSec * 6.7 + ph * 1.7) * 0.09;
        scratch.rotation.set(0, data[o + 3] + swing, Math.sin(timeSec * 2.1 + ph) * 0.06);
        scratch.scale.set(data[o + 4] * (0.92 + 0.08 * Math.cos(timeSec * 5.6 + ph)), data[o + 5], 1);
      } else {
        scratch.rotation.set(Math.sin(timeSec * 2.7 + ph) * 0.45, data[o + 3], 0);
        scratch.scale.set(data[o + 4], data[o + 5], 1);
      }
      scratch.updateMatrix();
      mesh.setMatrixAt(i, scratch.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  apply(0);
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return { mesh, update: apply };
}

/** Rescales a 1-segment BoxGeometry's per-face UVs so one texture tile spans `tile` metres. */
function scaleBoxFaceUvs(geo: THREE.BoxGeometry, w: number, h: number, d: number, tile: number): void {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  // BoxGeometry face order: +x, -x (depth x height), +y, -y (width x depth), +z, -z (width x height)
  const spans: ReadonlyArray<readonly [number, number]> = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      if (i >= uv.count) return;
      uv.setXY(i, (uv.getX(i) * spans[f][0]) / tile, (uv.getY(i) * spans[f][1]) / tile);
    }
  }
  uv.needsUpdate = true;
}

// ============================================================================
// DISTANT 3D VISTA RING (3D Arcade look only: hidden by setVistaStyle(false))
// Two unfogged landmark layers far outside the playable scene, with the
// atmospheric haze baked into their colours (near ~25 %, far ~55 % toward the
// sky horizon) so they sit in the painted sky instead of popping out of the fog.
// ============================================================================

/** Minimum gap (m) between anything a scene builds near the road and the first vista landmark. */
export const VISTA_CLEARANCE_M = 150;

export interface VistaExtent {
  cx: number;
  cz: number;
  /** Farthest horizontal reach (m) from (cx, cz) of the road + shoulder skirt. */
  radius: number;
}

/** Horizontal centroid and outer reach (road + off-road shoulder skirt) of a compiled track. */
export function computeTrackVistaExtent(compiled: CompiledTrack): VistaExtent {
  const samples = compiled.samples;
  const n = samples.length;
  if (n === 0) return { cx: 0, cz: 0, radius: 0 };
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < n; i++) {
    cx += samples[i].x;
    cz += samples[i].z;
  }
  cx /= n;
  cz /= n;
  let radius = 0;
  for (let i = 0; i < n; i++) {
    const sm = samples[i];
    const reach = Math.hypot(sm.x - cx, sm.z - cz) + sm.halfWidth + Math.max(sm.offroadMargin, 14) + 22;
    if (reach > radius) radius = reach;
  }
  return { cx, cz, radius };
}

export interface VistaRingRadii {
  /** No landmark geometry may come closer to the scene centre than this. */
  clearRadius: number;
  nearMin: number;
  nearMax: number;
  farMin: number;
  farMax: number;
}

/** Landmark layer radii (m from the scene centre) for a scene whose content reaches `extentRadius`. */
export function computeVistaRingRadii(extentRadius: number): VistaRingRadii {
  const e = Math.max(0, extentRadius);
  return {
    clearRadius: e + VISTA_CLEARANCE_M,
    nearMin: e + 220,
    nearMax: e + 300,
    farMin: e + 380,
    farMax: e + 480,
  };
}

const VISTA_SUN = new THREE.Vector3(0.42, 0.8, 0.43).normalize();
const VISTA_NEAR_HAZE = 0.25;
const VISTA_FAR_HAZE = 0.55;
/** Landmark feet melt into the fogged ground over this many metres. */
const VISTA_BASE_MELT_M = 18;

type VistaPaint = (x: number, y: number, z: number, ny: number, out: THREE.Color) => void;

/** Accumulates flat-coloured triangles (pre-shaded, pre-hazed) into one vertex-coloured geometry. */
class VistaBatch {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  private readonly va = new THREE.Vector3();
  private readonly vb = new THREE.Vector3();
  private readonly vc = new THREE.Vector3();
  private readonly e1 = new THREE.Vector3();
  private readonly e2 = new THREE.Vector3();
  private readonly base = new THREE.Color();
  private readonly tint = new THREE.Color();

  constructor(
    private readonly hazeColor: THREE.Color,
    private readonly groundFogColor: THREE.Color,
    private readonly shadeColor: THREE.Color
  ) {}

  get triangleCount(): number {
    return this.positions.length / 9;
  }

  private pushVertex(x: number, y: number, z: number, color: THREE.Color, haze: number, melt: boolean): void {
    this.tint.copy(color).lerp(this.hazeColor, clamp01(haze));
    if (melt) {
      const k = clamp01(1 - y / VISTA_BASE_MELT_M);
      if (k > 0) this.tint.lerp(this.groundFogColor, k * 0.55);
    }
    this.positions.push(x, y, z);
    this.colors.push(this.tint.r, this.tint.g, this.tint.b);
  }

  /** One triangle with an explicit base colour. */
  tri(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    color: THREE.Color,
    haze: number,
    melt = true
  ): void {
    this.pushVertex(ax, ay, az, color, haze, melt);
    this.pushVertex(bx, by, bz, color, haze, melt);
    this.pushVertex(cx, cy, cz, color, haze, melt);
  }

  /**
   * Bakes `geo` under `matrix` as flat faces. `paint` picks each face's base colour from its
   * centroid + normal.y; lit faces keep it, shaded faces step down in two cel bands toward the
   * cool shade colour (unless `unlit`).
   */
  add(
    geo: THREE.BufferGeometry,
    matrix: THREE.Matrix4,
    haze: number,
    paint: VistaPaint,
    unlit = false,
    melt = true
  ): void {
    const src = geo.index ? geo.toNonIndexed() : geo;
    const p = src.getAttribute('position');
    const { va, vb, vc, e1, e2, base } = this;
    for (let i = 0; i + 2 < p.count; i += 3) {
      va.fromBufferAttribute(p, i).applyMatrix4(matrix);
      vb.fromBufferAttribute(p, i + 1).applyMatrix4(matrix);
      vc.fromBufferAttribute(p, i + 2).applyMatrix4(matrix);
      e1.subVectors(vb, va);
      e2.subVectors(vc, va);
      e1.cross(e2);
      const len = e1.length();
      if (len < 1e-9) continue;
      e1.multiplyScalar(1 / len);
      paint((va.x + vb.x + vc.x) / 3, (va.y + vb.y + vc.y) / 3, (va.z + vb.z + vc.z) / 3, e1.y, base);
      if (!unlit) {
        const lit = e1.dot(VISTA_SUN);
        const band = lit > 0.3 ? 1 : lit > -0.15 ? 0.82 : 0.64;
        if (band < 1) base.multiplyScalar(band).lerp(this.shadeColor, (1 - band) * 0.55);
      }
      this.tri(va.x, va.y, va.z, vb.x, vb.y, vb.z, vc.x, vc.y, vc.z, base, haze, melt);
    }
    if (src !== geo) src.dispose();
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.positions), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.colors), 3));
    geo.computeBoundingSphere();
    return geo;
  }
}

/** Deterministically roughens a unit landmark primitive (coincident vertices move together). */
function jitterVistaGeometry(geo: THREE.BufferGeometry, seed: number, radial: number, vertical: number): void {
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const key = Math.round(x * 40) * 3.1 + Math.round(y * 40) * 17.7 + Math.round(z * 40) * 71.3 + seed;
    const k = 1 + (hash01(key) - 0.5) * 2 * radial;
    p.setXYZ(i, x * k, y + (hash01(key * 1.7 + 9.1) - 0.5) * 2 * vertical * (y > 0.02 ? 1 : 0), z * k);
  }
  p.needsUpdate = true;
}

/** Megacity facade tile: dark curtain wall with a deterministic scatter of lit neon windows. */
function createCityWindowTexture(theme: TrackTheme): THREE.CanvasTexture {
  const S = 64;
  const { canvas, ctx } = createPaintCanvas(S, S);
  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#06031a';
    ctx.fillRect(0, 0, S, S);
    const lit = [theme.accentGlow, theme.wallAccent, '#ffe9a8', theme.curbA, '#ffffff'];
    for (let cy = 0; cy < 8; cy++) {
      for (let cx = 0; cx < 8; cx++) {
        const h = hash01(cx * 7.3 + cy * 13.1 + 5.5);
        ctx.fillStyle = h < 0.46 ? lit[Math.floor(h * 97) % lit.length] : '#150b3a';
        ctx.fillRect(cx * 8 + 2, cy * 8 + 2, 5, 4);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

interface VistaRingOptions {
  era: EraId;
  theme: TrackTheme;
  tracker: ResourceTracker;
  /** Scene centre (world XZ) and the reach of its near content. */
  cx: number;
  cz: number;
  extentRadius: number;
  /** World height of the far ground the landmarks stand on. */
  baseY: number;
  seed: number;
  /** Landmark height multiplier (arenas look over stadium stands, so theirs are taller). */
  heightMul: number;
}

interface VistaRing {
  group: THREE.Group;
  update: (timeSec: number) => void;
}

/**
 * Builds the distant 3D landmark ring shared by tracks and battle arenas:
 *  - ultra64: snow-capped alpine peaks, green foothills, a coastal bay (sea plane, chalk
 *    headlands, islands, lighthouse) and a stadium bowl silhouette with floodlight masts
 *  - super16: big rounded two-tone hills in two depth layers + puffy cloud banks
 *  - advance: banded mesas / buttes and fortress towers with curtain walls
 *  - vr: megacity skyline (window-grid towers, neon caps, spires) + floating wire pyramids
 * Bright-sky eras also get slowly drifting puffy 3D clouds. Everything is unfogged, unlit
 * (shading + haze baked per face) and merged: 2-4 draw calls for the whole horizon.
 */
function buildVistaRing(o: VistaRingOptions): VistaRing {
  const { era, theme, tracker } = o;
  const group = new THREE.Group();
  group.name = 'vista-ring';
  group.position.set(o.cx, o.baseY, o.cz);

  const radii = computeVistaRingRadii(o.extentRadius);
  const hm = o.heightMul;
  const horizon = new THREE.Color(theme.skyHorizon);
  const skyTop = new THREE.Color(theme.skyTop);
  const groundFog = new THREE.Color(theme.fogColor);
  const ground = new THREE.Color(theme.offroadColor);
  const white = new THREE.Color('#ffffff');
  const shade = skyTop.clone().lerp(horizon, 0.35).multiplyScalar(0.72);
  const batch = new VistaBatch(horizon, groundFog, shade);
  const cloudBatch = new VistaBatch(horizon, groundFog, shade);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const yAxis = new THREE.Vector3(0, 1, 0);
  let salt = o.seed * 0.731 + 11.3;
  const rnd = (): number => hash01((salt += 1.618));
  const xf = (angle: number, dist: number, y: number, sx: number, sy: number, sz: number, yaw: number): void => {
    pos.set(Math.sin(angle) * dist, y, Math.cos(angle) * dist);
    q.setFromAxisAngle(yAxis, yaw);
    scl.set(sx, sy, sz);
    m.compose(pos, q, scl);
  };
  /** Pushes a landmark centre outward until its whole footprint clears the scene. */
  const safeDist = (dist: number, footprint: number): number => Math.max(dist, radii.clearRadius + footprint);
  const mixed = (a: THREE.Color | string, b: THREE.Color | string, t: number): THREE.Color =>
    new THREE.Color(a).lerp(new THREE.Color(b), t);

  // Shared unit primitives (CPU-side only: baked into the batches, then released)
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  unitBox.translate(0, 0.5, 0);
  const unitPuff = new THREE.IcosahedronGeometry(1, 1);
  const temps: THREE.BufferGeometry[] = [unitBox, unitPuff];

  const addBox = (
    angle: number,
    dist: number,
    y: number,
    sx: number,
    sy: number,
    sz: number,
    yaw: number,
    color: THREE.Color,
    haze: number,
    unlit = false
  ): void => {
    xf(angle, dist, y, sx, sy, sz, yaw);
    batch.add(unitBox, m, haze, (_x, _y, _z, _ny, out) => out.copy(color), unlit, !unlit);
  };

  const addPeak = (
    angle: number,
    dist: number,
    radius: number,
    height: number,
    haze: number,
    rock: THREE.Color,
    snow: THREE.Color | null,
    foot: THREE.Color | null
  ): void => {
    const geo = new THREE.ConeGeometry(1, 1, 7, 4, true);
    geo.translate(0, 0.5, 0);
    jitterVistaGeometry(geo, (salt += 7.31), 0.24, 0.05);
    xf(angle, safeDist(dist, radius * 1.25), -4, radius, height, radius, rnd() * 6.283);
    const snowLine = 0.52 + rnd() * 0.12;
    batch.add(geo, m, haze, (x, y, z, _ny, out) => {
      const t = (y + 4) / height;
      const jag = (hash01(Math.round(x * 0.31) * 3.7 + Math.round(z * 0.29) * 9.1) - 0.5) * 0.2;
      if (snow && t > snowLine + jag) out.copy(snow);
      else if (foot && t < 0.22 + jag) out.copy(foot);
      else out.copy(rock);
    });
    geo.dispose();
  };

  const addHill = (
    angle: number,
    dist: number,
    rx: number,
    height: number,
    haze: number,
    top: THREE.Color,
    bottom: THREE.Color
  ): void => {
    const geo = new THREE.SphereGeometry(1, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2);
    xf(angle, safeDist(dist, rx * 1.15), -3, rx, height, rx * (0.8 + rnd() * 0.3), rnd() * 6.283);
    const split = 0.42 + rnd() * 0.16;
    batch.add(geo, m, haze, (_x, y, _z, _ny, out) => {
      const t = (y + 3) / height;
      out.copy(t > split ? top : bottom);
      if (t > 0.82) out.lerp(white, 0.14);
    });
    geo.dispose();
  };

  const addMesa = (
    angle: number,
    dist: number,
    radius: number,
    height: number,
    haze: number,
    strata: readonly THREE.Color[],
    cap: THREE.Color
  ): void => {
    const geo = new THREE.CylinderGeometry(0.8, 1, 1, 9, 4, false);
    geo.translate(0, 0.5, 0);
    jitterVistaGeometry(geo, (salt += 3.7), 0.13, 0);
    const stretch = 0.75 + rnd() * 0.5;
    const yaw = rnd() * 6.283;
    const d = safeDist(dist, radius * 1.9);
    xf(angle, d, -3, radius, height, radius * stretch, yaw);
    const bands = 5 + Math.floor(rnd() * 2);
    batch.add(geo, m, haze, (_x, y, _z, ny, out) => {
      if (ny > 0.8) {
        out.copy(cap);
        return;
      }
      const band = Math.floor(clamp01((y + 3) / height) * bands * 0.999);
      out.copy(strata[band % strata.length]);
    });
    geo.dispose();
    // Talus skirt fanning out of the cliff foot
    const skirt = new THREE.CylinderGeometry(1.02, 1.7, 1, 9, 1, true);
    skirt.translate(0, 0.5, 0);
    jitterVistaGeometry(skirt, (salt += 2.9), 0.1, 0);
    xf(angle, d, -3, radius, height * 0.3, radius * stretch, yaw);
    batch.add(skirt, m, haze, (_x, _y, _z, _ny, out) => out.copy(strata[0]).multiplyScalar(0.82));
    skirt.dispose();
  };

  const addFortTower = (
    angle: number,
    dist: number,
    radius: number,
    height: number,
    haze: number,
    stone: THREE.Color,
    roof: THREE.Color
  ): void => {
    const d = safeDist(dist, radius * 1.4);
    const body = new THREE.CylinderGeometry(0.9, 1, 1, 8, 1, false);
    body.translate(0, 0.5, 0);
    xf(angle, d, -3, radius, height, radius, 0);
    batch.add(body, m, haze, (_x, _y, _z, _ny, out) => out.copy(stone));
    body.dispose();
    const crown = new THREE.CylinderGeometry(1.25, 1.25, 1, 8, 1, false);
    crown.translate(0, 0.5, 0);
    xf(angle, d, height - 3, radius, height * 0.1, radius, 0);
    batch.add(crown, m, haze, (_x, _y, _z, _ny, out) => out.copy(stone).multiplyScalar(0.86));
    crown.dispose();
    const cone = new THREE.ConeGeometry(1.32, 1, 8, 1, true);
    cone.translate(0, 0.5, 0);
    xf(angle, d, height * 1.1 - 3, radius, height * 0.42, radius, 0);
    batch.add(cone, m, haze, (_x, _y, _z, _ny, out) => out.copy(roof));
    cone.dispose();
  };

  const addCloud = (
    target: VistaBatch,
    angle: number,
    dist: number,
    y: number,
    size: number,
    haze: number,
    top: THREE.Color,
    under: THREE.Color
  ): void => {
    const puffs = 5 + Math.floor(rnd() * 3);
    const cx = Math.sin(angle) * dist;
    const cz = Math.cos(angle) * dist;
    const tx = Math.cos(angle);
    const tz = -Math.sin(angle);
    for (let k = 0; k < puffs; k++) {
      const u = puffs > 1 ? k / (puffs - 1) - 0.5 : 0;
      const bell = 1 - u * u * 2.6;
      const sz = size * (0.5 + 0.5 * bell) * (0.85 + rnd() * 0.3);
      const along = u * size * 2.3;
      const radial = (rnd() - 0.5) * size * 0.5;
      pos.set(cx + tx * along + Math.sin(angle) * radial, y + bell * size * 0.16, cz + tz * along + Math.cos(angle) * radial);
      q.setFromAxisAngle(yAxis, rnd() * 6.283);
      scl.set(sz, sz * 0.62, sz * 0.86);
      m.compose(pos, q, scl);
      target.add(unitPuff, m, haze, (_x, _y, _z, ny, out) => out.copy(ny < -0.3 ? under : top), false, false);
    }
  };

  const updaters: Array<(timeSec: number) => void> = [];
  const skyLuma = horizon.r * 0.3 + horizon.g * 0.59 + horizon.b * 0.11;
  const brightSky = skyLuma > 0.22;
  const TAU = Math.PI * 2;
  const a0 = hash01(o.seed * 0.917 + 3.3) * TAU;

  if (era === 'vr') {
    // ---- VR: megacity skyline + floating wireframe pyramids ----
    const cityPos: number[] = [];
    const cityUv: number[] = [];
    const cityCol: number[] = [];
    const hazeTint = horizon.clone().multiplyScalar(2.6);
    const tint = new THREE.Color();
    const TILE = 40;
    const quad = (
      x0: number, z0: number, x1: number, z1: number,
      y0: number, y1: number,
      u0: number, u1: number, v1: number
    ): void => {
      cityPos.push(x0, y0, z0, x1, y0, z1, x1, y1, z1, x0, y0, z0, x1, y1, z1, x0, y1, z0);
      cityUv.push(u0, 0, u1, 0, u1, v1, u0, 0, u1, v1, u0, v1);
      for (let i = 0; i < 6; i++) cityCol.push(tint.r, tint.g, tint.b);
    };
    const neonA = new THREE.Color(theme.accentGlow);
    const neonB = new THREE.Color(theme.wallAccent);
    const neonC = new THREE.Color(theme.curbA);
    const neons = [neonA, neonB, neonC];
    const addTower = (angle: number, distIn: number, w: number, d: number, h: number, haze: number): void => {
      const dist = safeDist(distIn, Math.hypot(w, d) * 0.6);
      const sa = Math.sin(angle);
      const ca = Math.cos(angle);
      const px = sa * dist;
      const pz = ca * dist;
      const tx = ca * w * 0.5;
      const tz = -sa * w * 0.5;
      const rx = sa * d * 0.5;
      const rz = ca * d * 0.5;
      tint.setRGB(1, 1, 1).lerp(hazeTint, haze);
      const u0 = Math.floor(rnd() * 8) / 8;
      const v1 = (h + 4) / TILE;
      const c0x = px - tx - rx;
      const c0z = pz - tz - rz;
      const c1x = px + tx - rx;
      const c1z = pz + tz - rz;
      const c2x = px + tx + rx;
      const c2z = pz + tz + rz;
      const c3x = px - tx + rx;
      const c3z = pz - tz + rz;
      quad(c0x, c0z, c1x, c1z, -4, h, u0, u0 + w / TILE, v1);
      quad(c1x, c1z, c2x, c2z, -4, h, u0, u0 + d / TILE, v1);
      quad(c2x, c2z, c3x, c3z, -4, h, u0, u0 + w / TILE, v1);
      quad(c3x, c3z, c0x, c0z, -4, h, u0, u0 + d / TILE, v1);
      // Roof: sample one dark mullion texel
      cityPos.push(c0x, h, c0z, c1x, h, c1z, c2x, h, c2z, c0x, h, c0z, c2x, h, c2z, c3x, h, c3z);
      for (let i = 0; i < 6; i++) {
        cityUv.push(0.008, 0.008);
        cityCol.push(tint.r, tint.g, tint.b);
      }
      // Neon parapet cap (+ the odd antenna spire)
      const neon = neons[Math.floor(rnd() * 3) % 3];
      addBox(angle, dist, h, w * 1.05, Math.max(1.6, h * 0.018), d * 1.05, angle, neon, haze * 0.45, true);
      if (rnd() < 0.3) addBox(angle, dist, h, 1.6, h * 0.22, 1.6, angle, neon, haze * 0.45, true);
    };
    const nearCount = 60;
    for (let i = 0; i < nearCount; i++) {
      const a = a0 + ((i + rnd() * 0.7) / nearCount) * TAU;
      const w = 16 + rnd() * 20;
      addTower(a, radii.nearMin + rnd() * 80, w, w * (0.7 + rnd() * 0.5), (38 + rnd() * rnd() * 130) * hm, VISTA_NEAR_HAZE);
    }
    const farCount = 44;
    for (let i = 0; i < farCount; i++) {
      const a = a0 + 0.07 + ((i + rnd() * 0.7) / farCount) * TAU;
      const w = 28 + rnd() * 26;
      addTower(a, radii.farMin + rnd() * 100, w, w * (0.7 + rnd() * 0.5), (110 + rnd() * 170) * hm, VISTA_FAR_HAZE);
    }
    const cityGeo = tracker.trackGeo(new THREE.BufferGeometry());
    cityGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(cityPos), 3));
    cityGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(cityUv), 2));
    cityGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cityCol), 3));
    cityGeo.computeBoundingSphere();
    const cityTex = tracker.trackTex(createCityWindowTexture(theme));
    const cityMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({ map: cityTex, vertexColors: true, fog: false, side: THREE.DoubleSide })
    );
    const city = new THREE.Mesh(cityGeo, cityMat);
    city.userData.noInk = true;
    group.add(city);

    const pyrGeo = tracker.trackGeo(new THREE.ConeGeometry(1, 1.35, 4, 2));
    const pyrMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: theme.accentGlow,
        wireframe: true,
        fog: false,
        transparent: true,
        opacity: 0.8,
      })
    );
    const pyramids: THREE.Mesh[] = [];
    const pyrBaseY: number[] = [];
    for (let i = 0; i < 5; i++) {
      const a = a0 + 0.5 + (i / 5) * TAU + rnd() * 0.5;
      const size = (34 + rnd() * 26) * Math.min(hm, 1.25);
      const dist = safeDist(radii.nearMin + 20 + rnd() * 70, size * 1.2);
      const mesh = new THREE.Mesh(pyrGeo, pyrMat);
      const y = (95 + rnd() * 70) * hm;
      mesh.position.set(Math.sin(a) * dist, y, Math.cos(a) * dist);
      mesh.scale.setScalar(size);
      if (i % 2 === 1) mesh.rotation.x = Math.PI;
      mesh.userData.noInk = true;
      group.add(mesh);
      pyramids.push(mesh);
      pyrBaseY.push(y);
    }
    updaters.push((timeSec: number) => {
      for (let i = 0; i < pyramids.length; i++) {
        pyramids[i].rotation.y = timeSec * (0.12 + i * 0.02) + i * 1.3;
        pyramids[i].position.y = pyrBaseY[i] + Math.sin(timeSec * 0.45 + i * 1.9) * 7;
      }
    });
  } else if (era === 'super16') {
    // ---- SUPER 16: big rounded two-tone hills + puffy cloud banks ----
    const hillTop = mixed(ground, '#5fe06a', 0.35).lerp(white, 0.16);
    const hillLow = mixed(ground, '#1f9a4a', 0.3).multiplyScalar(0.82);
    const farTop = hillTop.clone().lerp(skyTop, 0.3);
    const farLow = hillLow.clone().lerp(skyTop, 0.34);
    const nearCount = 16;
    for (let i = 0; i < nearCount; i++) {
      const a = a0 + ((i + rnd() * 0.6) / nearCount) * TAU;
      addHill(a, radii.nearMin + rnd() * 80, 48 + rnd() * 38, (26 + rnd() * 30) * hm, VISTA_NEAR_HAZE, hillTop, hillLow);
    }
    const farCount = 12;
    for (let i = 0; i < farCount; i++) {
      const a = a0 + 0.2 + ((i + rnd() * 0.6) / farCount) * TAU;
      addHill(a, radii.farMin + rnd() * 100, 90 + rnd() * 45, (70 + rnd() * 55) * hm, VISTA_FAR_HAZE, farTop, farLow);
    }
    const bankTop = mixed(white, theme.sunColor, 0.1);
    const bankUnder = mixed(white, skyTop, 0.3);
    for (let i = 0; i < 9; i++) {
      const a = a0 + 0.35 + ((i + rnd() * 0.5) / 9) * TAU;
      const size = 36 + rnd() * 22;
      addCloud(batch, a, safeDist(radii.farMin - 30 + rnd() * 90, size * 2.4), (48 + rnd() * 50) * hm, size, 0.3, bankTop, bankUnder);
    }
  } else if (era === 'advance') {
    // ---- ADVANCE: banded mesas / buttes + fortress towers ----
    const strataHex = ['#8f2f2a', '#b5432f', '#d9643a', '#f0a35a', '#c6523a'];
    const strata = strataHex.map((hex) => mixed(hex, ground, 0.3));
    const cap = mixed('#f6c98a', ground, 0.25);
    for (let i = 0; i < 9; i++) {
      const a = a0 + ((i + rnd() * 0.6) / 9) * TAU;
      addMesa(a, radii.nearMin + 20 + rnd() * 70, 40 + rnd() * 28, (38 + rnd() * 36) * hm, VISTA_NEAR_HAZE, strata, cap);
    }
    for (let i = 0; i < 7; i++) {
      const a = a0 + 0.31 + ((i + rnd() * 0.6) / 7) * TAU;
      addMesa(a, radii.nearMax + rnd() * 60, 15 + rnd() * 11, (58 + rnd() * 40) * hm, 0.36, strata, cap);
    }
    for (let i = 0; i < 8; i++) {
      const a = a0 + 0.17 + ((i + rnd() * 0.6) / 8) * TAU;
      addMesa(a, radii.farMin + 40 + rnd() * 70, 80 + rnd() * 40, (88 + rnd() * 55) * hm, VISTA_FAR_HAZE, strata, cap);
    }
    const stone = mixed('#cdb9a6', ground, 0.18);
    const roofs = [mixed(theme.wallAccent, '#7a1f2a', 0.35), mixed(theme.accentGlow, '#5a2a4a', 0.4)];
    for (let f = 0; f < 3; f++) {
      const a = a0 + 0.75 + (f / 3) * TAU + rnd() * 0.3;
      const dist = safeDist(radii.nearMax + 20 + rnd() * 50, 70);
      const span = 46 / dist;
      const hBase = (52 + rnd() * 20) * hm;
      addFortTower(a - span, dist, 9, hBase, 0.34, stone, roofs[f % 2]);
      addFortTower(a, dist, 12, hBase * 1.45, 0.34, stone, roofs[(f + 1) % 2]);
      addFortTower(a + span, dist, 9, hBase * 1.1, 0.34, stone, roofs[f % 2]);
      const wallStone = stone.clone().multiplyScalar(0.9);
      addBox(a - span * 0.5, dist, -3, 46, hBase * 0.55, 7, a - span * 0.5, wallStone, 0.34);
      addBox(a + span * 0.5, dist, -3, 46, hBase * 0.55, 7, a + span * 0.5, wallStone, 0.34);
    }
  } else {
    // ---- ULTRA 64: alpine peaks, coastal bay, stadium bowl ----
    const rock = mixed('#4f6498', ground, 0.14);
    const snow = mixed('#ffffff', horizon, 0.06);
    const foot = mixed(ground, '#3f8f5f', 0.35).multiplyScalar(0.85);
    const hillRock = mixed(ground, '#7f9468', 0.4);
    const hillFoot = ground.clone().multiplyScalar(0.9);
    const seaStart = a0 + 0.5;
    const seaSpan = 1.85;
    const stadiumAngle = seaStart + seaSpan * 0.5 + Math.PI;
    const angDelta = (a: number, b: number): number => {
      let d = (a - b) % TAU;
      if (d > Math.PI) d -= TAU;
      if (d < -Math.PI) d += TAU;
      return Math.abs(d);
    };
    const seaMid = seaStart + seaSpan * 0.5;

    const farCount = 16;
    for (let i = 0; i < farCount; i++) {
      const a = a0 + ((i + rnd() * 0.6) / farCount) * TAU;
      const overSea = angDelta(a, seaMid) < seaSpan * 0.38;
      const h = (118 + rnd() * 80) * hm * (overSea ? 0.5 : 1);
      addPeak(a, radii.farMin + 20 + rnd() * 80, 74 + rnd() * 36, h, VISTA_FAR_HAZE, rock, snow, foot);
    }
    const nearCount = 14;
    for (let i = 0; i < nearCount; i++) {
      const a = a0 + 0.22 + ((i + rnd() * 0.6) / nearCount) * TAU;
      if (angDelta(a, seaMid) < seaSpan * 0.46 || angDelta(a, stadiumAngle) < 0.34) continue;
      addPeak(
        a,
        radii.nearMin + 10 + rnd() * 70,
        46 + rnd() * 20,
        (44 + rnd() * 34) * hm,
        VISTA_NEAR_HAZE,
        hillRock,
        rnd() < 0.3 ? snow : null,
        hillFoot
      );
    }

    // Coastal bay: foam line, turquoise shallows, deep water out to the horizon
    const foam = new THREE.Color('#f4fbff');
    const shallows = mixed('#2fc4d8', horizon, 0.1);
    const deep = mixed('#1668c4', skyTop, 0.25);
    const shoreR = radii.clearRadius + 46;
    const outerR = radii.farMax + 200;
    const seaY = 1.4;
    const segs = 30;
    const shoreAt = (i: number): number => {
      const u = (i / segs) * 2 - 1;
      return shoreR + 110 * Math.abs(u * u * u) + 16 * Math.sin(i * 1.9 + a0);
    };
    const bands: Array<[number, number, THREE.Color, number, number]> = [
      [0, 12, foam, 0.12, 0.2],
      [12, 150, shallows, 0.2, 0.36],
      [150, -1, deep, 0.36, 0.74],
    ];
    for (let i = 0; i < segs; i++) {
      const aA = seaStart + (seaSpan * i) / segs;
      const aB = seaStart + (seaSpan * (i + 1)) / segs;
      const sA = Math.sin(aA);
      const cA = Math.cos(aA);
      const sB = Math.sin(aB);
      const cB = Math.cos(aB);
      const rA = shoreAt(i);
      const rB = shoreAt(i + 1);
      for (const [from, to, color, hazeIn, hazeOut] of bands) {
        const iA = rA + from;
        const iB = rB + from;
        const oA = to < 0 ? outerR : rA + to;
        const oB = to < 0 ? outerR : rB + to;
        const hz = (hazeIn + hazeOut) * 0.5;
        batch.tri(sA * iA, seaY, cA * iA, sB * iB, seaY, cB * iB, sB * oB, seaY, cB * oB, color, hz, false);
        batch.tri(sA * iA, seaY, cA * iA, sB * oB, seaY, cB * oB, sA * oA, seaY, cA * oA, color, hz, false);
      }
    }
    // Chalk headlands closing both ends of the bay + islands + a lighthouse
    const chalk = mixed('#f1ead8', horizon, 0.05);
    for (const end of [0, 1]) {
      const a = seaStart + seaSpan * (end === 0 ? 0.03 : 0.97);
      addPeak(a, shoreR + 96, 62, 46 * hm, 0.3, chalk, null, hillFoot);
      addPeak(a + (end === 0 ? -0.1 : 0.1), shoreR + 60, 50, 34 * hm, 0.28, hillRock, null, hillFoot);
    }
    for (let i = 0; i < 4; i++) {
      const a = seaStart + seaSpan * (0.24 + i * 0.17 + rnd() * 0.05);
      addPeak(a, shoreR + 170 + rnd() * 190, 24 + rnd() * 20, (20 + rnd() * 26) * hm, 0.42, chalk, null, foot);
    }
    const lightA = seaStart + seaSpan * 0.04;
    const lightD = safeDist(shoreR + 70, 12);
    const lightY = 22 * hm;
    addBox(lightA, lightD, lightY, 7, 30, 7, lightA, new THREE.Color('#f8f8f4'), 0.26);
    addBox(lightA, lightD, lightY + 12, 7.6, 7, 7.6, lightA, new THREE.Color('#e23b2e'), 0.26);
    addBox(lightA, lightD, lightY + 30, 5, 5, 5, lightA, new THREE.Color('#fff3a8'), 0.1, true);

    // Stadium bowl silhouette with four floodlight masts
    const bowlR = 78;
    const bowlH = 36 * hm;
    const bowlD = safeDist(radii.nearMin + 60, bowlR * 1.2);
    const bowl = new THREE.CylinderGeometry(1, 0.74, 1, 22, 3, true);
    bowl.translate(0, 0.5, 0);
    temps.push(bowl);
    const tierA = new THREE.Color(theme.curbA);
    const tierB = new THREE.Color(theme.curbB);
    const concrete = new THREE.Color('#d3dae8');
    xf(stadiumAngle, bowlD, -3, bowlR, bowlH, bowlR * 0.82, stadiumAngle);
    batch.add(bowl, m, 0.28, (_x, y, _z, _ny, out) => {
      const t = (y + 3) / bowlH;
      out.copy(t < 0.34 ? concrete : t < 0.67 ? tierA : tierB);
    });
    const rim = new THREE.CylinderGeometry(1.07, 1.0, 1, 22, 1, true);
    rim.translate(0, 0.5, 0);
    temps.push(rim);
    xf(stadiumAngle, bowlD, bowlH - 3, bowlR, 5, bowlR * 0.82, stadiumAngle);
    batch.add(rim, m, 0.28, (_x, _y, _z, _ny, out) => out.set('#f6f8fc'));
    const mastColor = new THREE.Color('#9aa6bd');
    const lampColor = new THREE.Color('#fff8d8');
    const bx = Math.sin(stadiumAngle) * bowlD;
    const bz = Math.cos(stadiumAngle) * bowlD;
    for (let k = 0; k < 4; k++) {
      const ca = stadiumAngle + Math.PI * 0.25 + (k * Math.PI) / 2;
      const mx = bx + Math.sin(ca) * bowlR * 0.98;
      const mz = bz + Math.cos(ca) * bowlR * 0.98;
      const mAng = Math.atan2(mx, mz);
      const mDist = Math.hypot(mx, mz);
      addBox(mAng, mDist, -3, 3, bowlH * 1.75, 3, mAng, mastColor, 0.28);
      addBox(mAng, mDist, bowlH * 1.75 - 3, 15, 8, 3, mAng, lampColor, 0.12, true);
    }
  }

  // Slowly drifting puffy clouds (dusk-tinted under dark skies; none in the VR void)
  let cloudGroup: THREE.Group | null = null;
  if (era !== 'vr') {
    const top = brightSky ? mixed(white, theme.sunColor, 0.08) : mixed(white, horizon, 0.5);
    const under = brightSky ? mixed(white, skyTop, 0.26) : mixed(skyTop, horizon, 0.55);
    const count = brightSky ? 13 : 7;
    for (let i = 0; i < count; i++) {
      const a = a0 + 0.9 + ((i + rnd() * 0.7) / count) * TAU;
      const size = 24 + rnd() * 24;
      addCloud(
        cloudBatch,
        a,
        safeDist(radii.nearMin - 30 + rnd() * 240, size * 2.4),
        (120 + rnd() * 95) * (0.7 + hm * 0.3),
        size,
        brightSky ? 0.12 + rnd() * 0.1 : 0.32,
        top,
        under
      );
    }
  }

  const vistaMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide })
  );
  if (batch.triangleCount > 0) {
    const mesh = new THREE.Mesh(tracker.trackGeo(batch.build()), vistaMat);
    mesh.userData.noInk = true;
    group.add(mesh);
  }
  if (cloudBatch.triangleCount > 0) {
    cloudGroup = new THREE.Group();
    const mesh = new THREE.Mesh(tracker.trackGeo(cloudBatch.build()), vistaMat);
    mesh.userData.noInk = true;
    cloudGroup.add(mesh);
    group.add(cloudGroup);
  }
  for (const g of temps) g.dispose();

  return {
    group,
    update(timeSec: number): void {
      if (!group.visible) return;
      if (cloudGroup) cloudGroup.rotation.y = timeSec * 0.0042;
      for (let i = 0; i < updaters.length; i++) updaters[i](timeSec);
    },
  };
}

// ============================================================================
// ROAD PAINT + FESTIVE ROADSIDE DRESSING
// ============================================================================

const ROAD_CURB_W = 1.35;

/**
 * World-Y drop of the off-road shoulder skirt `reach` metres beyond the curb's outer edge
 * (mirrors the shoulder ribbon built in buildTrackScene: -0.04 at the curb, -2.2 at the rim).
 */
function shoulderDropAt(sm: SplineSample, reach: number, flatGround: boolean): number {
  if (flatGround) return 0.05;
  const span = Math.max(sm.offroadMargin, 14) + 22;
  return 0.04 + 2.16 * clamp01(reach / span);
}

/**
 * Vibrant 3-tone apron band painted beyond each curb. u: 0 = curb side .. 1 = outer edge,
 * v: along the track. Lane 1 alternates the two curb colours (counter-phased blocks), lane 2
 * is an accent stripe with white chevrons, lane 3 a clean pale border.
 */
function createApronBandTexture(theme: TrackTheme, era: EraId): THREE.CanvasTexture {
  const W = 48;
  const H = 96;
  const { canvas, ctx } = createPaintCanvas(W, H);
  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    const isVr = era === 'vr';
    const accent = theme.accentGlow;
    // Lane 1: chunky alternating curb-colour blocks
    for (let b = 0; b < 2; b++) {
      ctx.fillStyle = b === 0 ? theme.curbB : theme.curbA;
      ctx.fillRect(0, b * 48, 20, 48);
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.fillRect(0, b * 48, 20, 3);
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.fillRect(0, b * 48 + 45, 20, 3);
    }
    // Lane 2: accent stripe + chevrons
    ctx.fillStyle = isVr ? paintMix(accent, '#000000', 0.25) : accent;
    ctx.fillRect(20, 0, 17, H);
    ctx.fillStyle = isVr ? '#ffffff' : 'rgba(255,255,255,0.9)';
    for (let c = 0; c < 4; c++) {
      const y0 = c * 24 + 6;
      for (let k = 0; k < 6; k++) {
        ctx.fillRect(22 + k, y0 + k, 2, 3);
        ctx.fillRect(33 - k, y0 + k, 2, 3);
      }
    }
    // Lane 3: pale border (dark glass + neon edge in VR)
    ctx.fillStyle = isVr ? '#0d0826' : '#f6f8fc';
    ctx.fillRect(37, 0, 11, H);
    ctx.fillStyle = isVr ? accent : paintMix(theme.wallAccent, '#ffffff', 0.15);
    ctx.fillRect(44, 0, 3, H);
    // Ink separators
    ctx.fillStyle = isVr ? paintMix(accent, '#ffffff', 0.4) : CEL_INK_CSS;
    ctx.fillRect(19, 0, 2, H);
    ctx.fillRect(36, 0, 2, H);
    ctx.fillRect(47, 0, 1, H);
  }
  return finishPixelTexture(canvas, true);
}

export type RoadsideDressingKind = 'flagPole' | 'bunting' | 'bush';

export interface RoadsideDressingPlacement {
  kind: RoadsideDressingKind;
  x: number;
  /** Ground height at the prop (shoulder skirt drop already applied). */
  y: number;
  z: number;
  yaw: number;
  /** Horizontal footprint radius (m) used for clearance + overlap rejection. */
  radius: number;
  /** Signed lateral metres from the centreline of `sample`. */
  lateralMeters: number;
  sample: SplineSample;
  /** Stable 0..1 hash for colour / size variety. */
  variant: number;
}

/** Track-length slot (m) of the roadside dressing rhythm. */
const DRESSING_SLOT_M = 15;
/** 'lamp' anchor scale for flag poles: footprint (2.8 m) covers the whole swinging 2.7 m flag. */
const FLAG_POLE_SCALE = 2;
/** Along-track half length (m) of a bunting frame (two posts joined by a pennant string). */
const BUNTING_HALF_LEN_M = 3.2;
/** 'banner' anchor scale for bunting: footprint (3.5 m) covers the frame's full along-track length. */
const BUNTING_SCALE = (BUNTING_HALF_LEN_M + 0.3) / 1.6;

/**
 * Deterministic festive roadside dressing layout (hash-driven, no Math.random): flag poles,
 * bunting frames and bush / flower clusters. Every item is routed through
 * resolveSafeSceneryPlacement() as a synthetic anchor of an existing kind ('lamp' for poles,
 * 'banner' for bunting, 'rock' for bush clusters) so it inherits the drivable-corridor +
 * chase-camera + adjacent-track clearance, and is dropped when it would overlap any `avoid`
 * footprint or an earlier dressing item. The start/finish straight stays clear.
 */
export function computeRoadsideDressingPlacements(
  compiled: CompiledTrack,
  seed: number,
  flatGround: boolean,
  avoid: readonly SceneryFootprint[] = []
): RoadsideDressingPlacement[] {
  const out: RoadsideDressingPlacement[] = [];
  const samples = compiled.samples;
  if (samples.length < 16 || !(compiled.totalLength > 0)) return out;
  const taken: SceneryFootprint[] = avoid.slice();
  const slots = Math.max(8, Math.floor(compiled.totalLength / DRESSING_SLOT_M));

  const tryPlace = (
    kind: RoadsideDressingKind,
    sceneryKind: SceneryKind,
    s: number,
    side: -1 | 1,
    scale: number,
    variant: number
  ): void => {
    const radius = getSceneryHorizontalRadius(sceneryKind) * scale;
    // Ask for the far side of the whole off-road margin + camera buffer even behind a guardrail
    // (the resolver's own minimum only clears the rail there, then rejects the spot as "on track")
    const sm0 = sampleSplineAtS(compiled, s);
    const want =
      sm0.halfWidth + Math.max(4.5, sm0.offroadMargin) + SCENERY_CAMERA_CLEARANCE_BUFFER + radius;
    const placed = resolveSafeSceneryPlacement(compiled, {
      kind: sceneryKind,
      s,
      lateralMult: (side * want) / Math.max(1, sm0.halfWidth),
      scale,
    });
    if (!placed) return;
    for (let i = 0; i < taken.length; i++) {
      const fp = taken[i];
      const minD = fp.r + radius + 0.6;
      const dx = fp.x - placed.x;
      const dz = fp.z - placed.z;
      if (dx * dx + dz * dz < minD * minD) return;
    }
    const sm = placed.sample;
    const reach = Math.abs(placed.lateralMeters) - sm.halfWidth - ROAD_CURB_W;
    taken.push({ x: placed.x, z: placed.z, r: radius });
    out.push({
      kind,
      x: placed.x,
      y: placed.y - shoulderDropAt(sm, reach, flatGround),
      z: placed.z,
      yaw: placed.yaw,
      radius,
      lateralMeters: placed.lateralMeters,
      sample: sm,
      variant,
    });
  };

  for (let i = 0; i < slots; i++) {
    const s = (i + 0.5) / slots;
    // Keep the grid, the gantry and the run to the line clean
    if (s < 0.04 || s > 0.96) continue;
    const variant = hash01(seed * 0.173 + i * 3.17);
    const side: -1 | 1 = hash01(seed * 0.37 + i * 1.91) < 0.5 ? -1 : 1;
    const other = (side === 1 ? -1 : 1) as -1 | 1;
    switch (i % 6) {
      case 0:
        // Flanking pair: a festive gateway of two flag poles
        tryPlace('flagPole', 'lamp', s, side, FLAG_POLE_SCALE, variant);
        tryPlace('flagPole', 'lamp', s, other, FLAG_POLE_SCALE, hash01(variant * 91.7 + 1.3));
        break;
      case 1:
        tryPlace('bush', 'rock', s, side, 0.78 + variant * 0.22, variant);
        break;
      case 2:
        tryPlace('bunting', 'banner', s, side, BUNTING_SCALE, variant);
        break;
      case 3:
        tryPlace('flagPole', 'lamp', s, other, FLAG_POLE_SCALE, variant);
        break;
      case 4:
        tryPlace('bush', 'rock', s, other, 0.78 + variant * 0.22, variant);
        if (variant > 0.45) tryPlace('bush', 'rock', s, side, 0.8, hash01(variant * 57.3 + 4.1));
        break;
      default:
        if (variant > 0.6) tryPlace('bunting', 'banner', s, other, BUNTING_SCALE, variant);
        break;
    }
  }
  return out;
}

interface RoadsideDressing {
  group: THREE.Group;
  update: (timeSec: number) => void;
}

/**
 * Instanced festive roadside dressing: fluttering flag poles, pennant bunting frames and
 * bush + blossom clusters (VR: hovering neon holo shards). ~8 draw calls, zero per-frame
 * allocations.
 */
function buildRoadsideDressing(
  track: TrackDef,
  compiled: CompiledTrack,
  tracker: ResourceTracker,
  avoid: readonly SceneryFootprint[]
): RoadsideDressing {
  const group = new THREE.Group();
  group.name = 'roadside-dressing';
  const theme = track.theme;
  const isVr = track.era === 'vr';
  const seed = hashString(track.id);
  const placements = computeRoadsideDressingPlacements(compiled, seed, Boolean(theme.flatMode7), avoid);
  if (placements.length === 0) return { group, update: () => undefined };

  const palette = [theme.curbA, theme.accentGlow, theme.curbB, theme.wallAccent, '#ffffff'];
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  const updaters: Array<(timeSec: number) => void> = [];

  const poles: Array<{ x: number; y: number; z: number; h: number }> = [];
  const flags: FlutterItem[] = [];
  const pennants: FlutterItem[] = [];
  const strings: Array<{ x: number; y: number; z: number; yaw: number }> = [];
  const bushes: Array<{ x: number; y: number; z: number; r: number; v: number }> = [];
  const blossoms: Array<{ x: number; y: number; z: number; v: number }> = [];
  const windYaw = hash01(seed * 0.611 + 2.2) * Math.PI * 2;

  const POLE_H = 7.6;
  const BUNT_H = 4.3;
  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    if (p.kind === 'flagPole') {
      poles.push({ x: p.x, y: p.y, z: p.z, h: POLE_H });
      flags.push({
        x: p.x,
        y: p.y + POLE_H - 1.05,
        z: p.z,
        yaw: windYaw,
        sx: 2.7,
        sy: 1.6,
        phase: p.variant * 40 + i,
        color: palette[Math.floor(p.variant * 977) % palette.length],
      });
    } else if (p.kind === 'bunting') {
      const dx = Math.sin(p.yaw) * BUNTING_HALF_LEN_M;
      const dz = Math.cos(p.yaw) * BUNTING_HALF_LEN_M;
      poles.push({ x: p.x - dx, y: p.y, z: p.z - dz, h: BUNT_H });
      poles.push({ x: p.x + dx, y: p.y, z: p.z + dz, h: BUNT_H });
      strings.push({ x: p.x, y: p.y + BUNT_H - 0.12, z: p.z, yaw: p.yaw - Math.PI / 2 });
      const n = 8;
      for (let k = 0; k < n; k++) {
        const u = (k + 0.5) / n - 0.5;
        pennants.push({
          x: p.x + dx * 2 * u,
          y: p.y + BUNT_H - 0.14 - (0.25 - u * u) * 0.9,
          z: p.z + dz * 2 * u,
          yaw: p.yaw - Math.PI / 2,
          sx: 0.62,
          sy: 0.78,
          phase: i * 1.7 + k * 0.9,
          color: palette[(k + i) % palette.length],
        });
      }
    } else {
      const count = 3;
      for (let k = 0; k < count; k++) {
        const ang = p.variant * 6.283 + (k / count) * 6.283;
        const off = k === 0 ? 0 : Math.max(0, p.radius - 1.25) * (0.75 + hash01(p.variant * 31 + k) * 0.25);
        const r = (k === 0 ? 1.25 : 0.95) * (0.85 + hash01(p.variant * 17 + k * 3.3) * 0.3);
        const bx = p.x + Math.sin(ang) * off;
        const bz = p.z + Math.cos(ang) * off;
        bushes.push({ x: bx, y: p.y, z: bz, r: Math.min(r, p.radius), v: hash01(p.variant * 7.7 + k) });
        for (let f = 0; f < 2; f++) {
          const fa = ang + 1.3 + f * 2.4;
          blossoms.push({
            x: bx + Math.sin(fa) * r * 0.55,
            y: p.y + r * 0.62,
            z: bz + Math.cos(fa) * r * 0.55,
            v: hash01(p.variant * 13.1 + k * 5 + f),
          });
        }
      }
    }
  }

  // Poles (flag poles + bunting posts): unit-height cylinder scaled per instance
  if (poles.length > 0) {
    const poleGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.11, 0.15, 1, 6));
    poleGeo.translate(0, 0.5, 0);
    const poleMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: isVr ? '#3a2a78' : '#f4f6fb' }));
    const poleMesh = new THREE.InstancedMesh(poleGeo, poleMat, poles.length);
    const capGeo = tracker.trackGeo(new THREE.IcosahedronGeometry(0.26, 0));
    const capMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: theme.accentGlow }));
    const capMesh = new THREE.InstancedMesh(capGeo, capMat, poles.length);
    capMesh.userData.noInk = true;
    for (let i = 0; i < poles.length; i++) {
      const p = poles[i];
      // Sunk 2.4 m so the foot never floats on the sloping shoulder
      dummy.position.set(p.x, p.y - 2.4, p.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, p.h + 2.4, 1);
      dummy.updateMatrix();
      poleMesh.setMatrixAt(i, dummy.matrix);
      dummy.position.set(p.x, p.y + p.h + 0.12, p.z);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      capMesh.setMatrixAt(i, dummy.matrix);
    }
    poleMesh.instanceMatrix.needsUpdate = true;
    capMesh.instanceMatrix.needsUpdate = true;
    group.add(poleMesh, capMesh);
  }

  const clothMat = tracker.trackMat(
    new THREE.MeshBasicMaterial({
      map: tracker.trackTex(createPennantFlagTexture()),
      side: THREE.DoubleSide,
    })
  );
  const flagSet = buildFlutterMesh(flags, tracker.trackGeo(createFlagGeometry()), clothMat, 'flag');
  if (flagSet) {
    group.add(flagSet.mesh);
    updaters.push(flagSet.update);
  }
  const pennantMat = tracker.trackMat(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const pennantSet = buildFlutterMesh(pennants, tracker.trackGeo(createPennantGeometry()), pennantMat, 'pennant');
  if (pennantSet) {
    group.add(pennantSet.mesh);
    updaters.push(pennantSet.update);
  }
  if (strings.length > 0) {
    const stringGeo = tracker.trackGeo(new THREE.BoxGeometry(BUNTING_HALF_LEN_M * 2, 0.06, 0.06));
    const stringMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: isVr ? theme.accentGlow : '#2b3042' }));
    const stringMesh = new THREE.InstancedMesh(stringGeo, stringMat, strings.length);
    stringMesh.userData.noInk = true;
    for (let i = 0; i < strings.length; i++) {
      const st = strings[i];
      dummy.position.set(st.x, st.y, st.z);
      dummy.rotation.set(0, st.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      stringMesh.setMatrixAt(i, dummy.matrix);
    }
    stringMesh.instanceMatrix.needsUpdate = true;
    group.add(stringMesh);
  }

  if (bushes.length > 0 && !isVr) {
    const bushGeo = tracker.trackGeo(new THREE.IcosahedronGeometry(1, 0));
    const bushMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true }));
    const bushMesh = new THREE.InstancedMesh(bushGeo, bushMat, bushes.length);
    const leafA = new THREE.Color(theme.offroadColor).lerp(new THREE.Color('#2fb457'), 0.55);
    const leafB = new THREE.Color(theme.offroadAltColor).lerp(new THREE.Color('#1f8f45'), 0.55);
    for (let i = 0; i < bushes.length; i++) {
      const b = bushes[i];
      dummy.position.set(b.x, b.y + b.r * 0.18, b.z);
      dummy.rotation.set(0, b.v * 6.283, 0);
      dummy.scale.set(b.r, b.r * 0.72, b.r);
      dummy.updateMatrix();
      bushMesh.setMatrixAt(i, dummy.matrix);
      bushMesh.setColorAt(i, tint.copy(leafA).lerp(leafB, b.v).multiplyScalar(0.92 + b.v * 0.3));
    }
    bushMesh.instanceMatrix.needsUpdate = true;
    if (bushMesh.instanceColor) bushMesh.instanceColor.needsUpdate = true;
    group.add(bushMesh);

    const blossomGeo = tracker.trackGeo(new THREE.OctahedronGeometry(0.24, 0));
    const blossomMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    const blossomMesh = new THREE.InstancedMesh(blossomGeo, blossomMat, blossoms.length);
    blossomMesh.userData.noInk = true;
    const petals = ['#ff5c8a', '#ffe14d', '#ffffff', '#ff8f3d', theme.accentGlow];
    for (let i = 0; i < blossoms.length; i++) {
      const f = blossoms[i];
      dummy.position.set(f.x, f.y, f.z);
      dummy.rotation.set(f.v * 3, f.v * 6.283, 0);
      dummy.scale.setScalar(0.8 + f.v * 0.6);
      dummy.updateMatrix();
      blossomMesh.setMatrixAt(i, dummy.matrix);
      blossomMesh.setColorAt(i, tint.set(petals[Math.floor(f.v * 991) % petals.length]));
    }
    blossomMesh.instanceMatrix.needsUpdate = true;
    if (blossomMesh.instanceColor) blossomMesh.instanceColor.needsUpdate = true;
    group.add(blossomMesh);
  } else if (bushes.length > 0) {
    // VR: hovering neon holo shards (spin + bob) with a shared additive glow shell
    const shardGeo = tracker.trackGeo(new THREE.OctahedronGeometry(1, 0));
    const shardMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    const shardMesh = new THREE.InstancedMesh(shardGeo, shardMat, bushes.length);
    const neon = [theme.accentGlow, theme.curbA, theme.curbB, theme.wallAccent];
    // Stride 5: x, baseY, z, size, phase
    const sData = new Float32Array(bushes.length * 5);
    for (let i = 0; i < bushes.length; i++) {
      const b = bushes[i];
      const o = i * 5;
      sData[o] = b.x;
      sData[o + 1] = b.y + 1.5 + b.v * 0.9;
      sData[o + 2] = b.z;
      sData[o + 3] = b.r * 0.42;
      sData[o + 4] = b.v * 12 + i;
      shardMesh.setColorAt(i, tint.set(neon[i % neon.length]));
    }
    const glowMat = tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: theme.accentGlow,
        transparent: true,
        opacity: 0.26,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const glowGeo = tracker.trackGeo(shardGeo.clone().scale(1.6, 1.25, 1.6));
    const glowMesh = new THREE.InstancedMesh(glowGeo, glowMat, 0);
    glowMesh.instanceMatrix = shardMesh.instanceMatrix;
    glowMesh.count = shardMesh.count;
    const spin = (timeSec: number): void => {
      for (let i = 0; i < bushes.length; i++) {
        const o = i * 5;
        const ph = sData[o + 4];
        dummy.position.set(sData[o], sData[o + 1] + Math.sin(timeSec * 1.7 + ph) * 0.28, sData[o + 2]);
        dummy.rotation.set(0, timeSec * 1.1 + ph, 0);
        dummy.scale.set(sData[o + 3], sData[o + 3] * 3.4, sData[o + 3]);
        dummy.updateMatrix();
        shardMesh.setMatrixAt(i, dummy.matrix);
      }
      shardMesh.instanceMatrix.needsUpdate = true;
    };
    spin(0);
    if (shardMesh.instanceColor) shardMesh.instanceColor.needsUpdate = true;
    group.add(shardMesh, glowMesh);
    updaters.push(spin);
  }

  addInkHulls(group, tracker.cel);

  return {
    group,
    update(timeSec: number): void {
      for (let i = 0; i < updaters.length; i++) updaters[i](timeSec);
    },
  };
}

// ============================================================================
// BATTLE ARENA ART: painted court, fort-block skin, stadium backdrop
// ============================================================================

/** Quadrant / corner-tower colours, indexed (x < 0 ? 0 : 1) + (z < 0 ? 0 : 2). */
function getArenaZoneColors(arena: ArenaDef): [string, string, string, string] {
  const t = arena.theme;
  if (arena.era === 'vr' || arena.layoutKind === 'cageManifold') {
    return [t.accentGlow, t.curbA, t.wallAccent === t.accentGlow ? t.curbB : t.wallAccent, t.curbB];
  }
  if (arena.era === 'super16') return ['#ff8fa8', '#74c8ff', '#ffe272', '#86e89a'];
  // Block Fort primaries
  return ['#e23b2e', '#2d6be0', '#f2c12e', '#29a94f'];
}

/**
 * One large painted court for a battle arena (canvas px -> world: x right, z down, 1:1 with
 * the floor quad): era base (warm slab concrete / pastel checker / dark neon grid), four
 * coloured quadrant zones, cross lanes with dashed centre lines, ring lane, centre emblem,
 * checkerboard perimeter apron, darker aprons around ground-level obstacle footprints, and
 * painted pads under every ground item pad + spawn point.
 */
function createArenaCourtTexture(arena: ArenaDef, zoneColors: readonly string[]): THREE.CanvasTexture {
  const S = 2048;
  const { canvas, ctx } = createPaintCanvas(S, S);
  if (!ctx) return finishPaintTexture(canvas, false);

  const hs = arena.halfSize;
  const k = S / (hs * 2);
  const X = (wx: number): number => (wx + hs) * k;
  const M = (m: number): number => m * k;
  const theme = arena.theme;
  const isVr = arena.era === 'vr' || arena.layoutKind === 'cageManifold';
  const isS16 = !isVr && arena.era === 'super16';
  const line = isVr ? theme.accentGlow : theme.roadLineColor;
  const glow = (color: string, blur: number): void => {
    ctx.shadowColor = isVr ? color : 'rgba(0,0,0,0)';
    ctx.shadowBlur = isVr ? blur : 0;
  };
  const noGlow = (): void => {
    ctx.shadowColor = 'rgba(0,0,0,0)';
    ctx.shadowBlur = 0;
  };

  const APRON = 6;
  const LANE = 6;
  const inner = hs - APRON;

  // ---- 1. Era base ----
  if (isVr) {
    ctx.fillStyle = theme.roadColor;
    ctx.fillRect(0, 0, S, S);
    const tile = 8;
    for (let gz = -Math.ceil(hs / tile); gz < Math.ceil(hs / tile); gz++) {
      for (let gx = -Math.ceil(hs / tile); gx < Math.ceil(hs / tile); gx++) {
        if (((gx + gz) & 1) === 0) continue;
        ctx.fillStyle = paintAlpha(theme.roadAltColor, 0.7);
        ctx.fillRect(X(gx * tile), X(gz * tile), M(tile), M(tile));
      }
    }
    ctx.strokeStyle = paintAlpha(theme.accentGlow, 0.16);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let g = -Math.floor(hs / 2) * 2; g <= hs; g += 2) {
      ctx.moveTo(X(g), 0);
      ctx.lineTo(X(g), S);
      ctx.moveTo(0, X(g));
      ctx.lineTo(S, X(g));
    }
    ctx.stroke();
    glow(theme.accentGlow, 12);
    ctx.strokeStyle = paintAlpha(theme.accentGlow, 0.5);
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let g = -Math.floor(hs / 8) * 8; g <= hs; g += 8) {
      ctx.moveTo(X(g), 0);
      ctx.lineTo(X(g), S);
      ctx.moveTo(0, X(g));
      ctx.lineTo(S, X(g));
    }
    ctx.stroke();
    noGlow();
  } else if (isS16) {
    const tile = 4;
    const a = paintMix('#fff6df', theme.accentGlow, 0.3);
    const b = paintMix('#fff1e6', theme.wallAccent, 0.3);
    const n = Math.ceil(hs / tile);
    for (let gz = -n; gz < n; gz++) {
      for (let gx = -n; gx < n; gx++) {
        const px = X(gx * tile);
        const pz = X(gz * tile);
        const sz = M(tile);
        ctx.fillStyle = ((gx + gz) & 1) === 0 ? a : b;
        ctx.fillRect(px, pz, sz + 1, sz + 1);
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        ctx.fillRect(px, pz, sz, 3);
        ctx.fillRect(px, pz, 3, sz);
        ctx.fillStyle = 'rgba(60,40,80,0.16)';
        ctx.fillRect(px, pz + sz - 3, sz, 3);
        ctx.fillRect(px + sz - 3, pz, 3, sz);
      }
    }
  } else {
    ctx.fillStyle = '#d9c7a3';
    ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 520; i++) {
      const bx = hash01(i * 3.1 + 1) * S;
      const bz = hash01(i * 5.3 + 2) * S;
      const bw = 50 + hash01(i * 7.7 + 3) * 170;
      const bh = 50 + hash01(i * 9.9 + 4) * 170;
      ctx.fillStyle = hash01(i * 2.3 + 5) < 0.5 ? 'rgba(255,250,235,0.05)' : 'rgba(112,82,48,0.045)';
      ctx.fillRect(bx - bw * 0.5, bz - bh * 0.5, bw, bh);
    }
    const slab = 8;
    for (let g = -Math.floor(hs / slab) * slab; g <= hs; g += slab) {
      ctx.fillStyle = 'rgba(98,76,50,0.4)';
      ctx.fillRect(X(g) - 1.5, 0, 3, S);
      ctx.fillRect(0, X(g) - 1.5, S, 3);
      ctx.fillStyle = 'rgba(255,248,230,0.3)';
      ctx.fillRect(X(g) + 1.5, 0, 2, S);
      ctx.fillRect(0, X(g) + 1.5, S, 2);
    }
  }

  // ---- 2. Coloured quadrant zones ----
  const zoneFill = isVr ? 0.14 : isS16 ? 0.4 : 0.5;
  for (let qi = 0; qi < 4; qi++) {
    const sx = (qi & 1) === 0 ? -1 : 1;
    const sz = (qi & 2) === 0 ? -1 : 1;
    const x0 = sx < 0 ? -inner + 2 : LANE;
    const z0 = sz < 0 ? -inner + 2 : LANE;
    const w = inner - 2 - LANE;
    const color = zoneColors[qi];
    paintRoundRect(ctx, X(x0), X(z0), M(w), M(w), M(3.2));
    ctx.fillStyle = paintAlpha(color, zoneFill);
    ctx.fill();
    glow(color, 18);
    ctx.strokeStyle = color;
    ctx.lineWidth = M(0.5);
    ctx.stroke();
    noGlow();
    if (!isVr) {
      paintRoundRect(ctx, X(x0 + 1.1), X(z0 + 1.1), M(w - 2.2), M(w - 2.2), M(2.4));
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = M(0.16);
      ctx.stroke();
    }
  }

  // ---- 3. Cross lanes, dashed centre lines, ring lane ----
  if (!isVr) {
    ctx.fillStyle = isS16 ? paintAlpha(theme.roadColor, 0.5) : 'rgba(58,64,84,0.62)';
    ctx.fillRect(X(-LANE + 0.6), X(-inner), M(LANE * 2 - 1.2), M(inner * 2));
    ctx.fillRect(X(-inner), X(-LANE + 0.6), M(inner * 2), M(LANE * 2 - 1.2));
  }
  glow(line, 14);
  ctx.strokeStyle = line;
  ctx.lineWidth = M(0.34);
  ctx.setLineDash([]);
  ctx.beginPath();
  for (const off of [-LANE + 0.6, LANE - 0.6]) {
    ctx.moveTo(X(off), X(-inner));
    ctx.lineTo(X(off), X(inner));
    ctx.moveTo(X(-inner), X(off));
    ctx.lineTo(X(inner), X(off));
  }
  ctx.stroke();
  ctx.setLineDash([M(3), M(3)]);
  ctx.lineWidth = M(0.3);
  ctx.beginPath();
  ctx.moveTo(X(0), X(-inner));
  ctx.lineTo(X(0), X(inner));
  ctx.moveTo(X(-inner), X(0));
  ctx.lineTo(X(inner), X(0));
  ctx.stroke();
  ctx.setLineDash([M(2.4), M(2.4)]);
  ctx.beginPath();
  ctx.arc(X(0), X(0), M(hs * 0.6), 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  noGlow();

  // ---- 4. Centre emblem ----
  const rc = hs * 0.27;
  const cxp = X(0);
  ctx.beginPath();
  ctx.arc(cxp, cxp, M(rc), 0, Math.PI * 2);
  ctx.fillStyle = isVr ? paintMix(theme.roadColor, '#000000', 0.35) : '#f6ecd4';
  ctx.fill();
  for (let w = 0; w < 16; w++) {
    ctx.beginPath();
    ctx.moveTo(cxp, cxp);
    ctx.arc(cxp, cxp, M(rc * 0.97), (w / 16) * Math.PI * 2, ((w + 1) / 16) * Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = paintAlpha(zoneColors[w % 4], isVr ? 0.3 : w % 2 === 0 ? 0.92 : 0.6);
    ctx.fill();
  }
  glow(line, 20);
  ctx.strokeStyle = isVr ? line : '#ffffff';
  ctx.lineWidth = M(0.7);
  ctx.beginPath();
  ctx.arc(cxp, cxp, M(rc), 0, Math.PI * 2);
  ctx.stroke();
  noGlow();
  ctx.beginPath();
  ctx.arc(cxp, cxp, M(rc * 0.62), 0, Math.PI * 2);
  ctx.fillStyle = isVr ? '#07041a' : '#1c2444';
  ctx.fill();
  ctx.strokeStyle = isVr ? theme.wallAccent : theme.accentGlow;
  ctx.lineWidth = M(0.45);
  ctx.stroke();
  ctx.beginPath();
  for (let p = 0; p < 16; p++) {
    const ang = (p / 16) * Math.PI * 2 - Math.PI / 2;
    const r = M(rc * (p % 2 === 0 ? 0.56 : 0.3));
    if (p === 0) ctx.moveTo(cxp + Math.cos(ang) * r, cxp + Math.sin(ang) * r);
    else ctx.lineTo(cxp + Math.cos(ang) * r, cxp + Math.sin(ang) * r);
  }
  ctx.closePath();
  ctx.fillStyle = theme.accentGlow;
  ctx.fill();
  if (typeof ctx.fillText === 'function') {
    ctx.font = `900 ${Math.round(M(rc * 0.5))}px Impact, "Arial Black", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isVr ? '#07041a' : '#1c2444';
    ctx.fillText('K', cxp, cxp + M(rc * 0.03));
  }

  // ---- 5. Checkerboard perimeter apron + border line ----
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, S, S);
  ctx.rect(X(-inner), X(-inner), M(inner * 2), M(inner * 2));
  ctx.clip('evenodd');
  const cell = 3;
  const apA = isVr ? paintMix(theme.roadColor, '#000000', 0.3) : isS16 ? theme.curbA : '#f7f4ec';
  const apB = isVr ? paintMix(theme.roadAltColor, theme.accentGlow, 0.22) : isS16 ? theme.curbB : theme.wallAccent;
  const cn = Math.ceil(hs / cell) + 1;
  for (let gz = -cn; gz < cn; gz++) {
    for (let gx = -cn; gx < cn; gx++) {
      ctx.fillStyle = ((gx + gz) & 1) === 0 ? apA : apB;
      ctx.fillRect(X(gx * cell), X(gz * cell), M(cell) + 1, M(cell) + 1);
    }
  }
  ctx.restore();
  glow(line, 16);
  ctx.strokeStyle = isVr ? line : CEL_INK_CSS;
  ctx.lineWidth = M(0.42);
  ctx.strokeRect(X(-inner), X(-inner), M(inner * 2), M(inner * 2));
  noGlow();
  if (!isVr) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = M(0.18);
    ctx.strokeRect(X(-inner + 0.5), X(-inner + 0.5), M(inner * 2 - 1), M(inner * 2 - 1));
  }

  // ---- 6. Darker aprons around ground-level obstacle footprints ----
  for (const obs of arena.obstacles) {
    if (obs.y - obs.hh > 0.6) continue;
    const pad = obs.isBoost ? 1.1 : 1.7;
    const x0 = X(obs.x - obs.hw - pad);
    const z0 = X(obs.z - obs.hd - pad);
    const w = M((obs.hw + pad) * 2);
    const d = M((obs.hd + pad) * 2);
    paintRoundRect(ctx, x0, z0, w, d, M(1.1));
    if (obs.isBoost) {
      ctx.fillStyle = 'rgba(255,196,40,0.4)';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = M(0.24);
      ctx.stroke();
    } else {
      ctx.fillStyle = isVr ? 'rgba(0,0,0,0.5)' : 'rgba(24,20,40,0.3)';
      ctx.fill();
      glow(obs.color, 14);
      ctx.strokeStyle = obs.isRamp ? '#ffd93d' : isVr ? obs.color : 'rgba(255,255,255,0.85)';
      ctx.lineWidth = M(0.24);
      if (obs.isRamp) ctx.setLineDash([M(1.2), M(0.8)]);
      ctx.stroke();
      ctx.setLineDash([]);
      noGlow();
    }
  }

  // ---- 7. Painted pads under ground item pads ----
  for (const pad of arena.itemPadCoords) {
    if (pad.y > 0.6) continue;
    const px = X(pad.x);
    const pz = X(pad.z);
    ctx.beginPath();
    ctx.arc(px, pz, M(2.9), 0, Math.PI * 2);
    ctx.fillStyle = isVr ? '#07041a' : '#ffffff';
    ctx.fill();
    glow(theme.accentGlow, 16);
    ctx.strokeStyle = isVr ? theme.accentGlow : CEL_INK_CSS;
    ctx.lineWidth = M(0.26);
    ctx.stroke();
    noGlow();
    ctx.beginPath();
    ctx.arc(px, pz, M(2.2), 0, Math.PI * 2);
    ctx.fillStyle = isVr ? paintAlpha(theme.accentGlow, 0.35) : theme.accentGlow;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(px, pz - M(1.15));
    ctx.lineTo(px + M(1.15), pz);
    ctx.lineTo(px, pz + M(1.15));
    ctx.lineTo(px - M(1.15), pz);
    ctx.closePath();
    ctx.fillStyle = isVr ? theme.wallAccent : '#ffffff';
    ctx.fill();
  }

  // ---- 8. Painted start boxes under spawn points (arrow = spawn facing) ----
  for (let i = 0; i < arena.spawnPoints.length; i++) {
    const sp = arena.spawnPoints[i];
    ctx.save();
    ctx.translate(X(sp.x), X(sp.z));
    // Canvas +y is world +z; forward = (sin yaw, cos yaw)
    ctx.rotate(-sp.yaw);
    const bw = M(3.4);
    const bl = M(4.8);
    paintRoundRect(ctx, -bw * 0.5, -bl * 0.5, bw, bl, M(0.5));
    ctx.fillStyle = isVr ? 'rgba(0,0,0,0.55)' : 'rgba(28,36,68,0.82)';
    ctx.fill();
    glow(line, 12);
    ctx.strokeStyle = isVr ? line : '#ffffff';
    ctx.lineWidth = M(0.24);
    ctx.stroke();
    noGlow();
    ctx.beginPath();
    ctx.moveTo(0, bl * 0.36);
    ctx.lineTo(bw * 0.32, -bl * 0.04);
    ctx.lineTo(bw * 0.12, -bl * 0.04);
    ctx.lineTo(bw * 0.12, -bl * 0.34);
    ctx.lineTo(-bw * 0.12, -bl * 0.34);
    ctx.lineTo(-bw * 0.12, -bl * 0.04);
    ctx.lineTo(-bw * 0.32, -bl * 0.04);
    ctx.closePath();
    ctx.fillStyle = zoneColors[i % 4];
    ctx.fill();
    ctx.restore();
  }

  // ---- 9. Soft contact shade where the floor meets the perimeter wall ----
  if (typeof ctx.createLinearGradient === 'function') {
    const depth = M(2.2);
    const sides: Array<[number, number, number, number, number, number, number, number]> = [
      [0, 0, 0, depth, 0, 0, S, depth],
      [0, S, 0, S - depth, 0, S - depth, S, depth],
      [0, 0, depth, 0, 0, 0, depth, S],
      [S, 0, S - depth, 0, S - depth, 0, depth, S],
    ];
    for (const [gx0, gy0, gx1, gy1, rx, ry, rw, rh] of sides) {
      const grad = ctx.createLinearGradient(gx0, gy0, gx1, gy1);
      grad.addColorStop(0, 'rgba(10,8,30,0.42)');
      grad.addColorStop(1, 'rgba(10,8,30,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(rx, ry, rw, rh);
    }
  }

  return finishPaintTexture(canvas, false);
}

/**
 * Near-white painted block skin (tinted by material colour; one tile = 4 m):
 * ultra64 running-bond bricks, super16 chunky bevelled blocks, vr dark panels with bright seams.
 */
function createFortBlockTexture(era: EraId, neon: boolean): THREE.CanvasTexture {
  const S = 256;
  const { canvas, ctx } = createPaintCanvas(S, S);
  if (ctx) {
    if (neon) {
      ctx.fillStyle = '#4a4a58';
      ctx.fillRect(0, 0, S, S);
      for (let py = 0; py < 2; py++) {
        for (let px = 0; px < 2; px++) {
          const x = px * 128;
          const y = py * 128;
          ctx.fillStyle = (px + py) % 2 === 0 ? '#3c3c4a' : '#474756';
          ctx.fillRect(x + 6, y + 6, 116, 116);
          ctx.fillStyle = '#6a6a7c';
          ctx.fillRect(x + 6, y + 6, 116, 5);
          ctx.fillStyle = '#2c2c38';
          ctx.fillRect(x + 6, y + 117, 116, 5);
          ctx.fillStyle = '#d8d8e6';
          ctx.fillRect(x + 22, y + 60, 84, 5);
        }
      }
      ctx.fillStyle = '#ffffff';
      for (let g = 0; g < 2; g++) {
        ctx.fillRect(g * 128 - 2, 0, 5, S);
        ctx.fillRect(0, g * 128 - 2, S, 5);
      }
      ctx.fillRect(S - 3, 0, 3, S);
      ctx.fillRect(0, S - 3, S, 3);
    } else if (era === 'super16') {
      for (let py = 0; py < 2; py++) {
        for (let px = 0; px < 2; px++) {
          const x = px * 128;
          const y = py * 128;
          ctx.fillStyle = '#9c9cae';
          ctx.fillRect(x, y, 128, 128);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(x + 3, y + 3, 122, 122);
          ctx.fillStyle = '#e9e9ef';
          ctx.fillRect(x + 16, y + 16, 109, 109);
          ctx.fillStyle = '#bcbccb';
          ctx.fillRect(x + 3, y + 112, 122, 13);
          ctx.fillRect(x + 112, y + 3, 13, 122);
          ctx.fillStyle = '#d9d9e2';
          ctx.fillRect(x + 16, y + 16, 96, 96);
          ctx.fillStyle = '#f7f7fa';
          ctx.fillRect(x + 28, y + 28, 72, 72);
          ctx.fillStyle = '#c6c6d4';
          ctx.fillRect(x + 54, y + 54, 20, 20);
        }
      }
    } else {
      ctx.fillStyle = '#a4a4b2';
      ctx.fillRect(0, 0, S, S);
      const courseH = 64;
      const brickW = 128;
      for (let row = 0; row < 4; row++) {
        const shift = (row & 1) * 64;
        for (let col = -1; col < 3; col++) {
          const x = col * brickW + shift;
          const y = row * courseH;
          const v = hash01(row * 7.1 + ((col + 4) % 2) * 3.3 + 0.7);
          const tone = Math.round(226 + v * 26);
          ctx.fillStyle = `rgb(${tone},${tone},${tone})`;
          ctx.fillRect(x + 4, y + 4, brickW - 8, courseH - 8);
          ctx.fillStyle = 'rgba(255,255,255,0.75)';
          ctx.fillRect(x + 4, y + 4, brickW - 8, 6);
          ctx.fillStyle = 'rgba(70,70,96,0.3)';
          ctx.fillRect(x + 4, y + courseH - 12, brickW - 8, 8);
        }
      }
    }
  }
  return finishPaintTexture(canvas, true, 4);
}

interface ArenaStadium {
  group: THREE.Group;
  update: (timeSec: number) => void;
}

/** First grandstand step starts this far beyond the perimeter wall's outer face (m). */
const ARENA_STAND_GAP_M = 10.5;
const ARENA_STAND_STEPS = 6;
const ARENA_STAND_STEP_DEPTH_M = 3.4;

/** Outer reach (m from the arena centre, measured to the corners) of the stadium backdrop. */
export function computeArenaBackdropExtent(halfSize: number, wallThickness = 1.6): number {
  const back = halfSize + wallThickness + ARENA_STAND_GAP_M + ARENA_STAND_STEPS * ARENA_STAND_STEP_DEPTH_M + 3;
  return back * Math.SQRT2;
}

/**
 * Stadium backdrop on all four sides of a battle arena, starting >= 10 m beyond the wall:
 * stepped grandstands with a colourful bobbing crowd, back wall + striped roof canopy,
 * "KRUNKED" boards, and four corner floodlight masts with additive glow. Entirely outside
 * the play area (no collision impact). 9 draw calls.
 */
function buildArenaStadium(arena: ArenaDef, tracker: ResourceTracker, wallT: number): ArenaStadium {
  const group = new THREE.Group();
  group.name = 'arena-stadium';
  const hs = arena.halfSize;
  const theme = arena.theme;
  const isVr = arena.era === 'vr' || arena.layoutKind === 'cageManifold';
  const d0 = hs + wallT + ARENA_STAND_GAP_M;
  const stepD = ARENA_STAND_STEP_DEPTH_M;
  const steps = ARENA_STAND_STEPS;
  const firstTop = 5.2;
  const rise = 2.3;
  const L = hs * 2 + 10;
  const topY = firstTop + (steps - 1) * rise;
  const backD = d0 + steps * stepD;
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();

  // Outward directions of the four sides: -Z, +X, +Z, -X
  const sides: ReadonlyArray<readonly [number, number]> = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];

  // --- Structure: steps, back walls, roof slabs, roof columns, mast poles (one instanced box) ---
  interface Slab {
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    color: string;
  }
  const slabs: Slab[] = [];
  const stepA = isVr ? theme.wallColor : '#e4e9f4';
  const stepB = isVr ? theme.roadAltColor : '#c8d0e2';
  const backColor = isVr ? '#0b0620' : '#2a3352';
  const roofColor = isVr ? paintMix(theme.wallAccent, '#000000', 0.45) : theme.curbA;
  const pushSlab = (
    side: readonly [number, number],
    dist: number,
    along: number,
    y: number,
    lenAlong: number,
    h: number,
    depth: number,
    color: string
  ): void => {
    const [ox, oz] = side;
    // Along-wall axis is X for the Z-facing sides and Z for the X-facing sides
    slabs.push({
      x: ox * dist + (ox === 0 ? along : 0),
      y: y + h * 0.5,
      z: oz * dist + (oz === 0 ? along : 0),
      sx: ox === 0 ? lenAlong : depth,
      sy: h,
      sz: oz === 0 ? lenAlong : depth,
      color,
    });
  };
  for (const side of sides) {
    for (let s = 0; s < steps; s++) {
      pushSlab(side, d0 + (s + 0.5) * stepD, 0, 0, L, firstTop + s * rise, stepD, s % 2 === 0 ? stepA : stepB);
    }
    pushSlab(side, backD + 0.6, 0, 0, L, topY + 8.4, 1.2, backColor);
    pushSlab(side, backD - 6.2, 0, topY + 8.6, L + 2, 0.7, 14.5, roofColor);
    for (let c = 0; c < 6; c++) {
      const along = ((c + 0.5) / 6 - 0.5) * L;
      pushSlab(side, backD - 12.6, along, topY - rise * 3, 0.6, 8.6 + rise * 3, 0.6, isVr ? theme.wallAccent : '#f4f6fb');
    }
  }
  const mastD = hs + wallT + ARENA_STAND_GAP_M + 9;
  const mastH = 38;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      slabs.push({ x: sx * mastD, y: mastH * 0.5, z: sz * mastD, sx: 1.5, sy: mastH, sz: 1.5, color: isVr ? theme.wallColor : '#9aa6bd' });
    }
  }
  const slabGeo = tracker.trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const slabMat = tracker.trackMat(
    new THREE.MeshLambertMaterial({
      color: '#ffffff',
      emissive: new THREE.Color(isVr ? theme.wallAccent : '#000000'),
      emissiveIntensity: isVr ? 0.16 : 0,
    })
  );
  const slabMesh = new THREE.InstancedMesh(slabGeo, slabMat, slabs.length);
  for (let i = 0; i < slabs.length; i++) {
    const s = slabs[i];
    dummy.position.set(s.x, s.y, s.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(s.sx, s.sy, s.sz);
    dummy.updateMatrix();
    slabMesh.setMatrixAt(i, dummy.matrix);
    slabMesh.setColorAt(i, tint.set(s.color));
  }
  slabMesh.instanceMatrix.needsUpdate = true;
  if (slabMesh.instanceColor) slabMesh.instanceColor.needsUpdate = true;
  group.add(slabMesh);

  // --- "KRUNKED" boards along each back wall ---
  const boardTex = tracker.trackTex(createBillboardTexture('KRUNKED', theme.accentGlow));
  const boardGeo = tracker.trackGeo(new THREE.PlaneGeometry(15, 5));
  const boardMat = tracker.trackMat(new THREE.MeshBasicMaterial({ map: boardTex }));
  const boardsPerSide = 5;
  const boardMesh = new THREE.InstancedMesh(boardGeo, boardMat, sides.length * boardsPerSide);
  boardMesh.userData.noInk = true;
  let bi = 0;
  for (const [ox, oz] of sides) {
    for (let b = 0; b < boardsPerSide; b++) {
      const along = ((b + 0.5) / boardsPerSide - 0.5) * L;
      dummy.position.set(ox * (backD - 0.1) + (ox === 0 ? along : 0), topY + 4.7, oz * (backD - 0.1) + (oz === 0 ? along : 0));
      // Plane faces +Z by default: turn it to look back at the arena centre
      dummy.rotation.set(0, Math.atan2(-ox, -oz), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      boardMesh.setMatrixAt(bi++, dummy.matrix);
    }
  }
  boardMesh.instanceMatrix.needsUpdate = true;
  group.add(boardMesh);

  // --- Colourful crowd: three interleaved instanced sets that hop out of phase ---
  const crowdGeo = tracker.trackGeo(new THREE.BoxGeometry(0.95, 1.5, 0.7));
  const crowdMat = tracker.trackMat(
    isVr ? new THREE.MeshBasicMaterial({ color: '#ffffff' }) : new THREE.MeshLambertMaterial({ color: '#ffffff' })
  );
  const spacing = 1.9;
  const perRow = Math.floor((L - 4) / spacing);
  const crowdTotal = sides.length * steps * perRow;
  const CROWD_SETS = 3;
  const crowdSets: THREE.InstancedMesh[] = [];
  const setCounts = [0, 0, 0];
  for (let c = 0; c < CROWD_SETS; c++) {
    const mesh = new THREE.InstancedMesh(crowdGeo, crowdMat, Math.ceil(crowdTotal / CROWD_SETS) + 1);
    mesh.userData.noInk = true;
    crowdSets.push(mesh);
    group.add(mesh);
  }
  let person = 0;
  let seated = 0;
  for (let si = 0; si < sides.length; si++) {
    const [ox, oz] = sides[si];
    for (let s = 0; s < steps; s++) {
      const dist = d0 + (s + 0.45) * stepD;
      const y = firstTop + s * rise + 0.75;
      for (let p = 0; p < perRow; p++) {
        const h = hash01(person * 1.37 + si * 11.1 + s * 5.3);
        person++;
        // A few empty seats keep the rows from reading as a solid strip
        if (h < 0.08) continue;
        const along = (p - (perRow - 1) * 0.5) * spacing + (h - 0.5) * 0.5;
        const set = seated++ % CROWD_SETS;
        dummy.position.set(ox * dist + (ox === 0 ? along : 0), y, oz * dist + (oz === 0 ? along : 0));
        dummy.rotation.set(0, Math.atan2(-ox, -oz), 0);
        dummy.scale.set(1, 0.85 + h * 0.3, 1);
        dummy.updateMatrix();
        const mesh = crowdSets[set];
        const idx = setCounts[set]++;
        mesh.setMatrixAt(idx, dummy.matrix);
        mesh.setColorAt(idx, tint.set(CROWD_PALETTE[Math.floor(h * 997) % CROWD_PALETTE.length]));
      }
    }
  }
  for (let c = 0; c < CROWD_SETS; c++) {
    const mesh = crowdSets[c];
    mesh.count = setCounts[c];
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  // --- Floodlight heads + additive glow on the four corner masts ---
  const headGeo = tracker.trackGeo(new THREE.BoxGeometry(9.5, 5.2, 1.1));
  const headMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: isVr ? theme.accentGlow : '#fff7d6' }));
  const headMesh = new THREE.InstancedMesh(headGeo, headMat, 4);
  headMesh.userData.noInk = true;
  const glowGeo = tracker.trackGeo(new THREE.IcosahedronGeometry(1, 1));
  const makeGlowMat = (opacity: number): THREE.MeshBasicMaterial =>
    tracker.trackMat(
      new THREE.MeshBasicMaterial({
        color: isVr ? theme.accentGlow : '#fff2b8',
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
  const glowInnerMat = makeGlowMat(0.34);
  const glowOuterMat = makeGlowMat(0.14);
  const glowInner = new THREE.InstancedMesh(glowGeo, glowInnerMat, 4);
  const glowOuter = new THREE.InstancedMesh(glowGeo, glowOuterMat, 4);
  let mi = 0;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * mastD;
      const z = sz * mastD;
      dummy.position.set(x, mastH + 1.6, z);
      dummy.rotation.set(0.3, Math.atan2(-x, -z), 0, 'YXZ');
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      headMesh.setMatrixAt(mi, dummy.matrix);
      dummy.rotation.set(0, 0, 0, 'XYZ');
      dummy.scale.setScalar(6.5);
      dummy.updateMatrix();
      glowInner.setMatrixAt(mi, dummy.matrix);
      dummy.scale.setScalar(12);
      dummy.updateMatrix();
      glowOuter.setMatrixAt(mi, dummy.matrix);
      mi++;
    }
  }
  headMesh.instanceMatrix.needsUpdate = true;
  glowInner.instanceMatrix.needsUpdate = true;
  glowOuter.instanceMatrix.needsUpdate = true;
  group.add(headMesh, glowInner, glowOuter);

  // Ink only the big structural silhouettes (crowd / boards / lamps stay clean)
  addInkHulls(slabMesh, tracker.cel);

  return {
    group,
    update(timeSec: number): void {
      for (let c = 0; c < crowdSets.length; c++) {
        const hop = Math.max(0, Math.sin(timeSec * 6.4 + c * 2.1));
        crowdSets[c].position.y = hop * hop * 0.42;
      }
      const flicker = 0.5 + 0.5 * Math.sin(timeSec * 2.2);
      glowInnerMat.opacity = 0.28 + 0.1 * flicker;
      glowOuterMat.opacity = 0.11 + 0.05 * flicker;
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

  // Crisp painted edge lines just inside both curbs (solid geometry: never blurs like texels)
  const isVrTrack = track.era === 'vr';
  const paintOpts = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 };
  const edgePaintMat = tracker.trackMat(
    isVrTrack
      ? new THREE.MeshBasicMaterial({ color: theme.roadLineColor, ...paintOpts })
      : new THREE.MeshLambertMaterial({ color: theme.roadLineColor, ...paintOpts })
  );
  const paintInner = 0.8;
  const paintOuter = 0.24;
  const paintLift = 0.011;
  for (const side of [-1, 1] as const) {
    const paintGeo = tracker.trackGeo(
      buildClosedRibbonGeometry(
        samples,
        (sm, _, out) => {
          const off = side === -1 ? -(sm.halfWidth - paintOuter) : sm.halfWidth - paintInner;
          out.set(sm.x + sm.rx * off + sm.nx * paintLift, sm.y + sm.ry * off + sm.ny * paintLift, sm.z + sm.rz * off + sm.nz * paintLift);
        },
        (sm, _, out) => {
          const off = side === -1 ? -(sm.halfWidth - paintInner) : sm.halfWidth - paintOuter;
          out.set(sm.x + sm.rx * off + sm.nx * paintLift, sm.y + sm.ry * off + sm.ny * paintLift, sm.z + sm.rz * off + sm.nz * paintLift);
        },
        4.5,
        undefined,
        (sm) => sm.surface === GroundType.Pitfall
      )
    );
    root.add(new THREE.Mesh(paintGeo, edgePaintMat));
  }

  // Vibrant 3-tone apron band sloping from each curb's outer edge down onto the shoulder
  // (skipped over Pitfall gaps, behind guardrails and where the shoulder is too narrow)
  const APRON_BAND_W = 2.6;
  const flatGround = Boolean(theme.flatMode7);
  const apronTex = tracker.trackTex(createApronBandTexture(theme, track.era));
  const apronOpts = { map: apronTex, side: THREE.DoubleSide, ...paintOpts };
  const apronMat = tracker.trackMat(
    isVrTrack ? new THREE.MeshBasicMaterial(apronOpts) : new THREE.MeshLambertMaterial(apronOpts)
  );
  for (const side of [-1, 1] as const) {
    const blocked = (sm: SplineSample): boolean =>
      sm.surface === GroundType.Pitfall ||
      (side === -1 ? sm.wallLeft : sm.wallRight) ||
      sm.offroadMargin < 1.8;
    if (samples.every(blocked)) continue;
    // u = 0 on the curb side for BOTH sides (the -R side is wound backwards: DoubleSide)
    const apronGeo = tracker.trackGeo(
      buildClosedRibbonGeometry(
        samples,
        (sm, _, out) => {
          const off = side * (sm.halfWidth + curbW - 0.03);
          const h = curbH * 0.6;
          out.set(sm.x + sm.rx * off + sm.nx * h, sm.y + sm.ry * off + sm.ny * h, sm.z + sm.rz * off + sm.nz * h);
        },
        (sm, _, out) => {
          const w = Math.max(0.3, Math.min(APRON_BAND_W, sm.offroadMargin - 0.45));
          const off = side * (sm.halfWidth + curbW + w);
          const drop = shoulderDropAt(sm, w, flatGround) - 0.035;
          out.set(sm.x + sm.rx * off, sm.y + sm.ry * off - drop, sm.z + sm.rz * off);
        },
        6.0,
        undefined,
        (sm, next) => blocked(sm) || blocked(next)
      )
    );
    root.add(new THREE.Mesh(apronGeo, apronMat));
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
  const vistaExtent = computeTrackVistaExtent(compiled);
  const groundTex = tracker.trackTex(createOffroadTexture(theme, track.era));
  groundTex.repeat.set(119, 119);
  // 2100 m, centred on the track: reaches under the far vista landmarks, yet its rim stays
  // inside the 1300 m camera far plane from any point of the lap
  const groundPlaneGeo = tracker.trackGeo(new THREE.PlaneGeometry(2100, 2100));
  groundPlaneGeo.rotateX(-Math.PI / 2);
  const groundPlaneMat = tracker.trackMat(
    new THREE.MeshLambertMaterial({
      map: groundTex,
      color: theme.flatMode7 ? '#ffffff' : '#d2d8e8',
    })
  );
  const groundPlane = new THREE.Mesh(groundPlaneGeo, groundPlaneMat);
  groundPlane.position.set(vistaExtent.cx, theme.flatMode7 ? -0.18 : minY - 6.5, vistaExtent.cz);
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

  // 11. Festive roadside dressing (flag poles, bunting, bush / blossom clusters), kept clear of
  // every scenery prop and corner board
  const dressingAvoid: SceneryFootprint[] = sceneryCtrl.footprints.slice();
  for (const sign of computeCornerSignPlacements(compiled, sceneryCtrl.footprints)) {
    dressingAvoid.push({ x: sign.x, z: sign.z, r: TURN_SIGN_RADIUS });
  }
  const dressing = buildRoadsideDressing(track, compiled, tracker, dressingAvoid);
  root.add(dressing.group);

  // 12. Distant 3D vista ring (3D Arcade look; the 2D Retro pixel sky hides it)
  const vista = buildVistaRing({
    era: track.era,
    theme,
    tracker,
    cx: vistaExtent.cx,
    cz: vistaExtent.cz,
    extentRadius: vistaExtent.radius,
    baseY: groundPlane.position.y,
    seed: hashString(track.id),
    heightMul: 1,
  });
  root.add(vista.group);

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
      dressing.update(timeSec);
      vista.update(timeSec);
    },
    setVistaStyle(painted: boolean): void {
      vista.group.visible = painted;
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
  const isVr = arena.era === 'vr' || arena.layoutKind === 'cageManifold';
  const zoneColors = getArenaZoneColors(arena);
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  const whiteColor = new THREE.Color('#ffffff');

  // 1. Painted court floor: one large texture mapped 1:1 onto the play area
  const floorTex = tracker.trackTex(createArenaCourtTexture(arena, zoneColors));
  const floorGeo = tracker.trackGeo(new THREE.PlaneGeometry(hs * 2, hs * 2));
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = tracker.trackMat(
    isVr
      ? new THREE.MeshLambertMaterial({
          map: floorTex,
          emissive: new THREE.Color('#ffffff'),
          emissiveMap: floorTex,
          emissiveIntensity: 0.62,
        })
      : new THREE.MeshLambertMaterial({ map: floorTex })
  );
  root.add(new THREE.Mesh(floorGeo, floorMat));

  // Extended surrounding ground skirt (zero void tears outside arena walls, out to the vista ring)
  const skirtTex = tracker.trackTex(createOffroadTexture(theme, arena.era));
  skirtTex.repeat.set(105, 105);
  const skirtGeo = tracker.trackGeo(new THREE.PlaneGeometry(2100, 2100));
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

  // 2. Multi-tier perimeter walls (collision plane stays at +/-halfSize: the base tier's inner
  // face) — coloured block base, glowing trim band, set-back upper tier, crenellation teeth
  const wallT = 1.6;
  const WALL_BASE_H = 2.6;
  const WALL_BAND_H = 0.42;
  const WALL_UPPER_H = 2.1;
  const WALL_TOOTH_H = 1.0;
  const WALL_UPPER_SETBACK = 0.35;
  const upperY0 = WALL_BASE_H + WALL_BAND_H;
  const wallTopY = upperY0 + WALL_UPPER_H;
  const BLOCK_TILE_M = 4;
  const blockTex = tracker.trackTex(createFortBlockTexture(arena.era, isVr));
  const makeBlockMat = (color: THREE.ColorRepresentation, glow: number): THREE.MeshLambertMaterial =>
    tracker.trackMat(
      isVr
        ? new THREE.MeshLambertMaterial({
            map: blockTex,
            color,
            emissive: new THREE.Color(color),
            emissiveMap: blockTex,
            emissiveIntensity: glow,
          })
        : new THREE.MeshLambertMaterial({ map: blockTex, color })
    );
  const makeBlockGeo = (w: number, h: number, d: number): THREE.BoxGeometry => {
    const geo = tracker.trackGeo(new THREE.BoxGeometry(w, h, d));
    scaleBoxFaceUvs(geo, w, h, d, BLOCK_TILE_M);
    return geo;
  };
  const baseTint = isVr
    ? new THREE.Color(theme.wallColor).lerp(new THREE.Color(theme.wallAccent), 0.35)
    : new THREE.Color(theme.wallAccent).lerp(whiteColor, 0.08);
  const baseWallMat = makeBlockMat(baseTint, 0.55);
  const upperWallMat = makeBlockMat(theme.wallColor, 0.4);
  // Plain (untextured) wall-coloured trim: plinths, teeth, tower slabs
  const wallMat = tracker.trackMat(
    new THREE.MeshLambertMaterial({
      color: theme.wallColor,
      emissive: new THREE.Color(isVr ? theme.wallAccent : '#000000'),
      emissiveIntensity: isVr ? 0.35 : 0,
    })
  );
  const wallEdgeMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: theme.wallAccent }));
  const trimGlowMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: theme.accentGlow }));

  const nsLen = hs * 2 + wallT * 2;
  const ewLen = hs * 2;
  const upperT = wallT - WALL_UPPER_SETBACK;
  const nsBaseGeo = makeBlockGeo(nsLen, WALL_BASE_H, wallT);
  const ewBaseGeo = makeBlockGeo(wallT, WALL_BASE_H, ewLen);
  const nsUpperGeo = makeBlockGeo(nsLen, WALL_UPPER_H, upperT);
  const ewUpperGeo = makeBlockGeo(upperT, WALL_UPPER_H, ewLen);
  const wallMid = hs + wallT * 0.5;
  const upperMid = hs + WALL_UPPER_SETBACK + upperT * 0.5;

  // Untextured trim is batched into three instanced unit-box sets (one draw call each):
  // [x, y, z, sizeX, sizeY, sizeZ]
  type BoxSpec = readonly [number, number, number, number, number, number];
  const plainBoxes: BoxSpec[] = []; // wall-coloured: crenellation teeth, tower slabs, fort plinths
  const edgeBoxes: BoxSpec[] = []; // accent: wall caps, fort trim caps
  const glowBoxes: BoxSpec[] = []; // glowing trim bands

  const placeWallPair = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number, mid: number, alongX: boolean): void => {
    const pair = new THREE.InstancedMesh(geo, mat, 2);
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(alongX ? 0 : s * mid, y, alongX ? s * mid : 0);
      dummy.updateMatrix();
      pair.setMatrixAt(i, dummy.matrix);
    }
    pair.instanceMatrix.needsUpdate = true;
    root.add(pair);
  };
  placeWallPair(nsBaseGeo, baseWallMat, WALL_BASE_H * 0.5, wallMid, true);
  placeWallPair(ewBaseGeo, baseWallMat, WALL_BASE_H * 0.5, wallMid, false);
  placeWallPair(nsUpperGeo, upperWallMat, upperY0 + WALL_UPPER_H * 0.5, upperMid, true);
  placeWallPair(ewUpperGeo, upperWallMat, upperY0 + WALL_UPPER_H * 0.5, upperMid, false);
  const bandY = WALL_BASE_H + WALL_BAND_H * 0.5;
  for (const s of [-1, 1]) {
    glowBoxes.push([0, bandY, s * wallMid, nsLen + 0.1, WALL_BAND_H, wallT + 0.22]);
    glowBoxes.push([s * wallMid, bandY, 0, wallT + 0.22, WALL_BAND_H, ewLen]);
    edgeBoxes.push([0, wallTopY + 0.1, s * upperMid, nsLen, 0.2, upperT + 0.16]);
    edgeBoxes.push([s * upperMid, wallTopY + 0.1, 0, upperT + 0.16, 0.2, ewLen]);
  }

  // Crenellation teeth along the top of all four walls (perimeter only)
  const toothLen = 1.7;
  const toothPitch = 3.4;
  const teethPerSide = Math.max(2, Math.floor((hs * 2 - 6) / toothPitch));
  const toothY = wallTopY + 0.2 + WALL_TOOTH_H * 0.5;
  for (const s of [-1, 1]) {
    for (let i = 0; i < teethPerSide; i++) {
      const along = (i - (teethPerSide - 1) * 0.5) * toothPitch;
      plainBoxes.push([along, toothY, s * upperMid, toothLen, WALL_TOOTH_H, upperT]);
      plainBoxes.push([s * upperMid, toothY, along, upperT, WALL_TOOTH_H, toothLen]);
    }
  }

  // Four taller roofed corner towers in their quadrant colours, each flying a flag
  const TOWER_W = 5.2;
  const TOWER_H = 12.6;
  const ROOF_H = 4.8;
  const towerMid = hs + 2.0;
  const towerGeo = makeBlockGeo(TOWER_W, TOWER_H, TOWER_W);
  const roofGeo = tracker.trackGeo(new THREE.ConeGeometry(TOWER_W * 0.86, ROOF_H, 4, 1));
  roofGeo.rotateY(Math.PI / 4);
  // Roofs take their quadrant colour per instance (self-lit in the VR cages)
  const roofMat = tracker.trackMat(
    isVr
      ? new THREE.MeshBasicMaterial({ color: '#ffffff' })
      : new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true })
  );
  const towerBodies = new THREE.InstancedMesh(towerGeo, upperWallMat, 4);
  const towerRoofs = new THREE.InstancedMesh(roofGeo, roofMat, 4);
  let towerIdx = 0;
  const mastGeo = tracker.trackGeo(new THREE.CylinderGeometry(0.1, 0.13, 1, 6));
  mastGeo.translate(0, 0.5, 0);
  const mastMat = tracker.trackMat(new THREE.MeshLambertMaterial({ color: isVr ? '#3a2a78' : '#f4f6fb' }));
  const flagItems: FlutterItem[] = [];
  const pennantItems: FlutterItem[] = [];
  const masts: Array<{ x: number; y: number; z: number; h: number }> = [];
  const stringPts: number[] = [];
  const windYaw = hash01(hashString(arena.id) * 0.611 + 2.2) * Math.PI * 2;
  const festive = [theme.curbA, theme.accentGlow, theme.curbB, theme.wallAccent, '#ffffff'];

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
  const roofTopY = TOWER_H + 0.55 + ROOF_H;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const tx = sx * towerMid;
      const tz = sz * towerMid;
      const zone = zoneColors[(sx < 0 ? 0 : 1) + (sz < 0 ? 0 : 2)];
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(tx, TOWER_H * 0.5, tz);
      dummy.updateMatrix();
      towerBodies.setMatrixAt(towerIdx, dummy.matrix);
      dummy.position.set(tx, TOWER_H + 0.55 + ROOF_H * 0.5, tz);
      dummy.updateMatrix();
      towerRoofs.setMatrixAt(towerIdx, dummy.matrix);
      towerRoofs.setColorAt(towerIdx, tint.set(zone));
      towerIdx++;
      glowBoxes.push([tx, bandY, tz, TOWER_W + 0.3, WALL_BAND_H, TOWER_W + 0.3]);
      plainBoxes.push([tx, TOWER_H + 0.275, tz, TOWER_W + 1.0, 0.55, TOWER_W + 1.0]);

      const flagPoleH = 5.4;
      masts.push({ x: tx, y: roofTopY - 0.6, z: tz, h: flagPoleH + 0.6 });
      flagItems.push({
        x: tx,
        y: roofTopY + flagPoleH - 1.25,
        z: tz,
        yaw: windYaw,
        sx: 3.6,
        sy: 2.1,
        phase: sx * 1.7 + sz * 2.9,
        color: zone,
      });

      if (isVr) {
        // Cyber cages keep their hovering beacon crystals + energy rings beside each spire
        const by = roofTopY + 9.4;
        const crystal = new THREE.Mesh(beaconGeo, accentMat);
        crystal.position.set(tx, by, tz);
        root.add(crystal);
        const ring = new THREE.Mesh(beaconRingGeo, beaconRingMat);
        ring.position.set(tx, by, tz);
        root.add(ring);
        beacons.push({ crystal, ring, baseY: by });
      }
    }
  }

  towerBodies.instanceMatrix.needsUpdate = true;
  towerRoofs.instanceMatrix.needsUpdate = true;
  if (towerRoofs.instanceColor) towerRoofs.instanceColor.needsUpdate = true;
  root.add(towerBodies, towerRoofs);

  // Wall-top flag poles joined (pole to pole, tower to tower) by sagging pennant strings,
  // plus heraldic banners hanging on the inner face of the upper tier
  const POLES_PER_SIDE = 4;
  const wallPoleH = 4.6;
  const stringY = wallTopY + wallPoleH - 0.5;
  const bannerItems: Array<{ x: number; z: number; yaw: number; color: string }> = [];
  // Outward directions of the four sides: -Z, +X, +Z, -X
  const wallSides: ReadonlyArray<readonly [number, number]> = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];
  for (let si = 0; si < wallSides.length; si++) {
    const [ox, oz] = wallSides[si];
    const at = (along: number, dist: number, out: { x: number; z: number }): void => {
      out.x = ox * dist + (ox === 0 ? along : 0);
      out.z = oz * dist + (oz === 0 ? along : 0);
    };
    const pt = { x: 0, z: 0 };
    const anchors: number[] = [-towerMid + TOWER_W * 0.5];
    for (let p = 0; p < POLES_PER_SIDE; p++) {
      const along = ((p + 1) / (POLES_PER_SIDE + 1) - 0.5) * 2 * hs;
      anchors.push(along);
      at(along, upperMid, pt);
      masts.push({ x: pt.x, y: wallTopY, z: pt.z, h: wallPoleH });
      flagItems.push({
        x: pt.x,
        y: wallTopY + wallPoleH - 0.95,
        z: pt.z,
        yaw: windYaw,
        sx: 2.5,
        sy: 1.5,
        phase: si * 3.1 + p * 1.3,
        color: festive[(si + p) % festive.length],
      });
    }
    anchors.push(towerMid - TOWER_W * 0.5);
    // Pennant yaw: pennant width (local X) runs along the wall
    const pennantYaw = ox === 0 ? 0 : Math.PI / 2;
    for (let a = 0; a + 1 < anchors.length; a++) {
      const from = anchors[a];
      const to = anchors[a + 1];
      const span = to - from;
      const count = Math.max(3, Math.floor(span / 1.7));
      const SEG = 8;
      for (let k = 0; k < SEG; k++) {
        for (const u of [k / SEG, (k + 1) / SEG]) {
          at(from + span * u, upperMid, pt);
          stringPts.push(pt.x, stringY - (0.25 - (u - 0.5) * (u - 0.5)) * 4.4, pt.z);
        }
      }
      for (let k = 0; k < count; k++) {
        const u = (k + 0.5) / count;
        at(from + span * u, upperMid, pt);
        pennantItems.push({
          x: pt.x,
          y: stringY - (0.25 - (u - 0.5) * (u - 0.5)) * 4.4 - 0.03,
          z: pt.z,
          yaw: pennantYaw,
          sx: 0.78,
          sy: 0.98,
          phase: si * 2.3 + a * 1.1 + k * 0.8,
          color: festive[(k + a + si) % festive.length],
        });
      }
    }
    const BANNERS = 6;
    for (let b = 0; b < BANNERS; b++) {
      const along = ((b + 0.5) / BANNERS - 0.5) * 2 * (hs - 7);
      at(along, hs + WALL_UPPER_SETBACK - 0.04, pt);
      bannerItems.push({ x: pt.x, z: pt.z, yaw: Math.atan2(-ox, -oz), color: zoneColors[(b + si) % 4] });
    }
  }

  const mastMesh = new THREE.InstancedMesh(mastGeo, mastMat, masts.length);
  for (let i = 0; i < masts.length; i++) {
    const mst = masts[i];
    dummy.position.set(mst.x, mst.y, mst.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, mst.h, 1);
    dummy.updateMatrix();
    mastMesh.setMatrixAt(i, dummy.matrix);
  }
  mastMesh.instanceMatrix.needsUpdate = true;
  root.add(mastMesh);

  const flagTex = tracker.trackTex(createPennantFlagTexture());
  const clothMat = tracker.trackMat(new THREE.MeshBasicMaterial({ map: flagTex, side: THREE.DoubleSide }));
  const flagSet = buildFlutterMesh(flagItems, tracker.trackGeo(createFlagGeometry()), clothMat, 'flag');
  if (flagSet) root.add(flagSet.mesh);
  const pennantMat = tracker.trackMat(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const pennantSet = buildFlutterMesh(pennantItems, tracker.trackGeo(createPennantGeometry()), pennantMat, 'pennant');
  if (pennantSet) root.add(pennantSet.mesh);

  const stringGeo = tracker.trackGeo(new THREE.BufferGeometry());
  stringGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(stringPts), 3));
  const stringMat = tracker.trackMat(
    new THREE.LineBasicMaterial({ color: isVr ? theme.accentGlow : '#2b3042' })
  );
  root.add(new THREE.LineSegments(stringGeo, stringMat));

  const bannerGeo = tracker.trackGeo(new THREE.PlaneGeometry(2.7, 1.75));
  const bannerMesh = new THREE.InstancedMesh(bannerGeo, clothMat, bannerItems.length);
  bannerMesh.userData.noInk = true;
  for (let i = 0; i < bannerItems.length; i++) {
    const b = bannerItems[i];
    dummy.position.set(b.x, upperY0 + WALL_UPPER_H * 0.5 + 0.05, b.z);
    dummy.rotation.set(0, b.yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    bannerMesh.setMatrixAt(i, dummy.matrix);
    bannerMesh.setColorAt(i, tint.set(b.color));
  }
  bannerMesh.instanceMatrix.needsUpdate = true;
  if (bannerMesh.instanceColor) bannerMesh.instanceColor.needsUpdate = true;
  root.add(bannerMesh);

  // 3. Arena Obstacles (Forts, Ramps with glowing launch lips, Boost Pads with neon edge strips)
  // Collision footprints / top heights are exactly the ArenaDef boxes: only the skin changed.
  const boostTex = tracker.trackTex(createBoostPadTexture(arena.era));
  const boostMat = tracker.trackMat(new THREE.MeshBasicMaterial({ map: boostTex }));
  const boostEdgeMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#00f5ff' }));
  const rampTex = tracker.trackTex(createRampTexture(theme));
  const rampMat = tracker.trackMat(new THREE.MeshLambertMaterial({ map: rampTex }));
  const rampLipMat = tracker.trackMat(new THREE.MeshBasicMaterial({ color: '#ffd93d' }));

  const fortGeoCache = new Map<string, THREE.BoxGeometry>();
  const fortMatCache = new Map<string, THREE.MeshLambertMaterial>();
  const fortBlocks: Array<{ x: number; y: number; z: number; hw: number; hh: number; hd: number; color: string }> = [];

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
      // Painted brick / panel skin tinted by the fort colour, UVs scaled per face (4 m tiles)
      const geoKey = `${obs.hw}_${obs.hh}_${obs.hd}`;
      let boxGeo = fortGeoCache.get(geoKey);
      if (!boxGeo) {
        boxGeo = makeBlockGeo(obs.hw * 2, obs.hh * 2, obs.hd * 2);
        fortGeoCache.set(geoKey, boxGeo);
      }
      let boxMat = fortMatCache.get(obs.color);
      if (!boxMat) {
        boxMat = makeBlockMat(obs.color, 0.45);
        fortMatCache.set(obs.color, boxMat);
      }
      const mesh = new THREE.Mesh(boxGeo, boxMat);
      mesh.position.set(obs.x, centerY, obs.z);
      root.add(mesh);
      fortBlocks.push({ x: obs.x, y: centerY, z: obs.z, hw: obs.hw, hh: obs.hh, hd: obs.hd, color: obs.color });
    }
  }

  // Fort dressing, instanced across every block: grounded plinth strip, luminous trim cap,
  // and a lighter painted deck inset on top
  if (fortBlocks.length > 0) {
    const deckGeo = tracker.trackGeo(new THREE.PlaneGeometry(1, 1));
    deckGeo.rotateX(-Math.PI / 2);
    const deckMat = tracker.trackMat(
      new THREE.MeshLambertMaterial({
        color: '#ffffff',
        emissive: new THREE.Color(isVr ? '#ffffff' : '#000000'),
        emissiveIntensity: isVr ? 0.12 : 0,
      })
    );
    const decks = new THREE.InstancedMesh(deckGeo, deckMat, fortBlocks.length);
    decks.userData.noInk = true;
    for (let i = 0; i < fortBlocks.length; i++) {
      const f = fortBlocks[i];
      plainBoxes.push([f.x, Math.max(0.18, f.y - f.hh + 0.18), f.z, f.hw * 2 + 0.3, 0.36, f.hd * 2 + 0.3]);
      edgeBoxes.push([f.x, f.y + f.hh + 0.12, f.z, f.hw * 2 + 0.14, 0.24, f.hd * 2 + 0.14]);
      dummy.rotation.set(0, 0, 0);
      dummy.position.set(f.x, f.y + f.hh + 0.25, f.z);
      dummy.scale.set(Math.max(0.2, f.hw * 2 - 0.7), 1, Math.max(0.2, f.hd * 2 - 0.7));
      dummy.updateMatrix();
      decks.setMatrixAt(i, dummy.matrix);
      decks.setColorAt(i, tint.set(f.color).lerp(whiteColor, isVr ? 0.12 : 0.58));
    }
    decks.instanceMatrix.needsUpdate = true;
    if (decks.instanceColor) decks.instanceColor.needsUpdate = true;
    root.add(decks);
  }

  const unitBoxGeo = tracker.trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const addBoxSet = (specs: readonly BoxSpec[], mat: THREE.Material): void => {
    if (specs.length === 0) return;
    const mesh = new THREE.InstancedMesh(unitBoxGeo, mat, specs.length);
    for (let i = 0; i < specs.length; i++) {
      const b = specs[i];
      dummy.rotation.set(0, 0, 0);
      dummy.position.set(b[0], b[1], b[2]);
      dummy.scale.set(b[3], b[4], b[5]);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    root.add(mesh);
  };
  addBoxSet(plainBoxes, wallMat);
  addBoxSet(edgeBoxes, wallEdgeMat);
  addBoxSet(glowBoxes, trimGlowMat);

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

  // 6. Stadium backdrop (>= 10 m beyond the wall) and the distant vista ring beyond it.
  // Added after the ink pass: each inks only its own big silhouettes.
  const stadium = buildArenaStadium(arena, tracker, wallT);
  root.add(stadium.group);
  const vista = buildVistaRing({
    era: arena.era,
    theme,
    tracker,
    cx: 0,
    cz: 0,
    extentRadius: computeArenaBackdropExtent(hs, wallT),
    baseY: -0.35,
    seed: hashString(arena.id),
    heightMul: 1.5,
  });
  root.add(vista.group);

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
  const cTrimA = new THREE.Color(theme.accentGlow);
  const cTrimB = new THREE.Color(theme.accentGlow).lerp(whiteColor, 0.45);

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

      // Breathing glow on the perimeter trim band + centre ring accent
      trimGlowMat.color.lerpColors(cTrimA, cTrimB, 0.5 + 0.5 * Math.sin(timeSec * 2.4));
      cShiftA.setHSL(
        (baseAccentHsl.h + Math.sin(timeSec * 0.9) * 0.04 + 1) % 1,
        Math.min(1, baseAccentHsl.s + 0.05),
        Math.min(0.82, baseAccentHsl.l + 0.08 * Math.sin(timeSec * 4.0))
      );
      accentMat.color.copy(cShiftA);

      // Fluttering tower / wall flags, swinging pennant strings, cheering stands, drifting vista
      if (flagSet) flagSet.update(timeSec);
      if (pennantSet) pennantSet.update(timeSec);
      stadium.update(timeSec);
      vista.update(timeSec);

      // VR corner tower beacons: lively vertical bob + rotating glowing energy rings!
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
    setVistaStyle(painted: boolean): void {
      vista.group.visible = painted;
    },
    dispose(): void {
      disposeInstancedMeshes(root);
      tracker.disposeAll();
    },
  };
}
