// All sound is synthesised with WebAudio — no audio files, nothing to
// download. Engine hum tracks the player kart, effects are short blips
// and noise bursts, and the jingles are tiny note sequences.

export class SoundBank {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engineOsc = null;
    this.engineGain = null;
    this.engineFilter = null;
  }

  // Browsers require a user gesture before audio; call on first input.
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.55;
    this.master.connect(this.ctx.destination);
    this.startEngine();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.55;
    return this.muted;
  }

  startEngine() {
    const ctx = this.ctx;
    this.engineOsc = ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 55;
    const sub = ctx.createOscillator();
    sub.type = 'square';
    sub.frequency.value = 28;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 420;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.5;
    this.engineOsc.connect(this.engineFilter);
    sub.connect(subGain).connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain).connect(this.master);
    this.engineOsc.start();
    sub.start();
    this.engineSub = sub;
  }

  // speedFrac 0..1 of top speed, throttle 0/1, active = race running.
  updateEngine(speedFrac, throttle, active) {
    if (!this.ctx || !this.engineOsc) return;
    const t = this.ctx.currentTime;
    const rpm = 52 + speedFrac * 165 + throttle * 14;
    this.engineOsc.frequency.setTargetAtTime(rpm, t, 0.06);
    this.engineSub.frequency.setTargetAtTime(rpm * 0.5, t, 0.06);
    this.engineFilter.frequency.setTargetAtTime(360 + speedFrac * 1500, t, 0.08);
    this.engineGain.gain.setTargetAtTime(active ? 0.055 + throttle * 0.03 : 0, t, 0.12);
  }

  tone(freq, dur, { type = 'sine', vol = 0.2, slideTo = null, delay = 0 } = {}) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  noise(dur, { vol = 0.25, freq = 900, q = 0.8, delay = 0 } = {}) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t0);
  }

  countBeep(final) {
    this.tone(final ? 880 : 440, final ? 0.5 : 0.18, { type: 'square', vol: 0.16 });
  }

  pickup() {
    this.tone(660, 0.09, { type: 'triangle', vol: 0.22 });
    this.tone(990, 0.14, { type: 'triangle', vol: 0.22, delay: 0.07 });
  }

  rouletteTick() {
    this.tone(1200, 0.03, { type: 'square', vol: 0.05 });
  }

  boost() {
    this.noise(0.55, { vol: 0.3, freq: 1400, q: 0.5 });
    this.tone(220, 0.5, { type: 'sawtooth', vol: 0.1, slideTo: 660 });
  }

  driftCharge(level) {
    this.tone(500 + level * 260, 0.16, { type: 'triangle', vol: 0.14, slideTo: 900 + level * 300 });
  }

  spinOut() {
    this.tone(700, 0.7, { type: 'sawtooth', vol: 0.14, slideTo: 110 });
    this.noise(0.4, { vol: 0.2, freq: 500 });
  }

  bump() {
    this.noise(0.12, { vol: 0.28, freq: 240, q: 1.4 });
    this.tone(90, 0.14, { type: 'sine', vol: 0.3, slideTo: 50 });
  }

  launch() {
    this.tone(300, 0.35, { type: 'square', vol: 0.12, slideTo: 900 });
  }

  dropSlick() {
    this.tone(320, 0.22, { type: 'sine', vol: 0.18, slideTo: 140 });
  }

  nova() {
    for (let i = 0; i < 5; i++) {
      this.tone(523 * Math.pow(1.335, i), 0.22, { type: 'triangle', vol: 0.16, delay: i * 0.07 });
    }
  }

  lapChime(finalLap) {
    this.tone(finalLap ? 784 : 587, 0.16, { type: 'triangle', vol: 0.2 });
    this.tone(finalLap ? 1046 : 880, 0.3, { type: 'triangle', vol: 0.2, delay: 0.12 });
  }

  fanfare(win) {
    const notes = win ? [523, 659, 784, 1046, 784, 1046] : [392, 440, 523, 659];
    notes.forEach((f, i) => {
      this.tone(f, 0.34, { type: 'triangle', vol: 0.22, delay: i * 0.16 });
      this.tone(f / 2, 0.34, { type: 'sine', vol: 0.12, delay: i * 0.16 });
    });
  }

  uiMove() { this.tone(700, 0.05, { type: 'square', vol: 0.06 }); }
  uiPick() { this.tone(980, 0.1, { type: 'square', vol: 0.09 }); }
}
