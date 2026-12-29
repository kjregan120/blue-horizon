import * as THREE from 'three';
import { dice } from './cloudshapes';
import { haze } from './haze';
import { leafTexture } from './textures';
import type { PaletteName, Terrain } from './terrain';

/** Trees are planted, drawn and dropped in square patches this wide. */
const PATCH = 512;
/** Full trees are drawn to about here, plain ones beyond. */
const NEAR = 750;
/** Where the last trees shrink into the painted woods, by detail. */
const REACH = [0, 1900, 2700];
/** Share of the trees that are out, by detail. */
const SHARE = [0, 0.55, 1];
/** The jet counts as brushing a tree this close above it, and this close beside it. */
const REACHED = 15;
const BESIDE = 14;

type Kind = 'pine' | 'leafy' | 'dry';
interface Wood {
  /** Metres between trees, and how thinly they stand (0.5: every fully wooded spot has one). */
  gap: number;
  thick: number;
  /** Below this height the first kind grows, above it the second. */
  kinds: [Kind, Kind];
  turn: number;
  leaf: [string, string];
  snow: number;
}
const WOODS: Record<PaletteName, Wood> = {
  green: { gap: 15, thick: 0.5, kinds: ['leafy', 'pine'], turn: 190, leaf: ['#667a38', '#36532f'], snow: 0 },
  desert: { gap: 34, thick: 0.62, kinds: ['dry', 'dry'], turn: 0, leaf: ['#7d7439', '#93743c'], snow: 0 },
  ice: { gap: 17, thick: 0.55, kinds: ['pine', 'pine'], turn: 0, leaf: ['#2c4540', '#1f3634'], snow: 1 },
};
const TALL: Record<Kind, [number, number]> = { pine: [23, 14], leafy: [18, 11], dry: [13, 7] };

// ---------------------------------------------------------------- shapes, one unit tall

/** Parts of a tree gathered into one shape. `leaf`: 0 for bark, otherwise how much sky it sees, 0..1. */
class Shape {
  private pos: number[] = [];
  private nor: number[] = [];
  private leaf: number[] = [];

  add(geo: THREE.BufferGeometry, leaf: (p: THREE.Vector3) => number) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const at = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      at.fromBufferAttribute(p, i);
      this.pos.push(at.x, at.y, at.z);
      this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.leaf.push(leaf(at));
    }
    return this;
  }

  trunk(top: number, r: number) {
    const g = new THREE.CylinderGeometry(r * 0.5, r, top + 0.08, 5, 1, true);
    g.translate(0, top / 2 - 0.04, 0);
    return this.add(g, () => 0);
  }

  /** A skirt of branches: a cone whose rim is drawn out into drooping points. */
  skirt(low: number, high: number, r: number, points: number, turn: number, inner = 0.25) {
    const n = points * 2;
    const rim: THREE.Vector3[] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + turn;
      const out = r * (i % 2 ? 0.68 : 0.94 + 0.12 * Math.sin(i * 2.7 + turn * 5));
      rim.push(new THREE.Vector3(Math.cos(a) * out, low + (i % 2 ? 0.035 : 0), Math.sin(a) * out));
    }
    const slope = r / (high - low);
    const put = (p: THREE.Vector3, a: number, shade: number) => {
      this.pos.push(p.x, p.y, p.z);
      const l = Math.hypot(1, slope);
      this.nor.push(Math.cos(a) / l, slope / l, Math.sin(a) / l);
      this.leaf.push(shade);
    };
    const tip = new THREE.Vector3(0, high, 0);
    for (let i = 0; i < n; i++) {
      const b = rim[(i + 1) % n];
      const a0 = (i / n) * Math.PI * 2 + turn;
      const a1 = ((i + 1) / n) * Math.PI * 2 + turn;
      put(tip, (a0 + a1) / 2, inner); // the skirt above keeps the light off
      put(b, a1, 1);
      put(rim[i], a0, 1);
    }
    return this;
  }

  /** A lumpy ball of leaves. */
  crown(x: number, y: number, z: number, rx: number, ry: number, fine: number, lumps: number) {
    const g = new THREE.IcosahedronGeometry(1, fine);
    const p = g.getAttribute('position');
    const v = new THREE.Vector3();
    const n: number[] = [];
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const k = 1 + lumps * (Math.sin(v.x * 5.1 + x * 40) * Math.sin(v.y * 4.3 + 1.7) + Math.sin(v.z * 5.7 + y * 30) * 0.8 * Math.cos(v.x * 3.1));
      n.push(v.x, v.y * 0.9 + 0.25, v.z);
      p.setXYZ(i, x + v.x * rx * k, y + v.y * ry * k, z + v.z * rx * k);
    }
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    return this.add(g, (q) => THREE.MathUtils.clamp(0.42 + 0.58 * ((q.y - y) / ry + 0.75) / 1.6, 0.3, 1));
  }

  build() {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aLeaf', new THREE.Float32BufferAttribute(this.leaf, 1));
    return g;
  }
}

const SHAPES: Record<Kind, { near: () => Shape; far: () => Shape }> = {
  pine: {
    near: () => {
      const s = new Shape().trunk(0.3, 0.022);
      for (let i = 0; i < 6; i++) {
        const k = i / 6;
        s.skirt(0.12 + k * 0.7, 0.4 + k * 0.6 + (i === 5 ? 0.1 : 0), 0.2 * (1 - k * 0.82), 8 - (i >> 1), i * 0.9, i === 5 ? 0.8 : 0.2);
      }
      return s;
    },
    far: () => new Shape().skirt(0.12, 0.62, 0.17, 3, 0, 0.3).skirt(0.42, 1, 0.115, 3, 0.7, 0.7),
  },
  leafy: {
    near: () => new Shape().trunk(0.42, 0.03).crown(0, 0.64, 0, 0.27, 0.36, 2, 0.2).crown(0.19, 0.52, 0.1, 0.2, 0.2, 1, 0.16).crown(-0.17, 0.5, -0.14, 0.21, 0.2, 1, 0.16).crown(0.02, 0.44, 0.2, 0.17, 0.15, 1, 0.16),
    far: () => new Shape().crown(0, 0.56, 0, 0.32, 0.43, 0, 0.1),
  },
  dry: {
    near: () => new Shape().trunk(0.76, 0.03).crown(0, 0.84, 0, 0.42, 0.13, 2, 0.2).crown(0.26, 0.7, 0.12, 0.24, 0.09, 1, 0.2).crown(-0.24, 0.74, -0.16, 0.25, 0.09, 1, 0.2),
    far: () => new Shape().trunk(0.76, 0.03).crown(0, 0.82, 0, 0.44, 0.15, 0, 0.1),
  },
};

// ---------------------------------------------------------------- the woods

interface Patch {
  x: number;
  z: number;
  /** x, y, z, height of each tree, by kind. */
  trees: { kind: Kind; spots: Float32Array }[];
  meshes: { mesh: THREE.Mesh; geo: THREE.InstancedBufferGeometry; near: boolean; all: number }[];
}

const LEAVES = 220;
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

/**
 * Trees on the painted woods around the jet. Always the same trees in the same
 * places, whatever the device or picture setting; only how many are out differs.
 * They are scenery: nothing in the game bumps into them.
 */
export class Trees {
  private group = new THREE.Group();
  private patches = new Map<string, Patch>();
  private shapes = new Map<string, THREE.InstancedBufferGeometry>();
  private wood = WOODS.green;
  private level = 0;
  private soft: Uint8Array;
  private softSize: number;
  private look = {
    uReach: { value: 0 },
    uNear: { value: NEAR },
    uLeafA: { value: new THREE.Color() },
    uLeafB: { value: new THREE.Color() },
    uSnow: { value: 0 },
    uGrain: { value: leafTexture() },
  };
  private near: THREE.Material;
  private far: THREE.Material;
  private leaves: { pos: THREE.Vector3; vel: THREE.Vector3; rot: THREE.Euler; spin: number; size: number; life: number }[] = [];
  private leafMesh: THREE.InstancedMesh;
  private nextLeaf = 0;
  private flying = false;
  private roll = dice(99);
  private readonly off = new URLSearchParams(location.search).get('trees') === 'off';

  constructor(scene: THREE.Scene, private terrain: Terrain) {
    const map = terrain.woodsMap;
    this.soft = map.image.data as Uint8Array;
    this.softSize = map.image.width;
    this.near = this.paint(true);
    this.far = this.paint(false);
    scene.add(this.group);
    terrain.onChange = (x, z, r) => this.fell(x, z, r);

    this.leafMesh = new THREE.InstancedMesh(new THREE.CircleGeometry(0.5, 6).scale(1, 0.55, 1), new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), LEAVES);
    this.leafMesh.frustumCulled = false;
    this.leafMesh.visible = false;
    for (let i = 0; i < LEAVES; i++) {
      this.leaves.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), rot: new THREE.Euler(), spin: 0, size: 1, life: 0 });
      this.leafMesh.setMatrixAt(i, HIDDEN);
    }
    scene.add(this.leafMesh);
    this.dress();
  }

  /** 0 none, 1 fewer and nearer, 2 all. */
  set detail(d: number) {
    d = this.off ? 0 : d;
    if (d === this.level) return;
    this.level = d;
    this.look.uReach.value = REACH[d];
    if (!d) this.fell(0, 0, Infinity);
    for (const p of this.patches.values()) for (const m of p.meshes) m.geo.instanceCount = Math.ceil(m.all * SHARE[d]);
  }

  get count() {
    let n = 0;
    for (const p of this.patches.values()) for (const m of p.meshes) if (m.near) n += m.geo.instanceCount;
    return n;
  }

  private dress() {
    this.wood = WOODS[this.terrain.palette];
    this.look.uLeafA.value.set(this.wood.leaf[0]);
    this.look.uLeafB.value.set(this.wood.leaf[1]);
    this.look.uSnow.value = this.wood.snow;
    const bits = this.leafMesh.material as THREE.MeshLambertMaterial;
    bits.emissive.set(this.wood.snow ? '#5d6f92' : '#000000');
    bits.color.set(this.wood.snow ? '#eef5fb' : this.wood.leaf[0]).multiplyScalar(this.wood.snow ? 1 : 1.5);
  }

  private paint(near: boolean) {
    const m = new THREE.MeshLambertMaterial();
    m.defines = near ? { NEAR_TREE: 1 } : {};
    m.customProgramCacheKey = () => (near ? 'tree-near' : 'tree-far');
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, haze, this.look);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', /* glsl */ `#include <common>
          attribute vec4 aTree; attribute vec3 aGrow; attribute float aLeaf;
          uniform float uReach; uniform float uNear;
          varying vec3 vTree; varying vec3 vTreeN; varying vec2 vLook;`)
        .replace('#include <beginnormal_vertex>', /* glsl */ `
          float away = distance(cameraPosition, aTree.xyz) * (0.88 + 0.24 * aGrow.z);
          #ifdef NEAR_TREE
            float size = step(away, uNear);
          #else
            float size = step(uNear, away) * (1.0 - smoothstep(uReach * 0.8, uReach, away));
          #endif
          float tc = cos(aGrow.x), ts = sin(aGrow.x);
          mat3 turn = mat3(tc, 0.0, -ts, 0.0, 1.0, 0.0, ts, 0.0, tc);
          vec3 objectNormal = turn * normal;`)
        .replace('#include <begin_vertex>', /* glsl */ `
          vec3 grown = turn * (position * vec3(aGrow.y, 1.0, aGrow.y)) * aTree.w;
          vec3 transformed = aTree.xyz + grown * size;
          vTree = grown + aGrow.z * 57.0; vTreeN = objectNormal; vLook = vec2(aLeaf, aGrow.z);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', /* glsl */ `#include <common>
          uniform vec3 uLeafA; uniform vec3 uLeafB; uniform float uSnow; uniform sampler2D uGrain;
          varying vec3 vTree; varying vec3 vTreeN; varying vec2 vLook;`)
        .replace('#include <color_fragment>', /* glsl */ `
          vec3 up = normalize(vTreeN);
          bool bark = vLook.x <= 0.0;
          float grain = 0.5;
          #ifdef NEAR_TREE
            // Tufts of leaves laid on from three sides: they catch the light one by one, and
            // leave gaps toward the outline so it is ragged.
            if (!bark) {
              vec3 w = normalize(cross(dFdx(vTree), dFdy(vTree))); w *= w; w *= w; w /= w.x + w.y + w.z;
              vec3 a = texture2D(uGrain, vTree.zy / 19.0).xyz, b = texture2D(uGrain, vTree.xz / 19.0).xyz, c = texture2D(uGrain, vTree.xy / 19.0).xyz;
              grain = clamp((a.z * w.x + b.z * w.y + c.z * w.z - 0.3) * 1.9, 0.0, 1.0);
              float rim = 1.0 - abs(dot(normalize((viewMatrix * vec4(up, 0.0)).xyz), normalize(vFogView)));
              if (grain < 0.08 + 0.62 * smoothstep(0.35, 0.95, rim)) discard;
              up = normalize(up - 1.1 * (vec3(0.0, a.y - 0.5, a.x - 0.5) * w.x + vec3(b.x - 0.5, 0.0, b.y - 0.5) * w.y + vec3(c.x - 0.5, c.y - 0.5, 0.0) * w.z) * 2.0);
            }
          #endif
          float open = vLook.x * (0.35 + 1.0 * grain);
          vec3 leaf = mix(uLeafA, uLeafB, fract(vLook.y * 7.3)) * (0.75 + 0.5 * fract(vLook.y * 13.7));
          leaf = mix(leaf * 0.35, leaf * vec3(1.45, 1.32, 0.95), smoothstep(0.15, 1.05, open));
          float snow = uSnow * smoothstep(0.42, 0.72, vLook.x * 0.75 + (grain - 0.5) * 0.8);
          leaf = mix(leaf, vec3(0.84, 0.9, 0.96) * (0.6 + 0.4 * grain), snow);
          diffuseColor.rgb = bark ? vec3(0.10, 0.075, 0.055) : leaf;`)
        .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(up, 0.0)).xyz);');
    };
    return m;
  }

  /** The painted patches, looked up as the ground shader does (0..1). */
  private patchy(u: number, v: number) {
    const n = this.softSize;
    const x = (u - Math.floor(u)) * n - 0.5;
    const y = (v - Math.floor(v)) * n - 0.5;
    const i = Math.floor(x);
    const j = Math.floor(y);
    const a = x - i;
    const b = y - j;
    const at = (p: number, q: number) => this.soft[(((q + n) % n) * n + ((p + n) % n)) * 4 + 3];
    return ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b) / 255;
  }

  /** Clear the woods in a circle; they are replanted to suit the new ground. */
  private fell(x: number, z: number, r: number) {
    for (const [key, p] of this.patches) {
      if (Math.abs(p.x + PATCH / 2 - x) > r + PATCH || Math.abs(p.z + PATCH / 2 - z) > r + PATCH) continue;
      this.drop(p);
      this.patches.delete(key);
    }
    if (r === Infinity) this.dress();
  }

  private drop(p: Patch) {
    for (const m of p.meshes) {
      this.group.remove(m.mesh);
      m.geo.dispose();
    }
  }

  private shape(kind: Kind, near: boolean) {
    const key = kind + near;
    let g = this.shapes.get(key);
    if (!g) this.shapes.set(key, (g = SHAPES[kind][near ? 'near' : 'far']().build()));
    return g;
  }

  private plant(cx: number, cz: number): Patch {
    const patch: Patch = { x: cx * PATCH, z: cz * PATCH, trees: [], meshes: [] };
    const { gap, thick, kinds, turn } = this.wood;
    const field = this.terrain.field;
    const r = dice((Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) + 11);
    const n = Math.floor(PATCH / gap);
    const step = PATCH / n;
    const found: Record<string, number[][]> = {};
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        // Always five rolls a spot, so one tree never moves another.
        const x = patch.x + (i + r()) * step;
        const z = patch.z + (j + r()) * step;
        const chance = r();
        const size = r();
        const tint = r();
        const patches = this.patchy(z / 870, x / 870);
        const woods = THREE.MathUtils.smoothstep(patches * 0.6 + this.patchy(x / 210, z / 210) * 0.4, 0.46, 0.58);
        if (woods < 0.25 || woods < chance * thick * 2) continue;
        const h = field.height(x, z);
        if (h < 16 || h > 560) continue;
        if (Math.hypot(field.height(x + 8, z) - h, field.height(x, z + 8) - h) > 8 * 0.72) continue;
        if (field.clearings.some((c) => c.level !== undefined && Math.hypot(x - c.x, z - c.z) < c.r * 0.7)) continue;
        // Smaller toward the edge of a wood and up the mountain.
        const kind = kinds[h + (tint - 0.5) * 160 + (patches - 0.5) * 300 > turn ? 1 : 0];
        const tall = (TALL[kind][0] + TALL[kind][1] * size) * (0.6 + 0.4 * woods) * (1 - 0.35 * THREE.MathUtils.smoothstep(h, 350, 560));
        (found[kind] ??= []).push([x, h - 0.8, z, tall, tint * 6.283 * 5, 0.85 + 0.4 * chance, tint]);
      }
    }
    for (const kind of Object.keys(found) as Kind[]) {
      const list = found[kind];
      // Shuffled, so that leaving some out thins the whole wood evenly.
      for (let i = list.length - 1; i > 0; i--) {
        const k = Math.floor(r() * (i + 1));
        [list[i], list[k]] = [list[k], list[i]];
      }
      const spots = new Float32Array(list.length * 4);
      const grow = new Float32Array(list.length * 3);
      const box = new THREE.Box3();
      const at = new THREE.Vector3();
      list.forEach((t, i) => {
        spots.set(t.slice(0, 4), i * 4);
        grow.set(t.slice(4), i * 3);
        box.expandByPoint(at.set(t[0], t[1], t[2])).expandByPoint(at.setY(t[1] + t[3]));
      });
      const aTree = new THREE.InstancedBufferAttribute(spots, 4);
      const aGrow = new THREE.InstancedBufferAttribute(grow, 3);
      patch.trees.push({ kind, spots });
      for (const near of [true, false]) {
        const base = this.shape(kind, near);
        const geo = new THREE.InstancedBufferGeometry();
        for (const name of ['position', 'normal', 'aLeaf']) geo.setAttribute(name, base.getAttribute(name));
        geo.setAttribute('aTree', aTree);
        geo.setAttribute('aGrow', aGrow);
        geo.instanceCount = Math.ceil(list.length * SHARE[this.level]);
        geo.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
        geo.boundingSphere.radius += 15;
        const mesh = new THREE.Mesh(geo, near ? this.near : this.far);
        mesh.matrixAutoUpdate = false;
        mesh.visible = false;
        this.group.add(mesh);
        patch.meshes.push({ mesh, geo, near, all: list.length });
      }
    }
    return patch;
  }

  /** Keep the woods around `pos` planted, a patch or so a frame, and choose what is drawn. */
  update(pos: THREE.Vector3, dt: number) {
    this.updateLeaves(dt);
    if (!this.level) return;
    const reach = REACH[this.level];
    const n = Math.ceil(reach / PATCH) + 1;
    const pcx = Math.floor(pos.x / PATCH);
    const pcz = Math.floor(pos.z / PATCH);
    // How far the nearest edge of a patch is.
    const gapTo = (x: number, z: number) => Math.hypot(Math.max(x - pos.x, 0, pos.x - x - PATCH), Math.max(z - pos.z, 0, pos.z - z - PATCH));
    const todo: [number, number, number][] = [];
    for (let z = pcz - n; z <= pcz + n; z++) {
      for (let x = pcx - n; x <= pcx + n; x++) {
        const d = gapTo(x * PATCH, z * PATCH);
        if (d < reach + 250 && !this.patches.has(`${x},${z}`)) todo.push([d, x, z]);
      }
    }
    todo.sort((a, b) => a[0] - b[0]);
    for (const [, x, z] of todo.slice(0, todo.length > 30 ? 4 : 1)) this.patches.set(`${x},${z}`, this.plant(x, z));
    for (const [key, p] of this.patches) {
      const d = gapTo(p.x, p.z);
      // Kept a good way past the edge, so turning about never replants.
      if (d > reach + 900) {
        this.drop(p);
        this.patches.delete(key);
      } else for (const m of p.meshes) {
        const ball = m.geo.boundingSphere!;
        const off = ball.center.distanceTo(pos);
        m.mesh.visible = m.near ? off - ball.radius < NEAR * 1.14 : off + ball.radius > NEAR * 0.88 && off - ball.radius < reach * 1.14;
      }
    }
  }

  /** Is the jet in the treetops? 0 clear, up to 1 deep in them. */
  brushing(pos: THREE.Vector3) {
    const p = this.level ? this.patches.get(`${Math.floor(pos.x / PATCH)},${Math.floor(pos.z / PATCH)}`) : undefined;
    let deep = 0;
    for (const { spots } of p?.trees ?? []) {
      const out = Math.ceil((spots.length / 4) * SHARE[this.level]) * 4;
      for (let i = 0; i < out; i += 4) {
        const over = spots[i + 1] + spots[i + 3] + REACHED - pos.y;
        if (over > 0 && Math.abs(spots[i] - pos.x) < BESIDE && Math.abs(spots[i + 2] - pos.z) < BESIDE) deep = Math.max(deep, Math.min(1, 0.25 + over / 22));
      }
    }
    return deep;
  }

  /** Leaves (or snow) thrown up around the jet, carried along a little way with it. */
  scatter(pos: THREE.Vector3, fwd: THREE.Vector3, speed: number, hard: number) {
    const r = this.roll;
    for (let k = Math.round(20 + 28 * hard); k > 0; k--) {
      const l = this.leaves[this.nextLeaf++ % LEAVES];
      l.pos.copy(pos).addScaledVector(fwd, 18 + r() * 34);
      l.pos.x += (r() - 0.5) * 26;
      l.pos.y += 1 - r() * 9;
      l.pos.z += (r() - 0.5) * 26;
      l.vel.copy(fwd).multiplyScalar(speed * (0.55 + 0.35 * r()));
      l.vel.x += (r() - 0.5) * 16;
      l.vel.y += 6 + r() * 14;
      l.vel.z += (r() - 0.5) * 16;
      l.rot.set(r() * 6, r() * 6, r() * 6);
      l.spin = 6 + r() * 14;
      l.size = 0.24 + r() * r() * 0.6;
      l.life = 0.7 + r() * 0.7;
    }
    this.flying = this.leafMesh.visible = true;
  }

  private updateLeaves(dt: number) {
    if (!this.flying) return;
    this.flying = false;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    this.leaves.forEach((l, i) => {
      if (l.life > 0) {
        l.life -= dt;
        l.pos.addScaledVector(l.vel, dt);
        l.vel.multiplyScalar(1 - Math.min(1, dt * 1.6));
        l.rot.x += l.spin * dt;
        l.rot.y += l.spin * 0.7 * dt;
        this.flying = true;
      }
      this.leafMesh.setMatrixAt(i, l.life > 0 ? m.compose(l.pos, q.setFromEuler(l.rot), s.setScalar(l.size)) : HIDDEN);
    });
    this.leafMesh.instanceMatrix.needsUpdate = true;
    this.leafMesh.visible = this.flying;
  }
}
