// Level utilities: symmetry transforms, recolouring, cloning, ASCII view.
import { E_GATE, E_WALL, E_GLASS, E_VEIL, T_BLOCK, T_MIRROR, T_SPLIT, prepare, evaluate } from './logic.js';

export function cloneLevel(L) {
  return JSON.parse(JSON.stringify(L));
}

/** Mirror the court left-right. */
export function flipX(L) {
  const { w, h } = L;
  const ev = new Array(L.ev.length);
  const eh = new Array(L.eh.length);
  for (let y = 0; y < h; y++) for (let x = 0; x <= w; x++) ev[y * (w + 1) + (w - x)] = L.ev[y * (w + 1) + x];
  for (let y = 0; y <= h; y++) for (let x = 0; x < w; x++) eh[y * w + (w - 1 - x)] = L.eh[y * w + x];
  const fd = (d) => (d === 0 ? 2 : d === 2 ? 0 : d);
  const fx = (o) => ({ ...o, x: w - 1 - o.x });
  return {
    ...L,
    ev,
    eh,
    emitters: L.emitters.map((e) => ({ ...fx(e), d: fd(e.d) })),
    receivers: L.receivers.map(fx),
    sockets: L.sockets.map(fx),
    items: L.items.map((i) => ({ ...i, r: i.t === T_BLOCK ? 0 : (i.r || 0) ^ 1 })),
    start: { ...fx(L.start), d: fd(L.start.d || 0) },
    exit: fx(L.exit),
  };
}

/** Reflect across the main diagonal (swap x and y). */
export function transpose(L) {
  const { w, h } = L;
  const W = h;
  const H = w;
  const ev = new Array((W + 1) * H);
  const eh = new Array(W * (H + 1));
  // old vertical edge (west of cell x,y) -> new horizontal edge (north of cell y,x)
  for (let y = 0; y < h; y++) for (let x = 0; x <= w; x++) eh[x * W + y] = L.ev[y * (w + 1) + x];
  for (let y = 0; y <= h; y++) for (let x = 0; x < w; x++) ev[x * (W + 1) + y] = L.eh[y * w + x];
  const td = (d) => [1, 0, 3, 2][d];
  const t = (o) => ({ ...o, x: o.y, y: o.x });
  return {
    ...L,
    w: W,
    h: H,
    ev,
    eh,
    emitters: L.emitters.map((e) => ({ ...t(e), d: td(e.d) })),
    receivers: L.receivers.map(t),
    sockets: L.sockets.map(t),
    items: L.items.map((i) => ({ ...i })),
    start: { ...t(L.start), d: td(L.start.d || 0) },
    exit: t(L.exit),
  };
}

/** One of the 8 symmetries of the square, k in 0..7. */
export function symmetry(L, k) {
  let out = L;
  if (k & 1) out = flipX(out);
  if (k & 2) out = transpose(out);
  if (k & 4) out = flipX(out);
  return out;
}

/** Permute beam colours. perm[oldColour] = newColour */
export function recolour(L, perm) {
  return {
    ...L,
    emitters: L.emitters.map((e) => ({ ...e, c: perm[e.c] })),
    receivers: L.receivers.map((r) => ({ ...r, c: perm[r.c] })),
  };
}

const ARROW = ['>', 'v', '<', '^'];
const COL = ['a', 'c', 'r'];

/** Text picture of a court (optionally in a given state) for debugging and agent playtests. */
export function ascii(L, st = null, opts = {}) {
  const P = prepare(L);
  const state = st || {
    at: Int8Array.from(L.items.map((i) => i.s)),
    rot: Uint8Array.from(L.items.map((i) => i.r || 0)),
    carried: -1,
    cell: P.startCell,
    onPlate: -1,
  };
  const ev = evaluate(P, state, true);
  const { w, h } = L;
  const beamH = new Map();
  for (const [x0, y0, x1, y1, c] of ev.beams) {
    const cx0 = Math.floor(Math.min(x0, x1));
    const cx1 = Math.floor(Math.max(x0, x1) - 1e-6);
    const cy0 = Math.floor(Math.min(y0, y1));
    const cy1 = Math.floor(Math.max(y0, y1) - 1e-6);
    for (let y = cy0; y <= cy1; y++) for (let x = cx0; x <= cx1; x++) {
      const k = y * w + x;
      const horiz = Math.abs(x1 - x0) > Math.abs(y1 - y0);
      const prev = beamH.get(k);
      beamH.set(k, prev && prev.h !== horiz ? { h: horiz, c, cross: true } : { h: horiz, c });
    }
  }
  const rows = [];
  const edgeCh = (e, horiz) => {
    if (e === 0) return horiz ? '   ' : ' ';
    if (e === E_WALL) return horiz ? '───' : '│';
    if (e === E_GLASS) return horiz ? '┄┄┄' : '┆';
    if (e === E_VEIL) return horiz ? '~~~' : '≀';
    const g = e - E_GATE;
    const ch = String.fromCharCode((ev.open[g] ? 97 : 65) + g);
    return horiz ? ch + ch + ch : ch;
  };
  for (let y = 0; y <= h; y++) {
    let line = '';
    for (let x = 0; x < w; x++) line += '+' + edgeCh(L.eh[y * w + x], true);
    rows.push(line + '+');
    if (y === h) break;
    line = '';
    for (let x = 0; x <= w; x++) {
      line += edgeCh(L.ev[y * (w + 1) + x], false);
      if (x === w) break;
      const c = y * w + x;
      let s = '   ';
      const b = beamH.get(c);
      if (b) s = b.cross ? ' + ' : b.h ? '---' : ' | ';
      if (P.emAt[c] >= 0) {
        const e = L.emitters[P.emAt[c]];
        s = 'E' + ARROW[e.d] + COL[e.c];
      } else if (P.rcAt[c] >= 0) {
        const r = L.receivers[P.rcAt[c]];
        s = (ev.lit[P.rcAt[c]] ? '(*' : '(') + COL[r.c] + (ev.lit[P.rcAt[c]] ? '' : ')');
      } else if (P.sockAt[c] >= 0) {
        const sk = P.sockAt[c];
        const it = ev.sockItem[sk];
        const base = P.sockets[sk].p ? '_' : '.';
        // an empty socket that a beam crosses still shows the beam on either side of its number
        const side = b && !P.sockets[sk].p ? (b.cross ? '+' : b.h ? '-' : '|') : base;
        if (it < 0) s = side + (sk < 10 ? sk : String.fromCharCode(87 + sk)) + side;
        else {
          const t = L.items[it].t;
          const body = t === T_BLOCK ? 'B' : (t === T_MIRROR ? 'M' : 'S') + (state.rot[it] ? '\\' : '/');
          s = (base + body + base).slice(0, 3);
        }
      }
      if (c === P.exitCell) s = s[0] + 'X' + s[2];
      if (c === state.cell && !opts.noPlayer) s = '@' + s.slice(1);
      line += s;
    }
    rows.push(line);
  }
  return rows.join('\n');
}

export function describeLinks(L) {
  return L.gates
    .map((g, i) => {
      const parts = g.src.map(([t, k]) => (t === 'r' ? `receiver#${k}(${COL[L.receivers[k].c]})` : `plate@socket${k}`));
      return `gate ${String.fromCharCode(65 + i)} opens when ${parts.join(g.any ? ' OR ' : ' AND ')}`;
    })
    .join('\n');
}

export { E_GATE, E_WALL, E_GLASS, E_VEIL, T_BLOCK, T_MIRROR, T_SPLIT };
