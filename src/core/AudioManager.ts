import type { EventBus } from './EventBus';

/**
 * Pure Web Audio API procedural soundscape:
 * ocean swells, coastal wind, wooden deck footsteps, parchment rustle, and brass ship bell.
 * Zero external audio files required — works 100% offline and on itch.io.
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private volume: number;
  private paused = false;
  private initialized = false;
  private disposed = false;
  private readonly unsubs: Array<() => void> = [];
  private readonly activeNodes: AudioNode[] = [];
  private readonly stoppableSources: AudioScheduledSourceNode[] = [];
  private creakIntervalId: number | null = null;

  constructor(bus: EventBus, initialVolume: number) {
    this.volume = initialVolume;

    this.unsubs.push(
      bus.on('settings:changed', ({ settings }) => {
        this.setVolume(settings.audioVolume);
      }),
      bus.on('pause:changed', ({ paused }) => {
        this.paused = paused;
        this.applyGain();
      }),
      bus.on('audio:sfx', ({ effect }) => {
        this.playEffect(effect);
      })
    );
  }

  /** Call inside a user pointer/key gesture to unlock browser AudioContext safely */
  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => undefined);
      }
      return;
    }

    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0;
      this.masterGain.connect(this.ctx.destination);

      this.ambientGain = this.ctx.createGain();
      this.ambientGain.gain.value = 0.65;
      this.ambientGain.connect(this.masterGain);

      this.setupOceanAndWind(this.ctx, this.ambientGain);
      this.creakIntervalId = window.setInterval(() => {
        if (!this.disposed && !this.paused && !document.hidden && this.volume > 0.04) {
          if (Math.random() < 0.65) {
            this.playEffect('creak');
          }
        }
      }, 7800);
      this.initialized = true;
      this.applyGain();
    } catch {
      // Browser blocked or unavailable audio hardware
    }
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.applyGain();
  }

  private applyGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.paused ? this.volume * 0.25 : this.volume;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.12);
  }

  private setupOceanAndWind(ctx: AudioContext, destination: AudioNode): void {
    const sampleRate = ctx.sampleRate;
    const bufferLength = sampleRate * 4;
    const noiseBuffer = ctx.createBuffer(1, bufferLength, sampleRate);
    const data = noiseBuffer.getChannelData(0);

    // Pink-ish filtered noise buffer for organic surf & wind
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < bufferLength; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.06;
      b6 = white * 0.115926;
    }

    // Layer 1: Rolling ocean surf
    const oceanSource = ctx.createBufferSource();
    oceanSource.buffer = noiseBuffer;
    oceanSource.loop = true;

    const oceanFilter = ctx.createBiquadFilter();
    oceanFilter.type = 'lowpass';
    oceanFilter.frequency.value = 340;
    oceanFilter.Q.value = 0.7;

    const waveLfo = ctx.createOscillator();
    waveLfo.type = 'sine';
    waveLfo.frequency.value = 0.11;
    const waveLfoGain = ctx.createGain();
    waveLfoGain.gain.value = 180;
    waveLfo.connect(waveLfoGain);
    waveLfoGain.connect(oceanFilter.frequency);

    const oceanLevel = ctx.createGain();
    oceanLevel.gain.value = 0.55;
    oceanSource.connect(oceanFilter);
    oceanFilter.connect(oceanLevel);
    oceanLevel.connect(destination);

    // Layer 2: High rigging coastal breeze
    const windSource = ctx.createBufferSource();
    windSource.buffer = noiseBuffer;
    windSource.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 680;
    windFilter.Q.value = 2.4;

    const windLfo = ctx.createOscillator();
    windLfo.type = 'sine';
    windLfo.frequency.value = 0.07;
    const windLfoGain = ctx.createGain();
    windLfoGain.gain.value = 220;
    windLfo.connect(windLfoGain);
    windLfoGain.connect(windFilter.frequency);

    const windLevel = ctx.createGain();
    windLevel.gain.value = 0.16;
    windSource.connect(windFilter);
    windFilter.connect(windLevel);
    windLevel.connect(destination);

    oceanSource.start();
    waveLfo.start();
    windSource.start();
    windLfo.start();

    this.stoppableSources.push(oceanSource, waveLfo, windSource, windLfo);
    this.activeNodes.push(
      oceanSource,
      oceanFilter,
      waveLfo,
      waveLfoGain,
      oceanLevel,
      windSource,
      windFilter,
      windLfo,
      windLfoGain,
      windLevel
    );
  }

  public playEffect(effect: 'bell' | 'parchment' | 'click' | 'footstep' | 'spyglass' | 'creak'): void {
    if (!this.ctx || !this.masterGain || this.volume <= 0.01) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }

    const now = this.ctx.currentTime;

    if (effect === 'creak') {
      // Subtle low-resonance oak hull / timber groan (warm, organic, never jarring)
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      const baseF = 62 + Math.random() * 24;
      osc.frequency.setValueAtTime(baseF, now);
      osc.frequency.exponentialRampToValueAtTime(baseF * 0.72, now + 0.55);
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(210 + Math.random() * 80, now);
      filter.Q.value = 6.5;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.038, now + 0.14);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);
      osc.connect(filter);
      filter.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.68);
      return;
    }

    if (effect === 'bell') {
      // Metallic bronze ship's bell using inharmonic partials
      const partials = [
        { freq: 528, gain: 0.24, decay: 2.8 },
        { freq: 1054, gain: 0.14, decay: 2.0 },
        { freq: 1412, gain: 0.09, decay: 1.5 },
        { freq: 2130, gain: 0.05, decay: 0.9 },
      ];
      for (const p of partials) {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(p.freq, now);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(p.gain, now + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, now + p.decay);
        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(now);
        osc.stop(now + p.decay + 0.05);
      }
      return;
    }

    if (effect === 'footstep') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const baseFreq = 92 + Math.random() * 28;
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.065);
      g.gain.setValueAtTime(0.08, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.08);
      return;
    }

    if (effect === 'parchment' || effect === 'spyglass') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(effect === 'spyglass' ? 320 : 240, now);
      osc.frequency.exponentialRampToValueAtTime(effect === 'spyglass' ? 540 : 180, now + 0.14);
      g.gain.setValueAtTime(0.08, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.17);
      return;
    }

    // Subtle brass UI click
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.04);
    g.gain.setValueAtTime(0.05, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.creakIntervalId !== null) {
      window.clearInterval(this.creakIntervalId);
      this.creakIntervalId = null;
    }
    for (const unsub of this.unsubs) unsub();
    this.unsubs.length = 0;

    for (const src of this.stoppableSources) {
      try {
        src.stop();
      } catch {
        // Already stopped
      }
    }
    this.stoppableSources.length = 0;

    for (const node of this.activeNodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
    this.activeNodes.length = 0;

    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
      this.masterGain = null;
      this.ambientGain = null;
    }
  }
}
