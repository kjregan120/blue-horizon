import { PLAYER_MSL, type Spec } from './missiles';
import type { MoodName } from './moods';
import type { PaletteName } from './terrain';
import type { TrackName } from './music';
import type { BossKind } from './boss';
import type { EscortPlan } from './santa';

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
    id: 'needle', name: 'NEEDLE', kind: 'Short range', count: 40, cone: 14, range: 2000, lockTime: 0.45, bossDamage: 5,
    spec: { maxSpeed: 560, accel: 450, turn: 3.4, gimbal: 1.6, life: 4, fuse: 20 },
    blurb: 'Locks fast, turns hard. You get lots of them.',
    bars: { range: 2, agility: 5, load: 5 },
  },
  {
    id: 'lance', name: 'LANCE', kind: 'Medium range', count: 28, cone: 11, range: 3200, lockTime: 0.75, bossDamage: 8,
    spec: PLAYER_MSL,
    blurb: 'The all-rounder.',
    bars: { range: 3, agility: 3, load: 3 },
  },
  {
    id: 'longbow', name: 'LONGBOW', kind: 'Long range', count: 18, cone: 8, range: 5000, lockTime: 1.1, bossDamage: 14,
    spec: { maxSpeed: 780, accel: 480, turn: 1.9, gimbal: 1.1, life: 8.5, fuse: 24 },
    blurb: 'Reaches far and hits hard. Slow to lock, fewer on board.',
    bars: { range: 5, agility: 1, load: 2 },
  },
];

export interface Mission {
  name: string;
  briefing: string;
  /** Waves as strings of bandit kinds (see enemies.ts); the tanker meets you between legs. */
  legs: string[][];
  boss: BossKind;
  bossHp: number;
  escorts: string;
  mood: MoodName;
  palette: PaletteName;
  /** Corner of the endless map this mission is flown over. */
  region: [number, number];
  music: TrackName;
  /** Added to the wave number: faster, sharper bandits that are worth more. */
  rank: number;
  /** Most enemy missiles in the air at once. */
  maxMissiles: number;
  /** Gusts while refueling and landing. */
  wind: number;
  /** Instead of legs, tanker, target and carrier: guard someone on their round. */
  escort?: EscortPlan;
}

export const MISSIONS: Mission[] = [
  {
    name: 'OPEN WATER',
    briefing: 'Clear three waves, meet the tanker, clear two more, sink the destroyer, then land on the carrier.',
    legs: [['FFF', 'FFFF', 'FFFFF'], ['FFFFF', 'FFFFFF']],
    boss: 'ship', bossHp: 100, escorts: 'FFF',
    mood: 'noon', palette: 'green', region: [0, 0], music: 'combat', rank: 0, maxMissiles: 3, wind: 1,
  },
  {
    name: 'RED COAST',
    briefing: 'Sunset over the desert. DARTS are fast but fragile: guns are enough. Then silence the coastal battery.',
    legs: [['FFFF', 'DDD', 'FFFDD'], ['DDDD', 'FFFFDD']],
    boss: 'battery', bossHp: 120, escorts: 'FFD',
    mood: 'sunset', palette: 'desert', region: [-30000, -30000], music: 'combat', rank: 1, maxMissiles: 3, wind: 1.1,
  },
  {
    name: 'COLD MOON',
    briefing: 'A night raid over the ice. HEAVIES take two missiles and shoot from far out. The airbase launches jets until you flatten it.',
    legs: [['FFFF', 'FFH', 'DDH'], ['FFDD', 'HH', 'FDDH']],
    boss: 'airbase', bossHp: 140, escorts: 'FF',
    mood: 'night', palette: 'ice', region: [-6000, -24000], music: 'raid', rank: 2, maxMissiles: 3, wind: 1.25,
  },
  {
    name: 'STORM FRONT',
    briefing: 'Into the storm. ACES drop flares that beat your first missile. Find their command jet and bring it down.',
    legs: [['FFDD', 'AFF', 'DDDH'], ['AFH', 'AA', 'AHDD']],
    boss: 'jet', bossHp: 160, escorts: 'FFA',
    mood: 'storm', palette: 'green', region: [-24000, 42000], music: 'raid', rank: 3, maxMissiles: 4, wind: 1.6,
  },
];

/** The holiday mission: on its own button, outside the campaign. */
export const SILENT_NIGHT: Mission = {
  name: 'OPERATION SILENT NIGHT',
  briefing: 'The bandits are after his sleigh. Stay close, and stop them before their missiles shake the presents out. Your own shots can\u2019t hurt him.',
  legs: [], boss: 'ship', bossHp: 0, escorts: '',
  mood: 'silent', palette: 'ice', region: [-6000, -24000], music: 'jingle', rank: 1, maxMissiles: 5, wind: 1,
  escort: { who: 'SANTA', orders: 'PROTECT SANTA!!', why: 'HE\u2019S DELIVERING IN ENEMY AIRSPACE', underFire: 'SANTA IS UNDER ATTACK!!', cargo: 'PRESENTS', stops: 6, perStop: 10, waves: ['FFF', 'FFFF', 'FFDD', 'FFFDD', 'FFDDH', 'FFFDDH'], hits: 10, lose: 3 },
};

/** Its number in a squad's messages: the button after the campaign's. */
export const HOLIDAY = MISSIONS.length;
export const missionAt = (i: number): Mission | undefined => (i === HOLIDAY ? SILENT_NIGHT : MISSIONS[i]);

const DAY = new Date();
/** The button shows from 1 December to 6 January, by this device's date. */
export const holidaySeason = (d = DAY) => d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6);
