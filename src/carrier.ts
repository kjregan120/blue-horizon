import * as THREE from 'three';
import { helicopterParts, makeShip, type ShipKind } from './escorts';
import { radialTexture } from './fx';
import { plainJetShape } from './jet';
import { along, ball, bar, block, box, bulkhead, plating, post, random, shipPaint, sign, weld, type P2, type Part } from './shipyard';

/**
 * The carrier you land on, what's on its deck, and the ships around it. It's all scenery:
 * the landing itself (ops.ts) only knows a flat strip along z, so the strip stays there and
 * the ship is turned under it, the way an angled deck really lies.
 */

/** Deck height above the waterline, metres. */
export const DECK_Y = 17.5;
/** Arresting wires, measured from the middle of the landing strip toward the stern (+z). */
export const WIRES_Z = 90;
export const CARRIER_HALF_LEN = 150;
/** Half the width a landing may use; nothing stands this close to the strip's middle. */
export const DECK_HALF_W = 20;

const ANGLE = (9 * Math.PI) / 180; // the strip points this far to port of the bow
const AFT = 152;
const FORE = -178;
/** The deck's edges in the ship's own frame: [z, metres out from the middle]. */
const PORT: P2[] = [[FORE, 5], [-177, 9], [-175, 12.5], [-171, 15.5], [-160, 18], [-130, 21], [-82, 25], [-66, 43], [-55, 46], [5, 43], [75, 34], [120, 24], [AFT, 20]];
const STAR: P2[] = [[FORE, 5], [-177, 9], [-175, 12.5], [-171, 15.5], [-160, 18], [-110, 23], [-75, 31], [-60, 38], [110, 37], [142, 31], [AFT, 24]];
/** The strip's middle in the ship's frame. */
const strip = (z: number) => 2 - (AFT - 2 - z) * Math.tan(ANGLE);

const GREY = '#7b8590';
const LIGHT = '#8b959f';
const DARK = '#4d555e';
const GLASS = '#141b23';

// ---------------------------------------------------------------- hull

const LIFTS: { side: 1 | -1; z0: number; z1: number }[] = [{ side: 1, z0: -50, z1: -29 }, { side: 1, z0: 5, z1: 26 }, { side: 1, z0: 84, z1: 105 }, { side: -1, z0: 84, z1: 105 }];

function hull() {
  const parts: Part[] = [];
  const zs: number[] = [];
  for (let z = FORE; z < AFT; z += z < -150 ? 1.5 : z < -110 ? 3 : 6) zs.push(z);
  for (const l of [...PORT, ...STAR]) zs.push(l[0]);
  for (const l of LIFTS) zs.push(l.z0, l.z0 + 0.01, l.z1, l.z1 + 0.01);
  zs.push(AFT);
  const list = [...new Set(zs)].sort((a, b) => a - b);
  const fine = (z: number) => Math.sin(Math.min(1, Math.max(0, (z + 163) / 105)) * Math.PI / 2);
  const rib = (edge: P2[]) => (z: number): P2[] => {
    const w = 20 * fine(z) * (1 - 0.18 * THREE.MathUtils.smoothstep(z, 90, AFT));
    const shell = Math.max(w, 20.5 * Math.sin(Math.min(1, Math.max(0, (z + 178) / 88)) * Math.PI / 2)) * (1 - 0.1 * THREE.MathUtils.smoothstep(z, 90, AFT));
    const e = along(edge, z);
    const stem = ((-160 - z) / 18) * 9.5; // the bow leans out over the water
    const up = (y: number) => Math.max(y, Math.min(stem, 9.5));
    return [[w * 0.85, up(-3)], [w, up(0)], [w + (shell - w) * 0.15, up(1.6)], [Math.min(shell, e), 9.5 + Math.max(0, (-168 - z) / 10) * 4.6], [e, 14.6], [e, DECK_Y - 0.02]];
  };
  for (const side of [1, -1] as const) {
    const r = rib(side > 0 ? STAR : PORT);
    plating(list, r, side).forEach((g, j) => parts.push([g, ['#23262b', '#23262b', GREY, '#6c7681', '#59626c'][j]]));
    // Walkways hung below the deck's edge, with rails, rafts and aerials.
    const edge = (z: number) => along(side > 0 ? STAR : PORT, z);
    for (let z = -150; z < 140; z += 6) {
      if (LIFTS.some((l) => l.side === side && z + 6 > l.z0 && z < l.z1)) continue;
      const a: [number, number, number] = [side * (edge(z) + 0.9), DECK_Y - 1.3, z];
      const b: [number, number, number] = [side * (edge(z + 6) + 0.9), DECK_Y - 1.3, z + 6];
      const turn = Math.atan2(b[0] - a[0], 6);
      parts.push([box(1.8, 0.2, Math.hypot(6, b[0] - a[0]) + 0.1, (a[0] + b[0]) / 2, a[1], z + 3, turn), DARK]);
      for (const up of [0.6, 1.2]) parts.push([bar([a[0] + side * 0.85, a[1] + up, z], [b[0] + side * 0.85, b[1] + up, z + 6], 0.05, 3), LIGHT]);
      parts.push([box(0.1, 1.2, 0.1, a[0] + side * 0.85, a[1] + 0.6, z), LIGHT]);
    }
    for (const z0 of [-130, -20, 40, 118]) for (let k = 0; k < 6; k++) parts.push([bar([side * (edge(z0 + k * 2) + 0.6), DECK_Y - 2.6, z0 + k * 2], [side * (edge(z0 + k * 2) + 0.6), DECK_Y - 2.6, z0 + k * 2 + 1.5], 0.5, 8), '#e4e7e8']);
    for (const z of [-140, -118, -96, 60, 132]) parts.push([bar([side * edge(z), DECK_Y - 1, z], [side * (edge(z) + 9), DECK_Y + 4, z], 0.09, 4), LIGHT]);
  }
  const [l, r] = [rib(PORT)(AFT), rib(STAR)(AFT)];
  parts.push([bulkhead(AFT, l, r, 1), GREY], [bulkhead(FORE, rib(PORT)(FORE), rib(STAR)(FORE), -1), '#59626c']);
  // The open gallery across the stern.
  parts.push([box(28, 4, 0.5, 1, 8.2, AFT + 0.1), '#14171b'], [box(12, 2.4, 0.5, -1, 13.1, AFT + 0.1), '#14171b']);
  for (let x = -12; x <= 14; x += 4.3) parts.push([box(0.5, 4, 0.7, x, 8.2, AFT + 0.2), GREY]);
  // Big doors to the hangar behind the lifts, and the lifts' own edges.
  for (const { side, z0, z1 } of LIFTS) {
    const e = along(side > 0 ? STAR : PORT, (z0 + z1) / 2);
    parts.push([box(1, 6.5, z1 - z0 - 1, side * 21.4, 10.3, (z0 + z1) / 2), '#0f1215']);
    parts.push([box(0.5, 1.5, z1 - z0, side * (e + 0.2), DECK_Y - 0.9, (z0 + z1) / 2), '#d8b93c']);
  }
  // Defence mounts on ledges at three corners.
  for (const [x, z] of [[25, -118], [-27, 116], [-25, -112]]) {
    parts.push([block(6, 2.5, 7, x * 1.06, DECK_Y - 5, z, [1, 1]), DARK], [post(0.9, 0.8, 1.6, x * 1.08, DECK_Y - 2.5, z, 8), LIGHT], [ball(0.95, x * 1.08, DECK_Y - 0.4, z), '#dfe3e5'], [bar([x * 1.08, DECK_Y - 1.6, z], [x * 1.2, DECK_Y - 1.2, z], 0.2, 6), '#22262a']);
  }
  return weld(parts);
}

// ---------------------------------------------------------------- deck

/** The flight deck, painted: `px` pixels to the metre. */
function deckPaint(px: number) {
  const W = 96; // metres, x from -48
  const H = AFT - FORE;
  const c = document.createElement('canvas');
  c.width = Math.round(H * px);
  c.height = Math.round(W * px);
  const g = c.getContext('2d')!;
  // Draw in ship metres: along the picture is z, down it is x.
  g.setTransform(0, px, px, 0, -FORE * px, 48 * px);
  const r = random(23);
  g.fillStyle = '#565b60';
  g.fillRect(-48, FORE, W, H);
  // Patches of old and new grip coating, laid in long lanes.
  for (let i = 0; i < 260; i++) {
    g.fillStyle = r() < 0.5 ? `rgba(38,42,46,${0.05 + r() * 0.12})` : `rgba(140,142,140,${0.04 + r() * 0.08})`;
    g.fillRect(-48 + r() * W, FORE + r() * H, 2 + r() * 9, 6 + r() * 34);
  }
  for (let i = 0; i < 1500; i++) {
    const s = 0.2 + r() * 1.3;
    g.fillStyle = r() < 0.6 ? `rgba(24,26,29,${0.05 + r() * 0.16})` : `rgba(150,120,95,${0.04 + r() * 0.08})`;
    g.beginPath();
    g.ellipse(-48 + r() * W, FORE + r() * H, s * 0.5, s * (1 + r() * 2), 0, 0, 7);
    g.fill();
  }
  g.fillStyle = 'rgba(28,31,35,0.45)';
  for (let z = FORE; z < AFT; z += 15) g.fillRect(-48, z, W, 0.12);
  for (let x = -45; x < 48; x += 7.5) g.fillRect(x, FORE, 0.12, H);
  // Tie-down points.
  g.fillStyle = 'rgba(18,20,23,0.6)';
  for (let x = -44; x < 46; x += 3) for (let z = FORE + 3; z < AFT; z += 3) g.fillRect(x, z, 0.22, 0.22);

  const line = (x0: number, z0: number, x1: number, z1: number, w: number, color: string, dash: number[] = []) => {
    g.strokeStyle = color;
    g.lineWidth = w;
    g.setLineDash(dash);
    g.beginPath();
    g.moveTo(x0, z0);
    g.lineTo(x1, z1);
    g.stroke();
    g.setLineDash([]);
  };
  const WHITE = 'rgba(232,234,230,0.9)';
  const YELLOW = 'rgba(224,188,64,0.9)';
  const RED = 'rgba(190,58,44,0.9)';
  // Edges, lifts.
  for (const [edge, s] of [[PORT, -1], [STAR, 1]] as const) for (let i = 1; i < edge.length; i++) line(s * (edge[i - 1][1] - 0.7), edge[i - 1][0], s * (edge[i][1] - 0.7), edge[i][0], 0.35, WHITE);
  for (const { side, z0, z1 } of LIFTS) {
    const e = along(side > 0 ? STAR : PORT, (z0 + z1) / 2);
    g.strokeStyle = YELLOW;
    g.lineWidth = 0.5;
    g.setLineDash([1.6, 1.6]);
    g.strokeRect(Math.min(side * e, side * (e - 15)), z0, 15, z1 - z0);
    g.setLineDash([]);
    g.fillStyle = 'rgba(20,22,25,0.18)';
    g.fillRect(Math.min(side * e, side * (e - 15)), z0, 15, z1 - z0);
  }
  // Launch tracks: two on the bow, two in the waist, black with grease, a blast shield behind each.
  const track = (x0: number, z0: number, x1: number, z1: number) => {
    line(x0, z0, x1, z1, 2.6, 'rgba(26,28,31,0.35)');
    line(x0, z0, x1, z1, 0.9, 'rgba(178,176,166,0.55)');
    line(x0, z0, x1, z1, 0.22, '#101214');
    const a = Math.atan2(x0 - x1, z0 - z1);
    g.save();
    g.translate(x0 + Math.sin(a) * 13, z0 + Math.cos(a) * 13);
    g.rotate(-a);
    g.fillStyle = 'rgba(40,36,33,0.85)';
    g.fillRect(-5.5, -2.2, 11, 4.4);
    g.strokeStyle = YELLOW;
    g.lineWidth = 0.25;
    g.strokeRect(-5.5, -2.2, 11, 4.4);
    g.restore();
  };
  track(10, -78, 10, -174);
  track(READY.x, -78, READY.x, -174);
  track(-26, 18, -36, -62);
  track(-34, 26, -41, -56);

  // The landing strip, in its own frame.
  g.save();
  g.translate(2, AFT - 2);
  g.rotate(-ANGLE);
  g.translate(0, -(AFT - 2));
  g.fillStyle = 'rgba(34,37,41,0.5)';
  g.fillRect(-14, -66, 28, 216);
  // Rubber: wheels and hooks have been hitting the same spot for years.
  for (let i = 0; i < 420; i++) {
    const x = (r() < 0.5 ? -1 : 1) * (1.4 + r() * 0.5) + (r() + r() - 1) * 3.4;
    const z = 104 - (r() + r()) * 34;
    g.fillStyle = `rgba(12,13,15,${0.1 + r() * 0.2})`;
    g.fillRect(x, z - 26 * r() - 5, 0.3 + r() * 0.25, 6 + r() * 26);
  }
  for (const x of [-20, 20]) line(x, 150, x, -40, 0.45, RED, [3, 2]);
  for (let x = -14; x < 14; x += 4) {
    g.fillStyle = (x / 4) % 2 ? RED : WHITE;
    g.fillRect(x, 146.5, 4, 3);
  }
  g.restore();

  // The number at the bow, to be read by someone landing.
  g.save();
  g.translate(2, -150);
  g.fillStyle = 'rgba(232,234,230,0.82)';
  g.font = '700 21px "Arial Narrow", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('07', 0, 0);
  g.restore();
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 16;
  return map;
}

function deckShape() {
  const zs = [...new Set([...PORT, ...STAR].map((p) => p[0]))].sort((a, b) => a - b);
  const pos: number[] = [];
  for (let i = 1; i < zs.length; i++) {
    const [a, b] = [zs[i - 1], zs[i]];
    const [pa, pb, sa, sb] = [-along(PORT, a), -along(PORT, b), along(STAR, a), along(STAR, b)];
    pos.push(pa, DECK_Y, a, pb, DECK_Y, b, sb, DECK_Y, b, pa, DECK_Y, a, sb, DECK_Y, b, sa, DECK_Y, a);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const uv: number[] = [];
  for (let i = 0; i < pos.length; i += 3) uv.push((pos[i + 2] - FORE) / (AFT - FORE), 1 - (pos[i] + 48) / 96);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

// ---------------------------------------------------------------- the island

const IX = 30.5;
const IZ = 54;

function island() {
  const y = DECK_Y;
  const parts: Part[] = [
    [block(9.5, 9, 36, IX, y, IZ, [0.97, 0.98]), GREY],
    [block(9, 4.2, 30, IX, y + 9, IZ - 1.5, [0.98, 0.98]), LIGHT],
    [block(10.6, 3.8, 21, IX - 0.6, y + 13.2, IZ - 4.5, [0.98, 0.97]), LIGHT],
    [block(9.6, 3.6, 15, IX - 0.3, y + 17, IZ - 5.5, [0.96, 0.96]), LIGHT],
    [block(6.6, 7.5, 9.5, IX + 0.8, y + 13.2, IZ + 10, [0.84, 0.84], 0.4), GREY], // stack
    [box(4.6, 0.7, 6.6, IX + 0.8, y + 21, IZ + 10.4), '#1a1c1f'],
  ];
  // Rows of windows: two bridges, and the flight deck's tower on the inboard corner.
  const glaze = (w: number, d: number, x: number, yy: number, z: number, h: number) => {
    parts.push([box(w + 0.14, h, d + 0.14, x, yy, z), GLASS]);
    for (let k = -d / 2; k <= d / 2 + 0.01; k += 1.5) for (const s of [-1, 1]) parts.push([box(0.14, h + 0.04, 0.18, x + s * (w / 2 + 0.05), yy, z + k), LIGHT]);
    for (let k = -w / 2; k <= w / 2 + 0.01; k += 1.5) for (const s of [-1, 1]) parts.push([box(0.18, h + 0.04, 0.14, x + k, yy, z + s * (d / 2 + 0.05)), LIGHT]);
  };
  glaze(10.5, 20.6, IX - 0.6, y + 15.4, IZ - 4.5, 1.3);
  glaze(9.35, 14.6, IX - 0.3, y + 19, IZ - 5.5, 1.3);
  parts.push([block(4.4, 3.4, 7, IX - 5.6, y + 13.4, IZ + 7, [1, 1]), LIGHT]);
  glaze(4.4, 7, IX - 5.6, y + 15.3, IZ + 7, 1.4);
  // Decks sticking out below each row, with rails.
  for (const [w, d, x, yy, z] of [[13, 23.4, IX - 0.6, y + 13.1, IZ - 4.5], [12, 17.4, IX - 0.3, y + 17, IZ - 5.5], [10.6, 16.4, IX - 0.3, y + 20.7, IZ - 5.5]]) {
    parts.push([box(w, 0.25, d, x, yy, z), DARK]);
    for (const s of [-1, 1]) {
      parts.push([box(0.07, 0.07, d, x + (s * w) / 2, yy + 1.1, z), LIGHT], [box(w, 0.07, 0.07, x, yy + 1.1, z + (s * d) / 2), LIGHT]);
      for (let k = -d / 2; k <= d / 2; k += 2.6) parts.push([box(0.07, 1.1, 0.07, x + (s * w) / 2, yy + 0.55, z + k), LIGHT]);
    }
  }
  // Doors, lockers, pipes and lamps low down.
  const r = random(9);
  for (let k = 0; k < 7; k++) parts.push([box(0.2, 2.1, 1, IX - 4.8, y + 1.15, IZ - 15 + k * 4.9), k % 3 ? '#5f6872' : '#8a3a30']);
  for (let k = 0; k < 16; k++) parts.push([box(0.5, 0.6 + r() * 1.4, 0.6 + r() * 1.6, IX - 4.85, y + 3.4 + r() * 4.6, IZ - 16 + r() * 14), r() < 0.5 ? GREY : DARK]);
  for (const z of [-11, -1, 15]) parts.push([bar([IX - 5, y + 0.4, IZ + z], [IX - 4.8, y + 9, IZ + z], 0.11), DARK]);
  // Flat radar faces, domes, and the mast with its yards.
  for (const s of [-1, 1]) parts.push([box(0.3, 3, 3, IX - 0.3 + s * 5, y + 22.6, IZ - 9), '#a8b0b7']);
  parts.push([block(5.5, 4, 6, IX, y + 20.6, IZ - 7, [0.8, 0.8]), GREY]);
  for (const [x, yy, z, rad] of [[IX - 3.4, 22.4, IZ - 0.4, 1.3], [IX + 3.2, 22.3, IZ - 0.2, 1.1], [IX + 2.9, 14.9, IZ + 15.4, 1.5], [IX - 3, 11, IZ + 16, 1.2]]) parts.push([post(rad * 0.6, rad * 0.6, 1, x, y + yy - rad - 0.8, z, 8), GREY], [ball(rad, x, y + yy, z, 12), '#e3e6e8']);
  const my = y + 24;
  for (const [x, z] of [[-1.7, -1.5], [1.7, -1.5], [-1.7, 1.5], [1.7, 1.5]]) parts.push([bar([IX + x, my, IZ - 6 + z], [IX + x * 0.25, my + 17, IZ - 6 + z * 0.25], 0.2), GREY]);
  for (let k = 0; k < 5; k++) {
    const [a, b] = [1.7 - k * 0.27, 1.7 - (k + 1) * 0.27];
    for (const s of [-1, 1]) parts.push([bar([IX - s * a, my + k * 3.2, IZ - 7.4 + k * 0.2], [IX + s * b, my + (k + 1) * 3.2, IZ - 7.2 + k * 0.2], 0.09), GREY], [bar([IX + s * a, my + k * 3.2, IZ - 7.3], [IX + s * b, my + (k + 1) * 3.2, IZ - 4.8], 0.09), GREY]);
  }
  for (const [yy, w] of [[7, 13], [11.5, 9.5], [15, 5]]) {
    parts.push([box(w, 0.3, 0.6, IX, my + yy, IZ - 6), GREY], [box(3, 0.2, 3, IX, my + yy - 0.3, IZ - 6), DARK]);
    for (const s of [-1, 1]) parts.push([bar([IX + (s * w) / 2, my + yy, IZ - 6], [IX + (s * w) / 2, my + yy + 2.4, IZ - 6], 0.06, 3), DARK], [box(0.5, 0.8, 0.5, IX + s * w * 0.3, my + yy + 0.5, IZ - 6), '#d6dadd']);
  }
  parts.push([post(0.22, 0.08, 9, IX, my + 17, IZ - 6, 6), LIGHT], [ball(0.7, IX, my + 17.6, IZ - 6, 8), '#e3e6e8']);
  // A flag, streaming aft.
  parts.push([bar([IX, my + 13, IZ - 5], [IX, my + 15.5, IZ + 1], 0.07), LIGHT]);
  return weld(parts);
}

// ---------------------------------------------------------------- things that work on deck

const TRACTOR: Part[] = [[box(2.1, 0.8, 4, 0, 0.75, 0), '#d9ab2c'], [box(1.7, 0.6, 1.3, 0, 1.4, 1.1), '#c4992a'], [box(0.7, 0.8, 0.7, -0.4, 1.4, -0.1), '#22262a']];
for (const x of [-0.95, 0.95]) for (const z of [-1.3, 1.3]) TRACTOR.push([new THREE.CylinderGeometry(0.42, 0.42, 0.35, 10).rotateZ(Math.PI / 2).translate(x, 0.42, z), '#17191c']);

const SAILOR: Part[] = [
  [post(0.09, 0.12, 0.88, -0.12, 0, 0.03, 6), '#2c3442'], [post(0.09, 0.12, 0.88, 0.14, 0, -0.08, 6), '#2c3442'],
  [post(0.19, 0.25, 0.62, 0, 0.86, 0, 8), '#ffffff'], [post(0.25, 0.1, 0.12, 0, 1.48, 0, 8), '#ffffff'],
  [bar([-0.27, 1.45, 0], [-0.38, 0.9, -0.12], 0.07, 5), '#ffffff'], [bar([0.27, 1.45, 0], [0.42, 1.02, -0.22], 0.07, 5), '#ffffff'],
  [ball(0.15, 0, 1.7, 0, 8), '#ffffff'], [box(0.2, 0.1, 0.1, 0, 1.7, -0.11), '#15181c'],
];

interface Spot { x: number; z: number; turn: number }
/** Parked jets in the ship's frame, tails over the side where they can; the first ones matter most. */
const PARKED: Spot[] = [
  { x: 27, z: -58, turn: 0.95 }, { x: 28, z: -25, turn: 1.15 }, { x: 28, z: -13.5, turn: 1.15 }, { x: 28, z: -2, turn: 1.15 },
  { x: 18, z: 45, turn: 0.12 }, { x: 18.5, z: 65, turn: 0.12 }, { x: 28.5, z: 116, turn: 0.3 },
  { x: 22, z: -76, turn: 0.8 }, { x: 17, z: -89, turn: 0.75 }, { x: 15, z: -103, turn: 0.75 }, { x: 13, z: -117, turn: 0.75 }, { x: 11, z: -131, turn: 0.75 },
  { x: -16, z: -102, turn: -0.7 }, { x: -15, z: -116, turn: -0.7 }, { x: -13.5, z: -130, turn: -0.7 }, { x: 28.5, z: 94, turn: 0.1 }, { x: 28, z: -40, turn: 1.15 },
];
const READY: Spot = { x: -5.8, z: -84, turn: 0 };
const HELIS: Spot[] = [{ x: 30, z: 14, turn: 0.5 }, { x: 30.5, z: 27, turn: 0.5 }];
const TRACTORS: Spot[] = [{ x: 20.5, z: 53.5, turn: 0.15 }, { x: 14, z: -46, turn: -0.5 }, { x: 24, z: 82, turn: 1.4 }];
const VESTS = ['#e3bb2f', '#d9d9d4', '#3f9a55', '#7a4fa0', '#c2433a', '#4b7fc4', '#7c5a3c'];

const UP = new THREE.Vector3(0, 1, 0);
const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const v = new THREE.Vector3();
const ONE = new THREE.Vector3(1, 1, 1);
const place = (mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, turn: number) => mesh.setMatrixAt(i, m4.compose(v.set(x, y, z), q.setFromAxisAngle(UP, turn), ONE));

/** Foam: a picture of where it lies, and a torn pattern that slides aft through it. */
function foamMaterial(torn: THREE.Texture) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 128, 512);
  g.globalCompositeOperation = 'lighter';
  const r = random(3);
  // The ship covers the first third. Bow waves peel off either side; the churned trail runs on behind.
  for (let i = 0; i < 1500; i++) {
    const t = r();
    const s = r() < 0.5 ? -1 : 1;
    const trail = r() < 0.5;
    const y = trail ? 150 + t * 350 : 8 + t * 420;
    const x = trail ? 64 + (r() + r() - 1) * (15 + t * 9) : 64 + s * (4 + Math.min(1, t * 6) * 13 + t * 38 + (r() - 0.5) * (4 + t * 10));
    const a = (trail ? 0.55 : 0.4) * (1 - t) ** 1.3 + (trail ? 0 : 0.35 * Math.max(0, 1 - t * 7));
    const size = 3 + r() * 7;
    const f = g.createRadialGradient(x, y, 0, x, y, size);
    f.addColorStop(0, `rgba(255,255,255,${a})`);
    f.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = f;
    g.fillRect(x - size, y - size, size * 2, size * 2);
  }
  return new THREE.MeshStandardMaterial({ map: torn, alphaMap: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
}

/** Lacy foam that repeats: bright where two layers of noise run close to each other. */
function tornFoam() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const r = random(17);
  const layer = (n: number) => {
    const v = Array.from({ length: n * n }, r);
    return (x: number, y: number) => {
      const [fx, fy] = [(x / S) * n, (y / S) * n];
      const [ix, iy] = [Math.floor(fx), Math.floor(fy)];
      const s = (k: number) => k * k * (3 - 2 * k);
      const at = (a: number, b: number) => v[((iy + b) % n) * n + ((ix + a) % n)];
      const [kx, ky] = [s(fx - ix), s(fy - iy)];
      return (at(0, 0) * (1 - kx) + at(1, 0) * kx) * (1 - ky) + (at(0, 1) * (1 - kx) + at(1, 1) * kx) * ky;
    };
  };
  const [a, b, d, e] = [layer(7), layer(15), layer(33), layer(70)];
  const img = g.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const n = a(x, y) * 0.45 + b(x, y) * 0.3 + d(x, y) * 0.17 + e(x, y) * 0.08;
    const lace = Math.max(0, 1 - Math.abs(n - 0.5) * 11);
    const patch = THREE.MathUtils.smoothstep(b(y, x) * 0.6 + d(x, y) * 0.4, 0.45, 0.75);
    const k = (y * S + x) * 4;
    img.data[k] = img.data[k + 1] = img.data[k + 2] = 255;
    img.data[k + 3] = 255 * Math.min(1, 0.1 + lace * 0.75 + patch * 0.8);
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 16);
  t.anisotropy = 8;
  return t;
}

/** Where everyone sails, from the carrier: x to starboard, z aft. The way in from astern is kept clear. */
const GROUP: { kind: ShipKind; x: number; z: number; number?: string }[] = [
  { kind: 'cruiser', x: -520, z: -420 },
  { kind: 'supply', x: 430, z: -60 },
  { kind: 'destroyer', x: 640, z: -760 },
  { kind: 'destroyer', x: -760, z: 330, number: '88' },
  { kind: 'destroyer', x: 700, z: 560, number: '103' },
];

export class CarrierGroup extends THREE.Group {
  /** 0 fewer aircraft and plain ships, 1 more, 2 everything. */
  detail = 2;
  /** The squadron's paint, if there is any. */
  paint: THREE.Texture | null = null;
  private built = false;
  private ship = new THREE.Group();
  private ready!: THREE.Mesh;
  private t = 0;
  private torn: THREE.Texture | null = null;
  private jets!: THREE.InstancedMesh;
  private crew!: THREE.InstancedMesh;
  private walkers: { x: number; z: number; turn: number; far: number; speed: number; at: number }[] = [];
  private dish!: THREE.Object3D;
  private heli!: THREE.Group;
  private rotor!: THREE.Object3D;
  private patrol: THREE.Mesh[] = [];
  private small: THREE.Object3D[] = [];

  constructor() {
    super();
    this.visible = false;
  }

  /** Build it the first time it's needed: it's only ever seen at the end of a mission. */
  private build() {
    this.built = true;
    const ship = this.ship;
    // Turn the ship under the strip: the strip's stern end stays put.
    ship.rotation.y = -ANGLE;
    ship.position.set(-(2 * Math.cos(ANGLE) - (AFT - 2) * Math.sin(ANGLE)), 0, AFT - 2 - (2 * Math.sin(ANGLE) + (AFT - 2) * Math.cos(ANGLE)));
    this.add(ship);

    const steel = shipPaint();
    ship.add(new THREE.Mesh(hull(), steel), new THREE.Mesh(island(), steel));
    ship.add(new THREE.Mesh(deckShape(), new THREE.MeshStandardMaterial({ map: deckPaint(this.detail === 2 ? 12 : 6), roughness: 0.92, metalness: 0.05 })));
    for (const [x, turn] of [[IX - 4.95, -Math.PI / 2], [IX + 4.95, Math.PI / 2]]) {
      const n = sign('07', 11, 5.5);
      n.position.set(x, DECK_Y + 6.6, IZ + 6);
      n.rotation.y = turn;
      ship.add(n);
    }
    this.dish = new THREE.Mesh(weld([[box(7, 1.6, 0.4, 0, 0, 0), '#6a737d'], [box(0.5, 1.2, 1.4, 0, -0.8, 0.4), DARK]]), steel);
    this.dish.position.set(IX, DECK_Y + 26.6, IZ + 0.6);
    ship.add(this.dish);

    // Raised blast shield behind the jet that's next to go, and gear for landing.
    const works: Part[] = [];
    for (const x of [-3.8, 0, 3.8]) works.push([new THREE.BoxGeometry(3.6, 4.4, 0.3).rotateX(-0.75).translate(READY.x + x, DECK_Y + 1.6, READY.z + 13), '#6b625a']);
    works.push([box(2.4, 1.3, 1.1, -41.5, DECK_Y - 0.2, 45), DARK], [box(1, 4, 1.4, -41.5, DECK_Y + 1.4, 45), '#22262a']);
    for (const [x, z, c] of [[21.5, 30, '#c2433a'], [21.8, 34.5, '#d9ab2c'], [22, 76, '#5f6872'], [30, 80.5, '#5f6872']] as const) works.push([box(1.6, 1.4, 2.6, x, DECK_Y + 0.7, z), c]);
    ship.add(new THREE.Mesh(weld(works), steel));

    // Wires on the strip itself.
    const wires: Part[] = [];
    for (const dz of [-6, 0, 6, 12]) {
      wires.push([box(28, 0.07, 0.09, 0, DECK_Y + 0.12, WIRES_Z + dz), '#c3c7ca']);
      for (const x of [-14.4, 14.4]) wires.push([box(1.4, 0.3, 1.2, x, DECK_Y + 0.12, WIRES_Z + dz), DARK]);
    }
    this.add(new THREE.Mesh(weld(wires), steel));
    // The strip's own lines are shapes, not paint: you end up standing right on them.
    const lines: Part[] = [];
    const stripe = (w: number, z0: number, z1: number, x: number, color: string) => lines.push([new THREE.PlaneGeometry(w, z1 - z0).rotateX(-Math.PI / 2).translate(x, DECK_Y + 0.02, (z0 + z1) / 2), color]);
    for (const x of [-14, 14]) stripe(0.7, -66, 146, x, '#b9bbb6');
    for (let z = 140; z > -64; z -= 10) stripe(0.6, z - 6, z, 0, '#b8983a');
    this.add(new THREE.Mesh(weld(lines), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })));

    // Aircraft.
    const skin = new THREE.MeshStandardMaterial({ vertexColors: true, map: this.paint, roughness: 0.55, metalness: 0.08, side: THREE.DoubleSide });
    this.jets = new THREE.InstancedMesh(plainJetShape('#2f7fd0', { folded: true, gear: true }), skin, PARKED.length);
    ship.add(this.jets);
    const ready = (this.ready = new THREE.Mesh(plainJetShape('#2f7fd0', { gear: true }), skin));
    ready.position.set(READY.x, DECK_Y + 2.3, READY.z);
    ship.add(ready);
    const clean = plainJetShape('#2f7fd0');
    for (let i = 0; i < 2; i++) {
      const j = new THREE.Mesh(clean, skin);
      this.patrol.push(j);
      this.add(j);
    }
    const parkedHeli = weld(helicopterParts(true));
    for (const p of HELIS) {
      const h = new THREE.Mesh(parkedHeli, steel);
      h.position.set(p.x, DECK_Y, p.z);
      h.rotation.y = p.turn;
      ship.add(h);
    }
    this.heli = new THREE.Group();
    this.heli.add(new THREE.Mesh(weld(helicopterParts(false)), steel));
    const blades: Part[] = [];
    for (let k = 0; k < 4; k++) blades.push([new THREE.BoxGeometry(0.42, 0.07, 7.6).translate(0, 0, 4.1).rotateY((k * Math.PI) / 2), '#2a2e33']);
    this.rotor = new THREE.Mesh(weld(blades), steel);
    this.rotor.position.set(0, 5, 0);
    const blur = new THREE.Mesh(new THREE.CircleGeometry(7.9, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#20242a', transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }));
    this.rotor.add(blur);
    this.heli.add(this.rotor);
    ship.add(this.heli);

    // Tractors and crew: vests by job, some standing by a jet, some walking a beat.
    const tractors = new THREE.InstancedMesh(weld(TRACTOR), steel, TRACTORS.length);
    TRACTORS.forEach((p, i) => place(tractors, i, p.x, DECK_Y, p.z, p.turn));
    ship.add(tractors);
    this.small.push(tractors);
    const r = random(41);
    const people: Spot[] = [
      { x: -14.4, z: -90, turn: -2.2 }, { x: 3.2, z: -91, turn: 2 }, { x: -14, z: -82, turn: -1.6 }, { x: 2.8, z: -80, turn: 1.6 }, // round the launch, clear of the wings
      ...[0, 1, 2, 3].map((k) => ({ x: 24.6 - (k % 2) * 0.9, z: 33 + k * 1.4, turn: 1.4 + r() })), // by the tower
      ...Array.from({ length: 15 }, () => {
        const p = PARKED[Math.floor(r() * PARKED.length)];
        const s = r() < 0.5 ? -1 : 1;
        // Beside the nose, never out over the strip.
        const x = p.x - Math.sin(p.turn) * 5 + s * Math.cos(p.turn) * 2.6;
        const z = p.z - Math.cos(p.turn) * 5 - s * Math.sin(p.turn) * 2.6;
        // ...nor in the way of a launch.
        const clear = z < -70 && x > READY.x - 8 && x < READY.x + 8.6 ? READY.x + 8.6 : x;
        return { x: Math.max(clear, z > -45 ? strip(z) + 23 : -99), z, turn: r() * 6.28 };
      }),
    ];
    this.walkers = [{ x: 22, z: 10, turn: 0, far: 26, speed: 1.4, at: 0 }, { x: 21, z: 40, turn: 0, far: 34, speed: 1.2, at: 20 }, { x: 3, z: -96, turn: 0, far: 40, speed: 1.5, at: 9 }, { x: 24, z: 72, turn: 0, far: 14, speed: 1.1, at: 4 }];
    this.crew = new THREE.InstancedMesh(weld(SAILOR), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), people.length + this.walkers.length);
    for (let i = 0; i < this.crew.count; i++) {
      const p = people[i - this.walkers.length];
      if (p) place(this.crew, i, p.x, DECK_Y, p.z, p.turn);
      this.crew.setColorAt(i, new THREE.Color(VESTS[Math.floor(r() * VESTS.length)]));
    }
    ship.add(this.crew);
    this.small.push(this.crew);
    this.jets.frustumCulled = this.crew.frustumCulled = tractors.frustumCulled = false;

    // Escorts, all on the carrier's own course, each with its foam.
    this.torn = tornFoam();
    const foam = foamMaterial(this.torn);
    const wash = (len: number, beam: number, x: number, z: number) => {
      const long = len * 2.6;
      const f = new THREE.Mesh(new THREE.PlaneGeometry(beam * 9, long).rotateX(-Math.PI / 2), foam);
      f.position.set(x, 0.35, z - len / 2 + long / 2 - 2);
      f.renderOrder = 1;
      ship.add(f);
    };
    wash(315, 19, 0, 0);
    const made = new Map<string, THREE.Group>();
    for (const { kind, x, z, number } of GROUP) {
      const e = makeShip(kind, number);
      const twin = made.get(kind);
      if (twin) e.children.forEach((c, i) => { // sisters share one shape
        if (i < 2) {
          (c as THREE.Mesh).geometry.dispose();
          (c as THREE.Mesh).geometry = (twin.children[i] as THREE.Mesh).geometry;
        }
      });
      else made.set(kind, e);
      e.position.set(x, 0, z);
      ship.add(e);
      this.small.push(e.getObjectByName('extras')!);
      wash(e.userData.len, e.userData.beam, x, z);
    }

    this.lamps(ship);
  }

  /** Lights along the strip, round the deck's edge, on the tower and on every ship. */
  private lamps(ship: THREE.Group) {
    const map = radialTexture([[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.8)'], [1, 'rgba(255,255,255,0)']]);
    const lit = (where: THREE.Object3D, size: number, list: [number, number, number, string][]) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(list.flatMap((l) => l.slice(0, 3) as number[]), 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(list.flatMap((l) => new THREE.Color(l[3]).toArray()), 3));
      where.add(new THREE.Points(g, new THREE.PointsMaterial({ size, map, vertexColors: true, sizeAttenuation: true, fog: false, transparent: true, depthWrite: false })));
    };
    const y = DECK_Y + 0.4;
    const guide: [number, number, number, string][] = [];
    for (let z = CARRIER_HALF_LEN; z > -60; z -= 12) guide.push([0, y, z, '#9effb8'], [-14, y, z, '#ffffff'], [14, y, z, '#ffffff']);
    for (let k = 0; k < 6; k++) guide.push([0, DECK_Y - 2 - k * 2, CARRIER_HALF_LEN + 1.5, '#ff6a4a']); // the drop line below the stern
    lit(this, 1.4, guide);
    const few: [number, number, number, string][] = [];
    for (let z = -160; z < 150; z += 22) few.push([-along(PORT, z), DECK_Y, z, '#6fa8ff'], [along(STAR, z), DECK_Y, z, '#6fa8ff']);
    for (const z of [30, 42, 54, 66]) few.push([IX - 5.4, DECK_Y + 9.6, z, '#ffd9a0']);
    for (let k = -4; k <= 4; k++) few.push([-41.5 + k * 0.9, DECK_Y + 2, 46, k ? '#7dffa0' : '#ffb347']);
    few.push([IX, DECK_Y + 50.4, IZ - 6, '#ff5a4a']);
    lit(ship, 1.5, few);
    const far: [number, number, number, string][] = [];
    for (const { kind, x, z } of GROUP) {
      const up = kind === 'supply' ? 38 : 40;
      far.push([x, up, z - 10, '#fff2d0'], [x - 8, 15, z - 12, '#ff5a4a'], [x + 8, 15, z - 12, '#6dff9a'], [x, 12, z + 60, '#ffffff']);
    }
    lit(ship, 4, far);
  }

  /** Build it and hand it to the graphics card early, so the landing doesn't begin with a pause. */
  prepare(renderer: THREE.WebGLRenderer, camera: THREE.Camera, scene: THREE.Scene) {
    if (this.built) return;
    this.build();
    this.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m?.map) renderer.initTexture(m.map);
      if (m?.alphaMap) renderer.initTexture(m.alphaMap);
    });
    void renderer.compileAsync(this, camera, scene);
  }

  /** `launching`: the jet on the catapult is the player's, and nobody is parked beside its run. */
  show(launching = false) {
    if (!this.built) this.build();
    this.visible = true;
    this.ready.visible = !launching;
    PARKED.forEach((p, i) => place(this.jets, i, p.x, DECK_Y + (launching && p.z < -95 && p.x < 0 ? -500 : 2.3), p.z, p.turn));
    this.jets.instanceMatrix.needsUpdate = true;
    const d = this.detail;
    this.jets.count = [7, 13, PARKED.length][d];
    for (const s of this.small) s.visible = d > 0;
  }

  /** Put the ship under a jet at (x, z) that's about to be launched toward -z. */
  sail(x: number, z: number) {
    this.show(true);
    this.rotation.set(0, ANGLE, 0);
    this.position.copy(this.ship.position).applyAxisAngle(UP, ANGLE).negate();
    this.position.x += x - READY.x;
    this.position.z += z - READY.z;
    this.updateMatrixWorld(true);
  }

  /** Would this point be inside one of the ships? */
  touches(p: THREE.Vector3) {
    if (!this.visible || p.y > 70) return false;
    const at = this.ship.worldToLocal(v.copy(p));
    if (at.z > FORE && at.z < AFT && at.x > -along(PORT, at.z) && at.x < along(STAR, at.z) && at.y < DECK_Y + 2) return true;
    if (Math.abs(at.x - IX) < 7 && Math.abs(at.z - IZ) < 20 && at.y < DECK_Y + 24) return true;
    return this.ship.children.some((e) => e.userData.len && Math.abs(at.x - e.position.x) < e.userData.beam && Math.abs(at.z - e.position.z) < e.userData.len / 2 && at.y < 22);
  }

  update(dt: number) {
    if (!this.visible) return;
    this.t += dt;
    const t = this.t;
    this.torn!.offset.y = (this.torn!.offset.y + dt * 0.1) % 1;
    this.dish.rotation.y = t * 1.6;
    this.rotor.rotation.y = t * 34;
    // The rescue helicopter keeps station off the starboard side.
    this.heli.position.set(185 + Math.sin(t * 0.31) * 5, 46 + Math.sin(t * 0.7) * 1.5, 40 + Math.sin(t * 0.23) * 8);
    this.heli.rotation.set(-0.06, 0.05 + Math.sin(t * 0.4) * 0.06, Math.sin(t * 0.5) * 0.04);
    this.patrol.forEach((j, i) => {
      const a = t * 0.13 + i * 0.09;
      j.position.set(Math.cos(a) * 950, 420 + i * 12, -500 + Math.sin(a) * 950);
      j.rotation.set(0, -a + Math.PI, 0.5, 'YXZ');
    });
    if (this.detail < 1) return;
    this.walkers.forEach((w, i) => {
      const lap = (w.at + t * w.speed) % (w.far * 2);
      const back = lap > w.far;
      place(this.crew, i, w.x, DECK_Y + Math.abs(Math.sin(t * 5 + i)) * 0.05, w.z + (back ? w.far * 2 - lap : lap), back ? 0 : Math.PI);
    });
    this.crew.instanceMatrix.needsUpdate = true;
  }
}
