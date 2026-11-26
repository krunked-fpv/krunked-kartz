// ============================================================================
// KRUNKED KARTZ — 2D CANVAS MINIMAP RENDERER
// Traces CompiledTrack spline (respecting mirror) or ArenaDef bounds/obstacles,
// rendering color-coded CPU kart dots and directional human kart chevrons.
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

const HUMAN_COLORS = ['#ffd43b', '#00e5ff', '#38ff7a', '#ff2bd6'] as const;

export class MinimapRenderer {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly size = 220;
  private readonly pad = 20;

  private compiledTrack: CompiledTrack | null = null;
  private arena: ArenaDef | null = null;
  private trackPoints: Array<{ x: number; y: number }> = [];
  private startLine: { x1: number; y1: number; x2: number; y2: number } | null = null;
  private transform: MapTransform = {
    minX: -100,
    maxX: 100,
    minZ: -100,
    maxZ: 100,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
  };

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'kk-minimap-canvas';
    this.canvas.width = this.size;
    this.canvas.height = this.size;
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
      this.trackPoints.push(this.worldToCanvas(s.x, s.z));
    }

    const s0 = compiled.samples[0];
    const hw = Math.max(8, s0.halfWidth * 1.15);
    const pL = this.worldToCanvas(s0.x - s0.rx * hw, s0.z - s0.rz * hw);
    const pR = this.worldToCanvas(s0.x + s0.rx * hw, s0.z + s0.rz * hw);
    this.startLine = { x1: pL.x, y1: pL.y, x2: pR.x, y2: pR.y };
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
    ctx.clearRect(0, 0, w, h);

    // Subtle radar grid
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.08)';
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

    // Active Relic or Mission Boss markers
    for (let i = 0; i < state.pickups.length; i++) {
      const pk = state.pickups[i];
      if (!pk.active) continue;
      if (pk.kind === 'relic') {
        const pt = this.worldToCanvas(pk.x, pk.z);
        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = '#ffd43b';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.fillRect(-5, -5, 10, 10);
        ctx.strokeRect(-5, -5, 10, 10);
        ctx.restore();
      }
    }

    if (state.bossMaxHp > 0 && state.bossHp > 0) {
      const pt = this.worldToCanvas(state.bossX, state.bossZ);
      ctx.fillStyle = '#ff3b5c';
      ctx.strokeStyle = '#ffd43b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Draw CPU karts first so human chevrons stay cleanly on top
    for (let i = 0; i < state.karts.length; i++) {
      const k = state.karts[i];
      if (!k.alive || k.isHuman) continue;
      const pt = this.worldToCanvas(k.x, k.z);
      const col = characters[k.characterId]?.palette.primary ?? '#7ea0d6';
      ctx.fillStyle = col;
      ctx.strokeStyle = '#060914';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 4.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Ghost kart marker in Time Trial
    if (state.ghostPlayback && state.ghostPlayback.active) {
      const gp = this.worldToCanvas(state.ghostPlayback.x, state.ghostPlayback.z);
      ctx.fillStyle = 'rgba(0, 229, 255, 0.72)';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(gp.x, gp.y, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Draw human kart directional chevrons
    for (let i = 0; i < state.karts.length; i++) {
      const k = state.karts[i];
      if (!k.alive || !k.isHuman) continue;
      const pt = this.worldToCanvas(k.x, k.z);
      const isFocus = k.humanIndex === focusHumanIndex;
      const fill = HUMAN_COLORS[Math.max(0, k.humanIndex) % HUMAN_COLORS.length];

      // Matching worldToCanvas where +Z is UP and -X is RIGHT:
      // fwd = (sin(yaw), cos(yaw)) -> canvas dir = (-sin(yaw), -cos(yaw))
      const angle = Math.atan2(-Math.cos(k.yaw), -Math.sin(k.yaw));

      ctx.save();
      ctx.translate(pt.x, pt.y);
      ctx.rotate(angle);
      ctx.beginPath();
      const r = isFocus ? 8.5 : 7.0;
      ctx.moveTo(r, 0);
      ctx.lineTo(-r * 0.75, -r * 0.65);
      ctx.lineTo(-r * 0.35, 0);
      ctx.lineTo(-r * 0.75, r * 0.65);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.strokeStyle = '#050814';
      ctx.lineWidth = 2.2;
      ctx.fill();
      ctx.stroke();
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
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.lineWidth = 11;
    ctx.stroke();

    // Inner track ribbon
    ctx.strokeStyle = 'rgba(182, 212, 255, 0.86)';
    ctx.lineWidth = 6.5;
    ctx.stroke();

    // Center accent groove
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.48)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Start/Finish line bar
    if (this.startLine) {
      ctx.strokeStyle = '#ffd43b';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(this.startLine.x1, this.startLine.y1);
      ctx.lineTo(this.startLine.x2, this.startLine.y2);
      ctx.stroke();
    }
  }

  private drawArena(ctx: CanvasRenderingContext2D, arena: ArenaDef): void {
    const hs = arena.halfSize;
    const tl = this.worldToCanvas(hs, hs);
    const br = this.worldToCanvas(-hs, -hs);
    const rw = br.x - tl.x;
    const rh = br.y - tl.y;

    ctx.fillStyle = 'rgba(26, 38, 68, 0.72)';
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.75)';
    ctx.lineWidth = 2.5;
    ctx.fillRect(tl.x, tl.y, rw, rh);
    ctx.strokeRect(tl.x, tl.y, rw, rh);

    // Obstacles
    for (let i = 0; i < arena.obstacles.length; i++) {
      const ob = arena.obstacles[i];
      const p1 = this.worldToCanvas(ob.x + ob.hw, ob.z + ob.hd);
      const p2 = this.worldToCanvas(ob.x - ob.hw, ob.z - ob.hd);
      ctx.fillStyle = ob.isBoost
        ? 'rgba(255, 212, 59, 0.75)'
        : ob.isRamp
          ? 'rgba(0, 229, 255, 0.65)'
          : 'rgba(130, 150, 190, 0.65)';
      ctx.fillRect(p1.x, p1.y, Math.max(2, p2.x - p1.x), Math.max(2, p2.y - p1.y));
    }
  }
}
