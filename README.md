# Blue Horizon

A mobile-first carrier-jet combat game for the browser, built with Three.js. Fly from the cockpit, track bandits on the radar and shoot them down with your wing guns, wave after wave.

**Play:** coming to [zerosparse.com](https://zerosparse.com).

## Controls

| | Phone (landscape) | Keyboard |
|---|---|---|
| Pitch / bank | Left thumb: floating joystick | W / S, A / D (or arrows) |
| Guns | Right thumb: **GUN** (hold) | Space |
| Missile | **MSL** (tap; glows when locked) | F |
| Flares | **FLARE** (tap) | R |
| Boost | **BOOST** (hold) | Shift |
| Pause | **II** (top right) | Esc / P |
| Sound: on / effects only / off | Button on the title and pause screens | M |

## How to fight

- **Lock on:** keep a bandit inside the dashed circle until the diamond closes and turns red (**LOCK**), then fire a missile. Unlocked missiles fly straight.
- **Enemy missiles:** **MISSILE** means one is tracking you. When **◀ BREAK ▶** flashes, bank hard and pull: start the turn then, not before, and it flies past. Or drop flares, which fool most missiles.
- **Terrain:** PULL UP flashes when the ground ahead is coming up, and the jet gently pulls clear on its own. Hitting a slope anyway costs armor (TERRAIN).
- **Armor and lives:** the ARM bar at the bottom is your armor. Lose it and you lose a jet; you have three. Clearing a wave repairs some damage and adds a flare.

## The mission

1. **Pick your missiles:** NEEDLE (24, short range, quick lock), LANCE (16, all-rounder) or LONGBOW (10, long range, hits the boss hardest).
2. **Clear the waves.** Watch the FUEL bar: boost burns it twice as fast, and running dry costs a jet.
3. **Meet the tanker:** steer the orange basket into the ring and hold it there until the tanks are full. Boost closes the gap faster.
4. **Clear the second leg, then sink the destroyer.** It fires missiles back; its health bar is top-right.
5. **Land on the carrier:** keep the GLIDE ball on its line and the LINE-UP marker centred, and touch down near the wires. Graded A–D; landing short, off the deck or too hard is a crash.

## Status

Mission 1 plays end to end over generated islands, coastlines and snow-capped mountains: loadout, two legs of waves, mid-air refueling, a destroyer boss, carrier landing and a results screen with a saved best score. It has a full synthesized soundtrack and sound effects, and lowers its own picture quality on slow devices. Coming next: missions 2–4. See [PLAN.md](PLAN.md).

## Develop

```bash
npm install
npm run dev      # http://127.0.0.1:5191
npm run build    # typecheck + production build into dist/
```

Everything is made in code (models, sky, ocean, clouds, music, sound): there are no asset files.

## License

MIT. All code and assets are original.
