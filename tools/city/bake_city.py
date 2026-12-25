#!/usr/bin/env python3
"""Bake the raw OpenStreetMap downloads (tools/city/raw/*.json.gz) into the compact city files the intro loads
(site/assets/city/<site>.json).

Frame: metres, +x = "north" along the campus axis, +z = "east", y up, matching ucl.js / imperial.js:
  ucl       origin at the Portico, Gower Street turned onto the +x axis and centred at z = 115
  imperial  origin at the Queen's Tower, true north = +x

Coordinates are written as integer decimetres. Map data (c) OpenStreetMap contributors, ODbL.
"""
import gzip, json, math, os, re, sys, zlib

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, 'raw')
OUT = os.path.join(HERE, '..', '..', 'site', 'assets', 'city')
os.makedirs(OUT, exist_ok=True)
R_EARTH = 6378137.0
DETAIL = 1500.0  # matches MAP_HALF in web/components/intro/shaders.js

# per site: download centre (also the fallback origin), the named building the origin sits on, and the rectangles
# (x0, x1, z0, z1 in the site frame) left clear for the hand-built campus model
SITES = {
    'ucl': {'centre': (51.5246, -0.1339)},  # frame from Gower Street and the Wilkins Building, see bake()
    'imperial': {'centre': (51.49825, -0.17676), 'anchor': ["Queen's Tower"], 'keep_out': [(-26, 210, -183, 199)]},
    # Queen Mary (Mile End) and LSE (Aldwych): origins on the Queens' Building and the Old Building. Add keep_out
    # rectangles once their hand-built campus models exist.
    'qmul': {'centre': (51.52395, -0.04018), 'anchor': ["Queens' Building", 'Queens Building'], 'keep_out': []},
    'lse': {'centre': (51.51432, -0.11655), 'anchor': ['Old Building'], 'keep_out': []},
    # King's College London (Strand): the origin on the King's Building (unnamed in the map, so its footprint's
    # centre). The Strand lies inside LSE's extract, so King's reads LSE's raw files (raw)
    'kcl': {'centre': (51.51153, -0.11606), 'anchor': ["King's Building"], 'keep_out': [], 'raw': 'lse'},
}
RAW_OF = lambda site: SITES.get(site, {}).get('raw', site)
# street furniture from the map's nodes (city.js): bus stops (bs: x, z, flags 1 shelter, 2 lit) and traffic signals (tl:
# x, z), within STREET_R of the origin, where the street scene is drawn (vehicles queue back from the signals, buses
# wait at the stops)
STREET_NODES = ('bus_stop', 'traffic_signals')
STREET_R = 1300.0


def load(name):
    """Overpass JSON (fetch_city.py) or osmium GeoJSON-seq (fetch-city-pbf.yml), as Overpass-style elements."""
    p = os.path.join(RAW, f'{name}.json.gz')
    if os.path.exists(p):
        with gzip.open(p) as f:
            els = json.load(f)['elements']
        # the Overpass snapshot has no shop nodes, bus stops or traffic signals: take those from the monthly extract
        if os.path.exists(os.path.join(RAW, f'{name}.geojsonseq.gz')):
            have = {(round(e['lat'], 6), round(e['lon'], 6)) for e in els if e['type'] == 'node'}
            for e in load_seq(name):
                if e['type'] == 'node' and (shop_kind(e['tags']) is not None or e['tags'].get('highway') in STREET_NODES) and (round(e['lat'], 6), round(e['lon'], 6)) not in have:
                    els.append(e)
        return els
    return load_seq(name)


def load_seq(name):
    p = os.path.join(RAW, f'{name}.geojsonseq.gz')
    if not os.path.exists(p):
        raise FileNotFoundError(p)
    els = []
    g = lambda ring: [{'lat': c[1], 'lon': c[0]} for c in ring]
    with gzip.open(p, 'rt') as f:
        for line in f:
            line = line.strip().lstrip('\x1e')
            if not line:
                continue
            ft = json.loads(line)
            t = {k: v for k, v in ft.get('properties', {}).items() if not k.startswith('@')}
            pid = ft.get('properties', {}).get('@id') or ft.get('id')
            src = ft.get('properties', {}).get('@type', 'way')
            geo = ft.get('geometry') or {}
            typ, co = geo.get('type'), geo.get('coordinates')
            eid = int(re.sub(r'\D', '', str(pid)) or 0) + (0 if src == 'way' else 10 ** 12)
            if typ == 'LineString' and co and co[0] == co[-1] and any(k in t for k in ('building', 'building:part', 'landuse', 'leisure', 'natural', 'amenity', 'water')) and 'highway' not in t and 'barrier' not in t:
                continue  # the polygon export of the same closed way carries it
            if typ == 'Point':
                els.append({'type': 'node', 'id': eid, 'lat': co[1], 'lon': co[0], 'tags': t})
            elif typ == 'LineString':
                els.append({'type': 'way', 'id': eid, 'geometry': g(co), 'tags': t})
            elif typ in ('Polygon', 'MultiPolygon'):
                polys = [co] if typ == 'Polygon' else co
                if src == 'way' and len(polys) == 1 and len(polys[0]) == 1:
                    els.append({'type': 'way', 'id': eid, 'geometry': g(polys[0][0]), 'tags': t})
                else:
                    mem = []
                    for poly in polys:
                        mem.append({'type': 'way', 'role': 'outer', 'geometry': g(poly[0])})
                        mem += [{'type': 'way', 'role': 'inner', 'geometry': g(h)} for h in poly[1:]]
                    els.append({'type': 'relation', 'id': eid, 'members': mem, 'tags': t})
    return els


def num(v):
    if v is None:
        return None
    m = re.match(r'^\s*(-?\d+(?:\.\d+)?)\s*(m|ft|\')?', str(v).replace(',', '.'))
    if not m:
        return None
    x = float(m.group(1))
    if m.group(2) in ('ft', "'"):
        x *= 0.3048
    return x


def h32(s):
    return zlib.crc32(str(s).encode()) / 4294967296.0


class Frame:
    def __init__(self, lat0, lon0, rot=0.0, dx=0.0, dz=0.0):
        self.lat0, self.lon0, self.rot, self.dx, self.dz = lat0, lon0, rot, dx, dz
        self.kx = math.cos(math.radians(lat0)) * math.pi / 180 * R_EARTH
        self.ky = math.pi / 180 * R_EARTH

    def enu(self, lat, lon):
        return ((lon - self.lon0) * self.kx, (lat - self.lat0) * self.ky)

    def __call__(self, lat, lon):
        e, n = self.enu(lat, lon)
        c, s = math.cos(self.rot), math.sin(self.rot)
        # axis d = (sin rot, cos rot) in (E, N) becomes +x; its clockwise normal becomes +z
        x = e * s + n * c
        z = e * c - n * s
        return (x - self.dx, z - self.dz)


def ring_pts(geom, fr):
    return [fr(p['lat'], p['lon']) for p in geom if p]


def area(r):
    a = 0.0
    for i in range(len(r)):
        x0, z0 = r[i]
        x1, z1 = r[(i + 1) % len(r)]
        a += x0 * z1 - x1 * z0
    return a / 2


def centroid(r):
    xs = [p[0] for p in r]
    zs = [p[1] for p in r]
    return (sum(xs) / len(xs), sum(zs) / len(zs))


def dp(pts, eps):
    if len(pts) < 3:
        return pts
    (x0, z0), (x1, z1) = pts[0], pts[-1]
    dx, dz = x1 - x0, z1 - z0
    L = math.hypot(dx, dz) or 1e-9
    best, bi = 0.0, 0
    for i in range(1, len(pts) - 1):
        d = abs((pts[i][0] - x0) * dz - (pts[i][1] - z0) * dx) / L
        if d > best:
            best, bi = d, i
    if best > eps:
        return dp(pts[:bi + 1], eps)[:-1] + dp(pts[bi:], eps)
    return [pts[0], pts[-1]]


def clean_ring(r, eps=0.25):
    if len(r) > 1 and r[0] == r[-1]:
        r = r[:-1]
    if len(r) < 3:
        return None
    # simplify as a closed ring: split at the farthest point from the first
    far = max(range(len(r)), key=lambda i: (r[i][0] - r[0][0]) ** 2 + (r[i][1] - r[0][1]) ** 2)
    a = dp(r[:far + 1], eps)
    b = dp(r[far:] + [r[0]], eps)
    out = a[:-1] + b[:-1]
    if len(out) < 3 or abs(area(out)) < 4:
        return None
    return out


def q(v):
    return int(round(v * 10))


def flat(r):
    o = []
    for x, z in r:
        o += [q(x), q(z)]
    return o


def pip(x, z, r):
    ins = False
    j = len(r) - 1
    for i in range(len(r)):
        xi, zi = r[i]
        xj, zj = r[j]
        if (zi > z) != (zj > z) and x < (xj - xi) * (z - zi) / (zj - zi + 1e-12) + xi:
            ins = not ins
        j = i
    return ins


def rings_of(el, fr):
    """[(outer, [inners])] for a way or multipolygon relation"""
    if el['type'] == 'way':
        g = el.get('geometry')
        return [(ring_pts(g, fr), [])] if g else []
    outers, inners = [], []
    # stitch member ways into rings
    for role in ('outer', 'inner'):
        segs = [ring_pts(m['geometry'], fr) for m in el.get('members', []) if m.get('type') == 'way' and m.get('role', 'outer') in ((role,) if role == 'inner' else ('outer', '')) and m.get('geometry')]
        rings = []
        while segs:
            cur = segs.pop(0)
            changed = True
            while cur[0] != cur[-1] and changed:
                changed = False
                for i, s in enumerate(segs):
                    if s[0] == cur[-1]:
                        cur += s[1:]
                    elif s[-1] == cur[-1]:
                        cur += s[::-1][1:]
                    elif s[-1] == cur[0]:
                        cur = s + cur[1:]
                    elif s[0] == cur[0]:
                        cur = s[::-1] + cur[1:]
                    else:
                        continue
                    segs.pop(i)
                    changed = True
                    break
            rings.append(cur)
        (outers if role == 'outer' else inners).extend(rings)
    res = []
    for o in outers:
        hs = [i for i in inners if len(i) > 2 and pip(*i[0], o)]
        res.append((o, hs))
    return res


# ---------------------------------------------------------------------- the Thames and its bridges
RIVER_R = 12500.0  # metres around the site: the river polygons are clipped to this square
# Thames bridges by name: (style, spans, paint, deck height above the water)
#   style 0 masonry or concrete arches (solid spandrels), 1 painted iron arches (open spandrels),
#   2 beams or girders on piers, 3 suspension (towers and chains), 4 Tower Bridge (towers, walkways)
BRIDGE_R = 5000.0  # metres from the site: bridges further off are left out
BRIDGE_STYLE = {
    'Waterloo Bridge': (0, 5, '#d7d1c3', 8.0),
    'Westminster Bridge': (1, 7, '#3e6a56', 6.5),
    'Vauxhall Bridge': (1, 5, '#8d2b24', 7.0),
    'Lambeth Bridge': (1, 5, '#97302a', 7.0),
    'Blackfriars Bridge': (1, 5, '#8a2a25', 7.0),
    'Southwark Bridge': (1, 3, '#55704f', 7.5),
    'Battersea Bridge': (1, 5, '#3f5b4b', 6.5),
    'Grosvenor Bridge': (1, 4, '#6b6f72', 7.5),
    'London Bridge': (2, 3, '#a3a19a', 8.0),
    'Hungerford Bridge': (2, 9, '#4f5458', 7.5),
    'Golden Jubilee Bridge': (2, 9, '#e3e3df', 7.8),
    'Golden Jubilee Bridges': (2, 9, '#e3e3df', 7.8),
    'Millennium Bridge': (2, 3, '#c5c9ca', 7.0),
    'Blackfriars Railway Bridge': (2, 5, '#6c6f71', 8.0),
    'Cannon Street Railway Bridge': (2, 5, '#4f5b5d', 8.0),
    'Chelsea Bridge': (3, 3, '#e6e2d8', 7.0),
    'Albert Bridge': (3, 3, '#cfa9a2', 6.5),
    'Tower Bridge': (4, 3, '#7ea6c9', 9.0),
}


def clip_box(ring, R):
    """Sutherland-Hodgman: the ring clipped to |x|, |z| <= R"""
    pts = list(ring)
    for axis in (0, 1):
        for sgn in (1, -1):
            if not pts:
                return []
            out = []
            for i in range(len(pts)):
                a, b = pts[i - 1], pts[i]
                ia, ib = a[axis] * sgn <= R, b[axis] * sgn <= R
                if ia != ib:
                    t = (sgn * R - a[axis]) / (b[axis] - a[axis])
                    out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
                if ib:
                    out.append(b)
            pts = out
    return pts


def hull(pts):
    p = sorted(set(pts))
    if len(p) < 3:
        return p
    cr = lambda o, a, b: (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, hi = [], []
    for q_ in p:
        while len(lo) >= 2 and cr(lo[-2], lo[-1], q_) <= 0:
            lo.pop()
        lo.append(q_)
    for q_ in reversed(p):
        while len(hi) >= 2 and cr(hi[-2], hi[-1], q_) <= 0:
            hi.pop()
        hi.append(q_)
    return lo[:-1] + hi[:-1]


def min_rect(ring):
    """the smallest rectangle round a ring: (cx, cz, angle of the long side, length, width)"""
    h = hull(ring)
    best = None
    for i in range(len(h)):
        a, b = h[i], h[(i + 1) % len(h)]
        ang = math.atan2(b[1] - a[1], b[0] - a[0])
        c, s = math.cos(ang), math.sin(ang)
        us = [p[0] * c + p[1] * s for p in h]
        vs = [-p[0] * s + p[1] * c for p in h]
        ar = (max(us) - min(us)) * (max(vs) - min(vs))
        if best is None or ar < best[0]:
            best = (ar, ang, min(us), max(us), min(vs), max(vs))
    _, ang, u0, u1, v0, v1 = best
    c, s = math.cos(ang), math.sin(ang)
    if v1 - v0 > u1 - u0:  # keep the angle along the long side
        ang += math.pi / 2
        u0, u1, v0, v1 = v0, v1, -u1, -u0
        c, s = math.cos(ang), math.sin(ang)
    uc, vc = (u0 + u1) / 2, (v0 + v1) / 2
    return (uc * c - vc * s, uc * s + vc * c, ang, u1 - u0, v1 - v0)


def river_water(fr):
    """the river surfaces (OSM water=river: the Thames, the Lea) from the skyline extract, in the site frame,
    clipped to RIVER_R: [(outer, [holes])]"""
    try:
        sk = load_seq('skyline')
    except FileNotFoundError:
        return []
    polys = []
    for el in sk:
        t = el.get('tags', {})
        if t.get('water') != 'river':
            continue
        for outer, inners in rings_of(el, fr):
            o = clean_ring(outer, 2.5)
            if not o or abs(area(o)) < 20000:
                continue
            o = clip_box(o, RIVER_R)
            if len(o) < 3 or abs(area(o)) < 20000:
                continue
            hs = []
            for hr in inners:
                hh = clean_ring(hr, 2.5)
                hh = clip_box(hh, RIVER_R) if hh and abs(area(hh)) > 1500 else None
                if hh and len(hh) >= 3:
                    hs.append(hh)
            polys.append((o, hs))
    return polys


OUTER_DOCK_R = 7000.0  # metres: the docks and basins beyond the map are kept out to this square


RV_FAR, RV_EPS = 4000.0, 7.0  # metres: beyond RV_FAR the river's banks are thinned to RV_EPS (under a pixel there)


def _cross(a, b, c, d):
    o = lambda p, q, r: (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    return o(a, b, c) * o(a, b, d) < 0 and o(c, d, a) * o(c, d, b) < 0


def thin_far(water):
    """the river's outlines with each run of points beyond RV_FAR simplified (Douglas-Peucker, RV_EPS). A run whose
    thinned segments cross any other bank (thinned or not) is put back whole, until none do: [(outer, [holes])]"""
    # on the decimetre grid the JSON keeps, so the crossing checks see what city.js will
    water = [([(q(x) / 10, q(z) / 10) for x, z in o], [[(q(x) / 10, q(z) / 10) for x, z in h] for h in hs]) for o, hs in water]
    rings = [r for o, hs in water for r in [o] + hs]
    # only wide water (mean width 2A/P over 60 m: the Thames' reaches): a creek's banks are too close to thin safely
    wide = []
    for o, hs in water:
        per = sum(math.hypot(o[i][0] - o[i - 1][0], o[i][1] - o[i - 1][1]) for i in range(len(o)))
        wide += [2 * abs(area(o)) / (per or 1) > 60] * (1 + len(hs))
    # per ring: its runs, each (original points, thinned points or None for a near run)
    runs = []
    for r, wd in zip(rings, wide):
        n = len(r)
        far = [wd and math.hypot(x, z) > RV_FAR for x, z in r]
        if not any(far) or all(far):
            runs.append([[list(r), None]])
            continue
        s0 = far.index(False)
        rr, cur, cf = [], [], None
        for j in range(n):
            i = (s0 + j) % n
            if cf is None or far[i] != cf:
                if cur:
                    rr.append([cur, None])
                cur, cf = [], far[i]
            cur.append(r[i])
        rr.append([cur, None])
        for run in rr:
            if math.hypot(*run[0][0]) > RV_FAR and len(run[0]) >= 3:
                t = dp(run[0], RV_EPS)
                if len(t) < len(run[0]):
                    run[1] = t
        runs.append(rr)
    pts_of = lambda rr: [q for run in rr for q in (run[1] if run[1] is not None else run[0])]
    for _ in range(40):
        split = []
        geo = [pts_of(rr) for rr in runs]
        segs = [(g[i], g[(i + 1) % len(g)]) for g in geo for i in range(len(g))]
        bad = 0
        for k, rr in enumerate(runs):
            g = geo[k]
            for ri, run in enumerate(rr):
                if run[1] is None:
                    continue
                # the thinned chain, with the bank points either side of it
                start = g.index(run[1][0])
                m = len(run[1])
                chain = [g[(start - 1) % len(g)]] + run[1] + [g[(start + m) % len(g)]]
                # the old segments it replaces (its original points, between the same two bank points) are left out
                old = {tuple(q) for q in run[0]}
                hit = False
                for a, b in zip(chain, chain[1:]):
                    for c, d in segs:
                        if (tuple(c) in old and tuple(d) in old) or (c == a and d == b):
                            continue
                        if max(a[0], b[0]) < min(c[0], d[0]) or max(c[0], d[0]) < min(a[0], b[0]) or max(a[1], b[1]) < min(c[1], d[1]) or max(c[1], d[1]) < min(a[1], b[1]):
                            continue
                        if _cross(a, b, c, d):
                            hit = True
                            break
                    if hit:
                        break
                # and against itself (Douglas-Peucker can fold a squiggly channel over itself)
                cs = list(zip(chain, chain[1:]))
                for i in range(len(cs)):
                    for j in range(i + 2, len(cs)):
                        if hit or _cross(cs[i][0], cs[i][1], cs[j][0], cs[j][1]):
                            hit = True
                            break
                if hit:
                    run[1] = None
                    bad += 1
                    # a long run is split in two and each half thinned again; a short one stays whole
                    if len(run[0]) >= 12:
                        h = len(run[0]) // 2
                        split.append((k, ri, [[run[0][:h + 1], None], [run[0][h + 1:], None]]))
        for k, ri, halves in sorted(split, key=lambda t: -t[1]):
            for hv in halves:
                if len(hv[0]) >= 3:
                    t = dp(hv[0], RV_EPS)
                    if len(t) < len(hv[0]):
                        hv[1] = t
            runs[k][ri:ri + 1] = halves
        if not bad:
            break
    else:
        return water  # never settled: keep the full outlines
    out = [pts_of(rr) for rr in runs]
    res, k = [], 0
    for o, hs in water:
        res.append((out[k], out[k + 1:k + 1 + len(hs)]))
        k += 1 + len(hs)
    return res


def is_dock(t):
    """impounded water: docks, harbours, marinas and the named dock and canal basins (Limehouse Basin and City Road
    Basin are mapped as canal water; not fountains, ponds or the canals' narrow runs)"""
    if t.get('water') in ('dock', 'harbour', 'marina') or t.get('waterway') == 'dock':
        return True
    if t.get('leisure') == 'marina' and (t.get('natural') == 'water' or 'water' in t):
        return True
    nm = t.get('name', '')
    return t.get('water') in ('basin', 'canal') and ('Basin' in nm or 'Dock' in nm) and 'Fountain' not in nm


def outer_docks(fr):
    """the docks and basins beyond the detail map (West India and Millwall Docks, Limehouse and Shadwell basins, St
    Katharine Docks, City Road and Paddington basins...) from the skyline extract, in the site frame: [(outer, [holes])].
    Only those wholly outside the map (with a margin): the map's own docks come from the site's extract (dk)."""
    try:
        sk = load_seq('skyline')
    except FileNotFoundError:
        return []
    polys, seen = [], set()
    for el in sk:
        t = el.get('tags', {})
        if not is_dock(t) or 'building' in t:
            continue
        for outer, inners in rings_of(el, fr):
            o = clean_ring(outer, 5.0)
            if not o or len(o) < 3 or abs(area(o)) < 2500:
                continue
            xs, zs = [p[0] for p in o], [p[1] for p in o]
            if min(xs) < DETAIL + 25 and max(xs) > -DETAIL - 25 and min(zs) < DETAIL + 25 and max(zs) > -DETAIL - 25:
                continue
            if min(xs) > OUTER_DOCK_R or max(xs) < -OUTER_DOCK_R or min(zs) > OUTER_DOCK_R or max(zs) < -OUTER_DOCK_R:
                continue
            o = clip_box(o, OUTER_DOCK_R)
            if len(o) < 3 or abs(area(o)) < 2500:
                continue
            key = (round(centroid(o)[0] / 5), round(centroid(o)[1] / 5))
            if key in seen:
                continue
            seen.add(key)
            hs = []
            for hr in inners:
                hh = clean_ring(hr, 5.0)
                if hh and len(hh) >= 3 and abs(area(hh)) > 200:
                    hs.append(hh)
            polys.append((o, hs))
    return polys


PIER_R = 4600.0  # metres from the site: the boats are moored out to 4 km (bridges.js), so piers beyond are left out


def river_piers(fr, water):
    """the river's piers, pontoons, jetties and mapped moorings (OSM man_made=pier|jetty, mooring=*) from the skyline
    extract, for the boats moored at them. Each: [flags, ...] (decimetres)
      a pontoon or pier outline (flags & 1 == 0): [flags, cx, cz, angle (mrad), length, width, bank x, bank z, x0, z0,
        ...]: the smallest rectangle round its points over the water, the nearest point of the bank (where the brow
        lands), and its outline (anticlockwise);
      a line (flags & 1): [flags, x0, z0, x1, z1, ...]: a pier mapped as a line, or a line of moorings along a bank.
    flags: 1 a line, 2 floating, 4 moorings (houseboats), 8 a passenger pier (the river buses), 16 no mooring,
    32 Tower Millennium Pier (its glazed roof, bridges.js)"""
    try:
        sk = load_seq('skyline')
    except FileNotFoundError:
        return []
    rings = [r for o, hs in water for r in [o] + hs]
    boxes = [(min(x for x, _ in o), max(x for x, _ in o), min(z for _, z in o), max(z for _, z in o), o, hs) for o, hs in water]

    def wet(x, z):
        return any(x0 <= x <= x1 and z0 <= z <= z1 and pip(x, z, o) and not any(pip(x, z, hh) for hh in hs) for x0, x1, z0, z1, o, hs in boxes)

    def bank(x, z, R=150.0):
        best = (1e9, None)
        for r in rings:
            for i in range(len(r)):
                a, b = r[i - 1], r[i]
                if min(a[0], b[0]) > x + R or max(a[0], b[0]) < x - R or min(a[1], b[1]) > z + R or max(a[1], b[1]) < z - R:
                    continue
                dx, dz = b[0] - a[0], b[1] - a[1]
                L2 = dx * dx + dz * dz or 1e-9
                u = max(0.0, min(1.0, ((x - a[0]) * dx + (z - a[1]) * dz) / L2))
                px, pz = a[0] + dx * u, a[1] + dz * u
                d = math.hypot(x - px, z - pz)
                if d < best[0]:
                    best = (d, (px, pz))
        return best

    out, seen = [], set()
    for el in sk:
        t = el.get('tags', {})
        mm = t.get('man_made')
        if el['type'] == 'node' or not (mm in ('pier', 'jetty') or 'mooring' in t) or 'building' in t:
            continue
        nm = t.get('name', '')
        moor = t.get('mooring')
        for o, _ in rings_of(el, fr):
            if len(o) < 2:
                continue
            cx, cz = centroid(o)
            if math.hypot(cx, cz) > PIER_R:
                continue
            closed = len(o) > 3 and o[0] == o[-1]
            pts = o[:-1] if closed else o
            wp = [p for p in pts if wet(*p)]
            line = not closed
            fl = (1 if line else 0) | (16 if moor == 'no' else 0)
            # the Thames is tidal (about 7 m at London Bridge): its piers are pontoons that rise and fall, but for the
            # jetties on piles and those mapped floating=no
            if t.get('floating') == 'yes' or (t.get('floating') != 'no' and 'Jetty' not in nm and mm != 'jetty'):
                fl |= 2
            if moor in ('yes', 'private', 'guest') or 'Moorings' in nm or 'Wharf' in nm and line or (t.get('floating') == 'yes' and not nm and not line):
                fl |= 4
            if line:
                ln = dp(pts, 0.4)
                L = sum(math.hypot(ln[i][0] - ln[i - 1][0], ln[i][1] - ln[i - 1][1]) for i in range(1, len(ln)))
                if L < 6:
                    continue
                # over the water, or (moorings) along a bank
                if len(wp) * 2 < len(pts) and not (fl & 4 and bank(*ln[len(ln) // 2])[0] < 25):
                    continue
                key = (1, round(cx / 3), round(cz / 3))
                if key in seen:
                    continue
                seen.add(key)
                out.append([fl] + flat(ln))
                continue
            if len(wp) * 10 < len(pts) * 3 or len(wp) < 3:
                continue
            mx, mz, ang, L, W = min_rect(wp)
            if W > 40 and len(wp) >= 4 and nm and mm == 'pier':
                # a named pier whose outline takes in its access bridge (Tower Millennium Pier, the London Eye's
                # Waterloo Pier, Wapping Pier: a T): the pontoon is the points within 15 m of the outline's longest side
                i = max(range(len(pts)), key=lambda j: math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]))
                (ax, az), (bx, bz) = pts[i - 1], pts[i]
                el_ = math.hypot(bx - ax, bz - az) or 1.0
                near_ = [p for p in wp if abs((p[0] - ax) * (bz - az) - (p[1] - az) * (bx - ax)) / el_ <= 15]
                if len(near_) >= 3:
                    mx, mz, ang, L, W = min_rect(near_)
            if L < 4 or W < 1.5 or W > 40 or L > 400:
                continue
            if mm == 'pier' and 'Pier' in nm and L * 2 + W * 2 >= 70 and 'Jetty' not in nm:
                fl |= 8
            if nm == 'Tower Millennium Pier':
                fl |= 32
            key = (0, round(mx / 3), round(mz / 3))
            if key in seen:
                continue
            seen.add(key)
            d, bp = bank(mx, mz)
            if bp is None:
                bp = (mx, mz)
            ring = clean_ring(pts, 0.3) or pts
            if area(ring) < 0:
                ring = ring[::-1]
            out.append([fl, q(mx), q(mz), int(round(ang * 1000)), q(L), q(W), q(bp[0]), q(bp[1])] + flat(ring))
    return out


FORE_R = 4000.0  # metres from the site: the foreshore beyond is under a pixel wide


def foreshore_kind(t):
    """the Thames' foreshore as mapped (natural=beach|shingle|sand|mud, wetland=tidalflat): 1 sand, 2 shingle or
    gravel, 3 mud; 0 not foreshore"""
    n, w, s = t.get('natural'), t.get('wetland'), t.get('surface', '')
    if n not in ('beach', 'shingle', 'sand', 'mud', 'shoal', 'wetland') or (n == 'wetland' and w != 'tidalflat'):
        return 0
    if n == 'mud' or s == 'mud':
        return 3
    if n == 'shingle' or s in ('gravel', 'shingle', 'pebblestone', 'pebbles', 'stones', 'fine_gravel'):
        return 2
    return 1


def river_foreshore(els, fr, water):
    """the beaches and tidal flats below the river walls (Bankside, Queenhithe, the Isle of Dogs), from the site's own
    extract and, beyond it, the skyline extract (Battersea, Nine Elms, Rotherhithe, Greenwich...), where they lie on
    the mapped river: [kind, x0, z0, x1, z1, ...] (decimetres, anticlockwise)"""
    try:
        sk = [el for el in load_seq('skyline') if foreshore_kind(el.get('tags', {}))]
    except FileNotFoundError:
        sk = []
    # the site's own first, so a beach in both is taken from the site's (its outline in full detail)
    els = [el for el in els if foreshore_kind(el.get('tags', {}))] + sk
    boxes = [(min(x for x, _ in o), max(x for x, _ in o), min(z for _, z in o), max(z for _, z in o), o, hs) for o, hs in water]

    def wet(x, z):
        return any(x0 <= x <= x1 and z0 <= z <= z1 and pip(x, z, o) and not any(pip(x, z, hh) for hh in hs) for x0, x1, z0, z1, o, hs in boxes)

    out, seen = [], set()
    for el in els:
        t = el.get('tags', {})
        k = foreshore_kind(t)
        if not k or el['type'] == 'node' or 'building' in t:
            continue
        for o, _ in rings_of(el, fr):
            ring = clean_ring(o, 0.4)
            if not ring or abs(area(ring)) < 20:
                continue
            cx, cz = centroid(ring)
            # (the same beach from both extracts: within 2 m)
            if math.hypot(cx, cz) > FORE_R or any(abs(cx - sx) < 2 and abs(cz - sz) < 2 for sx, sz in seen):
                continue
            # beyond 1.2 km a pixel is a metre or more: simplify to about half a pixel (2 m at 4 km)
            far = math.hypot(cx, cz)
            if far > 1200:
                ring = clean_ring(o, max(0.4, (far - 800) / 1600)) or ring
            # on the river as mapped: a park's sandpit is not, nor a beach beside a pond
            if sum(1 for p in ring if wet(*p)) * 2 < len(ring) and not wet(cx, cz):
                continue
            seen.add((cx, cz))
            if area(ring) < 0:
                ring = ring[::-1]
            out.append([k] + flat(ring))
    return out


def lock_gates(els, fr, site=None):
    """the canals' lock gates (OSM waterway=lock_gate: nodes on the canal's line, or ways drawn across it), within the
    map: [x, z, ang] each (decimetres; ang the canal's direction there, milliradians, pointing downstream: OpenStreetMap
    draws waterways the way they flow, so the canal line's own direction at the gate). bridges.js finds the walls each
    side and hangs a pair of mitre gates between them, mitred upstream, with their balance beams out over the towpath."""
    # UCL's map is the Overpass snapshot, which has no lock gates or canal lines: take those from the monthly extract
    if site and os.path.exists(os.path.join(RAW, f'{RAW_OF(site)}.json.gz')):
        have = {el['id'] for el in els}
        try:
            els = els + [el for el in load_seq(RAW_OF(site)) if el['id'] not in have and el.get('tags', {}).get('waterway') in ('lock_gate', 'canal', 'lock')]
        except FileNotFoundError:
            pass
    lines, out = [], []
    for el in els:
        t = el.get('tags', {})
        if el['type'] == 'way' and el.get('geometry') and t.get('waterway') in ('canal', 'river', 'lock') or t.get('lock') == 'yes' and el['type'] == 'way' and el.get('geometry'):
            lines.append(ring_pts(el['geometry'], fr))
    lim = DETAIL + 100

    def along(x, z):
        # the direction of the nearest canal line within 10 m, or None
        best, ang = 10.0, None
        for pts in lines:
            for (ax, az), (bx, bz) in zip(pts, pts[1:]):
                if min(ax, bx) > x + best or max(ax, bx) < x - best or min(az, bz) > z + best or max(az, bz) < z - best:
                    continue
                dx, dz = bx - ax, bz - az
                L2 = dx * dx + dz * dz
                if L2 < 1e-6:
                    continue
                u = max(0.0, min(1.0, ((x - ax) * dx + (z - az) * dz) / L2))
                d = math.hypot(x - ax - dx * u, z - az - dz * u)
                if d < best:
                    best, ang = d, math.atan2(dz, dx)
        return ang
    seen = []
    for el in els:
        t = el.get('tags', {})
        if t.get('waterway') != 'lock_gate':
            continue
        if el['type'] == 'node':
            x, z = fr(el['lat'], el['lon'])
            ang = along(x, z)
        elif el['type'] == 'way' and el.get('geometry'):
            pts = ring_pts(el['geometry'], fr)
            (ax, az), (bx, bz) = pts[0], pts[-1]
            if math.hypot(bx - ax, bz - az) < 1:
                continue
            x, z = (ax + bx) / 2, (az + bz) / 2
            # a gate drawn across the canal: the canal runs square to it, and downstream as its line is drawn
            ang = math.atan2(bx - ax, -(bz - az))
            la = along(x, z)
            if la is not None and math.cos(la - ang) < 0:
                ang += math.pi
            ang = math.atan2(math.sin(ang), math.cos(ang))
        else:
            continue
        if ang is None or max(abs(x), abs(z)) > lim or any(math.hypot(x - sx, z - sz) < 3 for sx, sz in seen):
            continue
        seen.append((x, z))
        out += [q(x), q(z), int(round(ang * 1000))]
    return out


CANAL_R = 4600.0  # metres: the canals' runs beyond the map are kept out to this square (city.js draws them to 4.5 km)


def canal_runs(site, fr):
    """the canals' narrow runs beyond the map (the Regent's Canal past Camden, King's Cross and Islington, the Hertford
    Union, the Limehouse Cut, the Grand Union to Paddington), from their mapped lines (waterway=canal; not the tunnels)
    in the skyline extract and the site's own: [[width, x0, z0, x1, z1, ...], ...] (decimetres), each a run outside the
    map's square (the map draws its own canals from their outlines) and within CANAL_R. city.js lays each one, out to 4.5 km
    from the campus, as a strip of water on the far ground and keeps the outer city off it."""
    els, seen = [], set()
    for name in (RAW_OF(site), 'skyline'):
        try:
            for el in load_seq(name):
                if el['type'] == 'way' and el.get('geometry') and el.get('tags', {}).get('waterway') == 'canal' and el['id'] not in seen:
                    seen.add(el['id'])
                    els.append(el)
        except FileNotFoundError:
            pass
    D, R = DETAIL, CANAL_R
    out = []
    for el in els:
        t = el['tags']
        if t.get('tunnel') in ('yes', 'culvert', 'flooded', 'building_passage') or t.get('covered') == 'yes' or t.get('layer', '0').startswith('-'):
            continue
        w = num(t.get('width'))
        w = min(30.0, max(6.0, w)) if w else (8.0 if t.get('lock') == 'yes' else 13.0)
        pts = ring_pts(el['geometry'], fr)
        # cut each segment where it crosses the map's square or the outer one, and keep the pieces between
        runs, cur = [], []
        for (ax, az), (bx, bz) in zip(pts, pts[1:]):
            ts = {0.0, 1.0}
            for c in (D, -D, R, -R):
                if (ax - c) * (bx - c) < 0:
                    ts.add((c - ax) / (bx - ax))
                if (az - c) * (bz - c) < 0:
                    ts.add((c - az) / (bz - az))
            ts = sorted(ts)
            for t0, t1 in zip(ts, ts[1:]):
                p0 = (ax + (bx - ax) * t0, az + (bz - az) * t0)
                p1 = (ax + (bx - ax) * t1, az + (bz - az) * t1)
                mx, mz = (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2
                if max(abs(mx), abs(mz)) > D and max(abs(mx), abs(mz)) < R:
                    if cur and math.hypot(cur[-1][0] - p0[0], cur[-1][1] - p0[1]) < 0.01:
                        cur.append(p1)
                    else:
                        if len(cur) >= 2:
                            runs.append(cur)
                        cur = [p0, p1]
                elif len(cur) >= 2:
                    runs.append(cur)
                    cur = []
        if len(cur) >= 2:
            runs.append(cur)
        for r in runs:
            # about half a pixel: a metre near the map, more beyond
            far = min(math.hypot(*p) for p in r)
            r = dp(r, max(1.0, far / 2500))
            if sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(r, r[1:])) < 8:
                continue
            out.append([int(round(w * 10))] + flat(r))
    return out


def river_bridges(site, fr, water):
    """the bridges over the river: man_made=bridge outlines from the site's extract and the skyline extract that
    cross a river surface. Each: [style, spans, paint, x, z, angle, length, width, wet from, wet to, deck height]
    (x, z, lengths in decimetres, the angle in milliradians; wet: the stretch of the long axis over water)"""
    boxes = []
    for o, hs in water:
        xs, zs = [p[0] for p in o], [p[1] for p in o]
        boxes.append((min(xs), max(xs), min(zs), max(zs), o, hs))

    def wet(x, z):
        for x0, x1, z0, z1, o, hs in boxes:
            if x0 <= x <= x1 and z0 <= z <= z1 and pip(x, z, o) and not any(pip(x, z, hh) for hh in hs):
                return True
        return False

    seen, out, names = set(), [], []
    for raw in (RAW_OF(site), 'skyline'):
        p = os.path.join(RAW, f'{raw}.geojsonseq.gz')
        if not os.path.exists(p):
            continue
        with gzip.open(p, 'rt') as f:
            for line in f:
                if '"man_made":"bridge"' not in line:
                    continue
                ft = json.loads(line.strip().lstrip('\x1e'))
                geo = ft.get('geometry') or {}
                if geo.get('type') not in ('Polygon', 'MultiPolygon'):
                    continue
                pid = str(ft.get('properties', {}).get('@id') or ft.get('id'))
                if pid in seen:
                    continue
                seen.add(pid)
                t = ft.get('properties', {})
                polys = [geo['coordinates']] if geo['type'] == 'Polygon' else geo['coordinates']
                for pl in polys:
                    br = bridge_of([fr(c[1], c[0]) for c in pl[0]], t, wet)
                    # the same deck mapped twice (an outline and a named area): keep the first
                    if br and not any(math.hypot(br[3] - o[3], br[4] - o[4]) < 220 and abs(math.sin((br[5] - o[5]) / 1000)) < 0.2 for o in out):
                        out.append(br)
                        names.append(t.get('name') or '?')
    return out, names


def bridge_of(ring, t, wet):
    if len(ring) < 4:
        return None
    cx, cz, ang, L, W = min_rect(ring)
    if math.hypot(cx, cz) > BRIDGE_R or L < 40 or W < 3 or W > 60:
        return None
    ca, sa = math.cos(ang), math.sin(ang)
    ws = [s for s in [i * 3.0 - L / 2 for i in range(int(L / 3) + 1)] if wet(cx + ca * s, cz + sa * s)]
    if len(ws) * 3 < 30:
        return None
    nm = t.get('name', '')
    sty = BRIDGE_STYLE.get(nm)
    if not sty:
        st = t.get('bridge:structure', '')
        rail = 'Railway' in nm or 'railway' in t
        sty = (1 if st == 'arch' and not rail else 3 if st == 'suspension' else 2, 0, '#7c7a75' if rail else '#a29f97', 8.0 if rail else 7.0)
    style, spans, paint, hd = sty
    wl = max(ws) - min(ws) + 3
    if not spans:
        spans = max(1, round(wl / 55))
    return [style, spans, paint, q(cx), q(cz), int(round(ang * 1000)), q(L), q(W), q(min(ws) + L / 2), q(max(ws) + L / 2), q(hd)]


COL = {'white': '#eeeae2', 'grey': '#8d8d8a', 'gray': '#8d8d8a', 'red': '#8e4a3a', 'brown': '#7b5a44', 'yellow': '#c9b07a', 'beige': '#d3c4a3',
       'black': '#2d2e30', 'cream': '#e6dcc3', 'silver': '#a9aeb2', 'blue': '#6d7f92', 'green': '#5d7462', 'tan': '#c4a77f', 'orange': '#b46e3e',
       'darkgrey': '#5c5d5f', 'lightgrey': '#b9b8b3', 'pink': '#c99a8f'}


def colour(v):
    if not v:
        return None
    v = v.strip().lower().replace(' ', '')
    if re.match(r'^#[0-9a-f]{6}$', v):
        return v
    if re.match(r'^#[0-9a-f]{3}$', v):
        return '#' + ''.join(c * 2 for c in v[1:])
    return COL.get(v)


# facade styles (index into STYLES in web/components/intro/city.js)
STY = {'stock': 0, 'stucco': 1, 'stone': 2, 'glass': 3, 'redbrick': 4, 'concrete': 5, 'church': 6, 'shed': 7}


def classify(t, hgt, a, site, seed):
    b = t.get('building', t.get('building:part', 'yes'))
    mat = (t.get('building:material') or t.get('building:facade:material') or t.get('facade:material') or '').lower()
    am = t.get('amenity', '')
    if b in ('church', 'cathedral', 'chapel') or am == 'place_of_worship':
        return 'church'
    if b in ('shed', 'garage', 'garages', 'hut', 'kiosk', 'roof', 'carport', 'service', 'container', 'cabin', 'greenhouse', 'toilets', 'bunker') or (a < 30 and hgt < 6):
        return 'shed'
    if 'glass' in mat:
        return 'glass'
    if 'concrete' in mat:
        return 'concrete'
    if 'stone' in mat:
        return 'stone'
    if 'plaster' in mat or 'stucco' in mat or 'render' in mat:
        return 'stucco'
    if 'brick' in mat:
        return 'redbrick' if (site == 'imperial' or seed < 0.3) else 'stock'
    big = a > 1800 or hgt > 30
    if b in ('office', 'commercial', 'retail', 'hotel', 'hospital', 'university', 'college', 'school', 'public', 'civic', 'government', 'train_station', 'transportation', 'industrial', 'warehouse'):
        if hgt > 34 or seed < 0.35:
            return 'glass'
        if b in ('university', 'college', 'public', 'civic', 'government', 'hospital', 'train_station') and seed < 0.7:
            return 'stone' if site == 'ucl' or seed < 0.55 else 'redbrick'
        return 'concrete' if seed < 0.85 else 'stone'
    if b in ('terrace', 'house', 'semidetached_house', 'detached'):
        if site == 'imperial':
            return 'stucco' if seed < 0.62 else 'redbrick'
        return 'stock' if seed < 0.8 else 'stucco'
    if b in ('apartments', 'residential', 'dormitory', 'flats'):
        if hgt > 32:
            return 'concrete' if seed < 0.6 else 'glass'
        if site == 'imperial':
            return 'redbrick' if seed < 0.5 else ('stucco' if seed < 0.85 else 'stock')
        return 'stock' if seed < 0.55 else ('redbrick' if seed < 0.75 else 'concrete')
    # building=yes: infer from size
    if big:
        return 'glass' if seed < 0.3 else ('stone' if seed < 0.6 else 'concrete')
    if site == 'imperial':
        return 'stucco' if seed < 0.45 else ('redbrick' if seed < 0.8 else 'stock')
    return 'stock' if seed < 0.62 else ('stucco' if seed < 0.78 else ('stone' if seed < 0.9 else 'redbrick'))


def load_lidar(site):
    """{"<element id>/<outer ring>": [median, p90, pixels]} measured by lidar_heights.py (Environment Agency LiDAR, OGL), or {}"""
    p = os.path.join(RAW, f'{site}.lidar.json.gz')
    if not os.path.exists(p):
        return {}
    with gzip.open(p, 'rt') as f:
        return json.load(f).get('h', {})


def height_of(t, a, site, seed, lid=None):
    h = num(t.get('height')) or num(t.get('building:height'))
    lv = num(t.get('building:levels'))
    rl = num(t.get('roof:levels')) or 0
    minh = num(t.get('min_height')) or (num(t.get('building:min_level')) or 0) * 3.3
    src = 'h'
    if not h:
        if lv:
            h = lv * 3.3 + rl * 2.4 + 0.8
            src = 'lv'
        else:
            b = t.get('building', t.get('building:part', 'yes'))
            base = {'terrace': 15, 'house': 12, 'semidetached_house': 10, 'detached': 10, 'apartments': 18, 'residential': 17, 'university': 21,
                    'college': 18, 'school': 13, 'office': 24, 'commercial': 20, 'retail': 12, 'hotel': 24, 'hospital': 26, 'church': 18,
                    'shed': 3, 'garage': 3.2, 'garages': 3.2, 'hut': 3, 'kiosk': 3, 'roof': 5, 'industrial': 9, 'warehouse': 10, 'train_station': 16,
                    'public': 18, 'civic': 16, 'dormitory': 20}.get(b, None)
            if base is None:
                base = 6 if a < 40 else 11 if a < 120 else 15 if a < 700 else 19
            h = base * (0.85 + 0.3 * seed)
            src = 'guess'
            # measured from LiDAR (median height above ground under the footprint) where enough of it was seen; a
            # footprint built after the survey reads as near-ground and keeps the guess
            if lid and lid[2] >= max(6, 0.25 * a) and 2.5 <= lid[0] <= 160:
                h = lid[0]
                src = 'lidar'
    return max(h, minh + 2.5), minh, src


# ------------------------------------------------------------------ facade eras (ERA in web/components/intro/city.js)
# 0 as classified, 1 Georgian and Regency terraces (stock brick or stucco over a rusticated stucco ground floor, black
# railings, six-over-six sashes), 2 Victorian (red or stock brick with stone dressings and bay windows), 3 inter-war and
# Edwardian Portland stone, 4 post-war concrete (ribbon windows, board-marked spandrels)
ARCH_ERA = [(('georgian', 'regency', 'palladian', 'classicism', 'neoclassicism', 'neoclassical', 'greek_revival', 'italianate'), 1),
            (('victorian', 'gothic', 'neo-gothic', 'gothic revival', 'gothic_revival', 'queen_anne', 'arts_and_crafts', 'tudor', 'romanesque', 'byzantine', 'flemish'), 2),
            (('edwardian', 'baroque', 'art_deco', 'art deco', 'beaux-arts', 'beaux_arts', 'stripped_classicism', 'neo-baroque', 'interwar'), 3),
            (('brutalism', 'brutalist', 'modernism', 'modern', 'international', 'post-war', 'postwar', 'streamline_moderne'), 4)]

# streets whose terraces or blocks share one period (the area round each campus); everything else is inferred from its
# mapped neighbours on the same street, then from the building's type
STREET_ERA = {
    # Bloomsbury, Fitzrovia, Marylebone, Islington (UCL); Holborn, Covent Garden, Clerkenwell (LSE)
    1: ['Gower Street', 'Bedford Square', 'Gordon Square', 'Tavistock Square', 'Woburn Square', 'Torrington Square', 'Russell Square', 'Bloomsbury Square',
        'Great Russell Street', 'Montague Street', 'Bedford Place', 'Bedford Way', 'Store Street', 'Taviton Street', 'Doughty Street', 'John Street', 'Mecklenburgh Square',
        'Marchmont Street', 'Cartwright Gardens', 'Argyle Square', 'Argyle Street', 'Fitzroy Square', 'Fitzroy Street', 'Charlotte Street', 'Gloucester Place', 'Portland Place',
        'Great Ormond Street', "Lamb's Conduit Street", 'Bedford Row', 'Red Lion Square', 'Guilford Street', 'Queen Square', 'Coram Street', 'Herbrand Street',
        'Liverpool Road', 'Cloudesley Road', 'Cloudesley Square', 'Richmond Avenue', 'Barnsbury Road', 'Barnsbury Square', 'Thornhill Square', 'Gibson Square', 'Milner Square',
        'Lonsdale Square', 'Duncan Terrace', 'Colebrooke Row', 'Canonbury Square', 'Amwell Street', 'Myddelton Square', 'Lloyd Baker Street', 'Percy Circus', 'Claremont Square',
        'Wharton Street', 'Great Percy Street', 'Sekforde Street', 'Albert Street', 'Mornington Crescent', 'Delancey Street', 'Gloucester Avenue', 'Regent\'s Park Road',
        'Chalcot Square', 'Montagu Square', 'Bryanston Square', 'Dorset Square', 'Wimpole Street', 'Upper Wimpole Street', 'Devonshire Place', 'Mansfield Street',
        "Lincoln's Inn Fields", 'New Square', 'Old Square', 'Great James Street', 'Rugby Street', 'Bedford Street', 'Henrietta Street', 'Maiden Lane',
        'Trinity Church Square', 'Merrick Square', 'Kennington Road',
        # South Kensington, Knightsbridge, Belgravia, Bayswater (Imperial): Italianate stucco, the same dress
        "Queen's Gate", "Queen's Gate Gardens", "Queen's Gate Terrace", "Queen's Gate Place", 'Onslow Gardens', 'Onslow Square', 'Cromwell Road', 'Thurloe Square',
        'Pelham Crescent', 'Pelham Place', 'Egerton Crescent', 'Egerton Gardens', 'Ennismore Gardens', "Prince's Gate", "Princes Gate", 'Rutland Gate', 'Cornwall Gardens',
        'Elvaston Place', 'Gloucester Road', 'Stanhope Gardens', 'Harrington Road', 'Sumner Place', 'Elm Park Gardens', 'Redcliffe Gardens', 'Redcliffe Square',
        'The Boltons', 'Bolton Gardens', 'Eaton Place', 'Eaton Square', 'Belgrave Square', 'Chester Square', 'Wilton Crescent', 'Lowndes Square', 'Sussex Gardens',
        'Norfolk Square', 'Talbot Square', 'Leinster Square', 'Kensington Park Gardens', 'Ladbroke Square', 'Ladbroke Grove', 'Pembridge Square', 'Kensington Square',
        'Edwardes Square', 'Earls Court Square', 'Courtfield Gardens', 'Collingham Place', 'Stanhope Terrace', 'Gloucester Square', 'Hyde Park Gardens',
        # East End: the few Georgian squares
        'Tredegar Square', 'Stepney Green', 'Arbour Square', 'Wellington Row', 'Fournier Street', 'Elder Street', 'Wilkes Street', 'Princelet Street'],
    2: ['Torrington Place', 'Chenies Street', 'Huntley Street', 'Harley Street', 'Great Portland Street', 'New Cavendish Street', 'Hemingford Road', 'Caledonian Road',
        'Camden High Street', 'Parkway', 'Ripplevale Grove', 'Chapel Market', 'Judd Street', 'Grafton Way', 'Warren Street', 'Cleveland Street', 'Goodge Street',
        'Wardour Street', 'Berwick Street', 'Great Titchfield Street', "Gray's Inn Road", 'St. John Street', 'Goswell Road', 'Farringdon Road', 'Theobalds Road',
        'Fleet Street', 'Borough High Street', 'Charing Cross Road', 'Shaftesbury Avenue', 'Long Acre', 'Endell Street', 'Drury Lane',
        'Harrington Gardens', 'Collingham Gardens', 'Cadogan Square', 'Cadogan Gardens', 'Pont Street', 'Hans Road', 'Hans Place', 'Sloane Street', 'Basil Street',
        'Kensington Gore', 'Earl\'s Court Road', 'Old Brompton Road', 'Fulham Road', "King's Road", 'North End Road', 'Lillie Road', 'Seagrave Road', 'Sedlescombe Road',
        'Halford Road', 'Westbourne Grove', 'Portobello Road', 'Kensington Church Street', 'Draycott Place', 'Oakley Street', 'Old Church Street', 'Sydney Street',
        'Mile End Road', 'Bancroft Road', 'Antill Road', 'Ropery Street', 'Rhondda Grove', 'Coborn Street', 'Coborn Road', 'Grove Road', 'Roman Road', 'Old Ford Road',
        'Victoria Park Road', 'Lauriston Road', 'Commercial Road', 'Whitechapel Road', 'Senrab Street', 'Aston Street', 'Salmon Lane', 'Southborough Road', 'Gore Road',
        'Mare Street', 'Cambridge Heath Road', "King Edward's Road", 'Bow Road', 'Medway Road', 'Ellesmere Road', 'Mostyn Grove', 'Malmesbury Road', 'Lichfield Road',
        'Alloway Road', 'Kenilworth Road', 'Selwyn Road', 'Rounton Road', 'Ainsley Street', 'Mossford Street', 'Hamlets Way', 'Eric Street', 'Lockhart Street'],
    3: ['Kingsway', 'Aldwych', 'Southampton Row', 'Malet Street', 'Keppel Street', 'Euston Square', 'Woburn Place', 'Upper Woburn Place', 'Regent Street',
        'Piccadilly', 'Oxford Street', 'Holborn', 'High Holborn', 'Strand', 'Bush House', 'Houghton Street', 'Great Queen Street', 'Exhibition Road', 'Imperial College Road',
        'Prince Consort Road', 'Kensington High Street', 'Brompton Road', 'Knightsbridge', 'Moorgate', 'London Wall', 'Queen Victoria Street', 'Cheapside',
        'New Bond Street', 'Oxford Circus', 'Baker Street', 'Euston Road', 'Tottenham Court Road', 'Bloomsbury Street', 'Southwark Street', 'Stamford Street'],
    4: ['Brunswick Square', 'Hunter Street', 'Portugal Street', 'Clare Market', 'Sheffield Street', 'Kean Street', 'Carr Street', 'Ben Jonson Road', 'Clemence Street',
        'Auden Place', 'Lofting Road', 'Ocean Estate', 'Stepney Way', 'Burdett Road', 'White Horse Road', 'Cable Street', 'Exmouth Street', 'Ernest Street',
        'Hampstead Road', 'Robert Street', 'Varndell Street', 'Stanhope Street', 'Golden Lane', 'Silk Street', 'Barbican', 'Fann Street'],
}
STREET_ERA = {s: e for e, ss in STREET_ERA.items() for s in ss}
# what the plain residential stock looks like where nothing else says (by site): era, then the share of whole streets in
# stucco (era 1) or red brick (era 2)
SITE_DRESS = {'ucl': {'house': 1, 'stucco': 0.18, 'red': 0.4}, 'lse': {'house': 1, 'stucco': 0.15, 'red': 0.45}, 'kcl': {'house': 1, 'stucco': 0.15, 'red': 0.45},
              'imperial': {'house': 1, 'stucco': 0.88, 'red': 0.65}, 'qmul': {'house': 2, 'stucco': 0.08, 'red': 0.22}}


def year_of(t):
    for k in ('start_date', 'year_of_construction', 'construction_date', 'building:start_date'):
        v = (t.get(k) or '').strip().lower()
        m = re.search(r'(1[5-9]\d\d|20[0-2]\d)', v)
        if m:
            return int(m.group(1))
        m = re.search(r'c(1[5-9]|20)\b', v.replace(' ', ''))
        if m:
            return int(m.group(1)) * 100 - 50
    return None


def own_era(t, hgt, a, style):
    """the period a building's own tags give it, or None"""
    y = year_of(t)
    big = a > 900 or hgt > 22
    if y:
        if y < 1840:
            return 1
        if y < 1900:
            return 2
        if y < 1940:
            return 3 if (big or style in ('stone',)) else 2
        if y < 1985:
            return 4
        return 0
    ar = (t.get('building:architecture') or '').lower()
    for keys, e in ARCH_ERA:
        if any(k in ar for k in keys):
            return e
    if t.get('heritage') or t.get('listed_status') or t.get('HE_ref'):
        return {'stock': 1, 'stucco': 1, 'redbrick': 2, 'stone': 3}.get(style)
    return None


# street and park trees by their form (ts, one character a tree; city.js draws each its own way). OpenStreetMap's
# genus, species, taxon and their English names, else leaf_type:
#   0 not known; 1 plane (Platanus: tall, open, pale-barked); 2 large broadleaf (lime, oak, ash, beech, chestnuts,
#   maples, elm, willow: a full round crown); 3 small ornamental (cherry, pear, rowan, crab apple, hawthorn, magnolia);
#   4 slender (birch, ginkgo, alder, sweetgum, columnar hornbeam, Lombardy poplar); 5 conifer; 6 broadleaved, kind not known
TREE_GENUS = {
    1: ['platanus', 'plane'],
    5: ['pinus', 'pine', 'taxus', 'yew', 'cedrus', 'cedar', 'sequoia', 'sequoiadendron', 'redwood', 'metasequoia', 'cupressus', 'cypress',
        'abies', 'picea', 'spruce', 'larix', 'larch', 'thuja', 'chamaecyparis', 'juniperus', 'juniper', 'araucaria', 'cryptomeria', 'taxodium', 'x cuprocyparis', 'cuprocyparis'],
    4: ['betula', 'birch', 'ginkgo', 'gingko', 'alnus', 'alder', 'liquidambar', 'sweetgum', 'fastigiata', 'italica', 'columnar', 'pyramidalis', 'frans fontaine'],
    3: ['prunus', 'cherry', 'plum', 'pyrus', 'pear', 'sorbus', 'rowan', 'whitebeam', 'malus', 'apple', 'crataegus', 'hawthorn', 'amelanchier',
        'magnolia', 'cercis', 'mespilus', 'medlar', 'ficus', 'fig', 'morus', 'mulberry', 'corylus', 'hazel', 'ilex', 'holly', 'laburnum',
        'cotoneaster', 'arbutus', 'olea', 'olive', 'lagerstroemia', 'photinia', 'parrotia', 'cornus', 'koelreuteria', 'catalpa', 'trachycarpus'],
    2: ['tilia', 'lime', 'linden', 'quercus', 'oak', 'fraxinus', 'ash', 'fagus', 'beech', 'aesculus', 'horse chestnut', 'castanea', 'chestnut',
        'acer', 'maple', 'sycamore', 'carpinus', 'hornbeam', 'ulmus', 'elm', 'juglans', 'walnut', 'salix', 'willow', 'populus', 'poplar',
        'gleditsia', 'honey locust', 'ailanthus', 'robinia', 'zelkova', 'celtis', 'paulownia', 'liriodendron', 'tulip', 'sophora', 'styphnolobium', 'pterocarya'],
}


def tree_form(t):
    """TREE_FORM code (a character) for a tree's tags"""
    name = ' '.join(t.get(k, '') for k in ('species', 'taxon', 'genus', 'species:en', 'taxon:en', 'genus:en', 'denotation')).lower()
    name = re.sub(r"['\u2018\u2019]", '', name)
    if name.strip():
        # a cultivar's form wins over its genus (Carpinus betulus 'Fastigiata', Populus nigra 'Italica')
        for k in (4,):
            if any(re.search(r'\b' + re.escape(w) + r'\b', name) for w in TREE_GENUS[k][-5:]):
                return '4'
        for k in (1, 5, 4, 3, 2):
            if any(re.search(r'\b' + re.escape(w) + r'\b', name) for w in TREE_GENUS[k]):
                return str(k)
    lt = t.get('leaf_type', '')
    if lt == 'needleleaved':
        return '5'
    if lt == 'broadleaved':
        return '6'
    return '0'


INV_MATCH = 6.0  # m: a mapped tree takes the species of the nearest inventory tree within this
INV_SAME = 4.0  # m: an inventory tree this near a mapped tree is that tree (not added again)
# add the inventory's trees the map does not have, after the map's own (the data's tn counts those): 4000-11000 more
# trees a site, mostly along the streets round the campus. city.js weighs every tree by what it costs in the camera's
# own frames along the intro's path (camViews in engine.js), so the street trees cost what they draw (tried 2026-12-22
# with the budget weighed by distance from the campus: it spent itself on them; see "Trees, part 4" in REFINE.md)
INV_ADD = True


def inventory_trees(raw_site, fr, trees, tree_kind, bring, areas, kept_out, acode):
    """The GLA's London Public Realm Trees (the boroughs' own inventories, OGL; borough_trees.py writes
    raw/<site>.trees.json.gz in CI). Each mapped tree whose form is not known (0) or only broadleaved (6) takes the form
    of the nearest inventory tree within INV_MATCH; every inventory tree with no mapped tree within INV_SAME, inside the
    detail square, off the buildings and the water and outside the keep-outs, is added with its form (and its height
    where the inventory has one). trees and tree_kind are extended in place. Returns the counts, or None."""
    p = os.path.join(RAW, f'{raw_site}.trees.json.gz')
    if not os.path.exists(p):
        return None
    with gzip.open(p, 'rt') as f:
        inv = json.load(f)
    names, T = inv.get('names', []), inv.get('t', [])
    forms = [tree_form({'species': n}) for n in names]
    G = 8.0
    grid = {}
    pts = []
    for i in range(0, len(T) - 4, 5):
        x, z = fr(T[i] / 1e6, T[i + 1] / 1e6)
        if max(abs(x), abs(z)) >= DETAIL:
            continue
        k = len(pts)
        pts.append((x, z, forms[T[i + 2]], T[i + 4]))
        grid.setdefault((int(x // G), int(z // G)), []).append(k)

    def near(x, z, r):
        best, bd = None, r
        for gx in range(int((x - r) // G), int((x + r) // G) + 1):
            for gz in range(int((z - r) // G), int((z + r) // G) + 1):
                for k in grid.get((gx, gz), ()):
                    d = math.hypot(pts[k][0] - x, pts[k][1] - z)
                    if d < bd:
                        best, bd = k, d
        return best, bd

    used = [False] * len(pts)
    named = 0
    changed = {}
    n0 = len(tree_kind)
    for j in range(n0):
        x, z = trees[3 * j] / 10, trees[3 * j + 1] / 10
        # the inventory trees this mapped tree stands for
        for gx in range(int((x - INV_SAME) // G), int((x + INV_SAME) // G) + 1):
            for gz in range(int((z - INV_SAME) // G), int((z + INV_SAME) // G) + 1):
                for k in grid.get((gx, gz), ()):
                    if math.hypot(pts[k][0] - x, pts[k][1] - z) < INV_SAME:
                        used[k] = True
        if tree_kind[j] in ('0', '6'):
            k, _ = near(x, z, INV_MATCH)
            if k is not None and pts[k][2] not in ('0', '6') and not (tree_kind[j] == '6' and pts[k][2] == '5'):
                changed[pts[k][2]] = changed.get(pts[k][2], 0) + 1
                tree_kind[j] = pts[k][2]
                named += 1
                used[k] = True
    # footprints and water to keep the added trees off
    BG = 40.0
    bgrid = {}
    for _, o, *_r in bring:
        xs, zs = [p_[0] for p_ in o], [p_[1] for p_ in o]
        bb = (min(xs), max(xs), min(zs), max(zs))
        for gx in range(int(bb[0] // BG), int(bb[1] // BG) + 1):
            for gz in range(int(bb[2] // BG), int(bb[3] // BG) + 1):
                bgrid.setdefault((gx, gz), []).append((bb, o))
    wcode = acode.get('water')
    for a in areas:
        if a[0] != wcode:
            continue
        o = [(a[1][i] / 10, a[1][i + 1] / 10) for i in range(0, len(a[1]) - 1, 2)]
        if len(o) < 3:
            continue
        xs, zs = [p_[0] for p_ in o], [p_[1] for p_ in o]
        bb = (min(xs), max(xs), min(zs), max(zs))
        if (bb[1] - bb[0]) * (bb[3] - bb[2]) > 4e6:
            continue
        for gx in range(int(bb[0] // BG), int(bb[1] // BG) + 1):
            for gz in range(int(bb[2] // BG), int(bb[3] // BG) + 1):
                bgrid.setdefault((gx, gz), []).append((bb, o))

    def inside(x, z):
        for bb, o in bgrid.get((int(x // BG), int(z // BG)), ()):
            if bb[0] - 0.5 < x < bb[1] + 0.5 and bb[2] - 0.5 < z < bb[3] + 0.5 and pip(x, z, o):
                return True
        return False

    added, add_forms, off = 0, {}, 0
    # inventory points can repeat (a borough's record beside TfL's): one tree within 2 m
    taken = {}
    for k, (x, z, f, hd) in enumerate(pts if INV_ADD else ()):
        if used[k] or kept_out(x, z, 2):
            continue
        c = (int(x // 2), int(z // 2))
        if any((c[0] + a, c[1] + b) in taken for a in (-1, 0, 1) for b in (-1, 0, 1)):
            continue
        if inside(x, z):
            off += 1
            continue
        taken[c] = True
        trees += [q(x), q(z), hd]
        tree_kind.append(f)
        add_forms[f] = add_forms.get(f, 0) + 1
        added += 1
    return {'inventory': len(pts), 'named': named, 'named_forms': dict(sorted(changed.items())), 'added': added,
            'added_forms': dict(sorted(add_forms.items())), 'off_buildings_water': off, 'mapped': n0}


def street_of(t):
    s = (t.get('addr:street') or '').strip()
    return s.replace('St ', 'St. ') if s.startswith('St ') else s


def dress(recs, site, named_road):
    """facade era per building, and its style where the map gives no material. recs: [{'t', 'st', 'h', 'a', 'c'}];
    named_road(x, z): the nearest named street, or ''. Returns ([era], [style]) and fills a report."""
    cfg = SITE_DRESS[site]
    streets, own = [], []
    tally = {}
    for r in recs:
        s = street_of(r['t']) or named_road(*r['c'])
        streets.append(s)
        e = own_era(r['t'], r['h'], r['a'], r['st'])
        own.append(e)
        if e is not None and s:
            tally.setdefault(s, {}).setdefault(e, 0)
            tally[s][e] += 1
    eras, sts = [], []
    rep = {'own': 0, 'street': 0, 'neighbours': 0, 'type': 0}
    for r, s, e in zip(recs, streets, own):
        t, st, h, a = r['t'], r['st'], r['h'], r['a']
        b = t.get('building', t.get('building:part', 'yes'))
        mat = (t.get('building:material') or t.get('building:facade:material') or t.get('facade:material') or '').lower()
        lv = num(t.get('building:levels')) or h / 3.3
        if st in ('church', 'shed', 'glass') or (st == 'concrete' and h > 34):
            eras.append(0); sts.append(st)
            continue
        how = 'own'
        if e is None:
            how = 'street'
            e = STREET_ERA.get(s)
            if e is None and s in tally:
                how = 'neighbours'
                best = max(tally[s].items(), key=lambda kv: kv[1])
                e = best[0] if best[1] >= 2 else None
            # tall blocks of flats and big slab offices are post-war wherever they stand
            if b in ('apartments', 'residential', 'flats', 'dormitory') and lv >= 6.5 and not mat:
                how, e = 'type', 4
            if e is None:
                how = 'type'
                if b in ('terrace', 'house', 'semidetached_house', 'detached') or (b in ('yes', 'residential', 'apartments') and a < 400 and lv <= 5.5):
                    e = cfg['house']
                elif st == 'concrete':
                    e = 4
                elif st == 'stone' and a > 600:
                    e = 3
                else:
                    e = 0
            # a period street of terraces still has its big modern infill; a street of stone blocks its odd small house;
            # a post-war estate its low brick terraces
            if e in (1, 2) and (a > 2500 or lv > 7.5) and not mat:
                e = 4 if st in ('concrete', 'glass') or lv > 7.5 else 3
            elif e == 3 and a < 300 and lv <= 4.5:
                e = 2
            elif e == 4 and lv <= 3.5 and b in ('house', 'terrace', 'semidetached_house', 'detached'):
                e = 0
        rep[how] += 1
        # where the map says nothing about the walls, the period decides them, the same along the whole street
        if not mat and not t.get('building:colour') and e:
            sh = h32(site + (s or str(round(r['c'][0] / 60)) + str(round(r['c'][1] / 60))))
            if e == 1:
                st = 'stucco' if sh < cfg['stucco'] else 'stock'
            elif e == 2:
                st = 'redbrick' if sh < cfg['red'] else 'stock'
            elif e == 3:
                st = 'stone'
            elif e == 4:
                st = 'concrete'
        eras.append(e); sts.append(st)
    return eras, sts, rep


# shopfront kinds (SHOPK in web/components/intro/city.js): what the fascia, the window and the light behind it look like
FOOD = {'restaurant', 'cafe', 'fast_food', 'ice_cream', 'food_court'}
PUB = {'pub', 'bar', 'nightclub', 'biergarten'}
SERVICE = {'bank', 'pharmacy', 'bureau_de_change', 'post_office', 'cinema', 'theatre', 'dentist', 'doctors', 'veterinary', 'money_transfer',
           'betting', 'casino', 'clinic', 'library', 'arts_centre', 'internet_cafe', 'gambling'}


def shop_kind(t):
    """0 shop, 1 cafe or restaurant, 2 pub or bar, 3 bank, chemist and other services, 4 empty unit; None if not a shopfront"""
    am = t.get('amenity', '')
    sh = t.get('shop', '')
    if sh in ('vacant', 'disused') or t.get('disused:shop'):
        return 4
    if am in PUB:
        return 2
    if am in FOOD or sh in ('bakery', 'coffee', 'deli', 'pastry'):
        return 1
    if am in SERVICE:
        return 3
    if sh and sh not in ('no', 'none', 'mall', 'department_store', 'wholesale', 'storage_rental'):
        return 0
    return None


def seg_d(px, pz, a, b):
    dx, dz = b[0] - a[0], b[1] - a[1]
    L2 = dx * dx + dz * dz or 1e-9
    u = max(0.0, min(1.0, ((px - a[0]) * dx + (pz - a[1]) * dz) / L2))
    return math.hypot(px - a[0] - dx * u, pz - a[1] - dz * u)


def frontages(bring, road_segs):
    """street fronts: fr(k) -> [(edge, midpoint, normal, length)] for the walls of building k with a street in front.
    bring: [(out index, outer ring, min height, height, style, own tags)]; road_segs: [(class, width, [pts])]. Also returns
    the building grid (25 m cells)."""
    G = 25.0
    # roads a pedestrian can shop from: everything but footpaths
    rgrid = {}
    for cls, w, pts in road_segs:
        if cls > 4:
            continue
        for a, b in zip(pts, pts[1:]):
            for gx in range(int(min(a[0], b[0]) // G) - 1, int(max(a[0], b[0]) // G) + 2):
                for gz in range(int(min(a[1], b[1]) // G) - 1, int(max(a[1], b[1]) // G) + 2):
                    rgrid.setdefault((gx, gz), []).append((w, a, b))
    bgrid = {}
    for k, (_, o, _, _, _, _) in enumerate(bring):
        xs, zs = [p[0] for p in o], [p[1] for p in o]
        for gx in range(int(min(xs) // G), int(max(xs) // G) + 1):
            for gz in range(int(min(zs) // G), int(max(zs) // G) + 1):
                bgrid.setdefault((gx, gz), []).append(k)

    def inside_other(x, z, me):
        for k in bgrid.get((int(x // G), int(z // G)), ()):
            if k != me and pip(x, z, bring[k][1]):
                return True
        return False

    def frontage(k):
        """edges of building k with a street in front and no neighbour against them: [(edge, midpoint, normal, length)]"""
        _, o, minh, hgt, st, _ = bring[k]
        if minh > 0.6 or hgt < 4.5 or st in (STY['church'], STY['shed']):
            return []
        res = []
        for i in range(len(o)):
            (x0, z0), (x1, z1) = o[i], o[(i + 1) % len(o)]
            L = math.hypot(x1 - x0, z1 - z0)
            if L < 2.8:
                continue
            nx, nz = (z1 - z0) / L, -(x1 - x0) / L  # outward for an anticlockwise ring
            mx, mz = (x0 + x1) / 2, (z0 + z1) / 2
            if inside_other(mx + nx * 1.2, mz + nz * 1.2, k):
                continue  # party wall
            # a carriageway or pedestrian street within a pavement's width of the wall, on its outer side, with nothing built
            # in between (walk out from the wall: a kiosk, an arcade or the next block across a yard hides the street)
            ok = False
            s = 1.2
            while s <= 13.2 and not ok:
                px, pz = mx + nx * s, mz + nz * s
                if inside_other(px, pz, k):
                    break
                if s >= 2.4:
                    for w, a, b in rgrid.get((int(px // G), int(pz // G)), ()):
                        if seg_d(px, pz, a, b) < w / 2 + 2.5 and seg_d(mx, mz, a, b) > 1.0:
                            ok = True
                            break
                s += 1.2
            if ok:
                res.append((i, (mx, mz), (nx, nz), L))
        return res

    fr_cache = {}

    def fr(k):
        if k not in fr_cache:
            fr_cache[k] = frontage(k)
        return fr_cache[k]

    return fr, bgrid


def shopfronts(bring, fr, bgrid, points):
    """Ground-floor walls that face a street and carry a mapped shop, cafe, pub or bank.
    points: [(x, z, kind)] for mapped shop nodes and areas. Returns {(out index, edge index): kind}."""
    G = 25.0
    flag = {}
    # whole buildings mapped as a shop or pub: every street-facing wall
    for k, (bi, o, _, _, _, t) in enumerate(bring):
        kd = shop_kind(t)
        if kd is not None:
            for i, _, _, _ in fr(k):
                flag.setdefault((bi, i), kd)
    # shop nodes: the nearest street-facing wall of the building they sit in or beside
    for x, z, kd in points:
        best = None
        for gx in (int(x // G) - 1, int(x // G), int(x // G) + 1):
            for gz in (int(z // G) - 1, int(z // G), int(z // G) + 1):
                for k in bgrid.get((gx, gz), ()):
                    o = bring[k][1]
                    for i, _, _, _ in fr(k):
                        d = seg_d(x, z, o[i], o[(i + 1) % len(o)])
                        if d < 14 and (best is None or d < best[0]):
                            best = (d, k, i)
        if best:
            key = (bring[best[1]][0], best[2])
            # a cafe beats a vacant unit on the same wall; otherwise the first mapped use stays
            if key not in flag or flag[key] == 4:
                flag[key] = kd
    # parades: an unmapped street wall between two shopfronts on the same frontage is a shop too
    fl = []
    for k in range(len(bring)):
        for i, m, n, L in fr(k):
            if (bring[k][0], i) in flag:
                fl.append((m, n))
    fgrid = {}
    for m, n in fl:
        fgrid.setdefault((int(m[0] // G), int(m[1] // G)), []).append((m, n))
    added = 0
    for k in range(len(bring)):
        for i, m, n, L in fr(k):
            key = (bring[k][0], i)
            if key in flag:
                continue
            tx, tz = -n[1], n[0]  # along the wall
            lo = hi = False
            for gx in (int(m[0] // G) - 1, int(m[0] // G), int(m[0] // G) + 1):
                for gz in (int(m[1] // G) - 1, int(m[1] // G), int(m[1] // G) + 1):
                    for m2, n2 in fgrid.get((gx, gz), ()):
                        if n2[0] * n[0] + n2[1] * n[1] < 0.94:
                            continue
                        dx, dz = m2[0] - m[0], m2[1] - m[1]
                        along = dx * tx + dz * tz
                        if abs(dx * n[0] + dz * n[1]) > 2.5 or abs(along) > 22:
                            continue
                        lo = lo or along < -1
                        hi = hi or along > 1
            if lo and hi:
                flag[key] = 0
                added += 1
    return flag, added


def bake(site):
    els = load(RAW_OF(site))
    # ------------------------------------------------------------------ anchors / frame
    tmp = Frame(*SITES[site]['centre'])
    named = {}
    for el in els:
        n = el.get('tags', {}).get('name')
        if n:
            named.setdefault(n, []).append(el)

    def el_pts(el, fr):
        if el['type'] == 'node':
            return [fr(el['lat'], el['lon'])]
        if el.get('geometry'):
            return ring_pts(el['geometry'], fr)
        if el.get('bounds'):
            b = el['bounds']
            return [fr((b['minlat'] + b['maxlat']) / 2, (b['minlon'] + b['maxlon']) / 2)]
        pts = []
        for m in el.get('members', []):
            if m.get('geometry'):
                pts += ring_pts(m['geometry'], fr)
        return pts

    info = {}
    keep_out_fn = None
    if site == 'ucl':
        g = [p for el in named.get('Gower Street', []) if el['type'] == 'way' and 'highway' in el.get('tags', {}) for p in el_pts(el, tmp.enu)]
        # Gower Street runs NNW-SSE; principal axis by PCA
        mx = sum(p[0] for p in g) / len(g)
        my = sum(p[1] for p in g) / len(g)
        sxx = sum((p[0] - mx) ** 2 for p in g)
        syy = sum((p[1] - my) ** 2 for p in g)
        sxy = sum((p[0] - mx) * (p[1] - my) for p in g)
        ang = 0.5 * math.atan2(2 * sxy, sxx - syy)  # angle of the axis from +E
        de, dn = math.cos(ang), math.sin(ang)
        if dn < 0:
            de, dn = -de, -dn
        rot = math.atan2(de, dn)  # bearing of the axis from north (negative = west of north)
        wil = [el for k in ('Wilkins Building', 'UCL Wilkins Building') for el in named.get(k, []) if 'building' in el.get('tags', {})]
        fr0 = Frame(tmp.lat0, tmp.lon0, rot)
        gz = sum(fr0(p['lat'], p['lon'])[1] for el in named['Gower Street'] if el['type'] == 'way' and el.get('geometry') for p in el['geometry']) / max(1, sum(len(el.get('geometry', [])) for el in named['Gower Street'] if el['type'] == 'way'))
        if wil:
            wp = el_pts(wil[0], fr0)
            wx = (min(p[0] for p in wp) + max(p[0] for p in wp)) / 2
            wzmin = min(p[1] for p in wp)
            info['wilkins'] = {'x': [round(min(p[0] for p in wp), 1), round(max(p[0] for p in wp), 1)], 'z': [round(wzmin, 1), round(max(p[1] for p in wp), 1)]}
        else:
            wx = fr0(51.52467, -0.13395)[0]
        fr = Frame(tmp.lat0, tmp.lon0, rot, wx, gz - 115.0)
        info.update({'rot_deg': round(math.degrees(rot), 2), 'gower_z_raw': round(gz, 1), 'portico_x_raw': round(wx, 1)})
        # the hand-built Wilkins Building and Main Quad (ucl.js) stand across Gower Street from the real ones. The map's
        # own UCL there (the sun gap, london.js's SUN_GAP: city.js draws it casting no shadow, so the low dawn sun still
        # reaches the Portico) is drawn but for the Wilkins Building itself (every part inside its outline) and the
        # gate's two lodges, which the hand-built campus has already: its wings, the Gower Street ranges and the
        # Quad's observatories stand round a court where the Wilkins Building stood
        keep_out = [(-22, 22, -66, 114), (-67, 67, -28, 114)]
        if wil:
            wil_ring = el_pts(wil[0], fr)
            keep_in = lambda x, z: (pip(x, z, wil_ring) and 114 < z < 250) or (-10 < x < 10 and 119 < z < 131)
            keep_out_fn = keep_in
    else:
        # origin on the anchor building (Queen's Tower, Queens' Building, ...), true north = +x
        cfg = SITES[site]
        # names repeat across London ("Old Building"): take the match nearest the site centre, within 400 m
        qt = []
        for n in cfg['anchor']:
            for el in named.get(n, []):
                ps = el_pts(el, tmp.enu)
                if ps:
                    d = math.hypot(sum(p[0] for p in ps) / len(ps), sum(p[1] for p in ps) / len(ps))
                    if d < 400:
                        qt.append((d, el))
        qt = [el for _, el in sorted(qt, key=lambda t: t[0])]
        pts = el_pts(qt[0], tmp.enu) if qt else []
        if pts:
            e = sum(p[0] for p in pts) / len(pts)
            n = sum(p[1] for p in pts) / len(pts)
            lat0 = tmp.lat0 + n / tmp.ky
            lon0 = tmp.lon0 + e / tmp.kx
        else:
            lat0, lon0 = cfg['centre']
        fr = Frame(lat0, lon0, 0.0)
        info['anchor'] = [cfg['anchor'][0], round(lat0, 6), round(lon0, 6), bool(pts)]
        keep_out = cfg['keep_out']
    for nm in ('Gower Street', 'Gordon Square', 'Russell Square', 'Senate House', 'British Museum', 'Euston Road', 'Tottenham Court Road',
               'Exhibition Road', "Queen's Gate", 'Prince Consort Road', 'Imperial College Road', 'Cromwell Road', 'Kensington Gore', 'Royal Albert Hall', 'Natural History Museum', 'Science Museum'):
        ps = [p for el in named.get(nm, []) for p in el_pts(el, fr)]
        if ps:
            info.setdefault('places', {})[nm] = {'x': [round(min(p[0] for p in ps)), round(max(p[0] for p in ps))], 'z': [round(min(p[1] for p in ps)), round(max(p[1] for p in ps))]}

    def kept_out(x, z, m=0):
        return any(a - m < x < b + m and c - m < z < d + m for a, b, c, d in keep_out) or (keep_out_fn is not None and keep_out_fn(x, z))

    # ------------------------------------------------------------------ buildings
    parts, blds = [], []
    landmarks = {}
    for el in els:
        t = el.get('tags', {})
        isb = 'building' in t and t.get('building') not in ('no', 'construction', 'demolished')
        isp = 'building:part' in t and t.get('building:part') not in ('no',)
        if not (isb or isp) or t.get('location') == 'underground' or t.get('layer', '0').startswith('-'):
            continue
        nm = t.get('name', '')
        if nm in ('BT Tower', 'The Shard', '30 St Mary Axe', "Queen's Tower"):
            ps = el_pts(el, fr)
            if ps:
                landmarks[nm] = [round(sum(p[0] for p in ps) / len(ps), 1), round(sum(p[1] for p in ps) / len(ps), 1)]
            continue
        for ri, (outer, inners) in enumerate(rings_of(el, fr)):
            o = clean_ring(outer)
            if not o:
                continue
            cx, cz = centroid(o)
            if max(abs(cx), abs(cz)) > DETAIL + 60 or kept_out(cx, cz):
                continue
            if area(o) < 0:
                o = o[::-1]
            hs = []
            for hr in inners:
                c = clean_ring(hr)
                if c:
                    hs.append(c[::-1] if area(c) > 0 else c)
            rec = {'t': t, 'o': o, 'h': hs, 'c': (cx, cz), 'a': abs(area(o)), 'id': el['id'], 'ri': ri, 'part': isp and not isb}
            (parts if rec['part'] else blds).append(rec)
    # outlines that have parts are drawn by their parts (Simple 3D Buildings)
    grid = {}
    for i, b in enumerate(blds):
        xs = [p[0] for p in b['o']]
        zs = [p[1] for p in b['o']]
        b['bb'] = (min(xs), max(xs), min(zs), max(zs))
        for gx in range(int(b['bb'][0] // 50), int(b['bb'][1] // 50) + 1):
            for gz in range(int(b['bb'][2] // 50), int(b['bb'][3] // 50) + 1):
                grid.setdefault((gx, gz), []).append(i)
    has_parts = set()
    for p in parts:
        cx, cz = p['c']
        for i in grid.get((int(cx // 50), int(cz // 50)), []):
            b = blds[i]
            if b['bb'][0] <= cx <= b['bb'][1] and b['bb'][2] <= cz <= b['bb'][3] and pip(cx, cz, b['o']):
                has_parts.add(i)
                p['parent'] = b['t']
                break
    out_b = []
    bring = []  # (out index, ring, min height, height, style, own tags) for the shopfronts
    stats = {'h': 0, 'lv': 0, 'guess': 0, 'lidar': 0}
    lidar = load_lidar(RAW_OF(site))
    style_n = {}
    drecs = []  # what dress() needs to pick each building's period
    for i, b in enumerate(blds + parts):
        if i < len(blds) and i in has_parts:
            continue
        t = dict(b.get('parent', {}), **b['t']) if b['part'] else b['t']
        seed = h32(b['id'])
        hgt, minh, src = height_of(t, b['a'], site, seed, lidar.get(f"{b['id']}/{b['ri']}"))
        stats[src] += 1
        st = classify(t, hgt, b['a'], site, h32(str(b['id']) + 's'))
        style_n[st] = style_n.get(st, 0) + 1
        roof = (t.get('roof:shape') or '').lower()
        rs = {'gabled': 1, 'hipped': 2, 'pyramidal': 3, 'dome': 4, 'onion': 4, 'mansard': 5, 'gambrel': 5, 'skillion': 0, 'flat': 0}.get(roof, 0)
        # roof covering, written as rs + 10 * material: 1 glass, 2 zinc, lead or other sheet metal, 3 copper (verdigris)
        rmat = {'glass': 1, 'metal': 2, 'zinc': 2, 'lead': 2, 'metal_sheet': 2, 'steel': 2, 'tin': 2, 'aluminium': 2, 'copper': 3}.get((t.get('roof:material') or '').lower(), 0)
        rh = num(t.get('roof:height')) or 0
        if not rh and rs:
            rh = min(6, 0.35 * math.sqrt(b['a']))
        if rs and hgt - rh < minh + 2:
            rh = max(0, hgt - minh - 2)
        drecs.append({'t': t, 'st': st, 'h': hgt, 'a': b['a'], 'c': b['c']})
        bring.append((len(out_b), b['o'], minh, hgt, STY[st], b['t']))
        out_b.append([STY[st], round(hgt, 1), round(minh, 1), rs + 10 * rmat, round(rh, 1), colour(t.get('building:colour')) or '', colour(t.get('roof:colour')) or '',
                      flat(b['o'])] + ([flat(hr) for hr in b['h']] if b['h'] else []))

    # ------------------------------------------------------------------ streets
    W = {'motorway': 22, 'trunk': 20, 'primary': 17, 'secondary': 15, 'tertiary': 12, 'unclassified': 9, 'residential': 9, 'living_street': 7,
         'service': 5, 'pedestrian': 7, 'footway': 2.6, 'path': 2.2, 'cycleway': 2.4, 'steps': 2.5, 'bridleway': 2.5, 'track': 3}
    for k in list(W):
        if k in ('motorway', 'trunk', 'primary', 'secondary', 'tertiary'):
            W[k + '_link'] = W[k] * 0.7
    CLS = {'motorway': 0, 'trunk': 0, 'primary': 0, 'secondary': 1, 'tertiary': 1, 'unclassified': 2, 'residential': 2, 'living_street': 2,
           'service': 3, 'pedestrian': 4, 'footway': 5, 'path': 5, 'cycleway': 5, 'steps': 5, 'bridleway': 5, 'track': 5}
    roads, areas, rails, trees = [], [], [], []
    tree_kind = []  # one TREE_FORM code a tree (ts)
    road_segs, shop_pts, named_segs = [], [], []
    stop_pts, sig_pts = [], []
    lim = DETAIL + 200

    def bus_lanes(t, one):
        # which kerbs of a way have a bus lane (London's are by the kerb): 1 its left (the way's direction), 2 its right.
        # From busway=lane (and :left, :right, :both), else the psv or bus lane counts, else the per-lane lists
        # (bus:lanes / psv:lanes, listed left to right; the backward list's leftmost lane is the way's right kerb)
        bl = 0
        lane = ('lane', 'opposite_lane')
        if t.get('busway') in lane:
            bl |= 1 if one else 3
        if t.get('busway:both') in lane:
            bl |= 3
        if t.get('busway:left') in lane:
            bl |= 1
        if t.get('busway:right') in lane:
            bl |= 2
        if bl:
            return bl
        def n(k):
            try:
                return int(float(t.get(k, '0').split(';')[0]))
            except ValueError:
                return 0
        if n('lanes:bus:forward') or n('lanes:psv:forward'):
            bl |= 1
        if n('lanes:bus:backward') or n('lanes:psv:backward'):
            bl |= 2
        if not bl:
            c = max(n('lanes:bus'), n('lanes:psv'))
            if c:
                bl = 1 if one or c == 1 else 3
        des = ('designated', 'yes')
        for pre in ('bus:lanes', 'psv:lanes'):
            for suf, back in (('', False), (':forward', False), (':backward', True)):
                v = t.get(pre + suf)
                if not v:
                    continue
                ls = v.split('|')
                if ls[0] in des:
                    bl |= 2 if back else 1
                elif len(ls) > 1 and ls[-1] in des and one and not back:
                    bl |= 2
        return bl

    def clip_line(pts):
        out, cur = [], []
        for p in pts:
            if max(abs(p[0]), abs(p[1])) <= lim:
                cur.append(p)
            else:
                if len(cur) > 1:
                    out.append(cur)
                cur = []
        if len(cur) > 1:
            out.append(cur)
        return out

    AREA = [('water', lambda t: t.get('natural') == 'water' or 'water' in t or t.get('amenity') == 'fountain'),
            ('park', lambda t: t.get('leisure') in ('park', 'garden', 'common') or t.get('landuse') in ('grass', 'recreation_ground', 'village_green', 'cemetery') or t.get('natural') == 'grassland'),
            ('pitch', lambda t: t.get('leisure') in ('pitch', 'playground')),
            ('wood', lambda t: t.get('natural') in ('wood', 'scrub')),
            ('parking', lambda t: t.get('amenity') == 'parking'),
            ('rail', lambda t: t.get('landuse') == 'railway'),
            ('plaza', lambda t: t.get('area') == 'yes' and t.get('highway') in ('pedestrian', 'footway', 'service') or 'area:highway' in t)]
    ACODE = {k: i for i, (k, _) in enumerate(AREA)}
    # impounded water, set below its quay or towpath between walls (city.js): 1 canals and locks, 2 docks and basins.
    # Ponds, lakes, fountains and reservoirs stay at street level; the tidal river comes from the skyline extract (rv).
    docks = []

    def dock_level(t):
        if t.get('water') in ('canal', 'lock') or t.get('waterway') in ('canal', 'lock'):
            return 1
        if t.get('water') in ('dock', 'harbour', 'marina') or t.get('waterway') == 'dock' or t.get('leisure') == 'marina':
            return 2
        # water=basin is also every fountain and park pond: only the named canal and dock basins (Battlebridge Basin,
        # Tobacco Dock) are set down
        nm = t.get('name', '')
        if t.get('water') == 'basin' and ('Basin' in nm or 'Dock' in nm) and 'Fountain' not in nm:
            return 2
        return 0
    for el in els:
        t = el.get('tags', {})
        if 'building' in t or 'building:part' in t:
            continue
        sk = shop_kind(t)
        if sk is not None and t.get('level', '0').strip() in ('0', '0;1', '0;-1', '') and t.get('location') != 'underground':
            ps = el_pts(el, fr)
            if ps:
                shop_pts.append((sum(p[0] for p in ps) / len(ps), sum(p[1] for p in ps) / len(ps), sk))
        if el['type'] == 'node':
            hwn = t.get('highway')
            if hwn in STREET_NODES or (t.get('public_transport') == 'platform' and t.get('bus') == 'yes' and hwn is None):
                x, z = fr(el['lat'], el['lon'])
                if math.hypot(x, z) < STREET_R and not kept_out(x, z, 2) and t.get('disused') != 'yes' and t.get('physically_present') != 'no':
                    if hwn == 'traffic_signals':
                        sig_pts.append((q(x), q(z)))
                    else:
                        lit = t.get('lit') == 'yes'
                        stop_pts.append((q(x), q(z), (1 if t.get('shelter') == 'yes' else 0) | (2 if lit else 0)))
                continue
            if t.get('natural') == 'tree':
                x, z = fr(el['lat'], el['lon'])
                if max(abs(x), abs(z)) < DETAIL and not kept_out(x, z, 2):
                    hh = num(t.get('height'))
                    trees += [q(x), q(z), int(round((hh or 0) * 10))]
                    tree_kind.append(tree_form(t))
            continue
        kind = None
        for k, f in AREA:
            if f(t):
                kind = k
                break
        closed = el['type'] == 'way' and el.get('geometry') and el['geometry'][0] == el['geometry'][-1]
        if kind and (el['type'] == 'relation' or closed):
            for outer, inners in rings_of(el, fr):
                o = clean_ring(outer, 0.4)
                if not o:
                    continue
                cx, cz = centroid(o)
                if max(abs(cx), abs(cz)) > DETAIL + 400:
                    continue
                if kind == 'water':
                    lv = dock_level(t)
                    if lv:
                        docks += [len(areas), lv]
                areas.append([ACODE[kind], flat(o)] + [flat(c) for c in (clean_ring(h, 0.4) for h in inners) if c])
            continue
        if el['type'] != 'way' or not el.get('geometry'):
            continue
        hw = t.get('highway')
        if hw in W and t.get('tunnel') not in ('yes', 'building_passage') and t.get('layer', '0')[:1] != '-' and t.get('area') != 'yes':
            w = num(t.get('width')) or W[hw]
            if hw in ('primary', 'secondary', 'trunk') and t.get('oneway') == 'yes':
                w *= 0.65
            for seg in clip_line(ring_pts(el['geometry'], fr)):
                seg = dp(seg, 0.3)
                road_segs.append((CLS.get(hw.replace('_link', ''), 2), w, seg))
                if t.get('name') and CLS.get(hw.replace('_link', ''), 2) <= 2:
                    named_segs.append((t['name'], seg))
                # one-way streets (and roundabouts) carry a fifth element, 1, their points in the direction of travel
                ow = t.get('oneway', 'yes' if t.get('junction') in ('roundabout', 'circular') else 'no')
                if ow == '-1':
                    seg = seg[::-1]
                one = ow in ('yes', '1', 'true', '-1')
                bl = bus_lanes(t, one)
                if ow == '-1':
                    bl = ((bl & 1) << 1) | ((bl & 2) >> 1)
                # bus lanes carry a sixth element (then the fifth is always there): 1 on the left kerb (of the points'
                # direction), 2 on the right, 3 both
                roads.append([CLS.get(hw.replace('_link', ''), 2), round(w, 1), 1 if t.get('bridge') == 'yes' else 0, flat(seg)] + ([1 if one else 0, bl] if bl else [1] if one else []))
        elif t.get('railway') in ('rail', 'subway', 'light_rail') and t.get('tunnel') != 'yes' and t.get('layer', '0')[:1] != '-':
            for seg in clip_line(ring_pts(el['geometry'], fr)):
                rails.append(flat(dp(seg, 0.5)))
        elif t.get('natural') == 'tree_row':
            pts = ring_pts(el['geometry'], fr)
            for a, b in zip(pts, pts[1:]):
                L = math.hypot(b[0] - a[0], b[1] - a[1])
                for s in range(int(L // 9) + 1):
                    u = s * 9 / max(L, 1e-6)
                    x, z = a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u
                    if max(abs(x), abs(z)) < DETAIL and not kept_out(x, z, 2):
                        trees += [q(x), q(z), 0]
                        tree_kind.append(tree_form(t))
        elif t.get('barrier') in ('hedge',) and False:
            pass

    # ------------------------------------------------------------------ the boroughs' tree inventories (borough_trees.py)
    n_map_trees = len(tree_kind)
    inv_stats = inventory_trees(RAW_OF(site), fr, trees, tree_kind, bring, areas, kept_out, ACODE)
    if inv_stats:
        info['tree_inventory'] = inv_stats

    # ------------------------------------------------------------------ shopfronts on the ground floors
    # ------------------------------------------------------------------ facade periods, by the building's own tags, then its street
    NG = 40.0
    ngrid = {}
    for nm, seg in named_segs:
        for a, b in zip(seg, seg[1:]):
            for gx in range(int(min(a[0], b[0]) // NG), int(max(a[0], b[0]) // NG) + 1):
                for gz in range(int(min(a[1], b[1]) // NG), int(max(a[1], b[1]) // NG) + 1):
                    ngrid.setdefault((gx, gz), []).append((nm, a, b))

    def named_road(x, z):
        best = (30.0, '')
        for gx in (int(x // NG) - 1, int(x // NG), int(x // NG) + 1):
            for gz in (int(z // NG) - 1, int(z // NG), int(z // NG) + 1):
                for nm, a, b in ngrid.get((gx, gz), ()):
                    d = seg_d(x, z, a, b)
                    if d < best[0]:
                        best = (d, nm)
        return best[1]

    eras, dsts, era_how = dress(drecs, site, named_road)
    style_n = {}
    for k, (bi, o, minh, hgt, st, t) in enumerate(bring):
        out_b[bi][0] = STY[dsts[k]]
        bring[k] = (bi, o, minh, hgt, STY[dsts[k]], t)
        style_n[dsts[k]] = style_n.get(dsts[k], 0) + 1
    era_n = [eras.count(e) for e in range(5)]

    fr_of, bgrid = frontages(bring, road_segs)
    sfl, sf_fill = shopfronts(bring, fr_of, bgrid, shop_pts)
    # street fronts of the period terraces: front doors, area railings and (Victorian houses) bay windows, as
    # [building, wall, kind]: kind 0 doors and railings, 1 doors and canted bays, 2 doors only (shop or office below)
    ef = []
    ef_n = [0, 0, 0]
    for k, (bi, o, minh, hgt, st, t) in enumerate(bring):
        e = eras[k]
        if e not in (1, 2):
            continue
        b = t.get('building', t.get('building:part', 'yes'))
        lv = num(t.get('building:levels')) or hgt / 3.3
        house = b in ('terrace', 'house', 'semidetached_house', 'detached', 'residential', 'yes', 'apartments') and lv <= 5.5 and drecs[k]['a'] < 700
        for i, m, n, L in fr_of(k):
            if L < 4.5 or L > 90:
                continue
            kd = 2 if ((bi, i) in sfl or not house) else (1 if e == 2 and lv <= 4.5 and drecs[k]['a'] < 400 else 0)
            ef += [bi, i, kd]
            ef_n[kd] += 1
    sf = []
    for (bi, ei), kd in sorted(sfl.items()):
        sf += [bi, ei, kd]
    sf_n = [sum(1 for v in sfl.values() if v == k) for k in range(5)]

    # ------------------------------------------------------------------ skyline (tall buildings beyond the detail map)
    sky = []
    try:
        sk = load('skyline')
    except FileNotFoundError:
        sk = []
    river = []
    seen = set()
    for el in sk:
        t = el.get('tags', {})
        if t.get('waterway') == 'river' and el['type'] == 'way' and t.get('name') == 'River Thames':
            river.append(flat(dp(ring_pts(el['geometry'], fr), 4)))
            continue
        if 'building' not in t and 'building:part' not in t:
            continue
        nm = t.get('name', '')
        if nm in ('BT Tower', 'The Shard', '30 St Mary Axe'):
            ps = el_pts(el, fr)
            if ps and nm not in landmarks:
                landmarks[nm] = [round(sum(p[0] for p in ps) / len(ps), 1), round(sum(p[1] for p in ps) / len(ps), 1)]
            continue
        for outer, _ in rings_of(el, fr):
            o = clean_ring(outer, 1.0)
            if not o:
                continue
            cx, cz = centroid(o)
            if max(abs(cx), abs(cz)) < DETAIL + 40:
                continue
            key = (round(cx), round(cz))
            if key in seen:
                continue
            seen.add(key)
            hgt, minh, _ = height_of(t, abs(area(o)), site, h32(el['id']))
            if area(o) < 0:
                o = o[::-1]
            sky.append([round(hgt, 1), round(minh, 1), colour(t.get('building:colour')) or '', flat(o)])

    water = river_water(fr)
    bridges, bnames = river_bridges(site, fr, water)
    odocks = outer_docks(fr)
    piers = river_piers(fr, water)
    shore = river_foreshore(els, fr, water)
    locks = lock_gates(els, fr, site)
    canals = canal_runs(site, fr)
    water = thin_far(water)
    # bus stops: one a place (a stop mapped as both a bus_stop and a platform node within 6 m counts once; the
    # coordinates are in tenths of a metre)
    stops = []
    for x, z, fl in sorted(set(stop_pts), key=lambda p: (-(p[2] & 1), p[0], p[1])):
        if all(math.hypot(x - a, z - b) > 60 for a, b, _ in stops):
            stops.append((x, z, fl))
    sigs = sorted(set(sig_pts))
    data = {
        'v': 1, 'site': site, 'attribution': '© OpenStreetMap contributors', 'licence': 'ODbL',
        'frame': {'lat0': fr.lat0, 'lon0': fr.lon0, 'rot': fr.rot, 'dx': fr.dx, 'dz': fr.dz},
        'landmarks': landmarks, 'b': out_b, 'e': ''.join(str(e) for e in eras), 'ef': ef, 'r': roads, 'a': areas, 'rl': rails, 't': trees, 'ts': ''.join(tree_kind), 'tn': n_map_trees, 'sf': sf, 'sky': sky, 'river': river,
        'rv': [[flat(o)] + [flat(hh) for hh in hs] for o, hs in water], 'bg': bridges, 'dk': docks,
        'od': [[flat(o)] + [flat(hh) for hh in hs] for o, hs in odocks], 'pr': piers, 'fs': shore, 'lk': locks, 'cn': canals,
        'bs': [v for p in stops for v in p], 'tl': [v for p in sigs for v in p],
    }
    p = os.path.join(OUT, f'{site}.json')
    with open(p, 'w') as f:
        json.dump(data, f, separators=(',', ':'))
    rep = {'site': site, 'buildings': len(out_b), 'heights': stats, 'styles': style_n, 'roads': len(roads), 'bus_lanes': sum(1 for r in roads if len(r) > 5), 'areas': len(areas), 'rails': len(rails),
           'trees': len(trees) // 3, 'tree_forms': {k: tree_kind.count(k) for k in sorted(set(tree_kind))}, 'shop_points': len(shop_pts), 'shopfronts': sf_n, 'eras': era_n, 'era_by': era_how, 'fronts': ef_n, 'shopfront_fill': sf_fill, 'skyline': len(sky), 'river_polys': len(water), 'docks': len(docks) // 2, 'outer_docks': len(odocks), 'piers': len(piers), 'foreshore': [sum(1 for f in shore if f[0] == k) for k in (1, 2, 3)], 'lock_gates': len(locks) // 3, 'bus_stops': [len(stops), sum(1 for p in stops if p[2] & 1)], 'signals': len(sigs), 'canal_runs': [len(canals), round(sum(math.hypot(c[i + 2] - c[i], c[i + 3] - c[i + 1]) for c in canals for i in range(1, len(c) - 3, 2)) / 10)], 'river_pts': sum(len(o) + sum(len(hh) for hh in hs) for o, hs in water), 'bridges': bnames, 'landmarks': landmarks, 'bytes': os.path.getsize(p), **info}
    print(json.dumps(rep, indent=1))
    return rep


# CC0 Poly Haven textures used for each wall family and the roofs (size = metres the texture spans)
TEX = {'brick': ('red_brick', 1.4), 'plaster': ('painted_plaster_wall', 2.0), 'stone': ('sandstone_blocks_05', 3.0),
       'concrete': ('concrete_layers_02', 2.0), 'roof': ('roof_slates_03', 3.0)}


def textures():
    d = os.path.join(OUT, 'tex')
    os.makedirs(d, exist_ok=True)
    idx = {}
    for fam, (aid, size) in TEX.items():
        e = {'size': size, 'src': f'Poly Haven {aid} (CC0)'}
        for key in ('diff', 'nor'):
            fn = f'{aid}_{key}_1k.jpg'
            if os.path.exists(os.path.join(RAW, 'tex', fn)):
                from PIL import Image
                out = fn.replace('_1k.jpg', '_512.jpg')
                Image.open(os.path.join(RAW, 'tex', fn)).convert('RGB').resize((512, 512), Image.LANCZOS).save(os.path.join(d, out), quality=84, optimize=True, progressive=True)
                e[key] = out
        if 'diff' in e:
            idx[fam] = e
    with open(os.path.join(d, 'index.json'), 'w') as f:
        json.dump(idx, f, indent=1)
    print('textures', list(idx))


if __name__ == '__main__':
    for s in (sys.argv[1:] or [k for k in SITES if os.path.exists(os.path.join(RAW, f'{RAW_OF(k)}.geojsonseq.gz')) or os.path.exists(os.path.join(RAW, f'{RAW_OF(k)}.json.gz'))]):
        bake(s)
    textures()
