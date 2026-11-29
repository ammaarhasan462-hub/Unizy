"""Screenshot the local Anatomy preview page (needs `python3 -m http.server 8765` in the repo root).
usage: python3 tools/anatomy/shoot.py out.png "set=skull&t=3" [out2.png "set=..."] ..."""
import sys, asyncio
from playwright.async_api import async_playwright


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader'])
        pg = await b.new_page(viewport={'width': 640, 'height': 640})
        pg.on('console', lambda m: print('console:', m.text) if m.type in ('error', 'warning') else None)
        pg.on('pageerror', lambda e: print('pageerror:', e))
        args = sys.argv[1:]
        for i in range(0, len(args), 2):
            out, qs = args[i], args[i + 1]
            await pg.goto('http://localhost:8765/tools/anatomy/preview.html?' + qs)
            await pg.wait_for_function('window.done === true', timeout=60000)
            await pg.locator('#h').screenshot(path=out)
        await b.close()

asyncio.run(main())
