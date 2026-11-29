"""Render the set picker thumbnails (site/assets/anatomy/thumbs/<set>.webp) from the real models.
Needs `python3 -m http.server 8765` in the repo root."""
import asyncio, io, json
from pathlib import Path
from PIL import Image
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "site/assets/anatomy/thumbs"
PICK = {"skull": "temporal", "arm": "humerus", "hand": "scaphoid", "leg": "femur", "foot": "calcaneus", "spine": "true",
        "brain": "frontal", "deepbrain": "hippocampus", "heart": "lv", "lungs": "rul", "organs": "liver",
        "armmuscles": "deltoid", "legmuscles": "rf",
        "knee": "acl", "teeth": "molars1", "eye": "iris", "orbit": "lr", "larynx": "thyroid", "throat": "tongue", "neck": "scm",
        "brainstem": "hemis", "brainarteries": "mca", "heartinside": "lv", "airways": "main", "bowel": "trans", "liver": "gb",
        "kidney": "pyramids", "malepelvis": "vas", "femalepelvis": "body", "breast": "lobes", "forearm": "fds", "handmuscles": "apb",
        "hipmuscles": "piri", "legfoot": "tp", "back": "long", "trunkwall": "eo", "pelvicfloor": "pc", "aorta": "arch",
        "armarteries": "brachial", "legarteries": "femoral", "veins": "ivc", "armveins": "cephalic", "legveins": "gsv"}


async def main():
    man = json.loads((ROOT / "site/assets/anatomy/sets.json").read_text())
    OUT.mkdir(parents=True, exist_ok=True)
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle', '--use-angle=swiftshader'])
        pg = await b.new_page(viewport={'width': 640, 'height': 480}, device_scale_factor=1)
        for s in man["sets"]:
            ti = [t["id"] for t in s["targets"]].index(PICK[s["id"]])
            await pg.goto(f'http://localhost:8765/tools/anatomy/preview.html?set={s["id"]}&t={ti}&glass=0.55&w=640&h=480')
            await pg.wait_for_function('window.done === true', timeout=60000)
            png = await pg.locator('#h').screenshot(omit_background=True)
            im = Image.open(io.BytesIO(png)).convert("RGBA")
            im.save(OUT / f'{s["id"]}.webp', "WEBP", quality=82, method=6)
            print(s["id"], (OUT / f'{s["id"]}.webp').stat().st_size // 1024, "KB")
        await b.close()

asyncio.run(main())
