import type { DifficultyName } from './difficulty';
import { store } from './store';

export interface Settings {
  /** Volumes, 0..10. 8 is the mix the game was balanced at. */
  music: number;
  effects: number;
  muted: boolean;
  /** Phones only; the keyboard always works too. */
  steer: 'stick' | 'tilt';
  /** What pushing the stick (or W) up does to the nose. */
  stickUp: 'climb' | 'dive';
  /** Computers: fly and shoot with the mouse, how fast it moves (1..10), and what moving it up does. */
  mouse: 'fly' | 'off';
  mouseUp: 'climb' | 'dive';
  mouseSpeed: number;
  /** From the cockpit, or from behind the jet. Switched while flying. */
  view: 'cockpit' | 'chase';
  picture: 'auto' | 'high' | 'medium' | 'low';
  /** Picked on the mission screen, remembered for next time. */
  difficulty: DifficultyName;
}

const KEY = 'blue-horizon-settings';
const CHOICES = {
  steer: ['stick', 'tilt'],
  stickUp: ['climb', 'dive'],
  mouse: ['fly', 'off'],
  mouseUp: ['climb', 'dive'],
  view: ['cockpit', 'chase'],
  picture: ['auto', 'high', 'medium', 'low'],
  difficulty: ['easy', 'normal', 'hard'],
} as const;

/** Saved values are checked one by one: a bad or old entry falls back to its default. */
function load(): Settings {
  const s: Settings = { music: 8, effects: 8, muted: false, steer: 'stick', stickUp: 'climb', mouse: 'fly', mouseUp: 'climb', mouseSpeed: 5, view: 'cockpit', picture: 'auto', difficulty: 'normal' };
  let saved: Record<string, unknown> | null = null;
  try {
    saved = JSON.parse(store.get(KEY) ?? 'null');
  } catch {
    // Unreadable: keep the defaults.
  }
  if (!saved || typeof saved !== 'object') {
    // Before there was a settings screen, only the sound mode was saved.
    const old = store.get('blue-horizon-sound');
    if (old === 'off') s.muted = true;
    if (old === 'sfx') s.music = 0;
    return s;
  }
  for (const k of ['music', 'effects'] as const) {
    const v = saved[k];
    if (typeof v === 'number' && v >= 0 && v <= 10) s[k] = Math.round(v);
  }
  const speed = saved.mouseSpeed;
  if (typeof speed === 'number' && speed >= 1 && speed <= 10) s.mouseSpeed = Math.round(speed);
  if (typeof saved.muted === 'boolean') s.muted = saved.muted;
  for (const k of Object.keys(CHOICES) as (keyof typeof CHOICES)[]) {
    if ((CHOICES[k] as readonly unknown[]).includes(saved[k])) (s as unknown as Record<string, unknown>)[k] = saved[k];
  }
  return s;
}

export const settings = load();

export function saveSettings() {
  store.set(KEY, JSON.stringify(settings));
}
