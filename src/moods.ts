/** Time of day and weather: every colour and light the world needs for one look. */
export interface Mood {
  horizon: string; // also the fog, so distance melts into the sky
  zenith: string;
  sunDir: [number, number, number];
  sun: string;
  sunPower: number;
  skyLight: string;
  groundLight: string;
  fill: number;
  deep: string;
  /** The sea over a shelf, close to land. */
  shallow: string;
  /** How rough the sea is: 1 is a fresh breeze. */
  chop: number;
  /** Haze lying in valleys and over the water, per metre. */
  mist: number;
  /** Haze around the sun, the disc itself, and its glitter on the sea: colour and strength. */
  glow: [string, number];
  disc: [string, number];
  glitter: [string, number];
  /** Cosine of the disc's edge: lower is bigger. */
  discEdge: number;
  stars: number;
  cloudLit: string;
  cloudShade: string;
  /** High thin cloud, 0..1. */
  wisps: number;
  /** Share of the clouds that are out, 0..1; left out means all. */
  cover?: number;
  /** Northern lights: strength, 0 or left out for none. */
  aurora?: number;
  fogNear: number;
  fogFar: number;
  storm: boolean;
  snow?: boolean;
}

export type MoodName = 'noon' | 'sunset' | 'night' | 'storm' | 'silent';

export const MOODS: Record<MoodName, Mood> = {
  noon: {
    horizon: '#b9d2e8', zenith: '#2a64a8', sunDir: [-0.45, 0.42, -0.78],
    sun: '#fff2dc', sunPower: 2.2, skyLight: '#cfe6ff', groundLight: '#3a5f85', fill: 1.6,
    deep: '#0c3557', shallow: '#1f7f8c', chop: 1, mist: 0.00010, glow: ['#ffeecb', 0.35], disc: ['#fffaf0', 2], glitter: ['#fff7e4', 2], discEdge: 0.9993,
    stars: 0, cloudLit: '#ffffff', cloudShade: '#8fa3bd', wisps: 0.55, fogNear: 900, fogFar: 7000, storm: false,
  },
  sunset: {
    horizon: '#eea877', zenith: '#3d548c', sunDir: [-0.42, 0.13, -0.9],
    sun: '#ffa560', sunPower: 2.7, skyLight: '#f3cfc4', groundLight: '#5b4a58', fill: 1.25,
    deep: '#1a2c4a', shallow: '#6a5a5c', chop: 0.8, mist: 0.00022, glow: ['#ff8a3c', 0.75], disc: ['#ffe3b0', 2], glitter: ['#ffb36b', 2.2], discEdge: 0.9988,
    stars: 0, cloudLit: '#ffd3ae', cloudShade: '#80586f', wisps: 0.7, fogNear: 900, fogFar: 7000, storm: false,
  },
  night: {
    horizon: '#24385c', zenith: '#050a1a', sunDir: [0.38, 0.4, -0.83],
    sun: '#c2d4ff', sunPower: 1.7, skyLight: '#7d9ad6', groundLight: '#1c2840', fill: 1.25,
    deep: '#06101f', shallow: '#123149', chop: 0.9, mist: 0.00010, glow: ['#6f90d8', 0.3], disc: ['#eef3ff', 1.4], glitter: ['#b9ceff', 1.1], discEdge: 0.9991,
    stars: 1, cloudLit: '#55698f', cloudShade: '#17223a', wisps: 0.35, aurora: 0.9, cover: 0.45, fogNear: 900, fogFar: 7000, storm: false,
  },
  // A clear, bright winter's night: moonlight on snow.
  silent: {
    horizon: '#31497a', zenith: '#070d24', sunDir: [0.38, 0.4, -0.83],
    sun: '#d4e0ff', sunPower: 2, skyLight: '#93addf', groundLight: '#28365a', fill: 1.5,
    deep: '#081428', shallow: '#1b4060', chop: 0.7, mist: 0.00016, glow: ['#7f9ce0', 0.35], disc: ['#f6f8ff', 1.6], glitter: ['#c4d6ff', 1.2], discEdge: 0.998,
    stars: 1, cloudLit: '#6d82ad', cloudShade: '#203056', wisps: 0.3, aurora: 1.1, cover: 0.5, fogNear: 1100, fogFar: 7600, storm: false, snow: true,
  },
  storm: {
    horizon: '#66737f', zenith: '#2b3540', sunDir: [-0.3, 0.7, -0.64],
    sun: '#cfdae4', sunPower: 0.8, skyLight: '#b4c2ce', groundLight: '#3c4852', fill: 1.5,
    deep: '#182a35', shallow: '#33505a', chop: 1.9, mist: 0.00022, glow: ['#000000', 0], disc: ['#000000', 0], glitter: ['#9fb2c0', 0.15], discEdge: 0.9993,
    stars: 0, cloudLit: '#8c98a4', cloudShade: '#333d47', wisps: 0.5, fogNear: 350, fogFar: 4800, storm: true,
  },
};
