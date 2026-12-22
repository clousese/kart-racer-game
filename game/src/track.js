// The circuit: a closed Catmull-Rom loop sampled into frames the physics,
// AI, minimap and renderer all share. "s" is arc length along the centre
// line; every frame carries position, tangent, normal and curvature.

import { TRACK_HALF_WIDTH, makeRng, clamp } from './config.js';

// Hand-placed control points for "Tumbleweed Circuit": a fast opening
// sweep, a tight infield hairpin, a downhill esses and a long final bend.
// The loop is deliberately asymmetric so each corner has its own braking
// point and the minimap reads as a real place, not an oval.
const CONTROL = [
  [0, -980], [520, -940], [940, -720], [1080, -330], [900, 40],
  [560, 130], [470, 430], [700, 700], [1080, 760], [1290, 1080],
  [1120, 1420], [700, 1500], [330, 1330], [120, 1010], [-260, 900],
  [-560, 1080], [-830, 880], [-760, 520], [-1020, 300], [-1180, -60],
  [-1010, -460], [-620, -640], [-430, -920],
];

const SAMPLES_PER_SEGMENT = 26;

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return [
    0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t +
      (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
      (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t +
      (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
      (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

export class Track {
  constructor(seed = 7) {
    this.frames = [];
    const n = CONTROL.length;
    for (let i = 0; i < n; i++) {
      const p0 = CONTROL[(i - 1 + n) % n];
      const p1 = CONTROL[i];
      const p2 = CONTROL[(i + 1) % n];
      const p3 = CONTROL[(i + 2) % n];
      for (let j = 0; j < SAMPLES_PER_SEGMENT; j++) {
        const [x, y] = catmullRom(p0, p1, p2, p3, j / SAMPLES_PER_SEGMENT);
        this.frames.push({ x, y, s: 0, tx: 1, ty: 0, nx: 0, ny: 1, curve: 0 });
      }
    }
    const m = this.frames.length;
    let total = 0;
    for (let i = 0; i < m; i++) {
      const a = this.frames[i];
      const b = this.frames[(i + 1) % m];
      a.s = total;
      total += Math.hypot(b.x - a.x, b.y - a.y);
    }
    this.length = total;
    for (let i = 0; i < m; i++) {
      const prev = this.frames[(i - 1 + m) % m];
      const next = this.frames[(i + 1) % m];
      const f = this.frames[i];
      let tx = next.x - prev.x, ty = next.y - prev.y;
      const len = Math.hypot(tx, ty) || 1;
      tx /= len; ty /= len;
      f.tx = tx; f.ty = ty;
      f.nx = -ty; f.ny = tx; // left-hand normal
    }
    // Curvature: heading change per unit length, smoothed over neighbours
    // so the AI braking model sees corner severity, not sampling noise.
    const raw = this.frames.map((f, i) => {
      const a = this.frames[(i - 6 + m) % m];
      const b = this.frames[(i + 6) % m];
      let d = Math.atan2(b.ty, b.tx) - Math.atan2(a.ty, a.tx);
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      const span = ((b.s - a.s + total) % total) || 1;
      return d / span;
    });
    for (let i = 0; i < m; i++) {
      let sum = 0;
      for (let k = -4; k <= 4; k++) sum += raw[(i + k + m) % m];
      this.frames[i].curve = sum / 9;
    }
    this.bounds = this.computeBounds();
    this.decorations = this.scatterDecorations(seed);
    this.itemBoxSlots = this.planItemBoxes();
    this.checkpoints = [0.25, 0.5, 0.75].map((f) => f * this.length);
  }

  computeBounds() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const f of this.frames) {
      minX = Math.min(minX, f.x); maxX = Math.max(maxX, f.x);
      minY = Math.min(minY, f.y); maxY = Math.max(maxY, f.y);
    }
    return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
  }

  // Trees, rocks, hay bales and grandstands placed clear of the asphalt.
  // Seeded so a given ?seed= always grows the same scenery.
  scatterDecorations(seed) {
    const rng = makeRng(seed * 7919 + 13);
    const out = [];
    const m = this.frames.length;
    for (let i = 0; i < 340; i++) {
      const f = this.frames[Math.floor(rng() * m)];
      const side = rng() < 0.5 ? -1 : 1;
      const off = TRACK_HALF_WIDTH + 55 + rng() * 420;
      const x = f.x + f.nx * side * off + (rng() - 0.5) * 90;
      const y = f.y + f.ny * side * off + (rng() - 0.5) * 90;
      if (this.distanceToCentre(x, y) < TRACK_HALF_WIDTH + 42) continue;
      const roll = rng();
      const kind = roll < 0.62 ? 'tree' : roll < 0.8 ? 'pine' : roll < 0.92 ? 'rock' : 'bale';
      out.push({ kind, x, y, r: 16 + rng() * 26, tone: rng(), lean: (rng() - 0.5) * 0.2 });
    }
    // A grandstand + pit building near the start/finish straight.
    const start = this.frameAt(0);
    out.push({
      kind: 'stand',
      x: start.x + start.nx * (TRACK_HALF_WIDTH + 150),
      y: start.y + start.ny * (TRACK_HALF_WIDTH + 150),
      angle: Math.atan2(start.ty, start.tx), r: 90, tone: 0.5, lean: 0,
    });
    out.push({
      kind: 'stand',
      x: start.x - start.nx * (TRACK_HALF_WIDTH + 150),
      y: start.y - start.ny * (TRACK_HALF_WIDTH + 150),
      angle: Math.atan2(start.ty, start.tx) + Math.PI, r: 90, tone: 0.2, lean: 0,
    });
    return out;
  }

  // Item boxes sit in rows across the track at a few set distances, so
  // drivers plan a line through them instead of finding them by luck.
  planItemBoxes() {
    const rows = [0.07, 0.21, 0.36, 0.52, 0.66, 0.81, 0.93];
    const slots = [];
    for (const frac of rows) {
      for (const lateral of [-52, 0, 52]) {
        slots.push({ s: frac * this.length, lateral });
      }
    }
    return slots;
  }

  wrapS(s) {
    const L = this.length;
    return ((s % L) + L) % L;
  }

  // Frame at arc length s (wraps). Binary search over the s table.
  frameAt(s) {
    const target = this.wrapS(s);
    const frames = this.frames;
    let lo = 0, hi = frames.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (frames[mid].s <= target) lo = mid; else hi = mid - 1;
    }
    const a = frames[lo];
    const b = frames[(lo + 1) % frames.length];
    const segLen = ((b.s - a.s + this.length) % this.length) || 1;
    const t = clamp((target - a.s) / segLen, 0, 1);
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      tx: a.tx + (b.tx - a.tx) * t,
      ty: a.ty + (b.ty - a.ty) * t,
      nx: a.nx + (b.nx - a.nx) * t,
      ny: a.ny + (b.ny - a.ny) * t,
      curve: a.curve + (b.curve - a.curve) * t,
      s: target,
      index: lo,
    };
  }

  pointAt(s, lateral = 0) {
    const f = this.frameAt(s);
    return { x: f.x + f.nx * lateral, y: f.y + f.ny * lateral, frame: f };
  }

  // Locate a world point on the circuit. `hint` is the caller's last frame
  // index; searching a window around it keeps this O(1)-ish per kart and
  // stops progress snapping to a parallel straight across the infield.
  locate(x, y, hint = -1) {
    const frames = this.frames;
    const m = frames.length;
    let best = -1, bestD = Infinity;
    const consider = (i) => {
      const f = frames[i];
      const d = (f.x - x) * (f.x - x) + (f.y - y) * (f.y - y);
      if (d < bestD) { bestD = d; best = i; }
    };
    if (hint >= 0) {
      for (let k = -70; k <= 70; k++) consider(((hint + k) % m + m) % m);
    } else {
      for (let i = 0; i < m; i += 4) consider(i);
      const coarse = best;
      for (let k = -6; k <= 6; k++) consider(((coarse + k) % m + m) % m);
    }
    const f = frames[best];
    const dx = x - f.x, dy = y - f.y;
    const lateral = dx * f.nx + dy * f.ny;
    const along = dx * f.tx + dy * f.ty;
    return {
      index: best,
      s: this.wrapS(f.s + along),
      lateral,
      distance: Math.sqrt(bestD),
      frame: f,
    };
  }

  distanceToCentre(x, y) {
    return this.locate(x, y).distance;
  }

  // Worst curvature over the next `ahead` units — the AI's braking brain
  // and the player's "corner coming" intuition both read this.
  maxCurveAhead(s, ahead) {
    let worst = 0;
    const steps = 10;
    for (let i = 1; i <= steps; i++) {
      const c = Math.abs(this.frameAt(s + (ahead * i) / steps).curve);
      if (c > worst) worst = c;
    }
    return worst;
  }

  // Speed a competent driver carries through curvature c.
  cornerSpeed(c) {
    if (c < 0.0004) return 999;
    return clamp(Math.sqrt(1150 / c) * 0.62, 120, 430);
  }
}
