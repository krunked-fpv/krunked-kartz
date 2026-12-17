# Krunked Kartz

A standalone, IP-clean, multi-era retro 3D kart racing and battle arena game running natively on WebGL2 (Three.js) at 30 / 60 / 90 / 120 FPS with a deterministic 60 Hz physics simulation, Studio PBR hero `.glb` karts with a live `3D Arcade <-> 2D Retro` toggle, synthesized 4-era Web Audio, Two-Thumb Auto-Gas multi-touch controls, and optional hot-swappable Custom Pack support via Vite dev middleware or browser IndexedDB folder import.

## Features

- **60 Hz Deterministic Kart Physics**: 8-gear transmission curve, 4 speed classes (`25cc`, `50cc`, `100cc`, `150cc`) + Mirror Mode, speed-scaled constant-radius drift arcs with 3-tier hop-drift boosts, mid-air Ramp Trick-Boosts, countdown start-rev turbo, 3.0s-to-3.5s slipstream drafting, Incoming-Threat Lock-On radar warnings, 14 distinct road/off-road/hazard surface types, and swept anti-stick wall deflection.
- **11-Item Rubberbanded Arsenal**: Turbo Spark, Hyper Boost, Mega Nitro, Bouncing Melons, Triple Orbit Melons, Pangapple Bombs, Gelato Splats, Homing Loco-Nuts, Pump-King Juggernauts, Tomato Barrage, and Beeta-Blokka Shields with hold-to-trail rear protection, 8-rank weighted roulette pools, and Golden Shroom Super Golden invincibility.
- **4 Retro Visual Eras & 48 Tracks**: 12 Cups (with real-engine Biome Cup Postcards) across VR Retro, Super 16-bit, Advance, and Ultra 64 eras, each with bespoke skies, track geometry, hazards, shortcuts, rings, and Golden Shrooms.
- **Full Arcade Suite**: Grand Prix (4-race cups with trophies & podium), Quick Race, Time Trials with deterministic Ghost recording/playback, spacious 1.75× Battle Mania (9 Arenas × 3 modes: Classic Elimination, Relic Keep-Away, Power-Glove KO), 16 Mission Mania challenges (including 2 Boss Fights), 2P–4P Local Split-Screen, and a 3D Trophy Room.
- **30-Slot Inked WebP Roster & Hero `.glb` Karts**: Original Krunked roster (`Josh`, `krunked`, `Scott`, `Jared`, `D-Love`, `Panyard`, `C-Wade`, `Mowissa`, `Violet`, `Ozias` + alternate variants `2` and `3`) with distinct 1★–5★ Top Speed, Acceleration, and Handling profiles, 10 sculpted Studio PBR `.glb` hero karts across 3 material tiers, and instant fallback to 25-angle pixel billboards.
- **Dual-Mode Asset Pipeline & QA Telemetry**: Ships 100% original built-in 3D/2D art and 4-era Web Audio synthesizer; optionally loads user-owned local Custom Packs without shipping third-party assets, plus `window.__KRUNKED_QA__.getState()` and the `F9` Playtest Drawer.

## Quick Start

```bash
npm install
npm run dev
```

## Scripts

- `npm run dev` — Start Vite dev server
- `npm run play` — Start Vite dev server on `http://127.0.0.1:4173`
- `npm run typecheck` — Run strict TypeScript checking
- `npm run test` — Run deterministic Vitest unit suite
- `npm run verify:assets` — Verify built-in & custom pack parity, roster hygiene, and IP firewall
- `npm run verify:sim` — Run headless multi-track, battle, mission, and determinism soak
- `npm run build` — Typecheck and build static `dist/` bundle for GitHub Pages
- `npm run oracle` — Generate local oracle metadata from an owned Steam install (gitignored)
- `npm run extract` — Extract an owned local Custom Pack into `.krunked-kartz-assets/` (gitignored)

## Controls (Default Player 1, Rebindable in Options)

- **Steer**: `A`/`D` or `Left`/`Right`
- **Accelerate**: `W` or `Up`
- **Brake / Reverse**: `S` or `Down`
- **Hop / Drift**: `Space` or `Shift`
- **Use / Hold to Trail Item**: `E`, `J`, `Enter`, or `Left Click`
- **Aim Backward / Look Back**: `Q` / `Tab`
- **Toggle Camera (Chase / Cockpit)**: `C`
- **Pause**: `Escape` or `P`
- **Playtest Telemetry Drawer**: `F9`
- **Gamepad**: Full standard Gamepad API support for Players 1–4.
