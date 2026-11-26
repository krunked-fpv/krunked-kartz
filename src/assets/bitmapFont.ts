// ============================================================================
// KRUNKED KARTZ — CRISP BITMAP PIXEL FONT & ARCADE BANNER RENDERER
// Zero external dependencies; renders razor-sharp outlined pixel text onto
// HTMLCanvasElement surfaces for gantry signs, billboards, item boxes & HUD.
// ============================================================================

export interface OutlinedTextOptions {
  scale?: number;
  fill?: string;
  fillBottom?: string;
  outline?: string;
  outlineWidth?: number;
  shadow?: string;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
  align?: 'left' | 'center' | 'right';
  baseline?: 'top' | 'middle' | 'bottom';
  letterSpacing?: number;
}

const GLYPH_WIDTH = 5;
const GLYPH_HEIGHT = 7;

// Compact 5x7 crisp arcade bitmap font (each string has 7 rows of 5 pixels)
const GLYPHS: Record<string, readonly string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
  '?': ['01110', '10001', '00010', '00100', '00100', '00000', '00100'],
  ':': ['00000', '00100', '00100', '00000', '00100', '00100', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ',': ['00000', '00000', '00000', '00000', '00100', '00100', '01000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '%': ['11001', '11010', '00010', '00100', '01000', '01011', '10011'],
  '#': ['01010', '11111', '01010', '01010', '01010', '11111', '01010'],
  '&': ['01100', '10010', '10100', '01000', '10101', '10010', '01101'],
  "'": ['00100', '00100', '01000', '00000', '00000', '00000', '00000'],
  '(': ['00010', '00100', '01000', '01000', '01000', '00100', '00010'],
  ')': ['01000', '00100', '00010', '00010', '00010', '00100', '01000'],
  '_': ['00000', '00000', '00000', '00000', '00000', '00000', '11111'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

export function measurePixelText(
  text: string,
  scale = 2,
  letterSpacing = 1
): { width: number; height: number } {
  const s = Math.max(1, Math.round(scale));
  const len = text.length;
  if (len === 0) {
    return { width: 0, height: GLYPH_HEIGHT * s };
  }
  const width = (len * GLYPH_WIDTH + (len - 1) * letterSpacing) * s;
  return { width, height: GLYPH_HEIGHT * s };
}

function drawGlyphPass(
  ctx: CanvasRenderingContext2D,
  upper: string,
  startX: number,
  startY: number,
  scale: number,
  stepX: number,
  offsetX: number,
  offsetY: number,
  rowFilter?: (row: number) => boolean
): void {
  for (let i = 0; i < upper.length; i++) {
    const glyph = GLYPHS[upper[i]] ?? GLYPHS[' '];
    const gx = startX + i * stepX + offsetX;
    for (let row = 0; row < GLYPH_HEIGHT; row++) {
      if (rowFilter && !rowFilter(row)) continue;
      const line = glyph[row];
      for (let col = 0; col < GLYPH_WIDTH; col++) {
        if (line[col] === '1') {
          ctx.fillRect(gx + col * scale, startY + row * scale + offsetY, scale, scale);
        }
      }
    }
  }
}

/**
 * Renders razor-sharp outlined arcade pixel text onto a 2D canvas context.
 * Supports optional two-tone vertical arcade fill (`fill` top half, `fillBottom` bottom half),
 * crisp pixel outline, and drop shadow.
 */
export function drawOutlinedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  opts: OutlinedTextOptions = {}
): void {
  const upper = text.toUpperCase();
  const scale = Math.max(1, Math.round(opts.scale ?? 2));
  const letterSpacing = opts.letterSpacing ?? 1;
  const fill = opts.fill ?? '#ffffff';
  const fillBottom = opts.fillBottom;
  const outline = opts.outline ?? '#0b0c14';
  const outlineWidth = Math.max(0, Math.round(opts.outlineWidth ?? Math.max(1, Math.floor(scale * 0.65))));
  const align = opts.align ?? 'left';
  const baseline = opts.baseline ?? 'top';

  const { width, height } = measurePixelText(upper, scale, letterSpacing);

  let startX = Math.round(x);
  if (align === 'center') startX = Math.round(x - width / 2);
  else if (align === 'right') startX = Math.round(x - width);

  let startY = Math.round(y);
  if (baseline === 'middle') startY = Math.round(y - height / 2);
  else if (baseline === 'bottom') startY = Math.round(y - height);

  const stepX = (GLYPH_WIDTH + letterSpacing) * scale;

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // 1. Optional hard pixel drop shadow
  if (opts.shadow) {
    ctx.fillStyle = opts.shadow;
    const sx = Math.round(opts.shadowOffsetX ?? scale);
    const sy = Math.round(opts.shadowOffsetY ?? scale);
    drawGlyphPass(ctx, upper, startX, startY, scale, stepX, sx, sy);
  }

  // 2. Crisp 8-direction pixel outline
  if (outlineWidth > 0 && outline) {
    ctx.fillStyle = outline;
    const offsets: Array<[number, number]> = [
      [-outlineWidth, 0],
      [outlineWidth, 0],
      [0, -outlineWidth],
      [0, outlineWidth],
      [-outlineWidth, -outlineWidth],
      [outlineWidth, -outlineWidth],
      [-outlineWidth, outlineWidth],
      [outlineWidth, outlineWidth],
    ];
    for (const [ox, oy] of offsets) {
      drawGlyphPass(ctx, upper, startX, startY, scale, stepX, ox, oy);
    }
  }

  // 3. Main fill (optional crisp two-tone arcade split!)
  if (fillBottom) {
    ctx.fillStyle = fill;
    drawGlyphPass(ctx, upper, startX, startY, scale, stepX, 0, 0, (r) => r < 4);
    ctx.fillStyle = fillBottom;
    drawGlyphPass(ctx, upper, startX, startY, scale, stepX, 0, 0, (r) => r >= 4);
  } else {
    ctx.fillStyle = fill;
    drawGlyphPass(ctx, upper, startX, startY, scale, stepX, 0, 0);
  }

  ctx.restore();
}

/**
 * Helper to create a crisp pixelated canvas sign/banner for track gantries and billboards.
 */
export function createPixelBannerCanvas(
  primaryText: string,
  secondaryText: string,
  width = 256,
  height = 64,
  colors: {
    bgTop?: string;
    bgBottom?: string;
    border?: string;
    accent?: string;
    textTop?: string;
    textBottom?: string;
  } = {}
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.imageSmoothingEnabled = false;

  const bgTop = colors.bgTop ?? '#1a1c34';
  const bgBottom = colors.bgBottom ?? '#0d0f20';
  const border = colors.border ?? '#ffd54a';
  const accent = colors.accent ?? '#ff4d6d';

  // Background horizontal bands
  ctx.fillStyle = bgTop;
  ctx.fillRect(0, 0, width, Math.floor(height * 0.52));
  ctx.fillStyle = bgBottom;
  ctx.fillRect(0, Math.floor(height * 0.52), width, Math.ceil(height * 0.48));

  // Checkered racing endcaps on left & right
  const checkSize = 8;
  for (let cy = 4; cy < height - 4; cy += checkSize) {
    for (let cx = 0; cx < 2; cx++) {
      const dark = ((Math.floor(cy / checkSize) + cx) & 1) === 0;
      ctx.fillStyle = dark ? '#11131e' : '#f8f9ff';
      ctx.fillRect(4 + cx * checkSize, cy, checkSize, checkSize);
      ctx.fillRect(width - 4 - (cx + 1) * checkSize, cy, checkSize, checkSize);
    }
  }

  // Crisp double pixel border
  ctx.fillStyle = border;
  ctx.fillRect(0, 0, width, 3);
  ctx.fillRect(0, height - 3, width, 3);
  ctx.fillRect(0, 0, 3, height);
  ctx.fillRect(width - 3, 0, 3, height);

  ctx.fillStyle = accent;
  ctx.fillRect(3, 3, width - 6, 2);
  ctx.fillRect(3, height - 5, width - 6, 2);

  // Main banner title
  const maxMainWidth = width - 48;
  let mainScale = 3;
  while (mainScale > 1 && measurePixelText(primaryText, mainScale, 1).width > maxMainWidth) {
    mainScale--;
  }

  const mainY = secondaryText ? Math.floor(height * 0.34) : Math.floor(height * 0.5);
  drawOutlinedText(ctx, primaryText, width / 2, mainY, {
    scale: mainScale,
    fill: colors.textTop ?? '#fff6a8',
    fillBottom: colors.textBottom ?? '#ffae2b',
    outline: '#090a12',
    outlineWidth: 2,
    shadow: '#2b0d24',
    shadowOffsetX: 2,
    shadowOffsetY: 2,
    align: 'center',
    baseline: 'middle',
  });

  if (secondaryText) {
    let subScale = 2;
    while (subScale > 1 && measurePixelText(secondaryText, subScale, 1).width > maxMainWidth) {
      subScale--;
    }
    drawOutlinedText(ctx, secondaryText, width / 2, Math.floor(height * 0.74), {
      scale: subScale,
      fill: '#ffffff',
      fillBottom: '#b8e8ff',
      outline: '#090a12',
      outlineWidth: 1,
      align: 'center',
      baseline: 'middle',
    });
  }

  return canvas;
}
