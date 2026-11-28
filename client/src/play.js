// Heliograph — play controller. Owns the current court, steps the movement sim at
// a fixed rate, turns input into actions, and drives the camera (first person,
// the survey view from above, and the slow orbit used behind menus).

import * as THREE from 'three';
import { Sim, TUNE } from '/shared/sim.js';
import { prepare } from '/shared/logic.js';
import { Court } from './court.js';
import { FLOOR_Y } from './engine.js';

const ITEM_NAMES = ['mirror', 'block', 'splitter'];
const EYE = 1.64;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => t * t * (3 - 2 * t);

export class Play {
  constructor({ engine, input, ui, audio, settings }) {
    this.engine = engine;
    this.input = input;
    this.ui = ui;
    this.audio = audio;
    this.settings = settings;
    this.court = null;
    this.sim = null;
    this.active = false; // may the player act?
    this.view = 'orbit'; // 'orbit' | 'first'
    this.viewBlend = 0; // 0 orbit .. 1 first person
    this.survey = 0;
    this.orbitAngle = 0.9;
    this.acc = 0;
    this.opts = {};
    this.stats = { moved: 0, surveyed: 0, everOnPlate: false };
    this.testInput = null; // e2e hook: () => ({ mx, my }) replaces player input
    this.stuck = false;
    this._v = { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), q1: new THREE.Quaternion(), q2: new THREE.Quaternion(), e: new THREE.Euler(0, 0, 0, 'YXZ'), m: new THREE.Matrix4() };
    try {
      this.worker = new Worker('/src/deadend.worker.js', { type: 'module' });
      this.worker.onmessage = (e) => this._onWorker(e.data);
    } catch {
      this.worker = null;
    }
    this._ask = 0;
  }

  /** Replace the court. opts: { mode, steps, onSolved, key } */
  load(level, opts = {}) {
    if (this.court) this.court.dispose();
    this.opts = opts;
    this.sim = new Sim(level);
    this.court = new Court(this.engine, this.sim.P);
    this.court.sync(this.sim, true);
    this.levelKey = opts.key || String(Math.random());
    this.acc = 0;
    this.survey = 0;
    this.px = this.sim.x;
    this.pz = this.sim.z;
    this.bob = 0;
    this.bobPhase = 0;
    this.step = 0;
    this.stats = { moved: 0, surveyed: 0, everOnPlate: false, sim: this.sim };
    this.solvedSent = false;
    this.stuck = false;
    this.prevOpen = this.sim.ev.open.slice();
    this.prevLit = this.sim.ev.lit.slice();
    this.lastVeil = 0;
    this.resetArmed = true;
    this.ui.holding(null);
    this._coach();
  }

  setView(view, snap = false) {
    this.view = view;
    if (snap) this.viewBlend = view === 'first' ? 1 : 0;
  }

  reset() {
    if (!this.sim || this.sim.solved) return;
    this.sim.reset();
    this.court.sync(this.sim, true);
    this.prevOpen = this.sim.ev.open.slice();
    this.prevLit = this.sim.ev.lit.slice();
    this.px = this.sim.x;
    this.pz = this.sim.z;
    this.stuck = false;
    this.ui.holding(null);
    this.ui.toast('Court reset');
    this.audio.play('place');
  }

  _onWorker(msg) {
    this.workerReplies = (this.workerReplies || 0) + 1;
    if (msg.id !== this._ask || msg.key !== this.levelKey) return;
    this.stuck = msg.stuck;
  }

  _checkStuck() {
    if (!this.worker || !this.sim) return;
    const st = this.sim.st;
    this.worker.postMessage({
      id: ++this._ask,
      key: this.levelKey,
      level: this.sim.level,
      state: { at: Array.from(st.at), rot: Array.from(st.rot), cell: st.cell, onPlate: st.onPlate },
    });
  }

  _coach() {
    const steps = this.opts.steps;
    if (!steps) {
      this.ui.coach(null);
      return;
    }
    while (this.step < steps.length - 1 && steps[this.step].done(this.stats)) this.step++;
    this.ui.coach(this.step + 1, steps.length, steps[this.step].text);
  }

  /** One rendered frame. `inp` is this frame's polled input (or null while a menu owns it). */
  frame(dtMs, inp) {
    const dt = Math.min(0.1, dtMs / 1000);
    const { sim, court, ui, audio } = this;
    if (!sim) return;
    const can = this.active && this.view === 'first' && !sim.solved && !!inp;
    const wantSurvey = can && inp.survey ? 1 : 0;
    this.survey += (wantSurvey - this.survey) * (1 - Math.exp(-9 * dt));
    if (this.survey < 0.002) this.survey = 0;
    if (wantSurvey) this.stats.surveyed += dt;
    const grounded = can && this.survey < 0.35;

    let move = { mx: 0, my: 0 };
    if (grounded) {
      sim.yaw += inp.yaw;
      sim.pitch = clamp(sim.pitch + inp.pitch, -1.25, 1.25);
      move = { mx: inp.mx, my: inp.my };
      if (inp.interact) {
        const r = sim.interact();
        if (r) audio.play(r.type === 'take' ? 'take' : 'place');
        else if (sim.target === null && sim.st.carried >= 0) audio.play('deny');
      }
      if (inp.rotate && sim.rotate()) audio.play('rotate');
    }
    if (can && inp.reset > 0.75) {
      if (this.resetArmed) {
        this.resetArmed = false;
        this.reset();
      }
    } else this.resetArmed = true;

    // fixed-step simulation with interpolation for the camera
    this.acc += dt;
    let n = 0;
    const x0 = sim.x;
    const z0 = sim.z;
    while (this.acc >= TUNE.dt && n < 14) {
      this.px = sim.x;
      this.pz = sim.z;
      sim.step(grounded && this.testInput ? this.testInput(sim) || move : move);
      this.acc -= TUNE.dt;
      n++;
    }
    if (n === 14) this.acc = 0;
    const alpha = this.acc / TUNE.dt;
    const ix = this.px + (sim.x - this.px) * alpha;
    const iz = this.pz + (sim.z - this.pz) * alpha;
    const travelled = Math.hypot(sim.x - x0, sim.z - z0);
    this.stats.moved += travelled;

    // what happened this frame
    let acted = false;
    for (const e of sim.events) {
      if (e.type === 'plate') {
        audio.play('plate', e.down ? 0 : 1);
        if (e.down) this.stats.everOnPlate = true;
      } else if (e.type === 'solved') {
        audio.play('solved');
      } else acted = true;
    }
    sim.events.length = 0;
    if (court.syncedVersion !== sim.version) {
      const ev = sim.ev;
      let opened = false;
      let closed = false;
      for (let g = 0; g < ev.open.length; g++) {
        if (ev.open[g] && !this.prevOpen[g]) opened = true;
        if (!ev.open[g] && this.prevOpen[g]) closed = true;
      }
      for (let r = 0; r < ev.lit.length; r++) {
        if (ev.lit[r] && !this.prevLit[r]) audio.play('receiver', sim.P.receivers[r].c);
        else if (!ev.lit[r] && this.prevLit[r]) audio.play('receiverOff');
      }
      if (opened) audio.play('gateOpen');
      else if (closed) audio.play('gateClose');
      this.prevOpen = ev.open.slice();
      this.prevLit = ev.lit.slice();
    }
    if (acted) this._checkStuck();
    if (sim.bumpVeil > this.lastVeil + 0.6) {
      this.lastVeil = sim.bumpVeil;
      audio.play('veil');
      ui.toast('Objects cannot pass through a veil', 2600);
    }

    court.update(dt, sim, this.survey);

    // interface
    if (can && this.survey < 0.3) {
      const t = sim.target;
      const carried = sim.st.carried >= 0 ? ITEM_NAMES[sim.P.types[sim.st.carried]] : null;
      ui.prompt(t, carried, t && t.item >= 0 ? ITEM_NAMES[sim.P.types[t.item]] : null);
      if (this.stuck) ui.holding(null, `This court can no longer be solved. Hold ${ui.g('reset')} to reset it.`);
      else ui.holding(carried);
    } else {
      ui.prompt(null);
      if (!this.active) ui.holding(null);
    }
    ui.reticle(can && this.survey < 0.3);
    if (this.opts.steps && this.active) this._coach();
    if (sim.solved && !this.solvedSent) {
      this.solvedSent = true;
      this.opts.onSolved?.(sim.log.slice(), sim.time);
    }

    this._camera(dt, ix, iz, travelled / Math.max(dt, 1e-4));
  }

  _camera(dt, ix, iz, speed) {
    const { sim, court, engine } = this;
    const cam = engine.camera;
    const v = this._v;
    // --- first person
    const bobOn = this.settings.bob ? 1 : 0;
    this.bob += (clamp(speed / TUNE.speed, 0, 1) * bobOn - this.bob) * (1 - Math.exp(-8 * dt));
    this.bobPhase += speed * dt * 1.5;
    const by = Math.sin(this.bobPhase * 2) * 0.021 * this.bob;
    const bx = Math.cos(this.bobPhase) * 0.012 * this.bob;
    const cy = Math.cos(sim.yaw);
    const sy = Math.sin(sim.yaw);
    const fp = v.a.set(ix + court.offX + cy * bx, FLOOR_Y + EYE + by, iz + court.offZ - sy * bx);
    v.e.set(sim.pitch, sim.yaw, 0);
    const fq = v.q1.setFromEuler(v.e);

    // --- survey: rise above the court, forward stays "up" on screen
    if (this.survey > 0) {
      const s = smooth(this.survey);
      const H = Math.hypot(court.W, court.D) * 0.86 + 1.5; // the whole court fills the view at any heading
      const fxw = -sy;
      const fzw = -cy;
      const sp = v.b.set(-fxw * H * 0.36, FLOOR_Y + H, -fzw * H * 0.36);
      v.m.lookAt(sp, v.c.set(fxw * 0.8, FLOOR_Y, fzw * 0.8), THREE.Object3D.DEFAULT_UP);
      const sq = v.q2.setFromRotationMatrix(v.m);
      fp.lerp(sp, s);
      fp.y += Math.sin(Math.PI * s) * 1.2;
      fq.slerp(sq, s);
    }

    // --- orbit (menus, waiting, spectating)
    const want = this.view === 'first' ? 1 : 0;
    const rate = want > this.viewBlend ? 2.2 : 1.6;
    this.viewBlend = clamp(this.viewBlend + Math.sign(want - this.viewBlend) * dt * rate, 0, 1);
    if (this.viewBlend < 1) {
      this.orbitAngle += dt * 0.055;
      const R = Math.max(court.W, court.D) * 0.5 + 5.5;
      const op = v.b.set(Math.cos(this.orbitAngle) * R, FLOOR_Y + 2.15, Math.sin(this.orbitAngle) * R);
      v.m.lookAt(op, v.c.set(0, FLOOR_Y + 1.6, 0), THREE.Object3D.DEFAULT_UP);
      const oq = v.q2.setFromRotationMatrix(v.m);
      const b = smooth(this.viewBlend);
      cam.position.lerpVectors(op, fp, b);
      cam.quaternion.slerpQuaternions(oq, fq, b);
    } else {
      cam.position.copy(fp);
      cam.quaternion.copy(fq);
    }
  }
}

export { prepare };
