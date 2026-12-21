/**
 * Original synth score, played live by a small step sequencer: no audio files.
 * Sixteen steps per bar; each pattern string is one bar ("x" = hit, "." = rest).
 */

export type TrackName = 'title' | 'combat' | 'raid' | 'boss' | 'calm' | 'jingle' | 'carol';

interface Track {
  bpm: number;
  /** One chord per bar, MIDI notes, root first. */
  chords: number[][];
  bass: string;
  kick: string;
  snare: string;
  hat: string;
  /** Chord-tone index per step, "." = rest. */
  arp: string;
  arpVol: number;
  padVol: number;
  /** Melody: [bar, step, MIDI note, length in steps]. */
  lead: [number, number, number, number][];
  /** A tune everyone knows: played on bells, every time round, band or no band. */
  bells?: number;
}

const REST = '................';

// "Jingle Bells" (James Pierpont, 1857: public domain). Verse, then chorus, in C.
const C = [36, 60, 64, 67, 72];
const F = [41, 60, 65, 69, 72];
const G = [43, 59, 62, 67, 71];
const D = [38, 60, 62, 66, 69];
const JINGLE_CHORDS = [
  C, C, C, F, F, G, G, C, C, C, C, F, F, G, G, C,
  C, C, C, C, F, C, D, G, C, C, C, C, F, C, G, C,
];
/** Each bar as "note:quarters"; "-" is a rest. */
const JINGLE_TUNE = [
  '67:1 76:1 74:1 72:1', '67:3 67:.5 67:.5', '67:1 76:1 74:1 72:1', '69:4',
  '69:1 77:1 76:1 74:1', '71:4', '79:1 79:1 77:1 74:1', '76:4',
  '67:1 76:1 74:1 72:1', '67:4', '67:1 76:1 74:1 72:1', '69:3 69:1',
  '69:1 77:1 76:1 74:1', '79:1 79:1 79:1 79:1', '81:1 79:1 77:1 74:1', '72:2 79:2',
  '76:1 76:1 76:2', '76:1 76:1 76:2', '76:1 79:1 72:1.5 74:.5', '76:4',
  '77:1 77:1 77:1.5 77:.5', '77:1 76:1 76:1 76:.5 76:.5', '76:1 74:1 74:1 76:1', '74:2 79:2',
  '76:1 76:1 76:2', '76:1 76:1 76:2', '76:1 79:1 72:1.5 74:.5', '76:4',
  '77:1 77:1 77:1.5 77:.5', '77:1 76:1 76:1 76:.5 76:.5', '79:1 79:1 77:1 74:1', '72:4',
].flatMap((bar, b) => {
  let step = 0;
  return bar.split(' ').map((n): [number, number, number, number] => {
    const [note, q] = n.split(':').map(Number);
    const at = step;
    step += q * 4;
    return [b, at, note, q * 4];
  });
});

const TRACKS: Record<TrackName, Track> = {
  // Santa's round: the tune at a gallop, sleigh bells and all.
  jingle: {
    bpm: 184,
    chords: JINGLE_CHORDS,
    bass: 'x...x...x...x.x.',
    kick: 'x.......x.......',
    snare: '....x.......x...',
    hat: 'x.x.x.x.x.x.x.x.',
    arp: '..3...4...3...4.',
    arpVol: 0.028,
    padVol: 0.026,
    lead: JINGLE_TUNE,
    bells: 0.11,
  },
  // By the fire: before and after the flight.
  carol: {
    bpm: 120,
    chords: JINGLE_CHORDS,
    bass: 'x.......x.......',
    kick: REST,
    snare: REST,
    hat: 'x...x...x...x...',
    arp: '1.2.3.4.3.2.3.2.',
    arpVol: 0.03,
    padVol: 0.045,
    lead: JINGLE_TUNE,
    bells: 0.1,
  },
  // Wide and unhurried: menus and results.
  title: {
    bpm: 96,
    chords: [[41, 60, 65, 69, 72], [43, 59, 62, 67, 74], [45, 60, 64, 67, 71], [40, 59, 62, 67, 71]],
    bass: 'x.....x...x.....',
    kick: 'x.......x.......',
    snare: REST,
    hat: '....x.......x...',
    arp: '1.2.3.4.3.2.3.2.',
    arpVol: 0.05,
    padVol: 0.05,
    lead: [[0, 0, 76, 6], [0, 8, 72, 4], [0, 12, 74, 4], [1, 0, 79, 10], [2, 0, 76, 6], [2, 8, 71, 4], [2, 12, 72, 4], [3, 0, 67, 12]],
  },
  // Driving: waves of bandits.
  combat: {
    bpm: 138,
    chords: [
      [40, 59, 64, 67, 71], [40, 59, 64, 67, 71], [43, 59, 62, 67, 71], [45, 57, 60, 64, 69],
      [40, 59, 64, 67, 71], [40, 59, 64, 67, 71], [36, 60, 64, 67, 72], [47, 59, 63, 66, 71],
    ],
    bass: 'x.xxx.xxx.xxx.xx',
    kick: 'x...x...x...x...',
    snare: '....x.......x..x',
    hat: '..x...x...x...x.',
    arp: '1.3.2.4.1.3.4.2.',
    arpVol: 0.035,
    padVol: 0.026,
    lead: [
      [0, 0, 71, 3], [0, 4, 67, 3], [0, 8, 69, 6], [1, 0, 64, 10],
      [2, 0, 74, 3], [2, 4, 71, 3], [2, 8, 67, 6], [3, 0, 69, 6], [3, 8, 72, 6],
      [6, 0, 72, 6], [6, 8, 76, 6], [7, 0, 75, 10],
    ],
  },
  // Tense and syncopated: the later missions.
  raid: {
    bpm: 126,
    chords: [
      [38, 57, 62, 65, 69], [38, 57, 62, 65, 69], [34, 58, 62, 65, 70], [36, 60, 64, 67, 70],
      [38, 57, 62, 65, 69], [41, 57, 60, 65, 69], [31, 58, 62, 67, 70], [33, 57, 61, 64, 69],
    ],
    bass: 'x..x..x.x..x..xx',
    kick: 'x.....x.x...x...',
    snare: '....x.......x...',
    hat: 'x.xxx.xxx.xxx.xx',
    arp: '4..3..2.4..3..1.',
    arpVol: 0.045,
    padVol: 0.03,
    lead: [
      [0, 0, 69, 8], [0, 10, 65, 4], [1, 0, 62, 12], [2, 0, 70, 8], [2, 10, 65, 4], [3, 0, 67, 12],
      [4, 0, 74, 6], [4, 8, 69, 6], [5, 0, 72, 12], [6, 0, 70, 6], [6, 8, 67, 6], [7, 0, 73, 12],
    ],
  },
  // Lower, faster and more dissonant: the destroyer.
  boss: {
    bpm: 150,
    chords: [[36, 60, 63, 67, 72], [36, 60, 63, 67, 72], [37, 61, 65, 68, 73], [35, 59, 62, 65, 68]],
    bass: 'xx.xx.xxxx.xx.xx',
    kick: 'x..x..x.x..x..x.',
    snare: '....x.......x.xx',
    hat: 'x.x.x.x.x.x.x.x.',
    arp: '4.3.2.1.4.3.2.1.',
    arpVol: 0.04,
    padVol: 0.03,
    lead: [[0, 0, 60, 6], [0, 8, 63, 6], [1, 0, 67, 12], [2, 0, 68, 6], [2, 8, 65, 6], [3, 0, 62, 12]],
  },
  // Mostly air: tanker and carrier, where the pilot needs to concentrate.
  calm: {
    bpm: 80,
    chords: [[45, 60, 64, 67, 71], [41, 60, 64, 69, 72], [48, 60, 64, 67, 74], [43, 59, 62, 69, 74]],
    bass: 'x...............',
    kick: REST,
    snare: REST,
    hat: REST,
    arp: '1...3...2...4...',
    arpVol: 0.045,
    padVol: 0.05,
    lead: [],
  },
};

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
const AHEAD = 0.25; // seconds of music queued in advance

export class Music {
  /** Full band, or just the rhythm bed between waves. */
  intense = true;
  private name: TrackName | null = null;
  private bus: GainNode | null = null;
  private step = 0;
  private nextT = 0;

  constructor(private ctx: AudioContext, private out: AudioNode, private noise: AudioBuffer) {}

  play(name: TrackName | null) {
    if (name === this.name) return;
    const t = this.ctx.currentTime;
    if (this.bus) {
      const old = this.bus;
      old.gain.setTargetAtTime(0, t, 0.25);
      setTimeout(() => old.disconnect(), 4000);
      this.bus = null;
    }
    this.name = name;
    if (!name) return;
    this.bus = this.ctx.createGain();
    this.bus.connect(this.out);
    this.step = 0;
    this.nextT = t + 0.3;
  }

  /** Call every frame: queues the steps that fall due soon. */
  update() {
    if (!this.name || !this.bus) return;
    const tr = TRACKS[this.name];
    const len = 60 / tr.bpm / 4;
    const now = this.ctx.currentTime;
    // After a stall, skip the missed steps rather than playing them all at once.
    while (this.nextT < now - 0.02) {
      this.nextT += len;
      this.step++;
    }
    while (this.nextT < now + AHEAD) {
      this.playStep(tr, this.step, this.nextT, len);
      this.nextT += len;
      this.step++;
    }
  }

  private playStep(tr: Track, step: number, t: number, len: number) {
    const s = step % 16;
    const bar = Math.floor(step / 16);
    const chord = tr.chords[bar % tr.chords.length];
    if (s === 0) {
      for (const n of chord.slice(1)) this.tone('sawtooth', hz(n), t, len * 16, tr.padVol * 0.5, 900, len * 4);
    }
    if (tr.bass[s] === 'x') this.tone('sawtooth', hz(chord[0]), t, len * 1.6, 0.16, s % 4 ? 420 : 760);
    if (tr.kick[s] === 'x') this.kick(t);
    if (tr.arp[s] !== '.') this.tone('triangle', hz(chord[Number(tr.arp[s])] + 12), t, len * 2.5, tr.arpVol, 5000);
    if (tr.hat[s] === 'x') this.hiss(t, 0.04, 7000, 'highpass', 0.05);
    if (tr.bells) {
      for (const [b, st, note, l] of tr.lead) {
        if (b !== bar % tr.chords.length || st !== s) continue;
        const ring = len * Math.max(4, l) * 1.3;
        this.tone('triangle', hz(note), t, ring, tr.bells, 6000);
        this.tone('sine', hz(note + 12), t, ring * 0.7, tr.bells * 0.45, 9000);
        this.tone('sine', hz(note) * 5.4, t, 0.12, tr.bells * 0.16, 12000);
      }
    }
    if (!this.intense) return;
    if (tr.snare[s] === 'x') this.hiss(t, 0.16, 1900, 'bandpass', 0.2);
    // The melody rests every other time round, so it doesn't wear out.
    if (tr.bells) return;
    const round = Math.floor(bar / tr.chords.length);
    if (round % 2 === 1) {
      for (const [b, st, note, l] of tr.lead) {
        if (b === bar % tr.chords.length && st === s) this.tone('square', hz(note), t, len * l, 0.04, 2400, 0.02);
      }
    }
  }

  private tone(type: OscillatorType, f: number, t: number, dur: number, vol: number, cut: number, attack = 0.006) {
    const { ctx } = this;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cut;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.setTargetAtTime(0, t + Math.max(attack, dur * 0.6), dur * 0.18);
    o.connect(lp).connect(g).connect(this.bus!);
    o.start(t);
    o.stop(t + dur * 1.7);
  }

  private kick(t: number) {
    const { ctx } = this;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.11);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.42, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    o.connect(g).connect(this.bus!);
    o.start(t);
    o.stop(t + 0.26);
  }

  private hiss(t: number, dur: number, f: number, type: BiquadFilterType, vol: number) {
    const { ctx } = this;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bq = ctx.createBiquadFilter();
    bq.type = type;
    bq.frequency.value = f;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(bq).connect(g).connect(this.bus!);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.02);
  }
}
