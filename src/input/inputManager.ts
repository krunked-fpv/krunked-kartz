// ============================================================================
// KRUNKED KARTZ — UNIVERSAL INPUT MANAGER
// Rebindable P1 Keyboard + 1P Ergonomic Aliases + Local 2P-4P Keyboard
// + Universal Gamepad API (Xbox / PlayStation / Nintendo / Generic / Tesla HID)
// + Laptop Touchpad & Pointer-Drag Steering + Virtual Touch Overlay Merge
// + Menu Navigation Repeater + Auto-Accelerate + SimEvent Haptics.
// ============================================================================

import {
  DEFAULT_CONTROLLER_SETTINGS,
  DEFAULT_KEY_BINDINGS,
  MAX_LOCAL_PLAYERS,
  SIM_DT,
  createEmptyInput,
  type ActiveInputDevice,
  type ControllerSettings,
  type GamepadGlyphFamily,
  type InputDeviceStatus,
  type InputFrame,
  type KeyBindings,
  type MenuNavAction,
  type SimEvent,
  type TouchInputSnapshot,
} from '../contracts/index.js';
import {
  GamepadCalibrationCache,
  GamepadMenuNavState,
  buildConnectedControllerInfos,
  compactConnectedGamepads,
  detectActiveGamepad,
  detectGamepadFamily,
  formatFriendlyGamepadName,
  mapGamepadToInputFrame,
  normalizeGamepad,
  triggerGamepadRumble,
  type GamepadLike,
} from './gamepadMapper.js';
import { TouchpadDriver } from './touchpadDriver.js';

export interface EdgeActions {
  pause: boolean;
  cameraToggle: boolean;
  playtestToggle: boolean;
}

interface PlayerKeyMap {
  accelerate: readonly string[];
  brake: readonly string[];
  steerLeft: readonly string[];
  steerRight: readonly string[];
  hopDrift: readonly string[];
  useItem: readonly string[];
  aimBackward: readonly string[];
  lookBack: readonly string[];
}

interface KnownControllerRecord {
  id: string;
  label: string;
  family: GamepadGlyphFamily;
  slot: number;
}

const P2_KEYMAP: PlayerKeyMap = {
  accelerate: ['ArrowUp'],
  brake: ['ArrowDown'],
  steerLeft: ['ArrowLeft'],
  steerRight: ['ArrowRight'],
  hopDrift: ['ShiftRight', 'NumpadDecimal'],
  useItem: ['Slash', 'Numpad0', 'Period'],
  aimBackward: ['ControlRight', 'Comma'],
  lookBack: ['Backslash', 'NumpadEnter'],
};

const P3_KEYMAP: PlayerKeyMap = {
  accelerate: ['KeyI'],
  brake: ['KeyK'],
  steerLeft: ['KeyJ'],
  steerRight: ['KeyL'],
  hopDrift: ['KeyN', 'KeyM'],
  useItem: ['KeyO', 'KeyU'],
  aimBackward: ['KeyH'],
  lookBack: ['KeyY'],
};

const P4_KEYMAP: PlayerKeyMap = {
  accelerate: ['Numpad8'],
  brake: ['Numpad5'],
  steerLeft: ['Numpad4'],
  steerRight: ['Numpad6'],
  hopDrift: ['NumpadAdd', 'Numpad2'],
  useItem: ['Numpad9', 'Numpad7'],
  aimBackward: ['Numpad1'],
  lookBack: ['Numpad3'],
};

const GAME_PREVENT_CODES = new Set<string>([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Tab',
]);

const EMPTY_TOUCH_SNAPSHOT: TouchInputSnapshot = {
  steer: 0,
  throttle: 0,
  brake: 0,
  hopDrift: false,
  useItemHeld: false,
  aimBackward: false,
  lookBack: false,
};

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function detectTouchCapability(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.maxTouchPoints === 'number') {
    if (navigator.maxTouchPoints > 0) return true;
  }
  if (typeof window !== 'undefined') {
    if (typeof window.matchMedia === 'function') {
      try {
        if (window.matchMedia('(pointer: coarse)').matches) return true;
      } catch {
        // Ignore matchMedia errors in headless environments
      }
    }
    if ('ontouchstart' in window) return true;
  }
  return false;
}

function detectTeslaBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = typeof navigator.userAgent === 'string' ? navigator.userAgent : '';
  return /\bTesla\b|QtCarBrowser/i.test(ua);
}

export function formatKeyCodeLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `NUM ${code.slice(6)}`;
  switch (code) {
    case 'Space':
      return 'SPACE';
    case 'ArrowUp':
      return 'UP';
    case 'ArrowDown':
      return 'DOWN';
    case 'ArrowLeft':
      return 'LEFT';
    case 'ArrowRight':
      return 'RIGHT';
    case 'ShiftLeft':
      return 'L-SHIFT';
    case 'ShiftRight':
      return 'R-SHIFT';
    case 'ControlLeft':
      return 'L-CTRL';
    case 'ControlRight':
      return 'R-CTRL';
    case 'Escape':
      return 'ESC';
    case 'Tab':
      return 'TAB';
    case 'Enter':
      return 'ENTER';
    case 'Slash':
      return '/';
    case 'Backslash':
      return '\\';
    case 'Period':
      return '.';
    case 'Comma':
      return ',';
    default:
      return code.toUpperCase();
  }
}

export class InputManager {
  private bindings: KeyBindings;
  private xAvailable: boolean;
  private padLookBackMask = 0;
  private controllerSettings: ControllerSettings;
  private readonly keysDown = new Set<string>();
  private readonly suppressedKeysUntilUp = new Set<string>();

  private captureMode = false;
  private racingMode = false;
  private countdownActive = false;
  private keyCaptureCallback: ((code: string) => void) | null = null;

  // Device capability & live status
  private isTouchCapable: boolean;
  private readonly isTeslaBrowser: boolean;
  private activeDevice: ActiveInputDevice;
  private activeGlyphFamily: GamepadGlyphFamily = 'xbox';
  private touchOverlayActive = false;
  private pendingAudioUnlock = false;

  // Virtual touch state (Player 1)
  private touchState: TouchInputSnapshot = { ...EMPTY_TOUCH_SNAPSHOT };

  // Universal gamepad calibration, menu nav & hot-plug registry
  private readonly calibration = new GamepadCalibrationCache();
  private readonly menuNav = new GamepadMenuNavState();
  private readonly knownControllers = new Map<number, KnownControllerRecord>();
  private readonly toastListeners = new Set<(message: string, family: GamepadGlyphFamily) => void>();

  // Laptop trackpad & pointer-drag steering driver
  private readonly touchpad: TouchpadDriver;

  // Edge latches consumed once per simulation/frame cycle
  private pendingPause = false;
  private pendingCameraToggle = false;
  private pendingPlaytestToggle = false;

  // Per-player previous button states + sub-tick tap latches (prevents dropped quick taps!)
  private readonly prevUseItemHeld: boolean[] = [false, false, false, false];
  private readonly pendingUseItemTap: boolean[] = [false, false, false, false];
  private readonly pendingHopTap: boolean[] = [false, false, false, false];
  private pendingSinglePlayerUseItemTap = false;
  private pendingSinglePlayerHopTap = false;
  private readonly pendingPadUseItemTap: boolean[] = [false, false, false, false];
  private readonly pendingPadHopTap: boolean[] = [false, false, false, false];
  private readonly prevGamepadHopHeld: boolean[] = [false, false, false, false];
  private readonly prevGamepadItemHeld: boolean[] = [false, false, false, false];
  private readonly prevGamepadPause: boolean[] = [false, false, false, false];
  private readonly prevGamepadCam: boolean[] = [false, false, false, false];

  // Haptics throttle
  private lastRumbleAtMs = 0;
  private lastRumbleStrength = 0;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onMouseDownBound: (e: MouseEvent) => void;
  private readonly onMouseUpBound: (e: MouseEvent) => void;
  private readonly onContextMenuBound: (e: MouseEvent) => void;
  private readonly onBlurBound: () => void;
  private readonly onGamepadConnectedBound: (e: Event) => void;
  private readonly onGamepadDisconnectedBound: (e: Event) => void;
  private readonly usesPointerEvents: boolean;

  constructor(
    initialBindings: KeyBindings = DEFAULT_KEY_BINDINGS,
    initialControllerSettings: ControllerSettings = DEFAULT_CONTROLLER_SETTINGS
  ) {
    this.bindings = { ...initialBindings };
    this.xAvailable = !Object.values(initialBindings).includes('KeyX');
    this.controllerSettings = { ...DEFAULT_CONTROLLER_SETTINGS, ...initialControllerSettings };
    this.isTouchCapable = detectTouchCapability();
    this.isTeslaBrowser = detectTeslaBrowser();
    // Capability alone (including a hybrid laptop) never activates the touch HUD.
    this.activeDevice = 'keyboard';

    this.touchpad = new TouchpadDriver(
      this.controllerSettings.touchpadSteer,
      this.controllerSettings.steeringSensitivity,
      {
        onQuickLeftTap: () => {
          this.pendingUseItemTap[0] = true;
          this.pendingAudioUnlock = true;
        },
        onRightHopPress: () => {
          this.pendingHopTap[0] = true;
          this.pendingAudioUnlock = true;
        },
        onTouchpadActivity: () => {
          this.activeDevice = 'touchpad';
          this.pendingAudioUnlock = true;
        },
      }
    );

    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onWheelBound = (e) => {
      if (!this.captureMode) {
        this.touchpad.handleWheel(e);
      }
    };
    this.onPointerDownBound = (e) => {
      if (!this.captureMode) {
        this.touchpad.handlePointerDown(e);
      }
    };
    this.onPointerMoveBound = (e) => {
      if (!this.captureMode) {
        this.touchpad.handlePointerMove(e);
      }
    };
    this.onPointerUpBound = (e) => {
      this.touchpad.handlePointerUp(e);
    };
    this.onMouseDownBound = (e) => {
      if (!this.captureMode) {
        this.touchpad.handlePointerDown(e);
      }
    };
    this.onMouseUpBound = (e) => {
      this.touchpad.handlePointerUp(e);
    };
    this.onContextMenuBound = (e) => {
      if (this.racingMode) e.preventDefault();
    };
    this.onBlurBound = () => this.clearAllHeld();
    this.onGamepadConnectedBound = (e) => {
      const gp = (e as GamepadEvent).gamepad as GamepadLike | undefined;
      if (gp) {
        this.registerConnectedGamepad(gp);
      }
    };
    this.onGamepadDisconnectedBound = (e) => {
      const gp = (e as GamepadEvent).gamepad as GamepadLike | undefined;
      if (gp) {
        this.unregisterDisconnectedGamepad(gp.index, gp.id);
      }
    };

    this.usesPointerEvents = typeof window !== 'undefined' && 'PointerEvent' in window;

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDownBound, { passive: false });
      window.addEventListener('keyup', this.onKeyUpBound);
      window.addEventListener('wheel', this.onWheelBound, { passive: false });
      if (this.usesPointerEvents) {
        window.addEventListener('pointerdown', this.onPointerDownBound);
        window.addEventListener('pointermove', this.onPointerMoveBound, { passive: false });
        window.addEventListener('pointerup', this.onPointerUpBound);
        window.addEventListener('pointercancel', this.onPointerUpBound);
      } else {
        window.addEventListener('mousedown', this.onMouseDownBound);
        window.addEventListener('mouseup', this.onMouseUpBound);
      }
      window.addEventListener('contextmenu', this.onContextMenuBound);
      window.addEventListener('blur', this.onBlurBound);
      window.addEventListener('gamepadconnected', this.onGamepadConnectedBound);
      window.addEventListener('gamepaddisconnected', this.onGamepadDisconnectedBound);
    }

    // Seed any already-connected gamepads silently on boot
    const initialPads = this.getConnectedGamepads();
    for (let slot = 0; slot < initialPads.length; slot++) {
      const pad = initialPads[slot];
      const family = detectGamepadFamily(pad.id);
      this.calibration.observe(pad);
      this.knownControllers.set(pad.index, {
        id: pad.id,
        label: formatFriendlyGamepadName(pad.id, family),
        family,
        slot,
      });
      if (slot === 0) {
        this.activeGlyphFamily = family;
      }
    }
  }

  setKeyBindings(bindings: KeyBindings): void {
    this.bindings = { ...bindings };
    this.xAvailable = !Object.values(bindings).includes('KeyX');
  }

  getKeyBindings(): KeyBindings {
    return { ...this.bindings };
  }

  setControllerSettings(settings: ControllerSettings): void {
    this.controllerSettings = { ...DEFAULT_CONTROLLER_SETTINGS, ...settings };
    this.touchpad.setMode(this.controllerSettings.touchpadSteer);
    this.touchpad.setSensitivity(this.controllerSettings.steeringSensitivity);
  }

  getControllerSettings(): ControllerSettings {
    return { ...this.controllerSettings };
  }

  private clearPendingActionTaps(): void {
    this.pendingUseItemTap.fill(false);
    this.pendingHopTap.fill(false);
    this.pendingSinglePlayerUseItemTap = false;
    this.pendingSinglePlayerHopTap = false;
    this.pendingPadUseItemTap.fill(false);
    this.pendingPadHopTap.fill(false);
  }

  setRacingMode(isRacing: boolean): void {
    const wasRacing = this.racingMode;
    this.racingMode = isRacing;
    this.touchpad.setRacingMode(isRacing);
    this.clearPendingActionTaps();

    if (!isRacing) {
      this.countdownActive = false;
      this.touchState = { ...EMPTY_TOUCH_SNAPSHOT };
      if (wasRacing) {
        // Prime menuNav latches with currently held buttons so Start/B/A used during
        // racing doesn't immediately trigger a menu click on the first pause frame!
        const pads = this.getConnectedGamepads();
        this.menuNav.syncHeldFromPads(pads, this.calibration, this.controllerSettings.stickDeadzone);
      }
    } else {
      this.menuNav.reset();
      if (!wasRacing) {
        // Drop menu-confirm key holds (e.g. Enter/Space/Escape from RESUME RACE)
        // so keyboard resume never consumes a held item or triggers a hop on frame 1.
        this.keysDown.delete('Enter');
        this.keysDown.delete('Space');
        this.keysDown.delete('Escape');
        const pads = this.getConnectedGamepads();
        for (let i = 0; i < MAX_LOCAL_PLAYERS; i++) {
          const g = pads[i];
          if (!g) {
            this.prevGamepadHopHeld[i] = false;
            this.prevGamepadItemHeld[i] = false;
            this.prevUseItemHeld[i] = false;
          } else {
            const gf = this.pollGamepad(g);
            this.prevGamepadHopHeld[i] = gf.hopDrift;
            this.prevGamepadItemHeld[i] = gf.useItemHeld;
            this.prevUseItemHeld[i] = gf.useItemHeld;
          }
        }
      }
    }
  }

  setCountdownActive(active: boolean): void {
    this.countdownActive = active;
  }

  setTouchInputState(snapshot: TouchInputSnapshot): void {
    this.touchState = {
      steer: clamp(Number.isFinite(snapshot.steer) ? snapshot.steer : 0, -1, 1),
      throttle: clamp(Number.isFinite(snapshot.throttle) ? snapshot.throttle : 0, 0, 1),
      brake: clamp(Number.isFinite(snapshot.brake) ? snapshot.brake : 0, 0, 1),
      hopDrift: Boolean(snapshot.hopDrift),
      useItemHeld: Boolean(snapshot.useItemHeld),
      aimBackward: Boolean(snapshot.aimBackward),
      lookBack: Boolean(snapshot.lookBack),
    };
    if (
      Math.abs(this.touchState.steer) > 0.05 ||
      this.touchState.throttle > 0.05 ||
      this.touchState.brake > 0.05 ||
      this.touchState.hopDrift ||
      this.touchState.useItemHeld ||
      this.touchState.aimBackward ||
      this.touchState.lookBack
    ) {
      this.notifyTouchActivity();
    }
  }

  triggerTouchUseItemTap(): void {
    this.pendingUseItemTap[0] = true;
    this.notifyTouchActivity();
  }

  triggerTouchHopTap(): void {
    this.pendingHopTap[0] = true;
    this.notifyTouchActivity();
  }

  notifyTouchActivity(): void {
    this.isTouchCapable = true;
    this.activeDevice = 'touch';
    this.pendingAudioUnlock = true;
  }

  setTouchOverlayActive(active: boolean): void {
    this.touchOverlayActive = Boolean(active);
  }

  onControllerToast(cb: (message: string, family: GamepadGlyphFamily) => void): () => void {
    this.toastListeners.add(cb);
    return () => {
      this.toastListeners.delete(cb);
    };
  }

  startKeyCapture(callback: (code: string) => void): void {
    this.captureMode = true;
    this.keyCaptureCallback = callback;
    this.clearAllHeld();
  }

  cancelKeyCapture(): void {
    this.captureMode = false;
    this.keyCaptureCallback = null;
  }

  clearAllHeld(): void {
    this.keysDown.clear();
    this.suppressedKeysUntilUp.clear();
    this.clearPendingActionTaps();
    this.touchpad.reset();
    this.touchState = { ...EMPTY_TOUCH_SNAPSHOT };
  }

  clearPendingPause(): void {
    this.pendingPause = false;
  }

  consumeAudioUnlockActivity(): boolean {
    const pads = this.getConnectedGamepads();
    this.syncConnectedControllers(pads);
    const activePad = detectActiveGamepad(
      pads,
      this.calibration,
      this.controllerSettings.stickDeadzone
    );
    if (activePad) {
      this.activeDevice = 'gamepad';
      this.activeGlyphFamily = detectGamepadFamily(activePad.id);
      this.pendingAudioUnlock = true;
    }

    const hadActivity = this.pendingAudioUnlock;
    this.pendingAudioUnlock = false;
    return hadActivity;
  }

  consumeMenuNavActions(nowMs: number = Date.now()): MenuNavAction[] {
    if (this.captureMode) return [];
    const pads = this.getConnectedGamepads();
    this.syncConnectedControllers(pads);
    const actions = this.menuNav.poll(
      pads,
      nowMs,
      this.calibration,
      this.controllerSettings.stickDeadzone
    );
    if (actions.length > 0) {
      const activePad =
        detectActiveGamepad(pads, this.calibration, this.controllerSettings.stickDeadzone) ??
        pads[0];
      this.activeDevice = 'gamepad';
      if (activePad) {
        this.activeGlyphFamily = detectGamepadFamily(activePad.id);
      }
      this.pendingAudioUnlock = true;
    }
    return actions;
  }

  getInputStatus(): InputDeviceStatus {
    const pads = this.getConnectedGamepads();
    this.syncConnectedControllers(pads);
    const connectedControllers = buildConnectedControllerInfos(pads, this.calibration);

    const activePad = detectActiveGamepad(
      pads,
      this.calibration,
      this.controllerSettings.stickDeadzone
    );
    if (activePad) {
      this.activeDevice = 'gamepad';
      this.activeGlyphFamily = detectGamepadFamily(activePad.id);
    } else if (connectedControllers.length > 0 && this.activeDevice === 'gamepad') {
      this.activeGlyphFamily = connectedControllers[0].family;
    }

    return {
      activeDevice: this.activeDevice,
      activeGlyphFamily: this.activeGlyphFamily,
      isTouchCapable: this.isTouchCapable,
      isTeslaBrowser: this.isTeslaBrowser,
      connectedControllers,
      touchOverlayActive: this.touchOverlayActive,
      touchpadSteerValue: this.touchpad.getSteer(),
    };
  }

  // Render frames can fall between sim ticks. Read holds without consuming taps.
  getLookBackMask(humanCount: number): number {
    if (!this.racingMode || this.captureMode || humanCount === 0) return 0;
    let mask = humanCount === 1 ? Number(this.padLookBackMask !== 0) : this.padLookBackMask;
    if (this.touchState.lookBack || this.keyboardLookingBack()) mask |= 1;
    if (humanCount >= 2 && this.anyKeyDown(P2_KEYMAP.lookBack)) mask |= 2;
    if (humanCount >= 3 && this.anyKeyDown(P3_KEYMAP.lookBack)) mask |= 4;
    if (humanCount >= 4 && this.anyKeyDown(P4_KEYMAP.lookBack)) mask |= 8;
    return mask & ((1 << humanCount) - 1);
  }

  consumeEdgeActions(): EdgeActions {
    this.padLookBackMask = 0;
    const pads = this.getConnectedGamepads();
    this.syncConnectedControllers(pads);
    this.pollGamepadMetaEdges(pads);
    if (this.racingMode && !this.captureMode) {
      this.captureGamepadSubTickTaps(pads);
    }

    const out: EdgeActions = {
      pause: this.pendingPause,
      cameraToggle: this.pendingCameraToggle,
      playtestToggle: this.pendingPlaytestToggle,
    };
    this.pendingPause = false;
    this.pendingCameraToggle = false;
    this.pendingPlaytestToggle = false;
    return out;
  }

  /**
   * Polls live InputFrames for local human players (1..4).
   * Call once per fixed 60 Hz sim tick.
   */
  pollInputs(humanCount: number, isCountdown?: boolean): InputFrame[] {
    const count = Math.max(0, Math.min(MAX_LOCAL_PLAYERS, humanCount));
    const frames: InputFrame[] = new Array(count);
    const pads = this.getConnectedGamepads();
    this.syncConnectedControllers(pads);

    // Advance touchpad spring-return cleanly at fixed 60 Hz cadence
    this.touchpad.update(SIM_DT);

    const activePad = detectActiveGamepad(
      pads,
      this.calibration,
      this.controllerSettings.stickDeadzone
    );
    if (activePad) {
      this.activeDevice = 'gamepad';
      this.activeGlyphFamily = detectGamepadFamily(activePad.id);
      this.pendingAudioUnlock = true;
    }

    const effectiveCountdown = isCountdown ?? this.countdownActive;

    for (let p = 0; p < count; p++) {
      if (this.captureMode) {
        frames[p] = createEmptyInput();
        this.prevUseItemHeld[p] = false;
        this.prevGamepadHopHeld[p] = false;
        this.prevGamepadItemHeld[p] = false;
        continue;
      }

      const kb = this.pollKeyboardForPlayer(p, count);
      const pad = count === 1 ? this.pollAnyGamepad(pads) : this.pollGamepad(pads[p] ?? null);

      // Consume gamepad sub-tick tap latches (in 1P mode any connected pad can drive P1)
      let padHopTap = false;
      let padItemTap = false;
      if (count === 1) {
        for (let i = 0; i < MAX_LOCAL_PLAYERS; i++) {
          if (this.pendingPadHopTap[i]) padHopTap = true;
          if (this.pendingPadUseItemTap[i]) padItemTap = true;
          this.pendingPadHopTap[i] = false;
          this.pendingPadUseItemTap[i] = false;
        }
      } else {
        padHopTap = this.pendingPadHopTap[p];
        padItemTap = this.pendingPadUseItemTap[p];
        this.pendingPadHopTap[p] = false;
        this.pendingPadUseItemTap[p] = false;
      }

      // Update gamepad held state for next sub-tick edge detection
      if (count === 1) {
        for (let i = 0; i < MAX_LOCAL_PLAYERS; i++) {
          const g = pads[i];
          if (!g) {
            this.prevGamepadHopHeld[i] = false;
            this.prevGamepadItemHeld[i] = false;
          } else {
            const gf = this.pollGamepad(g);
            this.prevGamepadHopHeld[i] = gf.hopDrift;
            this.prevGamepadItemHeld[i] = gf.useItemHeld;
          }
        }
      } else {
        this.prevGamepadHopHeld[p] = pad.hopDrift;
        this.prevGamepadItemHeld[p] = pad.useItemHeld;
      }

      const touch = p === 0 ? this.touchState : EMPTY_TOUCH_SNAPSHOT;
      const touchpadSteer = p === 0 ? this.touchpad.getSteer() : 0;
      const touchpadRightHop = p === 0 && count === 1 && this.touchpad.isRightHopHeld();
      const touchpadLeftItem = p === 0 && count === 1 && this.touchpad.isLeftItemHeld();

      const steer = clamp(kb.steer + pad.steer + touch.steer + touchpadSteer, -1, 1);
      const brake = clamp(Math.max(kb.brake, pad.brake, touch.brake), 0, 1);
      let throttle = clamp(Math.max(kb.throttle, pad.throttle, touch.throttle), 0, 1);

      // Auto-accelerate engages cleanly once race is underway (never stalls during countdown!)
      const autoGas = p === 0 && this.touchOverlayActive
        ? this.controllerSettings.touchAutoGas
        : this.controllerSettings.autoAccelerate;
      if (autoGas && !effectiveCountdown && brake < 0.15) {
        throttle = Math.max(throttle, 1);
      }

      const singleHopTap = p === 0 && count === 1 && this.pendingSinglePlayerHopTap;
      const singleItemTap = p === 0 && count === 1 && this.pendingSinglePlayerUseItemTap;
      if (p === 0) {
        this.pendingSinglePlayerHopTap = false;
        this.pendingSinglePlayerUseItemTap = false;
      }

      const hopTap = this.pendingHopTap[p] || singleHopTap || padHopTap;
      this.pendingHopTap[p] = false;
      const hopDrift = kb.hopDrift || pad.hopDrift || touch.hopDrift || touchpadRightHop || hopTap;

      const itemTap = this.pendingUseItemTap[p] || singleItemTap || padItemTap;
      this.pendingUseItemTap[p] = false;
      const rawItemHeld = kb.useItemHeld || pad.useItemHeld || touch.useItemHeld || touchpadLeftItem;
      const useItemHeld = rawItemHeld || itemTap;
      const useItem = (useItemHeld && !this.prevUseItemHeld[p]) || itemTap;
      this.prevUseItemHeld[p] = rawItemHeld;

      frames[p] = {
        steer,
        throttle,
        brake,
        hopDrift,
        useItem,
        useItemHeld,
        aimBackward: kb.aimBackward || pad.aimBackward || touch.aimBackward,
        lookBack: kb.lookBack || pad.lookBack || touch.lookBack,
        cameraToggle: false,
      };
    }

    return frames;
  }

  /**
   * Maps deterministic SimEvents into crisp gamepad rumble / mobile vibration pulses,
   * and tracks countdown phase transitions so auto-accelerate never causes over-rev stall.
   */
  triggerHapticsForEvents(
    events: readonly SimEvent[],
    humanKartIds: readonly number[]
  ): void {
    if (!events || events.length === 0) return;

    // Always track countdown state even when rumble is disabled!
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (ev.type === 'countdownTick') {
        this.countdownActive = true;
      } else if (ev.type === 'raceGo') {
        this.countdownActive = false;
      }
    }

    if (!this.controllerSettings.rumbleEnabled) return;

    const pads = this.getConnectedGamepads();
    const allowMobileVibrate = this.activeDevice === 'touch' || this.touchOverlayActive;
    if (pads.length === 0 && !allowMobileVibrate) return;

    // Pick highest-priority pulse per player slot (or global = -1)
    let bestStrong = 0;
    let bestWeak = 0;
    let bestDuration = 0;
    let targetHumanSlot: number | null = null; // null = all connected pads

    const consider = (
      strong: number,
      weak: number,
      durationMs: number,
      slot: number | null
    ): void => {
      const score = strong * 1.2 + weak * 0.8;
      const bestScore = bestStrong * 1.2 + bestWeak * 0.8;
      if (score > bestScore) {
        bestStrong = strong;
        bestWeak = weak;
        bestDuration = durationMs;
        targetHumanSlot = slot;
      }
    };

    const humanSlotOf = (kartId: number): number => humanKartIds.indexOf(kartId);

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      switch (ev.type) {
        case 'countdownTick': {
          const stepBoost = (3 - ev.value) * 0.04;
          consider(0.12 + stepBoost, 0.25 + stepBoost * 1.25, 55, null);
          break;
        }
        case 'raceGo':
          consider(0.45, 0.55, 130, null);
          break;
        case 'hop': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            consider(0.08, 0.22, 35, slot);
          }
          break;
        }
        case 'kart_trick': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            consider(0.26, 0.56, 95, slot);
          }
          break;
        }
        case 'driftTierUp': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            consider(0.1 + ev.tier * 0.1, 0.25 + ev.tier * 0.15, 50 + ev.tier * 15, slot);
          }
          break;
        }
        case 'driftRelease': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            consider(0.28 + ev.tier * 0.12, 0.4 + ev.tier * 0.14, 95 + ev.tier * 25, slot);
          }
          break;
        }
        case 'boostTrigger': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            consider(0.24 + ev.tier * 0.12, 0.36 + ev.tier * 0.15, 100 + ev.tier * 25, slot);
          }
          break;
        }
        case 'slipstreamTrigger': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            consider(0.28, 0.52, 120, slot);
          }
          break;
        }
        case 'wallHit': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            const intensity = clamp(ev.intensity, 0.1, 1);
            consider(0.25 + intensity * 0.55, 0.35 + intensity * 0.35, 95, slot);
          }
          break;
        }
        case 'kartBump': {
          const slotA = humanSlotOf(ev.kartA);
          const slotB = humanSlotOf(ev.kartB);
          if (slotA >= 0 && slotB >= 0) {
            consider(0.35, 0.45, 75, null);
          } else if (slotA >= 0) {
            consider(0.35, 0.45, 75, slotA);
          } else if (slotB >= 0) {
            consider(0.35, 0.45, 75, slotB);
          }
          break;
        }
        case 'itemRouletteLock': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            consider(0.18, 0.42, 65, slot);
          }
          break;
        }
        case 'itemUse': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            consider(0.22, 0.34, 60, slot);
          }
          break;
        }
        case 'itemHit': {
          const victimSlot = humanSlotOf(ev.victimId);
          const attackerSlot = humanSlotOf(ev.attackerId);
          if (victimSlot >= 0) {
            consider(0.9, 0.8, 240, victimSlot);
          } else if (attackerSlot >= 0) {
            consider(0.25, 0.45, 80, attackerSlot);
          }
          break;
        }
        case 'shieldBlock': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            consider(0.35, 0.55, 90, slot);
          }
          break;
        }
        case 'explosion':
          consider(0.78, 0.72, 210, null);
          break;
        case 'ringCollect': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            consider(0.04, 0.16, 28, slot);
          }
          break;
        }
        case 'ringChainBonus': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            consider(0.32, 0.58, 115, slot);
          }
          break;
        }
        case 'goldenShroomCollect': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            consider(0.4, 0.55, 130, slot);
          }
          break;
        }
        case 'lapComplete': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            consider(0.26, 0.46, 105, slot);
          }
          break;
        }
        case 'finalLap': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            consider(0.48, 0.64, 165, slot);
          }
          break;
        }
        case 'kartFinish': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            if (ev.rank <= 3) {
              consider(0.54, 0.68, 185, slot);
            } else {
              consider(0.34, 0.48, 125, slot);
            }
          }
          break;
        }
        case 'pitfallRespawn': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            consider(0.65, 0.5, 180, slot);
          }
          break;
        }
        case 'cannonLaunch': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            consider(0.65, 0.6, 180, slot);
          }
          break;
        }
        case 'battleHit': {
          const victimSlot = humanSlotOf(ev.victimId);
          const attackerSlot = humanSlotOf(ev.attackerId);
          if (victimSlot >= 0) {
            consider(0.75, 0.65, 180, victimSlot);
          } else if (attackerSlot >= 0) {
            consider(0.3, 0.5, 90, attackerSlot);
          }
          break;
        }
        case 'battleKO': {
          const victimSlot = humanSlotOf(ev.victimId);
          const attackerSlot = humanSlotOf(ev.attackerId);
          if (victimSlot >= 0) {
            consider(0.95, 0.85, 280, victimSlot);
          } else if (attackerSlot >= 0) {
            consider(0.45, 0.6, 140, attackerSlot);
          }
          break;
        }
        case 'relicSteal': {
          const thiefSlot = humanSlotOf(ev.thiefId);
          const prevSlot = ev.prevHolderId !== null ? humanSlotOf(ev.prevHolderId) : -1;
          if (thiefSlot >= 0) {
            consider(0.38, 0.56, 115, thiefSlot);
          } else if (prevSlot >= 0) {
            consider(0.5, 0.45, 130, prevSlot);
          }
          break;
        }
        case 'glovePunch': {
          const slot = humanSlotOf(ev.kartId);
          if (slot >= 0) {
            if (ev.hit) {
              consider(0.55, 0.65, 130, slot);
            } else {
              consider(0.14, 0.28, 45, slot);
            }
          }
          break;
        }
        case 'missionComplete': {
          const highMedal = ev.medal === 'gold' || ev.medal === 'master';
          consider(highMedal ? 0.56 : 0.42, highMedal ? 0.7 : 0.56, highMedal ? 195 : 150, null);
          break;
        }
        default:
          break;
      }
    }

    if (bestStrong <= 0 && bestWeak <= 0) return;

    const nowMs = Date.now();
    const strength = Math.max(bestStrong, bestWeak);
    if (nowMs - this.lastRumbleAtMs < 40 && strength <= this.lastRumbleStrength + 0.15) {
      return;
    }
    this.lastRumbleAtMs = nowMs;
    this.lastRumbleStrength = strength;

    const targetPads =
      humanKartIds.length > 1 && targetHumanSlot !== null && pads[targetHumanSlot]
        ? [pads[targetHumanSlot]]
        : pads;

    triggerGamepadRumble(targetPads, bestStrong, bestWeak, bestDuration, {
      allowMobileVibrate,
    });
  }

  dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDownBound);
      window.removeEventListener('keyup', this.onKeyUpBound);
      window.removeEventListener('wheel', this.onWheelBound);
      if (this.usesPointerEvents) {
        window.removeEventListener('pointerdown', this.onPointerDownBound);
        window.removeEventListener('pointermove', this.onPointerMoveBound);
        window.removeEventListener('pointerup', this.onPointerUpBound);
        window.removeEventListener('pointercancel', this.onPointerUpBound);
      } else {
        window.removeEventListener('mousedown', this.onMouseDownBound);
        window.removeEventListener('mouseup', this.onMouseUpBound);
      }
      window.removeEventListener('contextmenu', this.onContextMenuBound);
      window.removeEventListener('blur', this.onBlurBound);
      window.removeEventListener('gamepadconnected', this.onGamepadConnectedBound);
      window.removeEventListener('gamepaddisconnected', this.onGamepadDisconnectedBound);
    }
    this.toastListeners.clear();
    this.clearAllHeld();
  }

  // ---------------------------------------------------------------------------
  // Hot-Plug Registry & Toast Emission
  // ---------------------------------------------------------------------------

  private emitToast(message: string, family: GamepadGlyphFamily): void {
    for (const cb of this.toastListeners) {
      try {
        cb(message, family);
      } catch {
        // Isolate listener failures
      }
    }
  }

  private registerConnectedGamepad(pad: GamepadLike): void {
    const family = detectGamepadFamily(pad.id);
    const label = formatFriendlyGamepadName(pad.id, family);
    this.calibration.observe(pad);

    const existing = this.knownControllers.get(pad.index);
    if (existing && existing.id === pad.id) return;

    const pads = this.getConnectedGamepads();
    const slotIdx = pads.findIndex((p) => p.index === pad.index);
    const slot = slotIdx >= 0 ? slotIdx : this.knownControllers.size;

    this.knownControllers.set(pad.index, { id: pad.id, label, family, slot });
    this.activeDevice = 'gamepad';
    this.activeGlyphFamily = family;
    this.pendingAudioUnlock = true;
    this.emitToast(`Gamepad Connected (P${slot + 1})`, family);
  }

  private unregisterDisconnectedGamepad(index: number, fallbackId = ''): void {
    this.calibration.clearIndex(index);
    const existing = this.knownControllers.get(index);
    if (!existing) {
      if (!fallbackId) return;
      const family = detectGamepadFamily(fallbackId);
      this.emitToast(`Gamepad Disconnected`, family);
      return;
    }
    this.knownControllers.delete(index);
    this.emitToast(`Gamepad Disconnected`, existing.family);
  }

  private syncConnectedControllers(pads: readonly GamepadLike[]): void {
    const liveIndices = new Set<number>();
    for (let slot = 0; slot < pads.length; slot++) {
      const pad = pads[slot];
      liveIndices.add(pad.index);
      const existing = this.knownControllers.get(pad.index);
      if (!existing || existing.id !== pad.id) {
        const family = detectGamepadFamily(pad.id);
        const label = formatFriendlyGamepadName(pad.id, family);
        this.calibration.observe(pad);
        this.knownControllers.set(pad.index, { id: pad.id, label, family, slot });
        if (this.knownControllers.size === 1) {
          this.activeGlyphFamily = family;
        }
        this.emitToast(`Gamepad Connected (P${slot + 1})`, family);
      } else {
        existing.slot = slot;
      }
    }

    for (const [idx] of Array.from(this.knownControllers.entries())) {
      if (!liveIndices.has(idx)) {
        this.unregisterDisconnectedGamepad(idx);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // DOM Event Handlers
  // ---------------------------------------------------------------------------

  private handleKeyDown(e: KeyboardEvent): void {
    const code = e.code;
    if (!code) return;

    if (this.captureMode && this.keyCaptureCallback) {
      e.preventDefault();
      e.stopPropagation();
      const cb = this.keyCaptureCallback;
      this.captureMode = false;
      this.keyCaptureCallback = null;
      cb(code);
      return;
    }

    // Ignore typing inside form inputs / selects unless it's Escape or F9
    const target = e.target as HTMLElement | null;
    const isFormControl =
      target !== null &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'TEXTAREA');

    if (code === 'F9') {
      e.preventDefault();
      if (!e.repeat) {
        this.pendingPlaytestToggle = true;
      }
      return;
    }

    if (isFormControl && code !== 'Escape') {
      return;
    }

    this.activeDevice = 'keyboard';
    this.pendingAudioUnlock = true;

    if (this.racingMode && (GAME_PREVENT_CODES.has(code) || code === this.bindings.lookBack)) {
      e.preventDefault();
    }

    if (!e.repeat) {
      if (code === this.bindings.pause || code === 'Escape') {
        this.pendingPause = true;
      }
      if (this.racingMode) {
        if (code === this.bindings.cameraToggle) {
          this.pendingCameraToggle = true;
        }
        // Sub-tick action latches so quick key taps between 60 Hz steps NEVER drop!
        // Single-player ergonomic aliases (KeyJ/Enter/Shift/KeyZ) are tracked separately
        // so P2/P3 split-screen controls never trigger P1 actions.
        if (code === this.bindings.useItem) {
          this.pendingUseItemTap[0] = true;
        } else if (code === 'KeyJ' || code === 'Enter') {
          this.pendingSinglePlayerUseItemTap = true;
        }
        if (code === this.bindings.hopDrift) {
          this.pendingHopTap[0] = true;
        } else if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'KeyZ') {
          this.pendingSinglePlayerHopTap = true;
        }
        if (P2_KEYMAP.useItem.includes(code)) this.pendingUseItemTap[1] = true;
        if (P2_KEYMAP.hopDrift.includes(code)) this.pendingHopTap[1] = true;
        if (P3_KEYMAP.useItem.includes(code)) this.pendingUseItemTap[2] = true;
        if (P3_KEYMAP.hopDrift.includes(code)) this.pendingHopTap[2] = true;
        if (P4_KEYMAP.useItem.includes(code)) this.pendingUseItemTap[3] = true;
        if (P4_KEYMAP.hopDrift.includes(code)) this.pendingHopTap[3] = true;
      } else if (code === 'Enter' || code === 'Space' || code === 'Escape') {
        this.suppressedKeysUntilUp.add(code);
      }
    }

    if (this.suppressedKeysUntilUp.has(code)) {
      return;
    }

    this.keysDown.add(code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    if (e.code) {
      this.keysDown.delete(e.code);
      this.suppressedKeysUntilUp.delete(e.code);
    }
  }

  // ---------------------------------------------------------------------------
  // Keyboard Polling
  // ---------------------------------------------------------------------------

  private anyKeyDown(codes: readonly string[]): boolean {
    for (let i = 0; i < codes.length; i++) {
      if (this.keysDown.has(codes[i])) return true;
    }
    return false;
  }

  private keyboardLookingBack(): boolean {
    // Keep Tab by default and respect explicit X remaps.
    return this.keysDown.has(this.bindings.lookBack) ||
      (this.xAvailable && this.keysDown.has('KeyX'));
  }

  private pollKeyboardForPlayer(playerIdx: number, humanCount: number): InputFrame {
    if (playerIdx === 0) {
      const b = this.bindings;
      const single = humanCount === 1;

      const accel =
        this.keysDown.has(b.accelerate) || (single && this.keysDown.has('ArrowUp'));
      const brake =
        this.keysDown.has(b.brake) || (single && this.keysDown.has('ArrowDown'));
      const left =
        this.keysDown.has(b.steerLeft) || (single && this.keysDown.has('ArrowLeft'));
      const right =
        this.keysDown.has(b.steerRight) || (single && this.keysDown.has('ArrowRight'));
      const hop =
        this.keysDown.has(b.hopDrift) ||
        (single && (this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight')));
      const itemHeld =
        this.keysDown.has(b.useItem) ||
        (single && (this.keysDown.has('KeyJ') || this.keysDown.has('Enter')));
      const aimBack = this.keysDown.has(b.aimBackward);
      const lookBack = this.keyboardLookingBack();

      return {
        steer: (right ? 1 : 0) - (left ? 1 : 0),
        throttle: accel ? 1 : 0,
        brake: brake ? 1 : 0,
        hopDrift: hop,
        useItem: false,
        useItemHeld: itemHeld,
        aimBackward: aimBack,
        lookBack,
        cameraToggle: false,
      };
    }

    const map =
      playerIdx === 1 ? P2_KEYMAP : playerIdx === 2 ? P3_KEYMAP : P4_KEYMAP;

    const left = this.anyKeyDown(map.steerLeft);
    const right = this.anyKeyDown(map.steerRight);

    return {
      steer: (right ? 1 : 0) - (left ? 1 : 0),
      throttle: this.anyKeyDown(map.accelerate) ? 1 : 0,
      brake: this.anyKeyDown(map.brake) ? 1 : 0,
      hopDrift: this.anyKeyDown(map.hopDrift),
      useItem: false,
      useItemHeld: this.anyKeyDown(map.useItem),
      aimBackward: this.anyKeyDown(map.aimBackward),
      lookBack: this.anyKeyDown(map.lookBack),
      cameraToggle: false,
    };
  }

  // ---------------------------------------------------------------------------
  // Universal Gamepad API Polling (Players 1-4, compacted slots)
  // ---------------------------------------------------------------------------

  private getConnectedGamepads(): GamepadLike[] {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return [];
    }
    try {
      const raw = navigator.getGamepads();
      return compactConnectedGamepads(
        raw as unknown as ArrayLike<GamepadLike | null | undefined>,
        MAX_LOCAL_PLAYERS
      );
    } catch {
      return [];
    }
  }

  private pollGamepadMetaEdges(pads: readonly GamepadLike[]): void {
    for (let i = 0; i < MAX_LOCAL_PLAYERS; i++) {
      const g = pads[i];
      if (!g) {
        this.prevGamepadPause[i] = false;
        this.prevGamepadCam[i] = false;
        continue;
      }
      const norm = normalizeGamepad(g, this.calibration);
      const pausePressed = norm.start;
      const camPressed = norm.back;
      if (pausePressed && !this.prevGamepadPause[i]) {
        this.pendingPause = true;
        this.activeDevice = 'gamepad';
        this.activeGlyphFamily = detectGamepadFamily(g.id);
        this.pendingAudioUnlock = true;
      }
      if (camPressed && !this.prevGamepadCam[i]) {
        this.pendingCameraToggle = true;
        this.activeDevice = 'gamepad';
        this.activeGlyphFamily = detectGamepadFamily(g.id);
        this.pendingAudioUnlock = true;
      }
      this.prevGamepadPause[i] = pausePressed;
      this.prevGamepadCam[i] = camPressed;
    }
  }

  private captureGamepadSubTickTaps(pads: readonly GamepadLike[]): void {
    for (let p = 0; p < MAX_LOCAL_PLAYERS; p++) {
      const g = pads[p];
      if (!g) {
        this.prevGamepadHopHeld[p] = false;
        this.prevGamepadItemHeld[p] = false;
        continue;
      }
      const f = this.pollGamepad(g);
      if (f.lookBack) this.padLookBackMask |= 1 << p;
      if (f.hopDrift && !this.prevGamepadHopHeld[p]) {
        this.pendingPadHopTap[p] = true;
      }
      if (f.useItemHeld && !this.prevGamepadItemHeld[p]) {
        this.pendingPadUseItemTap[p] = true;
      }
      this.prevGamepadHopHeld[p] = f.hopDrift;
      this.prevGamepadItemHeld[p] = f.useItemHeld;
    }
  }

  private pollAnyGamepad(pads: readonly GamepadLike[]): InputFrame {
    const merged = createEmptyInput();
    for (let i = 0; i < pads.length; i++) {
      const g = pads[i];
      if (!g) continue;
      const f = this.pollGamepad(g);
      if (Math.abs(f.steer) > Math.abs(merged.steer)) merged.steer = f.steer;
      merged.throttle = Math.max(merged.throttle, f.throttle);
      merged.brake = Math.max(merged.brake, f.brake);
      merged.hopDrift = merged.hopDrift || f.hopDrift;
      merged.useItemHeld = merged.useItemHeld || f.useItemHeld;
      merged.aimBackward = merged.aimBackward || f.aimBackward;
      merged.lookBack = merged.lookBack || f.lookBack;
    }
    return merged;
  }

  private pollGamepad(g: GamepadLike | null): InputFrame {
    return mapGamepadToInputFrame(g, this.controllerSettings, this.calibration);
  }
}
