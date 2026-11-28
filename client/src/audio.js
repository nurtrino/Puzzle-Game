// Heliograph — sound. Everything is synthesised with WebAudio, so there are no
// audio files to ship. To use recorded sounds instead, replace play() with
// sample playback keyed on the same names.

export class Audio {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
  }

  /** Must be called from a user gesture (browsers block audio until then). */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = this.settings.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    // a short plate reverb from decaying noise gives the bells some air
    const len = ctx.sampleRate * 1.6;
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
    }
    this.verb = ctx.createConvolver();
    this.verb.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.22;
    this.verb.connect(wet).connect(this.master);
    this._wind();
  }

  setVolume(v) {
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  _wind() {
    const ctx = this.ctx;
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = last * 0.985 + (Math.random() * 2 - 1) * 0.015;
      d[i] = last * 6;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 420;
    bp.Q.value = 0.5;
    const g = ctx.createGain();
    g.gain.value = 0.05;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lg = ctx.createGain();
    lg.gain.value = 180;
    lfo.connect(lg).connect(bp.frequency);
    const lfo2 = ctx.createOscillator();
    lfo2.frequency.value = 0.11;
    const lg2 = ctx.createGain();
    lg2.gain.value = 0.025;
    lfo2.connect(lg2).connect(g.gain);
    src.connect(bp).connect(g).connect(this.master);
    src.start();
    lfo.start();
    lfo2.start();
  }

  _tone(freq, { type = 'sine', dur = 0.3, gain = 0.2, attack = 0.005, at = 0, slide = 0, wet = 0.5 } = {}) {
    const ctx = this.ctx;
    const t = ctx.currentTime + at;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.master);
    if (wet) {
      const w = ctx.createGain();
      w.gain.value = wet;
      g.connect(w).connect(this.verb);
    }
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  _noise({ dur = 0.08, gain = 0.2, freq = 1800, q = 1, at = 0, type = 'bandpass' } = {}) {
    const ctx = this.ctx;
    const t = ctx.currentTime + at;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
  }

  play(name, arg = 0) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const bell = (f, at = 0, gain = 0.16, dur = 1.4) => {
      this._tone(f, { dur, gain, at, wet: 0.9 });
      this._tone(f * 2.01, { dur: dur * 0.6, gain: gain * 0.35, at, wet: 0.9 });
      this._tone(f * 3.02, { dur: dur * 0.35, gain: gain * 0.15, at, wet: 0.9 });
    };
    switch (name) {
      case 'ui':
        this._tone(880, { dur: 0.07, gain: 0.07, type: 'triangle', wet: 0.1 });
        break;
      case 'take':
        this._noise({ dur: 0.05, gain: 0.12, freq: 2600, q: 0.8 });
        this._tone(330, { dur: 0.16, gain: 0.12, type: 'triangle', slide: 1.5, wet: 0.3 });
        break;
      case 'place':
        this._noise({ dur: 0.07, gain: 0.2, freq: 700, q: 0.7, type: 'lowpass' });
        this._tone(196, { dur: 0.2, gain: 0.16, type: 'sine', slide: 0.7, wet: 0.3 });
        this._tone(1400, { dur: 0.05, gain: 0.05, type: 'triangle', at: 0.01, wet: 0.2 });
        break;
      case 'rotate':
        this._noise({ dur: 0.03, gain: 0.14, freq: 3200, q: 2 });
        this._noise({ dur: 0.03, gain: 0.1, freq: 2400, q: 2, at: 0.06 });
        this._tone(520, { dur: 0.09, gain: 0.05, type: 'triangle', at: 0.05, wet: 0.2 });
        break;
      case 'gateOpen':
        this._tone(110, { dur: 0.55, gain: 0.16, type: 'sawtooth', slide: 0.55, wet: 0.2 });
        this._noise({ dur: 0.45, gain: 0.08, freq: 300, q: 0.5, type: 'lowpass' });
        bell(659.3, 0.08, 0.1, 1.1);
        bell(987.8, 0.2, 0.08, 1.2);
        break;
      case 'gateClose':
        this._tone(90, { dur: 0.4, gain: 0.16, type: 'sawtooth', slide: 1.5, wet: 0.2 });
        this._noise({ dur: 0.12, gain: 0.2, freq: 240, q: 0.6, type: 'lowpass', at: 0.26 });
        break;
      case 'receiver':
        bell([523.3, 587.3, 698.5][arg % 3], 0, 0.14, 1.6);
        break;
      case 'receiverOff':
        this._tone(330, { dur: 0.3, gain: 0.07, slide: 0.6, wet: 0.5 });
        break;
      case 'plate':
        this._noise({ dur: 0.09, gain: 0.22, freq: 420, q: 0.6, type: 'lowpass' });
        this._tone(arg ? 147 : 123, { dur: 0.18, gain: 0.12, wet: 0.2 });
        break;
      case 'veil':
        this._tone(240, { dur: 0.28, gain: 0.1, type: 'triangle', slide: 0.8, wet: 0.6 });
        this._tone(254, { dur: 0.28, gain: 0.08, type: 'triangle', slide: 0.8, wet: 0.6 });
        break;
      case 'deny':
        this._tone(160, { dur: 0.12, gain: 0.1, type: 'square', wet: 0.1 });
        break;
      case 'solved':
        [523.3, 659.3, 784, 1046.5, 1318.5].forEach((f, i) => bell(f, i * 0.09, 0.13, 1.8));
        break;
      case 'tick':
        this._tone(660, { dur: 0.12, gain: 0.14, type: 'triangle', wet: 0.3 });
        break;
      case 'go':
        bell(880, 0, 0.16, 1.6);
        bell(1318.5, 0.02, 0.1, 1.6);
        break;
      case 'rival':
        this._tone(740, { dur: 0.18, gain: 0.07, type: 'triangle', wet: 0.6 });
        this._tone(988, { dur: 0.25, gain: 0.06, type: 'triangle', at: 0.09, wet: 0.6 });
        break;
      case 'timeup':
        [392, 311.1, 261.6].forEach((f, i) => bell(f, i * 0.22, 0.15, 2));
        break;
      case 'win':
        [523.3, 659.3, 784, 1046.5, 1318.5, 1568].forEach((f, i) => bell(f, i * 0.12, 0.14, 2.4));
        break;
      default:
        break;
    }
  }
}
