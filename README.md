# Blue Horizon

A mobile-first carrier-jet combat game for the browser, built with Three.js. Fly from the cockpit, track bandits on the radar and shoot them down with your wing guns, wave after wave.

**Play:** https://kjregan120.github.io/blue-horizon/

## Controls

| | Phone (landscape) | Keyboard |
|---|---|---|
| Pitch / bank | Left thumb: floating joystick | W / S, A / D (or arrows) |
| Guns | Right thumb: **GUN** (hold) | Space |
| Missile | **MSL** (tap; glows when locked) | F |
| Flares | **FLARE** (tap) | R |
| Boost | **BOOST** (hold) | Shift |
| Pause | Leave the app | Esc / P |

## How to fight

- **Lock on:** keep a bandit inside the dashed circle until the diamond closes and turns red (**LOCK**), then fire a missile. Unlocked missiles fly straight.
- **Enemy missiles:** **MISSILE** means one is tracking you. When **◀ BREAK ▶** flashes, bank hard and pull: start the turn then, not before, and it flies past. Or drop flares, which fool most missiles.
- **Armor and lives:** the bar at the bottom is your armor. Lose it and you lose a jet; you have three. Clearing a wave rearms you and repairs some damage.

## Status

Playable: flight, HUD, guns, lock-on missiles, enemy missiles with break-turn dodging and flares, armor, lives, waves and game over. Coming next: a full mission (missile loadout, mid-air refueling, a boss target, carrier landing). See [PLAN.md](PLAN.md).

## Develop

```bash
npm install
npm run dev      # http://127.0.0.1:5191
npm run build    # typecheck + production build into dist/
```

Everything is made in code (models, sky, ocean, clouds, sound): there are no asset files.

## License

MIT. All code and assets are original.
