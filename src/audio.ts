/** All sound is synthesized with Web Audio: no audio files. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private engineFilter!: BiquadFilterNode;
  private engineGain!: GainNode;
  private hum!: OscillatorNode;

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
