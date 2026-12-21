import { LOADOUTS, type Loadout } from './missions';

export const START_FLARES = 8;
export const MAX_FLARES = 12;
export const RESPAWN_SHIELD = 3; // seconds

/**
 * One pilot's jet and stores: what each player in a squad has their own of.
 * Solo play has just one. Score, waves and the mission belong to the game.
 */
export class Pilot {
  armor = 100;
  fuel = 100;
  lives = 0;
  missiles = 0;
  flares = START_FLARES;
  shield = 0; // respawn invulnerability, seconds
  kills = 0;
  loadout: Loadout = LOADOUTS[1];
  /** Which wing the next missile drops from. */
  missileSide = 1;

  /** Seat in a squad (0 = the host, and the only seat in solo play). */
  constructor(public seat = 0) {}

  /** A new mission with this loadout. Lives carry over. */
  arm(pick: Loadout) {
    this.loadout = pick;
    this.armor = 100;
    this.fuel = 100;
    this.missiles = pick.count;
    this.flares = START_FLARES;
    this.shield = 0;
    this.kills = 0;
  }

  /** A replacement jet after being shot down: fuelled, with at least half a missile load. */
  replace() {
    this.armor = 100;
    this.fuel = 100;
    this.missiles = Math.max(this.missiles, Math.ceil(this.loadout.count / 2));
    this.flares = Math.max(this.flares, START_FLARES);
    this.shield = RESPAWN_SHIELD;
  }

  /** A wave cleared: some armor patched and a flare. */
  waveCleared() {
    this.armor = Math.min(100, this.armor + 20);
    this.flares = Math.min(MAX_FLARES, this.flares + 1);
  }

  /** Topped up at the tanker: half a missile load back. */
  rearm() {
    this.missiles = Math.min(this.loadout.count, this.missiles + Math.ceil(this.loadout.count / 2));
  }

  /** A new leg after the tanker. */
  legStart() {
    this.armor = Math.min(100, this.armor + 30);
    this.flares = Math.max(this.flares, START_FLARES);
  }

  /** "LAST JET" or "2 JETS LEFT". */
  jetsLeft() {
    return this.lives === 1 ? 'LAST JET' : `${this.lives} JETS LEFT`;
  }
}
