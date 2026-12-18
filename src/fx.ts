import * as THREE from 'three';

function radialTexture(stops: [number, string][]) {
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
  }

  explode(pos: THREE.Vector3, carry: THREE.Vector3) {
    const v = new THREE.Vector3();
    for (let i = 0; i < 7; i++) {
      v.randomDirection().multiplyScalar(25 + Math.random() * 30).addScaledVector(carry, 0.35);
      this.emit(this.fire, pos, v, 0.7 + Math.random() * 0.5, 8, 45 + Math.random() * 25, 1);
    }
    for (let i = 0; i < 4; i++) {
      v.randomDirection().multiplyScalar(10).addScaledVector(carry, 0.2);
      v.y += 6;
      this.emit(this.smoke, pos, v, 2.5 + Math.random(), 20, 90, 0.75);
    }
  }

  spark(pos: THREE.Vector3) {
    this.emit(this.fire, pos, new THREE.Vector3(), 0.18, 6, 14, 0.9);
  }

  update(dt: number) {
    for (const list of [this.fire, this.smoke]) {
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
