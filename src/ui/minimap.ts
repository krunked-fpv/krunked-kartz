// ============================================================================
// KRUNKED KARTZ — 2D CANVAS MINIMAP RENDERER
// Traces CompiledTrack spline (respecting mirror) or ArenaDef bounds/obstacles,
// rendering pulsing human radar halos, boost/golden rings, checkered start/finish,
// danger beacons for Battle Relic & Mission Boss, and directional player chevrons.
// ============================================================================

import type {
  ArenaDef,
  CharacterDef,
  SimState,
} from '../contracts/index.js';
import type { CompiledTrack } from '../contracts/splineMath.js';

interface MapTransform {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  scale: number;
  offsetX: number;
  offsetY: number;
}

interface StartLineGeom {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  cx: number;
  cy: number;
  angle: number;
  length: number;
}

const HUMAN_COLORS = ['#ffd43b', '#00e5ff', '#38ff7a', '#ff2bd6'] as const;
const HUMAN_GLOW_RGBA = [
  '255, 212, 59',
  '0, 229, 255',
  '56, 255, 122',
  '255, 43, 214',
] as const;

export class MinimapRenderer {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly size = 220;
  private readonly pad = 20;
  /** Backing-store oversampling: the box is shown at up to ~260 CSS px on 1080p+. */
  private readonly resolution = 1.5;

  private compiledTrack: CompiledTrack | null = null;
  private arena: ArenaDef | null = null;
  private trackPoints: Array<{ x: number; y: number }> = [];
  private startLine: StartLineGeom | null = null;
  private transform: MapTransform = {
    minX: -100,
    maxX: 100,
    minZ: -100,
    maxZ: 100,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
  };

  // Scratch coordinate object to avoid per-frame allocations
  private readonly tmpPt = { x: 0, y: 0 };

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'kk-minimap-canvas';
    this.canvas.width = Math.round(this.size * this.resolution);
    this.canvas.height = Math.round(this.size * this.resolution);
    this.ctx = this.canvas.getContext('2d');
  }

  setTrack(compiled: CompiledTrack | null): void {
    this.compiledTrack = compiled;
    this.arena = null;
    this.trackPoints = [];
    this.startLine = null;
    if (!compiled || compiled.samples.length === 0) return;

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < compiled.samples.length; i++) {
      const s = compiled.samples[i];
      if (s.x < minX) minX = s.x;
      if (s.x > maxX) maxX = s.x;
      if (s.z < minZ) minZ = s.z;
      if (s.z > maxZ) maxZ = s.z;
    }

    this.computeTransform(minX, maxX, minZ, maxZ);

    const step = Math.max(1, Math.floor(compiled.samples.length / 128));
    for (let i = 0; i < compiled.samples.length; i += step) {
      const s = compiled.samples[i];
      this.worldToCanvasInto(s.x, s.z, this.tmpPt);
      this.trackPoints.push({ x: this.tmpPt.x, y: this.tmpPt.y });
    }

    const s0 = compiled.samples[0];
    const hw = Math.max(8, s0.halfWidth * 1.25);
    const pL = this.worldToCanvas(s0.x - s0.rx * hw, s0.z - s0.rz * hw);
    const pR = this.worldToCanvas(s0.x + s0.rx * hw, s0.z + s0.rz * hw);
    const dx = pR.x - pL.x;
    const dy = pR.y - pL.y;
    const rawLen = Math.hypot(dx, dy);
    const length = Math.max(14, rawLen);
    const angle = Math.atan2(dy, dx);
    this.startLine = {
      x1: pL.x,
      y1: pL.y,
      x2: pR.x,
      y2: pR.y,
      cx: (pL.x + pR.x) * 0.5,
      cy: (pL.y + pR.y) * 0.5,
      angle,
      length,
    };
  }

  setArena(arena: ArenaDef | null): void {
    this.arena = arena;
    this.compiledTrack = null;
    this.trackPoints = [];
    this.startLine = null;
    if (!arena) return;

    const hs = Math.max(20, arena.halfSize);
    this.computeTransform(-hs, hs, -hs, hs);
  }

  render(
    state: SimState,
    characters: Record<string, CharacterDef>,
    focusHumanIndex = 0
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const w = this.size;
    const h = this.size;
    ctx.setTransform(this.resolution, 0, 0, this.resolution, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const tick = state.tick;
    const pulse = 0.5 + 0.5 * Math.sin(tick * 0.14);
    const fastPulse = 0.5 + 0.5 * Math.sin(tick * 0.28);
    const ping = (tick % 48) / 48;
    const dangerPing = (tick % 36) / 36;

    // Subtle radar grid
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 1;
    for (let g = 44; g < w; g += 44) {
      ctx.beginPath();
      ctx.moveTo(g, 0);
      ctx.lineTo(g, h);
      ctx.moveTo(0, g);
      ctx.lineTo(w, g);
      ctx.stroke();
    }

    if (this.compiledTrack && this.trackPoints.length > 2) {
      this.drawTrack(ctx);
    } else if (this.arena) {
      this.drawArena(ctx, this.arena);
    }

    // Active Relic beacon with pulsing danger/treasure ring
    for (let i = 0; i < state.pickups.length; i++) {
      const pk = state.pickups[i];
      if (!pk.active) continue;
      if (pk.kind === 'relic') {
        this.worldToCanvasInto(pk.x, pk.z, this.tmpPt);
        const rx = this.tmpPt.x;
        const ry = this.tmpPt.y;

        // Expanding golden radar wave
        ctx.save();
        ctx.strokeStyle = `rgba(255, 212, 59, ${(1 - dangerPing) * 0.85})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(rx, ry, 7 + dangerPing * 14, 0, Math.PI * 2);
        ctx.stroke();

        // Warm pulsing core glow
        ctx.fillStyle = `rgba(255, 196, 36, ${0.22 + pulse * 0.24})`;
        ctx.beginPath();
        ctx.arc(rx, ry, 9 + pulse * 3, 0, Math.PI * 2);
        ctx.fill();

        // Crisp golden relic diamond
        ctx.translate(rx, ry);
        ctx.rotate(Math.PI / 4 + Math.sin(tick * 0.08) * 0.14);
        ctx.fillStyle = '#ffd43b';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.fillRect(-5, -5, 10, 10);
        ctx.strokeRect(-5, -5, 10, 10);
        ctx.restore();
      }
    }

    // Mission Boss marker with pulsing crimson danger ring & target ticks
    if (state.bossMaxHp > 0 && state.bossHp > 0) {
      this.worldToCanvasInto(state.bossX, state.bossZ, this.tmpPt);
      const bx = this.tmpPt.x;
      const by = this.tmpPt.y;

      ctx.save();
      // Expanding danger wave
      ctx.strokeStyle = `rgba(255, 59, 92, ${(1 - dangerPing) * 0.9})`;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(bx, by, 8 + dangerPing * 15, 0, Math.PI * 2);
      ctx.stroke();

      // Inner pulsing crimson halo
      ctx.fillStyle = `rgba(255, 40, 82, ${0.24 + fastPulse * 0.28})`;
      ctx.beginPath();
      ctx.arc(bx, by, 10 + fastPulse * 3, 0, Math.PI * 2);
      ctx.fill();

      // Rotating danger reticle ticks
      ctx.translate(bx, by);
      ctx.rotate(tick * 0.05);
      ctx.strokeStyle = '#ffd43b';
      ctx.lineWidth = 1.6;
      const rIn = 8.5;
      const rOut = 12.5;
      ctx.beginPath();
      ctx.moveTo(rIn, 0); ctx.lineTo(rOut, 0);
      ctx.moveTo(-rIn, 0); ctx.lineTo(-rOut, 0);
      ctx.moveTo(0, rIn); ctx.lineTo(0, rOut);
      ctx.moveTo(0, -rIn); ctx.lineTo(0, -rOut);
      ctx.stroke();

      // Boss core
      ctx.fillStyle = '#ff3b5c';
      ctx.strokeStyle = '#ffd43b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Draw CPU karts first so human chevrons stay cleanly on top
    for (let i = 0; i < state.karts.length; i++) {
      const k = state.karts[i];
      if (!k.alive || k.isHuman) continue;
      this.worldToCanvasInto(k.x, k.z, this.tmpPt);
      const px = this.tmpPt.x;
      const py = this.tmpPt.y;

      // Boost, Golden, or Relic highlight ring around active CPU karts
      if (k.goldenTimer > 0) {
        ctx.strokeStyle = `rgba(255, 224, 64, ${0.65 + fastPulse * 0.35})`;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(px, py, 7.6 + fastPulse * 2.2, 0, Math.PI * 2);
        ctx.stroke();
      } else if (k.boostTimer > 0 || k.slipstreamActive) {
        ctx.strokeStyle =
          k.boostTier >= 3
            ? '#ffd43b'
            : k.boostTier === 2
              ? '#38ff7a'
              : '#00e5ff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(px, py, 7.2 + pulse * 1.4, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (k.hasRelic) {
        ctx.strokeStyle = `rgba(255, 212, 59, ${0.65 + pulse * 0.35})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(px, py, 9.5 + pulse * 2.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      const col = characters[k.characterId]?.palette.primary ?? '#7ea0d6';
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.arc(px, py, 7.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(px, py, 5.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(px, py, 4.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // Ghost kart marker in Time Trial
    if (state.ghostPlayback && state.ghostPlayback.active) {
      this.worldToCanvasInto(state.ghostPlayback.x, state.ghostPlayback.z, this.tmpPt);
      const gx = this.tmpPt.x;
      const gy = this.tmpPt.y;
      ctx.strokeStyle = `rgba(0, 229, 255, ${0.35 + pulse * 0.35})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(gx, gy, 6.8 + pulse * 1.5, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(0, 229, 255, 0.78)';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(gx, gy, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Draw human kart directional chevrons + radar glow halos & boost rings
    for (let i = 0; i < state.karts.length; i++) {
      const k = state.karts[i];
      if (!k.alive || !k.isHuman) continue;
      this.worldToCanvasInto(k.x, k.z, this.tmpPt);
      const hx = this.tmpPt.x;
      const hy = this.tmpPt.y;
      const isFocus = k.humanIndex === focusHumanIndex;
      const colorIdx = Math.max(0, k.humanIndex) % HUMAN_COLORS.length;
      const fill = HUMAN_COLORS[colorIdx];
      const glowRgb = HUMAN_GLOW_RGBA[colorIdx];

      // Pulsing radar glow halo + expanding ping ring behind focused player chevron
      if (isFocus) {
        const haloR = 13 + pulse * 4.5;
        const grad = ctx.createRadialGradient(hx, hy, 2, hx, hy, haloR);
        grad.addColorStop(0, `rgba(${glowRgb}, ${0.42 + pulse * 0.22})`);
        grad.addColorStop(0.6, `rgba(${glowRgb}, ${0.14 + pulse * 0.1})`);
        grad.addColorStop(1, `rgba(${glowRgb}, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(hx, hy, haloR, 0, Math.PI * 2);
        ctx.fill();

        // Crisp expanding radar ping wave
        ctx.strokeStyle = `rgba(${glowRgb}, ${(1 - ping) * 0.72})`;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(hx, hy, 8 + ping * 13, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Bright gold/cyan speed-boost or golden overdrive ring around human kart
      if (k.goldenTimer > 0) {
        ctx.strokeStyle = `rgba(255, 236, 92, ${0.75 + fastPulse * 0.25})`;
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.arc(hx, hy, 11.2 + fastPulse * 2.5, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = `rgba(255, 140, 36, ${0.5 + fastPulse * 0.35})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(hx, hy, 14.5 + fastPulse * 2.5, 0, Math.PI * 2);
        ctx.stroke();
      } else if (k.boostTimer > 0 || k.slipstreamActive) {
        const boostCol =
          k.boostTier >= 3
            ? '#ffd43b'
            : k.boostTier === 2
              ? '#38ff7a'
              : '#00e5ff';
        ctx.strokeStyle = boostCol;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(hx, hy, 10.6 + pulse * 2.2, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (k.hasRelic) {
        ctx.strokeStyle = `rgba(255, 212, 59, ${0.7 + pulse * 0.3})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(hx, hy, 13.5 + pulse * 2.4, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Matching worldToCanvas where +Z is UP and -X is RIGHT:
      // fwd = (sin(yaw), cos(yaw)) -> canvas dir = (-sin(yaw), -cos(yaw))
      const angle = Math.atan2(-Math.cos(k.yaw), -Math.sin(k.yaw));

      ctx.save();
      ctx.translate(hx, hy);
      ctx.rotate(angle);
      ctx.beginPath();
      const r = isFocus ? 13 : 10;
      ctx.moveTo(r, 0);
      ctx.lineTo(-r * 0.75, -r * 0.7);
      ctx.lineTo(-r * 0.35, 0);
      ctx.lineTo(-r * 0.75, r * 0.7);
      ctx.closePath();
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.fillStyle = fill;
      ctx.fill();

      // Subtle inner highlight glint on focused player chevron
      if (isFocus) {
        ctx.beginPath();
        ctx.moveTo(r * 0.62, 0);
        ctx.lineTo(-r * 0.32, -r * 0.28);
        ctx.lineTo(-r * 0.12, 0);
        ctx.lineTo(-r * 0.32, r * 0.28);
        ctx.closePath();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.fill();
      }
      ctx.restore();

      // Player tag above the chevron so "you" is unmistakable even in a pack.
      const tag = `P${k.humanIndex + 1}`;
      const ty = Math.max(10, hy - 17);
      ctx.save();
      ctx.font = 'italic 900 11px "Kartz Circuit", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 4;
      ctx.strokeText(tag, hx, ty);
      ctx.fillStyle = fill;
      ctx.fillText(tag, hx, ty);
      ctx.restore();
    }
  }

  private computeTransform(minX: number, maxX: number, minZ: number, maxZ: number): void {
    const spanX = Math.max(10, maxX - minX);
    const spanZ = Math.max(10, maxZ - minZ);
    const usable = this.size - this.pad * 2;
    const scale = usable / Math.max(spanX, spanZ);
    const drawW = spanX * scale;
    const drawH = spanZ * scale;
    this.transform = {
      minX,
      maxX,
      minZ,
      maxZ,
      scale,
      offsetX: this.pad + (usable - drawW) * 0.5,
      offsetY: this.pad + (usable - drawH) * 0.5,
    };
  }

  private worldToCanvas(x: number, z: number): { x: number; y: number } {
    const t = this.transform;
    return {
      x: t.offsetX + (t.maxX - x) * t.scale,
      y: t.offsetY + (t.maxZ - z) * t.scale,
    };
  }

  private worldToCanvasInto(x: number, z: number, out: { x: number; y: number }): void {
    const t = this.transform;
    out.x = t.offsetX + (t.maxX - x) * t.scale;
    out.y = t.offsetY + (t.maxZ - z) * t.scale;
  }

  private drawTrack(ctx: CanvasRenderingContext2D): void {
    const pts = this.trackPoints;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Dark outer road halo
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.closePath();
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 17;
    ctx.stroke();

    // Inner track ribbon
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 10.5;
    ctx.stroke();

    // Center accent groove
    ctx.strokeStyle = 'rgba(31, 86, 224, 0.55)';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Crisp 2-row checkered Start/Finish marker framed in gold
    if (this.startLine) {
      const sl = this.startLine;
      const barLen = Math.min(20, Math.max(14, sl.length));
      const barThick = 6;
      const cols = 6;
      const rows = 2;
      const cellW = barLen / cols;
      const cellH = barThick / rows;

      ctx.save();
      ctx.translate(sl.cx, sl.cy);
      ctx.rotate(sl.angle);

      // Gold frame backing
      ctx.fillStyle = '#060914';
      ctx.fillRect(-barLen * 0.5 - 1.5, -barThick * 0.5 - 1.5, barLen + 3, barThick + 3);

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? '#ffffff' : '#0a0f22';
          ctx.fillRect(
            -barLen * 0.5 + c * cellW,
            -barThick * 0.5 + r * cellH,
            cellW + 0.25,
            cellH + 0.25
          );
        }
      }

      ctx.strokeStyle = '#ffd43b';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(-barLen * 0.5 - 0.8, -barThick * 0.5 - 0.8, barLen + 1.6, barThick + 1.6);
      ctx.restore();
    }
  }

  private drawArena(ctx: CanvasRenderingContext2D, arena: ArenaDef): void {
    const hs = arena.halfSize;
    const tl = this.worldToCanvas(hs, hs);
    const br = this.worldToCanvas(-hs, -hs);
    const rw = br.x - tl.x;
    const rh = br.y - tl.y;

    ctx.fillStyle = 'rgba(26, 38, 68, 0.74)';
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.8)';
    ctx.lineWidth = 2.5;
    ctx.fillRect(tl.x, tl.y, rw, rh);
    ctx.strokeRect(tl.x, tl.y, rw, rh);

    // Subtle inner arena accent border
    ctx.strokeStyle = 'rgba(255, 212, 59, 0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(tl.x + 4, tl.y + 4, Math.max(0, rw - 8), Math.max(0, rh - 8));

    // Obstacles
    for (let i = 0; i < arena.obstacles.length; i++) {
      const ob = arena.obstacles[i];
      const p1 = this.worldToCanvas(ob.x + ob.hw, ob.z + ob.hd);
      const p2 = this.worldToCanvas(ob.x - ob.hw, ob.z - ob.hd);
      ctx.fillStyle = ob.isBoost
        ? 'rgba(255, 212, 59, 0.82)'
        : ob.isRamp
          ? 'rgba(0, 229, 255, 0.72)'
          : 'rgba(130, 150, 190, 0.68)';
      ctx.fillRect(p1.x, p1.y, Math.max(2, p2.x - p1.x), Math.max(2, p2.y - p1.y));
    }
  }
}
