import { DIFFICULTIES, type DifficultyName } from './difficulty';
import { HOLIDAY, LOADOUTS, MISSIONS, SILENT_NIGHT, holidaySeason, missionAt } from './missions';
import { MAX_SEATS, type Msg, type Net } from './net';
import { CALL_SIGNS, COLORS } from './wingmen';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** What the lobby needs from the game. */
export interface SquadGame {
  /** How many missions this device's pilot has opened. */
  unlocked(): number;
  /** Fly now. */
  launch(mission: number, difficulty: DifficultyName, loadout: number): void;
  /** Set the scene behind the lobby. */
  preview(mission: number, difficulty: DifficultyName): void;
  /** Back to the title screen. */
  back(): void;
  click(): void;
  /** How a pilot is doing in the mission, for the menu's list. Empty if unknown. */
  status(seat: number): string;
}

const el = (tag: string, text: string, className = '') => {
  const e = document.createElement(tag);
  e.textContent = text;
  e.className = className;
  return e;
};

/** The "Fly together" screen: create or join a squad, then wait for the host's Start. */
export class Lobby {
  /** The seat whose Remove button was pressed once. */
  private armed = -1;

  readonly root = $('squad');
  private page: 'start' | 'join' | 'room' = 'start';
  private mission = 0;
  private difficulty: DifficultyName = 'normal';
  private pick = 1;
  /** The host has said which mission it is (always true for the host). */
  private known = false;
  /** The host's mission is under way: late pilots can jump in. */
  private flying = false;
  private busy = false;

  constructor(private net: Net, private game: SquadGame) {
    const press = (id: string, fn: () => void) => $(id).addEventListener('click', () => {
      game.click();
      fn();
    });
    press('sq-create', () => void this.ask(() => net.create()));
    press('sq-to-join', () => {
      this.show('join');
      $('sq-input').focus();
    });
    press('sq-back', () => game.back());
    press('sq-join-back', () => this.show('start'));
    press('sq-leave', () => {
      net.leave();
      this.show('start');
    });
    press('sq-start', () => this.start());
    // The host's own controls, here and in the menu during a mission.
    for (const b of document.querySelectorAll<HTMLElement>('.door')) {
      b.addEventListener('pointerup', (e) => e.stopPropagation());
      b.addEventListener('click', () => {
        game.click();
        net.send({ t: net.closed ? 'open' : 'close' });
      });
    }
    $('sq-join').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = $<HTMLInputElement>('sq-input').value.replace(/\D/g, '');
      if (code.length !== 5) this.note('The code has 5 digits.');
      else void this.ask(() => net.join(code));
    });

    MISSIONS.forEach((m, i) => {
      const b = el('button', String(i + 1)) as HTMLButtonElement;
      b.setAttribute('aria-label', `Mission ${i + 1}: ${m.name}`);
      b.addEventListener('click', () => this.choose(i, this.difficulty));
      $('sq-missions').append(b);
    });
    if (holidaySeason()) {
      const b = el('button', '★ SANTA') as HTMLButtonElement;
      b.setAttribute('aria-label', SILENT_NIGHT.name);
      b.addEventListener('click', () => this.choose(HOLIDAY, this.difficulty));
      $('sq-missions').append(b);
    }
    for (const name of Object.keys(DIFFICULTIES) as DifficultyName[]) {
      const b = el('button', DIFFICULTIES[name].label) as HTMLButtonElement;
      b.addEventListener('click', () => this.choose(this.mission, name));
      $('sq-difficulty').append(b);
    }
    LOADOUTS.forEach((l, i) => {
      const b = el('button', `${l.name} ×${l.count}`) as HTMLButtonElement;
      b.addEventListener('click', () => {
        this.pick = i;
        game.click();
        this.draw();
      });
      $('sq-loadout').append(b);
    });
  }

  /** Open the screen: the squad's room if we're in one. */
  open(mission: number, difficulty: DifficultyName, note = '') {
    if (!this.known) {
      this.mission = mission;
      this.difficulty = difficulty;
    }
    this.show(this.net.active ? 'room' : 'start', note);
  }

  /** The host is back from a mission: the squad can plan the next one. */
  landed() {
    if (!this.net.isHost) return;
    this.flying = false;
    this.tell();
  }

  /** The squad is over: forget what its host chose. */
  reset() {
    this.known = this.flying = false;
  }

  /** A pilot connected: only the host knows what's planned. */
  arrived(seat: number) {
    if (this.net.isHost) this.tell(seat);
  }

  /** Lobby messages. Says whether it was one. */
  hear(from: number, m: Msg) {
    if (m.t !== 'setup' && m.t !== 'launch') return false;
    const mission = Number(m.mission);
    const difficulty = m.difficulty as DifficultyName;
    if (from !== this.net.host || !missionAt(mission) || !Object.hasOwn(DIFFICULTIES, difficulty)) return true;
    const changed = !this.known || mission !== this.mission || difficulty !== this.difficulty;
    this.mission = mission;
    this.difficulty = difficulty;
    this.known = true;
    this.flying = m.t === 'launch' || !!m.flying;
    if (m.t === 'launch') this.game.launch(mission, difficulty, this.pick);
    else if (changed && !this.root.hidden) this.game.preview(mission, difficulty);
    this.draw();
    return true;
  }

  draw() {
    const { net } = this;
    $('sq-page-start').hidden = this.page !== 'start';
    $('sq-join').hidden = this.page !== 'join';
    $('sq-room').hidden = this.page !== 'room';
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('.ask')) b.disabled = this.busy;
    for (const b of document.querySelectorAll<HTMLElement>('.door')) {
      b.hidden = !net.isHost;
      b.textContent = net.closed ? 'OPEN TO NEW PILOTS' : 'CLOSE TO NEW PILOTS';
    }
    const crew = $('crew');
    crew.hidden = !net.active;
    crew.replaceChildren(...[...net.roster.keys()].sort().map((seat) => this.pilot(seat, true)));
    if (this.page !== 'room' || !net.me) return;

    const host = net.isHost;
    $('sq-code').textContent = net.me.code;
    $('sq-roster').replaceChildren(...Array.from({ length: MAX_SEATS }, (_, seat) => {
      if (!net.roster.has(seat)) return el('li', net.closed ? 'closed' : 'open seat', 'open');
      return this.pilot(seat, false);
    }));

    const ready = host || this.known;
    $('sq-mission').textContent = ready
      ? this.mission === HOLIDAY ? `★ ${SILENT_NIGHT.escort!.orders} ★ ${SILENT_NIGHT.name} · ${DIFFICULTIES[this.difficulty].label}`
        : `MISSION ${this.mission + 1} · ${MISSIONS[this.mission].name} · ${DIFFICULTIES[this.difficulty].label}`
      : 'WAITING FOR THE HOST…';
    $('sq-setup').hidden = !host;
    const mark = (id: string, on: number) => [...$(id).querySelectorAll('button')].forEach((b, i) => {
      b.classList.toggle('on', i === on);
      b.setAttribute('aria-pressed', String(i === on));
    });
    mark('sq-missions', this.mission);
    mark('sq-difficulty', Object.keys(DIFFICULTIES).indexOf(this.difficulty));
    mark('sq-loadout', this.pick);
    $('sq-missions').querySelectorAll('button').forEach((b, i) => (b.disabled = !this.mayFly(i)));

    const start = $<HTMLButtonElement>('sq-start');
    start.hidden = !host && !(this.known && this.flying);
    start.textContent = host ? 'START' : 'JOIN THE FLIGHT';
    start.disabled = !net.online || (host && this.others() === 0);
    $('sq-wait').textContent = !net.online ? 'Connecting…'
      : host ? (this.others() ? 'Start when everyone is in. Others can still join later.' : 'Waiting for your wingmen…')
        : this.flying ? 'The mission is under way.' : 'Pick your missiles. The host starts the mission.';
  }

  /** One line of a pilot list, with the host's Remove button. */
  private pilot(seat: number, flying: boolean) {
    const { net } = this;
    const mine = seat === net.seat;
    const tags = [mine && 'you', seat === net.host && 'host', !(mine ? net.online : net.roster.get(seat)) && 'offline', flying && this.game.status(seat)].filter(Boolean);
    const li = el('li', '');
    const name = el('b', CALL_SIGNS[seat]);
    name.style.color = COLORS[seat];
    li.append(name, el('span', tags.join(' · ')));
    if (net.isHost && !mine) {
      const b = el('button', this.armed === seat ? 'SURE?' : 'REMOVE', 'kick');
      b.setAttribute('aria-label', `Remove ${CALL_SIGNS[seat]}`);
      b.addEventListener('pointerup', (e) => e.stopPropagation());
      b.addEventListener('click', () => {
        this.game.click();
        if (this.armed === seat) net.send({ t: 'remove', seat });
        this.armed = this.armed === seat ? -1 : seat;
        this.draw();
      });
      li.append(b);
    }
    return li;
  }

  private others() {
    let n = 0;
    for (const [seat, here] of this.net.roster) if (here && seat !== this.net.seat) n++;
    return n;
  }

  private show(page: 'start' | 'join' | 'room', note = '') {
    this.page = page;
    this.note(note);
    this.draw();
  }

  private note(text: string) {
    $('sq-note').textContent = text;
  }

  private async ask(fn: () => Promise<void>) {
    if (this.busy) return;
    this.busy = true;
    this.note('');
    this.draw();
    try {
      await fn();
      this.busy = false;
      this.reset();
      if (!this.mayFly(this.mission)) this.mission = this.game.unlocked() - 1;
      this.show('room');
    } catch (e) {
      this.busy = false;
      this.note((e as Error).message);
      this.draw();
    }
  }

  /** This pilot may host it: opened, or in season. */
  private mayFly(mission: number) {
    return mission === HOLIDAY ? holidaySeason() : mission < this.game.unlocked();
  }

  private choose(mission: number, difficulty: DifficultyName) {
    if (!this.net.isHost || !this.mayFly(mission)) return;
    this.mission = mission;
    this.difficulty = difficulty;
    this.game.click();
    this.game.preview(mission, difficulty);
    this.tell();
    this.draw();
  }

  /** Host: tell the squad (or one pilot) what's planned. */
  private tell(to?: number) {
    this.net.send({ t: 'setup', mission: this.mission, difficulty: this.difficulty, flying: this.flying }, to);
  }

  private start() {
    const { net } = this;
    if (net.isHost) {
      if (!net.online || !this.others()) return;
      this.flying = true;
      net.send({ t: 'start' }); // for the relay
      net.send({ t: 'launch', mission: this.mission, difficulty: this.difficulty });
    } else if (!this.known || !this.flying) return;
    this.game.launch(this.mission, this.difficulty, this.pick);
  }
}
