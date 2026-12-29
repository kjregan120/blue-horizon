import * as THREE from 'three';

import { haze } from './haze';
import { rockTexture } from './textures';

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
  { dist: 1250, segs: 64 },
  { dist: 2300, segs: 32 },
  { dist: 4600, segs: 16 },
  { dist: Infinity, segs: 8 },
];
const SKIRT = 60;
/** How wooded each palette's green parts are. */
const WOODS: Record<string, number> = { green: 1, pine: 1, desert: 0.35, ice: 0.12 };

const palette = (shore: string, low: string, high: string, rock: string, cliff: string, cap: string, capLine: number) => ({
  shore: new THREE.Color(shore), low: new THREE.Color(low), high: new THREE.Color(high),
  rock: new THREE.Color(rock), cliff: new THREE.Color(cliff), cap: new THREE.Color(cap), capLine,
});
const PALETTES = {
  green: palette('#d9c896', '#6c7b42', '#47603a', '#7f776a', '#5d574f', '#eef3f6', 760),
  desert: palette('#e6cf9c', '#c99f63', '#a9783f', '#a5663f', '#74432f', '#d9a873', 900),
  ice: palette('#93a1ab', '#e3ecf2', '#c3d3de', '#6c7883', '#48525d', '#f7fbff', 240),
};
export type PaletteName = keyof typeof PALETTES;
/** The chart: heights from -40 to 24 m, one spot every 32 m, repeating every 16 km (further than you can see). */
const CHART = 512;
const CHART_STEPS = 32;

const GROUND_VERTEX = /* glsl */ `
  varying vec3 vWorld; varying vec3 vUpward;`;

const GROUND_FRAGMENT = /* glsl */ `
  varying vec3 vWorld; varying vec3 vUpward;
  uniform sampler2D uRockMap; uniform float uDetail; uniform float uCapLine; uniform float uWoods;
  uniform vec3 uShore; uniform vec3 uLow; uniform vec3 uHigh; uniform vec3 uRock; uniform vec3 uCliff; uniform vec3 uCap;
  // Stone laid on from three sides, drawn out downhill on the walls so it runs in crags and gullies.
  // xyz: which way its bumps lean, w: how proud it stands.
  vec4 stone(vec3 p, vec3 w) {
    vec4 x = texture2D(uRockMap, p.zy * vec2(1.0, 0.38)), y = texture2D(uRockMap, p.xz), z = texture2D(uRockMap, p.xy * vec2(1.0, 0.38));
    vec2 a = x.xy * 2.0 - 1.0, b = y.xy * 2.0 - 1.0, c = z.xy * 2.0 - 1.0;
    return vec4(vec3(0.0, a.y * 0.38, a.x) * w.x + vec3(b.x, 0.0, b.y) * w.y + vec3(c.x, c.y * 0.38, 0.0) * w.z, x.z * w.x + y.z * w.y + z.z * w.z);
  }
  vec3 ground(vec3 p, inout vec3 n) {
    float far = distance(cameraPosition, p);
    vec3 w = n * n; w *= w; w /= w.x + w.y + w.z;
    float wide = texture2D(uRockMap, p.xz / 5300.0).a, patches = texture2D(uRockMap, p.zx / 870.0).a, tufts = patches;
    vec4 s = vec4(0.0, 0.0, 0.0, 0.5);
    if (uDetail > 0.5) {
      vec4 big = stone(p / 760.0, w), mid = stone(p / 171.0 + 0.37, w);
      s = vec4(big.xyz * 0.6 + mid.xyz * 0.8, big.w * 0.5 + mid.w * 0.5);
      tufts = texture2D(uRockMap, p.xz / 210.0).a;
      if (uDetail > 1.5) {
        float close = 1.0 - smoothstep(500.0, 1900.0, far);
        vec4 fine = stone(p / 37.0, w);
        s += vec4(fine.xyz * 0.7, fine.w - 0.5) * vec4(vec3(close), 0.6 * close);
      }
    }
    float proud = s.w - 0.5;
    float steep = length(n.xz) / max(n.y, 0.05) + proud * 0.7;

    float height = p.y;
    float bare = max(smoothstep(0.7, 1.0, steep), smoothstep(540.0, 720.0, height + (patches - 0.5) * 220.0));
    vec3 grass = mix(uLow, uHigh, smoothstep(0.3, 0.7, patches * 0.5 + wide * 0.5) * smoothstep(15.0, 120.0, height)) * (0.78 + 0.44 * tufts);
    float woods = uWoods * smoothstep(0.46, 0.58, patches * 0.6 + tufts * 0.4) * smoothstep(18.0, 50.0, height);
    grass *= mix(1.0, 0.42 + 0.3 * tufts, woods);
    vec3 rock = mix(uRock, uCliff, smoothstep(1.0, 1.8, steep)) * (1.0 + proud * 2.2);
    rock *= 0.96 + 0.07 * sin(height * 0.06 + wide * 26.0 + patches * 9.0 + proud * 7.0); // layers in the cliffs
    vec3 c = mix(grass, rock, bare);
    float cap = smoothstep(-30.0, 50.0, height + proud * 190.0 - uCapLine - wide * 160.0) * (1.0 - smoothstep(0.95, 1.4, steep));
    c = mix(c, uCap, cap);
    float sand = 1.0 - smoothstep(5.0, 13.0, height + (tufts - 0.5) * 7.0);
    c = mix(c, uShore * (0.9 + 0.2 * tufts), sand);
    c *= mix(0.62, 1.0, smoothstep(0.3, 2.4, height)); // wet at the water's edge
    n = normalize(n - s.xyz * mix(0.45, 1.0, bare) * (1.0 - 0.6 * cap) * (1.0 - sand));
    return c;
  }`;

interface Chunk {
  key: string;
  segs: number;
  mesh: THREE.Mesh | null; // null: all under water
}

/** Terrain built in chunks around the camera, finer up close. Colour and roughness are worked out per pixel. */
export class Terrain {
  readonly field = new HeightField();
  /** How far out to draw; lowered on slow devices. */
  radius = RADIUS;
  /** Finest chunks right around the camera; off on slow devices. */
  fine = true;
  /** Heights around sea level, for the ocean's shallows and surf. */
  readonly shore = new THREE.DataTexture(new Uint8Array(CHART * CHART), CHART, CHART, THREE.RedFormat);
  /** Told when the ground changes within `r` of a point; Infinity for a whole new region. */
  onChange: (x: number, z: number, r: number) => void = () => {};
  palette: PaletteName = 'green';
  private colors = PALETTES.green;
  private chunks = new Map<string, Chunk>();
  private mat: THREE.MeshStandardMaterial;
  private look = {
    uRockMap: { value: rockTexture() },
    uDetail: { value: 2 },
    uCapLine: { value: 0 },
    uWoods: { value: 1 },
    uShore: { value: new THREE.Color() },
    uLow: { value: new THREE.Color() },
    uHigh: { value: new THREE.Color() },
    uRock: { value: new THREE.Color() },
    uCliff: { value: new THREE.Color() },
    uCap: { value: new THREE.Color() },
  };
  readonly group = new THREE.Group();

  constructor(scene: THREE.Scene) {
    this.shore.wrapS = this.shore.wrapT = THREE.RepeatWrapping;
    this.shore.magFilter = this.shore.minFilter = THREE.LinearFilter;
    this.mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
    this.mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, haze, this.look);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>${GROUND_VERTEX}`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWorld = position; vUpward = normal;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>${GROUND_FRAGMENT}`)
        .replace('#include <color_fragment>', 'vec3 groundN = normalize(vUpward); diffuseColor.rgb = ground(vWorld, groundN);')
        .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(groundN, 0.0)).xyz);');
    };
    this.wear('green');
    scene.add(this.group);
  }

  /** How much the ground shader does per pixel: 2 everything, 1 no close-up stone, 0 plain. */
  set detail(d: number) {
    this.look.uDetail.value = d;
  }

  /** The soft patches (in alpha) that say where the woods are painted. */
  get woodsMap() {
    return this.look.uRockMap.value;
  }

  private wear(name: PaletteName) {
    this.palette = name;
    const c = (this.colors = PALETTES[name]);
    const u = this.look;
    u.uShore.value.copy(c.shore);
    u.uLow.value.copy(c.low);
    u.uHigh.value.copy(c.high);
    u.uRock.value.copy(c.rock);
    u.uCliff.value.copy(c.cliff);
    u.uCap.value.copy(c.cap);
    u.uCapLine.value = c.capLine;
    u.uWoods.value = WOODS[name];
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
    this.wear(name);
    for (const c of this.chunks.values()) this.drop(c);
    this.chunks.clear();
    this.onChange(0, 0, Infinity);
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
    this.onChange(x, z, r);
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
   * (re)built this frame so flying never hitches (a finest chunk counts as
   * four, and goes alone); pass Infinity to build all.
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
        const segs = LODS.find((l) => d < l.dist && (this.fine || l.segs < 64))!.segs;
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
    let spent = 0;
    for (const t of todo) {
      const cost = Math.max(1, (t.segs / 32) ** 2);
      if (spent > 0 && spent + cost > budget) break;
      spent += cost;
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
    // Heights with one extra step all round, so slopes match across chunk edges.
    const wide = segs + 3;
    const hs = new Float32Array(wide * wide);
    let max = -Infinity;
    for (let j = 0; j < wide; j++) {
      for (let i = 0; i < wide; i++) {
        const h = this.field.height(x0 + (i - 1) * step, z0 + (j - 1) * step);
        hs[j * wide + i] = h;
        if (h > max) max = h;
      }
    }
    const at = (i: number, j: number) => hs[(j + 1) * wide + i + 1];
    this.chart(cx, cz, segs, at);
    if (max < -2) return null;

    // Grid plus a skirt ring hanging down from the edges, which hides cracks
    // where a fine chunk meets a coarse one.
    const edge = segs * 4;
    const vcount = row * row + edge;
    const pos = new Float32Array(vcount * 3);
    const nor = new Float32Array(vcount * 3);
    for (let j = 0; j <= segs; j++) {
      for (let i = 0; i <= segs; i++) {
        const k = (j * row + i) * 3;
        pos[k] = x0 + i * step;
        pos[k + 1] = at(i, j);
        pos[k + 2] = z0 + j * step;
        const dx = (at(i - 1, j) - at(i + 1, j)) / (2 * step);
        const dz = (at(i, j - 1) - at(i, j + 1)) / (2 * step);
        const l = Math.hypot(dx, 1, dz);
        nor[k] = dx / l;
        nor[k + 1] = 1 / l;
        nor[k + 2] = dz / l;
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
      const k = (base + r) * 3;
      for (let a = 0; a < 3; a++) {
        pos[k + a] = pos[g * 3 + a];
        nor[k + a] = nor[g * 3 + a];
      }
      pos[k + 1] -= SKIRT;
    });

    const idx: number[] = [];
    for (let j = 0; j < segs; j++) {
      for (let i = 0; i < segs; i++) {
        const a = j * row + i;
        const b = a + 1;
        const c = a + row;
        const d = c + 1;
        // Skip quads fully under the sea: the ocean covers them.
        if (at(i, j) < -3 && at(i + 1, j) < -3 && at(i, j + 1) < -3 && at(i + 1, j + 1) < -3) continue;
        // Alternate the diagonal so the triangles don't line up.
        if ((i + j) & 1) idx.push(a, c, b, b, c, d);
        else idx.push(a, c, d, a, d, b);
      }
    }
    for (let r = 0; r < edge; r++) {
      const g0 = ring[r];
      const g1 = ring[(r + 1) % edge];
      if (pos[g0 * 3 + 1] < -3 && pos[g1 * 3 + 1] < -3) continue;
      const s0 = base + r;
      const s1 = base + ((r + 1) % edge);
      // Both windings: the skirt is seen from outside the chunk only, but cheap.
      idx.push(g0, s0, g1, g1, s0, s1, g0, g1, s0, g1, s1, s0);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, this.mat);
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    return mesh;
  }

  /** Note this chunk's heights around sea level on the chart the ocean reads. */
  private chart(cx: number, cz: number, segs: number, at: (i: number, j: number) => number) {
    const px = this.shore.image.data as Uint8Array;
    const u0 = (((cx * CHART_STEPS) % CHART) + CHART) % CHART;
    const v0 = (((cz * CHART_STEPS) % CHART) + CHART) % CHART;
    const k = segs / CHART_STEPS;
    for (let j = 0; j < CHART_STEPS; j++) {
      for (let i = 0; i < CHART_STEPS; i++) {
        const x = Math.floor(i * k);
        const z = Math.floor(j * k);
        const a = i * k - x;
        const b = j * k - z;
        const h = (at(x, z) * (1 - a) + at(x + 1, z) * a) * (1 - b) + (at(x, z + 1) * (1 - a) + at(x + 1, z + 1) * a) * b;
        px[(v0 + j) * CHART + u0 + i] = Math.min(255, Math.max(0, (h + 40) * 4));
      }
    }
    this.shore.needsUpdate = true;
  }}
