# Blue Horizon

A mobile-first carrier-jet combat game for the browser, built with Three.js. Fly from the cockpit, track bandits on the radar and shoot them down with your wing guns, wave after wave.

**Play:** https://kjregan120.github.io/blue-horizon/

## Controls

| | Phone (landscape) | Keyboard |
|---|---|---|
| Pitch / bank | Left thumb: floating joystick | W / S, A / D (or arrows) |
| Guns | Right thumb: **GUN** (hold) | Space |
| Boost | **BOOST** (hold) | Shift |
| Pause | Leave the app | Esc / P |

## Status

Early build: flight, HUD (pitch ladder, heading tape, radar, target boxes), guns, bandit waves and explosions. Coming next: missiles and lock-on, enemy fire, mid-air refueling, boss targets and carrier landings. See [PLAN.md](PLAN.md).

## Develop

```bash
npm install
npm run dev      # http://127.0.0.1:5191
npm run build    # typecheck + production build into dist/
```

Everything is made in code (models, sky, ocean, clouds, sound): there are no asset files.

## License

MIT. All code and assets are original.
