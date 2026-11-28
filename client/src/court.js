// Heliograph — court builder.
// Turns a level (pure data) into the 3D court and keeps it in step with the sim:
// gates sink, plates depress, receivers glow, beams are redrawn, objects glide
// between sockets and the player's hand.
//
// Art direction: a contemporary stone terrace. Board-formed concrete walls with
// bronze caps, still dark pools holding brass instruments, glass balustrades.
// Every mesh here is procedural; to substitute modelled assets, replace the
// make* functions below (each returns a Group with its origin on the floor).

import * as THREE from 'three';
import { CELL, E_OPEN, E_WALL, E_GLASS, E_VEIL, E_GATE, T_MIRROR, T_BLOCK } from '/shared/logic.js';
import { BEAM_COLORS, worldBox } from './assets.js';
import { FLOOR_Y } from './engine.js';

export const WALL_H = 1.25;
export const BEAM_Y = 0.98;
const BED_H = 0.44;
const HDR = (color, k) => new THREE.Color(color).multiplyScalar(k);

// ───────────────────────────────────────────── shared materials & textures
let M = null;
function materials(engine) {
  if (M) return M;
  const a = engine.assets;
  const q = engine.q;
  M = {
    wall: a.material('wall', { fallback: 0x9a958c, normalScale: 0.9, color: 0xf2efe8 }),
    floor: a.material('floor', { fallback: 0xcbbfa8, normalScale: 0.8 }),
    plinth: a.material('plinth', { fallback: 0xb7aa92 }),
    basalt: a.material('plinth', { fallback: 0x3c3a37, color: 0x57504a, normalScale: 1.2 }),
    bronze: new THREE.MeshStandardMaterial({ color: 0x9a7444, metalness: 1, roughness: 0.36 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x3b3027, metalness: 1, roughness: 0.48 }),
    brass: new THREE.MeshStandardMaterial({ color: 0xd9b56a, metalness: 1, roughness: 0.24 }),
    joint: new THREE.MeshStandardMaterial({ color: 0x4a4036, metalness: 0.6, roughness: 0.6 }),
    cap: new THREE.MeshStandardMaterial({ color: 0x2b2927, metalness: 0.15, roughness: 0.5 }),
    water: new THREE.MeshStandardMaterial({ color: 0x0a1418, metalness: 0, roughness: 0.035, envMapIntensity: 1.4 }),
    mirror: new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.012, envMapIntensity: 1.2, side: THREE.DoubleSide }),
    glass: q.physicalGlass
      ? new THREE.MeshPhysicalMaterial({ color: 0xe6f4f0, metalness: 0, roughness: 0.03, transmission: 1, thickness: 0.05, ior: 1.5, envMapIntensity: 1.3, transparent: true, opacity: 1 })
      : new THREE.MeshStandardMaterial({ color: 0xd4ebe6, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.2, envMapIntensity: 2.2, depthWrite: false }),
    prism: new THREE.MeshStandardMaterial({ color: 0xcfeee8, metalness: 0.1, roughness: 0.02, transparent: true, opacity: 0.38, envMapIntensity: 2.4, depthWrite: false }),
  };
  M.glyphs = Array.from({ length: 8 }, (_, i) => glyphTexture(i));
  M.glow = glowTexture();
  return M;
}

function glyphTexture(i) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.translate(128, 128);
  g.strokeStyle = '#fff';
  g.fillStyle = '#fff';
  g.lineWidth = 26;
  g.lineJoin = 'round';
  g.lineCap = 'round';
  const poly = (n, r, rot = -Math.PI / 2) => {
    g.beginPath();
    for (let k = 0; k < n; k++) {
      const a = rot + (k * 2 * Math.PI) / n;
      g[k ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath();
    g.stroke();
  };
  switch (i) {
    case 0:
      g.beginPath();
      g.arc(0, 0, 78, 0, Math.PI * 2);
      g.stroke();
      break;
    case 1:
      g.translate(0, 14);
      poly(3, 92);
      break;
    case 2:
      poly(4, 100, Math.PI / 4);
      break;
    case 3:
      g.beginPath();
      g.moveTo(-76, -76);
      g.lineTo(76, 76);
      g.moveTo(76, -76);
      g.lineTo(-76, 76);
      g.stroke();
      break;
    case 4:
      poly(6, 90, 0);
      break;
    case 5:
      g.beginPath();
      g.moveTo(-84, -40);
      g.lineTo(84, -40);
      g.moveTo(-84, 40);
      g.lineTo(84, 40);
      g.stroke();
      break;
    case 6:
      poly(4, 96, 0);
      break;
    default:
      g.beginPath();
      g.arc(0, 0, 78, Math.PI * 0.15, Math.PI * 1.85);
      g.stroke();
      g.beginPath();
      g.arc(0, 0, 16, 0, Math.PI * 2);
      g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.75)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.2)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// geometry cache (shared by every court)
const G = {};
const geo = (key, make) => G[key] || (G[key] = make());

function shadow(o, cast = true, receive = true) {
  o.castShadow = cast;
  o.receiveShadow = receive;
  return o;
}

function glyphPlane(mats, glyph, size, flat) {
  const mat = new THREE.MeshBasicMaterial({ map: mats.glyphs[glyph % 8], transparent: true, depthWrite: false, color: 0xffffff, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const m = new THREE.Mesh(geo('plane', () => new THREE.PlaneGeometry(1, 1)), mat);
  m.scale.setScalar(size);
  if (flat) m.rotation.x = -Math.PI / 2;
  m.renderOrder = 2;
  return m;
}

// ───────────────────────────────────────────── objects the player carries
export function makeMirror(mats) {
  const g = new THREE.Group();
  const base = shadow(new THREE.Mesh(geo('ibase', () => new THREE.CylinderGeometry(0.3, 0.34, 0.07, 40)), mats.bronze));
  base.position.y = 0.035;
  const stem = shadow(new THREE.Mesh(geo('istem', () => new THREE.CylinderGeometry(0.035, 0.045, 0.56, 16)), mats.bronze));
  stem.position.y = 0.35;
  const collar = shadow(new THREE.Mesh(geo('icollar', () => new THREE.CylinderGeometry(0.07, 0.07, 0.05, 20)), mats.brass));
  collar.position.y = 0.62;
  const pivot = new THREE.Group();
  pivot.position.y = BEAM_Y;
  const frame = shadow(new THREE.Mesh(geo('mframe', () => new THREE.BoxGeometry(0.78, 0.7, 0.05)), mats.bronze));
  const face = new THREE.Mesh(geo('mface', () => new THREE.PlaneGeometry(0.68, 0.6)), mats.mirror);
  face.position.z = 0.027;
  const back = new THREE.Mesh(geo('mface', () => new THREE.PlaneGeometry(0.68, 0.6)), mats.mirror);
  back.position.z = -0.027;
  back.rotation.y = Math.PI;
  pivot.add(frame, face, back);
  g.add(base, stem, collar, pivot);
  g.userData.pivot = pivot;
  return g;
}

export function makeSplitter(mats) {
  const g = new THREE.Group();
  const base = shadow(new THREE.Mesh(geo('ibase', () => new THREE.CylinderGeometry(0.3, 0.34, 0.07, 40)), mats.bronze));
  base.position.y = 0.035;
  const stem = shadow(new THREE.Mesh(geo('istem', () => new THREE.CylinderGeometry(0.035, 0.045, 0.56, 16)), mats.bronze));
  stem.position.y = 0.35;
  const pivot = new THREE.Group();
  pivot.position.y = BEAM_Y;
  // a glass cube standing on its edge, with a half-silvered diagonal
  const cube = new THREE.Mesh(geo('scube', () => new THREE.BoxGeometry(0.5, 0.56, 0.5)), mats.prism);
  cube.rotation.y = Math.PI / 4;
  cube.renderOrder = 3;
  const edges = new THREE.LineSegments(geo('sedges', () => new THREE.EdgesGeometry(new THREE.BoxGeometry(0.5, 0.56, 0.5))), new THREE.LineBasicMaterial({ color: 0xe8d2a0 }));
  edges.rotation.y = Math.PI / 4;
  const diag = new THREE.Mesh(
    geo('sdiag', () => new THREE.PlaneGeometry(0.7, 0.56)),
    new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.02, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }),
  );
  const top = shadow(new THREE.Mesh(geo('scap', () => new THREE.CylinderGeometry(0.1, 0.1, 0.03, 20)), mats.brass));
  top.position.y = 0.3;
  const bottom = top.clone();
  bottom.position.y = -0.3;
  pivot.add(cube, edges, diag, top, bottom);
  // an invisible caster so the glass still grounds itself with a soft shadow
  const caster = new THREE.Mesh(geo('scaster', () => new THREE.BoxGeometry(0.3, 0.5, 0.3)), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  caster.castShadow = true;
  pivot.add(caster);
  g.add(base, stem, pivot);
  g.userData.pivot = pivot;
  return g;
}

export function makeBlock(mats) {
  const g = new THREE.Group();
  const body = shadow(new THREE.Mesh(geo('block', () => worldBox(0.74, 1.14, 0.74, 1.6)), mats.basalt));
  body.position.y = 0.6;
  const foot = shadow(new THREE.Mesh(geo('bfoot', () => new THREE.BoxGeometry(0.8, 0.06, 0.8)), mats.bronze));
  foot.position.y = 0.03;
  const band = shadow(new THREE.Mesh(geo('bband', () => new THREE.BoxGeometry(0.77, 0.05, 0.77)), mats.brass));
  band.position.y = 0.92;
  const cap = shadow(new THREE.Mesh(geo('bcap', () => new THREE.BoxGeometry(0.78, 0.035, 0.78)), mats.bronze));
  cap.position.y = 1.185;
  g.add(body, foot, band, cap);
  return g;
}

// ───────────────────────────────────────────── the court
export class Court {
  constructor(engine, P) {
    this.engine = engine;
    this.P = P;
    const mats = (this.mats = materials(engine));
    const L = P.level;
    const { w, h } = L;
    this.W = w * CELL;
    this.D = h * CELL;
    this.offX = -this.W / 2;
    this.offZ = -this.D / 2;
    this.own = []; // per-court geometries/materials to dispose
    const root = (this.root = new THREE.Group());
    root.position.set(this.offX, FLOOR_Y, this.offZ);
    this.time = 0;

    this._terrace(mats);
    this._edges(mats);
    this._devices(mats);
    this._sockets(mats);
    this._items(mats);
    this._beacon();
    this._beams();
    this._marker();
    engine.scene.add(root);
    engine.clearFootprint(this.W / 2 + 0.6, this.D / 2 + 0.6);
  }

  ownGeo(g) {
    this.own.push(g);
    return g;
  }

  ownMat(m) {
    this.own.push(m);
    return m;
  }

  // ---- floor
  _terrace(mats) {
    const { W, D, root } = this;
    const mprF = mats.floor.userData.metersPerRepeat;
    const top = shadow(new THREE.Mesh(this.ownGeo(worldBox(W + 1.1, 0.16, D + 1.1, mprF)), mats.floor), false, true);
    top.position.set(W / 2, -0.08, D / 2);
    const base = shadow(new THREE.Mesh(this.ownGeo(worldBox(W + 0.8, FLOOR_Y, D + 0.8, mats.plinth.userData.metersPerRepeat)), mats.plinth));
    base.position.set(W / 2, -FLOOR_Y / 2 - 0.02, D / 2);
    root.add(top, base);
    // fine bronze joints mark the tile grid
    const L = this.P.level;
    for (let x = 1; x < L.w; x++) {
      const m = new THREE.Mesh(this.ownGeo(new THREE.BoxGeometry(0.028, 0.004, D)), mats.joint);
      m.position.set(x * CELL, 0.002, D / 2);
      m.receiveShadow = true;
      root.add(m);
    }
    for (let z = 1; z < L.h; z++) {
      const m = new THREE.Mesh(this.ownGeo(new THREE.BoxGeometry(W, 0.004, 0.028)), mats.joint);
      m.position.set(W / 2, 0.002, z * CELL);
      m.receiveShadow = true;
      root.add(m);
    }
  }

  // ---- walls, glass, veils, gates
  _edges(mats) {
    const { P, root } = this;
    const L = P.level;
    const { w, h } = L;
    const walls = [];
    const posts = new Set();
    this.gates = P.gates.map(() => null);
    this.veils = [];
    const mprW = mats.wall.userData.metersPerRepeat;

    const visit = (kind, cx, cz, alongX, vx0, vz0, vx1, vz1) => {
      if (kind === E_OPEN) return;
      posts.add(vx0 + ',' + vz0);
      posts.add(vx1 + ',' + vz1);
      if (kind === E_WALL) walls.push([cx, cz, alongX]);
      else if (kind === E_GLASS) root.add(this._glass(mats, cx, cz, alongX));
      else if (kind === E_VEIL) root.add(this._veil(cx, cz, alongX));
      else root.add(this._gate(mats, kind - E_GATE, cx, cz, alongX));
    };
    for (let y = 0; y < h; y++) for (let x = 0; x <= w; x++) visit(L.ev[y * (w + 1) + x], x * CELL, (y + 0.5) * CELL, false, x, y, x, y + 1);
    for (let y = 0; y <= h; y++) for (let x = 0; x < w; x++) visit(L.eh[y * w + x], (x + 0.5) * CELL, y * CELL, true, x, y, x + 1, y);

    // walls: three UV-shifted variants so the concrete pattern does not visibly repeat
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const qy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    const one = new THREE.Vector3(1, 1, 1);
    const groups = [[], [], []];
    walls.forEach((wl, i) => groups[(i * 7 + (wl[2] ? 1 : 0)) % 3].push(wl));
    groups.forEach((list, k) => {
      if (!list.length) return;
      const g = geo('wall' + k, () => worldBox(CELL, WALL_H, 0.26, mprW, k * 0.31));
      const im = shadow(new THREE.InstancedMesh(g, mats.wall, list.length));
      list.forEach(([cx, cz, alongX], i) => im.setMatrixAt(i, m4.compose(new THREE.Vector3(cx, WALL_H / 2, cz), alongX ? q : qy, one)));
      root.add(im);
    });
    if (walls.length) {
      const cap = shadow(new THREE.InstancedMesh(geo('wallcap', () => new THREE.BoxGeometry(CELL, 0.035, 0.32)), mats.cap, walls.length));
      walls.forEach(([cx, cz, alongX], i) => cap.setMatrixAt(i, m4.compose(new THREE.Vector3(cx, WALL_H + 0.0175, cz), alongX ? q : qy, one)));
      root.add(cap);
    }
    const plist = [...posts].map((s) => s.split(',').map(Number));
    const post = shadow(new THREE.InstancedMesh(geo('post', () => worldBox(0.36, WALL_H + 0.08, 0.36, mprW, 0.17)), mats.wall, plist.length));
    const pcap = shadow(new THREE.InstancedMesh(geo('postcap', () => new THREE.BoxGeometry(0.43, 0.045, 0.43)), mats.bronze, plist.length));
    plist.forEach(([vx, vz], i) => {
      post.setMatrixAt(i, m4.compose(new THREE.Vector3(vx * CELL, (WALL_H + 0.08) / 2, vz * CELL), q, one));
      pcap.setMatrixAt(i, m4.compose(new THREE.Vector3(vx * CELL, WALL_H + 0.1, vz * CELL), q, one));
    });
    root.add(post, pcap);
  }

  _glass(mats, cx, cz, alongX) {
    const g = new THREE.Group();
    g.position.set(cx, 0, cz);
    if (!alongX) g.rotation.y = Math.PI / 2;
    const kerb = shadow(new THREE.Mesh(geo('kerb', () => worldBox(CELL, 0.16, 0.22, mats.wall.userData.metersPerRepeat, 0.5)), mats.wall));
    kerb.position.y = 0.08;
    const pane = new THREE.Mesh(geo('pane', () => new THREE.BoxGeometry(CELL - 0.34, WALL_H - 0.2, 0.028)), mats.glass);
    pane.position.y = 0.16 + (WALL_H - 0.2) / 2;
    pane.renderOrder = 4;
    const rail = shadow(new THREE.Mesh(geo('rail', () => new THREE.BoxGeometry(CELL, 0.045, 0.09)), mats.bronze));
    rail.position.y = WALL_H - 0.02;
    g.add(kerb, pane, rail);
    return g;
  }

  _veil(cx, cz, alongX) {
    const mat = this.ownMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: { uTime: { value: 0 }, uBump: { value: 0 }, uHeld: { value: 0 } },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform float uTime; uniform float uBump; uniform float uHeld;
          varying vec2 vUv;
          float hash(float n) { return fract(sin(n) * 43758.5453); }
          void main() {
            float strands = 0.0;
            for (int i = 0; i < 3; i++) {
              float fi = float(i);
              float x = vUv.x * (38.0 + fi * 23.0);
              float id = floor(x);
              float f = abs(fract(x) - 0.5);
              float speed = 0.25 + hash(id + fi * 7.0) * 0.55;
              float flow = fract(vUv.y * (0.7 + hash(id) * 0.8) + uTime * speed + hash(id * 1.7));
              strands += smoothstep(0.5, 0.05, f) * smoothstep(0.0, 0.25, flow) * smoothstep(1.0, 0.55, flow) * (0.35 + 0.65 * hash(id + 3.0));
            }
            float edge = smoothstep(0.0, 0.05, vUv.x) * smoothstep(1.0, 0.95, vUv.x);
            float fall = smoothstep(1.02, 0.2, vUv.y) * 0.75 + 0.25;
            vec3 calm = vec3(0.45, 0.9, 1.0);
            vec3 barred = vec3(1.0, 0.5, 0.35);
            vec3 col = mix(calm, barred, clamp(uHeld * 0.55 + uBump, 0.0, 1.0));
            float a = (0.10 + strands * 0.5) * edge * fall * (1.0 + uBump * 1.6);
            gl_FragColor = vec4(col * a * 1.5, a);
          }`,
      }),
    );
    const m = new THREE.Mesh(geo('veil', () => new THREE.PlaneGeometry(CELL - 0.36, WALL_H + 0.25)), mat);
    m.position.set(cx, (WALL_H + 0.25) / 2, cz);
    if (!alongX) m.rotation.y = Math.PI / 2;
    m.renderOrder = 6;
    this.veils.push(mat);
    const g = new THREE.Group();
    g.add(m);
    const sill = new THREE.Mesh(geo('sill', () => new THREE.BoxGeometry(CELL - 0.36, 0.012, 0.12)), this.mats.brass);
    sill.position.set(cx, 0.006, cz);
    if (!alongX) sill.rotation.y = Math.PI / 2;
    g.add(sill);
    return g;
  }

  _gate(mats, gi, cx, cz, alongX) {
    const gate = this.P.gates[gi];
    const g = new THREE.Group();
    g.position.set(cx, 0, cz);
    if (!alongX) g.rotation.y = Math.PI / 2;
    const leaf = new THREE.Group();
    const panel = shadow(new THREE.Mesh(geo('gpanel', () => new THREE.BoxGeometry(CELL - 0.36, WALL_H - 0.04, 0.13)), mats.dark));
    const trim = shadow(new THREE.Mesh(geo('gtrim', () => new THREE.BoxGeometry(CELL - 0.36, 0.05, 0.16)), mats.brass));
    trim.position.y = (WALL_H - 0.04) / 2;
    leaf.add(panel, trim);
    // fine brass inlays give the leaf scale and catch the light
    for (const y of [-0.46, 0.44]) {
      const inlay = new THREE.Mesh(geo('ginlay', () => new THREE.BoxGeometry(CELL - 0.6, 0.012, 0.136)), mats.brass);
      inlay.position.y = y;
      leaf.add(inlay);
    }
    const glyphs = [];
    const pips = [];
    for (const side of [1, -1]) {
      const gl = glyphPlane(mats, gi, 0.56, false);
      gl.position.set(0, 0.06, side * 0.0665);
      if (side < 0) gl.rotation.y = Math.PI;
      leaf.add(gl);
      glyphs.push(gl.material);
      if (gate.src.length > 1) {
        gate.src.forEach((_, k) => {
          const pip = new THREE.Mesh(geo('pip', () => new THREE.CircleGeometry(0.045, 20)), new THREE.MeshBasicMaterial({ color: 0x554433 }));
          pip.position.set((k - (gate.src.length - 1) / 2) * 0.16 * side, -0.36, side * 0.0665);
          if (side < 0) pip.rotation.y = Math.PI;
          leaf.add(pip);
          (pips[k] ||= []).push(pip.material);
        });
      }
    }
    leaf.position.y = (WALL_H - 0.04) / 2;
    g.add(leaf);
    // threshold: a slot the leaf sinks into, lit when the way is open
    const slot = new THREE.Mesh(geo('gslot', () => new THREE.BoxGeometry(CELL - 0.34, 0.008, 0.2)), mats.dark);
    slot.position.y = 0.004;
    const lineMat = new THREE.MeshBasicMaterial({ color: 0x332a20 });
    for (const side of [1, -1]) {
      const line = new THREE.Mesh(geo('gline', () => new THREE.BoxGeometry(CELL - 0.4, 0.01, 0.03)), lineMat);
      line.position.set(0, 0.006, side * 0.13);
      g.add(line);
      const fl = glyphPlane(mats, gi, 0.46, true);
      fl.position.set(0, 0.012, side * 0.62);
      if (side < 0) fl.rotation.z = Math.PI;
      g.add(fl);
      glyphs.push(fl.material);
    }
    g.add(slot);
    this.gates[gi] = { leaf, glyphs, pips, lineMat, open: 0, target: 0 };
    return g;
  }

  // ---- emitters and receivers stand in still pools
  _bed(mats, x, y) {
    const g = new THREE.Group();
    g.position.set((x + 0.5) * CELL, 0, (y + 0.5) * CELL);
    const curb = shadow(new THREE.Mesh(geo('bed', () => worldBox(CELL - 0.3, BED_H, CELL - 0.3, 3, 0.2)), mats.plinth));
    curb.position.y = BED_H / 2;
    const water = new THREE.Mesh(geo('water', () => new THREE.PlaneGeometry(CELL - 0.62, CELL - 0.62)), mats.water);
    water.rotation.x = -Math.PI / 2;
    water.position.y = BED_H + 0.003;
    water.receiveShadow = true;
    const column = shadow(new THREE.Mesh(geo('column', () => new THREE.CylinderGeometry(0.07, 0.1, BEAM_Y - BED_H - 0.1, 20)), mats.bronze));
    column.position.y = BED_H + (BEAM_Y - BED_H - 0.1) / 2;
    const foot = shadow(new THREE.Mesh(geo('cfoot', () => new THREE.CylinderGeometry(0.2, 0.24, 0.05, 28)), mats.bronze));
    foot.position.y = BED_H + 0.025;
    g.add(curb, water, column, foot);
    return g;
  }

  _devices(mats) {
    const { P, root } = this;
    this.receivers = [];
    this.emitters = [];
    // which gate does each source drive?
    this.gateOfReceiver = new Map();
    this.gateOfPlate = new Map();
    P.gates.forEach((gt, gi) => gt.src.forEach(([t, i]) => (t === 'r' ? this.gateOfReceiver : this.gateOfPlate).set(i, gi)));

    P.emitters.forEach((e) => {
      const g = this._bed(mats, e.x, e.y);
      const head = new THREE.Group();
      head.position.y = BEAM_Y;
      head.rotation.y = [0, -Math.PI / 2, Math.PI, Math.PI / 2][e.d];
      const ball = shadow(new THREE.Mesh(geo('ehead', () => new THREE.SphereGeometry(0.17, 28, 20)), mats.bronze));
      const barrel = shadow(new THREE.Mesh(geo('ebarrel', () => new THREE.CylinderGeometry(0.085, 0.11, 0.42, 24).rotateZ(-Math.PI / 2)), mats.brass));
      barrel.position.x = 0.24;
      const lensMat = this.ownMat(new THREE.MeshBasicMaterial({ color: HDR(BEAM_COLORS[e.c], 4.5) }));
      const lens = new THREE.Mesh(geo('elens', () => new THREE.CircleGeometry(0.075, 24).rotateY(Math.PI / 2)), lensMat);
      lens.position.x = 0.452;
      const ring = shadow(new THREE.Mesh(geo('ering', () => new THREE.TorusGeometry(0.2, 0.018, 10, 36).rotateY(Math.PI / 2)), mats.brass));
      ring.position.x = 0.1;
      head.add(ball, barrel, lens, ring);
      // colour is doubled by a count (1, 2 or 3 bands) so it does not rely on hue alone
      for (let k = 0; k <= e.c; k++) {
        const tick = new THREE.Mesh(geo('etick', () => new THREE.TorusGeometry(0.105, 0.012, 8, 28).rotateY(Math.PI / 2)), lensMat);
        tick.position.x = 0.2 + k * 0.07;
        head.add(tick);
      }
      g.add(head);
      root.add(g);
      this.emitters.push({ lensMat });
    });

    P.receivers.forEach((r, i) => {
      const g = this._bed(mats, r.x, r.y);
      const col = BEAM_COLORS[r.c];
      const orbMat = this.ownMat(new THREE.MeshBasicMaterial({ color: HDR(col, 0.16) }));
      const orb = new THREE.Mesh(geo('orb', () => new THREE.SphereGeometry(0.135, 28, 20)), orbMat);
      orb.position.y = BEAM_Y;
      const cageMat = mats.bronze;
      for (let k = 0; k < 3; k++) {
        const hoop = shadow(new THREE.Mesh(geo('hoop', () => new THREE.TorusGeometry(0.2, 0.016, 10, 40)), cageMat));
        hoop.position.y = BEAM_Y;
        if (k === 1) hoop.rotation.y = Math.PI / 2;
        if (k === 2) hoop.rotation.x = Math.PI / 2;
        g.add(hoop);
      }
      // a coloured band on the column tells you which light it wants, even when dark
      const bandMat = this.ownMat(new THREE.MeshBasicMaterial({ color: HDR(col, 0.85) }));
      const band = new THREE.Mesh(geo('rband', () => new THREE.CylinderGeometry(0.095, 0.095, 0.035, 20)), bandMat);
      band.position.y = BEAM_Y - 0.3;
      for (let k = 1; k <= r.c; k++) {
        const extra = band.clone();
        extra.position.y = BEAM_Y - 0.3 - k * 0.07;
        g.add(extra);
      }
      const halo = new THREE.Sprite(this.ownMat(new THREE.SpriteMaterial({ map: mats.glow, color: col, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending })));
      halo.position.y = BEAM_Y;
      halo.scale.setScalar(1.5);
      g.add(orb, band, halo);
      const glyphs = [];
      const gi = this.gateOfReceiver.get(i);
      if (gi !== undefined) {
        for (const [dx, dz, rot] of [
          [0.72, 0.72, 0],
          [-0.72, -0.72, Math.PI],
        ]) {
          const gl = glyphPlane(mats, gi, 0.5, true);
          gl.position.set(dx, BED_H + 0.01, dz);
          gl.rotation.z = rot;
          g.add(gl);
          glyphs.push(gl.material);
        }
      }
      root.add(g);
      this.receivers.push({ orbMat, halo, glyphs, color: col, glow: 0, target: 0 });
    });
  }

  // ---- sockets and plates
  _sockets(mats) {
    const { P, root } = this;
    this.sockets = P.sockets.map((s, i) => {
      const g = new THREE.Group();
      g.position.set((s.x + 0.5) * CELL, 0, (s.y + 0.5) * CELL);
      const out = { group: g, plate: null, glyphs: [], press: 0, target: 0, rimMat: null };
      let top = 0.004;
      if (s.p) {
        const plate = new THREE.Group();
        const disc = shadow(new THREE.Mesh(geo('pdisc', () => new THREE.CylinderGeometry(0.85, 0.88, 0.07, 56)), mats.dark), false, true);
        disc.position.y = 0.035;
        const rimMat = this.ownMat(new THREE.MeshBasicMaterial({ color: 0x4a3b28 }));
        const rim = new THREE.Mesh(geo('prim', () => new THREE.RingGeometry(0.78, 0.83, 64).rotateX(-Math.PI / 2)), rimMat);
        rim.position.y = 0.072;
        plate.add(disc, rim);
        const gi = this.gateOfPlate.get(i);
        if (gi !== undefined) {
          for (const [dz, rot] of [
            [0.58, 0],
            [-0.58, Math.PI],
          ]) {
            const gl = glyphPlane(mats, gi, 0.3, true);
            gl.position.set(0, 0.074, dz);
            gl.rotation.z = rot;
            plate.add(gl);
            out.glyphs.push(gl.material);
          }
        }
        const seat = new THREE.Mesh(geo('pseat', () => new THREE.RingGeometry(0.93, 0.97, 64).rotateX(-Math.PI / 2)), mats.joint);
        seat.position.y = 0.003;
        g.add(plate, seat);
        out.plate = plate;
        out.rimMat = rimMat;
        top = 0.074;
      }
      const ring = new THREE.Mesh(geo('sring', () => new THREE.RingGeometry(0.39, 0.46, 56).rotateX(-Math.PI / 2)), mats.brass);
      ring.position.y = top;
      ring.receiveShadow = true;
      const dot = new THREE.Mesh(geo('sdot', () => new THREE.CircleGeometry(0.05, 20).rotateX(-Math.PI / 2)), mats.brass);
      dot.position.y = top;
      (out.plate || g).add(ring, dot);
      out.top = top;
      root.add(g);
      return out;
    });
    // one highlight ring that hops to whichever socket is targeted
    const hl = new THREE.Mesh(
      geo('hl', () => new THREE.RingGeometry(0.5, 0.6, 64).rotateX(-Math.PI / 2)),
      this.ownMat(new THREE.MeshBasicMaterial({ color: HDR(0xffd9a0, 1.8), transparent: true, opacity: 0, depthWrite: false })),
    );
    hl.renderOrder = 3;
    root.add(hl);
    this.highlight = { mesh: hl, socket: -1, alpha: 0 };
  }

  // ---- carried objects
  _items(mats) {
    const { P } = this;
    this.items = P.level.items.map((it) => {
      const group = it.t === T_MIRROR ? makeMirror(mats) : it.t === T_BLOCK ? makeBlock(mats) : makeSplitter(mats);
      const s = P.sockets[it.s];
      group.position.set((s.x + 0.5) * CELL, this.sockets[it.s].top, (s.y + 0.5) * CELL);
      const yaw = it.t === T_BLOCK ? 0 : it.r ? -Math.PI / 4 : Math.PI / 4;
      if (group.userData.pivot) group.userData.pivot.rotation.y = yaw;
      this.root.add(group);
      return { group, type: it.t, where: it.s, yaw, yawTarget: yaw, tween: null, spin: 0 };
    });
  }

  _beacon() {
    const { P, root } = this;
    const L = P.level;
    const g = new THREE.Group();
    g.position.set((L.exit.x + 0.5) * CELL, 0, (L.exit.y + 0.5) * CELL);
    const gold = 0xffd28a;
    const pad = new THREE.Mesh(geo('xpad', () => new THREE.RingGeometry(0.86, 0.97, 72).rotateX(-Math.PI / 2)), this.ownMat(new THREE.MeshBasicMaterial({ color: HDR(gold, 2.4) })));
    pad.position.y = 0.006;
    const inner = new THREE.Mesh(geo('xin', () => new THREE.RingGeometry(0.5, 0.53, 64).rotateX(-Math.PI / 2)), this.ownMat(new THREE.MeshBasicMaterial({ color: HDR(gold, 1.3) })));
    inner.position.y = 0.006;
    const shaftMat = this.ownMat(
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(gold) } },
        vertexShader: /* glsl */ `
          varying vec2 vUv; varying vec3 vN; varying vec3 vV;
          void main() {
            vUv = uv;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vN = normalize(normalMatrix * normal);
            vV = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform float uTime; uniform vec3 uColor;
          varying vec2 vUv; varying vec3 vN; varying vec3 vV;
          void main() {
            float facing = abs(dot(normalize(vN), normalize(vV)));
            float body = pow(facing, 1.6);
            float rise = smoothstep(1.0, 0.0, vUv.y);
            float shimmer = 0.8 + 0.2 * sin(vUv.y * 26.0 - uTime * 3.0 + vUv.x * 12.566);
            float a = body * rise * rise * shimmer * 0.55;
            gl_FragColor = vec4(uColor * a * 1.7, a);
          }`,
      }),
    );
    const shaft = new THREE.Mesh(geo('xshaft', () => new THREE.CylinderGeometry(0.62, 0.8, 7, 40, 1, true).translate(0, 3.5, 0)), shaftMat);
    shaft.renderOrder = 7;
    const rings = [];
    for (let k = 0; k < 2; k++) {
      const r = new THREE.Mesh(geo('xring' + k, () => new THREE.TorusGeometry(0.42 + k * 0.16, 0.012, 8, 64)), this.mats.brass);
      r.position.y = 1.25 + k * 0.1;
      g.add(r);
      rings.push(r);
    }
    const light = new THREE.PointLight(gold, 5, 7, 1.6);
    light.position.y = 1.2;
    g.add(pad, inner, shaft, light);
    root.add(g);
    this.beacon = { shaftMat, rings, group: g };
  }

  _beams() {
    this.beamGroup = new THREE.Group();
    this.root.add(this.beamGroup);
    this.beamPool = [];
    this.flarePool = [];
    this.beamFade = 1;
    this.beamVersion = -1;
  }

  _beamMesh(i) {
    while (this.beamPool.length <= i) {
      const core = new THREE.Mesh(geo('bcore', () => new THREE.CylinderGeometry(0.017, 0.017, 1, 8, 1, true)), this.ownMat(new THREE.MeshBasicMaterial({ color: 0xffffff })));
      const halo = new THREE.Mesh(
        geo('bhalo', () => new THREE.CylinderGeometry(0.042, 0.042, 1, 12, 1, true)),
        this.ownMat(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })),
      );
      halo.renderOrder = 5;
      const g = new THREE.Group();
      g.add(core, halo);
      this.beamGroup.add(g);
      this.beamPool.push({ g, core, halo });
    }
    return this.beamPool[i];
  }

  _flare(i) {
    while (this.flarePool.length <= i) {
      const s = new THREE.Sprite(this.ownMat(new THREE.SpriteMaterial({ map: this.mats.glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
      s.renderOrder = 8;
      this.beamGroup.add(s);
      this.flarePool.push(s);
    }
    return this.flarePool[i];
  }

  _drawBeams(beams) {
    let nf = 0;
    beams.forEach((b, i) => {
      const [x0, y0, x1, y1, c, end] = b;
      const m = this._beamMesh(i);
      const ax = x0 * CELL;
      const az = y0 * CELL;
      const bx = x1 * CELL;
      const bz = y1 * CELL;
      const len = Math.max(0.001, Math.hypot(bx - ax, bz - az));
      m.g.visible = true;
      m.g.position.set((ax + bx) / 2, BEAM_Y, (az + bz) / 2);
      m.g.rotation.set(Math.abs(bz - az) > Math.abs(bx - ax) ? Math.PI / 2 : 0, 0, Math.abs(bz - az) > Math.abs(bx - ax) ? 0 : Math.PI / 2);
      m.g.scale.set(1, len, 1);
      m.core.material.color.copy(BEAM_COLORS[c]).multiplyScalar(3.2).lerp(new THREE.Color(3.4, 3.4, 3.4), 0.2);
      m.halo.material.color.copy(BEAM_COLORS[c]);
      if (end) {
        const f = this._flare(nf++);
        f.visible = true;
        f.position.set(bx, BEAM_Y, bz);
        f.material.color.copy(BEAM_COLORS[c]);
        f.material.opacity = end === 2 ? 0.95 : 0.7;
        f.scale.setScalar(end === 2 ? 0.9 : 0.42);
      }
    });
    for (let i = beams.length; i < this.beamPool.length; i++) this.beamPool[i].g.visible = false;
    for (let i = nf; i < this.flarePool.length; i++) this.flarePool[i].visible = false;
    this.beamFade = 0;
  }

  _marker() {
    // where you are, shown only in the survey view
    const g = new THREE.Group();
    const mat = this.ownMat(new THREE.MeshBasicMaterial({ color: HDR(0xffffff, 1.6), transparent: true, opacity: 0, depthTest: false, depthWrite: false }));
    const cone = new THREE.Mesh(geo('mcone', () => new THREE.ConeGeometry(0.34, 0.9, 3).rotateX(-Math.PI / 2).scale(1, 0.2, 1)), mat);
    cone.position.y = 1.5;
    const ring = new THREE.Mesh(geo('mring', () => new THREE.RingGeometry(0.5, 0.58, 40).rotateX(-Math.PI / 2)), mat);
    ring.position.y = 1.5;
    g.add(cone, ring);
    g.renderOrder = 20;
    cone.renderOrder = ring.renderOrder = 20;
    this.root.add(g);
    this.marker = { g, mat };
  }

  // ───────────────────────────────────────────── per-frame
  /** Bring visuals in line with the sim. `snap` skips the animations (after a reset). */
  sync(sim, snap = false) {
    const { P } = this;
    const ev = sim.ev;
    this.gates.forEach((g, i) => {
      if (!g) return;
      g.target = ev.open[i] ? 1 : 0;
      if (snap) g.open = g.target;
      g.pips.forEach((mats, k) => {
        const [t, idx] = P.gates[i].src[k];
        const on = t === 'r' ? ev.lit[idx] : ev.pressed[idx];
        mats.forEach((m) => m.color.copy(on ? HDR(0x7ef0c2, 2.2) : new THREE.Color(0x554433)));
      });
    });
    this.receivers.forEach((r, i) => {
      r.target = ev.lit[i] ? 1 : 0;
      if (snap) r.glow = r.target;
    });
    this.sockets.forEach((s, i) => {
      s.target = ev.pressed[i] ? 1 : 0;
      if (snap) s.press = s.target;
    });
    // objects
    const st = sim.st;
    this.items.forEach((it, i) => {
      const where = st.at[i];
      const yawTarget = it.type === T_BLOCK ? 0 : st.rot[i] ? -Math.PI / 4 : Math.PI / 4;
      if (yawTarget !== it.yawTarget) {
        // always turn the same way round, like a ratchet
        it.yawTarget = yawTarget;
        if (snap) it.yaw = yawTarget;
      }
      if (where !== it.where || snap) {
        it.where = where;
        const g = it.group;
        if (where < 0) {
          this.engine.hand.attach(g);
          it.tween = { t: snap ? 1 : 0, dur: 0.24, p0: g.position.clone(), q0: g.quaternion.clone(), s0: g.scale.x, p1: new THREE.Vector3(0, 0, 0), q1: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.05, -0.5, 0.04)), s1: 1, arc: 0 };
        } else {
          this.root.attach(g);
          const s = P.sockets[where];
          it.tween = { t: snap ? 1 : 0, dur: 0.26, p0: g.position.clone(), q0: g.quaternion.clone(), s0: g.scale.x, p1: new THREE.Vector3((s.x + 0.5) * CELL, this.sockets[where].top, (s.y + 0.5) * CELL), q1: new THREE.Quaternion(), s1: 1, arc: 0.22 };
        }
      }
    });
    this._drawBeams(ev.beams || []);
    if (snap) this.beamFade = 1;
    this.syncedVersion = sim.version;
  }

  update(dt, sim, survey = 0) {
    this.time += dt;
    const t = this.time;
    if (sim && sim.version !== this.syncedVersion) this.sync(sim);
    const k = (rate) => 1 - Math.exp(-rate * dt);

    for (const g of this.gates) {
      if (!g) continue;
      // open quickly, close with a little weight
      g.open += (g.target - g.open) * k(g.target > g.open ? 11 : 14);
      const e = g.open * g.open * (3 - 2 * g.open);
      g.leaf.position.y = (WALL_H - 0.04) / 2 - e * (WALL_H + 0.12);
      const lit = e;
      g.lineMat.color.setRGB(0.2 + lit * 0.5, 0.16 + lit * 2.6, 0.12 + lit * 1.9);
      g.glyphs.forEach((m, i) => {
        if (i < 2) m.color.setRGB(1.5, 1.32, 1.0);
        else m.color.setRGB(1.05 - lit * 0.55, 0.95 + lit * 1.5, 0.8 + lit * 1.0);
      });
    }
    for (const r of this.receivers) {
      r.glow += (r.target - r.glow) * k(9);
      const pulse = 1 + Math.sin(t * 3.2) * 0.06 * r.glow;
      r.orbMat.color.copy(r.color).multiplyScalar(0.16 + r.glow * 5.2 * pulse);
      r.halo.material.opacity = r.glow * 0.55;
      r.glyphs.forEach((m) => m.color.setRGB(1.1 - r.glow * 0.6, 1.0 + r.glow * 1.5, 0.85 + r.glow * 1.0));
    }
    for (const s of this.sockets) {
      if (!s.plate) continue;
      s.press += (s.target - s.press) * k(18);
      s.plate.position.y = -s.press * 0.042;
      s.rimMat.color.setRGB(0.29 + s.press * 0.2, 0.23 + s.press * 2.4, 0.16 + s.press * 1.7);
      s.glyphs.forEach((m) => m.color.setRGB(1.1 - s.press * 0.6, 1.0 + s.press * 1.5, 0.85 + s.press * 1.0));
    }
    for (const it of this.items) {
      const g = it.group;
      if (it.tween) {
        const tw = it.tween;
        tw.t = Math.min(1, tw.t + dt / tw.dur);
        const e = 1 - Math.pow(1 - tw.t, 3);
        g.position.lerpVectors(tw.p0, tw.p1, e);
        g.position.y += Math.sin(Math.PI * e) * tw.arc;
        g.quaternion.slerpQuaternions(tw.q0, tw.q1, e);
        g.scale.setScalar(tw.s0 + (tw.s1 - tw.s0) * e);
        if (tw.t >= 1) it.tween = null;
      } else if (it.where < 0) {
        // gentle life in the hand
        g.position.set(Math.sin(t * 1.3) * 0.012, Math.sin(t * 1.9) * 0.018, 0);
      }
      if (g.userData.pivot) {
        it.yaw += (it.yawTarget - it.yaw) * k(16);
        g.userData.pivot.rotation.y = it.yaw;
      }
    }
    // beams ease in after each change
    if (this.beamFade < 1) {
      this.beamFade = Math.min(1, this.beamFade + dt * 7);
      for (const b of this.beamPool) {
        b.halo.material.opacity = 0.18 * this.beamFade;
        b.g.scale.x = b.g.scale.z = 0.2 + 0.8 * this.beamFade;
      }
    }
    for (const v of this.veils) {
      v.uniforms.uTime.value = t;
      v.uniforms.uHeld.value += ((sim && sim.st.carried >= 0 ? 1 : 0) - v.uniforms.uHeld.value) * k(6);
      v.uniforms.uBump.value = sim ? Math.max(0, 1 - (sim.time - sim.bumpVeil) * 2.2) * (sim.bumpVeil > 0 ? 1 : 0) : 0;
    }
    this.beacon.shaftMat.uniforms.uTime.value = t;
    this.beacon.rings.forEach((r, i) => {
      r.rotation.x = Math.PI / 2 + Math.sin(t * 0.7 + i * 1.7) * 0.5;
      r.rotation.y = t * (0.5 + i * 0.23);
      r.position.y = 1.2 + i * 0.14 + Math.sin(t * 1.1 + i) * 0.05;
    });
    // target highlight
    const hl = this.highlight;
    const want = sim && sim.target && survey < 0.3 ? sim.target.socket : -1;
    if (want >= 0 && want !== hl.socket) {
      hl.socket = want;
      const s = this.P.sockets[want];
      hl.mesh.position.set((s.x + 0.5) * CELL, this.sockets[want].top + 0.004, (s.y + 0.5) * CELL);
    }
    hl.alpha += ((want >= 0 ? 1 : 0) - hl.alpha) * k(14);
    hl.mesh.material.opacity = hl.alpha * (0.55 + 0.3 * Math.sin(t * 5));
    hl.mesh.scale.setScalar(1 + (1 - hl.alpha) * 0.25);
    // survey marker
    if (sim) {
      this.marker.g.position.set(sim.x, 0, sim.z);
      this.marker.g.rotation.y = sim.yaw;
    }
    this.marker.mat.opacity = Math.max(0, survey * 1.4 - 0.4);
    this.marker.g.visible = survey > 0.3;
  }

  /** World position of the player's eyes for a sim position. */
  eye(sim, out, height = 1.64) {
    return out.set(sim.x + this.offX, FLOOR_Y + height, sim.z + this.offZ);
  }

  dispose() {
    // objects still in the hand belong to this court too
    for (const it of this.items) it.group.removeFromParent();
    this.root.removeFromParent();
    for (const o of this.own) o.dispose();
    this.own.length = 0;
  }
}
