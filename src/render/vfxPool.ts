// ============================================================================
// KRUNKED KARTZ — ZERO-ALLOCATION POOLED 3D VFX, SKIDMARKS, PICKUPS & PROJECTILES
// Uses pre-allocated THREE.InstancedMesh pools for:
//  - 768 dynamic particles (afterburner ember ribbons, terrain dust/
//    sand/snow puffs, water splash droplets, rainbow item-box shards, golden stars,
//    projectile trails, neon mission & victory confetti fountains!)
//  - 32 multi-mode shockwaves (ground blasts, tilted forward-facing sonic boom
//    rings on boosts/drift-releases/slipstreams/cannons, rising celebratory halos)
//  - 512 road-hugging 3D skidmarks & glowing boost plasma ribbons (SkidMarkPool)
//  - Animated rainbow '?' Item Boxes, glinting Rings, Golden Shrooms, Mission
//    gates/jewels/enemies, Battle Relic, reactive Boss entity & 3D projectiles!
//  - "Hot" cel-ink arcade FX pool (1024 instances, one draw call, premultiplied
//    paint-or-glow blending): ink-keylined lightning shards, 4-point sparkles,
//    comic impact starbursts, tier-painted 3-layer turbo flame tongues, drift
//    charge stars, ember streaks and banded glow discs. Billboarding happens in
//    the vertex shader, so every split-screen viewport & the rear mirror get
//    correctly camera-facing sprites with zero per-viewport CPU work.
//  - Round cel dust/debris puff pool (384 instances): landing puffs, off-road
//    grass/sand/snow kick-up, explosion debris & smoke.
// All pools are struct-of-arrays Float32Arrays allocated once in the constructor.
// ============================================================================

import * as THREE from 'three';
import {
  GroundType,
  SLIPSTREAM_CONFIG,
  type EraId,
  type KartState,
  type PickupEntity,
  type PowerupEntity,
  type SimState,
} from '../contracts/index.js';
import { SkidMarkPool } from './skidMarks.js';
import { CEL_INK_HEX } from './kartGlbLoader.js';
import {
  createResolvedFxAnchors,
  exhaustSideSign,
  resolveFxAnchors,
  type KartAnchorProvider,
} from './kartFxAnchors.js';

const MAX_PARTICLES = 768;
const MAX_SHOCKWAVES = 32;
const MAX_ITEM_BOXES = 64;
const MAX_RINGS = 128;
const MAX_SHROOMS = 48;
const MAX_JEWELS = 64;
const MAX_GATES = 48;
const MAX_ENEMIES = 48;
const MAX_PROJECTILES = 96;
const MAX_PICKUP_TRACK = 512;

// --- Hot additive FX pool (sparks / stars / flashes / flame plumes) ---
const MAX_HOT = 1024;
const MAX_HOT_PARTICLES = 880; // remaining 144 instances are reserved for attached flame plumes
const HOT_STREAK = 0;
const HOT_STAR = 1;
const HOT_FLAME = 2;
const HOT_FLASH = 3;
const HOT_DRIFT = 4;
const HOT_BURST = 5; // inked comic impact starburst (hollows into a spiky ring as it cools)
const HOT_SMOKE = 6; // wispy soft-edged tyre smoke puff (the only translucent, non-glowing shape)
// Struct-of-arrays layout (one Float32Array, fixed stride)
const H_X = 0;
const H_Y = 1;
const H_Z = 2;
const H_VX = 3;
const H_VY = 4;
const H_VZ = 5;
const H_AGE = 6;
const H_LIFE = 7; // <= 0 means slot is free
const H_SIZE = 8;
const H_GROW = 9;
const H_STREAK = 10;
const H_R = 11;
const H_G = 12;
const H_B = 13;
const H_HEAT = 14;
const H_SHAPE = 15;
const H_GRAV = 16;
const H_DRAG = 17;
const H_SEED = 18;
const H_SPIN = 19;
// Reference (emitter) velocity: streaks stretch along motion RELATIVE to the emitting kart,
// which matches what the kart-following chase camera actually sees as motion blur.
const H_RVX = 20;
const H_RVZ = 21;
const H_STRIDE = 22;

// --- Round cel dust / debris puff pool ---
const MAX_DUST = 384;
const D_X = 0;
const D_Y = 1;
const D_Z = 2;
const D_VX = 3;
const D_VY = 4;
const D_VZ = 5;
const D_AGE = 6;
const D_LIFE = 7; // <= 0 means slot is free
const D_SIZE = 8;
const D_R = 9;
const D_G = 10;
const D_B = 11;
const D_GRAV = 12;
const D_DRAG = 13;
const D_ROT = 14;
const D_TUMBLE = 15;
const D_FLOOR = 16;
const D_STRIDE = 17;

// Per-kart visual trackers (landing detection, flame kick envelopes)
const MAX_FX_KARTS = 16;

// Kart-local emitter anchors (x = right, y = up, z = forward) live in kartFxAnchors.ts:
// legacy 2D billboard values, or real per-chassis pipe tips / rear tyres for 3D rigs.

/**
 * Drift spark ladder (display-space RGB), index = drift tier. Stage 0 is the instant tyre
 * bite the moment a drift starts; the kart aura rim (kartModels) and the skid plasma ribbons
 * (remapped in CEL_SKID_VERT) follow the same ladder, so a tier reads identically everywhere.
 */
export const DRIFT_SPARK_RGB: readonly (readonly [number, number, number])[] = [
  [1.0, 0.96, 0.86], // T0 warm white: tyres bite
  [0.08, 0.72, 1.0], // T1 electric cyan-blue
  [1.0, 0.54, 0.06], // T2 blazing orange-gold
  [1.0, 0.16, 0.9], // T3 neon magenta-purple
];
/** Second paint of each stage (every other spark): light blue, bright cyan, gold, purple. */
export const DRIFT_SPARK_ALT_RGB: readonly (readonly [number, number, number])[] = [
  [0.66, 0.88, 1.0],
  [0.4, 0.96, 1.0],
  [1.0, 0.84, 0.22],
  [0.66, 0.3, 1.0],
];

/** Rear-tyre spark sizing for one drift tier (world metres). */
export interface DriftSparkSize {
  /** Half-width of a spark needle (attached cone + thrown sparks). */
  readonly needleHalfWidth: number;
  /** Reach of the attached spark cone behind the tyre. */
  readonly coneReach: number;
  /** Radius of the flat white-hot bite flash where rubber meets road. */
  readonly biteRadius: number;
  /** Longest a thrown needle may stretch along its velocity. */
  readonly thrownMaxLength: number;
  /** Tier-up pop: flat flash disc radius at birth (grows by DRIFT_POP_FLASH_GROW) and sparkle radius. */
  readonly popFlashRadius: number;
  readonly popStarRadius: number;
}

/**
 * Index = drift tier (0 = the hop / drift-entry bite). Everything stays slim and smaller
 * than a rear tyre: the flat camera-facing sprites (bite, pop flash, sparkle) used to be
 * tyre-sized, so the tyre cut straight through them and they read as one big white shard.
 */
export const DRIFT_SPARK_SIZES: readonly DriftSparkSize[] = [
  { needleHalfWidth: 0.008, coneReach: 0.24, biteRadius: 0.042, thrownMaxLength: 0.42, popFlashRadius: 0.1, popStarRadius: 0.09 },
  { needleHalfWidth: 0.01, coneReach: 0.36, biteRadius: 0.058, thrownMaxLength: 0.52, popFlashRadius: 0.115, popStarRadius: 0.105 },
  { needleHalfWidth: 0.012, coneReach: 0.48, biteRadius: 0.074, thrownMaxLength: 0.6, popFlashRadius: 0.13, popStarRadius: 0.12 },
  { needleHalfWidth: 0.014, coneReach: 0.6, biteRadius: 0.09, thrownMaxLength: 0.68, popFlashRadius: 0.145, popStarRadius: 0.135 },
];
/** Growth of the tier-up pop flash over its life. */
export const DRIFT_POP_FLASH_GROW = 1.5;
/** Length : width floor of a slim spark needle seen end-on (it stays a slash, never a stubby diamond). */
export const DRIFT_NEEDLE_MIN_ASPECT = 9;
/**
 * Needles up to this half-width are slim tyre / boost sparks (length-capped, 9:1 floor). Wider
 * ones are the deliberate chunky lightning shards of the mid-air trick burst, left as authored.
 */
export const DRIFT_NEEDLE_SLIM_HALF_WIDTH = 0.03;
/** Boost / mini-turbo speed streaks: half-width range, and how far outside the tyre flank they start. */
export const BOOST_STREAK_HALF_WIDTH: readonly [number, number] = [0.009, 0.014];
export const BOOST_STREAK_FLANK_CLEARANCE_M = 0.24;
/** Sparks leave the trailing edge of the rear contact patch, this far behind the tyre centre. */
export const DRIFT_SPARK_TRAIL_M = 0.2;
/** Relative speed (m/s) at which a thrown needle reaches its tier's full length. */
const DRIFT_THROWN_FULL_SPEED = 15;

/**
 * Kick-up / landing dust colour (display-space RGB) for a surface in an era; `roll` (0..1)
 * picks the per-puff variation. VR neon tracks have no dirt: whatever the sim calls the
 * surface under the grid, tyres lift a cool dark-indigo mist with the odd cyan glint
 * (never tan / beige / turf). Snow, ice and lava keep their own look in every era.
 */
export function dustTintForSurface(
  era: EraId | null,
  groundType: number,
  roll: number,
  out: [number, number, number]
): [number, number, number] {
  const v = roll;
  const set = (r: number, g: number, b: number): [number, number, number] => {
    out[0] = r;
    out[1] = g;
    out[2] = b;
    return out;
  };
  if (groundType === GroundType.Snow) return v > 0.4 ? set(1.0, 1.0, 1.0) : set(0.8, 0.9, 1.0);
  if (groundType === GroundType.Ice) return set(0.78, 0.95, 1.0);
  if (groundType === GroundType.Lava) return set(0.24, 0.16, 0.14);
  if (era === 'vr') {
    if (v > 0.82) return set(0.22, 0.8, 0.95); // cyan glint
    return v > 0.45 ? set(0.2, 0.17, 0.5) : set(0.11, 0.1, 0.32); // violet-indigo / deep indigo mist
  }
  if (groundType === GroundType.Grass) {
    if (v > 0.62) return set(0.5, 0.38, 0.2); // turf clod
    return v > 0.3 ? set(0.36, 0.74, 0.22) : set(0.52, 0.86, 0.3);
  }
  if (groundType === GroundType.Sand) return v > 0.5 ? set(0.98, 0.84, 0.52) : set(0.86, 0.68, 0.36);
  // Road / generic dry dust
  return v > 0.5 ? set(0.78, 0.74, 0.66) : set(0.64, 0.6, 0.54);
}

// Cel flame palettes, 3 hard-stepped paint layers each: jacket rgb, mid rgb, core rgb.
// Boost tier 1 cyan / tier 2 orange / tier 3 magenta-purple, plus Golden Invincibility gold.
const FLAME_RGB: readonly (readonly number[])[] = [
  [0.05, 0.55, 1.0, 0.25, 0.92, 1.0, 0.9, 1.0, 1.0],
  [1.0, 0.34, 0.04, 1.0, 0.74, 0.12, 1.0, 0.98, 0.74],
  [0.92, 0.12, 0.9, 0.9, 0.5, 1.0, 1.0, 0.93, 1.0],
  [1.0, 0.58, 0.04, 1.0, 0.86, 0.22, 1.0, 1.0, 0.82],
];
const FLAME_GOLDEN = 3;

// Ramp-trick sparkle cycle: gold, cyan, white, hot pink
const TRICK_STAR_RGB: readonly (readonly [number, number, number])[] = [
  [1.0, 0.86, 0.2],
  [0.1, 0.95, 1.0],
  [1.0, 1.0, 0.94],
  [1.0, 0.3, 0.7],
];

// Near-camera clamp for point-sprite (star / flash) hot FX: shared by the GLSL below
// and the node-side helper so tests pin the depths at which a sprite is dimmed. The
// fade only engages right at the lens (< 3.5 m), so the own kart's drift / boost /
// exhaust feedback (~5-7 m deep in the chase view) is never dimmed.
export const NEAR_SPRITE_FADE_START_M = 0.6;
export const NEAR_SPRITE_FADE_END_M = 3.5;
export const NEAR_SPRITE_FADE_FLOOR = 0.35;
/** Max point-sprite half-size as a fraction of view depth (~0.2 rad of half-view). */
export const NEAR_SPRITE_MAX_SIZE_PER_DEPTH = 0.2;

/** CPU mirror of the shader's near fade: intensity multiplier at a view depth (metres). */
export function nearSpriteFade(viewDepth: number): number {
  const d = Math.max(0.05, viewDepth);
  const t = Math.min(1, Math.max(0, (d - NEAR_SPRITE_FADE_START_M) / (NEAR_SPRITE_FADE_END_M - NEAR_SPRITE_FADE_START_M)));
  return Math.max(NEAR_SPRITE_FADE_FLOOR, t * t * (3 - 2 * t));
}

const glslFloat = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

/** The game-wide ink colour as a GLSL vec3 (these shaders write display-space RGB directly). */
const inkChannel = (shift: number): string => glslFloat(Math.round((((CEL_INK_HEX >> shift) & 255) / 255) * 10000) / 10000);
const INK_GLSL = `vec3(${inkChannel(16)}, ${inkChannel(8)}, ${inkChannel(0)})`;

const HOT_VERTEX_SHADER = /* glsl */ `
attribute vec3 iPos;
attribute vec4 iDir;
attribute vec3 iTint;
attribute vec4 iParams;
varying vec2 vUv;
varying vec3 vTint;
varying vec4 vParams;
void main() {
  vUv = position.xy;
  vTint = iTint;
  vParams = iParams;
  vec4 c = modelViewMatrix * vec4(iPos, 1.0);
  float w = iDir.w;
  float shape = iParams.z;
  vec3 p;
  if (shape > 3.5 && shape < 4.5) {
    // Project the velocity into the eye plane. Looking straight down a trail
    // must still produce a slash, even on the inside wheel in chase view.
    vec3 d = (modelViewMatrix * vec4(iDir.xyz, 0.0)).xyz;
    vec3 eye = normalize(c.xyz);
    vec3 tangent = d - dot(d, eye) * eye;
    float span = length(tangent);
    vec3 axis = span > .0001 ? tangent / span : vec3(0., 1., 0.);
    // Never thinner than ~1.3 px (fov 48 at 720p), so distant needles do not shimmer
    w = max(w, -c.z * 0.0016);
    // Seen end-on, a slim spark stays a slash (length >= ${DRIFT_NEEDLE_MIN_ASPECT} widths) instead of
    // collapsing into a stubby flat diamond; the chunky trick shards keep their 5:1 floor
    float slim = 1. - smoothstep(${glslFloat(DRIFT_NEEDLE_SLIM_HALF_WIDTH)}, ${glslFloat(DRIFT_NEEDLE_SLIM_HALF_WIDTH + 0.02)}, iDir.w);
    float reach = max(span, w * mix(5., ${glslFloat(DRIFT_NEEDLE_MIN_ASPECT)}, slim));
    p = c.xyz + d + axis * ((position.x - 1.) * reach) + cross(axis, eye) * position.y * w;
    vParams.y *= smoothstep(.45, 2.6, -c.z);
  } else if (shape < 0.5 || (shape > 1.5 && shape < 2.5)) {
    // Velocity / plume stretched ribbon that always faces the eye
    vec3 d = (modelViewMatrix * vec4(iDir.xyz, 0.0)).xyz;
    float len = length(d);
    vec3 ax = len > 1e-5 ? d / len : vec3(0.0, 1.0, 0.0);
    vec3 side = cross(ax, normalize(c.xyz));
    float sl = length(side);
    if (sl < 1e-3) {
      ax = vec3(0.0, 1.0, 0.0);
      side = vec3(1.0, 0.0, 0.0);
    } else {
      side /= sl;
    }
    p = c.xyz + ax * (position.x * max(len, w)) + side * (position.y * w);
  } else {
    // Point sprite (sparkle / flash / impact burst) rotated in screen plane. Near-camera clamp:
    // an explosion core blooming right at the lens never exceeds ~0.2 rad of half-view
    // and dims (floor 35%) inside ~3.5 m, so it cannot white-out a chase/mirror view.
    float cs = cos(iParams.w);
    float sn = sin(iParams.w);
    vec2 r = vec2(position.x * cs - position.y * sn, position.x * sn + position.y * cs);
    float viewDepth = max(-c.z, 0.05);
    w = min(w, ${glslFloat(NEAR_SPRITE_MAX_SIZE_PER_DEPTH)} * viewDepth);
    vParams.y *= max(${glslFloat(NEAR_SPRITE_FADE_FLOOR)}, smoothstep(${glslFloat(NEAR_SPRITE_FADE_START_M)}, ${glslFloat(NEAR_SPRITE_FADE_END_M)}, viewDepth));
    p = c.xyz + vec3(r * w, 0.0);
  }
  // Fade far away so additive FX never pop through distance fog
  vParams.y *= 1.0 - smoothstep(140.0, 420.0, -c.z);
  gl_Position = projectionMatrix * vec4(p, 1.0);
}
`;

const HOT_FRAGMENT_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec3 vTint;
varying vec4 vParams;
const vec3 INK = ${INK_GLSL};
// Cel-ink arcade FX: every shape is flat paint in hard steps (white-hot core -> saturated
// jacket -> ink keyline) so it reads against bright skies as well as night tracks. Output is
// premultiplied: alpha 1 = opaque paint, alpha 0 = pure additive glow.
void main() {
  float shape = vParams.z;
  float heat = vParams.x;
  float inten = vParams.y;
  // Screen-space size of one uv unit (taken before any branch): keylines thinner than
  // ~1 px (distant sprites, retro240 / retro320) are dropped instead of shimmering.
  float px = fwidth(vUv.y);
  // Sprites pop out instead of soft-fading; only the far / near clamps ease the coverage
  float cover = smoothstep(0.0, 0.5, inten);
  vec3 col;
  if (shape > 5.5) {
    // Wispy tyre smoke: a pale two-tone puff with a soft edge. Mostly transparent, never
    // glowing, so it reads as smoke curling off the rubber and never hides the kart.
    float r = length(vUv);
    if (r > 1.0) discard;
    float a = (1.0 - smoothstep(0.35, 1.0, r)) * inten * 0.3;
    float lobe = step(0.0, vUv.y + 0.22 * sin(vUv.x * 4.0 + vParams.w));
    col = vTint * mix(0.8, 1.0, lobe);
    gl_FragColor = vec4(col * a, a);
  } else if (shape > 4.5) {
    // Comic impact starburst: 8 alternating long / short spikes. It is born solid
    // (white core, tint jacket, ink keyline) and hollows into a spiky ring as it cools.
    float r = length(vUv);
    float k = atan(vUv.y, vUv.x) * 1.2732395;
    float tri = abs(fract(k) - 0.5) * 2.0;
    float tip = mix(0.7, 1.0, mod(floor(k), 2.0));
    float rn = r / mix(tip, 0.4, tri);
    float hole = 1.0 - heat;
    if (rn > 1.0 || rn < hole) discard;
    // Keylines never eat more than 30 % of the ring each, so the paint outlives the ink
    float key = px < 0.09 ? min(0.2, (1.0 - hole) * 0.3) : 0.0;
    float ink = max(step(1.0 - key, rn), step(rn, hole + key * 0.6) * step(0.05, hole));
    col = mix(vTint, vec3(1.0, 0.99, 0.92), step(rn, 0.3 + 0.26 * heat));
    col = mix(col, INK, ink);
    gl_FragColor = vec4(col * cover, cover);
  } else if (shape > 3.5) {
    // Razor spark needle, tail (0) -> head (1): a long taper out of a pin-thin tail into a
    // short pointed head. White-hot filament inside a saturated jacket with a thin additive
    // fringe; no keyline and no kink, so a stream of them reads as a directional spark
    // cone off the tyre instead of confetti.
    float t = vUv.x * .5 + .5;
    float y = abs(vUv.y);
    float edge = clamp(min(t * 1.2, (1. - t) * 8.), 0., 1.);
    if (y > edge) discard;
    float core = step(y, edge * .44) * step(.28, t);
    vec3 fire = mix(vTint, vec3(1.), core * (.6 + .4 * heat));
    float coverage = smoothstep(.0, .5, inten) * smoothstep(.0, .22, t);
    gl_FragColor = vec4(fire * coverage, step(y, edge * .8) * coverage * .85);
  } else if (shape < 0.5) {
    // Ember streak: tapered tail (0) -> blunt head (1), white-hot head core. Mostly
    // paint, a little glow, no keyline (too thin to carry one).
    float t = vUv.x * 0.5 + 0.5;
    float y = abs(vUv.y);
    float w = min(mix(0.18, 1.0, t), (1.0 - t) * 5.0 + 0.25);
    if (y > w) discard;
    float core = step(y, w * 0.42) * step(0.45, t);
    col = mix(vTint, vec3(1.0), core * heat);
    float body = mix(0.55, 1.0, step(0.3, t));
    gl_FragColor = vec4(col * (body * inten), 0.6 * body * cover);
  } else if (shape < 1.5) {
    // 4-point sparkle (concave superellipse): white centre, tint points, ink keyline
    vec2 aq = pow(abs(vUv), vec2(0.6));
    float rn = aq.x + aq.y;
    if (rn > 1.0) discard;
    float key = px < 0.11 ? 0.2 : 0.0;
    col = mix(vTint, vec3(1.0), step(rn, 0.42 + 0.3 * heat));
    col = mix(col, INK, step(1.0 - key, rn));
    gl_FragColor = vec4(col * cover, cover);
  } else if (shape < 2.5) {
    // Cel flame tongue, base (0) -> tip (1): rounded base, pointed wagging tip and
    // stepped licks animated on twos (phase in vParams.w). The CPU stacks three of
    // these per pipe (jacket, mid, core); only the jacket (heat < 0.25) is keylined.
    float t = vUv.x * 0.5 + 0.5;
    float ph = vParams.w;
    float wag = sin(t * 6.5 - ph) * 0.22 * t * t;
    float y = abs(vUv.y - wag);
    float w = t < 0.16 ? mix(0.52, 1.0, t / 0.16) : pow(max(0.0, 1.0 - (t - 0.16) / 0.84), 0.72);
    w *= 1.0 - 0.17 * step(0.5, fract(t * 2.6 - ph * 0.31)) * smoothstep(0.25, 0.5, t);
    if (y > w) discard;
    float key = px < 0.1 ? 0.2 : 0.0;
    col = mix(vTint, INK, step(heat, 0.25) * step(w - key, y));
    gl_FragColor = vec4(col * cover, cover);
  } else {
    // Banded glow disc with a 12-tooth sawblade rim: white core -> tint ring -> dim rim.
    // Stays mostly additive (it is light, not paint) with enough body to read on daylight.
    float r = length(vUv);
    float rim = 1.0 - 0.14 * step(0.5, fract(atan(vUv.y, vUv.x) * 1.9098593));
    if (r > rim) discard;
    float rn = r / rim;
    float band = rn < 0.42 ? 1.0 : (rn < 0.74 ? 0.72 : 0.4);
    col = mix(vTint, vec3(1.0), max(step(rn, 0.42) * heat, (1.0 - rn) * heat * 0.4));
    gl_FragColor = vec4(col * (band * inten), 0.55 * band * inten);
  }
}
`;

// ----------------------------------------------------------------------------
// Cel-ink skid / plasma ribbon shaders. SkidMarkPool owns the mesh, buffers and
// emission; this pool restyles its material once at construction (same attribute
// contract: aColorAlpha rgb+alpha, aStyle 0 rubber / 1 plasma / 2 ice-water).
// ----------------------------------------------------------------------------
const CEL_SKID_VERT = /* glsl */ `
attribute vec4 aColorAlpha;
attribute float aStyle;
varying vec2 vUv;
varying vec4 vColorAlpha;
varying float vStyle;
varying float vViewZ;
void main() {
  vUv = uv;
  vColorAlpha = aColorAlpha;
  // Drift tier ladder: SkidMarkPool still emits its legacy cyan / emerald / orange drift
  // ribbons; repaint exactly those three to cyan-blue / orange-gold / magenta-purple so the
  // ribbons match the spark cones and the kart aura.
  if (aStyle > 0.5 && aStyle < 1.5) {
    vec3 tint = aColorAlpha.rgb;
    if (abs(tint.r - 0.18) < 0.02 && abs(tint.b - 0.42) < 0.02) vColorAlpha.rgb = vec3(1.0, 0.58, 0.08);
    else if (abs(tint.g - 0.46) < 0.02 && abs(tint.b - 0.08) < 0.02) vColorAlpha.rgb = vec3(1.0, 0.18, 0.9);
    else if (abs(tint.r - 0.08) < 0.015 && abs(tint.g - 0.95) < 0.015) vColorAlpha.rgb = vec3(0.1, 0.74, 1.0);
  }
  vStyle = aStyle;
  // Room for the keyline: plasma ribbons widen 45 %, the rest 20 % (painted core width kept)
  vec3 p = position;
  p.x *= (aStyle > 0.5 && aStyle < 1.5) ? 1.45 : 1.2;
  #ifdef USE_INSTANCING
    vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(p, 1.0);
  #else
    vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
  #endif
  vViewZ = mvPos.z;
  gl_Position = projectionMatrix * mvPos;
}
`;

const CEL_SKID_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec4 vColorAlpha;
varying float vStyle;
varying float vViewZ;
const vec3 INK = ${INK_GLSL};
void main() {
  float px = fwidth(vUv.x);
  float x = abs(vUv.x - 0.5) * 2.0; // 0 = ribbon centre, 1 = edge
  // Segments overlap lengthwise, so the joins stay soft; the cross-section is hard-stepped
  float edgeY = smoothstep(0.0, 0.14, vUv.y) * (1.0 - smoothstep(0.86, 1.0, vUv.y));
  float fade = vColorAlpha.a * edgeY * (1.0 - smoothstep(110.0, 290.0, -vViewZ));
  vec3 col = vColorAlpha.rgb;
  float alpha;
  if (vStyle > 0.5 && vStyle < 1.5) {
    // Plasma ribbon: white-hot core | saturated jacket | deep rim | ink keyline
    // (keyline only while the ribbon is >= ~10 px wide; beyond that the rim runs to the edge)
    float key = px < 0.1 ? 0.84 : 2.0;
    if (x < 0.22) col = mix(col, vec3(1.0, 0.98, 0.94), 0.82);
    else if (x >= key) col = INK;
    else if (x >= 0.6) col *= 0.52;
    alpha = min(1.0, fade * (x < key ? 1.2 : 0.95));
  } else if (vStyle >= 1.5) {
    // Icy shimmer / water wake: stepped glint bars, bright centre stripe
    float glint = 0.72 + 0.28 * step(0.0, sin(vUv.y * 18.0 + vUv.x * 8.0));
    col = mix(col, vec3(1.0), x < 0.34 ? 0.42 : 0.1);
    alpha = x < 0.86 ? fade * glint : 0.0;
  } else {
    // Twin-groove rubber / off-road tread: two crisp stripes, lighter centre gap
    alpha = x > 0.86 ? 0.0 : min(1.0, fade * (x < 0.3 ? 0.62 : 1.2));
  }
  if (alpha < 0.015) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

// Vivid rainbow palette for Item Box shatters, ring chain starbursts & victory confetti
const RAINBOW_RGB: readonly (readonly [number, number, number])[] = [
  [1.0, 0.22, 0.56], // hot magenta
  [0.12, 0.95, 1.0], // electric cyan
  [1.0, 0.88, 0.16], // sunlit gold
  [0.24, 1.0, 0.44], // neon emerald
  [1.0, 0.46, 0.12], // blazing orange
  [0.68, 0.34, 1.0], // arcade violet
];

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  size: number;
  stretch: number;
  flatY: number;
  gravity: number;
  drag: number;
  isPuff: boolean;
  spinSeed: number;
  r: number;
  g: number;
  b: number;
}

// mode: 0 = flat ground shockwave, 1 = vertical/tilted forward sonic boom ring, 2 = rising halo
interface ShockwaveSlot {
  active: boolean;
  mode: 0 | 1 | 2;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  tilt: number;
  age: number;
  maxAge: number;
  startRadius: number;
  maxRadius: number;
  r: number;
  g: number;
  b: number;
}

// ============================================================================
// STYLIZED PROP KIT — cel-shaded, ink-outlined pickups, fruit and balloons.
// Every prop is ONE merged, vertex-painted geometry that already contains its
// own inverted ink hull, so an InstancedMesh draws paint + outline in a single
// call. Geometry is built once in the constructor; frames only write matrices.
// Paint triples are display-space sRGB (the shader writes them out unconverted).
// ============================================================================

type Rgb = readonly [number, number, number];
type PropPaint = Rgb | ((cx: number, cy: number, cz: number, face: number) => Rgb);

interface PropPart {
  geo: THREE.BufferGeometry;
  paint: PropPaint;
  /** 0..1 size + strength of the hard white highlight patch */
  gloss?: number;
  /** Unlit paint (glowing emblems, jack-o'-lantern faces, eyes) */
  glow?: boolean;
  /** Faceted: per-face normals */
  flat?: boolean;
  /** Contributes to the inverted ink hull (default true) */
  ink?: boolean;
  /** Open sheets (cut faces): emit both windings */
  twoSided?: boolean;
}

const PROP_INK: Rgb = [
  ((CEL_INK_HEX >> 16) & 255) / 255,
  ((CEL_INK_HEX >> 8) & 255) / 255,
  (CEL_INK_HEX & 255) / 255,
];
const PROP_FX_INK = 1;
const PROP_FX_GLOW = 2;

/** Merges painted parts (+ a position-welded inverted ink hull) into one non-indexed geometry. */
function buildPropGeometry(parts: readonly PropPart[], inkWidth: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const col: number[] = [];
  const fx: number[] = [];
  for (const part of parts) {
    const src = part.geo.index ? part.geo.toNonIndexed() : part.geo;
    if (part.flat || !src.attributes.normal) src.computeVertexNormals();
    const p = src.attributes.position;
    const n = src.attributes.normal;
    const gloss = part.gloss ?? 0.5;
    const mode = part.glow ? PROP_FX_GLOW : 0;
    const tris = Math.floor(p.count / 3);
    for (let t = 0; t < tris; t++) {
      const a = t * 3;
      const cx = (p.getX(a) + p.getX(a + 1) + p.getX(a + 2)) / 3;
      const cy = (p.getY(a) + p.getY(a + 1) + p.getY(a + 2)) / 3;
      const cz = (p.getZ(a) + p.getZ(a + 1) + p.getZ(a + 2)) / 3;
      const c = typeof part.paint === 'function' ? part.paint(cx, cy, cz, t) : part.paint;
      for (let v = 0; v < 3; v++) {
        const i = a + v;
        pos.push(p.getX(i), p.getY(i), p.getZ(i));
        nrm.push(n.getX(i), n.getY(i), n.getZ(i));
        col.push(c[0], c[1], c[2]);
        fx.push(gloss, mode);
      }
      if (part.twoSided) {
        for (let v = 0; v < 3; v++) {
          const i = a + (v === 0 ? 0 : 3 - v);
          pos.push(p.getX(i), p.getY(i), p.getZ(i));
          nrm.push(-n.getX(i), -n.getY(i), -n.getZ(i));
          col.push(c[0], c[1], c[2]);
          fx.push(gloss, mode);
        }
      }
    }
    if (part.ink !== false && inkWidth > 0) {
      // Smooth hull normals welded by position, so faceted parts never crack open
      const weld = new Map<string, number[]>();
      const key = (i: number): string =>
        `${Math.round(p.getX(i) * 2000)}|${Math.round(p.getY(i) * 2000)}|${Math.round(p.getZ(i) * 2000)}`;
      for (let t = 0; t < tris; t++) {
        const a = t * 3;
        const ux = p.getX(a + 1) - p.getX(a);
        const uy = p.getY(a + 1) - p.getY(a);
        const uz = p.getZ(a + 1) - p.getZ(a);
        const vx = p.getX(a + 2) - p.getX(a);
        const vy = p.getY(a + 2) - p.getY(a);
        const vz = p.getZ(a + 2) - p.getZ(a);
        const fnx = uy * vz - uz * vy;
        const fny = uz * vx - ux * vz;
        const fnz = ux * vy - uy * vx;
        for (let v = 0; v < 3; v++) {
          const k = key(a + v);
          let acc = weld.get(k);
          if (!acc) {
            acc = [0, 0, 0];
            weld.set(k, acc);
          }
          acc[0] += fnx;
          acc[1] += fny;
          acc[2] += fnz;
        }
      }
      for (let t = 0; t < tris; t++) {
        const a = t * 3;
        for (let v = 0; v < 3; v++) {
          const i = a + (v === 0 ? 0 : 3 - v);
          const acc = weld.get(key(i)) ?? [0, 1, 0];
          const len = Math.hypot(acc[0], acc[1], acc[2]) || 1;
          const nx = acc[0] / len;
          const ny = acc[1] / len;
          const nz = acc[2] / len;
          pos.push(p.getX(i) + nx * inkWidth, p.getY(i) + ny * inkWidth, p.getZ(i) + nz * inkWidth);
          nrm.push(-nx, -ny, -nz);
          col.push(PROP_INK[0], PROP_INK[1], PROP_INK[2]);
          fx.push(0, PROP_FX_INK);
        }
      }
    }
    if (src !== part.geo) src.dispose();
    part.geo.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aFx', new THREE.Float32BufferAttribute(fx, 2));
  g.computeBoundingSphere();
  return g;
}

/** Flips the winding (and normals) of a geometry whose faces point inward. Returns it. */
function faceOutward(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  const p = g.attributes.position;
  let mx = 0;
  let my = 0;
  let mz = 0;
  for (let i = 0; i < p.count; i++) {
    mx += p.getX(i);
    my += p.getY(i);
    mz += p.getZ(i);
  }
  mx /= p.count || 1;
  my /= p.count || 1;
  mz /= p.count || 1;
  let vol = 0;
  for (let i = 0; i + 2 < p.count; i += 3) {
    const ax = p.getX(i) - mx;
    const ay = p.getY(i) - my;
    const az = p.getZ(i) - mz;
    const bx = p.getX(i + 1) - mx;
    const by = p.getY(i + 1) - my;
    const bz = p.getZ(i + 1) - mz;
    const cx = p.getX(i + 2) - mx;
    const cy = p.getY(i + 2) - my;
    const cz = p.getZ(i + 2) - mz;
    vol += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  const n = g.attributes.normal;
  if (vol < 0) {
    const uv = g.attributes.uv;
    for (let i = 0; i + 2 < p.count; i += 3) {
      for (const attr of [p, n, uv]) {
        if (!attr) continue;
        for (let c = 0; c < attr.itemSize; c++) {
          const tmp = attr.getComponent(i + 1, c);
          attr.setComponent(i + 1, c, attr.getComponent(i + 2, c));
          attr.setComponent(i + 2, c, tmp);
        }
      }
    }
  }
  // Shading normals must agree with the (possibly flipped) winding
  if (n) {
    for (let i = 0; i + 2 < p.count; i += 3) {
      const ux = p.getX(i + 1) - p.getX(i);
      const uy = p.getY(i + 1) - p.getY(i);
      const uz = p.getZ(i + 1) - p.getZ(i);
      const vx = p.getX(i + 2) - p.getX(i);
      const vy = p.getY(i + 2) - p.getY(i);
      const vz = p.getZ(i + 2) - p.getZ(i);
      const fx = uy * vz - uz * vy;
      const fy = uz * vx - ux * vz;
      const fz = ux * vy - uy * vx;
      for (let v = i; v < i + 3; v++) {
        if (n.getX(v) * fx + n.getY(v) * fy + n.getZ(v) * fz < 0) n.setXYZ(v, -n.getX(v), -n.getY(v), -n.getZ(v));
      }
    }
  }
  return g;
}

function propLathe(profile: readonly (readonly [number, number])[], segments: number): THREE.BufferGeometry {
  return faceOutward(
    new THREE.LatheGeometry(
      profile.map(([r, y]) => new THREE.Vector2(Math.max(0.0001, r), y)),
      segments
    )
  );
}

/** Scale -> rotate (XYZ euler) -> translate a part in place. Returns it. */
function propXf(
  geo: THREE.BufferGeometry,
  t: Rgb = [0, 0, 0],
  r: Rgb = [0, 0, 0],
  s: Rgb = [1, 1, 1]
): THREE.BufferGeometry {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(t[0], t[1], t[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2])),
    new THREE.Vector3(s[0], s[1], s[2])
  );
  geo.applyMatrix4(m);
  return geo;
}

/** Round paint spot hugging an ellipsoid dome (centre 0,y0,0; radii R,H,R) around direction (theta, elev). */
function propDomeSpot(y0: number, R: number, H: number, theta: number, elev: number, radius: number): THREE.BufferGeometry {
  const lift = 1.022;
  const onDome = (x: number, y: number, z: number, out: number[]): void => {
    const dy = y - y0;
    const s = lift / Math.sqrt((x * x + z * z) / (R * R) + (dy * dy) / (H * H));
    const px = x * s;
    const py = dy * s;
    const pz = z * s;
    const nx = px / (R * R);
    const ny = py / (H * H);
    const nz = pz / (R * R);
    const nl = Math.hypot(nx, ny, nz) || 1;
    out.push(px, y0 + py, pz, nx / nl, ny / nl, nz / nl);
  };
  const cx = R * Math.cos(elev) * Math.cos(theta);
  const cy = y0 + H * Math.sin(elev);
  const cz = R * Math.cos(elev) * Math.sin(theta);
  const n = new THREE.Vector3(cx / (R * R), (cy - y0) / (H * H), cz / (R * R)).normalize();
  const t1 = new THREE.Vector3(0, 1, 0).cross(n);
  if (t1.lengthSq() < 1e-4) t1.set(1, 0, 0);
  t1.normalize();
  const t2 = new THREE.Vector3().crossVectors(n, t1);
  const SEG = 14;
  const rings: number[][] = [[], [], []];
  onDome(cx, cy, cz, rings[0]);
  for (let ring = 1; ring <= 2; ring++) {
    const rr = radius * (ring === 1 ? 0.55 : 1);
    for (let i = 0; i < SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      // Slightly lumpy rim so the spots read hand-painted, not stamped
      const wob = ring === 2 ? 1 + 0.07 * Math.sin(a * 3 + theta * 5) : 1;
      onDome(
        cx + (t1.x * Math.cos(a) + t2.x * Math.sin(a)) * rr * wob,
        cy + (t1.y * Math.cos(a) + t2.y * Math.sin(a)) * rr * wob,
        cz + (t1.z * Math.cos(a) + t2.z * Math.sin(a)) * rr * wob,
        rings[ring]
      );
    }
  }
  const pos: number[] = [];
  const nrm: number[] = [];
  const put = (arr: number[], i: number): void => {
    pos.push(arr[i * 6], arr[i * 6 + 1], arr[i * 6 + 2]);
    nrm.push(arr[i * 6 + 3], arr[i * 6 + 4], arr[i * 6 + 5]);
  };
  for (let i = 0; i < SEG; i++) {
    const j = (i + 1) % SEG;
    put(rings[0], 0);
    put(rings[1], i);
    put(rings[1], j);
    put(rings[1], i);
    put(rings[2], i);
    put(rings[2], j);
    put(rings[1], i);
    put(rings[2], j);
    put(rings[1], j);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  // Wind every triangle to face along the dome normal
  const p = g.attributes.position;
  for (let i = 0; i + 2 < p.count; i += 3) {
    const ux = p.getX(i + 1) - p.getX(i);
    const uy = p.getY(i + 1) - p.getY(i);
    const uz = p.getZ(i + 1) - p.getZ(i);
    const vx = p.getX(i + 2) - p.getX(i);
    const vy = p.getY(i + 2) - p.getY(i);
    const vz = p.getZ(i + 2) - p.getZ(i);
    const d = (uy * vz - uz * vy) * n.x + (uz * vx - ux * vz) * n.y + (ux * vy - uy * vx) * n.z;
    if (d < 0) {
      for (const attr of [p, g.attributes.normal]) {
        for (let c = 0; c < 3; c++) {
          const tmp = attr.getComponent(i + 1, c);
          attr.setComponent(i + 1, c, attr.getComponent(i + 2, c));
          attr.setComponent(i + 2, c, tmp);
        }
      }
    }
  }
  return g;
}

/** Half-annulus sheet in the plane spanned by +Y and the horizontal direction (dx, dz). */
function propHalfDisc(dx: number, dz: number, r0: number, r1: number): THREE.BufferGeometry {
  const SEG = 14;
  const pos: number[] = [];
  const nrm: number[] = [];
  const at = (rho: number, i: number): void => {
    const th = (i / SEG) * Math.PI;
    pos.push(dx * rho * Math.sin(th), rho * Math.cos(th), dz * rho * Math.sin(th));
    nrm.push(-dz, 0, dx);
  };
  for (let i = 0; i < SEG; i++) {
    at(r0, i);
    at(r1, i);
    at(r1, i + 1);
    at(r0, i);
    at(r1, i + 1);
    at(r0, i + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return g;
}

/** Longitude 0..2PI of a point in THREE.SphereGeometry's phi convention. */
function spherePhi(x: number, z: number): number {
  const phi = Math.atan2(z, -x);
  return phi < 0 ? phi + Math.PI * 2 : phi;
}

const PROP_VERT = /* glsl */ `
attribute vec3 aColor;
attribute vec2 aFx;
varying vec3 vColor;
varying vec3 vNormalW;
varying vec3 vViewDir;
varying vec2 vFx;
#include <common>
#include <fog_pars_vertex>
void main() {
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
    m = modelMatrix * instanceMatrix;
  #endif
  vec4 wp = m * vec4(position, 1.0);
  vNormalW = mat3(m) * normal;
  vec3 tint = vec3(1.0);
  #ifdef USE_INSTANCING_COLOR
    tint = pow(max(instanceColor, vec3(0.0)), vec3(1.0 / 2.2));
  #endif
  // Ink keeps its own colour; paint and glow take the per-instance tint
  float isInk = step(0.5, aFx.y) * step(aFx.y, 1.5);
  vColor = aColor * mix(tint, vec3(1.0), isInk);
  vFx = aFx;
  vViewDir = cameraPosition - wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const PROP_FRAG = /* glsl */ `
varying vec3 vColor;
varying vec3 vNormalW;
varying vec3 vViewDir;
varying vec2 vFx;
#include <common>
#include <fog_pars_fragment>
void main() {
  vec3 col = vColor;
  if (vFx.y < 0.5) {
    vec3 n = normalize(vNormalW);
    vec3 v = normalize(vViewDir);
    vec3 L = normalize(vec3(0.36, 0.86, 0.36));
    float nl = dot(n, L);
    // Three hard paint bands (lit / mid / cool shade) with a hair of anti-aliasing
    float lit = smoothstep(0.24, 0.29, nl);
    float mid = smoothstep(-0.3, -0.25, nl);
    vec3 shade = mix(vec3(0.5, 0.46, 0.68), vec3(0.8, 0.78, 0.88), mid);
    shade = mix(shade, vec3(1.0), lit);
    col *= shade;
    // Bounce rim on the lit side keeps silhouettes juicy against dark roads
    float rim = 1.0 - max(dot(n, v), 0.0);
    col += vColor * smoothstep(0.66, 0.72, rim) * 0.2 * mid;
    // Hard white highlight patch: glossy candy / balloon latex
    float sp = dot(n, normalize(L + v));
    float th = 0.965 - 0.055 * vFx.x;
    float gl = smoothstep(th, th + 0.012, sp) * min(1.0, vFx.x * 2.0);
    col = mix(col, vec3(1.0), gl * 0.94);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <fog_fragment>
}
`;

function createPropMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog]),
    vertexShader: PROP_VERT,
    fragmentShader: PROP_FRAG,
    fog: true,
  });
}

// Translucent iridescent Item Cube shell (premultiplied; drawn over its glowing '?' emblem)
const CUBE_VERT = /* glsl */ `
varying vec3 vLocal;
varying vec3 vNormalW;
varying vec3 vViewDir;
varying float vPhase;
#include <common>
#include <fog_pars_vertex>
void main() {
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
    m = modelMatrix * instanceMatrix;
  #endif
  vec4 wp = m * vec4(position, 1.0);
  vLocal = position;
  vNormalW = mat3(m) * normal;
  vViewDir = cameraPosition - wp.xyz;
  vPhase = fract(dot(m[3].xyz, vec3(0.131, 0.071, 0.113)));
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const CUBE_FRAG = /* glsl */ `
uniform float uTime;
uniform float uHalf;
varying vec3 vLocal;
varying vec3 vNormalW;
varying vec3 vViewDir;
varying float vPhase;
#include <common>
#include <fog_pars_fragment>
void main() {
  vec3 n = normalize(vNormalW);
  vec3 v = normalize(vViewDir);
  float facing = gl_FrontFacing ? 1.0 : 0.0;
  if (facing < 0.5) n = -n;
  float fres = pow(1.0 - abs(dot(n, v)), 1.6);
  // Soap-film hue: slides with view angle, across each face and over time
  float hue = fres * 0.85 + dot(vLocal, vec3(0.29, 0.41, 0.23)) / uHalf * 0.5 + uTime * 0.2 + vPhase;
  vec3 irid = 0.56 + 0.44 * cos(6.28318 * (hue + vec3(0.0, 0.33, 0.67)));
  // Bright bevel frame along the twelve cube edges
  vec3 a = abs(vLocal) / uHalf;
  float mx = max(a.x, max(a.y, a.z));
  float mn = min(a.x, min(a.y, a.z));
  float md = a.x + a.y + a.z - mx - mn;
  float edge = smoothstep(0.8, 0.9, md);
  // Hard diagonal glass glint on the faces turned to the light
  float glint = smoothstep(0.972, 0.984, dot(n, normalize(normalize(vec3(0.36, 0.86, 0.36)) + v))) * facing;
  float sheen = smoothstep(0.06, 0.0, abs(fract((a.x + a.y + a.z) * 0.5 - uTime * 0.35 + vPhase) - 0.5) - 0.02) * 0.22 * facing;
  vec3 col = mix(irid, vec3(1.0), clamp(edge * 0.7 + glint + sheen, 0.0, 1.0));
  float alpha = clamp(0.16 + fres * 0.5 + edge * 0.62 + glint + sheen, 0.0, 0.96);
  alpha *= mix(0.55, 1.0, facing);
  gl_FragColor = vec4(col * alpha, alpha);
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    #else
      float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor * alpha, fogFactor);
  #endif
}
`;

// Camera-facing glowing '?' emblem floating inside each Item Cube
const EMBLEM_VERT = /* glsl */ `
varying vec2 vUv;
#include <common>
#include <fog_pars_vertex>
void main() {
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
    m = modelMatrix * instanceMatrix;
  #endif
  vUv = uv;
  vec4 mvPosition = viewMatrix * vec4(m[3].xyz, 1.0);
  mvPosition.xy += position.xy * length(m[0].xyz);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const EMBLEM_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform float uTime;
varying vec2 vUv;
#include <common>
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(uMap, vUv);
  if (t.a < 0.02) discard;
  float pulse = 0.92 + 0.08 * sin(uTime * 6.0);
  gl_FragColor = vec4(t.rgb * pulse, t.a);
  #include <fog_fragment>
}
`;

/** Crisp inked '?' with a warm halo, drawn once on a canvas. */
function createQuestionEmblemTexture(): THREE.CanvasTexture {
  const S = 128;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const halo = ctx.createRadialGradient(S / 2, S / 2, 4, S / 2, S / 2, S / 2);
    halo.addColorStop(0, 'rgba(255,250,200,0.85)');
    halo.addColorStop(0.45, 'rgba(255,214,90,0.38)');
    halo.addColorStop(1, 'rgba(255,190,60,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, S, S);
    ctx.font = '900 104px "Arial Black", "Segoe UI Black", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 15;
    ctx.strokeStyle = '#1b1030';
    ctx.strokeText('?', S / 2, S / 2 + 6);
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#ff9d1c';
    ctx.strokeText('?', S / 2, S / 2 + 6);
    const fill = ctx.createLinearGradient(0, 18, 0, S - 14);
    fill.addColorStop(0, '#ffffff');
    fill.addColorStop(0.55, '#fff6b8');
    fill.addColorStop(1, '#ffd23c');
    ctx.fillStyle = fill;
    ctx.fillText('?', S / 2, S / 2 + 6);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Rounded cube (half-size `h`, corner radius `r`) with smooth corner normals. */
function createRoundedCubeGeometry(h: number, r: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(h * 2, h * 2, h * 2, 5, 5, 5);
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const inner = h - r;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const ix = Math.max(-inner, Math.min(inner, x));
    const iy = Math.max(-inner, Math.min(inner, y));
    const iz = Math.max(-inner, Math.min(inner, z));
    let dx = x - ix;
    let dy = y - iy;
    let dz = z - iz;
    const len = Math.hypot(dx, dy, dz);
    if (len > 1e-6) {
      dx /= len;
      dy /= len;
      dz /= len;
      p.setXYZ(i, ix + dx * r, iy + dy * r, iz + dz * r);
      n.setXYZ(i, dx, dy, dz);
    }
  }
  g.computeBoundingSphere();
  return g;
}

// ---- Pickup + fruit models -------------------------------------------------

/** Golden Shroom: flared spotted cap, curled lip, tapered stem, two beady eyes. Base at y = 0. */
function createShroomGeometry(): THREE.BufferGeometry {
  const CAP: Rgb = [1.0, 0.7, 0.08];
  const SPOT: Rgb = [1.0, 0.98, 0.9];
  const STEM: Rgb = [1.0, 0.94, 0.8];
  const GILL: Rgb = [0.95, 0.78, 0.52];
  const y0 = 0.86;
  const R = 0.95;
  const H = 0.62;
  const dome: [number, number][] = [];
  for (let i = 0; i <= 9; i++) {
    const e = (i / 9) * Math.PI * 0.5;
    dome.push([R * Math.cos(e), y0 + H * Math.sin(e)]);
  }
  const parts: PropPart[] = [
    {
      geo: propLathe(
        [
          [0, 0],
          [0.3, 0.0],
          [0.41, 0.07],
          [0.44, 0.24],
          [0.39, 0.46],
          [0.33, 0.66],
          [0.31, 0.8],
        ],
        16
      ),
      paint: STEM,
      gloss: 0.35,
    },
    // Underside gills + curled lip + dome in one closed profile
    {
      geo: propLathe(
        [
          [0.3, 0.8],
          [0.62, 0.74],
          [0.86, 0.73],
          [0.95, 0.78],
          ...dome,
        ],
        20
      ),
      paint: (_x, y) => (y < 0.765 ? GILL : CAP),
      gloss: 1,
    },
    { geo: propDomeSpot(y0, R, H, 0, Math.PI * 0.5, 0.3), paint: SPOT, gloss: 0.8, ink: false },
  ];
  for (let i = 0; i < 5; i++) {
    parts.push({
      geo: propDomeSpot(y0, R, H, (i / 5) * Math.PI * 2 + 0.3, 0.5, i % 2 === 0 ? 0.25 : 0.2),
      paint: SPOT,
      gloss: 0.8,
      ink: false,
    });
  }
  for (const side of [-1, 1]) {
    parts.push({
      geo: propXf(new THREE.SphereGeometry(0.07, 8, 6), [side * 0.13, 0.36, 0.4], [0, 0, 0], [0.75, 1.75, 0.5]),
      paint: PROP_INK,
      glow: true,
      ink: false,
    });
  }
  return buildPropGeometry(parts, 0.035);
}

/** Beveled gold ring: hexagonal cross-section, so every bevel catches the light as it spins. */
function createRingGeometry(): THREE.BufferGeometry {
  const GOLD: Rgb = [1.0, 0.8, 0.12];
  const DEEP: Rgb = [0.96, 0.58, 0.05];
  const PALE: Rgb = [1.0, 0.93, 0.5];
  return buildPropGeometry(
    [
      {
        geo: propXf(new THREE.TorusGeometry(0.86, 0.22, 6, 30), [0, 0, 0], [0, 0, 0], [1, 1, 0.78]),
        paint: (x, y, z) => {
          const rad = Math.hypot(x, y);
          if (rad < 0.76) return DEEP;
          return Math.abs(z) > 0.12 ? PALE : GOLD;
        },
        gloss: 0.9,
        flat: true,
      },
    ],
    0.04
  );
}

/** Striped watermelon with a wedge cut out: red flesh, pale rind line, dark seeds. */
function createMelonGeometry(): THREE.BufferGeometry {
  const r = 0.6;
  const cut = 1.15;
  const span = Math.PI * 2 - cut;
  const BANDS = 18;
  const LIGHT: Rgb = [0.38, 0.82, 0.26];
  const DARK: Rgb = [0.08, 0.42, 0.16];
  const FLESH: Rgb = [0.98, 0.2, 0.27];
  const RIND: Rgb = [0.88, 0.97, 0.7];
  const parts: PropPart[] = [
    {
      geo: new THREE.SphereGeometry(r, BANDS, 10, 0, span),
      paint: (x, _y, z) => (Math.floor(spherePhi(x, z) / (span / BANDS)) % 3 === 1 ? DARK : LIGHT),
      gloss: 0.8,
    },
  ];
  for (const phi of [0, span]) {
    const dx = -Math.cos(phi);
    const dz = Math.sin(phi);
    parts.push({ geo: propHalfDisc(dx, dz, 0, r * 0.86), paint: FLESH, gloss: 0, twoSided: true, ink: false });
    parts.push({ geo: propHalfDisc(dx, dz, r * 0.86, r), paint: RIND, gloss: 0, twoSided: true, ink: false });
    // Seeds sit a hair proud of the flesh, inside the wedge gap
    const off = phi === 0 ? 0.012 : -0.012;
    for (let s = 0; s < 4; s++) {
      const th = 0.5 + s * 0.72;
      const rho = r * (s % 2 === 0 ? 0.52 : 0.4);
      parts.push({
        geo: propXf(
          new THREE.SphereGeometry(0.045, 6, 4),
          [dx * rho * Math.sin(th) + dz * off, rho * Math.cos(th), dz * rho * Math.sin(th) + dx * off],
          [0, 0, 0],
          [0.8, 1.3, 0.8]
        ),
        paint: PROP_INK,
        glow: true,
        ink: false,
      });
    }
  }
  return buildPropGeometry(parts, 0.035);
}

/** Pineapple: faceted diamond-plated body under a two-tier leafy crown. */
function createPineappleGeometry(): THREE.BufferGeometry {
  const A: Rgb = [1.0, 0.78, 0.12];
  const B: Rgb = [0.94, 0.54, 0.05];
  const LEAF_A: Rgb = [0.14, 0.6, 0.22];
  const LEAF_B: Rgb = [0.34, 0.8, 0.26];
  const ry = 0.56;
  const parts: PropPart[] = [
    {
      geo: propXf(new THREE.SphereGeometry(0.44, 10, 8), [0, -0.12, 0], [0, 0, 0], [1, ry / 0.44, 1]),
      paint: (x, y, z) => {
        const colIdx = Math.floor(spherePhi(x, z) / ((Math.PI * 2) / 10));
        const rowIdx = Math.floor(Math.acos(Math.max(-1, Math.min(1, (y + 0.12) / ry))) / (Math.PI / 8));
        return (colIdx + rowIdx) % 2 === 0 ? A : B;
      },
      gloss: 0.45,
      flat: true,
    },
  ];
  for (let tier = 0; tier < 2; tier++) {
    const count = tier === 0 ? 7 : 4;
    const tilt = tier === 0 ? 0.72 : 0.26;
    const len = tier === 0 ? 0.56 : 0.7;
    for (let i = 0; i < count; i++) {
      const yaw = (i / count) * Math.PI * 2 + tier * 0.45;
      const leaf = propXf(new THREE.ConeGeometry(0.13, len, 4), [0, len * 0.5, 0], [0, 0, 0], [1, 1, 0.34]);
      propXf(leaf, [0, 0, 0], [tilt, 0, 0]);
      propXf(leaf, [0, 0.38, 0], [0, yaw, 0]);
      parts.push({ geo: leaf, paint: (i + tier) % 2 === 0 ? LEAF_A : LEAF_B, gloss: 0.2, flat: true });
    }
  }
  return buildPropGeometry(parts, 0.032);
}

/** Loconut: hairy two-tone coconut with its three dark eyes. */
function createCoconutGeometry(): THREE.BufferGeometry {
  const A: Rgb = [0.56, 0.32, 0.14];
  const B: Rgb = [0.42, 0.22, 0.09];
  const parts: PropPart[] = [
    {
      geo: new THREE.SphereGeometry(0.57, 14, 9),
      paint: (x, _y, z) => (Math.floor(spherePhi(x, z) / ((Math.PI * 2) / 14)) % 2 === 0 ? A : B),
      gloss: 0.3,
    },
  ];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    const eye = propXf(new THREE.SphereGeometry(0.085, 8, 5), [0, 0, 0], [0, 0, 0], [1, 0.4, 1]);
    propXf(eye, [Math.cos(a) * 0.17, 0.545, Math.sin(a) * 0.17]);
    parts.push({ geo: eye, paint: PROP_INK, glow: true, ink: false });
  }
  return buildPropGeometry(parts, 0.035);
}

/** Pumpking: ribbed jack-o'-lantern with a glowing carved grin and a curled stalk. */
function createPumpkinGeometry(): THREE.BufferGeometry {
  const A: Rgb = [1.0, 0.52, 0.06];
  const B: Rgb = [0.9, 0.34, 0.03];
  const GLOW: Rgb = [1.0, 0.95, 0.36];
  const lobe = (x: number, z: number): number => 0.9 + 0.1 * Math.abs(Math.sin(spherePhi(x, z) * 4));
  const squash = 0.8;
  const R = 0.62;
  const body = new THREE.SphereGeometry(R, 24, 10);
  const bp = body.attributes.position;
  for (let i = 0; i < bp.count; i++) {
    const s = lobe(bp.getX(i), bp.getZ(i));
    bp.setXYZ(i, bp.getX(i) * s, bp.getY(i) * squash, bp.getZ(i) * s);
  }
  body.computeVertexNormals();
  const parts: PropPart[] = [
    { geo: body, paint: (x, _y, z) => (Math.abs(Math.sin(spherePhi(x, z) * 4)) < 0.42 ? B : A), gloss: 0.6 },
    {
      geo: propXf(new THREE.CylinderGeometry(0.06, 0.1, 0.24, 6), [0.03, R * squash + 0.06, 0], [0, 0, 0.3]),
      paint: [0.3, 0.52, 0.16],
      gloss: 0.2,
      flat: true,
    },
  ];
  // Carved face: flat glowing polygons wrapped onto the +Z side of the shell
  const onShell = (u: number, v: number): [number, number, number] => {
    const len = Math.hypot(u, v, 1);
    const x = (u / len) * R;
    const z = (1 / len) * R;
    return [x * 1.035, (v / len) * R * squash * 1.035, z * 1.035];
  };
  const face: [number, number][][] = [
    [[-0.5, 0.36], [-0.14, 0.3], [-0.34, 0.02]],
    [[0.5, 0.36], [0.34, 0.02], [0.14, 0.3]],
    [[-0.52, -0.2], [-0.3, -0.5], [-0.2, -0.26]],
    [[-0.2, -0.26], [-0.3, -0.5], [0, -0.44]],
    [[-0.2, -0.26], [0, -0.44], [0.2, -0.26]],
    [[0.2, -0.26], [0, -0.44], [0.3, -0.5]],
    [[0.2, -0.26], [0.3, -0.5], [0.52, -0.2]],
  ];
  const fpos: number[] = [];
  for (const tri of face) for (const [u, v] of tri) fpos.push(...onShell(u, v));
  const faceGeo = new THREE.BufferGeometry();
  faceGeo.setAttribute('position', new THREE.Float32BufferAttribute(fpos, 3));
  faceGeo.computeVertexNormals();
  parts.push({ geo: faceGeo, paint: GLOW, glow: true, ink: false, twoSided: true });
  return buildPropGeometry(parts, 0.035);
}

/** Tomato: glossy squashed globe with a five-point leafy calyx. */
function createTomatoGeometry(): THREE.BufferGeometry {
  const parts: PropPart[] = [
    {
      geo: propXf(new THREE.SphereGeometry(0.56, 16, 10), [0, 0, 0], [0, 0, 0], [1, 0.86, 1]),
      paint: [0.97, 0.13, 0.15],
      gloss: 1,
    },
    {
      geo: propXf(new THREE.CylinderGeometry(0.035, 0.05, 0.16, 5), [0, 0.55, 0]),
      paint: [0.2, 0.5, 0.16],
      gloss: 0.1,
      flat: true,
    },
  ];
  for (let i = 0; i < 5; i++) {
    const leaf = propXf(new THREE.ConeGeometry(0.1, 0.34, 4), [0, 0.17, 0], [0, 0, 0], [1, 1, 0.3]);
    propXf(leaf, [0, 0, 0], [1.32, 0, 0]);
    propXf(leaf, [0, 0.475, 0], [0, (i / 5) * Math.PI * 2, 0]);
    parts.push({ geo: leaf, paint: i % 2 === 0 ? [0.18, 0.62, 0.2] : [0.3, 0.76, 0.24], gloss: 0.1, flat: true });
  }
  return buildPropGeometry(parts, 0.035);
}

/** Gelato: waffle cone, two scoops, a cherry on top. */
function createGelatoGeometry(): THREE.BufferGeometry {
  const W_A: Rgb = [0.96, 0.74, 0.4];
  const W_B: Rgb = [0.84, 0.56, 0.24];
  const cone = propXf(new THREE.ConeGeometry(0.36, 0.86, 10, 3), [0, -0.43, 0], [Math.PI, 0, 0]);
  return buildPropGeometry(
    [
      {
        geo: cone,
        paint: (x, y, z) =>
          (Math.floor(spherePhi(x, z) / ((Math.PI * 2) / 10)) + Math.floor((y + 0.86) / 0.29)) % 2 === 0 ? W_A : W_B,
        gloss: 0.15,
        flat: true,
      },
      { geo: propXf(new THREE.SphereGeometry(0.39, 12, 8), [0, 0.12, 0], [0, 0, 0], [1, 0.82, 1]), paint: [1.0, 0.5, 0.74], gloss: 0.8 },
      { geo: propXf(new THREE.SphereGeometry(0.3, 12, 8), [0.03, 0.5, 0], [0, 0, 0], [1, 0.85, 1]), paint: [0.62, 0.96, 0.84], gloss: 0.8 },
      { geo: propXf(new THREE.SphereGeometry(0.11, 8, 6), [0.05, 0.8, 0]), paint: [0.92, 0.08, 0.16], gloss: 1 },
    ],
    0.032
  );
}

/** Faceted two-tone gem / orb (jewels, relic, mission enemies). */
function createFacetGeometry(src: THREE.BufferGeometry, a: Rgb, b: Rgb, ink: number): THREE.BufferGeometry {
  return buildPropGeometry([{ geo: src, paint: (_x, _y, _z, face) => (face % 2 === 0 ? a : b), gloss: 1, flat: true }], ink);
}

/**
 * Battle balloon: glossy teardrop + tied rubber knot. Origin at the balloon's centre, knot
 * tip at y = BALLOON_KNOT_Y. Paint is white so the per-instance tint is the latex colour.
 */
const BALLOON_KNOT_Y = -0.56;
function createBalloonGeometry(): THREE.BufferGeometry {
  const R = 0.37;
  const cy = 0.12;
  const body: [number, number][] = [];
  // Taper up from the neck, then a round crown
  body.push([0.035, -0.46], [0.07, -0.4], [0.15, -0.3], [0.25, -0.16]);
  for (let i = 0; i <= 9; i++) {
    const a = (1 - i / 9) * 1.98;
    body.push([R * Math.sin(a), cy + R * Math.cos(a)]);
  }
  return buildPropGeometry(
    [
      { geo: propLathe(body, 16), paint: [1, 1, 1], gloss: 1 },
      {
        geo: propLathe(
          [
            [0, BALLOON_KNOT_Y + 0.01],
            [0.075, BALLOON_KNOT_Y],
            [0.085, BALLOON_KNOT_Y + 0.035],
            [0.035, BALLOON_KNOT_Y + 0.1],
          ],
          10
        ),
        paint: [0.72, 0.72, 0.72],
        gloss: 0.2,
      },
    ],
    0.03
  );
}

const BALLOONS_PER_KART = 5;
const BALLOON_STRING_SEGS = 5;
export const BALLOON_SCALE = 0.55;
export const BALLOON_STRING_LEN = 1.28;
export const BALLOON_ANCHOR_Y_OFFSET = 0.36;
export const BALLOON_FAN_SPREAD = 0.56;
/** Latex colours by balloon slot: red, cyan, yellow, green, violet (matches the HUD pips). */
const BALLOON_RGB: readonly Rgb[] = [
  [1.0, 0.18, 0.33],
  [0.16, 0.85, 1.0],
  [1.0, 0.88, 0.2],
  [0.22, 0.9, 0.41],
  [0.78, 0.29, 1.0],
];

/** Linear-space copies for instanceColor (the prop shader converts them back to display). */
const BALLOON_LIN: readonly Rgb[] = BALLOON_RGB.map(
  (c) => [Math.pow(c[0], 2.2), Math.pow(c[1], 2.2), Math.pow(c[2], 2.2)] as const
);
const BALLOON_UP = new THREE.Vector3(0, 1, 0);

const FRUIT_MELON = 0;
const FRUIT_PINEAPPLE = 1;
const FRUIT_COCONUT = 2;
const FRUIT_PUMPKIN = 3;
const FRUIT_TOMATO = 4;
const FRUIT_GELATO = 5;
const FRUIT_KINDS = 6;

export class VfxAndEntityPool {
  readonly root = new THREE.Group();

  // Road-hugging pooled 3D skidmarks & boost plasma ribbons
  private readonly skidMarks = new SkidMarkPool();

  // Particle & shockwave pools
  private readonly particles: ParticleSlot[] = [];
  private particleCursor = 0;
  private readonly particleMesh: THREE.InstancedMesh;
  private readonly particleGeo: THREE.OctahedronGeometry;
  private readonly particleMat: THREE.MeshBasicMaterial;

  private readonly shockwaves: ShockwaveSlot[] = [];
  private shockwaveCursor = 0;
  private readonly shockwaveMesh: THREE.InstancedMesh;
  private readonly shockwaveGeo: THREE.TorusGeometry;
  private readonly shockwaveMat: THREE.MeshBasicMaterial;

  // Hot additive FX pool (struct-of-arrays sim data + per-instance GPU attributes)
  private readonly hot = new Float32Array(MAX_HOT_PARTICLES * H_STRIDE);
  private hotCursor = 0;
  private readonly hotPos = new Float32Array(MAX_HOT * 3);
  private readonly hotDir = new Float32Array(MAX_HOT * 4);
  private readonly hotTint = new Float32Array(MAX_HOT * 3);
  private readonly hotParams = new Float32Array(MAX_HOT * 4);
  private readonly hotPosAttr: THREE.InstancedBufferAttribute;
  private readonly hotDirAttr: THREE.InstancedBufferAttribute;
  private readonly hotTintAttr: THREE.InstancedBufferAttribute;
  private readonly hotParamsAttr: THREE.InstancedBufferAttribute;
  private readonly hotGeo: THREE.PlaneGeometry;
  private readonly hotMat: THREE.ShaderMaterial;
  private readonly hotMesh: THREE.InstancedMesh;

  // Round cel dust / debris puff pool
  private readonly dust = new Float32Array(MAX_DUST * D_STRIDE);
  private dustCursor = 0;
  private readonly dustGeo: THREE.IcosahedronGeometry;
  private readonly dustMat: THREE.MeshBasicMaterial;
  private readonly dustMesh: THREE.InstancedMesh;

  // Per-kart visual trackers (indexed by position in state.karts)
  private readonly kartPrevGrounded = new Uint8Array(MAX_FX_KARTS);
  private readonly kartAirTime = new Float32Array(MAX_FX_KARTS);
  private readonly kartSeen = new Uint8Array(MAX_FX_KARTS);
  private readonly flameKick = new Float32Array(MAX_FX_KARTS);
  private readonly flameTrick = new Float32Array(MAX_FX_KARTS);

  // Scratch kart frame (interpolated, visual yaw incl. drift slip) — no allocations
  private fkX = 0;
  private fkY = 0;
  private fkZ = 0;
  private fkFwdX = 0;
  private fkFwdZ = 0;
  private fkRightX = 0;
  private fkRightZ = 0;
  // Scratch ground tint output
  private era: EraId | null = null;
  private readonly tintRGB: [number, number, number] = [1, 1, 1];
  private tintR = 1;
  private tintG = 1;
  private tintB = 1;

  // World Pickups (InstancedMeshes): cel + ink prop kit, one draw call per prop type
  private readonly propMat: THREE.ShaderMaterial;
  private readonly itemEmblemTex: THREE.CanvasTexture;
  private readonly itemEmblemGeo: THREE.PlaneGeometry;
  private readonly itemEmblemMat: THREE.ShaderMaterial;
  private readonly itemEmblemMesh: THREE.InstancedMesh;
  private readonly itemBoxGeo: THREE.BufferGeometry;
  private readonly itemBoxMat: THREE.ShaderMaterial;
  private readonly itemBoxMesh: THREE.InstancedMesh;

  private readonly ringGeo: THREE.BufferGeometry;
  private readonly ringMesh: THREE.InstancedMesh;

  private readonly shroomGeo: THREE.BufferGeometry;
  private readonly shroomMesh: THREE.InstancedMesh;

  private readonly jewelGeo: THREE.BufferGeometry;
  private readonly jewelMesh: THREE.InstancedMesh;

  private readonly gateGeo: THREE.BufferGeometry;
  private readonly gateMesh: THREE.InstancedMesh;

  private readonly enemyGeo: THREE.BufferGeometry;
  private readonly enemyMesh: THREE.InstancedMesh;

  private readonly relicGeo: THREE.BufferGeometry;
  private readonly relicMesh: THREE.Mesh;

  // Battle balloons: glossy teardrops on swaying tether strings (spring-lagged per balloon)
  private readonly balloonGeo: THREE.BufferGeometry;
  private readonly balloonMesh: THREE.InstancedMesh;
  private readonly balloonLinePos = new Float32Array(MAX_FX_KARTS * BALLOONS_PER_KART * BALLOON_STRING_SEGS * 6);
  private readonly balloonLineAttr: THREE.BufferAttribute;
  private readonly balloonLineGeo: THREE.BufferGeometry;
  private readonly balloonLineMat: THREE.LineBasicMaterial;
  private readonly balloonLines: THREE.LineSegments;
  private readonly balloonPos = new Float32Array(MAX_FX_KARTS * BALLOONS_PER_KART * 3);
  private readonly balloonVel = new Float32Array(MAX_FX_KARTS * BALLOONS_PER_KART * 3);
  private readonly balloonLive = new Uint8Array(MAX_FX_KARTS * BALLOONS_PER_KART);
  private readonly balloonPrevHp = new Int8Array(MAX_FX_KARTS);
  private readonly balloonAxis = new THREE.Vector3();

  // Mission Boss visual
  private readonly bossGroup = new THREE.Group();
  private readonly bossCoreGeo: THREE.IcosahedronGeometry;
  private readonly bossCoreMat: THREE.MeshLambertMaterial;
  private readonly bossRingGeo: THREE.TorusGeometry;
  private readonly bossRingMat: THREE.MeshBasicMaterial;
  private readonly bossRingMesh: THREE.Mesh;
  private prevBossHp = -1;
  private bossFlashTimer = 0;

  // Projectiles: sculpted fruit (one InstancedMesh per kind) + energy orbs + shard cones
  private readonly projFruitGeos: THREE.BufferGeometry[] = [];
  private readonly projFruitMeshes: THREE.InstancedMesh[] = [];
  private readonly projFruitCounts = new Int32Array(FRUIT_KINDS);
  private readonly projOrbTex: THREE.CanvasTexture;
  private readonly projOrbGeo: THREE.SphereGeometry;
  private readonly projOrbMat: THREE.MeshLambertMaterial;
  private readonly projOrbMesh: THREE.InstancedMesh;

  private readonly projShardGeo: THREE.ConeGeometry;
  private readonly projShardMat: THREE.MeshBasicMaterial;
  private readonly projShardMesh: THREE.InstancedMesh;

  // Zero-allocation pickup state tracker (detects itemBox breaks, gate passes, jewels, enemies)
  private readonly prevPickupIds = new Int32Array(MAX_PICKUP_TRACK);
  private readonly prevPickupLive = new Uint8Array(MAX_PICKUP_TRACK);
  private pickupsSeeded = false;

  // Zero-allocation scratch helpers & frame-rate independent continuous emitter clock
  private readonly dummy = new THREE.Object3D();
  private readonly tmpCol = new THREE.Color();
  private lastProcessedTick = -1;
  private emitAccum = 0;
  /** Scratch: anchors of the kart last loaded by setKartFrame */
  private readonly fa = createResolvedFxAnchors();
  private anchorProvider: KartAnchorProvider | null = null;
  private slipProvider: ((kartId: number) => number) | null = null;
  private frameAlpha = 1;
  private rng = 0x9e3779b9;
  /** Pool offset of the hot particle spawned last (see delayLastHot) */
  private lastHotOffset = 0;
  /** Alternates which rear tyre leads each spark emission step */
  private sparkFlip = 0;

  constructor() {
    // 0. Pooled 3D Skidmarks & Boost Plasma Ribbons, restyled once into hard-stepped
    //    cel ribbons with an ink keyline (the pool's own material; it still disposes it)
    const skidMat = this.skidMarks.mesh.material as THREE.ShaderMaterial;
    if (
      !Array.isArray(skidMat) &&
      skidMat.isShaderMaterial &&
      skidMat.vertexShader.includes('aColorAlpha') &&
      skidMat.vertexShader.includes('aStyle')
    ) {
      skidMat.vertexShader = CEL_SKID_VERT;
      skidMat.fragmentShader = CEL_SKID_FRAG;
      skidMat.needsUpdate = true;
    }
    this.root.add(this.skidMarks.mesh);

    // 1. Particle pool (768 dynamic slots)
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 0.4,
        size: 0.2,
        stretch: 1,
        flatY: 1,
        gravity: 0,
        drag: 0,
        isPuff: false,
        spinSeed: 0,
        r: 1,
        g: 1,
        b: 1,
      });
    }
    this.particleGeo = new THREE.OctahedronGeometry(0.16, 0);
    this.particleMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    this.particleMesh = new THREE.InstancedMesh(this.particleGeo, this.particleMat, MAX_PARTICLES);
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particleMesh.count = 0;
    this.particleMesh.frustumCulled = false;
    this.root.add(this.particleMesh);

    // 2. Multi-mode shockwave pool (32 slots)
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      this.shockwaves.push({
        active: false,
        mode: 0,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: 0,
        tilt: 0,
        age: 0,
        maxAge: 0.45,
        startRadius: 0.6,
        maxRadius: 5,
        r: 1,
        g: 0.65,
        b: 0.1,
      });
    }
    this.shockwaveGeo = new THREE.TorusGeometry(1.0, 0.085, 8, 28);
    this.shockwaveGeo.rotateX(Math.PI / 2);
    this.shockwaveMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.56,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.shockwaveMesh = new THREE.InstancedMesh(
      this.shockwaveGeo,
      this.shockwaveMat,
      MAX_SHOCKWAVES
    );
    this.shockwaveMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shockwaveMesh.count = 0;
    this.shockwaveMesh.frustumCulled = false;
    this.root.add(this.shockwaveMesh);

    // 2b. Hot additive FX pool (sparks / starbursts / flashes / flame plumes) — one draw call
    this.hotGeo = new THREE.PlaneGeometry(2, 2);
    this.hotPosAttr = new THREE.InstancedBufferAttribute(this.hotPos, 3);
    this.hotDirAttr = new THREE.InstancedBufferAttribute(this.hotDir, 4);
    this.hotTintAttr = new THREE.InstancedBufferAttribute(this.hotTint, 3);
    this.hotParamsAttr = new THREE.InstancedBufferAttribute(this.hotParams, 4);
    this.hotPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.hotDirAttr.setUsage(THREE.DynamicDrawUsage);
    this.hotTintAttr.setUsage(THREE.DynamicDrawUsage);
    this.hotParamsAttr.setUsage(THREE.DynamicDrawUsage);
    this.hotGeo.setAttribute('iPos', this.hotPosAttr);
    this.hotGeo.setAttribute('iDir', this.hotDirAttr);
    this.hotGeo.setAttribute('iTint', this.hotTintAttr);
    this.hotGeo.setAttribute('iParams', this.hotParamsAttr);
    this.hotMat = new THREE.ShaderMaterial({
      vertexShader: HOT_VERTEX_SHADER,
      fragmentShader: HOT_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      // Premultiplied source-over. Alpha zero keeps the existing additive
      // flames/stars, while drift shards can draw an opaque ink edge in one pass.
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      side: THREE.DoubleSide,
    });
    this.hotMesh = new THREE.InstancedMesh(this.hotGeo, this.hotMat, MAX_HOT);
    this.hotMesh.count = 0;
    this.hotMesh.frustumCulled = false;
    this.hotMesh.renderOrder = 6;
    this.root.add(this.hotMesh);

    // 2c. Dust / debris pool: faceted round cel puffs (lit crown, mid band, shaded belly
    //     baked per face). Round clods of turf, sand and snow instead of tumbling cubes.
    this.dustGeo = new THREE.IcosahedronGeometry(0.58, 1);
    {
      const pos = this.dustGeo.attributes.position;
      const shade = new Float32Array(pos.count * 3);
      for (let f = 0; f + 2 < pos.count; f += 3) {
        const ny = (pos.getY(f) + pos.getY(f + 1) + pos.getY(f + 2)) / (3 * 0.58);
        // Vertex colours are linear; pre-linearize so the band contrast survives sRGB output
        const band = Math.pow(ny > 0.3 ? 1.0 : ny > -0.35 ? 0.82 : 0.6, 2.2);
        for (let v = f; v < f + 3; v++) {
          shade[v * 3] = band;
          shade[v * 3 + 1] = band;
          shade[v * 3 + 2] = band;
        }
      }
      this.dustGeo.setAttribute('color', new THREE.BufferAttribute(shade, 3));
    }
    this.dustMat = new THREE.MeshBasicMaterial({ color: '#ffffff', vertexColors: true });
    this.dustMesh = new THREE.InstancedMesh(this.dustGeo, this.dustMat, MAX_DUST);
    this.dustMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dustMesh.count = 0;
    this.dustMesh.frustumCulled = false;
    this.root.add(this.dustMesh);

    // 3. Item Cubes: a glowing '?' emblem floating inside a translucent iridescent shell
    this.propMat = createPropMaterial();
    const fogUniforms = (): { [name: string]: THREE.IUniform } => THREE.UniformsUtils.merge([THREE.UniformsLib.fog]);
    this.itemEmblemTex = createQuestionEmblemTexture();
    this.itemEmblemGeo = new THREE.PlaneGeometry(1.2, 1.2);
    this.itemEmblemMat = new THREE.ShaderMaterial({
      uniforms: fogUniforms(),
      vertexShader: EMBLEM_VERT,
      fragmentShader: EMBLEM_FRAG,
      transparent: true,
      depthWrite: false,
      fog: true,
    });
    this.itemEmblemMat.uniforms.uMap = { value: this.itemEmblemTex };
    this.itemEmblemMat.uniforms.uTime = { value: 0 };
    this.itemEmblemMesh = new THREE.InstancedMesh(this.itemEmblemGeo, this.itemEmblemMat, MAX_ITEM_BOXES);
    this.itemEmblemMesh.count = 0;
    this.itemEmblemMesh.frustumCulled = false;
    this.itemEmblemMesh.renderOrder = 3;
    this.root.add(this.itemEmblemMesh);

    this.itemBoxGeo = createRoundedCubeGeometry(0.775, 0.15);
    this.itemBoxMat = new THREE.ShaderMaterial({
      uniforms: fogUniforms(),
      vertexShader: CUBE_VERT,
      fragmentShader: CUBE_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      fog: true,
    });
    this.itemBoxMat.uniforms.uTime = { value: 0 };
    this.itemBoxMat.uniforms.uHalf = { value: 0.775 };
    this.itemBoxMesh = new THREE.InstancedMesh(this.itemBoxGeo, this.itemBoxMat, MAX_ITEM_BOXES);
    this.itemBoxMesh.count = 0;
    this.itemBoxMesh.frustumCulled = false;
    this.itemBoxMesh.renderOrder = 4;
    this.root.add(this.itemBoxMesh);

    const addProp = (geo: THREE.BufferGeometry, max: number, dynamic = false): THREE.InstancedMesh => {
      const mesh = new THREE.InstancedMesh(geo, this.propMat, max);
      if (dynamic) mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      // Pre-initialize instanceColor once so WebGL never recompiles shaders mid-race
      mesh.setColorAt(0, new THREE.Color(1, 1, 1));
      this.root.add(mesh);
      return mesh;
    };

    // 4. Spinning beveled Golden Rings
    this.ringGeo = createRingGeometry();
    this.ringMesh = addProp(this.ringGeo, MAX_RINGS);

    // 5. Golden Shrooms (flared spotted cap + tapered stem, one merged mesh)
    this.shroomGeo = createShroomGeometry();
    this.shroomMesh = addProp(this.shroomGeo, MAX_SHROOMS);

    // 6. Mission Jewels
    this.jewelGeo = createFacetGeometry(new THREE.OctahedronGeometry(0.85, 0), [0.26, 1.0, 0.92], [0.08, 0.8, 0.88], 0.045);
    this.jewelMesh = addProp(this.jewelGeo, MAX_JEWELS);

    // 7. Mission Gates / Drift Gates (white paint, tinted per instance)
    this.gateGeo = buildPropGeometry(
      [{ geo: new THREE.TorusGeometry(3.8, 0.34, 8, 24, Math.PI), paint: [1, 1, 1], gloss: 0.7 }],
      0.07
    );
    this.gateMesh = addProp(this.gateGeo, MAX_GATES);

    // 8. Mission Enemies
    this.enemyGeo = createFacetGeometry(new THREE.IcosahedronGeometry(1.1, 0), [0.95, 0.14, 0.3], [0.74, 0.06, 0.2], 0.055);
    this.enemyMesh = addProp(this.enemyGeo, MAX_ENEMIES);

    // 9. Battle Relic Pickup
    this.relicGeo = createFacetGeometry(new THREE.OctahedronGeometry(1.05, 0), [1.0, 0.9, 0.28], [1.0, 0.68, 0.08], 0.055);
    this.relicMesh = new THREE.Mesh(this.relicGeo, this.propMat);
    this.relicMesh.visible = false;
    this.root.add(this.relicMesh);

    // 9b. Battle balloons + tether strings
    this.balloonGeo = createBalloonGeometry();
    this.balloonMesh = addProp(this.balloonGeo, MAX_FX_KARTS * BALLOONS_PER_KART, true);
    if (this.balloonMesh.instanceColor) this.balloonMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.balloonLineAttr = new THREE.BufferAttribute(this.balloonLinePos, 3);
    this.balloonLineAttr.setUsage(THREE.DynamicDrawUsage);
    this.balloonLineGeo = new THREE.BufferGeometry();
    this.balloonLineGeo.setAttribute('position', this.balloonLineAttr);
    this.balloonLineGeo.setDrawRange(0, 0);
    this.balloonLineMat = new THREE.LineBasicMaterial({ color: CEL_INK_HEX });
    this.balloonLines = new THREE.LineSegments(this.balloonLineGeo, this.balloonLineMat);
    this.balloonLines.frustumCulled = false;
    this.balloonLines.visible = false;
    this.root.add(this.balloonLines);

    // 10. Boss Entity Visual
    this.bossCoreGeo = new THREE.IcosahedronGeometry(3.2, 1);
    this.bossCoreMat = new THREE.MeshLambertMaterial({
      color: '#ff2b55',
      emissive: new THREE.Color('#99002e'),
      emissiveIntensity: 0.75,
    });
    this.bossRingGeo = new THREE.TorusGeometry(4.6, 0.42, 8, 24);
    this.bossRingMat = new THREE.MeshBasicMaterial({ color: '#ffd542' });
    this.bossGroup.add(new THREE.Mesh(this.bossCoreGeo, this.bossCoreMat));
    this.bossRingMesh = new THREE.Mesh(this.bossRingGeo, this.bossRingMat);
    this.bossGroup.add(this.bossRingMesh);
    this.bossGroup.visible = false;
    this.root.add(this.bossGroup);

    // 11. 3D Projectiles (Pixel-striped Orbs + Shards)
    const projTexCanvas = document.createElement('canvas');
    projTexCanvas.width = 32;
    projTexCanvas.height = 16;
    const pCtx = projTexCanvas.getContext('2d');
    if (pCtx) {
      pCtx.fillStyle = '#ffffff';
      pCtx.fillRect(0, 0, 32, 16);
      pCtx.fillStyle = '#a4b0b8';
      for (let x = 0; x < 32; x += 4) {
        pCtx.fillRect(x, 0, 2, 16);
      }
      pCtx.fillStyle = '#ffffff';
      pCtx.fillRect(0, 3, 32, 2);
    }
    const projOrbTex = new THREE.CanvasTexture(projTexCanvas);
    projOrbTex.magFilter = THREE.NearestFilter;
    projOrbTex.minFilter = THREE.NearestFilter;
    projOrbTex.generateMipmaps = false;
    projOrbTex.needsUpdate = true;
    this.projOrbTex = projOrbTex;

    // Sculpted fruit projectiles, indexed by FRUIT_*
    this.projFruitGeos.push(
      createMelonGeometry(),
      createPineappleGeometry(),
      createCoconutGeometry(),
      createPumpkinGeometry(),
      createTomatoGeometry(),
      createGelatoGeometry()
    );
    for (const geo of this.projFruitGeos) this.projFruitMeshes.push(addProp(geo, MAX_PROJECTILES, true));

    this.projOrbGeo = new THREE.SphereGeometry(0.58, 10, 8);
    this.projOrbMat = new THREE.MeshLambertMaterial({ color: '#ffffff', map: projOrbTex });
    this.projOrbMesh = new THREE.InstancedMesh(this.projOrbGeo, this.projOrbMat, MAX_PROJECTILES);
    this.projOrbMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.projOrbMesh.count = 0;
    this.projOrbMesh.frustumCulled = false;
    this.root.add(this.projOrbMesh);

    this.projShardGeo = new THREE.ConeGeometry(0.55, 1.75, 5);
    this.projShardMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    this.projShardMesh = new THREE.InstancedMesh(
      this.projShardGeo,
      this.projShardMat,
      MAX_PROJECTILES
    );
    this.projShardMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.projShardMesh.count = 0;
    this.projShardMesh.frustumCulled = false;
    this.root.add(this.projShardMesh);

    // Pre-initialize instanceColor buffers once so WebGL never recompiles shaders mid-race
    const white = new THREE.Color(1, 1, 1);
    this.particleMesh.setColorAt(0, white);
    this.shockwaveMesh.setColorAt(0, white);
    this.dustMesh.setColorAt(0, white);
    if (this.dustMesh.instanceColor) this.dustMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.projOrbMesh.setColorAt(0, white);
    this.projShardMesh.setColorAt(0, white);
  }

  private rand(): number {
    let x = this.rng | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rng = x;
    return ((x >>> 0) % 10000) / 10000;
  }

  private findKartById(state: SimState, kartId: number): KartState | null {
    for (let i = 0; i < state.karts.length; i++) {
      if (state.karts[i].id === kartId) return state.karts[i];
    }
    return null;
  }

  private findLeadHumanKart(state: SimState): KartState | null {
    for (let i = 0; i < state.karts.length; i++) {
      const k = state.karts[i];
      if (k.isHuman && k.alive) return k;
    }
    return state.karts[0] ?? null;
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxAge: number,
    size: number,
    r: number,
    g: number,
    b: number,
    gravity = -9.5,
    stretch = 1,
    flatY = 1,
    drag = 0,
    isPuff = false
  ): void {
    const p = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
    p.active = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.age = 0;
    p.maxAge = maxAge;
    p.size = size;
    p.stretch = stretch;
    p.flatY = flatY;
    p.gravity = gravity;
    p.drag = drag;
    p.isPuff = isPuff;
    p.spinSeed = this.rand() * Math.PI * 2;
    p.r = r;
    p.g = g;
    p.b = b;
  }

  private spawnShockwave(
    x: number,
    y: number,
    z: number,
    maxRadius: number,
    r: number,
    g: number,
    b: number,
    maxAge = 0.42,
    mode: 0 | 1 | 2 = 0,
    yaw = 0,
    tilt = 0,
    vx = 0,
    vy = 0,
    vz = 0,
    startRadius = 0.55
  ): void {
    const sw = this.shockwaves[this.shockwaveCursor];
    this.shockwaveCursor = (this.shockwaveCursor + 1) % MAX_SHOCKWAVES;
    sw.active = true;
    sw.mode = mode;
    sw.x = x;
    sw.y = y;
    sw.z = z;
    sw.vx = vx;
    sw.vy = vy;
    sw.vz = vz;
    sw.yaw = yaw;
    sw.tilt = tilt;
    sw.age = 0;
    sw.maxAge = maxAge;
    sw.startRadius = startRadius;
    sw.maxRadius = maxRadius;
    sw.r = r;
    sw.g = g;
    sw.b = b;
  }

  /** Spawns one additive hot FX particle (streak / star / flash) into the ring-buffer pool. */
  private spawnHot(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    r: number,
    g: number,
    b: number,
    heat: number,
    shape: number,
    gravity = -14,
    drag = 0,
    streak = 0.045,
    grow = 0.4,
    spin = 0,
    refVx = 0,
    refVz = 0
  ): void {
    const o = this.hotCursor * H_STRIDE;
    this.hotCursor = (this.hotCursor + 1) % MAX_HOT_PARTICLES;
    this.lastHotOffset = o;
    const d = this.hot;
    d[o + H_X] = x;
    d[o + H_Y] = y;
    d[o + H_Z] = z;
    d[o + H_VX] = vx;
    d[o + H_VY] = vy;
    d[o + H_VZ] = vz;
    d[o + H_AGE] = 0;
    d[o + H_LIFE] = Math.max(0.02, life);
    d[o + H_SIZE] = size;
    d[o + H_GROW] = grow;
    d[o + H_STREAK] = streak;
    d[o + H_R] = r;
    d[o + H_G] = g;
    d[o + H_B] = b;
    d[o + H_HEAT] = heat;
    d[o + H_SHAPE] = shape;
    d[o + H_GRAV] = gravity;
    d[o + H_DRAG] = drag;
    d[o + H_SEED] = this.rand() * Math.PI * 2;
    d[o + H_SPIN] = spin;
    d[o + H_RVX] = refVx;
    d[o + H_RVZ] = refVz;
  }

  /**
   * Holds the hot particle spawned last off-screen for `sec` (it keeps coasting with its
   * velocity meanwhile), so one event can fire a staggered "ba-ba-bam" of pops.
   */
  private delayLastHot(sec: number): void {
    this.hot[this.lastHotOffset + H_AGE] = -Math.max(0, sec);
  }

  /**
   * Inked comic impact starburst (HOT_BURST): pops in solid, eases out to `grow` x its
   * size and hollows into a spiky ring. Coasts at (vx, vy, vz) so it stays on its kart.
   */
  private spawnImpactBurst(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    grow: number,
    r: number,
    g: number,
    b: number,
    spin: number,
    delay = 0
  ): void {
    this.spawnHot(x, y, z, vx, vy, vz, life, size, r, g, b, 1, HOT_BURST, 0, 0, 0, grow, spin);
    if (delay > 0) this.delayLastHot(delay);
  }

  /** Spawns one round cel dust / debris puff. `floorY` stops it sinking into the ground. */
  private spawnDust(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    r: number,
    g: number,
    b: number,
    gravity: number,
    drag: number,
    floorY: number
  ): void {
    const o = this.dustCursor * D_STRIDE;
    this.dustCursor = (this.dustCursor + 1) % MAX_DUST;
    const d = this.dust;
    d[o + D_X] = x;
    d[o + D_Y] = y;
    d[o + D_Z] = z;
    d[o + D_VX] = vx;
    d[o + D_VY] = vy;
    d[o + D_VZ] = vz;
    d[o + D_AGE] = 0;
    d[o + D_LIFE] = Math.max(0.02, life);
    d[o + D_SIZE] = size;
    d[o + D_R] = r;
    d[o + D_G] = g;
    d[o + D_B] = b;
    d[o + D_GRAV] = gravity;
    d[o + D_DRAG] = drag;
    d[o + D_ROT] = this.rand() * Math.PI * 2;
    d[o + D_TUMBLE] = (this.rand() - 0.5) * 10;
    d[o + D_FLOOR] = floorY;
  }

  private findKartIndexById(state: SimState, kartId: number): number {
    for (let i = 0; i < state.karts.length; i++) {
      if (state.karts[i].id === kartId) return i;
    }
    return -1;
  }

  /**
   * Loads the interpolated kart frame (position + visual yaw incl. drift slip angle)
   * into scratch fields so emitters stick exactly to the rendered sprite.
   */
  private setKartFrame(k: KartState, alpha: number): void {
    this.fkX = k.prevX + (k.x - k.prevX) * alpha;
    this.fkY = k.prevY + (k.y - k.prevY) * alpha;
    this.fkZ = k.prevZ + (k.z - k.prevZ) * alpha;
    let dYaw = k.yaw - k.prevYaw;
    if (dYaw > Math.PI) dYaw -= Math.PI * 2;
    else if (dYaw < -Math.PI) dYaw += Math.PI * 2;
    // 3D rigs are drawn with their own (snappier, deeper) power-slide slip: follow it so the
    // rear-tyre and exhaust anchors stay on the slid-out tail
    const slip = this.slipProvider ? this.slipProvider(k.id) : Number.NaN;
    const yaw = k.prevYaw + dYaw * alpha + (Number.isFinite(slip) ? slip : k.driftAngleOffset);
    this.fkFwdX = Math.sin(yaw);
    this.fkFwdZ = Math.cos(yaw);
    this.fkRightX = -this.fkFwdZ;
    this.fkRightZ = this.fkFwdX;
    resolveFxAnchors(this.anchorProvider ? this.anchorProvider(k.id) : null, this.fa);
  }

  /**
   * Installs (3D Arcade) or clears (2D Retro: legacy anchors) the per-kart anchor
   * look-up used by exhaust flames, embers, drift sparks, kick-up and skid marks.
   */
  setKartAnchorProvider(provider: KartAnchorProvider | null): void {
    this.anchorProvider = provider;
    this.skidMarks.setAnchorProvider(provider);
  }

  /**
   * Installs (3D Arcade) or clears (2D Retro: sim `driftAngleOffset`) the look-up for the yaw
   * slip each kart is drawn with; it returns NaN for karts without a 3D rig.
   */
  setKartSlipProvider(provider: ((kartId: number) => number) | null): void {
    this.slipProvider = provider;
  }

  /** Writes an era + surface tinted dust colour (with per-chunk variation) into tintR/G/B. */
  private groundTint(gt: number): void {
    const c = dustTintForSurface(this.era, gt, this.rand(), this.tintRGB);
    this.tintR = c[0];
    this.tintG = c[1];
    this.tintB = c[2];
  }

  /**
   * Active visual era (set with the world theme). It only steers dust / landing-ring
   * tints: VR neon roads lift indigo mist instead of sand-coloured puffs.
   */
  setEra(era: EraId | null): void {
    this.era = era;
  }

  /** Crisp ring of chunky dust blocks when a kart touches down after a hop / jump. */
  private emitLandingPuff(k: KartState, airTime: number): void {
    const gt = k.groundType;
    if (gt === GroundType.Water || gt === GroundType.ShallowWater) {
      this.emitWaterSplashRing(this.fkX, this.fkY, this.fkZ, 10 + Math.min(12, Math.round(airTime * 16)));
      return;
    }
    // A short drift hop lands directly in the chase sightline. Use the
    // wheel emitters here too so a dust puff never obscures the charge.
    if (k.driftState !== 'none' && airTime < .45) {
      this.emitDriftSparks(k);
      return;
    }
    const big = Math.min(1, airTime / 0.9);
    const count = 6 + Math.round(big * 14);
    const floorY = this.fkY + 0.02;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (this.rand() - 0.5) * 0.4;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const spd = 2.6 + big * 3.2 + this.rand() * 1.6;
      this.groundTint(gt);
      this.spawnDust(
        this.fkX + ca * 0.75,
        floorY + 0.1,
        this.fkZ + sa * 0.75,
        ca * spd,
        0.8 + this.rand() * (1.2 + big * 1.8),
        sa * spd,
        0.32 + this.rand() * 0.2 + big * 0.18,
        0.085 + this.rand() * 0.065 + big * 0.14,
        this.tintR,
        this.tintG,
        this.tintB,
        -7.5,
        3.2,
        floorY
      );
    }
    if (airTime > 0.45) {
      // Landing ring in the surface's own dust colour (indigo on VR neon roads, never beige)
      const vr = this.era === 'vr';
      this.spawnShockwave(
        this.fkX,
        this.fkY + 0.08,
        this.fkZ,
        1.6 + big * 1.6,
        vr ? 0.3 : 0.85,
        vr ? 0.42 : 0.82,
        vr ? 0.86 : 0.74,
        0.22,
        0,
        0,
        0,
        0,
        0,
        0,
        0.5
      );
    }
  }

  private emitWaterSplashRing(x: number, y: number, z: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2;
      const spd = 2.5 + this.rand() * 3;
      const foam = i % 2 === 0;
      this.spawnParticle(
        x + Math.cos(ang) * 0.6,
        y + 0.15,
        z + Math.sin(ang) * 0.6,
        Math.cos(ang) * spd,
        3.8 + this.rand() * 3.5,
        Math.sin(ang) * spd,
        0.34 + this.rand() * 0.16,
        0.6,
        foam ? 0.9 : 0.26,
        foam ? 0.98 : 0.8,
        1.0,
        -16.5,
        1.45
      );
    }
  }

  /**
   * Rear-tyre spark cone: razor needles thrown back, up and to the outside of the turn from
   * both rear contact patches. They keep most of the kart's speed, so the cone stays
   * anchored to the tyres instead of smearing down the road, and every drift stage has its
   * own unmistakable paint (see DRIFT_SPARK_RGB) plus a wisp of tyre smoke. The attached
   * per-frame cone in writeDriftCones carries the same ladder.
   */
  private emitDriftSparks(k: KartState): void {
    const tier = Math.max(0, Math.min(3, k.driftTier | 0));
    const c0 = DRIFT_SPARK_RGB[tier];
    const c1 = DRIFT_SPARK_ALT_RGB[tier];
    const outSign = k.driftState === 'left' ? 1 : -1; // spray to the outside of the turn
    const count = 2 + tier;
    const size = DRIFT_SPARK_SIZES[tier];
    // Trailing edge of the contact patch: sparks leave the tyre instead of starting inside it
    const rearZ = this.fa.rearZ - DRIFT_SPARK_TRAIL_M;
    this.sparkFlip ^= 1;
    for (let s = 0; s < count; s++) {
      const side = (s + this.sparkFlip) % 2 === 0 ? -1 : 1;
      const wx = this.fkX + this.fkRightX * this.fa.rearX * side + this.fkFwdX * rearZ;
      const wy = this.fkY + this.fa.rearY + 0.03;
      const wz = this.fkZ + this.fkRightZ * this.fa.rearX * side + this.fkFwdZ * rearZ;
      const c = this.rand() < 0.38 ? c1 : c0;
      const back = 4.5 + this.rand() * 5.5 + tier * 0.9;
      const lat = outSign * (0.8 + this.rand() * 2.6) + side * this.rand() * 1.1;
      this.spawnHot(
        wx,
        wy,
        wz,
        k.vx * 0.82 - this.fkFwdX * back + this.fkRightX * lat,
        1.1 + this.rand() * (2.7 + tier * 0.6),
        k.vz * 0.82 - this.fkFwdZ * back + this.fkRightZ * lat,
        0.09 + this.rand() * 0.08 + tier * 0.012,
        size.needleHalfWidth * (0.85 + this.rand() * 0.3),
        c[0],
        c[1],
        c[2],
        1.0,
        HOT_DRIFT,
        -11,
        1.2,
        size.thrownMaxLength / DRIFT_THROWN_FULL_SPEED,
        0.6,
        0,
        k.vx,
        k.vz
      );
    }
    // Wispy tyre smoke curling off one rear tyre: pale, a breath of the stage colour
    if (this.rand() < 0.3) {
      const side = this.rand() > 0.5 ? 1 : -1;
      const g = 0.8 + this.rand() * 0.14;
      this.spawnHot(
        this.fkX + this.fkRightX * this.fa.rearX * side + this.fkFwdX * (this.fa.rearZ - 0.18),
        this.fkY + this.fa.rearY + 0.12,
        this.fkZ + this.fkRightZ * this.fa.rearX * side + this.fkFwdZ * (this.fa.rearZ - 0.18),
        k.vx * 0.32 + this.fkRightX * outSign * 0.9,
        0.5 + this.rand() * 0.6,
        k.vz * 0.32 + this.fkRightZ * outSign * 0.9,
        0.4 + this.rand() * 0.22,
        0.15 + this.rand() * 0.08,
        g + (c0[0] - g) * 0.14,
        g + (c0[1] - g) * 0.14,
        Math.min(1, g + 0.06 + (c0[2] - g) * 0.14),
        0,
        HOT_SMOKE,
        0.7,
        1.7,
        0,
        3.3,
        (this.rand() - 0.5) * 2.4
      );
    }
  }

  /**
   * Tier-up pop at both rear tyres: a tight flash, one sparkle and a fan of needles in the
   * new stage colour, thrown back and up. Nothing here is larger than the kart.
   */
  private emitDriftTierUpBurst(k: KartState, tier: 1 | 2 | 3): void {
    const c0 = DRIFT_SPARK_RGB[tier];
    const c1 = DRIFT_SPARK_ALT_RGB[tier];
    const fan = 8 + tier * 3;
    const size = DRIFT_SPARK_SIZES[tier];
    const rearZ = this.fa.rearZ - DRIFT_SPARK_TRAIL_M;
    // The flat flash rests on the road at full growth (never sunk into it, never tyre-sized)
    const lift = Math.max(0.08, size.popFlashRadius * DRIFT_POP_FLASH_GROW - 0.02);
    for (let side = -1; side <= 1; side += 2) {
      const wx = this.fkX + this.fkRightX * this.fa.rearX * side + this.fkFwdX * rearZ;
      const wy = this.fkY + this.fa.rearY + lift;
      const wz = this.fkZ + this.fkRightZ * this.fa.rearX * side + this.fkFwdZ * rearZ;
      this.spawnHot(wx, wy, wz, k.vx, 0, k.vz, 0.13 + tier * 0.015, size.popFlashRadius, c0[0], c0[1], c0[2], 1, HOT_FLASH, 0, 0, 0, DRIFT_POP_FLASH_GROW);
      this.spawnHot(wx, wy + 0.06, wz, k.vx, 0.6, k.vz, 0.2 + tier * 0.02, size.popStarRadius, c1[0], c1[1], c1[2], 1, HOT_STAR, 0, 0, 0, 0.5, side * 7);
      for (let s = 0; s < fan; s++) {
        // Half-disc fan behind the tyre (never forward into the bodywork)
        const ang = (s / (fan - 1) - 0.5) * Math.PI * 1.1 + (this.rand() - 0.5) * 0.2;
        const spd = 6 + this.rand() * (4 + tier * 1.5);
        const lat = Math.sin(ang) * spd;
        const back = Math.cos(ang) * spd;
        const c = s % 3 === 2 ? c1 : c0;
        this.spawnHot(
          wx,
          wy,
          wz,
          k.vx * 0.86 - this.fkFwdX * back + this.fkRightX * lat,
          2.2 + this.rand() * (3 + tier),
          k.vz * 0.86 - this.fkFwdZ * back + this.fkRightZ * lat,
          0.16 + this.rand() * 0.1 + tier * 0.02,
          size.needleHalfWidth * 1.15,
          c[0],
          c[1],
          c[2],
          1,
          HOT_DRIFT,
          -12,
          1.5,
          size.thrownMaxLength / DRIFT_THROWN_FULL_SPEED,
          0.5,
          0,
          k.vx,
          k.vz
        );
      }
    }
  }

  /** Short burst of hot flame streaks + nozzle flashes from every exhaust (pipe axis aware). */
  private emitExhaustBurst(k: KartState, count: number, r: number, g: number, b: number): void {
    const fa = this.fa;
    // Stacks that point up (chimneys) throw embers skyward; legacy pipes stay level
    const up = Math.max(0, fa.dirU - 0.03);
    for (let p = 0; p < fa.count; p++) {
      const side = exhaustSideSign(fa.count, p);
      const ex = this.fkX + this.fkRightX * fa.exX * side + this.fkFwdX * fa.exZ;
      const ey = this.fkY + fa.exY;
      const ez = this.fkZ + this.fkRightZ * fa.exX * side + this.fkFwdZ * fa.exZ;
      const hx = this.fkRightX * fa.dirR * side + this.fkFwdX * fa.dirF;
      const hz = this.fkRightZ * fa.dirR * side + this.fkFwdZ * fa.dirF;
      this.spawnHot(ex, ey, ez, k.vx * 0.9, 0, k.vz * 0.9, 0.11, 0.26 * fa.plumeWidth, r, g, b, 1, HOT_FLASH, 0, 0, 0, 1.6);
      for (let e = 0; e < count; e++) {
        const back = 9 + this.rand() * 10;
        const spread = (this.rand() - 0.5) * 2.6;
        const hotCore = this.rand() > 0.55;
        this.spawnHot(
          ex,
          ey + (this.rand() - 0.5) * 0.12,
          ez,
          k.vx * 0.5 + hx * back + this.fkRightX * spread,
          0.4 + this.rand() * 1.6 + up * back,
          k.vz * 0.5 + hz * back + this.fkRightZ * spread,
          0.16 + this.rand() * 0.14,
          0.04 + this.rand() * 0.025,
          hotCore ? 1.0 : r,
          hotCore ? 0.94 : g,
          hotCore ? 0.7 : b,
          1,
          HOT_STREAK,
          -2,
          2.6,
          0.05,
          0.4,
          0,
          k.vx,
          k.vz
        );
      }
    }
  }

  /** Weapon explosion: flash cores, crisp shock rings, hot debris streaks, debris puffs & smoke. */
  private emitExplosionBurst(x: number, y: number, z: number, radius: number): void {
    const rad = Math.max(4.5, radius);
    const cy = y + 0.8;
    // Flash cores
    this.spawnHot(x, cy, z, 0, 0, 0, 0.16, rad * 0.42, 1.0, 0.82, 0.3, 1, HOT_FLASH, 0, 0, 0, 1.7);
    this.spawnHot(x, cy + 0.2, z, 0, 1.2, 0, 0.3, rad * 0.55, 1.0, 0.34, 0.06, 0.35, HOT_FLASH, 0, 0, 0, 1.35);
    // Shock rings (crisp white leading ring + orange ground blast + tilted ring)
    this.spawnShockwave(x, y + 0.3, z, rad * 1.05, 1.0, 0.95, 0.8, 0.24, 0, 0, 0, 0, 0, 0, 0.8);
    this.spawnShockwave(x, y + 0.4, z, rad, 1.0, 0.52, 0.08, 0.46);
    this.spawnShockwave(x, y + 1.0, z, rad * 0.8, 1.0, 0.3, 0.12, 0.36, 1, this.rand() * Math.PI, 0.55);
    // Hot debris streaks
    for (let p = 0; p < 30; p++) {
      const ang = this.rand() * Math.PI * 2;
      const spd = 7 + this.rand() * 14;
      const pick = p % 3;
      this.spawnHot(
        x,
        cy,
        z,
        Math.cos(ang) * spd,
        4 + this.rand() * 9,
        Math.sin(ang) * spd,
        0.32 + this.rand() * 0.3,
        0.1 + this.rand() * 0.07,
        1.0,
        pick === 0 ? 0.86 : pick === 1 ? 0.5 : 0.22,
        pick === 0 ? 0.3 : 0.08,
        1,
        HOT_STREAK,
        -16,
        1.0,
        0.04
      );
    }
    for (let s = 0; s < 6; s++) {
      this.spawnHot(
        x + (this.rand() - 0.5) * rad * 0.6,
        cy + this.rand() * 1.4,
        z + (this.rand() - 0.5) * rad * 0.6,
        0,
        1.5,
        0,
        0.2 + this.rand() * 0.12,
        0.4 + this.rand() * 0.25,
        1.0,
        0.78,
        0.2,
        1,
        HOT_STAR,
        -1,
        0,
        0,
        0.4,
        (this.rand() - 0.5) * 8
      );
    }
    // Debris puffs (charred + glowing chunks)
    for (let c = 0; c < 12; c++) {
      const ang = this.rand() * Math.PI * 2;
      const spd = 4 + this.rand() * 7;
      const glow = c % 3 === 0;
      this.spawnDust(
        x,
        cy,
        z,
        Math.cos(ang) * spd,
        5 + this.rand() * 6,
        Math.sin(ang) * spd,
        0.6 + this.rand() * 0.4,
        0.2 + this.rand() * 0.18,
        glow ? 1.0 : 0.26,
        glow ? 0.46 : 0.2,
        glow ? 0.1 : 0.18,
        -20,
        0.6,
        y + 0.05
      );
    }
    // Rising chunky smoke
    for (let c = 0; c < 8; c++) {
      const ang = this.rand() * Math.PI * 2;
      const spd = 1.5 + this.rand() * 2.5;
      const g = 0.3 + this.rand() * 0.16;
      this.spawnDust(
        x + Math.cos(ang) * 0.8,
        y + 0.6 + this.rand() * 0.8,
        z + Math.sin(ang) * 0.8,
        Math.cos(ang) * spd,
        1.5 + this.rand() * 1.5,
        Math.sin(ang) * spd,
        0.7 + this.rand() * 0.35,
        0.5 + this.rand() * 0.35,
        g,
        g * 0.95,
        g * 0.92,
        1.2,
        1.8,
        y
      );
    }
  }

  /** Item impact burst tinted by weapon kind. */
  private emitItemHitBurst(x: number, y: number, z: number, kind: string): void {
    let r = 1.0;
    let g = 0.3;
    let b = 0.5;
    switch (kind) {
      case 'greenMelon':
      case 'tripleMelon':
        r = 0.3;
        g = 1.0;
        b = 0.4;
        break;
      case 'pineapple':
      case 'pumpking':
        r = 1.0;
        g = 0.6;
        b = 0.1;
        break;
      case 'tomato':
        r = 1.0;
        g = 0.16;
        b = 0.14;
        break;
      case 'gelato':
        r = 1.0;
        g = 0.5;
        b = 0.82;
        break;
      case 'loconut':
        r = 1.0;
        g = 0.72;
        b = 0.36;
        break;
      case 'shockwave':
        r = 0.3;
        g = 0.92;
        b = 1.0;
        break;
      default:
        break;
    }
    const cy = y + 0.8;
    this.spawnHot(x, cy, z, 0, 0, 0, 0.14, 1.5, r, g, b, 1, HOT_FLASH, 0, 0, 0, 1.6);
    this.spawnShockwave(x, y + 0.6, z, 3.2, r, g, b, 0.3);
    this.spawnShockwave(x, cy, z, 2.4, 1.0, 0.96, 0.9, 0.2, 2, 0, 0, 0, 2.5, 0, 0.5);
    for (let s = 0; s < 18; s++) {
      const ang = this.rand() * Math.PI * 2;
      const spd = 5 + this.rand() * 8;
      const white = s % 3 === 0;
      this.spawnHot(
        x,
        cy,
        z,
        Math.cos(ang) * spd,
        3 + this.rand() * 5,
        Math.sin(ang) * spd,
        0.24 + this.rand() * 0.18,
        0.08 + this.rand() * 0.05,
        white ? 1.0 : r,
        white ? 0.95 : g,
        white ? 0.8 : b,
        1,
        HOT_STREAK,
        -15,
        1.2,
        0.045
      );
    }
    for (let s = 0; s < 3; s++) {
      this.spawnHot(
        x + (this.rand() - 0.5) * 1.4,
        cy + this.rand() * 0.8,
        z + (this.rand() - 0.5) * 1.4,
        0,
        1,
        0,
        0.16 + this.rand() * 0.08,
        0.36,
        r,
        g,
        b,
        1,
        HOT_STAR,
        0,
        0,
        0,
        0.4,
        (this.rand() - 0.5) * 10
      );
    }
    for (let c = 0; c < 6; c++) {
      const ang = this.rand() * Math.PI * 2;
      const spd = 3 + this.rand() * 5;
      this.spawnDust(
        x,
        cy,
        z,
        Math.cos(ang) * spd,
        4 + this.rand() * 4,
        Math.sin(ang) * spd,
        0.5 + this.rand() * 0.3,
        0.16 + this.rand() * 0.1,
        r * 0.8,
        g * 0.8,
        b * 0.8,
        -18,
        0.5,
        y + 0.05
      );
    }
  }

  /** Crisp shield-block spark ring: evenly spaced cyan streaks fanning out & stopping. */
  private emitShieldBlockRing(x: number, y: number, z: number): void {
    const cy = y + 0.95;
    this.spawnHot(x, cy, z, 0, 0, 0, 0.12, 1.1, 0.35, 0.95, 1.0, 1, HOT_FLASH, 0, 0, 0, 1.8);
    this.spawnShockwave(x, y + 0.8, z, 3.8, 0.25, 0.94, 1.0, 0.32);
    this.spawnShockwave(x, cy, z, 2.6, 0.7, 1.0, 1.0, 0.24, 1, this.rand() * Math.PI, 0.0, 0, 0, 0, 0.9);
    const n = 24;
    for (let s = 0; s < n; s++) {
      const ang = (s / n) * Math.PI * 2;
      const spd = 9 + (s % 2) * 2.5;
      this.spawnHot(
        x + Math.cos(ang) * 0.9,
        cy + (s % 2 === 0 ? 0.12 : -0.12),
        z + Math.sin(ang) * 0.9,
        Math.cos(ang) * spd,
        0,
        Math.sin(ang) * spd,
        0.22,
        0.075,
        s % 4 === 0 ? 1.0 : 0.3,
        s % 4 === 0 ? 1.0 : 0.94,
        1.0,
        1,
        HOT_STREAK,
        0,
        7.5,
        0.05,
        0.5
      );
    }
    for (let s = 0; s < 6; s++) {
      const ang = (s / 6) * Math.PI * 2 + 0.26;
      this.spawnHot(
        x + Math.cos(ang) * 1.6,
        cy,
        z + Math.sin(ang) * 1.6,
        Math.cos(ang) * 1.5,
        0.5,
        Math.sin(ang) * 1.5,
        0.18,
        0.3,
        0.45,
        0.96,
        1.0,
        1,
        HOT_STAR,
        0,
        2,
        0,
        0.4,
        6
      );
    }
  }

  /**
   * Boost / Mini-Turbo kick. Deliberately small and behind the kart: a thin flat rim pulse on
   * the ground that rides with the kart, a few speed-streak needles down both flanks and the
   * exhaust plasma burst (the attached plumes in writeFlamePlumes do the rest). There is no
   * expanding ring or shell here: anything left standing in the world is flown through by
   * the chase camera 7 m behind, which is what used to fill the screen with a cyan dome.
   */
  private emitBoostSonicAndAfterburners(
    k: KartState,
    r: number,
    g: number,
    b: number,
    ringRadius: number,
    doubleRing: boolean,
    emberCount: number
  ): void {
    this.setKartFrame(k, this.frameAlpha);
    const fa = this.fa;
    const ax = this.fkX + this.fkFwdX * fa.rearZ * 0.6;
    const az = this.fkZ + this.fkFwdZ * fa.rearZ * 0.6;

    // Clean rim pulse: tyre-height, kart-sized, gone in a fifth of a second
    const rim = Math.min(1.85, 0.95 + ringRadius * 0.2);
    this.spawnShockwave(ax, this.fkY + 0.09, az, rim, r, g, b, 0.2, 0, 0, 0, k.vx, 0, k.vz, 0.5);
    if (doubleRing) {
      this.spawnShockwave(ax, this.fkY + 0.11, az, rim * 0.66, 1.0, 0.97, 0.88, 0.15, 0, 0, 0, k.vx, 0, k.vz, 0.35);
    }

    // Speed-streak flashes: thin needles rushing back past both flanks, low and behind the axle
    const streaks = Math.min(10, 3 + Math.floor(emberCount / 3));
    for (let s = 0; s < streaks; s++) {
      const side = s % 2 === 0 ? -1 : 1;
      // Clear of the tyre's outer face and from the axle back, hugging the road: a needle born
      // inside the tyre (or seen end-on at 2-3x this width) read as a flat white diamond shard
      const lat = side * (fa.rearX + BOOST_STREAK_FLANK_CLEARANCE_M + this.rand() * 0.4);
      const along = fa.rearZ - this.rand() * 0.7;
      const white = s % 3 === 0;
      this.spawnHot(
        this.fkX + this.fkRightX * lat + this.fkFwdX * along,
        this.fkY + 0.1 + this.rand() * 0.3,
        this.fkZ + this.fkRightZ * lat + this.fkFwdZ * along,
        k.vx * 0.5 - this.fkFwdX * (3 + this.rand() * 4),
        0.2 + this.rand() * 0.5,
        k.vz * 0.5 - this.fkFwdZ * (3 + this.rand() * 4),
        0.14 + this.rand() * 0.1,
        BOOST_STREAK_HALF_WIDTH[0] + this.rand() * (BOOST_STREAK_HALF_WIDTH[1] - BOOST_STREAK_HALF_WIDTH[0]),
        white ? 1.0 : r,
        white ? 0.98 : g,
        white ? 0.92 : b,
        1,
        HOT_DRIFT,
        0,
        0.6,
        0.05,
        0.7,
        0,
        k.vx,
        k.vz
      );
    }

    // Twin hot afterburner streak bursts + nozzle flashes from the exhaust pipes
    this.emitExhaustBurst(k, Math.max(2, Math.floor(emberCount / 2)), r, g, b);
  }

  /**
   * Fires a vibrant fluttering neon/rainbow confetti fountain!
   */
  private emitConfettiBurst(
    x: number,
    y: number,
    z: number,
    count: number,
    upSpeedMin: number,
    upSpeedMax: number,
    horizSpeed: number,
    maxAgeBase: number
  ): void {
    for (let i = 0; i < count; i++) {
      const c = RAINBOW_RGB[i % RAINBOW_RGB.length];
      const ang = this.rand() * Math.PI * 2;
      const spd = (0.35 + this.rand() * 0.65) * horizSpeed;
      this.spawnParticle(
        x + (this.rand() - 0.5) * 0.8,
        y + this.rand() * 0.5,
        z + (this.rand() - 0.5) * 0.8,
        Math.cos(ang) * spd,
        upSpeedMin + this.rand() * (upSpeedMax - upSpeedMin),
        Math.sin(ang) * spd,
        maxAgeBase + this.rand() * 0.55,
        0.95 + this.rand() * 0.5,
        c[0],
        c[1],
        c[2],
        -4.2,
        1.15,
        0.24,
        2.1
      );
    }
  }

  /**
   * Rainbow cube-shard shatter when an Item Box breaks (`active true -> false`)!
   */
  private emitItemBoxShatter(x: number, y: number, z: number): void {
    this.spawnShockwave(x, y, z, 2.5, 1.0, 0.92, 0.55, 0.24, 0, 0, 0, 0, 0, 0, 0.45);
    for (let i = 0; i < 22; i++) {
      const c = RAINBOW_RGB[i % RAINBOW_RGB.length];
      const ang = this.rand() * Math.PI * 2;
      const spd = 3.5 + this.rand() * 7.5;
      this.spawnParticle(
        x + (this.rand() - 0.5) * 0.9,
        y + (this.rand() - 0.5) * 0.9,
        z + (this.rand() - 0.5) * 0.9,
        Math.cos(ang) * spd,
        3.2 + this.rand() * 5.8,
        Math.sin(ang) * spd,
        0.38 + this.rand() * 0.26,
        1.05 + this.rand() * 0.45,
        c[0],
        c[1],
        c[2],
        -13.5,
        1.0,
        0.85,
        0.6
      );
    }
  }

  reset(): void {
    for (let i = 0; i < MAX_PARTICLES; i++) this.particles[i].active = false;
    for (let i = 0; i < MAX_SHOCKWAVES; i++) this.shockwaves[i].active = false;
    this.particleMesh.count = 0;
    this.shockwaveMesh.count = 0;
    for (let i = 0; i < MAX_HOT_PARTICLES; i++) this.hot[i * H_STRIDE + H_LIFE] = 0;
    for (let i = 0; i < MAX_DUST; i++) this.dust[i * D_STRIDE + D_LIFE] = 0;
    this.hotMesh.count = 0;
    this.dustMesh.count = 0;
    this.kartPrevGrounded.fill(1);
    this.kartAirTime.fill(0);
    this.kartSeen.fill(0);
    this.flameKick.fill(0);
    this.flameTrick.fill(0);
    this.skidMarks.reset();
    this.lastProcessedTick = -1;
    this.emitAccum = 0;
    this.balloonLive.fill(0);
    this.balloonPrevHp.fill(0);
    this.balloonMesh.count = 0;
    this.balloonLines.visible = false;
    this.pickupsSeeded = false;
    this.prevPickupIds.fill(-1);
    this.prevPickupLive.fill(0);
    this.prevBossHp = -1;
    this.bossFlashTimer = 0;
    this.bossCoreMat.color.set('#ff2b55');
    this.bossCoreMat.emissive.set('#99002e');
    this.bossCoreMat.emissiveIntensity = 0.75;
    this.bossGroup.scale.setScalar(1);
    this.bossGroup.visible = false;
  }

  update(state: SimState, dt: number, interpAlpha: number, timeSec: number): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const alpha = Math.max(0, Math.min(1, interpAlpha));
    this.frameAlpha = alpha;

    // Update road-hugging skidmarks & boost plasma ribbons
    this.skidMarks.update(state, safeDt, timeSec);

    // Rate-normalize continuous VFX emission to 60Hz so 30/60/90/120 FPS all emit equal density
    this.emitAccum += safeDt;
    const emitSteps = Math.min(3, Math.floor(this.emitAccum * 60));
    if (emitSteps > 0) {
      this.emitAccum -= emitSteps / 60;
      if (this.emitAccum > 0.05) this.emitAccum = 0;
    }

    // 0. Per-frame kart trackers: landing puffs & flame kick envelopes (frame-rate independent decay)
    const kickDecay = Math.exp(-safeDt * 5.5);
    const trickDecay = Math.exp(-safeDt * 3.2);
    for (let i = 0; i < state.karts.length && i < MAX_FX_KARTS; i++) {
      const k = state.karts[i];
      this.flameKick[i] *= kickDecay;
      this.flameTrick[i] *= trickDecay;
      const live = k.alive && !k.battleEliminated && k.respawnTimer <= 0;
      if (!live || this.kartSeen[i] === 0) {
        this.kartSeen[i] = live ? 1 : 0;
        this.kartPrevGrounded[i] = k.grounded ? 1 : 0;
        this.kartAirTime[i] = 0;
        continue;
      }
      if (!k.grounded) {
        this.kartAirTime[i] = Math.min(3, this.kartAirTime[i] + safeDt);
      } else {
        if (this.kartPrevGrounded[i] === 0 && this.kartAirTime[i] > 0.1) {
          this.setKartFrame(k, alpha);
          this.emitLandingPuff(k, this.kartAirTime[i]);
        }
        this.kartAirTime[i] = 0;
      }
      this.kartPrevGrounded[i] = k.grounded ? 1 : 0;
    }

    // 1. Emit continuous kart VFX (drift sparks, turbo embers, golden sparkles,
    //    slipstream windcones, and terrain-aware dust/sand/snow/water splashes!)
    for (let step = 0; step < emitSteps; step++) {
      for (let i = 0; i < state.karts.length; i++) {
        const k = state.karts[i];
        if (!k.alive || k.battleEliminated || k.respawnTimer > 0) continue;

        this.setKartFrame(k, alpha);
        const fwdX = this.fkFwdX;
        const fwdZ = this.fkFwdZ;
        const rightX = this.fkRightX;
        const rightZ = this.fkRightZ;
        const absSpd = Math.abs(k.forwardSpeed);

        // A) Electric pixel drift sparks from the rear-wheel contact patches (T1 cyan, T2 emerald, T3 red-gold)
        if (k.driftState !== 'none' && k.grounded && absSpd > 6) {
          this.emitDriftSparks(k);
        }

        // B) Turbo embers spitting from the twin exhausts (the flame plumes themselves are
        //    attached per-frame in writeFlamePlumes so they never lag the kart)
        if ((k.boostTimer > 0 || k.goldenTimer > 0) && this.rand() < 0.7) {
          const isGold = k.goldenTimer > 0;
          // Embers wear the mid paint of their flame (cyan / orange / hot pink / gold)
          const fc = FLAME_RGB[isGold ? FLAME_GOLDEN : Math.max(1, Math.min(3, k.boostTier | 0)) - 1];
          const fa = this.fa;
          const sideRoll = this.rand();
          const side = fa.count === 1 ? 1 : sideRoll > 0.5 ? 1 : -1;
          const back = 7 + this.rand() * 6;
          const hx = rightX * fa.dirR * side + fwdX * fa.dirF;
          const hz = rightZ * fa.dirR * side + fwdZ * fa.dirF;
          const up = Math.max(0, fa.dirU - 0.03);
          this.spawnHot(
            this.fkX + rightX * fa.exX * side + fwdX * fa.exZ + hx * 0.3,
            this.fkY + fa.exY + up * 0.3 + (this.rand() - 0.5) * 0.1,
            this.fkZ + rightZ * fa.exX * side + fwdZ * fa.exZ + hz * 0.3,
            k.vx * 0.55 + hx * back + (this.rand() - 0.5) * 1.6,
            0.4 + this.rand() * 1.2 + up * back,
            k.vz * 0.55 + hz * back + (this.rand() - 0.5) * 1.6,
            0.14 + this.rand() * 0.1,
            0.065 + this.rand() * 0.045,
            fc[3],
            fc[4],
            fc[5],
            0.9,
            HOT_STREAK,
            1.5,
            2.4,
            0.04,
            0.4,
            0,
            k.vx,
            k.vz
          );
        }

        // C) Golden invincibility streaming pixel starbursts!
        if (k.goldenTimer > 0) {
          const isWhite = this.rand() > 0.55;
          const side = (this.rand() - 0.5) * 2.0;
          this.spawnHot(
            this.fkX - fwdX * (0.2 + this.rand() * 0.9) + rightX * side,
            this.fkY + 0.45 + this.rand() * 1.35,
            this.fkZ - fwdZ * (0.2 + this.rand() * 0.9) + rightZ * side,
            k.vx * 0.5 - fwdX * (2.5 + this.rand() * 3.5),
            1.4 + this.rand() * 2.4,
            k.vz * 0.5 - fwdZ * (2.5 + this.rand() * 3.5),
            0.26 + this.rand() * 0.18,
            0.18 + this.rand() * 0.1,
            1.0,
            isWhite ? 0.96 : 0.84,
            isWhite ? 0.7 : 0.16,
            1,
            HOT_STAR,
            -1.6,
            1.2,
            0,
            0.4,
            (this.rand() - 0.5) * 9
          );
        }

        // D) Slipstream windcone streaks
        if (k.slipstreamActive || k.slipstreamTimer >= SLIPSTREAM_CONFIG.windconeVisualSec) {
          const side = (this.rand() - 0.5) * 2.1;
          this.spawnParticle(
            k.x + fwdX * 1.6 + rightX * side,
            k.y + 0.55 + this.rand() * 0.85,
            k.z + fwdZ * 1.6 + rightZ * side,
            -fwdX * 19,
            0.1,
            -fwdZ * 19,
            0.18,
            0.46,
            0.78,
            0.96,
            1.0,
            0,
            3.6
          );
        }

        // E) Surface-aware terrain kick-up (Grass/Sand/Snow dust clouds, Water splashes, Ice shavings, Lava embers!)
        if (k.grounded && absSpd > 5.5) {
          const gt = k.groundType;
          const isDrifting = k.driftState !== 'none';
          if (gt === GroundType.Water || gt === GroundType.ShallowWater) {
            const dropCount = isDrifting ? 3 : 2;
            for (let w = 0; w < dropCount; w++) {
              const side = w % 2 === 0 ? -0.76 : 0.76;
              const isFoam = this.rand() > 0.5;
              this.spawnParticle(
                k.x - fwdX * 0.88 + rightX * side,
                k.y + 0.18,
                k.z - fwdZ * 0.88 + rightZ * side,
                -fwdX * (3.2 + this.rand() * 3.5) + rightX * (side * (2.2 + this.rand() * 2.4)),
                3.4 + this.rand() * 3.8,
                -fwdZ * (3.2 + this.rand() * 3.5) + rightZ * (side * (2.2 + this.rand() * 2.4)),
                0.28 + this.rand() * 0.18,
                0.56 + this.rand() * 0.28,
                isFoam ? 0.88 : 0.24,
                isFoam ? 0.98 : 0.8,
                1.0,
                -16.5,
                1.45
              );
            }
          } else if (
            gt === GroundType.Grass ||
            gt === GroundType.Sand ||
            gt === GroundType.Snow
          ) {
            // Off-road clod kick-up from both rear wheels, tinted by surface
            const chunks = !isDrifting && this.rand() < 0.75 ? 1 : 0;
            const speedK = Math.min(1.4, absSpd / 22);
            for (let c = 0; c < chunks; c++) {
              const side = this.rand() > 0.5 ? -1 : 1;
              const lat = side * (0.8 + this.rand() * 1.8) * (isDrifting ? 1.6 : 1);
              const back = 1.8 + this.rand() * 2.6 * speedK;
              this.groundTint(gt);
              this.spawnDust(
                this.fkX + rightX * this.fa.rearX * side + fwdX * (this.fa.rearZ - 0.15),
                this.fkY + 0.14,
                this.fkZ + rightZ * this.fa.rearX * side + fwdZ * (this.fa.rearZ - 0.15),
                k.vx * 0.35 - fwdX * back + rightX * lat,
                1.4 + this.rand() * 2.2,
                k.vz * 0.35 - fwdZ * back + rightZ * lat,
                0.3 + this.rand() * 0.22,
                0.16 + this.rand() * 0.16,
                this.tintR,
                this.tintG,
                this.tintB,
                -9,
                2.4,
                this.fkY + 0.02
              );
            }
          } else if (gt === GroundType.Ice && (isDrifting || Math.abs(k.visualSteer) > 0.4)) {
            if (this.rand() < 0.7) {
              const side = this.rand() > 0.5 ? -0.76 : 0.76;
              this.spawnParticle(
                k.x - fwdX * 0.9 + rightX * side,
                k.y + 0.2,
                k.z - fwdZ * 0.9 + rightZ * side,
                -fwdX * (4 + this.rand() * 4) + rightX * (this.rand() - 0.5) * 3.5,
                1.8 + this.rand() * 2.4,
                -fwdZ * (4 + this.rand() * 4) + rightZ * (this.rand() - 0.5) * 3.5,
                0.24 + this.rand() * 0.14,
                0.55 + this.rand() * 0.25,
                0.76,
                0.96,
                1.0,
                -10.0,
                1.5
              );
            }
          } else if (gt === GroundType.Lava && this.rand() < 0.75) {
            const side = this.rand() > 0.5 ? -1 : 1;
            this.spawnHot(
              this.fkX + rightX * this.fa.rearX * side + fwdX * this.fa.rearZ,
              this.fkY + 0.18,
              this.fkZ + rightZ * this.fa.rearX * side + fwdZ * this.fa.rearZ,
              k.vx * 0.3 - fwdX * 3 + (this.rand() - 0.5) * 2.5,
              3.0 + this.rand() * 3.4,
              k.vz * 0.3 - fwdZ * 3 + (this.rand() - 0.5) * 2.5,
              0.3 + this.rand() * 0.18,
              0.08,
              1.0,
              0.36 + this.rand() * 0.3,
              0.06,
              0.7,
              HOT_STREAK,
              -9,
              0.8,
              0.035,
              0.4,
              0,
              k.vx,
              k.vz
            );
          }
        }
      }
    }

    // 2. Process deterministic SimEvents ONCE per simulation tick
    if (state.tick !== this.lastProcessedTick) {
      this.lastProcessedTick = state.tick;
      for (let i = 0; i < state.events.length; i++) {
        const ev = state.events[i];
        switch (ev.type) {
          case 'driftTierUp': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            this.setKartFrame(k, alpha);
            const c = DRIFT_SPARK_RGB[ev.tier];

            // Thin rim pulse on the ground at the rear axle (rides with the kart)
            this.spawnShockwave(
              this.fkX + this.fkFwdX * this.fa.rearZ,
              this.fkY + 0.1,
              this.fkZ + this.fkFwdZ * this.fa.rearZ,
              1.15 + ev.tier * 0.2,
              c[0],
              c[1],
              c[2],
              0.2,
              0,
              0,
              0,
              k.vx,
              0,
              k.vz,
              0.4
            );
            this.emitDriftTierUpBurst(k, ev.tier);
            break;
          }

          case 'kart_trick': {
            // Snappy mid-air trick burst: golden-cyan starburst sparkles + rising trick ring!
            {
              // Inked "ba-ba-bam" triple pop riding with the kart (gold -> cyan -> hot pink),
              // each hollowing into a spiky ring so the trick pose stays readable inside it
              const tk = this.findKartById(state, ev.kartId);
              this.spawnShockwave(ev.x, ev.y + 0.85, ev.z, 2.6, 1.0, 0.88, 0.22, 0.3, 2, 0, 0, tk ? tk.vx : 0, 1.5, tk ? tk.vz : 0);
              const tvx = tk ? tk.vx : 0;
              const tvy = tk ? tk.vy * 0.7 : 0;
              const tvz = tk ? tk.vz : 0;
              const ty = ev.y + 0.95;
              this.spawnImpactBurst(ev.x, ty, ev.z, tvx, tvy, tvz, 0.3, 0.72, 2.3, 1.0, 0.88, 0.2, 2.6);
              this.spawnImpactBurst(ev.x, ty, ev.z, tvx, tvy, tvz, 0.26, 0.56, 2.5, 0.1, 0.95, 1.0, -3.2, 0.08);
              this.spawnImpactBurst(ev.x, ty, ev.z, tvx, tvy, tvz, 0.22, 0.42, 2.6, 1.0, 0.3, 0.7, 3.8, 0.16);
              this.spawnHot(ev.x, ty, ev.z, tvx, tvy, tvz, 0.14, 1.0, 1.0, 0.94, 0.6, 1, HOT_FLASH, 0, 0, 0, 1.8);
              // Radial ink-edged sparkles + gold lightning shards flung off the kart
              for (let p = 0; p < 10; p++) {
                const ang = (p / 10) * Math.PI * 2 + this.rand() * 0.3;
                const spd = 5.5 + this.rand() * 5;
                const c = TRICK_STAR_RGB[p % TRICK_STAR_RGB.length];
                const ca = Math.cos(ang);
                const sa = Math.sin(ang);
                this.spawnHot(
                  ev.x + ca * 0.5,
                  ty + (this.rand() - 0.5) * 0.5,
                  ev.z + sa * 0.5,
                  tvx * 0.9 + ca * spd,
                  tvy + 1.5 + this.rand() * 3.5,
                  tvz * 0.9 + sa * spd,
                  0.34 + this.rand() * 0.16,
                  0.2 + this.rand() * 0.12,
                  c[0],
                  c[1],
                  c[2],
                  1,
                  HOT_STAR,
                  -4,
                  1.6,
                  0,
                  0.6,
                  (this.rand() - 0.5) * 16
                );
                if (p < 8) {
                  const sp2 = 10 + this.rand() * 4;
                  this.spawnHot(
                    ev.x,
                    ty,
                    ev.z,
                    tvx + ca * sp2,
                    tvy + 1 + this.rand() * 4,
                    tvz + sa * sp2,
                    0.2 + this.rand() * 0.06,
                    0.1,
                    1.0,
                    0.86,
                    0.2,
                    1,
                    HOT_DRIFT,
                    -6,
                    1.2,
                    0.07,
                    0.45,
                    0,
                    tvx,
                    tvz
                  );
                }
              }
            }
            for (let p = 0; p < 18; p++) {
              const ang = (p / 18) * Math.PI * 2 + this.rand() * 0.25;
              const spd = 4.5 + this.rand() * 5.8;
              const rgb = RAINBOW_RGB[p % RAINBOW_RGB.length];
              this.spawnParticle(
                ev.x + Math.cos(ang) * 0.4,
                ev.y + 0.95,
                ev.z + Math.sin(ang) * 0.4,
                Math.cos(ang) * spd,
                2.5 + this.rand() * 4.2,
                Math.sin(ang) * spd,
                0.38 + this.rand() * 0.16,
                0.34,
                rgb[0],
                rgb[1],
                rgb[2],
                -7.5,
                1.6,
                1.0,
                1.2,
                false
              );
            }
            break;
          }

          case 'driftRelease': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            const kIdx = this.findKartIndexById(state, ev.kartId);
            if (kIdx >= 0 && kIdx < MAX_FX_KARTS) {
              this.flameKick[kIdx] = Math.max(this.flameKick[kIdx], 0.6 + ev.tier * 0.22);
            }
            {
              const c = DRIFT_SPARK_RGB[Math.max(1, Math.min(3, ev.tier | 0))];
              this.emitBoostSonicAndAfterburners(k, c[0], c[1], c[2], 2.4 + ev.tier * 0.5, ev.tier >= 2, 10 + ev.tier * 4);
            }
            break;
          }

          case 'boostTrigger': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            const kIdx = this.findKartIndexById(state, ev.kartId);
            if (kIdx >= 0 && kIdx < MAX_FX_KARTS) {
              const kick =
                ev.source === 'trick' ? 1.35 : ev.source === 'ring' ? 0.35 : 0.6 + ev.tier * 0.22;
              this.flameKick[kIdx] = Math.max(this.flameKick[kIdx], kick);
              if (ev.source === 'trick') this.flameTrick[kIdx] = 1;
            }
            if (ev.source === 'trick') {
              // Trick-landing turbo: big white-hot exhaust blast + golden-cyan sonic ring
              this.emitBoostSonicAndAfterburners(k, 1.0, 0.86, 0.3, 3.6, true, 22);
              this.emitExhaustBurst(k, 6, 1.0, 0.96, 0.7);
              // Touchdown pop at the rear axle + a fan of gold / white sparkles (kart frame is loaded)
              {
                const lx = this.fkX + this.fkFwdX * this.fa.rearZ;
                const ly = this.fkY + 0.4;
                const lz = this.fkZ + this.fkFwdZ * this.fa.rearZ;
                this.spawnImpactBurst(lx, ly, lz, k.vx, 0, k.vz, 0.26, 0.6, 2.2, 1.0, 0.9, 0.24, 3);
                this.spawnImpactBurst(lx, ly, lz, k.vx, 0, k.vz, 0.22, 0.44, 2.4, 0.1, 0.95, 1.0, -3.4, 0.07);
                for (let s = 0; s < 6; s++) {
                  const lat = (s - 2.5) * 1.5 + (this.rand() - 0.5);
                  const c = TRICK_STAR_RGB[s % 2 === 0 ? 0 : 2];
                  this.spawnHot(
                    lx,
                    ly,
                    lz,
                    k.vx * 0.8 + this.fkRightX * lat - this.fkFwdX * 2,
                    2.5 + this.rand() * 3,
                    k.vz * 0.8 + this.fkRightZ * lat - this.fkFwdZ * 2,
                    0.3 + this.rand() * 0.14,
                    0.2 + this.rand() * 0.1,
                    c[0],
                    c[1],
                    c[2],
                    1,
                    HOT_STAR,
                    -6,
                    1.6,
                    0,
                    0.6,
                    (this.rand() - 0.5) * 14
                  );
                }
              }
            } else if (ev.source === 'ring') {
              // Sleek compact burst so rapid ring chains look super crisp
              this.emitBoostSonicAndAfterburners(k, 1.0, 0.88, 0.26, 2.1, false, 6);
            } else if (ev.source === 'golden') {
              this.emitBoostSonicAndAfterburners(k, 1.0, 0.88, 0.2, 4.3, true, 24);
            } else if (ev.tier >= 3) {
              this.emitBoostSonicAndAfterburners(k, 1.0, 0.34, 0.72, 4.0, true, 20);
            } else if (ev.tier === 2) {
              this.emitBoostSonicAndAfterburners(k, 1.0, 0.62, 0.12, 3.3, true, 16);
            } else {
              this.emitBoostSonicAndAfterburners(
                k,
                0.14,
                0.94,
                1.0,
                2.8,
                ev.source === 'start',
                12
              );
            }
            break;
          }

          case 'slipstreamTrigger': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            this.emitBoostSonicAndAfterburners(k, 0.52, 0.97, 1.0, 3.8, true, 18);
            break;
          }

          case 'cannonLaunch': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            this.emitBoostSonicAndAfterburners(k, 0.22, 0.95, 1.0, 5.0, true, 24);
            this.spawnShockwave(k.x, k.y + 0.5, k.z, 4.8, 1.0, 0.82, 0.2, 0.38);
            break;
          }

          case 'raceGo': {
            // Energetic GO! ignition burst from live karts' tailpipes
            // (Skip duplicate sonic ring for karts that already triggered a 'start' boostTrigger this tick!)
            for (let ki = 0; ki < state.karts.length; ki++) {
              const k = state.karts[ki];
              if (!k.alive) continue;
              if (k.isHuman && k.boostTimer <= 0) {
                this.emitBoostSonicAndAfterburners(k, 1.0, 0.9, 0.3, 3.0, false, 12);
              } else {
                const fwdX = Math.sin(k.yaw);
                const fwdZ = Math.cos(k.yaw);
                for (let e = 0; e < 4; e++) {
                  this.spawnParticle(
                    k.x - fwdX * 1.1,
                    k.y + 0.45,
                    k.z - fwdZ * 1.1,
                    -fwdX * (6 + this.rand() * 5) + (this.rand() - 0.5) * 2.0,
                    0.8 + this.rand() * 1.5,
                    -fwdZ * (6 + this.rand() * 5) + (this.rand() - 0.5) * 2.0,
                    0.22,
                    0.65,
                    1.0,
                    0.84,
                    0.26,
                    -3.0,
                    2.4
                  );
                }
              }
            }
            break;
          }

          case 'ringCollect': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            // Rising golden halo shockwave + sparkling gold star burst
            this.spawnShockwave(
              k.x,
              k.y + 0.35,
              k.z,
              2.2,
              1.0,
              0.88,
              0.2,
              0.34,
              2,
              0,
              0,
              0,
              3.4,
              0,
              0.65
            );
            for (let s = 0; s < 12; s++) {
              const ang = (s / 12) * Math.PI * 2 + this.rand() * 0.3;
              const spd = 2.6 + this.rand() * 3.8;
              const whiteStar = s % 3 === 0;
              this.spawnParticle(
                k.x,
                k.y + 1.0,
                k.z,
                Math.cos(ang) * spd,
                3.0 + this.rand() * 3.2,
                Math.sin(ang) * spd,
                0.34 + this.rand() * 0.2,
                0.82,
                1.0,
                whiteStar ? 0.99 : 0.86,
                whiteStar ? 0.9 : 0.16,
                -5.5,
                1.0
              );
            }
            break;
          }

          case 'ringChainBonus': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            // Grand rainbow-gold starburst + double rising halos!
            this.spawnShockwave(
              k.x,
              k.y + 0.3,
              k.z,
              3.8,
              1.0,
              0.9,
              0.22,
              0.48,
              2,
              0,
              0,
              0,
              4.2,
              0,
              0.8
            );
            this.spawnShockwave(
              k.x,
              k.y + 0.55,
              k.z,
              2.8,
              0.2,
              0.96,
              1.0,
              0.36,
              2,
              0,
              0,
              0,
              5.2,
              0,
              0.6
            );
            for (let s = 0; s < 28; s++) {
              const ang = (s / 28) * Math.PI * 2 + (this.rand() - 0.5) * 0.2;
              const spd = 4.2 + this.rand() * 6.5;
              const isGold = s % 2 === 0;
              const c = RAINBOW_RGB[s % RAINBOW_RGB.length];
              this.spawnParticle(
                k.x,
                k.y + 1.15,
                k.z,
                Math.cos(ang) * spd,
                4.2 + this.rand() * 5.2,
                Math.sin(ang) * spd,
                0.48 + this.rand() * 0.3,
                1.08,
                isGold ? 1.0 : c[0],
                isGold ? 0.9 : c[1],
                isGold ? 0.22 : c[2],
                -5.2,
                1.15,
                0.7,
                1.0
              );
            }
            break;
          }

          case 'goldenShroomCollect': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            // Radiant sunlit fountain burst!
            this.spawnShockwave(
              k.x,
              k.y + 0.35,
              k.z,
              3.5,
              1.0,
              0.86,
              0.2,
              0.44,
              2,
              0,
              0,
              0,
              3.8,
              0,
              0.7
            );
            for (let s = 0; s < 26; s++) {
              const ang = this.rand() * Math.PI * 2;
              const spd = 1.6 + this.rand() * 4.8;
              const bright = s % 3 === 0;
              this.spawnParticle(
                k.x,
                k.y + 0.85,
                k.z,
                Math.cos(ang) * spd,
                6.2 + this.rand() * 6.2,
                Math.sin(ang) * spd,
                0.52 + this.rand() * 0.32,
                1.05,
                1.0,
                bright ? 0.98 : 0.78,
                bright ? 0.86 : 0.12,
                -11.0,
                1.4
              );
            }
            break;
          }

          case 'missionProgress': {
            const k = this.findLeadHumanKart(state);
            if (!k) break;
            this.spawnShockwave(
              k.x,
              k.y + 0.45,
              k.z,
              3.0,
              0.2,
              0.96,
              1.0,
              0.36,
              2,
              0,
              0,
              0,
              3.2,
              0,
              0.65
            );
            this.emitConfettiBurst(k.x, k.y + 1.3, k.z, 18, 4.5, 8.2, 5.8, 0.72);
            break;
          }

          case 'kartFinish': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            const grand = k.isHuman || ev.rank <= 3;
            const confettiCount = grand ? 44 : 20;
            this.emitConfettiBurst(k.x, k.y + 1.5, k.z, confettiCount, 7.2, 12.5, 7.8, 1.05);
            this.spawnShockwave(
              k.x,
              k.y + 0.4,
              k.z,
              grand ? 4.8 : 3.2,
              1.0,
              0.9,
              0.24,
              0.55,
              2,
              0,
              0,
              0,
              4.2,
              0,
              0.8
            );
            if (grand) {
              this.spawnShockwave(
                k.x,
                k.y + 0.7,
                k.z,
                3.6,
                0.2,
                0.96,
                1.0,
                0.44,
                2,
                0,
                0,
                0,
                5.4,
                0,
                0.6
              );
            }
            break;
          }

          case 'missionComplete': {
            const k = this.findLeadHumanKart(state);
            if (!k) break;
            this.emitConfettiBurst(k.x, k.y + 1.6, k.z, 48, 7.5, 13.0, 8.2, 1.15);
            this.spawnShockwave(
              k.x,
              k.y + 0.4,
              k.z,
              5.2,
              1.0,
              0.88,
              0.22,
              0.58,
              2,
              0,
              0,
              0,
              4.5,
              0,
              0.9
            );
            this.spawnShockwave(
              k.x,
              k.y + 0.8,
              k.z,
              4.0,
              1.0,
              0.24,
              0.72,
              0.46,
              2,
              0,
              0,
              0,
              5.6,
              0,
              0.65
            );
            break;
          }

          case 'lapComplete':
          case 'finalLap': {
            const k = this.findKartById(state, ev.kartId);
            if (!k || !k.isHuman) break;
            const isFinal = ev.type === 'finalLap';
            this.spawnShockwave(
              k.x,
              k.y + 0.4,
              k.z,
              isFinal ? 4.2 : 2.8,
              1.0,
              isFinal ? 0.34 : 0.88,
              isFinal ? 0.16 : 0.24,
              0.42,
              2,
              0,
              0,
              0,
              3.6,
              0,
              0.7
            );
            this.emitConfettiBurst(
              k.x,
              k.y + 1.3,
              k.z,
              isFinal ? 22 : 10,
              4.5,
              8.0,
              5.5,
              0.68
            );
            break;
          }

          case 'wallHit':
          case 'kartBump': {
            const sparkCount = ev.type === 'wallHit' ? Math.min(16, 8 + Math.round(ev.intensity * 8)) : 12;
            // White-gold grinding sparks (hot streaks) + a small impact flash
            this.spawnHot(ev.x, ev.y + 0.55, ev.z, 0, 0, 0, 0.1, 0.5 + sparkCount * 0.02, 1.0, 0.8, 0.3, 1, HOT_FLASH, 0, 0, 0, 1.4);
            for (let p = 0; p < sparkCount; p++) {
              const ang = this.rand() * Math.PI * 2;
              const spd = 5 + this.rand() * 8;
              const white = p % 3 === 0;
              this.spawnHot(
                ev.x,
                ev.y + 0.55,
                ev.z,
                Math.cos(ang) * spd,
                2.5 + this.rand() * 4.8,
                Math.sin(ang) * spd,
                0.2 + this.rand() * 0.14,
                0.06 + this.rand() * 0.04,
                1.0,
                white ? 0.95 : 0.78,
                white ? 0.7 : 0.22,
                1,
                HOT_STREAK,
                -16,
                1.2,
                0.045
              );
            }
            break;
          }

          case 'explosion': {
            this.emitExplosionBurst(ev.x, ev.y, ev.z, ev.radius);
            break;
          }

          case 'shieldBlock': {
            this.emitShieldBlockRing(ev.x, ev.y, ev.z);
            break;
          }

          case 'itemHit': {
            this.emitItemHitBurst(ev.x, ev.y, ev.z, ev.kind);
            break;
          }

          case 'battleKO': {
            const k = this.findKartById(state, ev.victimId);
            if (!k) break;
            this.spawnShockwave(k.x, k.y + 0.7, k.z, 4.6, 1.0, 0.22, 0.45, 0.45);
            this.emitConfettiBurst(k.x, k.y + 1.5, k.z, 28, 5.5, 10.0, 7.5, 0.8);
            break;
          }

          case 'relicSteal': {
            const k = this.findKartById(state, ev.thiefId);
            if (!k) break;
            this.spawnShockwave(
              k.x,
              k.y + 0.5,
              k.z,
              3.4,
              1.0,
              0.9,
              0.24,
              0.42,
              2,
              0,
              0,
              0,
              3.8,
              0,
              0.7
            );
            for (let s = 0; s < 16; s++) {
              const ang = (s / 16) * Math.PI * 2;
              const spd = 3.5 + this.rand() * 4.5;
              this.spawnParticle(
                k.x,
                k.y + 1.4,
                k.z,
                Math.cos(ang) * spd,
                3.5 + this.rand() * 4.0,
                Math.sin(ang) * spd,
                0.42,
                0.9,
                1.0,
                0.92,
                0.24,
                -7.0,
                1.2
              );
            }
            break;
          }

          case 'glovePunch': {
            if (!ev.hit) break;
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            const fwdX = Math.sin(k.yaw);
            const fwdZ = Math.cos(k.yaw);
            this.spawnShockwave(
              k.x + fwdX * 1.4,
              k.y + 0.9,
              k.z + fwdZ * 1.4,
              3.4,
              1.0,
              0.38,
              0.16,
              0.28,
              1,
              k.yaw,
              0.08,
              k.vx + fwdX * 5.0,
              0,
              k.vz + fwdZ * 5.0,
              0.6
            );
            for (let s = 0; s < 14; s++) {
              const ang = this.rand() * Math.PI * 2;
              const spd = 4 + this.rand() * 8;
              this.spawnParticle(
                k.x + fwdX * 1.4,
                k.y + 0.9,
                k.z + fwdZ * 1.4,
                Math.cos(ang) * spd + fwdX * 4,
                2.5 + this.rand() * 4.0,
                Math.sin(ang) * spd + fwdZ * 4,
                0.28,
                0.95,
                1.0,
                s % 2 === 0 ? 0.82 : 0.25,
                0.15,
                -11.0,
                1.9
              );
            }
            break;
          }

          case 'pitfallRespawn': {
            const k = this.findKartById(state, ev.kartId);
            if (!k) break;
            this.spawnShockwave(
              k.x,
              k.y + 0.2,
              k.z,
              2.8,
              0.24,
              0.94,
              1.0,
              0.38,
              2,
              0,
              0,
              0,
              3.5,
              0,
              0.6
            );
            break;
          }
        }
      }
    }

    // 3. Sync Pickups (detect Item Box shatter + gate/jewel/enemy bursts & animate!)
    this.syncPickups(state.pickups, timeSec);

    // 3b. Battle balloons: spring-lagged glossy teardrops on tether strings
    this.syncBalloons(state, safeDt, alpha, timeSec);

    // 4. Sync Mission Boss (angry breathing pulse + white/crimson damage flash!)
    this.syncBoss(state, safeDt, timeSec);

    // 5. Sync 3D Projectiles + emit distinct continuous projectile trails!
    this.syncProjectiles(state.projectiles, alpha, timeSec, emitSteps > 0);

    // 6. Integrate active particles into InstancedMesh (after all spawns so instant-frame bursts show!)
    let activeParticleCount = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.age += safeDt;
      if (p.age >= p.maxAge) {
        p.active = false;
        continue;
      }

      if (p.drag > 0) {
        const damp = Math.max(0, 1.0 - p.drag * safeDt);
        p.vx *= damp;
        p.vy *= damp;
        p.vz *= damp;
      }
      p.vy += p.gravity * safeDt;
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.z += p.vz * safeDt;

      // Subtle fluttering drift on confetti pieces
      if (p.flatY < 0.5) {
        p.x += Math.sin(timeSec * 11.0 + p.spinSeed) * 1.45 * safeDt;
        p.z += Math.cos(timeSec * 9.5 + p.spinSeed) * 1.45 * safeDt;
      }

      const t = p.age / p.maxAge;
      const lifeT = 1.0 - t;
      const sc = p.isPuff ? p.size * (0.55 + 0.85 * t) * lifeT : p.size * lifeT;

      this.dummy.position.set(p.x, p.y, p.z);
      if (p.stretch > 1.35) {
        const spdSq = p.vx * p.vx + p.vy * p.vy + p.vz * p.vz;
        if (spdSq > 0.01) {
          const horiz = Math.hypot(p.vx, p.vz);
          this.dummy.rotation.order = 'YXZ';
          this.dummy.rotation.set(-Math.atan2(p.vy, horiz), Math.atan2(p.vx, p.vz), 0);
        } else {
          this.dummy.rotation.order = 'XYZ';
          this.dummy.rotation.set(p.age * 7 + p.spinSeed, p.age * 11, 0);
        }
      } else {
        this.dummy.rotation.order = 'XYZ';
        this.dummy.rotation.set(
          p.age * 7.5 + p.spinSeed,
          p.age * 11.5 + p.spinSeed * 1.3,
          p.age * 5.2
        );
      }
      this.dummy.scale.set(sc, sc * p.flatY, sc * p.stretch);
      this.dummy.updateMatrix();
      this.particleMesh.setMatrixAt(activeParticleCount, this.dummy.matrix);
      this.tmpCol.setRGB(p.r, p.g, p.b);
      this.particleMesh.setColorAt(activeParticleCount, this.tmpCol);
      activeParticleCount++;
    }
    this.dummy.rotation.order = 'XYZ';
    this.particleMesh.count = activeParticleCount;
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;

    // 7. Integrate active shockwaves (ground, forward sonic boom & rising halo)
    let activeShockCount = 0;
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) continue;
      sw.age += safeDt;
      if (sw.age >= sw.maxAge) {
        sw.active = false;
        continue;
      }

      sw.x += sw.vx * safeDt;
      sw.y += sw.vy * safeDt;
      sw.z += sw.vz * safeDt;

      const t = sw.age / sw.maxAge;
      const easeOut = 1.0 - (1.0 - t) * (1.0 - t);
      const radius = sw.startRadius + (sw.maxRadius - sw.startRadius) * easeOut;
      const thick = Math.max(0.08, (1.0 - t) * (sw.mode === 1 ? 1.15 : 1.0));

      this.dummy.position.set(sw.x, sw.y, sw.z);
      if (sw.mode === 1) {
        // Forward-facing tilted vertical sonic boom ring aligned cleanly to kart yaw!
        this.dummy.rotation.order = 'YXZ';
        this.dummy.rotation.set(Math.PI * 0.5 - sw.tilt, sw.yaw, sw.age * 4.5);
      } else {
        this.dummy.rotation.order = 'XYZ';
        this.dummy.rotation.set(0, timeSec * (sw.mode === 2 ? 5.2 : 4.0), 0);
      }
      this.dummy.scale.set(radius, thick, radius);
      this.dummy.updateMatrix();
      this.shockwaveMesh.setMatrixAt(activeShockCount, this.dummy.matrix);
      const fade = 1.0 - t * 0.55;
      this.tmpCol.setRGB(sw.r * fade, sw.g * fade, sw.b * fade);
      this.shockwaveMesh.setColorAt(activeShockCount, this.tmpCol);
      activeShockCount++;
    }
    this.dummy.rotation.order = 'XYZ';
    this.shockwaveMesh.count = activeShockCount;
    this.shockwaveMesh.instanceMatrix.needsUpdate = true;
    if (this.shockwaveMesh.instanceColor) this.shockwaveMesh.instanceColor.needsUpdate = true;

    // 8. Hot additive FX (sparks / stars / flashes) + attached turbo flame plumes
    let hotCount = this.integrateHot(safeDt);
    hotCount = this.writeDriftCones(state, alpha, timeSec, hotCount);
    hotCount = this.writeFlamePlumes(state, alpha, timeSec, hotCount);
    this.hotMesh.count = hotCount;
    if (hotCount > 0) {
      this.hotPosAttr.needsUpdate = true;
      this.hotDirAttr.needsUpdate = true;
      this.hotTintAttr.needsUpdate = true;
      this.hotParamsAttr.needsUpdate = true;
    }

    // 9. Dust / debris puffs
    this.integrateDust(safeDt);
  }

  /** Writes one hot instance into the GPU attribute arrays. */
  private writeHotInstance(
    n: number,
    cx: number,
    cy: number,
    cz: number,
    dx: number,
    dy: number,
    dz: number,
    width: number,
    r: number,
    g: number,
    b: number,
    heat: number,
    inten: number,
    shape: number,
    rot: number
  ): void {
    const p3 = n * 3;
    const p4 = n * 4;
    this.hotPos[p3] = cx;
    this.hotPos[p3 + 1] = cy;
    this.hotPos[p3 + 2] = cz;
    this.hotDir[p4] = dx;
    this.hotDir[p4 + 1] = dy;
    this.hotDir[p4 + 2] = dz;
    this.hotDir[p4 + 3] = width;
    this.hotTint[p3] = r;
    this.hotTint[p3 + 1] = g;
    this.hotTint[p3 + 2] = b;
    this.hotParams[p4] = heat;
    this.hotParams[p4 + 1] = inten;
    this.hotParams[p4 + 2] = shape;
    this.hotParams[p4 + 3] = rot;
  }

  /** Integrates pooled hot particles and packs live ones into instances [0, n). */
  private integrateHot(dt: number): number {
    const d = this.hot;
    let n = 0;
    for (let i = 0; i < MAX_HOT_PARTICLES; i++) {
      const o = i * H_STRIDE;
      const life = d[o + H_LIFE];
      if (life <= 0) continue;
      const age = d[o + H_AGE] + dt;
      if (age >= life) {
        d[o + H_LIFE] = 0;
        continue;
      }
      d[o + H_AGE] = age;

      const drag = d[o + H_DRAG];
      if (drag > 0) {
        const damp = Math.exp(-drag * dt);
        d[o + H_VX] *= damp;
        d[o + H_VY] *= damp;
        d[o + H_VZ] *= damp;
      }
      d[o + H_VY] += d[o + H_GRAV] * dt;
      const vx = d[o + H_VX];
      const vy = d[o + H_VY];
      const vz = d[o + H_VZ];
      const x = d[o + H_X] + vx * dt;
      const y = d[o + H_Y] + vy * dt;
      const z = d[o + H_Z] + vz * dt;
      d[o + H_X] = x;
      d[o + H_Y] = y;
      d[o + H_Z] = z;
      // Delayed pop (delayLastHot): coasts with its kart, drawn from its beat onward
      if (age < 0) continue;

      const t = age / life;
      const shape = d[o + H_SHAPE];
      let width = d[o + H_SIZE] * (1 + (d[o + H_GROW] - 1) * t);
      // White-hot core cools quickly to the tint colour, then the whole thing fades
      let heat = d[o + H_HEAT] * Math.max(0, 1 - t * 1.5);
      let inten: number;
      if (shape === HOT_FLASH) {
        inten = (1 - t) * (1 - t);
      } else if (shape === HOT_STAR) {
        // Painted sparkle: twinkles on twos by size (not opacity), then snaps small and pops out
        inten = 1 - t * t;
        if (Math.sin(age * 42 + d[o + H_SEED] * 3) < 0) width *= 0.74;
        if (t > 0.78) width *= 0.6;
      } else if (shape === HOT_SMOKE) {
        // Wisp: breathes in over the first sixth of its life, then thins out as it spreads
        inten = Math.min(1, t * 6) * (1 - t);
      } else if (shape === HOT_BURST) {
        // Impact burst: ease-out pop, solid for the first beat, then hollows to nothing
        const e = 1 - (1 - t) * (1 - t);
        width = d[o + H_SIZE] * (1 + (d[o + H_GROW] - 1) * e);
        heat = d[o + H_HEAT] * Math.min(1, Math.max(0, 1.25 - 1.6 * t));
        inten = 1;
      } else {
        inten = 1 - t * t;
      }

      if (shape === HOT_STREAK || shape === HOT_DRIFT) {
        const rvx = vx - d[o + H_RVX];
        const rvz = vz - d[o + H_RVZ];
        const spd = Math.sqrt(rvx * rvx + vy * vy + rvz * rvz);
        // Drift needles stay under a tyre-and-a-bit long; ember / impact streaks may run to 2.4 m
        const maxLen =
          shape === HOT_DRIFT && d[o + H_SIZE] <= DRIFT_NEEDLE_SLIM_HALF_WIDTH
            ? DRIFT_SPARK_SIZES[DRIFT_SPARK_SIZES.length - 1].thrownMaxLength
            : 2.4;
        const halfLen = 0.5 * Math.min(maxLen, Math.max(width * 1.6, spd * d[o + H_STREAK]));
        const inv = spd > 1e-4 ? halfLen / spd : 0;
        const dx = rvx * inv;
        const dy = vy * inv;
        const dz = rvz * inv;
        // Head sits at the particle position; the streak trails behind it
        this.writeHotInstance(n, x - dx, y - dy, z - dz, dx, dy, dz, width, d[o + H_R], d[o + H_G], d[o + H_B], heat, inten, shape, 0);
      } else {
        const rot = d[o + H_SEED] + d[o + H_SPIN] * age;
        this.writeHotInstance(n, x, y, z, 0, 0, 0, width, d[o + H_R], d[o + H_G], d[o + H_B], heat, inten, shape, rot);
      }
      n++;
    }
    return n;
  }

  /**
   * Attached rear-tyre spark cones: a fan of razor needles pinned to each rear contact patch
   * for as long as the kart is sliding, written straight into the instance buffers so the
   * cone never lags the tyre at any frame rate. Needle count, reach and paint escalate with
   * the drift stage (warm white bite -> cyan-blue -> orange-gold -> magenta-purple); the
   * fan re-rolls 30 times a second from a hash of time, so it crackles without any state.
   */
  private writeDriftCones(state: SimState, alpha: number, timeSec: number, start: number): number {
    let n = start;
    const beat = Math.floor(timeSec * 30);
    for (let i = 0; i < state.karts.length && i < MAX_FX_KARTS; i++) {
      const k = state.karts[i];
      if (!k.alive || k.battleEliminated || k.respawnTimer > 0) continue;
      if (k.driftState === 'none' || !k.grounded || Math.abs(k.forwardSpeed) <= 6) continue;
      const tier = Math.max(0, Math.min(3, k.driftTier | 0));
      const needles = 3 + tier;
      if (n + (needles + 1) * 2 > MAX_HOT) break;

      this.setKartFrame(k, alpha);
      const fa = this.fa;
      const outSign = k.driftState === 'left' ? 1 : -1;
      const c0 = DRIFT_SPARK_RGB[tier];
      const c1 = DRIFT_SPARK_ALT_RGB[tier];
      const size = DRIFT_SPARK_SIZES[tier];
      const reach = size.coneReach;
      const width = size.needleHalfWidth;
      // Pinned to the trailing edge of the contact patch (see DRIFT_SPARK_TRAIL_M)
      const rearZ = fa.rearZ - DRIFT_SPARK_TRAIL_M;
      for (let side = -1; side <= 1; side += 2) {
        const px = this.fkX + this.fkRightX * fa.rearX * side + this.fkFwdX * rearZ;
        const py = this.fkY + fa.rearY + 0.03;
        const pz = this.fkZ + this.fkRightZ * fa.rearX * side + this.fkFwdZ * rearZ;
        for (let j = 0; j < needles; j++) {
          // Cheap integer hash -> three stable 0..1 rolls per needle per beat
          let h = (beat * 73856093) ^ ((i * 2 + (side > 0 ? 1 : 0)) * 19349663) ^ (j * 83492791);
          h = Math.imul(h ^ (h >>> 13), 1274126177);
          const r0 = ((h >>> 0) & 1023) / 1023;
          const r1 = ((h >>> 10) & 1023) / 1023;
          const r2 = ((h >>> 20) & 1023) / 1023;
          const back = 0.72 + 0.28 * r0;
          const up = 0.14 + 0.5 * r1;
          const lat = outSign * (0.18 + 0.55 * r2) + side * 0.08;
          const inv = 1 / Math.sqrt(back * back + up * up + lat * lat);
          const half = reach * (0.55 + 0.75 * r0) * 0.5;
          const dx = (-this.fkFwdX * back + this.fkRightX * lat) * inv * half;
          const dy = up * inv * half;
          const dz = (-this.fkFwdZ * back + this.fkRightZ * lat) * inv * half;
          const c = j % 3 === 1 ? c1 : c0;
          // Tail pinned on the contact patch, head out along the cone
          this.writeHotInstance(n++, px + dx, py + dy, pz + dz, dx, dy, dz, width * (0.8 + 0.4 * r1), c[0], c[1], c[2], 1, 1, HOT_DRIFT, 0);
        }
        // White-hot bite where rubber meets road
        const flick = (beat + i + (side > 0 ? 1 : 0)) % 2 === 0 ? 1 : 0.78;
        // (a small flat disc resting on the road: its lower rim sits at the contact height)
        this.writeHotInstance(n++, px, py - 0.03 + size.biteRadius, pz, 0, 0, 0, size.biteRadius * flick, c0[0], c0[1], c0[2], 1, 0.9, HOT_FLASH, beat * 0.9 * side);
      }
    }
    return n;
  }

  /**
   * Attached twin-pipe turbo flame plumes: three stacked cel paint layers per pipe (ink-
   * keylined jacket, saturated mid, white-hot core) + a spinning nozzle glow. The paint is
   * the boost tier (T1 cyan, T2 orange, T3 hot pink, Golden gold; a trick landing burns
   * toward white-gold); the flickering length scales with tier, remaining boost and a
   * punchy kick envelope on boost start / trick landing.
   */
  private writeFlamePlumes(state: SimState, alpha: number, timeSec: number, start: number): number {
    let n = start;
    for (let i = 0; i < state.karts.length && i < MAX_FX_KARTS; i++) {
      const k = state.karts[i];
      if (!k.alive || k.battleEliminated || k.respawnTimer > 0) continue;
      const golden = k.goldenTimer > 0;
      const kick = this.flameKick[i];
      if (k.boostTimer <= 0 && !golden && kick < 0.05) continue;
      if (n + 8 > MAX_HOT) break;

      this.setKartFrame(k, alpha);
      const tier = Math.max(1, Math.min(3, k.boostTier | 0));
      const tierScale = golden ? 1.3 : tier === 3 ? 1.36 : tier === 2 ? 1.18 : 1.0;
      const remain = golden ? 1 : Math.min(1, k.boostTimer / 0.9);
      const trick = this.flameTrick[i];
      // Kept short and slim: the chase camera sits right behind the pipes, so a long fat plume
      // would paint over the kart itself
      const baseLen = 0.7 * tierScale * (0.35 + 0.65 * remain) + kick * 0.34;
      const baseWidth = (0.115 + 0.016 * tier) * (1 + kick * 0.18);

      // Paint: tier palette, washed toward white-gold while a trick landing burns off
      const fc = FLAME_RGB[golden ? FLAME_GOLDEN : tier - 1];
      const wash = Math.min(1, trick) * 0.6;
      const jr = fc[0] + (1.0 - fc[0]) * wash;
      const jg = fc[1] + (0.8 - fc[1]) * wash;
      const jb = fc[2] + (0.3 - fc[2]) * wash;
      const mr = fc[3] + (1.0 - fc[3]) * wash;
      const mg = fc[4] + (0.94 - fc[4]) * wash;
      const mb = fc[5] + (0.6 - fc[5]) * wash;

      const fa = this.fa;
      const plumeWidth = baseWidth * fa.plumeWidth;
      for (let p = 0; p < fa.count; p++) {
        // Single pipes / thrusters fire one plume from their real tip; twins mirror
        const side = exhaustSideSign(fa.count, p);
        const seed = i * 1.37 + (side > 0 ? 0.71 : 0);
        // Layered pseudo-noise flicker (stable at any frame rate: a pure function of time)
        const f1 = Math.sin(timeSec * 47 + seed * 5.1);
        const f2 = Math.sin(timeSec * 29.3 + seed * 2.7);
        const f3 = Math.sin(timeSec * 71.9 + seed * 8.3);
        const flicker = 0.8 + 0.12 * f1 + 0.06 * f2 + 0.05 * f3;
        const len = baseLen * flicker;
        const wob = 0.05 * f2;
        // Lick / wag phase stepped at 14 fps: the tongues are animated on twos, like ink
        const lick = Math.floor(timeSec * 14 + seed * 3) * 1.9;

        const ex = this.fkX + this.fkRightX * fa.exX * side + this.fkFwdX * fa.exZ;
        const ey = this.fkY + fa.exY;
        const ez = this.fkZ + this.fkRightZ * fa.exX * side + this.fkFwdZ * fa.exZ;
        // Plume axis along the pipe (legacy: backwards, a touch upward so it reads from the
        // high chase angle; chimneys: skyward) with a slight sideways wobble
        const axX = this.fkFwdX * fa.dirF + this.fkRightX * (fa.dirR * side + wob);
        const axY = fa.dirU;
        const axZ = this.fkFwdZ * fa.dirF + this.fkRightZ * (fa.dirR * side + wob);
        const axInv = 1 / Math.sqrt(axX * axX + axY * axY + axZ * axZ);
        const ux = axX * axInv;
        const uy = axY * axInv;
        const uz = axZ * axInv;

        // Nozzle glow disc first, under the paint (reads even straight down the pipe)
        this.writeHotInstance(
          n++,
          ex,
          ey,
          ez,
          0,
          0,
          0,
          plumeWidth * (1.25 + 0.2 * f3) * (1 + kick * 0.2),
          mr,
          mg,
          mb,
          0.9,
          0.85,
          HOT_FLASH,
          timeSec * 9 + seed
        );
        // Jacket (longest; heat 0 = ink keylined), mid, white-hot core: painter's order
        let h = len * 0.5;
        this.writeHotInstance(n++, ex + ux * h, ey + uy * h, ez + uz * h, ux * h, uy * h, uz * h, plumeWidth, jr, jg, jb, 0, 0.85, HOT_FLAME, lick);
        h = len * 0.36;
        this.writeHotInstance(n++, ex + ux * h, ey + uy * h, ez + uz * h, ux * h, uy * h, uz * h, plumeWidth * 0.66, mr, mg, mb, 0.6, 0.9, HOT_FLAME, lick);
        h = len * 0.22;
        this.writeHotInstance(n++, ex + ux * h, ey + uy * h, ez + uz * h, ux * h, uy * h, uz * h, plumeWidth * 0.36, fc[6], fc[7], fc[8], 1.0, 1.0, HOT_FLAME, lick);
      }
    }
    return n;
  }

  /** Integrates dust / debris puffs and writes the InstancedMesh. */
  private integrateDust(dt: number): void {
    const d = this.dust;
    let n = 0;
    this.dummy.rotation.order = 'YXZ';
    for (let i = 0; i < MAX_DUST; i++) {
      const o = i * D_STRIDE;
      const life = d[o + D_LIFE];
      if (life <= 0) continue;
      const age = d[o + D_AGE] + dt;
      if (age >= life) {
        d[o + D_LIFE] = 0;
        continue;
      }
      d[o + D_AGE] = age;

      const drag = d[o + D_DRAG];
      if (drag > 0) {
        const damp = Math.exp(-drag * dt);
        d[o + D_VX] *= damp;
        d[o + D_VY] *= damp;
        d[o + D_VZ] *= damp;
      }
      d[o + D_VY] += d[o + D_GRAV] * dt;
      d[o + D_X] += d[o + D_VX] * dt;
      d[o + D_Y] += d[o + D_VY] * dt;
      d[o + D_Z] += d[o + D_VZ] * dt;
      if (d[o + D_Y] < d[o + D_FLOOR]) {
        // Chunky little bounce, then skid along the ground
        d[o + D_Y] = d[o + D_FLOOR];
        d[o + D_VY] = Math.abs(d[o + D_VY]) * 0.28;
        d[o + D_VX] *= 0.6;
        d[o + D_VZ] *= 0.6;
      }

      const t = age / life;
      // Quick pop-in, a breath of growth, then the puff shrinks away (it never tumbles:
      // the baked lit crown stays on top, so it reads as a soft clod and not a block)
      const pop = t < 0.12 ? 0.6 + (0.4 * t) / 0.12 : 1;
      const sc = d[o + D_SIZE] * pop * (1 + 0.35 * t) * (1 - t * t);

      this.dummy.position.set(d[o + D_X], d[o + D_Y] + sc * 0.42, d[o + D_Z]);
      this.dummy.rotation.set(0, d[o + D_ROT] + d[o + D_TUMBLE] * age * 0.15, 0);
      this.dummy.scale.set(sc, sc * 0.8, sc);
      this.dummy.updateMatrix();
      this.dustMesh.setMatrixAt(n, this.dummy.matrix);
      // Tints are authored in display space; convert so the sRGB output matches exactly
      this.tmpCol.setRGB(d[o + D_R], d[o + D_G], d[o + D_B], THREE.SRGBColorSpace);
      this.dustMesh.setColorAt(n, this.tmpCol);
      n++;
    }
    this.dummy.rotation.order = 'XYZ';
    this.dustMesh.count = n;
    if (n > 0) {
      this.dustMesh.instanceMatrix.needsUpdate = true;
      if (this.dustMesh.instanceColor) this.dustMesh.instanceColor.needsUpdate = true;
    }
  }

  private syncBoss(state: SimState, safeDt: number, timeSec: number): void {
    if (state.missionType === 'bossFight' && state.bossHp > 0) {
      if (this.prevBossHp > 0 && state.bossHp < this.prevBossHp) {
        this.bossFlashTimer = 0.44;
        this.spawnShockwave(state.bossX, state.bossY + 3.2, state.bossZ, 8.5, 1.0, 0.92, 0.85, 0.36);
        this.spawnShockwave(state.bossX, state.bossY + 3.2, state.bossZ, 6.2, 1.0, 0.16, 0.28, 0.45);
        for (let s = 0; s < 24; s++) {
          const ang = this.rand() * Math.PI * 2;
          const spd = 6 + this.rand() * 12;
          const whiteHit = s % 2 === 0;
          this.spawnParticle(
            state.bossX,
            state.bossY + 3.4,
            state.bossZ,
            Math.cos(ang) * spd,
            3 + this.rand() * 7,
            Math.sin(ang) * spd,
            0.38 + this.rand() * 0.24,
            1.35,
            1.0,
            whiteHit ? 0.96 : 0.16,
            whiteHit ? 0.92 : 0.28,
            -11.0,
            1.6
          );
        }
      }
      this.prevBossHp = state.bossHp;
      this.bossFlashTimer = Math.max(0, this.bossFlashTimer - safeDt);

      const hpRatio = state.bossMaxHp > 0 ? state.bossHp / state.bossMaxHp : 1;
      const anger = Math.max(0, Math.min(1, 1 - hpRatio));
      const pulseFreq = 5.2 + anger * 8.5;
      const pulseAmp = 0.055 + anger * 0.085;
      const angryScale = 1.0 + Math.sin(timeSec * pulseFreq) * pulseAmp;

      let jitterX = 0;
      let jitterZ = 0;
      if (this.bossFlashTimer > 0) {
        const jAmp = this.bossFlashTimer * 1.25;
        jitterX = Math.sin(timeSec * 82) * jAmp;
        jitterZ = Math.cos(timeSec * 74) * jAmp;
        const flashWhite = Math.floor(timeSec * 28) % 2 === 0;
        if (flashWhite) {
          this.bossCoreMat.color.set('#ffffff');
          this.bossCoreMat.emissive.set('#ffffff');
          this.bossCoreMat.emissiveIntensity = 1.0;
        } else {
          this.bossCoreMat.color.set('#ff1238');
          this.bossCoreMat.emissive.set('#ff0022');
          this.bossCoreMat.emissiveIntensity = 1.0;
        }
      } else {
        this.bossCoreMat.color.set('#ff2b55');
        this.bossCoreMat.emissive.set('#99002e');
        this.bossCoreMat.emissiveIntensity = 0.72 + anger * 0.45 + Math.sin(timeSec * pulseFreq) * 0.18;
      }

      this.bossGroup.visible = true;
      this.bossGroup.position.set(
        state.bossX + jitterX,
        state.bossY + 3.4 + Math.sin(timeSec * (3.2 + anger * 2.5)) * 0.55,
        state.bossZ + jitterZ
      );
      this.bossGroup.scale.setScalar(angryScale + this.bossFlashTimer * 0.25);
      this.bossGroup.rotation.y = state.bossYaw + timeSec * (0.8 + anger * 1.4);
      this.bossRingMesh.rotation.x = timeSec * (2.2 + anger * 2.0);
      this.bossRingMesh.rotation.y = timeSec * (1.6 + anger * 1.8);
    } else {
      if (this.prevBossHp > 0 && state.bossHp <= 0 && state.missionType === 'bossFight') {
        // Boss defeated mega celebration burst!
        this.spawnShockwave(state.bossX, state.bossY + 3.2, state.bossZ, 12.0, 1.0, 0.85, 0.2, 0.6);
        this.emitConfettiBurst(state.bossX, state.bossY + 3.4, state.bossZ, 42, 7.0, 14.0, 10.0, 1.1);
      }
      this.prevBossHp = state.bossHp;
      this.bossFlashTimer = 0;
      this.bossGroup.visible = false;
    }
  }

  private syncPickups(pickups: readonly PickupEntity[], timeSec: number): void {
    let boxCount = 0;
    let ringCount = 0;
    let shroomCount = 0;
    let jewelCount = 0;
    let gateCount = 0;
    let enemyCount = 0;
    let relicFound = false;

    const trackLen = Math.min(pickups.length, MAX_PICKUP_TRACK);
    this.dummy.rotation.order = 'XYZ';

    for (let i = 0; i < pickups.length; i++) {
      const pk = pickups[i];
      const isLive = pk.active && !pk.collected;

      // Detect live -> broken/collected transitions (Item Box shatter, gates, jewels, enemies)
      if (i < trackLen) {
        if (this.pickupsSeeded && this.prevPickupIds[i] === pk.id && this.prevPickupLive[i] === 1 && !isLive) {
          if (pk.kind === 'itemBox') {
            this.emitItemBoxShatter(pk.x, pk.y + 1.25, pk.z);
          } else if (pk.kind === 'jewel') {
            this.spawnShockwave(pk.x, pk.y + 1.1, pk.z, 2.8, 0.26, 1.0, 0.92, 0.34, 2, 0, 0, 0, 3.0, 0, 0.5);
            this.emitConfettiBurst(pk.x, pk.y + 1.2, pk.z, 16, 4.0, 7.8, 5.4, 0.65);
          } else if (pk.kind === 'gate' || pk.kind === 'driftGate') {
            const isDrift = pk.kind === 'driftGate';
            this.spawnShockwave(
              pk.x,
              pk.y + 1.6,
              pk.z,
              4.2,
              isDrift ? 1.0 : 0.18,
              isDrift ? 0.24 : 0.96,
              isDrift ? 0.64 : 1.0,
              0.34,
              1,
              pk.yaw,
              0
            );
            this.emitConfettiBurst(pk.x, pk.y + 2.0, pk.z, 18, 4.2, 8.0, 6.2, 0.7);
          } else if (pk.kind === 'enemy') {
            this.spawnShockwave(pk.x, pk.y + 1.0, pk.z, 3.8, 1.0, 0.3, 0.25, 0.36);
            for (let s = 0; s < 18; s++) {
              const ang = this.rand() * Math.PI * 2;
              const spd = 4 + this.rand() * 8;
              this.spawnParticle(
                pk.x,
                pk.y + 1.1,
                pk.z,
                Math.cos(ang) * spd,
                3.5 + this.rand() * 5.5,
                Math.sin(ang) * spd,
                0.38 + this.rand() * 0.2,
                1.05,
                1.0,
                s % 2 === 0 ? 0.22 : 0.86,
                s % 2 === 0 ? 0.34 : 0.18,
                -12.5,
                1.3
              );
            }
          }
        }
        this.prevPickupIds[i] = pk.id;
        this.prevPickupLive[i] = isLive ? 1 : 0;
      }

      if (!isLive) continue;

      switch (pk.kind) {
        case 'itemBox': {
          if (boxCount >= MAX_ITEM_BOXES) break;
          const boxPulse = 1.0 + Math.sin(timeSec * 5.2 + pk.id * 1.1) * 0.085;
          this.dummy.position.set(pk.x, pk.y + 1.25 + Math.sin(timeSec * 3.4 + pk.id) * 0.22, pk.z);
          this.dummy.rotation.set(timeSec * 1.45 + pk.id, timeSec * 2.15, Math.PI * 0.25);
          this.dummy.scale.setScalar(boxPulse);
          this.dummy.updateMatrix();
          this.itemBoxMesh.setMatrixAt(boxCount, this.dummy.matrix);
          // The emblem shader only reads translation + scale: it always faces the camera
          this.itemEmblemMesh.setMatrixAt(boxCount, this.dummy.matrix);
          boxCount++;
          break;
        }
        case 'ring': {
          if (ringCount >= MAX_RINGS) break;
          const glint = Math.pow(0.5 + 0.5 * Math.sin(timeSec * 6.0 + pk.id * 1.7), 4);
          const ringScale = 1.0 + glint * 0.09;
          this.dummy.position.set(pk.x, pk.y + 1.2 + Math.sin(timeSec * 4.2 + pk.id) * 0.16, pk.z);
          this.dummy.rotation.set(
            Math.sin(timeSec * 3.1 + pk.id) * 0.22,
            timeSec * 3.6 + pk.id * 0.7,
            Math.cos(timeSec * 2.6 + pk.id) * 0.14
          );
          this.dummy.scale.setScalar(ringScale);
          this.dummy.updateMatrix();
          this.ringMesh.setMatrixAt(ringCount, this.dummy.matrix);
          this.tmpCol.setRGB(1.0, 0.9 + glint * 0.1, 0.65 + glint * 0.35);
          this.ringMesh.setColorAt(ringCount, this.tmpCol);
          ringCount++;
          break;
        }
        case 'goldenShroom': {
          if (shroomCount >= MAX_SHROOMS) break;
          const phase = timeSec * 4.2 + pk.id;
          const bob = Math.sin(phase) * 0.18;
          const sq = 1.0 + Math.cos(phase * 2.0) * 0.07;
          this.dummy.position.set(pk.x, pk.y + 0.24 + bob, pk.z);
          this.dummy.rotation.set(0.1, timeSec * 2.4 + pk.id, 0);
          this.dummy.scale.set(0.92 / Math.sqrt(sq), 0.92 * sq, 0.92 / Math.sqrt(sq));
          this.dummy.updateMatrix();
          this.shroomMesh.setMatrixAt(shroomCount, this.dummy.matrix);
          shroomCount++;
          break;
        }
        case 'jewel': {
          if (jewelCount >= MAX_JEWELS) break;
          const jPulse = 1.0 + Math.sin(timeSec * 5.8 + pk.id) * 0.09;
          this.dummy.position.set(pk.x, pk.y + 1.35 + Math.sin(timeSec * 4.5 + pk.id) * 0.24, pk.z);
          this.dummy.rotation.set(0.3, timeSec * 3.2 + pk.id, 0);
          this.dummy.scale.set(0.9 * jPulse, 1.35 * jPulse, 0.9 * jPulse);
          this.dummy.updateMatrix();
          this.jewelMesh.setMatrixAt(jewelCount++, this.dummy.matrix);
          break;
        }
        case 'gate':
        case 'driftGate': {
          if (gateCount >= MAX_GATES) break;
          this.dummy.position.set(pk.x, pk.y, pk.z);
          this.dummy.rotation.set(0, pk.yaw, 0);
          this.dummy.scale.setScalar(1.0);
          this.dummy.updateMatrix();
          this.gateMesh.setMatrixAt(gateCount, this.dummy.matrix);
          if (pk.kind === 'driftGate') {
            this.tmpCol.set('#ff3b9a');
          } else {
            this.tmpCol.set('#2bf5ff');
          }
          this.gateMesh.setColorAt(gateCount, this.tmpCol);
          gateCount++;
          break;
        }
        case 'enemy': {
          if (enemyCount >= MAX_ENEMIES) break;
          this.dummy.position.set(
            pk.x,
            pk.y + 1.15 + Math.abs(Math.sin(timeSec * 5 + pk.id)) * 0.4,
            pk.z
          );
          this.dummy.rotation.set(timeSec * 2.5, timeSec * 3.0 + pk.id, 0);
          this.dummy.scale.setScalar(1.0);
          this.dummy.updateMatrix();
          this.enemyMesh.setMatrixAt(enemyCount++, this.dummy.matrix);
          break;
        }
        case 'relic': {
          relicFound = true;
          this.relicMesh.visible = true;
          this.relicMesh.position.set(pk.x, pk.y + 1.45 + Math.sin(timeSec * 5.0) * 0.25, pk.z);
          this.relicMesh.rotation.set(0.25, timeSec * 3.5, 0);
          break;
        }
      }
    }

    this.pickupsSeeded = true;

    this.itemBoxMesh.count = boxCount;
    this.itemBoxMesh.instanceMatrix.needsUpdate = true;
    this.itemEmblemMesh.count = boxCount;
    this.itemEmblemMesh.instanceMatrix.needsUpdate = true;
    this.itemBoxMat.uniforms.uTime.value = timeSec;
    this.itemEmblemMat.uniforms.uTime.value = timeSec;

    this.ringMesh.count = ringCount;
    this.ringMesh.instanceMatrix.needsUpdate = true;
    if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;

    this.shroomMesh.count = shroomCount;
    this.shroomMesh.instanceMatrix.needsUpdate = true;

    this.jewelMesh.count = jewelCount;
    this.jewelMesh.instanceMatrix.needsUpdate = true;

    this.gateMesh.count = gateCount;
    this.gateMesh.instanceMatrix.needsUpdate = true;
    if (this.gateMesh.instanceColor) this.gateMesh.instanceColor.needsUpdate = true;

    this.enemyMesh.count = enemyCount;
    this.enemyMesh.instanceMatrix.needsUpdate = true;

    if (!relicFound) {
      this.relicMesh.visible = false;
    }
  }

  /** Latex shreds + a snap flash where a balloon just burst. */
  private emitBalloonPop(x: number, y: number, z: number, slot: number, vx: number, vz: number): void {
    const c = BALLOON_RGB[slot % BALLOON_RGB.length];
    this.spawnHot(x, y, z, vx, 0, vz, 0.12, 0.42, 1.0, 1.0, 1.0, 1, HOT_FLASH, 0, 0, 0, 1.4);
    this.spawnHot(x, y, z, vx, 0, vz, 0.2, 0.5, c[0], c[1], c[2], 0.4, HOT_BURST, 0, 0, 0, 1.2, 0.6);
    for (let s = 0; s < 9; s++) {
      const ang = (s / 9) * Math.PI * 2 + this.rand();
      const spd = 2.4 + this.rand() * 2.6;
      this.spawnParticle(
        x,
        y,
        z,
        vx * 0.6 + Math.cos(ang) * spd,
        1.2 + this.rand() * 2.8,
        vz * 0.6 + Math.sin(ang) * spd,
        0.34 + this.rand() * 0.18,
        0.5,
        c[0],
        c[1],
        c[2],
        -11,
        1.5,
        0.35,
        1.8
      );
    }
  }

  /**
   * Battle HP balloons. Each balloon is a damped spring chasing its fanned-out rest pose above
   * the rear bumper, so the cluster lags, swings through corners and settles; the tether is a
   * short curve from the bumper to the knot. State lives in flat typed arrays (no allocations).
   */
  private syncBalloons(state: SimState, dt: number, alpha: number, timeSec: number): void {
    let count = 0;
    let verts = 0;
    const battle = state.mode === 'battle';
    const P = this.balloonPos;
    const V = this.balloonVel;
    const lp = this.balloonLinePos;
    const S = BALLOON_SCALE;
    for (let i = 0; i < state.karts.length && i < MAX_FX_KARTS; i++) {
      const k = state.karts[i];
      const live = battle && k.alive && !k.battleEliminated;
      const hp = live ? Math.min(BALLOONS_PER_KART, Math.max(0, k.hp | 0)) : 0;
      const prevHp = this.balloonPrevHp[i];
      if (hp === 0 && prevHp === 0) continue;

      // Every balloon just lost pops where it was floating
      for (let b = hp; b < prevHp; b++) {
        const slot = i * BALLOONS_PER_KART + b;
        if (this.balloonLive[slot] === 1) {
          this.emitBalloonPop(P[slot * 3], P[slot * 3 + 1], P[slot * 3 + 2], b, k.vx, k.vz);
        }
        this.balloonLive[slot] = 0;
      }
      this.balloonPrevHp[i] = hp;
      if (hp === 0) continue;

      this.setKartFrame(k, alpha);
      const fa = this.fa;
      const back = fa.rearZ - 0.1;
      const ax = this.fkX + this.fkFwdX * back;
      const ay = this.fkY + fa.rearY + BALLOON_ANCHOR_Y_OFFSET;
      const az = this.fkZ + this.fkFwdZ * back;
      // Strings tip forward over the seat at rest and stand upright at speed, so the cluster
      // never drifts back into the rear-view mirror camera
      const lean = 0.12 - Math.min(0.12, Math.abs(k.forwardSpeed) * 0.005);

      for (let b = 0; b < hp; b++) {
        const slot = i * BALLOONS_PER_KART + b;
        const o = slot * 3;
        const spread = (b - (hp - 1) * 0.5) * BALLOON_FAN_SPREAD;
        const phase = timeSec * 2.7 + b * 1.35 + k.id * 0.7;
        // Rest pose: fanned low behind the rear spoiler/bumper, clear of horizon & mirror
        const lat = spread + Math.cos(phase * 0.75) * 0.06;
        const dx = this.fkRightX * lat + this.fkFwdX * lean;
        const dz = this.fkRightZ * lat + this.fkFwdZ * lean;
        const len = (BALLOON_STRING_LEN + Math.sin(phase) * 0.05 - Math.abs(spread) * 0.14) / Math.hypot(dx, 1, dz);
        const tx = ax + dx * len;
        const ty = ay + len;
        const tz = az + dz * len;

        const ox = P[o] - tx;
        const oy = P[o + 1] - ty;
        const oz = P[o + 2] - tz;
        if (this.balloonLive[slot] === 0 || ox * ox + oy * oy + oz * oz > 36) {
          // First frame / respawn teleport: start at rest, moving with the kart
          P[o] = tx;
          P[o + 1] = ty;
          P[o + 2] = tz;
          V[o] = k.vx;
          V[o + 1] = 0;
          V[o + 2] = k.vz;
          this.balloonLive[slot] = 1;
        } else {
          V[o] += (-ox * 90 - (V[o] - k.vx) * 10) * dt;
          V[o + 1] += (-oy * 90 - V[o + 1] * 10) * dt;
          V[o + 2] += (-oz * 90 - (V[o + 2] - k.vz) * 10) * dt;
          P[o] += V[o] * dt;
          P[o + 1] += V[o + 1] * dt;
          P[o + 2] += V[o + 2] * dt;
        }
        // The string stays taut: never further from the bumper than its length
        let ex = P[o] - ax;
        let ey = Math.max(0.52, P[o + 1] - ay);
        let ez = P[o + 2] - az;
        let el = Math.hypot(ex, ey, ez);
        const maxLen = BALLOON_STRING_LEN * 1.06;
        if (el > maxLen) {
          const s = maxLen / el;
          ex *= s;
          ey *= s;
          ez *= s;
          el = maxLen;
        }
        P[o] = ax + ex;
        P[o + 1] = ay + ey;
        P[o + 2] = az + ez;

        // Teardrop points away from the bumper along its string
        this.balloonAxis.set(ex / el, ey / el, ez / el);
        const sq = Math.sin(phase * 2.3) * 0.035;
        this.dummy.position.set(P[o], P[o + 1], P[o + 2]);
        this.dummy.quaternion.setFromUnitVectors(BALLOON_UP, this.balloonAxis);
        this.dummy.scale.set(S * (1 - sq * 0.5), S * (1 + sq), S * (1 - sq * 0.5));
        this.dummy.updateMatrix();
        this.balloonMesh.setMatrixAt(count, this.dummy.matrix);
        const c = BALLOON_LIN[b % BALLOON_LIN.length];
        this.tmpCol.setRGB(c[0], c[1], c[2]);
        this.balloonMesh.setColorAt(count, this.tmpCol);
        count++;

        // Tether: bumper -> knot, bowed by the swing so it never reads as a rigid stick
        const knot = BALLOON_KNOT_Y * S * (1 + sq);
        const kx = P[o] + this.balloonAxis.x * knot;
        const ky = P[o + 1] + this.balloonAxis.y * knot;
        const kz = P[o + 2] + this.balloonAxis.z * knot;
        const bow = Math.sin(phase * 1.3) * 0.07;
        const cx = (ax + kx) * 0.5 + this.fkRightX * bow - (V[o] - k.vx) * 0.035;
        const cy = (ay + ky) * 0.5 - 0.05;
        const cz = (az + kz) * 0.5 + this.fkRightZ * bow - (V[o + 2] - k.vz) * 0.035;
        let px = ax;
        let py = ay;
        let pz = az;
        for (let sgm = 1; sgm <= BALLOON_STRING_SEGS; sgm++) {
          const t = sgm / BALLOON_STRING_SEGS;
          const u = 1 - t;
          const qx = u * u * ax + 2 * u * t * cx + t * t * kx;
          const qy = u * u * ay + 2 * u * t * cy + t * t * ky;
          const qz = u * u * az + 2 * u * t * cz + t * t * kz;
          lp[verts * 3] = px;
          lp[verts * 3 + 1] = py;
          lp[verts * 3 + 2] = pz;
          lp[verts * 3 + 3] = qx;
          lp[verts * 3 + 4] = qy;
          lp[verts * 3 + 5] = qz;
          verts += 2;
          px = qx;
          py = qy;
          pz = qz;
        }
      }
    }
    this.dummy.rotation.set(0, 0, 0);
    this.balloonMesh.count = count;
    this.balloonLines.visible = verts > 0;
    if (count > 0) {
      this.balloonMesh.instanceMatrix.needsUpdate = true;
      if (this.balloonMesh.instanceColor) this.balloonMesh.instanceColor.needsUpdate = true;
      this.balloonLineGeo.setDrawRange(0, verts);
      this.balloonLineAttr.needsUpdate = true;
    }
  }

  private syncProjectiles(
    projectiles: readonly PowerupEntity[],
    alpha: number,
    timeSec: number,
    emitTrails: boolean
  ): void {
    let orbCount = 0;
    let shardCount = 0;
    this.projFruitCounts.fill(0);
    this.dummy.rotation.order = 'XYZ';

    for (let i = 0; i < projectiles.length; i++) {
      const pr = projectiles[i];
      if (!pr.active) continue;

      const x = pr.prevX + (pr.x - pr.prevX) * alpha;
      const y = pr.prevY + (pr.y - pr.prevY) * alpha;
      const z = pr.prevZ + (pr.z - pr.prevZ) * alpha;
      const sc = Math.max(0.55, pr.radius * 1.05);

      // Distinct continuous projectile & powerup trails!
      if (emitTrails) {
        const py = y + 0.65;
        switch (pr.kind) {
          case 'pumpking':
          case 'pineapple': {
            const bright = this.rand() > 0.45;
            this.spawnParticle(
              x + (this.rand() - 0.5) * 0.35,
              py + (this.rand() - 0.5) * 0.25,
              z + (this.rand() - 0.5) * 0.35,
              -pr.vx * 0.14 + (this.rand() - 0.5) * 2.2,
              1.6 + this.rand() * 2.6,
              -pr.vz * 0.14 + (this.rand() - 0.5) * 2.2,
              0.24 + this.rand() * 0.16,
              0.72 + this.rand() * 0.3,
              1.0,
              bright ? 0.84 : 0.4,
              bright ? 0.18 : 0.06,
              -3.5,
              1.7
            );
            break;
          }
          case 'gelato': {
            if (this.rand() < 0.72) {
              const frosty = this.rand() > 0.35;
              this.spawnParticle(
                x + (this.rand() - 0.5) * 0.45,
                py + (this.rand() - 0.5) * 0.35,
                z + (this.rand() - 0.5) * 0.45,
                (this.rand() - 0.5) * 1.4,
                0.8 + this.rand() * 1.6,
                (this.rand() - 0.5) * 1.4,
                0.32 + this.rand() * 0.2,
                0.56 + this.rand() * 0.22,
                frosty ? 0.62 : 0.96,
                frosty ? 0.96 : 0.99,
                1.0,
                -1.2,
                1.0
              );
            }
            break;
          }
          case 'loconut': {
            const alt = this.rand() > 0.5;
            this.spawnParticle(
              x + (this.rand() - 0.5) * 0.3,
              py,
              z + (this.rand() - 0.5) * 0.3,
              -pr.vx * 0.18 + (this.rand() - 0.5) * 1.8,
              0.6 + this.rand() * 1.2,
              -pr.vz * 0.18 + (this.rand() - 0.5) * 1.8,
              0.22 + this.rand() * 0.14,
              0.72,
              1.0,
              alt ? 0.22 : 0.56,
              alt ? 0.78 : 0.14,
              -1.5,
              2.3
            );
            break;
          }
          case 'tomato': {
            if (this.rand() < 0.8) {
              this.spawnParticle(
                x + (this.rand() - 0.5) * 0.28,
                py,
                z + (this.rand() - 0.5) * 0.28,
                -pr.vx * 0.12 + (this.rand() - 0.5) * 2.4,
                1.4 + this.rand() * 2.2,
                -pr.vz * 0.12 + (this.rand() - 0.5) * 2.4,
                0.24 + this.rand() * 0.14,
                0.58,
                0.98,
                0.14 + this.rand() * 0.18,
                0.22,
                -13.5,
                1.3
              );
            }
            break;
          }
          case 'greenMelon': {
            const bright = this.rand() > 0.55;
            this.spawnParticle(
              x,
              py,
              z,
              -pr.vx * 0.22 + (this.rand() - 0.5) * 1.5,
              0.4 + this.rand() * 0.8,
              -pr.vz * 0.22 + (this.rand() - 0.5) * 1.5,
              0.18 + this.rand() * 0.1,
              0.66,
              bright ? 0.68 : 0.16,
              1.0,
              bright ? 0.76 : 0.42,
              -1.0,
              2.6
            );
            break;
          }
          case 'shard':
          case 'bossHazard': {
            if (this.rand() < 0.65) {
              const isBoss = pr.kind === 'bossHazard';
              this.spawnParticle(
                x,
                py,
                z,
                (this.rand() - 0.5) * 2.0,
                1.0 + this.rand() * 1.6,
                (this.rand() - 0.5) * 2.0,
                0.22,
                0.62,
                isBoss ? 1.0 : 0.78,
                isBoss ? 0.18 : 0.34,
                isBoss ? 0.32 : 1.0,
                -3.0,
                1.6
              );
            }
            break;
          }
          case 'shockwave': {
            if (this.rand() < 0.7) {
              this.spawnParticle(
                x + (this.rand() - 0.5) * 0.6,
                py,
                z + (this.rand() - 0.5) * 0.6,
                -pr.vx * 0.15,
                1.2,
                -pr.vz * 0.15,
                0.2,
                0.65,
                0.26,
                0.94,
                1.0,
                -2.0,
                2.0
              );
            }
            break;
          }
        }
      }

      const fruit =
        pr.kind === 'greenMelon'
          ? FRUIT_MELON
          : pr.kind === 'pineapple'
            ? FRUIT_PINEAPPLE
            : pr.kind === 'loconut'
              ? FRUIT_COCONUT
              : pr.kind === 'pumpking'
                ? FRUIT_PUMPKIN
                : pr.kind === 'tomato'
                  ? FRUIT_TOMATO
                  : pr.kind === 'gelato'
                    ? FRUIT_GELATO
                    : -1;
      if (fruit >= 0) {
        const fc = this.projFruitCounts[fruit];
        if (fc >= MAX_PROJECTILES) continue;
        if (fruit === FRUIT_GELATO) {
          // Stays upright (it is a cone of ice cream): a happy wobble instead of a tumble
          this.dummy.position.set(x, y + 1.0, z);
          this.dummy.rotation.set(Math.sin(timeSec * 7 + i) * 0.16, pr.yaw + timeSec * 3, Math.cos(timeSec * 6 + i) * 0.16);
          this.dummy.scale.setScalar(sc * 0.82);
        } else if (fruit === FRUIT_PINEAPPLE || fruit === FRUIT_PUMPKIN) {
          // Crown / carved face stay readable: spin about the vertical with a lean
          this.dummy.position.set(x, y + 0.7, z);
          this.dummy.rotation.set(0.28, pr.yaw + timeSec * 5, 0);
          this.dummy.scale.setScalar(sc);
        } else {
          this.dummy.position.set(x, y + 0.65, z);
          this.dummy.rotation.set(timeSec * 6, pr.yaw + timeSec * 4, 0);
          this.dummy.scale.setScalar(sc);
        }
        this.dummy.updateMatrix();
        this.projFruitMeshes[fruit].setMatrixAt(fc, this.dummy.matrix);
        this.projFruitCounts[fruit] = fc + 1;
      } else if (pr.kind === 'shard' || pr.kind === 'bossHazard') {
        if (shardCount >= MAX_PROJECTILES) continue;
        this.dummy.position.set(x, y + 0.65, z);
        this.dummy.rotation.set(timeSec * 4, pr.yaw + timeSec * 3, 0);
        this.dummy.scale.setScalar(sc);
        this.dummy.updateMatrix();
        this.projShardMesh.setMatrixAt(shardCount, this.dummy.matrix);
        if (pr.kind === 'bossHazard') this.tmpCol.set('#ff1c4a');
        else this.tmpCol.set('#c44bff');
        this.projShardMesh.setColorAt(shardCount, this.tmpCol);
        shardCount++;
      } else {
        if (orbCount >= MAX_PROJECTILES) continue;
        this.dummy.position.set(x, y + 0.65, z);
        this.dummy.rotation.set(timeSec * 6, pr.yaw + timeSec * 4, 0);
        this.dummy.scale.set(sc, pr.kind === 'shockwave' ? 0.25 : sc, sc);
        this.dummy.updateMatrix();
        this.projOrbMesh.setMatrixAt(orbCount, this.dummy.matrix);

        if (pr.kind === 'shockwave') this.tmpCol.set('#40f0ff');
        else this.tmpCol.set('#ffffff');
        this.projOrbMesh.setColorAt(orbCount, this.tmpCol);
        orbCount++;
      }
    }

    for (let f = 0; f < FRUIT_KINDS; f++) {
      const mesh = this.projFruitMeshes[f];
      mesh.count = this.projFruitCounts[f];
      mesh.instanceMatrix.needsUpdate = true;
    }

    this.projOrbMesh.count = orbCount;
    this.projOrbMesh.instanceMatrix.needsUpdate = true;
    if (this.projOrbMesh.instanceColor) this.projOrbMesh.instanceColor.needsUpdate = true;

    this.projShardMesh.count = shardCount;
    this.projShardMesh.instanceMatrix.needsUpdate = true;
    if (this.projShardMesh.instanceColor) this.projShardMesh.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.skidMarks.dispose();
    this.particleGeo.dispose();
    this.particleMat.dispose();
    this.shockwaveGeo.dispose();
    this.shockwaveMat.dispose();
    this.hotGeo.dispose();
    this.hotMat.dispose();
    this.dustGeo.dispose();
    this.dustMat.dispose();
    this.propMat.dispose();
    this.itemEmblemTex.dispose();
    this.itemEmblemGeo.dispose();
    this.itemEmblemMat.dispose();
    this.itemBoxGeo.dispose();
    this.itemBoxMat.dispose();
    this.ringGeo.dispose();
    this.shroomGeo.dispose();
    this.jewelGeo.dispose();
    this.gateGeo.dispose();
    this.enemyGeo.dispose();
    this.relicGeo.dispose();
    this.balloonGeo.dispose();
    this.balloonLineGeo.dispose();
    this.balloonLineMat.dispose();
    for (const geo of this.projFruitGeos) geo.dispose();
    this.projOrbTex.dispose();
    this.bossCoreGeo.dispose();
    this.bossCoreMat.dispose();
    this.bossRingGeo.dispose();
    this.bossRingMat.dispose();
    this.projOrbGeo.dispose();
    this.projOrbMat.dispose();
    this.projShardGeo.dispose();
    this.projShardMat.dispose();
  }
}
