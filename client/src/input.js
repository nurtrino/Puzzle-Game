// Heliograph — input. Keyboard + mouse/trackpad and gamepad feed one small state:
// a move vector, a look delta, two action buttons, survey (hold), reset (hold), pause.
// Everything is layout-independent (physical key codes) and the last device used
// decides which button glyphs the interface shows.

const KEY = {
  forward: ['KeyW'],
  back: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  turnL: ['ArrowLeft'],
  turnR: ['ArrowRight'],
  lookU: ['ArrowUp'],
  lookD: ['ArrowDown'],
  interact: ['KeyE', 'Space', 'Enter'],
  rotate: ['KeyR', 'KeyQ', 'KeyF'],
  survey: ['Tab', 'KeyM', 'ShiftLeft', 'ShiftRight'],
  reset: ['KeyT', 'Backspace'],
  pause: ['Escape', 'KeyP'],
};
const CODE_TO_ACTION = {};
for (const [a, codes] of Object.entries(KEY)) for (const c of codes) CODE_TO_ACTION[c] = a;

export const GLYPHS = {
  kbm: {
    move: '<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>',
    look: 'the mouse or trackpad (or <kbd>←</kbd><kbd>→</kbd>)',
    interact: '<kbd>E</kbd>',
    rotate: '<kbd>R</kbd>',
    survey: '<kbd>Tab</kbd>',
    reset: '<kbd>T</kbd>',
    pause: '<kbd>Esc</kbd>',
  },
  pad: {
    move: '<kbd class="pad">L</kbd>',
    look: '<kbd class="pad">R</kbd>',
    interact: '<kbd class="pad">A</kbd>',
    rotate: '<kbd class="pad">X</kbd>',
    survey: '<kbd class="pad">Y</kbd>',
    reset: '<kbd class="pad">Back</kbd>',
    pause: '<kbd class="pad">Start</kbd>',
  },
};

export class Input {
  constructor(canvas, settings) {
    this.canvas = canvas;
    this.settings = settings;
    this.device = 'kbm';
    this.onDevice = () => {};
    this.codes = new Set(); // physical keys held
    this.down = new Set(); // actions held via keyboard
    this.pressed = new Set(); // edges since last poll
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.locked = false;
    this.wantLock = false;
    this.dragging = false;
    this.padPrev = [];
    this.resetHeld = 0;
    this.turnX = 0;
    this.turnY = 0;
    this.enabled = true; // false while typing in a field / a menu is up
    this.onLockChange = () => {};
    this._bind();
  }

  _setDevice(d) {
    if (this.device !== d) {
      this.device = d;
      this.onDevice(d);
    }
  }

  _bind() {
    const typing = () => {
      const el = document.activeElement;
      return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
    };
    window.addEventListener('keydown', (e) => {
      if (typing()) return;
      const a = CODE_TO_ACTION[e.code];
      if (!a) return;
      if (e.code === 'Tab' || e.code === 'Space' || e.code.startsWith('Arrow') || e.code === 'Backspace') {
        // keep Tab/arrows for menus when the game does not own the keyboard
        if (this.enabled) e.preventDefault();
      }
      if (e.repeat) return;
      this._setDevice('kbm');
      this.codes.add(e.code);
      this.down.add(a);
      this.pressed.add(a);
    });
    window.addEventListener('keyup', (e) => {
      const a = CODE_TO_ACTION[e.code];
      if (!a) return;
      this.codes.delete(e.code);
      // another key bound to the same action may still be held
      if (!KEY[a].some((c) => this.codes.has(c))) this.down.delete(a);
    });
    window.addEventListener('blur', () => {
      this.codes.clear();
      this.down.clear();
      this.dragging = false;
    });
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === this.canvas;
      // only a real release (Esc) counts; a refused request is not a "lost" lock
      if (was !== this.locked) this.onLockChange(this.locked);
    });
    document.addEventListener('pointerlockerror', () => {
      this.locked = false; // browsers refuse capture without a click: the on-screen hint covers it
    });
    this.canvas.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      this._setDevice('kbm');
      if (!this.locked) {
        this.dragging = true;
        this.requestLock();
        return;
      }
      if (e.button === 0) this.pressed.add('interact');
      if (e.button === 2) this.pressed.add('rotate');
    });
    window.addEventListener('mouseup', () => (this.dragging = false));
    window.addEventListener('mousemove', (e) => {
      if (!this.enabled) return;
      if (this.locked || this.dragging) {
        // browsers occasionally report a huge spurious delta on lock; ignore it
        if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
        this.mouseDX += e.movementX;
        this.mouseDY += e.movementY;
      }
    });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('gamepadconnected', () => this._setDevice('pad'));
  }

  requestLock() {
    if (this.locked || !this.canvas.requestPointerLock) return;
    try {
      const p = this.canvas.requestPointerLock({ unadjustedMovement: true });
      if (p && p.catch) p.catch(() => this.canvas.requestPointerLock()?.catch?.(() => {}));
    } catch {
      /* not available: drag-to-look and arrow keys still work */
    }
  }

  exitLock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  _pad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) if (p && p.connected && p.mapping === 'standard') return p;
    for (const p of pads) if (p && p.connected) return p;
    return null;
  }

  /**
   * Read and clear this frame's input.
   * Returns { mx, my, yaw, pitch, interact, rotate, survey, reset, pause, nav }
   * where yaw/pitch are radians to turn this frame.
   */
  poll(dt) {
    const s = this.settings;
    const out = { mx: 0, my: 0, yaw: 0, pitch: 0, interact: false, rotate: false, survey: false, reset: 0, pause: false, nav: null, accept: false, back: false };
    const d = this.down;
    if (d.has('forward')) out.my += 1;
    if (d.has('back')) out.my -= 1;
    if (d.has('right')) out.mx += 1;
    if (d.has('left')) out.mx -= 1;
    const keyTurn = 2.3 * dt;
    if (d.has('turnL')) out.yaw += keyTurn;
    if (d.has('turnR')) out.yaw -= keyTurn;
    if (d.has('lookU')) out.pitch += keyTurn * 0.7;
    if (d.has('lookD')) out.pitch -= keyTurn * 0.7;
    const sens = 0.0021 * s.sensitivity;
    out.yaw -= this.mouseDX * sens;
    out.pitch -= this.mouseDY * sens * (s.invertY ? -1 : 1);
    this.mouseDX = this.mouseDY = 0;
    out.interact = this.pressed.has('interact');
    out.rotate = this.pressed.has('rotate');
    out.pause = this.pressed.has('pause');
    out.survey = d.has('survey');
    let resetDown = d.has('reset');
    this.pressed.clear();

    const pad = this._pad();
    if (pad) {
      const ax = (i) => pad.axes[i] || 0;
      const btn = (i) => !!(pad.buttons[i] && (pad.buttons[i].pressed || pad.buttons[i].value > 0.5));
      const edge = (i) => btn(i) && !this.padPrev[i];
      const stick = (x, y, dead) => {
        const m = Math.hypot(x, y);
        if (m < dead) return [0, 0, 0];
        const k = Math.min(1, (m - dead) / (1 - dead)) / m;
        return [x * k, y * k, 1];
      };
      const [lx, ly, lUsed] = stick(ax(0), ax(1), 0.17);
      const [rx, ry, rUsed] = stick(ax(2), ax(3), 0.14);
      let used = lUsed || rUsed;
      if (lUsed) {
        out.mx += lx;
        out.my -= ly;
      }
      // the stick sets a turn rate; ease toward it so starts and stops feel fluid, not twitchy
      const curve = (v) => Math.sign(v) * Math.pow(Math.abs(v), 1.8);
      const ease = 1 - Math.exp(-dt / 0.055);
      this.turnX += (curve(rx) - this.turnX) * ease;
      this.turnY += (curve(ry) - this.turnY) * ease;
      if (Math.abs(this.turnX) > 0.002 || Math.abs(this.turnY) > 0.002) {
        out.yaw -= this.turnX * 3.0 * s.sensitivity * dt;
        out.pitch -= this.turnY * 1.9 * s.sensitivity * dt * (s.invertY ? -1 : 1);
      }
      if (edge(0) || edge(5) || edge(7)) {
        out.interact = true;
        out.accept = true;
      }
      if (edge(2) || edge(4)) out.rotate = true;
      if (edge(1)) out.back = true;
      if (btn(3) || btn(6)) out.survey = true;
      if (edge(9)) out.pause = true;
      if (btn(8)) resetDown = true;
      if (edge(12)) out.nav = 'up';
      if (edge(13)) out.nav = 'down';
      if (edge(14)) out.nav = 'left';
      if (edge(15)) out.nav = 'right';
      // left stick flicks also move menu focus
      const flick = Math.abs(ly) > 0.6 ? (ly < 0 ? 'up' : 'down') : Math.abs(lx) > 0.6 ? (lx < 0 ? 'left' : 'right') : null;
      if (flick && flick !== this._flick) out.nav = out.nav || flick;
      this._flick = flick;
      for (let i = 0; i < pad.buttons.length; i++) {
        const b = btn(i);
        if (b) used = true;
        this.padPrev[i] = b;
      }
      if (used) this._setDevice('pad');
    }
    this.resetHeld = resetDown ? this.resetHeld + dt : 0;
    out.reset = this.resetHeld;
    return out;
  }
}
