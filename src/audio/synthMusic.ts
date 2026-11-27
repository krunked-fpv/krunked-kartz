import {
  clamp,
  smoothParam,
  type VoiceBudget,
} from './engineDsp.js';

export type MusicTrackKey =
  | 'title'
  | 'vr'
  | 'vr_void'
  | 'super16'
  | 'super16_castle'
  | 'super16_snow'
  | 'advance'
  | 'ultra64'
  | 'ultra64_coast'
  | 'ultra64_star'
  | 'battle'
  | 'battle_cage'
  | 'mission'
  | 'boss'
  | 'podium'
  | 'trophy'
  | 'golden';

export const MUSIC_TRACK_KEYS: readonly MusicTrackKey[] = [
  'title',
  'vr',
  'vr_void',
  'super16',
  'super16_castle',
  'super16_snow',
  'advance',
  'ultra64',
  'ultra64_coast',
  'ultra64_star',
  'battle',
  'battle_cage',
  'mission',
  'boss',
  'podium',
  'trophy',
  'golden',
] as const;

export const FINAL_LAP_BPM_MULT = 1.12 as const;

interface VoiceRecipe {
  wave: OscillatorType;
  filterCutoff: number;
  filterEndCutoff: number;
  filterQ: number;
  attack: number;
  gateRatio: number;
  gain: number;
}

type DrumKitStyle = '80s' | 'chiptune' | 'funk' | 'arcade' | 'lounge' | 'frantic';

interface MusicPattern {
  bpm: number;
  swing: number; // 0..0.15 off-16th swing fraction
  lead: readonly number[]; // 64 steps of MIDI notes (0 = rest)
  bass: readonly number[]; // 64 steps of MIDI notes (0 = rest)
  arp: readonly number[]; // 64 steps of MIDI notes (0 = rest)
  kick: readonly number[]; // 16 steps of 0..1 velocity
  snare: readonly number[]; // 16 steps of 0..1 velocity
  hat: readonly number[]; // 16 steps of 0..1 velocity
  leadVoice: VoiceRecipe;
  bassVoice: VoiceRecipe;
  arpVoice: VoiceRecipe;
  drumStyle: DrumKitStyle;
}

const CANONICAL_TRACK_KEYS = new Set<MusicTrackKey>(MUSIC_TRACK_KEYS);

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Resolves any game track/arena/screen music ID to one of the 17 distinct procedural tracks
 * plus an optional subtle semitone transposition for non-canonical IDs within an era family.
 * Supports exact matches (`vr_void`, `super16_castle`, `super16_snow`, `ultra64_coast`,
 * `ultra64_star`, `battle_cage`, `boss`, etc.) and smart prefix fallback (`vr* -> vr`,
 * `super16* -> super16`, `ultra64* -> ultra64`, `battle* -> battle`).
 */
export function resolveMusicTrackKey(trackId: string): {
  key: MusicTrackKey;
  transpose: number;
} {
  const norm = (trackId || 'title').trim().toLowerCase();
  if (CANONICAL_TRACK_KEYS.has(norm as MusicTrackKey)) {
    return { key: norm as MusicTrackKey, transpose: 0 };
  }

  const normalizedUnderscore = norm.replace(/-/g, '_');
  if (CANONICAL_TRACK_KEYS.has(normalizedUnderscore as MusicTrackKey)) {
    return { key: normalizedUnderscore as MusicTrackKey, transpose: 0 };
  }

  let key: MusicTrackKey = 'super16';

  // 1. High-priority exact/prefix routing for specialized tracks & era families
  if (norm.startsWith('boss') || norm.includes('boss')) {
    key = 'boss';
  } else if (
    norm.startsWith('golden') ||
    norm.includes('golden') ||
    norm.includes('invinc') ||
    norm === 'star' ||
    norm.startsWith('starpower') ||
    norm.startsWith('star_power')
  ) {
    key = 'golden';
  } else if (
    normalizedUnderscore.startsWith('vr_void') ||
    (norm.startsWith('vr') &&
      (norm.includes('void') || norm.includes('gelato') || norm.includes('loconut')))
  ) {
    key = 'vr_void';
  } else if (norm.startsWith('vr')) {
    key = 'vr';
  } else if (
    normalizedUnderscore.startsWith('super16_castle') ||
    ((norm.startsWith('super16') || norm.startsWith('s16')) &&
      (norm.includes('castle') ||
        norm.includes('lava') ||
        norm.includes('fortress') ||
        norm.includes('triangle') ||
        norm.includes('diamond')))
  ) {
    key = 'super16_castle';
  } else if (
    normalizedUnderscore.startsWith('super16_snow') ||
    ((norm.startsWith('super16') || norm.startsWith('s16')) &&
      (norm.includes('snow') ||
        norm.includes('ice') ||
        norm.includes('glacier') ||
        norm.includes('circle')))
  ) {
    key = 'super16_snow';
  } else if (norm.startsWith('super16') || norm.startsWith('s16')) {
    key = 'super16';
  } else if (
    norm.startsWith('advance') ||
    norm.startsWith('adv-') ||
    norm.startsWith('adv_')
  ) {
    key = 'advance';
  } else if (
    normalizedUnderscore.startsWith('ultra64_coast') ||
    ((norm.startsWith('ultra64') || norm.startsWith('u64')) &&
      (norm.includes('coast') || norm.includes('beach') || norm.includes('resort')))
  ) {
    key = 'ultra64_coast';
  } else if (
    normalizedUnderscore.startsWith('ultra64_star') ||
    ((norm.startsWith('ultra64') || norm.startsWith('u64')) &&
      (norm.includes('star') || norm.includes('space') || norm.includes('cosmic')))
  ) {
    key = 'ultra64_star';
  } else if (norm.startsWith('ultra64') || norm.startsWith('u64')) {
    key = 'ultra64';
  } else if (
    normalizedUnderscore.startsWith('battle_cage') ||
    ((norm.startsWith('battle') || norm.startsWith('arena')) &&
      (norm.includes('cage') ||
        norm.includes('sphere') ||
        norm.includes('cube') ||
        norm.includes('donut') ||
        norm.includes('torus') ||
        norm.includes('manifold')))
  ) {
    key = 'battle_cage';
  } else if (norm.startsWith('battle')) {
    key = 'battle';
  } else if (norm.startsWith('mission')) {
    key = 'mission';
  } else if (norm.startsWith('trophy')) {
    key = 'trophy';
  } else if (norm.startsWith('podium')) {
    key = 'podium';
  } else if (norm.startsWith('title')) {
    key = 'title';
  } else if (norm.includes('trophy') || norm.includes('lounge') || norm.includes('gallery')) {
    key = 'trophy';
  } else if (norm.includes('podium') || norm.includes('victory') || norm.includes('result')) {
    key = 'podium';
  } else if (norm.includes('cage') || norm.includes('manifold')) {
    key = 'battle_cage';
  } else if (norm.includes('battle') || norm.includes('arena') || norm.includes('relic')) {
    key = 'battle';
  } else if (norm.includes('mission') || norm.includes('challenge')) {
    key = 'mission';
  } else if (norm.includes('ultra64') || norm.includes('ultra') || norm.includes('64')) {
    key = 'ultra64';
  } else if (
    norm.includes('advance') ||
    norm.includes('gba') ||
    norm.includes('pocket') ||
    norm.includes('/adv-')
  ) {
    key = 'advance';
  } else if (norm.includes('super16') || norm.includes('16') || norm.includes('snes') || norm.includes('mode7')) {
    key = 'super16';
  } else if (norm.includes('vr') || norm.includes('neon') || norm.includes('cyber') || norm.includes('grid')) {
    key = 'vr';
  } else if (norm.includes('title') || norm.includes('menu') || norm.includes('select')) {
    key = 'title';
  } else {
    const eras: readonly MusicTrackKey[] = ['vr', 'super16', 'advance', 'ultra64'];
    key = eras[hashString(norm) % eras.length];
  }

  // Give distinct non-canonical track IDs within the same era a subtle tonal shift without leaving the era identity
  const isSpecial =
    key === 'title' ||
    key === 'podium' ||
    key === 'trophy' ||
    key === 'golden' ||
    key === 'boss';
  if (isSpecial) {
    return { key, transpose: 0 };
  }
  const shifts = [0, 2, -2, 3] as const;
  return { key, transpose: shifts[hashString(norm) % shifts.length] };
}

/**
 * Resolves any track/arena/screen music ID to its canonical `MusicTrackKey`.
 */
export function resolveTrackKey(trackId: string): MusicTrackKey {
  return resolveMusicTrackKey(trackId).key;
}

// ============================================================================
// 17 DISTINCT MULTI-ERA 64-STEP (4-BAR) SOUNDTRACK COMPOSITIONS
// ============================================================================

const PATTERNS: Record<MusicTrackKey, MusicPattern> = {
  // 1. TITLE — Energetic arcade kart anthem (C Major, 136 BPM, C - G - Am - F)
  title: {
    bpm: 136,
    swing: 0,
    lead: [
      72, 0, 76, 0, 79, 0, 84, 0, 83, 0, 79, 76, 79, 0, 0, 0,
      79, 0, 83, 0, 86, 0, 83, 0, 79, 0, 74, 0, 79, 0, 0, 0,
      81, 0, 84, 0, 88, 0, 84, 0, 81, 0, 79, 76, 72, 0, 76, 0,
      77, 0, 81, 0, 79, 0, 76, 0, 74, 0, 76, 79, 83, 0, 0, 0,
    ],
    bass: [
      48, 0, 60, 0, 48, 0, 60, 0, 48, 0, 60, 0, 48, 50, 52, 53,
      55, 0, 67, 0, 55, 0, 67, 0, 55, 0, 67, 0, 55, 53, 52, 50,
      45, 0, 57, 0, 45, 0, 57, 0, 45, 0, 57, 0, 45, 47, 48, 52,
      53, 0, 65, 0, 53, 0, 65, 0, 55, 0, 67, 0, 55, 0, 59, 0,
    ],
    arp: [
      60, 64, 67, 72, 60, 64, 67, 72, 60, 64, 67, 72, 67, 64, 60, 0,
      59, 62, 67, 71, 59, 62, 67, 71, 59, 62, 67, 71, 67, 62, 59, 0,
      57, 60, 64, 69, 57, 60, 64, 69, 57, 60, 64, 69, 64, 60, 57, 0,
      53, 57, 60, 65, 53, 57, 60, 65, 55, 59, 62, 67, 62, 59, 55, 0,
    ],
    kick: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0.7, 0],
    snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0.5],
    hat: [0.5, 0.3, 0.7, 0.3, 0.5, 0.3, 0.7, 0.3, 0.5, 0.3, 0.7, 0.3, 0.5, 0.3, 0.8, 0.4],
    leadVoice: { wave: 'square', filterCutoff: 3200, filterEndCutoff: 1400, filterQ: 1.5, attack: 0.005, gateRatio: 0.82, gain: 0.13 },
    bassVoice: { wave: 'sawtooth', filterCutoff: 950, filterEndCutoff: 320, filterQ: 2.2, attack: 0.004, gateRatio: 0.78, gain: 0.17 },
    arpVoice: { wave: 'triangle', filterCutoff: 2800, filterEndCutoff: 1600, filterQ: 1.0, attack: 0.003, gateRatio: 0.55, gain: 0.075 },
    drumStyle: 'arcade',
  },

  // 2. VR — Driving neon synthwave arps + punchy 80s drums (A Minor, 132 BPM, Am - F - C - G)
  vr: {
    bpm: 132,
    swing: 0,
    lead: [
      76, 0, 0, 81, 0, 0, 79, 0, 76, 0, 72, 0, 76, 0, 0, 0,
      77, 0, 0, 81, 0, 0, 84, 0, 81, 0, 77, 0, 76, 0, 0, 0,
      79, 0, 0, 84, 0, 0, 83, 0, 79, 0, 76, 0, 72, 0, 74, 0,
      79, 0, 76, 0, 74, 0, 71, 0, 74, 0, 76, 0, 79, 0, 0, 0,
    ],
    bass: [
      45, 45, 57, 45, 45, 45, 57, 45, 45, 45, 57, 45, 45, 45, 55, 57,
      41, 41, 53, 41, 41, 41, 53, 41, 41, 41, 53, 41, 41, 41, 52, 53,
      48, 48, 60, 48, 48, 48, 60, 48, 48, 48, 60, 48, 48, 48, 55, 60,
      43, 43, 55, 43, 43, 43, 55, 43, 43, 43, 55, 43, 43, 47, 50, 55,
    ],
    arp: [
      69, 72, 76, 81, 76, 72, 69, 72, 69, 72, 76, 81, 76, 72, 76, 81,
      65, 69, 72, 77, 72, 69, 65, 69, 65, 69, 72, 77, 72, 69, 72, 77,
      60, 64, 67, 72, 67, 64, 60, 64, 60, 64, 67, 72, 67, 64, 67, 72,
      67, 71, 74, 79, 74, 71, 67, 71, 67, 71, 74, 79, 74, 71, 74, 79,
    ],
    kick: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0.55],
    snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
    hat: [0.4, 0.25, 0.7, 0.25, 0.4, 0.25, 0.7, 0.25, 0.4, 0.25, 0.7, 0.25, 0.4, 0.25, 0.85, 0.3],
    leadVoice: { wave: 'sawtooth', filterCutoff: 2800, filterEndCutoff: 1100, filterQ: 2.8, attack: 0.008, gateRatio: 0.9, gain: 0.125 },
    bassVoice: { wave: 'sawtooth', filterCutoff: 820, filterEndCutoff: 240, filterQ: 3.4, attack: 0.003, gateRatio: 0.72, gain: 0.175 },
    arpVoice: { wave: 'sawtooth', filterCutoff: 2400, filterEndCutoff: 900, filterQ: 2.4, attack: 0.003, gateRatio: 0.58, gain: 0.07 },
    drumStyle: '80s',
  },

  // 3. SUPER16 — Bright 16-bit SNES chiptune melody + slap-bass synth (F Major, 146 BPM, F - C - Dm - Bb/C)
  super16: {
    bpm: 146,
    swing: 0.03,
    lead: [
      77, 0, 81, 0, 84, 0, 86, 84, 81, 0, 77, 0, 79, 81, 84, 0,
      84, 0, 79, 0, 76, 0, 79, 0, 84, 0, 83, 84, 86, 0, 0, 0,
      81, 0, 77, 0, 74, 0, 77, 79, 81, 0, 86, 0, 84, 0, 81, 0,
      82, 0, 81, 0, 79, 0, 77, 0, 79, 0, 84, 0, 88, 0, 0, 0,
    ],
    bass: [
      41, 0, 53, 0, 41, 45, 48, 0, 53, 0, 48, 0, 45, 0, 48, 50,
      48, 0, 60, 0, 48, 52, 55, 0, 60, 0, 55, 0, 52, 0, 48, 50,
      50, 0, 62, 0, 50, 53, 57, 0, 62, 0, 57, 0, 53, 0, 50, 48,
      46, 0, 58, 0, 46, 50, 53, 0, 48, 0, 60, 0, 55, 52, 48, 0,
    ],
    arp: [
      65, 0, 69, 72, 65, 0, 69, 72, 65, 0, 69, 72, 77, 72, 69, 0,
      64, 0, 67, 72, 64, 0, 67, 72, 64, 0, 67, 72, 76, 72, 67, 0,
      62, 0, 65, 69, 62, 0, 65, 69, 62, 0, 65, 69, 74, 69, 65, 0,
      62, 0, 65, 70, 62, 0, 65, 70, 64, 0, 67, 72, 76, 72, 67, 0,
    ],
    kick: [1, 0, 0, 0.5, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0.6, 0, 0],
    snare: [0, 0, 0, 0, 1, 0, 0, 0.35, 0, 0, 0, 0, 1, 0, 0, 0.4],
    hat: [0.6, 0, 0.7, 0.3, 0.6, 0, 0.7, 0.3, 0.6, 0, 0.7, 0.3, 0.6, 0.35, 0.8, 0.35],
    leadVoice: { wave: 'square', filterCutoff: 3600, filterEndCutoff: 2100, filterQ: 1.2, attack: 0.004, gateRatio: 0.76, gain: 0.13 },
    bassVoice: { wave: 'triangle', filterCutoff: 1800, filterEndCutoff: 420, filterQ: 4.0, attack: 0.002, gateRatio: 0.65, gain: 0.21 },
    arpVoice: { wave: 'square', filterCutoff: 2600, filterEndCutoff: 1400, filterQ: 1.0, attack: 0.003, gateRatio: 0.45, gain: 0.065 },
    drumStyle: 'chiptune',
  },

  // 4. ADVANCE — Tight upbeat GBA funk/rock groove (D Dorian/Minor, 142 BPM, Dm7 - G7 - Bb - A7)
  advance: {
    bpm: 142,
    swing: 0.075,
    lead: [
      74, 0, 77, 79, 81, 0, 84, 0, 81, 79, 77, 0, 74, 0, 72, 74,
      79, 0, 83, 0, 86, 0, 83, 81, 79, 0, 77, 0, 74, 0, 0, 0,
      82, 0, 81, 0, 79, 77, 74, 0, 77, 0, 79, 0, 81, 0, 0, 0,
      81, 0, 79, 0, 76, 0, 73, 0, 76, 79, 81, 0, 85, 0, 0, 0,
    ],
    bass: [
      50, 0, 50, 62, 0, 50, 53, 55, 57, 0, 50, 0, 53, 55, 57, 50,
      43, 0, 43, 55, 0, 43, 47, 50, 53, 0, 50, 0, 47, 45, 43, 45,
      46, 0, 46, 58, 0, 46, 50, 53, 58, 0, 53, 0, 50, 48, 46, 48,
      45, 0, 45, 57, 0, 45, 49, 52, 55, 0, 52, 0, 49, 45, 48, 49,
    ],
    arp: [
      62, 0, 65, 0, 69, 0, 72, 0, 0, 69, 0, 65, 62, 0, 69, 0,
      59, 0, 62, 0, 65, 0, 67, 0, 0, 65, 0, 62, 59, 0, 67, 0,
      58, 0, 62, 0, 65, 0, 70, 0, 0, 65, 0, 62, 58, 0, 65, 0,
      57, 0, 61, 0, 64, 0, 67, 0, 0, 64, 0, 61, 57, 0, 67, 0,
    ],
    kick: [1, 0, 0, 0.6, 0, 0, 1, 0, 0, 0.7, 1, 0, 0, 0, 0.65, 0],
    snare: [0, 0, 0, 0, 1, 0, 0, 0.4, 0, 0.3, 0, 0, 1, 0, 0, 0.5],
    hat: [0.65, 0.3, 0.75, 0.35, 0.65, 0.3, 0.8, 0.35, 0.65, 0.3, 0.75, 0.35, 0.65, 0.3, 0.85, 0.45],
    leadVoice: { wave: 'square', filterCutoff: 3100, filterEndCutoff: 1350, filterQ: 2.2, attack: 0.004, gateRatio: 0.68, gain: 0.13 },
    bassVoice: { wave: 'sawtooth', filterCutoff: 1200, filterEndCutoff: 360, filterQ: 3.0, attack: 0.003, gateRatio: 0.64, gain: 0.18 },
    arpVoice: { wave: 'sawtooth', filterCutoff: 2200, filterEndCutoff: 950, filterQ: 2.0, attack: 0.003, gateRatio: 0.42, gain: 0.07 },
    drumStyle: 'funk',
  },

  // 5. ULTRA64 — Heroic 90s arcade brass lead + walking bass (G Major, 138 BPM, G - D/F# - Em - C/D)
  ultra64: {
    bpm: 138,
    swing: 0.04,
    lead: [
      79, 0, 0, 83, 0, 0, 86, 0, 84, 0, 83, 0, 79, 0, 0, 0,
      78, 0, 0, 81, 0, 0, 86, 0, 84, 0, 81, 0, 78, 0, 79, 81,
      83, 0, 79, 0, 76, 0, 79, 81, 83, 0, 86, 0, 83, 0, 79, 0,
      84, 0, 86, 0, 88, 0, 86, 0, 81, 0, 83, 0, 86, 0, 0, 0,
    ],
    bass: [
      43, 0, 45, 0, 47, 0, 50, 0, 55, 0, 54, 0, 52, 0, 50, 0,
      42, 0, 45, 0, 50, 0, 54, 0, 52, 0, 50, 0, 47, 0, 45, 0,
      40, 0, 43, 0, 47, 0, 52, 0, 55, 0, 52, 0, 47, 0, 45, 0,
      48, 0, 52, 0, 55, 0, 52, 0, 50, 0, 54, 0, 57, 0, 50, 0,
    ],
    arp: [
      67, 0, 71, 0, 74, 0, 0, 71, 67, 0, 74, 0, 71, 0, 0, 0,
      66, 0, 69, 0, 74, 0, 0, 69, 66, 0, 74, 0, 69, 0, 0, 0,
      64, 0, 67, 0, 71, 0, 0, 67, 64, 0, 71, 0, 67, 0, 0, 0,
      60, 0, 64, 0, 67, 0, 0, 64, 62, 0, 66, 0, 69, 0, 74, 0,
    ],
    kick: [1, 0, 0, 0, 1, 0, 0.5, 0, 1, 0, 0, 0, 1, 0, 0.6, 0],
    snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0.35, 1, 0, 0, 0.45],
    hat: [0.6, 0.25, 0.75, 0.25, 0.6, 0.25, 0.8, 0.25, 0.6, 0.25, 0.75, 0.25, 0.6, 0.3, 0.85, 0.35],
    leadVoice: { wave: 'sawtooth', filterCutoff: 3400, filterEndCutoff: 1500, filterQ: 1.9, attack: 0.012, gateRatio: 0.86, gain: 0.135 },
    bassVoice: { wave: 'triangle', filterCutoff: 1100, filterEndCutoff: 460, filterQ: 1.6, attack: 0.005, gateRatio: 0.82, gain: 0.21 },
    arpVoice: { wave: 'sawtooth', filterCutoff: 2400, filterEndCutoff: 1200, filterQ: 1.4, attack: 0.008, gateRatio: 0.55, gain: 0.065 },
    drumStyle: 'arcade',
  },

  // 6. BATTLE — Frantic staccato arena funk (E Minor, 152 BPM, Em - Em/G - Am - B7)
  battle: {
    bpm: 152,
    swing: 0.06,
    lead: [
      76, 76, 0, 79, 0, 76, 81, 0, 79, 0, 76, 74, 76, 0, 0, 0,
      83, 0, 82, 0, 81, 0, 79, 0, 76, 79, 83, 0, 76, 0, 0, 0,
      81, 81, 0, 84, 0, 83, 81, 0, 79, 0, 76, 0, 81, 0, 0, 0,
      83, 0, 87, 0, 83, 0, 78, 0, 83, 85, 87, 0, 88, 0, 0, 0,
    ],
    bass: [
      40, 0, 52, 40, 0, 43, 45, 47, 52, 0, 40, 0, 47, 45, 43, 40,
      43, 0, 55, 43, 0, 47, 50, 52, 55, 0, 43, 0, 52, 50, 47, 43,
      45, 0, 57, 45, 0, 48, 50, 52, 57, 0, 45, 0, 52, 50, 48, 45,
      47, 0, 59, 47, 0, 51, 54, 57, 59, 0, 54, 0, 51, 47, 50, 51,
    ],
    arp: [
      64, 0, 67, 71, 0, 64, 67, 0, 71, 0, 67, 0, 64, 67, 71, 0,
      67, 0, 71, 76, 0, 67, 71, 0, 76, 0, 71, 0, 67, 71, 76, 0,
      69, 0, 72, 76, 0, 69, 72, 0, 76, 0, 72, 0, 69, 72, 76, 0,
      71, 0, 75, 78, 0, 71, 75, 0, 78, 0, 75, 0, 71, 75, 78, 0,
    ],
    kick: [1, 0, 0.5, 0, 0, 1, 0, 0.5, 1, 0, 0, 0.6, 0, 1, 0, 0],
    snare: [0, 0, 0, 0, 1, 0, 0, 0.4, 0, 0, 0.35, 0, 1, 0, 0.45, 0.5],
    hat: [0.7, 0.35, 0.8, 0.35, 0.7, 0.35, 0.85, 0.4, 0.7, 0.35, 0.8, 0.35, 0.7, 0.4, 0.9, 0.45],
    leadVoice: { wave: 'square', filterCutoff: 3500, filterEndCutoff: 1200, filterQ: 2.6, attack: 0.003, gateRatio: 0.52, gain: 0.13 },
    bassVoice: { wave: 'sawtooth', filterCutoff: 1350, filterEndCutoff: 340, filterQ: 3.6, attack: 0.002, gateRatio: 0.58, gain: 0.185 },
    arpVoice: { wave: 'square', filterCutoff: 2600, filterEndCutoff: 1000, filterQ: 2.0, attack: 0.002, gateRatio: 0.38, gain: 0.068 },
    drumStyle: 'frantic',
  },

  // 7. MISSION — Focused high-tempo electronic sprint (C Minor, 156 BPM, Cm - Ab - Fm - G)
  mission: {
    bpm: 156,
    swing: 0,
    lead: [
      72, 0, 75, 0, 79, 0, 84, 0, 82, 0, 79, 0, 75, 0, 79, 0,
      80, 0, 79, 0, 75, 0, 72, 0, 75, 0, 80, 0, 79, 0, 0, 0,
      77, 0, 80, 0, 84, 0, 82, 0, 80, 0, 77, 0, 75, 0, 77, 0,
      79, 0, 83, 0, 86, 0, 83, 0, 79, 0, 74, 0, 79, 0, 83, 0,
    ],
    bass: [
      36, 48, 36, 48, 36, 48, 36, 48, 36, 48, 36, 48, 36, 48, 43, 46,
      44, 56, 44, 56, 44, 56, 44, 56, 44, 56, 44, 56, 44, 56, 51, 55,
      41, 53, 41, 53, 41, 53, 41, 53, 41, 53, 41, 53, 41, 53, 48, 51,
      43, 55, 43, 55, 43, 55, 43, 55, 43, 55, 43, 55, 43, 47, 50, 55,
    ],
    arp: [
      60, 63, 67, 72, 60, 63, 67, 72, 60, 63, 67, 72, 67, 63, 60, 63,
      56, 60, 63, 68, 56, 60, 63, 68, 56, 60, 63, 68, 63, 60, 56, 60,
      53, 56, 60, 65, 53, 56, 60, 65, 53, 56, 60, 65, 60, 56, 53, 56,
      55, 59, 62, 67, 55, 59, 62, 67, 55, 59, 62, 67, 62, 59, 55, 59,
    ],
    kick: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
    snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0.35, 0],
    hat: [0.35, 0.35, 0.8, 0.35, 0.35, 0.35, 0.8, 0.35, 0.35, 0.35, 0.8, 0.35, 0.35, 0.35, 0.9, 0.4],
    leadVoice: { wave: 'sawtooth', filterCutoff: 3400, filterEndCutoff: 1300, filterQ: 2.5, attack: 0.003, gateRatio: 0.72, gain: 0.125 },
    bassVoice: { wave: 'sawtooth', filterCutoff: 920, filterEndCutoff: 280, filterQ: 3.2, attack: 0.002, gateRatio: 0.68, gain: 0.18 },
    arpVoice: { wave: 'square', filterCutoff: 2200, filterEndCutoff: 1000, filterQ: 1.8, attack: 0.002, gateRatio: 0.45, gain: 0.065 },
    drumStyle: '80s',
  },

  // 8. PODIUM — Celebratory victory fanfare (Bb Major, 128 BPM, Bb - F - Gm - Eb/F)
  podium: {
    bpm: 128,
    swing: 0.02,
    lead: [
      70, 0, 74, 0, 77, 0, 82, 0, 82, 0, 81, 79, 77, 0, 0, 0,
      81, 0, 79, 0, 77, 0, 72, 0, 77, 0, 79, 0, 81, 0, 0, 0,
      79, 0, 82, 0, 86, 0, 84, 82, 79, 0, 77, 0, 74, 0, 0, 0,
      75, 0, 79, 0, 82, 0, 81, 0, 77, 0, 81, 0, 82, 0, 0, 0,
    ],
    bass: [
      46, 0, 53, 0, 46, 0, 53, 0, 46, 0, 58, 0, 53, 0, 46, 0,
      41, 0, 48, 0, 41, 0, 48, 0, 41, 0, 53, 0, 48, 0, 45, 0,
      43, 0, 50, 0, 43, 0, 50, 0, 43, 0, 55, 0, 50, 0, 43, 0,
      39, 0, 46, 0, 39, 0, 46, 0, 41, 0, 48, 0, 53, 0, 41, 0,
    ],
    arp: [
      58, 62, 65, 70, 58, 62, 65, 70, 58, 62, 65, 70, 65, 62, 58, 0,
      57, 60, 65, 69, 57, 60, 65, 69, 57, 60, 65, 69, 65, 60, 57, 0,
      55, 58, 62, 67, 55, 58, 62, 67, 55, 58, 62, 67, 62, 58, 55, 0,
      55, 58, 63, 67, 55, 58, 63, 67, 57, 60, 65, 69, 65, 60, 57, 0,
    ],
    kick: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0.5, 1, 0, 0, 0],
    snare: [0, 0, 0, 0, 0.9, 0, 0, 0, 0, 0, 0, 0, 0.9, 0, 0.4, 0.4],
    hat: [0.5, 0, 0.65, 0, 0.5, 0, 0.65, 0.3, 0.5, 0, 0.65, 0, 0.5, 0.3, 0.7, 0.3],
    leadVoice: { wave: 'sawtooth', filterCutoff: 3200, filterEndCutoff: 1600, filterQ: 1.5, attack: 0.01, gateRatio: 0.85, gain: 0.13 },
    bassVoice: { wave: 'triangle', filterCutoff: 900, filterEndCutoff: 420, filterQ: 1.2, attack: 0.006, gateRatio: 0.78, gain: 0.19 },
    arpVoice: { wave: 'triangle', filterCutoff: 3200, filterEndCutoff: 1900, filterQ: 1.0, attack: 0.004, gateRatio: 0.6, gain: 0.075 },
    drumStyle: 'arcade',
  },

  // 9. TROPHY — Chill victory lounge (Eb Major 7, 102 BPM, EbMaj7 - Cm7 - Fm7 - Bb9)
  trophy: {
    bpm: 102,
    swing: 0.11,
    lead: [
      79, 0, 0, 82, 0, 0, 86, 0, 84, 0, 82, 0, 79, 0, 0, 0,
      79, 0, 75, 0, 72, 0, 75, 0, 79, 0, 0, 0, 77, 0, 0, 0,
      80, 0, 0, 84, 0, 0, 87, 0, 86, 0, 84, 0, 80, 0, 0, 0,
      82, 0, 80, 0, 77, 0, 74, 0, 77, 0, 79, 0, 75, 0, 0, 0,
    ],
    bass: [
      39, 0, 0, 0, 46, 0, 0, 39, 39, 0, 43, 0, 46, 0, 43, 0,
      48, 0, 0, 0, 43, 0, 0, 48, 48, 0, 46, 0, 43, 0, 41, 0,
      41, 0, 0, 0, 48, 0, 0, 41, 41, 0, 44, 0, 48, 0, 44, 0,
      46, 0, 0, 0, 41, 0, 0, 46, 46, 0, 50, 0, 46, 0, 41, 0,
    ],
    arp: [
      63, 0, 67, 0, 70, 0, 74, 0, 67, 0, 70, 0, 74, 0, 70, 0,
      60, 0, 63, 0, 67, 0, 70, 0, 63, 0, 67, 0, 70, 0, 67, 0,
      65, 0, 68, 0, 72, 0, 75, 0, 68, 0, 72, 0, 75, 0, 72, 0,
      62, 0, 65, 0, 68, 0, 72, 0, 65, 0, 68, 0, 72, 0, 68, 0,
    ],
    kick: [0.8, 0, 0, 0, 0, 0, 0.55, 0, 0, 0, 0.75, 0, 0, 0, 0, 0],
    snare: [0, 0, 0, 0, 0.55, 0, 0, 0, 0, 0, 0, 0, 0.6, 0, 0, 0.25],
    hat: [0.45, 0, 0.35, 0, 0.5, 0, 0.4, 0.2, 0.45, 0, 0.35, 0, 0.5, 0, 0.45, 0.2],
    leadVoice: { wave: 'triangle', filterCutoff: 2100, filterEndCutoff: 1100, filterQ: 1.0, attack: 0.015, gateRatio: 0.92, gain: 0.135 },
    bassVoice: { wave: 'sine', filterCutoff: 650, filterEndCutoff: 320, filterQ: 1.0, attack: 0.01, gateRatio: 0.88, gain: 0.2 },
    arpVoice: { wave: 'sine', filterCutoff: 1900, filterEndCutoff: 1200, filterQ: 1.0, attack: 0.01, gateRatio: 0.75, gain: 0.068 },
    drumStyle: 'lounge',
  },

  // 10. GOLDEN — Fast unmistakable invincible star-power theme (C/D Lydian bounce, 178 BPM!)
  golden: {
    bpm: 178,
    swing: 0,
    lead: [
      84, 0, 84, 0, 84, 79, 84, 0, 84, 88, 91, 0, 88, 0, 84, 0,
      86, 0, 86, 0, 86, 81, 86, 0, 86, 90, 93, 0, 90, 0, 86, 0,
      84, 0, 88, 0, 91, 0, 96, 0, 95, 0, 91, 0, 88, 0, 84, 0,
      86, 0, 90, 0, 93, 0, 91, 0, 88, 0, 86, 0, 83, 0, 79, 0,
    ],
    bass: [
      48, 60, 48, 60, 48, 60, 48, 60, 48, 60, 52, 64, 55, 67, 52, 64,
      50, 62, 50, 62, 50, 62, 50, 62, 50, 62, 54, 66, 57, 69, 54, 66,
      48, 60, 52, 64, 55, 67, 60, 72, 55, 67, 52, 64, 48, 60, 55, 67,
      50, 62, 54, 66, 57, 69, 55, 67, 52, 64, 50, 62, 47, 59, 43, 55,
    ],
    arp: [
      72, 76, 79, 84, 72, 76, 79, 84, 72, 76, 79, 84, 79, 76, 72, 76,
      74, 78, 81, 86, 74, 78, 81, 86, 74, 78, 81, 86, 81, 78, 74, 78,
      72, 76, 79, 84, 76, 79, 84, 88, 79, 84, 88, 91, 84, 79, 76, 72,
      74, 78, 81, 86, 78, 81, 86, 90, 81, 86, 83, 79, 74, 79, 83, 86,
    ],
    kick: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0.7, 0],
    snare: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0.5],
    hat: [0.6, 0.4, 0.8, 0.4, 0.6, 0.4, 0.8, 0.4, 0.6, 0.4, 0.8, 0.4, 0.6, 0.4, 0.9, 0.5],
    leadVoice: { wave: 'square', filterCutoff: 4400, filterEndCutoff: 2400, filterQ: 1.6, attack: 0.003, gateRatio: 0.62, gain: 0.135 },
    bassVoice: { wave: 'triangle', filterCutoff: 1400, filterEndCutoff: 520, filterQ: 2.0, attack: 0.003, gateRatio: 0.68, gain: 0.19 },
    arpVoice: { wave: 'triangle', filterCutoff: 3800, filterEndCutoff: 2200, filterQ: 1.2, attack: 0.002, gateRatio: 0.48, gain: 0.075 },
    drumStyle: 'frantic',
  },

  // 11. VR_VOID — Moody high-BPM synthwave void bassline + glassy arpeggios (F# Minor, 144 BPM, F#m - Dmaj7 - Eadd9 - C#7)
  vr_void: {
    bpm: 144,
    swing: 0,
    lead: [
      78, 0, 0, 81, 0, 0, 80, 0, 78, 0, 76, 0, 73, 0, 0, 0,
      74, 0, 0, 78, 0, 0, 81, 0, 85, 0, 81, 0, 78, 0, 0, 0,
      76, 0, 0, 80, 0, 0, 83, 0, 80, 0, 78, 0, 76, 0, 73, 0,
      77, 0, 73, 0, 80, 0, 77, 0, 80, 0, 83, 0, 85, 0, 0, 0,
    ],
    bass: [
      42, 42, 54, 42, 42, 42, 54, 42, 42, 42, 54, 42, 42, 52, 54, 42,
      38, 38, 50, 38, 38, 38, 50, 38, 38, 38, 50, 38, 38, 49, 50, 38,
      40, 40, 52, 40, 40, 40, 52, 40, 40, 40, 52, 40, 40, 50, 52, 40,
      37, 37, 49, 37, 37, 37, 49, 37, 37, 41, 44, 49, 37, 44, 47, 49,
    ],
    arp: [
      66, 69, 73, 80, 73, 69, 66, 73, 66, 69, 73, 80, 85, 80, 73, 69,
      62, 66, 69, 76, 69, 66, 62, 69, 62, 66, 69, 76, 81, 76, 69, 66,
      64, 68, 71, 78, 71, 68, 64, 71, 64, 68, 71, 78, 83, 78, 71, 68,
      61, 65, 68, 73, 68, 65, 61, 68, 61, 65, 68, 71, 73, 71, 68, 65,
    ],
    kick: [1, 0, 0, 0, 1, 0, 0, 0.45, 1, 0, 0, 0, 1, 0, 0.65, 0],
    snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0.35],
    hat: [0.45, 0.3, 0.78, 0.3, 0.45, 0.3, 0.78, 0.35, 0.45, 0.3, 0.78, 0.3, 0.45, 0.35, 0.9, 0.4],
    leadVoice: { wave: 'sawtooth', filterCutoff: 2900, filterEndCutoff: 1150, filterQ: 2.7, attack: 0.007, gateRatio: 0.88, gain: 0.125 },
    bassVoice: { wave: 'sawtooth', filterCutoff: 780, filterEndCutoff: 210, filterQ: 3.8, attack: 0.003, gateRatio: 0.70, gain: 0.18 },
    arpVoice: { wave: 'triangle', filterCutoff: 4000, filterEndCutoff: 2200, filterQ: 1.8, attack: 0.002, gateRatio: 0.55, gain: 0.078 },
    drumStyle: '80s',
  },

  // 12. SUPER16_CASTLE — Fiery 16-bit chromatic castle bass + heroic lead (D Harmonic Minor, 150 BPM, Dm - Bb - Gm/Eb - A7)
  super16_castle: {
    bpm: 150,
    swing: 0,
    lead: [
      74, 0, 77, 0, 81, 0, 82, 81, 77, 0, 74, 0, 73, 0, 74, 0,
      82, 0, 81, 0, 77, 0, 74, 0, 77, 0, 82, 0, 86, 0, 0, 0,
      86, 0, 84, 82, 81, 0, 79, 0, 82, 0, 79, 0, 75, 0, 79, 0,
      81, 0, 79, 0, 77, 0, 76, 0, 73, 0, 76, 79, 81, 0, 85, 0,
    ],
    bass: [
      38, 38, 50, 38, 39, 38, 37, 38, 38, 41, 45, 46, 45, 44, 43, 41,
      46, 46, 58, 46, 45, 46, 48, 46, 46, 45, 43, 41, 40, 41, 43, 45,
      43, 43, 55, 43, 44, 43, 42, 43, 39, 39, 51, 39, 41, 42, 43, 44,
      45, 45, 57, 45, 46, 45, 44, 45, 45, 43, 41, 40, 39, 38, 37, 45,
    ],
    arp: [
      62, 65, 69, 74, 62, 65, 69, 74, 62, 65, 69, 74, 70, 69, 65, 62,
      58, 62, 65, 70, 58, 62, 65, 70, 58, 62, 65, 70, 65, 62, 58, 62,
      55, 58, 62, 67, 55, 58, 62, 67, 55, 58, 63, 67, 63, 58, 55, 58,
      57, 61, 64, 69, 57, 61, 64, 67, 69, 67, 64, 61, 64, 67, 70, 73,
    ],
    kick: [1, 0, 0.75, 0, 0, 0, 1, 0, 1, 0, 0.75, 0, 0, 0.7, 1, 0],
    snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0.45, 0.65],
    hat: [0.55, 0.25, 0.75, 0.3, 0.55, 0.25, 0.75, 0.3, 0.55, 0.25, 0.75, 0.3, 0.6, 0.35, 0.85, 0.45],
    leadVoice: { wave: 'square', filterCutoff: 3800, filterEndCutoff: 1850, filterQ: 1.7, attack: 0.004, gateRatio: 0.80, gain: 0.13 },
    bassVoice: { wave: 'sawtooth', filterCutoff: 1300, filterEndCutoff: 360, filterQ: 3.2, attack: 0.002, gateRatio: 0.72, gain: 0.185 },
    arpVoice: { wave: 'square', filterCutoff: 2800, filterEndCutoff: 1300, filterQ: 1.4, attack: 0.002, gateRatio: 0.46, gain: 0.064 },
    drumStyle: 'chiptune',
  },

  // 13. SUPER16_SNOW — Sparkling 16-bit crystal bell arps + bouncy slap bass (A Major, 134 BPM, A - E/G# - F#m7 - D/E)
  super16_snow: {
    bpm: 134,
    swing: 0.04,
    lead: [
      81, 0, 85, 0, 88, 0, 85, 0, 83, 0, 81, 0, 76, 0, 81, 0,
      80, 0, 83, 0, 88, 0, 83, 0, 80, 0, 76, 0, 78, 80, 83, 0,
      81, 0, 78, 0, 76, 0, 73, 0, 76, 0, 78, 0, 81, 0, 85, 0,
      86, 0, 85, 0, 81, 0, 78, 0, 83, 0, 80, 0, 83, 85, 88, 0,
    ],
    bass: [
      45, 0, 57, 0, 45, 49, 52, 0, 57, 0, 52, 0, 49, 0, 52, 0,
      44, 0, 56, 0, 44, 47, 52, 0, 56, 0, 52, 0, 47, 0, 49, 52,
      42, 0, 54, 0, 42, 45, 49, 0, 54, 0, 49, 0, 45, 0, 44, 0,
      50, 0, 62, 0, 50, 54, 57, 0, 52, 0, 64, 0, 59, 56, 52, 0,
    ],
    arp: [
      69, 73, 76, 81, 85, 81, 76, 73, 69, 73, 76, 81, 88, 85, 81, 0,
      68, 71, 76, 80, 83, 80, 76, 71, 68, 71, 76, 80, 88, 83, 80, 0,
      66, 69, 73, 76, 81, 76, 73, 69, 66, 69, 73, 78, 81, 78, 73, 0,
      66, 69, 74, 78, 81, 78, 74, 69, 68, 71, 76, 80, 83, 80, 76, 0,
    ],
    kick: [1, 0, 0, 0.45, 0, 0, 0.9, 0, 1, 0, 0, 0, 0, 0.55, 0, 0],
    snare: [0, 0, 0, 0, 0.85, 0, 0, 0.3, 0, 0, 0, 0, 0.85, 0, 0, 0.35],
    hat: [0.65, 0.3, 0.8, 0.35, 0.65, 0.3, 0.8, 0.35, 0.65, 0.3, 0.8, 0.35, 0.65, 0.4, 0.85, 0.4],
    leadVoice: { wave: 'square', filterCutoff: 3600, filterEndCutoff: 2200, filterQ: 1.2, attack: 0.003, gateRatio: 0.70, gain: 0.12 },
    bassVoice: { wave: 'triangle', filterCutoff: 1950, filterEndCutoff: 440, filterQ: 4.2, attack: 0.002, gateRatio: 0.62, gain: 0.215 },
    arpVoice: { wave: 'triangle', filterCutoff: 4200, filterEndCutoff: 2800, filterQ: 1.4, attack: 0.002, gateRatio: 0.50, gain: 0.082 },
    drumStyle: 'chiptune',
  },

  // 14. ULTRA64_COAST — Bright sunny arcade brass & syncopated calypso bass (C Major, 130 BPM, C - F - Dm7/G7 - C/G7)
  ultra64_coast: {
    bpm: 130,
    swing: 0.06,
    lead: [
      76, 0, 0, 79, 0, 0, 84, 0, 0, 83, 0, 79, 76, 0, 79, 0,
      81, 0, 0, 84, 0, 0, 88, 0, 0, 86, 0, 84, 81, 0, 77, 0,
      77, 0, 81, 0, 84, 0, 81, 0, 79, 0, 83, 0, 86, 0, 83, 0,
      84, 0, 0, 79, 0, 0, 76, 0, 79, 0, 83, 0, 86, 0, 0, 0,
    ],
    bass: [
      48, 0, 0, 55, 0, 0, 52, 0, 48, 0, 0, 55, 0, 0, 57, 55,
      41, 0, 0, 48, 0, 0, 45, 0, 41, 0, 0, 48, 0, 0, 50, 48,
      50, 0, 0, 57, 0, 0, 53, 0, 43, 0, 0, 50, 0, 0, 55, 50,
      48, 0, 0, 55, 0, 0, 52, 0, 43, 0, 0, 47, 0, 0, 50, 55,
    ],
    arp: [
      0, 0, 64, 67, 0, 0, 72, 0, 0, 67, 0, 64, 0, 72, 67, 0,
      0, 0, 65, 69, 0, 0, 72, 0, 0, 69, 0, 65, 0, 72, 69, 0,
      0, 0, 62, 65, 0, 0, 69, 0, 0, 67, 0, 71, 0, 74, 71, 0,
      0, 0, 64, 67, 0, 0, 72, 0, 0, 65, 0, 67, 0, 71, 74, 0,
    ],
    kick: [1, 0, 0, 0.7, 0, 0, 1, 0, 1, 0, 0, 0.7, 0, 0, 0.65, 0],
    snare: [0, 0, 0, 0, 0.9, 0, 0, 0.45, 0, 0, 0.4, 0, 0.9, 0, 0, 0.45],
    hat: [0.55, 0.25, 0.75, 0.3, 0.55, 0.25, 0.8, 0.35, 0.55, 0.25, 0.75, 0.3, 0.55, 0.3, 0.85, 0.4],
    leadVoice: { wave: 'sawtooth', filterCutoff: 3600, filterEndCutoff: 1700, filterQ: 1.8, attack: 0.011, gateRatio: 0.80, gain: 0.135 },
    bassVoice: { wave: 'triangle', filterCutoff: 1200, filterEndCutoff: 450, filterQ: 1.8, attack: 0.004, gateRatio: 0.76, gain: 0.21 },
    arpVoice: { wave: 'triangle', filterCutoff: 3400, filterEndCutoff: 1850, filterQ: 1.3, attack: 0.003, gateRatio: 0.44, gain: 0.078 },
    drumStyle: 'funk',
  },

  // 15. ULTRA64_STAR — Soaring space-highway synth lead + driving octaves (E Major, 148 BPM, E - B/D# - C#m7 - A/B)
  ultra64_star: {
    bpm: 148,
    swing: 0,
    lead: [
      76, 0, 0, 80, 0, 0, 83, 0, 88, 0, 0, 87, 83, 0, 0, 0,
      83, 0, 0, 87, 0, 0, 90, 0, 88, 0, 87, 0, 83, 0, 80, 0,
      85, 0, 0, 83, 0, 0, 80, 0, 83, 0, 85, 0, 88, 0, 0, 0,
      88, 0, 85, 0, 81, 0, 85, 0, 87, 0, 83, 0, 90, 0, 0, 0,
    ],
    bass: [
      40, 52, 40, 52, 40, 52, 40, 52, 40, 52, 40, 52, 40, 52, 44, 52,
      39, 51, 39, 51, 39, 51, 39, 51, 39, 51, 39, 51, 39, 51, 47, 51,
      37, 49, 37, 49, 37, 49, 37, 49, 37, 49, 37, 49, 37, 49, 44, 49,
      45, 57, 45, 57, 45, 57, 45, 57, 47, 59, 47, 59, 47, 59, 54, 59,
    ],
    arp: [
      64, 68, 71, 76, 80, 76, 71, 68, 64, 68, 71, 76, 83, 80, 76, 71,
      63, 66, 71, 75, 78, 75, 71, 66, 63, 66, 71, 75, 83, 78, 75, 71,
      61, 64, 68, 73, 76, 73, 68, 64, 61, 64, 68, 73, 80, 76, 73, 68,
      61, 64, 69, 73, 76, 73, 69, 64, 63, 66, 71, 75, 78, 75, 71, 66,
    ],
    kick: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0.65, 0],
    snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0.3, 1, 0, 0, 0.45],
    hat: [0.5, 0.3, 0.8, 0.3, 0.5, 0.3, 0.8, 0.3, 0.5, 0.3, 0.8, 0.3, 0.5, 0.35, 0.9, 0.4],
    leadVoice: { wave: 'sawtooth', filterCutoff: 3900, filterEndCutoff: 1700, filterQ: 2.1, attack: 0.01, gateRatio: 0.92, gain: 0.135 },
    bassVoice: { wave: 'sawtooth', filterCutoff: 1050, filterEndCutoff: 320, filterQ: 2.6, attack: 0.003, gateRatio: 0.70, gain: 0.175 },
    arpVoice: { wave: 'triangle', filterCutoff: 4000, filterEndCutoff: 2400, filterQ: 1.2, attack: 0.002, gateRatio: 0.54, gain: 0.072 },
    drumStyle: 'arcade',
  },

  // 16. BATTLE_CAGE — Futuristic cyber-gravity pulse electro (G Minor, 154 BPM, Gm - Eb/F - Cm7 - D7)
  battle_cage: {
    bpm: 154,
    swing: 0,
    lead: [
      79, 0, 79, 82, 0, 79, 77, 0, 79, 0, 86, 0, 82, 0, 79, 0,
      75, 0, 79, 82, 0, 79, 0, 0, 77, 0, 81, 84, 0, 81, 79, 0,
      84, 0, 82, 0, 79, 0, 75, 0, 79, 0, 82, 0, 84, 86, 82, 0,
      86, 0, 81, 0, 78, 0, 81, 0, 84, 0, 86, 0, 90, 0, 0, 0,
    ],
    bass: [
      43, 0, 43, 55, 43, 0, 50, 43, 43, 0, 55, 43, 46, 0, 50, 43,
      39, 0, 39, 51, 39, 0, 46, 39, 41, 0, 41, 53, 41, 0, 48, 41,
      36, 0, 36, 48, 36, 0, 43, 36, 36, 0, 48, 36, 39, 0, 43, 46,
      38, 0, 38, 50, 38, 0, 45, 38, 38, 42, 45, 50, 38, 45, 48, 50,
    ],
    arp: [
      67, 70, 74, 0, 67, 70, 79, 0, 67, 70, 74, 79, 74, 70, 67, 0,
      63, 67, 70, 0, 63, 67, 75, 0, 65, 69, 72, 77, 72, 69, 65, 0,
      60, 63, 67, 0, 60, 63, 72, 0, 60, 63, 67, 70, 72, 70, 67, 0,
      62, 66, 69, 0, 62, 66, 74, 0, 62, 66, 69, 72, 74, 72, 69, 66,
    ],
    kick: [1, 0, 0, 0.75, 0, 0, 1, 0, 1, 0, 0, 0.7, 0, 0, 0.8, 0],
    snare: [0, 0, 0, 0, 1, 0, 0, 0.35, 0, 0, 0, 0, 1, 0, 0.4, 0.55],
    hat: [0.6, 0.35, 0.8, 0.35, 0.6, 0.35, 0.85, 0.4, 0.6, 0.35, 0.8, 0.35, 0.6, 0.4, 0.9, 0.45],
    leadVoice: { wave: 'square', filterCutoff: 3700, filterEndCutoff: 1250, filterQ: 3.0, attack: 0.002, gateRatio: 0.56, gain: 0.13 },
    bassVoice: { wave: 'sawtooth', filterCutoff: 1100, filterEndCutoff: 240, filterQ: 4.2, attack: 0.002, gateRatio: 0.62, gain: 0.19 },
    arpVoice: { wave: 'square', filterCutoff: 3100, filterEndCutoff: 1100, filterQ: 2.4, attack: 0.002, gateRatio: 0.40, gain: 0.068 },
    drumStyle: '80s',
  },

  // 17. BOSS — Urgent driving minor-key boss riff (B Minor, 164 BPM, Bm - G - Em/C - F#7)
  boss: {
    bpm: 164,
    swing: 0,
    lead: [
      71, 71, 74, 0, 78, 0, 76, 74, 73, 0, 71, 0, 74, 76, 78, 0,
      79, 0, 78, 0, 76, 0, 74, 0, 79, 78, 76, 0, 74, 0, 71, 0,
      76, 76, 79, 0, 83, 0, 81, 79, 84, 0, 83, 0, 79, 0, 76, 0,
      78, 0, 82, 0, 85, 0, 83, 82, 78, 0, 76, 74, 73, 0, 78, 0,
    ],
    bass: [
      35, 35, 47, 35, 35, 47, 38, 42, 35, 35, 47, 35, 42, 40, 38, 37,
      43, 43, 55, 43, 43, 55, 47, 50, 43, 43, 55, 43, 47, 45, 43, 42,
      40, 40, 52, 40, 40, 52, 43, 47, 36, 36, 48, 36, 36, 40, 43, 48,
      42, 42, 54, 42, 42, 54, 46, 49, 42, 44, 46, 47, 49, 51, 52, 54,
    ],
    arp: [
      59, 62, 66, 71, 59, 62, 66, 71, 59, 62, 66, 71, 66, 62, 59, 62,
      55, 59, 62, 67, 55, 59, 62, 67, 55, 59, 62, 67, 62, 59, 55, 59,
      64, 67, 71, 76, 64, 67, 71, 76, 60, 64, 67, 72, 67, 64, 60, 64,
      66, 70, 73, 78, 66, 70, 73, 76, 78, 76, 73, 70, 73, 76, 78, 82,
    ],
    kick: [1, 0, 0.7, 0, 1, 0, 0.7, 0, 1, 0, 0.75, 0.55, 1, 0, 0.8, 0.6],
    snare: [0, 0, 0, 0, 1, 0, 0, 0.45, 0, 0, 0, 0, 1, 0, 0.5, 0.7],
    hat: [0.65, 0.4, 0.85, 0.4, 0.65, 0.4, 0.85, 0.45, 0.65, 0.4, 0.85, 0.45, 0.7, 0.45, 0.95, 0.5],
    leadVoice: { wave: 'sawtooth', filterCutoff: 4000, filterEndCutoff: 1450, filterQ: 2.8, attack: 0.003, gateRatio: 0.72, gain: 0.135 },
    bassVoice: { wave: 'sawtooth', filterCutoff: 1450, filterEndCutoff: 340, filterQ: 3.8, attack: 0.002, gateRatio: 0.66, gain: 0.19 },
    arpVoice: { wave: 'square', filterCutoff: 3000, filterEndCutoff: 1200, filterQ: 2.2, attack: 0.002, gateRatio: 0.44, gain: 0.068 },
    drumStyle: 'frantic',
  },
};

const SCHEDULER_INTERVAL_MS = 25;
const SCHEDULE_AHEAD_SEC = 0.12;
const PRIORITY_MUSIC_BACK = 1;
const PRIORITY_MUSIC_MAIN = 2;

/**
 * Procedural multi-era Web Audio lookahead step-sequencer soundtrack.
 * Supports seamless Final-Lap 1.12x BPM acceleration and instant Golden Star override.
 */
export class SynthMusic {
  private readonly ctx: AudioContext;
  private readonly voiceBudget: VoiceBudget;
  private readonly noiseBuffer: AudioBuffer;
  private readonly musicToneFilter: BiquadFilterNode;
  private readonly musicOutGain: GainNode;

  private activeKey: MusicTrackKey = 'title';
  private activeTranspose = 0;
  private finalLap = false;
  private golden = false;

  private playing = false;
  private disposed = false;
  private stepIndex = 0;
  private nextStepTime = 0;
  private timerId: ReturnType<typeof setInterval> | null = null;

  constructor(
    ctx: AudioContext,
    destination: AudioNode,
    voiceBudget: VoiceBudget,
    noiseBuffer: AudioBuffer
  ) {
    this.ctx = ctx;
    this.voiceBudget = voiceBudget;
    this.noiseBuffer = noiseBuffer;

    const now = ctx.currentTime;
    this.musicToneFilter = ctx.createBiquadFilter();
    this.musicToneFilter.type = 'highshelf';
    this.musicToneFilter.frequency.setValueAtTime(2200, now);
    this.musicToneFilter.gain.setValueAtTime(0, now);

    this.musicOutGain = ctx.createGain();
    this.musicOutGain.gain.setValueAtTime(0, now);

    this.musicToneFilter.connect(this.musicOutGain);
    this.musicOutGain.connect(destination);
  }

  /**
   * Sets or updates the active music context.
   * Changing only `finalLap` accelerates BPM smoothly to 1.12x in place without restarting the loop.
   * Toggling `golden` switches cleanly to the invincible star-power theme and restores the base track when done.
   */
  setContext(trackId: string, opts?: { finalLap?: boolean; golden?: boolean }): void {
    if (this.disposed) return;

    const nextFinalLap = opts?.finalLap ?? this.finalLap;
    const nextGolden = opts?.golden ?? false;
    const resolved = nextGolden
      ? { key: 'golden' as MusicTrackKey, transpose: 0 }
      : resolveMusicTrackKey(trackId);

    const trackChanged =
      !this.playing ||
      resolved.key !== this.activeKey ||
      resolved.transpose !== this.activeTranspose;

    this.finalLap = nextFinalLap;
    this.golden = nextGolden;
    this.activeKey = resolved.key;
    this.activeTranspose = resolved.transpose;

    const now = this.ctx.currentTime;
    // Smooth brighter shelf lift during Final Lap (1.12x BPM) and Golden Overdrive
    const targetShelfDb = this.golden ? 3.8 : this.finalLap ? 2.5 : 0;
    const targetOutGain = this.golden ? 1.03 : this.finalLap ? 1.02 : 1.0;
    smoothParam(this.musicToneFilter.gain, targetShelfDb, now, 0.14);

    if (trackChanged) {
      this.stepIndex = 0;
      this.nextStepTime = now + 0.04;
      // Smooth click-free dip and swell when switching tracks
      try {
        const withHold = this.musicOutGain.gain as AudioParam & {
          cancelAndHoldAtTime?: (cancelTime: number) => AudioParam;
        };
        if (typeof withHold.cancelAndHoldAtTime === 'function') {
          withHold.cancelAndHoldAtTime(now);
        } else {
          this.musicOutGain.gain.cancelScheduledValues(now);
          this.musicOutGain.gain.setValueAtTime(this.musicOutGain.gain.value, now);
        }
        this.musicOutGain.gain.linearRampToValueAtTime(0.18, now + 0.025);
        this.musicOutGain.gain.linearRampToValueAtTime(targetOutGain, now + 0.1);
      } catch {
        smoothParam(this.musicOutGain.gain, targetOutGain, now, 0.045);
      }
    } else {
      smoothParam(this.musicOutGain.gain, targetOutGain, now, 0.06);
    }

    if (!this.playing) {
      this.playing = true;
      this.startScheduler();
    }
  }

  getActiveTrackKey(): MusicTrackKey {
    return this.activeKey;
  }

  getEffectiveBpm(): number {
    const base = PATTERNS[this.activeKey].bpm;
    return this.finalLap && !this.golden ? base * FINAL_LAP_BPM_MULT : base;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  stop(): void {
    if (this.disposed) return;
    this.playing = false;
    this.stopScheduler();
    smoothParam(this.musicToneFilter.gain, 0, this.ctx.currentTime, 0.06);
    smoothParam(this.musicOutGain.gain, 0, this.ctx.currentTime, 0.035);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.playing = false;
    this.stopScheduler();
    try {
      this.musicOutGain.gain.setValueAtTime(0, this.ctx.currentTime);
      this.musicToneFilter.disconnect();
      this.musicOutGain.disconnect();
    } catch {
      // Ignore closed context
    }
  }

  private startScheduler(): void {
    if (this.timerId !== null || typeof globalThis.setInterval !== 'function') return;
    this.timerId = globalThis.setInterval(() => {
      this.tickScheduler();
    }, SCHEDULER_INTERVAL_MS);
    this.tickScheduler();
  }

  private stopScheduler(): void {
    if (this.timerId !== null) {
      globalThis.clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  private tickScheduler(): void {
    if (!this.playing || this.disposed || this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    // Recover cleanly if tab was backgrounded and clock jumped far ahead
    if (this.nextStepTime < now - 0.2) {
      this.nextStepTime = now + 0.03;
    }

    const pattern = PATTERNS[this.activeKey];
    const effectiveBpm = this.getEffectiveBpm();
    const baseStepSec = 60 / effectiveBpm / 4; // 16th note duration

    let safetyGuard = 0;
    while (this.nextStepTime < now + SCHEDULE_AHEAD_SEC && safetyGuard < 8) {
      safetyGuard++;
      const step = this.stepIndex;
      const isOddSixteenth = (step & 1) === 1;
      const swingOffset = isOddSixteenth ? baseStepSec * pattern.swing : 0;
      const playTime = Math.max(now + 0.005, this.nextStepTime + swingOffset);

      this.scheduleStep(pattern, step, playTime, baseStepSec);

      this.nextStepTime += baseStepSec;
      this.stepIndex = (this.stepIndex + 1) & 63;
    }
  }

  private scheduleStep(
    pattern: MusicPattern,
    step: number,
    time: number,
    stepSec: number
  ): void {
    const transpose = this.activeTranspose;
    const isDownbeat = (step & 3) === 0;
    const beatAccent = isDownbeat ? 1.05 : 1.0;

    const leadNote = pattern.lead[step];
    if (leadNote > 0) {
      const holdSteps = this.countRestHold(pattern.lead, step, 3);
      this.playSynthNote(
        midiToHz(leadNote + transpose),
        time,
        stepSec * holdSteps * pattern.leadVoice.gateRatio,
        pattern.leadVoice,
        PRIORITY_MUSIC_MAIN,
        beatAccent
      );
    }

    const bassNote = pattern.bass[step];
    if (bassNote > 0) {
      this.playSynthNote(
        midiToHz(bassNote + transpose),
        time,
        stepSec * 1.15 * pattern.bassVoice.gateRatio,
        pattern.bassVoice,
        PRIORITY_MUSIC_MAIN,
        isDownbeat ? 1.06 : 0.98
      );
    }

    const arpNote = pattern.arp[step];
    if (arpNote > 0) {
      this.playSynthNote(
        midiToHz(arpNote + transpose),
        time,
        stepSec * pattern.arpVoice.gateRatio,
        pattern.arpVoice,
        PRIORITY_MUSIC_BACK,
        1.0
      );
    }

    const drumIdx = step & 15;
    const kickVel = pattern.kick[drumIdx];
    if (kickVel > 0) {
      const kickAccent = drumIdx === 0 || drumIdx === 8 ? 1.06 : 1.0;
      this.playKick(time, kickVel * kickAccent, pattern.drumStyle);
    }

    const snareVel = pattern.snare[drumIdx];
    if (snareVel > 0) {
      this.playSnare(time, snareVel, pattern.drumStyle, step);
    }

    const hatVel = pattern.hat[drumIdx];
    if (hatVel > 0) {
      this.playHat(time, hatVel, pattern.drumStyle, step);
    }
  }

  private countRestHold(seq: readonly number[], step: number, maxHold: number): number {
    let hold = 1;
    while (hold < maxHold) {
      const next = seq[(step + hold) & 63];
      if (next !== 0) break;
      hold++;
    }
    return hold;
  }

  private playSynthNote(
    freq: number,
    startTime: number,
    duration: number,
    voice: VoiceRecipe,
    priority: number,
    accent = 1.0
  ): void {
    const dur = Math.max(0.035, Math.min(0.65, duration));
    const end = startTime + dur;

    let osc: OscillatorNode | null = null;
    let filter: BiquadFilterNode | null = null;
    let env: GainNode | null = null;

    const release = this.voiceBudget.acquire(priority, end + 0.015, this.ctx.currentTime, () => {
      try {
        if (env) {
          const t = this.ctx.currentTime;
          env.gain.cancelScheduledValues(t);
          env.gain.setValueAtTime(env.gain.value, t);
          env.gain.linearRampToValueAtTime(0, t + 0.005);
        }
        osc?.stop(this.ctx.currentTime + 0.007);
      } catch {
        // Ignore already stopped
      }
    });

    if (!release) return;

    try {
      const energyFilterMult = this.golden ? 1.26 : this.finalLap ? 1.16 : 1.0;
      const startCutoff = clamp(voice.filterCutoff * energyFilterMult, 160, 7400);
      const endCutoff = clamp(voice.filterEndCutoff * energyFilterMult, 120, 5600);

      osc = this.ctx.createOscillator();
      osc.type = voice.wave;
      osc.frequency.setValueAtTime(clamp(freq, 28, 4200), startTime);

      filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.setValueAtTime(voice.filterQ + (this.golden ? 0.35 : this.finalLap ? 0.2 : 0), startTime);
      filter.frequency.setValueAtTime(startCutoff, startTime);
      filter.frequency.exponentialRampToValueAtTime(endCutoff, end);

      env = this.ctx.createGain();
      const attack = Math.min(dur * 0.3, Math.max(0.002, voice.attack));
      const peak = clamp(voice.gain * accent, 0.005, 0.34);
      const decayPoint = Math.min(end - 0.004, Math.max(startTime + attack + 0.004, startTime + dur * 0.62));
      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(peak, startTime + attack);
      env.gain.linearRampToValueAtTime(peak * 0.72, decayPoint);
      env.gain.exponentialRampToValueAtTime(0.0001, end);

      osc.connect(filter);
      filter.connect(env);
      env.connect(this.musicToneFilter);

      osc.onended = () => {
        release();
        try {
          osc?.disconnect();
          filter?.disconnect();
          env?.disconnect();
        } catch {
          // Ignore
        }
      };

      osc.start(startTime);
      osc.stop(end + 0.01);
    } catch {
      release();
    }
  }

  private playKick(startTime: number, velocity: number, style: DrumKitStyle): void {
    const dur = style === 'lounge' ? 0.115 : style === '80s' ? 0.165 : 0.125;
    const end = startTime + dur;

    let osc: OscillatorNode | null = null;
    let env: GainNode | null = null;

    const release = this.voiceBudget.acquire(PRIORITY_MUSIC_MAIN, end + 0.015, this.ctx.currentTime, () => {
      try {
        if (env) {
          const t = this.ctx.currentTime;
          env.gain.cancelScheduledValues(t);
          env.gain.setValueAtTime(env.gain.value, t);
          env.gain.linearRampToValueAtTime(0, t + 0.004);
        }
        osc?.stop(this.ctx.currentTime + 0.006);
      } catch {
        // Ignore
      }
    });

    if (!release) return;

    try {
      osc = this.ctx.createOscillator();
      osc.type = style === 'chiptune' ? 'triangle' : 'sine';
      const clickFreq = style === '80s' ? 215 : style === 'frantic' ? 230 : style === 'lounge' ? 145 : 195;
      const bodyFreq = style === '80s' ? 98 : style === 'frantic' ? 105 : style === 'lounge' ? 84 : 92;
      const endFreq = style === 'lounge' ? 48 : 38;
      // Two-stage beater snap -> deep sub-body drop for tight arcade kick punch
      osc.frequency.setValueAtTime(clickFreq, startTime);
      osc.frequency.exponentialRampToValueAtTime(bodyFreq, startTime + 0.018);
      osc.frequency.exponentialRampToValueAtTime(endFreq, startTime + dur * 0.74);

      env = this.ctx.createGain();
      const energyBoost = this.golden || this.finalLap ? 1.05 : 1.0;
      const peak = clamp(velocity * energyBoost * (style === 'lounge' ? 0.19 : 0.305), 0.01, 0.36);
      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(peak, startTime + 0.0025);
      env.gain.exponentialRampToValueAtTime(0.0001, end);

      osc.connect(env);
      env.connect(this.musicToneFilter);

      osc.onended = () => {
        release();
        try {
          osc?.disconnect();
          env?.disconnect();
        } catch {
          // Ignore
        }
      };

      osc.start(startTime);
      osc.stop(end + 0.01);
    } catch {
      release();
    }
  }

  private playSnare(startTime: number, velocity: number, style: DrumKitStyle, step: number): void {
    const dur = style === '80s' ? 0.145 : style === 'lounge' ? 0.08 : 0.105;
    const end = startTime + dur;

    let src: AudioBufferSourceNode | null = null;
    let filter: BiquadFilterNode | null = null;
    let env: GainNode | null = null;

    const release = this.voiceBudget.acquire(PRIORITY_MUSIC_BACK, end + 0.015, this.ctx.currentTime, () => {
      try {
        if (env) {
          const t = this.ctx.currentTime;
          env.gain.cancelScheduledValues(t);
          env.gain.setValueAtTime(env.gain.value, t);
          env.gain.linearRampToValueAtTime(0, t + 0.004);
        }
        src?.stop(this.ctx.currentTime + 0.006);
      } catch {
        // Ignore
      }
    });

    if (!release) return;

    try {
      src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const energySnap = this.golden ? 1.15 : this.finalLap ? 1.08 : 1.0;
      const startFreq = (style === '80s' ? 1850 : style === 'chiptune' ? 2400 : 2050) * energySnap;
      const endFreq = (style === '80s' ? 1220 : style === 'chiptune' ? 1650 : 1380) * energySnap;

      filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(startFreq, startTime);
      filter.frequency.exponentialRampToValueAtTime(endFreq, end);
      filter.Q.setValueAtTime(style === 'lounge' ? 1.7 : 1.05, startTime);

      env = this.ctx.createGain();
      const peak = clamp(velocity * (style === 'lounge' ? 0.09 : 0.165), 0.005, 0.24);
      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(peak, startTime + 0.0025);
      env.gain.exponentialRampToValueAtTime(0.0001, end);

      src.connect(filter);
      filter.connect(env);
      env.connect(this.musicToneFilter);

      src.onended = () => {
        release();
        try {
          src?.disconnect();
          filter?.disconnect();
          env?.disconnect();
        } catch {
          // Ignore
        }
      };

      src.start(startTime, (step * 0.113) % 0.9);
      src.stop(end + 0.01);
    } catch {
      release();
    }
  }

  private playHat(startTime: number, velocity: number, style: DrumKitStyle, step: number): void {
    const isAccent = velocity >= 0.78;
    const baseDur = style === 'lounge' ? 0.055 : 0.038;
    const dur = isAccent ? baseDur * 1.28 : baseDur;
    const end = startTime + dur;

    let src: AudioBufferSourceNode | null = null;
    let filter: BiquadFilterNode | null = null;
    let env: GainNode | null = null;

    const release = this.voiceBudget.acquire(PRIORITY_MUSIC_BACK, end + 0.01, this.ctx.currentTime, () => {
      try {
        if (env) {
          const t = this.ctx.currentTime;
          env.gain.cancelScheduledValues(t);
          env.gain.setValueAtTime(env.gain.value, t);
          env.gain.linearRampToValueAtTime(0, t + 0.003);
        }
        src?.stop(this.ctx.currentTime + 0.005);
      } catch {
        // Ignore
      }
    });

    if (!release) return;

    try {
      src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      filter = this.ctx.createBiquadFilter();
      filter.type = 'highpass';
      const hatFreq = (style === 'chiptune' ? 6000 : 7100) * (this.golden ? 1.06 : 1.0);
      filter.frequency.setValueAtTime(hatFreq, startTime);

      env = this.ctx.createGain();
      const peak = clamp(velocity * (style === 'lounge' ? 0.042 : 0.07), 0.002, 0.125);
      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(peak, startTime + 0.002);
      env.gain.exponentialRampToValueAtTime(0.0001, end);

      src.connect(filter);
      filter.connect(env);
      env.connect(this.musicToneFilter);

      src.onended = () => {
        release();
        try {
          src?.disconnect();
          filter?.disconnect();
          env?.disconnect();
        } catch {
          // Ignore
        }
      };

      src.start(startTime, (step * 0.071) % 0.9);
      src.stop(end + 0.008);
    } catch {
      release();
    }
  }
}
