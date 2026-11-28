// The Pauli Exclusion Principle — material library.
// The landscape is a photograph, so everything standing in it has to hold up next
// to a photograph. That means: metals with real surface variation (brushing, casting
// texture, tarnish) instead of flat colour, glass and water that reflect the actual
// sky sharply, mirrors that reflect the actual court, and soft contact shading where
// things meet the floor.

import * as THREE from 'three';

// ───────────────────────────────────────────── procedural surface detail
function lattice(seed) {
  const p = new Uint8Array(512);
  let s = seed >>> 0;
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    const t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  for (let i = 0; i < 256; i++) p[i + 256] = p[i];
  return p;
}
/** Tileable value noise in [0,1]; `px`,`py` are the wrap periods in lattice cells. */
function vnoise(p, x, y, px, py) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % px) + px) % px;
  const x1 = (x0 + 1) % px;
  const y0 = ((yi % py) + py) % py;
  const y1 = (y0 + 1) % py;
  const a = p[p[x0] + y0] / 255;
  const b = p[p[x1] + y0] / 255;
  const c = p[p[x0] + y1] / 255;
  const d = p[p[x1] + y1] / 255;
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(p, x, y, px, py, oct) {
  let amp = 0.5;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < oct; o++) {
    sum += vnoise(p, x, y, px, py) * amp;
    norm += amp;
    x *= 2;
    y *= 2;
    px *= 2;
    py *= 2;
    amp *= 0.5;
  }
  return sum / norm;
}

/** Build a normal map + packed AO/rough/metal map (+ optional tint map) from a height/roughness function. */
function detailSet(size, fn, strength) {
  const h = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  const tint = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const o = fn(x / size, y / size);
      h[y * size + x] = o.h;
      rough[y * size + x] = o.r;
      tint[y * size + x] = o.t ?? 1;
    }
  }
  const nrm = new Uint8Array(size * size * 4);
  const orm = new Uint8Array(size * size * 4);
  const col = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const l = h[y * size + ((x + size - 1) % size)];
      const r = h[y * size + ((x + 1) % size)];
      const u = h[((y + size - 1) % size) * size + x];
      const d = h[((y + 1) % size) * size + x];
      let nx = (l - r) * strength;
      let ny = (u - d) * strength;
      const il = 1 / Math.hypot(nx, ny, 1);
      nx *= il;
      ny *= il;
      nrm[i * 4] = (nx * 0.5 + 0.5) * 255;
      nrm[i * 4 + 1] = (ny * 0.5 + 0.5) * 255;
      nrm[i * 4 + 2] = (il * 0.5 + 0.5) * 255;
      nrm[i * 4 + 3] = 255;
      orm[i * 4] = 255;
      orm[i * 4 + 1] = Math.max(0, Math.min(1, rough[i])) * 255;
      orm[i * 4 + 2] = 255;
      orm[i * 4 + 3] = 255;
      const t = Math.max(0, Math.min(1, tint[i])) * 255;
      col[i * 4] = t;
      col[i * 4 + 1] = t;
      col[i * 4 + 2] = t;
      col[i * 4 + 3] = 255;
    }
  }
  const mk = (data, srgb) => {
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { normalMap: mk(nrm, false), ormMap: mk(orm, false), tintMap: mk(col, true) };
}

function buildDetail() {
  const p1 = lattice(11);
  const p2 = lattice(29);
  const p3 = lattice(47);
  // turned: fine circumferential tool marks (runs along U), for lathe-turned parts
  const brushed = detailSet(
    512,
    (u, v) => {
      const streak = fbm(p1, u * 5, v * 200, 5, 200, 3);
      const blotch = fbm(p3, u * 4, v * 4, 4, 4, 4);
      return { h: streak, r: 0.72 + (streak - 0.5) * 0.16 + (blotch - 0.5) * 0.4, t: 0.88 + blotch * 0.14 };
    },
    0.5,
  );
  // satin: an even, directionless fine finish for bars and frames, with handling marks
  const satin = detailSet(
    512,
    (u, v) => {
      const fine = vnoise(p2, u * 180, v * 180, 180, 180);
      const blotch = fbm(p1, u * 5, v * 5, 5, 5, 5);
      const wear = fbm(p3, u * 11, v * 11, 11, 11, 3);
      return { h: fine * 0.6 + wear * 0.4, r: 0.74 + (fine - 0.5) * 0.12 + (blotch - 0.5) * 0.42, t: 0.86 + blotch * 0.16 };
    },
    0.45,
  );
  // cast: the fine orange-peel of a sand casting, lightly pitted, with darker tarnish in patches
  const cast = detailSet(
    512,
    (u, v) => {
      const grain = fbm(p2, u * 110, v * 110, 110, 110, 2);
      const lump = fbm(p1, u * 16, v * 16, 16, 16, 3);
      const pit = Math.pow(vnoise(p3, u * 140, v * 140, 140, 140), 9);
      const tarn = fbm(p3, u * 4, v * 4, 4, 4, 5);
      return { h: grain * 0.5 + lump * 0.35 - pit * 0.6, r: 0.76 + (grain - 0.5) * 0.14 + (tarn - 0.5) * 0.44, t: 0.72 + tarn * 0.32 - pit * 0.2 };
    },
    0.9,
  );
  // honed stone: almost flat, faint saw marks and pores
  const honed = detailSet(
    512,
    (u, v) => {
      const pores = Math.pow(vnoise(p1, u * 120, v * 120, 120, 120), 8);
      const cloud = fbm(p2, u * 6, v * 6, 6, 6, 5);
      const saw = vnoise(p3, u * 3, v * 160, 3, 160);
      return { h: cloud * 0.5 + saw * 0.12 - pores, r: 0.72 + (cloud - 0.5) * 0.3 + pores * 0.3, t: 0.8 + cloud * 0.24 };
    },
    1.2,
  );
  // water ripples (height only)
  const ripple = detailSet(256, (u, v) => ({ h: fbm(p1, u * 6, v * 6, 6, 6, 4), r: 0, t: 1 }), 2.2);
  // dust and smears on glass: mostly clean, grimy toward nothing in particular
  const dust = detailSet(
    256,
    (u, v) => {
      const smear = fbm(p2, u * 3, v * 9, 3, 9, 4);
      const specks = Math.pow(vnoise(p3, u * 70, v * 70, 70, 70), 10);
      return { h: 0, r: 0, t: Math.max(0, smear - 0.55) * 1.4 + specks * 0.8 };
    },
    1,
  );
  return { brushed, satin, cast, honed, ripple: ripple.normalMap, dust: dust.tintMap };
}

// ───────────────────────────────────────────── shared GLSL: the photographed world as a sharp environment
export const PANO_GLSL = /* glsl */ `
  uniform sampler2D tPano;
  uniform float uPanoH;
  uniform float uExposure;
  uniform float uHdr;
  uniform vec3 uSunDir;
  vec3 pepInverseNeutral(vec3 y) {
    const float start = 0.76; const float d = 0.24;
    float p = max(y.r, max(y.g, y.b));
    if (p > start) { float pc = min(p, 0.975); y *= (d * d / (1.0 - pc) - d + start) / p; }
    float m = min(y.r, min(y.g, y.b));
    float x = m < 0.04 ? sqrt(max(m, 0.0) / 6.25) : m + 0.04;
    return y + (x - m);
  }
  // What a perfectly sharp reflection sees from world point P along direction R:
  // the sky and far hills straight from the panorama, the ground with correct parallax.
  vec3 pepEnv(vec3 P, vec3 R, float lod) {
    vec3 dir = R;
    if (R.y < -0.0005) {
      vec3 hit = P + R * (-max(P.y, 0.02) / R.y);
      dir = normalize(hit - vec3(0.0, uPanoH, 0.0));
    }
    vec2 uv = vec2(atan(dir.z, dir.x) * 0.15915494309 + 0.5, asin(clamp(dir.y, -1.0, 1.0)) * 0.31830988618 + 0.5);
    vec3 c = textureLod(tPano, uv, lod).rgb;
    if (uHdr > 0.5) c = pepInverseNeutral(c);
    return c / uExposure;
  }
  float pepSun(vec3 R, float tight) {
    return pow(max(dot(R, uSunDir), 0.0), tight);
  }
`;

const WORLD_VERT = /* glsl */ `
  varying vec3 vWPos;
  varying vec3 vWNor;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWPos = wp.xyz;
    vWNor = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const TAIL = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

export function createMaterials(engine) {
  const a = engine.assets;
  const env = a.env;
  const D = buildDetail();
  const pano = () => ({
    tPano: { value: env.background },
    uPanoH: { value: env.groundHeight },
    uExposure: { value: engine.tune.exposure },
    uHdr: { value: engine.q.post ? 1 : 0 },
    uSunDir: { value: env.sunDir.clone() },
  });

  /** A metal with surface character. kind: 'brushed' (turned) | 'satin' | 'cast'. Geometry UVs are metric: one tile = 0.3 m. */
  const metal = (color, roughness, kind, extra = {}) => {
    const d = D[kind];
    const m = new THREE.MeshStandardMaterial({
      color,
      metalness: 1,
      roughness,
      map: d.tintMap,
      normalMap: d.normalMap,
      roughnessMap: d.ormMap,
      envMapIntensity: 1.1,
      ...extra,
    });
    m.normalScale.setScalar(kind === 'cast' ? 0.5 : 0.3);
    return m;
  };

  const M = {
    detail: D,
    // stone and concrete from scanned textures
    wall: a.material('wall', { fallback: 0x9a958c, normalScale: 0.9, color: 0xf2efe8 }),
    floor: a.material('floor', { fallback: 0xcbbfa8, normalScale: 0.8 }),
    plinth: a.material('plinth', { fallback: 0xb7aa92 }),
    // dark honed stone for copings, socket inlays and the weight block
    basalt: new THREE.MeshStandardMaterial({ color: 0x3a3836, roughness: 0.66, metalness: 0, map: D.honed.tintMap, normalMap: D.honed.normalMap, roughnessMap: D.honed.ormMap }),
    // metals
    bronze: metal(0x8a6844, 0.56, 'cast'), // statuary bronze, cast: bases, housings, pedestals
    bronzeSatin: metal(0xa07a4e, 0.46, 'satin'), // bars, frames, rails
    bronzeTurned: metal(0xa07a4e, 0.42, 'brushed'), // lathe-turned columns
    brass: metal(0xc9a55c, 0.36, 'brushed'), // turned brass: rings, collars, knobs
    brassSatin: metal(0xc9a55c, 0.4, 'satin'), // brass bars and inlays
    dark: metal(0x2e2620, 0.6, 'cast'), // oil-rubbed bronze: gate leaves, plates
  };
  M.basalt.normalScale.setScalar(0.4);

  /** Still water: reflects the real sky sharply, with slow ripples and a dark body. */
  M.water = new THREE.ShaderMaterial({
    uniforms: { ...pano(), tRipple: { value: D.ripple }, uTime: { value: 0 } },
    vertexShader: WORLD_VERT,
    fragmentShader: /* glsl */ `
      ${PANO_GLSL}
      uniform sampler2D tRipple; uniform float uTime;
      varying vec3 vWPos; varying vec3 vWNor; varying vec2 vUv;
      void main() {
        vec2 p = vWPos.xz;
        vec3 n1 = texture2D(tRipple, p * 0.35 + vec2(uTime * 0.012, uTime * 0.008)).xyz * 2.0 - 1.0;
        vec3 n2 = texture2D(tRipple, p * 0.9 - vec2(uTime * 0.02, -uTime * 0.014)).xyz * 2.0 - 1.0;
        vec3 N = normalize(vec3((n1.x + n2.x * 0.5) * 0.045, 1.0, (n1.y + n2.y * 0.5) * 0.045));
        vec3 V = normalize(cameraPosition - vWPos);
        vec3 R = reflect(-V, N);
        float F = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        vec3 deep = vec3(0.012, 0.03, 0.035) / uExposure;
        vec3 col = mix(deep, pepEnv(vWPos, R, 0.0), F);
        col += vec3(1.0, 0.95, 0.85) * pepSun(R, 900.0) * 12.0;
        gl_FragColor = vec4(col, 1.0);
        ${TAIL}
      }`,
  });

  /** Clear float glass: nearly invisible face-on, a mirror at a glancing angle, green at the edge. */
  M.glass = new THREE.ShaderMaterial({
    uniforms: { ...pano(), tDust: { value: D.dust } },
    vertexShader: WORLD_VERT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fragmentShader: /* glsl */ `
      ${PANO_GLSL}
      uniform sampler2D tDust;
      varying vec3 vWPos; varying vec3 vWNor; varying vec2 vUv;
      void main() {
        vec3 V = normalize(cameraPosition - vWPos);
        vec3 N = normalize(vWNor);
        if (dot(N, V) < 0.0) N = -N;
        vec3 R = reflect(-V, N);
        float F = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        float dust = texture2D(tDust, vUv * vec2(2.0, 1.0)).r;
        vec3 refl = pepEnv(vWPos, R, 0.0) + vec3(1.0, 0.96, 0.9) * pepSun(R, 1500.0) * 20.0;
        vec3 body = vec3(0.55, 0.72, 0.66) / uExposure;
        float alpha = clamp(F * 1.15 + 0.07 + dust * 0.16, 0.0, 1.0);
        vec3 col = mix(body * 0.35, refl, clamp(F / max(alpha, 0.001), 0.0, 1.0));
        col = mix(col, vec3(0.75, 0.73, 0.68) / uExposure, dust * 0.3);
        gl_FragColor = vec4(col, alpha);
        ${TAIL}
      }`,
  });

  /** Polished edge of a glass sheet: the green you see looking into the thickness. */
  M.glassEdge = new THREE.MeshStandardMaterial({ color: 0x2f6b5a, roughness: 0.15, metalness: 0, transparent: true, opacity: 0.85 });

  /**
   * A silvered surface that samples the panorama sharply. Used on its own where a
   * real planar reflection is not worth a render (low quality), and as the base that
   * PlanarMirror blends over.
   */
  M.silverUniforms = () => ({ ...pano(), tDust: { value: D.dust }, tReflect: { value: null }, uUseReflect: { value: 0 }, uTextureMatrix: { value: new THREE.Matrix4() }, uTint: { value: new THREE.Color(0.93, 0.95, 0.94) } });
  M.silverVertex = /* glsl */ `
    uniform mat4 uTextureMatrix;
    varying vec3 vWPos; varying vec3 vWNor; varying vec2 vUv; varying vec4 vProj;
    void main() {
      vUv = uv;
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWPos = wp.xyz;
      vWNor = normalize(mat3(modelMatrix) * normal);
      vProj = uTextureMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`;
  M.silverFragment = /* glsl */ `
    ${PANO_GLSL}
    uniform sampler2D tDust; uniform sampler2D tReflect; uniform float uUseReflect; uniform vec3 uTint;
    varying vec3 vWPos; varying vec3 vWNor; varying vec2 vUv; varying vec4 vProj;
    void main() {
      vec3 V = normalize(cameraPosition - vWPos);
      vec3 N = normalize(vWNor);
      if (dot(N, V) < 0.0) N = -N;
      vec3 R = reflect(-V, N);
      vec3 refl = uUseReflect > 0.5 ? texture2DProj(tReflect, vProj).rgb : pepEnv(vWPos, R, 0.0);
      refl += vec3(1.0, 0.97, 0.92) * pepSun(R, 2500.0) * 40.0;
      // glass in front of the silver: a faint second, slightly green reflection and a little dust
      float F = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
      float dust = texture2D(tDust, vUv).r;
      // darken toward the bevelled edge of the sheet
      vec2 e = min(vUv, 1.0 - vUv);
      float edge = smoothstep(0.0, 0.035, min(e.x, e.y));
      vec3 col = refl * uTint * mix(0.86, 0.93, F) * mix(0.55, 1.0, edge);
      col = mix(col, vec3(0.7, 0.69, 0.65) / uExposure, dust * 0.22);
      gl_FragColor = vec4(col, 1.0);
      ${TAIL}
    }`;
  M.silver = () => new THREE.ShaderMaterial({ uniforms: M.silverUniforms(), vertexShader: M.silverVertex, fragmentShader: M.silverFragment });

  /** Optical glass of the splitter cube: see-through, strongly reflective at an angle. */
  M.prism = new THREE.ShaderMaterial({
    uniforms: { ...pano() },
    vertexShader: WORLD_VERT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fragmentShader: /* glsl */ `
      ${PANO_GLSL}
      varying vec3 vWPos; varying vec3 vWNor; varying vec2 vUv;
      void main() {
        vec3 V = normalize(cameraPosition - vWPos);
        vec3 N = normalize(vWNor);
        if (dot(N, V) < 0.0) N = -N;
        vec3 R = reflect(-V, N);
        float F = 0.06 + 0.94 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
        vec3 refl = pepEnv(vWPos, R, 0.0) + vec3(1.0) * pepSun(R, 1200.0) * 25.0;
        vec2 e = min(vUv, 1.0 - vUv);
        float rim = 1.0 - smoothstep(0.0, 0.05, min(e.x, e.y));
        vec3 col = refl * (0.9 + rim * 0.4) + vec3(0.5, 0.75, 0.7) * rim * 0.25 / uExposure;
        gl_FragColor = vec4(col, clamp(F + 0.1 + rim * 0.35, 0.0, 1.0));
        ${TAIL}
      }`,
  });
  /** The half-silvered diagonal inside the cube. */
  M.halfSilver = new THREE.ShaderMaterial({
    uniforms: { ...pano() },
    vertexShader: WORLD_VERT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fragmentShader: /* glsl */ `
      ${PANO_GLSL}
      varying vec3 vWPos; varying vec3 vWNor; varying vec2 vUv;
      void main() {
        vec3 V = normalize(cameraPosition - vWPos);
        vec3 N = normalize(vWNor);
        if (dot(N, V) < 0.0) N = -N;
        vec3 col = pepEnv(vWPos, reflect(-V, N), 0.0) * vec3(0.95, 0.97, 1.0);
        gl_FragColor = vec4(col, 0.5);
        ${TAIL}
      }`,
  });

  M.tickWater = (t) => {
    M.water.uniforms.uTime.value = t;
  };
  return M;
}

// ───────────────────────────────────────────── planar mirror
/**
 * A real mirror: every frame it is on screen, the court is rendered once more from
 * the mirrored viewpoint and shown on the glass. Always reflects `engine.scene`,
 * so it keeps working while carried in the hand (which is drawn in its own pass).
 */
export class PlanarMirror extends THREE.Mesh {
  constructor(geometry, engine, mats, size = 512) {
    const material = new THREE.ShaderMaterial({ uniforms: mats.silverUniforms(), vertexShader: mats.silverVertex, fragmentShader: mats.silverFragment });
    super(geometry, material);
    this.engine = engine;
    this.enabled = size > 0;
    if (!this.enabled) return;
    this.target = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, samples: engine.q.msaa ? 2 : 0 });
    material.uniforms.tReflect.value = this.target.texture;
    material.uniforms.uUseReflect.value = 1;
    this.virtual = new THREE.PerspectiveCamera();
    this.virtual.layers.set(0); // scenery on layer 1 (plants, boulders) is skipped in reflections
    const plane = new THREE.Plane();
    const normal = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const camPos = new THREE.Vector3();
    const rot = new THREE.Matrix4();
    const look = new THREE.Vector3();
    const view = new THREE.Vector3();
    const target = new THREE.Vector3();
    const q = new THREE.Vector4();
    const clip = new THREE.Vector4();
    const texM = material.uniforms.uTextureMatrix.value;
    let busy = false;
    this.onBeforeRender = (renderer, scene, camera) => {
      if (busy || camera === this.virtual || camera.isOrthographicCamera) return; // no mirrors inside mirrors, none in shadow passes
      pos.setFromMatrixPosition(this.matrixWorld);
      camPos.setFromMatrixPosition(camera.matrixWorld);
      rot.extractRotation(this.matrixWorld);
      normal.set(0, 0, 1).applyMatrix4(rot);
      view.subVectors(pos, camPos);
      if (view.dot(normal) > 0) return; // seen from behind: the back face has its own mirror
      view.reflect(normal).negate().add(pos);
      rot.extractRotation(camera.matrixWorld);
      look.set(0, 0, -1).applyMatrix4(rot).add(camPos);
      target.subVectors(pos, look).reflect(normal).negate().add(pos);
      const v = this.virtual;
      v.position.copy(view);
      v.up.set(0, 1, 0).applyMatrix4(rot).reflect(normal);
      v.lookAt(target);
      v.far = camera.far;
      v.updateMatrixWorld();
      v.projectionMatrix.copy(camera.projectionMatrix);
      texM.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
      texM.multiply(v.projectionMatrix).multiply(v.matrixWorldInverse).multiply(this.matrixWorld);
      // clip everything behind the glass (oblique near plane)
      plane.setFromNormalAndCoplanarPoint(normal, pos).applyMatrix4(v.matrixWorldInverse);
      clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
      const pm = v.projectionMatrix;
      q.x = (Math.sign(clip.x) + pm.elements[8]) / pm.elements[0];
      q.y = (Math.sign(clip.y) + pm.elements[9]) / pm.elements[5];
      q.z = -1;
      q.w = (1 + pm.elements[10]) / pm.elements[14];
      clip.multiplyScalar(2 / clip.dot(q));
      pm.elements[2] = clip.x;
      pm.elements[6] = clip.y;
      pm.elements[10] = clip.z + 1 - 0.003;
      pm.elements[14] = clip.w;
      busy = true;
      this.visible = false;
      const prevTarget = renderer.getRenderTarget();
      const prevXr = renderer.xr.enabled;
      const prevShadow = renderer.shadowMap.autoUpdate;
      renderer.xr.enabled = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(this.target);
      renderer.state.buffers.depth.setMask(true);
      if (renderer.autoClear === false) renderer.clear();
      renderer.render(this.engine.scene, v);
      renderer.xr.enabled = prevXr;
      renderer.shadowMap.autoUpdate = prevShadow;
      renderer.setRenderTarget(prevTarget);
      const vp = camera.viewport;
      if (vp !== undefined) renderer.state.viewport(vp);
      this.visible = true;
      busy = false;
    };
  }

  dispose() {
    this.target?.dispose();
    this.material.dispose();
  }
}

// ───────────────────────────────────────────── geometry helpers
/** Lathe a profile given as [radius, height] pairs (metres). UVs are metric (one tile = `tile` m), U around, V along the profile. */
export function turned(profile, segments = 40, tile = 0.3) {
  const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.0005), y));
  const g = new THREE.LatheGeometry(pts, segments);
  g.computeVertexNormals();
  let rMax = 0;
  const arc = [0];
  for (let i = 0; i < pts.length; i++) {
    rMax = Math.max(rMax, pts[i].x);
    if (i) arc.push(arc[i - 1] + pts[i].distanceTo(pts[i - 1]));
  }
  const around = Math.max(1, Math.round((2 * Math.PI * rMax) / tile)); // whole repeats, so the seam closes
  const uv = g.attributes.uv;
  for (let i = 0; i <= segments; i++) {
    for (let j = 0; j < pts.length; j++) uv.setXY(i * pts.length + j, (i / segments) * around, arc[j] / tile);
  }
  return g;
}

/** Give any boxy geometry UVs in metres (projected along its dominant normal), so tiling textures keep scale. */
export function boxUV(g, metersPerRepeat = 1) {
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const uv = g.attributes.uv || new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(nor.getX(i));
    const ay = Math.abs(nor.getY(i));
    const az = Math.abs(nor.getZ(i));
    let u;
    let v;
    if (ax >= ay && ax >= az) {
      u = pos.getZ(i);
      v = pos.getY(i);
    } else if (ay >= az) {
      u = pos.getX(i);
      v = pos.getZ(i);
    } else {
      u = pos.getX(i);
      v = pos.getY(i);
    }
    uv.setXY(i, u / metersPerRepeat, v / metersPerRepeat);
  }
  g.setAttribute('uv', uv);
  return g;
}
