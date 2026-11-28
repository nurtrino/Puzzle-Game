// Heliograph — exhaustive solver.
// Breadth-first search over the abstract state space of a court. It is exact with
// respect to shared/logic.js: anything a player can do in the 3D game corresponds
// to a path here, and vice versa. Used to prove solvability, to find a shortest
// solution (for the test bots) and to measure difficulty (for the forge).
//
// Abstraction: for a fixed item configuration the player's position only matters
// up to "which walkable region am I in" or "I am standing on plate p".

import { prepare, evaluate, gateMask, E_OPEN, E_WALL, E_GLASS, E_VEIL, E_GATE, T_BLOCK, K_FLOOR } from './logic.js';

const KIND = ['t', 'p', 'r', 'on', 'off'];

export function solve(level, opts = {}) {
  const P = level.edgeVal ? level : prepare(level);
  const maxStates = opts.maxStates ?? 250000;
  const full = opts.full ?? false; // keep exploring after the goal to size the whole space
  const { n, nSock, nItems, edgeVal, nb, kind } = P;
  const RAD = (nSock + 1) * 2;
  const POSN = n + nSock;
  const exitCell = P.exitCell;

  const st = { at: new Int8Array(nItems), rot: new Uint8Array(nItems), carried: -1, cell: 0, onPlate: -1 };
  const decode = (key) => {
    st.carried = -1;
    for (let i = nItems - 1; i >= 0; i--) {
      const dgt = key % RAD;
      key = (key - dgt) / RAD;
      st.rot[i] = dgt & 1;
      st.at[i] = (dgt >> 1) - 1;
      if (st.at[i] < 0) st.carried = i;
    }
  };
  const pow = new Array(nItems);
  for (let i = nItems - 1, m = 1; i >= 0; i--, m *= RAD) pow[i] = m;

  // --- caches ---------------------------------------------------------------------
  let unstable = false;
  const maskCache = new Map(); // cfg -> open-gate bitmask (nobody standing on a plate)
  const baseMask = (key) => {
    let m = maskCache.get(key);
    if (m === undefined) {
      decode(key);
      m = gateMask(P, st, -1);
      if (m < 0) {
        unstable = true;
        m = 0;
      }
      maskCache.set(key, m);
    }
    return m;
  };
  const plateCache = new Map();
  const plateMask = (key, p) => {
    const k2 = key * nSock + p;
    let m = plateCache.get(k2);
    if (m === undefined) {
      decode(key);
      m = gateMask(P, st, p);
      if (m < 0) {
        unstable = true;
        m = 0;
      }
      plateCache.set(k2, m);
    }
    return m;
  };
  // walkable regions depend only on which gates are open and whether hands are full
  const compCache = new Map();
  const stack = new Int16Array(n);
  const comps = (mask, carrying) => {
    const k = mask * 2 + (carrying ? 1 : 0);
    let comp = compCache.get(k);
    if (comp) return comp;
    comp = new Int16Array(n).fill(-1);
    for (let c0 = 0; c0 < n; c0++) {
      if (comp[c0] >= 0 || kind[c0] !== K_FLOOR) continue;
      comp[c0] = c0;
      let sp = 0;
      stack[sp++] = c0;
      while (sp) {
        const c = stack[--sp];
        for (let d = 0; d < 4; d++) {
          const e = edgeVal[c * 4 + d];
          if (e === E_WALL || e === E_GLASS) continue;
          if (e === E_VEIL && carrying) continue;
          if (e >= E_GATE && !((mask >> (e - E_GATE)) & 1)) continue;
          const nc = nb[c * 4 + d];
          if (nc < 0 || kind[nc] !== K_FLOOR || comp[nc] >= 0) continue;
          comp[nc] = c0;
          stack[sp++] = nc;
        }
      }
    }
    compCache.set(k, comp);
    return comp;
  };
  const reach = (mask, cell, d) => {
    const e = edgeVal[cell * 4 + d];
    if (e === E_OPEN) return nb[cell * 4 + d] >= 0;
    return e >= E_GATE && ((mask >> (e - E_GATE)) & 1) === 1;
  };

  // --- BFS ------------------------------------------------------------------------
  const index = new Map();
  const nodeCfg = [];
  const nodePos = [];
  const parent = [];
  const hKind = [];
  const hSock = [];
  const hStance = [];
  const depth = [];
  const noReach = !!opts.noReach; // analysis: forbid acting on a socket from a neighbouring tile
  const noStand = !!opts.noStand; // analysis: forbid standing on plates
  const graph = opts.graph ? { from: [], to: [], goals: [] } : null;
  let curNode = -1;
  const push = (cfg, pos, par, k, s, stance) => {
    const key = cfg * POSN + pos;
    const seen = index.get(key);
    if (seen !== undefined) {
      if (graph) {
        graph.from.push(curNode);
        graph.to.push(seen);
      }
      return;
    }
    if (graph && curNode >= 0) {
      graph.from.push(curNode);
      graph.to.push(nodeCfg.length);
    }
    index.set(key, nodeCfg.length);
    nodeCfg.push(cfg);
    nodePos.push(pos);
    parent.push(par);
    hKind.push(k);
    hSock.push(s);
    hStance.push(stance);
    depth.push(par < 0 ? 0 : depth[par] + 1);
  };

  // start from the court's initial layout, or from any mid-game state (opts.from)
  const from = opts.from;
  let cfg0 = 0;
  let carrying0 = false;
  for (let i = 0; i < nItems; i++) {
    const at = from ? from.at[i] : P.level.items[i].s;
    const rot = from ? from.rot[i] : P.level.items[i].r || 0;
    if (at < 0) carrying0 = true;
    cfg0 = cfg0 * RAD + ((at + 1) << 1) + rot;
  }
  if (from && from.onPlate >= 0) push(cfg0, n + from.onPlate, -1, 0, 0, 0);
  else push(cfg0, comps(baseMask(cfg0), carrying0)[from ? from.cell : P.startCell], -1, 0, 0, 0);

  let goal = -1;
  let head = 0;
  let capped = false;
  const stanceBuf = new Int16Array(5);
  const rot0 = new Uint8Array(nItems);
  const sockItem = new Int8Array(nSock);

  while (head < nodeCfg.length) {
    if (nodeCfg.length > maxStates) {
      capped = true;
      break;
    }
    const cur = head++;
    curNode = cur;
    const cfg = nodeCfg[cur];
    const pos = nodePos[cur];
    decode(cfg);
    const carried = st.carried;
    sockItem.fill(-1);
    for (let i = 0; i < nItems; i++) {
      rot0[i] = st.rot[i];
      if (st.at[i] >= 0) sockItem[st.at[i]] = i;
    }
    const mask = baseMask(cfg);
    const comp = comps(mask, carried >= 0);

    if (pos < n) {
      // free in a region
      if (comp[exitCell] === pos) {
        if (goal < 0) goal = cur;
        if (graph) graph.goals.push(cur);
        if (!full) break;
        continue; // the court is over once the exit is reached
      }
      for (let s = 0; s < nSock; s++) {
        const sc = P.sockets[s].cell;
        if (comp[sc] !== pos) continue;
        if (P.sockets[s].p && !noStand) push(cfg, n + s, cur, 3, s, 0);
        const it = sockItem[s];
        if (it < 0 && carried < 0) continue;
        // where can the player stand to do this? own cell, or a neighbour with a clear edge
        let ns = 0;
        stanceBuf[ns++] = sc;
        for (let d = 0; d < 4 && !noReach; d++) {
          if (reach(mask, sc, d)) {
            const t = nb[sc * 4 + d];
            if (kind[t] === K_FLOOR) stanceBuf[ns++] = t;
          }
        }
        for (let a = 0; a < 3; a++) {
          let nk;
          let carryAfter;
          if (a === 0) {
            if (!(it >= 0 && carried < 0)) continue;
            nk = cfg - ((s + 1) << 1) * pow[it];
            carryAfter = true;
          } else if (a === 1) {
            if (!(it < 0 && carried >= 0)) continue;
            nk = cfg + ((s + 1) << 1) * pow[carried];
            carryAfter = false;
          } else {
            if (!(it >= 0 && P.types[it] !== T_BLOCK)) continue;
            nk = cfg + (rot0[it] ? -1 : 1) * pow[it];
            carryAfter = carried >= 0;
          }
          const nComp = comps(baseMask(nk), carryAfter);
          for (let j = 0; j < ns; j++) push(nk, nComp[stanceBuf[j]], cur, a, s, stanceBuf[j]);
        }
      }
    } else {
      // standing on plate p
      const p = pos - n;
      const pc = P.sockets[p].cell;
      push(cfg, comp[pc], cur, 4, p, 0);
      const pm = plateMask(cfg, p);
      for (let k = -1; k < 4; k++) {
        let s;
        if (k < 0) s = p;
        else {
          if (!reach(pm, pc, k)) continue;
          s = P.sockAt[nb[pc * 4 + k]];
          if (s < 0) continue;
        }
        const it = sockItem[s];
        if (it >= 0 && carried < 0) push(cfg - ((s + 1) << 1) * pow[it], pos, cur, 0, s, -1 - p);
        if (it < 0 && carried >= 0) push(cfg + ((s + 1) << 1) * pow[carried], pos, cur, 1, s, -1 - p);
        if (it >= 0 && P.types[it] !== T_BLOCK) push(cfg + (rot0[it] ? -1 : 1) * pow[it], pos, cur, 2, s, -1 - p);
      }
    }
  }

  const result = {
    solvable: goal >= 0,
    states: nodeCfg.length,
    capped,
    unstable,
    length: goal >= 0 ? depth[goal] : -1,
    steps: null,
    graph,
  };
  if (goal >= 0) {
    const steps = [];
    for (let i = goal; parent[i] >= 0; i = parent[i]) steps.push([KIND[hKind[i]], hSock[i], hStance[i]]);
    result.steps = steps.reverse();
  }
  return result;
}

/**
 * Describe a shortest solution in terms that predict how hard a person finds it.
 * steps: [kind, socket, stance] where stance >= 0 is a cell, < 0 means "from plate -1-stance".
 */
export function analyse(level, sol) {
  const P = level.edgeVal ? level : prepare(level);
  const st = {
    at: Int8Array.from(P.level.items.map((i) => i.s)),
    rot: Uint8Array.from(P.level.items.map((i) => i.r || 0)),
    carried: -1,
    cell: P.startCell,
    onPlate: -1,
  };
  let ev = evaluate(P, st, false, -1);
  const m = {
    actions: 0, // item manipulations (take / place / rotate)
    plateSteps: 0, // deliberate "stand on the plate" moments
    undo: 0, // steps that shut a gate that was open (non-monotonic thinking)
    handoffs: 0, // item moved while the player's own weight holds a plate
    reachThrough: 0, // item moved from a neighbouring cell (through a doorway)
    rotations: 0,
    itemsUsed: new Set(),
    socketsUsed: new Set(),
    gatesEverOpened: new Set(),
  };
  let plate = -1;
  for (const [k, s, stance] of sol.steps) {
    if (k === 'on') {
      plate = s;
      m.plateSteps++;
    } else if (k === 'off') {
      plate = -1;
    } else {
      m.actions++;
      m.socketsUsed.add(s);
      if (k === 't') {
        const it = ev.sockItem[s];
        m.itemsUsed.add(it);
        st.at[it] = -1;
        st.carried = it;
      } else if (k === 'p') {
        m.itemsUsed.add(st.carried);
        st.at[st.carried] = s;
        st.carried = -1;
      } else {
        const it = ev.sockItem[s];
        m.itemsUsed.add(it);
        st.rot[it] ^= 1;
        m.rotations++;
      }
      if (stance < 0) m.handoffs++;
      else if (stance !== P.sockets[s].cell) m.reachThrough++;
    }
    const nev = evaluate(P, st, false, plate);
    let closed = false;
    for (let g = 0; g < P.nGates; g++) {
      if (nev.open[g]) m.gatesEverOpened.add(g);
      if (ev.open[g] && !nev.open[g] && k !== 'off') closed = true;
    }
    if (closed) m.undo++;
    ev = nev;
  }
  const out = {
    length: sol.length,
    actions: m.actions,
    plateSteps: m.plateSteps,
    undo: m.undo,
    handoffs: m.handoffs,
    reachThrough: m.reachThrough,
    rotations: m.rotations,
    itemsUsed: m.itemsUsed.size,
    socketsUsed: m.socketsUsed.size,
    gatesUsed: m.gatesEverOpened.size,
    states: sol.states,
  };
  // One number for ordering the ladder. Weights fitted to blind agent playtests
  // (24 courts, r = 0.9 against experienced difficulty): how much has to be done,
  // how many gates are in play, and how often the plan has to undo its own work
  // or use a non-obvious reach.
  out.score =
    out.actions +
    0.5 * out.plateSteps +
    1.25 * out.undo +
    2.5 * Math.min(out.handoffs, 2) +
    1.25 * Math.min(out.reachThrough, 2) +
    0.5 * Math.max(0, out.itemsUsed - 1) +
    1.4 * Math.max(0, out.gatesUsed - 1) +
    1.0 * Math.log10(Math.max(10, out.states)) -
    1.0;
  return out;
}
