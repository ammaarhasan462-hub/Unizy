"""End-to-end check of the dashboard Anatomy tab against a mocked Supabase (no real accounts touched).
Needs `python3 -m http.server 8765` in site/ (so /dashboard and /assets resolve) — run from the repo root:
  (cd site && python3 -m http.server 8766) & python3 tools/anatomy/e2e.py
Writes screenshots to /tmp/anat/."""
import asyncio, json, re, sys, time
from pathlib import Path
from playwright.async_api import async_playwright

OUT = Path("/tmp/anat"); OUT.mkdir(exist_ok=True)
BASE = "http://localhost:8766"
UID = "00000000-0000-4000-8000-000000000001"
MEDIC = "--econ" not in sys.argv
QUICK = "--quick" in sys.argv
N = 3 if QUICK else 14
NO_BOARD = "--noboard" in sys.argv
BOARD = {"total": 6, "rows": [{"rank": i + 1, "name": n, "uni": "ucl", "score": s, "me": False} for i, (n, s) in enumerate(
    [("Aisha K.", 38200), ("Tom R.", 44100), ("Priya S.", 51800), ("Jonah B.", 63900), ("Maya L.", 72400), ("Leo P.", 90100)])], "mine": None}


def mock(route):
    url = route.request.url
    path = re.sub(r"^https://[^/]+", "", url)
    body, status = [], 200
    if "/rest/v1/study_profile" in path:
        body = [{"uni": "ucl", "course": "Medicine MBBS BSc" if MEDIC else "Economics BSc (Econ)", "course_id": "x", "department": None, "year": 1}]
    elif "/rest/v1/my_modules" in path:
        body = [{"code": "MBBS0013", "added_at": "2026-10-01", "exam_date": None, "ucl_modules": {"code": "MBBS0013", "title": "Foundations of Health and Medical Practice", "level": 4, "credits": 15, "department": "UCL Medical School", "summary": "", "uni": "ucl"}}] if MEDIC else []
    elif "/rpc/my_plan" in path:
        body = {"plan": "pro"}
    elif "/rpc/touch_activity" in path:
        body = {"ok": True, "excluded": False}
    elif "/rpc/anatomy_me" in path:
        if NO_BOARD: status, body = 404, {"message": "not found"}
        else: body = {"admin": False, "best": {}}
    elif "/rpc/anatomy_board" in path:
        if NO_BOARD: status, body = 404, {"message": "not found"}
        else: body = BOARD
    elif "/rpc/anatomy_submit" in path:
        if NO_BOARD: status, body = 404, {"message": "not found"}
        else:
            a = json.loads(route.request.post_data or "{}")
            sc = a["p_ms"] + 2000 * a["p_misses"] + 2000 * a["p_hints"] + 5000 * a["p_reveals"]
            rows = [dict(r) for r in BOARD["rows"]] + [{"rank": 0, "name": "Ammaar H.", "uni": "ucl", "score": sc, "me": True}]
            rows.sort(key=lambda r: r["score"])
            for i, r in enumerate(rows): r["rank"] = i + 1
            body = {"saved": True, "score": sc, "best": sc, "pb": True, "prev": None, "board": {"total": 7, "rows": rows[:10], "mine": None}}
    elif "/rpc/" in path:
        body = None
    return route.fulfill(status=status, content_type="application/json", body=json.dumps(body))


async def shot(pg, name):
    await pg.screenshot(path=str(OUT / (name + ".png")))


async def main():
    errors = []
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader'])
        for mobile in ([False] if QUICK or not MEDIC else [False, True]):
            ctx = await b.new_context(viewport={'width': 390, 'height': 844} if mobile else {'width': 1440, 'height': 900},
                                      device_scale_factor=2 if mobile else 1, has_touch=mobile, is_mobile=mobile)
            await ctx.route("https://aayelwhshiboqyjdhnst.supabase.co/**", mock)
            await ctx.route("https://fonts.googleapis.com/**", lambda r: r.fulfill(status=200, content_type="text/css", body=""))
            sess = {"access_token": "t", "refresh_token": "r", "expires_at": int(time.time()) + 86400, "user": {"id": UID, "email": "a@b.c", "name": "Ammaar Hasan"}}
            await ctx.add_init_script("localStorage.setItem('unizy.session', %s); localStorage.setItem('unizy:tour1:%s','1'); localStorage.setItem('unizy:notrack','1'); localStorage.setItem('unizy:a2hs','1');" % (json.dumps(json.dumps(sess)), UID))
            pg = await ctx.new_page()
            pg.on('pageerror', lambda e: errors.append(str(e)))
            pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'GPU stall' not in m.text else None)
            tag = "m_" if mobile else ""
            await pg.goto(BASE + "/dashboard.html")
            await pg.wait_for_timeout(1500)
            nav_hidden = await pg.evaluate("document.querySelector('.db-nav a[data-tab=anatomy]').hidden")
            print(tag + "nav hidden:", nav_hidden)
            await shot(pg, tag + "0_home")
            await pg.evaluate("history.pushState(null,'','/dashboard/anatomy'); dispatchEvent(new PopStateEvent('popstate'))")
            await pg.wait_for_timeout(1500)
            await shot(pg, tag + "1_picker")
            if not MEDIC:
                print("gate text:", (await pg.inner_text('#db-anatomy'))[:120]); break
            await pg.click('a.an-card[href="/dashboard/anatomy/skull"]')
            await pg.wait_for_selector('#an-load[hidden]', state='attached', timeout=60000)
            await pg.wait_for_timeout(800)
            await shot(pg, tag + "2_lobby")
            await pg.click('.an-parts button[data-t="4"]')
            await pg.wait_for_timeout(1200)
            await shot(pg, tag + "3_lobby_peek")
            # Learn: round 1 copy (type the ghost letters), rounds 2-3 with hints
            await pg.click('[data-mode=learn]')
            await pg.wait_for_selector('#an-word', timeout=30000)
            await pg.wait_for_timeout(1200)
            await shot(pg, tag + "4_learn_copy")
            for rnd in range(1 if QUICK else 3):
                for k in range(N):
                    if rnd == 0:
                        word = await pg.evaluate("[...document.querySelectorAll('#an-word span.gh, #an-word span.cur')].map(s=>s.textContent).join('')")
                        if k == 2: await pg.keyboard.type('zz')  # wrong keys: shake, not counted in copy
                        await pg.keyboard.type(word.replace(' ', ''), delay=10) if not mobile else await pg.type('#an-in', word.replace(' ', ''))
                    else:
                        if k == 1 and rnd == 1:
                            await pg.wait_for_timeout(500); await shot(pg, tag + "5_learn_cue")
                        if k == 3:
                            await pg.click('[data-a=reveal]'); await pg.wait_for_timeout(1700); continue
                        for _ in range(30):
                            if await pg.evaluate("!document.querySelector('#an-word .cur')"): break
                            await pg.click('[data-a=hint]')
                    await pg.wait_for_timeout(520)
                if rnd < 2 and not QUICK:
                    await pg.wait_for_selector('#an-over:not([hidden])', timeout=5000)
                    if rnd == 0: await shot(pg, tag + "6_round_done")
                    await pg.click('#an-over .an-go')
                    await pg.wait_for_timeout(900)
                    if rnd == 1: await shot(pg, tag + "7_recall")
            if not QUICK:
                await pg.wait_for_selector('#an-over:not([hidden]) .an-final', timeout=8000)
                await pg.wait_for_timeout(600)
                await shot(pg, tag + "8_learn_done")
                await pg.click('#an-over [data-r=test]')
            else:
                await pg.evaluate("history.pushState(null,'','/dashboard/anatomy/skull/test'); dispatchEvent(new PopStateEvent('popstate'))")
            # Test mode
            await pg.wait_for_selector('#an-word', timeout=30000)
            await pg.wait_for_timeout(1500)
            await shot(pg, tag + "9_test")
            for k in range(N):
                if k == 0: await pg.keyboard.type('qq')
                for _ in range(30):
                    if await pg.evaluate("!document.querySelector('#an-word .cur')"): break
                    await pg.click('[data-a=hint]')
                await pg.wait_for_timeout(480)
                if k == 6: await shot(pg, tag + "10_test_mid")
            if not QUICK:
                await pg.wait_for_selector('#an-over:not([hidden]) .an-final', timeout=8000)
                await pg.wait_for_timeout(800)
                await shot(pg, tag + "11_test_done")
                await pg.click('#an-over [data-r=find]')
            else:
                await pg.evaluate("history.pushState(null,'','/dashboard/anatomy/skull/find'); dispatchEvent(new PopStateEvent('popstate'))")
            # Find it
            await pg.wait_for_selector('#an-prompt', timeout=30000)
            await pg.wait_for_timeout(1500)
            await pg.mouse.click(700 if not mobile else 195, 380 if not mobile else 600)
            await pg.wait_for_timeout(300)
            await shot(pg, tag + "12_find")
            for k in range(N):
                await pg.click('[data-a=skip]'); await pg.wait_for_timeout(1750)
            if not QUICK:
                await pg.wait_for_selector('#an-over:not([hidden]) .an-final', timeout=8000)
                await shot(pg, tag + "13_find_done")
            # other sets load and render
            for sid in (['organs'] if QUICK else ['organs', 'heart', 'legmuscles']):
                await pg.evaluate("history.pushState(null,'','/dashboard/anatomy/%s/explore'); dispatchEvent(new PopStateEvent('popstate'))" % sid)
                await pg.wait_for_selector('#an-load[hidden]', state='attached', timeout=60000)
                await pg.wait_for_timeout(1300)
                await shot(pg, tag + "14_explore_" + sid)
            await ctx.close()
        await b.close()
    print("errors:", [e for e in errors if 'Failed to load resource' not in e][:10])

asyncio.run(main())
