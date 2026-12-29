import * as THREE from 'three';

const SIZE = 256;

/** Gradient noise that repeats every `period` cells, about -0.7..0.7. */
function makeTile(seed: number) {
  const gx = new Float32Array(4096);
  const gy = new Float32Array(4096);
  let s = seed >>> 0;
  for (let i = 0; i < 4096; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const a = (s / 4294967296) * Math.PI * 2;
    gx[i] = Math.cos(a);
    gy[i] = Math.sin(a);
  }
  const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  // x and y run 0..1 across the tile.
  return (x: number, y: number, period: number) => {
    const u = x * period;
    const v = y * period;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const a = u - i;
    const b = v - j;
    const at = (di: number, dj: number) => {
      const k = (((i + di) % period) * 73 + ((j + dj) % period) * 1579 + period * 17) & 4095;
      return gx[k] * (a - di) + gy[k] * (b - dj);
    };
    const e = ease(a);
    const top = at(0, 0) + (at(1, 0) - at(0, 0)) * e;
    const low = at(0, 1) + (at(1, 1) - at(0, 1)) * e;
    return top + (low - top) * ease(b);
  };
}

/** Red and green: slope of `height`. Blue: `height`. Alpha: `extra`. All stored as 0..1. */
function tile(height: (x: number, y: number) => number, extra: (x: number, y: number) => number, steep: number) {
  const h = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) h[y * SIZE + x] = height(x / SIZE, y / SIZE);
  const px = new Uint8ClampedArray(SIZE * SIZE * 4);
  const wrap = SIZE - 1;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const dx = h[y * SIZE + ((x + 1) & wrap)] - h[y * SIZE + ((x - 1) & wrap)];
      const dy = h[((y + 1) & wrap) * SIZE + x] - h[((y - 1) & wrap) * SIZE + x];
      px[i * 4] = 127.5 + dx * steep * 127.5;
      px[i * 4 + 1] = 127.5 + dy * steep * 127.5;
      px[i * 4 + 2] = h[i] * 255;
      px[i * 4 + 3] = extra(x / SIZE, y / SIZE) * 255;
    }
  }
  const t = new THREE.DataTexture(new Uint8Array(px.buffer), SIZE, SIZE);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Cracked, ridged stone; alpha is soft patches for grass, woods and snow. */
export function rockTexture() {
  const n = makeTile(77);
  const m = makeTile(1201);
  return tile(
    (x, y) => {
      let sum = 0;
      let amp = 0.5;
      for (let p = 4; p <= 64; p *= 2) {
        sum += (1 - Math.min(1, Math.abs(n(x, y, p)) * 2.4)) * amp;
        amp *= 0.55;
      }
      return sum * 0.92;
    },
    (x, y) => 0.5 + m(x, y, 3) * 0.6 + m(x, y, 7) * 0.35 + m(x, y, 15) * 0.25 + m(x, y, 31) * 0.18,
    4,
  );
}

/** Clumps of leaves: rounded tufts, big and small. */
export function leafTexture() {
  // Distance to the nearest of a jittered grid of points, repeating.
  const tufts = (cells: number, seed: number) => {
    const at = (i: number, j: number, k: number) => {
      const s = Math.sin((((i + cells) % cells) * 127.1 + ((j + cells) % cells) * 311.7 + k * 74.7 + seed) * 1.37) * 43758.5453;
      return s - Math.floor(s);
    };
    return (x: number, y: number) => {
      const u = x * cells;
      const v = y * cells;
      let near = 9;
      for (let j = Math.floor(v) - 1; j <= Math.floor(v) + 1; j++) {
        for (let i = Math.floor(u) - 1; i <= Math.floor(u) + 1; i++) {
          near = Math.min(near, Math.hypot(i + at(i, j, 0) - u, j + at(i, j, 1) - v));
        }
      }
      return Math.max(0, 1 - near);
    };
  };
  const big = tufts(9, 3);
  const mid = tufts(23, 8);
  const small = tufts(52, 5);
  return tile((x, y) => big(x, y) * 0.4 + mid(x, y) * 0.35 + small(x, y) * 0.25, () => 1, 3);
}

/** Wind ripples; alpha is patches of gust and foam. */
export function rippleTexture() {
  const n = makeTile(503);
  const m = makeTile(88);
  return tile(
    (x, y) => 0.5 + n(x, y, 5) * 0.4 + n(x, y, 11) * 0.3 + n(x, y, 23) * 0.18 + n(x, y, 47) * 0.09,
    (x, y) => 0.5 + m(x, y, 4) * 0.5 + m(x, y, 9) * 0.4 + m(x, y, 21) * 0.3 + m(x, y, 43) * 0.2,
    9,
  );
}
