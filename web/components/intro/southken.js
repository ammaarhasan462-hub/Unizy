// South Kensington for the Imperial intro (metres; +x = north, +z = east, the Queen's Tower at the origin).
// Positions follow the real map around Imperial's South Kensington campus: Kensington Gardens and Hyde Park with
// the Serpentine and the Long Water to the north, the Albert Memorial and the Royal Albert Hall on Kensington Gore,
// Prince Consort Road, Exhibition Road and Queen's Gate, the Natural History Museum, the Science Museum and the
// V&A on Cromwell Road, white stucco terraces and red-brick mansion blocks, and on the horizon the Thames, Battersea
// Power Station, the London Eye, the BT Tower, the Shard and the City. The campus block itself is left clear for
// imperial.js.
import * as THREE from 'three';
import { MAP_HALF } from './shaders';
import { baseBox, canvasTex, facadeMaterial, groundBox, leafMaterial, mergeInterior, mergeStatic, plainMaterial, rng, roofGeometry, treeGeometry, runGen, avGeometry } from './materials';
import { buildCityGen } from './city';

const H = MAP_HALF;
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// the Thames: runs east-west through Chelsea ~1.6 km south, turns north past Vauxhall to Westminster, then east
export const riverX = (z) => -1650 + 2100 * sstep(2500, 5000, z) + Math.max(0, z - 5000) * 0.15 + Math.sin(z * 0.0011) * 60;
export const RIVER_GLSL = 'float riverX(float z){ return -1650.0 + 2100.0*smoothstep(2500.0, 5000.0, z) + max(0.0, z - 5000.0)*0.15 + sin(z*0.0011)*60.0; }';

// roads: lines of constant x run east-west, lines of constant z run north-south
const KENS_GORE = 395; // Kensington Gore / Kensington Road, the park's southern edge
const PARK_X = 409;
const MAJ_X = [[KENS_GORE, 26], [215, 14], [-30, 12], [-300, 30], [-640, 18], [-990, 20], [-1340, 18]];
const MAJ_Z = [[208, 22], [-194, 26], [-560, 14], [-900, 18], [470, 16], [900, 18], [1300, 20]];
export const ROADS = { kensGore: KENS_GORE, princeConsort: 215, imperialRd: -30, cromwell: -300, exhibition: 208, queensGate: -194 };

// the campus (Imperial College Road to Prince Consort Road, Queen's Gate to Exhibition Road)
export const CAMPUS = [-24, 208, -181, 197];
const inRect = (x, z, r, m = 0) => x > r[0] - m && x < r[1] + m && z > r[2] - m && z < r[3] + m;
const inPark = (x, z) => x > PARK_X - 2;

// the Serpentine (with the Long Water) and the Round Pond, as polylines with widths
const SERPENTINE = [[1368, 83, 24], [1250, 110, 30], [1100, 150, 38], [960, 190, 44], [801, 236, 40], [760, 330, 70], [700, 520, 90], [650, 740, 100], [610, 960, 90], [585, 1150, 70], [578, 1240, 40]];
const ROUND_POND = [790, -450, 75, 62];

function streets(r) {
  const fill = (maj, lo, hi, smin, smax, keepOut) => {
    const lines = maj.map(([c, w]) => ({ c, w, major: true })).sort((a, b) => a.c - b.c);
    const all = [...lines];
    const edges = [{ c: lo }, ...lines, { c: hi }];
    for (let i = 0; i < edges.length - 1; i++) {
      const a = edges[i].c, b = edges[i + 1].c;
      if (keepOut && a >= keepOut[0] - 1 && b <= keepOut[1] + 1) continue;
      if (a >= KENS_GORE - 1 && maj === MAJ_X) continue; // no streets in the park
      let c = a + smin + r() * (smax - smin);
      while (c < b - smin * 0.7) {
        all.push({ c, w: 10 + r() * 4, major: false });
        c += smin + r() * (smax - smin);
      }
    }
    return all.sort((x, y) => x.c - y.c);
  };
  const xl = fill(MAJ_X, -H, H, 80, 130, [-300, KENS_GORE]);
  const zl = fill(MAJ_Z, -H, H, 95, 150, [-194, 470]);
  return { xl, zl };
}

// hand-built landmarks kept over the real map, moved onto their mapped footprints, with the real footprints they replace
const LANDMARK_FIX = { kp: [-90, -8] };
const LANDMARK_RECTS = [[245, 347, -82, 11], [-284, -140, -81, 202], [-284, -53, 216, 460], [689, 811, -830, -717], [438, 474, -73, -37]];

// the museums' mapped outlines (OpenStreetMap, 2026, simplified to 0.8 m: x, z pairs): the Natural History Museum
// with the Earth Galleries, and the V&A round the John Madejski Garden
const NHM_OUTLINE = [-160.5, -81, -278.5, -68.5, -277, -51.5, -274, -51.5, -265.5, 18.5, -273, 19.5, -269, 51, -261, 50, -252.5, 120.5, -255, 121, -253, 137.5, -231, 135.5, -224, 187, -225.5, 187, -228, 184.5, -234, 185.5, -237, 188.5, -236, 195, -233, 197, -227, 196, -225, 193, -223.5, 193, -222.5, 202, -156, 194.5, -164.5, 124.5, -163, 124.5, -166.5, 100.5, -172.5, 101, -174.5, 76.5, -144.5, 72.5, -154.5, -11.5, -149, -12.5, -150, -21, -156, -20.5, -160.5, -59, -158, -59.5];
const VA_OUTLINE = [-96, 215.5, -136, 222, -136.5, 220.5, -145, 222, -146.5, 222.5, -143, 252, -149.5, 253, -143.5, 263.5, -172.5, 269, -183, 227.5, -268.5, 237, -261.5, 282, -258, 295.5, -254.5, 295, -253, 296.5, -252, 296, -245.5, 322.5, -246.5, 322.5, -235.5, 363.5, -226.5, 390.5, -229.5, 392, -224, 405, -223, 405, -206, 447, -194.5, 442.5, -193.5, 440.5, -195, 436.5, -188.5, 433.5, -182.5, 447, -174, 443, -177, 436, -57, 381, -58.5, 377.5, -52.5, 375, -57, 366, -54, 364.5, -56.5, 358.5, -52.5, 357, -57, 330.5, -82, 251, -106.5, 256, -108, 244, -86, 241, -89, 217, -95.5, 218];
const VA_GARDEN = [-125.5, 275.5, -121.5, 289.5, -123.5, 290.5, -120, 306.5, -115, 323.5, -111.5, 322.5, -107.5, 335, -148, 352, -156.5, 324, -155, 323.5, -158, 313, -159.5, 313.5, -168, 285];
const inRing = (x, z, f) => { let ins = false; for (let i = 0, j = f.length - 2; i < f.length; j = i, i += 2) { if ((f[i + 1] > z) !== (f[j + 1] > z) && x < ((f[j] - f[i]) * (z - f[i + 1])) / (f[j + 1] - f[i + 1]) + f[i]) ins = !ins; } return ins; };
// the Aston Webb Screen across the Sackler Courtyard, mapped as a building: drawn by hand instead
const VA_SCREEN = [-185, -144, 221, 231];
// the Henry Cole Wing (the old Science Schools, 1871) at the V&A's north-west corner on Exhibition Road, taller than the
// galleries; and the V&A's outline without it (so the two walls never share a plane)
const VA_HCW = [-108, 244, -86, 241, -89, 217, -95.5, 218, -96, 215.5, -116, 218.75];
const VA_MAIN = [-136, 222, -136.5, 220.5, -145, 222, -146.5, 222.5, -143, 252, -149.5, 253, -143.5, 263.5, -172.5, 269, -183, 227.5, -268.5, 237, -261.5, 282, -258, 295.5, -254.5, 295, -253, 296.5, -252, 296, -245.5, 322.5, -246.5, 322.5, -235.5, 363.5, -226.5, 390.5, -229.5, 392, -224, 405, -223, 405, -206, 447, -194.5, 442.5, -193.5, 440.5, -195, 436.5, -188.5, 433.5, -182.5, 447, -174, 443, -177, 436, -57, 381, -58.5, 377.5, -52.5, 375, -57, 366, -54, 364.5, -56.5, 358.5, -52.5, 357, -57, 330.5, -82, 251, -106.5, 256, -108, 244, -116, 218.75];
// the Science Museum (OpenStreetMap, 2026, simplified to 0.8 m), drawn by hand at the heights of its parts, where the map's
// one building stood at its LiDAR median (15.5 m): the Wellcome Wing at the west end (2000, its blue glass wall), the
// Centre Block's top-lit galleries, and the East Block behind its front on Exhibition Road (the front box is cut out)
const SM_OUTLINE = [-156, -94, -113, -99.5, -105, -38, -120, -36, -119, -29, -116, -28, -115, -25, -118, -20.5, -109, 53, -105, 55.5, -105.5, 58.5, -108, 61, -111, 61.5, -109.5, 74, -112, 74.5, -107, 119, -98.5, 118, -98, 125, -73.5, 122, -67.5, 171, -59, 170, -57.5, 183.5, -124.5, 191.5, -130, 149, -131.5, 149, -135, 120.5, -133, 120.5, -137.5, 84.5, -134, 84.5, -136.5, 63.5, -139, 64, -140.5, 62.5, -140.5, 57, -146, 58, -146.5, 53, -141, 52.5, -150.5, -22.5, -150, -24, -148, -25, -149, -32.5, -150.5, -32, -154, -59, -151.5, -59];
const SM_WW = [-105, -38, -113, -99.5, -156, -94, -151.5, -59, -154, -59, -151, -37, -112.5, -37];
const SM_CE = [-98.5, 118, -107, 119, -112, 74.5, -109.5, 74, -111, 61.5, -108, 61, -105.5, 58.5, -105, 55.5, -109, 53, -118, -20.5, -115, -25, -116, -28, -119, -29, -120, -36, -112.5, -37, -151, -37, -150.5, -32, -149, -32.5, -148, -25, -150, -24, -150.5, -22.5, -141, 52.5, -146.5, 53, -146, 58, -140.5, 57, -140.5, 62.5, -139, 64, -136.5, 63.5, -134, 84.5, -137.5, 84.5, -133, 120, -98.5, 120];
const SM_EA = [-135, 120.5, -131.5, 149, -130, 149, -127.5, 170, -68.5, 163, -73.5, 122, -98, 125, -98.5, 120, -133, 120, -133, 120.5];

// buildSouthKen builds it all at once; buildSouthKenGen yields between slices (see buildCityGen)
export function buildSouthKen(renderer, opts) { return runGen(buildSouthKenGen(renderer, opts)); }
export function* buildSouthKenGen(renderer, { mobile, city: cityData, views = null }) {
  const r = rng(4321);
  const group = new THREE.Group();
  let real = null;
  if (cityData) {
    const keep = (x, z) => !inRect(x, z, CAMPUS, 4) && !LANDMARK_RECTS.some((q) => inRect(x, z, q, 4));
    // the map's buildings under a hand-built landmark (the V&A's by its outline, so the mews beside it stay)
    const skip = (x, z) => LANDMARK_RECTS.some((q, i) => i !== 2 && inRect(x, z, q, 0)) || inRing(x, z, VA_OUTLINE) || inRect(x, z, VA_SCREEN, 0) || inRing(x, z, SM_OUTLINE);
    // Imperial's own ground: the campus paving, Queen's Lawn, Dangoor Plaza, the courtyard north of the Sherfield Building
    const paint = (ctx, toPx) => {
      const box = (x0, z0, x1, z1) => { const [a, b] = toPx(x0, z0); const [c, d] = toPx(x1, z1); ctx.fillRect(a, b, c - a, d - b); };
      ctx.fillStyle = '#a49d8d'; box(-24, -181, 208, 197);
      ctx.fillStyle = '#5f7d3d'; box(-22, -72, 30, -10);
      ctx.fillStyle = '#c3bba8'; box(-22, -10, 30, 160); box(95, -60, 175, 50);
      ctx.fillStyle = '#5f7d3d'; box(108, -48, 132, -20); box(140, 10, 165, 40);
      ctx.fillStyle = '#b9b2a2'; box(430, -82, 482, -28);
      // the V&A's Sackler Courtyard: pale porcelain tiles, open to Exhibition Road through the Aston Webb Screen
      const yard = [[-183, 227.5], [-146.5, 222.5], [-143, 252], [-149.5, 253], [-143.5, 263.5], [-172.5, 269]];
      ctx.save(); ctx.beginPath(); yard.forEach(([x, z], i) => { const [a, b] = toPx(x, z); if (i) ctx.lineTo(a, b); else ctx.moveTo(a, b); }); ctx.closePath();
      ctx.fillStyle = '#d6d1c6'; ctx.fill(); ctx.clip();
      ctx.strokeStyle = 'rgba(150,144,132,.55)'; ctx.lineWidth = 1;
      for (let x = -185; x < -140; x += 2.5) { ctx.beginPath(); ctx.moveTo(...toPx(x, 220)); ctx.lineTo(...toPx(x, 272)); ctx.stroke(); }
      for (let z = 220; z < 272; z += 2.5) { ctx.beginPath(); ctx.moveTo(...toPx(-185, z)); ctx.lineTo(...toPx(-140, z)); ctx.stroke(); }
      ctx.restore();
    };
    try { real = yield* buildCityGen(cityData, { mobile, H, site: 'imperial', keep, skip, paint, views }); group.add(real.group); } catch (e) { console.error(e); real = null; }
  }
  yield 'world:landmarks';
  const shiftSince = (mark, [dx, dz]) => { if (!real) return; for (let i = mark; i < group.children.length; i++) { group.children[i].position.x += dx; group.children[i].position.z += dz; } };
  const { xl, zl } = streets(r);
  const blocks = [];
  for (let i = 0; i < xl.length - 1; i++) {
    for (let j = 0; j < zl.length - 1; j++) {
      const b = { x0: xl[i].c + xl[i].w / 2, x1: xl[i + 1].c - xl[i + 1].w / 2, z0: zl[j].c + zl[j].w / 2, z1: zl[j + 1].c - zl[j + 1].w / 2 };
      b.cx = (b.x0 + b.x1) / 2; b.cz = (b.z0 + b.z1) / 2;
      if (b.x1 - b.x0 < 20 || b.z1 - b.z0 < 20) continue;
      if (b.x0 > KENS_GORE) b.park = 'Hyde Park';
      blocks.push(b);
    }
  }
  // the top row of blocks (beyond the last x line) is all park
  blocks.push({ x0: KENS_GORE + 13, x1: H, z0: -H, z1: H, cx: (KENS_GORE + H) / 2, cz: 0, park: 'Hyde Park', big: true });
  const find = (x, z) => blocks.find((b) => !b.big && x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1);
  const tag = (x, z, k) => { const b = find(x, z); if (b) b.landmark = k; return b; };
  tag(0, 0, 'campus');
  tag(300, -35, 'rah');
  tag(300, 300, 'rgs');
  tag(-160, -60, 'museums');
  tag(-160, 330, 'va');

  yield;
  // ---------------------------------------------------------------- ground map
  const S = mobile ? 2048 : 4096;
  const k = S / (2 * H);
  const toPx = (x, z) => [(x + H) * k, (z + H) * k];
  const mapTex = real ? real.mapTex : canvasTex(S, S, (ctx) => {
    ctx.fillStyle = '#857e72';
    ctx.fillRect(0, 0, S, S);
    blocks.forEach((b) => {
      if (b.park) return;
      const [px, pz] = toPx(b.x0, b.z0);
      const w = (b.x1 - b.x0) * k, d = (b.z1 - b.z0) * k;
      ctx.fillStyle = '#b0aa9e';
      ctx.fillRect(px - 3 * k, pz - 3 * k, w + 6 * k, d + 6 * k);
      ctx.fillStyle = '#787a5c';
      ctx.fillRect(px, pz, w, d);
    });
    const road = (x0, z0, x1, z1) => { const [a, b] = toPx(x0, z0); const [c, d] = toPx(x1, z1); ctx.fillRect(a, b, c - a, d - b); };
    ctx.fillStyle = '#4c4e51';
    xl.forEach((l) => road(l.c - l.w / 2, -H, l.c + l.w / 2, H));
    zl.forEach((l) => road(-H, l.c - l.w / 2, Math.min(H, KENS_GORE), l.c + l.w / 2));
    ctx.fillStyle = 'rgba(235,232,220,.85)';
    xl.filter((l) => l.major).forEach((l) => { for (let z = -H; z < H; z += 9) road(l.c - 0.15, z, l.c + 0.15, z + 4.5); });
    zl.filter((l) => l.major).forEach((l) => { for (let x = -H; x < KENS_GORE; x += 9) road(x, l.c - 0.15, x + 4.5, l.c + 0.15); });
    // Exhibition Road's shared surface: a pale granite chequer between the museums and Imperial
    for (let x = -300; x < KENS_GORE; x += 3) for (let z = 197; z < 219; z += 3) { ctx.fillStyle = ((x + z) / 3) % 2 ? '#9d978b' : '#b5ae9f'; road(x, z, x + 3, z + 3); }
    // the park: grass, the Serpentine, the Round Pond, the paths
    const [p0x, p0z] = toPx(PARK_X, -H);
    ctx.fillStyle = '#6c8c46';
    ctx.fillRect(p0x, p0z, S - p0x, S);
    for (let i = 0; i < 16000; i++) { ctx.fillStyle = `rgba(${55 + r() * 50},${85 + r() * 50},${30 + r() * 25},.35)`; const [a, b] = toPx(PARK_X + r() * (H - PARK_X), -H + r() * 2 * H); ctx.fillRect(a, b, 6 * k, 6 * k); }
    ctx.strokeStyle = '#c4b89c';
    ctx.lineCap = 'round';
    const path = (pts, w) => { ctx.lineWidth = w * k; ctx.beginPath(); pts.forEach(([x, z], i) => { const [a, b] = toPx(x, z); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); }); ctx.stroke(); };
    path([[420, -55], [1500, -60]], 9); // Lancaster Walk, north from the Albert Memorial
    path([[420, -600], [1500, -610]], 14); // the Broad Walk
    path([[470, 280], [470, 1500]], 12); // Rotten Row
    path([[480, -55], [790, -450]], 7); path([[480, -55], [801, 236]], 7); path([[1100, -380], [801, 236]], 6);
    path([[440, -900], [440, 200]], 8); // the Flower Walk
    ctx.fillStyle = '#2e4a52';
    ctx.strokeStyle = '#2e4a52';
    for (let i = 0; i < SERPENTINE.length - 1; i++) path([SERPENTINE[i], SERPENTINE[i + 1]], (SERPENTINE[i][2] + SERPENTINE[i + 1][2]) / 2);
    { const [a, b] = toPx(ROUND_POND[0], ROUND_POND[1]); ctx.beginPath(); ctx.ellipse(a, b, ROUND_POND[2] * k, ROUND_POND[3] * k, 0, 0, Math.PI * 2); ctx.fill(); }
    // Albert Memorial steps, Royal Albert Hall forecourt
    ctx.fillStyle = '#b9b2a2'; road(430, -82, 482, -28);
    ctx.fillStyle = '#a7a08f'; road(222, -100, 382, 30);
    // Imperial: Queen's Lawn, Dangoor Plaza, the courtyard north of the Sherfield Building
    ctx.fillStyle = '#a49d8d'; road(-24, -181, 208, 197);
    ctx.fillStyle = '#5f7d3d'; road(-22, -72, 30, -10);
    ctx.fillStyle = '#c3bba8'; road(-22, -10, 30, 160); road(95, -60, 175, 50);
    ctx.fillStyle = '#5f7d3d'; road(108, -48, 132, -20); road(140, 10, 165, 40);
    for (let i = 0; i < (mobile ? 20000 : 60000); i++) {
      const v = 90 + r() * 70;
      ctx.fillStyle = `rgba(${v},${v * 0.97},${v * 0.9},.06)`;
      ctx.fillRect(r() * S, r() * S, 2, 2);
    }
  });
  mapTex.anisotropy = 16;
  const ES = mobile ? 1024 : 2048;
  const ek = ES / (2 * H);
  const emTex = real ? real.emTex : canvasTex(ES, ES, (ctx) => {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, ES, ES);
    const lamp = (x, z, rad, a, col) => {
      const px = (x + H) * ek, pz = (z + H) * ek, rr = Math.max(1.5, rad * ek);
      const g = ctx.createRadialGradient(px, pz, 0, px, pz, rr);
      g.addColorStop(0, `rgba(${col},${a})`); g.addColorStop(0.25, `rgba(${col},${a * 0.35})`); g.addColorStop(1, `rgba(${col},0)`);
      ctx.fillStyle = g; ctx.fillRect(px - rr, pz - rr, rr * 2, rr * 2);
    };
    const warm = '255,214,168', led = '235,240,255';
    xl.forEach((l) => { const step = l.major ? 22 : 30; for (let z = -H; z < H; z += step) { lamp(l.c - l.w / 2 - 1.5, z, l.major ? 9 : 8, l.major ? 0.62 : 0.6, l.major ? led : warm); if (!inPark(l.c + l.w / 2 + 1.5, z)) lamp(l.c + l.w / 2 + 1.5, z + step / 2, l.major ? 9 : 8, l.major ? 0.62 : 0.6, l.major ? led : warm); } });
    zl.forEach((l) => { const step = l.major ? 22 : 30; for (let x = -H; x < KENS_GORE; x += step) { lamp(x, l.c - l.w / 2 - 1.5, l.major ? 11 : 8, l.major ? 0.85 : 0.6, l.major ? led : warm); lamp(x + step / 2, l.c + l.w / 2 + 1.5, l.major ? 11 : 8, l.major ? 0.85 : 0.6, l.major ? led : warm); } });
    // park paths, the Albert Memorial, Imperial's walkways
    for (let x = 430; x < H; x += 26) lamp(x, -55, 6, 0.5, warm);
    for (let x = 430; x < H; x += 26) lamp(x, -605, 6, 0.45, warm);
    for (let t = 0; t <= 1; t += 0.05) { lamp(480 + (790 - 480) * t, -55 + (-450 + 55) * t, 5, 0.4, warm); lamp(480 + (801 - 480) * t, -55 + (236 + 55) * t, 5, 0.4, warm); }
    for (let z = -900; z < 200; z += 28) lamp(440, z, 5, 0.4, warm);
    for (let z = 280; z < H; z += 30) lamp(470, z, 6, 0.45, warm);
    lamp(456, -55, 46, 0.32, warm);
    for (let z = -60; z < 160; z += 12) { lamp(-18, z, 6, 0.75, warm); lamp(26, z, 6, 0.75, warm); }
    for (let x = 100; x < 175; x += 12) lamp(x, -6, 6, 0.75, warm);
    lamp(0, 0, 36, 0.35, warm);
  });
  emTex.colorSpace = THREE.SRGBColorSpace;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(2 * H, 2 * H), plainMaterial({ map: mapTex, roughness: 0.95, emissiveMap: emTex, emissive: '#ffffff', emissiveIntensity: 1.1 }, 'sk-ground'));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  if (!real) group.add(ground);
  const farTex = canvasTex(1024, 1024, (ctx, W) => {
    const rr = rng(78);
    ctx.fillStyle = '#5d5953'; ctx.fillRect(0, 0, W, W);
    for (let i = 0; i < 900; i++) {
      const v = 70 + rr() * 50;
      ctx.fillStyle = rr() < 0.15 ? `rgb(${50 + rr() * 20},${70 + rr() * 25},${35 + rr() * 15})` : `rgb(${v},${v * 0.95},${v * 0.88})`;
      ctx.fillRect(rr() * W, rr() * W, 20 + rr() * 60, 20 + rr() * 60);
    }
    ctx.fillStyle = '#3d3e40';
    for (let x = 0; x < W; x += 64 + rr() * 40) ctx.fillRect(x, 0, 4, W);
    for (let y = 0; y < W; y += 80 + rr() * 50) ctx.fillRect(0, y, W, 4);
  }, { repeat: [90, 90] });
  const far = new THREE.Mesh((real && real.farGeo) || new THREE.PlaneGeometry(60000, 60000), plainMaterial({ map: farTex, roughness: 0.95 }, 'sk-far'));
  far.rotation.x = -Math.PI / 2;
  far.position.y = -0.4;
  // drawn behind anything laid on it (the canals' strips beyond the map, city.js)
  far.material.polygonOffset = true; far.material.polygonOffsetFactor = 1; far.material.polygonOffsetUnits = 4;
  group.add(far);
  // the rest of Hyde Park beyond the detailed map (the park runs on north and east)
  const parkFar = new THREE.Mesh(new THREE.PlaneGeometry(1200, 4200), plainMaterial({ color: '#486630', roughness: 1 }, 'sk-parkfar'));
  parkFar.rotation.x = -Math.PI / 2;
  parkFar.position.set(H + 500, -0.2, 600);
  group.add(parkFar);

  // water: the Thames, the Serpentine and the Round Pond as real reflective surfaces
  const waterMat = plainMaterial({ color: '#25343b', roughness: 0.06, metalness: 0.05 }, 'sk-water');
  // the mapped Thames comes with the city (city.js, with its bridges); the hand-built city keeps a ribbon
  const riverTex = real && real.riverTex;
  if (!riverTex) {
    const pts = [];
    for (let z = -9000; z <= 14000; z += 120) pts.push([riverX(z), z]);
    const rv = [], ri = [];
    pts.forEach(([x, z], i) => { rv.push(x - 125, 0.25, z, x + 125, 0.25, z); if (i) { const a = (i - 1) * 2; ri.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } });
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(rv, 3));
    rg.setIndex(ri);
    rg.computeVertexNormals();
    const river = new THREE.Mesh(rg, waterMat);
    river.receiveShadow = true;
    group.add(river);
  }
  if (!real) {
    const v = [], idx = [];
    SERPENTINE.forEach(([x, z, w], i) => {
      const n = SERPENTINE[Math.min(i + 1, SERPENTINE.length - 1)], pv = SERPENTINE[Math.max(i - 1, 0)];
      const dx = n[0] - pv[0], dz = n[1] - pv[1], L = Math.hypot(dx, dz) || 1;
      const nx = -dz / L, nz = dx / L;
      v.push(x + nx * w / 2, 0.3, z + nz * w / 2, x - nx * w / 2, 0.3, z - nz * w / 2);
      if (i) { const a = (i - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    if (g.attributes.normal.getY(0) < 0) { idx.reverse(); g.setIndex(idx); g.computeVertexNormals(); }
    group.add(new THREE.Mesh(g, waterMat));
    const pond = new THREE.Mesh(new THREE.CircleGeometry(1, 48), waterMat);
    pond.rotation.x = -Math.PI / 2;
    pond.scale.set(ROUND_POND[2], ROUND_POND[3], 1);
    pond.position.set(ROUND_POND[0], 0.3, ROUND_POND[1]);
    group.add(pond);
  }

  // traffic on the main roads (the north-south roads stop at the park)
  const trafficU = real ? real.trafficU : { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() } };
  const TV = 'varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }';
  const TF = `uniform float uTime; uniform float uLen; uniform float uSeed; uniform vec3 uCam; varying vec2 vUv; varying vec3 vW;
    float th(float n){ return fract(sin(n) * 43758.5453); }
    void main(){
      float L = vUv.x * uLen, a = vUv.y;
      float l1 = exp(-pow((a - 0.3) / 0.07, 2.0)), l2 = exp(-pow((a - 0.7) / 0.07, 2.0));
      float s1 = L * 0.032 - uTime * 0.5 + uSeed, s2 = L * 0.032 + uTime * 0.46 + uSeed * 1.7;
      float d1 = exp(-pow((fract(s1) - 0.5) * 26.0, 2.0)) * step(0.5, th(floor(s1) + uSeed));
      float d2 = exp(-pow((fract(s2) - 0.5) * 26.0, 2.0)) * step(0.5, th(floor(s2) * 1.3 + uSeed));
      vec3 c = vec3(1.7, 1.55, 1.35) * d1 * l1 * 3.0 + vec3(1.9, 0.12, 0.06) * d2 * l2 * 2.4;
      c *= smoothstep(7000.0, 1200.0, length(vW - uCam));
      gl_FragColor = vec4(c, 1.0);
    }`;
  const road3 = (len, w, x, z, alongZ, seed) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(len, w), new THREE.ShaderMaterial({ vertexShader: TV, fragmentShader: TF, uniforms: { ...trafficU, uLen: { value: len }, uSeed: { value: seed } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.rotation.x = -Math.PI / 2;
    if (alongZ) m.rotation.z = Math.PI / 2;
    m.position.set(x, 0.35, z);
    m.frustumCulled = false;
    group.add(m);
  };
  // Exhibition Road is a quiet shared space: no traffic streaks there
  if (!real) xl.filter((l) => l.major).forEach((l, i) => road3(2 * H, l.w * 0.8, l.c, 0, true, i * 3.1));
  if (!real) zl.filter((l) => l.major && l.c !== 208).forEach((l, i) => road3(KENS_GORE + H, l.w * 0.8, (KENS_GORE - H) / 2, l.c, false, i * 5.7 + 1));

  yield;
  // ---------------------------------------------------------------- terraces: white stucco, red-brick mansion blocks
  const terraceMat = facadeMaterial({ floor: 3.3, bay: 2.7, winW: 0.4, winH: 0.58, lit: 0.24, frame: '#efebe2' });
  const stuccoMat = facadeMaterial({ floor: 3.6, bay: 2.9, winW: 0.4, winH: 0.6, lit: 0.26, frame: '#f6f4ee' });
  const mansionMat = facadeMaterial({ floor: 3.4, bay: 2.4, winW: 0.42, winH: 0.6, lit: 0.26, frame: '#efe6da', roof: '#4d4f55' });
  const modernMat = facadeMaterial({ floor: 3.8, bay: 1.7, winW: 0.86, winH: 0.66, sash: 0, lit: 0.34, frame: '#4b5056', roof: '#6b6d70', glassRough: 0.05 });
  const lists = { terrace: [], stucco: [], mansion: [], modern: [] };
  const roofs = [], chim = [];
  const BRICK = ['#a88f6c', '#b39b78', '#9c8463', '#bfa684', '#8f5a46', '#7d4b3b', '#a7745a'];
  const REDBRICK = ['#9b4a36', '#8c4231', '#a6533c', '#94503d'];
  const STUCCO = ['#eeeae2', '#e8e3d8', '#f2efe8', '#e2dccf'];
  const MOD = ['#8d9196', '#7a858e', '#a3a7a8', '#6e7882'];
  const SLATE = ['#4a4f57', '#555a61', '#3f444b', '#5b5d60'];
  const m4 = new THREE.Matrix4();
  const q0 = new THREE.Quaternion();
  const q90 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
  const R = mobile ? 1000 : H;
  const clear = (x, z, m = 4) => !inRect(x, z, CAMPUS, m) && !inPark(x, z);

  const row = (b, edge, style) => {
    const alongX = edge < 2;
    const len = alongX ? b.x1 - b.x0 : b.z1 - b.z0;
    const start = alongX ? b.x0 : b.z0;
    const depth = style === 'modern' ? 18 + r() * 8 : style === 'mansion' ? 15 + r() * 4 : 12 + r() * 4;
    let s = 0;
    while (s < len - 4) {
      const fw = style === 'modern' ? 22 + r() * 18 : style === 'mansion' ? 14 + r() * 10 : 6 + r() * 3;
      const w = Math.min(fw, len - s);
      const c = start + s + w / 2;
      let x, z;
      if (edge === 0) { x = c; z = b.z0 + depth / 2; }
      else if (edge === 1) { x = c; z = b.z1 - depth / 2; }
      else if (edge === 2) { z = c; x = b.x0 + depth / 2; }
      else { z = c; x = b.x1 - depth / 2; }
      s += w;
      if (Math.hypot(x, z) > R * 1.02 || !clear(x, z, depth / 2 + 3)) continue;
      const floors = style === 'modern' ? 5 + Math.floor(r() * 5) : style === 'mansion' ? 6 + Math.floor(r() * 2) : 5 + Math.floor(r() * 2);
      const h = floors * (style === 'modern' ? 3.8 : style === 'stucco' ? 3.6 : 3.4) + 1.2 + r() * 0.6;
      const sx = alongX ? w : depth, sz = alongX ? depth : w;
      m4.compose(new THREE.Vector3(x, 0, z), q0, new THREE.Vector3(sx - 0.15, h, sz - 0.15));
      const pal = style === 'modern' ? MOD : style === 'stucco' ? STUCCO : style === 'mansion' ? REDBRICK : BRICK;
      lists[style].push([m4.clone(), new THREE.Color(pal[Math.floor(r() * pal.length)])]);
      if (style !== 'modern') {
        const rh = 2.2 + r() * 1.4;
        m4.compose(new THREE.Vector3(x, h, z), alongX ? q0 : q90, new THREE.Vector3(w - 0.1, rh, depth * 0.98));
        roofs.push([m4.clone(), new THREE.Color(SLATE[Math.floor(r() * SLATE.length)])]);
        if (r() < 0.7) {
          const ox = alongX ? w / 2 - 0.4 : (r() - 0.5) * depth * 0.3;
          const oz = alongX ? (r() - 0.5) * depth * 0.3 : w / 2 - 0.4;
          m4.compose(new THREE.Vector3(x + ox, h, z + oz), q0, new THREE.Vector3(alongX ? 0.9 : 1.8, rh + 1.3, alongX ? 1.8 : 0.9));
          chim.push([m4.clone(), new THREE.Color(style === 'stucco' ? STUCCO[Math.floor(r() * 4)] : BRICK[Math.floor(r() * 4)])]);
        }
      }
    }
  };
  blocks.forEach((b) => {
    if (real || b.park || b.landmark === 'campus' || b.landmark === 'museums' || b.landmark === 'va') return;
    if (Math.hypot(b.cx, b.cz) > R + 150) return;
    // South Kensington is white stucco and red-brick mansion blocks; the odd modern block
    let style = r() < 0.12 ? 'modern' : r() < 0.55 ? 'stucco' : r() < 0.6 ? 'mansion' : 'terrace';
    // Prince's Gate and Hyde Park Gate face the park in stucco; around the Albert Hall it's red brick
    if (b.landmark === 'rah' || b.landmark === 'rgs') style = 'mansion';
    if (b.x1 > KENS_GORE - 20 && !b.landmark && Math.abs(b.cz) > 300) style = 'stucco';
    for (let e = 0; e < 4; e++) {
      if (b.landmark === 'rah' && e !== 3 && e !== 1) continue; // keep the Hall's surroundings open
      if (b.landmark === 'rah') { rowRah(b, e); continue; }
      row(b, e, style);
    }
  });
  function rowRah(b, e) {
    // Albert Hall Mansions east of the Hall, the Royal College of Music south-west, Albert Court west
    if (e === 1) {
      lists.mansion.push([new THREE.Matrix4().compose(new THREE.Vector3(330, 0, 150), q0, new THREE.Vector3(70, 30, 40)), new THREE.Color(REDBRICK[0])]);
      roofs.push([new THREE.Matrix4().compose(new THREE.Vector3(330, 30, 150), q0, new THREE.Vector3(70, 4, 40)), new THREE.Color(SLATE[0])]);
    }
  }

  const inst = (geo, mat, list, cast = true) => {
    if (!list.length) return null;
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach(([mm, c], i) => { im.setMatrixAt(i, mm); im.setColorAt(i, c); });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = cast;
    im.receiveShadow = true;
    im.frustumCulled = false;
    group.add(im);
    return im;
  };
  const bx = baseBox();
  const gbx = groundBox(); // for the instanced boxes on the ground and the roofs

  yield;
  // ---------------------------------------------------------------- landmarks
  const shadowed = (m) => { m.castShadow = true; m.receiveShadow = true; return m; };
  const box = (mat, x0, x1, y0, y1, z0, z1, geo = bx) => { const m = shadowed(new THREE.Mesh(geo, mat)); m.position.set((x0 + x1) / 2, y0, (z0 + z1) / 2); m.scale.set(x1 - x0, y1 - y0, z1 - z0); group.add(m); return m; };
  // the plain meshes added since child n0 merged into one mesh per material: each landmark's tens of parts become a
  // few draw calls. Anything else stays as it is, including facade boxes (their windows are laid out from the box's
  // own scale)
  const mergeSince = (n0) => {
    const g = new THREE.Group();
    const parts = group.children.slice(n0).filter((o) => o.isMesh && !o.isInstancedMesh && !o.material.isShaderMaterial && !o.material.transparent && !o.material.userData.patch && !o.children.length);
    parts.forEach((o) => g.add(o));
    group.add(mergeStatic(g));
  };
  const gold = plainMaterial({ color: '#c9a04e', roughness: 0.25, metalness: 1, emissive: '#3a2608', emissiveIntensity: 0.4 }, 'sk-gold');
  const portland = facadeMaterial({ floor: 4.2, bay: 3.0, winW: 0.4, winH: 0.6, lit: 0.18, color: '#ddd5c3', frame: '#cfc7b4', roof: '#8d877b' });

  // Royal Albert Hall: elliptical red-brick drum, terracotta frieze, glass and iron dome; porches; the south steps
  const mRah = group.children.length;
  {
    const RX = 300, RZ = -35, AX = 41.5, AZ = 36;
    const hallTex = canvasTex(2048, 256, (ctx, W, Hh) => {
      ctx.fillStyle = '#93452f'; ctx.fillRect(0, 0, W, Hh);
      const rr = rng(9);
      for (let i = 0; i < 9000; i++) { ctx.fillStyle = `rgba(${120 + rr() * 50},${50 + rr() * 30},${35 + rr() * 20},.35)`; ctx.fillRect(rr() * W, rr() * Hh, 3, 1); }
      // terracotta bands and the mosaic frieze near the top
      ctx.fillStyle = '#c9a77a'; ctx.fillRect(0, 22, W, 6); ctx.fillRect(0, 118, W, 5); ctx.fillRect(0, 196, W, 4);
      ctx.fillStyle = '#b98f62'; ctx.fillRect(0, 34, W, 26);
      for (let x = 0; x < W; x += 16) { ctx.fillStyle = (x / 16) % 2 ? '#6e4b33' : '#d2b48a'; ctx.fillRect(x + 2, 38, 12, 18); }
      // two tiers of arched windows
      for (const [y, h, wd] of [[70, 40, 10], [140, 46, 12]]) {
        for (let x = 6; x < W; x += 21.3) {
          ctx.fillStyle = '#c4a57c'; ctx.fillRect(x - 2, y - 2, wd + 4, h + 4);
          ctx.fillStyle = rr() < 0.42 ? '#f2b874' : '#2c2a2b';
          ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x, y + wd / 2); ctx.arc(x + wd / 2, y + wd / 2, wd / 2, Math.PI, 0); ctx.lineTo(x + wd, y + h); ctx.fill();
        }
      }
      ctx.fillStyle = '#7a3826'; ctx.fillRect(0, 214, W, 42);
      for (let x = 10; x < W; x += 32) { ctx.fillStyle = '#2b2223'; ctx.fillRect(x, 222, 14, 30); }
    });
    hallTex.wrapS = THREE.RepeatWrapping;
    const hallMat = plainMaterial({ map: hallTex, roughness: 0.85, emissiveMap: hallTex, emissive: '#ffffff', emissiveIntensity: 0.0 }, 'sk-rah');
    const drum = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 128, 1, true), hallMat));
    drum.scale.set(AX, 26, AZ); drum.position.set(RX, 13, RZ); group.add(drum);
    const capTop = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 128), plainMaterial({ color: '#7d3a28', roughness: 0.8 }, 'sk-rah2')));
    capTop.scale.set(AX + 0.8, 1.2, AZ + 0.8); capTop.position.set(RX, 26.2, RZ); group.add(capTop);
    // stepped base of the dome (a ring of slate and lead) and the glazed dome with ribs
    const ring = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(1, 1.08, 1, 128), plainMaterial({ color: '#5a5f66', roughness: 0.6, metalness: 0.3 }, 'sk-rahring')));
    ring.scale.set(AX - 1, 3.2, AZ - 1); ring.position.set(RX, 28.4, RZ); group.add(ring);
    const domeTex = canvasTex(1024, 512, (ctx, W, Hh) => {
      ctx.fillStyle = '#3e4952'; ctx.fillRect(0, 0, W, Hh);
      for (let x = 0; x < W; x += W / 48) { ctx.fillStyle = '#20262c'; ctx.fillRect(x, 0, 3, Hh); }
      for (let y = 0; y < Hh; y += 28) { ctx.fillStyle = '#262c33'; ctx.fillRect(0, y, W, 2); }
      ctx.fillStyle = 'rgba(255,200,140,.35)'; ctx.fillRect(0, Hh * 0.55, W, Hh * 0.2);
    });
    const dome = shadowed(new THREE.Mesh(new THREE.SphereGeometry(1, 96, 24, 0, Math.PI * 2, 0, Math.PI / 2), plainMaterial({ map: domeTex, roughness: 0.25, metalness: 0.6, emissiveMap: domeTex, emissive: '#ffffff', emissiveIntensity: 0.25 }, 'sk-rahdome')));
    dome.scale.set(AX - 3, 11, AZ - 3); dome.position.set(RX, 30, RZ); group.add(dome);
    const lantern = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(4, 4.4, 2.4, 32), plainMaterial({ color: '#59616a', roughness: 0.4, metalness: 0.5 }, 'sk-rahl')));
    lantern.position.set(RX, 41.5, RZ); group.add(lantern);
    // porches on the four axes (the south porch to the steps, the north porch facing the Memorial)
    const redM = facadeMaterial({ floor: 4.5, bay: 3.2, winW: 0.4, winH: 0.6, lit: 0.3, color: '#9a4a35', frame: '#d6bc92' });
    for (const [px, pz, sx, sz] of [[RX + AX - 2, RZ, 12, 18], [RX - AX + 2, RZ, 12, 18], [RX, RZ + AZ - 2, 18, 12], [RX, RZ - AZ + 2, 18, 12]]) box(redM, px - sx / 2, px + sx / 2, 0, 17, pz - sz / 2, pz + sz / 2);
    const stepMat = plainMaterial({ color: '#b5ab99', roughness: 0.8 }, 'sk-steps');
    for (let i = 0; i < 10; i++) box(stepMat, RX - AX - 4 - i * 1.4, RX - AX + 4, 0, 4.4 - i * 0.44, RZ - 30, RZ + 30);
    // Royal College of Music (red brick with steep slate roofs and turrets), south-west of the Hall
    box(redM, 226, 258, 0, 21, -150, -70);
    const slate2 = plainMaterial({ color: '#4a4f57', roughness: 0.6 }, 'sk-slate2');
    for (const z of [-150, -110, -70]) { const t = shadowed(new THREE.Mesh(new THREE.ConeGeometry(3.4, 9, 8), slate2)); t.position.set(242, 25.5, z); group.add(t); }
  }
  mergeSince(mRah);

  const mAm = group.children.length;
  // The Albert Memorial: stepped podium, sculpture groups, the canopy on clustered granite columns, gabled arches
  // with mosaics, a tiered gilded spire with a cross, and Prince Albert seated in gilt bronze, facing south to the Hall
  {
    const AX = 456, AZ = -55;
    const pal = plainMaterial({ color: '#d9d2c2', roughness: 0.6 }, 'sk-am-stone');
    const gran = plainMaterial({ color: '#8c5a52', roughness: 0.3, metalness: 0.1 }, 'sk-am-gran');
    const mosaic = canvasTex(256, 256, (ctx, W) => {
      ctx.fillStyle = '#2a3f7a'; ctx.fillRect(0, 0, W, W);
      ctx.fillStyle = '#d4a64a'; for (let i = 0; i < 26; i++) ctx.fillRect(i * 10, 0, 4, W);
      ctx.fillStyle = '#9a2c2a'; ctx.beginPath(); ctx.arc(W / 2, W / 2, W * 0.28, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#e8d9a8'; ctx.beginPath(); ctx.arc(W / 2, W / 2, W * 0.16, 0, Math.PI * 2); ctx.fill();
    });
    const mos = plainMaterial({ map: mosaic, roughness: 0.3, metalness: 0.4, emissiveMap: mosaic, emissive: '#ffffff', emissiveIntensity: 0.12 }, 'sk-am-mos');
    for (let i = 0; i < 8; i++) { const w = 54 - i * 3.2; box(pal, AX - w / 2, AX + w / 2, 0, (i + 1) * 0.45, AZ - w / 2, AZ + w / 2); }
    box(pal, AX - 17, AX + 17, 3.6, 7.6, AZ - 17, AZ + 17); // podium with the frieze of Parnassus
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      // the four continents at the corners of the steps
      const g = shadowed(new THREE.Mesh(new THREE.ConeGeometry(3.2, 6.5, 6), pal));
      g.position.set(AX + sx * 23, 3.6 + 3.25, AZ + sz * 23); group.add(g);
      // clustered columns
      for (const [cx, cz] of [[0, 0], [1.1, 0], [0, 1.1], [1.1, 1.1]]) {
        const c = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.45, 12.5, 16), gran));
        c.position.set(AX + sx * (6.6 + cx * sx * 0.5), 7.6 + 6.25, AZ + sz * (6.6 + cz * sz * 0.5)); group.add(c);
      }
    }
    box(pal, AX - 8.6, AX + 8.6, 20.1, 23.5, AZ - 8.6, AZ + 8.6); // canopy entablature
    // gables with mosaics on all four sides
    const gab = new THREE.Shape(); gab.moveTo(-8.6, 0); gab.lineTo(8.6, 0); gab.lineTo(0, 9); gab.closePath();
    const gabG = new THREE.ExtrudeGeometry(gab, { depth: 0.8, bevelEnabled: false });
    for (let i = 0; i < 4; i++) {
      const g = shadowed(new THREE.Mesh(gabG, pal));
      g.position.set(AX, 23.5, AZ); g.rotation.y = (i * Math.PI) / 2; g.translateZ(8.0); group.add(g);
      const m = new THREE.Mesh(new THREE.ShapeGeometry(gab), mos);
      m.scale.set(0.62, 0.62, 1); m.position.set(AX, 24.6, AZ); m.rotation.y = (i * Math.PI) / 2; m.translateZ(8.85); group.add(m);
      const crock = new THREE.Mesh(new THREE.ConeGeometry(0.5, 2.6, 8), gold); crock.position.set(AX, 33.6, AZ); crock.rotation.y = (i * Math.PI) / 2; crock.translateZ(8.4); group.add(crock);
    }
    // the gilded spire in tiers, with the cross at the top (about 54 m)
    const tiers = [[23.5, 6.2, 5.2, 9, pal], [32.5, 4.6, 3.6, 6, gold], [38.5, 3.2, 2.0, 6, pal], [44.5, 1.8, 0.6, 7, gold]];
    tiers.forEach(([y, r0, r1, h, mat]) => { const t = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, h, 8), mat)); t.position.set(AX, y + h / 2, AZ); group.add(t); });
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; const p = new THREE.Mesh(new THREE.ConeGeometry(0.35, 3.2, 6), gold); p.position.set(AX + Math.cos(a) * 4.3, 34, AZ + Math.sin(a) * 4.3); group.add(p); }
    box(gold, AX - 0.12, AX + 0.12, 51.5, 54.2, AZ - 0.12, AZ + 0.12);
    box(gold, AX - 0.12, AX + 0.12, 52.9, 53.2, AZ - 0.9, AZ + 0.9);
    // Prince Albert seated, gilded, facing the Hall (south)
    box(pal, AX - 2.2, AX + 2.2, 7.6, 9.4, AZ - 2.2, AZ + 2.2);
    box(gold, AX - 1.4, AX + 1.0, 9.4, 11.0, AZ - 1.3, AZ + 1.3);
    box(gold, AX - 1.2, AX - 0.2, 11.0, 13.6, AZ - 1.0, AZ + 1.0);
    const hd = new THREE.Mesh(new THREE.SphereGeometry(0.55, 16, 12), gold); hd.position.set(AX - 0.7, 14.1, AZ); group.add(hd);
    box(gold, AX - 0.1, AX + 1.4, 9.4, 10.2, AZ - 1.1, AZ + 1.1);
  }
  mergeSince(mAm);

  // ------ the museums on their mapped footprints (OpenStreetMap, 2026: outlines simplified to 0.8 m). The street grid
  // here runs about 7 degrees off north, so each front is laid out in its own frame (lx in from the front, lz along it)
  // and turned onto its mapped line
  const Y = new THREE.Vector3(0, 1, 0);
  const placeSince = (mark, [ox, oz], ang) => {
    const q = new THREE.Quaternion().setFromAxisAngle(Y, ang);
    for (let i = mark; i < group.children.length; i++) { const c = group.children[i]; c.position.applyQuaternion(q); c.position.x += ox; c.position.z += oz; c.quaternion.premultiply(q); }
  };
  // a pitched roof (ridge along lz) over lx0..lx1, lz0..lz1, eaves at y, ridge h above
  // (alongX: the ridge along lx instead, a gable to the front)
  const ridge = (mat, x0, x1, z0, z1, y, h, alongX = false, geo = roofGeom) => {
    const m = shadowed(new THREE.Mesh(geo, mat));
    m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
    if (alongX) m.scale.set(x1 - x0, h, z1 - z0); else { m.rotation.y = Math.PI / 2; m.scale.set(z1 - z0, h, x1 - x0); }
    group.add(m); return m;
  };
  const roofGeom = roofGeometry();
  // a building on its mapped outline ([x, z, x, z, ...] rings, the first the outer, the rest courtyards): walls from
  // 0 to h, uv in metres along and up them over (uS, vS) (v within an atlas's strip st: [v0, height]), and a flat roof
  const prism = (rings, h, wallMat, roofMat, uS, vS, st = [0, 1], roofUV = null) => {
    const p = [], nn = [], uv = [], ix = [];
    rings.forEach((f, ri) => {
      const rr = []; for (let i = 0; i < f.length; i += 2) rr.push([f[i], f[i + 1]]);
      let A = 0; rr.forEach(([x0, z0], i) => { const [x1, z1] = rr[(i + 1) % rr.length]; A += x0 * z1 - x1 * z0; });
      // outward: away from the outer ring's inside, into a courtyard
      const sg = (A > 0 ? 1 : -1) * (ri ? -1 : 1);
      let s = 0;
      rr.forEach(([x0, z0], i) => {
        const [x1, z1] = rr[(i + 1) % rr.length], L = Math.hypot(x1 - x0, z1 - z0);
        if (L < 0.05) return;
        const nx = (sg * (z1 - z0)) / L, nz = (-sg * (x1 - x0)) / L, b = p.length / 3;
        p.push(x0, 0, z0, x1, 0, z1, x1, h, z1, x0, h, z0);
        for (let k = 0; k < 4; k++) nn.push(nx, 0, nz);
        const va = st[0], vb = st[0] + (st[1] * h) / vS;
        uv.push(s / uS, va, (s + L) / uS, va, (s + L) / uS, vb, s / uS, vb);
        s += L;
        // wound to face (nx, 0, nz): (b+1 - b) x (b+2 - b) is along (-dz, 0, dx)
        const ok = (x1 - x0) * nz - (z1 - z0) * nx > 0;
        if (ok) ix.push(b, b + 1, b + 2, b, b + 2, b + 3); else ix.push(b, b + 2, b + 1, b, b + 3, b + 2);
      });
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nn, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(ix);
    group.add(shadowed(new THREE.Mesh(g, wallMat)));
    const shape = (f, S) => { for (let i = 0; i < f.length; i += 2) S[i ? 'lineTo' : 'moveTo'](f[i], -f[i + 1]); return S; };
    const sh = shape(rings[0], new THREE.Shape());
    rings.slice(1).forEach((f) => sh.holes.push(shape(f, new THREE.Path())));
    const rg = new THREE.ShapeGeometry(sh);
    rg.rotateX(-Math.PI / 2); rg.translate(0, h, 0);
    if (roofUV) { const a = rg.attributes.uv; for (let i = 0; i < a.count; i++) a.setXY(i, roofUV[0], roofUV[1]); }
    group.add(shadowed(new THREE.Mesh(rg, roofMat)));
  };
  // a pitched roof whose ridge runs from (x0, z0) along (ca, sa) for L, w wide, h high, eaves at y
  const ridgeAt = (mat, x, z, ca, sa, L, w, y, h, geo = roofGeom) => {
    const m = shadowed(new THREE.Mesh(geo, mat));
    m.position.set(x, y, z); m.rotation.y = -Math.atan2(sa, ca); m.scale.set(L, h, w);
    group.add(m); return m;
  };
  // inside a building's outline (outer ring, courtyards)
  const insideOf = (outer, holes) => (x, z) => inRing(x, z, outer) && !holes.some((f) => inRing(x, z, f));
  const edgeDist = (rings, x, z) => {
    let d = Infinity;
    rings.forEach((f) => { for (let i = 0, j = f.length - 2; i < f.length; j = i, i += 2) {
      const ax = f[j], az = f[j + 1], bx2 = f[i] - ax, bz = f[i + 1] - az, L2 = bx2 * bx2 + bz * bz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * bx2 + (z - az) * bz) / L2));
      d = Math.min(d, Math.hypot(x - ax - t * bx2, z - az - t * bz));
    } });
    return d;
  };
  // the ranges round a building's edge under pitched slate (D deep, ridge h over eaves at y), along every wall of 12 m
  // or more whose range fits inside the outline (trimmed by D at either end where it would not: a re-entrant corner)
  const edgeRanges = (rings, inside, mat, y, D, h) => {
    rings.forEach((f) => { for (let i = 0, j = f.length - 2; i < f.length; j = i, i += 2) {
      const x0 = f[j], z0 = f[j + 1], dx = f[i] - x0, dz = f[i + 1] - z0, L = Math.hypot(dx, dz);
      if (L < 12) continue;
      const ux = dx / L, uz = dz / L;
      let nx = -uz, nz = ux;
      const mx = x0 + dx / 2, mz = z0 + dz / 2;
      if (!inside(mx + nx * 1.5, mz + nz * 1.5)) { nx = -nx; nz = -nz; if (!inside(mx + nx * 1.5, mz + nz * 1.5)) continue; }
      const fits = (t0, t1) => [t0 + 0.4, (t0 + t1) / 2, t1 - 0.4].every((t) => [0.4, D / 2, D - 0.4].every((d) => inside(x0 + ux * t + nx * d, z0 + uz * t + nz * d)));
      const span = [[0, L], [D, L], [0, L - D], [D, L - D]].find(([t0, t1]) => t1 - t0 >= 8 && fits(t0, t1));
      if (!span) continue;
      const tc = (span[0] + span[1]) / 2;
      ridgeAt(mat, x0 + ux * tc + nx * D / 2, z0 + uz * tc + nz * D / 2, ux, uz, span[1] - span[0], D, y, h);
    } });
  };
  // roof lights: glazed ridges in rows sp apart along (cos ang, sin ang), w wide and h high over eaves at y, on every run
  // of the outline's ground at least m from its walls (cells of 3 m); a run kept with probability p
  const roofLights = (rings, inside, mat, ang, y, sp, w, h, m, p, rr, geo = roofGeom) => {
    const ca = Math.cos(ang), sa = Math.sin(ang);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    const f0 = rings[0];
    for (let i = 0; i < f0.length; i += 2) { const u = f0[i] * ca + f0[i + 1] * sa, v = -f0[i] * sa + f0[i + 1] * ca; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const ok = (u, v) => { const x = u * ca - v * sa, z = u * sa + v * ca; return inside(x, z) && edgeDist(rings, x, z) >= m + w / 2; };
    for (let v = v0 + sp / 2; v < v1; v += sp) {
      let s = null;
      for (let u = u0; u <= u1 + 3; u += 3) {
        const good = u <= u1 && ok(u, v);
        if (good && s == null) s = u;
        if (!good && s != null) {
          const a = s + 0.5, b = u - 3.5;
          if (b - a >= 6 && rr() < p) { const c = (a + b) / 2; ridgeAt(mat, c * ca - v * sa, c * sa + v * ca, ca, sa, b - a, w, y, h, geo); }
          s = null;
        }
      }
    }
  };
  // the museums' windows lit at dawn (their emissive masks)
  const LIT_I = 0.75;
  const rv = rng(2207);
  // the museums' walls and roofs, drawn from strips of one atlas so they are one material and one draw: the V&A's red brick and
  // Portland stone; the Science Museum's Portland stone, five floors of windows; the Henry Cole Wing's red brick dressed
  // in buff terracotta, arcaded windows in tiers; the Wellcome Wing's blue glass in a fine grid of mullions, lit from
  // within (its mask at 0.4 of the others'). M: the emissive mask, black but for the windows lit at dawn
  const vaDraw = (M) => (ctx, W, Hh) => {
    ctx.fillStyle = M ? '#000' : '#9c5641'; ctx.fillRect(0, 0, W, Hh);
    if (!M) {
      for (let i = 0; i < 2600; i++) { const v = (i * 2654435761) >>> 0; ctx.fillStyle = `rgba(${110 + (v % 40)},${55 + ((v >> 8) % 25)},${40 + ((v >> 16) % 18)},.35)`; ctx.fillRect(v % W, (v >> 9) % Hh, 4, 1); }
      // Portland stone: the base, the bands at each floor, the cornice and the pilasters between the bays
      ctx.fillStyle = '#e1d7c2';
      ctx.fillRect(0, Hh - 34, W, 34); ctx.fillRect(0, 150, W, 7); ctx.fillRect(0, 80, W, 6); ctx.fillRect(0, 0, W, 18);
      for (let x = 0; x < W; x += 64) ctx.fillRect(x, 18, 7, Hh - 52);
    }
    // two tiers of tall windows, arched on the upper floor, a few lit
    for (let x = 18; x < W; x += 64) {
      for (const [y, h, arch] of [[160, 54, false], [90, 54, true], [26, 46, false]]) {
        const warm = ((x * 13 + y * 7) % 11) < 3;
        if (M && !warm) continue;
        if (!M) { ctx.fillStyle = '#e1d7c2'; ctx.fillRect(x - 3, y - 3, 34, h + 6); }
        ctx.fillStyle = warm ? '#efb36b' : '#2b2829';
        ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x, y + (arch ? 14 : 0)); if (arch) ctx.arc(x + 14, y + 14, 14, Math.PI, 0); else ctx.lineTo(x + 28, y); ctx.lineTo(x + 28, y + h); ctx.fill();
      }
    }
  };
  const smDraw = (M) => (ctx, W, Hh) => {
    ctx.fillStyle = M ? '#000' : '#d6cdb9'; ctx.fillRect(0, 0, W, Hh);
    if (!M) {
      for (let i = 0; i < 1800; i++) { const v = (i * 2246822519) >>> 0; ctx.fillStyle = `rgba(${150 + (v % 40)},${140 + ((v >> 8) % 35)},${120 + ((v >> 16) % 30)},.25)`; ctx.fillRect(v % W, (v >> 9) % Hh, 5, 1); }
      ctx.fillStyle = '#bdb4a0'; for (let y = 0; y < Hh; y += 48) ctx.fillRect(0, y, W, 4);
      ctx.fillStyle = '#c4bba7'; ctx.fillRect(0, Hh - 40, W, 40);
    }
    for (let x = 10; x < W; x += 32) for (let y = 14; y < Hh - 50; y += 48) {
      const warm = ((x * 11 + y * 3) >> 4) % 6 === 0;
      if (M && !warm) continue;
      ctx.fillStyle = warm ? '#eab06c' : '#3a3c40'; ctx.fillRect(x, y, 14, 26);
    }
  };
  const hcDraw = (M) => (ctx, W, Hh) => {
    ctx.fillStyle = M ? '#000' : '#a14f3b'; ctx.fillRect(0, 0, W, Hh);
    if (!M) {
      for (let i = 0; i < 1600; i++) { const v = (i * 2246822519) >>> 0; ctx.fillStyle = `rgba(${120 + (v % 40)},${50 + ((v >> 8) % 25)},${38 + ((v >> 16) % 18)},.35)`; ctx.fillRect(v % W, (v >> 9) % Hh, 4, 1); }
      ctx.fillStyle = '#d2ad7a';
      for (let y = 0; y < Hh; y += 43) ctx.fillRect(0, y, W, 6);
      for (let x = 0; x < W; x += 64) ctx.fillRect(x, 0, 6, Hh);
      ctx.fillStyle = '#c99c66'; ctx.fillRect(0, Hh - 30, W, 30);
    }
    for (let x = 12; x < W; x += 32) for (let y = 12; y < Hh - 40; y += 43) {
      const warm = ((x * 5 + y * 9) >> 3) % 5 === 0;
      if (M && !warm) continue;
      if (!M) { ctx.fillStyle = '#d2ad7a'; ctx.fillRect(x - 2, y - 2, 18, 29); }
      ctx.fillStyle = warm ? '#eeb06a' : '#2c2827';
      ctx.beginPath(); ctx.moveTo(x, y + 25); ctx.lineTo(x, y + 7); ctx.arc(x + 7, y + 7, 7, Math.PI, 0); ctx.lineTo(x + 14, y + 25); ctx.fill();
    }
  };
  const wwDraw = (M) => (ctx, W, Hh) => {
    ctx.fillStyle = M ? '#000' : '#9ea7ad'; ctx.fillRect(0, 0, W, Hh);
    for (let x = 0; x < W; x += 16) for (let y = 0; y < Hh; y += 24) {
      const v = ((x * 31 + y * 17) * 2654435761) >>> 0;
      ctx.fillStyle = M ? `rgb(${3 + (v % 5)},${28 + ((v >> 8) % 12)},${60 + ((v >> 16) % 20)})` : `rgb(${48 + (v % 14)},${74 + ((v >> 8) % 18)},${96 + ((v >> 16) % 20)})`;
      ctx.fillRect(x + 1, y + 1, 14, 22);
    }
  };
  // the NHM's buff and blue-grey terracotta bands and arched windows (a part of the warm ones lit at dawn)
  const nhmDraw = (M) => (ctx, W, Hh) => {
    ctx.fillStyle = M ? '#000' : '#cdb994'; ctx.fillRect(0, 0, W, Hh);
    if (!M) for (let y = 0; y < Hh; y += 18) { ctx.fillStyle = '#8f9aa3'; ctx.fillRect(0, y, W, 5); }
    for (let x = 8; x < W; x += 32) for (let y = 30; y < Hh - 30; y += 70) {
      const warm = (x * 7 + y) % 5 < 2;
      if (M && !(warm && (x * 3 + y * 5) % 7 < 4)) continue;
      if (!M) { ctx.fillStyle = '#d9c8a4'; ctx.fillRect(x - 3, y - 3, 22, 46); }
      ctx.fillStyle = warm ? '#f0b46a' : '#2a2a2c';
      ctx.beginPath(); ctx.moveTo(x, y + 40); ctx.lineTo(x, y + 8); ctx.arc(x + 8, y + 8, 8, Math.PI, 0); ctx.lineTo(x + 16, y + 40); ctx.fill();
    }
  };
  // the roofs' colours, a block each: the lead flats, the roof lights' glass (faintly lit), the slate
  const ROOF_C = [['#70757c', '#000'], ['#8ea3b0', '#110e0b'], ['#4a5058', '#000']];
  const roofDraw = (M) => (ctx, W, Hh) => ROOF_C.forEach((c, b) => { ctx.fillStyle = c[M ? 1 : 0]; ctx.fillRect((b * W) / 3, 0, W / 3 + 1, Hh); });
  const NS = 6;
  const atlas = (M) => canvasTex(512, 256 * NS, (ctx) => [vaDraw, smDraw, hcDraw, wwDraw, nhmDraw, roofDraw].forEach((d, k) => {
    ctx.save(); ctx.translate(0, k * 256); ctx.beginPath(); ctx.rect(0, 0, 512, 256); ctx.clip(); d(M)(ctx, 512, 256); ctx.restore();
  }));
  const museumWall = plainMaterial({ map: atlas(false), roughness: 0.8, emissiveMap: atlas(true), emissive: '#ffffff', emissiveIntensity: LIT_I }, 'sk-musw');
  museumWall.map.wrapS = museumWall.emissiveMap.wrapS = THREE.RepeatWrapping;
  // strip k's v range (the canvas's top strip is the texture's top), a little in from its edges; a roof block's point
  const strip = (k) => [1 - (k + 1) / NS + 0.002, 1 / NS - 0.004];
  const LEAD = [1 / 6, 1 - 5.5 / NS], GLASS = [3 / 6, 1 - 5.5 / NS];
  // a pitched roof's geometry with every vertex on one roof block; the NHM's boxes with its strip (six bays a face, as
  // its texture repeated)
  const roofAt = (uv) => { const g = roofGeometry(), n = g.attributes.position.count; g.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => uv).flat(), 2)); return g; };
  const roofLead = roofAt(LEAD), roofGlass = roofAt(GLASS);
  const bxN = (() => { const g = bx.clone(), a = g.attributes.uv, [v0, dv] = strip(4); for (let i = 0; i < a.count; i++) a.setXY(i, a.getX(i) * 6, v0 + a.getY(i) * dv); return g; })();

  const mNhm = group.children.length;
  // Natural History Museum: Waterhouse's Romanesque front on Cromwell Road in buff and blue-grey terracotta bands,
  // the central entrance between twin towers, end pavilions with towers, steep slate roofs, Hintze Hall behind, all on
  // the museum's mapped outline (with the Earth Galleries, the old Geological Museum, on Exhibition Road)
  const slateR = plainMaterial({ color: '#4a5058', roughness: 0.55 }, 'sk-nhmr');
  const stone = plainMaterial({ color: '#dcd4c2', roughness: 0.7 }, 'sk-va');
  const dark = plainMaterial({ color: '#2b2826', roughness: 0.8 }, 'sk-dark');
  // the walls: a 72 m run of the texture (16 bays of 4.5 m) round the outline, its full height over 21 m
  prism([NHM_OUTLINE],
    21, museumWall, slateR, 72, 21, strip(4));
  const mNf = group.children.length;
  {
    // the front's frame: its main line runs from (-274, -51.5) to (-252.5, 120.5), the entrance block 7.5 m proud of it
    // round z 35; lz from the entrance's centre, lx in from the front
    const tower = (x, z, w, h, sp) => { box(museumWall, x - w / 2, x + w / 2, 0, h, z - w / 2, z + w / 2, bxN); const s = shadowed(new THREE.Mesh(new THREE.ConeGeometry(w * 0.62, sp, 4), slateR)); s.rotation.y = Math.PI / 4; s.position.set(x, h + sp / 2, z); group.add(s); };
    ridge(slateR, 0.3, 15, -86, 86, 21, 7); // the front range's slate roof, end to end between the pavilions
    box(museumWall, -7.5, 8, 0, 29, -15.5, 15.5, bxN); // the central entrance block, with its gable
    ridge(slateR, -7.5, 8, -15.5, 15.5, 29, 6, true);
    box(dark, -7.9, -7.5, 0, 9, -5, 5); // the great arched doorway
    tower(1, -13.5, 9.5, 46, 12); tower(1, 13.5, 9.5, 46, 12); // the twin towers (58 m)
    for (const sg of [-1, 1]) {
      box(museumWall, -3, 16, 0, 25, sg > 0 ? 86.5 : -103, sg > 0 ? 103 : -86.5, bxN); // the end pavilions
      tower(5, sg * 94.75, 12, 32, 10);
      for (const lz of [24, 42, 60, 76]) { const c = shadowed(new THREE.Mesh(new THREE.ConeGeometry(2.6, 6.5, 4), slateR)); c.rotation.y = Math.PI / 4; c.position.set(7.6, 28 + 3.25, sg * lz); group.add(c); }
    }
    ridge(slateR, 30, 105, -22, 22, 21, 13); // Hintze Hall's roof (34 m)
  }
  placeSince(mNf, [-263.5, 35], 0.1208);
  // the Earth Galleries' Portland stone front on Exhibition Road (mapped line (-222.5, 202) to (-156, 194.5))
  const mEg = group.children.length;
  box(portland, -33.5, 33.5, 0, 22, -26, 0.6);
  placeSince(mEg, [-189.25, 198.25], 0.1124);

  // the Science Museum's East Block on Exhibition Road (1928): Portland stone, a giant order of columns over a rusticated
  // ground floor, the entrance under them. The rest of the museum is the map's own building behind it. Its mapped
  // front runs from (-125, 192) to (-57, 184); lx along it (north), lz out to the street
  const mSm = group.children.length;
  {
    box(portland, -34, 34, 0, 24, -22, 0.6);
    for (let i = 0; i < 11; i++) { const c = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.72, 13.5, 12), stone)); c.position.set(-18 + i * 3.6, 6 + 6.75, 2.1); group.add(c); }
    box(stone, -20, 20, 5.4, 6, 0.6, 3.1); // the balcony the columns stand on
    box(stone, -20, 20, 19.5, 21.2, 0.6, 3.1); // their entablature
    box(stone, -34, 34, 21.2, 22.0, 0.6, 1.6); // the cornice
    box(dark, -6, 6, 0, 4.6, 0.6, 0.75); // the entrance doors
  }
  placeSince(mSm, [-91, 188], 0.1172);
  {
    // the rest of the Science Museum on its mapped outline: Portland stone ranges, five floors of windows (a few lit),
    // the East Block behind its front at 24 m, the Centre Block at 21 m with roof lights over its galleries, and the
    // Wellcome Wing at the west end at 28 m, its glass wall glowing blue
    prism([SM_EA], 24, museumWall, museumWall, 64, 24, strip(1), LEAD);
    prism([SM_CE], 21, museumWall, museumWall, 64, 24, strip(1), LEAD);
    prism([SM_WW], 28, museumWall, museumWall, 32, 28, strip(3), LEAD);
    // the Centre Block's roof lights, along its length
    roofLights([SM_CE], insideOf(SM_CE, []), museumWall, Math.atan2(139.5, 11), 21, 8, 5.5, 2.2, 2.5, 0.85, rv, roofGlass);
  }

  // V&A: Aston Webb's Cromwell Road front in red brick and Portland stone bands, the stone frontispiece and the central
  // tower with its open crown and the figure of Fame; the mapped outline round the John Madejski Garden, out to its
  // northern edge; the Aston Webb Screen across the Sackler Courtyard on Exhibition Road
  {
    // the walls: 8 bays of 4.6 m to the texture, its full height over 22 m (the Henry Cole Wing apart, below)
    prism([VA_MAIN, VA_GARDEN], 22, museumWall, museumWall, 36.8, 22, strip(0), LEAD);
    // the roofs: Aston Webb's ranges round the edges and the garden under pitched slate, 12 m deep; the galleries
    // between them top-lit, in long glazed ridges (the rest lead flats)
    const vaIn = insideOf(VA_MAIN, [VA_GARDEN]);
    edgeRanges([VA_MAIN, VA_GARDEN], vaIn, slateR, 22, 12, 4.2);
    roofLights([VA_MAIN, VA_GARDEN], vaIn, museumWall, Math.atan2(210, 62.5), 22, 9.5, 7, 2.6, 13, 0.75, rv, roofGlass);
    // the Henry Cole Wing at 28 m, its slate roof
    prism([VA_HCW], 28, museumWall, museumWall, 32, 28, strip(2), LEAD);
    ridgeAt(slateR, -100, 230, Math.cos(1.62), Math.sin(1.62), 24, 16, 28, 4.5);
    // the Cromwell Road front's centre, (-240.5, 343) on its mapped line: lz along the front (east), lx in from it
    const mF = group.children.length;
    box(stone, -3, 11, 0, 27, -16, 16); // the stone frontispiece over the main entrance
    box(dark, -3.4, -3, 0, 10, -4.5, 4.5); // the entrance arch
    ridge(museumWall, -3, 11, -16, 16, 27, 4, true, roofLead);
    box(stone, 6, 20, 22, 31, -8, 8); // the tower's base
    const t = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(6.5, 7.5, 15, 8), stone)); t.position.set(13, 38.5, 0); group.add(t);
    // the lantern: an open octagon of columns under a ring, and over it the open crown, eight ribs curving up and in to
    // the boss that Fame stands on
    const crownM = stone;
    const up = new THREE.Vector3(0, 1, 0), seg = (a, b, s = 0.5) => {
      const d = new THREE.Vector3().subVectors(b, a), m = shadowed(new THREE.Mesh(bx, crownM));
      m.quaternion.setFromUnitVectors(up, d.clone().normalize()); m.scale.set(s, d.length(), s);
      m.position.copy(a); group.add(m);
    };
    for (let i = 0; i < 8; i++) {
      const an = (i / 8) * Math.PI * 2 + Math.PI / 8, c = Math.cos(an), s = Math.sin(an);
      seg(new THREE.Vector3(13 + c * 5.2, 46, s * 5.2), new THREE.Vector3(13 + c * 5.2, 50.2, s * 5.2), 0.7);
      let p = new THREE.Vector3(13 + c * 5.2, 51, s * 5.2);
      for (let k = 1; k <= 4; k++) {
        const th = (k / 4) * (Math.PI / 2), q = new THREE.Vector3(13 + c * (0.6 + 4.6 * Math.cos(th)), 51 + 4.6 * Math.sin(th), s * (0.6 + 4.6 * Math.cos(th)));
        seg(p, q, 0.45); p = q;
      }
    }
    const ring = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(5.7, 5.7, 0.8, 8, 1), crownM)); ring.position.set(13, 50.6, 0); group.add(ring);
    const boss = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.9, 1.4, 8), crownM)); boss.position.set(13, 56.2, 0); group.add(boss);
    const fame = new THREE.Mesh(new THREE.ConeGeometry(0.7, 3.4, 8), gold); fame.position.set(13, 58.6, 0); group.add(fame);
    placeSince(mF, [-240.5, 343], 0.2393);
    // the Aston Webb Screen: stone piers and an entablature across the courtyard's mouth, (-183, 227.5) to (-146.5, 222.5);
    // lx along it (north), lz into the courtyard
    const mS = group.children.length;
    for (let i = 0; i < 6; i++) box(stone, -18.4 + i * 7.04, -16.6 + i * 7.04, 0, 8.2, -1, 1);
    box(stone, -18.4, 18.4, 8.2, 10.6, -1.2, 1.2);
    placeSince(mS, [-164.75, 225], 0.1364);
  }
  // the three museums merged together, so the materials they share (stone, slate, lead, glass) are one draw each
  mergeSince(mNhm);

  const mKp = group.children.length;
  // Kensington Palace (red brick) at the west of the gardens, and the Orangery
  {
    const kp = facadeMaterial({ floor: 4.4, bay: 3.2, winW: 0.42, winH: 0.62, lit: 0.18, color: '#a1543d', frame: '#e8e0d0', roof: '#4f545b' });
    box(kp, 800, 880, 0, 16, -800, -730);
    box(kp, 830, 850, 0, 18, -730, -700);
    box(facadeMaterial({ floor: 6, bay: 4, winW: 0.6, winH: 0.75, lit: 0.1, color: '#b0624a', frame: '#efe7d8' }), 900, 912, 0, 9, -790, -700);
  }

  inst(gbx, terraceMat, lists.terrace);
  inst(gbx, stuccoMat, lists.stucco);
  inst(gbx, mansionMat, lists.mansion);
  inst(gbx, modernMat, lists.modern);
  inst(roofGeometry(), plainMaterial({ roughness: 0.7, metalness: 0.05 }, 'sk-slate'), roofs);
  inst(gbx, plainMaterial({ roughness: 0.9 }, 'sk-chim'), chim);

  shiftSince(mKp, LANDMARK_FIX.kp);
  yield;
  // ---------------------------------------------------------------- trees: the park's avenues and groves, street plane trees
  const trees = [];
  const maxTrees = mobile ? 1300 : 3800;
  const addTree = (x, z, s = 1) => {
    if (real || trees.length >= maxTrees || inRect(x, z, CAMPUS, 2)) return;
    if (Math.hypot(x, z) > R) return;
    if (x > PARK_X && SERPENTINE.some(([sx, sz, w]) => Math.hypot(x - sx, z - sz) < w * 0.75 + 8)) return;
    if (Math.hypot((x - ROUND_POND[0]) / (ROUND_POND[2] + 8), (z - ROUND_POND[1]) / (ROUND_POND[3] + 8)) < 1) return;
    if (Math.abs(x - 456) < 34 && Math.abs(z + 55) < 34) return;
    const h = (14 + r() * 10) * s, cr = (5 + r() * 3.5) * s;
    trees.push([x, z, h, cr]);
  };
  // avenues: Lancaster Walk, the Broad Walk, Rotten Row, Flower Walk
  for (let x = 490; x < R; x += 11) { addTree(x, -64); addTree(x, -46); }
  for (let x = 430; x < R; x += 12) { addTree(x, -618); addTree(x, -592); }
  for (let z = 300; z < R; z += 12) { addTree(462, z); addTree(480, z); }
  for (let z = -900; z < 200; z += 14) addTree(452, z, 0.9);
  // groves
  for (let i = 0; i < 6000 && trees.length < maxTrees - 500; i++) {
    const x = PARK_X + 12 + r() * (R - PARK_X - 12), z = -R + r() * 2 * R;
    const n = Math.sin(x * 0.006 + 1.3) * Math.cos(z * 0.005) + Math.sin(z * 0.011 + x * 0.004);
    if (n > 0.35 || r() < 0.08) addTree(x, z);
  }
  // plane trees on the main streets and in the garden squares
  xl.filter((l) => l.major && l.c < KENS_GORE + 1).forEach((l) => { for (let z = -R; z < R; z += 13) { if (r() < 0.7) addTree(l.c - l.w / 2 - 2, z, 0.8); if (r() < 0.7 && l.c < KENS_GORE - 1) addTree(l.c + l.w / 2 + 2, z, 0.8); } });
  zl.filter((l) => l.major).forEach((l) => { for (let x = -R; x < KENS_GORE - 14; x += 13) { if (r() < 0.6) addTree(x, l.c - l.w / 2 - 2, 0.8); if (r() < 0.6) addTree(x, l.c + l.w / 2 + 2, 0.8); } });
  for (let z = -170; z < 190; z += 12) addTree(-30 + (z % 24 ? 8 : -8), z, 0.85); // Imperial College Road
  const leafCols = ['#4f6b35', '#5d7a3c', '#46602f', '#6b7f43', '#55703a', '#7a8a48'];
  const canopy = [], trunk = [];
  trees.forEach(([x, z, h, cr]) => {
    const lobes = x > PARK_X ? 4 + Math.floor(r() * 2) : 5 + Math.floor(r() * 3);
    for (let i = 0; i < lobes; i++) {
      const a = r() * Math.PI * 2, rad = Math.sqrt(r()) * cr * 0.62;
      const ox = Math.cos(a) * rad, oz = Math.sin(a) * rad, oy = (r() - 0.35) * cr * 0.75;
      const s = cr * (0.42 + r() * 0.2);
      m4.compose(new THREE.Vector3(x + ox, h - cr * 0.6 + oy, z + oz), new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 3, r() * 3, r() * 3)), new THREE.Vector3(s, s, s));
      canopy.push([m4.clone(), new THREE.Color(leafCols[Math.floor(r() * leafCols.length)]).multiplyScalar(0.85 + r() * 0.3)]);
    }
    m4.compose(new THREE.Vector3(x, 0, z), q0, new THREE.Vector3(0.45, h - cr * 0.8, 0.45));
    trunk.push([m4.clone(), new THREE.Color('#5a5047')]);
  });
  inst(treeGeometry(5, 1), leafMaterial('sk-leaf'), canopy);
  inst(gbx, plainMaterial({ roughness: 0.9 }, 'sk-trunk'), trunk, false);

  yield;
  // ---------------------------------------------------------------- outer city + skyline
  const outer = [];
  const ro = rng(98);
  for (let x = -5200; x < 5200; x += 85) for (let z = -5200; z < 7600; z += 85) {
    const d = Math.max(Math.abs(x), Math.abs(z));
    if (d < R + 40 || ro() < 0.5) continue;
    if (riverTex ? real.inRiver(x, z, 50) : Math.abs(x - riverX(z)) < 170) continue;
    if (x > PARK_X - 40 && x < 1700 && z > -1500 && z < 2500) continue; // Hyde Park and Kensington Gardens
    const h = 12 + Math.pow(ro(), 4) * 40;
    const px = x + (ro() - 0.5) * 30, pz = z + (ro() - 0.5) * 30, sx = 35 + ro() * 35, sz = 35 + ro() * 35, col = new THREE.Color(ro() < 0.55 ? STUCCO[Math.floor(ro() * 4)] : ro() < 0.7 ? REDBRICK[Math.floor(ro() * 4)] : MOD[Math.floor(ro() * 4)]);
    // off the canals beyond the map (drawn in full first, so every other box keeps its place and colour)
    if (real && real.canalNear && real.canalNear(px - sx / 2, px + sx / 2, pz - sz / 2, pz + sz / 2)) continue;
    m4.compose(new THREE.Vector3(px, 0, pz), q0, new THREE.Vector3(sx, h, sz));
    outer.push([m4.clone(), col]);
  }
  inst(gbx, terraceMat, outer, false);

  const towerMat = facadeMaterial({ floor: 4.0, bay: 1.5, winW: 0.9, winH: 0.75, sash: 0, color: '#7e8d98', frame: '#3c444b', roof: '#55595e', glassRough: 0.04, lit: 0.45, litI: 3.0, metalness: 0.2, roughness: 0.4 });
  const city = [];
  const rc = rng(6);
  // the City cluster to the east, Canary Wharf beyond, a few towers at Vauxhall and Nine Elms
  const realSky = real && real.tallTops.length > 8;
  for (let i = 0; i < (realSky ? 0 : 28); i++) {
    const x = 1350 + (rc() - 0.5) * 700, z = 6500 + (rc() - 0.5) * 700;
    const h = 90 + Math.pow(rc(), 1.5) * 190;
    m4.compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rc() * 0.6, 0)), new THREE.Vector3(30 + rc() * 25, h, 30 + rc() * 25));
    city.push([m4.clone(), new THREE.Color(MOD[Math.floor(rc() * 4)])]);
  }
  for (let i = 0; i < (realSky ? 0 : 14); i++) {
    const x = 400 + (rc() - 0.5) * 500, z = 11200 + (rc() - 0.5) * 600;
    m4.compose(new THREE.Vector3(x, 0, z), q0, new THREE.Vector3(40, 140 + rc() * 100, 40));
    city.push([m4.clone(), new THREE.Color('#8a949c')]);
  }
  for (let i = 0; i < (realSky ? 0 : 8); i++) {
    const x = -1500 + (rc() - 0.5) * 300, z = 3300 + (rc() - 0.5) * 500;
    m4.compose(new THREE.Vector3(x, 0, z), q0, new THREE.Vector3(28, 80 + rc() * 90, 28));
    city.push([m4.clone(), new THREE.Color(MOD[Math.floor(rc() * 4)])]);
  }
  inst(gbx, towerMat, city, false);
  const av = [];
  if (realSky) real.tallTops.forEach(([x, h, z]) => av.push(new THREE.Matrix4().compose(new THREE.Vector3(x, h + 2, z), q0, new THREE.Vector3(2.2, 2.2, 2.2))));
  city.forEach(([mm]) => { const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); mm.decompose(p, q, s); av.push(new THREE.Matrix4().compose(new THREE.Vector3(p.x, s.y + 2, p.z), q0, new THREE.Vector3(2.2, 2.2, 2.2))); });
  const glassy = plainMaterial({ color: '#7f909b', roughness: 0.1, metalness: 0.5 }, 'sk-glassy');
  // the Shard (south bank by London Bridge)
  const shard = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 32, 310, 4, 1), glassy);
  const shz = 6260;
  const rsh = real && real.landmarks['The Shard'];
  shard.position.set(rsh ? rsh[0] : riverX(shz) - 200, 155, rsh ? rsh[1] : shz);
  shard.rotation.y = Math.PI / 4;
  group.add(shard);
  av.push(new THREE.Matrix4().compose(new THREE.Vector3(shard.position.x, 312, shard.position.z), q0, new THREE.Vector3(2.4, 2.4, 2.4)));
  const gh = new THREE.LatheGeometry(Array.from({ length: 16 }, (_, i) => { const t = i / 15; return new THREE.Vector2(Math.max(0.5, 27 * Math.sin(Math.PI * (0.18 + t * 0.82)) * (1 - t * 0.25)), t * 180); }), 32);
  const gherkin = new THREE.Mesh(gh, plainMaterial({ color: '#4e6470', roughness: 0.18, metalness: 0.4 }, 'sk-gherkin'));
  const rgk = real && real.landmarks['30 St Mary Axe'];
  gherkin.position.set(rgk ? rgk[0] : 1550, 0, rgk ? rgk[1] : 6750);
  group.add(gherkin);
  // the BT Tower to the north-east
  {
    const mat = plainMaterial({ color: '#c9cdd1', roughness: 0.35, metalness: 0.3 }, 'sk-bt');
    const dark = plainMaterial({ color: '#2b3036', roughness: 0.4, metalness: 0.4, emissive: '#7fc2ff', emissiveIntensity: 0.9 }, 'sk-btd');
    const rbt = real && real.landmarks['BT Tower'];
    const BX = rbt ? rbt[0] : 2580, BZ = rbt ? rbt[1] : 2630;
    const btg = new THREE.Group();
    const cyl = (rad, y0, h, m) => { const c = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, h, 32), m); c.position.set(BX, y0 + h / 2, BZ); btg.add(c); };
    cyl(9, 0, 110, mat);
    for (let i = 0; i < 6; i++) cyl(10.5, 110 + i * 7, 3.5, dark), cyl(9.5, 113.5 + i * 7, 3.5, mat);
    cyl(7, 152, 16, mat);
    cyl(2, 168, 14, dark);
    group.add(mergeStatic(btg));
    av.push(new THREE.Matrix4().compose(new THREE.Vector3(BX, 183, BZ), q0, new THREE.Vector3(1.6, 1.6, 1.6)));
  }
  // the London Eye on the south bank by Westminster
  {
    // on the south bank by Westminster Bridge (its mapped place with the real river)
    const ez = 3968, ex = riverTex ? 551 : riverX(ez) - 60;
    const steel = plainMaterial({ color: '#d6dbe0', roughness: 0.3, metalness: 0.8 }, 'sk-eye');
    const eye = new THREE.Group();
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(60, 1.2, 8, 96), steel);
    wheel.position.set(ex, 75, ez); wheel.rotation.y = 0.35; eye.add(wheel);
    const rim2 = new THREE.Mesh(new THREE.TorusGeometry(56, 0.6, 6, 96), steel); rim2.position.copy(wheel.position); rim2.rotation.y = 0.35; eye.add(rim2);
    const caps = [];
    for (let i = 0; i < 32; i++) { const a = (i / 32) * Math.PI * 2; const p = new THREE.Vector3(Math.cos(a) * 61, Math.sin(a) * 61, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.35).add(wheel.position); caps.push([new THREE.Matrix4().compose(p, q0, new THREE.Vector3(1.6, 1.6, 1.6)), new THREE.Color(1, 1, 1)]); }
    inst(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.9, 2.6) }), caps, false);
    const legs = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.4, 80, 8), steel); legs.position.set(ex - 18, 40, ez); legs.rotation.z = 0.5; eye.add(legs);
    group.add(mergeStatic(eye));
  }
  // Battersea Power Station: the brick block and four white chimneys, south of the river
  {
    const bz = 2240, bxp = riverTex ? -1845 : riverX(bz) - 260;
    box(facadeMaterial({ floor: 6, bay: 4, winW: 0.3, winH: 0.7, lit: 0.3, color: '#7a4434', frame: '#c9a07a' }), bxp - 80, bxp + 80, 0, 50, bz - 50, bz + 50);
    const white = plainMaterial({ color: '#ece9e2', roughness: 0.6 }, 'sk-bps');
    for (const [dx, dz] of [[-72, -44], [72, -44], [-72, 44], [72, 44]]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 5.8, 52, 24), white); c.position.set(bxp + dx, 76, bz + dz); group.add(c); }
  }
  const avMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 0.3, 0.15) });
  inst(avGeometry(), avMat, av.map((m) => [m, new THREE.Color(1, 1, 1)]), false);
  // the landmarks' facade boxes (the Royal College of Music, the Albert Hall Mansions, Battersea...) merged per material,
  // each vertex carrying its box's size (FAC_ATTR), a lone box too: the campus's merged facades already compile that
  // program, so the plain facade program is never needed (one program fewer at start-up), and fewer draw calls
  mergeInterior(group, [], [], { only: (o) => o.parent === group && o.material.userData.prog === 'facade', single: true });

  return { group, mapTex, emTex, blocks, trafficU, avMat, riverTex };
}
