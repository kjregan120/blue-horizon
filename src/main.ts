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
import { Boss } from './props';
import { Approach, Refuel } from './ops';
import { LOADOUTS, MISSIONS, type Loadout, type Mission } from './missions';
import { Terrain } from './terrain';

type GameState = 'title' | 'loadout' | 'flight' | 'down' | 'over' | 'results' | 'paused';
/** Where we are inside a mission while flying. */
type Phase = 'leg' | 'tanker' | 'boss' | 'approach';

const START_LIVES = 3;
const START_FLARES = 8;
const MAX_FLARES = 12;
const MISSILE_DAMAGE = 40;
const COLLISION_DAMAGE = 50;
const TERRAIN_DAMAGE = 30;
const RESPAWN_SHIELD = 3;
const FUEL_BURN = 0.45; // % per second at cruise; boost burns double
const BOSS_BONUS = 5000;
const REFUEL_BONUS = 500;
const LANDING_BONUS: Record<string, number> = { A: 3000, B: 2000, C: 1000, D: 500 };
const BEST_KEY = 'blue-horizon-best';

const $ = (id: string) => document.getElementById(id)!;
const canvas = $('game') as HTMLCanvasElement;
const hudCanvas = $('hud') as HTMLCanvasElement;
const titleEl = $('title');
const bestEl = $('best');
const loadoutEl = $('loadout');
const pauseEl = $('pause');
const overEl = $('over');
const overScoreEl = $('over-score');
const resultsEl = $('results');
const fadeEl = $('fade');
const touchEl = $('touch');
const missileBtn = $('btn-missile');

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
const boss = new Boss(scene, fx);
const refuel = new Refuel(scene);
const approach = new Approach(scene);
const terrain = new Terrain(scene);
const groundAt = (x: number, z: number) => terrain.ground(x, z);
player.ground = enemies.ground = missiles.ground = guns.ground = groundAt;
/** Missions start out over open water, near the fleet. */
const HOME_CLEARING = 2600;
terrain.addClearing(0, 0, HOME_CLEARING);
terrain.update(player.pos, Infinity);

let state: GameState = 'title';
let stateBeforePause: GameState = 'flight';
let phase: Phase = 'leg';
let mission: Mission = MISSIONS[0];
let missionIndex = 0;
let loadout: Loadout = LOADOUTS[1];
/** Everything guns, missiles, lock-on and the HUD can shoot at. */
let targets: Enemy[] = enemies.list;

let score = 0;
let wave = 0; // overall difficulty, counts up through the mission
let leg = 0;
let legWave = 0;
let waveCleared = true;
let message = '';
let messageAlpha = 0;
let nextWaveIn = 0;
let hitMarker = 0;
let shake = 0;
let time = 0;

let armor = 100;
let fuel = 100;
let lives = START_LIVES;
let missilesLeft = 0;
let flaresLeft = START_FLARES;
let shield = 0; // respawn invulnerability, seconds
let damageFlash = 0;
let downTimer = 0;
let deathSpin = 0;
let missileSide = 1;
let scrapeCool = 0;

// Mission tally for the results screen.
let kills = 0;
let refueled = false;
let bossSunk = false;

// Timed hand-offs between phases, and the black fade used for cuts.
let afterT = 0;
let afterFn: (() => void) | null = null;
let fade = 0;
let fadeDir = 0;
let fadeThen: (() => void) | null = null;
let overlayShownAt = 0;

function later(seconds: number, fn: () => void) {
  afterT = seconds;
  afterFn = fn;
}
/** A hand-off is queued or the screen is fading out: don't start another. */
const busy = () => afterFn !== null || fadeDir > 0;
function cut(then: () => void) {
  fadeThen = then;
  fadeDir = 1;
}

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

function best() {
  return Number(localStorage.getItem(BEST_KEY) ?? 0) || 0;
}
function showBest() {
  const b = best();
  bestEl.textContent = b > 0 ? `BEST ${b}` : '';
}
showBest();

function showOverlay(el: HTMLElement) {
  for (const o of [titleEl, loadoutEl, overEl, resultsEl]) o.hidden = o !== el;
  overlayShownAt = performance.now();
}
/** Ignore taps that arrive right after an overlay appears (a thumb still on a button). */
const overlayReady = (ms = 400) => performance.now() - overlayShownAt > ms;

// ---------------------------------------------------------------- mission flow

function clearCombat() {
  enemies.clear();
  guns.clear();
  missiles.clear();
  lock.reset();
}

function showLoadout(newCampaign: boolean) {
  if (newCampaign) {
    missionIndex = 0;
    score = 0;
    lives = START_LIVES;
  }
  mission = MISSIONS[missionIndex];
  $('lo-mission').textContent = `MISSION ${missionIndex + 1} · ${mission.name}`;
  $('lo-brief').textContent = mission.briefing;
  approach.end();
  boss.hide();
  refuel.end();
  clearCombat();
  state = 'loadout';
  showOverlay(loadoutEl);
}

function startMission(pick: Loadout) {
  loadout = pick;
  missiles.playerSpec = pick.spec;
  lock.configure(pick.cone, pick.range, pick.lockTime);
  player.reset();
  clearCombat();
  boss.hide();
  approach.end();
  refuel.end();
  terrain.clearClearings();
  terrain.addClearing(0, 0, HOME_CLEARING);
  terrain.update(player.pos, Infinity);
  targets = enemies.list;
  wave = 0;
  leg = 0;
  legWave = 0;
  waveCleared = true;
  nextWaveIn = 1.5;
  armor = 100;
  fuel = 100;
  missilesLeft = pick.count;
  flaresLeft = START_FLARES;
  shield = 0;
  damageFlash = 0;
  kills = 0;
  refueled = bossSunk = false;
  afterFn = null;
  phase = 'leg';
  state = 'flight';
  flash(`MISSION ${missionIndex + 1} · ${mission.name}`, 2.6);
  for (const o of [titleEl, loadoutEl, overEl, resultsEl]) o.hidden = true;
}

function updateLeg(dt: number) {
  if (enemies.aliveCount > 0 || busy()) return;
  const waves = mission.legs[leg];
  if (!waveCleared) {
    waveCleared = true;
    armor = Math.min(100, armor + 20);
    flaresLeft = Math.min(MAX_FLARES, flaresLeft + 1);
    if (legWave >= waves.length) {
      if (leg < mission.legs.length - 1) {
        flash('SKIES CLEAR · TANKER AHEAD', 3);
        later(2.6, () => cut(startRefuel));
      } else {
        flash('SKIES CLEAR · TARGET AHEAD', 3);
        later(1.8, startBoss);
      }
      return;
    }
    flash('WAVE CLEAR');
    nextWaveIn = 2.5;
  }
  nextWaveIn -= dt;
  if (nextWaveIn <= 0) {
    wave++;
    enemies.spawnWave(waves[legWave], player, wave);
    legWave++;
    waveCleared = false;
    flash(`WAVE ${legWave} OF ${waves.length}`);
  }
}

function startRefuel() {
  clearCombat();
  phase = 'tanker';
  // The tanker holds an altitude that clears every ridge along its track.
  let high = 0;
  for (let d = 0; d < 10000; d += 300) {
    high = Math.max(high, terrain.ground(player.pos.x - Math.sin(player.heading) * d, player.pos.z - Math.cos(player.heading) * d));
  }
  refuel.begin(player, high + 350);
  terrain.update(player.pos, Infinity);
  flash('JOIN THE TANKER', 2.5);
}

function updateRefuel(dt: number) {
  fuel = Math.min(100, fuel + refuel.update(dt, input, player));
  if (busy()) return;
  if (fuel >= 100) {
    refueled = true;
    score += REFUEL_BONUS;
    flash(`TANKS FULL  +${REFUEL_BONUS}`, 2.5);
    later(1.8, () => cut(endRefuel));
  } else if (refuel.timeLeft <= 0) {
    flash('TANKER LEAVING · PRESS ON', 2.5);
    later(1.8, () => cut(endRefuel));
  }
}

function endRefuel() {
  refuel.end();
  player.setPose(player.pos, player.heading, 0, 0, 210);
  phase = 'leg';
  leg++;
  legWave = 0;
  waveCleared = true;
  nextWaveIn = 2;
  armor = Math.min(100, armor + 30);
  flaresLeft = Math.max(flaresLeft, START_FLARES);
  flash(`LEG ${leg + 1}`);
}

function startBoss() {
  phase = 'boss';
  // Find open water ahead for the ship; carve a bay if there's none.
  let spot: [number, number] | null = null;
  search: for (const dist of [5200, 4400, 6000, 3600]) {
    for (const off of [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9]) {
      const a = player.heading + off;
      const x = player.pos.x - Math.sin(a) * dist;
      const z = player.pos.z - Math.cos(a) * dist;
      if (terrain.field.isOpenWater(x, z, 500)) {
        spot = [x, z];
        break search;
      }
    }
  }
  if (!spot) {
    spot = [player.pos.x - Math.sin(player.heading) * 5200, player.pos.z - Math.cos(player.heading) * 5200];
    terrain.addClearing(spot[0], spot[1], 1700);
  }
  boss.spawn(player, mission.bossHp, spot[0], spot[1]);
  targets = enemies.list.concat(boss.e);
  wave++;
  enemies.spawnWave(mission.escorts, player, wave);
  flash('DESTROYER AHEAD · SINK IT', 3);
}

function damageBoss(amount: number) {
  if (!boss.alive) return;
  boss.e.hp -= amount;
  boss.e.flash = 0.15;
  if (boss.e.hp > 0) return;
  boss.destroy();
  bossSunk = true;
  score += BOSS_BONUS;
  shake = Math.max(shake, 1.5);
  sound.explosion();
  fx.explode(boss.e.pos, boss.e.dir);
  if (lock.target === boss.e) lock.reset();
  flash(`TARGET DESTROYED  +${BOSS_BONUS}`, 3.5);
  later(5, () => cut(startApproach));
}

function startApproach() {
  clearCombat();
  boss.hide();
  targets = enemies.list;
  phase = 'approach';
  approach.begin(player);
  // Open sea around the carrier and the whole approach path.
  const mid = approach.pathPoint(600, new THREE.Vector3());
  terrain.addClearing(mid.x, mid.z, 1800);
  terrain.update(player.pos, Infinity);
  flash('CARRIER IN SIGHT · CALL THE BALL', 3);
}

function updateApproach(dt: number) {
  const before = approach.outcome;
  approach.update(dt, input, player);
  if (before !== 'flying' || approach.outcome === 'flying') return;
  if (approach.outcome === 'crash') {
    die(approach.reason);
    return;
  }
  if (approach.outcome === 'trap') {
    flash(`TRAPPED · GRADE ${approach.grade}`, 3);
    shake = 0.8;
  } else flash('BOLTER · NO WIRE', 3);
  later(3, showResults);
}

function showResults() {
  state = 'results';
  sound.tones(0, false, false);
  const grade = approach.grade || 'CRASH';
  const landBonus = LANDING_BONUS[grade] ?? 0;
  score += landBonus;
  const isBest = score > best();
  if (isBest) localStorage.setItem(BEST_KEY, String(score));
  showBest();
  const last = missionIndex >= MISSIONS.length - 1;
  const rows: [string, string][] = [
    ['Bandits downed', String(kills)],
    ['Tanker', refueled ? `FULL  +${REFUEL_BONUS}` : 'MISSED'],
    ['Destroyer', bossSunk ? `SUNK  +${BOSS_BONUS}` : '—'],
    ['Landing', grade === 'CRASH' ? 'CRASHED' : grade === 'BOLTER' ? 'BOLTER' : `GRADE ${grade}  +${landBonus}`],
  ];
  $('rs-title').textContent = `MISSION ${missionIndex + 1} COMPLETE`;
  $('rs-rows').innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
  $('rs-score').textContent = `SCORE ${score}${isBest ? '  ·  NEW BEST' : ''}`;
  $('rs-next').textContent = last ? 'TAP TO CONTINUE' : 'TAP FOR NEXT MISSION';
  showOverlay(resultsEl);
}

function leaveResults() {
  if (missionIndex < MISSIONS.length - 1) {
    missionIndex++;
    showLoadout(false);
  } else {
    approach.end();
    player.reset();
    state = 'title';
    showOverlay(titleEl);
  }
}

// ---------------------------------------------------------------- combat

function destroyEnemy(e: Enemy, points: number) {
  e.alive = false;
  e.mesh.visible = false;
  fx.explode(e.pos, e.dir.clone().multiplyScalar(e.speed));
  sound.explosion();
  score += points;
  kills++;
  shake = Math.max(shake, 160 / Math.max(200, e.pos.distanceTo(player.pos)));
  if (lock.target === e) lock.reset();
}

function onGunHit(e: Enemy, at: THREE.Vector3) {
  e.flash = 0.12;
  hitMarker = 0.25;
  fx.spark(at);
  sound.hit();
  if (e.boss) damageBoss(1);
  else if (--e.hp <= 0) destroyEnemy(e, 100 * wave);
}

function damagePlayer(amount: number) {
  if (shield > 0 || state !== 'flight') return;
  armor -= amount;
  damageFlash = 0.8;
  shake = Math.max(shake, 1.2);
  sound.damage();
  if (armor <= 0) die('SHOT DOWN');
}

function die(reason: string) {
  armor = 0;
  state = 'down';
  downTimer = 3.2;
  deathSpin = 0;
  lives--;
  fx.explode(player.pos, player.fwd.clone().multiplyScalar(player.speed * 0.3));
  sound.explosion();
  missiles.clear('enemy');
  lock.reset();
  flash(reason, 3);
}

function respawn() {
  armor = 100;
  fuel = Math.max(fuel, 50);
  flaresLeft = Math.max(flaresLeft, START_FLARES);
  shield = RESPAWN_SHIELD;
  player.pos.y = Math.max(player.pos.y, 700, terrain.ground(player.pos.x, player.pos.z) + 500);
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
  clearCombat();
  boss.hide();
  approach.end();
  refuel.end();
  afterFn = null;
  if (score > best()) localStorage.setItem(BEST_KEY, String(score));
  showBest();
  overScoreEl.textContent = `SCORE ${score}`;
  showOverlay(overEl);
  sound.tones(0, false, false);
}

const missileEvents = {
  hitEnemy: (e: Enemy) => {
    hitMarker = 0.35;
    if (e.boss) {
      fx.explode(e.pos.clone().setY(18), e.dir);
      sound.explosion();
      damageBoss(loadout.bossDamage);
    } else destroyEnemy(e, 150 * wave);
  },
  hitPlayer: (m: Missile) => {
    fx.explode(m.pos, player.fwd.clone().multiplyScalar(player.speed));
    damagePlayer(MISSILE_DAMAGE);
  },
  burst: (at: THREE.Vector3) => fx.spark(at),
};

function enemyTryFire(e: Enemy, dir?: THREE.Vector3) {
  if (state !== 'flight' || shield > 0) return false;
  if (missiles.activeEnemyMissiles() >= Math.min(3, 1 + Math.floor(wave / 2))) return false;
  if (!missiles.fireEnemy(e, dir)) return false;
  sound.launch();
  return true;
}

// ---------------------------------------------------------------- overlays and input

/** First tap: unlock audio, go fullscreen and landscape on phones. */
function wakeFromGesture() {
  sound.unlock();
  const el = document.documentElement;
  if (matchMedia('(pointer: coarse)').matches && el.requestFullscreen && !document.fullscreenElement) {
    el.requestFullscreen({ navigationUI: 'hide' })
      .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
      .catch(() => {});
  }
}

titleEl.addEventListener('pointerup', () => {
  wakeFromGesture();
  showLoadout(true);
});
overEl.addEventListener('pointerup', () => {
  if (!overlayReady(800)) return;
  wakeFromGesture();
  showLoadout(true);
});
resultsEl.addEventListener('pointerup', () => {
  if (overlayReady(1200)) leaveResults();
});
for (const btn of loadoutEl.querySelectorAll<HTMLButtonElement>('button[data-loadout]')) {
  btn.addEventListener('pointerup', () => {
    if (!overlayReady()) return;
    wakeFromGesture();
    startMission(LOADOUTS[Number(btn.dataset.loadout)]);
  });
}

addEventListener('keydown', (e) => {
  if (e.repeat) return;
  const go = e.code === 'Enter' || e.code === 'Space';
  if (state === 'title' && go) {
    wakeFromGesture();
    showLoadout(true);
  } else if (state === 'over' && go && overlayReady(800)) {
    showLoadout(true);
  } else if (state === 'results' && go && overlayReady(1200)) {
    leaveResults();
  } else if (state === 'loadout' && /^Digit[123]$/.test(e.code)) {
    wakeFromGesture();
    startMission(LOADOUTS[Number(e.code.slice(5)) - 1]);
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

// Fill the loadout cards from the data.
{
  const bars = (n: number) => '▮'.repeat(n) + '<i>' + '▮'.repeat(5 - n) + '</i>';
  loadoutEl.querySelectorAll<HTMLButtonElement>('button[data-loadout]').forEach((btn) => {
    const l = LOADOUTS[Number(btn.dataset.loadout)];
    btn.innerHTML =
      `<span class="lo-key">${Number(btn.dataset.loadout) + 1}</span>` +
      `<b>${l.name}</b><small>${l.kind}</small>` +
      `<span class="lo-count">×${l.count}</span>` +
      `<span class="lo-bars">RANGE ${bars(l.bars.range)}<br>AGILE ${bars(l.bars.agility)}<br>LOAD&nbsp; ${bars(l.bars.load)}</span>` +
      `<span class="lo-blurb">${l.blurb}</span>`;
  });
}

// ---------------------------------------------------------------- loop

const attract = { x: 0, y: 0, boost: false };
const drogue = new THREE.Vector3();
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

  if (afterFn) {
    afterT -= dt;
    if (afterT <= 0) {
      const fn = afterFn;
      afterFn = null;
      fn();
    }
  }

  if (state === 'title' || state === 'over' || state === 'loadout') {
    // Attract mode: a slow, lazy turn over the ocean.
    attract.x = 0.35 + Math.sin(time * 0.2) * 0.15;
    attract.y = Math.sin(time * 0.3) * 0.15;
    player.update(dt, attract);
  } else if (state === 'results') {
    // Parked on deck (or wherever the mission ended) behind the scoreboard.
  } else {
    const flying = state === 'flight';
    const combat = phase === 'leg' || phase === 'boss';

    if (phase === 'tanker') {
      if (flying) updateRefuel(dt);
    } else if (phase === 'approach') {
      if (flying) updateApproach(dt);
    } else if (flying) {
      player.update(dt, input);
      fuel -= dt * FUEL_BURN * (player.boosting ? 2 : 1);
      if (fuel <= 0) {
        fuel = 0;
        die('FLAMEOUT');
      }
    }

    if (combat) {
      enemies.update(dt, player, wave, enemyTryFire);
      if (phase === 'boss') boss.update(dt, player, enemyTryFire, (x, z) => terrain.height(x, z));
    }

    if (flying && combat) {
      lock.update(dt, player, targets);
      const fired = guns.update(dt, input.fire, player, targets, onGunHit);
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

      // Clipping the ground costs armor; the jet bounces clear.
      scrapeCool = Math.max(0, scrapeCool - dt);
      if (player.scraped && scrapeCool <= 0) {
        scrapeCool = 1.2;
        fx.spark(player.pos);
        flash('TERRAIN', 1.2);
        damagePlayer(TERRAIN_DAMAGE);
      }

      // Mid-air collisions.
      for (const e of enemies.list) {
        if (e.alive && shield <= 0 && e.pos.distanceToSquared(player.pos) < 24 * 24) {
          destroyEnemy(e, 0);
          damagePlayer(COLLISION_DAMAGE);
        }
      }
    } else {
      guns.update(dt, false, player, targets, onGunHit);
    }
    missiles.update(dt, player, flying, targets, missileEvents);
    if (missiles.shaken > 0) {
      score += 50 * missiles.shaken * Math.max(1, wave);
      missiles.shaken = 0;
      flash('EVADED', 1.2);
    }

    if (state === 'down') {
      downTimer -= dt;
      deathSpin += dt * 0.9;
      if (downTimer <= 0) {
        if (lives <= 0) gameOver();
        else if (phase === 'approach') showResults();
        else respawn();
      }
    }

    if (state === 'flight' && phase === 'leg') updateLeg(dt);
  }

  // Fades for scene cuts.
  if (fadeDir > 0) {
    fade = Math.min(1, fade + dt * 2.4);
    if (fade >= 1) {
      const fn = fadeThen;
      fadeThen = null;
      fadeDir = -1;
      fn?.();
    }
  } else if (fadeDir < 0) {
    fade = Math.max(0, fade - dt * 1.6);
    if (fade <= 0) fadeDir = 0;
  }
  fadeEl.style.opacity = String(fade);

  const combatHud = state === 'flight' && (phase === 'leg' || phase === 'boss');
  shield = Math.max(0, shield - dt);
  damageFlash = Math.max(0, damageFlash - dt);
  const threats = combatHud ? missiles.threats() : [];
  if (combatHud) sound.tones(lock.target ? lock.progress : 0, lock.locked, threats.length > 0);
  else sound.tones(0, false, false);
  sound.engine(player.speed, player.boosting, state === 'flight');
  missileBtn.classList.toggle('ready', combatHud && lock.locked);
  touchEl.classList.toggle('nav', state === 'flight' && !combatHud);
  fx.update(dt);
  terrain.update(camera.position);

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
  } else if (state === 'flight' && phase === 'tanker') {
    hud.drawRefuel({ camera, refuel, drogue: refuel.drogueWorld(drogue), fuel, score, message, messageAlpha });
  } else if (state === 'flight' && phase === 'approach') {
    hud.drawLanding({ camera, approach, player, score, message, messageAlpha });
  } else if (combatHud) {
    let bandits = 0;
    for (const e of enemies.list) if (e.alive) bandits++;
    const status = phase === 'boss'
      ? (boss.alive ? `TARGET: DESTROYER  ·  BANDITS ${bandits}` : 'TARGET DESTROYED')
      : `LEG ${leg + 1}  ·  WAVE ${legWave}/${mission.legs[leg].length}  ·  BANDITS ${bandits}`;
    hud.draw({
      player, enemies: targets, camera, score, status, message, messageAlpha, firing: input.fire, hitMarker,
      lockTarget: lock.target,
      lockProgress: lock.progress,
      locked: lock.locked,
      threats,
      armor,
      lives,
      missiles: missilesLeft,
      flares: flaresLeft,
      damageFlash,
      fuel,
      lockCone: lock.cone,
      bossHealth: phase === 'boss' && boss.alive ? boss.e.hp / boss.maxHp : null,
    });
  } else {
    hud.clear();
  }
}
requestAnimationFrame(frame);

if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__bh = {
    player, enemies, missiles, lock, fx, boss, refuel, approach, input, terrain,
    get: () => ({ state, phase, score, wave, leg, legWave, armor, fuel, lives, missilesLeft, flaresLeft, shield, kills, refueled, bossSunk, fade }),
    setArmor: (a: number) => (armor = a),
    setFuel: (f: number) => (fuel = f),
    killAll: () => enemies.list.forEach((e) => e.alive && destroyEnemy(e, 100 * wave)),
    hitBoss: (n: number) => damageBoss(n),
    start: (i = 1) => startMission(LOADOUTS[i]),
    skipTo: (p: Phase) => {
      clearCombat();
      if (p === 'tanker') {
        leg = 0;
        legWave = mission.legs[0].length;
        startRefuel();
      } else if (p === 'boss') {
        leg = mission.legs.length - 1;
        legWave = mission.legs[leg].length;
        startBoss();
      } else if (p === 'approach') startApproach();
    },
  };
}
