// The street scene round the campus, from the map: lamp columns where the ground's lamp pools are painted, the
// traffic of a London dawn (red double-deck buses, black cabs, cars and vans) in the left-hand lanes of the main roads,
// queued back from the mapped traffic signals and waiting at the mapped bus stops, cars parked along the kerbs of the
// side streets near the campus, and the bus shelters at the stops the map says have one (bs and tl in the bake).
// Everything is instanced, through city.js's tiled instancing: streetScene returns the families, each
// { key, geo, mat, list (of [matrix, colour or null]), far (metres from its 200 m cell: none beyond), cast }.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { plainMaterial, rng } from './materials';
import { atmo } from './atmo';

// a box [x0, x1] x [y0, y1] x [z0, z1] with only the faces named (BoxGeometry's order: px nx py ny pz nz)
function part(x0, x1, y0, y1, z0, z1, faces = 'px nx py pz nz') {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  g.deleteAttribute('uv');
  const names = ['px', 'nx', 'py', 'ny', 'pz', 'nz'], idx = [], src = g.index.array;
  g.groups.forEach((gr, i) => { if (faces.includes(names[i])) for (let k = gr.start; k < gr.start + gr.count; k++) idx.push(src[k]); });
  g.clearGroups();
  return compact(g, idx);
}
// only the vertices the index uses (a box with faces left out keeps all 24)
function compact(g, idx) {
  const map = new Map(), P = [], N = [], p = g.attributes.position.array, n = g.attributes.normal.array;
  const I = idx.map((v) => { if (!map.has(v)) { map.set(v, P.length / 3); P.push(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]); N.push(n[v * 3], n[v * 3 + 1], n[v * 3 + 2]); } return map.get(v); });
  g.dispose();
  const o = new THREE.BufferGeometry();
  o.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  o.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  o.setIndex(I);
  return o;
}
// a frustum of a box: base [x0, x1] x [z0, z1] at y0, top [tx0, tx1] x [tz0, tz1] at y1, its four sides (and top)
function taper(x0, x1, z0, z1, y0, tx0, tx1, tz0, tz1, y1, top = false) {
  const P = [], I = [];
  const q = (a, b, c, d) => { const v = P.length / 3; P.push(...a, ...b, ...c, ...d); I.push(v, v + 1, v + 2, v, v + 2, v + 3); };
  q([x1, y0, z1], [x1, y0, z0], [tx1, y1, tz0], [tx1, y1, tz1]); // +x
  q([x0, y0, z0], [x0, y0, z1], [tx0, y1, tz1], [tx0, y1, tz0]); // -x
  q([x0, y0, z1], [x1, y0, z1], [tx1, y1, tz1], [tx0, y1, tz1]); // +z
  q([x1, y0, z0], [x0, y0, z0], [tx0, y1, tz0], [tx1, y1, tz0]); // -z
  if (top) q([tx0, y1, tz1], [tx1, y1, tz1], [tx1, y1, tz0], [tx0, y1, tz0]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setIndex(I);
  // flat faces: each quad has its own corners
  g.computeVertexNormals();
  return g;
}
const merge = (gs) => { const g = mergeGeometries(gs); gs.forEach((x) => x.dispose()); g.computeBoundingSphere(); return g; };

// unit vehicles, +x forward, scaled per instance to length, height and width. A car (a cab and a van are cars of other
// proportions): the lower body and the roof take the paint, the cabin is glass. 20 triangles
function carGeos() {
  const body = merge([part(-0.5, 0.5, 0.04, 0.56, -0.5, 0.5), part(-0.3, 0.17, 0.995, 1.0, -0.41, 0.41, 'py')]);
  const glass = taper(-0.37, 0.31, -0.47, 0.47, 0.56, -0.3, 0.17, -0.41, 0.41, 0.995);
  return { body, glass };
}
// a London double-deck bus: the red skirt, the band between the decks, the roof and the panelled back; the two
// decks' glazing runs the length of it. 36 triangles
function busGeos() {
  const body = merge([part(-0.5, 0.5, 0.03, 0.27, -0.5, 0.5), part(-0.502, 0.502, 0.47, 0.55, -0.505, 0.505, 'px nx pz nz'), part(-0.5, 0.5, 0.935, 1.0, -0.5, 0.5), part(-0.5, -0.495, 0.27, 0.935, -0.49, 0.49, 'nx')]);
  // (the back is panelled: glass down the sides and across the front)
  const glass = part(-0.495, 0.495, 0.27, 0.935, -0.49, 0.49, 'px pz nz');
  return { body, glass };
}
// lamp columns, +x towards the road. Side streets: a black heritage column with a lantern; main roads: a tall grey
// column with its arm out over the carriageway. The lit lanterns and heads are glows (octahedra, unlit)
function heritageGeo() {
  return merge([taper(-0.09, 0.09, -0.09, 0.09, 0, -0.055, 0.055, -0.055, 0.055, 4.7), taper(-0.2, 0.2, -0.2, 0.2, 5.25, -0.02, 0.02, -0.02, 0.02, 5.55)]);
}
function columnGeo() {
  return merge([taper(-0.11, 0.11, -0.11, 0.11, 0, -0.07, 0.07, -0.07, 0.07, 8.1), part(0, 1.5, 7.92, 8.08, -0.13, 0.13, 'px py ny pz nz')]);
}
// a bus shelter, +x along the kerb and +z towards it: a flat roof on four posts (the frame), its glass back and ends
function shelterGeos() {
  const frame = merge([part(-2.1, 2.1, 2.45, 2.6, -0.75, 0.75, 'px nx py pz nz ny'), ...[[-2.05, -0.65], [-2.05, 0.65], [2.05, -0.65], [2.05, 0.65]].map(([x, z]) => part(x - 0.04, x + 0.04, 0, 2.45, z - 0.04, z + 0.04, 'px nx pz nz'))]);
  const glass = merge([part(-2.05, 2.05, 0.15, 2.4, -0.7, -0.66, 'pz nz'), part(-2.05, -2.02, 0.15, 2.4, -0.66, 0.3, 'px nx'), part(2.02, 2.05, 0.15, 2.4, -0.66, 0.3, 'px nx')]);
  return { frame, glass };
}

// how far from the campus the traffic goes
export const vehR = (mobile) => (mobile ? 550 : 850);

export function streetScene({ roads, lamps, stops, signals, keep, mobile, seed }) {
  const R = rng(seed);
  const m4 = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
  const at = (x, y, z, ang, sx, sy, sz) => m4.compose(P.set(x, y, z), Q.setFromAxisAngle(Y, ang), S.set(sx, sy, sz)).clone();
  // ---------------------------------------------------------------- lamp columns (where the ground's pools are)
  const heritage = [], column = [], warmGlow = [], coolGlow = [], redGlow = [];
  const LAMP_R = mobile ? 420 : 650;
  lamps.forEach(([x, z, major, dx, dz]) => {
    if (Math.hypot(x, z) > LAMP_R) return;
    const ang = Math.atan2(-dz, dx);
    if (major) {
      column.push([at(x, 0, z, ang, 1, 1, 1), new THREE.Color('#ffffff')]);
      coolGlow.push([at(x + dx * 1.35, 7.88, z + dz * 1.35, ang, 0.38, 0.07, 0.16), null]);
    } else {
      heritage.push([at(x, 0, z, ang, 1, 1, 1), new THREE.Color('#ffffff')]);
      warmGlow.push([at(x, 4.98, z, ang, 0.19, 0.3, 0.19), null]);
    }
  });
  // ---------------------------------------------------------------- the roads: segments, a grid to find them by
  const segs = [];
  roads.forEach((rd, ri) => {
    if (rd.cls > 2 || rd.br) return;
    for (let i = 1; i < rd.pts.length; i++) {
      const [ax, az] = rd.pts[i - 1], [bx, bz] = rd.pts[i], L = Math.hypot(bx - ax, bz - az);
      if (L > 0.5) segs.push({ ri, cls: rd.cls, w: rd.w, ow: rd.ow, bl: rd.bl || 0, ax, az, bx, bz, L, dx: (bx - ax) / L, dz: (bz - az) / L });
    }
  });
  const G = 50, grid = new Map();
  segs.forEach((s, i) => {
    for (let gx = Math.floor((Math.min(s.ax, s.bx) - 20) / G); gx <= Math.floor((Math.max(s.ax, s.bx) + 20) / G); gx++) {
      for (let gz = Math.floor((Math.min(s.az, s.bz) - 20) / G); gz <= Math.floor((Math.max(s.az, s.bz) + 20) / G); gz++) {
        const k = gx * 65536 + gz; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i);
      }
    }
  });
  // segments within r metres of (x, z), nearest first: [segment, t along it, signed side (+ = its left)]
  const segsNear = (x, z, r, maxCls = 2) => {
    const l = grid.get(Math.floor(x / G) * 65536 + Math.floor(z / G)) || [], out = [];
    l.forEach((i) => {
      const s = segs[i];
      if (s.cls > maxCls) return;
      const t = Math.max(0, Math.min(s.L, (x - s.ax) * s.dx + (z - s.az) * s.dz));
      const px = s.ax + s.dx * t, pz = s.az + s.dz * t, d = Math.hypot(x - px, z - pz);
      if (d < r) out.push([s, t, d, (x - px) * s.dz - (z - pz) * s.dx]);
    });
    return out.sort((a, b) => a[2] - b[2]);
  };
  // ---------------------------------------------------------------- vehicles
  // occupancy (2 m cells), so queues, parked cars and the traffic never overlap
  const occ = new Set();
  const cellsOf = (x, z, dx, dz, len, wid) => {
    const out = [];
    for (let a = -len / 2; a <= len / 2; a += 1.5) for (let b = -wid / 2; b <= wid / 2; b += 1.5) out.push(Math.floor((x + dx * a + dz * b) / 2) * 65536 + Math.floor((z + dz * a - dx * b) / 2));
    return out;
  };
  const busB = [], busG = [], carB = [], carG = [];
  const CAR = ['#c9ccd0', '#8e9296', '#1d1f22', '#e8e8e6', '#22324a', '#5a1e22', '#3d4045', '#6b6f73', '#f2f1ec', '#2b2b2e'];
  const CAB = ['#121212', '#121212', '#121212', '#18181a', '#1f2230', '#2a1416'];
  const kinds = {
    bus: { len: 10.3, h: 4.38, w: 2.52, col: () => '#a8141b' },
    cab: { len: 4.58, h: 1.82, w: 2.0, col: () => CAB[Math.floor(R() * CAB.length)] },
    car: { len: 4.4, h: 1.48, w: 1.8, col: () => CAR[Math.floor(R() * CAR.length)] },
    van: { len: 5.3, h: 2.3, w: 2.0, col: () => (R() < 0.7 ? '#eceae4' : CAR[Math.floor(R() * CAR.length)]) },
  };
  const VEH_R = vehR(mobile);
  let nVeh = 0;
  // a vehicle of kind k centred at (x, z), heading (dx, dz); lights: true at dawn for the traffic, false parked.
  // mv: for the traffic that moves, its motion [speed, span, phase] (atmo.js: every part of it, its lights too, slides
  // along the heading by the same rule); then it takes no room (its lane is booked whole) and len and col are given
  const place = (k, x, z, dx, dz, lights = true, mv = null, len0 = 0, col = null, taxi = null) => {
    const K = kinds[k];
    if (!mv) {
      if (Math.hypot(x, z) > VEH_R || !keep(x, z)) return false;
      const cs = cellsOf(x, z, dx, dz, K.len + 0.8, K.w);
      if (cs.some((c) => occ.has(c))) return false;
      cs.forEach((c) => occ.add(c));
    }
    const ang = Math.atan2(-dz, dx), len = len0 || K.len * (0.96 + R() * 0.08);
    const c = new THREE.Color(col || K.col());
    const M = at(x, 0, z, ang, len, K.h, K.w);
    (k === 'bus' ? busB : carB).push([M, c, mv]);
    (k === 'bus' ? busG : carG).push([M, new THREE.Color(k === 'bus' ? '#2e2f33' : '#3a3d42'), mv]);
    // a cab for hire shows its amber TAXI sign
    if (k === 'cab' && lights && (taxi ?? R() < 0.6)) warmGlow.push([at(x + dx * len * 0.08, K.h + 0.06, z + dz * len * 0.08, ang, 0.14, 0.06, 0.32), null, mv]);
    if (lights) {
      const hy = k === 'bus' ? 0.75 : 0.62;
      warmGlow.push([at(x + dx * (len / 2 + 0.02), hy, z + dz * (len / 2 + 0.02), ang, 0.05, 0.09, K.w * 0.42), null, mv]);
      redGlow.push([at(x - dx * (len / 2 + 0.02), hy + 0.12, z - dz * (len / 2 + 0.02), ang, 0.05, 0.08, K.w * 0.44), null, mv]);
    }
    nVeh++;
    return true;
  };
  const pickNoBus = () => { const v = R(); return v < 0.34 ? 'cab' : v < 0.48 ? 'van' : 'car'; };
  const pick = (pBus) => { const v = R(); return v < pBus ? 'bus' : v < pBus + 0.3 ? 'cab' : v < pBus + 0.3 + 0.12 ? 'van' : 'car'; };
  // the kerb lane's offset from the centre line, for a road w metres wide (both ways: half each)
  const laneOff = (w) => Math.max(1.4, w / 4);
  // a road's lanes: [direction along the segment (1 or -1), offset to the left of the travel direction]. Two-way: one
  // lane each way; one-way (the bake's fifth element, points in the direction of travel): both lanes along it, or one
  // down the middle of a narrow street
  // A kerb with a bus lane (the bake's bl: 1 the left of the points' direction, 2 the right) has it 1.6 m in from the
  // kerb (city.js paints it), and its general lane 3.2 m further in; a road too narrow for both has no bus lane here
  const busOff = (w) => w / 2 - 1.6;
  const hasBus = (s, b) => (s.bl & b) && busOff(s.w) >= 4.6;
  // (which kerb a lane [direction, offset] keeps to: its left, along the points or against them)
  const kerbOf = (s, sg, off) => (s.ow ? (off > 0 ? 1 : off < 0 ? 2 : 0) : sg > 0 ? 1 : 2);
  const lanes = (s) => (!s.ow ? [[1, laneOff(s.w)], [-1, laneOff(s.w)]] : s.w < 8 ? [[1, 0]] : [[1, laneOff(s.w)], [1, -laneOff(s.w)]])
    .map(([sg, off]) => (off && hasBus(s, kerbOf(s, sg, off)) ? [sg, Math.sign(off) * Math.min(Math.abs(off), busOff(s.w) - 3.2)] : [sg, off]));
  // the bus lanes, as lanes [direction, offset, true]
  const busLanes = (s) => (!s.ow ? [[1, 1], [-1, 2]] : [[1, 1], [1, 2]]).filter(([, b]) => hasBus(s, b)).map(([sg, b]) => [sg, (s.ow && b === 2 ? -1 : 1) * busOff(s.w), true]);
  // buses waiting at about a third of the stops, in the kerb lane, their doors at the pole
  let nBusStop = 0;
  const shelters = [];
  stops.forEach(([x, z, fl]) => {
    const ns = segsNear(x, z, 16, 2);
    if (!ns.length) return;
    const [s, t, , side] = ns[0];
    const sg = side >= 0 ? 1 : -1;
    // the heading with the stop on its left (along the segment if the stop is on its left): the shelter's frame, and the
    // buses' way on a two-way road; on a one-way street they run along it, in the lane on the stop's side
    const dx = s.dx * sg, dz = s.dz * sg;
    const px = s.ax + s.dx * t, pz = s.az + s.dz * t;
    // (the left of heading (dx, dz) is (dz, -dx))
    if ((fl & 1) && keep(x, z) && Math.hypot(x, z) < VEH_R) {
      // the shelter: behind the pole, its glass back away from the road
      const back = Math.max(s.w / 2 + 2.2, Math.hypot(x - px, z - pz) + 1.0);
      const sx = px + dz * back, sz = pz - dx * back;
      const ang = Math.atan2(-dz, dx);
      // (the shelter's +z is its back: turned so +x runs along the road and +z away from it)
      shelters.push([at(sx, 0, sz, ang, 1, 1, 1), new THREE.Color('#ffffff')]);
    }
    if (s.cls <= 2 && R() < 0.38) {
      // (in the bus lane, where that kerb has one)
      const off = hasBus(s, side >= 0 ? 1 : 2) ? busOff(s.w) : laneOff(s.w), hx = s.ow ? s.dx : dx, hz = s.ow ? s.dz : dz;
      // (dz, -dx) * off is the lane on the stop's side either way
      const bx = px + dz * off - hx * (kinds.bus.len / 2 - 1.2), bz = pz - dx * off - hz * (kinds.bus.len / 2 - 1.2);
      if (place('bus', bx, bz, hx, hz)) nBusStop++;
    }
  });
  // queues back from the traffic signals on the main roads, in each lane
  let nQueued = 0;
  signals.forEach(([x, z]) => {
    const ns = segsNear(x, z, 4, 1);
    const done = new Set();
    ns.forEach(([s, t]) => {
      if (done.has(s.ri)) return;
      done.add(s.ri);
      lanes(s).forEach(([sg, off]) => {
        if (R() > 0.55) return;
        const dx = s.dx * sg, dz = s.dz * sg;
        const px = s.ax + s.dx * t, pz = s.az + s.dz * t;
        let back = 3.2;
        const n = 1 + Math.floor(R() * R() * 5);
        for (let i = 0; i < n; i++) {
          const k = pick(s.cls === 0 ? 0.16 : 0.1), L = kinds[k].len;
          back += L / 2;
          // the queue follows the road back (along the segment the signal is on, then straight on)
          const cx = px - dx * back + dz * off, cz = pz - dz * back - dx * off;
          if (!place(k, cx, cz, dx, dz)) break;
          nQueued++;
          back += L / 2 + 1.6 + R() * 1.2;
        }
      });
    });
  });
  // the moving traffic: sparse at dawn, along the main roads' lanes. Each road is cut into straight runs (its points
  // within 0.8 m of the chord), and each lane of a run into the stretches free of the stopped vehicles (queues, buses
  // at stops), the campus and the edge of the scene. Along a stretch the traffic is a pattern of a few vehicles that
  // repeats every P metres (at most 160: a 200 m cell's bounds take in a vehicle's whole way), all at one speed: each
  // vehicle drives P metres and then its copy in the next P takes over where it left, so they only appear at the
  // stretch's start (a junction, the back of a queue) and leave at its end
  let nMoving = 0;
  const runs = [], booked = [];
  roads.forEach((rd) => {
    if (rd.cls > 1 || rd.br) return;
    const p = rd.pts;
    const off = (i0, i1, i) => { const [ax, az] = p[i0], [bx, bz] = p[i1], L = Math.hypot(bx - ax, bz - az) || 1; return Math.abs((p[i][0] - ax) * (bz - az) - (p[i][1] - az) * (bx - ax)) / L; };
    let i0 = 0;
    while (i0 < p.length - 1) {
      let i1 = i0 + 1;
      for (; i1 + 1 < p.length; i1++) { let ok = true; for (let i = i0 + 1; i <= i1; i++) if (off(i0, i1 + 1, i) > 0.8) { ok = false; break; } if (!ok) break; }
      const [ax, az] = p[i0], [bx, bz] = p[i1], L = Math.hypot(bx - ax, bz - az);
      if (L > 30) runs.push({ cls: rd.cls, w: rd.w, ow: rd.ow, bl: rd.bl || 0, ax, az, dx: (bx - ax) / L, dz: (bz - az) / L, L });
      i0 = i1;
    }
  });
  runs.forEach((s) => {
    [...lanes(s), ...busLanes(s)].forEach(([sg, off, bus]) => {
      const dx = s.dx * sg, dz = s.dz * sg;
      const x0 = (sg > 0 ? s.ax : s.ax + s.dx * s.L) + dz * off, z0 = (sg > 0 ? s.az : s.az + s.dz * s.L) - dx * off;
      // (along its centre line: the stopped vehicles in it take the cells it crosses)
      const free = (a) => { const x = x0 + dx * a, z = z0 + dz * a; return Math.hypot(x, z) < VEH_R && keep(x, z) && !cellsOf(x, z, dx, dz, 2.4, 0).some((c) => occ.has(c)); };
      const spans = [];
      let a0 = -1;
      for (let a = 2; a <= s.L - 2; a += 2) {
        if (free(a)) { if (a0 < 0) a0 = a; } else if (a0 >= 0) { spans.push([a0, a - 2]); a0 = -1; }
      }
      if (a0 >= 0) spans.push([a0, s.L - 2]);
      spans.forEach(([b0, b1]) => {
        // the vehicles' centres keep 5.5 m inside the stretch (half the longest)
        const F = b1 - b0 - 11;
        if (F < 24) return;
        // book the lane whole, for the parked cars (not for the other lanes: the cells are coarser than the gap between
        // two lanes on a slant, and crossing traffic at a junction is traffic)
        for (let a = b0; a <= b1; a += 1.5) cellsOf(x0 + dx * a, z0 + dz * a, dx, dz, 1.6, 0).forEach((c) => booked.push(c));
        const m = Math.ceil(F / 160), P = F / m;
        // (a bus lane: its buses and cabs, further apart and a little slower)
        const n = Math.max(1, Math.min(Math.floor(P / 15), Math.round(P / (bus ? 110 + R() * 120 : 40 + R() * 70))));
        const v = (bus ? 7 : s.cls === 0 ? 9.5 : 8) * (0.85 + R() * 0.3);
        const ph0 = R() * P;
        // the pattern: its vehicles, evenly spaced (15 m at least, centre to centre), the same in every P
        const pat = [];
        for (let i = 0; i < n; i++) {
          // (the buses keep to the bus lane, where that kerb has one)
          const k = bus ? (R() < 0.7 ? 'bus' : 'cab') : hasBus(s, kerbOf(s, sg, off)) ? pickNoBus() : pick(s.cls === 0 ? 0.16 : 0.08), K = kinds[k];
          pat.push({ k, len: K.len * (0.96 + R() * 0.08), col: K.col(), taxi: R() < 0.6, ph: (ph0 + (i * P) / n) % P });
        }
        for (let j = 0; j < m; j++) {
          const a = b0 + 5.5 + j * P;
          pat.forEach((q) => { if (place(q.k, x0 + dx * a, z0 + dz * a, dx, dz, true, [v, P, q.ph], q.len, q.col, q.taxi)) nMoving++; });
        }
      });
    });
  });
  booked.forEach((c) => occ.add(c));
  // parked along the kerbs of the side streets near the campus (no lights)
  const PARK_R = mobile ? 330 : 520;
  let nParked = 0;
  segs.forEach((s) => {
    if (s.cls !== 2 || s.w < 6.5) return;
    const mx = (s.ax + s.bx) / 2, mz = (s.az + s.bz) / 2;
    if (Math.hypot(mx, mz) > PARK_R + s.L) return;
    [1, -1].forEach((sg) => {
      const off = s.w / 2 - 1.15;
      for (let a = 6 + R() * 4; a < s.L - 6; a += 5.4 + R() * 1.4) {
        if (R() > 0.55) continue;
        const x = s.ax + s.dx * a + s.dz * off * sg, z = s.az + s.dz * a - s.dx * off * sg;
        if (Math.hypot(x, z) > PARK_R) continue;
        // parked facing the way the traffic on that side runs (on a one-way street, its way)
        const k = R() < 0.1 ? 'van' : R() < 0.08 ? 'cab' : 'car', hs = s.ow ? 1 : sg;
        if (place(k, x, z, s.dx * hs, s.dz * hs, false)) nParked++;
      }
    });
  });
  // ---------------------------------------------------------------- the families
  const car = carGeos(), bus = busGeos(), sh = shelterGeos();
  // (the glows have the haze, and move with the traffic: atmo.js)
  const glow = (c) => atmo(new THREE.MeshBasicMaterial({ color: c }));
  // an octahedron on its 6 corners (the glows are unlit: no normals)
  const oct = new THREE.BufferGeometry();
  oct.setAttribute('position', new THREE.Float32BufferAttribute([1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1], 3));
  oct.setIndex([0, 2, 4, 0, 4, 3, 0, 3, 5, 0, 5, 2, 1, 4, 2, 1, 3, 4, 1, 5, 3, 1, 2, 5]);
  oct.computeBoundingSphere();
  const paint = plainMaterial({ roughness: 0.42, metalness: 0.2 }, 'city-veh');
  const glass = plainMaterial({ roughness: 0.08, metalness: 0.1 }, 'city-vglass');
  // the buses run lit at dawn: their decks glow through the glass
  const busGlass = plainMaterial({ roughness: 0.1, metalness: 0.1, emissive: '#ffb470', emissiveIntensity: 0.045 }, 'city-vglass');
  const iron = plainMaterial({ roughness: 0.55, metalness: 0.3, color: '#26292b' }, 'city-lamp');
  const steel = plainMaterial({ roughness: 0.5, metalness: 0.4, color: '#7a7e82' }, 'city-column');
  // (the lamp heads from 450 m, the columns from 300 m: under a pixel wide there; vehicles drawn out to 900 m)
  const VF = mobile ? 520 : 900;
  const fams = [
    { key: 'heritage', geo: heritageGeo(), mat: iron, list: heritage, far: 320 },
    { key: 'column', geo: columnGeo(), mat: steel, list: column, far: 420 },
    { key: 'bus', geo: bus.body, mat: paint, list: busB, far: VF },
    { key: 'busglass', geo: bus.glass, mat: busGlass, list: busG, far: VF },
    { key: 'car', geo: car.body, mat: paint, list: carB, far: VF * 0.8 },
    { key: 'carglass', geo: car.glass, mat: glass, list: carG, far: VF * 0.8 },
    { key: 'shelter', geo: sh.frame, mat: steel, list: shelters, far: 450 },
    { key: 'shglass', geo: sh.glass, mat: glass, list: shelters.map(([m]) => [m, new THREE.Color('#5d6a70')]), far: 450 },
    // the glows, warm (lanterns, headlamps, TAXI signs), cool (the main roads' LED heads) and red (tail lamps): one
    // family, their colours per instance, so one draw call, not three
    { key: 'glow', geo: oct, mat: glow(new THREE.Color(1, 1, 1)), list: [
      ...warmGlow.map(([m, , mv]) => [m, new THREE.Color(3.4, 2.5, 1.5), mv]),
      ...coolGlow.map(([m, , mv]) => [m, new THREE.Color(2.4, 2.6, 3.0), mv]),
      ...redGlow.map(([m, , mv]) => [m, new THREE.Color(5.0, 0.3, 0.15), mv]),
    ], far: 600 },
  ];
  // (the plain families carry a colour each, so they share the chimneys' program: instancing with colours. Nothing
  // here casts a shadow)
  fams.forEach((f) => { f.cast = false; });
  return { fams, log: { lamps: heritage.length + column.length, vehicles: nVeh, moving: nMoving, atStops: nBusStop, queued: nQueued, parked: nParked, shelters: shelters.length } };
}
