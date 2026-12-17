// ============================================================================
// KRUNKED KARTZ — 3D TROPHY ROOM & PODIUM SHOWCASE SCENE
// Grand curved 12-pedestal illuminated Trophy Hall semicircle around a rotating
// selected-racer showcase turntable (live rig or 25-angle Retro sheets), with metallic
// Bronze / Silver / Gold / radiant prism Master Cup trophies, subtle empty
// glass pedestal slots for unearned cups, floating luminous Mission Medal
// star plaques, a pooled celebration sparkle field, sweeping stage spotlight
// cones, animated turntable chase-light pips, and pulsing showroom floor rings.
//
// Cel-ink showroom pass: every lit surface runs a stepped (posterised) Phong
// ramp with hard glints and the two-tone 'studio' Fresnel rim the hero karts
// wear; pedestals, cups, medal plaques, pillars and the turntable carry
// inverted-hull ink outlines; the turntable top is dark mirror glass over a
// hollow well showing a real mirrored-kart reflection; and the glossy floor
// catches a neon reflection streak under every pedestal.
// Zero per-frame allocations!
// ============================================================================

import * as THREE from 'three';
import {
  type CharacterDef,
  type KartStyle,
  type TrophyRank,
} from '../contracts/index.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { KartModelManager } from './kartModels.js';
import { CEL_INK_HEX, HERO_CEL_PALETTES } from './kartGlbLoader.js';
import {
  createReflectionKartModels,
  createShowcaseKartView,
  createStageGlossMaterial,
} from './kartTurntable.js';
import { CUPS, MISSIONS } from '../data/index.js';
import type { PackManager } from '../assets/packManager.js';
import {
  computeKartAngleSlice,
  createKartShaderMaterial,
  createNearestTextureFromAsset,
  inspectSpritesheetAsset,
  setKartMaterialCell,
} from './kartSprites.js';

/** Hero karts carry their own studio key/fill (kartGlbLoader) and ignore the showroom's coloured
 *  point lights; the dark room just wants the PMREM reflections a touch lighter than Character Select. */
const TROPHY_STUDIO_ENV_SCALE = 0.7;

const GALLERY_PEDESTAL_COUNT = 12;
const SPARKLE_COUNT = 84;

/** Turntable glass top (world metres) and the kart scale standing on it. */
const TURNTABLE_TOP_RADIUS = 2.48;
const TURNTABLE_GLASS_Y = 0.69;
const TURNTABLE_KART_Y = 0.7;
const TURNTABLE_KART_SCALE = 1.45;

// ============================================================================
// CEL-INK SHOWROOM MATERIALS
// ============================================================================

function glslVec3(hex: number): string {
  const c = new THREE.Color().setHex(hex);
  return `vec3( ${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)} )`;
}

/**
 * Replaces MeshPhong's smooth light sum with the cel-ink look: luminance-stepped
 * diffuse (light hue kept), two-step hard glints scaled by the material's specular, and the studio two-tone
 * Fresnel rim (cool on camera-right, warm on camera-left; never on flat tops).
 */
const CEL_PHONG_OUTGOING = /* glsl */ `
	vec3 celDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
	float celAlbedo = max( dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) ), 0.002 );
	float celLevel = dot( celDiffuse, vec3( 0.299, 0.587, 0.114 ) ) / celAlbedo * 3.5;
	float celEdge = clamp( fwidth( celLevel ) * 1.5, 0.001, 0.5 );
	float celStep = floor( celLevel ) + smoothstep( 1.0 - celEdge, 1.0, fract( celLevel ) ) + 0.6;
	celDiffuse *= celStep / max( celLevel, 0.001 );
	vec3 celSpec = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
	float celSpecLum = dot( celSpec, vec3( 0.299, 0.587, 0.114 ) );
	celSpec *= ( smoothstep( 0.5, 0.6, celSpecLum ) * 0.5 + smoothstep( 1.8, 2.0, celSpecLum ) * 0.5 ) / max( celSpecLum, 0.001 );
	// Glint strength follows the material: near-white specular (cup metal) pops, navy props stay calm
	celSpec *= clamp( dot( specular, vec3( 0.299, 0.587, 0.114 ) ) * 1.2, 0.0, 1.0 );
	#ifdef CEL_SOFT_GLINT
		celSpec *= 0.5;
	#endif
	float celNdv = clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
	float celFlat = abs( dot( normal, normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ) ) );
	float celRim = ( 1.0 - smoothstep( 0.24, 0.3, celNdv ) ) * ( 1.0 - smoothstep( 0.6, 0.85, celFlat ) );
	vec3 celRimColor = normal.x >= 0.0 ? ${glslVec3(HERO_CEL_PALETTES.studio.rimA)} : ${glslVec3(HERO_CEL_PALETTES.studio.rimB)};
	vec3 outgoingLight = celDiffuse + celSpec + celRimColor * ( celRim * 0.42 ) + totalEmissiveRadiance;
`;

function onCelPhongCompile(shader: { fragmentShader: string }): void {
  // Unknown shader layout (future three): leave the stock smooth Phong untouched
  shader.fragmentShader = shader.fragmentShader.replace(/vec3 outgoingLight = [^;]+;/, CEL_PHONG_OUTGOING);
}

function celPhongCacheKey(): string {
  return 'kk-trophy-cel-phong';
}

/** Opts an opaque Phong material into the stepped cel-ink ramp (one shared program variant). */
function celPhong(params: THREE.MeshPhongMaterialParameters): THREE.MeshPhongMaterial {
  const mat = new THREE.MeshPhongMaterial(params);
  mat.onBeforeCompile = onCelPhongCompile;
  mat.customProgramCacheKey = celPhongCacheKey;
  return mat;
}

const INK_VERT = /* glsl */ `
void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  vec3 n = normalize( normalMatrix * normal );
  // ~3 px inverted-hull silhouette at showroom distances (world width grows with view depth)
  mv.xyz += n * clamp( -mv.z * 0.0022, 0.012, 0.07 );
  gl_Position = projectionMatrix * mv;
}
`;

const INK_FRAG = /* glsl */ `
uniform vec3 uInk;
void main() {
  gl_FragColor = vec4( uInk, 1.0 );
  #include <colorspace_fragment>
}
`;

/** Neon reflection streak on the glossy floor (instanced: one per pedestal, tinted per instance). */
const STREAK_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vTint;
void main() {
  vUv = uv;
  vTint = vec3( 1.0 );
  #ifdef USE_INSTANCING_COLOR
    vTint = instanceColor;
  #endif
  vec4 p = vec4( position, 1.0 );
  #ifdef USE_INSTANCING
    p = instanceMatrix * p;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * p;
}
`;

const STREAK_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying vec3 vTint;
void main() {
  float across = abs( vUv.x - 0.5 ) * 2.0;
  float core = 1.0 - smoothstep( 0.26, 0.34, across );
  float halo = 1.0 - smoothstep( 0.7, 1.0, across );
  float fade = smoothstep( 0.0, 0.04, vUv.y ) * ( 1.0 - smoothstep( 0.12, 1.0, vUv.y ) );
  // Stepped shimmer bands sliding toward the camera, like light on lacquer
  float bands = 0.72 + 0.28 * step( 0.5, fract( vUv.y * 6.0 - uTime * 0.3 ) );
  gl_FragColor = vec4( vTint, ( core * 0.5 + halo * 0.2 ) * fade * bands );
  #include <colorspace_fragment>
}
`;

function mergeHull(parts: Array<[THREE.BufferGeometry, number, number, number]>): THREE.BufferGeometry {
  const clones = parts.map(([geo, x, y, z]) => geo.clone().translate(x, y, z));
  const merged = mergeGeometries(clones, false) ?? new THREE.BufferGeometry();
  for (const c of clones) c.dispose();
  return merged;
}

const TROPHY_ORDER: Record<TrophyRank, number> = {
  none: 0,
  bronze: 1,
  silver: 2,
  gold: 3,
  master: 4,
};

interface RankVisualSpec {
  base: string;
  specular: string;
  emissive: string;
  intensity: number;
  shininess: number;
  glow: string;
}

const RANK_VISUALS: Record<TrophyRank, RankVisualSpec> = {
  none: {
    base: '#3c537d',
    specular: '#8cc7ff',
    emissive: '#142442',
    intensity: 0.2,
    shininess: 70,
    glow: '#2b4d78',
  },
  bronze: {
    base: '#d4823b',
    specular: '#ffd7ad',
    emissive: '#6e2e06',
    intensity: 0.42,
    shininess: 92,
    glow: '#e68c3a',
  },
  silver: {
    base: '#dce8f8',
    specular: '#ffffff',
    emissive: '#415a82',
    intensity: 0.48,
    shininess: 115,
    glow: '#b9d8ff',
  },
  gold: {
    base: '#ffd83d',
    specular: '#fffbe0',
    emissive: '#a86400',
    intensity: 0.62,
    shininess: 130,
    glow: '#ffd43b',
  },
  master: {
    base: '#8af7ff',
    specular: '#ffffff',
    emissive: '#7b3dff',
    intensity: 0.85,
    shininess: 150,
    glow: '#ff66f5',
  },
};

interface CupPedestalEntry {
  group: THREE.Group;
  trophyMesh: THREE.Group;
  rank: TrophyRank;
  baseY: number;
  diamondMesh: THREE.Mesh | null;
  haloRingA: THREE.Mesh | null;
  haloRingB: THREE.Mesh | null;
  prismMat: THREE.MeshPhongMaterial | null;
  auraMat: THREE.MeshBasicMaterial | null;
  ringMat: THREE.MeshBasicMaterial | null;
}

interface MissionPlaqueEntry {
  group: THREE.Group;
  starMesh: THREE.Mesh;
  rank: TrophyRank;
  baseY: number;
  phase: number;
  isCrest: boolean;
  prismMat: THREE.MeshPhongMaterial | null;
  rimMat: THREE.MeshBasicMaterial | null;
}

interface SpotlightBeamEntry {
  pivot: THREE.Group;
  mat: THREE.MeshBasicMaterial;
  baseZ: number;
  baseX: number;
  phase: number;
  speed: number;
}

function sanitizeTrophyRank(value: unknown): TrophyRank {
  if (
    value === 'bronze' ||
    value === 'silver' ||
    value === 'gold' ||
    value === 'master'
  ) {
    return value;
  }
  return 'none';
}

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
        ctx.fillStyle = dark ? '#0f1429' : '#1b2345';
        ctx.fillRect(x, y, sq, sq);
        ctx.fillStyle = dark ? '#161d3a' : '#24305c';
        ctx.fillRect(x + 2, y + 2, sq - 4, 2);
        ctx.fillStyle = dark ? '#0b0f20' : '#141b36';
        ctx.fillRect(x + 2, y + sq - 4, sq - 4, 2);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(12, 12);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createStarGeometry(
  outerRadius: number,
  innerRadius: number,
  depth: number
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const points = 5;
  for (let i = 0; i < points * 2; i++) {
    const angle = (i * Math.PI) / points + Math.PI / 2;
    const r = (i & 1) === 0 ? outerRadius : innerRadius;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.28,
    bevelSize: outerRadius * 0.06,
    bevelSegments: 1,
  });
  geo.center();
  return geo;
}

export class TrophyRoomScene {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private readonly packManager: PackManager;

  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly dynamicDisposables: Array<{ dispose: () => void }> = [];

  private readonly turntableGroup = new THREE.Group();
  private readonly trophyRingGroup = new THREE.Group();
  private readonly missionPlaqueGroup = new THREE.Group();
  private readonly pedestals: CupPedestalEntry[] = [];
  private readonly missionPlaques: MissionPlaqueEntry[] = [];
  private readonly sharedEarnedMetalMats: Partial<Record<TrophyRank, THREE.MeshPhongMaterial>> = {};

  // Pooled zero-allocation Celebration Sparkle Field (84 floating star motes)
  private readonly sparkleMesh: THREE.InstancedMesh;
  private readonly sparkleRadius = new Float32Array(SPARKLE_COUNT);
  private readonly sparkleAngle = new Float32Array(SPARKLE_COUNT);
  private readonly sparkleYPhase = new Float32Array(SPARKLE_COUNT);
  private readonly sparkleSpeed = new Float32Array(SPARKLE_COUNT);
  private readonly sparkleScale = new Float32Array(SPARKLE_COUNT);
  private readonly sparkleSpin = new Float32Array(SPARKLE_COUNT);
  private readonly sparkleDummy = new THREE.Object3D();

  // Sweeping stage spotlight cones behind the center turntable
  private readonly spotlightBeams: SpotlightBeamEntry[] = [];

  // Animated turntable chase-light pips & pulsing showroom floor rings
  private readonly turntablePipMats: THREE.MeshBasicMaterial[] = [];
  private readonly turntablePipMeshes: THREE.Mesh[] = [];
  private readonly innerRingMat: THREE.MeshBasicMaterial;
  private readonly galleryTrackMat: THREE.MeshBasicMaterial;
  private readonly outerRimMat: THREE.MeshBasicMaterial;
  private readonly outerRimMesh: THREE.Mesh;
  private readonly turntableHaloMat: THREE.MeshBasicMaterial;
  private readonly hallArchMat: THREE.MeshBasicMaterial;

  // Cel-ink showroom: shared inverted-hull ink, mirror-glass turntable top, floor neon streaks
  private readonly inkMat: THREE.ShaderMaterial;
  private readonly glossMat: THREE.ShaderMaterial;
  private readonly streakMat: THREE.ShaderMaterial;
  private readonly streakMesh: THREE.InstancedMesh;
  private readonly streakDummy = new THREE.Object3D();
  private readonly streakColor = new THREE.Color();
  private readonly pedHullGeo: THREE.BufferGeometry;
  private readonly cupHullGeo: THREE.BufferGeometry;

  // Pre-allocated scratch objects (zero per-frame allocations!)
  private readonly lookTarget = new THREE.Vector3(0, 1.95, -1.2);
  private readonly prismColor = new THREE.Color();
  private readonly prismHaloColor = new THREE.Color();
  private readonly pipColorScratch = new THREE.Color();
  private readonly pipGold = new THREE.Color('#ffd43b');
  private readonly pipGoldDim = new THREE.Color('#805d14');
  private readonly pipCyan = new THREE.Color('#38e8ff');
  private readonly pipCyanDim = new THREE.Color('#135978');
  private readonly pipWhiteHot = new THREE.Color('#ffffff');
  private readonly ringGoldLow = new THREE.Color('#d49e1c');
  private readonly ringGoldHigh = new THREE.Color('#fff199');
  private readonly ringCyanLow = new THREE.Color('#1fb8e0');
  private readonly ringCyanHigh = new THREE.Color('#9ef9ff');
  private readonly prismRimLight: THREE.PointLight;

  // Shared static geometries for dynamic gallery builds (created once, reused cleanly)
  private readonly pedLowerGeo: THREE.CylinderGeometry;
  private readonly pedShaftGeo: THREE.CylinderGeometry;
  private readonly pedCapGeo: THREE.CylinderGeometry;
  private readonly pedBaseRingGeo: THREE.TorusGeometry;
  private readonly pedTopRingGeo: THREE.TorusGeometry;
  private readonly pedSpotlightGeo: THREE.CylinderGeometry;
  private readonly glassDomeGeo: THREE.CylinderGeometry;
  private readonly glassRingGeo: THREE.TorusGeometry;
  private readonly cupPlinthGeo: THREE.CylinderGeometry;
  private readonly cupStemGeo: THREE.CylinderGeometry;
  private readonly cupCollarGeo: THREE.TorusGeometry;
  private readonly cupBowlGeo: THREE.CylinderGeometry;
  private readonly cupLipGeo: THREE.TorusGeometry;
  private readonly cupHandleGeo: THREE.TorusGeometry;
  private readonly goldCrownGeo: THREE.TorusGeometry;
  private readonly masterDiamondGeo: THREE.OctahedronGeometry;
  private readonly masterHaloGeo: THREE.TorusGeometry;
  private readonly plaqueBackGeo: THREE.CylinderGeometry;
  private readonly plaqueRimGeo: THREE.TorusGeometry;
  private readonly plaqueStarGeo: THREE.ExtrudeGeometry;
  private readonly crestBackGeo: THREE.CylinderGeometry;
  private readonly crestRimGeo: THREE.TorusGeometry;
  private readonly crestStarGeo: THREE.ExtrudeGeometry;

  private models: KartModelManager | null = null;
  /** Mirrored twin of the showcase rig under the turntable glass (only with a WebGL context). */
  private reflection: KartModelManager | null = null;
  /** Context that lights hero .glb karts with the studio PMREM env (set by GameRenderer). */
  private studioRenderer: THREE.WebGLRenderer | null = null;
  private readonly view = createShowcaseKartView();
  private lastPoseTime = 0;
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
    this.scene.background = new THREE.Color('#070a1a');
    this.scene.fog = new THREE.Fog('#070a1a', 18, 54);

    this.camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.2, 120);
    this.camera.position.set(0, 4.85, 12.2);
    this.camera.lookAt(this.lookTarget);

    // Arcade studio lighting: a restrained fill so the stepped cel ramp has real shadow
    // bands, a warm key, and physically-scaled rim lights (inverse-square: a point light
    // needs ~100 cd to matter at showroom range). Cool rim from camera-right, warm
    // kicker from camera-left, matching the two-tone Fresnel rim on the hero karts.
    const ambient = new THREE.AmbientLight('#92abe8', 0.62);
    this.scene.add(ambient);

    const hemi = new THREE.HemisphereLight('#78c5ff', '#161b36', 0.5);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#fff6de', 1.9);
    keyLight.position.set(6, 14, 9);
    this.scene.add(keyLight);

    const rimCool = new THREE.PointLight('#2ee8ff', 110, 34);
    rimCool.position.set(8.5, 6.2, -4.5);
    this.scene.add(rimCool);

    const rimWarm = new THREE.PointLight('#ffbd33', 100, 34);
    rimWarm.position.set(-8.5, 6.2, -4.5);
    this.scene.add(rimWarm);

    this.prismRimLight = new THREE.PointLight('#b466ff', 70, 30);
    this.prismRimLight.position.set(0, 7.2, -7.2);
    this.scene.add(this.prismRimLight);

    // One shared inverted-hull ink material for every outlined showroom prop
    this.inkMat = new THREE.ShaderMaterial({
      vertexShader: INK_VERT,
      fragmentShader: INK_FRAG,
      side: THREE.BackSide,
      uniforms: { uInk: { value: new THREE.Color().setHex(CEL_INK_HEX) } },
    });
    this.disposables.push(this.inkMat);

    // Checkered glossy showroom floor
    const floorTex = createCheckeredFloorTexture();
    // (a ring: the turntable stands over a hollow well so its glass top can show a reflection)
    const floorGeo = new THREE.RingGeometry(2.7, 30, 48, 1);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = celPhong({ map: floorTex, specular: '#5a78c8', shininess: 30 });
    floorMat.defines = { CEL_SOFT_GLINT: '' }; // lacquer sheen bands, not full hard glints
    this.scene.add(new THREE.Mesh(floorGeo, floorMat));
    this.disposables.push(floorTex, floorGeo, floorMat);

    // Neon reflection streaks pooled on the lacquered floor under each pedestal (one draw call)
    const streakGeo = new THREE.PlaneGeometry(1, 1);
    streakGeo.rotateX(Math.PI / 2);
    streakGeo.translate(0, 0, 0.5); // local +Z runs from the pedestal (uv.y = 0) toward the camera
    this.streakMat = new THREE.ShaderMaterial({
      vertexShader: STREAK_VERT,
      fragmentShader: STREAK_FRAG,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 } },
    });
    this.streakMesh = new THREE.InstancedMesh(streakGeo, this.streakMat, GALLERY_PEDESTAL_COUNT);
    this.streakMesh.frustumCulled = false;
    this.streakMesh.count = 0;
    this.streakColor.setRGB(0, 0, 0);
    for (let i = 0; i < GALLERY_PEDESTAL_COUNT; i++) this.streakMesh.setColorAt(i, this.streakColor);
    this.scene.add(this.streakMesh);
    this.disposables.push(streakGeo, this.streakMat, this.streakMesh);

    // Glowing concentric showroom floor rings framing the turntable & 12-pedestal semicircle
    const innerRingGeo = new THREE.TorusGeometry(3.3, 0.065, 8, 48);
    innerRingGeo.rotateX(Math.PI / 2);
    this.innerRingMat = new THREE.MeshBasicMaterial({ color: '#ffd43b' });
    const innerRing = new THREE.Mesh(innerRingGeo, this.innerRingMat);
    innerRing.position.y = 0.04;
    this.scene.add(innerRing);

    const galleryTrackGeo = new THREE.TorusGeometry(7.2, 0.095, 8, 64);
    galleryTrackGeo.rotateX(Math.PI / 2);
    this.galleryTrackMat = new THREE.MeshBasicMaterial({ color: '#38e8ff' });
    const galleryTrack = new THREE.Mesh(galleryTrackGeo, this.galleryTrackMat);
    galleryTrack.position.y = 0.05;
    this.scene.add(galleryTrack);

    const outerRimGeo = new THREE.TorusGeometry(8.9, 0.11, 8, 64);
    outerRimGeo.rotateX(Math.PI / 2);
    this.outerRimMat = new THREE.MeshBasicMaterial({
      color: '#ff2bd6',
      transparent: true,
      opacity: 0.65,
    });
    this.outerRimMesh = new THREE.Mesh(outerRimGeo, this.outerRimMat);
    this.outerRimMesh.position.y = 0.04;
    this.scene.add(this.outerRimMesh);
    this.disposables.push(
      innerRingGeo,
      this.innerRingMat,
      galleryTrackGeo,
      this.galleryTrackMat,
      outerRimGeo,
      this.outerRimMat
    );

    // Grand Trophy Hall architectural light-columns & upper halo arch behind the semicircle
    const colGeo = new THREE.CylinderGeometry(0.28, 0.36, 7.6, 8);
    const colMat = celPhong({
      color: '#192142',
      specular: '#5c7cd6',
      shininess: 65,
    });
    const stripGeo = new THREE.BoxGeometry(0.1, 6.4, 0.12);
    const stripCyanMat = new THREE.MeshBasicMaterial({ color: '#2ee8ff' });
    const stripGoldMat = new THREE.MeshBasicMaterial({ color: '#ffd43b' });
    const archGeo = new THREE.TorusGeometry(10.1, 0.11, 8, 48, Math.PI * 1.16);
    archGeo.rotateZ(-Math.PI * 0.08);
    archGeo.rotateX(-Math.PI / 2);
    this.hallArchMat = new THREE.MeshBasicMaterial({
      color: '#38e8ff',
      transparent: true,
      opacity: 0.55,
    });
    this.disposables.push(
      colGeo,
      colMat,
      stripGeo,
      stripCyanMat,
      stripGoldMat,
      archGeo,
      this.hallArchMat
    );

    const pillarCount = 7;
    const pillarRadius = 10.1;
    for (let i = 0; i < pillarCount; i++) {
      const frac = i / (pillarCount - 1);
      const angle = -Math.PI * 0.58 + frac * (Math.PI * 1.16);
      const px = Math.sin(angle) * pillarRadius;
      const pz = -Math.cos(angle) * pillarRadius;

      const col = new THREE.Mesh(colGeo, colMat);
      col.position.set(px, 3.8, pz);
      col.add(new THREE.Mesh(colGeo, this.inkMat));
      this.scene.add(col);

      const strip = new THREE.Mesh(
        stripGeo,
        (i & 1) === 0 ? stripCyanMat : stripGoldMat
      );
      strip.position.set(
        Math.sin(angle) * (pillarRadius - 0.34),
        3.8,
        -Math.cos(angle) * (pillarRadius - 0.34)
      );
      strip.rotation.y = -angle;
      this.scene.add(strip);
    }

    const hallArch = new THREE.Mesh(archGeo, this.hallArchMat);
    hallArch.position.y = 7.4;
    this.scene.add(hallArch);

    // Sweeping Stage Spotlight Cones behind the center turntable!
    const spotBeamGeo = new THREE.CylinderGeometry(0.22, 2.35, 13.8, 16, 1, true);
    spotBeamGeo.translate(0, -6.9, 0); // pivot at ceiling mount apex
    this.disposables.push(spotBeamGeo);

    const spotSpecs: Array<{
      x: number;
      y: number;
      z: number;
      color: string;
      baseZ: number;
      baseX: number;
      phase: number;
      speed: number;
    }> = [
      { x: -6.4, y: 9.8, z: -5.4, color: '#38e8ff', baseZ: 0.36, baseX: 0.14, phase: 0.0, speed: 0.58 },
      { x: -2.2, y: 10.2, z: -6.8, color: '#ffd84d', baseZ: 0.14, baseX: 0.22, phase: 1.5, speed: 0.46 },
      { x: 2.2, y: 10.2, z: -6.8, color: '#ff5cf4', baseZ: -0.14, baseX: 0.22, phase: 3.1, speed: 0.52 },
      { x: 6.4, y: 9.8, z: -5.4, color: '#45d4ff', baseZ: -0.36, baseX: 0.14, phase: 4.4, speed: 0.62 },
    ];
    for (const sp of spotSpecs) {
      const mat = new THREE.MeshBasicMaterial({
        color: sp.color,
        transparent: true,
        opacity: 0.075,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.disposables.push(mat);
      const pivot = new THREE.Group();
      pivot.position.set(sp.x, sp.y, sp.z);
      pivot.add(new THREE.Mesh(spotBeamGeo, mat));
      this.scene.add(pivot);
      this.spotlightBeams.push({
        pivot,
        mat,
        baseZ: sp.baseZ,
        baseX: sp.baseX,
        phase: sp.phase,
        speed: sp.speed,
      });
    }

    // Center rotating turntable podium with animated chase-light rim pips!
    // The base + top tiers are open shells around a hollow, ink-dark well: nothing opaque
    // sits under the mirror-glass top, so the y-flipped reflection rig shows through it.
    const baseGeo = new THREE.CylinderGeometry(2.75, 3.15, 0.44, 28, 1, true);
    const baseMat = celPhong({
      color: '#1e264a',
      specular: '#6c8cff',
      shininess: 70,
    });
    const baseCapGeo = new THREE.RingGeometry(2.44, 2.75, 28, 1);
    baseCapGeo.rotateX(-Math.PI / 2);
    const wellGeo = new THREE.CylinderGeometry(2.46, 2.46, 2.6, 28, 1, true);
    const wellMat = new THREE.MeshBasicMaterial({ color: '#060a1c', side: THREE.BackSide, fog: false });
    const glossGeo = new THREE.CircleGeometry(TURNTABLE_TOP_RADIUS, 48);
    glossGeo.rotateX(-Math.PI / 2);
    this.glossMat = createStageGlossMaterial(TURNTABLE_TOP_RADIUS, {
      ringInner: 0.9,
      ringOuter: 0.95,
      glassAlpha: 0.5,
      pips: 16,
    });
    const trimGeo = new THREE.TorusGeometry(2.8, 0.095, 8, 36);
    trimGeo.rotateX(Math.PI / 2);
    const trimMat = new THREE.MeshBasicMaterial({ color: '#ffd43b' });
    const topGeo = new THREE.CylinderGeometry(TURNTABLE_TOP_RADIUS, 2.58, 0.24, 28, 1, true);
    const topMat = celPhong({
      color: '#2b3566',
      specular: '#9ec5ff',
      shininess: 95,
    });
    const topRingGeo = new THREE.TorusGeometry(2.46, 0.05, 6, 36);
    topRingGeo.rotateX(Math.PI / 2);
    const topRingMat = new THREE.MeshBasicMaterial({ color: '#38e8ff' });
    const haloDiscGeo = new THREE.RingGeometry(1.15, 1.95, 32);
    haloDiscGeo.rotateX(-Math.PI / 2);
    this.turntableHaloMat = new THREE.MeshBasicMaterial({
      color: '#38e8ff',
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const markerGeo = new THREE.BoxGeometry(0.20, 0.08, 0.38);

    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    baseMesh.position.y = 0.22;
    baseMesh.add(new THREE.Mesh(baseGeo, this.inkMat));
    this.turntableGroup.add(baseMesh);

    const baseCap = new THREE.Mesh(baseCapGeo, baseMat);
    baseCap.position.y = 0.44;
    this.turntableGroup.add(baseCap);

    const well = new THREE.Mesh(wellGeo, wellMat);
    well.position.y = 0.68 - 1.3;
    this.turntableGroup.add(well);

    // Mirror-glass top: first transparent drawn, writes depth (hides anything later below it)
    const gloss = new THREE.Mesh(glossGeo, this.glossMat);
    gloss.position.y = TURNTABLE_GLASS_Y;
    gloss.renderOrder = -1;
    this.turntableGroup.add(gloss);

    const trimMesh = new THREE.Mesh(trimGeo, trimMat);
    trimMesh.position.y = 0.45;
    this.turntableGroup.add(trimMesh);

    const topMesh = new THREE.Mesh(topGeo, topMat);
    topMesh.position.y = 0.56;
    topMesh.add(new THREE.Mesh(topGeo, this.inkMat));
    this.turntableGroup.add(topMesh);

    const topRing = new THREE.Mesh(topRingGeo, topRingMat);
    topRing.position.y = 0.69;
    this.turntableGroup.add(topRing);

    const haloDisc = new THREE.Mesh(haloDiscGeo, this.turntableHaloMat);
    haloDisc.position.y = 0.705;
    this.turntableGroup.add(haloDisc);

    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const pipMat = new THREE.MeshBasicMaterial({
        color: (i & 1) === 0 ? '#ffd43b' : '#38e8ff',
      });
      this.disposables.push(pipMat);
      const pip = new THREE.Mesh(markerGeo, pipMat);
      pip.position.set(Math.sin(a) * 2.15, 0.71, Math.cos(a) * 2.15);
      pip.rotation.y = a;
      this.turntableGroup.add(pip);
      this.turntablePipMats.push(pipMat);
      this.turntablePipMeshes.push(pip);
    }

    this.scene.add(this.turntableGroup);
    this.disposables.push(
      baseGeo,
      baseMat,
      baseCapGeo,
      wellGeo,
      wellMat,
      glossGeo,
      this.glossMat,
      trimGeo,
      trimMat,
      topGeo,
      topMat,
      topRingGeo,
      topRingMat,
      haloDiscGeo,
      this.turntableHaloMat,
      markerGeo
    );

    // Pooled Zero-Allocation Floating Celebration Sparkle Field (84 star motes)
    const sparkleGeo = new THREE.OctahedronGeometry(0.085, 0);
    const sparkleMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkleMesh = new THREE.InstancedMesh(sparkleGeo, sparkleMat, SPARKLE_COUNT);
    this.sparkleMesh.frustumCulled = false;
    const sparklePalette = ['#ffe45e', '#3ef4ff', '#ff5cf4', '#fff7d6'] as const;
    const initCol = new THREE.Color();
    for (let i = 0; i < SPARKLE_COUNT; i++) {
      // Deterministic distribution: inner showcase spiral (~32) + outer pedestal gallery (~52)
      const isInner = i < 32;
      const frac = ((i * 73) % 100) / 100;
      const frac2 = ((i * 37 + 19) % 100) / 100;
      this.sparkleRadius[i] = isInner ? 2.4 + frac * 2.2 : 5.4 + frac * 4.4;
      this.sparkleAngle[i] = i * 2.39996; // golden angle spiral spread
      this.sparkleYPhase[i] = (i / SPARKLE_COUNT + frac2 * 0.25) % 1;
      this.sparkleSpeed[i] = 0.085 + frac2 * 0.085;
      this.sparkleScale[i] = 0.65 + frac * 0.95;
      this.sparkleSpin[i] = (i & 1 ? 1 : -1) * (2.0 + frac2 * 2.8);
      initCol.set(sparklePalette[i % sparklePalette.length]);
      this.sparkleMesh.setColorAt(i, initCol);
    }
    if (this.sparkleMesh.instanceColor) {
      this.sparkleMesh.instanceColor.needsUpdate = true;
    }
    this.scene.add(this.sparkleMesh);
    this.disposables.push(sparkleGeo, sparkleMat);

    // Pre-allocate shared pedestal, trophy, glass slot, and star plaque geometries
    this.pedLowerGeo = new THREE.CylinderGeometry(0.62, 0.74, 0.24, 14);
    this.pedShaftGeo = new THREE.CylinderGeometry(0.50, 0.58, 0.84, 14);
    this.pedCapGeo = new THREE.CylinderGeometry(0.60, 0.54, 0.16, 14);
    this.pedBaseRingGeo = new THREE.TorusGeometry(0.73, 0.036, 6, 20);
    this.pedBaseRingGeo.rotateX(Math.PI / 2);
    this.pedTopRingGeo = new THREE.TorusGeometry(0.58, 0.036, 6, 20);
    this.pedTopRingGeo.rotateX(Math.PI / 2);
    this.pedSpotlightGeo = new THREE.CylinderGeometry(0.36, 0.62, 2.15, 14, 1, true);

    this.glassDomeGeo = new THREE.CylinderGeometry(0.42, 0.46, 1.48, 16, 1, true);
    this.glassRingGeo = new THREE.TorusGeometry(0.43, 0.025, 6, 20);
    this.glassRingGeo.rotateX(Math.PI / 2);

    this.cupPlinthGeo = new THREE.CylinderGeometry(0.38, 0.46, 0.22, 12);
    this.cupStemGeo = new THREE.CylinderGeometry(0.11, 0.20, 0.48, 12);
    this.cupCollarGeo = new THREE.TorusGeometry(0.17, 0.04, 6, 14);
    this.cupCollarGeo.rotateX(Math.PI / 2);
    this.cupBowlGeo = new THREE.CylinderGeometry(0.52, 0.20, 0.76, 16);
    this.cupLipGeo = new THREE.TorusGeometry(0.52, 0.04, 8, 20);
    this.cupLipGeo.rotateX(Math.PI / 2);
    this.cupHandleGeo = new THREE.TorusGeometry(0.23, 0.05, 6, 14);
    this.goldCrownGeo = new THREE.TorusGeometry(0.36, 0.03, 6, 20);
    this.goldCrownGeo.rotateX(Math.PI / 2);
    this.masterDiamondGeo = new THREE.OctahedronGeometry(0.28, 0);
    this.masterHaloGeo = new THREE.TorusGeometry(0.44, 0.026, 8, 24);

    this.plaqueBackGeo = new THREE.CylinderGeometry(0.44, 0.44, 0.06, 6);
    this.plaqueBackGeo.rotateX(Math.PI / 2);
    this.plaqueRimGeo = new THREE.TorusGeometry(0.45, 0.032, 6, 6);
    this.plaqueStarGeo = createStarGeometry(0.28, 0.125, 0.07);

    this.crestBackGeo = new THREE.CylinderGeometry(0.76, 0.76, 0.08, 8);
    this.crestBackGeo.rotateX(Math.PI / 2);
    this.crestRimGeo = new THREE.TorusGeometry(0.78, 0.045, 8, 8);
    this.crestStarGeo = createStarGeometry(0.50, 0.22, 0.11);

    // One merged inverted-hull silhouette per pedestal and per earned cup (1 draw each)
    this.pedHullGeo = mergeHull([
      [this.pedLowerGeo, 0, 0.12, 0],
      [this.pedShaftGeo, 0, 0.66, 0],
      [this.pedCapGeo, 0, 1.16, 0],
    ]);
    this.cupHullGeo = mergeHull([
      [this.cupPlinthGeo, 0, 0.11, 0],
      [this.cupStemGeo, 0, 0.45, 0],
      [this.cupCollarGeo, 0, 0.66, 0],
      [this.cupBowlGeo, 0, 1.06, 0],
      [this.cupLipGeo, 0, 1.44, 0],
      [this.cupHandleGeo, -0.48, 1.08, 0],
      [this.cupHandleGeo, 0.48, 1.08, 0],
    ]);

    this.disposables.push(
      this.pedHullGeo,
      this.cupHullGeo,
      this.pedLowerGeo,
      this.pedShaftGeo,
      this.pedCapGeo,
      this.pedBaseRingGeo,
      this.pedTopRingGeo,
      this.pedSpotlightGeo,
      this.glassDomeGeo,
      this.glassRingGeo,
      this.cupPlinthGeo,
      this.cupStemGeo,
      this.cupCollarGeo,
      this.cupBowlGeo,
      this.cupLipGeo,
      this.cupHandleGeo,
      this.goldCrownGeo,
      this.masterDiamondGeo,
      this.masterHaloGeo,
      this.plaqueBackGeo,
      this.plaqueRimGeo,
      this.plaqueStarGeo,
      this.crestBackGeo,
      this.crestRimGeo,
      this.crestStarGeo
    );

    // Selected Kart Billboard on top of turntable
    this.dummyTex = new THREE.DataTexture(
      new Uint8Array([255, 255, 255, 255]),
      1,
      1,
      THREE.RGBAFormat
    );
    this.dummyTex.needsUpdate = true;
    this.disposables.push(this.dummyTex);

    const kartGeo = new THREE.PlaneGeometry(3.15, 3.15);
    kartGeo.translate(0, 1.5, 0);
    this.kartMat = createKartShaderMaterial(
      this.dummyTex,
      this.dummyTex,
      this.dummyTex,
      0,
      63.5
    );
    this.kartMesh = new THREE.Mesh(kartGeo, this.kartMat);
    this.kartMesh.position.set(0, 0.68, 0);
    this.scene.add(this.kartMesh);
    this.disposables.push(kartGeo, this.kartMat);

    this.scene.add(this.trophyRingGroup);
    this.scene.add(this.missionPlaqueGroup);
  }

  private buildCupShowcase(
    rank: TrophyRank,
    plinthMat: THREE.Material,
    glassMat: THREE.Material,
    ghostMat: THREE.Material,
    sharedMetalMats: Partial<Record<TrophyRank, THREE.MeshPhongMaterial>>
  ): {
    trophyMesh: THREE.Group;
    diamondMesh: THREE.Mesh | null;
    haloRingA: THREE.Mesh | null;
    haloRingB: THREE.Mesh | null;
    prismMat: THREE.MeshPhongMaterial | null;
  } {
    const cup = new THREE.Group();

    if (rank === 'none') {
      // Subtle empty glass showcase cylinder + faint holographic silhouette inside
      const glassDome = new THREE.Mesh(this.glassDomeGeo, glassMat);
      glassDome.position.y = 0.78;
      cup.add(glassDome);

      const glassCapRing = new THREE.Mesh(this.glassRingGeo, glassMat);
      glassCapRing.position.y = 1.52;
      cup.add(glassCapRing);

      const ghostBase = new THREE.Mesh(this.cupPlinthGeo, ghostMat);
      ghostBase.position.y = 0.11;
      cup.add(ghostBase);

      const ghostStem = new THREE.Mesh(this.cupStemGeo, ghostMat);
      ghostStem.position.y = 0.45;
      cup.add(ghostStem);

      const ghostBowl = new THREE.Mesh(this.cupBowlGeo, ghostMat);
      ghostBowl.position.y = 1.05;
      cup.add(ghostBowl);

      return {
        trophyMesh: cup,
        diamondMesh: null,
        haloRingA: null,
        haloRingB: null,
        prismMat: null,
      };
    }

    const spec = RANK_VISUALS[rank];
    let metalMat: THREE.MeshPhongMaterial;
    let prismMat: THREE.MeshPhongMaterial | null = null;

    if (rank === 'master') {
      // Dedicated prism material per Master trophy so its emissive hue shimmers smoothly
      metalMat = celPhong({
        color: spec.base,
        specular: spec.specular,
        emissive: new THREE.Color(spec.emissive),
        emissiveIntensity: spec.intensity,
        shininess: spec.shininess,
      });
      this.dynamicDisposables.push(metalMat);
      prismMat = metalMat;
    } else {
      metalMat = sharedMetalMats[rank]!;
    }

    cup.add(new THREE.Mesh(this.cupHullGeo, this.inkMat));

    const base = new THREE.Mesh(this.cupPlinthGeo, plinthMat);
    base.position.y = 0.11;
    cup.add(base);

    const stem = new THREE.Mesh(this.cupStemGeo, metalMat);
    stem.position.y = 0.45;
    cup.add(stem);

    const collar = new THREE.Mesh(this.cupCollarGeo, metalMat);
    collar.position.y = 0.66;
    cup.add(collar);

    const bowl = new THREE.Mesh(this.cupBowlGeo, metalMat);
    bowl.position.y = 1.06;
    cup.add(bowl);

    const lip = new THREE.Mesh(this.cupLipGeo, metalMat);
    lip.position.y = 1.44;
    cup.add(lip);

    const leftH = new THREE.Mesh(this.cupHandleGeo, metalMat);
    leftH.position.set(-0.48, 1.08, 0);
    cup.add(leftH);

    const rightH = new THREE.Mesh(this.cupHandleGeo, metalMat);
    rightH.position.set(0.48, 1.08, 0);
    cup.add(rightH);

    let diamondMesh: THREE.Mesh | null = null;
    let haloRingA: THREE.Mesh | null = null;
    let haloRingB: THREE.Mesh | null = null;

    if (rank === 'gold') {
      const crownMat = new THREE.MeshBasicMaterial({ color: '#fff08a' });
      this.dynamicDisposables.push(crownMat);
      const crown = new THREE.Mesh(this.goldCrownGeo, crownMat);
      crown.position.y = 1.72;
      cup.add(crown);
      haloRingA = crown;
    } else if (rank === 'master') {
      const diamondMat = celPhong({
        color: '#ffffff',
        specular: '#ffffff',
        emissive: new THREE.Color('#66f7ff'),
        emissiveIntensity: 0.95,
        shininess: 165,
      });
      const ringAMat = new THREE.MeshBasicMaterial({ color: '#78f9ff' });
      const ringBMat = new THREE.MeshBasicMaterial({ color: '#ff70f8' });
      this.dynamicDisposables.push(diamondMat, ringAMat, ringBMat);

      diamondMesh = new THREE.Mesh(this.masterDiamondGeo, diamondMat);
      diamondMesh.position.y = 1.92;
      cup.add(diamondMesh);

      haloRingA = new THREE.Mesh(this.masterHaloGeo, ringAMat);
      haloRingA.position.y = 1.92;
      haloRingA.rotation.x = Math.PI * 0.34;
      cup.add(haloRingA);

      haloRingB = new THREE.Mesh(this.masterHaloGeo, ringBMat);
      haloRingB.position.y = 1.92;
      haloRingB.rotation.x = -Math.PI * 0.34;
      haloRingB.rotation.y = Math.PI * 0.5;
      cup.add(haloRingB);
    }

    return { trophyMesh: cup, diamondMesh, haloRingA, haloRingB, prismMat };
  }

  private resolvePedestalSlots(
    earnedTrophies: Record<string, TrophyRank>
  ): Array<{ rank: TrophyRank; accentColor: string }> {
    const knownCupIds = new Set(CUPS.map((c) => c.id));
    const bestByCupId = new Map<string, TrophyRank>();
    const overflowRanks: TrophyRank[] = [];

    for (const [rawKey, rawVal] of Object.entries(earnedTrophies)) {
      const rank = sanitizeTrophyRank(rawVal);
      if (rank === 'none') continue;

      const parts = rawKey.split('_');
      const cupId = parts.length >= 3 ? parts.slice(0, -2).join('_') : rawKey;

      if (knownCupIds.has(cupId)) {
        const prev = bestByCupId.get(cupId);
        if (!prev) {
          bestByCupId.set(cupId, rank);
        } else if (TROPHY_ORDER[rank] > TROPHY_ORDER[prev]) {
          overflowRanks.push(prev);
          bestByCupId.set(cupId, rank);
        } else {
          overflowRanks.push(rank);
        }
      } else {
        overflowRanks.push(rank);
      }
    }

    overflowRanks.sort((a, b) => TROPHY_ORDER[b] - TROPHY_ORDER[a]);

    const slots: Array<{ rank: TrophyRank; accentColor: string }> = [];
    const cupSlots = Math.min(GALLERY_PEDESTAL_COUNT, CUPS.length);
    for (let i = 0; i < cupSlots; i++) {
      const cup = CUPS[i];
      slots.push({
        rank: bestByCupId.get(cup.id) ?? 'none',
        accentColor: cup.accentColor,
      });
    }

    let overflowIdx = 0;
    while (slots.length < GALLERY_PEDESTAL_COUNT) {
      const extraRank =
        overflowIdx < overflowRanks.length ? overflowRanks[overflowIdx++] : 'none';
      slots.push({
        rank: extraRank,
        accentColor: extraRank === 'none' ? '#38e8ff' : RANK_VISUALS[extraRank].glow,
      });
    }

    return slots;
  }

  private buildMissionPlaques(
    missionMedals: Record<string, TrophyRank>
  ): void {
    const missionTotal = Math.max(1, MISSIONS.length);
    let earnedCount = 0;
    let goldPlusCount = 0;

    const plaqueBackMat = celPhong({
      color: '#161e3d',
      specular: '#6c92e8',
      shininess: 85,
    });
    const lockedStarMat = new THREE.MeshPhongMaterial({
      color: '#344770',
      emissive: new THREE.Color('#13213e'),
      emissiveIntensity: 0.22,
      transparent: true,
      opacity: 0.42,
      shininess: 60,
    });
    const lockedRimMat = new THREE.MeshBasicMaterial({
      color: '#335380',
      transparent: true,
      opacity: 0.48,
    });
    this.dynamicDisposables.push(plaqueBackMat, lockedStarMat, lockedRimMat);

    // Build shared star materials for bronze / silver / gold plaques
    const sharedStarMats: Partial<Record<TrophyRank, THREE.MeshPhongMaterial>> = {};
    const sharedRimMats: Partial<Record<TrophyRank, THREE.MeshBasicMaterial>> = {};
    for (const r of ['bronze', 'silver', 'gold'] as const) {
      const spec = RANK_VISUALS[r];
      const sm = celPhong({
        color: spec.base,
        specular: spec.specular,
        emissive: new THREE.Color(spec.emissive),
        emissiveIntensity: spec.intensity + 0.15,
        shininess: spec.shininess,
      });
      const rm = new THREE.MeshBasicMaterial({ color: spec.glow });
      this.dynamicDisposables.push(sm, rm);
      sharedStarMats[r] = sm;
      sharedRimMats[r] = rm;
    }

    const radius = 8.45;
    const halfSpan = Math.min(
      Math.PI * 0.47,
      Math.max(0.24, (missionTotal - 1) * 0.085)
    );

    for (let i = 0; i < MISSIONS.length; i++) {
      const m = MISSIONS[i];
      const rank = sanitizeTrophyRank(missionMedals[m.id]);
      if (rank !== 'none') earnedCount++;
      if (rank === 'gold' || rank === 'master') goldPlusCount++;

      const frac = MISSIONS.length > 1 ? i / (MISSIONS.length - 1) : 0.5;
      const angle = -halfSpan + frac * (halfSpan * 2);
      const px = Math.sin(angle) * radius;
      const pz = -Math.cos(angle) * radius;
      const staggerY = MISSIONS.length > 6 ? ((i & 1) === 0 ? 3.85 : 4.45) : 4.1;

      const group = new THREE.Group();
      group.position.set(px, staggerY, pz);
      group.rotation.y = -angle;

      const backMesh = new THREE.Mesh(this.plaqueBackGeo, plaqueBackMat);
      backMesh.add(new THREE.Mesh(this.plaqueBackGeo, this.inkMat));
      group.add(backMesh);

      let starMat: THREE.MeshPhongMaterial;
      let rimMat: THREE.MeshBasicMaterial;
      let prismMat: THREE.MeshPhongMaterial | null = null;
      let dynamicRim: THREE.MeshBasicMaterial | null = null;

      if (rank === 'none') {
        starMat = lockedStarMat;
        rimMat = lockedRimMat;
      } else if (rank === 'master') {
        const spec = RANK_VISUALS.master;
        starMat = celPhong({
          color: spec.base,
          specular: spec.specular,
          emissive: new THREE.Color(spec.emissive),
          emissiveIntensity: 0.9,
          shininess: 150,
        });
        rimMat = new THREE.MeshBasicMaterial({ color: '#80f9ff' });
        this.dynamicDisposables.push(starMat, rimMat);
        prismMat = starMat;
        dynamicRim = rimMat;
      } else {
        starMat = sharedStarMats[rank]!;
        rimMat = sharedRimMats[rank]!;
      }

      const rimMesh = new THREE.Mesh(this.plaqueRimGeo, rimMat);
      group.add(rimMesh);

      const starMesh = new THREE.Mesh(this.plaqueStarGeo, starMat);
      starMesh.position.z = 0.08;
      group.add(starMesh);

      this.missionPlaqueGroup.add(group);
      this.missionPlaques.push({
        group,
        starMesh,
        rank,
        baseY: staggerY,
        phase: i * 0.52,
        isCrest: false,
        prismMat,
        rimMat: dynamicRim,
      });
    }

    // Central Mission Mastery Crest floating above the center of the Trophy Hall
    const ratio = earnedCount / missionTotal;
    let crestRank: TrophyRank = 'none';
    if (earnedCount === missionTotal && goldPlusCount === missionTotal) {
      crestRank = 'master';
    } else if (ratio >= 0.65) {
      crestRank = 'gold';
    } else if (ratio >= 0.3) {
      crestRank = 'silver';
    } else if (earnedCount > 0) {
      crestRank = 'bronze';
    }

    const crestGroup = new THREE.Group();
    const crestY = 5.45;
    crestGroup.position.set(0, crestY, -8.7);

    const crestBack = new THREE.Mesh(this.crestBackGeo, plaqueBackMat);
    crestBack.add(new THREE.Mesh(this.crestBackGeo, this.inkMat));
    crestGroup.add(crestBack);

    let crestStarMat: THREE.MeshPhongMaterial;
    let crestRimMat: THREE.MeshBasicMaterial;
    let crestPrismMat: THREE.MeshPhongMaterial | null = null;
    let crestDynamicRim: THREE.MeshBasicMaterial | null = null;

    if (crestRank === 'none') {
      crestStarMat = lockedStarMat;
      crestRimMat = lockedRimMat;
    } else if (crestRank === 'master') {
      const spec = RANK_VISUALS.master;
      crestStarMat = celPhong({
        color: spec.base,
        specular: spec.specular,
        emissive: new THREE.Color(spec.emissive),
        emissiveIntensity: 0.95,
        shininess: 160,
      });
      crestRimMat = new THREE.MeshBasicMaterial({ color: '#ff80f6' });
      this.dynamicDisposables.push(crestStarMat, crestRimMat);
      crestPrismMat = crestStarMat;
      crestDynamicRim = crestRimMat;
    } else {
      crestStarMat = sharedStarMats[crestRank]!;
      crestRimMat = sharedRimMats[crestRank]!;
    }

    const crestRim = new THREE.Mesh(this.crestRimGeo, crestRimMat);
    crestGroup.add(crestRim);

    const crestStar = new THREE.Mesh(this.crestStarGeo, crestStarMat);
    crestStar.position.z = 0.11;
    crestGroup.add(crestStar);

    this.missionPlaqueGroup.add(crestGroup);
    this.missionPlaques.push({
      group: crestGroup,
      starMesh: crestStar,
      rank: crestRank,
      baseY: crestY,
      phase: 0,
      isCrest: true,
      prismMat: crestPrismMat,
      rimMat: crestDynamicRim,
    });
  }

  private clearDynamicGallery(): void {
    while (this.trophyRingGroup.children.length > 0) {
      this.trophyRingGroup.remove(this.trophyRingGroup.children[0]);
    }
    while (this.missionPlaqueGroup.children.length > 0) {
      this.missionPlaqueGroup.remove(this.missionPlaqueGroup.children[0]);
    }
    this.pedestals.length = 0;
    this.missionPlaques.length = 0;
    this.sharedEarnedMetalMats.bronze = undefined;
    this.sharedEarnedMetalMats.silver = undefined;
    this.sharedEarnedMetalMats.gold = undefined;
    for (const d of this.dynamicDisposables) d.dispose();
    this.dynamicDisposables.length = 0;
  }

  load(
    earnedTrophies: Record<string, TrophyRank>,
    earnedMissionMedals: Record<string, TrophyRank>
  ): void {
    this.clearDynamicGallery();

    // Shared pedestal & trophy materials for this gallery load
    const pedBodyMat = celPhong({
      color: '#1f284d',
      specular: '#6c8ee0',
      shininess: 75,
    });
    const pedCapMat = celPhong({
      color: '#2c3769',
      specular: '#a3c4ff',
      shininess: 90,
    });
    const plinthMat = celPhong({
      color: '#171c36',
      specular: '#4e639e',
      shininess: 65,
    });
    const glassMat = new THREE.MeshPhongMaterial({
      color: '#8ce2ff',
      specular: '#ffffff',
      emissive: new THREE.Color('#194673'),
      emissiveIntensity: 0.25,
      transparent: true,
      opacity: 0.19,
      shininess: 140,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ghostMat = new THREE.MeshPhongMaterial({
      color: '#5a7eb8',
      emissive: new THREE.Color('#1d3a6b'),
      emissiveIntensity: 0.35,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    });
    this.dynamicDisposables.push(
      pedBodyMat,
      pedCapMat,
      plinthMat,
      glassMat,
      ghostMat
    );

    const sharedMetalMats: Partial<Record<TrophyRank, THREE.MeshPhongMaterial>> = {};
    for (const r of ['bronze', 'silver', 'gold'] as const) {
      const spec = RANK_VISUALS[r];
      const mat = celPhong({
        color: spec.base,
        specular: spec.specular,
        emissive: new THREE.Color(spec.emissive),
        emissiveIntensity: spec.intensity,
        shininess: spec.shininess,
      });
      this.dynamicDisposables.push(mat);
      sharedMetalMats[r] = mat;
      this.sharedEarnedMetalMats[r] = mat;
    }

    // Build curved 12-pedestal illuminated Trophy Hall semicircle
    const slots = this.resolvePedestalSlots(earnedTrophies);
    const radius = 7.2;
    const halfArc = Math.PI * 0.52;

    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      const frac = slots.length > 1 ? i / (slots.length - 1) : 0.5;
      const angle = -halfArc + frac * (halfArc * 2);
      const px = Math.sin(angle) * radius;
      const pz = -Math.cos(angle) * radius;

      const group = new THREE.Group();
      group.position.set(px, 0, pz);
      group.add(new THREE.Mesh(this.pedHullGeo, this.inkMat));

      // Floor reflection streak in the pedestal's glow colour, thrown toward the camera
      const streak = this.streakDummy;
      streak.position.set(px, 0.014, pz);
      streak.rotation.set(0, Math.atan2(-px, 12.2 - pz), 0);
      streak.scale.set(slot.rank === 'none' ? 1.0 : 1.3, 1, slot.rank === 'none' ? 2.3 : 3.1);
      streak.updateMatrix();
      this.streakMesh.setMatrixAt(i, streak.matrix);
      this.streakColor
        .set(slot.rank === 'none' ? slot.accentColor : RANK_VISUALS[slot.rank].glow)
        .multiplyScalar(slot.rank === 'none' ? 0.3 : slot.rank === 'master' ? 1.0 : 0.8);
      this.streakMesh.setColorAt(i, this.streakColor);

      const pedLower = new THREE.Mesh(this.pedLowerGeo, pedCapMat);
      pedLower.position.y = 0.12;
      group.add(pedLower);

      const pedShaft = new THREE.Mesh(this.pedShaftGeo, pedBodyMat);
      pedShaft.position.y = 0.66;
      group.add(pedShaft);

      const pedCap = new THREE.Mesh(this.pedCapGeo, pedCapMat);
      pedCap.position.y = 1.16;
      group.add(pedCap);

      const ringColor =
        slot.rank === 'none' ? slot.accentColor : RANK_VISUALS[slot.rank].glow;
      const ringMat = new THREE.MeshBasicMaterial({
        color: ringColor,
        transparent: slot.rank === 'none',
        opacity: slot.rank === 'none' ? 0.36 : 0.95,
      });
      this.dynamicDisposables.push(ringMat);

      const baseRing = new THREE.Mesh(this.pedBaseRingGeo, ringMat);
      baseRing.position.y = 0.04;
      group.add(baseRing);

      const topRing = new THREE.Mesh(this.pedTopRingGeo, ringMat);
      topRing.position.y = 1.24;
      group.add(topRing);

      let auraMat: THREE.MeshBasicMaterial | null = null;
      if (slot.rank !== 'none') {
        auraMat = new THREE.MeshBasicMaterial({
          color: RANK_VISUALS[slot.rank].glow,
          transparent: true,
          opacity: slot.rank === 'master' ? 0.20 : 0.12,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        this.dynamicDisposables.push(auraMat);
        const aura = new THREE.Mesh(this.pedSpotlightGeo, auraMat);
        aura.position.y = 2.32;
        group.add(aura);
      }

      const built = this.buildCupShowcase(
        slot.rank,
        plinthMat,
        glassMat,
        ghostMat,
        sharedMetalMats
      );
      const baseY = 1.26;
      built.trophyMesh.position.y = baseY;
      group.add(built.trophyMesh);

      this.trophyRingGroup.add(group);
      this.pedestals.push({
        group,
        trophyMesh: built.trophyMesh,
        rank: slot.rank,
        baseY,
        diamondMesh: built.diamondMesh,
        haloRingA: built.haloRingA,
        haloRingB: built.haloRingB,
        prismMat: built.prismMat,
        auraMat,
        ringMat: slot.rank === 'master' ? ringMat : null,
      });
    }

    this.streakMesh.count = Math.min(slots.length, GALLERY_PEDESTAL_COUNT);
    this.streakMesh.instanceMatrix.needsUpdate = true;
    if (this.streakMesh.instanceColor) this.streakMesh.instanceColor.needsUpdate = true;

    // Build floating luminous Mission Medal star plaques behind the turntable
    this.buildMissionPlaques(earnedMissionMedals);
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

  /** Hero .glb karts on the turntable share the game renderer's kart-only studio env. */
  setStudioRenderer(renderer: THREE.WebGLRenderer | null): void {
    this.studioRenderer = renderer;
    this.models?.setStudioRenderer(renderer, TROPHY_STUDIO_ENV_SCALE);
    this.reflection?.setStudioRenderer(renderer, TROPHY_STUDIO_ENV_SCALE);
  }

  update(timeSec: number, selectedCharacter: CharacterDef, aspect: number, style: KartStyle): void {
    // Gentle orbital showroom camera drift framing turntable, 12-pedestal gallery & star plaques
    const camAngle = Math.sin(timeSec * 0.28) * 0.24;
    this.camera.position.set(
      Math.sin(camAngle) * 12.2,
      4.75 + Math.sin(timeSec * 0.65) * 0.18,
      Math.cos(camAngle) * 12.2
    );
    this.camera.lookAt(this.lookTarget);
    if (Math.abs(this.camera.aspect - aspect) > 0.001) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }

    // Subtle prism showroom backlight shift (zero allocations)
    const hueBase = (timeSec * 0.16) % 1;
    this.prismColor.setHSL(hueBase, 0.85, 0.62);
    this.prismRimLight.color.copy(this.prismColor);

    // Pulsing showroom floor ring shimmer & upper arch breath
    const floorWaveA = 0.5 + 0.5 * Math.sin(timeSec * 2.4);
    const floorWaveB = 0.5 + 0.5 * Math.cos(timeSec * 2.1);
    this.innerRingMat.color.lerpColors(this.ringGoldLow, this.ringGoldHigh, floorWaveA);
    this.galleryTrackMat.color.lerpColors(this.ringCyanLow, this.ringCyanHigh, floorWaveB);
    this.outerRimMat.opacity = 0.45 + 0.32 * floorWaveA;
    this.outerRimMesh.scale.setScalar(1.0 + Math.sin(timeSec * 1.8) * 0.012);
    this.turntableHaloMat.opacity = 0.16 + 0.16 * floorWaveB;
    this.hallArchMat.opacity = 0.42 + 0.24 * floorWaveB;
    this.glossMat.uniforms.uTime.value = timeSec;
    this.streakMat.uniforms.uTime.value = timeSec;

    // Sweeping stage spotlight cones behind the center turntable
    for (let i = 0; i < this.spotlightBeams.length; i++) {
      const sb = this.spotlightBeams[i];
      sb.pivot.rotation.z = sb.baseZ + Math.sin(timeSec * sb.speed + sb.phase) * 0.28;
      sb.pivot.rotation.x = sb.baseX + Math.cos(timeSec * (sb.speed * 0.78) + sb.phase) * 0.16;
      sb.mat.opacity = 0.055 + 0.045 * (0.5 + 0.5 * Math.sin(timeSec * 1.6 + sb.phase));
    }

    // Spin turntable + chase-light animation around the 8 rim markers!
    const spinYaw = timeSec * 1.15;
    this.turntableGroup.rotation.y = spinYaw;

    const chaseHeadA = (timeSec * 6.4) % 8;
    const chaseHeadB = (chaseHeadA + 4) % 8;
    for (let i = 0; i < this.turntablePipMats.length; i++) {
      const dA = Math.min(Math.abs(chaseHeadA - i), 8 - Math.abs(chaseHeadA - i));
      const dB = Math.min(Math.abs(chaseHeadB - i), 8 - Math.abs(chaseHeadB - i));
      const peak = Math.max(0, 1 - Math.min(dA, dB) * 0.85);
      const isGold = (i & 1) === 0;
      this.pipColorScratch.lerpColors(
        isGold ? this.pipGoldDim : this.pipCyanDim,
        isGold ? this.pipGold : this.pipCyan,
        0.42 + peak * 0.58
      );
      if (peak > 0.55) {
        this.pipColorScratch.lerp(this.pipWhiteHot, (peak - 0.55) * 1.6);
      }
      this.turntablePipMats[i].color.copy(this.pipColorScratch);
      this.turntablePipMeshes[i].scale.set(
        1.0 + peak * 0.18,
        1.0 + peak * 0.95,
        1.0 + peak * 0.18
      );
    }

    this.kartMesh.visible = style === '2d';
    if (style === '3d') {
      if (!this.models) {
        this.models = new KartModelManager({ label: 'trophy' });
        this.models.setStudioRenderer(this.studioRenderer, TROPHY_STUDIO_ENV_SCALE);
        this.models.root.position.y = TURNTABLE_KART_Y;
        this.models.root.scale.setScalar(TURNTABLE_KART_SCALE);
        this.turntableGroup.add(this.models.root);
      }
      if (!this.reflection && this.studioRenderer) {
        // Mirror image of the showcase rig about the glass top (seen through the hollow well)
        this.reflection = createReflectionKartModels('trophy-reflection');
        this.reflection.setStudioRenderer(this.studioRenderer, TROPHY_STUDIO_ENV_SCALE);
        this.reflection.root.position.y = 2 * TURNTABLE_GLASS_Y - TURNTABLE_KART_Y;
        this.reflection.root.scale.set(TURNTABLE_KART_SCALE, -TURNTABLE_KART_SCALE, TURNTABLE_KART_SCALE);
        this.turntableGroup.add(this.reflection.root);
      }
      this.models.setVisible(true);
      this.view.visualSteer = Math.sin(timeSec * 1.8) * .28;
      this.view.visualLean = this.view.visualSteer * .6;
      const tick = Math.floor(timeSec * 60);
      const poseDt = timeSec - this.lastPoseTime;
      this.models.poseShowcase(selectedCharacter, this.view, tick, timeSec, poseDt);
      this.models.orientForCamera(this.camera.position);
      if (this.reflection) {
        this.reflection.setVisible(true);
        this.reflection.poseShowcase(selectedCharacter, this.view, tick, timeSec, poseDt);
        this.reflection.orientForCamera(this.camera.position);
      }
      this.lastPoseTime = timeSec;
    } else {
      this.models?.setVisible(false);
      this.reflection?.setVisible(false);
      this.updateBillboard(selectedCharacter, spinYaw, timeSec);
    }

    // Pooled Floating Celebration Sparkle Field drifting upward in a spiral (zero allocations!)
    for (let i = 0; i < SPARKLE_COUNT; i++) {
      const life = ((timeSec * this.sparkleSpeed[i] + this.sparkleYPhase[i]) % 1 + 1) % 1;
      const r = this.sparkleRadius[i] + Math.sin(timeSec * 0.9 + i) * 0.25;
      const ang = this.sparkleAngle[i] + timeSec * (0.24 + (i % 5) * 0.045) + life * 1.5;
      const y = 0.45 + life * 7.6;
      const env = Math.sin(life * Math.PI);
      const twinkle = 0.58 + 0.42 * Math.sin(timeSec * 7.2 + i * 1.7);
      const sc = Math.max(0.005, this.sparkleScale[i] * env * twinkle);
      this.sparkleDummy.position.set(Math.sin(ang) * r, y, -Math.cos(ang) * r * 0.92 - 1.0);
      this.sparkleDummy.rotation.set(
        timeSec * this.sparkleSpin[i],
        timeSec * this.sparkleSpin[i] * 0.75 + i,
        0
      );
      this.sparkleDummy.scale.set(sc * 0.85, sc * 1.25, sc * 0.85);
      this.sparkleDummy.updateMatrix();
      this.sparkleMesh.setMatrixAt(i, this.sparkleDummy.matrix);
    }
    this.sparkleMesh.instanceMatrix.needsUpdate = true;

    // Subtle rich metallic gleam shimmer on earned Bronze / Silver / Gold cup materials
    const gleam = 0.5 + 0.5 * Math.sin(timeSec * 2.6);
    if (this.sharedEarnedMetalMats.bronze) {
      this.sharedEarnedMetalMats.bronze.emissiveIntensity =
        RANK_VISUALS.bronze.intensity + gleam * 0.14;
    }
    if (this.sharedEarnedMetalMats.silver) {
      this.sharedEarnedMetalMats.silver.emissiveIntensity =
        RANK_VISUALS.silver.intensity + gleam * 0.16;
    }
    if (this.sharedEarnedMetalMats.gold) {
      this.sharedEarnedMetalMats.gold.emissiveIntensity =
        RANK_VISUALS.gold.intensity + gleam * 0.22;
    }

    // Animate 12 gallery pedestals
    for (let i = 0; i < this.pedestals.length; i++) {
      const p = this.pedestals[i];
      if (p.rank === 'none') {
        // Very subtle slow rotation for faint empty glass slot silhouette
        p.trophyMesh.rotation.y = timeSec * 0.25 + i * 0.4;
        continue;
      }

      p.trophyMesh.rotation.y = timeSec * 1.45 + i * 0.55;
      p.trophyMesh.position.y = p.baseY + Math.sin(timeSec * 2.4 + i * 0.7) * 0.09;

      if (p.auraMat && p.rank !== 'master') {
        p.auraMat.opacity = 0.09 + 0.06 * (0.5 + 0.5 * Math.sin(timeSec * 2.8 + i * 0.8));
      }

      if (p.rank === 'gold' && p.haloRingA) {
        p.haloRingA.position.y = 1.72 + Math.sin(timeSec * 3.4 + i) * 0.055;
        p.haloRingA.rotation.y = timeSec * 1.8 + i;
        p.haloRingA.rotation.x = Math.sin(timeSec * 2.2 + i) * 0.14;
      } else if (p.rank === 'master') {
        const slotHue = (hueBase + i * 0.09) % 1;
        const prismPulse = 0.5 + 0.5 * Math.sin(timeSec * 4.2 + i);
        this.prismColor.setHSL(slotHue, 0.95, 0.56 + prismPulse * 0.08);
        this.prismHaloColor.setHSL((slotHue + 0.35) % 1, 0.96, 0.68);

        if (p.prismMat) {
          p.prismMat.emissive.copy(this.prismColor);
          p.prismMat.color.copy(this.prismHaloColor);
          p.prismMat.emissiveIntensity = 0.82 + prismPulse * 0.36;
        }
        if (p.auraMat) {
          p.auraMat.color.copy(this.prismColor);
          p.auraMat.opacity = 0.15 + prismPulse * 0.09;
        }
        if (p.ringMat) {
          p.ringMat.color.copy(this.prismHaloColor);
        }
        if (p.diamondMesh) {
          p.diamondMesh.rotation.y = -timeSec * 2.8;
          p.diamondMesh.rotation.x = timeSec * 1.5;
          p.diamondMesh.position.y = 1.92 + Math.sin(timeSec * 3.6 + i) * 0.08;
          p.diamondMesh.scale.setScalar(0.95 + prismPulse * 0.16);
        }
        if (p.haloRingA) {
          p.haloRingA.rotation.z = timeSec * 2.3;
          p.haloRingA.scale.setScalar(0.96 + prismPulse * 0.10);
        }
        if (p.haloRingB) {
          p.haloRingB.rotation.z = -timeSec * 2.0;
          p.haloRingB.scale.setScalar(1.04 - prismPulse * 0.08);
        }
      }
    }

    // Animate floating luminous Mission Medal star plaques behind the turntable
    for (let i = 0; i < this.missionPlaques.length; i++) {
      const pl = this.missionPlaques[i];
      const bobAmp = pl.isCrest ? 0.14 : 0.10;
      pl.group.position.y =
        pl.baseY + Math.sin(timeSec * 1.9 + pl.phase) * bobAmp;

      if (pl.rank !== 'none') {
        pl.starMesh.rotation.z = Math.sin(timeSec * 1.6 + pl.phase) * 0.22;
        if (pl.rank === 'master') {
          const mHue = (hueBase + i * 0.07) % 1;
          this.prismColor.setHSL(mHue, 0.92, 0.58);
          if (pl.prismMat) {
            pl.prismMat.emissive.copy(this.prismColor);
          }
          if (pl.rimMat) {
            pl.rimMat.color.copy(this.prismColor);
          }
        }
      }
    }
  }

  private updateBillboard(char: CharacterDef, spinYaw: number, timeSec: number): void {
    this.bindCharacter(char);
    const facingYaw = Math.atan2(this.camera.position.x, this.camera.position.z);
    this.kartMesh.rotation.set(0, facingYaw, 0);
    const gentleBob = Math.sin(timeSec * 2.5) * 0.045;
    const idlePurr = Math.sin(timeSec * 34.0) * 0.011;
    this.kartMesh.position.y = 0.68 + gentleBob + idlePurr;
    this.kartMesh.scale.set(1.0 - idlePurr * 0.45, 1.0 + idlePurr * 0.8, 1.0);

    const slice = computeKartAngleSlice(
      0,
      0,
      spinYaw,
      this.camera.position.x,
      this.camera.position.z
    );
    const tireFrame = (Math.floor(timeSec * 6) & 1) as 0 | 1;
    setKartMaterialCell(
      this.kartMat,
      slice,
      tireFrame,
      this.currentFlickerOffset
    );
    this.kartMat.uniforms.uTime.value = timeSec;
  }

  refreshAssets(): void {
    this.kartMat.uniforms.uSpriteTex.value = this.dummyTex;
    this.kartMat.uniforms.uPaletteTex.value = this.dummyTex;
    this.kartMat.uniforms.uGoldenLutTex.value = this.dummyTex;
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
    this.models?.root.removeFromParent();
    this.models?.dispose();
    this.models = null;
    this.reflection?.root.removeFromParent();
    this.reflection?.dispose();
    this.reflection = null;
    this.refreshAssets();
    this.clearDynamicGallery();
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}
