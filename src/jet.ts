import * as THREE from 'three';
import { haze } from './haze';

/**
 * The player's own jet, seen from outside: a made-up single-engine fighter,
 * modelled and painted in code. Metres; the nose points down -z.
 */

const lerp = THREE.MathUtils.lerp;

// ---------------------------------------------------------------- paint sheet

/** The sheet: right half seen from above on top, then the right side, then the left. */
const Z0 = -10.4;
const Z1 = 7.6;
const TOP = 7.2; // metres out from the middle
const Y0 = -1.7;
const Y1 = 3.7;
const SHEET = { top: [0, 0.4], right: [0.4, 0.7], left: [0.7, 1] } as const;
type Side = keyof typeof SHEET;

function spot(side: Side, x: number, y: number, z: number): [number, number] {
  const [a, b] = SHEET[side];
  const k = side === 'top' ? Math.abs(x) / TOP : (Y1 - y) / (Y1 - Y0);
  return [(z - Z0) / (Z1 - Z0), 1 - lerp(a, b, THREE.MathUtils.clamp(k, 0.002, 0.998))];
}

// ---------------------------------------------------------------- shape

/** Triangles with smooth shading, a base colour and a place on the paint sheet. */
class Hull {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private uv: number[] = [];

  /** `chord`: points across each side of a wing. */
  constructor(private chord = 14) {}

  /** A grid of points, shaded smoothly; `flip` turns it inside out. */
  sheet(rows: THREE.Vector3[][], color: THREE.ColorRepresentation, { flip = false, closed = false, side = undefined as Side | 'plain' | undefined } = {}) {
    if (closed) flip = !flip; // rings run anticlockwise seen from behind
    const c = new THREE.Color(color);
    const n = rows.length;
    const m = rows[0].length;
    const wrap = (j: number) => (closed ? (j + m - 1) % (m - 1) : THREE.MathUtils.clamp(j, 0, m - 1));
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const normals = rows.map((row, i) => row.map((_, j) => {
      a.subVectors(rows[Math.min(n - 1, i + 1)][j], rows[Math.max(0, i - 1)][j]);
      b.subVectors(rows[i][wrap(j + 1)], rows[i][wrap(j - 1)]);
      if (a.lengthSq() < 1e-9 || b.lengthSq() < 1e-9) {
        // A point where the rows close up: borrow the next row's.
        const k = i === 0 ? 1 : i === n - 1 ? n - 2 : i;
        a.subVectors(rows[Math.min(n - 1, k + 1)][j], rows[Math.max(0, k - 1)][j]);
        b.subVectors(rows[k][wrap(j + 1)], rows[k][wrap(j - 1)]);
      }
      return new THREE.Vector3().crossVectors(a, b).normalize().multiplyScalar(flip ? -1 : 1);
    }));
    const face = new THREE.Vector3();
    const tri = (...v: [number, number][]) => {
      if (flip) v.reverse();
      face.set(0, 0, 0);
      let mid = 0;
      for (const [i, j] of v) {
        face.add(normals[i][j]);
        mid += rows[i][j].x;
      }
      const from: Side = side && side !== 'plain' ? side : Math.abs(face.x) > Math.abs(face.y) * 1.3 ? (mid >= 0 ? 'right' : 'left') : 'top';
      for (const [i, j] of v) {
        const p = rows[i][j];
        const q = normals[i][j];
        this.pos.push(p.x, p.y, p.z);
        this.nor.push(q.x, q.y, q.z);
        this.col.push(c.r, c.g, c.b);
        if (side === 'plain') this.uv.push(0.999, 0.999);
        else this.uv.push(...spot(from, p.x, p.y, p.z));
      }
    };
    for (let i = 0; i < n - 1; i++) {
      for (let j = 0; j < m - 1; j++) {
        tri([i, j], [i + 1, j], [i + 1, j + 1]);
        tri([i, j], [i + 1, j + 1], [i, j + 1]);
      }
    }
    return this;
  }

  /**
   * A wing or fin between sections: [out, leading edge z, trailing edge z, thickness].
   * `place` puts a point (out, up from its own plane, z) on the jet.
   */
  foil(sections: [number, number, number, number][], place: (out: number, up: number, z: number) => THREE.Vector3, color: THREE.ColorRepresentation, flip: boolean, side?: Side) {
    const N = this.chord;
    const rows = sections.map(([out, le, te, thick]) => {
      const row: THREE.Vector3[] = [];
      // From the trailing edge over the top to the leading edge and back underneath.
      for (let k = 0; k <= N * 2; k++) {
        const over = k <= N;
        const s = over ? 1 - k / N : (k - N) / N;
        const t = s * s; // points crowd toward the leading edge
        const up = thick * 2.6 * (Math.sqrt(t) * 0.62 - t * 0.22 - t * t * 0.4) * (over ? 1 : -0.8);
        row.push(place(out, up, lerp(le, te, t)));
      }
      return row;
    });
    this.sheet(rows, color, { flip, side });
    // Close the tip.
    const tip = rows[rows.length - 1];
    const mid = tip.map((_, k) => tip[k].clone().lerp(tip[tip.length - 1 - k], 0.5));
    return this.sheet([tip, mid], color, { flip, side });
  }

  /** A round body along z: [z, radius] points. */
  tube(x: number, y: number, spine: [number, number][], color: THREE.ColorRepresentation, flip = false, around = 14) {
    const rows = spine.map(([z, r]) => Array.from({ length: around + 1 }, (_, k) => {
      const a = (k / around) * Math.PI * 2;
      return new THREE.Vector3(x + Math.cos(a) * r, y + Math.sin(a) * r, z);
    }));
    return this.sheet(rows, color, { closed: true, flip, side: 'plain' });
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    return g;
  }
}

/** Body stations: z, half width, top, bottom, squareness (2 is an ellipse). */
const BODY: [number, number, number, number, number][] = [
  [-9.7, 0.0, 0.0, 0.0, 2],
  [-9.4, 0.1, 0.09, -0.1, 2],
  [-8.6, 0.31, 0.25, -0.31, 2],
  [-7.4, 0.52, 0.44, -0.52, 2.1],
  [-6.0, 0.69, 0.62, -0.68, 2.2],
  [-4.4, 0.8, 0.78, -0.8, 2.3],
  [-2.6, 0.92, 0.94, -0.9, 2.5],
  [-0.6, 1.08, 1.02, -0.96, 2.7],
  [1.6, 1.14, 0.98, -0.98, 2.7],
  [3.6, 1.08, 0.88, -0.95, 2.5],
  [5.0, 0.98, 0.84, -0.9, 2.2],
  [5.9, 0.88, 0.84, -0.86, 2],
];

/** A smooth line through station values. */
function through(list: number[][], z: number, k: number) {
  let i = 0;
  while (i < list.length - 2 && z > list[i + 1][0]) i++;
  const at = (n: number) => list[THREE.MathUtils.clamp(n, 0, list.length - 1)];
  const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
  const h = p2[0] - p1[0];
  const t = THREE.MathUtils.clamp((z - p1[0]) / h, 0, 1);
  const m1 = p2[0] === p0[0] ? 0 : ((p2[k] - p0[k]) / (p2[0] - p0[0])) * h;
  const m2 = p3[0] === p1[0] ? 0 : ((p3[k] - p1[k]) / (p3[0] - p1[0])) * h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * p1[k] + (t3 - 2 * t2 + t) * m1 + (3 * t2 - 2 * t3) * p2[k] + (t3 - t2) * m2;
}

/** A ring of points round (0, middle), like a squared-off ellipse. */
function ring(z: number, w: number, top: number, bottom: number, n: number, around: number, x = 0) {
  const e = 2 / n;
  return Array.from({ length: around + 1 }, (_, k) => {
    const a = (k / around) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const mid = (top + bottom) / 2;
    return new THREE.Vector3(x + Math.sign(c) * Math.abs(c) ** e * w, mid + Math.sign(s) * Math.abs(s) ** e * ((top - bottom) / 2), z);
  });
}

function shape(paint: { body: string; wing: string; fin: string }) {
  const h = new Hull();
  const span = (a: number, b: number, n: number) => Array.from({ length: n + 1 }, (_, i) => lerp(a, b, i / n));

  // Body, with the spine rising behind the cockpit.
  const zs = [...span(-9.7, -8.6, 7), ...span(-8.6, 5.9, 44).slice(1)];
  h.sheet(zs.map((z) => ring(z, through(BODY, z, 1), through(BODY, z, 2) + 0.42 * Math.exp(-(((z + 1.2) / 2.1) ** 2)) * THREE.MathUtils.smoothstep(z, -4.6, -2.2), through(BODY, z, 3), through(BODY, z, 4), 36)), paint.body, { closed: true });
  // The probe on the nose.
  h.tube(0, 0, [[-11.0, 0.012], [-9.5, 0.03]], '#4b525b', false, 6);

  for (const s of [1, -1]) {
    const flip = s < 0;
    // Air intake: a raked box beside the body that melts into it, dark inside.
    const duct = (z: number, grow: number, rake: number) => {
      const t = THREE.MathUtils.smoothstep(z, -3.2, 3.4);
      const r = ring(z, lerp(0.36, 0.2, t) * grow, lerp(0.42, 0.3, t) * grow + 0.02, -lerp(0.74, 0.5, t) * grow, 4.5, 20, s * lerp(1.2, 0.98, t));
      for (const p of r) p.z += rake * (-p.y * 0.55 + Math.abs(p.x) * 0.25);
      return r;
    };
    h.sheet(span(-3.2, 3.8, 16).map((z, i) => duct(z, 1, i === 0 ? 1 : Math.max(0, 1 - i / 6))), paint.body, { closed: true });
    h.sheet([duct(-3.2, 1, 1), duct(-3.17, 0.9, 1)], '#59616b', { closed: true, flip: true, side: 'plain' });
    h.sheet([duct(-3.17, 0.9, 1), duct(-1.2, 0.8, 0.6), duct(-1.15, 0.01, 0.6)], '#0b0d10', { closed: true, flip: true, side: 'plain' });

    // Wing: a slim strake along the body opening into a cropped triangle.
    const wing = (out: number, up: number, z: number) => new THREE.Vector3(s * out, 0.12 + up - (out - 1) * 0.035, z);
    h.foil([[0.7, -5.1, 4.1, 0.1], [1.05, -4.5, 4.1, 0.2], [1.4, -3.2, 4.1, 0.27], [1.75, -1.75, 4.1, 0.28], [2.3, -1.05, 4.05, 0.26], [4.4, 1.0, 3.95, 0.17], [6.35, 2.6, 3.85, 0.09]], wing, paint.wing, flip, 'top');
    // Tailplanes and the two leaning fins.
    h.foil([[0.75, 4.2, 6.7, 0.15], [1.4, 4.55, 6.85, 0.14], [3.5, 6.25, 7.35, 0.06]], (out, up, z) => new THREE.Vector3(s * out, -0.12 + up - (out - 0.8) * 0.05, z), paint.wing, flip, 'top');
    const lean = 0.42;
    const fin = (out: number, up: number, z: number) => new THREE.Vector3(s * (0.8 + Math.sin(lean) * out - Math.cos(lean) * up), 0.55 + Math.cos(lean) * out + Math.sin(lean) * up, z);
    h.foil([[0, 2.2, 5.5, 0.17], [0.5, 2.75, 5.6, 0.16], [2.3, 4.55, 6.0, 0.08], [2.75, 5.15, 6.05, 0.06]], fin, paint.body, flip, s > 0 ? 'right' : 'left');
    h.foil([[1.72, 3.96, 5.88, 0.106], [2.3, 4.55, 6.01, 0.09]], fin, paint.fin, flip, s > 0 ? 'right' : 'left');

    // Rail and missile on the wingtip, and a small light.
    h.tube(s * 6.42, -0.07, [[2.0, 0.0], [2.12, 0.05], [3.95, 0.05], [4.0, 0.0]], '#6c747e', false, 8);
    h.tube(s * 6.53, -0.09, [[0.75, 0.0], [0.85, 0.05], [1.05, 0.075], [3.9, 0.075], [3.95, 0.0]], '#d9dcdf', false, 10);
    for (const [z, r] of [[1.35, 0.24], [3.6, 0.3]] as const) {
      for (const a of [0.785, 2.356, 3.927, 5.498]) {
        const p = (d: number, zz: number) => new THREE.Vector3(s * 6.53 + Math.cos(a) * d, -0.09 + Math.sin(a) * d, zz);
        for (const f of [true, false]) h.sheet([[p(0.05, z - 0.16), p(0.05, z + 0.2)], [p(r, z + 0.08), p(r, z + 0.2)]], '#c3c8cd', { flip: f, side: 'plain' });
      }
    }
  }
  return h.build();
}

/**
 * The same jet with far fewer triangles, for the ones parked on a deck or passing at a
 * distance. `folded`: outer wings up; `gear`: standing on its wheels, tyres at y = -2.3.
 */
export function plainJetShape(accent: string, { folded = false, gear = false } = {}) {
  const h = new Hull(3);
  const body = '#8b96a2';
  const wingC = '#87929e';
  const zs = [-9.7, -9.2, -8.3, -7, -5.4, -3.8, -2.4, -1, 0.8, 2.8, 4.6, 5.9];
  h.sheet(zs.map((z) => ring(z, through(BODY, z, 1), through(BODY, z, 2) + 0.42 * Math.exp(-(((z + 1.2) / 2.1) ** 2)) * THREE.MathUtils.smoothstep(z, -4.6, -2.2), through(BODY, z, 3), through(BODY, z, 4), 14)), body, { closed: true });
  h.tube(0, 0, [[5.7, 0.88], [6.4, 0.84], [6.95, 0.7], [6.9, 0.62], [6.2, 0.0]], '#57514b', false, 12);
  // Glass, dark and shut.
  h.sheet(Array.from({ length: 8 }, (_, i) => {
    const z = lerp(-6.5, -2, i / 7);
    const up = Math.sin((i / 7) * Math.PI) ** 0.7;
    return Array.from({ length: 8 }, (_, k) => {
      const a = (k / 7) * Math.PI;
      return new THREE.Vector3(Math.cos(a) * 0.52 * Math.max(0.05, up), through(BODY, z, 2) - 0.1 + Math.sin(a) * (0.1 + 0.68 * up), z);
    });
  }), '#1b232c', { flip: true, side: 'plain' });
  const HINGE = 3.9;
  for (const s of [1, -1]) {
    const flip = s < 0;
    const duct = (z: number, grow: number) => {
      const t = THREE.MathUtils.smoothstep(z, -3.2, 3.4);
      return ring(z, lerp(0.36, 0.2, t) * grow, lerp(0.42, 0.3, t) * grow + 0.02, -lerp(0.74, 0.5, t) * grow, 4.5, 8, s * lerp(1.2, 0.98, t));
    };
    h.sheet([duct(-3.2, 1), duct(-1, 1), duct(1.4, 1), duct(3.8, 1)], body, { closed: true });
    h.sheet([duct(-3.15, 0.95), duct(-3.1, 0.01)], '#0b0d10', { closed: true, flip: true, side: 'plain' });
    const inner = (out: number, up: number, z: number) => new THREE.Vector3(s * out, 0.12 + up - (out - 1) * 0.035, z);
    const turn = 1.75; // folded a little past upright
    const outer = (out: number, up: number, z: number) => (folded
      ? new THREE.Vector3(s * (HINGE + Math.cos(turn) * (out - HINGE) - Math.sin(turn) * up), 0.02 + Math.sin(turn) * (out - HINGE) + Math.cos(turn) * up, z)
      : inner(out, up, z));
    h.foil([[0.7, -5.1, 4.1, 0.1], [1.4, -3.2, 4.1, 0.27], [2.3, -1.05, 4.05, 0.26], [HINGE, 0.52, 3.98, 0.19]], inner, wingC, flip, 'top');
    h.foil([[HINGE, 0.52, 3.98, 0.19], [6.35, 2.6, 3.85, 0.09]], outer, wingC, flip, 'top');
    h.foil([[0.75, 4.2, 6.7, 0.15], [3.5, 6.25, 7.35, 0.06]], (out, up, z) => new THREE.Vector3(s * out, -0.12 + up - (out - 0.8) * 0.05, z), wingC, flip, 'top');
    const lean = 0.42;
    const fin = (out: number, up: number, z: number) => new THREE.Vector3(s * (0.8 + Math.sin(lean) * out - Math.cos(lean) * up), 0.55 + Math.cos(lean) * out + Math.sin(lean) * up, z);
    const side = s > 0 ? 'right' : 'left';
    h.foil([[0, 2.2, 5.5, 0.17], [0.5, 2.75, 5.6, 0.16], [2.75, 5.15, 6.05, 0.06]], fin, body, flip, side);
    h.foil([[1.72, 3.96, 5.88, 0.106], [2.3, 4.55, 6.01, 0.09]], fin, accent, flip, side);
  }
  if (gear) wheels(h);
  return h.build();
}

/** Legs and wheels, tyres at y = -2.3. */
function wheels(h: Hull) {
  for (const s of [1, -1]) {
    h.sheet([[[1.05, -0.8], [1.35, -1.9]], [[1.2, -0.8], [1.5, -1.9]]].map((r) => r.map(([x, y]) => new THREE.Vector3(s * x, y, 2.2))), '#d9dcdf', { side: 'plain' });
    h.sheet([[[1.05, -0.8], [1.35, -1.9]], [[1.2, -0.8], [1.5, -1.9]]].map((r) => r.map(([x, y]) => new THREE.Vector3(s * x, y, 2.2))), '#d9dcdf', { side: 'plain', flip: true });
    wheel(h, s * 1.5, -1.9, 2.2, 0.4);
  }
  h.tube(0, -1.95, [[-5.75, 0.05], [-5.65, 0.05]], '#d9dcdf', false, 6);
  const leg = [[-0.07, -0.5], [-0.07, -2]].map(([x, y]) => [new THREE.Vector3(x, y, -5.7), new THREE.Vector3(-x, y, -5.7)]);
  h.sheet(leg, '#d9dcdf', { side: 'plain' });
  h.sheet(leg, '#d9dcdf', { side: 'plain', flip: true });
  wheel(h, 0.14, -2, -5.7, 0.3);
  wheel(h, -0.14, -2, -5.7, 0.3);
}

function wheel(h: Hull, x: number, y: number, z: number, r: number) {
  const disc = (dx: number, rr: number) => Array.from({ length: 11 }, (_, k) => {
    const a = (k / 10) * Math.PI * 2;
    return new THREE.Vector3(x + dx, y + Math.sin(a) * rr, z + Math.cos(a) * rr);
  });
  h.sheet([disc(-0.1, 0.01), disc(-0.1, r), disc(0.1, r), disc(0.1, 0.01)], '#17191c', { closed: true, side: 'plain' });
  h.sheet([disc(-0.1, 0.01), disc(-0.1, r), disc(0.1, r), disc(0.1, 0.01)], '#17191c', { closed: true, side: 'plain', flip: true });
}

/** The hot end: petals outside, dark and glowing inside. */
function nozzle() {
  const h = new Hull();
  const N = 72;
  const ringed = (z: number, r: number, cut: number) => Array.from({ length: N + 1 }, (_, k) => {
    const a = (k / N) * Math.PI * 2;
    const seam = k % 4 === 0 ? 1 - cut : 1;
    return new THREE.Vector3(Math.cos(a) * r * seam, Math.sin(a) * r * seam - 0.01, z + (k % 4 === 0 ? -cut : 0));
  });
  h.sheet([ringed(5.75, 0.87, 0), ringed(5.95, 0.89, 0.02), ringed(6.4, 0.84, 0.03), ringed(6.95, 0.7, 0.04)], '#8a8278', { closed: true, side: 'plain' });
  h.sheet([ringed(6.95, 0.7, 0.04), ringed(6.93, 0.65, 0.03)], '#5b544d', { closed: true, side: 'plain' });
  h.sheet([ringed(6.93, 0.65, 0.03), ringed(6.3, 0.62, 0.02), ringed(5.2, 0.6, 0)], '#2a2522', { closed: true, side: 'plain' });
  return h.build();
}

function glass() {
  // Half width and height of the bubble over the cockpit.
  const G = [[-6.6, 0.02, 0.0], [-6.2, 0.26, 0.17], [-5.5, 0.44, 0.45], [-4.6, 0.53, 0.68], [-3.6, 0.53, 0.68], [-2.7, 0.44, 0.52], [-1.9, 0.22, 0.38]];
  const h = new Hull();
  const rows = Array.from({ length: 25 }, (_, i) => {
    const z = lerp(-6.6, -1.9, i / 24);
    const base = through(BODY, z, 2) - 0.12;
    return Array.from({ length: 19 }, (_, k) => {
      const a = (k / 18) * Math.PI;
      return new THREE.Vector3(Math.cos(a) * Math.max(0.01, through(G, z, 1)), base + Math.sin(a) * (0.12 + Math.max(0, through(G, z, 2))), z);
    });
  });
  h.sheet(rows, '#ffffff', { flip: true, side: 'plain' });
  return h.build();
}

/** What shows through the glass: tub, seat and a pilot; plus the canopy's frame. */
function cockpit() {
  const h = new Hull();
  const ball = (x: number, y: number, z: number, rx: number, ry: number, rz: number, color: string) => {
    const rows = Array.from({ length: 9 }, (_, i) => {
      const b = (i / 8) * Math.PI;
      return Array.from({ length: 13 }, (_, k) => {
        const a = (k / 12) * Math.PI * 2;
        return new THREE.Vector3(x + Math.cos(a) * Math.sin(b) * rx, y + Math.sin(a) * Math.sin(b) * ry, z - Math.cos(b) * rz);
      });
    });
    h.sheet(rows, color, { closed: true, side: 'plain' });
  };
  ball(0, 0.74, -4.4, 0.42, 0.1, 1.5, '#14171b');
  ball(0, 0.95, -3.75, 0.2, 0.34, 0.12, '#24282d'); // seat
  ball(0, 0.88, -4.15, 0.23, 0.2, 0.2, '#4a5340'); // shoulders
  ball(0, 1.17, -4.18, 0.14, 0.155, 0.17, '#dfe3e6'); // helmet
  ball(0, 1.155, -4.24, 0.115, 0.09, 0.14, '#101418'); // visor
  ball(0, 0.83, -5.35, 0.3, 0.14, 0.35, '#1b1f24'); // panel
  return h.build();
}

// ---------------------------------------------------------------- paint

function random(seed: number) {
  let s = seed;
  return () => (s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
}

/** Colour, and height / roughness / metal, for the whole skin. `size` is the sheet's width in pixels. */
function paintwork(size: number) {
  const r = random(5);
  const make = (fill: string) => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d')!;
    g.fillStyle = fill;
    g.fillRect(0, 0, size, size);
    return g;
  };
  const color = make('#ffffff');
  const skin = make('rgb(160,120,40)');
  const both = [color, skin];
  const px = (side: Side, a: number, z: number): [number, number] => {
    const [u, v] = side === 'top' ? spot(side, a, 0, z) : spot(side, 0, a, z);
    return [u * size, (1 - v) * size];
  };
  const m = size / (Z1 - Z0); // pixels in a metre along the jet
  const blob = (g: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, rgb: string, a: number) => {
    g.save();
    g.translate(x, y);
    g.scale(rx, ry);
    const f = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    f.addColorStop(0, `rgba(${rgb},${a})`);
    f.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = f;
    g.fillRect(-1, -1, 2, 2);
    g.restore();
  };

  // Uneven paint: sun-bleached and grimy patches, drawn out along the airflow.
  for (let i = 0; i < 700; i++) {
    const x = r() * size;
    const y = r() * size;
    const w = (0.1 + r() * 0.7) * m;
    blob(color, x, y, w * 2.2, w * 0.5, r() < 0.55 ? '70,78,88' : '255,255,255', 0.07 + r() * 0.07);
    blob(skin, x, y, w * 2, w * 0.6, r() < 0.5 ? '160,165,30' : '160,85,60', 0.22);
  }

  const line = (pts: [number, number][], width = 0.014) => {
    for (const g of both) {
      g.strokeStyle = g === color ? 'rgba(38,44,52,0.62)' : 'rgb(70,190,20)';
      g.lineWidth = Math.max(1, width * m);
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
    }
    // Rivets beside the seam, and a little grime dragged back from it.
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      const len = Math.hypot(x1 - x0, y1 - y0);
      const nx = (-(y1 - y0) / len) * 0.045 * m;
      const ny = ((x1 - x0) / len) * 0.045 * m;
      for (let d = 0.04 * m; d < len; d += 0.085 * m) {
        const x = lerp(x0, x1, d / len) + nx;
        const y = lerp(y0, y1, d / len) + ny;
        color.fillStyle = 'rgba(50,56,64,0.42)';
        color.fillRect(x, y, Math.max(1, 0.012 * m), Math.max(1, 0.012 * m));
        if (r() < 0.12) blob(color, x + 0.2 * m, y, 0.32 * m, 0.03 * m, '45,48,52', 0.24);
      }
    }
  };
  const seam = (side: Side, ...pts: [number, number][]) => line(pts.map(([a, z]) => px(side, a, z)));
  const hatch = (side: Side, a: number, z: number, h: number, w: number) => {
    const [x0, y0] = px(side, a, z);
    const [x1, y1] = px(side, a + (side === 'top' ? h : -h), z + w);
    color.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(60,68,78,0.14)';
    color.fillRect(x0, y0, x1 - x0, y1 - y0);
    line([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]], 0.012);
  };

  // From above: frames across the body, spars and ribs in the wing, flaps and tail.
  for (const z of [-7.6, -6.7, -1.4, 0.2, 1.5, 2.9, 4.3, 5.3]) seam('top', [0, z], [1.05, z]);
  seam('top', [0.42, -1.6], [0.5, 5.5]);
  seam('top', [1.15, -3.4], [1.15, 4.0]);
  seam('top', [1.6, -1.7], [6.3, 2.9]);
  seam('top', [1.3, 0.4], [6.3, 3.12]);
  seam('top', [1.3, 3.05], [6.25, 3.38]);
  for (const x of [2.4, 3.5, 4.5, 5.5]) seam('top', [x, -0.75 + (x - 1.75) * 0.98], [x, 3.06 + (x - 1.3) * 0.066]);
  seam('top', [3.7, 3.21], [3.7, 4.0]);
  seam('top', [1.0, 5.7], [3.3, 6.75]);
  hatch('top', 0.12, 0.45, 0.24, 0.7);
  hatch('top', 0.1, 1.8, 0.28, 0.85);
  hatch('top', 0.6, 2.0, 0.34, 0.6);
  hatch('top', 1.8, 0.9, 0.5, 0.45);
  hatch('top', 2.7, 1.7, 0.4, 0.5);
  hatch('top', 0.1, -7.2, 0.18, 0.4);

  for (const side of ['right', 'left'] as const) {
    for (const z of [-7.6, -6.6, -5.2, -3.6, -1.6, 0.2, 1.7, 3.0, 4.3, 5.3]) seam(side, [1.05, z], [-1.0, z]);
    seam(side, [0.3, -7.6], [0.34, -3.4]);
    seam(side, [-0.36, -7.6], [-0.4, 5.6]);
    hatch(side, 0.2, -7.2, 0.4, 0.5);
    hatch(side, 0.16, -6.3, 0.4, 0.75);
    hatch(side, -0.05, -4.8, 0.28, 0.55);
    hatch(side, -0.1, 0.5, 0.26, 0.8);
    hatch(side, -0.1, 2.1, 0.26, 0.5);
    // Fins: rudder and ribs.
    seam(side, [0.7, 4.75], [2.95, 5.55]);
    seam(side, [1.2, 3.4], [1.2, 5.6]);
    seam(side, [2.1, 4.2], [2.1, 5.8]);
    // Number on the nose, a unit badge on the fin.
    const [nx, ny] = px(side, -0.02, -5.9);
    color.save();
    color.translate(nx, ny);
    color.scale(side === 'right' ? -1 : 1, 1); // each side reads the right way from outside
    color.font = `700 ${0.5 * m}px "Arial Narrow", Arial, sans-serif`;
    color.textAlign = 'center';
    color.textBaseline = 'middle';
    color.fillStyle = 'rgba(40,47,56,0.8)';
    color.fillText('07', 0, 0);
    color.restore();
    const [bx, by] = px(side, 1.62, 4.62);
    color.strokeStyle = 'rgba(40,47,56,0.7)';
    color.lineWidth = 0.05 * m;
    color.beginPath();
    color.arc(bx, by, 0.24 * m, 0, 7);
    color.moveTo(bx - 0.24 * m, by);
    color.lineTo(bx + 0.24 * m, by);
    color.stroke();
  }

  // Nose cone in another material; worn bare edges; heat and soot toward the tail.
  for (const side of ['top', 'right', 'left'] as const) {
    const [a, b] = SHEET[side];
    const y = a * size;
    const h = (b - a) * size;
    const x = px(side, 0, -7.6)[0];
    color.fillStyle = 'rgba(70,78,88,0.55)';
    color.fillRect(0, y, x, h);
    skin.fillStyle = 'rgba(160,165,0,0.8)';
    skin.fillRect(0, y, x, h);
    const fin = side !== 'top';
    const [hx, hy] = px(side, fin ? 0 : 0, 4.6);
    const deep = (fin ? 0.95 : 1.05) * (h / (fin ? Y1 - Y0 : TOP));
    const f = color.createLinearGradient(hx, 0, size, 0);
    f.addColorStop(0, 'rgba(60,52,46,0)');
    f.addColorStop(1, 'rgba(96,82,70,0.6)');
    color.fillStyle = f;
    color.fillRect(hx, fin ? hy - deep * 0.75 : hy, size - hx, fin ? deep * 1.75 : deep);
    const k = skin.createLinearGradient(hx, 0, size, 0);
    k.addColorStop(0, 'rgba(160,90,220,0)');
    k.addColorStop(0.5, 'rgba(160,90,220,0.85)');
    skin.fillStyle = k;
    skin.fillRect(hx, fin ? hy - deep * 0.75 : hy, size - hx, fin ? deep * 1.75 : deep);
  }
  // Paint worn off the wing's leading edge.
  for (let i = 0; i < 260; i++) {
    const x = 1.75 + r() * 4.5;
    const [ex, ey] = px('top', x, -1.62 + (x - 1.75) * 0.945 + r() * r() * 0.22);
    const w = (0.02 + r() * 0.05) * m;
    color.fillStyle = 'rgba(214,218,222,0.5)';
    color.fillRect(ex, ey, w, w * 0.6);
    skin.fillStyle = 'rgba(150,75,235,0.8)';
    skin.fillRect(ex, ey, w, w * 0.6);
  }
  // The very corner of the sheet is left plain, for parts that aren't on it.
  color.fillStyle = '#ffffff';
  color.fillRect(size * 0.99, 0, size * 0.01 + 1, size * 0.01);
  skin.fillStyle = 'rgb(160,105,130)';
  skin.fillRect(size * 0.99, 0, size * 0.01 + 1, size * 0.01);

  const wrap = (g: CanvasRenderingContext2D, srgb: boolean) => {
    const t = new THREE.CanvasTexture(g.canvas);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  return { color: wrap(color, true), skin: wrap(skin, false) };
}

// ---------------------------------------------------------------- the jet

/**
 * What the jet's surfaces reflect: the sky by the same formula the fog uses, and the sea
 * below. Worked out per pixel, so there's no reflection picture to prepare or refresh.
 */
const SURROUNDINGS = /* glsl */ `
  uniform vec3 uSea; uniform float uShine;
  vec3 surroundings(vec3 d, float rough) {
    float sharp = 1.0 - rough;
    vec3 sky = skyTone(vec3(d.x, max(d.y, 0.0), d.z));
    // Broken cloud, so a turning wing has something to catch.
    float cloud = smoothstep(0.35, 0.9, sin(d.x * 9.0 + sin(d.z * 7.0) * 1.3) * sin(d.z * 8.0 + 1.0 + sin(d.x * 5.0)) + 0.35) * smoothstep(0.02, 0.2, d.y) * smoothstep(0.95, 0.4, d.y);
    sky = mix(sky, uHzHorizon * 1.25, cloud * 0.6 * sharp);
    sky += uHzGlow * 6.0 * sharp * pow(max(dot(d, uHzSun), 0.0), mix(8.0, 220.0, sharp * sharp));
    vec3 sea = mix(uSea, uHzHorizon, 0.18 + 0.82 * pow(1.0 - clamp(-d.y, 0.0, 1.0), 6.0));
    // A rough surface blurs the horizon.
    float blur = mix(0.02, 0.9, rough * rough);
    return mix(sea, sky, smoothstep(-blur, blur, d.y));
  }`;

export class HeroJet extends THREE.Group {
  private sea = { value: new THREE.Color() };
  /** Its wheels: only down on deck. */
  readonly gear: THREE.Mesh;
  /** Its paint, for the other jets of the squadron. */
  readonly paint: THREE.Texture;

  constructor(accent: string, size: number) {
    super();
    const art = paintwork(size);
    this.paint = art.color;
    const skin = this.shiny(0.75, {
      vertexColors: true, map: art.color, roughnessMap: art.skin, metalnessMap: art.skin, bumpMap: art.skin,
      roughness: 1, metalness: 1, bumpScale: 1.2,
    });
    const metal = this.shiny(0.9, { vertexColors: true, roughness: 0.38, metalness: 0.9, side: THREE.DoubleSide });
    const inside = this.shiny(0.5, { vertexColors: true, roughness: 0.7, metalness: 0, side: THREE.DoubleSide });
    const canopy = this.shiny(2.4, { vertexColors: true, color: '#3a3320', roughness: 0.03, metalness: 0.75, transparent: true, opacity: 0.5, depthWrite: false });
    const part = (g: THREE.BufferGeometry, m: THREE.Material) => this.add(new THREE.Mesh(g, m));
    part(shape({ body: '#8b96a2', wing: '#87929e', fin: accent }), skin);
    part(nozzle(), metal);
    part(cockpit(), inside);
    const legs = new Hull();
    wheels(legs);
    this.gear = new THREE.Mesh(legs.build(), inside);
    this.gear.visible = false;
    this.add(this.gear);
    part(glass(), canopy);
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.6, 24), new THREE.MeshBasicMaterial({ color: '#ff9a4a', fog: false }));
    glow.position.z = 5.4;
    this.add(glow);
  }

  /** The colour of the sea below, for the jet's belly. */
  over(sea: string) {
    this.sea.value.set(sea);
  }

  private shiny(shine: number, look: THREE.MeshStandardMaterialParameters) {
    const m = new THREE.MeshStandardMaterial(look);
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, haze, { uSea: this.sea, uShine: { value: shine } });
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <fog_pars_fragment>', `#include <fog_pars_fragment>${SURROUNDINGS}`)
        .replace('#include <lights_fragment_maps>', /* glsl */ `#include <lights_fragment_maps>
          vec3 mirrored = inverseTransformDirection(normalize(mix(reflect(-geometryViewDir, normal), normal, material.roughness * material.roughness)), viewMatrix);
          radiance += surroundings(mirrored, material.roughness) * uShine;
          iblIrradiance += PI * surroundings(inverseTransformDirection(normal, viewMatrix), 1.0) * uShine;`);
    };
    m.customProgramCacheKey = () => 'hero-jet';
    return m;
  }
}
