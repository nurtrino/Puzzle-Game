// End-to-end check in real (headless) browsers: two players, one lobby, the whole flow.
//   PORT=3100 ROUND_MS=75000 COUNTDOWN_MS=3000 node server/index.js   (in another shell)
//   node tools/e2e.mjs [shotsDir]
// An autopilot is injected into each page; it walks the solver's plan through the
// real client (real collision, real targeting, real button actions).
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const port = process.env.PORT || 3100;
const shots = process.argv[2];
const W = Number(process.env.E2E_W || 640);
const H = Number(process.env.E2E_H || 360);
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const t0 = Date.now();
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];

async function open(name) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { const t = m.text(); if (m.type() === 'error' && !t.includes('GPU stall')) { errors.push(`${name}: ${t}`); console.log(`[${name} console.error]`, t.slice(0, 300)); } });
  page.on('pageerror', (e) => { errors.push(`${name}: ${e.message}`); console.log(`[${name} pageerror]`, e.message, (e.stack || '').split('\n').slice(1, 3).join(' | ')); });
  await page.goto(`http://localhost:${port}/?q=low`);
  await inject(page);
  return page;
}

async function inject(page) {
  await page.waitForSelector('#boot.gone', { timeout: 240000 });
  await page.evaluate(async () => {
    const { Bot } = await import('/shared/bot.js');
    const { solve } = await import('/shared/solver.js');
    const G = window.__heliograph;
    window.__auto = { on: false, solved: 0, failed: null };
    // remember every notification ever shown (they fade after a few seconds)
    window.__toasts = [];
    new MutationObserver((muts) => muts.forEach((m) => m.addedNodes.forEach((n) => window.__toasts.push(n.textContent)))).observe(document.getElementById('toasts'), { childList: true });
    G.play.testInput = (sim) => {
      const A = window.__auto;
      if (!A.on) return null;
      if (A.sim !== sim) { A.sim = sim; A.bot = new Bot(sim, solve(sim.P).steps); }
      const inp = A.bot.tick();
      if (A.bot.failed && !A.failed) A.failed = A.bot.failed;
      return inp;
    };
  });
}
const shot = async (page, name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.jpg`, type: 'jpeg', quality: 85 }); };
const phase = (page) => page.evaluate(() => window.__heliograph.net.state?.phase);
const waitPhase = (page, p, timeout = 120000) => page.waitForFunction((x) => window.__heliograph.net.state?.phase === x, p, { timeout });
const auto = (page, on) => page.evaluate((v) => { window.__auto.on = v; }, on);

const a = await open('A');
const b = await open('B');
log('pages loaded');
await shot(a, '01-home');

await a.fill('#f-name', 'Ada');
await a.click('#b-create');
await a.waitForSelector('#s-lobby.show');
const code = (await a.textContent('#l-code')).trim();
log('lobby', code);
await b.fill('#f-name', 'Grace');
await b.fill('#f-code', code);
await b.click('#b-join');
await b.waitForSelector('#s-lobby.show');
await a.waitForFunction(() => document.querySelectorAll('#l-players .player').length === 2);
await a.waitForTimeout(600);
await shot(a, '02-lobby');

await a.click('#b-begin');
await waitPhase(a, 'tutorial');
await a.waitForSelector('#h-coach.show');
await a.waitForTimeout(1500);
await shot(a, '03-tutorial-1');
// A walks the whole tutorial with the autopilot; B skips it
await auto(a, true);
await b.waitForSelector('#h-skip', { state: 'visible' });
await b.evaluate(() => window.__heliograph.ui.on.skipTutorial());
await b.waitForSelector('#wait.show');
await shot(b, '04-waiting');
log('B skipped training; A training...');
for (let i = 1; i <= 3; i++) {
  await a.waitForFunction((n) => (window.__heliograph.app.tutorial ? window.__heliograph.app.tutorial.index >= n : true), i, { timeout: 240000 });
  log('A finished lesson', i);
  if (i === 1) { await a.waitForTimeout(2500); await shot(a, '05-tutorial-2'); }
}
await waitPhase(a, 'countdown', 60000);
await a.waitForSelector('#count.show');
await shot(a, '06-countdown');
await waitPhase(a, 'playing', 30000);
log('playing');
await a.waitForFunction(() => window.__heliograph.play.active, null, { timeout: 15000 });
await a.waitForTimeout(1200);
await shot(a, '07-station-1');
// A clears a station first: B must be told. Then B clears one too, so they end level.
const target = Number(process.env.E2E_A_SOLVES || 1);
await auto(a, true);
await a.waitForFunction((n) => window.__heliograph.net.state.players.find((p) => p.name === 'Ada').solved >= n, target, { timeout: 240000 });
await auto(a, false);
log('A cleared', target);
await b.waitForFunction(() => window.__toasts.some((t) => /Ada cleared station 1/.test(t)), null, { timeout: 30000 });
log('B was notified that A cleared a station');
const replies = await a.evaluate(() => window.__heliograph.play.workerReplies || 0);
if (!replies) throw new Error('dead-end detector never answered');
log('dead-end detector answered', replies, 'times');
// a reload mid-match must put A back in the same seat, on the next station, with the clock running
await a.reload();
await inject(a);
await a.waitForFunction(() => { const G = window.__heliograph; return G.net.state?.phase === 'playing' && G.app.court?.kind === 'main' && G.app.court.i === 1 && G.play.active; }, null, { timeout: 60000 });
log('A reloaded the page and resumed on station 2');
await shot(b, '08-b-notified');
await auto(b, true);
await b.waitForFunction(() => window.__heliograph.net.state.players.find((p) => p.name === 'Grace').solved >= 1, null, { timeout: 120000 });
await auto(b, false);
log('B cleared 1');
await b.waitForTimeout(600);
await shot(b, '09-b-hud');
const tally = await b.evaluate(() => [...document.querySelectorAll('#h-board .board-row')].map((r) => r.textContent.replace(/\s+/g, ' ').trim()));
log('B scoreboard:', JSON.stringify(tally));

// time runs out. With equal counts this must go to a playoff.
await a.waitForFunction(() => ['playoff', 'results'].includes(window.__heliograph.net.state.phase), null, { timeout: 180000 });
log('after round:', await phase(a));
if ((await phase(a)) === 'playoff') {
  await a.waitForSelector('#count.show', { timeout: 10000 });
  await shot(a, '10-playoff-countdown');
  await a.waitForFunction(() => window.__heliograph.play.active, null, { timeout: 20000 });
  await auto(b, true);
  await waitPhase(a, 'results', 180000);
  log('playoff decided');
}
await a.waitForSelector('#s-results.show');
await a.waitForTimeout(1200);
await shot(a, '11-results');
const results = await a.evaluate(() => window.__heliograph.net.state.results.map((r) => `${r.rank}. ${r.name} ${r.solved}${r.note ? ' (' + r.note + ')' : ''}${r.unverified ? ' UNVERIFIED' : ''}`));
log('results:', results.join(' | '));
const autoState = await Promise.all([a, b].map((p) => p.evaluate(() => ({ failed: window.__auto.failed, faults: window.__heliograph.play.sim.faults }))));
log('autopilot:', JSON.stringify(autoState));
await a.click('#r-actions .btn.primary');
await a.waitForSelector('#s-lobby.show');
log('rematch -> lobby ok');
await browser.close();
if (errors.length) { console.log('ERRORS:\n' + errors.join('\n')); process.exit(1); }
console.log('E2E OK');
