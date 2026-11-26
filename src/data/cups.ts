import type { CupDef } from '../contracts/index.js';

export const CUPS: readonly CupDef[] = [
  {
    id: 'cup-vr-meloon',
    name: 'Neon Horizon Cup',
    era: 'vr',
    cupIndex: 0,
    sourceCupIndex: 0,
    trackIds: ['vr-meloon-1', 's16-square-1', 'adv-knight-1', 'u64-emerald-1'],
    badgeColor: '#ff2bd6',
    accentColor: '#00f5ff',
  },
  {
    id: 'cup-s16-square',
    name: 'Emerald Mode Cup',
    era: 'super16',
    cupIndex: 1,
    sourceCupIndex: 1,
    trackIds: ['s16-square-1', 'adv-knight-1', 'u64-emerald-1', 'vr-meloon-1'],
    badgeColor: '#22c55e',
    accentColor: '#ffe135',
  },
  {
    id: 'cup-adv-knight',
    name: 'Citadel Royal Cup',
    era: 'advance',
    cupIndex: 2,
    sourceCupIndex: 2,
    trackIds: ['adv-knight-1', 'u64-emerald-1', 'vr-meloon-1', 's16-square-1'],
    badgeColor: '#dc2626',
    accentColor: '#f6c445',
  },
  {
    id: 'cup-u64-emerald',
    name: 'Summit Grand Cup',
    era: 'ultra64',
    cupIndex: 3,
    sourceCupIndex: 3,
    trackIds: ['u64-emerald-1', 'vr-meloon-1', 's16-square-1', 'adv-knight-1'],
    badgeColor: '#18a0fb',
    accentColor: '#ffcf24',
  },
] as const;

export const CUP_BY_ID: Record<string, CupDef> = Object.fromEntries(
  CUPS.map((cup) => [cup.id, cup])
);

export function getCupDef(id: string): CupDef {
  return CUP_BY_ID[id] ?? CUPS[0];
}
