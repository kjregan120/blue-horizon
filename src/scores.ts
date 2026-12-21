import type { DifficultyName } from './difficulty';
import { store } from './store';

/** One campaign run: it keeps its place in the table as its score grows. */
export interface Run {
  id: number;
  score: number;
  /** Furthest mission reached, 1-4; 0 if unknown. */
  mission: number;
  /** Missing on runs from before there was a choice. */
  mode?: DifficultyName;
}

const KEY = 'blue-horizon-scores';
const SIZE = 5;

function load(): Run[] {
  let list: Run[] = [];
  try {
    const saved = JSON.parse(store.get(KEY) ?? '[]');
    if (Array.isArray(saved)) {
      list = saved.filter((r) => r && [r.id, r.score, r.mission].every(Number.isFinite) && r.score > 0);
    }
  } catch {
    // Unreadable: start a new table.
  }
  if (!list.length) {
    // Before there was a table, only the best score was saved.
    const old = Number(store.get('blue-horizon-best'));
    if (old > 0) list.push({ id: -1, score: old, mission: 0 });
  }
  return list.sort((a, b) => b.score - a.score).slice(0, SIZE);
}

const SQUAD_KEY = 'blue-horizon-squad-best';

/** The best mission flown with others: kept apart, as more pilots score more. */
export const squadBest = () => Math.max(0, Math.floor(Number(store.get(SQUAD_KEY))) || 0);

/** Says whether it's a new best. */
export function recordSquad(score: number) {
  if (score <= squadBest()) return false;
  store.set(SQUAD_KEY, String(score));
  return true;
}

const HOLIDAY_KEY = 'blue-horizon-silent-night';

/** The holiday mission has a best of its own. */
export const holidayBest = (squad = false) => Math.max(0, Math.floor(Number(store.get(HOLIDAY_KEY + (squad ? '-squad' : '')))) || 0);
export function recordHoliday(score: number, squad = false) {
  if (score <= holidayBest(squad)) return false;
  store.set(HOLIDAY_KEY + (squad ? '-squad' : ''), String(score));
  return true;
}

let runs = load();

export const topRuns = (): readonly Run[] => runs;

/** Add or update a run. Returns its place in the table (0 = best), or -1 if it didn't make it. */
export function recordRun(run: Run): number {
  if (run.score > 0) {
    runs = [...runs.filter((r) => r.id !== run.id), run].sort((a, b) => b.score - a.score).slice(0, SIZE);
    store.set(KEY, JSON.stringify(runs));
  }
  return runs.findIndex((r) => r.id === run.id);
}
