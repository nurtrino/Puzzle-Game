// Heliograph — court generator.
// Builds a random court from architectural rules (rooms, doorways, windows),
// wires gates to plates and light receivers, then uses the exhaustive solver as a
// critic: unsolvable or trivial drafts are thrown away, promising ones are
// mutated and re-solved until their measured difficulty lands in the requested band,
// and anything that turns out not to matter is pruned so courts stay legible.

import { E_OPEN, E_WALL, E_GLASS, E_VEIL, E_GATE, T_MIRROR, T_BLOCK, T_SPLIT, DX, DY, prepare } from './logic.js';
import { solve, analyse } from './solver.js';

// ---------------------------------------------------------------- edge helpers
const evIdx = (L, x, y) => y * (L.w + 1) + x;
const ehIdx = (L, x, y) => y * L.w + x;
export function getEdge(L, x, y, d) {
  if (d === 0) return L.ev[evIdx(L, x + 1, y)];
  if (d === 2) return L.ev[evIdx(L, x, y)];
  if (d === 1) return L.eh[ehIdx(L, x, y + 1)];
  return L.eh[ehIdx(L, x, y)];
}
export function setEdge(L, x, y, d, v) {
  if (d === 0) L.ev[evIdx(L, x + 1, y)] = v;
  else if (d === 2) L.ev[evIdx(L, x, y)] = v;
  else if (d === 1) L.eh[ehIdx(L, x, y + 1)] = v;
  else L.eh[ehIdx(L, x, y)] = v;
}
const inside = (L, x, y) => x >= 0 && y >= 0 && x < L.w && y < L.h;
const clone = (L) => JSON.parse(JSON.stringify(L));

function occupancy(L) {
  const occ = new Map();
  L.emitters.forEach((e, i) => occ.set(e.y * L.w + e.x, ['e', i]));
  L.receivers.forEach((r, i) => occ.set(r.y * L.w + r.x, ['r', i]));
  L.sockets.forEach((s, i) => occ.set(s.y * L.w + s.x, ['s', i]));
  return occ;
}
function freeCells(L, { allowStartExit = false } = {}) {
  const occ = occupancy(L);
  const out = [];
  for (let y = 0; y < L.h; y++) {
    for (let x = 0; x < L.w; x++) {
      const c = y * L.w + x;
      if (occ.has(c)) continue;
      if (!allowStartExit && ((x === L.start.x && y === L.start.y) || (x === L.exit.x && y === L.exit.y))) continue;
      out.push({ x, y });
    }
  }
  return out;
}

/** Room-boundary edges (between two different rooms), as {x,y,d} with d in {0,1}. */
function boundaryEdges(L) {
  const R = L.meta.roomOf;
  const out = [];
  for (let y = 0; y < L.h; y++) {
    for (let x = 0; x < L.w; x++) {
      for (let d = 0; d < 2; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (!inside(L, nx, ny)) continue;
        const a = R[y * L.w + x];
        const b = R[ny * L.w + nx];
        if (a !== b) out.push({ x, y, d, a: Math.min(a, b), b: Math.max(a, b) });
      }
    }
  }
  return out;
}

/** Every floor cell must be reachable when all doors stand open, and nothing may be sealed in. */
function structOK(L) {
  const { w, h } = L;
  const occ = occupancy(L);
  const solid = (c) => {
    const o = occ.get(c);
    return o && o[0] !== 's';
  };
  const sc = L.start.y * w + L.start.x;
  const xc = L.exit.y * w + L.exit.x;
  if (sc === xc || solid(sc) || solid(xc) || occ.has(xc) || occ.has(sc)) return false;
  const seen = new Uint8Array(w * h);
  const stack = [sc];
  seen[sc] = 1;
  let count = 1;
  while (stack.length) {
    const c = stack.pop();
    const x = c % w;
    const y = (c / w) | 0;
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d];
      const ny = y + DY[d];
      if (!inside(L, nx, ny)) continue;
      const e = getEdge(L, x, y, d);
      if (e === E_WALL || e === E_GLASS) continue;
      const nc = ny * w + nx;
      if (seen[nc] || solid(nc)) continue;
      seen[nc] = 1;
      count++;
      stack.push(nc);
    }
  }
  let floor = 0;
  for (let c = 0; c < w * h; c++) if (!solid(c)) floor++;
  if (count !== floor) return false;
  // every source drives exactly one gate; every gate has a source
  const used = new Set();
  for (const g of L.gates) {
    if (!g.src.length) return false;
    for (const [t, i] of g.src) {
      const k = t + i;
      if (used.has(k)) return false;
      used.add(k);
      if (t === 'p' && !(L.sockets[i] && L.sockets[i].p)) return false;
      if (t === 'r' && !L.receivers[i]) return false;
    }
  }
  const sockUsed = new Set();
  for (const it of L.items) {
    if (sockUsed.has(it.s) || !L.sockets[it.s]) return false;
    sockUsed.add(it.s);
  }
  return true;
}

// ---------------------------------------------------------------- removal helpers (keep indices consistent)
function removeGate(L, g, replaceWith) {
  for (let i = 0; i < L.ev.length; i++) {
    if (L.ev[i] === E_GATE + g) L.ev[i] = replaceWith;
    else if (L.ev[i] > E_GATE + g) L.ev[i]--;
  }
  for (let i = 0; i < L.eh.length; i++) {
    if (L.eh[i] === E_GATE + g) L.eh[i] = replaceWith;
    else if (L.eh[i] > E_GATE + g) L.eh[i]--;
  }
  L.gates.splice(g, 1);
}
function removeReceiver(L, r) {
  L.receivers.splice(r, 1);
  for (const g of L.gates) {
    g.src = g.src.filter(([t, i]) => !(t === 'r' && i === r)).map(([t, i]) => (t === 'r' && i > r ? [t, i - 1] : [t, i]));
  }
}
function removeSocket(L, s) {
  L.sockets.splice(s, 1);
  L.items = L.items.filter((it) => it.s !== s);
  for (const it of L.items) if (it.s > s) it.s--;
  for (const g of L.gates) {
    g.src = g.src.filter(([t, i]) => !(t === 'p' && i === s)).map(([t, i]) => (t === 'p' && i > s ? [t, i - 1] : [t, i]));
  }
}
/** Drop sources nobody listens to and gates with nothing driving them. */
function tidy(L) {
  for (let changed = true; changed; ) {
    changed = false;
    for (let g = L.gates.length - 1; g >= 0; g--) {
      if (!L.gates[g].src.length) {
        removeGate(L, g, E_WALL);
        changed = true;
      }
    }
    const usedR = new Set();
    const usedP = new Set();
    for (const g of L.gates) for (const [t, i] of g.src) (t === 'r' ? usedR : usedP).add(i);
    for (let r = L.receivers.length - 1; r >= 0; r--) {
      if (!usedR.has(r)) {
        removeReceiver(L, r);
        changed = true;
      }
    }
    for (let s = 0; s < L.sockets.length; s++) {
      if (L.sockets[s].p && !usedP.has(s)) {
        L.sockets[s].p = 0;
        changed = true;
      }
    }
  }
  return L;
}

// ---------------------------------------------------------------- base construction
function bsp(rng, w, h, target) {
  const rooms = [{ x0: 0, y0: 0, x1: w, y1: h }];
  while (rooms.length < target) {
    const cand = rooms.filter((r) => r.x1 - r.x0 >= 4 || r.y1 - r.y0 >= 4);
    if (!cand.length) break;
    const r = rng.weighted(cand.map((c) => [c, (c.x1 - c.x0) * (c.y1 - c.y0)]));
    const canX = r.x1 - r.x0 >= 4;
    const canY = r.y1 - r.y0 >= 4;
    let alongX;
    if (canX && canY) alongX = r.x1 - r.x0 === r.y1 - r.y0 ? rng.chance(0.5) : rng.chance(r.x1 - r.x0 > r.y1 - r.y0 ? 0.75 : 0.25);
    else alongX = canX;
    rooms.splice(rooms.indexOf(r), 1);
    if (alongX) {
      const p = rng.range(r.x0 + 2, r.x1 - 2);
      rooms.push({ ...r, x1: p }, { ...r, x0: p });
    } else {
      const p = rng.range(r.y0 + 2, r.y1 - 2);
      rooms.push({ ...r, y1: p }, { ...r, y0: p });
    }
  }
  return rooms;
}

function rayCells(L, x, y, d, occ, punch = null) {
  const out = [];
  for (;;) {
    let e = getEdge(L, x, y, d);
    const nx = x + DX[d];
    const ny = y + DY[d];
    if (!inside(L, nx, ny)) break;
    if (e === E_WALL) {
      if (punch && punch()) {
        setEdge(L, x, y, d, E_GLASS);
        e = E_GLASS;
      } else break;
    }
    const o = occ.get(ny * L.w + nx);
    if (o && o[0] !== 's') break;
    x = nx;
    y = ny;
    out.push({ x, y, sock: o ? o[1] : -1 });
  }
  return out;
}

function baseDraft(rng, p) {
  const [w, h] = rng.pick(p.sizes);
  const rooms = bsp(rng, w, h, rng.range(p.rooms[0], p.rooms[1]));
  const roomOf = new Array(w * h).fill(0);
  rooms.forEach((r, i) => {
    for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) roomOf[y * w + x] = i;
  });
  const L = {
    v: 1,
    w,
    h,
    ev: new Array((w + 1) * h).fill(E_OPEN),
    eh: new Array(w * (h + 1)).fill(E_OPEN),
    emitters: [],
    receivers: [],
    sockets: [],
    items: [],
    gates: [],
    start: { x: 0, y: 0, d: 0 },
    exit: { x: 0, y: 0 },
    meta: { roomOf },
  };
  for (let y = 0; y < h; y++) {
    L.ev[evIdx(L, 0, y)] = E_WALL;
    L.ev[evIdx(L, w, y)] = E_WALL;
  }
  for (let x = 0; x < w; x++) {
    L.eh[ehIdx(L, x, 0)] = E_WALL;
    L.eh[ehIdx(L, x, h)] = E_WALL;
  }
  const bEdges = boundaryEdges(L);
  for (const b of bEdges) setEdge(L, b.x, b.y, b.d, E_WALL);

  // room graph
  const adj = new Map();
  for (const b of bEdges) {
    const k = b.a + '|' + b.b;
    if (!adj.has(k)) adj.set(k, []);
    adj.get(k).push(b);
  }
  const links = [...adj.keys()].map((k) => k.split('|').map(Number));
  rng.shuffle(links);
  const parentOf = rooms.map((_, i) => i);
  const find = (i) => (parentOf[i] === i ? i : (parentOf[i] = find(parentOf[i])));
  const tree = [];
  const extra = [];
  for (const [a, b] of links) {
    if (find(a) !== find(b)) {
      parentOf[find(a)] = find(b);
      tree.push([a, b]);
    } else extra.push([a, b]);
  }
  const doorKinds = [
    ['gate', p.door.gate],
    ['veil', p.door.veil],
    ['open', p.door.open],
  ];
  const gateEdges = [];
  const addDoor = (a, b, kind) => {
    const e = rng.pick(adj.get(a + '|' + b));
    if (kind === 'gate') {
      setEdge(L, e.x, e.y, e.d, E_GATE + L.gates.length);
      L.gates.push({ src: [], any: 0 });
      gateEdges.push(e);
    } else setEdge(L, e.x, e.y, e.d, kind === 'veil' ? E_VEIL : E_OPEN);
  };
  for (const [a, b] of tree) addDoor(a, b, rng.weighted(doorKinds));
  for (const [a, b] of extra) if (rng.chance(p.extraDoor)) addDoor(a, b, rng.weighted(doorKinds));
  if (L.gates.length < p.gates[0] || L.gates.length > p.gates[1]) return null;
  for (const b of bEdges) {
    if (getEdge(L, b.x, b.y, b.d) === E_WALL && rng.chance(p.glass)) setEdge(L, b.x, b.y, b.d, E_GLASS);
  }

  // start and exit: far apart in the room graph
  const graph = rooms.map(() => []);
  for (const [a, b] of tree) {
    graph[a].push(b);
    graph[b].push(a);
  }
  const startRoom = rng.int(rooms.length);
  const dist = rooms.map(() => -1);
  dist[startRoom] = 0;
  const q = [startRoom];
  while (q.length) {
    const r = q.shift();
    for (const n of graph[r]) {
      if (dist[n] < 0) {
        dist[n] = dist[r] + 1;
        q.push(n);
      }
    }
  }
  const far = Math.max(...dist);
  const exitRoom = rng.pick(rooms.map((_, i) => i).filter((i) => dist[i] === far && (far > 0 || i !== startRoom)));
  const cellIn = (ri) => {
    const r = rooms[ri];
    return { x: rng.range(r.x0, r.x1 - 1), y: rng.range(r.y0, r.y1 - 1) };
  };
  L.start = { ...cellIn(startRoom), d: rng.int(4) };
  for (let tries = 0; tries < 20; tries++) {
    L.exit = cellIn(exitRoom);
    if (L.exit.x !== L.start.x || L.exit.y !== L.start.y) break;
  }
  if (L.exit.x === L.start.x && L.exit.y === L.start.y) return null;

  // light network: rays a beam could follow, grown as sockets are added
  const rays = []; // {x,y,d,c}
  const punch = () => rng.chance(p.punch);
  const pickEmitterSpot = () => {
    const cells = freeCells(L);
    rng.shuffle(cells);
    let fallback = null;
    for (const c of cells) {
      const dirs = rng.shuffle([0, 1, 2, 3]);
      for (const d of dirs) {
        const back = (d + 2) % 4;
        const ahead = rayCells(L, c.x, c.y, d, occupancy(L));
        if (ahead.length < 2) continue;
        const be = getEdge(L, c.x, c.y, back);
        if (be === E_WALL || be === E_GLASS) return { ...c, d };
        if (!fallback) fallback = { ...c, d };
      }
    }
    return fallback;
  };
  const addEmitter = () => {
    const spot = pickEmitterSpot();
    if (!spot) return false;
    const c = rng.int(p.colors);
    L.emitters.push({ x: spot.x, y: spot.y, d: spot.d, c });
    rays.push({ x: spot.x, y: spot.y, d: spot.d, c });
    return true;
  };
  const isSE = (c) => (c.x === L.start.x && c.y === L.start.y) || (c.x === L.exit.x && c.y === L.exit.y);
  const addReceiver = () => {
    if (!rays.length || rng.chance(p.newEmitter)) {
      if (L.emitters.length < p.maxEmitters) addEmitter();
    }
    if (!rays.length) return -1;
    for (let attempt = 0; attempt < 12; attempt++) {
      let ray = rng.pick(rays);
      const turns = rng.weighted(p.turns.map((wgt, i) => [i, wgt]));
      const newSockets = [];
      let ok = true;
      const snapshotEv = L.ev.slice();
      const snapshotEh = L.eh.slice();
      const nRays = rays.length;
      for (let t = 0; t <= turns && ok; t++) {
        const cells = rayCells(L, ray.x, ray.y, ray.d, occupancy(L), punch).filter((c) => !isSE(c));
        if (t < turns) {
          const cand = cells.filter((c) => c.sock < 0 || !L.sockets[c.sock].p || rng.chance(0.3));
          if (!cand.length) {
            ok = false;
            break;
          }
          const c = rng.pick(cand);
          if (c.sock < 0) {
            L.sockets.push({ x: c.x, y: c.y, p: 0 });
            newSockets.push(L.sockets.length - 1);
          }
          const nd = (ray.d + (rng.chance(0.5) ? 1 : 3)) % 4;
          rays.push({ x: c.x, y: c.y, d: nd, c: ray.c }, { x: c.x, y: c.y, d: (nd + 2) % 4, c: ray.c });
          ray = { x: c.x, y: c.y, d: nd, c: ray.c };
        } else {
          const cand = cells.filter((c) => c.sock < 0);
          if (!cand.length) {
            ok = false;
            break;
          }
          // prefer the far end of the ray so receivers sit against walls
          const c = rng.chance(0.6) ? cand[cand.length - 1] : rng.pick(cand);
          L.receivers.push({ x: c.x, y: c.y, c: ray.c });
          return L.receivers.length - 1;
        }
      }
      if (!ok) {
        // roll back this attempt
        for (let i = newSockets.length - 1; i >= 0; i--) L.sockets.splice(newSockets[i], 1);
        L.ev = snapshotEv;
        L.eh = snapshotEh;
        rays.length = nRays;
      }
    }
    return -1;
  };

  for (let g = 0; g < L.gates.length; g++) {
    const nSrc = rng.chance(p.and) ? 2 : 1;
    for (let k = 0; k < nSrc; k++) {
      if (rng.chance(p.plateShare)) {
        const cells = freeCells(L);
        if (!cells.length) return null;
        const c = rng.pick(cells);
        L.sockets.push({ x: c.x, y: c.y, p: 1 });
        L.gates[g].src.push(['p', L.sockets.length - 1]);
      } else {
        const r = addReceiver();
        if (r < 0) return null;
        L.gates[g].src.push(['r', r]);
      }
    }
  }

  // spare sockets: prefer cells a beam could cross, so they look purposeful
  const nExtra = rng.range(p.extraSockets[0], p.extraSockets[1]);
  for (let i = 0; i < nExtra; i++) {
    let c = null;
    if (rays.length && rng.chance(0.7)) {
      const ray = rng.pick(rays);
      const cells = rayCells(L, ray.x, ray.y, ray.d, occupancy(L)).filter((k) => k.sock < 0 && !isSE(k));
      if (cells.length) c = rng.pick(cells);
    }
    if (!c) {
      const cells = freeCells(L);
      if (!cells.length) break;
      c = rng.pick(cells);
    }
    L.sockets.push({ x: c.x, y: c.y, p: 0 });
  }

  // items
  const want = [];
  for (let i = rng.range(p.mirrors[0], p.mirrors[1]); i > 0; i--) want.push(T_MIRROR);
  for (let i = rng.range(p.blocks[0], p.blocks[1]); i > 0; i--) want.push(T_BLOCK);
  for (let i = rng.range(p.splits[0], p.splits[1]); i > 0; i--) want.push(T_SPLIT);
  if (!want.length) return null;
  while (L.sockets.length < want.length + 1) {
    const cells = freeCells(L);
    if (!cells.length) return null;
    const c = rng.pick(cells);
    L.sockets.push({ x: c.x, y: c.y, p: 0 });
  }
  const order = rng.shuffle(L.sockets.map((_, i) => i));
  want.forEach((t, i) => L.items.push({ t, s: order[i], r: t === T_BLOCK ? 0 : rng.int(2) }));
  return structOK(L) ? L : null;
}

// ---------------------------------------------------------------- mutation
function mutate(rng, L, p) {
  const kind = rng.weighted([
    ['moveItem', 5],
    ['flipRot', 2],
    ['moveSocket', 4],
    ['swapSrc', L.gates.length > 1 ? 3 : 0],
    ['doorKind', 3],
    ['moveDoor', 3],
    ['glass', 2],
    ['moveEmitter', 2],
    ['moveReceiver', 2],
    ['moveStartExit', 1.5],
    ['itemType', 1.5],
    ['addSocket', L.sockets.length < p.maxSockets ? 1.5 : 0],
    ['dropSocket', 1],
    ['recolour', p.colors > 1 ? 1 : 0],
    ['addGate', L.gates.length < p.gates[1] ? 2 : 0],
    ['addItem', L.items.length < p.maxItems ? 1 : 0],
    ['dropItem', L.items.length > 1 ? 0.7 : 0],
    ['andSrc', p.and > 0 ? 0.6 : 0],
  ]);
  switch (kind) {
    case 'moveItem': {
      const it = rng.pick(L.items);
      const taken = new Set(L.items.map((i) => i.s));
      const free = L.sockets.map((_, i) => i).filter((i) => !taken.has(i));
      if (!free.length) return false;
      it.s = rng.pick(free);
      return true;
    }
    case 'flipRot': {
      const c = L.items.filter((i) => i.t !== T_BLOCK);
      if (!c.length) return false;
      rng.pick(c).r ^= 1;
      return true;
    }
    case 'moveSocket': {
      const cells = freeCells(L);
      if (!cells.length || !L.sockets.length) return false;
      const s = rng.pick(L.sockets);
      const c = rng.pick(cells);
      s.x = c.x;
      s.y = c.y;
      return true;
    }
    case 'swapSrc': {
      const a = rng.int(L.gates.length);
      let b = rng.int(L.gates.length - 1);
      if (b >= a) b++;
      const ia = rng.int(L.gates[a].src.length);
      const ib = rng.int(L.gates[b].src.length);
      const t = L.gates[a].src[ia];
      L.gates[a].src[ia] = L.gates[b].src[ib];
      L.gates[b].src[ib] = t;
      return true;
    }
    case 'doorKind': {
      // veil <-> open <-> wall on a room boundary (gates keep their wiring)
      const edges = boundaryEdges(L).filter((b) => getEdge(L, b.x, b.y, b.d) < E_GATE);
      if (!edges.length) return false;
      const b = rng.pick(edges);
      const cur = getEdge(L, b.x, b.y, b.d);
      const opts = [E_WALL, E_GLASS, E_VEIL, E_OPEN].filter((v) => v !== cur && (v !== E_VEIL || p.door.veil > 0) && (v !== E_GLASS || p.glass > 0 || p.punch > 0));
      setEdge(L, b.x, b.y, b.d, rng.weighted(opts.map((v) => [v, v === E_OPEN ? 0.4 : 1])));
      return true;
    }
    case 'moveDoor': {
      const edges = boundaryEdges(L);
      const doors = edges.filter((b) => getEdge(L, b.x, b.y, b.d) >= E_GATE || getEdge(L, b.x, b.y, b.d) === E_VEIL);
      if (!doors.length) return false;
      const door = rng.pick(doors);
      const spots = edges.filter((b) => getEdge(L, b.x, b.y, b.d) === E_WALL);
      if (!spots.length) return false;
      const to = rng.pick(spots);
      const v = getEdge(L, door.x, door.y, door.d);
      setEdge(L, door.x, door.y, door.d, E_WALL);
      setEdge(L, to.x, to.y, to.d, v);
      return true;
    }
    case 'glass': {
      const edges = boundaryEdges(L).filter((b) => {
        const v = getEdge(L, b.x, b.y, b.d);
        return v === E_WALL || v === E_GLASS;
      });
      if (!edges.length) return false;
      const b = rng.pick(edges);
      setEdge(L, b.x, b.y, b.d, getEdge(L, b.x, b.y, b.d) === E_WALL ? E_GLASS : E_WALL);
      return true;
    }
    case 'moveEmitter': {
      if (!L.emitters.length) return false;
      const e = rng.pick(L.emitters);
      if (rng.chance(0.35)) {
        e.d = rng.int(4);
        return true;
      }
      const cells = freeCells(L);
      if (!cells.length) return false;
      const c = rng.pick(cells);
      e.x = c.x;
      e.y = c.y;
      if (rng.chance(0.5)) e.d = rng.int(4);
      return true;
    }
    case 'moveReceiver': {
      if (!L.receivers.length) return false;
      const cells = freeCells(L);
      if (!cells.length) return false;
      const r = rng.pick(L.receivers);
      const c = rng.pick(cells);
      r.x = c.x;
      r.y = c.y;
      return true;
    }
    case 'moveStartExit': {
      const cells = freeCells(L);
      if (!cells.length) return false;
      const c = rng.pick(cells);
      const t = rng.chance(0.5) ? L.start : L.exit;
      t.x = c.x;
      t.y = c.y;
      return true;
    }
    case 'itemType': {
      const it = rng.pick(L.items);
      const opts = [T_MIRROR, T_BLOCK];
      if (p.splits[1] > 0) opts.push(T_SPLIT);
      const t = rng.pick(opts.filter((o) => o !== it.t));
      if (t === T_SPLIT && L.items.filter((i) => i.t === T_SPLIT).length >= p.splits[1]) return false;
      it.t = t;
      it.r = t === T_BLOCK ? 0 : rng.int(2);
      return true;
    }
    case 'addSocket': {
      const cells = freeCells(L);
      if (!cells.length) return false;
      const c = rng.pick(cells);
      L.sockets.push({ x: c.x, y: c.y, p: 0 });
      return true;
    }
    case 'dropSocket': {
      const taken = new Set(L.items.map((i) => i.s));
      const cand = L.sockets.map((s, i) => i).filter((i) => !taken.has(i) && !L.sockets[i].p);
      if (!cand.length || L.sockets.length <= L.items.length + 1) return false;
      removeSocket(L, rng.pick(cand));
      return true;
    }
    case 'recolour': {
      const t = rng.chance(0.5) ? L.emitters : L.receivers;
      if (!t.length) return false;
      rng.pick(t).c = rng.int(p.colors);
      return true;
    }
    case 'addGate': {
      // turn a doorway (or a stretch of wall) between two rooms into a gate with a fresh trigger
      const edges = boundaryEdges(L).filter((b) => getEdge(L, b.x, b.y, b.d) < E_GATE);
      if (!edges.length) return false;
      const doors = edges.filter((b) => {
        const v = getEdge(L, b.x, b.y, b.d);
        return v === E_OPEN || v === E_VEIL;
      });
      const b = doors.length && rng.chance(0.7) ? rng.pick(doors) : rng.pick(edges);
      const src = newSource(rng, L, p);
      if (!src) return false;
      setEdge(L, b.x, b.y, b.d, E_GATE + L.gates.length);
      L.gates.push({ src: [src], any: 0 });
      return true;
    }
    case 'andSrc': {
      const cand = L.gates.filter((g) => g.src.length === 1);
      if (!cand.length) return false;
      const src = newSource(rng, L, p);
      if (!src) return false;
      rng.pick(cand).src.push(src);
      return true;
    }
    case 'addItem': {
      const taken = new Set(L.items.map((i) => i.s));
      let free = L.sockets.map((_, i) => i).filter((i) => !taken.has(i));
      if (free.length < 2) {
        const cells = freeCells(L);
        if (!cells.length || L.sockets.length >= p.maxSockets) return false;
        const c = rng.pick(cells);
        L.sockets.push({ x: c.x, y: c.y, p: 0 });
        free = [L.sockets.length - 1];
      }
      const opts = [];
      if (L.items.filter((i) => i.t === T_MIRROR).length < p.mirrors[1]) opts.push(T_MIRROR);
      if (L.items.filter((i) => i.t === T_BLOCK).length < p.blocks[1]) opts.push(T_BLOCK);
      if (L.items.filter((i) => i.t === T_SPLIT).length < p.splits[1]) opts.push(T_SPLIT);
      if (!opts.length) return false;
      const t = rng.pick(opts);
      L.items.push({ t, s: rng.pick(free), r: t === T_BLOCK ? 0 : rng.int(2) });
      return true;
    }
    case 'dropItem': {
      L.items.splice(rng.int(L.items.length), 1);
      return true;
    }
  }
  return false;
}

/** Create a new plate or receiver that a gate can listen to. */
function newSource(rng, L, p) {
  const cells = freeCells(L);
  if (!cells.length) return null;
  const c = rng.pick(cells);
  if (!L.emitters.length || rng.chance(p.plateShare)) {
    if (L.sockets.length >= p.maxSockets) return null;
    L.sockets.push({ x: c.x, y: c.y, p: 1 });
    return ['p', L.sockets.length - 1];
  }
  L.receivers.push({ x: c.x, y: c.y, c: rng.pick(L.emitters).c });
  return ['r', L.receivers.length - 1];
}

// ---------------------------------------------------------------- critic
function judge(L, p) {
  if (!structOK(L)) return null;
  const P = prepare(L);
  const t0 = p.debug ? performance.now() : 0;
  const sol = solve(P, { maxStates: p.maxStates });
  if (p.debug) {
    p.debug.judges++;
    p.debug.judgeMs += performance.now() - t0;
  }
  if (!sol.solvable || sol.capped || sol.unstable) return null;
  const m = analyse(P, sol);
  return { L, sol, m };
}

function fitness(j, p) {
  const { m, L } = j;
  const [lo, hi] = p.band;
  const mid = (lo + hi) / 2;
  let f = -Math.abs(m.score - mid);
  if (m.score >= lo && m.score <= hi) f += 4;
  f -= 1.5 * (L.items.length - m.itemsUsed); // every item should matter
  f -= 0.8 * (L.gates.length - m.gatesUsed);
  f += Math.min(m.undo, p.wantUndo ?? 0) * 0.8;
  if (p.maxActions && m.actions > p.maxActions) f -= 2 * (m.actions - p.maxActions);
  if (p.needBeam && !L.gates.some((g) => g.src.some(([t]) => t === 'r'))) f -= 3;
  if (p.needPlate && !L.gates.some((g) => g.src.some(([t]) => t === 'p'))) f -= 3;
  return f;
}

/** Remove whatever the shortest solution does not depend on. */
function prune(j, p) {
  let cur = j;
  const attempt = (edit) => {
    const L2 = clone(cur.L);
    if (edit(L2) === false) return false;
    tidy(L2);
    const j2 = judge(L2, p);
    if (!j2 || j2.sol.length !== cur.sol.length) return false;
    cur = j2;
    return true;
  };
  for (let again = true; again; ) {
    again = false;
    for (let g = cur.L.gates.length - 1; g >= 0; g--) {
      if (attempt((L) => removeGate(L, g, E_WALL)) || attempt((L) => removeGate(L, g, E_OPEN))) again = true;
    }
    for (let i = cur.L.items.length - 1; i >= 0; i--) {
      if (cur.L.items.length > 1 && attempt((L) => void L.items.splice(i, 1))) again = true;
    }
    for (let e = cur.L.emitters.length - 1; e >= 0; e--) {
      if (attempt((L) => void L.emitters.splice(e, 1))) again = true;
    }
    for (const b of boundaryEdges(cur.L)) {
      const v = getEdge(cur.L, b.x, b.y, b.d);
      if (v === E_VEIL) {
        if (attempt((L) => setEdge(L, b.x, b.y, b.d, E_WALL)) || attempt((L) => setEdge(L, b.x, b.y, b.d, E_OPEN))) again = true;
      } else if (v === E_GLASS && !(p.keepGlass && (b.x * 7 + b.y * 3 + b.d) % 3 === 0)) {
        if (attempt((L) => setEdge(L, b.x, b.y, b.d, E_WALL))) again = true;
      }
    }
    let spare = 0;
    for (let s = cur.L.sockets.length - 1; s >= 0; s--) {
      const sk = cur.L.sockets[s];
      if (sk.p || cur.L.items.some((it) => it.s === s)) continue;
      if (spare < p.decoys) {
        // keep a few plausible-but-unneeded sockets on harder courts
        const L2 = clone(cur.L);
        removeSocket(L2, s);
        const j2 = judge(L2, p);
        if (j2 && j2.sol.length === cur.sol.length) {
          spare++;
          continue;
        }
        continue;
      }
      if (cur.L.sockets.length > cur.L.items.length + 1 && attempt((L) => removeSocket(L, s))) again = true;
    }
  }
  return cur;
}

function acceptable(j, p) {
  const { m, L } = j;
  let why = null;
  if (m.score < p.band[0]) why = 'low';
  else if (m.score > p.band[1]) why = 'high';
  else if (m.itemsUsed < L.items.length) why = 'items';
  else if (m.gatesUsed < L.gates.length) why = 'gates';
  else if (L.gates.length < 1) why = 'nogate';
  else if (p.minUndo && m.undo < p.minUndo) why = 'undo';
  else if (p.maxActions && m.actions > p.maxActions) why = 'long';
  else if (p.needBeam && !L.gates.some((g) => g.src.some(([t]) => t === 'r'))) why = 'nobeam';
  else if (p.needPlate && !L.gates.some((g) => g.src.some(([t]) => t === 'p'))) why = 'noplate';
  if (why && p.debug) p.debug.pruneFail[why] = (p.debug.pruneFail[why] || 0) + 1;
  return !why;
}

/**
 * Try to produce one court in the band described by `p`.
 * Returns { level, metrics, sol } or null if this attempt did not work out.
 *
 * Search: sample many cheap drafts, keep the most promising one, then anneal it
 * with small mutations, asking the solver after every change. Whenever the court
 * is inside the band it is pruned and, if still inside, returned.
 */
export function generate(rng, p) {
  let cur = null;
  let curF = -Infinity;
  for (let i = 0; i < p.drafts; i++) {
    const L = baseDraft(rng, p);
    if (!L) continue;
    tidy(L);
    const j = judge(L, p);
    if (!j) continue;
    const f = fitness(j, p);
    if (f > curF) {
      cur = j;
      curF = f;
    }
  }
  if (!cur) {
    if (p.debug) p.debug.noSolve++;
    return null;
  }
  const inBand = (j) => j.m.score >= p.band[0] && j.m.score <= p.band[1];
  const finish = (j) => {
    const done = prune(j, p);
    if (!acceptable(done, p)) {
      // Pruning stripped padding and the court fell just under the band: carry on from
      // the tidy version so later mutations add real difficulty rather than clutter.
      if (done.m.score < p.band[0] && done.m.score > p.band[0] - 5) {
        cur = done;
        curF = fitness(done, p);
      }
      return null;
    }
    const level = clone(done.L);
    delete level.meta;
    // face the player toward the middle of the court
    const cx = level.w / 2 - (level.start.x + 0.5);
    const cy = level.h / 2 - (level.start.y + 0.5);
    level.start.d = Math.abs(cx) > Math.abs(cy) ? (cx > 0 ? 0 : 2) : cy > 0 ? 1 : 3;
    if (p.debug) p.debug.ok++;
    return { level, metrics: done.m, sol: done.sol };
  };
  if (inBand(cur)) {
    const out = finish(cur);
    if (out) return out;
  }
  let best = cur;
  let bestF = curF;
  let lastTry = -99;
  for (let i = 0; i < p.climb; i++) {
    const T = 0.9 * (1 - i / p.climb) + 0.05;
    const L2 = clone(cur.L);
    const n = 1 + (rng.chance(0.3) ? 1 : 0);
    let changed = false;
    for (let k = 0; k < n; k++) changed = mutate(rng, L2, p) || changed;
    if (!changed) continue;
    tidy(L2);
    const j2 = judge(L2, p);
    if (!j2) continue;
    const f2 = fitness(j2, p);
    if (f2 >= curF || rng.next() < Math.exp((f2 - curF) / T)) {
      const improved = f2 > curF;
      cur = j2;
      curF = f2;
      if (f2 > bestF) {
        best = j2;
        bestF = f2;
      }
      if (inBand(cur) && (improved || i - lastTry > 30) && i - lastTry > 6) {
        lastTry = i;
        const out = finish(cur);
        if (out) return out;
      }
    }
    // fell far behind the best seen: go back to it
    if (curF < bestF - 6) {
      cur = best;
      curF = bestF;
    }
  }
  const out = inBand(best) ? finish(best) : null;
  if (!out && p.debug) {
    p.debug.climbFail++;
    p.debug.bestScores.push(best.m.score);
  }
  return out;
}

/** Parameter sets by difficulty class. The ladder in tools/forge.js maps slots onto these. */
export function params(cls, band) {
  const base = {
    band,
    door: { gate: 1, veil: 0, open: 0 },
    extraDoor: 0,
    glass: 0,
    punch: 0,
    and: 0,
    plateShare: 0.5,
    newEmitter: 0.6,
    maxEmitters: 1,
    turns: [0.1, 1, 0],
    colors: 1,
    mirrors: [1, 1],
    blocks: [0, 0],
    splits: [0, 0],
    extraSockets: [0, 1],
    maxSockets: 4,
    decoys: 0,
    climb: 40,
    drafts: 40,
    maxItems: 2,
    maxStates: 20000,
    keepGlass: false,
  };
  const C = [
    // 0: first steps — one idea, one or two objects
    { sizes: [[4, 4], [5, 4], [5, 5]], rooms: [2, 2], gates: [1, 1], mirrors: [0, 1], blocks: [0, 1], plateShare: 0.5, maxActions: 5 },
    // 1: two ideas chained
    { sizes: [[5, 5], [6, 5]], rooms: [2, 3], gates: [1, 2], mirrors: [1, 1], blocks: [0, 1], extraSockets: [0, 2], maxSockets: 5, glass: 0.15, punch: 0.3, climb: 80, drafts: 80, maxActions: 7 },
    // 2: three rooms, scarce objects
    { sizes: [[6, 5], [6, 6]], rooms: [3, 3], gates: [2, 3], mirrors: [1, 2], blocks: [1, 1], extraSockets: [1, 2], maxSockets: 6, glass: 0.15, punch: 0.4, door: { gate: 1, veil: 0.25, open: 0.1 }, extraDoor: 0.3, turns: [0.15, 1, 0.3], maxEmitters: 2, colors: 2, climb: 160, drafts: 150, maxItems: 3, maxActions: 9, needBeam: true },
    // 3: veils, windows, order matters
    { sizes: [[6, 6], [7, 6]], rooms: [3, 4], gates: [2, 4], mirrors: [1, 2], blocks: [1, 2], extraSockets: [1, 3], maxSockets: 7, glass: 0.2, punch: 0.45, door: { gate: 1, veil: 0.35, open: 0.1 }, extraDoor: 0.4, and: 0.15, turns: [0.15, 1, 0.4], maxEmitters: 2, colors: 2, climb: 300, drafts: 250, maxItems: 4, decoys: 1, wantUndo: 2, maxActions: 11, needBeam: true, needPlate: true },
    // 4: long chains
    { sizes: [[7, 6], [7, 7]], rooms: [4, 5], gates: [3, 5], mirrors: [1, 2], blocks: [1, 2], splits: [0, 1], extraSockets: [2, 3], maxSockets: 8, glass: 0.2, punch: 0.5, door: { gate: 1, veil: 0.35, open: 0.08 }, extraDoor: 0.5, and: 0.2, turns: [0.15, 1, 0.5], maxEmitters: 2, colors: 2, climb: 500, drafts: 400, maxItems: 4, decoys: 1, wantUndo: 3, maxStates: 30000, maxActions: 13, needBeam: true, needPlate: true },
    // 5: summit
    { sizes: [[7, 7], [8, 7]], rooms: [4, 6], gates: [4, 6], mirrors: [2, 2], blocks: [1, 2], splits: [0, 1], extraSockets: [2, 4], maxSockets: 9, glass: 0.22, punch: 0.5, door: { gate: 1, veil: 0.4, open: 0.06 }, extraDoor: 0.55, and: 0.25, turns: [0.1, 1, 0.6], maxEmitters: 3, colors: 3, climb: 600, drafts: 400, maxItems: 4, decoys: 2, wantUndo: 4, maxStates: 30000, maxActions: 15, needBeam: true, needPlate: true },
  ];
  return { ...base, ...C[cls] };
}

export const _internals = { baseDraft, judge, tidy, mutate, prune, fitness, structOK };
