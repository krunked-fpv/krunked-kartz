// ============================================================================
// KRUNKED KARTZ — NINTENDO-SCALE ARCADE RACING HUD (1P FULL + 2P/3P/4P SPLIT-SCREEN)
// Screen-space radial speedlines, reactive edge vignettes & impact flashes,
// zero-allocation pooled arcade action callouts, tactile micro-animations,
// live roulette strip slicing, countdown/rev gauge, Battle/Mission HUD & minimap.
// ============================================================================

import { icon } from './icons.js';
import {
  DRIFT_CONFIG,
  GEARBOX_CURVE,
  GOLDEN_BLINK_WARN_SEC,
  GOLDEN_BOOST_LIFE_SEC,
  MAX_LOCAL_PLAYERS,
  RING_CHAIN_POWERUP_THRESHOLD,
  SIM_DT,
  SPEED_CLASSES,
  SPRITESHEET_CONFIG,
  START_REV_CONFIG,
  type ArenaDef,
  type CharacterDef,
  type DriftTier,
  type InputDeviceStatus,
  type InputFrame,
  type KartState,
  type PowerupId,
  type ProjectileKind,
  type RenderSettings,
  type SimState,
  type TrackDef,
} from '../contracts/index.js';
import type { CompiledTrack } from '../contracts/splineMath.js';
import { getPowerupDef } from '../data/index.js';
import type { PackManager } from '../assets/packManager.js';
import { MinimapRenderer } from './minimap.js';
import { formatPromptGlyphs, renderGlyphHtml } from './gamepadNav.js';

export function formatRaceTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const centis = Math.floor((safe - Math.floor(safe)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

export function formatOrdinal(rank: number): { num: string; suffix: string } {
  const r = Math.max(1, Math.floor(rank));
  const suffix = r === 1 ? 'ST' : r === 2 ? 'ND' : r === 3 ? 'RD' : 'TH';
  return { num: String(r), suffix };
}

type CalloutTone =
  | 'cyan'
  | 'emerald'
  | 'gold'
  | 'gold-green'
  | 'orange'
  | 'magenta'
  | 'red';

type SpeedlineTier = 'none' | 'tier1' | 'tier2' | 'tier3' | 'golden';
type FlashKind = 'flash-boost-cyan' | 'flash-boost-emerald' | 'flash-boost-gold' | 'flash-hit';

const CALLOUT_POOL_SIZE = 4;
const SPEEDLINE_RAY_COUNT = 36;

/**
 * Generates a lightweight static SVG markup string of 36 radial tapered speed
 * streaks split across two counter-pulsing rings around the outer screen edges
 * (leaving the central road & kart sightline 100% clear).
 */
function buildSpeedlinesSvgHtml(): string {
  const cx = 500;
  const cy = 500;
  let ringA = '';
  let ringB = '';

  for (let i = 0; i < SPEEDLINE_RAY_COUNT; i++) {
    const baseAngle = (i / SPEEDLINE_RAY_COUNT) * Math.PI * 2;
    const jitter = ((i * 37) % 11 - 5) * 0.008;
    const angle = baseAngle + jitter;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const px = -sin;
    const py = cos;

    // Leave center 56-68% completely unobstructed so track readability stays crisp
    const innerR = 355 + ((i * 53) % 95);
    const outerR = 760;
    const halfBase = 6 + ((i * 29) % 10);
    const op = (0.34 + ((i * 19) % 10) * 0.062).toFixed(2);

    const tipX = (cx + cos * innerR).toFixed(1);
    const tipY = (cy + sin * innerR).toFixed(1);
    const base1X = (cx + cos * outerR + px * halfBase).toFixed(1);
    const base1Y = (cy + sin * outerR + py * halfBase).toFixed(1);
    const base2X = (cx + cos * outerR - px * halfBase).toFixed(1);
    const base2Y = (cy + sin * outerR - py * halfBase).toFixed(1);

    const isAccent = i % 2 === 1;
    const fill = isAccent ? 'var(--kk-sl-accent, #ffffff)' : 'currentColor';
    const poly = `<polygon points="${tipX},${tipY} ${base1X},${base1Y} ${base2X},${base2Y}" fill="${fill}" opacity="${op}"/>`;
    if (isAccent) {
      ringB += poly;
    } else {
      ringA += poly;
    }
  }

  return (
    `<svg class="kk-speedlines-svg" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">` +
    `<g class="kk-sl-ring kk-sl-ring-a">${ringA}</g>` +
    `<g class="kk-sl-ring kk-sl-ring-b">${ringB}</g>` +
    `</svg>`
  );
}

const SPEEDLINES_SVG_HTML = buildSpeedlinesSvgHtml();

function retriggerClass(el: HTMLElement, cls: string): void {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

interface PaneRefs {
  root: HTMLDivElement;
  speedlines: HTMLDivElement;
  vignette: HTMLDivElement;
  flash: HTMLDivElement;
  calloutPool: HTMLDivElement[];
  calloutCursor: number;
  playerTag: HTMLDivElement;
  mirrorFrame: HTMLDivElement;
  itemBoxWrap: HTMLDivElement;
  itemBox: HTMLDivElement;
  itemCanvas: HTMLCanvasElement;
  itemCtx: CanvasRenderingContext2D | null;
  itemEmpty: HTMLSpanElement;
  itemName: HTMLDivElement;
  badgeTrail: HTMLSpanElement;
  badgeRear: HTMLSpanElement;
  subBar: HTMLDivElement;
  subBarFill: HTMLDivElement;
  orbitPips: HTMLDivElement;
  orbitPipEls: HTMLSpanElement[];
  countdown: HTMLDivElement;
  revMeter: HTMLDivElement;
  revLabel: HTMLDivElement;
  revFill: HTMLDivElement;
  wrongWay: HTMLDivElement;
  banner: HTMLDivElement;
  modeHud: HTMLDivElement;
  lapRow: HTMLDivElement;
  lapVal: HTMLSpanElement;
  timerVal: HTMLDivElement;
  ringStat: HTMLSpanElement;
  ringVal: HTMLSpanElement;
  shroomVal: HTMLSpanElement;
  chainPips: HTMLDivElement;
  chainPipEls: HTMLSpanElement[];
  slipBadge: HTMLDivElement;
  posBox: HTMLDivElement;
  posNum: HTMLSpanElement;
  posOrd: HTMLSpanElement;
  posOf: HTMLSpanElement;
  speedCard: HTMLDivElement;
  speedNum: HTMLSpanElement;
  gearPill: HTMLSpanElement;
  driftWrap: HTMLDivElement;
  driftLabel: HTMLSpanElement;
  driftFill: HTMLDivElement;
  threatAlert: HTMLDivElement;
  threatCanvas: HTMLCanvasElement;
  threatCtx: CanvasRenderingContext2D | null;
  threatLabel: HTMLSpanElement;
  threatDist: HTMLSpanElement;
  koBanner: HTMLDivElement;

  // Dirty-tracking & transition detection (zero DOM thrashing at 120 FPS!)
  lastProcessedTick: number;
  lastDrawnItem: PowerupId | null;
  lastDrawnRevision: number;
  lastThreatKind: ProjectileKind | null;
  lastThreatDistText: string;
  lastThreatVisible: boolean;
  lastThreatUrgent: boolean;
  lastThreatRevision: number;
  lastItemNameText: string;
  lastLapSeen: number;
  lastLapText: string;
  lastTimerText: string;
  lastRingCount: number;
  lastShroomText: string;
  lastChainLit: number;
  lastRank: number;
  lastRankClass: string;
  lastRankOfText: string;
  lastRankCalloutTick: number;
  lastSpeedText: string;
  lastGear: number;
  lastDriftPct: number;
  lastDriftTier: DriftTier;
  lastSpeedlineTier: SpeedlineTier;
  lastSpeedlineAlpha: string;
  lastRevState: 'idle' | 'sweet' | 'overrev';
  wasSpinning: boolean;
  prevHeldItem: PowerupId | null;
  prevBoostTimer: number;
  prevHitFlashTimer: number;
  prevSpinoutTimer: number;
  prevStartRevStallTicks: number;
  prevTrickCount: number;
  bannerTicksLeft: number;
  bannerText: string;
  bannerFinal: boolean;
  lastCountdownText: string;
  lastModeHtml: string;
}

export class HudManager {
  private readonly root: HTMLDivElement;
  private readonly grid: HTMLDivElement;
  private readonly minimapBox: HTMLDivElement;
  private readonly minimap: MinimapRenderer;
  private readonly controlHintEl: HTMLDivElement;
  private readonly panes: PaneRefs[] = [];
  private readonly spectatorPane: HTMLDivElement;
  private readonly packManager: PackManager;
  private readonly unsubscribePack: () => void;

  private packRevision = 0;
  private activeHumanCount = 1;
  private currentShroomQuota = 4;
  private visible = false;
  private touchOverlayActive = false;
  private lastHintKey = '';
  private lastInputStatus: InputDeviceStatus | null = null;
  private lastAutoAccelerate = false;
  private showControlHintsEnabled = true;
  private controlHintBaseRaceTick = 0;
  private controlHintPendingRetrigger = false;
  private controlHintFaded = false;

  constructor(container: HTMLElement, packManager: PackManager) {
    this.packManager = packManager;

    this.root = document.createElement('div');
    this.root.className = 'kk-hud-root';

    this.grid = document.createElement('div');
    this.grid.className = 'kk-hud-grid players-1';
    this.root.appendChild(this.grid);

    for (let i = 0; i < MAX_LOCAL_PLAYERS; i++) {
      const pane = this.createPane(i);
      this.panes.push(pane);
      this.grid.appendChild(pane.root);
    }

    this.spectatorPane = document.createElement('div');
    this.spectatorPane.className = 'kk-hud-pane';
    this.spectatorPane.style.display = 'none';
    this.spectatorPane.innerHTML = `<div class="kk-hud-player-tag" style="display:inline-flex;--edge:#ffd43b;color:#ffd43b;">LIVE LEADER CAM</div>`;
    this.grid.appendChild(this.spectatorPane);

    this.minimapBox = document.createElement('div');
    this.minimapBox.className = 'kk-minimap-box';
    this.minimap = new MinimapRenderer();
    this.minimapBox.appendChild(this.minimap.canvas);
    this.root.appendChild(this.minimapBox);

    this.controlHintEl = document.createElement('div');
    this.controlHintEl.className = 'kk-hud-control-hint';
    this.controlHintEl.style.display = 'none';
    this.root.appendChild(this.controlHintEl);

    container.appendChild(this.root);

    this.unsubscribePack = this.packManager.subscribe(() => {
      this.packRevision++;
    });
  }

  setVisible(show: boolean): void {
    this.visible = show;
    this.root.classList.toggle('is-visible', show);
    this.refreshControlHint();
  }

  setTouchOverlayActive(active: boolean): void {
    if (this.touchOverlayActive === active) return;
    this.touchOverlayActive = active;
    this.root.classList.toggle('is-touch-active', active);
    this.root.classList.toggle('has-touch-controls', active);
    this.refreshControlHint();
  }

  setInputStatus(status: InputDeviceStatus, autoAccelerate = false): void {
    this.lastInputStatus = status;
    this.lastAutoAccelerate = autoAccelerate;
    this.refreshControlHint();
  }

  retriggerControlHints(): void {
    this.controlHintPendingRetrigger = true;
    this.controlHintFaded = false;
    this.controlHintEl.classList.remove('is-faded');
    this.refreshControlHint();
  }

  private refreshControlHint(): void {
    const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const winH = typeof window !== 'undefined' ? window.innerHeight : 720;
    const shouldShow =
      this.visible &&
      this.showControlHintsEnabled &&
      !this.touchOverlayActive &&
      this.activeHumanCount === 1 &&
      winW >= 820 &&
      winH >= 500;

    if (!shouldShow) {
      if (this.controlHintEl.style.display !== 'none') {
        this.controlHintEl.style.display = 'none';
      }
      return;
    }

    const status = this.lastInputStatus;
    const device = status?.activeDevice ?? 'keyboard';
    const family = status?.activeGlyphFamily ?? 'generic';
    const key = `${device}:${family}:${this.lastAutoAccelerate ? 1 : 0}`;
    if (this.controlHintEl.style.display !== 'inline-flex') {
      this.controlHintEl.style.display = 'inline-flex';
    }
    this.controlHintEl.classList.toggle('is-faded', this.controlHintFaded);
    if (this.lastHintKey === key) return;
    this.lastHintKey = key;

    const g = formatPromptGlyphs(family, device);
    const autoBadge = this.lastAutoAccelerate
      ? ` <span class="kk-pill" style="padding:1px 6px;font-size:9px;--edge:#38ff7a;color:#38ff7a;">AUTO-GAS</span>`
      : '';

    if (device === 'gamepad') {
      this.controlHintEl.innerHTML =
        `<span>${renderGlyphHtml(g.gas, g.glyphClass)} Gas</span>` +
        `<span>${renderGlyphHtml(g.drift, g.glyphClass)} Drift</span>` +
        `<span>${renderGlyphHtml(g.item, g.glyphClass)} Item</span>` +
        `<span>${renderGlyphHtml(g.cam, g.glyphClass)} Cam</span>` +
        `<span>${renderGlyphHtml(g.start, g.glyphClass)} Pause</span>` +
        autoBadge;
    } else if (device === 'touchpad') {
      this.controlHintEl.innerHTML =
        `<span>${renderGlyphHtml('SWIPE / DRAG', g.glyphClass)} Steer</span>` +
        `<span>${renderGlyphHtml(g.gas, g.glyphClass)} Gas</span>` +
        `<span>${renderGlyphHtml(g.drift, g.glyphClass)} Drift</span>` +
        `<span>${renderGlyphHtml(g.item, g.glyphClass)} Item</span>` +
        `<span>${renderGlyphHtml(g.back, g.glyphClass)} Pause</span>` +
        autoBadge;
    } else {
      this.controlHintEl.innerHTML =
        `<span class="kk-hint-extra">${renderGlyphHtml('WASD / ↑↓←→', g.glyphClass)} Drive</span>` +
        `<span>${renderGlyphHtml(g.drift, g.glyphClass)} Drift</span>` +
        `<span>${renderGlyphHtml('X', g.glyphClass)} Look Back</span>` +
        `<span>${renderGlyphHtml(g.item, g.glyphClass)} Item</span>` +
        `<span>${renderGlyphHtml(g.cam, g.glyphClass)} Cam</span>` +
        `<span class="kk-hint-extra">${renderGlyphHtml(g.back, g.glyphClass)} Pause</span>` +
        autoBadge;
    }
  }

  configureTrack(track: TrackDef | null, compiled: CompiledTrack | null): void {
    this.currentShroomQuota = track?.goldenShroomQuota ?? 4;
    this.minimap.setTrack(compiled);
    this.resetTransientState();
  }

  configureArena(arena: ArenaDef | null): void {
    this.currentShroomQuota = 4;
    this.minimap.setArena(arena);
    this.resetTransientState();
  }

  resetTransientState(): void {
    this.controlHintBaseRaceTick = 0;
    this.controlHintPendingRetrigger = false;
    this.controlHintFaded = false;
    this.controlHintEl.classList.remove('is-faded');

    for (const p of this.panes) {
      p.lastProcessedTick = -1;
      p.lastDrawnItem = null;
      p.lastDrawnRevision = -1;
      p.lastThreatKind = null;
      p.lastThreatDistText = '';
      p.lastThreatVisible = false;
      p.lastThreatUrgent = false;
      p.lastThreatRevision = -1;
      p.threatAlert.className = 'kk-threat-alert';
      p.threatAlert.style.display = 'none';
      p.lastItemNameText = '';
      p.lastLapSeen = 0;
      p.lastLapText = '';
      p.lastTimerText = '';
      p.lastRingCount = -1;
      p.lastShroomText = '';
      p.lastChainLit = -1;
      p.lastRank = 0;
      p.lastRankClass = 'rank-1';
      p.lastRankOfText = '';
      p.lastRankCalloutTick = -999;
      p.lastSpeedText = '';
      p.lastGear = 1;
      p.lastDriftPct = -1;
      p.lastDriftTier = 0;
      p.lastSpeedlineTier = 'none';
      p.lastSpeedlineAlpha = '0';
      p.lastRevState = 'idle';
      p.wasSpinning = false;
      p.prevHeldItem = null;
      p.prevBoostTimer = 0;
      p.prevHitFlashTimer = 0;
      p.prevSpinoutTimer = 0;
      p.prevStartRevStallTicks = 0;
      p.prevTrickCount = 0;
      p.bannerTicksLeft = 0;
      p.bannerText = '';
      p.bannerFinal = false;
      p.lastCountdownText = '';
      p.lastModeHtml = '';
      p.calloutCursor = 0;

      // Clear active transient classes cleanly
      p.root.classList.remove('is-hit-shake', 'is-nitro-active');
      p.speedlines.className = 'kk-speedlines';
      p.speedlines.style.setProperty('--kk-sl-alpha', '0');
      p.vignette.className = 'kk-pane-vignette';
      p.flash.className = 'kk-pane-flash';
      p.itemBoxWrap.classList.remove('is-lock-pop', 'is-mega-nitro', 'is-spinning');
      p.itemBox.classList.remove('is-lock-pop', 'is-fire-recoil');
      p.posBox.classList.remove('is-rank-pop');
      p.gearPill.classList.remove('is-upshift');
      p.ringStat.classList.remove('is-ring-pop');
      p.chainPips.classList.remove('is-chain-flash');
      p.driftWrap.classList.remove('is-overcharge');
      p.speedCard.className = 'kk-speed-card';
      p.revMeter.className = 'kk-rev-meter';
      p.revLabel.textContent = 'START BOOST REV';
      for (let i = 0; i < p.calloutPool.length; i++) {
        p.calloutPool[i].className = 'kk-callout';
        p.calloutPool[i].textContent = '';
      }
    }
  }

  update(
    state: SimState,
    characters: Record<string, CharacterDef>,
    settings: RenderSettings,
    humanInputs: readonly InputFrame[]
  ): void {
    if (!this.visible) return;

    const humans = Math.max(1, Math.min(MAX_LOCAL_PLAYERS, state.humanCount || 1));
    if (humans !== this.activeHumanCount) {
      this.applyGridLayout(humans);
    }

    // Auto-fade bottom-center control hint bar after ~4.0 seconds (240 ticks) of active driving
    const nextHintsEnabled = settings.showControlHints !== false;
    if (nextHintsEnabled !== this.showControlHintsEnabled) {
      this.showControlHintsEnabled = nextHintsEnabled;
      if (nextHintsEnabled) {
        this.controlHintBaseRaceTick = state.raceTicks;
        this.controlHintPendingRetrigger = false;
        this.controlHintFaded = false;
      }
      this.refreshControlHint();
    }
    if (this.controlHintPendingRetrigger) {
      this.controlHintBaseRaceTick = state.raceTicks;
      this.controlHintPendingRetrigger = false;
    }
    if (state.raceTicks < this.controlHintBaseRaceTick) {
      this.controlHintBaseRaceTick = 0;
    }
    const shouldFade =
      state.phase === 'racing' && state.raceTicks - this.controlHintBaseRaceTick >= 240; // ~4.0s @ 60Hz
    if (shouldFade !== this.controlHintFaded) {
      this.controlHintFaded = shouldFade;
      this.controlHintEl.classList.toggle('is-faded', shouldFade);
    }

    // Match karts to player panes
    for (let p = 0; p < humans; p++) {
      const kart =
        state.karts.find((k) => k.isHuman && k.humanIndex === p) ??
        state.karts[p] ??
        state.karts[0];
      if (!kart) continue;
      this.updatePane(this.panes[p], kart, state, settings, humanInputs[p], humans === 1);
    }

    // Minimap visibility & rendering
    const showMap = settings.showMinimap;
    this.minimapBox.style.display = showMap ? 'block' : 'none';
    if (showMap) {
      this.minimapBox.classList.toggle('is-split', humans > 1);
      this.minimap.render(state, characters, 0);
    }
  }

  dispose(): void {
    this.unsubscribePack();
    this.root.remove();
  }

  // ---------------------------------------------------------------------------
  // Private Helpers
  // ---------------------------------------------------------------------------

  private applyGridLayout(humans: number): void {
    this.activeHumanCount = humans;
    this.grid.className = `kk-hud-grid players-${humans}`;
    for (let i = 0; i < MAX_LOCAL_PLAYERS; i++) {
      this.panes[i].root.style.display = i < humans ? 'block' : 'none';
    }
    this.spectatorPane.style.display = humans === 3 ? 'block' : 'none';
    this.refreshControlHint();
  }

  private createPane(playerIndex: number): PaneRefs {
    const root = document.createElement('div');
    root.className = 'kk-hud-pane';
    root.style.display = playerIndex === 0 ? 'block' : 'none';

    // Screen-space racing juice overlays (z-index 1..3, pointer-events: none)
    const speedlines = document.createElement('div');
    speedlines.className = 'kk-speedlines';
    speedlines.innerHTML = SPEEDLINES_SVG_HTML;
    root.appendChild(speedlines);

    const vignette = document.createElement('div');
    vignette.className = 'kk-pane-vignette';
    root.appendChild(vignette);

    const flash = document.createElement('div');
    flash.className = 'kk-pane-flash';
    root.appendChild(flash);

    // Pooled Floating Arcade Action Callouts (zero DOM creation per tick!)
    const calloutAnchor = document.createElement('div');
    calloutAnchor.className = 'kk-callout-anchor';
    const calloutPool: HTMLDivElement[] = [];
    for (let c = 0; c < CALLOUT_POOL_SIZE; c++) {
      const el = document.createElement('div');
      el.className = 'kk-callout';
      calloutAnchor.appendChild(el);
      calloutPool.push(el);
    }
    root.appendChild(calloutAnchor);

    const playerTag = document.createElement('div');
    playerTag.className = 'kk-hud-player-tag';
    playerTag.textContent = `P${playerIndex + 1}`;
    root.appendChild(playerTag);

    const mirrorFrame = document.createElement('div');
    mirrorFrame.className = 'kk-mirror-frame';
    root.appendChild(mirrorFrame);

    // Top-Left: Roulette Item Box
    const tl = document.createElement('div');
    tl.className = 'kk-hud-tl';

    const itemBoxWrap = document.createElement('div');
    itemBoxWrap.className = 'kk-item-box-wrap';

    const itemRingBurst = document.createElement('span');
    itemRingBurst.className = 'kk-item-ring-burst';

    const itemBox = document.createElement('div');
    itemBox.className = 'kk-item-box';

    const itemReelSheen = document.createElement('span');
    itemReelSheen.className = 'kk-item-reel-sheen';

    const itemCanvas = document.createElement('canvas');
    itemCanvas.className = 'kk-item-canvas kk-pixel';
    itemCanvas.width = 32;
    itemCanvas.height = 32;
    itemCanvas.style.display = 'none';
    const itemCtx = itemCanvas.getContext('2d');

    const itemEmpty = document.createElement('span');
    itemEmpty.className = 'kk-item-empty';
    itemEmpty.textContent = '?';

    itemBox.appendChild(itemCanvas);
    itemBox.appendChild(itemEmpty);
    itemBox.appendChild(itemReelSheen);
    itemBoxWrap.appendChild(itemRingBurst);
    itemBoxWrap.appendChild(itemBox);

    const itemName = document.createElement('div');
    itemName.className = 'kk-item-name';
    itemName.style.display = 'none';

    const badges = document.createElement('div');
    badges.className = 'kk-item-badges';
    const badgeTrail = document.createElement('span');
    badgeTrail.className = 'kk-badge-trail';
    badgeTrail.textContent = 'TRAIL';
    badgeTrail.style.display = 'none';
    const badgeRear = document.createElement('span');
    badgeRear.className = 'kk-badge-rear';
    badgeRear.textContent = 'REAR';
    badgeRear.style.display = 'none';
    badges.appendChild(badgeTrail);
    badges.appendChild(badgeRear);

    const subBar = document.createElement('div');
    subBar.className = 'kk-item-subbar';
    const subBarFill = document.createElement('div');
    subBarFill.className = 'kk-item-subbar-fill';
    subBar.appendChild(subBarFill);

    const orbitPips = document.createElement('div');
    orbitPips.className = 'kk-orbit-pips';
    const orbitPipEls: HTMLSpanElement[] = [];
    for (let i = 0; i < 3; i++) {
      const pip = document.createElement('span');
      pip.className = 'kk-orbit-pip';
      orbitPips.appendChild(pip);
      orbitPipEls.push(pip);
    }

    // Battle balloons / ALIVE count and mission goals dock under the item box,
    // keeping the centre column clear for the mirror, countdown and the driver.
    const modeHud = document.createElement('div');
    modeHud.className = 'kk-mode-hud';

    tl.appendChild(itemBoxWrap);
    tl.appendChild(itemName);
    tl.appendChild(badges);
    tl.appendChild(subBar);
    tl.appendChild(orbitPips);
    tl.appendChild(modeHud);
    root.appendChild(tl);

    // Top-Center: Countdown, Wrong-Way, Lap Banner (between mirror and driver)
    const tc = document.createElement('div');
    tc.className = 'kk-hud-tc';

    const countdown = document.createElement('div');
    countdown.className = 'kk-countdown';

    const revMeter = document.createElement('div');
    revMeter.className = 'kk-rev-meter';
    revMeter.innerHTML = `<div class="kk-rev-label">START BOOST REV</div><div class="kk-rev-track"><div class="kk-rev-sweet"></div><div class="kk-rev-fill"></div></div>`;
    const revLabel = revMeter.querySelector('.kk-rev-label') as HTMLDivElement;
    const revFill = revMeter.querySelector('.kk-rev-fill') as HTMLDivElement;

    const wrongWay = document.createElement('div');
    wrongWay.className = 'kk-wrong-way';
    wrongWay.textContent = 'WRONG WAY!';

    const banner = document.createElement('div');
    banner.className = 'kk-banner';

    tc.appendChild(countdown);
    tc.appendChild(wrongWay);
    tc.appendChild(banner);
    root.appendChild(tc);
    // The start-boost gauge sits low and centred, under the kart and above the
    // control hints, so it never stacks onto the countdown or the driver's head.
    root.appendChild(revMeter);

    // Top-Right: Telemetry
    const tr = document.createElement('div');
    tr.className = 'kk-hud-tr';
    const card = document.createElement('div');
    card.className = 'kk-telemetry-card';

    const lapRow = document.createElement('div');
    lapRow.className = 'kk-lap-row';
    const lapLabel = document.createElement('span');
    lapLabel.className = 'kk-lap-label';
    lapLabel.textContent = 'LAP';
    const lapVal = document.createElement('span');
    lapVal.className = 'kk-lap-val';
    lapVal.textContent = '1 / 3';
    lapRow.appendChild(lapLabel);
    lapRow.appendChild(lapVal);

    const timerVal = document.createElement('div');
    timerVal.className = 'kk-timer-val';
    timerVal.textContent = '00:00.00';

    const collectRow = document.createElement('div');
    collectRow.className = 'kk-collect-row';
    const ringStat = document.createElement('span');
    ringStat.className = 'kk-ring-stat';
    ringStat.innerHTML = `<span>${icon('ring')}</span><span class="kk-ring-num">0</span>`;
    const ringVal = ringStat.querySelector('.kk-ring-num') as HTMLSpanElement;

    const shroomStat = document.createElement('span');
    shroomStat.className = 'kk-shroom-stat';
    shroomStat.innerHTML = `<span>${icon('star')}</span><span class="kk-shroom-num">0/4</span>`;
    const shroomVal = shroomStat.querySelector('.kk-shroom-num') as HTMLSpanElement;

    collectRow.appendChild(ringStat);
    collectRow.appendChild(shroomStat);

    const chainPips = document.createElement('div');
    chainPips.className = 'kk-chain-pips';
    const chainPipEls: HTMLSpanElement[] = [];
    for (let i = 0; i < RING_CHAIN_POWERUP_THRESHOLD; i++) {
      const pip = document.createElement('span');
      pip.className = 'kk-chain-pip';
      chainPips.appendChild(pip);
      chainPipEls.push(pip);
    }

    // Timer, rings and golden shrooms share one framed dark-navy plate so the
    // digits never dissolve into bright neon skylines.
    const statPlate = document.createElement('div');
    statPlate.className = 'kk-stat-plate';
    statPlate.appendChild(timerVal);
    statPlate.appendChild(collectRow);
    statPlate.appendChild(chainPips);

    card.appendChild(lapRow);
    card.appendChild(statPlate);
    tr.appendChild(card);
    root.appendChild(tr);

    // Bottom-Right: Position, Speedometer, Gear, Drift Charge, Slipstream
    const br = document.createElement('div');
    br.className = 'kk-hud-br';

    const slipBadge = document.createElement('div');
    slipBadge.className = 'kk-slipstream-badge';
    slipBadge.textContent = 'SLIPSTREAM BOOST';

    const row = document.createElement('div');
    row.className = 'kk-pos-speed-row';

    const posBox = document.createElement('div');
    posBox.className = 'kk-pos-box rank-1';
    posBox.dataset.rank = '1';
    const posNum = document.createElement('span');
    posNum.className = 'kk-pos-num';
    posNum.textContent = '1';
    const posOrd = document.createElement('span');
    posOrd.className = 'kk-pos-ord';
    posOrd.textContent = 'ST';
    const posOf = document.createElement('span');
    posOf.className = 'kk-pos-of';
    posOf.textContent = '/8';
    posBox.appendChild(posNum);
    posBox.appendChild(posOrd);
    posBox.appendChild(posOf);

    const speedCard = document.createElement('div');
    speedCard.className = 'kk-speed-card';

    const speedTop = document.createElement('div');
    speedTop.className = 'kk-speed-top';
    const speedLeft = document.createElement('div');
    const speedNum = document.createElement('span');
    speedNum.className = 'kk-speed-num';
    speedNum.textContent = '0';
    const speedUnit = document.createElement('span');
    speedUnit.className = 'kk-speed-unit';
    speedUnit.textContent = 'KM/H';
    speedLeft.appendChild(speedNum);
    speedLeft.appendChild(speedUnit);

    const gearPill = document.createElement('span');
    gearPill.className = 'kk-gear-pill';
    gearPill.textContent = 'G1';

    speedTop.appendChild(speedLeft);
    speedTop.appendChild(gearPill);

    const driftWrap = document.createElement('div');
    driftWrap.className = 'kk-drift-wrap';
    const driftHead = document.createElement('div');
    driftHead.className = 'kk-drift-head';
    const driftTxt = document.createElement('span');
    driftTxt.textContent = 'DRIFT';
    const driftLabel = document.createElement('span');
    driftLabel.textContent = '';
    driftHead.appendChild(driftTxt);
    driftHead.appendChild(driftLabel);

    const driftTrack = document.createElement('div');
    driftTrack.className = 'kk-drift-track';
    const driftFill = document.createElement('div');
    driftFill.className = 'kk-drift-fill';
    driftTrack.appendChild(driftFill);

    driftWrap.appendChild(driftHead);
    driftWrap.appendChild(driftTrack);

    speedCard.appendChild(speedTop);
    speedCard.appendChild(driftWrap);

    row.appendChild(posBox);
    row.appendChild(speedCard);
    br.appendChild(slipBadge);
    br.appendChild(row);
    root.appendChild(br);

    // Bottom-Center: Mario Kart-style Incoming-Threat Lock-On Warning Alert
    const threatAlert = document.createElement('div');
    threatAlert.className = 'kk-threat-alert';
    threatAlert.style.display = 'none';
    threatAlert.innerHTML =
      `<span class="kk-threat-chev" aria-hidden="true">${icon('up')}</span>` +
      `<canvas class="kk-threat-canvas kk-pixel" width="32" height="32"></canvas>` +
      `<div class="kk-threat-meta">` +
      `<span class="kk-threat-label">INCOMING!</span>` +
      `<span class="kk-threat-dist">24m</span>` +
      `</div>` +
      `<span class="kk-threat-chev" aria-hidden="true">${icon('up')}</span>`;
    const threatCanvas = threatAlert.querySelector('.kk-threat-canvas') as HTMLCanvasElement;
    const threatCtx = threatCanvas.getContext('2d');
    const threatLabel = threatAlert.querySelector('.kk-threat-label') as HTMLSpanElement;
    const threatDist = threatAlert.querySelector('.kk-threat-dist') as HTMLSpanElement;
    root.appendChild(threatAlert);

    const koBanner = document.createElement('div');
    koBanner.className = 'kk-ko-banner';
    koBanner.textContent = 'ELIMINATED!';
    root.appendChild(koBanner);

    return {
      root,
      speedlines,
      vignette,
      flash,
      calloutPool,
      calloutCursor: 0,
      playerTag,
      mirrorFrame,
      itemBoxWrap,
      itemBox,
      itemCanvas,
      itemCtx,
      itemEmpty,
      itemName,
      badgeTrail,
      badgeRear,
      subBar,
      subBarFill,
      orbitPips,
      orbitPipEls,
      countdown,
      revMeter,
      revLabel,
      revFill,
      wrongWay,
      banner,
      modeHud,
      lapRow,
      lapVal,
      timerVal,
      ringStat,
      ringVal,
      shroomVal,
      chainPips,
      chainPipEls,
      slipBadge,
      posBox,
      posNum,
      posOrd,
      posOf,
      speedCard,
      speedNum,
      gearPill,
      driftWrap,
      driftLabel,
      driftFill,
      threatAlert,
      threatCanvas,
      threatCtx,
      threatLabel,
      threatDist,
      koBanner,
      lastProcessedTick: -1,
      lastDrawnItem: null,
      lastDrawnRevision: -1,
      lastThreatKind: null,
      lastThreatDistText: '',
      lastThreatVisible: false,
      lastThreatUrgent: false,
      lastThreatRevision: -1,
      lastItemNameText: '',
      lastLapSeen: 0,
      lastLapText: '',
      lastTimerText: '',
      lastRingCount: -1,
      lastShroomText: '',
      lastChainLit: -1,
      lastRank: 0,
      lastRankClass: 'rank-1',
      lastRankOfText: '',
      lastRankCalloutTick: -999,
      lastSpeedText: '',
      lastGear: 1,
      lastDriftPct: -1,
      lastDriftTier: 0,
      lastSpeedlineTier: 'none',
      lastSpeedlineAlpha: '0',
      lastRevState: 'idle',
      wasSpinning: false,
      prevHeldItem: null,
      prevBoostTimer: 0,
      prevHitFlashTimer: 0,
      prevSpinoutTimer: 0,
      prevStartRevStallTicks: 0,
      prevTrickCount: 0,
      bannerTicksLeft: 0,
      bannerText: '',
      bannerFinal: false,
      lastCountdownText: '',
      lastModeHtml: '',
    };
  }

  private spawnCallout(pane: PaneRefs, text: string, tone: CalloutTone): void {
    const slot = pane.calloutPool[pane.calloutCursor];
    const slotIndex = pane.calloutCursor;
    pane.calloutCursor = (pane.calloutCursor + 1) % CALLOUT_POOL_SIZE;

    // Slight vertical stagger high in the upper sky (well clear of horizon & kart helmet!)
    slot.style.top = `${slotIndex % 2 === 0 ? 44 : 58}%`;
    slot.className = `kk-callout tone-${tone}`;
    slot.textContent = text;
    void slot.offsetWidth;
    slot.classList.add('is-pop');
  }

  private drawThreatIcon(pane: PaneRefs, kind: ProjectileKind): void {
    if (pane.lastThreatKind === kind && pane.lastThreatRevision === this.packRevision) {
      return;
    }
    pane.lastThreatKind = kind;
    pane.lastThreatRevision = this.packRevision;

    const ctx = pane.threatCtx;
    if (!ctx) return;
    ctx.clearRect(0, 0, 32, 32);
    ctx.imageSmoothingEnabled = false;

    const powerupForKind: PowerupId | null =
      kind === 'loconut'
        ? 'loconut'
        : kind === 'pumpking'
          ? 'pumpking'
          : kind === 'greenMelon'
            ? 'greenMelon'
            : kind === 'pineapple'
              ? 'pineapple'
              : kind === 'tomato'
                ? 'tomato'
                : null;

    const strip = this.packManager.getSpriteCanvasOrImage('hud/roulette-strip');
    if (strip && powerupForKind) {
      const def = getPowerupDef(powerupForKind);
      const idx = Math.max(0, Math.min(SPRITESHEET_CONFIG.rouletteItemCount - 1, def.stripIndex));
      const sw =
        strip instanceof HTMLCanvasElement ? strip.width : strip.naturalWidth || strip.width;
      const sh =
        strip instanceof HTMLCanvasElement ? strip.height : strip.naturalHeight || strip.height;
      const cellW = Math.max(1, Math.floor(sw / SPRITESHEET_CONFIG.rouletteItemCount));
      ctx.drawImage(strip, idx * cellW, 0, cellW, sh, 0, 0, 32, 32);
      return;
    }

    // Crisp fallback warning emblem for non-powerup hazards
    ctx.fillStyle = '#ff3b5c';
    ctx.beginPath();
    ctx.moveTo(16, 4);
    ctx.lineTo(29, 27);
    ctx.lineTo(3, 27);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#fff5a8';
    ctx.fillRect(14, 11, 4, 9);
    ctx.fillRect(14, 22, 4, 4);
  }

  private triggerBanner(pane: PaneRefs, text: string, isFinal: boolean, ticks = 72): void {
    pane.bannerText = text;
    pane.bannerFinal = isFinal;
    pane.bannerTicksLeft = ticks;
    pane.banner.textContent = text;
    pane.banner.style.display = 'block';
    pane.banner.className = `kk-banner${isFinal ? ' is-final' : ''}`;
    void pane.banner.offsetWidth;
    pane.banner.classList.add('is-flash');
  }

  private triggerPaneFlash(pane: PaneRefs, kind: FlashKind, shake = false): void {
    pane.flash.className = 'kk-pane-flash';
    void pane.flash.offsetWidth;
    pane.flash.classList.add(kind);

    if (shake) {
      retriggerClass(pane.root, 'is-hit-shake');
    }
  }

  private drawRouletteIcon(pane: PaneRefs, itemId: PowerupId | null): void {
    if (!itemId) {
      if (pane.itemCanvas.style.display !== 'none') {
        pane.itemCanvas.style.display = 'none';
      }
      if (pane.itemEmpty.style.display !== 'inline') {
        pane.itemEmpty.style.display = 'inline';
      }
      pane.lastDrawnItem = null;
      return;
    }

    if (pane.itemCanvas.style.display !== 'block') {
      pane.itemCanvas.style.display = 'block';
    }
    if (pane.itemEmpty.style.display !== 'none') {
      pane.itemEmpty.style.display = 'none';
    }

    if (pane.lastDrawnItem === itemId && pane.lastDrawnRevision === this.packRevision) {
      return;
    }
    pane.lastDrawnItem = itemId;
    pane.lastDrawnRevision = this.packRevision;

    const ctx = pane.itemCtx;
    if (!ctx) return;

    const strip = this.packManager.getSpriteCanvasOrImage('hud/roulette-strip');
    const def = getPowerupDef(itemId);
    const idx = Math.max(0, Math.min(SPRITESHEET_CONFIG.rouletteItemCount - 1, def.stripIndex));

    ctx.clearRect(0, 0, 32, 32);
    ctx.imageSmoothingEnabled = false;

    if (strip) {
      const sw =
        strip instanceof HTMLCanvasElement ? strip.width : strip.naturalWidth || strip.width;
      const sh =
        strip instanceof HTMLCanvasElement ? strip.height : strip.naturalHeight || strip.height;
      const cellW = Math.max(1, Math.floor(sw / SPRITESHEET_CONFIG.rouletteItemCount));
      ctx.drawImage(strip, idx * cellW, 0, cellW, sh, 0, 0, 32, 32);
    }
  }

  private processTickEventsAndJuice(
    pane: PaneRefs,
    kart: KartState,
    state: SimState,
    showRank: boolean
  ): void {
    // Handle restart/new session rewind cleanly
    if (state.tick < pane.lastProcessedTick) {
      pane.root.classList.remove('is-nitro-active');
      pane.lastProcessedTick = -1;
      pane.lastRank = 0;
      pane.lastRingCount = -1;
      pane.lastRankCalloutTick = -999;
      pane.prevBoostTimer = 0;
      pane.prevHitFlashTimer = 0;
      pane.prevSpinoutTimer = 0;
      pane.prevStartRevStallTicks = 0;
      pane.prevTrickCount = 0;
      pane.wasSpinning = false;
      pane.prevHeldItem = null;
    }

    if (state.tick === pane.lastProcessedTick) {
      return;
    }
    pane.lastProcessedTick = state.tick;

    let hitFlashTriggered = false;
    let boostFlashTier: 0 | 1 | 2 | 3 = 0;
    let lockBurstTriggered = false;
    let itemFiredTriggered = false;
    let nitroFired = false;
    let directHitEmitted = false;
    let trickCalloutEmitted = false;

    // 1. Process SimEvents deduped strictly per state.tick
    const events = state.events;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      switch (ev.type) {
        case 'kart_trick':
          if (ev.kartId === kart.id) {
            trickCalloutEmitted = true;
            this.spawnCallout(pane, 'TRICK!!', 'gold-green');
            boostFlashTier = Math.max(boostFlashTier, 1) as 0 | 1 | 2 | 3;
          }
          break;

        case 'finalLap':
          if (ev.kartId === kart.id) {
            pane.lastLapSeen = Math.max(pane.lastLapSeen, kart.lap);
            this.triggerBanner(pane, 'FINAL LAP!', true, 72);
          }
          break;

        case 'driftRelease':
          if (ev.kartId === kart.id) {
            if (ev.tier === 3) {
              this.spawnCallout(pane, 'ULTRA TURBO!!', 'gold');
              boostFlashTier = Math.max(boostFlashTier, 3) as 0 | 1 | 2 | 3;
            } else if (ev.tier === 2) {
              this.spawnCallout(pane, 'SUPER TURBO!', 'emerald');
              boostFlashTier = Math.max(boostFlashTier, 2) as 0 | 1 | 2 | 3;
            } else {
              this.spawnCallout(pane, 'MINI TURBO!', 'cyan');
              boostFlashTier = Math.max(boostFlashTier, 1) as 0 | 1 | 2 | 3;
            }
          }
          break;

        case 'boostTrigger':
          if (ev.kartId === kart.id) {
            boostFlashTier = Math.max(boostFlashTier, ev.tier) as 0 | 1 | 2 | 3;
            if (ev.source === 'start') {
              this.spawnCallout(pane, 'ROCKET START!!', 'gold-green');
            }
          }
          break;

        case 'slipstreamTrigger':
          if (ev.kartId === kart.id) {
            this.spawnCallout(pane, 'SLIPSTREAM BOOST!', 'cyan');
            boostFlashTier = Math.max(boostFlashTier, 1) as 0 | 1 | 2 | 3;
          }
          break;

        case 'ringChainBonus':
          if (ev.kartId === kart.id) {
            this.spawnCallout(pane, '6x RING CHAIN!', 'gold');
            retriggerClass(pane.chainPips, 'is-chain-flash');
            boostFlashTier = Math.max(boostFlashTier, 2) as 0 | 1 | 2 | 3;
          }
          break;

        case 'shieldBlock':
          if (ev.kartId === kart.id) {
            this.spawnCallout(pane, 'SHIELD BLOCKED!', 'emerald');
          }
          break;

        case 'itemHit':
          if (ev.victimId === kart.id) {
            hitFlashTriggered = true;
          } else if (ev.attackerId === kart.id && !directHitEmitted) {
            directHitEmitted = true;
            this.spawnCallout(pane, 'DIRECT HIT!', 'orange');
          }
          break;

        case 'battleHit':
          if (ev.victimId === kart.id) {
            hitFlashTriggered = true;
          } else if (ev.attackerId === kart.id && !directHitEmitted) {
            directHitEmitted = true;
            this.spawnCallout(pane, 'DIRECT HIT!', 'orange');
          }
          break;

        case 'battleKO':
          if (ev.attackerId === kart.id && ev.victimId !== kart.id) {
            this.spawnCallout(pane, 'KNOCKOUT!', 'magenta');
          }
          break;

        case 'relicSteal':
          if (ev.thiefId === kart.id) {
            this.spawnCallout(pane, 'RELIC STOLEN!', 'gold');
          }
          break;

        case 'cannonLaunch':
          if (ev.kartId === kart.id) {
            this.spawnCallout(pane, 'CANNON LAUNCH!', 'cyan');
            boostFlashTier = Math.max(boostFlashTier, 3) as 0 | 1 | 2 | 3;
          }
          break;

        case 'itemRouletteLock':
          if (ev.kartId === kart.id) {
            lockBurstTriggered = true;
          }
          break;

        case 'itemUse':
          if (ev.kartId === kart.id) {
            itemFiredTriggered = true;
            if (ev.item === 'boost3') nitroFired = true;
          }
          break;

        default:
          break;
      }
    }

    // 2. State-transition fallback triggers (deduped cleanly per tick — immune to multi-tick 30fps steps!)
    if (!trickCalloutEmitted && kart.trickCount > pane.prevTrickCount) {
      this.spawnCallout(pane, 'TRICK!!', 'gold-green');
      boostFlashTier = Math.max(boostFlashTier, 1) as 0 | 1 | 2 | 3;
    }

    if (kart.startRevStallTicks > 0 && pane.prevStartRevStallTicks === 0) {
      this.spawnCallout(pane, 'OVER-REV STALL!', 'red');
      hitFlashTriggered = true;
    }

    if (
      !hitFlashTriggered &&
      ((kart.hitFlashTimer > pane.prevHitFlashTimer + 0.08 && kart.hitFlashTimer >= 0.22) ||
        kart.spinoutTimer > pane.prevSpinoutTimer + 0.1)
    ) {
      hitFlashTriggered = true;
    }

    if (boostFlashTier === 0 && kart.boostTimer > pane.prevBoostTimer + 0.22) {
      boostFlashTier = Math.max(1, kart.boostTier) as 1 | 2 | 3;
    }

    // A render frame can skip the item-use tick. Recover from the held item
    // transition, but never recolor a normal tier-three drift or Super Golden.
    if (kart.boostTimer <= 0 || kart.boostTier !== 3 || kart.goldenTimer > 0) {
      pane.root.classList.remove('is-nitro-active');
    } else if (nitroFired || (pane.prevHeldItem === 'boost3' && !kart.heldItem && boostFlashTier === 3)) {
      pane.root.classList.add('is-nitro-active');
      this.spawnCallout(pane, 'MEGA NITRO!', 'cyan');
    }

    // Fire edge flashes (hit overrides boost flash if simultaneous)
    if (hitFlashTriggered) {
      this.triggerPaneFlash(pane, 'flash-hit', true);
    } else if (boostFlashTier > 0) {
      const flashKind: FlashKind =
        boostFlashTier >= 3
          ? 'flash-boost-gold'
          : boostFlashTier === 2
            ? 'flash-boost-emerald'
            : 'flash-boost-cyan';
      this.triggerPaneFlash(pane, flashKind, false);
    }

    // Item Lock-In Pop & Expanding Ring Flash / Fire Recoil Squish
    const isSpinning = kart.rouletteTimer > 0;
    const heldOrTrail = kart.trailingItem ?? kart.heldItem;
    if (lockBurstTriggered || (pane.wasSpinning && !isSpinning && heldOrTrail !== null)) {
      retriggerClass(pane.itemBox, 'is-lock-pop');
      retriggerClass(pane.itemBoxWrap, 'is-lock-pop');
    } else if (
      itemFiredTriggered ||
      (!isSpinning && pane.prevHeldItem !== null && heldOrTrail === null)
    ) {
      retriggerClass(pane.itemBox, 'is-fire-recoil');
    }

    // Rank Climb Callout (racing after grace ticks, cooldown-throttled)
    if (
      showRank &&
      state.phase === 'racing' &&
      !kart.finished &&
      state.raceTicks >= 120 &&
      pane.lastRank > 0 &&
      kart.rank < pane.lastRank &&
      state.tick - pane.lastRankCalloutTick >= 110
    ) {
      pane.lastRankCalloutTick = state.tick;
      if (kart.rank === 1) {
        this.spawnCallout(pane, 'TAKEN THE LEAD!!', 'gold');
      } else {
        this.spawnCallout(pane, `OVERTAKE! #${kart.rank}`, 'cyan');
      }
    }

    // Ring pickup pop
    if (pane.lastRingCount >= 0 && kart.rings > pane.lastRingCount) {
      retriggerClass(pane.ringStat, 'is-ring-pop');
    }

    // Store transition tracking state
    pane.wasSpinning = isSpinning;
    pane.prevHeldItem = heldOrTrail;
    pane.prevBoostTimer = kart.boostTimer;
    pane.prevHitFlashTimer = kart.hitFlashTimer;
    pane.prevSpinoutTimer = kart.spinoutTimer;
    pane.prevStartRevStallTicks = kart.startRevStallTicks;
    pane.prevTrickCount = kart.trickCount;
  }

  private updateSpeedlinesAndVignette(
    pane: PaneRefs,
    kart: KartState,
    state: SimState,
    isLapMode: boolean
  ): void {
    // 1. Dynamic radial speed lines intensity & tier color
    let tier: SpeedlineTier = 'none';
    let alpha = 0;

    if (kart.goldenTimer > 0) {
      tier = 'golden';
      alpha = 0.94;
    } else if (kart.boostTimer > 0) {
      if (kart.boostTier >= 3) {
        tier = 'tier3';
        alpha = 0.9;
      } else if (kart.boostTier === 2) {
        tier = 'tier2';
        alpha = 0.76;
      } else {
        tier = 'tier1';
        alpha = 0.62;
      }
    } else if (kart.slipstreamActive) {
      tier = 'tier1';
      alpha = 0.68;
    } else if (kart.slipstreamTimer >= 0.5) {
      tier = 'tier1';
      alpha = Math.min(0.42, 0.16 + ((kart.slipstreamTimer - 0.5) / 2.5) * 0.26);
    } else if (state.phase === 'racing' && !kart.finished) {
      const spec = SPEED_CLASSES[state.speedClass] ?? SPEED_CLASSES[2];
      const topGearSpec = GEARBOX_CURVE[spec.baseTopGear] ?? GEARBOX_CURVE[4];
      const topBaseSpeed = Math.max(12, topGearSpec.speedToMoveMax * spec.speedMultiplier);
      const speedRatio = Math.abs(kart.forwardSpeed) / topBaseSpeed;
      if (speedRatio >= 0.86 && kart.gear >= 3) {
        tier = 'tier1';
        alpha = Math.min(0.36, ((speedRatio - 0.86) / 0.28) * 0.36);
      }
    }

    if (tier !== pane.lastSpeedlineTier) {
      pane.lastSpeedlineTier = tier;
      pane.speedlines.className =
        tier === 'none'
          ? 'kk-speedlines'
          : tier === 'golden'
            ? 'kk-speedlines is-active sl-golden'
            : tier === 'tier3'
              ? 'kk-speedlines is-active sl-tier-3'
              : tier === 'tier2'
                ? 'kk-speedlines is-active sl-tier-2'
                : 'kk-speedlines is-active sl-tier-1';
    }

    const alphaStr = alpha <= 0.01 ? '0' : alpha.toFixed(2);
    if (alphaStr !== pane.lastSpeedlineAlpha) {
      pane.lastSpeedlineAlpha = alphaStr;
      pane.speedlines.style.setProperty('--kk-sl-alpha', alphaStr);
    }

    // 2. Reactive edge vignette (Golden Overdrive > Boost Edge > Final Lap Pulse)
    const isGolden = kart.goldenTimer > 0;
    const isGoldenWarn = isGolden && kart.goldenTimer < GOLDEN_BLINK_WARN_SEC;
    const isFinalLap =
      isLapMode &&
      state.phase === 'racing' &&
      !kart.finished &&
      state.laps > 1 &&
      kart.lap === state.laps - 1;
    const isBoostEdge = !isGolden && (kart.boostTimer > 0 || kart.slipstreamActive);

    pane.vignette.classList.toggle('is-golden-overdrive', isGolden);
    pane.vignette.classList.toggle('is-golden-warn', isGoldenWarn);
    pane.vignette.classList.toggle('is-final-lap-edge', !isGolden && isFinalLap);
    pane.vignette.classList.toggle('is-boost-edge', isBoostEdge);
    pane.vignette.classList.toggle('is-boost-t2', isBoostEdge && kart.boostTier === 2);
    pane.vignette.classList.toggle('is-boost-t3', isBoostEdge && kart.boostTier >= 3);
  }

  private updatePane(
    pane: PaneRefs,
    kart: KartState,
    state: SimState,
    settings: RenderSettings,
    input: InputFrame | undefined,
    isSinglePlayer: boolean
  ): void {
    const isLapMode =
      state.mode !== 'battle' && (state.mode !== 'mission' || state.missionType === 'race');
    const showRank =
      state.mode !== 'timeTrial' && (state.mode !== 'mission' || state.missionType === 'race');

    // 0. Process tick-deduped events, popups, flashes, and screen-space juice
    this.processTickEventsAndJuice(pane, kart, state, showRank);
    this.updateSpeedlinesAndVignette(pane, kart, state, isLapMode);

    // 1. Rear-View Mirror bezel (1P only)
    const showMirror = isSinglePlayer && settings.showRearMirror && !input?.lookBack;
    const mirrorDisp = showMirror ? 'block' : 'none';
    if (pane.mirrorFrame.style.display !== mirrorDisp) {
      pane.mirrorFrame.style.display = mirrorDisp;
    }

    // 2. Roulette Item Box
    const isSpinning = kart.rouletteTimer > 0;
    const shownItem: PowerupId | null = isSpinning
      ? kart.rouletteDisplayItem
      : kart.trailingItem ?? kart.heldItem;

    this.drawRouletteIcon(pane, shownItem);
    const megaNitro = shownItem === 'boost3' && !isSpinning;
    pane.itemBoxWrap.classList.toggle('is-mega-nitro', megaNitro);
    pane.itemBox.classList.toggle('is-spinning', isSpinning);
    pane.itemBoxWrap.classList.toggle('is-spinning', isSpinning);
    pane.itemBox.classList.toggle('is-golden', kart.goldenTimer > 0);
    pane.itemBox.classList.toggle('is-shield', kart.shieldActive);

    let itemNameText = '';
    if (shownItem && !isSpinning) {
      const def = getPowerupDef(shownItem);
      itemNameText = megaNitro ? def.name : def.shortName;
    } else if (isSpinning) {
      itemNameText = 'ROLLING...';
    } else if (kart.tomatoAmmoTimer > 0) {
      itemNameText = 'TOMATO!';
    } else if (kart.orbitMelons > 0) {
      itemNameText = `3x MELON (${kart.orbitMelons})`;
    } else if (kart.goldenTimer > 0) {
      itemNameText = 'GOLDEN!';
    }

    if (itemNameText !== pane.lastItemNameText) {
      pane.lastItemNameText = itemNameText;
      if (itemNameText) {
        pane.itemName.textContent = itemNameText;
        pane.itemName.style.display = 'block';
      } else {
        pane.itemName.style.display = 'none';
      }
    }

    const trailDisp = kart.trailingItem ? 'inline-block' : 'none';
    if (pane.badgeTrail.style.display !== trailDisp) {
      pane.badgeTrail.style.display = trailDisp;
    }
    const rearDisp = input?.aimBackward ? 'inline-block' : 'none';
    if (pane.badgeRear.style.display !== rearDisp) {
      pane.badgeRear.style.display = rearDisp;
    }

    // Sub-bar: Tomato ammo OR Golden overdrive timer
    if (kart.tomatoAmmoTimer > 0) {
      pane.subBar.style.display = 'block';
      pane.subBarFill.style.width = `${Math.min(100, (kart.tomatoAmmoTimer / 4.0) * 100).toFixed(1)}%`;
      pane.subBarFill.style.background = 'linear-gradient(90deg, #ff3b5c, #ff8c24)';
    } else if (kart.goldenTimer > 0) {
      pane.subBar.style.display = 'block';
      pane.subBarFill.style.width = `${Math.min(100, (kart.goldenTimer / GOLDEN_BOOST_LIFE_SEC) * 100).toFixed(1)}%`;
      pane.subBarFill.style.background = 'linear-gradient(90deg, #ffd43b, #fff5a8)';
    } else if (pane.subBar.style.display !== 'none') {
      pane.subBar.style.display = 'none';
    }

    // Orbit Melon pips
    const orbitDisp = kart.orbitMelons > 0 ? 'flex' : 'none';
    if (pane.orbitPips.style.display !== orbitDisp) {
      pane.orbitPips.style.display = orbitDisp;
    }
    if (kart.orbitMelons > 0) {
      for (let i = 0; i < 3; i++) {
        pane.orbitPipEls[i].style.opacity = i < kart.orbitMelons ? '1' : '0.18';
      }
    }

    // 3. Countdown 3-2-1-GO Spectacle & Start-Rev Gauge with Sweet Spot highlight
    let cdText = '';
    let cdClass = '';
    if (state.phase === 'countdown') {
      const val = Math.max(1, Math.min(3, Math.ceil(state.countdownTicks / 60)));
      cdText = String(val);
      cdClass = `cd-${val}`;

      if (pane.revMeter.style.display !== 'block') {
        pane.revMeter.style.display = 'block';
      }
      const revPct = Math.max(0, Math.min(100, (kart.startRevCharge / 1.45) * 100));
      pane.revFill.style.width = `${revPct.toFixed(1)}%`;

      const revState: 'idle' | 'sweet' | 'overrev' =
        kart.startRevCharge > START_REV_CONFIG.overRevThreshold
          ? 'overrev'
          : kart.gear >= START_REV_CONFIG.sweetSpotMinGear &&
              kart.startRevCharge <= START_REV_CONFIG.sweetSpotMaxCharge
            ? 'sweet'
            : 'idle';

      if (revState !== pane.lastRevState) {
        pane.lastRevState = revState;
        pane.revMeter.classList.toggle('is-sweet', revState === 'sweet');
        pane.revMeter.classList.toggle('is-overrev', revState === 'overrev');
        pane.revLabel.innerHTML =
          revState === 'sweet'
            ? `${icon('star')} SWEET SPOT! ${icon('star')}`
            : revState === 'overrev'
              ? 'OVER-REV! EASE OFF!'
              : 'START BOOST REV';
      }
    } else {
      if (pane.revMeter.style.display !== 'none') {
        pane.revMeter.style.display = 'none';
      }
      if (pane.lastRevState !== 'idle') {
        pane.lastRevState = 'idle';
        pane.revMeter.classList.remove('is-sweet', 'is-overrev');
        pane.revLabel.textContent = 'START BOOST REV';
      }
      if (state.phase === 'racing' && state.raceTicks <= 52) {
        cdText = 'GO!!';
        cdClass = 'is-go';
      }
    }

    if (cdText) {
      if (pane.countdown.style.display !== 'block') {
        pane.countdown.style.display = 'block';
      }
      if (pane.lastCountdownText !== cdText) {
        pane.lastCountdownText = cdText;
        pane.countdown.className = `kk-countdown ${cdClass}`;
        pane.countdown.textContent = cdText;
        // Retrigger slamming entrance animation cleanly
        pane.countdown.style.animation = 'none';
        void pane.countdown.offsetWidth;
        pane.countdown.style.animation = '';
      }
    } else if (pane.lastCountdownText !== '') {
      pane.countdown.style.display = 'none';
      pane.lastCountdownText = '';
    }

    // 4. Wrong-Way Alert & Lap / Final Lap Banner
    const wwDisp = kart.wrongWay ? 'block' : 'none';
    if (pane.wrongWay.style.display !== wwDisp) {
      pane.wrongWay.style.display = wwDisp;
    }

    if (isLapMode && state.phase === 'racing' && kart.lap > pane.lastLapSeen) {
      pane.lastLapSeen = kart.lap;
      if (kart.lap < state.laps) {
        const displayLap = kart.lap + 1;
        const isFinal = displayLap === state.laps && state.laps > 1;
        this.triggerBanner(
          pane,
          isFinal ? 'FINAL LAP!' : `LAP ${displayLap} / ${state.laps}`,
          isFinal,
          72
        );
      } else if (kart.finished) {
        this.triggerBanner(pane, 'FINISH!', false, 84);
      }
    }

    if (pane.bannerTicksLeft > 0) {
      pane.bannerTicksLeft--;
      if (pane.banner.style.display !== 'block') {
        pane.banner.style.display = 'block';
      }
    } else if (pane.banner.style.display !== 'none') {
      pane.banner.style.display = 'none';
      pane.banner.classList.remove('is-flash');
    }

    // 4b. Incoming-Threat Lock-On Warning (Mario Kart-style flashing bottom-center alert!)
    const threat = state.phase === 'racing' && !kart.finished ? kart.incomingThreat : null;
    if (threat) {
      if (!pane.lastThreatVisible) {
        pane.lastThreatVisible = true;
        pane.threatAlert.style.display = 'inline-flex';
      }
      this.drawThreatIcon(pane, threat.kind);
      const isUrgent = threat.urgency >= 0.62 || threat.distance <= 18;
      if (isUrgent !== pane.lastThreatUrgent) {
        pane.lastThreatUrgent = isUrgent;
        pane.threatAlert.classList.toggle('is-urgent', isUrgent);
      }
      const labelTxt =
        threat.kind === 'loconut'
          ? 'LOCK-ON!'
          : threat.kind === 'pumpking'
            ? 'PUMPKING!'
            : 'INCOMING!';
      if (pane.threatLabel.textContent !== labelTxt) {
        pane.threatLabel.textContent = labelTxt;
      }
      const distTxt = `${Math.max(1, Math.round(threat.distance))}m`;
      if (distTxt !== pane.lastThreatDistText) {
        pane.lastThreatDistText = distTxt;
        pane.threatDist.textContent = distTxt;
      }
    } else if (pane.lastThreatVisible) {
      pane.lastThreatVisible = false;
      pane.lastThreatUrgent = false;
      pane.threatAlert.style.display = 'none';
      pane.threatAlert.classList.remove('is-urgent');
    }

    // 5. Battle / Mission Mode HUD strip
    this.updateModeStrip(pane, kart, state);

    // 6. Top-Right Telemetry (Lap, Race Timer, Rings, 6-Chain, Shrooms)
    const lapRowDisp = isLapMode ? 'flex' : 'none';
    if (pane.lapRow.style.display !== lapRowDisp) {
      pane.lapRow.style.display = lapRowDisp;
    }
    if (isLapMode) {
      const shownLap = Math.min(state.laps, kart.lap + 1);
      const lapTxt = `${shownLap} / ${state.laps}`;
      if (lapTxt !== pane.lastLapText) {
        pane.lastLapText = lapTxt;
        pane.lapVal.textContent = lapTxt;
      }
    }

    const timerTxt = formatRaceTime(state.raceTicks * SIM_DT);
    if (timerTxt !== pane.lastTimerText) {
      pane.lastTimerText = timerTxt;
      pane.timerVal.textContent = timerTxt;
    }

    if (kart.rings !== pane.lastRingCount) {
      pane.lastRingCount = kart.rings;
      pane.ringVal.textContent = String(kart.rings);
    }

    const shroomTxt = `${kart.goldenShrooms}/${this.currentShroomQuota}`;
    if (shroomTxt !== pane.lastShroomText) {
      pane.lastShroomText = shroomTxt;
      pane.shroomVal.textContent = shroomTxt;
    }

    const chainLit = kart.ringChain % RING_CHAIN_POWERUP_THRESHOLD;
    if (chainLit !== pane.lastChainLit) {
      pane.lastChainLit = chainLit;
      for (let i = 0; i < pane.chainPipEls.length; i++) {
        pane.chainPipEls[i].classList.toggle('is-lit', i < chainLit);
      }
    }

    // 7. Bottom-Right Position Badge, Speedometer, Gear, Drift Charge, Slipstream
    const rankDisp = showRank ? 'flex' : 'none';
    if (pane.posBox.style.display !== rankDisp) {
      pane.posBox.style.display = rankDisp;
    }
    if (showRank) {
      const ofTxt = `/${state.karts.length}`;
      if (ofTxt !== pane.lastRankOfText) {
        pane.lastRankOfText = ofTxt;
        pane.posOf.textContent = ofTxt;
      }

      if (kart.rank !== pane.lastRank) {
        const hadPrevRank = pane.lastRank > 0;
        pane.lastRank = kart.rank;

        const ord = formatOrdinal(kart.rank);
        pane.posNum.textContent = ord.num;
        pane.posOrd.textContent = ord.suffix;
        // 1ST gold, 2ND silver, 3RD bronze, then a distinct arcade colour per place.
        pane.posBox.dataset.rank = String(Math.min(8, Math.max(1, kart.rank)));

        const rankClass =
          kart.rank === 1
            ? 'rank-1'
            : kart.rank === 2
              ? 'rank-2'
              : kart.rank === 3
                ? 'rank-3'
                : 'rank-other';
        if (rankClass !== pane.lastRankClass) {
          pane.posBox.classList.remove(pane.lastRankClass);
          pane.posBox.classList.add(rankClass);
          pane.lastRankClass = rankClass;
        }

        if (hadPrevRank && state.phase === 'racing') {
          retriggerClass(pane.posBox, 'is-rank-pop');
        }
      }
    }

    const kmh = Math.round(Math.abs(kart.forwardSpeed) * 3.6);
    const speedTxt = String(kmh);
    if (speedTxt !== pane.lastSpeedText) {
      pane.lastSpeedText = speedTxt;
      pane.speedNum.textContent = speedTxt;
    }

    const isBoosting = kart.boostTimer > 0 || kart.slipstreamActive;
    const isGolden = kart.goldenTimer > 0;
    pane.speedCard.classList.toggle('is-boosting', isBoosting || isGolden);
    pane.speedCard.classList.toggle('is-boost-t2', isBoosting && kart.boostTier === 2);
    pane.speedCard.classList.toggle('is-boost-t3', isBoosting && kart.boostTier >= 3);
    pane.speedCard.classList.toggle('is-golden', isGolden);

    const displayGear = Math.max(1, Math.min(8, kart.gear + 1));
    if (displayGear !== pane.lastGear) {
      const upshifted = displayGear > pane.lastGear && state.phase === 'racing';
      pane.lastGear = displayGear;
      pane.gearPill.textContent = `G${displayGear}`;
      if (upshifted) {
        retriggerClass(pane.gearPill, 'is-upshift');
      }
    }

    const driftPct = Math.round(
      Math.max(0, Math.min(100, (kart.driftChargeSec / DRIFT_CONFIG.chargeGoalSec) * 100)) * 2
    ) / 2;
    if (driftPct !== pane.lastDriftPct) {
      pane.lastDriftPct = driftPct;
      pane.driftFill.style.width = `${driftPct}%`;
    }

    if (kart.driftTier !== pane.lastDriftTier) {
      pane.lastDriftTier = kart.driftTier;
      pane.driftFill.className = `kk-drift-fill${kart.driftTier > 0 ? ` tier-${kart.driftTier}` : ''}`;
      pane.driftWrap.classList.toggle('is-overcharge', kart.driftTier === 3);
      pane.driftLabel.textContent =
        kart.driftTier === 3
          ? 'MAX!!'
          : kart.driftTier === 2
            ? 'SUPER'
            : kart.driftTier === 1
              ? 'MINI'
              : '';
    }

    const slipOn = kart.slipstreamActive || kart.slipstreamTimer >= 0.5;
    const slipDisp = slipOn ? 'block' : 'none';
    if (pane.slipBadge.style.display !== slipDisp) {
      pane.slipBadge.style.display = slipDisp;
    }
    if (slipOn) {
      const slipTxt = kart.slipstreamActive ? 'SLIPSTREAM BOOST!' : 'DRAFTING...';
      if (pane.slipBadge.textContent !== slipTxt) {
        pane.slipBadge.textContent = slipTxt;
      }
    }

    // Eliminated overlay in Battle Elimination
    const koDisp = state.mode === 'battle' && kart.battleEliminated ? 'flex' : 'none';
    if (pane.koBanner.style.display !== koDisp) {
      pane.koBanner.style.display = koDisp;
    }
  }

  private updateModeStrip(pane: PaneRefs, kart: KartState, state: SimState): void {
    let html = '';

    if (state.mode === 'battle') {
      if (state.battleMode === 'elimination') {
        let balloons = '';
        for (let i = 0; i < kart.maxHp; i++) {
          balloons += `<span class="kk-balloon${i >= kart.hp ? ' is-lost' : ''}"></span>`;
        }
        const aliveCount = state.karts.filter((k) => k.alive && !k.battleEliminated).length;
        html = `<div class="kk-battle-balloons">${balloons}</div><span class="kk-alive-count">ALIVE ${aliveCount}/${state.karts.length}</span>`;
      } else if (state.battleMode === 'relic') {
        const pct = Math.min(100, Math.round((kart.battleScore / 60) * 100));
        const holder = state.karts.find((k) => k.hasRelic);
        const crown = kart.hasRelic
          ? `<span style="color:#ffd43b;font-weight:900;">${icon('crown')} HOLDING RELIC!</span>`
          : `<span style="color:#9eb0d6;font-weight:800;">RELIC: ${holder ? holder.displayName : 'FREE'}</span>`;
        html = `<div class="kk-meter-wrap"><div class="kk-meter-head">${crown}<span>${kart.battleScore}/60</span></div><div class="kk-meter-bar"><div class="kk-meter-fill" style="width:${pct}%;background:linear-gradient(90deg,#ffd43b,#ff8c24);"></div></div></div>`;
      } else if (state.battleMode === 'gloveKO') {
        const energyPct = Math.max(0, Math.min(100, Math.round(kart.gloveEnergy)));
        html = `<div class="kk-meter-wrap"><div class="kk-meter-head"><span style="color:#00e5ff;">GLOVE KO: ${kart.battleScore}</span><span>PWR ${energyPct}%</span></div><div class="kk-meter-bar"><div class="kk-meter-fill" style="width:${energyPct}%;background:linear-gradient(90deg,#ff2bd6,#00e5ff);"></div></div></div>`;
      }
    } else if (state.mode === 'mission') {
      const timeLeft = Math.max(0, state.missionTimeLeftTicks * SIM_DT);
      const urgent = timeLeft <= 10;
      const pct =
        state.missionTarget > 0
          ? Math.min(100, Math.round((state.missionProgress / state.missionTarget) * 100))
          : 0;
      const bossHtml =
        state.bossMaxHp > 0
          ? `<div style="margin-left:8px;color:#ff3b5c;font-weight:900;">BOSS ${state.bossHp}/${state.bossMaxHp}</div>`
          : '';
      html = `<div class="kk-meter-wrap"><div class="kk-meter-head"><span>GOAL ${state.missionProgress}/${state.missionTarget}</span><span style="color:${urgent ? '#ff3b5c' : '#ffd43b'};font-family:var(--kk-font-mono);">${formatRaceTime(timeLeft)}</span></div><div class="kk-meter-bar"><div class="kk-meter-fill" style="width:${pct}%;background:linear-gradient(90deg,#38ff7a,#ffd43b);"></div></div></div>${bossHtml}`;
    }

    if (!html) {
      pane.modeHud.classList.remove('is-visible');
      pane.lastModeHtml = '';
      return;
    }

    pane.modeHud.classList.add('is-visible');
    if (pane.lastModeHtml !== html) {
      pane.lastModeHtml = html;
      pane.modeHud.innerHTML = html;
    }
  }
}
