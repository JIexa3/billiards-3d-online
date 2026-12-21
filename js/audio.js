(function () {
  'use strict';
  window.Pool3D = window.Pool3D || {};

  class BilliardAudio {
    constructor() {
      this.ctx = null;
      this.enabled = true;
      this.master = null;
      this.noiseBuf = null;
      this.lastBallHitTime = 0;
    }

    init() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
        return;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.7;
      this.master.connect(this.ctx.destination);

      const sr = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, sr, sr);
      const data = buf.getChannelData(0);
      for (let i = 0; i < sr; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
    }

    toggle() {
      this.enabled = !this.enabled;
      if (this.master && this.ctx) {
        this.master.gain.setValueAtTime(this.enabled ? 0.7 : 0, this.ctx.currentTime);
      }
      return this.enabled;
    }

    // Crisp phenolic resin ball-to-ball clack
    playBallCollide(speed = 2.0) {
      if (!this.enabled) return;
      this.init();
      if (!this.ctx) return;

      const now = this.ctx.currentTime;
      // Throttle ultra-dense simultaneous break clicks slightly to prevent clipping
      if (now - this.lastBallHitTime < 0.008 && speed < 3.5) return;
      this.lastBallHitTime = now;

      const vol = Math.min(1, Math.max(0.05, speed / 6.2));
      const pitchJitter = 0.94 + Math.random() * 0.12;

      // Primary phenolic ring (~2150 Hz + ~3400 Hz overtone)
      const freqs = [2150 * pitchJitter, 3480 * pitchJitter, 980 * pitchJitter];
      const weights = [0.55, 0.30, 0.35];
      const decays = [0.032, 0.020, 0.042];

      freqs.forEach((f, idx) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = idx === 2 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(f, now);
        osc.frequency.exponentialRampToValueAtTime(f * 0.74, now + decays[idx]);

        gain.gain.setValueAtTime(vol * weights[idx], now);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + decays[idx]);

        osc.connect(gain);
        gain.connect(this.master);
        osc.start(now);
        osc.stop(now + decays[idx] + 0.005);
      });

      // Sharp transient click burst
      if (this.noiseBuf && vol > 0.18) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 3200;
        bp.Q.value = 2.6;

        const g = this.ctx.createGain();
        g.gain.setValueAtTime(vol * 0.42, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.014);

        src.connect(bp);
        bp.connect(g);
        g.connect(this.master);
        src.start(now, Math.random() * 0.5, 0.02);
      }
    }

    // Leather cue tip striking cue ball
    playCueStrike(power = 0.6) {
      if (!this.enabled) return;
      this.init();
      if (!this.ctx) return;

      const t = this.ctx.currentTime;
      const vol = Math.min(1, Math.max(0.18, power));

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(420 + vol * 280, t);
      osc.frequency.exponentialRampToValueAtTime(115, t + 0.055);

      gain.gain.setValueAtTime(0.58 * vol, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);

      osc.connect(gain);
      gain.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.065);

      if (this.noiseBuf) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const filt = this.ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.value = 1650;
        filt.Q.value = 1.8;

        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.36 * vol, t);
        ng.gain.exponentialRampToValueAtTime(0.001, t + 0.035);

        src.connect(filt);
        filt.connect(ng);
        ng.connect(this.master);
        src.start(t, Math.random() * 0.4, 0.045);
      }
    }

    // Rubber cushion rail thump
    playRailBounce(speed = 1.5) {
      if (!this.enabled) return;
      this.init();
      if (!this.ctx) return;

      const t = this.ctx.currentTime;
      const vol = Math.min(0.85, Math.max(0.06, speed / 5.5));

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(155 + vol * 55, t);
      osc.frequency.exponentialRampToValueAtTime(62, t + 0.075);

      gain.gain.setValueAtTime(vol * 0.48, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);

      osc.connect(gain);
      gain.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.085);
    }

    // Satisfying leather pocket drop clunk
    playPocketDrop() {
      if (!this.enabled) return;
      this.init();
      if (!this.ctx) return;

      const t = this.ctx.currentTime;
      [0, 0.065].forEach((offset, idx) => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(idx === 0 ? 220 : 165, t + offset);
        osc.frequency.exponentialRampToValueAtTime(75, t + offset + 0.09);
        g.gain.setValueAtTime(idx === 0 ? 0.42 : 0.28, t + offset);
        g.gain.exponentialRampToValueAtTime(0.001, t + offset + 0.095);
        osc.connect(g);
        g.connect(this.master);
        osc.start(t + offset);
        osc.stop(t + offset + 0.1);
      });
    }

    playFoul() {
      if (!this.enabled) return;
      this.init();
      if (!this.ctx) return;

      const t = this.ctx.currentTime;
      [280, 220].forEach((f, idx) => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sawtooth';
        const st = t + idx * 0.12;
        osc.frequency.setValueAtTime(f, st);
        g.gain.setValueAtTime(0.16, st);
        g.gain.exponentialRampToValueAtTime(0.001, st + 0.13);
        osc.connect(g);
        g.connect(this.master);
        osc.start(st);
        osc.stop(st + 0.14);
      });
    }

    playWin(playerWon = true) {
      if (!this.enabled) return;
      this.init();
      if (!this.ctx) return;

      const t = this.ctx.currentTime;
      const notes = playerWon ? [523.25, 659.25, 783.99, 1046.5] : [392, 349.23, 311.13];
      notes.forEach((f, idx) => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        const st = t + idx * 0.09;
        osc.frequency.setValueAtTime(f, st);
        g.gain.setValueAtTime(0.24, st);
        g.gain.exponentialRampToValueAtTime(0.001, st + 0.45);
        osc.connect(g);
        g.connect(this.master);
        osc.start(st);
        osc.stop(st + 0.48);
      });
    }
  }

  window.Pool3D.sound = new BilliardAudio();
})();
