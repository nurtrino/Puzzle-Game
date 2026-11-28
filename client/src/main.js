// Heliograph — application. Boots the engine, then follows the server's match
// state: lobby → training → synchronised countdown → the climb → (playoff) → results.

import { Assets } from './assets.js';
import { Engine } from './engine.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import { Net } from './net.js';
import { UI, clock } from './ui.js';
import { Play } from './play.js';
import { TUTORIAL } from '/shared/tutorial.js';

const params = new URLSearchParams(location.search);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ───────────────────────────────────────────── settings (per browser)
const settings = {
  name: '',
  sensitivity: 1,
  invertY: false,
  bob: true,
  volume: 0.7,
  quality: null,
  save() {
    const { save, ...rest } = this;
    try {
      localStorage.setItem('heliograph.settings', JSON.stringify(rest));
    } catch {
      /* private mode */
    }
  },
};
try {
  Object.assign(settings, JSON.parse(localStorage.getItem('heliograph.settings') || '{}'));
} catch {
  /* ignore */
}

function guessQuality() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return 'low';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const r = (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '').toLowerCase();
    if (/swiftshader|llvmpipe|software|basic render/.test(r)) return 'low';
    if (/apple m\d|rtx|radeon rx|geforce gtx 1[0-9]|geforce (rtx|gtx)|arc\b/.test(r)) return 'high';
    return 'medium';
  } catch {
    return 'medium';
  }
}
const quality = ['low', 'medium', 'high'].includes(params.get('q')) ? params.get('q') : settings.quality || guessQuality();
if (!settings.quality) settings.quality = quality;

// ───────────────────────────────────────────── boot
const canvas = document.getElementById('view');
const fade = document.getElementById('fade');
const boot = document.getElementById('boot');
const assets = new Assets();
const engine = new Engine(canvas, assets, quality);
const input = new Input(canvas, settings);
const audio = new Audio(settings);
const ui = new UI(document.getElementById('ui'), input, settings);
const net = new Net();
const play = new Play({ engine, input, ui, audio, settings });

const app = {
  phase: 'home',
  tutorial: null, // { index }
  court: null, // { kind, i } currently loaded
  goAt: 0, // server time at which the loaded court becomes playable
  timeUp: false,
  counting: false,
  swapping: false,
  told: new Set(), // one-time hints already shown this match
  pendingLevel: null,
};
window.__heliograph = { app, play, net, engine, ui, input, settings };

assets.onProgress = (f, label) => {
  document.getElementById('boot-fill').style.width = `${Math.round(f * 100)}%`;
  document.getElementById('boot-note').textContent = { light: 'Catching the light', landscape: 'Unrolling the landscape', stone: 'Laying stone', flora: 'Planting the slope' }[label] || 'Preparing the terrace';
};

for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, () => audio.unlock(), { passive: true });
window.addEventListener('resize', () => engine.resize());
ui.on.volume = (v) => audio.setVolume(v);

// ───────────────────────────────────────────── helpers
const me = () => net.state?.players.find((p) => p.id === net.me?.id);
const inPlayoff = () => !!net.state?.playoff && net.state.playoff.contenders.includes(net.me?.id);

async function swapCourt(level, opts, { withFade = true, view = 'first' } = {}) {
  app.swapping = true;
  if (withFade) {
    fade.classList.add('on');
    await wait(270);
  }
  play.load(level, opts);
  play.setView(view, withFade || view === 'first');
  // compile any new shaders while the screen is covered, so the first step into a court never hitches
  try {
    await Promise.race([Promise.all([engine.renderer.compileAsync(engine.scene, engine.camera), engine.renderer.compileAsync(engine.handScene, engine.camera)]), wait(1500)]);
  } catch {
    /* compile on first draw instead */
  }
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  fade.classList.remove('on');
  app.swapping = false;
}

function showcase() {
  // the first training court doubles as the backdrop behind menus
  if (app.court?.kind === 'showcase') return;
  app.court = { kind: 'showcase' };
  play.active = false;
  play.load(TUTORIAL[0].level, { key: 'showcase' });
  play.setView('orbit');
}

function goHome(message) {
  app.phase = 'home';
  app.tutorial = null;
  ui.hideCount();
  ui.hideWait();
  ui.closePause();
  ui.showHud(false);
  ui.show('home');
  ui.homeError(message || '');
  input.exitLock();
  play.active = false;
  play.setView('orbit');
  showcase();
}

// ───────────────────────────────────────────── training
async function startTutorial(index = 0) {
  app.tutorial = { index };
  app.court = { kind: 'tutorial', i: index };
  const t = TUTORIAL[index];
  ui.hideWait();
  ui.showHud(true, 'tutorial');
  ui.setStation(`${index + 1} / ${TUTORIAL.length}`);
  await swapCourt(t.level, {
    mode: 'tutorial',
    key: 'tutorial' + index,
    steps: t.steps,
    onSolved: async () => {
      if (!app.tutorial || app.tutorial.index !== index) return;
      ui.flash(index + 1 < TUTORIAL.length ? 'Well done' : 'Training complete', t.title);
      await wait(1100);
      if (!app.tutorial || app.tutorial.index !== index) return;
      if (index + 1 < TUTORIAL.length) startTutorial(index + 1);
      else finishTutorial();
    },
  });
  play.active = true;
}

function finishTutorial() {
  if (!app.tutorial) return;
  app.tutorial = null;
  net.send({ t: 'tutorialDone' });
  play.active = false;
  play.setView('orbit');
  input.exitLock();
  ui.showHud(false);
}
ui.on.skipTutorial = finishTutorial;

// ───────────────────────────────────────────── server events
net.on('state', (s) => applyState(s));
net.on('error', (m) => {
  if (app.phase === 'home' || m.code === 'noresume') goHome(m.msg);
  else ui.toast(m.msg);
});
net.on('close', () => {
  if (app.phase !== 'home') ui.toast('Connection lost. Reconnecting…', 6000);
});
net.on('welcome', (m) => {
  if (m.resumed) ui.toast('Reconnected');
});
net.on('cleared', (m) => {
  if (m.id === net.me?.id) return;
  audio.play('rival');
  if (m.playoff) ui.toast(`<b>${escapeHtml(m.name)}</b> cleared the playoff court`);
  else ui.toastCleared(m.name, m.station);
});
net.on('summit', () => {
  play.active = false;
  play.setView('orbit');
  input.exitLock();
  ui.showWait('Summit reached', 'You cleared every station. Enjoy the view while the others climb.');
});
net.on('level', (m) => onLevel(m));

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

async function onLevel(m) {
  const s = net.state;
  const kind = m.kind;
  app.tutorial = null;
  app.timeUp = false;
  const first = !app.court || app.court.kind !== kind;
  app.court = { kind, i: m.i };
  app.goAt = kind === 'playoff' ? s?.playoff?.startAt || 0 : s?.startAt || 0;
  play.active = false;
  ui.hideWait();
  const started = performance.now();
  await swapCourt(
    m.level,
    {
      mode: kind,
      key: `${kind}:${s?.matchNo}:${m.i}`,
      onSolved: (log, seconds) => {
        net.send({ t: 'solved', kind, i: m.i, log });
        play.active = false;
        if (kind === 'playoff') ui.flash('Cleared', 'Playoff court');
        else ui.flash(`Station ${m.i + 1} cleared`, clock(Math.max(0, performance.now() - started)));
      },
    },
    { withFade: !first || net.serverNow() >= app.goAt },
  );
  ui.showHud(true, kind);
  if (kind === 'main') ui.setStation(`${m.i + 1}`);
  else ui.setStation('1 court');
  // things the training courts did not show get one line the first time they appear
  if (kind === 'main' && m.i === 0) app.told = new Set();
  const tell = (key, html) => {
    if (app.told.has(key)) return;
    app.told.add(key);
    ui.toast(html, 10000);
  };
  const L = m.level;
  if (L.items.some((it) => it.t === 2)) tell('splitter', '<b>New object: the splitter.</b> A beam passes straight through it and a copy is sent sideways.');
  if (new Set(L.emitters.map((e) => e.c)).size > 1) tell('colour', '<b>Colours matter.</b> A receiver only accepts light of its own colour.');
  if (L.gates.some((g) => g.src.length > 1)) tell('both', '<b>Two lamps on a gate</b> mean it needs both of its triggers at once.');
  // playable immediately unless a countdown is still running (the frame loop releases it then)
  if (net.serverNow() >= app.goAt && !app.timeUp) play.active = true;
}

function applyState(s) {
  const prev = app.phase;
  app.phase = s.phase;
  const mine = me();
  if (!mine) return;
  switch (s.phase) {
    case 'lobby':
      app.tutorial = null;
      ui.hideCount();
      ui.hideWait();
      ui.closePause();
      ui.showHud(false);
      ui.show('lobby');
      ui.renderLobby(s, net.me.id);
      input.exitLock();
      if (prev !== 'lobby') showcase();
      break;
    case 'tutorial': {
      ui.show(null);
      if (!mine.tutorialDone) {
        if (!app.tutorial) startTutorial(0);
      } else {
        const waiting = s.players.filter((p) => p.online && !p.tutorialDone).map((p) => p.name);
        const host = s.hostId === net.me.id;
        ui.showWait(
          'You are ready',
          waiting.length ? `Still training: ${waiting.join(', ')}. The clock starts for everyone at once.` : 'Starting…',
          host && waiting.length ? 'Start without them' : null,
          () => net.send({ t: 'forceStart' }),
        );
      }
      break;
    }
    case 'countdown':
      if (app.tutorial) {
        app.tutorial = null;
        ui.toast('The host started the round');
      }
      ui.show(null);
      ui.hideWait();
      ui.closePause();
      break;
    case 'playing':
      ui.show(null);
      break;
    case 'playoff':
      ui.show(null);
      ui.closePause();
      if (!inPlayoff()) {
        const names = s.playoff.contenders.map((id) => s.players.find((p) => p.id === id)?.name).filter(Boolean);
        play.active = false;
        play.setView('orbit');
        input.exitLock();
        ui.showHud(false);
        ui.showWait('Playoff', `${names.join(' vs ')}: one fresh court, first to clear it wins.`);
      } else if (s.playoff.finished.includes(net.me.id)) {
        play.active = false;
        play.setView('orbit');
        input.exitLock();
        ui.showHud(false);
        ui.showWait('You cleared it', 'Waiting for the playoff to finish.');
      }
      break;
    case 'results':
      app.tutorial = null;
      ui.hideCount();
      ui.hideWait();
      ui.closePause();
      ui.showHud(false);
      play.active = false;
      play.setView('orbit');
      input.exitLock();
      ui.show('results');
      ui.renderResults(s, net.me.id);
      if (prev !== 'results') audio.play(s.results?.find((r) => r.id === net.me.id)?.rank === 1 ? 'win' : 'timeup');
      break;
    default:
      break;
  }
}

// ───────────────────────────────────────────── menu actions
ui.on.create = (name) => net.create(name).catch(() => ui.homeError('Cannot reach the server.'));
ui.on.join = (code, name) => net.join(code, name).catch(() => ui.homeError('Cannot reach the server.'));
ui.on.begin = () => net.send({ t: 'begin' });
ui.on.minutes = (m) => net.send({ t: 'config', minutes: m });
ui.on.rematch = () => net.send({ t: 'rematch' });
ui.on.breakTie = (rank) => net.send({ t: 'breakTie', rank });
ui.on.leave = () => {
  net.leave();
  goHome();
};
ui.on.resume = () => {
  ui.closePause();
  if (input.device === 'kbm') input.requestLock();
};
ui.on.resetCourt = () => {
  play.reset();
  ui.on.resume();
};
input.onLockChange = (locked) => {
  // Esc releases the pointer before the page ever sees the key: treat that as "pause"
  if (!locked && play.active && play.view === 'first' && input.device === 'kbm' && !ui.menuActive && document.hasFocus()) ui.openPause(app.tutorial ? 'Training is untimed.' : undefined);
};

// ───────────────────────────────────────────── frame loop
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dtMs = Math.min(100, now - last);
  last = now;
  const menu = ui.menuActive;
  // the game only owns mouse and keyboard while you are actually in a court
  input.enabled = !menu && play.active && play.view === 'first';
  const inp = input.poll(dtMs / 1000);
  if (menu || ui.wait.classList.contains('show')) {
    if (inp.nav) ui.nav(inp.nav);
    if (inp.accept) ui.accept();
    if (inp.back || (inp.pause && (ui.paused || ui.settingsOpen))) ui.back();
  } else if (inp.pause && play.active) {
    ui.openPause(app.tutorial ? 'Training is untimed.' : undefined);
    input.exitLock();
  }

  const s = net.state;
  const t = net.serverNow();
  if (s && app.phase !== 'home') {
    // synchronised start: the same server instant releases every player
    let goAt = 0;
    if (s.phase === 'countdown') goAt = s.startAt;
    else if (s.phase === 'playoff' && inPlayoff() && !s.playoff.finished.includes(net.me.id)) goAt = s.playoff.startAt;
    const left = goAt ? Math.ceil((goAt - t) / 1000) : 0;
    if (left > 0) {
      const playoff = s.phase === 'playoff';
      const changed = ui.showCount(playoff ? 'Sudden-death playoff' : 'The climb begins', left, playoff ? 'One court. First to clear it wins.' : `${s.minutes} minutes. As many stations as you can.`);
      if (changed) audio.play('tick');
      app.counting = true;
    } else if (app.counting) {
      app.counting = false;
      ui.hideCount();
      audio.play('go');
      if (app.court && (app.court.kind === 'main' || app.court.kind === 'playoff') && !app.swapping && !app.timeUp) {
        play.active = true;
        if (input.device === 'kbm') input.requestLock();
      }
    }
    if (s.phase === 'playing' || s.phase === 'countdown') {
      ui.setClock(Math.min(s.endsAt - s.startAt, s.endsAt - t));
      ui.setBoard(s.players, net.me.id);
      if (s.phase === 'playing' && t >= s.endsAt && !app.timeUp) {
        app.timeUp = true;
        play.active = false;
        input.exitLock();
        ui.flash('Time', 'Stations are being counted');
        audio.play('timeup');
      }
    } else if (s.phase === 'playoff' && s.playoff) {
      ui.setClock(Math.min(s.playoff.endsAt - s.playoff.startAt, s.playoff.endsAt - t));
      ui.setBoard(
        s.players.filter((p) => s.playoff.contenders.includes(p.id)).map((p) => ({ ...p, solved: s.playoff.finished.includes(p.id) ? 1 : 0 })),
        net.me.id,
        { title: 'Playoff' },
      );
    }
  }
  const playing = play.active && play.view === 'first';
  // while playing, no stray button may hold keyboard focus (Space and Enter are game keys)
  if (playing && !menu) {
    const f = document.activeElement;
    if (f && f !== document.body && f !== canvas) f.blur();
  }
  ui.lockHint(playing && input.device === 'kbm' && !input.locked && !ui.menuActive && play.survey < 0.05);
  play.frame(dtMs, menu || ui.paused ? null : inp);
  engine.render(dtMs);
}

async function start() {
  await assets.load(engine.renderer, quality);
  engine.setup();
  showcase();
  if (params.get('fps')) engine.autoRes = false;
  requestAnimationFrame(frame);
  await wait(120);
  boot.classList.add('gone');
  const resumed = await net.tryResume();
  if (!resumed) goHome();
}

start().catch((e) => {
  console.error(e);
  document.getElementById('boot-note').textContent = 'Could not start: ' + (e?.message || e);
});
