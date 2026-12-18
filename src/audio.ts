/** All sound is synthesized with Web Audio: no audio files. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private engineFilter!: BiquadFilterNode;
  private engineGain!: GainNode;
  private hum!: OscillatorNode;
  private lockOsc!: OscillatorNode;
  private lockGain!: GainNode;
  private warnOsc!: OscillatorNode;
  private warnGain!: GainNode;

  /** Must be called from a user gesture (iOS). */
  unlock() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.7;
    this.master.connect(ctx.destination);

    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // Engine: filtered noise roar plus a low hum.
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 400;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    src.connect(this.engineFilter).connect(this.engineGain).connect(this.master);
    src.start();
    this.hum = ctx.createOscillator();
    this.hum.type = 'sawtooth';
    this.hum.frequency.value = 55;
    const humGain = ctx.createGain();
    humGain.gain.value = 0.025;
    const humFilter = ctx.createBiquadFilter();
    humFilter.type = 'lowpass';
    humFilter.frequency.value = 220;
    this.hum.connect(humFilter).connect(humGain).connect(this.engineGain);
    this.hum.start();

    // Seeker tone (lock) and missile-warning alarm, gated each frame by `tones()`.
    this.lockOsc = ctx.createOscillator();
    this.lockOsc.type = 'sine';
    this.lockGain = ctx.createGain();
    this.lockGain.gain.value = 0;
    this.lockOsc.connect(this.lockGain).connect(this.master);
    this.lockOsc.start();
    this.warnOsc = ctx.createOscillator();
    this.warnOsc.type = 'square';
    this.warnGain = ctx.createGain();
    this.warnGain.gain.value = 0;
    const warnFilter = ctx.createBiquadFilter();
    warnFilter.type = 'lowpass';
    warnFilter.frequency.value = 2200;
    this.warnOsc.connect(warnFilter).connect(this.warnGain).connect(this.master);
    this.warnOsc.start();
  }

  /** lock: 0 none, 0..1 locking (beeps), 1 locked (steady). warning: missile inbound. */
  tones(lock: number, locked: boolean, warning: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    let lg = 0;
    if (locked) {
      this.lockOsc.frequency.setTargetAtTime(1450, t, 0.01);
      lg = 0.07;
    } else if (lock > 0) {
      this.lockOsc.frequency.setTargetAtTime(950, t, 0.01);
      lg = Math.floor(t * 9) % 2 === 0 ? 0.06 : 0;
    }
    this.lockGain.gain.setTargetAtTime(lg, t, 0.008);
    let wg = 0;
    if (warning) {
      const phase = Math.floor(t * 6);
      this.warnOsc.frequency.setTargetAtTime(phase % 2 ? 640 : 880, t, 0.005);
      wg = 0.05;
    }
    this.warnGain.gain.setTargetAtTime(wg, t, 0.01);
  }

  launch() {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 0.7;
    f.frequency.setValueAtTime(400, t);
    f.frequency.exponentialRampToValueAtTime(2400, t + 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.1);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + 1.2);
  }

  damage() {
    this.burst(0.6, 220, 'lowpass', 1.0);
    this.burst(0.25, 2500, 'bandpass', 0.35);
  }

  flare() {
    this.burst(0.25, 3200, 'highpass', 0.18);
  }

  suspend() {
    void this.ctx?.suspend();
  }

  resume() {
    void this.ctx?.resume();
  }

  engine(speed: number, boosting: boolean, on: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.engineGain.gain.setTargetAtTime(on ? (boosting ? 0.3 : 0.18) : 0, t, 0.25);
    this.engineFilter.frequency.setTargetAtTime(250 + speed * (boosting ? 3.2 : 2), t, 0.3);
    this.hum.frequency.setTargetAtTime(45 + speed * 0.12, t, 0.3);
  }

  private burst(dur: number, freq: number, type: BiquadFilterType, vol: number, q = 1) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
  }

  gun() {
    this.burst(0.07, 1400, 'bandpass', 0.22, 0.8);
  }

  hit() {
    this.burst(0.05, 3000, 'highpass', 0.12);
  }

  explosion() {
    this.burst(1.4, 500, 'lowpass', 0.9);
    this.burst(0.4, 1800, 'bandpass', 0.3);
  }
}
