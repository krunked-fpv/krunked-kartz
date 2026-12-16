import {
  GEARBOX_CURVE,
  GroundType,
  SLIPSTREAM_CONFIG,
  START_REV_CONFIG,
  type KartState,
  type SimPhase,
} from '../contracts/index.js';

export const MAX_POLYPHONY = 24 as const;

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

/**
 * Resolves the browser AudioContext constructor safely without throwing in Node/SSR/headless environments.
 */
export function getAudioContextCtor(): (typeof AudioContext) | null {
  try {
    const g = globalThis as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const ctor = g.AudioContext ?? g.webkitAudioContext ?? null;
    return typeof ctor === 'function' ? ctor : null;
  } catch {
    return null;
  }
}

/**
 * Smoothly ramps an AudioParam toward `target` without discontinuities (clicks/pops).
 */
export function smoothParam(
  param: AudioParam,
  target: number,
  now: number,
  timeConstantSec = 0.015
): void {
  const safeTarget = Number.isFinite(target) ? target : 0;
  const safeTau = Math.max(0.002, timeConstantSec);
  try {
    const withHold = param as AudioParam & {
      cancelAndHoldAtTime?: (cancelTime: number) => AudioParam;
    };
    if (typeof withHold.cancelAndHoldAtTime === 'function') {
      withHold.cancelAndHoldAtTime(now);
    } else {
      param.cancelScheduledValues(now);
      param.setValueAtTime(param.value, now);
    }
    param.setTargetAtTime(safeTarget, now, safeTau);
  } catch {
    // Gracefully ignore in closed/stubbed audio contexts
  }
}

/**
 * Generates a deterministic pseudo-random white noise AudioBuffer shared by engine screech, SFX, and drums.
 */
export function createWhiteNoiseBuffer(ctx: AudioContext, durationSec = 1.5): AudioBuffer {
  const sampleRate = Math.max(8000, ctx.sampleRate || 44100);
  const length = Math.max(1024, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const channel = buffer.getChannelData(0);

  // Deterministic LCG for reproducible noise spectrum without Math.random variance
  let state = 0x51a7c3d9;
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    channel[i] = (state / 0xffffffff) * 2 - 1;
  }
  return buffer;
}

interface ActiveVoiceEntry {
  id: number;
  priority: number;
  endTime: number;
  stop: () => void;
  released: boolean;
}

/**
 * Enforces a strict simultaneous Web Audio voice budget (<= MAX_POLYPHONY = 24)
 * across continuous engine DSP voices, procedural music, and arcade SFX.
 */
export class VoiceBudget {
  readonly maxVoices: number;
  private continuousCount = 0;
  private readonly voices: ActiveVoiceEntry[] = [];
  private nextId = 1;

  constructor(maxVoices: number = MAX_POLYPHONY) {
    this.maxVoices = Math.max(1, Math.min(MAX_POLYPHONY, Math.floor(maxVoices)));
  }

  reserveContinuous(count: number): void {
    const safe = Math.max(0, Math.floor(count));
    this.continuousCount = Math.min(this.maxVoices, this.continuousCount + safe);
  }

  releaseContinuous(count: number): void {
    const safe = Math.max(0, Math.floor(count));
    this.continuousCount = Math.max(0, this.continuousCount - safe);
  }

  /**
   * Attempts to acquire one voice slot. If at capacity, steals the lowest-priority
   * (then earliest-ending) voice with `voice.priority <= priority`.
   * Returns a release callback on success, or `null` if rejected.
   */
  acquire(
    priority: number,
    endTime: number,
    now: number,
    stopFn: () => void
  ): (() => void) | null {
    this.prune(now);

    if (this.continuousCount >= this.maxVoices) {
      return null;
    }

    while (this.continuousCount + this.voices.length >= this.maxVoices) {
      let stealIndex = -1;
      for (let i = 0; i < this.voices.length; i++) {
        const candidate = this.voices[i];
        if (candidate.priority > priority) continue;
        if (stealIndex === -1) {
          stealIndex = i;
        } else {
          const currentBest = this.voices[stealIndex];
          if (
            candidate.priority < currentBest.priority ||
            (candidate.priority === currentBest.priority && candidate.endTime < currentBest.endTime)
          ) {
            stealIndex = i;
          }
        }
      }

      if (stealIndex === -1) {
        return null;
      }

      const [stolen] = this.voices.splice(stealIndex, 1);
      if (stolen && !stolen.released) {
        stolen.released = true;
        try {
          stolen.stop();
        } catch {
          // Ignore already stopped sources
        }
      }
    }

    const entry: ActiveVoiceEntry = {
      id: this.nextId++,
      priority,
      endTime,
      stop: stopFn,
      released: false,
    };
    this.voices.push(entry);

    return () => {
      if (entry.released) return;
      entry.released = true;
      const idx = this.voices.indexOf(entry);
      if (idx !== -1) {
        this.voices.splice(idx, 1);
      }
    };
  }

  getActiveCount(now?: number): number {
    if (now !== undefined) {
      this.prune(now);
    }
    return this.continuousCount + this.voices.length;
  }

  stopAll(): void {
    while (this.voices.length > 0) {
      const entry = this.voices.pop()!;
      if (!entry.released) {
        entry.released = true;
        try {
          entry.stop();
        } catch {
          // Ignore already stopped sources
        }
      }
    }
  }

  private prune(now: number): void {
    for (let i = this.voices.length - 1; i >= 0; i--) {
      const v = this.voices[i];
      if (v.released || v.endTime <= now) {
        v.released = true;
        this.voices.splice(i, 1);
      }
    }
  }
}


/**
 * Continuous audible engine-bus sources reserved against the shared voice budget:
 * body saw, sub sine, harmonic triangle, and ONE shared looped noise bed that feeds
 * both the tire-screech and slipstream-wind filter chains. (LFO modulators are
 * inaudible control oscillators and are not counted as voices.)
 */
export const CONTINUOUS_ENGINE_VOICES = 4;

const POP_PRIORITY = 2;
const MIN_POP_SPACING_SEC = 0.14;

/** Per-drift-tier tire screech shaping (index = driftTier 0..3). Deliberately low-Q & sub-3kHz. */
const SCREECH_TIER_FREQ = [900, 1060, 1240, 1440] as const;
const SCREECH_TIER_Q = [2.0, 2.4, 2.8, 3.2] as const;
const SCREECH_TIER_LEVEL = [0.05, 0.062, 0.074, 0.088] as const;
const SCREECH_TIER_CHATTER_HZ = [17, 19, 22, 26] as const;

/**
 * Warm, layered, RPM-tracked kart motor + rubbery drift screech + slipstream wind bed.
 *
 * Signal flow:
 *   body saw ─┐
 *   sub sine ─┼─> resonant lowpass (Q <= 3) ─> putter AM (firing-rate "putt") ─> engine level ─┐
 *   harm tri ─┘                                                                              │
 *   noise bed ─> bandpass ─> tame lowpass ─> chatter AM ─> screech level ────────────────────┼─> warmth lowpass ─> output
 *            └─> bandpass (low Q) ─> wind level ─────────────────────────────────────────────┘
 *
 * The firing-rate amplitude modulation is what turns a flat oscillator buzz into a
 * believable small-displacement kart motor: deep, distinct putts at idle that smear
 * into a smooth hum at high RPM. Everything ends in a fixed ~3.4 kHz warmth lowpass
 * so nothing in the engine bus can get piercing over a full Grand Prix.
 */
export class KartEngineDsp {
  private readonly ctx: AudioContext;
  private readonly voiceBudget: VoiceBudget;
  private readonly noiseBuffer: AudioBuffer;

  private readonly outputGain: GainNode;
  private readonly warmthFilter: BiquadFilterNode;

  // Motor layers
  private readonly bodyOsc: OscillatorNode;
  private readonly bodyMix: GainNode;
  private readonly subOsc: OscillatorNode;
  private readonly subMix: GainNode;
  private readonly harmOsc: OscillatorNode;
  private readonly harmMix: GainNode;
  private readonly engineFilter: BiquadFilterNode;
  private readonly putter: GainNode;
  private readonly amLfo: OscillatorNode;
  private readonly amDepth: GainNode;
  private readonly engineGain: GainNode;

  // Shared noise bed -> tire screech + slipstream wind
  private readonly noiseSrc: AudioBufferSourceNode;
  private readonly screechFilter: BiquadFilterNode;
  private readonly screechTame: BiquadFilterNode;
  private readonly screechChatter: GainNode;
  private readonly chatterLfo: OscillatorNode;
  private readonly chatterDepth: GainNode;
  private readonly screechGain: GainNode;
  private readonly windFilter: BiquadFilterNode;
  private readonly windGain: GainNode;

  private active = false;
  private disposed = false;

  // Gear-shift RPM dip/surge tracking
  private lastKartId = -1;
  private lastGear = -1;
  private lastTick = -1;
  private shiftKickTicks = 0;

  // Countdown throttle-blip pops & over-rev stall backfire tracking
  private prevRevCharge = 0;
  private prevStallTicks = 0;
  private revWasFalling = false;
  private lastPopAt = -100;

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

    this.outputGain = ctx.createGain();
    this.outputGain.gain.setValueAtTime(0, now);

    this.warmthFilter = ctx.createBiquadFilter();
    this.warmthFilter.type = 'lowpass';
    this.warmthFilter.frequency.setValueAtTime(3400, now);
    this.warmthFilter.Q.setValueAtTime(0.5, now);
    this.warmthFilter.connect(this.outputGain);
    this.outputGain.connect(destination);

    // --- Motor layers -------------------------------------------------------
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.setValueAtTime(420, now);
    this.engineFilter.Q.setValueAtTime(1.4, now);

    this.bodyOsc = ctx.createOscillator();
    this.bodyOsc.type = 'sawtooth';
    this.bodyOsc.frequency.setValueAtTime(56, now);
    this.bodyOsc.detune.setValueAtTime(-6, now);
    this.bodyMix = ctx.createGain();
    this.bodyMix.gain.setValueAtTime(0.34, now);

    this.subOsc = ctx.createOscillator();
    this.subOsc.type = 'sine';
    this.subOsc.frequency.setValueAtTime(28, now);
    this.subMix = ctx.createGain();
    this.subMix.gain.setValueAtTime(0.6, now);

    this.harmOsc = ctx.createOscillator();
    this.harmOsc.type = 'triangle';
    this.harmOsc.frequency.setValueAtTime(56, now);
    this.harmOsc.detune.setValueAtTime(7, now);
    this.harmMix = ctx.createGain();
    this.harmMix.gain.setValueAtTime(0.22, now);

    this.bodyOsc.connect(this.bodyMix);
    this.subOsc.connect(this.subMix);
    this.harmOsc.connect(this.harmMix);
    this.bodyMix.connect(this.engineFilter);
    this.subMix.connect(this.engineFilter);
    this.harmMix.connect(this.engineFilter);

    // Firing-rate amplitude modulation ("putt-putt") on top of a DC base level
    this.putter = ctx.createGain();
    this.putter.gain.setValueAtTime(0.7, now);
    this.amLfo = ctx.createOscillator();
    this.amLfo.type = 'sine';
    this.amLfo.frequency.setValueAtTime(28, now);
    this.amDepth = ctx.createGain();
    this.amDepth.gain.setValueAtTime(0.3, now);
    this.amLfo.connect(this.amDepth);
    this.amDepth.connect(this.putter.gain);

    this.engineGain = ctx.createGain();
    this.engineGain.gain.setValueAtTime(0.09, now);

    this.engineFilter.connect(this.putter);
    this.putter.connect(this.engineGain);
    this.engineGain.connect(this.warmthFilter);

    // --- Shared noise bed: tire screech + slipstream wind --------------------
    this.noiseSrc = ctx.createBufferSource();
    this.noiseSrc.buffer = noiseBuffer;
    this.noiseSrc.loop = true;

    this.screechFilter = ctx.createBiquadFilter();
    this.screechFilter.type = 'bandpass';
    this.screechFilter.frequency.setValueAtTime(SCREECH_TIER_FREQ[0], now);
    this.screechFilter.Q.setValueAtTime(SCREECH_TIER_Q[0], now);

    this.screechTame = ctx.createBiquadFilter();
    this.screechTame.type = 'lowpass';
    this.screechTame.frequency.setValueAtTime(2900, now);
    this.screechTame.Q.setValueAtTime(0.6, now);

    // Rubber "chatter" grain: the tire skips across asphalt instead of hissing
    this.screechChatter = ctx.createGain();
    this.screechChatter.gain.setValueAtTime(0.72, now);
    this.chatterLfo = ctx.createOscillator();
    this.chatterLfo.type = 'triangle';
    this.chatterLfo.frequency.setValueAtTime(SCREECH_TIER_CHATTER_HZ[0], now);
    this.chatterDepth = ctx.createGain();
    this.chatterDepth.gain.setValueAtTime(0.26, now);
    this.chatterLfo.connect(this.chatterDepth);
    this.chatterDepth.connect(this.screechChatter.gain);

    this.screechGain = ctx.createGain();
    this.screechGain.gain.setValueAtTime(0, now);

    this.noiseSrc.connect(this.screechFilter);
    this.screechFilter.connect(this.screechTame);
    this.screechTame.connect(this.screechChatter);
    this.screechChatter.connect(this.screechGain);
    this.screechGain.connect(this.warmthFilter);

    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.setValueAtTime(520, now);
    this.windFilter.Q.setValueAtTime(0.75, now);
    this.windGain = ctx.createGain();
    this.windGain.gain.setValueAtTime(0, now);
    this.noiseSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.warmthFilter);

    this.voiceBudget.reserveContinuous(CONTINUOUS_ENGINE_VOICES);
    this.bodyOsc.start(now);
    this.subOsc.start(now);
    this.harmOsc.start(now);
    this.amLfo.start(now);
    this.chatterLfo.start(now);
    this.noiseSrc.start(now);
  }

  /** True while the engine bus is audible (between update() and pause()). */
  isActive(): boolean {
    return this.active;
  }

  /**
   * Smoothly updates motor RPM, putt character, drift screech, and slipstream wind
   * from live simulation state. Every parameter change is a click-free exponential glide.
   */
  update(kart: KartState, phase: SimPhase, tick: number): void {
    if (this.disposed) return;

    const now = this.ctx.currentTime;
    const gearIdx = clamp(Math.floor(kart.gear), 0, GEARBOX_CURVE.length - 1);
    const gearSpec = GEARBOX_CURVE[gearIdx];
    const prevMax = gearIdx > 0 ? GEARBOX_CURVE[gearIdx - 1].speedToMoveMax * 0.72 : 0;
    const currMax = Math.max(prevMax + 20, gearSpec.speedToMoveMax);
    const speedAbs = Math.max(0, Math.abs(kart.speedToMove));

    const inGearRatio = clamp01((speedAbs - prevMax) / (currMax - prevMax));
    const speedRatio = clamp01(speedAbs / GEARBOX_CURVE[GEARBOX_CURVE.length - 1].speedToMoveMax);

    // Each gear climbs its own rev arc on top of a slowly rising baseline (musical saw-tooth climb)
    let rpmNorm = clamp01((gearIdx / (GEARBOX_CURVE.length - 1)) * 0.5 + inGearRatio * 0.5);

    // --- Gear-shift dip & surge --------------------------------------------
    if (this.lastKartId !== kart.id || tick < this.lastTick) {
      this.lastKartId = kart.id;
      this.lastGear = gearIdx;
      this.lastTick = tick;
      this.shiftKickTicks = 0;
      this.prevRevCharge = kart.startRevCharge;
      this.prevStallTicks = kart.startRevStallTicks;
    } else if (tick > this.lastTick) {
      const dtTicks = Math.min(4, tick - this.lastTick);
      if (
        phase === 'racing' &&
        this.lastGear >= 0 &&
        gearIdx > this.lastGear &&
        gearIdx >= 1 &&
        kart.grounded &&
        kart.alive &&
        kart.startRevStallTicks <= 0
      ) {
        this.shiftKickTicks = 14;
      } else if (this.shiftKickTicks > 0) {
        this.shiftKickTicks = Math.max(0, this.shiftKickTicks - dtTicks);
      }
      this.lastGear = gearIdx;
      this.lastTick = tick;
    }

    let shiftPitchMult = 1.0;
    let shiftCutoffBonus = 0;
    if (this.shiftKickTicks > 10) {
      // Brief clutch dip right at the shift point
      shiftPitchMult = 0.93;
      shiftCutoffBonus = -140;
    } else if (this.shiftKickTicks > 0) {
      // Post-shift pull: gentle pitch lift + filter bloom
      const surgeEnv = this.shiftKickTicks / 10;
      shiftPitchMult = 1 + 0.04 * surgeEnv;
      shiftCutoffBonus = 380 * surgeEnv;
    }

    // --- Countdown start-line revving --------------------------------------
    const stalled = kart.startRevStallTicks > 0;
    let countdownRevving = false;
    let countdownSweetSpot = false;
    let countdownNearOverRev = false;
    if (phase === 'countdown') {
      const revRatio = clamp01(kart.startRevCharge / START_REV_CONFIG.overRevThreshold);
      rpmNorm = Math.max(rpmNorm, revRatio * 0.95);
      countdownRevving = kart.startRevCharge > 0.03 && !stalled;
      countdownSweetSpot =
        countdownRevving &&
        gearIdx >= START_REV_CONFIG.sweetSpotMinGear &&
        kart.startRevCharge <= START_REV_CONFIG.sweetSpotMaxCharge;
      countdownNearOverRev =
        countdownRevving && kart.startRevCharge > START_REV_CONFIG.sweetSpotMaxCharge;

      // One crisp exhaust pop at the instant the driver lifts off a healthy rev
      // (rising/holding -> falling edge), not a stream of crackles while it decays.
      const revDelta = kart.startRevCharge - this.prevRevCharge;
      const falling = revDelta < -0.008;
      if (
        !stalled &&
        falling &&
        !this.revWasFalling &&
        this.prevRevCharge > 0.42 &&
        now - this.lastPopAt >= MIN_POP_SPACING_SEC * 2
      ) {
        this.firePop(clamp01(this.prevRevCharge / START_REV_CONFIG.overRevThreshold) * 0.8, now, false);
      }
      this.revWasFalling = falling;
    } else {
      this.revWasFalling = false;
    }
    // Over-rev stall onset: one big backfire, then the motor droops & chugs
    if (stalled && this.prevStallTicks <= 0) {
      this.firePop(1.0, now, true);
    }
    this.prevRevCharge = kart.startRevCharge;
    this.prevStallTicks = kart.startRevStallTicks;

    // --- State flags -------------------------------------------------------
    const goldenActive = kart.goldenTimer > 0;
    const boostActive = kart.boostTimer > 0 || goldenActive;
    const boostIntensity = goldenActive
      ? 1.0
      : boostActive
        ? clamp01(0.45 + kart.boostTier * 0.18 + Math.min(1, kart.boostTimer) * 0.15)
        : 0;
    const raceLive = phase === 'racing' && !kart.finished && kart.alive;
    const slipBuild = raceLive
      ? clamp01(kart.slipstreamTimer / SLIPSTREAM_CONFIG.triggerSec)
      : 0;
    const slipstreamActive = raceLive && !goldenActive && kart.slipstreamActive;
    const airborne = kart.hopActive || !kart.grounded;
    const finished = phase === 'finished' || kart.finished;
    const downed = kart.respawnTimer > 0 || !kart.alive;

    // --- Pitch: warm idle (~54 Hz) to a singing high-rev (~210 Hz) ------------
    let baseFreq = 54 + rpmNorm * 156;
    if (stalled) {
      // Clean droop to a struggling low chug (no harsh warble)
      baseFreq = 31 + 4 * Math.sin(tick * 0.37);
    } else {
      baseFreq *= shiftPitchMult;
      if (countdownSweetSpot) {
        baseFreq *= 1.04;
      } else if (countdownNearOverRev) {
        // Rev-limiter bounce: tension you can hear before the over-rev
        baseFreq *= 1.07 + 0.03 * Math.sin(tick * 2.4);
      }
      if (boostActive) baseFreq *= 1.16 + boostIntensity * 0.08;
      if (slipstreamActive) baseFreq *= 1.04;
      if (airborne) baseFreq *= 1.08;
      if (kart.spinoutTimer > 0) baseFreq *= 0.86 + 0.1 * Math.sin(tick * 0.6);
      if (kart.cannonTimer > 0) baseFreq *= 1.18;
      if (finished) baseFreq *= 0.82;
    }
    const microFlutter = 1 + (countdownRevving ? 0.012 : 0.006) * Math.sin(tick * 0.93);
    const finalFreq = clamp(baseFreq * microFlutter, 26, 300);

    let harmRatio = 2.0;
    if (goldenActive) harmRatio = 3.0 + 0.012 * Math.sin(tick * 1.3);
    else if (boostActive) harmRatio = 2.5;
    else if (countdownSweetSpot) harmRatio = 1.5;

    const pitchTau = stalled ? 0.12 : 0.03;
    smoothParam(this.bodyOsc.frequency, finalFreq, now, pitchTau);
    smoothParam(this.subOsc.frequency, finalFreq * 0.5, now, pitchTau);
    smoothParam(this.harmOsc.frequency, clamp(finalFreq * harmRatio, 40, 900), now, pitchTau);

    // Firing rate = half the body pitch (single-cylinder two-stroke feel)
    smoothParam(this.amLfo.frequency, clamp(finalFreq * 0.5, 12, 150), now, pitchTau);
    let amDepth = 0.34 - rpmNorm * 0.24;
    if (stalled) amDepth = 0.46;
    else if (countdownNearOverRev) amDepth = 0.28;
    else if (boostActive) amDepth *= 0.6;
    smoothParam(this.amDepth.gain, clamp(amDepth, 0.06, 0.48), now, 0.05);
    smoothParam(this.putter.gain, 1 - clamp(amDepth, 0.06, 0.48), now, 0.05);

    // Layer balance: sub carries weight at idle, saw bite grows with revs/boost
    smoothParam(this.bodyMix.gain, clamp(0.26 + rpmNorm * 0.16 + boostIntensity * 0.06, 0.2, 0.5), now, 0.04);
    smoothParam(this.subMix.gain, clamp(0.62 - rpmNorm * 0.18, 0.36, 0.66), now, 0.04);
    smoothParam(
      this.harmMix.gain,
      clamp(0.16 + (goldenActive ? 0.12 : boostActive ? 0.08 : 0) + (countdownSweetSpot ? 0.08 : 0), 0.1, 0.32),
      now,
      0.05
    );

    // --- Tone: lowpass opens with RPM, never resonates harshly ---------------
    let cutoff = 300 + rpmNorm * 1250 + boostIntensity * 700 + shiftCutoffBonus + (airborne ? 220 : 0);
    if (countdownSweetSpot) cutoff += 420;
    else if (countdownNearOverRev) cutoff += 560;
    else if (countdownRevving) cutoff += 160;
    if (goldenActive) cutoff += 300 + 160 * Math.sin(tick * 1.2);
    if (stalled) {
      cutoff = 210;
    } else if (
      kart.groundType === GroundType.Grass ||
      kart.groundType === GroundType.Sand ||
      kart.groundType === GroundType.Snow
    ) {
      cutoff *= 0.8;
    }
    if (finished) cutoff *= 0.6;
    const filterQ = clamp(
      1.2 + rpmNorm * 0.8 + boostIntensity * 0.6 + (countdownSweetSpot ? 0.6 : countdownNearOverRev ? 0.9 : 0),
      0.9,
      3.0
    );
    smoothParam(this.engineFilter.frequency, clamp(cutoff, 160, 3200), now, stalled ? 0.1 : 0.03);
    smoothParam(this.engineFilter.Q, filterQ, now, 0.05);

    // --- Level: tasteful under music & SFX, clean ducks on finish / downed ----
    let targetEngineGain = 0.1 + rpmNorm * 0.06 + boostIntensity * 0.035 + (countdownSweetSpot ? 0.015 : 0);
    if (stalled) targetEngineGain = 0.075;
    if (downed) {
      targetEngineGain = 0.015;
    } else if (finished) {
      targetEngineGain *= 0.28;
    }
    smoothParam(this.engineGain.gain, clamp(targetEngineGain, 0, 0.2), now, finished || downed ? 0.08 : 0.04);

    // --- Tire screech --------------------------------------------------------
    const isDrifting =
      raceLive && kart.grounded && kart.driftState !== 'none' && speedAbs > 36;

    if (isDrifting) {
      const tier = clamp(Math.floor(kart.driftTier), 0, 3);
      let screechFreq: number = SCREECH_TIER_FREQ[tier] + speedRatio * 180;
      let screechQ: number = SCREECH_TIER_Q[tier];
      let surfaceScale = 1.0;
      let chatterHz: number = SCREECH_TIER_CHATTER_HZ[tier];

      if (kart.groundType === GroundType.Ice) {
        screechFreq *= 1.15;
        surfaceScale = 0.7;
        chatterHz *= 0.6; // glassy slide, less grain
      } else if (
        kart.groundType === GroundType.Sand ||
        kart.groundType === GroundType.Grass ||
        kart.groundType === GroundType.Snow
      ) {
        screechFreq *= 0.6;
        screechQ = 1.2;
        surfaceScale = 0.8; // gritty dirt spray instead of squeal
        chatterHz *= 1.3;
      } else if (
        kart.groundType === GroundType.Water ||
        kart.groundType === GroundType.ShallowWater
      ) {
        screechFreq *= 0.7;
        screechQ = 1.0;
        surfaceScale = 0.85;
      }

      const wobble = 1 + 0.03 * Math.sin(tick * (0.7 + tier * 0.25));
      const level = clamp((SCREECH_TIER_LEVEL[tier] + speedRatio * 0.025) * surfaceScale, 0, 0.12);
      smoothParam(this.screechFilter.frequency, clamp(screechFreq * wobble, 400, 2600), now, 0.035);
      smoothParam(this.screechFilter.Q, clamp(screechQ, 0.8, 3.4), now, 0.05);
      smoothParam(this.chatterLfo.frequency, chatterHz, now, 0.05);
      smoothParam(this.screechGain.gain, level, now, 0.022);
    } else {
      smoothParam(this.screechGain.gain, 0, now, 0.05);
    }

    // --- Slipstream wind rush: swells as the draft builds, gusts when it fires --
    let windLevel = 0;
    let windFreq = 480;
    if (slipstreamActive) {
      windLevel = 0.085;
      windFreq = 1500 + 260 * Math.sin(tick * 0.45);
    } else if (slipBuild > 0.02) {
      windLevel = 0.012 + slipBuild * slipBuild * 0.06;
      windFreq = 520 + slipBuild * 900;
    }
    // Very subtle high-speed air bed keeps the world feeling fast
    if (raceLive) windLevel += speedRatio * speedRatio * 0.012 + (airborne ? 0.012 : 0);
    smoothParam(this.windFilter.frequency, windFreq, now, 0.08);
    smoothParam(this.windGain.gain, clamp(windLevel, 0, 0.11), now, slipstreamActive ? 0.05 : 0.12);

    this.active = true;
    smoothParam(this.outputGain.gain, 1.0, now, 0.04);
  }

  /**
   * Instantly but click-free silences the engine bus (pause, finish screen, menus).
   * ~12 ms time constant: inaudible within ~60 ms, no discontinuity.
   */
  pause(): void {
    if (this.disposed) return;
    this.active = false;
    this.lastKartId = -1;
    this.lastGear = -1;
    this.lastTick = -1;
    this.shiftKickTicks = 0;
    this.prevRevCharge = 0;
    this.prevStallTicks = 0;
    this.revWasFalling = false;
    const now = this.ctx.currentTime;
    smoothParam(this.screechGain.gain, 0, now, 0.012);
    smoothParam(this.windGain.gain, 0, now, 0.012);
    smoothParam(this.outputGain.gain, 0, now, 0.012);
  }

  dispose(): void {
    if (this.disposed) return;
    this.pause();
    this.disposed = true;
    const now = this.ctx.currentTime;

    smoothParam(this.outputGain.gain, 0, now, 0.008);
    const sources: Array<OscillatorNode | AudioBufferSourceNode> = [
      this.bodyOsc,
      this.subOsc,
      this.harmOsc,
      this.amLfo,
      this.chatterLfo,
      this.noiseSrc,
    ];
    for (const src of sources) {
      try {
        src.stop(now + 0.05);
      } catch {
        // Already stopped
      }
    }

    this.voiceBudget.releaseContinuous(CONTINUOUS_ENGINE_VOICES);

    const nodes: AudioNode[] = [
      this.outputGain,
      this.warmthFilter,
      this.engineFilter,
      this.bodyMix,
      this.subMix,
      this.harmMix,
      this.putter,
      this.amDepth,
      this.engineGain,
      this.screechFilter,
      this.screechTame,
      this.screechChatter,
      this.chatterDepth,
      this.screechGain,
      this.windFilter,
      this.windGain,
    ];
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect issues on closed contexts
      }
    }
  }

  /**
   * Short exhaust pop / backfire through the engine bus: a bandpassed noise crack
   * plus a low sine thump. Budgeted as low-priority voices so it never steals music leads.
   */
  private firePop(intensity: number, now: number, backfire: boolean): void {
    if (this.disposed || !this.active) return;
    if (now - this.lastPopAt < MIN_POP_SPACING_SEC) return;
    this.lastPopAt = now;

    const level = clamp01(intensity);
    const crackDur = backfire ? 0.09 : 0.045;
    const thumpDur = backfire ? 0.16 : 0.07;

    this.playOneShot(thumpDur, (start, end, out) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(backfire ? 140 : 120, start);
      osc.frequency.exponentialRampToValueAtTime(backfire ? 38 : 52, end);
      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.0001, start);
      env.gain.linearRampToValueAtTime((backfire ? 0.32 : 0.16) * (0.5 + level * 0.5), start + 0.003);
      env.gain.exponentialRampToValueAtTime(0.0001, end);
      osc.connect(env);
      env.connect(out);
      return { src: osc, env, nodes: [env] };
    });

    this.playOneShot(crackDur, (start, end, out) => {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(backfire ? 900 : 1300, start);
      bp.frequency.exponentialRampToValueAtTime(backfire ? 420 : 760, end);
      bp.Q.setValueAtTime(1.3, start);
      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.0001, start);
      env.gain.linearRampToValueAtTime((backfire ? 0.26 : 0.12) * (0.5 + level * 0.5), start + 0.002);
      env.gain.exponentialRampToValueAtTime(0.0001, end);
      src.connect(bp);
      bp.connect(env);
      env.connect(out);
      return { src, env, nodes: [bp, env], offset: (now * 7.31) % 1.0 };
    });
  }

  private playOneShot(
    duration: number,
    build: (
      start: number,
      end: number,
      out: AudioNode
    ) => { src: AudioScheduledSourceNode; env: GainNode; nodes: AudioNode[]; offset?: number }
  ): void {
    const start = this.ctx.currentTime;
    const end = start + Math.max(0.02, duration);
    let built: { src: AudioScheduledSourceNode; env: GainNode } | null = null;

    const release = this.voiceBudget.acquire(POP_PRIORITY, end + 0.02, start, () => {
      // Stolen by a higher-priority voice: 5 ms fade, then stop (no click)
      try {
        if (built) {
          const t = this.ctx.currentTime;
          built.env.gain.cancelScheduledValues(t);
          built.env.gain.setValueAtTime(built.env.gain.value, t);
          built.env.gain.linearRampToValueAtTime(0, t + 0.005);
          built.src.stop(t + 0.007);
        }
      } catch {
        // Already stopped
      }
    });
    if (!release) return;

    try {
      const result = build(start, end, this.warmthFilter);
      built = result;
      result.src.onended = () => {
        release();
        try {
          result.src.disconnect();
          for (const n of result.nodes) n.disconnect();
        } catch {
          // Ignore
        }
      };
      if (result.offset !== undefined) {
        (result.src as AudioBufferSourceNode).start(start, result.offset);
      } else {
        result.src.start(start);
      }
      result.src.stop(end + 0.01);
    } catch {
      release();
    }
  }
}
