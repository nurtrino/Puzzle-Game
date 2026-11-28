// Runs the exhaustive solver off the main thread to answer one question after
// each move: can this court still be completed from where things stand now?
import { prepare } from '/shared/logic.js';
import { solve } from '/shared/solver.js';

let P = null;
let levelKey = '';
self.onmessage = (e) => {
  const { id, key, level, state } = e.data;
  if (key !== levelKey) {
    P = prepare(level);
    levelKey = key;
  }
  const res = solve(P, { from: state, maxStates: 120000 });
  // if the search was cut short we do not know; stay silent rather than cry wolf
  self.postMessage({ id, key, stuck: !res.solvable && !res.capped });
};
