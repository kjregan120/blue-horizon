import * as THREE from 'three';
import { colorize, makeJetGeometry, mergeNonIndexed } from './player';
import { radialTexture } from './fx';

/** Build one flat-shaded mesh from coloured parts. */
function build(parts: [THREE.BufferGeometry, THREE.ColorRepresentation][]) {
  const geo = mergeNonIndexed(parts.map(([g, c]) => colorize(g, c)));
  geo.computeVertexNormals();
  return geo;
}

/** Top-down hull outline (stern at +z, bow at -z) extruded upward from y0 to y1. */
function hull(halfW: number, len: number, bowLen: number, y0: number, y1: number) {
  const s = new THREE.Shape();
  const h = len / 2;
  s.moveTo(-halfW, h);
  s.lineTo(halfW, h);
  s.lineTo(halfW, -h + bowLen);
  s.lineTo(0, -h);
  s.lineTo(-halfW, -h + bowLen);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: y1 - y0, bevelEnabled: false });
  // Shape XY -> world XZ, extrusion -> world +Y.
  g.rotateX(Math.PI / 2);
  g.translate(0, y1, 0);
  return g;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}

// ---------------------------------------------------------------- carrier

/** Deck height above the waterline, metres. */
export const DECK_Y = 17.5;
/** Arresting wires, measured from the carrier's centre toward the stern (+z). */
export const WIRES_Z = 90;
export const CARRIER_HALF_LEN = 150;
export const DECK_HALF_W = 20;

export function makeCarrier() {
  const parts: [THREE.BufferGeometry, THREE.ColorRepresentation][] = [
    [hull(17, 300, 45, 0, 16), '#5f6873'],
    [hull(DECK_HALF_W, 304, 50, 16, DECK_Y), '#3b4046'],
    // Island on the starboard side, with a mast.
    [box(9, 20, 34, 15, DECK_Y + 10, 15), '#77808b'],
    [box(7, 6, 16, 15, DECK_Y + 23, 12), '#69727c'],
    [box(1, 14, 1, 15, DECK_Y + 33, 10), '#4a5058'],
    [box(5, 1, 5, 15, DECK_Y + 34, 10), '#d64a3a'],
  ];
  // Painted centreline and edge lines.
  for (let z = -140; z < 140; z += 16) parts.push([box(0.9, 0.12, 9, 0, DECK_Y + 0.06, z), '#f2f2ea']);
  for (const x of [-DECK_HALF_W + 2, DECK_HALF_W - 2]) parts.push([box(0.5, 0.12, 280, x, DECK_Y + 0.06, -5), '#e8d36a']);
  // Wires and the stern's warning stripes.
  for (const dz of [-6, 0, 6]) parts.push([box(30, 0.2, 0.4, 0, DECK_Y + 0.1, WIRES_Z + dz), '#cfd3d6']);
  for (let x = -18; x < 18; x += 6) parts.push([box(3, 0.14, 3, x + 1.5, DECK_Y + 0.07, CARRIER_HALF_LEN - 2), '#e04a3a']);

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.15, flatShading: true });
  const mesh = new THREE.Mesh(build(parts), mat);

  // Landing lights down the centreline, bright enough to find from far out.
  const lightGeo = new THREE.BufferGeometry();
  const pts: number[] = [];
  for (let z = CARRIER_HALF_LEN; z > -100; z -= 12) pts.push(0, DECK_Y + 0.4, z);
  lightGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const lights = new THREE.Points(lightGeo, new THREE.PointsMaterial({
      color: '#9effb8', size: 1.4, sizeAttenuation: true, fog: false, transparent: true, depthWrite: false,
      map: radialTexture([[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.8)'], [1, 'rgba(255,255,255,0)']]),
    }));
  mesh.add(lights);
  mesh.visible = false;
  return mesh;
}

// ---------------------------------------------------------------- tanker

/** Where the refueling basket hangs, in the tanker's local frame. */
export const DROGUE = new THREE.Vector3(0, -6, 44);

export function makeTanker() {
  const group = new THREE.Group();
  const jetGeo = makeJetGeometry();
  const jet = new THREE.Mesh(
    jetGeo,
    new THREE.MeshStandardMaterial({ vertexColors: true, color: '#efe6d2', roughness: 0.6, metalness: 0.25, flatShading: true }),
  );
  jet.scale.setScalar(2.8);
  group.add(jet);

  const from = new THREE.Vector3(0, -1.2, 17);
  const span = new THREE.Vector3().subVectors(DROGUE, from);
  const hose = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.18, span.length(), 6),
    new THREE.MeshStandardMaterial({ color: '#2a2d31', roughness: 0.7 }),
  );
  hose.position.copy(from).addScaledVector(span, 0.5);
  hose.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), span.clone().normalize());
  group.add(hose);

  const basket = new THREE.Mesh(
    new THREE.ConeGeometry(1.3, 1.8, 12, 1, true),
    new THREE.MeshStandardMaterial({ color: '#ffb347', emissive: '#ff8a1f', emissiveIntensity: 0.6, side: THREE.DoubleSide, roughness: 0.5 }),
  );
  // Open end facing back toward the receiving jet.
  basket.rotateX(-Math.PI / 2);
  basket.position.copy(DROGUE);
  group.add(basket);
  group.visible = false;
  return group;
}

// ---------------------------------------------------------------- mission targets

export function makeDestroyerGeometry() {
  return build([
    [hull(8.5, 150, 34, 0, 8), '#56606b'],
    [hull(8, 146, 34, 8, 8.8), '#3f454c'],
    [box(11, 7, 30, 0, 12, 8), '#6e7884'],
    [box(8, 6, 12, 0, 18, 4), '#7b8591'],
    [box(1, 16, 1, 0, 30, 6), '#3f454c'],
    [box(4, 7, 5, 0, 15.5, 24), '#4a5159'],
    [box(4, 7, 5, 0, 15.5, 33), '#4a5159'],
    // Gun turrets fore and aft.
    [box(5, 3, 6, 0, 10.3, -40), '#6a737e'],
    [box(0.7, 0.7, 9, 0, 11, -46), '#33383e'],
    [box(5, 3, 6, 0, 10.3, 52), '#6a737e'],
    [box(0.7, 0.7, 9, 0, 11, 58), '#33383e'],
    // Missile launchers amidships.
    [box(4, 2.5, 4, -5.5, 10, -16), '#8a5a4a'],
    [box(4, 2.5, 4, 5.5, 10, -16), '#8a5a4a'],
  ]);
}

function tube(back: number, front: number, len: number, x: number, y: number, z: number, sides = 8) {
  const g = new THREE.CylinderGeometry(back, front, len, sides);
  g.rotateX(Math.PI / 2); // +y end (back) goes to +z
  g.translate(x, y, z);
  return g;
}

function drum(top: number, bottom: number, h: number, x: number, y: number, z: number, sides = 10) {
  const g = new THREE.CylinderGeometry(top, bottom, h, sides);
  g.translate(x, y + h / 2, z);
  return g;
}

/** A flat swept wing pair: root chord z0..z1, tip chord z2..z3 at `span`. */
function wings(span: number, z0: number, z1: number, z2: number, z3: number, y: number, thick: number) {
  const s = new THREE.Shape();
  s.moveTo(-span, z2);
  s.lineTo(0, z0);
  s.lineTo(span, z2);
  s.lineTo(span, z3);
  s.lineTo(0, z1);
  s.lineTo(-span, z3);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false });
  g.rotateX(Math.PI / 2);
  g.translate(0, y + thick / 2, 0);
  return g;
}

/** Coastal battery: a concrete fort with three big guns, launchers and a radar. Base at y = 0. */
export function makeBatteryGeometry() {
  const parts: [THREE.BufferGeometry, THREE.ColorRepresentation][] = [
    [drum(62, 74, 22, 0, -16, 0, 8), '#8b8378'],
    [drum(44, 50, 8, 0, 6, 0, 8), '#776f65'],
    [box(26, 12, 20, 0, 19, 4), '#69625a'],
    [box(22, 3, 4, 0, 21, -6.5), '#23272b'],
    [drum(1, 1, 16, 8, 25, 8, 6), '#4a4e52'],
    [box(16, 7, 1.2, 8, 42, 8), '#c24b36'],
  ];
  for (const a of [-0.9, 0, 0.9]) {
    const x = Math.sin(a) * 40;
    const z = -Math.cos(a) * 40;
    parts.push([drum(8, 9, 10, x, 8, z, 8), '#565e57']);
    const gun = new THREE.CylinderGeometry(1.2, 1.5, 28, 6);
    gun.rotateX(-Math.PI / 2 + 0.35);
    gun.translate(0, 19, -14);
    gun.rotateY(-a);
    gun.translate(x, 0, z);
    parts.push([gun, '#2e3338']);
  }
  for (const x of [-30, 30]) parts.push([box(9, 6, 12, x, 17, 24), '#8a5a4a'], [box(7, 2, 10, x, 21, 24), '#d9d4c8']);
  return build(parts);
}

/** Airbase: hangars at the centre, with a runway, tower and fuel tanks. Base at y = 0. */
export function makeAirbaseGeometry() {
  const parts: [THREE.BufferGeometry, THREE.ColorRepresentation][] = [
    [box(52, 12, 760, 75, -5, 0), '#3c4248'],
    [box(120, 12, 190, 0, -5.2, 0), '#4b5157'],
    [drum(5, 6, 26, -12, 0, 78, 8), '#9aa4ad'],
    [drum(10, 7, 8, -12, 26, 78, 8), '#2b4a5c'],
    [drum(11, 11, 1.5, -12, 34, 78, 8), '#c24b36'],
    [drum(1, 1, 14, -45, 0, -78, 6), '#4a4e52'],
    [box(18, 8, 1.5, -45, 18, -78), '#c24b36'],
  ];
  for (let z = -350; z <= 350; z += 50) parts.push([box(2, 0.4, 26, 75, 1.2, z), '#f2f2ea']);
  for (const x of [52, 98]) for (let z = -370; z <= 370; z += 40) parts.push([box(1.6, 1.6, 1.6, x, 1.6, z), '#ffd27a']);
  for (const z of [-46, 0, 46]) {
    const roof = new THREE.CylinderGeometry(17, 17, 44, 14);
    roof.rotateZ(Math.PI / 2);
    roof.translate(-16, 0, z);
    parts.push([roof, '#78838d'], [box(1, 12, 22, 6.2, 6, z), '#23272b']);
  }
  for (const z of [-30, -8, 14]) parts.push([drum(9, 9, 11, -50, 0, z, 10), '#c9ccc6'], [drum(9.3, 9.3, 1, -50, 11, z, 10), '#c24b36']);
  return build(parts);
}

/** Heavy bomber-like bandit, nose along -Z, about 24 m long. */
export function makeHeavyGeometry() {
  const parts: [THREE.BufferGeometry, THREE.ColorRepresentation][] = [
    [tube(1.5, 1.9, 17, 0, 0, 0), '#5c6650'],
    [tube(1.9, 0.5, 4.5, 0, 0, -10.6), '#4b5442'],
    [box(1.8, 1, 3, 0, 1.6, -7), '#1d2a38'],
    [wings(13, -4, 3.5, 1, 4, 0.4, 0.5), '#6b765d'],
    [wings(5, 6.5, 9, 8, 9.6, 0.6, 0.3), '#6b765d'],
    [box(0.3, 4.4, 3.2, -2.2, 2.6, 8), '#b3403a'],
    [box(0.3, 4.4, 3.2, 2.2, 2.6, 8), '#b3403a'],
  ];
  for (const x of [-7.5, -4.2, 4.2, 7.5]) parts.push([tube(0.75, 0.9, 4.6, x, -0.8, 0.5, 7), '#31373d']);
  return build(parts);
}

/** The command jet: a huge dark flying wing, nose along -Z, about 100 m across. */
export function makeCommandJetGeometry() {
  const parts: [THREE.BufferGeometry, THREE.ColorRepresentation][] = [
    [wings(50, -30, 16, 14, 22, 0, 3), '#343a43'],
    [wings(32, -20, 12, 8, 14, 2.5, 2.5), '#414954'],
    [tube(5, 6.5, 52, 0, 2, -4, 10), '#4a535f'],
    [tube(6.5, 1.2, 14, 0, 2, -37, 10), '#3b424c'],
    [box(7, 2, 6, 0, 8, -26), '#8fd0ff'],
    [drum(1.6, 2.2, 8, 0, 7, 6, 8), '#2b3037'],
    [drum(13, 13, 2.4, 0, 15, 6, 16), '#5a6470'],
    [box(26, 0.4, 2, 0, 17.5, 6), '#c24b36'],
    [box(1, 13, 11, -30, 7, 16), '#b3403a'],
    [box(1, 13, 11, 30, 7, 16), '#b3403a'],
  ];
  for (const x of [-22, -14, 14, 22]) parts.push([tube(2.4, 3, 16, x, -2.5, 8, 8), '#22262b']);
  return build(parts);
}
