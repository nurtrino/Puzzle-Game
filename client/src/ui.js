// Heliograph — interface layer (plain DOM over the canvas). No game rules here:
// it shows what it is told and reports what was clicked.

import { GLYPHS } from './input.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const el = (html) => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
};
export const clock = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th');

export class UI {
  constructor(root, input, settings) {
    this.root = root;
    this.input = input;
    this.settings = settings;
    this.on = {}; // callbacks set by the app
    this.screen = null;
    this._toastTimers = new Set();
    this._build();
    input.onDevice = () => this.refreshGlyphs();
  }

  g(action) {
    return GLYPHS[this.input.device][action] || '';
  }

  fmt(text) {
    return esc(text).replace(/\{(\w+)\}/g, (_, a) => this.g(a));
  }

  // ───────────────────────────────────────────── construction
  _build() {
    const r = this.root;
    r.innerHTML = '';

    // home
    this.home = el(`
      <section class="screen left vignette" id="s-home">
        <div class="card glass">
          <div class="brand-mark"></div>
          <h1>HELIOGRAPH</h1>
          <p class="tagline">Bend the light. Open the way. Climb as far as you can before the clock runs out.</p>
          <div class="stack">
            <input class="field" id="f-name" maxlength="16" placeholder="Your name" autocomplete="off" spellcheck="false" />
            <button class="btn primary wide" id="b-create">Create a lobby</button>
            <div class="divider">or join one</div>
            <div class="row">
              <input class="field code grow" id="f-code" maxlength="4" placeholder="CODE" autocomplete="off" spellcheck="false" />
              <button class="btn" id="b-join">Join</button>
            </div>
            <div class="error" id="home-error"></div>
          </div>
        </div>
        <div class="foot">
          <button class="btn ghost small" id="b-home-settings">Settings</button>
        </div>
      </section>`);
    r.append(this.home);
    const name = this.home.querySelector('#f-name');
    const code = this.home.querySelector('#f-code');
    name.value = this.settings.name || '';
    const join = new URLSearchParams(location.search).get('join');
    if (join) code.value = join.toUpperCase().slice(0, 4);
    code.addEventListener('input', () => (code.value = code.value.toUpperCase().replace(/[^A-Z]/g, '')));
    const getName = () => {
      const n = name.value.trim();
      if (!n) {
        this.homeError('Enter a name first.');
        name.focus();
        return null;
      }
      this.settings.name = n;
      this.settings.save();
      return n;
    };
    this.home.querySelector('#b-create').onclick = () => {
      const n = getName();
      if (n) this.on.create?.(n);
    };
    const doJoin = () => {
      const n = getName();
      if (!n) return;
      if (code.value.length !== 4) {
        this.homeError('Lobby codes are four letters.');
        code.focus();
        return;
      }
      this.on.join?.(code.value, n);
    };
    this.home.querySelector('#b-join').onclick = doJoin;
    code.addEventListener('keydown', (e) => e.key === 'Enter' && doJoin());
    name.addEventListener('keydown', (e) => e.key === 'Enter' && (code.value.length === 4 ? doJoin() : this.home.querySelector('#b-create').click()));
    this.home.querySelector('#b-home-settings').onclick = () => this.openSettings();

    // lobby
    this.lobby = el(`
      <section class="screen vignette center" id="s-lobby">
        <div class="card wide glass">
          <div class="lobby-head">
            <div>
              <div class="label">Lobby code · click to copy invite</div>
              <div class="code-big" id="l-code" title="Copy invite link"></div>
            </div>
            <div style="text-align:right">
              <div class="label" id="l-count"></div>
              <p id="l-status" style="margin-top:6px"></p>
            </div>
          </div>
          <div class="lobby-grid">
            <div>
              <div class="label">Players</div>
              <div class="players" id="l-players"></div>
            </div>
            <div>
              <div class="label">Round length</div>
              <div class="seg" id="l-minutes" style="margin-top:10px"></div>
              <ul class="rules">
                <li>Everyone trains first, untimed. The clock starts for all at the same moment, once every player is ready.</li>
                <li>Clear as many stations as you can. Each is harder than the last, and you cannot skip.</li>
                <li>Level at the top when time runs out? Sudden-death playoff.</li>
                <li>Nobody has seen these courts. They are dealt from a sealed vault when the match begins.</li>
              </ul>
            </div>
          </div>
          <div class="row" style="margin-top:24px;justify-content:space-between">
            <button class="btn ghost" id="b-leave">Leave</button>
            <div class="row">
              <button class="btn ghost small" id="b-lobby-settings">Settings</button>
              <button class="btn primary" id="b-begin" style="min-width:190px">Begin</button>
            </div>
          </div>
        </div>
      </section>`);
    r.append(this.lobby);
    this.lobby.querySelector('#b-leave').onclick = () => this.on.leave?.();
    this.lobby.querySelector('#b-begin').onclick = () => this.on.begin?.();
    this.lobby.querySelector('#b-lobby-settings').onclick = () => this.openSettings();
    this.lobby.querySelector('#l-code').onclick = () => {
      const c = this.lobby.querySelector('#l-code').textContent;
      const link = `${location.origin}/?join=${c}`;
      navigator.clipboard?.writeText(link).then(
        () => this.toast('Invite link copied'),
        () => this.toast(`Share this code: <b>${esc(c)}</b>`),
      );
    };
    const seg = this.lobby.querySelector('#l-minutes');
    for (const m of [10, 15, 20, 25, 30]) {
      const b = el(`<button data-m="${m}">${m} min</button>`);
      b.onclick = () => this.on.minutes?.(m);
      seg.append(b);
    }

    // HUD
    this.hud = el(`
      <div class="hud" id="hud">
        <div class="hud-top glass pill">
          <div class="hud-cell"><small id="h-clock-label">Time</small><span class="clock" id="h-clock">20:00</span></div>
          <div class="hud-cell"><small id="h-station-label">Station</small><span class="station-num" id="h-station">1</span></div>
        </div>
        <div class="board glass" id="h-board"></div>
        <div class="coach glass" id="h-coach"><div class="step" id="h-coach-step">1</div><div class="text" id="h-coach-text"></div></div>
        <button class="btn small ghost glass skip hold-fill" id="h-skip">Hold to skip training</button>
        <div class="reticle" id="h-reticle"></div>
        <div class="lockhint glass pill" id="h-lock">Click to look around</div>
        <div class="prompt glass pill" id="h-prompt"></div>
        <div class="hints" id="h-hints"></div>
        <div class="holding" id="h-holding"></div>
        <div class="flash" id="h-flash"><div class="big"></div><div class="sub"></div></div>
      </div>`);
    r.append(this.hud);
    this.toasts = el('<div class="toasts" id="toasts"></div>');
    r.append(this.toasts);
    const skip = this.hud.querySelector('#h-skip');
    let holdT = 0;
    let holdRaf = 0;
    const holdStop = () => {
      cancelAnimationFrame(holdRaf);
      holdT = 0;
      skip.style.setProperty('--hold', 0);
    };
    const holdStep = (t0) => {
      holdT = (performance.now() - t0) / 900;
      skip.style.setProperty('--hold', Math.min(1, holdT));
      if (holdT >= 1) {
        holdStop();
        this.on.skipTutorial?.();
      } else holdRaf = requestAnimationFrame(() => holdStep(t0));
    };
    skip.addEventListener('pointerdown', () => holdStep(performance.now()));
    skip.addEventListener('pointerup', holdStop);
    skip.addEventListener('pointerleave', holdStop);
    skip.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && !e.repeat && holdStep(performance.now()));
    skip.addEventListener('keyup', holdStop);

    // countdown
    this.count = el(`
      <div class="count" id="count"><div class="count-inner">
        <div class="count-title" id="c-title"></div>
        <div class="count-num" id="c-num"></div>
        <div class="count-sub" id="c-sub"></div>
      </div></div>`);
    r.append(this.count);

    // waiting / spectating
    this.wait = el(`<div class="wait glass" id="wait"><h3 id="w-title"></h3><p id="w-text"></p><button class="btn small" id="w-btn" style="display:none"></button></div>`);
    r.append(this.wait);
    this.wait.querySelector('#w-btn').onclick = () => this._waitAction?.();

    // results
    this.results = el(`
      <section class="screen vignette center" id="s-results">
        <div class="card wide glass">
          <div class="label" id="r-kicker">Final standings</div>
          <h2 id="r-title" style="margin-top:8px"></h2>
          <p id="r-sub"></p>
          <div class="results" id="r-list"></div>
          <div class="row" style="justify-content:space-between;flex-wrap:wrap">
            <button class="btn ghost" id="r-leave">Leave</button>
            <div class="row" id="r-actions" style="flex-wrap:wrap;justify-content:flex-end"></div>
          </div>
        </div>
      </section>`);
    r.append(this.results);
    this.results.querySelector('#r-leave').onclick = () => this.on.leave?.();

    // pause
    this.pause = el(`
      <div class="overlay" id="pause">
        <div class="card glass">
          <div class="label">Paused</div>
          <h2 style="margin:8px 0 6px">Take a breath</h2>
          <p id="p-note">The clock keeps running.</p>
          <div class="stack" style="margin-top:22px">
            <button class="btn primary wide" id="p-resume">Resume</button>
            <button class="btn wide" id="p-reset">Reset this court</button>
            <button class="btn wide" id="p-settings">Settings</button>
            <button class="btn ghost wide" id="p-leave">Leave match</button>
          </div>
        </div>
      </div>`);
    r.append(this.pause);
    this.pause.querySelector('#p-resume').onclick = () => this.on.resume?.();
    this.pause.querySelector('#p-reset').onclick = () => this.on.resetCourt?.();
    this.pause.querySelector('#p-settings').onclick = () => this.openSettings();
    this.pause.querySelector('#p-leave').onclick = () => this.on.leave?.();

    // settings
    this.settingsEl = el(`
      <div class="overlay" id="settings" style="z-index:4">
        <div class="card glass" style="width:min(520px,100%)">
          <div class="label">Settings</div>
          <div style="margin-top:12px">
            <div class="setting"><span>Look sensitivity</span><input type="range" id="st-sens" min="0.3" max="2.6" step="0.05" /></div>
            <div class="setting"><span>Invert vertical look</span><div class="seg" id="st-invert"><button data-v="0">Off</button><button data-v="1">On</button></div></div>
            <div class="setting"><span>Camera sway while walking</span><div class="seg" id="st-bob"><button data-v="0">Off</button><button data-v="1">On</button></div></div>
            <div class="setting"><span>Volume</span><input type="range" id="st-vol" min="0" max="1" step="0.02" /></div>
            <div class="setting"><span>Graphics<br><small style="color:var(--faint)">applies after reload</small></span><div class="seg" id="st-quality"><button data-v="low">Low</button><button data-v="medium">Medium</button><button data-v="high">High</button></div></div>
          </div>
          <div class="howto" id="st-controls"></div>
          <div class="row" style="margin-top:22px;justify-content:flex-end"><button class="btn primary" id="st-done">Done</button></div>
        </div>
      </div>`);
    r.append(this.settingsEl);
    const S = this.settings;
    const sens = this.settingsEl.querySelector('#st-sens');
    const vol = this.settingsEl.querySelector('#st-vol');
    sens.value = S.sensitivity;
    vol.value = S.volume;
    sens.oninput = () => {
      S.sensitivity = Number(sens.value);
      S.save();
    };
    vol.oninput = () => {
      S.volume = Number(vol.value);
      S.save();
      this.on.volume?.(S.volume);
    };
    const bindSeg = (id, key, parse) => {
      const seg2 = this.settingsEl.querySelector(id);
      const paint = () => seg2.querySelectorAll('button').forEach((b) => b.classList.toggle('on', String(parse(b.dataset.v)) === String(S[key])));
      seg2.querySelectorAll('button').forEach((b) => {
        b.onclick = () => {
          S[key] = parse(b.dataset.v);
          S.save();
          paint();
        };
      });
      paint();
    };
    bindSeg('#st-invert', 'invertY', (v) => v === '1');
    bindSeg('#st-bob', 'bob', (v) => v === '1');
    bindSeg('#st-quality', 'quality', (v) => v);
    this.settingsEl.querySelector('#st-done').onclick = () => this.closeSettings();
    this.refreshGlyphs();
  }

  refreshGlyphs() {
    const rows = [
      ['move', 'Walk'],
      ['look', 'Look'],
      ['interact', 'Take / set down'],
      ['rotate', 'Turn a mirror'],
      ['survey', 'Survey from above (hold)'],
      ['reset', 'Reset the court (hold)'],
    ];
    const kb = GLYPHS.kbm;
    const pad = GLYPHS.pad;
    this.settingsEl.querySelector('#st-controls').innerHTML = rows
      .map(([a, label]) => `<div class="keys">${a === 'look' ? 'Mouse / trackpad / <kbd>←</kbd><kbd>→</kbd>' : kb[a]} &nbsp;·&nbsp; ${pad[a]}</div><div>${label}</div>`)
      .join('');
    this.hud.querySelector('#h-hints').innerHTML = `<span>${this.g('survey')} Survey</span><span>${this.g('reset')} Reset (hold)</span><span>${this.g('pause')} Menu</span>`;
    if (this._coachRaw) this.hud.querySelector('#h-coach-text').innerHTML = this.fmt(this._coachRaw);
    this._promptKey = null;
  }

  // ───────────────────────────────────────────── screens
  show(name) {
    this.screen = name;
    for (const [k, node] of [
      ['home', this.home],
      ['lobby', this.lobby],
      ['results', this.results],
    ]) {
      node.classList.toggle('show', k === name);
    }
    if (name === 'home') setTimeout(() => (this.home.querySelector('#f-name').value ? this.home.querySelector('#b-create') : this.home.querySelector('#f-name')).focus({ preventScroll: true }), 60);
    if (name === 'results') setTimeout(() => this.results.querySelector('#r-actions .btn, #r-leave')?.focus({ preventScroll: true }), 60);
  }

  homeError(msg) {
    this.home.querySelector('#home-error').textContent = msg || '';
  }

  renderLobby(state, meId) {
    const L = this.lobby;
    const host = state.hostId === meId;
    L.querySelector('#l-code').textContent = state.code;
    L.querySelector('#l-count').textContent = `${state.players.length} player${state.players.length === 1 ? '' : 's'}`;
    L.querySelector('#l-status').textContent = host ? 'You are the host. Begin when everyone is in.' : 'Waiting for the host to begin.';
    const list = L.querySelector('#l-players');
    const sig = state.players.map((p) => `${p.id}:${p.name}:${p.online}`).join('|') + state.hostId;
    if (list.dataset.sig !== sig) {
      list.dataset.sig = sig;
      list.innerHTML = state.players
        .map(
          (p) => `<div class="player ${p.id === meId ? 'me' : ''} ${p.online ? '' : 'off'}"><span class="dot ${p.online ? 'ready' : ''}"></span><span class="name">${esc(p.name)}</span><span class="tag">${
            p.id === state.hostId ? 'Host' : ''
          }${p.id === meId ? (p.id === state.hostId ? ' · You' : 'You') : ''}</span></div>`,
        )
        .join('');
    }
    const seg = L.querySelector('#l-minutes');
    seg.classList.toggle('locked', !host);
    seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.m) === state.minutes));
    const begin = L.querySelector('#b-begin');
    begin.style.display = host ? '' : 'none';
    begin.textContent = state.players.length > 1 ? 'Begin training' : 'Begin solo';
    if (host && this.screen === 'lobby' && !L.contains(document.activeElement)) begin.focus({ preventScroll: true });
  }

  renderResults(state, meId) {
    const R = this.results;
    const res = state.results || [];
    const host = state.hostId === meId;
    const winner = res.find((r) => r.rank === 1);
    const me = res.find((r) => r.id === meId);
    const sharedTop = res.filter((r) => r.rank === 1).length > 1;
    R.querySelector('#r-title').textContent = sharedTop ? 'A shared summit' : winner ? (winner.id === meId ? 'You took the summit' : `${winner.name} takes the summit`) : 'Final standings';
    R.querySelector('#r-sub').textContent = me ? `You finished ${ordinal(me.rank)} with ${me.solved} station${me.solved === 1 ? '' : 's'} cleared.` : '';
    R.querySelector('#r-list').innerHTML = res
      .map(
        (r, i) => `<div class="result ${r.rank === 1 ? 'first' : ''} ${r.id === meId ? 'me' : ''}" style="animation-delay:${i * 70}ms">
          <div class="rank">${r.rank}</div>
          <div class="who">${esc(r.name)}<small>${[r.note, r.tied ? 'level' : '', r.unverified ? 'unverified solve' : ''].filter(Boolean).map(esc).join(' · ')}</small></div>
          <div class="time">${r.last ? clock(r.last) : ''}</div>
          <div class="score">${r.solved}<small>stations</small></div>
        </div>`,
      )
      .join('');
    const actions = R.querySelector('#r-actions');
    actions.innerHTML = '';
    if (host) {
      const tiedRanks = [...new Set(res.filter((r) => r.tied).map((r) => r.rank))];
      for (const rank of tiedRanks) {
        const b = el(`<button class="btn small">Playoff for ${ordinal(rank)}</button>`);
        b.onclick = () => this.on.breakTie?.(rank);
        actions.append(b);
      }
      const again = el('<button class="btn primary">New match</button>');
      again.onclick = () => this.on.rematch?.();
      actions.append(again);
    } else {
      actions.append(el('<p style="align-self:center">Waiting for the host.</p>'));
    }
  }

  // ───────────────────────────────────────────── HUD
  showHud(on, mode = 'main') {
    this.hud.classList.toggle('show', !!on);
    this.hud.dataset.mode = mode;
    const training = mode === 'tutorial';
    this.hud.querySelector('#h-board').style.display = training ? 'none' : '';
    this.hud.querySelector('#h-skip').style.display = training ? '' : 'none';
    this.hud.querySelector('#h-clock-label').textContent = training ? 'Training' : mode === 'playoff' ? 'Playoff' : 'Time';
    this.hud.querySelector('#h-station-label').textContent = training ? 'Lesson' : mode === 'playoff' ? 'Sudden death' : 'Station';
    if (training) {
      const c = this.hud.querySelector('#h-clock');
      c.textContent = 'untimed';
      c.className = 'clock';
      c.style.fontSize = '14px';
    } else this.hud.querySelector('#h-clock').style.fontSize = '';
    if (!on) {
      this.coach(null);
      this.prompt(null);
      this.holding(null);
    }
  }

  setClock(ms) {
    const c = this.hud.querySelector('#h-clock');
    const text = clock(ms);
    if (c.textContent !== text) c.textContent = text;
    const cls = 'clock' + (ms <= 10000 ? ' crit' : ms <= 60000 ? ' warn' : '');
    if (c.className !== cls) c.className = cls;
  }

  setStation(text) {
    const n = this.hud.querySelector('#h-station');
    if (n.textContent !== String(text)) n.textContent = text;
  }

  setBoard(players, meId, opts = {}) {
    const board = this.hud.querySelector('#h-board');
    const sorted = [...players].sort((a, b) => b.solved - a.solved || a.last - b.last || a.id - b.id);
    let shown = sorted.slice(0, 6);
    if (!shown.some((p) => p.id === meId)) shown = [...sorted.slice(0, 5), sorted.find((p) => p.id === meId)].filter(Boolean);
    const sig = shown.map((p) => `${p.id}:${p.solved}:${p.online}`).join('|');
    if (board.dataset.sig === sig) return;
    const prev = board.dataset.sig ? Object.fromEntries(board.dataset.sig.split('|').map((s) => s.split(':').slice(0, 2))) : {};
    board.dataset.sig = sig;
    board.innerHTML =
      `<div class="label">${esc(opts.title || 'Stations cleared')}</div>` +
      shown
        .map((p) => {
          const bumped = prev[p.id] !== undefined && Number(prev[p.id]) !== p.solved;
          return `<div class="board-row ${p.id === meId ? 'me' : ''} ${p.online ? '' : 'off'} ${bumped ? 'bump' : ''}"><span class="pos">${sorted.indexOf(p) + 1}</span><span class="name">${esc(p.name)}</span><span class="count">${p.solved}</span></div>`;
        })
        .join('');
  }

  /** The context prompt under the reticle. `t` is the sim's current target. */
  prompt(t, carriedName, itemName) {
    const p = this.hud.querySelector('#h-prompt');
    const ret = this.hud.querySelector('#h-reticle');
    if (!t) {
      if (this._promptKey !== 'none') {
        this._promptKey = 'none';
        p.classList.remove('show');
        ret.classList.remove('hot');
      }
      return;
    }
    const key = `${t.action}|${t.canRotate}|${carriedName}|${itemName}|${this.input.device}`;
    if (key === this._promptKey) return;
    this._promptKey = key;
    const parts = [];
    if (t.action === 'take') parts.push(`<span>${this.g('interact')} Take the ${esc(itemName)}</span>`);
    if (t.action === 'place') parts.push(`<span>${this.g('interact')} Set down the ${esc(carriedName)}</span>`);
    if (t.canRotate) parts.push(`<span>${this.g('rotate')} Turn</span>`);
    p.innerHTML = parts.join('');
    p.classList.add('show');
    ret.classList.add('hot');
  }

  holding(name, extra) {
    const h = this.hud.querySelector('#h-holding');
    const key = (name || '') + (extra || '');
    if (h.dataset.key === key) return;
    h.dataset.key = key;
    h.classList.toggle('show', !!key);
    h.innerHTML = extra ? extra : name ? `Carrying <b>${esc(name)}</b>` : '';
  }

  coach(step, total, text) {
    const c = this.hud.querySelector('#h-coach');
    if (step === null || step === undefined) {
      c.classList.remove('show');
      this._coachRaw = null;
      return;
    }
    if (this._coachRaw === text) return;
    this._coachRaw = text;
    c.querySelector('#h-coach-step').textContent = step;
    c.querySelector('#h-coach-text').innerHTML = this.fmt(text);
    c.classList.add('show');
    c.classList.remove('swap');
    void c.offsetWidth;
    c.classList.add('swap');
  }

  lockHint(on) {
    this.hud.querySelector('#h-lock').classList.toggle('show', !!on);
  }

  reticle(on) {
    this.hud.querySelector('#h-reticle').classList.toggle('hide', !on);
  }

  flash(big, sub = '') {
    const f = this.hud.querySelector('#h-flash');
    f.querySelector('.big').textContent = big;
    f.querySelector('.sub').textContent = sub;
    f.classList.remove('show');
    void f.offsetWidth;
    f.classList.add('show');
  }

  toast(html, ms = 4200) {
    const t = el(`<div class="toast glass"><i></i><span>${html}</span></div>`);
    this.toasts.prepend(t);
    while (this.toasts.children.length > 5) this.toasts.lastElementChild.remove();
    setTimeout(() => {
      t.classList.add('out');
      setTimeout(() => t.remove(), 420);
    }, ms);
  }

  toastCleared(name, station) {
    this.toast(`<b>${esc(name)}</b> cleared station ${station}`);
  }

  showCount(title, num, sub) {
    this.count.classList.add('show');
    this.count.querySelector('#c-title').textContent = title;
    this.count.querySelector('#c-sub').textContent = sub || '';
    const n = this.count.querySelector('#c-num');
    if (n.textContent === String(num)) return false;
    n.textContent = num;
    n.classList.remove('tick');
    void n.offsetWidth;
    n.classList.add('tick');
    return true; // the number changed: time for a tick sound
  }

  hideCount() {
    this.count.classList.remove('show');
    this.count.querySelector('#c-num').textContent = '';
  }

  showWait(title, text, button, action) {
    this.wait.classList.add('show');
    this.wait.querySelector('#w-title').textContent = title;
    this.wait.querySelector('#w-text').textContent = text;
    const b = this.wait.querySelector('#w-btn');
    b.style.display = button ? '' : 'none';
    if (button) b.textContent = button;
    this._waitAction = action;
  }

  hideWait() {
    this.wait.classList.remove('show');
  }

  // ───────────────────────────────────────────── overlays
  openPause(note) {
    this.pause.classList.add('show');
    this.pause.querySelector('#p-note').textContent = note || 'The clock keeps running.';
    setTimeout(() => this.pause.querySelector('#p-resume').focus({ preventScroll: true }), 40);
  }

  closePause() {
    this.pause.classList.remove('show');
  }

  get paused() {
    return this.pause.classList.contains('show');
  }

  openSettings() {
    this.settingsEl.classList.add('show');
    setTimeout(() => this.settingsEl.querySelector('#st-done').focus({ preventScroll: true }), 40);
  }

  closeSettings() {
    this.settingsEl.classList.remove('show');
    if (this.paused) this.pause.querySelector('#p-resume').focus({ preventScroll: true });
  }

  get settingsOpen() {
    return this.settingsEl.classList.contains('show');
  }

  /** Is a menu on screen that should own the keyboard / controller? */
  get menuActive() {
    return this.paused || this.settingsOpen || this.screen === 'home' || this.screen === 'lobby' || this.screen === 'results';
  }

  // ───────────────────────────────────────────── controller navigation of menus
  _scope() {
    if (this.settingsOpen) return this.settingsEl;
    if (this.paused) return this.pause;
    if (this.screen === 'home') return this.home;
    if (this.screen === 'lobby') return this.lobby;
    if (this.screen === 'results') return this.results;
    if (this.wait.classList.contains('show')) return this.wait;
    return null;
  }

  nav(dir) {
    const scope = this._scope();
    if (!scope) return;
    const items = [...scope.querySelectorAll('button, input')].filter((n) => !n.disabled && n.offsetParent !== null && getComputedStyle(n).pointerEvents !== 'none');
    if (!items.length) return;
    const cur = document.activeElement;
    if (cur && cur.type === 'range' && (dir === 'left' || dir === 'right')) {
      cur.value = Number(cur.value) + (dir === 'right' ? 1 : -1) * Number(cur.step || 1) * 2;
      cur.dispatchEvent(new Event('input'));
      return;
    }
    if (!items.includes(cur)) {
      items[0].focus();
      return;
    }
    const a = cur.getBoundingClientRect();
    const ax = a.left + a.width / 2;
    const ay = a.top + a.height / 2;
    let best = null;
    let bestScore = Infinity;
    for (const it of items) {
      if (it === cur) continue;
      const b = it.getBoundingClientRect();
      const dx = b.left + b.width / 2 - ax;
      const dy = b.top + b.height / 2 - ay;
      const along = dir === 'left' ? -dx : dir === 'right' ? dx : dir === 'up' ? -dy : dy;
      const across = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx);
      if (along < 4) continue;
      const score = along + across * 2.5;
      if (score < bestScore) {
        bestScore = score;
        best = it;
      }
    }
    if (best) best.focus();
  }

  accept() {
    const cur = document.activeElement;
    const scope = this._scope();
    if (scope && cur && scope.contains(cur) && cur.tagName === 'BUTTON') cur.click();
  }

  back() {
    if (this.settingsOpen) this.closeSettings();
    else if (this.paused) this.on.resume?.();
  }
}
