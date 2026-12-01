// Stipple Specimen Studio: a GLB turned on a specimen card and printed as 1-bit stipple.
// Pipeline per frame: scene -> sceneRT (lit, transparent) -> ink pass (cell res: tone curve, alpha)
// -> separable blur (bloom + edge source) -> final pass (noise threshold, paper, dust, grid, type).
// Every frame is a pure function of (params, frame index), so MP4 export is frame-exact.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const DATE = ['II', 'XII', 'MMXXVI'];
const L = (text, x, y, align) => ({ text, x: x / 1080, y: y / 1080, align });
const layout = (top, top2, left, right, bot, bot2) => [
  L(top[0], 396, 118, 'l'), L(top[1], 540, 118, 'c'), L(top[2], 684, 118, 'r'),
  L(top2[0], 396, 140, 'l'), L(top2[1], 540, 140, 'c'), L(top2[2], 684, 140, 'r'),
  L(left[0], 120, 520, 'l'), L(left[1], 120, 542, 'l'),
  L(right[0], 960, 520, 'r'), L(right[1], 960, 542, 'r'),
  L(bot[0], 396, 928, 'l'), L(bot[1], 684, 928, 'r'),
  L(bot2[0], 396, 950, 'l'), L(bot2[1], 540, 950, 'c'), L(bot2[2], 684, 950, 'r'),
];

const PRESETS = {
  ssd: {
    name: 'SanDisk Extreme Portable SSD 2TB', file: 'models/sandisk-extreme-ssd-2tb.glb',
    params: { albedo: 3.2, inkMax: 0.74, gamma: 1.25, size: 0.56 },
    labels: layout(['SANDISK', 'STORAGE', 'ARCHIVE'], DATE, ['MEMORIA', 'PORTABILIS'], ['SPECIMEN', 'NO.003'],
                   ['CAB.03', 'DR.02'], ['SSD', 'USB-C', '2TB']),
  },
  sd: {
    name: 'SanDisk Extreme SD card 1TB', file: 'models/sdcard-1tb.glb',
    params: { albedo: 1.0, inkMax: 0.7, gamma: 1.5, size: 0.5 },
    labels: layout(['SANDISK', 'MEDIA', 'ARCHIVE'], DATE, ['MEMORIA', 'DIGITALIS'], ['SPECIMEN', 'NO.1TB'],
                   ['CAB.01', 'DR.01'], ['SDXC', 'UHS-I', 'U3 V30']),
  },
  ups: {
    name: 'UPS cabinet', file: 'models/ups-cabinet.glb',
    params: { albedo: 0.38, inkMax: 0.78, gamma: 1.15, size: 0.56 },
    labels: layout(['POWER', 'SYSTEMS', 'ARCHIVE'], DATE, ['INFRASTRUCTURA', 'ELECTRICA'], ['SPECIMEN', 'NO.002'],
                   ['CAB.02', 'DR.01'], ['UPS', 'ONLINE', 'DBL.CONV']),
  },
};

const DEFAULTS = {
  preset: 'ssd', size: 0.56, offsetY: 0, albedo: 1,
  duration: 8, fps: 30, turns: 1, start: -32, tilt: 7, roll: 3, float: 0.03, pitch: 3, fov: 18,
  keyAz: -48, keyEl: 42, key: 3.2, rim: 3.5, fill: 0.35, env: 0.35,
  dot: 2, black: 0.06, inkMax: 0.75, gamma: 1.3, bloom: 0.18, bloomR: 5, edge: 1.2, clump: 0.45, boil: 15,
  paper: '#ecebe6', ink: '#1c1c1b', mottle: 1, dust: 140, grid: 1, wobble: true,
  fontSize: 15, decode: true, glitch: 0.07, res: '1080x1080',
};
const P = { ...DEFAULTS };
let labels = PRESETS.ssd.labels.map(l => ({ ...l }));
const user = { yaw: 0, pitch: 0 };

// ---------- renderer & passes ----------
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true, antialias: false });
renderer.setPixelRatio(1);
renderer.toneMapping = THREE.NoToneMapping;
let W = 1080, H = 1080;
let sceneRT, inkRT, blurA, blurB;

function makeRT(w, h, opts = {}) {
  return new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, ...opts });
}
function resize() {
  [W, H] = P.res.split('x').map(Number);
  renderer.setSize(W, H, false);
  [sceneRT, inkRT, blurA, blurB].forEach(t => t && t.dispose());
  sceneRT = makeRT(W, H, { samples: 4 });
  const d = P.dot;
  inkRT = makeRT(Math.ceil(W / d), Math.ceil(H / d));
  blurA = makeRT(Math.ceil(W / 4), Math.ceil(H / 4));
  blurB = makeRT(Math.ceil(W / 4), Math.ceil(H / 4));
  textCanvas.width = W; textCanvas.height = H;
  camera.aspect = W / H; camera.updateProjectionMatrix();
}

const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const quadScene = new THREE.Scene();
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
quadScene.add(quad);
const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;
function pass(mat, target) { quad.material = mat; renderer.setRenderTarget(target); renderer.render(quadScene, quadCam); }

const inkMat = new THREE.ShaderMaterial({
  vertexShader: VERT,
  uniforms: { tScene: { value: null }, uTexel: { value: new THREE.Vector2() }, uDot: { value: 2 },
              uBlack: { value: 0 }, uMax: { value: 1 }, uGamma: { value: 1 } },
  fragmentShader: `
    uniform sampler2D tScene; uniform vec2 uTexel; uniform float uDot, uBlack, uMax, uGamma;
    varying vec2 vUv;
    void main(){
      // box-average the dot x dot block of scene pixels under this cell
      vec4 acc = vec4(0.);
      float n = 0.;
      for (int j = 0; j < 6; j++) for (int i = 0; i < 6; i++) {
        if (float(i) >= uDot || float(j) >= uDot) continue;
        vec2 o = (vec2(float(i), float(j)) - (uDot - 1.) * .5) * uTexel;
        acc += texture2D(tScene, vUv + o); n += 1.;
      }
      vec4 c = acc / n;
      float a = c.a;
      vec3 rgb = a > 0.001 ? c.rgb / a : vec3(0.);
      float lum = pow(clamp(dot(rgb, vec3(.2126, .7152, .0722)), 0., 1.), 1. / 2.2);
      float ink = (1. - lum) * a;
      ink = uMax * pow(clamp((ink - uBlack) / (1. - uBlack), 0., 1.), uGamma);
      gl_FragColor = vec4(ink, a, 0., 1.);
    }`,
});

const blurMat = new THREE.ShaderMaterial({
  vertexShader: VERT,
  uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() }, uSigma: { value: 3 } },
  fragmentShader: `
    uniform sampler2D tSrc; uniform vec2 uDir; uniform float uSigma; varying vec2 vUv;
    void main(){
      vec4 acc = vec4(0.); float wsum = 0.;
      for (int i = -12; i <= 12; i++) {
        float x = float(i);
        float w = exp(-x * x / (2. * uSigma * uSigma));
        acc += texture2D(tSrc, vUv + uDir * x) * w; wsum += w;
      }
      gl_FragColor = acc / wsum;
    }`,
});

const finalMat = new THREE.ShaderMaterial({
  vertexShader: VERT,
  uniforms: {
    tInk: { value: null }, tBlur: { value: null }, tText: { value: null },
    uRes: { value: new THREE.Vector2() }, uDot: { value: 2 }, uSeed: { value: 0 },
    uBloom: { value: 0 }, uEdge: { value: 0 }, uClump: { value: 0 }, uScale: { value: 1 },
    uPaper: { value: new THREE.Vector3() }, uInk: { value: new THREE.Vector3() },
    uMottle: { value: 1 }, uDust: { value: 0 }, uGrid: { value: 1 }, uWobble: { value: new THREE.Vector2() },
  },
  fragmentShader: `
    uniform sampler2D tInk, tBlur, tText;
    uniform vec2 uRes, uWobble; uniform float uDot, uSeed, uBloom, uEdge, uClump, uScale, uMottle, uDust, uGrid;
    uniform vec3 uPaper, uInk;
    varying vec2 vUv;
    float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    float vnoise(vec2 p){
      vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
    }
    float gridLine(float v, float at){ return 1. - smoothstep(0., .9, abs(v - at)); }
    void main(){
      vec2 px = gl_FragCoord.xy - uWobble;          // bottom-up pixels
      vec2 tl = vec2(px.x, uRes.y - px.y);          // top-left pixels for layout
      // stipple
      vec2 cell = floor(px / uDot);
      vec2 uv = (cell + .5) * uDot / uRes;
      vec2 ia = texture2D(tInk, uv).rg;
      vec2 bl = texture2D(tBlur, uv).rg;
      float ink = ia.r + uEdge * clamp(ia.g - bl.g, 0., 1.) * ia.g;
      ink = min(ink + uBloom * bl.r, .88);
      float w = hash(cell + uSeed * 17.13);
      float cl = vnoise(cell * .55 + uSeed * 3.71);
      float thr = mix(w, cl, uClump);
      thr = clamp((thr - .5) * (1. + uClump * .9) + .5, 0., 1.);
      float cover = step(thr * .98 + .01, ink);
      // paper
      vec3 col = uPaper;
      col += (vnoise(tl / (45. * uScale)) - .5) * uMottle * 7. / 255.;
      col += (hash(tl + 3.1) - .5) * 3. / 255.;
      float g = 0.;
      g = max(g, gridLine(tl.x, uRes.x * 120. / 1080.)); g = max(g, gridLine(tl.x, uRes.x * 396. / 1080.));
      g = max(g, gridLine(tl.x, uRes.x * 684. / 1080.)); g = max(g, gridLine(tl.x, uRes.x * 960. / 1080.));
      g = max(g, gridLine(tl.y, uRes.y * 262. / 1080.)); g = max(g, gridLine(tl.y, uRes.y * 930. / 1080.));
      col -= g * uGrid * 5. / 255.;
      // dust: static single-pixel and 3px specks
      float d1 = hash(floor(tl) + vec2(91., 7.));
      // uDust = specks per frame: 80% single pixels, 20% larger 3px specks
      float area = uRes.x * uRes.y;
      float dust = step(1. - uDust * .8 / area, d1) * (.35 + .45 * hash(floor(tl) + 5.));
      vec2 c3 = floor(tl / (3. * uScale));
      dust = max(dust, step(1. - uDust * .2 * 9. * uScale * uScale / area, hash(c3 + 41.)) * .8);
      // type
      float t = texture2D(tText, px / uRes).r;
      cover = max(max(cover, dust), t * .95);
      gl_FragColor = vec4(mix(col, uInk, cover), 1.);
    }`,
});

// ---------- 3D scene ----------
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(18, 1, 0.01, 100);
const pivot = new THREE.Group();
const holder = new THREE.Group();
pivot.add(holder);
scene.add(pivot);
const keyL = new THREE.DirectionalLight(0xffffff, 3);
const rimL = new THREE.DirectionalLight(0xffffff, 3);
const fillL = new THREE.DirectionalLight(0xffffff, 0.3);
scene.add(keyL, rimL, fillL);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const textCanvas = document.createElement('canvas');
const tctx = textCanvas.getContext('2d');
const textTex = new THREE.CanvasTexture(textCanvas);

let model = null;
const loader = new GLTFLoader();
function setModel(gltfScene) {
  if (model) { holder.remove(model); }
  model = gltfScene;
  model.traverse(o => {
    if (o.isMesh) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach(m => { if (m.color && !m.userData.orig) m.userData.orig = m.color.clone(); });
    }
  });
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const s = 1 / size.y;
  model.scale.setScalar(s);
  model.position.copy(centre).multiplyScalar(-s);
  holder.add(model);
  applyAlbedo();
  status(`${Math.round(size.x * 1000)} × ${Math.round(size.y * 1000)} × ${Math.round(size.z * 1000)} (source units ×1000)`);
}
function applyAlbedo() {
  if (!model) return;
  model.traverse(o => {
    if (!o.isMesh) return;
    (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => {
      if (m.userData.orig) m.color.copy(m.userData.orig).multiplyScalar(P.albedo);
    });
  });
}
function loadURL(url, label) {
  status('loading ' + label + '…');
  loader.load(url, g => { setModel(g.scene); }, undefined, e => status('could not load ' + label + ': ' + e.message));
}

// ---------- per-frame ----------
const frames = () => Math.max(1, Math.round(P.duration * P.fps));
const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.';
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function pick(r) { return GLYPHS[Math.floor(r() * GLYPHS.length)]; }

function labelText(i, text, f30) {
  const r = rng(i * 1000 + Math.floor(f30 / 2) + 1);
  let s = '';
  for (let k = 0; k < text.length; k++) {
    const ch = text[k];
    const reveal = 4 + i * 2 + k * 2;
    if (ch === ' ' || !P.decode) s += ch;
    else if (f30 < reveal - 6) s += ' ';
    else if (f30 < reveal) s += pick(r);
    else s += ch;
  }
  if (f30 > 40 && rng(i * 77 + Math.floor(f30 / 6) + 3)() < P.glitch) {
    s = [...s].map(c => (r() > 0.35 ? c : ' ')).join('');
  }
  return s;
}

function drawText(f) {
  const k = Math.min(W, H) / 1080;
  const f30 = f * 30 / P.fps;
  tctx.fillStyle = '#000'; tctx.fillRect(0, 0, W, H);
  tctx.fillStyle = '#fff';
  tctx.font = `${P.fontSize * k}px "JetBrains Mono", ui-monospace, monospace`;
  tctx.textBaseline = 'alphabetic';
  const adv = tctx.measureText('M').width + 1.5 * k;
  labels.forEach((l, i) => {
    const s = labelText(i, l.text, f30);
    const w = adv * l.text.length;
    const x = l.x * W, y = l.y * H;
    const x0 = l.align === 'l' ? x : l.align === 'c' ? x - w / 2 : x - w;
    for (let c = 0; c < s.length; c++) if (s[c] !== ' ') tctx.fillText(s[c], x0 + c * adv, y);
  });
  textTex.needsUpdate = true;
}

const hex3 = h => new THREE.Vector3(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const rad = THREE.MathUtils.degToRad;
function dirFrom(az, el, r = 10) {
  return new THREE.Vector3(Math.sin(rad(az)) * Math.cos(rad(el)), Math.sin(rad(el)), Math.cos(rad(az)) * Math.cos(rad(el))).multiplyScalar(r);
}

function renderFrame(f) {
  const N = frames();
  const t = (f % N) / N;
  const TAU = Math.PI * 2;
  pivot.rotation.set(rad(P.tilt) * Math.sin(TAU * t) + rad(user.pitch), rad(P.start + 360 * P.turns * t + user.yaw),
                     rad(P.roll) * Math.sin(2 * TAU * t), 'XYZ');
  pivot.position.y = P.offsetY + P.float * Math.sin(2 * TAU * t);
  camera.fov = P.fov;
  const dist = 1 / (P.size * 2 * Math.tan(rad(P.fov) / 2));
  camera.position.set(0, dist * Math.sin(rad(P.pitch)), dist * Math.cos(rad(P.pitch)));
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  keyL.position.copy(dirFrom(P.keyAz, P.keyEl)); keyL.intensity = P.key;
  rimL.position.copy(dirFrom(P.keyAz + 180 - 30, 30)); rimL.intensity = P.rim;
  fillL.position.copy(dirFrom(-P.keyAz * 0.8 + 20, -15)); fillL.intensity = P.fill;
  scene.environmentIntensity = P.env;

  renderer.setRenderTarget(sceneRT);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  renderer.render(scene, camera);

  inkMat.uniforms.tScene.value = sceneRT.texture;
  inkMat.uniforms.uTexel.value.set(1 / W, 1 / H);
  inkMat.uniforms.uDot.value = P.dot;
  inkMat.uniforms.uBlack.value = P.black;
  inkMat.uniforms.uMax.value = P.inkMax;
  inkMat.uniforms.uGamma.value = P.gamma;
  pass(inkMat, inkRT);

  const k = Math.min(W, H) / 1080;
  blurMat.uniforms.uSigma.value = P.bloomR * k;
  blurMat.uniforms.tSrc.value = inkRT.texture; blurMat.uniforms.uDir.value.set(1 / blurA.width, 0); pass(blurMat, blurA);
  blurMat.uniforms.tSrc.value = blurA.texture; blurMat.uniforms.uDir.value.set(0, 1 / blurA.height); pass(blurMat, blurB);

  drawText(f);
  const u = finalMat.uniforms;
  u.tInk.value = inkRT.texture; u.tBlur.value = blurB.texture; u.tText.value = textTex;
  u.uRes.value.set(W, H); u.uDot.value = P.dot; u.uScale.value = k;
  u.uSeed.value = P.boil > 0 ? Math.floor(f * P.boil / P.fps) : 0;
  u.uBloom.value = P.bloom; u.uEdge.value = P.edge; u.uClump.value = P.clump;
  u.uPaper.value.copy(hex3(P.paper)); u.uInk.value.copy(hex3(P.ink));
  u.uMottle.value = P.mottle; u.uDust.value = P.dust; u.uGrid.value = P.grid;
  if (P.wobble) {
    const r = rng(Math.floor(f / 3) * 31 + 7);
    u.uWobble.value.set([0, 0, 1, -1][Math.floor(r() * 4)] * Math.max(1, Math.round(k)), [0, 0, 0, 1][Math.floor(r() * 4)] * Math.max(1, Math.round(k)));
  } else u.uWobble.value.set(0, 0);
  pass(finalMat, null);
}

// ---------- UI ----------
const SCHEMA = [
  ['MODEL', [
    ['preset', 'Object', 'select', Object.entries(PRESETS).map(([k, v]) => [k, v.name])],
    ['size', 'Size', 'range', 0.15, 0.95, 0.01], ['offsetY', 'Height', 'range', -0.4, 0.4, 0.01],
    ['albedo', 'Albedo', 'range', 0.05, 5, 0.01],
  ]],
  ['MOTION', [
    ['duration', 'Loop (s)', 'range', 2, 20, 0.5], ['turns', 'Turns', 'range', -3, 3, 0.5],
    ['start', 'Start angle', 'range', -180, 180, 1], ['tilt', 'Tilt', 'range', 0, 30, 0.5],
    ['roll', 'Roll', 'range', 0, 20, 0.5], ['float', 'Float', 'range', 0, 0.12, 0.005],
    ['pitch', 'Camera pitch', 'range', -30, 50, 0.5], ['fov', 'Lens FOV', 'range', 6, 60, 0.5],
  ]],
  ['LIGHT', [
    ['keyAz', 'Key azimuth', 'range', -180, 180, 1], ['keyEl', 'Key height', 'range', -20, 89, 1],
    ['key', 'Key', 'range', 0, 10, 0.05], ['rim', 'Rim', 'range', 0, 10, 0.05],
    ['fill', 'Fill', 'range', 0, 4, 0.05], ['env', 'Reflections', 'range', 0, 2, 0.01],
  ]],
  ['STIPPLE', [
    ['dot', 'Dot size', 'range', 1, 6, 1], ['black', 'Black point', 'range', 0, 0.5, 0.005],
    ['inkMax', 'Ink ceiling', 'range', 0.1, 1, 0.01], ['gamma', 'Tone gamma', 'range', 0.3, 3, 0.01],
    ['bloom', 'Ink bloom', 'range', 0, 0.8, 0.01], ['bloomR', 'Bloom radius', 'range', 1, 12, 0.1],
    ['edge', 'Edge ink', 'range', 0, 4, 0.05], ['clump', 'Clumping', 'range', 0, 1, 0.01],
    ['boil', 'Boil fps', 'range', 0, 30, 1],
  ]],
  ['PAPER', [
    ['paper', 'Paper', 'color'], ['ink', 'Ink', 'color'],
    ['mottle', 'Mottle', 'range', 0, 4, 0.05], ['dust', 'Dust', 'range', 0, 600, 1],
    ['grid', 'Grid lines', 'range', 0, 3, 0.05], ['wobble', 'Scan wobble', 'check'],
  ]],
  ['TYPE', [
    ['fontSize', 'Font size', 'range', 8, 40, 0.5], ['decode', 'Decode-in', 'check'],
    ['glitch', 'Glitch', 'range', 0, 0.5, 0.01],
  ]],
  ['OUTPUT', [
    ['res', 'Frame', 'select', [['1080x1080', '1080 × 1080'], ['1080x1350', '1080 × 1350 (4:5)'],
      ['1080x1920', '1080 × 1920 (9:16)'], ['1920x1080', '1920 × 1080'], ['2160x2160', '2160 × 2160']]],
    ['fps', 'FPS', 'select', [['24', '24'], ['25', '25'], ['30', '30'], ['60', '60']]],
  ]],
];
const inputs = {};
const fmt = v => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2));

function buildUI() {
  const root = document.getElementById('controls');
  SCHEMA.forEach(([title, rows], si) => {
    const det = document.createElement('details');
    det.open = si < 4;
    det.innerHTML = `<summary>${title}</summary>`;
    rows.forEach(([key, label, type, a, b, step]) => {
      const row = document.createElement('div');
      row.className = 'row';
      row.innerHTML = `<label title="${label}">${label}</label>`;
      let el, out = document.createElement('output');
      if (type === 'range') {
        el = Object.assign(document.createElement('input'), { type: 'range', min: a, max: b, step });
        el.addEventListener('input', () => { P[key] = +el.value; out.textContent = fmt(P[key]); changed(key); });
      } else if (type === 'select') {
        el = document.createElement('select');
        a.forEach(([v, t]) => el.add(new Option(t, v)));
        el.addEventListener('change', () => { P[key] = key === 'fps' ? +el.value : el.value; changed(key); });
      } else if (type === 'color') {
        el = Object.assign(document.createElement('input'), { type: 'color' });
        el.addEventListener('input', () => { P[key] = el.value; changed(key); });
      } else if (type === 'check') {
        el = Object.assign(document.createElement('input'), { type: 'checkbox' });
        el.style.justifySelf = 'start';
        el.addEventListener('change', () => { P[key] = el.checked; changed(key); });
      }
      row.append(el, out);
      det.append(row);
      inputs[key] = { el, out, type };
    });
    if (title === 'MODEL') {
      const b = document.createElement('div'); b.className = 'btns';
      b.innerHTML = `<button id="openGlb">Open .glb…</button><input id="glbFile" type="file" accept=".glb,.gltf" hidden>`;
      det.append(b);
    }
    if (title === 'TYPE') {
      det.insertAdjacentHTML('beforeend', `<div class="hint">text · x · y (0–1080 grid) · align</div><div class="labels" id="labels"></div>
        <div class="btns"><button id="addLabel">+ Label</button><button id="resetLabels">Reset to object</button></div>`);
    }
    if (title === 'OUTPUT') {
      det.insertAdjacentHTML('beforeend', `<div class="btns">
        <button class="primary" id="exportMp4">Export MP4 loop</button><button id="exportPng">Save PNG frame</button></div>
        <div class="btns"><button id="saveJson">Save settings</button><button id="loadJson">Load settings</button>
        <button id="resetAll">Reset all</button><input id="jsonFile" type="file" accept=".json" hidden></div>
        <div class="hint" id="codecHint"></div>`);
    }
    root.append(det);
  });
  syncUI();
}

function syncUI() {
  for (const [key, { el, out, type }] of Object.entries(inputs)) {
    if (type === 'check') el.checked = !!P[key];
    else el.value = P[key];
    out.textContent = type === 'range' ? fmt(+P[key]) : '';
  }
  renderLabels();
  scrub.max = frames() - 1;
}

function renderLabels() {
  const box = document.getElementById('labels');
  box.innerHTML = '';
  labels.forEach((l, i) => {
    const row = document.createElement('div'); row.className = 'lab';
    const t = Object.assign(document.createElement('input'), { type: 'text', value: l.text });
    const x = Object.assign(document.createElement('input'), { type: 'number', value: Math.round(l.x * 1080) });
    const y = Object.assign(document.createElement('input'), { type: 'number', value: Math.round(l.y * 1080) });
    const a = document.createElement('select');
    [['l', 'L'], ['c', 'C'], ['r', 'R']].forEach(([v, n]) => a.add(new Option(n, v)));
    a.value = l.align;
    const del = Object.assign(document.createElement('button'), { textContent: '×', title: 'Remove' });
    t.oninput = () => { l.text = t.value.toUpperCase(); save(); };
    x.oninput = () => { l.x = +x.value / 1080; save(); };
    y.oninput = () => { l.y = +y.value / 1080; save(); };
    a.onchange = () => { l.align = a.value; save(); };
    del.onclick = () => { labels.splice(i, 1); renderLabels(); save(); };
    row.append(t, x, y, a, del);
    box.append(row);
  });
}

function applyPreset(id, keepLabels = false) {
  const pr = PRESETS[id];
  P.preset = id;
  Object.assign(P, pr.params);
  if (!keepLabels) labels = pr.labels.map(l => ({ ...l }));
  loadURL(pr.file, pr.name);
  syncUI();
}

function changed(key) {
  if (key === 'preset') applyPreset(P.preset);
  if (key === 'albedo') applyAlbedo();
  if (key === 'res' || key === 'dot') resize();
  if (key === 'duration' || key === 'fps') { scrub.max = frames() - 1; frame = Math.min(frame, frames() - 1); }
  save();
}

// persistence (per-viewer convenience only)
function save() {
  try { localStorage.setItem('stipple-studio', JSON.stringify({ P, labels })); } catch (e) { /* storage blocked */ }
}
function restore() {
  try {
    const s = JSON.parse(localStorage.getItem('stipple-studio') || 'null');
    if (s && s.P) { Object.assign(P, s.P); labels = s.labels || labels; return true; }
  } catch (e) { /* ignore */ }
  return false;
}

// ---------- transport & interaction ----------
const scrub = document.getElementById('scrub');
const playBtn = document.getElementById('play');
const timeEl = document.getElementById('time');
let frame = 0, playing = true, last = performance.now(), acc = 0, exporting = false;
playBtn.onclick = () => { playing = !playing; playBtn.textContent = playing ? 'Pause' : 'Play'; };
scrub.oninput = () => { frame = +scrub.value; playing = false; playBtn.textContent = 'Play'; };
function status(s) { document.getElementById('status').textContent = s; }

let drag = null;
canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); canvas.classList.add('drag'); });
canvas.addEventListener('pointermove', e => {
  if (!drag) return;
  user.yaw += (e.clientX - drag.x) * 0.45;
  user.pitch = Math.max(-80, Math.min(80, user.pitch + (e.clientY - drag.y) * 0.3));
  drag = { x: e.clientX, y: e.clientY };
});
canvas.addEventListener('pointerup', () => { drag = null; canvas.classList.remove('drag'); });
canvas.addEventListener('dblclick', () => { user.yaw = 0; user.pitch = 0; });
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  P.size = Math.max(0.15, Math.min(0.95, P.size * Math.exp(-e.deltaY * 0.001)));
  inputs.size.el.value = P.size; inputs.size.out.textContent = fmt(P.size); save();
}, { passive: false });
window.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.code === 'Space') { e.preventDefault(); playBtn.click(); }
  if (e.code === 'ArrowRight') { frame = (frame + 1) % frames(); playing = false; playBtn.textContent = 'Play'; }
  if (e.code === 'ArrowLeft') { frame = (frame - 1 + frames()) % frames(); playing = false; playBtn.textContent = 'Play'; }
});

const dropEl = document.getElementById('drop');
window.addEventListener('dragover', e => { e.preventDefault(); dropEl.classList.add('on'); });
window.addEventListener('dragleave', e => { if (e.target === dropEl) dropEl.classList.remove('on'); });
window.addEventListener('drop', e => {
  e.preventDefault(); dropEl.classList.remove('on');
  const f = [...e.dataTransfer.files].find(f => /\.(glb|gltf)$/i.test(f.name));
  if (f) loadURL(URL.createObjectURL(f), f.name);
});

function loop(now) {
  const dt = (now - last) / 1000; last = now;
  if (!exporting) {
    if (playing) {
      acc += dt * P.fps;
      const step = Math.floor(acc); acc -= step;
      frame = (frame + step) % frames();
      scrub.value = frame;
    }
    renderFrame(frame);
    timeEl.textContent = `${frame + 1} / ${frames()}`;
  }
  requestAnimationFrame(loop);
}

// ---------- export ----------
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const slug = () => (PRESETS[P.preset]?.file.split('/').pop().replace('.glb', '') || 'specimen');

const CODECS = ['avc1.640034', 'avc1.640033', 'avc1.64002A', 'avc1.640028', 'avc1.4D4028', 'avc1.42E028'];
async function pickCodec() {
  const bitrate = Math.min(90e6, Math.round(W * H * P.fps * 0.32));
  for (const codec of CODECS) {
    const cfg = { codec, width: W, height: H, bitrate, framerate: P.fps, avc: { format: 'avc' }, latencyMode: 'quality' };
    try { const r = await VideoEncoder.isConfigSupported(cfg); if (r.supported) return cfg; } catch (e) { /* next */ }
  }
  return null;
}

let cancelled = false;
async function exportMp4() {
  if (typeof VideoEncoder === 'undefined' || typeof Mp4Muxer === 'undefined') { alert('This browser cannot encode MP4 (needs WebCodecs). Use Chrome or Edge.'); return; }
  const cfg = await pickCodec();
  if (!cfg) { alert('No H.264 encoder configuration was accepted for this frame size.'); return; }
  exporting = true; cancelled = false;
  const busy = document.getElementById('busy'), bar = document.querySelector('#bar i'), txt = document.getElementById('busyText');
  busy.classList.add('on');
  const N = frames();
  const muxer = new Mp4Muxer.Muxer({ target: new Mp4Muxer.ArrayBufferTarget(), video: { codec: 'avc', width: W, height: H, frameRate: P.fps }, fastStart: 'in-memory' });
  let failed = null;
  const enc = new VideoEncoder({ output: (c, m) => { try { muxer.addVideoChunk(c, m); } catch (e) { failed = failed || e; } }, error: e => { failed = failed || e; } });
  enc.configure(cfg);
  try {
    for (let f = 0; f < N; f++) {
      if (cancelled || failed) break;
      renderFrame(f);
      const vf = new VideoFrame(canvas, { timestamp: Math.round(f * 1e6 / P.fps), duration: Math.round(1e6 / P.fps) });
      enc.encode(vf, { keyFrame: f % (P.fps * 2) === 0 });
      vf.close();
      while (enc.encodeQueueSize > 6) await new Promise(r => setTimeout(r, 5));
      if (f % 4 === 0) { bar.style.width = `${(100 * f / N).toFixed(1)}%`; txt.textContent = `Encoding frame ${f + 1} / ${N}`; await new Promise(r => setTimeout(r)); }
    }
    await enc.flush();
    if (failed) throw failed;
    if (!cancelled) {
      muxer.finalize();
      download(new Blob([muxer.target.buffer], { type: 'video/mp4' }), `${slug()}_stipple_${W}x${H}.mp4`);
      status(`exported ${N} frames · ${cfg.codec}`);
    }
  } catch (e) {
    alert('Export failed: ' + e.message);
  } finally {
    try { enc.close(); } catch (e) { /* closed */ }
    busy.classList.remove('on'); bar.style.width = '0'; exporting = false;
  }
}

function wireButtons() {
  const glbFile = document.getElementById('glbFile');
  document.getElementById('openGlb').onclick = () => glbFile.click();
  glbFile.onchange = () => { const f = glbFile.files[0]; if (f) loadURL(URL.createObjectURL(f), f.name); };
  document.getElementById('addLabel').onclick = () => { labels.push(L('NEW LABEL', 540, 1000, 'c')); renderLabels(); save(); };
  document.getElementById('resetLabels').onclick = () => { labels = PRESETS[P.preset].labels.map(l => ({ ...l })); renderLabels(); save(); };
  document.getElementById('exportMp4').onclick = exportMp4;
  document.getElementById('cancel').onclick = () => { cancelled = true; };
  document.getElementById('exportPng').onclick = () => { renderFrame(frame); canvas.toBlob(b => download(b, `${slug()}_f${String(frame).padStart(4, '0')}.png`)); };
  document.getElementById('saveJson').onclick = () => download(new Blob([JSON.stringify({ P, labels, user }, null, 2)], { type: 'application/json' }), `${slug()}_settings.json`);
  const jsonFile = document.getElementById('jsonFile');
  document.getElementById('loadJson').onclick = () => jsonFile.click();
  jsonFile.onchange = async () => {
    const s = JSON.parse(await jsonFile.files[0].text());
    Object.assign(P, s.P); labels = s.labels || labels; Object.assign(user, s.user || {});
    resize(); applyPreset(P.preset, true); Object.assign(P, s.P); syncUI(); applyAlbedo();
  };
  document.getElementById('resetAll').onclick = () => {
    Object.assign(P, DEFAULTS); user.yaw = user.pitch = 0; resize(); applyPreset(P.preset); save();
  };
  document.getElementById('codecHint').textContent =
    typeof VideoEncoder === 'undefined' ? 'MP4 export needs Chrome or Edge (WebCodecs).' : 'MP4 is H.264, frame-exact, Premiere-ready.';
}

// ---------- boot ----------
const restored = restore();
buildUI();
wireButtons();
resize();
document.fonts.load('15px "JetBrains Mono"').catch(() => {}).finally(() => {
  const saved = { ...P };
  applyPreset(P.preset, restored);
  if (restored) { Object.assign(P, saved); syncUI(); }
  requestAnimationFrame(loop);
});
window.__studio = { P, renderFrame, labels: () => labels, user };
