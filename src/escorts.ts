import * as THREE from 'three';
import { ball, bar, block, box, bulkhead, faces, plating, post, random, shipPaint, sign, weld, type P2, type Part } from './shipyard';

export type ShipKind = 'cruiser' | 'destroyer' | 'supply';

const GREY = '#7d8792';
const LIGHT = '#8d97a1';
const DARK = '#565f69';
const DECK = '#4b525a';
const GLASS = '#151c24';
const BOOT = '#23262b';

interface Lines { len: number; beam: number; bow: number; mid: number; number: string }
const LINES: Record<ShipKind, Lines> = {
  cruiser: { len: 173, beam: 8.6, bow: 12, mid: 7.6, number: '64' },
  destroyer: { len: 154, beam: 9.6, bow: 11.5, mid: 7, number: '91' },
  supply: { len: 230, beam: 16, bow: 15, mid: 10, number: '6' },
};

/** A strip of windows round the front and sides of a block, `w` wide and `d` deep, centred on z. */
function windows(parts: Part[], w: number, d: number, x: number, y: number, z: number, h = 1) {
  parts.push([box(w + 0.16, h, d + 0.16, x, y, z), GLASS]);
  for (let k = -w / 2; k <= w / 2 + 0.01; k += w / Math.max(3, Math.round(w / 1.5))) parts.push([box(0.16, h + 0.05, 0.12, x + k, y, z - d / 2 - 0.1), LIGHT]);
}

function gun(parts: Part[], y: number, z: number, aft = false) {
  const s = aft ? 1 : -1;
  parts.push([post(2.1, 2.1, 0.5, 0, y, z, 12), DARK], [block(3.4, 2.4, 4.6, 0, y + 0.5, z, [0.62, 0.6], -s * 0.4), LIGHT]);
  parts.push([bar([0, y + 1.8, z + s * 1.6], [0, y + 2.7, z + s * 8], 0.17, 6), DARK]);
}

/** Flat hatches of a launcher let into the deck. */
function cells(parts: Part[], y: number, z: number, across: number, down: number) {
  parts.push([box(across * 1.15 + 0.7, 0.3, down * 1.3 + 0.7, 0, y + 0.15, z), DARK]);
  for (let i = 0; i < across; i++) for (let k = 0; k < down; k++) parts.push([box(0.9, 0.12, 1.05, (i - (across - 1) / 2) * 1.15, y + 0.34, z + (k - (down - 1) / 2) * 1.3), GREY]);
}

function mast(parts: Part[], y: number, z: number, h: number) {
  parts.push([bar([-1.6, y, z + 1.4], [0, y + h, z + 1.8], 0.22), GREY], [bar([1.6, y, z + 1.4], [0, y + h, z + 1.8], 0.22), GREY], [bar([0, y, z - 1.6], [0, y + h * 1.25, z + 1.6], 0.26), GREY]);
  for (const [k, w] of [[0.45, 9], [0.68, 7], [0.9, 4.5]]) parts.push([box(w, 0.24, 0.5, 0, y + h * k, z + 1.2), GREY]);
  parts.push([box(3.6, 1, 0.5, 0, y + h * 0.56, z - 0.4), DARK], [ball(0.9, 0, y + h * 1.27, z + 1.6, 8), '#d6dadd']);
  for (const x of [-3, 3]) parts.push([bar([x, y + h * 0.68, z + 1.2], [x * 1.05, y + h * 1.02, z + 1.2], 0.06), DARK]);
}

function funnel(parts: Part[], y: number, z: number, h: number) {
  parts.push([block(6.4, h, 8, 0, y, z, [0.72, 0.78], 0.5), GREY], [box(4, 0.8, 5.4, 0, y + h + 0.3, z + 0.5), '#1f2226']);
  for (const [x, dz] of [[-0.9, -1], [0.9, -1], [-0.9, 1.6], [0.9, 1.6]]) parts.push([post(0.6, 0.6, 1.3, x, y + h + 0.4, z + dz, 8), '#17191c']);
}

/** The eight-sided radar faces that look out from the corners of the bridge block. */
function panel(parts: Part[], x: number, y: number, z: number, out: number) {
  const g = new THREE.CylinderGeometry(1.9, 1.9, 0.24, 8);
  g.rotateY(Math.PI / 8).rotateX(Math.PI / 2 - 0.12).rotateY(out).translate(x, y, z);
  parts.push([g, '#a4adb5']);
}

/** Railings, winches and boxes: only drawn on better picture settings. */
function railing(parts: Part[], edge: (z: number) => number, y: (z: number) => number, z0: number, z1: number) {
  for (const s of [-1, 1]) {
    for (let z = z0; z < z1; z += 5) {
      const a: [number, number, number] = [s * (edge(z) - 0.25), y(z) + 1.05, z];
      const b: [number, number, number] = [s * (edge(z + 5) - 0.25), y(z + 5) + 1.05, z + 5];
      parts.push([bar(a, b, 0.045, 3), LIGHT], [box(0.09, 1.05, 0.09, a[0], a[1] - 0.52, z), LIGHT]);
    }
  }
}

/** A hull with a raked, flared bow; its upper deck; and what stands on it. `extras` can be left out. */
export function makeShip(kind: ShipKind, number = LINES[kind].number) {
  const L = LINES[kind];
  const h = L.len / 2;
  const t = (z: number) => (z + h) / L.len; // 0 at the bow, 1 at the stern
  const ease = (k: number) => Math.sin(Math.min(1, Math.max(0, k)) * Math.PI / 2);
  const stern = (z: number) => 1 - 0.14 * THREE.MathUtils.smoothstep(t(z), 0.72, 1);
  const top = (z: number) => THREE.MathUtils.lerp(L.bow, L.mid, THREE.MathUtils.smoothstep(t(z), 0, 0.42));
  const edge = (z: number) => Math.max(0.12, L.beam * ease(t(z) / 0.27) ** 0.85 * stern(z));
  const water = (z: number) => L.beam * 0.94 * ease((t(z) - 0.05) / 0.42) * stern(z);
  const rib = (z: number): P2[] => {
    const w = water(z);
    const e = edge(z);
    const y = top(z);
    const stem = (1 - t(z) / 0.05) * y * 0.9; // the bow leans out over the water
    const up = (h: number) => Math.max(h, stem);
    return [[w * 0.8, up(-3)], [w, up(0)], [w + (e - w) * 0.1, up(1.1)], [w + (e - w) * 0.5, up(y * 0.62)], [e, y]];
  };
  const zs = Array.from({ length: 45 }, (_, i) => -h + L.len * (i / 44) ** 1.6);
  const parts: Part[] = [];
  for (const s of [1, -1] as const) plating(zs, rib, s).forEach((g, j) => parts.push([g, j < 2 ? BOOT : GREY]));
  parts.push([bulkhead(h, rib(h), rib(h), 1), GREY]);
  const deck: number[] = [];
  for (let i = 0; i < zs.length - 1; i++) {
    const [a, b] = [zs[i], zs[i + 1]];
    deck.push(-edge(a), top(a), a, -edge(b), top(b), b, edge(b), top(b), b, -edge(a), top(a), a, edge(b), top(b), b, edge(a), top(a), a);
  }
  parts.push([faces(deck), DECK]);

  const extras: Part[] = [];
  railing(extras, edge, top, -h + 6, h - 6);
  const y = L.mid;
  const group = new THREE.Group();
  const pad = (z: number, r: number) => {
    // Landing spot aft: a painted circle and lines.
    parts.push([new THREE.RingGeometry(r - 0.35, r, 28).rotateX(-Math.PI / 2).translate(0, y + 0.08, z), '#e6e9ea'], [box(0.4, 0.06, r * 2.6, 0, y + 0.06, z), '#e6e9ea'], [box(r * 1.5, 0.06, 0.4, 0, y + 0.06, z), '#e6e9ea']);
  };

  if (kind === 'supply') {
    // Fuel and stores: a house at each end, and masts in between that pass hoses across.
    parts.push([block(26, 6, 16, 0, y, -66, [0.94, 0.9]), LIGHT], [block(23, 5, 11, 0, y + 6, -65, [0.94, 0.9]), LIGHT]);
    windows(parts, 21, 9.6, 0, y + 9.4, -65);
    parts.push([block(29, 9, 38, 0, y, 62, [0.96, 0.96]), LIGHT], [block(22, 6, 18, 0, y + 9, 56, [0.92, 0.9]), LIGHT], [block(9, 8, 9, 0, y + 15, 60, [0.8, 0.8]), GREY], [box(6, 1, 6, 0, y + 23.4, 60), '#1f2226']);
    windows(parts, 20, 16, 0, y + 13.2, 56);
    for (const z of [-42, -18, 6, 30]) {
      for (const x of [-9, 9]) {
        parts.push([post(0.9, 0.6, 22, x, y, z, 8), GREY], [bar([x, y + 21, z], [x * 1.75, y + 13, z], 0.3), GREY]);
        extras.push([bar([x, y + 20, z], [x * 1.5, y + 3, z + 3], 0.16), '#1c1f23'], [bar([x, y + 16, z], [x * 1.45, y + 2, z - 3], 0.16), '#1c1f23'], [box(3, 3, 4, x * 1.2, y + 1.5, z + 6), '#6d7680']);
      }
      parts.push([box(19, 1.1, 1.1, 0, y + 21, z), GREY]);
    }
    const r = random(5);
    for (let i = 0; i < 26; i++) extras.push([box(2.5, 2.6, 6, (Math.floor(r() * 5) - 2) * 3.1, y + 1.3, -34 + Math.floor(r() * 9) * 6.6), ['#8a4a35', '#3d5a70', '#75807a', '#a08a4a'][Math.floor(r() * 4)]]);
    mast(parts, y + 15, 50, 12);
    pad(98, 7);
  } else {
    const long = kind === 'cruiser';
    gun(parts, top(-h * 0.62), -h * 0.62);
    cells(parts, top(-h * 0.44) + 0.1, -h * 0.44, 8, 6);
    // Bridge block with sloped sides, radar faces at its corners.
    const bz = -h * 0.2;
    parts.push([block(L.beam * 1.86, 7, 27, 0, y - 0.4, bz + 3, [0.9, 0.95]), GREY], [block(L.beam * 1.55, 7.6, 17, 0, y + 6.4, bz, [0.78, 0.78]), LIGHT]);
    if (long) parts.push([block(L.beam * 1.4, 6, 11, 0, y + 14, bz + 1, [0.86, 0.86]), LIGHT]);
    const wy = y + (long ? 17.6 : 12.6);
    windows(parts, long ? 11 : 12.2, long ? 10 : 14.1, 0, wy, bz + (long ? 1 : 0), 1.1);
    for (const s of [-1, 1]) {
      panel(parts, s * L.beam * 0.63, y + 9.6, bz - 6.6, s * -0.62 + Math.PI);
      panel(parts, s * L.beam * 0.66, y + 9.6, bz + 6.8, s * 0.62);
      extras.push([box(3.4, 0.3, 3, s * L.beam * 0.86, y + 7, bz - 3), DARK], [ball(0.8, s * 3.6, wy + 2.6, bz + 1, 8), '#d6dadd']);
    }
    mast(parts, y + (long ? 20 : 14), bz + 2, long ? 13 : 16);
    // Two stacks, boats between them, and the after house with its hangar.
    funnel(parts, y + 5, h * 0.09, 8);
    parts.push([block(L.beam * 1.5, 5.4, 46, 0, y - 0.3, h * 0.2, [0.92, 0.98]), GREY]);
    funnel(parts, y + 5, h * 0.33, 7);
    parts.push([block(L.beam * 1.7, 7.4, 19, 0, y - 0.3, h * 0.52, [0.9, 0.95]), LIGHT], [box(5, 5, 0.3, -3.9, y + 2.7, h * 0.52 + 9.4), '#2a2f35'], [box(5, 5, 0.3, 3.9, y + 2.7, h * 0.52 + 9.4), '#2a2f35']);
    parts.push([post(1, 0.8, 1.6, 0, y + 7, h * 0.52 - 5, 10), LIGHT], [ball(1.05, 0, y + 9.4, h * 0.52 - 5, 10), '#d6dadd']);
    parts.push([post(1, 0.8, 1.6, 0, y + 6.5, bz - 9.5, 10), LIGHT], [ball(0.95, 0, y + 8.8, bz - 9.5, 10), '#d6dadd']);
    for (const s of [-1, 1]) {
      extras.push([bar([s * (L.beam - 1.7), y + 6.3, h * 0.2 - 3], [s * (L.beam - 1.7), y + 6.3, h * 0.2 + 4], 0.9, 8), '#c96a3a'], [bar([s * (L.beam - 2.6), y + 5, h * 0.2 + 7], [s * (L.beam - 1), y + 7, h * 0.2 + 13], 0.32, 6), DARK]);
      for (let k = 0; k < 6; k++) extras.push([bar([s * (L.beam - 0.7), y + 1, h * 0.36 + k * 1.7], [s * (L.beam - 0.7), y + 1, h * 0.36 + k * 1.7 + 1.3], 0.42, 8), '#dfe2e4']);
    }
    pad(h * 0.77, 5.5);
    if (long) gun(parts, y, h * 0.94, true);
  }
  // Anchors, flag and whip aerials.
  for (const s of [-1, 1]) extras.push([box(0.5, 2, 1.5, s * (edge(-h * 0.88) * 0.86 + 0.1), top(-h) * 0.7, -h * 0.88), '#22262a'], [bar([s * (edge(h * 0.6) - 0.6), y, h * 0.6], [s * (edge(h * 0.6) + 1.6), y + 10, h * 0.6], 0.06, 3), DARK]);
  extras.push([bar([0, y, h - 1], [0, y + 6, h + 0.4], 0.07), LIGHT], [box(0.06, 1.3, 2.4, 0, y + 5.2, h + 1.3), '#3f7fc0']);

  group.add(new THREE.Mesh(weld(parts), shipPaint()));
  const more = new THREE.Mesh(weld(extras), shipPaint());
  more.name = 'extras';
  group.add(more);
  for (const s of [-1, 1]) {
    const n = sign(number, 9, 5);
    const z = -h * 0.76;
    const slope = Math.atan2(edge(z - 4) - edge(z + 4), 8);
    n.position.set(s * (water(z) + (edge(z) - water(z)) * 0.72 + 0.35), top(z) * 0.72, z);
    n.rotation.set(0, s * (Math.PI / 2 + slope * -1), 0);
    // Lean with the flare of the bow.
    n.rotateX((edge(z) - water(z)) / top(z) * 0.55);
    group.add(n);
  }
  group.userData = { len: L.len, beam: L.beam };
  return group;
}

/** A naval helicopter. `parked`: blades folded back; otherwise the rotor is a child named 'rotor'. */
export function helicopterParts(parked: boolean): Part[] {
  const body = '#8a949e';
  const parts: Part[] = [];
  const egg = new THREE.SphereGeometry(1, 14, 10);
  egg.scale(1.15, 1.25, 4.2);
  parts.push([egg.translate(0, 2.1, -1), body]);
  const glass = new THREE.SphereGeometry(1, 12, 8);
  glass.scale(1.0, 0.85, 1.9);
  parts.push([glass.translate(0, 2.45, -3.45), GLASS]);
  parts.push([box(2.1, 1.7, 5, 0, 2, 0), body], [block(1.7, 1.1, 4.2, 0, 3.1, 0, [0.7, 0.75]), '#77818b']);
  parts.push([bar([0, 2.5, 2.4], [0, 3, 9.4], 0.42, 8), body], [block(0.3, 3, 1.5, 0, 2.8, 9.6, [0.7, 0.6], 0.9), body], [box(3.4, 0.14, 1, 0, 3, 9.2), body]);
  parts.push([box(0.08, 2.8, 0.22, 0.4, 5.2, 10.4), '#2a2e33'], [box(0.08, 0.22, 2.8, 0.4, 5.2, 10.4), '#2a2e33']);
  for (const s of [-1, 1]) parts.push([box(0.06, 0.9, 1.4, s * 1.14, 2.5, -0.6), GLASS], [bar([s * 1.3, 0.45, -1.8], [s * 0.9, 1.6, -1.6], 0.12), DARK], [post(0.42, 0.42, 0.35, s * 1.35, 0.25, -1.8, 8), '#17191c']);
  parts.push([post(0.3, 0.3, 0.35, 0, 0.2, 7.2, 8), '#17191c'], [bar([0, 0.4, 7.2], [0, 2.5, 7], 0.1), DARK], [post(0.25, 0.2, 0.9, 0, 4.1, 0, 8), '#2a2e33']);
  if (parked) for (const x of [-0.75, -0.25, 0.25, 0.75]) parts.push([bar([x * 0.4, 4.85, 0], [x * 1.9, 4.5, 8], 0.17, 4), '#2a2e33']);
  return parts;
}
