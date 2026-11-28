// Referee for hand-designed courts. It never designs anything: it tells the designer
// the truth about a court they drew.
//
//   node tools/level-check.js path/to/court.js        full report for one court
//   node tools/level-check.js --all path/to/dir       one line per court
//
// A court file is an ES module:
//   import { court } from '<repo>/shared/build.js';
//   export const meta = { name: 'Doorstop', idea: 'one sentence', station: 6 };
//   const c = court(7, 3); ...; export default c.done();

import { readdirSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { prepare, replay, E_OPEN, E_WALL, E_GLASS, E_VEIL, E_GATE, T_BLOCK, T_MIRROR, DX, DY } from '../shared/logic.js';
import { solve, analyse } from '../shared/solver.js';
import { ascii, describeLinks } from '../shared/level.js';
import { LADDER } from '../shared/ladder.js';
import { Sim } from '../shared/sim.js';
import { runBot } from '../shared/bot.js';

const NAME = ['mirror', 'block', 'splitter'];
const clone = (L) => JSON.parse(JSON.stringify(L));

function edge(L, x, y, d) {
  if (d === 0) return L.ev[y * (L.w + 1) + x + 1];
  if (d === 2) return L.ev[y * (L.w + 1) + x];
  if (d === 1) return L.eh[(y + 1) * L.w + x];
  return L.eh[y * L.w + x];
}

/** Things that are simply wrong, and things a careful architect would avoid. */
function lint(L) {
  const errors = [];
  const warnings = [];
  const { w, h } = L;
  const solid = new Set([...L.emitters, ...L.receivers].map((o) => o.y * w + o.x));
  // 1. every floor tile reachable once all doors stand open
  const seen = new Set([L.start.y * w + L.start.x]);
  const stack = [...seen];
  while (stack.length) {
    const c = stack.pop();
    const x = c % w;
    const y = (c / w) | 0;
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d];
      const ny = y + DY[d];
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const e = edge(L, x, y, d);
      if (e === E_WALL || e === E_GLASS) continue;
      const k = ny * w + nx;
      if (seen.has(k) || solid.has(k)) continue;
      seen.add(k);
      stack.push(k);
    }
  }
  for (let c = 0; c < w * h; c++) {
    if (!solid.has(c) && !seen.has(c)) {
      errors.push(`tile (${c % w},${(c / w) | 0}) can never be reached: no sealed pockets, please`);
      break;
    }
  }
  // 2. sources and gates
  const used = new Set();
  for (const g of L.gates) for (const [t, i] of g.src) used.add(t + i);
  L.receivers.forEach((r, i) => !used.has('r' + i) && errors.push(`receiver at (${r.x},${r.y}) opens nothing`));
  L.sockets.forEach((s, i) => s.p && !used.has('p' + i) && errors.push(`plate at (${s.x},${s.y}) opens nothing`));
  // 3. emitters must have somewhere to shine
  for (const e of L.emitters) {
    const k = edge(L, e.x, e.y, e.d);
    const nx = e.x + DX[e.d];
    const ny = e.y + DY[e.d];
    if (k === E_WALL || nx < 0 || ny < 0 || nx >= w || ny >= h) errors.push(`emitter at (${e.x},${e.y}) shines straight into a wall`);
    const back = edge(L, e.x, e.y, (e.d + 2) % 4);
    if (back !== E_WALL && back !== E_GLASS) warnings.push(`emitter at (${e.x},${e.y}) has no wall behind it (instruments look best backed against a wall)`);
  }
  // 4. doorways must not open onto an instrument bed
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let d = 0; d < 2; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (nx >= w || ny >= h) continue;
        const e = edge(L, x, y, d);
        if ((e >= E_GATE || e === E_VEIL) && (solid.has(y * w + x) || solid.has(ny * w + nx))) {
          errors.push(`the ${e === E_VEIL ? 'veil' : 'gate'} between (${x},${y}) and (${nx},${ny}) opens onto an emitter/receiver tile, which cannot be walked on`);
        }
      }
    }
  }
  // 5. architecture: every stretch of wall, glass, veil or gate must join other structure at both ends
  const vdeg = new Map(); // vertex -> number of structural edges touching it
  const bump = (vx, vy) => vdeg.set(vx + ',' + vy, (vdeg.get(vx + ',' + vy) || 0) + 1);
  const all = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x <= w; x++) {
      const e = L.ev[y * (w + 1) + x];
      if (e !== E_OPEN) {
        bump(x, y);
        bump(x, y + 1);
        all.push({ e, a: [x, y], b: [x, y + 1], where: `between columns ${x - 1} and ${x}, row ${y}`, interior: x > 0 && x < w });
      }
    }
  }
  for (let y = 0; y <= h; y++) {
    for (let x = 0; x < w; x++) {
      const e = L.eh[y * w + x];
      if (e !== E_OPEN) {
        bump(x, y);
        bump(x + 1, y);
        all.push({ e, a: [x, y], b: [x + 1, y], where: `between rows ${y - 1} and ${y}, column ${x}`, interior: y > 0 && y < h });
      }
    }
  }
  for (const s of all) {
    if (!s.interior) continue;
    const loose = [s.a, s.b].filter(([vx, vy]) => vdeg.get(vx + ',' + vy) < 2);
    if (!loose.length) continue;
    const what = s.e === E_WALL ? 'wall' : s.e === E_GLASS ? 'glass' : s.e === E_VEIL ? 'veil' : 'gate';
    if (s.e === E_WALL) warnings.push(`wall ${s.where} ends in open floor (a free-standing wall end; fine if deliberate, but keep the architecture tidy)`);
    else errors.push(`${what} ${s.where} is not framed: one end stands in open floor. Doors and panes must sit in a wall line`);
  }
  // 6. keep courts legible
  if (L.items.length > 4) errors.push('more than 4 objects: too much to hold in your head');
  if (L.sockets.length > 10) errors.push('more than 10 sockets');
  if (L.gates.length > 6) errors.push('more than 6 gates');
  if (L.w * L.h > 81) warnings.push('court is larger than 9x9 tiles: long walks');
  const taken = new Set(L.items.map((i) => i.s));
  const spare = L.sockets.filter((s, i) => !s.p && !taken.has(i)).length;
  if (!L.sockets.some((s, i) => !taken.has(i))) errors.push('no empty socket anywhere: nothing can ever be put down');
  void spare;
  return { errors, warnings };
}

// ---- small edits used to test whether each part of the court matters
function removeGate(L, g, replaceWith) {
  for (const arr of [L.ev, L.eh]) {
    for (let i = 0; i < arr.length; i++) {
      if (arr[i] === E_GATE + g) arr[i] = replaceWith;
      else if (arr[i] > E_GATE + g) arr[i]--;
    }
  }
  L.gates.splice(g, 1);
}
function removeSocket(L, s) {
  L.sockets.splice(s, 1);
  L.items = L.items.filter((it) => it.s !== s);
  for (const it of L.items) if (it.s > s) it.s--;
  for (const g of L.gates) g.src = g.src.filter(([t, i]) => !(t === 'p' && i === s)).map(([t, i]) => (t === 'p' && i > s ? [t, i - 1] : [t, i]));
}
const lengthOf = (L) => {
  try {
    if (L.gates.some((g) => !g.src.length)) return -2;
    const r = solve(prepare(L), { maxStates: 400000 });
    return r.solvable ? r.length : -1;
  } catch {
    return -2;
  }
};

function necessity(L, base) {
  const notes = [];
  L.items.forEach((it, i) => {
    const s = L.sockets[it.s];
    const L2 = clone(L);
    L2.items.splice(i, 1);
    if (L2.items.length && lengthOf(L2) === base) notes.push(`the ${NAME[it.t]} at (${s.x},${s.y}) is never needed`);
  });
  const taken = new Set(L.items.map((i) => i.s));
  L.sockets.forEach((s, i) => {
    if (s.p || taken.has(i)) return;
    const L2 = clone(L);
    removeSocket(L2, i);
    const len = lengthOf(L2);
    if (len === base) notes.push(`the empty socket at (${s.x},${s.y}) is never needed (a decoy)`);
  });
  L.gates.forEach((g, i) => {
    const asWall = clone(L);
    removeGate(asWall, i, E_WALL);
    const asOpen = clone(L);
    removeGate(asOpen, i, E_OPEN);
    const letter = String.fromCharCode(65 + i);
    if (lengthOf(asWall) === base) notes.push(`gate ${letter} is never used: the court solves the same with a wall there`);
    else if (lengthOf(asOpen) === base) notes.push(`gate ${letter} costs nothing: the court solves in the same number of moves with it left open`);
  });
  L.emitters.forEach((e, i) => {
    const L2 = clone(L);
    L2.emitters.splice(i, 1);
    if (lengthOf(L2) === base) notes.push(`the emitter at (${e.x},${e.y}) is never needed`);
  });
  const each = (arr, name) => {
    arr.forEach((v, i) => {
      if (v !== E_GLASS && v !== E_VEIL) return;
      const L2 = clone(L);
      (name === 'ev' ? L2.ev : L2.eh)[i] = E_WALL;
      if (lengthOf(L2) === base) notes.push(`a ${v === E_GLASS ? 'glass pane' : 'veil'} could be plain wall without changing the solution`);
    });
  };
  each(L.ev, 'ev');
  each(L.eh, 'eh');
  return [...new Set(notes)];
}

function deadEnds(P) {
  const r = solve(P, { full: true, graph: true, maxStates: 400000 });
  if (r.capped || !r.graph) return null;
  const n = r.states;
  const rev = Array.from({ length: n }, () => []);
  for (let i = 0; i < r.graph.from.length; i++) rev[r.graph.to[i]].push(r.graph.from[i]);
  const ok = new Uint8Array(n);
  const stack = [...r.graph.goals];
  for (const g of stack) ok[g] = 1;
  while (stack.length) {
    const c = stack.pop();
    for (const p of rev[c]) {
      if (!ok[p]) {
        ok[p] = 1;
        stack.push(p);
      }
    }
  }
  let dead = 0;
  for (let i = 0; i < n; i++) if (!ok[i]) dead++;
  return { states: n, dead };
}

function stationFor(score) {
  let best = 1;
  let bestD = Infinity;
  LADDER.forEach((s, i) => {
    const mid = (s.band[0] + Math.min(s.band[1], s.band[0] + 2.5)) / 2;
    const d = Math.abs(score - mid);
    if (d < bestD) {
      bestD = d;
      best = i + 1;
    }
  });
  return best;
}

export async function check(file) {
  const mod = await import(pathToFileURL(resolve(file)).href + '?v=' + Date.now());
  const L = mod.default;
  const meta = mod.meta || {};
  const out = { file, meta, L, errors: [], warnings: [], notes: [] };
  if (!L || !L.sockets) {
    out.errors.push('the file must `export default c.done()`');
    return out;
  }
  const li = lint(L);
  out.errors.push(...li.errors);
  out.warnings.push(...li.warnings);
  const P = prepare(L);
  const sol = solve(P, { maxStates: 400000 });
  out.sol = sol;
  if (sol.capped) out.errors.push('state space too large to search: simplify (fewer sockets or objects)');
  else if (!sol.solvable) out.errors.push('UNSOLVABLE: no sequence of moves reaches the exit');
  else if (sol.length === 0) out.errors.push('the exit is reachable without doing anything');
  if (!sol.solvable || sol.length === 0) return out;
  out.m = analyse(P, sol);
  out.station = stationFor(out.m.score);
  // which techniques does it truly demand?
  const noReach = solve(P, { noReach: true, maxStates: 400000 });
  const noStand = solve(P, { noStand: true, maxStates: 400000 });
  out.needsReach = !noReach.solvable ? 'required' : noReach.length > sol.length ? `saves ${noReach.length - sol.length} moves` : 'not needed';
  out.needsStand = !noStand.solvable ? 'required' : noStand.length > sol.length ? `saves ${noStand.length - sol.length} moves` : 'not needed';
  out.notes = necessity(L, sol.length);
  out.dead = deadEnds(P);
  const sim = new Sim(L);
  const run = runBot(sim, sol.steps);
  out.walk = run;
  if (!run.ok || run.faults || !replay(L, sim.log).ok) out.errors.push(`the autopilot could not physically complete it (${run.reason || 'replay rejected'})`);
  return out;
}

function describeSteps(L, P, sol) {
  const st = { at: L.items.map((i) => i.s), carried: -1 };
  const lines = [];
  let n = 0;
  for (const [k, s, stance] of sol.steps) {
    const sk = L.sockets[s];
    const at = `(${sk.x},${sk.y})`;
    if (k === 'on') {
      lines.push(`    · step onto the plate at ${at}`);
      continue;
    }
    if (k === 'off') {
      lines.push(`    · step off the plate at ${at}`);
      continue;
    }
    n++;
    let how = '';
    if (stance < 0) {
      const pl = L.sockets[-1 - stance];
      how = pl === sk ? ' (while standing on it)' : ` (reaching from the plate at (${pl.x},${pl.y}) you are standing on)`;
    } else if (stance !== sk.y * L.w + sk.x) how = ` (reaching from the next tile (${stance % L.w},${(stance / L.w) | 0}))`;
    if (k === 't') {
      const it = st.at.indexOf(s);
      st.at[it] = -1;
      st.carried = it;
      lines.push(`${String(n).padStart(3)}. take the ${NAME[L.items[it].t]} from ${at}${sk.p ? ' [plate]' : ''}${how}`);
    } else if (k === 'p') {
      st.at[st.carried] = s;
      lines.push(`${String(n).padStart(3)}. set the ${NAME[L.items[st.carried].t]} down at ${at}${sk.p ? ' [plate]' : ''}${how}`);
      st.carried = -1;
    } else {
      const it = st.at.indexOf(s);
      lines.push(`${String(n).padStart(3)}. turn the ${NAME[L.items[it].t]} at ${at}${how}`);
    }
  }
  lines.push('     then walk to the exit');
  void P;
  return lines.join('\n');
}

function report(r) {
  const { L, meta } = r;
  console.log(`\n=== ${meta.name || '(unnamed)'}  [${r.file}]`);
  if (meta.idea) console.log(`idea: ${meta.idea}`);
  if (L && L.sockets) {
    const pic = ascii(L).split('\n');
    let head = '   ';
    for (let x = 0; x < L.w; x++) head += ` x${x} `.padEnd(4);
    console.log(head);
    pic.forEach((line, i) => console.log((i % 2 ? `y${(i - 1) / 2}`.padEnd(3) : '   ') + line));
    console.log(describeLinks(L) || '(no gates)');
    console.log(
      'sockets: ' +
        L.sockets
          .map((s, i) => {
            const it = L.items.find((x) => x.s === i);
            return `${i}${s.p ? ' plate' : ''} (${s.x},${s.y})${it ? ' ' + NAME[it.t] + (it.t === T_BLOCK ? '' : it.r ? ' \\' : ' /') : ''}`;
          })
          .join(' | '),
    );
    console.log('legend: @ start  X exit  E>a emitter  (a) receiver  .n. socket  _n_ plate  M mirror  B block  S splitter  ─│ wall  ┄┆ glass  ~≀ veil  A.. gate (closed), a.. (open)');
  }
  if (r.sol && r.sol.solvable && r.m) {
    console.log(`\nSHORTEST SOLUTION: ${r.m.actions} object moves (${r.sol.length} steps counting plate stands)`);
    console.log(describeSteps(L, prepare(L), r.sol));
    console.log(`\ndifficulty score ${r.m.score.toFixed(1)}  → about station ${r.station}${meta.station ? ` (you aimed for ${meta.station})` : ''}`);
    console.log(`times a move undoes earlier progress: ${r.m.undo}   states searched: ${r.sol.states}`);
    console.log(`reaching through a doorway: ${r.needsReach}   standing on a plate: ${r.needsStand}`);
    if (r.dead) console.log(`dead ends: ${r.dead.dead} of ${r.dead.states} reachable situations cannot be finished (${Math.round((100 * r.dead.dead) / r.dead.states)}%); the game warns the player and offers a reset`);
    if (r.walk) console.log(`autopilot walk: ${r.walk.ok ? 'completed in ' + r.walk.seconds.toFixed(0) + 's' : 'FAILED ' + r.walk.reason}`);
  }
  for (const n of r.notes) console.log('NOTE    ' + n);
  for (const w of r.warnings) console.log('WARNING ' + w);
  for (const e of r.errors) console.log('ERROR   ' + e);
  console.log(r.errors.length ? 'VERDICT: FAIL' : r.notes.length ? 'VERDICT: PASS with notes (every NOTE is a part of the court that does not matter: remove it or make it matter)' : 'VERDICT: PASS');
}

const args = process.argv.slice(2);
if (args[0] === '--all') {
  const dir = args[1];
  const files = [];
  const walk = (d) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith('.js') && files.push(join(d, f))));
  walk(dir);
  files.sort();
  console.log('verdict  score station moves undo reach/stand   notes  name');
  for (const f of files) {
    let r;
    try {
      r = await check(f);
    } catch (e) {
      console.log(`CRASH    ${f}: ${e.message}`);
      continue;
    }
    const v = r.errors.length ? 'FAIL ' : r.notes.length ? 'notes' : 'PASS ';
    const m = r.m;
    console.log(
      `${v}   ${m ? m.score.toFixed(1).padStart(5) : '    -'} ${String(r.station ?? '-').padStart(5)}   ${String(m?.actions ?? '-').padStart(3)}   ${String(m?.undo ?? '-').padStart(2)}  ${(r.needsReach === 'required' ? 'R' : '-') + (r.needsStand === 'required' ? 'S' : '-')}            ${String(r.notes.length).padStart(2)}    ${r.meta.name || ''}  [${f.split('/').slice(-2).join('/')}]${r.errors.length ? '  ← ' + r.errors[0] : ''}`,
    );
  }
} else if (args[0]) {
  try {
    report(await check(args[0]));
  } catch (e) {
    console.log('ERROR   ' + e.message);
    console.log('VERDICT: FAIL');
  }
} else {
  console.log('usage: node tools/level-check.js <court.js> | --all <dir>');
}
