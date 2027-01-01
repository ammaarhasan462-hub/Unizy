// The real city for the intros, built from OpenStreetMap (c) OpenStreetMap contributors (ODbL): every building
// footprint at its mapped height, the actual streets, squares, parks, water, railways and mapped street trees,
// baked by tools/city/bake_city.py into /assets/city/<site>.json. Walls carry CC0 photo-scanned brick, render,
// stone and concrete (Poly Haven) at true scale, with sash or curtain-wall windows laid out bay by bay per wall.
// If the data or the textures fail to load, the intro falls back to its hand-built city.
import * as THREE from 'three';
import { atmo } from './atmo';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { blobGeometry, canvasTex, leafMaterial, plainMaterial, rng, runGen, treeLevels, baseBox, groundBox } from './materials';
import { buildBridges } from './bridges';
import { streetScene, vehR } from './street';

// set by the engine: shadowPending() is true when the sun's shadow map is redrawn at the next render (the tiled
// instances then give their casting levels every cell in range, in view or not)
export const tileView = { shadowPending: null };

const V = 4;
export const RIVER_R = 12000; // metres: the river mask (for the cloud shader and the outer city) spans +-RIVER_R
const BASE = '/assets/city/';
const cache = {};

// facade styles, in the order bake_city.py numbers them
export const STYLES = [
  { k: 'stock', fam: 'brick', floor: 3.3, bay: 2.7, winW: 0.4, winH: 0.58, frame: '#efebe2', sash: 1, lit: 0.1, tint: ['#c2a57b', '#b39770', '#a98d68', '#c9ae86', '#9f8462'] },
  { k: 'stucco', fam: 'plaster', floor: 3.6, bay: 2.9, winW: 0.4, winH: 0.6, frame: '#f6f4ee', sash: 1, lit: 0.1, tint: ['#eeeae0', '#e8e2d4', '#f1eee6', '#e3dccb'] },
  { k: 'stone', fam: 'stone', floor: 3.9, bay: 3.0, winW: 0.44, winH: 0.58, frame: '#e4ddcf', sash: 1, lit: 0.12, tint: ['#ddd4c1', '#d3cab6', '#cbc2ae', '#e2dacb'] },
  { k: 'glass', fam: 'concrete', floor: 3.9, bay: 1.6, winW: 0.88, winH: 0.72, frame: '#40464c', sash: 0, lit: 0.22, glass: 0.03, tint: ['#9aa3a8', '#8b949a', '#b3b6b5', '#7f8b93'] },
  { k: 'redbrick', fam: 'brick', floor: 3.3, bay: 2.6, winW: 0.42, winH: 0.6, frame: '#f0ece4', sash: 1, lit: 0.1, tint: ['#9a5440', '#8c4a39', '#a35d47', '#7f4535', '#a8664d'] },
  { k: 'concrete', fam: 'concrete', floor: 3.6, bay: 2.2, winW: 0.7, winH: 0.6, frame: '#55595d', sash: 0, lit: 0.18, tint: ['#b0aea8', '#a19f99', '#bcb8ae', '#959790'] },
  { k: 'church', fam: 'stone', floor: 8.0, bay: 4.2, winW: 0.32, winH: 0.72, frame: '#b9b2a4', sash: 0, lit: 0.08, tint: ['#cfc6b2', '#c4bba8', '#b7ae9b'] },
  { k: 'shed', fam: 'concrete', floor: 9.0, bay: 9.0, winW: 0.0, winH: 0.0, frame: '#777', sash: 0, lit: 0, tint: ['#8c8a85', '#7b7a76', '#9a958c'] },
];
const FAMS = ['brick', 'plaster', 'stone', 'concrete'];
const FAR_TEX = 650; // metres: walls further off use their texture layer's average (see facade())
const FAR_WALL = 720; // metres from a tile's centre: beyond it the tile's walls draw with the far facade program, no bay windows
const FAR_ROOF = 470; // and beyond this its roofs draw without parapets, dormers, rooflights or terraces
// a run of tiles drawn at one level joins the next run at that level across tiles out of view when those carry at most
// this many index entries (about 670 triangles) at that level: the hidden ones are clipped, a draw call saved
// (2026-12-19: measured over 0 / 1500 / 6000 / 30000 entries at four universities: up to 4 draws fewer a frame,
// triangles within +0.1% at 1500; more joins cost 0.3-1.2% more triangles for a draw or two more)
const GAP_JOIN = 2000;

async function texIndex() {
  try {
    const r = await fetch(`${BASE}tex/index.json?v=${V}`);
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

function loadTex(url, srgb) {
  return new Promise((res) => {
    new THREE.TextureLoader().load(url, (t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = 8;
      res(t);
    }, undefined, () => res(null));
  });
}

// fetch the map data and the wall/roof textures together; resolves to null if the map data is unavailable
export function loadCity(site) {
  if (!cache[site]) {
    cache[site] = (async () => {
      try {
        const [data, idx] = await Promise.all([fetch(`${BASE}${site}.json?v=${V}`).then((r) => (r.ok ? r.json() : null)), texIndex()]);
        if (!data || !data.b) return null;
        const tex = {};
        if (idx) {
          await Promise.all(Object.entries(idx).map(async ([fam, e]) => {
            const [map, nrm] = await Promise.all([loadTex(BASE + 'tex/' + e.diff, true), e.nor ? loadTex(BASE + 'tex/' + e.nor, false) : null]);
            if (map) tex[fam] = { map, nrm, size: e.size || 2 };
          }));
        }
        return { data, tex };
      } catch {
        return null;
      }
    })();
  }
  return cache[site];
}

// ------------------------------------------------------------------ facade material
// the four wall families' photo textures stacked as layers of one array texture (row 0 at the bottom, as the image
// textures are drawn with flipY), so every wall in a tile shares one material and is one draw call
function layerStack(imgs, srgb) {
  const S = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const data = new Uint8Array(S * S * 4 * imgs.length);
  imgs.forEach((im, i) => {
    cx.setTransform(1, 0, 0, 1, 0, 0);
    cx.fillStyle = srgb ? '#ffffff' : '#8080ff';
    cx.fillRect(0, 0, S, S);
    if (im) { cx.setTransform(1, 0, 0, -1, 0, S); cx.drawImage(im, 0, 0, S, S); }
    data.set(cx.getImageData(0, 0, S, S).data, i * S * S * 4);
  });
  // each layer's average shading factor (what the shader multiplies the wall colour by), for the far walls' cheap path
  const avg = imgs.map((im, i) => {
    const o = i * S * S * 4, lin = (v) => (srgb ? Math.pow(v / 255, 2.2) : v / 255);
    let r = 0, g = 0, b = 0, n = 0;
    for (let k = o; k < o + S * S * 4; k += 4 * 13) {
      const R = lin(data[k]), G = lin(data[k + 1]), B = lin(data[k + 2]), l = 0.299 * R + 0.587 * G + 0.114 * B;
      r += 0.3 * R * 1.6 + 0.7 * l * 2.1; g += 0.3 * G * 1.6 + 0.7 * l * 2.1; b += 0.3 * B * 1.6 + 0.7 * l * 2.1; n++;
    }
    return new THREE.Vector3(r / n, g / n, b / n);
  });
  const t = new THREE.DataArrayTexture(data, S, S, imgs.length);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  t.userData.avg = avg;
  return t;
}

const px1 = (rgba) => { const t = new THREE.DataTexture(new Uint8Array(rgba), 1, 1); t.needsUpdate = true; return t; };

// the far facade's shader: see facade(). It keeps the near program's own averages, so a tile changing program as the
// camera moves does not show: the window grid, the lit rooms' mean glow, the shopfronts' fascia-and-glass average
function farPatch(U, N) {
  return (shader) => {
    Object.assign(shader.uniforms, U);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aB; varying vec4 vB; varying vec2 vW;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvB = aB; vW = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vB; varying vec2 vW;
        uniform float uFloor[${N}], uBay[${N}], uWinW[${N}], uWinH[${N}], uSash[${N}], uLit[${N}], uGlassR[${N}];
        uniform vec3 uFrame[${N}];
        uniform float uLayT[${N}], uRoughS[${N}];
        uniform vec3 uAvgS[${N}];
        float fh(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.7); }
        // shopfront fascia paints (linear): kind 0 shop, 1 cafe or restaurant, 2 pub or bar, 3 bank, chemist and services, 4 empty
        vec3 fasC(float kd, float h) {
          float i = floor(h * 6.0);
          if (kd < 0.5) return i < 1.0 ? vec3(0.012, 0.012, 0.014) : i < 2.0 ? vec3(0.012, 0.022, 0.06) : i < 3.0 ? vec3(0.01, 0.045, 0.026)
                             : i < 4.0 ? vec3(0.07, 0.01, 0.014) : i < 5.0 ? vec3(0.72, 0.7, 0.64) : vec3(0.13, 0.16, 0.19);
          if (kd < 1.5) return i < 2.0 ? vec3(0.6, 0.52, 0.37) : i < 3.0 ? vec3(0.02, 0.08, 0.04) : i < 4.0 ? vec3(0.42, 0.035, 0.02)
                             : i < 5.0 ? vec3(0.3, 0.085, 0.03) : vec3(0.015, 0.015, 0.016);
          if (kd < 2.5) return i < 2.0 ? vec3(0.08, 0.01, 0.01) : i < 4.0 ? vec3(0.008, 0.032, 0.016) : vec3(0.01, 0.01, 0.012);
          if (kd < 3.5) return i < 2.0 ? vec3(0.5, 0.012, 0.012) : i < 3.0 ? vec3(0.01, 0.05, 0.26) : i < 4.0 ? vec3(0.02, 0.24, 0.06)
                             : i < 5.0 ? vec3(0.09, 0.02, 0.19) : vec3(0.75, 0.74, 0.7);
          return vec3(0.42, 0.4, 0.36);
        }`)
      .replace('#include <map_fragment>', `
        int stL = int(mod(floor(vB.x + 0.5), 16.0) + 0.5);
        #ifdef USE_MAP
          if (uLayT[stL] > 0.5) diffuseColor.rgb *= uAvgS[stL];
        #endif`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float fWin = 0.0, fLit = 0.0, fGR = 0.06;
        vec3 roomE = vec3(1.0);
        vec3 litC = vec3(1.0, 0.7, 0.4);
        {
          float sxk = floor(vB.x + 0.5);
          float frontF = floor(sxk / 1024.0 + 0.001); sxk -= frontF * 1024.0;
          float era = floor(sxk / 128.0 + 0.001); sxk -= era * 128.0;
          float shopK = floor(sxk / 16.0 + 0.001);
          int st = int(sxk - shopK * 16.0 + 0.5);
          float seed = floor(vB.y * 997.0 + 0.5) * 0.1373, wl = vB.z, bh = vB.w;
          float flo = uFloor[st], bay = uBay[st], ww = uWinW[st], wh = uWinH[st];
          if (era > 3.5) { bay = 3.0; ww = 0.97; wh = 0.5; }
          float u = vW.x, yy = vW.y;
          float shopTop = shopK > 0.5 ? clamp(flo + 1.0, 4.3, 5.0) : 0.0;
          float yg = yy - (shopK > 0.5 ? shopTop - flo : 0.0);
          diffuseColor.rgb *= 0.92 + 0.16 * fh(vec2(floor(u * 0.25), floor(yy * 0.3)) + seed);
          float nb = max(1.0, floor(wl / bay + 0.25));
          float bu = u / (wl / nb);
          float fx = fract(bu), fy = fract(yg / flo), fl = floor(yg / flo);
          float gnd = shopK > 0.5 ? shopTop + 0.25 : st == 3 ? 0.2 : 0.65;
          float inWin = step(0.5 - ww*0.5, fx) * step(fx, 0.5 + ww*0.5) * step(0.5 - wh*0.5, fy) * step(fy, 0.5 + wh*0.5)
                      * step(gnd, yy) * step(yy, bh - 1.1) * step(3.2, wl);
          float gl = inWin * step(0.5 - ww*0.5 + 0.04, fx) * step(fx, 0.5 + ww*0.5 - 0.04) * step(0.5 - wh*0.5 + 0.035, fy) * step(fy, 0.5 + wh*0.5 - 0.035);
          float frameM = inWin - gl;
          float aa = clamp(1.0 - max(fwidth(bu), fwidth(yg / flo)) * 2.0, 0.0, 1.0);
          float hs = fh(vec2(floor(bu), fl) + seed);
          float bLit = step(0.45, fract(seed * 4.5313));
          float roomLit = step(1.0 - uLit[st], hs) * bLit;
          // the room behind the glass at its mean: dim, a third of the lit ones' glow
          vec3 glass = vec3(0.045, 0.042, 0.038);
          roomE = roomLit * vec3(0.4, 0.37, 0.33);
          // the period colours that still read from afar: Georgian stucco ground floors and bands, post-war dark ground floors
          if (era > 0.5 && era < 1.5 && shopK < 0.5) {
            vec3 stuc = vec3(0.72, 0.7, 0.64) * (0.94 + 0.12 * fh(vec2(seed, 2.0)));
            float topF = floor((bh - 0.6) / flo) - 1.0, yc = topF * flo;
            float bnd = max(step(yy, flo) * (1.0 - inWin), max(step(flo, yy) * step(yy, flo + 0.24), step(yc - 0.06, yy) * step(yy, yc + 0.22) * step(3.0, topF)));
            diffuseColor.rgb = mix(diffuseColor.rgb, stuc, bnd);
          } else if (era > 3.5) {
            diffuseColor.rgb *= 1.0 - 0.6 * step(yy, flo - 0.3) * (1.0 - step(fract(u / 6.0), 0.08)) * step(shopK, 0.5) * step(12.0, wl);
          }
          vec3 frC = era > 2.5 && era < 3.5 ? vec3(0.045, 0.045, 0.042) : uFrame[st];
          vec3 pc = mix(diffuseColor.rgb, frC, frameM);
          pc = mix(pc, glass, gl);
          float avgW = ww * wh * 0.75;
          vec3 avgc = mix(diffuseColor.rgb, vec3(0.06, 0.065, 0.07), avgW);
          diffuseColor.rgb = mix(avgc, pc, aa);
          fWin = gl * aa + avgW * 0.5 * (1.0 - aa);
          fGR = uGlassR[st];
          litC = mix(vec3(1.0, 0.7, 0.42), vec3(0.85, 0.9, 1.0), step(0.8, fh(vec2(hs, seed))));
          litC *= 0.6 + 0.8 * fh(vec2(fl, seed + 1.0));
          fLit = gl * aa + (1.0 - aa) * uLit[st] * ww * wh * 0.6 * bLit;
          roomE = mix(vec3(1.0), roomE, aa);
          diffuseColor.rgb *= 1.0 - 0.2 * step(bh - 0.8, yy) * step(yy, bh - 0.5);
          diffuseColor.rgb = mix(diffuseColor.rgb, uFrame[st] * 0.9, step(bh - 0.45, yy) * 0.6);
          diffuseColor.rgb *= 0.78 + 0.22 * smoothstep(0.0, 3.0, yy);
          // shopfronts at their own far average (as the near program draws them from about 500 m)
          if (shopK > 0.5 && yy < shopTop) {
            float kd = shopK - 1.0;
            float nU = max(1.0, floor(wl / 5.6 + 0.4)), uw = wl / nU;
            float ui = floor(u / uw);
            float uh = fh(vec2(ui + wl * 0.731, seed * 3.7 + 11.0)), uh2 = fh(vec2(uh * 7.3, ui + 3.1));
            vec3 fas = fasC(kd, uh);
            vec3 sLit = kd > 0.5 && kd < 2.5 ? vec3(1.0, 0.66, 0.36) : mix(vec3(0.95, 0.9, 0.82), vec3(1.0, 0.78, 0.55), step(0.5, fh(vec2(uh, 4.0))));
            float pOpen = kd < 0.5 ? 0.55 : kd < 1.5 ? 0.8 : kd < 2.5 ? 0.3 : kd < 3.5 ? 0.6 : 0.0;
            float pShut = kd < 0.5 ? 0.3 : kd < 1.5 ? 0.12 : kd < 2.5 ? 0.05 : kd < 3.5 ? 0.3 : 0.0;
            float open = step(uh2, pOpen), shut = (1.0 - open) * step(1.0 - pShut, uh2);
            diffuseColor.rgb = mix(diffuseColor.rgb, mix(fas, vec3(0.04), 0.6), 0.8);
            fWin = 0.7; fGR = 0.05; fLit = 1.0; litC = vec3(1.0);
            roomE = (open * 0.7 * sLit * 0.2 + 0.06 * step(0.55, fh(vec2(uh, 8.0)))) * (1.0 - shut);
          }
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(uRoughS[stL], fGR, fWin);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += fLit * litC * roomE * 2.6;');
  };
}

// far: the stripped program for tiles beyond FAR_WALL metres (the window grid and its averaged rooms, the plain
// period colours and the shopfronts' averages; no interior mapping, photo textures, doors, glazing bars or ironwork)
function facade(T, far = false) {
  const has = FAMS.map((f) => (T[f] ? 1 : 0)), hasN = FAMS.map((f) => (T[f] && T[f].nrm ? 1 : 0));
  const anyT = has.some((v) => v), anyN = hasN.some((v) => v);
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9, vertexColors: true, color: '#ffffff' });
  let wallMap = null, wallNrm = null;
  if (anyT) {
    try {
      wallMap = layerStack(FAMS.map((f) => (T[f] ? T[f].map.image : null)), true);
      if (anyN) wallNrm = layerStack(FAMS.map((f) => (T[f] && T[f].nrm ? T[f].nrm.image : null)), false);
    } catch { wallMap = wallNrm = null; }
  }
  // 1-pixel stand-ins keep the engine's map and normal-map code paths (uvs, tangent frame); the shader samples the stacks
  if (wallMap) m.map = px1([255, 255, 255, 255]);
  if (wallNrm && !far) { m.normalMap = px1([128, 128, 255, 255]); m.normalScale = new THREE.Vector2(0.8, 0.8); }
  const lay = STYLES.map((s) => FAMS.indexOf(s.fam));
  const N0 = STYLES.length;
  const U = {
    uFloor: { value: STYLES.map((s) => s.floor) }, uBay: { value: STYLES.map((s) => s.bay) },
    uWinW: { value: STYLES.map((s) => s.winW) }, uWinH: { value: STYLES.map((s) => s.winH) },
    uSash: { value: STYLES.map((s) => s.sash) }, uLit: { value: STYLES.map((s) => s.lit) }, uGlassR: { value: STYLES.map((s) => (s.glass != null ? s.glass : 0.06)) },
    uFrame: { value: STYLES.map((s) => new THREE.Color(s.frame)) },
    // per style: its family's layer, texture scale (1 / metres the texture spans), whether that layer has a photo and a normal map
    uLay: { value: lay }, uTexScS: { value: STYLES.map((s) => (T[s.fam] ? 1 / T[s.fam].size : 1)) },
    uLayT: { value: STYLES.map((s, i) => has[lay[i]]) }, uLayN: { value: STYLES.map((s, i) => hasN[lay[i]]) },
    uRoughS: { value: STYLES.map((s) => (s.fam === 'concrete' ? 0.8 : 0.9)) },
    uWallMap: { value: wallMap }, uWallNrm: { value: wallNrm },
    // beyond FAR_TEX metres a wall's photo texture is under a pixel or two a course: use the layer's average instead of
    // sampling the photo and its normal map (anisotropic samples are the costliest part of a far wall's pixel)
    uAvgS: { value: STYLES.map((s, i) => (wallMap ? wallMap.userData.avg[lay[i]] : new THREE.Vector3(1, 1, 1))) }, uFarTex: { value: FAR_TEX },
  };
  // one material and one shader program for all four wall families: the style slot picks the family's texture layer
  m.userData.key = 'cityf' + (wallMap ? 'a' : '') + (wallNrm ? 'n' : '') + (far ? '-far' : '');
  if (far) { m.userData.patch = farPatch(U, N0); return atmo(m); }
  m.userData.patch = (shader) => {
    Object.assign(shader.uniforms, U);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aB; varying vec4 vB; varying vec2 vW; varying vec3 vWN;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvB = aB; vW = uv; vWN = normal;');
    const N = STYLES.length;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vB; varying vec2 vW; varying vec3 vWN;
        uniform float uFloor[${N}], uBay[${N}], uWinW[${N}], uWinH[${N}], uSash[${N}], uLit[${N}], uGlassR[${N}];
        uniform vec3 uFrame[${N}];
        uniform float uLay[${N}], uTexScS[${N}], uLayT[${N}], uLayN[${N}], uRoughS[${N}];
        uniform highp sampler2DArray uWallMap, uWallNrm;
        uniform vec3 uAvgS[${N}]; uniform float uFarTex;
        float fh(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.7); }
        // shopfront fascia paints (linear): kind 0 shop, 1 cafe or restaurant, 2 pub or bar, 3 bank, chemist and services, 4 empty
        vec3 fasC(float kd, float h) {
          float i = floor(h * 6.0);
          if (kd < 0.5) return i < 1.0 ? vec3(0.012, 0.012, 0.014) : i < 2.0 ? vec3(0.012, 0.022, 0.06) : i < 3.0 ? vec3(0.01, 0.045, 0.026)
                             : i < 4.0 ? vec3(0.07, 0.01, 0.014) : i < 5.0 ? vec3(0.72, 0.7, 0.64) : vec3(0.13, 0.16, 0.19);
          if (kd < 1.5) return i < 2.0 ? vec3(0.6, 0.52, 0.37) : i < 3.0 ? vec3(0.02, 0.08, 0.04) : i < 4.0 ? vec3(0.42, 0.035, 0.02)
                             : i < 5.0 ? vec3(0.3, 0.085, 0.03) : vec3(0.015, 0.015, 0.016);
          if (kd < 2.5) return i < 2.0 ? vec3(0.08, 0.01, 0.01) : i < 4.0 ? vec3(0.008, 0.032, 0.016) : vec3(0.01, 0.01, 0.012);
          if (kd < 3.5) return i < 2.0 ? vec3(0.5, 0.012, 0.012) : i < 3.0 ? vec3(0.01, 0.05, 0.26) : i < 4.0 ? vec3(0.02, 0.24, 0.06)
                             : i < 5.0 ? vec3(0.09, 0.02, 0.19) : vec3(0.75, 0.74, 0.7);
          return vec3(0.42, 0.4, 0.36);
        }`)
      // walls sample the photo textures in metres along the wall (aW.x) and up it (aW.y)
      .replace('#include <map_fragment>', `
        // the wall's style (the low four bits of the style slot) picks its family's layer and texture scale
        int stL = int(mod(floor(vB.x + 0.5), 16.0) + 0.5);
        vec3 texL = vec3(vW * uTexScS[stL], uLay[stL]);
        vec2 texDx = dFdx(texL.xy), texDy = dFdy(texL.xy);
        // 0 near, 1 beyond uFarTex: far walls take the layer's average and skip the photo and normal samples
        float texFar = smoothstep(uFarTex * 0.75, uFarTex, length(vViewPosition));
        #ifdef USE_MAP
          if (uLayT[stL] > 0.5) {
            vec3 tf = uAvgS[stL];
            if (texFar < 0.999) {
              vec4 tx = textureGrad(uWallMap, texL, texDx, texDy);
              float tl = dot(tx.rgb, vec3(0.299, 0.587, 0.114));
              // keep the texture's mortar, weathering and grain; take the hue from the building's colour
              tf = mix(mix(tx.rgb * 1.6, vec3(tl) * 2.1, 0.7), tf, texFar);
            }
            diffuseColor.rgb *= tf;
          }
        #endif`)
      .replace('#include <normal_fragment_maps>', `
        #ifdef USE_NORMALMAP_TANGENTSPACE
          if (uLayN[stL] > 0.5 && texFar < 0.999) {
            vec3 mapN = textureGrad(uWallNrm, texL, texDx, texDy).xyz * 2.0 - 1.0;
            mapN.xy *= normalScale * (1.0 - fWin) * (1.0 - texFar);
            normal = normalize(tbn * mapN);
          }
        #endif`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float fWin = 0.0, fLit = 0.0, fGR = 0.06;
        vec3 roomE = vec3(1.0);
        vec3 litC = vec3(1.0, 0.7, 0.4);
        {
          // the style slot also carries the shopfront kind: style + 16 * (kind + 1) on ground-floor shop walls
          // and the period dress: + 128 * era, + 1024 * front (1 doors and railings, 2 doors and bays, 3 doors, 4 a bay window's face)
          float sxk = floor(vB.x + 0.5);
          float frontF = floor(sxk / 1024.0 + 0.001); sxk -= frontF * 1024.0;
          float era = floor(sxk / 128.0 + 0.001); sxk -= era * 128.0;
          float shopK = floor(sxk / 16.0 + 0.001);
          int st = int(sxk - shopK * 16.0 + 0.5);
          float isBay = step(3.5, frontF);
          // the building seed is interpolated, so quantise it before hashing (hashes amplify float noise into speckle)
          float seed = floor(vB.y * 997.0 + 0.5) * 0.1373, wl = vB.z, bh = vB.w;
          float flo = uFloor[st], bay = uBay[st], ww = uWinW[st], wh = uWinH[st];
          // post-war blocks: ribbon windows; a bay window's faces: glazed nearly edge to edge
          if (era > 3.5) { bay = 3.0; ww = 0.97; wh = 0.5; }
          if (isBay > 0.5) { bay = wl; ww = clamp(1.0 - 0.36 / wl, 0.3, 0.9); wh = 0.6; }
          float topM = isBay > 0.5 ? 0.45 : 1.1;
          float u = vW.x, yy = vW.y;
          float shopTop = shopK > 0.5 ? clamp(flo + 1.0, 4.3, 5.0) : 0.0;
          float yg = yy - (shopK > 0.5 ? shopTop - flo : 0.0);
          diffuseColor.rgb *= 0.92 + 0.16 * fh(vec2(floor(u * 0.25), floor(yy * 0.3)) + seed);
          float nb = max(1.0, floor(wl / bay + 0.25));
          float bu = u / (wl / nb);
          float fx = fract(bu), fy = fract(yg / flo), fl = floor(yg / flo);
          float gnd = shopK > 0.5 ? shopTop + 0.25 : st == 3 ? 0.2 : 0.65;
          float topF = floor((bh - 0.6) / flo) - 1.0;
          // Georgian fronts: tall first-floor windows (the piano nobile), squat ones in the top storey
          if (era > 0.5 && era < 1.5 && isBay < 0.5) wh *= fl > 0.5 && fl < 1.5 ? 1.22 : (fl >= topF && fl > 1.5 ? 0.78 : 1.0);
          // the front door: one bay in each house (three bays to a Georgian house, two to a Victorian one), houses mirrored in pairs
          float bI = floor(bu), per = era < 1.5 ? 3.0 : 2.0;
          float hJ = floor(bI / per), hK = bI - hJ * per;
          float doorBay = step(0.5, frontF) * step(frontF, 3.5) * step(shopK, 0.5) * step(fl, 0.5) * step(3.25, flo) * step(5.0, wl)
                        * step(abs(hK - (mod(hJ, 2.0) < 0.5 ? 0.0 : per - 1.0)), 0.1);
          float inWin = step(0.5 - ww*0.5, fx) * step(fx, 0.5 + ww*0.5) * step(0.5 - wh*0.5, fy) * step(fy, 0.5 + wh*0.5)
                      * step(gnd, yy) * step(yy, bh - topM) * max(step(3.2, wl), isBay) * (1.0 - doorBay);
          float gl = inWin * step(0.5 - ww*0.5 + 0.04, fx) * step(fx, 0.5 + ww*0.5 - 0.04) * step(0.5 - wh*0.5 + 0.035, fy) * step(fy, 0.5 + wh*0.5 - 0.035);
          float frameM = inWin - gl;
          gl *= 1.0 - uSash[st] * step(abs(fy - 0.5), 0.014);
          // glazing bars by period: six over six, two over two, steel casements, a mullion in each ribbon light
          if (era > 0.5 && gl > 0.5) {
            float wx = (fx - (0.5 - ww * 0.5)) / ww, wy = (fy - (0.5 - wh * 0.5)) / wh;
            float mW = ww * wl / nb, mH = wh * flo, bw = 0.02;
            float gb = 0.0;
            if (era < 1.5) gb = max(step(abs(fract(wx * 3.0 + 0.5) - 0.5) * mW / 3.0, bw), step(abs(fract(wy * 6.0 + 0.5) - 0.5) * mH / 6.0, bw));
            else if (era < 2.5) gb = step(abs(wx - 0.5) * mW, bw);
            else if (era < 3.5) gb = max(step(abs(fract(wx * 3.0 + 0.5) - 0.5) * mW / 3.0, bw * 0.8), step(abs(fract(wy * 4.0 + 0.5) - 0.5) * mH / 4.0, bw * 0.8));
            else gb = step(abs(wx - 0.5) * mW, 0.03);
            gl *= 1.0 - gb * clamp(1.0 - max(fwidth(wx * mW), fwidth(wy * mH)) * 18.0, 0.0, 1.0);
          }
          float aa = clamp(1.0 - max(fwidth(bu), fwidth(yg / flo)) * 2.0, 0.0, 1.0);
          float hs = fh(vec2(floor(bu), fl) + seed);
          float bLit = step(0.45, fract(seed * 4.5313));
          float roomLit = step(1.0 - uLit[st], hs) * bLit;
          // ---- the room behind each window (interior mapping): follow the view ray into a box room the width of
          // the bay and one storey high, and shade whichever wall, floor or ceiling it reaches
          vec3 glass = vec3(0.03);
          roomE = vec3(0.0);
          if (gl * aa > 0.001) {
            vec3 Vd = normalize(vAtmoW - cameraPosition);
            vec3 Nw = normalize(vWN);
            vec3 Tw = vec3(-Nw.z, 0.0, Nw.x);
            float du = dot(Vd, Tw), dv = Vd.y, dn = max(-dot(Vd, Nw), 0.06);
            float rw = wl / nb, rh = flo, rd = 4.5 + 4.0 * fh(vec2(hs, 7.1));
            float px = fx * rw, py = fy * rh;
            float tx = du > 0.0 ? (rw - px) / max(du, 1e-4) : px / max(-du, 1e-4);
            float ty = dv > 0.0 ? (rh - 0.15 - py) / max(dv, 1e-4) : py / max(-dv, 1e-4);
            float tz = rd / dn;
            float tt = min(min(tx, ty), tz);
            vec3 hp = vec3(px + du * tt, py + dv * tt, dn * tt);
            float rk = fh(vec2(hs, 3.3));
            vec3 wallC = mix(vec3(0.58, 0.53, 0.46), vec3(0.66, 0.65, 0.62), rk);
            if (st == 3 || st == 5) wallC = mix(vec3(0.62, 0.63, 0.64), vec3(0.5, 0.52, 0.55), rk);
            vec3 rc = wallC;
            float isCeil = 0.0;
            if (tt == ty && dv > 0.0) { rc = vec3(0.8, 0.78, 0.74); isCeil = 1.0; }
            else if (tt == ty) { rc = mix(vec3(0.3, 0.21, 0.14), vec3(0.42, 0.4, 0.38), step(0.5, rk)); }
            else if (tt == tz) {
              rc = wallC * 0.9;
              // furniture against the back wall: a bookcase or a desk, a picture or a door
              float k2 = fh(vec2(hs, 9.7));
              float x0 = 0.15 + 0.3 * k2;
              rc *= 1.0 - 0.55 * step(x0 * rw, hp.x) * step(hp.x, (x0 + 0.35) * rw) * step(hp.y, (k2 > 0.5 ? 2.0 : 0.85));
              rc = mix(rc, vec3(0.2, 0.17, 0.14), step(0.7, k2) * step(0.62 * rw, hp.x) * step(hp.x, 0.86 * rw) * step(1.3, hp.y) * step(hp.y, 2.0));
            }
            // light falls off away from the window; lit rooms glow from a ceiling light near the middle
            float dep = clamp(hp.z / rd, 0.0, 1.0);
            rc *= mix(1.0, 0.4, dep);
            float lamp = exp(-dot(hp.xz - vec2(rw * 0.5, rd * 0.45), hp.xz - vec2(rw * 0.5, rd * 0.45)) * 0.08);
            // curtains or blinds in some windows (lit from behind when the room is on)
            float cur = 0.0;
            float ck = fh(vec2(hs, fl + 5.0));
            if (ck > 0.62) { float cw = 0.12 + 0.18 * fh(vec2(ck, 1.0)); float wx = (fx - (0.5 - ww * 0.5)) / ww; cur = step(wx, cw) + step(1.0 - cw, wx); }
            if (ck < 0.18) { float wy = (fy - (0.5 - wh * 0.5)) / wh; cur = step(1.0 - 0.25 - 0.5 * ck, wy); }
            cur = clamp(cur, 0.0, 1.0);
            vec3 curC = mix(vec3(0.62, 0.55, 0.44), vec3(0.36, 0.14, 0.12), step(0.5, fh(vec2(ck, 2.0))));
            // the window reveal throws the top of the glass into shadow
            float rev = 1.0 - 0.45 * smoothstep(0.5 + wh * 0.5 - 0.09, 0.5 + wh * 0.5 - 0.035, fy);
            glass = mix(rc * 0.11, curC * 0.16, cur) * rev;
            roomE = roomLit * mix(rc * (0.35 + 1.4 * lamp + 0.8 * isCeil), curC * 0.9, cur) * rev;
          }
          // sills and lintels in stone or render on the older brick fronts
          float sillT = 0.5 - wh * 0.5, linT = 0.5 + wh * 0.5;
          float band = uSash[st] * step(0.5 - ww * 0.5 - 0.03, fx) * step(fx, 0.5 + ww * 0.5 + 0.03) * step(gnd, yy) * step(yy, bh - topM) * max(step(3.2, wl), isBay) * (1.0 - doorBay)
                     * (step(sillT - 0.045, fy) * step(fy, sillT) + (st == 0 || st == 4 ? step(linT, fy) * step(fy, linT + 0.05) : 0.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.83, 0.76), band * aa);
          // ---- period dressings (OpenStreetMap start_date, building:architecture and heritage, else the street; see bake_city.py)
          float fineA = clamp(1.0 - max(fwidth(yy), fwidth(u)) * 12.0, 0.0, 1.0);
          float off = 1.0 - inWin;
          float bwM = wl / nb;
          if (era > 0.5 && era < 1.5 && shopK < 0.5 && isBay < 0.5) {
            // Georgian and Regency: a rusticated stucco ground floor under a moulded band; a stucco cornice under the top storey
            vec3 stuc = vec3(0.72, 0.7, 0.64) * (0.94 + 0.12 * fh(vec2(seed, 2.0)));
            float gfl = step(yy, flo) * off;
            diffuseColor.rgb = mix(diffuseColor.rgb, stuc * (1.0 - 0.42 * step(fract(yy / 0.4), 0.07) * fineA), gfl);
            float b1 = step(flo, yy) * step(yy, flo + 0.24);
            float yc = topF * flo;
            float b2 = step(yc - 0.06, yy) * step(yy, yc + 0.22) * step(3.0, topF);
            diffuseColor.rgb = mix(diffuseColor.rgb, stuc * 1.08, max(b1, b2));
            diffuseColor.rgb *= 1.0 - 0.3 * (step(flo + 0.24, yy) * step(yy, flo + 0.34) + step(yc - 0.16, yy) * step(yy, yc - 0.06) * step(3.0, topF)) * off;
          } else if (era > 1.5 && era < 2.5) {
            // Victorian: stone string courses, quoins, and stone surrounds with keystones round the windows
            vec3 dst = vec3(0.7, 0.66, 0.58) * (0.94 + 0.12 * fh(vec2(seed, 3.0)));
            float notSt = st == 1 ? 0.0 : 1.0;
            float sc = step(fract(yg / flo) * flo, 0.16) * step(flo * 0.9, yg) * step(yg, bh - 0.6);
            float qw = mod(floor(yy / 0.32), 2.0) > 0.5 ? 0.78 : 0.46;
            float qn = (step(u, qw) + step(wl - qw, u)) * step(9.0, wl) * step(frontF, 0.5) * notSt;  // corners of whole buildings, not every house
            float dx = abs(fx - 0.5), dy = fy - 0.5;
            float inE = step(dx, ww * 0.5 + 0.11 / bwM) * step(-wh * 0.5 - 0.06 / flo, dy) * step(dy, wh * 0.5 + 0.3 / flo)
                      * step(gnd, yy) * step(yy, bh - topM) * max(step(3.2, wl), isBay) * (1.0 - doorBay);
            float keyS = step(dx, 0.12 / bwM) * step(wh * 0.5, dy) * step(dy, wh * 0.5 + 0.42 / flo) * step(gnd, yy) * step(yy, bh - topM) * max(step(3.2, wl), isBay) * (1.0 - doorBay);
            float dres = clamp(max(max(sc, qn), max(inE, keyS)), 0.0, 1.0) * off;
            vec3 dcol = dst * (1.0 - 0.3 * qn * step(fract(yy / 0.32), 0.07) * fineA);
            diffuseColor.rgb = mix(diffuseColor.rgb, dcol, dres * mix(0.45, 1.0, notSt));
          } else if (era > 2.5 && era < 3.5) {
            // inter-war Portland stone: banded rustication on the ground floor, ashlar courses, a deep cornice under the attic storey
            float course = floor(yy / 0.55);
            float joint = max(step(fract(yy / 0.55), 0.07), step(fract(u / 1.2 + 0.5 * mod(course, 2.0)), 0.025));
            diffuseColor.rgb *= 1.0 - step(yy, flo + 0.3) * off * 0.4 * joint * fineA;
            diffuseColor.rgb *= 1.0 - 0.12 * step(fract(yy / 0.6), 0.04) * fineA * off;
            float yc = topF * flo;
            float cor = step(yc - 0.55, yy) * step(yy, yc) * step(3.0, topF);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * (0.45 + 0.75 * smoothstep(yc - 0.5, yc - 0.15, yy)), cor);
          } else if (era > 3.5) {
            // post-war concrete: board-marked spandrels, rain streaks under the windows, a dark recessed ground floor on columns
            float bm = fh(vec2(floor(u / 0.15), floor(yy / 1.2) + seed * 7.0));
            diffuseColor.rgb *= 0.92 + 0.12 * bm * fineA * off;
            float stain = off * step(fy, 0.5 - wh * 0.5) * step(gnd, yy) * fh(vec2(floor(u / 0.45), fl + seed)) * smoothstep(0.0, 0.5 - wh * 0.5, fy);
            diffuseColor.rgb *= 1.0 - 0.22 * stain;
            float pil = step(fract(u / 6.0), 0.08);
            diffuseColor.rgb *= 1.0 - 0.6 * step(yy, flo - 0.3) * (1.0 - pil) * step(shopK, 0.5) * step(fl, 0.5) * step(12.0, wl);
          }
          vec3 frC = era > 2.5 && era < 3.5 ? vec3(0.045, 0.045, 0.042) : uFrame[st];
          vec3 pc = mix(diffuseColor.rgb, frC, frameM);
          pc = mix(pc, glass, gl);
          float avgW = ww * wh * 0.75;
          vec3 avgc = mix(diffuseColor.rgb, vec3(0.06, 0.065, 0.07), avgW);
          diffuseColor.rgb = mix(avgc, pc, aa);
          fWin = gl * aa + avgW * 0.5 * (1.0 - aa);
          fGR = uGlassR[st];
          litC = mix(vec3(1.0, 0.7, 0.42), vec3(0.85, 0.9, 1.0), step(0.8, fh(vec2(hs, seed))));
          litC *= 0.6 + 0.8 * fh(vec2(fl, seed + 1.0));
          fLit = gl * aa + (1.0 - aa) * uLit[st] * ww * wh * 0.6 * bLit;
          roomE = mix(vec3(1.0), roomE, aa);
          // front doors: panelled and gloss-painted in a doorcase, under a fanlight (Georgian) or a transom light (Victorian)
          if (doorBay > 0.5) {
            float cu = (fx - 0.5) * bwM;
            float dW = 0.55, dH = 2.6;
            float surround = step(abs(cu), dW + 0.24) * step(yy, dH + (era < 1.5 ? 0.82 : 0.78));
            float leaf = step(abs(cu), dW) * step(yy, dH);
            vec2 fc = vec2(cu, yy - dH - 0.05);
            float fan = (era < 1.5 ? step(length(fc), dW) : step(abs(cu), dW) * step(fc.y, 0.55)) * step(0.0, fc.y);
            float dk = fh(vec2(seed, 11.0 + hJ));
            vec3 dc = dk < 0.4 ? vec3(0.008) : dk < 0.55 ? vec3(0.005, 0.03, 0.015) : dk < 0.7 ? vec3(0.006, 0.012, 0.04) : dk < 0.82 ? vec3(0.12, 0.012, 0.01) : vec3(0.55, 0.52, 0.46);
            vec3 sc2 = era < 1.5 ? vec3(0.82, 0.8, 0.73) : vec3(0.8, 0.76, 0.67);
            float ang = atan(fc.y, fc.x);
            if (surround > 0.5 && leaf < 0.5 && fan < 0.5) { diffuseColor.rgb = sc2 * (0.85 + 0.15 * step(0.12, abs(abs(cu) - dW - 0.12))); fWin = 0.0; fLit = 0.0; }
            if (leaf > 0.5) {
              float pu = abs(cu) / dW, pv = yy / dH;
              float edge = max(step(0.86, pu), max(step(abs(pu - 0.0), 0.04), step(abs(fract(pv * 3.0) - 0.5), 0.07)));
              diffuseColor.rgb = dc * (1.0 + 0.6 * edge * fineA) + vec3(0.004);
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6, 0.48, 0.2), step(abs(pv - 0.5), 0.015) * step(abs(pu - 0.5), 0.06));
              fWin = 0.45; fGR = 0.22; fLit = 0.0;
            }
            if (fan > 0.5 && leaf < 0.5) {
              float fb = era < 1.5 ? max(step(abs(fract(ang / 3.14159 * 5.0 + 0.5) - 0.5), 0.07), step(dW - 0.06, length(fc))) : step(abs(cu), 0.02);
              float hall = step(0.62, fh(vec2(seed, 12.0 + hJ)));
              diffuseColor.rgb = mix(vec3(0.03), vec3(0.85, 0.83, 0.78), fb * fineA);
              fWin = 1.0 - fb; fLit = 1.0 - fb; fGR = 0.05; litC = vec3(1.0, 0.72, 0.42); roomE = vec3(0.35 * hall);
            }
          }
          // iron balconettes across the tall first-floor windows of Georgian and Regency fronts
          if (era > 0.5 && era < 1.5 && fl > 0.5 && fl < 1.5 && isBay < 0.5 && shopK < 0.5 && (st == 1 || fract(seed * 7.13) < 0.5)) {
            float cu = abs(fx - 0.5) * bwM, ym = (fy - (0.5 - wh * 0.5)) * flo;
            float inB = step(cu, ww * 0.5 * bwM + 0.12) * step(-0.04, ym) * step(ym, 0.92) * step(3.2, wl);
            if (inB > 0.5) {
              float bb = clamp(step(abs(fract(cu / 0.11) - 0.5) * 0.11, 0.011) + step(abs(ym - 0.88), 0.035) + step(abs(ym), 0.04) + step(abs(ym - 0.14), 0.018), 0.0, 1.0);
              float bm = mix(0.35, bb, aa);
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012), bm);
              fWin *= 1.0 - bm; fLit *= 1.0 - bm;
            }
          }
          // coping band and parapet shadow at the top, plinth and grime near the pavement
          diffuseColor.rgb *= 1.0 - 0.2 * step(bh - 0.8, yy) * step(yy, bh - 0.5);
          diffuseColor.rgb = mix(diffuseColor.rgb, uFrame[st] * 0.9, step(bh - 0.45, yy) * (1.0 - step(3.0, float(st)) * 0.0) * 0.6);
          diffuseColor.rgb *= 0.78 + 0.22 * smoothstep(0.0, 3.0, yy);
          // streaks of soot under the sills on older fronts
          diffuseColor.rgb *= 1.0 - 0.08 * uSash[st] * step(0.5 - ww*0.5, fx) * step(fx, 0.5 + ww*0.5) * smoothstep(0.5 - wh*0.5, 0.0, fy) * step(gnd, yy);
          // ---- ground-floor shopfronts where OpenStreetMap has a shop, cafe, pub or bank: units between pilasters, a painted
          // fascia with its lettering under a cornice, a stallriser, a door and the display window, and behind the glass a lit
          // shop floor, a dark one, or a roller shutter still down at dawn
          if (shopK > 0.5 && yy < shopTop) {
            float kd = shopK - 1.0;
            float mpp = max(max(fwidth(u), fwidth(yy)), 1e-4);
            float sa = clamp(1.6 - mpp * 4.0, 0.0, 1.0);
            float nU = max(1.0, floor(wl / 5.6 + 0.4)), uw = wl / nU;
            float ui = floor(u / uw), fu = fract(u / uw) * uw;
            float uh = fh(vec2(ui + wl * 0.731, seed * 3.7 + 11.0)), uh2 = fh(vec2(uh * 7.3, ui + 3.1));
            vec3 wallC = diffuseColor.rgb;
            vec3 fas = fasC(kd, uh);
            float fasL = dot(fas, vec3(0.3, 0.59, 0.11));
            // open, lit units by kind (cafes are open at dawn, pubs mostly are not); the rest dark or shuttered
            float pOpen = kd < 0.5 ? 0.55 : kd < 1.5 ? 0.8 : kd < 2.5 ? 0.3 : kd < 3.5 ? 0.6 : 0.0;
            float pShut = kd < 0.5 ? 0.3 : kd < 1.5 ? 0.12 : kd < 2.5 ? 0.05 : kd < 3.5 ? 0.3 : 0.0;
            float open = step(uh2, pOpen), shut = (1.0 - open) * step(1.0 - pShut, uh2);
            vec3 sLit = kd > 0.5 && kd < 2.5 ? vec3(1.0, 0.66, 0.36) : mix(vec3(0.95, 0.9, 0.82), vec3(1.0, 0.78, 0.55), step(0.5, fh(vec2(uh, 4.0))));
            float fasB = shopTop - 0.95, corB = shopTop - 0.18;
            float pil = 1.0 - step(0.3, fu) * step(fu, uw - 0.3);
            float doorL = uh > 0.5 ? 0.5 : uw - 1.55;
            float door = step(doorL, fu) * step(fu, doorL + 1.05) * step(yy, 2.35);
            float glz = (1.0 - pil) * step(0.48, yy) * step(yy, fasB - 0.07);
            // glazing bars: a frame round each light, mullions every ~1.6 m, a transom under the fascia
            float nm = max(1.0, floor((uw - 0.6) / 1.6 + 0.5));
            float mq = fract((fu - 0.3) / ((uw - 0.6) / nm));
            float bar = max(max(step(abs(yy - (fasB - 0.62)), 0.035), 1.0 - step(0.012, mq) * step(mq, 0.988)), step(yy, 0.53) + step(fasB - 0.13, yy));
            vec3 pc = wallC;
            float pE = 0.0, pW = 0.0;
            vec3 pEc = vec3(0.0);
            // display window or door glass: interior, shutter, whitewash
            if (glz + door > 0.5) {
              vec3 Vd = normalize(vAtmoW - cameraPosition);
              vec3 Nw = normalize(vWN);
              vec3 Tw = vec3(-Nw.z, 0.0, Nw.x);
              float du = dot(Vd, Tw), dv = Vd.y, dn = max(-dot(Vd, Nw), 0.06);
              float rw = uw - 0.6, rh = fasB, rd = 6.0 + 3.0 * uh;
              float px = clamp(fu - 0.3, 0.0, rw), py = yy;
              float tx = du > 0.0 ? (rw - px) / max(du, 1e-4) : px / max(-du, 1e-4);
              float ty = dv > 0.0 ? (rh - py) / max(dv, 1e-4) : py / max(-dv, 1e-4);
              float tt = min(min(tx, ty), rd / dn);
              vec3 hp = vec3(px + du * tt, py + dv * tt, dn * tt);
              // shelves of stock on the walls, a counter, a pale floor, panel lights in the ceiling
              vec3 rc = vec3(0.4, 0.38, 0.35);
              if (tt == ty && dv > 0.0) rc = vec3(0.9) * (0.6 + 0.8 * step(0.7, fract(hp.x * 0.5)) * step(0.6, fract(hp.z * 0.4)));
              else if (tt == ty) rc = kd > 0.5 && kd < 2.5 ? vec3(0.22, 0.13, 0.07) : vec3(0.62, 0.6, 0.56);
              else {
                float sh = fract(hp.y / 0.42);
                float cell = fh(vec2(floor((hp.x + hp.z) / 0.22), floor(hp.y / 0.42) + uh * 13.0));
                vec3 stock = mix(vec3(0.42, 0.15, 0.08), vec3(0.08, 0.16, 0.34), cell) * step(0.12, fract((hp.x + hp.z) / 0.22));
                stock = mix(stock, vec3(0.62, 0.58, 0.46), step(0.72, cell));
                rc = mix(vec3(0.42, 0.4, 0.37), stock, step(0.15, sh) * step(hp.y, 2.2) * step(0.4, hp.y));
                if (kd > 0.5 && kd < 2.5) rc = mix(vec3(0.32, 0.2, 0.12), rc, 0.35);
              }
              rc *= mix(1.0, 0.35, clamp(hp.z / rd, 0.0, 1.0));
              pc = rc * 0.06;
              pEc = rc * open * sLit * 0.6;
              pW = 1.0;
              if (shut > 0.5) {
                float tag = step(0.82, fh(vec2(floor(fu * 0.8), floor(yy * 0.9) + uh * 5.0))) * step(yy, 2.0);
                pc = vec3(0.2, 0.21, 0.22) * (0.8 + 0.2 * sin(yy * 55.0)) ;
                pc = mix(pc, fasC(0.0, fh(vec2(fu, uh))) + 0.1, tag * 0.6);
                pEc = vec3(0.0); pW = 0.25;
              }
              if (kd > 3.5) { pc = vec3(0.45, 0.43, 0.38) * (0.85 + 0.3 * fh(vec2(floor(fu * 2.0), floor(yy * 2.0)))); pEc = vec3(0.0); pW = 0.2; }
              float bars = door > 0.5 ? max(1.0 - step(0.07, fu - doorL) * step(fu - doorL, 0.98), step(2.27, yy)) : bar;
              pc = mix(pc, fas * 0.9 + 0.01, bars);
              pEc *= 1.0 - bars;
              pW *= 1.0 - bars;
            } else if (yy > corB) {
              // moulded cornice over the fascia, catching the light, with its shadow line beneath
              pc = vec3(0.56, 0.53, 0.47) * (0.65 + 0.35 * step(corB + 0.07, yy));
            } else if (yy > fasB && pil < 0.5) {
              // the fascia and its sign-written name; some are lit
              float fm = (fasB + corB) * 0.5;
              float cl = fu / 0.24;
              float on = step(uw * 0.18, fu) * step(fu, uw * 0.82) * step(abs(yy - fm), 0.17) * step(0.28, fh(vec2(floor(cl), uh * 9.0)))
                       * step(0.14, fract(cl)) * step(fract(cl), 0.84);
              vec3 letC = kd > 1.5 && kd < 2.5 ? vec3(0.62, 0.42, 0.12) : fasL > 0.25 ? vec3(0.02) : vec3(0.78, 0.76, 0.7);
              pc = mix(fas, letC, on);
              pE = on * step(0.55, fh(vec2(uh, 8.0))) * (open > 0.5 || kd > 1.5 ? 1.0 : 0.0);
              pEc = letC * pE * 1.4;
              pW = 0.6;
            } else if (pil < 0.5) {
              // panelled stallriser under the window
              pc = fas * 0.75 + 0.01;
              pW = 0.6;
            } else if (yy > fasB) {
              // console bracket capping the pilaster
              pc = wallC * 0.8;
            }
            pc *= 0.8 + 0.2 * smoothstep(0.0, 1.0, yy);
            // far away the shopfront averages to its fascia, its glass and its light
            vec3 avgC = mix(wallC, mix(fas, vec3(0.04), 0.6), 0.8);
            vec3 avgE = (open * 0.7 * sLit * 0.2 + 0.06 * step(0.55, fh(vec2(uh, 8.0)))) * (1.0 - shut);
            diffuseColor.rgb = mix(avgC, pc, sa);
            fWin = mix(0.7, pW, sa);
            fGR = 0.05;
            fLit = 1.0; litC = vec3(1.0);
            roomE = mix(avgE, pEc, sa);
          }
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(uRoughS[stL], fGR, fWin);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += fLit * litC * roomE * 2.6;');
  };
  return atmo(m);
}

// roof coverings, carried per vertex in aP (a byte): felt and gravel, slate, a dome's lead, and the roof furniture
const RC = { felt: 0, plain: 26, glass: 51, glassLit: 64, win: 77, winLit: 90, dome: 102, zinc: 153, copper: 166, deck: 204, slate: 255 };
const rcv = (k) => RC[k] / 255;

function roofMaterial(T) {
  const t = T.roof;
  const m = new THREE.MeshStandardMaterial({ roughness: 0.75, vertexColors: true, color: '#ffffff' });
  if (t) { m.map = t.map; if (t.nrm) m.normalMap = t.nrm; }
  const sc = t ? 1 / t.size : 1;
  m.userData.key = 'cityroof' + (t ? 't' : '');
  m.userData.patch = (shader) => {
    shader.uniforms.uTexSc = { value: sc };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aP; varying vec2 vTexUv; varying vec2 vRUv; varying float vP; uniform float uTexSc;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvTexUv = uv * uTexSc; vRUv = uv; vP = aP;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vTexUv; varying vec2 vRUv; varying float vP;
        float rh(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`)
      .replace('#include <map_fragment>', `
        // covering: 0 felt and gravel, 26 painted or stone (copings, dormer cheeks), 51 / 64 glass (64 lit beneath),
        // 77 / 90 a dormer's window (90 lit), 102 a dome's lead, 153 zinc, 166 copper, 204 timber decking, 255 slate
        float rCode = floor(vP * 255.0 + 0.5);
        float rGl = 0.0, rLit = 0.0, rRough = 0.75, rMet = 0.0, rNrm = 1.0;
        if (rCode > 20.5 && rCode < 30.5) {
          diffuseColor.rgb *= 0.92 + 0.12 * rh(floor(vRUv * 4.0)); rNrm = 0.0; rRough = 0.8;
        } else if (rCode > 45.5 && rCode < 70.5) {
          // glass: rooflights and roof glazing reflect the sky; some are lit from below
          float mpp = max(fwidth(vRUv.x), fwidth(vRUv.y));
          float bar = (step(fract(vRUv.x / 0.9), 0.05) + step(fract(vRUv.y / 1.2), 0.04)) * clamp(1.0 - mpp * 8.0, 0.0, 1.0);
          diffuseColor.rgb = mix(vec3(0.02, 0.025, 0.03), vec3(0.18), clamp(bar, 0.0, 1.0));
          rGl = 1.0 - clamp(bar, 0.0, 1.0); rLit = step(60.0, rCode) * rGl; rRough = mix(0.5, 0.06, rGl); rNrm = 0.0;
        } else if (rCode > 70.5 && rCode < 95.5) {
          // a dormer's window: a white frame and sash bar round two lights; vRUv is metres across and up the face
          float W = 1.1, Hh = 1.45, u = vRUv.x, v = vRUv.y;
          float fr = 1.0 - step(0.1, u) * step(u, W - 0.1) * step(0.12, v) * step(v, Hh - 0.1);
          fr = max(fr, step(abs(v - Hh * 0.55), 0.03));
          float mpp = max(fwidth(u), fwidth(v));
          fr = mix(0.4, fr, clamp(1.0 - mpp * 6.0, 0.0, 1.0));
          diffuseColor.rgb = mix(vec3(0.025, 0.028, 0.03), diffuseColor.rgb, fr);
          rGl = 1.0 - fr; rLit = step(85.0, rCode) * rGl; rRough = mix(0.6, 0.08, rGl); rNrm = 0.0;
        } else if (rCode > 145.5 && rCode < 175.5) {
          // standing-seam zinc (or copper gone green): a seam every half metre down the slope, a soft metallic sheen
          float mpp = max(fwidth(vRUv.x), 1e-4);
          float seam = step(fract(vRUv.x / 0.52), 0.06) * clamp(1.0 - mpp * 10.0, 0.0, 1.0);
          diffuseColor.rgb *= (0.94 + 0.1 * rh(vec2(floor(vRUv.x / 0.52), floor(vRUv.y / 3.0)))) * (1.0 + 0.35 * seam);
          rRough = 0.42; rMet = rCode < 160.0 ? 0.45 : 0.2; rNrm = 0.0;
        } else if (rCode > 195.5 && rCode < 215.5) {
          // timber decking on a roof terrace
          float mpp = max(fwidth(vRUv.y), 1e-4);
          float gap = step(fract(vRUv.y / 0.15), 0.12) * clamp(1.0 - mpp * 12.0, 0.0, 1.0);
          diffuseColor.rgb *= (0.85 + 0.25 * rh(vec2(floor(vRUv.y / 0.15), floor(vRUv.x / 2.4)))) * (1.0 - 0.5 * gap);
          rRough = 0.85; rNrm = 0.0;
        } else {
          #ifdef USE_MAP
            vec4 tx = texture2D(map, vTexUv);
            float tl = dot(tx.rgb, vec3(0.299, 0.587, 0.114));
            // pitched roofs show the slate texture; flat roofs are felt and gravel: just its grain
            diffuseColor.rgb *= mix(vec3(0.75 + tl * 0.5), tx.rgb * 1.5, vP);
          #endif
          diffuseColor.rgb *= 0.88 + 0.24 * rh(floor(vTexUv * 3.0));
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = rRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = rMet;')
      .replace('#include <normal_fragment_maps>', `
        #ifdef USE_NORMALMAP_TANGENTSPACE
          if (rNrm > 0.5) {
            vec3 mapN = texture2D(normalMap, vTexUv).xyz * 2.0 - 1.0;
            mapN.xy *= 0.9 * vP + 0.25;
            normal = normalize(tbn * mapN);
          }
        #endif`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += rLit * vec3(1.0, 0.68, 0.4) * 0.55;');
  };
  return atmo(m);
}

// ------------------------------------------------------------------ geometry
const NOB = [7, 0, 9, 0];
// i: the base triangles; d: detail triangles (parapets, dormers, rooflights, roof terraces, bay windows) that far tiles skip
class Buf {
  constructor() { this.p = []; this.n = []; this.c = []; this.b = []; this.w = []; this.ex = []; this.i = []; this.d = []; }
  v(x, y, z, nx, ny, nz, col, b, wu, wv, ex = 0) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.c.push(col.r, col.g, col.b);
    const bb = b || NOB;
    this.b.push(bb[0], bb[1], bb[2], bb[3]);
    this.w.push(wu, wv); this.ex.push(ex);
    return this.p.length / 3 - 1;
  }
  geo(wall) {
    // compact attributes: ~42 bytes a vertex (byte normals and colours)
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    // (plain loops: Int8Array.from with a map function was a quarter of a second of the build at every university)
    const n0 = this.n, c0 = this.c, N = new Int8Array(n0.length), C = new Uint8Array(c0.length);
    for (let i = 0; i < n0.length; i++) N[i] = Math.round(n0[i] * 127);
    for (let i = 0; i < c0.length; i++) { const v = c0[i]; C[i] = Math.round((v > 1 ? 1 : v < 0 ? 0 : v) * 255); }
    g.setAttribute('normal', new THREE.BufferAttribute(N, 3, true));
    g.setAttribute('color', new THREE.BufferAttribute(C, 3, true));
    // uv carries metres along and up each wall (or across a roof): the facade layout and the texture scale both use it
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.w, 2));
    if (wall) g.setAttribute('aB', new THREE.Float32BufferAttribute(this.b, 4));
    else { const e0 = this.ex, E = new Uint8Array(e0.length); for (let i = 0; i < e0.length; i++) E[i] = Math.round(e0[i] * 255); g.setAttribute('aP', new THREE.BufferAttribute(E, 1, true)); }
    const n = this.p.length / 3, ni = this.i.length;
    const idx = new (n > 65535 ? Uint32Array : Uint16Array)(ni + this.d.length);
    idx.set(this.i); idx.set(this.d, ni);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    g.userData.nBase = ni;
    this.p = this.n = this.c = this.b = this.w = this.ex = this.i = this.d = null;
    return g;
  }
}

// push a triangle into idx so that it faces along (nx, ny, nz)
function triTo(buf, idx, a, b, c, nx, ny, nz) {
  const P = buf.p;
  const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
  const ux = P[b * 3] - ax, uy = P[b * 3 + 1] - ay, uz = P[b * 3 + 2] - az, vx = P[c * 3] - ax, vy = P[c * 3 + 1] - ay, vz = P[c * 3 + 2] - az;
  const d = (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz;
  if (d >= 0) idx.push(a, b, c); else idx.push(a, c, b);
}

// a flat quad (corners in order round it) in the roof buffer, facing n, with uv in metres across it (u along p0 -> p1,
// v along p0 -> p3) and its covering code (see roofMaterial)
function quadR(buf, idx, q, n, col, code, uvs = null) {
  const [p0, p1, , p3] = q;
  const ex = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], ey = [p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]];
  const lx = Math.hypot(...ex) || 1, ly = Math.hypot(...ey) || 1;
  const uv = uvs || q.map((p) => {
    const d = [p[0] - p0[0], p[1] - p0[1], p[2] - p0[2]];
    return [(d[0] * ex[0] + d[1] * ex[1] + d[2] * ex[2]) / lx, (d[0] * ey[0] + d[1] * ey[1] + d[2] * ey[2]) / ly];
  });
  const v = q.map((p, k) => buf.v(p[0], p[1], p[2], n[0], n[1], n[2], col, null, uv[k][0], uv[k][1], code));
  triTo(buf, idx, v[0], v[1], v[2], ...n); triTo(buf, idx, v[0], v[2], v[3], ...n);
}

const dec = (f) => { const o = []; for (let i = 0; i < f.length; i += 2) o.push([f[i] / 10, f[i + 1] / 10]); return o; };
const ringArea = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const [x0, z0] = r[i], [x1, z1] = r[(i + 1) % r.length]; a += x0 * z1 - x1 * z0; } return a / 2; };

function walls(buf, ring, y0, y1, col, st, seed, shops = null, era = 0, fronts = null) {
  // one continuous u along the ring, but each wall gets its own bay layout (its length) so windows centre on it
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i], [x1, z1] = ring[(i + 1) % ring.length];
    const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz);
    if (L < 0.05) continue;
    const nx = dz / L, nz = -dx / L;
    const sk = shops && y0 < 0.7 ? shops.get(i) : undefined;
    const fk = fronts && y0 < 0.7 ? fronts.get(i) : undefined;
    const b = [(sk === undefined ? st : st + 16 * (sk + 1)) + 128 * era + (fk === undefined ? 0 : 1024 * (fk + 1)), seed, L, y1];
    const a = buf.v(x0, y0, z0, nx, 0, nz, col, b, 0, y0);
    const bb = buf.v(x1, y0, z1, nx, 0, nz, col, b, L, y0);
    const c = buf.v(x1, y1, z1, nx, 0, nz, col, b, L, y1);
    const d = buf.v(x0, y1, z0, nx, 0, nz, col, b, 0, y1);
    buf.i.push(a, d, bb, bb, d, c);
  }
}

function flatRoof(buf, outer, holes, y, col, pitched = 0) {
  const tri = THREE.ShapeUtils.triangulateShape(outer.map(([x, z]) => new THREE.Vector2(x, z)), holes.map((h) => h.map(([x, z]) => new THREE.Vector2(x, z))));
  const all = outer.concat(...holes);
  const base = buf.p.length / 3;
  all.forEach(([x, z]) => buf.v(x, y, z, 0, 1, 0, col, null, x, z, pitched));
  tri.forEach(([a, b, c]) => {
    const [ax, az] = all[a], [bx, bz] = all[b], [cx, cz] = all[c];
    // keep the face pointing up
    const cr = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (cr < 0) buf.i.push(base + a, base + b, base + c);
    else buf.i.push(base + a, base + c, base + b);
  });
}

// oriented bounding rectangle of a ring: centre, long axis, half-lengths, and how well it fills the ring
function obb(r) {
  let best = null;
  for (let i = 0; i < r.length; i++) {
    const [x0, z0] = r[i], [x1, z1] = r[(i + 1) % r.length];
    const L = Math.hypot(x1 - x0, z1 - z0);
    if (L < 0.5) continue;
    const ux = (x1 - x0) / L, uz = (z1 - z0) / L;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    r.forEach(([x, z]) => { const a = x * ux + z * uz, b = -x * uz + z * ux; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); });
    const ar = (a1 - a0) * (b1 - b0);
    if (!best || ar < best.ar) best = { ar, ux, uz, a0, a1, b0, b1 };
  }
  if (!best) return null;
  let { ux, uz, a0, a1, b0, b1 } = best;
  if (b1 - b0 > a1 - a0) { [ux, uz] = [-uz, ux]; [a0, a1, b0, b1] = [b0, b1, -a1, -a0]; }
  const ca = (a0 + a1) / 2, cb = (b0 + b1) / 2;
  return { cx: ca * ux - cb * uz, cz: ca * uz + cb * ux, ux, uz, hl: (a1 - a0) / 2, hw: (b1 - b0) / 2, fill: Math.abs(ringArea(r)) / best.ar };
}

// gabled (hip = 0) or hipped roof on a rectangle, eaves at y, ridge at y + rh, ridge along the long axis
function pitchedRoof(buf, wallBuf, o, y, rh, hip, col, wallCol, st, seed, code = 1) {
  const { cx, cz, ux, uz, hl, hw } = o;
  const P = (a, b, yy) => [cx + a * ux - b * uz, yy, cz + a * uz + b * ux];
  const hr = hip ? Math.min(hl * 0.8, hw) : 0;
  const E = [P(-hl, -hw, y), P(hl, -hw, y), P(hl, hw, y), P(-hl, hw, y)];
  const R0 = P(-hl + hr, 0, y + rh), R1 = P(hl - hr, 0, y + rh);
  const tri = (a, b, c) => {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
    if (n[1] < 0) { [b, c] = [c, b]; n = n.map((v) => -v); }
    const l = Math.hypot(...n) || 1;
    const i0 = buf.v(a[0], a[1], a[2], n[0] / l, n[1] / l, n[2] / l, col, null, a[0] * ux + a[2] * uz, (a[1] - y) * 1.6 + (-a[0] * uz + a[2] * ux), code);
    const i1 = buf.v(b[0], b[1], b[2], n[0] / l, n[1] / l, n[2] / l, col, null, b[0] * ux + b[2] * uz, (b[1] - y) * 1.6 + (-b[0] * uz + b[2] * ux), code);
    const i2 = buf.v(c[0], c[1], c[2], n[0] / l, n[1] / l, n[2] / l, col, null, c[0] * ux + c[2] * uz, (c[1] - y) * 1.6 + (-c[0] * uz + c[2] * ux), code);
    buf.i.push(i0, i1, i2);
  };
  // the two long slopes
  tri(E[0], E[1], R1); tri(E[0], R1, R0);
  tri(E[2], E[3], R0); tri(E[2], R0, R1);
  if (hip) { tri(E[1], E[2], R1); tri(E[3], E[0], R0); }
  else {
    // gable ends are wall
    [[E[1], E[2], R1], [E[3], E[0], R0]].forEach(([a, b, c]) => {
      const dx = b[0] - a[0], dz = b[2] - a[2], L = Math.hypot(dx, dz);
      const nx = dz / L, nz = -dx / L;
      const bb = [st, seed, L, y + rh];
      const i0 = wallBuf.v(a[0], a[1], a[2], nx, 0, nz, wallCol, bb, 0, a[1]);
      const i1 = wallBuf.v(b[0], b[1], b[2], nx, 0, nz, wallCol, bb, L, b[1]);
      const i2 = wallBuf.v(c[0], c[1], c[2], nx, 0, nz, wallCol, bb, L / 2, c[1]);
      wallBuf.i.push(i0, i2, i1);
    });
  }
}

function domeRoof(buf, o, y, rh, col) {
  const rad = Math.max(o.hl, o.hw), seg = 28, rings = 8;
  const base = buf.p.length / 3;
  for (let j = 0; j <= rings; j++) {
    const t = (j / rings) * Math.PI / 2;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const sx = Math.cos(a) * Math.cos(t), sz = Math.sin(a) * Math.cos(t), sy = Math.sin(t);
      const x = o.cx + (sx * o.hl * o.ux - sz * o.hw * o.uz), z = o.cz + (sx * o.hl * o.uz + sz * o.hw * o.ux);
      buf.v(x, y + sy * rh, z, sx, sy, sz, col, null, a * rad, t * rad, 0.4);
    }
  }
  for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) {
    const a = base + j * (seg + 1) + i, b = a + seg + 1;
    buf.i.push(a, b, a + 1, a + 1, b, b + 1);
  }
}

const fract = (v) => v - Math.floor(v);
const hsh = (s, k) => fract(Math.sin(s * 127.1 + k * 311.7) * 43758.5453);
const inRing = (x, z, ring) => { let ins = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, zi] = ring[i], [xj, zj] = ring[j]; if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi) ins = !ins; } return ins; };
// the local frame of a rectangle o: a along its long axis, b across it
const frame = (o) => ({
  P: (a, b, y) => [o.cx + a * o.ux - b * o.uz, y, o.cz + a * o.uz + b * o.ux],
  D: (da, db) => [da * o.ux - db * o.uz, 0, da * o.uz + db * o.ux],
});
const nrm3 = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };

// a parapet round a flat roof: the coping along the wall top (yTop) and the parapet's inner face down to the roof (yRoof),
// as one strip from the wall line to a line `inset` inside it, light at the coping, the wall's colour in shade below.
// Holes (courtyards) get one too, facing back into the roof
function parapet(buf, ringIn, isHole, yTop, yRoof, inset, copCol, inCol) {
  const ring = ringIn.filter((p, i) => { const q = ringIn[(i + 1) % ringIn.length]; return Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.05; });
  const n = ring.length;
  if (n < 3) return;
  const sg = Math.sign(ringArea(ring)) * (isHole ? -1 : 1);
  const en = ring.map(([x0, z0], i) => { const [x1, z1] = ring[(i + 1) % n]; const L = Math.hypot(x1 - x0, z1 - z0); return [(-(z1 - z0) / L) * sg, ((x1 - x0) / L) * sg]; });
  const T = [], C = [];
  ring.forEach(([x, z], i) => {
    const n0 = en[(i + n - 1) % n], n1 = en[i];
    let mx = n0[0] + n1[0], mz = n0[1] + n1[1];
    const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
    const k = inset / Math.max(0.4, mx * n1[0] + mz * n1[1]);
    const tn = nrm3([mx * 0.5, 0.86, mz * 0.5]), cn = nrm3([mx * 0.92, 0.38, mz * 0.92]);
    T.push(buf.v(x, yTop, z, tn[0], tn[1], tn[2], copCol, null, i, 0, rcv('plain')));
    C.push(buf.v(x + mx * k, yRoof, z + mz * k, cn[0], cn[1], cn[2], inCol, null, i, 1, rcv('plain')));
  });
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, f = [en[i][0] * 0.9, 0.45, en[i][1] * 0.9];
    triTo(buf, buf.d, T[i], T[j], C[j], ...f); triTo(buf, buf.d, T[i], C[j], C[i], ...f);
  }
}

// a dormer on a mansard slope: its window face just behind the eave line at E0 along the outward direction (da, db),
// centred c along the eave, cheeks and a flat lead top running back into the roof
const FRAME = new THREE.Color('#e6e2d8');
function dormer(buf, F, da, db, E0, c, y, lead, lit) {
  const ta = -db, tb = da; // along the eave
  const at = (e, t, yy) => F.P(da * e + ta * t, db * e + tb * t, yy);
  const f = E0 - 0.08, bk = E0 - 0.75, y0 = y + 0.25, y1 = y + 1.7, y2 = y + 1.76;
  const out = F.D(da, db), side = F.D(ta, tb);
  quadR(buf, buf.d, [at(f, c - 0.55, y0), at(f, c + 0.55, y0), at(f, c + 0.55, y1), at(f, c - 0.55, y1)], out, FRAME, rcv(lit ? 'winLit' : 'win'),
    [[0, 0], [1.1, 0], [1.1, 1.45], [0, 1.45]]);
  [-1, 1].forEach((sd) => {
    const t = c + sd * 0.55;
    quadR(buf, buf.d, [at(f, t, y0), at(bk, t, y0), at(bk, t, y2), at(f, t, y1)], side.map((v) => v * sd), lead, rcv('plain'));
  });
  quadR(buf, buf.d, [at(f + 0.08, c - 0.62, y2), at(f + 0.08, c + 0.62, y2), at(bk, c + 0.62, y2 + 0.06), at(bk, c - 0.62, y2 + 0.06)], [0, 1, 0], lead, rcv('zinc'));
}

// a mansard on the rectangle o: steep slopes from just behind the parapet (foot at y) up to a flat top mh above, on the
// two ends only (a terrace house between its party walls) or all round (a block); dormers in the slopes when asked.
// Returns false when the rectangle is too small for one
function mansard(roofs, wallBuf, o, y, mh, all, col, code, topCol, wallCol, st, seed, dormers) {
  const F = frame(o), run = 0.85, dy = mh - 0.1, y1 = y + dy;
  const A0 = o.hl - 0.3, B0 = all ? o.hw - 0.3 : o.hw, A1 = A0 - run, B1 = all ? B0 - run : B0;
  if (A1 < 0.6 || B1 < 0.6) return false;
  const slope = (da, db) => nrm3([...F.D(da * dy, db * dy)].map((v, i) => (i === 1 ? run : v)));
  [-1, 1].forEach((sd) => {
    quadR(roofs, roofs.i, [F.P(sd * A0, -B0, y), F.P(sd * A0, B0, y), F.P(sd * A1, B1, y1), F.P(sd * A1, -B1, y1)], slope(sd, 0), col, code);
    if (all) quadR(roofs, roofs.i, [F.P(-A0, sd * B0, y), F.P(A0, sd * B0, y), F.P(A1, sd * B1, y1), F.P(-A1, sd * B1, y1)], slope(0, sd), col, code);
    else {
      // the mansard's ends on the party walls
      const nn = F.D(0, sd), L = 2 * A0, bb = [st, seed, L, y1];
      const q = [F.P(-A0, sd * B0, y), F.P(A0, sd * B0, y), F.P(A1, sd * B0, y1), F.P(-A1, sd * B0, y1)], u = [0, L, A0 + A1, A0 - A1];
      const v = q.map((p, k) => wallBuf.v(p[0], p[1], p[2], nn[0], 0, nn[2], wallCol, bb, u[k], p[1]));
      triTo(wallBuf, wallBuf.i, v[0], v[1], v[2], nn[0], 0, nn[2]); triTo(wallBuf, wallBuf.i, v[0], v[2], v[3], nn[0], 0, nn[2]);
    }
  });
  quadR(roofs, roofs.i, [F.P(-A1, -B1, y1), F.P(A1, -B1, y1), F.P(A1, B1, y1), F.P(-A1, B1, y1)], [0, 1, 0], topCol, rcv('felt'), [[F.P(-A1, -B1, 0)[0], F.P(-A1, -B1, 0)[2]], [F.P(A1, -B1, 0)[0], F.P(A1, -B1, 0)[2]], [F.P(A1, B1, 0)[0], F.P(A1, B1, 0)[2]], [F.P(-A1, B1, 0)[0], F.P(-A1, B1, 0)[2]]]);
  if (dormers) {
    if (!all) {
      const n = Math.max(1, Math.min(3, Math.round((2 * B0) / 2.4)));
      [-1, 1].forEach((sd) => { for (let j = 0; j < n; j++) dormer(roofs, F, sd, 0, A0, (j + 0.5 - n / 2) * ((2 * B0) / n), y, LEADC, hsh(seed, j + sd * 5) < 0.14); });
    } else {
      const n = Math.min(12, Math.floor((2 * A1) / 3.0));
      [-1, 1].forEach((sd) => { for (let j = 0; j < n; j++) dormer(roofs, F, 0, sd, B0, -((j + 0.5 - n / 2) * ((2 * A1) / n)), y, LEADC, hsh(seed, j + sd * 17) < 0.14); });
    }
  }
  return true;
}
const LEADC = new THREE.Color('#4f5459');

// a modern block's top storey set back behind a terrace: glazed walls in a zinc-grey frame, a zinc roof
function setback(roofs, wallBuf, o, outer, y, mh, seed) {
  const F = frame(o), A = o.hl - 1.8, B = o.hw - 1.8;
  if (A < 3 || B < 3) return false;
  let ring = [F.P(-A, -B, 0), F.P(A, -B, 0), F.P(A, B, 0), F.P(-A, B, 0)].map((p) => [p[0], p[2]]);
  if (!ring.every(([x, z]) => inRing(x, z, outer))) return false;
  if (Math.sign(ringArea(ring)) !== Math.sign(ringArea(outer))) ring = ring.reverse();
  const zc = new THREE.Color('#6a7075').multiplyScalar(0.92 + 0.16 * hsh(seed, 3));
  walls(wallBuf, ring, y, y + mh, zc, 3, seed);
  quadR(roofs, roofs.i, [F.P(-A, -B, y + mh), F.P(A, -B, y + mh), F.P(A, B, y + mh), F.P(-A, B, y + mh)], [0, 1, 0], zc, rcv('zinc'));
  return { A, B };
}

// rooflights let into a pitched roof's long slopes (eaves at y, ridge rh above)
function slopeLights(roofs, o, y, rh, hip, seed) {
  const F = frame(o), hr = hip ? Math.min(o.hl * 0.8, o.hw) : 0, sl = Math.hypot(o.hw, rh);
  if (sl < 2.4) return;
  const n = 1 + Math.floor(hsh(seed, 21) * 2);
  for (let j = 0; j < n; j++) {
    const sd = hsh(seed, 22 + j) < 0.5 ? -1 : 1;
    const ac = (hsh(seed, 24 + j) - 0.5) * Math.max(0, (o.hl - hr) * 2 - 2);
    const t0 = 0.25, t1 = t0 + 1.0 / sl;
    const nn = nrm3([...F.D(0, sd * rh)].map((v, i) => (i === 1 ? o.hw : v)));
    const at = (a, t) => { const p = F.P(a, sd * o.hw * (1 - t), y + rh * t); return [p[0] + nn[0] * 0.05, p[1] + nn[1] * 0.05, p[2] + nn[2] * 0.05]; };
    quadR(roofs, roofs.d, [at(ac - 0.4, t0), at(ac + 0.4, t0), at(ac + 0.4, t1), at(ac - 0.4, t1)], nn, LEADC, rcv(hsh(seed, 26 + j) < 0.12 ? 'glassLit' : 'glass'));
  }
}

const hexCol = (h, fb) => new THREE.Color(h || fb);

// facade periods (bake_city.py): 0 as classified, 1 Georgian and Regency, 2 Victorian, 3 inter-war Portland stone, 4 post-war concrete
// the doors of a front: one bay in each house, three bays to a Georgian house and two to a Victorian one, houses mirrored in
// pairs (the facade shader lays them out the same way)
function frontBays(L, st, era) {
  const bay = STYLES[st].bay, nb = Math.max(1, Math.floor(L / bay + 0.25)), per = era === 1 ? 3 : 2;
  const out = [];
  for (let b = 0; b < nb; b++) {
    const j = Math.floor(b / per), k = b - j * per;
    out.push(k === (j % 2 === 0 ? 0 : per - 1) ? 'door' : (k === (j % 2 === 0 ? 1 : 0) ? 'bay' : ''));
  }
  return { bw: L / nb, kinds: out };
}

// black area railings: one quad per run, the bars, rails and spear heads cut out in the shader
function railMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: '#0b0c0d', roughness: 0.42, metalness: 0.55, side: THREE.DoubleSide, transparent: true });
  m.userData.key = 'city-rail';
  m.userData.patch = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRw;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvRw = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRw;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float u = vRw.x, y = vRw.y, sp = 0.125;
          float d = abs(fract(u / sp) - 0.5) * sp;
          float px = max(fwidth(u), fwidth(y));
          // square bars with spear heads above the top rail, a bottom rail near the kerb; never thinner than a pixel
          float head = smoothstep(0.93, 0.985, y) * (1.0 - smoothstep(0.985, 1.06, y));
          float hw = 0.0095 + 0.02 * head;
          float bar = 1.0 - smoothstep(hw - px * 0.5, hw + px * 0.5, d);
          float rails = max(1.0 - smoothstep(0.02 - px * 0.5, 0.02 + px * 0.5, abs(y - 0.9)), 1.0 - smoothstep(0.018 - px * 0.5, 0.018 + px * 0.5, abs(y - 0.1)));
          float cov = max(bar, rails);
          // further off the bars blur into the railing's average cover, then fade out
          float far = smoothstep(0.015, 0.05, px);
          cov = mix(cov, 0.3, far) * (1.0 - smoothstep(0.12, 0.3, px));
          if (cov < 0.02) discard;
          diffuseColor.a *= cov;
        }`);
  };
  return atmo(m);
}

// ------------------------------------------------------------------ the city
// opts: { mobile, H, site, keep(x, z): false where trees and lamps must not go, skip(x, z): true for buildings a hand-built
// landmark replaces, shade(x, z): false where the instanced pieces (trees) must cast no shadow, even near the campus (a
// sun gap kept open for a hand-built campus), paint(ctx, toPx, k): draws hand-built ground (a campus) over the map }
// buildCity runs it all at once; buildCityGen yields between steps (every 150 buildings, each tile's meshes, each
// layer of the map), so the intro can build the city a slice at a time while the clouds are on screen
export function buildCity(city, opts) { return runGen(buildCityGen(city, opts)); }
export function* buildCityGen(city, { mobile, H, site, keep = () => true, skip = () => false, shade = null, paint = null, views: camViews = null }) {
  // (a string yielded names the phase that starts there: the engine's slices time each phase's work, state.timing.busy)
  yield 'city:setup';
  const { data, tex } = city;
  const group = new THREE.Group();
  const r = rng(site === 'ucl' ? 2024 : 2025);
  // geometry is split into 400 m tiles so the camera and the sun's shadow pass only draw the tiles they can see,
  // and only tiles near the campus cast shadows at all
  const TILE = 400, CAST_R = 850;
  const tileOf = (x, z) => Math.floor((x + H) / TILE) * 1000 + Math.floor((z + H) / TILE);
  // (a tile's buildings that shade() keeps from casting are a tile of their own, its key + 500: centred on the same
  // place, never casting)
  const tileC = (k) => [Math.floor(k / 1000) * TILE - H + TILE / 2, (k % 500) * TILE - H + TILE / 2];
  const tiles = new Map();
  const tile = (x, z) => {
    const k = tileOf(x, z) + (shade && !shade(x, z) ? 500 : 0);
    if (!tiles.has(k)) tiles.set(k, { walls: new Buf(), roofs: new Buf() });
    return tiles.get(k);
  };
  const chim = [];
  const R = mobile ? 1050 : H;
  const m4 = new THREE.Matrix4(), q0 = new THREE.Quaternion();
  const SLATE = ['#4c525a', '#575b61', '#41464d', '#5d6064', '#50555c'];
  const FLAT = ['#6f6e6b', '#7c7a75', '#615f5c', '#86837c', '#5a5a58'];
  const footprints = [];
  // ground-floor shopfronts: building index -> (wall index -> kind), from mapped shops, cafes, pubs and banks
  const shopAt = new Map();
  const SF = data.sf || [];
  for (let i = 0; i + 2 < SF.length; i += 3) {
    if (!shopAt.has(SF[i])) shopAt.set(SF[i], new Map());
    shopAt.get(SF[i]).set(SF[i + 1], SF[i + 2]);
  }
  const shopGlow = [];
  // facade periods and the street fronts of the period terraces (doors, railings, bay windows)
  const ERA = data.e || '';
  const frontAt = new Map();
  const EF = data.ef || [];
  for (let i = 0; i + 2 < EF.length; i += 3) {
    if (!frontAt.has(EF[i])) frontAt.set(EF[i], new Map());
    frontAt.get(EF[i]).set(EF[i + 1], EF[i + 2]);
  }
  const rail = { p: [], n: [], w: [], i: [] };
  const areaPaint = [];
  const LEAD = new THREE.Color('#5a5f64');
  const DRESS_R = mobile ? 500 : 1100;
  // parapets round the flat roofs out to PAR_R; planters on the roof terraces
  const PAR_R = mobile ? 700 : 1600;
  const PLANTER = ['#3e5a2b', '#4a6631', '#38512a', '#56703a'];
  let nBays = 0;
  // the river (the Thames and the Lea as mapped, out to RIVER_R) runs WL metres below the streets, between granite
  // walls. Where it crosses the map, the map's ground has it cut out of its texture's alpha; beyond the map, it is cut
  // out of the far ground (farGeo, which the callers draw). If that cut fails, the river stays flush as before.
  const rv = (data.rv || []).map((p) => p.map(dec));
  // is (x, z) on the river as mapped, or within m metres of its bank? (exact, for the map's own water areas)
  const rvBox = rv.map((rings) => { let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; rings[0].forEach(([x, z]) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }); return [x0, x1, z0, z1]; });
  // (The river's outline runs to thousands of edges, and its box takes in most of the map, so testing every edge for
  // every building, dock vertex and water triangle was 0.2-0.4 s of the build. Each outline's edges are indexed once,
  // when first asked: by 25 m band of z for the crossing test, which only an edge spanning z can pass, and by 25 m cell
  // for the distance, which only an edge whose box comes within m can pass. The same edges, the same sums: exact)
  const RG = 25, rvIdx = [];
  const rvIndex = (i) => {
    const E = [], band = new Map(), cell = new Map();
    const add = (m, k, e) => { let l = m.get(k); if (!l) m.set(k, (l = [])); l.push(e); };
    rv[i].forEach((ring) => {
      for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
        const [xa, za] = ring[a], [xb, zb] = ring[b], e = E.length;
        E.push(xa, za, xb, zb);
        for (let k = Math.floor(Math.min(za, zb) / RG); k <= Math.floor(Math.max(za, zb) / RG); k++) add(band, k, e);
        const cx0 = Math.floor(Math.min(xa, xb) / RG), cx1 = Math.floor(Math.max(xa, xb) / RG);
        for (let k = Math.floor(Math.min(za, zb) / RG); k <= Math.floor(Math.max(za, zb) / RG); k++) for (let c = cx0; c <= cx1; c++) add(cell, c * 100003 + k, e);
      }
    });
    return (rvIdx[i] = { E, band, cell });
  };
  const onRiver = (x, z, m) => rv.some((rings, i) => {
    const [x0, x1, z0, z1] = rvBox[i];
    if (x < x0 - m || x > x1 + m || z < z0 - m || z > z1 + m) return false;
    const { E, band, cell } = rvIdx[i] || rvIndex(i);
    let ins = false;
    const bl = band.get(Math.floor(z / RG));
    if (bl) for (const e of bl) {
      const xa = E[e], za = E[e + 1], xb = E[e + 2], zb = E[e + 3];
      if ((za > z) !== (zb > z) && x < ((xb - xa) * (z - za)) / (zb - za + 1e-12) + xa) ins = !ins;
    }
    if (ins) return true;
    if (!(m > 0)) return false;
    for (let k = Math.floor((z - m) / RG); k <= Math.floor((z + m) / RG); k++) for (let c = Math.floor((x - m) / RG); c <= Math.floor((x + m) / RG); c++) {
      const cl = cell.get(c * 100003 + k);
      if (cl) for (const e of cl) {
        const xa = E[e], za = E[e + 1], xb = E[e + 2], zb = E[e + 3];
        const dx = xb - xa, dz = zb - za, t = Math.max(0, Math.min(1, ((x - xa) * dx + (z - za) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.hypot(x - xa - dx * t, z - za - dz * t) < m) return true;
      }
    }
    return false;
  });
  // canals and locks (lv 1) and docks and basins (lv 2), as flagged by the bake (dk: area index, level): set below their
  // towpath or quay between walls, cut out of the map's ground's alpha like the river. Clipped to the map, and clear of
  // the river; pieces may meet edge to edge (a canal and its locks), and those that overlap another are left out.
  const DROP = [0, 0.95, 1.7];
  // a flat square (+-half, in the shape plane: x, -z) with holes cut in it (each [outer, ...islands]; the islands are
  // put back as land). Checked by area; null if the triangulation fails.
  const planeCut = (half, holes) => {
    try {
      const V = (x, z) => new THREE.Vector2(x, -z);
      const contour = [V(-half, half), V(half, half), V(half, -half), V(-half, -half)];
      const hs = [], isl = [];
      let cut = 0;
      holes.forEach((rings) => {
        hs.push(rings[0].map(([x, z]) => V(x, z)));
        cut += Math.abs(ringArea(rings[0]));
        rings.slice(1).forEach((r2) => { isl.push(r2.map(([x, z]) => V(x, z))); cut -= Math.abs(ringArea(r2)); });
      });
      const P = [], I = [];
      const add = (outer, inner) => {
        const faces = THREE.ShapeUtils.triangulateShape(outer, inner);
        const o = P.length / 3;
        [outer, ...inner].forEach((r2) => r2.forEach((v) => P.push(v.x, v.y, 0)));
        faces.forEach(([a, b, c]) => {
          const ax = P[(o + a) * 3], ay = P[(o + a) * 3 + 1], bx = P[(o + b) * 3], by = P[(o + b) * 3 + 1], cx = P[(o + c) * 3], cy = P[(o + c) * 3 + 1];
          // every face up (+z in the shape's plane, +y once laid flat)
          if ((bx - ax) * (cy - ay) - (cx - ax) * (by - ay) >= 0) I.push(o + a, o + b, o + c); else I.push(o + a, o + c, o + b);
        });
      };
      add(contour, hs);
      isl.forEach((r2) => add(r2, []));
      let got = 0;
      for (let i = 0; i < I.length; i += 3) {
        const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3;
        got += Math.abs((P[b] - P[a]) * (P[c + 1] - P[a + 1]) - (P[c] - P[a]) * (P[b + 1] - P[a + 1])) / 2;
      }
      // the triangulation must leave exactly the holes' area uncovered
      if (Math.abs(4 * half * half - cut - got) >= Math.max(40, cut * 0.02)) return null;
      const n = P.length / 3, N = new Float32Array(n * 3), UV = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) { N[i * 3 + 2] = 1; UV[i * 2] = P[i * 3] / (2 * half) + 0.5; UV[i * 2 + 1] = P[i * 3 + 1] / (2 * half) + 0.5; }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(UV, 2));
      g.setIndex(I);
      return g;
    } catch { return null; }
  };
  // a ring clipped to the square |x|, |z| <= B (Sutherland-Hodgman)
  const clipSq = (ring, B) => {
    let out = ring;
    for (const [ax, sg] of [[0, 1], [0, -1], [1, 1], [1, -1]]) {
      const inp = out; out = [];
      for (let i = 0; i < inp.length; i++) {
        const P = inp[i], Q = inp[(i + 1) % inp.length];
        const pin = sg * P[ax] <= B, qin = sg * Q[ax] <= B;
        if (pin) out.push(P);
        if (pin !== qin) { const t = (sg * B - P[ax]) / (Q[ax] - P[ax]); out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]); }
      }
      if (out.length < 3) return [];
    }
    return out;
  };
  let docks = [];
  const dockLog = [];
  {
    const DK = data.dk || [], cand = [];
    for (let i = 0; i + 1 < DK.length; i += 2) {
      const a = data.a[DK[i]];
      if (!a || !DROP[DK[i + 1]]) continue;
      const rings = [dec(a[1]), ...a.slice(2).map(dec)].map((r2) => clipSq(r2, H - 4)).filter((r2) => r2.length >= 3);
      if (!rings.length) continue;
      const ar = Math.abs(ringArea(rings[0]));
      if (ar < 80) continue;
      if (rings[0].some(([x, z], i) => i % 3 === 0 && onRiver(x, z, 3))) continue;
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      rings[0].forEach(([x, z]) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); });
      cand.push({ ai: DK[i], lv: DK[i + 1], y: -DROP[DK[i + 1]], rings, ar, bb: [x0, x1, z0, z1] });
    }
    cand.sort((p, q) => q.ar - p.ar);
    // the docks whose outlines cross into an accepted one's (not just meeting it) are left out
    const inRing = (ring, x, z) => { let ins = false; for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) { const [xa, za] = ring[a], [xb, zb] = ring[b]; if ((za > z) !== (zb > z) && x < ((xb - xa) * (z - za)) / (zb - za + 1e-12) + xa) ins = !ins; } return ins; };
    const mid = (ring) => { let cx = 0, cz = 0; ring.forEach(([x, z]) => { cx += x; cz += z; }); return [cx / ring.length, cz / ring.length]; };
    const all = [];
    cand.forEach((d) => {
      const hit = (o) => d.bb[0] < o.bb[1] + 2 && d.bb[1] > o.bb[0] - 2 && d.bb[2] < o.bb[3] + 2 && d.bb[3] > o.bb[2] - 2;
      // overlapping, not meeting: a vertex (nudged towards its own middle) inside the other
      const [cx, cz] = mid(d.rings[0]);
      const cross = (o) => hit(o) && d.rings[0].some(([x, z]) => { const l = Math.hypot(cx - x, cz - z) || 1; return inRing(o.rings[0], x + ((cx - x) / l) * 0.6, z + ((cz - z) / l) * 0.6); });
      if (!all.some(cross)) all.push(d);
    });
    docks = all;
    if (cand.length) dockLog.push(`${all.length} of ${cand.length} (${cand.length - all.length} overlapping)`);
  }
  // the docks and basins beyond the map (od, from the skyline extract: West India and Millwall Docks, Limehouse and
  // Shadwell basins, St Katharine Docks, City Road and Paddington basins...): set down like the map's own docks, cut
  // out of the far ground, painted into the river mask (so the outer city keeps off them) and walled by bridges.js.
  // Clear of the river and of each other, else left out.
  let outer = [];
  {
    // each outline drawn in by m metres over its water, so docks that meet edge to edge (Millwall's inner and outer
    // docks, the Royal Victoria and its basin) keep a quay between them, and the far ground's holes never touch
    const drawIn = (ring, ri, m) => {
      const n = ring.length, sg = (ringArea(ring) > 0 ? 1 : -1) * (ri === 0 ? 1 : -1);
      const wn = ring.map(([xa, za], i) => { const [xb, zb] = ring[(i + 1) % n], L = Math.hypot(xb - xa, zb - za) || 1; return [(-(zb - za) / L) * sg, ((xb - xa) / L) * sg]; });
      return ring.map(([x, z], i) => {
        const [ax, az] = wn[(i + n - 1) % n], [bx, bz] = wn[i];
        let mx = ax + bx, mz = az + bz; const l = Math.hypot(mx, mz) || 1; mx /= l; mz /= l;
        const k = Math.min(2, 1 / Math.max(0.5, mx * bx + mz * bz));
        return [x + mx * m * k, z + mz * m * k];
      });
    };
    const cand = [];
    (data.od || []).forEach((p) => {
      const rings = p.map(dec).filter((r2) => r2.length >= 3).map((r2, ri) => drawIn(r2, ri, 1.5));
      if (!rings.length || rings[0].some(([x, z], i) => i % 2 === 0 && onRiver(x, z, 3))) return;
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      rings[0].forEach(([x, z]) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); });
      // wholly outside the map's square
      if (x0 < H + 10 && x1 > -H - 10 && z0 < H + 10 && z1 > -H - 10) return;
      cand.push({ ai: -1, lv: 2, y: -DROP[2], rings, ar: Math.abs(ringArea(rings[0])), bb: [x0, x1, z0, z1], outer: true });
    });
    cand.sort((p, q) => q.ar - p.ar);
    const inR = (ring, x, z) => { let ins = false; for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) { const [xa, za] = ring[a], [xb, zb] = ring[b]; if ((za > z) !== (zb > z) && x < ((xb - xa) * (z - za)) / (zb - za + 1e-12) + xa) ins = !ins; } return ins; };
    cand.forEach((d) => {
      // any touching or overlapping another kept one (its vertices within, or the other's within it) is left out:
      // the far ground's holes must not meet
      const near = (o) => d.bb[0] < o.bb[1] + 4 && d.bb[1] > o.bb[0] - 4 && d.bb[2] < o.bb[3] + 4 && d.bb[3] > o.bb[2] - 4;
      const meets = (o) => near(o) && (d.rings[0].some(([x, z]) => inR(o.rings[0], x, z)) || o.rings[0].some(([x, z]) => inR(d.rings[0], x, z)) || d.rings[0].some(([x, z]) => o.rings[0].some(([u, v]) => Math.hypot(x - u, z - v) < 1.2)));
      if (!outer.some(meets)) outer.push(d);
    });
    if (cand.length) dockLog.push(`outer ${outer.length} of ${cand.length}`);
  }
  // the ground beyond the map: a 60 km square with the river cut out, and, where the river stays clear of the map, the
  // map's own square too (less 6 m, so the two overlap): under the map it is never seen, and costs nothing there. Where
  // the river crosses the map (LSE, King's), the docks are cut out of it one by one instead.
  const crosses = rv.some((rings) => rings.some((r2) => r2.some(([x, z]) => Math.abs(x) < H + 10 && Math.abs(z) < H + 10)));
  const B = H - 6;
  let farGeo = null;
  if (rv.length) {
    const base = crosses ? [[...rv, ...docks.map((d) => d.rings)], rv] : [[...rv, [[[-B, -B], [B, -B], [B, B], [-B, B]]]], [...rv, ...docks.map((d) => d.rings)], rv];
    // first with the outer docks cut out too; if that fails, without them (they are then left out)
    const od = outer.map((d) => d.rings);
    const tries = od.length ? [...base.slice(0, -1).map((t) => [...t, ...od]), ...base] : base;
    for (let i = 0; i < tries.length && !farGeo; i++) {
      farGeo = planeCut(30000, tries[i]);
      if (farGeo && od.length && i >= base.length - 1) outer = [];
      // if only the river alone would cut, the docks stay at street level
      if (farGeo && i === tries.length - 1) docks = [];
      if (farGeo) dockLog.push(`far: ${i === tries.length - 1 ? 'river' : 'river, ' + (!crosses && i % (base.length - 1) === 0 ? 'map square' : 'docks')}${outer.length ? ' and outer docks' : ''}`);
    }
  }
  if (!farGeo) { docks = []; outer = []; }
  const low = !!farGeo;
  const WL = -4.5;
  const doBuilding = (rec, bi) => {
    const [st, h, minhIn, rsIn, rhIn, colH, rcolH, of, ...hf] = rec;
    let minh = minhIn;
    // roof shape (0 flat, 1 gabled, 2 hipped, 3 pyramidal, 4 dome, 5 mansard or gambrel) + 10 * covering (1 glass, 2 zinc, 3 copper)
    const rs = rsIn % 10, rmat = Math.floor(rsIn / 10);
    const outer = dec(of);
    const holes = hf.map(dec);
    let cx = 0, cz = 0; outer.forEach(([x, z]) => { cx += x; cz += z; }); cx /= outer.length; cz /= outer.length;
    if (Math.hypot(cx, cz) > R * 1.02 || skip(cx, cz)) return;
    // moored ships mapped as buildings (HMS President, the Tattershall Castle...): their hulls run down to the lowered water
    if (low && minh < 0.5 && onRiver(cx, cz, 0)) minh = WL - 0.4;
    footprints.push(outer);
    const S = STYLES[st] || STYLES[0];
    const seed = ((Math.abs(of[0] * 31 + of[1] * 17) % 9973) / 9973);
    const col = hexCol(colH, S.tint[Math.floor(seed * S.tint.length) % S.tint.length]);
    const T0 = tile(cx, cz);
    const b = T0.walls, roofs = T0.roofs;
    const a = Math.abs(ringArea(outer));
    let rs2 = rs, rh = rhIn;
    const era = +ERA[bi] || 0;
    const terr = ['stock', 'stucco', 'redbrick'].includes(S.k);
    const modern = era === 4 || st === 3 || st === 5;
    const dist = Math.hypot(cx, cz);
    const s2 = fract(seed * 7.31), s3 = fract(seed * 13.7);
    const o = (rs2 || terr || modern) ? obb(outer) : null;
    // mansards: 1 a terrace house's (slopes front and back, party walls at the sides), 2 a block's (slopes all round),
    // 3 a modern block's glazed, zinc-grey top storey set back behind a roof terrace
    let mans = 0;
    if (rs2 === 5) { rs2 = 0; if (o && o.fill > 0.8 && h - minh > 8) mans = a < 420 && o.hl > 1.3 * o.hw ? 1 : 2; }
    // London terraces: individually mapped houses. Over three storeys most carry a slate mansard with dormers; lower ones
    // a low pitched roof, ridge front to back
    if (!rs2 && !mans && o && o.fill > 0.86 && a < 420 && h < 26 && terr) {
      if (h >= 13 && s2 < 0.62) mans = 1;
      else { rs2 = seed < 0.7 ? 1 : 2; rh = 1.8 + seed * 1.4; }
    }
    if (!rs2 && !mans && modern && o && o.fill > 0.85 && h >= 15 && h < 70 && a > 180 && a < 4000 && o.hw > 6 && s3 < 0.3) mans = 3;
    if (rs2 === 3) rs2 = 2;
    const pitched = rs2 && o && o.fill > 0.8 && rh > 0.5;
    // mansard height: one storey in the roof
    const mh = mans === 3 ? 3.4 : 2.8;
    // flat roofs sit behind a parapet (a coping on top, its inner face down to the roof); modern ones behind a lower upstand
    const ph = !pitched && !mans && st !== 7 && a > 40 && h - minh > 5 && dist < PAR_R ? (modern ? 0.55 : 0.95) : 0;
    const eave = pitched ? h - rh : mans ? h - mh : h;
    const shops = shopAt.get(bi) || null;
    const fronts = frontAt.get(bi) || null;
    // walls rise past a mansard's foot as its parapet
    walls(b, outer, minh, eave + (mans && mans < 3 ? 0.6 : 0), col, st, seed, shops, era, fronts);
    if (fronts && minh < 0.7 && Math.hypot(cx, cz) < DRESS_R) {
      fronts.forEach((kd, ei) => {
        const [x0, z0] = outer[ei], [x1, z1] = outer[(ei + 1) % outer.length];
        const L = Math.hypot(x1 - x0, z1 - z0);
        if (L < 4.5) return;
        const ux = (x1 - x0) / L, uz = (z1 - z0) / L, nx = uz, nz = -ux;
        const at = (u, o) => [x0 + ux * u + nx * o, z0 + uz * u + nz * o];
        const { bw, kinds } = frontBays(L, st, era);
        if (kd === 0) {
          // the area in front of the basement, behind black railings, with a gap at each front door
          const runs = [];
          let u0 = 0;
          kinds.forEach((k, j) => { if (k === 'door' && L >= 5) { runs.push([u0, (j + 0.5) * bw - 0.85]); u0 = (j + 0.5) * bw + 0.85; } });
          runs.push([u0, L]);
          const off = 1.3;
          runs.forEach(([a, c]) => {
            if (c - a < 0.6) return;
            const [ax, az] = at(a, off), [cx2, cz2] = at(c, off);
            const base = rail.p.length / 3;
            [[ax, 0, az, a, 0], [cx2, 0, cz2, c, 0], [cx2, 1.06, cz2, c, 1.06], [ax, 1.06, az, a, 1.06]].forEach(([x, y, z, wu, wv]) => {
              rail.p.push(x, y, z); rail.n.push(nx, 0, nz); rail.w.push(wu, wv);
            });
            rail.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
          });
          areaPaint.push([at(0, 0), at(L, 0), at(L, off - 0.05), at(0, off - 0.05)]);
        } else if (kd === 1) {
          // canted bay windows, ground and first floor where the house is tall enough, under a flat lead roof
          const S0 = STYLES[st];
          const yb = Math.min(eave - 0.4, eave >= S0.floor * 3 ? S0.floor * 2 + 0.6 : S0.floor + 0.5);
          if (yb < 2.5) return;
          kinds.forEach((k, j) => {
            if (k !== 'bay') return;
            const uc = (j + 0.5) * bw, W = Math.min(bw * 0.92, 2.7), pr = 0.62, F = Math.max(0.8, W - 2 * pr * 0.75);
            const P = [at(uc - W / 2, 0), at(uc - F / 2, pr), at(uc + F / 2, pr), at(uc + W / 2, 0)];
            for (let q = 0; q < 3; q++) {
              const [ax, az] = P[q], [bx2, bz2] = P[q + 1];
              const fl = Math.hypot(bx2 - ax, bz2 - az);
              const fnx = (bz2 - az) / fl, fnz = -(bx2 - ax) / fl;
              const bb = [st + 128 * era + 1024 * 4, seed, fl, yb];
              const i0 = b.v(ax, minh, az, fnx, 0, fnz, col, bb, 0, minh), i1 = b.v(bx2, minh, bz2, fnx, 0, fnz, col, bb, fl, minh);
              const i2 = b.v(bx2, yb, bz2, fnx, 0, fnz, col, bb, fl, yb), i3 = b.v(ax, yb, az, fnx, 0, fnz, col, bb, 0, yb);
              b.d.push(i0, i3, i1, i1, i3, i2);
            }
            const r0 = roofs.p.length / 3;
            P.forEach(([x, z]) => roofs.v(x, yb, z, 0, 1, 0, LEAD, null, x, z, rcv('plain')));
            roofs.d.push(r0, r0 + 2, r0 + 1, r0, r0 + 3, r0 + 2);
            nBays++;
          });
        }
      });
    }
    if (shops && minh < 0.7) {
      // light from the open shops spills onto the pavement in front
      shops.forEach((kd, ei) => {
        if (kd === 4) return;
        const [x0, z0] = outer[ei], [x1, z1] = outer[(ei + 1) % outer.length];
        const L = Math.hypot(x1 - x0, z1 - z0);
        if (L < 2) return;
        const nx = (z1 - z0) / L, nz = -(x1 - x0) / L, n = Math.max(1, Math.floor(L / 5.6 + 0.4));
        for (let j = 0; j < n; j++) {
          const t = (j + 0.5) / n;
          shopGlow.push([x0 + (x1 - x0) * t + nx * 2.2, z0 + (z1 - z0) * t + nz * 2.2, kd === 1 || kd === 2]);
        }
      });
    }
    holes.forEach((hr) => walls(b, hr, minh, eave, col, st, seed));
    // coverings: OpenStreetMap roof:material first; modern pitched roofs are zinc, older ones slate
    const zincy = rmat === 2 || (pitched && rs2 !== 4 && modern && !rmat);
    const rcol = rmat === 3 ? new THREE.Color('#6f9886').multiplyScalar(0.9 + 0.2 * s2) : zincy ? new THREE.Color('#6b7075').multiplyScalar(0.88 + 0.2 * s2)
      : hexCol(rcolH, (pitched || mans ? SLATE : FLAT)[Math.floor(seed * 97) % 5]);
    const rcode = rmat === 1 ? rcv('glass') : rmat === 3 ? rcv('copper') : zincy ? rcv('zinc') : null;
    const detail = dist < DRESS_R;
    let plantY = eave, plantK = 1, flatY = null;
    if (pitched && rs2 === 4) domeRoof(roofs, o, eave, rh, rcol);
    else if (pitched) {
      pitchedRoof(roofs, b, o, eave, rh, rs2 === 2, rcol, col, st, seed, rcode == null ? 1 : rcode);
      // rooflights in some terrace roofs
      if (terr && detail && hsh(seed, 20) < 0.4) slopeLights(roofs, o, eave, rh, rs2 === 2, seed);
    } else if (mans === 3) {
      // the main roof at the terrace's level behind a low upstand, the set-back storey on it
      const ty = eave - 0.5;
      try { flatRoof(roofs, outer, holes, ty, new THREE.Color('#8a8781'), 0); } catch { /* degenerate ring */ }
      parapet(roofs, outer, false, eave, ty, 0.2, new THREE.Color('#9a9ea2'), col.clone().multiplyScalar(0.7));
      const sb = setback(roofs, b, o, outer, ty, mh + 0.5, seed);
      if (sb) { plantY = ty + mh + 0.5; plantK = Math.min(sb.A / o.hl, sb.B / o.hw); } else plantY = ty;
      if (sb && detail) {
        // decking on part of the terrace
        const F = frame(o), sd = hsh(seed, 30) < 0.5 ? -1 : 1, a0 = sb.A + 0.2, a1 = o.hl - 0.35;
        if (a1 - a0 > 0.8) quadR(roofs, roofs.d, [F.P(sd * a0, -sb.B, ty + 0.06), F.P(sd * a1, -sb.B, ty + 0.06), F.P(sd * a1, sb.B, ty + 0.06), F.P(sd * a0, sb.B, ty + 0.06)], [0, 1, 0], new THREE.Color('#7d6249'), rcv('deck'));
      }
    } else if (mans) {
      // a mansard: slate (or the mapped covering), dormers within the dressing radius
      if (!mansard(roofs, b, o, eave + 0.05, mh - 0.05, mans === 2, rcol, rcode == null ? 1 : rcode, new THREE.Color(FLAT[Math.floor(seed * 97) % 5]), col, st, seed, detail)) {
        try { flatRoof(roofs, outer, holes, eave + 0.6, rcol, 0); } catch { /* degenerate ring */ }
      }
    } else {
      const roofY = h - ph;
      flatY = roofY; plantY = roofY;
      try { flatRoof(roofs, outer, holes, roofY, rcol, rcode == null ? 0 : rcode); } catch { /* degenerate ring */ }
      if (ph) {
        const cop = modern ? new THREE.Color('#8f9397') : new THREE.Color(S.k === 'stucco' ? '#d9d4c6' : '#c4bcab').multiplyScalar(0.85 + 0.15 * s3);
        const inner = col.clone().multiplyScalar(0.7);
        parapet(roofs, outer, false, h, roofY, 0.3, cop, inner);
        holes.forEach((hr) => parapet(roofs, hr, true, h, roofY, 0.3, cop, inner));
      }
    }
    // rooftop plant and lift overruns on larger flat roofs (on a set-back storey's roof when there is one)
    if (!pitched && mans !== 1 && mans !== 2 && a > 500 && !mobile && seed < 0.7) {
      const oo = obb(outer);
      if (oo && oo.fill > 0.7) {
        const n = 1 + Math.floor(seed * 3);
        for (let i = 0; i < n; i++) {
          const t = (r() - 0.5) * oo.hl * plantK, s = (r() - 0.5) * oo.hw * plantK;
          m4.compose(new THREE.Vector3(oo.cx + t * oo.ux - s * oo.uz, plantY, oo.cz + t * oo.uz + s * oo.ux), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-oo.uz, oo.ux)), new THREE.Vector3((3 + r() * 5) * Math.min(1, plantK * 1.5), 1.6 + r() * 2.2, (3 + r() * 4) * Math.min(1, plantK * 1.5)));
          chim.push([m4.clone(), new THREE.Color(FLAT[Math.floor(r() * 5)]).multiplyScalar(1.15)]);
        }
        // banks of condenser units beside the plant
        if (flatY != null && detail) {
          const F = frame(oo), na = 2 + Math.floor(hsh(seed, 40) * 4), a0 = (hsh(seed, 41) - 0.5) * oo.hl, b0 = (hsh(seed, 42) - 0.5) * oo.hw;
          for (let i = 0; i < na; i++) {
            const p = F.P(a0 + (i - na / 2) * 1.4, b0, flatY);
            if (!inRing(p[0], p[2], outer)) continue;
            m4.compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-oo.uz, oo.ux)), new THREE.Vector3(1.0, 0.9, 0.8));
            chim.push([m4.clone(), new THREE.Color('#a9aca8')]);
          }
        }
      }
    }
    if (flatY != null && detail) {
      const oo = o || (a > 60 ? obb(outer) : null);
      const F = oo ? frame(oo) : null;
      const inside = (q) => q.every((p) => inRing(p[0], p[2], outer) && !holes.some((hr) => inRing(p[0], p[2], hr)));
      // rooflights: a few on most mid-sized roofs, a long glazed strip down the middle of some big ones
      if (F && a > 120 && hsh(seed, 50) < 0.55) {
        const n = Math.min(6, 1 + Math.floor(hsh(seed, 51) * 2 + a / 900));
        for (let j = 0; j < n; j++) {
          const ac = (hsh(seed, 52 + j) - 0.5) * oo.hl * 1.4, bc = (hsh(seed, 60 + j) - 0.5) * oo.hw * 1.2, y = flatY + 0.14;
          const q = [F.P(ac - 0.9, bc - 0.55, y), F.P(ac + 0.9, bc - 0.55, y), F.P(ac + 0.9, bc + 0.55, y), F.P(ac - 0.9, bc + 0.55, y)];
          if (inside(q)) quadR(roofs, roofs.d, q, [0, 1, 0], LEADC, rcv(hsh(seed, 70 + j) < 0.15 ? 'glassLit' : 'glass'));
        }
        if (a > 2500 && hsh(seed, 53) < 0.35) {
          const y = flatY + 0.2, L = oo.hl * 0.55, W = Math.min(2.4, oo.hw * 0.2);
          const q = [F.P(-L, -W, y), F.P(L, -W, y), F.P(L, W, y), F.P(-L, W, y)];
          if (inside(q)) quadR(roofs, roofs.d, q, [0, 1, 0], LEADC, rcv('glass'));
        }
      }
      // roof terraces: decking and planters on some flats and houses
      if (F && a > 60 && a < 1500 && h >= 9 && st !== 7 && hsh(seed, 80) < 0.2) {
        const sd = hsh(seed, 81) < 0.5 ? -1 : 1, L = Math.min(6, oo.hl * 0.45), W = Math.min(5, oo.hw * 0.75), a1 = oo.hl - 0.45, a0 = a1 - L, y = flatY + 0.08;
        const q = [F.P(sd * a0, -W, y), F.P(sd * a1, -W, y), F.P(sd * a1, W, y), F.P(sd * a0, W, y)];
        if (L > 1.5 && inside(q)) {
          quadR(roofs, roofs.d, q, [0, 1, 0], new THREE.Color('#7f6448').multiplyScalar(0.85 + 0.3 * hsh(seed, 82)), rcv('deck'));
          const np = 2 + Math.floor(hsh(seed, 83) * 3);
          for (let j = 0; j < np; j++) {
            const pb = -W + 0.4 + ((2 * W - 0.8) * (j + 0.5)) / np;
            m4.compose(new THREE.Vector3(...F.P(sd * (a1 - 0.35), pb, flatY)), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-oo.uz, oo.ux)), new THREE.Vector3(0.55, 0.55 + 0.6 * hsh(seed, 84 + j), Math.min(1.6, (2 * W) / np - 0.3)));
            chim.push([m4.clone(), new THREE.Color(PLANTER[Math.floor(hsh(seed, 90 + j) * PLANTER.length)])]);
          }
        }
      }
    }
    // chimney stacks on the party walls of terrace houses (mansard terraces keep theirs)
    if ((pitched || mans === 1 || mans === 2) && rs2 !== 4 && terr && seed < 0.85) {
      const crh = pitched ? rh : mh;
      [-1, 1].forEach((sg) => {
        if (r() < 0.35) return;
        const t = (r() - 0.5) * o.hl * 0.6, s = sg * (o.hw - 0.3);
        m4.compose(new THREE.Vector3(o.cx + t * o.ux - s * o.uz, eave, o.cz + t * o.uz + s * o.ux), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-o.uz, o.ux)), new THREE.Vector3(1.6 + r() * 1.8, crh + 1.1 + r() * 0.6, 0.7));
        chim.push([m4.clone(), (S.k === 'stucco' ? col.clone() : new THREE.Color(STYLES[st === 1 ? 0 : st].tint[Math.floor(r() * 4)])).multiplyScalar(0.92)]);
      });
    }
  };
  yield 'city:buildings';
  for (let bi = 0; bi < data.b.length; bi++) { doBuilding(data.b[bi], bi); if (bi % 150 === 149) yield; }
  yield 'city:tiles';
  // one wall material (all four families) and so one wall draw per tile
  const wallMat = facade(tex);
  const roofMat = roofMaterial(tex);
  const wallFar = facade(tex, true);
  const near = (k) => { const [x, z] = tileC(k); return k % 1000 < 500 && Math.hypot(x, z) < CAST_R; };
  // Each tile has two levels on the same vertices. Walls: the full facade program near the camera, the stripped one
  // (and no bay windows) beyond FAR_WALL metres from the tile's centre. Roofs: every parapet, dormer, rooflight and
  // terrace out to FAR_ROOF metres, where they are a pixel or two across; the base roofs beyond.
  // Every tile's walls (and, apart, roofs) are one vertex buffer, with an index laid out twice: every tile's triangles
  // in a fixed order (a serpentine over the tiles), then every tile's base triangles in the same order. Before each
  // render each tile picks its level by its centre's distance (as a THREE.LOD per tile did) and is culled by its own
  // bounding sphere (as its mesh was); then each run of consecutive tiles at the same level is one draw, a range of
  // that index (no upload: only the draw ranges change). So a handful of draws, not one a tile and level.
  const tileFams = [];
  for (const [k, T1] of tiles) {
    const [tx, tz] = tileC(k);
    const ix = Math.floor(k / 1000), iz = k % 1000;
    const ord = ix * 1000 + (ix % 2 ? 999 - iz : iz);
    if (T1.walls.i.length) tileFams.push(['w', { k, ord, x: tx, z: tz, cast: near(k), geo: T1.walls.geo(true) }]);
    if (T1.roofs.i.length) tileFams.push(['r', { k, ord, x: tx, z: tz, cast: near(k), geo: T1.roofs.geo(false) }]);
    T1.walls = T1.roofs = null;
    yield;
  }
  const tiledLevels = (list, matN, matF, at) => {
    if (!list.length) return;
    // the casting tiles first, then the rest, each in the serpentine order
    list.sort((a, b) => (b.cast - a.cast) || (a.ord - b.ord));
    const g0 = list[0].geo, names = Object.keys(g0.attributes);
    let nv = 0, nf = 0, nb = 0;
    list.forEach((t) => { nv += t.geo.attributes.position.count; nf += t.geo.index.count; nb += t.geo.userData.nBase; });
    const g = new THREE.BufferGeometry();
    names.forEach((nm) => {
      const a0 = g0.attributes[nm], arr = new a0.array.constructor(nv * a0.itemSize);
      let o = 0;
      list.forEach((t) => { const a = t.geo.attributes[nm]; arr.set(a.array, o); o += a.array.length; });
      g.setAttribute(nm, new THREE.BufferAttribute(arr, a0.itemSize, a0.normalized));
    });
    const idx = new Uint32Array(nf + nb);
    let v0 = 0, f = 0, b = nf;
    list.forEach((t) => {
      const src = t.geo.index.array, n = t.geo.index.count, nB = t.geo.userData.nBase;
      t.f0 = f; t.b0 = b;
      for (let i = 0; i < n; i++) idx[f + i] = src[i] + v0;
      for (let i = 0; i < nB; i++) idx[b + i] = src[i] + v0;
      f += n; b += nB; t.f1 = f; t.b1 = b;
      v0 += t.geo.attributes.position.count;
      if (!t.geo.boundingSphere) t.geo.computeBoundingSphere();
      t.sph = t.geo.boundingSphere.clone();
      t.geo.dispose(); t.geo = null;
    });
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4 * H);
    const holder = new THREE.LOD(), pool = [];
    const mesh = (cast) => {
      const v = new THREE.BufferGeometry();
      names.forEach((nm) => v.setAttribute(nm, g.attributes[nm]));
      v.setIndex(g.index);
      v.boundingSphere = new THREE.Sphere();
      const m = new THREE.Mesh(v, matN);
      // (render_intro.py counts the shared vertices once, on the first)
      if (pool.length) m.userData.lodCopy = true;
      m.frustumCulled = false;
      m.castShadow = cast; m.receiveShadow = true;
      m.visible = false;
      pool.push(m); holder.add(m);
      return m;
    };
    // the first two draw everything (the engine's warm-up and upload passes: culling off, see below)
    mesh(false); mesh(false);
    const camL = new THREE.Vector3(), pmL = new THREE.Matrix4(), fru = new THREE.Frustum();
    const st = new Int8Array(list.length);
    holder.update = (camera) => {
      let used = 0;
      const draw = (s, e, far, cast, i0, i1) => {
        let m = null;
        for (let j = used; j < pool.length; j++) if (pool[j].castShadow === cast) { m = pool[j]; [pool[used], pool[j]] = [pool[j], pool[used]]; break; }
        if (!m) { m = mesh(cast); [pool[used], pool[pool.length - 1]] = [pool[pool.length - 1], pool[used]]; }
        used++;
        m.material = far ? matF : matN;
        m.userData.lodLevel = far ? 1 : 0;
        m.geometry.setDrawRange(s, e - s);
        // (the renderer sorts by this sphere's centre: the run's middle tile)
        const sp = m.geometry.boundingSphere, tm = list[(i0 + i1) >> 1];
        sp.center.set(tm.x, 0, tm.z); sp.radius = TILE;
        m.visible = true;
      };
      // the engine's warm-up and upload passes turn culling off everywhere: then draw every tile once (that uploads
      // the shared buffers whole), and one tile's base triangles with the far program (so it is compiled up front)
      if (!holder.frustumCulled) {
        const nc = list.filter((t) => t.cast).length, L = list.length;
        if (nc) { draw(0, list[nc - 1].f1, false, true, 0, nc - 1); draw(list[0].b0, list[0].b1, true, true, 0, 0); }
        if (nc < L) { draw(list[nc].f0, nf, false, false, nc, L - 1); draw(list[nc].b0, list[nc].b1, true, false, nc, nc); }
      } else {
        camL.setFromMatrixPosition(camera.matrixWorld);
        holder.worldToLocal(camL);
        pmL.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(holder.matrixWorld);
        fru.setFromProjectionMatrix(pmL);
        const allCast = !!(tileView.shadowPending && tileView.shadowPending());
        const zoom = camera.zoom || 1;
        // 0 not drawn, 1 near, 2 far; a casting tile is drawn in or out of view when the shadow map is due
        for (let i = 0; i < list.length; i++) {
          const t = list[i];
          if (!(allCast && t.cast) && !fru.intersectsSphere(t.sph)) { st[i] = 0; continue; }
          st[i] = Math.hypot(camL.x - t.x, camL.y, camL.z - t.z) / zoom >= at ? 2 : 1;
        }
        for (let i = 0; i < list.length;) {
          const s = st[i];
          if (!s) { i++; continue; }
          let j = i;
          for (;;) {
            while (j + 1 < list.length && st[j + 1] === s && list[j + 1].cast === list[i].cast) j++;
            // a run joins the next at its level across tiles out of view, when those carry few triangles at that
            // level (GAP_JOIN index entries): one draw where there were two, the hidden ones clipped
            let k = j + 1, g = 0;
            while (k < list.length && !st[k] && list[k].cast === list[i].cast && g <= GAP_JOIN) { g += s === 1 ? list[k].f1 - list[k].f0 : list[k].b1 - list[k].b0; k++; }
            if (k > j + 1 && k < list.length && st[k] === s && list[k].cast === list[i].cast && g <= GAP_JOIN) { j = k; continue; }
            break;
          }
          if (s === 1) draw(list[i].f0, list[j].f1, false, list[i].cast, i, j);
          else draw(list[i].b0, list[j].b1, true, list[i].cast, i, j);
          i = j + 1;
        }
      }
      for (let j = used; j < pool.length; j++) pool[j].visible = false;
    };
    holder.userData.tiled = { tiles: list.length, pool };
    group.add(holder);
  };
  tiledLevels(tileFams.filter((f) => f[0] === 'w').map((f) => f[1]), wallMat, wallFar, FAR_WALL);
  yield 'city:roof-levels';
  tiledLevels(tileFams.filter((f) => f[0] === 'r').map((f) => f[1]), roofMat, roofMat, FAR_ROOF);
  yield 'city:pieces';
  // instanced pieces (trees, chimneys, lamp columns, the street's vehicles), tiled by distance.
  // Each 400 m tile (unit) picks a level of detail by its centre's distance from the camera, as a THREE.LOD per tile did
  // (the farthest level whose distance the camera is beyond). But every tile's instances at one level are drawn by one
  // InstancedMesh (two: the tiles near the campus cast shadows, the rest do not): before each render, the instances of
  // the 200 m cells in view at each level are copied together into that level's buffer, only when that set of cells has
  // changed. So a draw call a level, not one a tile and level, and the cells cull four times finer than the tiles did.
  // When the sun's shadow map is about to be redrawn (tileView.shadowPending), the casting levels take every cell in
  // range, in view or not, so the shadows of trees behind the camera are not lost.
  // farGeo: a cheaper geometry from farAt metres; 'none': nothing drawn from there. thin: from thin.at metres, only
  // every thin.keep-th instance, grown by thin.grow (a far tree's lobes merge into a couple of pixels, so half of them,
  // larger, read the same). more: further levels, each { geo, at } with either thin's keep and grow, or its own list
  // (tiled the same way: a far tree's single blob in place of its lobes). unit: the size of the units that pick a level
  // (400, the tiles; 200 for small things, whose levels are picked cell by cell)
  const CELL = 200;
  const fams = [];
  let instHolder = null, stamp = 0;
  const camL = new THREE.Vector3(), pmL = new THREE.Matrix4(), fruL = new THREE.Frustum();
  const instUpdate = (camera) => {
    stamp++;
    instHolder.userData.cam = camera;
    camL.setFromMatrixPosition(camera.matrixWorld);
    instHolder.worldToLocal(camL);
    pmL.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(instHolder.matrixWorld);
    fruL.setFromProjectionMatrix(pmL);
    const allCast = !!(tileView.shadowPending && tileView.shadowPending());
    const zoom = camera.zoom || 1;
    fams.forEach((f) => {
      // each unit's level: the farthest whose distance the camera is beyond
      f.units.forEach((u) => {
        const d = Math.hypot(camL.x - u.x, camL.y, camL.z - u.z) / zoom;
        let i = 0;
        while (i + 1 < u.at.length && d >= u.at[i + 1]) i++;
        u.lv = u.spec[i];
      });
      f.buckets.forEach((b) => {
        let n = 0, ni = 0, same = true;
        const all = allCast && b.cast;
        for (let j = 0; j < b.cells.length; j++) {
          const c = b.cells[j];
          if (c.unit.lv !== b.spec) continue;
          if (!all && !fruL.intersectsSphere(c.sph)) continue;
          if (same && (n >= b.nPrev || b.prev[n] !== j)) same = false;
          b.sel[n++] = j; ni += c.n;
        }
        // (visible every time: the engine's upload pass shows and hides every part round its warm-up render)
        if (same && n === b.nPrev) { b.mesh.visible = b.mesh.count > 0; return; }
        b.prev.set(b.sel.subarray(0, n)); b.nPrev = n;
        const im = b.mesh, M = im.instanceMatrix, C = im.instanceColor;
        let o = 0;
        for (let k = 0; k < n; k++) {
          const c = b.cells[b.sel[k]];
          M.array.set(b.srcM.subarray(c.s * 16, (c.s + c.n) * 16), o * 16);
          if (C) C.array.set(b.srcC.subarray(c.s * 3, (c.s + c.n) * 3), o * 3);
          o += c.n;
        }
        im.count = ni;
        im.visible = ni > 0;
        if (ni) {
          M.clearUpdateRanges(); M.addUpdateRange(0, ni * 16); M.needsUpdate = true;
          if (C) { C.clearUpdateRanges(); C.addUpdateRange(0, ni * 3); C.needsUpdate = true; }
        }
      });
    });
  };
  const inst = (geo, mat, list, cast = true, farGeo = null, farAt = 650, thin = null, more = null, unit = TILE) => {
    if (!list.length) return null;
    if (!instHolder) {
      // the renderer calls a LOD's update(camera) for every render before it looks at the LOD's children (the levels)
      instHolder = new THREE.LOD();
      instHolder.update = instUpdate;
      // (for render_intro.py's checks: the families, and the camera of the last render)
      instHolder.userData.fams = fams;
      group.add(instHolder);
    }
    const pos = new THREE.Vector3(), sc = new THREE.Vector3(), qq = new THREE.Quaternion();
    const uOf = (x, z) => Math.floor((x + H) / unit) * 1000 + Math.floor((z + H) / unit);
    const uC = (k) => [Math.floor(k / 1000) * unit - H + unit / 2, (k % 1000) * unit - H + unit / 2];
    const cOf = (x, z) => Math.floor((x + H) / CELL) * 1000 + Math.floor((z + H) / CELL);
    const tiled = (l) => { const m = new Map(); l.forEach((it) => { pos.setFromMatrixPosition(it[0]); const k = uOf(pos.x, pos.z); if (!m.has(k)) m.set(k, []); m.get(k).push(it); }); return m; };
    const by = tiled(list), alt = (more || []).map((m) => (m.list ? tiled(m.list) : null));
    // the levels (specs): 0 geo, 1 farGeo ('none': nothing), 2 thin, then more; each spec a bucket per cast
    const specs = [{ geo }];
    if (farGeo) specs.push(farGeo === 'none' ? null : { geo: farGeo });
    const thinS = thin && farGeo && farGeo !== 'none' ? specs.push({ geo: farGeo, sub: thin }) - 1 : -1;
    const moreS = (more || []).map((m) => specs.push({ geo: m.geo, m }) - 1);
    // (render_intro.py counts a level drawn on vertices an earlier level already has as a copy: lodCopy)
    const base = (geo.userData && geo.userData.sharesWith) || geo;
    const shares = (gg) => gg && gg.userData && gg.userData.sharesWith === base;
    const fam = { units: [], buckets: [] };
    const bucket = new Map();
    const put = (si, castB, unitO, its) => {
      const key = si * 2 + (castB ? 1 : 0);
      if (!bucket.has(key)) bucket.set(key, { spec: si, cast: castB, cells: new Map(), n: 0, col: false });
      const b = bucket.get(key);
      its.forEach((it) => {
        pos.setFromMatrixPosition(it[0]);
        const ck = cOf(pos.x, pos.z);
        if (!b.cells.has(ck)) b.cells.set(ck, { unit: unitO, its: [] });
        b.cells.get(ck).its.push(it);
        if (it[1]) b.col = true;
        b.n++;
      });
    };
    by.forEach((items, k) => {
      const [ux, uz] = uC(k);
      const castB = cast && near(tileOf(ux, uz));
      // a casting unit's instances where shade() says no go to the level's non-casting bucket (no new mesh: the far
      // tiles already fill those)
      const putS = (si, its) => {
        if (!castB || !shade) return put(si, castB, u, its);
        const yes = [], no = [];
        its.forEach((it) => { pos.setFromMatrixPosition(it[0]); (shade(pos.x, pos.z) ? yes : no).push(it); });
        if (yes.length) put(si, true, u, yes);
        if (no.length) put(si, false, u, no);
      };
      const u = { x: ux, z: uz, at: [0], spec: [0], lv: -1 };
      putS(0, items);
      if (farGeo) {
        u.at.push(farAt); u.spec.push(farGeo === 'none' ? -1 : 1);
        if (farGeo !== 'none') putS(1, items);
      }
      if (thinS >= 0 && items.length >= thin.keep) {
        u.at.push(thin.at); u.spec.push(thinS);
        putS(thinS, items.filter((_, i) => i % thin.keep === 0).map(([mm, c]) => [mm.clone().scale(sc.set(thin.grow, thin.grow, thin.grow)), c]));
      }
      (more || []).forEach((m, j) => {
        const own = alt[j] ? alt[j].get(k) : null;
        if (alt[j] && !own) return;
        if (!own && items.length < m.keep) return;
        u.at.push(m.at); u.spec.push(moreS[j]);
        const its = own || (m.keep === 1 && m.grow === 1 ? items : items.filter((_, i) => i % m.keep === 0).map(([mm, c]) => [mm.clone().scale(sc.set(m.grow, m.grow, m.grow)), c]));
        putS(moreS[j], its);
      });
      // (THREE.LOD sorts its levels by distance)
      const ord = u.at.map((_, i) => i).sort((p, q) => u.at[p] - u.at[q]);
      u.at = ord.map((i) => u.at[i]); u.spec = ord.map((i) => u.spec[i]);
      fam.units.push(u);
    });
    // which levels draw on vertices an earlier level already counts (as the per-tile LODs flagged them)
    const copy = specs.map(() => false), used = new Set([geo]);
    if (farGeo && farGeo !== 'none') { copy[1] = shares(farGeo); used.add(farGeo); }
    if (thinS >= 0) copy[thinS] = true;
    (more || []).forEach((m, j) => { if (!m.list && (used.has(m.geo) || shares(m.geo))) copy[moreS[j]] = true; used.add(m.geo); });
    // pack each bucket by cell, with a bounding sphere a cell
    bucket.forEach((b) => {
      const g = specs[b.spec].geo;
      if (!g.boundingSphere) g.computeBoundingSphere();
      const gs = g.boundingSphere;
      const srcM = new Float32Array(b.n * 16), srcC = b.col ? new Float32Array(b.n * 3) : null;
      const cells = [];
      let s = 0;
      b.cells.forEach((c) => {
        const lo = new THREE.Vector3(Infinity, Infinity, Infinity), hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
        let rad = 0;
        c.its.forEach(([mm, cl, mv], i) => {
          mm.toArray(srcM, (s + i) * 16);
          if (srcC) { if (cl) cl.toArray(srcC, (s + i) * 3); else srcC.fill(1, (s + i) * 3, (s + i) * 3 + 3); }
          mm.decompose(pos, qq, sc);
          pos.add(gs.center.clone().multiply(sc).applyQuaternion(qq));
          lo.min(pos); hi.max(pos);
          // the moving traffic (street.js): its motion in the matrix's bottom row (atmo.js), and its whole way in the
          // cell's bounds
          if (mv) {
            srcM[(s + i) * 16 + 3] = mv[0]; srcM[(s + i) * 16 + 7] = mv[1]; srcM[(s + i) * 16 + 11] = mv[2];
            const e = mm.elements, l = Math.hypot(e[0], e[1], e[2]) || 1;
            pos.x += (e[0] / l) * mv[1]; pos.y += (e[1] / l) * mv[1]; pos.z += (e[2] / l) * mv[1];
            lo.min(pos); hi.max(pos);
          }
          rad = Math.max(rad, gs.radius * Math.max(sc.x, sc.y, sc.z));
        });
        const sph = new THREE.Sphere(lo.clone().add(hi).multiplyScalar(0.5), lo.distanceTo(hi) / 2 + rad);
        cells.push({ unit: c.unit, s, n: c.its.length, sph });
        s += c.its.length;
      });
      const im = new THREE.InstancedMesh(g, mat, b.n);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (srcC) { im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(b.n * 3), 3); im.instanceColor.setUsage(THREE.DynamicDrawUsage); }
      im.count = 0; im.visible = false;
      im.frustumCulled = false;
      im.castShadow = b.cast; im.receiveShadow = true;
      // for render_intro.py: every instance this level can draw (its vertices), and its level (TRIS=1)
      im.userData.instTotal = b.n;
      im.userData.lodLevel = b.spec;
      if (copy[b.spec]) im.userData.lodCopy = true;
      instHolder.add(im);
      fam.buckets.push({ spec: b.spec, cast: b.cast, cells, srcM, srcC, mesh: im, sel: new Int32Array(cells.length), prev: new Int32Array(cells.length), nPrev: -1 });
    });
    fams.push(fam);
    return true;
  };
  if (rail.i.length) {
    // the railings by distance: a run is cut out to nothing once a pixel covers 0.3 m (railMaterial), so the runs are
    // sorted by their distance from the campus and each render draws only the contiguous range of them that lies
    // within sight of the camera (an annulus round the campus); none at all, and no draw call, from higher up
    const nq = rail.p.length / 12, rad = new Float32Array(nq);
    let hmax = 0;
    for (let k = 0; k < nq; k++) {
      const o = k * 12, ax = rail.p[o], az = rail.p[o + 2], bx = rail.p[o + 3], bz = rail.p[o + 5];
      rad[k] = Math.hypot((ax + bx) / 2, (az + bz) / 2);
      hmax = Math.max(hmax, Math.hypot(bx - ax, bz - az) / 2);
    }
    const ord = Array.from({ length: nq }, (_, k) => k).sort((a, b) => rad[a] - rad[b]);
    const idx = new (nq * 4 > 65535 ? Uint32Array : Uint16Array)(nq * 6), rs = new Float32Array(nq);
    ord.forEach((k, j) => { const b = k * 4; idx.set([b, b + 1, b + 2, b, b + 2, b + 3], j * 6); rs[j] = rad[k]; });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(rail.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(rail.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(rail.w, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, railMaterial());
    m.receiveShadow = true;
    // the renderer calls a LOD's update(camera) for every render before it looks at the LOD's children
    const holder = new THREE.LOD(), cam = new THREE.Vector3();
    holder.add(m);
    const first = (r) => { let lo = 0, hi = nq; while (lo < hi) { const mid = (lo + hi) >> 1; if (rs[mid] < r) lo = mid + 1; else hi = mid; } return lo; };
    holder.update = (camera) => {
      cam.setFromMatrixPosition(camera.matrixWorld);
      holder.worldToLocal(cam);
      // how far 0.3 m is still over a pixel: at most 1.5 device pixels per CSS pixel (the engine caps it at 1.4), and
      // at the screen's edge, where a pixel subtends least (sin(fov) = 2 tan(fov/2) cos²(fov/2)); 10% to spare
      const hpx = (typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 1000) * 1.5;
      const vis = (1.1 * 0.3 * hpx) / Math.sin(((camera.fov || 50) * Math.PI) / 180);
      const dy = cam.y - 0.5;
      if (dy >= vis) { m.visible = false; return; }
      const rh = Math.sqrt(vis * vis - dy * dy), rc = Math.hypot(cam.x, cam.z);
      const i0 = first(rc - rh - hmax), i1 = first(rc + rh + hmax);
      m.visible = i1 > i0;
      g.setDrawRange(i0 * 6, (i1 - i0) * 6);
    };
    group.add(holder);
  }
  group.userData.dress = { bays: nBays, railVerts: rail.p.length / 3 };
  const bx = baseBox();
  // chimneys and rooftop plant are centred boxes rotated to the building
  // chimneys, plant and planters: a couple of pixels across beyond 850 m, so not drawn from there
  inst(groundBox(), plainMaterial({ roughness: 0.92 }, 'city-chim'), chim, true, 'none', 850);

  yield 'city:ground';
  // ---------------------------------------------------------------- ground: the real street plan
  const S = mobile ? 2048 : 4096;
  const k = S / (2 * H);
  const toPx = (x, z) => [(x + H) * k, (z + H) * k];
  const poly = (ctx, rings) => { ctx.beginPath(); rings.forEach((rr) => rr.forEach(([x, z], i) => { const [a, b] = toPx(x, z); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); })); ctx.closePath(); };
  const line = (ctx, pts) => { ctx.beginPath(); pts.forEach(([x, z], i) => { const [a, b] = toPx(x, z); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); }); };
  // (bl: the bus lanes' kerbs, 1 the left of the points' direction, 2 the right)
  const roads = data.r.map(([cls, w, br, f, ow, bl]) => ({ cls, w, br, ow: !!ow, bl: bl || 0, pts: dec(f) }));
  const areas = data.a.map(([kind, of, ...hf]) => ({ kind, rings: [dec(of), ...hf.map(dec)] }));
  const AC = ['#2c3f46', '#6f8c47', '#5f8a45', '#3f5a2c', '#3e4043', '#6d665c', '#b3ac9e'];
  const mapTex = canvasTex(S, S, () => {});
  {
    const ctx = mapTex.image.getContext('2d');
    // The speckles: tens of thousands of small rects, each drawn from the random stream as before, but bucketed by its
    // colour (quantised a few levels finer than shows at their opacity) and drawn a colour at a time: one colour string
    // to parse a bucket, not one a rect. (Filling a bucket as one path was slower: its rasterising costs more than the
    // rects' one by one; so are the contact shadows as one path, and the roads as one path a width)
    const spk = new Map();
    const q6 = (v) => Math.round(v / 6) * 6;
    const dot = (st, x, y, w, h) => { let a = spk.get(st); if (!a) spk.set(st, (a = [])); a.push(x, y, w, h); };
    const flush = () => { spk.forEach((a, st) => { ctx.fillStyle = st; for (let i = 0; i < a.length; i += 4) ctx.fillRect(a[i], a[i + 1], a[i + 2], a[i + 3]); }); spk.clear(); };
    // blocks between the streets: London's mix of yards, back gardens and paving
    ctx.fillStyle = '#7d7868';
    ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < (mobile ? 6000 : 22000); i++) {
      const st = r() < 0.55 ? `rgba(${q6(70 + r() * 30)},${q6(88 + r() * 30)},${q6(50 + r() * 20)},.35)` : `rgba(${q6(120 + r() * 40)},${q6(115 + r() * 35)},${q6(100 + r() * 30)},.3)`;
      dot(st, r() * S, r() * S, (2 + r() * 8) * k, (2 + r() * 8) * k);
    }
    flush();
    yield;
    // areas: green spaces with mown stripes and grain, water, car parks, plazas
    [1, 2, 3, 5, 4, 6, 0].forEach((kind) => areas.filter((a) => a.kind === kind).forEach((a) => {
      ctx.fillStyle = AC[kind];
      poly(ctx, a.rings);
      ctx.fill('evenodd');
      if (kind === 1 || kind === 2) {
        ctx.save(); poly(ctx, a.rings); ctx.clip('evenodd');
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        a.rings[0].forEach(([x, z]) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); });
        const n = Math.min(4000, ((x1 - x0) * (z1 - z0)) / 30);
        for (let i = 0; i < n; i++) { const st = `rgba(${q6(45 + r() * 50)},${q6(75 + r() * 55)},${q6(25 + r() * 25)},.3)`; const [px, pz] = toPx(x0 + r() * (x1 - x0), z0 + r() * (z1 - z0)); dot(st, px, pz, (3 + r() * 6) * k, (3 + r() * 6) * k); }
        flush();
        if (kind === 2) { ctx.strokeStyle = 'rgba(240,240,235,.55)'; ctx.lineWidth = Math.max(1, 0.12 * k); poly(ctx, a.rings); ctx.stroke(); }
        ctx.restore();
      }
    }));
    yield;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    // pavements under the carriageways, then footpaths, then the roads by class (minor first)
    roads.filter((rd) => rd.cls <= 3).forEach((rd) => { ctx.strokeStyle = '#aaa395'; ctx.lineWidth = (rd.w + (rd.cls <= 2 ? 6 : 2)) * k; line(ctx, rd.pts); ctx.stroke(); });
    roads.filter((rd) => rd.cls === 5).forEach((rd) => { ctx.strokeStyle = '#b9b2a2'; ctx.lineWidth = Math.max(1, rd.w * k); line(ctx, rd.pts); ctx.stroke(); });
    roads.filter((rd) => rd.cls === 4).forEach((rd) => { ctx.strokeStyle = '#b5ae9e'; ctx.lineWidth = rd.w * k; line(ctx, rd.pts); ctx.stroke(); });
    [3, 2, 1, 0].forEach((cls) => roads.filter((rd) => rd.cls === cls).forEach((rd) => { ctx.strokeStyle = cls === 3 ? '#57585a' : '#47494c'; ctx.lineWidth = rd.w * k; line(ctx, rd.pts); ctx.stroke(); }));
    // lane markings: dashed centre lines, solid edge lines on the main roads
    ctx.strokeStyle = 'rgba(232,229,218,.8)';
    roads.filter((rd) => rd.cls <= 1).forEach((rd) => {
      ctx.lineWidth = Math.max(1, 0.15 * k); ctx.setLineDash([4.5 * k, 4.5 * k]); line(ctx, rd.pts); ctx.stroke();
    });
    ctx.setLineDash([]);
    // the bus lanes: London's red surface along the kerb (3 m), its wide solid white line on the traffic side
    {
      // the polyline moved d metres to its left (of the points' direction; the left of heading (dx, dz) is (dz, -dx))
      const side = (pts, d) => pts.map(([x, z], i) => {
        const [ax, az] = pts[Math.max(0, i - 1)], [bx, bz] = pts[Math.min(pts.length - 1, i + 1)];
        const L = Math.hypot(bx - ax, bz - az) || 1;
        return [x + ((bz - az) / L) * d, z - ((bx - ax) / L) * d];
      });
      roads.filter((rd) => rd.bl && rd.cls <= 2 && !rd.br && rd.w >= 7).forEach((rd) => {
        [1, 2].filter((b) => rd.bl & b).forEach((b) => {
          const sg = b === 1 ? 1 : -1, o = rd.w / 2 - 1.6;
          ctx.strokeStyle = '#7c2b26'; ctx.lineWidth = 3.0 * k; line(ctx, side(rd.pts, sg * o)); ctx.stroke();
          ctx.strokeStyle = 'rgba(232,229,218,.85)'; ctx.lineWidth = Math.max(1, 0.25 * k); line(ctx, side(rd.pts, sg * (o - 1.6))); ctx.stroke();
        });
      });
    }
    yield;
    // railways
    (data.rl || []).forEach((f) => { const pts = dec(f); ctx.strokeStyle = '#5b5248'; ctx.lineWidth = 5 * k; line(ctx, pts); ctx.stroke(); ctx.strokeStyle = 'rgba(160,160,165,.6)'; ctx.lineWidth = Math.max(1, 0.4 * k); line(ctx, pts); ctx.stroke(); });
    // contact shadow under every building
    ctx.fillStyle = 'rgba(30,28,25,.5)';
    footprints.forEach((f) => { poly(ctx, [f]); ctx.fill(); });
    yield;
    // the basement areas behind the railings
    ctx.fillStyle = 'rgba(22,21,19,.8)';
    areaPaint.forEach((q) => { poly(ctx, [q]); ctx.fill(); });
    if (paint) paint(ctx, toPx, k);
    // the faint grain over it all: a tile of the 2-pixel dots a quarter of the map across, its share of them, filled over
    // the map as a pattern (one fill, not 60,000; at 6% each the repeat does not show). The random stream moves on as
    // if each dot had been drawn from it, so everything after is as before
    {
      const n = mobile ? 20000 : 60000, TS2 = S / 4, tc = document.createElement('canvas');
      tc.width = tc.height = TS2;
      const tx = tc.getContext('2d'), rt = rng(S + 17);
      for (let i = 0; i < n / 16; i++) {
        const v = Math.round((90 + rt() * 70) / 3) * 3;
        dot(`rgba(${v},${Math.round(v * 0.97)},${Math.round(v * 0.9)},.06)`, rt() * TS2, rt() * TS2, 2, 2);
      }
      spk.forEach((a, st) => { tx.fillStyle = st; for (let i = 0; i < a.length; i += 4) tx.fillRect(a[i], a[i + 1], 2, 2); });
      spk.clear();
      for (let i = 0; i < n * 3; i++) r();
      ctx.fillStyle = ctx.createPattern(tc, 'repeat');
      ctx.fillRect(0, 0, S, S);
    }
  }
  mapTex.needsUpdate = true;
  mapTex.anisotropy = 16;
  yield 'city:lamps';
  const ES = mobile ? 1024 : 2048;
  const ek = ES / (2 * H);
  // the lamps painted on the ground, kept for their columns (street.js): x, z, on a main road, towards the road
  const lampPts = [];
  const emTex = canvasTex(ES, ES, () => {});
  {
    const ctx = emTex.image.getContext('2d');
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, ES, ES);
    const lamp = (x, z, rad, a, colr) => {
      const px = (x + H) * ek, pz = (z + H) * ek, rr = Math.max(1.5, rad * ek);
      const g = ctx.createRadialGradient(px, pz, 0, px, pz, rr);
      g.addColorStop(0, `rgba(${colr},${a})`); g.addColorStop(0.25, `rgba(${colr},${a * 0.35})`); g.addColorStop(1, `rgba(${colr},0)`);
      ctx.fillStyle = g; ctx.fillRect(px - rr, pz - rr, rr * 2, rr * 2);
    };
    const warm = '255,214,168', led = '235,240,255';
    lampPts.length = 0;
    // shop windows (about half are open at dawn)
    shopGlow.forEach(([x, z, food]) => { if (keep(x, z) && r() < (food ? 0.75 : 0.5)) lamp(x, z, 4.5, food ? 0.4 : 0.32, food ? '255,190,130' : '255,226,190'); });
    yield;
    for (let ri = 0; ri < roads.length; ri++) {
      const rd = roads[ri];
      if (ri % 200 === 199) yield;
      if (rd.cls > 4) continue;
      const major = rd.cls <= 1, step = major ? 24 : rd.cls === 4 ? 20 : 30;
      let acc = r() * step, side = 1;
      for (let i = 0; i < rd.pts.length - 1; i++) {
        const [x0, z0] = rd.pts[i], [x1, z1] = rd.pts[i + 1];
        const L = Math.hypot(x1 - x0, z1 - z0);
        if (L < 0.01) continue;
        const nx = -(z1 - z0) / L, nz = (x1 - x0) / L;
        while (acc < L) {
          const t = acc / L, off = (rd.w / 2 + 1.5) * side;
          const x = x0 + (x1 - x0) * t + nx * off, z = z0 + (z1 - z0) * t + nz * off;
          if (keep(x, z)) { lamp(x, z, major ? 10 : 7, major ? 0.55 : 0.42, major ? led : warm); lampPts.push([x, z, major, -nx * side, -nz * side]); }
          side = -side; acc += step / 2;
        }
        acc -= L;
      }
    }
  }
  emTex.needsUpdate = true;
  emTex.colorSpace = THREE.SRGBColorSpace;
  yield 'city:water';
  // the map's ground is cut (an alpha test on its texture) only where the river reaches into it
  // (does any bank segment enter the square? Liang-Barsky)
  const segIn = ([x0, z0], [x1, z1]) => {
    let t0 = 0, t1 = 1;
    const dx = x1 - x0, dz = z1 - z0;
    for (const [p, q] of [[-dx, x0 + H], [dx, H - x0], [-dz, z0 + H], [dz, H - z0]]) {
      if (p === 0) { if (q < 0) return false; continue; }
      const t = q / p;
      if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
    return true;
  };
  const cutRiver = low && rv.some((rings) => rings.some((r2) => r2.some((p, i) => segIn(p, r2[(i + 1) % r2.length]))));
  const cutMap = cutRiver || docks.length > 0;
  if (cutMap) {
    // cut the river and the docks out of the map: the lowered water shows through. A dock's outline is set 0.5 m out
    // over its water first, so the ground's edge always laps over the wall's top and never leaves a gap
    const cv = mapTex.image, ctx = cv.getContext('2d');
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000';
    if (cutRiver) rv.forEach((rings) => { poly(ctx, rings); ctx.fill('evenodd'); });
    const inset = (ring, ri) => {
      const n = ring.length, sg = (ringArea(ring) > 0 ? 1 : -1) * (ri === 0 ? 1 : -1);
      const wn = ring.map(([xa, za], i) => { const [xb, zb] = ring[(i + 1) % n], L = Math.hypot(xb - xa, zb - za) || 1; return [(-(zb - za) / L) * sg, ((xb - xa) / L) * sg]; });
      return ring.map(([x, z], i) => {
        const [ax, az] = wn[(i + n - 1) % n], [bx, bz] = wn[i];
        let mx = ax + bx, mz = az + bz; const l = Math.hypot(mx, mz) || 1; mx /= l; mz /= l;
        const k = Math.min(2, 1 / Math.max(0.5, mx * bx + mz * bz));
        return [x + mx * 0.5 * k, z + mz * 0.5 * k];
      });
    };
    docks.forEach(({ rings }) => { poly(ctx, rings.map(inset)); ctx.fill('evenodd'); });
    ctx.globalCompositeOperation = 'source-over';
    mapTex.needsUpdate = true;
  }
  // the map's ground: one plane, the river and docks cut from its alpha
  const dockY = new Map(docks.map((d) => [d.ai, d.y]));
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(2 * H, 2 * H), plainMaterial({ map: mapTex, roughness: 0.95, emissiveMap: emTex, emissive: '#ffffff', emissiveIntensity: 1.1, ...(cutMap ? { alphaTest: 0.5 } : {}) }, 'city-ground-' + site));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);
  // water surfaces as real reflective geometry just above the map, and the river (lowered: one plane under the
  // ground, seen through the cut): all one mesh, one draw call
  const waterMat = plainMaterial({ color: '#25343b', roughness: 0.06, metalness: 0.05 }, 'city-water');
  const waterGeos = [];
  const shapeGeo = (rings, y) => {
    try {
      const shp = new THREE.Shape(rings[0].map(([x, z]) => new THREE.Vector2(x, -z)));
      rings.slice(1).forEach((h) => shp.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z)))));
      const g = new THREE.ShapeGeometry(shp);
      g.deleteAttribute('uv');
      g.rotateX(-Math.PI / 2); g.translate(0, y, 0);
      if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
      waterGeos.push(g);
    } catch { /* skip */ }
  };
  areas.forEach((a, ai) => {
    if (a.kind !== 0) return;
    // a canal or dock: at its own level, below the towpath or quay
    if (dockY.has(ai)) { shapeGeo(a.rings, dockY.get(ai)); return; }
    if (Math.abs(ringArea(a.rings[0])) < 60) return;
    const n0 = waterGeos.length;
    shapeGeo(a.rings, 0.3);
    if (!low || waterGeos.length === n0) return;
    // the map's own outline of the lowered river: keep only the triangles off it (docks, ponds, canals stay at street level)
    const g = waterGeos[n0], p = g.attributes.position, ix = g.index.array, keepI = [];
    for (let i = 0; i < ix.length; i += 3) {
      const x = (p.getX(ix[i]) + p.getX(ix[i + 1]) + p.getX(ix[i + 2])) / 3, z = (p.getZ(ix[i]) + p.getZ(ix[i + 1]) + p.getZ(ix[i + 2])) / 3;
      if (!onRiver(x, z, 4)) keepI.push(ix[i], ix[i + 1], ix[i + 2]);
    }
    if (keepI.length) g.setIndex(keepI); else { waterGeos.pop(); g.dispose(); }
  });
  // the river as mapped: at the lowered level, or flush with the streets if the ground could not be cut
  rv.forEach((rings) => shapeGeo(rings, low ? WL : 0.22));
  // the docks beyond the map, below their quays
  outer.forEach(({ rings, y }) => shapeGeo(rings, y));
  // the canals' narrow runs beyond the map (cn, from their mapped lines: the Regent's Canal past Camden and Islington,
  // the Hertford Union, the Limehouse Cut, the Grand Union to Paddington): too thin to cut out of the far ground, so
  // strips of water laid on it, 0.15 m up (the callers draw the far ground with a polygon offset, so it never shows
  // through), in this same mesh. Broken where they reach the river or a dock beyond the map, which have their own water.
  // canalNear (returned) keeps the outer city off them by their half-width and a towpath, not the river's 50 m.
  const canalSegs = [];
  if (farGeo && data.cn && data.cn.length) {
    const inR = (ring, x, z) => { let ins = false; for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) { const [xa, za] = ring[a], [xb, zb] = ring[b]; if ((za > z) !== (zb > z) && x < ((xb - xa) * (z - za)) / (zb - za + 1e-12) + xa) ins = !ins; } return ins; };
    const wetAt = (x, z) => onRiver(x, z, 2) || outer.some((d) => x > d.bb[0] - 2 && x < d.bb[1] + 2 && z > d.bb[2] - 2 && z < d.bb[3] + 2 && inR(d.rings[0], x, z));
    const P = [], I = [], CY = -0.25;
    const strip = (pts, hw) => {
      if (pts.length < 2) return;
      const v0 = P.length / 3, n = pts.length;
      for (let i = 0; i < n; i++) {
        const [x, z] = pts[i], [xa, za] = pts[Math.max(0, i - 1)], [xb, zb] = pts[Math.min(n - 1, i + 1)];
        // the mitred normal: the two segments' normals averaged, stretched to keep the width (at most twice)
        const la = Math.hypot(x - xa, z - za) || 1, lb = Math.hypot(xb - x, zb - z) || 1;
        const na = i ? [-(z - za) / la, (x - xa) / la] : [-(zb - z) / lb, (xb - x) / lb], nb = i < n - 1 ? [-(zb - z) / lb, (xb - x) / lb] : na;
        let mx = na[0] + nb[0], mz = na[1] + nb[1]; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
        const k = Math.min(2, 1 / Math.max(0.5, mx * nb[0] + mz * nb[1]));
        P.push(x + mx * hw * k, CY, z + mz * hw * k, x - mx * hw * k, CY, z - mz * hw * k);
        // (wound so the strip faces up: the material is single-sided)
        if (i) { const v = v0 + 2 * i; I.push(v - 2, v, v - 1, v - 1, v, v + 1); }
      }
    };
    // out to CANAL_FAR from the campus: beyond, a canal is under a pixel deep from the intro's heights (13 m of water
    // seen at 6 degrees from 4.5 km is about a metre), so neither drawn nor kept clear
    const CANAL_FAR = mobile ? 3200 : 4500;
    data.cn.forEach((c) => {
      const hw = c[0] / 20, pts = dec(c.slice(1));
      let run = [];
      const end = () => { strip(run, hw); for (let i = 1; i < run.length; i++) canalSegs.push([run[i - 1][0], run[i - 1][1], run[i][0], run[i][1], hw]); run = []; };
      for (let i = 1; i < pts.length; i++) {
        // each segment tested every 40 m, so a run stops near where it meets the river or a dock, or goes out of
        // range; its vertices only where it bends or stops
        const [x, z] = pts[i], [xa, za] = pts[i - 1], L = Math.hypot(x - xa, z - za), m = Math.max(1, Math.ceil(L / 40));
        for (let j = 1; j <= m; j++) {
          const qx = xa + ((x - xa) * (j - 0.5)) / m, qz = za + ((z - za) * (j - 0.5)) / m;
          if (Math.hypot(qx, qz) > CANAL_FAR || wetAt(qx, qz)) {
            const e = [xa + ((x - xa) * (j - 1)) / m, za + ((z - za) * (j - 1)) / m], l = run[run.length - 1];
            if (l && Math.hypot(l[0] - e[0], l[1] - e[1]) > 0.01) run.push(e);
            end(); continue;
          }
          if (!run.length) run.push([xa + ((x - xa) * (j - 1)) / m, za + ((z - za) * (j - 1)) / m]);
        }
        if (run.length) run.push([x, z]);
      }
      end();
    });
    if (I.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(P.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
      g.setIndex(I);
      waterGeos.push(g);
    }
  }
  // is the box [x0, x1] x [z0, z1] on a canal beyond the map, or within m metres of its water?
  const CG = 200, canalGrid = new Map();
  canalSegs.forEach((s) => {
    const r = s[4] + 60;
    for (let i = Math.floor((Math.min(s[0], s[2]) - r) / CG); i <= Math.floor((Math.max(s[0], s[2]) + r) / CG); i++) {
      for (let j = Math.floor((Math.min(s[1], s[3]) - r) / CG); j <= Math.floor((Math.max(s[1], s[3]) + r) / CG); j++) {
        const k = i * 4096 + j; if (!canalGrid.has(k)) canalGrid.set(k, []); canalGrid.get(k).push(s);
      }
    }
  });
  const canalNear = (x0, x1, z0, z1, m = 3) => {
    const k = Math.floor((x0 + x1) / 2 / CG) * 4096 + Math.floor((z0 + z1) / 2 / CG), list = canalGrid.get(k);
    if (!list) return false;
    const boxD = (x, z) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
    return list.some(([ax, az, bx, bz, hw]) => {
      // the segment against the box: sampled every 4 m (the boxes are 35 m and more)
      const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / 4));
      for (let i = 0; i <= n; i++) if (boxD(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n) < hw + m) return true;
      return false;
    });
  };
  if (waterGeos.length) {
    const wg = mergeGeometries(waterGeos);
    waterGeos.forEach((g) => g.dispose());
    if (wg) { const m = new THREE.Mesh(wg, waterMat); m.receiveShadow = true; group.add(m); }
  }
  yield 'city:river-mask';
  // the river as a mask over +-RIVER_R (1 inside): the cloud shader's water, and kept clear by the outer city
  let riverTex = null, inRiver = null;
  if (rv.length) {
    const RS = mobile ? 512 : 1024, rk = RS / (2 * RIVER_R);
    riverTex = canvasTex(RS, RS, (ctx) => {
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, RS, RS);
      ctx.fillStyle = '#fff';
      // softened by a pixel or so, so the shader's threshold draws a smooth bank rather than the texels' steps
      ctx.filter = 'blur(1.4px)';
      ctx.beginPath();
      // the river and the docks beyond the map (the outer city keeps off both; the clouds' ground shows them as water)
      // (one path and one fill: each blurred fill costs a pass over the whole canvas; they never overlap)
      [...rv, ...outer.map((d) => d.rings)].forEach((rings) => rings.forEach((rr) => rr.forEach(([x, z], i) => { const a = (x + RIVER_R) * rk, b = (z + RIVER_R) * rk; i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); })));
      ctx.fill('evenodd');
      ctx.filter = 'none';
      // a black border, so the clamped edge never smears water across the far ground
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, RS, 2); ctx.fillRect(0, RS - 2, RS, 2); ctx.fillRect(0, 0, 2, RS); ctx.fillRect(RS - 2, 0, 2, RS);
    }, { linear: true, aniso: 1 });
    riverTex.wrapS = riverTex.wrapT = THREE.ClampToEdgeWrapping;
    const px = riverTex.image.getContext('2d').getImageData(0, 0, RS, RS).data;
    // is (x, z) on the river, or within m metres of it?
    inRiver = (x, z, m = 0) => {
      for (const [dx, dz] of [[0, 0], [m, 0], [-m, 0], [0, m], [0, -m]]) {
        const i = Math.floor((x + dx + RIVER_R) * rk), j = Math.floor((z + dz + RIVER_R) * rk);
        if (i >= 0 && j >= 0 && i < RS && j < RS && px[(j * RS + i) * 4] > 127) return true;
        if (!m) break;
      }
      return false;
    };
  }
  // (its own phase in the start-up's busy list: it was counted under the river's mask)
  yield 'city:bridges';
  // the bridges over it
  // and, with the river lowered, its granite walls, the Embankment's lamps and festoons, and the boats on it
  if ((data.bg && data.bg.length) || low || docks.length) {
    try { group.add(buildBridges(data.bg || [], { mobile, water: low ? WL : 0, banks: low ? rv : null, river: (data.river || []).map(dec), docks: [...docks, ...outer], crossings: docks.length ? [...roads.map((rd) => ({ pts: rd.pts, w: rd.w, rail: false })), ...(data.rl || []).map((f) => ({ pts: dec(f), w: 7, rail: true }))] : [], piers: low ? data.pr || [] : [], shore: low ? (data.fs || []).map(([k, ...f]) => ({ k, ring: dec(f) })) : [], locks: data.lk || [], seed: site === 'ucl' ? 11 : site.length * 7 }).group); } catch (e) { console.error(e); }
  }

  yield 'city:traffic';
  // ---------------------------------------------------------------- traffic on the main roads
  const trafficU = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uVehR: { value: vehR(mobile) } };
  {
    const P = [], UV = [], I = [];
    let off = 0;
    roads.filter((rd) => rd.cls <= 1 && !rd.br).forEach((rd) => {
      off += 977.3;
      let s = off;
      for (let i = 0; i < rd.pts.length; i++) {
        const [x, z] = rd.pts[i];
        const [xa, za] = rd.pts[Math.max(0, i - 1)], [xb, zb] = rd.pts[Math.min(rd.pts.length - 1, i + 1)];
        const L = Math.hypot(xb - xa, zb - za) || 1;
        const nx = -(zb - za) / L, nz = (xb - xa) / L, hw = rd.w * 0.4;
        if (i) s += Math.hypot(x - rd.pts[i - 1][0], z - rd.pts[i - 1][1]);
        const v = P.length / 3;
        P.push(x - nx * hw, 0.35, z - nz * hw, x + nx * hw, 0.35, z + nz * hw);
        UV.push(s, 0, s, 1);
        if (i) I.push(v - 2, v, v - 1, v - 1, v, v + 1);
      }
    });
    if (I.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
      g.setIndex(I);
      const TV = 'varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }';
      const TF = `uniform float uTime; uniform vec3 uCam; uniform float uVehR; varying vec2 vUv; varying vec3 vW;
        float th(float n){ return fract(sin(n) * 43758.5453); }
        void main(){
          float L = vUv.x, a = vUv.y;
          float l1 = exp(-pow((a - 0.3) / 0.07, 2.0)), l2 = exp(-pow((a - 0.7) / 0.07, 2.0));
          float s1 = L * 0.032 - uTime * 0.5, s2 = L * 0.032 + uTime * 0.46;
          float d1 = exp(-pow((fract(s1) - 0.5) * 26.0, 2.0)) * step(0.5, th(floor(s1)));
          float d2 = exp(-pow((fract(s2) - 0.5) * 26.0, 2.0)) * step(0.5, th(floor(s2) * 1.3));
          vec3 c = vec3(1.7, 1.55, 1.35) * d1 * l1 * 3.0 + vec3(1.9, 0.12, 0.06) * d2 * l2 * 2.4;
          c *= smoothstep(7000.0, 1200.0, length(vW - uCam));
          // the streets near the campus have their vehicles, moving (street.js), out to uVehR from it: the streaks fade
          // out wherever those are drawn with their lights (600 m from the camera)
          c *= 1.0 - smoothstep(uVehR, uVehR - 120.0, length(vW.xz)) * smoothstep(600.0, 450.0, length(vW - uCam));
          gl_FragColor = vec4(c, 1.0);
        }`;
      const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: TV, fragmentShader: TF, uniforms: trafficU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      m.frustumCulled = false;
      group.add(m);
    }
  }

  yield 'city:trees';
  // ---------------------------------------------------------------- trees: mapped street trees, then the parks and squares
  // Each tree has a form: ts in the bake, from OpenStreetMap's genus, species or leaf_type (bake_city.py's TREE_FORM),
  // else drawn from where it stands, after the mix the mapped trees show (planes ring the squares and line the avenues):
  // 1 plane (tall and open: separate clumps on a long pale stem), 2 large broadleaf (lime, oak, chestnut: a full round
  // crown), 3 small ornamental (cherry, pear, rowan, purple plum), 4 slender (birch, ginkgo, alder), 5 conifer.
  // The budget is in canopy lobes (instances), not trees: the old 6 lobes a tree at 1400 and 5200 trees. The smaller
  // forms have fewer lobes, so more trees fit in it. And it is weighed by what a lobe costs a frame where it stands
  // (the camera keeps near the campus, so a near lobe is drawn finer): no more than the old fill spent at any of the
  // five, with a margin (desktop 30-47k, mobile 13-18k; render_intro.py prints it). The trees go nearest the campus first, loosely, so a park thins out rather
  // than stopping at a line
  const trees = [];
  const T = data.t || [], TS = data.ts || '';
  // the map's own trees are the first tn of t (bake_city.py); the rest are the boroughs' inventories' trees the map lacks
  const TN = data.tn != null ? data.tn : T.length / 3;
  const maxTrees = mobile ? 1800 : 6600;
  // (Queen Mary's old fill spent half as much again as the others, 46k: its mapped trees and Mile End Park lie round the
  // campus; at 1.4 times the budget its frames still draw fewer triangles than they did)
  const maxLobes = mobile ? 8000 : 29600, maxCost = (mobile ? 12000 : 29000) * (site === 'qmul' ? 1.4 : 1);
  const lobeCost = (x, z) => { const d = Math.hypot(x, z); return d < 400 ? 3 : d < 700 ? 2 : d < 1100 ? 1 : 0.5; };
  let lobesN = 0, costN = 0;
  const MIX = {
    street: [34, 25, 29, 12, 0], tall: [65, 35, 0, 0, 0], square: [70, 24, 0, 6, 0], lawn: [42, 36, 10, 12, 0],
    avenue: [48, 52, 0, 0, 0], belt: [44, 48, 0, 8, 0], grove: [28, 44, 6, 12, 10], wood: [0, 58, 6, 21, 15],
  };
  // a tree: [x, z, height, crown radius, form, lobes]; heights where the map has none
  const LOBES = [0, 5, 4, 3, 3, 3];
  const cell5 = (x, z) => Math.floor(x / 5) * 100003 + Math.floor(z / 5);
  const pip = (x, z, ring) => { let ins = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, zi] = ring[i], [xj, zj] = ring[j]; if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi) ins = !ins; } return ins; };
  const edgeD = (x, z, ring) => { let d = Infinity; for (let i = 0; i < ring.length; i++) { const [x0, z0] = ring[i], [x1, z1] = ring[(i + 1) % ring.length]; const dx = x1 - x0, dz = z1 - z0; const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / (dx * dx + dz * dz || 1))); d = Math.min(d, Math.hypot(x - x0 - dx * t, z - z0 - dz * t)); } return d; };
  const segD = (x, z, x0, z0, x1, z1) => { const dx = x1 - x0, dz = z1 - z0; const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(x - x0 - dx * t, z - z0 - dz * t); };
  // groves and open lawns in the big parks: a smooth noise field, about 60 m across
  const hs2 = (i, j) => { const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return v - Math.floor(v); };
  const vn = (x, z) => { const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j, su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
    return (hs2(i, j) * (1 - su) + hs2(i + 1, j) * su) * (1 - sv) + (hs2(i, j + 1) * (1 - su) + hs2(i + 1, j + 1) * su) * sv; };
  const paths = roads.filter((rd) => rd.cls >= 4);
  // the real trees within reach, nearest the campus first: the map's own (i < TN) and the inventories'
  const real = [];
  for (let i = 0; i + 2 < T.length; i += 3) { const x = T[i] / 10, z = T[i + 1] / 10, d = Math.hypot(x, z); if (d <= R && keep(x, z)) real.push([d, i]); }
  real.sort((p, q) => p[0] - q[0]);
  // Surveyed parks: where the inventories (the Royal Parks', the boroughs') or the map have every tree of a park, its
  // real trees stand at 15-140 a hectare and its lawns are open; an unsurveyed park has 0-7. In a surveyed park the
  // fill would only scatter trees over the lawns between the real masses, so it plants none there (SURVEYED: at least
  // 20 real trees and 8 a hectare)
  const surveyed = new Set(), inSurveyed = new Set();
  {
    const g = new Map(), GC = 50, gk = (x, z) => Math.floor(x / GC) * 100003 + Math.floor(z / GC);
    real.forEach(([, i]) => { const x = T[i] / 10, z = T[i + 1] / 10, k = gk(x, z); if (!g.has(k)) g.set(k, []); g.get(k).push(x, z, i); });
    for (const a of areas) {
      if (a.kind !== 1 && a.kind !== 3) continue;
      const ring = a.rings[0];
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, ar = 0;
      ring.forEach(([x, z], i) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); const [x2, z2] = ring[(i + 1) % ring.length]; ar += x * z2 - x2 * z; });
      ar = Math.abs(ar) / 2;
      if (ar < 1000) continue;
      const ins = [];
      for (let cx = Math.floor(x0 / GC); cx <= Math.floor(x1 / GC); cx++) for (let cz = Math.floor(z0 / GC); cz <= Math.floor(z1 / GC); cz++) {
        const c = g.get(cx * 100003 + cz);
        if (c) for (let j = 0; j < c.length; j += 3) if (pip(c[j], c[j + 1], ring)) ins.push(c[j + 2]);
      }
      if (ins.length >= 20 && ins.length / (ar / 1e4) >= 8) { surveyed.add(a); ins.forEach((i) => inSurveyed.add(i)); }
    }
  }
  // Real trees in a mass or a close row (at least CROWD_N others within CROWD_D metres): their crowns run together, so
  // three larger lobes read as the five or six (the fill's groves are drawn so already, thinner()). Beyond THIN_R of the
  // campus, where the camera never comes within the near level's 300 m of them, and for the small forms (ornamental,
  // slender, conifer: three or four lobes) everywhere. Only the planting that is drawn thins them: the old selection,
  // which sets the budgets, keeps their lobes as they were, so the same triangles hold more of the real trees
  const CROWD_D = 10, CROWD_N = 2, THIN_R = 300;
  const crowd = new Set();
  {
    const g = new Map(), gk = (x, z) => Math.floor(x / CROWD_D) * 100003 + Math.floor(z / CROWD_D);
    real.forEach(([, i]) => { const x = T[i] / 10, z = T[i + 1] / 10, k = gk(x, z); if (!g.has(k)) g.set(k, []); g.get(k).push(x, z); });
    real.forEach(([, i]) => {
      const x = T[i] / 10, z = T[i + 1] / 10, cx = Math.floor(x / CROWD_D), cz = Math.floor(z / CROWD_D);
      let n = 0;
      for (let dx = -1; dx <= 1 && n < CROWD_N; dx++) for (let dz = -1; dz <= 1 && n < CROWD_N; dz++) {
        const c = g.get((cx + dx) * 100003 + cz + dz);
        if (c) for (let j = 0; j < c.length; j += 2) { const d2 = (c[j] - x) ** 2 + (c[j + 1] - z) ** 2; if (d2 > 0.01 && d2 < CROWD_D * CROWD_D) n++; }
      }
      if (n >= CROWD_N) crowd.add(i);
    });
  }
  // the parks', squares' and woods' candidate trees, once, from the main random stream; each planting skips those its
  // real trees stand near
  const cand = [];
  {
    // every park, square and wood offers candidate trees; all are drawn from the random stream in a fixed order, then the
    // nearest are planted until the budget runs out (the old fill went smallest park first, and ran out before any park
    // over about 1.5 ha: Kensington Gardens and the Bloomsbury squares had no trees but their mapped ones)
    let np = 0;
    for (const a of areas) {
      if (a.kind !== 1 && a.kind !== 3) continue;
      if (++np % 60 === 0) yield;
      const ring = a.rings[0];
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      ring.forEach(([x, z]) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); });
      if (Math.hypot(Math.max(0, Math.abs((x0 + x1) / 2) - (x1 - x0) / 2), Math.max(0, Math.abs((z0 + z1) / 2) - (z1 - z0) / 2)) > R) continue;
      const big = (x1 - x0) * (z1 - z0) > 120000, wood = a.kind === 3, sv = surveyed.has(a);
      const step = big ? 14 : 9;
      // the park's own paths: kept clear, and in the big parks the long straight walks are avenues
      const own = big ? paths.filter((rd) => rd.pts.some(([x, z]) => x > x0 && x < x1 && z > z0 && z < z1)) : [];
      const onPath = (px, pz) => own.some((rd) => { for (let i = 0; i + 1 < rd.pts.length; i++) if (segD(px, pz, rd.pts[i][0], rd.pts[i][1], rd.pts[i + 1][0], rd.pts[i + 1][1]) < rd.w / 2 + 2) return true; return false; });
      for (let x = x0 + 3; x < x1; x += step) for (let z = z0 + 3; z < z1; z += step) {
        const px = x + (r() - 0.5) * step * 0.8, pz = z + (r() - 0.5) * step * 0.8, u = r();
        const d = Math.hypot(px, pz);
        if (d > R || !pip(px, pz, ring) || !keep(px, pz)) continue;
        const e = edgeD(px, pz, ring);
        let pr, mix;
        let dense = false;
        if (wood) { pr = 0.8; mix = MIX.wood; dense = true; }
        else if (big) {
          const g = vn(px / 60, pz / 60) * 0.65 + vn(px / 23 + 7.3, pz / 23 - 2.1) * 0.35;
          if (e < 10) { pr = 0.62; mix = MIX.belt; } else if (g > 0.6) { pr = 0.46; mix = MIX.grove; dense = true; } else if (g > 0.5) { pr = 0.15; mix = MIX.grove; } else { pr = 0.045; mix = MIX.lawn; }
        } else if (e < 10) { pr = 0.8; mix = MIX.square; } else { pr = 0.3; mix = MIX.lawn; }
        if (u >= pr || (big && onPath(px, pz))) continue;
        cand.push([d * (0.7 + 0.6 * r()), px, pz, mix, dense, sv]);
      }
      // avenues: both sides of a big park's straight walks over 60 m, a tree every 13 m, 3.5 m off the path's edge
      own.forEach((rd) => {
        for (let i = 0; i + 1 < rd.pts.length; i++) {
          const [ax, az] = rd.pts[i], [bx, bz] = rd.pts[i + 1], L = Math.hypot(bx - ax, bz - az);
          if (L < 60) continue;
          const nx = -(bz - az) / L, nz = (bx - ax) / L, off = rd.w / 2 + 3.5;
          for (let s2 = 5; s2 < L - 5; s2 += 13) for (const sd of [-1, 1]) {
            const px = ax + ((bx - ax) * s2) / L + nx * off * sd, pz = az + ((bz - az) * s2) / L + nz * off * sd, u = r();
            if (u > 0.8 || Math.hypot(px, pz) > R || !pip(px, pz, ring) || !keep(px, pz)) continue;
            cand.push([Math.hypot(px, pz) * (0.7 + 0.6 * r()), px, pz, MIX.avenue, false, sv]);
          }
        }
      });
    }
    cand.sort((p, q) => p[0] - q[0]);
  }
  // plant: the real trees (indices into T), then the parks' and squares' fill, every choice drawn from the random stream
  // rr. take(tree, fill) is true when the budget takes it, false when not, null when it is full; stop() before each
  // real tree ends their run (the old cap on them)
  function plant(rr, idx, take, stop, thinReal = false) {
    const pick = (w) => { let u = rr() * 100; for (let i = 0; i < w.length; i++) { u -= w[i]; if (u < 0) return i + 1; } return 2; };
    const mkTree = (x, z, f, hm) => {
      const H0 = [0, 16, 12, 6, 10, 9][f], HR = [0, 10, 9, 4, 7, 8][f], CR = [0, 0.36, 0.34, 0.42, 0.2, 0.23][f];
      const h = hm ? Math.max(5, hm) : H0 + rr() * HR;
      return [x, z, h, h * CR * (0.85 + rr() * 0.3), f, LOBES[f] + (rr() < 0.5 ? 1 : 0)];
    };
    // trees inside a grove or a wood: their crowns run together, so three lobes read the same
    const thinner = (t) => { t[5] = 3; return t; };
    const near5 = new Map();
    for (const i of idx) {
      if (stop()) break;
      const x = T[i] / 10, z = T[i + 1] / 10, hm = T[i + 2] / 10;
      let f = +(TS[i / 3] || 0);
      if (f === 0 || f === 6) f = hm >= 17 ? pick(MIX.tall) : pick(MIX.street.map((w, j) => (f === 6 && j === 4 ? 0 : w)));
      const t = mkTree(x, z, f, hm);
      // (three lobes, each grown to keep the crown's volume: t.g)
      if (thinReal && t[5] > 3 && (f >= 3 || (crowd.has(i) && Math.hypot(x, z) > THIN_R))) { t.g = Math.cbrt(t[5] / 3); t[5] = 3; }
      if (i / 3 >= TN) t.inv = true;
      if (inSurveyed.has(i)) t.sv = true;
      const ok = take(t, false);
      if (ok) near5.set(cell5(x, z), true);
      else if (ok === null) break;
    }
    const mappedNear = (x, z) => { for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (near5.has(cell5(x + dx * 5, z + dz * 5))) return true; return false; };
    for (const [, px, pz, mix, dense, sv] of cand) { if (mappedNear(px, pz)) continue; const t = mkTree(px, pz, pick(mix), 0); if (take(dense ? thinner(t) : t, true, sv) === null) break; }
  }
  // The old budget: the map's own trees first (to 60% of the trees), then the fill, in canopy lobes weighed by what a
  // lobe costs a frame by its distance from the campus
  const oldTake = (out) => (t) => {
    const c = t[5] * lobeCost(t[0], t[1]);
    if (out.length >= maxTrees || out.lobes + t[5] > maxLobes || out.cost + c > maxCost) return out.length >= maxTrees ? null : false;
    out.push(t); out.lobes += t[5]; out.cost += c; return true;
  };
  // canopies (see the meshes below): their levels' triangles, for the budget by the camera's own frames
  // (the blob: 8 triangles, 2026-12-31; it was the base icosahedron's 20, the largest share of the aerial frames' trees)
  const lobe = treeLevels(5), blobGeo = blobGeometry(5);
  // (one blob a tree from 1300 m, where a crown is about 8 pixels across; it was 1800: the triangles that saves buy the
  // inventories' trees)
  const NEAR_AT = 300, BLOB_AT = 1300;
  const triOf = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
  const views = (camViews || []).map((v) => ({ x: v.pos[0], y: v.pos[1], z: v.pos[2], fru: new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().fromArray(v.m)) }));
  const mapped = real.filter(([, i]) => i / 3 < TN).map(([, i]) => i);
  if (!views.length) {
    // (no camera path given: the old budget over the map's own trees, as before the inventories)
    const out = Object.assign(trees, { lobes: 0, cost: 0 });
    plant(r, mapped, (t) => oldTake(out)(t), () => trees.length >= maxTrees * 0.6);
    lobesN = out.lobes; costN = out.cost;
  } else {
    // The budget by the camera's own frames. A tree costs, in each of the views along the intro's path (camViews,
    // engine.js) whose frustum takes in its 200 m cell, its lobes' triangles at the level its 400 m tile is drawn at
    // there (as inst draws them: near, from 300 m the 20-triangle lobe, from 850 m half the lobes, from BLOB_AT one blob,
    // and its trunk within 700 m), counted apart by view and level (the old levels' distances: 300, 850, 1800 m); and its
    // vertices. The old selection, run dry on its own random stream over the map's own trees and costed at the old
    // levels (the blob from 1800 m), sets what each view and level may draw, so no frame draws more than it did; the real
    // trees, the map's and then the inventories', go first, nearest the campus, but leave the fill FILL_KEEP of what it drew
    // in each, so the parks keep their woods where the streets' trees crowd the views. A tree no view takes in is left
    // out. (Tried 2026-12-24: each view's triangles as one budget, not by level: the near trees then crowded out the far
    // ones, 3821 trees at UCL desktop against 5279 by level and 6367 before)
    const FILL_KEEP = 0.75;
    // (the trees turned away: by the level that was full, then for vertices, then seen by no view)
    const rej = [0, 0, 0, 0, 0, 0];
    const lt = [triOf(mobile ? lobe.mid : lobe.near), triOf(lobe.far), triOf(lobe.far) * 0.5], bt = triOf(blobGeo);
    const lobeV = lobe.near.attributes.position.count, treeV = blobGeo.attributes.position.count + 6;
    // (the first two passes cost the blob as the base icosahedron it was, 20 triangles on 12 vertices, so they choose the
    // same trees as before; the third spends what the 8-triangle blob saves)
    const BT0 = 20, TV0 = 12 + 6;
    const sph = new THREE.Sphere(new THREE.Vector3(), CELL * 0.75 + 18);
    // (each 200 m cell's views: [component, level as the old selection drew it, level now, trunk drawn] a view that takes
    // it in, worked out once)
    const cellViews = new Map(), cs = new Float64Array(views.length * 2);
    const costOf = (t, old, blobT = BT0) => {
      const x = t[0], z = t[1], cx = Math.floor((x + H) / CELL), cz = Math.floor((z + H) / CELL), ck = cx * 1000 + cz;
      let cv = cellViews.get(ck);
      if (!cv) {
        cv = [];
        const [tx, tz] = tileC(tileOf(x, z));
        sph.center.set(cx * CELL - H + CELL / 2, 12, cz * CELL - H + CELL / 2);
        for (let v = 0; v < views.length; v++) {
          const w = views[v];
          if (!w.fru.intersectsSphere(sph)) continue;
          const d = Math.hypot(w.x - tx, w.y, w.z - tz), b = d < 300 ? 0 : d < 850 ? 1 : d < 1800 ? 2 : 3, bn = d < NEAR_AT ? 0 : d < 850 ? 1 : d < BLOB_AT ? 2 : 3;
          cv.push(v * 4 + b, b, bn, d < 700 ? 6 : 0);
        }
        cellViews.set(ck, cv);
      }
      // (into the one scratch array, its length returned: no garbage a tree)
      const o = old ? 1 : 2;
      let n = 0;
      for (let i = 0; i < cv.length; i += 4) { cs[n++] = cv[i]; cs[n++] = (cv[i + o] < 3 ? t[5] * lt[cv[i + o]] : blobT) + cv[i + 3]; }
      return n;
    };
    const NC = views.length * 4, B = new Float64Array(NC), F = new Float64Array(NC), U = new Float64Array(NC);
    let BV = 0, FV = 0, UV = 0;
    {
      const base = Object.assign([], { lobes: 0, cost: 0 }), fillOf = new Set(), tk = oldTake(base);
      plant(rng(site.length * 977 + 31), mapped, (t, fill) => { const ok = tk(t); if (ok && fill) fillOf.add(t); return ok; }, () => base.length >= maxTrees * 0.6);
      base.forEach((t) => { const n = costOf(t, true), fill = fillOf.has(t), vv = t[5] * lobeV + TV0; for (let i = 0; i < n; i += 2) { B[cs[i]] += cs[i + 1]; if (fill) F[cs[i]] += cs[i + 1]; } BV += vv; if (fill) FV += vv; });
    }
    let nInv = 0, nFill = 0, nGhost = 0, n2 = 0;
    // (a surveyed park's fill is planted as a ghost: it takes its room in the budget, so every choice after it is the one
    // the full fill makes, but it is not drawn. G and GV hold the ghosts' share, which the second pass below hands on)
    const G = new Float64Array(NC);
    let GV = 0;
    // (the real trees the budget turned away, for the second pass)
    const retry = [];
    // (the map's own trees before the inventories': the mapped rows the old selection drew, the Embankment's planes, keep
    // their place, and the inventories' fill the room the blob level and the fill's share leave. Tried 2026-12-24 with
    // one list nearest the campus first: the inventories' street trees round the campus took the views' budgets, and
    // LSE's Embankment and its gardens went bare)
    let nThin = 0;
    plant(r, [...mapped, ...real.filter(([, i]) => i / 3 >= TN).map(([, i]) => i)], (t, fill, sv) => {
      if (trees.length + nGhost >= maxTrees * 2) return null;
      const keepF = fill ? 0 : FILL_KEEP, vv = t[5] * lobeV + TV0;
      if (UV + vv > BV - keepF * FV) { rej[4]++; if (!fill) retry.push(t); return false; }
      const n = costOf(t);
      // (a tree none of the views takes in would spend vertices on nothing)
      if (!n) { rej[5]++; return false; }
      for (let i = 0; i < n; i += 2) { const j = cs[i]; if (U[j] + cs[i + 1] > B[j] - keepF * F[j] + 1e-6) { rej[j % 4]++; if (!fill) retry.push(t); return false; } }
      for (let i = 0; i < n; i += 2) U[cs[i]] += cs[i + 1];
      UV += vv;
      if (sv) { for (let i = 0; i < n; i += 2) G[cs[i]] += cs[i + 1]; GV += vv; nGhost++; return true; }
      trees.push(t); lobesN += t[5];
      if (fill) nFill++; else if (t.inv) nInv++;
      if (t.g) nThin++;
      return true;
    }, () => false, true);
    // The second pass: the ghosts' room goes to the real trees the first turned away: the surveyed parks' own first, so
    // they keep their masses where their fill is gone, then the rest, each in the first pass's order (nearest the campus,
    // the map's own first). Each view may draw no more triangles than the full fill drew in it, but its levels
    // lend to each other (in this pass only: everything else is planted by then, so the near trees cannot crowd out the
    // far ones), and no more vertices than the full fill's
    if (nGhost) {
      const NV = views.length, VT = new Float64Array(NV), VU = new Float64Array(NV), UVmax = UV;
      for (let j = 0; j < NC; j++) { VT[j >> 2] += U[j]; U[j] -= G[j]; VU[j >> 2] += U[j]; }
      UV -= GV;
      for (const t of [...retry.filter((t) => t.sv), ...retry.filter((t) => !t.sv)]) {
        if (trees.length >= maxTrees * 2) break;
        const vv = t[5] * lobeV + TV0;
        if (UV + vv > UVmax) continue;
        const n = costOf(t);
        let ok = true;
        for (let i = 0; i < n && ok; i += 2) if (VU[cs[i] >> 2] + cs[i + 1] > VT[cs[i] >> 2] + 1e-6) ok = false;
        if (!ok) continue;
        for (let i = 0; i < n; i += 2) { U[cs[i]] += cs[i + 1]; VU[cs[i] >> 2] += cs[i + 1]; }
        UV += vv; trees.push(t); lobesN += t[5]; n2++; t.in = true;
        if (t.inv) nInv++;
        if (t.g) nThin++;
      }
    }
    // The third pass (2026-12-31): the far blob is 8 triangles, not 20, and 6 vertices, not 12. What that saves in each
    // view, against the trees the first two passes chose costed as before, goes to the real trees still turned away,
    // in the same order (the surveyed parks' first, then nearest the campus, the map's own first); its levels together,
    // so the far trees Queen Mary's blob level turned away come in. No view draws more triangles than it did, and the
    // trees no more vertices
    let n3 = 0;
    if (retry.length) {
      const NV = views.length, VM = new Float64Array(NV), VN = new Float64Array(NV);
      let UVm = 0, UVn = 0;
      for (const t of trees) {
        let n = costOf(t);
        for (let i = 0; i < n; i += 2) VM[cs[i] >> 2] += cs[i + 1];
        n = costOf(t, false, bt);
        for (let i = 0; i < n; i += 2) VN[cs[i] >> 2] += cs[i + 1];
        UVm += t[5] * lobeV + TV0; UVn += t[5] * lobeV + treeV;
      }
      for (const t of [...retry.filter((t) => t.sv), ...retry.filter((t) => !t.sv)]) {
        if (t.in) continue;
        if (trees.length >= maxTrees * 2) break;
        const vv = t[5] * lobeV + treeV;
        if (UVn + vv > UVm) continue;
        const n = costOf(t, false, bt);
        if (!n) continue;
        let ok = true;
        for (let i = 0; i < n && ok; i += 2) if (VN[cs[i] >> 2] + cs[i + 1] > VM[cs[i] >> 2] + 1e-6) ok = false;
        if (!ok) continue;
        for (let i = 0; i < n; i += 2) VN[cs[i] >> 2] += cs[i + 1];
        UVn += vv; trees.push(t); lobesN += t[5]; n3++; t.in = true;
        if (t.inv) nInv++;
        if (t.g) nThin++;
      }
    }
    costN = `views ${views.length}, vertices ${UV} of ${BV}; real ${trees.length - nFill} (inventory ${nInv}; second pass ${n2}, third ${n3}), fill ${nFill}; real in three lobes ${nThin} (crowded ${crowd.size}); surveyed parks ${surveyed.size} (their trees drawn ${trees.filter((t) => t.sv).length}), fill left out ${nGhost}; turned away ${rej.join('/')}`;
  }
  yield 'city:tree-meshes';
  // each form's leaves (instance colours under the foliage shader's mottling) and bark
  const LEAF = [null, ['#5d7438', '#667c3c', '#55692f', '#71823f', '#5f7034'], ['#4f6b35', '#46602f', '#55703a', '#3f5a2c', '#4b6532'],
    ['#6e8442', '#7a8a48', '#8a7f3c', '#5a3a36', '#6a8a4a'], ['#7a8c48', '#6b7f43', '#86904a', '#748a46'], ['#2f4a2e', '#34502f', '#2b4430', '#3a5236']];
  const BARK = [null, '#8e8872', '#5a5047', '#5e5249', '#a19d92', '#4e3e34'];
  const canopy = [], trunk = [], blob = [];
  const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3(), eul = new THREE.Euler();
  const lobeAt = (x, y, z, sx, sy, sz, c) => {
    m4.compose(pos.set(x, y, z), quat.setFromEuler(eul.set(r() * 3, r() * 3, r() * 3)), scl.set(sx, sy, sz));
    canopy.push([m4.clone(), c]);
  };
  trees.forEach((tr) => {
    const [x, z, h, cr, f, nl] = tr, gs = tr.g || 1;
    const pal = LEAF[f], base = new THREE.Color(pal[Math.floor(r() * pal.length)]).multiplyScalar(0.85 + r() * 0.3);
    const tint = () => base.clone().multiplyScalar(0.88 + r() * 0.24);
    let bot, by, bs;
    if (f === 1) {
      // plane: a high, broad, open crown of separate clumps round a top one, on a long clear stem
      const a0 = r() * Math.PI * 2;
      for (let i = 0; i < nl; i++) {
        if (i === 0) { const s = cr * (0.4 + r() * 0.1) * gs; lobeAt(x + (r() - 0.5) * cr * 0.3, h - s * 0.85, z + (r() - 0.5) * cr * 0.3, s, s * 0.85, s, tint()); continue; }
        const a = a0 + ((i - 1) / (nl - 1)) * Math.PI * 2 + (r() - 0.5) * 0.7, rad = cr * (0.5 + r() * 0.3), s = cr * (0.3 + r() * 0.12) * gs;
        lobeAt(x + Math.cos(a) * rad, h - cr * (0.55 + r() * 0.45), z + Math.sin(a) * rad, s, s * 0.8, s, tint());
      }
      bot = h - cr * 1.25; by = h - cr * 0.65; bs = [cr * 1.02, cr * 0.72, cr * 1.02];
    } else if (f === 4 || f === 5) {
      // slender (an upright oval) and conifer (a cone): lobes stacked up the stem, the conifer's narrowing to the top
      const ch = h * (f === 5 ? 0.78 : 0.62), y0 = h - ch;
      for (let i = 0; i < nl; i++) {
        const t = (i + 0.5) / nl, w = f === 5 ? cr * (1.05 - 0.75 * t) : cr * (0.72 + 0.45 * Math.sin(Math.PI * t));
        lobeAt(x + (r() - 0.5) * cr * 0.25, y0 + ch * t, z + (r() - 0.5) * cr * 0.25, w, (ch / nl) * 0.78, w, tint());
      }
      bot = y0; by = y0 + ch * 0.48; bs = [cr * (f === 5 ? 0.8 : 0.95), ch * 0.5, cr * (f === 5 ? 0.8 : 0.95)];
    } else {
      // large broadleaf and small ornamental: a full rounded crown of overlapping lobes
      for (let i = 0; i < nl; i++) {
        const a = r() * Math.PI * 2, rad = Math.sqrt(r()) * cr * (f === 3 ? 0.5 : 0.6), s = cr * (f === 3 ? 0.5 + r() * 0.15 : 0.44 + r() * 0.18) * Math.min(gs, 1.2);
        lobeAt(x + Math.cos(a) * rad, h - cr * 0.6 + (r() - 0.35) * cr * 0.7, z + Math.sin(a) * rad, s, s, s, tint());
      }
      bot = h - cr * 0.85; by = h - cr * 0.55; bs = [cr * 0.98, cr * 0.85, cr * 0.98];
    }
    // far off (a few pixels across) the whole canopy as one blob, as wide as its lobes spread
    m4.compose(pos.set(x, by, z), q0, scl.set(bs[0], bs[1], bs[2]));
    blob.push([m4.clone(), base]);
    m4.compose(pos.set(x, 0, z), q0, scl.set(f === 1 ? 0.6 : f === 4 ? 0.32 : 0.45, Math.max(1, bot + cr * 0.15), f === 1 ? 0.6 : f === 4 ? 0.32 : 0.45));
    trunk.push([m4.clone(), new THREE.Color(BARK[f]).multiplyScalar(0.9 + r() * 0.2)]);
  });
  group.userData.trees = { n: trees.length, lobes: lobesN + ', ' + (typeof costN === 'number' ? 'cost ' + Math.round(costN) : costN), forms: [1, 2, 3, 4, 5].map((k) => trees.filter((t) => t[4] === k).length).join('/') };
  // trunks: three-sided and open at both ends (under the canopy and on the ground): 6 triangles, not 10
  const bx2 = new THREE.BufferGeometry();
  {
    const v = [], ix = [];
    for (let k = 0; k < 3; k++) { const a = (k / 3) * Math.PI * 2; v.push(Math.cos(a) * 0.58, 0, Math.sin(a) * 0.58, Math.cos(a) * 0.58, 1, Math.sin(a) * 0.58); }
    for (let k = 0; k < 3; k++) { const p = k * 2, q = ((k + 1) % 3) * 2; ix.push(p, q + 1, q, p, p + 1, q + 1); }
    bx2.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    bx2.setIndex(ix);
    bx2.computeVertexNormals();
  }
  // canopies: 80-triangle lobes near the camera (40 on mobile), 20-triangle ones from 300 m (a lobe about 20 pixels
  // across there, and many overlapping in a crown under the foliage's mottling), all on the same vertices; half of them,
  // larger, from 850 m (about 6 pixels); and one blob a tree from BLOB_AT, 1300 m (where a tree is about 8 pixels across).
  // Distances are from each 400 m tile's centre
  inst(mobile ? lobe.mid : lobe.near, leafMaterial('city-leaf'), canopy, true, lobe.far, NEAR_AT, null,
    [{ geo: lobe.far, at: 850, keep: 2, grow: 1.2 }, { geo: blobGeo, at: BLOB_AT, list: blob }]);
  // trunks: half a metre wide and under the canopy (about a pixel from 700 m), so not drawn beyond 700 m of their tile
  inst(bx2, plainMaterial({ roughness: 0.9 }, 'city-trunk'), trunk, false, 'none', 700);

  yield 'city:street';
  // ---------------------------------------------------------------- the street: lamp columns, the traffic, bus stops
  // (street.js: its own random stream, so nothing else moves). Each family by 200 m cell, none beyond its distance
  try {
    const st = streetScene({ roads, lamps: lampPts, keep, mobile, seed: site.length * 131 + 7,
      stops: (data.bs || []).reduce((o, v, i, a) => (i % 3 === 0 ? [...o, [a[i] / 10, a[i + 1] / 10, a[i + 2]]] : o), []),
      signals: (data.tl || []).reduce((o, v, i, a) => (i % 2 === 0 ? [...o, [a[i] / 10, a[i + 1] / 10]] : o), []) });
    st.fams.forEach((f) => inst(f.geo, f.mat, f.list, f.cast, 'none', f.far, null, null, CELL));
    group.userData.street = st.log;
  } catch (e) { console.error(e); }

  yield 'city:skyline';
  // ---------------------------------------------------------------- the real skyline beyond the map
  const sky = data.sky || [];
  if (sky.length) {
    const sb = new Buf();
    sky.forEach(([h, minh, colH, f]) => {
      const ring = dec(f);
      const seed = ((Math.abs(f[0] * 13 + f[1] * 7) % 997) / 997);
      const st = h > 60 || seed < 0.5 ? 3 : 5;
      const col = hexCol(colH, STYLES[st].tint[Math.floor(seed * 4)]);
      walls(sb, ring, minh, h, col, st, seed);
      try { flatRoof(sb, ring, [], h, col.clone().multiplyScalar(0.6), 0); } catch { /* skip */ }
    });
    // the skyline is always kilometres off: the far facade program
    const m = new THREE.Mesh(sb.geo(true), wallFar);
    group.add(m);
  }
  const top = sky.filter((s) => s[0] > 100).map(([h, , , f]) => { const ring = dec(f); let x = 0, z = 0; ring.forEach((p) => { x += p[0]; z += p[1]; }); return [x / ring.length, h, z / ring.length]; });

  group.userData.docks = docks.length;
  group.userData.dockLog = dockLog.join('; ');
  return { group, mapTex, emTex, trafficU, landmarks: data.landmarks || {}, tallTops: top, river: (data.river || []).map(dec), riverTex, inRiver, canalNear, farGeo };
}
