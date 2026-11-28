import {
  computeWindAudioVolume,
  computeWorldLowpassCutoffHz,
} from './atmosphere';

export interface WeatherAudioParams {
  nightStrength: number;
  outsideDarkness: number;
  blizzardStrength: number;
  windSpeed: number;
  windDirX: number;
  windDirZ: number;
  windShield: number;
  temperatureC: number;
  coldSeverity: number;
  playerX: number;
  playerY: number;
  playerZ: number;
}

class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;

  // Shared world audio bus -> dynamic lowpass (20000 Hz clear -> ~750 Hz blizzard/severe cold) -> masterGain
  private worldBus: GainNode | null = null;
  private worldLowpass: BiquadFilterNode | null = null;

  // Procedural 10s pink & brown noise buffers for wind, campfire roar, and snow foley
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private brownNoiseBuffer: AudioBuffer | null = null;
  private whiteCrackBuffer: AudioBuffer | null = null;
  private ambienceInitialized = false;
  private nightDroneGain: GainNode | null = null;
  private windRumbleFilter: BiquadFilterNode | null = null;
  private windRumbleGain: GainNode | null = null;
  private windHowlFilter: BiquadFilterNode | null = null;
  private windHowlLfo: OscillatorNode | null = null;
  private windHowlLfoGain: GainNode | null = null;
  private windHowlPanner: PannerNode | null = null;
  private windHowlGain: GainNode | null = null;

  // Spatial 3D campfire low flame roar + crackle scheduler
  private fireAudioInitialized = false;
  private fireRoarFilter: BiquadFilterNode | null = null;
  private fireRoarGain: GainNode | null = null;
  private fireRoarPanner: PannerNode | null = null;
  private nextFireCrackleAt = 0;

  // Frost-cracking tree & distant night wolf howl timers
  private nextFrostCrackAt = 0;
  private nextWolfHowlAt = 0;

  private mutedState = false;
  private volume = 1;

  public get muted(): boolean {
    return this.mutedState;
  }

  public set muted(muted: boolean) {
    this.mutedState = muted;
    this.updateMasterGain();
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1.5, Number.isFinite(volume) ? volume : 1));
    this.updateMasterGain();
  }

  private updateMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    this.masterGain.gain.setTargetAtTime(
      this.mutedState ? 0 : this.volume * 2.2,
      this.ctx.currentTime,
      0.035
    );
  }

  private ensureCtx(): AudioContext | null {
    if (this.mutedState) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && !this.masterGain) {
      this.masterGain = this.ctx.createGain();
      this.compressor = this.ctx.createDynamicsCompressor();
      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.ctx.destination);
      this.compressor.threshold.setValueAtTime(-8, this.ctx.currentTime);
      this.compressor.knee.setValueAtTime(16, this.ctx.currentTime);
      this.compressor.ratio.setValueAtTime(8, this.ctx.currentTime);
      this.compressor.attack.setValueAtTime(0.003, this.ctx.currentTime);
      this.compressor.release.setValueAtTime(0.24, this.ctx.currentTime);

      // Shared world bus routed through dynamic weather/cold lowpass filter
      this.worldBus = this.ctx.createGain();
      this.worldBus.gain.setValueAtTime(1.0, this.ctx.currentTime);
      this.worldLowpass = this.ctx.createBiquadFilter();
      this.worldLowpass.type = 'lowpass';
      this.worldLowpass.frequency.setValueAtTime(20000, this.ctx.currentTime);
      this.worldLowpass.Q.setValueAtTime(0.7, this.ctx.currentTime);
      this.worldBus.connect(this.worldLowpass);
      this.worldLowpass.connect(this.masterGain);

      this.updateMasterGain();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /**
   * Safe user-gesture audio unlock hook (called on first pointerdown/keydown).
   */
  public unlock(): void {
    if (this.mutedState) return;
    const ctx = this.ensureCtx();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  private getWorldDest(ctx: AudioContext): AudioNode {
    return this.worldBus ?? this.masterGain ?? ctx.destination;
  }

  private createPinkNoiseBuffer(ctx: AudioContext, seconds = 10): AudioBuffer {
    const sampleRate = ctx.sampleRate || 44100;
    const len = Math.floor(sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, sampleRate);
    const out = buf.getChannelData(0);
    // Paul Kellet's refined pink-noise filter
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }
    // Crossfade loop seam (last 0.15s blended into start) to prevent clicks
    const fadeLen = Math.min(Math.floor(sampleRate * 0.15), Math.floor(len * 0.1));
    for (let i = 0; i < fadeLen; i++) {
      const t = i / fadeLen;
      out[i] = out[i] * t + out[len - fadeLen + i] * (1 - t);
    }
    return buf;
  }

  private createBrownNoiseBuffer(ctx: AudioContext, seconds = 8): AudioBuffer {
    const sampleRate = ctx.sampleRate || 44100;
    const len = Math.floor(sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, sampleRate);
    const out = buf.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.024 * white) / 1.024;
      out[i] = Math.max(-1, Math.min(1, lastOut * 3.4));
    }
    const fadeLen = Math.min(Math.floor(sampleRate * 0.15), Math.floor(len * 0.1));
    for (let i = 0; i < fadeLen; i++) {
      const t = i / fadeLen;
      out[i] = out[i] * t + out[len - fadeLen + i] * (1 - t);
    }
    return buf;
  }

  private createWhiteCrackBuffer(ctx: AudioContext): AudioBuffer {
    const sampleRate = ctx.sampleRate || 44100;
    const len = Math.floor(sampleRate * 0.06);
    const buf = ctx.createBuffer(1, len, sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const env = Math.pow(1 - i / len, 2.2);
      ch[i] = (Math.random() * 2 - 1) * env;
    }
    return buf;
  }

  private setPannerPosition(panner: PannerNode, x: number, y: number, z: number, now: number): void {
    if (panner.positionX) {
      panner.positionX.setTargetAtTime(x, now, 0.08);
      panner.positionY.setTargetAtTime(y, now, 0.08);
      panner.positionZ.setTargetAtTime(z, now, 0.08);
    } else {
      panner.setPosition(x, y, z);
    }
  }

  private setPannerPositionImmediate(panner: PannerNode, x: number, y: number, z: number, now: number): void {
    if (panner.positionX) {
      panner.positionX.setValueAtTime(x, now);
      panner.positionY.setValueAtTime(y, now);
      panner.positionZ.setValueAtTime(z, now);
    } else {
      panner.setPosition(x, y, z);
    }
  }

  public updateListener(
    posX: number,
    posY: number,
    posZ: number,
    fwdX: number,
    fwdY: number,
    fwdZ: number,
    upX: number,
    upY: number,
    upZ: number
  ): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const listener = this.ctx.listener;
    const t = this.ctx.currentTime;
    if (listener.positionX) {
      listener.positionX.setValueAtTime(posX, t);
      listener.positionY.setValueAtTime(posY, t);
      listener.positionZ.setValueAtTime(posZ, t);
      listener.forwardX.setValueAtTime(fwdX, t);
      listener.forwardY.setValueAtTime(fwdY, t);
      listener.forwardZ.setValueAtTime(fwdZ, t);
      listener.upX.setValueAtTime(upX, t);
      listener.upY.setValueAtTime(upY, t);
      listener.upZ.setValueAtTime(upZ, t);
    } else {
      listener.setPosition(posX, posY, posZ);
      listener.setOrientation(fwdX, fwdY, fwdZ, upX, upY, upZ);
    }
  }

  private ensureWeatherAmbienceNodes(ctx: AudioContext): void {
    if (this.ambienceInitialized) return;
    this.ambienceInitialized = true;
    const now = ctx.currentTime;
    const dest = this.getWorldDest(ctx);

    if (!this.pinkNoiseBuffer) {
      this.pinkNoiseBuffer = this.createPinkNoiseBuffer(ctx, 10);
    }
    if (!this.brownNoiseBuffer) {
      this.brownNoiseBuffer = this.createBrownNoiseBuffer(ctx, 8);
    }
    if (!this.whiteCrackBuffer) {
      this.whiteCrackBuffer = this.createWhiteCrackBuffer(ctx);
    }

    // Subtle deep winter forest night drone
    const droneOsc = ctx.createOscillator();
    const droneFilter = ctx.createBiquadFilter();
    const droneGain = ctx.createGain();
    droneOsc.type = 'triangle';
    droneOsc.frequency.setValueAtTime(52, now);
    droneFilter.type = 'lowpass';
    droneFilter.frequency.setValueAtTime(130, now);
    droneGain.gain.setValueAtTime(0, now);
    droneOsc.connect(droneFilter);
    droneFilter.connect(droneGain);
    droneGain.connect(dest);
    droneOsc.start();
    this.nightDroneGain = droneGain;

    // Wind Branch 1: Deep brown-noise mountain rumble (lowpass 150-420 Hz)
    const rumbleSrc = ctx.createBufferSource();
    rumbleSrc.buffer = this.brownNoiseBuffer;
    rumbleSrc.loop = true;
    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.setValueAtTime(240, now);
    rumbleFilter.Q.setValueAtTime(0.85, now);
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.setValueAtTime(0, now);
    rumbleSrc.connect(rumbleFilter);
    rumbleFilter.connect(rumbleGain);
    rumbleGain.connect(dest);
    rumbleSrc.start(now, 0);
    this.windRumbleFilter = rumbleFilter;
    this.windRumbleGain = rumbleGain;

    // Wind Branch 2: Spatial howling wind (10s pink noise -> bandpass 350-900 Hz, Q 6-10 + 0.12 Hz LFO -> HRTF Panner 10m upwind)
    const howlSrc = ctx.createBufferSource();
    howlSrc.buffer = this.pinkNoiseBuffer;
    howlSrc.loop = true;
    const howlFilter = ctx.createBiquadFilter();
    howlFilter.type = 'bandpass';
    howlFilter.frequency.setValueAtTime(540, now);
    howlFilter.Q.setValueAtTime(7.5, now);

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(0.12, now);
    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(175, now);
    lfo.connect(lfoGain);
    lfoGain.connect(howlFilter.frequency);
    lfo.start(now);

    const howlPanner = ctx.createPanner();
    howlPanner.panningModel = 'HRTF';
    howlPanner.distanceModel = 'inverse';
    howlPanner.refDistance = 6;
    howlPanner.maxDistance = 60;
    howlPanner.rolloffFactor = 0.65;

    const howlGain = ctx.createGain();
    howlGain.gain.setValueAtTime(0, now);

    howlSrc.connect(howlFilter);
    howlFilter.connect(howlPanner);
    howlPanner.connect(howlGain);
    howlGain.connect(dest);
    howlSrc.start(now, 3.7);

    this.windHowlFilter = howlFilter;
    this.windHowlLfo = lfo;
    this.windHowlLfoGain = lfoGain;
    this.windHowlPanner = howlPanner;
    this.windHowlGain = howlGain;
  }

  private playFrostCrackTree(playerX: number, playerY: number, playerZ: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || this.mutedState) return;
    if (!this.whiteCrackBuffer) {
      this.whiteCrackBuffer = this.createWhiteCrackBuffer(ctx);
    }

    const now = ctx.currentTime;
    const angle = Math.random() * Math.PI * 2;
    const dist = 10 + Math.random() * 25; // 10-35 m around player
    const sx = playerX + Math.cos(angle) * dist;
    const sy = playerY + 2.5 + Math.random() * 5.0;
    const sz = playerZ + Math.sin(angle) * dist;

    // 25-50 ms sharp timber frost-split impulse
    const dur = 0.025 + Math.random() * 0.025;
    const src = ctx.createBufferSource();
    src.buffer = this.whiteCrackBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1100 + Math.random() * 1700, now);
    bp.Q.setValueAtTime(2.6 + Math.random() * 2.2, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.28 + Math.random() * 0.14, now + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);

    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 4;
    panner.maxDistance = 58;
    panner.rolloffFactor = 1.1;
    this.setPannerPositionImmediate(panner, sx, sy, sz, now);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(panner);
    panner.connect(this.getWorldDest(ctx));

    src.start(now);
    src.stop(now + dur + 0.015);
  }

  private ensureCampfireAudioNodes(ctx: AudioContext): void {
    if (this.fireAudioInitialized) return;
    this.fireAudioInitialized = true;
    const now = ctx.currentTime;
    if (!this.brownNoiseBuffer) {
      this.brownNoiseBuffer = this.createBrownNoiseBuffer(ctx, 8);
    }
    if (!this.whiteCrackBuffer) {
      this.whiteCrackBuffer = this.createWhiteCrackBuffer(ctx);
    }
    const roarSrc = ctx.createBufferSource();
    roarSrc.buffer = this.brownNoiseBuffer;
    roarSrc.loop = true;

    const roarFilter = ctx.createBiquadFilter();
    roarFilter.type = 'bandpass';
    roarFilter.frequency.setValueAtTime(165, now);
    roarFilter.Q.setValueAtTime(0.85, now);

    const roarPanner = ctx.createPanner();
    roarPanner.panningModel = 'HRTF';
    roarPanner.distanceModel = 'inverse';
    roarPanner.refDistance = 3.2;
    roarPanner.maxDistance = 30;
    roarPanner.rolloffFactor = 1.4;

    const roarGain = ctx.createGain();
    roarGain.gain.setValueAtTime(0, now);

    roarSrc.connect(roarFilter);
    roarFilter.connect(roarGain);
    roarGain.connect(roarPanner);
    roarPanner.connect(this.getWorldDest(ctx));
    roarSrc.start(now, 1.3);

    this.fireRoarFilter = roarFilter;
    this.fireRoarGain = roarGain;
    this.fireRoarPanner = roarPanner;
  }

  private playCampfireCrackle(fireX: number, fireY: number, fireZ: number, fuelRatio: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || this.mutedState || !this.whiteCrackBuffer) return;
    const now = ctx.currentTime;

    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 2.8;
    panner.maxDistance = 26;
    panner.rolloffFactor = 1.45;
    this.setPannerPositionImmediate(
      panner,
      fireX + (Math.random() - 0.5) * 0.45,
      fireY + 0.35 + Math.random() * 0.35,
      fireZ + (Math.random() - 0.5) * 0.45,
      now
    );
    panner.connect(this.getWorldDest(ctx));

    // Crisp dry pine resin crackle / pop
    const isEmberPop = Math.random() < 0.28;
    const src = ctx.createBufferSource();
    src.buffer = this.whiteCrackBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(
      isEmberPop ? 950 + Math.random() * 750 : 2200 + Math.random() * 2400,
      now
    );
    bp.Q.setValueAtTime(isEmberPop ? 3.8 : 2.1, now);

    const dur = isEmberPop ? 0.036 : 0.014 + Math.random() * 0.018;
    const peak = (isEmberPop ? 0.22 : 0.14) * (0.45 + 0.55 * fuelRatio);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0005, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + dur);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(panner);
    src.start(now);
    src.stop(now + dur + 0.01);
  }

  /**
   * Spatial 3D campfire flame roar + procedural pine crackle/ember pops.
   */
  public updateCampfireAudio(
    active: boolean,
    fireX: number,
    fireY: number,
    fireZ: number,
    fuelRatio: number,
    playerX: number,
    playerZ: number
  ): void {
    if (this.mutedState || !active || fuelRatio <= 0.04) {
      if (this.ctx && this.fireRoarGain) {
        this.fireRoarGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.25);
      }
      this.nextFireCrackleAt = 0;
      return;
    }
    if (!this.ctx || this.ctx.state !== 'running') return;
    this.ensureCampfireAudioNodes(this.ctx);

    const t = this.ctx.currentTime;
    const clampedFuel = Math.max(0, Math.min(1, fuelRatio));
    const dist = Math.hypot(playerX - fireX, playerZ - fireZ);
    const proximity = Math.max(0, Math.min(1, 1 - (dist - 3) / 24));

    if (this.fireRoarPanner) {
      this.setPannerPosition(this.fireRoarPanner, fireX, fireY + 0.5, fireZ, t);
    }
    const roarLevel = proximity > 0.01 ? (0.045 + clampedFuel * 0.125) * proximity : 0;
    this.fireRoarGain?.gain.setTargetAtTime(roarLevel, t, 0.18);
    this.fireRoarFilter?.frequency.setTargetAtTime(135 + clampedFuel * 95, t, 0.25);

    // Trigger warm pine crackles & ember pops when within earshot of campfire
    if (dist < 22) {
      const nowMs = performance.now();
      if (this.nextFireCrackleAt === 0) {
        this.nextFireCrackleAt = nowMs + 180 + Math.random() * 480;
      } else if (nowMs >= this.nextFireCrackleAt) {
        this.playCampfireCrackle(fireX, fireY, fireZ, clampedFuel);
        const minGap = Math.max(110, 340 - clampedFuel * 180);
        this.nextFireCrackleAt = nowMs + minGap + Math.random() * 460;
      }
    }
  }

  /**
   * Distant atmospheric 3D-panned Carpathian wolf howl at night.
   */
  public playDistantWolfHowl(playerX: number, playerY: number, playerZ: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || this.mutedState) return;
    const now = ctx.currentTime;

    const angle = Math.random() * Math.PI * 2;
    const dist = 28 + Math.random() * 26;
    const wx = playerX + Math.cos(angle) * dist;
    const wy = playerY + 1.4;
    const wz = playerZ + Math.sin(angle) * dist;

    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 8;
    panner.maxDistance = 120;
    panner.rolloffFactor = 0.85;
    this.setPannerPositionImmediate(panner, wx, wy, wz, now);
    panner.connect(this.getWorldDest(ctx));

    const dur = 2.4 + Math.random() * 1.1;
    const baseHz = 295 + Math.random() * 65;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const vib = ctx.createOscillator();
    const vibGain = ctx.createGain();
    const formant = ctx.createBiquadFilter();
    const distLp = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    // Classic haunting wolf howl contour: low onset -> gliding peak -> long mourning fall
    osc1.frequency.setValueAtTime(baseHz * 0.76, now);
    osc1.frequency.exponentialRampToValueAtTime(baseHz * 1.32, now + dur * 0.28);
    osc1.frequency.setValueAtTime(baseHz * 1.30, now + dur * 0.56);
    osc1.frequency.exponentialRampToValueAtTime(baseHz * 0.82, now + dur);

    osc2.frequency.setValueAtTime(baseHz * 0.76 * 2.0, now);
    osc2.frequency.exponentialRampToValueAtTime(baseHz * 1.32 * 2.0, now + dur * 0.28);
    osc2.frequency.exponentialRampToValueAtTime(baseHz * 0.82 * 2.0, now + dur);

    vib.type = 'sine';
    vib.frequency.setValueAtTime(4.8, now);
    vibGain.gain.setValueAtTime(7.5, now);
    vib.connect(vibGain);
    vibGain.connect(osc1.frequency);

    const osc2Gain = ctx.createGain();
    osc2Gain.gain.setValueAtTime(0.22, now);

    formant.type = 'bandpass';
    formant.frequency.setValueAtTime(baseHz * 1.45, now);
    formant.Q.setValueAtTime(3.2, now);

    distLp.type = 'lowpass';
    distLp.frequency.setValueAtTime(1150, now);

    env.gain.setValueAtTime(0.0005, now);
    env.gain.linearRampToValueAtTime(0.18, now + dur * 0.24);
    env.gain.setValueAtTime(0.15, now + dur * 0.6);
    env.gain.exponentialRampToValueAtTime(0.0005, now + dur);

    osc1.connect(formant);
    osc2.connect(osc2Gain);
    osc2Gain.connect(formant);
    formant.connect(distLp);
    distLp.connect(env);
    env.connect(panner);

    osc1.start(now);
    osc2.start(now);
    vib.start(now);
    osc1.stop(now + dur + 0.05);
    osc2.stop(now + dur + 0.05);
    vib.stop(now + dur + 0.05);
  }

  public updateWeatherAudio(active: boolean, params: WeatherAudioParams): void {
    if (this.mutedState || !active) {
      if (this.ctx) {
        const t = this.ctx.currentTime;
        this.nightDroneGain?.gain.setTargetAtTime(0, t, 0.35);
        this.windRumbleGain?.gain.setTargetAtTime(0, t, 0.35);
        this.windHowlGain?.gain.setTargetAtTime(0, t, 0.35);
        this.fireRoarGain?.gain.setTargetAtTime(0, t, 0.35);
        this.worldLowpass?.frequency.setTargetAtTime(20000, t, 0.4);
      }
      this.nextFrostCrackAt = 0;
      this.nextWolfHowlAt = 0;
      return;
    }

    if (!this.ctx || this.ctx.state !== 'running') return;
    this.ensureWeatherAmbienceNodes(this.ctx);

    const t = this.ctx.currentTime;
    const clampedWind = Math.max(0, Math.min(1, params.windSpeed));
    const clampedShield = Math.max(0, Math.min(0.95, params.windShield));
    const windAudible = computeWindAudioVolume(clampedWind, clampedShield);

    // 1. Dynamic world bus lowpass (20000 Hz clear/warm -> ~750 Hz in blizzard/severe cold)
    const cutoffHz = computeWorldLowpassCutoffHz(
      params.blizzardStrength,
      params.temperatureC,
      params.coldSeverity
    );
    this.worldLowpass?.frequency.setTargetAtTime(cutoffHz, t, 0.45);

    // 2. Night forest drone
    const droneLevel = Math.max(0, params.nightStrength * 0.026 + params.outsideDarkness * 0.028);
    this.nightDroneGain?.gain.setTargetAtTime(droneLevel, t, 0.45);

    // 3. Ambient low rumble (brown noise lowpass 140-440 Hz, warmly muffled behind rocks/shelter)
    const rumbleCutoff = 140 + clampedWind * 290 * (1 - clampedShield * 0.58);
    this.windRumbleFilter?.frequency.setTargetAtTime(rumbleCutoff, t, 0.3);
    const rumbleGain = 0.018 + windAudible * 0.25 + params.blizzardStrength * 0.055 * (1 - clampedShield * 0.65);
    this.windRumbleGain?.gain.setTargetAtTime(rumbleGain, t, 0.35);

    // 4. Spatial howling wind (bandpass 350-900 Hz, Q 6-10, 0.12 Hz LFO, HRTF 10 m upwind)
    const howlCenterHz = 360 + (clampedWind * 360 + params.blizzardStrength * 110) * (1 - clampedShield * 0.42);
    const howlQ = 5.8 + clampedWind * 3.8;
    const howlLfoDepth = (95 + clampedWind * 145) * (1 - clampedShield * 0.35);
    this.windHowlFilter?.frequency.setTargetAtTime(howlCenterHz, t, 0.35);
    this.windHowlFilter?.Q.setTargetAtTime(howlQ, t, 0.35);
    this.windHowlLfoGain?.gain.setTargetAtTime(howlLfoDepth, t, 0.35);
    this.windHowlLfo?.frequency.setTargetAtTime(0.11 + clampedWind * 0.04, t, 0.5);

    if (this.windHowlPanner) {
      const dirLen = Math.hypot(params.windDirX, params.windDirZ) || 1;
      const ux = params.windDirX / dirLen;
      const uz = params.windDirZ / dirLen;
      // Source sits 10 m upwind (-windDir)
      const upwindX = params.playerX - ux * 10;
      const upwindY = params.playerY + 1.8;
      const upwindZ = params.playerZ - uz * 10;
      this.setPannerPosition(this.windHowlPanner, upwindX, upwindY, upwindZ, t);
    }

    const howlGain = Math.max(0.002, windAudible * 0.17 * (0.45 + params.blizzardStrength * 0.85));
    this.windHowlGain?.gain.setTargetAtTime(howlGain, t, 0.35);

    // 5. Procedural frost-cracking trees when temperatureC < -15°C (random 6-20 s interval)
    const nowMs = performance.now();
    if (params.temperatureC < -15) {
      if (this.nextFrostCrackAt === 0) {
        this.nextFrostCrackAt = nowMs + 6000 + Math.random() * 14000;
      } else if (nowMs >= this.nextFrostCrackAt) {
        this.playFrostCrackTree(params.playerX, params.playerY, params.playerZ);
        this.nextFrostCrackAt = nowMs + 6000 + Math.random() * 14000;
      }
    } else {
      this.nextFrostCrackAt = 0;
    }

    // 6. Distant atmospheric 3D-panned wolf howls at night (22-46 s interval)
    if (params.nightStrength > 0.55) {
      if (this.nextWolfHowlAt === 0) {
        this.nextWolfHowlAt = nowMs + 14000 + Math.random() * 18000;
      } else if (nowMs >= this.nextWolfHowlAt) {
        this.playDistantWolfHowl(params.playerX, params.playerY, params.playerZ);
        this.nextWolfHowlAt = nowMs + 24000 + Math.random() * 24000;
      }
    } else {
      this.nextWolfHowlAt = 0;
    }
  }

  public updateAmbience(active: boolean, nightStrength: number, outsideDarkness: number): void {
    this.updateWeatherAudio(active, {
      nightStrength,
      outsideDarkness,
      blizzardStrength: 0,
      windSpeed: 0.15,
      windDirX: 0.8,
      windDirZ: 0.6,
      windShield: 0,
      temperatureC: -4,
      coldSeverity: 0,
      playerX: 0,
      playerY: 1.5,
      playerZ: 0,
    });
  }

  /**
   * 3D spatialized Carpathian whistle (key G) using Web Audio HRTF PannerNode.
   * Zero arcade screen markers — teammates locate each other purely by ear in a blizzard.
   */
  public playWhistle3D(x: number, y: number, z: number, isSelf = false): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 5;
    panner.maxDistance = 135;
    panner.rolloffFactor = 0.9;
    this.setPannerPositionImmediate(panner, x, y, z, now);

    // Output goes through worldBus so blizzard muffles distant calls naturally
    panner.connect(this.getWorldDest(ctx));

    // Two-note resonant mountain call: quick rise -> clear sustain -> falling tail
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const vibrato = ctx.createOscillator();
    const vibGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc1.type = 'sine';
    osc2.type = 'triangle';
    const baseHz = isSelf ? 1480 : 1380;
    osc1.frequency.setValueAtTime(baseHz * 0.78, now);
    osc1.frequency.exponentialRampToValueAtTime(baseHz * 1.12, now + 0.14);
    osc1.frequency.setValueAtTime(baseHz * 1.12, now + 0.34);
    osc1.frequency.exponentialRampToValueAtTime(baseHz * 0.92, now + 0.62);

    osc2.frequency.setValueAtTime(baseHz * 0.78 * 2.0, now);
    osc2.frequency.exponentialRampToValueAtTime(baseHz * 1.12 * 2.0, now + 0.14);
    osc2.frequency.exponentialRampToValueAtTime(baseHz * 0.92 * 2.0, now + 0.62);

    vibrato.type = 'sine';
    vibrato.frequency.setValueAtTime(6.2, now);
    vibGain.gain.setValueAtTime(22, now);
    vibrato.connect(vibGain);
    vibGain.connect(osc1.frequency);

    const osc2Gain = ctx.createGain();
    osc2Gain.gain.setValueAtTime(0.14, now);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(baseHz * 1.08, now);
    filter.Q.setValueAtTime(2.4, now);

    const peak = isSelf ? 0.18 : 0.28;
    env.gain.setValueAtTime(0.0005, now);
    env.gain.linearRampToValueAtTime(peak, now + 0.055);
    env.gain.setValueAtTime(peak * 0.9, now + 0.38);
    env.gain.exponentialRampToValueAtTime(0.0006, now + 0.68);

    osc1.connect(filter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(filter);
    filter.connect(env);
    env.connect(panner);

    osc1.start(now);
    osc2.start(now);
    vibrato.start(now);
    osc1.stop(now + 0.72);
    osc2.stop(now + 0.72);
    vibrato.stop(now + 0.72);
  }

  /**
   * 3D signal flare ignition strike & hiss.
   */
  public playFlareIgnite(x: number, y: number, z: number): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const length = Math.floor((ctx.sampleRate || 44100) * 0.45);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate || 44100);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 1.3);
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2400, now);
    bp.frequency.exponentialRampToValueAtTime(1150, now + 0.42);
    bp.Q.setValueAtTime(1.4, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);

    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 4;
    panner.maxDistance = 65;
    this.setPannerPositionImmediate(panner, x, y, z, now);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(panner);
    panner.connect(this.getWorldDest(ctx));

    src.start(now);
    src.stop(now + 0.46);
  }

  public playSwing() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(88, now + 0.11);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(520, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.065, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.getWorldDest(ctx));
    osc.start(now);
    osc.stop(now + 0.13);
  }

  public playMeleeWhoosh(heavy = false, distance = 0, pan = 0) {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const duration = heavy ? 0.24 : 0.16;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    const startPitch = heavy ? 330 : 270;
    const pitch = startPitch * (0.9 + Math.random() * 0.2);
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(pitch * (heavy ? 0.22 : 0.3), now + duration);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(heavy ? 1050 : 760, now);
    filter.frequency.exponentialRampToValueAtTime(heavy ? 180 : 220, now + duration);
    const attenuation = 1 / (1 + Math.max(0, distance) * 0.16);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime((heavy ? 0.075 : 0.055) * attenuation, now + duration * 0.22);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(filter);
    filter.connect(gain);
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), now);
    gain.connect(panner);
    panner.connect(this.getWorldDest(ctx));
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  public playMeleeImpact(material: 'wood' | 'stone' | 'living', distance = 0, pan = 0) {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    if (!this.whiteCrackBuffer) {
      this.whiteCrackBuffer = this.createWhiteCrackBuffer(ctx);
    }
    const now = ctx.currentTime;
    const pitchScale = 0.88 + Math.random() * 0.24;
    const attenuation = 0.2 + 0.8 / (1 + Math.max(0, distance) * 0.2);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), now);
    panner.connect(this.getWorldDest(ctx));

    if (material === 'wood') {
      // Heavy hollow spruce trunk thud + crisp wood splinter crack
      const thud = ctx.createOscillator();
      const thudLp = ctx.createBiquadFilter();
      const thudGain = ctx.createGain();
      thud.type = 'triangle';
      thud.frequency.setValueAtTime(145 * pitchScale, now);
      thud.frequency.exponentialRampToValueAtTime(48 * pitchScale, now + 0.16);
      thudLp.type = 'lowpass';
      thudLp.frequency.setValueAtTime(520, now);
      thudGain.gain.setValueAtTime(0.001, now);
      thudGain.gain.linearRampToValueAtTime(0.24 * attenuation, now + 0.005);
      thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
      thud.connect(thudLp);
      thudLp.connect(thudGain);
      thudGain.connect(panner);
      thud.start(now);
      thud.stop(now + 0.18);

      const crack = ctx.createBufferSource();
      crack.buffer = this.whiteCrackBuffer;
      const crackBp = ctx.createBiquadFilter();
      crackBp.type = 'bandpass';
      crackBp.frequency.setValueAtTime(1450 * pitchScale, now);
      crackBp.Q.setValueAtTime(2.2, now);
      const crackGain = ctx.createGain();
      crackGain.gain.setValueAtTime(0.16 * attenuation, now);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      crack.connect(crackBp);
      crackBp.connect(crackGain);
      crackGain.connect(panner);
      crack.start(now);
      crack.stop(now + 0.06);
      return;
    }

    if (material === 'stone') {
      // Metallic pickaxe ring + sharp granite chip crack
      const ring = ctx.createOscillator();
      const ring2 = ctx.createOscillator();
      const ringGain = ctx.createGain();
      ring.type = 'triangle';
      ring2.type = 'sine';
      ring.frequency.setValueAtTime(1820 * pitchScale, now);
      ring.frequency.exponentialRampToValueAtTime(1520 * pitchScale, now + 0.17);
      ring2.frequency.setValueAtTime(2940 * pitchScale, now);
      ringGain.gain.setValueAtTime(0.001, now);
      ringGain.gain.linearRampToValueAtTime(0.11 * attenuation, now + 0.003);
      ringGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.18);
      ring.connect(ringGain);
      ring2.connect(ringGain);
      ringGain.connect(panner);
      ring.start(now);
      ring2.start(now);
      ring.stop(now + 0.19);
      ring2.stop(now + 0.14);

      const chip = ctx.createBufferSource();
      chip.buffer = this.whiteCrackBuffer;
      const chipHp = ctx.createBiquadFilter();
      chipHp.type = 'bandpass';
      chipHp.frequency.setValueAtTime(3100 * pitchScale, now);
      chipHp.Q.setValueAtTime(1.5, now);
      const chipGain = ctx.createGain();
      chipGain.gain.setValueAtTime(0.19 * attenuation, now);
      chipGain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      chip.connect(chipHp);
      chipHp.connect(chipGain);
      chipGain.connect(panner);
      chip.start(now);
      chip.stop(now + 0.055);
      return;
    }

    // Living impact
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220 * pitchScale, now);
    osc.frequency.exponentialRampToValueAtTime(74 * pitchScale, now + 0.16);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(820, now);
    filter.frequency.exponentialRampToValueAtTime(240, now + 0.16);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.19 * attenuation, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(panner);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  /**
   * Procedural tree-fall sound: groaning pine fiber creak followed by a snow-muffled crash.
   */
  public playTreeFall(x: number, y: number, z: number): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    if (!this.brownNoiseBuffer) {
      this.brownNoiseBuffer = this.createBrownNoiseBuffer(ctx, 8);
    }
    const now = ctx.currentTime;

    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 5;
    panner.maxDistance = 65;
    panner.rolloffFactor = 1.1;
    this.setPannerPositionImmediate(panner, x, y + 2, z, now);
    panner.connect(this.getWorldDest(ctx));

    // Phase 1: Wood fiber creak (0.0 -> 0.42s)
    const creak = ctx.createOscillator();
    const creakBp = ctx.createBiquadFilter();
    const creakGain = ctx.createGain();
    creak.type = 'sawtooth';
    creak.frequency.setValueAtTime(165, now);
    creak.frequency.exponentialRampToValueAtTime(72, now + 0.42);
    creakBp.type = 'bandpass';
    creakBp.frequency.setValueAtTime(420, now);
    creakBp.Q.setValueAtTime(4.2, now);
    creakGain.gain.setValueAtTime(0.001, now);
    creakGain.gain.linearRampToValueAtTime(0.18, now + 0.08);
    creakGain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
    creak.connect(creakBp);
    creakBp.connect(creakGain);
    creakGain.connect(panner);
    creak.start(now);
    creak.stop(now + 0.46);

    // Phase 2: Heavy snow-muffled trunk impact & pine bough crash (0.34s -> 0.95s)
    const crashStart = now + 0.34;
    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(88, crashStart);
    thump.frequency.exponentialRampToValueAtTime(28, crashStart + 0.38);
    thumpGain.gain.setValueAtTime(0.001, crashStart);
    thumpGain.gain.linearRampToValueAtTime(0.32, crashStart + 0.02);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, crashStart + 0.42);
    thump.connect(thumpGain);
    thumpGain.connect(panner);
    thump.start(crashStart);
    thump.stop(crashStart + 0.44);

    const rustle = ctx.createBufferSource();
    rustle.buffer = this.brownNoiseBuffer;
    const rustleLp = ctx.createBiquadFilter();
    rustleLp.type = 'lowpass';
    rustleLp.frequency.setValueAtTime(980, crashStart);
    rustleLp.frequency.exponentialRampToValueAtTime(220, crashStart + 0.56);
    const rustleGain = ctx.createGain();
    rustleGain.gain.setValueAtTime(0.001, crashStart);
    rustleGain.gain.linearRampToValueAtTime(0.28, crashStart + 0.04);
    rustleGain.gain.exponentialRampToValueAtTime(0.001, crashStart + 0.58);
    rustle.connect(rustleLp);
    rustleLp.connect(rustleGain);
    rustleGain.connect(panner);
    rustle.start(crashStart, Math.random() * 4);
    rustle.stop(crashStart + 0.6);
  }

  /**
   * Crisp rhythmic snow-crunch footstep (or cold lake wading splash).
   */
  public playSnowFootstep(sprint: boolean, inWater = false): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || this.mutedState) return;
    if (!this.whiteCrackBuffer) {
      this.whiteCrackBuffer = this.createWhiteCrackBuffer(ctx);
    }
    const now = ctx.currentTime;
    const dest = this.getWorldDest(ctx);

    if (inWater) {
      const src = ctx.createBufferSource();
      src.buffer = this.whiteCrackBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(700 + Math.random() * 420, now);
      bp.Q.setValueAtTime(1.1, now);
      const gain = ctx.createGain();
      const vol = sprint ? 0.11 : 0.075;
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(vol, now + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.06);
      src.connect(bp);
      bp.connect(gain);
      gain.connect(dest);
      src.start(now);
      src.stop(now + 0.065);
      return;
    }

    // Packed winter snow crunch: filtered high-mid grain burst + subtle boot heel thud
    const crunch = ctx.createBufferSource();
    crunch.buffer = this.whiteCrackBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime((sprint ? 1680 : 1420) + Math.random() * 480, now);
    bp.Q.setValueAtTime(1.45, now);

    const crunchGain = ctx.createGain();
    const vol = sprint ? 0.088 : 0.056;
    crunchGain.gain.setValueAtTime(0.0008, now);
    crunchGain.gain.linearRampToValueAtTime(vol, now + 0.009);
    crunchGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.058);

    crunch.connect(bp);
    bp.connect(crunchGain);
    crunchGain.connect(dest);
    crunch.start(now);
    crunch.stop(now + 0.06);

    const thud = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(sprint ? 96 : 82, now);
    thud.frequency.exponentialRampToValueAtTime(42, now + 0.055);
    thudGain.gain.setValueAtTime(sprint ? 0.05 : 0.032, now);
    thudGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.06);
    thud.connect(thudGain);
    thudGain.connect(dest);
    thud.start(now);
    thud.stop(now + 0.065);
  }

  /**
   * Warm sizzling sound when roasting meat or berries over the campfire.
   */
  public playCookSizzle(x: number, y: number, z: number): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const sampleRate = ctx.sampleRate || 44100;
    const len = Math.floor(sampleRate * 0.55);
    const buf = ctx.createBuffer(1, len, sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const env = Math.sin(t * Math.PI);
      const pop = Math.random() < 0.015 ? 2.4 : 0.7;
      ch[i] = (Math.random() * 2 - 1) * env * pop * 0.45;
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(2600, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.16, now);

    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 3;
    panner.maxDistance = 24;
    this.setPannerPositionImmediate(panner, x, y + 0.6, z, now);

    src.connect(hp);
    hp.connect(gain);
    gain.connect(panner);
    panner.connect(this.getWorldDest(ctx));
    src.start(now);
    src.stop(now + 0.57);
  }

  public playBowDraw(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const bp = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(195, now + 0.24);
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(480, now);
    bp.Q.setValueAtTime(4.5, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.045, now + 0.07);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    osc.connect(bp);
    bp.connect(gain);
    gain.connect(this.getWorldDest(ctx));
    osc.start(now);
    osc.stop(now + 0.27);
  }

  public playChop() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.11);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain);
    gain.connect(this.getWorldDest(ctx));
    osc.start(now);
    osc.stop(now + 0.13);
  }

  public playSnowLand() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const length = Math.floor(ctx.sampleRate * 0.14);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      samples[i] = (Math.random() * 2 - 1) * (1 - i / length);
    }
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = buffer;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(780, now);
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.getWorldDest(ctx));
    source.start(now);
    source.stop(now + 0.15);
  }

  public playShoot() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    if (!this.whiteCrackBuffer) {
      this.whiteCrackBuffer = this.createWhiteCrackBuffer(ctx);
    }
    const now = ctx.currentTime;
    const dest = this.getWorldDest(ctx);

    // Taut bowstring twang
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(128, now + 0.16);
    gain.gain.setValueAtTime(0.17, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.19);

    // Crisp arrow fletching air whoosh
    const whoosh = ctx.createBufferSource();
    whoosh.buffer = this.whiteCrackBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(2200, now);
    hp.Q.setValueAtTime(1.2, now);
    const wGain = ctx.createGain();
    wGain.gain.setValueAtTime(0.09, now);
    wGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    whoosh.connect(hp);
    hp.connect(wGain);
    wGain.connect(dest);
    whoosh.start(now);
    whoosh.stop(now + 0.065);
  }

  public playHit() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(65, now + 0.1);
    gain.gain.setValueAtTime(0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(gain);
    gain.connect(this.getWorldDest(ctx));
    osc.start(now);
    osc.stop(now + 0.12);
  }

  public playStoke() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.25);
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain);
    gain.connect(this.getWorldDest(ctx));
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playBuild() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    [130, 195].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, now + idx * 0.06);
      gain.gain.setValueAtTime(0.09, now + idx * 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.06 + 0.1);
      osc.connect(gain);
      gain.connect(this.getWorldDest(ctx));
      osc.start(now + idx * 0.06);
      osc.stop(now + idx * 0.06 + 0.11);
    });
  }

  public playWaveHorn() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.linearRampToValueAtTime(146.8, now + 0.28);
    osc.frequency.linearRampToValueAtTime(130.8, now + 0.7);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.12, now + 0.12);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
    osc.connect(gain);
    gain.connect(this.getWorldDest(ctx));
    osc.start(now);
    osc.stop(now + 0.8);
  }

  public playNightFall() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    [196, 293.66].forEach((frequency, index) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + index * 0.24;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0005, start);
      gain.gain.linearRampToValueAtTime(0.045, start + 0.32);
      gain.gain.exponentialRampToValueAtTime(0.0005, start + 1.7);
      osc.connect(gain);
      gain.connect(this.getWorldDest(ctx));
      osc.start(start);
      osc.stop(start + 1.75);
    });
  }

  public playDawn() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    [261.6, 329.6, 392.0, 523.3].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      gain.gain.setValueAtTime(0.001, now + i * 0.11);
      gain.gain.linearRampToValueAtTime(0.09, now + i * 0.11 + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.65);
      osc.connect(gain);
      gain.connect(this.getWorldDest(ctx));
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.7);
    });
  }

  public playRevive() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    [330, 440, 554].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.08);
      gain.gain.setValueAtTime(0.12, now + i * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.25);
      osc.connect(gain);
      gain.connect(this.getWorldDest(ctx));
      osc.start(now + i * 0.08);
      osc.stop(now + i * 0.08 + 0.26);
    });
  }

  public playCraft() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    [220, 330, 440].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.055);
      gain.gain.setValueAtTime(0.11, now + i * 0.055);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.055 + 0.14);
      osc.connect(gain);
      gain.connect(this.masterGain ?? ctx.destination);
      osc.start(now + i * 0.055);
      osc.stop(now + i * 0.055 + 0.15);
    });
  }

  public playConsume() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.18);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(gain);
    gain.connect(this.masterGain ?? ctx.destination);
    osc.start(now);
    osc.stop(now + 0.21);
  }
}

export const soundEngine = new SoundEngine();
