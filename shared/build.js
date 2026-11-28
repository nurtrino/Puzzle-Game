// Court authoring kit. Every court in the game is drawn by hand with these calls;
// nothing is generated. Coordinates are tiles, x to the east, y to the south,
// (0,0) is the north-west tile. The perimeter wall is added automatically.
//
//   const c = court(7, 5);
//   c.wallE(2, 0, 4);                 // a north-south wall on the EAST side of column 2, rows 0..4
//   const plate = c.plate(1, 2);      // pressure plate (also a socket)
//   c.gateE(2, 2, plate);             // replace one stretch of that wall with a gate the plate opens
//   const shelf = c.socket(0, 0);
//   c.block(shelf);
//   c.start(0, 2, 'E');
//   c.exit(6, 2);
//   export default c.done();

import { E_OPEN, E_WALL, E_GLASS, E_VEIL, E_GATE, T_MIRROR, T_BLOCK, T_SPLIT } from './logic.js';

const DIRS = { E: 0, S: 1, W: 2, N: 3 };
const COLOURS = { amber: 0, cyan: 1, rose: 2 };

export function court(w, h) {
  if (!(w >= 2 && w <= 10 && h >= 2 && h <= 10)) throw new Error('court size must be between 2 and 10 tiles each way');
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
    start: null,
    exit: null,
  };
  for (let y = 0; y < h; y++) {
    L.ev[y * (w + 1)] = E_WALL;
    L.ev[y * (w + 1) + w] = E_WALL;
  }
  for (let x = 0; x < w; x++) {
    L.eh[x] = E_WALL;
    L.eh[h * w + x] = E_WALL;
  }
  const inTile = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < w && y < h;
  const need = (ok, msg) => {
    if (!ok) throw new Error(msg);
  };
  // east edge of tile (x,y): between (x,y) and (x+1,y). Interior only.
  const setE = (x, y, kind) => {
    need(inTile(x, y) && x < w - 1, `east edge of (${x},${y}) is not an interior edge`);
    L.ev[y * (w + 1) + x + 1] = kind;
  };
  // south edge of tile (x,y): between (x,y) and (x,y+1). Interior only.
  const setS = (x, y, kind) => {
    need(inTile(x, y) && y < h - 1, `south edge of (${x},${y}) is not an interior edge`);
    L.eh[(y + 1) * w + x] = kind;
  };
  const occupied = new Map();
  const claim = (x, y, what) => {
    need(inTile(x, y), `${what} at (${x},${y}) is outside the court`);
    const k = y * w + x;
    need(!occupied.has(k), `${what} at (${x},${y}) overlaps ${occupied.get(k)}`);
    occupied.set(k, what);
  };
  const newGate = (sources) => {
    need(sources.length >= 1, 'a gate needs at least one plate or receiver');
    const src = sources.map((s) => {
      need(s && (s.kind === 'plate' || s.kind === 'receiver'), 'gate sources must be values returned by plate() or receiver()');
      need(!s.used, `that ${s.kind} already drives another gate`);
      s.used = true;
      return s.kind === 'plate' ? ['p', s.index] : ['r', s.index];
    });
    L.gates.push({ src, any: 0 });
    return E_GATE + L.gates.length - 1;
  };
  const span = (a, b = a) => {
    const out = [];
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.push(i);
    return out;
  };
  const taken = new Set();
  const put = (type, sock, facing) => {
    need(sock && (sock.kind === 'socket' || sock.kind === 'plate'), 'objects must be placed on a value returned by socket() or plate()');
    need(!taken.has(sock.index), 'two objects on one socket');
    taken.add(sock.index);
    let r = 0;
    if (type !== T_BLOCK) {
      need(facing === '/' || facing === '\\', "mirrors and splitters need a facing: '/' or '\\\\'");
      r = facing === '\\' ? 1 : 0;
    }
    L.items.push({ t: type, s: sock.index, r });
  };

  const api = {
    /** North-south wall on the east side of column x, for rows y0..y1. */
    wallE(x, y0, y1) {
      for (const y of span(y0, y1)) setE(x, y, E_WALL);
      return api;
    },
    /** East-west wall on the south side of row y, for columns x0..x1. */
    wallS(y, x0, x1) {
      for (const x of span(x0, x1)) setS(x, y, E_WALL);
      return api;
    },
    /** Glass: light passes, you and your reach do not. */
    glassE(x, y0, y1) {
      for (const y of span(y0, y1)) setE(x, y, E_GLASS);
      return api;
    },
    glassS(y, x0, x1) {
      for (const x of span(x0, x1)) setS(x, y, E_GLASS);
      return api;
    },
    /** Veil: light passes; you pass only empty-handed; no reaching through. One tile wide. */
    veilE(x, y) {
      setE(x, y, E_VEIL);
      return api;
    },
    veilS(x, y) {
      setS(x, y, E_VEIL);
      return api;
    },
    /** Open doorway in a wall line (removes whatever was on that edge). */
    openE(x, y) {
      setE(x, y, E_OPEN);
      return api;
    },
    openS(x, y) {
      setS(x, y, E_OPEN);
      return api;
    },
    /** Gate on the east edge of (x,y); opens while ALL listed plates/receivers are active. */
    gateE(x, y, ...sources) {
      setE(x, y, newGate(sources));
      return api;
    },
    gateS(x, y, ...sources) {
      setS(x, y, newGate(sources));
      return api;
    },
    /** A brass ring: the only kind of place an object can stand. */
    socket(x, y) {
      claim(x, y, 'socket');
      L.sockets.push({ x, y, p: 0 });
      return { kind: 'socket', index: L.sockets.length - 1 };
    },
    /** A pressure plate (also a socket). Held down by any object or by the player standing on it. */
    plate(x, y) {
      claim(x, y, 'plate');
      L.sockets.push({ x, y, p: 1 });
      return { kind: 'plate', index: L.sockets.length - 1, used: false };
    },
    /** Light source. dir: 'E' | 'S' | 'W' | 'N'. colour: 'amber' | 'cyan' | 'rose'. Fills its tile (not walkable). */
    emitter(x, y, dir, colour = 'amber') {
      need(dir in DIRS, `bad direction ${dir}`);
      need(colour in COLOURS, `bad colour ${colour}`);
      claim(x, y, 'emitter');
      L.emitters.push({ x, y, d: DIRS[dir], c: COLOURS[colour] });
      return api;
    },
    /** Light target. Fills its tile (not walkable). Lit by a beam of its own colour from any side. */
    receiver(x, y, colour = 'amber') {
      need(colour in COLOURS, `bad colour ${colour}`);
      claim(x, y, 'receiver');
      L.receivers.push({ x, y, c: COLOURS[colour] });
      return { kind: 'receiver', index: L.receivers.length - 1, used: false };
    },
    mirror(sock, facing) {
      put(T_MIRROR, sock, facing);
      return api;
    },
    block(sock) {
      put(T_BLOCK, sock);
      return api;
    },
    splitter(sock, facing) {
      put(T_SPLIT, sock, facing);
      return api;
    },
    start(x, y, dir = 'E') {
      need(inTile(x, y) && dir in DIRS, 'bad start');
      L.start = { x, y, d: DIRS[dir] };
      return api;
    },
    exit(x, y) {
      need(inTile(x, y), 'bad exit');
      L.exit = { x, y };
      return api;
    },
    /** Finish and return the court data. */
    done() {
      need(L.start && L.exit, 'a court needs start() and exit()');
      const sk = L.start.y * w + L.start.x;
      const ek = L.exit.y * w + L.exit.x;
      need(!occupied.has(sk), 'the start tile must be empty floor');
      need(!occupied.has(ek), 'the exit tile must be empty floor');
      need(sk !== ek, 'start and exit must differ');
      need(L.items.length >= 1, 'a court needs at least one object');
      return L;
    },
  };
  return api;
}
