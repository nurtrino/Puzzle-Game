// Heliograph — the tutorial.
// Three small hand-built courts that teach every rule. Unlike the climb, these
// are the same for everyone and are not secret. Each court has coach steps:
// a line of guidance and the condition that completes it.

import { E_WALL, E_GLASS, E_VEIL, E_GATE, T_MIRROR, T_BLOCK } from './logic.js';

/** Tiny builder so the courts below read like floor plans. */
function court(w, h) {
  const L = {
    v: 1,
    w,
    h,
    ev: new Array((w + 1) * h).fill(0),
    eh: new Array(w * (h + 1)).fill(0),
    emitters: [],
    receivers: [],
    sockets: [],
    items: [],
    gates: [],
    start: { x: 0, y: 0, d: 0 },
    exit: { x: 0, y: 0 },
  };
  for (let y = 0; y < h; y++) {
    L.ev[y * (w + 1)] = E_WALL;
    L.ev[y * (w + 1) + w] = E_WALL;
  }
  for (let x = 0; x < w; x++) {
    L.eh[x] = E_WALL;
    L.eh[h * w + x] = E_WALL;
  }
  const api = {
    L,
    /** edge on the east side of tile x,y */
    east(x, y, kind) {
      L.ev[y * (w + 1) + x + 1] = kind;
      return api;
    },
    /** edge on the south side of tile x,y */
    south(x, y, kind) {
      L.eh[(y + 1) * w + x] = kind;
      return api;
    },
    wallEast(x, y0, y1) {
      for (let y = y0; y <= y1; y++) api.east(x, y, E_WALL);
      return api;
    },
    gate(src) {
      L.gates.push({ src, any: 0 });
      return E_GATE + L.gates.length - 1;
    },
    socket(x, y, plate = 0) {
      L.sockets.push({ x, y, p: plate });
      return L.sockets.length - 1;
    },
    item(t, s, r = 0) {
      L.items.push({ t, s, r });
      return api;
    },
  };
  return api;
}

// ---- Court 1: light opens gates ------------------------------------------------
//   +───+───+───+───+───+
//   │E>  ·   ○ │        │      ○ = socket on the beam
//   │    @     A      X │      A = gate, opened by the receiver
//   │ M       (r)│      │      M = mirror on its own socket
//   +───+───+───+───+───+
function court1() {
  const c = court(5, 3);
  c.L.emitters.push({ x: 0, y: 0, d: 0, c: 0 });
  c.L.receivers.push({ x: 2, y: 2, c: 0 });
  const onBeam = c.socket(2, 0);
  const rest = c.socket(0, 2);
  c.item(T_MIRROR, rest, 0);
  c.wallEast(2, 0, 2);
  c.east(2, 1, c.gate([['r', 0]]));
  c.L.start = { x: 1, y: 1, d: 0 };
  c.L.exit = { x: 4, y: 1 };
  return {
    level: c.L,
    title: 'Light opens gates',
    steps: [
      { text: 'Move with {move}. Look around with {look}.', done: (s) => s.moved > 2.5 },
      { text: 'Walk up to the mirror and press {interact} to pick it up.', done: (s) => s.sim.st.carried >= 0, focus: rest },
      { text: 'Objects can only be set down on brass rings. Carry the mirror to the ring in the beam and press {interact}.', done: (s) => s.sim.st.at[0] === onBeam, focus: onBeam },
      { text: 'Aim at the mirror and press {rotate} to turn it until the beam reaches the receiver.', done: (s) => s.sim.ev.lit[0] === 1 && s.sim.st.at[0] === onBeam, focus: onBeam },
      { text: 'A lit receiver holds its gate open. Matching symbols show what opens what. Walk into the beacon.', done: (s) => s.sim.solved },
    ],
  };
}

// ---- Court 2: weight, and reaching through doorways ----------------------------
//   +───+───+───+───+───+───+───+
//   │    B     │        │       │
//   │@      ▣  A        C     X │    ▣ = pressure plates (first opens A, second opens C)
//   │          │  ▣     │       │
//   +───+───+───+───+───+───+───+
function court2() {
  const c = court(7, 3);
  const shelf = c.socket(1, 0);
  const plateA = c.socket(2, 1, 1);
  const plateC = c.socket(3, 2, 1);
  c.item(T_BLOCK, shelf);
  c.wallEast(2, 0, 2);
  c.wallEast(4, 0, 2);
  c.east(2, 1, c.gate([['p', plateA]]));
  c.east(4, 1, c.gate([['p', plateC]]));
  c.L.start = { x: 0, y: 1, d: 0 };
  c.L.exit = { x: 6, y: 1 };
  return {
    level: c.L,
    title: 'Weight and reach',
    steps: [
      { text: 'A pressure plate holds its gate open while something rests on it. Step onto the plate and watch the gate.', done: (s) => s.everOnPlate || s.sim.st.at[0] === plateA, focus: plateA },
      { text: 'Your own weight only works while you stand there (though you can still reach things from a plate). Put the block on the plate instead.', done: (s) => s.sim.st.at[0] === plateA, focus: plateA },
      { text: 'Walk through the gate.', done: (s) => s.sim.st.cell % 7 >= 3 },
      { text: 'The next gate needs weight too, and there is only one block. You can reach through an open doorway: stand just past the gate, face back, and take the block with {interact}.', done: (s) => s.sim.st.carried === 0 && s.sim.st.cell % 7 >= 3, focus: plateA },
      { text: 'The gate shut behind you, but you kept the block. Put it on the second plate.', done: (s) => s.sim.st.at[0] === plateC, focus: plateC },
      { text: 'Walk into the beacon.', done: (s) => s.sim.solved },
    ],
  };
}

// ---- Court 3: glass, veils, and the survey view --------------------------------
//   +───+───+───+───+───+───+
//   │E>  B   ·  ┆    ○     │       │      ┆ = glass: light passes, you do not
//   │           ≀          A     X │      ≀ = veil: you pass only with empty hands
//   │    ○      │ M   (r)  │       │
//   +───+───+───+───+───+───+
function court3() {
  const c = court(6, 3);
  c.L.emitters.push({ x: 0, y: 0, d: 0, c: 1 });
  c.L.receivers.push({ x: 4, y: 2, c: 1 });
  const inBeam = c.socket(1, 0);
  const spare = c.socket(1, 2);
  const turn = c.socket(4, 0);
  const shelf = c.socket(3, 2);
  c.item(T_BLOCK, inBeam);
  c.item(T_MIRROR, shelf, 0);
  c.wallEast(2, 0, 2);
  c.east(2, 0, E_GLASS);
  c.east(2, 1, E_VEIL);
  c.wallEast(4, 0, 2);
  c.east(4, 1, c.gate([['r', 0]]));
  c.L.start = { x: 0, y: 1, d: 0 };
  c.L.exit = { x: 5, y: 1 };
  return {
    level: c.L,
    title: 'Glass and veils',
    steps: [
      { text: 'Hold {survey} to rise above the court and read the whole layout.', done: (s) => s.surveyed > 0.6 },
      { text: 'The block is cutting the beam. Move it to the other ring. Glass lets light through, but not you.', done: (s) => s.sim.st.at[0] === spare, focus: inBeam },
      { text: 'The shimmering veil lets you through only with empty hands. Objects stay on their side. Walk through it.', done: (s) => s.sim.st.cell % 6 >= 3 },
      { text: 'Use the mirror on this side to send the beam into the receiver.', done: (s) => s.sim.ev.lit[0] === 1, focus: turn },
      { text: 'Walk into the beacon. Your climb begins when everyone is ready.', done: (s) => s.sim.solved },
    ],
  };
}

export const TUTORIAL = [court1(), court2(), court3()];
