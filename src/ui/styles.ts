// ============================================================================
// KRUNKED KARTZ — NINTENDO ARCADE CHROME & RESPONSIVE STYLESHEET
// Bright sky-to-royal plates, thick ink outlines, hard drop shadows and a race
// HUD sized in "HUD pixels" so it reads from the couch on 16:9 / 16:10 screens.
// Zero external CDN / Google Font requests.
// ============================================================================

const STYLE_ELEMENT_ID = 'krunked-kartz-styles';

/**
 * One HUD pixel (`--kk-u`) for a pane of the given size:
 * clamp(minPx, min(basePx + perCqh% of height, perCqw% of width), maxPx).
 * Sublinear in height so laptops get a big jump, phones keep their tuned size.
 */
export const HUD_UNIT = { basePx: 0.55, perCqh: 0.075, perCqw: 0.1, minPx: 0.85, maxPx: 1.5 } as const;

/** Race HUD element sizes in HUD pixels. */
export const HUD_SIZES = {
  itemBox: 92,
  rankNum: 84,
  rankOrd: 34,
  speedNum: 44,
  lapVal: 46,
  timer: 26,
  minimap: 176,
  callout: 34,
  banner: 46,
  countdown: 96,
} as const;

/** The previous fixed CSS pixel sizes, kept so tests can prove the HUD really grew. */
export const HUD_LEGACY_PX = {
  itemBox: 78,
  rankNum: 46,
  speedNum: 28,
  lapVal: 20,
  timer: 17,
  minimap: 168,
} as const;

export const HUD_UNIT_CSS =
  `clamp(${HUD_UNIT.minPx}px, min(calc(${HUD_UNIT.basePx}px + ${HUD_UNIT.perCqh}cqh), ${HUD_UNIT.perCqw}cqw), ${HUD_UNIT.maxPx}px)`;

/** Mirrors the CSS clamp for a pane of `paneW` x `paneH` CSS pixels. */
export function hudUnitPx(paneW: number, paneH: number): number {
  const fluid = Math.min(HUD_UNIT.basePx + (HUD_UNIT.perCqh * paneH) / 100, (HUD_UNIT.perCqw * paneW) / 100);
  return Math.min(HUD_UNIT.maxPx, Math.max(HUD_UNIT.minPx, fluid));
}

/** Rendered CSS pixel size of a HUD element in a 1P pane of the given size. */
export function hudPx(size: keyof typeof HUD_SIZES, paneW: number, paneH: number): number {
  return HUD_SIZES[size] * hudUnitPx(paneW, paneH);
}

/** `n` HUD pixels as a CSS length. */
function u(n: number): string {
  return `calc(var(--kk-u) * ${n})`;
}

/** A hard ink outline that dilates outward (safe on gradient-clipped text). */
function inkOutline(n: number): string {
  return [
    `drop-shadow(${u(n)} 0 0 #000)`,
    `drop-shadow(${u(-n)} 0 0 #000)`,
    `drop-shadow(0 ${u(n)} 0 #000)`,
    `drop-shadow(0 ${u(-n)} 0 #000)`,
  ].join(' ');
}

const CSS_TEXT = /* css */ `
:root {
  /* Sky-to-royal arcade cabinet palette: thick ink, glossy plates, sunny picks. */
  --kk-ink: #000;
  --kk-sky: #4cc3ff;
  --kk-royal: #1f56e0;
  --kk-royal-deep: #143a9e;
  --kk-sun: #ffd60a;
  --kk-sun-deep: #ff9f0a;
  --kk-go: #ff3b30;
  --kk-bg: #0d2a8a;
  --kk-panel: linear-gradient(180deg, #3f8cff 0%, #2463ea 46%, #1b4cc9 100%);
  --kk-panel-solid: #1f56e0;
  --kk-panel-hi: linear-gradient(180deg, #5aa2ff 0%, #2f6ff0 50%, #2356d8 100%);
  --kk-border: #000;
  --kk-border-gold: var(--kk-sun);
  --kk-cyan: #3ff0ff;
  --kk-gold: #ffd60a;
  --kk-pink: #ff4fd8;
  --kk-green: #3cf07a;
  --kk-red: #ff3b30;
  --kk-orange: #ff9f0a;
  --kk-text: #ffffff;
  --kk-muted: #cfe2ff;
  --kk-font-ui: 'Kartz Circuit', monospace;
  --kk-font-mono: var(--kk-font-ui);
  --kk-gloss: inset 0 3px 0 rgba(255, 255, 255, 0.55), inset 0 -4px 0 rgba(0, 0, 0, 0.22);
  --kk-drop: 0 5px 0 #000;
  --kk-shadow: var(--kk-gloss), var(--kk-drop);
  --kk-text-ink: 0 2px 0 #000;
  /* Display lettering: a thin ink stroke scaled to the glyph (painted under the
     fill via paint-order) plus ONE hard offset drop. At <= 0.075em the stroke
     stays clean even where a browser ignores paint-order on HTML text; the old
     4-10px strokes ate letter interiors there and smeared small titles. */
  --kk-ink-stroke: max(1px, 0.075em);
  --kk-ink-drop: 0 max(1px, 0.08em) 0 #000;
  /* Era palettes: VR neon violet-cyan, Super 16-bit emerald-gold, Advance coral-amber, Ultra 64 sky-royal. */
  --kk-era-vr-a: #8b3dff;
  --kk-era-vr-b: #19e6ff;
  --kk-era-super16-a: #12b955;
  --kk-era-super16-b: #ffd23f;
  --kk-era-advance-a: #ff5a5f;
  --kk-era-advance-b: #ffb020;
  --kk-era-ultra64-a: #2f9bff;
  --kk-era-ultra64-b: #1f3fc4;
}

*,
*::before,
*::after {
  box-sizing: border-box;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  -webkit-tap-highlight-color: transparent;
}

html,
body,
#app {
  margin: 0;
  padding: 0;
  width: 100vw;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  /* clip (unlike hidden) can never be scrolled by scrollIntoView / focus, which
     used to nudge whole screens up and cut the title plates off the top. */
  overflow: clip;
  overscroll-behavior: none;
  touch-action: none;
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
  background: var(--kk-bg);
  color: var(--kk-text);
  font-family: var(--kk-font-ui);
  font-size: 14px;
  font-synthesis: style;
  line-height: 1.3;
}

#app {
  position: relative;
}

.kk-canvas-host {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  overscroll-behavior: none;
  touch-action: none;
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
  background: #050814;
  z-index: 1;
}

.kk-ui-root {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 10;
  overflow: hidden;
  overflow: clip;
}

.kk-pixel {
  image-rendering: pixelated;
  image-rendering: crisp-edges;
}

button, input, select, option, textarea, kbd, code, pre {
  font-family: var(--kk-font-ui);
  font-synthesis: style;
}
.kk-icon {
  display: inline-block;
  width: 1.15em;
  height: 1.15em;
  vertical-align: -.18em;
  flex: none;
  pointer-events: none;
}
.kk-pack-note {
  display: block;
  margin-top: 3px;
  color: var(--kk-gold);
  font-size: 11px;
}

/* Every plate shares one ink silhouette: a thick black border, a glossy top lip
   (tinted by --edge) and a hard drop shadow. */
.kk-btn, .kk-pill, .kk-pack-bar,
.kk-pack-badge, .kk-char-tile, .kk-char-detail, .kk-char-showcase,
.kk-turntable-tag, .kk-card, .kk-modal-center, .kk-opt-section,
.kk-keybind-item, .kk-podium-block, .kk-badge-burst, .kk-select, .kk-prompt-bar,
.kk-prompt-badge, .kk-glyph, .kk-controller-toast, .kk-ctrl-tester,
.kk-ctrl-device-item, .kk-ctrl-btn-chip, .kk-touchpad-arc,
.kk-drawer, .kk-drawer-stats {
  border-radius: 10px;
  border: 3px solid #000;
  box-shadow: inset 0 3px 0 var(--edge, rgba(255, 255, 255, 0.55)), 0 4px 0 #000;
}

/* Era colour pairs for pills, card headers and cup plates. */
.kk-era-vr { --era-a: var(--kk-era-vr-a); --era-b: var(--kk-era-vr-b); }
.kk-era-super16 { --era-a: var(--kk-era-super16-a); --era-b: var(--kk-era-super16-b); }
.kk-era-advance { --era-a: var(--kk-era-advance-a); --era-b: var(--kk-era-advance-b); }
.kk-era-ultra64 { --era-a: var(--kk-era-ultra64-a); --era-b: var(--kk-era-ultra64-b); }

/* ================= BUTTONS & CONTROLS ================= */

.kk-btn {
  position: relative;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 10px 18px;
  background: linear-gradient(180deg, #ffffff 0%, #eaf3ff 52%, #c9defd 100%);
  color: #12308f;
  font-family: var(--kk-font-ui);
  font-style: italic;
  font-weight: 900;
  font-size: 14px;
  line-height: 1.1;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  cursor: pointer;
  pointer-events: auto;
  transition: transform 0.14s cubic-bezier(0.3, 1.6, 0.5, 1), background 0.12s ease, color 0.12s ease;
  --edge: #ffffff;
}

.kk-btn::before {
  content: '';
  position: absolute;
  top: 0;
  left: -75%;
  width: 48%;
  height: 100%;
  background: linear-gradient(110deg, rgba(255, 255, 255, 0) 0%, rgba(255, 255, 255, 0.7) 48%, rgba(255, 255, 255, 0) 100%);
  transform: skewX(-24deg);
  pointer-events: none;
  opacity: 0;
}

.kk-btn:hover:not(:disabled)::before,
.kk-btn.kk-gp-focus:not(:disabled)::before,
.kk-btn.is-gp-focus:not(:disabled)::before {
  opacity: 1;
  animation: kk-sheen-sweep 0.58s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

:where(.kk-drawer) .kk-btn:hover:not(:disabled),
:where(.kk-drawer) .kk-btn:focus-visible:not(:disabled) {
  --edge: #fffbe0;
  background: linear-gradient(180deg, #fff7b8 0%, #ffe14a 46%, #ffc300 100%);
  color: #000;
  transform: translateY(-2px) scale(1.04);
  animation: kk-nin-pop 0.28s cubic-bezier(0.3, 1.6, 0.5, 1);
}

:where(.kk-drawer) .kk-btn:focus-visible:not(:disabled) {
  outline: 3px solid #fff;
  outline-offset: 2px;
}

.kk-btn:active:not(:disabled) {
  box-shadow: inset 0 3px 0 var(--edge), 0 1px 0 #000;
  transform: translateY(3px);
  transition-duration: 0.05s;
}

.kk-btn:disabled {
  opacity: 0.5;
  filter: grayscale(0.5);
  cursor: not-allowed;
}

.kk-btn .kk-icon {
  filter: drop-shadow(0 1px 0 rgba(0, 0, 0, 0.35));
}

/* GO plate: the one glossy red action on each screen (RACE!, START, NEXT). */
:where(.kk-drawer) .kk-btn-primary {
  --edge: #ffc7bd;
  background: linear-gradient(180deg, #ff8f7f 0%, #ff3b30 48%, #d4150c 100%);
  color: #fff;
  text-shadow: 0 2px 0 #000;
}

:where(.kk-drawer) .kk-btn-primary:hover:not(:disabled),
:where(.kk-drawer) .kk-btn-primary:focus-visible:not(:disabled) {
  --edge: #ffe1db;
  background: linear-gradient(180deg, #ffb3a6 0%, #ff5a40 46%, #e8261a 100%);
  color: #fff;
}

:where(.kk-drawer) .kk-btn-cyan {
  --edge: #d6f7ff;
  background: linear-gradient(180deg, #9df0ff 0%, #2fc8ff 50%, #0a8ee0 100%);
  color: #000;
}

:where(.kk-drawer) .kk-btn-cyan:hover:not(:disabled),
:where(.kk-drawer) .kk-btn-cyan:focus-visible:not(:disabled) {
  background: linear-gradient(180deg, #d0f8ff 0%, #5ad8ff 50%, #16a0ee 100%);
  color: #000;
}

:where(.kk-drawer) .kk-btn-danger {
  --edge: #ffc0bb;
  background: linear-gradient(180deg, #ff7d72 0%, #e0261b 50%, #a3110a 100%);
  color: #fff;
  text-shadow: 0 2px 0 #000;
}

:where(.kk-drawer) .kk-btn-danger:hover:not(:disabled) {
  background: linear-gradient(180deg, #ffa198 0%, #f23a2e 50%, #b8150c 100%);
  color: #fff;
}

.kk-btn-sm {
  padding: 6px 12px;
  font-size: 12px;
  border-radius: 8px;
}

/* Selected tab / chosen option: sunny yellow with ink lettering. */
:where(.kk-drawer) .kk-btn-active {
  --edge: #fffbe0 !important;
  background: linear-gradient(180deg, #fff7b8 0%, #ffd60a 52%, #ffab00 100%) !important;
  color: #000 !important;
  text-shadow: none !important;
}

.kk-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  font-family: var(--kk-font-ui);
  font-style: italic;
  font-size: 11px;
  font-weight: 900;
  line-height: 1.1;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  white-space: nowrap;
  flex-shrink: 0;
  border-radius: 8px;
  border-width: 2px;
  box-shadow: inset 0 2px 0 var(--edge), 0 3px 0 #000;
  background: linear-gradient(180deg, #ffffff, #dceaff);
  color: #12308f;
  --edge: rgba(255, 255, 255, 0.9);
}

.kk-pill-vr,
.kk-pill-super16,
.kk-pill-advance,
.kk-pill-ultra64 {
  color: #fff;
  text-shadow: 0 1px 0 #000;
  --edge: rgba(255, 255, 255, 0.55);
}

.kk-pill-vr { background: linear-gradient(135deg, var(--kk-era-vr-a) 0%, #c050ff 55%, var(--kk-era-vr-b) 100%); }
.kk-pill-super16 { background: linear-gradient(135deg, var(--kk-era-super16-a) 0%, #7fd63a 55%, var(--kk-era-super16-b) 100%); }
.kk-pill-advance { background: linear-gradient(135deg, var(--kk-era-advance-a) 0%, #ff8540 55%, var(--kk-era-advance-b) 100%); }
.kk-pill-ultra64 { background: linear-gradient(135deg, var(--kk-era-ultra64-a) 0%, #2d72f0 55%, var(--kk-era-ultra64-b) 100%); }

.kk-medal-master { color: #fff; text-shadow: 0 1px 0 #000; --edge: #ffd6fb; background: linear-gradient(135deg, #ff4fd8, #8b3dff 50%, #19e6ff); }
.kk-medal-gold { color: #000; --edge: #fffbe0; background: linear-gradient(180deg, #fff4a0, #ffd60a 50%, #ff9f0a); }
.kk-medal-silver { color: #000; --edge: #ffffff; background: linear-gradient(180deg, #ffffff, #d4deec 50%, #8e9fbd); }
.kk-medal-bronze { color: #000; --edge: #ffe2c4; background: linear-gradient(180deg, #ffd0a8, #e88a42 50%, #a8521c); }
.kk-medal-none { color: #12308f; --edge: rgba(255, 255, 255, 0.9); background: linear-gradient(180deg, #ffffff, #c9d8f2); opacity: 0.85; }

@keyframes kk-nin-pop {
  0% { transform: translateY(0) scale(1); }
  55% { transform: translateY(-3px) scale(1.09); }
  100% { transform: translateY(-2px) scale(1.04); }
}

/* ================= HUD SYSTEM (1P - 4P SPLIT-SCREEN) ================= */

.kk-hud-root {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 12;
  display: none;
}

.kk-hud-root.is-visible {
  display: block;
}

.kk-hud-grid {
  position: absolute;
  inset: 0;
  display: grid;
  width: 100%;
  height: 100%;
}

.kk-hud-grid.players-1 {
  grid-template-columns: 1fr;
  grid-template-rows: 1fr;
}

.kk-hud-grid.players-2 {
  grid-template-columns: 1fr;
  grid-template-rows: 1fr 1fr;
}

.kk-hud-grid.players-3,
.kk-hud-grid.players-4 {
  grid-template-columns: 1fr 1fr;
  grid-template-rows: 1fr 1fr;
}

.kk-hud-pane {
  position: relative;
  overflow: hidden;
  pointer-events: none;
}

.kk-hud-pane.is-hit-shake {
  animation: kk-pane-hit-shake 0.24s cubic-bezier(0.36, 0.07, 0.19, 0.97);
}

/* ---- Screen-Space Racing Juice Layers (z-index 1..3, pointer-events: none) ---- */
.kk-speedlines {
  position: absolute;
  inset: -4%;
  pointer-events: none;
  z-index: 1;
  opacity: 0;
  color: #00e5ff;
  --kk-sl-accent: #b8fbff;
  --kk-sl-alpha: 0;
  transition: opacity 0.12s ease-out;
  will-change: opacity;
}

.kk-speedlines.is-active {
  opacity: var(--kk-sl-alpha, 0);
}

.kk-speedlines.sl-tier-1 {
  color: #00e5ff;
  --kk-sl-accent: #b8fbff;
}

.kk-speedlines.sl-tier-2 {
  color: #38ff7a;
  --kk-sl-accent: #ffe055;
}

.kk-speedlines.sl-tier-3 {
  color: #ff9c24;
  --kk-sl-accent: #ff2bd6;
}

.is-nitro-active .kk-speedlines.sl-tier-3 {
  color: var(--kk-cyan);
}

.kk-speedlines.sl-golden {
  color: #ffd43b;
  --kk-sl-accent: #ff2bd6;
}

.kk-speedlines-svg {
  width: 100%;
  height: 100%;
  display: block;
}

.kk-sl-ring {
  transform-origin: 500px 500px;
}

.kk-speedlines.is-active .kk-sl-ring-a {
  animation: kk-sl-pulse-a 0.16s linear infinite alternate;
}

.kk-speedlines.is-active .kk-sl-ring-b {
  animation: kk-sl-pulse-b 0.21s linear infinite alternate;
}

.kk-speedlines.sl-golden.is-active .kk-sl-ring-a {
  animation: kk-sl-pulse-a 0.12s linear infinite alternate, kk-sl-hue 1.1s linear infinite;
}

.kk-speedlines.sl-golden.is-active .kk-sl-ring-b {
  animation: kk-sl-pulse-b 0.15s linear infinite alternate, kk-sl-hue 1.1s linear infinite reverse;
}

/* Reactive Screen-Edge Vignette (Golden Overdrive, Final Lap Adrenaline, Boost Glow) */
.kk-pane-vignette {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 2;
  opacity: 0;
  transition: opacity 0.18s ease-out;
}

.kk-pane-vignette.is-boost-edge {
  opacity: 1;
  box-shadow: inset 0 0 64px rgba(0, 229, 255, 0.34), inset 0 0 18px rgba(0, 229, 255, 0.28);
}

.kk-pane-vignette.is-boost-edge.is-boost-t2 {
  box-shadow: inset 0 0 74px rgba(56, 255, 122, 0.4), inset 0 0 22px rgba(255, 212, 59, 0.34);
}

.kk-pane-vignette.is-boost-edge.is-boost-t3 {
  box-shadow: inset 0 0 84px rgba(255, 140, 36, 0.48), inset 0 0 26px rgba(255, 43, 214, 0.38);
}

.kk-pane-vignette.is-final-lap-edge {
  opacity: 1;
  box-shadow: inset 0 0 72px rgba(255, 43, 214, 0.34), inset 0 0 22px rgba(255, 59, 92, 0.42);
  animation: kk-final-lap-pulse 1.05s ease-in-out infinite alternate;
}

.kk-pane-vignette.is-golden-overdrive {
  opacity: 1;
  border: 3px solid rgba(255, 226, 77, 0.85);
  box-shadow:
    inset 0 0 88px rgba(255, 212, 59, 0.56),
    inset 0 0 30px rgba(255, 43, 214, 0.34),
    inset 0 0 12px rgba(255, 255, 255, 0.65);
  animation: kk-golden-border-shimmer 0.65s linear infinite alternate;
}

.kk-pane-vignette.is-golden-overdrive.is-golden-warn {
  animation: kk-golden-border-warn 0.22s linear infinite alternate;
}

/* One-Shot Impact & Boost Ignition Edge Flash */
.kk-pane-flash {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 3;
  opacity: 0;
}

.kk-pane-flash.flash-boost-cyan {
  background: radial-gradient(circle at 50% 50%, rgba(0, 229, 255, 0) 48%, rgba(0, 229, 255, 0.48) 100%);
  box-shadow: inset 0 0 42px rgba(0, 229, 255, 0.82);
  animation: kk-edge-flash 0.36s ease-out forwards;
}

.kk-pane-flash.flash-boost-emerald {
  background: radial-gradient(circle at 50% 50%, rgba(56, 255, 122, 0) 46%, rgba(56, 255, 122, 0.52) 100%);
  box-shadow: inset 0 0 46px rgba(255, 212, 59, 0.85);
  animation: kk-edge-flash 0.4s ease-out forwards;
}

.kk-pane-flash.flash-boost-gold {
  background: radial-gradient(circle at 50% 50%, rgba(255, 212, 59, 0) 42%, rgba(255, 174, 24, 0.6) 100%);
  box-shadow: inset 0 0 56px rgba(255, 226, 77, 0.94);
  animation: kk-edge-flash 0.46s ease-out forwards;
}

.is-nitro-active .kk-pane-flash.flash-boost-gold,
.is-nitro-active .kk-pane-vignette.is-boost-t3 {
  background: radial-gradient(ellipse, transparent 52%, #00e5ff70);
  box-shadow: inset 0 0 42px #ff2bd69e;
}

.kk-pane-flash.flash-hit {
  background: radial-gradient(circle at 50% 50%, rgba(255, 32, 68, 0.04) 40%, rgba(255, 24, 62, 0.72) 100%);
  box-shadow: inset 0 0 64px rgba(255, 40, 76, 0.96);
  animation: kk-hit-flash 0.42s ease-out forwards;
}

/* ---- Nintendo-scale HUD unit ----
   --kk-u is one "HUD pixel": it grows with the pane's height (sublinear, capped) so a
   1080p screen gets a ~125 px item box and ~2x the old rank numerals, phones keep the
   tuned compact layout, and every split-screen pane scales on its own. */
.kk-hud-root {
  container-type: size;
  --kk-u: ${HUD_UNIT_CSS};
  /* Ultrawide: keep the corners inside a centred 16:9 field of view. */
  --kk-hud-x: max(${u(14)}, calc((100cqw - 177.78cqh) / 2 + ${u(14)}));
}

.kk-hud-pane {
  container-type: size;
}

/* Pooled Floating Arcade Action Callouts — tilted pop banners under the mirror. */
.kk-callout-anchor {
  position: absolute;
  top: 21%;
  left: 50%;
  transform: translateX(-50%);
  width: min(${u(640)}, 92%);
  height: ${u(84)};
  pointer-events: none;
  z-index: 6;
  display: flex;
  align-items: center;
  justify-content: center;
}

.kk-hud-grid:not(.players-1) .kk-callout-anchor {
  top: 22%;
  transform: translateX(-50%) scale(0.86);
  transform-origin: top center;
}

.kk-callout {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%) rotate(-5deg) scale(0.4);
  opacity: 0;
  padding: ${u(6)} ${u(26)} ${u(8)};
  font: italic 900 ${u(HUD_SIZES.callout)}/1 var(--kk-font-ui);
  letter-spacing: 0.04em;
  text-transform: uppercase;
  white-space: nowrap;
  color: #fff;
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
  text-shadow: 0 ${u(4)} 0 #000;
  background: linear-gradient(180deg, #7ff4ff 0%, #19c8ff 48%, #0a7fe0 100%);
  border: ${u(4)} solid #000;
  border-radius: ${u(12)};
  box-shadow: inset 0 ${u(4)} 0 rgba(255, 255, 255, 0.7), inset 0 -${u(5)} 0 rgba(0, 0, 0, 0.25), 0 ${u(6)} 0 #000;
  pointer-events: none;
  will-change: transform, opacity;
}

.kk-callout.is-pop {
  animation: kk-callout-pop 1.2s cubic-bezier(0.2, 0.9, 0.3, 1) forwards;
}

.kk-callout.tone-cyan {
  background: linear-gradient(180deg, #8ef6ff 0%, #23d2ff 46%, #0a82e8 100%);
}

.kk-callout.tone-emerald {
  background: linear-gradient(180deg, #b6ffc6 0%, #3be86f 46%, #0fa443 100%);
}

.kk-callout.tone-gold {
  color: #fff8c2;
  background: linear-gradient(180deg, #fff3a0 0%, #ffcc00 44%, #ff8a00 100%);
}

.kk-callout.tone-gold-green {
  background: linear-gradient(115deg, #3be86f 0%, #b9f23a 46%, #ffd60a 100%);
}

.kk-callout.tone-orange {
  background: linear-gradient(180deg, #ffd29a 0%, #ff9a1f 46%, #f05a00 100%);
}

.kk-callout.tone-magenta {
  background: linear-gradient(180deg, #ffb8f1 0%, #ff4fd8 46%, #b5129b 100%);
}

.kk-callout.tone-red {
  background: linear-gradient(180deg, #ffaaa2 0%, #ff3b30 46%, #b8100a 100%);
}

.kk-hud-grid.players-2 .kk-hud-pane:first-child {
  border-bottom: 4px solid #000;
  box-shadow: 0 2px 0 var(--kk-sun);
}

.kk-hud-grid.players-3 .kk-hud-pane,
.kk-hud-grid.players-4 .kk-hud-pane {
  border: 2px solid #000;
}

.kk-hud-player-tag {
  position: absolute;
  top: ${u(8)};
  left: 50%;
  transform: translateX(-50%) skewX(-10deg);
  padding: ${u(3)} ${u(14)};
  background: linear-gradient(180deg, #fff6a8, #ffd60a 50%, #ffab00);
  border: ${u(3)} solid #000;
  border-radius: ${u(6)};
  box-shadow: 0 ${u(3)} 0 #000;
  font: italic 900 ${u(18)}/1 var(--kk-font-ui);
  letter-spacing: 0.06em;
  color: #000;
  display: none;
  z-index: 5;
}

.kk-hud-grid:not(.players-1) .kk-hud-player-tag {
  display: inline-flex;
}

/* Top-Left: Roulette Item Box */
.kk-hud-tl {
  position: absolute;
  top: ${u(16)};
  left: ${u(16)};
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: ${u(6)};
  z-index: 5;
}

.kk-hud-grid.players-1 .kk-hud-tl {
  left: var(--kk-hud-x);
}

.kk-hud-grid:not(.players-1) .kk-hud-tl {
  top: 8px;
  left: 8px;
  transform: scale(0.82);
  transform-origin: top left;
}

.kk-item-box-wrap {
  position: relative;
  width: ${u(HUD_SIZES.itemBox)};
  height: ${u(HUD_SIZES.itemBox)};
  transform: rotate(-4deg);
}

/* The roulette ring: a sunny gold frame that becomes a spinning rainbow while rolling. */
.kk-item-box-wrap::before {
  content: '';
  position: absolute;
  inset: -${u(7)};
  border-radius: ${u(24)};
  background: conic-gradient(from 0deg, #ffd60a, #ff9f0a, #ffd60a, #fff6a8, #ffd60a);
  border: ${u(4)} solid #000;
  box-shadow: 0 ${u(6)} 0 #000;
}

.kk-item-box-wrap.is-spinning::before {
  background: conic-gradient(from var(--kk-roll, 0deg), #ff3b30, #ff9f0a, #ffd60a, #3cf07a, #3ff0ff, #2f6ff0, #b04dff, #ff3b30);
  animation: kk-roulette-ring 0.5s linear infinite;
  box-shadow: 0 ${u(6)} 0 #000, 0 0 ${u(22)} rgba(255, 214, 10, 0.85);
}

.kk-item-box {
  position: relative;
  width: 100%;
  height: 100%;
  background:
    radial-gradient(circle at 50% 38%, rgba(255, 255, 255, 0.95) 0%, rgba(190, 228, 255, 0.92) 42%, rgba(70, 140, 255, 0.92) 100%);
  border: ${u(4)} solid #000;
  border-radius: ${u(18)};
  box-shadow: inset 0 ${u(5)} 0 rgba(255, 255, 255, 0.9), inset 0 -${u(6)} 0 rgba(0, 40, 140, 0.35);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.kk-item-reel-sheen {
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0;
  background: repeating-linear-gradient(
    180deg,
    rgba(255, 255, 255, 0) 0px,
    rgba(255, 255, 255, 0) 6px,
    rgba(255, 232, 110, 0.32) 9px,
    rgba(63, 240, 255, 0.24) 12px
  );
  background-size: 100% 36px;
}

.kk-item-ring-burst {
  position: absolute;
  inset: -${u(10)};
  border-radius: ${u(26)};
  border: ${u(5)} solid #fff;
  box-shadow: 0 0 ${u(26)} rgba(255, 214, 10, 0.95), inset 0 0 ${u(14)} rgba(255, 214, 10, 0.7);
  pointer-events: none;
  opacity: 0;
  transform: scale(0.82);
  z-index: 2;
}

.kk-item-box.is-spinning {
  animation: kk-pulse-spin 0.14s infinite alternate;
}

.kk-item-box.is-spinning .kk-item-reel-sheen {
  opacity: 1;
  animation: kk-reel-scroll 0.22s linear infinite;
}

.kk-item-box.is-spinning .kk-item-canvas {
  animation: kk-reel-blur-bob 0.12s linear infinite;
}

.kk-item-box.is-lock-pop {
  animation: kk-item-lock-pop 0.42s cubic-bezier(0.18, 0.92, 0.28, 1);
}

.kk-item-box-wrap.is-lock-pop .kk-item-ring-burst {
  animation: kk-item-ring-expand 0.48s cubic-bezier(0.16, 0.9, 0.26, 1) forwards;
}

.kk-item-box.is-fire-recoil {
  animation: kk-item-recoil 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}

.kk-item-box.is-golden {
  background: radial-gradient(circle at 50% 38%, #fffbe0 0%, #ffe45c 45%, #ff9f0a 100%);
}

.kk-item-box.is-shield {
  box-shadow: inset 0 0 0 ${u(4)} #3cf07a, inset 0 ${u(5)} 0 rgba(255, 255, 255, 0.9);
}

.is-mega-nitro .kk-item-box {
  background: linear-gradient(135deg, #22e6ff 0%, #2a3bd8 48%, #ff4fd8 100%);
  color: #efffff;
}

.is-mega-nitro.kk-item-box-wrap::before {
  background: conic-gradient(from 0deg, #3ff0ff, #ff4fd8, #3ff0ff, #ff4fd8, #3ff0ff);
}

.is-mega-nitro .kk-item-ring-burst {
  border-color: var(--kk-cyan);
  box-shadow: 0 0 ${u(22)} var(--kk-pink), inset 0 0 ${u(12)} var(--kk-cyan);
}

.kk-item-canvas {
  position: relative;
  z-index: 1;
  width: ${u(70)};
  height: ${u(70)};
  image-rendering: pixelated;
  display: block;
  filter: drop-shadow(0 ${u(3)} 0 rgba(0, 0, 0, 0.55));
}

.kk-item-empty {
  position: relative;
  z-index: 1;
  font: italic 900 ${u(58)}/1 var(--kk-font-ui);
  color: #fff;
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
  text-shadow: 0 ${u(4)} 0 #000;
}

/* Loud item banner, e.g. MEGA NITRO, hanging off the box on a slanted gold plate. */
.kk-item-name {
  position: relative;
  z-index: 0;
  margin: ${u(4)} 0 0 ${u(6)};
  padding: ${u(5)} ${u(16)} ${u(6)};
  font: italic 900 ${u(20)}/1 var(--kk-font-ui);
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #000;
  white-space: nowrap;
}

.kk-item-name::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  transform: skewX(-14deg);
  background: linear-gradient(180deg, #fff9c4 0%, #ffd60a 52%, #ffa800 100%);
  border: ${u(3)} solid #000;
  border-radius: ${u(6)};
  box-shadow: inset 0 ${u(3)} 0 rgba(255, 255, 255, 0.85), 0 ${u(4)} 0 #000;
}

.is-mega-nitro + .kk-item-name {
  color: #fff;
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
}

.is-mega-nitro + .kk-item-name::before {
  background: linear-gradient(100deg, #22e6ff 0%, #6a4dff 50%, #ff4fd8 100%);
}

.kk-item-badges {
  display: flex;
  gap: ${u(6)};
  flex-wrap: wrap;
}

.kk-badge-trail,
.kk-badge-rear {
  padding: ${u(3)} ${u(10)};
  border: ${u(3)} solid #000;
  border-radius: ${u(6)};
  box-shadow: inset 0 ${u(2)} 0 rgba(255, 255, 255, 0.6), 0 ${u(3)} 0 #000;
  font: italic 900 ${u(14)}/1 var(--kk-font-ui);
  letter-spacing: 0.06em;
}

.kk-badge-trail {
  background: linear-gradient(180deg, #ffa3ee, #ff4fd8);
  color: #fff;
  text-shadow: 0 ${u(2)} 0 #000;
}

.kk-badge-rear {
  background: linear-gradient(180deg, #ffd29a, #ff9f0a);
  color: #000;
}

.kk-item-subbar {
  width: ${u(HUD_SIZES.itemBox)};
  height: ${u(12)};
  border-radius: ${u(6)};
  background: #000;
  border: ${u(3)} solid #000;
  box-shadow: 0 ${u(3)} 0 #000;
  overflow: hidden;
  display: none;
}

.kk-item-subbar-fill {
  height: 100%;
  width: 0%;
  border-radius: ${u(3)};
  background: linear-gradient(90deg, #ff3b30, #ffd60a);
}

.kk-orbit-pips {
  display: none;
  gap: ${u(6)};
}

.kk-orbit-pip {
  width: ${u(18)};
  height: ${u(18)};
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #d6ffe0, #3cf07a 55%, #0e9a42);
  border: ${u(3)} solid #000;
  box-shadow: 0 ${u(2)} 0 #000;
}

/* Rear-View Mirror bezel: drawn around (never over) the renderer's exact inset,
   hanging from a stem at the top edge. */
.kk-mirror-frame {
  position: absolute;
  top: 2.5%;
  left: 38%;
  width: 24%;
  height: 13%;
  pointer-events: none;
  display: none;
  z-index: 5;
  /* Crisp Nintendo bezel: ink hairline, white rim with a sky inner lip, ink
     outer line and one short hard drop. Everything sits outside the glass. */
  border-radius: ${u(6)};
  box-shadow:
    0 0 0 ${u(2)} #000,
    0 0 0 ${u(4)} #8fd3ff,
    0 0 0 ${u(8)} #ffffff,
    0 0 0 ${u(11)} #000,
    0 ${u(5)} 0 ${u(11)} #000;
}

/* Glass glare along the top edge. */
.kk-mirror-frame::after {
  content: '';
  position: absolute;
  inset: 0 0 62% 0;
  border-radius: ${u(6)} ${u(6)} 0 0;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.16), rgba(255, 255, 255, 0));
}

.kk-mirror-frame::before {
  content: '';
  position: absolute;
  left: 50%;
  bottom: calc(100% + ${u(11)});
  width: ${u(22)};
  height: ${u(30)};
  transform: translateX(-50%);
  background: linear-gradient(90deg, #b9c9e6, #ffffff 45%, #b9c9e6);
  border: ${u(3)} solid #000;
  border-bottom: 0;
  border-radius: ${u(3)} ${u(3)} 0 0;
}

/* Top-Center: Countdown, Banners, Wrong-Way. The mirror and its bezel end near
   18% of the pane, the battle kart's 3D balloons float at ~10-25% and the
   driver's head starts near 40%: the digits live in the clear 27-38% slot.
   Battle / mission status docks top-left instead of stacking here. */
.kk-hud-tc {
  position: absolute;
  top: 25.5%;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: ${u(10)};
  width: min(${u(680)}, 90%);
  text-align: center;
  z-index: 5;
}

.kk-hud-grid:not(.players-1) .kk-hud-tc {
  top: 26px;
  transform: translateX(-50%) scale(0.84);
  transform-origin: top center;
}

.kk-countdown {
  position: relative;
  font: italic 900 ${u(HUD_SIZES.countdown)}/1 var(--kk-font-ui);
  letter-spacing: 0.02em;
  color: var(--kk-gold);
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
  text-shadow: 0 ${u(9)} 0 #000;
  display: none;
  animation: kk-countdown-slam 0.34s cubic-bezier(0.16, 0.92, 0.28, 1.15);
}

.kk-countdown.cd-3 { color: #ff4d3d; }
.kk-countdown.cd-2 { color: #ffb21f; }
.kk-countdown.cd-1 { color: #ffe14a; }

.kk-countdown.is-go {
  color: #3cf07a;
  animation: kk-countdown-go-burst 0.52s cubic-bezier(0.16, 0.95, 0.28, 1.18);
}

.kk-countdown.is-go::after {
  content: '';
  position: absolute;
  left: 50%;
  top: 50%;
  width: ${u(150)};
  height: ${u(150)};
  border-radius: 50%;
  border: ${u(8)} solid #3cf07a;
  box-shadow: 0 0 0 ${u(4)} #000, 0 0 ${u(30)} rgba(60, 240, 122, 0.95);
  pointer-events: none;
  animation: kk-go-ring-expand 0.62s cubic-bezier(0.14, 0.88, 0.26, 1) forwards;
}

/* START BOOST REV: one compact row, low and centred under the kart, just above
   the control-hint bar, so it is vertically separated from the countdown and
   never lands on the driver, the mirror or the battle balloons. Centred with
   margins (not a transform) because the over-rev shake animates transform. */
.kk-rev-meter {
  position: absolute;
  left: 0;
  right: 0;
  bottom: ${u(58)};
  width: max-content;
  margin: 0 auto;
  padding: ${u(5)} ${u(12)};
  white-space: nowrap;
  background: var(--kk-panel);
  border: ${u(3)} solid #000;
  border-radius: ${u(10)};
  box-shadow: var(--kk-gloss), 0 ${u(4)} 0 #000;
  display: none;
  z-index: 6;
}

.kk-hud-grid:not(.players-1) .kk-rev-meter {
  bottom: 12px;
}

.kk-rev-meter.is-overrev {
  animation: kk-drift-vibe 0.1s linear infinite;
}

.kk-rev-label {
  display: inline-block;
  vertical-align: middle;
  margin-right: ${u(10)};
  font: italic 900 ${u(16)}/1 var(--kk-font-ui);
  letter-spacing: 0.06em;
  color: #fff;
  text-shadow: 0 ${u(2)} 0 #000;
}

.kk-rev-meter > .kk-rev-track {
  display: inline-block;
  vertical-align: middle;
  width: ${u(170)};
}

.kk-rev-meter.is-sweet .kk-rev-label { color: #b9ffcb; }
.kk-rev-meter.is-overrev .kk-rev-label { color: #ffb3ab; }

.kk-rev-track {
  position: relative;
  height: ${u(16)};
  border-radius: ${u(8)};
  background: #000;
  border: ${u(3)} solid #000;
  overflow: hidden;
}

.kk-rev-sweet {
  position: absolute;
  left: 42%;
  width: 37%;
  top: 0;
  bottom: 0;
  background: rgba(60, 240, 122, 0.4);
  box-shadow: inset 2px 0 0 #3cf07a, inset -2px 0 0 #3cf07a;
}

.kk-rev-meter.is-sweet .kk-rev-sweet {
  background: rgba(60, 240, 122, 0.7);
}

.kk-rev-fill {
  height: 100%;
  width: 0%;
  border-radius: ${u(5)};
  background: linear-gradient(90deg, #3ff0ff, #3cf07a, #ffd60a, #ff3b30);
}

.kk-wrong-way {
  padding: ${u(8)} ${u(26)};
  background: linear-gradient(180deg, #ff8a80, #ff3b30 50%, #c8140c);
  border: ${u(4)} solid #000;
  border-radius: ${u(10)};
  box-shadow: inset 0 ${u(3)} 0 rgba(255, 255, 255, 0.6), 0 ${u(5)} 0 #000;
  transform: skewX(-10deg);
  color: #fff;
  font: italic 900 ${u(34)}/1 var(--kk-font-ui);
  letter-spacing: 0.06em;
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
  display: none;
  animation: kk-flash 0.35s infinite alternate;
}

/* LAP 2 / 3, FINAL LAP!, FINISH! */
.kk-banner {
  padding: ${u(8)} ${u(34)} ${u(10)};
  background: linear-gradient(180deg, #7ab8ff 0%, #2f6ff0 48%, #1b47c4 100%);
  border: ${u(4)} solid #000;
  border-radius: ${u(12)};
  box-shadow: inset 0 ${u(4)} 0 rgba(255, 255, 255, 0.6), 0 ${u(6)} 0 #000;
  transform: rotate(-3deg);
  color: #fff;
  font: italic 900 ${u(HUD_SIZES.banner)}/1 var(--kk-font-ui);
  letter-spacing: 0.04em;
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
  text-shadow: 0 ${u(4)} 0 #000;
  display: none;
  will-change: transform, opacity;
}

.kk-banner.is-flash {
  animation: kk-banner-flash 1.2s cubic-bezier(0.18, 0.92, 0.28, 1) forwards;
}

.kk-banner.is-final {
  color: #ffe14a;
  background: linear-gradient(180deg, #ff9ae6 0%, #ff3b8e 46%, #c8104e 100%);
}

/* LOCK-ON! / INCOMING! hazard plate */
.kk-threat-alert {
  position: absolute;
  bottom: ${u(60)};
  left: 50%;
  transform: translateX(-50%) rotate(-3deg);
  display: none;
  align-items: center;
  gap: ${u(10)};
  padding: ${u(6)} ${u(18)};
  background:
    repeating-linear-gradient(135deg, rgba(0, 0, 0, 0.22) 0 ${u(10)}, transparent ${u(10)} ${u(20)}),
    linear-gradient(180deg, #ff8a80, #ff3b30 50%, #b80f08);
  border: ${u(4)} solid #000;
  border-radius: ${u(12)};
  box-shadow: inset 0 ${u(3)} 0 rgba(255, 255, 255, 0.55), 0 ${u(5)} 0 #000;
  pointer-events: none;
  z-index: 12;
  animation: kk-threat-pulse 0.36s ease-in-out infinite alternate;
}

.kk-threat-alert.is-urgent {
  background:
    repeating-linear-gradient(135deg, rgba(0, 0, 0, 0.3) 0 ${u(10)}, transparent ${u(10)} ${u(20)}),
    linear-gradient(180deg, #fff6a8, #ffd60a 50%, #ff9f0a);
  animation: kk-threat-pulse-urgent 0.16s ease-in-out infinite alternate;
}

.kk-hud-grid:not(.players-1) .kk-threat-alert {
  bottom: 16px;
  transform: translateX(-50%) scale(0.8);
  transform-origin: bottom center;
}

.kk-threat-chev {
  display: inline-flex;
  font-size: ${u(22)};
  color: #fff;
  filter: drop-shadow(0 ${u(2)} 0 #000);
}

.kk-threat-canvas {
  width: ${u(44)};
  height: ${u(44)};
  border-radius: ${u(8)};
  background: #fff;
  border: ${u(3)} solid #000;
  image-rendering: pixelated;
  display: block;
}

.kk-threat-meta {
  display: flex;
  flex-direction: column;
  align-items: center;
  line-height: 1;
  gap: ${u(2)};
}

.kk-threat-label {
  font: italic 900 ${u(26)}/1 var(--kk-font-ui);
  letter-spacing: 0.04em;
  color: #fff;
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
}

.kk-threat-dist {
  font: 900 ${u(16)}/1 var(--kk-font-mono);
  color: #fff;
  text-shadow: 0 ${u(2)} 0 #000;
}

/* Auto-Fading Bottom-Center Control Hint */
.kk-hud-control-hint {
  position: absolute;
  bottom: ${u(14)};
  left: 50%;
  transform: translateX(-50%);
  display: none;
  align-items: center;
  gap: ${u(10)};
  padding: ${u(5)} ${u(12)};
  background: rgba(8, 20, 66, 0.78);
  border: 2px solid #000;
  border-radius: ${u(10)};
  font: 800 ${u(13)}/1.2 var(--kk-font-ui);
  color: #fff;
  white-space: nowrap;
  pointer-events: none;
  z-index: 13;
  opacity: 1;
  transition: opacity 0.55s ease, transform 0.55s ease;
}

.kk-hud-control-hint.is-faded {
  opacity: 0;
  transform: translate(-50%, 10px);
}

/* Below ~1680 px the full bar would run into the speed plate: keep the race
   essentials (Drift, Look Back, Item, Cam) and drop the self-evident extras. */
@container (max-width: 1679px) {
  .kk-hud-control-hint .kk-hint-extra { display: none; }
}

/* Mode Status Strip (Battle balloons + ALIVE, Relic / Glove meters, Mission
   goals), docked in the top-left column under the item box. */
.kk-mode-hud {
  display: none;
  align-items: center;
  gap: ${u(10)};
  margin-top: ${u(8)};
  padding: ${u(6)} ${u(12)};
  background: var(--kk-panel);
  border: ${u(3)} solid #000;
  border-radius: ${u(10)};
  box-shadow: var(--kk-gloss), 0 ${u(4)} 0 #000;
  font-size: ${u(16)};
  color: #fff;
  text-shadow: 0 ${u(2)} 0 #000;
}

.kk-mode-hud.is-visible {
  display: inline-flex;
}

.kk-alive-count {
  font: italic 900 ${u(16)}/1 var(--kk-font-ui);
  letter-spacing: 0.04em;
  white-space: nowrap;
  color: var(--kk-sun);
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
}

.kk-battle-balloons {
  display: flex;
  gap: ${u(8)};
  align-items: center;
}

.kk-balloon {
  width: ${u(24)};
  height: ${u(29)};
  border-radius: 50% 50% 45% 45%;
  background: radial-gradient(circle at 35% 30%, #ffd0da, #ff2855 58%, #a10b2c);
  border: ${u(3)} solid #000;
}

.kk-balloon.is-lost {
  background: rgba(255, 255, 255, 0.25);
  border-color: rgba(0, 0, 0, 0.5);
}

.kk-meter-wrap {
  display: flex;
  flex-direction: column;
  gap: ${u(4)};
  min-width: ${u(220)};
}

.kk-meter-head {
  display: flex;
  justify-content: space-between;
  gap: ${u(10)};
  font: italic 900 ${u(16)}/1 var(--kk-font-ui);
  letter-spacing: 0.04em;
  color: #fff;
}

.kk-meter-bar {
  height: ${u(14)};
  border-radius: ${u(7)};
  background: #000;
  overflow: hidden;
  border: ${u(3)} solid #000;
}

.kk-meter-fill {
  height: 100%;
  width: 0%;
  border-radius: ${u(4)};
  background: linear-gradient(90deg, var(--kk-cyan), var(--kk-gold));
  transition: width 0.08s linear;
}

/* Top-Right: Lap, Timer, Rings + 6-chain, Golden Shrooms */
.kk-hud-tr {
  position: absolute;
  top: ${u(16)};
  right: ${u(16)};
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: ${u(6)};
  z-index: 5;
}

.kk-hud-grid.players-1 .kk-hud-tr {
  right: var(--kk-hud-x);
}

.kk-hud-grid:not(.players-1) .kk-hud-tr {
  top: 8px;
  right: 8px;
  transform: scale(0.8);
  transform-origin: top right;
}

.kk-telemetry-card {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: ${u(6)};
}

.kk-lap-row {
  display: flex;
  align-items: baseline;
  gap: ${u(10)};
  padding: ${u(6)} ${u(18)} ${u(8)};
  background: linear-gradient(180deg, #7ab8ff 0%, #2f6ff0 48%, #1b47c4 100%);
  border: ${u(4)} solid #000;
  border-radius: ${u(12)};
  box-shadow: inset 0 ${u(4)} 0 rgba(255, 255, 255, 0.6), 0 ${u(5)} 0 #000;
  transform: skewX(-10deg);
}

.kk-lap-label {
  font: italic 900 ${u(22)}/1 var(--kk-font-ui);
  letter-spacing: 0.04em;
  color: var(--kk-sun);
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
}

.kk-lap-val {
  font: italic 900 ${u(HUD_SIZES.lapVal)}/1 var(--kk-font-ui);
  color: #fff;
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
  text-shadow: 0 ${u(4)} 0 #000;
  white-space: nowrap;
}

/* Framed dark-navy plate behind the timer, rings and golden shrooms: digits
   stay readable over bright neon skylines and snowy skies alike. */
.kk-stat-plate {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: ${u(6)};
  padding: ${u(7)} ${u(12)} ${u(8)};
  background: linear-gradient(180deg, rgba(20, 40, 108, 0.86) 0%, rgba(8, 20, 66, 0.86) 100%);
  border: ${u(3)} solid #000;
  border-radius: ${u(12)};
  box-shadow: inset 0 0 0 ${u(2)} rgba(143, 211, 255, 0.55), inset 0 ${u(3)} 0 rgba(255, 255, 255, 0.18), 0 ${u(4)} 0 #000;
}

.kk-timer-val {
  font: 900 ${u(HUD_SIZES.timer)}/1 var(--kk-font-mono);
  color: #fff;
  letter-spacing: 0.03em;
  font-variant-numeric: tabular-nums;
  text-shadow: 0 ${u(2)} 0 #000;
}

.kk-collect-row {
  display: flex;
  align-items: center;
  gap: ${u(10)};
  font: italic 900 ${u(22)}/1 var(--kk-font-ui);
  color: #fff;
  text-shadow: 0 ${u(2)} 0 #000;
}

.kk-ring-stat,
.kk-shroom-stat {
  display: inline-flex;
  align-items: center;
  gap: ${u(6)};
  transform-origin: center;
}

/* Gleaming gold ring coin */
.kk-ring-stat > span:first-child,
.kk-shroom-stat > span:first-child {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: ${u(32)};
  height: ${u(32)};
  border-radius: 50%;
  border: ${u(3)} solid #000;
  box-shadow: inset 0 ${u(3)} 0 rgba(255, 255, 255, 0.75), 0 ${u(3)} 0 #000;
  font-size: ${u(18)};
  text-shadow: none;
}

.kk-ring-stat > span:first-child {
  background: radial-gradient(circle at 40% 32%, #fffbe0, #ffd60a 50%, #e08a00);
  color: #8a4b00;
}

.kk-shroom-stat > span:first-child {
  background: radial-gradient(circle at 40% 32%, #ffe0c4, #ff9f0a 50%, #c45200);
  color: #fff;
}

.kk-ring-stat.is-ring-pop {
  animation: kk-ring-pop 0.3s cubic-bezier(0.22, 1, 0.36, 1);
}

.kk-chain-pips {
  display: flex;
  gap: ${u(4)};
  padding: ${u(3)};
  border-radius: ${u(6)};
  background: rgba(0, 0, 0, 0.5);
}

.kk-chain-pips.is-chain-flash {
  animation: kk-chain-burst 0.56s ease-out;
}

.kk-chain-pip {
  width: ${u(16)};
  height: ${u(9)};
  border-radius: ${u(3)};
  background: rgba(255, 255, 255, 0.2);
  transition: background 0.1s ease, transform 0.12s ease;
}

.kk-chain-pip.is-lit {
  background: linear-gradient(180deg, #fff6a8, #ffd60a);
  box-shadow: 0 0 ${u(8)} rgba(255, 214, 10, 0.95);
  transform: scaleY(1.2);
}

/* Bottom-Left: Minimap */
.kk-minimap-box {
  position: absolute;
  bottom: ${u(16)};
  left: ${u(16)};
  width: ${u(HUD_SIZES.minimap)};
  height: ${u(HUD_SIZES.minimap)};
  background: radial-gradient(circle at 50% 40%, rgba(70, 150, 255, 0.55), rgba(10, 40, 130, 0.72));
  border: ${u(4)} solid #000;
  border-radius: ${u(18)};
  box-shadow: inset 0 0 0 ${u(3)} rgba(255, 255, 255, 0.85), 0 ${u(5)} 0 #000;
  overflow: hidden;
  pointer-events: none;
  z-index: 14;
}

.kk-minimap-box:not(.is-split) {
  left: var(--kk-hud-x);
}

.kk-minimap-box.is-split {
  width: 108px;
  height: 108px;
  left: 96px;
  bottom: 50%;
  transform: translateY(50%);
}

.kk-minimap-canvas {
  width: 100%;
  height: 100%;
  display: block;
}

/* Bottom-Right: Position Badge, Speed / Gear plate, Drift Charge, Slipstream */
.kk-hud-br {
  position: absolute;
  bottom: ${u(12)};
  right: ${u(16)};
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: ${u(8)};
  z-index: 5;
}

.kk-hud-grid.players-1 .kk-hud-br {
  right: var(--kk-hud-x);
}

.kk-hud-grid:not(.players-1) .kk-hud-br {
  bottom: 8px;
  right: 8px;
  transform: scale(0.78);
  transform-origin: bottom right;
}

.kk-slipstream-badge {
  padding: ${u(4)} ${u(14)};
  background: linear-gradient(90deg, #3ff0ff, #3cf07a);
  border: ${u(3)} solid #000;
  border-radius: ${u(8)};
  box-shadow: inset 0 ${u(2)} 0 rgba(255, 255, 255, 0.7), 0 ${u(4)} 0 #000;
  transform: skewX(-10deg);
  color: #000;
  font: italic 900 ${u(16)}/1 var(--kk-font-ui);
  letter-spacing: 0.06em;
  display: none;
}

.kk-pos-speed-row {
  display: flex;
  flex-direction: row-reverse;
  align-items: flex-end;
  gap: ${u(12)};
}

/* The big metallic ordinal: gold, silver, bronze, then punchy arcade colours. */
.kk-pos-box {
  --rank-fill: linear-gradient(180deg, #e9fdff 0%, #6fe6ff 42%, #1f9bff 62%, #1458d6 100%);
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: ${u(2)};
  padding: 0 ${u(4)} ${u(6)} 0;
  line-height: 1;
}

.kk-pos-num,
.kk-pos-ord {
  font-family: var(--kk-font-ui);
  font-style: italic;
  font-weight: 900;
  background: var(--rank-fill);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  /* text-stroke would eat into a background-clipped fill, so the ink outline
     is built from stacked hard drop-shadows instead (they dilate outward). */
  filter: ${inkOutline(3)} drop-shadow(0 ${u(6)} 0 #000);
}

.kk-pos-num {
  font-size: ${u(HUD_SIZES.rankNum)};
  line-height: 0.92;
}

.kk-pos-ord {
  font-size: ${u(HUD_SIZES.rankOrd)};
  margin-top: ${u(4)};
}

.kk-pos-of {
  position: absolute;
  right: ${u(2)};
  bottom: 0;
  font: italic 900 ${u(18)}/1 var(--kk-font-ui);
  color: #fff;
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
}

.kk-pos-box.is-rank-pop {
  animation: kk-rank-spring 0.42s cubic-bezier(0.18, 0.94, 0.26, 1.15);
}

.kk-pos-box.rank-1 { --rank-fill: linear-gradient(180deg, #fffbe0 0%, #ffe45c 38%, #ffb800 62%, #ff8a00 100%); }
.kk-pos-box.rank-2 { --rank-fill: linear-gradient(180deg, #ffffff 0%, #e6eef9 40%, #a9b8cf 62%, #7d8daa 100%); }
.kk-pos-box.rank-3 { --rank-fill: linear-gradient(180deg, #ffe2c4 0%, #ffad66 40%, #d9742c 62%, #9c4a17 100%); }
/* 4th-8th: vibrant arcade fills that stay bright all the way down (no burgundy
   or purple-black ends), so the ink outline always frames a light numeral even
   over dark VR roads. */
.kk-pos-box[data-rank='4'] { --rank-fill: linear-gradient(180deg, #ffffff 0%, #b5f8ff 30%, #3fe6ff 62%, #12c2f5 100%); }
.kk-pos-box[data-rank='5'] { --rank-fill: linear-gradient(180deg, #ffffff 0%, #c4ffcf 30%, #4cf283 62%, #1ed36a 100%); }
.kk-pos-box[data-rank='6'] { --rank-fill: linear-gradient(180deg, #ffffff 0%, #ffe2b0 30%, #ffad3b 62%, #ff8c1a 100%); }
.kk-pos-box[data-rank='7'] { --rank-fill: linear-gradient(180deg, #ffffff 0%, #ffd0c7 30%, #ff7f6b 62%, #ff5a4a 100%); }
.kk-pos-box[data-rank='8'] { --rank-fill: linear-gradient(180deg, #ffffff 0%, #ffc9e8 30%, #ff6ec7 62%, #ff45b5 100%); }

.kk-pos-box.rank-1 .kk-pos-num,
.kk-pos-box.rank-1 .kk-pos-ord {
  background:
    linear-gradient(110deg, transparent 40%, rgba(255, 255, 255, 0.9) 50%, transparent 60%) 200% 0 / 300% 100% no-repeat,
    var(--rank-fill);
  -webkit-background-clip: text;
  background-clip: text;
  animation: kk-rank-gleam 3.2s ease-in-out infinite;
}

.kk-speed-card {
  padding: ${u(8)} ${u(16)} ${u(10)};
  min-width: ${u(200)};
  display: flex;
  flex-direction: column;
  gap: ${u(6)};
  background: linear-gradient(180deg, #7ab8ff 0%, #2f6ff0 48%, #1b47c4 100%);
  border: ${u(4)} solid #000;
  border-radius: ${u(12)};
  box-shadow: inset 0 ${u(4)} 0 rgba(255, 255, 255, 0.6), 0 ${u(5)} 0 #000;
  transform: skewX(-10deg);
  margin-bottom: ${u(8)};
}

.kk-speed-card > * {
  transform: skewX(10deg);
}

.kk-speed-card.is-boosting {
  background: linear-gradient(180deg, #a6f6ff 0%, #23d2ff 48%, #0a82e8 100%);
}

.kk-speed-card.is-boosting.is-boost-t2 {
  background: linear-gradient(180deg, #c6ffd2 0%, #3be86f 48%, #0fa443 100%);
}

.kk-speed-card.is-boosting.is-boost-t3,
.kk-speed-card.is-golden {
  background: linear-gradient(180deg, #fff3a0 0%, #ffcc00 46%, #ff8a00 100%);
}

.is-nitro-active .kk-speed-card.is-boost-t3 {
  background: linear-gradient(115deg, #22e6ff 0%, #6a4dff 50%, #ff4fd8 100%);
}

.kk-speed-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: ${u(10)};
}

.kk-speed-num {
  display: inline-block;
  font: italic 900 ${u(HUD_SIZES.speedNum)}/1 var(--kk-font-mono);
  color: #fff;
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
  text-shadow: 0 ${u(4)} 0 #000;
  transform-origin: left bottom;
  transition: transform 0.12s cubic-bezier(0.22, 1, 0.36, 1);
}

.kk-speed-card.is-boosting .kk-speed-num { transform: scale(1.08); }
.kk-speed-card.is-boosting.is-boost-t3 .kk-speed-num,
.kk-speed-card.is-golden .kk-speed-num { transform: scale(1.12); }

.kk-speed-unit {
  font: italic 900 ${u(14)}/1 var(--kk-font-ui);
  color: #fff;
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
  margin-left: ${u(4)};
}

.kk-gear-pill {
  display: inline-block;
  padding: ${u(3)} ${u(9)};
  background: linear-gradient(180deg, #fff6a8, #ffd60a 55%, #ffa800);
  border: ${u(3)} solid #000;
  border-radius: ${u(6)};
  box-shadow: 0 ${u(3)} 0 #000;
  color: #000;
  font: italic 900 ${u(18)}/1 var(--kk-font-mono);
  transform-origin: center;
}

.kk-gear-pill.is-upshift {
  animation: kk-gear-pop 0.28s cubic-bezier(0.18, 0.94, 0.26, 1);
}

.kk-drift-wrap {
  display: flex;
  flex-direction: column;
  gap: ${u(3)};
}

.kk-drift-head {
  display: flex;
  justify-content: space-between;
  font: italic 900 ${u(13)}/1 var(--kk-font-ui);
  letter-spacing: 0.06em;
  color: #fff;
  text-shadow: 0 ${u(2)} 0 #000;
}

.kk-drift-wrap.is-overcharge .kk-drift-head {
  color: #ffe14a;
}

.kk-drift-track {
  height: ${u(14)};
  border-radius: ${u(7)};
  background: #000;
  border: ${u(3)} solid #000;
  overflow: hidden;
}

.kk-drift-wrap.is-overcharge .kk-drift-track {
  box-shadow: 0 0 ${u(14)} rgba(255, 159, 10, 0.95);
  animation: kk-drift-vibe 0.085s linear infinite;
}

.kk-drift-fill {
  height: 100%;
  width: 0%;
  border-radius: ${u(4)};
  background: #8fb8ff;
}

.kk-drift-fill.tier-1 { background: linear-gradient(90deg, #1fa8ff, #3ff0ff); }
.kk-drift-fill.tier-2 { background: linear-gradient(90deg, #16db65, #9dff8f); }

.kk-drift-fill.tier-3 {
  background: linear-gradient(90deg, #ff5500, #ffb800, #fff7a8, #ff5500);
  background-size: 200% 100%;
  animation: kk-drift-overcharge-flow 0.35s linear infinite;
}

.kk-ko-banner {
  position: absolute;
  inset: 0;
  display: none;
  align-items: center;
  justify-content: center;
  background: rgba(40, 0, 10, 0.4);
  font: italic 900 ${u(64)}/1 var(--kk-font-ui);
  letter-spacing: 0.06em;
  color: #ff3b30;
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
  text-shadow: 0 ${u(6)} 0 #000;
  z-index: 8;
}

@keyframes kk-callout-pop {
  0% { opacity: 0; transform: translate(-50%, -50%) rotate(-12deg) scale(0.3); }
  14% { opacity: 1; transform: translate(-50%, -50%) rotate(-3deg) scale(1.18); }
  24% { transform: translate(-50%, -50%) rotate(-6deg) scale(0.96); }
  34% { transform: translate(-50%, -50%) rotate(-5deg) scale(1); }
  78% { opacity: 1; transform: translate(-50%, -62%) rotate(-5deg) scale(1); }
  100% { opacity: 0; transform: translate(-50%, -110%) rotate(-5deg) scale(0.9); }
}

@property --kk-roll {
  syntax: '<angle>';
  inherits: false;
  initial-value: 0deg;
}

@keyframes kk-roulette-ring {
  to { --kk-roll: 360deg; }
}

@keyframes kk-rank-gleam {
  0%, 62% { background-position: 200% 0, 0 0; }
  100% { background-position: -100% 0, 0 0; }
}

/* ================= MENU OVERLAYS ================= */

.kk-menu-overlay {
  position: absolute;
  inset: 0;
  display: none;
  flex-direction: column;
  pointer-events: auto;
  z-index: 20;
  overflow: hidden;
  /* Never scrollable: only .kk-screen-body (and the roster grid) scroll. */
  overflow: clip;
}

.kk-menu-overlay.is-visible {
  display: flex;
}

/* Stadium palette is scoped to the menu. The race HUD owns its own colours. */
.kk-menu-overlay {
  --kk-ink: #0a0d1f;
  --light: var(--kk-cyan);
  --kk-cyan: #41f2ff;
  --kk-pink: #ff40d6;
  --kk-gold: #ffda43;
  --kk-panel: linear-gradient(155deg, rgba(14,16,46,.88), rgba(30,15,70,.81));
  --kk-horizon: linear-gradient(90deg, #00cbff, #9cffff 26%, #926fff 51%, #ff46da 78%, #ff2b86);
  --kk-sheen: linear-gradient(176deg, #ffffff47, #ffffff14 43%, transparent 44%, #1004532b);
  --kk-depth: inset 0 2px 0 #ffffff87, inset 0 -4px 0 #0704284d, 0 4px 0 var(--kk-ink);
  --kk-amber: linear-gradient(#fff185, #ffcf21 48%, #ff9014);
  --kk-era-vr-a: #ff40d6;
  --kk-era-vr-b: #35efff;
  --kk-era-super16-a: #39f49e;
  --kk-era-advance-a: #ff606d;
  --kk-era-ultra64-a: #48cdff;
}
.kk-menu-stage {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
}
.kk-menu-backdrop {
  background: linear-gradient(125deg, #070b3077, #15133333 55%, #33084e80);
}
.kk-trophy-overlay { pointer-events: none; }
.kk-trophy-overlay .kk-menu-stage > * { pointer-events: auto; }

.kk-entry-curtain {
  position: absolute;
  inset: 0;
  z-index: 6;
  display: grid;
  grid-template-rows: 65% 35%;
  background: #0a0d1f;
  transform: translate3d(0, 0, 0);
  transition: transform 380ms cubic-bezier(.19,.82,.24,1);
}
.kk-entry-curtain.is-rolled-up {
  transform: translate3d(0, -100%, 0);
  pointer-events: none;
}
.kk-menu-overlay [inert], .kk-menu-overlay [inert] * { pointer-events: none; }
.kk-entry-curtain::after, .kk-dock::before {
  content: '';
  position: absolute;
  inset: 0 0 auto;
  height: 3px;
  background: var(--kk-horizon);
  box-shadow: 0 0 8px #29ddff, 0 0 16px #f226f9;
  pointer-events: none;
}
.kk-entry-curtain::after {
  top: auto; bottom: 0; height: 2px;
  box-shadow: 0 -3px 12px #aa44ff;
  clip-path: inset(-18px 0 0);
}
.kk-stadium {
  position: relative;
  display: grid;
  place-items: center;
  overflow: clip;
  background: radial-gradient(ellipse at center, #ff6da4, #442681 60%, #081034);
}
/* Carry the stadium lighting to both edges without stretching the lettering or faces. */
.kk-stadium::before, .kk-stadium::after {
  content: '';
  position: absolute;
  inset: 0 50% 0 0;
  background: linear-gradient(90deg,#0a123ecc,transparent 42%),
    linear-gradient(180deg,transparent 35%,#130f3480 58%,#0b0e29e6 70%,#16123bba 90%,#0c1634),
    url('ui/title-banner.webp') left center / 820% 100%;
  filter: blur(2px);
}
.kk-stadium::after {
  inset: 0 0 0 50%;
  background-position: right center;
}
.kk-stadium > * { z-index: 1; }
.kk-stadium img {
  position: absolute;
  width: 100%;
  height: 100%;
  object-fit: contain;
  mask-image: linear-gradient(90deg, transparent calc(50% - 57.8dvh), black calc(50% - 54dvh),
    black calc(50% + 54dvh), transparent calc(50% + 57.8dvh));
}
.kk-stadium h1 { position: relative; font-size: 8vw; color: var(--kk-gold); }
.kk-entry-stats, .kk-entry-system {
  position: absolute;
  top: max(2.6vh, env(safe-area-inset-top));
  display: grid;
  gap: 8px;
  text-transform: uppercase;
  font-size: clamp(10px, .93vw, 15px);
}
.kk-entry-stats { left: 2vw; justify-items: start; }
.kk-entry-system { right: 2vw; justify-items: end; }
.kk-entry-stats span {
  display: flex;
  gap: .65em;
  align-items: center;
  padding: .4em .9em;
  background: #0a1035da;
  border-left: 3px solid currentColor;
  border-radius: 4px 2em 2em 4px;
  color: var(--kk-gold);
}
.kk-entry-stats span:nth-child(2) { color: #ff8be6; }
.kk-entry-stats span:nth-child(3) { color: var(--kk-cyan); }
.kk-dock {
  position: relative;
  display: grid;
  justify-items: center;
  grid-template-rows: minmax(0, 1fr) auto auto;
  gap: 1.8dvh;
  padding: 3dvh 3vw max(1.3dvh, env(safe-area-inset-bottom));
  background: radial-gradient(ellipse at 55% -80%, #702bb888, transparent 73%),
    repeating-linear-gradient(120deg, #582d970d 0 15px, transparent 15px 30px),
    linear-gradient(#191745, #080b22);
}
.kk-modes {
  width: min(100%, 1550px);
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1.45vw;
}
.kk-modes [data-nav-id="title-gp"] { --light: #ffdd47; --deep: #fa6600; }
.kk-modes [data-nav-id="title-tt"] { --light: #3dfaff; --deep: #0074e7; }
.kk-modes [data-nav-id="title-battle"] { --light: #ff548c; --deep: #d4002e; }
.kk-modes [data-nav-id="title-missions"] { --light: #cd71ff; --deep: #6714da; }
.kk-dock .kk-modes .kk-btn {
  min-width: 0;
  flex-direction: column;
  gap: .7dvh;
  padding: 1dvh .3vw;
  border: clamp(3px,.32vw,6px) solid var(--kk-ink);
  border-radius: clamp(12px,1.8vw,32px);
  background: var(--kk-sheen), repeating-linear-gradient(120deg,#fff1 0 10px,transparent 10px 22px),
    linear-gradient(var(--light), var(--deep) 88%);
  box-shadow: var(--kk-depth), inset 0 0 0 2px var(--light), 0 0 16px color-mix(in srgb,var(--light) 40%,transparent);
  color: white;
  font-size: clamp(11px,min(1.85vw,3.4dvh),32px);
  font-style: italic;
  letter-spacing: .02em;
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
  text-shadow: var(--kk-ink-drop);
}
.kk-emblem {
  width: 2.15em;
  height: 2.15em;
  min-height: 0;
  filter: drop-shadow(0 2px 0 #10102d);
}
.kk-utilities, .kk-player-count {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: .4vw;
}
.kk-utilities {
  border-radius: 4em;
  border: 1px solid #726ef79e;
  background: #070b22cc;
  padding: .55vh .5vw;
}
.kk-dock .kk-utilities .kk-btn {
  padding: .75em .82em;
  gap: .48em;
  font-size: clamp(9px,.96vw,16px);
  white-space: nowrap;
}
.kk-player-count { gap: 1px; }
.kk-dock .kk-prompt-bar { padding: 0; }
@media (max-height: 620px), (max-width: 940px) {
  .kk-dock .kk-prompt-bar, .kk-entry-stats, .kk-entry-system .kk-prompt-badge { display: none; }
  .kk-dock { grid-template-rows: minmax(0,1fr) auto; }
  .kk-entry-system .kk-btn { font-size: 9px; padding: 5px; }
  .kk-dock .kk-utilities .kk-btn { padding: 6px; }
}
@media (max-width: 780px) {
  .kk-utilities { flex-wrap: wrap; border: none; padding: 0; background: transparent; }
  .kk-utilities > .kk-btn .kk-icon { display: none; }
  .kk-utilities [data-nav-id="title-manage"] .kk-icon { display: block; }
}
@media (max-height: 410px) and (orientation: landscape) {
  .kk-entry-curtain { grid-template-rows: 57% 43%; }
  .kk-stadium img { mask-image: none; }
  .kk-dock { padding: 8px 2vw; gap: 6px; }
  .kk-dock .kk-utilities .kk-btn { padding: 4px; }
}
@media (orientation: portrait) {
  .kk-entry-curtain { grid-template-rows: min(42%,65vw) 1fr; }
  .kk-stadium img { mask-image: none; }
  .kk-entry-stats, .kk-entry-system .kk-prompt-badge { display: none; }
  .kk-entry-system { top: 2px; right: 2px; }
  .kk-entry-system .kk-btn { font-size: 0; padding: 4px; }
  .kk-entry-system .kk-icon { width: 18px; height: 18px; }
  .kk-modes { grid-template-columns: repeat(2,minmax(0,1fr)); gap: 10px; }
  .kk-dock .kk-modes .kk-btn { font-size: 3.7vw; }
  .kk-utilities { flex-wrap: wrap; gap: 6px; }
  .kk-dock .kk-utilities .kk-btn { font-size: 11px; padding: 8px; }
}

.kk-pack-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  background: rgba(0, 0, 0, 0.28);
  --edge: rgba(255, 255, 255, 0.35);
}

.kk-pack-info {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.kk-pack-badge {
  padding: 4px 10px;
  font-size: 11px;
  font-style: italic;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  --edge: rgba(255, 255, 255, 0.8);
}

.kk-pack-badge.is-builtin {
  background: linear-gradient(180deg, #9df0ff, #2fc8ff);
  color: #000;
}

.kk-pack-badge.is-custom {
  background: linear-gradient(180deg, #ffc2f2, #ff4fd8);
  color: #fff;
  text-shadow: 0 1px 0 #000;
}

.kk-pack-meta {
  font-size: 12px;
  color: var(--kk-muted);
}

.kk-pack-error {
  font-size: 12px;
  font-weight: 900;
  color: #fff;
  background: #d4150c;
  border: 2px solid #000;
  border-radius: 6px;
  padding: 2px 8px;
}

.kk-pack-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

/* Shared Screen Shell (Character, Cup, Track, Battle, Mission, Split-Screen, Options, Results) */
.kk-screen-shell {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  max-width: 1440px;
  margin: 0 auto;
  /* Safe top inset: the slanted title plate (and its drop) always clears the
     viewport edge, notch and any host title bar. */
  padding: clamp(12px, 2vh, 24px) clamp(16px, 2.5vw, 36px);
  padding-bottom: max(env(safe-area-inset-bottom, 0px) + 8px, 2vh);
  padding-top: max(env(safe-area-inset-top, 0px) + 8px, clamp(16px, 2.8vh, 30px));
  gap: 12px;
  min-height: 0;
}

.kk-screen-shell.is-entering {
  animation: kk-screen-enter 0.24s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}

.kk-confetti-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 0;
}

.kk-screen-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-shrink: 0;
}

/* Menu components share a single surface and edge treatment. */
.kk-menu-overlay :is(.kk-screen-header,.kk-opt-section,.kk-char-detail,.kk-modal-center,
  .kk-card,.kk-trophy-bar,.kk-trophy-bottom,.kk-rules-bubble,.kk-pack-bar,.kk-prompt-bar) {
  background: var(--kk-panel);
  backdrop-filter: blur(10px) saturate(125%);
  border: 2px solid var(--kk-ink);
  border-radius: 18px;
  box-shadow: inset 0 1px 0 #a5efff8a, inset 0 0 0 1px #8270ff6e, 0 4px 0 #070927bf;
}
.kk-menu-overlay .kk-btn {
  background: var(--kk-sheen), linear-gradient(#223768, #13173d);
  border: 2px solid var(--kk-ink);
  border-radius: 2em;
  box-shadow: var(--kk-depth), inset 0 0 0 1px #659ce4;
  color: #f4fdff;
  font-style: normal;
  letter-spacing: .025em;
  text-shadow: none;
  scroll-margin: 8px;
}
.kk-menu-overlay .kk-btn-primary {
  --light: var(--kk-gold);
  background: var(--kk-sheen), var(--kk-amber);
  color: var(--kk-ink);
  box-shadow: var(--kk-depth), 0 0 13px #ffac1638;
}
.kk-menu-overlay .kk-btn-danger { background: var(--kk-sheen), linear-gradient(#f02b5e,#a50f44); }
.kk-menu-overlay .kk-btn-cyan, .kk-menu-overlay .kk-btn-active {
  background: var(--kk-sheen), linear-gradient(#90ffff, #21dfff 55%, #09a6db);
  color: var(--kk-ink);
}
.kk-menu-overlay [data-nav-back]:not(.kk-btn-primary) {
  flex: none;
  color: #bcfcff;
  background: var(--kk-sheen), linear-gradient(#114565,#101839);
  box-shadow: var(--kk-depth), inset 0 0 0 1px var(--kk-cyan);
}
.kk-menu-overlay .kk-btn:hover:not(:disabled) {
  transform: translateY(-2px);
  filter: brightness(1.14);
  outline: 2px solid var(--light);
  box-shadow: var(--kk-depth), 0 0 15px var(--light);
}
.kk-menu-overlay .kk-btn:active:not(:disabled) { transform: translateY(2px); }
.kk-menu-overlay .kk-pill { border-radius: 2em; font-style: normal; letter-spacing: .02em; }
.kk-menu-overlay :is(.kk-medal-none,.kk-session,.kk-arena-tags .kk-pill,.kk-cup-foot .kk-pill) {
  background: #121c42;
  box-shadow: inset 0 1px #91dfff80;
  color: #b3ecff;
}
.kk-menu-overlay .kk-screen-header, .kk-menu-overlay .kk-trophy-bar {
  position: relative;
  padding: clamp(8px,1.5vh,18px) clamp(12px,1.5vw,28px);
  gap: 1.4vw;
}
.kk-screen-header > div:first-of-type, .kk-trophy-bar > div:first-of-type { flex: 1; }
.kk-screen-header::after, .kk-trophy-bar::after, .kk-modal-center .kk-screen-title::after {
  content: '';
  position: absolute;
  height: 3px;
  inset: auto 2% -1px;
  background: var(--kk-horizon);
  box-shadow: 0 0 9px #8345ff;
}
.kk-screen-title {
  position: relative;
  display: inline-block;
  margin: 0;
  font-size: clamp(20px,min(2.45vw,4.2vh),40px);
  font-weight: 900;
  line-height: 1.16;
  letter-spacing: .025em;
  color: #fff;
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
  text-shadow: var(--kk-ink-drop);
}
.kk-screen-sub {
  margin-top: 4px;
  color: #b1eaff;
  font-size: clamp(11px,1vw,15px);
}
.kk-screen-footer .kk-prompt-bar:only-child { margin: auto; }
.kk-menu-overlay .kk-prompt-bar { border-radius: 2em; }
.kk-menu-overlay .kk-dock .kk-prompt-bar { background: none; border: none; box-shadow: none; backdrop-filter: none; }
.kk-menu-overlay .kk-modal-center { backdrop-filter: blur(19px); }
.kk-modal-center .kk-screen-title { padding: 0 8px 10px; }
.kk-modal-center > * { flex-shrink: 0; }
.kk-pack-settings { width: min(94vw,680px); }
.kk-pack-settings .kk-pack-bar { flex-direction: column; gap: 16px; }
.kk-split-settings { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 14px; align-content: start; }
.kk-race-settings {
  display: flex;
  gap: 10px;
  justify-content: space-between;
  flex: none;
  overflow-x: auto;
  padding: 6px;
  touch-action: pan-x;
}
.kk-menu-overlay .kk-screen-shell > .kk-tabs, .kk-menu-overlay .kk-battle-filters {
  padding: 6px;
  flex: none;
}
.kk-menu-overlay .kk-battle-filters { gap: 6px; }
.kk-menu-overlay .kk-battle-filters .kk-btn { padding-inline: .85vw; }
.kk-race-settings .kk-tabs {
  flex: none;
  flex-wrap: nowrap;
  border-radius: 2em;
  background: #0b1036cf;
  padding: 4px;
  gap: 3px;
}
.kk-race-settings .kk-btn { padding-inline: clamp(7px,.8vw,14px); white-space: nowrap; }
.kk-char-detail .kk-race-settings { flex-wrap: wrap; justify-content: center; }
.kk-menu-overlay .kk-char-showcase {
  flex: none;
  --stage: clamp(120px, min(calc(55vh - 168px), 100%), 470px);
  background: radial-gradient(ellipse at 50% 42%, #5b65c2, #2e176caa 42%, #0a1036 80%);
  border-color: #44389c;
  box-shadow: inset 0 2px 1px var(--kk-cyan), inset 0 -2px 1px var(--kk-pink);
}
.kk-menu-overlay .kk-char-showcase::after {
  background: linear-gradient(#5c71ff66 1px,transparent 1px), linear-gradient(90deg,#a964ff55 1px,transparent 1px);
  background-size: 22px 14px;
  border-color: #c866ff;
}
.kk-char-showcase .kk-turntable-ring {
  width: 94%;
  bottom: 5%;
  border: 3px solid #8dffff;
  background: radial-gradient(ellipse, #242058, #3c559e 72%, #22f0ff);
  box-shadow: 0 0 12px var(--kk-cyan), 0 8px #181039, 0 11px var(--kk-pink), 0 14px 20px #ef14fb85;
  animation: none;
}
.kk-menu-overlay .kk-char-detail { gap: 8px; }
.kk-menu-overlay .kk-char-tile:not(.is-selected) {
  color: #fff;
  background: linear-gradient(#353275, #16163e);
  box-shadow: inset 0 2px #748dff, 0 4px var(--kk-ink);
}
.kk-menu-overlay .kk-char-tile.is-selected { box-shadow: 0 0 0 3px var(--kk-gold), 0 0 14px #ff941a; }
.kk-menu-overlay .kk-char-portrait { background: radial-gradient(ellipse at bottom,var(--racer),#1b1f55 93%); }
.kk-char-detail .kk-stat-row:nth-child(1) .kk-star { --seg: #fff781; --seg-deep: #ff821d; }
.kk-char-detail .kk-stat-row:nth-child(2) .kk-star { --seg: #88fff6; --seg-deep: #039cff; }
.kk-char-detail .kk-stat-row:nth-child(3) .kk-star { --seg: #ff85ea; --seg-deep: #bf48ff; }
.kk-menu-overlay .kk-card {
  --rim: var(--era-a,var(--kk-cyan));
  scroll-margin: 8px;
  border: 3px solid var(--kk-ink);
  box-shadow: inset 0 0 0 1px var(--rim), inset 0 4px #ffffff2b, 0 4px var(--kk-ink);
}
.kk-menu-overlay .kk-card:is(:hover,:focus-within) {
  transform: none;
  box-shadow: inset 0 0 0 2px var(--rim), 0 0 10px var(--rim);
}
.kk-menu-overlay .kk-card-title { font-style: normal; }
.kk-menu-overlay .kk-cup-tracks li::before { background: var(--era-b); color: #0a0d1f; }
.kk-cup-foot { font-size: 12px; color: #d5ecff; }
.kk-menu-overlay .kk-arena-preview {
  background: radial-gradient(ellipse, #44517c, #080e28 80%);
  border-color: var(--era-b);
}
.kk-menu-overlay .kk-rules-bubble { color: white; }
.kk-menu-overlay .kk-mode-tabs .kk-btn {
  --light: #ff5479;
  background: var(--kk-sheen), linear-gradient(120deg, #761c67, #bc1339);
}
.kk-menu-overlay .kk-mode-tabs .kk-btn:nth-child(2) {
  --light: #ffce47;
  background: var(--kk-sheen), linear-gradient(120deg,#a3490d,#8a3d00);
}
.kk-menu-overlay .kk-mode-tabs .kk-btn:nth-child(3) {
  --light: #d48aff;
  background: var(--kk-sheen), linear-gradient(120deg,#5549de,#7914bf);
}
.kk-menu-overlay .kk-mode-tabs .kk-btn-active { color: white; outline: 2px solid var(--light); }
.kk-mode-tabs .kk-btn-active::after { content: ''; width: .55em; height: .55em; border-radius: 50%; background: white; }
.kk-menu-overlay .kk-mode-tabs .kk-btn:not(.kk-btn-active) { filter: saturate(.68); }
.kk-era-heading {
  grid-column: 1 / -1;
  margin: 0;
  background: linear-gradient(90deg, #0c1237ed, #0c12377a, transparent);
  border-left: 6px solid var(--era-a);
  padding: 6px 16px;
  color: white;
  text-transform: uppercase;
  text-shadow: 0 1px #000;
}
.kk-records, .kk-medal-slots { display: flex; gap: 5px; margin-block: 5px; }
.kk-records span, .kk-medal-slots span {
  flex: 1;
  text-align: center;
  border-radius: 10px;
  font-size: 10px;
  text-transform: uppercase;
  padding: 6px 0;
}
.kk-records span { background: #0c153a; color: var(--kk-cyan); border: 1px solid #44cde6; }
.kk-records span:last-child { color: #ff96ed; border-color: #fc66df; }
.kk-records strong, .kk-medal-slots b { display: block; font-size: 14px; }
.kk-target-time { align-self: start; margin-block: 4px; }
.kk-medal-slots .is-earned { outline: 2px solid white; box-shadow: 0 0 8px var(--kk-gold); }
.kk-medal-slots span:not(.is-earned) { opacity: .8; }
.kk-menu-overlay .kk-opt-section h3 {
  transform: none;
  background: transparent;
  color: var(--kk-cyan);
  padding-left: 0;
  border: none;
  box-shadow: none;
  font-style: normal;
  font-size: 16px;
}
.kk-menu-overlay .kk-range {
  background: var(--kk-horizon) center / 100% 7px no-repeat;
}
.kk-menu-overlay .kk-keycap { background: linear-gradient(#f6feff,#87edff); }
.kk-menu-overlay .kk-keybind-item { background: #0a0d2880; box-shadow: inset 0 1px #6b67b3; }
.kk-menu-overlay .kk-trophy-bar { margin: max(12px,env(safe-area-inset-top)) 2vw 0; }
.kk-menu-overlay .kk-trophy-bottom { margin: auto 2vw max(12px,env(safe-area-inset-bottom)); padding: 8px 14px; }
.kk-trophy-strip { padding: 7px; }

.kk-screen-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 6px 8px 4px;
}

.kk-screen-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 6px;
  flex-shrink: 0;
}

.kk-battle-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-shrink: 0;
}

.kk-tabs {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

/* Character Select: roster on the left, a big 3D hero stage (~42%) on the right. */
.kk-char-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(300px, 42%);
  gap: 18px;
  height: 100%;
  min-height: 0;
  container: kk-char-layout / inline-size;
}

.kk-char-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
  /* Rows always fit the full tile (portrait + name) and the grid scrolls instead:
     auto rows let a short viewport squeeze overflow:hidden tiles and crop them. */
  grid-auto-rows: max-content;
  gap: 10px;
  align-content: start;
  overflow-y: auto;
  padding: 4px 8px 10px 4px;
}

/* 30 racers divide evenly into 6 x 5 or 5 x 6: use the widest of those that
   keeps every tile >= 96 px so desktop rosters never end on a 2-tile orphan
   row. The roster column is ~58% of the layout, less the 18 px gap. */
@container kk-char-layout (min-width: 930px) {
  .kk-char-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); }
}

@container kk-char-layout (min-width: 1115px) {
  .kk-char-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); }
}

.kk-char-tile {
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 4px 3px 6px;
  background: linear-gradient(180deg, #ffffff 0%, #e6f0ff 100%);
  cursor: pointer;
  color: #12308f;
  transition: transform 0.14s cubic-bezier(0.3, 1.6, 0.5, 1), background 0.12s ease;
  --edge: #fff;
}

.kk-char-tile::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 1;
  background: linear-gradient(110deg, transparent 40%, #ffffff8c, transparent 60%) 100% 0 / 300% 100%;
  pointer-events: none;
  opacity: 0;
}

.kk-char-tile:hover:not(.is-locked)::before,
.kk-char-tile.kk-gp-focus:not(.is-locked)::before,
.kk-char-tile.is-gp-focus:not(.is-locked)::before {
  opacity: 1;
  animation: kk-tile-sheen 0.56s ease-out forwards;
}

@keyframes kk-tile-sheen {
  to { background-position: 0 0; }
}

.kk-char-tile:hover:not(.is-locked) {
  transform: translateY(-3px) rotate(-1.5deg);
}

.kk-char-tile:active:not(.is-locked) {
  transform: translateY(1px) scale(0.96);
}

.kk-char-tile.is-selected {
  --edge: #fffbe0;
  background: linear-gradient(180deg, #fff7b8 0%, #ffd60a 55%, #ffab00 100%);
  color: #000;
  box-shadow: inset 0 3px 0 var(--edge), 0 0 0 3px #fff, 0 4px 0 3px #000;
}

.kk-char-tile.is-locked {
  cursor: not-allowed;
}

.kk-char-tile.is-locked .kk-char-portrait,
.kk-char-tile.is-locked > canvas {
  filter: grayscale(1) brightness(0.55);
}

.kk-char-portrait {
  --trim: var(--racer);
  position: relative;
  flex: none;
  width: 100%;
  border-radius: 7px;
  background:
    linear-gradient(120deg, transparent 28%, #fff4 28% 37%, transparent 37%),
    radial-gradient(ellipse at bottom, var(--racer), #1f56e0 95%);
  border-bottom: 4px solid var(--trim);
}

.kk-char-portrait img {
  display: block;
  margin: auto;
  width: min(100%, 92px);
  aspect-ratio: 1;
  object-fit: contain;
}

.kk-char-portrait[data-edition="2"] {
  --trim: #b8d6f5;
  --shade: #7094bc;
}

.kk-char-portrait[data-edition="3"] {
  --trim: #ffda4a;
  --shade: #e98b18;
}

.kk-char-portrait[data-edition]::before {
  content: attr(data-edition);
  position: absolute;
  top: 3px;
  left: 0;
  width: 21px;
  padding-right: 3px;
  font: italic 900 13px/18px var(--kk-font-ui);
  color: #000;
  background: linear-gradient(145deg, var(--trim) 25%, white 42%, var(--trim) 50%, var(--shade));
  border: 2px solid #000;
  border-left: 0;
  clip-path: polygon(0 0, 100% 0, 76% 100%, 0 100%);
}

.kk-char-tile canvas {
  width: 72px;
  height: 72px;
  flex-shrink: 0;
  image-rendering: pixelated;
  display: block;
}

.kk-char-tile-name {
  font-size: 12px;
  flex-shrink: 0;
  font-style: italic;
  font-weight: 900;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}

.kk-char-lock {
  position: absolute;
  z-index: 2;
  top: 4px;
  right: 3px;
  padding: 3px;
  background: linear-gradient(180deg, #fff7b8, #ffd60a);
  border: 2px solid #000;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 900;
  color: #000;
}

.kk-char-detail {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  background: var(--kk-panel);
  overflow-y: auto;
  --edge: rgba(255, 255, 255, 0.6);
}

/* Hero stage and the spinning .glb kart. */
.kk-char-showcase {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 12px 10px 14px;
  overflow: hidden;
  --edge: rgba(255, 255, 255, 0.9);
}

.kk-char-showcase::after {
  content: '';
  position: absolute;
  left: -10%;
  right: -10%;
  bottom: 0;
  height: 22%;
  transform: perspective(240px) rotateX(48deg);
  transform-origin: bottom;
  border-top: 3px solid #000;
  opacity: 0.9;
  pointer-events: none;
}

.kk-turntable-stage {
  position: relative;
  z-index: 1;
  width: var(--stage);
  aspect-ratio: 1;
  display: flex;
  align-items: center;
  justify-content: center;
}

.kk-turntable-ring {
  position: absolute;
  bottom: 6%;
  left: 50%;
  width: 82%;
  height: 22%;
  transform: translateX(-50%);
  border-radius: 50%;
  pointer-events: none;
}

.kk-turntable-tag {
  position: absolute;
  top: 4px;
  right: 4px;
  padding: 2px 8px;
  background: linear-gradient(180deg, #fff7b8, #ffd60a);
  font-size: 12px;
  font-style: italic;
  font-weight: 900;
  color: #000;
  pointer-events: none;
  --edge: #fffbe0;
}

.kk-char-showcase canvas {
  position: relative;
  z-index: 1;
  width: var(--stage);
  height: var(--stage);
  image-rendering: pixelated;
  filter: drop-shadow(0 6px 0 rgba(0, 0, 0, 0.35));
}

.kk-char-showname {
  position: relative;
  z-index: 1;
  font-size: clamp(22px, 2.4vw, 34px);
  font-style: italic;
  font-weight: 900;
  line-height: 1.1;
  color: var(--kk-sun);
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
  text-shadow: var(--kk-ink-drop);
}

.kk-char-showcase .kk-pill {
  position: relative;
  z-index: 1;
}

.kk-stat-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.kk-stat-row {
  display: grid;
  grid-template-columns: 9.5em minmax(0, 1fr);
  align-items: center;
  gap: 10px;
  font-size: 13px;
  font-style: italic;
  font-weight: 900;
  color: #fff;
  text-shadow: 0 2px 0 #000;
}

/* Each stat uses a distinct five-segment meter. */
.kk-stars {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 4px;
}

.kk-star {
  position: relative;
  overflow: hidden;
  height: 16px;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.35);
  border: 3px solid #000;
}

.kk-star.is-filled {
  background: linear-gradient(180deg, #ffffff 0%, var(--seg, #ffd60a) 45%, var(--seg-deep, #ff9f0a) 100%);
  animation: kk-stat-step-fill 0.34s cubic-bezier(0.22, 1, 0.36, 1) backwards;
  animation-delay: calc(var(--star-i, 0) * 55ms);
}

.kk-detail-label {
  font-size: 13px;
  font-style: italic;
  font-weight: 900;
  letter-spacing: 0.06em;
  color: var(--kk-sun);
  text-shadow: 0 2px 0 #000;
}

/* Cards Grid (Cups, Tracks, Arenas, Missions) */
.kk-cards-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(270px, 1fr));
  gap: 16px;
  padding: 4px 6px 10px 4px;
  align-content: start;
}

.kk-card {
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
  padding: 14px;
  background: var(--kk-panel);
  border-radius: 16px;
  box-shadow: inset 0 3px 0 var(--edge), 0 6px 0 #000;
  transition: transform 0.16s cubic-bezier(0.3, 1.6, 0.5, 1);
  --edge: rgba(255, 255, 255, 0.6);
}

.kk-card::before {
  content: '';
  position: absolute;
  top: -30%;
  left: -80%;
  width: 45%;
  height: 165%;
  background: linear-gradient(110deg, rgba(255, 255, 255, 0) 0%, rgba(255, 255, 255, 0.3) 50%, rgba(255, 255, 255, 0) 100%);
  transform: skewX(-22deg);
  pointer-events: none;
  opacity: 0;
  z-index: 3;
}

.kk-card:hover::before,
.kk-card:focus-within::before {
  opacity: 1;
  animation: kk-sheen-sweep 0.65s ease-out forwards;
}

.kk-card:hover,
.kk-card:focus-within {
  transform: translateY(-4px) rotate(-0.6deg);
  box-shadow: inset 0 3px 0 var(--edge), 0 0 0 4px var(--kk-sun), 0 8px 0 4px #000;
}

.kk-card.is-selected {
  box-shadow: inset 0 3px 0 var(--edge), 0 0 0 4px var(--kk-sun), 0 8px 0 4px #000;
}

.kk-swatch-bar {
  display: flex;
  height: 12px;
  border-radius: 6px;
  overflow: hidden;
  border: 3px solid #000;
}

.kk-swatch-bar > span {
  flex: 1;
}

.kk-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.kk-card-title {
  margin: 0;
  font-size: 19px;
  font-style: italic;
  font-weight: 900;
  line-height: 1.15;
  letter-spacing: 0.01em;
  color: #fff;
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
  text-shadow: var(--kk-ink-drop);
}

.kk-card-meta {
  font-size: 13px;
  font-weight: 700;
  color: var(--kk-muted);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.kk-card-meta strong {
  color: #fff;
}

/* Grand Prix cup card: a real in-engine postcard of the cup's biome. */
.kk-cup-hero,
.kk-arena-preview {
  position: relative;
  border: 3px solid #000;
  border-radius: 12px;
  overflow: hidden;
  box-shadow: inset 0 3px 0 rgba(255, 255, 255, 0.6);
}

.kk-cup-hero {
  aspect-ratio: 16 / 9;
  /* Era-tinted placeholder while the postcard decodes. */
  background: linear-gradient(160deg, var(--era-b, #4cc3ff) 0%, var(--era-a, #1f56e0) 100%);
  box-shadow: none;
}

/* Glossy lip drawn over the photo so it sits behind glass like the other plates. */
.kk-cup-hero::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 9px;
  box-shadow: inset 0 3px 0 rgba(255, 255, 255, 0.55), inset 0 -24px 22px -18px rgba(0, 0, 0, 0.45);
  pointer-events: none;
}

.kk-cup-preview {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 0.35s cubic-bezier(0.22, 1, 0.36, 1);
}

.kk-card:hover .kk-cup-preview,
.kk-card:focus-within .kk-cup-preview {
  transform: scale(1.05);
}

/* Sleek era pill docked on the postcard's bottom-left corner. */
.kk-cup-era {
  position: absolute;
  z-index: 1;
  left: 8px;
  bottom: 8px;
}

/* Small medal coin in the top-right corner, only once the cup is won. */
.kk-cup-medal {
  position: absolute;
  z-index: 1;
  top: 7px;
  right: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border: 3px solid #000;
  border-radius: 50%;
  box-shadow: inset 0 3px 0 var(--edge), 0 3px 0 #000;
  animation: kk-trophy-shimmer 2.1s ease-in-out infinite alternate;
}

.kk-cup-medal .kk-icon {
  width: 18px;
  height: 18px;
  vertical-align: 0;
}

.kk-cup-tracks {
  margin: 0;
  padding: 0;
  list-style: none;
  counter-reset: kk-track;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.kk-cup-tracks li {
  counter-increment: kk-track;
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 14px;
  font-weight: 800;
  color: #fff;
  text-shadow: 0 2px 0 #000;
}

.kk-cup-tracks li::before {
  content: counter(kk-track);
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 2px solid #000;
  border-radius: 6px;
  background: linear-gradient(180deg, #fff, #cfe2ff);
  color: #12308f;
  font-size: 12px;
  font-style: italic;
  font-weight: 900;
  text-shadow: none;
}

.kk-cup-tracks span {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kk-cup-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.kk-race-btn {
  width: 100%;
  padding: 12px 18px;
  font-size: 20px;
  letter-spacing: 0.06em;
}

.kk-race-btn .kk-icon {
  width: 1.1em;
  height: 1.1em;
}

/* Battle arena mini-map preview */
.kk-arena-preview {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 8px;
  aspect-ratio: 16 / 10;
  background:
    radial-gradient(circle at 50% 50%, rgba(255, 255, 255, 0.35), rgba(255, 255, 255, 0) 70%),
    linear-gradient(160deg, var(--era-b, #4cc3ff) 0%, var(--era-a, #1f56e0) 100%);
}

.kk-arena-map {
  height: 100%;
  width: auto;
  max-width: 100%;
  filter: drop-shadow(0 5px 0 rgba(0, 0, 0, 0.45));
  transition: transform 0.2s cubic-bezier(0.3, 1.6, 0.5, 1);
}

.kk-card:hover .kk-arena-map,
.kk-card:focus-within .kk-arena-map {
  transform: rotate(-3deg) scale(1.05);
}

.kk-arena-tags {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

/* Battle Mania mode tabs: big, iconic, one per rule set. */
.kk-mode-tabs .kk-btn {
  padding: 10px 16px;
  font-size: 15px;
}

.kk-rules-bubble {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  flex-shrink: 0;
  padding: 8px 14px;
  background: linear-gradient(180deg, #ffffff, #e6f0ff);
  border: 3px solid #000;
  border-radius: 12px;
  box-shadow: inset 0 3px 0 #fff, 0 4px 0 #000;
  font-size: 14px;
  font-weight: 800;
  color: #12308f;
}

.kk-rules-bubble strong {
  color: var(--kk-cyan);
  font-style: italic;
  font-weight: 900;
}

/* Pause Modal */
.kk-modal-center {
  max-height: 96dvh;
  overflow-y: auto;
  touch-action: pan-y;
  position: relative;
  z-index: 1;
  margin: auto;
  width: min(460px, 92vw);
  padding: 24px;
  background: var(--kk-panel);
  border-width: 4px;
  border-radius: 18px;
  box-shadow: inset 0 4px 0 var(--edge), 0 8px 0 #000;
  display: flex;
  flex-direction: column;
  gap: 12px;
  text-align: center;
  --edge: rgba(255, 255, 255, 0.6);
}

.kk-modal-center .kk-screen-title {
  align-self: center;
}

.kk-modal-center.is-entering {
  animation: kk-modal-pop-in 0.24s cubic-bezier(0.18, 0.94, 0.28, 1.1) backwards;
}

/* Options Grid */
.kk-options-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  align-items: start;
}

.kk-opt-section {
  padding: 14px;
  background: var(--kk-panel);
  border-radius: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  --edge: rgba(255, 255, 255, 0.6);
}

.kk-opt-section h3 {
  align-self: flex-start;
  margin: 0;
  padding: 3px 12px;
  background: linear-gradient(180deg, #fff7b8, #ffd60a 55%, #ffab00);
  border: 3px solid #000;
  border-radius: 8px;
  box-shadow: 0 3px 0 #000;
  transform: skewX(-10deg);
  font-size: 13px;
  font-style: italic;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #000;
}

.kk-opt-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
  font-weight: 800;
  color: #fff;
  text-shadow: 0 2px 0 #000;
}

.kk-range {
  appearance: none;
  width: 150px;
  height: 30px;
  margin: 0;
  background: linear-gradient(#000 0 3px, #fff 3px 9px, #000 9px) center / 100% 12px no-repeat;
  cursor: pointer;
}
.kk-range::-webkit-slider-thumb {
  appearance: none;
  width: 20px;
  height: 26px;
  border: 3px solid #000;
  border-radius: 6px;
  background: linear-gradient(180deg, #fff7b8, #ffd60a);
  box-shadow: 0 3px 0 #000;
}
.kk-range::-moz-range-thumb {
  width: 16px;
  height: 22px;
  border: 3px solid #000;
  border-radius: 6px;
  background: linear-gradient(180deg, #fff7b8, #ffd60a);
  box-shadow: 0 3px 0 #000;
}

/* Controls quick reference: real bindings as chunky key caps. */
.kk-key-ref {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 16px;
  padding: 10px 12px;
  background: rgba(0, 0, 0, 0.25);
  border: 2px solid #000;
  border-radius: 10px;
}

.kk-key-ref-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-style: italic;
  font-weight: 900;
  color: #fff;
  text-shadow: 0 2px 0 #000;
}

.kk-keycap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 34px;
  height: 30px;
  padding: 0 10px;
  background: linear-gradient(180deg, #ffffff 0%, #e6eef9 60%, #b9c7dd 100%);
  border: 3px solid #000;
  border-radius: 7px;
  box-shadow: inset 0 -4px 0 rgba(0, 0, 0, 0.18), 0 3px 0 #000;
  color: #000;
  font-size: 13px;
  font-style: normal;
  font-weight: 900;
  text-shadow: none;
}

.kk-keybind-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.kk-keybind-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 10px;
  background: rgba(0, 0, 0, 0.25);
  font-size: 13px;
  font-weight: 800;
  color: #fff;
  text-shadow: 0 2px 0 #000;
  box-shadow: 0 3px 0 #000;
  --edge: transparent;
}

/* Race Results: leaderboard ribbons with portraits and rank badges. */
.kk-standings {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 980px;
  margin-inline: auto;
}

.kk-standing {
  --ribbon: linear-gradient(90deg, #ffffff 0%, #e6f0ff 100%);
  position: relative;
  display: grid;
  grid-template-columns: 64px 56px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 12px;
  min-height: 60px;
  padding: 4px 18px 4px 6px;
  background: var(--ribbon);
  border: 3px solid #000;
  border-radius: 12px;
  box-shadow: inset 0 3px 0 rgba(255, 255, 255, 0.85), 0 4px 0 #000;
  color: #12308f;
  animation: kk-standing-in 0.42s cubic-bezier(0.2, 1.3, 0.4, 1) backwards;
  animation-delay: calc(var(--i, 0) * 60ms);
}

.kk-standing.rank-1 { --ribbon: linear-gradient(90deg, #fff7b8 0%, #ffe14a 45%, #ffc300 100%); color: #000; }
.kk-standing.rank-2 { --ribbon: linear-gradient(90deg, #ffffff 0%, #e6eef9 50%, #c3cfe2 100%); color: #000; }
.kk-standing.rank-3 { --ribbon: linear-gradient(90deg, #ffe7d0 0%, #ffc08a 50%, #f0a060 100%); color: #000; }

.kk-standing.rank-1 {
  min-height: 70px;
}

/* The local player's row (P1..P4) pops out with a white ring and a sun tab. */
.kk-standing.is-human {
  margin-inline: -10px;
  box-shadow: inset 10px 0 0 var(--kk-go), inset 0 3px 0 rgba(255, 255, 255, 0.85), 0 4px 0 #000;
  outline: 3px solid #fff;
  outline-offset: -7px;
}

/* Rank coin: a big upright numeral with a thin em-scaled ink edge and one hard
   drop, plus a small plain suffix (never stroked, so it cannot blob). */
.kk-rank-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 1px;
  width: 54px;
  height: 54px;
  padding: 0 0 2px;
  border: 3px solid #000;
  border-radius: 50%;
  background: radial-gradient(circle at 40% 30%, #9fd0ff, #2f6ff0 55%, #173fb0);
  box-shadow: inset 0 3px 0 rgba(255, 255, 255, 0.7), 0 3px 0 #000;
  color: #fff;
  font-style: normal;
  font-weight: 900;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.kk-rank-badge b {
  font-size: 28px;
  font-weight: 900;
  font-style: normal;
  line-height: 1;
  -webkit-text-stroke: var(--kk-ink-stroke) #000;
  paint-order: stroke fill;
  text-shadow: var(--kk-ink-drop);
}

.kk-rank-badge i {
  align-self: flex-start;
  margin-top: 13px;
  font-size: 12px;
  font-style: normal;
  font-weight: 900;
  letter-spacing: 0.02em;
  text-shadow: 0 1px 0 #000;
}

/* Gold, silver and bronze coins are bright: their suffix switches to ink. */
.kk-rank-badge.rank-1 i,
.kk-rank-badge.rank-2 i,
.kk-rank-badge.rank-3 i {
  color: #000;
  text-shadow: none;
}

.kk-rank-badge.rank-1 { background: radial-gradient(circle at 40% 30%, #fffbe0, #ffd60a 50%, #e08a00); }
.kk-rank-badge.rank-2 { background: radial-gradient(circle at 40% 30%, #ffffff, #d4deec 50%, #8e9fbd); }
.kk-rank-badge.rank-3 { background: radial-gradient(circle at 40% 30%, #ffe2c4, #e88a42 50%, #a8521c); }

.kk-standing-portrait {
  width: 52px;
  height: 52px;
  border: 3px solid #000;
  border-radius: 10px;
  overflow: hidden;
  background: #1f56e0;
}

.kk-standing-portrait .kk-char-portrait {
  height: 100%;
  border-radius: 0;
  border-bottom-width: 3px;
}

.kk-standing-portrait .kk-char-portrait::before {
  display: none;
}

.kk-standing-portrait img,
.kk-standing-portrait canvas {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  image-rendering: auto;
}

.kk-standing-portrait canvas {
  image-rendering: pixelated;
}

.kk-standing-name {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 19px;
  font-style: italic;
  font-weight: 900;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kk-standing-stat {
  font-size: 17px;
  font-weight: 900;
  white-space: nowrap;
}

.kk-standing-points {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  padding: 3px 10px;
  border: 3px solid #000;
  border-radius: 8px;
  background: linear-gradient(180deg, #fff7b8, #ffd60a 55%, #ffab00);
  box-shadow: 0 3px 0 #000;
  color: #000;
  font-size: 17px;
  font-style: italic;
  font-weight: 900;
  white-space: nowrap;
}

.kk-standing-points small {
  font-size: 12px;
}

.kk-standing-points.is-plain {
  background: rgba(255, 255, 255, 0.7);
}

/* Podium standings share the screen with the 3D podium: tighter ribbons. */
.kk-standings.is-compact { gap: 6px; }
.kk-standings.is-compact .kk-standing {
  grid-template-columns: 52px 44px minmax(0, 1fr) auto auto;
  min-height: 46px;
  padding-block: 2px;
}
.kk-standings.is-compact .kk-standing.rank-1 { min-height: 52px; }
.kk-standings.is-compact .kk-rank-badge { width: 44px; height: 44px; }
.kk-standings.is-compact .kk-rank-badge b { font-size: 22px; }
.kk-standings.is-compact .kk-rank-badge i { margin-top: 10px; font-size: 10px; }
.kk-standings.is-compact .kk-standing-portrait { width: 40px; height: 40px; }
.kk-standings.is-compact .kk-standing-name { font-size: 17px; }

@media (max-width: 720px) {
  .kk-standing {
    grid-template-columns: 44px 40px minmax(0, 1fr) auto auto;
    gap: 8px;
    padding-right: 10px;
  }
  .kk-standing-points.is-plain { display: none; }
  .kk-standing-stat { font-size: 14px; }
  .kk-rank-badge { width: 40px; height: 40px; }
  .kk-rank-badge b { font-size: 19px; }
  .kk-rank-badge i { margin-top: 9px; font-size: 9px; }
  .kk-standing-portrait { width: 36px; height: 36px; }
  .kk-standing-name { font-size: 15px; }
}

@keyframes kk-standing-in {
  from { opacity: 0; transform: translateX(-40px) skewX(-8deg); }
  to { opacity: 1; transform: none; }
}

.kk-podium-stage {
  position: relative;
  width: fit-content;
  max-width: 100%;
  margin: auto;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: 18px;
  padding: 14px 0 10px;
}

.kk-podium-slot {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  width: 166px;
}

.kk-podium-slot.slot-p3 {
  animation: kk-podium-rise 0.55s cubic-bezier(0.18, 0.92, 0.26, 1.08) 0.08s backwards;
}

.kk-podium-slot.slot-p2 {
  animation: kk-podium-rise 0.6s cubic-bezier(0.18, 0.92, 0.26, 1.08) 0.24s backwards;
}

.kk-podium-slot.slot-p1 {
  animation: kk-podium-rise 0.68s cubic-bezier(0.18, 0.94, 0.24, 1.12) 0.42s backwards;
}

.kk-podium-anchor, .kk-podium-slot canvas {
  width: min(25vw, 140px);
  height: min(25vw, 140px);
}
.kk-podium-anchor {
  /* Align the rig contact shadow with the top of the step. */
  margin-bottom: max(-18px, -4vw);
}
.kk-podium-slot canvas {
  image-rendering: pixelated;
  animation: kk-bounce 1.2s ease-in-out infinite;
  filter: drop-shadow(0 6px 0 rgba(0, 0, 0, 0.4));
}

.kk-podium-model {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  filter: drop-shadow(0 3px #0006);
}

.kk-podium-block {
  line-height: 1.1;
  white-space: nowrap;
  position: relative;
  overflow: hidden;
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 4px;
  font-style: italic;
  font-weight: 900;
  border-radius: 12px 12px 4px 4px;
  --edge: rgba(255, 255, 255, 0.8);
}

.kk-podium-block.p1 {
  height: 108px;
  background: linear-gradient(180deg, #fff7b8, #ffd60a 45%, #e08a00);
  color: #000;
}

.kk-podium-block.p1::after {
  content: '';
  position: absolute;
  top: -20%;
  left: -80%;
  width: 55%;
  height: 150%;
  background: linear-gradient(110deg, rgba(255, 255, 255, 0) 0%, rgba(255, 255, 255, 0.7) 50%, rgba(255, 255, 255, 0) 100%);
  transform: skewX(-24deg);
  animation: kk-gold-sheen-loop 2.8s ease-in-out infinite;
  pointer-events: none;
}

.kk-podium-block.p2 { height: 88px; background: linear-gradient(180deg, #ffffff, #d4deec 45%, #8e9fbd); color: #000; }
.kk-podium-block.p3 { height: 70px; background: linear-gradient(180deg, #ffe2c4, #e88a42 45%, #a8521c); color: #000; }

.kk-trophy-gleam {
  position: relative;
  overflow: hidden;
  animation: kk-trophy-shimmer 2.1s ease-in-out infinite alternate;
}

.kk-badge-burst-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-bottom: 14px;
}

/* Snappy trophy / record banners */
.kk-badge-burst {
  position: relative;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 7px 18px;
  font-size: 15px;
  font-style: italic;
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  background: linear-gradient(180deg, #fff7b8, #ffd60a 50%, #ff9f0a);
  color: #000;
  transform: rotate(-2deg);
  animation: kk-badge-pop-in 0.42s cubic-bezier(0.18, 0.94, 0.26, 1.18) backwards;
  animation-delay: calc(var(--burst-i, 0) * 90ms);
  --edge: #fffbe0;
}

.kk-badge-burst::after {
  content: '';
  position: absolute;
  top: 0;
  left: -80%;
  width: 50%;
  height: 100%;
  background: linear-gradient(110deg, rgba(255, 255, 255, 0) 0%, rgba(255, 255, 255, 0.7) 50%, rgba(255, 255, 255, 0) 100%);
  transform: skewX(-22deg);
  animation: kk-gold-sheen-loop 2.6s ease-in-out infinite;
  pointer-events: none;
}

.kk-badge-burst--cyan {
  background: linear-gradient(180deg, #b8f3ff, #2fc8ff 50%, #0a8ee0);
  color: #000;
  --edge: #e0fbff;
}

.kk-badge-burst--magenta {
  background: linear-gradient(180deg, #ffc2f2, #ff4fd8 50%, #b5129b);
  color: #fff;
  text-shadow: 0 2px 0 #000;
  --edge: #ffe0f8;
}

/* Trophy Room Overlay */
.kk-trophy-bar {
  gap: 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 20px;
  background: linear-gradient(180deg, rgba(31, 86, 224, 0.85), rgba(31, 86, 224, 0));
}

.kk-trophy-bar .kk-btn { flex-shrink: 0; }

.kk-trophy-bottom {
  margin-top: auto;
  padding: 12px 20px 16px;
  background: linear-gradient(0deg, rgba(20, 58, 158, 0.92), rgba(20, 58, 158, 0.2));
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.kk-trophy-strip {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding-bottom: 6px;
}

@media (prefers-reduced-motion: reduce) {
  .kk-btn:hover:not(:disabled),
  .kk-btn:focus-visible:not(:disabled),
  .kk-standing,
  .kk-badge-burst,
  .kk-turntable-ring {
    animation: none !important;
  }
}

/* ================= F9 PLAYTEST DRAWER ================= */

.kk-drawer {
  position: absolute;
  top: 8px;
  right: 8px;
  max-height: calc(100vh - 16px);
  width: 316px;
  max-width: 92vw;
  background: rgba(8, 12, 26, 0.95);
  display: none;
  flex-direction: column;
  pointer-events: auto;
  z-index: 40;
  overflow: hidden;
  --edge: var(--kk-pink);
}

.kk-drawer.is-open {
  display: flex;
}

.kk-drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  background: rgba(255, 43, 214, 0.16);
  border-bottom: 1px solid rgba(255, 43, 214, 0.4);
  font-weight: 900;
  font-size: 11px;
  letter-spacing: 0.08em;
  color: #ff94ec;
}

.kk-drawer-body {
  flex: 1;
  overflow-y: auto;
  padding: 7px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.kk-drawer-stats {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 3px 6px;
  font-family: var(--kk-font-mono);
  font-size: 10px;
  padding: 5px 7px;
  background: rgba(0, 0, 0, 0.45);
  --edge: rgba(0, 229, 255, 0.25);
}

.kk-drawer-sec {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 5px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
}

.kk-drawer-sec-title {
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.1em;
  color: var(--kk-cyan);
  text-transform: uppercase;
}

.kk-drawer-row {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}

.kk-select {
  flex: 1;
  min-width: 0;
  padding: 4px 7px;
  background: #0d1530;
  color: var(--kk-text);
  font-size: 10px;
  font-weight: 700;
  --edge: rgba(0, 229, 255, 0.42);
}

.kk-powerup-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 3px;
}

.kk-powerup-grid .kk-btn {
  padding: 4px 3px;
  font-size: 10px;
}

@keyframes kk-pop {
  0% { transform: scale(1.45); opacity: 0.35; }
  100% { transform: scale(1); opacity: 1; }
}

@keyframes kk-countdown-slam {
  /* Starts at 1.6x (not 2.1x) so even the first slam frame clears the mirror. */
  0% { transform: scale(1.6) translateY(-6px); opacity: 0.15; }
  58% { transform: scale(0.92) translateY(3px); opacity: 1; }
  80% { transform: scale(1.06) translateY(-1px); opacity: 1; }
  100% { transform: scale(1) translateY(0); opacity: 1; }
}

@keyframes kk-countdown-go-burst {
  0% { transform: scale(0.45) rotate(-6deg); opacity: 0.25; }
  45% { transform: scale(1.28) rotate(2deg); opacity: 1; }
  75% { transform: scale(0.96) rotate(-1deg); opacity: 1; }
  100% { transform: scale(1.04) rotate(0deg); opacity: 1; }
}

@keyframes kk-go-ring-expand {
  0% { transform: translate(-50%, -50%) scale(0.45); opacity: 0.95; }
  100% { transform: translate(-50%, -50%) scale(2.85); opacity: 0; }
}

@keyframes kk-sl-pulse-a {
  0% { transform: scale(0.98) rotate(0deg); opacity: 0.72; }
  100% { transform: scale(1.13) rotate(1.2deg); opacity: 1; }
}

@keyframes kk-sl-pulse-b {
  0% { transform: scale(1.12) rotate(-1deg); opacity: 0.95; }
  100% { transform: scale(0.97) rotate(0.8deg); opacity: 0.55; }
}

@keyframes kk-sl-hue {
  0% { filter: hue-rotate(0deg) saturate(1.3); }
  100% { filter: hue-rotate(360deg) saturate(1.3); }
}

@keyframes kk-edge-flash {
  0% { opacity: 0.95; transform: scale(1.02); }
  100% { opacity: 0; transform: scale(1); }
}

@keyframes kk-hit-flash {
  0% { opacity: 1; }
  35% { opacity: 0.85; }
  100% { opacity: 0; }
}

@keyframes kk-pane-hit-shake {
  0%, 100% { transform: translate3d(0, 0, 0); }
  18% { transform: translate3d(-4px, 3px, 0); }
  36% { transform: translate3d(4px, -3px, 0); }
  54% { transform: translate3d(-3px, -2px, 0); }
  74% { transform: translate3d(2px, 2px, 0); }
}

@keyframes kk-final-lap-pulse {
  0% { opacity: 0.42; }
  100% { opacity: 0.95; }
}

@keyframes kk-golden-border-shimmer {
  0% {
    border-color: rgba(255, 226, 77, 0.9);
    box-shadow: inset 0 0 76px rgba(255, 212, 59, 0.55), inset 0 0 26px rgba(0, 229, 255, 0.34);
  }
  100% {
    border-color: rgba(255, 118, 226, 0.92);
    box-shadow: inset 0 0 92px rgba(255, 174, 36, 0.62), inset 0 0 32px rgba(255, 43, 214, 0.42);
  }
}

@keyframes kk-golden-border-warn {
  0% { opacity: 0.28; }
  100% { opacity: 1; }
}

@keyframes kk-callout-rise {
  0% { transform: translate(-50%, -18%) scale(0.62); opacity: 0; }
  14% { transform: translate(-50%, -50%) scale(1.12); opacity: 1; }
  26% { transform: translate(-50%, -54%) scale(1); opacity: 1; }
  74% { transform: translate(-50%, -68%) scale(1); opacity: 1; }
  100% { transform: translate(-50%, -94%) scale(0.92); opacity: 0; }
}

@keyframes kk-banner-flash {
  0% { transform: rotate(-3deg) scale(0.5); opacity: 0; }
  14% { transform: rotate(-1deg) scale(1.14); opacity: 1; }
  26% { transform: rotate(-3deg) scale(1); opacity: 1; }
  76% { transform: rotate(-3deg) scale(1); opacity: 1; }
  100% { transform: rotate(-3deg) scale(0.95) translateY(-10px); opacity: 0; }
}

@keyframes kk-threat-pulse {
  0% { transform: translateX(-50%) rotate(-3deg) scale(0.96); opacity: 0.9; }
  100% { transform: translateX(-50%) rotate(-3deg) scale(1.04); opacity: 1; }
}

@keyframes kk-threat-pulse-urgent {
  0% { transform: translateX(-50%) rotate(-3deg) scale(0.97); opacity: 0.94; }
  100% { transform: translateX(-50%) rotate(-3deg) scale(1.1); opacity: 1; }
}

@keyframes kk-reel-scroll {
  0% { background-position: 0 0; }
  100% { background-position: 0 36px; }
}

@keyframes kk-reel-blur-bob {
  0% { transform: translateY(-4px) scaleY(1.08); }
  50% { transform: translateY(4px) scaleY(0.94); }
  100% { transform: translateY(-4px) scaleY(1.08); }
}

@keyframes kk-item-lock-pop {
  0% { transform: scale(0.84); }
  45% { transform: scale(1.22); }
  74% { transform: scale(0.95); }
  100% { transform: scale(1); }
}

@keyframes kk-item-ring-expand {
  0% { transform: scale(0.86); opacity: 1; }
  100% { transform: scale(1.58); opacity: 0; }
}

@keyframes kk-item-recoil {
  0% { transform: scale(1); }
  32% { transform: scale(0.82, 1.14); }
  68% { transform: scale(1.06, 0.95); }
  100% { transform: scale(1); }
}

@keyframes kk-rank-spring {
  0% { transform: scale(0.82); }
  42% { transform: scale(1.22); }
  72% { transform: scale(0.95); }
  100% { transform: scale(1); }
}

@keyframes kk-gear-pop {
  0% { transform: scale(1); }
  38% { transform: scale(1.32) rotate(-6deg); filter: brightness(1.25); }
  100% { transform: scale(1); }
}

@keyframes kk-drift-vibe {
  0% { transform: translate3d(0, 0, 0); }
  25% { transform: translate3d(-1.4px, 0.8px, 0); }
  50% { transform: translate3d(1.4px, -0.8px, 0); }
  75% { transform: translate3d(-1px, -0.6px, 0); }
  100% { transform: translate3d(1px, 0.6px, 0); }
}

@keyframes kk-drift-overcharge-flow {
  0% { background-position: 0% 50%; }
  100% { background-position: 200% 50%; }
}

@keyframes kk-ring-pop {
  0% { transform: scale(1); }
  40% { transform: scale(1.36); color: #fff8a8; }
  100% { transform: scale(1); }
}

@keyframes kk-chain-burst {
  0% { background: rgba(255, 212, 59, 0.68); box-shadow: 0 0 22px rgba(255, 212, 59, 0.98); transform: scale(1.16); }
  100% { background: transparent; box-shadow: none; transform: scale(1); }
}

@keyframes kk-sheen-sweep {
  0% { left: -80%; }
  100% { left: 138%; }
}

@keyframes kk-gold-sheen-loop {
  0%, 58% { left: -82%; opacity: 0; }
  62% { opacity: 0.9; }
  88% { left: 138%; opacity: 0.9; }
  100% { left: 138%; opacity: 0; }
}

@keyframes kk-screen-enter {
  0% { opacity: 0; transform: translateY(12px) scale(0.985); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}

@keyframes kk-modal-pop-in {
  0% { opacity: 0; transform: scale(0.9) translateY(10px); }
  100% { opacity: 1; transform: scale(1) translateY(0); }
}

@keyframes kk-turntable-pedestal {
  0% { box-shadow: 0 0 14px rgba(0, 229, 255, 0.45), inset 0 0 8px rgba(255, 212, 59, 0.32); }
  100% { box-shadow: 0 0 24px rgba(255, 212, 59, 0.62), inset 0 0 14px rgba(0, 229, 255, 0.55); }
}

@keyframes kk-stat-step-fill {
  0% { opacity: 0.15; transform: scaleX(0.2); }
  65% { opacity: 1; transform: scaleX(1.1); }
  100% { opacity: 1; transform: scaleX(1); }
}

@keyframes kk-podium-rise {
  0% { opacity: 0; transform: translateY(44px) scale(0.92); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}

@keyframes kk-trophy-shimmer {
  0% { box-shadow: inset 0 2px 0 var(--edge), 0 3px 0 #000, 0 0 10px rgba(255, 214, 10, 0.4); }
  100% { box-shadow: inset 0 2px 0 var(--edge), 0 3px 0 #000, 0 0 26px rgba(255, 214, 10, 0.95); }
}

@keyframes kk-badge-pop-in {
  0% { opacity: 0; transform: rotate(-8deg) scale(0.5) translateY(8px); }
  70% { opacity: 1; transform: rotate(0deg) scale(1.1); }
  100% { opacity: 1; transform: rotate(-2deg) scale(1) translateY(0); }
}

@keyframes kk-flash {
  0% { opacity: 1; transform: skewX(-10deg) scale(1); }
  100% { opacity: 0.62; transform: skewX(-10deg) scale(1.05); }
}

@keyframes kk-pulse-spin {
  0% { transform: scale(0.97); }
  100% { transform: scale(1.03); }
}

@keyframes kk-bounce {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-7px); }
}

@media (max-width: 980px) {
  .kk-char-layout {
    grid-template-columns: minmax(0, 1fr) minmax(240px, 42%);
  }
  .kk-options-grid {
    grid-template-columns: 1fr;
  }
}

/* ================= SCROLLABLE MENU PANELS & TOUCH TARGETS ================= */

.kk-screen-body,
.kk-char-grid,
.kk-char-detail,
.kk-drawer-body,
.kk-menu-panel,
.kk-grid {
  touch-action: pan-y;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
}

.kk-trophy-strip {
  touch-action: pan-x;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
}

input[type='range'],
.kk-range {
  touch-action: pan-x;
}

input[type='text'],
textarea,
select {
  user-select: auto;
  -webkit-user-select: auto;
}

.kk-opt-section--wide {
  grid-column: 1 / -1;
}

/* ================= GAMEPAD / KEYBOARD FOCUS RING ================= */

/* Use the same stable ring for DOM, keyboard and controller focus. */
.kk-menu-overlay :is(.kk-gp-focus,.is-gp-focus,:focus-visible) {
  position: relative;
  z-index: 4;
  outline: 3px solid #fff !important;
  outline-offset: 1px;
  box-shadow: var(--kk-depth), 0 0 0 5px var(--light,var(--kk-cyan)), 0 0 18px var(--light,var(--kk-cyan)) !important;
}

/* ================= CONTROLLER PROMPT BAR & GLYPHS ================= */

.kk-prompt-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px 16px;
  padding: 7px 14px;
  background: rgba(6, 10, 26, 0.88);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.05em;
  color: var(--kk-muted);
  flex-shrink: 0;
  --edge: rgba(0, 229, 255, 0.34);
}

.kk-prompt-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

.kk-prompt-label {
  color: var(--kk-text);
  text-transform: uppercase;
}

.kk-prompt-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  background: rgba(8, 22, 46, 0.9);
  color: var(--kk-cyan);
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  --edge: rgba(0, 229, 255, 0.55);
}

.kk-prompt-badge.is-connected {
  --edge: var(--kk-green);
  color: #a8ffc5;
  background: rgba(8, 38, 22, 0.9);
}

.kk-glyph {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 22px;
  padding: 0 7px;
  background: linear-gradient(180deg, rgba(24, 42, 86, 0.96), rgba(10, 18, 42, 0.98));
  color: #f3f7ff;
  font-family: var(--kk-font-mono);
  font-size: 11px;
  font-weight: 900;
  line-height: 1;
  letter-spacing: 0.02em;
  white-space: nowrap;
  --edge: rgba(0, 229, 255, 0.6);
}

.kk-glyph--xbox {
  --edge: #38ff7a;
  background: linear-gradient(180deg, #1b5c30 0%, #0d321a 100%);
  color: #c8ffda;
}

.kk-glyph--ps,
.kk-glyph--playstation {
  --edge: #63abff;
  background: linear-gradient(180deg, #1e3b82 0%, #0e1d47 100%);
  color: #dceeff;
}

.kk-glyph--nintendo {
  --edge: #ff5c7c;
  background: linear-gradient(180deg, #7d1d32 0%, #440d1a 100%);
  color: #ffd9e1;
}

.kk-glyph--generic {
  --edge: var(--kk-cyan);
  background: linear-gradient(180deg, #124861 0%, #082334 100%);
  color: #c2f8ff;
}

.kk-glyph--key,
.kk-glyph--touch {
  border-radius: 2px;
  --edge: rgba(168, 188, 226, 0.65);
  background: linear-gradient(180deg, #25345c 0%, #131c36 100%);
  color: #f3f7ff;
}

/* ================= CONTROLLER HOT-PLUG TOAST ================= */

.kk-controller-toast-host {
  position: absolute;
  top: max(14px, env(safe-area-inset-top));
  left: 50%;
  transform: translateX(-50%);
  z-index: 50;
  pointer-events: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.kk-controller-toast {
  position: absolute;
  top: max(14px, env(safe-area-inset-top));
  left: 50%;
  transform: translate(-50%, -18px) scale(0.95);
  opacity: 0;
  pointer-events: none;
  z-index: 50;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  max-width: min(460px, calc(100vw - 28px));
  padding: 9px 16px;
  background: rgba(8, 14, 34, 0.95);
  color: var(--kk-text);
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: opacity 0.22s ease, transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
  --edge: var(--kk-cyan);
}

.kk-controller-toast.is-visible {
  opacity: 1;
  transform: translate(-50%, 0) scale(1);
}

.kk-controller-toast-host .kk-controller-toast {
  position: relative;
  top: auto;
  left: auto;
  transform: translateY(-10px) scale(0.96);
}

.kk-controller-toast-host .kk-controller-toast.is-visible {
  transform: translateY(0) scale(1);
}

.kk-controller-toast--xbox {
  --edge: var(--kk-green);
}

.kk-controller-toast--ps,
.kk-controller-toast--playstation {
  --edge: #63abff;
}

.kk-controller-toast--nintendo {
  --edge: #ff5c7c;
}

.kk-controller-toast--touch {
  --edge: var(--kk-gold);
}

/* ================= LIVE CONTROLLER DIAGNOSTIC TESTER ================= */

.kk-ctrl-tester {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 12px;
  background: rgba(6, 10, 24, 0.84);
  --edge: rgba(0, 229, 255, 0.34);
}

.kk-ctrl-device-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.kk-ctrl-device-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 9px;
  background: rgba(14, 22, 48, 0.86);
  font-size: 11px;
  font-weight: 800;
  --edge: rgba(255, 255, 255, 0.14);
}

.kk-ctrl-led {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: rgba(158, 176, 214, 0.35);
  margin-right: 6px;
  flex-shrink: 0;
}

.kk-ctrl-led.is-connected {
  background: var(--kk-green);
  box-shadow: 0 0 8px rgba(56, 255, 122, 0.85);
}

.kk-ctrl-tester-grid {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.kk-ctrl-stick-pad {
  position: relative;
  width: 72px;
  height: 72px;
  border-radius: 50%;
  background: radial-gradient(circle at 50% 50%, rgba(0, 229, 255, 0.14), rgba(4, 8, 20, 0.94));
  border: 2px solid rgba(0, 229, 255, 0.5);
  flex-shrink: 0;
  overflow: hidden;
}

.kk-ctrl-stick-pad::before,
.kk-ctrl-stick-pad::after {
  content: '';
  position: absolute;
  background: rgba(0, 229, 255, 0.24);
  pointer-events: none;
}

.kk-ctrl-stick-pad::before {
  left: 50%;
  top: 6px;
  bottom: 6px;
  width: 1px;
  transform: translateX(-50%);
}

.kk-ctrl-stick-pad::after {
  top: 50%;
  left: 6px;
  right: 6px;
  height: 1px;
  transform: translateY(-50%);
}

.kk-ctrl-stick-deadzone {
  position: absolute;
  left: 50%;
  top: 50%;
  border-radius: 50%;
  border: 1px dashed rgba(255, 212, 59, 0.45);
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.kk-ctrl-stick-dot {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 12px;
  height: 12px;
  margin-left: -6px;
  margin-top: -6px;
  border-radius: 50%;
  background: var(--kk-gold);
  border: 2px solid #ffffff;
  box-shadow: 0 0 10px rgba(255, 212, 59, 0.9);
  will-change: transform;
}

.kk-ctrl-meters {
  flex: 1;
  min-width: 140px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.kk-ctrl-meter-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-family: var(--kk-font-mono);
  font-size: 10px;
  font-weight: 800;
  color: var(--kk-muted);
}

.kk-ctrl-meter-label {
  width: 44px;
  flex-shrink: 0;
  text-transform: uppercase;
}

.kk-ctrl-meter-track {
  position: relative;
  flex: 1;
  height: 8px;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.16);
  overflow: hidden;
}

.kk-ctrl-meter-fill {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 0%;
  border-radius: 2px;
  background: linear-gradient(90deg, var(--kk-cyan), var(--kk-gold));
}

.kk-ctrl-buttons-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.kk-ctrl-btn-chip {
  padding: 3px 7px;
  background: rgba(16, 24, 52, 0.85);
  color: var(--kk-muted);
  font-family: var(--kk-font-mono);
  font-size: 10px;
  font-weight: 800;
  --edge: rgba(158, 176, 214, 0.3);
}

.kk-ctrl-btn-chip.is-pressed {
  --edge: var(--kk-gold);
  background: rgba(255, 212, 59, 0.24);
  color: var(--kk-gold);
}

/* ================= ON-SCREEN TOUCH CONTROLS OVERLAY ================= */

.kk-touch-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 16;
  display: none;
  touch-action: none;
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
}

.kk-touch-overlay.is-visible {
  display: block;
}

/* Keep the mirror lane clear. The corner keys share a baseline with the telemetry. */
.kk-touch-topbar {
  position: absolute;
  top: max(8px, env(safe-area-inset-top));
  left: max(10px, env(safe-area-inset-left));
  display: flex;
  gap: 4px;
}

.kk-touch-overlay button {
  --edge: #6bcfff;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0;
  pointer-events: auto;
  touch-action: none;
  border: 2px solid #000;
  border-radius: 2px;
  box-shadow: inset 0 3px var(--edge), var(--kk-shadow);
  background: linear-gradient(165deg, #25365df5, #10162cea);
  color: #fff;
  text-shadow: 1px 2px #000;
  font-size: 11px;
  letter-spacing: .045em;
  cursor: pointer;
}

.kk-touch-overlay .kk-touch-util-btn {
  min-width: 44px;
  min-height: 38px;
  padding: 0 8px;
  font-size: 10px;
}
.kk-touch-util-icon { display: flex; font-size: 14px; }
.kk-touch-topbar .kk-touch-util-btn:first-child { --edge: var(--kk-gold); }

.kk-touch-left, .kk-touch-right {
  position: absolute;
  bottom: max(16px, env(safe-area-inset-bottom));
  touch-action: none;
}
.kk-touch-left { left: max(14px, env(safe-area-inset-left)); }
.kk-touch-right { right: max(14px, env(safe-area-inset-right)); }

/* Virtual Analog Thumbstick */
.kk-touch-stick-zone {
  width: 188px;
  height: 188px;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: auto;
  touch-action: none;
  border-radius: 50%;
}

.kk-touch-stick-base {
  position: relative;
  width: 162px;
  height: 162px;
  border-radius: 50%;
  background: radial-gradient(circle at 50% 50%, rgba(12, 24, 56, 0.72) 0%, rgba(6, 10, 24, 0.84) 72%, rgba(0, 229, 255, 0.14) 100%);
  border: 2.5px solid rgba(0, 229, 255, 0.62);
  box-shadow: 0 0 22px rgba(0, 229, 255, 0.24), inset 0 0 18px rgba(0, 0, 0, 0.65);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  transition: border-color 0.1s ease, box-shadow 0.1s ease;
}

.kk-touch-stick-zone.is-active .kk-touch-stick-base {
  border-color: var(--kk-gold);
  box-shadow: 0 0 28px rgba(255, 212, 59, 0.42), inset 0 0 18px rgba(0, 229, 255, 0.18);
}

.kk-touch-stick-ring {
  position: absolute;
  inset: 14px;
  border-radius: 50%;
  border: 1.5px dashed rgba(0, 229, 255, 0.34);
}

.kk-touch-stick-cross-h {
  position: absolute;
  left: 20px;
  right: 20px;
  top: 50%;
  height: 1px;
  background: rgba(0, 229, 255, 0.28);
}

.kk-touch-stick-cross-v {
  position: absolute;
  top: 26px;
  bottom: 26px;
  left: 50%;
  width: 1px;
  background: rgba(0, 229, 255, 0.2);
}

.kk-touch-stick-arrow {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  font-size: 13px;
  font-weight: 900;
  color: rgba(0, 229, 255, 0.62);
}

.kk-touch-stick-arrow--l { left: 10px; }
.kk-touch-stick-arrow--r { right: 10px; }

.kk-touch-stick-puck {
  width: 64px;
  height: 64px;
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #7ff8ff 0%, #00b8e6 50%, #09355c 100%);
  border: 3px solid #ffffff;
  box-shadow: 0 0 18px rgba(0, 229, 255, 0.72), 0 4px 12px rgba(0, 0, 0, 0.65);
  transform: translate3d(0px, 0px, 0px);
  transition: transform 0.09s ease-out, background 0.1s ease, box-shadow 0.1s ease;
  will-change: transform;
  pointer-events: none;
}

.kk-touch-stick-zone.is-active .kk-touch-stick-puck {
  transition: none;
  background: radial-gradient(circle at 35% 30%, #fff6a8 0%, #ffd43b 52%, #b85c00 100%);
  box-shadow: 0 0 24px rgba(255, 212, 59, 0.9), 0 4px 12px rgba(0, 0, 0, 0.65);
}

/* A single captured strip spans both pads and the narrow seam between them. */
.kk-touch-steer-pads {
  display: flex;
  gap: 5px;
  touch-action: none;
  pointer-events: auto;
}

.kk-touch-steer-pad {
  width: clamp(76px, 13vw, 146px);
  height: clamp(78px, 24vh, 120px);
  flex-direction: column;
}
.kk-touch-steer-glyph {
  color: var(--kk-cyan);
  display: flex;
  font-size: clamp(28px, 5vw, 42px);
  filter: drop-shadow(2px 2px #000);
}
.kk-touch-steer-sub { font-size: 10px; letter-spacing: .12em; }

/* Drift sits at the thumb's resting point. The item key is above and inboard. */
.kk-touch-right {
  display: grid;
  grid-template-columns: clamp(72px, 10vw, 100px) clamp(96px, 15vw, 140px);
  grid-template-rows: clamp(48px, 13vh, 66px) clamp(68px, 21vh, 112px);
  grid-template-areas: "item rear" "brake drift";
  gap: 10px;
}

.is-manual .kk-touch-right {
  grid-template-columns: clamp(62px, 10vw, 90px) clamp(90px, 14vw, 120px) clamp(68px, 11vw, 98px);
  grid-template-areas: "item rear rear" "brake drift gas";
}
.kk-touch-overlay button[hidden] { display: none; }
.kk-touch-btn { flex-direction: column; min-width: 0; }
.kk-touch-btn-label { font-size: clamp(12px, 1.8vw, 18px); }
.kk-touch-btn-sub {
  font-size: clamp(9px, 1.25vw, 12px);
  color: #d7e6ff;
  max-width: 96%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.kk-touch-right .kk-touch-btn--rear {
  grid-area: rear;
  justify-self: end;
  width: 68px;
  --edge: #889bca;
}
.kk-touch-btn--rear .kk-touch-btn-label { font-size: 11px; }
.kk-touch-right .kk-touch-btn--item { grid-area: item; --edge: #ff67e1; }
.kk-touch-right .kk-touch-btn--item.has-item {
  --edge: #ffb0fd;
  background: linear-gradient(#af1f87, #531963);
}
.kk-touch-right .kk-touch-btn--brake {
  grid-area: brake;
  --edge: #ff5d72;
  align-self: end;
  height: 80%;
}
.kk-touch-right .kk-touch-btn--gas { grid-area: gas; --edge: #47ff97; }
.kk-touch-right .kk-touch-btn--drift {
  grid-area: drift;
  --edge: #ffe98c;
  background: linear-gradient(165deg, #ffd64a, #ff9b1a);
  color: #100e24;
  text-shadow: 0 1px #ffffff80;
}
.kk-touch-btn--drift .kk-touch-btn-label { font-size: clamp(16px, 2.6vw, 25px); font-style: italic; }
.kk-touch-btn--drift .kk-touch-btn-sub { color: inherit; letter-spacing: .14em; }

.kk-touch-overlay button.is-active,
.kk-touch-overlay .kk-touch-util-btn:active {
  background: #14213f;
  color: var(--edge);
  box-shadow: inset 0 0 0 3px var(--edge), 1px 1px #000;
  transform: translateY(2px);
  text-shadow: 1px 2px #000;
}
.kk-touch-right .tier-1 { --edge: #16f0ff; }
.kk-touch-right .tier-2 { --edge: #39ff8b; }
.kk-touch-right .tier-3 { --edge: #ffdd39; background: #a21c19; color: #ffeb81; text-shadow: 1px 2px #000; }

/* ================= SUBTLE TOUCHPAD STEER ARC INDICATOR ================= */

.kk-touchpad-arc {
  position: absolute;
  bottom: max(14px, env(safe-area-inset-bottom));
  left: 50%;
  transform: translateX(-50%) translateY(8px);
  width: 172px;
  padding: 5px 10px 7px;
  background: rgba(6, 10, 26, 0.84);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  opacity: 0;
  pointer-events: none;
  z-index: 15;
  transition: opacity 0.2s ease, transform 0.2s ease;
  --edge: rgba(0, 229, 255, 0.48);
}

@media (min-width: 820px) and (min-height: 500px) {
  .kk-ui-root:not(.kk-has-touch-controls) .kk-touchpad-arc {
    bottom: 48px;
  }
}

.kk-touchpad-arc.is-active {
  opacity: 1;
  transform: translateX(-50%) translateY(0);
}

.kk-touchpad-arc-label {
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.14em;
  color: var(--kk-cyan);
  line-height: 1;
}

.kk-touchpad-arc-track {
  position: relative;
  width: 100%;
  height: 7px;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.12);
  overflow: visible;
}

.kk-touchpad-arc-center {
  position: absolute;
  left: 50%;
  top: -2px;
  bottom: -2px;
  width: 2px;
  transform: translateX(-50%);
  background: rgba(255, 255, 255, 0.5);
  border-radius: 2px;
}

.kk-touchpad-arc-fill {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 0%;
  border-radius: 2px;
  background: linear-gradient(90deg, var(--kk-cyan), var(--kk-gold));
  box-shadow: 0 0 10px rgba(0, 229, 255, 0.8);
}

.kk-touchpad-arc-needle {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: var(--kk-gold);
  border: 2px solid #ffffff;
  box-shadow: 0 0 10px rgba(255, 212, 59, 0.9);
  transform: translate(-50%, -50%);
}

/* The item, time, map and speed stay above the two thumb zones. */
.kk-has-touch-controls .kk-hud-grid.players-1 .kk-hud-tl {
  top: calc(max(8px, env(safe-area-inset-top)) + 46px);
  left: max(10px, env(safe-area-inset-left));
}
.kk-has-touch-controls .kk-minimap-box:not(.is-split) {
  top: 178px;
  left: max(10px, env(safe-area-inset-left));
  bottom: auto;
  width: 120px;
  height: 120px;
}
.kk-has-touch-controls .kk-hud-grid.players-1 .kk-hud-br {
  top: calc(max(14px, env(safe-area-inset-top)) + 115px);
  right: max(14px, env(safe-area-inset-right));
  bottom: auto;
  transform: scale(.86);
  transform-origin: top right;
}
@media (max-width: 760px), (max-height: 500px) {
  .kk-touch-util-label { display: none; }
  .kk-touch-overlay .kk-touch-util-btn { width: 40px; min-width: 40px; min-height: 36px; }
  .kk-touch-steer-pad { width: min(14vw, 108px); }
  .kk-touch-stick-zone { width: 134px; height: 134px; }
  .kk-touch-stick-base { width: 120px; height: 120px; }
  .kk-touch-stick-puck { width: 44px; height: 44px; }
  .kk-touch-right { gap: 7px; }
}
@media (max-width: 520px) {
  .kk-touch-left { left: max(6px, env(safe-area-inset-left)); }
  .kk-touch-right { right: max(8px, env(safe-area-inset-right)); }
  .kk-touch-right, .is-manual .kk-touch-right {
    grid-template-columns: 18vw 23vw;
    grid-template-rows: 55px 80px;
  }
  .is-manual .kk-touch-right {
    grid-template-areas: "item rear" "drift gas" "brake brake";
    grid-template-rows: 50px 74px 45px;
  }
  .is-manual .kk-touch-btn--brake { height: 100%; flex-direction: row; }
  .kk-touch-steer-pad { width: 20vw; }
  .kk-touch-right .kk-touch-btn--drift .kk-touch-btn-label { font-size: 13px; }
  .kk-touch-topbar { gap: 2px; left: 5px; }
  .kk-touch-overlay .kk-touch-util-btn { width: 11vw; min-width: 0; }
}

@media (pointer: coarse) {
  .kk-btn {
    min-height: 44px;
  }
  .kk-btn-sm {
    min-height: 36px;
  }
  .kk-select {
    min-height: 38px;
    font-size: 12px;
  }
  .kk-opt-row {
    min-height: 40px;
  }
}

/* ================= RESPONSIVE: PHONE PORTRAIT (max-width: 640px) ================= */

@media (max-width: 640px) {
  .kk-screen-shell {
    padding: max(10px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) max(10px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left));
    gap: 8px;
  }

  .kk-screen-header {
    flex-wrap: wrap;
    gap: 8px;
  }

  .kk-screen-footer {
    flex-wrap: wrap;
    gap: 8px;
  }

  .kk-char-layout {
    grid-template-columns: 1fr;
    grid-template-rows: auto 1fr;
    overflow-y: auto;
    touch-action: pan-y;
  }

  .kk-char-grid {
    grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
    max-height: 44vh;
  }

  .kk-cards-grid {
    grid-template-columns: 1fr;
  }

  .kk-keybind-grid {
    grid-template-columns: 1fr;
  }

  .kk-opt-row {
    flex-wrap: wrap;
    gap: 6px;
  }

  .kk-range {
    width: 132px;
  }

  .kk-prompt-bar {
    padding: 6px 10px;
    gap: 6px 10px;
    font-size: 10px;
  }

  /* Compact Racing HUD on Phone Portrait */
  .kk-hud-grid.players-1 .kk-hud-tl {
    top: max(8px, env(safe-area-inset-top));
    left: 8px;
    transform: scale(0.7);
    transform-origin: top left;
  }

  .kk-hud-grid.players-1 .kk-hud-tr {
    top: max(8px, env(safe-area-inset-top));
    right: 8px;
    transform: scale(0.7);
    transform-origin: top right;
  }

  .kk-minimap-box:not(.is-split) {
    bottom: max(12px, env(safe-area-inset-bottom));
    left: 8px;
    width: 96px;
    height: 96px;
  }

  .kk-hud-grid.players-1 .kk-hud-br {
    bottom: max(12px, env(safe-area-inset-bottom));
    right: 8px;
    transform: scale(0.74);
    transform-origin: bottom right;
  }

  .kk-has-touch-controls .kk-minimap-box:not(.is-split) {
    top: 138px;
    left: 8px;
    bottom: auto;
    width: 80px;
    height: 80px;
  }

  .kk-has-touch-controls .kk-hud-grid.players-1 .kk-hud-br {
    top: auto;
    bottom: calc(214px + env(safe-area-inset-bottom));
    right: 8px;
    transform: scale(0.76);
    transform-origin: bottom right;
  }

  .kk-has-touch-controls .kk-hud-grid.players-1 .kk-hud-tc {
    top: calc(15.5% + 10px);
    transform: translateX(-50%) scale(0.84);
    transform-origin: top center;
  }

  .kk-has-touch-controls .kk-hud-grid.players-1 .kk-callout-anchor {
    top: calc(15.5% + 66px);
    transform: translateX(-50%) scale(0.78);
    transform-origin: top center;
  }

}

@media (max-height: 500px) {
  .kk-screen-shell > .kk-tabs, .kk-battle-filters {
    flex-wrap: nowrap;
    touch-action: pan-x;
    overflow-x: auto;
    padding: 2px 3px 4px;
    scrollbar-width: thin;
  }
  .kk-battle-filters .kk-tabs { flex-wrap: nowrap; }
  .kk-screen-shell > .kk-tabs > button, .kk-battle-filters .kk-tabs { flex: none; }
  .kk-screen-header { flex-wrap: nowrap; gap: 6px; padding-bottom: 4px; }
  .kk-screen-header .kk-tabs { gap: 4px; }
  .kk-screen-header .kk-btn-sm, .kk-battle-filters .kk-btn-sm { padding-inline: 7px; }
  .kk-screen-header .kk-screen-sub { font-size: 11px; }
  .kk-modal-center .kk-prompt-bar { display: none; }
  .kk-cards-grid { gap: 8px; }
  .kk-card { padding: 8px; gap: 5px; }
  .kk-card-meta { font-size: 11px; gap: 3px; }
  .kk-podium-stage { padding: 2px 0 8px; }
  .kk-podium-anchor, .kk-podium-slot canvas { width: min(27vh, 116px); height: min(27vh, 116px); }
  .kk-trophy-bottom .kk-prompt-bar { display: none; }
  .kk-modal-center { padding: 10px; gap: 6px; }
  .kk-modal-center > * { flex-shrink: 0; }
  .kk-screen-footer .kk-prompt-bar { display: none; }
  .kk-screen-footer .kk-btn { padding: 7px 10px; font-size: 11px; }
}
@media (max-width: 760px) {
  .kk-screen-footer .kk-prompt-bar { display: none; }
  .kk-screen-footer .kk-btn { padding: 6px 8px; font-size: 10px; }
  .kk-screen-title { font-size: 19px; }
  .kk-trophy-bar { flex-wrap: wrap; padding: 8px; gap: 5px; }
  .kk-trophy-bar > div:nth-child(2) { order: 2; }
  .kk-trophy-bar > div:first-child { flex: 1; }
  .kk-trophy-bar .kk-btn { padding: 6px; font-size: 11px; }
  .kk-trophy-bar .kk-pill { font-size: 10px; padding: 3px 6px; }
  .kk-trophy-bottom { padding: 8px; }
  .kk-podium-stage {
  position: relative;
  width: fit-content;
  max-width: 100%;
  margin: auto; gap: 6px; }
  .kk-podium-block { padding: 4px 2px; }
}

/* ================= RESPONSIVE: PHONE LANDSCAPE (max-height: 500px) ================= */

@media (max-height: 500px) and (orientation: landscape) {
  .kk-pack-bar {
    padding: 6px 10px;
    gap: 6px;
  }

  .kk-screen-shell {
    padding: 8px max(14px, env(safe-area-inset-right)) 8px max(14px, env(safe-area-inset-left));
    gap: 6px;
  }

  .kk-screen-title {
    font-size: 20px;
  }

  .kk-char-layout {
    grid-template-columns: minmax(0, 1fr) 40%;
    grid-template-rows: minmax(0, 1fr);
    gap: 10px;
  }

  .kk-char-grid {
    max-height: none;
  }

  .kk-char-detail {
    padding: 8px;
    gap: 8px;
  }

  .kk-char-showcase {
    --stage: clamp(72px, 30vh, 150px);
    padding: 6px;
    gap: 4px;
  }

  .kk-char-showname {
    font-size: 18px;
  }

  .kk-screen-title {
    padding: 3px 14px 4px 18px;
    border-width: 3px;
  }

  .kk-prompt-bar {
    padding: 4px 10px;
    gap: 6px 10px;
    font-size: 10px;
  }

  /* Compact Landscape Racing HUD (Zero Overlap at 844x390 & 667x375!) */
  .kk-hud-grid.players-1 .kk-hud-tl {
    top: 6px;
    left: max(10px, env(safe-area-inset-left));
    transform: scale(0.68);
    transform-origin: top left;
  }

  .kk-hud-grid.players-1 .kk-hud-tr {
    top: 6px;
    right: max(10px, env(safe-area-inset-right));
    transform: scale(0.7);
    transform-origin: top right;
  }

  .kk-has-touch-controls .kk-minimap-box:not(.is-split) {
    top: 130px;
    left: max(10px, env(safe-area-inset-left));
    bottom: auto;
    width: clamp(54px, 20vh, 82px);
    height: clamp(54px, 20vh, 82px);
  }

  .kk-has-touch-controls .kk-hud-grid.players-1 .kk-hud-br {
    top: 88px;
    right: max(10px, env(safe-area-inset-right));
    bottom: auto;
    transform: scale(0.66);
    transform-origin: top right;
  }

  .kk-has-touch-controls .kk-hud-grid.players-1 .kk-hud-tc {
    top: calc(15.5% + 6px);
    transform: translateX(-50%) scale(0.78);
    transform-origin: top center;
  }

  .kk-has-touch-controls .kk-hud-grid.players-1 .kk-callout-anchor {
    top: calc(15.5% + 54px);
    transform: translateX(-50%) scale(0.72);
    transform-origin: top center;
  }

  .kk-touchpad-arc {
    bottom: 8px;
    width: 144px;
    padding: 4px 8px 5px;
  }
}
/* Fit a complete eight-kart field alongside the podium or below record chips. */
.kk-menu-overlay .kk-standings {
  --coin: clamp(38px,5.7vh,56px);
  gap: clamp(5px,.85vh,10px);
  padding-inline: 6px;
}
.kk-menu-overlay .kk-standing {
  grid-template-columns: var(--coin) var(--coin) minmax(0,1fr) auto auto;
  min-height: 0;
  padding: 2px 12px 2px 5px;
  border: 2px solid var(--kk-ink);
  background: var(--kk-sheen), var(--kk-panel);
  color: #fff;
  box-shadow: inset 0 1px #879bff,0 3px var(--kk-ink);
}
.kk-menu-overlay .kk-standing.is-human {
  margin: 0;
  outline: 2px solid var(--kk-gold);
  outline-offset: 0;
  background: var(--kk-sheen), linear-gradient(115deg,#6d217e,#323788 44%,#104b83);
  box-shadow: 0 0 12px #ffc42288;
}
.kk-menu-overlay .kk-standing-points.is-plain { background: #163064; color: var(--kk-cyan); }
.kk-menu-overlay .kk-standing :is(.kk-rank-badge,.kk-standing-portrait) {
  width: var(--coin);
  height: var(--coin);
  border-width: 2px;
}
.kk-menu-overlay .kk-standing .kk-rank-badge b { font-size: calc(var(--coin) * .5); }
.kk-menu-overlay .kk-standing .kk-rank-badge i {
  margin-top: calc(var(--coin) * .24);
  font-size: calc(var(--coin) * .22);
}
.kk-menu-overlay .kk-badge-burst-row { margin: 0 0 10px; gap: 8px; }
.kk-menu-overlay .kk-badge-burst { font-size: clamp(12px,1.9vh,19px); padding: 5px 12px; }
@media (min-width: 1150px) {
  [data-screen="cupPodium"] .kk-screen-body {
    display: grid;
    grid-template-columns: minmax(540px,1fr) 1.1fr;
    align-items: center;
    align-content: center;
    gap: 16px;
  }
  [data-screen="cupPodium"] .kk-badge-burst-row { grid-column: 1 / -1; }
  .kk-menu-overlay .kk-standings.is-compact { width: 100%; }
}
@media (max-width: 1100px) {
  .kk-battle-filters { justify-content: start; }
  .kk-menu-overlay .kk-opt-row { flex-wrap: wrap; }
  .kk-menu-overlay .kk-trophy-bar .kk-screen-sub { display: none; }
  .kk-menu-overlay .kk-trophy-bar > div:last-child { max-width: 50%; }
}
@media (max-width: 780px), (max-height: 510px) {
  .kk-menu-overlay .kk-screen-shell { gap: 5px; padding: 9px; }
  .kk-menu-overlay .kk-screen-header { padding: 5px; flex-wrap: wrap; gap: 5px; }
  .kk-screen-header .kk-screen-sub, .kk-session, .kk-screen-footer .kk-prompt-bar { display: none; }
  .kk-menu-overlay .kk-screen-title { font-size: clamp(14px,3vw,19px); }
  .kk-menu-overlay .kk-screen-header .kk-btn { padding: 5px 8px; font-size: 10px; }
  .kk-menu-overlay .kk-screen-footer { padding-top: 0; gap: 3px; }
  .kk-screen-footer .kk-btn-primary { margin-left: auto; }
  .kk-menu-overlay .kk-standing { gap: 4px; padding-inline: 3px; }
  .kk-menu-overlay .kk-standing-name { font-size: 12px; }
  .kk-menu-overlay .kk-standing-points { font-size: 11px; padding: 2px; }
  .kk-menu-overlay .kk-trophy-bar { padding: 5px; }
  .kk-menu-overlay .kk-trophy-bottom { gap: 2px; }
  .kk-menu-overlay .kk-trophy-bar > div:last-child .kk-pill:not(:first-child) { display: none; }
  .kk-menu-overlay .kk-rules-bubble { font-size: 11px; padding: 4px; }
  .kk-menu-overlay .kk-mode-tabs .kk-btn { font-size: 11px; padding: 5px; }
  .kk-menu-overlay .kk-battle-filters { padding: 6px; }
  .kk-menu-overlay .kk-char-showcase { --stage: min(45vh,100%); }
}
@media (max-width: 640px) {
  .kk-menu-overlay .kk-split-settings, .kk-menu-overlay .kk-keybind-grid {
    grid-template-columns: minmax(0,1fr);
  }
  .kk-menu-overlay .kk-options-grid { grid-template-columns: minmax(0,1fr); }
  .kk-menu-overlay .kk-cards-grid { grid-template-columns: minmax(0,1fr); }
}
@media (prefers-reduced-motion: reduce) {
  .kk-menu-overlay *, .kk-menu-overlay *::before, .kk-menu-overlay *::after {
    transition: none !important;
    animation: none !important;
  }
}
`;

export function injectArcadeStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ELEMENT_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = CSS_TEXT;
  document.head.appendChild(style);
}
