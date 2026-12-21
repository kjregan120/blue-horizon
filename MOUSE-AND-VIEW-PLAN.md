# Blue Horizon — Mouse Flying and Outside View Plan

**Goal:** two ideas from the first squad flight: aim and shoot with the mouse, and a view from behind your own jet.
**Status:** V1–V4 built and tested on this PC; V1 and V2 liked by the owner. Next: owner tries the outside view, then V5.
**Server:** no change. Everything is in the game's page, and the messages between pilots stay the same.

---

## 1. Decisions

| Question | Decision |
|---|---|
| How the mouse aims | **Point where you want to go.** The mouse moves an aim circle and the jet flies its nose onto it (see §2). Confirmed by the owner |
| Do the guns follow the mouse directly? | No. They fire where the nose points, as now. The jet has to turn to bring them on target, so mouse and touch pilots stay on equal terms in a squad |
| Buttons | Left (hold): guns. Right: missile. Wheel press: flares |
| Keyboard | Keeps working. Pressing WASD or the arrows takes over steering at once; the mouse has it again when they're let go |
| Turning mouse flying on | Setting **Mouse: Fly and shoot / Off**, shown only on devices with a mouse. On by default, confirmed by the owner |
| Outside view | `V` on a keyboard, a VIEW button on phones. Each pilot's own choice, remembered. Starts in the cockpit |
| Refuelling and landing | Always from the cockpit, then back to the chosen view |

## 2. Mouse flying

**Two ways it could work**

| | A. Mouse as a joystick | B. Point and follow (chosen) |
|---|---|---|
| What you do | Distance from the centre is how hard the jet turns; you re-centre to fly straight | Put the circle on something; the jet turns to it, then levels out |
| Feels like | An old flight simulator | Aiming in most mouse games |
| Hitting things | Harder: the nose swings past the target | Easier |
| Work | Small | Medium |
| With the outside view | Fine | Best: you see the circle lead and the jet follow |

**How B works**
1. Clicking to start a mission captures the mouse (the browser's *pointer lock*): the cursor disappears and can't leave the window.
2. Moving the mouse moves an aim direction in the world. It can't get further than about 25° from the nose, so it stays on screen.
3. Each frame a small "autopilot" turns the gap between nose and circle into the same stick values touch and keys produce (`input.x`, `input.y`). It eases off as the nose arrives, so it doesn't swing past.
4. Everything after that is unchanged: turn rates, speed, ground pull-up, G effects.
5. Refuelling and landing need small nudges, not a direction. There the mouse acts as a gentle joystick that drifts back to the centre.

**Settings:** mouse speed (1–10), and mouse up = climb or dive. The second is separate from the stick's setting, because people often want them different.

**Care needed**
- **Esc.** The browser uses Esc to free the mouse, and the game doesn't get the key press. So losing the mouse during a mission opens the menu: solo pauses; in a squad the fight goes on, as today. Closing the menu with a click takes the mouse back. Chrome refuses that for about a second after Esc, so the game has to retry on the next click.
- **Menus.** The cursor must come back for the menu, results, riding along and leaving. Clicking a button or resuming must never fire a gun or missile, and guns must stop if the mouse is lost with the button held.
- **If capture fails** (some embedded pages), the game says so once and the keyboard works as now.
- **Clicking while riding along** still switches pilot.
- **Switching tabs** drops a held button, like held keys today.

## 3. Outside view

**Camera:** about 30 m behind and 8 m above, following with a slight delay so you see the jet bank, climb and boost. It stays above the ground, leans only a little in turns, and moves back a touch with boost. The *calm motion* preference is respected.

**What has to change**
| Part | Why |
|---|---|
| Gunsight and lock circle | They are drawn at the centre of the screen, which is only right in the cockpit. From outside they must sit where the nose line really goes. At the locked target's range if there is one, otherwise at 800 m, where the guns meet |
| Pitch ladder, warnings, missile arrows | Drawn around the gunsight, so they move with it |
| Your own jet | Already drawn for the title screen and the rear window. It must stay visible when the rear window closes, and blink while shielded |
| Muzzle flash, shaking, rain, speed lines | Placed for a cockpit; checked one by one |
| Losing a jet | The view tumbles as if you were inside. From outside, watch the jet go down instead |
| Hills | The camera can end up behind a ridge the jet has just passed; it is lifted above the ground |

Bandit and teammate markers already work from any camera. Check your Six stays as it is.

**Known trade-off:** your own jet covers part of the view, and close targets are a little harder to hit than from the cockpit. That is normal for this view. If it bothers people, the camera can go higher.

## 4. Effect on everything else

| Area | Effect |
|---|---|
| Co-op | None on the server or messages. Pilots can mix mouse, keys, touch and views in one squad |
| Difficulty | Mouse pilots will probably shoot better. Turning is no faster, so it should be modest. Compare scores before touching the balance |
| Phones | Only the VIEW button is new. Space at the top is tight, so it goes beside SIX and is checked at small sizes |
| Speed | One extra jet to draw from outside: too little to notice. Checked with a squad of 8 anyway |
| Solo scores | Keep counting together with keyboard and touch runs |
| Files | `input.ts`, `main.ts`, `hud.ts`, `settings.ts`, `index.html`, `style.css`, plus a new `src/view.ts` (camera) and `src/aim.ts` (point and follow) |

## 5. Steps

Each step is tested and shown to the owner before the next.

1. **V1 Mouse buttons and capture:** the three buttons, Esc and menu behaviour, settings.
2. **V2 Point and follow:** aim circle, following, mouse speed, the gentle mode for refuelling and landing. **Owner and son try it here:** this is the part that needs tuning by feel.
3. **V3 Outside view:** camera, own jet, `V` and VIEW, switching for refuelling and landing.
4. **V4 Gunsight from outside:** gunsight, lock circle and warnings in the right place; losing a jet seen from outside.
5. **V5 Together:** solo and squad runs with every mix, then commit, push and approve on Zero Sparse. Each needs the owner's OK.

V1–V2 and V3–V4 don't depend on each other, so either can go live first.

## 6. How it's tested

- **Aiming:** the nose must reach the circle from any direction without swinging past, at normal and boost speed, and at 30 and 60 frames a second.
- **Gunsight:** from outside, rounds must pass through the gunsight at 200, 800 and 1,500 m. Hits on a target dead ahead must match the cockpit.
- **Clicks:** no shot from any menu click; guns stop on Esc, tab switch and losing a jet.
- **Nothing else moved:** keyboard and touch flights must match the recorded solo run used in the squad work.
- **By hand:** real mouse in Chrome, plus Edge or Firefox; a phone for the VIEW button. Automated tests can't judge whether it *feels* right.

## 7. Not included

- Guns that swivel to the mouse independently of the nose.
- Looking around freely with the mouse, zoom, and changing which button does what.
- Game controllers. The aim work would help there later.
