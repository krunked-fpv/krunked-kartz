import type {
  PowerupId,
  ProjectileKind,
  TrophyRank,
} from '../contracts/index.js';
import type { PackManager } from '../assets/packManager.js';
import {
  clamp,
  clamp01,
  type VoiceBudget,
} from './engineDsp.js';

export type UiSoundKind = 'move' | 'confirm' | 'back' | 'toggle';

interface CachedAudioClip {
  url: string;
  buffer: AudioBuffer;
}

const PRIORITY_LOW = 2;
const PRIORITY_MED = 3;
const PRIORITY_HIGH = 4;

// Bright ascending major-pentatonic ladder for Ring chains 1..6 (C6 D6 E6 G6 A6 -> C7 peak)
const RING_CHAIN_FREQS = [1046.5, 1174.66, 1318.51, 1567.98, 1760.0, 2093.0] as const;

/** Wall-hit intensity at or above which contact reads as a head-on thud rather than a glancing scrape. */
export const WALL_HEAVY_THRESHOLD = 0.55 as const;

/** Synth "FINAL LAP!" stinger length; the music re-enters at 1.12x right as it ends. */
export const FINAL_LAP_STINGER_SEC = 1.2 as const;

/** Threat kinds that drive the lock-on radar. */
export type ThreatRadarKind = 'loconut' | 'pumpking' | 'rear';

/**
 * Punchy retro arcade Web Audio SFX synthesizer covering every SimEvent and UI cue,
 * with automatic Custom Pack clip buffer playback & seamless synth fallback.
 */
export class SynthSfx {
  private readonly ctx: AudioContext;
  private readonly destination: AudioNode;
  private readonly voiceBudget: VoiceBudget;
  private readonly noiseBuffer: AudioBuffer;
  private readonly packManager: PackManager | null;

  private readonly decodedCache = new Map<string, CachedAudioClip>();
  private readonly loadingUrls = new Set<string>();
  private readonly failedUrls = new Set<string>();
  private readonly cooldownMap = new Map<string, number>();

  // Per-cue pitch jitter & stereo placement (see withCue)
  private cuePitchMult = 1;
  private cuePan = 0;
  private jitterSeed = 0x2f6b9e11;

  private disposed = false;

  constructor(
    ctx: AudioContext,
    destination: AudioNode,
    voiceBudget: VoiceBudget,
    noiseBuffer: AudioBuffer,
    packManager?: PackManager | null
  ) {
    this.ctx = ctx;
    this.destination = destination;
    this.voiceBudget = voiceBudget;
    this.noiseBuffer = noiseBuffer;
    this.packManager = packManager ?? null;
  }

  /**
   * Plays any cue(s) inside `fn` panned to `pan` (-1 left .. +1 right).
   * Used by AudioEngine to place rival actions in the stereo field.
   */
  withSpatial<T>(pan: number, fn: () => T): T {
    return this.withCue({ pan }, fn);
  }

  // ---------------------------------------------------------------------------
  // 1. RACE START, COUNTDOWN & LAP / FINISH FANFARES
  // ---------------------------------------------------------------------------

  playCountdownTick(value: 3 | 2 | 1): void {
    if (this.tryPlayCustomClip(`sfx/countdown-${value}`, 0.85, 1.0, PRIORITY_HIGH)) return;
    if (this.tryPlayCustomClip('sfx/countdown', 0.85, value === 1 ? 1.12 : 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    // Classic arcade start lights: three identical crisp A4 beeps, then GO! an octave up.
    // "1" gets a touch more body so the anticipation peaks right before the launch.
    const pitch = 440;
    const emphasis = value === 1 ? 1.12 : 1.0;

    // Crisp square beep (the iconic start-light tone)
    this.triggerTone({
      type: 'square',
      freqStart: pitch,
      freqEnd: pitch,
      startTime: now,
      duration: 0.2,
      gain: 0.17 * emphasis,
      attack: 0.003,
      filterFreq: 3000,
      filterEndFreq: 1700,
      priority: PRIORITY_HIGH,
    });
    // Warm octave-down body so the beep has chest, not just bite
    this.triggerTone({
      type: 'triangle',
      freqStart: pitch * 0.5,
      freqEnd: pitch * 0.5,
      startTime: now,
      duration: 0.2,
      gain: 0.16 * emphasis,
      attack: 0.004,
      priority: PRIORITY_HIGH,
    });
    // Tiny transient tick so it reads instantly over the revving engine
    this.triggerNoise({
      startTime: now,
      duration: 0.03,
      gain: 0.06,
      filterType: 'highpass',
      freqStart: 3200,
      freqEnd: 3200,
      q: 0.8,
      priority: PRIORITY_MED,
    });
  }

  playRaceGo(): void {
    if (this.tryPlayCustomClip('sfx/race-go', 0.95, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    // Explosive low-end launch punch
    this.triggerTone({
      type: 'sine',
      freqStart: 165,
      freqEnd: 46,
      startTime: now,
      duration: 0.22,
      gain: 0.28,
      attack: 0.003,
      exponentialPitch: true,
      priority: PRIORITY_HIGH,
    });

    // GO! — the start-light tone jumps an octave (A5) and blooms into an A-major brass chord
    this.triggerTone({
      type: 'square',
      freqStart: 880,
      freqEnd: 880,
      startTime: now,
      duration: 0.62,
      gain: 0.16,
      attack: 0.003,
      filterFreq: 3600,
      filterEndFreq: 1500,
      priority: PRIORITY_HIGH,
    });
    const chord = [440, 554.37, 659.25, 1108.73];
    for (let i = 0; i < chord.length; i++) {
      const f = chord[i];
      this.triggerTone({
        type: 'sawtooth',
        freqStart: f * 0.97,
        freqEnd: f,
        startTime: now + 0.01 + i * 0.012,
        duration: 0.56,
        gain: i === 0 ? 0.13 : 0.1,
        attack: 0.012,
        filterFreq: 4200,
        filterEndFreq: 1400,
        priority: PRIORITY_HIGH,
      });
    }

    // Brief cheering crowd noise swell bursting on GO!
    this.triggerNoise({
      startTime: now + 0.01,
      duration: 0.52,
      gain: 0.145,
      attack: 0.085,
      filterType: 'bandpass',
      freqStart: 720,
      freqEnd: 2450,
      q: 1.1,
      priority: PRIORITY_MED,
    });
  }

  playLapComplete(lap: number): void {
    if (this.tryPlayCustomClip('sfx/lap-complete', 0.9, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    const notes = lap >= 2 ? [587.33, 739.99, 880.0, 1174.66] : [523.25, 659.25, 783.99, 1046.5];
    for (let i = 0; i < notes.length; i++) {
      const isLast = i === notes.length - 1;
      this.triggerTone({
        type: 'square',
        freqStart: notes[i],
        freqEnd: notes[i],
        startTime: now + i * 0.068,
        duration: isLast ? 0.34 : 0.09,
        gain: isLast ? 0.2 : 0.16,
        attack: 0.005,
        filterFreq: 3200,
        priority: PRIORITY_HIGH,
      });
    }
  }

  /**
   * Punchy ~1.2s brassy "FINAL LAP!" stinger.
   * Returns the stinger length in seconds so the music can hand off exactly when it ends.
   */
  playFinalLap(): number {
    if (this.tryPlayCustomClip('sfx/final-lap', 0.95, 1.0, PRIORITY_HIGH)) {
      return clamp(this.getCustomClipDuration('sfx/final-lap') ?? FINAL_LAP_STINGER_SEC, 0.6, 2.5);
    }

    const now = this.ctx.currentTime;
    // 1. Urgent rising siren swoop to grab attention
    this.triggerTone({
      type: 'sawtooth',
      freqStart: 330,
      freqEnd: 784,
      startTime: now,
      duration: 0.2,
      gain: 0.12,
      attack: 0.02,
      filterFreq: 2600,
      filterEndFreq: 3400,
      exponentialPitch: true,
      priority: PRIORITY_HIGH,
    });

    // 2. Brass pickup "da-da-da" (G4 - C5 - E5) with a square octave for arcade bite
    const pickups = [392.0, 523.25, 659.25];
    for (let i = 0; i < pickups.length; i++) {
      const t = now + 0.22 + i * 0.11;
      this.triggerTone({
        type: 'sawtooth',
        freqStart: pickups[i] * 0.985,
        freqEnd: pickups[i],
        startTime: t,
        duration: 0.1,
        gain: 0.16,
        attack: 0.008,
        filterFreq: 3400,
        filterEndFreq: 1500,
        priority: PRIORITY_HIGH,
      });
      this.triggerTone({
        type: 'square',
        freqStart: pickups[i] * 2,
        freqEnd: pickups[i] * 2,
        startTime: t,
        duration: 0.08,
        gain: 0.06,
        attack: 0.004,
        filterFreq: 3800,
        priority: PRIORITY_MED,
      });
    }

    // 3. Big held "DAAAA!" C-major brass chord (G5 - C6 - E6) over a low C punch
    const hitAt = now + 0.56;
    const holdDur = FINAL_LAP_STINGER_SEC - 0.56;
    const chord = [783.99, 1046.5, 1318.51];
    for (let i = 0; i < chord.length; i++) {
      this.triggerTone({
        type: i === 1 ? 'square' : 'sawtooth',
        freqStart: chord[i] * 0.98,
        freqEnd: chord[i] * 1.003,
        startTime: hitAt + i * 0.008,
        duration: holdDur,
        gain: i === 1 ? 0.1 : 0.13,
        attack: 0.014,
        filterFreq: 4400,
        filterEndFreq: 1700,
        priority: PRIORITY_HIGH,
      });
    }
    this.triggerTone({
      type: 'sine',
      freqStart: 196,
      freqEnd: 65.4,
      startTime: hitAt,
      duration: 0.3,
      gain: 0.26,
      attack: 0.003,
      exponentialPitch: true,
      priority: PRIORITY_HIGH,
    });
    // Cymbal crash on the downbeat
    this.triggerNoise({
      startTime: hitAt,
      duration: holdDur,
      gain: 0.08,
      filterType: 'highpass',
      freqStart: 5200,
      freqEnd: 3800,
      q: 0.7,
      priority: PRIORITY_MED,
    });
    return FINAL_LAP_STINGER_SEC;
  }

  playKartFinish(rank: number): void {
    const customKey = rank <= 3 ? 'sfx/finish-win' : 'sfx/finish';
    if (this.tryPlayCustomClip(customKey, 0.95, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    if (rank <= 3) {
      // Celebratory arcade victory sting
      const notes =
        rank === 1
          ? [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5]
          : [523.25, 659.25, 783.99, 1046.5];
      const offsets =
        rank === 1 ? [0, 0.08, 0.16, 0.26, 0.4, 0.49] : [0, 0.09, 0.18, 0.28];
      for (let i = 0; i < notes.length; i++) {
        const isLast = i === notes.length - 1;
        this.triggerTone({
          type: 'sawtooth',
          freqStart: notes[i],
          freqEnd: notes[i],
          startTime: now + offsets[i],
          duration: isLast ? 0.55 : 0.11,
          gain: isLast ? 0.2 : 0.15,
          attack: 0.006,
          filterFreq: 3400,
          priority: PRIORITY_HIGH,
        });
        if (isLast) {
          this.triggerTone({
            type: 'triangle',
            freqStart: notes[i] * 0.5,
            freqEnd: notes[i] * 0.5,
            startTime: now + offsets[i],
            duration: 0.58,
            gain: 0.17,
            attack: 0.008,
            priority: PRIORITY_HIGH,
          });
        }
      }
    } else {
      // Energetic completion cadence for non-podium finish
      const notes = [392.0, 440.0, 493.88, 523.25];
      for (let i = 0; i < notes.length; i++) {
        const isLast = i === notes.length - 1;
        this.triggerTone({
          type: 'triangle',
          freqStart: notes[i],
          freqEnd: notes[i],
          startTime: now + i * 0.095,
          duration: isLast ? 0.38 : 0.1,
          gain: 0.18,
          attack: 0.006,
          priority: PRIORITY_HIGH,
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 2. HOP, DRIFT TIER ORCHESTRA STABS, BOOST & SLIPSTREAM
  // ---------------------------------------------------------------------------

  playHop(volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (this.tryPlayCustomClip('sfx/hop', 0.75 * scale, 1.0, PRIORITY_MED)) return;

    this.withCue({ jitterCents: 35 }, () => {
      const now = this.ctx.currentTime;
      // Rubbery springy chirp: fast upward bend with a round body
      this.triggerTone({
        type: 'triangle',
        freqStart: 170,
        freqEnd: 470,
        startTime: now,
        duration: 0.08,
        gain: 0.21 * scale,
        attack: 0.003,
        exponentialPitch: true,
        priority: PRIORITY_MED,
      });
      // "Boing" overtone that bounces back down slightly
      this.triggerTone({
        type: 'sine',
        freqStart: 420,
        freqEnd: 690,
        startTime: now + 0.008,
        duration: 0.065,
        gain: 0.09 * scale,
        attack: 0.003,
        exponentialPitch: true,
        priority: PRIORITY_LOW,
      });
      // Tire-lift scuff
      this.triggerNoise({
        startTime: now,
        duration: 0.035,
        gain: 0.05 * scale,
        filterType: 'bandpass',
        freqStart: 1800,
        freqEnd: 900,
        q: 1.4,
        priority: PRIORITY_LOW,
      });
    });
  }

  /**
   * Escalating 3-tier drift orchestra stabs forming a IV -> V -> I cadence in A major:
   * Tier 1 = D major, Tier 2 = E major, Tier 3 = A major + octave sparkle glitter.
   */
  playDriftTierUp(tier: 1 | 2 | 3, volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (this.tryPlayCustomClip(`sfx/drift-tier-${tier}`, 0.85 * scale, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    const chords = [
      [587.33, 739.99, 880.0], // D5 F#5 A5
      [659.25, 830.61, 987.77], // E5 G#5 B5
      [880.0, 1108.73, 1318.51], // A5 C#6 E6
    ] as const;
    const chord = chords[tier - 1];
    const dur = 0.15 + tier * 0.045;
    const level = (0.085 + tier * 0.012) * scale;

    // Orchestra stab: brass root, square third, brass fifth — fast "hit" attack, quick bloom-off
    for (let i = 0; i < chord.length; i++) {
      this.triggerTone({
        type: i === 1 ? 'square' : 'sawtooth',
        freqStart: chord[i] * 0.985,
        freqEnd: chord[i],
        startTime: now + i * 0.004,
        duration: dur,
        gain: i === 0 ? level * 1.2 : level,
        attack: 0.004,
        filterFreq: 3800 + tier * 400,
        filterEndFreq: 1300,
        priority: PRIORITY_HIGH,
      });
    }
    // Low octave root gives the stab orchestral weight
    this.triggerTone({
      type: 'triangle',
      freqStart: chord[0] * 0.5,
      freqEnd: chord[0] * 0.5,
      startTime: now,
      duration: dur,
      gain: 0.12 * scale,
      attack: 0.004,
      priority: PRIORITY_MED,
    });
    // Spark sizzle (brighter per tier)
    this.triggerNoise({
      startTime: now,
      duration: 0.06 + tier * 0.012,
      gain: (0.05 + tier * 0.012) * scale,
      filterType: 'highpass',
      freqStart: 2600 + tier * 400,
      freqEnd: 5200,
      q: 0.9,
      priority: PRIORITY_LOW,
    });
    // Tier 3: euphoric two-note octave glitter on top
    if (tier === 3) {
      const glitter = [1760.0, 2637.02];
      for (let i = 0; i < glitter.length; i++) {
        this.triggerTone({
          type: 'sine',
          freqStart: glitter[i],
          freqEnd: glitter[i] * 1.012,
          startTime: now + 0.05 + i * 0.05,
          duration: 0.2,
          gain: 0.085 * scale,
          attack: 0.003,
          priority: PRIORITY_MED,
        });
      }
    }
  }

  /**
   * Ramp trick: bright pop + ascending sparkle arpeggio mid-air.
   * Successive tricks rotate the key upward so chained tricks feel fresh.
   */
  playTrick(trickCount = 0, volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (!this.allowCooldown('trick', 0.12)) return;
    if (this.tryPlayCustomClip('sfx/trick', 0.85 * scale, 1.0, PRIORITY_HIGH)) return;
    // Legacy custom-pack binding: trick cue historically played the Tier-2 drift clip
    if (this.tryPlayCustomClip('sfx/drift-tier-2', 0.85 * scale, 1.08, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    const shift = Math.pow(2, ([0, 2, 4] as const)[Math.abs(Math.floor(trickCount)) % 3] / 12);

    // Springy pop as the kart flips
    this.triggerTone({
      type: 'sine',
      freqStart: 420 * shift,
      freqEnd: 980 * shift,
      startTime: now,
      duration: 0.07,
      gain: 0.18 * scale,
      attack: 0.002,
      exponentialPitch: true,
      priority: PRIORITY_HIGH,
    });
    // Joyful ascending sparkle arpeggio (C6 E6 G6 C7)
    const arp = [1046.5, 1318.51, 1567.98, 2093.0];
    for (let i = 0; i < arp.length; i++) {
      const isLast = i === arp.length - 1;
      this.triggerTone({
        type: isLast ? 'sine' : 'triangle',
        freqStart: arp[i] * shift,
        freqEnd: arp[i] * shift * (isLast ? 1.012 : 1.0),
        startTime: now + 0.04 + i * 0.045,
        duration: isLast ? 0.24 : 0.1,
        gain: (isLast ? 0.13 : 0.11) * scale,
        attack: 0.003,
        priority: isLast ? PRIORITY_HIGH : PRIORITY_MED,
      });
    }
    // Airy whoosh of the spin
    this.triggerNoise({
      startTime: now,
      duration: 0.2,
      gain: 0.06 * scale,
      attack: 0.03,
      filterType: 'bandpass',
      freqStart: 1400,
      freqEnd: 4800,
      q: 1.6,
      priority: PRIORITY_LOW,
    });
  }

  playDriftRelease(tier: 1 | 2 | 3, volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (this.tryPlayCustomClip('sfx/drift-release', 0.85 * scale, 0.92 + tier * 0.08, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    // Snappy tire-hook launch chirp right into the full layered boost ignition
    this.triggerTone({
      type: 'triangle',
      freqStart: 230 + tier * 35,
      freqEnd: 510 + tier * 75,
      startTime: now,
      duration: 0.06,
      gain: 0.13 * scale,
      attack: 0.003,
      exponentialPitch: true,
      priority: PRIORITY_MED,
    });

    this.playBoost(tier, 'pad', scale * 0.96);
  }

  playBoost(
    tier: 1 | 2 | 3,
    source: 'pad' | 'item' | 'start' | 'ring' | 'shroom' | 'golden' | 'trick',
    volumeScale = 1.0
  ): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (!this.allowCooldown(`boost-${source}`, 0.07)) return;

    if (source === 'trick') {
      if (this.tryPlayCustomClip('sfx/trick-land', 0.9 * scale, 1.0, PRIORITY_HIGH)) return;
      if (this.tryPlayCustomClip('sfx/boost', 0.9 * scale, 0.94 + tier * 0.06, PRIORITY_HIGH)) return;
      this.playTrickLandingPunch(scale);
      return;
    }

    const customKey = source === 'golden' ? 'sfx/golden-boost' : 'sfx/boost';
    if (this.tryPlayCustomClip(customKey, 0.9 * scale, 0.94 + tier * 0.06, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    const dur = 0.28 + tier * 0.085;
    const tierMult = 0.9 + tier * 0.16;

    // Punchy sub-bass ignition thump
    this.triggerTone({
      type: 'sine',
      freqStart: 128 * (0.9 + tier * 0.11),
      freqEnd: 42,
      startTime: now,
      duration: 0.14 + tier * 0.025,
      gain: (0.24 + tier * 0.03) * scale,
      attack: 0.003,
      exponentialPitch: true,
      priority: PRIORITY_HIGH,
    });

    // Turbo jet whoosh (swept bandpass noise)
    this.triggerNoise({
      startTime: now,
      duration: dur,
      gain: (0.19 + tier * 0.03) * scale,
      filterType: 'bandpass',
      freqStart: 360 * tierMult,
      freqEnd: 3000 * tierMult,
      q: 1.5,
      priority: PRIORITY_HIGH,
    });

    // Energetic sweeping jet turbine harmonic
    this.triggerTone({
      type: 'sawtooth',
      freqStart: 185 * tierMult,
      freqEnd: 690 * tierMult,
      startTime: now,
      duration: dur * 0.85,
      gain: (0.135 + tier * 0.015) * scale,
      attack: 0.01,
      filterFreq: 3200,
      filterEndFreq: 1650,
      exponentialPitch: true,
      priority: PRIORITY_HIGH,
    });

    // Mega Nitro layers its own item-use discharge over the turbine, without a chime.
    if (source === 'item' && tier === 3) return;

    if (source === 'start' || source === 'golden') {
      const notes =
        source === 'golden'
          ? [783.99, 1046.5, 1567.98]
          : [523.25, 783.99, 1046.5];
      for (let i = 0; i < notes.length; i++) {
        this.triggerTone({
          type: i === notes.length - 1 ? 'sine' : 'square',
          freqStart: notes[i],
          freqEnd: notes[i] * (i === notes.length - 1 ? 1.015 : 1.0),
          startTime: now + i * 0.042,
          duration: i === notes.length - 1 ? 0.22 : 0.13,
          gain: 0.135 * scale,
          attack: 0.003,
          filterFreq: 3800,
          priority: PRIORITY_HIGH,
        });
      }
    } else if (tier >= 2) {
      const sparkleNotes =
        tier === 3 ? [1318.51, 1975.53] : [1046.5, 1567.98];
      for (let i = 0; i < sparkleNotes.length; i++) {
        this.triggerTone({
          type: 'sine',
          freqStart: sparkleNotes[i],
          freqEnd: sparkleNotes[i] * 1.014,
          startTime: now + 0.025 + i * 0.046,
          duration: 0.16 + tier * 0.025,
          gain: (0.095 + tier * 0.014) * scale,
          attack: 0.003,
          priority: PRIORITY_MED,
        });
      }
    }
  }

  playSlipstream(volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (this.tryPlayCustomClip('sfx/slipstream', 0.85 * scale, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    // Airy slipstream draft rush
    this.triggerNoise({
      startTime: now,
      duration: 0.34,
      gain: 0.16 * scale,
      filterType: 'bandpass',
      freqStart: 900,
      freqEnd: 3400,
      q: 2.5,
      priority: PRIORITY_MED,
    });
    // Crystalline ascending wind chimes
    const chimes = [1318.51, 1661.22, 1975.53];
    for (let i = 0; i < chimes.length; i++) {
      this.triggerTone({
        type: 'sine',
        freqStart: chimes[i],
        freqEnd: chimes[i] * 1.02,
        startTime: now + i * 0.05,
        duration: 0.24,
        gain: 0.12 * scale,
        attack: 0.004,
        priority: PRIORITY_HIGH,
      });
    }
  }

  /** Punchy mini-turbo kick when a trick lands clean. */
  private playTrickLandingPunch(scale: number): void {
    const now = this.ctx.currentTime;
    this.triggerTone({
      type: 'sine',
      freqStart: 155,
      freqEnd: 44,
      startTime: now,
      duration: 0.14,
      gain: 0.27 * scale,
      attack: 0.002,
      exponentialPitch: true,
      priority: PRIORITY_HIGH,
    });
    this.triggerNoise({
      startTime: now,
      duration: 0.24,
      gain: 0.15 * scale,
      filterType: 'bandpass',
      freqStart: 520,
      freqEnd: 2800,
      q: 1.4,
      priority: PRIORITY_HIGH,
    });
    this.triggerTone({
      type: 'sawtooth',
      freqStart: 210,
      freqEnd: 620,
      startTime: now,
      duration: 0.2,
      gain: 0.1 * scale,
      attack: 0.008,
      filterFreq: 2600,
      filterEndFreq: 1400,
      exponentialPitch: true,
      priority: PRIORITY_MED,
    });
    // "Nailed it" ding (E6 -> B6)
    const dings = [1318.51, 1975.53];
    for (let i = 0; i < dings.length; i++) {
      this.triggerTone({
        type: 'sine',
        freqStart: dings[i],
        freqEnd: dings[i],
        startTime: now + 0.03 + i * 0.05,
        duration: 0.14,
        gain: 0.1 * scale,
        attack: 0.003,
        priority: PRIORITY_MED,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 2b. INCOMING-THREAT LOCK-ON RADAR & ORBIT HUM
  // ---------------------------------------------------------------------------

  /**
   * One-shot acquisition alarm the moment a threat locks on (rising two-tone chirp).
   * `pan` places it on the side the threat is coming from.
   */
  playThreatLock(kind: ThreatRadarKind, pan = 0, volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (!this.allowCooldown('threat-lock', 0.35)) return;
    this.withCue({ pan: pan * 0.6 }, () => {
      if (this.tryPlayCustomClip('sfx/threat-lock', 0.85 * scale, 1.0, PRIORITY_HIGH)) return;
      const now = this.ctx.currentTime;
      const base = kind === 'pumpking' ? 523.25 : kind === 'loconut' ? 1046.5 : 880.0;
      const pair = [base, base * 1.335];
      for (let i = 0; i < pair.length; i++) {
        this.triggerTone({
          type: 'square',
          freqStart: pair[i],
          freqEnd: pair[i],
          startTime: now + i * 0.07,
          duration: 0.06,
          gain: 0.11 * scale,
          attack: 0.002,
          filterFreq: 3400,
          priority: PRIORITY_HIGH,
        });
      }
    });
  }

  /**
   * Single rhythmic radar warning beep. AudioEngine schedules these with a cadence that
   * accelerates as the threat closes; `urgency` (0..1) also raises pitch & brightness.
   * Loconut = crisp high double-pip, Pumpking = heavy low pulse, rear projectiles = mid pip.
   */
  playThreatBeep(kind: ThreatRadarKind, urgency: number, pan = 0, volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    const u = clamp01(urgency);
    this.withCue({ pan: pan * 0.6 }, () => {
      if (this.tryPlayCustomClip('sfx/threat-beep', 0.7 * scale, 1.0 + u * 0.12, PRIORITY_HIGH)) return;
      const now = this.ctx.currentTime;
      if (kind === 'pumpking') {
        // Heavy low "whomp" pulse that feels like something huge is coming
        this.triggerTone({
          type: 'sawtooth',
          freqStart: 196 * (1 + u * 0.12),
          freqEnd: 150,
          startTime: now,
          duration: 0.11,
          gain: (0.1 + u * 0.05) * scale,
          attack: 0.004,
          filterFreq: 900 + u * 700,
          filterEndFreq: 400,
          priority: PRIORITY_HIGH,
        });
        this.triggerTone({
          type: 'sine',
          freqStart: 98,
          freqEnd: 70,
          startTime: now,
          duration: 0.12,
          gain: (0.14 + u * 0.06) * scale,
          attack: 0.003,
          priority: PRIORITY_MED,
        });
        return;
      }
      const base = kind === 'loconut' ? 1318.51 : 987.77;
      const freq = base * (1 + u * 0.06);
      this.triggerTone({
        type: 'square',
        freqStart: freq,
        freqEnd: freq,
        startTime: now,
        duration: 0.05,
        gain: (0.075 + u * 0.04) * scale,
        attack: 0.002,
        filterFreq: 3000 + u * 1400,
        priority: PRIORITY_HIGH,
      });
      if (kind === 'loconut') {
        // Second pip a fifth below — the unmistakable "something is homing on you" pattern
        this.triggerTone({
          type: 'square',
          freqStart: freq * 0.75,
          freqEnd: freq * 0.75,
          startTime: now + 0.06,
          duration: 0.045,
          gain: (0.06 + u * 0.035) * scale,
          attack: 0.002,
          filterFreq: 2800 + u * 1200,
          priority: PRIORITY_HIGH,
        });
      }
    });
  }

  /** Soft whirring hum pulse while Triple Melons orbit the kart (quiet, low priority). */
  playOrbitHum(count: number, volumeScale = 1.0): void {
    const scale = clamp01(volumeScale) * clamp(count / 3, 0.34, 1);
    if (scale <= 0.01) return;
    const now = this.ctx.currentTime;
    this.triggerTone({
      type: 'triangle',
      freqStart: 220,
      freqEnd: 262,
      startTime: now,
      duration: 0.16,
      gain: 0.035 * scale,
      attack: 0.04,
      priority: PRIORITY_LOW,
    });
  }

  // ---------------------------------------------------------------------------
  // 3. ITEMS, ROULETTE, WEAPONS, EXPLOSIONS & SHIELDS
  // ---------------------------------------------------------------------------

  playItemRouletteStart(volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (this.tryPlayCustomClip('sfx/item-box', 0.85 * scale, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    this.triggerTone({
      type: 'square',
      freqStart: 587.33,
      freqEnd: 880.0,
      startTime: now,
      duration: 0.08,
      gain: 0.15 * scale,
      attack: 0.003,
      filterFreq: 3000,
      exponentialPitch: true,
      priority: PRIORITY_HIGH,
    });
    this.playRouletteTick(0, scale);
  }

  playRouletteTick(stepIndex: number, volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (!this.allowCooldown('roulette-tick', 0.055)) return;
    if (this.tryPlayCustomClip('sfx/roulette-tick', 0.55 * scale, 0.96 + (stepIndex % 5) * 0.04, PRIORITY_LOW)) {
      return;
    }

    const now = this.ctx.currentTime;
    const freqs = [660, 784, 880, 988, 1046.5];
    const f = freqs[Math.abs(stepIndex) % freqs.length];
    this.triggerTone({
      type: 'square',
      freqStart: f,
      freqEnd: f * 1.08,
      startTime: now,
      duration: 0.038,
      gain: 0.1 * scale,
      attack: 0.002,
      filterFreq: 2600,
      priority: PRIORITY_LOW,
    });
  }

  playItemRouletteLock(volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (this.tryPlayCustomClip('sfx/roulette-lock', 0.85 * scale, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    // Snappy mechanical slot-machine latch thump
    this.triggerTone({
      type: 'triangle',
      freqStart: 360,
      freqEnd: 175,
      startTime: now,
      duration: 0.042,
      gain: 0.14 * scale,
      attack: 0.002,
      exponentialPitch: true,
      priority: PRIORITY_MED,
    });
    // Rich major-triad sparkle chime lock-in (G5 - B5 - D6 - G6)
    const triad = [783.99, 987.77, 1174.66, 1567.98] as const;
    for (let i = 0; i < triad.length; i++) {
      const isTop = i === triad.length - 1;
      const type: OscillatorType = isTop ? 'sine' : i < 2 ? 'square' : 'triangle';
      this.triggerTone({
        type,
        freqStart: triad[i],
        freqEnd: isTop ? triad[i] * 1.012 : triad[i],
        startTime: now + i * 0.032,
        duration: isTop ? 0.28 : 0.095,
        gain: (isTop ? 0.185 : 0.145) * scale,
        attack: 0.003,
        filterFreq: type === 'square' ? 3600 : undefined,
        priority: PRIORITY_HIGH,
      });
    }
  }

  playItemUse(item: PowerupId, volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (item === 'tomato' && !this.allowCooldown('item-tomato', 0.03)) return;
    const jitter = item === 'tomato' ? 70 : item === 'greenMelon' ? 40 : 18;
    this.withCue({ jitterCents: jitter }, () => {
      if (this.tryPlayCustomClip(`sfx/item-${item}`, 0.85 * scale, 1.0, PRIORITY_MED)) return;
      if (this.tryPlayCustomClip('sfx/item-use', 0.8 * scale, 1.0, PRIORITY_MED)) return;
      this.playItemUseSynth(item, scale);
    });
  }

  private playItemUseSynth(item: PowerupId, scale: number): void {
    const now = this.ctx.currentTime;
    switch (item) {
      case 'boost1':
      case 'boost2': {
        // Cork-pop "fwip" — one pop for a single boost, two for a double
        const pops = item === 'boost1' ? 1 : 2;
        for (let i = 0; i < pops; i++) {
          const t = now + i * 0.075;
          this.triggerTone({
            type: 'sine',
            freqStart: 300 + i * 120,
            freqEnd: 920 + i * 220,
            startTime: t,
            duration: 0.065,
            gain: 0.16 * scale,
            attack: 0.002,
            exponentialPitch: true,
            priority: PRIORITY_MED,
          });
          this.triggerNoise({
            startTime: t,
            duration: 0.03,
            gain: 0.08 * scale,
            filterType: 'bandpass',
            freqStart: 2200,
            freqEnd: 1400,
            q: 1.6,
            priority: PRIORITY_LOW,
          });
        }
        break;
      }
      case 'boost3': {
        // Twin ignition snaps cut down through the rising boost turbine.
        for (let i = 0; i < 2; i++) {
          this.triggerTone({
            type: 'sawtooth',
            freqStart: 1480 + i * 460,
            freqEnd: 95,
            startTime: now + i * 0.075,
            duration: i === 0 ? 0.085 : 0.19,
            gain: 0.14 * scale,
            attack: 0.002,
            filterFreq: 3600,
            filterEndFreq: 720,
            exponentialPitch: true,
            priority: PRIORITY_HIGH,
          });
        }
        this.triggerNoise({
          startTime: now + 0.075,
          duration: 0.42,
          gain: 0.2 * scale,
          filterType: 'bandpass',
          freqStart: 5600,
          freqEnd: 480,
          q: 2.4,
          priority: PRIORITY_MED,
        });
        break;
      }
      case 'greenMelon': {
        // Hollow bouncy melon "plonk" as it leaves the kart
        this.triggerTone({
          type: 'sine',
          freqStart: 540,
          freqEnd: 210,
          startTime: now,
          duration: 0.095,
          gain: 0.2 * scale,
          attack: 0.002,
          exponentialPitch: true,
          priority: PRIORITY_MED,
        });
        this.triggerTone({
          type: 'triangle',
          freqStart: 270,
          freqEnd: 190,
          startTime: now,
          duration: 0.07,
          gain: 0.11 * scale,
          attack: 0.002,
          priority: PRIORITY_LOW,
        });
        this.triggerNoise({
          startTime: now,
          duration: 0.025,
          gain: 0.07 * scale,
          filterType: 'lowpass',
          freqStart: 1400,
          freqEnd: 900,
          q: 0.8,
          priority: PRIORITY_LOW,
        });
        break;
      }
      case 'tripleMelon': {
        // Three melons spin up into orbit: whirling ascending triad + a hum swell
        const spin = [392.0, 493.88, 587.33];
        for (let i = 0; i < spin.length; i++) {
          this.triggerTone({
            type: 'triangle',
            freqStart: spin[i] * 0.94,
            freqEnd: spin[i] * 1.04,
            startTime: now + i * 0.055,
            duration: 0.07,
            gain: 0.13 * scale,
            attack: 0.003,
            priority: PRIORITY_MED,
          });
        }
        this.triggerTone({
          type: 'sine',
          freqStart: 180,
          freqEnd: 246,
          startTime: now,
          duration: 0.36,
          gain: 0.1 * scale,
          attack: 0.12,
          priority: PRIORITY_LOW,
        });
        break;
      }
      case 'pineapple': {
        // Lob arc "whomp" upward + sizzling fuse
        this.triggerTone({
          type: 'triangle',
          freqStart: 170,
          freqEnd: 430,
          startTime: now,
          duration: 0.15,
          gain: 0.19 * scale,
          attack: 0.004,
          exponentialPitch: true,
          priority: PRIORITY_MED,
        });
        this.triggerTone({
          type: 'sine',
          freqStart: 110,
          freqEnd: 70,
          startTime: now,
          duration: 0.09,
          gain: 0.16 * scale,
          attack: 0.003,
          priority: PRIORITY_LOW,
        });
        this.triggerNoise({
          startTime: now + 0.03,
          duration: 0.28,
          gain: 0.07 * scale,
          attack: 0.02,
          filterType: 'highpass',
          freqStart: 3600,
          freqEnd: 5400,
          q: 1.0,
          priority: PRIORITY_LOW,
        });
        break;
      }
      case 'gelato': {
        // Wet glossy splat dropped behind
        this.triggerNoise({
          startTime: now,
          duration: 0.16,
          gain: 0.15 * scale,
          filterType: 'bandpass',
          freqStart: 1100,
          freqEnd: 280,
          q: 1.3,
          priority: PRIORITY_MED,
        });
        this.triggerTone({
          type: 'sine',
          freqStart: 620,
          freqEnd: 150,
          startTime: now,
          duration: 0.14,
          gain: 0.15 * scale,
          attack: 0.003,
          exponentialPitch: true,
          priority: PRIORITY_MED,
        });
        this.triggerTone({
          type: 'sine',
          freqStart: 1250,
          freqEnd: 1580,
          startTime: now + 0.07,
          duration: 0.08,
          gain: 0.06 * scale,
          attack: 0.003,
          priority: PRIORITY_LOW,
        });
        break;
      }
      case 'loconut': {
        // Lock-on chirps then a rocket launch whoosh
        const lock = [880, 1174.66, 1567.98];
        for (let i = 0; i < lock.length; i++) {
          this.triggerTone({
            type: 'square',
            freqStart: lock[i],
            freqEnd: lock[i],
            startTime: now + i * 0.04,
            duration: 0.045,
            gain: 0.1 * scale,
            attack: 0.002,
            filterFreq: 3200,
            priority: PRIORITY_MED,
          });
        }
        this.triggerTone({
          type: 'sawtooth',
          freqStart: 190,
          freqEnd: 720,
          startTime: now + 0.12,
          duration: 0.26,
          gain: 0.11 * scale,
          attack: 0.01,
          filterFreq: 2000,
          filterEndFreq: 1200,
          exponentialPitch: true,
          priority: PRIORITY_MED,
        });
        this.triggerNoise({
          startTime: now + 0.12,
          duration: 0.3,
          gain: 0.1 * scale,
          attack: 0.03,
          filterType: 'bandpass',
          freqStart: 1100,
          freqEnd: 3200,
          q: 1.3,
          priority: PRIORITY_LOW,
        });
        break;
      }
      case 'pumpking': {
        // Heavy royal rumble: sub drop + growling detuned low saws + a dark minor brass crown
        this.triggerTone({
          type: 'sine',
          freqStart: 72,
          freqEnd: 46,
          startTime: now,
          duration: 0.62,
          gain: 0.26 * scale,
          attack: 0.02,
          priority: PRIORITY_HIGH,
        });
        this.triggerTone({
          type: 'sawtooth',
          freqStart: 110,
          freqEnd: 98,
          startTime: now,
          duration: 0.55,
          gain: 0.12 * scale,
          attack: 0.03,
          filterFreq: 620,
          filterEndFreq: 220,
          priority: PRIORITY_MED,
        });
        this.triggerNoise({
          startTime: now,
          duration: 0.6,
          gain: 0.14 * scale,
          attack: 0.05,
          filterType: 'lowpass',
          freqStart: 340,
          freqEnd: 140,
          q: 0.9,
          priority: PRIORITY_MED,
        });
        const crown = [220, 261.63, 329.63];
        for (let i = 0; i < crown.length; i++) {
          this.triggerTone({
            type: 'sawtooth',
            freqStart: crown[i],
            freqEnd: crown[i] * 0.97,
            startTime: now + 0.04 + i * 0.03,
            duration: 0.28,
            gain: 0.07 * scale,
            attack: 0.01,
            filterFreq: 1600,
            filterEndFreq: 700,
            priority: PRIORITY_LOW,
          });
        }
        break;
      }
      case 'tomato': {
        // Rapid-fire juicy pop (jittered per shot so bursts never sound machine-gunned)
        this.triggerTone({
          type: 'sine',
          freqStart: 920,
          freqEnd: 250,
          startTime: now,
          duration: 0.04,
          gain: 0.15 * scale,
          attack: 0.001,
          exponentialPitch: true,
          priority: PRIORITY_MED,
        });
        this.triggerNoise({
          startTime: now,
          duration: 0.025,
          gain: 0.08 * scale,
          filterType: 'bandpass',
          freqStart: 2400,
          freqEnd: 1200,
          q: 1.5,
          priority: PRIORITY_LOW,
        });
        break;
      }
      case 'beetablokka': {
        // Spring "boing-oing" then a shimmering shield-up ring
        this.triggerTone({
          type: 'triangle',
          freqStart: 280,
          freqEnd: 760,
          startTime: now,
          duration: 0.1,
          gain: 0.17 * scale,
          attack: 0.003,
          exponentialPitch: true,
          priority: PRIORITY_HIGH,
        });
        this.triggerTone({
          type: 'triangle',
          freqStart: 760,
          freqEnd: 540,
          startTime: now + 0.1,
          duration: 0.1,
          gain: 0.12 * scale,
          attack: 0.003,
          priority: PRIORITY_MED,
        });
        const ring = [1318.51, 1661.22];
        for (let i = 0; i < ring.length; i++) {
          this.triggerTone({
            type: 'sine',
            freqStart: ring[i],
            freqEnd: ring[i] * 1.01,
            startTime: now + 0.12 + i * 0.04,
            duration: 0.26,
            gain: 0.09 * scale,
            attack: 0.006,
            priority: PRIORITY_MED,
          });
        }
        break;
      }
    }
  }

  playMelonBounce(volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (!this.allowCooldown('melon-bounce', 0.065)) return;
    this.withCue({ jitterCents: 60 }, () => this.playMelonBounceInner(scale));
  }

  private playMelonBounceInner(scale: number): void {
    if (this.tryPlayCustomClip('sfx/melon-bounce', 0.8 * scale, 1.0, PRIORITY_MED)) return;

    const now = this.ctx.currentTime;
    // Hollow rubbery melon ricochet ping
    this.triggerTone({
      type: 'sine',
      freqStart: 340,
      freqEnd: 690,
      startTime: now,
      duration: 0.095,
      gain: 0.21 * scale,
      attack: 0.003,
      exponentialPitch: true,
      priority: PRIORITY_MED,
    });
    this.triggerTone({
      type: 'triangle',
      freqStart: 220,
      freqEnd: 165,
      startTime: now,
      duration: 0.06,
      gain: 0.12 * scale,
      attack: 0.002,
      priority: PRIORITY_LOW,
    });
  }

  playExplosion(radius = 8, volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (!this.allowCooldown('explosion', 0.08)) return;
    this.withCue({ jitterCents: 40 }, () => {
      if (this.tryPlayCustomClip('sfx/explosion', 0.95 * scale, 1.0, PRIORITY_HIGH)) return;

      const now = this.ctx.currentTime;
      const sizeMult = clamp(radius / 8, 0.75, 1.45);
      const dur = 0.4 * sizeMult;

      // Initial crack: the sharp transient that makes a blast feel punchy, not mushy
      this.triggerNoise({
        startTime: now,
        duration: 0.06,
        gain: 0.22 * scale,
        filterType: 'bandpass',
        freqStart: 2600,
        freqEnd: 900,
        q: 0.9,
        priority: PRIORITY_HIGH,
      });
      // Deep sub-bass boom
      this.triggerTone({
        type: 'sine',
        freqStart: 130,
        freqEnd: 30,
        startTime: now,
        duration: dur,
        gain: 0.34 * scale,
        attack: 0.003,
        exponentialPitch: true,
        priority: PRIORITY_HIGH,
      });
      // Rolling lowpass-swept body with a long, dark tail
      this.triggerNoise({
        startTime: now + 0.01,
        duration: dur * 1.35,
        gain: 0.26 * scale,
        attack: 0.01,
        filterType: 'lowpass',
        freqStart: 2000,
        freqEnd: 110,
        q: 1.2,
        priority: PRIORITY_HIGH,
      });
    });
  }

  playShieldBlock(volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (this.tryPlayCustomClip('sfx/shield-block', 0.9 * scale, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    // Spring recoil "doing!" as the shield throws the hit back
    this.triggerTone({
      type: 'triangle',
      freqStart: 620,
      freqEnd: 290,
      startTime: now,
      duration: 0.12,
      gain: 0.13 * scale,
      attack: 0.002,
      exponentialPitch: true,
      priority: PRIORITY_MED,
    });
    // Beeta-Blokka metallic crystal deflection ping
    this.triggerTone({
      type: 'triangle',
      freqStart: 987.77,
      freqEnd: 1174.66,
      startTime: now,
      duration: 0.24,
      gain: 0.2 * scale,
      attack: 0.003,
      priority: PRIORITY_HIGH,
    });
    this.triggerTone({
      type: 'sine',
      freqStart: 1479.98,
      freqEnd: 1975.53,
      startTime: now + 0.015,
      duration: 0.26,
      gain: 0.14 * scale,
      attack: 0.003,
      priority: PRIORITY_HIGH,
    });
  }

  playItemHit(kind: ProjectileKind | PowerupId, volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (!this.allowCooldown('item-hit', 0.07)) return;
    this.withCue({ jitterCents: 30 }, () => this.playItemHitInner(kind, scale));
  }

  private playItemHitInner(kind: ProjectileKind | PowerupId, scale: number): void {
    if (this.tryPlayCustomClip('sfx/item-hit', 0.9 * scale, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    if (kind === 'gelato') {
      // Slipped on gelato: wet splat + wobbly spin-out slide whistle
      this.triggerNoise({
        startTime: now,
        duration: 0.14,
        gain: 0.16 * scale,
        filterType: 'bandpass',
        freqStart: 1000,
        freqEnd: 260,
        q: 1.3,
        priority: PRIORITY_HIGH,
      });
      this.triggerTone({
        type: 'sine',
        freqStart: 880,
        freqEnd: 330,
        startTime: now + 0.03,
        duration: 0.32,
        gain: 0.13 * scale,
        attack: 0.01,
        priority: PRIORITY_MED,
      });
      return;
    }
    if (kind === 'pumpking') {
      // Flattened by the Pumpking: heavy crunch + squash boing
      this.triggerTone({
        type: 'sine',
        freqStart: 110,
        freqEnd: 36,
        startTime: now,
        duration: 0.24,
        gain: 0.3 * scale,
        attack: 0.002,
        exponentialPitch: true,
        priority: PRIORITY_HIGH,
      });
      this.triggerNoise({
        startTime: now,
        duration: 0.18,
        gain: 0.2 * scale,
        filterType: 'lowpass',
        freqStart: 1400,
        freqEnd: 180,
        q: 1.0,
        priority: PRIORITY_HIGH,
      });
      this.triggerTone({
        type: 'triangle',
        freqStart: 160,
        freqEnd: 420,
        startTime: now + 0.12,
        duration: 0.14,
        gain: 0.12 * scale,
        attack: 0.004,
        exponentialPitch: true,
        priority: PRIORITY_MED,
      });
      return;
    }
    // Classic arcade spinout bonk
    this.triggerTone({
      type: 'sawtooth',
      freqStart: 460,
      freqEnd: 115,
      startTime: now,
      duration: 0.22,
      gain: 0.21 * scale,
      attack: 0.004,
      filterFreq: 1800,
      filterEndFreq: 420,
      exponentialPitch: true,
      priority: PRIORITY_HIGH,
    });
    this.triggerTone({
      type: 'triangle',
      freqStart: 270,
      freqEnd: 92,
      startTime: now + 0.06,
      duration: 0.2,
      gain: 0.18 * scale,
      attack: 0.004,
      exponentialPitch: true,
      priority: PRIORITY_MED,
    });
    if (kind === 'greenMelon') {
      this.playMelonBounce(scale * 0.8);
    }
  }

  // ---------------------------------------------------------------------------
  // 4. RINGS, 6-CHAIN BONUS & GOLDEN SHROOM
  // ---------------------------------------------------------------------------

  playRingCollect(chain: number, volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    const clampedChain = clamp(Math.floor(chain), 1, RING_CHAIN_FREQS.length);
    const rate = 0.94 + (clampedChain - 1) * 0.08;
    if (this.tryPlayCustomClip('sfx/ring', 0.85 * scale, rate, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    const baseFreq = RING_CHAIN_FREQS[clampedChain - 1];

    // Sparkling dual-chime ring ping rising cleanly across chain 1..6
    this.triggerTone({
      type: 'sine',
      freqStart: baseFreq,
      freqEnd: baseFreq * 1.01,
      startTime: now,
      duration: 0.14,
      gain: 0.17 * scale,
      attack: 0.003,
      priority: PRIORITY_HIGH,
    });
    this.triggerTone({
      type: 'triangle',
      freqStart: baseFreq * 1.5,
      freqEnd: baseFreq * 1.5,
      startTime: now + 0.042,
      duration: 0.19,
      gain: 0.14 * scale,
      attack: 0.003,
      priority: PRIORITY_MED,
    });
    // Ladder peak: the 6th ring rings out an octave sparkle on top
    if (clampedChain >= RING_CHAIN_FREQS.length) {
      this.triggerTone({
        type: 'sine',
        freqStart: baseFreq * 2,
        freqEnd: baseFreq * 2 * 1.012,
        startTime: now + 0.08,
        duration: 0.28,
        gain: 0.1 * scale,
        attack: 0.003,
        priority: PRIORITY_MED,
      });
    }
  }

  playRingChainBonus(volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (this.tryPlayCustomClip('sfx/ring-bonus', 0.9 * scale, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    // Sparkling 6-chain bonus arpeggio fanfare
    const arp = [1046.5, 1318.51, 1567.98, 2093.0];
    for (let i = 0; i < arp.length; i++) {
      this.triggerTone({
        type: 'triangle',
        freqStart: arp[i],
        freqEnd: arp[i],
        startTime: now + i * 0.045,
        duration: i === arp.length - 1 ? 0.34 : 0.11,
        gain: 0.16 * scale,
        attack: 0.003,
        priority: PRIORITY_HIGH,
      });
    }
  }

  playGoldenShroomCollect(volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (this.tryPlayCustomClip('sfx/golden-shroom', 0.92 * scale, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    // Magical shimmering major-9th bell chime
    const notes = [698.46, 880.0, 1046.5, 1567.98];
    for (let i = 0; i < notes.length; i++) {
      this.triggerTone({
        type: i % 2 === 0 ? 'triangle' : 'sine',
        freqStart: notes[i],
        freqEnd: notes[i] * 1.015,
        startTime: now + i * 0.042,
        duration: 0.32,
        gain: 0.15 * scale,
        attack: 0.004,
        priority: PRIORITY_HIGH,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 5. COLLISIONS, PITFALL TOW & CANNON LAUNCH
  // ---------------------------------------------------------------------------

  /**
   * Wall contact. Sim intensity is |normal velocity| / 28 clamped to [0.18, 1]:
   * >= WALL_HEAVY_THRESHOLD reads as a heavy head-on THUD (sub + crunch + plastic knock);
   * below it, a lighter glancing rub/scrape (gritty bandpassed noise, no sub).
   */
  playWallHit(intensity = 0.7, volumeScale = 1.0): void {
    const heavy = intensity >= WALL_HEAVY_THRESHOLD;
    const scale = Math.min(1, clamp01(volumeScale) * clamp(intensity, 0.25, 1.25));
    if (scale <= 0.02) return;
    if (!this.allowCooldown('wall-hit', heavy ? 0.09 : 0.12)) return;

    this.withCue({ jitterCents: 45 }, () => {
      if (!heavy && this.tryPlayCustomClip('sfx/wall-scrape', 0.75 * scale, 1.0, PRIORITY_LOW)) return;
      if (this.tryPlayCustomClip('sfx/wall-hit', 0.8 * scale, heavy ? 1.0 : 1.15, PRIORITY_MED)) return;

      const now = this.ctx.currentTime;
      if (heavy) {
        this.triggerTone({
          type: 'sine',
          freqStart: 150,
          freqEnd: 40,
          startTime: now,
          duration: 0.16,
          gain: 0.3 * scale,
          attack: 0.002,
          exponentialPitch: true,
          priority: PRIORITY_MED,
        });
        this.triggerNoise({
          startTime: now,
          duration: 0.12,
          gain: 0.18 * scale,
          filterType: 'lowpass',
          freqStart: 1600,
          freqEnd: 220,
          q: 1.1,
          priority: PRIORITY_MED,
        });
        // Hollow plastic bumper knock
        this.triggerTone({
          type: 'triangle',
          freqStart: 330,
          freqEnd: 180,
          startTime: now,
          duration: 0.06,
          gain: 0.12 * scale,
          attack: 0.002,
          exponentialPitch: true,
          priority: PRIORITY_LOW,
        });
      } else {
        // Glancing rub: short gritty scrape with a faint squeak, no low-end thump
        this.triggerNoise({
          startTime: now,
          duration: 0.14,
          gain: 0.11 * scale,
          attack: 0.008,
          filterType: 'bandpass',
          freqStart: 2100,
          freqEnd: 1100,
          q: 2.2,
          priority: PRIORITY_LOW,
        });
        this.triggerTone({
          type: 'triangle',
          freqStart: 720,
          freqEnd: 640,
          startTime: now + 0.01,
          duration: 0.07,
          gain: 0.045 * scale,
          attack: 0.006,
          priority: PRIORITY_LOW,
        });
      }
    });
  }

  playKartBump(volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (!this.allowCooldown('kart-bump', 0.085)) return;
    this.withCue({ jitterCents: 55 }, () => this.playKartBumpInner(scale));
  }

  private playKartBumpInner(scale: number): void {
    if (this.tryPlayCustomClip('sfx/kart-bump', 0.78 * scale, 1.0, PRIORITY_MED)) return;

    const now = this.ctx.currentTime;
    this.triggerTone({
      type: 'triangle',
      freqStart: 230,
      freqEnd: 105,
      startTime: now,
      duration: 0.09,
      gain: 0.2 * scale,
      attack: 0.003,
      exponentialPitch: true,
      priority: PRIORITY_MED,
    });
    this.triggerNoise({
      startTime: now,
      duration: 0.04,
      gain: 0.09 * scale,
      filterType: 'bandpass',
      freqStart: 1400,
      freqEnd: 700,
      q: 2.0,
      priority: PRIORITY_LOW,
    });
  }

  playPitfallRespawn(volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (this.tryPlayCustomClip('sfx/pitfall', 0.85 * scale, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    // Descending fall whistle
    this.triggerTone({
      type: 'sine',
      freqStart: 920,
      freqEnd: 240,
      startTime: now,
      duration: 0.34,
      gain: 0.18 * scale,
      attack: 0.01,
      exponentialPitch: true,
      priority: PRIORITY_HIGH,
    });
    // Quick rescue tow-up chirp
    this.triggerTone({
      type: 'triangle',
      freqStart: 360,
      freqEnd: 740,
      startTime: now + 0.32,
      duration: 0.18,
      gain: 0.14 * scale,
      attack: 0.008,
      exponentialPitch: true,
      priority: PRIORITY_MED,
    });
  }

  playCannonLaunch(volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (this.tryPlayCustomClip('sfx/cannon', 0.95 * scale, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    // Deep cannon blast
    this.triggerTone({
      type: 'sine',
      freqStart: 160,
      freqEnd: 34,
      startTime: now,
      duration: 0.28,
      gain: 0.32 * scale,
      attack: 0.004,
      exponentialPitch: true,
      priority: PRIORITY_HIGH,
    });
    this.triggerNoise({
      startTime: now,
      duration: 0.26,
      gain: 0.24 * scale,
      filterType: 'lowpass',
      freqStart: 1900,
      freqEnd: 220,
      q: 1.3,
      priority: PRIORITY_HIGH,
    });
    // Soaring flight whistle
    this.triggerTone({
      type: 'triangle',
      freqStart: 320,
      freqEnd: 1180,
      startTime: now + 0.04,
      duration: 0.38,
      gain: 0.13 * scale,
      attack: 0.015,
      exponentialPitch: true,
      priority: PRIORITY_MED,
    });
  }

  // ---------------------------------------------------------------------------
  // 6. BATTLE & MISSION EVENTS
  // ---------------------------------------------------------------------------

  playBattleHit(remainingHp: number, volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (!this.allowCooldown('battle-hit', 0.06)) return;
    if (this.tryPlayCustomClip('sfx/battle-hit', 0.9 * scale, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    const urgency = remainingHp <= 1 ? 0.85 : 1.0;
    this.triggerTone({
      type: 'sawtooth',
      freqStart: 380 * urgency,
      freqEnd: 95,
      startTime: now,
      duration: 0.19,
      gain: 0.22 * scale,
      attack: 0.003,
      filterFreq: 2100,
      exponentialPitch: true,
      priority: PRIORITY_HIGH,
    });
    this.triggerNoise({
      startTime: now,
      duration: 0.11,
      gain: 0.18 * scale,
      filterType: 'bandpass',
      freqStart: 1500,
      freqEnd: 400,
      q: 1.4,
      priority: PRIORITY_MED,
    });
  }

  playBattleKO(volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (this.tryPlayCustomClip('sfx/battle-ko', 0.95 * scale, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    // Dramatic knockout boom + 3-note victory bell
    this.triggerTone({
      type: 'sine',
      freqStart: 150,
      freqEnd: 32,
      startTime: now,
      duration: 0.32,
      gain: 0.28 * scale,
      attack: 0.004,
      exponentialPitch: true,
      priority: PRIORITY_HIGH,
    });
    const bell = [659.25, 830.61, 987.77];
    for (let i = 0; i < bell.length; i++) {
      this.triggerTone({
        type: 'square',
        freqStart: bell[i],
        freqEnd: bell[i],
        startTime: now + 0.05 + i * 0.065,
        duration: i === 2 ? 0.3 : 0.09,
        gain: 0.16 * scale,
        attack: 0.004,
        filterFreq: 3400,
        priority: PRIORITY_HIGH,
      });
    }
  }

  playRelicSteal(volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (this.tryPlayCustomClip('sfx/relic-steal', 0.9 * scale, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    const sweep = [587.33, 739.99, 880.0, 1174.66];
    for (let i = 0; i < sweep.length; i++) {
      this.triggerTone({
        type: 'triangle',
        freqStart: sweep[i],
        freqEnd: sweep[i],
        startTime: now + i * 0.04,
        duration: 0.16,
        gain: 0.16 * scale,
        attack: 0.003,
        priority: PRIORITY_HIGH,
      });
    }
  }

  playGlovePunch(hit: boolean, volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (this.tryPlayCustomClip(hit ? 'sfx/glove-hit' : 'sfx/glove-swing', 0.9 * scale, 1.0, PRIORITY_HIGH)) {
      return;
    }

    const now = this.ctx.currentTime;
    if (hit) {
      // Heavy arcade Power-Glove WHAM!
      this.triggerTone({
        type: 'sine',
        freqStart: 210,
        freqEnd: 46,
        startTime: now,
        duration: 0.18,
        gain: 0.3 * scale,
        attack: 0.002,
        exponentialPitch: true,
        priority: PRIORITY_HIGH,
      });
      this.triggerNoise({
        startTime: now,
        duration: 0.13,
        gain: 0.24 * scale,
        filterType: 'bandpass',
        freqStart: 2200,
        freqEnd: 450,
        q: 1.2,
        priority: PRIORITY_HIGH,
      });
      this.triggerTone({
        type: 'square',
        freqStart: 540,
        freqEnd: 880,
        startTime: now + 0.015,
        duration: 0.09,
        gain: 0.13 * scale,
        attack: 0.002,
        filterFreq: 3200,
        priority: PRIORITY_MED,
      });
    } else {
      // Fast punch air whoosh
      this.triggerNoise({
        startTime: now,
        duration: 0.11,
        gain: 0.15 * scale,
        filterType: 'bandpass',
        freqStart: 1050,
        freqEnd: 320,
        q: 2.0,
        priority: PRIORITY_MED,
      });
    }
  }

  playMissionProgress(current: number, target: number): void {
    const ratio = clamp01(target > 0 ? current / target : 0.5);
    if (this.tryPlayCustomClip('sfx/mission-progress', 0.85, 0.9 + ratio * 0.3, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    const base = 523.25 * Math.pow(2, ratio * 0.75);
    this.triggerTone({
      type: 'triangle',
      freqStart: base,
      freqEnd: base * 1.25,
      startTime: now,
      duration: 0.12,
      gain: 0.18,
      attack: 0.003,
      priority: PRIORITY_HIGH,
    });
    this.triggerTone({
      type: 'sine',
      freqStart: base * 1.5,
      freqEnd: base * 1.5,
      startTime: now + 0.05,
      duration: 0.16,
      gain: 0.13,
      attack: 0.003,
      priority: PRIORITY_MED,
    });
  }

  playMissionComplete(medal: TrophyRank): void {
    if (this.tryPlayCustomClip('sfx/mission-complete', 0.95, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    const highFlourish = medal === 'gold' || medal === 'master';
    const notes = highFlourish
      ? [523.25, 659.25, 783.99, 1046.5, 1318.51]
      : [523.25, 659.25, 783.99, 1046.5];
    for (let i = 0; i < notes.length; i++) {
      const isLast = i === notes.length - 1;
      this.triggerTone({
        type: 'sawtooth',
        freqStart: notes[i],
        freqEnd: notes[i],
        startTime: now + i * 0.075,
        duration: isLast ? 0.48 : 0.1,
        gain: isLast ? 0.19 : 0.15,
        attack: 0.005,
        filterFreq: 3500,
        priority: PRIORITY_HIGH,
      });
    }
  }

  playMissionFail(): void {
    if (this.tryPlayCustomClip('sfx/mission-fail', 0.9, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    // Classic retro chromatic descending fail sting
    const notes = [311.13, 293.66, 277.18, 261.63];
    const offsets = [0, 0.14, 0.28, 0.42];
    for (let i = 0; i < notes.length; i++) {
      const isLast = i === notes.length - 1;
      this.triggerTone({
        type: 'sawtooth',
        freqStart: notes[i],
        freqEnd: isLast ? notes[i] * 0.94 : notes[i],
        startTime: now + offsets[i],
        duration: isLast ? 0.48 : 0.13,
        gain: 0.17,
        attack: 0.008,
        filterFreq: 1400,
        filterEndFreq: 750,
        priority: PRIORITY_HIGH,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 7. EXPRESSIVE POLISH CUES (LANDING, GEAR UPSHIFT, OVERTAKE)
  // ---------------------------------------------------------------------------

  playLandingThump(intensity = 0.7, volumeScale = 1.0): void {
    const scale = clamp01(volumeScale) * clamp(intensity, 0.25, 1.2);
    if (scale <= 0.02) return;
    if (!this.allowCooldown('landing-thump', 0.14)) return;
    if (this.tryPlayCustomClip('sfx/landing', 0.75 * Math.min(1, scale), 1.0, PRIORITY_MED)) return;

    const now = this.ctx.currentTime;
    const clamped = Math.min(1, scale);
    // Crisp rubbery suspension landing thud
    this.triggerTone({
      type: 'sine',
      freqStart: 132,
      freqEnd: 46,
      startTime: now,
      duration: 0.095,
      gain: 0.23 * clamped,
      attack: 0.003,
      exponentialPitch: true,
      priority: PRIORITY_MED,
    });
    // Suspension spring rebound body
    this.triggerTone({
      type: 'triangle',
      freqStart: 195,
      freqEnd: 112,
      startTime: now + 0.006,
      duration: 0.072,
      gain: 0.125 * clamped,
      attack: 0.003,
      exponentialPitch: true,
      priority: PRIORITY_LOW,
    });
    // Subtle tire-slap road puff
    this.triggerNoise({
      startTime: now,
      duration: 0.052,
      gain: 0.09 * clamped,
      filterType: 'lowpass',
      freqStart: 880,
      freqEnd: 250,
      q: 1.0,
      priority: PRIORITY_LOW,
    });
  }

  playGearUpshift(gear: number, volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (!this.allowCooldown('gear-upshift', 0.28)) return;
    const safeGear = clamp(Math.floor(gear), 1, 7);
    if (this.tryPlayCustomClip('sfx/gear-upshift', 0.45 * scale, 0.94 + safeGear * 0.03, PRIORITY_LOW)) {
      return;
    }

    this.withCue({ jitterCents: 60 }, () => {
      const now = this.ctx.currentTime;
      // Crisp exhaust pop on the upshift; high gears add a second "pop-pop" crackle
      const pops = safeGear >= 5 ? 2 : 1;
      const level = (0.75 + safeGear * 0.04) * scale;
      for (let i = 0; i < pops; i++) {
        const t = now + i * 0.065;
        const sub = i === 0 ? 1 : 0.65;
        this.triggerNoise({
          startTime: t,
          duration: 0.04,
          gain: 0.09 * level * sub,
          filterType: 'bandpass',
          freqStart: 1250 + safeGear * 60,
          freqEnd: 700,
          q: 1.4,
          priority: PRIORITY_LOW,
        });
        this.triggerTone({
          type: 'sine',
          freqStart: 135,
          freqEnd: 54,
          startTime: t,
          duration: 0.06,
          gain: 0.12 * level * sub,
          attack: 0.002,
          exponentialPitch: true,
          priority: PRIORITY_LOW,
        });
      }
    });
  }

  playOvertakeWhoosh(rank: number, volumeScale = 1.0): void {
    const scale = clamp01(volumeScale);
    if (scale <= 0.01) return;
    if (!this.allowCooldown('overtake-whoosh', 1.15)) return;
    const isFirst = rank === 1;
    if (
      this.tryPlayCustomClip(
        isFirst ? 'sfx/overtake-first' : 'sfx/overtake',
        0.82 * scale,
        1.0,
        PRIORITY_MED
      )
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    // Quick crisp air pass whoosh
    this.triggerNoise({
      startTime: now,
      duration: 0.18,
      gain: 0.125 * scale,
      attack: 0.018,
      filterType: 'bandpass',
      freqStart: 720,
      freqEnd: 2950,
      q: 2.1,
      priority: PRIORITY_LOW,
    });

    if (isFirst) {
      // Extra euphoric 1st-place celebratory sparkle triad (C6 - E6 - G6 - C7)
      const sparkle = [1046.5, 1318.51, 1567.98, 2093.0] as const;
      for (let i = 0; i < sparkle.length; i++) {
        const isLast = i === sparkle.length - 1;
        this.triggerTone({
          type: isLast ? 'sine' : 'triangle',
          freqStart: sparkle[i],
          freqEnd: isLast ? sparkle[i] * 1.015 : sparkle[i],
          startTime: now + 0.018 + i * 0.04,
          duration: isLast ? 0.25 : 0.1,
          gain: (isLast ? 0.15 : 0.12) * scale,
          attack: 0.003,
          priority: isLast ? PRIORITY_HIGH : PRIORITY_MED,
        });
      }
    } else {
      // Bright uplifting two-note arcade pass chime
      this.triggerTone({
        type: 'triangle',
        freqStart: 880.0,
        freqEnd: 880.0,
        startTime: now + 0.015,
        duration: 0.085,
        gain: 0.12 * scale,
        attack: 0.003,
        priority: PRIORITY_MED,
      });
      this.triggerTone({
        type: 'sine',
        freqStart: 1318.51,
        freqEnd: 1335.0,
        startTime: now + 0.068,
        duration: 0.18,
        gain: 0.135 * scale,
        attack: 0.003,
        priority: PRIORITY_MED,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 8. UI NAVIGATION SOUNDS
  // ---------------------------------------------------------------------------

  playUiSound(kind: UiSoundKind): void {
    if (this.disposed) return;
    if (this.tryPlayCustomClip(`sfx/ui-${kind}`, 0.75, 1.0, PRIORITY_HIGH)) return;

    const now = this.ctx.currentTime;
    switch (kind) {
      case 'move': {
        // Crisp glassy arcade blip
        this.triggerTone({
          type: 'sine',
          freqStart: 780,
          freqEnd: 1080,
          startTime: now,
          duration: 0.036,
          gain: 0.125,
          attack: 0.002,
          exponentialPitch: true,
          priority: PRIORITY_HIGH,
        });
        this.triggerTone({
          type: 'triangle',
          freqStart: 1560,
          freqEnd: 1780,
          startTime: now,
          duration: 0.028,
          gain: 0.055,
          attack: 0.002,
          exponentialPitch: true,
          priority: PRIORITY_MED,
        });
        break;
      }
      case 'confirm': {
        // Bright snappy major-fifth chime + glossy high sparkle
        this.triggerTone({
          type: 'triangle',
          freqStart: 659.25,
          freqEnd: 659.25,
          startTime: now,
          duration: 0.068,
          gain: 0.14,
          attack: 0.002,
          priority: PRIORITY_HIGH,
        });
        this.triggerTone({
          type: 'square',
          freqStart: 987.77,
          freqEnd: 987.77,
          startTime: now + 0.038,
          duration: 0.11,
          gain: 0.125,
          attack: 0.002,
          filterFreq: 3400,
          priority: PRIORITY_HIGH,
        });
        this.triggerTone({
          type: 'sine',
          freqStart: 1318.51,
          freqEnd: 1334.0,
          startTime: now + 0.066,
          duration: 0.155,
          gain: 0.12,
          attack: 0.003,
          priority: PRIORITY_MED,
        });
        break;
      }
      case 'back': {
        // Clean downward whoosh-click
        this.triggerTone({
          type: 'triangle',
          freqStart: 560,
          freqEnd: 270,
          startTime: now,
          duration: 0.085,
          gain: 0.145,
          attack: 0.002,
          exponentialPitch: true,
          priority: PRIORITY_HIGH,
        });
        this.triggerNoise({
          startTime: now,
          duration: 0.065,
          gain: 0.058,
          filterType: 'bandpass',
          freqStart: 1800,
          freqEnd: 640,
          q: 2.2,
          priority: PRIORITY_MED,
        });
        break;
      }
      case 'toggle': {
        // Crisp springy switch click
        this.triggerTone({
          type: 'square',
          freqStart: 920,
          freqEnd: 1380,
          startTime: now,
          duration: 0.036,
          gain: 0.11,
          attack: 0.002,
          filterFreq: 3200,
          exponentialPitch: true,
          priority: PRIORITY_HIGH,
        });
        this.triggerTone({
          type: 'sine',
          freqStart: 1240,
          freqEnd: 1560,
          startTime: now + 0.022,
          duration: 0.044,
          gain: 0.095,
          attack: 0.002,
          exponentialPitch: true,
          priority: PRIORITY_MED,
        });
        break;
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.decodedCache.clear();
    this.loadingUrls.clear();
    this.failedUrls.clear();
    this.cooldownMap.clear();
  }

  // ---------------------------------------------------------------------------
  // INTERNAL: CUSTOM PACK CLIP BUFFER PLAYBACK & SYNTH PRIMITIVES
  // ---------------------------------------------------------------------------

  private tryPlayCustomClip(
    key: string,
    gainLevel: number,
    playbackRate: number,
    priority: number
  ): boolean {
    if (this.disposed || !this.packManager) return false;

    const url = this.packManager.getAudioUrl(key);
    if (!url) return false;

    const cached = this.decodedCache.get(key);
    if (cached && cached.url === url) {
      const now = this.ctx.currentTime;
      const rate = clamp(playbackRate * this.cuePitchMult, 0.5, 2.0);
      const duration = Math.max(0.05, cached.buffer.duration / rate);

      let source: AudioBufferSourceNode | null = null;
      let env: GainNode | null = null;
      const release = this.voiceBudget.acquire(priority, now + duration + 0.03, now, () => {
        try {
          if (env) {
            const t = this.ctx.currentTime;
            env.gain.cancelScheduledValues(t);
            env.gain.setValueAtTime(env.gain.value, t);
            env.gain.linearRampToValueAtTime(0, t + 0.006);
          }
          source?.stop(this.ctx.currentTime + 0.008);
        } catch {
          // Already stopped
        }
      });

      if (!release) return true; // Voice cap hit, suppress cleanly without double-playing synth

      try {
        source = this.ctx.createBufferSource();
        source.buffer = cached.buffer;
        source.playbackRate.setValueAtTime(rate, now);

        env = this.ctx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(clamp(gainLevel, 0.01, 1.0), now + 0.004);
        env.gain.setValueAtTime(clamp(gainLevel, 0.01, 1.0), now + Math.max(0.01, duration - 0.012));
        env.gain.linearRampToValueAtTime(0.0001, now + duration);

        source.connect(env);
        const extraClip: AudioNode[] = [];
        this.connectOut(env, extraClip);

        source.onended = () => {
          release();
          try {
            source?.disconnect();
            env?.disconnect();
            for (const n of extraClip) n.disconnect();
          } catch {
            // Ignore
          }
        };
        source.start(now);
        return true;
      } catch {
        release();
        return false;
      }
    }

    // Warm decode asynchronously on first hit while falling back immediately to zero-latency synth SFX
    if (!this.loadingUrls.has(url) && !this.failedUrls.has(url)) {
      this.warmCustomClip(key, url);
    }
    return false;
  }

  private getCustomClipDuration(key: string): number | null {
    if (!this.packManager) return null;
    const cached = this.decodedCache.get(key);
    const url = this.packManager.getAudioUrl(key);
    if (!cached || !url || cached.url !== url) return null;
    return cached.buffer.duration;
  }

  private warmCustomClip(key: string, url: string): void {
    if (typeof fetch !== 'function') {
      this.failedUrls.add(url);
      return;
    }

    this.loadingUrls.add(url);
    void fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((arr) => {
        if (this.disposed || this.ctx.state === 'closed') return null;
        return this.ctx.decodeAudioData(arr.slice(0));
      })
      .then((buffer) => {
        if (!buffer || this.disposed) return;
        this.decodedCache.set(key, { url, buffer });
      })
      .catch(() => {
        this.failedUrls.add(url);
      })
      .finally(() => {
        this.loadingUrls.delete(url);
      });
  }

  /**
   * Runs `fn` with a per-cue context: one random pitch multiplier (+/- `jitterCents`)
   * shared by every layer so stacked intervals stay in tune, plus an optional stereo pan.
   * Contexts nest safely and are always restored.
   */
  private withCue<T>(opts: { jitterCents?: number; pan?: number }, fn: () => T): T {
    const prevMult = this.cuePitchMult;
    const prevPan = this.cuePan;
    if (opts.jitterCents !== undefined && opts.jitterCents > 0) {
      const cents = (this.nextRandom() * 2 - 1) * opts.jitterCents;
      this.cuePitchMult = prevMult * Math.pow(2, cents / 1200);
    }
    if (opts.pan !== undefined) {
      this.cuePan = clamp(opts.pan, -1, 1);
    }
    try {
      return fn();
    } finally {
      this.cuePitchMult = prevMult;
      this.cuePan = prevPan;
    }
  }

  /** Cheap deterministic LCG so jitter never touches Math.random or the sim RNG. */
  private nextRandom(): number {
    this.jitterSeed = (Math.imul(this.jitterSeed, 1664525) + 1013904223) >>> 0;
    return this.jitterSeed / 0xffffffff;
  }

  /** Connects `node` to the SFX bus, inserting a StereoPanner when the active cue is panned. */
  private connectOut(node: AudioNode, extra: AudioNode[]): void {
    const pan = this.cuePan;
    const ctxWithPanner = this.ctx as AudioContext & { createStereoPanner?: () => StereoPannerNode };
    if (Math.abs(pan) > 0.02 && typeof ctxWithPanner.createStereoPanner === 'function') {
      try {
        const panner = ctxWithPanner.createStereoPanner();
        panner.pan.setValueAtTime(pan, this.ctx.currentTime);
        node.connect(panner);
        panner.connect(this.destination);
        extra.push(panner);
        return;
      } catch {
        // Fall through to a direct (centered) connection
      }
    }
    node.connect(this.destination);
  }

  private allowCooldown(tag: string, minIntervalSec: number): boolean {
    const now = this.ctx.currentTime;
    const prev = this.cooldownMap.get(tag) ?? -100;
    if (now - prev < minIntervalSec) {
      return false;
    }
    this.cooldownMap.set(tag, now);
    return true;
  }

  private triggerTone(spec: {
    type: OscillatorType;
    freqStart: number;
    freqEnd: number;
    startTime: number;
    duration: number;
    gain: number;
    attack?: number;
    filterFreq?: number;
    filterEndFreq?: number;
    exponentialPitch?: boolean;
    priority: number;
  }): void {
    if (this.disposed) return;

    const start = Math.max(this.ctx.currentTime, spec.startTime);
    const dur = Math.max(0.025, spec.duration);
    const end = start + dur;
    const attack = Math.min(dur * 0.4, Math.max(0.002, spec.attack ?? 0.005));

    let osc: OscillatorNode | null = null;
    let env: GainNode | null = null;
    let filter: BiquadFilterNode | null = null;

    const release = this.voiceBudget.acquire(spec.priority, end + 0.02, this.ctx.currentTime, () => {
      try {
        if (env) {
          const t = this.ctx.currentTime;
          env.gain.cancelScheduledValues(t);
          env.gain.setValueAtTime(env.gain.value, t);
          env.gain.linearRampToValueAtTime(0, t + 0.005);
        }
        osc?.stop(this.ctx.currentTime + 0.007);
      } catch {
        // Ignore already stopped
      }
    });

    if (!release) return;

    try {
      osc = this.ctx.createOscillator();
      osc.type = spec.type;
      const f0 = Math.max(20, spec.freqStart * this.cuePitchMult);
      const f1 = Math.max(20, spec.freqEnd * this.cuePitchMult);
      osc.frequency.setValueAtTime(f0, start);
      if (Math.abs(f1 - f0) > 0.1) {
        if (spec.exponentialPitch) {
          osc.frequency.exponentialRampToValueAtTime(f1, end);
        } else {
          osc.frequency.linearRampToValueAtTime(f1, end);
        }
      }

      env = this.ctx.createGain();
      const peak = clamp(spec.gain, 0.001, 0.6);
      env.gain.setValueAtTime(0.0001, start);
      env.gain.linearRampToValueAtTime(peak, start + attack);
      env.gain.exponentialRampToValueAtTime(0.0001, end);

      if (spec.filterFreq !== undefined) {
        filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(Math.max(80, spec.filterFreq), start);
        if (spec.filterEndFreq !== undefined) {
          filter.frequency.exponentialRampToValueAtTime(Math.max(80, spec.filterEndFreq), end);
        }
        osc.connect(filter);
        filter.connect(env);
      } else {
        osc.connect(env);
      }

      const extraTone: AudioNode[] = [];
      this.connectOut(env, extraTone);

      osc.onended = () => {
        release();
        try {
          osc?.disconnect();
          filter?.disconnect();
          env?.disconnect();
          for (const n of extraTone) n.disconnect();
        } catch {
          // Ignore
        }
      };

      osc.start(start);
      osc.stop(end + 0.012);
    } catch {
      release();
    }
  }

  private triggerNoise(spec: {
    startTime: number;
    duration: number;
    gain: number;
    attack?: number;
    filterType: BiquadFilterType;
    freqStart: number;
    freqEnd: number;
    q: number;
    priority: number;
  }): void {
    if (this.disposed) return;

    const start = Math.max(this.ctx.currentTime, spec.startTime);
    const dur = Math.max(0.025, spec.duration);
    const end = start + dur;
    const attack = Math.min(dur * 0.45, Math.max(0.003, spec.attack ?? 0.006));

    let src: AudioBufferSourceNode | null = null;
    let filter: BiquadFilterNode | null = null;
    let env: GainNode | null = null;

    const release = this.voiceBudget.acquire(spec.priority, end + 0.02, this.ctx.currentTime, () => {
      try {
        if (env) {
          const t = this.ctx.currentTime;
          env.gain.cancelScheduledValues(t);
          env.gain.setValueAtTime(env.gain.value, t);
          env.gain.linearRampToValueAtTime(0, t + 0.005);
        }
        src?.stop(this.ctx.currentTime + 0.007);
      } catch {
        // Ignore
      }
    });

    if (!release) return;

    try {
      src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      filter = this.ctx.createBiquadFilter();
      filter.type = spec.filterType;
      filter.Q.setValueAtTime(Math.max(0.2, spec.q), start);
      filter.frequency.setValueAtTime(Math.max(60, spec.freqStart * this.cuePitchMult), start);
      if (Math.abs(spec.freqEnd - spec.freqStart) > 1) {
        filter.frequency.exponentialRampToValueAtTime(Math.max(60, spec.freqEnd * this.cuePitchMult), end);
      }

      env = this.ctx.createGain();
      const peak = clamp(spec.gain, 0.001, 0.5);
      env.gain.setValueAtTime(0.0001, start);
      env.gain.linearRampToValueAtTime(peak, start + attack);
      env.gain.exponentialRampToValueAtTime(0.0001, end);

      src.connect(filter);
      filter.connect(env);
      const extraNoise: AudioNode[] = [];
      this.connectOut(env, extraNoise);

      src.onended = () => {
        release();
        try {
          src?.disconnect();
          filter?.disconnect();
          env?.disconnect();
          for (const n of extraNoise) n.disconnect();
        } catch {
          // Ignore
        }
      };

      // Random buffer offset so stacked noise layers never phase-cancel into a comb tone
      src.start(start, this.nextRandom() * Math.max(0, this.noiseBuffer.duration - 0.05));
      src.stop(end + 0.012);
    } catch {
      release();
    }
  }
}
