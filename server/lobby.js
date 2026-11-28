// Heliograph — lobby and match state machine.
//
//   lobby ──begin──▶ tutorial ──all done──▶ countdown ──▶ playing ──time──▶ results
//                                                                   │          ▲
//                                                                   └─▶ playoff ┘  (when the lead is tied)
//
// The server owns the clock and the courts. A client only ever holds the court it
// is standing in: the next one is sent after its solve has been checked.

import { randomBytes, randomInt } from 'node:crypto';
import { replay } from '../shared/logic.js';
import { STATIONS } from '../shared/ladder.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const DEFAULTS = {
  minutes: 20,
  countdownMs: 6000,
  playoffCapMs: 4 * 60 * 1000,
  graceMs: 750,
  maxPlayers: 16,
  maxPlayoffRounds: 4,
  hostGraceMs: 20000, // a host who drops mid-match keeps the role this long (covers a page reload)
};

const cleanName = (s) =>
  String(s ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .trim()
    .slice(0, 16) || 'Player';

export class LobbyManager {
  constructor(vault, opts = {}) {
    this.vault = vault;
    this.opts = { ...DEFAULTS, ...opts };
    this.lobbies = new Map();
    this.sweeper = setInterval(() => this.sweep(), 60000);
    this.sweeper.unref?.();
  }

  create() {
    let code;
    do {
      code = Array.from({ length: 4 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    } while (this.lobbies.has(code));
    const lobby = new Lobby(code, this.vault, this.opts);
    this.lobbies.set(code, lobby);
    return lobby;
  }

  get(code) {
    return this.lobbies.get(String(code || '').toUpperCase().trim());
  }

  sweep() {
    const now = Date.now();
    for (const [code, lobby] of this.lobbies) {
      if (!lobby.anyConnected() && now - lobby.lastActive > 10 * 60 * 1000) {
        lobby.dispose();
        this.lobbies.delete(code);
      }
    }
  }

  /** Wire one websocket-like connection (needs .send(string), 'message' and 'close' events). */
  attach(ws) {
    let lobby = null;
    let player = null;
    const send = (msg) => {
      try {
        ws.send(JSON.stringify(msg));
      } catch {
        /* socket already gone */
      }
    };
    ws.on('message', (raw) => {
      let m;
      try {
        m = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!m || typeof m.t !== 'string') return;
      if (m.t === 'ping') return send({ t: 'pong', c: m.c, s: Date.now() });
      if (!player) {
        if (m.t === 'create') {
          lobby = this.create();
          player = lobby.addPlayer(cleanName(m.name), ws);
        } else if (m.t === 'join') {
          const target = this.get(m.code);
          if (!target) return send({ t: 'error', code: 'nolobby', msg: 'No lobby with that code.' });
          const res = target.addPlayer(cleanName(m.name), ws);
          if (res.error) return send({ t: 'error', code: 'join', msg: res.error });
          lobby = target;
          player = res;
        } else if (m.t === 'resume') {
          const target = this.get(m.code);
          const p = target?.resume(String(m.token || ''), ws);
          if (!p) return send({ t: 'error', code: 'noresume', msg: 'That match is no longer available.' });
          lobby = target;
          player = p;
        }
        return;
      }
      try {
        lobby.handle(player, m);
      } catch (e) {
        console.error('lobby error', e); // one bad message must never take the match down
      }
      if (m.t === 'leave') {
        lobby = null;
        player = null;
      }
    });
    ws.on('close', () => {
      if (lobby && player) lobby.disconnect(player, ws);
    });
  }
}

export class Lobby {
  constructor(code, vault, opts) {
    this.code = code;
    this.vault = vault;
    this.opts = opts;
    this.players = new Map();
    this.hostId = null;
    this.phase = 'lobby';
    this.minutes = opts.minutes;
    this.startAt = 0;
    this.endsAt = 0;
    this.levels = [];
    this.playoff = null;
    this.results = null;
    this.timer = null;
    this.nextId = 1;
    this.lastActive = Date.now();
    this.matchNo = 0;
  }

  dispose() {
    clearTimeout(this.timer);
    clearTimeout(this.hostTimer);
  }

  /** Hand the host role to someone who is actually here. */
  reassignHost() {
    const host = this.players.get(this.hostId);
    if (host && host.ws) return;
    const next = [...this.players.values()].find((q) => q.ws);
    if (next) this.hostId = next.id;
    else if (this.phase === 'lobby') this.hostId = null;
    this.broadcastState();
  }

  anyConnected() {
    for (const p of this.players.values()) if (p.ws) return true;
    return false;
  }

  // ------------------------------------------------------------------ players
  addPlayer(name, ws) {
    if (this.phase !== 'lobby' && this.phase !== 'tutorial') return { error: 'That match has already started.' };
    if (this.players.size >= this.opts.maxPlayers) return { error: 'That lobby is full.' };
    const taken = new Set([...this.players.values()].map((p) => p.name.toLowerCase()));
    let unique = name;
    for (let n = 2; taken.has(unique.toLowerCase()); n++) unique = `${name.slice(0, 13)} ${n}`;
    const p = {
      id: this.nextId++,
      token: randomBytes(12).toString('hex'),
      name: unique,
      ws,
      tutorialDone: false,
      solved: 0,
      solveTimes: [],
      unverified: 0,
      rank: 0,
      tb: [], // tie-break history: one entry per playoff taken part in (lower is better)
      playoffNote: null,
    };
    this.players.set(p.id, p);
    if (this.hostId === null) this.hostId = p.id;
    this.sendTo(p, { t: 'welcome', id: p.id, token: p.token, code: this.code });
    this.broadcastState();
    return p;
  }

  resume(token, ws) {
    for (const p of this.players.values()) {
      if (p.token !== token) continue;
      if (p.ws && p.ws !== ws) {
        try {
          p.ws.close();
        } catch {
          /* ignore */
        }
      }
      p.ws = ws;
      this.sendTo(p, { t: 'welcome', id: p.id, token: p.token, code: this.code, resumed: true });
      this.broadcastState();
      // put them back where they were
      if (this.phase === 'playing' || this.phase === 'countdown') this.sendCourt(p);
      else if (this.phase === 'playoff' && this.playoff.contenders.includes(p.id) && !this.playoff.finished.includes(p.id)) {
        this.sendTo(p, { t: 'level', kind: 'playoff', i: this.playoff.round, level: this.playoff.level });
      }
      return p;
    }
    return null;
  }

  disconnect(p, ws) {
    if (p.ws !== ws) return; // replaced by a resumed connection
    p.ws = null;
    this.lastActive = Date.now();
    if (this.phase === 'lobby') {
      this.players.delete(p.id);
    }
    if (this.hostId === p.id) {
      clearTimeout(this.hostTimer);
      if (this.phase === 'lobby' || !p.token) this.reassignHost(); // left for good
      else this.hostTimer = setTimeout(() => this.reassignHost(), this.opts.hostGraceMs);
    }
    if (this.phase === 'tutorial') this.maybeStartCountdown();
    this.broadcastState();
  }

  // ------------------------------------------------------------------ messaging
  sendTo(p, msg) {
    if (!p.ws) return;
    try {
      p.ws.send(JSON.stringify(msg));
    } catch {
      /* ignore */
    }
  }

  broadcast(msg) {
    for (const p of this.players.values()) this.sendTo(p, msg);
  }

  snapshot() {
    return {
      t: 'state',
      code: this.code,
      phase: this.phase,
      hostId: this.hostId,
      minutes: this.minutes,
      stations: STATIONS,
      now: Date.now(),
      startAt: this.startAt,
      endsAt: this.endsAt,
      matchNo: this.matchNo,
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        online: !!p.ws,
        tutorialDone: p.tutorialDone,
        solved: p.solved,
        last: p.solveTimes.length ? p.solveTimes[p.solveTimes.length - 1] : 0,
      })),
      playoff: this.playoff && {
        round: this.playoff.round,
        contenders: this.playoff.contenders,
        finished: this.playoff.finished,
        startAt: this.playoff.startAt,
        endsAt: this.playoff.endsAt,
        forRank: this.playoff.forRank,
      },
      results: this.results,
    };
  }

  broadcastState() {
    this.lastActive = Date.now();
    this.broadcast(this.snapshot());
  }

  // ------------------------------------------------------------------ protocol
  handle(p, m) {
    this.lastActive = Date.now();
    const isHost = p.id === this.hostId;
    switch (m.t) {
      case 'config':
        if (isHost && this.phase === 'lobby') {
          const mins = Number(m.minutes);
          if ([5, 10, 15, 20, 25, 30].includes(mins)) this.minutes = mins;
          this.broadcastState();
        }
        break;
      case 'begin':
        if (isHost && this.phase === 'lobby') this.beginTutorial();
        break;
      case 'tutorialDone':
        if (this.phase === 'tutorial' && !p.tutorialDone) {
          p.tutorialDone = true;
          this.broadcastState();
          this.maybeStartCountdown();
        }
        break;
      case 'forceStart':
        if (isHost && this.phase === 'tutorial') this.startCountdown();
        break;
      case 'solved':
        this.onSolved(p, m);
        break;
      case 'breakTie':
        if (isHost && this.phase === 'results') this.breakTie(Number(m.rank));
        break;
      case 'rematch':
        if (isHost && this.phase === 'results') this.backToLobby();
        break;
      case 'leave': {
        const ws = p.ws;
        if (!ws) break;
        if (this.phase !== 'lobby') p.token = ''; // their score stays on the board, but the seat is closed
        this.disconnect(p, ws);
        break;
      }
      default:
        break;
    }
  }

  // ------------------------------------------------------------------ phases
  beginTutorial() {
    this.matchNo++;
    this.levels = this.vault.dealLadder();
    for (const p of this.players.values()) {
      p.tutorialDone = false;
      p.solved = 0;
      p.solveTimes = [];
      p.unverified = 0;
      p.rank = 0;
      p.tb = [];
      p.playoffNote = null;
    }
    this.results = null;
    this.playoff = null;
    this.phase = 'tutorial';
    this.broadcastState();
  }

  maybeStartCountdown() {
    if (this.phase !== 'tutorial') return;
    const online = [...this.players.values()].filter((p) => p.ws);
    if (online.length && online.every((p) => p.tutorialDone)) this.startCountdown();
  }

  startCountdown() {
    this.phase = 'countdown';
    this.startAt = Date.now() + this.opts.countdownMs;
    this.endsAt = this.startAt + (this.opts.roundMsOverride || this.minutes * 60000);
    this.broadcastState();
    for (const p of this.players.values()) this.sendCourt(p);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.phase = 'playing';
      this.broadcastState();
      this.timer = setTimeout(() => this.endRound(), Math.max(0, this.endsAt - Date.now()) + this.opts.graceMs);
    }, this.opts.countdownMs);
  }

  sendCourt(p) {
    if (p.solved >= this.levels.length) {
      this.sendTo(p, { t: 'summit' });
      return;
    }
    this.sendTo(p, { t: 'level', kind: 'main', i: p.solved, level: this.levels[p.solved].level });
  }

  onSolved(p, m) {
    const now = Date.now();
    if (this.phase === 'playing') {
      if (m.kind === 'playoff') return;
      if (Number(m.i) !== p.solved || p.solved >= this.levels.length) return;
      if (now > this.endsAt + this.opts.graceMs) return;
      const check = replay(this.levels[p.solved].level, m.log);
      if (!check.ok) p.unverified++;
      p.solved++;
      p.solveTimes.push(Math.max(0, now - this.startAt));
      this.broadcast({ t: 'cleared', id: p.id, name: p.name, station: p.solved, verified: check.ok });
      this.broadcastState();
      this.sendCourt(p);
    } else if (this.phase === 'playoff') {
      const po = this.playoff;
      if (m.kind !== 'playoff' || Number(m.i) !== po.round) return;
      if (!po.contenders.includes(p.id) || po.finished.includes(p.id) || now < po.startAt) return;
      const check = replay(po.level, m.log);
      if (!check.ok) p.unverified++;
      po.finished.push(p.id);
      this.broadcast({ t: 'cleared', id: p.id, name: p.name, playoff: true, place: po.finished.length, verified: check.ok });
      this.broadcastState();
      if (po.finished.length >= po.contenders.length - 1) this.endPlayoff();
    }
  }

  endRound() {
    if (this.phase !== 'playing') return;
    this.rank();
    const lead = this.tiedGroup(1);
    if (lead.length > 1) this.startPlayoff(lead, 1, 0);
    else this.showResults();
  }

  /** Order everyone by courts cleared; equal counts share a rank until a playoff separates them. */
  rank() {
    const cmpTb = (a, b) => {
      for (let i = 0; i < Math.max(a.tb.length, b.tb.length); i++) {
        const d = (a.tb[i] ?? 0) - (b.tb[i] ?? 0);
        if (d) return d;
      }
      return 0;
    };
    const cmp = (a, b) => b.solved - a.solved || cmpTb(a, b);
    const list = [...this.players.values()].sort((a, b) => cmp(a, b) || a.id - b.id);
    let rank = 0;
    list.forEach((p, i) => {
      if (i === 0 || cmp(list[i - 1], p) !== 0) rank = i + 1;
      p.rank = rank;
    });
    return list;
  }

  tiedGroup(rank) {
    return [...this.players.values()].filter((p) => p.rank === rank).map((p) => p.id);
  }

  /**
   * Sudden death. Everyone in the tied group gets the same fresh court; places are
   * decided by the order in which they clear it. It ends as soon as only one
   * contender is left (or the cap runs out).
   */
  startPlayoff(ids, forRank, round) {
    clearTimeout(this.timer);
    const solved = this.players.get(ids[0]).solved;
    // a court a little below where the contenders stalled, easier each extra round
    const station = Math.max(2, Math.min(13, solved - 2 - round * 2));
    const { level } = this.vault.deal(station);
    const startAt = Date.now() + this.opts.countdownMs;
    this.playoff = { round, contenders: ids, finished: [], level, forRank, startAt, endsAt: startAt + this.opts.playoffCapMs };
    this.phase = 'playoff';
    this.results = null;
    this.broadcastState();
    for (const id of ids) this.sendTo(this.players.get(id), { t: 'level', kind: 'playoff', i: round, level });
    this.timer = setTimeout(() => this.endPlayoff(), this.opts.countdownMs + this.opts.playoffCapMs + this.opts.graceMs);
  }

  endPlayoff() {
    if (this.phase !== 'playoff') return;
    clearTimeout(this.timer);
    const po = this.playoff;
    if (!po.finished.length) {
      // nobody cracked it in time: deal an easier one to the same contenders
      if (po.round + 1 < this.opts.maxPlayoffRounds) return this.startPlayoff(po.contenders, po.forRank, po.round + 1);
    } else {
      for (const id of po.contenders) {
        const p = this.players.get(id);
        const place = po.finished.indexOf(id);
        p.tb.push(place >= 0 ? place + 1 : 9999);
        p.playoffNote = place === 0 ? 'won the playoff' : place > 0 ? `playoff: ${place + 1}${['st', 'nd', 'rd'][place] || 'th'}` : 'lost the playoff';
      }
    }
    this.playoff = null;
    this.showResults();
  }

  /** Host asks to separate a tied group further down the table. */
  breakTie(rank) {
    const ids = this.tiedGroup(rank);
    if (ids.length > 1) this.startPlayoff(ids, rank, 0);
  }

  showResults() {
    clearTimeout(this.timer);
    const list = this.rank();
    this.phase = 'results';
    this.results = list.map((p) => ({
      id: p.id,
      name: p.name,
      rank: p.rank,
      solved: p.solved,
      last: p.solveTimes.length ? p.solveTimes[p.solveTimes.length - 1] : 0,
      tied: list.filter((q) => q.rank === p.rank).length > 1,
      note: p.playoffNote,
      unverified: p.unverified,
    }));
    this.broadcastState();
  }

  backToLobby() {
    clearTimeout(this.timer);
    this.phase = 'lobby';
    this.playoff = null;
    this.results = null;
    this.levels = [];
    for (const [id, p] of this.players) {
      if (!p.ws) this.players.delete(id);
      else {
        p.tutorialDone = false;
        p.solved = 0;
        p.solveTimes = [];
        p.tb = [];
        p.rank = 0;
        p.playoffNote = null;
      }
    }
    this.broadcastState();
  }
}
