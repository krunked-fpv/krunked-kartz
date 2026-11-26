import type { ArenaDef } from '../contracts/index.js';
import { makeTheme } from './palettes.js';

function makeSymmetricalSpawns(radius: number): Array<{ x: number; y: number; z: number; yaw: number }> {
  const spawns: Array<{ x: number; y: number; z: number; yaw: number }> = [];
  // Offset by 22.5 deg (PI / 8) so every spawn has a clean unobstructed sightline straight to center
  for (let i = 0; i < 8; i++) {
    const angle = ((i + 0.5) * Math.PI) / 4;
    const x = Number((Math.sin(angle) * radius).toFixed(2));
    const z = Number((-Math.cos(angle) * radius).toFixed(2));
    // Face directly toward arena center (0, 0) using locked fwd = (sin(yaw), 0, cos(yaw))
    const yaw = Number(Math.atan2(-x, -z).toFixed(4));
    spawns.push({ x, y: 0, z, yaw });
  }
  return spawns;
}

export const ARENAS: readonly ArenaDef[] = [
  {
    id: 'arena-u3d-fib',
    name: 'Fibonacci Forts',
    era: 'ultra64',
    layoutKind: 'ultra3d',
    manifoldShape: 'flat',
    sourceSceneId: 'Arena_U3D_Fib',
    halfSize: 72,
    theme: makeTheme('ultra64', {
      roadColor: '#364156',
      roadAltColor: '#435068',
      curbA: '#ffcf24',
      curbB: '#18a0fb',
      wallColor: '#d9e3f0',
      wallAccent: '#ff5e3a',
    }),
    spawnPoints: makeSymmetricalSpawns(58),
    itemPadCoords: [
      { x: 0, y: 0.5, z: -34 },
      { x: 34, y: 0.5, z: 0 },
      { x: 0, y: 0.5, z: 34 },
      { x: -34, y: 0.5, z: 0 },
      { x: 52, y: 0.5, z: -52 },
      { x: 52, y: 0.5, z: 52 },
      { x: -52, y: 0.5, z: 52 },
      { x: -52, y: 0.5, z: -52 },
    ],
    obstacles: [
      // Center golden boost platform
      {
        x: 0,
        y: 0.18,
        z: 0,
        hw: 8.5,
        hh: 0.18,
        hd: 8.5,
        color: '#ffcf24',
        isBoost: true,
      },
      // 4 cardinal launch ramps feeding the center boost platform
      {
        x: 0,
        y: 0.75,
        z: -15.5,
        hw: 4.5,
        hh: 0.75,
        hd: 4.0,
        color: '#00d9ff',
        isRamp: true,
      },
      {
        x: 15.5,
        y: 0.75,
        z: 0,
        hw: 4.0,
        hh: 0.75,
        hd: 4.5,
        color: '#00d9ff',
        isRamp: true,
      },
      {
        x: 0,
        y: 0.75,
        z: 15.5,
        hw: 4.5,
        hh: 0.75,
        hd: 4.0,
        color: '#00d9ff',
        isRamp: true,
      },
      {
        x: -15.5,
        y: 0.75,
        z: 0,
        hw: 4.0,
        hh: 0.75,
        hd: 4.5,
        color: '#00d9ff',
        isRamp: true,
      },
      // 4 color-coded corner forts
      {
        x: -34,
        y: 2.8,
        z: -34,
        hw: 5.5,
        hh: 2.8,
        hd: 5.5,
        color: '#e63946',
      },
      {
        x: 34,
        y: 2.8,
        z: -34,
        hw: 5.5,
        hh: 2.8,
        hd: 5.5,
        color: '#1d9bf0',
      },
      {
        x: 34,
        y: 2.8,
        z: 34,
        hw: 5.5,
        hh: 2.8,
        hd: 5.5,
        color: '#2ec4b6',
      },
      {
        x: -34,
        y: 2.8,
        z: 34,
        hw: 5.5,
        hh: 2.8,
        hd: 5.5,
        color: '#ffbe0b',
      },
      // 4 inner diagonal turbo jump ramps between the forts and center plaza
      {
        x: -20,
        y: 0.65,
        z: -20,
        hw: 3.4,
        hh: 0.65,
        hd: 3.4,
        color: '#ff7b00',
        isRamp: true,
      },
      {
        x: 20,
        y: 0.65,
        z: -20,
        hw: 3.4,
        hh: 0.65,
        hd: 3.4,
        color: '#ff7b00',
        isRamp: true,
      },
      {
        x: 20,
        y: 0.65,
        z: 20,
        hw: 3.4,
        hh: 0.65,
        hd: 3.4,
        color: '#ff7b00',
        isRamp: true,
      },
      {
        x: -20,
        y: 0.65,
        z: 20,
        hw: 3.4,
        hh: 0.65,
        hd: 3.4,
        color: '#ff7b00',
        isRamp: true,
      },
    ],
    musicTrackId: 'battle',
  },
] as const;

export const ARENA_BY_ID: Record<string, ArenaDef> = Object.fromEntries(
  ARENAS.map((arena) => [arena.id, arena])
);

export function getArenaDef(id: string): ArenaDef {
  return ARENA_BY_ID[id] ?? ARENAS[0];
}
