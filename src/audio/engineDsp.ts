import {
  GEARBOX_CURVE,
  GroundType,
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

const CONTINUOUS_ENGINE_VOICES = 3;

/**
 * Continuous RPM-tracked kart engine synthesizer + drift tire-screech DSP.
 * Uses dual detuned sawtooth/triangle oscillators into a resonant lowpass filter
 * plus a bandpass-filtered noise channel smoothly modulated by drift state.
 */
export class KartEngineDsp {
  private readonly ctx: AudioContext;
  private readonly voiceBudget: VoiceBudget;

  private readonly outputGain: GainNode;
  private readonly engineFilter: BiquadFilterNode;
  private readonly engineGain: GainNode;
  private readonly sawOsc: OscillatorNode;
  private readonly sawMix: GainNode;
  private readonly triOsc: OscillatorNode;
  private readonly triMix: GainNode;

  private readonly screechSource: AudioBufferSourceNode;
  private readonly screechFilter: BiquadFilterNode;
  private readonly screechGain: GainNode;

  private active = false;
  private disposed = false;

  // Dynamic gear-shift RPM dip/surge tracking
  private lastKartId = -1;
  private lastGear = -1;
  private lastTick = -1;
  private shiftKickTicks = 0;

  constructor(
    ctx: AudioContext,
    destination: AudioNode,
    voiceBudget: VoiceBudget,
    noiseBuffer: AudioBuffer
  ) {
    this.ctx = ctx;
    this.voiceBudget = voiceBudget;

    const now = ctx.currentTime;

    this.outputGain = ctx.createGain();
    this.outputGain.gain.setValueAtTime(0, now);
    this.outputGain.connect(destination);

    // Engine voice chain: dual detuned sawtooth + triangle -> resonant lowpass -> engineGain
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.setValueAtTime(340, now);
    this.engineFilter.Q.setValueAtTime(2.6, now);

    this.engineGain = ctx.createGain();
    this.engineGain.gain.setValueAtTime(0.08, now);

    this.sawMix = ctx.createGain();
    this.sawMix.gain.setValueAtTime(0.55, now);

    this.triMix = ctx.createGain();
    this.triMix.gain.setValueAtTime(0.65, now);

    this.sawOsc = ctx.createOscillator();
    this.sawOsc.type = 'sawtooth';
    this.sawOsc.frequency.setValueAtTime(62, now);
    this.sawOsc.detune.setValueAtTime(-7, now);

    this.triOsc = ctx.createOscillator();
    this.triOsc.type = 'triangle';
    this.triOsc.frequency.setValueAtTime(62, now);
    this.triOsc.detune.setValueAtTime(9, now);

    this.sawOsc.connect(this.sawMix);
    this.triOsc.connect(this.triMix);
    this.sawMix.connect(this.engineFilter);
    this.triMix.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.outputGain);

    // Tire screech chain: looped white noise -> resonant bandpass -> screechGain
    this.screechSource = ctx.createBufferSource();
    this.screechSource.buffer = noiseBuffer;
    this.screechSource.loop = true;

    this.screechFilter = ctx.createBiquadFilter();
    this.screechFilter.type = 'bandpass';
    this.screechFilter.frequency.setValueAtTime(1450, now);
    this.screechFilter.Q.setValueAtTime(6.0, now);

    this.screechGain = ctx.createGain();
    this.screechGain.gain.setValueAtTime(0, now);

    this.screechSource.connect(this.screechFilter);
    this.screechFilter.connect(this.screechGain);
    this.screechGain.connect(this.outputGain);

    this.voiceBudget.reserveContinuous(CONTINUOUS_ENGINE_VOICES);
    this.sawOsc.start(now);
    this.triOsc.start(now);
    this.screechSource.start(now);
  }

  /**
   * Smoothly updates kart engine RPM, filter resonance, and drift tire-screech from live simulation state.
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

    let rpmNorm = clamp01((gearIdx / (GEARBOX_CURVE.length - 1)) * 0.56 + inGearRatio * 0.44);

    // Track gear-shift dip & surge cleanly across advancing ticks
    if (
      this.lastKartId !== kart.id ||
      phase === 'countdown' ||
      tick < this.lastTick
    ) {
      this.lastKartId = kart.id;
      this.lastGear = gearIdx;
      this.lastTick = tick;
      this.shiftKickTicks = 0;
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
    let shiftQBonus = 0;
    let shiftTriBoost = 0;
    if (this.shiftKickTicks > 10) {
      // Brief crisp clutch RPM dip right at shift point
      shiftPitchMult = 0.935;
      shiftCutoffBonus = -110;
    } else if (this.shiftKickTicks > 0) {
      // Exciting post-shift harmonic pitch kick & resonant filter flare
      const surgeEnv = this.shiftKickTicks / 10;
      shiftPitchMult = 1 + 0.052 * surgeEnv;
      shiftCutoffBonus = 560 * surgeEnv;
      shiftQBonus = 1.05 * surgeEnv;
      shiftTriBoost = 0.09 * surgeEnv;
    }

    // Countdown start-line revving tracks startRevCharge with green sweet-spot resonance
    let countdownRevving = false;
    let countdownSweetSpot = false;
    let countdownNearOverRev = false;
    if (phase === 'countdown') {
      const revRatio = clamp01(kart.startRevCharge / START_REV_CONFIG.overRevThreshold);
      rpmNorm = Math.max(rpmNorm, revRatio * 0.94);
      countdownRevving = kart.startRevCharge > 0.03 && kart.startRevStallTicks <= 0;
      countdownSweetSpot =
        countdownRevving &&
        gearIdx >= START_REV_CONFIG.sweetSpotMinGear &&
        kart.startRevCharge <= START_REV_CONFIG.sweetSpotMaxCharge;
      countdownNearOverRev =
        countdownRevving &&
        kart.startRevCharge > START_REV_CONFIG.sweetSpotMaxCharge;
    }

    const goldenActive = kart.goldenTimer > 0;
    const boostActive = kart.boostTimer > 0 || goldenActive;
    const boostIntensity = goldenActive
      ? 1.0
      : boostActive
        ? clamp01(0.45 + kart.boostTier * 0.18 + Math.min(1, kart.boostTimer) * 0.15)
        : 0;
    const slipstreamActive =
      phase === 'racing' &&
      !goldenActive &&
      (kart.slipstreamActive || kart.slipstreamTimer >= 0.45);
    const slipstreamStrength = slipstreamActive
      ? clamp01(0.42 + (kart.slipstreamTimer / 3.0) * 0.58)
      : 0;
    const airborne = kart.hopActive || !kart.grounded;

    // Base frequency tracks 8-gear curve cleanly from warm kart idle (~58 Hz) to high-rev scream (~285 Hz)
    let baseFreq = 58 + rpmNorm * 158;

    if (kart.startRevStallTicks > 0) {
      // Sputtering stall on over-rev
      const sputter = 0.85 + 0.15 * Math.sin(tick * 1.15);
      baseFreq = 44 * sputter;
    } else {
      baseFreq *= shiftPitchMult;
      if (countdownSweetSpot) {
        baseFreq *= 1.055;
      } else if (countdownNearOverRev) {
        baseFreq *= 1.09 + 0.025 * Math.sin(tick * 2.2);
      }
      if (boostActive) {
        baseFreq *= 1 + 0.22 + boostIntensity * 0.12;
      }
      if (slipstreamActive) {
        baseFreq *= 1 + 0.055 * slipstreamStrength;
      }
      if (airborne) {
        baseFreq *= 1.11;
      }
      if (kart.spinoutTimer > 0) {
        baseFreq *= 0.82 + 0.18 * Math.sin(tick * 0.7);
      }
      if (kart.cannonTimer > 0) {
        baseFreq *= 1.24;
      }
    }

    // Subtle organic engine purr modulation (warmer growl while countdown revving)
    const flutterAmp = countdownRevving ? 0.015 : 0.008;
    const flutterRate = countdownRevving ? 1.15 : 0.95;
    const microFlutter = 1 + flutterAmp * Math.sin(tick * flutterRate);
    const finalFreq = clamp(baseFreq * microFlutter, 36, 360);

    // Triangle oscillator adds rich harmonic shimmer on golden overdrive, boost, slipstream & sweet-spot rev
    let triRatio = 1.003;
    if (goldenActive) {
      triRatio = 2.004 + 0.014 * Math.sin(tick * 1.35);
    } else if (boostActive) {
      triRatio = 1.502;
    } else if (slipstreamActive) {
      triRatio = 1.252 + 0.248 * slipstreamStrength;
    } else if (countdownSweetSpot) {
      triRatio = 1.498;
    }
    smoothParam(this.sawOsc.frequency, finalFreq, now, 0.022);
    smoothParam(this.triOsc.frequency, clamp(finalFreq * triRatio, 36, 620), now, 0.022);

    // Subtle saw/tri harmonic balance shaping
    const targetSawMix = clamp(
      0.55 + (countdownRevving ? 0.09 : 0) + (goldenActive ? 0.06 : 0),
      0.45,
      0.72
    );
    const targetTriMix = clamp(
      0.65 +
        shiftTriBoost +
        (goldenActive ? 0.14 : 0) +
        (slipstreamActive ? 0.09 * slipstreamStrength : 0) +
        (countdownSweetSpot ? 0.08 : 0),
      0.55,
      0.86
    );
    smoothParam(this.sawMix.gain, targetSawMix, now, 0.035);
    smoothParam(this.triMix.gain, targetTriMix, now, 0.035);

    // Lowpass resonant filter opens with RPM, shift flare, countdown sweet spot, slipstream & overdrive
    let cutoff =
      270 +
      rpmNorm * 1680 +
      boostIntensity * 1050 +
      shiftCutoffBonus +
      (airborne ? 340 : 0);
    if (countdownSweetSpot) {
      cutoff += 640;
    } else if (countdownNearOverRev) {
      cutoff += 780;
    } else if (countdownRevving) {
      cutoff += 220;
    }
    if (goldenActive) {
      cutoff += 420 + 260 * Math.sin(tick * 1.25);
    } else if (slipstreamActive) {
      cutoff += (480 + 260 * Math.sin(tick * 0.72)) * slipstreamStrength;
    }

    if (kart.startRevStallTicks > 0) {
      cutoff = 190;
    } else if (
      kart.groundType === GroundType.Grass ||
      kart.groundType === GroundType.Sand ||
      kart.groundType === GroundType.Snow
    ) {
      cutoff *= 0.78;
    }
    const filterQ = clamp(
      2.2 +
        rpmNorm * 1.6 +
        boostIntensity * 1.7 +
        shiftQBonus +
        (countdownSweetSpot ? 1.5 : countdownNearOverRev ? 1.9 : 0) +
        (goldenActive ? 1.0 : slipstreamActive ? 0.95 * slipstreamStrength : 0) +
        (airborne ? 0.5 : 0),
      1.5,
      7.2
    );
    smoothParam(this.engineFilter.frequency, clamp(cutoff, 140, 4800), now, 0.026);
    smoothParam(this.engineFilter.Q, filterQ, now, 0.035);

    // Engine level stays tasteful beneath arcade music and punchy SFX
    let targetEngineGain =
      0.085 +
      rpmNorm * 0.085 +
      boostIntensity * 0.045 +
      (countdownSweetSpot ? 0.02 : 0) +
      (slipstreamActive ? 0.015 * slipstreamStrength : 0);
    if (kart.respawnTimer > 0 || !kart.alive) {
      targetEngineGain = 0.02;
    } else if (phase === 'finished' || kart.finished) {
      targetEngineGain *= 0.32;
    }
    smoothParam(this.engineGain.gain, clamp(targetEngineGain, 0, 0.24), now, 0.04);

    // Tire screech channel modulated smoothly by driftState !== 'none' with electrified Tier 3 tension
    const isDrifting =
      phase === 'racing' &&
      !kart.finished &&
      kart.alive &&
      kart.grounded &&
      kart.driftState !== 'none' &&
      speedAbs > 36;

    if (isDrifting) {
      const driftTier = clamp(Math.floor(kart.driftTier), 0, 3);
      const tierFreqs = [1180, 1560, 2020, 2540] as const;
      const tierQs = [4.6, 6.2, 7.9, 9.8] as const;
      const tierLevels = [0.052, 0.075, 0.098, 0.125] as const;
      const wobbleAmps = [0.032, 0.042, 0.056, 0.078] as const;
      const wobbleRates = [0.75, 0.98, 1.28, 1.95] as const;

      let screechFreq: number = tierFreqs[driftTier] + speedRatio * 260;
      let screechQ: number = tierQs[driftTier];
      let surfaceScale = 1.0;

      if (kart.groundType === GroundType.Ice) {
        screechFreq *= 1.22;
        screechQ = Math.max(8.5, screechQ + 1.2);
        surfaceScale = 0.8;
      } else if (
        kart.groundType === GroundType.Sand ||
        kart.groundType === GroundType.Grass ||
        kart.groundType === GroundType.Snow
      ) {
        screechFreq *= 0.62;
        screechQ = 2.6 + driftTier * 0.45;
        surfaceScale = 0.75;
      } else if (
        kart.groundType === GroundType.Water ||
        kart.groundType === GroundType.ShallowWater
      ) {
        screechFreq *= 0.75;
        screechQ = 2.2 + driftTier * 0.35;
        surfaceScale = 0.85;
      }

      // Expressive flutter that electrifies and tightens on Tier 3 pre-release
      const wobble = 1 + wobbleAmps[driftTier] * Math.sin(tick * wobbleRates[driftTier]);
      const screechLevel = clamp(
        (tierLevels[driftTier] + speedRatio * 0.042) * surfaceScale,
        0,
        0.19
      );

      smoothParam(this.screechFilter.frequency, clamp(screechFreq * wobble, 500, 3800), now, 0.03);
      smoothParam(this.screechFilter.Q, clamp(screechQ, 1.8, 11.5), now, 0.035);
      smoothParam(this.screechGain.gain, screechLevel, now, 0.032);
    } else {
      smoothParam(this.screechGain.gain, 0, now, 0.03);
    }

    if (!this.active) {
      this.active = true;
    }
    smoothParam(this.outputGain.gain, 1.0, now, 0.035);
  }

  /**
   * Smoothly mutes kart engine and tire screech when paused or in menus (zero clicks/pops).
   */
  pause(): void {
    if (this.disposed) return;
    this.active = false;
    this.lastKartId = -1;
    this.lastGear = -1;
    this.lastTick = -1;
    this.shiftKickTicks = 0;
    const now = this.ctx.currentTime;
    smoothParam(this.screechGain.gain, 0, now, 0.025);
    smoothParam(this.outputGain.gain, 0, now, 0.025);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.active = false;
    this.lastKartId = -1;
    this.lastGear = -1;
    this.lastTick = -1;
    this.shiftKickTicks = 0;
    const now = this.ctx.currentTime;

    smoothParam(this.outputGain.gain, 0, now, 0.008);
    try {
      this.sawOsc.stop(now + 0.03);
    } catch {
      // Already stopped
    }
    try {
      this.triOsc.stop(now + 0.03);
    } catch {
      // Already stopped
    }
    try {
      this.screechSource.stop(now + 0.03);
    } catch {
      // Already stopped
    }

    this.voiceBudget.releaseContinuous(CONTINUOUS_ENGINE_VOICES);

    try {
      this.outputGain.disconnect();
      this.engineFilter.disconnect();
      this.engineGain.disconnect();
      this.sawMix.disconnect();
      this.triMix.disconnect();
      this.screechFilter.disconnect();
      this.screechGain.disconnect();
    } catch {
      // Ignore disconnect issues on closed contexts
    }
  }
}
