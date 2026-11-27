// Heliograph — continuous player simulation.
// Smooth first-person movement and collision on top of the discrete rules in
// logic.js. The sim never invents rules: every time the player's body crosses
// into a new tile, steps on/off a plate or touches an item, it emits one of the
// abstract actions and applies it through logic.applyAction. The resulting log
// is exactly what the server replays to verify a solve.
//
// Runs identically in the browser (driven by real input) and in Node (driven by
// the test bot), at a fixed timestep.

import {
  CELL,
  prepare,
  initialState,
  evaluate,
  applyAction,
  socketInReach,
  E_WALL,
  E_GLASS,
  E_VEIL,
  E_GATE,
  T_BLOCK,
  K_FLOOR,
} from './logic.js';

export const TUNE = {
  radius: 0.32, // player body
  speed: 5.2, // m/s
  response: 16, // velocity smoothing (1/s)
  wallHalf: 0.13, // half thickness of walls, glass, gates
  itemRadius: 0.44,
  plateRadius: 0.85,
  reach: 3.7, // max distance to a socket you can act on
  cone: 1.05, // rad: how far off-centre a socket may be and still be targeted
  exitRadius: 1.05,
  dt: 1 / 120,
};

export const yawForDir = (d) => [-Math.PI / 2, Math.PI, Math.PI / 2, 0][d];

export class Sim {
  constructor(level) {
    this.level = level;
    this.P = prepare(level);
    this.events = []; // drained by the client for sound / animation
    this.reset();
  }

  reset() {
    const P = this.P;
    this.st = initialState(P);
    this.x = (P.level.start.x + 0.5) * CELL;
    this.z = (P.level.start.y + 0.5) * CELL;
    this.vx = 0;
    this.vz = 0;
    this.yaw = yawForDir(P.level.start.d || 0);
    this.pitch = 0;
    this.log = [];
    this.solved = false;
    this.time = 0;
    this.faults = 0;
    this.target = null;
    this.bumpVeil = 0;
    this._refresh();
  }

  _refresh() {
    this.ev = evaluate(this.P, this.st, true);
    this.version = (this.version || 0) + 1;
  }

  _act(a) {
    if (!applyAction(this.P, this.st, a, this.ev)) return false;
    this.log.push(a);
    this._refresh();
    return true;
  }

  /** Is this edge solid for the body right now? */
  edgeBlocks(cell, d) {
    const e = this.P.edgeVal[cell * 4 + d];
    if (e === E_WALL || e === E_GLASS) return true;
    if (e === E_VEIL) return this.st.carried >= 0;
    if (e >= E_GATE) return !this.ev.open[e - E_GATE];
    return false;
  }

  /**
   * Advance by one fixed step.
   * input: { mx, my }  strafe (+right) and forward (+ahead), each in [-1, 1]
   */
  step(input) {
    const dt = TUNE.dt;
    this.time += dt;
    if (this.solved) {
      this.vx *= 0.9;
      this.vz *= 0.9;
      return;
    }
    let mx = input.mx || 0;
    let my = input.my || 0;
    const mag = Math.hypot(mx, my);
    if (mag > 1) {
      mx /= mag;
      my /= mag;
    }
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    // forward = (-sin, -cos), right = (cos, -sin)
    const wx = (-sin * my + cos * mx) * TUNE.speed;
    const wz = (-cos * my - sin * mx) * TUNE.speed;
    const k = 1 - Math.exp(-TUNE.response * dt);
    this.vx += (wx - this.vx) * k;
    this.vz += (wz - this.vz) * k;
    const px = this.x;
    const pz = this.z;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this._collide();
    // kill velocity into obstacles so the body slides instead of sticking
    const ax = (this.x - px) / dt;
    const az = (this.z - pz) / dt;
    if (Math.abs(ax) < Math.abs(this.vx)) this.vx = ax;
    if (Math.abs(az) < Math.abs(this.vz)) this.vz = az;
    this._syncCell(px, pz);
    this._updateTarget();
    const P = this.P;
    if (this.st.cell === P.exitCell) {
      const ex = (P.level.exit.x + 0.5) * CELL;
      const ez = (P.level.exit.y + 0.5) * CELL;
      if (Math.hypot(this.x - ex, this.z - ez) < TUNE.exitRadius) {
        this.solved = true;
        this.events.push({ type: 'solved' });
      }
    }
  }

  _collide() {
    const P = this.P;
    const R = TUNE.radius;
    const T = TUNE.wallHalf;
    const { w, h } = P;
    for (let pass = 0; pass < 3; pass++) {
      const cx = Math.min(w - 1, Math.max(0, Math.floor(this.x / CELL)));
      const cz = Math.min(h - 1, Math.max(0, Math.floor(this.z / CELL)));
      for (let gz = cz - 1; gz <= cz + 1; gz++) {
        for (let gx = cx - 1; gx <= cx + 1; gx++) {
          if (gx < 0 || gz < 0 || gx >= w || gz >= h) continue;
          const c = gz * w + gx;
          const x0 = gx * CELL;
          const z0 = gz * CELL;
          if (P.kind[c] !== K_FLOOR) {
            this._box(x0, z0, x0 + CELL, z0 + CELL, R); // instrument beds fill their tile
            continue;
          }
          // each tile owns its west and north edge; east/south on the far rim
          if (this.edgeBlocks(c, 2)) this._box(x0 - T, z0 - T, x0 + T, z0 + CELL + T, R, P.edgeVal[c * 4 + 2]);
          if (this.edgeBlocks(c, 3)) this._box(x0 - T, z0 - T, x0 + CELL + T, z0 + T, R, P.edgeVal[c * 4 + 3]);
          if (this.edgeBlocks(c, 0)) this._box(x0 + CELL - T, z0 - T, x0 + CELL + T, z0 + CELL + T, R, P.edgeVal[c * 4 + 0]);
          if (this.edgeBlocks(c, 1)) this._box(x0 - T, z0 + CELL - T, x0 + CELL + T, z0 + CELL + T, R, P.edgeVal[c * 4 + 1]);
          const s = P.sockAt[c];
          if (s >= 0 && this.ev.sockItem[s] >= 0) {
            const ix = x0 + CELL / 2;
            const iz = z0 + CELL / 2;
            const dx = this.x - ix;
            const dz = this.z - iz;
            const d = Math.hypot(dx, dz);
            const min = R + TUNE.itemRadius;
            if (d < min) {
              if (d < 1e-4) {
                this.x += min;
              } else {
                this.x = ix + (dx / d) * min;
                this.z = iz + (dz / d) * min;
              }
            }
          }
        }
      }
    }
  }

  _box(x0, z0, x1, z1, R, edgeKind) {
    const nx = Math.max(x0, Math.min(this.x, x1));
    const nz = Math.max(z0, Math.min(this.z, z1));
    let dx = this.x - nx;
    let dz = this.z - nz;
    const d2 = dx * dx + dz * dz;
    if (d2 >= R * R) return;
    if (edgeKind === E_VEIL) this.bumpVeil = this.time;
    if (d2 > 1e-10) {
      const d = Math.sqrt(d2);
      this.x = nx + (dx / d) * R;
      this.z = nz + (dz / d) * R;
      return;
    }
    // centre is inside the box: leave through the nearest face
    const l = this.x - x0;
    const r = x1 - this.x;
    const t = this.z - z0;
    const b = z1 - this.z;
    const m = Math.min(l, r, t, b);
    if (m === l) this.x = x0 - R;
    else if (m === r) this.x = x1 + R;
    else if (m === t) this.z = z0 - R;
    else this.z = z1 + R;
    dx = dz = 0;
  }

  _syncCell(px, pz) {
    const P = this.P;
    const w = P.w;
    const gx = Math.min(w - 1, Math.max(0, Math.floor(this.x / CELL)));
    const gz = Math.min(P.h - 1, Math.max(0, Math.floor(this.z / CELL)));
    let cx = this.st.cell % w;
    let cz = (this.st.cell / w) | 0;
    if (gx !== cx || gz !== cz) {
      if (this.st.onPlate >= 0) {
        const was = this.st.onPlate;
        this._act(['off']);
        this.events.push({ type: 'plate', socket: was, down: false });
      }
      let guard = 0;
      while ((gx !== cx || gz !== cz) && guard++ < 4) {
        const dxs = Math.sign(gx - cx);
        const dzs = Math.sign(gz - cz);
        const dirX = dxs > 0 ? 0 : 2;
        const dirZ = dzs > 0 ? 1 : 3;
        let moved = false;
        if (dxs !== 0 && this._act(['m', dirX])) moved = true;
        else if (dzs !== 0 && this._act(['m', dirZ])) moved = true;
        if (!moved) {
          // should be unreachable: the body got somewhere the rules forbid. Put it back.
          this.faults++;
          this.x = px;
          this.z = pz;
          this.vx = this.vz = 0;
          return;
        }
        cx = this.st.cell % w;
        cz = (this.st.cell / w) | 0;
      }
    }
    // plate under foot?
    const s = P.sockAt[this.st.cell];
    let on = -1;
    if (s >= 0 && P.sockets[s].p) {
      const dx = this.x - (P.sockets[s].x + 0.5) * CELL;
      const dz = this.z - (P.sockets[s].y + 0.5) * CELL;
      if (dx * dx + dz * dz < TUNE.plateRadius * TUNE.plateRadius) on = s;
    }
    if (on !== this.st.onPlate) {
      if (this.st.onPlate >= 0) {
        const was = this.st.onPlate;
        this._act(['off']);
        this.events.push({ type: 'plate', socket: was, down: false });
      }
      if (on >= 0) {
        this._act(['on']);
        this.events.push({ type: 'plate', socket: on, down: true });
      }
    }
  }

  /** Pick the socket the player is "looking at" (yaw only; pitch never matters). */
  _updateTarget() {
    const P = this.P;
    let best = null;
    let bestScore = Infinity;
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    for (let s = 0; s < P.nSock; s++) {
      const it = this.ev.sockItem[s];
      const canTake = it >= 0 && this.st.carried < 0;
      const canPlace = it < 0 && this.st.carried >= 0;
      const canRotate = it >= 0 && P.types[it] !== T_BLOCK;
      if (!canTake && !canPlace && !canRotate) continue;
      if (!socketInReach(P, this.st, this.ev, s)) continue;
      const dx = (P.sockets[s].x + 0.5) * CELL - this.x;
      const dz = (P.sockets[s].y + 0.5) * CELL - this.z;
      const dist = Math.hypot(dx, dz);
      if (dist > TUNE.reach) continue;
      // A socket at your feet is always available, but one you are squarely facing wins over it.
      let ang = 0.45;
      if (dist > 0.35) {
        ang = Math.acos(Math.max(-1, Math.min(1, (dx * fx + dz * fz) / dist)));
        if (dist > 0.95) {
          if (ang > TUNE.cone) continue;
        } else ang = Math.min(ang, 0.45);
      }
      let score = ang + dist * 0.05;
      if (this.target && this.target.socket === s) score -= 0.12; // hysteresis: no flicker
      if (score < bestScore) {
        bestScore = score;
        best = { socket: s, item: it, action: canTake ? 'take' : canPlace ? 'place' : null, canRotate };
      }
    }
    this.target = best;
  }

  /** Primary button: take / place. Returns what happened (or null). */
  interact() {
    const t = this.target;
    if (this.solved || !t || !t.action) return null;
    const P = this.P;
    if (t.action === 'take') {
      const item = this.ev.sockItem[t.socket];
      if (!this._act(['t', t.socket])) return null;
      const e = { type: 'take', socket: t.socket, item };
      this.events.push(e);
      this._collide();
      this._updateTarget();
      return e;
    }
    const item = this.st.carried;
    if (!this._act(['p', t.socket])) return null;
    const e = { type: 'place', socket: t.socket, item, kind: P.types[item] };
    this.events.push(e);
    this._collide();
    this._updateTarget();
    return e;
  }

  /** Secondary button: turn the targeted mirror / splitter. */
  rotate() {
    const t = this.target;
    if (this.solved || !t || !t.canRotate) return null;
    const item = this.ev.sockItem[t.socket];
    if (!this._act(['r', t.socket])) return null;
    const e = { type: 'rotate', socket: t.socket, item };
    this.events.push(e);
    this._collide();
    this._updateTarget();
    return e;
  }
}
