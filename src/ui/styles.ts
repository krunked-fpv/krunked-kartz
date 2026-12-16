// ============================================================================
// KRUNKED KARTZ — CRISP RETRO ARCADE DESIGN SYSTEM & RESPONSIVE STYLESHEET
// Zero external CDN / Google Font requests. Crisp 1280x720 & 1920x1080 layouts.
// ============================================================================

const STYLE_ELEMENT_ID = 'krunked-kartz-styles';

const CSS_TEXT = /* css */ `
:root {
  --kk-bg: #060914;
  --kk-panel: rgba(11, 16, 36, 0.88);
  --kk-panel-solid: #0c1228;
  --kk-panel-hi: rgba(20, 30, 62, 0.94);
  --kk-border: rgba(0, 229, 255, 0.36);
  --kk-border-gold: rgba(255, 212, 59, 0.72);
  --kk-cyan: #00e5ff;
  --kk-gold: #ffd43b;
  --kk-pink: #ff2bd6;
  --kk-green: #38ff7a;
  --kk-red: #ff3b5c;
  --kk-orange: #ff8c24;
  --kk-text: #f3f7ff;
  --kk-muted: #9eb0d6;
  --kk-font-ui: 'Segoe UI', system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
  --kk-font-mono: 'Cascadia Mono', 'Consolas', 'Courier New', monospace;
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
  overscroll-behavior: none;
  touch-action: none;
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
  background: var(--kk-bg);
  color: var(--kk-text);
  font-family: var(--kk-font-ui);
  font-size: 14px;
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
}

.kk-pixel {
  image-rendering: pixelated;
  image-rendering: crisp-edges;
}

/* ================= BUTTONS & CONTROLS ================= */

.kk-btn {
  position: relative;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 10px 18px;
  border-radius: 8px;
  border: 2px solid rgba(0, 229, 255, 0.45);
  background: linear-gradient(180deg, rgba(24, 38, 82, 0.94) 0%, rgba(12, 18, 42, 0.96) 100%);
  color: var(--kk-text);
  font-family: var(--kk-font-ui);
  font-weight: 800;
  font-size: 13px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  cursor: pointer;
  pointer-events: auto;
  transition: transform 0.1s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.14s ease, box-shadow 0.14s ease, background 0.14s ease;
  box-shadow: 0 3px 0 rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.14);
}

.kk-btn::before {
  content: '';
  position: absolute;
  top: -30%;
  left: -75%;
  width: 48%;
  height: 165%;
  background: linear-gradient(
    110deg,
    rgba(255, 255, 255, 0) 0%,
    rgba(255, 255, 255, 0.32) 48%,
    rgba(255, 255, 255, 0) 100%
  );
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

.kk-btn:hover:not(:disabled),
.kk-btn:focus-visible:not(:disabled) {
  outline: none;
  border-color: var(--kk-gold);
  box-shadow: 0 0 18px rgba(0, 229, 255, 0.42), 0 4px 0 rgba(0, 0, 0, 0.65);
  transform: translateY(-2px) scale(1.015);
  background: linear-gradient(180deg, rgba(35, 56, 118, 0.98) 0%, rgba(16, 26, 62, 0.98) 100%);
}

.kk-btn:active:not(:disabled) {
  transform: translateY(1px) scale(0.955);
  box-shadow: 0 1px 0 rgba(0, 0, 0, 0.6);
  transition-duration: 0.05s;
}

.kk-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.kk-btn-primary {
  border-color: var(--kk-gold);
  background: linear-gradient(180deg, #ffbe1a 0%, #e67e00 100%);
  color: #0b0e1c;
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.35);
}

.kk-btn-primary:hover:not(:disabled),
.kk-btn-primary:focus-visible:not(:disabled) {
  border-color: #ffffff;
  background: linear-gradient(180deg, #ffd84a 0%, #ff9b1a 100%);
  box-shadow: 0 0 22px rgba(255, 212, 59, 0.55), 0 3px 0 rgba(0, 0, 0, 0.6);
  color: #060812;
}

.kk-btn-cyan {
  border-color: var(--kk-cyan);
  background: linear-gradient(180deg, #00c4e8 0%, #007ea8 100%);
  color: #04101d;
}

.kk-btn-cyan:hover:not(:disabled),
.kk-btn-cyan:focus-visible:not(:disabled) {
  border-color: #ffffff;
  background: linear-gradient(180deg, #33efff 0%, #00a5d6 100%);
  color: #04101d;
}

.kk-btn-danger {
  border-color: rgba(255, 59, 92, 0.72);
  background: linear-gradient(180deg, rgba(168, 22, 54, 0.95) 0%, rgba(92, 12, 32, 0.98) 100%);
}

.kk-btn-danger:hover:not(:disabled) {
  border-color: #ff8aa0;
  background: linear-gradient(180deg, rgba(214, 34, 72, 0.98) 0%, rgba(128, 16, 44, 0.98) 100%);
}

.kk-btn-sm {
  padding: 6px 11px;
  font-size: 11px;
  border-radius: 6px;
}

.kk-btn-active {
  border-color: var(--kk-gold) !important;
  box-shadow: 0 0 12px rgba(255, 212, 59, 0.42), inset 0 0 10px rgba(255, 212, 59, 0.18) !important;
  background: linear-gradient(180deg, rgba(64, 52, 16, 0.96) 0%, rgba(34, 24, 10, 0.98) 100%) !important;
  color: var(--kk-gold) !important;
}

.kk-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  white-space: nowrap;
  flex-shrink: 0;
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(8, 14, 32, 0.85);
  color: var(--kk-text);
}

.kk-pill-vr { border-color: #ff2bd6; color: #ff85ea; background: rgba(65, 10, 58, 0.78); }
.kk-pill-super16 { border-color: #38ff7a; color: #7dffaa; background: rgba(10, 56, 28, 0.78); }
.kk-pill-advance { border-color: #ff7b29; color: #ffb37d; background: rgba(66, 28, 10, 0.78); }
.kk-pill-ultra64 { border-color: #00e5ff; color: #7af2ff; background: rgba(8, 44, 68, 0.78); }

.kk-medal-master { color: #ff7dff; border-color: #ff4df0; background: rgba(66, 12, 74, 0.88); }
.kk-medal-gold { color: #ffd43b; border-color: #ffd43b; background: rgba(74, 54, 8, 0.88); }
.kk-medal-silver { color: #e2ecff; border-color: #b8cae6; background: rgba(36, 46, 68, 0.88); }
.kk-medal-bronze { color: #ffb278; border-color: #d97a38; background: rgba(66, 32, 14, 0.88); }
.kk-medal-none { color: #7f8fb0; border-color: rgba(127, 143, 176, 0.35); background: rgba(16, 22, 40, 0.7); }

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

.kk-pane-flash.flash-hit {
  background: radial-gradient(circle at 50% 50%, rgba(255, 32, 68, 0.04) 40%, rgba(255, 24, 62, 0.72) 100%);
  box-shadow: inset 0 0 64px rgba(255, 40, 76, 0.96);
  animation: kk-hit-flash 0.42s ease-out forwards;
}

/* Pooled Floating Arcade Action Callouts — high in upper sky, clear of mirror, horizon & helmet */
.kk-callout-anchor {
  position: absolute;
  top: 18.5%;
  left: 50%;
  transform: translateX(-50%);
  width: min(440px, 86%);
  height: 52px;
  pointer-events: none;
  z-index: 6;
  display: flex;
  align-items: center;
  justify-content: center;
}

.kk-hud-grid:not(.players-1) .kk-callout-anchor {
  top: 22%;
  transform: translateX(-50%) scale(0.78);
  transform-origin: top center;
}

.kk-callout {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%) scale(0.7);
  opacity: 0;
  padding: 4px 16px;
  border-radius: 999px;
  font-size: clamp(15px, 2.0vw, 22px);
  font-weight: 900;
  font-style: italic;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  white-space: nowrap;
  background: rgba(6, 10, 26, 0.84);
  border: 2px solid var(--kk-cyan);
  color: #ffffff;
  text-shadow: 0 2px 0 rgba(0, 0, 0, 0.92), 0 0 14px rgba(0, 229, 255, 0.8);
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.55), 0 0 22px rgba(0, 229, 255, 0.48);
  pointer-events: none;
  will-change: transform, opacity;
}

.kk-callout.is-pop {
  animation: kk-callout-rise 1.15s cubic-bezier(0.18, 0.92, 0.28, 1) forwards;
}

.kk-callout.tone-cyan {
  border-color: #00e5ff;
  color: #c8fbff;
  text-shadow: 0 2px 0 #042236, 0 0 18px rgba(0, 229, 255, 0.95);
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.55), 0 0 24px rgba(0, 229, 255, 0.62);
}

.kk-callout.tone-emerald {
  border-color: #38ff7a;
  color: #d4ffe2;
  text-shadow: 0 2px 0 #073818, 0 0 18px rgba(56, 255, 122, 0.95);
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.55), 0 0 24px rgba(56, 255, 122, 0.65);
}

.kk-callout.tone-gold {
  border-color: #ffd43b;
  background: linear-gradient(90deg, rgba(64, 34, 4, 0.92), rgba(110, 56, 6, 0.94), rgba(64, 34, 4, 0.92));
  color: #fff39a;
  text-shadow: 0 2px 0 #592600, 0 0 20px rgba(255, 212, 59, 0.98);
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.62), 0 0 28px rgba(255, 170, 24, 0.8);
}

.kk-callout.tone-gold-green {
  border-color: #38ff7a;
  background: linear-gradient(90deg, rgba(10, 54, 24, 0.92), rgba(64, 54, 8, 0.94), rgba(10, 54, 24, 0.92));
  color: #e8ff8c;
  text-shadow: 0 2px 0 #093014, 0 0 20px rgba(56, 255, 122, 0.95);
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.6), 0 0 28px rgba(255, 212, 59, 0.72);
}

.kk-callout.tone-orange {
  border-color: #ff8c24;
  color: #ffe0b8;
  text-shadow: 0 2px 0 #4d1c00, 0 0 18px rgba(255, 140, 36, 0.95);
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.58), 0 0 24px rgba(255, 140, 36, 0.68);
}

.kk-callout.tone-magenta {
  border-color: #ff2bd6;
  background: linear-gradient(90deg, rgba(64, 8, 54, 0.92), rgba(114, 14, 84, 0.94), rgba(64, 8, 54, 0.92));
  color: #ffc2f4;
  text-shadow: 0 2px 0 #3d042e, 0 0 20px rgba(255, 43, 214, 0.95);
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.6), 0 0 28px rgba(255, 43, 214, 0.78);
}

.kk-callout.tone-red {
  border-color: #ff3b5c;
  background: rgba(88, 10, 26, 0.92);
  color: #ffd0da;
  text-shadow: 0 2px 0 #400412, 0 0 18px rgba(255, 59, 92, 0.95);
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.6), 0 0 24px rgba(255, 59, 92, 0.72);
}

.kk-hud-grid.players-2 .kk-hud-pane:first-child {
  border-bottom: 2px solid rgba(0, 229, 255, 0.45);
}

.kk-hud-grid.players-3 .kk-hud-pane,
.kk-hud-grid.players-4 .kk-hud-pane {
  border: 1px solid rgba(0, 229, 255, 0.35);
}

.kk-hud-player-tag {
  position: absolute;
  top: 6px;
  left: 50%;
  transform: translateX(-50%);
  padding: 2px 10px;
  border-radius: 999px;
  background: rgba(6, 10, 24, 0.82);
  border: 1px solid rgba(0, 229, 255, 0.55);
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.08em;
  color: var(--kk-cyan);
  display: none;
  z-index: 5;
}

.kk-hud-grid:not(.players-1) .kk-hud-player-tag {
  display: inline-flex;
}

/* Top-Left: Roulette Item Box */
.kk-hud-tl {
  position: absolute;
  top: 14px;
  left: 14px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  z-index: 5;
}

.kk-hud-grid:not(.players-1) .kk-hud-tl {
  top: 8px;
  left: 8px;
  transform: scale(0.82);
  transform-origin: top left;
}

.kk-item-box-wrap {
  position: relative;
  width: 78px;
  height: 78px;
}

.kk-item-box {
  position: relative;
  width: 78px;
  height: 78px;
  border-radius: 12px;
  border: 3px solid var(--kk-cyan);
  background: radial-gradient(circle at 50% 35%, rgba(28, 48, 102, 0.92), rgba(8, 12, 28, 0.94));
  box-shadow: 0 0 18px rgba(0, 229, 255, 0.32), inset 0 0 14px rgba(0, 0, 0, 0.65);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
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
    rgba(255, 232, 110, 0.24) 9px,
    rgba(0, 229, 255, 0.2) 12px
  );
  background-size: 100% 36px;
}

.kk-item-ring-burst {
  position: absolute;
  inset: -4px;
  border-radius: 16px;
  border: 3px solid var(--kk-gold);
  box-shadow: 0 0 22px rgba(255, 212, 59, 0.95), inset 0 0 14px rgba(255, 212, 59, 0.65);
  pointer-events: none;
  opacity: 0;
  transform: scale(0.82);
}

.kk-item-box.is-spinning {
  border-color: var(--kk-gold);
  box-shadow: 0 0 24px rgba(255, 212, 59, 0.78), inset 0 0 16px rgba(255, 212, 59, 0.28);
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
  border-color: #ffffff;
  box-shadow: 0 0 32px rgba(255, 212, 59, 0.98), inset 0 0 18px rgba(255, 255, 255, 0.45);
}

.kk-item-box-wrap.is-lock-pop .kk-item-ring-burst {
  animation: kk-item-ring-expand 0.48s cubic-bezier(0.16, 0.9, 0.26, 1) forwards;
}

.kk-item-box.is-fire-recoil {
  animation: kk-item-recoil 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}

.kk-item-box.is-golden {
  border-color: #ffe64d;
  box-shadow: 0 0 26px rgba(255, 212, 59, 0.95);
}

.kk-item-box.is-shield {
  border-color: #38ff7a;
  box-shadow: 0 0 22px rgba(56, 255, 122, 0.82);
}

.kk-item-canvas {
  width: 60px;
  height: 60px;
  image-rendering: pixelated;
  display: block;
}

.kk-item-empty {
  font-size: 26px;
  font-weight: 900;
  color: rgba(158, 176, 214, 0.35);
}

.kk-item-name {
  padding: 2px 8px;
  border-radius: 5px;
  background: rgba(6, 10, 24, 0.88);
  border: 1px solid rgba(0, 229, 255, 0.35);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--kk-gold);
  white-space: nowrap;
}

.kk-item-badges {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
}

.kk-badge-trail {
  padding: 2px 7px;
  border-radius: 4px;
  background: #ff2bd6;
  color: #fff;
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.07em;
}

.kk-badge-rear {
  padding: 2px 7px;
  border-radius: 4px;
  background: #ff8c24;
  color: #080b16;
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.07em;
}

.kk-item-subbar {
  width: 78px;
  height: 7px;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.7);
  border: 1px solid rgba(255, 255, 255, 0.25);
  overflow: hidden;
  display: none;
}

.kk-item-subbar-fill {
  height: 100%;
  width: 0%;
  background: linear-gradient(90deg, #ff3b5c, #ffd43b);
}

.kk-orbit-pips {
  display: none;
  gap: 5px;
}

.kk-orbit-pip {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #38ff7a;
  border: 2px solid #093018;
  box-shadow: 0 0 8px rgba(56, 255, 122, 0.75);
}

/* Rear-View Mirror Bezel (1P only, exact match to GameRenderer inset) */
.kk-mirror-frame {
  position: absolute;
  top: 2.5%;
  left: 38%;
  width: 24%;
  height: 13%;
  border: 2px solid rgba(0, 229, 255, 0.65);
  border-radius: 6px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.18);
  pointer-events: none;
  display: none;
  z-index: 5;
}

.kk-mirror-frame::after {
  content: 'REAR';
  position: absolute;
  bottom: 2px;
  right: 5px;
  font-size: 9px;
  font-weight: 900;
  letter-spacing: 0.1em;
  color: rgba(0, 229, 255, 0.85);
  text-shadow: 0 1px 3px #000;
}

/* Top-Center: Countdown, Banners, Wrong-Way, Battle/Mission status */
.kk-hud-tc {
  position: absolute;
  top: 17%;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: min(460px, 84%);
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
  font-size: clamp(58px, 7.6vw, 102px);
  font-weight: 900;
  font-style: italic;
  letter-spacing: 0.04em;
  color: var(--kk-gold);
  text-shadow: 0 6px 0 #7a2800, 0 0 32px rgba(255, 212, 59, 0.9);
  line-height: 1;
  display: none;
  animation: kk-countdown-slam 0.34s cubic-bezier(0.16, 0.92, 0.28, 1.15);
}

.kk-countdown.cd-3 {
  color: #ff6a4d;
  text-shadow: 0 6px 0 #660a1e, 0 0 34px rgba(255, 76, 68, 0.92), 0 0 54px rgba(255, 196, 48, 0.55);
}

.kk-countdown.cd-2 {
  color: #ffb824;
  text-shadow: 0 6px 0 #703200, 0 0 36px rgba(255, 178, 32, 0.95);
}

.kk-countdown.cd-1 {
  color: #66f8ff;
  text-shadow: 0 6px 0 #074666, 0 0 36px rgba(0, 229, 255, 0.95), 0 0 56px rgba(255, 224, 72, 0.65);
}

.kk-countdown.is-go {
  color: #4aff88;
  text-shadow: 0 6px 0 #075924, 0 0 42px rgba(56, 255, 122, 0.98), 0 0 72px rgba(0, 229, 255, 0.72);
  animation: kk-countdown-go-burst 0.52s cubic-bezier(0.16, 0.95, 0.28, 1.18);
}

.kk-countdown.is-go::after {
  content: '';
  position: absolute;
  left: 50%;
  top: 50%;
  width: 110px;
  height: 110px;
  border-radius: 50%;
  border: 5px solid #4aff88;
  box-shadow: 0 0 30px rgba(56, 255, 122, 0.95), inset 0 0 18px rgba(255, 255, 255, 0.8);
  pointer-events: none;
  animation: kk-go-ring-expand 0.62s cubic-bezier(0.14, 0.88, 0.26, 1) forwards;
}

.kk-rev-meter {
  width: 204px;
  padding: 5px 9px;
  border-radius: 9px;
  background: rgba(6, 10, 24, 0.86);
  border: 1.5px solid rgba(255, 212, 59, 0.48);
  display: none;
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}

.kk-rev-meter.is-sweet {
  border-color: var(--kk-green);
  box-shadow: 0 0 20px rgba(56, 255, 122, 0.72), inset 0 0 12px rgba(56, 255, 122, 0.24);
}

.kk-rev-meter.is-overrev {
  border-color: var(--kk-red);
  box-shadow: 0 0 22px rgba(255, 59, 92, 0.85), inset 0 0 12px rgba(255, 59, 92, 0.28);
  animation: kk-drift-vibe 0.1s linear infinite;
}

.kk-rev-label {
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.08em;
  color: var(--kk-muted);
  margin-bottom: 3px;
}

.kk-rev-meter.is-sweet .kk-rev-label {
  color: #7dffaa;
  text-shadow: 0 0 10px rgba(56, 255, 122, 0.9);
}

.kk-rev-meter.is-overrev .kk-rev-label {
  color: #ff7a92;
  text-shadow: 0 0 10px rgba(255, 59, 92, 0.9);
}

.kk-rev-track {
  position: relative;
  height: 11px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.1);
  overflow: hidden;
}

.kk-rev-sweet {
  position: absolute;
  left: 42%;
  width: 37%;
  top: 0;
  bottom: 0;
  background: rgba(56, 255, 122, 0.32);
  border-left: 1.5px solid var(--kk-green);
  border-right: 1.5px solid var(--kk-green);
}

.kk-rev-meter.is-sweet .kk-rev-sweet {
  background: rgba(56, 255, 122, 0.56);
  box-shadow: 0 0 10px rgba(56, 255, 122, 0.9);
}

.kk-rev-fill {
  height: 100%;
  width: 0%;
  background: linear-gradient(90deg, #00e5ff, #38ff7a, #ffd43b, #ff3b5c);
}

.kk-wrong-way {
  padding: 6px 18px;
  border-radius: 8px;
  background: rgba(210, 22, 54, 0.92);
  border: 2px solid var(--kk-gold);
  color: #ffffff;
  font-size: 20px;
  font-weight: 900;
  letter-spacing: 0.1em;
  box-shadow: 0 0 24px rgba(255, 59, 92, 0.85);
  display: none;
  animation: kk-flash 0.35s infinite alternate;
}

.kk-banner {
  padding: 6px 22px;
  border-radius: 10px;
  background: linear-gradient(90deg, rgba(10, 16, 40, 0.92), rgba(32, 18, 72, 0.95), rgba(10, 16, 40, 0.92));
  border: 2px solid var(--kk-gold);
  color: var(--kk-gold);
  font-size: clamp(18px, 2.3vw, 24px);
  font-weight: 900;
  font-style: italic;
  letter-spacing: 0.1em;
  text-shadow: 0 2px 0 #000;
  box-shadow: 0 0 22px rgba(255, 212, 59, 0.55);
  display: none;
  will-change: transform, opacity;
}

.kk-banner.is-flash {
  animation: kk-banner-flash 1.2s cubic-bezier(0.18, 0.92, 0.28, 1) forwards;
}

.kk-banner.is-final {
  border-color: var(--kk-pink);
  color: #fff;
  background: linear-gradient(90deg, rgba(120, 10, 80, 0.95), rgba(220, 26, 98, 0.95), rgba(120, 10, 80, 0.95));
  box-shadow: 0 0 28px rgba(255, 43, 214, 0.85);
}

/* Mario Kart-style Bottom-Center Incoming-Threat Lock-On Alert */
.kk-threat-alert {
  position: absolute;
  bottom: 52px;
  left: 50%;
  transform: translateX(-50%);
  display: none;
  align-items: center;
  gap: 8px;
  padding: 5px 14px;
  border-radius: 999px;
  background: linear-gradient(90deg, rgba(112, 10, 28, 0.92), rgba(196, 18, 46, 0.94), rgba(112, 10, 28, 0.92));
  border: 2.5px solid #ffd43b;
  box-shadow: 0 0 22px rgba(255, 59, 92, 0.85), inset 0 0 12px rgba(255, 212, 59, 0.35);
  pointer-events: none;
  z-index: 12;
  animation: kk-threat-pulse 0.36s ease-in-out infinite alternate;
}

.kk-threat-alert.is-urgent {
  border-color: #ffffff;
  background: linear-gradient(90deg, rgba(168, 8, 36, 0.96), rgba(255, 38, 68, 0.98), rgba(168, 8, 36, 0.96));
  box-shadow: 0 0 32px rgba(255, 40, 76, 1), 0 0 14px rgba(255, 212, 59, 0.95);
  animation: kk-threat-pulse-urgent 0.16s ease-in-out infinite alternate;
}

.kk-hud-grid:not(.players-1) .kk-threat-alert {
  bottom: 16px;
  transform: translateX(-50%) scale(0.8);
  transform-origin: bottom center;
}

.kk-threat-chev {
  font-size: 14px;
  font-weight: 900;
  color: #ffd43b;
  text-shadow: 0 1px 0 #4a000d, 0 0 10px rgba(255, 212, 59, 0.9);
}

.kk-threat-canvas {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  background: rgba(8, 10, 22, 0.72);
  border: 1.5px solid rgba(255, 212, 59, 0.75);
  image-rendering: pixelated;
  display: block;
}

.kk-threat-meta {
  display: flex;
  flex-direction: column;
  align-items: center;
  line-height: 1.05;
}

.kk-threat-label {
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.1em;
  color: #ffffff;
  text-shadow: 0 1px 0 #3a000b;
}

.kk-threat-dist {
  font-family: var(--kk-font-mono);
  font-size: 12px;
  font-weight: 900;
  color: #ffe866;
  text-shadow: 0 1px 0 #3a000b;
}

/* Auto-Fading Bottom-Center Control Hint Pill */
.kk-hud-control-hint {
  position: absolute;
  bottom: 12px;
  left: 50%;
  transform: translateX(-50%);
  display: none;
  align-items: center;
  gap: 10px;
  padding: 4px 12px;
  border-radius: 999px;
  background: rgba(6, 10, 24, 0.72);
  border: 1px solid rgba(0, 229, 255, 0.28);
  font-size: 11px;
  font-weight: 700;
  color: rgba(235, 244, 255, 0.88);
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

/* Mode Status Strip (Battle / Mission) */
.kk-mode-hud {
  display: none;
  align-items: center;
  gap: 10px;
  padding: 6px 14px;
  border-radius: 10px;
  background: rgba(8, 13, 30, 0.86);
  border: 2px solid rgba(0, 229, 255, 0.5);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.5);
}

.kk-mode-hud.is-visible {
  display: inline-flex;
}

.kk-battle-balloons {
  display: flex;
  gap: 6px;
  align-items: center;
}

.kk-balloon {
  width: 16px;
  height: 19px;
  border-radius: 50% 50% 45% 45%;
  background: radial-gradient(circle at 35% 30%, #ff9eb5, #ff2855 62%, #8c0d2b);
  border: 1.5px solid #fff;
  box-shadow: 0 0 8px rgba(255, 40, 85, 0.65);
}

.kk-balloon.is-lost {
  background: rgba(90, 104, 138, 0.25);
  border-color: rgba(158, 176, 214, 0.35);
  box-shadow: none;
}

.kk-meter-wrap {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 140px;
}

.kk-meter-head {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.05em;
  color: var(--kk-text);
}

.kk-meter-bar {
  height: 9px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.12);
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.2);
}

.kk-meter-fill {
  height: 100%;
  width: 0%;
  background: linear-gradient(90deg, var(--kk-cyan), var(--kk-gold));
  transition: width 0.08s linear;
}

/* Top-Right: Lap, Timer, Rings + 6-chain, Golden Shrooms */
.kk-hud-tr {
  position: absolute;
  top: 14px;
  right: 14px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  z-index: 5;
}

.kk-hud-grid:not(.players-1) .kk-hud-tr {
  top: 8px;
  right: 8px;
  transform: scale(0.8);
  transform-origin: top right;
}

.kk-telemetry-card {
  padding: 7px 12px;
  border-radius: 10px;
  background: rgba(8, 12, 28, 0.84);
  border: 2px solid rgba(0, 229, 255, 0.36);
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  min-width: 158px;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
}

.kk-lap-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.kk-lap-label {
  font-size: 11px;
  font-weight: 800;
  color: var(--kk-muted);
  letter-spacing: 0.08em;
}

.kk-lap-val {
  font-size: 20px;
  font-weight: 900;
  color: var(--kk-gold);
  font-family: var(--kk-font-mono);
}

.kk-timer-val {
  font-family: var(--kk-font-mono);
  font-size: 17px;
  font-weight: 800;
  color: #ffffff;
  letter-spacing: 0.04em;
}

.kk-collect-row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  font-weight: 800;
}

.kk-ring-stat {
  color: var(--kk-gold);
  display: inline-flex;
  align-items: center;
  gap: 4px;
  transform-origin: center;
}

.kk-ring-stat.is-ring-pop {
  animation: kk-ring-pop 0.3s cubic-bezier(0.22, 1, 0.36, 1);
  text-shadow: 0 0 12px rgba(255, 226, 77, 0.95);
}

.kk-shroom-stat {
  color: #ffb84d;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.kk-chain-pips {
  display: flex;
  gap: 3px;
  padding: 2px 3px;
  border-radius: 4px;
  transition: box-shadow 0.14s ease, background 0.14s ease;
}

.kk-chain-pips.is-chain-flash {
  animation: kk-chain-burst 0.56s ease-out;
}

.kk-chain-pip {
  width: 11px;
  height: 5px;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.14);
  border: 1px solid rgba(255, 212, 59, 0.3);
  transition: background 0.1s ease, box-shadow 0.1s ease, transform 0.12s ease;
}

.kk-chain-pip.is-lit {
  background: var(--kk-gold);
  box-shadow: 0 0 7px rgba(255, 212, 59, 0.95);
  transform: scaleY(1.18);
}

/* Bottom-Left: Minimap */
.kk-minimap-box {
  position: absolute;
  bottom: 14px;
  left: 14px;
  width: 168px;
  height: 168px;
  border-radius: 12px;
  background: rgba(6, 10, 24, 0.78);
  border: 2px solid rgba(0, 229, 255, 0.42);
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.52);
  overflow: hidden;
  pointer-events: none;
  z-index: 14;
}

.kk-minimap-box.is-split {
  width: 108px;
  height: 108px;
  left: 96px;
  bottom: 50%;
  transform: translateY(50%);
  border-color: var(--kk-gold);
}

.kk-minimap-canvas {
  width: 100%;
  height: 100%;
  display: block;
}

/* Bottom-Right: Position Ordinal, Speedometer, Gear, Drift Charge, Slipstream */
.kk-hud-br {
  position: absolute;
  bottom: 14px;
  right: 14px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  z-index: 5;
}

.kk-hud-grid:not(.players-1) .kk-hud-br {
  bottom: 8px;
  right: 8px;
  transform: scale(0.78);
  transform-origin: bottom right;
}

.kk-slipstream-badge {
  padding: 3px 10px;
  border-radius: 999px;
  background: linear-gradient(90deg, #00e5ff, #38ff7a);
  color: #05111e;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.08em;
  box-shadow: 0 0 14px rgba(0, 229, 255, 0.8);
  display: none;
}

.kk-pos-speed-row {
  display: flex;
  align-items: flex-end;
  gap: 12px;
}

.kk-pos-box {
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: baseline;
  gap: 2px;
  padding: 4px 12px;
  border-radius: 12px;
  background: rgba(8, 12, 28, 0.84);
  border: 2px solid rgba(255, 255, 255, 0.25);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5);
  transition: border-color 0.16s ease, box-shadow 0.16s ease;
}

.kk-pos-box::after {
  content: '';
  position: absolute;
  top: -25%;
  left: -80%;
  width: 50%;
  height: 150%;
  background: linear-gradient(
    110deg,
    rgba(255, 255, 255, 0) 0%,
    rgba(255, 255, 255, 0.55) 50%,
    rgba(255, 255, 255, 0) 100%
  );
  transform: skewX(-24deg);
  pointer-events: none;
  opacity: 0;
}

.kk-pos-box.is-rank-pop {
  animation: kk-rank-spring 0.42s cubic-bezier(0.18, 0.94, 0.26, 1.15);
}

.kk-pos-box.is-rank-pop::after {
  opacity: 1;
  animation: kk-sheen-sweep 0.46s ease-out forwards;
}

.kk-pos-num {
  font-size: 46px;
  font-weight: 900;
  font-style: italic;
  line-height: 0.95;
  text-shadow: 0 3px 0 rgba(0, 0, 0, 0.75);
}

.kk-pos-ord {
  font-size: 18px;
  font-weight: 900;
  font-style: italic;
  text-transform: uppercase;
}

.kk-pos-of {
  font-size: 12px;
  font-weight: 700;
  color: var(--kk-muted);
  margin-left: 3px;
}

.kk-pos-box.rank-1 {
  border-color: #ffd43b;
  color: #ffd43b;
  background: linear-gradient(160deg, rgba(58, 42, 8, 0.92), rgba(14, 16, 36, 0.9));
  box-shadow: 0 0 22px rgba(255, 212, 59, 0.55), inset 0 0 12px rgba(255, 212, 59, 0.18);
}

.kk-pos-box.rank-1::after {
  opacity: 0.8;
  background: linear-gradient(
    110deg,
    rgba(255, 255, 255, 0) 0%,
    rgba(255, 245, 160, 0.42) 50%,
    rgba(255, 255, 255, 0) 100%
  );
  animation: kk-gold-sheen-loop 3.4s ease-in-out infinite;
}

.kk-pos-box.rank-2 { border-color: #dbe8ff; color: #dbe8ff; }
.kk-pos-box.rank-3 { border-color: #ff9c59; color: #ff9c59; }
.kk-pos-box.rank-other { border-color: rgba(0, 229, 255, 0.45); color: #8beeff; }

.kk-speed-card {
  padding: 7px 12px;
  border-radius: 12px;
  background: rgba(8, 12, 28, 0.86);
  border: 2px solid rgba(0, 229, 255, 0.4);
  min-width: 150px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.48);
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}

.kk-speed-card.is-boosting {
  border-color: #00f0ff;
  box-shadow: 0 0 20px rgba(0, 229, 255, 0.6), inset 0 0 12px rgba(0, 229, 255, 0.18);
}

.kk-speed-card.is-boosting.is-boost-t2 {
  border-color: #38ff7a;
  box-shadow: 0 0 22px rgba(56, 255, 122, 0.65), inset 0 0 12px rgba(56, 255, 122, 0.2);
}

.kk-speed-card.is-boosting.is-boost-t3,
.kk-speed-card.is-golden {
  border-color: #ffd43b;
  box-shadow: 0 0 26px rgba(255, 196, 36, 0.78), inset 0 0 14px rgba(255, 140, 36, 0.24);
}

.kk-speed-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.kk-speed-num {
  display: inline-block;
  font-family: var(--kk-font-mono);
  font-size: 28px;
  font-weight: 900;
  line-height: 1;
  color: #ffffff;
  transform-origin: left bottom;
  transition: transform 0.12s cubic-bezier(0.22, 1, 0.36, 1), color 0.12s ease, text-shadow 0.12s ease;
}

.kk-speed-card.is-boosting .kk-speed-num {
  transform: scale(1.09);
  color: #96fbff;
  text-shadow: 0 0 14px rgba(0, 229, 255, 0.9);
}

.kk-speed-card.is-boosting.is-boost-t2 .kk-speed-num {
  color: #a8ffc5;
  text-shadow: 0 0 16px rgba(56, 255, 122, 0.95);
}

.kk-speed-card.is-boosting.is-boost-t3 .kk-speed-num,
.kk-speed-card.is-golden .kk-speed-num {
  transform: scale(1.13);
  color: #ffe870;
  text-shadow: 0 0 18px rgba(255, 174, 24, 0.98);
}

.kk-speed-unit {
  font-size: 10px;
  font-weight: 800;
  color: var(--kk-muted);
  margin-left: 3px;
}

.kk-gear-pill {
  display: inline-block;
  padding: 2px 7px;
  border-radius: 5px;
  background: rgba(0, 229, 255, 0.16);
  border: 1px solid var(--kk-cyan);
  color: var(--kk-cyan);
  font-family: var(--kk-font-mono);
  font-size: 12px;
  font-weight: 900;
  transform-origin: center;
}

.kk-gear-pill.is-upshift {
  animation: kk-gear-pop 0.28s cubic-bezier(0.18, 0.94, 0.26, 1);
}

.kk-drift-wrap {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.kk-drift-wrap.is-overcharge .kk-drift-head {
  color: #ffe46b;
  text-shadow: 0 0 10px rgba(255, 140, 36, 0.95);
}

.kk-drift-wrap.is-overcharge .kk-drift-track {
  border-color: #ffd43b;
  box-shadow: 0 0 14px rgba(255, 140, 36, 0.95), 0 0 22px rgba(255, 212, 59, 0.72);
  animation: kk-drift-vibe 0.085s linear infinite;
}

.kk-drift-head {
  display: flex;
  justify-content: space-between;
  font-size: 9px;
  font-weight: 900;
  letter-spacing: 0.08em;
  color: var(--kk-muted);
}

.kk-drift-track {
  height: 9px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.18);
  overflow: hidden;
}

.kk-drift-fill {
  height: 100%;
  width: 0%;
  border-radius: 4px;
  background: #6ea8ff;
}

.kk-drift-fill.tier-1 {
  background: linear-gradient(90deg, #00b8ff, #00f5ff);
  box-shadow: 0 0 10px rgba(0, 229, 255, 0.85);
}

.kk-drift-fill.tier-2 {
  background: linear-gradient(90deg, #16db65, #6dff8f);
  box-shadow: 0 0 12px rgba(56, 255, 122, 0.9);
}

.kk-drift-fill.tier-3 {
  background: linear-gradient(90deg, #ff5500, #ffb800, #fff7a8, #ff5500);
  background-size: 200% 100%;
  box-shadow: 0 0 16px rgba(255, 212, 59, 0.98);
  animation: kk-drift-overcharge-flow 0.35s linear infinite;
}

.kk-ko-banner {
  position: absolute;
  inset: 0;
  display: none;
  align-items: center;
  justify-content: center;
  background: rgba(24, 4, 12, 0.45);
  font-size: 32px;
  font-weight: 900;
  letter-spacing: 0.12em;
  color: var(--kk-red);
  text-shadow: 0 3px 0 #000;
  z-index: 8;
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
}

.kk-menu-overlay.is-visible {
  display: flex;
}

.kk-menu-backdrop {
  background: radial-gradient(circle at 50% 25%, rgba(12, 22, 54, 0.68), rgba(5, 8, 20, 0.88));
  backdrop-filter: blur(4px);
}

.kk-title-backdrop {
  background: linear-gradient(105deg, rgba(6, 10, 26, 0.86) 0%, rgba(8, 14, 34, 0.58) 52%, rgba(6, 10, 26, 0.25) 100%);
}

.kk-trophy-overlay {
  background: transparent;
  pointer-events: none;
}

.kk-trophy-overlay > * {
  pointer-events: auto;
}

/* Title Screen */
.kk-title-layout {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  height: 100%;
  padding: clamp(18px, 3vh, 34px) clamp(22px, 3.5vw, 48px);
}

.kk-title-layout.is-entering {
  animation: kk-screen-fade-in 0.26s ease-out backwards;
}

.kk-title-top {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 20px;
}

.kk-logo-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.kk-logo-kicker {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.22em;
  color: var(--kk-cyan);
  text-transform: uppercase;
}

.kk-logo-title {
  margin: 0;
  font-size: clamp(42px, 5.8vw, 76px);
  font-weight: 900;
  font-style: italic;
  letter-spacing: 0.03em;
  line-height: 0.94;
  background-image: linear-gradient(
    108deg,
    #ffe359 0%,
    #ff8800 22%,
    #fff7bd 38%,
    #ffffff 44%,
    #ffd43b 52%,
    #ff7b00 76%,
    #ffe65c 100%
  );
  background-size: 240% 100%;
  background-position: 100% 50%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  filter: drop-shadow(0 5px 0 rgba(12, 8, 34, 0.95)) drop-shadow(0 0 26px rgba(0, 229, 255, 0.48));
  animation: kk-logo-chrome-sheen 4.2s ease-in-out infinite;
}

.kk-logo-stripe {
  position: relative;
  height: 8px;
  width: min(440px, 84%);
  margin: 2px 0;
  border-radius: 3px;
  transform: skewX(-24deg);
  border: 1px solid rgba(255, 212, 59, 0.72);
  background:
    repeating-conic-gradient(
      rgba(255, 255, 255, 0.92) 0% 25%,
      rgba(10, 16, 38, 0.92) 0% 50%
    ) 0 0 / 12px 12px;
  box-shadow: 0 0 14px rgba(0, 229, 255, 0.45), 0 2px 8px rgba(0, 0, 0, 0.65);
  overflow: hidden;
}

.kk-logo-stripe::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, rgba(0, 229, 255, 0.55) 0%, rgba(255, 212, 59, 0.1) 50%, rgba(255, 43, 214, 0.5) 100%);
}

.kk-logo-sub {
  font-size: 13px;
  font-weight: 700;
  color: #cddbff;
  text-shadow: 0 2px 6px rgba(0, 0, 0, 0.85);
}

.kk-title-center {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  flex: 1;
  min-height: 0;
  padding: 14px 0;
}

.kk-title-nav {
  display: grid;
  grid-template-columns: repeat(2, minmax(190px, 220px));
  gap: 10px;
}

.kk-title-nav .kk-btn {
  justify-content: flex-start;
  padding: 12px 16px;
  font-size: 13px;
}

.kk-title-layout.is-entering .kk-title-nav .kk-btn {
  animation: kk-title-btn-in 0.28s cubic-bezier(0.22, 1, 0.36, 1) backwards;
  animation-delay: calc(var(--stagger-idx, 0) * 38ms);
}

.kk-title-cta:not(.kk-gp-focus):not(.is-gp-focus) {
  animation: kk-cta-warm-pulse 2.2s ease-in-out infinite alternate;
}

.kk-title-layout.is-entering .kk-title-cta:not(.kk-gp-focus):not(.is-gp-focus) {
  animation:
    kk-title-btn-in 0.28s cubic-bezier(0.22, 1, 0.36, 1) backwards,
    kk-cta-warm-pulse 2.2s ease-in-out 0.35s infinite alternate;
}

.kk-title-bottom-row {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.kk-pack-corner-wrap {
  position: relative;
  display: inline-flex;
  flex-direction: column;
  align-items: flex-end;
}

.kk-pack-toggle-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 7px 13px;
  border-radius: 999px;
  background: rgba(8, 13, 30, 0.86);
  border: 1.5px solid rgba(0, 229, 255, 0.52);
  color: #d8f8ff;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  cursor: pointer;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5);
  transition: transform 0.12s ease, border-color 0.15s ease, box-shadow 0.15s ease;
}

.kk-pack-toggle-pill:hover,
.kk-pack-toggle-pill.is-open {
  border-color: var(--kk-gold);
  box-shadow: 0 0 18px rgba(255, 212, 59, 0.45);
  transform: translateY(-1px);
}

.kk-pack-toggle-pill.is-custom {
  border-color: var(--kk-pink);
  color: #ffb8f3;
}

.kk-pack-drawer-overlay {
  position: absolute;
  bottom: calc(100% + 10px);
  right: 0;
  width: min(560px, calc(100vw - 44px));
  padding: 12px 14px;
  border-radius: 14px;
  background: rgba(8, 12, 28, 0.96);
  border: 2px solid var(--kk-cyan);
  box-shadow: 0 12px 34px rgba(0, 0, 0, 0.78), 0 0 24px rgba(0, 229, 255, 0.3);
  backdrop-filter: blur(8px);
  z-index: 25;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.kk-pack-drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.12em;
  color: var(--kk-cyan);
}

.kk-pack-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 12px;
  background: rgba(8, 13, 30, 0.88);
  border: 2px solid rgba(0, 229, 255, 0.42);
  box-shadow: 0 6px 22px rgba(0, 0, 0, 0.55);
}

.kk-pack-info {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.kk-pack-badge {
  padding: 4px 10px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.kk-pack-badge.is-builtin {
  background: rgba(0, 229, 255, 0.18);
  border: 1px solid var(--kk-cyan);
  color: var(--kk-cyan);
}

.kk-pack-badge.is-custom {
  background: rgba(255, 43, 214, 0.22);
  border: 1px solid var(--kk-pink);
  color: #ff94ec;
}

.kk-pack-meta {
  font-size: 12px;
  color: var(--kk-muted);
}

.kk-pack-error {
  font-size: 11px;
  font-weight: 700;
  color: #ff7a92;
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
  max-width: 1360px;
  margin: 0 auto;
  padding: clamp(12px, 2vh, 22px) clamp(16px, 2.5vw, 32px);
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
  gap: 12px;
  padding-bottom: 8px;
  border-bottom: 2px solid rgba(0, 229, 255, 0.25);
  flex-shrink: 0;
}

.kk-screen-title {
  margin: 0;
  font-size: clamp(22px, 2.6vw, 32px);
  font-weight: 900;
  font-style: italic;
  letter-spacing: 0.05em;
  color: var(--kk-gold);
  text-shadow: 0 2px 0 rgba(0, 0, 0, 0.8);
}

.kk-screen-sub {
  font-size: 12px;
  color: var(--kk-muted);
  margin-top: 2px;
}

.kk-screen-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
}

.kk-screen-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 8px;
  border-top: 2px solid rgba(0, 229, 255, 0.22);
  flex-shrink: 0;
}

.kk-tabs {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

/* Character Select */
.kk-char-layout {
  display: grid;
  grid-template-columns: 1fr 330px;
  gap: 16px;
  height: 100%;
  min-height: 0;
}

.kk-char-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
  /* Rows always fit the full tile (sprite + name) and the grid scrolls instead:
     auto rows let a short viewport squeeze overflow:hidden tiles and crop them. */
  grid-auto-rows: max-content;
  gap: 8px;
  align-content: start;
  overflow-y: auto;
  padding: 2px 6px 4px 2px;
}

.kk-char-tile {
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 7px 6px;
  border-radius: 10px;
  border: 2px solid rgba(0, 229, 255, 0.28);
  background: rgba(12, 18, 40, 0.88);
  cursor: pointer;
  color: var(--kk-text);
  transition: transform 0.1s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.14s ease, background 0.14s ease, box-shadow 0.14s ease;
}

.kk-char-tile::before {
  content: '';
  position: absolute;
  top: -25%;
  left: -80%;
  width: 50%;
  height: 150%;
  background: linear-gradient(110deg, rgba(255, 255, 255, 0) 0%, rgba(255, 255, 255, 0.28) 50%, rgba(255, 255, 255, 0) 100%);
  transform: skewX(-22deg);
  pointer-events: none;
  opacity: 0;
}

.kk-char-tile:hover:not(.is-locked)::before,
.kk-char-tile.kk-gp-focus:not(.is-locked)::before,
.kk-char-tile.is-gp-focus:not(.is-locked)::before {
  opacity: 1;
  animation: kk-sheen-sweep 0.56s ease-out forwards;
}

.kk-char-tile:hover:not(.is-locked) {
  border-color: var(--kk-cyan);
  background: rgba(24, 38, 82, 0.94);
  box-shadow: 0 0 14px rgba(0, 229, 255, 0.32);
  transform: translateY(-2px) scale(1.02);
}

.kk-char-tile:active:not(.is-locked) {
  transform: translateY(1px) scale(0.96);
}

.kk-char-tile.is-selected {
  border-color: var(--kk-gold);
  background: linear-gradient(180deg, rgba(64, 52, 18, 0.95), rgba(24, 22, 14, 0.96));
  box-shadow: 0 0 18px rgba(255, 212, 59, 0.52);
}

.kk-char-tile.is-locked {
  opacity: 0.45;
  cursor: not-allowed;
}

.kk-char-tile canvas {
  width: 64px;
  height: 64px;
  flex-shrink: 0;
  image-rendering: pixelated;
  display: block;
}

.kk-char-tile-name {
  font-size: 11px;
  font-weight: 800;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}

.kk-char-lock {
  position: absolute;
  top: 4px;
  right: 5px;
  font-size: 10px;
  font-weight: 900;
  color: var(--kk-gold);
}

.kk-char-detail {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border-radius: 12px;
  background: var(--kk-panel);
  border: 2px solid var(--kk-border);
  overflow-y: auto;
}

.kk-char-showcase {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 10px;
  border-radius: 10px;
  background: radial-gradient(circle at 50% 56%, rgba(0, 229, 255, 0.24), rgba(14, 22, 52, 0.84) 55%, rgba(6, 10, 24, 0.95));
  border: 1.5px solid rgba(0, 229, 255, 0.42);
  box-shadow: inset 0 0 24px rgba(0, 229, 255, 0.14);
}

.kk-turntable-stage {
  position: relative;
  width: 128px;
  height: 116px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.kk-turntable-ring {
  position: absolute;
  bottom: 4px;
  left: 50%;
  width: 106px;
  height: 28px;
  transform: translateX(-50%);
  border-radius: 50%;
  border: 2px solid rgba(0, 229, 255, 0.65);
  background: radial-gradient(ellipse at 50% 50%, rgba(255, 212, 59, 0.26) 0%, rgba(0, 229, 255, 0.18) 55%, rgba(0, 0, 0, 0) 76%);
  box-shadow: 0 0 18px rgba(0, 229, 255, 0.55), inset 0 0 10px rgba(255, 212, 59, 0.4);
  animation: kk-turntable-pedestal 2.2s ease-in-out infinite alternate;
  pointer-events: none;
}

.kk-turntable-tag {
  position: absolute;
  top: 2px;
  right: 2px;
  padding: 1px 5px;
  border-radius: 999px;
  background: rgba(6, 12, 30, 0.82);
  border: 1px solid rgba(0, 229, 255, 0.45);
  font-size: 9px;
  font-weight: 900;
  letter-spacing: 0.08em;
  color: var(--kk-cyan);
  pointer-events: none;
}

.kk-char-showcase canvas {
  position: relative;
  z-index: 1;
  width: 112px;
  height: 112px;
  image-rendering: pixelated;
  filter: drop-shadow(0 6px 8px rgba(0, 0, 0, 0.65));
}

.kk-stat-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  font-weight: 800;
}

.kk-stars {
  display: flex;
  gap: 4px;
}

.kk-star {
  position: relative;
  overflow: hidden;
  width: 20px;
  height: 11px;
  border-radius: 3px;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.2);
}

.kk-star.is-filled {
  background: linear-gradient(90deg, #00d8ff, #38ff7a 48%, #ffd43b);
  border-color: #ffe46b;
  box-shadow: 0 0 10px rgba(255, 212, 59, 0.62);
  animation: kk-stat-step-fill 0.34s cubic-bezier(0.22, 1, 0.36, 1) backwards;
  animation-delay: calc(var(--star-i, 0) * 55ms);
}

/* Cards Grid (Cups, Tracks, Arenas, Missions) */
.kk-cards-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(270px, 1fr));
  gap: 12px;
  align-content: start;
}

.kk-card {
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;
  padding: 13px;
  border-radius: 12px;
  background: var(--kk-panel);
  border: 2px solid rgba(0, 229, 255, 0.32);
  transition: transform 0.12s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.14s ease, box-shadow 0.14s ease;
}

.kk-card::before {
  content: '';
  position: absolute;
  top: -30%;
  left: -80%;
  width: 45%;
  height: 165%;
  background: linear-gradient(110deg, rgba(255, 255, 255, 0) 0%, rgba(255, 255, 255, 0.18) 50%, rgba(255, 255, 255, 0) 100%);
  transform: skewX(-22deg);
  pointer-events: none;
  opacity: 0;
}

.kk-card:hover::before {
  opacity: 1;
  animation: kk-sheen-sweep 0.65s ease-out forwards;
}

.kk-card:hover {
  border-color: var(--kk-gold);
  box-shadow: 0 6px 22px rgba(0, 0, 0, 0.45), 0 0 20px rgba(0, 229, 255, 0.28);
  transform: translateY(-2px);
}

.kk-card.is-selected {
  border-color: var(--kk-gold);
  box-shadow: 0 0 20px rgba(255, 212, 59, 0.4);
}

.kk-swatch-bar {
  display: flex;
  height: 7px;
  border-radius: 4px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.2);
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
  font-size: 16px;
  font-weight: 900;
  color: #ffffff;
}

.kk-card-meta {
  font-size: 12px;
  color: var(--kk-muted);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

/* Pause Modal */
.kk-modal-center {
  position: relative;
  z-index: 1;
  margin: auto;
  width: min(440px, 92vw);
  padding: 22px;
  border-radius: 16px;
  background: var(--kk-panel);
  border: 2px solid var(--kk-gold);
  box-shadow: 0 12px 44px rgba(0, 0, 0, 0.78), 0 0 32px rgba(255, 212, 59, 0.24);
  display: flex;
  flex-direction: column;
  gap: 12px;
  text-align: center;
}

.kk-modal-center.is-entering {
  animation: kk-modal-pop-in 0.24s cubic-bezier(0.18, 0.94, 0.28, 1.1) backwards;
}

/* Options Grid */
.kk-options-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
  align-items: start;
}

.kk-opt-section {
  padding: 13px;
  border-radius: 12px;
  background: var(--kk-panel);
  border: 2px solid rgba(0, 229, 255, 0.28);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.kk-opt-section h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--kk-cyan);
  border-bottom: 1px solid rgba(0, 229, 255, 0.2);
  padding-bottom: 6px;
}

.kk-opt-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
  font-weight: 700;
}

.kk-range {
  width: 150px;
  accent-color: var(--kk-cyan);
  cursor: pointer;
}

.kk-keybind-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.kk-keybind-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 5px 8px;
  border-radius: 7px;
  background: rgba(6, 10, 24, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.14);
  font-size: 11px;
  font-weight: 700;
}

/* Results & Podium */
.kk-results-table {
  width: 100%;
  border-collapse: collapse;
  background: var(--kk-panel);
  border-radius: 10px;
  overflow: hidden;
  border: 2px solid rgba(0, 229, 255, 0.32);
}

.kk-results-table th,
.kk-results-table td {
  padding: 8px 12px;
  text-align: left;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 13px;
}

.kk-results-table th {
  background: rgba(0, 229, 255, 0.12);
  color: var(--kk-cyan);
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.kk-results-table tr.is-human {
  background: rgba(255, 212, 59, 0.14);
  font-weight: 800;
}

.kk-podium-stage {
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
  width: 156px;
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

.kk-podium-slot canvas {
  width: 84px;
  height: 84px;
  image-rendering: pixelated;
  animation: kk-bounce 1.2s ease-in-out infinite;
  filter: drop-shadow(0 6px 10px rgba(0, 0, 0, 0.65));
}

.kk-podium-block {
  position: relative;
  overflow: hidden;
  width: 100%;
  border-radius: 10px 10px 0 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 8px;
  font-weight: 900;
  border: 2px solid rgba(255, 255, 255, 0.4);
}

.kk-podium-block.p1 {
  height: 94px;
  background: linear-gradient(180deg, #ffe259, #d98200);
  color: #160c00;
  box-shadow: 0 0 30px rgba(255, 212, 59, 0.62), inset 0 1px 0 rgba(255, 255, 255, 0.7);
}

.kk-podium-block.p1::after {
  content: '';
  position: absolute;
  top: -20%;
  left: -80%;
  width: 55%;
  height: 150%;
  background: linear-gradient(110deg, rgba(255, 255, 255, 0) 0%, rgba(255, 255, 255, 0.58) 50%, rgba(255, 255, 255, 0) 100%);
  transform: skewX(-24deg);
  animation: kk-gold-sheen-loop 2.8s ease-in-out infinite;
  pointer-events: none;
}

.kk-podium-block.p2 { height: 68px; background: linear-gradient(180deg, #dce6fa, #7e92b8); color: #0b1224; }
.kk-podium-block.p3 { height: 52px; background: linear-gradient(180deg, #f09c5e, #964918); color: #1a0b02; }

.kk-trophy-gleam {
  position: relative;
  overflow: hidden;
  box-shadow: 0 0 24px rgba(255, 212, 59, 0.68), inset 0 0 12px rgba(255, 255, 255, 0.35);
  animation: kk-trophy-shimmer 2.1s ease-in-out infinite alternate;
}

.kk-badge-burst-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
}

.kk-badge-burst {
  position: relative;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 14px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  border: 2px solid var(--kk-gold);
  background: linear-gradient(90deg, rgba(84, 52, 8, 0.94), rgba(140, 82, 10, 0.94));
  color: #fff39e;
  box-shadow: 0 0 20px rgba(255, 212, 59, 0.62);
  animation: kk-badge-pop-in 0.42s cubic-bezier(0.18, 0.94, 0.26, 1.18) backwards;
  animation-delay: calc(var(--burst-i, 0) * 90ms);
}

.kk-badge-burst::after {
  content: '';
  position: absolute;
  top: -25%;
  left: -80%;
  width: 50%;
  height: 150%;
  background: linear-gradient(110deg, rgba(255, 255, 255, 0) 0%, rgba(255, 255, 255, 0.52) 50%, rgba(255, 255, 255, 0) 100%);
  transform: skewX(-22deg);
  animation: kk-gold-sheen-loop 2.6s ease-in-out infinite;
  pointer-events: none;
}

.kk-badge-burst--cyan {
  border-color: var(--kk-cyan);
  background: linear-gradient(90deg, rgba(8, 48, 76, 0.94), rgba(12, 84, 112, 0.94));
  color: #baf9ff;
  box-shadow: 0 0 20px rgba(0, 229, 255, 0.58);
}

.kk-badge-burst--magenta {
  border-color: var(--kk-pink);
  background: linear-gradient(90deg, rgba(76, 10, 68, 0.94), rgba(132, 18, 108, 0.94));
  color: #ffc2f4;
  box-shadow: 0 0 22px rgba(255, 43, 214, 0.65);
}

/* Trophy Room Overlay */
.kk-trophy-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 20px;
  background: linear-gradient(180deg, rgba(6, 10, 24, 0.88), rgba(6, 10, 24, 0.2));
  border-bottom: 1px solid rgba(0, 229, 255, 0.25);
}

.kk-trophy-bottom {
  margin-top: auto;
  padding: 12px 20px 16px;
  background: linear-gradient(0deg, rgba(6, 10, 24, 0.94), rgba(6, 10, 24, 0.25));
  border-top: 1px solid rgba(0, 229, 255, 0.28);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.kk-trophy-strip {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding-bottom: 4px;
}

/* ================= F9 PLAYTEST DRAWER ================= */

.kk-drawer {
  position: absolute;
  top: 8px;
  right: 8px;
  max-height: calc(100vh - 16px);
  width: 316px;
  max-width: 92vw;
  border-radius: 12px;
  background: rgba(8, 12, 26, 0.95);
  border: 2px solid var(--kk-pink);
  box-shadow: 0 10px 36px rgba(0, 0, 0, 0.78);
  display: none;
  flex-direction: column;
  pointer-events: auto;
  z-index: 40;
  overflow: hidden;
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
  border-radius: 7px;
  background: rgba(0, 0, 0, 0.45);
  border: 1px solid rgba(0, 229, 255, 0.25);
}

.kk-drawer-sec {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 5px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
}

.kk-drawer-sec-title {
  font-size: 9px;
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
  border-radius: 6px;
  border: 1px solid rgba(0, 229, 255, 0.42);
  background: #0d1530;
  color: var(--kk-text);
  font-size: 10px;
  font-weight: 700;
}

.kk-powerup-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 3px;
}

.kk-powerup-grid .kk-btn {
  padding: 4px 3px;
  font-size: 9px;
}

@keyframes kk-pop {
  0% { transform: scale(1.45); opacity: 0.35; }
  100% { transform: scale(1); opacity: 1; }
}

@keyframes kk-countdown-slam {
  0% { transform: scale(2.1) translateY(-14px); opacity: 0.15; }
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
  0% { transform: scale(0.66); opacity: 0; }
  14% { transform: scale(1.08); opacity: 1; }
  26% { transform: scale(1); opacity: 1; }
  76% { transform: scale(1); opacity: 1; }
  100% { transform: scale(0.95) translateY(-10px); opacity: 0; }
}

@keyframes kk-threat-pulse {
  0% { transform: translateX(-50%) scale(0.96); opacity: 0.86; }
  100% { transform: translateX(-50%) scale(1.04); opacity: 1; }
}

@keyframes kk-threat-pulse-urgent {
  0% { transform: translateX(-50%) scale(0.97); opacity: 0.92; }
  100% { transform: translateX(-50%) scale(1.08); opacity: 1; }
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
  0% { transform: scale(1); background: rgba(0, 229, 255, 0.16); color: var(--kk-cyan); }
  38% { transform: scale(1.26); background: rgba(255, 212, 59, 0.92); color: #060914; border-color: #ffffff; box-shadow: 0 0 14px rgba(255, 212, 59, 0.95); }
  100% { transform: scale(1); background: rgba(0, 229, 255, 0.16); color: var(--kk-cyan); }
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

@keyframes kk-logo-chrome-sheen {
  0%, 42% { background-position: 100% 50%; }
  72% { background-position: 0% 50%; }
  100% { background-position: 0% 50%; }
}

@keyframes kk-title-btn-in {
  0% { opacity: 0; transform: translateX(-16px) scale(0.96); }
  100% { opacity: 1; transform: translateX(0) scale(1); }
}

@keyframes kk-cta-warm-pulse {
  0% { box-shadow: 0 3px 0 rgba(0, 0, 0, 0.55), 0 0 12px rgba(255, 212, 59, 0.42); }
  100% { box-shadow: 0 3px 0 rgba(0, 0, 0, 0.55), 0 0 28px rgba(255, 186, 36, 0.85), 0 0 42px rgba(255, 140, 24, 0.35); }
}

@keyframes kk-screen-fade-in {
  0% { opacity: 0; }
  100% { opacity: 1; }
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
  0% { box-shadow: 0 0 16px rgba(255, 212, 59, 0.45); }
  100% { box-shadow: 0 0 32px rgba(255, 226, 77, 0.92), 0 0 48px rgba(255, 140, 36, 0.4); }
}

@keyframes kk-badge-pop-in {
  0% { opacity: 0; transform: scale(0.68) translateY(8px); }
  100% { opacity: 1; transform: scale(1) translateY(0); }
}

@keyframes kk-flash {
  0% { opacity: 1; transform: scale(1); }
  100% { opacity: 0.52; transform: scale(1.04); }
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
    grid-template-columns: 1fr 270px;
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

.kk-gp-focus,
.is-gp-focus {
  position: relative;
  z-index: 4;
  outline: 3px solid var(--kk-gold) !important;
  outline-offset: 2px;
  border-color: #ffffff !important;
  box-shadow:
    0 0 0 2px rgba(6, 10, 24, 0.92),
    0 0 20px rgba(0, 229, 255, 0.78),
    0 0 32px rgba(255, 212, 59, 0.62),
    inset 0 0 14px rgba(0, 229, 255, 0.28) !important;
  transform: translateY(-1px) scale(1.022);
  animation: kk-gp-pulse 1.05s ease-in-out infinite alternate;
}

.kk-btn.kk-gp-focus::after,
.kk-btn.is-gp-focus::after,
.kk-char-tile.kk-gp-focus::after,
.kk-char-tile.is-gp-focus::after {
  content: '';
  position: absolute;
  inset: 2px;
  border-radius: 5px;
  pointer-events: none;
  background:
    linear-gradient(90deg, var(--kk-gold) 7px, transparent 7px) top left / 100% 2px no-repeat,
    linear-gradient(180deg, var(--kk-gold) 7px, transparent 7px) top left / 2px 100% no-repeat,
    linear-gradient(-90deg, var(--kk-cyan) 7px, transparent 7px) top right / 100% 2px no-repeat,
    linear-gradient(180deg, var(--kk-cyan) 7px, transparent 7px) top right / 2px 100% no-repeat,
    linear-gradient(90deg, var(--kk-cyan) 7px, transparent 7px) bottom left / 100% 2px no-repeat,
    linear-gradient(0deg, var(--kk-cyan) 7px, transparent 7px) bottom left / 2px 100% no-repeat,
    linear-gradient(-90deg, var(--kk-gold) 7px, transparent 7px) bottom right / 100% 2px no-repeat,
    linear-gradient(0deg, var(--kk-gold) 7px, transparent 7px) bottom right / 2px 100% no-repeat;
  opacity: 0.95;
}

.kk-btn-primary.kk-gp-focus,
.kk-btn-primary.is-gp-focus {
  outline-color: var(--kk-cyan) !important;
  box-shadow:
    0 0 0 2px rgba(6, 10, 24, 0.92),
    0 0 26px rgba(255, 212, 59, 0.92),
    0 0 36px rgba(0, 229, 255, 0.72) !important;
}

.kk-range.kk-gp-focus,
.kk-range.is-gp-focus,
input[type='checkbox'].kk-gp-focus,
input[type='checkbox'].is-gp-focus {
  border-radius: 6px;
  outline-offset: 4px;
}

@keyframes kk-gp-pulse {
  0% {
    outline-color: var(--kk-gold);
    box-shadow:
      0 0 0 2px rgba(6, 10, 24, 0.92),
      0 0 14px rgba(0, 229, 255, 0.65),
      0 0 22px rgba(255, 212, 59, 0.45),
      inset 0 0 10px rgba(0, 229, 255, 0.2);
  }
  100% {
    outline-color: var(--kk-cyan);
    box-shadow:
      0 0 0 2px rgba(6, 10, 24, 0.92),
      0 0 22px rgba(0, 229, 255, 0.9),
      0 0 32px rgba(255, 212, 59, 0.7),
      inset 0 0 14px rgba(255, 212, 59, 0.25);
  }
}

/* ================= CONTROLLER PROMPT BAR & GLYPHS ================= */

.kk-prompt-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px 16px;
  padding: 7px 14px;
  border-radius: 10px;
  background: rgba(6, 10, 26, 0.88);
  border: 1.5px solid rgba(0, 229, 255, 0.34);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.05em;
  color: var(--kk-muted);
  flex-shrink: 0;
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
  border-radius: 999px;
  background: rgba(8, 22, 46, 0.9);
  border: 1.5px solid rgba(0, 229, 255, 0.55);
  color: var(--kk-cyan);
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.kk-prompt-badge.is-connected {
  border-color: var(--kk-green);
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
  border-radius: 999px;
  border: 1.5px solid rgba(0, 229, 255, 0.6);
  background: linear-gradient(180deg, rgba(24, 42, 86, 0.96), rgba(10, 18, 42, 0.98));
  color: #f3f7ff;
  font-family: var(--kk-font-mono);
  font-size: 11px;
  font-weight: 900;
  line-height: 1;
  letter-spacing: 0.02em;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.24), 0 2px 0 rgba(0, 0, 0, 0.6);
  white-space: nowrap;
}

.kk-glyph--xbox {
  border-color: #38ff7a;
  background: linear-gradient(180deg, #1b5c30 0%, #0d321a 100%);
  color: #c8ffda;
}

.kk-glyph--ps,
.kk-glyph--playstation {
  border-color: #63abff;
  background: linear-gradient(180deg, #1e3b82 0%, #0e1d47 100%);
  color: #dceeff;
}

.kk-glyph--nintendo {
  border-color: #ff5c7c;
  background: linear-gradient(180deg, #7d1d32 0%, #440d1a 100%);
  color: #ffd9e1;
}

.kk-glyph--generic {
  border-color: var(--kk-cyan);
  background: linear-gradient(180deg, #124861 0%, #082334 100%);
  color: #c2f8ff;
}

.kk-glyph--key,
.kk-glyph--touch {
  border-radius: 5px;
  border-color: rgba(168, 188, 226, 0.65);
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
  border-radius: 999px;
  background: rgba(8, 14, 34, 0.95);
  border: 2px solid var(--kk-cyan);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.68), 0 0 20px rgba(0, 229, 255, 0.36);
  color: var(--kk-text);
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: opacity 0.22s ease, transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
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
  border-color: var(--kk-green);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.68), 0 0 20px rgba(56, 255, 122, 0.38);
}

.kk-controller-toast--ps,
.kk-controller-toast--playstation {
  border-color: #63abff;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.68), 0 0 20px rgba(99, 171, 255, 0.4);
}

.kk-controller-toast--nintendo {
  border-color: #ff5c7c;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.68), 0 0 20px rgba(255, 92, 124, 0.4);
}

.kk-controller-toast--touch {
  border-color: var(--kk-gold);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.68), 0 0 20px rgba(255, 212, 59, 0.38);
}

/* ================= LIVE CONTROLLER DIAGNOSTIC TESTER ================= */

.kk-ctrl-tester {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(6, 10, 24, 0.84);
  border: 1.5px solid rgba(0, 229, 255, 0.34);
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
  border-radius: 7px;
  background: rgba(14, 22, 48, 0.86);
  border: 1px solid rgba(255, 255, 255, 0.14);
  font-size: 11px;
  font-weight: 800;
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
  border-radius: 4px;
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
  border-radius: 3px;
  background: linear-gradient(90deg, var(--kk-cyan), var(--kk-gold));
}

.kk-ctrl-buttons-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.kk-ctrl-btn-chip {
  padding: 3px 7px;
  border-radius: 5px;
  background: rgba(16, 24, 52, 0.85);
  border: 1px solid rgba(158, 176, 214, 0.3);
  color: var(--kk-muted);
  font-family: var(--kk-font-mono);
  font-size: 10px;
  font-weight: 800;
}

.kk-ctrl-btn-chip.is-pressed {
  border-color: var(--kk-gold);
  background: rgba(255, 212, 59, 0.24);
  color: var(--kk-gold);
  box-shadow: 0 0 10px rgba(255, 212, 59, 0.45);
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

/* Top-Center Compact Utility Bar (positioned right under Rear-View Mirror bezel!) */
.kk-touch-topbar {
  position: absolute;
  top: calc(15.5% + 6px);
  left: 50%;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border-radius: 999px;
  background: rgba(7, 11, 26, 0.78);
  border: 1.5px solid rgba(0, 229, 255, 0.42);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5);
  pointer-events: auto;
  touch-action: none;
}

.kk-touch-util-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 30px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1.5px solid rgba(0, 229, 255, 0.35);
  background: rgba(16, 26, 58, 0.88);
  color: var(--kk-text);
  font-family: var(--kk-font-ui);
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.06em;
  cursor: pointer;
  pointer-events: auto;
  touch-action: none;
  transition: transform 0.06s ease, border-color 0.1s ease, background 0.1s ease;
}

.kk-touch-util-btn:active,
.kk-touch-util-btn.is-active {
  border-color: var(--kk-gold);
  background: rgba(76, 58, 14, 0.92);
  color: var(--kk-gold);
  transform: scale(0.95);
}

.kk-touch-util-icon {
  font-size: 12px;
  line-height: 1;
}

/* Left-Bottom Steering Zone */
.kk-touch-left {
  position: absolute;
  left: max(18px, env(safe-area-inset-left));
  bottom: max(18px, env(safe-area-inset-bottom));
  pointer-events: none;
  touch-action: none;
}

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

/* Arcade Steer Pads (◀ / ▶) */
.kk-touch-steer-pads {
  display: none;
  align-items: stretch;
  gap: 12px;
  pointer-events: auto;
  touch-action: none;
}

.kk-touch-steer-pad {
  width: 108px;
  height: 112px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border-radius: 18px;
  border: 2.5px solid rgba(0, 229, 255, 0.64);
  background: linear-gradient(180deg, rgba(16, 30, 68, 0.84) 0%, rgba(7, 12, 30, 0.9) 100%);
  color: var(--kk-cyan);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.16);
  pointer-events: auto;
  touch-action: none;
  cursor: pointer;
  transition: transform 0.06s ease, border-color 0.08s ease, background 0.08s ease, box-shadow 0.08s ease;
}

.kk-touch-steer-left {
  border-top-left-radius: 26px;
  border-bottom-left-radius: 26px;
}

.kk-touch-steer-right {
  border-top-right-radius: 26px;
  border-bottom-right-radius: 26px;
}

.kk-touch-steer-glyph {
  font-size: 32px;
  line-height: 1;
  font-weight: 900;
}

.kk-touch-steer-sub {
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.1em;
  color: var(--kk-muted);
}

.kk-touch-steer-pad.is-active {
  border-color: var(--kk-gold);
  background: linear-gradient(180deg, rgba(78, 62, 14, 0.92) 0%, rgba(36, 26, 8, 0.94) 100%);
  color: var(--kk-gold);
  box-shadow: 0 0 24px rgba(255, 212, 59, 0.65), inset 0 0 14px rgba(255, 212, 59, 0.28);
  transform: scale(0.95);
}

.kk-touch-steer-pad.is-active .kk-touch-steer-sub {
  color: #fff3b0;
}

/* Right-Bottom Arcade Action Cluster */
.kk-touch-right {
  position: absolute;
  right: max(18px, env(safe-area-inset-right));
  bottom: max(18px, env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  pointer-events: none;
  touch-action: none;
}

.kk-touch-action-row {
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  gap: 10px;
  pointer-events: none;
}

.kk-touch-btn {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  border-radius: 18px;
  border: 2.5px solid rgba(0, 229, 255, 0.58);
  background: linear-gradient(180deg, rgba(16, 28, 64, 0.84) 0%, rgba(7, 12, 28, 0.9) 100%);
  color: var(--kk-text);
  font-family: var(--kk-font-ui);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.54), inset 0 1px 0 rgba(255, 255, 255, 0.16);
  pointer-events: auto;
  touch-action: none;
  cursor: pointer;
  transition: transform 0.06s ease, border-color 0.08s ease, box-shadow 0.08s ease, background 0.08s ease;
}

.kk-touch-btn-label {
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.07em;
  line-height: 1.05;
}

.kk-touch-btn-sub {
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.07em;
  color: var(--kk-muted);
  line-height: 1.05;
  max-width: 92%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kk-touch-btn.is-active {
  transform: scale(0.93);
}

/* DRIFT / HOP Button */
.kk-touch-btn--drift {
  width: 86px;
  height: 86px;
  border-radius: 50%;
  border-color: var(--kk-cyan);
  background: radial-gradient(circle at 50% 35%, rgba(16, 62, 92, 0.88), rgba(6, 18, 38, 0.92));
}

.kk-touch-btn--drift.is-active {
  border-color: #ffffff;
  box-shadow: 0 0 24px rgba(0, 229, 255, 0.8);
}

.kk-touch-btn--drift.tier-1 {
  border-color: #00f5ff;
  background: radial-gradient(circle at 50% 35%, rgba(0, 168, 224, 0.92), rgba(6, 36, 68, 0.95));
  box-shadow: 0 0 24px rgba(0, 229, 255, 0.85);
}

.kk-touch-btn--drift.tier-1 .kk-touch-btn-sub { color: #b8fbff; }

.kk-touch-btn--drift.tier-2 {
  border-color: #38ff7a;
  background: radial-gradient(circle at 50% 35%, rgba(22, 168, 78, 0.92), rgba(8, 46, 22, 0.95));
  box-shadow: 0 0 28px rgba(56, 255, 122, 0.9);
}

.kk-touch-btn--drift.tier-2 .kk-touch-btn-sub { color: #c7ffd9; }

.kk-touch-btn--drift.tier-3 {
  border-color: #ffe135;
  background: radial-gradient(circle at 50% 35%, rgba(242, 152, 0, 0.95), rgba(84, 38, 4, 0.96));
  box-shadow: 0 0 32px rgba(255, 212, 59, 0.96);
}

.kk-touch-btn--drift.tier-3 .kk-touch-btn-sub { color: #fff8ba; }

/* ITEM Button */
.kk-touch-btn--item {
  width: 78px;
  height: 78px;
  border-radius: 50%;
  border-color: rgba(255, 212, 59, 0.45);
  background: radial-gradient(circle at 50% 35%, rgba(44, 34, 18, 0.82), rgba(14, 12, 24, 0.9));
}

.kk-touch-btn--item.has-item {
  border-color: var(--kk-gold);
  background: radial-gradient(circle at 50% 35%, rgba(168, 114, 12, 0.92), rgba(48, 28, 6, 0.95));
  box-shadow: 0 0 24px rgba(255, 212, 59, 0.72);
  animation: kk-item-ready-pulse 0.9s ease-in-out infinite alternate;
}

.kk-touch-btn--item.has-item .kk-touch-btn-sub {
  color: #fff3a6;
}

.kk-touch-btn--item.is-active {
  border-color: #ffffff;
  box-shadow: 0 0 28px rgba(255, 212, 59, 0.95);
}

@keyframes kk-item-ready-pulse {
  0% { box-shadow: 0 0 14px rgba(255, 212, 59, 0.55); }
  100% { box-shadow: 0 0 28px rgba(255, 212, 59, 0.95), inset 0 0 14px rgba(255, 212, 59, 0.3); }
}

/* Compact Secondary REAR Pill */
.kk-touch-btn--rear {
  width: 56px;
  height: 54px;
  border-radius: 14px;
  border-color: rgba(255, 140, 36, 0.6);
  background: linear-gradient(180deg, rgba(58, 30, 12, 0.84), rgba(22, 12, 8, 0.9));
}

.kk-touch-btn--rear .kk-touch-btn-label {
  font-size: 11px;
  color: #ffc285;
}

.kk-touch-btn--rear.is-active {
  border-color: var(--kk-orange);
  background: linear-gradient(180deg, rgba(168, 76, 12, 0.94), rgba(74, 28, 6, 0.96));
  box-shadow: 0 0 20px rgba(255, 140, 36, 0.8);
}

/* GAS & BRAKE Pedals */
.kk-touch-btn--gas {
  width: 116px;
  height: 88px;
  border-radius: 20px;
  border-color: var(--kk-green);
  background: linear-gradient(180deg, rgba(16, 108, 52, 0.88) 0%, rgba(6, 42, 20, 0.94) 100%);
}

.kk-touch-btn--gas .kk-touch-btn-label {
  font-size: 16px;
  color: #c8ffda;
}

.kk-touch-btn--gas.is-active {
  border-color: #ffffff;
  background: linear-gradient(180deg, rgba(32, 184, 90, 0.96) 0%, rgba(12, 86, 40, 0.96) 100%);
  box-shadow: 0 0 26px rgba(56, 255, 122, 0.88);
}

.kk-touch-btn--gas.is-auto {
  border-style: dashed;
  box-shadow: 0 0 16px rgba(56, 255, 122, 0.42), inset 0 0 12px rgba(56, 255, 122, 0.18);
}

.kk-touch-auto-tag {
  display: none;
  position: absolute;
  top: 5px;
  right: 7px;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--kk-green);
  color: #041d0d;
  font-size: 9px;
  font-weight: 900;
  letter-spacing: 0.08em;
}

.kk-touch-btn--brake {
  width: 84px;
  height: 76px;
  border-radius: 18px;
  border-color: rgba(255, 59, 92, 0.78);
  background: linear-gradient(180deg, rgba(118, 18, 42, 0.86) 0%, rgba(48, 8, 18, 0.92) 100%);
}

.kk-touch-btn--brake .kk-touch-btn-label {
  font-size: 12px;
  color: #ffc2ce;
}

.kk-touch-btn--brake.is-active {
  border-color: #ffffff;
  background: linear-gradient(180deg, rgba(204, 32, 68, 0.96) 0%, rgba(96, 12, 32, 0.96) 100%);
  box-shadow: 0 0 24px rgba(255, 59, 92, 0.85);
}

/* ================= SUBTLE TOUCHPAD STEER ARC INDICATOR ================= */

.kk-touchpad-arc {
  position: absolute;
  bottom: max(14px, env(safe-area-inset-bottom));
  left: 50%;
  transform: translateX(-50%) translateY(8px);
  width: 172px;
  padding: 5px 10px 7px;
  border-radius: 999px;
  background: rgba(6, 10, 26, 0.84);
  border: 1.5px solid rgba(0, 229, 255, 0.48);
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.5), 0 0 14px rgba(0, 229, 255, 0.25);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  opacity: 0;
  pointer-events: none;
  z-index: 15;
  transition: opacity 0.2s ease, transform 0.2s ease;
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
  font-size: 9px;
  font-weight: 900;
  letter-spacing: 0.14em;
  color: var(--kk-cyan);
  line-height: 1;
}

.kk-touchpad-arc-track {
  position: relative;
  width: 100%;
  height: 7px;
  border-radius: 999px;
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
  border-radius: 1px;
}

.kk-touchpad-arc-fill {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 0%;
  border-radius: 999px;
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

/* ================= HUD CLEARANCE WHEN TOUCH OVERLAY IS ACTIVE ================= */

.kk-has-touch-controls .kk-minimap-box:not(.is-split) {
  top: 132px;
  left: max(14px, env(safe-area-inset-left));
  bottom: auto;
  width: 122px;
  height: 122px;
}

.kk-has-touch-controls .kk-hud-grid.players-1 .kk-hud-br {
  top: 130px;
  right: max(14px, env(safe-area-inset-right));
  bottom: auto;
  transform: scale(0.86);
  transform-origin: top right;
}

.kk-has-touch-controls .kk-hud-grid.players-1 .kk-hud-tc {
  top: calc(15.5% + 52px);
}

.kk-has-touch-controls .kk-hud-grid.players-1 .kk-callout-anchor {
  top: calc(15.5% + 114px);
  transform: translateX(-50%) scale(0.86);
  transform-origin: top center;
}

/* ================= RESPONSIVE: TABLET & TESLA WIDE TOUCHSCREEN ================= */

@media (pointer: coarse) and (min-width: 900px), (min-width: 1280px) and (min-height: 760px) {
  .kk-touch-stick-zone {
    width: 204px;
    height: 204px;
  }
  .kk-touch-stick-base {
    width: 176px;
    height: 176px;
  }
  .kk-touch-stick-puck {
    width: 68px;
    height: 68px;
  }
  .kk-touch-steer-pad {
    width: 118px;
    height: 116px;
  }
  .kk-touch-btn--drift {
    width: 92px;
    height: 92px;
  }
  .kk-touch-btn--item {
    width: 82px;
    height: 82px;
  }
  .kk-touch-btn--gas {
    width: 124px;
    height: 92px;
  }
  .kk-touch-btn--brake {
    width: 90px;
    height: 80px;
  }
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
  .kk-title-layout {
    padding: max(14px, env(safe-area-inset-top)) max(14px, env(safe-area-inset-right)) max(14px, env(safe-area-inset-bottom)) max(14px, env(safe-area-inset-left));
    overflow-y: auto;
    touch-action: pan-y;
    gap: 12px;
  }

  .kk-title-top {
    flex-direction: column;
    gap: 8px;
  }

  .kk-logo-title {
    font-size: clamp(32px, 10vw, 48px);
  }

  .kk-title-center {
    flex-direction: column;
    align-items: stretch;
    padding: 6px 0;
  }

  .kk-title-nav {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    width: 100%;
    gap: 8px;
  }

  .kk-title-nav .kk-btn {
    padding: 11px 10px;
    font-size: 11px;
    min-height: 44px;
  }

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

  .kk-has-touch-controls .kk-minimap-box:not(.is-split) {
    top: 94px;
    left: 8px;
    bottom: auto;
    width: 80px;
    height: 80px;
  }

  .kk-has-touch-controls .kk-hud-grid.players-1 .kk-hud-br {
    top: auto;
    bottom: calc(184px + env(safe-area-inset-bottom));
    right: 8px;
    transform: scale(0.76);
    transform-origin: bottom right;
  }

  .kk-has-touch-controls .kk-hud-grid.players-1 .kk-hud-tc {
    top: calc(15.5% + 48px);
    transform: translateX(-50%) scale(0.84);
    transform-origin: top center;
  }

  .kk-has-touch-controls .kk-hud-grid.players-1 .kk-callout-anchor {
    top: calc(15.5% + 104px);
    transform: translateX(-50%) scale(0.78);
    transform-origin: top center;
  }

  /* Compact Portrait Touch Controls (zero collision even at 375px wide!) */
  .kk-touch-topbar {
    top: calc(15.5% + 6px);
    gap: 4px;
    padding: 3px 5px;
  }

  .kk-touch-util-btn {
    min-height: 28px;
    padding: 3px 8px;
    font-size: 9px;
  }

  .kk-touch-left {
    left: max(10px, env(safe-area-inset-left));
    bottom: max(14px, env(safe-area-inset-bottom));
  }

  .kk-touch-stick-zone {
    width: 144px;
    height: 144px;
  }

  .kk-touch-stick-base {
    width: 128px;
    height: 128px;
  }

  .kk-touch-stick-puck {
    width: 50px;
    height: 50px;
  }

  .kk-touch-steer-pads {
    gap: 6px;
  }

  .kk-touch-steer-pad {
    width: 72px;
    height: 88px;
    border-radius: 14px;
  }

  .kk-touch-steer-glyph {
    font-size: 24px;
  }

  .kk-touch-right {
    right: max(10px, env(safe-area-inset-right));
    bottom: max(14px, env(safe-area-inset-bottom));
    gap: 8px;
  }

  .kk-touch-action-row {
    gap: 6px;
  }

  .kk-touch-btn--drift {
    width: 68px;
    height: 68px;
  }

  .kk-touch-btn--item {
    width: 62px;
    height: 62px;
  }

  .kk-touch-btn--rear {
    width: 46px;
    height: 44px;
    border-radius: 11px;
  }

  .kk-touch-btn--gas {
    width: 96px;
    height: 76px;
    border-radius: 16px;
  }

  .kk-touch-btn--brake {
    width: 72px;
    height: 68px;
    border-radius: 15px;
  }

  .kk-touch-btn-label {
    font-size: 11px;
  }

  .kk-touch-btn--gas .kk-touch-btn-label {
    font-size: 14px;
  }

  .kk-touch-btn-sub {
    font-size: 9px;
  }
}

/* ================= RESPONSIVE: PHONE LANDSCAPE (max-height: 500px) ================= */

@media (max-height: 500px) and (orientation: landscape) {
  .kk-title-layout {
    padding: 8px max(16px, env(safe-area-inset-right)) 8px max(16px, env(safe-area-inset-left));
    overflow-y: auto;
    touch-action: pan-y;
    gap: 6px;
  }

  .kk-logo-title {
    font-size: clamp(26px, 5vw, 40px);
  }

  .kk-logo-sub {
    font-size: 11px;
  }

  .kk-title-center {
    padding: 4px 0;
  }

  .kk-title-nav {
    grid-template-columns: repeat(3, minmax(145px, 1fr));
    gap: 6px;
  }

  .kk-title-nav .kk-btn {
    padding: 8px 10px;
    font-size: 11px;
    min-height: 38px;
  }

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
    grid-template-columns: 1fr 220px;
    gap: 10px;
  }

  .kk-char-showcase canvas {
    width: 72px;
    height: 72px;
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
    top: 88px;
    left: max(10px, env(safe-area-inset-left));
    bottom: auto;
    width: 82px;
    height: 82px;
  }

  .kk-has-touch-controls .kk-hud-grid.players-1 .kk-hud-br {
    top: 88px;
    right: max(10px, env(safe-area-inset-right));
    bottom: auto;
    transform: scale(0.66);
    transform-origin: top right;
  }

  .kk-has-touch-controls .kk-hud-grid.players-1 .kk-hud-tc {
    top: calc(15.5% + 38px);
    transform: translateX(-50%) scale(0.78);
    transform-origin: top center;
  }

  .kk-has-touch-controls .kk-hud-grid.players-1 .kk-callout-anchor {
    top: calc(15.5% + 86px);
    transform: translateX(-50%) scale(0.72);
    transform-origin: top center;
  }

  .kk-turntable-stage {
    width: 88px;
    height: 80px;
  }

  .kk-turntable-ring {
    width: 74px;
    height: 20px;
  }

  /* Compact Landscape Touch Controls */
  .kk-touch-topbar {
    top: calc(15.5% + 4px);
    gap: 4px;
    padding: 2px 5px;
  }

  .kk-touch-util-btn {
    min-height: 26px;
    padding: 2px 8px;
    font-size: 9px;
  }

  .kk-touch-left {
    left: max(12px, env(safe-area-inset-left));
    bottom: max(10px, env(safe-area-inset-bottom));
  }

  .kk-touch-stick-zone {
    width: 138px;
    height: 138px;
  }

  .kk-touch-stick-base {
    width: 122px;
    height: 122px;
  }

  .kk-touch-stick-puck {
    width: 48px;
    height: 48px;
  }

  .kk-touch-steer-pads {
    gap: 8px;
  }

  .kk-touch-steer-pad {
    width: 84px;
    height: 84px;
    border-radius: 14px;
  }

  .kk-touch-steer-glyph {
    font-size: 24px;
  }

  .kk-touch-right {
    right: max(12px, env(safe-area-inset-right));
    bottom: max(10px, env(safe-area-inset-bottom));
    gap: 6px;
  }

  .kk-touch-action-row {
    gap: 7px;
  }

  .kk-touch-btn--drift {
    width: 62px;
    height: 62px;
  }

  .kk-touch-btn--item {
    width: 58px;
    height: 58px;
  }

  .kk-touch-btn--rear {
    width: 46px;
    height: 44px;
    border-radius: 11px;
  }

  .kk-touch-btn--gas {
    width: 92px;
    height: 68px;
    border-radius: 15px;
  }

  .kk-touch-btn--brake {
    width: 68px;
    height: 60px;
    border-radius: 14px;
  }

  .kk-touch-btn-label {
    font-size: 11px;
  }

  .kk-touch-btn--gas .kk-touch-btn-label {
    font-size: 13px;
  }

  .kk-touch-btn-sub {
    font-size: 8px;
  }

  .kk-touchpad-arc {
    bottom: 8px;
    width: 144px;
    padding: 4px 8px 5px;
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
