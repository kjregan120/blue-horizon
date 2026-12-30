import * as THREE from 'three';
import './style.css';
import { Input } from './input';
import { HeroJet } from './jet';
import { Trees } from './trees';
import { World } from './world';
import { Player, makeJetGeometry, type Jet } from './player';
import { Enemies, MAX_BANDITS, TYPES, type Enemy, type Kind } from './enemies';
import { GUN_DAMAGE, Guns } from './weapons';
import { Effects, radialTexture } from './fx';
import { Hud, POPUP_LIFE, readSafeArea, type Popup } from './hud';
import { Sound } from './audio';
import { LockOn, Missiles, type Missile } from './missiles';
import { Boss } from './boss';
import { DECK_Y } from './carrier';
import { Approach, Launch, Refuel } from './ops';
import { HOLIDAY, LOADOUTS, MISSIONS, SILENT_NIGHT, holidaySeason, type Loadout, type Mission } from './missions';
import { Santa } from './santa';
import { Terrain } from './terrain';
import { store } from './store';
import { DIFFICULTIES, type Difficulty, type DifficultyName } from './difficulty';
import { saveSettings, settings } from './settings';
import { ChaseView } from './view';
import { holidayBest, recordHoliday, recordRun, recordSquad, squadBest, topRuns } from './scores';
import { Pilot, RESPAWN_SHIELD } from './pilot';
import { Net, numbers, type Msg } from './net';
import { HitReport, crowd, crowded, newCrew, type BossPlace, type Crew, type Stage } from './coop';
import { Lobby } from './squad';
import { CALL_SIGNS, COLORS, Wingmen, poseOf, type Wingman } from './wingmen';

/** `watch`: in a squad with no jets left, or waiting to join in: riding along with a teammate. */
type GameState = 'title' | 'squad' | 'loadout' | 'flight' | 'down' | 'watch' | 'over' | 'results' | 'paused';
/** Where we are inside a mission while flying. */
type Phase = 'launch' | 'leg' | 'tanker' | 'boss' | 'approach';

const MISSILE_DAMAGE = 40;
const COLLISION_DAMAGE = 50;
const MENU_PULL_UP = 1.5; // strong ground avoidance for the jet behind the menus
const FUEL_BURN = 0.36; // % per second at cruise; boost burns double
const BOSS_BONUS = 5000;
const REFUEL_BONUS = 500;
const LANDING_BONUS: Record<string, number> = { A: 3000, B: 2000, C: 1000, D: 500 };
const MISSILE_HIT = 10; // damage a player missile does to a bandit
const UNLOCK_KEY = 'blue-horizon-unlocked';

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
const setupRow = $('setup');
const missionBtns = [...$('missions').querySelectorAll('button')];
const levelBtns = [...$('difficulty').querySelectorAll('button')];
const touchEl = $('touch');
const missileBtn = $('btn-missile');

const lowEnd = (navigator.hardwareConcurrency ?? 8) <= 4;
function makeRenderer() {
  try {
    return new THREE.WebGLRenderer({ canvas, antialias: devicePixelRatio < 2, powerPreference: 'high-performance' });
  } catch (e) {
    titleEl.hidden = true;
    $('nogl').hidden = false;
    throw e;
  }
}
const renderer = makeRenderer();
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
const launch = new Launch();
/** `?launch=off` starts missions in the air, to compare. */
const noLaunch = new URLSearchParams(location.search).get('launch') === 'off';
const terrain = new Terrain(scene);
world.coast = terrain.shore;
world.land = terrain.group;
const trees = new Trees(scene, terrain);
/** Treetops: how hard they shake the jet now, and when they may be heard again. */
let brush = 0;
let brushWait = 0;
/** The one to guard in the holiday mission. */
const santa = new Santa(scene, terrain);
missiles.ward = guns.ward = santa;
const net = new Net();
const wingmen = new Wingmen(scene);
const groundAt = (x: number, z: number) => terrain.ground(x, z);
const seabed = (x: number, z: number) => terrain.height(x, z);
player.ground = enemies.ground = missiles.ground = guns.ground = groundAt;
/** Missions start out over open water, near the fleet. */
const HOME_CLEARING = 2600;

/** The jet you see from outside, behind the menus. */
const plainJet = new URLSearchParams(location.search).get('jet') === 'old';
const hero = plainJet ? null : new HeroJet('#2f7fd0', matchMedia('(pointer: coarse)').matches ? 1024 : 2048);
approach.carrier.paint = hero?.paint ?? null;
const showJet: THREE.Object3D = hero ?? new THREE.Mesh(
  makeJetGeometry('#2f7fd0'),
  new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.35, flatShading: true }),
);
const burner = new THREE.Sprite(new THREE.SpriteMaterial({
  map: radialTexture([[0, 'rgba(255,245,220,1)'], [0.3, 'rgba(255,170,80,0.8)'], [1, 'rgba(255,80,20,0)']]),
  transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
}));
burner.position.set(0, 0, 7);
showJet.add(burner);
showJet.visible = false;
scene.add(showJet);

const calmMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

let state: GameState = 'title';
let stateBeforePause: GameState = 'flight';
let phase: Phase = 'leg';
/** How many missions can be picked; finishing one opens the next. */
let unlocked = THREE.MathUtils.clamp(Math.floor(Number(store.get(UNLOCK_KEY))) || 1, 1, MISSIONS.length);
let missionIndex = unlocked - 1;
let mission: Mission = MISSIONS[missionIndex];
/** Flying this instead of a campaign mission. */
let special: Mission | null = null;
/** Everything guns, missiles, lock-on and the HUD can shoot at. */
let targets: Enemy[] = enemies.list;

/** Difficulty of this run. */
let level: Difficulty = DIFFICULTIES[settings.difficulty];
/** This device's pilot: their jet's armor, fuel, lives and stores. */
const me = new Pilot();
me.lives = level.lives;
let score = 0;
let runId = 0; // when this run began; marks it in the score table
let wave = 0; // overall difficulty, counts up through the mission
let leg = 0;
let legWave = 0;
let waveCleared = true;
let message = '';
let messageAlpha = 0;
let ordersT = 0; // seconds left of the big orders banner
let nextWaveIn = 0;
let hitMarker = 0;
let shake = 0;
let time = 0;

let damageFlash = 0;
let downTimer = 0;
let deathSpin = 0;
let crashBlasts = 0; // follow-up explosions so far
let crashed = false; // flew into something: watch it from outside
const crashAt = new THREE.Vector3();
const crashDir = new THREE.Vector3();
// Rear view: opens when you pop flares so you can watch them work.
const rearCam = new THREE.PerspectiveCamera(38, 2.6, 1, 6000);
const MIRROR_MIN = 2.4; // seconds open at the least
const MIRROR_MAX = 5; // and at the most, however long missiles chase the flares
let mirrorAge = -1; // seconds since flares opened it; below 0 when shut
let mirrorOpen = 0; // 0..1, eased
let rammed = 0; // seconds until touching the command jet hurts again

// Feedback
let rush = 0; // boost speed lines and wider view, eased 0..1
let glare = 0;
let flybyCool = 0;
let baseFov = 62;
let popups: Popup[] = [];

// Mission tally for the results screen.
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

// Slow device? Step the picture down until it runs smoothly: first fewer
// pixels, then a shorter view distance. It never steps back up mid-session,
// except when the phone itself caps the rate at 30 (battery saver): then
// lowering quality gains nothing, so put it back and leave it alone.
let quality = 0;
let qualityLocked = false;
let slowT = 0;
let slowFrames = 0;
function setQuality(q: number) {
  quality = q;
  terrain.radius = [7400, 7400, 5600, 4200][q];
  terrain.fine = q < 2;
  // Phones leave out the close-up detail unless the player asks for High.
  const most = settings.picture === 'auto' && matchMedia('(pointer: coarse)').matches ? 1 : 2;
  terrain.detail = world.detail = Math.min(most, [2, 2, 1, 0][q]);
  // Trees: not on phones unless the player asks for High.
  trees.detail = most === 1 || (matchMedia('(pointer: coarse)').matches && settings.picture !== 'high') ? 0 : [2, 2, 1, 0][q];
  approach.carrier.detail = [2, 2, 1, 0][q] && Math.min(most, [2, 2, 1, 0][q]);
  world.limitView([7000, 7000, 5200, 3800][q]);
  resize();
}
function watchFrameRate(realDt: number) {
  if (settings.picture !== 'auto' || qualityLocked || realDt > 0.25) return; // a stall or a hidden tab, not a trend
  slowT += realDt;
  slowFrames++;
  if (slowT < 3) return;
  const fps = slowFrames / slowT;
  slowT = slowFrames = 0;
  if (fps >= 40) return;
  if (quality >= 2 && Math.abs(fps - 30) < 1.5) {
    qualityLocked = true;
    setQuality(0);
  } else if (quality < 3) setQuality(quality + 1);
}

/** Auto starts at full quality and lets `watchFrameRate` step down. */
function applyPicture() {
  qualityLocked = false;
  slowT = slowFrames = 0;
  setQuality({ auto: 0, high: 0, medium: 2, low: 3 }[settings.picture]);
}

function buzzPhone(ms: number) {
  if (matchMedia('(pointer: coarse)').matches) navigator.vibrate?.(ms);
}

function resize() {
  const w = innerWidth;
  const h = innerHeight;
  const dpr = Math.min(devicePixelRatio, lowEnd ? 1.25 : 1.75) * [1, 0.8, 0.7, 0.6][quality];
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // Keep a usable horizontal view on narrow screens.
  baseFov = w / h < 1.3 ? 72 : 62;
  camera.fov = baseFov;
  camera.updateProjectionMatrix();
  readSafeArea();
  hud.resize(w, h, Math.min(devicePixelRatio, 2));
  fx.setViewport(h * dpr, camera.fov);
}
addEventListener('resize', resize);
applyPicture();

function flash(text: string, seconds = 2.2) {
  message = text;
  messageAlpha = seconds;
}

const runLists = document.querySelectorAll<HTMLElement>('.runs');
function listRuns() {
  const html = topRuns().map((r, i) =>
    `<li${r.id === runId ? ' class="now"' : ''}><span>${i + 1}</span><b>${r.score}</b><span>${r.mission ? `MISSION ${r.mission}` : ''}${r.mode && r.mode in DIFFICULTIES ? ` · ${DIFFICULTIES[r.mode].label}` : ''}</span></li>`).join('');
  runLists.forEach((el) => (el.innerHTML = html));
}
/** Save the score so far. True if this run is now the best one. */
function saveRun() {
  if (net.active || special) return false; // best runs are for solo play, and the campaign
  const place = recordRun({ id: runId, score, mission: missionIndex + 1, mode: settings.difficulty });
  showBest();
  return place === 0;
}
function showBest() {
  const top = topRuns()[0];
  bestEl.textContent = top ? `BEST ${top.score}` : '';
  const together = squadBest();
  $('squad-best').textContent = together ? `BEST WITH A SQUAD ${together}` : '';
  $('btn-scores').hidden = !top && !together;
  const holiday = holidayBest();
  const job = SILENT_NIGHT.escort!;
  $('btn-holiday').innerHTML = `★ ${SILENT_NIGHT.name}${holiday ? ` · BEST ${holiday}` : ''} ★<small>${job.orders} ${job.why}</small>`;
  listRuns();
}
showBest();

function showOverlay(el: HTMLElement) {
  for (const o of [titleEl, lobby.root, loadoutEl, overEl, resultsEl]) o.hidden = o !== el;
  pauseEl.hidden = true;
  overlayShownAt = performance.now();
}
/** Ignore taps that arrive right after an overlay appears (a thumb still on a button). */
const overlayReady = (ms = 400) => performance.now() - overlayShownAt > ms;

// ---------------------------------------------------------------- mission flow

/** Flying with others: create or join, then missions start from the squad's own screen. */
const lobby = new Lobby(net, {
  unlocked: () => unlocked,
  click: () => sound.ui(),
  status: (seat) => {
    const c = crew.get(seat);
    if (!c) return '';
    return c.status === 'out' ? 'out' : c.status === 'wait' ? 'waiting' : `${c.lives} ${c.lives === 1 ? 'jet' : 'jets'}`;
  },
  back: () => {
    backToSolo();
    state = 'title';
    showOverlay(titleEl);
  },
  preview: (m, d) => {
    level = DIFFICULTIES[d];
    planMission(m);
    sound.play(special ? 'carol' : 'title');
  },
  launch: (m, d, pick) => {
    leaveFlight();
    level = DIFFICULTIES[d]; // the host's choice; this pilot's own setting stays as it was
    score = 0;
    runId = Date.now();
    me.seat = net.seat;
    me.lives = level.lives;
    planMission(m);
    startMission(LOADOUTS[pick]);
  },
});

/** The mission a squad's host chose. */
function planMission(m: number) {
  special = m === HOLIDAY ? SILENT_NIGHT : null;
  applyMission(special ? missionIndex : m);
}

/** Out of a squad: this pilot's own difficulty again, and only missions they have opened. */
function backToSolo() {
  special = null;
  level = DIFFICULTIES[settings.difficulty];
  applyMission(Math.min(missionIndex, unlocked - 1));
}

function showSquad(note = '') {
  leaveFlight();
  if (!net.active) backToSolo();
  state = 'squad';
  lobby.open(missionIndex, settings.difficulty, note);
  lobby.landed();
  showOverlay(lobby.root);
  sound.play(special ? 'carol' : 'title');
}

net.onChange = () => lobby.draw();
net.onArrive = (seat) => {
  lobby.arrived(seat);
  if (follows() && seat === net.host && inMission()) hail(); // one of us was cut off: catch up
  if (state === 'flight') flash(`${CALL_SIGNS[seat]} IS HERE`, 1.6);
};
net.onAway = (seat) => {
  wingmen.lose(seat);
};
net.onGone = (seat) => {
  crew.delete(seat);
  wingmen.remove(seat);
  if (state === 'flight') flash(`${CALL_SIGNS[seat]} LEFT`, 1.6);
};
net.onEnd = (why) => {
  wingmen.clear();
  lobby.reset();
  showSquad(why);
};
net.onMessage = (from, m) => {
  if (lobby.hear(from, m)) {
    if (from === net.host && m.t === 'setup' && !m.flying && inMission()) showSquad('The host stopped the mission.');
    return;
  }
  if (net.isHost ? hearPilot(from, m) : from === net.host && hearHost(m)) return;
  const mate = wingmen.get(from);
  if (document.hidden && (m.t === 'fire' || m.t === 'flares')) return; // they'd all fly at once when we look again
  if (m.t === 'fire' && mate?.visible) {
    const target = m.id === 0 ? boss.e : enemies.find(Number(m.id));
    missiles.fireAlly(mate, target ?? null, m.s === 1 ? 1 : -1, (LOADOUTS[Number(m.k)] ?? LOADOUTS[1]).spec);
  } else if (m.t === 'flares' && mate?.flying) missiles.mateFlares(mate);
  else if (m.t === 'pose') wingmen.hear(from, m);
  else if (m.t === 'gone') {
    const at = wingmen.lose(from);
    if (at && m.boom && state === 'flight') {
      fx.explode(at, new THREE.Vector3());
      sound.explosion(at.distanceTo(player.pos));
      flash(`${CALL_SIGNS[from]} IS DOWN`, 1.6);
    }
  }
};

const POSE_GAP = 1 / 15;
let poseT = 0;
let seen = false; // the squad can see us
/** Tell the squad where we are, or once that we're out of sight. */
function sendPose(dt: number, flying: boolean) {
  if (!net.active) {
    seen = false;
    return;
  }
  if (!flying) {
    if (seen) net.send({ t: 'gone', boom: state === 'down' ? 1 : 0 });
    seen = false;
    return;
  }
  poseT += dt;
  if (seen && poseT < POSE_GAP) return;
  poseT = seen ? Math.min(poseT - POSE_GAP, POSE_GAP) : 0;
  seen = true;
  net.sendLossy(poseOf(player, me.shield > 0, input.fire));
}

// ---------------------------------------------------------------- one mission, many pilots (see coop.ts)

/** In a squad, flying the host's mission. */
const follows = () => net.active && !net.isHost;
/** In a squad, running the mission for everyone. */
const leads = () => net.isHost;
const inMission = () => state === 'flight' || state === 'down' || state === 'watch';
/** Host with the game in the background: the jet flies itself, shielded, and the fight goes on for the others. */
const idle = () => leads() && document.hidden;

const SNAP_GAP = 0.1; // seconds between the host's reports in a fight
const TANKER_MAX = 90; // seconds the squad waits for its slowest pilot
const LANDING_MAX = 120; // ...and for the last one to land
/** Host: everyone in this mission. */
const crew = new Map<number, Crew>();
const here = (seat: number) => seat === net.seat || net.roster.get(seat) === true;
/** Host: pilots with a jet to fly. */
const flyers = () => [...crew.values()].filter((c) => c.status === 'fly' && here(c.seat));
const pilots = () => Math.max(1, flyers().length);
/** Host: bandits of this wave waiting for room in the sky. */
let reserve = '';
let stage: Stage | null = null; // host: where the mission is
let stageNo = 0; // the last one sent (host) or entered (others)
let wanted: Stage | null = null; // others: to enter as soon as we're flying
let news: unknown[][] = []; // host: things that happened since the last report
let snapT = 0;
let balanceT = 0;
let heardHost = 0; // when the host last reported
let hailed = 0;
/** At the tanker or on the carrier: finished, and waiting for the squad. */
let topped = false;
let phaseT = 0; // host: seconds at the tanker or landing
let doneT = 0; // host: seconds since the last pilot landed, or fell
let missionT = 0;
let benched = false; // joined during refuelling or landing: waiting for the next fight
let watching = -1; // seat of the teammate we ride along with
const hits = new HitReport();
let mateGuns: Guns | null = null;

function resetSquad() {
  crew.clear();
  hits.clear();
  reserve = '';
  benched = false;
  watching = -1;
  phaseT = doneT = missionT = 0;
  touchEl.classList.remove('watch');
  stage = wanted = null;
  news = [];
  snapT = balanceT = 0;
  topped = false;
  stageNo = 0;
  heardHost = performance.now();
  mateGuns?.clear();
}

/** Ask the host where the mission is. `fresh`: we're only just starting, not catching up. */
function hail(fresh = false) {
  hailed = performance.now();
  net.send({ t: 'hail', fresh }, net.host);
}

/** Host: the mission moved on. */
function setStage(place?: BossPlace) {
  if (!leads()) return;
  phaseT = doneT = 0;
  if (phase === 'leg' || phase === 'boss') {
    for (const c of crew.values()) if (c.status === 'wait') c.status = 'fly';
  }
  stage = { t: 'stage', n: ++stageNo, phase: phase === 'launch' ? 'leg' : phase, leg, at: player.pos.toArray().map(Math.round), h: player.heading, boss: place };
  net.send(stage);
}

/** Show a message on every pilot's screen. `kind` 1: wave cleared, 2: the same with a chime, 3: a new wave. */
function tell(text: string, seconds = 2.2, kind = 0) {
  flash(text, seconds);
  if (leads()) news.push(['call', text, seconds, kind]);
}

/** Jets a bandit could go after. */
function hunted() {
  const jets: Jet[] = state === 'flight' && !idle() ? [player] : [];
  for (const w of wingmen.list) if (w.flying) jets.push(w);
  return jets;
}

/** Whom the next bandit goes for: whoever has the fewest on their tail. */
function nextPrey(): Jet {
  if (!leads()) return player;
  let best: Jet = player;
  let least = Infinity;
  for (const jet of hunted()) {
    const n = enemies.list.filter((e) => e.alive && e.prey === jet).length;
    if (n < least) {
      least = n;
      best = jet;
    }
  }
  return best;
}

function nearestJet(to: THREE.Vector3): Jet {
  let best: Jet = player;
  let least = Infinity;
  for (const jet of hunted()) {
    const d = jet.pos.distanceToSquared(to);
    if (d < least) {
      least = d;
      best = jet;
    }
  }
  return best;
}

/** Bandits for this many pilots; those the sky has no room for come in later. */
function sendWave(kinds: string, prey = nextPrey, most = MAX_BANDITS) {
  const all = crowd(kinds, pilots());
  const room = most - enemies.aliveCount;
  reserve = all.slice(Math.max(0, room));
  enemies.spawnWave(all.slice(0, Math.max(0, room)), prey, wave + level.rank);
}

/** Host, every frame of a fight: reinforcements, and bandits spread evenly over the squad. */
function runFight(dt: number) {
  if (reserve && enemies.aliveCount <= MAX_BANDITS - 4) {
    enemies.spawnWave(reserve.slice(0, 4), nextPrey, wave + level.rank);
    reserve = reserve.slice(4);
  }
  balanceT += dt;
  if (balanceT < 1) return;
  balanceT = 0;
  const jets = hunted();
  if (!jets.length) return;
  const chasing = new Map<Jet, Enemy[]>(jets.map((j) => [j, []]));
  for (const e of enemies.list) {
    if (!e.alive || (e.prey === santa && santa.inPlay)) continue;
    if (!chasing.has(e.prey)) e.prey = nextPrey();
    chasing.get(e.prey)!.push(e);
  }
  for (;;) {
    const sorted = [...chasing].sort((a, b) => a[1].length - b[1].length);
    const [most, least] = [sorted[sorted.length - 1], sorted[0]];
    if (most[1].length <= least[1].length + 1) break;
    const e = most[1].pop()!;
    e.prey = least[0];
    least[1].push(e);
  }
}

/** Host: the state of the fight, for everyone. */
function report(dt: number) {
  const fight = phase === 'leg' || phase === 'boss';
  snapT += dt;
  if (snapT < (fight ? SNAP_GAP : 1) || !net.online) return; // cut off: keep the news for later
  snapT = 0;
  net.send({
    t: 'snap', at: Math.round(performance.now()), n: stageNo, w: [leg, legWave, wave, score],
    b: fight ? enemies.report() : [], s: boss.alive ? boss.report() : 0,
    ...(santa.active ? { g: santa.report() } : {}),
    e: news.splice(0, 25), // the relay takes 4 KB at most; the rest can wait a moment
  });
}

/** Host: a message from another pilot. Says whether it was dealt with. */
function hearPilot(from: number, m: Msg) {
  if (m.t === 'hail') {
    if (!inMission() || !stage) return true;
    const now = { ...stage, at: player.pos.toArray().map(Math.round), h: player.heading };
    let c = crew.get(from);
    if (c && !m.fresh) {
      net.send(now, from);
      return true;
    }
    // New, or back after a reload with the jets they had left.
    if (!c) crew.set(from, (c = newCrew(from, level.lives, missionT > 10)));
    const bench = phase === 'tanker' || phase === 'approach';
    c.status = c.lives <= 0 ? 'out' : bench ? 'wait' : 'fly';
    net.send({ ...now, join: true, lives: c.lives, kills: c.kills, bench }, from);
  } else if (m.t === 'out') {
    const c = crew.get(from);
    if (c) c.status = 'out';
  } else if (m.t === 'down') lostJet(from);
  else if (m.t === 'ready') {
    const c = crew.get(from);
    if (c) c.ready = true;
  } else if (m.t === 'landed') landed(from, String(m.grade));
  else if (m.t === 'bonus') score += THREE.MathUtils.clamp(Math.round(Number(m.n)) || 0, 0, 10000);
  else if (m.t === 'hits' && inMission()) {
    for (const h of Array.isArray(m.h) ? m.h : []) {
      if (!numbers(h, 3)) continue;
      const [id, damage, points] = h;
      if (damage <= 0) continue;
      if (id === 0) {
        damageBoss(Math.min(damage, 100));
        continue;
      }
      const e = enemies.find(id);
      if (!e) continue; // someone else got it first
      e.flash = 0.12;
      if ((e.hp -= damage) <= 0) destroyEnemy(e, [100, 150].includes(points) ? worth(e, points) : 0, from);
    }
    for (const id of Array.isArray(m.d) ? m.d : []) {
      const e = enemies.find(Number(id));
      if (!e || e.flares <= 0) continue;
      e.flares--;
      missiles.flaresFrom(e);
    }
  } else return false;
  return true;
}

/** Others: a message from the host. Says whether it was dealt with. */
function hearHost(m: Msg) {
  if (m.t === 'stage') {
    if (!inMission() || !numbers(m.at, 3) || !Number.isFinite(m.h) || m.n === stageNo) return true;
    wanted = m as Stage;
    if (!wanted.join) return true;
    me.lives = THREE.MathUtils.clamp(Math.round(Number(wanted.lives)) || 0, 0, 9);
    me.kills = Math.max(0, Math.round(Number(wanted.kills)) || 0);
    if (me.lives <= 0 || wanted.bench) startWatching(me.lives > 0);
  } else if (m.t === 'results') {
    if (!inMission() || !Array.isArray(m.crew)) return true;
    if (special && numbers(m.gifts, 3)) showHoliday(Number(m.score) || 0, m.gifts, m.crew as Crew[]);
    else showSquadResults(!!m.won, Number(m.score) || 0, m.crew as Crew[]);
  } else if (m.t === 'snap') {
    if (!inMission()) return true;
    heardHost = performance.now();
    if (m.n !== stageNo) {
      if (!wanted && heardHost - hailed > 1000) hail(); // we missed something
      return true;
    }
    if (numbers(m.w, 4)) [leg, legWave, wave, score] = m.w;
    for (const e of Array.isArray(m.e) ? m.e : []) if (Array.isArray(e)) happened(e);
    if (phase !== 'leg' && phase !== 'boss') return true;
    if (Number.isFinite(m.at)) santa.hear(m.at as number, m.g);
    if (Number.isFinite(m.at) && Array.isArray(m.b)) enemies.hear(m.at as number, m.b);
    boss.hear(m.s);
  } else return false;
  return true;
}

/** Others: one piece of the host's news. */
function happened(e: unknown[]) {
  if (e[0] === 'call' && typeof e[1] === 'string') {
    flash(e[1].slice(0, 80), Number(e[2]) || 2);
    if (e[3] === 1 || e[3] === 2) me.waveCleared();
    if (e[3] === 2) sound.success();
    if (e[3] === 3) sound.waveStart();
  } else if (e[0] === 'kill') {
    const mine = e[2] === me.seat;
    if (mine) me.kills++;
    const bandit = enemies.find(Number(e[1]));
    if (bandit) blowUp(bandit, mine ? Number(e[3]) || 0 : 0, mine);
  } else if (e[0] === 'shoot' && numbers(e.slice(1), 8)) {
    if (document.hidden) return;
    const [seat, x, y, z, dx, dy, dz, speed] = e.slice(1) as number[];
    const mate = seat === SANTA_SEAT ? (santa.inPlay ? santa : undefined) : seat === me.seat ? null : wingmen.get(seat);
    if (mate === undefined) return;
    missiles.incoming(new THREE.Vector3(x, y, z), new THREE.Vector3(dx, dy, dz), speed, mate);
    if (!mate) sound.launch();
  } else if (e[0] === 'santa' && special) {
    const show = santaShow[e[1] as keyof typeof santaShow] as ((...a: number[]) => void) | undefined;
    const args = e.slice(2);
    if (show && Object.hasOwn(santaShow, String(e[1])) && args.every(Number.isFinite)) show(...(args as number[]));
  } else if (e[0] === 'sunk' && boss.alive) sinkBoss(Number(e[1]) || 0);
}

/** Others: go where the mission is, once we're flying and the screen isn't mid-cut. */
function followStage() {
  if (!wanted || (state !== 'flight' && state !== 'watch') || busy()) return;
  const s = wanted;
  wanted = null;
  const enter = () => {
    stageNo = s.n;
    if (s.phase === 'tanker') return startRefuel();
    if (s.phase === 'approach') return startApproach();
    const fromTanker = phase === 'tanker';
    if (fromTanker) endRefuel();
    leg = Number(s.leg) || 0;
    const joining = benched;
    if (benched) {
      benched = false;
      state = 'flight';
      touchEl.classList.remove('watch');
      input.recenter();
    }
    const far = s.join && player.pos.distanceTo(toBandit.fromArray(s.at)) > 2500;
    if (state === 'flight' && (joining || fromTanker || far)) formUp(s);
    if (s.phase === 'boss' && s.boss) copyBoss(s.boss);
  };
  const cuts = s.phase === 'tanker' || s.phase === 'approach' || phase === 'tanker';
  if (cuts) cut(enter);
  else enter();
}

/** Line up beside the host, clear of the ground ahead. */
function formUp(s: Stage) {
  const side = Math.ceil(me.seat / 2) * (me.seat % 2 ? 70 : -70);
  const at = new THREE.Vector3(s.at[0] + Math.cos(s.h) * side + Math.sin(s.h) * 60, s.at[1], s.at[2] - Math.sin(s.h) * side + Math.cos(s.h) * 60);
  for (let d = 0; d <= 1500; d += 150) at.y = Math.max(at.y, terrain.ground(at.x - Math.sin(s.h) * d, at.z - Math.cos(s.h) * d) + 200);
  player.setPose(at, s.h, 0, 0, 210);
  terrain.update(player.pos, Infinity);
  me.shield = Math.max(me.shield, RESPAWN_SHIELD);
}

/** Host: a pilot lost a jet. */
function lostJet(seat: number) {
  const c = crew.get(seat);
  if (!c) return;
  c.lost++;
  c.lives = Math.max(0, c.lives - 1);
  if (c.lives <= 0) c.status = 'out';
}

/** Host: a pilot is down on the carrier. */
function landed(seat: number, grade: string) {
  const c = crew.get(seat);
  if (c && phase === 'approach' && /^[A-D]$/.test(grade)) c.grade = grade;
}

/** Host: is everyone finished with this part, or with the whole mission? */
function runPhases(dt: number) {
  missionT += dt;
  phaseT += dt;
  const all = [...crew.values()];
  const flying = flyers();
  const nobody = !flying.length && !all.some((c) => c.status === 'wait' && here(c.seat));
  if (mission.escort) {
    // Nobody left to guard him (or nobody back in a while): he goes home. Once he's away, that's it.
    const away = santa.mode === 'gone';
    doneT = away || (nobody && santa.inPlay) ? doneT + dt : 0;
    if (away && doneT > 1.5) endHoliday(all);
    else if (!away && doneT > (all.some((c) => c.status !== 'out' && !here(c.seat)) ? 20 : 3)) {
      santa.leave(true, escortEvents);
      doneT = 0;
    }
    return;
  }
  if (phase === 'tanker' && !busy() && !nobody && (phaseT > TANKER_MAX || flying.every((c) => c.ready))) {
    later(1.8, () => cut(endRefuel));
  }
  const finished = phase === 'approach' ? phaseT > LANDING_MAX || flying.every((c) => c.grade) : nobody;
  // Someone cut off may be back in a moment.
  const patience = phase !== 'approach' && all.some((c) => c.status !== 'out' && !here(c.seat)) ? 20 : 3;
  doneT = finished ? doneT + dt : 0;
  if (doneT < patience) return;
  const won = phase === 'approach' && all.some((c) => c.grade);
  net.send({ t: 'results', won, score, crew: all });
  showSquadResults(won, score, all);
}

/** Out of jets, or `bench`ed until the next fight: ride along with a teammate. */
function startWatching(bench = false) {
  state = 'watch';
  benched = bench;
  approach.end();
  refuel.end();
  lock.reset();
  touchEl.classList.add('watch');
  watching = -1;
  nextWatched(1);
}

function nextWatched(step: number) {
  const seats = wingmen.list.filter((w) => w.flying).map((w) => w.seat).sort();
  const i = seats.indexOf(watching);
  watching = !seats.length ? -1 : seats[i < 0 ? 0 : (i + step + seats.length) % seats.length];
}

/** Take our (absent) jet along with the one we watch, so the world is built around it. */
function rideAlong(dt: number) {
  if (!wingmen.get(watching)?.flying) nextWatched(1);
  const w = wingmen.get(watching);
  if (w?.flying) player.setPose(w.pos, w.heading, 0, 0, w.speed);
  else player.setPose(player.pos, player.heading + dt * 0.05, 0, 0, 0); // nobody in sight: look around slowly
}

/** How it went, pilot by pilot. Everyone sees the same table. */
function showSquadResults(won: boolean, total: number, all: Crew[]) {
  leaveFlight();
  player.pullUp = MENU_PULL_UP;
  state = 'results';
  score = total;
  finishedWell = won;
  sound.tones(0, false, false);
  sound.play('title');
  if (won) sound.fanfare();
  else sound.failed();
  // Finishing a mission opens the next one, but not for a guest who hadn't got that far.
  if (won && missionIndex < unlocked && unlocked < missionIndex + 2 && missionIndex < MISSIONS.length - 1) {
    unlocked = missionIndex + 2;
    store.set(UNLOCK_KEY, String(unlocked));
  }
  const isBest = recordSquad(score);
  showBest();
  $('rs-title').textContent = won ? `MISSION ${missionIndex + 1} COMPLETE` : 'MISSION FAILED';
  $('rs-rows').replaceChildren(...crewRows(all, won));
  $('rs-score').textContent = `SQUAD SCORE ${score}${isBest ? '  ·  NEW SQUAD BEST' : ''}`;
  $('rs-next').textContent = 'TAP FOR THE LOBBY';
  showOverlay(resultsEl);
}

/** One line for each pilot, best first. */
function crewRows(all: Crew[], won: boolean) {
  return all.filter((c) => CALL_SIGNS[c?.seat]).sort((a, b) => b.kills - a.kills).map((c) => {
    const row = document.createElement('div');
    const name = document.createElement('span');
    const did = document.createElement('b');
    name.textContent = CALL_SIGNS[c.seat] + (c.seat === me.seat ? ' (YOU)' : '');
    name.style.color = COLORS[c.seat];
    did.textContent = [
      `${Number(c.kills) || 0} DOWNED`,
      c.lost ? `${Number(c.lost)} LOST` : '',
      c.grade ? `LANDED ${String(c.grade).slice(0, 1)}` : c.status === 'out' ? 'OUT' : c.status === 'wait' ? 'WAITED' : won && !special ? 'NOT LANDED' : '',
      c.late ? 'JOINED LATE' : '',
    ].filter(Boolean).join(' · ');
    row.append(name, did);
    return row;
  });
}
let finishedWell = false; // the squad's last mission

/** Others: nothing heard from the host for a while. */
const hostSilent = () => follows() && performance.now() - heardHost > 3000;

/** Every frame of a squad's mission. */
function runSquad(dt: number) {
  if (!net.active || !inMission()) return;
  if (leads()) {
    if (phase === 'leg' || phase === 'boss') runFight(dt);
    report(dt);
    runPhases(dt);
    if (!inMission()) return; // that was the end of it
  } else {
    followStage();
    const m = hits.take(dt);
    if (m) net.send(m, net.host);
    if (hostSilent() && messageAlpha <= 0) flash(`WAITING FOR ${CALL_SIGNS[net.host]}`, 1.5);
  }
  // Tracers from teammates' guns: a pool of their own, so ours never run dry.
  mateGuns ??= Object.assign(new Guns(scene), { ground: groundAt });
  for (const w of wingmen.list) {
    w.gunT = Math.max(0, w.gunT - dt);
    if (!w.visible || !w.firing || w.gunT > 0) continue;
    w.gunT = 0.09;
    mateGuns.tracer(w);
  }
  mateGuns.update(dt, false, player, [], () => {});
}

function clearCombat() {
  reserve = '';
  enemies.clear();
  guns.clear();
  missiles.clear();
  lock.reset();
  popups = [];
}

/** Set the scene for a mission: its corner of the map, time of day and weather. */
function applyMission(index: number) {
  enemies.reload = boss.reload = level.reload;
  player.pullUp = MENU_PULL_UP; // the jet behind the menus flies itself

  missionIndex = index;
  mission = special ?? MISSIONS[index];
  if (!special) santa.end();
  $('missions').hidden = !!special;
  $('lo-back').hidden = !special;
  const ordersEl = $('lo-orders');
  ordersEl.hidden = !mission.escort;
  if (mission.escort) {
    ordersEl.children[0].textContent = mission.escort.orders;
    ordersEl.children[1].textContent = mission.escort.why;
  }
  world.setMood(mission.mood);
  terrain.setRegion(...mission.region, mission.palette);
  terrain.clearClearings();
  terrain.addClearing(0, 0, HOME_CLEARING);
  player.reset();
  terrain.update(player.pos, Infinity);
  refuel.wind = approach.wind = mission.wind * level.wind;
  approach.guide = level.guide;
  $('lo-mission').textContent = `${special ? '' : `MISSION ${index + 1} · `}${mission.name} · ${level.label}`;
  $('lo-brief').textContent = mission.briefing;
  missionBtns.forEach((b, i) => {
    b.disabled = i >= unlocked;
    b.classList.toggle('on', i === index);
  });
  for (const b of levelBtns) {
    const on = b.dataset.value === settings.difficulty;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  }
}

/** `fresh` starts a new run (score and jets reset) from any unlocked mission. */
/** Seconds until the carrier is built, behind the loadout cards (0: not waiting). */
let shipIn = 0;
function showLoadout(fresh: boolean) {
  if (fresh) {
    score = 0;
    runId = Date.now();
    me.lives = level.lives;
  }
  setupRow.hidden = !fresh;
  approach.end();
  boss.hide();
  refuel.end();
  clearCombat();
  applyMission(missionIndex);
  state = 'loadout';
  sound.play(special ? 'carol' : 'title');
  showOverlay(loadoutEl);
  // Get the ship ready while the player reads: the mission begins on its deck.
  shipIn = !special && !noLaunch ? 0.4 : 0;
}

function pickMission(index: number) {
  if (special || state !== 'loadout' || setupRow.hidden || index < 0 || index >= unlocked || index === missionIndex) return;
  sound.ui();
  applyMission(index);
}

/** Only before a run starts: switching midway would make its score meaningless. */
function pickDifficulty(name: DifficultyName | undefined) {
  if (state !== 'loadout' || setupRow.hidden || !name || name === settings.difficulty) return;
  settings.difficulty = name;
  saveSettings();
  level = DIFFICULTIES[name];
  me.lives = level.lives;
  sound.ui();
  applyMission(missionIndex);
}

function startMission(pick: Loadout) {
  me.arm(pick);
  player.pullUp = level.pullUp;
  missiles.playerSpec = pick.spec;
  lock.configure(pick.cone, pick.range, pick.lockTime * level.lockTime);
  player.reset();
  const home = player.pos.clone(); // the same for every seat, so everyone gets the same villages
  if (net.active) {
    // Line abreast in seat order, so nobody starts inside a teammate.
    player.pos.x += Math.ceil(me.seat / 2) * (me.seat % 2 ? 70 : -70);
    player.pos.z += Math.ceil(me.seat / 2) * 40;
  }
  clearCombat();
  boss.hide();
  approach.end();
  refuel.end();
  terrain.clearClearings();
  terrain.addClearing(0, 0, HOME_CLEARING);
  santa.end();
  if (mission.escort) startEscort(home);
  terrain.update(player.pos, Infinity);
  targets = enemies.list;
  wave = mission.rank;
  leg = 0;
  legWave = 0;
  waveCleared = true;
  nextWaveIn = 1.5;
  damageFlash = 0;
  refueled = bossSunk = false;
  afterFn = null;
  phase = 'leg';
  state = 'flight';
  resetSquad();
  if (leads()) crew.set(me.seat, newCrew(me.seat, me.lives));
  setStage();
  if (follows()) hail(true);
  input.recenter();
  touchEl.classList.toggle('tilt', input.tilting);
  sound.play(mission.music);
  ordersT = special ? 5.5 : 0; // these say it better than a message
  flash(special ? '' : `MISSION ${missionIndex + 1} · ${mission.name}`, 2.6);
  if (!net.active && !special && !noLaunch) {
    phase = 'launch';
    launch.begin(player, approach.carrier);
    terrain.update(player.pos, Infinity);
  }
  for (const o of [titleEl, lobby.root, loadoutEl, overEl, resultsEl]) o.hidden = true;
  syncMouse(); // while the click that started this still counts
}

// ---------------------------------------------------------------- the holiday mission

let sentFor = -1; // the stop whose wave is in the air
let calledAt = -99; // when Santa last spoke
let nthBandit = 0;

const SANTA_SEAT = -2; // as the target of a missile, in a squad's news

function startEscort(home: THREE.Vector3) {
  // Easy gives him a thicker skin, hard a thinner one.
  const plan = mission.escort!;
  const others = net.active ? [...net.roster].filter(([seat, on]) => on && seat !== net.seat).length : 0;
  // More pilots draw more bandits: he takes more hits, and each costs less.
  const crowdedSky = 1 + 0.25 * others;
  santa.begin({ ...plan, hits: Math.round((plan.hits / level.damage) * crowdedSky), lose: Math.round(plan.lose / crowdedSky) }, home);
  sentFor = -1;
  calledAt = -99;
  nthBandit = 0;
}

/** Santa on the radio. Small talk waits its turn. */
function santaSays(text: string, urgent = false) {
  if (!urgent && time - calledAt < 7) return;
  calledAt = time;
  tell(`SANTA: ${text}`, 2.4);
}

/** Two bandits in three go for the sleigh, the rest keep its guards busy. */
function escortPrey(): Jet {
  if (!santa.inPlay) return nextPrey();
  return nthBandit++ % 3 === 2 && hunted().length ? (leads() ? nextPrey() : player) : santa;
}

const oneOf = (lines: string[]) => lines[Math.floor(Math.random() * lines.length)];

/** Who he thanks: a small squad by name. */
function guards() {
  const names = [...crew.keys()].sort().map((seat) => CALL_SIGNS[seat]);
  return !net.active ? 'PILOT' : names.length > 3 ? 'PILOTS' : names.join(' AND ');
}

/** What every pilot in the squad sees and hears of him. */
const santaShow = {
  hit: () => {
    fx.spark(santa.pos);
    sound.explosion(santa.pos.distanceTo(player.pos));
  },
  served: () => {
    me.waveCleared();
    me.rearm();
    sound.success();
  },
  wave: () => sound.waveStart(),
  rolled: (side: number) => santa.roll(side < 0 ? -1 : 1),
  flares: () => {
    sound.flare();
    if (follows()) missiles.mateFlares(santa, true);
  },
  teleport: (...at: number[]) => {
    if (at.length !== 6) return;
    for (const p of [new THREE.Vector3().fromArray(at), new THREE.Vector3().fromArray(at, 3)]) {
      fx.flak(p);
      for (let i = 0; i < 40; i++) fx.trail(toBandit.randomDirection().multiplyScalar(8 + Math.random() * 26).add(p), true);
    }
    for (const m of missiles.list) if (m.mate === santa) m.mate = null;
    sound.success();
  },
};
function santaDid(what: keyof typeof santaShow, ...args: number[]) {
  if (leads()) news.push(['santa', what, ...args.map(Math.round)]);
  (santaShow[what] as (...a: number[]) => void)(...args);
}

const escortEvents = {
  hit: (lost: number) => {
    santaDid('hit');
    santaSays(lost ? `OOF! ${lost} PRESENTS LOST` : 'OOF! STILL FLYING', true);
  },
  dropped: () => {
    score += pay(100);
  },
  arrived: (stop: number) => {
    tell(`VILLAGE ${stop + 1} · DELIVERING`, 2.4);
  },
  served: (stop: number) => {
    santaDid('served');
    const left = santa.villages.length - stop - 1;
    tell(left ? `VILLAGE ${stop + 1} DONE · ${left} TO GO` : 'EVERY VILLAGE HAS ITS PRESENTS', 2.6);
  },
  leaving: (early: boolean) => {
    // The bandits have nothing left to chase.
    if (early) tell('SANTA: TOO HOT FOR THE REINDEER! HOME WE GO!', 4);
    else tell(`SANTA: HO HO HO! THANK YOU, ${guards()}! MERRY CHRISTMAS!`, 4.5);
    for (const e of enemies.list) if (e.alive && e.prey === santa) e.prey = nextPrey();
  },
  gone: () => {
    if (net.active) return; // the host's `runPhases` sees to it
    if (state === 'down') cut(() => endHoliday());
    else later(1.5, () => cut(() => endHoliday()));
  },
  rolled: (side: number) => {
    santaDid('rolled', side);
    santaSays(oneOf(['HOLD ON TO YOUR ANTLERS!', 'WHEEE!', 'ROLL, MY BEAUTIES!']));
  },
  flares: () => {
    santaDid('flares');
    santaSays('HAVE SOME BAUBLES!');
  },
  teleport: (from: THREE.Vector3, to: THREE.Vector3) => {
    santaDid('teleport', ...from.toArray(), ...to.toArray());
    santaSays('NOW YOU SEE ME…', true);
  },
};

/** Santa's round, and the bandits sent after him. */
function updateEscort(dt: number) {
  const plan = mission.escort!;
  const was = santa.mode;
  if (follows()) return santa.follow(dt);
  santa.update(dt, nearestJet(santa.pos).pos, missiles, escortEvents);
  if (!santa.inPlay) return;
  // A wave on the way to each village, once he's clear of the last one.
  const flown = santa.next ? Math.hypot(santa.next.pos.x - santa.pos.x, santa.next.pos.z - santa.pos.z) : 0;
  // (A squad gets a moment for everyone to check in, so the first wave fits its size.)
  if (santa.mode === 'fly' && was === 'fly' && (!leads() || missionT > 3) && sentFor < santa.stop && flown < (santa.stop ? 5600 : 4300)) {
    sentFor = santa.stop;
    wave++;
    // Leftovers count: he's never swamped by more than the sky was meant to hold.
    // (At least two always come, and nobody is kept back: he won't wait for stragglers.)
    sendWave(plan.waves[santa.stop], escortPrey, Math.min(MAX_BANDITS, Math.max(enemies.aliveCount + 2, crowded(pilots(), pilots() > 1 ? 8 : 11))));
    reserve = '';
    santaSays(santa.stop === santa.villages.length - 1 ? 'LAST VILLAGE. HERE THEY ALL COME!' : oneOf(['BANDITS AHEAD!', 'THEY’RE AFTER THE PRESENTS!', 'NAUGHTY LIST, TWELVE O’CLOCK!']), true);
    sound.waveStart();
    if (leads()) news.push(['santa', 'wave']);
  } else if (missiles.chasers(santa) > 0) santaSays(oneOf(['BANDIT ON MY SIX!', 'A LITTLE HELP, PLEASE!', 'MISSILE! MISSILE!']));
}

const PERFECT_BONUS = 5000;
const everyGift = () => mission.escort!.stops * mission.escort!.perStop;

/** He's away. `all`: the squad, when we're its host. */
function endHoliday(all?: Crew[]) {
  if (santa.delivered === everyGift()) score += pay(PERFECT_BONUS);
  const gifts = [santa.delivered, santa.stop, santa.leftEarly ? 1 : 0];
  if (all) net.send({ t: 'results', won: true, score, crew: all, gifts });
  showHoliday(score, gifts, all);
}

function showHoliday(points: number, [delivered, stops, early]: number[], all?: Crew[]) {
  const total = everyGift();
  const perfect = delivered === total;
  leaveFlight();
  score = points;
  finishedWell = false; // the campaign hasn't moved on
  state = 'results';
  player.pullUp = MENU_PULL_UP;
  sound.tones(0, false, false);
  sound.play('carol');
  sound.fanfare();
  const isBest = recordHoliday(score, !!all);
  showBest();
  $('rs-title').textContent = perfect ? 'MERRY CHRISTMAS!' : 'SILENT NIGHT';
  // Never none: every present that arrived counts.
  const stars = perfect ? 5 : Math.max(1, Math.min(4, Math.ceil((delivered / total) * 5 - 0.5)));
  $('rs-stars').textContent = '★'.repeat(stars) + '☆'.repeat(5 - stars);
  $('rs-stars').hidden = false;
  const rows: [string, string][] = [
    ['Presents delivered', `${delivered} OF ${total}`],
    ...(all ? [] : [['Villages', `${stops} OF ${mission.escort!.stops}`], ['Bandits stopped', String(me.kills)]] as [string, string][]),
    ['Santa', early ? 'GOT AWAY SAFELY' : perfect ? `NOT ONE LOST  +${pay(PERFECT_BONUS)}` : 'HOME SAFE'],
  ];
  $('rs-rows').innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
  if (all) $('rs-rows').append(...crewRows(all, true));
  $('rs-score').textContent = `${all ? 'SQUAD ' : ''}SCORE ${score}${isBest ? '  ·  NEW BEST' : ''}`;
  $('rs-next').textContent = all ? 'TAP FOR THE LOBBY' : 'TAP TO CONTINUE';
  showOverlay(resultsEl);
}

/** Back to the campaign's title screen. */
function leaveHoliday() {
  $('rs-stars').hidden = true;
  santa.end();
  backToSolo();
  state = 'title';
  sound.play('title');
  showOverlay(titleEl);
}

function updateLeg(dt: number) {
  if (enemies.aliveCount > 0 || reserve || busy()) return;
  const waves = mission.legs[leg];
  if (!waveCleared) {
    waveCleared = true;
    me.waveCleared();
    if (legWave >= waves.length) {
      if (leg < mission.legs.length - 1) {
        tell('SKIES CLEAR · TANKER AHEAD', 3, 1);
        later(2.6, () => cut(startRefuel));
      } else {
        tell('SKIES CLEAR · TARGET AHEAD', 3, 1);
        later(1.8, startBoss);
      }
      return;
    }
    tell('WAVE CLEAR', 2.2, 2);
    sound.success();
    nextWaveIn = 2.5;
  }
  nextWaveIn -= dt;
  if (nextWaveIn <= 0) {
    wave++;
    sendWave(waves[legWave]);
    legWave++;
    waveCleared = false;
    // Name the most dangerous kind in the wave.
    const special = (['A', 'H', 'D'] as Kind[]).find((k) => waves[legWave - 1].includes(k));
    tell(`WAVE ${legWave} OF ${waves.length}${special ? ` · ${TYPES[special].name}` : ''}`, 2.2, 3);
    sound.waveStart();
  }
}

function startRefuel() {
  clearCombat();
  approach.end(); // the ship you left from
  phase = 'tanker';
  topped = false;
  sound.play('calm');
  for (const c of crew.values()) c.ready = false;
  if (state === 'watch') {
    setStage();
    return;
  }
  // The tanker holds an altitude that clears every ridge along its track.
  let high = 0;
  for (let d = 0; d < 10000; d += 300) {
    high = Math.max(high, terrain.ground(player.pos.x - Math.sin(player.heading) * d, player.pos.z - Math.cos(player.heading) * d));
  }
  refuel.begin(player, high + 350);
  approach.carrier.prepare(renderer, camera, scene); // the landing comes later: get the ship ready behind this cut
  terrain.update(player.pos, Infinity);
  flash('JOIN THE TANKER', 2.5);
  setStage();
}

function updateRefuel(dt: number) {
  const had = refuel.contact;
  me.fuel = Math.min(100, me.fuel + refuel.update(dt, input, player));
  if (refuel.contact !== had) {
    sound.clunk();
    if (refuel.contact) buzzPhone(40);
  }
  if (busy()) return;
  if (topped) {
    refuel.timeLeft = Math.max(0, refuel.timeLeft);
    if (messageAlpha <= 0) flash('WAITING FOR THE SQUAD', 2);
    return;
  }
  /** Solo: on with the mission. In a squad: when everyone's done. */
  const done = () => {
    if (!net.active) return later(1.8, () => cut(endRefuel));
    topped = true;
    if (follows()) net.send({ t: 'ready' }, net.host);
    else crew.get(me.seat)!.ready = true;
  };
  if (me.fuel >= 100) {
    refueled = true;
    sound.success();
    me.rearm();
    flash(`FUEL AND MISSILES LOADED  +${award(REFUEL_BONUS)}`, 2.5);
    done();
  } else if (refuel.timeLeft <= 0) {
    flash('TANKER LEAVING · PRESS ON', 2.5);
    done();
  }
}

function endRefuel() {
  refuel.end();
  sound.play(mission.music);
  player.setPose(player.pos, player.heading, 0, 0, 210);
  phase = 'leg';
  leg++;
  legWave = 0;
  waveCleared = true;
  nextWaveIn = 2;
  me.legStart();
  flash(`LEG ${leg + 1}`);
  setStage();
}

/** Points ahead of the jet to try for the target, nearest the nose first. */
function* spotsAhead(dists: number[]) {
  for (const dist of dists) {
    for (const off of [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9]) {
      const a = player.heading + off;
      yield [player.pos.x - Math.sin(a) * dist, player.pos.z - Math.cos(a) * dist] as const;
    }
  }
}

/** Ground changed for the target: x, z, radius and, for land, height. */
let reshaped: number[] | null = null;
function reshape(g: number[]) {
  reshaped = g;
  if (g.length === 4) terrain.addPad(g[0], g[1], g[2], g[3]);
  else terrain.addClearing(g[0], g[1], g[2]);
}

/** Open water ahead for a ship; carves a bay if there's none. */
function findWater(): [number, number, number] {
  for (const [x, z] of spotsAhead([5200, 4400, 6000, 3600])) {
    if (terrain.field.isOpenWater(x, z, 500)) return [x, 0, z];
  }
  const [x, z] = spotsAhead([5200]).next().value!;
  reshape([x, z, 1700]);
  return [x, 0, z];
}

/**
 * Low ground ahead for a base, levelled to stand on. Prefers places without
 * mountains crowding round, so there's a clear run in.
 */
function findLand(size: number): [number, number, number] {
  let best: [number, number, number] | null = null;
  let bestCost = Infinity;
  for (const [x, z] of spotsAhead([4600, 5200, 4000])) {
    const h = terrain.height(x, z);
    let rim = h;
    for (let a = 0; a < 8; a++) {
      rim = Math.max(rim, terrain.height(x + Math.cos(a * 0.785) * size * 1.4, z + Math.sin(a * 0.785) * size * 1.4));
    }
    const cost = Math.abs(h - 50) + Math.max(0, rim - h - 60) * 0.7 + (h < 5 ? 200 : 0);
    if (cost < bestCost) {
      bestCost = cost;
      best = [x, THREE.MathUtils.clamp(h, 16, 130), z];
    }
  }
  reshape([best![0], best![2], size, best![1]]);
  return best!;
}

function startBoss() {
  phase = 'boss';
  sound.play('boss');
  const kind = mission.boss;
  let at: [number, number, number];
  reshaped = null;
  if (kind === 'ship') at = findWater();
  else if (kind === 'jet') {
    const [x, z] = spotsAhead([4200]).next().value!;
    at = [x, Math.max(1000, terrain.ground(x, z) + 350), z];
  } else at = findLand(kind === 'airbase' ? 800 : 320);
  boss.spawn(kind, player, Math.round(mission.bossHp * level.bossHp * pilots()), ...at);
  targets = enemies.list.concat(boss.e);
  wave++;
  sendWave(mission.escorts);
  flash(`${boss.type.name} AHEAD · ${boss.type.orders}`, 3);
  setStage({ kind, hp: boss.maxHp, at, heading: boss.heading, ground: reshaped, sunk: false });
}

/** Others: put the host's target in the same place. */
function copyBoss(b: BossPlace) {
  phase = 'boss';
  if (b.ground && (numbers(b.ground, 3) || numbers(b.ground, 4))) reshape(b.ground);
  if (b.sunk) {
    bossSunk = true;
    return;
  }
  if (!numbers(b.at, 3) || !Number.isFinite(b.heading) || !(b.hp > 0)) return;
  sound.play('boss');
  boss.spawn(mission.boss, player, b.hp, b.at[0], b.at[1], b.at[2], b.heading);
  targets = enemies.list.concat(boss.e);
  flash(`${boss.type.name} AHEAD · ${boss.type.orders}`, 3);
}

/** The airbase puts up another fighter, if the sky isn't already full. */
function scramble(from: THREE.Vector3, dir: THREE.Vector3) {
  if (!(state === 'flight' || (leads() && inMission())) || enemies.aliveCount >= crowded(pilots())) return;
  enemies.launch(Math.random() < 0.6 ? 'F' : 'D', from, dir, wave + level.rank, nextPrey());
}

function damageBoss(amount: number) {
  if (!boss.alive) return;
  boss.e.hp -= amount;
  boss.e.flash = 0.15;
  if (follows()) {
    hits.add(0, amount, 0);
    boss.e.hp = Math.max(0.5, boss.e.hp); // only the host sinks it
    return;
  }
  if (boss.e.hp > 0) return;
  const won = award(BOSS_BONUS);
  sinkBoss(won);
  if (stage?.boss) stage.boss.sunk = true;
  if (leads()) news.push(['sunk', won]);
  later(5, () => cut(startApproach));
}

function sinkBoss(won: number) {
  boss.destroy();
  bossSunk = true;
  shake = Math.max(shake, 1.5);
  glare = 0.35;
  sound.explosion(0, true);
  sound.play(null);
  buzzPhone(120);
  popup(boss.e.pos, won);
  fx.explode(boss.e.pos, boss.e.dir, 2.4);
  if (lock.target === boss.e) lock.reset();
  flash(`TARGET DESTROYED  +${won}`, 3.5);
}

function startApproach() {
  clearCombat();
  boss.hide();
  targets = enemies.list;
  const first = phase !== 'approach'; // not another go
  phase = 'approach';
  sound.play('calm');
  topped = false;
  if (state === 'watch') {
    if (first) setStage();
    return;
  }
  approach.begin(player);
  // Open sea around the carrier and the whole approach path.
  const mid = approach.pathPoint(800, new THREE.Vector3());
  terrain.addClearing(mid.x, mid.z, 2400);
  const sea = approach.pathPoint(-450, new THREE.Vector3()); // and room for the ships around it
  terrain.addClearing(sea.x, sea.z, 2700);
  terrain.update(player.pos, Infinity);
  flash('LAND ON THE CARRIER', 3);
  if (first) setStage();
}

let steamT = 0;
/** On the catapult and off the bow; then the mission begins. */
function updateLaunch(dt: number) {
  const changed = launch.update(dt, input.fire || input.boost, input, player);
  // Steam leaks from the track, and streams off it behind the jet.
  steamT -= launch.stage === 'run' ? player.speed * dt : dt * 14;
  if (steamT <= 0 && launch.stage !== 'climb') {
    steamT = 4;
    const side = Math.sin(time * 37);
    fx.steam(drogue.copy(player.pos).add(toBandit.set(side * 1.3, DECK_Y + 0.5 - player.pos.y, launch.stage === 'run' ? 3 + side : 4 - 9 * Math.abs(Math.sin(time * 5)))));
  }
  if (launch.stage === 'run') shake = Math.max(shake, 0.5);
  if (!changed) return;
  if (launch.stage === 'run') {
    sound.catapult();
    shake = 1;
    buzzPhone(200);
  } else if (launch.stage === 'done') phase = 'leg';
}

function updateApproach(dt: number) {
  const before = approach.outcome;
  const gate = approach.gate;
  approach.update(dt, input, player);
  if (topped && messageAlpha <= 0) flash('WAITING FOR THE SQUAD', 2);
  if (approach.gate !== gate) {
    const [w, h] = Approach.gateSize(approach.d);
    if (Math.abs(approach.lat) < w && Math.abs(approach.h - Approach.glide(approach.d)) < h) sound.gate(gate);
  }
  if (before !== 'flying' || approach.outcome === 'flying') return;
  if (approach.outcome === 'crash') {
    die(approach.reason, true);
    return;
  }
  if (approach.outcome === 'trap') {
    flash(`LANDED · GRADE ${approach.grade}`, 3);
    shake = 0.8;
    sound.trap();
    buzzPhone(150);
    if (!net.active) later(3, showResults);
    else {
      topped = true;
      award(LANDING_BONUS[approach.grade] ?? 0);
      if (follows()) net.send({ t: 'landed', grade: approach.grade }, net.host);
      else landed(me.seat, approach.grade);
    }
  } else {
    flash('MISSED THE DECK · GO AROUND', 3);
    later(2.2, () => cut(startApproach));
  }
}

function showResults() {
  state = 'results';
  sound.tones(0, false, false);
  const grade = approach.grade || 'CRASH';
  const landBonus = award(LANDING_BONUS[grade] ?? 0);
  const isBest = saveRun();
  sound.play('title');
  if (grade !== 'CRASH') sound.fanfare();
  const last = missionIndex >= MISSIONS.length - 1;
  const rows: [string, string][] = [
    ['Bandits downed', String(me.kills)],
    ['Tanker', refueled ? `FULL  +${pay(REFUEL_BONUS)}` : 'MISSED'],
    [boss.type.name, bossSunk ? `KNOCKED OUT  +${pay(BOSS_BONUS)}` : '—'],
    ['Landing', grade === 'CRASH' ? 'CRASHED' : grade === 'BOLTER' ? 'BOLTER' : `GRADE ${grade}  +${landBonus}`],
  ];
  if (!last && unlocked < missionIndex + 2) {
    unlocked = missionIndex + 2;
    store.set(UNLOCK_KEY, String(unlocked));
  }
  $('rs-title').textContent = last ? 'CAMPAIGN COMPLETE' : `MISSION ${missionIndex + 1} COMPLETE`;
  $('rs-rows').innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
  $('rs-score').textContent = `SCORE ${score}${isBest ? '  ·  NEW BEST' : ''}`;
  $('rs-next').textContent = last ? 'TAP TO CONTINUE' : 'TAP FOR NEXT MISSION';
  showOverlay(resultsEl);
}

function leaveResults() {
  if (special && !net.active) return leaveHoliday();
  if (net.active) {
    if (finishedWell && missionIndex < MISSIONS.length - 1) missionIndex++;
    showSquad();
    return;
  }
  if (missionIndex < MISSIONS.length - 1) {
    missionIndex++;
    me.lives = Math.min(level.lives, me.lives + 1); // a fresh jet from the carrier
    showLoadout(false);
  } else {
    approach.end();
    applyMission(0);
    state = 'title';
    showOverlay(titleEl);
  }
}

// ---------------------------------------------------------------- combat

/** Points scale with difficulty. `award` adds them and says how many. */
const pay = (points: number) => Math.round(points * level.score);
function award(points: number) {
  const p = pay(points);
  score += p;
  if (follows() && p) net.send({ t: 'bonus', n: p }, net.host);
  return p;
}

function popup(at: THREE.Vector3, points: number) {
  if (points > 0) popups.push({ pos: at.clone(), text: `+${points}`, age: 0 });
}

/** A bandit is done for. `by` is the seat that got it. */
function destroyEnemy(e: Enemy, points: number, by = me.seat) {
  if (follows()) {
    // Show it at once; the host adds the kill and the points.
    enemies.ghost(e);
    blowUp(e, pay(points), true);
    return;
  }
  const mine = by === me.seat;
  const won = award(points);
  if (mine) me.kills++;
  const c = crew.get(by);
  if (c) c.kills++;
  if (leads()) news.push(['kill', e.id, by, won]);
  blowUp(e, mine ? won : 0, mine);
}

function blowUp(e: Enemy, points: number, mine: boolean) {
  e.alive = false;
  e.mesh.visible = false;
  const dist = e.pos.distanceTo(player.pos);
  const carry = e.dir.clone().multiplyScalar(e.speed);
  if (special) {
    // Nobody gets hurt at Christmas.
    fx.celebrate(e.pos, carry);
    sound.sparkle(dist);
  } else {
    fx.explode(e.pos, carry);
    sound.explosion(dist);
  }
  popup(e.pos, points);
  if (!special) glare = Math.max(glare, Math.min(0.3, 90 / Math.max(100, dist) - 0.1));
  if (mine) shake = Math.max(shake, 160 / Math.max(200, dist));
  if (lock.target === e) lock.reset();
}

/** Points for a bandit: tougher kinds and later waves pay more. */
const worth = (e: Enemy, base: number) => Math.round(base * wave * TYPES[e.kind].worth);

function onGunHit(e: Enemy, at: THREE.Vector3) {
  e.flash = 0.12;
  hitMarker = 0.25;
  fx.spark(at);
  sound.hit();
  if (e.boss) damageBoss(GUN_DAMAGE);
  else {
    if (follows()) hits.add(e.id, GUN_DAMAGE, 100);
    if ((e.hp -= GUN_DAMAGE) <= 0) destroyEnemy(e, worth(e, 100));
  }
}

function damagePlayer(amount: number) {
  if (me.shield > 0 || state !== 'flight' || fadeDir > 0) return;
  me.armor -= amount * level.damage;
  player.breakOff();
  damageFlash = 0.8;
  shake = Math.max(shake, 1.2);
  sound.damage();
  buzzPhone(90);
  if (me.armor <= 0) die('SHOT DOWN');
}

/** `intoGround`: the jet flew into something, so show the crash from outside. */
function die(reason: string, intoGround = false) {
  me.armor = 0;
  state = 'down';
  downTimer = 3.2;
  deathSpin = 0;
  me.lives--;
  if (follows()) net.send({ t: 'down' }, net.host);
  else if (leads()) lostJet(me.seat);
  crashed = intoGround;
  if (crashed) {
    crashAt.copy(player.pos);
    crashAt.y += 12; // keep the fireball out of the ground
    crashBlasts = 0;
    crashDir.copy(player.fwd).setY(0).normalize();
    fx.explode(crashAt, crashDir.clone().multiplyScalar(40), 2.2);
    glare = 0.5;
    shake = 1.5;
  } else fx[special ? 'celebrate' : 'explode'](player.pos, player.fwd.clone().multiplyScalar(player.speed * 0.3));
  sound.explosion(0, crashed);
  sound.play(null);
  buzzPhone(250);
  missiles.clear('enemy');
  lock.reset();
  flash(reason, 3);
}

function respawn() {
  me.replace();
  // High enough to clear any ridge in the next few seconds.
  let high = 0;
  for (let d = 0; d <= 2400; d += 150) {
    high = Math.max(high, terrain.ground(player.pos.x - Math.sin(player.heading) * d, player.pos.z - Math.cos(player.heading) * d));
  }
  player.pos.y = Math.max(player.pos.y, 700, high + 300);
  player.pitch = 0;
  player.roll = 0;
  player.steady();
  // Give the pilot room: nobody parked right on their nose.
  // (In a squad they may be busy with someone else: the shield has to do.)
  for (const e of enemies.list) {
    if (!net.active && e.alive && e.pos.distanceTo(player.pos) < 1500) {
      e.pos.addScaledVector(player.fwd, 2500);
      e.dir.subVectors(player.pos, e.pos).normalize();
      e.fireCooldown = 5 + Math.random() * 4;
    }
  }
  state = 'flight';
  sound.play(phase === 'boss' ? (boss.alive ? 'boss' : null) : mission.music);
  flash(me.jetsLeft());
}

function gameOver() {
  state = 'over';
  player.pullUp = MENU_PULL_UP;
  clearCombat();
  boss.hide();
  approach.end();
  refuel.end();
  afterFn = null;
  saveRun();
  overScoreEl.textContent = `SCORE ${score}`;
  showOverlay(overEl);
  sound.play('title');
  sound.failed();
  sound.tones(0, false, false);
}

const missileEvents = {
  hitEnemy: (e: Enemy) => {
    hitMarker = 0.35;
    if (follows() && !e.boss) hits.add(e.id, MISSILE_HIT, 150);
    if (e.boss) {
      fx.explode(e.pos.clone().setY(e.pos.y + 8), e.dir);
      sound.explosion(e.pos.distanceTo(player.pos));
      damageBoss(me.loadout.bossDamage);
    } else if ((e.hp -= MISSILE_HIT) <= 0) destroyEnemy(e, worth(e, 150));
    else {
      e.flash = 0.2;
      fx[special ? 'celebrate' : 'explode'](e.pos, e.dir.clone().multiplyScalar(e.speed), 0.6);
      sound.explosion(e.pos.distanceTo(player.pos));
    }
  },
  decoyed: (e: Enemy) => {
    if (follows()) hits.decoy(e.id);
    missiles.flaresFrom(e);
    sound.flare();
    flash('DECOYED · FIRE AGAIN', 1.4);
  },
  hitPlayer: (m: Missile) => {
    fx.explode(m.pos, player.fwd.clone().multiplyScalar(player.speed));
    damagePlayer(MISSILE_DAMAGE);
  },
  burst: (at: THREE.Vector3) => fx.spark(at),
  hitWard: (m: Missile) => {
    fx.explode(m.pos, santa.fwd.clone().multiplyScalar(santa.speed), 0.6);
    if (!follows()) santa.struck(escortEvents); // the host decides
  },
  bounced: (at: THREE.Vector3) => {
    fx.spark(at);
    sound.ui();
  },
};
guns.onBounce = missileEvents.bounced;

function enemyTryFire(e: Enemy, dir?: THREE.Vector3) {
  if (e.prey === santa) {
    const cap = Math.max(1, Math.min(mission.maxMissiles, 1 + Math.floor(wave / 2)) + level.missiles);
    if (!santa.inPlay || missiles.chasers(santa) >= cap + Math.floor((pilots() - 1) / 2)) return false;
    const m = missiles.incoming(toBandit.copy(e.pos).addScaledVector(e.dir, 10), e.dir, e.speed, santa);
    if (m) shot(m, SANTA_SEAT);
    return !!m;
  }
  const mate = e.prey === player ? null : (e.prey as Wingman);
  if (mate ? !mate.flying || mate.shielded : state !== 'flight' || me.shield > 0) return false;
  const most = Math.max(1, Math.min(mission.maxMissiles, 1 + Math.floor(wave / 2)) + level.missiles);
  if (missiles.activeEnemyMissiles() >= most * pilots()) return false;
  if (leads() && missiles.chasers(mate) >= 2) return false;
  const m = mate ? missiles.incoming(toBandit.copy(e.pos).addScaledVector(dir ?? e.dir, 10), dir ?? e.dir, e.speed, mate) : missiles.fireEnemy(e, dir);
  if (!m) return false;
  shot(m, mate?.seat ?? me.seat);
  if (!mate) sound.launch();
  return true;
}

/** Host: a missile is off, for the others to draw. */
function shot(m: Missile, seat: number) {
  if (leads() && net.online) news.push(['shoot', seat, ...m.pos.toArray().map(Math.round), ...m.dir.toArray().map((n) => Math.round(n * 1000) / 1000), Math.round(m.speed)]);
}

// ---------------------------------------------------------------- overlays and input

/** A press on a small button must not also start or resume the game behind it. */
function onPress(btn: HTMLElement, fn: () => void) {
  btn.addEventListener('pointerup', (e) => e.stopPropagation());
  btn.addEventListener('click', (e) => {
    if (e.detail > 0) btn.blur(); // a mouse click: keep Space and Enter for the game
    fn();
  });
}

const soundBtns = document.querySelectorAll<HTMLButtonElement>('.sound-btn');
function showSound() {
  soundBtns.forEach((b) => (b.textContent = settings.muted ? 'SOUND: OFF' : 'SOUND: ON'));
}
showSound();
function toggleSound() {
  settings.muted = !settings.muted;
  soundChanged();
}
function soundChanged() {
  saveSettings();
  sound.applyVolume();
  showSound();
}
soundBtns.forEach((b) => onPress(b, () => {
  if (state !== 'paused') sound.unlock();
  toggleSound();
}));
missionBtns.forEach((b, i) => onPress(b, () => pickMission(i)));
for (const b of levelBtns) onPress(b, () => pickDifficulty(b.dataset.value as DifficultyName));
guns.onBurst = (at) => fx.flak(at);
world.storm.onThunder = (near) => sound.thunder(near);

// Settings and the score table open on top of the title or pause screen.
let panel: HTMLElement | null = null;
const settingsEl = $('settings');
const noteEl = $('set-note');
const segments = [...settingsEl.querySelectorAll<HTMLElement>('.seg')];
const sliders = [...settingsEl.querySelectorAll<HTMLInputElement>('input[data-volume]')];

const mouseSpeed = $('mouse-speed') as HTMLInputElement;
mouseSpeed.addEventListener('input', () => {
  settings.mouseSpeed = Number(mouseSpeed.value);
  saveSettings();
});
// Only where there is a mouse.
const hasMouse = matchMedia('(any-pointer: fine)').matches;
document.querySelectorAll<HTMLElement>('.mouse-set').forEach((el) => (el.hidden = !hasMouse));
$('mouse-help').hidden = settings.mouse !== 'fly';

function showSettings() {
  for (const seg of segments) {
    const value = settings[seg.dataset.set as 'steer' | 'stickUp' | 'picture' | 'mouse' | 'mouseUp'];
    for (const b of seg.querySelectorAll('button')) {
      b.classList.toggle('on', b.dataset.value === value);
      b.setAttribute('aria-pressed', String(b.dataset.value === value));
    }
  }
  for (const s of sliders) s.value = String(settings[s.dataset.volume as 'music' | 'effects']);
  mouseSpeed.value = String(settings.mouseSpeed);
  $('mouse-help').hidden = settings.mouse !== 'fly';
  touchEl.classList.toggle('tilt', input.tilting);
}
function openPanel(el: HTMLElement) {
  panel = el;
  el.hidden = false;
  if (el === settingsEl) {
    noteEl.textContent = '';
    showSettings();
  }
  // Volume changes should be heard, even while the game itself is paused.
  if (state === 'paused') sound.hush();
  sound.unlock();
}
function closePanel() {
  if (!panel) return;
  panel.hidden = true;
  panel = null;
  if (state === 'paused') sound.suspend();
}
document.querySelectorAll<HTMLElement>('.settings-btn').forEach((b) => onPress(b, () => openPanel(settingsEl)));
onPress($('btn-scores'), () => {
  listRuns();
  openPanel($('scores'));
});
document.querySelectorAll<HTMLElement>('.panel .close').forEach((b) => onPress(b, closePanel));

for (const s of sliders) {
  s.addEventListener('input', () => {
    settings[s.dataset.volume as 'music' | 'effects'] = Number(s.value);
    settings.muted = false; // moving a slider means you want to hear it
    soundChanged();
    if (s.dataset.volume === 'effects') sound.ui();
  });
}
for (const seg of segments) {
  for (const b of seg.querySelectorAll('button')) {
    onPress(b, () => {
      noteEl.textContent = '';
      (settings as unknown as Record<string, string>)[seg.dataset.set!] = b.dataset.value!;
      if (seg.dataset.set === 'picture') applyPicture();
      if (seg.dataset.set === 'steer' && settings.steer === 'tilt') void tryTilt();
      saveSettings();
      showSettings();
      sound.ui();
    });
  }
}
async function tryTilt() {
  const ok = await input.startTilt();
  if (settings.steer !== 'tilt') return; // changed back while we waited
  if (!ok) {
    settings.steer = 'stick';
    saveSettings();
  }
  noteEl.textContent = ok
    ? 'Turn to bank, lean to climb or dive. Tap the left side to recenter.'
    : 'No tilt sensor available here, so the joystick stays on.';
  showSettings();
}
// Only phones and tablets can be tilted.
$('set-steer').hidden = !matchMedia('(pointer: coarse)').matches;
input.onRecenter = () => flash('RECENTERED', 1);

// Quitting loses the mission, so it takes two presses.
const quitBtn = $('btn-quit');
let quitArmed = false;
function armQuit(on: boolean) {
  quitArmed = on;
  quitBtn.textContent = on ? 'PRESS AGAIN TO QUIT' : 'QUIT';
}
onPress(quitBtn, () => {
  if (quitArmed) quit();
  else armQuit(true);
});
$('btn-pause').addEventListener('pointerup', () => pause());

/** First tap: unlock audio, wake the tilt sensor, go fullscreen and landscape on phones. */
function wakeFromGesture() {
  sound.unlock();
  if (settings.steer === 'tilt' && !input.tilting) void input.startTilt();
  const el = document.documentElement;
  if (matchMedia('(pointer: coarse)').matches && el.requestFullscreen && !document.fullscreenElement) {
    el.requestFullscreen({ navigationUI: 'hide' })
      .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
      .catch(() => {});
  }
}

function tryAgain() {
  if (net.active) showSquad();
  else showLoadout(true);
}
$('btn-holiday').hidden = !holidaySeason();
onPress($('btn-holiday'), () => {
  wakeFromGesture();
  sound.ui();
  special = SILENT_NIGHT;
  showLoadout(true);
});
onPress($('lo-back'), leaveHoliday);
onPress($('btn-squad'), () => {
  wakeFromGesture();
  sound.ui();
  showSquad();
});

titleEl.addEventListener('pointerup', () => {
  wakeFromGesture();
  sound.ui();
  showLoadout(true);
});
overEl.addEventListener('pointerup', () => {
  if (!overlayReady(800)) return;
  wakeFromGesture();
  tryAgain();
});
resultsEl.addEventListener('pointerup', () => {
  if (overlayReady(1200)) leaveResults();
});
for (const btn of loadoutEl.querySelectorAll<HTMLButtonElement>('button[data-loadout]')) {
  btn.addEventListener('pointerup', () => {
    if (!overlayReady()) return;
    wakeFromGesture();
    sound.ui();
    startMission(LOADOUTS[Number(btn.dataset.loadout)]);
  });
}

addEventListener('keydown', (e) => {
  if (e.repeat || (e.target instanceof HTMLInputElement && e.code !== 'Escape')) return; // typing, not flying
  if (e.code === 'KeyM') {
    toggleSound();
    if (state === 'flight') flash(soundBtns[0].textContent!, 1.2);
    return;
  }
  if (panel) {
    if (e.code === 'Escape') closePanel();
    return;
  }
  const go = e.code === 'Enter' || e.code === 'Space';
  if (go && e.target instanceof HTMLButtonElement) return; // pressing that button, not starting
  if (state === 'watch' && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
    nextWatched(e.code === 'ArrowLeft' ? -1 : 1);
  } else if (state === 'title' && go) {
    wakeFromGesture();
    showLoadout(true);
  } else if (state === 'over' && go && overlayReady(800)) {
    tryAgain();
  } else if (state === 'results' && go && overlayReady(1200)) {
    leaveResults();
  } else if (state === 'loadout' && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
    pickMission(missionIndex + (e.code === 'ArrowLeft' ? -1 : 1));
  } else if (state === 'loadout' && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) {
    const names = Object.keys(DIFFICULTIES) as DifficultyName[];
    pickDifficulty(names[names.indexOf(settings.difficulty) + (e.code === 'ArrowUp' ? 1 : -1)]);
  } else if (state === 'loadout' && /^Digit[123]$/.test(e.code)) {
    wakeFromGesture();
    startMission(LOADOUTS[Number(e.code.slice(5)) - 1]);
  } else if (e.code === 'Escape' || e.code === 'KeyP') {
    // The same press that freed the mouse has already opened the menu.
    if (e.code === 'Escape' && performance.now() - mouseLostAt < 400) return;
    if (!pauseEl.hidden) resume();
    else pause();
  }
});
/** The game holds the mouse only while there's a jet to fly and no menu over it. */
function syncMouse() {
  input.mouse.want((state === 'flight' || state === 'down') && pauseEl.hidden && !panel && settings.mouse === 'fly' && !document.hidden);
}
input.onView = () => {
  if (state !== 'flight' || !pauseEl.hidden || (phase !== 'leg' && phase !== 'boss')) return;
  settings.view = settings.view === 'chase' ? 'cockpit' : 'chase';
  saveSettings();
  sound.ui();
  flash(settings.view === 'chase' ? 'OUTSIDE VIEW' : 'COCKPIT', 1);
};
let mouseLostAt = -1e9;
// Esc gives the mouse back to the browser, which may keep the key press to itself.
input.mouse.onLost = () => {
  mouseLostAt = performance.now();
  pause();
};
function pause() {
  if (!inMission()) return;
  armQuit(false);
  lobby.draw(); // the pilot list
  pauseEl.hidden = false;
  syncMouse();
  $('pause-title').textContent = net.active ? 'SQUAD STILL FLYING' : 'PAUSED';
  if (net.active) return; // the others don't stop, so neither does the game
  stateBeforePause = state;
  state = 'paused';
  sound.suspend();
}
function resume() {
  pauseEl.hidden = true;
  if (state === 'paused') state = stateBeforePause;
  else return syncMouse(); // a squad's menu: the game never stopped
  syncMouse();
  input.recenter();
  touchEl.classList.toggle('tilt', input.tilting);
  sound.resume();
  last = performance.now();
}
/** Back to the title; the score so far still counts. */
function quit() {
  saveRun();
  net.leave();
  lobby.reset();
  leaveFlight();
  backToSolo();
  state = 'title';
  showOverlay(titleEl);
  sound.resume();
  sound.play('title');
  last = performance.now();
}
/** Clear away whatever mission is being flown. */
function leaveFlight() {
  if (follows() && inMission()) net.send({ t: 'out' }, net.host);
  resetSquad();
  sendPose(0, false);
  wingmen.clear();
  pauseEl.hidden = true;
  approach.end();
  refuel.end();
  boss.hide();
  clearCombat();
  if (special) santa.leaveScene();
  $('rs-stars').hidden = true;
  afterFn = fadeThen = null;
  fade = fadeDir = 0;
  messageAlpha = shake = damageFlash = ordersT = 0;
  fadeEl.style.opacity = '0';
}
pauseEl.addEventListener('pointerup', resume);
addEventListener('pointerup', (e) => {
  if (state === 'watch' && (e.target === canvas || e.target === hudCanvas)) nextWatched(1);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (!net.active) pause();
    sound.suspend(); // menus have music too
  } else if (state !== 'paused' || panel) sound.resume();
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
/** Rise and fall with the land; `attract.x` steers. */
function autopilot() {
  const ahead = terrain.ground(player.pos.x + player.fwd.x * 900, player.pos.z + player.fwd.z * 900);
  const climb = (Math.max(ahead, groundAt(player.pos.x, player.pos.z)) + 330 - player.pos.y) * 0.0012;
  attract.y = THREE.MathUtils.clamp((climb - player.pitch) * 1.5, -0.6, 0.8);
  return attract;
}
const drogue = new THREE.Vector3();
const chase = new ChaseView();
let outside = false; // this picture is from behind the jet
const sight = new THREE.Vector3();
let sightAt = 800; // metres ahead; the guns meet at 800
const wreck = new THREE.Vector3();
let wreckGone = false;
/** How much of the jet's bank the view leaves out, 0..1. */
let unlean = 0;
const toBandit = new THREE.Vector3();
const velocity = new THREE.Vector3();
let last = performance.now();
applyMission(missionIndex);

function frame(now: number) {
  requestAnimationFrame(frame);
  step(now);
}

// A host who looks at another tab mustn't freeze everyone's fight: the browser
// stops drawing the page, so a worker's timer runs the game meanwhile.
// (A locked phone stops that too; the others are told to wait.)
let ticker: Worker | null = null;
document.addEventListener('visibilitychange', () => {
  if (ticker || !idle() || !inMission()) return;
  ticker = new Worker(new URL('./ticker.ts', import.meta.url), { type: 'module' });
  ticker.onmessage = () => {
    if (idle() && inMission()) step(performance.now());
    else {
      ticker?.terminate();
      ticker = null;
    }
  };
});

function step(now: number) {
  const realDt = (now - last) / 1000;
  const dt = Math.min(0.05, realDt);
  last = now;
  if (state === 'paused') {
    if (panel) sound.update(true);
    return;
  }
  syncMouse();
  time += dt;
  // The rear view draws the world a second time for a few seconds: that's not
  // a reason to lower the picture for the rest of the session.
  if (mirrorOpen <= 0) watchFrameRate(realDt);

  input.update(dt, state !== 'flight' || idle() || player.move === 'loop' ? 'off' : phase === 'leg' || phase === 'boss' ? 'aim' : 'stick', player);
  const wantMissile = input.takeMissile();
  const wantFlare = input.takeFlare();
  const wantTrick = input.takeTrick();

  if (afterFn && state !== 'down') { // wait for a respawn before moving on
    afterT -= dt;
    if (afterT <= 0) {
      const fn = afterFn;
      afterFn = null;
      fn();
    }
  }

  const menu = state === 'title' || state === 'squad' || state === 'over' || state === 'loadout';
  if (shipIn > 0 && (shipIn -= dt) <= 0 && state === 'loadout') approach.carrier.prepare(renderer, camera, scene);
  if (menu) {
    // Attract mode: weave across the islands, rising and falling with the land.
    attract.x = Math.sin(time * 0.25) * 0.55;
    player.update(dt, autopilot());
    if (Math.abs(player.roll) > 0.35) fx.wingtips(player.pos, player.right, player.fwd, player.speed * dt, 0.5, 1.4);
  } else if (state === 'results') {
    // Parked on deck (or wherever the mission ended) behind the scoreboard.
  } else {
    if (state === 'watch') rideAlong(dt);
    const flying = state === 'flight';
    const combat = phase === 'leg' || phase === 'boss';

    if (phase === 'launch') {
      if (flying) updateLaunch(dt);
    } else if (phase === 'tanker') {
      if (flying) updateRefuel(dt);
    } else if (phase === 'approach') {
      if (flying) updateApproach(dt);
    } else if (flying) {
      if (idle()) {
        attract.x = 0.2; // a wide circle
        player.update(dt, autopilot());
        me.shield = 1;
      } else {
        const trick = wantTrick ?? (player.pullingOver ? 'loop' : null);
        if (trick && combat) {
          const no = player.trick(trick);
          if (!no) {
            sound.flyby(trick === 'left' ? -0.6 : trick === 'right' ? 0.6 : 0);
            buzzPhone(20);
          } else if (no !== 'busy') flash(no === 'low' ? (trick === 'loop' ? 'TOO LOW TO LOOP' : 'TOO LOW TO ROLL') : 'TOO HIGH TO LOOP', 1.2);
        }
        player.update(dt, input);
      }
      if (!hostSilent() && !idle() && !special) me.fuel -= dt * FUEL_BURN * level.fuel * (player.boosting ? 2 : 1);
      if (me.fuel <= 0 && fadeDir <= 0) {
        me.fuel = 0;
        die('FLAMEOUT');
      }
    }

    if (mission.escort && santa.active) updateEscort(dt);
    if (combat) {
      if (follows()) {
        enemies.follow(dt);
        if (phase === 'boss') boss.follow(dt, seabed);
      } else {
        enemies.update(dt, wave + level.rank, enemyTryFire);
        if (phase === 'boss') {
          boss.e.prey = leads() ? nearestJet(boss.e.pos) : player;
          boss.update(dt, boss.e.prey, enemyTryFire, seabed, scramble);
        }
      }
    }

    if (flying && combat) {
      lock.update(dt, player, targets);
      const fired = guns.update(dt, input.fire, player, targets, onGunHit);
      if (fired) {
        fx.gunFlash();
        shake = Math.max(shake, 0.12);
      }

      if (wantMissile) {
        if (me.missiles > 0) {
          missiles.firePlayer(player, lock.locked ? lock.target : null, me.missileSide);
          if (net.active) net.send({ t: 'fire', k: LOADOUTS.indexOf(me.loadout), s: me.missileSide, id: lock.locked ? lock.target!.id : -1 });
          me.missileSide = -me.missileSide;
          me.missiles--;
          sound.launch();
          shake = Math.max(shake, 0.35);
          buzzPhone(25);
        } else {
          flash('NO MISSILES', 1.2);
          sound.empty();
        }
      }
      if (wantFlare) {
        if (me.flares > 0) {
          missiles.dropFlares(player);
          if (net.active) net.send({ t: 'flares' });
          me.flares--;
          sound.flare();
          mirrorAge = 0;
        } else {
          flash('NO FLARES', 1.2);
          sound.empty();
        }
      }

      // Flying into land, sea or the target itself destroys the jet, shield or not.
      // (Not while the screen is fading to the next scene.)
      if (fadeDir <= 0 && state === 'flight' && (player.struck || boss.touches(player.pos) || approach.carrier.touches(player.pos))) die('CRASHED', true);

      // Bandits streaking past, then mid-air collisions.
      flybyCool = Math.max(0, flybyCool - dt);
      rammed = Math.max(0, rammed - dt);
      for (const e of enemies.list) {
        if (e.alive && flybyCool <= 0 && e.pos.distanceToSquared(player.pos) < 170 * 170) {
          flybyCool = 1.2;
          sound.flyby(toBandit.subVectors(e.pos, player.pos).normalize().dot(player.right));
          shake = Math.max(shake, 0.4);
        }
        if (e.alive && me.shield <= 0 && e.pos.distanceToSquared(player.pos) < 24 * 24) {
          if (follows()) hits.add(e.id, 999, 0);
          destroyEnemy(e, 0);
          damagePlayer(COLLISION_DAMAGE);
        }
      }
      if (boss.alive && boss.kind === 'jet' && rammed <= 0 && boss.e.pos.distanceToSquared(player.pos) < 36 * 36) {
        rammed = 1.5;
        damagePlayer(COLLISION_DAMAGE);
      }
    } else {
      guns.update(dt, false, player, targets, onGunHit);
    }
    missiles.update(dt, player, flying, targets, missileEvents);
    if (missiles.shaken > 0) {
      award(50 * missiles.shaken * Math.max(1, wave));
      missiles.shaken = 0;
      flash('EVADED', 1.2);
    }
    if (missiles.decoyed > 0) {
      missiles.decoyed = 0;
      flash('DECOYED', 1.2);
    }

    if (state === 'down') {
      downTimer -= dt;
      deathSpin += dt * 0.9;
      // Fuel and missiles cooking off as the wreck tumbles on.
      if (crashed && crashBlasts < 5 && 3.2 - downTimer > 0.3 * (crashBlasts + 1)) {
        crashBlasts++;
        const at = crashAt.clone().addScaledVector(crashDir, crashBlasts * 9);
        at.x += (Math.random() - 0.5) * 24;
        at.z += (Math.random() - 0.5) * 24;
        at.y = groundAt(at.x, at.z) + 14 + Math.random() * 12;
        fx.explode(at, new THREE.Vector3(0, 18, 0), 1.5);
        if (crashBlasts % 2) sound.explosion(500);
      }
      if (downTimer <= 0) {
        if (me.lives <= 0) {
          if (net.active) startWatching();
          else if (special) {
            // Nobody left to guard him: he makes his own way home, and we watch.
            santa.leave(true, escortEvents);
            downTimer = 0.5;
          } else gameOver();
        }
        else if (phase === 'approach') {
          // Another jet, another try.
          state = 'flight';
          me.armor = me.fuel = 100;
          fade = 1;
          fadeDir = -1;
          startApproach();
          flash(`${me.jetsLeft()} · TRY AGAIN`, 3);
        }
        else respawn();
      }
    }

    // The host's waves keep coming while the host is down.
    if ((state === 'flight' || (leads() && inMission())) && phase === 'leg' && !follows() && !mission.escort) updateLeg(dt);
    runSquad(dt);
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
  sendPose(dt, combatHud);
  wingmen.update(inMission() && (phase === 'leg' || phase === 'boss'));
  me.shield = Math.max(0, me.shield - dt);
  damageFlash = Math.max(0, damageFlash - dt);
  const threats = combatHud ? missiles.threats() : [];
  if (combatHud) sound.tones(lock.target ? lock.progress : 0, lock.locked, threats.length > 0);
  else sound.tones(0, false, false);
  sound.gun(combatHud && input.fire);
  sound.engine(player.speed, player.boosting, state === 'flight');
  sound.wind(player.speed, Math.min(1, Math.abs(Math.sin(player.roll)) * (player.pulling ? 1 : 0.4)), state === 'flight');
  sound.rain(world.mood.storm && (state === 'flight' || state === 'down'));
  sound.fuelFlow(state === 'flight' && phase === 'tanker' && refuel.contact);
  sound.cautions(combatHud && player.lowAlt && threats.length === 0, combatHud && me.fuel < 25);
  sound.update(state !== 'flight' || phase === 'boss' || enemies.aliveCount > 0);
  missileBtn.classList.toggle('ready', combatHud && lock.locked);
  touchEl.classList.toggle('nav', state === 'flight' && !combatHud);
  if (combatHud) fx.vapor(enemies.list, player.pos, dt);
  fx.update(dt);
  terrain.update(camera.position);
  trees.update(camera.position, dt);
  brush = Math.max(0, brush - dt * 3);
  brushWait -= dt;
  if (state === 'flight') {
    const deep = trees.brushing(player.pos);
    if (deep > 0) {
      brush = Math.max(brush, deep);
      if (brushWait <= 0) {
        brushWait = 0.14;
        trees.scatter(player.pos, player.fwd, player.speed, deep);
        sound.rustle(deep);
        buzzPhone(15);
      }
    }
  }

  // Camera = cockpit.
  camera.position.copy(player.pos);
  camera.quaternion.copy(player.quat);
  // Whoever asked their device for less motion sees the move, but isn't tumbled by it.
  if (calmMotion && (player.move || player.spin)) camera.quaternion.setFromEuler(new THREE.Euler(player.calmPitch, player.heading, player.roll, 'YXZ'));
  // With the mouse, the horizon stays flatter: right on the desk is right on the screen.
  unlean += ((state === 'flight' && input.aiming ? 0.6 : 0) - unlean) * Math.min(1, dt * 5);
  let viewRoll = player.roll * (1 - unlean) + (calmMotion ? 0 : player.spin + (player.inverted ? Math.PI : 0));
  if (unlean > 0.001) camera.rotateZ(-player.roll * unlean);
  // Outside view: in a fight, and to see your own jet go down. Refuelling and landing need the cockpit.
  const launching = state === 'flight' && phase === 'launch';
  outside = settings.view === 'chase' ? combatHud || launching || (state === 'down' && !crashed && outside) : false;
  if (outside && state === 'flight') {
    chase.place(camera, player, dt, calmMotion ? 0 : rush, groundAt, calmMotion);
    viewRoll = chase.roll;
    showJet.position.copy(player.pos);
    if (launching) showJet.position.y -= 0.7 * launch.gear; // down on its wheels
    showJet.quaternion.copy(player.quat);
    burner.scale.setScalar((player.boosting ? 3.8 : 2.4) + Math.random() * 0.5);
    if (Math.abs(player.roll) > 0.6 || player.move) fx.wingtips(player.pos, player.right, player.fwd, player.speed * dt, 0.5, 0.7);
    wreckGone = false;
  } else if (!outside) chase.cut();
  // Blink while shielded, like teammates do.
  showJet.visible = menu || (outside && !wreckGone && (state === 'down' || me.shield <= 0 || Math.floor(time * 8) % 2 === 0));
  if (menu) {
    // Outside view: drift slowly around the jet, always above the ground.
    showJet.position.copy(player.pos);
    showJet.quaternion.copy(player.quat);
    burner.scale.setScalar(2.6 + Math.random() * 0.5);
    const a = player.heading + Math.sin(time * 0.09) * 1.1 + 0.35;
    camera.position.x += Math.sin(a) * 34;
    camera.position.z += Math.cos(a) * 34;
    camera.position.y += 7 + Math.sin(time * 0.13) * 4;
    camera.position.y = Math.max(camera.position.y, groundAt(camera.position.x, camera.position.z) + 15);
    camera.lookAt(player.pos.x, player.pos.y - 1, player.pos.z);
  }
  if (hero) {
    hero.gear.visible = launching && launch.gear > 0;
    hero.gear.scale.y = Math.max(0.01, launch.gear);
  }
  fx.placeMuzzle(player.pos, player.right, player.up, player.fwd, dt);
  rush += ((state === 'flight' && player.boosting ? 1 : 0) - rush) * Math.min(1, dt * 4);
  const fov = baseFov + (calmMotion ? 0 : rush * 7);
  if (Math.abs(camera.fov - fov) > 0.01) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  if (state === 'down') {
    if (crashed) {
      // From behind and above the impact, with smoke pouring off it.
      camera.position.copy(crashAt).addScaledVector(crashDir, -120 - deathSpin * 12);
      camera.position.y = Math.max(crashAt.y + 45, groundAt(camera.position.x, camera.position.z) + 20);
      camera.lookAt(crashAt.x, crashAt.y + 12, crashAt.z);
      fx.trail(drogue.copy(crashAt).setY(crashAt.y + Math.random() * 30), true);
    } else if (outside) {
      const t = 3.2 - downTimer;
      wreck.copy(player.pos).addScaledVector(player.fwd, player.speed * 0.6 * t);
      wreck.y -= 40 * t * t;
      if (!wreckGone && wreck.y < groundAt(wreck.x, wreck.z) + 5) {
        wreckGone = true;
        fx.explode(wreck, new THREE.Vector3(0, 30, 0), 1.8);
        sound.explosion(400);
      }
      if (!wreckGone) {
        showJet.position.copy(wreck);
        showJet.quaternion.copy(player.quat);
        showJet.rotateX(-Math.min(1.1, deathSpin * 0.6));
        showJet.rotateZ(deathSpin * 2.5);
        fx.trail(wreck, true);
      }
      chase.watchFall(camera, player, showJet.position, t, dt, groundAt);
      viewRoll = 0;
    } else {
      camera.rotateZ(deathSpin);
      camera.rotateX(-deathSpin * 0.35);
    }
  }
  if (state === 'watch') {
    // Behind and above the jet we ride along with.
    const back = wingmen.get(watching)?.flying ? 46 : 160;
    camera.position.addScaledVector(player.fwd, -back);
    camera.position.y = Math.max(player.pos.y + back * 0.28, groundAt(camera.position.x, camera.position.z) + 25);
    camera.lookAt(player.pos.x + player.fwd.x * 60, player.pos.y, player.pos.z + player.fwd.z * 60);
  }
  shake = Math.max(0, shake - dt * 2);
  // Rough air: boosting, hard turns and skimming the ground all rattle the jet.
  let rough = 0;
  if (state === 'flight') {
    if (player.boosting) rough += 0.08;
    if (player.pulling) rough += 0.1;
    if (combatHud) rough += 0.12 * THREE.MathUtils.clamp(1 - (player.pos.y - groundAt(player.pos.x, player.pos.z)) / 200, 0, 1);
  }
  const buzz = calmMotion ? 0 : shake + rough;
  if (buzz > 0) {
    camera.rotateX((Math.random() - 0.5) * 0.01 * buzz);
    camera.rotateY((Math.random() - 0.5) * 0.01 * buzz);
  }
  if (brush > 0 && !calmMotion) {
    camera.rotateX(Math.sin(time * 71) * 0.004 * brush);
    camera.rotateZ(Math.sin(time * 53) * 0.006 * brush);
  }
  // The ships you left behind are out of sight a few miles on.
  if (phase === 'leg' && approach.carrier.visible && approach.carrier.position.distanceToSquared(player.pos) > 6500 * 6500) approach.end();
  approach.carrier.update(dt);
  hero?.over(world.mood.deep);
  world.update(time, camera, menu ? 0 : -viewRoll, dt, velocity.copy(player.fwd).multiplyScalar(player.speed));

  // Lay the sights where the rounds will be at the target's distance.
  sightAt += ((outside ? targetRange() : 800) - sightAt) * Math.min(1, dt * 8);
  sight.copy(player.pos).addScaledVector(player.fwd, sightAt);
  camera.updateMatrixWorld();

  if (!document.hidden) {
    world.prepare(renderer, camera);
    renderer.render(scene, camera);
    renderMirror(dt, combatHud);
  }

  messageAlpha = Math.max(0, messageAlpha - dt);
  ordersT = Math.max(0, ordersT - dt);
  hitMarker = Math.max(0, hitMarker - dt);
  glare = Math.max(0, glare - dt * 1.6);
  for (const p of popups) p.age += dt;
  if (popups.length && popups[0].age > POPUP_LIFE) popups.shift();
  if (state === 'watch') {
    const w = wingmen.get(watching);
    hud.drawWatch({
      name: w?.flying ? `WATCHING ${w.name}` : phase === 'tanker' ? 'THE SQUAD IS REFUELLING' : phase === 'approach' ? 'THE SQUAD IS LANDING' : 'NO ONE IN SIGHT',
      color: w?.flying ? w.color : '#d5ecff',
      status: fightStatus(), score, message, messageAlpha,
      hint: benched ? `YOU JOIN THE NEXT ${phase === 'approach' ? 'MISSION' : 'FIGHT'}` : wingmen.list.filter((t) => t.flying).length > 1 ? 'TAP OR ◀ ▶ FOR THE NEXT PILOT' : 'OUT OF JETS',
    });
  } else if (state === 'down') {
    hud.drawMessage(message, messageAlpha);
  } else if (launching) {
    hud.drawMessage(message, messageAlpha);
  } else if (state === 'flight' && phase === 'tanker') {
    hud.drawRefuel({ camera, refuel, drogue: refuel.drogueWorld(drogue), fuel: me.fuel, score, message, messageAlpha });
  } else if (state === 'flight' && phase === 'approach') {
    hud.drawLanding({ camera, approach, player, score, message, messageAlpha });
  } else if (combatHud) {
    hud.draw({
      player, enemies: targets, camera, score, status: fightStatus(), message, messageAlpha, firing: input.fire, hitMarker,
      lockTarget: lock.target,
      lockProgress: lock.progress,
      locked: lock.locked,
      threats,
      armor: me.armor,
      lives: me.lives,
      missiles: me.missiles,
      flares: me.flares,
      damageFlash,
      fuel: me.fuel,
      lockCone: lock.cone,
      bossHealth: phase === 'boss' && boss.alive ? boss.e.hp / boss.maxHp : null,
      rush: calmMotion ? 0 : rush,
      glare: calmMotion ? 0 : glare,
      popups,
      roll: viewRoll,
      sight,
      ward: santa.inPlay ? {
        name: mission.escort!.who, tag: santa.magic > 0 ? ` ☆${Math.ceil(santa.magic)}s` : ' ★', pos: santa.pos, cheer: santa.cheer, chased: missiles.chasers(santa) > 0,
        stop: santa.next?.pos ?? null, stopName: `VILLAGE ${santa.stop + 1}`,
        orders: ordersT > 0 ? '' : missiles.chasers(santa) > 0 ? mission.escort!.underFire : mission.escort!.orders,
      } : null,
      orders: ordersT > 0 ? { title: mission.escort!.orders, text: mission.escort!.why, alpha: ordersT } : null,
      aim: input.aiming ? input.mouse.dir : null,
      mates: wingmen.list.filter((t) => t.visible),
    });
    hud.drawMirror(mirrorOpen);
  } else {
    hud.clear();
  }
}

/** How far away the bandit in the sights is; 800 m (where the guns meet) when there's none. */
function targetRange() {
  let best = 0.1; // radians off the nose
  let range = 800;
  for (const e of targets) {
    if (!e.alive) continue;
    toBandit.subVectors(e.pos, player.pos);
    const d = toBandit.length();
    if (d > 1800) continue;
    const off = player.fwd.angleTo(toBandit);
    if (off < best) {
      best = off;
      range = Math.max(150, d);
    }
  }
  return range;
}

/** Top-right line: how far along the fight is. */
function fightStatus() {
  if (phase === 'tanker' || phase === 'approach') return '';
  const bandits = enemies.aliveCount;
  if (mission.escort) return `VILLAGE ${Math.min(santa.stop + 1, mission.escort.stops)}/${mission.escort.stops}  ·  ${mission.escort.cargo} ${santa.sack + santa.delivered}  ·  BANDITS ${bandits}`;
  return phase === 'boss'
    ? (boss.alive ? `TARGET: ${boss.type.name}  ·  BANDITS ${bandits}` : 'TARGET DESTROYED')
    : `LEG ${leg + 1}  ·  WAVE ${legWave}/${mission.legs[leg]?.length ?? 0}  ·  BANDITS ${bandits + reserve.length}`;
}

/** The view behind the jet, drawn into a small window over the cockpit view. */
function renderMirror(dt: number, show: boolean) {
  if (mirrorAge >= 0) {
    mirrorAge += dt;
    if (!show || mirrorAge > MIRROR_MAX || (mirrorAge > MIRROR_MIN && !missiles.flaresBurning())) mirrorAge = -1;
  }
  if (!show) input.setSix(false);
  // Open while flares are working, or for as long as the player looks back.
  const want = mirrorAge >= 0 || (show && input.lookBack);
  mirrorOpen = THREE.MathUtils.clamp(mirrorOpen + (want ? dt : -dt) * 6, 0, 1);
  if (mirrorOpen <= 0) return;
  // Just ahead of and above the nose, looking back past your own jet.
  rearCam.position.copy(player.pos).addScaledVector(player.fwd, 22).addScaledVector(player.up, 5);
  rearCam.quaternion.copy(player.quat);
  rearCam.rotateY(Math.PI);
  rearCam.rotateX(-0.1);
  const r = hud.mirrorRect(mirrorOpen);
  if (rearCam.aspect !== r.w / r.full) {
    rearCam.aspect = r.w / r.full;
    rearCam.updateProjectionMatrix();
  }
  // Show the jet itself only for this render.
  showJet.visible = true;
  showJet.position.copy(player.pos);
  showJet.quaternion.copy(player.quat);
  burner.scale.setScalar((player.boosting ? 3.4 : 2.2) + Math.random() * 0.5);
  const full = renderer.getSize(mirrorSize);
  const y = full.y - r.y - r.full; // WebGL counts up from the bottom
  // Slide down from the top edge: the view keeps its full size, the window clips it.
  renderer.setViewport(r.x, y, r.w, r.full);
  renderer.setScissor(r.x, y + r.full - r.h, r.w, r.h);
  renderer.setScissorTest(true);
  renderer.render(scene, rearCam);
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, full.x, full.y);
  showJet.visible = false;
}
const mirrorSize = new THREE.Vector2();
if (net.resume()) showSquad(); // reloaded while in a squad
requestAnimationFrame(frame);

if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__bh = {
    santa, net, wingmen, lobby, me, player, enemies, missiles, lock, fx, boss, refuel, approach, launch, input, terrain, trees, showJet, chase, sound, camera, renderer, world,
    settings, get: () => ({ state, runId, phase, missionIndex, unlocked, score, wave, leg, legWave, armor: me.armor, fuel: me.fuel, lives: me.lives, missilesLeft: me.missiles, flaresLeft: me.flares, shield: me.shield, kills: me.kills, refueled, bossSunk, fade, quality, rush, glare, popups: popups.length }),
    setArmor: (a: number) => (me.armor = a),
    setFuel: (f: number) => (me.fuel = f),
    killAll: () => enemies.list.forEach((e) => {
      if (!e.alive) return;
      if (follows()) hits.add(e.id, 99, 100);
      destroyEnemy(e, worth(e, 100));
    }),
    squad: () => ({ crew: [...crew.values()], pilots: pilots(), reserve, stageNo, wanted, topped, benched, watching, phaseT, doneT, prey: enemies.list.filter((e) => e.alive).map((e) => (e.prey === player ? me.seat : (e.prey as Wingman)?.seat)) }),
    holiday: (i = 1, d: DifficultyName = settings.difficulty) => {
      special = SILENT_NIGHT;
      level = DIFFICULTIES[d];
      score = 0;
      me.lives = level.lives;
      applyMission(missionIndex);
      startMission(LOADOUTS[i]);
    },
    /** Run the game on without drawing it. */
    skipAhead: (seconds: number, each?: () => void) => {
      for (let i = 0; i < seconds * 30; i++) {
        each?.();
        step(last + 1000 / 30);
      }
      last = performance.now();
    },
    hitBoss: (n: number) => damageBoss(n),
    start: (i = 1, m = missionIndex, d: DifficultyName = settings.difficulty) => {
      settings.difficulty = d;
      level = DIFFICULTIES[d];
      me.lives = level.lives;
      runId = Date.now();
      applyMission(m);
      startMission(LOADOUTS[i]);
    },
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
