import { describe, expect, it } from 'vitest';
import { CHARACTERS, TRACKS } from '../src/data/index.js';
import { createSimWorld } from '../src/sim/index.js';
import type { KartState } from '../src/contracts/index.js';
import { CameraRig, TrickLandingTracker } from '../src/render/cameraRig.js';

function makeKart(): KartState {
  const world = createSimWorld({
    mode: 'quickRace',
    seed: 7,
    speedClass: 2,
    mirror: false,
    humanCount: 1,
    totalKarts: 8,
    track: TRACKS[0],
    characters: CHARACTERS,
  });
  const kart = world.state.karts.find((k) => k.isHuman) ?? world.state.karts[0];
  return { ...kart };
}

/** Steps a camera over a scripted airborne -> grounded sequence and returns the peak FOV. */
function peakFov(rig: CameraRig, kart: KartState, frames: Array<Partial<KartState>>): number {
  let peak = 0;
  for (const patch of frames) {
    Object.assign(kart, patch);
    const cam = rig.updatePlayerCamera(0, kart, 1, 1 / 60, 16 / 9, 'chase', false, 0, 'racing');
    peak = Math.max(peak, cam.fov);
  }
  return peak;
}

describe('explicit trick-landing camera kick', () => {
  it('fires exactly once when a pending trick boost is cashed in on a grounded landing', () => {
    const tracker = new TrickLandingTracker();
    const kart = { id: 3, trickLandingBoostPending: true, grounded: false, boostTimer: 0 };
    expect(tracker.observe(0, kart)).toBe(false);
    kart.trickLandingBoostPending = false;
    kart.grounded = true;
    kart.boostTimer = 0.9;
    expect(tracker.observe(0, kart)).toBe(true);
    expect(tracker.observe(0, kart)).toBe(false);
  });

  it('ignores a pending trick cleared by a hit (no boost) and resets when the viewport changes kart', () => {
    const tracker = new TrickLandingTracker();
    const kart = { id: 1, trickLandingBoostPending: true, grounded: false, boostTimer: 0 };
    tracker.observe(0, kart);
    kart.trickLandingBoostPending = false;
    expect(tracker.observe(0, kart)).toBe(false);

    const a = { id: 1, trickLandingBoostPending: true, grounded: false, boostTimer: 0 };
    tracker.observe(1, a);
    const b = { id: 5, trickLandingBoostPending: false, grounded: true, boostTimer: 1 };
    expect(tracker.observe(1, b)).toBe(false);
  });

  it('triggerTrickLanding hits as hard as a Tier 3 kick', () => {
    const base = makeKart();
    const airborne = { grounded: true, boostTimer: 0, trickAnimTimer: 0, trickLandingBoostPending: false };
    const settle = Array.from({ length: 4 }, () => airborne);
    const hold = Array.from({ length: 20 }, () => airborne);

    const trick = new CameraRig();
    const tier3 = new CameraRig();
    const kartA = { ...base };
    const kartB = { ...base };
    peakFov(trick, kartA, settle);
    peakFov(tier3, kartB, settle);
    trick.triggerTrickLanding(0);
    tier3.triggerBoostKick(0, 3.0);
    const a = peakFov(trick, kartA, hold);
    const b = peakFov(tier3, kartB, hold);
    expect(a).toBeCloseTo(b, 6);
    expect(a).toBeGreaterThan(peakFov(new CameraRig(), { ...base }, [...settle, ...hold]) + 4);
  });

  it('no longer infers a Tier 3 punch from a cancelled trick landing on an unrelated boost', () => {
    const base = makeKart();
    const air = { grounded: false, trickAnimTimer: 0.3, trickLandingBoostPending: true, boostTimer: 1.2 };
    const hit = { grounded: false, trickAnimTimer: 0, trickLandingBoostPending: false, boostTimer: 1.2 };
    const land = { grounded: true, trickAnimTimer: 0, trickLandingBoostPending: false, boostTimer: 1.2 };
    const frames = [
      ...Array.from({ length: 30 }, () => air),
      hit,
      ...Array.from({ length: 20 }, () => land),
    ];
    const control = [
      ...Array.from({ length: 31 }, () => ({ ...hit })),
      ...Array.from({ length: 20 }, () => land),
    ];
    const withTrick = peakFov(new CameraRig(), { ...base }, frames);
    const without = peakFov(new CameraRig(), { ...base }, control);
    expect(withTrick).toBeCloseTo(without, 6);
  });
});
