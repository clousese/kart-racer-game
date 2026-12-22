// Kart physics and rival AI.
//
// Physics model: velocity is decomposed into forward/lateral parts each
// tick. Grip bleeds off the lateral part, so the kart mostly goes where
// it points; drifting drops grip and adds steering lock, which lets the
// velocity swing wide of the nose — that swing is the drift feel, and
// holding it charges a mini-boost released with the drift button.

import {
  PHYS, TRACK_HALF_WIDTH, GRASS_MARGIN, KART_RADIUS,
  clamp, wrapAngle,
} from './config.js';

let nextKartId = 0;

export class Kart {
  constructor(racer, isPlayer, rng) {
    this.id = nextKartId++;
    this.racer = racer;
    this.isPlayer = isPlayer;
    this.rng = rng;
    // Per-rival personality, rolled once per race.
    this.skill = 0.9 + rng() * 0.13;          // cornering confidence
    this.aggression = rng();                   // how hard they fight for line
    this.lineBias = (rng() - 0.5) * 46;        // preferred lateral offset
    this.itemSense = 0.4 + rng() * 0.6;        // item use eagerness
    this.reset();
  }

  reset() {
    this.x = 0; this.y = 0;
    this.vx = 0; this.vy = 0;
    this.angle = 0;
    this.steerVisual = 0;
    this.progress = 0;          // unwrapped arc length (can be negative on grid)
    this.s = 0;                 // wrapped arc length
    this.lateral = 0;
    this.frameIndex = -1;
    this.lap = 1;
    this.lapStartTime = 0;
    this.lapTimes = [];
    this.bestLap = Infinity;
    this.finished = false;
    this.finishTime = null;
    this.position = 8;
    this.item = null;
    this.roulette = 0;          // seconds of item roulette remaining
    this.boostTimer = 0;
    this.novaTimer = 0;
    this.spinTimer = 0;
    this.spinDir = 1;
    this.drifting = false;
    this.driftDir = 0;
    this.driftCharge = 0;
    this.offTrack = false;
    this.wrongWay = false;
    this.checkpoint = 0;        // highest checkpoint index this lap
    this.aiWander = this.rng() * Math.PI * 2;
    this.aiItemCooldown = 2 + this.rng() * 4;
    this.stuckTimer = 0;
    this.lastProgress = 0;
    this.wheelSpin = 0;
  }

  get speed() {
    return Math.hypot(this.vx, this.vy);
  }

  get forwardSpeed() {
    return this.vx * Math.cos(this.angle) + this.vy * Math.sin(this.angle);
  }

  get boosting() {
    return this.boostTimer > 0 || this.novaTimer > 0;
  }

  placeOnGrid(track, slot) {
    // Two columns behind the start line, staggered like a real grid.
    const row = Math.floor(slot / 2);
    const col = slot % 2;
    const back = 70 + row * 74;
    const lateral = col === 0 ? -42 : 42;
    const p = track.pointAt(-back, lateral);
    this.x = p.x; this.y = p.y;
    this.angle = Math.atan2(p.frame.ty, p.frame.tx);
    this.progress = -back;
    this.s = track.wrapS(-back);
    this.lateral = lateral;
    this.frameIndex = p.frame.index;
    this.lastProgress = this.progress;
  }

  spinOut(duration = PHYS.spinTime) {
    if (this.novaTimer > 0 || this.spinTimer > 0) return false;
    this.spinTimer = duration;
    this.spinDir = this.rng() < 0.5 ? -1 : 1;
    this.drifting = false;
    this.driftCharge = 0;
    return true;
  }

  // control: {steer -1..1, throttle 0..1, brake 0..1, drift bool}
  step(dt, control, track, events) {
    const fx = Math.cos(this.angle), fy = Math.sin(this.angle);
    let fwd = this.vx * fx + this.vy * fy;
    let lat = -this.vx * fy + this.vy * fx;

    const loc = track.locate(this.x, this.y, this.frameIndex);
    this.frameIndex = loc.index;
    this.s = loc.s;
    this.lateral = loc.lateral;
    this.offTrack = Math.abs(loc.lateral) > TRACK_HALF_WIDTH;

    if (this.spinTimer > 0) {
      this.spinTimer -= dt;
      this.angle += this.spinDir * 9.5 * dt * Math.min(1, this.spinTimer + 0.25);
      fwd *= Math.max(0, 1 - 3.2 * dt);
      lat *= Math.max(0, 1 - 3.2 * dt);
      control = { steer: 0, throttle: 0, brake: 0, drift: false };
    }

    // --- drift state -------------------------------------------------
    const wantDrift = control.drift && Math.abs(control.steer) > 0.25 &&
      fwd > PHYS.driftMinSpeed && this.spinTimer <= 0;
    if (wantDrift && !this.drifting) {
      this.drifting = true;
      this.driftDir = Math.sign(control.steer);
      this.driftCharge = 0;
      fwd *= 0.94; // the hop-and-settle scrub
    } else if (!control.drift && this.drifting) {
      this.drifting = false;
      if (this.driftCharge >= PHYS.miniBoostCharge) {
        const level = this.driftCharge >= PHYS.miniBoostCharge * 2.1 ? 2 : 1;
        this.boostTimer = Math.max(this.boostTimer, PHYS.miniBoostTime * level);
        events.push({ type: 'miniBoost', kart: this, level });
      }
      this.driftCharge = 0;
    }
    if (this.drifting) {
      if (fwd < PHYS.driftMinSpeed * 0.55) {
        this.drifting = false;
        this.driftCharge = 0;
      } else {
        this.driftCharge += dt;
      }
    }

    // --- steering ----------------------------------------------------
    const speedFrac = clamp(Math.abs(fwd) / PHYS.topSpeed, 0, 1.25);
    // Little lock at a crawl, full lock mid-speed, calmer flat-out.
    const steerAuthority = clamp(Math.abs(fwd) / 130, 0, 1) *
      (1 - 0.38 * clamp((Math.abs(fwd) - 300) / 220, 0, 1));
    let steer = control.steer;
    if (this.drifting) {
      // While drifting the kart keeps rotating toward the drift side;
      // counter-steer trims the angle instead of cancelling it.
      steer = this.driftDir * (0.62 + 0.42 * control.steer * this.driftDir);
    }
    const dirSign = fwd < -4 ? -1 : 1;
    this.angle += steer * PHYS.steerRate * steerAuthority * dirSign * dt *
      (this.drifting ? PHYS.driftSteerBonus : 1);
    this.steerVisual += (control.steer - this.steerVisual) * Math.min(1, dt * 10);

    // Recompute axes after rotation, keeping the same velocity vector.
    const nfx = Math.cos(this.angle), nfy = Math.sin(this.angle);
    fwd = this.vx * nfx + this.vy * nfy;
    lat = -this.vx * nfy + this.vy * nfx;

    // --- longitudinal forces -----------------------------------------
    const topSpeed = this.boosting ? PHYS.boostTopSpeed
      : this.offTrack ? PHYS.grassTopSpeed : PHYS.topSpeed;
    if (control.throttle > 0 && this.spinTimer <= 0) {
      const headroom = clamp(1 - fwd / (topSpeed * 1.12), 0, 1);
      fwd += PHYS.engineAccel * control.throttle * (0.35 + 0.65 * headroom) * dt;
      if (this.boosting) fwd += 330 * dt;
    }
    if (control.brake > 0) {
      if (fwd > 12) fwd -= PHYS.brakeDecel * control.brake * dt;
      else fwd = Math.max(-PHYS.reverseMax, fwd - 190 * control.brake * dt);
    }
    // Drag + rolling resistance; grass is a bog.
    fwd -= fwd * PHYS.drag * dt * (0.4 + speedFrac);
    if (Math.abs(fwd) > 1) fwd -= Math.sign(fwd) * PHYS.rollingDrag * dt;
    else if (control.throttle === 0 && control.brake === 0) fwd = 0;
    if (this.offTrack && fwd > PHYS.grassTopSpeed) {
      fwd -= PHYS.grassDrag * dt * clamp((fwd - PHYS.grassTopSpeed) / 120, 0.2, 1.6);
    }
    if (this.drifting) fwd -= 26 * dt; // tyres scrubbing sideways
    fwd = clamp(fwd, -PHYS.reverseMax - 30, PHYS.boostTopSpeed + 60);

    // --- grip ----------------------------------------------------------
    const grip = this.drifting ? PHYS.gripDrift : PHYS.gripNormal;
    lat *= Math.exp(-grip * dt);
    if (this.offTrack) lat *= Math.exp(-1.6 * dt);

    this.vx = nfx * fwd - nfy * lat;
    this.vy = nfy * fwd + nfx * lat;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.wheelSpin += (fwd / 13) * dt;

    if (this.boostTimer > 0) this.boostTimer -= dt;
    if (this.novaTimer > 0) this.novaTimer -= dt;
    if (this.roulette > 0) this.roulette -= dt;

    // --- barrier: soft wall at the edge of the grass ------------------
    const after = track.locate(this.x, this.y, this.frameIndex);
    const limit = TRACK_HALF_WIDTH + GRASS_MARGIN;
    if (Math.abs(after.lateral) > limit) {
      const f = after.frame;
      const over = Math.abs(after.lateral) - limit;
      const sign = Math.sign(after.lateral);
      this.x -= f.nx * sign * over;
      this.y -= f.ny * sign * over;
      const vn = this.vx * f.nx + this.vy * f.ny;
      if (vn * sign > 0) {
        this.vx -= f.nx * vn * 1.35;
        this.vy -= f.ny * vn * 1.35;
        this.vx *= 0.72; this.vy *= 0.72;
        if (this.isPlayer && Math.abs(vn) > 60) events.push({ type: 'wallBump', kart: this });
      }
    }

    // --- progress / laps ----------------------------------------------
    const prevS = this.s;
    const now = track.locate(this.x, this.y, this.frameIndex);
    this.frameIndex = now.index;
    this.s = now.s;
    this.lateral = now.lateral;
    let delta = now.s - prevS;
    if (delta > track.length / 2) delta -= track.length;
    if (delta < -track.length / 2) delta += track.length;
    // Only trust sane per-tick deltas; a teleport (respawn) sets progress
    // directly instead of flowing through here.
    if (Math.abs(delta) < 60) this.progress += delta;
    this.wrongWay = delta < -0.6 && this.speed > 60 && !this.finished;
  }

  // Put a hopelessly stuck kart back on the centre line, facing forward.
  respawn(track) {
    const f = track.frameAt(this.s);
    this.x = f.x; this.y = f.y;
    this.angle = Math.atan2(f.ty, f.tx);
    this.vx = f.tx * 60; this.vy = f.ty * 60;
    this.frameIndex = f.index;
    this.spinTimer = 0;
    this.drifting = false;
  }
}

// Rival driving: aim at a point up the road, brake for the worst corner
// in the braking zone, keep a personal line, dodge slower traffic and
// rubber-band gently so the pack stays a race instead of a parade.
export function aiControl(kart, track, karts, difficulty, dt, raceTime) {
  const speed = Math.max(0, kart.forwardSpeed);
  kart.aiWander += dt * 0.35;

  // Rubber-banding: trailing rivals find a little pace, leaders ease off.
  const leader = Math.max(...karts.map((k) => k.progress));
  const gap = leader - kart.progress;
  let pace = difficulty.aiSpeed * kart.skill;
  pace *= 1 + clamp(gap / 5200, -0.6, 1) * difficulty.rubber * 2.2;
  if (kart.position === 1) pace *= 1 - difficulty.rubber * 0.55;

  // Look-ahead grows with speed; the target lateral blends the kart's
  // preferred line with an apex pull on corner entry.
  const lookAhead = 95 + speed * 0.62;
  const aheadFrame = track.frameAt(kart.s + lookAhead);
  const apexPull = clamp(-aheadFrame.curve * 5200, -58, 58);
  let targetLateral = clamp(
    kart.lineBias * 0.55 + apexPull + Math.sin(kart.aiWander) * 13,
    -TRACK_HALF_WIDTH + 30, TRACK_HALF_WIDTH - 30,
  );

  // Traffic: if someone is just ahead in our lane, swing around them;
  // if they are alongside, give them room instead of trading paint.
  let trafficBrake = 0;
  for (const other of karts) {
    if (other === kart) continue;
    const dx = other.x - kart.x, dy = other.y - kart.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 150) continue;
    const fx = Math.cos(kart.angle), fy = Math.sin(kart.angle);
    const ahead = dx * fx + dy * fy;
    const side = -dx * fy + dy * fx;
    if (ahead > 8 && ahead < 130 && Math.abs(side) < 44) {
      targetLateral = clamp(kart.lateral + (side > 0 ? -62 : 62),
        -TRACK_HALF_WIDTH + 26, TRACK_HALF_WIDTH - 26);
      if (ahead < 62 && other.forwardSpeed < kart.forwardSpeed - 25) {
        trafficBrake = Math.max(trafficBrake, 0.45);
      }
    } else if (Math.abs(ahead) < 40 && Math.abs(side) < 46) {
      targetLateral = clamp(kart.lateral + Math.sign(side || 1) * -34,
        -TRACK_HALF_WIDTH + 24, TRACK_HALF_WIDTH - 24);
    }
  }

  const target = track.pointAt(kart.s + lookAhead, targetLateral);
  const desired = Math.atan2(target.y - kart.y, target.x - kart.x);
  const headingErr = wrapAngle(desired - kart.angle);
  const steer = clamp(headingErr * 2.5, -1, 1);

  // Braking: worst corner within braking distance sets target speed.
  const brakeZone = 120 + speed * 1.15;
  const worst = track.maxCurveAhead(kart.s + 30, brakeZone);
  let targetSpeed = track.cornerSpeed(worst) * pace * difficulty.aiSkill +
    (1 - difficulty.aiSkill) * 60;
  targetSpeed = Math.min(targetSpeed, PHYS.topSpeed * pace);
  if (kart.boosting) targetSpeed = PHYS.boostTopSpeed;
  if (kart.offTrack) targetSpeed = Math.min(targetSpeed, PHYS.grassTopSpeed);

  let throttle = 1, brake = 0;
  if (speed > targetSpeed + 14) {
    throttle = 0;
    brake = clamp((speed - targetSpeed) / 130, 0.25, 1);
  } else if (speed > targetSpeed - 18) {
    throttle = 0.45;
  }
  if (trafficBrake > 0 && speed > 150) {
    throttle = 0;
    brake = Math.max(brake, trafficBrake);
  }
  // Big heading error (spun, or recovering): crawl and straighten up.
  if (Math.abs(headingErr) > 1.9) {
    throttle = 0; brake = speed > 30 ? 0.7 : 0;
  }

  // Rivals drift the fast sweepers when they are confident.
  const curveHere = Math.abs(track.frameAt(kart.s + 60).curve);
  const drift = curveHere > 0.0021 && curveHere < 0.0042 &&
    speed > 265 && Math.abs(steer) > 0.55 && kart.skill > 0.95;

  // Stuck detection feeds the respawn safety net.
  if (raceTime > 4 && Math.abs(kart.progress - kart.lastProgress) < 2 && speed < 26) {
    kart.stuckTimer += dt;
  } else {
    kart.stuckTimer = 0;
  }
  kart.lastProgress = kart.progress;

  return { steer, throttle, brake, drift };
}

// Kart-vs-kart: soft circle collision with a shove. A nova-star kart
// ploughs through and spins whoever it touches.
export function collideKarts(karts, events) {
  for (let i = 0; i < karts.length; i++) {
    for (let j = i + 1; j < karts.length; j++) {
      const a = karts[i], b = karts[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const minDist = KART_RADIUS * 2;
      const d2 = dx * dx + dy * dy;
      if (d2 >= minDist * minDist || d2 === 0) continue;
      const d = Math.sqrt(d2);
      const nx = dx / d, ny = dy / d;
      const overlap = (minDist - d) / 2;
      a.x -= nx * overlap; a.y -= ny * overlap;
      b.x += nx * overlap; b.y += ny * overlap;
      const relVn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (relVn < 0) {
        const impulse = -relVn * 0.62;
        a.vx -= nx * impulse; a.vy -= ny * impulse;
        b.vx += nx * impulse; b.vy += ny * impulse;
        if ((a.isPlayer || b.isPlayer) && Math.abs(relVn) > 55) {
          events.push({ type: 'kartBump', kart: a.isPlayer ? a : b });
        }
      }
      if (a.novaTimer > 0 && b.spinTimer <= 0) {
        if (b.spinOut(1.3)) events.push({ type: 'novaHit', kart: b, by: a });
      } else if (b.novaTimer > 0 && a.spinTimer <= 0) {
        if (a.spinOut(1.3)) events.push({ type: 'novaHit', kart: a, by: b });
      }
    }
  }
}
