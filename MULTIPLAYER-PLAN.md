# Blue Horizon — Co-op Multiplayer Plan

**Goal:** up to 8 pilots fly a mission together from their own devices.
**Connecting:** the same way as two-player chess (`chess-ai/js/friend.js`): one pilot creates a game and reads out a 5-digit code, the others type it in.
**Server:** Zero Sparse (`hosting-api`), a new `squads.go` beside `rooms.go`.
**Status:** steps S1–S5 built and tested locally (2026-12-20). Next: S6, deploying the server. Written 2026-12-20.

---

## 1. Decisions (2026-12-20)

| Question | Decision |
|---|---|
| Hosting | Zero Sparse at `https://blue-horizon.zerosparse.com`, which goes on the squads origin list |
| Transport | WebSocket through the existing Cloudflare tunnel and Caddy. The chess relay's long-polling can't carry 15 updates a second per pilot |
| Server library | `github.com/coder/websocket` (no dependencies of its own). The first new server dependency since SQLite |
| Squad size | 2–8 pilots |
| Lives | Each pilot has their own. Out of lives: watch a teammate until the mission ends |
| Names | Automatic call signs and colours (VIPER, GHOST, …). Players type nothing, so the server holds no personal data |
| Joining late | Allowed. The code keeps working after Start while there's a free seat. The host can close the squad to new pilots and remove a pilot (see §6) |

## 2. Connecting (same flow as chess)

1. Title screen gains **Fly together**, which opens **Create game** and **Join game**.
2. **Create:** the page asks the server for a squad and shows its 5-digit code large, with "Read this code to your wingmen". The creator is the **host**.
3. **Join:** type the code. The joining pilot gets a seat, a call sign and a colour.
4. **Lobby:** everyone sees the code and the list of pilots (call sign + colour). The host picks mission and difficulty. Each pilot picks their own loadout. The host presses **Start** (needs 2 or more pilots).
5. **Joining a mission in progress:** the same code works. The new pilot picks a loadout, then waits for a safe moment to appear (see §6).
6. Each seat's token is kept in `sessionStorage` (as `zs-chess-room` is in chess), so a reload goes back into the squad.
7. **Leave** frees the seat. When the host leaves, version 1 ends the mission for everyone ("Host left").

Codes are digits because letters sound alike over the phone. Unlike chess, the code keeps working for the life of the squad (unless the host closes it), so the joining rate limit and the host's **Close** and **Remove** matter more (see §9).

## 3. Server: `squads.go` (Zero Sparse)

Same rules as `rooms.go`: in memory only, gone after a restart, no names, no cookies, only listed sites (`SQUAD_ORIGINS`, or reuse `ROOM_ORIGINS`), and per-visitor rate limits on create and join.

**Routes:**
- `POST /api/squads/new` → `{code, token, seat}`
- `POST /api/squads/join {code}` → `{code, token, seat}`
- `GET /api/squads/ws?code=…&token=…` → WebSocket upgrade. The token travels only over TLS; the server never logs query strings for this path.

**Relay rules (the server never reads game data):**
- The server stamps each message with the sender's seat and forwards it to the others. A message may name a single seat (`to`) instead.
- Its own messages: `hello` (your seat, the roster, whether the game has started), `joined`, `left`, `host-left`, `start`, `closed`/`opened`, `removed`.
- Only the host may send `start`, `close`, `open` and `remove` (a seat). `join` is refused when the squad is full or closed. A removed pilot's token stops working, and that visitor can't rejoin the squad with the code.
- Limits: 8 seats, at most 4 KB per message, about 40 messages a second per seat (more is dropped, and a flood closes that connection), 500 squads at once.
- Lifetime: a code nobody joined lasts 30 minutes. A squad with no one connected for 10 minutes is removed.
- **Timeouts:** the server's 30 s `WriteTimeout`/`ReadTimeout` stay on the connection after the upgrade, so `squads.go` clears them and keeps its own: ping every 20 s, drop a pilot after 45 s of silence. The ping also stops Cloudflare closing an idle socket (it does so at 100 s).

**Tests** (`squads_test.go`): create/join/full squad, wrong code or token, origin refused, joining after start, joining refused when closed or full, removed pilot shut out, fan-out and `to`, size and rate limits, ping timeout, host leaving, expiry.

**Process:** follow HOSTING-STATUS.md: tests in the throwaway Go container, then the owner approves the deploy and the push separately. Bump VERSION (`step-squads`), keep backups as usual. Restarting the api ends squads in flight, as it does chess games.

**Local development:** run the api on `127.0.0.1:8099` as for chess. The game picks the local server when served from localhost.

## 4. Who decides what

| Thing | Decided by | Why |
|---|---|---|
| Own jet: position, speed, guns, flares | Each pilot's device | Flying must feel instant. Co-op, so nothing to gain by cheating |
| Hits by your guns or missiles on bandits | The shooter | Gunfire feels instant even with lag. Sent to the host as "hit bandit 7 for 0.5" |
| Bandits' flight, waves, boss, phases, score | The host | One copy of the mission, so everyone sees the same fight |
| Which pilot a bandit attacks | The host | Spreads the bandits over the squad |
| Whether an enemy missile hits you | The pilot it chases | Break turns, flares and the SIX view keep working with no lag |
| Your lives and respawn | You, reported to all | Per-pilot lives |

## 5. Messages (JSON to start with)

Rates are the targets. If JSON turns out too heavy, poses and snapshots can move to binary later without changing anything else.

**From every pilot:**
- `pose`, 15 a second: position, rotation (quaternion), speed, boosting, guns firing, afterburner. About 120 bytes.
- `fire`: missile launched (from, direction, target bandit id). Everyone draws it; the shooter decides the hit.
- `flares`: burst dropped. Everyone draws them. Only enemy missiles chasing this pilot can bite.
- `hit`: bandit id and damage → host.
- `down` / `respawn` / `out` (no lives left).
- `ready`: finished refuelling or landing.

**From the host:**
- `snap`, 10 a second: every live bandit's id, position, direction, health; boss health. About 30 bytes a bandit.
- `spawn` / `killed` (bandit id, who scored it) / `wave` / `phase` (leg, tanker, boss, approach, results).
- `shoot`: a bandit fired a missile at seat N. Pilot N flies it; the others draw it from N's reports.
- `score`: squad score and kills per pilot.
- `catchup` (to one new pilot): the mission, difficulty, phase, leg and wave, squad score, every live bandit and the boss, so a late joiner starts in the same fight.

**Smoothing:** other pilots' jets and the host's bandits are drawn about 100 ms in the past, between the last two updates, and guessed ahead for at most 250 ms if updates stop.

**Bandwidth for 8 pilots:** each device receives about 7 × 15 poses + 10 snapshots of up to 24 bandits a second, roughly 20 KB/s. Fine on phones.

## 6. Co-op rules

**Enemy numbers:**
- Enemies per wave × **(1 + 0.75 per extra pilot)**, rounded. 2 pilots: 1.75×, 4 pilots: 3.25×, 8 pilots: 6.25×.
- At most **24 bandits alive at once**. Extra enemies come in follow-on waves, so the host's device and phones keep their frame rate.
- **Boss health × number of pilots.**
- Enemy missile cap (`mission.maxMissiles` + difficulty) × number of pilots, and at most 2 missiles chasing any one pilot.
- Difficulty (Easy, Normal, Hard) works as now, picked by the host.

**Lives and being shot down:**
- Each pilot starts with the difficulty's lives and respawns near the squad as now (shield, half missiles, at least 8 flares).
- Out of lives: chase camera on a teammate (cycle with the arrow keys or a tap), with that pilot's HUD greyed. The pilot stays in the squad for the next mission.
- The mission fails only when every pilot is out of lives.

**Joining late:**
- The new pilot gets the host's `catchup`, picks a loadout, and sees the fight from a chase camera on the host until a safe moment to appear.
- **When:** at once during a combat leg or the boss; after the phase ends during refuelling or landing (they'd have no tanker or approach set up).
- **Where:** beside a teammate, a little behind and above, with the respawn shield. Full fuel and armor, the difficulty's lives, the loadout's missiles, 8 flares.
- **Enemy numbers** use the new squad size from the next wave. The boss's health is set when the boss phase starts and doesn't change mid-fight.
- **Score:** a late joiner adds to the squad score from when they arrive. The results screen marks them "joined late".
- **Squad full** (8 pilots): the joining screen says so.
- **Host controls in the pause menu:** **Close to new pilots** / **Open to new pilots**, and **Remove** next to each pilot.

**Phases:**
- **Refuelling:** each pilot gets their own tanker and basket, placed apart so tankers don't collide. The mission moves on when everyone is `ready`, or after 90 s (a pilot who missed it keeps their fuel as it was).
- **Boss:** as now, with health scaled.
- **Carrier landing:** each pilot lands on their own copy of the carrier and gets their own grade. Results wait for everyone or 120 s. Other jets are hidden during the landing so they don't clutter the approach.

**Score:** one squad score on the results screen, plus each pilot's kills, deaths and landing grade. Best runs keep solo and co-op scores separately.

## 7. Game code changes

- **`Pilot`** (new, from `main.ts`): armor, fuel, lives, missiles, flares, shield, kills, loadout. `main.ts` keeps one local `Pilot` and a list of remote ones. Needed anyway before more weapons get added.
- **`src/net.ts`** (new): connection, reconnect with backoff (like `listen()` in chess), sending at fixed rates, smoothing buffers, the message types above. Does nothing in solo play.
- **`src/squad.ts`** (new): lobby screen, call signs, colours, roster in the HUD.
- **Remote jets:** the `makeJetGeometry` jet in each pilot's colour, with afterburner glow, tracers and a call-sign tag in the HUD when in view. Teammates appear as coloured dots on the radar.
- **`enemies.ts`:** stable bandit ids; a "follow snapshots" mode for non-hosts (no AI, just smoothing); target choice across pilots on the host.
- **`missiles.ts`:** enemy missiles know which seat they chase; remote missiles and flares are drawn only.
- **Collisions:** no collisions between teammates (too punishing with lag).
- **Pausing:** in co-op, pause opens the menu but the game keeps running.
- **Solo play is untouched:** with no squad, the game takes exactly today's paths.

## 8. Steps

| Step | Work | Check before the next |
|---|---|---|
| S1 | `squads.go` + tests, local only | Tests pass in the Go container; two browser tabs talk through the local api |
| S2 | `Pilot` refactor in the game, no networking | Solo play unchanged (all 4 missions, refuel, landing, respawn) |
| S3 | `net.ts` + lobby: create, join, roster, start, reload rejoin | Several tabs connect locally and see each other's jets fly |
| S4 | Host-run mission: snapshots, hits, kills, enemy targets, scaling | 2–4 tabs clear a mission locally, with simulated lag (150 ms, some loss) |
| S5 | Lives, chase camera, refuel and landing per pilot, results screen, joining late, host close and remove | A full mission start to finish with 3+ tabs, one tab joining halfway, in each phase |
| S6 | Owner approves the server deploy (`step-squads`), then the push | Health check, existing sites unchanged, chess still works |
| S7 | Game live on Zero Sparse; a real game on 2+ devices over the internet | Owner plays a mission with friends |

## 9. Risks

- **The host's device does the most work.** The pilot with the strongest device should create the game; the lobby can say so.
- **Strangers guessing a code:** the code now stays open for the whole squad's life. With the 40 joins an hour per visitor limit and up to 500 squads at once, a determined guesser could land in some squad within a few hours. Mitigations: the host's **Close** and **Remove**; the lobby shows "New pilot: GHOST joined"; the host can close the squad once everyone's in. If it becomes a problem, codes could grow to 6 digits for squads only.
- **Host leaving ends the mission** in version 1. Moving the mission to another pilot can come later.
- **Lag on bandits:** others see bandits about 100–150 ms late. Shooter-decided hits hide most of it; a bandit hit just as the host destroys it can count twice, so the host ignores hits on dead bandits.
- **Server restarts end games in flight**, as for chess. Deploys should avoid busy times.
- **Phones:** 24 bandits plus 7 jets, tracers and missiles is more than a solo mission. Test S4 on a mid-range phone early.
