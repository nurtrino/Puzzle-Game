// The Pauli Exclusion Principle — hand-built objects.
// Every instrument is modelled the way it would be made: turned bronze bases and
// columns, cast housings, bevelled bars, real glass. Each function returns a group
// with its origin on the floor at the centre of a tile. To replace one with an
// authored model, load a glTF into the same group and keep the named handles.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CELL } from '/shared/logic.js';
import { PlanarMirror, turned, boxUV } from './materials.js';

export const WALL_H = 1.25; // top of walls and piers
export const COPING = 0.05; // dark stone course on top, flush with the wall faces
export const WALL_T = 0.26; // wall and pier thickness
export const SPAN = CELL - WALL_T; // clear distance between two piers
export const BEAM_Y = 0.98;
export const BED_H = 0.5;

const G = new Map();
const geo = (key, make) => {
  let g = G.get(key);
  if (!g) G.set(key, (g = make()));
  return g;
};
const TILE = 0.3; // metres per detail-texture repeat, the same on every part
const rbox = (w, h, d, r = 0.012, seg = 3) => geo(`rb${w}|${h}|${d}|${r}`, () => boxUV(new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 0.0005, h / 2 - 0.0005, d / 2 - 0.0005)), TILE));
const mesh = (g, m, cast = true, receive = true) => {
  const o = new THREE.Mesh(g, m);
  o.castShadow = cast;
  o.receiveShadow = receive;
  return o;
};
const at = (o, x, y, z) => {
  o.position.set(x, y, z);
  return o;
};

/** Soft dark disc that grounds an object on the floor. */
let blobTex = null;
function contactShadow(radius, strength = 0.42) {
  if (!blobTex) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.75)');
    grad.addColorStop(0.8, 'rgba(0,0,0,0.25)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    blobTex = new THREE.CanvasTexture(c);
  }
  const m = new THREE.Mesh(
    geo('blob', () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)),
    new THREE.MeshBasicMaterial({ map: blobTex, color: 0x000000, transparent: true, opacity: strength, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
  );
  m.scale.setScalar(radius * 2);
  m.position.y = 0.012;
  m.renderOrder = 1;
  m.userData.contact = true;
  return m;
}

// ───────────────────────────────────────────── shared stand: cast base + turned column
function stand(M) {
  const g = new THREE.Group();
  const base = mesh(
    geo('standBase', () =>
      turned([
        [0.0, 0.0],
        [0.3, 0.0],
        [0.306, 0.008],
        [0.306, 0.03],
        [0.292, 0.046],
        [0.25, 0.056],
        [0.2, 0.064],
        [0.15, 0.08],
        [0.105, 0.11],
        [0.085, 0.15],
        [0.08, 0.19],
        [0.0, 0.19],
      ], 56),
    ),
    M.bronze,
  );
  const collar = mesh(
    geo('standCollar', () =>
      turned([
        [0.0, 0.185],
        [0.088, 0.185],
        [0.096, 0.193],
        [0.096, 0.215],
        [0.088, 0.223],
        [0.0, 0.223],
      ], 40),
    ),
    M.brass,
  );
  const column = mesh(
    geo('standColumn', () =>
      turned([
        [0.0, 0.22],
        [0.05, 0.22],
        [0.054, 0.24],
        [0.044, 0.27],
        [0.037, 0.31],
        [0.034, 0.44],
        [0.037, 0.53],
        [0.048, 0.565],
        [0.058, 0.575],
        [0.058, 0.6],
        [0.0, 0.6],
      ], 36),
    ),
    M.bronzeTurned,
  );
  g.add(base, collar, column, contactShadow(0.46));
  return g;
}

// ───────────────────────────────────────────── mirror
export function makeMirror(M, engine) {
  const g = stand(M);
  const pivot = new THREE.Group(); // turns with the mirror's facing
  // yoke: a cross bar and two arms that carry the frame on trunnions
  pivot.add(at(mesh(rbox(0.88, 0.05, 0.07, 0.014), M.bronzeSatin), 0, 0.622, 0));
  for (const sx of [-1, 1]) {
    pivot.add(at(mesh(rbox(0.045, 0.4, 0.07, 0.014), M.bronzeSatin), sx * 0.4175, 0.8, 0));
    const knob = mesh(
      geo('trunnion', () =>
        turned([
          [0.0, 0.0],
          [0.03, 0.0],
          [0.036, 0.006],
          [0.036, 0.02],
          [0.024, 0.03],
          [0.016, 0.05],
          [0.0, 0.052],
        ], 24).rotateZ(-Math.PI / 2),
      ),
      M.brass,
    );
    knob.position.set(sx * 0.44, BEAM_Y, 0);
    knob.scale.x = sx;
    pivot.add(knob);
  }
  // the framed glass: four bevelled bars around a two-sided silvered sheet
  const fw = 0.76;
  const fh = 0.68;
  const bar = 0.052;
  const frame = new THREE.Group();
  frame.position.y = BEAM_Y;
  frame.add(at(mesh(rbox(fw, bar, 0.05, 0.012), M.bronzeSatin), 0, fh / 2 - bar / 2, 0));
  frame.add(at(mesh(rbox(fw, bar, 0.05, 0.012), M.bronzeSatin), 0, -fh / 2 + bar / 2, 0));
  frame.add(at(mesh(rbox(bar, fh - bar * 2, 0.05, 0.012), M.bronzeSatin), fw / 2 - bar / 2, 0, 0));
  frame.add(at(mesh(rbox(bar, fh - bar * 2, 0.05, 0.012), M.bronzeSatin), -fw / 2 + bar / 2, 0, 0));
  const gw = fw - bar * 2 + 0.012;
  const gh = fh - bar * 2 + 0.012;
  const size = engine.q.mirror;
  const front = new PlanarMirror(new THREE.PlaneGeometry(gw, gh), engine, M, size);
  front.position.z = 0.014;
  const back = new PlanarMirror(new THREE.PlaneGeometry(gw, gh), engine, M, size);
  back.position.z = -0.014;
  back.rotation.y = Math.PI;
  // an unseen core so the sheet throws a shadow
  const core = mesh(geo('mcore', () => new THREE.BoxGeometry(gw, gh, 0.02)), M.dark, true, false);
  core.material = M.dark;
  frame.add(front, back, core);
  pivot.add(frame);
  g.add(pivot);
  g.userData.pivot = pivot;
  g.userData.disposables = [front, back];
  return g;
}

// ───────────────────────────────────────────── splitter
export function makeSplitter(M) {
  const g = stand(M);
  const pivot = new THREE.Group();
  const cup = mesh(
    geo('splitCup', () =>
      turned([
        [0.0, 0.6],
        [0.06, 0.6],
        [0.075, 0.62],
        [0.13, 0.66],
        [0.2, 0.69],
        [0.21, 0.705],
        [0.21, 0.72],
        [0.0, 0.72],
      ], 40),
    ),
    M.bronzeTurned,
  );
  pivot.add(cup);
  const head = new THREE.Group();
  head.position.y = BEAM_Y;
  head.rotation.y = Math.PI / 4; // the cube stands corner-on so its diagonal runs along the pivot's X
  const s = 0.44;
  const cube = new THREE.Mesh(geo('splitGlass', () => new THREE.BoxGeometry(s, s + 0.06, s)), M.prism);
  cube.renderOrder = 4;
  head.add(cube);
  // brass cage along the twelve edges
  const e = 0.024;
  const full = s + e;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) head.add(at(mesh(rbox(e, s + 0.06 + e, e, 0.006), M.brassSatin), (sx * s) / 2, 0, (sz * s) / 2));
  }
  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) head.add(at(mesh(rbox(full, e, e, 0.006), M.brassSatin), 0, (sy * (s + 0.06)) / 2, (sz * s) / 2));
    for (const sx of [-1, 1]) head.add(at(mesh(rbox(e, e, full, 0.006), M.brassSatin), (sx * s) / 2, (sy * (s + 0.06)) / 2, 0));
  }
  pivot.add(head);
  // the half-silvered diagonal, in the pivot's frame (so it lines up with the mirror convention)
  const diag = new THREE.Mesh(geo('splitDiag', () => new THREE.PlaneGeometry(s * Math.SQRT2 - 0.02, s + 0.04)), M.halfSilver);
  diag.position.y = BEAM_Y;
  diag.renderOrder = 3;
  pivot.add(diag);
  const finial = mesh(
    geo('splitFinial', () =>
      turned([
        [0.0, 0.0],
        [0.05, 0.0],
        [0.05, 0.012],
        [0.02, 0.03],
        [0.026, 0.05],
        [0.0, 0.066],
      ], 24),
    ),
    M.brass,
  );
  finial.position.y = BEAM_Y + (s + 0.06) / 2 + e / 2;
  pivot.add(finial);
  // glass barely shadows; a small unseen core keeps the object grounded
  const core = mesh(geo('splitCore', () => new THREE.BoxGeometry(0.2, 0.3, 0.2)), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }), true, false);
  core.position.y = BEAM_Y;
  pivot.add(core);
  g.add(pivot);
  g.userData.pivot = pivot;
  return g;
}

// ───────────────────────────────────────────── block (the weight)
export function makeBlock(M) {
  const g = new THREE.Group();
  const w = 0.72;
  const h = 1.1;
  // a recessed foot that sits inside the brass ring, so the body floats a shadow-gap above the floor
  g.add(at(mesh(rbox(0.5, 0.05, 0.5, 0.012), M.bronze), 0, 0.025, 0));
  const body = mesh(
    geo('blockBody', () => boxUV(new RoundedBoxGeometry(w, h, w, 4, 0.03), 0.9)),
    M.basalt,
  );
  body.position.y = 0.05 + h / 2;
  g.add(body);
  for (const y of [0.22, 0.98]) g.add(at(mesh(rbox(w + 0.022, 0.06, w + 0.022, 0.008), M.bronzeSatin), 0, y, 0));
  g.add(at(mesh(rbox(0.5, 0.03, 0.5, 0.01), M.bronze), 0, 0.05 + h + 0.015, 0));
  const eye = mesh(geo('blockEye', () => new THREE.TorusGeometry(0.07, 0.017, 12, 32)), M.brass);
  eye.position.y = 0.05 + h + 0.03 + 0.062;
  g.add(eye);
  g.add(at(mesh(geo('blockBoss', () => turned([[0, 0], [0.045, 0], [0.045, 0.018], [0.03, 0.03], [0, 0.03]], 24)), M.brass), 0, 0.05 + h + 0.03, 0));
  g.add(contactShadow(0.62, 0.5));
  return g;
}

// ───────────────────────────────────────────── the stone bed an instrument stands in
export function makeBed(M) {
  const g = new THREE.Group();
  const mpr = M.plinth.userData.metersPerRepeat;
  const curb = mesh(geo('bedCurb', () => boxUV(new THREE.BoxGeometry(CELL, BED_H - 0.06, CELL).translate(0, (BED_H - 0.06) / 2, 0), mpr)), M.plinth);
  g.add(curb);
  // a coping frame, flush with the curb, around a still pool
  const cw = 0.3;
  const mf = M.floor.userData.metersPerRepeat;
  const long = geo('bedCopeL', () => boxUV(new THREE.BoxGeometry(CELL, 0.06, cw), mf));
  const short = geo('bedCopeS', () => boxUV(new THREE.BoxGeometry(cw, 0.06, CELL - cw * 2), mf));
  for (const s of [-1, 1]) {
    g.add(at(mesh(long, M.floor), 0, BED_H - 0.03, s * (CELL / 2 - cw / 2)));
    g.add(at(mesh(short, M.floor), s * (CELL / 2 - cw / 2), BED_H - 0.03, 0));
  }
  const water = new THREE.Mesh(geo('bedWater', () => new THREE.PlaneGeometry(CELL - cw * 2, CELL - cw * 2).rotateX(-Math.PI / 2)), M.water);
  water.position.y = BED_H - 0.045;
  g.add(water);
  // pedestal rising from the water
  const ped = mesh(
    geo('bedPed', () =>
      turned([
        [0.0, 0.0],
        [0.26, 0.0],
        [0.26, 0.035],
        [0.24, 0.05],
        [0.17, 0.062],
        [0.12, 0.085],
        [0.085, 0.125],
        [0.07, 0.17],
        [0.062, 0.3],
        [0.07, 0.35],
        [0.09, 0.37],
        [0.09, 0.39],
        [0.0, 0.39],
      ], 48),
    ),
    M.bronze,
  );
  ped.position.y = BED_H - 0.05;
  g.add(ped);
  return g; // pedestal top is at BED_H + 0.34
}
const PED_TOP = BED_H + 0.34;

/** Colour shown twice: as hue and as a count of bands (1 amber, 2 cyan, 3 rose). */
function colourBands(parent, mat, count, y0) {
  for (let k = 0; k < count; k++) {
    const band = new THREE.Mesh(geo('cband', () => new THREE.CylinderGeometry(0.073, 0.073, 0.022, 28)), mat);
    band.position.y = y0 + k * 0.04;
    parent.add(band);
  }
}

export function makeEmitter(M, colour, index, dirYaw) {
  const g = makeBed(M);
  const lensMat = new THREE.MeshBasicMaterial({ color: colour.clone().multiplyScalar(4.5) });
  const bandMat = new THREE.MeshBasicMaterial({ color: colour.clone().multiplyScalar(1.4) });
  colourBands(g, bandMat, index + 1, BED_H + 0.14);
  const head = new THREE.Group();
  head.position.y = BEAM_Y;
  head.rotation.y = dirYaw;
  // fork
  head.add(at(mesh(rbox(0.06, 0.04, 0.34, 0.01), M.bronzeSatin), 0, PED_TOP - BEAM_Y + 0.02, 0));
  for (const s of [-1, 1]) head.add(at(mesh(rbox(0.05, BEAM_Y - PED_TOP + 0.02, 0.03, 0.008), M.bronzeSatin), 0, (PED_TOP - BEAM_Y) / 2 + 0.01, s * 0.155));
  // lamp body, turned about its optical axis (+X)
  const lamp = mesh(
    geo('lamp', () =>
      turned([
        [0.0, -0.2],
        [0.05, -0.2],
        [0.075, -0.185],
        [0.11, -0.15],
        [0.12, -0.11],
        [0.12, -0.085],
        [0.135, -0.08],
        [0.135, -0.062],
        [0.118, -0.058],
        [0.118, -0.036],
        [0.135, -0.032],
        [0.135, -0.014],
        [0.118, -0.01],
        [0.118, 0.012],
        [0.135, 0.016],
        [0.135, 0.034],
        [0.12, 0.04],
        [0.12, 0.18],
        [0.135, 0.19],
        [0.142, 0.21],
        [0.142, 0.25],
        [0.125, 0.262],
        [0.112, 0.262],
        [0.112, 0.235],
        [0.0, 0.235],
      ], 48).rotateZ(-Math.PI / 2),
    ),
    M.bronze,
  );
  head.add(lamp);
  const bezel = mesh(geo('lampBezel', () => new THREE.TorusGeometry(0.128, 0.012, 12, 40).rotateY(Math.PI / 2)), M.brass);
  bezel.position.x = 0.258;
  head.add(bezel);
  const lens = new THREE.Mesh(geo('lampLens', () => new THREE.CircleGeometry(0.11, 32).rotateY(Math.PI / 2)), lensMat);
  lens.position.x = 0.24;
  head.add(lens);
  for (const s of [-1, 1]) {
    const pin = mesh(geo('lampPin', () => new THREE.CylinderGeometry(0.02, 0.02, 0.05, 16).rotateX(Math.PI / 2)), M.brass);
    pin.position.set(0, 0, s * 0.15);
    head.add(pin);
  }
  g.add(head);
  return { group: g, lensMat, bandMat };
}

export function makeReceiver(M, colour, index, glow) {
  const g = makeBed(M);
  const bandMat = new THREE.MeshBasicMaterial({ color: colour.clone().multiplyScalar(1.1) });
  colourBands(g, bandMat, index + 1, BED_H + 0.14);
  // an armillary: three brass rings around a glass globe with a core that takes the light
  const head = new THREE.Group();
  head.position.y = BEAM_Y;
  const ring = geo('armRing', () => new THREE.TorusGeometry(0.21, 0.013, 12, 56));
  const r1 = mesh(ring, M.brass);
  const r2 = mesh(ring, M.brass);
  r2.rotation.y = Math.PI / 2;
  const r3 = mesh(ring, M.brass);
  r3.rotation.x = Math.PI / 2;
  head.add(r1, r2, r3);
  const orbMat = new THREE.MeshBasicMaterial({ color: colour.clone().multiplyScalar(0.12) });
  head.add(new THREE.Mesh(geo('orbCore', () => new THREE.SphereGeometry(0.105, 32, 24)), orbMat));
  const shell = new THREE.Mesh(geo('orbShell', () => new THREE.SphereGeometry(0.15, 32, 24)), M.prism);
  shell.renderOrder = 4;
  head.add(shell);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: colour, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
  halo.scale.setScalar(1.5);
  head.add(halo);
  // stem from pedestal to globe
  g.add(at(mesh(geo('recStem', () => new THREE.CylinderGeometry(0.022, 0.03, BEAM_Y - 0.21 - PED_TOP, 20)), M.bronzeSatin), 0, (PED_TOP + BEAM_Y - 0.21) / 2, 0));
  g.add(head);
  return { group: g, orbMat, bandMat, halo };
}

// ───────────────────────────────────────────── gate
export function makeGate(M, glyphPlane, glyph, nSources) {
  const g = new THREE.Group();
  const leaf = new THREE.Group();
  const lw = SPAN - 0.012;
  const lh = WALL_H - 0.05;
  leaf.add(mesh(rbox(lw, lh, 0.08, 0.01), M.dark));
  // raised bronze frame
  for (const s of [-1, 1]) {
    leaf.add(at(mesh(rbox(lw, 0.075, 0.115, 0.012), M.bronzeSatin), 0, s * (lh / 2 - 0.0375), 0));
    leaf.add(at(mesh(rbox(0.075, lh - 0.15, 0.115, 0.012), M.bronzeSatin), s * (lw / 2 - 0.0375), 0, 0));
  }
  // rivets along the rails
  const rivetGeo = geo('rivet', () => new THREE.SphereGeometry(0.011, 10, 8));
  const pts = [];
  for (let i = 0; i < 16; i++) {
    const x = -lw / 2 + 0.11 + (i * (lw - 0.22)) / 15;
    for (const y of [lh / 2 - 0.0375, -lh / 2 + 0.0375]) for (const z of [0.0575, -0.0575]) pts.push([x, y, z]);
  }
  for (let i = 0; i < 6; i++) {
    const y = -lh / 2 + 0.14 + (i * (lh - 0.28)) / 5;
    for (const x of [lw / 2 - 0.0375, -lw / 2 + 0.0375]) for (const z of [0.0575, -0.0575]) pts.push([x, y, z]);
  }
  const rivets = new THREE.InstancedMesh(rivetGeo, M.brass, pts.length);
  const m4 = new THREE.Matrix4();
  pts.forEach((p, i) => rivets.setMatrixAt(i, m4.makeTranslation(p[0], p[1], p[2])));
  leaf.add(rivets);
  // central roundel carrying the gate's sign on both faces
  const glyphMats = [];
  const pipMats = [];
  for (const s of [1, -1]) {
    const boss = mesh(
      geo('gateBoss', () =>
        turned([
          [0.25, 0.0],
          [0.3, 0.0],
          [0.3, 0.012],
          [0.285, 0.024],
          [0.265, 0.024],
          [0.255, 0.014],
          [0.25, 0.014],
        ], 56).rotateX(Math.PI / 2),
      ),
      M.brass,
    );
    boss.position.z = s * 0.04;
    if (s < 0) boss.rotation.y = Math.PI;
    leaf.add(boss);
    const field = mesh(geo('gateField', () => new THREE.CircleGeometry(0.252, 56)), M.basalt, false, true);
    field.position.z = s * 0.0535;
    if (s < 0) field.rotation.y = Math.PI;
    leaf.add(field);
    const gl = glyphPlane(glyph, 0.4, false);
    gl.position.set(0, 0, s * 0.0545);
    if (s < 0) gl.rotation.y = Math.PI;
    leaf.add(gl);
    glyphMats.push(gl.material);
    if (nSources > 1) {
      for (let k = 0; k < nSources; k++) {
        const pip = new THREE.Mesh(geo('pip', () => new THREE.CircleGeometry(0.04, 24)), new THREE.MeshBasicMaterial({ color: 0x4a3a2a }));
        pip.position.set((k - (nSources - 1) / 2) * 0.14 * s, -0.42, s * 0.042);
        if (s < 0) pip.rotation.y = Math.PI;
        leaf.add(pip);
        (pipMats[k] ||= []).push(pip.material);
        const rim = mesh(geo('pipRim', () => new THREE.TorusGeometry(0.046, 0.007, 8, 28)), M.brass, false);
        rim.position.copy(pip.position);
        leaf.add(rim);
      }
    }
  }
  leaf.position.y = lh / 2 + 0.006;
  g.add(leaf);
  // threshold the leaf sinks into: a bronze sill with two light lines
  g.add(at(mesh(geo('gateSill', () => boxUV(new THREE.BoxGeometry(SPAN, 0.008, 0.2), TILE)), M.dark, false, true), 0, 0.004, 0));
  const lineMat = new THREE.MeshBasicMaterial({ color: 0x332a20 });
  for (const s of [1, -1]) {
    g.add(at(new THREE.Mesh(geo('gateLine', () => new THREE.BoxGeometry(SPAN - 0.08, 0.004, 0.022)), lineMat), 0, 0.009, s * 0.125));
    const fl = glyphPlane(glyph, 0.44, true);
    fl.position.set(0, 0.012, s * 0.6);
    if (s < 0) fl.rotation.z = Math.PI;
    g.add(fl);
    glyphMats.push(fl.material);
  }
  return { group: g, leaf, restY: lh / 2 + 0.006, glyphMats, pipMats, lineMat };
}

// ───────────────────────────────────────────── glass pane and veil (both span between two piers)
export function makeGlass(M) {
  const g = new THREE.Group();
  g.add(at(mesh(rbox(SPAN, 0.09, 0.075, 0.01), M.bronzeSatin), 0, 0.045, 0));
  const gh = WALL_H - 0.09 - 0.012;
  const pane = new THREE.Mesh(geo('pane', () => new THREE.PlaneGeometry(SPAN, gh)), M.glass);
  pane.position.y = 0.09 + gh / 2;
  pane.renderOrder = 5;
  g.add(pane);
  // the polished top edge of the sheet
  g.add(at(new THREE.Mesh(geo('paneEdge', () => new THREE.BoxGeometry(SPAN, 0.012, 0.016)), M.glassEdge), 0, 0.09 + gh + 0.006, 0));
  const caster = mesh(geo('paneCaster', () => new THREE.PlaneGeometry(SPAN, gh)), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide }), true, false);
  caster.position.copy(pane.position);
  caster.visible = false; // glass shadows are too heavy to be believable; left off
  g.add(caster);
  return g;
}

export function makeVeil(M, material) {
  const g = new THREE.Group();
  const m = new THREE.Mesh(geo('veil', () => new THREE.PlaneGeometry(SPAN, WALL_H + 0.2)), material);
  m.position.y = (WALL_H + 0.2) / 2;
  m.renderOrder = 6;
  g.add(m);
  g.add(at(mesh(geo('veilSill', () => boxUV(new THREE.BoxGeometry(SPAN, 0.008, 0.11), TILE)), M.brassSatin, false, true), 0, 0.004, 0));
  return g;
}

// ───────────────────────────────────────────── socket ring and pressure plate
export function makeSocket(M, onPlate = false) {
  const g = new THREE.Group();
  if (!onPlate) {
    // honed dark stone set into the paving
    const inlay = mesh(geo('sockInlay', () => boxUV(new THREE.CylinderGeometry(0.385, 0.385, 0.004, 64).translate(0, 0.002, 0), 0.9)), M.basalt, false, true);
    g.add(inlay);
  }
  g.add(
    mesh(
      geo('sockRing', () =>
        turned([
          [0.37, 0.0],
          [0.37, 0.007],
          [0.378, 0.011],
          [0.462, 0.011],
          [0.47, 0.007],
          [0.47, 0.0],
        ], 72),
      ),
      M.brass,
      false,
      true,
    ),
  );
  g.add(mesh(geo('sockStud', () => turned([[0.0005, 0.004], [0.05, 0.004], [0.05, 0.008], [0.036, 0.013], [0.0005, 0.015]], 28)), M.brass, false, true));
  return g;
}

export function makePlate(M, glyphPlane, glyph) {
  const fixed = new THREE.Group();
  fixed.add(
    mesh(
      geo('plateCollar', () =>
        turned([
          [0.862, 0.0],
          [0.862, 0.012],
          [0.872, 0.016],
          [0.93, 0.016],
          [0.94, 0.01],
          [0.94, 0.0],
        ], 80),
      ),
      M.bronzeSatin,
      false,
      true,
    ),
  );
  const disc = new THREE.Group();
  disc.add(
    mesh(
      geo('plateDisc', () =>
        turned([
          [0.0, 0.05],
          [0.56, 0.05],
          [0.565, 0.044],
          [0.585, 0.044],
          [0.59, 0.05],
          [0.7, 0.05],
          [0.705, 0.044],
          [0.725, 0.044],
          [0.73, 0.05],
          [0.825, 0.05],
          [0.845, 0.042],
          [0.852, 0.026],
          [0.852, 0.0],
        ], 80),
      ),
      M.dark,
      false,
      true,
    ),
  );
  const rimMat = new THREE.MeshBasicMaterial({ color: 0x4a3b28 });
  const rim = new THREE.Mesh(geo('plateRim', () => new THREE.RingGeometry(0.762, 0.79, 80).rotateX(-Math.PI / 2)), rimMat);
  rim.position.y = 0.0508;
  disc.add(rim);
  const glyphMats = [];
  if (glyph !== undefined) {
    for (const [dz, rot] of [
      [0.645, 0],
      [-0.645, Math.PI],
    ]) {
      const gl = glyphPlane(glyph, 0.2, true);
      gl.position.set(0, 0.052, dz);
      gl.rotation.z = rot;
      disc.add(gl);
      glyphMats.push(gl.material);
    }
  }
  const ring = makeSocket(M, true);
  ring.position.y = 0.05;
  disc.add(ring);
  return { fixed, disc, rimMat, glyphMats, top: 0.059 };
}

export function disposeProps() {
  // geometries are cached for the life of the page; nothing to free between courts
}
