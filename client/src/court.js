// The Pauli Exclusion Principle — court builder.
// Turns a court (pure data) into architecture and keeps it in step with the sim.
//
// The architecture is built to be watertight: walls run exactly from pier to pier,
// piers fill every junction, the coping sits flush on top, instrument beds fill
// their tile edge to edge. Nothing overlaps another face, nothing overhangs, and
// there are no slivers between parts. Walls and piers are one merged mesh with
// continuous texture, so a wall reads as one piece of stone.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CELL, E_OPEN, E_WALL, E_GLASS, E_VEIL, E_GATE, T_MIRROR, T_BLOCK } from '/shared/logic.js';
import { BEAM_COLORS } from './assets.js';
import { FLOOR_Y } from './engine.js';
import { createMaterials, boxUV, turned } from './materials.js';
import { WALL_H, COPING, WALL_T, BEAM_Y, BED_H, makeMirror, makeSplitter, makeBlock, makeEmitter, makeReceiver, makeGate, makeGlass, makeVeil, makeSocket, makePlate } from './props.js';

export { WALL_H, BEAM_Y };
const HDR = (color, k) => new THREE.Color(color).multiplyScalar(k);
const HALF = WALL_T / 2;
const AO_MARGIN = 0.6; // metres of floor shading baked beyond the outer wall line
const AO_RES = 24; // pixels per metre in the baked floor shading

// ───────────────────────────────────────────── signs and glow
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

function library(engine) {
  if (engine.mats) return engine.mats;
  const M = createMaterials(engine);
  M.glyphs = Array.from({ length: 8 }, (_, i) => glyphTexture(i));
  M.glow = glowTexture();
  // walls carry a little baked shade where they meet the floor
  M.wallShaded = M.wall.clone();
  M.wallShaded.vertexColors = true;
  M.wallShaded.userData = M.wall.userData;
  const plane = new THREE.PlaneGeometry(1, 1);
  M.glyphPlane = (glyph, size, flat) => {
    const mat = new THREE.MeshBasicMaterial({ map: M.glyphs[glyph % 8], transparent: true, depthWrite: false, color: 0xffffff, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const m = new THREE.Mesh(plane, mat);
    m.scale.setScalar(size);
    if (flat) m.rotation.x = -Math.PI / 2;
    m.renderOrder = 2;
    return m;
  };
  engine.mats = M;
  return M;
}

const G = new Map();
const geo = (key, make) => {
  let g = G.get(key);
  if (!g) G.set(key, (g = make()));
  return g;
};

// ───────────────────────────────────────────── the court
export class Court {
  constructor(engine, P) {
    this.engine = engine;
    this.P = P;
    const M = (this.mats = library(engine));
    const L = P.level;
    const { w, h } = L;
    this.W = w * CELL;
    this.D = h * CELL;
    this.offX = -this.W / 2;
    this.offZ = -this.D / 2;
    this.own = []; // per-court geometries, materials and render targets to free
    const root = (this.root = new THREE.Group());
    root.position.set(this.offX, FLOOR_Y, this.offZ);
    this.time = 0;

    this._structure(M);
    this._terrace(M);
    this._devices(M);
    this._sockets(M);
    this._items(M);
    this._beacon(M);
    this._beams();
    this._marker();
    engine.scene.add(root);
    engine.clearFootprint(this.W / 2 + 1.1, this.D / 2 + 1.1);
  }

  keep(o) {
    this.own.push(o);
    return o;
  }

  // ---- walls, piers, coping, panes, veils, gates
  _structure(M) {
    const { P, root } = this;
    const L = P.level;
    const { w, h } = L;
    const piers = new Set();
    const segs = []; // [kind, cx, cz, alongX]
    const visit = (kind, cx, cz, alongX, vx0, vz0, vx1, vz1) => {
      if (kind === E_OPEN) return;
      piers.add(vx0 + ',' + vz0);
      piers.add(vx1 + ',' + vz1);
      segs.push([kind, cx, cz, alongX]);
    };
    for (let y = 0; y < h; y++) for (let x = 0; x <= w; x++) visit(L.ev[y * (w + 1) + x], x * CELL, (y + 0.5) * CELL, false, x, y, x, y + 1);
    for (let y = 0; y <= h; y++) for (let x = 0; x < w; x++) visit(L.eh[y * w + x], (x + 0.5) * CELL, y * CELL, true, x, y, x + 1, y);
    this.segs = segs;
    this.piers = [...piers].map((s) => s.split(',').map(Number));

    const stone = [];
    const cope = [];
    const bodyTop = WALL_H - COPING;
    const block = (x0, x1, z0, z1) => {
      // two courses so the bottom edge can carry baked shade; then the coping, same footprint
      for (const [y0, y1, list] of [
        [0, 0.24, stone],
        [0.24, bodyTop, stone],
        [bodyTop, WALL_H, cope],
      ]) {
        const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
        g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
        list.push(g);
      }
    };
    for (const [vx, vz] of this.piers) block(vx * CELL - HALF, vx * CELL + HALF, vz * CELL - HALF, vz * CELL + HALF);
    this.gates = P.gates.map(() => null);
    this.veils = [];
    for (const [kind, cx, cz, alongX] of segs) {
      if (kind === E_WALL) {
        // exactly from pier face to pier face: no overlap, no gap
        if (alongX) block(cx - CELL / 2 + HALF, cx + CELL / 2 - HALF, cz - HALF, cz + HALF);
        else block(cx - HALF, cx + HALF, cz - CELL / 2 + HALF, cz + CELL / 2 - HALF);
        continue;
      }
      let part;
      if (kind === E_GLASS) part = makeGlass(M);
      else if (kind === E_VEIL) part = makeVeil(M, this._veilMaterial());
      else {
        const gi = kind - E_GATE;
        const gate = makeGate(M, M.glyphPlane, gi, P.gates[gi].src.length);
        gate.glyphMats.forEach((m) => this.keep(m));
        gate.pipMats.forEach((list) => list.forEach((m) => this.keep(m)));
        this.keep(gate.lineMat);
        this.gates[gi] = { ...gate, open: 0, target: 0 };
        part = gate.group;
      }
      part.position.set(cx, 0, cz);
      if (!alongX) part.rotation.y = Math.PI / 2;
      root.add(part);
    }
    const body = this.keep(mergeGeometries(stone));
    boxUV(body, M.wall.userData.metersPerRepeat);
    const pos = body.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const shade = pos.getY(i) < 0.01 ? 0.58 : 1;
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = shade;
    }
    body.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const walls = new THREE.Mesh(body, M.wallShaded);
    walls.castShadow = walls.receiveShadow = true;
    const top = this.keep(mergeGeometries(cope));
    boxUV(top, 1.3);
    const coping = new THREE.Mesh(top, M.basalt);
    coping.castShadow = coping.receiveShadow = true;
    root.add(walls, coping);
    for (const g of stone) g.dispose();
    for (const g of cope) g.dispose();
  }

  _veilMaterial() {
    const mat = this.keep(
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
            float edge = smoothstep(0.0, 0.03, vUv.x) * smoothstep(1.0, 0.97, vUv.x);
            float fall = smoothstep(1.02, 0.2, vUv.y) * 0.75 + 0.25;
            vec3 calm = vec3(0.45, 0.9, 1.0);
            vec3 barred = vec3(1.0, 0.5, 0.35);
            vec3 col = mix(calm, barred, clamp(uHeld * 0.55 + uBump, 0.0, 1.0));
            float a = (0.10 + strands * 0.5) * edge * fall * (1.0 + uBump * 1.6);
            gl_FragColor = vec4(col * a * 1.5, a);
          }`,
      }),
    );
    this.veils.push(mat);
    return mat;
  }

  // ---- the terrace: a stepped stone platform, its floor shaded where walls and beds meet it
  _terrace(M) {
    const { W, D, root, P } = this;
    const L = P.level;
    // baked floor shading
    const cw = Math.round((W + AO_MARGIN * 2) * AO_RES);
    const ch = Math.round((D + AO_MARGIN * 2) * AO_RES);
    const cv = document.createElement('canvas');
    cv.width = cw;
    cv.height = ch;
    const g = cv.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, cw, ch);
    const px = (m) => (m + AO_MARGIN) * AO_RES;
    g.lineCap = 'square';
    const soft = (draw, strength) => {
      for (const [width, alpha] of [
        [1.5, 0.05],
        [1.0, 0.07],
        [0.66, 0.1],
        [0.42, 0.14],
        [WALL_T, 0.2],
      ]) {
        g.lineWidth = width * AO_RES;
        g.strokeStyle = `rgba(0,0,0,${alpha * strength})`;
        draw();
      }
    };
    for (const [kind, cx, cz, alongX] of this.segs) {
      if (kind === E_VEIL) continue;
      const strength = kind === E_WALL ? 1 : kind === E_GLASS ? 0.45 : 0.6;
      const hl = CELL / 2;
      soft(() => {
        g.beginPath();
        g.moveTo(px(alongX ? cx - hl : cx), px(alongX ? cz : cz - hl));
        g.lineTo(px(alongX ? cx + hl : cx), px(alongX ? cz : cz + hl));
        g.stroke();
      }, strength);
    }
    for (const o of [...L.emitters, ...L.receivers]) {
      soft(() => g.strokeRect(px(o.x * CELL + 0.1), px(o.y * CELL + 0.1), (CELL - 0.2) * AO_RES, (CELL - 0.2) * AO_RES), 0.9);
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.fillRect(px(o.x * CELL), px(o.y * CELL), CELL * AO_RES, CELL * AO_RES);
    }
    const ao = this.keep(new THREE.CanvasTexture(cv));
    ao.flipY = false;
    ao.minFilter = THREE.LinearFilter;
    ao.generateMipmaps = false;

    const floorMat = this.keep(M.floor.clone());
    floorMat.userData = M.floor.userData;
    const uniforms = {
      tPepAO: { value: ao },
      uPepOrigin: { value: new THREE.Vector2(this.offX, this.offZ) },
      uPepSize: { value: new THREE.Vector2(W, D) },
    };
    floorMat.customProgramCacheKey = () => 'pep-floor';
    floorMat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vPepXZ;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPepXZ = (modelMatrix * vec4(position, 1.0)).xz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vPepXZ;\nuniform sampler2D tPepAO; uniform vec2 uPepOrigin; uniform vec2 uPepSize;')
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
           {
             vec2 lp = vPepXZ - uPepOrigin;
             vec2 q = (lp + ${AO_MARGIN.toFixed(2)}) / (uPepSize + ${(AO_MARGIN * 2).toFixed(2)});
             float inAO = step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
             float shade = mix(1.0, texture2D(tPepAO, q).r, inAO);
             // fine joints on the tile grid, cut into the paving
             vec2 inside = step(vec2(0.0), lp) * step(lp, uPepSize);
             vec2 gd = abs(fract(lp / ${CELL.toFixed(1)} + 0.5) - 0.5) * ${CELL.toFixed(1)};
             float joint = (1.0 - smoothstep(0.007, 0.014, min(gd.x, gd.y))) * inside.x * inside.y;
             diffuseColor.rgb *= mix(0.5, 1.0, shade) * mix(1.0, 0.4, joint);
           }`,
        );
    };
    const mprF = M.floor.userData.metersPerRepeat;
    const top = new THREE.Mesh(this.keep(boxUV(new THREE.BoxGeometry(W + 1.0, 0.2, D + 1.0), mprF)), floorMat);
    top.position.set(W / 2, -0.1, D / 2);
    top.receiveShadow = true;
    top.castShadow = true;
    // a lower, wider step: the platform spreads as it meets the ground
    const step = new THREE.Mesh(this.keep(boxUV(new THREE.BoxGeometry(W + 1.8, FLOOR_Y - 0.2, D + 1.8), M.plinth.userData.metersPerRepeat)), M.plinth);
    step.position.set(W / 2, -0.2 - (FLOOR_Y - 0.2) / 2, D / 2);
    step.receiveShadow = step.castShadow = true;
    root.add(top, step);
  }

  // ---- emitters and receivers
  _devices(M) {
    const { P, root } = this;
    this.receivers = [];
    this.gateOfReceiver = new Map();
    this.gateOfPlate = new Map();
    P.gates.forEach((gt, gi) => gt.src.forEach(([t, i]) => (t === 'r' ? this.gateOfReceiver : this.gateOfPlate).set(i, gi)));
    P.emitters.forEach((e) => {
      const em = makeEmitter(M, BEAM_COLORS[e.c], e.c, [0, -Math.PI / 2, Math.PI, Math.PI / 2][e.d]);
      em.group.position.set((e.x + 0.5) * CELL, 0, (e.y + 0.5) * CELL);
      this.keep(em.lensMat);
      this.keep(em.bandMat);
      root.add(em.group);
    });
    P.receivers.forEach((r, i) => {
      const rc = makeReceiver(M, BEAM_COLORS[r.c], r.c, M.glow);
      rc.group.position.set((r.x + 0.5) * CELL, 0, (r.y + 0.5) * CELL);
      this.keep(rc.orbMat);
      this.keep(rc.bandMat);
      this.keep(rc.halo.material);
      const glyphs = [];
      const gi = this.gateOfReceiver.get(i);
      if (gi !== undefined) {
        // the sign of the gate it opens, set into the coping on all four sides
        for (let k = 0; k < 4; k++) {
          const a = (k * Math.PI) / 2;
          const gl = M.glyphPlane(gi, 0.2, true);
          gl.position.set(Math.sin(a) * (CELL / 2 - 0.15), BED_H + 0.002, Math.cos(a) * (CELL / 2 - 0.15));
          gl.rotation.z = a;
          rc.group.add(gl);
          glyphs.push(gl.material);
          this.keep(gl.material);
        }
      }
      root.add(rc.group);
      this.receivers.push({ orbMat: rc.orbMat, halo: rc.halo, glyphs, color: BEAM_COLORS[r.c], glow: 0, target: 0 });
    });
  }

  // ---- sockets and plates
  _sockets(M) {
    const { P, root } = this;
    this.sockets = P.sockets.map((s, i) => {
      const g = new THREE.Group();
      g.position.set((s.x + 0.5) * CELL, 0, (s.y + 0.5) * CELL);
      const out = { group: g, disc: null, glyphs: [], press: 0, target: 0, rimMat: null, top: 0 };
      if (s.p) {
        const pl = makePlate(M, M.glyphPlane, this.gateOfPlate.get(i));
        g.add(pl.fixed, pl.disc);
        out.disc = pl.disc;
        out.rimMat = this.keep(pl.rimMat);
        out.glyphs = pl.glyphMats;
        pl.glyphMats.forEach((m) => this.keep(m));
        out.top = 0.05;
      } else g.add(makeSocket(M));
      root.add(g);
      return out;
    });
    const hl = new THREE.Mesh(
      geo('hl', () => new THREE.RingGeometry(0.5, 0.6, 64).rotateX(-Math.PI / 2)),
      this.keep(new THREE.MeshBasicMaterial({ color: HDR(0xffd9a0, 1.8), transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 })),
    );
    hl.renderOrder = 3;
    root.add(hl);
    this.highlight = { mesh: hl, socket: -1, alpha: 0 };
  }

  /** Height at which an object rests on socket s right now (plates sink a little under weight). */
  restY(s) {
    const sk = this.sockets[s];
    return sk.disc ? sk.top + sk.disc.position.y : 0;
  }

  // ---- carried objects
  _items(M) {
    const { P } = this;
    this.items = P.level.items.map((it) => {
      const group = it.t === T_MIRROR ? makeMirror(M, this.engine) : it.t === T_BLOCK ? makeBlock(M) : makeSplitter(M);
      const s = P.sockets[it.s];
      group.position.set((s.x + 0.5) * CELL, this.restY(it.s), (s.y + 0.5) * CELL);
      const yaw = it.t === T_BLOCK ? 0 : it.r ? -Math.PI / 4 : Math.PI / 4;
      if (group.userData.pivot) group.userData.pivot.rotation.y = yaw;
      const contact = group.children.find((c) => c.userData.contact) || null;
      if (contact) this.keep(contact.material);
      (group.userData.disposables || []).forEach((d) => this.keep(d));
      this.root.add(group);
      return { group, type: it.t, where: it.s, yaw, yawTarget: yaw, tween: null, contact };
    });
  }

  _beacon(M) {
    const { P, root } = this;
    const L = P.level;
    const g = new THREE.Group();
    g.position.set((L.exit.x + 0.5) * CELL, 0, (L.exit.y + 0.5) * CELL);
    const gold = 0xffd28a;
    const inlay = new THREE.Mesh(
      geo('xInlay', () =>
        turned([
          [0.84, 0.0],
          [0.84, 0.006],
          [0.85, 0.01],
          [0.99, 0.01],
          [1.0, 0.006],
          [1.0, 0.0],
        ], 96),
      ),
      M.brass,
    );
    inlay.receiveShadow = true;
    const pad = new THREE.Mesh(geo('xpad', () => new THREE.RingGeometry(0.9, 0.94, 96).rotateX(-Math.PI / 2)), this.keep(new THREE.MeshBasicMaterial({ color: HDR(gold, 2.6) })));
    pad.position.y = 0.0108;
    const inner = new THREE.Mesh(geo('xin', () => new THREE.RingGeometry(0.5, 0.52, 72).rotateX(-Math.PI / 2)), this.keep(new THREE.MeshBasicMaterial({ color: HDR(gold, 1.2), polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })));
    inner.position.y = 0.004;
    const shaftMat = this.keep(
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
      const r = new THREE.Mesh(geo('xring' + k, () => new THREE.TorusGeometry(0.42 + k * 0.16, 0.012, 10, 72)), M.brass);
      r.position.y = 1.25 + k * 0.1;
      r.castShadow = true;
      g.add(r);
      rings.push(r);
    }
    const light = new THREE.PointLight(gold, 5, 7, 1.6);
    light.position.y = 1.2;
    g.add(inlay, pad, inner, shaft, light);
    root.add(g);
    this.beacon = { shaftMat, rings, group: g };
  }

  _beams() {
    this.beamGroup = new THREE.Group();
    this.root.add(this.beamGroup);
    this.beamPool = [];
    this.flarePool = [];
    this.beamFade = 1;
  }

  _beamMesh(i) {
    while (this.beamPool.length <= i) {
      const core = new THREE.Mesh(geo('bcore', () => new THREE.CylinderGeometry(0.014, 0.014, 1, 10, 1, true)), this.keep(new THREE.MeshBasicMaterial({ color: 0xffffff })));
      const halo = new THREE.Mesh(
        geo('bhalo', () => new THREE.CylinderGeometry(0.038, 0.038, 1, 14, 1, true)),
        this.keep(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })),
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
      const s = new THREE.Sprite(this.keep(new THREE.SpriteMaterial({ map: this.mats.glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
      s.renderOrder = 8;
      this.beamGroup.add(s);
      this.flarePool.push(s);
    }
    return this.flarePool[i];
  }

  _drawBeams(beams) {
    let nf = 0;
    const white = new THREE.Color(3.2, 3.2, 3.2);
    beams.forEach((b, i) => {
      const [x0, y0, x1, y1, c, end] = b;
      const m = this._beamMesh(i);
      const ax = x0 * CELL;
      const az = y0 * CELL;
      const bx = x1 * CELL;
      const bz = y1 * CELL;
      const len = Math.max(0.001, Math.hypot(bx - ax, bz - az));
      const alongZ = Math.abs(bz - az) > Math.abs(bx - ax);
      m.g.visible = true;
      m.g.position.set((ax + bx) / 2, BEAM_Y, (az + bz) / 2);
      m.g.rotation.set(alongZ ? Math.PI / 2 : 0, 0, alongZ ? 0 : Math.PI / 2);
      m.g.scale.set(1, len, 1);
      m.core.material.color.copy(BEAM_COLORS[c]).multiplyScalar(3.2).lerp(white, 0.22);
      m.halo.material.color.copy(BEAM_COLORS[c]);
      if (end) {
        const f = this._flare(nf++);
        f.visible = true;
        f.position.set(bx, BEAM_Y, bz);
        f.material.color.copy(BEAM_COLORS[c]);
        f.material.opacity = end === 2 ? 0.95 : 0.65;
        f.scale.setScalar(end === 2 ? 0.85 : 0.36);
      }
    });
    for (let i = beams.length; i < this.beamPool.length; i++) this.beamPool[i].g.visible = false;
    for (let i = nf; i < this.flarePool.length; i++) this.flarePool[i].visible = false;
    this.beamFade = 0;
  }

  _marker() {
    const g = new THREE.Group();
    const mat = this.keep(new THREE.MeshBasicMaterial({ color: HDR(0xffffff, 1.6), transparent: true, opacity: 0, depthTest: false, depthWrite: false }));
    const cone = new THREE.Mesh(geo('mcone', () => new THREE.ConeGeometry(0.34, 0.9, 3).rotateX(-Math.PI / 2).scale(1, 0.2, 1)), mat);
    cone.position.y = 1.5;
    const ring = new THREE.Mesh(geo('mring', () => new THREE.RingGeometry(0.5, 0.58, 40).rotateX(-Math.PI / 2)), mat);
    ring.position.y = 1.5;
    g.add(cone, ring);
    cone.renderOrder = ring.renderOrder = 20;
    this.root.add(g);
    this.marker = { g, mat };
  }

  // ───────────────────────────────────────────── per-frame
  /** Bring visuals in line with the sim. `snap` skips the animations (after a reset). */
  sync(sim, snap = false) {
    const { P } = this;
    const ev = sim.ev;
    const dim = new THREE.Color(0x4a3a2a);
    const lit = HDR(0x7ef0c2, 2.2);
    this.gates.forEach((g, i) => {
      if (!g) return;
      g.target = ev.open[i] ? 1 : 0;
      if (snap) g.open = g.target;
      g.pipMats.forEach((mats, k) => {
        const [t, idx] = P.gates[i].src[k];
        const on = t === 'r' ? ev.lit[idx] : ev.pressed[idx];
        mats.forEach((m) => m.color.copy(on ? lit : dim));
      });
    });
    this.receivers.forEach((r, i) => {
      r.target = ev.lit[i] ? 1 : 0;
      if (snap) r.glow = r.target;
    });
    this.sockets.forEach((s, i) => {
      s.target = ev.pressed[i] ? 1 : 0;
      if (snap) {
        s.press = s.target;
        if (s.disc) s.disc.position.y = -s.press * 0.034;
      }
    });
    const st = sim.st;
    this.items.forEach((it, i) => {
      const where = st.at[i];
      const yawTarget = it.type === T_BLOCK ? 0 : st.rot[i] ? -Math.PI / 4 : Math.PI / 4;
      if (yawTarget !== it.yawTarget) {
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
          it.tween = { t: snap ? 1 : 0, dur: 0.26, p0: g.position.clone(), q0: g.quaternion.clone(), s0: g.scale.x, p1: new THREE.Vector3((s.x + 0.5) * CELL, this.restY(where), (s.y + 0.5) * CELL), q1: new THREE.Quaternion(), s1: 1, arc: 0.22 };
        }
        if (it.contact) it.contact.visible = where >= 0;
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
    this.mats.tickWater(t);

    for (const g of this.gates) {
      if (!g) continue;
      g.open += (g.target - g.open) * k(g.target > g.open ? 11 : 14);
      const e = g.open * g.open * (3 - 2 * g.open);
      g.leaf.position.y = g.restY - e * (WALL_H + 0.08);
      g.leaf.visible = e < 0.995;
      g.lineMat.color.setRGB(0.2 + e * 0.5, 0.16 + e * 2.6, 0.12 + e * 1.9);
      g.glyphMats.forEach((m, i) => {
        if (i < 2) m.color.setRGB(1.5, 1.32, 1.0);
        else m.color.setRGB(1.05 - e * 0.55, 0.95 + e * 1.5, 0.8 + e * 1.0);
      });
    }
    for (const r of this.receivers) {
      r.glow += (r.target - r.glow) * k(9);
      const pulse = 1 + Math.sin(t * 3.2) * 0.06 * r.glow;
      r.orbMat.color.copy(r.color).multiplyScalar(0.12 + r.glow * 5.4 * pulse);
      r.halo.material.opacity = r.glow * 0.55;
      r.glyphs.forEach((m) => m.color.setRGB(1.1 - r.glow * 0.6, 1.0 + r.glow * 1.5, 0.85 + r.glow * 1.0));
    }
    for (const s of this.sockets) {
      if (!s.disc) continue;
      s.press += (s.target - s.press) * k(18);
      s.disc.position.y = -s.press * 0.034;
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
        g.position.set(Math.sin(t * 1.3) * 0.012, Math.sin(t * 1.9) * 0.018, 0);
      } else {
        g.position.y = this.restY(it.where); // ride the plate as it settles
      }
      if (g.userData.pivot) {
        it.yaw += (it.yawTarget - it.yaw) * k(16);
        g.userData.pivot.rotation.y = it.yaw;
      }
    }
    if (this.beamFade < 1) {
      this.beamFade = Math.min(1, this.beamFade + dt * 7);
      for (const b of this.beamPool) {
        b.halo.material.opacity = 0.16 * this.beamFade;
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
    const hl = this.highlight;
    const want = sim && sim.target && survey < 0.3 ? sim.target.socket : -1;
    if (want >= 0) {
      hl.socket = want;
      const s = this.P.sockets[want];
      hl.mesh.position.set((s.x + 0.5) * CELL, this.restY(want) + 0.014, (s.y + 0.5) * CELL);
    }
    hl.alpha += ((want >= 0 ? 1 : 0) - hl.alpha) * k(14);
    hl.mesh.material.opacity = hl.alpha * (0.55 + 0.3 * Math.sin(t * 5));
    hl.mesh.scale.setScalar(1 + (1 - hl.alpha) * 0.25);
    if (sim) {
      this.marker.g.position.set(sim.x, 0, sim.z);
      this.marker.g.rotation.y = sim.yaw;
    }
    this.marker.mat.opacity = Math.max(0, survey * 1.4 - 0.4);
    this.marker.g.visible = survey > 0.3;
  }

  eye(sim, out, height = 1.64) {
    return out.set(sim.x + this.offX, FLOOR_Y + height, sim.z + this.offZ);
  }

  dispose() {
    for (const it of this.items) it.group.removeFromParent();
    this.root.removeFromParent();
    for (const o of this.own) o.dispose?.();
    this.own.length = 0;
  }
}
