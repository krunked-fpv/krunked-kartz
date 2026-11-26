import type { CupDef } from '../contracts/index.js';

export const CUPS: readonly CupDef[] = [
  // ---- VR Retro Era (4 Cups / 16 Tracks) ----
  {
    id: 'cup-vr-meloon',
    name: 'Meloon Cup',
    era: 'vr',
    cupIndex: 0,
    sourceCupIndex: 0,
    trackIds: ['vr-meloon-1', 'vr-meloon-2', 'vr-meloon-3', 'vr-meloon-4'],
    badgeColor: '#ff2bd6',
    accentColor: '#00f5ff',
  },
  {
    id: 'cup-vr-pangapple',
    name: 'Pangapple Cup',
    era: 'vr',
    cupIndex: 1,
    sourceCupIndex: 1,
    trackIds: ['vr-pangapple-1', 'vr-pangapple-2', 'vr-pangapple-3', 'vr-pangapple-4'],
    badgeColor: '#ffb703',
    accentColor: '#ff2bd6',
  },
  {
    id: 'cup-vr-gelato',
    name: 'Gelato Cup',
    era: 'vr',
    cupIndex: 2,
    sourceCupIndex: 2,
    trackIds: ['vr-gelato-1', 'vr-gelato-2', 'vr-gelato-3', 'vr-gelato-4'],
    badgeColor: '#72efdd',
    accentColor: '#9d4edd',
  },
  {
    id: 'cup-vr-loconut',
    name: 'Loconut Cup',
    era: 'vr',
    cupIndex: 3,
    sourceCupIndex: 3,
    trackIds: ['vr-loconut-1', 'vr-loconut-2', 'vr-loconut-3', 'vr-loconut-4'],
    badgeColor: '#ff006e',
    accentColor: '#ffe600',
  },

  // ---- Super 16-bit Era (4 Cups / 16 Tracks) ----
  {
    id: 'cup-s16-square',
    name: 'Square Cup',
    era: 'super16',
    cupIndex: 4,
    sourceCupIndex: 4,
    trackIds: ['s16-square-1', 's16-square-2', 's16-square-3', 's16-square-4'],
    badgeColor: '#22c55e',
    accentColor: '#ffe135',
  },
  {
    id: 'cup-s16-circle',
    name: 'Circle Cup',
    era: 'super16',
    cupIndex: 5,
    sourceCupIndex: 5,
    trackIds: ['s16-circle-1', 's16-circle-2', 's16-circle-3', 's16-circle-4'],
    badgeColor: '#38bdf8',
    accentColor: '#ffffff',
  },
  {
    id: 'cup-s16-triangle',
    name: 'Triangle Cup',
    era: 'super16',
    cupIndex: 6,
    sourceCupIndex: 6,
    trackIds: ['s16-triangle-1', 's16-triangle-2', 's16-triangle-3', 's16-triangle-4'],
    badgeColor: '#f97316',
    accentColor: '#fde047',
  },
  {
    id: 'cup-s16-diamond',
    name: 'Diamond Cup',
    era: 'super16',
    cupIndex: 7,
    sourceCupIndex: 7,
    trackIds: ['s16-diamond-1', 's16-diamond-2', 's16-diamond-3', 's16-diamond-4'],
    badgeColor: '#e879f9',
    accentColor: '#00f5ff',
  },

  // ---- Advance Era (1 Cup / 4 Tracks) ----
  {
    id: 'cup-adv-knight',
    name: 'Knight Cup',
    era: 'advance',
    cupIndex: 8,
    sourceCupIndex: 8,
    trackIds: ['adv-knight-1', 'adv-knight-2', 'adv-knight-3', 'adv-knight-4'],
    badgeColor: '#dc2626',
    accentColor: '#f6c445',
  },

  // ---- Ultra 64 Era (3 Cups / 12 Tracks) ----
  {
    id: 'cup-u64-emerald',
    name: 'Emerald Cup',
    era: 'ultra64',
    cupIndex: 9,
    sourceCupIndex: 9,
    trackIds: ['u64-emerald-1', 'u64-emerald-2', 'u64-emerald-3', 'u64-emerald-4'],
    badgeColor: '#18a0fb',
    accentColor: '#ffcf24',
  },
  {
    id: 'cup-u64-ruby',
    name: 'Ruby Cup',
    era: 'ultra64',
    cupIndex: 10,
    sourceCupIndex: 10,
    trackIds: ['u64-ruby-1', 'u64-ruby-2', 'u64-ruby-3', 'u64-ruby-4'],
    badgeColor: '#ef4444',
    accentColor: '#fbbf24',
  },
  {
    id: 'cup-u64-sapphire',
    name: 'Sapphire Cup',
    era: 'ultra64',
    cupIndex: 11,
    sourceCupIndex: 11,
    trackIds: ['u64-sapphire-1', 'u64-sapphire-2', 'u64-sapphire-3', 'u64-sapphire-4'],
    badgeColor: '#6366f1',
    accentColor: '#38bdf8',
  },
] as const;

export const CUP_BY_ID: Record<string, CupDef> = Object.fromEntries(
  CUPS.map((cup) => [cup.id, cup])
);

export function getCupDef(id: string): CupDef {
  return CUP_BY_ID[id] ?? CUPS[0];
}
