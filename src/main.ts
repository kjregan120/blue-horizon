import * as THREE from 'three';
import './style.css';
import { Input } from './input';
import { World } from './world';
import { Player } from './player';
import { Enemies, type Enemy } from './enemies';
import { Guns } from './weapons';
import { Effects } from './fx';
import { Hud, readSafeArea } from './hud';
import { Sound } from './audio';

type GameState = 'title' | 'flight' | 'paused';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const hudCanvas = document.getElementById('hud') as HTMLCanvasElement;
const titleEl = document.getElementById('title')!;
const pauseEl = document.getElementById('pause')!;

const lowEnd = (navigator.hardwareConcurrency ?? 8) <= 4;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: devicePixelRatio < 2, powerPreference: 'high-performance' });
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 1, 14000);

const input = new Input();
const world = new World(scene);
const player = new Player();
const enemies = new Enemies(scene);
const guns = new Guns(scene);
const fx = new Effects(scene);
const hud = new Hud(hudCanvas);
const sound = new Sound();

let state: GameState = 'title';
let score = 0;
let wave = 0;
let message = '';
let messageAlpha = 0;
let nextWaveIn = 0;
let hitMarker = 0;
let shake = 0;
let time = 0;

function resize() {
  const w = innerWidth;
  const h = innerHeight;
  const dpr = Math.min(devicePixelRatio, lowEnd ? 1.25 : 1.75);
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // Keep a usable horizontal view on narrow screens.
  camera.fov = w / h < 1.3 ? 72 : 62;
  camera.updateProjectionMatrix();
  readSafeArea();
  hud.resize(w, h, Math.min(devicePixelRatio, 2));
}
addEventListener('resize', resize);
resize();

function flash(text: string, seconds = 2.2) {
  message = text;
  messageAlpha = seconds;
}

function startGame() {
  player.reset();
  enemies.clear();
  guns.clear();
  score = 0;
  wave = 0;
  nextWaveIn = 1.2;
  flash('GET READY');
  state = 'flight';
  titleEl.hidden = true;
}

function onHit(e: Enemy, at: THREE.Vector3) {
  e.hp--;
  e.flash = 0.12;
  hitMarker = 0.25;
  fx.spark(at);
  sound.hit();
  if (e.hp <= 0) {
    e.alive = false;
    e.mesh.visible = false;
    fx.explode(e.pos, e.dir.clone().multiplyScalar(e.speed));
    sound.explosion();
    score += 100 * wave;
    shake = Math.max(shake, 160 / Math.max(200, e.pos.distanceTo(player.pos)));
  }
}

// ---- start / pause ----
titleEl.addEventListener('pointerup', () => {
  sound.unlock();
  const el = document.documentElement;
  if (matchMedia('(pointer: coarse)').matches && el.requestFullscreen) {
    el.requestFullscreen({ navigationUI: 'hide' })
      .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
      .catch(() => {});
  }
  startGame();
});
addEventListener('keydown', (e) => {
  if (state === 'title' && (e.code === 'Enter' || e.code === 'Space')) {
    sound.unlock();
    startGame();
  } else if (e.code === 'Escape' || e.code === 'KeyP') {
    if (state === 'flight') pause();
    else if (state === 'paused') resume();
  }
});
function pause() {
  if (state !== 'flight') return;
  state = 'paused';
  pauseEl.hidden = false;
  sound.suspend();
}
function resume() {
  state = 'flight';
  pauseEl.hidden = true;
  sound.resume();
  last = performance.now();
}
pauseEl.addEventListener('pointerup', resume);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
});

// ---- loop ----
const attract = { x: 0, y: 0, boost: false };
let last = performance.now();

function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (state === 'paused') return;
  time += dt;

  input.update(dt);

  if (state === 'title') {
    // Attract mode: a slow, lazy turn over the ocean.
    attract.x = 0.35 + Math.sin(time * 0.2) * 0.15;
    attract.y = Math.sin(time * 0.3) * 0.15;
    player.update(dt, attract);
  } else {
    player.update(dt, input);
    enemies.update(dt, player);
    const fired = guns.update(dt, input.fire, player, enemies.list, onHit);
    if (fired) sound.gun();

    if (enemies.aliveCount === 0) {
      if (nextWaveIn <= 0) {
        nextWaveIn = wave === 0 ? 0.01 : 2.5;
        if (wave > 0) flash(`WAVE ${wave} CLEAR`);
      }
      nextWaveIn -= dt;
      if (nextWaveIn <= 0) {
        wave++;
        enemies.spawnWave(Math.min(2 + wave, 12), player, wave);
        flash(`WAVE ${wave}`);
        nextWaveIn = 0;
      }
    }
  }
  sound.engine(player.speed, player.boosting, state === 'flight');
  fx.update(dt);

  // Camera = cockpit.
  camera.position.copy(player.pos);
  camera.quaternion.copy(player.quat);
  shake = Math.max(0, shake - dt * 2);
  const buzz = shake + (player.boosting ? 0.04 : 0);
  if (buzz > 0) {
    camera.rotateX((Math.random() - 0.5) * 0.01 * buzz);
    camera.rotateY((Math.random() - 0.5) * 0.01 * buzz);
  }
  world.update(time, camera, -player.roll);

  renderer.render(scene, camera);

  messageAlpha = Math.max(0, messageAlpha - dt);
  hitMarker = Math.max(0, hitMarker - dt);
  if (state === 'flight') {
    hud.draw({ player, enemies: enemies.list, camera, score, wave, message, messageAlpha, firing: input.fire, hitMarker });
  } else {
    hud.clear();
  }
}
requestAnimationFrame(frame);

if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__bh = { player, enemies, getScore: () => score };
}
