import * as THREE from 'three';
import { makeJetGeometry, type Jet, type Player } from './player';
import { radialTexture } from './fx';
import { Clock, MAX_SEATS, numbers, type Msg } from './net';

/** Seat number → call sign and colour, the same on every device. */
export const CALL_SIGNS = ['VIPER', 'GHOST', 'MAKO', 'RAVEN', 'COMET', 'TALON', 'BLAZE', 'ORBIT'];
export const COLORS = ['#5cb8ff', '#ffb347', '#ff6f91', '#b18cff', '#ffe45c', '#5ff0d0', '#ff8a5c', '#e6f0ff'];

const DELAY = 120; // ms in the past that teammates are drawn, so there's a next position to glide to
const GUESS = 250; // ms flown on past the last position when updates stop
const LOST = 3000; // ms without news before a jet disappears
const JUMP = 600; // metres between two updates: a respawn or scene cut, not flight

interface Pose {
  at: number; // sender's clock, ms
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  speed: number;
  boost: boolean;
}

/** A teammate. Its Jet part is kept up to date even while it isn't drawn. */
export interface Wingman extends Jet {
  seat: number;
  name: string;
  color: string;
  /** In the air, in the same fight. */
  flying: boolean;
  /** ...and drawn right now. */
  visible: boolean;
  /** Just respawned: bandits hold their fire. */
  shielded: boolean;
  firing: boolean;
  /** Time to the next tracer. */
  gunT: number;
}

interface Track extends Wingman {
  mesh: THREE.Mesh;
  burner: THREE.Sprite;
  poses: Pose[];
  clock: Clock;
  heard: number; // our clock
}

const round = (n: number, k: number) => Math.round(n * k) / k;

/** This jet's position, as sent to the squad. */
export function poseOf(p: Player, shielded: boolean, firing: boolean): Msg {
  return {
    t: 'pose',
    at: Math.round(performance.now()),
    p: p.pos.toArray().map((n) => round(n, 10)),
    q: p.quat.toArray().map((n) => round(n, 1e4)),
    v: Math.round(p.speed),
    b: p.boosting ? 1 : 0,
    s: shielded ? 1 : 0,
    g: firing ? 1 : 0,
  };
}

/** The other pilots' jets, drawn from the positions they send. */
export class Wingmen {
  private tracks = new Map<number, Track>();
  private glow = radialTexture([[0, 'rgba(255,245,220,1)'], [0.3, 'rgba(255,170,80,0.8)'], [1, 'rgba(255,80,20,0)']]);

  constructor(private scene: THREE.Scene) {}

  get list(): Wingman[] {
    return [...this.tracks.values()];
  }

  get(seat: number): Wingman | undefined {
    return this.tracks.get(seat);
  }

  /** A position arrived. Damaged ones are ignored. */
  hear(seat: number, m: Msg) {
    if (!(seat >= 0 && seat < MAX_SEATS) || !Number.isFinite(m.at) || !numbers(m.p, 3) || !numbers(m.q, 4)) return;
    const t = this.tracks.get(seat) ?? this.add(seat);
    const now = performance.now();
    const at = m.at as number;
    const last = t.poses[t.poses.length - 1];
    const pos = new THREE.Vector3().fromArray(m.p);
    // A new page (its clock starts again), a long gap or a jump: start afresh.
    if (last && (at < last.at - 1000 || at - last.at > LOST || pos.distanceTo(last.pos) > JUMP)) t.poses.length = 0;
    else if (last && at <= last.at) return;
    t.clock.hear(at, !t.poses.length);
    t.heard = now;
    t.shielded = !!m.s;
    t.firing = !!m.g;
    t.poses.push({ at, pos, quat: new THREE.Quaternion().fromArray(m.q).normalize(), speed: Number(m.v) || 0, boost: !!m.b });
    if (t.poses.length > 30) t.poses.shift();
  }

  /** Out of sight at once: shot down, or off to the tanker or the carrier. Returns where they were, if seen. */
  lose(seat: number) {
    const t = this.tracks.get(seat);
    if (!t) return null;
    t.poses.length = 0;
    t.mesh.visible = false;
    const at = t.visible ? t.pos.clone() : null;
    t.visible = t.flying = t.firing = false;
    return at;
  }

  remove(seat: number) {
    const t = this.tracks.get(seat);
    if (!t) return;
    this.scene.remove(t.mesh);
    t.mesh.geometry.dispose();
    (t.mesh.material as THREE.Material).dispose();
    t.burner.material.dispose();
    this.tracks.delete(seat);
  }

  clear() {
    for (const seat of [...this.tracks.keys()]) this.remove(seat);
  }

  /** `show`: we're somewhere teammates can be seen (not in menus or on the landing). */
  update(show: boolean) {
    const now = performance.now();
    for (const t of this.tracks.values()) {
      const p = t.poses;
      t.flying = p.length > 0 && now - t.heard < LOST;
      t.visible = show && t.flying;
      t.mesh.visible = t.visible;
      if (!t.flying) continue;
      const at = t.clock.now - DELAY;
      while (p.length > 2 && p[1].at <= at) p.shift();
      const a = p[0];
      const b = p[1];
      if (b && at < b.at) {
        const k = THREE.MathUtils.clamp((at - a.at) / (b.at - a.at), 0, 1);
        t.pos.lerpVectors(a.pos, b.pos, k);
        t.mesh.quaternion.slerpQuaternions(a.quat, b.quat, k);
      } else {
        // Nothing newer yet: fly on for a moment.
        const l = b ?? a;
        t.fwd.set(0, 0, -1).applyQuaternion(l.quat);
        t.pos.copy(l.pos).addScaledVector(t.fwd, (l.speed * THREE.MathUtils.clamp(at - l.at, 0, GUESS)) / 1000);
        t.mesh.quaternion.copy(l.quat);
      }
      t.mesh.position.copy(t.pos);
      t.fwd.set(0, 0, -1).applyQuaternion(t.mesh.quaternion);
      t.right.set(1, 0, 0).applyQuaternion(t.mesh.quaternion);
      t.up.set(0, 1, 0).applyQuaternion(t.mesh.quaternion);
      t.heading = Math.atan2(-t.fwd.x, -t.fwd.z);
      t.speed = p[p.length - 1].speed;
      t.burner.scale.setScalar((p[p.length - 1].boost ? 3.8 : 2.4) + Math.random() * 0.5);
    }
  }

  private add(seat: number) {
    const color = COLORS[seat];
    const mesh = new THREE.Mesh(
      makeJetGeometry(color, '#8f9aa6', new THREE.Color(color).lerp(new THREE.Color('#a3adb8'), 0.55).getStyle()),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.35, flatShading: true }),
    );
    const burner = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glow, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
    }));
    burner.position.set(0, 0, 7);
    mesh.add(burner);
    mesh.visible = false;
    this.scene.add(mesh);
    const t: Track = {
      seat, name: CALL_SIGNS[seat], color, flying: false, visible: false, shielded: false, firing: false, gunT: 0,
      pos: new THREE.Vector3(), fwd: new THREE.Vector3(0, 0, -1), right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0),
      speed: 0, heading: 0, mesh, burner, poses: [], clock: new Clock(), heard: 0,
    };
    this.tracks.set(seat, t);
    return t;
  }
}
