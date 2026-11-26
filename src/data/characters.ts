import {
  getTasteDisplayName,
  type CharacterDef,
  type CharacterPalette,
  type RacerArchetype,
  type StarRating,
  type UnlockCondition,
} from '../contracts/index.js';

interface CharacterSeed {
  stats: {
    topSpeed: StarRating;
    accel: StarRating;
    handling: StarRating;
  };
  archetype: RacerArchetype;
  palette: CharacterPalette;
  hornPitchHz: number;
  unlockCondition: UnlockCondition;
}

const CHARACTER_SEEDS: readonly CharacterSeed[] = [
  // ---- Cycle 1 (Slots 0..9 — Default-Unlocked Starter Roster) ----
  {
    // 0: Josh
    stats: { topSpeed: 3, accel: 4, handling: 3 },
    archetype: 'All-Rounder',
    palette: {
      primary: '#e62238',
      secondary: '#ffd43b',
      trim: '#ffffff',
      helmet: '#d90429',
      visor: '#00f5ff',
      skin: '#f4c29f',
      wheel: '#1a1d24',
      seat: '#2b2d42',
    },
    hornPitchHz: 440,
    unlockCondition: { type: 'default' },
  },
  {
    // 1: krunked
    stats: { topSpeed: 3, accel: 3, handling: 5 },
    archetype: 'Drifter',
    palette: {
      primary: '#00e5ff',
      secondary: '#ff1ec8',
      trim: '#ffffff',
      helmet: '#140c2e',
      visor: '#ffe600',
      skin: '#f1c29b',
      wheel: '#161426',
      seat: '#3a1466',
    },
    hornPitchHz: 523,
    unlockCondition: { type: 'default' },
  },
  {
    // 2: Scott
    stats: { topSpeed: 5, accel: 2, handling: 3 },
    archetype: 'Speedster',
    palette: {
      primary: '#1464ff',
      secondary: '#f5f9ff',
      trim: '#00e5ff',
      helmet: '#0a3aa8',
      visor: '#ffbe0b',
      skin: '#eec09b',
      wheel: '#181c24',
      seat: '#1c2b4a',
    },
    hornPitchHz: 330,
    unlockCondition: { type: 'default' },
  },
  {
    // 3: Jared
    stats: { topSpeed: 5, accel: 3, handling: 2 },
    archetype: 'Heavyweight',
    palette: {
      primary: '#ff6a00',
      secondary: '#22252e',
      trim: '#ffe135',
      helmet: '#d9480f',
      visor: '#66ff00',
      skin: '#e5b38a',
      wheel: '#15171c',
      seat: '#333845',
    },
    hornPitchHz: 262,
    unlockCondition: { type: 'default' },
  },
  {
    // 4: D-Love
    stats: { topSpeed: 2, accel: 5, handling: 4 },
    archetype: 'Accel Ace',
    palette: {
      primary: '#ff3385',
      secondary: '#3bffb0',
      trim: '#fff59d',
      helmet: '#e60067',
      visor: '#ffffff',
      skin: '#c68652',
      wheel: '#1c1824',
      seat: '#3d1942',
    },
    hornPitchHz: 587,
    unlockCondition: { type: 'default' },
  },
  {
    // 5: Panyard
    stats: { topSpeed: 4, accel: 3, handling: 3 },
    archetype: 'All-Rounder',
    palette: {
      primary: '#18c958',
      secondary: '#ffe135',
      trim: '#ffffff',
      helmet: '#0f8f3d',
      visor: '#ff5a1f',
      skin: '#f2c6a0',
      wheel: '#181f1a',
      seat: '#243b2a',
    },
    hornPitchHz: 392,
    unlockCondition: { type: 'default' },
  },
  {
    // 6: C-Wade
    stats: { topSpeed: 4, accel: 4, handling: 2 },
    archetype: 'Speedster',
    palette: {
      primary: '#ffbe0b',
      secondary: '#25195e',
      trim: '#ffffff',
      helmet: '#f59f00',
      visor: '#00f5ff',
      skin: '#b87648',
      wheel: '#1a1829',
      seat: '#2f2466',
    },
    hornPitchHz: 349,
    unlockCondition: { type: 'default' },
  },
  {
    // 7: Mowissa
    stats: { topSpeed: 2, accel: 4, handling: 5 },
    archetype: 'Drifter',
    palette: {
      primary: '#00c4a7',
      secondary: '#ff6b57',
      trim: '#fff9db',
      helmet: '#009680',
      visor: '#ffe600',
      skin: '#f6cbb0',
      wheel: '#162124',
      seat: '#264653',
    },
    hornPitchHz: 659,
    unlockCondition: { type: 'default' },
  },
  {
    // 8: Violet
    stats: { topSpeed: 3, accel: 5, handling: 3 },
    archetype: 'Accel Ace',
    palette: {
      primary: '#8b2cf5',
      secondary: '#f0c4ff',
      trim: '#00f5ff',
      helmet: '#6214bf',
      visor: '#ffdd33',
      skin: '#f0bfa0',
      wheel: '#1d162b',
      seat: '#3c1e66',
    },
    hornPitchHz: 494,
    unlockCondition: { type: 'default' },
  },
  {
    // 9: Ozias
    stats: { topSpeed: 5, accel: 2, handling: 2 },
    archetype: 'Heavyweight',
    palette: {
      primary: '#262b38',
      secondary: '#b4ff1a',
      trim: '#ff3b30',
      helmet: '#141821',
      visor: '#b4ff1a',
      skin: '#d99b6c',
      wheel: '#101218',
      seat: '#3a4254',
    },
    hornPitchHz: 220,
    unlockCondition: { type: 'default' },
  },

  // ---- Cycle 2 (Slots 10..19 — 10 Shipped Cup Champion Unlocks) ----
  {
    // 10: Josh 2 — VR Meloon Cup Champion
    stats: { topSpeed: 4, accel: 4, handling: 3 },
    archetype: 'All-Rounder',
    palette: {
      primary: '#ff4d6d',
      secondary: '#1e1b4b',
      trim: '#ffe66d',
      helmet: '#c9184a',
      visor: '#72efdd',
      skin: '#f4c29f',
      wheel: '#161622',
      seat: '#312e81',
    },
    hornPitchHz: 466,
    unlockCondition: { type: 'cup', cupId: 'cup-vr-meloon' },
  },
  {
    // 11: krunked 2 — VR Pangapple Cup Champion
    stats: { topSpeed: 4, accel: 2, handling: 5 },
    archetype: 'Drifter',
    palette: {
      primary: '#ff007f',
      secondary: '#00f5d4',
      trim: '#fee440',
      helmet: '#7209b7',
      visor: '#00f5d4',
      skin: '#f1c29b',
      wheel: '#171026',
      seat: '#2c124d',
    },
    hornPitchHz: 554,
    unlockCondition: { type: 'cup', cupId: 'cup-vr-pangapple' },
  },
  {
    // 12: Scott 2 — VR Gelato Cup Champion
    stats: { topSpeed: 5, accel: 3, handling: 3 },
    archetype: 'Speedster',
    palette: {
      primary: '#00a8e8',
      secondary: '#ffd166',
      trim: '#ffffff',
      helmet: '#0077b6',
      visor: '#ff4d6d',
      skin: '#eec09b',
      wheel: '#16202a',
      seat: '#1d3557',
    },
    hornPitchHz: 349,
    unlockCondition: { type: 'cup', cupId: 'cup-vr-gelato' },
  },
  {
    // 13: Jared 2 — VR Loconut Cup Champion
    stats: { topSpeed: 5, accel: 2, handling: 3 },
    archetype: 'Heavyweight',
    palette: {
      primary: '#d62828',
      secondary: '#f77f00',
      trim: '#fcbf49',
      helmet: '#9e1c1c',
      visor: '#eae2b7',
      skin: '#e5b38a',
      wheel: '#1b1414',
      seat: '#3b1e1e',
    },
    hornPitchHz: 277,
    unlockCondition: { type: 'cup', cupId: 'cup-vr-loconut' },
  },
  {
    // 14: D-Love 2 — Super 16 Square Cup Champion
    stats: { topSpeed: 3, accel: 5, handling: 3 },
    archetype: 'Accel Ace',
    palette: {
      primary: '#ff85a1',
      secondary: '#5e60ce',
      trim: '#80ffdb',
      helmet: '#e05780',
      visor: '#ffe66d',
      skin: '#c68652',
      wheel: '#1c1828',
      seat: '#3a346e',
    },
    hornPitchHz: 622,
    unlockCondition: { type: 'cup', cupId: 'cup-s16-square' },
  },
  {
    // 15: Panyard 2 — Super 16 Circle Cup Champion
    stats: { topSpeed: 3, accel: 4, handling: 4 },
    archetype: 'All-Rounder',
    palette: {
      primary: '#38b000',
      secondary: '#ccff33',
      trim: '#ffffff',
      helmet: '#007200',
      visor: '#ff9e00',
      skin: '#f2c6a0',
      wheel: '#162016',
      seat: '#1f4022',
    },
    hornPitchHz: 415,
    unlockCondition: { type: 'cup', cupId: 'cup-s16-circle' },
  },
  {
    // 16: C-Wade 2 — Super 16 Triangle Cup Champion
    stats: { topSpeed: 5, accel: 3, handling: 2 },
    archetype: 'Speedster',
    palette: {
      primary: '#fb8500',
      secondary: '#023047',
      trim: '#8ecae6',
      helmet: '#ffb703',
      visor: '#219ebc',
      skin: '#b87648',
      wheel: '#141c24',
      seat: '#1c3a50',
    },
    hornPitchHz: 370,
    unlockCondition: { type: 'cup', cupId: 'cup-s16-triangle' },
  },
  {
    // 17: Mowissa 2 — Super 16 Diamond Cup Champion
    stats: { topSpeed: 3, accel: 3, handling: 5 },
    archetype: 'Drifter',
    palette: {
      primary: '#2ec4b6',
      secondary: '#e71d36',
      trim: '#fdfffc',
      helmet: '#158f83',
      visor: '#ff9f1c',
      skin: '#f6cbb0',
      wheel: '#142124',
      seat: '#1c3b42',
    },
    hornPitchHz: 698,
    unlockCondition: { type: 'cup', cupId: 'cup-s16-diamond' },
  },
  {
    // 18: Violet 2 — Advance Knight Cup Champion
    stats: { topSpeed: 2, accel: 5, handling: 4 },
    archetype: 'Accel Ace',
    palette: {
      primary: '#9d4edd',
      secondary: '#ff9e00',
      trim: '#ffffff',
      helmet: '#5a189a',
      visor: '#00f5ff',
      skin: '#f0bfa0',
      wheel: '#1d132b',
      seat: '#3c096c',
    },
    hornPitchHz: 523,
    unlockCondition: { type: 'cup', cupId: 'cup-adv-knight' },
  },
  {
    // 19: Ozias 2 — Ultra 64 Emerald Cup Champion
    stats: { topSpeed: 5, accel: 3, handling: 2 },
    archetype: 'Heavyweight',
    palette: {
      primary: '#495057',
      secondary: '#00f5d4',
      trim: '#ffbe0b',
      helmet: '#212529',
      visor: '#ff006e',
      skin: '#d99b6c',
      wheel: '#111317',
      seat: '#343a40',
    },
    hornPitchHz: 233,
    unlockCondition: { type: 'cup', cupId: 'cup-u64-emerald' },
  },

  // ---- Cycle 3 (Slots 20..29 — Ultra Cup, Mission Mania & Trophy Milestones) ----
  {
    // 20: Josh 3 — Ultra 64 Ruby Cup Champion
    stats: { topSpeed: 4, accel: 3, handling: 4 },
    archetype: 'All-Rounder',
    palette: {
      primary: '#ffd700',
      secondary: '#c1121f',
      trim: '#ffffff',
      helmet: '#e0a800',
      visor: '#00bbf9',
      skin: '#f4c29f',
      wheel: '#1c1814',
      seat: '#4a141c',
    },
    hornPitchHz: 480,
    unlockCondition: { type: 'cup', cupId: 'cup-u64-ruby' },
  },
  {
    // 21: krunked 3 — Ultra 64 Sapphire Cup Champion
    stats: { topSpeed: 3, accel: 4, handling: 4 },
    archetype: 'Drifter',
    palette: {
      primary: '#00f5ff',
      secondary: '#ffee32',
      trim: '#ff006e',
      helmet: '#0077b6',
      visor: '#ff006e',
      skin: '#f1c29b',
      wheel: '#131b26',
      seat: '#1c2b45',
    },
    hornPitchHz: 587,
    unlockCondition: { type: 'cup', cupId: 'cup-u64-sapphire' },
  },
  {
    // 22: Scott 3 — Mission Mania Rookie (2 Medals)
    stats: { topSpeed: 5, accel: 3, handling: 2 },
    archetype: 'Speedster',
    palette: {
      primary: '#3a86ff',
      secondary: '#ff006e',
      trim: '#ffbe0b',
      helmet: '#1d4ed8',
      visor: '#ffffff',
      skin: '#eec09b',
      wheel: '#161b26',
      seat: '#243252',
    },
    hornPitchHz: 360,
    unlockCondition: { type: 'missions', count: 2 },
  },
  {
    // 23: Jared 3 — Mission Mania Challenger (5 Medals)
    stats: { topSpeed: 5, accel: 2, handling: 3 },
    archetype: 'Heavyweight',
    palette: {
      primary: '#ff5400',
      secondary: '#390099',
      trim: '#ffbd00',
      helmet: '#9e0059',
      visor: '#00f5d4',
      skin: '#e5b38a',
      wheel: '#1a1224',
      seat: '#331547',
    },
    hornPitchHz: 247,
    unlockCondition: { type: 'missions', count: 5 },
  },
  {
    // 24: D-Love 3 — Mission Mania Veteran (10 Medals)
    stats: { topSpeed: 3, accel: 5, handling: 3 },
    archetype: 'Accel Ace',
    palette: {
      primary: '#ff4d8d',
      secondary: '#ffe600',
      trim: '#ffffff',
      helmet: '#c9186b',
      visor: '#00f5ff',
      skin: '#c68652',
      wheel: '#1e1620',
      seat: '#451a34',
    },
    hornPitchHz: 640,
    unlockCondition: { type: 'missions', count: 10 },
  },
  {
    // 25: Panyard 3 — Mission Mania Ace (14 Medals)
    stats: { topSpeed: 4, accel: 4, handling: 3 },
    archetype: 'All-Rounder',
    palette: {
      primary: '#06d6a0',
      secondary: '#118ab2',
      trim: '#ffd166',
      helmet: '#073b4c',
      visor: '#ffd166',
      skin: '#f2c6a0',
      wheel: '#132024',
      seat: '#1c3b47',
    },
    hornPitchHz: 430,
    unlockCondition: { type: 'missions', count: 14 },
  },
  {
    // 26: C-Wade 3 — Trophy Collector (8 Cup Trophies)
    stats: { topSpeed: 4, accel: 4, handling: 3 },
    archetype: 'Speedster',
    palette: {
      primary: '#f4a261',
      secondary: '#264653',
      trim: '#e9c46a',
      helmet: '#e76f51',
      visor: '#2a9d8f',
      skin: '#b87648',
      wheel: '#1a2024',
      seat: '#2d3b42',
    },
    hornPitchHz: 380,
    unlockCondition: { type: 'trophies', count: 8 },
  },
  {
    // 27: Mowissa 3 — Trophy Master (16 Cup Trophies)
    stats: { topSpeed: 2, accel: 4, handling: 5 },
    archetype: 'Drifter',
    palette: {
      primary: '#4cc9f0',
      secondary: '#f72585',
      trim: '#ffffff',
      helmet: '#4361ee',
      visor: '#fee440',
      skin: '#f6cbb0',
      wheel: '#151b2b',
      seat: '#2c3061',
    },
    hornPitchHz: 720,
    unlockCondition: { type: 'trophies', count: 16 },
  },
  {
    // 28: Violet 3 — Grand Tour Legend (24 Cup Trophies)
    stats: { topSpeed: 3, accel: 4, handling: 4 },
    archetype: 'Accel Ace',
    palette: {
      primary: '#7209b7',
      secondary: '#4cc9f0',
      trim: '#f72585',
      helmet: '#3a0ca3',
      visor: '#72efdd',
      skin: '#f0bfa0',
      wheel: '#18102b',
      seat: '#2d1659',
    },
    hornPitchHz: 540,
    unlockCondition: { type: 'trophies', count: 24 },
  },
  {
    // 29: Ozias 3 — Hall of Fame Sovereign (36 Cup Trophies)
    stats: { topSpeed: 5, accel: 3, handling: 3 },
    archetype: 'Heavyweight',
    palette: {
      primary: '#f8f9fa',
      secondary: '#ff0054',
      trim: '#ffbd00',
      helmet: '#212529',
      visor: '#00f5ff',
      skin: '#d99b6c',
      wheel: '#121417',
      seat: '#343a40',
    },
    hornPitchHz: 210,
    unlockCondition: { type: 'trophies', count: 36 },
  },
];

export const CHARACTERS: readonly CharacterDef[] = CHARACTER_SEEDS.map((seed, slotIndex) => {
  const num = String(slotIndex + 1).padStart(2, '0');
  const id = `racer-${num}`;
  return {
    id,
    slotIndex,
    displayName: getTasteDisplayName(slotIndex),
    sourceKartId: slotIndex,
    stats: seed.stats,
    archetype: seed.archetype,
    palette: seed.palette,
    spriteKey: `kart/${id}`,
    paletteKey: `palette/${id}`,
    hornPitchHz: seed.hornPitchHz,
    unlockCondition: seed.unlockCondition,
  };
});

export const CHARACTER_BY_ID: Record<string, CharacterDef> = Object.fromEntries(
  CHARACTERS.map((ch) => [ch.id, ch])
);

export function getCharacterDef(id: string): CharacterDef {
  return CHARACTER_BY_ID[id] ?? CHARACTERS[0];
}
