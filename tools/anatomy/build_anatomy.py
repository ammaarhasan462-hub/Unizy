#!/usr/bin/env python3
"""Build the Anatomy Recall models: site/assets/anatomy/<set>.bin (gzip) and site/assets/anatomy/sets.json.

Source geometry is the browser-ready repack of BodyParts3D 4.0 (male) and the HuBMAP female reference organs (v1.5)
from https://github.com/ashemag/human-atlas (code MIT, anatomy data CC BY 4.0). Fetch it once:

  git clone --filter=blob:none --no-checkout https://github.com/ashemag/human-atlas /tmp/ha && cd /tmp/ha
  git checkout HEAD -- public/models/atlas.json $(for i in $(seq 0 14); do echo public/models/body-$i.bin.gz; done)
  mkdir -p female && for i in $(seq 0 9); do git show d72b4f6:public/models/female-$i.bin.gz > female/female-$i.bin.gz; done
  git show d72b4f6:public/models/atlas-female.json > female/atlas-female.json

then:  python3 tools/anatomy/build_anatomy.py /tmp/ha

Each set file holds one mesh per target plus one "context" mesh, so a scene is ~10–20 draw calls. Per mesh, in order:
positions int16×3 (quantised to the set's box), pad to 4; normals int8×3, pad to 4; indices uint16 (uint32 if >65535
vertices), pad to 4. sets.json lists each mesh's counts, colour and target, so the page can slice the buffer.
"""
import gzip, json, math, re, sys
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from sets import SETS

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "site" / "assets" / "anatomy"
SRC = Path(sys.argv[1] if len(sys.argv) > 1 else "/home/claude/ext/human-atlas")

M = json.loads((SRC / "public/models/atlas.json").read_text())
FEM_JSON = SRC / "female/atlas-female.json"
if not FEM_JSON.exists():
    FEM_JSON = Path("/home/claude/ext/atlas-female.json")
F = json.loads(FEM_JSON.read_text())
_chunks = {}


def chunk(src, i):
    key = (src, i)
    if key not in _chunks:
        p = SRC / ("public/models/body-%d.bin.gz" % i if src == "m" else "female/female-%d.bin.gz" % i)
        if src == "f" and not p.exists():
            p = Path("/home/claude/ext/female/female-%d.bin.gz" % i)
        _chunks[key] = gzip.decompress(p.read_bytes())
    return _chunks[key]


def geom(src, part):
    buf = chunk(src, part["chunk"])
    v, n = part["vertexCount"], part["indexCount"]
    pos = np.frombuffer(buf, np.float32, v * 3, part["positions"]).reshape(-1, 3).astype(np.float64)
    nrm = np.frombuffer(buf, np.int16, v * 3, part["normals"]).reshape(-1, 3).astype(np.float64) / 32767.0
    idx = np.frombuffer(buf, np.uint32, n, part["indices"]).astype(np.int64)
    return pos, nrm, idx


def match(parts, pat):
    # "@L" / "@R" at the end keeps only meshes on that side of the body, for names the atlas doesn't give a side
    # (e.g. "mammary lobe@L"). In both atlases the body's right is negative x.
    side = None
    if pat.endswith("@L") or pat.endswith("@R"):
        pat, side = pat[:-2], pat[-1]
    if pat.startswith("re:"):
        r = re.compile(pat[3:])
        out = [p for p in parts if r.search(p["name"])]
    else:
        out = [p for p in parts if p["name"] == pat]
    if side:
        out = [p for p in out if ((p["bounds"][0][0] + p["bounds"][1][0]) / 2 < 0) == (side == "R")]
    return out


# ---- female → male alignment for the mixed "Organs" scene (least-squares scale + translation on shared landmarks)
def _centre(parts, name):
    ps = [p for p in parts if p["name"] == name]
    lo = np.min([p["bounds"][0] for p in ps], axis=0)
    hi = np.max([p["bounds"][1] for p in ps], axis=0)
    return (lo + hi) / 2


PAIRS = [("gallbladder", "Gallbladder"), ("caudate lobe of liver", "Caudate lobe of liver"), ("trachea", "Trachea"),
         ("rectum", "Rectum"), ("ascending colon", "Ascending colon"), ("transverse colon", "Transverse colon"),
         ("descending colon", "Descending colon"), ("fundus of urinary bladder", "Urinary bladder")]
_fp = np.array([_centre(F["parts"], a) for a, b in PAIRS])
_mp = np.array([_centre(M["parts"], b) for a, b in PAIRS])
_fc, _mc = _fp.mean(0), _mp.mean(0)
F2M_S = float(((_fp - _fc) * (_mp - _mc)).sum() / ((_fp - _fc) ** 2).sum())
F2M_T = _mc - F2M_S * _fc

# ---- colours (sRGB hex). Realistic tones, picked per target from its source system, with overrides.
SYS_COL = {"skeletal": "#e6d5b3", "muscular": "#a8443a", "nervous": "#e2c3b6", "cardiac": "#a23b36", "arterial": "#b8322b",
           "venous": "#40589e", "digestive": "#d08f7e", "respiratory": "#d9a3a0", "urinary": "#8e3d33", "endocrine": "#d6a06a",
           "lymphatic": "#7a3046", "sensory": "#e6d5b3", "connective": "#e6e1d6", "integumentary": "#d9b59c", "reproductive": "#c98a8a"}
NAME_COL = [(r"^Wall of|cardiac atrium|heart .* ventricle|interventricular septum", "#9e3530"), (r"tooth", "#f4efe2"), (r"cartilage", "#d9e3e3"), (r"Intervertebral disk", "#cfd9dc"), (r"White matter", "#efe7e0"),
            (r"ventricle$|Third ventricle|Fourth ventricle", "#6fa6c9"), (r"valve", "#eadbc8"), (r"liver", "#7b3024"),
            (r"bronchopulmonary segment", "#d99b9b"), (r"Spleen", "#6e2b3f"), (r"Pancreas", "#e2b277"), (r"kidney", "#8a3a2e"),
            (r"Urinary bladder", "#d8b48d"), (r"Gallbladder", "#5f8a4a"), (r"Stomach", "#d48a7a"), (r"Diaphragm", "#a8443a"),
            (r"vena cava|pulmonary vein|coronary sinus|great vein", "#40589e"), (r"pulmonary artery|pulmonary trunk", "#4c6ab0"),
            (r"aorta|coronary artery|marginal|Diagonal", "#c0352c"), (r"Wall of|atrium|cardiac atrium|heart .* ventricle|interventricular septum", "#9e3530"),
            (r"adrenal", "#d6a06a"), (r"Trachea|trachea|bronchus|hilus|carina", "#dcc6be"), (r"Esophagus", "#c98a78"),
            (r"lateral ventricle", "#6fa6c9"), (r"thymus", "#d8b3a0")]


def colour_for(name, system):
    for pat, c in NAME_COL:
        if re.search(pat, name):
            return c
    return SYS_COL.get(system, "#d9cfc0")


def build_set(s):
    targets, meshes = [], []
    clip_y = None
    if s.get("clip"):
        ref = [p for n in s["clip"]["ref"] for p in match((M if s["src"] == "m" else F)["parts"], n)]
        clip_y = min(p["bounds"][0][1] for p in ref) - s["clip"]["below"]
    groups = [(i, t["parts"]) for i, t in enumerate(s["targets"])] + [(-1, s["ctx"])]
    allpos = []
    raw = []
    for ti, pats in groups:
        pos_l, nrm_l, idx_l, cols, names = [], [], [], [], []
        base = 0
        for pat in pats:
            src = "m" if s["src"] in ("m", "mix") else "f"
            if pat.startswith("f:"):
                src, pat = "f", pat[2:]
            parts = match((M if src == "m" else F)["parts"], pat)
            assert parts or ti == -1, (s["id"], pat)
            for p in parts:
                pos, nrm, idx = geom(src, p)
                if s["src"] == "mix" and src == "f":
                    pos = pos * F2M_S + F2M_T
                if clip_y is not None:  # drop triangles entirely below the cut (long vessels leaving the heart)
                    tri = idx.reshape(-1, 3)
                    keep = (pos[tri][:, :, 1] >= clip_y).any(1)
                    tri = tri[keep]
                    used = np.unique(tri)
                    remap = -np.ones(len(pos), np.int64); remap[used] = np.arange(len(used))
                    pos, nrm, idx = pos[used], nrm[used], remap[tri].reshape(-1)
                    if not len(idx):
                        continue
                pos_l.append(pos); nrm_l.append(nrm); idx_l.append(idx + base); base += len(pos)
                cols.append((colour_for(p["name"], p["system"]), len(idx)))
                names.append(p["name"])
        if not pos_l:
            continue
        pos = np.concatenate(pos_l); nrm = np.concatenate(nrm_l); idx = np.concatenate(idx_l)
        # majority colour by triangle count
        tally = {}
        for c, n in cols:
            tally[c] = tally.get(c, 0) + n
        col = max(tally.items(), key=lambda x: x[1])[0]
        raw.append((ti, pos, nrm, idx, col, names))
        allpos.append(pos)
    P = np.concatenate(allpos)
    lo, hi = P.min(0), P.max(0)
    centre = (lo + hi) / 2
    half = np.maximum((hi - lo) / 2, 1e-6) * 1.0005
    # focus box (what the camera frames first): optional subset for sets with a lot of context
    radius = float(np.linalg.norm(hi - lo) / 2)
    defview = np.array(s.get("view", [0, 0, 1]), float); defview /= np.linalg.norm(defview)

    out = bytearray()
    def pad4():
        while len(out) % 4:
            out.append(0)

    for ti, pos, nrm, idx, col, names in raw:
        q = np.round((pos - centre) / half * 32767).clip(-32767, 32767).astype("<i2")
        n = nrm / np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-9)
        nq = np.round(n * 127).clip(-127, 127).astype("i1")
        big = len(pos) > 65535
        off = len(out)
        out += q.tobytes(); pad4()
        out += nq.tobytes(); pad4()
        out += idx.astype("<u4" if big else "<u2").tobytes(); pad4()
        meshes.append({"t": ti, "v": int(len(pos)), "i": int(len(idx)), "u32": 1 if big else 0, "c": col})
        if ti >= 0:
            t = s["targets"][ti]
            # area-weighted centroid
            tri = pos[idx.reshape(-1, 3)]
            area = np.linalg.norm(np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]), axis=1) / 2
            cen = (tri.mean(1) * area[:, None]).sum(0) / max(area.sum(), 1e-12)
            tlo, thi = pos.min(0), pos.max(0)
            d = cen - centre
            dl = np.linalg.norm(d)
            if dl > 0.18 * radius:
                v = 0.55 * d / dl + 0.45 * defview
            else:
                v = defview.copy()
            if t.get("view"):
                v = np.array(t["view"], float)
            v /= np.linalg.norm(v)
            # label anchor: the target's vertex furthest towards the camera
            anchor = pos[np.argmax(pos @ v)] if len(pos) < 400000 else cen
            anchor = 0.75 * anchor + 0.25 * cen
            label = t.get("name") or (t["answer"] + (" " + t["suffix"] if t["suffix"] else ""))
            targets.append({
                "id": t["id"], "name": label[:1].upper() + label[1:], "answer": t["answer"], "suffix": t["suffix"],
                "aliases": t["aliases"], "fact": t["fact"],
                "c": [round(float(x), 4) for x in (cen - centre)],
                "r": round(float(np.linalg.norm(thi - tlo) / 2), 4),
                "h": [round(float(x), 4) for x in (thi - tlo) / 2], "bc": [round(float(x), 4) for x in ((thi + tlo) / 2 - centre)],
                "a": [round(float(x), 4) for x in (anchor - centre)],
                "view": [round(float(x), 3) for x in v],
                "src": sorted(set(names))[:6]})
    # what the camera frames at the start: the structures being learnt, not the context around them
    tp = np.concatenate([pos for ti, pos, *_ in raw if ti >= 0])
    flo, fhi = tp.min(0), tp.max(0)
    fc = (flo + fhi) / 2 - centre
    fr = float(np.linalg.norm(fhi - flo) / 2)
    fh = (fhi - flo) / 2
    assert len(targets) == len(s["targets"]), s["id"]
    data = gzip.compress(bytes(out), 9, mtime=0)
    name = s["id"] + ".bin"
    (OUT / name).write_bytes(data)
    tris = sum(m["i"] for m in meshes) // 3
    print(f"{s['id']:12s} {len(meshes):3d} meshes {tris:7d} tris {len(out)/1e6:5.2f} MB raw {len(data)/1e6:5.2f} MB gz")
    return {"id": s["id"], "title": s["title"], "blurb": s["blurb"], "level": s.get("level", "Core"), "src": s["src"],
            "file": name, "bytes": len(out), "gz": len(data),
            "half": [round(float(x), 6) for x in half], "radius": round(radius, 4),
            "view": [round(float(x), 3) for x in defview], "fc": [round(float(x), 4) for x in fc], "fr": round(fr, 4), "fh": [round(float(x), 4) for x in fh], "tris": tris, "meshes": meshes, "targets": targets}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    print("female→male organ alignment: scale %.3f, shift %s" % (F2M_S, np.round(F2M_T, 3)))
    sets = [build_set(s) for s in SETS]
    man = {"v": 1, "credit": "3D anatomy: BodyParts3D © The Database Center for Life Science (CC BY 4.0); Human Reference Atlas female reference organs v1.5, HuBMAP (CC BY 4.0). Adapted (simplified, grouped and recoloured) via the open-source Human Atlas viewer.",
           "sets": sets}
    (OUT / "sets.json").write_text(json.dumps(man, separators=(",", ":"), ensure_ascii=False))
    print("wrote", OUT / "sets.json", round((OUT / "sets.json").stat().st_size / 1e3), "KB")


if __name__ == "__main__":
    main()
