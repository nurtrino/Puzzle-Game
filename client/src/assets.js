// Heliograph — asset loading.
// Everything visual that is not procedural comes from client/assets/manifest.json,
// so art can be swapped without touching code: point a manifest entry at a new
// file and reload. Missing files degrade gracefully to flat-colour placeholders.

import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const BASE = '/assets/';

export const BEAM_COLORS = [new THREE.Color(0xffa52e), new THREE.Color(0x2fd3ff), new THREE.Color(0xff3f86)];
export const COLOR_NAMES = ['amber', 'cyan', 'rose'];

export class Assets {
  constructor() {
    this.manifest = null;
    this.tex = {};
    this.props = [];
    this.env = null;
    this.onProgress = () => {};
    this._total = 1;
    this._done = 0;
  }

  _tick(label) {
    this._done++;
    this.onProgress(Math.min(1, this._done / this._total), label);
  }

  async load(renderer, quality) {
    const res = await fetch(BASE + 'manifest.json', { cache: 'no-cache' });
    this.manifest = await res.json();
    try {
      const tuning = await (await fetch(BASE + 'tuning.json', { cache: 'no-cache' })).json();
      merge(this.manifest, tuning);
    } catch {
      /* tuning is optional */
    }
    const m = this.manifest;
    const texSlots = Object.keys(m.textures || {});
    const props = quality === 'low' ? [] : m.models?.props || [];
    this._total = 2 + texSlots.length + props.length;
    const jobs = [];
    jobs.push(this._loadEnvironment(renderer, quality));
    for (const slot of texSlots) jobs.push(this._loadTextureSet(slot, m.textures[slot], renderer));
    for (const p of props) jobs.push(this._loadProp(p));
    await Promise.all(jobs);
    return this;
  }

  async _loadEnvironment(renderer, quality) {
    const envCfg = this.manifest.environment;
    const opt = envCfg.options[envCfg.active];
    const maxTex = renderer.capabilities.maxTextureSize;
    const bgUrl = quality === 'low' || maxTex < 8192 ? opt.backgroundLow || opt.background : opt.background;
    const [hdr, bg] = await Promise.all([
      new HDRLoader()
        .setDataType(THREE.FloatType)
        .loadAsync(BASE + opt.hdr)
        .then((t) => (this._tick('light'), t)),
      new THREE.TextureLoader().loadAsync(BASE + bgUrl).then((t) => (this._tick('landscape'), t)),
    ]);
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    bg.colorSpace = THREE.SRGBColorSpace;
    bg.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    bg.minFilter = THREE.LinearMipmapLinearFilter;
    bg.generateMipmaps = true;
    const sun = opt.sun ? new THREE.Vector3(...opt.sun.dir).normalize() : findSun(hdr);
    // The sun itself is a separate shadow-casting light. Tame its disc in the image-based
    // lighting so it is not counted twice and cannot overflow half-float prefiltering.
    clampRadiance(hdr, opt.maxRadiance ?? 30);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envMap = pmrem.fromEquirectangular(hdr).texture;
    pmrem.dispose();
    hdr.dispose();
    this.env = {
      envMap,
      background: bg,
      sunDir: sun,
      groundHeight: opt.cameraHeight || 1.6,
      label: opt.label,
      tune: opt.tune || {},
    };
  }

  async _loadTextureSet(slot, cfg, renderer) {
    const loader = new THREE.TextureLoader();
    const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const one = async (file, srgb) => {
      if (!file) return null;
      try {
        const t = await loader.loadAsync(BASE + file);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = aniso;
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        return t;
      } catch {
        return null;
      }
    };
    const [map, normalMap, armMap] = await Promise.all([one(cfg.map, true), one(cfg.normalMap, false), one(cfg.armMap, false)]);
    this.tex[slot] = { map, normalMap, armMap, metersPerRepeat: cfg.metersPerRepeat || 2 };
    this._tick('stone');
  }

  async _loadProp(cfg) {
    try {
      const gltf = await new GLTFLoader().loadAsync(BASE + cfg.file);
      let alpha = null;
      if (cfg.alphaMap) {
        alpha = await new THREE.TextureLoader().loadAsync(BASE + cfg.alphaMap).catch(() => null);
        if (alpha) alpha.flipY = false; // glTF texture convention
      }
      const variants = [];
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        // each variant is centred on its own base; ignore the layout offset between variants
        const geo = o.geometry.clone();
        const s = new THREE.Vector3();
        const q = new THREE.Quaternion();
        o.matrixWorld.decompose(new THREE.Vector3(), q, s);
        geo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(), q, s));
        const mat = o.material.clone();
        if (cfg.category !== 'rock') {
          // foliage cards: hard cut-out from the separate alpha mask (cheap, sorts correctly)
          if (alpha) mat.alphaMap = alpha;
          mat.transparent = false;
          mat.alphaTest = 0.45;
          mat.depthWrite = true;
          mat.side = THREE.DoubleSide;
          mat.envMapIntensity = 0.6;
        }
        variants.push({ geometry: geo, material: mat });
      });
      if (variants.length) this.props.push({ ...cfg, variants });
    } catch (e) {
      console.warn('prop failed', cfg.id, e);
    }
    this._tick('flora');
  }

  /** A PBR material from a manifest texture slot (or a flat fallback). */
  material(slot, opts = {}) {
    const t = this.tex[slot];
    const mat = new THREE.MeshStandardMaterial({ color: opts.color ?? 0xffffff, roughness: opts.roughness ?? 1, metalness: opts.metalness ?? 0 });
    if (t?.map) mat.map = t.map;
    else mat.color.set(opts.fallback ?? 0xb9ad98);
    if (t?.normalMap) {
      mat.normalMap = t.normalMap;
      mat.normalScale.setScalar(opts.normalScale ?? 1);
    }
    if (t?.armMap) {
      mat.aoMap = t.armMap;
      mat.roughnessMap = t.armMap;
      mat.aoMapIntensity = opts.ao ?? 1;
    }
    mat.envMapIntensity = opts.env ?? 1;
    mat.userData.metersPerRepeat = t?.metersPerRepeat || 2;
    return mat;
  }
}

function merge(into, from) {
  for (const [k, v] of Object.entries(from)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && into[k] && typeof into[k] === 'object') merge(into[k], v);
    else into[k] = v;
  }
}

/** Average linear brightness of a texture (used to normalise detail maps). */
export function meanLuma(tex) {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(tex.image, 0, 0, 16, 16);
    const d = g.getImageData(0, 0, 16, 16).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += Math.pow((d[i] + d[i + 1] + d[i + 2]) / 765, 2.2);
    return sum / (d.length / 4);
  } catch {
    return 0.2;
  }
}

/** Locate the sun in an equirectangular HDR: luminance-weighted centroid of the brightest pixels. */
function findSun(hdr) {
  const { data, width, height } = hdr.image;
  let max = 0;
  const step = 4;
  for (let i = 0; i < data.length; i += step) {
    const l = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
    if (l > max) max = l;
  }
  const dir = new THREE.Vector3();
  const thr = max * 0.4;
  for (let y = 0; y < height; y++) {
    const v = 1 - (y + 0.5) / height;
    const lat = (v - 0.5) * Math.PI;
    const cl = Math.cos(lat);
    const sl = Math.sin(lat);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const l = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
      if (l < thr) continue;
      const phi = ((x + 0.5) / width - 0.5) * Math.PI * 2;
      const wgt = l * cl;
      dir.x += Math.cos(phi) * cl * wgt;
      dir.y += sl * wgt;
      dir.z += Math.sin(phi) * cl * wgt;
    }
  }
  if (dir.lengthSq() < 1e-9 || dir.y < 0.05) dir.set(0.5, 0.7, 0.4);
  return dir.normalize();
}

function clampRadiance(hdr, max) {
  const d = hdr.image.data;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i];
    let g = d[i + 1];
    let b = d[i + 2];
    if (!(r >= 0)) r = 0; // also catches NaN
    if (!(g >= 0)) g = 0;
    if (!(b >= 0)) b = 0;
    const m = Math.max(r, g, b);
    const k = m > max ? max / m : 1;
    d[i] = r * k;
    d[i + 1] = g * k;
    d[i + 2] = b * k;
  }
  hdr.needsUpdate = true;
}

/** Box whose UVs are in metres, so tiling textures keep their real-world scale. */
export function worldBox(w, h, d, metersPerRepeat = 2, offset = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    let u;
    let v;
    if (nx > 0.5) {
      u = pos.getZ(i);
      v = pos.getY(i);
    } else if (ny > 0.5) {
      u = pos.getX(i);
      v = pos.getZ(i);
    } else {
      u = pos.getX(i);
      v = pos.getY(i);
    }
    uv.setXY(i, u / metersPerRepeat + offset, v / metersPerRepeat + offset * 0.37);
  }
  return g;
}
