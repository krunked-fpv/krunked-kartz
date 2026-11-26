import type { MissionDef } from '../contracts/index.js';

export const MISSIONS: readonly MissionDef[] = [
  {
    id: 'mission-01',
    index: 0,
    title: 'Drift Boost Blitz',
    description: 'Hop into sweeping corners on Emerald Meadow Circuit and release 6 charged drift boosts before time expires.',
    missionType: 'driftboosts',
    trackId: 's16-square-1',
    characterId: 'racer-02',
    speedClass: 2,
    targetCount: 6,
    timeLimitSec: 55,
    medalTimesSec: {
      bronze: 50,
      silver: 38,
      gold: 28,
      master: 21,
    },
  },
  {
    id: 'mission-02',
    index: 1,
    title: 'Neon Gate Dash',
    description: 'Carve the glowing apexes of Neon Horizon Circuit and blast through all 10 cyber gates at full speed.',
    missionType: 'gates',
    trackId: 'vr-meloon-1',
    characterId: 'racer-01',
    speedClass: 2,
    targetCount: 10,
    timeLimitSec: 65,
    medalTimesSec: {
      bronze: 58,
      silver: 46,
      gold: 36,
      master: 29,
    },
  },
] as const;

export const MISSION_BY_ID: Record<string, MissionDef> = Object.fromEntries(
  MISSIONS.map((mission) => [mission.id, mission])
);

export function getMissionDef(id: string): MissionDef {
  return MISSION_BY_ID[id] ?? MISSIONS[0];
}
