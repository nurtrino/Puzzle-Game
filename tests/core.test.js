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
