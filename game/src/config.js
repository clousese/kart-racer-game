// Turbo Tumble GP — shared tuning constants and small math helpers.
// Everything the rest of the game needs to agree on lives here so the
// physics, AI and renderer never drift apart.

export const VIEW_W = 1280;
export const VIEW_H = 720;

export const RACER_COUNT = 8;
export const TOTAL_LAPS = 3;
export const TRACK_HALF_WIDTH = 96;      // asphalt half width, world units
export const GRASS_MARGIN = 130;         // drivable grass before the barrier
export const KART_RADIUS = 17;

export const PHYS = {
  engineAccel: 265,        // units/s^2 at full throttle
  brakeDecel: 430,
  reverseMax: 95,
  topSpeed: 392,           // cruising top speed on asphalt
  boostTopSpeed: 545,
  drag: 0.32,              // quadratic-ish drag coefficient (per second)
  rollingDrag: 14,
  grassDrag: 150,          // extra deceleration off the asphalt
  grassTopSpeed: 168,
  steerRate: 2.15,         // rad/s at full lock, scaled by speed
  gripNormal: 9.5,         // lateral velocity kill rate, 1/s
  gripDrift: 2.1,
  driftSteerBonus: 1.3,
  driftMinSpeed: 165,
  miniBoostTime: 0.85,     // seconds of boost after a charged drift
  miniBoostCharge: 0.75,   // seconds of drifting to charge the boost
  spinTime: 1.15,          // seconds lost when spun out
};

export const ITEM_KINDS = ['turbo', 'slick', 'seeker', 'nova'];
export const ITEM_INFO = {
  turbo:  { label: 'Turbo Can',   glyph: '⚡', color: '#ffb52e', blurb: 'Instant speed burst' },
  slick:  { label: 'Oil Slick',   glyph: '●',  color: '#3a3f4a', blurb: 'Drop a spinning trap' },
  seeker: { label: 'Seeker Orb',  glyph: '◎',  color: '#ff5d73', blurb: 'Homes in on the kart ahead' },
  nova:   { label: 'Nova Star',   glyph: '★',  color: '#ffe45e', blurb: 'Invincible + fast for 6s' },
};

export const RACERS = [
  { name: 'YOU',     color: '#ffcf3f', trim: '#26324d', suit: '#2e6fe8' },
  { name: 'PIPPA',   color: '#ff5d73', trim: '#ffffff', suit: '#7a1f2b' },
  { name: 'BRUNO',   color: '#3fa7ff', trim: '#0d2b45', suit: '#123c5e' },
  { name: 'MISO',    color: '#62d96b', trim: '#173d1b', suit: '#1e5c26' },
  { name: 'VELMA',   color: '#b678ff', trim: '#2c1547', suit: '#4a2478' },
  { name: 'OTTO',    color: '#ff8a3d', trim: '#40200a', suit: '#7a3c10' },
  { name: 'NIXIE',   color: '#37e0d4', trim: '#073b38', suit: '#0b5a55' },
  { name: 'CASPER',  color: '#f2f2f2', trim: '#555c66', suit: '#3c434c' },
];

export const DIFFICULTIES = {
  rookie: { label: 'Rookie', aiSpeed: 0.90, aiSkill: 0.82, rubber: 0.05 },
  pro:    { label: 'Pro',    aiSpeed: 0.985, aiSkill: 0.94, rubber: 0.035 },
  legend: { label: 'Legend', aiSpeed: 1.045, aiSkill: 1.0, rubber: 0.02 },
};

// ---- math helpers -------------------------------------------------------

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const TAU = Math.PI * 2;

export function wrapAngle(a) {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}

export function angleLerp(a, b, t) {
  return a + wrapAngle(b - a) * t;
}

export const dist2 = (ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  return dx * dx + dy * dy;
};

// Deterministic RNG (mulberry32) so ?seed= races and screenshots repeat.
export function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return function rng() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function formatTime(seconds) {
  if (!isFinite(seconds) || seconds == null) return '--:--.---';
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  const whole = Math.floor(s);
  const ms = Math.floor((s - whole) * 1000);
  return `${m}:${String(whole).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function ordinal(n) {
  if (n === 1) return '1st';
  if (n === 2) return '2nd';
  if (n === 3) return '3rd';
  return `${n}th`;
}

// Player kart colour choices offered on the title screen.
export const PLAYER_PAINTS = [
  { name: 'Solar',   color: '#ffcf3f', trim: '#26324d' },
  { name: 'Crimson', color: '#e63b4e', trim: '#ffffff' },
  { name: 'Azure',   color: '#2e7fe8', trim: '#dff1ff' },
  { name: 'Mint',    color: '#2fd6a3', trim: '#0b3d2e' },
  { name: 'Violet',  color: '#8b5cf6', trim: '#ffe9a8' },
  { name: 'Carbon',  color: '#333a45', trim: '#ffcf3f' },
];
