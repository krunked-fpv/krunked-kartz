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
// ============================================================================

import * as THREE from 'three';
import { GroundType, type CharacterDef } from '../contracts/index.js';
import { KartModelManager, type KartAnimView } from './kartModels.js';
import { disposeStudioEnvironment } from './kartGlbLoader.js';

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

export interface PodiumRacer {
  character: CharacterDef;
  rank: number;
  anchor: HTMLElement;
}

const TURNTABLE_CSS_PX = 112;

export class KartTurntable {
  private renderer: THREE.WebGLRenderer | null = null;
  private failed = false;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(30, 1, 0.1, 40);
  private readonly models = new KartModelManager({ label: 'turntable' });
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
    this.scene.add(this.models.root);
    this.models.setVisible(true);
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
      this.models.poseShowcase(racer.character, view, this.tick, this.timeSec, dt);
      const inward = racer.rank === 2 ? .52 : racer.rank === 3 ? -.52 : -.18;
      this.models.root.rotation.y = inward + Math.sin(this.timeSec * 1.35 + racer.rank) * .19;
      this.models.orientForCamera(this.camPos);
      gl.render(this.scene, this.camera);
    }
    gl.autoClear = true;
    gl.setViewport(0, 0, width, height);
  }

  dispose(): void {
    this.models.dispose();
    if (this.renderer) {
      disposeStudioEnvironment(this.renderer);
      this.renderer.dispose();
      this.renderer.forceContextLoss();
      this.renderer.domElement.remove();
      this.renderer = null;
    }
  }
}
