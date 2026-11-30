"""End-to-end check of the dashboard Quiz tab (and the Anatomy/Quiz menu switch) against a mocked Supabase.
Serves site/ through Playwright request interception; no real accounts are touched. Run: python3 tools/quiz/e2e.py (needs Playwright and Chrome). Screenshots go to /tmp/quiz-e2e/."""
import asyncio, json, re, sys, time
from pathlib import Path
from urllib.parse import unquote
from playwright.async_api import async_playwright
sys.path.insert(0, str(Path(__file__).parent))
import fixture as F

OUT = Path("/tmp/quiz-e2e"); OUT.mkdir(exist_ok=True)
SITE = Path(__file__).resolve().parents[2] / "site"
TYPES = {".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".webp": "image/webp", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json"}
UID = "00000000-0000-4000-8000-000000000001"
BOARD = {"total": 5, "rows": [{"rank": i + 1, "name": n, "uni": "ucl", "score": s, "me": False} for i, (n, s) in enumerate(
    [("Aisha K.", 41200), ("Tom R.", 52100), ("Priya S.", 63800), ("Jonah B.", 78900), ("Maya L.", 95400)])], "mine": None}
CALLS = []
NORM = lambda s: re.sub(r"\s+", " ", s or "").strip()
BY_FRONT = {NORM(c["front"]): NORM(c["back"]) for c in F.CARDS["ECON0013"]}
BY_BACK = {v: k for k, v in BY_FRONT.items()}


def make_mock(profile):
    def mock(route):
        req = route.request; url = unquote(req.url)
        path = re.sub(r"^https://[^/]+", "", url)
        body, status = [], 200
        if "/rest/v1/study_profile" in path:
            body = [profile]
        elif "/rest/v1/my_modules" in path:
            mods = F.MODS if "Medicine" not in profile["course"] else [{"code": "MBBS0013", "title": "Foundations of Health and Medical Practice", "level": 4, "credits": 15, "department": "UCL Medical School", "summary": "", "uni": "ucl"}]
            body = [{"code": m["code"], "added_at": "2026-10-01", "exam_date": None, "ucl_modules": m} for m in mods]
        elif "/rpc/my_plan" in path: body = {"plan": "pro"}
        elif "/rpc/touch_activity" in path: body = {"ok": True, "excluded": False}
        elif "/rpc/anatomy_me" in path: body = {"admin": False, "best": {}}
        elif "/rpc/quiz_me" in path: body = {}
        elif "/rpc/quiz_board" in path: body = BOARD
        elif "/rpc/quiz_submit" in path:
            a = json.loads(req.post_data or "{}"); CALLS.append(("submit", a))
            sc = a["p_ms"] + (5000 if a["p_mode"] == "test" else 2000) * a["p_misses"]
            rows = [dict(r) for r in BOARD["rows"]] + [{"rank": 0, "name": "Ammaar H.", "uni": "ucl", "score": sc, "me": True}]
            rows.sort(key=lambda r: r["score"])
            for i, r in enumerate(rows): r["rank"] = i + 1
            body = {"saved": True, "score": sc, "best": sc, "pb": True, "prev": None, "board": {"total": 6, "rows": rows[:10], "mine": None}}
        elif "/rest/v1/quiz_topic_counts" in path:
            codes = re.search(r"code=in\.\(([^)]*)\)", path).group(1).split(",")
            body = [c for c in F.COUNTS if c["code"] in codes]
        elif "/rest/v1/module_topics" in path and "code=eq." in path:
            code = re.search(r"code=eq\.([A-Za-z0-9]+)", path).group(1); body = F.TOPICS.get(code, [])
        elif "/rest/v1/module_flashcards" in path and "code=eq." in path:
            code = re.search(r"code=eq\.([A-Za-z0-9]+)", path).group(1); body = F.CARDS.get(code, [])
        elif "/rest/v1/review_cards" in path and req.method == "POST":
            CALLS.append(("deck", json.loads(req.post_data or "[]"))); body = None; status = 201
        elif "/rpc/" in path: body = None
        return route.fulfill(status=status, content_type="application/json", body=json.dumps(body) if body is not None else "")
    return mock


async def new_page(b, profile, mobile=False):
    ctx = await b.new_context(viewport={'width': 390, 'height': 844} if mobile else {'width': 1440, 'height': 900},
                              device_scale_factor=2 if mobile else 1, has_touch=mobile, is_mobile=mobile)
    await ctx.route("https://aayelwhshiboqyjdhnst.supabase.co/**", make_mock(profile))
    async def serve(route):
        path = route.request.url.split("://", 1)[1].split("/", 1)[1].split("?", 1)[0]
        f = SITE / path
        if f.is_file(): await route.fulfill(status=200, body=f.read_bytes(), headers={"content-type": TYPES.get(f.suffix, "application/octet-stream")})
        elif path.startswith("dashboard"): await route.fulfill(status=200, body=(SITE / "dashboard.html").read_bytes(), headers={"content-type": "text/html"})
        else: await route.fulfill(status=404, body=b"")
    await ctx.route("http://site.test/**", serve)
    await ctx.route("https://fonts.googleapis.com/**", lambda r: r.fulfill(status=200, content_type="text/css", body=""))
    sess = {"access_token": "t", "refresh_token": "r", "expires_at": int(time.time()) + 86400, "user": {"id": UID, "email": "a@b.c", "name": "Ammaar Hasan"}}
    await ctx.add_init_script("localStorage.setItem('unizy.session', %s); localStorage.setItem('unizy:tour1:%s','1'); localStorage.setItem('unizy:notrack','1'); localStorage.setItem('unizy:a2hs','1');" % (json.dumps(json.dumps(sess)), UID))
    pg = await ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    return ctx, pg, errs


async def answer_mc(pg, reverse=False, wrong_first=False):
    """Pick the right option for the card on screen (optionally a wrong one first). Returns True if a Next button needs pressing."""
    q = NORM(await pg.inner_text('#qz-q'))
    want = BY_BACK.get(q) if reverse else BY_FRONT.get(q)
    assert want, ('unknown prompt', q[:60])
    opts = await pg.query_selector_all('.qz-opts button')
    texts = [NORM(await o.inner_text()) for o in opts]
    # option text starts with its number key on desktop
    idx = [i for i, t in enumerate(texts) if t.endswith(want) or t == want]
    assert len(idx) == 1, ('right option not found once', q[:50], texts)
    if wrong_first:
        w = next(i for i in range(len(opts)) if i != idx[0])
        await opts[w].click(); await pg.wait_for_timeout(120)
        return 'wrong'
    await opts[idx[0]].click()
    return 'ok'


async def main():
    allerr = []
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome')
        econ = {"uni": "ucl", "course": "Economics BSc (Econ)", "course_id": "x", "department": None, "year": 2}
        ctx, pg, errs = await new_page(b, econ)
        await pg.goto("http://site.test/dashboard"); await pg.wait_for_selector('#db-home .hm-head', timeout=15000); await pg.wait_for_timeout(500)
        nav = await pg.evaluate("[...document.querySelectorAll('.db-nav a')].filter(a=>getComputedStyle(a).display!=='none').map(a=>a.dataset.tab)")
        print("econ nav:", nav); assert 'quiz' in nav and 'anatomy' not in nav
        assert await pg.query_selector('.hm-quiz'), 'quiz home card missing'
        assert not await pg.query_selector('a.hm-anat[href="/dashboard/anatomy"]'), 'anatomy card shown to non-medic'
        await pg.screenshot(path=str(OUT / "1_home.png"))
        await pg.click('.db-nav a[data-tab="quiz"]'); await pg.wait_for_selector('.qz-card', timeout=10000); await pg.wait_for_timeout(300)
        n = await pg.evaluate("document.querySelectorAll('a.qz-card').length"); print("playable cards:", n); assert n == 20
        await pg.screenshot(path=str(OUT / "2_picker.png"), full_page=True)
        await pg.click('a.qz-card[href="/dashboard/quiz/ECON0013/0"]'); await pg.wait_for_selector('.qz-modes'); await pg.wait_for_timeout(300)
        await pg.screenshot(path=str(OUT / "3_lobby.png"), full_page=True)

        # ---- Learn: read 12, pick 12 (one wrong), reverse 12 ----
        await pg.click('[data-mode="learn"]'); await pg.wait_for_selector('.qz-cardv')
        await pg.screenshot(path=str(OUT / "4_learn_read.png"))
        for i in range(12): await pg.keyboard.press('Enter'); await pg.wait_for_timeout(30)
        await pg.wait_for_selector('#qz-over:not([hidden]) .qz-go'); await pg.keyboard.press('Enter')
        await pg.wait_for_selector('.qz-opts button')
        for i in range(12):
            await pg.wait_for_selector('.qz-opts button:not([disabled])')
            if i == 2:
                await answer_mc(pg, wrong_first=True)
                await pg.screenshot(path=str(OUT / "5_learn_wrong.png"))
                await pg.click('#qz-btns .qz-go')
            else:
                await answer_mc(pg); await pg.wait_for_timeout(420)
        await pg.wait_for_selector('#qz-over:not([hidden]) .qz-go'); await pg.click('#qz-over .qz-go')
        for i in range(12):
            await pg.wait_for_selector('.qz-opts button:not([disabled])'); await answer_mc(pg, reverse=True); await pg.wait_for_timeout(420)
        await pg.wait_for_selector('.qz-final', timeout=5000); await pg.wait_for_timeout(200)
        await pg.screenshot(path=str(OUT / "6_learn_done.png"))
        deck = await pg.query_selector('[data-r="deck"]'); assert deck, 'no add-to-deck button after a slip'
        await deck.click(); await pg.wait_for_timeout(500)
        print("deck button:", await deck.inner_text())
        assert any(c[0] == 'deck' and len(c[1]) == 1 for c in CALLS), CALLS

        # ---- Test: one wrong pick ----
        await pg.click('[data-r="test"]'); await pg.wait_for_selector('.qz-opts button')
        for i in range(12):
            await pg.wait_for_selector('.qz-opts button:not([disabled])')
            if i == 4:
                await answer_mc(pg, wrong_first=True)
                if i == 4: await pg.screenshot(path=str(OUT / "7_test_wrong.png"))
            await answer_mc(pg); await pg.wait_for_timeout(700)
        await pg.wait_for_selector('.qz-final', timeout=8000); await pg.wait_for_timeout(300)
        await pg.screenshot(path=str(OUT / "8_test_done.png"))
        sub = [c[1] for c in CALLS if c[0] == 'submit'][-1]; print("test submit:", sub)
        assert sub["p_set"] == "ECON0013:0" and sub["p_mode"] == "test" and sub["p_cards"] == 12 and sub["p_misses"] == 1 and sub["p_ms"] > 0

        # ---- Match: one wrong pair, then clear every board ----
        await pg.click('[data-r="match"]'); await pg.wait_for_selector('.qz-match')
        await pg.screenshot(path=str(OUT / "9_match.png"))
        first = True
        while True:
            lefts = await pg.query_selector_all('.qz-tl:not([disabled])')
            if not lefts:
                if await pg.query_selector('.qz-final'): break
                await pg.wait_for_timeout(200); continue
            l = lefts[0]; k = await l.get_attribute('data-l')
            if first:
                other = await pg.query_selector('.qz-tr:not([disabled]):not([data-r="%s"])' % k)
                await l.click(); await other.click(); await pg.wait_for_timeout(150); first = False
                await pg.screenshot(path=str(OUT / "10_match_wrong.png"))
            await l.click(); await pg.click('.qz-tr[data-r="%s"]' % k); await pg.wait_for_timeout(80)
            if not await pg.query_selector('.qz-tl:not([disabled])'):
                await pg.wait_for_timeout(600)
                if await pg.query_selector('.qz-final'): break
        await pg.wait_for_timeout(300)
        await pg.screenshot(path=str(OUT / "11_match_done.png"))
        sub = [c[1] for c in CALLS if c[0] == 'submit'][-1]; print("match submit:", sub)
        assert sub["p_mode"] == "match" and sub["p_misses"] == 1 and sub["p_cards"] == 12

        # ---- Browse and the whole-module set ----
        await pg.goto("http://site.test/dashboard/quiz/ECON0013/0/browse"); await pg.wait_for_selector('.qz-browse li')
        nb = await pg.evaluate("document.querySelectorAll('.qz-browse li').length"); print("browse cards:", nb); assert nb == 12
        await pg.goto("http://site.test/dashboard/quiz/ECON0013/all"); await pg.wait_for_selector('.qz-modes')
        cnt = await pg.inner_text('.qz-count'); print("whole module:", cnt)
        await pg.click('[data-mode="test"]'); await pg.wait_for_selector('.qz-opts button')
        segs = await pg.evaluate("document.querySelectorAll('#qz-segs i').length"); print("whole-module test cards:", segs); assert segs == 20
        await pg.screenshot(path=str(OUT / "12_all_test.png"))
        # a topic with no cards in the fixture
        await pg.goto("http://site.test/dashboard/quiz/ECON0013/5"); await pg.wait_for_selector('.qz-hero')
        print("empty topic note:", await pg.inner_text('.qz-hero .qz-note'))
        # leaving and coming back keeps working
        await pg.goto("http://site.test/dashboard/quiz"); await pg.wait_for_selector('a.qz-card')
        txt = await pg.inner_text('a.qz-card[href="/dashboard/quiz/ECON0013/0"]'); print("topic card after play:", NORM(txt))
        await pg.click('.db-nav a[data-tab="home"]'); await pg.wait_for_selector('#db-home .hm-head'); await pg.click('.db-nav a[data-tab="quiz"]'); await pg.wait_for_selector('a.qz-card')
        allerr += errs; await ctx.close()

        # ---- mobile ----
        ctx, pg, errs = await new_page(b, econ, mobile=True)
        await pg.goto("http://site.test/dashboard/quiz"); await pg.wait_for_selector('a.qz-card', timeout=15000); await pg.wait_for_timeout(300)
        await pg.screenshot(path=str(OUT / "m1_picker.png"))
        await pg.goto("http://site.test/dashboard/quiz/ECON0013/1/test"); await pg.wait_for_selector('.qz-opts button'); await pg.wait_for_timeout(300)
        await pg.screenshot(path=str(OUT / "m2_test.png"))
        await pg.goto("http://site.test/dashboard/quiz/ECON0013/1/match"); await pg.wait_for_selector('.qz-match'); await pg.wait_for_timeout(300)
        await pg.screenshot(path=str(OUT / "m3_match.png"), full_page=True)
        allerr += errs; await ctx.close()

        # ---- medic: Anatomy, no Quiz ----
        med = {"uni": "ucl", "course": "Medicine MBBS BSc", "course_id": "x", "department": None, "year": 1}
        ctx, pg, errs = await new_page(b, med)
        await pg.goto("http://site.test/dashboard"); await pg.wait_for_selector('#db-home .hm-head', timeout=15000); await pg.wait_for_timeout(400)
        nav = await pg.evaluate("[...document.querySelectorAll('.db-nav a')].filter(a=>getComputedStyle(a).display!=='none').map(a=>a.dataset.tab)")
        print("medic nav:", nav); assert 'anatomy' in nav and 'quiz' not in nav
        assert not await pg.query_selector('.hm-quiz')
        await pg.goto("http://site.test/dashboard/quiz"); await pg.wait_for_selector('#db-quiz .db-hello')
        print("medic on /quiz:", NORM(await pg.inner_text('#db-quiz')))
        allerr += [e for e in errs if 'anatomy' not in e.lower()]; await ctx.close()

        # ---- dentistry course counts as medic ----
        dent = {"uni": "qmul", "course": "Dentistry BDS", "course_id": "x", "department": None, "year": 1}
        ctx, pg, errs = await new_page(b, dent)
        await pg.goto("http://site.test/dashboard"); await pg.wait_for_selector('#db-home .hm-head', timeout=15000); await pg.wait_for_timeout(300)
        nav = await pg.evaluate("[...document.querySelectorAll('.db-nav a')].filter(a=>getComputedStyle(a).display!=='none').map(a=>a.dataset.tab)")
        print("dentist nav:", nav); assert 'anatomy' in nav and 'quiz' not in nav
        await ctx.close()
        await b.close()
    real = [e for e in allerr if 'Failed to load resource' not in e]
    print("errors:", real or "none")
    print("ALL OK" if not real else "ERRORS")

asyncio.run(main())
