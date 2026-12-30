import * as THREE from 'three';
import { colorize, mergeNonIndexed } from './player';

/** Parts and plating that every ship and deck vehicle is put together from. Metres; bow at -z. */

export type Part = [THREE.BufferGeometry, THREE.ColorRepresentation];
export type P2 = [number, number];

export function random(seed: number) {
  let s = seed;
  return () => (s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
}

/** A value along a list of [where, value], in order. */
export function along(list: P2[], at: number) {
  for (let i = 1; i < list.length; i++) {
    const [a, va] = list[i - 1];
    const [b, vb] = list[i];
    if ((at >= a && at <= b) || (at <= a && at >= b)) return a === b ? vb : va + ((vb - va) * (at - a)) / (b - a);
  }
  return Math.abs(at - list[0][0]) < Math.abs(at - list[list.length - 1][0]) ? list[0][1] : list[list.length - 1][1];
}

export function box(w: number, h: number, d: number, x: number, y: number, z: number, turn = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (turn) g.rotateY(turn);
  return g.translate(x, y, z);
}

/** A block standing on `y`, narrower at the top: `top` scales it, `lean` slides the top aft. */
export function block(w: number, h: number, d: number, x: number, y: number, z: number, top: P2 = [0.86, 0.9], lean = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * top[0], p.getY(i), p.getZ(i) * top[1] + lean);
  return g.translate(x, y + h / 2, z);
}

/** Standing cylinder or cone on `y`. */
export function post(r0: number, r1: number, h: number, x: number, y: number, z: number, sides = 6) {
  return new THREE.CylinderGeometry(r1, r0, h, sides).translate(x, y + h / 2, z);
}

export function ball(r: number, x: number, y: number, z: number, detail = 10) {
  return new THREE.SphereGeometry(r, detail, Math.max(5, detail * 0.7)).translate(x, y, z);
}

/** A thin bar between two points. */
export function bar(a: [number, number, number], b: [number, number, number], r: number, sides = 4) {
  const from = new THREE.Vector3(...a);
  const to = new THREE.Vector3(...b);
  const g = new THREE.CylinderGeometry(r, r, from.distanceTo(to), sides);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize()));
  return g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
}

/** Triangles straight from points. */
export function faces(pos: number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/**
 * One side of a hull: `rib(z)` gives points from the keel up to the deck edge, `zs` runs from bow to stern.
 * Returns one strip of plating per pair of points, so each can have its own colour.
 */
export function plating(zs: number[], rib: (z: number) => P2[], side: 1 | -1) {
  const ribs = zs.map(rib);
  const strips: THREE.BufferGeometry[] = [];
  for (let j = 0; j < ribs[0].length - 1; j++) {
    const pos: number[] = [];
    for (let i = 0; i < zs.length - 1; i++) {
      const v = (a: number, b: number) => [ribs[a][b][0] * side, ribs[a][b][1], zs[a]];
      const [a, b, c, d] = [v(i, j), v(i + 1, j), v(i + 1, j + 1), v(i, j + 1)];
      if (side > 0) pos.push(...a, ...d, ...b, ...b, ...d, ...c);
      else pos.push(...a, ...b, ...d, ...b, ...c, ...d);
    }
    strips.push(faces(pos));
  }
  return strips;
}

/** A flat wall across the hull where it ends. `toward` 1 faces aft, -1 forward. */
export function bulkhead(z: number, left: P2[], right: P2[], toward: 1 | -1) {
  const pos: number[] = [];
  for (let j = 0; j < left.length - 1; j++) {
    const [a, b, c, d] = [[-left[j][0], left[j][1], z], [right[j][0], right[j][1], z], [right[j + 1][0], right[j + 1][1], z], [-left[j + 1][0], left[j + 1][1], z]];
    if (toward > 0) pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    else pos.push(...a, ...c, ...b, ...a, ...d, ...c);
  }
  return faces(pos);
}

const TILE = 16; // metres the plating pattern covers

/** Merge coloured parts into one flat-shaded shape, with plating laid over whichever way each face looks. */
export function weld(parts: Part[]) {
  const g = mergeNonIndexed(parts.map(([p, c]) => colorize(p, c)));
  g.computeVertexNormals();
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))];
    const flat = y > x && y > z;
    uv[i * 2] = (x >= z && !flat ? p.getZ(i) : p.getX(i)) / TILE;
    uv[i * 2 + 1] = (flat ? p.getZ(i) : p.getY(i)) / TILE;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

let steel: THREE.MeshStandardMaterial | null = null;
/** Painted steel for all ships: welded plates, with rust and salt run down from the seams. */
export function shipPaint() {
  if (steel) return steel;
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const r = random(11);
  g.fillStyle = '#f0f0f0';
  g.fillRect(0, 0, S, S);
  for (let row = 0; row < 8; row++) {
    for (let k = 0; k < 4; k++) {
      const v = 226 + Math.floor(r() * 29);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(k * 128 + (row % 2) * 64, row * 64, 128, 64);
      if (row % 2 && k === 3) g.fillRect(0, row * 64, 64, 64);
      g.fillStyle = 'rgba(60,66,74,0.35)';
      g.fillRect(k * 128 + (row % 2) * 64, row * 64, 1.5, 64);
    }
    g.fillStyle = 'rgba(60,66,74,0.4)';
    g.fillRect(0, row * 64, S, 1.5);
  }
  for (let i = 0; i < 90; i++) {
    const x = r() * S;
    const y = Math.floor(r() * 8) * 64;
    const h = 20 + r() * 110;
    const rust = r() < 0.4;
    const f = g.createLinearGradient(0, y, 0, y + h);
    f.addColorStop(0, rust ? 'rgba(134,84,52,0.34)' : 'rgba(58,64,72,0.26)');
    f.addColorStop(1, rust ? 'rgba(134,84,52,0)' : 'rgba(58,64,72,0)');
    g.fillStyle = f;
    g.fillRect(x, y, 1.5 + r() * 4, h);
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;
  return (steel = new THREE.MeshStandardMaterial({ vertexColors: true, map, roughness: 0.72, metalness: 0.2 }));
}

/** Painted numbers or letters on a flat sheet `w` metres wide, facing +z until it's turned. */
export function sign(text: string, w: number, h: number, color = '#e9ecee') {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.font = '700 118px "Arial Narrow", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = 'rgba(20,24,28,0.85)';
  g.fillText(text, 134, 76, 236);
  g.fillStyle = color;
  g.fillText(text, 128, 70, 236);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 }));
}
