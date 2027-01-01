"""Render intro frames from the built site/ with headless Chrome (swiftshader).
Usage: [UNI=imperial] [SHOTS=dir] [PROGS=1] [TRIS=1] [SETTLE=s] python3 tools/city/render_intro.py desktop|mobile 0.25,0.36,0.56  -> /tmp/shots/in-*.png
Also prints the lag numbers for each frame (compare before and after; software rendering is slow, so only the change counts):
  intro starts (s: the clouds, right after the pick), engine up (s: the city built and shown), shader programs, city vertices (a far LOD copy that shares its near mesh's vertices counts once; a tiled instanced level counts every instance it can draw, userData.instTotal), and per frame: ms between frames, draw calls and triangles per frame, and GPU ms per frame where the GPU has a timer query (not under swiftshader).
TRIS=1 also lists each frame's triangles and draw calls by material key (and THREE.LOD level, L0 nearest): the 14 with the most
triangles, then the 8 with the most draw calls among the rest."""
import http.server, socketserver, threading, sys, time, os
from playwright.sync_api import sync_playwright
SITE=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "site")
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s,*a,**k): super().__init__(*a,directory=SITE,**k)
    def log_message(s,*a): pass
srv=socketserver.ThreadingTCPServer(("127.0.0.1",0),H); B=f"http://127.0.0.1:{srv.server_address[1]}"
threading.Thread(target=srv.serve_forever,daemon=True).start()
errs=[]
def route(r):
    u=r.request.url
    if u.startswith(B): return r.continue_()
    if "public_reviews" in u: return r.fulfill(json={"count":0})
    return r.fulfill(status=204, body="")
import os
UNI=os.environ.get("UNI","ucl")
SHOTS=os.environ.get("SHOTS","/tmp/shots")
os.makedirs(SHOTS, exist_ok=True)
S=SHOTS+"/in-"+("" if UNI=="ucl" else UNI[:3]+"-")
vp = {"width":1280,"height":800} if (len(sys.argv)<2 or sys.argv[1]!="mobile") else {"width":390,"height":844}
name = "m" if vp["width"]<500 else "d"
ps=[x for x in (sys.argv[2].split(",") if len(sys.argv)>2 else "0,0.14,0.25,0.36,0.47,0.56,0.64,0.73,0.82,0.95".split(","))]
with sync_playwright() as p:
    b=p.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--no-sandbox","--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist"])
    c=b.new_context(viewport=vp, device_scale_factor=1); c.route("**/*",route); pg=c.new_page(); pg.set_default_timeout(240000)
    pg.on("pageerror",lambda e: errs.append(f"pageerror: {e}"))
    pg.on("console",lambda m: errs.append(f"console {m.type}: {m.text[:600]}") if m.type=="error" or ("THREE" in m.text) else None)
    t=time.time(); pg.goto(B+"/?intro=1"); 
    pg.wait_for_function("window.__smgIntro && window.__smgIntro.state", timeout=60000)
    pg.wait_for_timeout(2500); pg.screenshot(path=S+name+"-picker.png")
    pg.evaluate(f"window.__smgIntroPick && window.__smgIntroPick('{UNI}')"); pg.wait_for_timeout(1200)
    pg.wait_for_function("window.__smgIntro && window.__smgIntro.state && window.__smgIntro.state.beginAt != null", timeout=240000)
    print("intro starts after %.1fs"%(time.time()-t))
    # the city streams in behind the clouds: 'engine up' is when it is built and shown (state.worldReady)
    pg.wait_for_function("window.__smgIntro.state.worldReady !== false", timeout=240000)
    print("engine up after %.1fs"%(time.time()-t))
    # where the start-up went (engine.js state.timing): wall ms to the data, the build, the prepare and the show, the
    # slices run, and the work of each phase of the build (busy, ms of main thread; the rest of the wall time is frames)
    tm = pg.evaluate("JSON.stringify(window.__smgIntro.state.timing || {})")
    try:
        import json as _j; tmd = _j.loads(tm); bz = tmd.pop("busy", {}) or {}
        print("startup %s; busy %.0f ms: %s" % (" ".join("%s %s" % kv for kv in tmd.items()), sum(bz.values()),
              ", ".join("%s %.0f" % kv for kv in sorted(bz.items(), key=lambda kv: -kv[1]))))
    except Exception as e:
        print("startup", tm, e)
    # lag probe: count draw calls and triangles over every render() call in a frame, and time the frames
    pg.evaluate("""(() => { const r = window.__smgIntro.debug.renderer, o = r.render.bind(r); window.__lag = { calls: 0, tris: 0 };
      r.render = (s, c) => { o(s, c); window.__lag.calls += r.info.render.calls; window.__lag.tris += r.info.render.triangles; }; })()""")
    print("lag programs %d, vertices %d (city %d)" % tuple(pg.evaluate("""(() => { const r = window.__smgIntro.debug.renderer; let v = 0, cv = 0;
      window.__smgIntro.debug.scene.traverse((o) => { if (o.isMesh && o.geometry && o.geometry.attributes.position && !o.userData.lodCopy) { const n = o.geometry.attributes.position.count * (o.isInstancedMesh ? (o.userData.instTotal ?? o.count) : 1); v += n;
        const k = o.material && o.material.userData && o.material.userData.key; if (k && String(k).startsWith('city')) cv += n; } });
      return [r.info.programs.length, v, cv]; })()""")))
    print("docks %s" % pg.evaluate("(() => { let n = null; window.__smgIntro.debug.scene.traverse((o) => { if (o.userData && o.userData.docks != null) n = o.userData.docks + ' (' + o.userData.dockLog + ')'; }); return n; })()"))
    # the city's trees: how many, their canopy lobes, and how many of each form (plane/large/small/slender/conifer)
    print("trees %s" % pg.evaluate("(() => { let n = null; window.__smgIntro.debug.scene.traverse((o) => { const t = o.userData && o.userData.trees; if (t) n = t.n + ' (' + t.lobes + ' lobes; forms ' + t.forms + ')'; }); return n; })()"))
    # the street scene (street.js): lamp columns, vehicles (at the stops, queued at the signals, parked) and bus shelters
    print("street %s" % pg.evaluate("(() => { let n = null; window.__smgIntro.debug.scene.traverse((o) => { if (o.userData && o.userData.street) n = JSON.stringify(o.userData.street); }); return n; })()"))
    LAG = """() => new Promise((res) => { const ts = []; let calls = 0, tris = 0, n = 0;
      const f = (t) => { ts.push(t); if (n > 0) { calls += window.__lag.calls; tris += window.__lag.tris; } window.__lag.calls = 0; window.__lag.tris = 0; n++;
        if (n < 6) requestAnimationFrame(f); else { const d = ts.slice(1).map((x, i) => x - ts[i]).sort((a, b) => a - b);
          res([d[Math.floor(d.length / 2)], calls / (n - 1), tris / (n - 1)]); } };
      window.__lag.calls = 0; window.__lag.tris = 0; requestAnimationFrame(f); })"""
    # GPU time per frame, where the browser has a real GPU and exposes EXT_disjoint_timer_query_webgl2 (swiftshader
    # does not: then nothing is printed). A query spans one whole frame, from one rAF to the next; the median of 8.
    GPU = """() => new Promise((res) => { const gl = window.__smgIntro.debug.renderer.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      if (!ext) return res(null);
      const qs = [], out = []; let n = 0, cur = null;
      const poll = () => { for (let i = qs.length - 1; i >= 0; i--) { const q = qs[i]; if (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
          if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) out.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(q); qs.splice(i, 1); } } };
      const f = () => { if (cur) { gl.endQuery(ext.TIME_ELAPSED_EXT); qs.push(cur); cur = null; } poll();
        if (n++ < 8) { cur = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, cur); requestAnimationFrame(f); }
        else { const t0 = performance.now(); const w = () => { poll(); if (qs.length && performance.now() - t0 < 3000) return requestAnimationFrame(w);
          out.sort((a, b) => a - b); res(out.length ? out[Math.floor(out.length / 2)] : null); }; w(); } };
      requestAnimationFrame(f); })"""
    TRIS = """() => new Promise((res) => { const r = window.__smgIntro.debug.renderer, m = new Map(), hooked = [];
      window.__smgIntro.debug.scene.traverse((o) => { if (!o.isMesh && !o.isLine && !o.isPoints) return;
        const b = o.onBeforeRender, a = o.onAfterRender; let t0 = 0, c0 = 0;
        const mat = Array.isArray(o.material) ? o.material[0] : o.material, p = o.parent;
        const lv = o.userData.lodLevel != null ? ' L' + o.userData.lodLevel : p && p.isLOD ? ' L' + p.levels.findIndex((l) => l.object === o) : '';
        const key = ((mat && mat.userData && mat.userData.key) || (mat && mat.name) || (mat && mat.type) || '?') + lv;
        o.onBeforeRender = function (...x) { t0 = r.info.render.triangles; c0 = r.info.render.calls; return b.apply(this, x); };
        o.onAfterRender = function (...x) { const e = m.get(key) || [0, 0]; e[0] += r.info.render.triangles - t0; e[1] += r.info.render.calls - c0; m.set(key, e); return a.apply(this, x); };
        hooked.push([o, b, a]); });
      requestAnimationFrame(() => { m.clear(); requestAnimationFrame(() => { hooked.forEach(([o, b, a]) => { o.onBeforeRender = b; o.onAfterRender = a; });
        res([...m.entries()].map(([k, [t, n]]) => [k, t, n]).filter((e) => e[2] > 0).sort((p, q) => q[1] - p[1])); }); }); })"""
    print("gpu timer %s" % ("yes" if pg.evaluate("!!window.__smgIntro.debug.renderer.getContext().getExtension('EXT_disjoint_timer_query_webgl2')") else "n/a (no EXT_disjoint_timer_query_webgl2: software rendering)"))
    pg.wait_for_timeout(3000)
    # SETTLE=s: wait s seconds more first. The engine steps its quality down (AO off, then the resolution and the
    # clouds' steps) every 30 drawn frames that are slow, which under swiftshader every frame is: a build that draws its
    # frames sooner reaches the lower steps sooner, and its frames look softer and cost less. Settled, before and after
    # are measured at the same step (the pixel ratio, printed with each frame, shows it)
    pg.wait_for_timeout(int(float(os.environ.get("SETTLE", "0")) * 1000))
    for v in ps:
        if v.startswith("f"):
            pg.evaluate(f"window.__smgIntro.jump(0); window.__smgIntro.state.forceFlash={int(v[1:])}")
            pg.wait_for_timeout(int(__import__("os").environ.get("WAITMS","2600")))
            pg.screenshot(path=S+name+f"-flash{v[1:]}.png"); pg.evaluate("window.__smgIntro.state.forceFlash=null"); continue
        fv=float(v)
        pg.evaluate(f"window.__smgIntro.jump({fv})"); pg.wait_for_timeout(int(__import__("os").environ.get("WAITMS","2600")))
        pg.screenshot(path=S+name+f"-{int(fv*1000):04d}.png")
        ms, calls, tris = pg.evaluate(LAG)
        gpu = pg.evaluate(GPU)
        pr = pg.evaluate("window.__smgIntro.debug.renderer.getPixelRatio()")
        print("lag at %s: %.0f ms a frame, %d draw calls, %.4fM triangles%s, pixel ratio %.2f" % (v, ms, calls, tris / 1e6, "" if gpu is None else ", gpu %.2f ms" % gpu, pr), flush=True)
        # TRIS=1: one frame's triangles and draw calls by material key (and the level of a THREE.LOD it is drawn at)
        if os.environ.get("TRIS"):
            rows = pg.evaluate(TRIS)
            for k, t, n in rows[:14]:
                print("  tris %8.4fM %4d draws  %s" % (t / 1e6, n, k))
            # and the most draw calls among the rest
            for k, t, n in sorted(rows[14:], key=lambda r: -r[2])[:8]:
                print("  draws %4d (%7.4fM tris)  %s" % (n, t / 1e6, k))
    # optional close-ups from fixed cameras (CAMS="x,y,z,lx,ly,lz;..." in the intro's metres, lit as at CAMP, default 0.47)
    for i, cam in enumerate([c for c in os.environ.get("CAMS", "").split(";") if c.strip()]):
        x, y, z, lx, ly, lz = [float(v) for v in cam.split(",")]
        pg.evaluate(f"window.__smgIntro.jump({float(os.environ.get('CAMP', '0.47'))})")
        pg.evaluate("""([x, y, z, lx, ly, lz]) => { const r = window.__smgIntro.debug.renderer, o = r.render;
          r.render = (s, c) => { if (c.isPerspectiveCamera && !c.__ov && !window.__camC) { window.__camC = c; const u = c.updateMatrixWorld.bind(c); c.__ov = true;
            c.updateMatrixWorld = (f) => { const v = window.__camO; if (v && c === window.__camC) { c.position.set(v[0], v[1], v[2]); c.up.set(0, 1, 0); c.lookAt(v[3], v[4], v[5]); } u(f); }; }
            o(s, c); };
          window.__camO = [x, y, z, lx, ly, lz]; }""", [x, y, z, lx, ly, lz])
        pg.wait_for_timeout(int(os.environ.get("WAITMS", "2600")) + 1500)
        pg.screenshot(path=S + name + f"-cam{i}.png")
    # programs again at the end: textures and furniture load in the background, so the start-up count varies run to run
    print("lag programs at end %d" % pg.evaluate("window.__smgIntro.debug.renderer.info.programs.length"))
    # PROGS=1: the programs by shader type, and the haze-patched ones by their cache key's custom part
    if os.environ.get("PROGS"):
        for n, c in pg.evaluate("""(() => { const m = new Map(); window.__smgIntro.debug.renderer.info.programs.forEach((p) => {
          const k = p.cacheKey || '', a = k.match(/atmo[^,]*/); const n = p.name + (a ? ' ' + a[0] : '');
          m.set(n, (m.get(n) || 0) + 1); }); return [...m.entries()].sort((a, b) => b[1] - a[1]); })()"""):
            print("  program %3d  %s" % (c, n))
    print("classes", pg.evaluate("document.documentElement.className"))
    if len(sys.argv)>3:
        pg.click("[data-testid=intro-skip]"); pg.wait_for_timeout(1500)
        print("after skip", pg.evaluate("document.documentElement.className"), pg.evaluate("!!document.getElementById('intro-root')"))
        pg.screenshot(path=S+name+"-after.png")
    b.close()
print("errors", errs[:8])
