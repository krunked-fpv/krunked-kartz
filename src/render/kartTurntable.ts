// ============================================================================
// Krunked Kartz — Character Select 3D Arcade turntable
// ----------------------------------------------------------------------------
// A tiny, lazily created WebGLRenderer (reused across Character Select visits)
// that spins the picked racer's real 3D rig on the showcase pedestal, using the
// exact same toon/outline KartModelManager the race renderer uses. A fresh pick
// gets a short podium hop + wave, then a gentle idle steer sway. Framing fits the
// tallest rig (monster buggy + horned helmet) mid-hop inside the 112 px stage.
//
// Where WebGL / DOM is unavailable getCanvas() returns null and callers keep the
// crisp 25-angle 2D sprite turntable.
//
// The rig stands on a collectible-figure display stage drawn in the same pass:
// an inked pedestal with a two-tone neon chase band, a dark mirror-glass top
// that shows a real mirrored-kart reflection (a second, y-flipped rig under the
// glass, clipped to the disc by a depth-only floor mask), and a cool / warm pair
// of studio rim-light cones + backdrop halo matching the 'studio' cel palette.
// Everything is built once; rendering allocates nothing.
// ============================================================================

import * as THREE from 'three';
import { GroundType, type CharacterDef } from '../contracts/index.js';
import { KartModelManager, type KartAnimView } from './kartModels.js';
import { CEL_INK_HEX, HERO_CEL_PALETTES, disposeStudioEnvironment } from './kartGlbLoader.js';

/** Seconds of podium hop + wave right after a racer is picked. */
export const SHOWCASE_CELEBRATE_SEC = 1.4;
/** Turntable spin rate (rad/s): a full lap in ~7 s. */
export const SHOWCASE_SPIN_RATE = 0.9;

/** Neutral idle kart parked at the origin, facing +Z. */
export function createShowcaseKartView(): KartAnimView {
  return {
    id: 0,
    slot: 0,
    x: 0,
    y: 0,
    z: 0,
    prevX: 0,
    prevY: 0,
    prevZ: 0,
    yaw: 0,
    prevYaw: 0,
    pitch: 0,
    roll: 0,
    forwardSpeed: 0,
    grounded: true,
    groundType: GroundType.Road,
    splineT: 0,
    visualSteer: 0,
    visualLean: 0,
    driftState: 'none',
    driftTier: 0,
    driftAngleOffset: 0,
    boostTier: 0,
    boostTimer: 0,
    goldenTimer: 0,
    invulnTimer: 0,
    hitFlashTimer: 0,
    spinoutTimer: 0,
    squishTimer: 0,
    squashY: 1,
    shakeOffset: 0,
    slipstreamActive: false,
    startRevCharge: 0,
    tireFlickerFrame: 0,
    trickAnimTimer: 0,
    trickLandingBoostPending: false,
    finished: false,
    rank: 2,
  };
}

/** Drives the showcase pose from the time since the racer was picked. */
export function applyShowcaseTiming(view: KartAnimView, sincePickSec: number): void {
  const celebrating = sincePickSec < SHOWCASE_CELEBRATE_SEC;
  view.finished = celebrating;
  view.rank = 2; // podium hop + wave at the gentler 2nd-place height (fits the small stage)
  view.visualSteer = celebrating ? 0 : Math.sin(sincePickSec * 1.7) * 0.3;
  view.visualLean = view.visualSteer * 0.5;
}


// ============================================================================
// SHOWCASE STAGE (shared by Character Select, the Results Podium and the Trophy Room)
// ============================================================================

const STAGE_GLOSS_VERT = /* glsl */ `
uniform float uInvRadius;
varying vec2 vLocal;
varying float vNear;
varying float vSide;
void main() {
  vLocal = position.xz * uInvRadius;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec3 wc = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec2 toCam = cameraPosition.xz - wc.xz;
  toCam /= max(length(toCam), 0.0001);
  vec2 rel = (wp.xz - wc.xz) * uInvRadius;
  vNear = dot(rel, toCam);                      // +1 = lip nearest the camera
  vSide = dot(rel, vec2(toCam.y, -toCam.x));    // +1 = camera-right
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const STAGE_GLOSS_FRAG = /* glsl */ `
uniform vec3 uGlass;
uniform vec3 uInk;
uniform vec3 uRimA;
uniform vec3 uRimB;
uniform vec2 uRing;
uniform float uGlassAlpha;
uniform float uPips;
uniform float uTime;
varying vec2 vLocal;
varying float vNear;
varying float vSide;
void main() {
  float r = length(vLocal);
  float aa = fwidth(r) * 0.75 + 0.0005;
  vec3 tone = mix(uRimB, uRimA, smoothstep(-0.04, 0.04, vSide));

  // Dark mirror glass: clear in the middle, fogging toward the camera-side lip
  // (deep reflections are seen through that lip, so they fade out with depth)
  float fog = smoothstep(0.1, 1.0, vNear);
  float alpha = mix(uGlassAlpha, 0.97, fog * fog);
  vec3 col = uGlass * mix(1.45, 1.0, smoothstep(0.5 - aa, 0.5 + aa, r));
  float side = abs(vSide);
  col += tone * (smoothstep(0.34, 0.38, side) * 0.07 + smoothstep(0.66, 0.7, side) * 0.08);

  // Hard-edged lacquer glints (two diagonal cel streaks)
  float d = vSide * 0.62 - vNear * 0.78;
  float da = fwidth(d) * 0.75 + 0.0005;
  float glint = (smoothstep(0.08 - da, 0.08 + da, d) - smoothstep(0.22 - da, 0.22 + da, d)) * 0.6
    + (smoothstep(0.29 - da, 0.29 + da, d) - smoothstep(0.33 - da, 0.33 + da, d)) * 0.4;
  col += vec3(0.5, 0.58, 0.72) * glint * 0.22;
  alpha = min(1.0, alpha + glint * 0.1);

  // Inked lip + two-tone neon chase ring
  float ang = atan(vLocal.x, vLocal.y + 0.000001);
  float seg = fract(ang * 0.15915494 * uPips - uTime * 0.6);
  float chase = uPips < 0.5 ? 0.55 : smoothstep(0.0, 0.1, seg) * (1.0 - smoothstep(0.4, 0.5, seg));
  float ring = smoothstep(uRing.x - aa, uRing.x + aa, r) - smoothstep(uRing.y - aa, uRing.y + aa, r);
  float ink = smoothstep(uRing.x - 0.03 - aa, uRing.x - 0.03 + aa, r);
  col = mix(col, uInk, ink);
  col = mix(col, tone * (0.8 + 0.55 * chase), ring);
  alpha = max(alpha, ink);
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}
`;

const STAGE_WALL_VERT = /* glsl */ `
varying vec2 vUv;
varying float vSide;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec3 wc = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec2 toCam = cameraPosition.xz - wc.xz;
  toCam /= max(length(toCam), 0.0001);
  vec2 rel = wp.xz - wc.xz;
  rel /= max(length(rel), 0.0001);
  vSide = dot(rel, vec2(toCam.y, -toCam.x));
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const STAGE_WALL_FRAG = /* glsl */ `
uniform vec3 uInk;
uniform vec3 uRimA;
uniform vec3 uRimB;
uniform float uPips;
uniform float uTime;
varying vec2 vUv;
varying float vSide;
void main() {
  float aa = fwidth(vUv.y) * 0.75 + 0.001;
  float band = smoothstep(0.24 - aa, 0.24 + aa, vUv.y) - smoothstep(0.76 - aa, 0.76 + aa, vUv.y);
  float seg = fract(vUv.x * uPips - uTime * 0.6);
  float chase = smoothstep(0.0, 0.1, seg) * (1.0 - smoothstep(0.4, 0.5, seg));
  vec3 tone = mix(uRimB, uRimA, smoothstep(-0.04, 0.04, vSide));
  gl_FragColor = vec4(mix(uInk, tone * (0.8 + 0.55 * chase), band), 1.0);
  #include <colorspace_fragment>
}
`;

const STAGE_GLOW_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** Rim-light cone: lamp hot-spot at uv.y = 1, stepped core + halo widening toward uv.y = 0. */
const STAGE_BEAM_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
uniform float uAspect;
uniform float uPhase;
uniform float uTime;
varying vec2 vUv;
void main() {
  float along = 1.0 - vUv.y;
  float across = abs(vUv.x - 0.5) * 2.0 / mix(0.16, 1.0, along);
  float core = 1.0 - smoothstep(0.3, 0.36, across);
  float halo = 1.0 - smoothstep(0.78, 0.96, across);
  float fade = smoothstep(0.0, 0.05, along) * (1.0 - smoothstep(0.5, 0.96, along));
  float lamp = 1.0 - smoothstep(0.03, 0.05, length(vec2((vUv.x - 0.5) * uAspect, along - 0.05)));
  float flick = 0.9 + 0.1 * sin(uTime * 2.3 + uPhase);
  float alpha = (halo * 0.42 + core * 0.58) * fade * uAlpha * flick + lamp * 0.8;
  gl_FragColor = vec4(uColor, min(1.0, alpha));
  #include <colorspace_fragment>
}
`;

/** Two-step backdrop halo, cool on camera-right and warm on camera-left. */
const STAGE_HALO_FRAG = /* glsl */ `
uniform vec3 uRimA;
uniform vec3 uRimB;
uniform float uAlpha;
uniform float uTime;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float aa = fwidth(r) * 0.75 + 0.0005;
  float pulse = 0.92 + 0.08 * sin(uTime * 1.7);
  float inner = 1.0 - smoothstep(0.46 - aa, 0.46 + aa, r);
  float outer = 1.0 - smoothstep(0.8, 0.98, r);
  vec3 tone = mix(uRimB, uRimA, smoothstep(-0.25, 0.25, p.x));
  gl_FragColor = vec4(tone, (inner * 0.55 + outer * 0.45) * uAlpha * pulse);
  #include <colorspace_fragment>
}
`;

/** Deep navy mirror glass (never pure black, like the ink). */
const STAGE_GLASS_HEX = 0x0b1233;

export interface StageGlossOptions {
  /** Neon ring inner / outer edge as fractions of the disc radius (ink fills the rest of the lip). */
  ringInner: number;
  ringOuter: number;
  /** Glass opacity at the mirror-clear centre (lower = stronger reflection). */
  glassAlpha: number;
  /** Chase-light segments around the neon ring (0 = steady ring). */
  pips: number;
}

/**
 * Mirror-glass stage top for a y-up disc of `radius` (geometry in the local XZ
 * plane): inked lip, two-tone studio neon ring and hard cel glints over a
 * translucent dark glass that lets a mirrored rig underneath read as a crisp
 * reflection. Writes depth so anything drawn later under the glass stays hidden.
 * Animate with `material.uniforms.uTime.value`.
 */
export function createStageGlossMaterial(radius: number, opts: Partial<StageGlossOptions> = {}): THREE.ShaderMaterial {
  const studio = HERO_CEL_PALETTES.studio;
  return new THREE.ShaderMaterial({
    vertexShader: STAGE_GLOSS_VERT,
    fragmentShader: STAGE_GLOSS_FRAG,
    transparent: true,
    depthWrite: true,
    uniforms: {
      uInvRadius: { value: 1 / Math.max(1e-3, radius) },
      uGlass: { value: new THREE.Color().setHex(STAGE_GLASS_HEX) },
      uInk: { value: new THREE.Color().setHex(CEL_INK_HEX) },
      uRimA: { value: new THREE.Color().setHex(studio.rimA) },
      uRimB: { value: new THREE.Color().setHex(studio.rimB) },
      uRing: { value: new THREE.Vector2(opts.ringInner ?? 0.76, opts.ringOuter ?? 0.9) },
      uGlassAlpha: { value: opts.glassAlpha ?? 0.5 },
      uPips: { value: opts.pips ?? 12 },
      uTime: { value: 0 },
    },
  });
}

/**
 * A second rig manager used purely as the mirror image under a glass stage top:
 * pose it with the same view as the real one and flip its root about the floor
 * plane (`root.scale.y < 0`). Geometry / textures stay shared through the hero
 * library and rig cache. Its contact shadows are parked on an unrendered layer
 * (a mirror shows the kart, not a second shadow).
 */
export function createReflectionKartModels(label: string): KartModelManager {
  const reflection = new KartModelManager({ label });
  reflection.root.name = 'kart-models-3d-reflection';
  for (const child of reflection.root.children) {
    if ((child as THREE.Mesh).isMesh) child.layers.set(1);
  }
  reflection.setVisible(true);
  return reflection;
}

/** Stage radius / pedestal drop (world metres): sized to sit inside the square 30-degree showcase frustum. */
const STAGE_RADIUS = 1.24;
const STAGE_DROP = 0.07;
const STAGE_SEGMENTS = 48;
const STAGE_PIPS = 12;
/** Podium plinths are a touch smaller so the glass lip never reaches the place lettering below. */
const PODIUM_STAGE_SCALE = 0.85;

/** Display stage under the showcase rig. Pure Three.js objects (safe to build without WebGL / DOM). */
class ShowcaseStage {
  readonly root = new THREE.Group();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly timed: THREE.ShaderMaterial[] = [];

  constructor() {
    const studio = HERO_CEL_PALETTES.studio;
    const ink = new THREE.Color().setHex(CEL_INK_HEX);
    const rimA = new THREE.Color().setHex(studio.rimA);
    const rimB = new THREE.Color().setHex(studio.rimB);
    this.root.name = 'showcase-stage';

    // Depth-only floor mask: hides the mirrored rig everywhere except through the glass top
    const maskGeo = new THREE.RingGeometry(STAGE_RADIUS * 0.96, 60, STAGE_SEGMENTS, 1);
    maskGeo.rotateX(-Math.PI / 2);
    const maskMat = new THREE.MeshBasicMaterial({ colorWrite: false });
    const mask = new THREE.Mesh(maskGeo, maskMat);
    mask.position.y = -STAGE_DROP;
    mask.renderOrder = -100; // before every opaque rig mesh
    mask.frustumCulled = false;
    this.root.add(mask);

    // Inked pedestal wall with the neon chase band
    const wallGeo = new THREE.CylinderGeometry(STAGE_RADIUS, STAGE_RADIUS, STAGE_DROP, STAGE_SEGMENTS, 1, true);
    const wallMat = new THREE.ShaderMaterial({
      vertexShader: STAGE_WALL_VERT,
      fragmentShader: STAGE_WALL_FRAG,
      uniforms: {
        uInk: { value: ink },
        uRimA: { value: rimA },
        uRimB: { value: rimB },
        uPips: { value: STAGE_PIPS },
        uTime: { value: 0 },
      },
    });
    const wall = new THREE.Mesh(wallGeo, wallMat);
    wall.position.y = -STAGE_DROP * 0.5;
    this.root.add(wall);

    // Mirror-glass top (drawn first among the transparents, writes depth)
    const topGeo = new THREE.CircleGeometry(STAGE_RADIUS, STAGE_SEGMENTS);
    topGeo.rotateX(-Math.PI / 2);
    const topMat = createStageGlossMaterial(STAGE_RADIUS, { pips: STAGE_PIPS });
    const top = new THREE.Mesh(topGeo, topMat);
    top.renderOrder = -1;
    this.root.add(top);

    // Studio rim-light cones behind the rig: warm kicker from camera-left, cool key from camera-right
    const beamW = 1.5;
    const beamH = 2.64;
    const beamGeo = new THREE.PlaneGeometry(beamW, beamH);
    const beam = (color: THREE.Color, sign: 1 | -1, alpha: number, phase: number): void => {
      const mat = new THREE.ShaderMaterial({
        vertexShader: STAGE_GLOW_VERT,
        fragmentShader: STAGE_BEAM_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uColor: { value: color },
          uAlpha: { value: alpha },
          uAspect: { value: beamW / beamH },
          uPhase: { value: phase },
          uTime: { value: 0 },
        },
      });
      const mesh = new THREE.Mesh(beamGeo, mat);
      // Lamp at (sign * 1.2, 2.5), throw crossing just past the stage centre
      mesh.position.set(sign * 0.475, 1.4, -1.3);
      mesh.rotation.z = -sign * 0.583;
      this.root.add(mesh);
      this.disposables.push(mat);
      this.timed.push(mat);
    };
    beam(rimB, -1, 0.2, 0);
    beam(rimA, 1, 0.22, 2.1);

    // Two-tone backdrop halo
    const haloGeo = new THREE.PlaneGeometry(2.3, 2.3);
    const haloMat = new THREE.ShaderMaterial({
      vertexShader: STAGE_GLOW_VERT,
      fragmentShader: STAGE_HALO_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uRimA: { value: rimA },
        uRimB: { value: rimB },
        uAlpha: { value: 0.13 },
        uTime: { value: 0 },
      },
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.set(0, 1.0, -1.6);
    this.root.add(halo);

    // Rim lights: crisp cel glints on hero .glb paint (the toon rigs light themselves)
    const cool = new THREE.DirectionalLight(rimA, 1.5);
    cool.position.set(3.6, 3.0, -4.2);
    const warm = new THREE.DirectionalLight(rimB, 1.2);
    warm.position.set(-3.6, 2.2, -3.6);
    this.root.add(cool, warm);

    this.disposables.push(maskGeo, maskMat, wallGeo, wallMat, topGeo, topMat, beamGeo, haloGeo, haloMat);
    this.timed.push(wallMat, topMat, haloMat);
  }

  update(timeSec: number, scale = 1): void {
    this.root.scale.setScalar(scale);
    for (let i = 0; i < this.timed.length; i++) this.timed[i].uniforms.uTime.value = timeSec;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    this.timed.length = 0;
    this.root.clear();
  }
}

export interface PodiumRacer {
  character: CharacterDef;
  rank: number;
  anchor: HTMLElement;
}

const TURNTABLE_CSS_PX = 112;
/** Hero ink keyline weight on the small showcase canvases (the kart is ~60 px wide at 1x). */
const SHOWCASE_INK_WEIGHT = 1.4;

export class KartTurntable {
  private renderer: THREE.WebGLRenderer | null = null;
  private failed = false;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(30, 1, 0.1, 40);
  private readonly models = new KartModelManager({ label: 'turntable' });
  /** Mirrored twin of the showcase rig under the glass stage top (only where WebGL exists). */
  private reflection: KartModelManager | null = null;
  private readonly stage = new ShowcaseStage();
  private readonly view = createShowcaseKartView();
  private readonly podiumView = createShowcaseKartView();
  private readonly camPos = new THREE.Vector3();
  private tick = 0;
  private timeSec = 0;
  private sincePick = 0;
  private spin = -0.75;
  private charId = '';
  private pixelSize = 0;

  constructor() {
    this.scene.add(this.stage.root);
    this.scene.add(this.models.root);
    this.models.setVisible(true);
    this.models.setInkWeight(SHOWCASE_INK_WEIGHT);
    this.camera.position.set(0, 1.6, 6.0);
    this.camera.lookAt(0, 1.1, 0);
    this.camera.updateMatrixWorld();
    this.camPos.copy(this.camera.position);
  }

  /** The shared WebGL canvas (created on first call), or null if WebGL is unavailable. */
  getCanvas(): HTMLCanvasElement | null {
    if (this.renderer) {
      return this.renderer.getContext().isContextLost() ? null : this.renderer.domElement;
    }
    if (this.failed || typeof document === 'undefined') return null;
    try {
      const renderer = new THREE.WebGLRenderer({
        antialias: false,
        alpha: true,
        powerPreference: 'low-power',
        preserveDrawingBuffer: false,
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setClearColor(0x000000, 0);
      this.renderer = renderer;
      // Hero .glb karts: kart-only studio PMREM env for this small context (Select + Podium)
      this.models.setStudioRenderer(renderer);
      // Real floor reflection: an identical rig posed from the same view, flipped about y = 0
      const reflection = createReflectionKartModels('turntable-reflection');
      reflection.root.scale.y = -1;
      reflection.setInkWeight(SHOWCASE_INK_WEIGHT);
      reflection.setStudioRenderer(renderer);
      this.scene.add(reflection.root);
      this.reflection = reflection;
      this.resize(TURNTABLE_CSS_PX);
      return renderer.domElement;
    } catch {
      this.failed = true;
      return null;
    }
  }

  /** Matches the drawing buffer to the canvas' on-screen size in whole device pixels (crisp). */
  resize(cssPx: number): void {
    if (!this.renderer) return;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const px = Math.max(48, Math.min(512, Math.round(Math.max(24, cssPx) * dpr)));
    if (px === this.pixelSize) return;
    this.pixelSize = px;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(px, px, false);
  }

  /** Restart the pick celebration and turntable angle (call when a new racer is shown). */
  showRacer(char: CharacterDef): void {
    if (char.id === this.charId) return;
    this.charId = char.id;
    this.sincePick = 0;
    this.spin = -0.75;
  }

  render(char: CharacterDef, dtSec: number): void {
    this.showRacer(char);
    const dt = Math.max(0.001, Math.min(0.05, dtSec));
    this.timeSec += dt;
    this.sincePick += dt;
    this.spin = (this.spin + dt * SHOWCASE_SPIN_RATE) % (Math.PI * 2);
    this.tick++;
    applyShowcaseTiming(this.view, this.sincePick);
    this.models.poseShowcase(char, this.view, this.tick, this.timeSec, dt);
    this.models.root.rotation.y = this.spin;
    this.models.root.updateMatrixWorld();
    this.models.orientForCamera(this.camPos, -1, 0);
    const reflection = this.reflection;
    if (reflection) {
      reflection.poseShowcase(char, this.view, this.tick, this.timeSec, dt);
      reflection.root.rotation.y = this.spin;
      reflection.orientForCamera(this.camPos, -1, 0);
    }
    this.stage.update(this.timeSec);
    if (!this.renderer || this.renderer.getContext().isContextLost()) return;
    this.renderer.render(this.scene, this.camera);
  }

  /** One transparent stage, three live viewports. No canvas readback or extra GL contexts. */
  renderPodium(racers: readonly PodiumRacer[], dtSec: number): void {
    const gl = this.renderer;
    if (!gl || gl.getContext().isContextLost()) return;
    const bounds = gl.domElement.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(bounds.width * dpr);
    const height = Math.round(bounds.height * dpr);
    if (gl.domElement.width !== width || gl.domElement.height !== height) {
      gl.setSize(width, height, false);
      this.pixelSize = 0; // next character pick restores its square drawing buffer
    }
    const dt = Math.min(.05, dtSec);
    this.timeSec += dt;
    this.tick++;
    this.charId = '';
    const view = this.podiumView;
    view.finished = true;
    const reflection = this.reflection;
    this.stage.update(this.timeSec, PODIUM_STAGE_SCALE);
    gl.autoClear = false;
    gl.clear();
    for (const racer of racers) {
      // Follow the staggered CSS rise and any compact-layout reflow.
      const rect = racer.anchor.getBoundingClientRect();
      const size = Math.round(rect.width * dpr);
      gl.setViewport(Math.round((rect.left - bounds.left) * dpr),
        Math.round((bounds.bottom - rect.bottom) * dpr), size, size);
      view.rank = racer.rank;
      view.id = view.slot = racer.rank;
      const inward = racer.rank === 2 ? .52 : racer.rank === 3 ? -.52 : -.18;
      const yaw = inward + Math.sin(this.timeSec * 1.35 + racer.rank) * .19;
      if (reflection) {
        reflection.poseShowcase(racer.character, view, this.tick, this.timeSec, dt);
        reflection.root.rotation.y = yaw;
        reflection.orientForCamera(this.camPos);
      }
      this.models.poseShowcase(racer.character, view, this.tick, this.timeSec, dt);
      this.models.root.rotation.y = yaw;
      this.models.orientForCamera(this.camPos);
      gl.render(this.scene, this.camera);
    }
    gl.autoClear = true;
    gl.setViewport(0, 0, width, height);
  }

  dispose(): void {
    this.models.dispose();
    this.reflection?.root.removeFromParent();
    this.reflection?.dispose();
    this.reflection = null;
    this.stage.dispose();
    if (this.renderer) {
      disposeStudioEnvironment(this.renderer);
      this.renderer.dispose();
      this.renderer.forceContextLoss();
      this.renderer.domElement.remove();
      this.renderer = null;
    }
  }
}
