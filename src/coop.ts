import type { BossKind } from './boss';
import { MAX_BANDITS } from './enemies';
import type { Msg } from './net';

/**
 * How a squad shares one mission. The host runs it: waves, bandits, the big
 * target and the score. It reports all of that ten times a second, and the
 * others draw it. Whoever shoots decides what they hit and tells the host;
 * whoever is chased by a missile decides whether it hits them.
 */

const MORE = 0.75; // extra enemies per extra pilot

/** A wave for this many pilots: the same mix, more of it. */
export function crowd(kinds: string, pilots: number) {
  const n = Math.round(kinds.length * (1 + MORE * (pilots - 1)));
  return Array.from({ length: n }, (_, i) => kinds[i % kinds.length]).join('');
}

/** A squad's sky fills up further before the airbase stops launching. */
export const crowded = (pilots: number, solo = 5) => Math.min(MAX_BANDITS, Math.round(solo * (1 + MORE * (pilots - 1))));

/** Where the mission is. The host sends it when it changes, and to pilots who join or missed it. */
export interface Stage extends Msg {
  t: 'stage';
  n: number; // counts up, so a pilot can tell they missed one
  phase: 'leg' | 'tanker' | 'boss' | 'approach';
  leg: number;
  /** Where the host is, to form up on, and its heading. */
  at: number[];
  h: number;
  /** For a pilot joining the mission under way, or back after a reload: the jets and kills they have. */
  join?: boolean;
  lives?: number;
  kills?: number;
  /** ...who waits for the squad to finish at the tanker or the carrier. */
  bench?: boolean;
  boss?: BossPlace;
}

export interface BossPlace {
  kind: BossKind;
  hp: number;
  at: number[];
  heading: number;
  /** Land or water made for it: x, z, radius and, for land, height. */
  ground: number[] | null;
  sunk: boolean;
}

/** What the host keeps about each pilot in the mission, itself included. */
export interface Crew {
  seat: number;
  /** `wait`: joined during refuelling or landing. `out`: no jets left, or not in the mission. */
  status: 'fly' | 'wait' | 'out';
  lives: number;
  kills: number;
  lost: number;
  late: boolean;
  /** At the tanker: finished. */
  ready: boolean;
  /** On the carrier: the landing's grade. */
  grade: string;
}

export const newCrew = (seat: number, lives: number, late = false): Crew =>
  ({ seat, status: 'fly', lives, kills: 0, lost: 0, late, ready: false, grade: '' });

/** One hit report: bandit id (0 = the big target), damage, points before scaling. */
type Hit = [number, number, number];

/** This pilot's hits, gathered up and sent ten times a second. */
export class HitReport {
  private hits = new Map<number, Hit>();
  private decoyed: number[] = [];
  private t = 0;

  add(id: number, damage: number, points: number) {
    const h = this.hits.get(id);
    if (h) {
      h[1] += damage;
      h[2] = points;
    } else this.hits.set(id, [id, damage, points]);
  }

  /** A bandit spent its flares on our missile. */
  decoy(id: number) {
    this.decoyed.push(id);
  }

  clear() {
    this.hits.clear();
    this.decoyed.length = 0;
  }

  /** What to send now, if anything. */
  take(dt: number): Msg | null {
    this.t += dt;
    if (this.t < 0.1 || (!this.hits.size && !this.decoyed.length)) return null;
    this.t = 0;
    const m = { t: 'hits', h: [...this.hits.values()], d: [...this.decoyed] };
    this.clear();
    return m;
  }
}
