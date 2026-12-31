# Blue Horizon — Build Plan

**Name:** *Blue Horizon*. Original name, art, music and characters only: no film or game branding.
**Inspiration:** the gameplay loop of classic late-1980s console carrier-jet shooters (cockpit view, waves, refueling, carrier landings).
**Stack:** HTML + CSS + JavaScript, Three.js, Vite build, mobile-first (landscape), hosted only on zerosparse.com (owner ingests the repo).
**License:** all code and assets original, MIT.

---

## 1. Gameplay loop (mechanics only)

| Classic mechanic | Our version |
|---|---|
| First-person cockpit view, crosshair, horizon tilts as you bank | Same: 3D cockpit camera, HUD crosshair, real roll/pitch |
| Pre-mission weapon pick (3 missile types, trade-off range vs. count) | Loadout screen: 3 original missile types (e.g. short/agile, medium, long/slow), different counts |
| Guns (unlimited) + limited missiles | Same |
| Enemy fighters attack in waves; enemy missiles must be dodged by banking | Same, plus missile-warning tone and on-screen arrow; flares as an optional assist |
| Fuel gauge drains; mid-air refueling between legs | Refueling mini-game: line up with the tanker drogue, hold steady for a few seconds |
| Mission ends with a big target (carrier, sub, base, etc.) | Boss target per mission (destroyer, coastal battery, airbase, mothership-style command jet) |
| Carrier landing with speed/altitude readouts; crash = lose a life | Landing approach: hold glide slope, speed and lineup; grade A–F with bonus points |
| 4 missions, lives, score | 4 missions, 3 lives, score + local high score |

## 2. Technical design

**Engine layout (`src/`):**
- `main.js`: boot, renderer, resize, game-state machine (`title → loadout → flight → refuel → boss → landing → results`).
- `core/loop.js`: fixed-timestep update (60 Hz) with interpolated render.
- `core/input.js`: unified input: touch joystick, tilt (optional), keyboard/gamepad for desktop testing.
- `flight/player.js`: arcade flight model (pitch/roll rates, auto-level, throttle, speed affects turn rate). Not a simulator.
- `flight/camera.js`: cockpit camera with roll, light shake on hits/afterburner.
- `combat/weapons.js`, `combat/missiles.js`: gun tracers (pooled), missile lock cone + lock timer, homing with turn-rate limit.
- `combat/enemies.js`: enemy AI states (approach, attack run, break off, flee), formation spawner per wave.
- `world/ocean.js`, `world/sky.js`: shader-based ocean (cheap vertex waves), gradient sky, fog, sun; a cloud layer with billboards.
- `world/props.js`: carrier, tanker, boss targets (low-poly).
- `hud/hud.js`: HUD as an HTML/CSS overlay (crisp text, cheap) plus canvas pieces for the horizon ladder and radar.
- `audio/audio.js`: Web Audio: engine hum (pitch follows throttle), guns, lock tone, warning, explosions. Original sounds (synthesized or self-made).
- `missions/*.js`: data-driven mission definitions (waves, boss, tanker position, weather/time of day).

**Assets:** low-poly models built in code or authored in Blender → glTF (Draco-compressed). Budget: **under 5 MB total**, so it stays well under the ZeroSparse Vite size limit (Kinema failed at 31.7 MB). No `.hdr` or LUT files; use procedural sky and lighting instead.

**Mobile performance targets:**
- 60 fps on a mid-range phone; cap the pixel ratio at 1.5–2.
- At most ~40 draw calls; instanced meshes for enemies, tracers and particles; object pools (no per-frame allocation).
- Quality toggle (low/high) that switches ocean detail, shadows (off on low) and particle counts.
- Pause automatically on `visibilitychange`.

## 3. Mobile controls

- **Left side:** floating virtual joystick (appears where the thumb lands); X = roll, Y = pitch, with an "invert pitch" option.
- **Right side:** large **GUN** button (hold), **MISSILE** button (tap; glows when locked), small **FLARE** button.
- **Throttle:** vertical slider on the right edge, or auto-throttle with a boost button. Playtest both.
- **Tilt steering (optional):** DeviceOrientation with a calibration button; on iOS, ask for permission from the title screen.
- Landscape lock prompt, Fullscreen API where supported, `env(safe-area-inset-*)` padding, `touch-action: none`, no double-tap zoom.
- Desktop fallback: WASD/arrows + Space/Shift; gamepad via the Gamepad API.

## 4. Milestones

Each milestone ends in something playable and gets tested **on a real phone** before moving on.

| # | Milestone | Done when |
|---|---|---|
| M0 | Scaffold | Vite + Three.js project, GitHub repo, blank scene running on a phone |
| M1 | Flight feel | Ocean, sky, cockpit camera, joystick flying; feels good at 60 fps on a phone |
| M2 | HUD | Horizon ladder, crosshair, speed/altitude/fuel, radar dots, missile count |
| M3 | Guns + one enemy type | Enemies spawn, fly attack runs, can be shot down; explosions and score |
| M4 | Missiles + threat | Lock-on, homing missiles, enemy missiles + warning + dodge/flares, damage and lives |
| M5 | Mission 1 end-to-end | Loadout → waves → refuel → boss → carrier landing → results screen |
| M6 | Audio + juice | All sounds, screen shake, contrails, hit flashes, title screen |
| M7 | Missions 2–4 | New enemy types, bosses, time-of-day/weather variety, rising difficulty |
| M8 | Polish + ship | Settings (quality, invert, tilt, volume), high scores, ZeroSparse ingest, README with play link |

**Rough size:** M0–M3 is a short first push and already fun to play; the full M0–M8 is about the size of Iron Dragon.

## 5. Risks and decisions

- **Touch flight feel** is the biggest risk. Prototype both joystick and tilt in M1 and pick by playtesting.
- **Carrier landing difficulty:** keep it forgiving (wide glide-slope window and a visual guide line); offer auto-land on easy.
- **iOS Safari quirks:** audio unlock on first tap, no Fullscreen API on iPhone (use a "standalone" PWA manifest instead), tilt permission.
- **IP:** original name, jets that resemble no specific real or film aircraft livery, original HUD styling and music. Generic real-world-style jets are fine as long as there's no film branding.

## 6. Decisions (2026-12-17)

1. Name: **Blue Horizon**.
2. Steering: directional control by default: floating joystick on phones, WASD on keyboard. Tilt is optional, later.
3. Own repo (`kjregan120/blue-horizon`); the owner ingests it into ZeroSparse. No GitHub Pages: games are hosted only on zerosparse.com (Pages taken down 2026-12-18).

## 7. Progress

- [x] M0 Scaffold
- [x] M1 Flight feel (needs a real-phone check)
- [x] M2 HUD
- [x] M3 Guns + one enemy type
- [x] M4 Missiles + threat: lock-on (0.75 s in an 11° circle), homing missiles, enemy missiles with a BREAK window (hard break started 650–90 m out shakes them), flares (85% decoy), armor 100 / missile hit 40, 3 lives, respawn shield, game over
- [x] M5 Mission 1 end-to-end: loadout (Needle 24 / Lance 16 / Longbow 10), fuel (0.45%/s, x2 boosting, flameout costs a jet), tanker formation mini-game, destroyer boss (100 HP, SAMs, 3 escorts), carrier approach (3.5° glide, graded A–D), results + local best score
- [x] Terrain (added 2026-12-18, before M6): generated islands/coast/mountains in low-poly chunks with 3 LODs and skirts (src/terrain.ts); open-water clearings for mission start, destroyer and carrier; look-ahead PULL UP + pull-up assist; scraping costs 30 armor; enemies and the tanker clear ridges
- [x] M6 Audio + juice: original step-sequenced score (src/music.ts: title, combat, boss, calm), full effects set, 3-way sound setting; contrails, wreckage, muzzle flash, score popups, boost rush, haptics; outside-view title screen; pause button for phones; automatic quality step-down for slow devices
- [x] Better land, sea and air (2026-12-29): per-pixel rock, grass, woods and snow over finer chunks near the jet (src/terrain.ts), rippled sea with shallows, surf and whitecaps (src/world.ts), haze that glows toward the sun and lies in valleys (src/haze.ts), textures made in code (src/textures.ts). Less detail on lower picture settings and on phones in Auto. Needs a real-phone speed check
- [x] Better clouds (2026-12-29): sixteen shapes in four families (heaps, towers, banks, torn scraps) sculpted in 3D at load, gathered in groups with open sky between, and lit by the sun or moon from any side; redone the same day after the owner found the first set samey and cartoonish, a ring of distant clouds on the horizon, thin high streaks in the sky (src/clouds.ts, src/world.ts). Needs a real-phone speed check
- [x] A new player's jet (2026-12-29, src/jet.ts): own design, modelled and painted in code, reflecting the sky by the fog's own formula. Menus, chase view and mirror; teammates and enemies keep the old shape. `?jet=old` compares
- [x] Trees (2026-12-29, src/trees.ts): real ones on the painted woods near the jet, simpler solid ones to 2.7 km, planted in fixed spots and drawn by patch. Scenery only, no collisions; brushing the tops shakes the jet and throws up leaves or snow. Fewer on Medium, none on Low or on phones unless set to High. `?trees=off` compares
- [x] Clouds with real volume (2026-12-29, the owner's idea): near clouds are looked through step by step, with their own shadows, at reduced resolution (src/cloudvolumes.ts, shapes in src/cloudshapes.ts). Flat cards remain on the horizon, in the mirror, on Low, and on phones unless set to High. `?clouds=flat` compares
- [x] Northern lights (2026-12-29) over Cold Moon and Silent Night, with a shimmer on the sea and fewer clouds in the way (`aurora` and `cover` in src/moods.ts, drawn in src/world.ts). Needs a real-phone speed check
- [x] Barrel rolls and loops (2026-12-29, `Player.trick()` in src/player.ts): AA / DD rolls, holding the nose up about 1.4 s goes on into a loop, flown by the pilot all the way round since 2026-12-31 (`flyLoop()`: up/down moves the nose, left/right rolls, the mouse works as a joystick, let go and it rolls upright and levels off); on phones flick twice left or right, hold up. In a fight only, 2 s between rolls. Started in the BREAK window a loop shakes a missile; a roll only might, once per missile: 25% as the window opens, up to 80% within 200 m (2026-12-30). Views stay level with reduced motion.
- [x] A real carrier in a strike group (2026-12-30, src/carrier.ts, escorts.ts, shipyard.ts): angled deck turned under the same landing strip, so landings are unchanged; parked jets, crew, five escorts with wakes, a helicopter and two jets overhead, all scenery. Built during the cut to the tanker. Fewer jets on Medium, phones and Low; Low has no crew.
- [x] Catapult launch (2026-12-30, `Launch` in src/ops.ts): solo campaign missions begin on the carrier's deck and are flown off the bow for the player, 8.6 s, or 6.4 s with fire or boost. Squads and the holiday mission start in the air. The ship is built while the missile cards show, stays behind in the first fight, and is solid. `?launch=off` compares.
- [x] M7 Missions 2–4: day/sunset/night/storm moods (src/moods.ts, src/weather.ts), terrain regions and palettes, dart/heavy/ace bandits, battery/airbase/command-jet bosses (src/boss.ts), mission select with unlocks; whole campaign flown by an autopilot
- [x] M8 Settings + polish: volumes, tilt steering with recenter and joystick fallback (src/input.ts), stick-up climbs/dives, picture quality (src/settings.ts), five best runs (src/scores.ts), quit to title, WebGL 2 message, icon
- [x] Easy / Normal / Hard (src/difficulty.ts), and hitting land, sea or a target destroys the jet, seen from outside (added 2026-12-18 at the owner's request; replaces the old 30-armor scrape)
- [x] Playtest round 1 (owner, 2026-12-18): landing redone (fixed boxes, true flight-path marker, big arrows, one-line instruction, deck patch, retries), more missiles plus a reload at the tanker, red tracer stream, rotary-cannon sound at 75 shots/s
- [ ] Ship: real-phone check (feel, difficulty, sound, tilt), then the owner ingests it into ZeroSparse
