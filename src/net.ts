/**
 * The squad's connection. Works like two-player chess: one pilot creates a
 * squad and reads out its 5-digit code, the others type it in. After that a
 * WebSocket passes messages between everyone through a small relay
 * (zerosparse.com), which never reads the game.
 *
 * Does nothing at all until a squad is created or joined.
 */
const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const API = (LOCAL ? 'http://127.0.0.1:8099' : 'https://api.zerosparse.com') + '/api/squads/';
const SAVE = 'blue-horizon-squad'; // this tab's seat, so a reload comes back to the squad
const BACKLOG = 64 * 1024; // bytes waiting to go out: past this, skip positions

export const MAX_SEATS = 8;

/** A game message: `t` says which kind. The relay adds who sent it. */
export type Msg = { t: string } & Record<string, unknown>;

/** Is `a` a list of `n` real numbers? Messages come from other devices, so check before use. */
export const numbers = (a: unknown, n: number): a is number[] =>
  Array.isArray(a) && a.length === n && a.every((x) => Number.isFinite(x));

/** Turns another device's clock into ours, from the times stamped on its messages. */
export class Clock {
  private offset = 0; // our clock minus theirs, at the quickest delivery seen

  hear(at: number, fresh: boolean) {
    const offset = performance.now() - at;
    // The quickest delivery is the best guess at the clocks' difference; creep
    // up slowly in case the line itself has become slower.
    if (fresh || offset < this.offset) this.offset = offset;
    else this.offset += (offset - this.offset) * 0.02;
  }

  /** The time on their clock now, as far as we can tell. */
  get now() {
    return performance.now() - this.offset;
  }
}

/** Development only: `?lag=150` delays everything that arrives, with stalls, like a poor phone line. */
const LAG = import.meta.env.DEV ? Number(new URLSearchParams(location.search).get('lag')) || 0 : 0;

interface Seat {
  code: string;
  token: string;
  seat: number;
}

/** What the relay itself says. */
interface Sys {
  sys: 'hello' | 'joined' | 'here' | 'away' | 'left' | 'removed' | 'started' | 'closed' | 'opened' | 'replaced' | 'ended';
  seat: number;
  host?: number;
  started?: boolean;
  closed?: boolean;
  roster?: { seat: number; here: boolean }[];
  reason?: string;
}

export class Net {
  /** Our place in the squad, or null when flying solo. */
  me: Seat | null = null;
  host = 0;
  started = false;
  closed = false;
  /** Seats taken, and whether each pilot is connected right now. */
  roster = new Map<number, boolean>();
  /** Our own connection is up. */
  online = false;

  /** The roster, connection or squad settings changed. */
  onChange: () => void = () => {};
  /** A pilot connected (or came back): the host catches them up. */
  onArrive: (seat: number) => void = () => {};
  /** A pilot's connection dropped; they may come back. */
  onAway: (seat: number) => void = () => {};
  /** A pilot is gone for good. */
  onGone: (seat: number) => void = () => {};
  /** A game message from another pilot. */
  onMessage: (from: number, m: Msg) => void = () => {};
  /** The squad is over for us; `why` is ready to show. */
  onEnd: (why: string) => void = () => {};

  private ws: WebSocket | null = null;
  private wait = 1000;
  private timer = 0;

  constructor() {
    // Phones drop sockets in the background: come back at once, not after a pause.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.me && !this.ws) this.connect();
    });
  }

  get active() {
    return this.me !== null;
  }

  get seat() {
    return this.me?.seat ?? 0;
  }

  get isHost() {
    return this.me !== null && this.me.seat === this.host;
  }

  async create() {
    this.sit(await post('new', {}));
  }

  async join(code: string) {
    this.sit(await post('join', { code }));
  }

  /** Back into the squad after a reload. Says whether there was one. */
  resume() {
    let saved: Seat | null = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(SAVE) ?? 'null') as Seat | null;
    } catch {
      // Blocked or damaged storage: start without a squad.
    }
    if (!saved?.code || !saved.token) return false;
    this.sit(saved);
    return true;
  }

  leave() {
    if (!this.me) return;
    this.send({ t: 'leave' });
    this.stand();
  }

  /** To everyone else, or to one seat. */
  send(m: Msg, to?: number) {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(to === undefined ? m : { ...m, to }));
  }

  /** A position: out of date in a moment, so skipped when the line is slow. */
  sendLossy(m: Msg) {
    if (this.ws && this.ws.bufferedAmount < BACKLOG) this.send(m);
  }

  private sit(seat: Seat) {
    this.stand();
    this.me = { code: seat.code, token: seat.token, seat: seat.seat };
    this.roster.set(seat.seat, false);
    try {
      sessionStorage.setItem(SAVE, JSON.stringify(this.me));
    } catch {
      // Private mode: a reload just won't rejoin.
    }
    this.connect();
  }

  /** Forget the squad and close the line. */
  private stand() {
    clearTimeout(this.timer);
    const ws = this.ws;
    this.me = this.ws = null;
    this.host = 0;
    this.started = this.closed = this.online = false;
    this.roster.clear();
    this.wait = 1000;
    ws?.close();
    try {
      sessionStorage.removeItem(SAVE);
    } catch {
      // Nothing saved, then.
    }
  }

  private connect() {
    clearTimeout(this.timer);
    if (!this.me) return;
    const q = new URLSearchParams({ code: this.me.code, token: this.me.token });
    const ws = new WebSocket(`${API.replace(/^http/, 'ws')}ws?${q}`);
    this.ws = ws;
    const read = (e: MessageEvent) => {
      if (this.ws !== ws) return;
      const data = JSON.parse(e.data as string) as Sys | { from: number; m: Msg };
      if ('sys' in data) this.system(data);
      else this.onMessage(data.from, data.m);
    };
    let due = 0;
    const line: (() => void)[] = []; // timers alone can swap two messages; a real line can't
    const late = <E>(fn: (e: E) => void) => !LAG ? fn : (e: E) => {
      const now = performance.now();
      due = Math.max(due, now + LAG * (0.8 + Math.random() * 0.4) + (Math.random() < 0.01 ? 400 : 0));
      line.push(() => fn(e));
      setTimeout(() => line.shift()!(), due - now);
    };
    ws.onmessage = late(read);
    ws.onclose = late(() => {
      if (this.ws !== ws) return; // replaced, or we left
      this.ws = null;
      this.online = false;
      this.onChange();
      this.timer = window.setTimeout(() => this.connect(), this.wait);
      this.wait = Math.min(this.wait * 2, 10000);
    });
  }

  private system(s: Sys) {
    const mine = s.seat === this.me?.seat;
    switch (s.sys) {
      case 'hello':
        this.online = true;
        this.wait = 1000;
        this.host = s.host ?? 0;
        this.started = !!s.started;
        this.closed = !!s.closed;
        // Anyone missing left while we were away.
        for (const seat of [...this.roster.keys()]) {
          if (!s.roster?.some((r) => r.seat === seat)) this.gone(seat);
        }
        for (const r of s.roster ?? []) this.roster.set(r.seat, r.here);
        for (const r of s.roster ?? []) if (r.here && r.seat !== s.seat) this.onArrive(r.seat);
        break;
      case 'joined':
        this.roster.set(s.seat, false);
        break;
      case 'here':
        this.roster.set(s.seat, true);
        this.onArrive(s.seat);
        break;
      case 'away':
        this.roster.set(s.seat, false);
        this.onAway(s.seat);
        break;
      case 'left':
        this.gone(s.seat);
        break;
      case 'removed':
        if (mine) return this.end('The host removed you from the squad.');
        this.gone(s.seat);
        break;
      case 'started':
        this.started = true;
        break;
      case 'closed':
      case 'opened':
        this.closed = s.sys === 'closed';
        break;
      case 'replaced':
        return this.end('This squad is now open in another tab.');
      case 'ended':
        return this.end(s.reason === 'host-left' ? 'The host left, so the squad has ended.' : 'That squad has ended.');
    }
    this.onChange();
  }

  private gone(seat: number) {
    if (this.roster.delete(seat)) this.onGone(seat);
  }

  private end(why: string) {
    this.stand();
    this.onEnd(why);
  }
}

async function post(path: string, body: unknown): Promise<Seat> {
  let res: Response;
  let data: (Seat & { message?: string }) | null;
  try {
    res = await fetch(API + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'omit',
      signal: AbortSignal.timeout(15000),
    });
    data = (await res.json()) as Seat & { message?: string };
  } catch {
    throw new Error('Could not reach the game server. Please check your connection.');
  }
  if (!res.ok) throw new Error(data?.message ?? 'Something went wrong. Please try again.');
  return data;
}
