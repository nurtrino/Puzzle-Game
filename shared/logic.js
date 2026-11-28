// Heliograph — puzzle rules.
// Pure, deterministic, isomorphic (browser + Node). Everything the game "means"
// lives here: beams, gates, plates, reach, and the legal actions. The 3D client,
// the solver, the server-side replay validator and the test bots all share it.

export const CELL = 3; // metres per grid cell (used by the continuous sim / renderer)

// Directions: 0=E(+x) 1=S(+y) 2=W(-x) 3=N(-y)
export const DX = [1, 0, -1, 0];
export const DY = [0, 1, 0, -1];

// Edge kinds (the thin boundary between two cells)
export const E_OPEN = 0;
export const E_WALL = 1; // blocks walking, reach and light
export const E_GLASS = 2; // blocks walking and reach, passes light
export const E_VEIL = 3; // passes light; passes the player only when empty-handed; blocks reach
export const E_GATE = 8; // E_GATE + gateIndex. Closed: blocks everything. Open: passes everything.

// Item kinds
export const T_MIRROR = 0; // deflects a beam 90°, two orientations
export const T_BLOCK = 1; // stops a beam, weighs down a plate
export const T_SPLIT = 2; // passes the beam straight on AND deflects a copy

export const K_FLOOR = 0;
export const K_EMITTER = 1;
export const K_RECEIVER = 2;

export const COLORS = ['amber', 'cyan', 'rose'];

/** Build fast lookup tables for a level. */
export function prepare(level) {
  const { w, h } = level;
  const n = w * h;
  const edgeVal = new Int16Array(n * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = y * w + x;
      edgeVal[c * 4 + 0] = level.ev[y * (w + 1) + x + 1];
      edgeVal[c * 4 + 2] = level.ev[y * (w + 1) + x];
      edgeVal[c * 4 + 1] = level.eh[(y + 1) * w + x];
      edgeVal[c * 4 + 3] = level.eh[y * w + x];
    }
  }
  const nb = new Int16Array(n * 4);
  for (let c = 0; c < n; c++) {
    const x = c % w;
    const y = (c / w) | 0;
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d];
      const ny = y + DY[d];
      nb[c * 4 + d] = nx < 0 || ny < 0 || nx >= w || ny >= h ? -1 : ny * w + nx;
    }
  }
  const kind = new Uint8Array(n);
  const emAt = new Int8Array(n).fill(-1);
  const rcAt = new Int8Array(n).fill(-1);
  const sockAt = new Int8Array(n).fill(-1);
  level.emitters.forEach((e, i) => {
    kind[e.y * w + e.x] = K_EMITTER;
    emAt[e.y * w + e.x] = i;
  });
  level.receivers.forEach((r, i) => {
    kind[r.y * w + r.x] = K_RECEIVER;
    rcAt[r.y * w + r.x] = i;
  });
  const sockets = level.sockets.map((s, i) => {
    const cell = s.y * w + s.x;
    sockAt[cell] = i;
    return { x: s.x, y: s.y, cell, p: s.p ? 1 : 0 };
  });
  const gateEdges = level.gates.map(() => []);
  for (let c = 0; c < n; c++) {
    for (let d = 0; d < 2; d++) {
      const e = edgeVal[c * 4 + d];
      if (e >= E_GATE) gateEdges[e - E_GATE].push({ cell: c, x: c % w, y: (c / w) | 0, d });
    }
  }
  // gates on the west/north perimeter never occur (perimeter is always wall)
  return {
    level,
    w,
    h,
    n,
    edgeVal,
    nb,
    kind,
    emAt,
    rcAt,
    sockAt,
    sockets,
    nSock: sockets.length,
    types: level.items.map((i) => i.t),
    nItems: level.items.length,
    gates: level.gates,
    nGates: level.gates.length,
    gateEdges,
    emitters: level.emitters,
    receivers: level.receivers,
    startCell: level.start.y * w + level.start.x,
    exitCell: level.exit.y * w + level.exit.x,
    _seen: new Uint8Array(n * 4),
  };
}

export function initialState(P) {
  return {
    at: Int8Array.from(P.level.items.map((i) => i.s)),
    rot: Uint8Array.from(P.level.items.map((i) => i.r || 0)),
    carried: -1,
    cell: P.startCell,
    onPlate: -1,
  };
}

export function cloneState(st) {
  return { at: st.at.slice(), rot: st.rot.slice(), carried: st.carried, cell: st.cell, onPlate: st.onPlate };
}

/** Which item sits on each socket (-1 = none). */
export function socketItems(P, st) {
  const si = new Int8Array(P.nSock).fill(-1);
  for (let i = 0; i < P.nItems; i++) if (st.at[i] >= 0) si[st.at[i]] = i;
  return si;
}

function trace(P, st, sockItem, open, lit, segs) {
  const { nb, edgeVal, kind, w } = P;
  const seen = P._seen;
  for (let ei = 0; ei < P.emitters.length; ei++) {
    const em = P.emitters[ei];
    seen.fill(0);
    const stack = [em.y * w + em.x, em.d, 1];
    while (stack.length) {
      const fromEmitter = stack.pop();
      let d = stack.pop();
      let c = stack.pop();
      let sx = (c % w) + 0.5 + (fromEmitter ? DX[d] * 0.22 : 0);
      let sy = ((c / w) | 0) + 0.5 + (fromEmitter ? DY[d] * 0.22 : 0);
      for (;;) {
        const e = edgeVal[c * 4 + d];
        const blocked = e === E_WALL || (e >= E_GATE && !open[e - E_GATE]);
        const cx = (c % w) + 0.5;
        const cy = ((c / w) | 0) + 0.5;
        if (blocked || nb[c * 4 + d] < 0) {
          if (segs) segs.push([sx, sy, cx + DX[d] * 0.46, cy + DY[d] * 0.46, em.c, 1]);
          break;
        }
        c = nb[c * 4 + d];
        const nx = (c % w) + 0.5;
        const ny = ((c / w) | 0) + 0.5;
        if (seen[c * 4 + d]) {
          if (segs) segs.push([sx, sy, nx, ny, em.c, 0]);
          break;
        }
        seen[c * 4 + d] = 1;
        if (kind[c] === K_EMITTER) {
          if (segs) segs.push([sx, sy, nx - DX[d] * 0.24, ny - DY[d] * 0.24, em.c, 1]);
          break;
        }
        if (kind[c] === K_RECEIVER) {
          const ri = P.rcAt[c];
          const ok = P.receivers[ri].c === em.c;
          if (ok) lit[ri] = 1;
          if (segs) segs.push([sx, sy, nx - DX[d] * 0.2, ny - DY[d] * 0.2, em.c, ok ? 2 : 1]);
          break;
        }
        const s = P.sockAt[c];
        const it = s >= 0 ? sockItem[s] : -1;
        if (it >= 0) {
          const t = P.types[it];
          if (t === T_BLOCK) {
            if (segs) segs.push([sx, sy, nx - DX[d] * 0.3, ny - DY[d] * 0.3, em.c, 1]);
            break;
          }
          const rd = st.rot[it] ? d ^ 1 : d ^ 3;
          if (t === T_MIRROR) {
            if (segs) segs.push([sx, sy, nx, ny, em.c, 0]);
            sx = nx;
            sy = ny;
            d = rd;
            if (seen[c * 4 + d]) break;
            seen[c * 4 + d] = 1;
            continue;
          }
          if (t === T_SPLIT) {
            if (!seen[c * 4 + rd]) {
              seen[c * 4 + rd] = 1;
              stack.push(c, rd, 0);
            }
          }
        }
      }
    }
  }
}

/**
 * Resolve the whole court for a state: which plates are pressed, which
 * receivers are lit, which gates are open, and (optionally) beam geometry.
 * Gates start closed and the system is iterated to its least fixed point,
 * so the result depends only on the state, never on history.
 */
export function evaluate(P, st, wantBeams = false, playerPlate = st.onPlate) {
  const sockItem = socketItems(P, st);
  const pressed = new Uint8Array(P.nSock);
  const out = { open: new Uint8Array(P.nGates), lit: new Uint8Array(P.receivers.length), pressed, sockItem, beams: null, unstable: false };
  out.unstable = settle(P, st, playerPlate, sockItem, pressed, out.open, new Uint8Array(P.nGates), out.lit);
  if (wantBeams) {
    out.beams = [];
    out.lit.fill(0);
    trace(P, st, sockItem, out.open, out.lit, out.beams);
  }
  return out;
}

function settle(P, st, playerPlate, sockItem, pressed, open, next, lit) {
  for (let s = 0; s < P.nSock; s++) {
    pressed[s] = P.sockets[s].p && (sockItem[s] >= 0 || playerPlate === s) ? 1 : 0;
  }
  open.fill(0);
  for (let iter = 0; ; iter++) {
    lit.fill(0);
    if (P.emitters.length) trace(P, st, sockItem, open, lit, null);
    let same = true;
    for (let g = 0; g < P.nGates; g++) {
      const gate = P.gates[g];
      const src = gate.src;
      let any = false;
      let all = src.length > 0;
      for (let k = 0; k < src.length; k++) {
        if (src[k][0] === 'r' ? lit[src[k][1]] : pressed[src[k][1]]) any = true;
        else all = false;
      }
      next[g] = (gate.any ? any : all) ? 1 : 0;
      if (next[g] !== open[g]) same = false;
    }
    open.set(next);
    if (same) return false;
    if (iter > 24) return true;
  }
}

/** Allocation-free variant for the solver: returns the open gates as a bitmask (or -1 if unstable). */
export function gateMask(P, st, playerPlate) {
  let b = P._buf;
  if (!b) {
    b = P._buf = {
      sockItem: new Int8Array(P.nSock),
      pressed: new Uint8Array(P.nSock),
      open: new Uint8Array(P.nGates),
      next: new Uint8Array(P.nGates),
      lit: new Uint8Array(P.receivers.length),
    };
  }
  b.sockItem.fill(-1);
  for (let i = 0; i < P.nItems; i++) if (st.at[i] >= 0) b.sockItem[st.at[i]] = i;
  if (settle(P, st, playerPlate, b.sockItem, b.pressed, b.open, b.next, b.lit)) return -1;
  let m = 0;
  for (let g = 0; g < P.nGates; g++) if (b.open[g]) m |= 1 << g;
  return m;
}

/** Can the player walk from `cell` across its `dir` edge right now? */
export function canWalk(P, ev, carrying, cell, dir) {
  const e = P.edgeVal[cell * 4 + dir];
  if (e === E_WALL || e === E_GLASS) return false;
  if (e === E_VEIL && carrying) return false;
  if (e >= E_GATE && !ev.open[e - E_GATE]) return false;
  const nc = P.nb[cell * 4 + dir];
  return nc >= 0 && P.kind[nc] === K_FLOOR;
}

/** Can hands reach across this edge (pick up / put down / rotate through it)? */
export function canReachAcross(P, ev, cell, dir) {
  const e = P.edgeVal[cell * 4 + dir];
  if (e === E_OPEN) return P.nb[cell * 4 + dir] >= 0;
  return e >= E_GATE && !!ev.open[e - E_GATE];
}

/** A socket is in reach when it is in the player's cell or an adjacent cell with a clear edge between. */
export function socketInReach(P, st, ev, s) {
  const sc = P.sockets[s].cell;
  if (st.cell === sc) return true;
  for (let d = 0; d < 4; d++) {
    if (P.nb[st.cell * 4 + d] === sc && canReachAcross(P, ev, st.cell, d)) return true;
  }
  return false;
}

/**
 * Action vocabulary (also the wire format of the solve log the server replays):
 *   ['m', dir]  step into the neighbouring cell
 *   ['on']      step onto the pressure plate in the current cell
 *   ['off']     step off it
 *   ['t', s]    take the item on socket s
 *   ['p', s]    place the carried item on socket s
 *   ['r', s]    rotate the mirror / splitter on socket s
 * Returns true and mutates `st` when legal; returns false and leaves it untouched otherwise.
 */
export function applyAction(P, st, a, ev = evaluate(P, st)) {
  switch (a[0]) {
    case 'm': {
      const d = a[1];
      if (!(d >= 0 && d < 4) || st.onPlate >= 0) return false;
      if (!canWalk(P, ev, st.carried >= 0, st.cell, d)) return false;
      st.cell = P.nb[st.cell * 4 + d];
      return true;
    }
    case 'on': {
      const s = P.sockAt[st.cell];
      if (s < 0 || !P.sockets[s].p || st.onPlate >= 0) return false;
      st.onPlate = s;
      return true;
    }
    case 'off':
      if (st.onPlate < 0) return false;
      st.onPlate = -1;
      return true;
    case 't': {
      const s = a[1];
      if (!(s >= 0 && s < P.nSock) || st.carried >= 0) return false;
      const it = ev.sockItem[s];
      if (it < 0 || !socketInReach(P, st, ev, s)) return false;
      st.at[it] = -1;
      st.carried = it;
      return true;
    }
    case 'p': {
      const s = a[1];
      if (!(s >= 0 && s < P.nSock) || st.carried < 0) return false;
      if (ev.sockItem[s] >= 0 || !socketInReach(P, st, ev, s)) return false;
      st.at[st.carried] = s;
      st.carried = -1;
      return true;
    }
    case 'r': {
      const s = a[1];
      if (!(s >= 0 && s < P.nSock)) return false;
      const it = ev.sockItem[s];
      if (it < 0 || P.types[it] === T_BLOCK || !socketInReach(P, st, ev, s)) return false;
      st.rot[it] ^= 1;
      return true;
    }
    default:
      return false;
  }
}

export function isSolved(P, st) {
  return st.cell === P.exitCell;
}

/** Replay a solve log from the initial state. Used by the server to verify a claimed solve. */
export function replay(level, log) {
  let P;
  try {
    P = prepare(level);
  } catch {
    return { ok: false, reason: 'bad level' };
  }
  if (!Array.isArray(log) || log.length > 20000) return { ok: false, reason: 'bad log' };
  try {
    const st = initialState(P);
    let ev = evaluate(P, st);
    for (let i = 0; i < log.length; i++) {
      const a = log[i];
      // strict shapes only: this is untrusted input from a browser
      const okShape = Array.isArray(a) && typeof a[0] === 'string' && (a.length === 1 || (a.length === 2 && Number.isInteger(a[1])));
      if (!okShape || !applyAction(P, st, a, ev)) return { ok: false, reason: `illegal action #${i}` };
      ev = evaluate(P, st);
    }
    return isSolved(P, st) ? { ok: true } : { ok: false, reason: 'exit not reached' };
  } catch {
    return { ok: false, reason: 'malformed log' };
  }
}
