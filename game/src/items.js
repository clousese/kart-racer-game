// Items: boxes on the circuit, the roulette that decides what you got,
// and the four things you can do with it — turbo can, oil slick, seeker
// orb and nova star. Projectiles and slicks live here; the race module
// owns karts and asks this module to step the mayhem.

import { ITEM_KINDS, clamp, wrapAngle } from './config.js';

export class ItemSystem {
  constructor(track, rng) {
    this.track = track;
    this.rng = rng;
    this.boxes = track.itemBoxSlots.map((slot) => {
      const p = track.pointAt(slot.s, slot.lateral);
      return { x: p.x, y: p.y, s: slot.s, lateral: slot.lateral, active: true, respawn: 0, bob: rng() * Math.PI * 2 };
    });
    this.slicks = [];      // {x, y, age, ownerId}
    this.orbs = [];        // {x, y, vx, vy, target, ownerId, age}
    this.rouletteFace = 'turbo';
  }

  reset() {
    for (const box of this.boxes) { box.active = true; box.respawn = 0; }
    this.slicks = [];
    this.orbs = [];
  }

  // Weighted by position: leaders get defensive junk, trailers get the
  // good stuff. That single rule keeps last place worth fighting from.
  rollItem(position, racerCount) {
    const backness = (position - 1) / Math.max(1, racerCount - 1); // 0 lead, 1 last
    const weights = {
      turbo: 1.1 + backness * 1.5,
      slick: 1.5 - backness * 0.9,
      seeker: 0.55 + backness * 1.15,
      nova: 0.08 + backness * backness * 0.85,
    };
    let total = 0;
    for (const k of ITEM_KINDS) total += weights[k];
    let roll = this.rng() * total;
    for (const k of ITEM_KINDS) {
      roll -= weights[k];
      if (roll <= 0) return k;
    }
    return 'turbo';
  }

  step(dt, karts, events, raceRunning) {
    for (const box of this.boxes) {
      box.bob += dt * 3.2;
      if (!box.active) {
        box.respawn -= dt;
        if (box.respawn <= 0) box.active = true;
        continue;
      }
      if (!raceRunning) continue;
      for (const kart of karts) {
        if (kart.item || kart.roulette > 0 || kart.finished) continue;
        const dx = kart.x - box.x, dy = kart.y - box.y;
        if (dx * dx + dy * dy < 34 * 34) {
          box.active = false;
          box.respawn = 6;
          kart.roulette = 0.85;
          kart.pendingItem = this.rollItem(kart.position, karts.length);
          events.push({ type: 'pickup', kart });
          break;
        }
      }
    }

    // Roulette resolves into the held item.
    for (const kart of karts) {
      if (kart.roulette > 0 && kart.roulette - dt <= 0 && kart.pendingItem) {
        kart.item = kart.pendingItem;
        kart.pendingItem = null;
        events.push({ type: 'itemReady', kart });
      }
    }
    if (Math.random() < dt * 14) {
      this.rouletteFace = ITEM_KINDS[Math.floor(Math.random() * ITEM_KINDS.length)];
    }

    // Oil slicks: harmless to their owner for the first second, then
    // fair game for everyone including the owner coming back around.
    for (const slick of this.slicks) slick.age += dt;
    this.slicks = this.slicks.filter((s) => s.age < 26);
    for (const kart of karts) {
      if (kart.spinTimer > 0 || kart.novaTimer > 0) continue;
      for (const slick of this.slicks) {
        if (slick.ownerId === kart.id && slick.age < 1.1) continue;
        const dx = kart.x - slick.x, dy = kart.y - slick.y;
        if (dx * dx + dy * dy < 26 * 26) {
          if (kart.spinOut(1.05)) {
            events.push({ type: 'slickHit', kart });
          }
          break;
        }
      }
    }

    // Seeker orbs chase the kart ahead of whoever fired them, steering
    // with a limited turn rate so a sharp corner can shake one off.
    const survivors = [];
    for (const orb of this.orbs) {
      orb.age += dt;
      if (orb.age > 7) continue;
      const target = orb.target;
      if (target && !target.finished) {
        const desired = Math.atan2(target.y - orb.y, target.x - orb.x);
        const current = Math.atan2(orb.vy, orb.vx);
        const turn = clamp(wrapAngle(desired - current), -2.6 * dt, 2.6 * dt);
        const speed = Math.min(560, Math.hypot(orb.vx, orb.vy) + 320 * dt);
        const heading = current + turn;
        orb.vx = Math.cos(heading) * speed;
        orb.vy = Math.sin(heading) * speed;
      }
      orb.x += orb.vx * dt;
      orb.y += orb.vy * dt;
      let hit = false;
      for (const kart of karts) {
        if (kart.id === orb.ownerId && orb.age < 0.35) continue;
        const dx = kart.x - orb.x, dy = kart.y - orb.y;
        if (dx * dx + dy * dy < 30 * 30) {
          if (kart.novaTimer > 0) {
            events.push({ type: 'orbBlocked', kart });
          } else if (kart.spinOut(1.25)) {
            events.push({ type: 'orbHit', kart });
          }
          hit = true;
          break;
        }
      }
      if (!hit) survivors.push(orb);
    }
    this.orbs = survivors;
  }

  // Fire the kart's held item. Returns true if something happened.
  useItem(kart, karts, events) {
    if (!kart.item || kart.spinTimer > 0) return false;
    const kind = kart.item;
    kart.item = null;
    const fx = Math.cos(kart.angle), fy = Math.sin(kart.angle);
    if (kind === 'turbo') {
      kart.boostTimer = Math.max(kart.boostTimer, 1.7);
      events.push({ type: 'boost', kart });
    } else if (kind === 'slick') {
      this.slicks.push({
        x: kart.x - fx * 34, y: kart.y - fy * 34, age: 0, ownerId: kart.id,
      });
      events.push({ type: 'dropSlick', kart });
    } else if (kind === 'seeker') {
      // Target: nearest rival ahead in race order, else nearest anyone.
      const ahead = karts
        .filter((k) => k !== kart && !k.finished && k.progress > kart.progress - 40)
        .sort((a, b) => a.progress - b.progress);
      const target = ahead[0] || karts.find((k) => k !== kart) || null;
      this.orbs.push({
        x: kart.x + fx * 30, y: kart.y + fy * 30,
        vx: fx * 380 + kart.vx * 0.4, vy: fy * 380 + kart.vy * 0.4,
        target, ownerId: kart.id, age: 0,
      });
      events.push({ type: 'launchOrb', kart });
    } else if (kind === 'nova') {
      kart.novaTimer = 6;
      kart.boostTimer = Math.max(kart.boostTimer, 6);
      events.push({ type: 'nova', kart });
    }
    return true;
  }
}

// Rival item brain: fire turbos on straights, drop slicks when someone
// is breathing down their neck, loose seekers at a visible target, and
// save the nova for when it hurts most (or panic after a while).
export function aiMaybeUseItem(kart, karts, track, items, events, dt) {
  if (!kart.item || kart.spinTimer > 0 || kart.finished) return;
  kart.aiItemCooldown -= dt;
  if (kart.aiItemCooldown > 0) return;
  const eagerness = kart.itemSense;
  let use = false;
  const curveAhead = track.maxCurveAhead(kart.s + 40, 260);
  if (kart.item === 'turbo') {
    use = curveAhead < 0.0016 && kart.forwardSpeed > 200;
  } else if (kart.item === 'slick') {
    use = karts.some((k) => k !== kart &&
      kart.progress - k.progress > 0 && kart.progress - k.progress < 240);
  } else if (kart.item === 'seeker') {
    use = karts.some((k) => k !== kart &&
      k.progress - kart.progress > 60 && k.progress - kart.progress < 1500);
  } else if (kart.item === 'nova') {
    use = kart.position >= 4 || kart.aiItemCooldown < -7;
  }
  if (use && Math.random() < 0.35 + eagerness * 0.6) {
    items.useItem(kart, karts, events);
    kart.aiItemCooldown = 3 + Math.random() * 4;
  } else if (kart.aiItemCooldown < -9) {
    // Never sit on an item forever.
    items.useItem(kart, karts, events);
    kart.aiItemCooldown = 3 + Math.random() * 4;
  }
}
