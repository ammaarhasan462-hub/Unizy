// The intro's render engine (plain three.js). One continuous world at sunrise: above the clouds facing the
// rising sun, down through the clouds over Bloomsbury, round UCL's dome, into the Main Quad, up the Portico
// steps, through the doors and down the library to a marked answer. Scroll progress p (0..1) drives the camera.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { makeNoise3D } from './noise';
import { CLOUD_BOTTOM, CLOUD_FS, CLOUD_TOP, QUAD_VS } from './shaders';
import { ATMO, makeSky, moving, SUN_DIR, sunTransmittance } from './atmo';
import { canvasTex, mergeInterior, runGen } from './materials';
import { buildLondonGen } from './london';
import { buildUCL, tickLibrary } from './ucl';
import { buildSouthKenGen, RIVER_GLSL } from './southken';
import { buildImperial, IMPERIAL_KEYS } from './imperial';
import { buildCityWorldGen } from './cityworld';
import { RIVER_R, tileView } from './city';
import { buildQMUL, QMUL_KEYS, QMUL_STRIKE, QMUL_SHADOW, QMUL_KEEP } from './qmul';
import { buildLSE, LSE_KEYS, LSE_STRIKE, LSE_SHADOW, LSE_KEEP } from './lse';
import { buildKCL, KCL_KEYS, KCL_STRIKE, KCL_SHADOW, KCL_KEEP } from './kcl';

// [progress, camera position, look-at target]
const KEYS = [
  [0.0, [300, 1480, -2600], [0, 1420, 2200]],
  [0.08, [260, 1420, -2200], [0, 1320, 1500]],
  [0.17, [200, 1290, -1800], [0, 300, 300]],
  [0.24, [140, 980, -1480], [0, 100, 0]],
  [0.31, [90, 640, -1170], [0, 40, 0]],
  [0.39, [50, 360, -700], [0, 30, -10]],
  [0.46, [70, 190, -300], [0, 26, -20]],
  [0.52, [170, 115, 20], [0, 24, -10]],
  [0.57, [110, 55, 200], [0, 20, 0]],
  [0.615, [10, 20, 150], [0, 15, 0]],
  [0.66, [0, 9.5, 48], [0, 12, -5]],
  [0.705, [0, 7.6, 8], [0, 8, -20]],
  [0.745, [0, 7.6, -8], [0, 6.7, -40]],
  [0.82, [0, 6.9, -30], [0, 5.5, -46]],
  [0.875, [-0.05, 5.78, -44.85], [-0.2, 5.27, -45.92]],
  [0.93, [-0.165, 5.375, -45.835], [-0.2, 5.272, -45.925]],
  [0.965, [-0.07, 5.5, -45.72], [-0.04, 5.265, -45.97]],
  [1.0, [0.0, 5.54, -45.74], [0.01, 5.262, -45.99]],
];

// the camera's frames over the city along a path of keys, from where it comes out of the clouds down to the campus
// (progress 0.3 to 0.7, every 0.02, and the intro's 0.47 frame), framed as the window is now: [{ pos, m: its
// projection times view matrix }]. The city weighs its trees by what they cost in these (city.js)
function camViews(keys) {
  const posAt = makeTrack(keys, 1), lookAt = makeTrack(keys, 2), a = new THREE.Vector3(), b = new THREE.Vector3();
  const w = (typeof window !== 'undefined' && window.innerWidth) || 1280, h = (typeof window !== 'undefined' && window.innerHeight) || 800;
  const cam = new THREE.PerspectiveCamera(w / h < 0.8 ? 66 : 50, w / h, 2, 60000), m = new THREE.Matrix4();
  const ps = [];
  for (let i = 0; i <= 20; i++) ps.push(0.3 + i * 0.02);
  ps.push(0.47);
  return ps.map((p) => {
    posAt(p, a); lookAt(p, b);
    cam.position.copy(a); cam.lookAt(b); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    return { pos: a.toArray(), m: m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).toArray() };
  });
}

// monotone cubic (Fritsch–Carlson) per component, keyed on progress: smooth, no overshoot
function makeTrack(keys, idx) {
  const t = keys.map((k) => k[0]);
  const comps = [0, 1, 2].map((c) => {
    const y = keys.map((k) => k[idx][c]);
    const n = y.length;
    const d = [];
    for (let i = 0; i < n - 1; i++) d.push((y[i + 1] - y[i]) / (t[i + 1] - t[i]));
    const m = new Array(n);
    m[0] = d[0];
    m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) {
      if (d[i - 1] * d[i] <= 0) m[i] = 0;
      else {
        const w1 = 2 * (t[i + 1] - t[i]) + (t[i] - t[i - 1]);
        const w2 = (t[i + 1] - t[i]) + 2 * (t[i] - t[i - 1]);
        m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
      }
    }
    return { y, m };
  });
  return (p, out) => {
    const q = Math.min(1, Math.max(0, p));
    let i = 0;
    while (i < t.length - 2 && q > t[i + 1]) i++;
    const h = t[i + 1] - t[i];
    const s = (q - t[i]) / h;
    const s2 = s * s, s3 = s2 * s;
    const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
    out.set(...comps.map(({ y, m }) => h00 * y[i] + h10 * h * m[i] + h01 * y[i + 1] + h11 * h * m[i + 1]));
    return out;
  };
}

const ss = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;
// the interior's furniture is drawn only within NEAR_R metres of the interior (createIntro: nearOnly)
const NEAR_LAYER = 1, NEAR_R = 200;

const GRADE = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uVig: { value: 0.5 }, uFlash: { value: 0 }, uSplit: { value: 0 }, uGrain: { value: 0.014 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime; uniform vec2 uRes; uniform float uVig; uniform float uFlash; uniform float uSplit; uniform float uGrain; varying vec2 vUv;
    void main(){
      vec2 c = vUv - 0.5; float r2 = dot(c, c);
      vec3 col;
      col.r = texture2D(tDiffuse, vUv - c * 0.0007).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv + c * 0.0007).b;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, 0.96);
      col = (col - 0.5) * 1.06 + 0.5;
      // split toning like a dawn photograph: shadows lean cool, highlights keep the warm light
      float lt = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col *= mix(mix(vec3(0.9, 0.97, 1.08), vec3(1.0), smoothstep(0.02, 0.45, lt)), vec3(1.0), uSplit);
      col += vec3(0.75, 0.82, 1.0) * uFlash * 0.07;
      col *= 1.0 - r2 * uVig;
      float n = fract(sin(dot(vUv * uRes + fract(uTime) * 61.0, vec2(12.9898, 78.233))) * 43758.5453);
      // film grain, stronger in the shadows and mid-tones than in the highlights
      col += (n - 0.5) * uGrain * (1.2 - 0.8 * smoothstep(0.2, 0.9, lt));
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }`,
};

// one world per university. glass: the interior looks out through glass (the city stays drawn to the end)
const WORLDS = {
  ucl: { keys: KEYS, strike: [0, 0, 0], glass: false, shadow: [[1100, [0, 0, -150]], [260, [0, 0, 0]], [85, [0, 8, 25]]] },
  imperial: { keys: IMPERIAL_KEYS, strike: [2300, 0, 1600], glass: true, shadow: [[1100, [400, 0, 0]], [320, [250, 0, -10]], [115, [50, 10, -6]]] },
  qmul: { keys: QMUL_KEYS, strike: QMUL_STRIKE, glass: false, shadow: QMUL_SHADOW, keep: QMUL_KEEP, chair: 'dining_chair_02' },
  lse: { keys: LSE_KEYS, strike: LSE_STRIKE, glass: false, shadow: LSE_SHADOW, keep: LSE_KEEP, chair: 'SchoolChair_01', landmarks: { stPauls: [-57, 1264, 0] } },
  kcl: { keys: KCL_KEYS, strike: KCL_STRIKE, glass: false, shadow: KCL_SHADOW, keep: KCL_KEEP, chair: 'SchoolChair_01', landmarks: { stPauls: [253, 1230, 0] } },
};

export function createIntro(canvas, { mobile = false, onFrame, hold = false, uni = 'ucl', city = null } = {}) {
  // one world per university: UCL (Bloomsbury), Imperial (South Kensington), Queen Mary (Mile End), LSE (Aldwych), King's (the Strand)
  const imp = uni === 'imperial';
  const W = WORLDS[uni] || WORLDS.ucl;
  const generic = uni === 'qmul' || uni === 'lse' || uni === 'kcl';
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', alpha: false });
  let pr = Math.min(window.devicePixelRatio || 1, mobile ? 1.3 : 1.4);
  renderer.setPixelRatio(pr);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false; // the sun and the city don't move: render shadows only when the stage changes
  // the city's tiled instances draw only the cells in view, but every casting cell when the shadow map is redrawn
  tileView.shadowPending = () => renderer.shadowMap.needsUpdate;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 1, 60000);

  // sky, environment light, sun
  const sky = makeSky(renderer);
  ATMO.uSkyLut.value = sky.lut;
  scene.environment = sky.env;
  scene.environmentIntensity = 1.0;
  const T = sunTransmittance(SUN_DIR);
  const tmax = Math.max(T.r, T.g, T.b);
  const sunTint = T.clone().multiplyScalar(1 / tmax);
  ATMO.uSunCol.value.copy(T).multiplyScalar(1.6);
  const sun = new THREE.DirectionalLight(sunTint, 4.2 * tmax + 1.2);
  sun.castShadow = true;
  const smap = mobile ? 2048 : 4096;
  sun.shadow.mapSize.set(smap, smap);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 7000;
  sun.shadow.bias = -0.0002;
  scene.add(sun, sun.target);

  // clouds + sky background at reduced resolution
  const noise = makeNoise3D(mobile ? 48 : 64);
  let cloudScale = mobile ? 0.34 : 0.5;
  const cloudRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
  cloudRT.texture.minFilter = cloudRT.texture.magFilter = THREE.LinearFilter;

  // the world (the city and the campus). With the real map loaded it is built a slice at a time while the visitor is
  // above the clouds, which need none of it: the intro starts at once and scrolling waits at the cloud layer only if the
  // city is not ready yet. The hand-built fallback is built at once (the cloud shader needs its river functions).
  // city: the loaded map, or a promise of it (then the intro starts before it has even downloaded)
  const pending = !!(city && typeof city.then === 'function');
  const streamed = pending || !!(city && city.data && city.data.rv && city.data.rv.length);
  let cityData = pending ? null : city;
  // (the camera's frames along the intro's path, for the city's tree budget: camViews)
  const worldGen = () => { const views = camViews(W.keys); return imp ? buildSouthKenGen(renderer, { mobile, city: cityData, views }) : generic ? buildCityWorldGen(renderer, { mobile, city: cityData, site: uni, keepRects: W.keep, landmarks: W.landmarks || {}, views }) : buildLondonGen(renderer, { mobile, city: cityData, views }); };
  const campus = () => (imp ? buildImperial({ mobile }) : uni === 'qmul' ? buildQMUL({ mobile }) : uni === 'lse' ? buildLSE({ mobile }) : uni === 'kcl' ? buildKCL({ mobile }) : buildUCL({ mobile }));
  let london, ucl;
  let worldReady = false, disposed = false, halted = false;
  if (streamed) {
    // stand-ins until the world is built: the ground seen through the cloud gaps is a plain map, no river yet
    const plain = (c) => canvasTex(4, 4, (ctx) => { ctx.fillStyle = c; ctx.fillRect(0, 0, 4, 4); });
    const noRiver = canvasTex(4, 4, (ctx) => { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 4, 4); }, { linear: true, aniso: 1 });
    london = { group: new THREE.Group(), mapTex: plain('#6d6858'), emTex: plain('#000'), riverTex: noRiver, trafficU: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() } }, stub: true };
    ucl = { group: new THREE.Group(), lib: null, ext: [], int: [], furn: {}, dust: { uTime: { value: 0 }, uOpacity: { value: 0 } }, shaftMat: { opacity: 0 }, stub: true };
  } else {
    london = runGen(worldGen());
    ucl = campus();
  }
  // the interior's static parts as one mesh per material: tens of draw calls in the close-ups, not hundreds. The parts
  // that move (the watch's and clocks' hands) or get swapped for photo-scanned furniture (everything in furn) stay apart,
  // and so do the reading room's wood parts, which the upgrade picks out by their box sizes.
  let keepApart = [];
  const mergeCampus = () => {
    try {
      keepApart = [];
      const walk = (v, d, out = keepApart) => {
        if (!v || typeof v !== 'object' || d > 4) return;
        if (v.isObject3D) { out.push(v); return; }
        if (v.isMaterial || v.isTexture || v.isBufferGeometry || v.isMatrix4 || v.isVector3 || v.isColor) return;
        (Array.isArray(v) ? v : Object.values(v)).forEach((x) => walk(x, d + 1, out));
      };
      walk(ucl.furn, 0); walk(ucl.clockHands, 0);
      mergeInterior(ucl.lib, keepApart, ['wood', 'wood2']);
      // and the campus outside it: the hand-built exteriors' small parts (Queen Mary's stone dressings, about 100 draw
      // calls; UCL's portico and quad, 47), one mesh per material in the campus's frame. The materials are the same
      // objects, so stoneExterior still finds them by key once the photo-scanned stone loads. Left apart as above. The
      // facade boxes merge too: each vertex carries its box's size, from which the facade shader draws the windows (a
      // lone box too, so no plain facade program is compiled beside the merged one: Imperial's brick range). And the
      // small instanced parts (columns, balusters, railings, lamp posts) are baked in with their material's other parts
      mergeInterior(ucl.group, [ucl.lib, ...keepApart], [], { single: true, inst: true });
      // the furniture (hand-built, and below the scanned pieces) is drawn only near the interior: see NEAR_LAYER
      const furn = [];
      walk(ucl.furn, 0, furn);
      // and the shelves' books (about 0.28M triangles once the upgrade has textured them) and the table lamps' shades
      if (ucl.lib) ucl.lib.traverse((o) => { const k = o.isMesh && o.material && o.material.userData && o.material.userData.key; if (k === 'books' || k === 'stack' || k === 'shade') furn.push(o); });
      nearOnly(furn);
    } catch (e) { console.error(e); }
  };
  // The interior's furniture is on its own layer, which the camera sees only within NEAR_R of the interior: from
  // farther it is hidden inside the building, but the scanned pieces alone were about 2.2M triangles a frame (UCL's
  // reading room, seen from 250 m at 0.56). Nearer, it shows through UCL's open doors (at 0.62, 140 m off). Meshes only: a light on
  // the layer would drop out of the light count and recompile every program. Shadows follow (three's shadow pass
  // tests the main camera's layers), so the shadow map is redrawn when it flips.
  const nearOnly = (list) => list.forEach((o) => o && o.isObject3D && o.traverse((c) => { if (c.isMesh) c.layers.set(NEAR_LAYER); }));
  const withNear = (f) => { const had = camera.layers.isEnabled(NEAR_LAYER); camera.layers.enable(NEAR_LAYER); try { return f(); } finally { if (!had) camera.layers.disable(NEAR_LAYER); } };
  // photo-scanned furniture and surfaces for the reading room, swapped in once they have loaded. Fetched only once the
  // visitor has chosen this university and the world is built, so it never competes with the city's own download
  let intEnv = null, realismStarted = false;
  const startRealism = () => {
    if (realismStarted || disposed || !worldReady || state.beginAt == null) return;
    realismStarted = true;
    import('./realism').then(({ loadInterior, upgradeLibrary, upgradeHall, stoneExterior }) => loadInterior(W === WORLDS.ucl ? 'ucl' : uni).then((A) => {
      if (disposed || !A) return;
      try {
        if (imp) {
          stoneExterior(ucl.group, A.stone, { skip: ucl.lib, keys: /^qt-stone/ });
          stoneExterior(ucl.group, A.brick, { skip: ucl.lib, keys: /^qt-brick/, scale: 1 / 1.4, tint: 0.35 });
        } else if (uni === 'lse') {
          stoneExterior(ucl.group, A.brick, { skip: ucl.lib, keys: /^lse-brick/, scale: 1 / 1.4, tint: 0.4 });
          stoneExterior(ucl.group, A.stone, { skip: ucl.lib, keys: /^stone/ });
        } else stoneExterior(ucl.group, A.stone, { skip: ucl.lib });
        const res = imp || generic ? upgradeHall(renderer, ucl, A, { mobile, chair: W.chair }) : upgradeLibrary(renderer, ucl, A, { mobile });
        if (res) {
          intEnv = res.env;
          nearOnly(res.added || []);
          // the parts the upgrade picked out by their own shapes (UCL's shelves, cases and rails in rl-wood) now have
          // their materials: merge them too (about 125 draw calls fewer while the room's shell is drawn, within 300 m)
          try { mergeInterior(ucl.lib, keepApart.concat(res.added || [])); } catch (e) { console.error(e); }
          // their textures go up now, not on the first frame they are drawn (within NEAR_R, mid-flight)
          (res.added || []).forEach((o) => o.traverse((c) => (c.material ? [].concat(c.material) : []).forEach((m) => ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap'].forEach((k) => { if (m[k] && m[k].isTexture) try { renderer.initTexture(m[k]); } catch (e) { /* ignore */ } }))));
          // the reading room reflects the photographed interior; set per material, so the scene's environment
          // never swaps (a swap would recompile every shader)
          if (intEnv) {
            const seen = new Set();
            ucl.lib.traverse((o) => {
              const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
              // lit materials only: the unlit ones (bulbs, flames, light shafts) would be multiplied by the reflection,
              // dimmed and tinted, and each would compile a second program mid-scroll
              ms.forEach((m) => { if (!seen.has(m) && 'envMap' in m && !m.isShaderMaterial && !m.isMeshBasicMaterial) { seen.add(m); m.envMap = intEnv; m.envMapIntensity = 0.42; m.needsUpdate = true; } });
            });
          }
          renderer.shadowMap.needsUpdate = true;
        }
        precompile(false);
      } catch (e) { console.error(e); }
    })).catch(() => {});
  };

  const cloudU = {
    uNoise: { value: noise },
    uSkyLut: { value: sky.lut },
    uMap: { value: london.mapTex },
    uCam: { value: new THREE.Vector3() },
    uInvProj: { value: new THREE.Matrix4() },
    uCamWorld: { value: new THREE.Matrix4() },
    uTime: { value: 0 },
    uSun: { value: SUN_DIR.clone() },
    uSunCol: { value: T.clone().multiply(new THREE.Color(1.0, 0.6, 0.52)).multiplyScalar(2.3) },
    uBelow: { value: 0 },
    uSteps: { value: mobile ? 36 : 60 },
    uHaze: ATMO.uHaze,
    uFlash: { value: 0 },
    uFlashPos: { value: new THREE.Vector3() },
    uEmis: { value: london.emTex },
  };
  const cloudScene = new THREE.Scene();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  // the ground's river under the clouds: the mapped river's mask, or (hand-built city) a river function
  if (london.riverTex) cloudU.uRiver = { value: london.riverTex };
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ vertexShader: QUAD_VS, fragmentShader: (imp || generic) && !london.riverTex ? CLOUD_FS.replace(/float riverX\(float z\)\{[^\n]*\}/, imp ? RIVER_GLSL : london.riverGLSL) : CLOUD_FS, uniforms: cloudU, defines: london.riverTex ? { RIVER_TEX: 1, RIVER_R: RIVER_R.toFixed(1) } : {}, depthTest: false, depthWrite: false }));
  quad.frustumCulled = false;
  cloudScene.add(quad);
  scene.background = cloudRT.texture;
  const interiorBg = new THREE.Color(0.02, 0.016, 0.012);

  // post: MSAA scene render, ambient occlusion, bloom, tone mapping, film grade
  const msaa = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: mobile ? 0 : 4 });
  const composer = new EffectComposer(renderer, msaa);
  composer.addPass(new RenderPass(scene, camera));
  let gtao = null;
  if (!mobile && (navigator.hardwareConcurrency || 8) >= 8) {
    try {
      gtao = new GTAOPass(scene, camera, 4, 4);
      gtao.output = GTAOPass.OUTPUT.Default;
      gtao.blendIntensity = 0.85;
      // (its normals and depth see the moving traffic where it is drawn)
      if (gtao.normalMaterial) moving(gtao.normalMaterial);
      composer.addPass(gtao);
    } catch (e) { gtao = null; }
  }
  const setAO = (radius, thick) => { if (gtao && gtao.updateGtaoMaterial) { try { gtao.updateGtaoMaterial({ radius, distanceExponent: 1.5, thickness: thick, scale: 1.0, samples: 12, distanceFallOff: 1, screenSpaceRadius: false }); } catch (e) {} } };
  setAO(3, 2);
  const bokeh = new BokehPass(scene, camera, { focus: 1.0, aperture: 0.004, maxblur: 0.012 });
  bokeh.enabled = false;
  if (bokeh.materialDepth) moving(bokeh.materialDepth);
  composer.addPass(bokeh);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), mobile ? 0.3 : 0.38, 0.6, 0.95);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const grade = new ShaderPass(GRADE);
  composer.addPass(grade);

  // lightning: a couple of strikes over the storm clouds right at the start, before the visitor scrolls
  const boltMat = new THREE.LineBasicMaterial({ color: new THREE.Color(7, 7.5, 9), transparent: true, opacity: 1, toneMapped: false });
  const makeBolt = (a, b, seed) => {
    const rr = (() => { let s = seed; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
    const pts = [];
    const seg = (p0, p1, depth, n) => {
      let prev = p0.clone();
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        const p = p0.clone().lerp(p1, t);
        if (i < n) p.add(new THREE.Vector3((rr() - 0.5) * 140 / (depth + 1), (rr() - 0.5) * 40, (rr() - 0.5) * 140 / (depth + 1)));
        pts.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
        if (depth < 2 && rr() < 0.28) { const e = p.clone().add(new THREE.Vector3((rr() - 0.5) * 500, -150 - rr() * 300, (rr() - 0.5) * 500)); seg(p, e, depth + 1, 6); }
        prev = p;
      }
    };
    seg(a, b, 0, 18);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const l = new THREE.LineSegments(g, boltMat);
    l.frustumCulled = false;
    l.visible = false;
    scene.add(l);
    return l;
  };
  const so = new THREE.Vector3(...W.strike); // strikes sit ahead of the opening camera
  const strikes = [
    { t: 1.25, bolt: makeBolt(new THREE.Vector3(-1500, 2900, 2300).add(so), new THREE.Vector3(-1150, 1120, 2650).add(so), 7), pos: new THREE.Vector3(-1150, 1000, 2650).add(so) },
    { t: 3.0, bolt: makeBolt(new THREE.Vector3(1300, 2700, 1500).add(so), new THREE.Vector3(1050, 1120, 1900).add(so), 31), pos: new THREE.Vector3(1050, 980, 1900).add(so) },
  ];
  const pulse = (x, w) => Math.exp(-(x * x) / (w * w));
  let flashesDone = false;

  const keys = W.keys;
  const posAt = makeTrack(keys, 1);
  const lookAt = makeTrack(keys, 2);
  const pos = new THREE.Vector3();
  const look = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const sc = new THREE.Vector3();

  const state = { p: 0, target: 0, mx: 0, my: 0, sx: 0, sy: 0, running: true, time: 0, beginAt: hold ? null : 0, worldReady: false, held: false, timing: {} };
  // inside the cloud deck, where nothing below shows yet: scrolling waits here until the world is built
  let pHold = 0.2;
  {
    const v = new THREE.Vector3();
    for (let q = 0; q < 0.6; q += 0.002) { posAt(q, v); if (v.y < (CLOUD_TOP + CLOUD_BOTTOM) / 2 + 100) { pHold = Math.max(0.02, q); break; } }
  }
  let w = 1, h = 1;
  function resize() {
    w = window.innerWidth;
    h = window.innerHeight;
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    bloom.setSize(Math.round(w * pr * 0.5), Math.round(h * pr * 0.5));
    cloudRT.setSize(Math.max(2, Math.round(w * pr * cloudScale)), Math.max(2, Math.round(h * pr * cloudScale)));
    grade.uniforms.uRes.value.set(w * pr, h * pr);
    camera.aspect = w / h;
    camera.fov = w / h < 0.8 ? 66 : 50;
    camera.updateProjectionMatrix();
  }
  resize();
  window.addEventListener('resize', resize);
  const onMove = (e) => {
    state.mx = (e.clientX / window.innerWidth) * 2 - 1;
    state.my = (e.clientY / window.innerHeight) * 2 - 1;
  };
  window.addEventListener('pointermove', onMove, { passive: true });

  // three.js builds a shader per light count: a light inside a group that is switched off changes the count and makes
  // every material recompile mid-scroll. Lights therefore live directly on the scene and are dimmed, never hidden.
  const liftLights = () => [ucl.group, london.group].forEach((grp) => {
    const ls = [];
    grp.traverse((o) => { if (o.isLight) ls.push(o); });
    ls.forEach((l) => { scene.attach(l); if (l.target && l.target.parent !== scene) scene.attach(l.target); });
  });
  // draw everything once into a tiny offscreen target (culling off, hidden parts shown, shadows on), so every
  // buffer and texture is on the GPU before the scroll reaches it instead of uploading mid-flight
  const warmRT = new THREE.WebGLRenderTarget(16, 16);
  // ... and with every draw of nothing: each draw goes through the renderer as it would (its program compiled and
  // bound, its textures and its buffers uploaded, its index bound) but draws no vertices (a zero-length range). The
  // warm-up and upload passes only exist for the uploads: their vertex work, every part of the world with culling off,
  // was most of the start-up under software rendering
  const bare = (f) => {
    const o = renderer.renderBufferDirect;
    renderer.renderBufferDirect = function (cam, sc, geo, mat, obj) {
      const dr = geo.drawRange, s0 = dr.start, c0 = dr.count;
      dr.start = 0; dr.count = 0;
      try { o.call(this, cam, sc, geo, mat, obj, null); } finally { dr.start = s0; dr.count = c0; }
    };
    try { return f(); } finally { renderer.renderBufferDirect = o; }
  };
  function warmup() {
    if (disposed) return;
    const changed = [];
    scene.traverse((o) => { changed.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; });
    const prevRT = renderer.getRenderTarget();
    try {
      renderer.shadowMap.needsUpdate = true;
      renderer.setRenderTarget(warmRT);
      bare(() => withNear(() => renderer.render(scene, camera)));
    } catch (e) { /* ignore */ }
    renderer.setRenderTarget(prevRT);
    changed.forEach(([o, v, f]) => { o.visible = v; o.frustumCulled = f; });
    renderer.shadowMap.needsUpdate = true;
  }
  // compile every shader up front (hidden parts included), so nothing compiles mid-scroll and stutters
  function precompile(warm = true) {
    const hidden = [];
    scene.traverse((o) => { if (!o.visible && !(o.userData && o.userData.retired)) { hidden.push(o); o.visible = true; } });
    // compile against the composer's buffer: shaders differ (tone mapping, colour space) between screen and target
    const prevRT = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(composer.readBuffer);
      // three's compileAsync polls materials that may be disposed meanwhile (a uni switch) and throws;
      // poll here with a guard instead
      const mats = withNear(() => renderer.compile(scene, camera));
      const ext = renderer.extensions.get('KHR_parallel_shader_compile');
      const done = !ext ? null : new Promise((res) => {
        const poll = () => {
          if (disposed) return res();
          mats.forEach((m) => { const pr = renderer.properties.get(m).currentProgram; if (!pr || pr.isReady()) mats.delete(m); });
          if (mats.size === 0) res(); else setTimeout(poll, 10);
        };
        poll();
      });
      if (warm) { if (done && done.then) done.then(warmup, () => {}); else warmup(); }
    } catch (e) { /* ignore */ }
    renderer.setRenderTarget(prevRT);
    hidden.forEach((o) => { o.visible = false; });
  }
  // the world goes into the scene: its lights lifted onto the scene, merged, every shader compiled and every buffer
  // uploaded (in slices when streamed), then shown
  const showWorld = () => {
    worldReady = true;
    state.worldReady = true;
    renderer.shadowMap.needsUpdate = true;
    startRealism();
  };
  // the clouds are only ever drawn into cloudRT: compile them for it (against the screen, it was a second program of
  // the heaviest shader, compiled before the picker and never used)
  try { renderer.setRenderTarget(cloudRT); renderer.compile(cloudScene, quadCam); } catch (e) {}
  renderer.setRenderTarget(null);
  if (!streamed) {
    mergeCampus();
    scene.add(london.group, ucl.group);
    liftLights();
    try { precompile(); } catch (e) {}
    showWorld();
  } else {
    // run a generator in slices, leaving the frames in between to the clouds. A slice is at least `budget` ms and
    // otherwise three times what a frame costs the main thread, so the build keeps about three quarters of the time
    // even where frames are slow (a phone, or software rendering). Where the frames are slow on the GPU rather than
    // the main thread (gpuMs over 30 ms: the main thread waits on the GPU between frames, and a slice sized by
    // frameMs alone got a tenth of the time under software rendering), a slice is at least half a drawn frame, once the
    // intro has begun (behind the picker the slices stay short: bigger ones queue GPU work that delays the next world's
    // first frame when another university is picked)
    const mc = new MessageChannel();
    const queue = [];
    mc.port1.onmessage = () => { const f = queue.shift(); if (f) f(); };
    const later = (f) => { queue.push(f); mc.port2.postMessage(0); };
    // The work of each phase (a generator yields a string where a phase starts) is summed into state.timing.busy (ms),
    // and the slices counted, so the start-up's largest parts can be found (render_intro.py prints them)
    const busy = (state.timing.busy = {});
    let phase = 'start';
    state.timing.slices = 0;
    const slices = (gen, budget) => new Promise((res, rej) => {
      const step = () => {
        if (disposed || halted) { res(null); return; }
        const t = performance.now(), lim = Math.min(mobile ? 160 : 260, Math.max(budget, frameMs * 3, gpuMs > 30 && state.beginAt != null ? gpuMs * 0.5 : 0));
        state.timing.slices++;
        try {
          for (;;) {
            const t1 = performance.now();
            const r = gen.next();
            busy[phase] = (busy[phase] || 0) + performance.now() - t1;
            if (r.done) { sliceMs += performance.now() - t; res(r.value); return; }
            if (typeof r.value === 'string') phase = r.value;
            if (performance.now() - t > lim) break;
          }
        } catch (e) { rej(e); return; }
        sliceMs += performance.now() - t;
        later(step);
      };
      step();
    });
    const timed = (k, f) => { const t1 = performance.now(); f(); busy[k] = (busy[k] || 0) + performance.now() - t1; };
    const B = mobile ? 10 : 14;
    const build = function* () {
      const L = yield* worldGen();
      yield 'campus';
      const U = campus();
      yield 'built';
      return [L, U];
    };
    // compile the world's shaders a few objects at a time (against the composer's buffer, as precompile does), then
    // upload its buffers and textures a batch of objects at a time into a tiny target
    const prepare = function* () {
      yield 'prepare:compile';
      const objs = [];
      [london.group, ucl.group].forEach((g) => g.traverse((o) => { if (o.material) objs.push(o); }));
      const all = new Set();
      for (const o of objs) {
        const prevRT = renderer.getRenderTarget();
        renderer.setRenderTarget(composer.readBuffer);
        try { withNear(() => renderer.compile(o, camera, scene)).forEach((m) => all.add(m)); } catch (e) { /* ignore */ }
        renderer.setRenderTarget(prevRT);
        yield;
      }
      // with parallel compiling, wait (without blocking) until every program has linked
      const ext = renderer.extensions.get('KHR_parallel_shader_compile');
      if (ext) {
        for (;;) {
          all.forEach((m) => { const pr = renderer.properties.get(m).currentProgram; if (!pr || pr.isReady()) all.delete(m); });
          if (!all.size) break;
          yield;
        }
      }
      // upload: show one batch of the world's top-level parts at a time and draw it into the tiny target
      yield 'prepare:upload';
      const parts = [...london.group.children, ...ucl.group.children];
      const was = parts.map((o) => o.visible);
      const prevRT = renderer.getRenderTarget();
      for (let i = 0; i < parts.length; i += 6) {
        const vis = [london.group.visible, ucl.group.visible];
        london.group.visible = ucl.group.visible = true;
        parts.forEach((o, j) => { o.visible = j >= i && j < i + 6; });
        const culled = [];
        parts.slice(i, i + 6).forEach((o) => o.traverse((c) => { culled.push([c, c.frustumCulled, c.visible]); c.frustumCulled = false; c.visible = true; }));
        try { renderer.setRenderTarget(warmRT); bare(() => withNear(() => renderer.render(scene, camera))); } catch (e) { /* ignore */ }
        renderer.setRenderTarget(prevRT);
        culled.forEach(([c, f, v]) => { c.frustumCulled = f; c.visible = v; });
        parts.forEach((o, j) => { o.visible = was[j]; });
        [london.group.visible, ucl.group.visible] = vis;
        yield;
      }
    };
    let tb = performance.now();
    Promise.resolve(pending ? city : cityData).then((c) => { cityData = c || null; state.timing.data = Math.round(performance.now() - tb); tb = performance.now(); return disposed ? null : slices(build(), B); }).then((built) => {
      if (!built || disposed || halted) return null;
      [london, ucl] = built;
      cloudU.uMap.value = london.mapTex;
      cloudU.uEmis.value = london.emTex;
      if (london.riverTex && cloudU.uRiver) cloudU.uRiver.value = london.riverTex;
      state.timing.built = Math.round(performance.now() - tb);
      timed('mergeCampus', mergeCampus);
      london.group.visible = ucl.group.visible = false;
      scene.add(london.group, ucl.group);
      timed('liftLights', liftLights);
      return slices(prepare(), B);
    }).then(() => {
      if (disposed || halted || !london.group.parent) return;
      state.timing.prepared = Math.round(performance.now() - tb);
      // the shadow pass's depth shaders, and anything the slices missed, in one last small step
      timed('warmup', warmup);
      state.timing.shown = Math.round(performance.now() - tb);
      showWorld();
    }).catch((e) => { console.error(e); if (!disposed && london.group.parent) showWorld(); });
  }

  let raf = 0;
  let last = performance.now();
  const t0 = last;
  let frames = 0, slow = 0, vslow = 0, level = 0;
  let shadowZone = -1;
  let wasBelow = false;
  const libPos = new THREE.Vector3();

  // what a frame costs the main thread (smoothed): the streamed build's slices scale with it
  // drawMs: what a drawn frame really costs (from its start to the next frame the browser can give us, so a busy GPU
  // counts too); gpuMs: the same without the build's slices run in between (sliceMs), what the frame alone costs
  let frameMs = 8, drawMs = 16, gpuMs = 16, lastDrawn = -1e9, drawnAt = 0, measure = false, sliceMs = 0;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (measure) { const d = performance.now() - drawnAt; drawMs += (d - drawMs) * 0.3; gpuMs += (d - sliceMs - gpuMs) * 0.3; measure = false; }
    // while the world is still being built and frames are slow (a weak GPU, software rendering), draw the clouds at
    // half rate, and only a few times a second while scrolling waits for the city: the build gets the time instead
    if (!worldReady) {
      const slow = drawMs > 30 ? drawMs : 0;
      const gap = state.held ? Math.max(250, slow * 2) : slow;
      if (now - lastDrawn < gap) return;
    }
    lastDrawn = now;
    const f0 = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const time = (now - t0) / 1000;
    state.time = time;
    state.held = !worldReady && state.target > pHold;
    if (state.held) state.target = pHold;
    if (state.running) state.p += (state.target - state.p) * (1 - Math.exp(-dt * 2.3));
    const p = state.p;

    // adaptive quality: drop AO, then resolution, then cloud steps, then resolution again. Judged every 30 frames
    // (half a second at 60 fps), and two steps at once when most frames are very slow, so a weak laptop reaches a
    // smooth setting in a second or two rather than after several seconds of stutter
    frames++;
    // anything under ~40 fps counts as slow, so a laptop that is merely sluggish steps down too
    if (frames > 20 && dt > 0.025) { slow++; if (dt > 0.05) vslow++; }
    if (frames > 20 && frames % 30 === 0) {
      const steps = vslow > 18 ? 2 : slow > 15 ? 1 : 0;
      let resized = false;
      for (let k = 0; k < steps && level < 4; k++) {
        level++;
        resized = resized || level > 1;
        if (level === 1 && gtao) gtao.enabled = false;
        if (level === 2) { cloudScale = Math.max(0.28, cloudScale * 0.72); pr = Math.max(0.9, pr * 0.8); }
        if (level === 3) { cloudU.uSteps.value = Math.round(cloudU.uSteps.value * 0.7); pr = Math.max(0.85, pr * 0.85); }
        if (level === 4) { cloudScale = Math.max(0.24, cloudScale * 0.85); pr = Math.max(0.75, pr * 0.88); }
      }
      if (resized) resize();
      slow = 0; vslow = 0;
    }

    // camera
    posAt(p, pos);
    lookAt(p, look);
    if (p > 1) pos.lerp(look, Math.min(1, (p - 1) / 0.06) * 0.7);
    const dist = pos.distanceTo(look);
    state.sx += (state.mx - state.sx) * (1 - Math.exp(-dt * 2));
    state.sy += (state.my - state.sy) * (1 - Math.exp(-dt * 2));
    const amp = dist * (0.03 - 0.018 * ss(0.85, 1, p));
    tmp.set(state.sx * amp, -state.sy * amp * 0.6, 0);
    const breathe = Math.min(dist * 0.004, 3);
    pos.y += Math.sin(time * 0.5) * breathe;
    pos.x += Math.sin(time * 0.31) * breathe;
    camera.position.copy(pos);
    camera.near = p < 0.5 ? 2 : p < 0.64 ? 0.5 : p < 0.86 ? 0.03 : 0.004;
    camera.far = p < 0.7 ? 60000 : 4000;
    camera.updateProjectionMatrix();
    camera.lookAt(look.x + tmp.x, look.y + tmp.y, look.z + tmp.z);
    // filmed, not computed: bank into turns like a drone outside, a faint steadicam float indoors
    {
      const dx = look.x - pos.x, dz = look.z - pos.z;
      const yaw = Math.atan2(dx, dz);
      if (state.yaw == null) state.yaw = yaw;
      let dy = yaw - state.yaw;
      if (dy > Math.PI) dy -= Math.PI * 2; else if (dy < -Math.PI) dy += Math.PI * 2;
      state.yaw = yaw;
      const indoor = ss(0.68, 0.74, p);
      const rate = dt > 0 ? dy / dt : 0;
      const rollT = Math.max(-0.075, Math.min(0.075, -rate * 0.32)) * (1 - indoor);
      state.roll = (state.roll || 0) + (rollT - (state.roll || 0)) * (1 - Math.exp(-dt * 2.2));
      const n = (f, ph) => Math.sin(time * f + ph) * 0.6 + Math.sin(time * f * 2.13 + ph * 1.7) * 0.3 + Math.sin(time * f * 4.71 + ph * 2.3) * 0.1;
      const jit = (0.0022 - 0.0014 * indoor) * (1 - 0.7 * ss(0.9, 1, p));
      camera.rotateZ(state.roll + n(0.37, 1.1) * jit * 0.6);
      camera.rotateX(n(0.53, 0.3) * jit);
      camera.rotateY(n(0.41, 2.6) * jit);
    }
    camera.updateMatrixWorld();

    // lightning (only while the visitor is still at the start)
    let flash = 0;
    if (!flashesDone) {
      strikes.forEach((s) => {
        const dt0 = state.beginAt == null ? -9 : time - state.beginAt - s.t;
        const f = pulse(dt0, 0.045) + 0.55 * pulse(dt0 - 0.09, 0.04) + 0.8 * pulse(dt0 - 0.27, 0.05);
        if (f > flash) { flash = f; cloudU.uFlashPos.value.copy(s.pos); }
        s.bolt.visible = p < 0.06 && f > 0.28;
      });
      if ((state.beginAt != null && time - state.beginAt > 3.6) || p > 0.06) { flashesDone = true; strikes.forEach((s) => { s.bolt.visible = false; }); }
    }
    if (state.forceFlash != null) { const s = strikes[state.forceFlash]; flash = 1; cloudU.uFlashPos.value.copy(s.pos); strikes.forEach((x) => { x.bolt.visible = x === s; }); }
    if (p > 0.06) flash = 0;
    cloudU.uFlash.value = flash;
    state.flash = flash;
    grade.uniforms.uFlash.value = flash;

    // stage lighting
    const inside = ss(0.705, 0.75, p);
    ATMO.uIndoor.value = inside;
    ATMO.uHaze.value = lerp(lerp(0.00004, 0.00011, ss(0.2, 0.32, p)), 0.00018, ss(0.5, 0.64, p));
    scene.environmentIntensity = lerp(2.2, 0.3, inside);
    sun.intensity = 2.2 * (1 - inside);
    renderer.toneMappingExposure = lerp(lerp(0.5, 1.08, ss(0.24, 0.4, p)), 1.6, inside) * lerp(1, 0.85, ss(0.86, 1, p));
    london.trafficU.uTime.value = time;
    ATMO.uMoveT.value = time;
    london.trafficU.uCam.value.copy(camera.position);
    if (london.avMat) london.avMat.color.setRGB(6 * (0.15 + 0.85 * (Math.sin(time * 3) > 0.6 ? 1 : 0)), 0.3, 0.15);
    // Imperial's exam hall looks out through glass at the floodlit tower, so the floodlights stay on
    ucl.ext.forEach(([l, i]) => { l.intensity = i * (W.glass ? 1 : 1 - inside); });
    tickLibrary(ucl.furn);
    if (ucl.clockHands) {
      const d = new Date(), m = d.getMinutes() + d.getSeconds() / 60, h = (d.getHours() % 12) + m / 60;
      ucl.clockHands.forEach(({ hH, mH }) => { mH.rotation.z = -(m / 60) * Math.PI * 2; hH.rotation.z = -(h / 12) * Math.PI * 2; });
    }
    // shallow focus for the close-ups on the desk
    bokeh.enabled = p > 0.85;
    if (bokeh.enabled) {
      bokeh.uniforms.focus.value = dist;
      bokeh.uniforms.aperture.value = lerp(0.0015, 0.012, ss(0.86, 0.93, p)) * (1 - 0.6 * ss(0.95, 1.0, p));
    }
    grade.uniforms.uTime.value = time;
    grade.uniforms.uVig.value = lerp(0.42, 0.6, inside);
    ucl.int.forEach(([l, i]) => { l.intensity = i * ss(0.62, 0.72, p); });
    ucl.dust.uTime.value = time;
    ucl.dust.uOpacity.value = ss(0.72, 0.78, p) * (ucl.dustK ?? 1);
    ucl.shaftMat.opacity = 0.11 * ss(0.7, 0.78, p);

    // sun shadow frustum follows the stage
    const zone = p < 0.42 ? 0 : p < 0.6 ? 1 : 2;
    if (zone !== shadowZone) {
      shadowZone = zone;
      const half = W.shadow[zone][0];
      const cen = new THREE.Vector3(...W.shadow[zone][1]);
      const cam = sun.shadow.camera;
      cam.left = -half; cam.right = half; cam.top = half; cam.bottom = -half;
      cam.updateProjectionMatrix();
      sun.target.position.copy(cen);
      sun.position.copy(cen).addScaledVector(SUN_DIR, 3000);
      sun.shadow.normalBias = half * 0.0011;
      renderer.shadowMap.needsUpdate = true;
      setAO(zone === 2 ? 1.2 : 3, zone === 2 ? 1 : 2);
    }
    if (zone === 2 && inside > 0.5) setAO(0.5, 0.5);

    const below = camera.position.y < CLOUD_BOTTOM - 5;
    london.group.visible = worldReady && below && (W.glass ? p < 0.97 : inside < 1);
    ucl.group.visible = worldReady && below;
    // the furnished interior (hundreds of small draw calls) only once the camera is within 300 m of it
    if (ucl.lib) {
      ucl.lib.getWorldPosition(libPos);
      const dl = camera.position.distanceTo(libPos);
      ucl.lib.visible = dl < 300;
      // and its furniture only within NEAR_R
      const near = dl < NEAR_R;
      if (near !== camera.layers.isEnabled(NEAR_LAYER)) {
        if (near) camera.layers.enable(NEAR_LAYER); else camera.layers.disable(NEAR_LAYER);
        renderer.shadowMap.needsUpdate = true;
      }
    }
    if (below !== wasBelow) { wasBelow = below; renderer.shadowMap.needsUpdate = true; }

    if (p < (W.glass ? 0.97 : 0.76)) {
      cloudU.uTime.value = time;
      cloudU.uCam.value.copy(camera.position);
      cloudU.uInvProj.value.copy(camera.projectionMatrixInverse);
      cloudU.uCamWorld.value.copy(camera.matrixWorld);
      cloudU.uBelow.value = below ? 1 : 0;
      renderer.setRenderTarget(cloudRT);
      renderer.render(cloudScene, quadCam);
      renderer.setRenderTarget(null);
      if (scene.background !== cloudRT.texture) scene.background = cloudRT.texture;
    } else if (scene.background !== interiorBg) scene.background = interiorBg;

    composer.render(dt);
    if (onFrame) onFrame(p, state.target, time);
    frameMs += (performance.now() - f0 - frameMs) * 0.2;
    drawnAt = f0; measure = true; sliceMs = 0;
  }
  raf = requestAnimationFrame(frame);

  return {
    state,
    debug: { scene, composer, renderer, grade, get gtao() { return gtao; } },
    jump(p) { state.p = state.target = p; },
    begin() { if (state.beginAt == null) state.beginAt = state.time; startRealism(); },
    // stop drawing (the canvas keeps its last frame): leaving the intro fades over a still picture, so the fade is
    // smooth however slow the machine is
    pause() { cancelAnimationFrame(raf); raf = 0; },
    // stop building the world (another university was picked: this one is disposed after the title card's fade).
    // Its slices would otherwise go on queueing work for the GPU in those 700 ms, which the next world's first frame
    // then waits behind, and keep the main thread from the next city's data
    halt() { halted = true; },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onMove);
      scene.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          const ms = Array.isArray(o.material) ? o.material : [o.material];
          ms.forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
        }
      });
      noise.dispose();
      cloudRT.dispose();
      sky.rt.dispose();
      sky.env.dispose();
      composer.dispose();
      renderer.dispose();
      try { renderer.forceContextLoss(); } catch (e) {}
    },
  };
}
