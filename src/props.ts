import * as THREE from 'three';
import { colorize, makeJetGeometry, mergeNonIndexed, type Player } from './player';
import { Enemy } from './enemies';
import { radialTexture, type Effects } from './fx';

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

// ---------------------------------------------------------------- destroyer (boss)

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

const toP = new THREE.Vector3();
const launch = new THREE.Vector3();

/**
 * The mission's big target: a destroyer steaming slowly across the sea. It wears
 * an Enemy so guns, missiles, lock-on and the radar treat it like any bandit.
 */
export class Boss {
  e: Enemy;
  maxHp = 100;
  sinking = 0; // seconds since it was destroyed
  private heading = 0;
  private fireCooldown = 6;
  private smokeT = 0;
  private turnCool = 0;

  constructor(scene: THREE.Scene, private fx: Effects) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.2, flatShading: true });
    this.e = new Enemy(makeDestroyerGeometry(), mat);
    this.e.boss = true;
    this.e.radius = 40;
    this.e.speed = 7;
    scene.add(this.e.mesh);
  }

  get alive() {
    return this.e.alive;
  }

  /** Put the ship on the water at (x, z), crossing the player's path. */
  spawn(player: Player, hp: number, x: number, z: number) {
    const e = this.e;
    this.heading = player.heading + Math.PI / 2 + (Math.random() - 0.5) * 0.8;
    e.pos.set(x, 9, z);
    e.dir.set(-Math.sin(this.heading), 0, -Math.cos(this.heading));
    e.hp = this.maxHp = hp;
    e.alive = true;
    e.flash = 0;
    e.mesh.visible = true;
    e.mesh.rotation.set(0, this.heading, 0);
    this.sinking = 0;
    this.fireCooldown = 5;
  }

  hide() {
    this.e.alive = false;
    this.e.mesh.visible = false;
    this.sinking = 0;
  }

  /** Destroyed: burn and sink for a few seconds. */
  destroy() {
    this.e.alive = false;
    this.sinking = 0.001;
  }

  /** `tryFire(dir)` launches a surface-to-air missile; returns whether it left the rail. */
  update(dt: number, player: Player, tryFire: (from: Enemy, dir: THREE.Vector3) => boolean, ground: (x: number, z: number) => number) {
    const e = this.e;
    if (!e.mesh.visible) return;
    if (this.sinking > 0) {
      this.sinking += dt;
      e.mesh.position.y -= dt * 2.2;
      e.mesh.rotation.z = Math.min(0.35, this.sinking * 0.05);
      e.mesh.rotation.x = Math.min(0.12, this.sinking * 0.02);
      if (Math.random() < dt * 6 && this.sinking < 6) {
        const at = toP.set((Math.random() - 0.5) * 20, 10 + Math.random() * 8, (Math.random() - 0.5) * 120);
        at.applyAxisAngle(THREE.Object3D.DEFAULT_UP, this.heading).add(e.mesh.position);
        this.fx.explode(at, launch.set(0, 6, 0));
      }
      if (Math.random() < dt * 14) this.fx.trail(toP.copy(e.mesh.position).setY(e.mesh.position.y + 22), true);
      if (this.sinking > 12) e.mesh.visible = false;
      return;
    }

    // Come about before running aground.
    this.turnCool -= dt;
    if (this.turnCool <= 0 && ground(e.pos.x + e.dir.x * 160, e.pos.z + e.dir.z * 160) > -6) {
      this.turnCool = 20;
      this.heading += Math.PI;
      e.dir.negate();
      e.mesh.rotation.y = this.heading;
    }
    e.pos.addScaledVector(e.dir, e.speed * dt);
    e.mesh.position.set(e.pos.x, 0, e.pos.z);

    // Burning once badly hurt.
    if (e.hp < this.maxHp * 0.5) {
      this.smokeT += dt * (e.hp < this.maxHp * 0.25 ? 16 : 7);
      while (this.smokeT >= 1) {
        this.smokeT -= 1;
        this.fx.trail(toP.copy(e.pos).setY(20 + Math.random() * 6).addScaledVector(e.dir, (Math.random() - 0.5) * 40), true);
      }
    }

    const mat = e.mesh.material as THREE.MeshStandardMaterial;
    if (e.flash > 0) {
      e.flash -= dt;
      mat.emissive.setRGB(1, 0.55, 0.2);
      mat.emissiveIntensity = Math.max(0, e.flash * 4);
    } else if (mat.emissiveIntensity !== 0) mat.emissiveIntensity = 0;

    // Surface-to-air missiles once you're in range.
    this.fireCooldown -= dt;
    const dist = toP.subVectors(player.pos, e.pos).length();
    if (this.fireCooldown <= 0 && dist < 4200 && dist > 500) {
      launch.copy(toP).divideScalar(dist);
      launch.y = Math.max(launch.y, 0.5);
      launch.normalize();
      this.fireCooldown = tryFire(e, launch) ? 4.5 + Math.random() * 2.5 : 1;
    }
  }
}
