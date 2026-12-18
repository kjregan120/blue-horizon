import * as THREE from 'three';

// ---------------------------------------------------------------- noise

/** 2D simplex noise (Gustavson), seeded permutation. Returns roughly -1..1. */
function makeSimplex(seed: number) {
  const perm = new Uint8Array(512);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  let s = seed >>> 0;
  for (let i = 255; i > 0; i--) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1);
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const G = [1, 1, -1, 1, 1, -1, -1, -1, 1, 0, -1, 0, 0, 1, 0, -1];
  const F2 = 0.5 * (Math.sqrt(3) - 1);
  const G2 = (3 - Math.sqrt(3)) / 6;
  return (x: number, y: number) => {
    const sk = (x + y) * F2;
    const i = Math.floor(x + sk);
    const j = Math.floor(y + sk);
    const t = (i + j) * G2;
    const x0 = x - (i - t);
    const y0 = y - (j - t);
    const i1 = x0 > y0 ? 1 : 0;
    const j1 = 1 - i1;
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;
    const ii = i & 255;
    const jj = j & 255;
    let n = 0;
    let c = 0.5 - x0 * x0 - y0 * y0;
    if (c > 0) {
      const g = (perm[ii + perm[jj]] & 7) * 2;
      c *= c;
      n += c * c * (G[g] * x0 + G[g + 1] * y0);
    }
    c = 0.5 - x1 * x1 - y1 * y1;
    if (c > 0) {
      const g = (perm[ii + i1 + perm[jj + j1]] & 7) * 2;
      c *= c;
      n += c * c * (G[g] * x1 + G[g + 1] * y1);
    }
    c = 0.5 - x2 * x2 - y2 * y2;
    if (c > 0) {
      const g = (perm[ii + 1 + perm[jj + 1]] & 7) * 2;
      c *= c;
      n += c * c * (G[g] * x2 + G[g + 1] * y2);
    }
    return 70 * n;
  };
}

const noiseA = makeSimplex(1337);
const noiseB = makeSimplex(4242);
const noiseC = makeSimplex(9001);

function fbm(noise: (x: number, y: number) => number, x: number, y: number, oct: number) {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  for (let i = 0; i < oct; i++) {
    sum += noise(x * f, y * f) * amp;
    f *= 2.03;
    amp *= 0.5;
  }
  return sum;
}

/** Sharp-crested mountain ridges, 0..1. */
function ridged(x: number, y: number, oct: number) {
  let sum = 0;
  let amp = 0.55;
  let f = 1;
  for (let i = 0; i < oct; i++) {
    const r = 1 - Math.abs(noiseC(x * f, y * f));
    sum += r * r * amp;
    f *= 2.1;
    amp *= 0.5;
  }
  return sum;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------- height field

/** Highest the terrain can reach; anything flying above this needs no ground test. */
export const MAX_HEIGHT = 1250;

interface Clearing {
  x: number;
  z: number;
  r: number;
  /** Flatten to this height instead of clearing to open water. */
  level?: number;
}

/**
 * Islands, coastlines and mountain ranges over the sea. `land` mixes a slow
 * continent pattern with smaller islands; where it rises well above sea level,
 * ridged noise piles up mountains. Clearings force open water (for the carrier,
 * the destroyer and the start of a mission).
 */
export class HeightField {
  clearings: Clearing[] = [];
  /** Which part of the endless map this mission uses. */
  ox = 0;
  oz = 0;

  /** Raw height before clearings. */
  private raw(x: number, z: number) {
    const cont = fbm(noiseA, x / 11000, z / 11000, 3);
    const isl = fbm(noiseB, x / 2600, z / 2600, 4);
    const land = cont * 0.9 + isl * 0.55 - 0.05;
    if (land <= 0) return -15 + land * 60;
    const coast = smooth(0, 0.08, land);
    const hills = 25 + land * 380 + fbm(noiseB, x / 700, z / 700, 3) * 40;
    const mtn = ridged(x / 3400, z / 3400, 4) * 1100 * smooth(0.12, 0.45, land);
    return Math.min(MAX_HEIGHT, coast * (hills + mtn)) - (1 - coast) * 6;
  }

  height(x: number, z: number) {
    let h = this.raw(x + this.ox, z + this.oz);
    for (const c of this.clearings) {
      const d = Math.hypot(x - c.x, z - c.z);
      if (d < c.r) h = h + ((c.level ?? Math.min(h, -25)) - h) * (1 - smooth(c.r * 0.55, c.r, d));
    }
    return h;
  }

  /** Height of whatever you'd hit: the terrain or the sea. */
  ground(x: number, z: number) {
    return Math.max(0, this.height(x, z));
  }

  /** True if every sample in a circle is open water. */
  isOpenWater(x: number, z: number, r: number) {
    if (this.height(x, z) > -8) return false;
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 6) {
      for (const k of [0.5, 1]) {
        if (this.height(x + Math.cos(a) * r * k, z + Math.sin(a) * r * k) > -8) return false;
      }
    }
    return true;
  }
}

// ---------------------------------------------------------------- chunks

const CHUNK = 1024;
const RADIUS = 7400;
const LODS = [
  { dist: 2300, segs: 32 },
  { dist: 4600, segs: 16 },
  { dist: Infinity, segs: 8 },
];
const SKIRT = 60;

const palette = (shore: string, low: string, high: string, rock: string, cliff: string, cap: string, capLine: number) => ({
  shore: new THREE.Color(shore), low: new THREE.Color(low), high: new THREE.Color(high),
  rock: new THREE.Color(rock), cliff: new THREE.Color(cliff), cap: new THREE.Color(cap), capLine,
});
const PALETTES = {
  green: palette('#d9c896', '#5f8f45', '#3d6a36', '#7f776a', '#5d574f', '#eef3f6', 760),
  desert: palette('#e6cf9c', '#c99f63', '#a9783f', '#a5663f', '#74432f', '#d9a873', 900),
  ice: palette('#93a1ab', '#e3ecf2', '#c3d3de', '#6c7883', '#48525d', '#f7fbff', 240),
};
export type PaletteName = keyof typeof PALETTES;
const tmpC = new THREE.Color();

interface Chunk {
  key: string;
  segs: number;
  mesh: THREE.Mesh | null; // null: all under water
}

/** Low-poly terrain built in chunks around the camera, finer up close. */
export class Terrain {
  readonly field = new HeightField();
  /** How far out to draw; lowered on slow devices. */
  radius = RADIUS;
  private colors = PALETTES.green;
  private chunks = new Map<string, Chunk>();
  private mat: THREE.MeshStandardMaterial;
  private group = new THREE.Group();

  constructor(scene: THREE.Scene) {
    this.mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95, metalness: 0 });
    scene.add(this.group);
  }

  height(x: number, z: number) {
    return this.field.height(x, z);
  }
  ground(x: number, z: number) {
    return this.field.ground(x, z);
  }

  /** Move to another part of the map with its own colours. Rebuild with `update`. */
  setRegion(ox: number, oz: number, name: PaletteName) {
    if (this.field.ox === ox && this.field.oz === oz && this.colors === PALETTES[name]) return;
    this.field.ox = ox;
    this.field.oz = oz;
    this.colors = PALETTES[name];
    for (const c of this.chunks.values()) this.drop(c);
    this.chunks.clear();
  }

  /** Level the ground around a point, for a base to stand on. */
  addPad(x: number, z: number, r: number, level: number) {
    this.field.clearings.push({ x, z, r, level });
    this.invalidate(x, z, r);
  }

  /** Force open water in a circle; rebuilds any chunk it touches. */
  addClearing(x: number, z: number, r: number) {
    this.field.clearings.push({ x, z, r });
    this.invalidate(x, z, r);
  }

  clearClearings() {
    for (const c of this.field.clearings.splice(0)) this.invalidate(c.x, c.z, c.r);
  }

  private invalidate(x: number, z: number, r: number) {
    for (const [key, c] of this.chunks) {
      const [cx, cz] = key.split(',').map(Number);
      const mx = (cx + 0.5) * CHUNK;
      const mz = (cz + 0.5) * CHUNK;
      if (Math.abs(mx - x) < r + CHUNK && Math.abs(mz - z) < r + CHUNK) {
        this.drop(c);
        this.chunks.delete(key);
      }
    }
  }

  private drop(c: Chunk) {
    if (c.mesh) {
      this.group.remove(c.mesh);
      c.mesh.geometry.dispose();
    }
  }

  /**
   * Keep the ring of chunks around `pos` built. `budget` caps how many are
   * (re)built this frame so flying never hitches; pass Infinity to build all.
   */
  update(pos: THREE.Vector3, budget = 3) {
    const pcx = Math.floor(pos.x / CHUNK);
    const pcz = Math.floor(pos.z / CHUNK);
    const n = Math.ceil(this.radius / CHUNK);
    const want = new Map<string, number>();
    const todo: { key: string; cx: number; cz: number; segs: number; d: number }[] = [];
    for (let dz = -n; dz <= n; dz++) {
      for (let dx = -n; dx <= n; dx++) {
        const cx = pcx + dx;
        const cz = pcz + dz;
        const d = Math.hypot((cx + 0.5) * CHUNK - pos.x, (cz + 0.5) * CHUNK - pos.z);
        if (d > this.radius + CHUNK * 0.7) continue;
        const segs = LODS.find((l) => d < l.dist)!.segs;
        const key = `${cx},${cz}`;
        want.set(key, segs);
        const have = this.chunks.get(key);
        if (!have || have.segs !== segs) todo.push({ key, cx, cz, segs, d });
      }
    }
    for (const [key, c] of this.chunks) {
      if (!want.has(key)) {
        this.drop(c);
        this.chunks.delete(key);
      }
    }
    // Nearest first, so the ground under you is always there.
    todo.sort((a, b) => a.d - b.d);
    for (let i = 0; i < todo.length && i < budget; i++) {
      const t = todo[i];
      const old = this.chunks.get(t.key);
      if (old) this.drop(old);
      this.chunks.set(t.key, { key: t.key, segs: t.segs, mesh: this.build(t.cx, t.cz, t.segs) });
    }
  }

  get meshCount() {
    let n = 0;
    for (const c of this.chunks.values()) if (c.mesh) n++;
    return n;
  }

  private build(cx: number, cz: number, segs: number) {
    const x0 = cx * CHUNK;
    const z0 = cz * CHUNK;
    const step = CHUNK / segs;
    const row = segs + 1;
    const hs = new Float32Array(row * row);
    let max = -Infinity;
    for (let j = 0; j <= segs; j++) {
      for (let i = 0; i <= segs; i++) {
        const h = this.field.height(x0 + i * step, z0 + j * step);
        hs[j * row + i] = h;
        if (h > max) max = h;
      }
    }
    if (max < -2) return null;

    // Grid plus a skirt ring hanging down from the edges, which hides cracks
    // where a fine chunk meets a coarse one.
    const edge = segs * 4;
    const vcount = row * row + edge;
    const pos = new Float32Array(vcount * 3);
    const col = new Float32Array(vcount * 3);
    const at = (i: number, j: number) => hs[Math.min(segs, Math.max(0, j)) * row + Math.min(segs, Math.max(0, i))];
    for (let j = 0; j <= segs; j++) {
      for (let i = 0; i <= segs; i++) {
        const k = j * row + i;
        const h = hs[k];
        pos[k * 3] = x0 + i * step;
        pos[k * 3 + 1] = h;
        pos[k * 3 + 2] = z0 + j * step;
        const slope = Math.hypot(at(i + 1, j) - at(i - 1, j), at(i, j + 1) - at(i, j - 1)) / (2 * step);
        this.paint(h, slope, x0 + i * step, z0 + j * step, tmpC);
        col.set([tmpC.r, tmpC.g, tmpC.b], k * 3);
      }
    }
    // Edge loop, counter-clockwise: indices of grid vertices along the border.
    const ring: number[] = [];
    for (let i = 0; i < segs; i++) ring.push(i);
    for (let j = 0; j < segs; j++) ring.push(j * row + segs);
    for (let i = segs; i > 0; i--) ring.push(segs * row + i);
    for (let j = segs; j > 0; j--) ring.push(j * row);
    const base = row * row;
    ring.forEach((g, r) => {
      const k = base + r;
      pos[k * 3] = pos[g * 3];
      pos[k * 3 + 1] = pos[g * 3 + 1] - SKIRT;
      pos[k * 3 + 2] = pos[g * 3 + 2];
      col.set([col[g * 3] * 0.8, col[g * 3 + 1] * 0.8, col[g * 3 + 2] * 0.8], k * 3);
    });

    const idx: number[] = [];
    for (let j = 0; j < segs; j++) {
      for (let i = 0; i < segs; i++) {
        const a = j * row + i;
        const b = a + 1;
        const c = a + row;
        const d = c + 1;
        // Skip quads fully under the sea: the ocean covers them.
        if (hs[a] < -3 && hs[b] < -3 && hs[c] < -3 && hs[d] < -3) continue;
        // Alternate the diagonal so the low-poly facets don't line up.
        if ((i + j) & 1) idx.push(a, c, b, b, c, d);
        else idx.push(a, c, d, a, d, b);
      }
    }
    for (let r = 0; r < edge; r++) {
      const g0 = ring[r];
      const g1 = ring[(r + 1) % edge];
      if (hs[g0] < -3 && hs[g1] < -3) continue;
      const s0 = base + r;
      const s1 = base + ((r + 1) % edge);
      // Both windings: the skirt is seen from outside the chunk only, but cheap.
      idx.push(g0, s0, g1, g1, s0, s1, g0, g1, s0, g1, s1, s0);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, this.mat);
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    return mesh;
  }

  private paint(h: number, slope: number, x: number, z: number, out: THREE.Color) {
    const jitter = noiseA(x / 180, z / 180) * 0.5 + 0.5;
    const c = this.colors;
    if (h < 7) return out.copy(c.shore);
    if (h > c.capLine + jitter * 160 && slope < 1.1) return out.copy(c.cap);
    if (slope > 0.85 || h > 560 + jitter * 120) return out.copy(slope > 1.3 ? c.cliff : c.rock).multiplyScalar(0.92 + jitter * 0.16);
    out.copy(c.low).lerp(c.high, smooth(0.25, 0.75, jitter) * smooth(15, 120, h));
    if (h < 14) out.lerp(c.shore, 1 - smooth(7, 14, h));
    return out;
  }
}
