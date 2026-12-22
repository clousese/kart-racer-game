# Turbo Tumble GP 🏎️

[![make.fun · best-kart-racer-game-20261222-1600](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![make.fun rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/clousese/kart-racer-game/rank.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![make.fun reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/clousese/kart-racer-game/reward.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)

A complete top-down kart racer in plain HTML5 canvas — no build step, no
libraries, no downloads. Eight karts, three laps of Tumbleweed Circuit,
drift-boosts, item boxes and a pack of rivals who genuinely want the trophy.

![Title screen](screenshots/1-title.jpg)
![Mid-race pack action](screenshots/2-race.jpg)
![Drifting for a mini-boost](screenshots/3-drift.jpg)
![Results](screenshots/4-finish.jpg)

## Play

```sh
node serve.ts        # then open http://localhost:8080
```

Or just open `game/index.html` in any modern browser. To produce the
make.fun submission bundle (copies `game/` + `screenshots/` and writes
`dossier.json`):

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Controls

| Input | Action |
| --- | --- |
| **W / ↑** | Accelerate |
| **S / ↓** | Brake / reverse |
| **A D / ← →** | Steer |
| **Shift / Space** (hold while steering) | Drift — release for a mini-boost |
| **E / Ctrl / F / mouse click** | Use item |
| **P / Esc** | Pause (shows help) |
| **R** | Restart race |
| **M** | Mute |
| **T** | Back to title |

Touch works too: upper-left/right steer, lower-right gas, lower-left brake,
two fingers drift.

## How to win

- You start 5th on the grid. Three laps, checkpoints on the way round —
  cutting across the infield doesn't count.
- **Drift** long corners: hold Shift while steering, watch the charge meter,
  release when it turns orange for a boost. Hold longer for a double boost.
- **? boxes** hand out items, weighted by position — leaders get defensive
  oil, trailers get the good stuff:
  - ⚡ **Turbo Can** — instant speed burst
  - ● **Oil Slick** — drop a spin-out trap behind you
  - ◎ **Seeker Orb** — homes in on the kart ahead (out-corner it to escape)
  - ★ **Nova Star** — six seconds of invincible, kart-spinning speed
- Grass is slow, walls are rude, and rivals rubber-band just enough to keep
  the pack honest. Three difficulties (Rookie / Pro / Legend) and six kart
  paints on the title screen.

## Features

- Hand-built circuit from a Catmull-Rom spline: fast sweepers, an infield
  hairpin, esses, grandstands, a pond and very confident sponsor boards.
- Arcade physics with velocity decomposition — real drift angles, off-track
  drag, soft barriers, kart-vs-kart shoving and skid marks.
- Rival AI with personal lines, apex-seeking, braking zones, traffic
  avoidance, drifting, item strategy and mild rubber-banding.
- Full race flow: title menu → start lights → live standings tower, lap
  times, minimap, speedometer → results table with best laps.
- Synthesised WebAudio: engine hum that tracks your speed, countdown beeps,
  pickups, boosts, spin-outs and a finish fanfare. No audio files.
- Deterministic scenes via `?seed=` and `?shot=title|race|drift|finish`
  (used for the screenshots above).

## Layout

```
game/index.html     page shell
game/src/config.js  tuning, racers, items, math helpers
game/src/track.js   circuit spline, frames, scenery, item-box plan
game/src/kart.js    kart physics + rival AI + collisions
game/src/items.js   item boxes, roulette, slicks, seeker orbs
game/src/render.js  baked world, camera, karts, HUD, screens
game/src/input.js   keyboard / mouse / touch
game/src/audio.js   WebAudio sound bank
game/src/main.js    race state machine and screenshot scenes
main.ts             make.fun bundle entry (Node 22+)
serve.ts            local static server
vendor/             make.fun dossier library (vendored, unmodified)
```

MIT licensed — see [LICENSE](LICENSE).
