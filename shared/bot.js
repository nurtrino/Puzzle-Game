// Heliograph — autopilot.
// Walks a solver plan through the real movement sim: path-finds on a fine grid,
// steers with the same strafe/forward inputs a player has, turns to face sockets
// and presses the same two buttons. Used headlessly to prove that every court in
// the vault can physically be completed, and in the browser for end-to-end tests.

import { CELL, K_FLOOR } from './logic.js';
import { TUNE } from './sim.js';

const SUB = 3; // nav nodes per tile edge
const NODE = CELL / SUB;

export class Bot {
  constructor(sim, steps) {
    this.sim = sim;
    this.steps = steps.slice();
    this.i = 0;
    this.path = null;
    this.pathVersion = -1;
    this.goalKey = '';
    this.wait = 0;
    this.stuck = 0;
    this.lastX = sim.x;
    this.lastZ = sim.z;
    this.failed = null;
    this.done = false;
    this.pressCooldown = 0;
    this.aimFail = 0;
  }

  _blocked(nx, nz) {
    const { sim } = this;
    const P = sim.P;
    const gx = Math.floor(nx / SUB);
    const gz = Math.floor(nz / SUB);
    if (gx < 0 || gz < 0 || gx >= P.w || gz >= P.h) return true;
    const c = gz * P.w + gx;
    if (P.kind[c] !== K_FLOOR) return true;
    const s = P.sockAt[c];
    if (s >= 0 && sim.ev.sockItem[s] >= 0 && nx % SUB === 1 && nz % SUB === 1) return true;
    return false;
  }

  /** Shortest path over nav nodes from the body to any node accepted by `isGoal`. */
  _plan(isGoal, avoidPlates = true) {
    const { sim } = this;
    const P = sim.P;
    const W = P.w * SUB;
    const H = P.h * SUB;
    const sx = Math.min(W - 1, Math.max(0, Math.floor(sim.x / NODE)));
    const sz = Math.min(H - 1, Math.max(0, Math.floor(sim.z / NODE)));
    const start = sz * W + sx;
    const dist = new Float32Array(W * H).fill(Infinity);
    const prev = new Int32Array(W * H).fill(-1);
    dist[start] = 0;
    // small graph: plain Dijkstra with a scan
    const open = [start];
    const DXY = [1, 0, -1, 0, 0, 1, 0, -1];
    let goal = -1;
    while (open.length) {
      let bi = 0;
      for (let k = 1; k < open.length; k++) if (dist[open[k]] < dist[open[bi]]) bi = k;
      const cur = open.splice(bi, 1)[0];
      const cx = cur % W;
      const cz = (cur / W) | 0;
      if (isGoal(cx, cz)) {
        goal = cur;
        break;
      }
      for (let k = 0; k < 4; k++) {
        const nx = cx + DXY[k * 2];
        const nz = cz + DXY[k * 2 + 1];
        if (nx < 0 || nz < 0 || nx >= W || nz >= H || this._blocked(nx, nz)) continue;
        const ca = ((cz / SUB) | 0) * P.w + ((cx / SUB) | 0);
        const cb = ((nz / SUB) | 0) * P.w + ((nx / SUB) | 0);
        if (ca !== cb) {
          const d = DXY[k * 2] === 1 ? 0 : DXY[k * 2] === -1 ? 2 : DXY[k * 2 + 1] === 1 ? 1 : 3;
          if (sim.edgeBlocks(ca, d)) continue;
        }
        let cost = 1;
        const s = P.sockAt[cb];
        if (avoidPlates && s >= 0 && P.sockets[s].p && nx % SUB === 1 && nz % SUB === 1) cost += 6;
        const nd = dist[cur] + cost;
        const ni = nz * W + nx;
        if (nd < dist[ni]) {
          if (dist[ni] === Infinity) open.push(ni);
          dist[ni] = nd;
          prev[ni] = cur;
        }
      }
    }
    if (goal < 0) return null;
    const path = [];
    for (let n = goal; n !== start && n >= 0; n = prev[n]) path.push([((n % W) + 0.5) * NODE, (((n / W) | 0) + 0.5) * NODE]);
    if (!path.length) path.push([((start % W) + 0.5) * NODE, (((start / W) | 0) + 0.5) * NODE]); // already there: settle on the node centre
    return path.reverse();
  }

  /** Drive toward a nav goal. Returns true once standing on it. */
  _goto(input, key, isGoal, avoidPlates = true) {
    const { sim } = this;
    if (this.goalKey !== key || this.pathVersion !== sim.version || !this.path) {
      this.path = this._plan(isGoal, avoidPlates);
      this.goalKey = key;
      this.pathVersion = sim.version;
      if (!this.path) {
        this.failed = `no path for ${key}`;
        return false;
      }
    }
    while (this.path.length) {
      const [tx, tz] = this.path[0];
      const dx = tx - sim.x;
      const dz = tz - sim.z;
      const d = Math.hypot(dx, dz);
      const last = this.path.length === 1;
      if (d < (last ? 0.08 : 0.3)) {
        this.path.shift();
        continue;
      }
      // turn the head toward travel, steer in world space
      const want = Math.atan2(-dx, -dz);
      let diff = want - sim.yaw;
      while (diff > Math.PI) diff -= 2 * Math.PI;
      while (diff < -Math.PI) diff += 2 * Math.PI;
      sim.yaw += Math.max(-0.12, Math.min(0.12, diff));
      const sin = Math.sin(sim.yaw);
      const cos = Math.cos(sim.yaw);
      const ux = dx / d;
      const uz = dz / d;
      const gain = last ? Math.min(1, d / 0.5 + 0.15) : 1;
      input.my = (-sin * ux - cos * uz) * gain;
      input.mx = (cos * ux - sin * uz) * gain;
      return false;
    }
    return Math.hypot(sim.vx, sim.vz) < 0.4;
  }

  _face(sx, sz) {
    const { sim } = this;
    const dx = sx - sim.x;
    const dz = sz - sim.z;
    if (Math.hypot(dx, dz) < 0.3) return true;
    const want = Math.atan2(-dx, -dz);
    let diff = want - sim.yaw;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    sim.yaw += Math.max(-0.15, Math.min(0.15, diff));
    return Math.abs(diff) < 0.05;
  }

  /** Produce this tick's input. Call once per sim step, before sim.step(input). */
  tick() {
    const input = { mx: 0, my: 0 };
    const { sim } = this;
    if (this.failed || this.done) return input;
    if (sim.solved) {
      this.done = true;
      return input;
    }
    if (this.pressCooldown > 0) {
      this.pressCooldown--;
      return input;
    }
    const P = sim.P;
    // stuck detection
    if (++this.wait % 240 === 0) {
      if (Math.hypot(sim.x - this.lastX, sim.z - this.lastZ) < 0.05) {
        this.stuck++;
        this.path = null;
        if (this.stuck > 6) this.failed = `stuck at step ${this.i}`;
      } else this.stuck = 0;
      this.lastX = sim.x;
      this.lastZ = sim.z;
    }

    if (this.i >= this.steps.length) {
      const ex = P.level.exit.x * SUB + 1;
      const ez = P.level.exit.y * SUB + 1;
      this._goto(input, 'exit', (x, z) => x === ex && z === ez);
      return input;
    }
    const [kind, s, stance] = this.steps[this.i];
    const sock = P.sockets[s];
    const scx = (sock.x + 0.5) * CELL;
    const scz = (sock.y + 0.5) * CELL;

    if (kind === 'on') {
      if (sim.st.onPlate === s) {
        this.i++;
        return input;
      }
      const tx = sock.x * SUB + 1;
      const tz = sock.y * SUB + 1;
      if (this._blocked(tx, tz)) {
        // an item sits on the plate: the disc is still wide enough to stand on beside it
        const dx = sim.x - scx;
        const dz = sim.z - scz;
        const d = Math.hypot(dx, dz) || 1;
        if (sim.st.cell !== sock.cell) {
          this._goto(input, 'near' + s, (x, z) => ((x / SUB) | 0) === sock.x && ((z / SUB) | 0) === sock.y, false);
        } else {
          const sin = Math.sin(sim.yaw);
          const cos = Math.cos(sim.yaw);
          input.my = (-sin * -dx - cos * -dz) / d;
          input.mx = (cos * -dx - sin * -dz) / d;
        }
        return input;
      }
      this._goto(input, 'on' + s, (x, z) => x === tx && z === tz, false);
      return input;
    }
    if (kind === 'off') {
      if (sim.st.onPlate < 0) {
        this.i++;
        return input;
      }
      this._goto(input, 'off' + s, (x, z) => ((x / SUB) | 0) === sock.x && ((z / SUB) | 0) === sock.y && !(x % SUB === 1 && z % SUB === 1));
      return input;
    }

    // take / place / rotate
    let ready = false;
    if (stance < 0) {
      ready = sim.st.onPlate === -1 - stance; // already standing on the plate
      if (!ready) {
        this.failed = `expected to be on plate at step ${this.i}`;
        return input;
      }
    } else {
      const tcx = stance % P.w;
      const tcz = (stance / P.w) | 0;
      const key = `act${this.i}`;
      ready = this._goto(input, key, (x, z) => {
        if (((x / SUB) | 0) !== tcx || ((z / SUB) | 0) !== tcz) return false;
        if (x % SUB === 1 && z % SUB === 1) return false; // never stand on the socket itself
        if (stance === sock.cell) return true;
        // neighbouring tile: stand in the node that touches the shared edge
        return Math.abs(x - (sock.x * SUB + 1)) + Math.abs(z - (sock.y * SUB + 1)) === 2 && (x === sock.x * SUB + 1 || z === sock.y * SUB + 1);
      });
      if (this.failed) return input;
    }
    if (!ready) return input;
    if (!this._face(scx, scz)) return input;
    const t = sim.target;
    const want = kind === 't' ? 'take' : kind === 'p' ? 'place' : 'rot';
    const ok = t && t.socket === s && (want === 'rot' ? t.canRotate : t.action === want);
    if (!ok) {
      if (++this.aimFail > 600) this.failed = `cannot target socket ${s} for ${kind} at step ${this.i}`;
      return input;
    }
    this.aimFail = 0;
    const res = want === 'rot' ? sim.rotate() : sim.interact();
    if (!res) {
      this.failed = `action refused at step ${this.i}`;
      return input;
    }
    this.stuck = 0;
    this.pressCooldown = 18; // a human-ish beat between button presses
    this.i++;
    this.path = null;
    return input;
  }
}

/** Run a plan to completion headlessly. Returns { ok, seconds, reason, faults }. */
export function runBot(sim, steps, maxSeconds = 600) {
  const bot = new Bot(sim, steps);
  const maxTicks = maxSeconds / TUNE.dt;
  for (let t = 0; t < maxTicks; t++) {
    const input = bot.tick();
    sim.step(input);
    if (bot.failed) return { ok: false, reason: bot.failed, seconds: sim.time, faults: sim.faults };
    if (sim.solved) return { ok: true, seconds: sim.time, faults: sim.faults };
  }
  return { ok: false, reason: 'timeout', seconds: sim.time, faults: sim.faults };
}
