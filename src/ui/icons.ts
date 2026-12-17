import type { ArenaDef } from '../contracts/index.js';

// A common 16-unit grid keeps silhouettes legible at HUD and menu sizes.
// Only authored paths enter markup. Player and pack labels stay separate.
const shapes = {
  cup: 'M4 1H12V3H15V8H13V9H11V10H9V12H12V14H13V15H3V14H4V12H7V10H5V9H3V8H1V3H4ZM3 5V7H4V5ZM12 5V7H13V5Z',
  flag: 'M1 1H3V15H1ZM4 2H7V5H10V2H13V5H15V8H13V11H10V8H7V11H4V8H7V5H4ZM10 5V8H13V5Z',
  clock: 'M6 0H10V2H6ZM3 3H12V4L14 2L16 4L14 6V13H12V15H4V13H2V5H3ZM5 5V6H4V12H6V13H10V12H12V6H11V5ZM7 6H9V9H11V11H7Z',
  burst: 'M1 3L6 5L8 0L10 5L15 3L13 8L16 11H11L10 16L7 12L2 15L4 10L0 8L4 7ZM6 7V10H10V7Z',
  target: 'M7 0H9V2H12V4H14V7H16V9H14V12H12V14H9V16H7V14H4V12H2V9H0V7H2V4H4V2H7ZM5 4V5H4V11H5V12H11V11H12V5H11V4ZM6 6H10V10H6Z',
  pad: 'M2 3H14V5H15V8H16V14H13L10 11H6L3 14H0V8H1V5H2ZM4 5V7H2V8H4V10H5V8H7V7H5V5ZM10 7V9H12V7ZM12 5V7H14V5Z',
  hall: 'M0 5L8 1L16 5V6H0ZM2 7H4V12H2ZM7 7H9V12H7ZM12 7H14V12H12ZM1 13H15V15H1Z',
  gear: 'M6 0H10V2L12 3L14 2L16 6L14 7V9L16 10L14 14L12 13L10 14V16H6V14L4 13L2 14L0 10L2 9V7L0 6L2 2L4 3L6 2ZM6 5V6H5V10H6V11H10V10H11V6H10V5Z',
  kart: 'M4 3H12L14 7H16V12H14V14H11V12H5V14H2V12H0V7H2ZM5 5L4 7H12L11 5ZM2 9V10H5V9ZM11 9V10H14V9Z',
  keys: 'M0 3H16V13H0ZM2 5V7H4V5ZM7 5V7H9V5ZM12 5V7H14V5ZM4 9V11H12V9Z',
  touch: 'M5 1H8V7H10V5H12V7H15V13H13V15H6L1 10L3 8L5 10Z',
  pack: 'M1 3H7L9 5H15V7H4L2 13H1ZM5 8H16L14 14H3Z',
  lock: 'M4 1H12V3H13V7H15V15H1V7H3V3H4ZM6 3V4H5V7H11V4H10V3ZM7 9V13H9V9Z',
  bolt: 'M8 0H14L9 6H15L4 16L7 9H1Z',
  ghost: 'M5 1H11V2H13V4H14V15L11 13L8 15L5 13L2 15V4H3V2H5ZM5 5V9H7V5ZM9 5V9H11V5Z',
  crown: 'M1 3L5 7L8 1L11 7L15 3L13 11H3ZM3 12H13V14H3Z',
  star: 'M8 0L10 5H16L11 9L13 15L8 12L3 15L5 9L0 5H6Z',
  ring: 'M4 1H12V3H14V13H12V15H4V13H2V3H4ZM6 4V5H5V11H6V12H10V11H11V5H10V4Z',
  pause: 'M3 2H7V14H3ZM9 2H13V14H9Z',
  camera: 'M1 4H5L6 2H10L11 4H15V14H1ZM6 6V7H5V11H6V12H10V11H11V7H10V6ZM7 8H9V10H7Z',
  full: 'M1 1H7V3H3V7H1ZM9 1H15V7H13V3H9ZM1 9H3V13H7V15H1ZM13 9H15V15H9V13H13Z',
  exit: 'M1 5H5V1H7V7H1ZM9 1H11V5H15V7H9ZM1 9H7V15H5V11H1ZM9 9H15V11H11V15H9Z',
  left: 'M13 1H9L2 8L9 15H13L6 8Z',
  right: 'M3 1H7L14 8L7 15H3L10 8Z',
  up: 'M1 13V9L8 2L15 9V13L8 6Z',
  play: 'M3 1L15 8L3 15Z',
  restart: 'M1 1L4 4L6 2H12V4H14V6H15V12H13V14H11V15H5V13H3V11H6V12H11V11H12V6H11V5H7L6 6L9 9H1Z',
  home: 'M0 8L8 1L16 8H14V15H10V10H6V15H2V8Z',
};

export function icon(name: keyof typeof shapes): string {
  return `<svg class="kk-icon" viewBox="0 0 16 16" fill="currentColor" fill-rule="evenodd" aria-hidden="true" focusable="false"><path d="${shapes[name]}"/></svg>`;
}

// Larger, rounded silhouettes for the four enamel mode buttons.
const emblems = {
  cup: '<path d="M10 7H4v4q0 8 10 9m16-13h6v4q0 8-10 9M20 25v7M12 35h16"/><path fill="currentColor" stroke="none" d="M9 4h22v8q0 13-11 15Q9 25 9 12Z"/>',
  clock: '<circle cx="20" cy="23" r="14"/><path d="M16 3h8m-4 0v5m10 5 4-4m-14 6v8l6 3"/>',
  burst: '<path fill="currentColor" stroke="none" d="M20 0l5 12 13-6-6 13 8 6-12 1 3 11-11-7-10 9 1-13-11-1 9-8L3 6l12 6Z"/>',
  target: '<circle cx="19" cy="21" r="16"/><circle cx="19" cy="21" r="8"/><path d="M19 21 35 5m-5 0v5h6"/>',
};

export function modeEmblem(mode: keyof typeof emblems): string {
  return `<svg class="kk-emblem" viewBox="-2 -2 44 44" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${emblems[mode]}</svg>`;
}

const INK = '#000';
const HEX = /^#[0-9a-f]{3,8}$/i;

/** Authored data colours only; anything unexpected falls back to a safe ink tone. */
function paint(color: string | undefined, fallback: string): string {
  return color && HEX.test(color) ? color : fallback;
}

// ---------------------------------------------------------------------------
// Grand Prix cup biome postcards: one 640x360 WebP per cup, captured from the
// live game engine (HUD hidden) on a signature track of that cup.
// ---------------------------------------------------------------------------

export const CUP_PREVIEW_KEYS = [
  'meloon', 'pangapple', 'gelato', 'loconut', 'square', 'circle',
  'triangle', 'diamond', 'knight', 'emerald', 'ruby', 'sapphire',
] as const;

export type CupPreviewKey = (typeof CUP_PREVIEW_KEYS)[number];

/** The preview key for a cup id such as `cup-vr-meloon` (last segment), or null. */
export function cupPreviewKey(cupId: string): CupPreviewKey | null {
  const key = cupId.slice(cupId.lastIndexOf('-') + 1);
  return (CUP_PREVIEW_KEYS as readonly string[]).includes(key) ? (key as CupPreviewKey) : null;
}

/** Relative URL of a cup's biome postcard (resolved against Vite's `base: './'`). */
export function cupPreviewSrc(cupId: string): string | null {
  const key = cupPreviewKey(cupId);
  return key ? `previews/cups/${key}.webp` : null;
}

// ---------------------------------------------------------------------------
// Battle arena mini-maps: the real wall / fort / ramp / boost / item-pad
// layout of an arena, drawn top-down in the same orientation as the race HUD
// minimap (+Z up, -X right) so players recognise it once they are inside.
// ---------------------------------------------------------------------------

function n(v: number): string {
  return String(Math.round(v * 10) / 10);
}

export function arenaMapSvg(arena: ArenaDef): string {
  const hs = Math.max(20, arena.halfSize);
  const t = arena.theme;
  const floor = paint(t.roadColor, '#36435a');
  const floorAlt = paint(t.roadAltColor, '#435068');
  const line = paint(t.curbA, '#ffd60a');
  const line2 = paint(t.curbB, '#38b6ff');
  const ink = hs * 0.035;
  const pid = `kk-arena-${arena.id.replace(/[^a-z0-9-]/gi, '')}`;
  const m = hs + ink * 3;

  // Floor: the playable square, with a motif for the gravity-manifold shape.
  let motif = '';
  if (arena.manifoldShape === 'sphere') {
    motif =
      `<circle r="${n(hs * 0.82)}" fill="none" stroke="${line2}" stroke-width="${n(ink * 0.6)}" stroke-opacity=".7"/>` +
      `<circle r="${n(hs * 0.52)}" fill="none" stroke="${line2}" stroke-width="${n(ink * 0.6)}" stroke-opacity=".55"/>` +
      `<ellipse rx="${n(hs * 0.82)}" ry="${n(hs * 0.3)}" fill="none" stroke="${line}" stroke-width="${n(ink * 0.5)}" stroke-opacity=".55"/>`;
  } else if (arena.manifoldShape === 'cube') {
    const a = hs * 0.62;
    motif =
      `<path d="M${n(-a)} ${n(-a)}L0 ${n(-hs * 0.86)}L${n(a)} ${n(-a)}L${n(a)} ${n(a)}L0 ${n(hs * 0.86)}L${n(-a)} ${n(a)}Z" fill="none" stroke="${line2}" stroke-width="${n(ink * 0.6)}" stroke-opacity=".7"/>` +
      `<path d="M${n(-a)} ${n(-a)}L0 0L${n(a)} ${n(-a)}M0 0V${n(hs * 0.86)}" fill="none" stroke="${line2}" stroke-width="${n(ink * 0.5)}" stroke-opacity=".55"/>`;
  } else if (arena.manifoldShape === 'donut') {
    motif =
      `<circle r="${n(hs * 0.78)}" fill="none" stroke="${line2}" stroke-width="${n(hs * 0.16)}" stroke-opacity=".28"/>` +
      `<circle r="${n(hs * 0.3)}" fill="#000" fill-opacity=".45" stroke="${line}" stroke-width="${n(ink * 0.6)}"/>`;
  } else {
    motif =
      `<path d="M${n(-hs)} 0H${n(hs)}M0 ${n(-hs)}V${n(hs)}" stroke="${floorAlt}" stroke-width="${n(ink * 1.2)}"/>` +
      `<circle r="${n(hs * 0.34)}" fill="none" stroke="${floorAlt}" stroke-width="${n(ink * 1.2)}"/>`;
  }

  let solids = '';
  let pads = '';
  for (const ob of arena.obstacles) {
    const x = -(ob.x + ob.hw);
    const y = -(ob.z + ob.hd);
    const w = Math.max(ob.hw * 2, ink * 1.6);
    const h = Math.max(ob.hd * 2, ink * 1.6);
    const color = paint(ob.color, '#9aa7c2');
    if (ob.isBoost) {
      pads += `<rect class="kk-am-boost" x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(ink)}" fill="${color}" stroke="${INK}" stroke-width="${n(ink * 0.8)}"/>`;
    } else if (ob.isRamp) {
      solids += `<rect class="kk-am-ramp" x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="url(#${pid}-ramp)" stroke="${INK}" stroke-width="${n(ink * 0.8)}"/>`;
    } else {
      solids += `<rect class="kk-am-wall" x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${color}" stroke="${INK}" stroke-width="${n(ink)}"/>`;
    }
  }

  const box = hs * 0.075;
  let items = '';
  for (const p of arena.itemPadCoords) {
    items +=
      `<rect class="kk-am-item" x="${n(-p.x - box)}" y="${n(-p.z - box)}" width="${n(box * 2)}" height="${n(box * 2)}" rx="${n(box * 0.35)}" ` +
      `transform="rotate(45 ${n(-p.x)} ${n(-p.z)})" fill="#fff" stroke="${INK}" stroke-width="${n(ink * 0.8)}"/>` +
      `<circle cx="${n(-p.x)}" cy="${n(-p.z)}" r="${n(box * 0.45)}" fill="${line}"/>`;
  }

  return (
    `<svg class="kk-arena-map" viewBox="${n(-m)} ${n(-m)} ${n(m * 2)} ${n(m * 2)}" aria-hidden="true" focusable="false">` +
    `<defs><pattern id="${pid}-ramp" width="${n(hs * 0.09)}" height="${n(hs * 0.09)}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
    `<rect width="${n(hs * 0.09)}" height="${n(hs * 0.09)}" fill="#2fd1ff"/><rect width="${n(hs * 0.045)}" height="${n(hs * 0.09)}" fill="#ffffff"/>` +
    `</pattern></defs>` +
    `<rect x="${n(-hs)}" y="${n(-hs)}" width="${n(hs * 2)}" height="${n(hs * 2)}" rx="${n(hs * 0.08)}" fill="${floor}"/>` +
    motif +
    pads +
    solids +
    items +
    `<rect x="${n(-hs)}" y="${n(-hs)}" width="${n(hs * 2)}" height="${n(hs * 2)}" rx="${n(hs * 0.08)}" fill="none" stroke="${INK}" stroke-width="${n(ink * 2)}"/>` +
    `<rect x="${n(-hs + ink * 1.6)}" y="${n(-hs + ink * 1.6)}" width="${n(hs * 2 - ink * 3.2)}" height="${n(hs * 2 - ink * 3.2)}" rx="${n(hs * 0.06)}" fill="none" stroke="${line}" stroke-width="${n(ink * 0.7)}"/>` +
    `</svg>`
  );
}
