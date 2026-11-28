// Text-mode Heliograph for agent playtests. Same rules engine as the 3D game.
//
//   node tools/play-cli.js <session> start <vault.bin> <station 1-24> <variant>
//   node tools/play-cli.js <session> look
//   node tools/play-cli.js <session> take <socket> [from <x>,<y>]
//   node tools/play-cli.js <session> place <socket> [from <x>,<y>]
//   node tools/play-cli.js <session> rotate <socket> [from <x>,<y>]
//   node tools/play-cli.js <session> stand <plate-socket>
//   node tools/play-cli.js <session> off
//   node tools/play-cli.js <session> exit
//   node tools/play-cli.js <session> reset
//   node tools/play-cli.js <session> giveup
//
// State lives in .playtest/<session>.json so each command is a separate process.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { prepare, initialState, evaluate, applyAction, canWalk, socketInReach, isSolved, T_BLOCK, T_MIRROR } from '../shared/logic.js';
import { ascii, describeLinks } from '../shared/level.js';

const [session, cmd, ...rest] = process.argv.slice(2);
if (!session || !cmd) {
  console.log('usage: play-cli.js <session> <command> ...');
  process.exit(1);
}
mkdirSync('.playtest', { recursive: true });
const file = `.playtest/${session}.json`;

const RULES = `
HELIOGRAPH — rules
You are @. Reach the exit X. Coordinates are x,y with 0,0 at the top-left tile.

Edges between tiles:
  ─ │   wall: blocks you, your reach, and light
  ┄ ┆   glass: blocks you and your reach; light passes
  ~ ≀   veil: light passes; YOU pass only with empty hands; you cannot reach through it
  A B.. gate, closed (capital): blocks you, your reach and light
  a b.. gate, open (lower case): passes everything
Tiles:
  E>a   emitter: fires a beam (colour a, c or r) in the arrow direction. Solid.
  (a)   receiver for colour a; shown (*a when lit. Solid.
  .3.   socket 3 (empty; shown -3- or |3| when a beam crosses it). Sockets are the ONLY places objects can be put down.
        Objects never block your walking: you can step around them. A "Sockets:" line under the map lists what is where.
  _3_   socket 3 that is also a pressure plate: pressed while an object sits on it or you stand on it
  M/ M\\  mirror on a socket: turns a beam 90 degrees. "/" sends east<->north, west<->south. "\\" sends east<->south, west<->north. rotate flips it.
  S/ S\\  splitter: the beam goes straight on AND a copy is deflected like a mirror
  B     block: stops a beam
  - | + beam path
Any object on a plate presses it (not only blocks).

What you can do:
  You carry at most one object.
  take N / place N / rotate N act on socket N. You walk there automatically if a route exists.
  You may act on a socket from its own tile, or from an orthogonally adjacent tile when the edge between is
  open floor or an OPEN gate (so you can reach through an open doorway, but not through wall, glass, veil or a closed gate).
  Add "from x,y" to choose which tile you stand on when it matters, e.g.  take 2 from 4,1
  stand N   step onto plate N and stay there (your weight presses it). While you stand on it you can
            still take/place/rotate on the plate's own socket and on sockets in adjacent tiles (same
            edge rule), but you cannot walk anywhere.
  off       step off the plate. You stay in the same tile, and the plate is released unless an object
            sits on it. Any walking command steps off automatically.
  exit      walk to the exit.
  reset     restart this court.
`;

function load() {
  if (!existsSync(file)) {
    console.log('No such session. Use: start <vault> <station> <variant>');
    process.exit(1);
  }
  return JSON.parse(readFileSync(file, 'utf8'));
}
const save = (S) => writeFileSync(file, JSON.stringify(S));

function rebuild(S) {
  const P = prepare(S.level);
  const st = initialState(P);
  let ev = evaluate(P, st);
  for (const a of S.log) {
    if (!applyAction(P, st, a, ev)) throw new Error('corrupt log');
    ev = evaluate(P, st);
  }
  return { P, st, ev };
}

function show(S, ctx) {
  const { P, st, ev } = ctx;
  const pic = ascii(S.level, st).split('\n');
  let head = '   ';
  for (let x = 0; x < S.level.w; x++) head += ` x${x} `.padEnd(4);
  console.log(head);
  pic.forEach((line, i) => console.log((i % 2 ? `y${(i - 1) / 2}`.padEnd(3) : '   ') + line));
  console.log(describeLinks(S.level));
  const nameOf = (it) => (P.types[it] === T_BLOCK ? 'block' : (P.types[it] === T_MIRROR ? 'mirror ' : 'splitter ') + (st.rot[it] ? '\\' : '/'));
  console.log(
    'Sockets: ' +
      P.sockets
        .map((sk, i) => `${i}${sk.p ? ' (plate)' : ''} at ${sk.x},${sk.y}: ${ev.sockItem[i] >= 0 ? nameOf(ev.sockItem[i]) : 'empty'}`)
        .join(' | '),
  );
  const carried = st.carried < 0 ? 'nothing' : P.types[st.carried] === T_BLOCK ? 'a block' : P.types[st.carried] === T_MIRROR ? 'a mirror' : 'a splitter';
  const where = `${st.cell % P.w},${(st.cell / P.w) | 0}`;
  console.log(`You are at ${where}${st.onPlate >= 0 ? ` standing on plate ${st.onPlate}` : ''}, carrying ${carried}.`);
  console.log(
    'Gates: ' + (P.nGates ? [...ev.open].map((o, i) => `${String.fromCharCode(65 + i)}=${o ? 'open' : 'closed'}`).join(' ') : 'none') +
      '   Take/place/rotate actions used: ' + S.actions + (S.resets ? `   Resets: ${S.resets}` : ''),
  );
}

/** Walk (tile by tile) to `target`. Returns false if there is no route. */
function walk(S, ctx, target) {
  const { P, st } = ctx;
  if (st.cell === target && st.onPlate < 0) return true;
  if (st.onPlate >= 0) {
    applyAction(P, st, ['off'], ctx.ev);
    S.log.push(['off']);
    ctx.ev = evaluate(P, st);
  }
  if (st.cell === target) return true;
  const prev = new Int16Array(P.n).fill(-1);
  const pdir = new Int8Array(P.n);
  const q = [st.cell];
  prev[st.cell] = st.cell;
  while (q.length) {
    const c = q.shift();
    if (c === target) break;
    for (let d = 0; d < 4; d++) {
      if (!canWalk(P, ctx.ev, st.carried >= 0, c, d)) continue;
      const nc = P.nb[c * 4 + d];
      if (prev[nc] >= 0) continue;
      prev[nc] = c;
      pdir[nc] = d;
      q.push(nc);
    }
  }
  if (prev[target] < 0) return false;
  const moves = [];
  for (let c = target; c !== st.cell; c = prev[c]) moves.push(pdir[c]);
  moves.reverse();
  for (const d of moves) {
    if (!applyAction(P, st, ['m', d], ctx.ev)) throw new Error('walk failed');
    S.log.push(['m', d]);
  }
  ctx.ev = evaluate(P, st);
  return true;
}

function parseFrom(args, P) {
  const i = args.indexOf('from');
  if (i < 0) return -1;
  const m = /^(\d+),(\d+)$/.exec(args[i + 1] || '');
  if (!m) return -2;
  const x = +m[1];
  const y = +m[2];
  if (x >= P.w || y >= P.h) return -2;
  return y * P.w + x;
}

function act(S, ctx, kind, args) {
  const { P, st } = ctx;
  const s = Number(args[0]);
  if (!Number.isInteger(s) || s < 0 || s >= P.nSock) return fail(S, `There is no socket "${args[0]}".`);
  const code = kind === 'take' ? 't' : kind === 'place' ? 'p' : 'r';
  const from = parseFrom(args, P);
  if (from === -2) return fail(S, 'Bad "from x,y".');
  if (st.onPlate >= 0 && from === -1) {
    // try from the plate first
    if (applyAction(P, st, [code, s], ctx.ev)) {
      S.log.push([code, s]);
      S.actions++;
      ctx.ev = evaluate(P, st);
      return true;
    }
    return fail(S, `You cannot ${kind} at socket ${s} from the plate you are standing on (out of reach, or not possible). Use "off" first if you want to walk.`);
  }
  // choose a tile to stand on
  const sc = P.sockets[s].cell;
  const stances = from >= 0 ? [from] : [sc, ...[0, 1, 2, 3].map((d) => P.nb[sc * 4 + d]).filter((c) => c >= 0)];
  const snapshot = { log: S.log.slice(), st: { at: st.at.slice(), rot: st.rot.slice(), carried: st.carried, cell: st.cell, onPlate: st.onPlate } };
  for (const c of stances) {
    if (P.kind[c] !== 0) continue;
    if (!walk(S, ctx, c)) continue;
    if (socketInReach(P, st, ctx.ev, s) && applyAction(P, st, [code, s], ctx.ev)) {
      S.log.push([code, s]);
      S.actions++;
      ctx.ev = evaluate(P, st);
      return true;
    }
    // undo the walk and try the next stance
    S.log = snapshot.log.slice();
    st.at.set(snapshot.st.at);
    st.rot.set(snapshot.st.rot);
    st.carried = snapshot.st.carried;
    st.cell = snapshot.st.cell;
    st.onPlate = snapshot.st.onPlate;
    ctx.ev = evaluate(P, st);
  }
  const why =
    kind === 'take' ? (st.carried >= 0 ? 'your hands are full' : ctx.ev.sockItem[s] < 0 ? 'nothing is there' : 'you cannot get within reach')
    : kind === 'place' ? (st.carried < 0 ? 'you are not carrying anything' : ctx.ev.sockItem[s] >= 0 ? 'the socket is occupied' : 'you cannot get within reach')
    : ctx.ev.sockItem[s] < 0 ? 'nothing is there' : P.types[ctx.ev.sockItem[s]] === T_BLOCK ? 'blocks do not rotate' : 'you cannot get within reach';
  return fail(S, `Cannot ${kind} at socket ${s}: ${why}.`);
}

function fail(S, msg) {
  S.failed = (S.failed || 0) + 1;
  console.log('✗ ' + msg);
  return false;
}

if (cmd === 'start') {
  const [vaultPath, station, variant] = rest;
  const vault = JSON.parse(gunzipSync(readFileSync(vaultPath)).toString());
  const list = vault.slots[Number(station) - 1];
  const level = list[Number(variant) % list.length];
  const S = { level, log: [], actions: 0, resets: 0, failed: 0, done: false, station: Number(station) };
  save(S);
  console.log(RULES);
  console.log(`--- Station ${station} ---`);
  show(S, rebuild(S));
  process.exit(0);
}

const S = load();
if (S.done) {
  console.log('This court is finished. Start another.');
  process.exit(0);
}
const ctx = rebuild(S);
switch (cmd) {
  case 'look':
    break;
  case 'rules':
    console.log(RULES);
    break;
  case 'take':
  case 'place':
  case 'rotate':
    act(S, ctx, cmd, rest);
    break;
  case 'stand': {
    const s = Number(rest[0]);
    if (!Number.isInteger(s) || !ctx.P.sockets[s] || !ctx.P.sockets[s].p) {
      fail(S, 'That is not a plate.');
      break;
    }
    if (!walk(S, ctx, ctx.P.sockets[s].cell)) {
      fail(S, 'You cannot walk to that plate.');
      break;
    }
    if (ctx.st.onPlate !== s) {
      applyAction(ctx.P, ctx.st, ['on'], ctx.ev);
      S.log.push(['on']);
      ctx.ev = evaluate(ctx.P, ctx.st);
    }
    break;
  }
  case 'off':
    if (ctx.st.onPlate < 0) fail(S, 'You are not on a plate.');
    else {
      applyAction(ctx.P, ctx.st, ['off'], ctx.ev);
      S.log.push(['off']);
      ctx.ev = evaluate(ctx.P, ctx.st);
    }
    break;
  case 'exit':
    if (!walk(S, ctx, ctx.P.exitCell)) {
      const shut = [...ctx.ev.open].map((o, i) => (o ? null : String.fromCharCode(65 + i))).filter(Boolean);
      fail(S, `There is no open route to the exit yet${ctx.st.carried >= 0 ? ' (remember: you cannot pass a veil while carrying something)' : ''}. Closed gates: ${shut.join(', ') || 'none'}.`);
    }
    break;
  case 'reset':
    S.log = [];
    S.resets++;
    S.actionsTotal = (S.actionsTotal || 0) + S.actions;
    S.actions = 0;
    Object.assign(ctx, rebuild(S));
    break;
  case 'giveup':
    S.done = true;
    S.gaveUp = true;
    save(S);
    console.log(`GAVE UP station ${S.station}. The shortest solution uses ${S.level.meta.act} take/place/rotate actions. You used ${S.actions + (S.actionsTotal || 0)}, ${S.failed} refused commands, ${S.resets} resets.`);
    process.exit(0);
    break;
  default:
    console.log('Unknown command. Commands: look, rules, take, place, rotate, stand, off, exit, reset, giveup');
}
if (isSolved(ctx.P, ctx.st)) {
  S.done = true;
  save(S);
  console.log(`\n★ SOLVED station ${S.station}. You used ${S.actions} take/place/rotate actions on the final attempt (${S.actions + (S.actionsTotal || 0)} in total, ${S.failed} refused commands, ${S.resets} resets). The shortest solution uses ${S.level.meta.act}.`);
  process.exit(0);
}
save(S);
show(S, ctx);
