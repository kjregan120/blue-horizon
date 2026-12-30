import { Music, type TrackName } from './music';
import { settings } from './settings';

const MASTER = 0.9;
const MUSIC = 0.55;
/** Volume setting (0..10) to gain: 8 is 1, and low steps stay usefully quiet. */
const level = (v: number) => Math.pow(v / 8, 1.6);

const GUN = 0.5;
const SHOTS = 75; // per second, the rate of a point-defence cannon

/** One second of rotary-cannon fire that loops without a seam. */
function cannonLoop(ctx: AudioContext) {
  const rate = ctx.sampleRate;
  const buf = ctx.createBuffer(1, rate, rate);
  const d = buf.getChannelData(0);
  const len = Math.floor(rate * 0.03);
  for (let s = 0; s < SHOTS; s++) {
    // No two shots quite alike: that's the rasp. The gaps between them are the buzz.
    const start = Math.floor(((s + (Math.random() - 0.5) * 0.07) / SHOTS) * rate);
    const loud = 0.8 + Math.random() * 0.35;
    const thump = 105 + Math.random() * 20;
    let low = 0;
    for (let i = 0; i < len; i++) {
      const t = i / rate;
      const n = Math.random() * 2 - 1;
      low += (n - low) * 0.12;
      const v = n * 0.75 * Math.exp(-t / 0.0018) + low * 2.2 * Math.exp(-t / 0.006) + Math.sin(2 * Math.PI * thump * t) * 0.8 * Math.exp(-t / 0.007);
      d[(start + i + rate) % rate] += v * loud;
    }
  }
  for (let i = 0; i < rate; i++) d[i] = Math.tanh(d[i] * 1.3) * 0.8;
  return buf;
}

/** All sound is synthesized with Web Audio: no audio files. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private noise!: AudioBuffer;
  private engineFilter!: BiquadFilterNode;
  private engineGain!: GainNode;
  private hum!: OscillatorNode;
  private lockOsc!: OscillatorNode;
  private lockGain!: GainNode;
  private warnOsc!: OscillatorNode;
  private warnGain!: GainNode;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private flowGain!: GainNode;
  private rainGain!: GainNode;
  private gunGain!: GainNode;
  private gunSrc!: AudioBufferSourceNode;
  private gunOn = false;
  private gunStart = 0;
  private musicGain!: GainNode;
  private music: Music | null = null;
  private track: TrackName | null = 'title';
  private nextPull = 0;
  private nextFuel = 0;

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
    this.master.gain.value = settings.muted ? 0 : MASTER;
    // A limiter keeps explosions, guns and music together from clipping.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.2;
    this.master.connect(limiter).connect(ctx.destination);
    this.sfx = ctx.createGain();
    this.sfx.gain.value = level(settings.effects);
    this.sfx.connect(this.master);
    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = MUSIC * level(settings.music);
    this.musicGain.connect(this.master);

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
    src.connect(this.engineFilter).connect(this.engineGain).connect(this.sfx);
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
    this.lockOsc.connect(this.lockGain).connect(this.sfx);
    this.lockOsc.start();
    this.warnOsc = ctx.createOscillator();
    this.warnOsc.type = 'square';
    this.warnGain = ctx.createGain();
    this.warnGain.gain.value = 0;
    const warnFilter = ctx.createBiquadFilter();
    warnFilter.type = 'lowpass';
    warnFilter.frequency.value = 2200;
    this.warnOsc.connect(warnFilter).connect(this.warnGain).connect(this.sfx);
    this.warnOsc.start();

    // Air over the canopy (rises with speed and hard turns) and fuel flowing.
    const loop = (type: BiquadFilterType, freq: number): [BiquadFilterNode, GainNode] => {
      const s = ctx.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = 0;
      s.connect(f).connect(g).connect(this.sfx);
      s.start(0, Math.random());
      return [f, g];
    };
    [this.windFilter, this.windGain] = loop('bandpass', 1600);
    this.flowGain = loop('bandpass', 700)[1];
    this.rainGain = loop('highpass', 2600)[1];

    // Rotary cannon: a loop of separate shots, so fast that they fuse into a buzzing roar.
    this.gunSrc = ctx.createBufferSource();
    this.gunSrc.buffer = cannonLoop(ctx);
    this.gunSrc.loop = true;
    const body = ctx.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.value = 320;
    body.Q.value = 0.8;
    body.gain.value = 6;
    const top = ctx.createBiquadFilter();
    top.type = 'lowpass';
    top.frequency.value = 5200;
    this.gunGain = ctx.createGain();
    this.gunGain.gain.value = 0;
    this.gunSrc.connect(body).connect(top).connect(this.gunGain).connect(this.sfx);
    this.gunSrc.start();

    this.music = new Music(ctx, this.musicGain, this.noise);
    this.music.play(this.track);
  }

  // ---- music and volume ----

  play(track: TrackName | null) {
    this.track = track;
    this.music?.play(track);
  }

  private get musicOn() {
    return !settings.muted && settings.music > 0;
  }

  /** Call every frame. `intense` brings in the full band. */
  update(intense: boolean) {
    if (!this.music || !this.musicOn || this.ctx!.state !== 'running') return;
    this.music.intense = intense;
    this.music.update();
  }

  /** Follow the volume and mute settings. */
  applyVolume() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(settings.muted ? 0 : MASTER, t, 0.03);
    this.sfx.gain.setTargetAtTime(level(settings.effects), t, 0.03);
    this.musicGain.gain.cancelScheduledValues(t);
    this.musicGain.gain.setTargetAtTime(MUSIC * level(settings.music), t, 0.05);
  }

  /** Cut everything that sounds continuously, so only the music is left. */
  hush() {
    this.gun(false);
    this.tones(0, false, false);
    this.engine(0, false, false);
    this.wind(0, 0, false);
    this.rain(false);
    this.fuelFlow(false);
  }

  /** Dip the music for a moment so a big bang reads. */
  private duck() {
    if (!this.ctx || !this.musicOn) return;
    const t = this.ctx.currentTime;
    const g = this.musicGain.gain;
    g.cancelScheduledValues(t);
    const full = MUSIC * level(settings.music);
    g.setTargetAtTime(full * 0.4, t, 0.02);
    g.setTargetAtTime(full, t + 0.25, 0.35);
  }

  // ---- one-shots ----

  private note(f0: number, f1: number, dur: number, vol: number, type: OscillatorType = 'triangle', delay = 0) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private notes(list: number[], gap: number, dur: number, vol: number) {
    list.forEach((f, i) => this.note(f, f, dur, vol, 'triangle', i * gap));
  }

  ui() {
    this.note(660, 990, 0.09, 0.16);
  }
  /** Through a landing box: each one a step higher. */
  gate(i: number) {
    const f = 440 * Math.pow(2, i / 12);
    this.note(f, f * 1.5, 0.12, 0.16);
  }
  empty() {
    this.note(190, 150, 0.1, 0.16, 'square');
  }
  waveStart() {
    this.notes([523, 523, 784], 0.11, 0.16, 0.14);
  }
  success() {
    this.notes([523, 659, 784, 1047], 0.09, 0.3, 0.15);
  }
  fanfare() {
    this.notes([392, 523, 659, 784, 659, 1047], 0.14, 0.5, 0.2);
  }
  failed() {
    this.notes([392, 330, 262, 196], 0.2, 0.5, 0.16);
  }
  /** Fuel probe locking into the basket. */
  clunk() {
    this.note(170, 60, 0.16, 0.5, 'square');
    this.burst(0.08, 1800, 'bandpass', 0.35);
  }
  /** Tyres and hook on the deck, then the wire paying out. */
  trap() {
    this.note(110, 38, 0.35, 0.8, 'sine');
    this.burst(0.35, 700, 'lowpass', 0.8);
    this.burst(1.3, 2600, 'bandpass', 0.22, 6);
  }
  /** A jet streaking past. pan: -1 left .. 1 right. */
  /** The catapult lets go: a thump, then steam rushing by. */
  catapult() {
    this.note(70, 34, 0.5, 0.9, 'sine');
    this.burst(0.3, 500, 'lowpass', 0.8);
    this.burst(2.4, 1800, 'bandpass', 0.35, 0.8);
  }
  flyby(pan: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(1900, t);
    f.frequency.exponentialRampToValueAtTime(280, t + 0.8);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.05, t);
    g.gain.linearRampToValueAtTime(0.75, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1);
    src.connect(f).connect(g);
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-0.9, Math.min(0.9, pan));
      g.connect(p).connect(this.sfx);
    } else g.connect(this.sfx);
    src.start(t, Math.random());
    src.stop(t + 1.05);
  }

  /** Spoken-style cockpit warnings, most urgent first: ground, then fuel. */
  cautions(pullUp: boolean, lowFuel: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    if (pullUp && t >= this.nextPull) {
      this.nextPull = t + 0.55;
      this.note(420, 900, 0.2, 0.13, 'square');
    }
    if (lowFuel && !pullUp && t >= this.nextFuel) {
      this.nextFuel = t + 3;
      this.notes([740, 554], 0.16, 0.16, 0.13);
    }
  }

  /** strain 0..1: how hard the jet is turning. */
  wind(speed: number, strain: number, on: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.windGain.gain.setTargetAtTime(on ? 0.02 + 0.00012 * speed + strain * 0.1 : 0, t, 0.15);
    this.windFilter.frequency.setTargetAtTime(900 + speed * 2.5 + strain * 900, t, 0.2);
  }

  /** near 0..1: a distant rumble or a crack overhead. */
  thunder(near: number) {
    this.burst(2.8, 110 + near * 120, 'lowpass', 0.5 + near * 0.5);
    if (near > 0.5) this.burst(0.5, 900, 'bandpass', near * 0.3);
  }

  rain(on: boolean) {
    if (this.ctx) this.rainGain.gain.setTargetAtTime(on ? 0.06 : 0, this.ctx.currentTime, 0.4);
  }

  fuelFlow(on: boolean) {
    if (this.ctx) this.flowGain.gain.setTargetAtTime(on ? 0.12 : 0, this.ctx.currentTime, 0.1);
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
    src.connect(f).connect(g).connect(this.sfx);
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
    src.connect(f).connect(g).connect(this.sfx);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
  }

  /** Call every frame: the cannon spins up in a blink, roars while held, and rolls away after. */
  gun(firing: boolean) {
    if (!this.ctx || firing === this.gunOn) return;
    this.gunOn = firing;
    const t = this.ctx.currentTime;
    const g = this.gunGain.gain;
    const rate = this.gunSrc.playbackRate;
    g.cancelScheduledValues(t);
    rate.cancelScheduledValues(t);
    if (firing) {
      this.gunStart = t;
      rate.setValueAtTime(0.72, t);
      rate.linearRampToValueAtTime(1, t + 0.12);
      g.setTargetAtTime(GUN, t, 0.012);
    } else {
      rate.setTargetAtTime(0.8, t, 0.05);
      g.setTargetAtTime(0, t, 0.025);
      // The echo: longer bursts leave a longer rumble.
      const held = Math.min(1, t - this.gunStart);
      this.burst(0.5 + held * 0.9, 420, 'lowpass', 0.25 + held * 0.35);
    }
  }

  hit() {
    this.burst(0.05, 3000, 'highpass', 0.12);
  }

  /** Treetops whipping along the belly. */
  rustle(hard: number) {
    this.burst(0.22 + 0.2 * hard, 2600, 'bandpass', 0.18 + 0.3 * hard, 0.6);
    this.burst(0.16, 420, 'lowpass', 0.12 + 0.25 * hard);
  }

  /** A bandit bursting into ribbons: a pop and a run of little bells. */
  sparkle(dist = 0) {
    const near = 1 / (1 + dist / 900);
    this.burst(0.3, 900, 'bandpass', 0.3 + 0.5 * near);
    const root = [1047, 1175, 1319][Math.floor(Math.random() * 3)];
    [1, 1.25, 1.5, 2, 2.5].forEach((k, i) => this.note(root * k, root * k, 0.45, 0.05 + 0.11 * near, 'sine', 0.03 + i * 0.055));
  }

  /** Far-off blasts are quieter and duller. */
  explosion(dist = 0, big = false) {
    const near = 1 / (1 + dist / 900);
    this.burst(big ? 2.6 : 1.4, 160 + 420 * near, 'lowpass', 0.25 + 0.75 * near);
    this.burst(0.4, 1800, 'bandpass', 0.35 * near * near);
    if (near > 0.35) this.note(90, 28, big ? 1.2 : 0.6, 0.6 * near, 'sine');
    if (near > 0.5 || big) this.duck();
  }
}
