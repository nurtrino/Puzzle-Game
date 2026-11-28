// Heliograph — rendering engine: renderer, landscape, light, post-processing.
// The landscape is a photographed panorama projected onto a ground plane and a
// far dome (so the terrace appears to stand in the real place), plus a ring of
// true 3D rock, grass and boulders around the terrace for parallax up close.

import * as THREE from 'three';
import { GroundedSkybox } from 'three/addons/objects/GroundedSkybox.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { makeRng } from '/shared/rng.js';
import { meanLuma } from './assets.js';

export const QUALITY = {
  // mirror: resolution of each real planar reflection (0 = sharp panorama reflection only)
  low: { dpr: 1, post: false, msaa: 0, shadow: 1024, props: 0, mirror: 0 },
  medium: { dpr: 1.5, post: true, msaa: 2, shadow: 2048, props: 0.6, mirror: 512 },
  high: { dpr: 2, post: true, msaa: 4, shadow: 4096, props: 1, mirror: 1024 },
};

export const FLOOR_Y = 0.42; // top of the terrace above the landscape ground

export class Engine {
  constructor(canvas, assets, quality) {
    this.canvas = canvas;
    this.assets = assets;
    this.qualityName = quality;
    this.q = QUALITY[quality];
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.q.post, powerPreference: 'high-performance', stencil: false });
    this.renderer = renderer;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.maxDpr = Math.min(window.devicePixelRatio || 1, this.q.dpr);
    this.dpr = this.maxDpr;
    renderer.setPixelRatio(this.dpr);

    this.scene = new THREE.Scene();
    this.handScene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(72, 1, 0.06, 1500);
    this.camera.rotation.order = 'YXZ';
    this.camera.layers.enable(1); // layer 1: far scenery (plants, boulders), skipped by mirror reflections
    this.scene.add(this.camera);
    // objects in the player's hand are drawn in a second pass over a cleared depth buffer,
    // so they never poke through walls
    this.handRig = new THREE.Group();
    this.handScene.add(this.handRig);
    this.hand = new THREE.Group();
    this.hand.position.set(0.52, -0.64, -1.0);
    this.hand.scale.setScalar(0.33);
    this.handRig.add(this.hand);
    this.frameMs = 16;
    this.autoRes = true;
    this._resAcc = 0;
  }

  /** Build the world once assets are in. */
  setup() {
    const { env } = this.assets;
    const tune = { exposure: 1, envIntensity: 0.85, sunIntensity: 3.1, sunColor: 0xfff1dc, ...env.tune };
    this.tune = tune;
    this.renderer.toneMappingExposure = tune.exposure;
    this.scene.environment = env.envMap;
    this.scene.environmentIntensity = tune.envIntensity;
    this.handScene.environment = env.envMap;
    this.handScene.environmentIntensity = tune.envIntensity;

    // --- panorama: ground-projected landscape + sky
    const sky = new GroundedSkybox(env.background, env.groundHeight, 320, 96);
    sky.position.y = env.groundHeight;
    sky.material = new THREE.ShaderMaterial({
      uniforms: { map: { value: env.background }, uInverse: { value: this.q.post ? 1 : 0 }, uGain: { value: tune.skyGain ?? 1 }, uExposure: { value: tune.exposure } },
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D map;
        uniform float uInverse;
        uniform float uGain;
        uniform float uExposure;
        varying vec2 vUv;
        // The photograph is already tone-mapped. Undo the renderer's curve in advance
        // so that, after post-processing, it shows exactly as shot.
        vec3 inverseNeutral(vec3 y) {
          const float start = 0.76;
          const float d = 0.24;
          float p = max(y.r, max(y.g, y.b));
          if (p > start) {
            float pc = min(p, 0.975);
            y *= (d * d / (1.0 - pc) - d + start) / p;
          }
          float m = min(y.r, min(y.g, y.b));
          float x = m < 0.04 ? sqrt(max(m, 0.0) / 6.25) : m + 0.04;
          return y + (x - m);
        }
        void main() {
          vec3 c = texture2D(map, vUv).rgb * uGain;
          if (uInverse > 0.5) c = inverseNeutral(c) / uExposure;
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    this.sky = sky;
    this.scene.add(sky);

    // --- sun
    const sun = new THREE.DirectionalLight(tune.sunColor, tune.sunIntensity);
    sun.position.copy(env.sunDir).multiplyScalar(90);
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(this.q.shadow);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -21;
    sc.right = sc.top = 21;
    sc.near = 20;
    sc.far = 180;
    sun.shadow.bias = -0.00025;
    sun.shadow.normalBias = 0.035;
    sun.shadow.radius = 3;
    sun.shadow.camera.layers.enable(1);
    this.scene.add(sun, sun.target);
    this.sun = sun;
    const handSun = new THREE.DirectionalLight(tune.sunColor, tune.sunIntensity * 0.9);
    handSun.position.copy(env.sunDir);
    this.handScene.add(handSun);

    this._buildGround();
    this._buildProps();
    this._buildPost();
    this.resize();
  }

  _buildGround() {
    // Near the terrace: real, lit, shadow-receiving rock. Farther out the photograph takes
    // over as the colour (so there is no seam with the panorama), with a tiling detail map
    // multiplied in to keep it crisp where the projection alone would smear.
    const { assets } = this;
    const env = assets.env;
    const mat = assets.material('ground', { roughness: 1, normalScale: 1.0, fallback: 0xa89c86, ao: 0.6 });
    const tint = this.tune.groundTint ?? [1.5, 1.36, 1.08]; // may exceed 1: lifts a dark scan to match the photographed slab
    mat.color.setRGB(tint[0], tint[1], tint[2]);
    const detail = assets.tex.ground2?.map || assets.tex.ground?.map || null;
    const uniforms = {
      tPano: { value: env.background },
      tDetail: { value: detail },
      uPanoH: { value: env.groundHeight },
      uDetailMean: { value: detail ? Math.max(0.02, meanLuma(detail)) : 1 },
      uExposure: { value: this.tune.exposure },
      uBlend: { value: new THREE.Vector2(15, 27) },
    };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGroundXZ;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGroundXZ = (modelMatrix * vec4(position, 1.0)).xz;');
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec2 vGroundXZ;
           uniform sampler2D tPano; uniform sampler2D tDetail;
           uniform float uPanoH; uniform float uDetailMean; uniform float uExposure; uniform vec2 uBlend;
           vec3 inverseNeutralG(vec3 y) {
             const float start = 0.76; const float d = 0.24;
             float p = max(y.r, max(y.g, y.b));
             if (p > start) { float pc = min(p, 0.975); y *= (d * d / (1.0 - pc) - d + start) / p; }
             float m = min(y.r, min(y.g, y.b));
             float x = m < 0.04 ? sqrt(max(m, 0.0) / 6.25) : m + 0.04;
             return y + (x - m);
           }`,
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
           // break up tiling with a second, much larger octave of the same texture
           float macroV = dot(texture2D(map, vMapUv * 0.173 + 0.31).rgb, vec3(0.3333));
           diffuseColor.rgb *= 0.62 + 1.25 * macroV;`,
        )
        .replace(
          '#include <opaque_fragment>',
          `float gAng = atan(vGroundXZ.y, vGroundXZ.x);
           float gr = length(vGroundXZ) + sin(gAng * 7.0) * 1.8 + sin(gAng * 13.0 + 1.7) * 1.0;
           vec3 pdir = normalize(vec3(vGroundXZ.x, -uPanoH, vGroundXZ.y));
           vec2 puv = vec2(atan(pdir.z, pdir.x) * 0.15915494309 + 0.5, asin(pdir.y) * 0.31830988618 + 0.5);
           // mid-distance: take only the broad colour from the photograph (its fine detail is
           // stretched there) and let the detail map supply the texture; far away, the photo as shot
           float macroLod = mix(4.6, 0.0, smoothstep(42.0, 90.0, gr));
           vec3 pano = textureLod(tPano, puv, macroLod).rgb;
           float det = dot(texture2D(tDetail, vGroundXZ * 0.39).rgb, vec3(0.3333)) / uDetailMean;
           float det2 = dot(texture2D(tDetail, vGroundXZ * 0.083 + 0.37).rgb, vec3(0.3333)) / uDetailMean;
           det = clamp(det * 0.65 + det2 * 0.35, 0.5, 1.7);
           float detAmt = (1.0 - smoothstep(40.0, 90.0, gr)) * 0.95;
           vec3 unlit = inverseNeutralG(pano * mix(1.0, det, detAmt)) / uExposure;
           outgoingLight = mix(outgoingLight, unlit, smoothstep(uBlend.x, uBlend.y, gr));
           #include <opaque_fragment>`,
        );
    };
    const geo = new THREE.CircleGeometry(92, 128);
    geo.rotateX(-Math.PI / 2);
    const uv = geo.attributes.uv;
    const pos = geo.attributes.position;
    const mpr = mat.userData.metersPerRepeat * 1.7;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / mpr, pos.getZ(i) / mpr);
    const ground = new THREE.Mesh(geo, mat);
    ground.position.y = 0.012;
    ground.receiveShadow = true;
    ground.renderOrder = -5;
    this.ground = ground;
    this.scene.add(ground);
  }

  _buildProps() {
    const { assets } = this;
    this.propMeshes = [];
    if (!assets.props.length || this.q.props <= 0) return;
    const rng = makeRng('heliograph-flora');
    const plants = assets.props.filter((p) => p.category !== 'rock');
    const rocks = assets.props.filter((p) => p.category === 'rock');
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const place = (variants, count, rMin, rMax, sMin, sMax, clusters, castShadow) => {
      // clustered scatter: tussocks grow in islands, like the photographed ground
      const centres = Array.from({ length: clusters }, () => {
        const a = rng.next() * Math.PI * 2;
        const r = rMin + rng.next() * (rMax - rMin);
        return [Math.cos(a) * r, Math.sin(a) * r, 0.9 + rng.next() * 2.6];
      });
      const per = variants.map(() => []);
      for (let i = 0; i < count; i++) {
        const c = rng.pick(centres);
        const a = rng.next() * Math.PI * 2;
        const d = Math.sqrt(rng.next()) * c[2];
        const x = c[0] + Math.cos(a) * d;
        const z = c[1] + Math.sin(a) * d;
        if (Math.hypot(x, z) < rMin - 1) continue;
        const s = sMin + rng.next() * (sMax - sMin);
        q.setFromAxisAngle(up, rng.next() * Math.PI * 2);
        m4.compose(new THREE.Vector3(x, 0.01, z), q, new THREE.Vector3(s, s * (0.85 + rng.next() * 0.4), s));
        per[rng.int(variants.length)].push(m4.clone());
      }
      variants.forEach((v, i) => {
        if (!per[i].length) return;
        const mesh = new THREE.InstancedMesh(v.geometry, v.material, per[i].length);
        per[i].forEach((mm, k) => mesh.setMatrixAt(k, mm));
        mesh.castShadow = castShadow;
        mesh.receiveShadow = true;
        mesh.layers.set(1);
        mesh.frustumCulled = false;
        mesh.userData.matrices = per[i];
        this.scene.add(mesh);
        this.propMeshes.push(mesh);
      });
    };
    const plantVariants = plants.flatMap((p) => p.variants);
    // Budget: scanned plants are ~2k triangles each and rocks 20-90k, so counts stay modest.
    if (plantVariants.length) place(plantVariants, Math.round(380 * this.q.props), 10.5, 28, 1.0, 2.3, 22, false);
    const rockVariants = rocks.flatMap((p) => p.variants);
    if (rockVariants.length) place(rockVariants, Math.round(7 * this.q.props), 14, 28, 0.7, 1.4, 8, true);
  }

  /** Hide scattered props that would sit inside the terrace footprint. */
  clearFootprint(halfW, halfD) {
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const p = new THREE.Vector3();
    for (const mesh of this.propMeshes || []) {
      mesh.userData.matrices.forEach((m, i) => {
        p.setFromMatrixPosition(m);
        const inside = Math.abs(p.x) < halfW + 1.3 && Math.abs(p.z) < halfD + 1.3;
        mesh.setMatrixAt(i, inside ? zero : m);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  _buildPost() {
    if (!this.q.post) {
      this.composer = null;
      return;
    }
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: this.q.msaa });
    const composer = new EffectComposer(this.renderer, target);
    composer.addPass(new RenderPass(this.scene, this.camera));
    const handPass = new RenderPass(this.handScene, this.camera);
    handPass.clear = false;
    handPass.clearDepth = true;
    composer.addPass(handPass);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.34, 0.45, 1.7);
    composer.addPass(this.bloom);
    composer.addPass(new OutputPass());
    this.composer = composer;
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.composer) {
      this.composer.setPixelRatio(this.dpr);
      this.composer.setSize(w, h);
    }
  }

  /** Dynamic resolution: trade pixels for a steady frame rate when the GPU struggles. */
  _adapt(dtMs) {
    if (!this.autoRes) return;
    this.frameMs += (Math.min(dtMs, 100) - this.frameMs) * 0.05;
    this._resAcc += dtMs;
    if (this._resAcc < 900) return;
    this._resAcc = 0;
    let next = this.dpr;
    if (this.frameMs > 21 && this.dpr > 0.6) next = Math.max(0.6, this.dpr - 0.15);
    else if (this.frameMs < 13.5 && this.dpr < this.maxDpr) next = Math.min(this.maxDpr, this.dpr + 0.1);
    if (next !== this.dpr) {
      this.dpr = next;
      this.resize();
    }
  }

  render(dtMs) {
    this._adapt(dtMs);
    this.camera.updateMatrixWorld();
    this.handRig.position.setFromMatrixPosition(this.camera.matrixWorld);
    this.handRig.quaternion.setFromRotationMatrix(this.camera.matrixWorld);
    if (this.composer) {
      this.composer.render(dtMs / 1000);
    } else {
      const r = this.renderer;
      r.autoClear = true;
      r.render(this.scene, this.camera);
      r.autoClear = false;
      r.clearDepth();
      r.render(this.handScene, this.camera);
      r.autoClear = true;
    }
  }
}
