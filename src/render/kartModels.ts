// ============================================================================
// KRUNKED KARTZ — 3D ARCADE KART MODELS (articulated toon rigs)
// Chunky retro-arcade karts + drivers rendered from cached procedural rigs
// (see kartRigBuilder.ts) with crisp banded toon shading, an inverted-hull dark
// silhouette outline, NearestFilter pixel decals, a shimmering Golden material
// swap with the <5 s blink warning, and drift / boost / slipstream / trick aura.
//
// Every animation is driven purely from interpolated SimState plus render-rate
// timers & springs (NEVER mutates the sim): steering + counter-steer front
// wheels, speed-locked tyre spin with a blurred tread band, suspension bounce,
// countdown rev vibration, rocket-start / boost squat, brake nose-dive,
// hop squash-and-stretch, IK steering hands, drift lean + apex head-look,
// boost crouch, mid-air fist-pump 360 tricks, spin-out flailing, podium waves,
// and spring-damped scarves / ponytails / crowns / antennas / hover bob.
//
// Hero .glb karts (kartGlbLoader.ts) replace the procedural parts while bound
// and are drawn in the same hand-inked language: stepped cel bands, an
// inverted-hull ink line and a Fresnel rim tinted per era via setCelEra().
//
// The pool is fixed (8 racers + Time Trial ghost); a racer change only swaps
// cached geometry references, so racing allocates nothing per frame.
// ============================================================================

import * as THREE from 'three';
import {
  GOLDEN_BLINK_WARN_SEC,
  GroundType,
  MAX_KARTS,
  TRICK_CONFIG,
  type AssetPackMode,
  type CharacterDef,
  type KartStyle,
  type RenderSettings,
  type DriftDirection,
  type KartState,
  type SimState,
} from '../contracts/index.js';
import { projectPointToSpline, wrapAngle, type CompiledTrack } from '../contracts/splineMath.js';
import { createContactShadowTexture } from './kartSprites.js';
import {
  KART_MODEL_SCALE,
  getChassisFxAnchors,
  getKartDecalAtlas,
  getKartRigTemplate,
  type AccessoryLayout,
  type BakedPart,
  type KartFxAnchors,
  type RigTemplate,
} from './kartRigBuilder.js';
import {
  HeroKartRig,
  createHeroCelUniforms,
  createHeroPoseInput,
  getHeroKartLibrary,
  getStudioEnvironment,
  heroTierForSlot,
  setHeroCelEra,
  type HeroCelEra,
  type HeroKartLibrary,
} from './kartGlbLoader.js';

export { KART_MODEL_SCALE, getChassisFxAnchors, getKartDecalAtlas, getKartRigTemplate };
export type { KartExhaustStyle, KartFxAnchors, RigTemplate } from './kartRigBuilder.js';

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** Visual power-slide slip band (radians): the nose is never less / more sideways than this. */
export const DRIFT_SLIP_MIN_RAD = (22 * Math.PI) / 180;
export const DRIFT_SLIP_MAX_RAD = (28 * Math.PI) / 180;
/** Exponential follow rates (1 / s): the slide snaps in, and eases back out on release. */
export const DRIFT_SLIP_ATTACK = 42;
export const DRIFT_SLIP_RELEASE = 13;
/** Chassis roll into the slide at full drift (radians, ~9 deg). */
export const DRIFT_ROLL_RAD = 0.16;

/**
 * Yaw slip the kart is DRAWN with (radians, same sign convention as the sim's
 * `driftAngleOffset`: drifting right swings the nose to -yaw). The sim eases its own offset in
 * over half a second and lets a counter-steer shrink it to 5 deg, which reads as a kart that
 * is merely turning; the drawn slide is clamped into the 22-28 deg band the moment a drift
 * is live so the power-slide is unmistakable, and simply follows the sim once it ends.
 */
export function computeDriftSlipTarget(driftState: DriftDirection, simOffsetRad: number): number {
  const sim = Number.isFinite(simOffsetRad) ? simOffsetRad : 0;
  if (driftState === 'none') return sim;
  const sign = driftState === 'right' ? -1 : 1;
  return sign * clamp(Math.abs(sim), DRIFT_SLIP_MIN_RAD, DRIFT_SLIP_MAX_RAD);
}

/** One frame of the drawn slip following its target (fast attack while drifting). */
export function stepDriftSlip(current: number, target: number, drifting: boolean, dt: number): number {
  const rate = drifting ? DRIFT_SLIP_ATTACK : DRIFT_SLIP_RELEASE;
  return current + (target - current) * (1 - Math.exp(-rate * Math.max(0, dt)));
}

/**
 * Front wheel steer angle (art space, + = toward the kart's right) from the
 * sim's deterministic visualSteer cue. In a drift the wheels counter-steer
 * against the slide; pushing the stick outward deepens the counter-steer.
 */
export function computeFrontWheelSteer(visualSteer: number, driftState: DriftDirection): number {
  const v = Number.isFinite(visualSteer) ? visualSteer : 0;
  if (driftState === 'none') return clamp(v, -1, 1) * 0.42;
  const sign = driftState === 'right' ? 1 : -1;
  const stick = clamp((v - sign * 0.65) / 0.45, -1, 1);
  return clamp(-sign * 0.3 + stick * 0.2, -0.55, 0.55);
}

/**
 * The kart style actually rendered: an active Custom Pack always uses its
 * 25-angle billboard sheets (LUTs + tire flicker), whatever the setting says.
 */
export function resolveEffectiveKartStyle(
  settings: Pick<RenderSettings, 'kartStyle'>,
  packMode: AssetPackMode
): KartStyle {
  if (packMode === 'custom') return '2d';
  return settings.kartStyle === '2d' ? '2d' : '3d';
}

// ============================================================================
// SHADERS
// ============================================================================

const TOON_VERT = /* glsl */ `
attribute vec3 aCol;
attribute vec2 aUv;
attribute vec3 aMat;
varying vec3 vCol;
varying vec2 vUv;
varying vec3 vMat;
varying vec3 vNrm;
varying vec3 vViewPos;
void main() {
  vCol = aCol;
  vUv = aUv;
  vMat = aMat;
  vNrm = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vViewPos = mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

const TOON_FRAG = /* glsl */ `
uniform sampler2D uAtlas;
uniform float uGolden;      // 0..1 golden invincibility swap
uniform vec3 uAuraColor;    // drift tier / boost / slipstream / trick tint
uniform float uAuraMix;
uniform float uFlash;       // hit flash / invulnerability pulse
uniform float uTime;
uniform float uGhost;       // 1 = opaque, <1 = Time Trial ghost
uniform float uReadBoost;   // 1 inside the tiny rear-view mirror inset
uniform float uSpinBlur;    // 1 = motion-blurred tread band
uniform float uGlowPulse;   // brake-light / flicker boost for glow parts

varying vec3 vCol;
varying vec2 vUv;
varying vec3 vMat;
varying vec3 vNrm;
varying vec3 vViewPos;

const vec3 RAMP_WARM = vec3(1.0, 0.965, 0.84);
const vec3 RAMP_COOL = vec3(0.149, 0.102, 0.361);
const vec3 PAINT_DARK = vec3(0.07, 0.06, 0.1);
const float CLARITY_NEAR = 16.0;
const float CLARITY_FAR = 70.0;

void main() {
  float cell = floor(vMat.z + 0.5);
  if (uSpinBlur > 0.5 && (abs(cell - 1.0) < 0.5 || abs(cell - 24.0) < 0.5)) cell = 2.0;
  vec2 cuv = clamp(vUv - floor(vUv * 0.99999), 0.0, 0.9999);
  vec2 texel = floor(cuv * 16.0) + 0.5;
  vec2 cellXY = vec2(mod(cell, 8.0), floor(cell / 8.0));
  vec4 decal = texture2D(uAtlas, (cellXY * 16.0 + texel) / 128.0);
  if (decal.a < 0.5) discard;

  vec3 base = vCol * decal.r;
  base = mix(base, vec3(1.0), decal.g);
  base = mix(base, PAINT_DARK, decal.b);

  vec3 N = normalize(vNrm) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 V = normalize(-vViewPos);
  vec3 L = normalize(vec3(-0.42, 0.8, 0.45));
  float ndl = dot(N, L);
  float ndv = max(dot(N, V), 0.0);

  vec3 col;
  if (vMat.x > 0.5) {
    // Emissive pixels (taillights, thrusters, glints) are never shaded
    col = min(vec3(1.0), base * (1.1 + 0.16 * uGlowPulse) + 0.03 + 0.05 * uGlowPulse);
  } else {
    // Crisp 4-band toon ramp (matches the sprite rasterizer's light bands)
    if (ndl > 0.36) col = mix(base * 1.06, RAMP_WARM, 0.1);
    else if (ndl > -0.12) col = base;
    else if (ndl > -0.55) col = mix(base * 0.76, RAMP_COOL, 0.12);
    else col = mix(base * 0.56, RAMP_COOL, 0.22);
    if (vMat.y > 0.5) {
      // Hard-edged lacquer glint on glossy paint / chrome
      float sp = dot(N, normalize(L + V));
      if (sp > 0.95) col = mix(col, vec3(1.0, 0.98, 0.92), 0.6);
      else if (sp > 0.88) col = mix(col, vec3(1.0, 0.98, 0.92), 0.16);
    }
    // Warm rim definition so the silhouette pops on dark asphalt
    if (ndv < 0.3 && ndl > -0.3) col += vec3(0.09, 0.075, 0.045);
  }

  if (uGolden > 0.01) {
    float lum = dot(col, vec3(0.299, 0.587, 0.114));
    float wave = 0.12 * sin(uTime * 13.0 + vViewPos.y * 5.0 - vViewPos.x * 3.0);
    float g = clamp(lum * 0.92 + 0.1 + wave, 0.0, 1.0);
    vec3 gold = g < 0.3 ? vec3(0.42, 0.22, 0.03)
      : g < 0.55 ? vec3(0.86, 0.56, 0.08)
      : g < 0.8 ? vec3(1.0, 0.8, 0.22)
      : vec3(1.0, 0.96, 0.66);
    float sparkle = step(0.93, fract((vViewPos.x - vViewPos.y) * 2.2 + uTime * 2.6));
    gold = min(vec3(1.0), gold + vec3(0.5, 0.45, 0.3) * sparkle + vec3(0.14, 0.1, 0.02) * pow(1.0 - ndv, 2.0));
    col = mix(col, gold, uGolden);
  }

  if (uAuraMix > 0.01) {
    float fres = pow(1.0 - ndv, 2.0);
    float sweep = 0.5 + 0.5 * sin(uTime * 19.0 - vViewPos.y * 7.0 + vViewPos.x * 2.5);
    float pulse = 0.78 + 0.22 * sin(uTime * 24.0);
    col = mix(col, uAuraColor, clamp((fres * 1.05 * pulse + sweep * 0.14) * uAuraMix, 0.0, 0.88));
  }

  float clarity = max(smoothstep(CLARITY_NEAR, CLARITY_FAR, -vViewPos.z), uReadBoost);
  if (clarity > 0.01) {
    float lum = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 lifted = mix(vec3(lum), col, 1.18);
    lifted = clamp((lifted - 0.5) * 1.12 + 0.5 + 0.055, 0.0, 1.0);
    col = mix(col, lifted, clarity * 0.75);
  }

  if (uFlash > 0.01) col = mix(col, vec3(1.0, 0.98, 0.92), uFlash);

  float alpha = 1.0;
  if (uGhost < 0.98) {
    float scan = 0.86 + 0.14 * sin(gl_FragCoord.y * 1.4 - uTime * 9.0);
    col = mix(col, vec3(0.45, 0.92, 1.0), 0.42) * scan;
    alpha = uGhost;
  }
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), alpha);
}
`;

const OUTLINE_VERT = /* glsl */ `
attribute vec3 aOutN;
uniform float uOutlineScale;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 n = normalize(normalMatrix * aOutN);
  // ~2 px silhouette at every distance (world-width grows with view depth)
  float w = clamp(-mv.z * 0.0026, 0.011, 0.085) * uOutlineScale;
  mv.xyz += n * w;
  gl_Position = projectionMatrix * mv;
}
`;

const OUTLINE_FRAG = /* glsl */ `
uniform vec3 uOutlineColor;
void main() {
  gl_FragColor = vec4(uOutlineColor, 1.0);
}
`;

function createToonMaterial(ghost: boolean): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    vertexShader: TOON_VERT,
    fragmentShader: TOON_FRAG,
    side: THREE.DoubleSide,
    transparent: ghost,
    depthWrite: !ghost,
    uniforms: {
      uAtlas: { value: getKartDecalAtlas() },
      uGolden: { value: 0 },
      uAuraColor: { value: new THREE.Color(0, 0, 0) },
      uAuraMix: { value: 0 },
      uFlash: { value: 0 },
      uTime: { value: 0 },
      uGhost: { value: ghost ? 0.52 : 1 },
      uReadBoost: { value: 0 },
      uSpinBlur: { value: 0 },
      uGlowPulse: { value: 0 },
    },
  });
  return mat;
}

function createOutlineMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: OUTLINE_VERT,
    fragmentShader: OUTLINE_FRAG,
    side: THREE.BackSide,
    uniforms: {
      uOutlineScale: { value: 1 },
      uOutlineColor: { value: new THREE.Color(0.035, 0.03, 0.07) },
    },
  });
}

// ============================================================================
// RIG SLOTS
// ============================================================================

interface PartNode {
  node: THREE.Group;
  main: THREE.Mesh;
  outline: THREE.Mesh;
  /** Outline shown at near range only (small parts) */
  detail: boolean;
}

interface RigSlot {
  active: boolean;
  baseVisible: boolean;
  slotIndex: number;
  /** Sim kart id currently drawn by this rig (-1 = none) */
  kartId: number;
  isGhost: boolean;
  charId: string;
  tpl: RigTemplate | null;
  x: number;
  z: number;

  root: THREE.Group;
  art: THREE.Group;
  body: THREE.Group;
  steerTilt: THREE.Group;
  steerSpin: THREE.Group;
  hip: THREE.Group;
  neck: THREE.Group;
  wheelPivots: THREE.Group[];
  wheelSpins: THREE.Group[];
  accNodes: THREE.Group[];

  chassis: PartNode;
  steer: PartNode;
  wheels: PartNode[];
  torso: PartNode;
  head: PartNode;
  armU: PartNode[];
  armF: PartNode[];
  acc: PartNode[];
  parts: PartNode[];

  toonMat: THREE.ShaderMaterial;
  outlineMat: THREE.ShaderMaterial;
  shadow: THREE.Mesh;
  shadowMat: THREE.MeshBasicMaterial;

  // ---- visual-only animation state (never written back to the sim) ----
  animInit: boolean;
  lastTick: number;
  prevFwd: number;
  prevYawS: number;
  accelRaw: number;
  yawRateRaw: number;
  accel: number;
  yawRate: number;
  prevGrounded: boolean;
  airTime: number;
  heave: number;
  heaveV: number;
  noseUp: number;
  noseUpV: number;
  prevBoostTimer: number;
  prevBoostTier: number;
  boostKick: number;
  wheelSteer: number;
  wheelDrop: number;
  /** Drawn power-slide yaw slip (rad) and its -1..1 signed amount (drives the chassis roll) */
  driftSlip: number;
  driftLean: number;
  spinF: number;
  spinR: number;
  prevRank: number;
  passTimer: number;
  crouch: number;
  wFist: number;
  wFlail: number;
  wWave: number;
  accAng: Float32Array; // [x, z] per accessory
  accVel: Float32Array;
  ghostPrevX: number;
  ghostPrevZ: number;

  // ---- hero .glb (replaces the procedural parts while bound) ----
  /** Child of `body` cancelling the art-space mirror + scale: world metres, +X left, +Z forward. */
  heroMount: THREE.Group;
  /** Whole-kart hero pose (bank, flip, wobble, stretch) about the kart centre. */
  heroAnim: THREE.Group;
  /** Per-model fit (yaw offset, uniform scale, seat offset). */
  heroNorm: THREE.Group;
  hero: HeroKartRig | null;
  heroSeen: number;
  heroChar: string;
  heroPreview: boolean;
}

export interface KartModelManagerOptions {
  /** Hero .glb library (default: the shared one; null = procedural rigs only). */
  heroLibrary?: HeroKartLibrary | null;
  /** Surface label for hero bind stats ('race', 'turntable', 'trophy'). */
  label?: string;
}

/**
 * The slice of KartState the 3D rig animator reads. Lets non-race callers (the
 * Character Select showcase) pose a rig without a SimState; adding a new read in
 * animateKart fails typecheck until the field is listed here.
 */
export type KartAnimView = Pick<
  KartState,
  | 'id'
  | 'slot'
  | 'x'
  | 'y'
  | 'z'
  | 'prevX'
  | 'prevY'
  | 'prevZ'
  | 'yaw'
  | 'prevYaw'
  | 'pitch'
  | 'roll'
  | 'forwardSpeed'
  | 'grounded'
  | 'groundType'
  | 'splineT'
  | 'visualSteer'
  | 'visualLean'
  | 'driftState'
  | 'driftTier'
  | 'driftAngleOffset'
  | 'boostTier'
  | 'boostTimer'
  | 'goldenTimer'
  | 'invulnTimer'
  | 'hitFlashTimer'
  | 'spinoutTimer'
  | 'squishTimer'
  | 'squashY'
  | 'shakeOffset'
  | 'slipstreamActive'
  | 'startRevCharge'
  | 'tireFlickerFrame'
  | 'trickAnimTimer'
  | 'trickLandingBoostPending'
  | 'finished'
  | 'rank'
>;

const ZERO_GEO = new THREE.BufferGeometry();
const WHITE = new THREE.Color(1, 1, 1);

const SHADOW_FOOTPRINT = 1.25;
const SPEED_NORM = 42;
const MAX_SPIN_RATE = 40;
const BLUR_SPIN_RATE = 22;
const DETAIL_OUTLINE_DIST = 42;
const DETAIL_MESH_DIST = 95;
/** Beyond this a hero ink hull is sub-pixel: skip its draw call (the cel body still renders). */
const HERO_INK_MAX_DIST = 190;

export class KartModelManager {
  readonly root = new THREE.Group();

  private readonly slots: RigSlot[] = [];
  private readonly ghostSlot: RigSlot;
  private readonly shadowGeo: THREE.PlaneGeometry;
  private readonly shadowTex: THREE.DataTexture;

  // Scratch (zero per-frame allocations)
  private readonly vA = new THREE.Vector3();
  private readonly vB = new THREE.Vector3();
  private readonly vS = new THREE.Vector3();
  private readonly vT = new THREE.Vector3();
  private readonly vE = new THREE.Vector3();
  private readonly vPole = new THREE.Vector3();
  private readonly vDir = new THREE.Vector3();
  private readonly eTorso = new THREE.Euler();
  private readonly xAxis = new THREE.Vector3(1, 0, 0);
  private readonly zAxis = new THREE.Vector3(0, 0, 1);
  private readonly yAxis = new THREE.Vector3(0, 1, 0);
  private readonly heroPose = createHeroPoseInput();

  private readonly heroLib: HeroKartLibrary | null;
  private readonly label: string;
  private studioRenderer: THREE.WebGLRenderer | null = null;
  /** Studio env strength: 1 on the unlit turntable, lower where scene lights already fill. */
  private studioEnvScale = 1;
  private celEra: HeroCelEra = 'studio';
  private inkWeight = 1;
  /** Era rim + band tints shared (by reference) with every hero material this manager binds. */
  private readonly heroCel = createHeroCelUniforms('studio');

  constructor(opts: KartModelManagerOptions = {}) {
    this.heroLib = opts.heroLibrary === undefined ? getHeroKartLibrary() : opts.heroLibrary;
    this.label = opts.label ?? 'models';
    this.heroLib?.ensureManifest();
    this.root.name = 'kart-models-3d';
    this.shadowGeo = new THREE.PlaneGeometry(1, 1);
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.shadowTex = createContactShadowTexture();
    for (let i = 0; i < MAX_KARTS; i++) this.slots.push(this.createSlot(i, false));
    this.ghostSlot = this.createSlot(-1, true);
  }

  private makePart(parent: THREE.Object3D, toon: THREE.Material, outline: THREE.Material, detail: boolean): PartNode {
    const node = new THREE.Group();
    const main = new THREE.Mesh(ZERO_GEO, toon);
    const out = new THREE.Mesh(ZERO_GEO, outline);
    out.renderOrder = -1;
    node.add(main);
    node.add(out);
    parent.add(node);
    return { node, main, outline: out, detail };
  }

  private createSlot(slotIndex: number, isGhost: boolean): RigSlot {
    const toonMat = createToonMaterial(isGhost);
    const outlineMat = createOutlineMaterial();
    const root = new THREE.Group();
    root.rotation.order = 'YXZ';
    root.visible = false;
    this.root.add(root);
    const art = new THREE.Group();
    art.scale.set(-KART_MODEL_SCALE, KART_MODEL_SCALE, KART_MODEL_SCALE);
    root.add(art);
    const body = new THREE.Group();
    art.add(body);
    const steerTilt = new THREE.Group();
    body.add(steerTilt);
    const steerSpin = new THREE.Group();
    steerTilt.add(steerSpin);
    const hip = new THREE.Group();
    body.add(hip);
    const neck = new THREE.Group();
    hip.add(neck);

    const P = (parent: THREE.Object3D, detail = false): PartNode => this.makePart(parent, toonMat, outlineMat, detail);
    const chassis = P(body);
    const steer = P(steerSpin, true);
    const torso = P(hip);
    const head = P(neck);
    const armU = [P(body, true), P(body, true)];
    const armF = [P(body, true), P(body, true)];

    const wheelPivots: THREE.Group[] = [];
    const wheelSpins: THREE.Group[] = [];
    const wheels: PartNode[] = [];
    for (let w = 0; w < 4; w++) {
      const pivot = new THREE.Group();
      art.add(pivot);
      const spin = new THREE.Group();
      pivot.add(spin);
      wheelPivots.push(pivot);
      wheelSpins.push(spin);
      wheels.push(P(spin));
    }
    const accNodes: THREE.Group[] = [];
    const acc: PartNode[] = [];
    for (let a = 0; a < 2; a++) {
      const n = new THREE.Group();
      body.add(n);
      accNodes.push(n);
      acc.push(P(n, true));
    }

    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -5,
      polygonOffsetUnits: -5,
    });
    if (isGhost) shadowMat.opacity = 0.6;
    const shadow = new THREE.Mesh(this.shadowGeo, shadowMat);
    shadow.visible = false;
    shadow.renderOrder = 2;
    this.root.add(shadow);

    if (isGhost) {
      for (const part of [chassis, steer, torso, head, ...armU, ...armF, ...wheels, ...acc]) {
        part.outline.visible = false;
        part.main.renderOrder = 3;
      }
    }

    const parts = [chassis, steer, torso, head, ...armU, ...armF, ...wheels, ...acc];

    const heroMount = new THREE.Group();
    heroMount.name = 'hero-mount';
    heroMount.scale.set(-1 / KART_MODEL_SCALE, 1 / KART_MODEL_SCALE, 1 / KART_MODEL_SCALE);
    heroMount.visible = false;
    body.add(heroMount);
    const heroAnim = new THREE.Group();
    heroMount.add(heroAnim);
    const heroNorm = new THREE.Group();
    heroAnim.add(heroNorm);

    return {
      active: false,
      baseVisible: false,
      slotIndex,
      kartId: -1,
      isGhost,
      charId: '',
      tpl: null,
      x: 0,
      z: 0,
      root,
      art,
      body,
      steerTilt,
      steerSpin,
      hip,
      neck,
      wheelPivots,
      wheelSpins,
      accNodes,
      chassis,
      steer,
      wheels,
      torso,
      head,
      armU,
      armF,
      acc,
      parts,
      toonMat,
      outlineMat,
      shadow,
      shadowMat,
      animInit: false,
      lastTick: -1,
      prevFwd: 0,
      prevYawS: 0,
      accelRaw: 0,
      yawRateRaw: 0,
      accel: 0,
      yawRate: 0,
      prevGrounded: true,
      airTime: 0,
      heave: 0,
      heaveV: 0,
      noseUp: 0,
      noseUpV: 0,
      prevBoostTimer: 0,
      prevBoostTier: 0,
      boostKick: 0,
      wheelSteer: 0,
      wheelDrop: 0,
      driftSlip: 0,
      driftLean: 0,
      spinF: 0,
      spinR: 0,
      prevRank: 0,
      passTimer: 0,
      crouch: 0,
      wFist: 0,
      wFlail: 0,
      wWave: 0,
      accAng: new Float32Array(4),
      accVel: new Float32Array(4),
      ghostPrevX: 0,
      ghostPrevZ: 0,
      heroMount,
      heroAnim,
      heroNorm,
      hero: null,
      heroSeen: -1,
      heroChar: '',
      heroPreview: false,
    };
  }

  // ==========================================================================
  // HERO .GLB BINDING
  // ==========================================================================

  /**
   * Attaches the WebGL renderer whose PMREM studio environment lights this
   * manager's hero materials (generated lazily on the first hero bind).
   */
  setStudioRenderer(renderer: THREE.WebGLRenderer | null, envScale = 1): void {
    this.studioEnvScale = envScale;
    if (this.studioRenderer === renderer) return;
    this.studioRenderer = renderer;
    const env = this.getStudioEnv();
    for (const slot of this.slots) slot.hero?.setEnvMap(env);
  }

  /**
   * Tints the hero cel-ink Fresnel rim for the active visual era ('studio' for
   * Character Select / Podium / Trophy Room). Cheap: copies a few uniforms.
   */
  setCelEra(era: HeroCelEra): void {
    if (era === this.celEra) return;
    this.celEra = era;
    setHeroCelEra(this.heroCel, era);
  }

  getCelEra(): HeroCelEra {
    return this.celEra;
  }

  /**
   * Hero ink line weight multiplier (1 = race weight). Small showcase canvases
   * (Character Select turntable, podium) bump it so the keyline survives at ~1 px.
   */
  setInkWeight(weight: number): void {
    this.inkWeight = Number.isFinite(weight) ? clamp(weight, 0.25, 4) : 1;
  }

  private getStudioEnv(): THREE.Texture | null {
    return this.studioRenderer ? getStudioEnvironment(this.studioRenderer) : null;
  }

  private setProceduralVisible(slot: RigSlot, visible: boolean): void {
    for (const part of slot.parts) part.node.visible = visible && part.main.geometry !== ZERO_GEO;
    for (const pivot of slot.wheelPivots) pivot.visible = visible;
    slot.heroMount.visible = !visible;
  }

  private unbindHero(slot: RigSlot): void {
    const hero = slot.hero;
    if (!hero) return;
    slot.hero = null;
    hero.dispose();
    this.heroLib?.release(hero.asset, this.label);
    this.setProceduralVisible(slot, true);
  }

  /**
   * Per-frame hero check: a single integer compare unless the library, racer or
   * preview target changed. Missing / loading models keep the procedural rig.
   */
  private syncHero(slot: RigSlot, charDef: CharacterDef, usePreview: boolean): void {
    const lib = this.heroLib;
    const tpl = slot.tpl;
    if (!lib || slot.isGhost || !tpl) return;
    if (slot.heroSeen === lib.version && slot.heroChar === charDef.id && slot.heroPreview === usePreview) return;
    slot.heroSeen = lib.version;
    slot.heroChar = charDef.id;
    slot.heroPreview = usePreview;
    const asset = lib.resolveAsset(charDef.slotIndex, usePreview);
    const tier = heroTierForSlot(charDef.slotIndex);
    let hero = slot.hero;
    if (hero && (hero.asset !== asset || hero.tier !== tier)) {
      this.unbindHero(slot);
      hero = null;
    }
    if (!asset || asset.disposed) return;
    if (!hero) {
      hero = new HeroKartRig(asset, tier, lib, this.getStudioEnv(), this.studioEnvScale, this.heroCel);
      lib.acquire(asset, this.label);
      slot.hero = hero;
      this.setProceduralVisible(slot, false);
    }
    const entry = lib.resolveEntry(charDef.slotIndex, usePreview);
    const ver = lib.getEntryVersion(usePreview);
    if (hero.fitKey !== tpl || hero.entry !== entry || hero.entryVersion !== ver) {
      const L = tpl.layout;
      hero.fit(slot.heroAnim, slot.heroNorm, L.shadowL / 1.12, L.shadowW / 1.12, entry, ver, tpl.anchors);
      hero.fitKey = tpl;
    }
  }

  /** Hero rig currently bound to race kart index `i` (QA / tests). */
  getHeroRigForKartIndex(i: number): HeroKartRig | null {
    const slot = this.slots[i];
    return slot && slot.active ? slot.hero : null;
  }

  private static setPart(part: PartNode, baked: BakedPart | null): void {
    if (!baked) {
      part.node.visible = false;
      part.main.geometry = ZERO_GEO;
      part.outline.geometry = ZERO_GEO;
      return;
    }
    part.node.visible = true;
    part.main.geometry = baked.main;
    part.outline.geometry = baked.outline ?? ZERO_GEO;
    part.outline.visible = baked.outline !== null && part.outline.visible;
  }

  /** Swaps cached rig geometry + layout into a slot (only when the racer changes). */
  private bindRig(slot: RigSlot, charDef: CharacterDef): void {
    if (slot.charId === charDef.id && slot.tpl) return;
    const tpl = getKartRigTemplate(charDef);
    slot.tpl = tpl;
    slot.charId = charDef.id;
    this.resetAnim(slot);
    const L = tpl.layout;
    if (!slot.isGhost) {
      for (const part of slot.parts) part.outline.visible = true;
    }
    KartModelManager.setPart(slot.chassis, tpl.parts.chassis);
    KartModelManager.setPart(slot.steer, tpl.parts.steer);
    KartModelManager.setPart(slot.torso, tpl.parts.torso);
    KartModelManager.setPart(slot.head, tpl.parts.head);
    for (let s = 0; s < 2; s++) {
      KartModelManager.setPart(slot.armU[s], tpl.parts.armU);
      KartModelManager.setPart(slot.armF[s], tpl.parts.armF);
    }
    for (let w = 0; w < 4; w++) {
      const wl = L.wheels[w];
      KartModelManager.setPart(slot.wheels[w], wl.front ? tpl.parts.wheelF : tpl.parts.wheelR);
      slot.wheelPivots[w].position.set(wl.x, wl.y, wl.z);
      // Hub caps face outboard on the left wheels too
      slot.wheels[w].node.scale.set(wl.left ? -1 : 1, 1, 1);
    }
    slot.steerTilt.position.set(L.steerPivot[0], L.steerPivot[1], L.steerPivot[2]);
    slot.steerTilt.rotation.set(L.steerTilt, 0, 0);
    slot.hip.position.set(L.hip[0], L.hip[1], L.hip[2]);
    slot.neck.position.set(L.neck[0], L.neck[1], L.neck[2]);

    for (let a = 0; a < 2; a++) {
      const layout: AccessoryLayout | null = L.acc[a];
      const node = slot.accNodes[a];
      KartModelManager.setPart(slot.acc[a], a === 0 ? tpl.parts.acc0 : tpl.parts.acc1);
      if (!layout) {
        node.visible = false;
        continue;
      }
      node.visible = true;
      const parent = layout.parent === 'head' ? slot.neck : layout.parent === 'torso' ? slot.hip : slot.body;
      if (node.parent !== parent) parent.add(node);
      node.position.set(layout.pivot[0], layout.pivot[1], layout.pivot[2]);
      node.rotation.set(0, 0, 0);
    }
    slot.accAng.fill(0);
    slot.accVel.fill(0);
    if (slot.isGhost) {
      for (const part of slot.parts) part.outline.visible = false;
    }
    // A bound hero model keeps the procedural parts hidden across racer swaps
    if (slot.hero) this.setProceduralVisible(slot, false);
  }

  private resetAnim(slot: RigSlot): void {
    slot.animInit = false;
    slot.lastTick = -1;
    slot.accel = 0;
    slot.accelRaw = 0;
    slot.yawRate = 0;
    slot.yawRateRaw = 0;
    slot.heave = 0;
    slot.heaveV = 0;
    slot.noseUp = 0;
    slot.noseUpV = 0;
    slot.boostKick = 0;
    slot.airTime = 0;
    slot.passTimer = 0;
    slot.prevRank = 0;
    slot.crouch = 0;
    slot.wFist = 0;
    slot.wFlail = 0;
    slot.wWave = 0;
    slot.wheelDrop = 0;
    slot.driftSlip = 0;
    slot.driftLean = 0;
    slot.accAng.fill(0);
    slot.accVel.fill(0);
  }

  /** Resets visual-only spring state on race/track reload. */
  resetVisualState(): void {
    for (const slot of this.slots) this.resetAnim(slot);
    this.resetAnim(this.ghostSlot);
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  /** World-space-scaled VFX anchors for the racer rendered in kart index `i` (null if none). */
  getAnchorsForKartIndex(i: number): KartFxAnchors | null {
    const slot = this.slots[i];
    if (!slot || !slot.active || !slot.tpl) return null;
    return slot.hero ? slot.hero.anchors : slot.tpl.anchors;
  }

  /** Anchors for the rig drawing sim kart `kartId` (null when no 3D rig draws it). */
  getAnchorsForKartId(kartId: number): KartFxAnchors | null {
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (slot.active && slot.kartId === kartId && slot.tpl) return slot.hero ? slot.hero.anchors : slot.tpl.anchors;
    }
    return null;
  }

  /**
   * Yaw slip (rad) the rig of sim kart `kartId` is drawn with, or NaN when no 3D rig draws
   * it. VFX use it so tyre sparks / flames stay glued to the slid-out rear end.
   */
  getDriftSlipForKartId(kartId: number): number {
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (slot.active && slot.kartId === kartId && slot.tpl) return slot.driftSlip;
    }
    return Number.NaN;
  }

  private hideSlot(slot: RigSlot): void {
    slot.active = false;
    slot.kartId = -1;
    slot.baseVisible = false;
    slot.root.visible = false;
    slot.shadow.visible = false;
  }

  syncFromState(
    state: SimState,
    characters: Record<string, CharacterDef>,
    interpAlpha: number,
    compiledTrack: CompiledTrack | null,
    timeSec: number,
    dt = 1 / 60
  ): void {
    const alpha = clamp(interpAlpha, 0, 1);
    const safeDt = clamp(dt, 0.001, 0.05);
    const isCountdown = state.phase === 'countdown';
    this.heroCel.uCelFx.value.y = timeSec % 3600;

    for (let i = 0; i < MAX_KARTS; i++) {
      const slot = this.slots[i];
      const kart: KartState | undefined = state.karts[i];
      if (!kart || !kart.alive || kart.battleEliminated) {
        this.hideSlot(slot);
        continue;
      }
      const charDef = characters[kart.characterId] ?? this.fallbackCharacter(characters, kart.slot, slot);
      if (!charDef) {
        this.hideSlot(slot);
        continue;
      }
      slot.active = true;
      slot.slotIndex = kart.slot;
      slot.kartId = kart.id;
      this.bindRig(slot, charDef);
      // The F9 local .glb preview rides on Player 1's kart
      this.syncHero(slot, charDef, kart.isHuman && kart.humanIndex === 0);
      this.animateKart(slot, kart, state.tick, alpha, compiledTrack, timeSec, safeDt, isCountdown);
    }

    const ghost = state.ghostPlayback;
    const gSlot = this.ghostSlot;
    const ghostChar = ghost && ghost.active ? characters[ghost.tape.characterId] : undefined;
    if (ghost && ghost.active && ghostChar) {
      const wasActive = gSlot.active;
      gSlot.active = true;
      this.bindRig(gSlot, ghostChar);
      this.animateGhost(gSlot, ghost.x, ghost.y, ghost.z, ghost.yaw, ghost.driftTier, ghost.boostTier, wasActive, timeSec, safeDt);
    } else {
      this.hideSlot(gSlot);
    }
  }

  /**
   * Builds (and caches) the rig template of every racer + the ghost in a freshly
   * created race, so per-frame syncFromState only ever binds cached geometry. Call at
   * scene load, regardless of the active style (a mid-race 2D -> 3D toggle stays free).
   */
  prewarm(state: SimState, characters: Record<string, CharacterDef>): void {
    for (let i = 0; i < state.karts.length; i++) {
      const charDef = characters[state.karts[i].characterId];
      if (!charDef) continue;
      getKartRigTemplate(charDef);
      this.heroLib?.request(charDef.slotIndex); // manifest-listed hero .glb only
    }
    const ghost = state.ghostPlayback;
    const ghostChar = ghost ? characters[ghost.tape.characterId] : undefined;
    if (ghostChar) getKartRigTemplate(ghostChar);
  }

  /**
   * Show just one racer in a menu viewport. Podium places keep separate
   * animation histories while sharing the turntable scene and renderer.
   */
  poseShowcase(charDef: CharacterDef, kart: KartAnimView, tick: number, timeSec: number, dt = 1 / 60): void {
    const slot = this.slots[kart.slot] ?? this.slots[0];
    this.heroCel.uCelFx.value.y = timeSec % 3600;
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i] !== slot) this.hideSlot(this.slots[i]);
    }
    this.hideSlot(this.ghostSlot);
    slot.active = true;
    slot.slotIndex = kart.slot;
    slot.kartId = kart.id;
    this.bindRig(slot, charDef);
    // Slot 0 is the player's own pick (Character Select / Trophy Room): it shows the F9 preview
    this.syncHero(slot, charDef, kart.slot === 0);
    this.animateKart(slot, kart, tick, 1, null, timeSec, clamp(dt, 0.001, 0.05), false);
  }

  private fallbackCharacter(characters: Record<string, CharacterDef>, kartSlot: number, slot: RigSlot): CharacterDef | undefined {
    // Only reached for unknown ids; reuse the bound racer when possible
    if (slot.tpl && characters[slot.charId]) return characters[slot.charId];
    for (const key in characters) {
      const c = characters[key];
      if (c.slotIndex === kartSlot % 30) return c;
    }
    for (const key in characters) return characters[key];
    return undefined;
  }

  private animateKart(
    slot: RigSlot,
    kart: KartAnimView,
    tick: number,
    alpha: number,
    track: CompiledTrack | null,
    t: number,
    dt: number,
    isCountdown: boolean
  ): void {
    const tpl = slot.tpl;
    if (!tpl) return;
    const L = tpl.layout;
    const S = KART_MODEL_SCALE;

    // ---- per-sim-tick derivatives (render frames between ticks reuse them) ----
    if (tick < slot.lastTick) this.resetAnim(slot);
    if (slot.lastTick !== tick) {
      if (slot.lastTick >= 0) {
        const ticks = clamp(tick - slot.lastTick, 1, 10);
        const span = ticks / 60;
        slot.accelRaw = clamp((kart.forwardSpeed - slot.prevFwd) / span, -120, 120);
        slot.yawRateRaw = clamp(wrapAngle(kart.yaw - slot.prevYawS) / span, -6, 6);
      }
      slot.prevFwd = kart.forwardSpeed;
      slot.prevYawS = kart.yaw;
      slot.lastTick = tick;
    }
    if (kart.rank > 0 && kart.rank < slot.prevRank && kart.forwardSpeed > 10 && !kart.finished) {
      slot.passTimer = .42;
    }
    slot.prevRank = kart.rank;
    slot.passTimer = Math.max(0, slot.passTimer - dt);
    const follow = Math.min(1, dt * 9);
    slot.accel += (slot.accelRaw - slot.accel) * follow;
    slot.yawRate += (slot.yawRateRaw - slot.yawRate) * follow;

    // ---- impulses: landing thump, boost / rocket-start launch ----
    if (!slot.animInit) {
      slot.animInit = true;
      slot.prevGrounded = kart.grounded;
      slot.prevBoostTimer = kart.boostTimer;
      slot.prevBoostTier = kart.boostTier;
    } else {
      if (!kart.grounded) {
        slot.airTime = Math.min(2, slot.airTime + dt);
      } else {
        if (!slot.prevGrounded && slot.airTime > 0.06) {
          const impact = Math.min(1, 0.36 + slot.airTime * 1.45);
          slot.heaveV -= 1.9 * impact;
          slot.noseUpV -= 0.9 * impact;
        }
        slot.airTime = 0;
      }
      slot.prevGrounded = kart.grounded;
      const boostTriggered =
        kart.boostTimer > slot.prevBoostTimer + 0.14 || (kart.boostTimer > 0 && kart.boostTier > slot.prevBoostTier);
      if (boostTriggered) {
        const tier = Math.max(1, kart.boostTier);
        slot.noseUpV += 1.5 + tier * 0.45;
        slot.heaveV += 0.55;
        slot.boostKick = Math.max(slot.boostKick, 0.42 + tier * 0.22);
      }
      slot.prevBoostTimer = kart.boostTimer;
      slot.prevBoostTier = kart.boostTier;
    }
    slot.boostKick = Math.max(0, slot.boostKick - dt * 2.75);

    const speed = Math.abs(kart.forwardSpeed);
    const speed01 = clamp(speed / SPEED_NORM, 0, 1);
    const finiteLean = Number.isFinite(kart.visualLean) ? kart.visualLean : 0;
    const finiteSteer = Number.isFinite(kart.visualSteer) ? kart.visualSteer : 0;

    // ---- suspension springs (art units / radians) ----
    let revSquat = 0;
    let revAmp = 0;
    if (isCountdown) {
      revAmp = 1 + Math.min(1.5, kart.startRevCharge * 1.1);
      revSquat = Math.min(0.06, kart.startRevCharge * 0.045);
    }
    const noseTarget = clamp(slot.accel * 0.0032, -0.085, 0.07) + revSquat + slot.boostKick * 0.06;
    slot.noseUpV += (110 * (noseTarget - slot.noseUp) - 12 * slot.noseUpV) * dt;
    slot.noseUp = clamp(slot.noseUp + slot.noseUpV * dt, -0.16, 0.2);
    slot.heaveV += (-170 * slot.heave - 13 * slot.heaveV) * dt;
    slot.heave = clamp(slot.heave + slot.heaveV * dt, -0.16, 0.12);

    // ---- interpolated placement ----
    const ix = kart.prevX + (kart.x - kart.prevX) * alpha;
    const iy = kart.prevY + (kart.y - kart.prevY) * alpha;
    const iz = kart.prevZ + (kart.z - kart.prevZ) * alpha;
    const interpYaw = kart.prevYaw + wrapAngle(kart.yaw - kart.prevYaw) * alpha;
    const rightX = -Math.cos(interpYaw);
    const rightZ = Math.sin(interpYaw);
    const shake = kart.shakeOffset !== 0 ? Math.sin(t * 68 + kart.id * 2.1) * kart.shakeOffset : 0;
    const wx = ix + rightX * shake;
    const wz = iz + rightZ * shake;

    // Power-slide: 22-28 deg of yaw slip from the very first frame of a drift, plus a
    // matching chassis roll into the slide (see computeDriftSlipTarget)
    const driftingNow = kart.driftState !== 'none';
    slot.driftSlip = stepDriftSlip(
      slot.driftSlip,
      computeDriftSlipTarget(kart.driftState, kart.driftAngleOffset),
      driftingNow,
      dt
    );
    const leanTarget = kart.driftState === 'right' ? 1 : kart.driftState === 'left' ? -1 : 0;
    slot.driftLean = stepDriftSlip(slot.driftLean, leanTarget, driftingNow, dt);
    let visualYaw = interpYaw + slot.driftSlip - finiteSteer * 0.08;
    let trickRoll = 0;
    let liftY = 0; // world metres
    let poseSquash = 0;
    let fistTarget = 0;
    let punch = 0;
    const hero = slot.hero;
    // Hero models alternate the 360 ramp trick: even karts spin, odd karts front-flip
    const heroFlips = hero !== null && kart.id % 2 === 1;
    let heroFlip = 0;
    if (kart.trickAnimTimer > 0) {
      const p = clamp(1 - kart.trickAnimTimer / TRICK_CONFIG.animSec, 0, 1);
      const eased = 1 - Math.pow(1 - p, 2.2);
      const dir = kart.id % 2 === 0 ? 1 : -1;
      if (heroFlips && hero) {
        heroFlip = eased * Math.PI * 2;
        liftY += Math.sin(p * Math.PI) * hero.height * 0.45;
      } else {
        visualYaw += dir * eased * Math.PI * 2;
      }
      trickRoll = dir * Math.sin(p * Math.PI) * 0.38;
      liftY += Math.sin(p * Math.PI) * 0.42;
      poseSquash += Math.sin(p * Math.PI) * 0.12;
      fistTarget = 1;
      punch = Math.sin(Math.min(1, p * 1.45) * Math.PI);
    } else if (kart.trickLandingBoostPending && !kart.grounded) {
      fistTarget = 1;
    }
    const spinning = kart.spinoutTimer > 0;
    if (spinning) visualYaw += kart.spinoutTimer * Math.PI * 5.2;

    let waveTarget = 0;
    let purrHeave = 0;
    let purrRoll = 0;
    if (isCountdown) {
      purrHeave = Math.sin(t * 44 + kart.id * 1.9) * 0.014 * revAmp;
      purrRoll = Math.sin(t * 37 + kart.id) * 0.01 * revAmp;
      liftY += Math.abs(Math.sin(t * 22 + kart.id * 1.3)) * 0.012 * revAmp;
    } else if (kart.finished && kart.rank <= 3) {
      const hopSpeed = kart.rank === 1 ? 4.4 : 3.8;
      const hopPhase = (t * hopSpeed + kart.id * 0.37) % 1;
      const hopArc = Math.sin(hopPhase * Math.PI);
      liftY += hopArc * (kart.rank === 1 ? 0.38 : 0.24);
      poseSquash += (hopArc - 0.32) * 0.12;
      waveTarget = 1;
    }
    liftY += slot.boostKick * 0.05;

    // Hover-pod bob + offroad chatter
    let bodyRoll = purrRoll;
    let bobHeave = purrHeave;
    if (L.hover) {
      bobHeave += Math.sin(t * 4.2 + kart.id) * 0.03;
      bodyRoll += Math.sin(t * 3.1 + kart.id * 0.7) * 0.022;
    }
    const gt = kart.groundType;
    if (
      kart.grounded &&
      (gt === GroundType.Grass || gt === GroundType.Sand || gt === GroundType.Snow || gt === GroundType.ShallowWater)
    ) {
      const amp = speed01 * 0.02;
      bobHeave += (Math.sin(t * 31 + kart.id * 3) * 0.6 + Math.sin(t * 47 + kart.id) * 0.4) * amp;
      bodyRoll += Math.sin(t * 23 + kart.id) * amp * 1.3;
    }
    if (slot.boostKick > 0.01) bodyRoll += Math.sin(t * 28 + kart.id) * 0.03 * slot.boostKick;

    // ---- root: world position + heading, sim slope pitch & bank ----
    const root = slot.root;
    root.visible = true;
    slot.baseVisible = true;
    root.position.set(wx, iy + liftY, wz);
    root.rotation.set(-kart.pitch, visualYaw, -kart.roll + trickRoll + slot.driftLean * DRIFT_ROLL_RAD * 0.45);
    slot.x = wx;
    slot.z = wz;

    // Squished flat by a heavy hit
    if (kart.squishTimer > 0) slot.art.scale.set(-S * 1.32, S * 0.46, S * 1.32);
    else slot.art.scale.set(-S, S, S);

    // ---- body: heave, squat / dive about the loaded axle, squash-stretch ----
    const noseUp = slot.noseUp;
    const pivotZ = noseUp >= 0 ? L.wheels[2].z : L.wheels[0].z;
    const th = -noseUp;
    const body = slot.body;
    body.rotation.set(th, 0, bodyRoll);
    const heave = slot.heave + bobHeave;
    // Rotate about the loaded axle P: T = P - R·P
    body.position.set(0, heave + pivotZ * Math.sin(th), pivotZ - pivotZ * Math.cos(th));
    const baseSquash = Number.isFinite(kart.squashY) && kart.squashY > 0.1 ? kart.squashY : 1;
    const sy = clamp(baseSquash + slot.heave * 0.9 + poseSquash + purrHeave * 0.6, 0.62, 1.36);
    const sxz = 1 / Math.sqrt(Math.max(0.45, sy));
    body.scale.set(sxz, sy, sxz);

    // ---- wheels: steer, spin (speed-locked), air droop ----
    slot.wheelSteer += (computeFrontWheelSteer(finiteSteer, kart.driftState) - slot.wheelSteer) * Math.min(1, dt * 14);
    const droopTarget = kart.grounded ? 0 : Math.min(0.07, slot.airTime * 0.5);
    slot.wheelDrop += (droopTarget - slot.wheelDrop) * Math.min(1, dt * 12);
    const fr = L.wheels[0].r * S;
    const rr = L.wheels[2].r * S;
    const rateF = clamp(kart.forwardSpeed / Math.max(0.05, fr), -MAX_SPIN_RATE, MAX_SPIN_RATE);
    let rateR = clamp(kart.forwardSpeed / Math.max(0.05, rr), -MAX_SPIN_RATE, MAX_SPIN_RATE);
    if (isCountdown) rateR = clamp(kart.startRevCharge * 26, 0, MAX_SPIN_RATE); // burnout revs
    slot.spinF = (slot.spinF + rateF * dt) % (Math.PI * 2);
    slot.spinR = (slot.spinR + rateR * dt) % (Math.PI * 2);
    for (let w = 0; w < 4; w++) {
      const wl = L.wheels[w];
      const pivot = slot.wheelPivots[w];
      pivot.position.y = wl.y - slot.wheelDrop;
      pivot.rotation.set(0, wl.front ? slot.wheelSteer : 0, 0);
      slot.wheelSpins[w].rotation.set(wl.front ? slot.spinF : slot.spinR, 0, 0);
    }
    slot.toonMat.uniforms.uSpinBlur.value = Math.max(Math.abs(rateF), Math.abs(rateR)) > BLUR_SPIN_RATE ? 1 : 0;

    // Steering wheel turns with the stick (clockwise to the right, from the seat)
    const wheelTurn = clamp(finiteSteer, -1.2, 1.2) * 1.15 + (spinning ? Math.sin(t * 19) * 0.8 : 0);
    slot.steerSpin.rotation.set(0, 0, wheelTurn);

    // ---- driver: crouch, drift lean, apex look, poses ----
    // The hips stay in the bucket. Drive the silhouette from shoulder roll,
    // with a faster attack on impacts and a softer recovery into the seat.
    const crouchTarget = spinning || fistTarget || kart.finished ? 0 :
      kart.boostTimer > 0 ? 1 : slot.passTimer > 0 ? .94 : kart.slipstreamActive ? .72 : 0;
    slot.crouch += (crouchTarget - slot.crouch) * Math.min(1, dt * (crouchTarget ? 16 : 10));
    slot.wFist += (fistTarget - slot.wFist) * Math.min(1, dt * (fistTarget ? 24 : 14));
    slot.wFlail += ((spinning ? 1 : 0) - slot.wFlail) * Math.min(1, dt * (spinning ? 30 : 14));
    slot.wWave += (waveTarget - slot.wWave) * Math.min(1, dt * 6);
    const crouch = slot.crouch;
    const wFist = slot.wFist;
    const wFlail = slot.wFlail;
    const wWave = slot.wWave;
    const leanIn = clamp(finiteLean, -1, 1) * (1 - Math.max(wFlail, wFist));
    const driftSign = kart.driftState === 'right' ? 1 : kart.driftState === 'left' ? -1 : 0;
    const bank = leanIn * (.38 + .21 * Math.abs(leanIn));
    const torsoX = crouch * .49 - wFist * .16 - noseUp * .55 + Math.sin(t * 15) * .13 * wFlail;
    const torsoY = leanIn * .21 + Math.sin(t * 11) * .38 * wFlail + punch * .2;
    const torsoZ = -bank + Math.sin(t * 15) * .34 * wFlail - punch * .12;
    slot.hip.position.set(L.hip[0], L.hip[1] + Math.abs(bank) * .065 + wFist * .075 + wFlail * .04,
      L.hip[2] + crouch * .035);
    slot.hip.rotation.set(torsoX, torsoY, torsoZ);
    const look = clamp(finiteSteer * .38 + driftSign * .32, -.7, .7) * (1 - wFlail);
    slot.neck.rotation.set(
      -crouch * 0.24 - wFist * 0.18 + Math.sin(t * 17) * 0.12 * wFlail,
      look + Math.sin(t * 15) * 0.45 * wFlail,
      leanIn * 0.14 + Math.sin(t * 9) * 0.12 * wWave
    );

    // ---- arms: 2-bone IK to the steering grips, blended into poses ----
    this.eTorso.set(torsoX, torsoY, torsoZ);
    for (let side = 0; side < 2; side++) {
      const sx = side === 0 ? -1 : 1;
      // Shoulder in body space
      const sh = this.vS.set(L.shoulder[0] * sx, L.shoulder[1], L.shoulder[2]).applyEuler(this.eTorso).add(slot.hip.position);
      // Grip on the (tilted, spun) steering wheel
      const grip = this.vT
        .set(L.gripHalf * sx, 0, 0)
        .applyAxisAngle(this.zAxis, wheelTurn)
        .applyAxisAngle(this.xAxis, L.steerTilt);
      grip.x += L.steerPivot[0];
      grip.y += L.steerPivot[1];
      grip.z += L.steerPivot[2];
      const pose = this.vA;
      if (wFist > 0.001) {
        // Asymmetric pump: punch above one shoulder, fan the other arm
        // outward. Both targets stay within the two-link reach and outside the head.
        if (side === 1) pose.set(.34 - punch * .1, .29 + punch * .16, .02);
        else pose.set(-.44, .22 - punch * .15, .05);
        pose.add(sh);
        grip.lerp(pose, wFist);
      }
      if (wFlail > 0.001) {
        pose
          .set(
            sx * (.38 + .08 * Math.cos(t * 17 + side * Math.PI)),
            .16 + sx * .24 * Math.sin(t * 17),
            .09 * Math.cos(t * 19 + side)
          )
          .add(sh);
        grip.lerp(pose, wFlail);
      }
      if (wWave > 0.001 && side === 1) {
        pose.set(0.28 + 0.1 * Math.sin(t * 10), 0.4, 0.05).add(sh);
        grip.lerp(pose, wWave);
      }
      const up = Math.max(wFist, wFlail, side === 1 ? wWave : 0);
      this.vPole.set(sx * (0.8 + up * 0.2), -0.5 * (1 - up), -0.4 - up * 0.2).normalize();
      this.solveArm(sh, grip, L.upperLen, L.foreLen, this.vPole, slot.armU[side].node, slot.armF[side].node);
    }

    // ---- spring-damped secondary motion: scarf / ponytail / crown / antenna ----
    this.animateAccessories(slot, t, dt, speed01, kart.id);

    // ---- hero .glb: whole-kart pose (Mode A) + live nodes (Mode B) ----
    if (hero) {
      const air = kart.grounded ? 0 : Math.min(1, slot.airTime * 3);
      this.animateHero(slot, hero, heroFlip, leanIn, slot.driftLean, air, crouch, wFlail, t);
      const hp = this.heroPose;
      hp.wheelSteer = slot.wheelSteer;
      hp.forwardSpeed = kart.forwardSpeed;
      hp.burnoutRate = isCountdown ? clamp(kart.startRevCharge * 26, 0, MAX_SPIN_RATE) : 0;
      hp.dt = dt;
      hp.t = t;
      hp.wheelTurn = wheelTurn;
      hp.bank = bank;
      hp.crouch = crouch;
      hp.look = look;
      hp.fist = wFist;
      hp.punch = punch;
      hp.flail = wFlail;
      hp.wave = wWave;
      hero.poseNodes(hp);
    }

    // ---- material uniforms: golden blink, aura, hit flash, invuln pulse ----
    let goldenMix = 0;
    if (kart.goldenTimer > 0) {
      if (kart.goldenTimer < GOLDEN_BLINK_WARN_SEC) {
        const hz = kart.goldenTimer < 2 ? 14 : 8;
        goldenMix = Math.sin(t * hz * Math.PI) > -0.1 ? 1 : 0.12;
      } else {
        goldenMix = 1;
      }
    }
    const u = slot.toonMat.uniforms;
    u.uGolden.value = goldenMix;
    const auraCol = u.uAuraColor.value as THREE.Color;
    let auraMix = 0;
    if (goldenMix > 0.15) {
      auraCol.setRGB(1, 0.92, 0.36);
      auraMix = 0.4 * goldenMix;
    } else if (kart.trickAnimTimer > 0 || kart.trickLandingBoostPending) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 28 + kart.id);
      auraCol.setRGB(1, 0.86 - pulse * 0.18, 0.18 + pulse * 0.78);
      auraMix = kart.trickAnimTimer > 0 ? 0.92 : 0.62;
    } else if (kart.boostTimer > 0) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 22 + kart.id);
      if (kart.boostTier >= 3) {
        auraCol.setRGB(1, 0.28 + pulse * 0.26, 0.72 - pulse * 0.52);
        auraMix = 0.86;
      } else if (kart.boostTier === 2) {
        auraCol.setRGB(1, 0.62, 0.14);
        auraMix = 0.76;
      } else {
        auraCol.setRGB(0.14, 0.94, 1);
        auraMix = 0.64;
      }
    } else if (kart.slipstreamActive) {
      auraCol.setRGB(0.48, 0.96, 1);
      auraMix = 0.62;
    } else if (kart.driftState !== 'none' && kart.driftTier > 0) {
      const pulse = 0.1 * Math.sin(t * 18 + kart.id);
      // Same ladder as the tyre spark cones: cyan-blue -> orange-gold -> magenta-purple
      if (kart.driftTier === 1) {
        auraCol.setRGB(0.08, 0.72, 1);
        auraMix = 0.56 + pulse;
      } else if (kart.driftTier === 2) {
        auraCol.setRGB(1, 0.56, 0.08);
        auraMix = 0.7 + pulse;
      } else {
        auraCol.setRGB(1, 0.18, 0.9);
        auraMix = 0.86 + pulse;
      }
    }
    u.uAuraMix.value = auraMix;
    const invulnPulse = kart.invulnTimer > 0 && kart.goldenTimer <= 0 && Math.floor(t * 14) % 2 === 0 ? 0.52 : 0;
    const hitFlash = kart.hitFlashTimer > 0 ? Math.min(1, kart.hitFlashTimer * 4) : 0;
    const flash = Math.max(hitFlash, invulnPulse);
    u.uFlash.value = flash;
    u.uTime.value = t;
    const braking = slot.accel < -9 && kart.grounded;
    u.uGlowPulse.value = braking ? 1 : kart.tireFlickerFrame === 1 ? 0.3 : 0;

    const outCol = slot.outlineMat.uniforms.uOutlineColor.value as THREE.Color;
    outCol.setRGB(0.035, 0.03, 0.07);
    if (auraMix > 0.01) outCol.lerp(auraCol, Math.min(0.85, auraMix * 0.9));
    if (goldenMix > 0.15) outCol.setRGB(0.36 * goldenMix, 0.2 * goldenMix, 0.02);
    if (flash > 0.01) outCol.lerp(WHITE, flash * 0.6);
    if (hero) {
      // Same golden blink cadence as the toon rig (1 vs 0.12 => swap at 0.5)
      hero.setGolden(goldenMix > 0.5);
      hero.updateMaterials(t, auraCol, auraMix, flash);
    }

    // ---- grounded stepped contact shadow ----
    let groundY = iy;
    if (!kart.grounded) {
      if (track) {
        const proj = projectPointToSpline(track, wx, wz, kart.splineT, iy);
        groundY = Math.min(iy, proj.elevationY);
      } else {
        groundY = Math.min(iy, 0);
      }
    }
    const airHeight = Math.max(0, iy + liftY - groundY);
    const shadowScale = Math.max(0.45, 1 - airHeight * 0.09);
    slot.shadowMat.opacity = Math.max(0.38, 1 - airHeight * 0.14);
    slot.shadow.visible = true;
    slot.shadow.position.set(wx, groundY + 0.045, wz);
    slot.shadow.rotation.set(0, interpYaw + slot.driftSlip * 0.6, 0);
    const sq = kart.squishTimer > 0 ? 1.3 : 1;
    const shW = hero ? hero.shadowW : L.shadowW;
    const shL = hero ? hero.shadowL : L.shadowL;
    slot.shadow.scale.set(shW * SHADOW_FOOTPRINT * shadowScale * sq, 1, shL * SHADOW_FOOTPRINT * shadowScale);
  }

  /**
   * Whole-kart hero pose in the kart frame (+X left, +Z forward), pivoting about
   * the model's centre: drift bank / roll and airborne stretch for merged Mode A
   * meshes (their driver can't lean on its own), plus the front-flip trick and
   * hit-spin wobble for both modes. Body heave / squash / boost squat / brake dip
   * already arrive through the parent `body` group.
   */
  private animateHero(
    slot: RigSlot,
    hero: HeroKartRig,
    flip: number,
    leanIn: number,
    driftSign: number,
    air: number,
    crouch: number,
    flail: number,
    t: number
  ): void {
    const merged = !hero.rigged;
    const anim = slot.heroAnim;
    // Merged meshes cannot lean their driver, so the whole model banks; either way the
    // chassis rolls into the slide (the rest of DRIFT_ROLL_RAD is on the rig root)
    const roll =
      (merged ? leanIn * 0.13 : leanIn * 0.04) + driftSign * DRIFT_ROLL_RAD * 0.55 + Math.sin(t * 17) * 0.14 * flail;
    const pitch = flip + Math.cos(t * 13) * 0.09 * flail + (merged ? crouch * 0.035 : 0);
    anim.rotation.set(pitch, 0, roll);
    const stretch = air * (merged ? 0.08 : 0.045);
    anim.scale.set(1 - stretch * 0.5, 1 + stretch, 1 - stretch * 0.5);
    const pivotY = hero.height * 0.5;
    const p = this.vA.set(0, pivotY, 0).applyEuler(anim.rotation);
    anim.position.set(-p.x, pivotY - p.y, -p.z);
  }

  private animateGhost(
    slot: RigSlot,
    x: number,
    y: number,
    z: number,
    yaw: number,
    driftTier: number,
    boostTier: number,
    wasActive: boolean,
    t: number,
    dt: number
  ): void {
    const tpl = slot.tpl;
    if (!tpl) return;
    const L = tpl.layout;
    if (!wasActive) {
      slot.ghostPrevX = x;
      slot.ghostPrevZ = z;
    }
    const speed = Math.hypot(x - slot.ghostPrevX, z - slot.ghostPrevZ) / dt;
    slot.ghostPrevX = x;
    slot.ghostPrevZ = z;
    slot.baseVisible = true;
    slot.root.visible = true;
    slot.root.position.set(x, y, z);
    slot.root.rotation.set(0, yaw, 0);
    slot.x = x;
    slot.z = z;
    slot.body.position.set(0, L.hover ? Math.sin(t * 4.2) * 0.03 : 0, 0);
    slot.body.rotation.set(0, 0, 0);
    slot.body.scale.set(1, 1, 1);
    const rate = clamp(speed / Math.max(0.05, L.wheels[2].r * KART_MODEL_SCALE), 0, MAX_SPIN_RATE);
    slot.spinR = (slot.spinR + rate * dt) % (Math.PI * 2);
    for (let w = 0; w < 4; w++) {
      slot.wheelPivots[w].rotation.set(0, 0, 0);
      slot.wheelSpins[w].rotation.set(slot.spinR, 0, 0);
    }
    slot.steerSpin.rotation.set(0, 0, 0);
    slot.hip.rotation.set(0, 0, 0);
    slot.neck.rotation.set(0, 0, 0);
    this.eTorso.set(0, 0, 0);
    for (let side = 0; side < 2; side++) {
      const sx = side === 0 ? -1 : 1;
      const sh = this.vS.set(L.shoulder[0] * sx, L.shoulder[1], L.shoulder[2]).add(slot.hip.position);
      const grip = this.vT.set(L.gripHalf * sx, 0, 0).applyAxisAngle(this.xAxis, L.steerTilt);
      grip.x += L.steerPivot[0];
      grip.y += L.steerPivot[1];
      grip.z += L.steerPivot[2];
      this.vPole.set(sx * 0.8, -0.5, -0.4).normalize();
      this.solveArm(sh, grip, L.upperLen, L.foreLen, this.vPole, slot.armU[side].node, slot.armF[side].node);
    }
    const u = slot.toonMat.uniforms;
    u.uTime.value = t;
    u.uGolden.value = 0;
    u.uFlash.value = 0;
    u.uSpinBlur.value = rate > BLUR_SPIN_RATE ? 1 : 0;
    u.uAuraMix.value = boostTier > 0 ? 0.4 : driftTier > 0 ? 0.3 : 0;
    (u.uAuraColor.value as THREE.Color).setRGB(0.45, 0.92, 1);
    slot.shadow.visible = true;
    slot.shadow.position.set(x, y + 0.04, z);
    slot.shadow.rotation.set(0, yaw, 0);
    slot.shadow.scale.set(L.shadowW * SHADOW_FOOTPRINT * 0.9, 1, L.shadowL * SHADOW_FOOTPRINT * 0.9);
  }

  /** Analytic 2-bone IK: places upper + fore arm bones (local +Y) from shoulder to hand target. */
  private solveArm(
    shoulder: THREE.Vector3,
    target: THREE.Vector3,
    l1: number,
    l2: number,
    pole: THREE.Vector3,
    upper: THREE.Group,
    fore: THREE.Group
  ): void {
    const d = this.vDir.subVectors(target, shoulder);
    let dist = d.length();
    if (dist < 1e-4) {
      d.set(0, -1, 0);
      dist = 1e-4;
    } else {
      d.divideScalar(dist);
    }
    dist = clamp(dist, Math.abs(l1 - l2) + 0.02, l1 + l2 - 0.002);
    const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
    const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
    // Pole perpendicular to the shoulder->hand line
    const pp = this.vB.copy(pole).addScaledVector(d, -pole.dot(d));
    if (pp.lengthSq() < 1e-6) pp.set(0, -1, 0);
    pp.normalize();
    const elbow = this.vE.copy(shoulder).addScaledVector(d, a).addScaledVector(pp, h);
    const hand = this.vA.copy(shoulder).addScaledVector(d, dist);

    upper.position.copy(shoulder);
    this.vB.subVectors(elbow, shoulder).normalize();
    upper.quaternion.setFromUnitVectors(this.yAxis, this.vB);
    fore.position.copy(elbow);
    this.vB.subVectors(hand, elbow).normalize();
    fore.quaternion.setFromUnitVectors(this.yAxis, this.vB);
  }

  private animateAccessories(slot: RigSlot, t: number, dt: number, speed01: number, id: number): void {
    const tpl = slot.tpl;
    if (!tpl) return;
    const ang = slot.accAng;
    const vel = slot.accVel;
    // Inertial drive: forward accel swings things back, yaw rate flings them outward
    const fwdKick = clamp(slot.accel * 0.012, -0.8, 0.8);
    const sideKick = clamp(slot.yawRate * (0.25 + speed01 * 0.5), -0.9, 0.9);
    const vertKick = clamp(slot.heaveV * 0.6, -0.8, 0.8);
    for (let a = 0; a < 2; a++) {
      const layout = tpl.layout.acc[a];
      if (!layout) continue;
      let k = 70;
      let c = 7;
      let tx = 0;
      let tz = 0;
      switch (layout.kind) {
        case 'scarf': {
          // Streams level at speed, droops when slow, flutters in the wind
          const flutter = Math.sin(t * 19 + a * 1.7 + id) * 0.16 * speed01;
          tx = -0.75 + speed01 * 0.82 + fwdKick * 0.3 + flutter;
          tz = sideKick * 0.8 + Math.sin(t * 23 + a * 2.3) * 0.1 * speed01;
          k = 55;
          c = 6;
          break;
        }
        case 'ponytail':
          tx = -0.15 + fwdKick * 0.6 - vertKick * 0.5 + speed01 * 0.2;
          tz = sideKick;
          k = 48;
          c = 4.5;
          break;
        case 'crown':
          tx = fwdKick * 0.12 - vertKick * 0.1;
          tz = sideKick * 0.12;
          k = 160;
          c = 9;
          break;
        case 'antenna':
          tx = -fwdKick * 0.5 - speed01 * 0.18 + vertKick * 0.4;
          tz = sideKick * 0.6;
          k = 140;
          c = 5;
          break;
      }
      for (let j = 0; j < 2; j++) {
        const idx = a * 2 + j;
        const target = j === 0 ? tx : tz;
        vel[idx] += (k * (target - ang[idx]) - c * vel[idx]) * dt;
        ang[idx] = clamp(ang[idx] + vel[idx] * dt, -1.4, 1.4);
      }
      slot.accNodes[a].rotation.set(ang[a * 2], 0, ang[a * 2 + 1]);
    }
  }

  /**
   * Per-viewport visibility + readability. Call once per split-screen viewport
   * right before `renderer.render(...)` (mirrors KartSpriteManager).
   */
  orientForCamera(cameraPos: THREE.Vector3, hideKartSlot = -1, readBoost = 0): void {
    for (let i = 0; i < this.slots.length; i++) this.orientSlot(this.slots[i], cameraPos, hideKartSlot, readBoost);
    this.orientSlot(this.ghostSlot, cameraPos, -1, readBoost);
  }

  private orientSlot(slot: RigSlot, cam: THREE.Vector3, hideKartSlot: number, readBoost: number): void {
    if (!slot.active) return;
    const hidden = hideKartSlot >= 0 && slot.slotIndex === hideKartSlot;
    slot.root.visible = slot.baseVisible && !hidden;
    if (!slot.root.visible) return;
    slot.toonMat.uniforms.uReadBoost.value = readBoost;
    slot.outlineMat.uniforms.uOutlineScale.value = 1 + readBoost * 1.2;
    if (slot.isGhost) return;
    const dist = Math.hypot(cam.x - slot.x, cam.z - slot.z);
    if (slot.hero) {
      slot.hero.setInkView((1 + readBoost * 1.2) * this.inkWeight, dist < HERO_INK_MAX_DIST || readBoost > 0.5);
    }
    const detailOutline = dist < DETAIL_OUTLINE_DIST || readBoost > 0.5;
    const detailMesh = dist < DETAIL_MESH_DIST || readBoost > 0.5;
    for (let p = 0; p < slot.parts.length; p++) {
      const part = slot.parts[p];
      if (!part.detail) continue;
      part.main.visible = detailMesh;
      part.outline.visible = detailOutline && part.outline.geometry !== ZERO_GEO;
    }
  }

  dispose(): void {
    for (const slot of this.slots) this.unbindHero(slot);
    for (const slot of [...this.slots, this.ghostSlot]) {
      slot.toonMat.dispose();
      slot.outlineMat.dispose();
      slot.shadowMat.dispose();
    }
    this.shadowGeo.dispose();
    this.shadowTex.dispose();
    this.root.clear();
  }
}
