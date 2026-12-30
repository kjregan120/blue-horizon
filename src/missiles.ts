import * as THREE from 'three';
import type { Jet, Player } from './player';
import type { Enemy } from './enemies';
import { radialTexture, type Effects } from './fx';
import { MAX_HEIGHT } from './terrain';

/** `ally`: a teammate's, only drawn here. Their own device decides what it hits. */
type Owner = 'player' | 'enemy' | 'ally';

export interface Spec {
  maxSpeed: number;
  accel: number;
  turn: number; // rad/s
  gimbal: number; // radians off-boresight before the seeker loses the target
  life: number;
  fuse: number; // proximity fuse, metres
}

/** Player missile: fast and agile, so a good lock almost always kills. */
export const PLAYER_MSL: Spec = { maxSpeed: 620, accel: 420, turn: 2.6, gimbal: 1.4, life: 6, fuse: 20 };
/**
 * Enemy missile: faster than the jet but with a wider turn circle, so a hard
 * break turn at the right moment makes it overshoot. Flares decoy it.
 */
const ENEMY_MSL: Spec = { maxSpeed: 430, accel: 260, turn: 0.85, gimbal: 0.9, life: 7.5, fuse: 14 };

export interface Flare {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  sprite: THREE.Sprite;
}

export interface Missile {
  owner: Owner;
  spec: Spec;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  speed: number;
  age: number;
  active: boolean;
  target: Enemy | null; // player missiles
  chasing: 'player' | Flare | null; // enemy missiles
  /** An enemy missile after a teammate: only drawn here, their device decides whether it hits. */
  mate: Pick<Jet, 'pos' | 'fwd' | 'speed'> | null;
  trailT: number; // metres flown since the last smoke puff
  closest: number; // closest approach to its target so far
  inWindow: boolean; // close enough that a hard break will shake it
  breakT: number; // seconds of hard break held inside the window
  bounceT: number; // seconds before it can bounce off someone under guard again
  needRelease: boolean; // was already breaking when the window opened
  rollSeen: number; // the last of the player's barrel rolls it has made up its mind about
  mesh: THREE.Group;
}

const NEG_Z = new THREE.Vector3(0, 0, -1);
const FLARE_POOL = 30; // grows in a squad
const MAX_FLARES = 120;
const MAX_MISSILES = 64;
const BURST_PAIRS = 3; // a burst is this many pairs...
const BURST_GAP = 0.15; // ...this many seconds apart
const FLARE_LIFE = 5;
const DECOY_RANGE = 420; // metres: an ace drops flares when a missile gets this close
const TRAIL_STEP = 9; // metres between smoke puffs
const OVERSHOOT_RANGE = 260;
const BREAK_FAR = 650; // metres: the BREAK window opens
const BREAK_NEAR = 90; // inside this the warhead is committed
const BREAK_HOLD = 0.18; // seconds of hard break needed
// A barrel roll only might fool a missile: likelier the closer it was.
const ROLL_NEAR = 200; // metres: as good as it gets
const ROLL_BEST = 0.8;
const ROLL_WORST = 0.25; // as the window opens

const segFrom = new THREE.Vector3();
/** Closest distance² from `p` to the segment a→b (swept fuse check). */
function segDist2(a: THREE.Vector3, b: THREE.Vector3, p: THREE.Vector3) {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const len2 = abx * abx + aby * aby + abz * abz;
  let t = len2 > 0 ? ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const dx = a.x + abx * t - p.x, dy = a.y + aby * t - p.y, dz = a.z + abz * t - p.z;
  return dx * dx + dy * dy + dz * dz;
}
const aim = new THREE.Vector3();
const tmp = new THREE.Vector3();

export interface MissileEvents {
  hitEnemy(e: Enemy, by: Missile): void;
  hitPlayer(m: Missile): void;
  burst(at: THREE.Vector3): void;
  /** An enemy missile got through to whoever the pilots are guarding. */
  hitWard(m: Missile): void;
  /** One of our own touched them: it does nothing. */
  bounced(at: THREE.Vector3): void;
  /** A bandit's flares pulled one of the player's missiles away. */
  decoyed(e: Enemy): void;
}

export class Missiles {
  list: Missile[] = [];
  flares: Flare[] = [];
  /** Missiles dodged by a break turn since the last read (for feedback). */
  shaken = 0;
  /** Enemy missiles that blew up on a flare since the last read (for feedback). */
  decoyed = 0;
  /** Pairs of flares still to come in the current burst, and time to the next pair. */
  private burstLeft = 0;
  private burstT = 0;
  private burstPair = 0;
  /** Height of the ground under a point; set by the game. */
  ground: (x: number, z: number) => number = () => 0;
  private makeMissile: () => Missile;
  private makeFlare: () => Flare;
  /** Someone under guard (Santa): enemy missiles can hit them, ours bounce off. */
  ward: (Jet & { radius: number; inPlay: boolean; active: boolean }) | null = null;
  /** The loadout picked before the mission. */
  playerSpec: Spec = PLAYER_MSL;

  constructor(scene: THREE.Scene, private fx: Effects) {
    const bodyGeo = new THREE.CylinderGeometry(0.22, 0.22, 3.4, 6);
    bodyGeo.rotateX(Math.PI / 2);
    const noseGeo = new THREE.ConeGeometry(0.22, 0.8, 6);
    noseGeo.rotateX(-Math.PI / 2);
    noseGeo.translate(0, 0, -2.1);
    const finGeo = new THREE.BoxGeometry(1.2, 0.05, 0.5);
    finGeo.translate(0, 0, 1.4);
    const finGeo2 = finGeo.clone();
    finGeo2.rotateZ(Math.PI / 2);
    const white = new THREE.MeshStandardMaterial({ color: '#e8ecef', roughness: 0.5 });
    const dark = new THREE.MeshStandardMaterial({ color: '#4a3f3a', roughness: 0.6 });
    const glowTex = radialTexture([[0, 'rgba(255,255,230,1)'], [0.3, 'rgba(255,200,90,0.9)'], [1, 'rgba(255,90,20,0)']]);
    const flareTex = radialTexture([[0, 'rgba(255,255,255,1)'], [0.2, 'rgba(255,250,200,0.95)'], [0.5, 'rgba(255,170,60,0.45)'], [1, 'rgba(255,120,20,0)']]);

    this.makeMissile = () => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, white);
      const nose = new THREE.Mesh(noseGeo, dark);
      const f1 = new THREE.Mesh(finGeo, dark);
      const f2 = new THREE.Mesh(finGeo2, dark);
      const flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      flame.position.z = 2.3;
      flame.scale.setScalar(4);
      g.add(body, nose, f1, f2, flame);
      g.visible = false;
      scene.add(g);
      const m: Missile = {
        owner: 'player', spec: PLAYER_MSL, pos: new THREE.Vector3(), dir: new THREE.Vector3(), speed: 0,
        age: 0, active: false, target: null, chasing: null, mate: null, trailT: 0, closest: Infinity, inWindow: false, breakT: 0, bounceT: 0, needRelease: false, rollSeen: -1, mesh: g,
      };
      this.list.push(m);
      return m;
    };
    this.makeFlare = () => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: flareTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
      sprite.visible = false;
      sprite.scale.setScalar(9);
      scene.add(sprite);
      const f: Flare = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, sprite };
      this.flares.push(f);
      return f;
    };
    for (let i = 0; i < 16; i++) this.makeMissile();
    for (let i = 0; i < FLARE_POOL; i++) this.makeFlare();
  }

  private spawn(owner: Owner, from: THREE.Vector3, dir: THREE.Vector3, speed: number) {
    const m = this.list.find((x) => !x.active) ?? (this.list.length < MAX_MISSILES ? this.makeMissile() : null);
    if (!m) return null;
    m.owner = owner;
    m.spec = owner === 'player' ? this.playerSpec : ENEMY_MSL;
    m.pos.copy(from);
    m.dir.copy(dir).normalize();
    m.speed = speed;
    m.age = 0;
    m.active = true;
    m.target = null;
    m.chasing = null;
    m.mate = null;
    m.trailT = 0;
    m.closest = Infinity;
    m.inWindow = false;
    m.breakT = m.bounceT = 0;
    m.needRelease = false;
    m.rollSeen = -1;
    m.mesh.visible = true;
    return m;
  }

  firePlayer(player: Player, target: Enemy | null, side: number) {
    const from = tmp.copy(player.pos).addScaledVector(player.right, side * 2.5).addScaledVector(player.up, -2.2).addScaledVector(player.fwd, 2);
    const m = this.spawn('player', from, player.fwd, player.speed);
    if (m) m.target = target;
    return m;
  }

  fireEnemy(e: Enemy, dir: THREE.Vector3 = e.dir) {
    const from = tmp.copy(e.pos).addScaledVector(dir, 10);
    const m = this.spawn('enemy', from, dir, e.speed);
    if (m) m.chasing = 'player';
    return m;
  }

  /** An enemy missile as the host reported it: after us, or after a teammate. */
  incoming(from: THREE.Vector3, dir: THREE.Vector3, speed: number, mate: Jet | null) {
    const m = this.spawn('enemy', from, dir, speed);
    if (!m) return null;
    if (mate) m.mate = mate;
    else m.chasing = 'player';
    return m;
  }

  /** A teammate's missile, for show. */
  fireAlly(jet: Jet, target: Enemy | null, side: number, spec: Spec) {
    const from = tmp.copy(jet.pos).addScaledVector(jet.right, side * 2.5).addScaledVector(jet.up, -2.2);
    const m = this.spawn('ally', from, jet.fwd, jet.speed);
    if (!m) return;
    m.spec = spec;
    m.target = target;
  }

  /** A teammate's flares, for show: missiles after them mostly follow the flares here too. `festive`: baubles. */
  mateFlares(jet: Jet, festive = false) {
    const all: Flare[] = [];
    for (let k = 0; k < BURST_PAIRS; k++) all.push(...this.eject(jet, k));
    if (festive) all.forEach((f, i) => f.sprite.material.color.set(['#ff3b30', '#35d06a', '#ffd24a'][i % 3]));
    if (!all.length) return;
    for (const m of this.list) {
      if (!m.active || m.mate !== jet || Math.random() > 0.85) continue;
      const f = all[Math.floor(Math.random() * all.length)];
      m.mate = { pos: f.pos, fwd: f.vel, speed: 1 };
    }
  }

  /** How many missiles are after this teammate, or after us. */
  chasers(mate: Jet | null) {
    let n = 0;
    for (const m of this.list) if (m.active && m.owner === 'enemy' && (mate ? m.mate === mate : m.chasing === 'player')) n++;
    return n;
  }

  /**
   * Start a burst of flares: pairs fanning out behind the jet a moment apart.
   * Each enemy missile chasing the player is likely to bite on the first pair.
   */
  dropFlares(player: Player) {
    this.burstLeft = BURST_PAIRS;
    this.burstPair = 0;
    this.burstT = 0;
    const pair = this.ejectPair(player);
    if (!pair.length) return;
    for (const m of this.list) {
      if (m.active && m.owner === 'enemy' && m.chasing === 'player' && Math.random() < 0.85) {
        m.chasing = pair[Math.floor(Math.random() * pair.length)];
      }
    }
  }

  /** Flares still burning (the rear view stays open while missiles chase them). */
  flaresBurning() {
    return this.burstLeft > 0 || this.list.some((m) => m.active && m.owner === 'enemy' && m.chasing !== null && m.chasing !== 'player');
  }

  private ejectPair(player: Player) {
    this.burstLeft--;
    this.burstT = BURST_GAP;
    return this.eject(player, this.burstPair++);
  }

  private freeFlare() {
    return this.flares.find((x) => x.life <= 0) ?? (this.flares.length < MAX_FLARES ? this.makeFlare() : null);
  }

  private eject(player: Jet, k: number) {
    const pair: Flare[] = [];
    for (const side of [-1, 1]) {
      const f = this.freeFlare();
      if (!f) break;
      f.pos.copy(player.pos).addScaledVector(player.up, -3).addScaledVector(player.fwd, -6);
      // Each pair fans out wider and lower than the one before.
      f.vel.copy(player.fwd).multiplyScalar(player.speed * 0.6)
        .addScaledVector(player.right, side * (30 + k * 18))
        .addScaledVector(player.up, -20 - k * 12);
      f.life = FLARE_LIFE;
      f.sprite.material.color.set('#ffffff');
      f.sprite.visible = true;
      pair.push(f);
    }
    return pair;
  }

  /** An ace's decoy: one flare dropped behind and below, for show. */
  flaresFrom(e: Enemy) {
    const f = this.freeFlare();
    if (!f) return;
    f.pos.copy(e.pos).addScaledVector(e.dir, -8);
    f.vel.copy(e.dir).multiplyScalar(e.speed * 0.5);
    f.vel.y -= 30;
    f.life = 2.4;
    f.sprite.material.color.set('#ffffff');
    f.sprite.visible = true;
  }

  /** Enemy missiles currently homing on the player. */
  threats() {
    return this.list.filter((m) => m.active && m.owner === 'enemy' && m.chasing === 'player');
  }

  activeEnemyMissiles() {
    let n = 0;
    for (const m of this.list) if (m.active && m.owner === 'enemy') n++;
    return n;
  }

  clear(owner?: Owner) {
    if (!owner) this.burstLeft = 0;
    for (const m of this.list) {
      if (owner && (m.owner !== owner || m.mate)) continue; // a teammate's fight goes on
      m.active = false;
      m.mesh.visible = false;
    }
  }

  update(dt: number, player: Player, playerAlive: boolean, enemies: Enemy[], ev: MissileEvents) {
    if (this.burstLeft > 0) {
      this.burstT -= dt;
      if (!playerAlive) this.burstLeft = 0;
      else if (this.burstT <= 0) this.ejectPair(player);
    }
    for (const f of this.flares) {
      if (f.life <= 0) continue;
      f.life -= dt;
      f.vel.y -= 30 * dt;
      f.vel.multiplyScalar(1 - Math.min(1, dt * 0.6));
      f.pos.addScaledVector(f.vel, dt);
      f.sprite.position.copy(f.pos);
      // Burns bright, then gutters out over its last second.
      f.sprite.scale.setScalar((10 + Math.random() * 7) * Math.min(1, f.life + 0.3));
      if (Math.random() < dt * 25) this.fx.trail(f.pos, false);
      if (f.life <= 0) f.sprite.visible = false;
    }

    for (const m of this.list) {
      if (!m.active) continue;
      const s = m.spec;
      m.age += dt;
      m.speed = Math.min(s.maxSpeed, m.speed + s.accel * dt);

      // Where is the seeker looking?
      let goal: THREE.Vector3 | null = null;
      let goalVel: THREE.Vector3 | null = null;
      let goalSpeed = 0;
      if (m.owner === 'player') {
        const t = m.target;
        if (t?.alive && t.flares > 0 && m.pos.distanceToSquared(t.pos) < DECOY_RANGE * DECOY_RANGE) {
          t.flares--;
          m.dir.y -= 0.4; // dives away after the flares
          m.dir.normalize();
          m.target = null;
          ev.decoyed(t);
        } else if (m.target && m.target.alive) {
          goal = m.target.pos;
          goalVel = m.target.dir;
          goalSpeed = m.target.speed;
        } else m.target = null;
      } else if (m.owner === 'ally') {
        if (m.target?.alive) {
          goal = m.target.pos;
          goalVel = m.target.dir;
          goalSpeed = m.target.speed;
        } else m.target = null;
      } else if (m.mate) {
        goal = m.mate.pos;
        goalVel = m.mate.fwd;
        goalSpeed = m.mate.speed;
      } else if (m.chasing === 'player') {
        if (playerAlive) {
          goal = player.pos;
          goalVel = player.fwd;
          goalSpeed = player.speed;
        } else m.chasing = null;
      } else if (m.chasing) {
        if (m.chasing.life > 0) {
          goal = m.chasing.pos;
          goalVel = m.chasing.vel;
          goalSpeed = 1;
        } else m.chasing = null;
      }

      if (goal && goalVel) {
        const dist = tmp.subVectors(goal, m.pos).length();
        // Overshoot: once a missile has gone past its target and the gap is
        // opening again, it can't come back around. Timing a hard break turn
        // so it flies past is how you dodge without flares.
        if (m.owner === 'enemy' && (m.chasing === 'player' || m.mate) && m.closest < OVERSHOOT_RANGE && dist > m.closest + 25) {
          m.chasing = null;
          m.mate = null;
          goal = null;
        }
        m.closest = Math.min(m.closest, dist);

        // Break window: a hard break turn held while the missile is close
        // shakes it off. Too early does nothing; flying straight gets you hit.
        if (goal && m.owner === 'enemy' && m.chasing === 'player') {
          const was = m.inWindow;
          m.inWindow = dist < BREAK_FAR && dist > BREAK_NEAR;
          // A break already held when the window opens doesn't count: you have
          // to start it at the right moment.
          if (m.inWindow && !was) m.needRelease = player.breaking;
          if (!player.breaking) m.needRelease = false;
          let fooled = false;
          if (m.inWindow && player.rolling && !m.needRelease && m.rollSeen !== player.rolls) {
            m.rollSeen = player.rolls;
            fooled = Math.random() < THREE.MathUtils.mapLinear(Math.max(dist, ROLL_NEAR), ROLL_NEAR, BREAK_FAR, ROLL_BEST, ROLL_WORST);
          }
          if (m.inWindow && player.breaking && !player.rolling && !m.needRelease) m.breakT += dt;
          else m.breakT = Math.max(0, m.breakT - dt * 0.5);
          if (fooled || m.breakT >= BREAK_HOLD) {
            m.chasing = null;
            m.inWindow = false;
            goal = null;
            this.shaken++;
          }
        }
      }

      if (goal && goalVel) {
        const dist = tmp.subVectors(goal, m.pos).length();
        const tGo = Math.min(3, dist / Math.max(m.speed, 1));
        aim.copy(goal).addScaledVector(goalVel, goalSpeed * tGo * 0.8).sub(m.pos).normalize();
        const off = m.dir.angleTo(aim);
        if (off > s.gimbal) {
          // Target slipped outside the seeker: the missile flies on blind.
          m.target = null;
          m.chasing = null;
          m.mate = null;
        } else if (off > 1e-4) {
          m.dir.lerp(aim, Math.min(1, (s.turn * dt) / off)).normalize();
        }
      }

      segFrom.copy(m.pos);
      m.pos.addScaledVector(m.dir, m.speed * dt);
      m.mesh.position.copy(m.pos);
      m.mesh.quaternion.setFromUnitVectors(NEG_Z, m.dir);

      // Lay smoke by distance so the trail stays continuous at any speed.
      m.trailT += m.speed * dt;
      while (m.trailT >= TRAIL_STEP) {
        m.trailT -= TRAIL_STEP;
        this.fx.trail(tmp.copy(m.pos).addScaledVector(m.dir, -3 - m.trailT), false);
      }

      // Ours glance off whoever we're guarding.
      m.bounceT -= dt;
      if (this.ward?.active && m.owner !== 'enemy' && m.bounceT <= 0 && segDist2(segFrom, m.pos, this.ward.pos) < this.ward.radius * this.ward.radius) {
        m.bounceT = 1;
        tmp.subVectors(m.pos, this.ward.pos).normalize();
        if (m.dir.dot(tmp) < 0) m.dir.reflect(tmp);
        m.dir.addScaledVector(tmp, 0.6).normalize();
        ev.bounced(m.pos);
      }

      // Detonation checks.
      let boom = false;
      if (m.owner === 'player') {
        for (const e of enemies) {
          const fuse = Math.max(s.fuse, e.radius);
          if (e.alive && segDist2(segFrom, m.pos, e.pos) < fuse * fuse) {
            ev.hitEnemy(e, m);
            boom = true;
            break;
          }
        }
      } else if (m.mate || m.owner === 'ally') {
        const at = m.mate?.pos ?? (m.target?.alive ? m.target.pos : null);
        const fuse = Math.max(s.fuse, m.target?.radius ?? 0);
        if (at && segDist2(segFrom, m.pos, at) < fuse * fuse) {
          if (m.mate && m.mate === this.ward) ev.hitWard(m);
          else ev.burst(m.pos);
          boom = true;
        }
      } else if (playerAlive && m.chasing === 'player' && segDist2(segFrom, m.pos, player.pos) < s.fuse * s.fuse) {
        ev.hitPlayer(m);
        boom = true;
      } else if (m.chasing && m.chasing !== 'player' && segDist2(segFrom, m.pos, m.chasing.pos) < 100) {
        ev.burst(m.pos);
        boom = true;
        if (m.owner === 'enemy') this.decoyed++;
      }
      if (!boom && (m.age > s.life || m.pos.y < 2 || (m.pos.y < MAX_HEIGHT && m.pos.y < this.ground(m.pos.x, m.pos.z) + 2))) {
        ev.burst(m.pos);
        boom = true;
      }
      if (boom) {
        m.active = false;
        m.mesh.visible = false;
      }
    }
  }
}

/**
 * Picks the bandit nearest the crosshair and builds up a lock on it.
 * Keep it inside the lock circle for `lockTime` and the missile becomes a sure thing.
 */
export class LockOn {
  target: Enemy | null = null;
  progress = 0; // 0..1
  cone = THREE.MathUtils.degToRad(11);
  hold = THREE.MathUtils.degToRad(16);
  range = 3200;
  lockTime = 0.75;

  configure(coneDeg: number, range: number, lockTime: number) {
    this.cone = THREE.MathUtils.degToRad(coneDeg);
    this.hold = THREE.MathUtils.degToRad(coneDeg + 5);
    this.range = range;
    this.lockTime = lockTime;
    this.reset();
  }

  get locked() {
    return this.target !== null && this.progress >= 1;
  }

  reset() {
    this.target = null;
    this.progress = 0;
  }

  update(dt: number, player: Player, enemies: Enemy[]) {
    const angleTo = (e: Enemy) => {
      tmp.subVectors(e.pos, player.pos);
      const d = tmp.length();
      if (d > this.range || d < 60) return Infinity;
      return player.fwd.angleTo(tmp.divideScalar(d));
    };

    if (this.target && (!this.target.alive || angleTo(this.target) > this.hold)) this.reset();

    if (!this.target) {
      let best: Enemy | null = null;
      let bestA: number = this.cone;
      for (const e of enemies) {
        if (!e.alive) continue;
        const a = angleTo(e);
        if (a < bestA) {
          bestA = a;
          best = e;
        }
      }
      this.target = best;
      this.progress = 0;
    }

    if (this.target) this.progress = Math.min(1, this.progress + dt / this.lockTime);
  }
}
