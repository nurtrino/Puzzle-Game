import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Vault } from '../server/vault.js';
import { LobbyManager } from '../server/lobby.js';
import { solve } from '../shared/solver.js';
import { Sim } from '../shared/sim.js';
import { runBot } from '../shared/bot.js';

const here = dirname(fileURLToPath(import.meta.url));
const vault = new Vault(resolve(here, '../server/vault.bin'), null);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

class FakeSocket extends EventEmitter {
  constructor() {
    super();
    this.inbox = [];
    this.state = null;
    this.level = null;
  }
  send(raw) {
    const m = JSON.parse(raw);
    this.inbox.push(m);
    if (m.t === 'state') this.state = m;
    if (m.t === 'level') this.level = m;
    if (m.t === 'welcome') this.me = m;
  }
  say(m) {
    this.emit('message', Buffer.from(JSON.stringify(m)));
  }
  close() {
    this.emit('close');
  }
}

/** Solve whatever court this socket currently holds, the honest way, and report it. */
function clearCourt(sock) {
  const { level, i, kind } = sock.level;
  const sim = new Sim(level);
  const run = runBot(sim, solve(level).steps);
  assert.ok(run.ok, run.reason);
  sock.say({ t: 'solved', i, kind, log: sim.log });
}

test('full match: lobby, tutorial gate, synced start, verified solves, tie, playoff', async () => {
  const mgr = new LobbyManager(vault, { countdownMs: 40, roundMsOverride: 700, playoffCapMs: 3000, graceMs: 30 });
  const a = new FakeSocket();
  const b = new FakeSocket();
  const c = new FakeSocket();
  mgr.attach(a);
  mgr.attach(b);
  mgr.attach(c);

  a.say({ t: 'create', name: 'Ada' });
  const code = a.me.code;
  assert.match(code, /^[A-Z]{4}$/);
  b.say({ t: 'join', code: code.toLowerCase(), name: 'Ada' }); // duplicate names are disambiguated
  c.say({ t: 'join', code, name: '<b>Cy</b>' });
  assert.equal(a.state.players.length, 3);
  assert.notEqual(a.state.players[1].name, 'Ada');
  assert.ok(!a.state.players[2].name.includes('<'));

  // only the host may begin
  b.say({ t: 'begin' });
  assert.equal(a.state.phase, 'lobby');
  a.say({ t: 'begin' });
  assert.equal(a.state.phase, 'tutorial');
  assert.equal(a.level, null, 'no court is revealed during the tutorial');

  // the clock does not start until everyone has finished the tutorial
  a.say({ t: 'tutorialDone' });
  b.say({ t: 'tutorialDone' });
  assert.equal(a.state.phase, 'tutorial');
  c.say({ t: 'tutorialDone' });
  assert.equal(a.state.phase, 'countdown');
  assert.ok(a.state.startAt > Date.now());
  assert.equal(a.level.i, 0);
  assert.deepEqual(a.level.level, b.level.level, 'everyone gets the same court');

  // a solve claimed before the start is ignored
  clearCourt(a);
  assert.equal(a.state.players[0].solved, 0);
  await wait(70);
  assert.equal(a.state.phase, 'playing');

  // a forged solve is accepted but flagged; an honest one advances and is announced to the others
  clearCourt(a);
  assert.equal(a.state.players[0].solved, 1);
  assert.ok(b.inbox.some((m) => m.t === 'cleared' && m.name === 'Ada' && m.station === 1 && m.verified));
  assert.equal(a.level.i, 1, 'the next court arrives only after the solve');
  clearCourt(a);
  clearCourt(b);
  clearCourt(b);
  // stale / duplicate reports do nothing
  b.say({ t: 'solved', i: 0, log: [] });
  assert.equal(b.state.players[1].solved, 2);
  clearCourt(c);

  // a dropped connection can resume with its token and gets its court back
  const b2 = new FakeSocket();
  b.close();
  mgr.attach(b2);
  b2.say({ t: 'resume', code, token: b.me.token });
  assert.equal(b2.level.i, 2);

  await wait(800);
  // Ada and Ada 2 are level on 2 courts: straight to a playoff, Cy watches
  assert.equal(a.state.phase, 'playoff');
  assert.deepEqual([...a.state.playoff.contenders].sort(), [1, 2]);
  assert.equal(a.level.kind, 'playoff');
  assert.ok(!c.inbox.some((m) => m.t === 'level' && m.kind === 'playoff'));
  await wait(60);
  clearCourt(b2);
  assert.equal(a.state.phase, 'results');
  const r = a.state.results;
  assert.deepEqual(r.map((x) => [x.rank, x.solved]), [[1, 2], [2, 2], [3, 1]]);
  assert.equal(r[0].id, 2);
  assert.equal(r[0].note, 'won the playoff');
  assert.equal(r[1].note, 'lost the playoff');
  assert.equal(r[0].tied, false);

  a.say({ t: 'rematch' });
  assert.equal(a.state.phase, 'lobby');
  assert.equal(a.state.players.every((p) => p.solved === 0), true);
  mgr.lobbies.forEach((l) => l.dispose());
  clearInterval(mgr.sweeper);
});

test('a host who drops mid-match keeps the role if back within the grace period, loses it otherwise', async () => {
  const mgr = new LobbyManager(vault, { countdownMs: 20, roundMsOverride: 5000, graceMs: 10, hostGraceMs: 60 });
  const a = new FakeSocket();
  const b = new FakeSocket();
  mgr.attach(a);
  mgr.attach(b);
  a.say({ t: 'create', name: 'Host' });
  b.say({ t: 'join', code: a.me.code, name: 'Guest' });
  a.say({ t: 'begin' });
  // quick reload: still host
  a.close();
  const a2 = new FakeSocket();
  mgr.attach(a2);
  a2.say({ t: 'resume', code: a.me.code, token: a.me.token });
  await wait(100);
  assert.equal(b.state.hostId, a.me.id);
  // gone for longer than the grace: the guest takes over
  a2.close();
  await wait(100);
  assert.equal(b.state.hostId, b.me.id);
  // leaving on purpose hands over at once
  const c = new FakeSocket();
  mgr.attach(c);
  c.say({ t: 'join', code: a.me.code, name: 'Third' });
  b.say({ t: 'leave' });
  assert.equal(c.state.hostId, c.me.id);
  mgr.lobbies.forEach((l) => l.dispose());
  clearInterval(mgr.sweeper);
});

test('late joiners are refused once the clock is running; unknown codes are reported', async () => {
  const mgr = new LobbyManager(vault, { countdownMs: 20, roundMsOverride: 200, graceMs: 10 });
  const a = new FakeSocket();
  mgr.attach(a);
  a.say({ t: 'create', name: 'Solo' });
  a.say({ t: 'begin' });
  a.say({ t: 'tutorialDone' });
  const late = new FakeSocket();
  mgr.attach(late);
  late.say({ t: 'join', code: a.me.code, name: 'Late' });
  assert.equal(late.inbox.at(-1).t, 'error');
  late.say({ t: 'join', code: 'ZZZZ', name: 'Late' });
  assert.equal(late.inbox.at(-1).code, 'nolobby');
  await wait(300);
  assert.equal(a.state.phase, 'results', 'a solo run ends without a playoff');
  assert.equal(a.state.results[0].rank, 1);
  mgr.lobbies.forEach((l) => l.dispose());
  clearInterval(mgr.sweeper);
});
