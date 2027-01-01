// Materials for the intro's London: a facade material that draws windows (frames, sash bars, sky-reflecting
// glass, the odd lit room) onto plain boxes, plus small canvas textures. Every material gets atmo() haze.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { atmo } from './atmo';

export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

let facadeId = 0;
export function facadeMaterial(o = {}) {
  const cfg = {
    floor: 3.3, bay: 2.6, winW: 0.42, winH: 0.56, ground: 0.6, topPad: 1.4, sash: 1, lit: 0.025,
    frame: '#ece8df', roof: '#5a5c5f', roughness: 0.86, metalness: 0, glassRough: 0.06, litI: 2.4, ...o,
  };
  const m = new THREE.MeshStandardMaterial({ roughness: cfg.roughness, metalness: cfg.metalness, color: cfg.color || '#ffffff' });
  const U = {
    uFloor: { value: cfg.floor }, uBay: { value: cfg.bay }, uWinW: { value: cfg.winW }, uWinH: { value: cfg.winH },
    uGround: { value: cfg.ground }, uTopPad: { value: cfg.topPad }, uSash: { value: cfg.sash }, uLit: { value: cfg.lit },
    uFrame: { value: new THREE.Color(cfg.frame) }, uRoof: { value: new THREE.Color(cfg.roof) }, uGlassRough: { value: cfg.glassRough }, uLitI: { value: cfg.litI },
  };
  m.userData.key = 'facade' + facadeId++;
  // one program for every facade: what differs between them (bays, floors, frames) is all uniforms
  m.userData.prog = 'facade';
  m.userData.patch = (shader) => {
    Object.assign(shader.uniforms, U);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObj; varying vec3 vObjN; varying vec3 vSc; varying float vIid;\n#ifdef FAC_ATTR\nattribute vec3 facP; attribute vec3 facN; attribute vec3 facSc;\n#endif')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #if defined(FAC_ATTR)
          // boxes merged into one mesh (mergeInterior): each vertex carries its box's own position, normal and size
          vSc = facSc; vIid = 0.0;
          vObj = facP * vSc;
          vObjN = facN;
        #else
        #ifdef USE_INSTANCING
          vSc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          vIid = float(gl_InstanceID);
        #else
          vSc = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
          vIid = 0.0;
        #endif
          vObj = position * vSc;
          vObjN = normal;
        #endif`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vObj; varying vec3 vObjN; varying vec3 vSc; varying float vIid;
        uniform float uFloor, uBay, uWinW, uWinH, uGround, uTopPad, uSash, uLit, uGlassRough, uLitI;
        uniform vec3 uFrame, uRoof;
        float fh(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.7); }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float fWin = 0.0, fLit = 0.0;
        vec3 litC = vec3(1.0, 0.7, 0.4);
        {
          vec3 nO = normalize(vObjN);
          float mott = fh(floor(vec2(vObj.x + vObj.z, vObj.y) * 1.25) + vIid);
          diffuseColor.rgb *= 0.9 + 0.2 * mott;
          if (abs(nO.y) < 0.5) {
            bool sx = abs(nO.x) > 0.5;
            float u = sx ? vObj.z : vObj.x;
            float hw = sx ? vSc.z : vSc.x;
            float yy = vObj.y;
            float nb = max(1.0, floor(hw / uBay + 0.25));
            float bu = (u + hw * 0.5) / (hw / nb);
            float fx = fract(bu), fy = fract(yy / uFloor), fl = floor(yy / uFloor);
            float inWin = step(0.5 - uWinW*0.5, fx) * step(fx, 0.5 + uWinW*0.5) * step(0.5 - uWinH*0.5, fy) * step(fy, 0.5 + uWinH*0.5)
                        * step(uGround, yy) * step(yy, vSc.y - uTopPad);
            float gl = inWin * step(0.5 - uWinW*0.5 + 0.04, fx) * step(fx, 0.5 + uWinW*0.5 - 0.04) * step(0.5 - uWinH*0.5 + 0.035, fy) * step(fy, 0.5 + uWinH*0.5 - 0.035);
            float frameM = inWin - gl;
            gl *= 1.0 - uSash * step(abs(fy - 0.5), 0.014);
            float aa = clamp(1.0 - max(fwidth(bu), fwidth(yy / uFloor)) * 2.0, 0.0, 1.0);
            float hs = fh(vec2(floor(bu), fl) + vIid * 0.731 + (sx ? 3.0 : 7.0));
            vec3 glass = mix(vec3(0.028, 0.032, 0.038), vec3(0.11, 0.1, 0.09), step(0.78, hs));
            vec3 pc = mix(diffuseColor.rgb, uFrame, frameM);
            pc = mix(pc, glass, gl);
            float avgW = uWinW * uWinH * 0.75;
            vec3 avgc = mix(diffuseColor.rgb, vec3(0.06, 0.065, 0.07), avgW);
            diffuseColor.rgb = mix(avgc, pc, aa);
            fWin = gl * aa + avgW * 0.5 * (1.0 - aa);
            float bLit = step(0.25, fh(vec2(vIid, 3.7)));  // some buildings entirely dark
            fLit = (step(1.0 - uLit, hs) * gl * aa + (1.0 - aa) * uLit * uWinW * uWinH * 0.6) * bLit;
            litC = mix(vec3(1.0, 0.66, 0.36), vec3(0.85, 0.9, 1.0), step(0.8, fh(vec2(hs, vIid))));
            litC *= 0.6 + 0.8 * fh(vec2(fl, vIid + 1.0));
            diffuseColor.rgb *= 1.0 - 0.22 * step(vSc.y - 0.75, yy) * step(yy, vSc.y - 0.45);
            diffuseColor.rgb *= 0.82 + 0.18 * smoothstep(0.0, 2.5, yy);
          } else {
            diffuseColor.rgb = mix(diffuseColor.rgb * 0.5, uRoof, 0.65) * (0.85 + 0.3 * fh(floor(vObj.xz * 0.5) + vIid));
          }
        }`
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, uGlassRough, fWin);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += fLit * litC * uLitI;');
  };
  return atmo(m);
}

// run a build generator (one that yields between slices of work) to the end in one go, and return its result
export function runGen(g) { let r = g.next(); while (!r.done) r = g.next(); return r.value; }

export function plainMaterial(params, key) {
  const m = new THREE.MeshStandardMaterial(params);
  m.userData.key = key || 'plain';
  return atmo(m);
}

// static meshes built in a loose group (not yet added anywhere) merged into one mesh per material, in the group's
// parent frame: a landmark of tens of parts becomes a draw call or two. Falls back to the group as it was.
export function mergeStatic(src) {
  src.updateMatrixWorld(true);
  const by = new Map();
  src.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || Array.isArray(o.material)) return;
    if (!by.has(o.material)) by.set(o.material, { geos: [], cast: false, recv: false });
    const e = by.get(o.material);
    const g = o.geometry.index ? o.geometry.clone() : o.geometry.clone().setIndex([...Array(o.geometry.attributes.position.count).keys()]);
    g.applyMatrix4(o.matrixWorld);
    e.geos.push(g);
    e.cast = e.cast || o.castShadow; e.recv = e.recv || o.receiveShadow;
  });
  const out = new THREE.Group();
  for (const [mat, e] of by) {
    const keys = Object.keys(e.geos[0].attributes).filter((k) => e.geos.every((g) => g.attributes[k]));
    e.geos.forEach((g) => { Object.keys(g.attributes).forEach((k) => { if (!keys.includes(k)) g.deleteAttribute(k); }); g.morphAttributes = {}; });
    const mg = mergeGeometries(e.geos);
    e.geos.forEach((g) => g.dispose());
    if (!mg) { src.matrixAutoUpdate = true; return src; }
    const m = new THREE.Mesh(mg, mat);
    m.castShadow = e.cast; m.receiveShadow = e.recv;
    out.add(m);
  }
  return out;
}

// a furnished interior's static parts (panels, mouldings, shelves, desks, frames, lamp shades, gilt...) merged in place
// into one mesh per material (and layer): hundreds of small draw calls become tens. Run again once the upgrade has
// given the parts it picked out their own materials (engine.js), it merges those too. Left alone: instanced meshes, anything with
// children, hidden or transparent parts, shader materials, and every object in `skip` with all below it (the parts
// that move, or that are swapped out once the photo-scanned furniture loads), and materials in `skipKeys` (parts the
// upgrade later tells apart by their own geometry; a RegExp skips every key it matches). Facade boxes merge too, each vertex
// carrying its box's size (facadeMaterial's FAC_ATTR). Materials keep their keys, so the
// surfaces swapped in by key later still find them; uvs are kept, as merged groups share one attribute layout.
// opts.only(o): merge only the meshes it passes; opts.single: a facade box alone in its material is converted too (so
// no plain facade program is left beside the merged one); opts.inst: small instanced parts of unpatched materials (a
// campus's columns, balusters, railings: no instance colours, at most 40k vertices) are baked into the merge too, an
// instance at a time, so a material's instanced and plain parts are one draw (the stone's ashlar is world-space)
export function mergeInterior(root, skip = [], skipKeys = [], opts = {}) {
  if (!root) return 0;
  const no = new Set();
  skip.forEach((o) => { if (o && o.isObject3D) o.traverse((c) => no.add(c)); });
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const by = new Map();
  const base = THREE.Object3D.prototype.onBeforeRender;
  // facade boxes draw their windows from the box's own size (its model matrix): merged, each vertex carries it instead
  const isFac = (m) => m.userData && m.userData.prog === 'facade' && m.isMeshStandardMaterial;
  const bake = (o) => opts.inst && o.isInstancedMesh && !o.instanceColor && !o.isBatchedMesh && o.material && !Array.isArray(o.material) && !o.material.userData.patch &&
    !isFac(o.material) && o.geometry.attributes.position && o.count > 0 && o.count * o.geometry.attributes.position.count <= 40000;
  root.traverse((o) => {
    if (!o.isMesh || (o.isInstancedMesh && !bake(o)) || o.isSkinnedMesh || no.has(o) || o.children.length || Array.isArray(o.material)) return;
    if (opts.only && !opts.only(o)) return;
    const m = o.material;
    if (!m || m.transparent || m.isShaderMaterial || o.renderOrder || o.onBeforeRender !== base || o.morphTargetInfluences) return;
    if (m.userData && skipKeys.some((k) => (k instanceof RegExp ? k.test(m.userData.key || '') : k === m.userData.key))) return;
    for (let p = o; p && p !== root; p = p.parent) if (!p.visible) return;
    const g = o.geometry;
    // (a box's or cylinder's face groups only matter to an array of materials, which is left alone above)
    if (!g || !g.attributes.position || Object.keys(g.morphAttributes).length) return;
    if (Object.values(g.attributes).some((a) => a.isInterleavedBufferAttribute)) return;
    const sig = Object.keys(g.attributes).sort().map((k) => { const a = g.attributes[k]; return k + a.itemSize + (o.isInstancedMesh ? 'Float32Arrayfalse' : a.array.constructor.name + a.normalized); }).join(',');
    const key = [m.uuid, sig, o.castShadow, o.receiveShadow, o.frustumCulled, o.layers.mask].join('|');
    if (!by.has(key)) by.set(key, { m, list: [] });
    by.get(key).list.push(o);
  });
  let saved = 0;
  const mw = new THREE.Matrix4();
  for (const { m, list } of by.values()) {
    const fac = isFac(m);
    if (list.length < (fac && opts.single ? 1 : 2)) continue;
    if (fac && list.some((o) => !o.geometry.attributes.normal)) continue;
    const sc = new THREE.Vector3();
    const im4 = new THREE.Matrix4();
    const geos = list.flatMap((o) => {
      if (o.isInstancedMesh) {
        // every instance written straight into one geometry (positions and normals transformed, the rest copied)
        const src = o.geometry, n = src.attributes.position.count, N = o.count;
        const six = src.index ? src.index.array : Array.from({ length: n }, (_, i) => i);
        const g = new THREE.BufferGeometry();
        const outA = {};
        Object.entries(src.attributes).forEach(([k, a]) => { outA[k] = new Float32Array(N * n * a.itemSize); });
        const ix = new Uint32Array(N * six.length);
        const v = new THREE.Vector3(), nm = new THREE.Matrix3();
        for (let i = 0; i < N; i++) {
          o.getMatrixAt(i, im4);
          mw.multiplyMatrices(inv, o.matrixWorld).multiply(im4);
          nm.getNormalMatrix(mw);
          const flip = mw.determinant() < 0;
          Object.entries(src.attributes).forEach(([k, a]) => {
            const o3 = outA[k], s = a.itemSize, base = i * n * s;
            for (let j = 0; j < n; j++) {
              if (k === 'position' || k === 'normal') {
                v.fromBufferAttribute(a, j);
                if (k === 'position') v.applyMatrix4(mw); else v.applyMatrix3(nm).normalize();
                o3[base + j * 3] = v.x; o3[base + j * 3 + 1] = v.y; o3[base + j * 3 + 2] = v.z;
              } else for (let c = 0; c < s; c++) o3[base + j * s + c] = a.getComponent(j, c);
            }
          });
          const ib = i * six.length, vb = i * n;
          for (let j = 0; j < six.length; j += 3) {
            ix[ib + j] = six[j] + vb; ix[ib + j + 1] = six[flip ? j + 2 : j + 1] + vb; ix[ib + j + 2] = six[flip ? j + 1 : j + 2] + vb;
          }
        }
        Object.entries(src.attributes).forEach(([k, a]) => g.setAttribute(k, new THREE.BufferAttribute(outA[k], a.itemSize)));
        g.setIndex(new THREE.BufferAttribute(ix, 1));
        return [g];
      }
      const g = o.geometry.index ? o.geometry.clone() : o.geometry.clone().setIndex([...Array(o.geometry.attributes.position.count).keys()]);
      g.clearGroups();
      if (fac) {
        const n = g.attributes.position.count;
        sc.setFromMatrixScale(o.matrixWorld);
        const s3 = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) s3.set([sc.x, sc.y, sc.z], i * 3);
        g.setAttribute('facP', g.attributes.position.clone());
        g.setAttribute('facN', g.attributes.normal.clone());
        g.setAttribute('facSc', new THREE.BufferAttribute(s3, 3));
      }
      mw.multiplyMatrices(inv, o.matrixWorld);
      g.applyMatrix4(mw);
      // a mirrored part keeps its faces the right way round
      if (mw.determinant() < 0) { const ix = g.index.array.slice(); for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } g.setIndex(Array.from(ix)); }
      return g;
    });
    let mg = null;
    try { mg = mergeGeometries(geos); } catch { mg = null; }
    geos.forEach((g) => g.dispose());
    if (!mg) continue;
    let mm = m;
    if (fac) {
      // the same facade with the per-vertex sizes switched on: its own copy, haze-patched and keyed like the original
      // (stoneExterior later finds it by the same key), sharing its uniforms
      mm = m.clone();
      mm.userData = { ...m.userData };
      atmo(mm);
      mm.defines = { ...(mm.defines || {}), FAC_ATTR: '' };
    }
    const mesh = new THREE.Mesh(mg, mm);
    mesh.castShadow = list[0].castShadow; mesh.receiveShadow = list[0].receiveShadow; mesh.frustumCulled = list[0].frustumCulled;
    mesh.layers.mask = list[0].layers.mask;
    root.add(mesh);
    list.forEach((o) => o.parent.remove(o));
    saved += list.length - 1;
  }
  return saved;
}

// an aviation light on a tower top: a red glow a few pixels across at most (the nearest tall tops are a kilometre off), so
// an octahedron, 8 triangles, not a sphere's 80, sized to cover the same area (hundreds of them at every university)
export function avGeometry() { return new THREE.OctahedronGeometry(1.25); }

export function canvasTex(w, h, draw, opts = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = opts.linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.anisotropy = opts.aniso || 8;
  if (opts.repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(opts.repeat[0], opts.repeat[1]);
  }
  return t;
}

// a unit box with its base at y = 0 (so per-instance scale gives width, height, depth)
export function baseBox() {
  const g = new THREE.BoxGeometry(1, 1, 1);
  g.translate(0, 0.5, 0);
  return g;
}

// the same box without its bottom face, for boxes that stand on the ground or on a roof (outer blocks, trunks,
// chimneys and plant): 10 triangles, not 12
export function groundBox() {
  const g = baseBox();
  const idx = Array.from(g.index.array);
  const bottom = g.groups[3]; // BoxGeometry's faces: +x, -x, +y, -y, +z, -z
  idx.splice(bottom.start, bottom.count);
  g.setIndex(idx);
  g.clearGroups();
  return g;
}

// pitched roof: ridge along local x, base 1 x 1 at y = 0, height 1
export function roofGeometry() {
  const v = [];
  const P = (x, y, z) => v.push(x, y, z);
  // slopes
  P(-0.5, 0, 0.5); P(0.5, 0, 0.5); P(0.5, 1, 0);
  P(-0.5, 0, 0.5); P(0.5, 1, 0); P(-0.5, 1, 0);
  P(0.5, 0, -0.5); P(-0.5, 0, -0.5); P(-0.5, 1, 0);
  P(0.5, 0, -0.5); P(-0.5, 1, 0); P(0.5, 1, 0);
  // gables
  P(-0.5, 0, -0.5); P(-0.5, 0, 0.5); P(-0.5, 1, 0);
  P(0.5, 0, 0.5); P(0.5, 0, -0.5); P(0.5, 1, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
}

// foliage: mottled light/dark clumps from 3D noise, so canopies read as leaves rather than smooth shapes
export function leafMaterial(key, color) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95, color: color || '#ffffff' });
  m.userData.key = key;
  m.userData.prog = 'leaf';
  m.userData.patch = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        float lh3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float ln3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f);
          return mix(mix(mix(lh3(i), lh3(i+vec3(1,0,0)), f.x), mix(lh3(i+vec3(0,1,0)), lh3(i+vec3(1,1,0)), f.x), f.y),
                     mix(mix(lh3(i+vec3(0,0,1)), lh3(i+vec3(1,0,1)), f.x), mix(lh3(i+vec3(0,1,1)), lh3(i+vec3(1,1,1)), f.x), f.y), f.z); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float lf = ln3(vAtmoW * 1.1) * 0.55 + ln3(vAtmoW * 3.3) * 0.45;
        diffuseColor.rgb *= 0.45 + 0.95 * lf;`);
  };
  return atmo(m);
}

export function treeGeometry(seed, detail = 2) {
  // welded so the lumpy canopy shades smoothly (no low-poly facets)
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g, 1e-4);
  const p = g.attributes.position;
  const r = rng(seed);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const s = 0.86 + r() * 0.2 + 0.08 * Math.sin(x * 5.1 + z * 3.7) * Math.cos(y * 4.3);
    p.setXYZ(i, x * s, y * s * 0.86, z * s);
  }
  g.computeVertexNormals();
  return g;
}

// A far tree's whole canopy as one blob (from 1300 m, where a crown is about 8 pixels across): a lumpy octahedron
// stood on a face, so its outline is a hexagon seen from above and near enough one from the side, 8 triangles where the
// base icosahedron was 20. Welded, so it shades round as the lobes do
export function blobGeometry(seed) {
  let g = new THREE.OctahedronGeometry(1, 0);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 1, 1).normalize(), new THREE.Vector3(0, 1, 0)));
  g = mergeVertices(g, 1e-4);
  const p = g.attributes.position;
  const r = rng(seed);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // (grown to the icosahedron's outline: its faces lie well inside its sphere, and on a face it is flatter, so
    // 1.25 across and 1.69 up give the same width and height from the side and the same area from above)
    const s = 0.92 + r() * 0.12;
    p.setXYZ(i, x * s * 1.25, y * s * 1.69 * 0.86, z * s * 1.25);
  }
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

// A canopy lobe at three levels of detail on one set of vertices (one upload, and a farther level is the same lumpy
// shape, not a new one): near, treeGeometry(seed, 1) (80 triangles); mid, each of the base icosahedron's 20 faces
// halved along one edge, the halved edges a perfect matching of the faces, so every edge is split on both its faces or
// neither (40 triangles, no cracks); far, the base icosahedron's 20 faces. mid and far carry userData.sharesWith = near.
export function treeLevels(seed) {
  const near = treeGeometry(seed, 1);
  // the base icosahedron's corners and edge midpoints among the welded vertices: on the unit sphere before the lumps,
  // so rebuild the welded detail-1 sphere the same way (mergeVertices keeps the same order)
  const u = new THREE.IcosahedronGeometry(1, 1);
  u.deleteAttribute('normal');
  u.deleteAttribute('uv');
  const up = mergeVertices(u, 1e-4).attributes.position, v = new THREE.Vector3(), w = new THREE.Vector3();
  const find = (x, y, z) => { let bi = -1, bd = 1e-3; for (let i = 0; i < up.count; i++) { const d = Math.hypot(up.getX(i) - x, up.getY(i) - y, up.getZ(i) - z); if (d < bd) { bd = d; bi = i; } } return bi; };
  const bp = new THREE.IcosahedronGeometry(1, 0).attributes.position, faces = [];
  for (let f = 0; f < bp.count / 3; f++) faces.push([0, 1, 2].map((j) => find(bp.getX(f * 3 + j), bp.getY(f * 3 + j), bp.getZ(f * 3 + j))));
  if (up.count !== near.attributes.position.count || faces.some((f) => f.includes(-1))) return { near, mid: near, far: treeGeometry(seed, 0) };
  const ek = (a, b) => (a < b ? a + ',' + b : b + ',' + a);
  const midOf = (a, b) => { v.fromBufferAttribute(up, a); w.fromBufferAttribute(up, b); v.add(w).normalize(); return find(v.x, v.y, v.z); };
  // each face's neighbours across its edges, and a perfect matching of the faces (backtracking; the dual is a dodecahedron)
  const byEdge = new Map();
  faces.forEach((f, i) => [[0, 1], [1, 2], [2, 0]].forEach(([a, b]) => { const k = ek(f[a], f[b]); if (!byEdge.has(k)) byEdge.set(k, []); byEdge.get(k).push(i); }));
  const mate = new Array(faces.length).fill(-1), split = new Array(faces.length).fill(null);
  const solve = () => {
    const i = mate.indexOf(-1);
    if (i < 0) return true;
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
      const k = ek(faces[i][a], faces[i][b]), j = byEdge.get(k).find((x) => x !== i);
      if (j == null || mate[j] !== -1) continue;
      mate[i] = j; mate[j] = i; split[i] = split[j] = k;
      if (solve()) return true;
      mate[i] = mate[j] = -1; split[i] = split[j] = null;
    }
    return false;
  };
  const farI = [], midI = [];
  const ok = solve();
  faces.forEach((f, i) => {
    farI.push(f[0], f[1], f[2]);
    for (let e = 0; ok && e < 3; e++) {
      const a = f[e], b = f[(e + 1) % 3], c = f[(e + 2) % 3];
      if (ek(a, b) !== split[i]) continue;
      const m = midOf(a, b);
      if (m >= 0) midI.push(a, m, c, m, b, c);
    }
  });
  const lvl = (idx) => {
    const h = new THREE.BufferGeometry();
    h.setAttribute('position', near.attributes.position);
    h.setAttribute('normal', near.attributes.normal);
    h.setIndex(idx);
    h.computeBoundingSphere();
    h.userData.sharesWith = near;
    return h;
  };
  return { near, mid: midI.length === faces.length * 6 ? lvl(midI) : near, far: lvl(farI) };
}
