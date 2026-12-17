// ============================================================================
// KRUNKED KARTZ — CONTROLLER & KEYBOARD 2D SPATIAL MENU NAVIGATOR
// Discovers visible interactive controls, applies .kk-gp-focus with smooth
// scrollIntoView, supports range sliders, selects, checkboxes, LB/RB tab
// cycling, B/Esc back navigation, and device-aware glyph prompt formatting.
// ============================================================================

import type {
  ActiveInputDevice,
  GamepadGlyphFamily,
  MenuNavAction,
} from '../contracts/index.js';

export interface PromptGlyphSpec {
  deviceLabel: string;
  glyphClass: string;
  nav: string;
  confirm: string;
  back: string;
  tabs: string;
  start: string;
  gas: string;
  brake: string;
  drift: string;
  item: string;
  cam: string;
  rear: string;
}

export interface PromptBarOptions {
  hasBack?: boolean;
  hasTabs?: boolean;
  confirmLabel?: string;
  backLabel?: string;
  tabsLabel?: string;
  startLabel?: string;
  extraHint?: string;
}

export interface GamepadNavCallbacks {
  onMove?: () => void;
  onConfirm?: () => void;
  onBack?: () => void;
  onTab?: () => void;
  onUnhandledBack?: () => void;
}

const FOCUSABLE_SELECTOR =
  'button:not(:disabled), select:not(:disabled), input:not(:disabled):not([type="hidden"]):not([type="file"]), [tabindex="0"]';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatPromptGlyphs(
  family: GamepadGlyphFamily,
  activeDevice: ActiveInputDevice
): PromptGlyphSpec {
  if (activeDevice === 'gamepad') {
    switch (family) {
      case 'playstation':
        return {
          deviceLabel: 'GAMEPAD',
          glyphClass: 'kk-glyph--ps',
          nav: 'D-PAD / LS',
          confirm: '✕',
          back: '○',
          tabs: 'L1 / R1',
          start: 'OPTIONS',
          gas: 'R2 / ✕',
          brake: 'L2 / ○',
          drift: 'R1 / □',
          item: 'L1 / △',
          cam: 'SHARE',
          rear: 'L3 / R3',
        };
      case 'nintendo':
        return {
          deviceLabel: 'GAMEPAD',
          glyphClass: 'kk-glyph--nintendo',
          nav: 'D-PAD / LS',
          confirm: 'B',
          back: 'A',
          tabs: 'L / R',
          start: '+',
          gas: 'ZR / B',
          brake: 'ZL / A',
          drift: 'R / Y',
          item: 'L / X',
          cam: '−',
          rear: 'LS / RS',
        };
      case 'xbox':
        return {
          deviceLabel: 'GAMEPAD',
          glyphClass: 'kk-glyph--xbox',
          nav: 'D-PAD / LS',
          confirm: 'A',
          back: 'B',
          tabs: 'LB / RB',
          start: 'MENU',
          gas: 'RT / A',
          brake: 'LT / B',
          drift: 'RB / X',
          item: 'LB / Y',
          cam: 'VIEW',
          rear: 'LS / RS',
        };
      case 'generic':
      default:
        return {
          deviceLabel: 'GAMEPAD',
          glyphClass: 'kk-glyph--generic',
          nav: 'D-PAD / LS',
          confirm: 'A',
          back: 'B',
          tabs: 'LB / RB',
          start: 'START',
          gas: 'RT / A',
          brake: 'LT / B',
          drift: 'RB / X',
          item: 'LB / Y',
          cam: 'SELECT',
          rear: 'L3 / R3',
        };
    }
  }

  if (activeDevice === 'touch') {
    return {
      deviceLabel: 'TOUCH',
      glyphClass: 'kk-glyph--touch',
      nav: 'TAP',
      confirm: 'TAP',
      back: 'BACK',
      tabs: 'TABS',
      start: 'START',
      gas: 'GAS',
      brake: 'BRAKE',
      drift: 'DRIFT',
      item: 'ITEM',
      cam: 'CAM',
      rear: 'REAR',
    };
  }

  if (activeDevice === 'touchpad') {
    return {
      deviceLabel: 'TOUCHPAD',
      glyphClass: 'kk-glyph--key',
      nav: 'ARROWS',
      confirm: 'ENTER',
      back: 'ESC',
      tabs: '[ / ]',
      start: 'ENTER',
      gas: 'W / ↑',
      brake: 'S / ↓',
      drift: 'SPACE',
      item: 'CLICK / E',
      cam: 'C',
      rear: 'TAB',
    };
  }

  return {
    deviceLabel: 'KEYBOARD',
    glyphClass: 'kk-glyph--key',
    nav: 'ARROWS',
    confirm: 'ENTER',
    back: 'ESC',
    tabs: '[ / ]',
    start: 'ENTER',
    gas: 'W / ↑',
    brake: 'S / ↓',
    drift: 'SPACE',
    item: 'E / CLICK',
    cam: 'C',
    rear: 'TAB',
  };
}

export function renderGlyphHtml(label: string, glyphClass: string): string {
  return `<span class="kk-glyph ${escapeHtml(glyphClass)}">${escapeHtml(label)}</span>`;
}

export function renderPromptBarHtml(
  family: GamepadGlyphFamily,
  activeDevice: ActiveInputDevice,
  options: PromptBarOptions = {}
): string {
  const g = formatPromptGlyphs(family, activeDevice);
  const parts: string[] = [];

  if (activeDevice === 'touch') {
    parts.push(
      `<span class="kk-prompt-item">${renderGlyphHtml(g.confirm, g.glyphClass)} ${escapeHtml(options.confirmLabel ?? 'Tap to Select')}</span>`
    );
    if (options.hasTabs) {
      parts.push(
        `<span class="kk-prompt-item">${renderGlyphHtml(g.tabs, g.glyphClass)} ${escapeHtml(options.tabsLabel ?? 'Filter')}</span>`
      );
    }
    if (options.hasBack) {
      parts.push(
        `<span class="kk-prompt-item">${renderGlyphHtml(g.back, g.glyphClass)} ${escapeHtml(options.backLabel ?? 'Back')}</span>`
      );
    }
  } else {
    parts.push(
      `<span class="kk-prompt-item">${renderGlyphHtml(g.nav, g.glyphClass)} Navigate</span>`
    );
    parts.push(
      `<span class="kk-prompt-item">${renderGlyphHtml(g.confirm, g.glyphClass)} ${escapeHtml(options.confirmLabel ?? 'Select')}</span>`
    );
    if (options.hasBack) {
      parts.push(
        `<span class="kk-prompt-item">${renderGlyphHtml(g.back, g.glyphClass)} ${escapeHtml(options.backLabel ?? 'Back')}</span>`
      );
    }
    if (options.hasTabs) {
      parts.push(
        `<span class="kk-prompt-item">${renderGlyphHtml(g.tabs, g.glyphClass)} ${escapeHtml(options.tabsLabel ?? 'Switch Tab')}</span>`
      );
    }
    if (options.startLabel && activeDevice === 'gamepad') {
      parts.push(
        `<span class="kk-prompt-item">${renderGlyphHtml(g.start, g.glyphClass)} ${escapeHtml(options.startLabel)}</span>`
      );
    }
  }

  if (options.extraHint) {
    parts.push(
      `<span class="kk-prompt-item" style="opacity:0.85;">${escapeHtml(options.extraHint)}</span>`
    );
  }

  return parts.join('');
}

function getIntervalOverlap(aMin: number, aMax: number, bMin: number, bMax: number): number {
  return Math.max(0, Math.min(aMax, bMax) - Math.max(aMin, bMin));
}

function getIntervalGap(aMin: number, aMax: number, bMin: number, bMax: number): number {
  if (aMax < bMin) return bMin - aMax;
  if (bMax < aMin) return aMin - bMax;
  return 0;
}

export class GamepadNavigator {
  private readonly container: HTMLElement;
  private readonly callbacks: GamepadNavCallbacks;
  private focusedEl: HTMLElement | null = null;

  constructor(container: HTMLElement, callbacks: GamepadNavCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
  }

  getFocusedElement(): HTMLElement | null {
    if (this.focusedEl && (!this.focusedEl.isConnected || !this.container.contains(this.focusedEl))) {
      this.focusedEl = null;
    }
    return this.focusedEl;
  }

  captureFocusKey(): string | null {
    const el = this.getFocusedElement();
    if (!el) return null;
    const navId = el.getAttribute('data-nav-id');
    if (navId) return `id:${navId}`;
    const all = this.getFocusableElements();
    const idx = all.indexOf(el);
    if (idx >= 0) return `idx:${idx}`;
    return null;
  }

  clearFocus(): void {
    if (this.focusedEl) {
      this.focusedEl.classList.remove('kk-gp-focus');
      this.focusedEl = null;
    }
    const stale = this.container.querySelectorAll('.kk-gp-focus');
    for (let i = 0; i < stale.length; i++) {
      stale[i].classList.remove('kk-gp-focus');
    }
  }

  setFocusedElement(
    el: HTMLElement | null,
    opts: { scroll?: boolean; focusDom?: boolean } = {}
  ): void {
    if (this.focusedEl && this.focusedEl !== el) {
      this.focusedEl.classList.remove('kk-gp-focus');
    }
    const stale = this.container.querySelectorAll('.kk-gp-focus');
    for (let i = 0; i < stale.length; i++) {
      if (stale[i] !== el) stale[i].classList.remove('kk-gp-focus');
    }

    this.focusedEl = el;
    if (!el) return;

    el.classList.add('kk-gp-focus');

    if (opts.scroll !== false && typeof el.scrollIntoView === 'function') {
      try {
        // Scroll the whole selection into view, including the preview above the CTA.
        (el.closest('.kk-card') ?? el).scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } catch {
        // Ignore environments without ScrollIntoViewOptions
      }
    }

    if (opts.focusDom !== false) {
      try {
        el.focus({ preventScroll: true });
      } catch {
        // Ignore unfocusable nodes
      }
    }
  }

  syncFocus(
    opts: { preferPrimary?: boolean; preserveKey?: string | null; scroll?: boolean } = {}
  ): HTMLElement | null {
    const items = this.getFocusableElements();
    if (items.length === 0) {
      this.clearFocus();
      return null;
    }

    // 1. Try preserving previous focus across in-place re-render
    if (opts.preserveKey) {
      if (opts.preserveKey.startsWith('id:')) {
        const idVal = opts.preserveKey.slice(3);
        const match = items.find((el) => el.getAttribute('data-nav-id') === idVal);
        if (match) {
          this.setFocusedElement(match, { scroll: opts.scroll ?? false });
          return match;
        }
      } else if (opts.preserveKey.startsWith('idx:')) {
        const idx = Number(opts.preserveKey.slice(4));
        if (Number.isInteger(idx) && idx >= 0 && idx < items.length) {
          this.setFocusedElement(items[idx], { scroll: opts.scroll ?? false });
          return items[idx];
        }
      }
    }

    // 2. Keep current focus if still valid and not forced to primary
    if (!opts.preferPrimary && this.focusedEl && items.includes(this.focusedEl)) {
      this.setFocusedElement(this.focusedEl, { scroll: opts.scroll ?? false });
      return this.focusedEl;
    }

    // 3. Prefer [data-nav-primary="true"]
    const primary = items.find((el) => el.getAttribute('data-nav-primary') === 'true');
    if (primary) {
      this.setFocusedElement(primary, { scroll: opts.scroll ?? true });
      return primary;
    }

    // 4. Fallback to first focusable element
    this.setFocusedElement(items[0], { scroll: opts.scroll ?? true });
    return items[0];
  }

  getFocusableElements(): HTMLElement[] {
    const raw = Array.from(this.container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
    if (raw.length === 0) return [];

    const nonSkipped = raw.filter((el) => {
      if (el.getAttribute('data-nav-skip') === 'true') return false;
      if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
      if (el.style.display === 'none' || el.style.visibility === 'hidden') return false;
      if (el.closest('[inert], [hidden], [aria-hidden="true"]')) return false;
      return true;
    });

    if (nonSkipped.length === 0) return [];

    // Check if browser layout engine provides non-zero bounding boxes
    const rects = nonSkipped.map((el) => el.getBoundingClientRect());
    const hasLayout = rects.some((r) => r.width > 0 || r.height > 0);
    if (!hasLayout) {
      return nonSkipped;
    }

    return nonSkipped.filter((_, i) => {
      const r = rects[i];
      return r.width > 0.5 && r.height > 0.5;
    });
  }

  handleAction(action: MenuNavAction): boolean {
    switch (action) {
      case 'up':
      case 'down':
      case 'left':
      case 'right':
        return this.moveDirection(action);
      case 'confirm':
        return this.triggerConfirm(false);
      case 'start':
        return this.triggerConfirm(true);
      case 'back':
        return this.triggerBack();
      case 'tabPrev':
        return this.cycleTabs(-1);
      case 'tabNext':
        return this.cycleTabs(1);
      default:
        return false;
    }
  }

  moveDirection(dir: 'up' | 'down' | 'left' | 'right'): boolean {
    const items = this.getFocusableElements();
    if (items.length === 0) return false;

    const current = this.getFocusedElement();
    if (!current || !items.includes(current)) {
      this.syncFocus({ preferPrimary: true, scroll: true });
      this.callbacks.onMove?.();
      return true;
    }

    // Special horizontal controls: <input type="range"> and <select>
    if (dir === 'left' || dir === 'right') {
      const delta = dir === 'right' ? 1 : -1;

      if (current instanceof HTMLInputElement && current.type === 'range') {
        const min = current.min !== '' ? parseFloat(current.min) : 0;
        const max = current.max !== '' ? parseFloat(current.max) : 100;
        const navStepAttr = current.getAttribute('data-nav-step');
        const attrStep = current.step && current.step !== 'any' ? parseFloat(current.step) : NaN;
        const step =
          navStepAttr !== null && Number.isFinite(parseFloat(navStepAttr))
            ? parseFloat(navStepAttr)
            : Number.isFinite(attrStep) && attrStep > 0
              ? attrStep
              : Math.max(1, (max - min) / 20);
        const curVal = parseFloat(current.value);
        const base = Number.isFinite(curVal) ? curVal : min;
        const rawNext = Math.max(min, Math.min(max, base + delta * step));
        const decimals = step < 1 ? Math.min(4, String(step).split('.')[1]?.length ?? 2) : 0;
        const nextVal = Number(rawNext.toFixed(decimals));

        if (nextVal !== base) {
          current.value = String(nextVal);
          current.dispatchEvent(new Event('input', { bubbles: true }));
          current.dispatchEvent(new Event('change', { bubbles: true }));
          this.callbacks.onMove?.();
        }
        return true;
      }

      if (current instanceof HTMLSelectElement) {
        const len = current.options.length;
        if (len > 1) {
          for (let stepTry = 1; stepTry < len; stepTry++) {
            const nextIdx = (current.selectedIndex + delta * stepTry + len) % len;
            if (!current.options[nextIdx].disabled) {
              current.selectedIndex = nextIdx;
              current.dispatchEvent(new Event('change', { bubbles: true }));
              this.callbacks.onMove?.();
              return true;
            }
          }
        }
        return true;
      }
    }

    if (items.length <= 1) return false;

    const fromRect = current.getBoundingClientRect();
    const hasLayout = fromRect.width > 0 || fromRect.height > 0;
    if (!hasLayout) {
      // Fallback for headless/non-layout environments
      const idx = items.indexOf(current);
      const step = dir === 'right' || dir === 'down' ? 1 : -1;
      const next = items[(idx + step + items.length) % items.length];
      this.setFocusedElement(next, { scroll: true });
      this.callbacks.onMove?.();
      return true;
    }

    const next = this.findBestSpatialCandidate(current, fromRect, items, dir);
    if (next && next !== current) {
      this.setFocusedElement(next, { scroll: true });
      this.callbacks.onMove?.();
      return true;
    }
    return false;
  }

  triggerConfirm(isStart = false): boolean {
    const items = this.getFocusableElements();
    if (items.length === 0) return false;

    if (isStart) {
      const startTarget = items.find((el) => el.getAttribute('data-nav-start') === 'true');
      if (startTarget) {
        this.setFocusedElement(startTarget, { scroll: true });
        startTarget.click();
        return true;
      }
    }

    let current = this.getFocusedElement();
    if (!current || !items.includes(current)) {
      current = this.syncFocus({ preferPrimary: true, scroll: true });
    }
    if (!current) return false;

    if (current instanceof HTMLInputElement) {
      if (current.type === 'checkbox') {
        current.checked = !current.checked;
        current.dispatchEvent(new Event('input', { bubbles: true }));
        current.dispatchEvent(new Event('change', { bubbles: true }));
        this.callbacks.onConfirm?.();
        return true;
      }
      if (current.type === 'range') {
        // Nudge range slider slightly right (or wrap) on confirm? No, keep focus cleanly.
        return true;
      }
    }

    if (current instanceof HTMLSelectElement) {
      const len = current.options.length;
      if (len > 1) {
        current.selectedIndex = (current.selectedIndex + 1) % len;
        current.dispatchEvent(new Event('change', { bubbles: true }));
        this.callbacks.onConfirm?.();
      }
      return true;
    }

    current.click();
    return true;
  }

  triggerBack(): boolean {
    const items = this.getFocusableElements();
    const backBtn = items.find((el) => el.getAttribute('data-nav-back') === 'true');
    if (backBtn) {
      this.setFocusedElement(backBtn, { scroll: true });
      backBtn.click();
      return true;
    }
    if (this.callbacks.onUnhandledBack) {
      this.callbacks.onUnhandledBack();
      return true;
    }
    this.callbacks.onBack?.();
    return false;
  }

  cycleTabs(delta: -1 | 1): boolean {
    const tabGroups = Array.from(
      this.container.querySelectorAll<HTMLElement>('[data-nav-tabs="true"]')
    ).filter(group => !group.closest('[inert], [hidden], [aria-hidden="true"]'));
    if (tabGroups.length === 0) return false;

    const current = this.getFocusedElement();
    // Prefer the tab group containing focusedEl, otherwise the first visible tab group with >=2 enabled buttons
    let chosenGroup: HTMLElement | null = null;
    if (current) {
      chosenGroup = tabGroups.find((g) => g.contains(current)) ?? null;
    }

    const getGroupButtons = (group: HTMLElement): HTMLButtonElement[] =>
      Array.from(group.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')).filter(
        (btn) => !btn.hidden && btn.style.display !== 'none'
      );

    if (!chosenGroup || getGroupButtons(chosenGroup).length < 2) {
      chosenGroup =
        tabGroups.find((g) => getGroupButtons(g).length >= 2) ?? null;
    }
    if (!chosenGroup) return false;

    const buttons = getGroupButtons(chosenGroup);
    if (buttons.length < 2) return false;

    let activeIdx = buttons.findIndex(
      (b) => b.classList.contains('kk-btn-active') || b.getAttribute('aria-selected') === 'true'
    );
    if (activeIdx < 0 && current) {
      activeIdx = buttons.indexOf(current as HTMLButtonElement);
    }
    if (activeIdx < 0) activeIdx = 0;

    const nextIdx = (activeIdx + delta + buttons.length) % buttons.length;
    const nextBtn = buttons[nextIdx];
    this.setFocusedElement(nextBtn, { scroll: true });
    nextBtn.click();
    return true;
  }

  // ---------------------------------------------------------------------------
  // 2D Geometric Spatial Search
  // ---------------------------------------------------------------------------

  private findBestSpatialCandidate(
    current: HTMLElement,
    fromRect: DOMRect,
    items: HTMLElement[],
    dir: 'up' | 'down' | 'left' | 'right'
  ): HTMLElement | null {
    const fx = fromRect.left + fromRect.width * 0.5;
    const fy = fromRect.top + fromRect.height * 0.5;
    const dxDir = dir === 'right' ? 1 : dir === 'left' ? -1 : 0;
    const dyDir = dir === 'down' ? 1 : dir === 'up' ? -1 : 0;
    const isHorizontal = dxDir !== 0;

    // A narrow utility in the row below can be closer than the next big
    // mode card. Keep left/right on this row whenever a neighbour exists.
    let rowNeighbour: HTMLElement | null = null;
    let rowDistance = Infinity;
    let bestCone: HTMLElement | null = null;
    let bestConeScore = Infinity;

    let bestHemisphere: HTMLElement | null = null;
    let bestHemisphereScore = Infinity;

    for (let i = 0; i < items.length; i++) {
      const cand = items[i];
      if (cand === current) continue;

      const r = cand.getBoundingClientRect();
      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;

      const vx = cx - fx;
      const vy = cy - fy;
      const primary = vx * dxDir + vy * dyDir;
      if (primary <= 4) continue;

      const perpCenter = isHorizontal ? Math.abs(vy) : Math.abs(vx);
      const perpOverlap = isHorizontal
        ? getIntervalOverlap(fromRect.top, fromRect.bottom, r.top, r.bottom)
        : getIntervalOverlap(fromRect.left, fromRect.right, r.left, r.right);
      const perpGap = isHorizontal
        ? getIntervalGap(fromRect.top, fromRect.bottom, r.top, r.bottom)
        : getIntervalGap(fromRect.left, fromRect.right, r.left, r.right);

      let edgeDist = 0;
      if (dir === 'down') edgeDist = Math.max(0, r.top - fromRect.bottom);
      else if (dir === 'up') edgeDist = Math.max(0, fromRect.top - r.bottom);
      else if (dir === 'right') edgeDist = Math.max(0, r.left - fromRect.right);
      else edgeDist = Math.max(0, fromRect.left - r.right);

      if (isHorizontal && perpOverlap > 2 && primary < rowDistance) {
        rowNeighbour = cand;
        rowDistance = primary;
      }

      // Same-row / same-column cone check
      const inCone = perpOverlap > 2 || perpCenter <= primary * 1.45;
      if (inCone) {
        const overlapBonus = Math.min(perpOverlap, 80) * 0.25;
        const score =
          primary * 1.0 +
          edgeDist * 0.8 +
          perpGap * 3.6 +
          perpCenter * 0.65 -
          overlapBonus;
        if (score < bestConeScore) {
          bestConeScore = score;
          bestCone = cand;
        }
      }

      const hemiScore = primary + perpCenter * 2.4 + perpGap * 2.0;
      if (hemiScore < bestHemisphereScore) {
        bestHemisphereScore = hemiScore;
        bestHemisphere = cand;
      }
    }

    if (rowNeighbour) return rowNeighbour;
    if (bestCone) return bestCone;
    if (bestHemisphere) return bestHemisphere;

    // Clean wrap-around fallback
    if (isHorizontal) {
      // Check if there are multiple items on roughly the same horizontal band; if so wrap within DOM order
      const idx = items.indexOf(current);
      if (idx >= 0) {
        return items[(idx + dxDir + items.length) % items.length];
      }
    } else {
      // Wrap vertically to the opposite extreme in the closest horizontal column
      let wrapBest: HTMLElement | null = null;
      let wrapScore = Infinity;
      for (let i = 0; i < items.length; i++) {
        const cand = items[i];
        if (cand === current) continue;
        const r = cand.getBoundingClientRect();
        const cx = r.left + r.width * 0.5;
        const cy = r.top + r.height * 0.5;
        // For 'down' wrap to top (smallest cy); for 'up' wrap to bottom (largest cy)
        const extreme = dir === 'down' ? cy : -cy;
        const horizPenalty = Math.abs(cx - fx) * 1.6;
        const score = extreme + horizPenalty;
        if (score < wrapScore) {
          wrapScore = score;
          wrapBest = cand;
        }
      }
      if (wrapBest) return wrapBest;
    }

    const fallbackIdx = items.indexOf(current);
    const step = dir === 'right' || dir === 'down' ? 1 : -1;
    return items[(fallbackIdx + step + items.length) % items.length];
  }
}
