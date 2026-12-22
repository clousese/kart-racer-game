// Rendering: the static circuit is painted once into an offscreen canvas
// (grass, asphalt, kerbs, scenery), then each frame blits the visible
// slice under a follow camera that keeps the player's nose pointing up
// the screen. Karts, items, particles and the HUD draw on top.

import {
  VIEW_W, VIEW_H, TRACK_HALF_WIDTH, ITEM_INFO,
  clamp, lerp, formatTime, ordinal,
} from './config.js';

const WORLD_SCALE = 0.5; // offscreen pixels per world unit

export class Particles {
  constructor() { this.list = []; }
  spawn(x, y, vx, vy, life, size, color, kind = 'puff') {
    if (this.list.length > 650) this.list.splice(0, this.list.length - 650);
    this.list.push({ x, y, vx, vy, life, maxLife: life, size, color, kind });
  }
  burst(x, y, count, color, speed = 130, life = 0.6, size = 7) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.3 + Math.random() * 0.9);
      this.spawn(x, y, Math.cos(a) * v, Math.sin(a) * v,
        life * (0.5 + Math.random()), size * (0.6 + Math.random()), color, 'spark');
    }
  }
  step(dt) {
    for (const p of this.list) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.exp(-2.4 * dt);
      p.vy *= Math.exp(-2.4 * dt);
      if (p.kind === 'puff') p.size += 26 * dt;
    }
    this.list = this.list.filter((p) => p.life > 0);
  }
  draw(ctx) {
    for (const p of this.list) {
      const t = clamp(p.life / p.maxLife, 0, 1);
      ctx.globalAlpha = p.kind === 'puff' ? t * 0.34 : t * 0.95;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(0.5, p.size * (p.kind === 'spark' ? t : 1)), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export class Renderer {
  constructor(canvas, track) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.track = track;
    this.particles = new Particles();
    this.camX = 0; this.camY = 0; this.camAngle = -Math.PI / 2; this.zoom = 1.05;
    this.shake = 0;
    this.paintWorld();
    this.paintSkidLayer();
  }

  // ---- static world ---------------------------------------------------
  paintWorld() {
    const b = this.track.bounds;
    const pad = 620;
    this.worldOrigin = { x: b.minX - pad, y: b.minY - pad };
    const w = Math.ceil((b.w + pad * 2) * WORLD_SCALE);
    const h = Math.ceil((b.h + pad * 2) * WORLD_SCALE);
    this.worldCanvas = document.createElement('canvas');
    this.worldCanvas.width = w;
    this.worldCanvas.height = h;
    const ctx = this.worldCanvas.getContext('2d');
    ctx.scale(WORLD_SCALE, WORLD_SCALE);
    ctx.translate(-this.worldOrigin.x, -this.worldOrigin.y);
    const x0 = this.worldOrigin.x, y0 = this.worldOrigin.y;
    const x1 = x0 + w / WORLD_SCALE, y1 = y0 + h / WORLD_SCALE;

    // Mown grass: alternating diagonal bands + speckle.
    ctx.fillStyle = '#4d9b47';
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
    ctx.clip();
    ctx.translate((x0 + x1) / 2, (y0 + y1) / 2);
    ctx.rotate(0.6);
    const diag = Math.hypot(x1 - x0, y1 - y0);
    for (let i = -20; i < 20; i++) {
      if (i % 2 === 0) continue;
      ctx.fillStyle = 'rgba(255,255,255,0.055)';
      ctx.fillRect(-diag / 2, i * 190, diag, 190);
    }
    ctx.restore();
    let seed = 1234567;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let i = 0; i < 2600; i++) {
      const x = x0 + rand() * (x1 - x0);
      const y = y0 + rand() * (y1 - y0);
      ctx.fillStyle = rand() < 0.5 ? 'rgba(20,80,25,0.20)' : 'rgba(190,255,170,0.13)';
      ctx.fillRect(x, y, 7 + rand() * 12, 3 + rand() * 5);
    }
    // A pond and a sandy patch in the infield for landmarks.
    this.blob(ctx, 250, 250, 300, '#3d8fd1', '#2f74ad');
    this.blob(ctx, -420, 210, 210, '#e3c98f', '#cdb276');

    const frames = this.track.frames;
    const tracePath = () => {
      ctx.beginPath();
      ctx.moveTo(frames[0].x, frames[0].y);
      for (let i = 1; i < frames.length; i++) ctx.lineTo(frames[i].x, frames[i].y);
      ctx.closePath();
    };

    // Gravel trap, kerbs, asphalt, edge lines, centre dashes.
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    tracePath();
    ctx.strokeStyle = '#cbb98d';
    ctx.lineWidth = (TRACK_HALF_WIDTH + 34) * 2;
    ctx.stroke();
    tracePath();
    ctx.strokeStyle = '#d8402e';
    ctx.lineWidth = (TRACK_HALF_WIDTH + 13) * 2;
    ctx.stroke();
    tracePath();
    ctx.strokeStyle = '#f4f1e8';
    ctx.lineWidth = (TRACK_HALF_WIDTH + 13) * 2;
    ctx.setLineDash([46, 46]);
    ctx.stroke();
    ctx.setLineDash([]);
    tracePath();
    ctx.strokeStyle = '#3c4149';
    ctx.lineWidth = TRACK_HALF_WIDTH * 2;
    ctx.stroke();
    // Asphalt wear: a darker racing groove and light scuffs.
    tracePath();
    ctx.strokeStyle = 'rgba(0,0,0,0.16)';
    ctx.lineWidth = TRACK_HALF_WIDTH * 1.25;
    ctx.stroke();
    tracePath();
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = TRACK_HALF_WIDTH * 0.7;
    ctx.setLineDash([130, 210]);
    ctx.stroke();
    ctx.setLineDash([]);
    // White edge lines.
    for (const side of [-1, 1]) {
      ctx.beginPath();
      frames.forEach((f, i) => {
        const x = f.x + f.nx * side * (TRACK_HALF_WIDTH - 7);
        const y = f.y + f.ny * side * (TRACK_HALF_WIDTH - 7);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 5;
      ctx.stroke();
    }
    // Centre dashes.
    tracePath();
    ctx.strokeStyle = 'rgba(255,220,90,0.5)';
    ctx.lineWidth = 5;
    ctx.setLineDash([34, 52]);
    ctx.stroke();
    ctx.setLineDash([]);

    this.paintStartLine(ctx);
    this.paintGridSlots(ctx);
    for (const d of this.track.decorations) this.paintDecoration(ctx, d);
    this.paintBanners(ctx);
  }

  blob(ctx, x, y, r, fill, rim) {
    ctx.beginPath();
    for (let i = 0; i <= 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const rr = r * (0.78 + 0.3 * Math.sin(a * 3 + x));
      const px = x + Math.cos(a) * rr;
      const py = y + Math.sin(a) * rr * 0.72;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = rim;
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = fill;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    for (let i = 0; i < 9; i++) {
      ctx.beginPath();
      ctx.ellipse(x - r * 0.5 + i * r * 0.12, y - r * 0.25 + (i % 3) * r * 0.2,
        r * 0.16, r * 0.035, -0.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  paintStartLine(ctx) {
    const f = this.track.frameAt(0);
    const cols = 8, rows = 2, cell = (TRACK_HALF_WIDTH * 2) / cols;
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.rotate(Math.atan2(f.ty, f.tx));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#15181d' : '#f7f7f7';
        ctx.fillRect(-cell * 0.55 + r * cell * 0.55, -TRACK_HALF_WIDTH + c * cell, cell * 0.55, cell);
      }
    }
    ctx.restore();
  }

  paintGridSlots(ctx) {
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 4;
    for (let slot = 0; slot < 8; slot++) {
      const row = Math.floor(slot / 2), col = slot % 2;
      const p = this.track.pointAt(-(70 + row * 74), col === 0 ? -42 : 42);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(Math.atan2(p.frame.ty, p.frame.tx));
      ctx.strokeRect(-30, -24, 60, 48);
      ctx.restore();
    }
  }

  paintDecoration(ctx, d) {
    ctx.save();
    ctx.translate(d.x, d.y);
    if (d.kind === 'tree' || d.kind === 'pine') {
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      ctx.ellipse(d.r * 0.35, d.r * 0.4, d.r * 0.95, d.r * 0.6, 0.5, 0, Math.PI * 2);
      ctx.fill();
      if (d.kind === 'pine') {
        for (let i = 0; i < 3; i++) {
          const rr = d.r * (1 - i * 0.26);
          ctx.fillStyle = ['#1e5c33', '#26703f', '#2f8449'][i];
          ctx.beginPath();
          ctx.arc(0, -i * d.r * 0.22, rr, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        const greens = ['#2e7d32', '#388e3c', '#43a047', '#2f6b2f'];
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + d.tone * 3;
          ctx.fillStyle = greens[i % greens.length];
          ctx.beginPath();
          ctx.arc(Math.cos(a) * d.r * 0.45, Math.sin(a) * d.r * 0.45, d.r * 0.62, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#4caf50';
        ctx.beginPath();
        ctx.arc(-d.r * 0.15, -d.r * 0.2, d.r * 0.5, 0, Math.PI * 2);
        ctx.fill();
        if (d.tone > 0.72) { // blossom dots
          ctx.fillStyle = '#ffb7d5';
          for (let i = 0; i < 8; i++) {
            const a = i * 2.4 + d.tone * 9;
            ctx.beginPath();
            ctx.arc(Math.cos(a) * d.r * 0.6, Math.sin(a) * d.r * 0.6, 3.4, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    } else if (d.kind === 'rock') {
      ctx.fillStyle = 'rgba(0,0,0,0.2)';
      ctx.beginPath();
      ctx.ellipse(4, 6, d.r, d.r * 0.6, 0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#8d9299';
      ctx.beginPath();
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        const rr = d.r * (0.65 + 0.4 * Math.abs(Math.sin(a * 2 + d.tone * 7)));
        const px = Math.cos(a) * rr, py = Math.sin(a) * rr * 0.78;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      ctx.ellipse(-d.r * 0.25, -d.r * 0.25, d.r * 0.4, d.r * 0.2, -0.6, 0, Math.PI * 2);
      ctx.fill();
    } else if (d.kind === 'bale') {
      ctx.rotate(d.lean * 6);
      ctx.fillStyle = 'rgba(0,0,0,0.2)';
      ctx.beginPath();
      ctx.ellipse(4, 7, d.r, d.r * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e0bd63';
      ctx.beginPath();
      ctx.arc(0, 0, d.r * 0.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#b8933f';
      ctx.lineWidth = 3;
      for (const rr of [0.62, 0.42, 0.22]) {
        ctx.beginPath();
        ctx.arc(0, 0, d.r * rr, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if (d.kind === 'stand') {
      ctx.rotate(d.angle);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(-118, -34, 250, 96);
      ctx.fillStyle = '#e8e4da';
      ctx.fillRect(-125, -48, 250, 96);
      const crowd = ['#ff5d73', '#3fa7ff', '#ffcf3f', '#62d96b', '#b678ff', '#ffffff'];
      let s = Math.floor(d.tone * 99991) + 7;
      const rand = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
      for (let row = 0; row < 5; row++) {
        for (let i = 0; i < 34; i++) {
          ctx.fillStyle = crowd[Math.floor(rand() * crowd.length)];
          ctx.beginPath();
          ctx.arc(-112 + i * 6.8 + rand() * 3, -34 + row * 15 + rand() * 4, 3.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.fillStyle = '#26324d';
      ctx.fillRect(-132, -62, 264, 16);
      ctx.fillStyle = '#ffcf3f';
      ctx.font = 'bold 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('TURBO TUMBLE GP', 0, -50);
    }
    ctx.restore();
  }

  paintBanners(ctx) {
    // Sponsor boards around a few corners (invented brands, painted on
    // the grass like trackside hoardings).
    const boards = [
      [0.16, 'ZOOM COLA', '#e63b4e'], [0.33, 'GRIPMAX', '#26324d'],
      [0.55, 'TUMBLE OIL', '#0b5a55'], [0.72, 'KART-O\'S', '#b45f06'],
      [0.88, 'NOVA TIRES', '#4a2478'],
    ];
    for (const [frac, text, color] of boards) {
      const f = this.track.frameAt(frac * this.track.length);
      for (const side of [-1, 1]) {
        const x = f.x + f.nx * side * (TRACK_HALF_WIDTH + 58);
        const y = f.y + f.ny * side * (TRACK_HALF_WIDTH + 58);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(Math.atan2(f.ty, f.tx) + (side < 0 ? Math.PI : 0));
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.fillRect(-86, -12, 176, 34);
        ctx.fillStyle = color;
        ctx.fillRect(-88, -17, 176, 34);
        ctx.strokeStyle = 'rgba(255,255,255,0.7)';
        ctx.lineWidth = 2;
        ctx.strokeRect(-88, -17, 176, 34);
        ctx.fillStyle = '#fff';
        ctx.font = '900 21px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, 0, 1);
        ctx.restore();
      }
    }
  }

  paintSkidLayer() {
    this.skidCanvas = document.createElement('canvas');
    this.skidCanvas.width = this.worldCanvas.width;
    this.skidCanvas.height = this.worldCanvas.height;
    this.skidCtx = this.skidCanvas.getContext('2d');
  }

  addSkid(x, y, angle) {
    const ctx = this.skidCtx;
    ctx.save();
    ctx.scale(WORLD_SCALE, WORLD_SCALE);
    ctx.translate(-this.worldOrigin.x, -this.worldOrigin.y);
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = 'rgba(18,18,22,0.34)';
    ctx.fillRect(-16, -15, 9, 6);
    ctx.fillRect(-16, 9, 9, 6);
    ctx.restore();
  }

  clearSkids() {
    this.skidCtx.clearRect(0, 0, this.skidCanvas.width, this.skidCanvas.height);
  }

  // ---- per-frame --------------------------------------------------------
  updateCamera(dt, focus, speedFrac, snap = false) {
    const lookX = focus.x + Math.cos(focus.angle) * (60 + speedFrac * 130);
    const lookY = focus.y + Math.sin(focus.angle) * (60 + speedFrac * 130);
    if (snap) {
      this.camX = lookX; this.camY = lookY; this.camAngle = focus.angle;
    } else {
      const k = 1 - Math.exp(-5.2 * dt);
      this.camX = lerp(this.camX, lookX, k);
      this.camY = lerp(this.camY, lookY, k);
      let d = focus.angle - this.camAngle;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      this.camAngle += d * (1 - Math.exp(-4.4 * dt));
    }
    const targetZoom = 1.12 - speedFrac * 0.24;
    this.zoom = lerp(this.zoom, targetZoom, 1 - Math.exp(-2.2 * dt));
    this.shake = Math.max(0, this.shake - dt * 26);
  }

  drawWorld(state) {
    const ctx = this.ctx;
    ctx.fillStyle = '#3d7d38';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.save();
    const shakeX = this.shake ? (Math.random() - 0.5) * this.shake : 0;
    const shakeY = this.shake ? (Math.random() - 0.5) * this.shake : 0;
    ctx.translate(VIEW_W / 2 + shakeX, VIEW_H * 0.56 + shakeY);
    ctx.scale(this.zoom, this.zoom);
    ctx.rotate(-Math.PI / 2 - this.camAngle);
    ctx.translate(-this.camX, -this.camY);

    // Visible slice of the baked world.
    const viewR = Math.hypot(VIEW_W, VIEW_H) / this.zoom;
    const sx = (this.camX - viewR - this.worldOrigin.x) * WORLD_SCALE;
    const sy = (this.camY - viewR - this.worldOrigin.y) * WORLD_SCALE;
    const sw = viewR * 2 * WORLD_SCALE;
    ctx.drawImage(this.worldCanvas, sx, sy, sw, sw,
      this.camX - viewR, this.camY - viewR, viewR * 2, viewR * 2);
    ctx.drawImage(this.skidCanvas, sx, sy, sw, sw,
      this.camX - viewR, this.camY - viewR, viewR * 2, viewR * 2);

    this.drawSlicks(ctx, state);
    this.drawItemBoxes(ctx, state);
    const sorted = [...state.karts].sort((a, b) => a.y - b.y);
    for (const kart of sorted) this.drawKart(ctx, kart, state.time);
    this.drawOrbs(ctx, state);
    this.particles.draw(ctx);
    ctx.restore();
  }

  drawSlicks(ctx, state) {
    for (const slick of state.items.slicks) {
      ctx.save();
      ctx.translate(slick.x, slick.y);
      const fade = clamp(1 - Math.max(0, slick.age - 22) / 4, 0, 1);
      ctx.globalAlpha = 0.82 * fade;
      ctx.fillStyle = '#191c26';
      ctx.beginPath();
      ctx.ellipse(0, 0, 25, 19, slick.x % 1.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.5 * fade;
      const sheen = ctx.createLinearGradient(-20, -14, 20, 14);
      sheen.addColorStop(0, '#7a5cff');
      sheen.addColorStop(0.5, '#37e0d4');
      sheen.addColorStop(1, '#ff5d73');
      ctx.fillStyle = sheen;
      ctx.beginPath();
      ctx.ellipse(-3, -3, 15, 9, 0.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  drawItemBoxes(ctx, state) {
    for (const box of state.items.boxes) {
      if (!box.active) continue;
      const bobY = Math.sin(box.bob) * 4;
      ctx.save();
      ctx.translate(box.x, box.y + bobY);
      ctx.rotate(state.time * 1.6 + box.bob);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      roundedRect(ctx, -15, -11, 34, 34, 7);
      ctx.fill();
      const grad = ctx.createLinearGradient(-17, -17, 17, 17);
      grad.addColorStop(0, '#8be9ff');
      grad.addColorStop(0.55, '#3fa7ff');
      grad.addColorStop(1, '#b678ff');
      ctx.fillStyle = grad;
      roundedRect(ctx, -17, -17, 34, 34, 7);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.rotate(-state.time * 1.6 - box.bob);
      ctx.fillStyle = '#fff';
      ctx.font = '900 24px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', 0, 1);
      ctx.restore();
    }
  }

  drawOrbs(ctx, state) {
    for (const orb of state.items.orbs) {
      ctx.save();
      ctx.translate(orb.x, orb.y);
      const pulse = 1 + Math.sin(state.time * 16) * 0.14;
      const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 30 * pulse);
      glow.addColorStop(0, 'rgba(255,255,255,0.95)');
      glow.addColorStop(0.35, 'rgba(255,93,115,0.85)');
      glow.addColorStop(1, 'rgba(255,93,115,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, 30 * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#c81f3d';
      ctx.beginPath();
      ctx.arc(0, 0, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(-3.5, -3.5, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  drawKart(ctx, kart, time) {
    const { color, trim, suit } = kart.racer;
    ctx.save();
    ctx.translate(kart.x, kart.y);

    // Nova aura.
    if (kart.novaTimer > 0) {
      const pulse = 1 + Math.sin(time * 10 + kart.id) * 0.12;
      const glow = ctx.createRadialGradient(0, 0, 6, 0, 0, 52 * pulse);
      glow.addColorStop(0, 'rgba(255,240,150,0.75)');
      glow.addColorStop(1, 'rgba(255,200,40,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, 52 * pulse, 0, Math.PI * 2);
      ctx.fill();
    }

    // Shadow.
    ctx.fillStyle = 'rgba(0,0,0,0.30)';
    ctx.beginPath();
    ctx.ellipse(4, 7, 30, 21, kart.angle, 0, Math.PI * 2);
    ctx.fill();

    ctx.rotate(kart.angle);
    // Boost flames.
    if (kart.boosting && kart.forwardSpeed > 60) {
      const flick = 0.75 + Math.random() * 0.55;
      for (const side of [-9, 9]) {
        const flame = ctx.createLinearGradient(-24, side, -24 - 52 * flick, side);
        flame.addColorStop(0, 'rgba(255,255,230,0.95)');
        flame.addColorStop(0.35, kart.novaTimer > 0 ? 'rgba(255,220,70,0.9)' : 'rgba(90,180,255,0.9)');
        flame.addColorStop(1, 'rgba(255,110,40,0)');
        ctx.fillStyle = flame;
        ctx.beginPath();
        ctx.moveTo(-23, side - 5);
        ctx.lineTo(-24 - 54 * flick, side);
        ctx.lineTo(-23, side + 5);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Wheels (front pair steers).
    const wheel = (x, y, steer) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(steer * 0.42);
      ctx.fillStyle = '#14161a';
      roundedRect(ctx, -9, -5.5, 18, 11, 4);
      ctx.fill();
      ctx.fillStyle = '#3a3f47';
      roundedRect(ctx, -6, -3, 12, 6, 3);
      ctx.fill();
      ctx.fillStyle = '#c8ccd4';
      ctx.beginPath();
      ctx.arc(0, 0, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };
    wheel(17, -17, kart.steerVisual);
    wheel(17, 17, kart.steerVisual);
    wheel(-16, -18, 0);
    wheel(-16, 18, 0);

    // Body: nose cone, side pods, seat surround, rear wing.
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(31, 0);
    ctx.quadraticCurveTo(28, -11, 12, -13);
    ctx.lineTo(-8, -15);
    ctx.quadraticCurveTo(-24, -15, -25, -7);
    ctx.lineTo(-25, 7);
    ctx.quadraticCurveTo(-24, 15, -8, 15);
    ctx.lineTo(12, 13);
    ctx.quadraticCurveTo(28, 11, 31, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // Racing stripe + nose tip.
    ctx.fillStyle = trim;
    ctx.beginPath();
    ctx.moveTo(31, 0);
    ctx.quadraticCurveTo(24, -5.5, 8, -5.5);
    ctx.lineTo(8, 5.5);
    ctx.quadraticCurveTo(24, 5.5, 31, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(-22, -3.4, 30, 6.8);
    // Side pods.
    ctx.fillStyle = color;
    roundedRect(ctx, -14, -19, 24, 8, 4);
    ctx.fill();
    roundedRect(ctx, -14, 11, 24, 8, 4);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    roundedRect(ctx, -14, -19, 24, 3.4, 2);
    ctx.fill();
    roundedRect(ctx, -14, 15.6, 24, 3.4, 2);
    ctx.fill();
    // Rear wing.
    ctx.fillStyle = trim;
    roundedRect(ctx, -31, -19, 8, 38, 3);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(-31, -19, 2.6, 38);
    // Exhausts.
    ctx.fillStyle = '#6b7280';
    ctx.fillRect(-27, -11.5, 5, 5);
    ctx.fillRect(-27, 6.5, 5, 5);
    // Seat + driver.
    ctx.fillStyle = '#20242c';
    roundedRect(ctx, -15, -10.5, 21, 21, 7);
    ctx.fill();
    ctx.fillStyle = suit;
    ctx.beginPath();
    ctx.ellipse(-3, 0, 10.5, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    // Arms to the wheel.
    ctx.strokeStyle = suit;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(11, -6 + kart.steerVisual * 2);
    ctx.moveTo(0, 7);
    ctx.lineTo(11, 6 + kart.steerVisual * 2);
    ctx.stroke();
    // Steering wheel.
    ctx.strokeStyle = '#14161a';
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.arc(12.5, kart.steerVisual * 1.6, 5.6, 0, Math.PI * 2);
    ctx.stroke();
    // Helmet with visor and stripe.
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(-4, 0, 8.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = trim;
    ctx.fillRect(-12.4, -2.1, 16.8, 4.2);
    ctx.fillStyle = '#101820';
    ctx.beginPath();
    ctx.ellipse(2.6, 0, 4.4, 6.2, 0, -Math.PI / 2, Math.PI / 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath();
    ctx.ellipse(3.4, -2.6, 2.2, 1.3, 0.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Name tag + position for rivals near the player view.
    if (!kart.isPlayer) {
      ctx.save();
      ctx.translate(kart.x, kart.y - 40);
      ctx.rotate(Math.PI / 2 + this.camAngle);
      ctx.font = '700 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      const label = `${kart.position} ${kart.racer.name}`;
      const w = ctx.measureText(label).width + 14;
      ctx.fillStyle = 'rgba(10,14,22,0.55)';
      roundedRect(ctx, -w / 2, -11, w, 20, 10);
      ctx.fill();
      ctx.fillStyle = kart.racer.color;
      ctx.beginPath();
      ctx.arc(-w / 2 + 11, -1, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(label, 6, 3.5);
      ctx.restore();
    } else {
      // Player marker chevron.
      ctx.save();
      ctx.translate(kart.x, kart.y - 46 + Math.sin(time * 5) * 3);
      ctx.rotate(Math.PI / 2 + this.camAngle);
      ctx.fillStyle = '#ffcf3f';
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, 9);
      ctx.lineTo(-9, -5);
      ctx.lineTo(9, -5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  // ---- HUD ---------------------------------------------------------------
  panel(x, y, w, h, alpha = 0.55) {
    const ctx = this.ctx;
    ctx.fillStyle = `rgba(9,13,21,${alpha})`;
    roundedRect(ctx, x, y, w, h, 14);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  drawHud(state) {
    const ctx = this.ctx;
    const player = state.player;
    ctx.textBaseline = 'alphabetic';

    // Position + lap, top-left.
    this.panel(18, 16, 196, 104);
    ctx.fillStyle = '#fff';
    ctx.font = '900 56px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(ordinal(player.position), 34, 74);
    ctx.font = '700 19px system-ui, sans-serif';
    ctx.fillStyle = '#ffd95e';
    ctx.fillText(`LAP ${Math.min(player.lap, state.totalLaps)}/${state.totalLaps}`, 36, 104);
    ctx.font = '600 15px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillText(`of ${state.karts.length}`, 118, 104);

    // Times, top-centre.
    this.panel(VIEW_W / 2 - 150, 16, 300, 76);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.font = '800 30px ui-monospace, monospace';
    ctx.fillText(formatTime(state.raceTime), VIEW_W / 2, 52);
    ctx.font = '600 14.5px ui-monospace, monospace';
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    const lastLap = player.lapTimes[player.lapTimes.length - 1];
    ctx.fillText(
      `LAST ${formatTime(lastLap)}   BEST ${formatTime(player.bestLap === Infinity ? null : player.bestLap)}`,
      VIEW_W / 2, 78,
    );

    // Item slot, top-right.
    this.panel(VIEW_W - 150, 16, 132, 104);
    ctx.textAlign = 'center';
    ctx.font = '700 13px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText('ITEM  [E]', VIEW_W - 84, 38);
    const held = player.roulette > 0 ? state.items.rouletteFace : player.item;
    if (held) {
      const info = ITEM_INFO[held];
      ctx.save();
      ctx.translate(VIEW_W - 84, 74);
      if (player.roulette > 0) ctx.rotate(Math.sin(state.time * 30) * 0.16);
      ctx.fillStyle = info.color;
      roundedRect(ctx, -27, -27, 54, 54, 13);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.fillStyle = held === 'slick' ? '#cfd6e4' : '#1b2130';
      ctx.font = '900 32px system-ui, sans-serif';
      ctx.fillText(info.glyph, 0, 12);
      ctx.restore();
      ctx.font = '700 13.5px system-ui, sans-serif';
      ctx.fillStyle = '#fff';
      ctx.fillText(player.roulette > 0 ? '···' : info.label, VIEW_W - 84, 114);
    } else {
      ctx.strokeStyle = 'rgba(255,255,255,0.3)';
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 2;
      roundedRect(ctx, VIEW_W - 111, 47, 54, 54, 13);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '600 13px system-ui, sans-serif';
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fillText('grab a ?', VIEW_W - 84, 114);
    }

    // Standings tower, right side.
    const towerX = VIEW_W - 176, towerY = 140;
    this.panel(towerX, towerY, 158, 34 + state.karts.length * 27, 0.45);
    ctx.font = '800 13px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.fillText('STANDINGS', towerX + 14, towerY + 22);
    const order = [...state.karts].sort((a, b) => a.position - b.position);
    order.forEach((kart, i) => {
      const y = towerY + 46 + i * 27;
      if (kart.isPlayer) {
        ctx.fillStyle = 'rgba(255,207,63,0.22)';
        roundedRect(ctx, towerX + 6, y - 16, 146, 23, 7);
        ctx.fill();
      }
      ctx.fillStyle = kart.racer.color;
      ctx.beginPath();
      ctx.arc(towerX + 20, y - 4.5, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = kart.isPlayer ? '800 15px system-ui, sans-serif' : '600 15px system-ui, sans-serif';
      ctx.fillStyle = '#fff';
      ctx.fillText(`${kart.position}. ${kart.racer.name}`, towerX + 34, y);
      if (kart.finished) {
        ctx.font = '700 12px system-ui, sans-serif';
        ctx.fillStyle = '#8be9a8';
        ctx.textAlign = 'right';
        ctx.fillText('FIN', towerX + 146, y);
        ctx.textAlign = 'left';
      }
    });

    this.drawMinimap(state);
    this.drawSpeedo(state);

    // Drift charge meter under the kart's screen position.
    if (player.drifting || player.driftCharge > 0) {
      const frac = clamp(player.driftCharge / 0.75, 0, 1);
      const w = 170;
      const x = VIEW_W / 2 - w / 2, y = VIEW_H * 0.56 + 74;
      this.panel(x - 8, y - 22, w + 16, 40, 0.45);
      ctx.fillStyle = 'rgba(255,255,255,0.2)';
      roundedRect(ctx, x, y, w, 10, 5);
      ctx.fill();
      ctx.fillStyle = frac >= 1 ? '#ff9d2e' : '#37c8ff';
      roundedRect(ctx, x, y, w * frac, 10, 5);
      ctx.fill();
      ctx.font = '800 12.5px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fff';
      ctx.fillText(frac >= 1 ? 'BOOST READY — RELEASE!' : 'DRIFTING…', VIEW_W / 2, y - 6);
    }

    if (player.wrongWay && state.phase === 'race') {
      const blink = Math.sin(state.time * 7) > -0.2;
      if (blink) {
        ctx.font = '900 40px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ff4757';
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.lineWidth = 6;
        ctx.strokeText('⚠ WRONG WAY ⚠', VIEW_W / 2, 168);
        ctx.fillText('⚠ WRONG WAY ⚠', VIEW_W / 2, 168);
      }
    }
    if (player.offTrack && state.phase === 'race' && player.speed > 90) {
      ctx.font = '800 17px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillText('OFF TRACK — grass is slow!', VIEW_W / 2, VIEW_H - 118);
    }
  }

  drawMinimap(state) {
    const ctx = this.ctx;
    const w = 208, h = 208, x = 18, y = VIEW_H - h - 18;
    this.panel(x, y, w, h, 0.5);
    const b = this.track.bounds;
    const scale = Math.min((w - 26) / b.w, (h - 26) / b.h);
    const ox = x + w / 2 - (b.minX + b.w / 2) * scale;
    const oy = y + h / 2 - (b.minY + b.h / 2) * scale;
    ctx.beginPath();
    this.track.frames.forEach((f, i) => {
      const px = ox + f.x * scale, py = oy + f.y * scale;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 9;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.strokeStyle = '#e8ecf4';
    ctx.lineWidth = 3.4;
    ctx.stroke();
    // Start tick.
    const sf = this.track.frameAt(0);
    ctx.strokeStyle = '#ffcf3f';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(ox + (sf.x - sf.nx * 90) * scale, oy + (sf.y - sf.ny * 90) * scale);
    ctx.lineTo(ox + (sf.x + sf.nx * 90) * scale, oy + (sf.y + sf.ny * 90) * scale);
    ctx.stroke();
    for (const kart of state.karts) {
      const px = ox + kart.x * scale, py = oy + kart.y * scale;
      ctx.fillStyle = kart.racer.color;
      ctx.strokeStyle = kart.isPlayer ? '#fff' : 'rgba(0,0,0,0.5)';
      ctx.lineWidth = kart.isPlayer ? 2.6 : 1.2;
      ctx.beginPath();
      ctx.arc(px, py, kart.isPlayer ? 6.4 : 4.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  drawSpeedo(state) {
    const ctx = this.ctx;
    const player = state.player;
    const cx = VIEW_W - 118, cy = VIEW_H - 104, r = 76;
    this.panel(cx - 92, cy - 92, 184, 184, 0.42);
    const kmh = Math.round(Math.abs(player.forwardSpeed) * 0.42);
    const frac = clamp(Math.abs(player.forwardSpeed) / 560, 0, 1);
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 13;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 12, Math.PI * 0.78, Math.PI * 2.22);
    ctx.stroke();
    const grad = ctx.createLinearGradient(cx - r, cy, cx + r, cy);
    grad.addColorStop(0, '#37c8ff');
    grad.addColorStop(0.65, '#ffd95e');
    grad.addColorStop(1, '#ff4757');
    ctx.strokeStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 12, Math.PI * 0.78, Math.PI * (0.78 + 1.44 * frac));
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.font = '900 46px system-ui, sans-serif';
    ctx.fillText(String(kmh), cx, cy + 16);
    ctx.font = '700 14px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText(player.boosting ? 'BOOST!' : 'km/h', cx, cy + 40);
    if (player.novaTimer > 0) {
      ctx.fillStyle = '#ffe45e';
      ctx.font = '800 14px system-ui, sans-serif';
      ctx.fillText(`★ NOVA ${player.novaTimer.toFixed(1)}s`, cx, cy - 34);
    }
  }

  // Centre-screen announcements (countdown, final lap, finish...).
  drawBanner(text, sub, frac = 1) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(VIEW_W / 2, VIEW_H * 0.34);
    const scale = 0.7 + 0.3 * clamp(frac * 3, 0, 1);
    ctx.scale(scale, scale);
    ctx.globalAlpha = clamp(frac * 2.2, 0, 1);
    ctx.textAlign = 'center';
    ctx.font = '900 92px system-ui, sans-serif';
    ctx.lineWidth = 14;
    ctx.strokeStyle = 'rgba(10,14,22,0.75)';
    ctx.strokeText(text, 0, 0);
    const grad = ctx.createLinearGradient(0, -70, 0, 10);
    grad.addColorStop(0, '#fff3b0');
    grad.addColorStop(0.55, '#ffcf3f');
    grad.addColorStop(1, '#ff8a3d');
    ctx.fillStyle = grad;
    ctx.fillText(text, 0, 0);
    if (sub) {
      ctx.font = '800 26px system-ui, sans-serif';
      ctx.lineWidth = 7;
      ctx.strokeText(sub, 0, 46);
      ctx.fillStyle = '#fff';
      ctx.fillText(sub, 0, 46);
    }
    ctx.restore();
  }

  // ---- screens ------------------------------------------------------------
  drawTitle(state, menu) {
    const ctx = this.ctx;
    const grad = ctx.createLinearGradient(0, 0, 0, VIEW_H);
    grad.addColorStop(0, 'rgba(8,16,34,0.62)');
    grad.addColorStop(0.55, 'rgba(8,16,34,0.28)');
    grad.addColorStop(1, 'rgba(8,16,34,0.66)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);

    ctx.textAlign = 'center';
    ctx.save();
    ctx.translate(VIEW_W / 2, 128);
    ctx.rotate(-0.022);
    ctx.font = '900 96px system-ui, sans-serif';
    ctx.lineWidth = 16;
    ctx.strokeStyle = 'rgba(10,14,22,0.8)';
    ctx.strokeText('TURBO TUMBLE', 0, 0);
    const titleGrad = ctx.createLinearGradient(0, -80, 0, 8);
    titleGrad.addColorStop(0, '#fff3b0');
    titleGrad.addColorStop(0.5, '#ffcf3f');
    titleGrad.addColorStop(1, '#ff7a2e');
    ctx.fillStyle = titleGrad;
    ctx.fillText('TURBO TUMBLE', 0, 0);
    ctx.font = '900 54px system-ui, sans-serif';
    ctx.lineWidth = 11;
    ctx.strokeText('G R A N D   P R I X', 0, 62);
    ctx.fillStyle = '#8be9ff';
    ctx.fillText('G R A N D   P R I X', 0, 62);
    ctx.restore();
    ctx.font = '700 20px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillText('8 karts · 3 laps · items, drifts and one very smug trophy', VIEW_W / 2, 238);

    // Menu card.
    const cardW = 560, cardX = VIEW_W / 2 - cardW / 2, cardY = 272;
    this.panel(cardX, cardY, cardW, 300, 0.72);
    const rows = [
      { label: 'START RACE', value: 'Enter ↵' },
      { label: 'Difficulty', value: `◀ ${menu.difficultyLabel} ▶` },
      { label: 'Kart paint', value: `◀ ${menu.paintName} ▶` },
    ];
    rows.forEach((row, i) => {
      const y = cardY + 62 + i * 62;
      const selected = menu.index === i;
      if (selected) {
        ctx.fillStyle = 'rgba(255,207,63,0.2)';
        roundedRect(ctx, cardX + 18, y - 34, cardW - 36, 50, 12);
        ctx.fill();
        ctx.strokeStyle = '#ffcf3f';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.textAlign = 'left';
      ctx.font = selected ? '900 27px system-ui, sans-serif' : '700 25px system-ui, sans-serif';
      ctx.fillStyle = selected ? '#ffdf6b' : '#fff';
      ctx.fillText(row.label, cardX + 42, y);
      ctx.textAlign = 'right';
      ctx.fillText(row.value, cardX + cardW - 42, y);
      if (i === 2) {
        ctx.fillStyle = menu.paintColor;
        ctx.strokeStyle = 'rgba(255,255,255,0.8)';
        ctx.lineWidth = 2;
        roundedRect(ctx, cardX + cardW - 196, y - 24, 34, 30, 8);
        ctx.fill();
        ctx.stroke();
      }
    });
    ctx.textAlign = 'center';
    ctx.font = '600 16.5px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.fillText('↑↓ choose · ←→ change · or click a row', VIEW_W / 2, cardY + 262);
    ctx.fillText('WASD / arrows drive · Shift drift · E item · P pause · M mute', VIEW_W / 2, cardY + 288);

    ctx.font = '700 17px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText('Hold a drift through a corner, release for a mini-boost. Grab ? boxes for items.', VIEW_W / 2, VIEW_H - 34);
    void state;
  }

  drawResults(state) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(8,12,22,0.58)';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    const order = [...state.karts].sort((a, b) => a.position - b.position);
    const player = state.player;
    ctx.textAlign = 'center';
    ctx.font = '900 64px system-ui, sans-serif';
    ctx.lineWidth = 11;
    ctx.strokeStyle = 'rgba(10,14,22,0.8)';
    const headline = player.position === 1 ? '🏆 VICTORY!'
      : player.position <= 3 ? `PODIUM — ${ordinal(player.position)}!`
      : `FINISHED ${ordinal(player.position)}`;
    ctx.strokeText(headline, VIEW_W / 2, 104);
    const grad = ctx.createLinearGradient(0, 44, 0, 108);
    grad.addColorStop(0, '#fff3b0');
    grad.addColorStop(1, '#ff8a3d');
    ctx.fillStyle = grad;
    ctx.fillText(headline, VIEW_W / 2, 104);
    ctx.font = '700 20px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fillText(
      `Your time ${formatTime(player.finishTime)} · best lap ${formatTime(player.bestLap === Infinity ? null : player.bestLap)}`,
      VIEW_W / 2, 140,
    );

    const cardW = 640, cardX = VIEW_W / 2 - cardW / 2, cardY = 166;
    this.panel(cardX, cardY, cardW, 66 + order.length * 44, 0.78);
    ctx.font = '800 15px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.textAlign = 'left';
    ctx.fillText('POS', cardX + 30, cardY + 36);
    ctx.fillText('DRIVER', cardX + 110, cardY + 36);
    ctx.textAlign = 'right';
    ctx.fillText('BEST LAP', cardX + cardW - 196, cardY + 36);
    ctx.fillText('TOTAL', cardX + cardW - 34, cardY + 36);
    order.forEach((kart, i) => {
      const y = cardY + 78 + i * 44;
      if (kart.isPlayer) {
        ctx.fillStyle = 'rgba(255,207,63,0.2)';
        roundedRect(ctx, cardX + 14, y - 29, cardW - 28, 40, 10);
        ctx.fill();
      }
      ctx.textAlign = 'left';
      ctx.font = '900 24px system-ui, sans-serif';
      ctx.fillStyle = i === 0 ? '#ffcf3f' : i === 1 ? '#d7dde8' : i === 2 ? '#e0a06a' : '#fff';
      ctx.fillText(ordinal(kart.position), cardX + 30, y);
      ctx.fillStyle = kart.racer.color;
      ctx.beginPath();
      ctx.arc(cardX + 122, y - 8, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = kart.isPlayer ? '900 22px system-ui, sans-serif' : '700 22px system-ui, sans-serif';
      ctx.fillStyle = '#fff';
      ctx.fillText(kart.racer.name + (kart.isPlayer ? '  (you)' : ''), cardX + 144, y);
      ctx.textAlign = 'right';
      ctx.font = '600 19px ui-monospace, monospace';
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillText(formatTime(kart.bestLap === Infinity ? null : kart.bestLap), cardX + cardW - 196, y);
      ctx.fillText(kart.finishTime != null ? formatTime(kart.finishTime) : 'DNF', cardX + cardW - 34, y);
    });

    ctx.textAlign = 'center';
    ctx.font = '800 22px system-ui, sans-serif';
    ctx.fillStyle = '#ffdf6b';
    ctx.fillText('Press R or click to race again · T for title', VIEW_W / 2, VIEW_H - 40);
  }

  drawPause() {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(8,12,22,0.55)';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.textAlign = 'center';
    ctx.font = '900 62px system-ui, sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText('PAUSED', VIEW_W / 2, VIEW_H / 2 - 60);
    ctx.font = '700 21px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    const lines = [
      'WASD / arrow keys — drive        Shift / Space — drift (release = mini-boost)',
      'E / Ctrl / click — use item        P / Esc — resume',
      'R — restart race        M — mute        T — title screen',
      '',
      'Drift long corners to charge boost. ? boxes refill items.',
      'Grass is slow, oil is slippery, seeker orbs can be out-cornered.',
    ];
    lines.forEach((line, i) => ctx.fillText(line, VIEW_W / 2, VIEW_H / 2 + 4 + i * 34));
  }

  drawCountdownLights(step) {
    // step: 0,1,2 reds lit; 3 = green flash.
    const ctx = this.ctx;
    const cx = VIEW_W / 2, cy = 196;
    this.panel(cx - 118, cy - 40, 236, 80, 0.7);
    for (let i = 0; i < 3; i++) {
      const x = cx - 66 + i * 66;
      const lit = step >= 3 || i < step;
      ctx.fillStyle = step >= 3 ? '#3ddc68' : lit ? '#ff4757' : 'rgba(255,255,255,0.16)';
      ctx.beginPath();
      ctx.arc(x, cy, 25, 0, Math.PI * 2);
      ctx.fill();
      if (lit) {
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        ctx.beginPath();
        ctx.arc(x - 8, cy - 9, 8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}
