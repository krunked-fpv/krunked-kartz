// ============================================================================
// KRUNKED KARTZ — MULTI-TOUCH ON-SCREEN RACING CONTROLS & TOUCHPAD STEER ARC
// Crisp, zero-lag Pointer Events overlay for Mobile (portrait & landscape),
// Tablets, and Tesla Center Touchscreen (15"-17" wide browser).
// Zero external dependencies; clean multi-pointer isolation & blur reset.
// ============================================================================

import {
  DEFAULT_CONTROLLER_SETTINGS,
  type ActiveInputDevice,
  type ControllerSettings,
  type DriftTier,
  type PowerupId,
  type TouchInputSnapshot,
} from '../contracts/index.js';
import { getPowerupDef } from '../data/index.js';

export interface TouchControlsCallbacks {
  onTouchStateChange: (snapshot: TouchInputSnapshot) => void;
  onUseItemTap: () => void;
  onHopTap: () => void;
  onPauseTap: () => void;
  onCameraToggleTap: () => void;
  onFullscreenTap: () => void;
  onTouchActivity: () => void;
}

export interface TouchHudFeedbackParams {
  driftTier: DriftTier;
  heldItem: PowerupId | null;
  autoAccelerateActive: boolean;
  isFullscreen: boolean;
  touchpadSteer?: number;
}

const TOUCH_ACTIVE_HOST_CLASS = 'kk-has-touch-controls';
const DRIFT_TIER_LABELS: readonly [string, string, string, string] = [
  'HOP',
  'MINI',
  'SUPER',
  'MAX!',
];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function trySetPointerCapture(el: Element, pointerId: number): void {
  try {
    if (typeof (el as HTMLElement).setPointerCapture === 'function') {
      (el as HTMLElement).setPointerCapture(pointerId);
    }
  } catch {
    // Synthetic PointerEvents in automated tests may not have an active browser pointer.
  }
}

function tryReleasePointerCapture(el: Element, pointerId: number): void {
  try {
    if (
      typeof (el as HTMLElement).hasPointerCapture === 'function' &&
      (el as HTMLElement).hasPointerCapture(pointerId)
    ) {
      (el as HTMLElement).releasePointerCapture(pointerId);
    }
  } catch {
    // Ignore already-released or synthetic pointer IDs.
  }
}

export class TouchControlsOverlay {
  private readonly parentEl: HTMLElement;
  private readonly cb: TouchControlsCallbacks;

  private readonly root: HTMLDivElement;
  private readonly topBar: HTMLDivElement;
  private readonly pauseBtn: HTMLButtonElement;
  private readonly camBtn: HTMLButtonElement;
  private readonly fullscreenBtn: HTMLButtonElement;
  private readonly fullscreenIconEl: HTMLSpanElement;
  private readonly fullscreenLabelEl: HTMLSpanElement;

  private readonly leftCluster: HTMLDivElement;
  private readonly stickZone: HTMLDivElement;
  private readonly stickBase: HTMLDivElement;
  private readonly stickPuck: HTMLDivElement;
  private readonly steerPadsWrap: HTMLDivElement;
  private readonly steerLeftBtn: HTMLButtonElement;
  private readonly steerRightBtn: HTMLButtonElement;

  private readonly rightCluster: HTMLDivElement;
  private readonly driftBtn: HTMLButtonElement;
  private readonly driftSubEl: HTMLSpanElement;
  private readonly itemBtn: HTMLButtonElement;
  private readonly itemCueEl: HTMLSpanElement;
  private readonly gasBtn: HTMLButtonElement;
  private readonly gasAutoTagEl: HTMLSpanElement;
  private readonly brakeBtn: HTMLButtonElement;
  private readonly rearBtn: HTMLButtonElement;

  private readonly touchpadArc: HTMLDivElement;
  private readonly touchpadFill: HTMLDivElement;
  private readonly touchpadNeedle: HTMLDivElement;

  // Settings & visibility state
  private settings: ControllerSettings = { ...DEFAULT_CONTROLLER_SETTINGS };
  private racingVisible = false;
  private activeDevice: ActiveInputDevice = 'keyboard';
  private isTouchCapable = false;
  private isTeslaBrowser = false;
  private hasExplicitKeyboardActivity = false;
  private currentlyVisible = false;

  // Multi-touch pointer ownership (independent per control for simultaneous input!)
  private stickPointerId: number | null = null;
  private stickSteer = 0;
  private readonly steerPadPointers = new Map<number, -1 | 1>();
  private readonly gasPointers = new Set<number>();
  private readonly brakePointers = new Set<number>();
  private readonly driftPointers = new Set<number>();
  private readonly itemPointers = new Set<number>();
  private readonly rearPointers = new Set<number>();

  // Tap debounce timestamps (prevents duplicate fire between pointerdown & synthetic click)
  private lastPauseTapMs = -1000;
  private lastCamTapMs = -1000;
  private lastFullscreenTapMs = -1000;

  // Dirty-tracking for 120 FPS HUD feedback
  private lastDriftTier: DriftTier = 0;
  private lastHeldItem: PowerupId | null | undefined = undefined;
  private lastAutoAccel = false;
  private lastFullscreen = false;
  private lastTouchpadActive = false;
  private lastTouchpadSteerRounded = 0;
  private lastSnapshot: TouchInputSnapshot = {
    steer: 0,
    throttle: 0,
    brake: 0,
    hopDrift: false,
    useItemHeld: false,
    aimBackward: false,
    lookBack: false,
  };

  // Global listener references for clean disposal
  private readonly onWindowPointerMoveBound: (e: PointerEvent) => void;
  private readonly onWindowPointerUpBound: (e: PointerEvent) => void;
  private readonly onWindowPointerDownBound: (e: PointerEvent) => void;
  private readonly onWindowKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onWindowBlurBound: () => void;
  private readonly onVisibilityChangeBound: () => void;
  private readonly onContextMenuBound: (e: Event) => void;

  constructor(parentEl: HTMLElement, callbacks: TouchControlsCallbacks) {
    this.parentEl = parentEl;
    this.cb = callbacks;

    // 1. Main Touch Overlay Root (only interactive children receive pointer events)
    this.root = document.createElement('div');
    this.root.className = 'kk-touch-overlay';
    this.root.dataset.touchLayout = this.settings.touchLayout;
    this.root.setAttribute('aria-label', 'Touch Racing Controls');

    // 2. Top-Center Compact Utility Bar (PAUSE, CAM, FULLSCREEN)
    this.topBar = document.createElement('div');
    this.topBar.className = 'kk-touch-topbar';

    this.pauseBtn = this.createUtilityButton('pause', '⏸', 'PAUSE', 'Pause Race');
    this.camBtn = this.createUtilityButton('camera', '🎥', 'CAM', 'Toggle Camera');
    this.fullscreenBtn = this.createUtilityButton('fullscreen', '⛶', 'FULL', 'Toggle Fullscreen');
    this.fullscreenIconEl = this.fullscreenBtn.querySelector('.kk-touch-util-icon') as HTMLSpanElement;
    this.fullscreenLabelEl = this.fullscreenBtn.querySelector('.kk-touch-util-label') as HTMLSpanElement;

    this.topBar.appendChild(this.pauseBtn);
    this.topBar.appendChild(this.camBtn);
    this.topBar.appendChild(this.fullscreenBtn);
    this.root.appendChild(this.topBar);

    // 3. Left-Bottom Steering Cluster (Virtual Analog Thumbstick + Arcade Steer Pads)
    this.leftCluster = document.createElement('div');
    this.leftCluster.className = 'kk-touch-left';

    // 3a. Virtual Analog Thumbstick
    this.stickZone = document.createElement('div');
    this.stickZone.className = 'kk-touch-stick-zone';
    this.stickZone.dataset.touchControl = 'stick';
    this.stickZone.setAttribute('role', 'slider');
    this.stickZone.setAttribute('aria-label', 'Virtual Steering Stick');

    this.stickBase = document.createElement('div');
    this.stickBase.className = 'kk-touch-stick-base';
    this.stickBase.innerHTML =
      '<span class="kk-touch-stick-ring" aria-hidden="true"></span>' +
      '<span class="kk-touch-stick-cross-h" aria-hidden="true"></span>' +
      '<span class="kk-touch-stick-cross-v" aria-hidden="true"></span>' +
      '<span class="kk-touch-stick-arrow kk-touch-stick-arrow--l" aria-hidden="true">◀</span>' +
      '<span class="kk-touch-stick-arrow kk-touch-stick-arrow--r" aria-hidden="true">▶</span>';

    this.stickPuck = document.createElement('div');
    this.stickPuck.className = 'kk-touch-stick-puck';
    this.stickBase.appendChild(this.stickPuck);
    this.stickZone.appendChild(this.stickBase);

    // 3b. Arcade Steer Pads (◀ / ▶)
    this.steerPadsWrap = document.createElement('div');
    this.steerPadsWrap.className = 'kk-touch-steer-pads';
    this.steerPadsWrap.dataset.touchControl = 'steer-pads';

    this.steerLeftBtn = document.createElement('button');
    this.steerLeftBtn.type = 'button';
    this.steerLeftBtn.className = 'kk-touch-steer-pad kk-touch-steer-left';
    this.steerLeftBtn.dataset.touchAction = 'steer-left';
    this.steerLeftBtn.setAttribute('aria-label', 'Steer Left');
    this.steerLeftBtn.innerHTML =
      '<span class="kk-touch-steer-glyph">◀</span><span class="kk-touch-steer-sub">LEFT</span>';

    this.steerRightBtn = document.createElement('button');
    this.steerRightBtn.type = 'button';
    this.steerRightBtn.className = 'kk-touch-steer-pad kk-touch-steer-right';
    this.steerRightBtn.dataset.touchAction = 'steer-right';
    this.steerRightBtn.setAttribute('aria-label', 'Steer Right');
    this.steerRightBtn.innerHTML =
      '<span class="kk-touch-steer-glyph">▶</span><span class="kk-touch-steer-sub">RIGHT</span>';

    this.steerPadsWrap.appendChild(this.steerLeftBtn);
    this.steerPadsWrap.appendChild(this.steerRightBtn);

    this.leftCluster.appendChild(this.stickZone);
    this.leftCluster.appendChild(this.steerPadsWrap);
    this.root.appendChild(this.leftCluster);

    // 4. Right-Bottom Arcade Action Cluster (REAR, ITEM, DRIFT/HOP, BRAKE, GAS)
    this.rightCluster = document.createElement('div');
    this.rightCluster.className = 'kk-touch-right';

    const topActionRow = document.createElement('div');
    topActionRow.className = 'kk-touch-action-row kk-touch-action-row--top';

    this.rearBtn = document.createElement('button');
    this.rearBtn.type = 'button';
    this.rearBtn.className = 'kk-touch-btn kk-touch-btn--rear';
    this.rearBtn.dataset.touchAction = 'rear';
    this.rearBtn.setAttribute('aria-label', 'Rear View and Aim Backward');
    this.rearBtn.innerHTML =
      '<span class="kk-touch-btn-label">REAR</span><span class="kk-touch-btn-sub">AIM</span>';

    this.itemBtn = document.createElement('button');
    this.itemBtn.type = 'button';
    this.itemBtn.className = 'kk-touch-btn kk-touch-btn--item';
    this.itemBtn.dataset.touchAction = 'item';
    this.itemBtn.setAttribute('aria-label', 'Use or Trail Item');
    this.itemBtn.innerHTML =
      '<span class="kk-touch-btn-label">ITEM</span><span class="kk-touch-btn-sub">EMPTY</span>';
    this.itemCueEl = this.itemBtn.querySelector('.kk-touch-btn-sub') as HTMLSpanElement;

    this.driftBtn = document.createElement('button');
    this.driftBtn.type = 'button';
    this.driftBtn.className = 'kk-touch-btn kk-touch-btn--drift';
    this.driftBtn.dataset.touchAction = 'drift';
    this.driftBtn.setAttribute('aria-label', 'Hop and Drift');
    this.driftBtn.innerHTML =
      '<span class="kk-touch-btn-label">DRIFT</span><span class="kk-touch-btn-sub">HOP</span>';
    this.driftSubEl = this.driftBtn.querySelector('.kk-touch-btn-sub') as HTMLSpanElement;

    topActionRow.appendChild(this.rearBtn);
    topActionRow.appendChild(this.itemBtn);
    topActionRow.appendChild(this.driftBtn);

    const bottomPedalRow = document.createElement('div');
    bottomPedalRow.className = 'kk-touch-action-row kk-touch-action-row--pedals';

    this.brakeBtn = document.createElement('button');
    this.brakeBtn.type = 'button';
    this.brakeBtn.className = 'kk-touch-btn kk-touch-btn--brake';
    this.brakeBtn.dataset.touchAction = 'brake';
    this.brakeBtn.setAttribute('aria-label', 'Brake and Reverse');
    this.brakeBtn.innerHTML =
      '<span class="kk-touch-btn-label">BRAKE</span><span class="kk-touch-btn-sub">REV</span>';

    this.gasBtn = document.createElement('button');
    this.gasBtn.type = 'button';
    this.gasBtn.className = 'kk-touch-btn kk-touch-btn--gas';
    this.gasBtn.dataset.touchAction = 'gas';
    this.gasBtn.setAttribute('aria-label', 'Accelerate');
    this.gasBtn.innerHTML =
      '<span class="kk-touch-auto-tag">AUTO</span><span class="kk-touch-btn-label">GAS</span><span class="kk-touch-btn-sub">GO</span>';
    this.gasAutoTagEl = this.gasBtn.querySelector('.kk-touch-auto-tag') as HTMLSpanElement;

    bottomPedalRow.appendChild(this.brakeBtn);
    bottomPedalRow.appendChild(this.gasBtn);

    this.rightCluster.appendChild(topActionRow);
    this.rightCluster.appendChild(bottomPedalRow);
    this.root.appendChild(this.rightCluster);

    // 5. Subtle Bottom-Center Touchpad Steer Arc (independent from full overlay!)
    this.touchpadArc = document.createElement('div');
    this.touchpadArc.className = 'kk-touchpad-arc';
    this.touchpadArc.dataset.touchControl = 'touchpad-arc';
    this.touchpadArc.setAttribute('aria-hidden', 'true');
    this.touchpadArc.innerHTML =
      '<span class="kk-touchpad-arc-label">STEER</span>' +
      '<div class="kk-touchpad-arc-track">' +
      '<span class="kk-touchpad-arc-center"></span>' +
      '<div class="kk-touchpad-arc-fill"></div>' +
      '<div class="kk-touchpad-arc-needle"></div>' +
      '</div>';
    this.touchpadFill = this.touchpadArc.querySelector('.kk-touchpad-arc-fill') as HTMLDivElement;
    this.touchpadNeedle = this.touchpadArc.querySelector('.kk-touchpad-arc-needle') as HTMLDivElement;

    // Bind listeners
    this.bindControls();

    this.onWindowPointerMoveBound = (e) => this.handleWindowPointerMove(e);
    this.onWindowPointerUpBound = (e) => this.handleWindowPointerRelease(e);
    this.onWindowPointerDownBound = (e) => this.handleWindowPointerDown(e);
    this.onWindowKeyDownBound = (e) => this.handleWindowKeyDown(e);
    this.onWindowBlurBound = () => this.resetInput();
    this.onVisibilityChangeBound = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        this.resetInput();
      }
    };
    this.onContextMenuBound = (e) => {
      e.preventDefault();
    };

    this.root.addEventListener('contextmenu', this.onContextMenuBound);
    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', this.onWindowPointerMoveBound, { passive: true });
      window.addEventListener('pointerup', this.onWindowPointerUpBound, { passive: true });
      window.addEventListener('pointercancel', this.onWindowPointerUpBound, { passive: true });
      window.addEventListener('pointerdown', this.onWindowPointerDownBound, { passive: true });
      window.addEventListener('keydown', this.onWindowKeyDownBound, { passive: true });
      window.addEventListener('blur', this.onWindowBlurBound);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChangeBound);
    }

    this.parentEl.appendChild(this.touchpadArc);
    this.parentEl.appendChild(this.root);
    this.applyLayout();
    this.refreshVisibility();
  }

  setSettings(settings: ControllerSettings): void {
    const layoutChanged = this.settings.touchLayout !== settings.touchLayout;
    this.settings = { ...settings };
    if (layoutChanged) {
      this.clearSteeringOnly();
      this.applyLayout();
      this.emitSnapshot(false);
    }
    this.refreshVisibility();
  }

  setRacingVisible(isRacing: boolean): void {
    if (this.racingVisible === isRacing) return;
    this.racingVisible = isRacing;
    if (!isRacing) {
      this.resetInput();
      this.setTouchpadArcValue(0);
    }
    this.refreshVisibility();
  }

  setActiveDevice(
    device: ActiveInputDevice,
    isTouchCapable: boolean,
    isTeslaBrowser: boolean
  ): void {
    const prevDevice = this.activeDevice;
    this.activeDevice = device;
    this.isTouchCapable = isTouchCapable;
    this.isTeslaBrowser = isTeslaBrowser;

    if (device === 'touch') {
      this.hasExplicitKeyboardActivity = false;
    } else if (device === 'keyboard' && prevDevice !== 'keyboard') {
      this.hasExplicitKeyboardActivity = true;
    }

    this.refreshVisibility();
  }

  isVisible(): boolean {
    return this.currentlyVisible;
  }

  updateHudFeedback(params: TouchHudFeedbackParams): void {
    // 1. Drift tier glow & sub-label
    if (params.driftTier !== this.lastDriftTier) {
      this.lastDriftTier = params.driftTier;
      this.driftBtn.classList.toggle('tier-1', params.driftTier === 1);
      this.driftBtn.classList.toggle('tier-2', params.driftTier === 2);
      this.driftBtn.classList.toggle('tier-3', params.driftTier === 3);
      this.driftSubEl.textContent = DRIFT_TIER_LABELS[params.driftTier];
    }

    // 2. Held item pulse & short cue
    if (params.heldItem !== this.lastHeldItem) {
      this.lastHeldItem = params.heldItem;
      const hasItem = params.heldItem !== null;
      this.itemBtn.classList.toggle('has-item', hasItem);
      if (params.heldItem) {
        const def = getPowerupDef(params.heldItem);
        this.itemCueEl.textContent = def.shortName.toUpperCase();
      } else {
        this.itemCueEl.textContent = 'EMPTY';
      }
    }

    // 3. Auto-accelerate indicator on GAS pedal
    if (params.autoAccelerateActive !== this.lastAutoAccel) {
      this.lastAutoAccel = params.autoAccelerateActive;
      this.gasBtn.classList.toggle('is-auto', params.autoAccelerateActive);
      this.gasAutoTagEl.style.display = params.autoAccelerateActive ? 'inline-block' : 'none';
    }

    // 4. Fullscreen icon/label state
    if (params.isFullscreen !== this.lastFullscreen) {
      this.lastFullscreen = params.isFullscreen;
      this.fullscreenBtn.classList.toggle('is-active', params.isFullscreen);
      this.fullscreenIconEl.textContent = params.isFullscreen ? '⤡' : '⛶';
      this.fullscreenLabelEl.textContent = params.isFullscreen ? 'EXIT' : 'FULL';
    }

    // 5. Subtle Touchpad Steer Arc (works even when full touch overlay is hidden!)
    this.setTouchpadArcValue(params.touchpadSteer ?? 0);
  }

  resetInput(): void {
    this.clearSteeringOnly();
    this.gasPointers.clear();
    this.brakePointers.clear();
    this.driftPointers.clear();
    this.itemPointers.clear();
    this.rearPointers.clear();

    this.gasBtn.classList.remove('is-active');
    this.brakeBtn.classList.remove('is-active');
    this.driftBtn.classList.remove('is-active');
    this.itemBtn.classList.remove('is-active');
    this.rearBtn.classList.remove('is-active');

    this.emitSnapshot(true);
  }

  dispose(): void {
    this.resetInput();
    this.parentEl.classList.remove(TOUCH_ACTIVE_HOST_CLASS);
    this.root.removeEventListener('contextmenu', this.onContextMenuBound);
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointermove', this.onWindowPointerMoveBound);
      window.removeEventListener('pointerup', this.onWindowPointerUpBound);
      window.removeEventListener('pointercancel', this.onWindowPointerUpBound);
      window.removeEventListener('pointerdown', this.onWindowPointerDownBound);
      window.removeEventListener('keydown', this.onWindowKeyDownBound);
      window.removeEventListener('blur', this.onWindowBlurBound);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);
    }
    this.root.remove();
    this.touchpadArc.remove();
  }

  // ---------------------------------------------------------------------------
  // Private: DOM Builders & Event Wiring
  // ---------------------------------------------------------------------------

  private createUtilityButton(
    action: string,
    icon: string,
    label: string,
    ariaLabel: string
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kk-touch-util-btn';
    btn.dataset.touchAction = action;
    btn.setAttribute('aria-label', ariaLabel);
    btn.innerHTML = `<span class="kk-touch-util-icon" aria-hidden="true">${icon}</span><span class="kk-touch-util-label">${label}</span>`;
    return btn;
  }

  private bindControls(): void {
    // Utility buttons (zero-delay pointerdown + synthetic click fallback with debounce)
    const bindUtility = (
      btn: HTMLButtonElement,
      getLastMs: () => number,
      setLastMs: (ms: number) => void,
      fire: () => void,
      useClickForActivation = false
    ): void => {
      const trigger = (): void => {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (now - getLastMs() < 150) return;
        setLastMs(now);
        this.markTouchActivity();
        fire();
      };

      btn.addEventListener('pointerdown', (e: PointerEvent) => {
        e.stopPropagation();
        if (!useClickForActivation) {
          e.preventDefault();
          trigger();
        }
      });

      btn.addEventListener('click', (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        trigger();
      });
    };

    bindUtility(
      this.pauseBtn,
      () => this.lastPauseTapMs,
      (ms) => {
        this.lastPauseTapMs = ms;
      },
      () => this.cb.onPauseTap()
    );
    bindUtility(
      this.camBtn,
      () => this.lastCamTapMs,
      (ms) => {
        this.lastCamTapMs = ms;
      },
      () => this.cb.onCameraToggleTap()
    );
    bindUtility(
      this.fullscreenBtn,
      () => this.lastFullscreenTapMs,
      (ms) => {
        this.lastFullscreenTapMs = ms;
      },
      () => this.cb.onFullscreenTap(),
      true
    );

    // Virtual Analog Thumbstick
    this.stickZone.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.stickPointerId !== null && this.stickPointerId !== e.pointerId) return;
      this.stickPointerId = e.pointerId;
      trySetPointerCapture(this.stickZone, e.pointerId);
      this.stickZone.classList.add('is-active');
      this.markTouchActivity();
      this.updateStickFromPoint(e.clientX, e.clientY);
    });

    this.stickZone.addEventListener('pointermove', (e: PointerEvent) => {
      if (this.stickPointerId !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      this.updateStickFromPoint(e.clientX, e.clientY);
    });

    const releaseStick = (e: PointerEvent): void => {
      if (this.stickPointerId !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      tryReleasePointerCapture(this.stickZone, e.pointerId);
      this.resetStickVisual();
      this.emitSnapshot(false);
    };
    this.stickZone.addEventListener('pointerup', releaseStick);
    this.stickZone.addEventListener('pointercancel', releaseStick);
    this.stickZone.addEventListener('lostpointercapture', (e: PointerEvent) => {
      if (this.stickPointerId !== e.pointerId) return;
      this.resetStickVisual();
      this.emitSnapshot(false);
    });

    // Arcade Steer Pads (supports both direct taps AND seamless thumb slide across ◀ / ▶!)
    this.steerPadsWrap.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const target = e.target as Node | null;
      let dir: -1 | 1;
      if (target && this.steerLeftBtn.contains(target)) {
        dir = -1;
      } else if (target && this.steerRightBtn.contains(target)) {
        dir = 1;
      } else {
        const rect = this.steerPadsWrap.getBoundingClientRect();
        dir = e.clientX < rect.left + rect.width * 0.5 ? -1 : 1;
      }
      trySetPointerCapture(this.steerPadsWrap, e.pointerId);
      // Re-insert so most recent pointer is always last in Map insertion order
      this.steerPadPointers.delete(e.pointerId);
      this.steerPadPointers.set(e.pointerId, dir);
      this.markTouchActivity();
      this.syncSteerPadVisuals();
      this.emitSnapshot(false);
    });

    this.steerPadsWrap.addEventListener('pointermove', (e: PointerEvent) => {
      if (!this.steerPadPointers.has(e.pointerId)) return;
      e.preventDefault();
      e.stopPropagation();
      this.updateSteerPadFromPoint(e.pointerId, e.clientX, e.clientY);
    });

    const releaseSteerPad = (e: PointerEvent): void => {
      if (!this.steerPadPointers.has(e.pointerId)) return;
      e.preventDefault();
      e.stopPropagation();
      tryReleasePointerCapture(this.steerPadsWrap, e.pointerId);
      this.steerPadPointers.delete(e.pointerId);
      this.syncSteerPadVisuals();
      this.emitSnapshot(false);
    };
    this.steerPadsWrap.addEventListener('pointerup', releaseSteerPad);
    this.steerPadsWrap.addEventListener('pointercancel', releaseSteerPad);
    this.steerPadsWrap.addEventListener('lostpointercapture', (e: PointerEvent) => {
      if (!this.steerPadPointers.has(e.pointerId)) return;
      this.steerPadPointers.delete(e.pointerId);
      this.syncSteerPadVisuals();
      this.emitSnapshot(false);
    });

    // Action & Pedal Hold Buttons
    this.bindHoldButton(this.driftBtn, this.driftPointers, () => {
      this.cb.onHopTap();
    });
    this.bindHoldButton(this.itemBtn, this.itemPointers, () => {
      this.cb.onUseItemTap();
    });
    this.bindHoldButton(this.gasBtn, this.gasPointers);
    this.bindHoldButton(this.brakeBtn, this.brakePointers);
    this.bindHoldButton(this.rearBtn, this.rearPointers);
  }

  private bindHoldButton(
    btn: HTMLButtonElement,
    pointerSet: Set<number>,
    onFirstPress?: () => void
  ): void {
    btn.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const wasEmpty = pointerSet.size === 0;
      pointerSet.add(e.pointerId);
      trySetPointerCapture(btn, e.pointerId);
      btn.classList.add('is-active');
      this.markTouchActivity();
      if (wasEmpty && onFirstPress) {
        onFirstPress();
      }
      this.emitSnapshot(false);
    });

    const release = (e: PointerEvent): void => {
      if (!pointerSet.has(e.pointerId)) return;
      e.preventDefault();
      e.stopPropagation();
      tryReleasePointerCapture(btn, e.pointerId);
      pointerSet.delete(e.pointerId);
      if (pointerSet.size === 0) {
        btn.classList.remove('is-active');
      }
      this.emitSnapshot(false);
    };

    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', (e: PointerEvent) => {
      if (!pointerSet.has(e.pointerId)) return;
      pointerSet.delete(e.pointerId);
      if (pointerSet.size === 0) {
        btn.classList.remove('is-active');
      }
      this.emitSnapshot(false);
    });
  }

  // Fallback global pointer tracking (critical when synthetic PointerEvents skip setPointerCapture)
  private handleWindowPointerMove(e: PointerEvent): void {
    if (this.stickPointerId === e.pointerId) {
      this.updateStickFromPoint(e.clientX, e.clientY);
    }
    if (this.steerPadPointers.has(e.pointerId)) {
      this.updateSteerPadFromPoint(e.pointerId, e.clientX, e.clientY);
    }
  }

  private handleWindowPointerRelease(e: PointerEvent): void {
    let changed = false;

    if (this.stickPointerId === e.pointerId) {
      this.resetStickVisual();
      changed = true;
    }
    if (this.steerPadPointers.delete(e.pointerId)) {
      this.syncSteerPadVisuals();
      changed = true;
    }
    if (this.gasPointers.delete(e.pointerId)) {
      if (this.gasPointers.size === 0) this.gasBtn.classList.remove('is-active');
      changed = true;
    }
    if (this.brakePointers.delete(e.pointerId)) {
      if (this.brakePointers.size === 0) this.brakeBtn.classList.remove('is-active');
      changed = true;
    }
    if (this.driftPointers.delete(e.pointerId)) {
      if (this.driftPointers.size === 0) this.driftBtn.classList.remove('is-active');
      changed = true;
    }
    if (this.itemPointers.delete(e.pointerId)) {
      if (this.itemPointers.size === 0) this.itemBtn.classList.remove('is-active');
      changed = true;
    }
    if (this.rearPointers.delete(e.pointerId)) {
      if (this.rearPointers.size === 0) this.rearBtn.classList.remove('is-active');
      changed = true;
    }

    if (changed) {
      this.emitSnapshot(false);
    }
  }

  private handleWindowPointerDown(e: PointerEvent): void {
    if (e.pointerType === 'touch') {
      this.markTouchActivity();
    }
  }

  private handleWindowKeyDown(e: KeyboardEvent): void {
    // Ignore modifier-only presses and F9 playtest toggle
    if (e.code === 'F9' || e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') {
      return;
    }
    if (!this.hasExplicitKeyboardActivity) {
      this.hasExplicitKeyboardActivity = true;
      this.refreshVisibility();
    }
  }

  // ---------------------------------------------------------------------------
  // Private: Steering & Snapshot Computation
  // ---------------------------------------------------------------------------

  private updateStickFromPoint(clientX: number, clientY: number): void {
    const rect = this.stickBase.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const maxRadius = Math.max(24, rect.width * 0.38);

    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);

    // Clamp visual puck within circular ring
    let px = dx;
    let py = dy;
    if (dist > maxRadius && dist > 0.0001) {
      const scale = maxRadius / dist;
      px = dx * scale;
      py = dy * scale;
    }
    this.stickPuck.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0)`;

    // Horizontal steering with configurable deadzone & steering sensitivity
    const rawX = clamp(dx / maxRadius, -1, 1);
    const deadzone = clamp(this.settings.stickDeadzone, 0.05, 0.45);
    const sensitivity = clamp(this.settings.steeringSensitivity, 0.5, 2.0);
    const absX = Math.abs(rawX);

    if (absX <= deadzone) {
      this.stickSteer = 0;
    } else {
      const normalized = (absX - deadzone) / Math.max(0.001, 1 - deadzone);
      const shaped = Math.pow(normalized, 1.15) * sensitivity;
      this.stickSteer = Math.sign(rawX) * clamp(shaped, 0, 1);
    }

    this.emitSnapshot(false);
  }

  private updateSteerPadFromPoint(pointerId: number, clientX: number, clientY: number): void {
    const rect = this.steerPadsWrap.getBoundingClientRect();
    if (rect.width <= 0 || (clientX === 0 && clientY === 0)) return;
    const nextDir: -1 | 1 = clientX < rect.left + rect.width * 0.5 ? -1 : 1;
    if (this.steerPadPointers.get(pointerId) === nextDir) return;
    this.steerPadPointers.delete(pointerId);
    this.steerPadPointers.set(pointerId, nextDir);
    this.syncSteerPadVisuals();
    this.emitSnapshot(false);
  }

  private resetStickVisual(): void {
    this.stickPointerId = null;
    this.stickSteer = 0;
    this.stickZone.classList.remove('is-active');
    this.stickPuck.style.transform = 'translate3d(0px, 0px, 0px)';
  }

  private clearSteeringOnly(): void {
    this.resetStickVisual();
    this.steerPadPointers.clear();
    this.syncSteerPadVisuals();
  }

  private syncSteerPadVisuals(): void {
    let leftHeld = false;
    let rightHeld = false;
    for (const dir of this.steerPadPointers.values()) {
      if (dir < 0) leftHeld = true;
      if (dir > 0) rightHeld = true;
    }
    this.steerLeftBtn.classList.toggle('is-active', leftHeld);
    this.steerRightBtn.classList.toggle('is-active', rightHeld);
  }

  private computeSteer(): number {
    if (this.settings.touchLayout === 'buttons') {
      let latestDir = 0;
      for (const dir of this.steerPadPointers.values()) {
        latestDir = dir;
      }
      return latestDir;
    }
    return this.stickSteer;
  }

  private emitSnapshot(force: boolean): void {
    const next: TouchInputSnapshot = {
      steer: this.computeSteer(),
      throttle: this.gasPointers.size > 0 ? 1 : 0,
      brake: this.brakePointers.size > 0 ? 1 : 0,
      hopDrift: this.driftPointers.size > 0,
      useItemHeld: this.itemPointers.size > 0,
      aimBackward: this.rearPointers.size > 0,
      lookBack: this.rearPointers.size > 0,
    };

    if (
      !force &&
      Math.abs(next.steer - this.lastSnapshot.steer) < 0.001 &&
      next.throttle === this.lastSnapshot.throttle &&
      next.brake === this.lastSnapshot.brake &&
      next.hopDrift === this.lastSnapshot.hopDrift &&
      next.useItemHeld === this.lastSnapshot.useItemHeld &&
      next.aimBackward === this.lastSnapshot.aimBackward &&
      next.lookBack === this.lastSnapshot.lookBack
    ) {
      return;
    }

    this.lastSnapshot = next;
    this.cb.onTouchStateChange({ ...next });
  }

  // ---------------------------------------------------------------------------
  // Private: Visibility, Layout & Touchpad Steer Arc
  // ---------------------------------------------------------------------------

  private markTouchActivity(): void {
    this.hasExplicitKeyboardActivity = false;
    this.cb.onTouchActivity();
  }

  private applyLayout(): void {
    const isButtons = this.settings.touchLayout === 'buttons';
    this.root.dataset.touchLayout = this.settings.touchLayout;
    this.stickZone.style.display = isButtons ? 'none' : 'flex';
    this.steerPadsWrap.style.display = isButtons ? 'flex' : 'none';
  }

  private computeShouldShow(): boolean {
    if (!this.racingVisible) return false;
    if (this.settings.touchControlsMode === 'on') return true;
    if (this.settings.touchControlsMode === 'off') return false;
    // 'auto' mode: show on touch-capable / Tesla / active touch, auto-hide on gamepad / keyboard / touchpad
    if (this.activeDevice === 'touch') return true;
    if (this.activeDevice === 'gamepad' || this.activeDevice === 'touchpad') return false;
    if (this.hasExplicitKeyboardActivity) return false;
    return this.isTouchCapable || this.isTeslaBrowser;
  }

  private refreshVisibility(): void {
    const nextVisible = this.computeShouldShow();
    if (nextVisible === this.currentlyVisible) return;
    this.currentlyVisible = nextVisible;
    this.root.classList.toggle('is-visible', nextVisible);
    this.parentEl.classList.toggle(TOUCH_ACTIVE_HOST_CLASS, nextVisible);
    if (!nextVisible) {
      this.resetInput();
    }
  }

  private setTouchpadArcValue(rawSteer: number): void {
    const clamped = clamp(Number.isFinite(rawSteer) ? rawSteer : 0, -1, 1);
    const active = this.racingVisible && Math.abs(clamped) > 0.03;

    if (active !== this.lastTouchpadActive) {
      this.lastTouchpadActive = active;
      this.touchpadArc.classList.toggle('is-active', active);
    }

    if (!active) return;

    const quantized = Math.round(clamped * 100);
    if (quantized === this.lastTouchpadSteerRounded) return;
    this.lastTouchpadSteerRounded = quantized;

    const halfPct = Math.abs(clamped) * 50;
    const leftPct = clamped >= 0 ? 50 : 50 - halfPct;
    this.touchpadFill.style.left = `${leftPct.toFixed(1)}%`;
    this.touchpadFill.style.width = `${halfPct.toFixed(1)}%`;
    this.touchpadNeedle.style.left = `${(50 + clamped * 48).toFixed(1)}%`;
  }
}
