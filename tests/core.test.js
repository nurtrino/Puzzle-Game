import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRng } from '../shared/rng.js';
import { generate, params } from '../shared/generator.js';
import { solve } from '../shared/solver.js';
import { symmetry, recolour } from '../shared/level.js';
import { replay, prepare, initialState, evaluate, applyAction } from '../shared/logic.js';
import { Sim } from '../shared/sim.js';
import { runBot } from '../shared/bot.js';

function sample(cls, band, n, seed) {
  const rng = makeRng(seed);
  const p = params(cls, band);
  const out = [];
  for (let i = 0; out.length < n && i < n * 200; i++) {
    const g = generate(rng, p);
    if (g) out.push(g);
  }
  return out;
}

test('generator output is deterministic for a seed', () => {
  const a = sample(1, [5, 10], 3, 'det');
  const b = sample(1, [5, 10], 3, 'det');
  assert.equal(JSON.stringify(a.map((g) => g.level)), JSON.stringify(b.map((g) => g.level)));
});

test('every symmetry and recolouring preserves the shortest solution', () => {
  for (const g of sample(2, [9, 16], 6, 'sym')) {
    const base = solve(g.level).length;
    for (let k = 0; k < 8; k++) {
      const t = recolour(symmetry(g.level, k), [2, 0, 1]);
      assert.equal(solve(t).length, base, `symmetry ${k}`);
    }
  }
});

test('the autopilot physically completes generated courts and the server replay accepts its log', () => {
  for (const [cls, band] of [[0, [1, 6]], [2, [9, 16]], [3, [15, 22]]]) {
    for (const g of sample(cls, band, 5, 'bot' + cls)) {
      const sim = new Sim(g.level);
      const run = runBot(sim, g.sol.steps);
      assert.ok(run.ok, run.reason);
      assert.equal(run.faults, 0);
      assert.deepEqual(replay(g.level, sim.log), { ok: true });
    }
  }
});

test('replay rejects forged logs', () => {
  const [g] = sample(1, [5, 10], 1, 'forge');
  assert.equal(replay(g.level, []).ok, false);
  assert.equal(replay(g.level, [['m', 0], ['m', 0], ['m', 0], ['m', 0], ['m', 0], ['m', 0], ['m', 0], ['m', 0], ['m', 0]]).ok, false);
  assert.equal(replay(g.level, [['t', 99]]).ok, false);
  assert.equal(replay(g.level, 'nope').ok, false);
  for (const junk of [[['t', 0.5]], [['p', null]], [['m']], [[]], [null], [['t', 0, 1]], [[{ toString: 1 }, 0]], [['m', '0']]]) {
    assert.equal(replay(g.level, junk).ok, false, JSON.stringify(junk));
  }
  assert.equal(replay({}, []).ok, false);
});

test('rules: reach, veil, plates', () => {
  // 3x1 strip: start | veil | plate ; gate east of the plate leads nowhere (wall beyond)
  const L = {
    v: 1, w: 3, h: 2,
    ev: [1, 0, 3, 1, /* row 1 */ 1, 0, 0, 1],
    eh: [1, 1, 1, /* between rows */ 0, 0, 8, /* bottom */ 1, 1, 1],
    emitters: [], receivers: [],
    sockets: [{ x: 0, y: 0, p: 0 }, { x: 2, y: 0, p: 1 }, { x: 0, y: 1, p: 0 }],
    items: [{ t: 1, s: 0, r: 0 }],
    gates: [{ src: [['p', 1]], any: 0 }],
    start: { x: 1, y: 0, d: 0 }, exit: { x: 2, y: 1 },
  };
  const P = prepare(L);
  const st = initialState(P);
  const act = (a) => applyAction(P, st, a, evaluate(P, st));
  assert.ok(act(['t', 0]), 'take from the neighbouring tile');
  assert.equal(act(['m', 0]), false, 'cannot carry through the veil');
  assert.ok(act(['p', 0]));
  assert.ok(act(['m', 0]), 'empty-handed passes the veil');
  assert.equal(act(['m', 1]), false, 'gate closed');
  assert.ok(act(['on']));
  assert.equal(evaluate(P, st).open[0], 1, 'own weight opens the gate');
  assert.equal(act(['m', 1]), false, 'must step off the plate before leaving the tile');
  assert.ok(act(['off']));
  assert.equal(evaluate(P, st).open[0], 0);
});

test('solving from a mid-game state: the remaining shortest path shrinks by one per optimal step', () => {
  for (const g of sample(3, [12, 18], 3, 'mid')) {
    const P = prepare(g.level);
    const st = initialState(P);
    const total = g.sol.length;
    let done = 0;
    for (const [kind, s, stance] of g.sol.steps) {
      if (kind === 'on' || kind === 'off' || stance < 0) break; // keep this test to plain walk-up actions
      // walk to the stance tile the solver chose, then act
      const path = [];
      const prev = new Map([[st.cell, null]]);
      const queue = [st.cell];
      const ev = evaluate(P, st);
      while (queue.length) {
        const c = queue.shift();
        if (c === stance) break;
        for (let d = 0; d < 4; d++) {
          const probe = { ...st, at: st.at, rot: st.rot, cell: c };
          const copy = { at: st.at.slice(), rot: st.rot.slice(), carried: st.carried, cell: c, onPlate: -1 };
          if (applyAction(P, copy, ['m', d], ev) && !prev.has(copy.cell)) {
            prev.set(copy.cell, [c, d]);
            queue.push(copy.cell);
          }
          void probe;
        }
      }
      for (let c = stance; prev.get(c); c = prev.get(c)[0]) path.push(prev.get(c)[1]);
      for (const d of path.reverse()) assert.ok(applyAction(P, st, ['m', d], ev));
      assert.ok(applyAction(P, st, [kind, s], evaluate(P, st)), `step ${done}`);
      done++;
      const rest = solve(P, { from: st });
      assert.ok(rest.solvable);
      assert.equal(rest.length, total - done);
    }
    assert.ok(done > 0);
  }
});

test('a court that cannot be finished is reported unsolvable (dead-end detection)', () => {
  // the only weight is on the wrong side of a veil: the plate can never be held while you walk on
  const L = {
    v: 1, w: 3, h: 2,
    ev: [1, 0, 3, 1, 1, 1, 0, 1],
    eh: [1, 1, 1, 1, 1, 8, 1, 1, 1],
    emitters: [], receivers: [],
    sockets: [{ x: 0, y: 0, p: 0 }, { x: 2, y: 0, p: 1 }],
    items: [{ t: 1, s: 0, r: 0 }],
    gates: [{ src: [['p', 1]], any: 0 }],
    start: { x: 1, y: 0, d: 0 }, exit: { x: 2, y: 1 },
  };
  const res = solve(L);
  assert.equal(res.solvable, false);
  assert.equal(res.capped, false);
});
