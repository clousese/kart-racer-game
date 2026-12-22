// Keyboard + mouse input. Held keys are polled by the simulation; one-shot
// actions (item, pause, confirm...) are queued as events the game drains
// once per frame, so a tap between frames is never lost.

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.held = new Set();
    this.events = [];
    this.mouse = { x: 0, y: 0, down: false, clicked: false };
    this.touch = { steer: 0, gas: false, brake: false, drift: false };

    window.addEventListener('keydown', (e) => {
      const code = e.code;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
        e.preventDefault();
      }
      if (!e.repeat) {
        this.held.add(code);
        this.events.push({ type: 'key', code });
      }
    });
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    window.addEventListener('blur', () => {
      this.held.clear();
      this.mouse.down = false;
    });

    canvas.addEventListener('mousemove', (e) => {
      const rect = canvas.getBoundingClientRect();
      this.mouse.x = ((e.clientX - rect.left) / rect.width) * canvas.width;
      this.mouse.y = ((e.clientY - rect.top) / rect.height) * canvas.height;
    });
    canvas.addEventListener('mousedown', (e) => {
      this.mouse.down = true;
      this.mouse.clicked = true;
      this.events.push({ type: 'click', x: this.mouse.x, y: this.mouse.y, button: e.button });
    });
    window.addEventListener('mouseup', () => { this.mouse.down = false; });

    // Basic touch zones: left/right thirds steer, bottom-right is gas,
    // bottom-left is brake, two fingers drift. Enough to finish a race.
    const updateTouch = (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      this.touch = { steer: 0, gas: false, brake: false, drift: e.touches.length >= 2 };
      for (const t of e.touches) {
        const fx = (t.clientX - rect.left) / rect.width;
        const fy = (t.clientY - rect.top) / rect.height;
        if (fy < 0.55) this.touch.steer += fx < 0.5 ? -1 : 1;
        else if (fx > 0.5) this.touch.gas = true;
        else this.touch.brake = true;
      }
      this.touch.steer = Math.max(-1, Math.min(1, this.touch.steer));
    };
    canvas.addEventListener('touchstart', updateTouch, { passive: false });
    canvas.addEventListener('touchmove', updateTouch, { passive: false });
    canvas.addEventListener('touchend', updateTouch, { passive: false });
  }

  down(...codes) {
    return codes.some((c) => this.held.has(c));
  }

  // Driving controls for the player kart, normalised to -1..1 / booleans.
  drive() {
    let steer = 0;
    if (this.down('ArrowLeft', 'KeyA')) steer -= 1;
    if (this.down('ArrowRight', 'KeyD')) steer += 1;
    steer += this.touch.steer;
    return {
      steer: Math.max(-1, Math.min(1, steer)),
      throttle: this.down('ArrowUp', 'KeyW') || this.touch.gas ? 1 : 0,
      brake: this.down('ArrowDown', 'KeyS') || this.touch.brake ? 1 : 0,
      drift: this.down('ShiftLeft', 'ShiftRight', 'Space') || this.touch.drift,
    };
  }

  drainEvents() {
    const out = this.events;
    this.events = [];
    this.mouse.clicked = false;
    return out;
  }

  pressed(code) {
    return this.events.some((e) => e.type === 'key' && e.code === code);
  }
}
