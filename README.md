# Blue Horizon

A mobile-first carrier-jet combat game for the browser, built with Three.js. Fly from the cockpit, track bandits on the radar and shoot them down with your wing guns, wave after wave.

**Play:** coming to [zerosparse.com](https://zerosparse.com).

## Controls

| | Phone (landscape) | Keyboard | Mouse |
|---|---|---|---|
| Pitch / bank | Left thumb: floating joystick | W / S, A / D (or arrows) | Move the circle; the jet follows it |
| Guns | Right thumb: **GUN** (hold) | Space | Left button (hold) |
| Missile | **MSL** (tap; glows when locked) | F | Right button |
| Flares | **FLARE** (tap) | R | Press the wheel |
| Check six (look behind) | **SIX** (tap on, tap off) | hold C | |
| Cockpit or outside view | **VIEW** (top right) | V | |
| Boost | **BOOST** (hold) | Shift | |
| Pause | **II** (top right) | Esc / P | |
| Sound on / off | Button on the title and pause screens | M | |

The mouse and the keyboard work together: steering keys take over while you hold them. The game captures the mouse while you fly; **Esc** gives it back and opens the menu.

**Settings** (title and pause screens): music and effects volume, joystick or tilt steering on phones, whether stick-up climbs or dives, mouse flying (on or off, direction, speed), and picture quality. Auto quality lowers itself on slow devices. With tilt, tap the left side of the screen to make the way you're holding the phone level flight.

Tilt needs the motion sensor. A site that embeds the game in an `<iframe>` has to allow it with `allow="accelerometer; gyroscope"`; without it the game stays on the joystick.

## How to fight

- **Lock on:** keep a bandit inside the dashed circle until the diamond closes and turns red (**LOCK**), then fire a missile. Unlocked missiles fly straight.
- **Enemy missiles:** **MISSILE** means one is tracking you. When **◀ BREAK ▶** flashes, bank hard and pull: start the turn then, not before, and it flies past. Or drop flares, which fool most missiles.
- **Terrain:** hit the ground, the sea or a target and the jet explodes, whatever armor you have left. PULL UP flashes in time to save it if you haul back on the stick. On Easy and Normal the jet also helps pull itself up.
- **Armor and lives:** the ARM bar at the bottom is your armor. Lose it and you lose a jet; you have three on Normal. Clearing a wave repairs some damage and adds a flare.

## The mission

1. **Pick your missiles:** NEEDLE (40, short range, quick lock), LANCE (28, all-rounder) or LONGBOW (18, long range, hits the boss hardest).
2. **Clear the waves.** Watch the FUEL bar: boost burns it twice as fast, and running dry costs a jet.
3. **Meet the tanker:** steer the orange basket into the ring and hold it there until the tanks are full. You also get up to half a load of missiles back. Boost closes the gap faster.
4. **Clear the second leg, then destroy the mission's big target.** It fires missiles back; its health bar is top-right.
5. **Land on the carrier:** speed is automatic. Put the circle in the next box (arrows show which way to push; the box turns green when you're on course) and follow the boxes down to the bright patch on the deck. On Easy and Normal, let go of the stick once you're on the path and the jet holds it. Miss the deck and you go around; crash and you lose a jet, then try again. Graded A–D.

## The campaign

| | Mission | Setting | New bandit | Target |
|---|---|---|---|---|
| 1 | Open Water | Islands at noon | Fighters | Destroyer |
| 2 | Red Coast | Desert sunset | **Darts:** fast but fragile | Coastal battery |
| 3 | Cold Moon | Ice by moonlight | **Heavies:** take two missiles, shoot from far out | Airbase that launches jets |
| 4 | Storm Front | Rain and lightning | **Aces:** flares beat your first missile | Flying command jet |

Finishing a mission unlocks the next; pick any unlocked one on the loadout screen (or with the left/right arrows).

## Difficulty

Pick it next to the mission number (or with the up/down arrows). It stays the same for the whole run.

| | Easy | Normal | Hard |
|---|---|---|---|
| Jets | 5 | 3 | 2 |
| Damage taken | 60% | 100% | 130% |
| Enemies | Slower, fire less often | Standard | Faster, fire more often |
| Target's health | 75% | 100% | 130% |
| Lock-on, fuel, wind | Kinder | Standard | Harsher |
| Pull-up help near the ground | Strong | Light | None |
| Landing help | Lands itself if you let go | Holds the path once you're on it | None |
| Score | x0.5 | x1 | x1.5 |

## Status

All four missions play end to end over generated islands, coastlines and snow-capped mountains: loadout, two legs of waves, mid-air refueling, a boss target, carrier landing and a results screen and a saved table of your five best runs. It has a full synthesized soundtrack and sound effects, plus a settings screen. Still to do: playtesting on real phones. See [PLAN.md](PLAN.md).

## Develop

```bash
npm install
npm run dev      # http://127.0.0.1:5191
npm run build    # typecheck + production build into dist/
```

Everything is made in code (models, sky, ocean, clouds, music, sound): there are no asset files.

## License

MIT. All code and assets are original.
