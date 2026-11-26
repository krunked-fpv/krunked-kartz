// ============================================================================
// KRUNKED KARTZ — LAPTOP TOUCHPAD & POINTER-DRAG STEERING DRIVER
// Pure, unit-testable two-finger horizontal wheel steering with spring-return
// decay + canvas pointer-drag steering preserving quick click/right-click.
// ============================================================================

import type { TouchpadSteerMode } from '../contracts/index.js';

export interface EventTargetLike {
  closest?: (selector: string) => unknown;
}

export interface WheelEventLike {
  deltaX: number;
  deltaY: number;
  deltaMode?: number;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  target?: unknown;
  preventDefault?: () => void;
}

export interface PointerEventLike {
  pointerId?: number;
  pointerType?: string;
  button: number;
  buttons?: number;
  clientX: number;
  clientY: number;
  target?: unknown;
  preventDefault?: () => void;
}

export interface TouchpadDriverCallbacks {
  onQuickLeftTap?: () => void;
  onRightHopPress?: () => void;
  onTouchpadActivity?: () => void;
}

const INTERACTIVE_SELECTOR =
  'button, input, select, textarea, a, .kk-drawer, .kk-menu-overlay, .kk-touch-overlay, [data-no-drag-steer]';

const DRAG_THRESHOLD_PX = 10;
const DRAG_FULL_LOCK_PX = 140;
const WHEEL_FULL_LOCK_PX = 115;
const WHEEL_GRACE_SEC = 0.065;
const WHEEL_SPRING_DECAY_RATE = 8.5;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function isInteractiveTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const closest = (target as EventTargetLike).closest;
  if (typeof closest !== 'function') return false;
  try {
    return Boolean(closest.call(target, INTERACTIVE_SELECTOR));
  } catch {
    return false;
  }
}

export class TouchpadDriver {
  private mode: TouchpadSteerMode;
  private sensitivity: number;
  private racingMode = false;
  private readonly callbacks: TouchpadDriverCallbacks;

  // Two-finger wheel steering state
  private wheelSteer = 0;
  private wheelIdleSec = 0;

  // Pointer-drag steering + clean click/right-click state
  private leftPointerId: number | null = null;
  private leftAnchorX = 0;
  private leftAnchorY = 0;
  private leftDragging = false;
  private dragSteer = 0;
  private leftHoldElapsedSec = 0;
  private leftDown = false;
  private rightDown = false;

  constructor(
    mode: TouchpadSteerMode = 'auto',
    sensitivity = 1.0,
    callbacks: TouchpadDriverCallbacks = {}
  ) {
    this.mode = mode;
    this.sensitivity = clamp(Number.isFinite(sensitivity) ? sensitivity : 1.0, 0.5, 2.0);
    this.callbacks = callbacks;
  }

  setMode(mode: TouchpadSteerMode): void {
    this.mode = mode;
    if (mode === 'off') {
      this.wheelSteer = 0;
      this.dragSteer = 0;
      this.leftDragging = false;
    }
  }

  getMode(): TouchpadSteerMode {
    return this.mode;
  }

  setSensitivity(sensitivity: number): void {
    this.sensitivity = clamp(Number.isFinite(sensitivity) ? sensitivity : 1.0, 0.5, 2.0);
  }

  setRacingMode(isRacing: boolean): void {
    this.racingMode = isRacing;
    if (!isRacing) {
      this.reset();
    }
  }

  /**
   * Handles trackpad two-finger horizontal swipe (`wheel` deltaX, or Shift+deltaY).
   * Calls preventDefault() during racing to block browser Back/Forward swipe!
   */
  handleWheel(e: WheelEventLike): boolean {
    if (!this.racingMode || this.mode === 'off') return false;
    // Ignore pinch-to-zoom gestures (ctrlKey=true on Chromium trackpad pinch)
    if (e.ctrlKey) return false;
    if (isInteractiveTarget(e.target)) return false;

    const modeMult = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 120 : 1;
    const rawX = Number.isFinite(e.deltaX) ? e.deltaX * modeMult : 0;
    const rawY = Number.isFinite(e.deltaY) ? e.deltaY * modeMult : 0;

    // Prefer horizontal deltaX; also allow Shift+vertical wheel for mouse-wheel steering
    let horiz = 0;
    if (Math.abs(rawX) > 0.5 && Math.abs(rawX) >= Math.abs(rawY) * 0.45) {
      horiz = rawX;
    } else if (e.shiftKey && Math.abs(rawY) > 0.5) {
      horiz = rawY;
    } else {
      return false;
    }

    e.preventDefault?.();

    const step = (horiz / WHEEL_FULL_LOCK_PX) * this.sensitivity;
    this.wheelSteer = clamp(this.wheelSteer + step, -1, 1);
    this.wheelIdleSec = 0;
    this.callbacks.onTouchpadActivity?.();
    return true;
  }

  /**
   * Handles pointerdown on the race canvas (mouse/pen/trackpad click & drag).
   * Touch pointers are intentionally ignored so TouchControlsOverlay owns multi-touch.
   */
  handlePointerDown(e: PointerEventLike): boolean {
    if (!this.racingMode) return false;
    if (e.pointerType === 'touch') return false;
    if (isInteractiveTarget(e.target)) return false;

    if (e.button === 0) {
      this.leftDown = true;
      this.leftPointerId = e.pointerId ?? 0;
      this.leftAnchorX = e.clientX;
      this.leftAnchorY = e.clientY;
      this.leftDragging = false;
      this.dragSteer = 0;
      this.leftHoldElapsedSec = 0;

      // When touchpad/drag steer is off, preserve instant tap-for-item on press
      if (this.mode === 'off') {
        this.callbacks.onQuickLeftTap?.();
      }
      return true;
    }

    if (e.button === 2) {
      // Clean right-click = hop/drift ONLY (no accidental aimBackward!)
      this.rightDown = true;
      this.callbacks.onRightHopPress?.();
      return true;
    }

    return false;
  }

  handlePointerMove(e: PointerEventLike): boolean {
    if (!this.racingMode || this.mode === 'off') return false;
    if (!this.leftDown || e.pointerType === 'touch') return false;
    if (this.leftPointerId !== null && e.pointerId !== undefined && e.pointerId !== this.leftPointerId) {
      return false;
    }

    const dx = e.clientX - this.leftAnchorX;
    const dy = e.clientY - this.leftAnchorY;
    if (!this.leftDragging && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
      this.leftDragging = true;
    }

    if (this.leftDragging) {
      e.preventDefault?.();
      const effectiveRange = DRAG_FULL_LOCK_PX / this.sensitivity;
      this.dragSteer = clamp(dx / effectiveRange, -1, 1);
      this.callbacks.onTouchpadActivity?.();
      return true;
    }

    return false;
  }

  handlePointerUp(e: PointerEventLike): void {
    if (e.pointerType === 'touch') return;

    if (e.button === 0 || (this.leftDown && (e.pointerId === undefined || e.pointerId === this.leftPointerId))) {
      if (this.leftDown && !this.leftDragging && this.mode !== 'off') {
        // Quick short click -> fire item cleanly!
        this.callbacks.onQuickLeftTap?.();
      }
      this.leftDown = false;
      this.leftPointerId = null;
      this.leftDragging = false;
      this.dragSteer = 0;
      this.leftHoldElapsedSec = 0;
    }

    if (e.button === 2) {
      this.rightDown = false;
    }
  }

  /**
   * Advances spring-return decay toward 0 when fingers stop swiping on touchpad.
   */
  update(dtSec: number): void {
    const dt = Number.isFinite(dtSec) && dtSec > 0 ? Math.min(0.25, dtSec) : 0;
    if (dt <= 0) return;

    if (this.leftDown && !this.leftDragging) {
      this.leftHoldElapsedSec += dt;
    }

    if (Math.abs(this.wheelSteer) > 0) {
      this.wheelIdleSec += dt;
      if (this.wheelIdleSec >= WHEEL_GRACE_SEC) {
        const decayDt = Math.min(dt, this.wheelIdleSec - WHEEL_GRACE_SEC + dt * 0.5);
        this.wheelSteer *= Math.exp(-WHEEL_SPRING_DECAY_RATE * decayDt);
        if (Math.abs(this.wheelSteer) < 0.008) {
          this.wheelSteer = 0;
        }
      }
    }
  }

  getSteer(): number {
    if (!this.racingMode || this.mode === 'off') return 0;
    if (this.leftDragging) {
      return this.dragSteer;
    }
    return this.wheelSteer;
  }

  isActive(): boolean {
    if (!this.racingMode || this.mode === 'off') return false;
    return this.leftDragging || Math.abs(this.wheelSteer) > 0.015;
  }

  isRightHopHeld(): boolean {
    return this.racingMode && this.rightDown;
  }

  /**
   * True when holding left mouse button stationary (for trailing items),
   * or always while left button is held when touchpad drag steering is off.
   */
  isLeftItemHeld(): boolean {
    if (!this.racingMode || !this.leftDown) return false;
    if (this.mode === 'off') return true;
    return !this.leftDragging && this.leftHoldElapsedSec >= 0.14;
  }

  reset(): void {
    this.wheelSteer = 0;
    this.wheelIdleSec = 0;
    this.leftPointerId = null;
    this.leftDragging = false;
    this.dragSteer = 0;
    this.leftHoldElapsedSec = 0;
    this.leftDown = false;
    this.rightDown = false;
  }
}
