import { REMIX } from '../remix.config.ts';

/**
 * AAA Real-World Hydrophone + Foley Underwater Soundscape:
 * Streams authentic CC0 & NOAA Public Domain underwater hydrophone recordings:
 *  - /audio/underwater_bed.mp3  (CC0 Caribbean Sea hydrophone ambience, Felix Blume)
 *  - /audio/reef_life.mp3       (NOAA Public Domain American Samoa coral reef snapping shrimp & damselfish)
 *  - /audio/abyss_pressure.mp3  (Deep sub-bass abyssal pressure cavern bed)
 *  - /audio/humpback_whale.mp3  (Public Domain Humpback Whale hydrophone calls)
 *  - /audio/blue_whale.mp3      (NOAA Public Domain Pacific deep-ocean Blue Whale call)
 *
 * Layered with a 2.8s underwater convolution reverb bus, hydrodynamic bubble cascades,
 * distant sonar beacon telemetry pings, and predator Great White sub-bass tension!
 */
export class OceanAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private reverb: ConvolverNode | null = null;
  private reverbReturn: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;

  // Real decoded hydrophone AudioBuffers
  private humpbackBuf: AudioBuffer | null = null;
  private blueWhaleBuf: AudioBuffer | null = null;

  // Dynamic stem buses
  private bedFilter: BiquadFilterNode | null = null;
  private bedGain: GainNode | null = null;
  private reefGain: GainNode | null = null;
  private abyssGain: GainNode | null = null;

  // Hydrodynamic swim rush + predator sub-bass
  private rushGain: GainNode | null = null;
  private rushFilter: BiquadFilterNode | null = null;
  private dangerOsc: OscillatorNode | null = null;
  private dangerOsc2: OscillatorNode | null = null;
  private dangerGain: GainNode | null = null;

  private whaleTimer = 4.2;
  private bubbleAccum = 0;
  private heartAccum = 0;
  private sonarAccum = 0;
  private started = false;
  private muted = true;
  private pausedByLifecycle = false;
  private bubbleTimers = new Set<ReturnType<typeof setTimeout>>();

  init(): void {
    if (this.started) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    // Master dynamics compressor -> prevents clipping on loud whale sub-bass + shark lunges!
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 18;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.015;
    comp.release.value = 0.25;

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : REMIX.sound.volume;
    this.master.connect(comp).connect(ctx.destination);

    // 2.8-second lush deep-ocean underwater convolution reverb IR
    const irLen = Math.floor(ctx.sampleRate * 2.8);
    const irBuf = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = irBuf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < irLen; i++) {
        const t = i / irLen;
        const env = Math.pow(1 - t, 2.6);
        const w = (Math.random() * 2 - 1) * env;
        // Progressive high-frequency water absorption inside reverb tail
        lp += (w - lp) * (0.18 - t * 0.14);
        d[i] = lp * 0.75;
      }
    }
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = irBuf;
    this.reverbReturn = ctx.createGain();
    this.reverbReturn.gain.value = 0.42;
    this.reverb.connect(this.reverbReturn).connect(this.master);

    // 3s white noise buffer for hydrodynamic camera rush & bubble turbulence
    const len = ctx.sampleRate * 3;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const nd = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) nd[i] = Math.random() * 2 - 1;

    // Dynamic swim flow rush around GoPro housing
    const rSrc = ctx.createBufferSource();
    rSrc.buffer = this.noiseBuf;
    rSrc.loop = true;
    this.rushFilter = ctx.createBiquadFilter();
    this.rushFilter.type = 'bandpass';
    this.rushFilter.frequency.value = 300;
    this.rushFilter.Q.value = 0.85;
    this.rushGain = ctx.createGain();
    this.rushGain.gain.value = 0.008;
    rSrc.connect(this.rushFilter).connect(this.rushGain).connect(this.master);
    rSrc.start();

    // Predator Great White sub-bass detuned dread drone (silent until shark closes in!)
    this.dangerOsc = ctx.createOscillator();
    this.dangerOsc.type = 'sine';
    this.dangerOsc.frequency.value = 36;
    this.dangerOsc2 = ctx.createOscillator();
    this.dangerOsc2.type = 'triangle';
    this.dangerOsc2.frequency.value = 54.4;
    const dLp = ctx.createBiquadFilter();
    dLp.type = 'lowpass';
    dLp.frequency.value = 115;
    this.dangerGain = ctx.createGain();
    this.dangerGain.gain.value = 0.0;
    this.dangerOsc.connect(dLp);
    this.dangerOsc2.connect(dLp);
    dLp.connect(this.dangerGain).connect(this.master);
    this.dangerOsc.start();
    this.dangerOsc2.start();

    // Prepare real hydrophone stem buses & stream authentic MP3 recordings asynchronously
    this.bedFilter = ctx.createBiquadFilter();
    this.bedFilter.type = 'lowpass';
    this.bedFilter.frequency.value = 1800;
    this.bedFilter.Q.value = 0.7;
    this.bedGain = ctx.createGain();
    this.bedGain.gain.value = 0.0;
    this.bedFilter.connect(this.bedGain).connect(this.master);

    this.reefGain = ctx.createGain();
    this.reefGain.gain.value = 0.0;
    this.reefGain.connect(this.master);

    this.abyssGain = ctx.createGain();
    this.abyssGain.gain.value = 0.0;
    this.abyssGain.connect(this.master);

    void this.loadRealHydrophoneStems();
    this.started = true;
  }

  private async fetchBuffer(url: string): Promise<AudioBuffer | null> {
    if (!this.ctx) return null;
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      return await this.ctx.decodeAudioData(arr);
    } catch {
      return null;
    }
  }

  private async loadRealHydrophoneStems(): Promise<void> {
    if (!this.ctx) return;
    const [bedBuf, reefBuf, abyssBuf, humpBuf, blueBuf] = await Promise.all([
      this.fetchBuffer('./audio/underwater_bed.mp3'),
      this.fetchBuffer('./audio/reef_life.mp3'),
      this.fetchBuffer('./audio/abyss_pressure.mp3'),
      this.fetchBuffer('./audio/humpback_whale.mp3'),
      this.fetchBuffer('./audio/blue_whale.mp3'),
    ]);

    this.humpbackBuf = humpBuf;
    this.blueWhaleBuf = blueBuf;

    if (!this.ctx) return;
    const t = this.ctx.currentTime;

    if (bedBuf && this.bedFilter && this.bedGain) {
      const s = this.ctx.createBufferSource();
      s.buffer = bedBuf;
      s.loop = true;
      s.connect(this.bedFilter);
      s.start();
      this.bedGain.gain.setTargetAtTime(0.46, t, 0.8);
    }
    if (reefBuf && this.reefGain) {
      const s = this.ctx.createBufferSource();
      s.buffer = reefBuf;
      s.loop = true;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 260;
      s.connect(hp).connect(this.reefGain);
      s.start();
      this.reefGain.gain.setTargetAtTime(0.32, t, 0.8);
    }
    if (abyssBuf && this.abyssGain) {
      const s = this.ctx.createBufferSource();
      s.buffer = abyssBuf;
      s.loop = true;
      s.connect(this.abyssGain);
      s.start();
      this.abyssGain.gain.setTargetAtTime(0.08, t, 0.8);
    }
  }

  resume(): void {
    this.pausedByLifecycle = false;
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  suspend(): void {
    for (const id of this.bubbleTimers) clearTimeout(id);
    this.bubbleTimers.clear();
    if (this.ctx && this.ctx.state === 'running') {
      this.pausedByLifecycle = true;
      void this.ctx.suspend().catch(() => {});
    }
  }

  resumeFromPause(): void {
    if (!this.pausedByLifecycle) return;
    this.pausedByLifecycle = false;
    if (!this.muted && this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (!this.muted) this.pausedByLifecycle = false;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : REMIX.sound.volume, this.ctx.currentTime, 0.06);
    }
    return this.muted;
  }

  update(dt: number, depth: number, speed: number, danger: number, zPos: number, bioSense = 0): void {
    if (!this.ctx || !this.started || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;

    // 1. Depth-adaptive hydrophone acoustic coloration + sensory hush during Lorenzini Bio-Sense!
    const dNorm = Math.min(1, Math.max(0, (depth - 4.0) / 22.0));
    const reefProx = Math.max(0, 1 - Math.max(0, (-zPos - 7.0) / 13.0)) * (1 - dNorm * 0.85);

    if (this.bedFilter && this.bedGain) {
      this.bedFilter.frequency.setTargetAtTime((2200 - dNorm * 1720) * (1 - bioSense * 0.58), t, 0.20);
      this.bedGain.gain.setTargetAtTime(0.44 - dNorm * 0.10 - bioSense * 0.12, t, 0.20);
    }
    if (this.reefGain) {
      this.reefGain.gain.setTargetAtTime((0.02 + reefProx * 0.36) * (1 - bioSense * 0.6), t, 0.22);
    }
    if (this.abyssGain) {
      this.abyssGain.gain.setTargetAtTime(0.06 + dNorm * dNorm * 0.56 + bioSense * 0.22, t, 0.22);
    }

    // 2. Fluid water flow rush + organic micro-bubbles slipping past camera dome port
    const sNorm = Math.min(1, speed / 7.2);
    if (this.rushGain && this.rushFilter) {
      this.rushGain.gain.setTargetAtTime(0.008 + sNorm * sNorm * 0.14, t, 0.08);
      this.rushFilter.frequency.setTargetAtTime(220 + sNorm * 460, t, 0.08);
    }
    this.bubbleAccum += dt * (0.9 + sNorm * 7.5);
    if (this.bubbleAccum >= 1.0) {
      this.bubbleAccum = 0;
      if (Math.random() < 0.35 + sNorm * 0.55) {
        this.playMicroBubble(0.28 + sNorm * 0.65);
      }
    }

    // 3. Real NOAA / Public Domain Humpback & Blue Whale hydrophone calls echoed across the deep canyon!
    this.whaleTimer -= dt;
    if (this.whaleTimer <= 0) {
      this.whaleTimer = REMIX.sound.whaleCallPause + Math.random() * 14.0;
      this.playRealWhaleCall(0.42 + dNorm * 0.58);
    }

    // 4. Subtle distant oceanographic beacon sonar ping drifting through deep canyon reverb
    this.sonarAccum += dt;
    if (this.sonarAccum >= 5.2) {
      this.sonarAccum = 0;
      if (Math.random() < 0.65) {
        this.playDistantBeaconPing(0.22 + dNorm * 0.25);
      }
    }

    // 5. Predator Great White Shark proximity dread & muffled underwater heartbeat
    if (this.dangerGain && this.dangerOsc && this.dangerOsc2) {
      this.dangerGain.gain.setTargetAtTime(danger * danger * REMIX.sound.dangerDrone, t, 0.14);
      this.dangerOsc.frequency.setTargetAtTime(34 + danger * 12, t, 0.14);
      this.dangerOsc2.frequency.setTargetAtTime(51.5 + danger * 17, t, 0.14);
    }
    if (danger > 0.16) {
      const interval = 0.94 - danger * 0.46;
      this.heartAccum += dt;
      if (this.heartAccum >= interval) {
        this.heartAccum = 0;
        this.playHeartbeat(danger);
      }
    }
  }

  private playRealWhaleCall(presence: number): void {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    const useBlue = Math.random() < 0.42 && this.blueWhaleBuf !== null;
    const buf = useBlue ? this.blueWhaleBuf : this.humpbackBuf;
    if (!buf) return;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    // Slight organic playback pitch variance so no two calls ever sound repeated
    src.playbackRate.value = 0.90 + Math.random() * 0.18;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = useBlue ? 340 : 1050;

    const pan = this.ctx.createStereoPanner();
    pan.pan.value = (Math.random() - 0.5) * 1.3;

    const g = this.ctx.createGain();
    const maxVol = (useBlue ? 0.34 : 0.24) * presence;
    const dur = Math.min(buf.duration, 9.5);
    const startOff = Math.max(0, Math.random() * Math.max(0, buf.duration - dur));
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(maxVol, t + 1.2);
    g.gain.setValueAtTime(maxVol, t + dur - 1.8);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    src.connect(lp).connect(g).connect(pan);
    pan.connect(this.master);
    if (this.reverb) pan.connect(this.reverb);
    src.start(t, startOff, dur + 0.1);
  }

  private playMicroBubble(energy: number): void {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    // Real Minnaert resonant bubble physics: rapid upward frequency chirp!
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    const f0 = 320 + Math.random() * 780;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f0 * (1.55 + Math.random() * 0.55), t + 0.042);

    const g = this.ctx.createGain();
    const vol = (0.014 + Math.random() * 0.022) * energy;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.048);

    const pan = this.ctx.createStereoPanner();
    pan.pan.value = (Math.random() - 0.5) * 1.4;
    osc.connect(g).connect(pan).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.055);
  }

  private playDistantBeaconPing(level: number): void {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1920, t);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.016 * level, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    const pan = this.ctx.createStereoPanner();
    pan.pan.value = (Math.random() - 0.5) * 0.9;
    osc.connect(g).connect(pan);
    pan.connect(this.master);
    if (this.reverb) pan.connect(this.reverb);
    osc.start(t);
    osc.stop(t + 0.22);
  }

  private playHeartbeat(danger: number): void {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    for (const [offset, gainScale] of [[0, 1.0], [0.18, 0.65]]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(62, t + offset);
      osc.frequency.exponentialRampToValueAtTime(29, t + offset + 0.15);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + offset);
      g.gain.exponentialRampToValueAtTime(REMIX.sound.heartbeat * danger * gainScale, t + offset + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0001, t + offset + 0.19);
      osc.connect(g).connect(this.master);
      osc.start(t + offset);
      osc.stop(t + offset + 0.22);
    }
  }

  playTailBurst(): void {
    if (!this.ctx || !this.master || !this.noiseBuf || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    // Heavy underwater tail-kick hydro-thump + turbulent water slipstream + bubble trail cascade!
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(98, t);
    osc.frequency.exponentialRampToValueAtTime(30, t + 0.21);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.001, t);
    og.gain.exponentialRampToValueAtTime(0.28, t + 0.018);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    osc.connect(og).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.27);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(720, t);
    bp.frequency.exponentialRampToValueAtTime(190, t + 0.42);
    bp.Q.value = 1.0;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.001, t);
    ng.gain.exponentialRampToValueAtTime(0.18, t + 0.025);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.44);
    src.connect(bp).connect(ng).connect(this.master);
    src.start(t, Math.random() * 1.8, 0.46);

    // Burst of 6 rapid real Minnaert micro-bubbles trailing the tail kick!
    for (let i = 0; i < 6; i++) {
      const id = setTimeout(() => {
        this.bubbleTimers.delete(id);
        this.playMicroBubble(0.85);
      }, i * 32 + Math.random() * 18);
      this.bubbleTimers.add(id);
    }
  }

  playPearlCollect(count: number): void {
    if (!this.ctx || !this.master || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    // Authentic oceanographic sonar transponder double-ping recovery echo
    const freqs = [587.33, 659.25, 783.99, 880.0, 1046.5];
    const base = freqs[Math.min(freqs.length - 1, Math.max(0, count - 1))];
    for (const [off, mult, vol] of [[0, 1.0, 0.15], [0.13, 1.5, 0.11]]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base * mult, t + off);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + off);
      g.gain.exponentialRampToValueAtTime(vol, t + off + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + off + 0.85);
      osc.connect(g).connect(this.master);
      if (this.reverb) g.connect(this.reverb);
      osc.start(t + off);
      osc.stop(t + off + 0.9);
    }
  }

  playBioSenseToggle(active: boolean): void {
    if (!this.ctx || !this.master || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    // Sci-fi Ampullae of Lorenzini EM sonar activation sweep + sub-harmonic resonance
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(active ? 160 : 540, t);
    osc.frequency.exponentialRampToValueAtTime(active ? 860 : 120, t + 0.42);

    const sub = this.ctx.createOscillator();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(active ? 44 : 68, t);
    sub.frequency.exponentialRampToValueAtTime(active ? 72 : 34, t + 0.52);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(active ? 0.14 : 0.08, t + 0.035);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);

    osc.connect(g);
    sub.connect(g);
    g.connect(this.master);
    if (this.reverb) g.connect(this.reverb);
    osc.start(t);
    sub.start(t);
    osc.stop(t + 0.6);
    sub.stop(t + 0.6);
  }

  playSharkHit(): void {
    if (!this.ctx || !this.master || !this.noiseBuf || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    // Massive sub-bass water-displacement lunge thud + turbulent jaw-rush blast
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(92, t);
    osc.frequency.exponentialRampToValueAtTime(22, t + 0.65);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 175;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.exponentialRampToValueAtTime(0.42, t + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.72);
    osc.connect(lp).connect(g).connect(this.master);
    if (this.reverb) g.connect(this.reverb);
    osc.start(t);
    osc.stop(t + 0.75);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'lowpass';
    bp.frequency.setValueAtTime(920, t);
    bp.frequency.exponentialRampToValueAtTime(160, t + 0.55);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.001, t);
    ng.gain.exponentialRampToValueAtTime(0.30, t + 0.02);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.58);
    src.connect(bp).connect(ng).connect(this.master);
    src.start(t, Math.random() * 1.5, 0.6);
  }

  dispose(): void {
    for (const id of this.bubbleTimers) clearTimeout(id);
    this.bubbleTimers.clear();
    const ctx = this.ctx;
    this.ctx = null;
    this.started = false;
    this.pausedByLifecycle = false;
    this.master = null;
    this.reverb = null;
    this.reverbReturn = null;
    this.noiseBuf = null;
    this.humpbackBuf = null;
    this.blueWhaleBuf = null;
    this.bedFilter = null;
    this.bedGain = null;
    this.reefGain = null;
    this.abyssGain = null;
    this.rushGain = null;
    this.rushFilter = null;
    this.dangerOsc = null;
    this.dangerOsc2 = null;
    this.dangerGain = null;
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {});
    }
  }
}
