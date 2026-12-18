export type DifficultyName = 'easy' | 'normal' | 'hard';

export interface Difficulty {
  label: string;
  lives: number;
  /** Multipliers. */
  damage: number;
  fuel: number;
  lockTime: number;
  bossHp: number;
  wind: number;
  score: number;
  /** Enemy time between missiles: higher is kinder. */
  reload: number;
  /** Added to the mission's cap on enemy missiles in the air. */
  missiles: number;
  /** Added to the wave number when bandits get their speed and agility. */
  rank: number;
  /** How hard the jet pulls itself up near the ground, radians/s. Full stick (0.95) beats it. */
  pullUp: number;
  /** Landing: how firmly the jet settles onto the path when the stick is let go. */
  guide: number;
}

export const DIFFICULTIES: Record<DifficultyName, Difficulty> = {
  easy: { label: 'EASY', lives: 5, damage: 0.6, fuel: 0.7, lockTime: 0.75, bossHp: 0.75, wind: 0.6, score: 0.5, reload: 1.5, missiles: -1, rank: -1, pullUp: 0.85, guide: 1 },
  normal: { label: 'NORMAL', lives: 3, damage: 1, fuel: 1, lockTime: 1, bossHp: 1, wind: 1, score: 1, reload: 1, missiles: 0, rank: 0, pullUp: 0.5, guide: 0.6 },
  hard: { label: 'HARD', lives: 2, damage: 1.3, fuel: 1.1, lockTime: 1.15, bossHp: 1.3, wind: 1.3, score: 1.5, reload: 0.75, missiles: 1, rank: 2, pullUp: 0, guide: 0 },
};
