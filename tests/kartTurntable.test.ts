import { describe, expect, it } from 'vitest';
import { CHARACTERS, TRACKS } from '../src/data/index.js';
import { getKartLook } from '../src/assets/kartArt.js';
import { createSimWorld } from '../src/sim/index.js';
import { KartModelManager, getChassisFxAnchors } from '../src/render/kartModels.js';
import {
  KartTurntable,
  SHOWCASE_CELEBRATE_SEC,
  applyShowcaseTiming,
  createShowcaseKartView,
} from '../src/render/kartTurntable.js';

const byId: Record<string, (typeof CHARACTERS)[number]> = {};
for (const c of CHARACTERS) byId[c.id] = c;

describe('Character Select 3D turntable', () => {
  it('builds a neutral idle showcase kart parked at the origin', () => {
    const v = createShowcaseKartView();
    expect(v.grounded).toBe(true);
    expect(v.forwardSpeed).toBe(0);
    expect(v.finished).toBe(false);
    expect([v.x, v.y, v.z, v.prevX, v.prevY, v.prevZ, v.yaw, v.prevYaw]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(v.trickAnimTimer).toBe(0);
    expect(v.spinoutTimer).toBe(0);
  });

  it('celebrates (podium hop + wave) right after a pick, then idles with a gentle steer sway', () => {
    const v = createShowcaseKartView();
    applyShowcaseTiming(v, 0.4);
    expect(v.finished).toBe(true);
    expect(v.rank).toBeLessThanOrEqual(3);
    for (const t of [SHOWCASE_CELEBRATE_SEC + 0.01, 3, 7.7, 20]) {
      applyShowcaseTiming(v, t);
      expect(v.finished).toBe(false);
      expect(Math.abs(v.visualSteer)).toBeLessThanOrEqual(0.35);
    }
  });

  it('poses exactly one showcase rig (the picked racer) and hides every race slot', () => {
    const world = createSimWorld({
      mode: 'quickRace',
      seed: 5,
      speedClass: 1,
      mirror: false,
      humanCount: 1,
      totalKarts: 8,
      track: TRACKS[0],
      characters: CHARACTERS,
    });
    const mgr = new KartModelManager();
    mgr.syncFromState(world.state, byId, 1, null, 0, 1 / 60);
    const shown = () => mgr.root.children.filter((c) => c.visible && c.type === 'Group').length;
    expect(shown()).toBeGreaterThan(1);

    const pick = CHARACTERS.find((c) => getKartLook(c).chassis === 'monsterBuggy') ?? CHARACTERS[0];
    const v = createShowcaseKartView();
    for (let i = 0; i < 30; i++) mgr.poseShowcase(pick, v, i, i / 60, 1 / 60);

    expect(shown()).toBe(1);
    expect(mgr.getAnchorsForKartIndex(0)).toBe(getChassisFxAnchors(getKartLook(pick).chassis));
    const root = mgr.root.children.find((c) => c.visible && c.type === 'Group');
    expect(root).toBeDefined();
    const p = root!.position;
    expect(Math.hypot(p.x, p.z)).toBeLessThan(0.2);
    expect(Number.isFinite(p.y)).toBe(true);
    mgr.dispose();
  });

  it('falls back gracefully (no canvas) where WebGL / DOM is unavailable', () => {
    const tt = new KartTurntable();
    expect(tt.getCanvas()).toBeNull();
    expect(() => tt.render(CHARACTERS[0], 1 / 60)).not.toThrow();
    expect(() => tt.dispose()).not.toThrow();
  });
});
