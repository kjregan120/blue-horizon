import * as THREE from 'three';

export const COLS = 4;
export const ROWS = 4;
export const SHAPES = COLS * ROWS;
const BLOBS = 14;

/** Our own random numbers, so clouds never change what the rest of the game rolls. */
export function dice(seed: number) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The families of cloud. `cells` are the pictures each one owns. */
export const FAMILIES = {
  /** Fair-weather heaps, no two alike. */
  heap: { cells: [0, 1, 2, 3, 4], size: [220, 680] },
  /** Tall, leaning towers. */
  tower: { cells: [5, 6, 7], size: [700, 1250] },
  /** Long, low banks. */
  bank: { cells: [8, 9, 10], size: [450, 1050] },
  /** Torn scraps, half see-through. */
  scrap: { cells: [11, 12, 13, 14, 15], size: [140, 460] },
};
export type Family = keyof typeof FAMILIES;
const familyOf = (cell: number) => (Object.keys(FAMILIES) as Family[]).find((k) => FAMILIES[k].cells.includes(cell))!;

/** The rough mass of one cloud, before the wind gets at it, and how it is worn: warp, thickness, softness, base. */
export function rough(cell: number) {
  const r = dice(4000 + cell * 97);
  const kind = familyOf(cell);
  const blobs: THREE.Vector4[] = [];
  const add = (x: number, y: number, z: number, s: number) => blobs.push(new THREE.Vector4(x, y, z, s));
  const peak = (r() - 0.5) * 0.9;
  for (let i = 0; i < BLOBS; i++) {
    const t = r() * 2 - 1;
    const z = (r() - 0.5) * 0.5;
    if (kind === 'heap') {
      const lift = Math.max(0, 1 - Math.abs(t * 0.6 - peak) * 1.5);
      add(t * (0.5 + r() * 0.25), 0.2 + lift * r() * 0.38, z, 0.09 + 0.11 * lift + r() * r() * 0.12);
    } else if (kind === 'tower') {
      const up = i / (BLOBS - 1);
      add(peak * 0.7 * up + (r() - 0.5) * (1.1 - 0.75 * up), 0.18 + up * (0.35 + r() * 0.27), z, 0.1 + r() * 0.1);
    } else if (kind === 'bank') {
      add(((i + r()) / BLOBS) * 1.5 - 0.75, 0.24 + r() * 0.12, z, 0.1 + r() * 0.13);
    } else {
      add(t * 0.55, 0.42 + t * peak * 0.35 + (r() - 0.5) * 0.22, z, 0.08 + r() * 0.13);
    }
  }
  const wear = { heap: [0.16, 1.5, 2.4, 0.9], tower: [0.18, 1.6, 2.6, 0.95], bank: [0.22, 1.35, 1.8, 0.65], scrap: [0.45, 1.1, 1.2, 0] }[kind];
  return { blobs, wear: new THREE.Vector4(...(wear as [number, number, number, number])) };
}

/** How thick a cloud is at a point: x -1..1, y 0..1, z -0.5..0.5. */
export const DENSITY = /* glsl */ `
  uniform sampler3D uNoise; uniform vec4 uBlobs[${BLOBS}]; uniform float uShape; uniform vec4 uWear;
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    return texture(uNoise, (i + f * f * (3.0 - 2.0 * f) + 0.5) / 32.0).r;
  }
  float lump(vec3 p) { return texture(uNoise, p / 5.0).g; }
  float density(vec3 p) {
    // Wind first: bend the whole mass so no round outline survives.
    vec3 o = vec3(uShape * 5.3, uShape * 2.9, uShape * 7.7);
    vec3 bend = vec3(noise(p * 3.1 + o), noise(p * 3.1 + o + 11.0), noise(p * 3.1 + o + 23.0)) - 0.5;
    vec3 q = p + bend * uWear.x;
    float m = 0.0;
    for (int i = 0; i < ${BLOBS}; i++) {
      vec3 d = (q - uBlobs[i].xyz) / (uBlobs[i].w * 1.7);
      float k = max(0.0, 1.0 - dot(d, d));
      m += k * k;
    }
    // Nothing may reach the edge of the picture, or the cloud would end in a straight cut.
    m *= (1.0 - smoothstep(0.62, 0.95, abs(p.x))) * (1.0 - smoothstep(0.72, 0.96, p.y)) * smoothstep(0.03, 0.14, p.y) * (1.0 - smoothstep(0.3, 0.48, abs(p.z)));
    if (m <= 0.01) return 0.0;
    m = m / (0.8 + m) * 1.3;
    // Cauliflower: round heads on round heads. Low down and at the fringes it turns to threads.
    vec3 s = p + bend * 0.12 + o;
    float heads = lump(s * 4.7) * 0.36 + lump(s.zxy * 9.7) * 0.29 + lump(s.yzx * 20.0) * 0.21 + lump(s * 41.0) * 0.14;
    float threads = noise(s * 9.0 + bend * 5.0) * 0.5 + noise(s.yzx * 21.0 + bend * 9.0) * 0.3 + noise(s * 47.0) * 0.2;
    float worn = mix(1.0 - threads, heads * 0.8 + threads * 0.2, uWear.w * smoothstep(0.1, 0.4, p.y));
    worn = smoothstep(0.22, 0.8, worn);
    float base = mix(1.0, smoothstep(0.08, 0.26, q.y + (threads - 0.5) * 0.2), step(0.1, uWear.w));
    float d = m * uWear.y - (1.0 - worn) * 1.1;
    return clamp(d * uWear.z, 0.0, 1.0) * base;
  }`;

/** Red: random. Green: round heads. Repeats in every direction. */
export function cloudNoise() {
  const bytes = new Uint8Array(32 ** 3 * 2);
  const r = dice(5);
  for (let i = 0; i < bytes.length; i += 2) bytes[i] = r() * 255;
  // Second channel: how close the nearest of 5 x 5 x 5 scattered points is, wrapping round.
  const N = 5;
  const pts = Array.from({ length: N ** 3 }, () => [r(), r(), r()]);
  for (let i = 0; i < 32 ** 3; i++) {
    const x = ((i % 32) / 32) * N;
    const y = ((Math.floor(i / 32) % 32) / 32) * N;
    const z = (Math.floor(i / 1024) / 32) * N;
    let best = 9;
    for (let c = Math.floor(z) - 1; c <= z + 1; c++) for (let b = Math.floor(y) - 1; b <= y + 1; b++) for (let a = Math.floor(x) - 1; a <= x + 1; a++) {
      const p = pts[((a + N) % N) + N * ((b + N) % N) + N * N * ((c + N) % N)];
      best = Math.min(best, (a + p[0] - x) ** 2 + (b + p[1] - y) ** 2 + (c + p[2] - z) ** 2);
    }
    bytes[i * 2 + 1] = 255 * Math.max(0, 1 - best * 1.1);
  }
  const noise = new THREE.Data3DTexture(bytes, 32, 32, 32);
  noise.format = THREE.RGFormat;
  noise.minFilter = noise.magFilter = THREE.LinearFilter;
  noise.wrapS = noise.wrapT = noise.wrapR = THREE.RepeatWrapping;
  noise.unpackAlignment = 1;
  noise.needsUpdate = true;
  return noise;
}
