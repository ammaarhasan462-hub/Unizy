// Unizy Anatomy: the 3D viewer. One WebGL canvas, one mesh per structure, drawn only when something changes
// (or while the camera is moving), so it stays light on slow laptops.
import * as THREE from './three.module.min.js';
import { OrbitControls } from './OrbitControls.js';
import { RoomEnvironment } from './RoomEnvironment.js';

const HL = new THREE.Color('#ff8412');      // the structure being asked about
const HL_EDGE = new THREE.Color('#ffc15a');
const OK = new THREE.Color('#2fd17a');
const BAD = new THREE.Color('#ff4b4b');
const GLASS_RIM = new THREE.Color('#bcd4ff');
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const cache = new Map();

export async function loadSetData(meta, base, onProgress) {
  const key = meta.id;
  if (cache.has(key)) return cache.get(key);
  const res = await fetch(base + meta.file + '?v=' + (meta.gz || 1));
  if (!res.ok) throw new Error('Couldn’t load the 3D model. Check your connection and try again.');
  let payload;
  if (res.body && onProgress) {
    const reader = res.body.getReader(); const chunks = []; let got = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; onProgress(Math.min(0.98, got / (meta.gz || got))); }
    payload = new Uint8Array(got); let o = 0; for (const c of chunks) { payload.set(c, o); o += c.length; }
  } else payload = new Uint8Array(await res.arrayBuffer());
  let buf = payload.buffer;
  if (payload[0] === 0x1f && payload[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw new Error('Your browser is too old for the 3D models. Update it and try again.');
    buf = await new Response(new Blob([payload]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  if (buf.byteLength !== meta.bytes) throw new Error('The 3D model didn’t download fully. Try again.');
  onProgress && onProgress(1);
  cache.set(key, buf);
  return buf;
}

function addRim(mat) {
  mat.userData.rim = { value: 0 }; mat.userData.rimA = { value: 0 }; mat.userData.rimColor = { value: new THREE.Color(1, 1, 1) };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = mat.userData.rim; sh.uniforms.uRimA = mat.userData.rimA; sh.uniforms.uRimColor = mat.userData.rimColor;
    sh.fragmentShader = 'uniform float uRim;\nuniform float uRimA;\nuniform vec3 uRimColor;\n' + sh.fragmentShader.replace('#include <dithering_fragment>',
      'float rimF = pow(1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), 2.4);\n' +
      'gl_FragColor.rgb += uRimColor * uRim * rimF;\n' +
      'gl_FragColor.a = clamp(gl_FragColor.a + uRimA * rimF, 0.0, 1.0);\n#include <dithering_fragment>');
  };
  mat.customProgramCacheKey = () => 'unizy-rim';
  return mat;
}

export class Viewer {
  constructor(host, opts = {}) {
    this.host = host; this.opts = opts;
    const lowEnd = (navigator.hardwareConcurrency || 4) <= 4 || /Android|iPhone|iPad/i.test(navigator.userAgent);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!opts.capture });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, opts.capture ? 2 : lowEnd ? 1.5 : 1.75));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setClearColor(0x000000, 0);
    this.canvas = this.renderer.domElement; this.canvas.className = 'an-canvas';
    host.appendChild(this.canvas);
    this.scene = new THREE.Scene();
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; pm.dispose();
    this.scene.environmentIntensity = 0.55;
    this.scene.add(new THREE.HemisphereLight(0xe4ecff, 0x2b1d16, 0.55));
    const key = new THREE.DirectionalLight(0xfff1e0, 1.7); key.position.set(-1.2, 1.6, 1.4); this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xbcd2ff, 1.1); rim.position.set(1.4, 0.8, -1.6); this.scene.add(rim);
    const fill = new THREE.DirectionalLight(0xffffff, 0.35); fill.position.set(1.5, -0.6, 1.0); this.scene.add(fill);
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.001, 50);
    this.group = new THREE.Group(); this.scene.add(this.group);
    this.meshes = []; this.byTarget = [];
    this.state = { target: -1, glass: 0.5, only: false, flash: null, done: null, hover: -1, solidAll: true };
    this.labels = [];
    this.raf = 0; this.auto = false; this.tween = null; this.pulseT = 0; this.inset = [0, 0]; this.visible = true; this._last = 0;
    if (!opts.capture) {
      this.controls = new OrbitControls(this.camera, this.canvas);
      this.controls.enableDamping = true; this.controls.dampingFactor = 0.09; this.controls.rotateSpeed = 0.75;
      this.controls.zoomSpeed = 0.9; this.controls.enablePan = !!opts.pan; this.controls.screenSpacePanning = true;
      this.controls.addEventListener('start', () => { this.tween = null; this.userMoved = true; if (this.onUserMove) this.onUserMove(); });
      this.controls.addEventListener('change', () => this.request());
      this._down = null;
      this.canvas.addEventListener('pointerdown', (e) => { this._down = [e.clientX, e.clientY, performance.now()]; });
      this.canvas.addEventListener('pointerup', (e) => {
        const d = this._down; this._down = null;
        if (!d || Math.hypot(e.clientX - d[0], e.clientY - d[1]) > 7 || performance.now() - d[2] > 600) return;
        if (this.onPick) this.onPick(this.pick(e.clientX, e.clientY), e);
      });
    }
    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (this.onLost) this.onLost(); });
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(host);
    // nothing is drawn while the 3D view is scrolled out of sight or the tab is hidden
    this.io = new IntersectionObserver((en) => { this.visible = en[0].isIntersecting; if (this.visible) this.request(); }); this.io.observe(host);
    this._vis = () => this.request(); document.addEventListener('visibilitychange', this._vis);
    this.resize();
  }

  load(meta, buf) {
    this.clear();
    this.meta = meta;
    const half = meta.half; let off = 0;
    const pad = () => { off = (off + 3) & ~3; };
    this.byTarget = meta.targets.map(() => null);
    for (const m of meta.meshes) {
      const pos = new Int16Array(buf, off, m.v * 3); off += m.v * 6; pad();
      const nrm = new Int8Array(buf, off, m.v * 3); off += m.v * 3; pad();
      const idx = m.u32 ? new Uint32Array(buf, off, m.i) : new Uint16Array(buf, off, m.i); off += m.i * (m.u32 ? 4 : 2); pad();
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3, true));
      g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3, true));
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.75);
      g.boundingBox = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
      const bone = /^#e[0-9a-f]d/i.test(m.c) || m.c.toLowerCase() === '#f4efe2';
      const mat = addRim(new THREE.MeshStandardMaterial({ color: new THREE.Color(m.c), roughness: bone ? 0.62 : 0.46, metalness: 0, envMapIntensity: 0.8, side: THREE.FrontSide }));
      mat.userData.base = new THREE.Color(m.c);
      const mesh = new THREE.Mesh(g, mat); mesh.scale.set(half[0], half[1], half[2]);
      mesh.userData.t = m.t; mesh.userData.ctx = m.t < 0;
      this.group.add(mesh); this.meshes.push(mesh);
      if (m.t >= 0) this.byTarget[m.t] = mesh;
    }
    this.radius = meta.radius; this.focusC = meta.fc; this.focusR = meta.fr;
    this.camera.near = this.radius * 0.02; this.camera.far = this.radius * 30; this.camera.updateProjectionMatrix();
    if (this.controls) { this.controls.minDistance = this.radius * 0.35; this.controls.maxDistance = this.radius * 6; this.controls.target.set(0, 0, 0); }
    this.home(false);
    this.apply();
  }

  clear() {
    for (const m of this.meshes) { m.geometry.dispose(); m.material.dispose(); this.group.remove(m); }
    this.meshes = []; this.byTarget = []; this.meta = null;
  }

  fitDist(r) {
    const vf = THREE.MathUtils.degToRad(this.camera.fov) / 2;
    const hf = Math.atan(Math.tan(vf) * this.camera.aspect);
    return r / Math.sin(Math.min(vf, hf)) * 1.04;
  }

  // distance at which a box (centre c, half-size h) fills the view when seen from direction dir
  fitBox(c, h, dir, margin = 1.1) {
    const f = new THREE.Vector3().fromArray(dir).normalize();
    let right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), f);
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0); right.normalize();
    const up = new THREE.Vector3().crossVectors(f, right).normalize();
    const H = this.host.clientHeight || 1, vis = Math.max(0.3, (H - this.inset[0] - this.inset[1]) / H);
    const t0 = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2), tv = t0 * vis, th = t0 * this.camera.aspect;
    let d = 0; const p = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      p.set(i & 1 ? h[0] : -h[0], i & 2 ? h[1] : -h[1], i & 4 ? h[2] : -h[2]);
      const x = Math.abs(p.dot(right)), y = Math.abs(p.dot(up)), z = p.dot(f);
      d = Math.max(d, z + x / th, z + y / tv);
    }
    return d * margin;
  }

  // camera: direction (unit, from the look-at point), distance and look-at point
  place(dir, dist, look, animate = true, ms = 750) {
    dir = new THREE.Vector3().fromArray(dir).normalize();
    look = new THREE.Vector3().fromArray(look || [0, 0, 0]);
    const ctl = this.controls ? this.controls.target : new THREE.Vector3();
    if (!animate) {
      ctl.copy(look); this.camera.position.copy(look).addScaledVector(dir, dist); this.camera.lookAt(look);
      this.request(); return;
    }
    const fromDir = this.camera.position.clone().sub(ctl); const fromDist = fromDir.length(); fromDir.normalize();
    const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion().setFromUnitVectors(fromDir, dir);
    this.tween = { t0: performance.now(), ms, fromDir, fromDist, toDist: dist, fromLook: ctl.clone(), toLook: look, q0, q1 };
    this.request();
  }
  stepTween(now) {
    const tw = this.tween; let k = Math.min(1, (now - tw.t0) / tw.ms); const e = ease(k);
    const q = tw.q0.clone().slerp(tw.q1, e);
    const dir = tw.fromDir.clone().applyQuaternion(q);
    const look = tw.fromLook.clone().lerp(tw.toLook, e);
    const dist = tw.fromDist + (tw.toDist - tw.fromDist) * e;
    if (this.controls) this.controls.target.copy(look);
    this.camera.position.copy(look).addScaledVector(dir, dist); this.camera.lookAt(look);
    if (k >= 1) { this.tween = null; return false; }
    return true;
  }

  home(animate = true) {
    const m = this.meta;
    this.place(m.view, this.fitBox(m.fc, m.fh, m.view, 1.08), m.fc, animate);
  }

  view(which) {
    const d = { front: [0, 0.06, 1], back: [0, 0.06, -1], left: [1, 0.05, 0.02], right: [-1, 0.05, 0.02], top: [0.001, 1, 0.02], below: [0.001, -1, 0.02] }[which];
    const ctl = this.controls ? this.controls.target : new THREE.Vector3();
    this.place(d, this.camera.position.distanceTo(ctl), ctl.toArray(), true, 650);
  }
  zoom(f) {
    const ctl = this.controls.target; const dir = this.camera.position.clone().sub(ctl);
    const dist = THREE.MathUtils.clamp(dir.length() * f, this.controls.minDistance, this.controls.maxDistance);
    this.place(dir.normalize().toArray(), dist, ctl.toArray(), true, 300);
  }

  // fly to a structure. side = true looks from the opposite side (round 3: "the view turns to the other side")
  focus(ti, { animate = true, side = false } = {}) {
    const t = this.meta.targets[ti]; if (!t) return;
    let v = t.view.slice();
    if (side) { v = [-v[0], v[1], -v[2]]; }
    const m = this.meta;
    const dSet = this.fitBox(m.fc, m.fh, v, 1.02);
    const mn = m.fr * 0.14, th = t.h.map((x) => Math.max(x * 1.6, mn));
    const dT = this.fitBox(t.bc, th, v, 1.0);
    const dist = Math.max(dT, Math.min(dSet, dSet + (dT - dSet) * 0.4));
    const look = m.fc.map((x, i) => x + (t.bc[i] - x) * 0.6);
    this.place(v, dist, look, animate);
  }

  setAuto(on) { this.auto = on; this.request(); }

  // what's highlighted and how see-through the rest is
  set(patch) { Object.assign(this.state, patch); this.apply(); }
  apply() {
    const st = this.state; const tgt = st.target;
    for (const m of this.meshes) {
      const mat = m.material; const t = m.userData.t;
      const isT = tgt >= 0 && t === tgt;
      const flash = st.flash && st.flash.t === t ? st.flash : null;
      const done = st.done && t >= 0 && st.done.has(t);
      let opacity = 1;
      if (tgt >= 0 && !isT && !flash) opacity = m.userData.ctx ? Math.min(st.glass, 0.9) * 0.75 : st.glass;
      else if (tgt < 0 && st.glassIdle) opacity = m.userData.ctx ? st.glassIdle * 0.75 : st.glassIdle;
      if (st.only && tgt >= 0 && !isT) opacity = m.userData.ctx ? 0.06 : 0.05;
      m.visible = opacity > 0.02;
      const transparent = opacity < 0.999;
      if (mat.transparent !== transparent) { mat.transparent = transparent; mat.needsUpdate = true; }
      mat.opacity = opacity; mat.depthWrite = !transparent;
      m.renderOrder = transparent ? 2 : 0;
      mat.color.copy(mat.userData.base);
      mat.emissive.setRGB(0, 0, 0); mat.emissiveIntensity = 1;
      mat.userData.rim.value = transparent ? 0.22 : 0; mat.userData.rimA.value = transparent ? 0.35 : 0;
      mat.userData.rimColor.value.copy(GLASS_RIM);
      if (done && !isT && st.tintDone) { mat.color.lerp(new THREE.Color('#8fd6b0'), 0.18); }
      if (isT) {
        mat.color.copy(HL);
        mat.emissive.copy(HL); mat.emissiveIntensity = 0.16 + 0.45 * this.pulse();
        mat.userData.rim.value = 0.9; mat.userData.rimColor.value.copy(HL_EDGE); mat.userData.rimA.value = 0;
      }
      if (st.hover === t && t >= 0 && !isT) { mat.emissive.copy(HL).multiplyScalar(0.18); }
      if (flash) {
        const c = flash.ok ? OK : BAD;
        mat.color.copy(mat.userData.base).lerp(c, 0.7); mat.emissive.copy(c); mat.emissiveIntensity = 0.45;
        mat.userData.rim.value = 0.9; mat.userData.rimColor.value.copy(c); mat.userData.rimA.value = 0;
        if (mat.transparent) { mat.transparent = false; mat.opacity = 1; mat.depthWrite = true; mat.needsUpdate = true; m.renderOrder = 0; }
        m.visible = true;
      }
    }
    this.request();
  }
  pulse() { // a short glow when a new structure lights up, then steady
    const k = (performance.now() - this.pulseT) / 650;
    return k >= 1 ? 0.3 : Math.sin(Math.min(1, k) * Math.PI) * 0.9 + 0.3 * k;
  }
  light(ti, opts) { this.pulseT = performance.now(); this.set({ target: ti, flash: null }); this._pulsing = true; if (opts && opts.fly !== false) this.focus(ti, opts); }

  pick(cx, cy) {
    const r = this.canvas.getBoundingClientRect();
    const p = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(p, this.camera);
    const cand = this.meshes.filter((m) => m.visible && m.userData.t >= 0 && m.material.opacity > 0.1);
    const hits = ray.intersectObjects(cand, false);
    this.lastHits = [...new Set(hits.map((h) => h.object.userData.t))];
    return hits.length ? hits[0].object.userData.t : -1;
  }

  // screen position of a structure's label anchor
  project(ti) {
    const t = this.meta.targets[ti]; const v = new THREE.Vector3().fromArray(t.a).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: (v.x + 1) / 2 * r.width, y: (1 - v.y) / 2 * r.height, z: v.z };
  }

  resize() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h, false); this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    this.camera.aspect = w / h;
    const [t, b] = this.inset;
    if (t || b) this.camera.setViewOffset(w, h, 0, (b - t) / 2, w, h); else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix(); this.request();
  }
  // parts of the canvas covered by the page (top bar, answer panel): the model is centred in what's left
  setInset(top, bottom) {
    if (Math.abs(top - this.inset[0]) < 10 && Math.abs(bottom - this.inset[1]) < 10) return;
    this.inset = [top, bottom]; this.resize();
  }
  request() { if (!this.raf && !this.disposed) this.raf = requestAnimationFrame((t) => this.frame(t)); }
  frame(now) {
    this.raf = 0;
    if (document.hidden || !this.visible) return;
    let again = false;
    if (this.tween) again = this.stepTween(performance.now()) || again;
    if (this.controls && this.controls.update()) again = true;
    // the slow turntable only needs ~30 frames a second
    if (!again && this.auto && !this._pulsing && now - this._last < 31) { this.request(); return; }
    this._last = now;
    if (this.auto && !this.tween) {
      const ctl = this.controls ? this.controls.target : new THREE.Vector3();
      const off = this.camera.position.clone().sub(ctl); off.applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.0035);
      this.camera.position.copy(ctl).add(off); this.camera.lookAt(ctl); again = true;
    }
    if (this._pulsing) { this.apply(); if (performance.now() - this.pulseT > 700) this._pulsing = false; else again = true; }
    this.renderer.render(this.scene, this.camera);
    if (this.onFrame) this.onFrame();
    if (again) this.request();
  }
  renderNow() { if (this.tween) this.stepTween(performance.now() + 1e6); this.renderer.render(this.scene, this.camera); }
  dispose() {
    this.disposed = true; cancelAnimationFrame(this.raf); this.ro.disconnect(); this.io.disconnect(); document.removeEventListener('visibilitychange', this._vis);
    this.clear(); if (this.controls) this.controls.dispose(); this.renderer.dispose(); this.canvas.remove();
  }
}
