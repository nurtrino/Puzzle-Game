// Dev tool: generate courts and make the autopilot walk them in the continuous sim.
import { makeRng } from '../shared/rng.js';
import { generate, params } from '../shared/generator.js';
import { Sim } from '../shared/sim.js';
import { runBot } from '../shared/bot.js';
import { replay } from '../shared/logic.js';
import { ascii } from '../shared/level.js';

const cls = Number(process.argv[2] ?? 2);
const lo = Number(process.argv[3] ?? 0);
const hi = Number(process.argv[4] ?? 99);
const count = Number(process.argv[5] ?? 20);
const rng = makeRng('botcheck' + cls);
const p = params(cls, [lo, hi]);
let made = 0, ok = 0, tries = 0; const times = [];
while (made < count && tries++ < count * 300) {
  const g = generate(rng, p);
  if (!g) continue;
  made++;
  const sim = new Sim(g.level);
  const r = runBot(sim, g.sol.steps);
  const rep = r.ok ? replay(g.level, sim.log) : { ok: false, reason: 'n/a' };
  if (r.ok && rep.ok && r.faults === 0) { ok++; times.push(r.seconds); }
  else {
    console.log(`FAIL #${made}: ${r.reason} faults=${r.faults} replay=${rep.ok ? 'ok' : rep.reason} t=${r.seconds.toFixed(1)}`);
    console.log(ascii(g.level));
    console.log(g.sol.steps.map((s) => s.join(',')).join(' | '));
  }
}
times.sort((a, b) => a - b);
console.log(`class ${cls}: bot solved ${ok}/${made}; exec seconds median ${times[times.length >> 1]?.toFixed(1)} max ${times[times.length - 1]?.toFixed(1)}`);
