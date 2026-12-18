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
import { LockOn, Missiles, type Missile } from './missiles';

type GameState = 'title' | 'flight' | 'down' | 'over' | 'paused';

const START_LIVES = 3;
const START_MISSILES = 16;
const MAX_MISSILES = 24;
const START_FLARES = 8;
const MAX_FLARES = 12;
const MISSILE_DAMAGE = 40;
const COLLISION_DAMAGE = 50;
const RESPAWN_SHIELD = 3;

const canvas = document.getElementById('game') as HTMLCanvasElement;
const hudCanvas = document.getElementById('hud') as HTMLCanvasElement;
const titleEl = document.getElementById('title')!;
const pauseEl = document.getElementById('pause')!;
const overEl = document.getElementById('over')!;
const overScoreEl = document.getElementById('over-score')!;
const missileBtn = document.getElementById('btn-missile')!;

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
const missiles = new Missiles(scene, fx);
const lock = new LockOn();
const hud = new Hud(hudCanvas);
const sound = new Sound();

let state: GameState = 'title';
let stateBeforePause: GameState = 'flight';
let score = 0;
let wave = 0;
let message = '';
let messageAlpha = 0;
let nextWaveIn = 0;
let hitMarker = 0;
let shake = 0;
let time = 0;

let armor = 100;
let lives = START_LIVES;
let missilesLeft = START_MISSILES;
let flaresLeft = START_FLARES;
let shield = 0; // respawn invulnerability, seconds
let damageFlash = 0;
let downTimer = 0;
let deathSpin = 0;
let missileSide = 1;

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
  fx.setViewport(h * dpr, camera.fov);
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
  missiles.clear();
  lock.reset();
  score = 0;
  wave = 0;
  armor = 100;
  lives = START_LIVES;
  missilesLeft = START_MISSILES;
  flaresLeft = START_FLARES;
  shield = 0;
  damageFlash = 0;
  nextWaveIn = 1.2;
  flash('GET READY');
  state = 'flight';
  titleEl.hidden = true;
  overEl.hidden = true;
}

function destroyEnemy(e: Enemy, points: number) {
  e.alive = false;
  e.mesh.visible = false;
  fx.explode(e.pos, e.dir.clone().multiplyScalar(e.speed));
  sound.explosion();
  score += points;
  shake = Math.max(shake, 160 / Math.max(200, e.pos.distanceTo(player.pos)));
  if (lock.target === e) lock.reset();
}

function onGunHit(e: Enemy, at: THREE.Vector3) {
  e.hp--;
  e.flash = 0.12;
  hitMarker = 0.25;
  fx.spark(at);
  sound.hit();
  if (e.hp <= 0) destroyEnemy(e, 100 * wave);
}

function damagePlayer(amount: number) {
  if (shield > 0 || state !== 'flight') return;
  armor -= amount;
  damageFlash = 0.8;
  shake = Math.max(shake, 1.2);
  sound.damage();
  if (armor <= 0) die();
}

function die() {
  armor = 0;
  state = 'down';
  downTimer = 3.2;
  deathSpin = 0;
  lives--;
  fx.explode(player.pos, player.fwd.clone().multiplyScalar(player.speed * 0.3));
  sound.explosion();
  missiles.clear('enemy');
  lock.reset();
  flash('SHOT DOWN', 3);
}

function respawn() {
  armor = 100;
  flaresLeft = Math.max(flaresLeft, START_FLARES);
  shield = RESPAWN_SHIELD;
  player.pos.y = Math.max(player.pos.y, 700);
  player.pitch = 0;
  player.roll = 0;
  // Give the pilot room: nobody parked right on their nose.
  for (const e of enemies.list) {
    if (e.alive && e.pos.distanceTo(player.pos) < 1500) {
      e.pos.addScaledVector(player.fwd, 2500);
      e.dir.subVectors(player.pos, e.pos).normalize();
      e.fireCooldown = 5 + Math.random() * 4;
    }
  }
  state = 'flight';
  flash(lives === 1 ? 'LAST JET' : `${lives} JETS LEFT`);
}

function gameOver() {
  state = 'over';
  enemies.clear();
  guns.clear();
  missiles.clear();
  overScoreEl.textContent = `SCORE ${score}  ·  WAVE ${wave}`;
  overEl.hidden = false;
  sound.tones(0, false, false);
}

const missileEvents = {
  killEnemy: (e: Enemy) => {
    hitMarker = 0.35;
    destroyEnemy(e, 150 * wave);
  },
  hitPlayer: (m: Missile) => {
    fx.explode(m.pos, player.fwd.clone().multiplyScalar(player.speed));
    damagePlayer(MISSILE_DAMAGE);
  },
  burst: (at: THREE.Vector3) => fx.spark(at),
};

function enemyTryFire(e: Enemy) {
  if (state !== 'flight' || shield > 0) return false;
  if (missiles.activeEnemyMissiles() >= Math.min(3, 1 + Math.floor(wave / 2))) return false;
  if (!missiles.fireEnemy(e)) return false;
  sound.launch();
  return true;
}

// ---- start / pause ----
function beginFromGesture() {
  sound.unlock();
  const el = document.documentElement;
  if (matchMedia('(pointer: coarse)').matches && el.requestFullscreen && !document.fullscreenElement) {
    el.requestFullscreen({ navigationUI: 'hide' })
      .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
      .catch(() => {});
  }
  startGame();
}
titleEl.addEventListener('pointerup', beginFromGesture);
overEl.addEventListener('pointerup', beginFromGesture);
addEventListener('keydown', (e) => {
  if ((state === 'title' || state === 'over') && (e.code === 'Enter' || (state === 'title' && e.code === 'Space'))) {
    beginFromGesture();
  } else if (e.code === 'Escape' || e.code === 'KeyP') {
    if (state === 'paused') resume();
    else pause();
  }
});
function pause() {
  if (state !== 'flight' && state !== 'down') return;
  stateBeforePause = state;
  state = 'paused';
  pauseEl.hidden = false;
  sound.suspend();
}
function resume() {
  state = stateBeforePause;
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
  const wantMissile = input.takeMissile();
  const wantFlare = input.takeFlare();

  if (state === 'title' || state === 'over') {
    // Attract mode: a slow, lazy turn over the ocean.
    attract.x = 0.35 + Math.sin(time * 0.2) * 0.15;
    attract.y = Math.sin(time * 0.3) * 0.15;
    player.update(dt, attract);
  } else {
    const flying = state === 'flight';
    if (flying) player.update(dt, input);
    enemies.update(dt, player, wave, enemyTryFire);

    if (flying) {
      lock.update(dt, player, enemies.list);
      const fired = guns.update(dt, input.fire, player, enemies.list, onGunHit);
      if (fired) sound.gun();

      if (wantMissile) {
        if (missilesLeft > 0) {
          missiles.firePlayer(player, lock.locked ? lock.target : null, missileSide);
          missileSide = -missileSide;
          missilesLeft--;
          sound.launch();
        } else flash('NO MISSILES', 1.2);
      }
      if (wantFlare) {
        if (flaresLeft > 0) {
          missiles.dropFlares(player);
          flaresLeft--;
          sound.flare();
        } else flash('NO FLARES', 1.2);
      }

      // Mid-air collisions.
      for (const e of enemies.list) {
        if (e.alive && shield <= 0 && e.pos.distanceToSquared(player.pos) < 24 * 24) {
          destroyEnemy(e, 0);
          damagePlayer(COLLISION_DAMAGE);
        }
      }
    } else {
      guns.update(dt, false, player, enemies.list, onGunHit);
    }
    missiles.update(dt, player, flying, enemies.list, missileEvents);
    if (missiles.shaken > 0) {
      score += 50 * missiles.shaken * Math.max(1, wave);
      missiles.shaken = 0;
      flash('EVADED', 1.2);
    }

    if (state === 'down') {
      downTimer -= dt;
      deathSpin += dt * 0.9;
      if (downTimer <= 0) {
        if (lives > 0) respawn();
        else gameOver();
      }
    }

    if (state === 'flight' && enemies.aliveCount === 0) {
      if (nextWaveIn <= 0) {
        nextWaveIn = 2.5;
        missilesLeft = Math.min(MAX_MISSILES, missilesLeft + 4);
        flaresLeft = Math.min(MAX_FLARES, flaresLeft + 2);
        armor = Math.min(100, armor + 20);
        flash(`WAVE ${wave} CLEAR · REARMED`);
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

  shield = Math.max(0, shield - dt);
  damageFlash = Math.max(0, damageFlash - dt);
  const threats = state === 'flight' ? missiles.threats() : [];
  if (state === 'flight') sound.tones(lock.target ? lock.progress : 0, lock.locked, threats.length > 0);
  else sound.tones(0, false, false);
  sound.engine(player.speed, player.boosting, state === 'flight');
  missileBtn.classList.toggle('ready', state === 'flight' && lock.locked);
  fx.update(dt);

  // Camera = cockpit.
  camera.position.copy(player.pos);
  camera.quaternion.copy(player.quat);
  if (state === 'down') {
    camera.rotateZ(deathSpin);
    camera.rotateX(-deathSpin * 0.35);
  }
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
  if (state === 'down') {
    hud.drawMessage(message, messageAlpha);
  } else if (state === 'flight') {
    hud.draw({
      player, enemies: enemies.list, camera, score, wave, message, messageAlpha, firing: input.fire, hitMarker,
      lockTarget: state === 'flight' ? lock.target : null,
      lockProgress: lock.progress,
      locked: lock.locked,
      threats,
      armor,
      lives,
      missiles: missilesLeft,
      flares: flaresLeft,
      damageFlash,
    });
  } else {
    hud.clear();
  }
}
requestAnimationFrame(frame);

if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__bh = {
    player, enemies, missiles, lock, fx,
    get: () => ({ state, score, wave, armor, lives, missilesLeft, flaresLeft, shield }),
    setArmor: (a: number) => (armor = a),
  };
}
