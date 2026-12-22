// Turbo Tumble GP — race orchestration: state machine (title → countdown
// → race → results), lap/position bookkeeping, event → sound/particle
// wiring, and the deterministic ?shot= scenes used for screenshots.

import {
  VIEW_W, VIEW_H, RACERS, RACER_COUNT, TOTAL_LAPS, DIFFICULTIES,
  PLAYER_PAINTS, PHYS, clamp, makeRng, ordinal,
} from './config.js';
import { Track } from './track.js';
import { Kart, aiControl, collideKarts } from './kart.js';
import { ItemSystem, aiMaybeUseItem } from './items.js';
import { Renderer } from './render.js';
import { Input } from './input.js';
import { SoundBank } from './audio.js';

const params = new URLSearchParams(location.search);
const seed = Number.parseInt(params.get('seed') || '7', 10) || 7;
const shotMode = params.get('shot');

const canvas = document.getElementById('game');
canvas.width = VIEW_W;
canvas.height = VIEW_H;

const track = new Track(seed);
const renderer = new Renderer(canvas, track);
const input = new Input(canvas);
const sound = new SoundBank();

const state = {
  phase: 'title', // title | countdown | race | results
  paused: false,
  time: 0,
  raceTime: 0,
  countdown: 0,
  countdownStep: -1,
  karts: [],
  player: null,
  items: null,
  totalLaps: TOTAL_LAPS,
  difficultyKey: 'pro',
  paintIndex: 0,
  menuIndex: 0,
  banner: null, // {text, sub, until}
  finishBannerAt: 0,
  resultsAt: 0,
  rng: makeRng(seed),
  raceSeed: seed,
};

function buildField(raceSeed) {
  state.rng = makeRng(raceSeed);
  state.items = new ItemSystem(track, state.rng);
  state.karts = RACERS.slice(0, RACER_COUNT).map((racer, i) => {
    const copy = { ...racer };
    if (i === 0) {
      const paint = PLAYER_PAINTS[state.paintIndex];
      copy.color = paint.color;
      copy.trim = paint.trim;
    }
    return new Kart(copy, i === 0, state.rng);
  });
  state.player = state.karts[0];
  // Grid order: player starts mid-pack so there is someone to chase and
  // someone to defend from; rivals shuffle around them.
  const slots = [4, 0, 1, 2, 3, 5, 6, 7];
  state.karts.forEach((kart, i) => {
    kart.placeOnGrid(track, slots[i]);
    kart.position = slots[i] + 1;
  });
  renderer.clearSkids();
  renderer.particles.list = [];
  state.raceTime = 0;
  state.banner = null;
  updatePositions();
  renderer.updateCamera(0, state.player, 0, true);
}

function updatePositions() {
  const order = [...state.karts].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.progress - a.progress;
  });
  order.forEach((kart, i) => { kart.position = i + 1; });
  return order;
}

function showBanner(text, sub = '', seconds = 1.6) {
  state.banner = { text, sub, until: state.time + seconds, born: state.time };
}

function startCountdown() {
  buildField(state.raceSeed);
  state.phase = 'countdown';
  state.countdown = 3.6;
  state.countdownStep = -1;
  state.paused = false;
}

function startRaceClock() {
  state.phase = 'race';
  state.raceTime = 0;
  for (const kart of state.karts) kart.lapStartTime = 0;
  showBanner('GO!', '', 0.9);
  sound.countBeep(true);
}

// Lap + checkpoint bookkeeping. Progress is unwrapped arc length, so a
// lap completes each time progress crosses a multiple of track length —
// but only if the kart actually visited the checkpoints on the way
// (no infield shortcuts counting as laps).
function updateLap(kart, events) {
  const L = track.length;
  const frac = ((kart.progress % L) + L) % L / L;
  const cp = frac >= 0.75 ? 3 : frac >= 0.5 ? 2 : frac >= 0.25 ? 1 : 0;
  if (cp > kart.checkpoint) kart.checkpoint = cp;

  const lapIndex = Math.floor(kart.progress / L); // 0 during lap 1
  if (lapIndex + 1 > kart.lap && kart.checkpoint >= 3) {
    const lapTime = state.raceTime - kart.lapStartTime;
    kart.lapTimes.push(lapTime);
    if (lapTime < kart.bestLap) kart.bestLap = lapTime;
    kart.lapStartTime = state.raceTime;
    kart.lap = lapIndex + 1;
    kart.checkpoint = 0;
    events.push({ type: 'lap', kart, lap: kart.lap });
    if (kart.lap > TOTAL_LAPS && !kart.finished) {
      kart.finished = true;
      kart.finishTime = state.raceTime;
      events.push({ type: 'finish', kart });
    }
  } else if (lapIndex + 1 > kart.lap) {
    // Crossed the line without checkpoints: don't count it, and pull
    // progress back so the kart must genuinely come around.
    kart.progress = kart.lap * L - 40;
  }
}

function handleEvents(events) {
  for (const ev of events) {
    const kart = ev.kart;
    if (!kart) continue;
    const isPlayer = kart.isPlayer;
    switch (ev.type) {
      case 'pickup':
        if (isPlayer) sound.pickup();
        renderer.particles.burst(kart.x, kart.y, 12, '#8be9ff', 120, 0.5, 5);
        break;
      case 'itemReady':
        if (isPlayer) sound.uiPick();
        break;
      case 'boost':
        if (isPlayer) sound.boost();
        renderer.particles.burst(kart.x, kart.y, 16, '#ffb52e', 170, 0.55, 6);
        break;
      case 'miniBoost':
        if (isPlayer) { sound.boost(); sound.driftCharge(ev.level); }
        renderer.particles.burst(kart.x, kart.y, 14, ev.level > 1 ? '#ff9d2e' : '#37c8ff', 150, 0.5, 6);
        break;
      case 'dropSlick':
        if (isPlayer) sound.dropSlick();
        break;
      case 'launchOrb':
        if (isPlayer) sound.launch();
        break;
      case 'nova':
        if (isPlayer) sound.nova();
        renderer.particles.burst(kart.x, kart.y, 30, '#ffe45e', 220, 0.8, 7);
        break;
      case 'slickHit':
      case 'orbHit':
      case 'novaHit':
        if (isPlayer) { sound.spinOut(); renderer.shake = Math.max(renderer.shake, 9); }
        renderer.particles.burst(kart.x, kart.y, 20, '#ffd95e', 190, 0.7, 6);
        if (isPlayer) showBanner('SPUN OUT!', '', 1.0);
        break;
      case 'orbBlocked':
        renderer.particles.burst(kart.x, kart.y, 14, '#ffe45e', 160, 0.5, 6);
        break;
      case 'wallBump':
        sound.bump();
        renderer.shake = Math.max(renderer.shake, 7);
        renderer.particles.burst(kart.x, kart.y, 10, '#cfd6e4', 130, 0.45, 5);
        break;
      case 'kartBump':
        sound.bump();
        renderer.shake = Math.max(renderer.shake, 4);
        break;
      case 'lap':
        if (isPlayer && !kart.finished) {
          if (kart.lap === TOTAL_LAPS) {
            showBanner('FINAL LAP!', '', 1.7);
            sound.lapChime(true);
          } else if (kart.lap <= TOTAL_LAPS) {
            showBanner(`LAP ${kart.lap}`, '', 1.3);
            sound.lapChime(false);
          }
        }
        break;
      case 'finish':
        if (isPlayer) {
          showBanner(
            kart.position === 1 ? '🏆 YOU WIN!' : `FINISH — ${ordinal(kart.position)}`,
            '', 2.6,
          );
          sound.fanfare(kart.position <= 3);
          state.finishBannerAt = state.time;
          state.resultsAt = state.time + 3.2;
          for (let i = 0; i < 5; i++) {
            renderer.particles.burst(
              kart.x + (Math.random() - 0.5) * 220,
              kart.y + (Math.random() - 0.5) * 220,
              26, ['#ffcf3f', '#ff5d73', '#37c8ff', '#62d96b'][i % 4], 240, 1.1, 7,
            );
          }
        }
        break;
      default:
        break;
    }
  }
}

function spawnKartParticles(dt) {
  for (const kart of state.karts) {
    const fx = Math.cos(kart.angle), fy = Math.sin(kart.angle);
    if (kart.drifting && kart.forwardSpeed > 120) {
      const charged = kart.driftCharge >= PHYS.miniBoostCharge;
      for (const side of [-13, 13]) {
        renderer.particles.spawn(
          kart.x - fx * 14 - fy * side, kart.y - fy * 14 + fx * side,
          -kart.vx * 0.22 + (Math.random() - 0.5) * 40,
          -kart.vy * 0.22 + (Math.random() - 0.5) * 40,
          0.55, 8, charged ? '#ffb52e' : '#e8ecf4', 'puff',
        );
      }
      renderer.addSkid(kart.x, kart.y, kart.angle);
    }
    if (kart.offTrack && kart.speed > 110 && Math.random() < dt * 40) {
      renderer.particles.spawn(
        kart.x - fx * 16, kart.y - fy * 16,
        -kart.vx * 0.3 + (Math.random() - 0.5) * 70,
        -kart.vy * 0.3 + (Math.random() - 0.5) * 70,
        0.7, 9, '#7a9a4d', 'puff',
      );
    }
    if (kart.boosting && kart.forwardSpeed > 200 && Math.random() < dt * 55) {
      renderer.particles.spawn(
        kart.x - fx * 30, kart.y - fy * 30,
        -fx * 160 + (Math.random() - 0.5) * 50,
        -fy * 160 + (Math.random() - 0.5) * 50,
        0.4, 7, kart.novaTimer > 0 ? '#ffe45e' : '#7ac8ff', 'spark',
      );
    }
    if (kart.spinTimer > 0 && Math.random() < dt * 26) {
      renderer.particles.spawn(
        kart.x, kart.y - 18,
        (Math.random() - 0.5) * 90, -40 - Math.random() * 50,
        0.6, 6, '#ffd95e', 'spark',
      );
    }
  }
  for (const orb of state.items.orbs) {
    renderer.particles.spawn(orb.x, orb.y, (Math.random() - 0.5) * 36,
      (Math.random() - 0.5) * 36, 0.35, 6, '#ff8fa0', 'puff');
  }
}

function stepRace(dt, playerControl) {
  const events = [];
  const difficulty = DIFFICULTIES[state.difficultyKey];
  state.raceTime += dt;

  for (const kart of state.karts) {
    let control;
    if (kart.isPlayer) {
      control = kart.finished
        ? aiControl(kart, track, state.karts, difficulty, dt, state.raceTime)
        : playerControl;
    } else {
      control = aiControl(kart, track, state.karts, difficulty, dt, state.raceTime);
      aiMaybeUseItem(kart, state.karts, track, state.items, events, dt);
      if (kart.stuckTimer > 2.4) {
        kart.respawn(track);
        kart.stuckTimer = 0;
      }
    }
    kart.step(dt, control, track, events);
  }
  collideKarts(state.karts, events);
  state.items.step(dt, state.karts, events, true);
  for (const kart of state.karts) updateLap(kart, events);
  updatePositions();
  handleEvents(events);
  spawnKartParticles(dt);
  renderer.particles.step(dt);

  // Race ends when the player finishes (after a beat) or everyone is home.
  if (state.phase === 'race') {
    const allFinished = state.karts.every((k) => k.finished);
    if (allFinished || (state.player.finished && state.time >= state.resultsAt)) {
      // Give unfinished rivals a projected time for the results table.
      for (const kart of state.karts) {
        if (!kart.finished) {
          const remaining = TOTAL_LAPS * track.length - kart.progress;
          kart.finishTime = state.raceTime + Math.max(0, remaining) / 300;
          kart.finished = true;
        }
      }
      updatePositions();
      state.phase = 'results';
    }
  }
}

// ---- menu / global keys ---------------------------------------------------
const DIFFICULTY_KEYS = Object.keys(DIFFICULTIES);

function handleGlobalEvents(events) {
  for (const ev of events) {
    if (ev.type === 'click' || ev.type === 'key') sound.unlock();
    if (ev.type === 'key' && ev.code === 'KeyM') {
      const muted = sound.toggleMute();
      showBanner(muted ? 'MUTED' : 'SOUND ON', '', 0.8);
      continue;
    }
    if (state.phase === 'title') {
      if (ev.type === 'key') {
        if (ev.code === 'ArrowUp' || ev.code === 'KeyW') {
          state.menuIndex = (state.menuIndex + 2) % 3;
          sound.uiMove();
        } else if (ev.code === 'ArrowDown' || ev.code === 'KeyS') {
          state.menuIndex = (state.menuIndex + 1) % 3;
          sound.uiMove();
        } else if (ev.code === 'ArrowLeft' || ev.code === 'ArrowRight' ||
                   ev.code === 'KeyA' || ev.code === 'KeyD') {
          const dir = (ev.code === 'ArrowRight' || ev.code === 'KeyD') ? 1 : -1;
          adjustMenu(dir);
        } else if (ev.code === 'Enter' || ev.code === 'Space') {
          if (state.menuIndex === 0) { sound.uiPick(); startCountdown(); }
          else adjustMenu(1);
        }
      } else if (ev.type === 'click') {
        const row = titleRowAt(ev.x, ev.y);
        if (row === 0) { sound.uiPick(); startCountdown(); }
        else if (row > 0) {
          state.menuIndex = row;
          adjustMenu(ev.x < VIEW_W / 2 ? -1 : 1);
        }
      }
    } else if (state.phase === 'race' || state.phase === 'countdown') {
      if (ev.type === 'key') {
        if (ev.code === 'KeyP' || ev.code === 'Escape') {
          state.paused = !state.paused;
          sound.uiMove();
        } else if (ev.code === 'KeyR' && state.phase === 'race') {
          state.raceSeed += 1;
          startCountdown();
        } else if (ev.code === 'KeyT') {
          state.phase = 'title';
          state.paused = false;
          buildField(state.raceSeed);
        } else if ((ev.code === 'KeyE' || ev.code === 'ControlLeft' ||
                    ev.code === 'ControlRight' || ev.code === 'KeyF') &&
                   state.phase === 'race' && !state.paused) {
          const events2 = [];
          if (state.items.useItem(state.player, state.karts, events2)) {
            handleEvents(events2);
          }
        }
      } else if (ev.type === 'click' && state.phase === 'race' && !state.paused) {
        const events2 = [];
        if (state.items.useItem(state.player, state.karts, events2)) {
          handleEvents(events2);
        }
      }
    } else if (state.phase === 'results') {
      if ((ev.type === 'key' && (ev.code === 'KeyR' || ev.code === 'Enter')) ||
          ev.type === 'click') {
        state.raceSeed += 1;
        sound.uiPick();
        startCountdown();
      } else if (ev.type === 'key' && ev.code === 'KeyT') {
        state.phase = 'title';
        buildField(state.raceSeed);
      }
    }
  }
}

function adjustMenu(dir) {
  sound.uiMove();
  if (state.menuIndex === 1) {
    const i = DIFFICULTY_KEYS.indexOf(state.difficultyKey);
    state.difficultyKey = DIFFICULTY_KEYS[(i + dir + DIFFICULTY_KEYS.length) % DIFFICULTY_KEYS.length];
  } else if (state.menuIndex === 2) {
    state.paintIndex = (state.paintIndex + dir + PLAYER_PAINTS.length) % PLAYER_PAINTS.length;
    buildField(state.raceSeed); // repaint the grid kart behind the menu
  }
}

function titleRowAt(x, y) {
  const cardW = 560, cardX = VIEW_W / 2 - cardW / 2, cardY = 272;
  if (x < cardX || x > cardX + cardW) return -1;
  for (let i = 0; i < 3; i++) {
    const rowY = cardY + 62 + i * 62;
    if (y > rowY - 38 && y < rowY + 18) return i;
  }
  return -1;
}

// ---- deterministic screenshot scenes --------------------------------------
// ?shot=title|race|drift|finish builds a rich scene and simulates it with
// fixed steps so headless captures are stable frame to frame.
function setupShot(mode) {
  buildField(seed);
  const L = track.length;
  const placePack = (baseS, spread, speed, order = null) => {
    const sequence = order ? order.map((i) => state.karts[i]) : state.karts;
    sequence.forEach((kart, i) => {
      const s = baseS - i * spread;
      const lateral = [-38, 30, -8, 44, -46, 12, -24, 38][i];
      const p = track.pointAt(s, lateral);
      kart.x = p.x; kart.y = p.y;
      kart.angle = Math.atan2(p.frame.ty, p.frame.tx);
      kart.vx = p.frame.tx * speed;
      kart.vy = p.frame.ty * speed;
      kart.progress = s;
      kart.s = track.wrapS(s);
      kart.lateral = lateral;
      kart.frameIndex = p.frame.index;
      kart.lap = Math.floor(s / L) + 1;
      kart.checkpoint = 3;
      kart.lastProgress = s;
    });
    updatePositions();
  };

  if (mode === 'title') {
    state.phase = 'title';
    // Camera sits behind the grid looking up the start straight.
    const p = track.pointAt(-330, 0);
    renderer.camX = p.x; renderer.camY = p.y;
    renderer.camAngle = Math.atan2(p.frame.ty, p.frame.tx);
    renderer.zoom = 0.92;
  } else if (mode === 'race') {
    state.phase = 'race';
    placePack(L * 1.32, 92, 335, [1, 2, 0, 3, 4, 5, 6, 7]);
    state.raceTime = 41.42;
    state.player.lapTimes = [31.214];
    state.player.bestLap = 31.214;
    state.player.lapStartTime = 31.214;
    state.player.item = 'seeker';
    state.karts[1].item = 'turbo';
    const slickFrame = track.frameAt(state.player.s + 210);
    state.items.slicks.push({
      x: slickFrame.x + slickFrame.nx * 46,
      y: slickFrame.y + slickFrame.ny * 46,
      age: 2, ownerId: state.player.id,
    });
    // A seeker orb mid-flight beside the pack.
    const lead = state.karts[1];
    state.items.orbs.push({
      x: lead.x - Math.cos(lead.angle) * 90,
      y: lead.y - Math.sin(lead.angle) * 90,
      vx: Math.cos(lead.angle) * 420, vy: Math.sin(lead.angle) * 420,
      target: lead, ownerId: state.player.id, age: 0.6,
    });
    simulateShot(1.15, 'ai');
    showBanner('', '', 0);
    state.banner = null;
  } else if (mode === 'drift') {
    state.phase = 'race';
    // Player mid-drift through a sweeper, pack close behind.
    placePack(L * 0.62, 122, 345, [1, 0, 2, 3, 4, 5, 6, 7]);
    state.raceTime = 19.87;
    state.player.lapStartTime = 0;
    state.player.item = 'turbo';
    const driftDir = Math.sign(track.frameAt(state.player.s).curve) || 1;
    simulateShot(0.95, { steer: driftDir * 0.4, throttle: 1, brake: 0, drift: true });
    state.banner = null;
  } else if (mode === 'finish') {
    state.phase = 'results';
    placePack(L * 3 + 120, 90, 0);
    state.raceTime = 97.4;
    const times = [94.204, 95.552, 96.31, 97.4, 98.733, 100.118, 102.455, 105.902];
    const order = [...state.karts].sort((a, b) => b.progress - a.progress);
    // Make the player the winner for the cover shot.
    const playerSlot = order.indexOf(state.player);
    [order[0], order[playerSlot]] = [order[playerSlot], order[0]];
    order.forEach((kart, i) => {
      kart.position = i + 1;
      kart.finished = true;
      kart.finishTime = times[i];
      kart.bestLap = 30.4 + i * 0.53;
      kart.lapTimes = [kart.bestLap + 1.2, kart.bestLap, kart.bestLap + 0.6];
      kart.lap = TOTAL_LAPS + 1;
    });
    state.player.finishTime = times[0];
    state.player.bestLap = 30.402;
    renderer.updateCamera(0, state.player, 0, true);
  }
}

function simulateShot(seconds, playerControl) {
  const dt = 1 / 60;
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) {
    state.time += dt;
    // 'ai' lets the rival brain drive the player kart through the staged
    // scene so it follows the racing line instead of a fixed steer.
    const control = playerControl === 'ai'
      ? aiControl(state.player, track, state.karts, DIFFICULTIES[state.difficultyKey], dt, state.raceTime)
      : playerControl;
    stepRace(dt, control);
  }
  renderer.updateCamera(0, state.player,
    clamp(Math.abs(state.player.forwardSpeed) / PHYS.topSpeed, 0, 1), true);
}

// ---- main loop --------------------------------------------------------------
buildField(seed);
if (shotMode) setupShot(shotMode);

let lastTimestamp = performance.now();
let accumulator = 0;
const STEP = 1 / 60;

function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.1, (now - lastTimestamp) / 1000);
  lastTimestamp = now;
  if (shotMode) dt = Math.min(dt, STEP); // keep captures near the staged scene
  handleGlobalEvents(input.drainEvents());

  // Screenshot scenes are staged and pre-simulated; freeze them so the
  // capture shows exactly that moment however long the page sits open.
  if (!state.paused && !shotMode) {
    accumulator += dt;
    while (accumulator >= STEP) {
      accumulator -= STEP;
      state.time += STEP;
      if (state.phase === 'countdown') {
        state.countdown -= STEP;
        const step = state.countdown > 2.6 ? 0
          : state.countdown > 1.7 ? 1
          : state.countdown > 0.8 ? 2 : 3;
        if (step !== state.countdownStep && step < 3) {
          state.countdownStep = step;
          sound.countBeep(false);
        }
        // Karts can rev but not move; a held throttle at GO is a jump
        // start boost, mashing early just spins the wheels.
        if (state.countdown <= 0) startRaceClock();
        renderer.particles.step(STEP);
      } else if (state.phase === 'race') {
        stepRace(STEP, input.drive());
      } else {
        // Title/results: idle animation only.
        if (state.items) state.items.step(STEP, [], [], false);
        renderer.particles.step(STEP);
      }
    }
  }

  // Camera + engine audio follow the player.
  const speedFrac = clamp(Math.abs(state.player.forwardSpeed) / PHYS.topSpeed, 0, 1.2);
  if (state.phase !== 'title' || !shotMode) {
    if (!(shotMode === 'title')) {
      renderer.updateCamera(dt, state.player, speedFrac);
    }
  }
  if (state.phase === 'title' && !shotMode) {
    // Slow orbit around the grid behind the menu.
    const t = state.time * 0.07;
    const centre = track.pointAt(-160, 0);
    renderer.camX = centre.x + Math.cos(t) * 60;
    renderer.camY = centre.y + Math.sin(t) * 60;
    renderer.camAngle = Math.atan2(centre.frame.ty, centre.frame.tx) +
      Math.sin(state.time * 0.11) * 0.35;
    renderer.zoom = 0.95;
  }
  sound.updateEngine(speedFrac, input.drive().throttle,
    state.phase === 'race' && !state.paused);

  renderer.drawWorld(state);
  if (state.phase === 'title') {
    renderer.drawTitle(state, {
      index: state.menuIndex,
      difficultyLabel: DIFFICULTIES[state.difficultyKey].label,
      paintName: PLAYER_PAINTS[state.paintIndex].name,
      paintColor: PLAYER_PAINTS[state.paintIndex].color,
    });
  } else {
    if (state.phase !== 'results') renderer.drawHud(state);
    if (state.phase === 'countdown') {
      const step = state.countdown > 2.6 ? 1 : state.countdown > 1.7 ? 2 : 3;
      renderer.drawCountdownLights(step);
      const label = state.countdown > 2.6 ? '3' : state.countdown > 1.7 ? '2' : '1';
      renderer.drawBanner(label, 'get ready…', 1);
    }
    if (state.phase === 'results') renderer.drawResults(state);
  }
  if (state.banner && state.time < state.banner.until && state.banner.text) {
    const age = state.time - state.banner.born;
    const remain = state.banner.until - state.time;
    renderer.drawBanner(state.banner.text, state.banner.sub,
      clamp(Math.min(age * 4, remain * 2.4), 0, 1));
  }
  if (state.paused) renderer.drawPause();
}

requestAnimationFrame(frame);
