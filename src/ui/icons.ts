import type { ArenaDef, CupDef } from '../contracts/index.js';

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

// ---------------------------------------------------------------------------
// Grand Prix cup trophies. One shared silhouette, one emblem per cup, painted
// in the cup's own badge / accent colours with a constant ink outline.
// ---------------------------------------------------------------------------

const INK = '#000';
const HEX = /^#[0-9a-f]{3,8}$/i;

/** Authored data colours only; anything unexpected falls back to a safe ink tone. */
function paint(color: string | undefined, fallback: string): string {
  return color && HEX.test(color) ? color : fallback;
}

/** Emblems sit on the trophy bowl, centred near (32, 22) of a 64-unit canvas. */
const CUP_EMBLEMS: Record<string, (accent: string) => string> = {
  meloon: (a) =>
    `<circle cx="32" cy="22" r="9" fill="${a}"/>` +
    `<path d="M26 16C29 20 29 25 27 29M32 13V31M38 16C35 20 35 25 37 29" fill="none" stroke="${INK}" stroke-width="1.8"/>` +
    `<circle cx="32" cy="22" r="9" fill="none" stroke="${INK}" stroke-width="2.4"/>`,
  pangapple: (a) =>
    `<path d="M27 13L30 17L32 11L34 17L37 13L36 19H28Z" fill="#3ddc6b" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>` +
    `<ellipse cx="32" cy="25" rx="7" ry="8" fill="${a}" stroke="${INK}" stroke-width="2.4"/>` +
    `<path d="M27 22L37 29M27 28L37 21" stroke="${INK}" stroke-width="1.6"/>`,
  gelato: (a) =>
    `<path d="M26 22H38L32 34Z" fill="#f0b25a" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/>` +
    `<path d="M28 25L35 28M29 29L34 24" stroke="${INK}" stroke-width="1.4"/>` +
    `<circle cx="32" cy="17" r="7" fill="${a}" stroke="${INK}" stroke-width="2.4"/>` +
    `<circle cx="29.5" cy="15" r="1.8" fill="#fff"/>`,
  loconut: (a) =>
    `<circle cx="32" cy="22" r="9" fill="#8a4a1f" stroke="${INK}" stroke-width="2.4"/>` +
    `<circle cx="29" cy="20" r="2" fill="${a}" stroke="${INK}" stroke-width="1.4"/>` +
    `<circle cx="35" cy="20" r="2" fill="${a}" stroke="${INK}" stroke-width="1.4"/>` +
    `<circle cx="32" cy="26" r="2" fill="${a}" stroke="${INK}" stroke-width="1.4"/>`,
  square: (a) =>
    `<rect x="24" y="14" width="16" height="16" rx="2" fill="${a}" stroke="${INK}" stroke-width="2.6"/>` +
    `<path d="M27 17H33" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>`,
  circle: (a) =>
    `<circle cx="32" cy="22" r="9" fill="${a}" stroke="${INK}" stroke-width="2.6"/>` +
    `<path d="M27 19A6 6 0 0 1 31 16" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>`,
  triangle: (a) =>
    `<path d="M32 12L42 31H22Z" fill="${a}" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"/>` +
    `<path d="M31 17L28 23" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>`,
  diamond: (a) =>
    `<path d="M32 11L42 22L32 33L22 22Z" fill="${a}" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"/>` +
    `<path d="M27 21L31 16" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>`,
  knight: (a) =>
    `<path d="M24 13H40V22C40 28 36 32 32 34C28 32 24 28 24 22Z" fill="${a}" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"/>` +
    `<path d="M32 16V30M27 21H37" stroke="${INK}" stroke-width="2.6"/>`,
  emerald: (a) =>
    `<path d="M27 13H37L41 17V27L37 31H27L23 27V17Z" fill="${a}" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"/>` +
    `<path d="M28 17H36V27H28Z" fill="none" stroke="${INK}" stroke-width="1.4"/>` +
    `<path d="M29 19H32" stroke="#fff" stroke-width="2" stroke-linecap="round"/>`,
  ruby: (a) =>
    `<path d="M26 14H38L42 20L32 33L22 20Z" fill="${a}" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"/>` +
    `<path d="M22 20H42M29 14L27 20L32 33L37 20L35 14" fill="none" stroke="${INK}" stroke-width="1.4"/>` +
    `<path d="M27 17L28.5 15.5" stroke="#fff" stroke-width="2" stroke-linecap="round"/>`,
  sapphire: (a) =>
    `<path d="M32 11C38 17 41 21 41 25A9 9 0 0 1 23 25C23 21 26 17 32 11Z" fill="${a}" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"/>` +
    `<path d="M28 23A4 4 0 0 0 31 28" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>`,
};

/** The emblem key for a cup id such as `cup-vr-meloon` (last segment). */
export function cupEmblemKey(cupId: string): string {
  const key = cupId.slice(cupId.lastIndexOf('-') + 1);
  return key in CUP_EMBLEMS ? key : 'circle';
}

/** Every cup in the game has its own authored emblem. */
export function hasCupEmblem(cupId: string): boolean {
  return cupId.slice(cupId.lastIndexOf('-') + 1) in CUP_EMBLEMS;
}

/**
 * A crisp inked trophy for one Grand Prix cup: badge-coloured bowl with a
 * glossy highlight, handles, stem and plinth, and the cup's emblem on the bowl.
 */
export function cupEmblem(cup: Pick<CupDef, 'id' | 'badgeColor' | 'accentColor'>): string {
  const key = cupEmblemKey(cup.id);
  const body = paint(cup.badgeColor, '#ffd60a');
  const accent = paint(cup.accentColor, '#ffffff');
  const gid = `kk-cup-${key}`;
  return (
    `<svg class="kk-cup-emblem" viewBox="0 0 64 64" aria-hidden="true" focusable="false">` +
    `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="#fff"/><stop offset=".28" stop-color="${body}"/><stop offset="1" stop-color="${body}"/>` +
    `</linearGradient></defs>` +
    // Handles
    `<path d="M15 12H7V18C7 24 11 28 17 29" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round"/>` +
    `<path d="M49 12H57V18C57 24 53 28 47 29" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round"/>` +
    `<path d="M15 12H7V18C7 24 11 28 17 29" fill="none" stroke="${body}" stroke-width="3" stroke-linecap="round"/>` +
    `<path d="M49 12H57V18C57 24 53 28 47 29" fill="none" stroke="${body}" stroke-width="3" stroke-linecap="round"/>` +
    // Bowl, stem, plinth
    `<path d="M13 6H51V20C51 33 43 41 32 41C21 41 13 33 13 20Z" fill="url(#${gid})" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>` +
    `<path d="M27 41H37V48H27Z" fill="${body}" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>` +
    `<path d="M19 48H45L47 56H17Z" fill="${body}" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>` +
    `<path d="M14 56H50V61H14Z" fill="${INK}"/>` +
    `<path d="M18 9V19C18 26 21 31 25 34" fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="2.6" stroke-linecap="round"/>` +
    CUP_EMBLEMS[key](accent) +
    `</svg>`
  );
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
