import { describe, expect, it } from 'vitest';
import { CHARACTERS, TRACKS } from '../src/data/index.js';
import { createSimWorld } from '../src/sim/index.js';
import { KartModelManager } from '../src/render/kartModels.js';
import { hasKartRigTemplate } from '../src/render/kartRigBuilder.js';

const byId: Record<string, (typeof CHARACTERS)[number]> = {};
for (const c of CHARACTERS) byId[c.id] = c;

describe('3D rig prewarm (no geometry built in per-frame paths)', () => {
  it('builds every racer template at race load so syncFromState only binds cached rigs', () => {
    const world = createSimWorld({
      mode: 'quickRace',
      seed: 31,
      speedClass: 2,
      mirror: false,
      humanCount: 1,
      totalKarts: 8,
      track: TRACKS[3],
      characters: CHARACTERS,
    });
    const ids = world.state.karts.map((k) => k.characterId);
    expect(ids.length).toBe(8);
    expect(ids.some((id) => !hasKartRigTemplate(id))).toBe(true);

    const mgr = new KartModelManager();
    mgr.prewarm(world.state, byId);
    for (const id of ids) expect(hasKartRigTemplate(id)).toBe(true);
    mgr.dispose();
  });
});
