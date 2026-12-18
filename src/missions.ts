import { PLAYER_MSL, type Spec } from './missiles';

/** Missile types offered on the loadout screen: trade range for count. */
export interface Loadout {
  id: string;
  name: string;
  kind: string;
  count: number;
  /** Lock circle, degrees. */
  cone: number;
  range: number;
  lockTime: number;
  /** Damage to the mission's big target (a gun hit is 1). */
  bossDamage: number;
  spec: Spec;
  blurb: string;
  /** 1..5 bars for the loadout cards. */
  bars: { range: number; agility: number; load: number };
}

export const LOADOUTS: Loadout[] = [
  {
    id: 'needle', name: 'NEEDLE', kind: 'Short range', count: 24, cone: 14, range: 2000, lockTime: 0.45, bossDamage: 5,
    spec: { maxSpeed: 560, accel: 450, turn: 3.4, gimbal: 1.6, life: 4, fuse: 20 },
    blurb: 'Locks fast, turns hard. You get lots of them.',
    bars: { range: 2, agility: 5, load: 5 },
  },
  {
    id: 'lance', name: 'LANCE', kind: 'Medium range', count: 16, cone: 11, range: 3200, lockTime: 0.75, bossDamage: 8,
    spec: PLAYER_MSL,
    blurb: 'The all-rounder.',
    bars: { range: 3, agility: 3, load: 3 },
  },
  {
    id: 'longbow', name: 'LONGBOW', kind: 'Long range', count: 10, cone: 8, range: 5000, lockTime: 1.1, bossDamage: 14,
    spec: { maxSpeed: 780, accel: 480, turn: 1.9, gimbal: 1.1, life: 8.5, fuse: 24 },
    blurb: 'Reaches far and hits hard. Slow to lock, few on board.',
    bars: { range: 5, agility: 1, load: 2 },
  },
];

export interface Mission {
  name: string;
  briefing: string;
  /** Each leg is a list of wave sizes; the tanker meets you between legs. */
  legs: number[][];
  bossHp: number;
  escorts: number;
}

export const MISSIONS: Mission[] = [
  {
    name: 'OPEN WATER',
    briefing: 'Clear three waves, meet the tanker, clear two more, sink the destroyer, then land on the carrier.',
    legs: [[3, 4, 5], [5, 6]],
    bossHp: 100,
    escorts: 3,
  },
];
