// Heliograph — lobby connection. One websocket, auto-reconnect with seat resume,
// and a server-clock estimate so every player's countdown ends on the same instant.

export class Net {
  constructor() {
    this.ws = null;
    this.handlers = {};
    this.offset = 0; // serverNow = Date.now() + offset
    this.bestRtt = Infinity;
    this.me = null; // { id, token, code }
    this.state = null;
    this.connected = false;
    this.closing = false;
    this._retry = 0;
    try {
      const saved = JSON.parse(sessionStorage.getItem('heliograph.seat') || 'null');
      if (saved && saved.code && saved.token) this.saved = saved;
    } catch {
      /* private mode */
    }
  }

  on(type, fn) {
    (this.handlers[type] ||= []).push(fn);
  }

  emit(type, msg) {
    for (const fn of this.handlers[type] || []) fn(msg);
  }

  serverNow() {
    return Date.now() + this.offset;
  }

  connect() {
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return this._opening;
    this._opening = new Promise((resolve, reject) => {
      const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => {
        this.connected = true;
        this._retry = 0;
        this.bestRtt = Infinity;
        for (let i = 0; i < 4; i++) setTimeout(() => this.send({ t: 'ping', c: Date.now() }), i * 350);
        this.emit('open');
        resolve();
      };
      ws.onmessage = (e) => {
        let m;
        try {
          m = JSON.parse(e.data);
        } catch {
          return;
        }
        this._handle(m);
      };
      ws.onclose = () => {
        const was = this.connected;
        this.connected = false;
        if (was) this.emit('close');
        else reject(new Error('offline'));
        if (!this.closing && this.me) this._scheduleResume();
      };
      ws.onerror = () => {};
    });
    return this._opening;
  }

  _scheduleResume() {
    const delay = Math.min(4000, 600 + this._retry * 700);
    this._retry++;
    setTimeout(() => {
      if (this.connected || !this.me) return;
      this.connect()
        .then(() => this.send({ t: 'resume', code: this.me.code, token: this.me.token }))
        .catch(() => {});
    }, delay);
  }

  _handle(m) {
    switch (m.t) {
      case 'pong': {
        const now = Date.now();
        const rtt = now - m.c;
        if (rtt < this.bestRtt) {
          this.bestRtt = rtt;
          this.offset = m.s + rtt / 2 - now;
        }
        return;
      }
      case 'welcome':
        this.me = { id: m.id, token: m.token, code: m.code };
        try {
          sessionStorage.setItem('heliograph.seat', JSON.stringify({ code: m.code, token: m.token }));
        } catch {
          /* ignore */
        }
        break;
      case 'state':
        if (this.bestRtt === Infinity) this.offset = m.now - Date.now();
        this.state = m;
        break;
      default:
        break;
    }
    this.emit(m.t, m);
  }

  send(msg) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(msg));
  }

  async create(name) {
    await this.connect();
    this.send({ t: 'create', name });
  }

  async join(code, name) {
    await this.connect();
    this.send({ t: 'join', code, name });
  }

  /** Try to take back a seat saved in this tab (after a reload). */
  async tryResume() {
    if (!this.saved) return false;
    try {
      await this.connect();
    } catch {
      return false;
    }
    return new Promise((resolve) => {
      const done = (ok) => {
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), 2500);
      this.on('welcome', () => done(true));
      this.on('error', () => done(false));
      this.send({ t: 'resume', code: this.saved.code, token: this.saved.token });
    });
  }

  leave() {
    this.send({ t: 'leave' });
    this.me = null;
    this.state = null;
    this.saved = null;
    try {
      sessionStorage.removeItem('heliograph.seat');
    } catch {
      /* ignore */
    }
  }
}
