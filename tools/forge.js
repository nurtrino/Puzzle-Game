// Forge the vault: the sealed pool of courts the server deals from.
//
//   npm run forge                 -> 12 courts per station, random seed (nobody has seen them)
//   npm run forge -- --per 16     -> more variety
//   npm run forge -- --seed abc   -> reproducible (for development only)
//   npm run forge -- --out path   -> write somewhere else
//
// Every court is (1) proven solvable by exhaustive search, (2) rated, and
// (3) physically completed by the autopilot in the real movement simulation.
// The output is compressed so that browsing the repository does not spoil it.

import { Worker } from 'node:worker_threads';
import { randomBytes, createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { LADDER } from '../shared/ladder.js';

const args = process.argv.slice(2);
const arg = (name, def) => {
  const i = args.indexOf('--' + name);
  return i >= 0 ? args[i + 1] : def;
};
const here = dirname(fileURLToPath(import.meta.url));
const per = Number(arg('per', 12));
const seed = arg('seed', randomBytes(12).toString('hex'));
const out = resolve(arg('out', resolve(here, '../server/vault.bin')));
const threads = Number(arg('threads', Math.max(1, os.cpus().length)));
const onlySlots = arg('slots', null)?.split(',').map(Number);
const budgetMs = Number(arg('budget', 240)) * 1000;

const slots = LADDER.map(() => []);
const seen = new Set();
const queue = [];
for (let s = 0; s < LADDER.length; s++) {
  if (onlySlots && !onlySlots.includes(s + 1)) continue;
  for (let v = 0; v < per; v++) queue.push({ slot: s, n: 0 });
}
// hardest first so the long jobs do not all end up at the tail
queue.sort((a, b) => b.slot - a.slot);
const total = queue.length;
let done = 0;
let failed = 0;
let counter = 0;
const t0 = Date.now();

function fingerprint(L) {
  return createHash('sha1').update(JSON.stringify([L.w, L.h, L.ev, L.eh, L.emitters, L.receivers, L.sockets, L.items, L.gates])).digest('hex');
}

await new Promise((resolveAll) => {
  let active = 0;
  const next = (worker) => {
    const job = queue.shift();
    if (!job) {
      worker.terminate();
      if (--active === 0) resolveAll();
      return;
    }
    worker.job = job;
    worker.postMessage({ slot: job.slot, seed: `${seed}:${job.slot}:${counter++}`, budgetMs });
  };
  for (let i = 0; i < threads; i++) {
    const worker = new Worker(new URL('./forge-worker.js', import.meta.url));
    active++;
    worker.on('message', (msg) => {
      const job = worker.job;
      if (msg.level) {
        const fp = fingerprint(msg.level);
        if (seen.has(fp)) queue.push({ slot: job.slot, n: job.n });
        else {
          seen.add(fp);
          slots[msg.slot].push(msg.level);
          done++;
        }
      } else if (job.n < 2) {
        queue.push({ slot: job.slot, n: job.n + 1 });
      } else {
        failed++;
      }
      process.stdout.write(`\r  forged ${done}/${total}${failed ? ` (${failed} gave up)` : ''}  ${((Date.now() - t0) / 1000).toFixed(0)}s   `);
      next(worker);
    });
    worker.on('error', (e) => {
      console.error('\nworker error', e);
      process.exit(1);
    });
    next(worker);
  }
});

console.log('\n\n station  class  courts  score(avg)  moves(avg)  autopilot time (avg)');
slots.forEach((list, i) => {
  if (!list.length) return;
  const avg = (f) => (list.reduce((a, l) => a + f(l.meta), 0) / list.length).toFixed(1);
  console.log(`   ${String(i + 1).padStart(2)}      ${LADDER[i].cls}     ${String(list.length).padStart(3)}     ${avg((m) => m.score).padStart(5)}       ${avg((m) => m.act).padStart(5)}         ${avg((m) => m.exec).padStart(5)}s`);
});

if (onlySlots) {
  console.log('\n(partial run: nothing written)');
} else {
  const short = slots.findIndex((l) => l.length === 0);
  if (short >= 0) {
    console.error(`\nStation ${short + 1} has no courts — not writing a vault. Re-run, or raise --budget.`);
    process.exit(1);
  }
  const payload = { v: 1, created: new Date().toISOString(), per, slots };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, gzipSync(Buffer.from(JSON.stringify(payload)), { level: 9 }));
  console.log(`\nVault sealed: ${out} (${slots.reduce((a, l) => a + l.length, 0)} courts)`);
}
