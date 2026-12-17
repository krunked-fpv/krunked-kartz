// ============================================================================
// KRUNKED KARTZ — MAIN WEBGL2 GAME RENDERER
// Orchestrates procedural multi-era skybox, 3D track/arena scenes, 25-angle
// kart billboards + pmap/LUT shader, pooled InstancedMesh VFX/entities,
// 1P-4P split-screen scissor viewports, rear-view mirror inset, retro320 /
// retro240 crisp pixelated scaling, and the 3D Trophy Room showroom!
// ============================================================================

import * as THREE from 'three';
import {
  CAMERA_CONFIG,
  MAX_LOCAL_PLAYERS,
  type ArenaDef,
  type CharacterDef,
  type EraId,
  type KartState,
  type KartStyle,
  type RenderSettings,
  type ResolutionMode,
  type SimState,
  type TrackDef,
  type TrackTheme,
  type TrophyRank,
} from '../contracts/index.js';
import { type CompiledTrack } from '../contracts/splineMath.js';
import type { PackManager } from '../assets/packManager.js';
import { ProceduralSkybox } from './skybox.js';
import {
  buildArenaScene,
  buildTrackScene,
  setWorldInkViewport,
  type SceneGeometryHandle,
} from './trackMesh.js';
import { KartSpriteManager } from './kartSprites.js';
import { KartModelManager, resolveEffectiveKartStyle } from './kartModels.js';
import { disposeStudioEnvironment } from './kartGlbLoader.js';
import { VfxAndEntityPool } from './vfxPool.js';
import { CameraRig, TrickLandingTracker } from './cameraRig.js';
import { TrophyRoomScene } from './trophyScene.js';

interface ViewportRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Rear-view mirror FOV relative to the base chase FOV (negative = mild telephoto). */
const MIRROR_FOV_OFFSET_DEG = -4;

const DEFAULT_THEME: TrackTheme = {
  skyTop: '#1c4ed8',
  skyHorizon: '#8fd3ff',
  skyBottom: '#3c7a47',
  fogColor: '#8fd3ff',
  fogNear: 120,
  fogFar: 480,
  roadColor: '#363b4d',
  roadAltColor: '#2e3342',
  roadLineColor: '#f5f7ff',
  curbA: '#e82c46',
  curbB: '#fafbff',
  offroadColor: '#39a845',
  offroadAltColor: '#2f8f3b',
  wallColor: '#485069',
  wallAccent: '#ffd43b',
  ambientLight: '#9cb4e0',
  sunColor: '#fff5d6',
  accentGlow: '#00e5ff',
};

/**
 * Per-era cel light rig. The world's toon ramp snaps the sun into hard bands, so each
 * era gets a punchy key over a trimmed ambient / sky fill; shaded faces pick up the era's
 * cool ink fill in the material instead. Elevation stays >= 40 deg so flat ground and
 * roads banked / sloped up to ~19 deg away from the sun still sit in the fully lit band
 * (no band edge crawling across the asphalt). Azimuth follows the sky shader's sun.
 */
interface EraLightRig {
  readonly ambient: number;
  readonly hemi: number;
  readonly sun: number;
  /** Sun elevation above the horizon, degrees. */
  readonly sunElevDeg: number;
}

const ERA_LIGHT_RIGS: Readonly<Record<EraId, EraLightRig>> = {
  // Electric key raking across the neon grid
  vr: { ambient: 0.5, hemi: 0.42, sun: 1.3, sunElevDeg: 44 },
  // High, clean 16-bit noon
  super16: { ambient: 0.54, hemi: 0.5, sun: 1.45, sunElevDeg: 58 },
  // Low hot sunset key
  advance: { ambient: 0.5, hemi: 0.46, sun: 1.5, sunElevDeg: 40 },
  // Crisp stadium daylight
  ultra64: { ambient: 0.54, hemi: 0.52, sun: 1.5, sunElevDeg: 52 },
};

/** Sky shader sun azimuth (atan2(0.28, 0.92)): world key light comes from the painted sun. */
const SUN_AZIMUTH_RAD = Math.atan2(0.28, 0.92);

export class GameRenderer {
  private readonly container: HTMLElement;
  private readonly packManager: PackManager;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly canvas: HTMLCanvasElement;

  private readonly worldScene = new THREE.Scene();
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly dirLight: THREE.DirectionalLight;
  private readonly ambientLight: THREE.AmbientLight;
  private readonly worldFog: THREE.Fog;

  private readonly skybox: ProceduralSkybox;
  private readonly kartSprites: KartSpriteManager;
  private readonly kartModels: KartModelManager;
  /** Kart style drawn last frame (null until the first race frame) */
  private activeKartStyle: KartStyle | null = null;
  /** VFX anchor look-up into the 3D rigs (installed only while 3D Arcade draws) */
  private readonly kartAnchorProvider = (kartId: number) => this.kartModels.getAnchorsForKartId(kartId);
  /** Drawn power-slide slip look-up for the VFX (same lifetime as the anchor provider) */
  /** KartSpriteManager's plain sphere HP balloons, superseded by the VFX pool's tethered ones */
  private readonly legacyBalloons: THREE.Object3D[] = [];
  private legacyBalloonScan = -1;
  private readonly kartSlipProvider = (kartId: number) => this.kartModels.getDriftSlipForKartId(kartId);
  private readonly vfxPool: VfxAndEntityPool;
  private readonly cameraRig: CameraRig;
  private readonly trophyRoom: TrophyRoomScene;
  private readonly rearMirrorCam: THREE.PerspectiveCamera;

  private activeGeometry: SceneGeometryHandle | null = null;
  private compiledTrack: CompiledTrack | null = null;

  private containerWidth = 1280;
  private containerHeight = 720;
  private bufferWidth = 1280;
  private bufferHeight = 720;
  private activeResMode: ResolutionMode = 'native';

  private lastFrameMs = 0;
  private elapsedSec = 0;
  private lastShakeTick = -1;
  /** Explicit trick-landing punch: watches each viewport kart's pending trick boost. */
  private readonly trickLandings = new TrickLandingTracker();
  private readonly unsubscribePack: () => void;

  // Pre-allocated viewport descriptors & scratch vectors (zero per-frame allocations!)
  private readonly viewports: ViewportRect[] = [
    { x: 0, y: 0, w: 1280, h: 720 },
    { x: 0, y: 0, w: 640, h: 360 },
    { x: 0, y: 0, w: 640, h: 360 },
    { x: 0, y: 0, w: 640, h: 360 },
  ];
  private readonly humanKartsScratch: Array<KartState | null> = [null, null, null, null];
  private readonly mirrorLookTarget = new THREE.Vector3();

  constructor(container: HTMLElement, packManager: PackManager) {
    this.container = container;
    this.packManager = packManager;

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.autoClear = false;
    this.renderer.setScissorTest(true);

    this.canvas = this.renderer.domElement;
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.display = 'block';
    this.canvas.style.imageRendering = 'pixelated';
    this.container.appendChild(this.canvas);

    // Lighting & fog setup
    this.ambientLight = new THREE.AmbientLight('#8fa8d6', 0.62);
    this.worldScene.add(this.ambientLight);

    this.hemiLight = new THREE.HemisphereLight('#b5dcff', '#3a5440', 0.55);
    this.worldScene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight('#fff4d4', 1.15);
    this.dirLight.position.set(110, 175, 95);
    this.worldScene.add(this.dirLight);

    this.worldFog = new THREE.Fog(DEFAULT_THEME.fogColor, DEFAULT_THEME.fogNear, DEFAULT_THEME.fogFar);
    this.worldScene.fog = this.worldFog;
    this.worldScene.background = new THREE.Color(DEFAULT_THEME.skyHorizon);

    // Core subsystems
    this.skybox = new ProceduralSkybox(DEFAULT_THEME, 'ultra64');
    this.worldScene.add(this.skybox.mesh);

    this.kartSprites = new KartSpriteManager(packManager);
    this.worldScene.add(this.kartSprites.root);

    // 3D Arcade rigs (default) — the 2D billboard manager above stays untouched
    // and keeps drawing shields / melons / balloons / relics in both styles.
    this.kartModels = new KartModelManager({ label: 'race' });
    this.kartModels.setVisible(false);
    // Hero .glb karts get a kart-only PMREM studio env from this context (tracks untouched)
    this.kartModels.setStudioRenderer(this.renderer, 0.7);
    this.worldScene.add(this.kartModels.root);

    this.vfxPool = new VfxAndEntityPool();
    this.worldScene.add(this.vfxPool.root);

    this.cameraRig = new CameraRig();
    this.trophyRoom = new TrophyRoomScene(packManager);
    this.trophyRoom.setStudioRenderer(this.renderer);
    // Near plane 0.5 (own kart is hidden in the mirror anyway) keeps depth precision
    // high for distant rival billboards against the 950-unit far plane.
    this.rearMirrorCam = new THREE.PerspectiveCamera(
      CAMERA_CONFIG.baseFovDeg + MIRROR_FOV_OFFSET_DEG,
      2.6,
      0.5,
      950
    );

    // Subscribe to PackManager mode changes so Built-In <-> Custom Pack hot-swaps automatically!
    this.unsubscribePack = this.packManager.subscribe(() => {
      this.refreshAssets();
    });

    const initialW = container.clientWidth || 1280;
    const initialH = container.clientHeight || 720;
    this.resize(initialW, initialH);
  }

  private applyWorldTheme(theme: TrackTheme, era: EraId): void {
    this.skybox.updateTheme(theme, era);
    this.worldScene.background = new THREE.Color(theme.skyHorizon);
    this.worldFog.color.set(theme.fogColor);
    this.worldFog.near = Math.max(60, theme.fogNear);
    this.worldFog.far = Math.max(320, theme.fogFar);

    this.ambientLight.color.set(theme.ambientLight);
    this.hemiLight.color.set(theme.skyTop);
    this.hemiLight.groundColor.set(theme.offroadColor);
    this.dirLight.color.set(theme.sunColor);

    // Era cel light rig (banded world shading) + matching kart rim-light tint
    const rig = ERA_LIGHT_RIGS[era] ?? ERA_LIGHT_RIGS.ultra64;
    this.ambientLight.intensity = rig.ambient;
    this.hemiLight.intensity = rig.hemi;
    this.dirLight.intensity = rig.sun;
    const elev = THREE.MathUtils.degToRad(rig.sunElevDeg);
    const horiz = Math.cos(elev) * 220;
    this.dirLight.position.set(
      Math.sin(SUN_AZIMUTH_RAD) * horiz,
      Math.sin(elev) * 220,
      Math.cos(SUN_AZIMUTH_RAD) * horiz
    );
    this.kartModels.setCelEra(era);
    // Tyre dust follows the era too (cool indigo mist on VR neon roads, not sand)
    this.vfxPool.setEra(era);
  }

  private clearActiveGeometry(): void {
    if (this.activeGeometry) {
      this.worldScene.remove(this.activeGeometry.root);
      this.activeGeometry.dispose();
      this.activeGeometry = null;
    }
    this.compiledTrack = null;
    this.kartSprites.resetVisualState();
    this.kartModels.resetVisualState();
    this.vfxPool.reset();
    this.cameraRig.resetAll();
    this.trickLandings.reset();
    this.lastShakeTick = -1;
  }

  /** Builds every racer's 3D rig template at race load (keeps per-frame paths allocation-free). */
  prewarmKartModels(state: SimState, characters: Record<string, CharacterDef>): void {
    this.kartModels.prewarm(state, characters);
  }

  loadTrackScene(track: TrackDef, compiled: CompiledTrack, mirror: boolean): void {
    this.clearActiveGeometry();
    this.compiledTrack = compiled;
    this.applyWorldTheme(track.theme, track.era);
    this.activeGeometry = buildTrackScene(track, compiled, mirror);
    this.worldScene.add(this.activeGeometry.root);
  }

  loadArenaScene(arena: ArenaDef): void {
    this.clearActiveGeometry();
    this.compiledTrack = null;
    this.applyWorldTheme(arena.theme, arena.era);
    this.activeGeometry = buildArenaScene(arena);
    this.worldScene.add(this.activeGeometry.root);
  }

  loadTrophyRoomScene(trophies: Record<string, TrophyRank>, medals: Record<string, TrophyRank>): void {
    this.trophyRoom.load(trophies, medals);
  }

  private syncResolution(mode: ResolutionMode): void {
    const cssW = Math.max(1, Math.floor(this.containerWidth));
    const cssH = Math.max(1, Math.floor(this.containerHeight));
    const aspect = cssW / cssH;

    let targetW = cssW;
    let targetH = cssH;
    let dpr = 1;

    if (mode === 'retro240') {
      targetH = 240;
      targetW = Math.max(240, Math.round(240 * aspect));
      dpr = 1;
      this.canvas.style.imageRendering = 'pixelated';
    } else if (mode === 'retro320') {
      targetH = 320;
      targetW = Math.max(320, Math.round(320 * aspect));
      dpr = 1;
      this.canvas.style.imageRendering = 'pixelated';
    } else {
      dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
      targetW = cssW;
      targetH = cssH;
      this.canvas.style.imageRendering = 'auto';
    }

    if (
      mode !== this.activeResMode ||
      this.bufferWidth !== targetW ||
      this.bufferHeight !== targetH ||
      this.renderer.getPixelRatio() !== dpr
    ) {
      this.activeResMode = mode;
      this.bufferWidth = targetW;
      this.bufferHeight = targetH;
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(targetW, targetH, false);
    }
  }

  private computeSplitViewports(playerCount: number, w: number, h: number): number {
    if (playerCount <= 1) {
      this.viewports[0].x = 0;
      this.viewports[0].y = 0;
      this.viewports[0].w = w;
      this.viewports[0].h = h;
      return 1;
    }

    if (playerCount === 2) {
      const halfH = Math.floor(h * 0.5);
      // WebGL Y=0 is bottom! P1 on top, P2 on bottom
      this.viewports[0].x = 0;
      this.viewports[0].y = halfH;
      this.viewports[0].w = w;
      this.viewports[0].h = h - halfH;

      this.viewports[1].x = 0;
      this.viewports[1].y = 0;
      this.viewports[1].w = w;
      this.viewports[1].h = halfH;
      return 2;
    }

    // 3P or 4P: clean 2x2 quad grid
    const halfW = Math.floor(w * 0.5);
    const halfH = Math.floor(h * 0.5);

    // P1: Top-Left
    this.viewports[0].x = 0;
    this.viewports[0].y = halfH;
    this.viewports[0].w = halfW;
    this.viewports[0].h = h - halfH;

    // P2: Top-Right
    this.viewports[1].x = halfW;
    this.viewports[1].y = halfH;
    this.viewports[1].w = w - halfW;
    this.viewports[1].h = h - halfH;

    // P3: Bottom-Left
    this.viewports[2].x = 0;
    this.viewports[2].y = 0;
    this.viewports[2].w = halfW;
    this.viewports[2].h = halfH;

    // P4 (or live spectator slot for 3P): Bottom-Right
    this.viewports[3].x = halfW;
    this.viewports[3].y = 0;
    this.viewports[3].w = w - halfW;
    this.viewports[3].h = halfH;

    return playerCount === 3 ? 3 : 4;
  }

  private findHumanIndexByKartId(state: SimState, kartId: number): number {
    for (let i = 0; i < state.karts.length; i++) {
      const k = state.karts[i];
      if (k.id === kartId) {
        return k.isHuman && k.humanIndex >= 0 ? k.humanIndex : -1;
      }
    }
    return -1;
  }

  private processCameraEvents(state: SimState): void {
    if (state.tick === this.lastShakeTick) return;
    this.lastShakeTick = state.tick;

    for (let i = 0; i < state.events.length; i++) {
      const ev = state.events[i];
      switch (ev.type) {
        case 'wallHit': {
          const hIdx = this.findHumanIndexByKartId(state, ev.kartId);
          if (hIdx >= 0) {
            this.cameraRig.triggerShake(hIdx, Math.min(0.34, 0.07 + ev.intensity * 0.25));
            if (ev.intensity > 0.65) {
              this.cameraRig.triggerImpactFlinch(hIdx, Math.min(2.6, ev.intensity * 2.2));
            }
          }
          break;
        }
        case 'kartBump': {
          const hA = this.findHumanIndexByKartId(state, ev.kartA);
          const hB = this.findHumanIndexByKartId(state, ev.kartB);
          if (hA >= 0) this.cameraRig.triggerShake(hA, 0.13);
          if (hB >= 0) this.cameraRig.triggerShake(hB, 0.13);
          break;
        }
        case 'itemHit': {
          const hIdx = this.findHumanIndexByKartId(state, ev.victimId);
          if (hIdx >= 0) {
            this.cameraRig.triggerShake(hIdx, 0.38);
            this.cameraRig.triggerImpactFlinch(hIdx, 3.6);
          }
          break;
        }
        case 'explosion': {
          for (let j = 0; j < state.karts.length; j++) {
            const k = state.karts[j];
            if (!k.isHuman || k.humanIndex < 0) continue;
            const dist = Math.hypot(k.x - ev.x, k.z - ev.z);
            if (dist < 28) {
              const falloff = 1 - dist / 28;
              this.cameraRig.triggerShake(k.humanIndex, falloff * 0.42);
              if (falloff > 0.35) {
                this.cameraRig.triggerImpactFlinch(k.humanIndex, falloff * 3.8);
              }
            }
          }
          break;
        }
        case 'battleHit': {
          const vIdx = this.findHumanIndexByKartId(state, ev.victimId);
          const aIdx = this.findHumanIndexByKartId(state, ev.attackerId);
          if (vIdx >= 0) {
            this.cameraRig.triggerShake(vIdx, 0.35);
            this.cameraRig.triggerImpactFlinch(vIdx, 3.2);
          }
          if (aIdx >= 0 && aIdx !== vIdx) {
            this.cameraRig.triggerShake(aIdx, 0.11);
          }
          break;
        }
        case 'battleKO': {
          const vIdx = this.findHumanIndexByKartId(state, ev.victimId);
          const aIdx = this.findHumanIndexByKartId(state, ev.attackerId);
          if (vIdx >= 0) {
            this.cameraRig.triggerShake(vIdx, 0.46);
            this.cameraRig.triggerImpactFlinch(vIdx, 4.6);
          }
          if (aIdx >= 0 && aIdx !== vIdx) {
            this.cameraRig.triggerShake(aIdx, 0.18);
          }
          break;
        }
        case 'glovePunch': {
          if (ev.hit) {
            const hIdx = this.findHumanIndexByKartId(state, ev.kartId);
            if (hIdx >= 0) {
              this.cameraRig.triggerShake(hIdx, 0.22);
            }
          }
          break;
        }
        case 'shieldBlock': {
          const hIdx = this.findHumanIndexByKartId(state, ev.kartId);
          if (hIdx >= 0) {
            this.cameraRig.triggerShake(hIdx, 0.14);
          }
          break;
        }
        case 'kart_trick': {
          const hIdx = this.findHumanIndexByKartId(state, ev.kartId);
          if (hIdx >= 0) {
            this.cameraRig.triggerBoostKick(hIdx, 1.15);
          }
          break;
        }
        case 'boostTrigger': {
          const hIdx = this.findHumanIndexByKartId(state, ev.kartId);
          if (hIdx >= 0) {
            if (ev.source === 'trick') {
              this.cameraRig.triggerTrickLanding(hIdx);
            } else {
              const kickTier = ev.source === 'ring' ? 0.55 : ev.source === 'golden' ? 3.0 : ev.tier;
              this.cameraRig.triggerBoostKick(hIdx, kickTier);
            }
          }
          break;
        }
        case 'driftRelease': {
          const hIdx = this.findHumanIndexByKartId(state, ev.kartId);
          if (hIdx >= 0) {
            this.cameraRig.triggerBoostKick(hIdx, ev.tier);
          }
          break;
        }
        case 'slipstreamTrigger': {
          const hIdx = this.findHumanIndexByKartId(state, ev.kartId);
          if (hIdx >= 0) {
            this.cameraRig.triggerBoostKick(hIdx, 2.2);
          }
          break;
        }
        case 'cannonLaunch': {
          const hIdx = this.findHumanIndexByKartId(state, ev.kartId);
          if (hIdx >= 0) {
            this.cameraRig.triggerBoostKick(hIdx, 3.0);
            this.cameraRig.triggerShake(hIdx, 0.24);
          }
          break;
        }
        case 'raceGo': {
          for (let j = 0; j < state.karts.length; j++) {
            const k = state.karts[j];
            if (k.isHuman && k.humanIndex >= 0) {
              this.cameraRig.triggerBoostKick(k.humanIndex, k.boostTimer > 0 ? 1.8 : 0.75);
            }
          }
          break;
        }
      }
    }
  }

  renderFrame(
    state: SimState,
    characters: Record<string, CharacterDef>,
    interpAlpha: number,
    settings: RenderSettings,
    lookBackMask = 0
  ): void {
    this.syncResolution(settings.resolutionMode);

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const dt =
      this.lastFrameMs > 0
        ? Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000))
        : 1 / 60;
    this.lastFrameMs = nowMs;
    this.elapsedSec += dt;

    const alpha = settings.classic60Snap ? 1.0 : Math.max(0, Math.min(1, interpAlpha));

    // Update animated world track/arena shaders, live gantry lights & props
    this.activeGeometry?.update(this.elapsedSec, state.colorSwitchPhase, state);

    // Sync karts, attachments & pooled VFX once per frame. Exactly one kart style
    // is visible; a Custom Pack always renders its 25-angle billboards.
    const kartStyle = resolveEffectiveKartStyle(settings, this.packManager.getMode());
    if (kartStyle !== this.activeKartStyle) {
      // Fresh springs for the style being switched in (no stale pose pop)
      if (kartStyle === '3d') this.kartModels.resetVisualState();
      else this.kartSprites.resetVisualState();
      this.activeKartStyle = kartStyle;
    }
    const use3d = kartStyle === '3d';
    // 3D Arcade: painted hi-res sky + distant 3D landmarks. 2D Retro: classic pixel sky.
    this.skybox.setPainted(use3d);
    this.activeGeometry?.setVistaStyle?.(use3d);
    this.kartModels.setVisible(use3d);
    this.kartSprites.setBillboardsHidden(use3d);
    if (use3d) {
      this.kartModels.syncFromState(state, characters, alpha, this.compiledTrack, this.elapsedSec, dt);
    }
    // Flames / sparks / kick-up / skids leave the real pipe tips + rear tyres of each 3D rig
    this.vfxPool.setKartAnchorProvider(use3d ? this.kartAnchorProvider : null);
    this.vfxPool.setKartSlipProvider(use3d ? this.kartSlipProvider : null);
    this.kartSprites.syncFromState(state, characters, alpha, this.compiledTrack, this.elapsedSec, dt);
    this.hideLegacyBalloons();
    this.vfxPool.update(state, dt, alpha, this.elapsedSec);
    this.processCameraEvents(state);
    // Trick-landing boost is handed to the camera explicitly from sim state, so it still
    // lands when a multi-tick frame dropped that tick's boostTrigger event.
    for (let i = 0; i < state.karts.length; i++) {
      const k = state.karts[i];
      if (k.isHuman && k.humanIndex >= 0 && this.trickLandings.observe(k.humanIndex, k)) {
        this.cameraRig.triggerTrickLanding(k.humanIndex);
      }
    }

    // Resolve local human karts (1P-4P) without allocations
    const requestedHumans = Math.max(1, Math.min(MAX_LOCAL_PLAYERS, state.humanCount || 1));
    for (let p = 0; p < MAX_LOCAL_PLAYERS; p++) {
      this.humanKartsScratch[p] = null;
    }
    for (let i = 0; i < state.karts.length; i++) {
      const k = state.karts[i];
      if (k.isHuman && k.humanIndex >= 0 && k.humanIndex < MAX_LOCAL_PLAYERS) {
        this.humanKartsScratch[k.humanIndex] = k;
      }
    }
    for (let p = 0; p < requestedHumans; p++) {
      if (!this.humanKartsScratch[p]) {
        this.humanKartsScratch[p] = state.karts[p] ?? state.karts[0] ?? null;
      }
    }

    const w = this.bufferWidth;
    const h = this.bufferHeight;
    const activeViews = this.computeSplitViewports(requestedHumans, w, h);

    // Clear entire framebuffer cleanly first (dark divider lines for split-screen!)
    this.renderer.setScissorTest(false);
    this.renderer.setClearColor(0x090b16, 1);
    this.renderer.clear(true, true, true);
    this.renderer.setScissorTest(true);

    const splitGap = activeViews > 1 ? Math.max(1, Math.round(h / 240)) : 0;

    for (let p = 0; p < activeViews; p++) {
      const kart = this.humanKartsScratch[p];
      if (!kart) continue;

      const vp = this.viewports[p];
      const vx = vp.x + (splitGap > 0 && vp.x > 0 ? splitGap : 0);
      const vy = vp.y + (splitGap > 0 && vp.y > 0 ? splitGap : 0);
      const vw = Math.max(1, vp.w - (splitGap > 0 && vp.x > 0 ? splitGap : 0));
      const vh = Math.max(1, vp.h - (splitGap > 0 && vp.y > 0 ? splitGap : 0));
      const aspect = vw / vh;

      const lookBack = (lookBackMask & (1 << p)) !== 0;
      const cam = this.cameraRig.updatePlayerCamera(
        p,
        kart,
        alpha,
        dt,
        aspect,
        settings.cameraMode,
        lookBack,
        this.elapsedSec,
        state.phase,
        state.countdownTicks
      );

      // Orient skybox & every kart billboard for THIS viewport's camera!
      this.skybox.update(this.elapsedSec, cam.position);
      const hideOwnSlot = settings.cameraMode === 'cockpit' && !lookBack ? kart.slot : -1;
      this.orientKarts(cam.position, hideOwnSlot, 0);

      this.renderer.setViewport(vx, vy, vw, vh);
      this.renderer.setScissor(vx, vy, vw, vh);
      this.renderer.clearDepth();
      setWorldInkViewport(vh);
      this.renderer.render(this.worldScene, cam);

      // Optional 1P Rear-View Mirror inset at top-center
      if (activeViews === 1 && settings.showRearMirror && !lookBack) {
        const mw = Math.max(64, Math.floor(vw * 0.24));
        const mh = Math.max(24, Math.floor(vh * 0.13));
        const mx = Math.floor((vw - mw) * 0.5);
        const my = Math.max(0, vh - mh - Math.max(4, Math.floor(vh * 0.025)));

        const fwdX = Math.sin(kart.yaw);
        const fwdZ = Math.cos(kart.yaw);
        const kx = kart.prevX + (kart.x - kart.prevX) * alpha;
        const ky = kart.prevY + (kart.y - kart.prevY) * alpha;
        const kz = kart.prevZ + (kart.z - kart.prevZ) * alpha;

        // Slightly telephoto (the wide inset still covers ~90 deg horizontally) and a
        // lower eye height so chasing rivals read larger and silhouette against sky.
        this.rearMirrorCam.aspect = mw / mh;
        this.rearMirrorCam.fov = CAMERA_CONFIG.baseFovDeg + MIRROR_FOV_OFFSET_DEG;
        this.rearMirrorCam.updateProjectionMatrix();
        this.rearMirrorCam.position.set(kx - fwdX * 1.1, ky + 1.8, kz - fwdZ * 1.1);
        this.mirrorLookTarget.set(kx - fwdX * 24, ky + 1.0, kz - fwdZ * 24);
        this.rearMirrorCam.lookAt(this.mirrorLookTarget);

        this.skybox.update(this.elapsedSec, this.rearMirrorCam.position);
        // Full readability boost: dark 1px rim + lift on every rival in the tiny inset
        this.orientKarts(this.rearMirrorCam.position, kart.slot, 1);

        this.renderer.setViewport(mx, my, mw, mh);
        this.renderer.setScissor(mx, my, mw, mh);
        this.renderer.clearDepth();
        setWorldInkViewport(mh);
        this.renderer.render(this.worldScene, this.rearMirrorCam);
      }
    }

    // 3P 4th quadrant: render live overview/leader chase view so there is no dead black box!
    if (activeViews === 3) {
      let leader: KartState | null = null;
      for (let i = 0; i < state.karts.length; i++) {
        const k = state.karts[i];
        if (k.rank === 1 && k.alive) {
          leader = k;
          break;
        }
      }
      if (!leader) leader = this.humanKartsScratch[0];
      if (leader) {
        const vp = this.viewports[3];
        const vx = vp.x + splitGap;
        const vw = Math.max(1, vp.w - splitGap);
        const vh = Math.max(1, vp.h);
        const cam = this.cameraRig.updatePlayerCamera(
          3,
          leader,
          alpha,
          dt,
          vw / vh,
          'chase',
          false,
          this.elapsedSec,
          state.phase,
          state.countdownTicks
        );
        this.skybox.update(this.elapsedSec, cam.position);
        this.orientKarts(cam.position, -1, 0);
        this.renderer.setViewport(vx, vp.y, vw, vh);
        this.renderer.setScissor(vx, vp.y, vw, vh);
        this.renderer.clearDepth();
        setWorldInkViewport(vh);
        this.renderer.render(this.worldScene, cam);
      }
    }
  }

  /** Per-viewport kart facing / visibility for whichever kart style is active. */
  private orientKarts(camPos: THREE.Vector3, hideKartSlot: number, readBoost: number): void {
    if (this.activeKartStyle === '3d') this.kartModels.orientForCamera(camPos, hideKartSlot, readBoost);
    this.kartSprites.orientForCamera(camPos, hideKartSlot, readBoost);
  }

  /** Kart style drawn on the most recent race frame (null before the first). */
  getActiveKartStyle(): KartStyle | null {
    return this.activeKartStyle;
  }

  /** Live GPU resource counts (QA: style toggles must not leak geometry). */
  getRenderInfo(): { geometries: number; textures: number; calls: number; triangles: number } {
    const info = this.renderer.info;
    return {
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      calls: info.render.calls,
      triangles: info.render.triangles,
    };
  }

  renderTrophyRoom(
    timeSec: number,
    selectedCharacter: CharacterDef,
    settings: RenderSettings
  ): void {
    this.syncResolution(settings.resolutionMode);
    const w = this.bufferWidth;
    const h = this.bufferHeight;
    const aspect = w / Math.max(1, h);

    const style = resolveEffectiveKartStyle(settings, this.packManager.getMode());
    this.trophyRoom.update(timeSec, selectedCharacter, aspect, style);

    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);
    this.renderer.clear(true, true, true);
    this.renderer.render(this.trophyRoom.scene, this.trophyRoom.camera);
    this.renderer.setScissorTest(true);
  }

  resize(width: number, height: number): void {
    this.containerWidth = Math.max(1, Math.floor(width));
    this.containerHeight = Math.max(1, Math.floor(height));
    this.syncResolution(this.activeResMode);
  }

  refreshAssets(): void {
    this.kartSprites.refreshAssets();
    this.trophyRoom.refreshAssets();
  }

  getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  /**
   * Battle HP balloons are drawn by the VFX pool (glossy teardrops on tether strings). The
   * sprite manager still positions its old flat sphere pips every frame, so they are found
   * once (re-scanned only when its child list changes) and kept hidden: no per-frame garbage.
   */
  private hideLegacyBalloons(): void {
    const kids = this.kartSprites.root.children;
    if (kids.length !== this.legacyBalloonScan) {
      this.legacyBalloonScan = kids.length;
      this.legacyBalloons.length = 0;
      for (let i = 0; i < kids.length; i++) {
        const mesh = kids[i] as THREE.Mesh;
        const geo = mesh.geometry as THREE.SphereGeometry | undefined;
        if (
          mesh.isMesh &&
          geo?.type === 'SphereGeometry' &&
          geo.parameters.radius === 0.24 &&
          geo.parameters.widthSegments === 8 &&
          geo.parameters.heightSegments === 6
        ) {
          this.legacyBalloons.push(mesh);
        }
      }
    }
    for (let i = 0; i < this.legacyBalloons.length; i++) this.legacyBalloons[i].visible = false;
  }

  dispose(): void {
    this.unsubscribePack();
    this.clearActiveGeometry();
    this.skybox.dispose();
    this.kartSprites.dispose();
    this.kartModels.dispose();
    this.vfxPool.dispose();
    this.trophyRoom.dispose();
    disposeStudioEnvironment(this.renderer);
    this.renderer.dispose();
    if (this.canvas.parentElement === this.container) {
      this.container.removeChild(this.canvas);
    }
  }
}
