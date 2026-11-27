// Dev tool: sample the generator for one difficulty class and print statistics (and optionally pictures).
import { makeRng } from '../shared/rng.js';
import { generate, params } from '../shared/generator.js';
import { ascii, describeLinks } from '../shared/level.js';

const cls = Number(process.argv[2] ?? 0);
const lo = Number(process.argv[3] ?? 0);
const hi = Number(process.argv[4] ?? 99);
const count = Number(process.argv[5] ?? 5);
const show = process.argv[6] !== 'quiet';
const seed = process.argv[7] ?? 'dev';
const rng = makeRng(seed + ':' + cls);
const p = params(cls, [lo, hi]);
let made = 0, tries = 0;
const t0 = Date.now();
const scores = [];
while (made < count && tries < count * 400) {
  tries++;
  const g = generate(rng, p);
  if (!g) continue;
  made++;
  scores.push(g.metrics.score);
  if (show) {
    console.log(`\n#${made} score=${g.metrics.score.toFixed(1)} len=${g.metrics.length} act=${g.metrics.actions} undo=${g.metrics.undo} hand=${g.metrics.handoffs} reach=${g.metrics.reachThrough} items=${g.level.items.length} gates=${g.level.gates.length} states=${g.metrics.states}`);
    console.log(ascii(g.level));
    console.log(describeLinks(g.level));
    console.log('solution:', g.sol.steps.map((s) => s[0] + s[1] + (s[2] !== undefined ? (s[2] < 0 ? '!' : '') : '')).join(' '));
  }
}
scores.sort((a, b) => a - b);
console.log(`\nclass ${cls}: made ${made}/${tries} in ${((Date.now() - t0) / 1000).toFixed(1)}s; score min ${scores[0]?.toFixed(1)} med ${scores[scores.length >> 1]?.toFixed(1)} max ${scores[scores.length - 1]?.toFixed(1)}`);
