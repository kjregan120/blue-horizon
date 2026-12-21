# Blue Horizon — Operation Silent Night Plan

**Goal:** a Christmas mission. Santa is delivering presents through restricted airspace; protect him.
**Status:** plan agreed 2026-12-20; steps N1 to N4 built and tested on this PC; N5 (release) next. Target: live by 2026-12-24.
**Branch:** `silent-night`. Zero Sparse publishes `main`, so nothing here can reach players until it is merged.
**Server:** no change.

---

## 1. Decisions

| Question | Decision |
|---|---|
| Where | Its own holiday button on the title screen. Not in the mission sequence, unlocks nothing, own best score |
| Shape | One flight, village to village. No tanker, no carrier. Fuel doesn't run down |
| Can Santa lose? | Never. After too many hits he speeds off the map, safe, and the mission ends with what he delivered |
| Bandits | Jets, as in the other missions. They burst into ribbons and sparkles instead of exploding |
| Santa's defences | He evades, does barrel rolls, throws Christmas flares and teleports a short way. This stops most shots, not all |
| Friendly fire | Impossible. No lock on Santa; bullets and missiles from his guards bounce off |
| Music | "Carol of the Bells" (melody in the public domain; it replaced "Jingle Bells"), played by the game's own synthesizer |
| Later | The same mission out of season: a supply plane instead of Santa, supplies instead of presents |
| Finish | The hardest wave, at the last village. A boss only if there's time |
| When the button shows | 1 December to 6 January, by the device's own date |

## 2. The flight

1. Night over the ice islands: snow, stars, moon. `COLD MOON` already has the night and ice.
2. Six villages with lit windows and smoking chimneys. An arrow and the radar show Santa and the next village.
3. Santa flies in, circles and drops presents on small parachutes, then heads for the next village.
4. Bandits arrive between villages, most of them after Santa. Each village is a little harder.
5. After the last village he waves, thanks the pilots by call sign and climbs away past the moon.

**Santa's sack:** starts with a number of presents. Each hit shakes some out. A bar shows how many hits he can take before he has to leave. Reaching a village restores a little of it.

**Result:** never "failed". "SILENT NIGHT: 52 of 60 presents delivered", with stars, and an extra line for a perfect run. If he had to leave early: "Santa got away safely".

**Your own jet** works as in other missions, with ribbons when it's lost. If everybody is out of jets, Santa leaves early.

## 3. Santa

Sleigh, sack, Santa and reindeer are built in code, like the jets. The leader's red nose lights the way and is easy to spot. No names, and no "Rudolph", which is protected.

| Move | When | Limit |
|---|---|---|
| Weave | Always, more when chased | – |
| Barrel roll | Missile close | Every 6 s or so; beats most single missiles |
| Christmas flares (spinning, glittering ornaments) | Two or more missiles | A few per village |
| Teleport in a swirl of snow, 300–500 m, never into a hill | About to be hit | Long recharge, shown on his label |

**The balance to get right:** if his magic saves him every time, the pilots don't matter; if it's too weak, it's a babysitting job. Starting point: alone he should lose about half his presents, with one decent pilot very few. The numbers grow with the squad and the difficulty, like the waves do now. Measured by flying test runs with nobody helping, then tuned by hand.

**Fairness:** he flies at about the jets' cruising speed, so guards never have to wait or chase. He calls for help ("BANDIT ON MY SIX"), with an arrow.

## 4. What exists and what's new

| Part | Today | Work |
|---|---|---|
| Bandits chasing someone else | Each has a `prey`, already used in squads | Small: Santa can be the prey |
| Enemy fire | Missiles only, no guns | Missiles must be able to chase and hit Santa |
| Night, ice, stars | Yes | Snow is new; rain is the model for it |
| Mission flow | Legs, tanker, boss, landing | New: villages. The biggest piece |
| Villages, sleigh, presents, parachutes | No | New, built in code |
| Ribbons and sparkles | Explosions | New look on the same trigger |
| Squads | The host runs bandits and score | The host also runs Santa; one more item in its 10-a-second report. Teleports are sent as events so nobody sees him glide |
| Lock-on | Any bandit | Santa is never in the list of targets, so no lock is possible; rounds and missiles that touch him bounce with a jingle |
| Christmas or supplies | – | Cargo, carrier, colours, music and texts kept together, so another theme is a swap |

## 5. Steps

1. **N1 Santa flies:** branch, button, night with snow, sleigh, villages, route, presents.
2. **N2 Under attack:** bandits and missiles go for him, sack, his four moves, leaving early, friendly fire bounces. **Owner and son try it.**
3. **N3 Christmas feel:** ribbons and sparkles, Christmas music, results, messages.
4. **N4 Squads:** 2 and 8 pilots, joining late, host away.
5. **N5 Release:** the four missions unchanged against the recorded run, a real phone, merge to `main`, push, approve. Each with the owner's OK.

**If time runs short:** N1–N3 alone make a good solo release, with the button hidden from squads until N4 is done.

## 6. Not included

A boss, the cocoa tanker, the supply version (only prepared for), and any change to the four missions.
