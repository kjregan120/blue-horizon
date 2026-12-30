import * as THREE from 'three';
import { TYPES, type Enemy } from './enemies';

interface Chunk {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  spin: number;
  size: number;
  life: number;
  puff: number;
}
const MAX_CHUNKS = 40;
const MAX_RIBBONS = 260;
const PAPER = ['#ff3b46', '#2fd46a', '#ffd24a', '#ffffff', '#ff7ac0', '#58c4ff'].map((c) => new THREE.Color(c));

/** A curl of ribbon, one unit long. */
function curl() {
  const pts: number[] = [];
  const idx: number[] = [];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 3;
    const x = Math.cos(a) * 0.13;
    const y = Math.sin(a) * 0.13;
    const z = i / steps - 0.5;
    pts.push(x, y, z - 0.055, x, y, z + 0.055);
    if (i < steps) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  g.setIndex(idx);
  return g;
}
/** Contrails are only worth drawing this close. */
const VAPOR_RANGE = 2600;
const VAPOR_STEP = 2; // metres between puffs
const tmp = new THREE.Vector3();
const side = new THREE.Vector3();
const chunkM = new THREE.Matrix4();
const chunkQ = new THREE.Quaternion();
const chunkS = new THREE.Vector3();
const GONE = new THREE.Matrix4().makeScale(0, 0, 0);

export function radialTexture(stops: [number, string][]) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [o, col] of stops) grad.addColorStop(o, col);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A four-pointed twinkle. */
function starTexture() {
  const t = radialTexture([[0, 'rgba(255,255,255,1)'], [0.12, 'rgba(255,255,255,0.7)'], [0.35, 'rgba(255,255,255,0.12)'], [1, 'rgba(255,255,255,0)']]);
  const g = (t.image as HTMLCanvasElement).getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const r = i % 2 ? 3.5 : 31;
    g.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r);
  }
  g.fill();
  return t;
}

interface Puff {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  age: number;
  life: number;
  size0: number;
  size1: number;
  alpha: number;
}

/** Explosions and hit sparks from pooled sprites. */
export class Effects {
  private fire: Puff[] = [];
  private smoke: Puff[] = [];
  private trails: Trails;
  private chunks: Chunk[] = [];
  private chunkMesh: THREE.InstancedMesh;
  private stars: Puff[] = [];
  private ribbons: Chunk[] = [];
  private ribbonMesh: THREE.InstancedMesh;
  private nextRibbon = 0;
  private muzzle: THREE.Sprite[] = [];
  private muzzleT = 0;

  constructor(scene: THREE.Scene) {
    const fireTex = radialTexture([[0, 'rgba(255,255,220,1)'], [0.25, 'rgba(255,190,80,0.95)'], [0.6, 'rgba(230,80,20,0.5)'], [1, 'rgba(120,20,0,0)']]);
    const smokeTex = radialTexture([[0, 'rgba(70,70,75,0.9)'], [0.6, 'rgba(60,60,65,0.4)'], [1, 'rgba(50,50,55,0)']]);
    const make = (list: Puff[], n: number, tex: THREE.Texture, additive: boolean) => {
      for (let i = 0; i < n; i++) {
        const mat = new THREE.SpriteMaterial({
          map: tex, transparent: true, depthWrite: false, fog: !additive,
          blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        });
        const s = new THREE.Sprite(mat);
        s.visible = false;
        s.renderOrder = additive ? 8 : 7;
        scene.add(s);
        list.push({ sprite: s, vel: new THREE.Vector3(), age: 0, life: 0, size0: 1, size1: 1, alpha: 1 });
      }
    };
    make(this.fire, 48, fireTex, true);
    make(this.smoke, 32, smokeTex, false);
    make(this.stars, 72, starTexture(), true);
    this.ribbonMesh = new THREE.InstancedMesh(curl(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), MAX_RIBBONS);
    this.ribbonMesh.frustumCulled = false;
    this.ribbonMesh.visible = false;
    for (let i = 0; i < MAX_RIBBONS; i++) {
      this.ribbons.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), rot: new THREE.Euler(), spin: 0, size: 1, life: 0, puff: 0 });
      this.ribbonMesh.setMatrixAt(i, GONE);
      this.ribbonMesh.setColorAt(i, PAPER[i % PAPER.length]);
    }
    scene.add(this.ribbonMesh);
    this.trails = new Trails(scene, 4000);

    this.chunkMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 0.3, 1.6),
      new THREE.MeshStandardMaterial({ color: '#3a3f46', roughness: 0.8, flatShading: true }),
      MAX_CHUNKS,
    );
    this.chunkMesh.frustumCulled = false;
    for (let i = 0; i < MAX_CHUNKS; i++) {
      this.chunks.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), rot: new THREE.Euler(), spin: 0, size: 1, life: 0, puff: 0 });
      this.chunkMesh.setMatrixAt(i, GONE);
    }
    scene.add(this.chunkMesh);

    for (let i = 0; i < 2; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({
        map: fireTex, transparent: true, depthWrite: false, depthTest: false, fog: false, blending: THREE.AdditiveBlending,
      }));
      s.visible = false;
      s.renderOrder = 9;
      scene.add(s);
      this.muzzle.push(s);
    }
  }

  /** The guns fired this frame. */
  gunFlash() {
    this.muzzleT = 0.045;
  }

  /** Keep the muzzle flashes pinned to the wing guns; call after the jet has moved. */
  placeMuzzle(pos: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3, fwd: THREE.Vector3, dt: number) {
    this.muzzleT -= dt;
    this.muzzle.forEach((s, i) => {
      s.visible = this.muzzleT > 0;
      if (!s.visible) return;
      s.position.copy(pos).addScaledVector(right, i ? 3.2 : -3.2).addScaledVector(up, -1.8).addScaledVector(fwd, 6);
      s.scale.setScalar(0.35 + Math.random() * 0.4);
      s.material.rotation = Math.random() * 6.3;
    });
  }

  /** Wingtip vapor in hard turns, and smoke from a bandit that's nearly done. */
  vapor(enemies: Enemy[], viewer: THREE.Vector3, dt: number) {
    for (const e of enemies) {
      if (!e.alive || e.boss) continue;
      if (e.pos.distanceToSquared(viewer) > VAPOR_RANGE * VAPOR_RANGE) continue;
      const turning = Math.abs(e.bank) > 0.3;
      const hurt = e.hp <= e.maxHp * 0.4;
      if (!turning && !hurt) continue;
      if (turning) this.wingtips(e.pos, side.set(1, 0, 0).applyQuaternion(e.mesh.quaternion), e.dir, e.speed * dt, VAPOR_STEP, Math.max(2.2, TYPES[e.kind].span * 0.16), TYPES[e.kind].span);
      e.trailDist += e.speed * dt;
      if (!hurt || e.trailDist < 6) continue;
      e.trailDist %= 6;
      this.trails.emit(tmp.copy(e.pos).addScaledVector(e.dir, -8), 1.6, 3, 13);
    }
  }

  /** Fill in the stretch flown this frame, so the trail reads as a ribbon, not dots. */
  wingtips(pos: THREE.Vector3, right: THREE.Vector3, fwd: THREE.Vector3, moved: number, step = VAPOR_STEP, size = 2.2, span = 7.2) {
    const n = Math.max(1, Math.round(moved / step));
    for (let i = 0; i < n; i++) {
      const back = -4 - (moved * i) / n;
      for (const s of [span, -span]) {
        this.trails.emit(tmp.copy(pos).addScaledVector(right, s).addScaledVector(fwd, back), 1.1, size, size * 1.8);
      }
    }
  }

  private shed(pos: THREE.Vector3, carry: THREE.Vector3, n: number, scale: number) {
    for (const c of this.chunks) {
      if (n <= 0) return;
      if (c.life > 0) continue;
      n--;
      c.pos.copy(pos);
      c.vel.randomDirection().multiplyScalar((35 + Math.random() * 45) * scale).addScaledVector(carry, 0.55);
      c.vel.y += 15;
      c.rot.set(Math.random() * 6, Math.random() * 6, 0);
      c.spin = 4 + Math.random() * 10;
      c.size = (1.2 + Math.random() * 1.8) * scale;
      c.life = 2.2 + Math.random() * 1.2;
      c.puff = 0;
    }
  }

  private updateChunks(dt: number) {
    for (let i = 0; i < MAX_CHUNKS; i++) {
      const c = this.chunks[i];
      if (c.life <= 0) continue;
      c.life -= dt;
      c.vel.y -= 45 * dt;
      c.pos.addScaledVector(c.vel, dt);
      c.rot.x += c.spin * dt;
      c.rot.y += c.spin * 0.6 * dt;
      if (c.pos.y < 0) {
        c.life = 0;
        this.trails.emit(c.pos, 1.2, 6, 26); // splash
      }
      c.puff -= dt;
      if (c.life > 0 && c.puff <= 0) {
        c.puff = 0.06;
        this.trails.emit(c.pos, 0.9, 2, 8);
      }
      if (c.life > 0) chunkM.compose(c.pos, chunkQ.setFromEuler(c.rot), chunkS.setScalar(c.size));
      this.chunkMesh.setMatrixAt(i, c.life > 0 ? chunkM : GONE);
      this.chunkMesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** One puff of missile or flare smoke. */
  /** A wisp of steam on deck. */
  steam(pos: THREE.Vector3) {
    this.trails.emit(pos, 1.5, 0.7, 5);
  }
  trail(pos: THREE.Vector3, big = false) {
    this.trails.emit(pos, big ? 2.4 : 1.8, big ? 6 : 3.5, big ? 26 : 15);
  }

  private emit(list: Puff[], pos: THREE.Vector3, vel: THREE.Vector3, life: number, s0: number, s1: number, alpha: number) {
    let p = list.find((x) => x.age >= x.life);
    if (!p) p = list.reduce((a, b) => (a.age / a.life > b.age / b.life ? a : b));
    p.sprite.position.copy(pos);
    p.vel.copy(vel);
    p.age = 0;
    p.life = life;
    p.size0 = s0;
    p.size1 = s1;
    p.alpha = alpha;
    p.sprite.visible = true;
    return p;
  }

  /** scale 1 is a fighter; the ship goes up bigger. */
  explode(pos: THREE.Vector3, carry: THREE.Vector3, scale = 1) {
    const v = new THREE.Vector3();
    // A hot white core that pops first, then the fireball, smoke and wreckage.
    this.emit(this.fire, pos, v.copy(carry).multiplyScalar(0.35), 0.16, 30 * scale, 110 * scale, 1);
    this.shed(pos, carry, 5, scale);
    for (let i = 0; i < 7; i++) {
      v.randomDirection().multiplyScalar((25 + Math.random() * 30) * scale).addScaledVector(carry, 0.35);
      this.emit(this.fire, pos, v, 0.7 + Math.random() * 0.5, 8 * scale, (45 + Math.random() * 25) * scale, 1);
    }
    for (let i = 0; i < 4; i++) {
      v.randomDirection().multiplyScalar(10).addScaledVector(carry, 0.2);
      v.y += 6;
      this.emit(this.smoke, pos, v, 2.5 + Math.random(), 20 * scale, 90 * scale, 0.75);
    }
  }

  /** The Christmas version of `explode`: ribbons and sparkles, and nobody the worse for it. */
  celebrate(pos: THREE.Vector3, carry: THREE.Vector3, scale = 1) {
    const v = new THREE.Vector3();
    const star = (life: number, s0: number, s1: number, color: THREE.Color) => {
      const p = this.emit(this.stars, pos, v, life, s0 * scale, s1 * scale, 1);
      p.sprite.material.color.copy(color);
      p.sprite.material.rotation = Math.random() * 1.6;
    };
    v.copy(carry).multiplyScalar(0.3);
    star(0.35, 40, 130, PAPER[2]);
    for (let i = 0; i < 16; i++) {
      v.randomDirection().multiplyScalar((35 + Math.random() * 60) * scale).addScaledVector(carry, 0.3);
      star(0.9 + Math.random() * 1.1, 22, 5, PAPER[i % PAPER.length]);
    }
    for (let i = 0; i < Math.round(44 * scale); i++) {
      const r = this.ribbons[this.nextRibbon];
      this.nextRibbon = (this.nextRibbon + 1) % MAX_RIBBONS;
      r.pos.copy(pos);
      r.vel.randomDirection().multiplyScalar((25 + Math.random() * 75) * scale).addScaledVector(carry, 0.45);
      r.vel.y += 18;
      r.rot.set(Math.random() * 6, Math.random() * 6, 0);
      r.spin = 2 + Math.random() * 5;
      r.size = 9 + Math.random() * 11;
      r.life = 2.6 + Math.random() * 1.8;
    }
    this.ribbonMesh.visible = true;
  }

  private updateRibbons(dt: number) {
    if (!this.ribbonMesh.visible) return;
    let any = false;
    for (let i = 0; i < MAX_RIBBONS; i++) {
      const r = this.ribbons[i];
      if (r.life <= 0) continue;
      r.life -= dt;
      any = true;
      // Paper stops short in the air, then flutters down.
      r.vel.multiplyScalar(1 - Math.min(1, dt * 1.7));
      r.vel.y -= 16 * dt;
      r.pos.addScaledVector(r.vel, dt);
      r.pos.x += Math.sin(r.life * 4 + i) * 6 * dt;
      r.rot.x += r.spin * dt;
      r.rot.y += r.spin * 0.7 * dt;
      if (r.life > 0) chunkM.compose(r.pos, chunkQ.setFromEuler(r.rot), chunkS.setScalar(r.size * Math.min(1, r.life * 1.5)));
      this.ribbonMesh.setMatrixAt(i, r.life > 0 ? chunkM : GONE);
    }
    this.ribbonMesh.instanceMatrix.needsUpdate = true;
    if (!any) this.ribbonMesh.visible = false;
  }

  setViewport(heightPx: number, fovDeg: number) {
    this.trails.setViewport(heightPx, fovDeg);
  }

  /** A cannon round bursting, big enough to see from where it was fired. */
  flak(pos: THREE.Vector3) {
    this.emit(this.fire, pos, new THREE.Vector3(), 0.16, 10, 30, 0.9);
  }

  spark(pos: THREE.Vector3) {
    this.emit(this.fire, pos, new THREE.Vector3(), 0.18, 6, 14, 0.9);
  }

  update(dt: number) {
    this.trails.update(dt);
    this.updateChunks(dt);
    this.updateRibbons(dt);
    for (const list of [this.fire, this.smoke, this.stars]) {
      for (const p of list) {
        if (p.age >= p.life) continue;
        p.age += dt;
        const t = Math.min(1, p.age / p.life);
        if (t >= 1) {
          p.sprite.visible = false;
          continue;
        }
        p.sprite.position.addScaledVector(p.vel, dt);
        p.vel.multiplyScalar(1 - Math.min(1, dt * 1.5));
        const s = p.size0 + (p.size1 - p.size0) * (1 - (1 - t) * (1 - t));
        p.sprite.scale.set(s, s, 1);
        p.sprite.material.opacity = p.alpha * (1 - t);
      }
    }
  }
}

/** Smoke trails: every puff is a point in one buffer, so all trails cost one draw call. */
class Trails {
  private geo = new THREE.BufferGeometry();
  private pos: Float32Array;
  private data: Float32Array; // age, life, size0, size1
  private next = 0;

  constructor(scene: THREE.Scene, private max: number) {
    this.pos = new Float32Array(max * 3);
    this.data = new Float32Array(max * 4);
    for (let i = 0; i < max; i++) {
      this.data[i * 4] = 1; // age
      this.data[i * 4 + 1] = 1e-3; // life: age >= life means dead
    }
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aData', new THREE.BufferAttribute(this.data, 4).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uScale: { value: 400 } }]),
      vertexShader: /* glsl */ `
        #include <fog_pars_vertex>
        attribute vec4 aData;
        uniform float uScale;
        varying float vAlpha;
        void main() {
          float t = clamp(aData.x / aData.y, 0.0, 1.0);
          float size = mix(aData.z, aData.w, 1.0 - (1.0 - t) * (1.0 - t));
          vAlpha = t >= 1.0 ? 0.0 : 0.55 * (1.0 - t);
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = t >= 1.0 ? 0.0 : min(256.0, size * uScale / max(1.0, -mvPosition.z));
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <fog_pars_fragment>
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = (1.0 - smoothstep(0.2, 1.0, d)) * vAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(0.92, 0.92, 0.95, a);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    const pts = new THREE.Points(this.geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 6;
    scene.add(pts);
    this.mat = mat;
  }

  private mat: THREE.ShaderMaterial;

  /** Point size scale follows the viewport height so puffs keep their world size. */
  setViewport(heightPx: number, fovDeg: number) {
    this.mat.uniforms.uScale.value = heightPx / 2 / Math.tan(THREE.MathUtils.degToRad(fovDeg / 2));
  }

  emit(p: THREE.Vector3, life: number, s0: number, s1: number) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    this.pos[i * 3] = p.x;
    this.pos[i * 3 + 1] = p.y;
    this.pos[i * 3 + 2] = p.z;
    this.data[i * 4] = 0;
    this.data[i * 4 + 1] = life;
    this.data[i * 4 + 2] = s0;
    this.data[i * 4 + 3] = s1;
  }

  update(dt: number) {
    for (let i = 0; i < this.max; i++) this.data[i * 4] += dt;
    this.geo.getAttribute('position').needsUpdate = true;
    this.geo.getAttribute('aData').needsUpdate = true;
  }
}
