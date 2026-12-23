#!/usr/bin/env python3
"""Species for the intro cities' trees, from the boroughs' own tree inventories.

Runs in GitHub Actions (.github/workflows/fetch-city-trees.yml): the shell where the city is refined cannot reach the
data portals. It downloads the GLA's London Public Realm Trees list (every borough's maintained trees, the City of
London's, TfL's and the Royal Parks', collated by the Greater London Authority; Open Government Licence v3.0) and writes
the trees inside each site's download box to tools/city/raw/<site>.trees.json.gz:

  {"src": url, "cols": {...}, "names": [species text, ...], "t": [lat * 1e6, lon * 1e6, name index, kind, height dm, ...]}

kind: 0 not known, 1 street (highway), 2 park, 3 other (housing, schools). bake_city.py matches each mapped tree the map
does not name to the nearest inventory tree, and adds the inventory's trees the map does not have.

Contains public sector information licensed under the Open Government Licence v3.0 (Greater London Authority).
"""
import csv, gzip, io, json, os, re, sys, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, 'raw')
# the same download boxes as .github/workflows/fetch-city-pbf.yml (min lon, min lat, max lon, max lat); King's reads LSE's
BOX = {'ucl': (-0.1610, 51.5075, -0.1068, 51.5417), 'imperial': (-0.2043, 51.4811, -0.1493, 51.5153),
       'qmul': (-0.0676, 51.5069, -0.0128, 51.5410), 'lse': (-0.1440, 51.4973, -0.0891, 51.5314)}
# newest first (London Datastore, dataset 2r45m)
URLS = [
    'https://data.london.gov.uk/download/2r45m/e62a6a1f-390d-4193-ae32-3aabd9846f36/Borough_tree_list_2025Nov.csv',
    'https://data.london.gov.uk/download/2r45m/a2a0ae91-cdf5-4bcd-8b23-2a40f1d854e9/Borough_tree_list_2021July.csv',
    'https://data.london.gov.uk/download/2r45m/c52e733d-bf7e-44b8-9c97-827cb2bc53be/london_street_trees_gla_20180214.csv',
]
UA = {'User-Agent': 'unizy-city-bake/1.0 (+https://unizy.uk)'}
LOG = []


def log(*a):
    s = ' '.join(str(x) for x in a)
    print(s, flush=True)
    LOG.append(s)


def fetch(url, path, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=300) as r, open(path, 'wb') as f:
                n = 0
                while True:
                    b = r.read(1 << 20)
                    if not b:
                        break
                    f.write(b)
                    n += len(b)
            log('  got', url, n, 'bytes')
            return n > 100000
        except Exception as e:  # noqa: BLE001
            log('  fetch failed', i + 1, url, repr(e)[:200])
            time.sleep(5 + 10 * i)
    return False


def norm(h):
    return re.sub(r'[^a-z0-9]+', '_', h.strip().lower()).strip('_')


def pick(cols, *names, contains=None):
    for n in names:
        if n in cols:
            return n
    if contains:
        for c in cols:
            if all(w in c for w in contains):
                return c
    return None


def num(v):
    try:
        return float(str(v).strip().replace(',', ''))
    except Exception:  # noqa: BLE001
        return None


def main():
    os.makedirs(RAW, exist_ok=True)
    tmp = '/tmp/trees.csv'
    src = None
    for u in URLS:
        if fetch(u, tmp):
            src = u
            break
    if not src:
        log('no tree list could be downloaded')
        return 1
    raw = open(tmp, 'rb').read()
    for enc in ('utf-8-sig', 'cp1252', 'latin-1'):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    del raw
    rd = csv.reader(io.StringIO(text))
    head = next(rd)
    cols = [norm(h) for h in head]
    log('header', head)
    ix = {c: i for i, c in enumerate(cols)}
    lat = pick(ix, 'latitude', 'lat', 'y_lat', contains=('lat',))
    lon = pick(ix, 'longitude', 'lon', 'long', 'lng', 'x_long', contains=('lon',))
    ea = pick(ix, 'easting', 'x', 'eastings', 'x_coord', 'xcoord', contains=('east',))
    no = pick(ix, 'northing', 'y', 'northings', 'y_coord', 'ycoord', contains=('north',))
    # every column that names the tree: its species (Latin) and its common name, so tree_form finds either
    namec = [c for c in cols if re.search(r'(species|taxon|latin|botanical|scientific|common|genus|display|tree_name|^name$)', c)
             and not re.search(r'(score|suitab|code|_id$|date|count)', c)]
    kindc = pick(ix, 'tree_location_type', 'location_type', 'tree_type', 'site_type', 'type', contains=('location', 'type'))
    hc = pick(ix, 'height', 'height_m', 'tree_height', 'height_metres', contains=('height',))
    boro = pick(ix, 'borough', 'local_authority', 'organisation', 'owner', contains=('borough',))
    log('columns: lat', lat, 'lon', lon, 'easting', ea, 'northing', no, 'names', namec, 'kind', kindc, 'height', hc, 'borough', boro)
    tobng = None
    if not (lat and lon):
        if not (ea and no):
            log('no coordinates found')
            return 1
        from pyproj import Transformer
        tobng = Transformer.from_crs('EPSG:27700', 'EPSG:4326', always_xy=True)
    out = {s: {'names': [], 'idx': {}, 't': []} for s in BOX}
    seen = {s: set() for s in BOX}
    kinds_seen, boros, rows, bad = {}, {}, 0, 0
    for row in rd:
        rows += 1
        if len(row) < len(cols):
            row = row + [''] * (len(cols) - len(row))
        y = num(row[ix[lat]]) if lat else None
        x = num(row[ix[lon]]) if lon else None
        if (x is None or y is None or not (50 < y < 53 and -1 < x < 1)) and tobng and ea and no:
            e, n = num(row[ix[ea]]), num(row[ix[no]])
            if e and n and 400000 < e < 600000 and 100000 < n < 300000:
                x, y = tobng.transform(e, n)
        if x is None or y is None or not (50 < y < 53 and -1 < x < 1):
            bad += 1
            continue
        sites = [s for s, (a, b, c, d) in BOX.items() if a <= x <= c and b <= y <= d]
        if not sites:
            continue
        nm = ' '.join(dict.fromkeys(row[ix[c]].strip() for c in namec if row[ix[c]].strip()))
        nm = re.sub(r'\s+', ' ', nm)[:80]
        kt = row[ix[kindc]].strip().lower() if kindc else ''
        kinds_seen[kt] = kinds_seen.get(kt, 0) + 1
        k = 1 if re.search(r'street|highway|road|pavement', kt) else 2 if re.search(r'park|open space|green|garden|cemetery|royal', kt) else 3 if kt else 0
        hh = num(row[ix[hc]]) if hc else None
        hd = int(round(hh * 10)) if hh and 1 < hh < 60 else 0
        if boro:
            bn = row[ix[boro]].strip()
            boros[bn] = boros.get(bn, 0) + 1
        for s in sites:
            key = (round(y, 6), round(x, 6))
            if key in seen[s]:
                continue
            seen[s].add(key)
            o = out[s]
            if nm not in o['idx']:
                o['idx'][nm] = len(o['names'])
                o['names'].append(nm)
            o['t'] += [int(round(y * 1e6)), int(round(x * 1e6)), o['idx'][nm], k, hd]
    log('rows', rows, 'without coordinates', bad)
    log('kinds', sorted(kinds_seen.items(), key=lambda t: -t[1])[:12])
    log('boroughs in the boxes', sorted(boros.items(), key=lambda t: -t[1])[:20])
    for s, o in out.items():
        n = len(o['t']) // 5
        p = os.path.join(RAW, f'{s}.trees.json.gz')
        with gzip.open(p, 'wt', compresslevel=9) as f:
            json.dump({'src': src, 'licence': 'OGL v3.0, Greater London Authority', 'cols': {'lat': lat, 'lon': lon, 'easting': ea, 'northing': no, 'names': namec, 'kind': kindc, 'height': hc},
                       'names': o['names'], 't': o['t']}, f, separators=(',', ':'))
        top = {}
        for i in range(2, len(o['t']), 5):
            top[o['names'][o['t'][i]]] = top.get(o['names'][o['t'][i]], 0) + 1
        log(s, n, 'trees,', len(o['names']), 'names,', os.path.getsize(p), 'bytes; top', sorted(top.items(), key=lambda t: -t[1])[:8])
    return 0


if __name__ == '__main__':
    rc = main()
    with open(os.path.join(RAW, 'trees.log'), 'w') as f:
        f.write('\n'.join(LOG) + '\n')
    sys.exit(rc)
