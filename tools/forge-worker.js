import { parentPort, workerData } from 'node:worker_threads';
import { makeRng } from '../shared/rng.js';
import { generate, params } from '../shared/generator.js';
import { LADDER } from '../shared/ladder.js';
import { Sim } from '../shared/sim.js';
import { runBot } from '../shared/bot.js';
import { replay } from '../shared/logic.js';

parentPort.on('message', ({ slot, seed, budgetMs }) => {
  const rng = makeRng(seed);
  const { cls, band } = LADDER[slot];
  const p = params(cls, band);
  const t0 = Date.now();
  let attempts = 0;
  while (Date.now() - t0 < budgetMs) {
    attempts++;
    const g = generate(rng, p);
    if (!g) continue;
    // physical proof: the autopilot must walk the plan in the real movement sim
    const sim = new Sim(g.level);
    const run = runBot(sim, g.sol.steps);
    if (!run.ok || run.faults || !replay(g.level, sim.log).ok) continue;
    const m = g.metrics;
    g.level.meta = {
      score: +m.score.toFixed(2),
      len: m.length,
      act: m.actions,
      undo: m.undo,
      hand: m.handoffs,
      reach: m.reachThrough,
      states: m.states,
      exec: +run.seconds.toFixed(1),
    };
    parentPort.postMessage({ slot, level: g.level, attempts, ms: Date.now() - t0 });
    return;
  }
  parentPort.postMessage({ slot, level: null, attempts, ms: Date.now() - t0 });
});
