'use client';

export type ChessSoundType =
  | 'move'
  | 'capture'
  | 'check'
  | 'castle'
  | 'promote'
  | 'gameEnd';

const CUSTOM_SOUND_PATHS: Record<ChessSoundType, string> = {
  move: '/sounds/move.mp3',
  capture: '/sounds/capture.mp3',
  check: '/sounds/check.mp3',
  castle: '/sounds/castle.mp3',
  promote: '/sounds/promote.mp3',
  gameEnd: '/sounds/game-end.mp3',
};

/**
 * Chess.com-style tactile wooden sound synthesizer using Web Audio API.
 * Works immediately without external MP3s, AND automatically prefers custom
 * MP3 files placed under /public/sounds/ if present.
 */
class ChessSoundManager {
  private ctx: AudioContext | null = null;
  private customBuffers = new Map<ChessSoundType, AudioBuffer | 'missing'>();
  private loadingCustom = new Set<ChessSoundType>();
  private customConfigChecked = false;
  private customMp3Enabled = false;

  private getContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private async checkCustomConfig(): Promise<void> {
    if (this.customConfigChecked) return;
    this.customConfigChecked = true;
    try {
      const res = await fetch('/sounds/sounds.json', { cache: 'force-cache' });
      if (!res.ok) return;
      const cfg = (await res.json()) as { useCustomMp3?: boolean };
      this.customMp3Enabled = Boolean(cfg.useCustomMp3);
    } catch {
      this.customMp3Enabled = false;
    }
  }

  private async tryLoadCustom(type: ChessSoundType, ctx: AudioContext): Promise<void> {
    if (!this.customMp3Enabled || this.customBuffers.has(type) || this.loadingCustom.has(type)) {
      return;
    }
    this.loadingCustom.add(type);
    try {
      const res = await fetch(CUSTOM_SOUND_PATHS[type], { method: 'GET' });
      if (!res.ok) {
        this.customBuffers.set(type, 'missing');
        return;
      }
      const arr = await res.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arr);
      this.customBuffers.set(type, decoded);
    } catch {
      this.customBuffers.set(type, 'missing');
    } finally {
      this.loadingCustom.delete(type);
    }
  }

  play(type: ChessSoundType, enabled = true): void {
    if (!enabled) return;
    const ctx = this.getContext();
    if (!ctx) return;

    if (!this.customConfigChecked) {
      void this.checkCustomConfig();
    }

    const cached = this.customBuffers.get(type);
    if (cached && cached !== 'missing') {
      const src = ctx.createBufferSource();
      src.buffer = cached;
      src.connect(ctx.destination);
      src.start();
      return;
    }

    if (this.customMp3Enabled && cached === undefined) {
      void this.tryLoadCustom(type, ctx);
    }

    this.playSynthesized(ctx, type);
  }

  /**
   * Warm wood-on-wood transient + resonant body tuned closely to Chess.com audio.
   */
  private triggerWoodTap(
    ctx: AudioContext,
    startTime: number,
    options: { pitchStart: number; pitchEnd: number; gain: number; duration: number; sharp?: boolean }
  ): void {
    // 1. Resonant woody body
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = options.sharp ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(options.pitchStart, startTime);
    osc.frequency.exponentialRampToValueAtTime(options.pitchEnd, startTime + options.duration);

    oscGain.gain.setValueAtTime(0.001, startTime);
    oscGain.gain.linearRampToValueAtTime(options.gain, startTime + 0.004);
    oscGain.gain.exponentialRampToValueAtTime(0.001, startTime + options.duration);

    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + options.duration + 0.01);

    // 2. Short filtered noise click (wood surface contact)
    const bufferSize = Math.floor(ctx.sampleRate * 0.028);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      const env = Math.exp(-i / (bufferSize * 0.25));
      data[i] = (Math.random() * 2 - 1) * env;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(options.sharp ? 1650 : 920, startTime);
    filter.Q.setValueAtTime(1.4, startTime);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(options.gain * (options.sharp ? 0.72 : 0.45), startTime);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.026);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(startTime);
  }

  private playSynthesized(ctx: AudioContext, type: ChessSoundType): void {
    const now = ctx.currentTime;

    switch (type) {
      case 'move':
        this.triggerWoodTap(ctx, now, {
          pitchStart: 215,
          pitchEnd: 96,
          gain: 0.32,
          duration: 0.055,
        });
        break;

      case 'capture':
        this.triggerWoodTap(ctx, now, {
          pitchStart: 320,
          pitchEnd: 82,
          gain: 0.42,
          duration: 0.075,
          sharp: true,
        });
        break;

      case 'castle':
        this.triggerWoodTap(ctx, now, {
          pitchStart: 220,
          pitchEnd: 100,
          gain: 0.3,
          duration: 0.05,
        });
        this.triggerWoodTap(ctx, now + 0.088, {
          pitchStart: 260,
          pitchEnd: 112,
          gain: 0.32,
          duration: 0.055,
        });
        break;

      case 'check': {
        this.triggerWoodTap(ctx, now, {
          pitchStart: 250,
          pitchEnd: 95,
          gain: 0.34,
          duration: 0.06,
          sharp: true,
        });
        // Crisp alert ping
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(660, now + 0.01);
        osc.frequency.exponentialRampToValueAtTime(495, now + 0.14);
        gain.gain.setValueAtTime(0.18, now + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + 0.01);
        osc.stop(now + 0.17);
        break;
      }

      case 'promote': {
        this.triggerWoodTap(ctx, now, {
          pitchStart: 260,
          pitchEnd: 110,
          gain: 0.3,
          duration: 0.05,
        });
        [523.25, 659.25].forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          const t = now + 0.03 + idx * 0.065;
          osc.frequency.setValueAtTime(freq, t);
          gain.gain.setValueAtTime(0.16, t);
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t);
          osc.stop(t + 0.18);
        });
        break;
      }

      case 'gameEnd': {
        [392.0, 493.88, 587.33].forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          const t = now + idx * 0.055;
          osc.frequency.setValueAtTime(freq, t);
          gain.gain.setValueAtTime(0.14, t);
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t);
          osc.stop(t + 0.36);
        });
        break;
      }
    }
  }
}

export const soundManager = new ChessSoundManager();

export function playMoveSound(
  move: {
    isCheckmate?: boolean;
    isCheck?: boolean;
    isCastle?: boolean;
    captured?: string;
    promotion?: string;
  },
  enabled: boolean
): void {
  if (!enabled) return;
  if (move.isCheckmate) {
    soundManager.play('gameEnd', true);
  } else if (move.isCheck) {
    soundManager.play('check', true);
  } else if (move.promotion) {
    soundManager.play('promote', true);
  } else if (move.isCastle) {
    soundManager.play('castle', true);
  } else if (move.captured) {
    soundManager.play('capture', true);
  } else {
    soundManager.play('move', true);
  }
}
