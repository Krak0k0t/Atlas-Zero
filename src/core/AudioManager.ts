import type { EventBus } from './EventBus';
import type { LocationMode } from './types';

/**
 * Pure Web Audio API procedural soundscape:
 * ocean swells, coastal wind, spatialized Port Caldera harbor ambience (seagulls, lapping pier water,
 * wind between stone walls, timber creaks, cargo loading, distant voices, hammer/bell),
 * wooden/stone footsteps, parchment rustle, and brass ship bell.
 * Zero external audio files required — works 100% offline.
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
  private creakTimeoutId: number | null = null;
  private splashTimeoutId: number | null = null;
  private harborBellTimeoutId: number | null = null;
  private gullTimeoutId: number | null = null;
  private portLifeTimeoutId: number | null = null;

  // Dynamic maritime & port audio filter/gain handles
  private oceanFilter: BiquadFilterNode | null = null;
  private oceanLevel: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windLevel: GainNode | null = null;
  private hullRushFilter: BiquadFilterNode | null = null;
  private hullRushLevel: GainNode | null = null;
  private portMurmurLevel: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private maritimeSpeedNorm = 0;
  private maritimeWindScale = 1.0;
  private maritimeTurnStress = 0;
  private maritimeHarborProx = 0;
  private locationMode: LocationMode = 'ship';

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
      }),
      bus.on('location:changed', ({ mode }) => {
        this.setLocationMode(mode);
      })
    );
  }

  public setLocationMode(mode: LocationMode): void {
    this.locationMode = mode;
    if (!this.ctx || !this.initialized) return;
    const now = this.ctx.currentTime;
    if (this.portMurmurLevel) {
      this.portMurmurLevel.gain.setTargetAtTime(mode === 'land' ? 0.14 : 0.001, now, 0.7);
    }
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
      this.scheduleOrganicCreak();
      this.scheduleOrganicSplash();
      this.scheduleHarborAmbience();
      this.scheduleSeagulls();
      this.schedulePortLifeEvents();
      this.initialized = true;
      this.applyGain();
      this.setLocationMode(this.locationMode);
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
    this.noiseBuffer = noiseBuffer;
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

    // Layer 2: High rigging & canvas sail wind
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

    // Layer 3: Bow-wave water rush along the oak hull (scales smoothly with ship headway!)
    const hullSource = ctx.createBufferSource();
    hullSource.buffer = noiseBuffer;
    hullSource.loop = true;

    const hullFilter = ctx.createBiquadFilter();
    hullFilter.type = 'bandpass';
    hullFilter.frequency.value = 520;
    hullFilter.Q.value = 0.9;

    const hullLevel = ctx.createGain();
    hullLevel.gain.value = 0.001;
    hullSource.connect(hullFilter);
    hullFilter.connect(hullLevel);
    hullLevel.connect(destination);

    // Layer 4: Subtle Port Caldera waterfront murmur & wind between stone buildings (fades in on land)
    const murmurSource = ctx.createBufferSource();
    murmurSource.buffer = noiseBuffer;
    murmurSource.loop = true;
    const murmurFilter = ctx.createBiquadFilter();
    murmurFilter.type = 'bandpass';
    murmurFilter.frequency.value = 410;
    murmurFilter.Q.value = 1.6;
    const murmurLevel = ctx.createGain();
    murmurLevel.gain.value = 0.001;
    murmurSource.connect(murmurFilter);
    murmurFilter.connect(murmurLevel);
    murmurLevel.connect(destination);

    this.oceanFilter = oceanFilter;
    this.oceanLevel = oceanLevel;
    this.windFilter = windFilter;
    this.windLevel = windLevel;
    this.hullRushFilter = hullFilter;
    this.hullRushLevel = hullLevel;
    this.portMurmurLevel = murmurLevel;

    oceanSource.start();
    waveLfo.start();
    windSource.start();
    windLfo.start();
    hullSource.start();
    murmurSource.start();

    this.stoppableSources.push(oceanSource, waveLfo, windSource, windLfo, hullSource, murmurSource);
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
      windLevel,
      hullSource,
      hullFilter,
      hullLevel,
      murmurSource,
      murmurFilter,
      murmurLevel
    );
  }

  /**
   * Continuously adapts ocean surf, bow water rush, sail wind, and harbor calm with smooth ramps.
   */
  public updateMaritimeAtmosphere(
    speedNorm: number,
    windScale: number,
    sailTrim: number,
    turnStress: number,
    harborProximity: number
  ): void {
    this.maritimeSpeedNorm = Math.max(0, Math.min(1, speedNorm));
    this.maritimeWindScale = Math.max(0.4, Math.min(1.8, windScale));
    this.maritimeTurnStress = Math.max(0, Math.min(1, turnStress));
    this.maritimeHarborProx = Math.max(0, Math.min(1, harborProximity));

    if (!this.ctx || !this.initialized) return;
    const now = this.ctx.currentTime;
    const calmHarbor = this.locationMode === 'land' ? 0.36 : 1 - this.maritimeHarborProx * 0.42;

    if (this.oceanLevel && this.oceanFilter) {
      const targetOceanGain = (0.48 + this.maritimeWindScale * 0.14) * calmHarbor;
      const targetOceanFreq = (280 + this.maritimeWindScale * 130) * calmHarbor;
      this.oceanLevel.gain.setTargetAtTime(targetOceanGain, now, 0.35);
      this.oceanFilter.frequency.setTargetAtTime(targetOceanFreq, now, 0.35);
    }

    if (this.windLevel && this.windFilter) {
      const sailLoad = this.locationMode === 'land' ? 0.62 : 0.45 + Math.max(0, Math.min(1, sailTrim)) * 0.85;
      const targetWindGain = (0.1 + this.maritimeWindScale * 0.15 * sailLoad) * (this.locationMode === 'land' ? 0.58 : calmHarbor);
      const targetWindFreq = this.locationMode === 'land' ? 460 + this.maritimeWindScale * 160 : 520 + this.maritimeWindScale * 260 + sailTrim * 180;
      this.windLevel.gain.setTargetAtTime(targetWindGain, now, 0.3);
      this.windFilter.frequency.setTargetAtTime(targetWindFreq, now, 0.3);
    }

    if (this.hullRushLevel && this.hullRushFilter) {
      const targetRushGain = this.locationMode === 'land' ? 0.001 : 0.001 + Math.pow(this.maritimeSpeedNorm, 1.2) * 0.42;
      const targetRushFreq = 420 + this.maritimeSpeedNorm * 680;
      this.hullRushLevel.gain.setTargetAtTime(targetRushGain, now, 0.25);
      this.hullRushFilter.frequency.setTargetAtTime(targetRushFreq, now, 0.25);
    }
  }

  private scheduleOrganicCreak(): void {
    if (this.disposed) return;
    const delayMs = 4800 + Math.random() * 5200 - this.maritimeTurnStress * 1800;
    this.creakTimeoutId = window.setTimeout(() => {
      if (!this.disposed && !this.paused && !document.hidden && this.volume > 0.04) {
        if (Math.random() < 0.55 + this.maritimeTurnStress * 0.35 + this.maritimeSpeedNorm * 0.15) {
          this.playEffect('creak');
        }
      }
      this.scheduleOrganicCreak();
    }, Math.max(2200, delayMs));
  }

  private scheduleOrganicSplash(): void {
    if (this.disposed) return;
    const delayMs = 2600 + Math.random() * 3400 - this.maritimeSpeedNorm * 1100;
    this.splashTimeoutId = window.setTimeout(() => {
      if (!this.disposed && !this.paused && !document.hidden && this.volume > 0.04) {
        if (this.maritimeSpeedNorm > 0.18 || this.maritimeWindScale > 1.1) {
          this.playHullWaveSplash();
        }
      }
      this.scheduleOrganicSplash();
    }, Math.max(1300, delayMs));
  }

  private scheduleHarborAmbience(): void {
    if (this.disposed) return;
    const delayMs = 6800 + Math.random() * 5800;
    this.harborBellTimeoutId = window.setTimeout(() => {
      if (!this.disposed && !this.paused && !document.hidden && this.volume > 0.04 && this.maritimeHarborProx > 0.42) {
        this.playDistantHarborBell(this.maritimeHarborProx);
      }
      this.scheduleHarborAmbience();
    }, delayMs);
  }

  private playHullWaveSplash(): void {
    if (!this.ctx || !this.ambientGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(720 + Math.random() * 420, now);
    filter.frequency.exponentialRampToValueAtTime(280, now + 0.72);
    filter.Q.value = 1.1;
    const g = this.ctx.createGain();
    const peak = (0.045 + this.maritimeSpeedNorm * 0.12) * (1 - this.maritimeHarborProx * 0.45);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(Math.max(0.001, peak), now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.85);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.ambientGain);
    src.start(now, Math.random() * 2.5, 0.9);
  }

  private playDistantHarborBell(proximity: number): void {
    if (!this.ctx || !this.ambientGain) return;
    const now = this.ctx.currentTime;
    const baseGain = 0.025 + proximity * 0.045;
    for (const [freq, ratio] of [
      [392, 1.0],
      [788, 0.45],
    ] as const) {
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq + (Math.random() - 0.5) * 4, now);
      filter.type = 'lowpass';
      filter.frequency.value = 900;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(baseGain * ratio, now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 2.4);
      osc.connect(filter);
      filter.connect(g);
      g.connect(this.ambientGain);
      osc.start(now);
      osc.stop(now + 2.5);
    }
  }

  private scheduleSeagulls(): void {
    if (this.disposed) return;
    const delayMs = 5400 + Math.random() * 6800;
    this.gullTimeoutId = window.setTimeout(() => {
      if (
        !this.disposed &&
        !this.paused &&
        !document.hidden &&
        this.volume > 0.04 &&
        (this.locationMode === 'land' || this.maritimeHarborProx > 0.35)
      ) {
        this.playSpatialSeagull((Math.random() - 0.5) * 1.4);
      }
      this.scheduleSeagulls();
    }, delayMs);
  }

  private schedulePortLifeEvents(): void {
    if (this.disposed) return;
    const delayMs = 4200 + Math.random() * 5200;
    this.portLifeTimeoutId = window.setTimeout(() => {
      if (
        !this.disposed &&
        !this.paused &&
        !document.hidden &&
        this.volume > 0.04 &&
        this.locationMode === 'land'
      ) {
        const roll = Math.random();
        if (roll < 0.38) {
          this.playPierWaterLap(-0.55 + Math.random() * 0.4);
        } else if (roll < 0.68) {
          this.playCargoLoadingThud(0.25 + Math.random() * 0.55);
        } else if (roll < 0.86) {
          this.playDistantHammerChime(0.45 + Math.random() * 0.35);
        } else {
          this.playDistantVoiceMurmur((Math.random() - 0.5) * 1.1);
        }
      }
      this.schedulePortLifeEvents();
    }, delayMs);
  }

  private connectSpatial(node: AudioNode, pan: number, dest: AudioNode): void {
    if (this.ctx && typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      node.connect(panner);
      panner.connect(dest);
    } else {
      node.connect(dest);
    }
  }

  private playSpatialSeagull(pan: number): void {
    if (!this.ctx || !this.ambientGain) return;
    const now = this.ctx.currentTime;
    const calls = Math.random() > 0.45 ? 2 : 1;
    for (let c = 0; c < calls; c++) {
      const t0 = now + c * 0.36;
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const peakF = 1650 + Math.random() * 380;
      osc.frequency.setValueAtTime(peakF * 0.82, t0);
      osc.frequency.exponentialRampToValueAtTime(peakF, t0 + 0.08);
      osc.frequency.exponentialRampToValueAtTime(peakF * 0.58, t0 + 0.28);
      filter.type = 'bandpass';
      filter.frequency.value = peakF * 0.85;
      filter.Q.value = 3.2;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.022, t0 + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.3);
      osc.connect(filter);
      filter.connect(g);
      this.connectSpatial(g, pan, this.ambientGain);
      osc.start(t0);
      osc.stop(t0 + 0.32);
    }
  }

  private playPierWaterLap(pan: number): void {
    if (!this.ctx || !this.ambientGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(480, now);
    filter.frequency.exponentialRampToValueAtTime(210, now + 0.55);
    filter.Q.value = 1.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.045, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);
    src.connect(filter);
    filter.connect(g);
    this.connectSpatial(g, pan, this.ambientGain);
    src.start(now, Math.random() * 2.5, 0.68);
  }

  private playCargoLoadingThud(pan: number): void {
    if (!this.ctx || !this.ambientGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(118 + Math.random() * 22, now);
    osc.frequency.exponentialRampToValueAtTime(44, now + 0.14);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.036, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.connect(g);
    this.connectSpatial(g, pan, this.ambientGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  private playDistantHammerChime(pan: number): void {
    if (!this.ctx || !this.ambientGain) return;
    const now = this.ctx.currentTime;
    for (let strike = 0; strike < 2; strike++) {
      const t0 = now + strike * 0.42;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(860 + Math.random() * 60, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.018, t0 + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.65);
      osc.connect(g);
      this.connectSpatial(g, pan, this.ambientGain);
      osc.start(t0);
      osc.stop(t0 + 0.68);
    }
  }

  private playDistantVoiceMurmur(pan: number): void {
    if (!this.ctx || !this.ambientGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(320 + Math.random() * 140, now);
    filter.Q.value = 3.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.028, now + 0.22);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);
    src.connect(filter);
    filter.connect(g);
    this.connectSpatial(g, pan, this.ambientGain);
    src.start(now, Math.random() * 2.0, 1.0);
  }

  public playEffect(
    effect:
      | 'bell'
      | 'parchment'
      | 'click'
      | 'footstep'
      | 'stone_step'
      | 'spyglass'
      | 'creak'
      | 'gangway'
      | 'dialogue'
  ): void {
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

    if (effect === 'footstep' || effect === 'stone_step') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = effect === 'stone_step' ? 'sine' : 'triangle';
      const baseFreq = effect === 'stone_step' ? 168 + Math.random() * 36 : 92 + Math.random() * 28;
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(effect === 'stone_step' ? 76 : 42, now + 0.055);
      g.gain.setValueAtTime(effect === 'stone_step' ? 0.065 : 0.08, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.068);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.075);
      return;
    }

    if (effect === 'gangway') {
      // Warm hollow wooden plank thump when stepping onto the disembarkation gangway
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(112, now);
      osc.frequency.exponentialRampToValueAtTime(52, now + 0.16);
      g.gain.setValueAtTime(0.11, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.2);
      return;
    }

    if (effect === 'dialogue') {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.exponentialRampToValueAtTime(528, now + 0.09);
      g.gain.setValueAtTime(0.045, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.15);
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
    if (this.creakTimeoutId !== null) {
      window.clearTimeout(this.creakTimeoutId);
      this.creakTimeoutId = null;
    }
    if (this.splashTimeoutId !== null) {
      window.clearTimeout(this.splashTimeoutId);
      this.splashTimeoutId = null;
    }
    if (this.harborBellTimeoutId !== null) {
      window.clearTimeout(this.harborBellTimeoutId);
      this.harborBellTimeoutId = null;
    }
    if (this.gullTimeoutId !== null) {
      window.clearTimeout(this.gullTimeoutId);
      this.gullTimeoutId = null;
    }
    if (this.portLifeTimeoutId !== null) {
      window.clearTimeout(this.portLifeTimeoutId);
      this.portLifeTimeoutId = null;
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
