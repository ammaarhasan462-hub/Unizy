# Intro realism: refinement backlog

The intros' cities are built from free sources only:

| Source | Licence | What it gives |
|---|---|---|
| OpenStreetMap, via the Geofabrik Greater London extract | ODbL; the intro shows "Map data © OpenStreetMap contributors" | Building footprints, heights and levels, streets, parks, water, rail and trees |
| Poly Haven textures | CC0 | Brick, render, stone, concrete and slate |
| Environment Agency LiDAR Composite DSM and DTM, 1 m (2022) | Open Government Licence v3.0; the intro credits "Heights © Environment Agency LiDAR (OGL)" | Heights of the buildings that OSM has no height or levels for |
| GLA London Public Realm Trees (the boroughs', the City's, TfL's and the Royal Parks' tree inventories, November 2025) | Open Government Licence v3.0; the intro credits "Trees © GLA (OGL)" | The species of the trees the map does not name, and the trees it does not have |

How the data flows:

1. `.github/workflows/fetch-city-pbf.yml` downloads the extract and writes `tools/city/raw/*.geojsonseq.gz`. The skyline extract (`skyline.geojsonseq.gz`) also carries the river surfaces (`water=river`) and the named bridges for the Thames and its bridges.
2. `.github/workflows/fetch-city-lidar.yml` runs `tools/city/lidar_heights.py` (needs numpy, tifffile, imagecodecs and pyproj, so CI only). It downloads the 5 km LiDAR tiles over each site from the survey download API, takes the last-return DSM minus the DTM, and writes the median height above ground under every footprint to `tools/city/raw/<site>.lidar.json.gz`. It runs monthly, the day after the extract.
3. `.github/workflows/fetch-city-trees.yml` runs `tools/city/borough_trees.py` quarterly: it downloads the GLA's tree list (200 MB CSV) and writes the trees in each site's box to `tools/city/raw/<site>.trees.json.gz` (King's reads LSE's), then rebakes.
4. `tools/city/bake_city.py` turns those into `site/assets/city/<site>.json` and `site/assets/city/tex/`.
   - The docks and basins beyond the 3 km map (`od`) also come from the skyline extract (`outer_docks` in `bake_city.py`), out to 7 km.
5. `web/components/intro/city.js` builds the geometry. It is called from `london.js` (UCL), `southken.js` (Imperial) and `cityworld.js` (Queen Mary, LSE and King's).
   - `street.js` adds the street scene round the campus (lamp columns, vehicles, bus shelters) from the bake's roads, bus stops (`bs`) and traffic signals (`tl`); `city.js` draws it, with the trees and chimneys, through its tiled instancing (`inst`).
   - King's (`kcl`, the Strand) has no extract of its own: `bake_city.py` reads LSE's raw files for it (`raw` in `SITES`), centred on the King's Building. Its hand-built campus is `kcl.js`: the King's Building's river front and the Great Hall.
6. If the data fails to load, the hand-built city is used instead.

The workflow runs monthly, so newly mapped buildings arrive on their own.

## How a refinement night works

1. Pick the top unticked item of the realism backlog, and the top unticked item of the lag backlog. Every night reduces lag as well as adding realism.
2. Branch from main.
3. Implement the changes, then rebake if needed with `python3 tools/city/bake_city.py`.
4. Render the before frames first, from a copy of `site/` and `render_intro.py`, because pulling a new build replaces `site/`.
5. Push the branch and wait for the "Build landing page" commit. Pull it, then render with `python3 tools/city/render_intro.py desktop 0.25,0.36,0.47,0.56` for UCL, and again with `UNI=imperial`, `UNI=lse`, `UNI=qmul` and `UNI=kcl`, each on desktop and mobile (needs Playwright and Chrome; frames go to `/tmp/shots`).
6. Read the lag numbers that `render_intro.py` prints for each run:
   - `engine up` time;
   - shader programs and vertices;
   - for each frame: ms between frames, draw calls and triangles.

   Under swiftshader, only the before → after change in these numbers means anything. Run the renders one at a time so the ms figures are not skewed, before and after interleaved, with `SETTLE=45`: the engine lowers its quality every 30 slow frames (AO, then the resolution and the clouds' steps), and under swiftshader every frame is slow, so a build whose frames come sooner is measured, and looks, a step lower unless both have settled (the pixel ratio printed with each frame shows the step; 0.75 settled on desktop). The `gpu` figure (a median of 8 frames) spreads less than the ms between frames (a median of 5).
7. Compare against the previous night's renders, which are kept in `tools/city/renders/`.
8. Merge to main only if the change is clearly better and nothing broke:
   - no console errors;
   - lag is lower, or at worst level within noise. No university or device may be clearly worse on engine up, ms per frame, draw calls or triangles. If a realism change adds lag, win it back the same night, for example with a cheaper far-distance path, a distance cut-off or fewer draw calls;
   - `engine up` within about 60 seconds under swiftshader;
   - the mobile render still works;
   - UCL, Imperial, LSE, Queen Mary and King's all still look right.
9. Tick the items. Add a line to the log at the bottom with the before → after lag numbers for each university, and save the 4-frame sheet to `tools/city/renders/<date>.jpg`.

Keep to these limits:

- Download stays under about 1.5 MB gzipped per city.
- Desktop stays under about 900k city vertices, and mobile under about 350k.
- No lag regressions (see step 8).
- Never use paid APIs or keys.
- No "Claude", "Anthropic" or "AI" wording on the site.

## Lag backlog (top = next)

- [x] **One shader program for all four wall families.** They ran the same patched shader under four cache keys, so it compiled four times at start-up.
- [x] **Low-poly tree canopies far off.** Use a `THREE.LOD` per 400 m tile: 80-triangle lobes near, 20 beyond 650 m. The canopies were the largest share of each aerial frame's triangles.
- [x] **No interior draw calls from the air.** The furnished reading rooms and halls (about 500 small draw calls) are hidden until the camera is within 300 m.
- [x] **One wall mesh per tile.** Put the four wall families in a texture array (or one atlas) so each 400 m tile is one wall draw instead of four. This cuts about 150–200 draw calls a frame.
- [x] **Cheaper far facades.** Beyond about 600 m, use a stripped facade program: no interior mapping, dressings or shopfront code, only the averaged window colour. Use it as a second material per tile, through the same `THREE.LOD`.
- [x] **Merge the landmarks and the water.** St Paul's, the BT Tower, the London Eye, the Albert Memorial, the Royal Albert Hall, the Natural History Museum and the V&A are merged per material (`mergeStatic` in `materials.js`; facade boxes stay as they are, because their windows come from each box's scale). The map's water areas and the river are one mesh. Boxes on the ground or on a roof have no bottom face (`groundBox`).
- [x] **Merge the interiors' furniture.** Merge the furniture (chairs, frames, lamp shades, gilt and so on) into a few instanced or merged meshes per material. Then the close-up shots draw tens of calls, not hundreds. (`mergeInterior` in `materials.js`, called from `engine.js`: every static part of each university's interior, one mesh per material. The scanned furniture was already instanced; the parts that move or get swapped, and UCL's `wood` parts that the upgrade picks out by size, stay apart.)
- [x] **Look at the 116 shader programs.** List them (renderer.info.programs) and fold materials that differ only in colour or roughness into shared programs. Also check the 22 plain `onBeforeCompile` ones. (Done 2026-11-21: `atmo()` keys a program by its shader code, not the material's name. Every unpatched material shares the haze program for its feature set, and the facades, foliage and triplanar surfaces share one program per patch family (`userData.prog`). Start-up programs fell from 86–151 to 43–49. `PROGS=1 render_intro.py` lists them.)
- [x] **The remaining programs.** About 32 of the 43–49 at start-up carry no haze key: the post-processing passes, the sky and cloud shaders, the shadow-depth variants and the unlit lamp materials. List them by cache key and see which variants (instancing, vertex colours, alpha test) can be shared or dropped. The `-ash` keys in `realism.js` and the city's `cityf` variants are separate patches and stay. (Done 2026-11-24: listed by cache key (`PROGS=file.json` in a copy of `render_intro.py` dumps `[name, cacheKey]`). Two were waste: the cloud shader, the heaviest, was compiled a second time for the screen before the picker though it is only drawn into `cloudRT`; and the interior's reflection was set on unlit `MeshBasicMaterial`s (bulbs, flames, shafts), so each compiled a second program mid-scroll (and was dimmed by it). Both gone: start-up 43–48 → 42–47, end of run 56–73 → 54–67. The rest are distinct: the post chain (GTAO, bloom's high pass, five blur kernel sizes and composite, output, grade), the sky's background, the two traffic shaders, six shadow-depth variants (instanced or not, instance colours, alpha-tested maps, side) and the unlit variants (instanced, vertex colours, transparent, mapped). Sharing those would change how things look.)
- [x] **Railings by distance.** The railings are still one city-wide mesh. Split them by tile into the wall `THREE.LOD`'s near level (no extra draw: merge them into a mesh that is already drawn, or accept the draw only on near tiles), so far tiles do not draw them at all. Bay windows are done: they are detail triangles that far tiles skip. (Done 2026-11-26 without splitting by tile, so with no new draw call: the runs are sorted by their distance from the campus, and each render draws only the contiguous index range within sight of the camera, an annulus round the campus out to where the shader has cut a railing to nothing (0.3 m a pixel, at up to 1.5 device pixels per CSS pixel and the screen's edge). From higher than that the mesh is not drawn at all. `city.js`, the railings' `THREE.LOD` holder.)
- [x] **Measure on a real GPU.** Swiftshader is CPU-bound. If a free GitHub Actions runner or a browser trace can give GPU frame times, add that to `render_intro.py`. (Done 2026-11-28 as far as it can go for free: GitHub's free hosted runners have no GPU (GPU runners are paid larger runners), so it cannot run in CI. `render_intro.py` now times each frame on the GPU with `EXT_disjoint_timer_query_webgl2` where the browser has it, one query from one rAF to the next, the median of 8, and prints `gpu N ms` after each frame's line; run it on a machine with a GPU for real GPU times. Swiftshader exposes the extension too, so it prints there, but that is the software rasteriser's time.)
- [x] **The interior's furniture by distance.** (Done 2026-11-28.) The furnished interior was drawn from 300 m, hidden inside its building: at UCL's 0.56 frame (250 m off) the scanned chairs, frames and books alone were 2.2M of the frame's 2.98M triangles. The furniture (the hand-built pieces in `furn` and the scanned ones the upgrade adds) is now on its own layer, which the camera sees only within 200 m of the interior (`NEAR_LAYER`, `NEAR_R` in `engine.js`), with the shelves' books and the table lamps' shades; the room's shell keeps the 300 m rule. At 120 m it was missed through UCL's open doors at 0.62 (140 m off), so 200 m.
- [x] **Tree canopies in the aerial frames.** At 0.36 the canopies (`city-leaf`) are 0.31–0.33M of UCL's 0.71M triangles and `cityfan-far` another 0.11M (`PROGS`-style breakdown: hook each mesh's `onAfterRender` and difference `renderer.info.render.triangles`). A cheaper far level (crossed quads or an impostor beyond about 1.2 km), or fewer lobes at the middle level. (Done 2026-12-01. `TRIS=1 render_intro.py` lists each frame's triangles by material and LOD level: the near level was the largest share, not the far one (UCL 0.47: 0.33M of 0.82M; Imperial 0.47: 0.51M of 1.09M). The lobes now have five levels per tile: 80 triangles near, 40 from 400 m, 20 from 650 m, half of them larger from 1100 m, and one blob a tree from 1800 m. The first three are index sets over one vertex buffer (`treeLevels` in `materials.js`: the base icosahedron's faces, halved along a perfect matching of them for the 40-triangle level, so no cracks), and the levels that draw every lobe share one instance buffer.)
- [x] **The interior's remaining draw calls.** Between 200 and 300 m (UCL 0.56) the room's shell still draws about 280 separate meshes: the gilt ribs and rails (`goldi`, about 150) and the kept-apart wood (`rl-wood`, about 125) that `mergeInterior` skips. Merge them per material once the upgrade has picked its parts out, or draw the shell from nearer than 300 m (check UCL's doorway at 0.56–0.6, and the halls' windows at the other four, first). (Done 2026-12-03: `mergeInterior` skipped every box and cylinder, because their face groups failed its one-group test; groups only matter to an array of materials, which it already leaves alone, so they are cleared and merged. It runs again once the upgrade has given UCL's picked-out wood its materials, keyed by layer too so the near-only furniture stays near-only. UCL 0.56: 574 → 258 draw calls desktop, 379 → 213 mobile; Imperial 473 → 393; Queen Mary 355 → 313; LSE 268 → 253.)
- [x] **The campus exteriors' small parts.** The hand-built campuses outside the interior still draw their parts one by one: Queen Mary's `stone-ash` is 100 draw calls at 0.47 (0.002M triangles), UCL's `stone2-ash` 47 at every frame, with `qm-iron`, `qm-gold` and `stone2-oct-ash` (`TRIS=1 render_intro.py` now lists the most draw calls after the most triangles). Merge them per material like `mergeInterior` does, after `stoneExterior` has swapped their materials by key, keeping anything that moves, is swapped or is lit apart (the clock faces, the doors). (Done 2026-12-05: `mergeCampus` in `engine.js` runs `mergeInterior` on the whole campus group too, leaving out the interior, the furniture and the clock hands, and the facade boxes (`/^facade/`: their windows come from each box's scale). `stoneExterior` changes the materials in place, so the merged meshes still get the ashlar by key. 0.47 desktop: UCL 202 → 146 draw calls, Imperial 359 → 200, LSE 216 → 144, Queen Mary 315 → 186, King's 224 → 142.)
- [x] **The campus's facade boxes, and what the merge still leaves.** The campuses' `facade*` boxes stay one draw each (UCL's `facade6-ash` 11 at every frame, Queen Mary's `facade1-ash` and `facade2-ash`), because the facade shader reads each box's size from its model matrix (`vSc` in `materials.js`). Carry the size in a vertex attribute instead (as the instanced path does from `instanceMatrix`) so they merge too. Also check why Queen Mary's `qm-iron` (11 draws at 0.47) did not merge (children, or a different attribute set), and the city's per-tile `city-chim` and `city-trunk` near levels (3–8 draws a frame each). (Done 2026-12-08 for the facade boxes: `mergeInterior` gives each merged facade box's vertices its own position, normal and size (`facP`, `facN`, `facSc`), and the merged mesh a copy of the facade material with `FAC_ATTR` defined, haze-patched and keyed like the original so `stoneExterior` still finds it. Desktop draw calls 4–21 fewer a frame at UCL, Imperial, Queen Mary and King's. `qm-iron` cannot merge as it is: its draws are the clock's hands (they move) and the instanced railings and lamps. The per-tile near levels move to the next item.)
- [x] **The city's per-tile instanced near levels.** `city-chim`, `city-trunk` and `cityfan` L0 still draw one call per 400 m tile in view (3–8 each a frame). Merge the near tiles' instances into one `InstancedMesh` per material with a per-instance distance cut in the vertex shader (or one LOD holder for the ring of tiles round the campus), keeping the far tiles' 'none' level. (Done 2026-12-10 for every instanced level, not only the near ones: `inst` in `city.js` keeps each tile's level choice (by its centre's distance, as its `THREE.LOD` did) but draws each level of a family with one `InstancedMesh` for all tiles (two: casting and not), and before each render copies in the instances of the 200 m cells in view at that level, only when that set changes. No distance cut in the shader, so the triangles counted are the triangles drawn; the cells cull four times finer than the tiles did, so fewer are drawn. When the shadow map is due (`tileView.shadowPending`, set by `engine.js`), the casting levels take every cell in range. `cityfan` and `cityrooft` are the walls' and roofs' per-tile LODs, not instanced: see the next item. The Imperial program moves there too.)
- [x] **The walls' and roofs' per-tile LODs, and Imperial's extra program.** `cityfan` / `cityfan-far` and `cityrooft` still draw one call per 400 m tile and level (UCL 0.47: 16 `cityfan-far` and 19 `cityrooft` L1 draws). They are plain meshes, so the instancing trick does not apply: merge the far tiles (beyond the far-facade distance, where the walls use the stripped program) into a few larger meshes by direction from the campus, or a `THREE.BatchedMesh` per program (multi-draw where the browser has it). Also: Imperial has one program more (47 → 48 at start-up), the merged facade variant beside the instanced terraces' facades; fold the instanced path into `FAC_ATTR` (an instanced box's size as the attribute) to share it. (Done 2026-12-12 for the walls and roofs: every tile's walls are one vertex buffer (roofs another) with the index laid out twice, every tile's triangles in a serpentine order over the tiles, then every tile's base triangles in the same order. Before each render (`tiledLevels` in `city.js`, a `THREE.LOD` holder's `update`) each tile picks its level by its centre's distance and is culled by its own bounding sphere, as its meshes were, and each run of consecutive tiles at one level (casting and not apart) is one draw, a range of that index: no upload, only the draw ranges change. The triangles drawn are the same. When the shadow map is due, the casting tiles are all drawn; the engine's warm-up and upload passes (culling off) draw everything once. Desktop draw calls 15–65% fewer, mobile 5–41%. Imperial's extra program moves to the next item.)
- [x] **Imperial's extra program and the glows'.** Imperial compiles one program more than the others (the merged facade variant, `FAC_ATTR`, beside the instanced facades), and the street's lamp glows one unhazed program at every university (2026-12-10). Share them, or drop the variant, and check the start-up count at each university. (Done 2026-12-15: listed by material (`renderer.properties`' current program): Imperial's third facade program was the plain one, for its landmarks' facade boxes (the Royal College of Music, the mansions, Battersea; 12 single meshes) and the campus's one lone brick box, beside the outer city's instanced facades and the campus's merged `FAC_ATTR` ones. Both now merge as `FAC_ATTR` (`mergeInterior`'s `single` and `only` options; `southken.js`, `engine.js`), so the plain program is never compiled, and the landmarks draw 12 boxes as 5 meshes. The glows already share the campuses' lamp heads' program (instanced `MeshBasicMaterial`): the street only compiles it earlier, at start-up; level at the end, as the 2026-12-10 log found.)
- [x] **A campus's small instanced parts.** (Done 2026-12-15, found from `TRIS=1`: UCL's `stone2` 7 draws, `colstone` 4, `iron` 3 at every aerial frame were instanced columns, balusters, railings and posts, which `mergeInterior` skipped.) `mergeCampus` now bakes each small instanced part of an unpatched material (no instance colours, at most 40k vertices) into its material's merged mesh, an instance at a time (`inst` option); the ashlar that `stoneExterior` swaps in later is world-space, so it looks the same.
- [x] **The gap's fill.** UCL desktop 0.47 leans up a little on one machine since the sun gap's ranges came back (2026-12-15: median 1000 → 1050 ms, swiftshader GPU 992 → 1052, with 5 fewer draws and 6% fewer triangles): they fill with the near facade program's fragments a part of the frame that was flat ground. Measure the gap's tile alone (hide it, `TRIS=1`), and if it is the cause give that tile the far facade program beyond 250 m, or skip its bay windows and shopfronts. (Measured 2026-12-17, nothing to change: in a copy of main's `site/` with the gap's 18 buildings cut to 0.3 m (`ucl.json`; cutting them out breaks the bake's indices), interleaved with the unchanged copy, UCL desktop 0.47 read 950 / 950 ms (GPU 963 / 980) without their walls against 967 / 1117 ms (GPU 981 / 943) with them, the same draws and triangles. Their facade fragments cost nothing that the run-to-run spread does not swamp; the 2026-12-15 lean was that spread. A far program for that tile would also have split a run of walls (one or two draws more).)
- [x] **The street's glows in one draw.** (Done 2026-12-17.) The lanterns' and headlamps' warm glows, the main roads' cool LED heads and the tail lamps were three instanced families of one octahedron, three draws wherever the street shows; now one family with each glow's colour per instance (`street.js`), the material white. 1–3 draws fewer a frame at every university, triangles the same.
- [x] **The far tiles' runs.** The serpentine order leaves the far level in a run a row in view (Imperial 0.47: 7 `cityfan-far` and 8 `cityrooft` L1 draws). An order that keeps the frustum's tiles together (by ring and bearing from the camera's usual side, or a Hilbert curve), or joining two runs across a hidden tile with few triangles, would cut that further; count the triangles either way. (Tried 2026-12-15: ring (650 m, 1200 m) and bearing from each university's camera at 0.46, counted from behind it. It cut runs at Imperial and Queen Mary but added them where the levels' own distances (720 m walls, 470 m roofs from the moving camera) cut across the rings: UCL mobile 0.36 `cityfan` L0 2 → 4 and `cityrooft` L1 3 → 6, King's mobile 0.36 +4. Back to the serpentine. A rough frustum simulation over the five camera paths (Hilbert, serpentine by rows or columns, rings and bearings from the campus or the camera) put every order within about 15% of the serpentine, so the gain left here is small: a few draws a frame.) (Done 2026-12-19 the other way: a run joins the next run at its level across tiles out of view when they carry at most `GAP_JOIN` index entries (2000, about 670 triangles) at that level (`tiledLevels` in `city.js`); the hidden tiles are drawn and clipped, one draw where there were two. Measured first in a patched copy of main's build at UCL, Imperial and Queen Mary desktop and UCL, King's and LSE mobile over 0 / 1500 / 6000 / 30000 entries and no cap: 1500 saved 1–4 draws a frame with triangles within +0.1%; 6000 one or two more for +0.3–1.2% triangles; no cap up to 9 more for +5–17%.)
- [x] **Start-up time.** Engine up is 20–29 s on desktop under swiftshader (6–11 s mobile), the slowest of the lag numbers to move. Put `performance.mark`s round the build generator's slices (`buildCityGen`'s parse, tiles, walls, roofs, instancing, street; the campus; `mergeCampus`; the warm-up and upload passes in `engine.js`), print them from `render_intro.py`, and cut the largest: work done twice, geometry built and then dropped, a slice that blocks without yielding. (Done 2026-12-22: the generators yield a phase's name where it starts (`yield 'city:ground'`), `engine.js`'s slices sum each phase's main-thread work into `state.timing.busy`, and `render_intro.py` prints a `startup` line: the slices run, the wall ms to the data, built, prepared and shown, and the busy ms by phase. UCL desktop: 3.8 s of work in 76 slices over 25 s; the rest was waiting between slices, each slice about 50 ms and then a frame of about 330 ms. The slices were sized by what a frame costs the main thread (`frameMs`, 7 ms under swiftshader), but the frames wait on the GPU. Now a slice is also at least half a drawn frame's real cost without the slices in it (`gpuMs`, measured over 30 ms), once the intro has begun: desktop engine up about 40–50% lower. The largest work left: `prepare:upload` 0.9–2 s, `city:ground` 0.4–1.4 s, `city:buildings` 0.3–1 s; see the next item.)
- [x] **Start-up's work.** With the waits gone, engine up is mostly work: `startup` lines (desktop busy 4–5.5 s, mobile 2.7–4 s). The largest: `prepare:upload` (drawing every part once into the 16 × 16 target: vertex work under swiftshader, culling off), `city:ground` (the 4096² ground canvas: 22,000 + 60,000 speckles, each its own `fillStyle` string to parse, and up to 4,000 more a park; bucket them by a few shared colours, or paint them into an `ImageData`), `city:buildings`, and on Queen Mary `city:river-mask` (0.9 s mobile). Mobile engine up is set by the work, not the waits (its frames are cheap). (Done 2026-12-24 for `city:ground`; the rest is split into part 2. Measured first in a page of its own under the same swiftshader Chrome, a 4096² canvas: the 60,000 grain dots, each its own colour string and `fillRect`, took about 105 ms; they are now a tile a quarter of the map across holding its share of the dots, filled over the map as one pattern (about 15 ms; at 6% the repeat does not show, and the random stream is moved on as if each dot had been drawn, so nothing after it changes). The 22,000 block speckles and the parks' speckles are bucketed by a colour quantised to steps of 6 and drawn a colour at a time (52 → 37 ms in the bench). Tried and dropped: each bucket as one path (rasterising it cost more than the parsing saved), the contact shadows as one path (681 ms against 61), the roads as one path a width (no faster). `city:ground` busy 15–50% lower at every university and device, for example Imperial desktop 742 → 376 ms, Queen Mary mobile 632 → 331 ms, UCL desktop 600 → 472 ms over four runs each.)
- [x] **Start-up's work, part 2.** The largest left (`startup` lines, 2026-12-24): `prepare:upload` (1.2–1.5 s desktop, 0.8–1.4 s mobile; the 16 × 16 warm-up draw of every part, culling off), `city:buildings` (0.3–1 s), `city:tiles` (0.1–0.5 s) and Queen Mary's `city:river-mask`. Also `city:trees` and `city:tree-meshes`, 40–110 ms dearer since the tree budget by the camera's frames (UCL desktop 34 / 74 → 61 / 167 ms): the two plantings make a small array for every tree they turn away (mkTree), and their garbage seems to land in the next phase; pool them, or turn a tree away before it is made where its cell is already full. (Done 2026-12-26 for `prepare:upload` and the warm-up: the passes only exist to upload, but each drew every part of the world with culling off, and under software rendering their vertex work held the build up for 6–7 s of wall time between "built" and "prepared" on desktop (the main thread blocked on the GPU process behind it). Now both draw through `bare()` in `engine.js`: every draw goes through the renderer as before (program compiled and bound, textures, buffers and index uploaded, the shadow pass's depth programs too) but with a zero-length range, so no vertices are shaded. Prepare's wall time 7.3–8.1 → 1.4–1.7 s desktop (King's 1.3 → 0.8), 1.5–2.0 → 0.8–1.0 s mobile; engine up 13–37% lower on desktop. The rest moves to part 3.)
- [x] **Start-up's work, part 3.** What is left (`startup` lines, 2026-12-26): `city:buildings` (0.3–0.9 s desktop), `prepare:upload`'s remaining 0.7–1.2 s desktop (now the buffer copies and the instance fills: check whether the 6-part batches can be fewer, or the tiled instancing's culling-off fill skipped where `inst` already holds every cell), `city:ground` (0.1–0.6 s), `city:tiles` (0.2–0.4 s), Queen Mary's `city:river-mask` (0.6 s); and `city:trees` / `city:tree-meshes` (the plantings make a small array for every tree they turn away, mkTree, and the second pass keeps the turned-away ones: pool them, or turn a tree away before it is made where its cell is already full). (Done 2026-12-29 for `city:buildings`, `city:tiles` and `city:water`, found with a CPU profile of the start-up (Chrome's sampling profiler over a copy of main's build, self time by function and column of the chunk): the largest JavaScript was `onRiver`, 0.4 s at UCL desktop, then `Buf.geo` 0.25 s. `onRiver` tested every edge of the river's outline (1,500–2,000 edges a site, its box taking in most of the map) for every building, dock vertex and water triangle; each outline's edges are now indexed once, by 25 m band of z for the crossing test and by 25 m cell for the distance, and give the same answer (checked against the old test on 62,000 points a site, no mismatch; 30–60 times faster). `Buf.geo` filled its byte normals and colours with `Int8Array.from` and a map function; plain loops now. Desktop busy: `city:buildings` UCL 1012 → 565 ms, Imperial 826 → 497 ms, LSE 682 → 539 ms; `city:tiles` 30–60% lower everywhere. The rest moves to part 4.)
- [x] **Start-up's work, part 4.** What is left (`startup` lines and the profile, 2026-12-29): `prepare:upload` (0.9–1.7 s desktop: in the profile it is the GPU's own `bufferData` 0.5 s and `texSubImage2D` 0.4 s, so fewer or smaller buffers, not less JavaScript: the walls' `aB` is four floats a vertex, and `uv` two, where half floats would do), `city:ground` (0.35–0.9 s; the canvas's `fill` 0.3 s in the profile: the areas' and roads' paths), the instancing's packing (`Matrix4.toArray` and `decompose` an instance, 0.15–0.2 s), Queen Mary's `city:river-mask` (0.6 s), and `city:trees` / `city:tree-meshes`. Swiftshader's spread is large here (`prepare:upload` 0.3–0.9 s between two runs of the same build at Queen Mary mobile): compare medians of repeats. (Done 2026-12-31 for Queen Mary's `city:river-mask` and the cloud noise, found with a CPU profile of Queen Mary's start-up from the pick: the largest JavaScript was a point-in-polygon test, 0.44 s self, which was not the river's mask but `buildBridges`' walk of every road and railway in 1.5 m steps against every dock (`wet`, for the decks where streets cross the canals), counted under the mask's phase; then the clouds' 3D noise, 0.33 s, which every world makes again when it is created, so after the pick at Imperial, LSE, Queen Mary and King's. The docks' edges are now indexed by 10 m band of z and a stretch of road whose box meets no dock's box is skipped: the same answers (checked against the old test on 242,000 points and every outline's corners, no mismatch), `city:river-mask` + the new `city:bridges` phase 607 → 20 + 144 ms at Queen Mary desktop. The noise's voxels are made once a page and kept (the world behind the picker has made them), and its 8- and 16-cell Worley layers are worked out once a voxel, not twice (the same bytes; 470 → 300 ms where it is still made). And the trees' far blob (from 1300 m) is a lumpy octahedron stood on a face, 8 triangles where the icosahedron was 20, grown to the same outline (`blobGeometry` in `materials.js`): the largest share of the aerial frames' trees (Queen Mary desktop 0.36: 0.093M of 0.395M triangles). The rest moves to part 5.)
- [ ] **Start-up's work, part 5.** What is left (profile of Queen Mary desktop's start-up, 2026-12-31: 12 s sampled, 7.3 s of it the GPU process's wait): the GPU's `bufferData` 0.45 s and `texSubImage2D` 0.28 s (`prepare:upload`, 0.85–1.2 s desktop busy: the walls' `aB` as four 16-bit integers, the seed stored as its integer of 997, the wall's length and top at 1/16 m, would take 8 bytes a vertex off 42, but the window layout reads the length, so check the bays do not move; the ground canvas's 64 MB upload), the canvas's `fillRect` 0.38 s and `fill` 0.26 s (`city:ground`, 0.45–0.8 s busy), `getProgramInfoLog` 0.28 s (the compile's wait, read once a program), the instancing's `Matrix4.toArray` 0.09 s, the river mask's `getImageData` 0.08 s (a GPU canvas read back), and the old world's dispose on the pick (`setSize` and `forceContextLoss`, 0.13 s, inside the title card's 700 ms). Under swiftshader the start-up after the pick is held by the frames as much as the work (Queen Mary desktop: 0.4 s less busy, engine up level): the city's data is parsed between the clouds' first frames, each about a second.

## Realism backlog (top = next)


- [x] **Shopfronts.** Put ground-floor shopfronts on high streets (Tottenham Court Road, Euston Road, Marchmont Street, Gloucester Road, Old Brompton Road):
  - use OSM `shop=*` and `amenity=*` nodes inside or next to a footprint to flag the building;
  - draw glazed fronts with fascia bands and warm interiors.
- [x] **Facade eras and dressings:**
  - Georgian stock brick with a rusticated stucco ground floor and black railings;
  - Victorian red brick with stone dressings and bay windows;
  - inter-war Portland stone;
  - 1960s concrete;
  - choose by `start_date`, `building:architecture` or `heritage`, then by street.
- [x] **Heights for guessed buildings.** Fill buildings whose height was guessed (about 40% at UCL) using Environment Agency LiDAR. Use the National LIDAR Programme DSM minus the DTM, at 1 m, under the Open Government Licence; download it in CI from environment.data.gov.uk and take the median per footprint.
- [x] **Roofs:**
  - mansards with dormers on terraces over 3 storeys;
  - parapets with copings;
  - roof terraces and plant on large flat roofs;
  - skylights;
  - lead-grey zinc on modern roofs.
- [x] **The Thames.** Draw the real river from `river` in the baked data, and fit `riverX` (and the cloud shader's copy, `RIVER_GLSL`) to the real centreline. Add the bridges: Waterloo, Westminster and Vauxhall.
- [x] **The Thames, part 2:**
  - the tide: the river sits flush with the streets, so the bridges ramp down to meet it. Lower the water by about 4 m and draw the Embankment's granite river walls (and the South Bank's), so the decks run level onto the banks;
  - boats: the moored barges and the river buses, and the lit pleasure boats along the Embankment;
  - Westminster's lamps and Albert Bridge's lights strung along its chains;
  - (done 2026-11-19: the water 4.5 m down between granite walls, the Embankment's lamps and festoons, moored and moving boats, the suspension bridges' bulbs. The rest is split into part 3.)
- [x] **The Thames, part 3:**
  - the docks (`water=dock`) and the Lea's outlines round Queen Mary: bake them with the river so they are lowered and walled too (needs `bake_city.py` and a refetch);
  - (done 2026-11-21: the canals, locks, docks and basins inside each map are set below their towpaths and quays between walls, with narrowboats and decks where streets cross. No refetch was needed: the site extracts already carry them. The Lea's tidal outlines were already lowered with the river. The rest is split into part 4.)
- [x] **The Thames, part 4:**
  - the docks and basins beyond the 3 km map (Limehouse Basin, Shadwell Basin and the West India Docks at Queen Mary, City Road Basin at LSE, the Regent's Canal at King's Cross for UCL): draw them in the outer ring, lowered and walled like the river;
  - (done 2026-11-24: the docks and basins beyond the map, from the skyline extract, at all five universities. The skyline extract now also keeps the piers and moorings, ready for part 5. The rest is split into part 5.)
- [x] **The Thames, part 5:**
  - moor the boats at the real piers (OSM `man_made=pier`: Westminster, Embankment, Festival, Bankside, Tower) and the mapped houseboat moorings at Chelsea, in place of the procedural spacing. The skyline extract has them since 2026-11-24 (505 piers and jetties, 196 moorings); `bake_city.py` must write the river piers near each site (for example as `pr`), and `bridges.js` moor along them;
  - (done 2026-11-26: the piers, pontoons, jetties and moorings as `pr`, drawn from their outlines with brows, waiting rooms and piles, and the boats moored at them. The rest is split into part 6.)
- [x] **The Thames, part 6:**
  - the piers' detail close up: the passenger piers' signs and canopies (Westminster's, Embankment's), Tower Millennium Pier's glazed roof, the brows' lattice sides, mooring bollards and fenders along the pontoons;
  - Westminster Bridge's triple-lantern lamp standards, and the dolphin lamps' shape on the Victoria Embankment;
  - (done 2026-11-28: the passenger piers' name boards at the head of their brows and canopies over their boarding sides, the brows' lattice sides, timber fenders and bollards along the pontoons' open-water edges, Westminster Bridge's triple-lantern standards, the dolphin lamps' bases, collars and crowns. Tower Millennium Pier's glazed roof needs the pier's name from the bake, so it moves to part 7 with the rest.)
- [x] **The Thames, part 7:**
  - Tower Millennium Pier's glazed roof: `bake_city.py` has no names in `pr`; add a flag (say 32) for it by name, then a glass canopy over its pontoon in `bridges.js` (only Queen Mary and LSE see it, 2 to 3 km off);
  - the foreshore at low tide: the shingle beaches below the walls at Bankside and Queenhithe;
  - narrowboats with chimneys, roof clutter (bikes, plants, solar panels) and the towpath's moorings rings, close up;
  - the canals' narrow runs beyond the map (the Regent's Canal past King's Cross and Islington, the Limehouse Cut, the Grand Union to Paddington): too thin for the far ground's holes; perhaps as dark strips on the far ground's texture, with the outer city kept off them by a narrower margin than the river's 50 m.
  - (done 2026-12-01: Tower Millennium Pier's glazed roof (flag 32; its outline takes in its access bridge, so named piers wider than 40 m are now cut to the pontoon along their longest side, which also brings in the London Eye's Waterloo Pier, Wapping, Hermitage and Cherry Garden piers), the foreshore within the maps from the site extracts (`fs`), and the narrowboats' roofs close up. The rest is split into part 8.)
- [x] **The Thames, part 8:**
  - the foreshore beyond the 3 km maps: the skyline extract has no beaches; add `natural=beach|shingle|sand|mud` and `wetland=tidalflat` with `tidal=yes` to `pbf_filter.py` and the fetch's tags-filter, and bake them into `fs` out to `FORE_R` (Bankside and Queenhithe are inside LSE's and King's maps already; the rest of the reaches are not);
  - the towpaths' mooring rings and bollards, and the lock gates' balance beams on the Regent's Canal at Queen Mary;
  - (done 2026-12-03: the foreshore beyond the maps from the skyline extract, and the lock gates (`lk`) with their balance beams, setts and paddle gear, and the bollards and mooring rings along the towpaths and quays. The canals beyond the map move to part 9.)
- [x] **The Thames, part 9:**
  - the canals' narrow runs beyond the map (the Regent's Canal past King's Cross and Islington, the Limehouse Cut, the Grand Union to Paddington): too thin for the far ground's holes; perhaps as dark strips on the far ground's texture, with the outer city kept off them by a narrower margin than the river's 50 m;
  - St Pancras Lock and the Camden locks at UCL lie just beyond the bake's 1.6 km for `lk`: bake the lock gates out to the canal's end of the map with the locks' walls;
  - which way each lock's gates point (their mitre faces upstream): from the canal's levels or the lock's `lock_name` and the gates' order along the way, not by place.
  - (done 2026-12-05: the canals beyond the map (`cn`) as strips of water on the far ground out to 4.5 km, the outer city kept off them by their half-width and 3 m; St Pancras Lock's gates baked for UCL (its map is the Overpass snapshot, which has none); every gate mitred upstream from the canal line's own direction. Camden's locks are on the canal beyond the map, now a strip without walls: split into part 10.)
- [x] **Trees:**
  - London plane silhouettes, taller and more open, with species from OSM `genus` / `species`;
  - more trees in Kensington Gardens and in the Bloomsbury squares;
  - within the vertex budget, using two instanced LODs.
  - (done 2026-12-08: each tree's form baked from its genus, species, taxon or leaf type (`ts`), else drawn from where it stands; planes tall and open on pale stems, full broadleaf, small ornamentals, slender trees and conifers; the parks planted nearest the campus first under a budget weighed by what each lobe costs a frame, with groves, open lawns and avenues in the big parks. The rest is split into "Trees, part 2".)
- [x] **Street furniture:** lamp columns, red buses on the main roads (in place of light streaks when the camera is low), and black cabs and bus shelters near UCL and Exhibition Road. (Done 2026-12-10: `street.js`, from the bake's bus stops (`bs`, with their `shelter` tag) and traffic signals (`tl`), new in the extract's filter; lamp columns where the ground's lamp pools are, lit; red double-deckers lit inside, black cabs with their TAXI signs, cars and vans in the left-hand lanes (one-way streets, from the map's `oneway`, all one way), queued back from the signals and waiting at the stops; cars parked along the side streets near the campus; shelters at the stops. The traffic streaks fade out near the campus when the camera is low. The rest is split into "Street furniture, part 2".)
- [x] **Imperial landmarks:**
  - check the shifted Natural History Museum and V&A against their real footprints;
  - extend the V&A to its real northern edge (x = -53);
  - model the Science Museum front on Exhibition Road.
  - (done 2026-12-12: the museums on their mapped outlines (from the extract; the V&A is not in Imperial's Overpass snapshot, so it had no footprint at all): the NHM's walls on its outline with the Earth Galleries, its front turned 6.9 degrees onto Cromwell Road with the entrance, twin towers and pavilions where mapped; the Science Museum's East Block with its giant columns on Exhibition Road, in place of two stone boxes the NHM's shift had carried across Exhibition Road onto the V&A's site; the V&A round the John Madejski Garden out to its northern edge, its frontispiece and tower at the middle of its Cromwell Road front, the Aston Webb Screen and the Sackler Courtyard's tiles. The rest is split into part 2.)
- [x] **Trees, part 2:**
  - species for the street trees the map does not name (almost all at UCL, Imperial and Queen Mary): the boroughs' street-tree inventories are open data (Camden's and Westminster's under the Open Government Licence, on their open data portals); fetch them in CI like the extract and match each to the nearest mapped tree, or add the unmapped ones;
  - crown spread from the mapped `diameter_crown` and `circumference` where present, in place of the form's ratio;
  - the open ground behind UCL's Main Quad in the 0.47 frame stays bare: it lies in `london.js`'s keep-out rectangle `[-95, 95, 112, 250]` (`keepReal`), which keeps trees and lamps off it; check what is mapped there and whether the rectangle can shrink to the campus's own ground;
  - Queen Mary's budget is 1.4 times the others' (its old fill spent that much); a budget per university from the frames themselves would replace the constant.
  - (done 2026-12-15: the open ground is the map's own UCL. The hand-built Wilkins Building and Main Quad stand across Gower Street from the real ones (on the Cruciform's site), and the bake's third keep-out rectangle, the "sun gap" that lets the dawn sun reach the Portico, had emptied the real UCL: its wings, its Gower Street ranges, its Quad's trees. Now only the Wilkins Building (every part inside its mapped outline) and the gate's two lodges are left out; the rest is drawn, planted and lit as mapped, with Gower Street's lamps and traffic, and none of it casts a shadow (`shade` in `city.js`: a tile of its own for its buildings, the non-casting buckets for its trees). Crown spread: only 0–3 of each site's 3324–9869 mapped trees carry `diameter_crown` or `circumference`, so nothing to draw from; dropped. The rest is split into part 3.)
- [x] **Street furniture, part 2:**
  - the traffic moving: each vehicle along its lane in the vertex shader (a per-instance start, direction, length and speed), so the streets are not frozen from close up; the streaks then fade out everywhere the vehicles reach;
  - the bus lanes' red surface (`busway`, `lanes:bus`) and the buses kept to them;
  - (done 2026-12-17: the traffic moves, the bus lanes are baked and painted with the buses and cabs in them, the streaks fade wherever the vehicles are drawn. The rest is split into part 3.)
- [x] **Imperial landmarks, part 2:**
  - the V&A's roofs: pitched slate and glazed over its galleries (flat now), the Henry Cole Wing's terracotta at the north end, and its lantern's open crown closer to the real one;
  - the Science Museum behind its front: the map's own building at the LiDAR median (15.5 m), lower than its East Block and the Wellcome Wing;
  - the NHM's Darwin Centre cocoon and Waterhouse's west wing roofs; the museums' lit windows at dawn (their emissive intensity is 0).
  - (done 2026-12-19: the V&A's slate ranges round its edges and garden and glazed ridges over its galleries, the Henry Cole Wing in red brick and terracotta at 28 m, the tower's lantern and open crown; the Science Museum on its mapped outline at its parts' heights (the East Block behind its front 24 m, the Centre Block 21 m with roof lights, the Wellcome Wing 28 m in blue glass); the NHM's, the V&A's, the Science Museum's and the Henry Cole Wing's windows lit at dawn. The NHM's roofs move to part 3.)
- [x] **Trees, part 3:**
  - species for the street trees the map does not name: the boroughs' street-tree inventories (Camden's for UCL and Holborn, Westminster's for LSE and King's, Kensington and Chelsea's for Imperial, Tower Hamlets' for Queen Mary) are open data; fetch them in CI like the extract (the shell here cannot reach the portals) and match each to the nearest mapped tree, or add the unmapped ones;
  - (done 2026-12-22 from one list for all of them: the GLA's London Public Realm Trees, every borough's, the City's, TfL's and the Royal Parks' trees collated (1.14M, November 2025, OGL), fetched by `fetch-city-trees.yml` (`borough_trees.py`) into `raw/<site>.trees.json.gz`. `bake_city.py` (`inventory_trees`) gives each mapped tree of unknown kind the nearest inventory tree's form within 6 m: 1300–2760 trees a site named (UCL 1970 of 3842). Adding the inventory's trees the map lacks is written (`INV_ADD`, off) but not drawn: see part 4. The rest is split into part 4.)
- [x] **Trees, part 4:**
  - the inventories' trees the map lacks (4,000–11,000 a site; `INV_ADD` in `bake_city.py`), with the budget weighed by the camera's path, not by distance from the campus;
  - (done 2026-12-24: `INV_ADD` on, the map's own trees first in `t` and counted by `tn`. `engine.js` (`camViews`) gives the city 22 views along the intro's path (progress 0.3 to 0.7 every 0.02, and 0.47) framed as the window is; `city.js` costs every tree in each view whose frustum takes in its 200 m cell, by the level its 400 m tile is drawn at there (as `inst` draws it) and by vertices. The old selection, run dry on its own random stream over the map's own trees, sets each view's and level's budget, so no frame draws more than it did; the real trees go first, the map's own nearest the campus and then the inventories', leaving the parks' fill 75% of what it drew in each; a tree no view sees is left out. The canopy's one-blob level now starts at 1300 m (was 1800; a crown is about 8 pixels across there), costed against the old levels' budgets, which pays for the real trees. Tried: one budget a view rather than one a view and level (near trees then crowded out the far ones: 3821 trees at UCL desktop against 5853); and the map's and the inventories' trees in one list nearest the campus (the inventories' street trees round LSE took the views' budgets and the Embankment and its gardens went bare). The rest is split into part 5.)
- [x] **Trees, part 5:**
  - more of the inventories' trees within the same triangles: only 0–1,191 of them are drawn a site (none on mobile at LSE and King's), and at UCL and King's desktop 7–8% fewer trees in all than before (5853 against 6367, 4967 against 5366); the budget's slack (the aerial frames draw 1–9% fewer triangles than before) is left where a view's levels are full while others are not, and on mobile the vertices are the limit. A cheaper street-tree crown (three lobes for the small forms) or a budget that lends between a view's levels would spend it;
  - draw a surveyed park's lawns open but its tree masses full (the fill still scatters lawn trees between a park's real ones);
  - Queen Mary's budget is still 1.4 times the others' in the dry run that sets the budgets; set it from the frames themselves;
  - the court where UCL's real Wilkins Building stands (left out, see part 2) is bare paving between its wings; a garden there, or the Wilkins Building's back ranges without the Portico and dome, kept low and casting nothing;
  - the inventory's other columns: `location` (street, park, housing; not read: `borough_trees.py` looks for a `type` column), and `canopy_m`, `height_m` and `age_cat` (empty or banded in the 2025 list; log a few values first) for crown spread and height where the map has none.
  - (done 2026-12-26 for the first two: a park whose real trees (the map's and the inventories') stand at 8 a hectare or more, with at least 20, is surveyed (30–85 parks a site; the unsurveyed ones have 0–7 a hectare, the surveyed 15–140), and the fill plants nothing there, so its lawns are open between the real masses and avenues. The fill it would have planted is planted as a ghost (it takes its room, so every later choice is the full fill's, but is not drawn), and a second pass gives that room to the real trees the first pass turned away, the surveyed parks' own first, under each view's total triangles as the full fill drew them (its levels lend to each other in this pass only) and its vertices. Desktop, of the inventories' trees: UCL 1,191 → 2,114, Imperial 1,056 → 1,678, LSE 375 → 908, Queen Mary 562 → 1,207, King's 567 → 938; mobile little (the fill there was small). The rest is split into part 6.)
- [x] **Trees, part 6:**
  - Imperial draws 5% fewer trees than before (4214 → 4002): of the 834 fill trees left out of its two Royal Parks, the second pass placed 622, because a turned-away tree must fit in every view that takes it in, and most views had no ghost room (36k of its vertices left unspent). Let the second pass also take the old selection's room (`B`) in views whose frames draw fewer triangles than before, or lend between neighbouring views;
  - mobile: the inventories' trees hardly reach it (0–347 drawn a site); vertices are the limit there (`turned away` 3,000–10,000 for vertices). A cheaper street-tree crown (three lobes for the small forms), or vertices counted by what is drawn rather than every level's copy;
  - Queen Mary's budget is still 1.4 times the others' in the dry run that sets the budgets; set it from the frames themselves;
  - the court where UCL's real Wilkins Building stands (left out, see part 2) is bare paving between its wings; a garden there, or the Wilkins Building's back ranges without the Portico and dome, kept low and casting nothing;
  - the inventory's other columns: `location` (street, park, housing; not read: `borough_trees.py` looks for a `type` column), and `canopy_m`, `height_m` and `age_cat` (empty or banded in the 2025 list; log a few values first) for crown spread and height where the map has none.
  - (done 2026-12-29 for the first two, the same way for both: the real trees whose crowns run together, in a row or a mass (two others within 10 m, beyond 300 m of the campus), and the small forms everywhere, are drawn in three lobes grown to keep the crown's volume, as the fill's groves already were. Only the planting that is drawn thins them; the old selection that sets the budgets keeps their lobes, so the same triangles and vertices hold more of the real trees. Desktop trees: UCL 5,844 → 6,336, Imperial 4,002 → 4,213 (back to its count before the surveyed parks), LSE 5,467 → 5,969, King's 4,968 → 5,262, Queen Mary level; the inventories' among them up by 13–500 a site. Mobile 14–176 more a site. Queen Mary gains least: its views are full by level, not by vertices. The rest is split into part 7.)
- [x] **Trees, part 7:**
  - Queen Mary: only 13 more of the inventories' trees and none more in all (4,676 → 4,662); its first pass is turned away by level (the views' budgets), not by vertices. Let the second pass take room from the views whose frames now draw fewer triangles than before (the thinned crowns' saving: Queen Mary desktop 0.47 −3.3%, Imperial −0.9%);
  - mobile: still 53–394 of the inventories' trees a site; vertices limit UCL, LSE and King's (`turned away` 2,900–3,800 for vertices);
  - Queen Mary's budget is still 1.4 times the others' in the dry run that sets the budgets; set it from the frames themselves;
  - the court where UCL's real Wilkins Building stands (left out, see part 2) is bare paving between its wings; it is behind the camera in the intro's frames (checked 2026-12-29 at 0.47 and 0.56), so low value;
  - the inventory's other columns: `location` (street, park, housing; not read: `borough_trees.py` looks for a `type` column), and `canopy_m`, `height_m` and `age_cat` (empty or banded in the 2025 list; log a few values first) for crown spread and height where the map has none.
  - (done 2026-12-31 for the first two, within the triangles and vertices the frames drew before: a third pass. The far blob is now 8 triangles on 6 vertices, not 20 on 12 (see "Start-up's work, part 4"); the first two passes still cost it as the icosahedron, so they choose the same trees as before, and what the new blob saves in each view goes to the real trees still turned away, the surveyed parks' first, its levels together. Handing on the old selection's whole room instead (tried first the same night) added 957 trees at UCL desktop but 5.4% more city vertices and +1.2% triangles at UCL desktop 0.47. Desktop: 134–226 more a site (UCL 6,336 → 6,562, Queen Mary 4,662 → 4,848); mobile 40–60 more. Too few to see in the frames. The rest is split into part 8.)
- [ ] **Trees, part 8:**
  - Queen Mary still turns away about 16,600 lobes at the old blob level (beyond 1.8 km of some camera): a tree must fit in every view that takes it in, and the views near the campus are full. The old selection's room that the thinned crowns left (Queen Mary desktop 0.47 about 3.5% of the frame) is unspent; spending it raises those frames' triangles back, so only with a saving elsewhere in the same views;
  - mobile: vertices still limit UCL, LSE and King's (`turned away` 2,100–3,400 for vertices);
  - Queen Mary's budget is still 1.4 times the others' in the dry run that sets the budgets; set it from the frames themselves;
  - the court where UCL's real Wilkins Building stands (left out, see part 2) is bare paving between its wings; it is behind the camera in the intro's frames (checked 2026-12-29 at 0.47 and 0.56), so low value;
  - the inventory's other columns: `location` (street, park, housing; not read: `borough_trees.py` looks for a `type` column), and `canopy_m`, `height_m` and `age_cat` (empty or banded in the 2025 list; log a few values first) for crown spread and height where the map has none.
- [ ] **Street furniture, part 3:**
  - the traffic through bends: a road is cut into straight runs (points within 0.8 m of the chord) and runs under 30 m or stretches under 35 m carry no moving traffic, so curving roads are emptier than before (UCL desktop 1810 → 1658 vehicles, of them 269 moving where 445 were caught in place). Chain the runs (a vehicle's way as two or three straight legs in the shader, or a short look-up texture of the lane's polyline), keeping the triangles level;
  - the lanes' count from `lanes` (each road has two now, or one down a narrow one-way street, plus its bus lanes);
  - Exhibition Road's shared surface: no kerbs, its bollards and its tall lamps (the campus keep-out holds most of it; check what `southken.js` draws there);
  - the red phone boxes and post boxes (`amenity=telephone`, `amenity=post_box`), the cab ranks (`amenity=taxi`), the shelters' lit advert panels and the bus stops' flags;
  - the vehicles' wheels and the buses' destination blinds, for the close-ups;
  - the bus lanes read dark at dawn from the aerial frames (`#7c2b26` under the grade): a touch lighter or a little sheen on the surface if they should show from 0.36.
- [ ] **Imperial landmarks, part 3:**
  - the NHM's Darwin Centre (its glass box and the cocoon inside, at the west end by Queen's Gate) and Waterhouse's west wing roofs (the slate ridges over the galleries behind the front; the NHM's outline is one flat roof at 21 m behind the front range and Hintze Hall);
  - the Wellcome Wing's blue glass only on its west wall (all four sides now; the others are rendered walls where they show);
  - the Royal Albert Hall's windows lit at dawn like the museums' (its emissive intensity is 0);
  - the V&A's glazed ridges all run one way (along the Cromwell Road front); the real roof lights follow each gallery's own axis: split the outline into its wings and run each wing's lights along it.
- [ ] **The Thames, part 10** (low value from the intro's own frames, so below the items that show; see the 2026-12-05 log):
  - the canals beyond the map set down between brick walls like the map's own (they are strips at street level): cut them out of the far ground as thin holes, or draw the walls' copings as pale lines either side;
  - Camden's three locks (Hampstead Road, Hawley, Kentish Town Road) on them, 1.9–2 km from UCL; St Pancras Lock's gates are baked but lie 1.5 km off, beyond the gates' 1 km drawing distance (under a pixel there);
  - the towpaths' trees: the Regent's Canal is tree-lined through Camden and Islington, and the outer city has no trees at all.
- [ ] **Photo-scanned hero landmarks**, once the user sends scans. Accept Gaussian splats (`.ply` or `.spz`) from a free phone app such as Scaniverse, Luma or Polycam's free tier, of:
  - UCL's Portico;
  - the Main Quad;
  - the Queen's Tower;
  - the Royal Albert Hall.

  Render them with a three.js splat renderer installed in CI (for example `@sparkjsdev/spark` or `@mkkellogg/gaussian-splats-3d`). Blend them into the dawn grade, and fall back to the hand-built model.
- [ ] **Queen Mary and LSE:** bake `qmul` and `lse` (the raw data is already fetched), and give them keep-out rectangles once their hand-built campuses exist.
- [ ] **Mobile:** use a smaller radius, merge small buildings into blocks, and use a lower-resolution map texture. Test frame times.

## Log

- 2026-12-31 (night, branch `city-refine-2026-12-31`, **not merged**: main untouched). The far trees' blob in 8 triangles, the saving spent on more of the real trees; Queen Mary's dock test indexed and the clouds' noise made once a page. Lag lower or level everywhere, but the realism gain is too small to see in the intro's frames, so it does not clear "clearly more realistic". The branch is ready to merge as it stands (it rebases on main cleanly; nothing else touched `web/components/intro` tonight), or to build on.
  - Realism: "Trees, part 7" (backlog, ticked for its first two items; "Trees, part 8" added). A third pass in `city.js`: the first two still cost the blob as the old 20-triangle icosahedron and choose the same trees as main, and what the 8-triangle blob saves in each view goes to the real trees still turned away, the surveyed parks' first, its levels together, under each view's triangles as main drew them and the same vertices. Desktop trees +134 to +226 a site, all of them real (UCL 6,336 → 6,562, Imperial 4,213 → 4,347, LSE 5,969 → 6,185, Queen Mary 4,662 → 4,848, King's 5,262 → 5,452; the inventories' among them +134 to +226); mobile +40 to +60. Tried first: handing on the old selection's whole room (up to what the budgets' dry run drew, levels together): +957 trees at UCL desktop, but city vertices +5.4% and UCL desktop 0.47 +1.2% triangles; dropped for the third pass.
  - Results by university (`renders/2026-12-31.jpg`: each university's 0.47 desktop frame before and after, settled; `-mobile.jpg`; `-closeups.jpg`: the 0.36 frames, then Queen Mary 0.36, UCL 0.47 and LSE 0.47 cropped, before left, after right). All five the same at a glance: a few more street trees here and there (right of Mile End Park at Queen Mary 0.36), the far blobs indistinguishable from the icosahedra at 0.36 once both runs have settled (an unsettled after frame had looked hazier and softer: it had reached a lower quality step sooner, see below). Nothing worse anywhere; nothing clearly better.
  - Lag: "Start-up's work, part 4" (backlog, ticked for Queen Mary's river-mask phase and the cloud noise; "part 5" added with the rest of the profile). Profile of Queen Mary desktop from the pick (Chrome's sampling profiler, main's build): the largest JavaScript was `buildBridges`' dock test `wet` (0.44 s self, counted under `city:river-mask`), then the clouds' noise (0.33 s). `bridges.js`: the docks' edges indexed by 10 m band of z, and a road's stretch whose box meets no dock's skipped (exact: no mismatch on 242,000 points). `noise.js`: the voxels kept for the page, the 8- and 16-cell Worley once a voxel (the same bytes). `city.js`: a `city:bridges` phase of its own. And the blob: 8 triangles, where it was the largest share of the aerial frames' trees.
  - Method: before from main's build (a copy of `site/`), after from the branch's final build (`6363bfc`), interleaved (before, after) one university and device at a time, with `SETTLE=45` (new in `render_intro.py`, which also prints the pixel ratio: the engine steps its quality down every 30 slow frames, and a faster build had reached a lower step by the frames; settled, both read 0.75 on desktop). Ms are swiftshader ms between frames, the GPU ms (a median of 8) in brackets; only the change counts.

    | Desktop | intro starts | engine up | busy | `city:river-mask` + `city:bridges` | 0.36: ms (gpu) / draws / tris | 0.47: ms (gpu) / draws / tris | 0.56: ms (gpu) / draws / tris | trees (inventory) |
    |---|---|---|---|---|---|---|---|---|
    | UCL | 10.3 → 11.0 s | 13.1 → 13.1 s | 3112 → 2961 ms | 174 → 95 ms | 983 (976) → 966 (952) / 75 → 75 / 0.4728 → 0.4439M | 883 (907) → 917 (915) / 83 → 83 / 0.4837 → 0.4776M | 1167 (1188) → 1183 (1182) / 142 → 142 / 0.4845 → 0.4845M | 6336 (2613) → 6562 (2839) |
    | Imperial | 10.6 → 9.9 s | 17.8 → 17.5 s | 3104 → 3269 ms | 111 → 118 ms | 967 (1115) → 1050 (1102) / 88 → 88 / 0.5762 → 0.5729M | 1117 (1115) → 1117 (1121) / 104 → 104 / 0.6925 → 0.6910M | 900 (902) → 917 (896) / 159 → 159 / 0.5734 → 0.5727M | 4213 (1853) → 4347 (1987) |
    | LSE | 10.2 → 9.3 s | 17.6 → 17.0 s | 3126 → 3146 ms | 105 → 121 ms | 967 (1052) → 1033 (1059) / 78 → 78 / 0.4859 → 0.4534M | 817 (938) → 983 (918) / 79 → 79 / 0.4424 → 0.4278M | 1217 (1212) → 1167 (1197) / 136 → 136 / 0.7257 → 0.7245M | 5969 (1305) → 6185 (1450) |
    | Queen Mary | 10.1 → 10.0 s | 16.9 → 17.0 s | 3568 → 3180 ms | 607 → 164 ms | 750 (741) → 767 (758) / 62 → 62 / 0.3954 → 0.3411M | 767 (777) → 783 (784) / 86 → 86 / 0.4118 → 0.3927M | 967 (929) → 900 (882) / 132 → 132 / 0.5911 → 0.5879M | 4662 (1220) → 4848 (1406) |
    | King's | 10.3 → 9.3 s | 16.4 → 15.5 s | 2758 → 2699 ms | 111 → 104 ms | 1017 (895) → 983 (1000) / 74 → 74 / 0.4532 → 0.4309M | 900 (918) → 983 (925) / 74 → 74 / 0.3801 → 0.3750M | 1150 (1183) → 1133 (1171) / 112 → 112 / 0.5807 → 0.5799M | 5262 (1114) → 5452 (1267) |

    | Mobile | intro starts | engine up | busy | `city:river-mask` + `city:bridges` | 0.36: ms (gpu) / draws / tris | 0.47: ms (gpu) / draws / tris | 0.56: ms (gpu) / draws / tris | trees (inventory) |
    |---|---|---|---|---|---|---|---|---|
    | UCL | 7.0 → 6.7 s | 7.1 → 6.8 s | 1717 → 1570 ms | 129 → 58 ms | 117 (119) → 117 (108) / 63 → 63 / 0.2970 → 0.2957M | 133 (141) → 133 (143) / 78 → 78 / 0.3135 → 0.3135M | 133 (133) → 133 (135) / 133 → 133 / 0.3217 → 0.3217M | 1422 (303) → 1475 (356) |
    | Imperial | 6.4 → 5.9 s | 9.4 → 8.9 s | 2128 → 1535 ms | 46 → 41 ms | 117 (116) → 100 (116) / 87 → 87 / 0.3255 → 0.3234M | 117 (128) → 117 (121) / 94 → 94 / 0.3341 → 0.3340M | 117 (111) → 116 (110) / 150 → 150 / 0.3779 → 0.3779M | 1287 (394) → 1327 (434) |
    | LSE | 6.1 → 6.2 s | 8.7 → 8.9 s | 1326 → 1433 ms | 90 → 59 ms | 117 (113) → 117 (116) / 63 → 63 / 0.2634 → 0.2593M | 100 (109) → 117 (113) / 74 → 74 / 0.2376 → 0.2355M | 133 (135) → 133 (138) / 135 → 135 / 0.5673 → 0.5671M | 1389 (96) → 1446 (146) |
    | Queen Mary | 6.5 → 6.4 s | 9.8 → 9.1 s | 2416 → 1869 ms | 568 → 103 ms | 83 (88) → 100 (93) / 62 → 62 / 0.2514 → 0.2349M | 100 (96) → 100 (96) / 75 → 76 / 0.2450 → 0.2386M | 100 (110) → 100 (108) / 126 → 126 / 0.2958 → 0.2960M | 1431 (53) → 1491 (93) |
    | King's | 6.4 → 6.2 s | 8.9 → 8.7 s | 1556 → 1344 ms | 63 → 67 ms | 117 (112) → 117 (112) / 59 → 59 / 0.2528 → 0.2542M | 100 (116) → 117 (113) / 68 → 68 / 0.2229 → 0.2229M | 117 (139) → 133 (145) / 110 → 110 / 0.4220 → 0.4220M | 1381 (129) → 1436 (129) |

  - So: triangles lower at 22 of 30 frames and level at the rest (desktop 0.36 −0.6% to −13.7%, Queen Mary 0.47 −4.6%, LSE 0.47 −3.3%; the largest rise King's mobile 0.36 +0.6%); draw calls the same bar Queen Mary mobile 0.47 75 → 76; ms and GPU ms level within the spread (the largest moves both ways: LSE desktop 0.47 817 → 983 ms but GPU 938 → 918 ms; King's desktop 0.36 GPU 895 → 1000 ms but 1017 → 983 ms); engine up lower or level (desktop −0.9 to +0.1 s, mobile −0.7 to +0.2 s); the intro starts 0.1–1.0 s sooner after the pick at Imperial, LSE, Queen Mary and King's desktop (UCL's noise is made behind the picker: its 10.3 → 11.0 s is the page's load); busy lower at seven of ten (Queen Mary desktop 3568 → 3180 ms, mobile 2416 → 1869 ms; Imperial desktop +165 ms is `prepare:upload`'s spread, untouched). Queen Mary's engine up did not move with its 0.4 s less work: after the pick the frames hold it (its data waited 2.1 s between the clouds' first frames). Programs the same at start-up (end ±1). City vertices level (−0.01% or less).
  - Checks:
    - no console errors at any of the five, desktop or mobile (only the usual parallel-compile warning);
    - the engine starts everywhere;
    - the hand-built fallback still works at UCL and Imperial with `ucl.json` and `imperial.json` missing (only their expected 404s; the hand-built city renders and the skip button clears the intro).
  - Not merged because the realism is not clearly better; everything else on the list holds. Merge it by hand, or let a later night carry it with a realism item that shows.
  - Next:
    - realism: "Street furniture, part 3" (the traffic through bends, the lanes' count), or "Imperial landmarks, part 3"; "Trees, part 8" only with a saving in the same views;
    - lag: "Start-up's work, part 5": the walls' `aB` in 16-bit integers, the ground canvas's upload and fills.
- 2026-12-29 (night, branch `city-refine-2026-12-29`): more of the real trees drawn within the same budgets (the crowded crowns and the small forms in three larger lobes); the city builds faster (the river test indexed, the buffers filled by plain loops), and picking another university stops the waiting world's build. The build's main-thread work (busy) lower at nine of ten (LSE mobile's rise is `city:ground`, untouched; its wall time, mostly frames, moves both ways); engine up lower or level; triangles level or lower bar two frames (+0.8% UCL desktop 0.36, +1.6% LSE mobile 0.36); draw calls the same (±1 on mobile).
  - Realism: "Trees, part 6" (backlog, ticked for its first two items; "Trees, part 7" added). A real tree with two others within 10 m beyond 300 m of the campus (a row's or a mass's crowns run together), and every real tree of the small forms, is drawn in three lobes grown by the cube root of the lobes it gives up (`crowd`, `t.g` in `city.js`), as the fill's groves already were; only the planting that is drawn thins them, so the old selection that sets each view's budgets is unchanged. Crowded: 1,800–5,500 a site's real trees; thinned among those drawn: Imperial 803 desktop, 219 mobile. Desktop trees: UCL 5,844 → 6,336 (inventory 2,114 → 2,613), Imperial 4,002 → 4,213 (1,678 → 1,853), LSE 5,467 → 5,969 (908 → 1,305), King's 4,968 → 5,262 (938 → 1,114), Queen Mary 4,676 → 4,662 (1,207 → 1,220). Mobile: UCL 1,246 → 1,422, Imperial 1,239 → 1,287, LSE 1,228 → 1,389, Queen Mary 1,417 → 1,431, King's 1,216 → 1,381 (King's draws 129 of the inventories' trees on mobile, where it drew none). No bake change.
  - Results by university (`renders/2026-12-29.jpg`: each university's 0.47 desktop frame before and after; `-mobile.jpg`; `-closeups.jpg`: Kensington Gardens and LSE's Embankment, before above after):
    - Imperial: better. Kensington Gardens' masses round the Albert Memorial read fuller and closer to the Royal Parks' survey; the 5% of trees the surveyed parks' change had cost are back.
    - LSE and King's: the Embankment's double row of planes fuller, more street trees round the Strand and Kingsway.
    - UCL: more street trees in the streets round the campus (500 more of the inventories'); the squares as before.
    - Queen Mary: much the same (its views are full by level; see part 7).
    - Mobile: a little fuller street planting at UCL, LSE and King's; otherwise the same.
  - Lag: "Start-up's work, part 3" (backlog, ticked for `city:buildings`, `city:tiles` and `city:water`; "part 4" added). A CPU profile of the start-up (Chrome's sampling profiler, a copy of main's build, UCL desktop: 11.2 s sampled, 6.1 s of it the GPU process's wait) put `onRiver` first among the build's own functions (0.41 s self) and `Buf.geo` second (0.25 s); the GPU's `bufferData` and `texSubImage2D` (0.9 s) and the canvas's `fill` (0.3 s) are the next. `onRiver` now indexes each river outline's edges once (25 m bands for the crossing test, 25 m cells for the distance): exact (no mismatch against the old test on 62,000 points a site) and 30–60 times faster. `Buf.geo` fills its byte normals, colours and `aP` with plain loops. And `engine.halt()` (`Intro.jsx`, on picking any university but UCL): the UCL world building behind the picker stops at once instead of running its slices through the title card's 700 ms. Without it, the faster build reached its upload pass behind the picker sooner, and the next world's first frame waited behind those uploads: mobile intro start 5.9 → 6.8 s at Imperial, LSE, Queen Mary and King's in the first after batch, back to 5.9–6.1 s with it.
  - Before → after: before from main's build (a copy of `site/`), after from the final build (`24cd81a`), interleaved one at a time (before, after) on the same machine; a straight batch of each read the same way but drifted (the clouds-only 0.25 frame, untouched, read 650 → 800 ms at UCL desktop between them). Ms are swiftshader ms between frames, so only the change counts.

    | Desktop | engine up | built (wall) | busy | `city:buildings` / `city:tiles` / `city:water` | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris | trees (inventory) |
    |---|---|---|---|---|---|---|---|---|
    | UCL | 16.8 → 15.9 s | 6.1 → 4.9 s | 4724 → 3953 ms | 1122/560/51 → 621/190/30 ms | 1267 → 1350 / 75 → 75 / 0.4685 → 0.4725M | 1283 → 1317 / 83 → 83 / 0.4896 → 0.4837M | 1350 → 1283 / 142 → 142 / 0.4850 → 0.4844M | 5844 (2114) → 6336 (2613) |
    | Imperial | 22.8 → 21.2 s | 6.0 → 7.6 s | 4581 → 3966 ms | 848/350/40 → 436/206/35 ms | 1517 → 1650 / 88 → 88 / 0.5733 → 0.5763M | 1567 → 1500 / 104 → 104 / 0.6975 → 0.6910M | 1000 → 1050 / 159 → 159 / 0.5783 → 0.5733M | 4002 (1678) → 4213 (1853) |
    | LSE | 19.8 → 19.3 s | 6.4 → 5.5 s | 3959 → 3719 ms | 652/414/33 → 619/196/28 ms | 1567 → 1567 / 78 → 78 / 0.4842 → 0.4844M | 1317 → 1300 / 79 → 79 / 0.4434 → 0.4426M | 1250 → 1283 / 136 → 136 / 0.7238 → 0.7256M | 5467 (908) → 5969 (1305) |
    | Queen Mary | 21.7 → 19.4 s | 5.2 → 4.3 s | 4539 → 4172 ms | 405/374/52 → 416/173/21 ms | 1217 → 1267 / 62 → 62 / 0.3957 → 0.3954M | 1067 → 1050 / 86 → 86 / 0.4255 → 0.4113M | 1017 → 1017 / 132 → 132 / 0.6001 → 0.5911M | 4676 (1207) → 4662 (1220) |
    | King's | 17.9 → 18.2 s | 4.1 → 7.0 s | 3241 → 3040 ms | 619/325/31 → 521/157/13 ms | 1450 → 1467 / 74 → 74 / 0.4558 → 0.4538M | 1233 → 1217 / 74 → 74 / 0.3798 → 0.3801M | 1200 → 1217 / 112 → 112 / 0.5795 → 0.5801M | 4968 (938) → 5262 (1114) |

    | Mobile | engine up | built (wall) | busy | `city:buildings` / `city:tiles` / `city:water` | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris | trees (inventory) |
    |---|---|---|---|---|---|---|---|---|
    | UCL | 7.2 → 6.8 s | 3.5 → 2.6 s | 2576 → 2239 ms | 541/262/57 → 343/178/22 ms | 150 → 150 / 63 → 63 / 0.2983 → 0.2980M | 150 → 167 / 78 → 78 / 0.3157 → 0.3135M | 183 → 150 / 133 → 133 / 0.3215 → 0.3217M | 1246 (138) → 1422 (303) |
    | Imperial | 10.2 → 10.1 s | 3.3 → 2.5 s | 2218 → 2174 ms | 407/155/50 → 173/85/20 ms | 133 → 133 / 87 → 87 / 0.3253 → 0.3255M | 133 → 150 / 94 → 94 / 0.3339 → 0.3338M | 117 → 117 / 150 → 150 / 0.3792 → 0.3779M | 1239 (347) → 1287 (394) |
    | LSE | 9.2 → 10.2 s | 2.8 → 3.0 s | 1912 → 2412 ms | 257/198/35 → 287/103/28 ms | 133 → 150 / 63 → 63 / 0.2592 → 0.2634M | 117 → 117 / 74 → 74 / 0.2362 → 0.2376M | 167 → 150 / 135 → 135 / 0.5688 → 0.5673M | 1228 (31) → 1389 (96) |
    | Queen Mary | 9.8 → 9.3 s | 2.7 → 2.9 s | 2846 → 2209 ms | 164/152/36 → 138/84/18 ms | 117 → 117 / 63 → 62 / 0.2513 → 0.2514M | 100 → 100 / 76 → 75 / 0.2493 → 0.2450M | 117 → 117 / 126 → 126 / 0.3000 → 0.2958M | 1417 (45) → 1431 (53) |
    | King's | 9.5 → 9.2 s | 2.4 → 2.1 s | 1980 → 1862 ms | 205/233/39 → 176/75/18 ms | 117 → 117 / 58 → 59 / 0.2527 → 0.2526M | 117 → 117 / 68 → 68 / 0.2220 → 0.2229M | 133 → 150 / 110 → 110 / 0.4209 → 0.4220M | 1216 (0) → 1381 (129) |

  - Repeats (before / after, every run of the night): King's desktop engine up 20.2 / 22.7 / 21.6 / 17.9 → 21.5 / 20.7 / 18.5 / 18.2 s (medians 21.0 → 19.5); LSE mobile 9.8 / 10.0 / 9.5 / 9.2 → 10.0 / 9.9 / 9.4 / 10.2 s with the halt (level); Queen Mary mobile 9.7 / 10.1 / 10.5 / 9.8 → 9.9 / 9.3 s with the halt. UCL desktop 0.36: 1317 / 1267 → 1383 / 1400 / 1350 ms (GPU 1273 / 1434 → 1425 / 1438 / 1377 ms), +0.8% triangles: within the spread, or a few per cent dearer at that one frame; its 0.47 and 0.56 are level with fewer triangles.
  - So: engine up lower at eight of ten (UCL desktop 16.8 → 15.9 s, Queen Mary desktop 21.7 → 19.4 s, Imperial 22.8 → 21.2 s) and level at King's desktop and LSE mobile; `city:buildings` busy 30–55% lower at UCL and Imperial, level at LSE, Queen Mary and King's; `city:tiles` 45–70% lower everywhere; `city:water` 20–60% lower. Triangles level or lower (down to −3.3% at Queen Mary desktop 0.47, −1.7% at Queen Mary mobile 0.47) bar UCL desktop 0.36 +0.8% and LSE mobile 0.36 +1.6% (more trees where the views' budgets had room); draw calls the same on desktop, ±1 on mobile (King's 0.36 +1, Queen Mary −1). Programs the same at start-up (end ±1). City vertices level or lower (desktop −0.3% to −6.5%, Queen Mary 1.82 → 1.70M; mobile within +0.02% bar Queen Mary −4%).
  - Checks:
    - no console errors at any of the five, desktop or mobile (only the usual parallel-compile warning);
    - the engine starts everywhere;
    - the hand-built fallback still works at UCL and Imperial with `ucl.json` and `imperial.json` missing (only their expected 404s; the hand-built city renders and the skip button clears the intro).
  - Next:
    - realism: "Trees, part 7" (Queen Mary's full views, mobile's vertices), then "Street furniture, part 3" and "Imperial landmarks, part 3";
    - lag: "Start-up's work, part 4": the GPU uploads' size (`aB` and `uv` as half floats), the ground's canvas paths, the instancing's packing.
- 2026-12-26 (night, branch `city-refine-2026-12-26`): the surveyed parks' lawns open, their invented fill handed to the inventories' real trees; the city is ready 13–37% sooner on desktop. Engine up lower at every university on desktop (UCL 20.8 → 13.4 s, Queen Mary 25.8 → 16.2 s) and at four of five on mobile (UCL level); triangles level or lower (−3.2% to +0.3%); draw calls level (±1); ms per frame level or lower.
  - Realism: "Trees, part 5" (backlog, ticked; "Trees, part 6" added), its first two items: surveyed parks (30–85 a site, by their real trees' density) get no fill, and the room the fill would have taken goes to the real trees the budget turned away, the parks' own first (`city.js`, the second pass). Desktop, real trees drawn of the inventories': UCL 1,191 → 2,114, Imperial 1,056 → 1,678, LSE 375 → 908, Queen Mary 562 → 1,207, King's 567 → 938; fill trees left out 443–931 a site, second pass 444–923. Mobile: 27–106 placed a site (its fill was small). No bake change: the city data is the same size.
  - Results by university (`renders/2026-12-26.jpg`: each university's 0.47 desktop frame before and after; `-mobile.jpg`; `-closeups.jpg`: Kensington Gardens and Mile End Park, before above after):
    - Imperial: better. Kensington Gardens reads as the Royal Parks' survey has it: the avenues and the walks' rows round the Albert Memorial on open lawn, where the fill had scattered trees over the grass. 5% fewer trees in all (see "Trees, part 6").
    - Queen Mary: Mile End Park's lawns more open between its real tree masses; more street trees round the campus (inventory 562 → 1,207).
    - UCL: more street trees in the streets west and south of the campus (inventory 1,191 → 2,114); the Bloomsbury squares hold their surveyed trees, without the fill between them.
    - LSE and King's: more street trees round the Strand and Kingsway; the Embankment's planes and gardens as before.
    - Mobile: much the same at all five.
  - Lag: "Start-up's work, part 2" (backlog, ticked for `prepare:upload` and the warm-up; "Start-up's work, part 3" added). `bare()` in `engine.js`: the upload and warm-up passes still go through the renderer for every part (programs, textures, buffers, indices, the depth programs), but every draw is zero-length, so nothing is shaded. Prepare's wall time 7.3–8.1 → 1.4–1.7 s on desktop.
  - Before → after: before from main's build (a copy of `site/`), after from the final build (`62b4346`), one at a time on the same machine. Ms are swiftshader ms between frames, so only the change counts.

    | Desktop | engine up | prepare (wall) | `prepare:upload` busy | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris | trees (inventory) |
    |---|---|---|---|---|---|---|---|
    | UCL | 20.8 → 13.4 s | 8.0 → 1.6 s | 3378 → 885 ms | 1267 → 1067 / 75 → 75 / 0.4748 → 0.4688M | 1050 → 817 / 83 → 83 / 0.4934 → 0.4900M | 1133 → 1017 / 142 → 142 / 0.4856 → 0.4850M | 5852 (1191) → 5844 (2114) |
    | Imperial | 24.7 → 18.6 s | 7.3 → 1.7 s | 1855 → 1167 ms | 1500 → 1167 / 88 → 88 / 0.5747 → 0.5733M | 1367 → 1217 / 104 → 104 / 0.6948 → 0.6968M | 833 → 800 / 159 → 159 / 0.5972 → 0.5783M | 4214 (1056) → 4002 (1678) |
    | LSE | 24.0 → 16.6 s | 7.5 → 1.4 s | 1454 → 842 ms | 1433 → 1167 / 78 → 79 / 0.4883 → 0.4855M | 1317 → 1083 / 79 → 79 / 0.4450 → 0.4431M | 1133 → 1033 / 136 → 136 / 0.7382 → 0.7242M | 5397 (375) → 5467 (908) |
    | Queen Mary | 25.8 → 16.2 s | 8.1 → 1.5 s | 1439 → 946 ms | 917 → 983 / 62 → 62 / 0.3957 → 0.3957M | 933 → 883 / 86 → 86 / 0.4259 → 0.4250M | 883 → 833 / 132 → 132 / 0.6012 → 0.6000M | 4676 (562) → 4676 (1207) |
    | King's | 18.4 → 16.0 s | 1.3 → 0.8 s | 1219 → 734 ms | 1200 → 1117 / 74 → 74 / 0.4571 → 0.4557M | 1067 → 1017 / 75 → 74 / 0.3853 → 0.3798M | 1050 → 1000 / 112 → 112 / 0.5836 → 0.5797M | 4967 (567) → 4968 (938) |

    | Mobile | engine up | prepare (wall) | `prepare:upload` busy | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris | trees (inventory) |
    |---|---|---|---|---|---|---|---|
    | UCL | 6.3 → 6.5 s | 1.8 → 0.9 s | 666 → 395 ms | 117 → 100 / 63 → 63 / 0.2987 → 0.2983M | 133 → 117 / 77 → 78 / 0.3167 → 0.3157M | 133 → 117 / 133 → 133 / 0.3215 → 0.3215M | 1242 (109) → 1246 (138) |
    | Imperial | 10.1 → 9.2 s | 2.0 → 1.0 s | 950 → 805 ms | 117 → 100 / 87 → 87 / 0.3257 → 0.3253M | 133 → 117 / 94 → 94 / 0.3341 → 0.3342M | 100 → 100 / 150 → 150 / 0.3809 → 0.3792M | 1254 (241) → 1239 (347) |
    | LSE | 9.6 → 8.8 s | 1.6 → 0.8 s | 1192 → 199 ms | 100 → 100 / 63 → 63 / 0.2630 → 0.2592M | 100 → 100 / 74 → 74 / 0.2404 → 0.2362M | 117 → 117 / 135 → 135 / 0.5780 → 0.5688M | 1227 (0) → 1228 (31) |
    | Queen Mary | 10.9 → 9.2 s | 1.6 → 0.8 s | 1123 → 264 ms | 83 → 83 / 63 → 63 / 0.2514 → 0.2513M | 83 → 83 / 76 → 76 / 0.2500 → 0.2493M | 100 → 100 / 126 → 126 / 0.3027 → 0.3000M | 1420 (45) → 1417 (45) |
    | King's | 9.0 → 8.7 s | 1.5 → 0.8 s | 558 → 205 ms | 100 → 100 / 58 → 58 / 0.2539 → 0.2527M | 100 → 100 / 68 → 68 / 0.2247 → 0.2220M | 117 → 117 / 110 → 110 / 0.4231 → 0.4209M | 1215 (0) → 1216 (0) |

  - So: engine up lower everywhere on desktop (−2.4 to −9.6 s) and at Imperial, LSE, Queen Mary and King's mobile (−0.3 to −1.7 s); UCL mobile 6.3 → 6.5 s is level (its world was ready the moment its intro began in both runs, so engine up is the intro's start; its prepare 1.8 → 0.9 s). Triangles level or lower (the largest rise Imperial desktop 0.47 +0.3%; down to −3.2% at Imperial desktop 0.56); draw calls the same bar ±1 (LSE desktop 0.36 +1, UCL mobile 0.47 +1, King's desktop 0.47 −1); ms per frame level or lower (Queen Mary desktop 0.36 917 → 983 ms is within the spread, its GPU time 896 → 858 ms). Programs the same at start-up (UCL mobile prints 67 because its count was read later, with the upgrade in; 67 at the end in both). City vertices level or lower (Imperial −2%, King's −0.6%, the rest within 0.01%).
  - Checks:
    - no console errors at any of the five, desktop or mobile (only the usual parallel-compile warning);
    - the engine starts everywhere;
    - the hand-built fallback still works at UCL and Imperial with `ucl.json` and `imperial.json` missing (only their expected 404s).
  - Next:
    - realism: "Trees, part 6" (Imperial's unspent room, mobile's vertices), then "Street furniture, part 3" and "Imperial landmarks, part 3";
    - lag: "Start-up's work, part 3": `city:buildings`, what is left of `prepare:upload`, the river mask.
- 2026-12-24 (night, branch `city-refine-2026-12-24`): the boroughs' inventories plant trees the map lacks, under a tree budget set by the camera's own frames; the ground map paints in about two thirds of the time. Triangles level or lower (−9% to +0.7%); draw calls level (+1 at most desktop frames, from the blob level's new range; −2 to +2 on mobile); `city:ground` busy lower at every university and device; engine up level or lower.
  - Realism: "Trees, part 4" (backlog, ticked; "Trees, part 5" added), its first item.
    - `bake_city.py`: `INV_ADD` on, the map's own trees first in `t` (`tn` counts them). Added: UCL 9,112, Imperial 6,620, Queen Mary 11,246, LSE 5,039, King's 4,055 inventory trees. The city data 22–61 KB larger gzipped (the largest LSE's, 1.09 MB).
    - `city.js`: the budget by the camera's frames (see the item); `engine.js` gives it the views (`camViews`). Desktop draws, of the inventories' trees: UCL 1,191, Imperial 1,056, Queen Mary 562, King's 567, LSE 375 (mobile 0–241). `render_intro.py`'s `trees` line now shows the views, the vertices against the budget, the real trees, the inventories' among them and the fill, and the trees turned away (by the level that was full, then for vertices, then seen by no view).
    - The extract was refetched and rebaked mid-night, set off by the branch's bake change (`4c9bec5`); the after frames are from that data.
  - Results by university (`renders/2026-12-24.jpg`: each university's 0.47 desktop frame before and after; `-mobile.jpg`; `-closeups.jpg`: Imperial's Kensington Gardens and LSE's Embankment, before above after):
    - Imperial: better. Kensington Gardens' trees from the Royal Parks' inventory stand in their rows along the walks round the Albert Memorial, where the fill had scattered them.
    - UCL: rows of street trees along the streets north and east of the campus where there were none; the squares and the Quad as before.
    - Queen Mary: Mile End Park's tree masses as before, its lawns more open (fewer scattered fill trees); a few more street trees.
    - LSE and King's: the Embankment's planes and gardens as before; a few street trees more round the Strand.
    - Mobile: much the same at all five (few of the inventories' trees fit the vertices there).
  - Lag: "Start-up's work" (backlog, ticked for `city:ground`; "Start-up's work, part 2" added).
  - Before → after: before from main's build (a copy of `site/`), after from the final build (`0575f7e`), one at a time on the same machine. Ms are swiftshader ms between frames, so only the change counts.


    | Desktop | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris | `city:ground` busy | trees |
    |---|---|---|---|---|---|---|
    | UCL | 12.7 → 13.9 s | 1033 → 1083 / 74 → 75 / 0.4974 → 0.4751M | 983 → 800 / 83 → 83 / 0.5175 → 0.4936M | 1000 → 1017 / 141 → 142 / 0.4846 → 0.4862M | 546 → 565 ms | 6367 → 5853 |
    | Imperial | 21.8 → 18.6 s | 1200 → 1167 / 88 → 88 / 0.5906 → 0.5747M | 1283 → 1283 / 103 → 104 / 0.7098 → 0.6973M | 783 → 817 / 158 → 159 / 0.6070 → 0.5972M | 742 → 363 ms | 4232 → 4214 |
    | LSE | 21.4 → 17.8 s | 1133 → 1117 / 78 → 79 / 0.5059 → 0.4892M | 1050 → 1067 / 78 → 79 / 0.4763 → 0.4445M | 1033 → 1033 / 136 → 136 / 0.7498 → 0.7384M | 682 → 382 ms | 5309 → 5397 |
    | Queen Mary | 21.0 → 18.2 s | 983 → 950 / 62 → 62 / 0.4011 → 0.3957M | 883 → 883 / 87 → 85 / 0.4674 → 0.4246M | 800 → 817 / 132 → 132 / 0.5958 → 0.6002M | 855 → 793 ms | 4719 → 4676 |
    | King's | 16.9 → 17.4 s | 1017 → 1083 / 73 → 74 / 0.4808 → 0.4571M | 1017 → 1033 / 74 → 75 / 0.4012 → 0.3852M | 1000 → 1017 / 111 → 112 / 0.5920 → 0.5829M | 645 → 515 ms | 5366 → 4967 |

    | Mobile | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris | `city:ground` busy | trees |
    |---|---|---|---|---|---|---|
    | UCL | 6.9 → 5.6 s | 100 → 100 / 61 → 63 / 0.3036 → 0.2987M | 117 → 117 / 77 → 77 / 0.3156 → 0.3169M | 117 → 117 / 133 → 133 / 0.3212 → 0.3215M | 198 → 106 ms | 1240 → 1242 |
    | Imperial | 9.8 → 10.2 s | 100 → 100 / 86 → 87 / 0.3342 → 0.3257M | 100 → 117 / 93 → 94 / 0.3372 → 0.3342M | 100 → 100 / 151 → 150 / 0.3802 → 0.3809M | 480 → 218 ms | 1375 → 1254 |
    | LSE | 9.6 → 9.9 s | 100 → 100 / 63 → 63 / 0.2723 → 0.2630M | 100 → 100 / 73 → 74 / 0.2474 → 0.2405M | 117 → 117 / 135 → 135 / 0.5809 → 0.5780M | 438 → 351 ms | 1214 → 1227 |
    | Queen Mary | 9.8 → 9.9 s | 100 → 83 / 63 → 63 / 0.2515 → 0.2514M | 83 → 83 / 76 → 76 / 0.2649 → 0.2500M | 100 → 100 / 126 → 126 / 0.3052 → 0.3023M | 632 → 378 ms | 1412 → 1420 |
    | King's | 9.3 → 9.5 s | 100 → 100 / 58 → 58 / 0.2613 → 0.2539M | 100 → 100 / 67 → 68 / 0.2266 → 0.2247M | 117 → 117 / 110 → 110 / 0.4246 → 0.4231M | 459 → 379 ms | 1182 → 1215 |

  - Repeats, interleaved (the build before last, the same code bar the trees' order): UCL desktop engine up 14.5 / 13.5 / 13.9 / 13.9 s before against 14.8 / 17.0 / 13.3 / 14.4 s after, `city:ground` 565 / 669 / 683 / 485 → 479 / 595 / 466 / 347 ms (the batch's 546 → 565 ms is the spread); LSE mobile engine up 9.8 / 9.7 → 9.7 / 9.4 s, 0.56 at 133 / 183 → 167 / 117 ms. Imperial mobile engine up was 9.8 → 9.8 / 10.5 / 10.2 s over three after batches, its `prepare:upload` swinging 0.8–1.4 s (nothing of this night's).
  - So: triangles level or lower everywhere (the largest rises Queen Mary desktop 0.56 +0.7%, UCL mobile 0.47 +0.4%, UCL desktop 0.56 +0.3%; the rest +0.2% or lower, down to −9% at Queen Mary desktop 0.47); draw calls +1 at most desktop frames (the blob level's casting bucket now in range), −2 to +2 on mobile; ms per frame level within the spread; engine up level or lower (3–4 s lower at Imperial, LSE and Queen Mary desktop in the batch); `city:trees` and `city:tree-meshes` 40–110 ms dearer (see "Start-up's work, part 2"); programs the same at start-up. City vertices level or lower (desktop 1.82–2.30M, UCL −4%, King's −5%; mobile 0.65–0.72M).
  - Checks:
    - no console errors at any of the five, desktop or mobile (only the usual parallel-compile warning);
    - the engine starts everywhere;
    - the hand-built fallback still works at UCL and Imperial with `ucl.json` and `imperial.json` missing (only their expected 404s; the skip button clears the intro).
  - Next:
    - realism: "Trees, part 5" (spend the budget's slack on more of the inventories' trees, open lawns in surveyed parks), then "Street furniture, part 3" and "Imperial landmarks, part 3";
    - lag: "Start-up's work, part 2": `prepare:upload`, `city:buildings`, and the tree budget's garbage.
- 2026-12-22 (night, branch `city-refine-2026-12-22`): the boroughs' tree inventories reach the bake and name the map's unnamed trees; the city builds in about two thirds of the time on desktop. Engine up 14–29% lower on desktop in the batch (UCL 33.7 / 31.1 → 16.3 / 18.5 s and LSE 29.8 / 33.2 → 19.9 / 21.5 s interleaved), level on mobile; draw calls level; triangles level (−1.4% to +1.5%); ms per frame level once settled (see below).
  - Realism: "Trees, part 3" (backlog), its first item: the species, from one list for every borough. The rest is split into part 4.
    - `fetch-city-trees.yml` runs `borough_trees.py` in CI (the shell here cannot reach the portal): the GLA's London Public Realm Trees (November 2025, 1.14M trees: every borough's, the City's, TfL's and the Royal Parks', OGL v3.0), 200 MB of CSV; the trees in each site's download box go to `raw/<site>.trees.json.gz` (UCL 19,665, Imperial 12,234, Queen Mary 23,141, LSE and King's 16,012) with their Latin and common names. Its columns: `lat`, `lon`, `taxon_species`, `common_name`, `taxon_genus`, `location`, `canopy_m`, `height_m` and more; the heights came back empty.
    - `bake_city.py` (`inventory_trees`): a mapped tree whose form is not known (0, or 6 broadleaved) takes the form of the nearest inventory tree within 6 m. Named: UCL 1,970 of its 3,842 mapped trees, Imperial 1,552 of 2,831, Queen Mary 1,303 of 2,536, LSE 2,762 of 6,276, King's 2,479 of 6,490; mostly planes, limes and other large broadleaves, cherries and pears (`tree_inventory` in `bake.log`). The forms drawn shift accordingly, for example Imperial desktop 1684 / 1547 / 586 / 393 / 98 → 1463 / 1956 / 358 / 347 / 108 (plane / large / small / slender / conifer), Queen Mary 1941 / 1384 / 756 / 519 / 80 → 1834 / 1681 / 615 / 481 / 108.
    - The intro credits "Trees © GLA (OGL)" beside the map and LiDAR credits.
    - Tried and not merged: adding the inventories' trees the map lacks (4,000–11,000 a site, `INV_ADD`, off). They lie mostly along the streets round the campus, where the camera passes close: with `city.js`'s budget unchanged they drew 0.03–0.05M more canopy triangles a frame (UCL 0.56 +3.8% / +8.7% of the frame, Imperial 0.36 +11%), and every way of winning that back the same night (three quarters of the budget, crowded crowns in three lobes, the near lobe priced 4, half the lobes from 750 m, the parks' real trees and the fill in one nearest-first list) drew a third to a half fewer trees in all: Kensington Gardens and Mile End Park read barer from the intro's frames. The code is on the branch (`city.js` at `3172863`); "Trees, part 4" has the plan (weigh a lobe by its distance from the camera's path).
  - Results by university (`renders/2026-12-22.jpg`: each university's 0.47 desktop frame before and after; `-mobile.jpg`):
    - UCL, Imperial, LSE, Queen Mary and King's: the same scenes; the named trees take their own forms (Imperial's and Queen Mary's streets more full-crowned limes and planes in place of the mix's small ornamentals; the Embankment's planes at LSE and King's). A small change from the intro's frames; nothing else differs (checked frame by frame, desktop and mobile).
  - Lag: "Start-up time" (backlog, ticked; "Start-up's work" added).
    - The generators yield a phase's name where it starts, `engine.js` sums each phase's work and `render_intro.py` prints a `startup` line. Before: UCL desktop did 3.8 s of work in 76 slices over 25 s of building. Each slice was about 50 ms, then the main thread waited about 330 ms for the GPU's frame, because a slice was sized by the frame's main-thread cost (`frameMs`, about 7 ms under swiftshader). A slice is now also at least half the drawn frame's real cost (`gpuMs`, the time to the next frame less the slices run in it, when over 30 ms), once the intro has begun. Behind the picker the slices stay short: the bigger ones queued GPU work that delayed the next world's first frame by 1.4 s when another university was picked (Queen Mary mobile, intro starts 6.0 → 7.4 s), now level. Desktop now builds in 11–15 slices; mobile's frames are cheap, so mobile is set by the work (2.7–4 s busy), which the next item takes on.
  - Before → after: before from main's build (a copy of `site/`), after from the final build (`7a77669`), one at a time on the same machine. (The machine changed mid-night; the earlier batches are not compared.) Ms are swiftshader ms between frames, so only the change counts.

    | Desktop | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 29.9 → 22.3 s | 1000 → 1333 / 74 → 74 / 0.4962 → 0.4977M | 950 → 1100 / 83 → 83 / 0.5132 → 0.5178M | 1200 → 1267 / 141 → 141 / 0.4845 → 0.4846M |
    | Imperial | 32.3 → 25.4 s | 1367 → 1467 / 88 → 88 / 0.5926 → 0.5906M | 1233 → 1650 / 103 → 103 / 0.7161 → 0.7127M | 933 → 967 / 158 → 158 / 0.5978 → 0.6069M |
    | LSE | 29.5 → 21.0 s | 1250 → 1400 / 78 → 78 / 0.5085 → 0.5066M | 883 → 1400 / 78 → 78 / 0.4738 → 0.4773M | 1250 → 1317 / 136 → 136 / 0.7484 → 0.7500M |
    | Queen Mary | 26.5 → 20.5 s | 1016 → 1333 / 62 → 62 / 0.3996 → 0.4011M | 883 → 1250 / 87 → 87 / 0.4638 → 0.4682M | 1133 → 1017 / 132 → 132 / 0.6007 → 0.5958M |
    | King's | 26.4 → 22.0 s | 1300 → 1317 / 73 → 73 / 0.4816 → 0.4804M | 950 → 1250 / 74 → 74 / 0.3993 → 0.4001M | 1216 → 1300 / 111 → 111 / 0.5897 → 0.5928M |

    | Mobile | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 7.4 → 7.2 s | 133 → 133 / 61 → 61 / 0.3040 → 0.3036M | 150 → 150 / 77 → 77 / 0.3202 → 0.3156M | 150 → 133 / 133 → 133 / 0.3240 → 0.3212M |
    | Imperial | 10.9 → 11.1 s | 117 → 117 / 86 → 86 / 0.3320 → 0.3342M | 133 → 133 / 93 → 93 / 0.3364 → 0.3372M | 117 → 133 / 151 → 151 / 0.3827 → 0.3802M |
    | LSE | 10.4 → 9.8 s | 117 → 117 / 63 → 63 / 0.2714 → 0.2722M | 117 → 117 / 73 → 73 / 0.2462 → 0.2471M | 150 → 150 / 135 → 135 / 0.5826 → 0.5808M |
    | Queen Mary | 11.2 → 10.4 s | 117 → 100 / 63 → 63 / 0.2510 → 0.2515M | 117 → 100 / 75 → 76 / 0.2641 → 0.2649M | 133 → 117 / 126 → 126 / 0.3052 → 0.3054M |
    | King's | 9.6 → 10.2 s | 117 → 117 / 58 → 58 / 0.2612 → 0.2617M | 117 → 133 / 67 → 67 / 0.2255 → 0.2266M | 133 → 133 / 110 → 110 / 0.4221 → 0.4246M |

  - Repeats, before and after interleaved:
    - The batch's desktop ms read higher after at most frames (for example LSE 0.47 883 → 1400) with the same draws and triangles. Measured with the frames taken 20 s after engine up instead of 3 s (UCL desktop, before / after / before / after): 0.36 at 1033 / 1067 / 1067 / 1150 ms, 0.47 at 983 / 950 / 983 / 1033 ms: level. The clouds-only frame (0.25) stays dearer after (217 / 250 → 367 / 367 ms): the engine's adaptive quality had stepped the clouds down over the long build's slow frames before, and has had fewer of them now. On a real GPU those windows are half a second, so it steps down either way.
    - LSE desktop: engine up 29.8 / 33.2 → 19.9 / 21.5 s.
    - Queen Mary mobile (the intro starts before the city is built): intro starts 6.0 / 5.9 s → 7.4 / 7.4 s with the first build, level after the slices were kept short behind the picker.
  - So: engine up lower on desktop at every university, level on mobile (−0.8 to +0.6 s); draw calls level (Queen Mary mobile 0.47 one more); triangles level (−1.4% to +1.5%, the trees' new forms: Imperial desktop 0.56 +1.5%, Queen Mary 0.47 +0.9%, UCL 0.47 +0.9%); ms per frame level once settled; programs the same at start-up and at the end (King's desktop 59 → 60 at the end).
  - Size: the city data 0.5–2 KB larger gzipped (the named forms), the raw inventories 84–156 KB each. City vertices level (desktop 1.83–2.40M, mobile 0.65–0.72M, as before).
  - Checks:
    - no console errors at any of the five universities, on desktop or mobile (only the usual parallel-compile warning);
    - the engine starts everywhere;
    - the hand-built fallback still works at UCL and Imperial with `ucl.json` and `imperial.json` missing (only their expected 404s; the skip button clears the intro).
  - The extract refetch the bake's change set off failed at Geofabrik's download (nothing committed); the bake is from the branch's 23:55 extract.
  - Next:
    - realism: "Trees, part 4" is now the top item (its first item needs the tree budget weighed by the camera's path first), then "Street furniture, part 3" and "Imperial landmarks, part 3";
    - lag: "Start-up's work" (new): `prepare:upload`, `city:ground` and `city:buildings` are the largest.

- 2026-12-19 (night, branch `city-refine-2026-12-19`): South Kensington's museums get their roofs and their heights: the V&A's slate ranges and glazed galleries, the Henry Cole Wing, the tower's open crown; the Science Museum at its parts' heights with the Wellcome Wing; the museums' windows lit at dawn. The walls' and roofs' runs join across hidden tiles. Draw calls lower or level at every university, device and frame (up to 7 fewer: Imperial desktop 95 / 110 / 163 → 88 / 103 / 158); triangles level (−0.1% to +0.4%; Imperial desktop 0.47 +0.5% on the median of its runs, the museums' new roofs); Imperial one program fewer.
  - Realism: "Imperial landmarks, part 2" (backlog), all but the NHM's roofs (split into part 3).
    - The V&A (`southken.js`): `edgeRanges` puts a 12 m range under pitched slate along every wall of 12 m or more round the outline and the John Madejski Garden, where it fits inside (trimmed at re-entrant corners); `roofLights` lays glazed ridges in rows 9.5 m apart along the Cromwell Road front over the galleries between the ranges (cells of 3 m at least 13 m from every wall, three runs in four kept). The rest stays lead flat, now paler than the slate. The Henry Cole Wing (the old Science Schools) at the north-west corner on Exhibition Road is its own prism at 28 m, red brick dressed in buff terracotta with arcaded windows in tiers and a slate ridge; the V&A's outline is drawn without it (`VA_MAIN`, `VA_HCW`), so their walls never share a plane. The tower's lantern is an open octagon of columns under a ring, and over it the open crown: eight ribs curving up and in to the boss Fame stands on (it was a hollow cone).
    - The Science Museum: the map's one building (its LiDAR median, 15.5 m) is skipped and the museum drawn on its mapped outline, cut in three with shapely: the East Block behind its hand-built front at 24 m (the front box cut out, so no two walls share a plane), the Centre Block at 21 m with glazed roof lights along it, and the Wellcome Wing at the west end at 28 m in blue glass in a fine grid of mullions, faintly lit from within. Portland stone walls with five floors of windows.
    - The museums' windows lit at dawn: the NHM's, the V&A's, the Science Museum's and the Henry Cole Wing's walls have an emissive mask (black but for a part of their warm windows), where the whole texture was the emissive map at intensity 0.
    - Paying for it: the museums' walls (the NHM, the V&A, the Henry Cole Wing, the Science Museum, the Wellcome Wing) and their lead flats and roof lights are drawn from one atlas (`museumWall`, six strips of 512 × 256: five walls and the roofs' colour blocks; `prism`'s `st` and `roofUV`, `roofAt`, `bxN` for the NHM's boxes), and the three museums are merged together, so the stone, slate, dark and gold they share are one draw each. A first build with a material each read Imperial mobile 93 → 97 and 151 → 155 draws at 0.47 and 0.56 (`TRIS=1`: `sk-glass`, `sk-ww`, `sk-varoof`, the Science Museum's walls beside the NHM's); with the atlas it is level, and desktop 5–7 fewer. Matte glass (no metalness): the atlas is one material. The lantern is in the museums' stone (its own double-sided material before: one program fewer).
  - Results by university (`renders/2026-12-19.jpg`, `-pairs.jpg`):
    - Imperial: the clearest from the fixed cameras (sheets): from the north-east the V&A's roof is ranges of slate round its edges and garden with long glazed ridges between, where it was one black flat; the Henry Cole Wing stands up at its corner; the Science Museum's Wellcome Wing rises over the Centre Block's roof lights beside the campus, and the museums' windows are lit. From the intro's own frames (0.36–0.56) the change is small: the Science Museum and the Wellcome Wing behind the Queen's Tower, the V&A's roofs a few pixels.
    - UCL, LSE, Queen Mary and King's: no visible change (checked frame by frame, desktop and mobile); the lag work only.
  - Lag: "The far tiles' runs" (backlog: done by joining runs, not reordering them; ticked).
    - `tiledLevels` in `city.js`: a run joins the next run at its level across tiles out of view (not drawn at either level) when those carry at most `GAP_JOIN` (2000) index entries, about 670 triangles, at that level. Chosen in a copy of main's build patched to read the cap from the page (the same frames at 0 / 1500 / 6000 / 30000 entries and no cap): UCL desktop 0.36 78 → 74 (1500 or 6000) → 70 (30000, +4% triangles) → 69 (no cap, +8%); Imperial 0.47 110 → 109 → 106 → 100 (+5%); King's mobile 0.36 59 → 58 → 56 (+1.2%). The cap keeps the triangles within the run-to-run spread.
  - Before → after: before from main's build (a copy of `site/`); after from `482cff2` for UCL, LSE, Queen Mary and King's (the later commits change only `southken.js`, Imperial's) and from the final build (`ea2846f`) for Imperial, one at a time. Ms are swiftshader ms between frames, so only the change counts.

    | Desktop | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 28.3 → 27.9 s | 1350 → 967 / 78 → 74 / 0.4953 → 0.4961M | 900 → 850 / 88 → 83 / 0.5125 → 0.5133M | 1133 → 1133 / 141 → 141 / 0.4845 → 0.4845M |
    | Imperial | 39.5 → 30.1 s | 1350 → 1267 / 95 → 88 / 0.5916 → 0.5925M | 1250 → 1217 / 110 → 103 / 0.7096 → 0.7161M | 900 → 883 / 163 → 158 / 0.5962 → 0.5978M |
    | LSE | 35.5 → 30.9 s | 1367 → 1283 / 79 → 79 / 0.5073 → 0.5094M | 1017 → 967 / 78 → 78 / 0.4744 → 0.4741M | 1233 → 1150 / 136 → 136 / 0.7480 → 0.7485M |
    | Queen Mary | 31.1 → 27.6 s | 950 → 983 / 62 → 62 / 0.3996 → 0.3996M | 783 → 800 / 88 → 87 / 0.4640 → 0.4646M | 933 → 917 / 133 → 132 / 0.6005 → 0.6009M |
    | King's | 29.7 → 27.6 s | 1350 → 1183 / 73 → 73 / 0.4816 → 0.4816M | 917 → 900 / 74 → 74 / 0.3993 → 0.3998M | 1183 → 1067 / 111 → 111 / 0.5899 → 0.5903M |

    | Mobile | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 6.5 → 6.0 s | 133 → 117 / 62 → 61 / 0.3039 → 0.3040M | 133 → 133 / 77 → 77 / 0.3202 → 0.3202M | 133 → 133 / 133 → 133 / 0.3240 → 0.3240M |
    | Imperial | 12.5 → 11.5 s | 133 → 117 / 89 → 86 / 0.3312 → 0.3320M | 133 → 150 / 93 → 93 / 0.3359 → 0.3364M | 133 → 117 / 151 → 151 / 0.3823 → 0.3827M |
    | LSE | 10.2 → 9.5 s | 117 → 117 / 65 → 63 / 0.2713 → 0.2714M | 100 → 117 / 73 → 73 / 0.2461 → 0.2461M | 150 → 133 / 135 → 135 / 0.5826 → 0.5826M |
    | Queen Mary | 10.5 → 11.2 s | 117 → 100 / 65 → 63 / 0.2509 → 0.2510M | 100 → 83 / 76 → 75 / 0.2634 → 0.2641M | 117 → 100 / 126 → 126 / 0.3052 → 0.3053M |
    | King's | 10.3 → 9.7 s | 100 → 117 / 59 → 58 / 0.2608 → 0.2612M | 100 → 100 / 67 → 67 / 0.2255 → 0.2255M | 167 → 150 / 111 → 110 / 0.4217 → 0.4221M |

  - Repeats, before and after interleaved:
    - Imperial desktop (final build): engine up 39.5 / 31.8 / 28.6 → 30.1 / 31.5 / 30.1 s; 0.36 at 1350 / 1250 / 1433 → 1267 / 1300 / 1333 ms; 0.47 at 1250 / 1150 / 1217 → 1217 / 1200 / 1200 ms with 0.7096 / 0.7111 / 0.7144M → 0.7161 / 0.7131M triangles (they vary run to run; medians 0.7111 → 0.7146M, +0.5%, the museums' new roofs about 0.003M of it); 0.56 at 900 / 883 / 900 → 883 / 917 ms. Imperial mobile: 0.47 at 133 / 133 / 183 → 150 / 133 ms, 0.56 at 133 / 100 / 117 → 117 / 100 ms.
    - Queen Mary mobile: engine up 10.5 / 11.3 / 11.0 → 11.2 / 12.0 / 10.7 s (level); 0.47's +0.27% triangles in every run is a joined hidden tile.
    - UCL desktop 0.36's 1350 → 967 ms is the run-to-run spread, not the 4 draws.
  - So: draw calls lower or level at every university, device and frame (by up to 7; Imperial desktop 5–7, UCL desktop 4–5 at 0.36 and 0.47, mobile 1–3 at 0.36); triangles level (−0.1% to +0.4%, Imperial desktop 0.47 +0.5% on medians: the joined hidden tiles and the museums' roofs); engine up level or lower; ms per frame level or lower within noise. Programs: Imperial 49 → 48 at start-up and 58 → 57 at the end (the lantern's double-sided material gone); the rest level, ±1 at the end.
  - Size: no change to the city data (no rebake). City vertices: Imperial −344 (the Science Museum's map building, now hand-built), the rest the same: desktop 1.82–2.42M, mobile 0.65–0.72M.
  - Checks:
    - no console errors at any of the five universities, on desktop or mobile (only the usual parallel-compile warning);
    - the engine starts everywhere;
    - the hand-built fallback still works at UCL and Imperial with `ucl.json` and `imperial.json` missing (only their expected 404s; the hand-built city renders with the museums on their outlines, and the skip button clears the intro), Imperial checked again on the final build.
  - Sheets: `renders/2026-12-19.jpg` (the V&A from the north-east and the Science Museum from the west, before and after; each university's 0.47 frame after), `-pairs.jpg` (the V&A's tower, the V&A from over Cromwell Road, the Science Museum beyond the Queen's Tower, before and after).
  - Next:
    - realism: "Trees, part 3" is now the top item (its first item needs a CI fetch of the boroughs' inventories), then "Street furniture, part 3" and "Imperial landmarks, part 3";
    - lag: "Start-up time" (new): engine up is the one lag number no night has moved on purpose.

- 2026-12-17 (night, branch `city-refine-2026-12-17`): the traffic moves and keeps to the map's bus lanes, painted red; the street's three glow families drawn as one; the gap's fill measured and found to cost nothing. Draw calls 1–3 lower at almost every university, device and frame; triangles level (−0.8% to +0.7%); ms per frame level or lower; one program more at start-up (the glows' haze).
  - Realism: "Street furniture, part 2" (backlog), its first two items; the rest split into part 3.
    - The traffic moves. A moving vehicle carries its motion in its instance matrix's bottom row, which an affine matrix leaves 0, 0, 0: speed, span and phase. Every haze-patched program (`atmo.js`, `MOVE_GLSL`) reads the row before `main`'s first line, slides the instance along its own +x axis by `mod(phase + speed * uMoveT, span)`, clears the row and `#define`s `instanceMatrix` to the corrected copy, so the shadows, normals and haze all use it. A zero row leaves a matrix as it was, so no program is added for it; the ambient occlusion's normal pass and the close-ups' depth pass run the same lines (`moving` in `atmo.js`, `engine.js`). `ATMO.uMoveT` is the engine's clock.
    - `street.js`: each main road is cut into straight runs, and each lane of a run into the stretches free of the stopped vehicles (the queues at the signals, the buses at the stops), the campus and the scene's edge. Along a stretch the traffic is a pattern of a few vehicles at one speed (8–11 m/s, buses in their lane 6–8) that repeats every P metres (at most 160), so a vehicle driving off the end of its P is taken over by its copy in the next: they appear only at the stretch's start (a junction, the back of a queue) and leave at its end. The vehicle's head and tail lamps and TAXI sign move with it by the same row. `city.js`'s `inst` writes the row and takes each moving instance's whole way into its 200 m cell's bounds, so a cell is culled only when none of its vehicles can be in view.
    - The bus lanes: `bake_city.py` writes a sixth element on a road with a bus lane, its kerbs (1 left of the points' direction, 2 right; from `busway`, `busway:left|right|both`, `lanes:bus|psv(:forward|:backward)`, `bus:lanes`, `psv:lanes`; swapped for `oneway=-1`): UCL 242 roads, Imperial 31, LSE 253, Queen Mary 141, King's 218. `city.js` paints them on the ground's canvas (3 m of red along the kerb and its wide white line), so they cost no draw. Where the road is wide enough (12.4 m), `street.js` puts a bus lane in the kerb lane with its buses and cabs, keeps the general lane 3.2 m in from it with no buses, and stops the buses at the stops in it.
    - The streaks (`trafficU` in `city.js`) now fade out wherever the vehicles are drawn with their lights: within `vehR` of the campus (850 m, mobile 550) and 450–600 m of the camera, at any height (they faded only below 180 m and within 700–1000 m of the campus).
  - Results by university (`renders/2026-12-17.jpg`, `-pairs.jpg`):
    - UCL: from close up the clearest (the sheet): the main road by the campus has its red bus lanes, a bus in its lane, and 1.5 s later every moving vehicle has moved on (about 1500 pixels of the frame change between the two shots; the parked and queued ones stay). From the intro's own frames (0.36–0.56) the traffic is dots of light, as before; the lanes read dark under the dawn grade.
    - Imperial, LSE, Queen Mary and King's: the same street scene (their traffic moves and keeps to their bus lanes; Imperial's snapshot maps only 31); no other change in their frames (checked frame by frame, desktop and mobile).
    - The traffic is sparser on curving roads (UCL 445 → 269 vehicles moving; part 3).
  - Lag: "The gap's fill" (backlog: measured, no cost, nothing changed), and "The street's glows in one draw" (backlog, new and ticked).
  - Before → after: before from main's build (a copy of `site/`), after from the final build (`dba7ee9`), one at a time on the same machine. The after build also has the monthly extract refetched on the branch (King's: 9 shopfronts more), which the before has not. Ms are swiftshader ms between frames, so only the change counts.

    | Desktop | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 28.0 → 23.1 s | 1167 → 833 / 80 → 78 / 0.4950 → 0.4956M | 850 → 750 / 90 → 88 / 0.5160 → 0.5121M | 1083 → 1000 / 143 → 141 / 0.4853 → 0.4845M |
    | Imperial | 33.9 → 28.9 s | 1233 → 1167 / 95 → 95 / 0.5916 → 0.5917M | 1117 → 1067 / 112 → 110 / 0.7166 → 0.7121M | 850 → 800 / 165 → 163 / 0.5959 → 0.5962M |
    | LSE | 26.9 → 24.0 s | 1200 → 1133 / 79 → 79 / 0.5084 → 0.5083M | 867 → 833 / 80 → 78 / 0.4772 → 0.4746M | 1117 → 1050 / 138 → 136 / 0.7511 → 0.7485M |
    | Queen Mary | 26.9 → 20.3 s | 900 → 833 / 62 → 62 / 0.3995 → 0.3996M | 800 → 667 / 88 → 88 / 0.4640 → 0.4630M | 883 → 783 / 135 → 133 / 0.5996 → 0.6004M |
    | King's | 24.0 → 25.6 s | 1133 → 1083 / 75 → 73 / 0.4828 → 0.4816M | 850 → 783 / 76 → 74 / 0.3975 → 0.4002M | 1033 → 983 / 114 → 111 / 0.5885 → 0.5901M |

    | Mobile | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 6.2 → 7.2 s (rerun 6.3) | 117 → 100 / 65 → 63 / 0.3037 → 0.3040M | 133 → 117 / 79 → 77 / 0.3205 → 0.3202M | 117 → 117 / 134 → 133 / 0.3238 → 0.3240M |
    | Imperial | 10.8 → 10.7 s | 100 → 100 / 89 → 89 / 0.3312 → 0.3312M | 117 → 117 / 95 → 93 / 0.3354 → 0.3359M | 100 → 100 / 151 → 151 / 0.3796 → 0.3823M |
    | LSE | 9.8 → 9.6 s | 117 → 100 / 65 → 65 / 0.2711 → 0.2713M | 100 → 83 / 75 → 73 / 0.2465 → 0.2461M | 133 → 117 / 137 → 135 / 0.5819 → 0.5826M |
    | Queen Mary | 10.2 → 10.1 s | 83 → 83 / 65 → 65 / 0.2508 → 0.2509M | 83 → 83 / 77 → 76 / 0.2641 → 0.2634M | 100 → 100 / 128 → 126 / 0.3053 → 0.3051M |
    | King's | 9.6 → 9.4 s | 100 → 100 / 58 → 59 / 0.2615 → 0.2608M | 100 → 83 / 70 → 67 / 0.2259 → 0.2255M | 117 → 117 / 113 → 111 / 0.4215 → 0.4217M |

  - Repeats: UCL desktop 0.47 over every run on the night: before 850, 967, 1117, 1033 ms (GPU 842, 981, 943, 1052); after 750, 1183 ms (GPU 763, 1025): level within the spread. UCL mobile's 7.2 s engine up came with 67 programs at start-up (the background loads landed early); the rerun read 6.3 s and 45.
  - So: draw calls lower or level at every university, device and frame but King's mobile 0.36 (58 → 59), by 1–3; triangles level (−0.8% to +0.7%: Imperial mobile 0.56 +0.7% from the moving vehicles' wider cell bounds, King's desktop 0.47 +0.7% with its new shopfronts); engine up level or lower (desktop 20.3–28.9 s); ms per frame level or lower within noise. Programs one more at start-up everywhere (the street's glows now have the haze, their own program; the moving vehicles add none), level or one or two more at the end.
  - Size: city JSON gzipped: LSE, Queen Mary and King's +0.001 MB (the bus lanes), UCL and Imperial the same (0.78–1.06 MB). City vertices level or lower (fewer vehicles): desktop 1.84–2.42M, mobile 0.65–0.72M.
  - Checks:
    - no console errors at any of the five universities, on desktop or mobile (only the usual parallel-compile warning);
    - the engine starts everywhere;
    - the hand-built fallback still works at UCL and Imperial with `ucl.json` and `imperial.json` missing (only their expected 404s; the hand-built city renders, and the skip button clears the intro).
  - The first commit was not `[skip ci]`, so the extract fetch ran on the branch and rebaked with the new code (`a5e33b2`): the after frames have that month's data.
  - Sheets: `renders/2026-12-17.jpg` (UCL's main road by the campus before, after, and after 1.5 s later; each university's 0.47 frame after), `-pairs.jpg` (UCL 0.36 and 0.56 before and after; Gower Street from above, 1.5 s apart).
  - Next:
    - realism: "Imperial landmarks, part 2" is now the top item, then "Trees, part 3" and "Street furniture, part 3";
    - lag: "The far tiles' runs".

- 2026-12-15 (night, branch `city-refine-2026-12-15`): the map's own UCL across Gower Street drawn at last (its wings, Gower Street ranges and Quad, planted and lit, casting no shadow); the aviation lights as octahedra, a campus's small instanced parts merged, Imperial's plain facade program gone. Triangles 4–11% lower at every university, device and frame; draw calls lower or level everywhere (UCL 4–9 fewer); programs level or one fewer.
  - Realism: "Trees, part 2" (backlog), its UCL item done in full, the crown-spread item closed (no data), the rest split into part 3.
    - What the bare ground was: the hand-built Wilkins Building and Main Quad stand across Gower Street from the real ones, on the Cruciform's site, so the low dawn sun (0.7 degrees up, from the real UCL's side) lights the Portico. The bake's third UCL keep-out rectangle (`(-95, 95, 114, 250)`, the "sun gap") emptied the real UCL: its North and South Wings, the Gower Street ranges (the Chadwick Building, the North-West Wing, the Lewis Building), the Kathleen Lonsdale, Andrew Huxley and Bernard Katz Buildings, the Quad's 23 mapped trees, and `london.js`'s `keepReal` kept trees, lamps and traffic off it. From 0.47 it was a grey plot with its paths painted on.
    - `bake_city.py`: UCL's keep-out is now the two hand-built rectangles, plus every building or part whose centre is inside the real Wilkins Building's mapped outline and the gate's two lodges (which the hand-built campus has). 18 buildings come back (city JSON gzipped +1.1 KB, 0.88 MB); the Physics Building's centre falls inside the Wilkins outline, so it stays out.
    - `city.js`: a `shade(x, z)` option (`london.js`: false in the sun gap). Buildings there go to a tile of their own (the key + 500, centred on its own tile, never casting); trees and other instanced pieces there go to their level's non-casting bucket (no new mesh). So the dawn light on the Portico and the Quad is as before (checked at 0.47 to 0.66). No trees or lamps under the camera's descent over the gap (0.57 to 0.66), where a plane's crown filled part of the 0.6 frame in a first build.
  - Results by university (`renders/2026-12-15.jpg`, `-pairs.jpg`):
    - UCL: the clearest change. At 0.47 the plot beyond the Quad is a block of lit three- and four-storey ranges round a court, with the Quad's trees, as the street continues; at 0.56 the camera flies over the real UCL, not bare ground, to the sunlit Portico. The court where the Wilkins Building stands is still bare paving between its wings (part 3).
    - Imperial, LSE, Queen Mary and King's: no visible change (checked frame by frame, desktop and mobile; Imperial's landmarks and Queen Mary's campus close up after the merges); the lag work only.
  - Lag: "Imperial's extra program and the glows'" (backlog), and two cuts found on the way (backlog, ticked):
    - Imperial's third facade program was the plain one: its landmarks' facade boxes (12 single meshes) and its campus's one lone brick box, beside the outer city's instanced facades and the campus's merged `FAC_ATTR` ones. Both now merge as `FAC_ATTR` (`mergeInterior`'s `only` and `single` options): programs 49 → 48 at start-up, 59 → 56–57 at the end, and the landmarks' 12 boxes are 5 meshes. The glows share the campuses' lamp heads' program already (listed by `renderer.properties`' current program per material); nothing to fold.
    - The aviation lights on the tall tops (about 450 at every university) were 80-triangle spheres, 0.035–0.038M triangles a frame for red dots a few pixels across; now 8-triangle octahedra of the same area (`avGeometry` in `materials.js`): the bulk of the 4–11% fewer triangles everywhere.
    - A campus's small instanced parts (UCL's `stone2` 7 draws, `colstone` 4, `iron` 3: columns, balusters, railings, posts) are baked into their material's merged mesh in `mergeCampus` (`inst` option: unpatched materials, no instance colours, at most 40k vertices, written straight into one geometry a part). UCL 4–9 draws fewer a frame, the others 1–7.
    - Tried and dropped: ordering the walls' and roofs' tiles by ring and bearing from each camera ("The far tiles' runs"): fewer runs at Imperial and Queen Mary, more at UCL and King's on mobile (UCL mobile 0.36 +5 draws). Back to the serpentine; noted in the backlog.
  - Before → after: before from main's build (a copy of `site/`), after from the final build (`7ab3021`), one at a time. The session moved to another machine between the two batches, so the ms and engine-up columns compare different hosts; the same-machine repeats below are the fair ms comparison. Draw calls and triangles are the same on either.


  - Repeats on one machine, before and after interleaved (ms between frames; GPU = swiftshader's timer): UCL desktop engine up 27.1 / 26.2 → 25.1 / 24.1 s; 0.36 at 1100 / 1117 → 1150 / 1133 ms; 0.47 at 850 / 783 / 1000 / 1100 → 1083 / 983 / 1050 / 1067 ms (GPU 836 / 1004 / 992 → 804 / 1071 / 1052); 0.56 at 1083 / 1017 → 1083 / 1083. UCL mobile engine up 6.5 → 6.2 s, frames 150 / 133 / 117 → 133 / 133 / 117 ms. LSE mobile 9.2 → 9.4 s, 117 / 100 / 133 → 133 / 100 / 117 ms. Queen Mary mobile 9.7 / 9.7 / 9.4 → 10.0 / 9.8 s (an earlier build, before the instanced parts were written into one geometry, read 10.5), 117 / 83 / 100 ms either way. King's desktop 27.6 → 26.3 s, 0.47 1350 → 1333 ms.
  - So: triangles lower at every university, device and frame (4–11%); draw calls lower or level (UCL desktop 88 / 95 / 147 → 80 / 90 / 143, mobile 73 / 83 / 141 → 65 / 79 / 135; Imperial 2–7 fewer; LSE level; Queen Mary and King's one fewer); programs level at start-up but Imperial (−1), level or lower at the end; engine up level within noise; ms per frame level within noise. UCL desktop 0.47 leans up on one machine (median 1000 → 1050 ms, GPU 992 → 1052): the gap's ranges now fill with facade fragments a part of the frame that was flat ground. Within the run-to-run spread, but it is the one number to watch (lag backlog).
  - Size: city JSON gzipped: UCL 0.884 → 0.885 MB, the rest unchanged. City vertices: UCL 2.4448 → 2.4390M desktop, 0.7306 → 0.7274M mobile (the budget's planting shifts nearer); the rest unchanged.
  - Checks:
    - no console errors at any of the five universities, on desktop or mobile (only the usual parallel-compile warning);
    - the engine starts everywhere;
    - the hand-built fallback still works at UCL and Imperial with `ucl.json` and `imperial.json` missing (only their expected 404s; the hand-built city renders, and the skip button clears the intro).
  - The bake commit is `[skip ci]`, so the extract fetch did not run on the branch; the site extracts are main's. Merging changes `bake_city.py` on main, which re-runs the fetch there.
  - Sheets: `renders/2026-12-15.jpg` (UCL at 0.47 before and after, and each other university's 0.47 frame after, with its numbers), `-pairs.jpg` (UCL at 0.36, 0.47 and 0.56, before and after).
  - Next:
    - realism: "Street furniture, part 2" is now the top item ("Trees, part 3", whose first item needs a new CI fetch, below "Imperial landmarks, part 2");
    - lag: "The gap's fill" (UCL 0.47's facade fragments), then "The far tiles' runs".

- 2026-12-12 (night, branch `city-refine-2026-12-12`): the museums of South Kensington on their mapped footprints; the walls' and roofs' tiles drawn as runs of one index. Draw calls 15–65% fewer on desktop and 5–41% on mobile, at every university and frame; triangles the same (Imperial +0.2–0.4%, its new museum walls and the mews the old V&A rectangle hid).
  - Realism: "Imperial landmarks" (backlog).
    - Checked against the map: the hand-built NHM sat square to the grid with its entrance 20 m east of the real one and its west wing and the Earth Galleries missing; the two Science Museum boxes had been carried 121 m east with the NHM's shift, across Exhibition Road onto the V&A's site; the V&A was boxes short of its outline, its tower 36 m south of its front. Imperial's map is the Overpass snapshot, which has no V&A at all: its outline (and the NHM's) come from the monthly extract, simplified to 0.8 m and kept in `southken.js` (`NHM_OUTLINE`, `VA_OUTLINE`, `VA_GARDEN`).
    - NHM: walls on its outline (Waterhouse's terracotta bands and arched windows, 4.5 m bays, slate roof), the front laid out in its own frame and turned 6.9 degrees onto its mapped line: the entrance block 7.5 m proud where mapped, the twin towers (58 m), the end pavilions with their towers, the front range's slate roof and spirelets, Hintze Hall's roof. The Earth Galleries' Portland stone front on Exhibition Road.
    - Science Museum: the East Block's front on its mapped line on Exhibition Road (Portland stone, eleven giant columns on a balcony over the ground floor, entablature, cornice, the doors); the rest is the map's own building behind it.
    - V&A: walls on its outline round the John Madejski Garden, out to its northern edge (red brick, Portland stone bands and pilasters, two tiers of tall windows), the stone frontispiece, entrance arch and tower with its crown and Fame at the middle of the Cromwell Road front, the Aston Webb Screen across the Sackler Courtyard and the courtyard's tiles. The map's buildings are now skipped by the V&A's outline, not its rectangle, so the mews and houses beside it that the rectangle hid are drawn.
    - `prism` (walls and a flat roof on an outline, uv in metres), `placeSince` (a landmark's parts turned onto its mapped line) and `ridge` in `southken.js`; the old `LANDMARK_FIX.nhm` shift is gone. Everything merges per material as before; Imperial's draw calls for the museums are no more than the old boxes'.
  - Results by university (`renders/2026-12-12.jpg`, `-pairs.jpg`):
    - Imperial: the clearest from the fixed cameras (pairs): the NHM's front on Cromwell Road, Exhibition Road with the Science Museum's columns where the stray box was, the V&A's front and tower, the museums from the north-east. From the intro's own frames, the V&A and its tower show beyond the campus at 0.36.
    - UCL, LSE, Queen Mary and King's: no visible change (checked frame by frame, desktop and mobile); the lag work only.
  - Lag: "The walls' and roofs' per-tile LODs" (backlog), the walls and roofs (Imperial's extra program moves to its own item).
    - `tiledLevels` in `city.js`: every tile's walls in one vertex buffer (roofs another), the index laid out twice (every tile's triangles in a serpentine order over the tiles, then their base triangles in the same order). A `THREE.LOD` holder's `update` gives each tile its level by its centre's distance and culls it by its own bounding sphere, as its two LOD meshes were; each run of consecutive tiles at one level (casting tiles apart) is one draw of a range of that index, from a small pool of meshes sharing the buffers. No upload after the first: only the draw ranges change. So the triangles drawn are the same as before. When the shadow map is due, every casting tile is drawn; in the engine's warm-up and upload passes (culling off) each tile is drawn once and one tile's base with the far program, so both programs compile up front.
    - At first the warm-up drew every tile at both levels; King's engine up read 30.7–32.4 s against 26.6–30.3 s before. Drawing each tile once (second build, `49916eb`) brought it back: two interleaved pairs 30.7 → 29.5 s and 31.9 → 29.6 s.
    - `TRIS=1` at Imperial 0.47: 7 `cityfan-far` and 8 `cityrooft` L1 runs (was a draw a tile in view), 2 `cityfan` L0. Next: an order that keeps the frustum's tiles together (backlog).
  - Before → after: before from main's build (a copy of `site/`), after from the final build (`49916eb`), one at a time. Ms are swiftshader ms between frames, so only the change counts.

    | Desktop | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 29.7 → 31.1 s | 1300 → 1017 / 143 → 88 / 0.5258 → 0.5263M | 983 → 967 / 118 → 95 / 0.5448 → 0.5450M | 1150 → 1233 / 174 → 147 / 0.5120 → 0.5120M |
    | Imperial | 39.9 → 36.8 s | 1417 → 1233 / 170 → 102 / 0.6224 → 0.6247M | 1333 → 1333 / 159 → 119 / 0.7450 → 0.7481M | 1000 → 983 / 201 → 167 / 0.6315 → 0.6286M |
    | LSE | 34.3 → 34.9 s | 1400 → 1433 / 149 → 79 / 0.5367 → 0.5372M | 1050 → 1067 / 124 → 80 / 0.5050 → 0.5046M | 1283 → 1300 / 169 → 138 / 0.7792 → 0.7796M |
    | Queen Mary | 30.9 → 27.6 s | 1066 → 983 / 181 → 63 / 0.4329 → 0.4329M | 867 → 900 / 153 → 90 / 0.4994 → 0.4999M | 1016 → 1033 / 165 → 136 / 0.6275 → 0.6275M |
    | King's | 28.3 → 32.2 s | 1350 → 1383 / 134 → 76 / 0.5100 → 0.5100M | 1017 → 983 / 115 → 77 / 0.4245 → 0.4245M | 1250 → 1166 / 147 → 115 / 0.6151 → 0.6147M |

    | Mobile | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 7.0 → 6.9 s | 133 → 117 / 96 → 73 / 0.3355 → 0.3357M | 167 → 150 / 95 → 83 / 0.3487 → 0.3487M | 150 → 150 / 150 → 141 / 0.3526 → 0.3526M |
    | Imperial | 11.1 → 11.0 s | 133 → 117 / 118 → 96 / 0.3633 → 0.3642M | 133 → 133 / 115 → 101 / 0.3676 → 0.3685M | 117 → 133 / 161 → 153 / 0.4112 → 0.4127M |
    | LSE | 10.1 → 10.0 s | 117 → 117 / 96 → 65 / 0.2985 → 0.2985M | 117 → 117 / 92 → 75 / 0.2745 → 0.2745M | 183 → 150 / 147 → 137 / 0.6097 → 0.6101M |
    | Queen Mary | 10.5 → 10.6 s | 117 → 117 / 112 → 66 / 0.2844 → 0.2844M | 100 → 83 / 101 → 78 / 0.2977 → 0.2977M | 117 → 117 / 136 → 129 / 0.3378 → 0.3379M |
    | King's | 9.4 → 9.9 s | 117 → 117 / 86 → 60 / 0.2885 → 0.2885M | 117 → 117 / 83 → 71 / 0.2535 → 0.2535M | 150 → 167 / 124 → 114 / 0.4488 → 0.4488M |

  - Repeats: UCL desktop, two interleaved pairs (first build, whose frames are the same): engine up 30.7 / 28.9 → 29.0 / 29.8 s; 0.56 at 1250 / 1250 → 1183 / 1200 ms (the batch's 1150 → 1233 is the run-to-run spread). King's desktop engine up over every run: before 28.3, 30.3, 26.6, 30.7, 31.9 s; after (final build) 32.2, 29.5, 29.6 s: level within the spread.
  - So: draw calls lower at every university, device and frame (desktop by 15–65%, mobile by 5–41%); triangles level (Imperial +0.2–0.4% from the new museum walls and the mews, its 0.56 desktop −0.5%; the rest within ±0.1%); engine up level within noise (desktop 27.6–36.8 s, mobile 6.9–11.0 s); ms per frame level or lower within noise (Imperial 0.36 desktop 1417 → 1233). Programs level at start-up everywhere (43–49) and at the end.
  - Size: no change to the city data; Imperial's city vertices +0.3% (the mews). Desktop 1.84–2.44M, mobile 0.65–0.73M.
  - Checks:
    - no console errors at any of the five universities, on desktop or mobile (only the usual parallel-compile warning);
    - the engine starts everywhere;
    - the hand-built fallback still works at UCL and Imperial with `ucl.json` and `imperial.json` missing (only their expected 404s; the hand-built city renders with the museums placed, and the skip button clears the intro).
  - Sheets (the fixed cameras from the first build, whose geometry is the same): `renders/2026-12-12.jpg` (each university's 0.47 frame after, with its numbers; the museums from the north-east), `-pairs.jpg` (Imperial before and after from four fixed cameras: the NHM from Cromwell Road, Exhibition Road from the north, the V&A's Cromwell Road front, the museums from the north-east; and a crop of the 0.36 frame).
  - Next:
    - realism: "Trees, part 2" is now the top item; "Imperial landmarks, part 2" (the V&A's roofs and Henry Cole Wing, the Science Museum behind its front) below "Street furniture, part 2";
    - lag: "Imperial's extra program and the glows'", then "The far tiles' runs".

- 2026-12-10 (night, branch `city-refine-2026-12-10`): the street scene (lamp columns, London buses at the mapped stops, traffic queued at the mapped signals, one-way streets, parked cars, bus shelters); every tiled instanced level one draw call, culled by 200 m cell. Draw calls lower at every university, device and frame but LSE 0.56 mobile (+1), triangles lower everywhere but Queen Mary 0.36 (level).
  - Realism: "Street furniture" (backlog).
    - The data: the extract's filter now keeps `highway=bus_stop`, `traffic_signals` and bus platforms (UCL's Overpass snapshot takes them from the extract, as it does the shops). `bake_city.py` writes `bs` (bus stops within 1.3 km: x, z, 1 shelter, 2 lit; a stop mapped twice within 6 m once) and `tl` (traffic signals), and one-way roads carry a fifth element (1; `oneway=-1` reversed, roundabouts one-way). UCL 128 stops (92 with shelters), 436 signals; Imperial 101 (79), 158; Queen Mary 119 (107), 151; LSE 195 (130), 481; King's 202 (127), 520; one-way roads 1189–3439 a site. City JSON gzipped +2.7 to +6.2 KB (0.78–1.06 MB).
    - `street.js`: lamp columns at every lamp pool the ground already paints (a black heritage column with a lit lantern on the side streets, a tall grey column with its LED head out over the carriageway on the main roads), within 650 m of the campus (420 m mobile); vehicles in the left-hand lanes within 850 m (550 m): red double-deck buses (their decks dimly lit, the back panelled), black cabs (most with the amber TAXI sign lit), cars and vans, each with its head and tail lamps; queued back from about half the signals' approaches, a bus waiting at about a third of the stops, and the rest of the dawn traffic sparse along the main roads; one-way streets all one way (two lanes, or one down a narrow street); cars parked along the side streets' kerbs within 520 m (330 m); a shelter (roof on four posts, glass back and ends) at every stop the map gives one. Its own random stream, so nothing else in the city moves. UCL desktop: 2159 lamps, 1860 vehicles (27 at stops, 322 queued, 1051 parked), 40 shelters.
    - Instanced through the city's tiled instancing (below), by 200 m cell: lamp columns from 320 m (heritage) and 420 m (main roads) not drawn, the glows from 600 m, vehicles from 720–900 m, shelters from 450 m. The traffic streaks fade out within 1 km of the campus once the camera is below 180 m, where the vehicles take over.
  - Results by university (`renders/2026-12-10.jpg`, `-pairs.jpg`):
    - UCL: the clearest from the intro's own frames: red buses and cars along Gower Street at 0.47, lamp columns lit along the pavements. At street level (Tottenham Court Road, fixed camera) the street is full: buses ahead, the one-way traffic, cars parked, LED heads and lanterns.
    - King's and LSE: the Embankment and the Strand carry traffic and lamp columns; small from the 0.47 frame.
    - Queen Mary: buses and traffic on Mile End Road past the park; the road's streak dots are fainter at 0.47.
    - Imperial: traffic and buses along Kensington Gore and the side streets parked up; Exhibition Road is inside the campus model's keep-out (part 2).
    - The trees at LSE, Queen Mary and King's are placed a little differently: the branch's extract fetch brought in the month's new map data (roads, shops), which shifts the park fill's random stream. UCL's data is unchanged but for `bs`, `tl` and the one-way flags.
  - Lag: "The city's per-tile instanced near levels" (backlog), done for every instanced level.
    - `inst` in `city.js`: each 400 m tile still picks its level by its centre's distance (as its `THREE.LOD` did), but each level of a family (chimneys, trunks, the five canopy levels, and the street's families) is one `InstancedMesh` for every tile (two where tiles cast shadows). Before each render a holder `THREE.LOD`'s `update` copies in the instances of the 200 m cells in view at that level, only when that set of cells changes (an update range, not the whole buffer). No distance cut in the shader, so the triangles counted are the ones drawn; the cells cull four times finer than the tiles. When the shadow map is due, the casting levels take every cell in range (`tileView.shadowPending`, set in `engine.js`), so shadows from trees behind the camera are not lost.
    - Checked in the browser: at UCL 0.36, 0.47 and 0.56, no cell with an instance inside the camera's frustum was left out, and each level's count matched its cells.
    - `render_intro.py` counts a tiled level's vertices from `userData.instTotal` (every instance it can draw, as the per-tile meshes were counted), labels its level in `TRIS=1` from `userData.lodLevel`, and prints the street's counts.
  - Before → after: before from main's build (a copy of `site/`), after from the build with the one-way streets (`a512456`; the last commit's panelled bus backs and dimmer decks change no counts: UCL desktop rerun 143 / 118 / 174 draws, 0.5263 / 0.5450 / 0.5120M), one at a time. Ms are swiftshader ms between frames, so only the change counts.

    | Desktop | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 28.6 → 30.1 s | 1283 → 1050 / 174 → 143 / 0.5561 → 0.5264M | 917 → 1000 / 135 → 118 / 0.5542 → 0.5456M | 1150 → 1267 / 192 → 174 / 0.6218 → 0.5120M |
    | Imperial | 37.9 → 36.7 s | 1433 → 1450 / 201 → 170 / 0.6470 → 0.6227M | 1283 → 1333 / 177 → 160 / 0.8843 → 0.7502M | 967 → 1033 / 216 → 201 / 0.8455 → 0.6312M |
    | LSE | 38.5 → 35.7 s | 1467 → 1467 / 187 → 150 / 0.5815 → 0.5376M | 1050 → 1083 / 147 → 124 / 0.5470 → 0.5052M | 1300 → 1333 / 184 → 169 / 0.8033 → 0.7796M |
    | Queen Mary | 32.8 → 26.6 s | 1067 → 1100 / 228 → 181 / 0.4319 → 0.4329M | 983 → 933 / 181 → 153 / 0.5169 → 0.5002M | 1050 → 1067 / 184 → 165 / 0.8892 → 0.6275M |
    | King's | 30.8 → 30.3 s | 1400 → 1400 / 162 → 134 / 0.5568 → 0.5100M | 983 → 1017 / 137 → 115 / 0.5162 → 0.4245M | 1266 → 1267 / 162 → 148 / 0.6491 → 0.6153M |

    | Mobile | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 6.9 → 7.1 s | 133 → 133 / 108 → 97 / 0.3583 → 0.3357M | 150 → 150 / 100 → 95 / 0.3806 → 0.3487M | 133 → 133 / 151 → 150 / 0.4072 → 0.3526M |
    | Imperial | 11.2 → 12.2 s | 133 → 150 / 130 → 118 / 0.3771 → 0.3633M | 150 → 150 / 117 → 115 / 0.4182 → 0.3676M | 133 → 133 / 165 → 161 / 0.4619 → 0.4112M |
    | LSE | 10.4 → 9.9 s | 133 → 133 / 108 → 96 / 0.3059 → 0.2985M | 133 → 117 / 95 → 92 / 0.2956 → 0.2745M | 150 → 150 / 146 → 147 / 0.6305 → 0.6101M |
    | Queen Mary | 10.9 → 10.3 s | 133 → 100 / 123 → 112 / 0.2843 → 0.2844M | 100 → 100 / 110 → 101 / 0.3000 → 0.2977M | 133 → 117 / 139 → 136 / 0.3994 → 0.3379M |
    | King's | 9.7 → 9.9 s | 117 → 133 / 98 → 86 / 0.3083 → 0.2885M | 117 → 117 / 85 → 83 / 0.2773 → 0.2535M | 150 → 150 / 124 → 124 / 0.4793 → 0.4488M |

  - Repeats: UCL desktop, four interleaved pairs (before, after): 0.36 at 1133 / 1250 / 1283 / 1300 → 1100 / 1333 / 1383 / 1350 ms; 0.47 at 1000 / 950 / 1150 / 950 → 917 / 1000 / 1217 / 1100; 0.56 at 1100 / 1167 / 1233 / 1267 → 1117 / 1000 / 1300 / 1250. Level within the run-to-run spread (about ±10%): the batch's 0.56 at 1150 → 1267 is that spread. Under swiftshader the frame is the facade program's fragments; the fewer draws and triangles do not show there.
  - So: draw calls lower at every university, device and frame (by 2–21%) but LSE mobile 0.56 (146 → 147); triangles lower everywhere (by 0.1–29%) but Queen Mary 0.36 (desktop +0.2%, mobile level); engine up level or lower (desktop 26.6–36.7 s, mobile 7.1–12.2 s; Imperial mobile 11.2 → 12.2 s, within its spread); ms per frame level within noise. Programs: one more at start-up at UCL, Imperial, Queen Mary and King's (an unhazed program, the glows'), level at the end but Queen Mary (+1).
  - Size: city vertices up 4–8% (desktop 2.11–2.44M, mobile 0.65–0.73M), the street's instances counted in full (most are never drawn at once: by cell and distance).
  - Checks:
    - no console errors at any of the five universities, on desktop or mobile (only the usual parallel-compile warning);
    - the engine starts everywhere;
    - the hand-built UCL fallback still works with `ucl.json` missing (only its expected 404; the hand-built city renders, and the skip button clears the intro).
  - Sheets: `renders/2026-12-10.jpg` (each university's 0.47 frame after, with its numbers; UCL at street level), `-pairs.jpg` (Tottenham Court Road at street level and from 70 m, and 0.47 crops at UCL, King's, Queen Mary and Imperial, before and after).
  - Next:
    - realism: "Imperial landmarks" is now the top item; "Street furniture, part 2" (the traffic moving, bus lanes, Exhibition Road, phone and post boxes) below "Trees, part 2";
    - lag: "The walls' and roofs' per-tile LODs, and Imperial's extra program", and the glows' extra program.

- 2026-12-08 (night, branch `city-refine-2026-12-08`): the trees by species and form, Kensington Gardens and the squares planted at last; the campuses' facade boxes merged. Triangles lower at every university, device and frame but King's 0.47 desktop (level), draw calls lower almost everywhere.
  - Realism: "Trees" (backlog).
    - The bake: `tree_form` in `bake_city.py` gives each mapped tree a form from its `genus`, `species`, `taxon` and their English names (a cultivar's form first: `Fastigiata`, `Italica`), else `leaf_type`, written one character a tree as `ts` (only `ts` differs from main's bake). Named: UCL 163 of 3819 (121 planes), Imperial 15 of 2831 (13 planes), Queen Mary 7 of 2485, LSE 853 of 6275 and King's 1193 of 6489 (planes, maples, limes, cherries, pears, alders, birches, ginkgos); the rest carry only `leaf_type` (UCL 782, Imperial 1872, Queen Mary 330, LSE 830, King's 780 `broadleaved`) or nothing.
    - The forms (`city.js`): 1 plane, 16–26 m (or as mapped), a high open crown of separate clumps round a top one on a long pale stem; 2 large broadleaf (lime, oak, chestnut, maple), a full round crown; 3 small ornamental (cherry, pear, rowan; some purple-leaved plums), 6–10 m; 4 slender (birch, ginkgo, alder), an upright oval of stacked lobes on a pale stem; 5 conifer, a narrowing cone, dark. A tree the map does not name is drawn from where it stands, after the mix the named ones show: street trees about a third planes, the squares' edges 70% planes, big parks' belts and avenues planes and limes, groves mixed with a few conifers, woods without planes. The far blob of each tree takes its form's shape.
    - The parks: the old fill went smallest park first and ran out of its 5200 trees in parks of about 1.5 ha, so Kensington Gardens, Hyde Park, Russell Square, Lincoln's Inn Fields and the larger squares had nothing but their mapped trees. Now every park, square and wood offers candidates (the squares' edges and lawns as before; in the big parks a belt along the edge, groves and open lawns from a smooth noise field about 60 m across, and avenues both sides of their straight walks over 60 m, kept off the paths), none within 5 m of a mapped tree, and they are planted nearest the campus first, loosely (distance × 0.7–1.3, so a park thins out rather than stopping at a line). The mapped trees go first, nearest first too.
    - The budget: in canopy lobes, weighed by what a lobe costs where it stands (3 within 400 m of the campus, 2 to 700 m, 1 to 1100 m, 0.5 beyond), 29k desktop and 12k mobile, at the least the old fill spent (it spent 30–47k and 13–18k by the same measure), and 1.4 times that at Queen Mary, whose old fill spent that much more. A smaller form has fewer lobes (planes 5–6, broadleaf 4–5, the others 3–4; trees in a grove or wood 3), so more trees fit: desktop UCL 5200 → 6579, LSE 5487, King's 5565, Queen Mary 4617, Imperial 4302 (each 5200 before; now where they show); mobile 1228–1404 (1400). `render_intro.py` prints each run's trees, lobes, cost and forms.
    - Paying for them: the canopies are 80-triangle lobes within 300 m of their tile (40 on mobile), 20-triangle from 300 m (the 40-triangle level from 400 m and the 20 from 650 m were), halved and grown from 850 m (was 1100 m), one blob a tree from 1800 m. The trunks are three-sided and open at both ends (6 triangles, not 10) and stop at 700 m (was 900 m).
  - Results by university (`renders/2026-12-08.jpg`, `-pairs.jpg`):
    - Imperial: the clearest change. Kensington Gardens is a park of groves and open lawns with avenues along its walks, behind the Albert Memorial and the Hall, where it had a few mapped trees along its edges.
    - UCL: Russell Square (fixed camera) is ringed by tall open planes where it had a thin ring of round trees; from the intro's own aerial frames the change is small (the small ornamentals and the bare ground behind the Main Quad, kept clear by `london.js`, see "Trees, part 2").
    - King's and LSE: plane avenues along the Victoria Embankment and in Lincoln's Inn Fields and the Embankment Gardens; the nearest mapped street trees all drawn (the old cap took the first 3120 of 6275 in file order, wherever they were).
    - Queen Mary: Mile End Park's far reach is wooded; its near lawns a little barer than before; the canal close up lined with tall planes as before.
    - The campuses' facades look the same after the merge (Imperial's ranges and Queen's Tower, UCL's wings, Queen Mary's and King's fronts).
  - Lag: "The campus's facade boxes, and what the merge still leaves" (backlog), the facade boxes.
    - `mergeInterior` now merges facade boxes too: each vertex carries its box's own position, normal and size (`facP`, `facN`, `facSc`), and the merged mesh gets a copy of the facade material with `FAC_ATTR` defined (keyed and haze-patched like the original, sharing its uniforms, so `stoneExterior` still turns it to ashlar by key). `engine.js` no longer skips `/^facade/` in `mergeCampus`. With one canopy level fewer per tile, desktop draw calls fell by up to 21 a frame (UCL 7–11, Imperial 18–21, Queen Mary 0–6, King's 6–10); LSE's campus has no facade boxes, and its draw calls are level.
    - `qm-iron`'s draws are the clock's hands (they move) and the instanced railings and lamps: nothing to merge as they are. The per-tile near levels (`city-chim`, `city-trunk`, `cityfan` L0) are the next lag item.
    - Imperial compiles one program more (47 → 48 at start-up, 58 → 59 at the end): the merged facade variant beside the instanced terraces' facades; also in the next item. The others are level.
  - Before → after: before from main's build (a copy of `site/`), after from the final build (`fa08def`; the other four universities on `5fe5eeb`, which differs only in Queen Mary's budget), one at a time (4-decimal triangles). Ms are swiftshader ms between frames, so only the change counts.

    | Desktop | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 32.0 → 32.5 s | 1633 → 1517 / 181 → 174 / 0.6154 → 0.5561M | 1183 → 1150 / 146 → 135 / 0.7212 → 0.5542M | 1483 → 1467 / 202 → 192 / 0.7266 → 0.6218M |
    | Imperial | 43.9 → 41.1 s | 1683 → 1733 / 222 → 201 / 0.7453 → 0.6471M | 1600 → 1567 / 200 → 179 / 0.9331 → 0.8917M | 1283 → 1150 / 234 → 216 / 0.8489 → 0.8454M |
    | LSE | 37.3 → 37.7 s | 1766 → 1716 / 186 → 187 / 0.6271 → 0.5853M | 1350 → 1233 / 143 → 146 / 0.5549 → 0.5499M | 1750 → 1517 / 184 → 183 / 0.8893 → 0.8022M |
    | Queen Mary | 38.6 → 31.3 s | 1300 → 1267 / 234 → 228 / 0.4577 → 0.4310M | 1150 → 1133 / 186 → 181 / 0.6697 → 0.5147M | 1300 → 1267 / 184 → 184 / 0.9152 → 0.8932M |
    | King's | 33.0 → 37.5 s | 1617 → 1633 / 171 → 161 / 0.6118 → 0.5540M | 1133 → 1250 / 142 → 136 / 0.5106 → 0.5154M | 1550 → 1550 / 169 → 161 / 0.7333 → 0.6510M |

    | Mobile | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 7.9 → 7.5 s | 150 → 150 / 119 → 109 / 0.4093 → 0.3586M | 183 → 167 / 108 → 100 / 0.4712 → 0.3806M | 183 → 150 / 163 → 151 / 0.5238 → 0.4072M |
    | Imperial | 12.7 → 11.7 s | 200 → 150 / 148 → 130 / 0.3935 → 0.3771M | 183 → 183 / 130 → 117 / 0.5027 → 0.4182M | 150 → 150 / 178 → 165 / 0.4759 → 0.4619M |
    | LSE | 11.1 → 10.3 s | 150 → 150 / 112 → 108 / 0.3257 → 0.3056M | 167 → 133 / 97 → 95 / 0.3517 → 0.2955M | 217 → 167 / 145 → 146 / 0.6814 → 0.6312M |
    | Queen Mary | 11.4 → 11.5 s | 150 → 133 / 133 → 123 / 0.2884 → 0.2844M | 166 → 117 / 117 → 108 / 0.3718 → 0.2991M | 166 → 150 / 139 → 139 / 0.4396 → 0.3991M |
    | King's | 10.8 → 10.1 s | 150 → 133 / 107 → 98 / 0.3290 → 0.3081M | 133 → 133 / 95 → 85 / 0.3239 → 0.2774M | 167 → 167 / 132 → 124 / 0.5243 → 0.4787M |

  - Repeats and spread:
    - King's desktop, two more pairs (before, after, before, after): engine up 39.4 / 37.8 s before and 37.1 / 36.0 s after (the table's 33.0 → 37.5 is the spread); 0.47 at 0.5121 / 0.5121M before and 0.5154 / 0.5154M after (the first before run read 0.5106M, and 0.5167M in a TRIS run), 142 → 136 draws, 1900 / 1850 → 1900 / 1767 ms. Level: +0.6%, inside the before runs' own spread, with 6 draws fewer.
    - LSE desktop 0.36 and 0.56: one draw more and one fewer; 0.47 three more (a TRIS before run read 144). Level within noise, with the triangles lower.
    - So: triangles lower at every university, device and frame (by 0.4–23%) but King's 0.47 desktop (level); draw calls lower or level everywhere (LSE within +3); programs level but Imperial +1; engine up level within noise (desktop 31.3–41.1 s, mobile 7.5–11.7 s); ms per frame lower or level within noise.
    - On the way: with the old canopy levels and a lobe budget alone, the planted parks put Imperial 0.47 desktop at 1.40M and its mobile 0.56 at +21%; weighing the budget by distance, the 20-triangle lobes from 300 m (40 near on mobile) and the 850 m halving brought every frame back. Tuned by patching the budget into a local copy of the build, then committed.
  - Size: city JSON gzipped +0.2 to +1.2 KB (`ts`): 0.78 to 1.05 MB. City vertices lower: desktop 2.25–2.43M → 1.70–2.29M (−6% to −26%), mobile 0.75–0.80M → 0.60–0.67M (−14% to −20%): fewer lobes, the 40-triangle level gone on desktop, trunks of 6 vertices.
  - Checks:
    - no console errors at any of the five universities, on desktop or mobile (only the usual parallel-compile warning);
    - the engine starts everywhere;
    - the hand-built UCL fallback still works with `ucl.json` missing (only its expected 404; the hand-built city renders, and the skip button clears the intro).
  - The bake commit is `[skip ci]`, so the extract fetch did not run on the branch; the site extracts are main's. Merging changes `bake_city.py` on main, which re-runs the fetch there.
  - Sheets: `renders/2026-12-08.jpg` (each university's 0.47 frame after, with its numbers; Russell Square), `-pairs.jpg` (Kensington Gardens and Russell Square from fixed cameras, King's Embankment at 0.47, Queen Mary's canal and Mile End Park, Imperial at 0.47, before and after).
  - Next:
    - realism: "Street furniture" is now the top item ("Trees, part 2" below the landmarks);
    - lag: "The city's per-tile instanced near levels".

- 2026-12-05 (night, branch `city-refine-2026-12-05`): the canals beyond the map, St Pancras Lock's gates for UCL, every lock gate mitred upstream; the campus exteriors merged per material (0.47 desktop: Queen Mary 315 → 186 draw calls, Imperial 359 → 200).
  - Realism: the Thames, part 9.
    - The canals beyond the map: `bake_city.py` writes `cn`, the canals' mapped lines (`waterway=canal`, not the Islington and Maida Hill tunnels) from the site's extract and the skyline's, each run outside the map's square, cut at its edge, simplified to about half a pixel, out to 4.6 km: UCL 50 runs (13.6 km: the Regent's Canal from King's Cross past Camden to Little Venice), Imperial 26 (10.8 km: the Grand Union to Paddington and Little Venice), Queen Mary 79 (20.1 km: the Regent's Canal north and west, the Hertford Union, the Limehouse Cut), LSE 60 and King's 59 (13.6 km: Islington and City Road). Width from `width`, else 13 m (8 m in a lock). The skyline extract now keeps `waterway=canal` lines (`pbf_filter.py` and the fetch's tags-filter).
    - `city.js` lays them as strips of water on the far ground, 0.15 m up, in the water's mesh (no new draw call), broken where they reach the river or a dock beyond the map, out to 4.5 km (3.2 km on mobile; beyond, 13 m of water seen at 6 degrees is under a pixel deep). The far ground is drawn with a polygon offset in `london.js`, `southken.js` and `cityworld.js`, so it never fights them. `canalNear` keeps the outer city's boxes off them by their half-width and 3 m (not the river's 50 m); every box is still drawn from the random stream first, so the rest keep their places and colours.
    - St Pancras Lock: UCL's map is the Overpass snapshot, which has no lock gates or canal lines; `lock_gates` now takes them from UCL's monthly extract (2 gates). It lies 1.5 km from the campus, beyond the gates' 1 km drawing distance, so it is data for now. Camden's three locks are on the canal beyond the map (part 10).
    - Which way the gates point: OpenStreetMap draws a waterway the way it flows, and the canal lines here do (the Regent's Canal from Camden down to Limehouse, the Hertford Union east to the Lea), so `lk`'s direction is downstream and `bridges.js` mitres every pair upstream (it alternated by place). Gates drawn as ways across the canal take the canal line's direction too.
  - Results by university (`renders/2026-12-05.jpg`, `-pairs.jpg`):
    - Queen Mary: the clearest change. The Regent's Canal no longer stops at the map's edge: from the 0.47 frame it runs on north, and the Hertford Union glints across to the Lea (pairs sheet).
    - UCL: the Regent's Canal winds from King's Cross through the outer city towards Camden where there were only boxes; faint from the intro's own 0.36 frame (1.5–2.5 km off), clear from a fixed camera above the map's edge.
    - Imperial, LSE and King's: their canals (Paddington, Islington) are behind the cameras or under a pixel from the intro's frames; each university's own frames look as before, with far fewer draw calls (below). The campuses close up (UCL's portico and reading room at 0.62 and 0.8, Queen Mary's tower and ashlar at 0.62 and 0.7) look the same.
  - Lag: "The campus exteriors' small parts" (backlog).
    - `mergeCampus` (`engine.js`) also runs `mergeInterior` on the campus group: one mesh per material and layer, leaving out the interior (already merged), the furniture, the clock hands and the facade boxes, whose windows come from each box's own scale (`mergeInterior`'s skipped keys may now be a RegExp). `stoneExterior` changes the materials in place, so the ashlar still finds them by key.
    - Draw calls, desktop / mobile: at 0.36 UCL 237 → 181 / 177 → 121, Imperial 381 → 223 / 306 → 148, LSE 258 → 186 / 185 → 112, Queen Mary 363 → 234 / 262 → 133, King's 253 → 171 / 189 → 107; and lower at every frame (table). Close up: UCL 0.62 268 → 215, 0.7 236 → 194, 0.8 94 → 90; Queen Mary 0.62 299 → 181, 0.7 200 → 173.
    - Paying for the canals: their strips are about 0.0005–0.001M triangles in view, about what the outer city's boxes kept off them saved; vertices only where a canal bends, and none beyond 4.5 km. Triangles are level or lower at every frame (−0.3% to +0.02%) but the noisy Queen Mary 0.47 (level on repeats, below). The merge costs a little close up, where parts that were culled one by one are now drawn with their mesh: Queen Mary 0.7 1.5537 → 1.5562M (+0.16%: `stone-ash` 0.0002M in 16 draws → 0.0022M in 1).
  - Before → after: before from main's build (a copy of `site/`), run in turn with the first after build (`6687017`); after from `1123a95` (the canals cut at 4.5 km and their vertices thinned), run straight after. The final bake (`cn` out to 4.6 km, `bf8841b`) gives the same draw calls, triangles and city vertices (checked at Queen Mary and King's desktop and UCL mobile). Ms are swiftshader ms between frames, slower tonight than on 12-03 and swinging ±20% run to run, so only the change counts.

    | Desktop | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 33.1 → 34.1 s | 1450 → 1450 / 237 → 181 / 0.6176 → 0.6175M | 1183 → 1267 / 202 → 146 / 0.7189 → 0.7188M | 1633 → 1550 / 258 → 202 / 0.7259 → 0.7257M |
    | Imperial | 39.8 → 35.2 s | 1800 → 1783 / 381 → 223 / 0.7452 → 0.7450M | 1583 → 1650 / 359 → 200 / 0.9329 → 0.9302M | 1283 → 1467 / 393 → 235 / 0.8516 → 0.8514M |
    | LSE | 35.2 → 35.5 s | 1783 → 1700 / 258 → 186 / 0.6261 → 0.6262M | 1283 → 1300 / 216 → 144 / 0.5552 → 0.5550M | 1666 → 1550 / 253 → 184 / 0.8888 → 0.8885M |
    | Queen Mary | 30.7 → 28.1 s | 1283 → 1267 / 363 → 234 / 0.4582 → 0.4580M | 1217 → 1650 / 315 → 186 / 0.6875 → 0.6928M | 1400 → 1317 / 313 → 184 / 0.9153 → 0.9149M |
    | King's | 32.9 → 35.1 s | 1600 → 1667 / 253 → 171 / 0.6127 → 0.6124M | 1300 → 1217 / 224 → 142 / 0.5156 → 0.5153M | 1567 → 1617 / 251 → 169 / 0.7318 → 0.7315M |

    | Mobile | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 7.6 → 7.4 s | 167 → 150 / 177 → 121 / 0.4107 → 0.4107M | 167 → 167 / 164 → 108 / 0.4713 → 0.4712M | 183 → 167 / 213 → 163 / 0.5238 → 0.5238M |
    | Imperial | 12.0 → 12.6 s | 200 → 150 / 306 → 148 / 0.3936 → 0.3935M | 167 → 167 / 288 → 130 / 0.5028 → 0.5027M | 167 → 150 / 336 → 178 / 0.4760 → 0.4759M |
    | LSE | 11.1 → 10.8 s | 150 → 150 / 185 → 112 / 0.3258 → 0.3256M | 150 → 133 / 170 → 97 / 0.3517 → 0.3516M | 183 → 167 / 214 → 145 / 0.6815 → 0.6814M |
    | Queen Mary | 11.7 → 11.0 s | 133 → 117 / 262 → 133 / 0.2882 → 0.2880M | 150 → 117 / 246 → 117 / 0.3695 → 0.3693M | 133 → 133 / 268 → 139 / 0.4347 → 0.4345M |
    | King's | 10.3 → 10.0 s | 150 → 133 / 189 → 107 / 0.3287 → 0.3286M | 167 → 133 / 177 → 95 / 0.3276 → 0.3275M | 183 → 183 / 213 → 131 / 0.5242 → 0.5241M |

  - Repeats and spread:
    - Queen Mary desktop 0.47, the noisy frame (one tile's canopies flip between levels with the camera's breathing; the shadow map's redraws): before 0.6875 / 0.6903 / 0.6821 / 0.6985M, after 0.6928 / 0.6914 / 0.6983 / 0.6915 / 0.6819M, with the same materials on top; ms before 1217 / 1767 / 1933 / 1733, after 1650 / 1983 / 1800 / 1800 / 1667. Level.
    - Imperial desktop again, before → after: engine up 37.9 → 41.5 s; 0.36 2117 → 1783 ms, 0.47 2067 → 2050, 0.56 1266 → 1367 (GPU timer 1314 → 1309 ms); draws and triangles as in the table. Level within the spread (engine up read 39.8 → 35.2 s the first time).
    - So: draw calls lower at every university, device and frame (by 50 to 159); triangles level or lower (−0.3% to +0.02%, Queen Mary 0.47 level on repeats); programs level at start-up (42–47) and at the end (55–68); engine up level within noise (desktop 28.1–35.5 s, mobile 7.4–12.6 s); ms per frame level within noise.
  - Size: city JSON gzipped +1.2 to +2.1 KB (`cn`; UCL also `lk`): 0.78 to 1.05 MB. City vertices +0.01% to +0.03% (the strips, less the boxes kept off them).
  - Checks:
    - no console errors at any of the five universities, on desktop or mobile (only the usual parallel-compile warning);
    - the engine starts everywhere;
    - the hand-built UCL fallback still works with `ucl.json` missing (only its expected 404; the hand-built city renders, and the skip button clears the intro).
  - The extract fetch ran on the branch (the skyline's canal lines); its site extracts were then put back to main's and rebaked locally (`[skip ci]`), so only `cn` and `lk` differ from main's bake. Merging changes `bake_city.py`, `pbf_filter.py` and the fetch on main, which re-runs the fetch there with today's map.
  - The monthly LiDAR fetch on main failed on 2026-12-04: the survey's catalogue search (`environment.data.gov.uk/backend/catalog/api/tiles/collections/survey/search`) now answers 404 for every site, so `lidar_heights.py` found no source. The heights baked from the last good fetch (`raw/*.lidar.json.gz`) are untouched and still used; the script needs the survey's new download address before next month's run.
  - Sheets: `renders/2026-12-05.jpg` (each university's 0.47 frame after, with its draw calls; Queen Mary's Hertford Union and UCL's Regent's Canal beyond the map; Queen Mary's ashlar at 0.7 after the merge), `-pairs.jpg` (the two canals and UCL's canal at 90 m, UCL at 0.62 and Queen Mary at 0.36, before and after).
  - Next:
    - realism: "Trees" is now the top item ("The Thames, part 10" is below the items that show from the intro's frames);
    - lag: "The campus's facade boxes, and what the merge still leaves".

- 2026-12-03 (night, branch `city-refine-2026-12-03`): the foreshore beyond the maps, the canals' lock gates with their balance beams, bollards and mooring rings; the interiors' boxes and cylinders merged at last (UCL 0.56: 574 → 258 draw calls).
  - Realism: the Thames, part 8 (its first two items; the canals beyond the map move to part 9).
    - The foreshore beyond the maps: the skyline extract now keeps the beaches and tidal flats (`natural=beach|shingle|sand|mud|shoal|wetland` in the fetch's tags-filter, areas only in `pbf_filter.py`), and `river_foreshore` reads them after the site's own (a beach in both is taken once, from the site's). Beyond 1.2 km each outline is simplified to about half a pixel (2 m at 4 km), which also thins the far ones LSE and King's already had. `fs`: UCL 0 → 18, Imperial 0 → 28, LSE 14 → 29, King's 14 → 31, Queen Mary 9 → 45 (sand, shingle and the Isle of Dogs' and Greenwich's mud).
    - The lock gates: `bake_city.py` writes `lk`, each mapped `waterway=lock_gate` in the map (nodes on the canal's line, or ways drawn across it) with the canal's direction there (Queen Mary 16; UCL's St Pancras and Camden locks lie beyond the map). `bridges.js` walks across the canal from each to its walls and hangs a pair of black mitre gates between them (from under the water to 0.55 m over the towpath), each with its balance beam out over the towpath, white at the end, over a quarter circle of blue-grey setts where it swings (on land only: on a double lock's island the setts stop at the next chamber); within 260 m (120 m on mobile) the walkway's white handrail and the paddle gear's posts. Drawn within 1 km (600 m on mobile).
    - The towpaths and quays: black cast-iron bollards on the edge every 25–30 m and iron mooring rings on the wall's face between them, within 320 m (rings 180 m; bollards 160 m on mobile, no rings), each out to about a pixel. Their own random stream, so the boats keep their places.
    - All in the bridges' mesh: no new draw call.
  - Results by university (`renders/2026-12-03.jpg`, `-pairs.jpg`):
    - Imperial: the clearest change. Battersea reach, 1.8–2.5 km off, has its long pale strip of foreshore below the wall where there was only water.
    - Queen Mary: the Regent's Canal's locks have gates and white-tipped balance beams (the one 250 m from the campus reads at once close up); more mud and sand on the Isle of Dogs' and Rotherhithe's reaches. From the intro's own frames the locks are a few pixels.
    - LSE and King's: more foreshore up and down river beyond Bankside; small from the intro's frames.
    - UCL: the foreshore 2–3 km south; small. Every university's own frames look as before, drawn with fewer draw calls (below); the interiors (UCL's reading room, Imperial's hall, King's) look the same close up.
  - Lag: "The interior's remaining draw calls" (backlog).
    - `mergeInterior` skipped every box and cylinder: they carry one face group per side, and it only took geometries with one group. Groups only matter to an array of materials, which it already leaves alone, so they are now cleared and merged; the merge is keyed by layer too, so the near-only furniture stays near-only. It runs again once the upgrade has given UCL's picked-out parts their materials (`rl-wood`, `rl-table`, `rl-marble`). UCL 0.56: `goldi` 152 → 1 draw, `rl-wood` 125 → 1.
    - Interiors close up (desktop, before → after): UCL 0.62 633 → 268, 0.7 588 → 236, 0.8 238 → 94 draw calls; Imperial 0.7 350 → 270, 0.8 264 → 223; King's 0.62 301 → 252, 0.7 256 → 207. Triangles the same.
    - Paying for the realism: the river walls' inland face of the parapet (0.95 m) is not drawn beyond 1.5 km (900 m on mobile), where it is under a pixel; the narrowboats' thinnest roof parts (the chimney's band, the pole, the tiller) only within 160 m (90 m on mobile). The bridges' mesh, before → after (desktop / mobile): UCL level, Imperial 13.9k → 14.2k / 9.2k → 9.3k, LSE 19.9k → 20.0k / 13.8k → 13.7k, King's 23.2k → 23.3k / 15.7k → 15.6k, Queen Mary 25.6k → 25.0k / 11.6k → 11.9k triangles.
    - `render_intro.py`'s `TRIS=1` also lists the 8 materials with the most draw calls among the rest, which is how `goldi` and `rl-wood` showed.
  - Before → after: before from main's build (a copy of `site/`), after from the final build (`9bb1955`; Queen Mary's runs on it, the other four on `43271b6`, which differs only in the setts' test, never reached without lock gates), one at a time (4-decimal triangles). Ms are swiftshader ms between frames, so only the change counts.

    | Desktop | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 24.6 → 23.3 s | 1117 → 1133 / 237 → 237 / 0.6176 → 0.6177M | 817 → 883 / 202 → 202 / 0.7189 → 0.7189M | 1100 → 1183 / 574 → 258 / 0.7259 → 0.7259M |
    | Imperial | 31.0 → 30.4 s | 1217 → 1383 / 381 → 381 / 0.7450 → 0.7452M | 1167 → 1183 / 360 → 360 / 0.9349 → 0.9352M | 900 → 917 / 473 → 393 / 0.8513 → 0.8516M |
    | LSE | 26.9 → 24.8 s | 1250 → 1200 / 258 → 259 / 0.6257 → 0.6266M | 950 → 967 / 216 → 216 / 0.5551 → 0.5549M | 1183 → 1200 / 268 → 253 / 0.8888 → 0.8888M |
    | Queen Mary | 26.5 → 19.0 s | 900 → 900 / 363 → 363 / 0.4587 → 0.4580M | 866 → 833 / 315 → 316 / 0.6740 → 0.7071M | 883 → 900 / 355 → 313 / 0.9108 → 0.9097M |
    | King's | 24.3 → 24.4 s | 1083 → 1150 / 253 → 253 / 0.6127 → 0.6128M | 850 → 833 / 224 → 224 / 0.5156 → 0.5078M | 1067 → 1067 / 300 → 251 / 0.7317 → 0.7318M |

    | Mobile | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 6.9 → 6.0 s | 117 → 117 / 177 → 177 / 0.4107 → 0.4107M | 117 → 133 / 164 → 164 / 0.4713 → 0.4713M | 117 → 133 / 379 → 213 / 0.5238 → 0.5238M |
    | Imperial | 10.5 → 10.3 s | 100 → 100 / 306 → 306 / 0.3935 → 0.3936M | 117 → 117 / 288 → 288 / 0.5027 → 0.5028M | 100 → 117 / 416 → 336 / 0.4759 → 0.4760M |
    | LSE | 10.2 → 10.8 s | 133 → 100 / 185 → 185 / 0.3259 → 0.3257M | 100 → 100 / 170 → 170 / 0.3518 → 0.3517M | 117 → 133 / 229 → 214 / 0.6817 → 0.6815M |
    | Queen Mary | 9.7 → 9.9 s | 83 → 100 / 263 → 263 / 0.2881 → 0.2883M | 83 → 83 / 247 → 247 / 0.3454 → 0.3456M | 100 → 100 / 311 → 269 / 0.4278 → 0.4280M |
    | King's | 9.6 → 9.2 s | 100 → 100 / 189 → 189 / 0.3288 → 0.3287M | 100 → 100 / 177 → 177 / 0.3214 → 0.3260M | 133 → 117 / 262 → 213 / 0.5243 → 0.5242M |

  - Repeats and spread:
    - Queen Mary desktop 0.47, where the table reads up: the camera's slow breathing (±3 m) flips one tile's canopies between their 80- and 40-triangle levels from run to run (+0.04M when it does), and the frame's total also moves with the shadow map's redraws. Seven after runs read 0.6710–0.7071M (median 0.6827M) and six before runs 0.6740–0.6903M (median 0.6821M); the bridges' mesh is 0.6k lower in every run. Level.
    - King's mobile 0.47: 0.3214 / 0.3199 / 0.3199M before, 0.3260 / 0.3197 / 0.3197M after, the same frame's materials identical. Level.
    - Imperial desktop 0.36's ms read 1300, 1117 and 1383 in three after runs (same draws and triangles); level within that spread.
    - So: draw calls lower at 0.56 at every university and device (by 15 to 316), and lower close up in the interiors; triangles level within ±0.1% (±0.0009M) at every frame but the noisy Queen Mary 0.47 (level on repeats); programs level at start-up (42–47; UCL mobile's 65 before had its furniture already loaded) and at the end (56–68); engine up level or lower (desktop 19.0–30.4 s, mobile 6.0–10.8 s); ms per frame level within noise.
  - Size: city JSON gzipped +1.4 to +5.8 KB (`fs`, `lk`): 0.75 to 1.02 MB. City vertices level (−0.1% to +0.06%).
  - Checks:
    - no console errors at any of the five universities, on desktop or mobile (only the usual parallel-compile warning);
    - the engine starts everywhere;
    - the hand-built UCL fallback still works with `ucl.json` missing (only its expected 404; the hand-built city renders, and the skip button clears the intro).
  - The extract fetch ran on the branch (the skyline's new tags); its site extracts were then put back to main's and rebaked locally (`[skip ci]`), so only `fs` and `lk` differ from main's bake. Merging changes `bake_city.py` and the fetch on main, which re-runs the fetch there with today's map.
  - Sheets: `renders/2026-12-03.jpg` (each university's 0.56 frame after, with its draw calls; Queen Mary's two locks; Imperial's Battersea foreshore), `-pairs.jpg` (Imperial's foreshore, Queen Mary's locks, UCL's reading room at 0.8, Imperial's hall at 0.7, UCL at 0.56, before and after).
  - Next:
    - "The Thames, part 9": the canals beyond the map, UCL's locks, which way each lock's gates point;
    - "The campus exteriors' small parts" is now the top lag item.

- 2026-12-01 (night, branch `city-refine-2026-12-01`): the foreshore below the river walls, Tower Millennium Pier's glazed roof, the narrowboats' roofs close up; the tree canopies cheaper at every distance.
  - Realism: the Thames, part 7 (three of its four items; the rest is split into part 8).
    - The foreshore: `bake_city.py` writes `fs`, the mapped beaches and tidal flats (`natural=beach|shingle|sand|mud`, `wetland=tidalflat`) from each site's own extract that lie on the river, within 4 km (`river_foreshore`; a park's sandpit is not on the river, so it is left out): LSE and King's 14 (Bankside, Queenhithe, the South Bank by Gabriel's Wharf), Queen Mary 9 (Rotherhithe, Limehouse and the Isle of Dogs: sand, shingle and mud), UCL and Imperial none in their maps. `bridges.js` draws each one from 1.6 m above the water at the wall's foot, pale and dry, down to 0.45 m under it at its outer edge, dark and wet, so the waterline falls where the slope meets the river (within 3.5 km; 2.2 km on mobile). Vertex colours in the bridges' mesh: no new draw call.
    - Tower Millennium Pier: flag 32 in `pr`. Its mapped outline is a T that takes in its access bridge (53 m wide, so it was dropped as too wide); a named pier over 40 m wide is now cut to the points within 15 m of its longest side, the pontoon. That also brings in the London Eye's Waterloo Pier (1 km from King's), Wapping, Hermitage Moorings, Cherry Garden and Garden Barge Square. Its roof: a shallow barrel of pale glass in four facets on white edge beams, lit underneath, drawn out to 4 km (the ribs and posts within 1.3 km). Queen Mary, LSE and King's see it 2.6 to 3.2 km off; UCL's is beyond its boats' 4 km.
    - Narrowboats close up (within 480 m, 260 m on mobile): the stove's chimney with a brass band near the bow, solar panels, pots of plants, a roof box or logs, the plank and pole, and the tiller at the stern. At Queen Mary the Regent's Canal runs 240 m from the campus.
  - Results by university (`renders/2026-12-01.jpg`, `-pairs.jpg`):
    - King's and LSE: the clearest change. Bankside's beach shows below the South Bank's wall where there was water, and Tower Millennium Pier's long glazed roof sits off the Tower, where there was no pier at all; the London Eye's pier is new beside the Eye.
    - Queen Mary: from the intro's own 0.36 frame the foreshore shows as a pale strip along the Thames' bank; the narrowboats on the Regent's Canal have their chimneys and roof clutter close up.
    - UCL and Imperial: no foreshore in their maps and the river far off; their frames look the same, drawn with fewer triangles (below).
    - The boats' random draws shift with the new piers, so individual moored boats differ before and after.
  - Lag: "Tree canopies in the aerial frames" (backlog).
    - `TRIS=1 render_intro.py` lists each frame's triangles and draw calls by material and LOD level. Before: UCL desktop 0.36, canopies 0.33M of 0.71M (most of it the far halved level); 0.47, 0.46M of 0.82M with 0.33M the near level; Imperial desktop 0.47, 0.51M of 1.09M from the near level alone.
    - The canopies now have five levels per 400 m tile: 80-triangle lobes near, 40-triangle from 400 m (10 to 15 pixels across there), 20-triangle from 650 m, half of them larger from 1100 m, and one blob a tree from 1800 m (about 4 pixels across). The 80-, 40- and 20-triangle lobes are index sets over one vertex buffer (`treeLevels`: the base icosahedron's 20 faces, each halved along one edge of a perfect matching for the middle level, so every split edge is split on both its faces: no cracks), so a farther level is the same lumpy shape, and the levels that draw every lobe share one instance buffer (one upload, not two).
    - In one session, switching the levels back to the old ones (Imperial mobile 0.36, four rounds of each) moves GPU ms by under 2% either way.
  - Before → after: before from main's build (a copy of `site/`), after from the final build, one at a time (4-decimal triangles). Ms are swiftshader ms between frames, so only the change counts.

    | Desktop | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 32.6 → 30.2 s | 1517 → 1400 / 237 → 237 / 0.7114 → 0.6177M | 1150 → 1133 / 202 → 202 / 0.8209 → 0.7191M | 1400 → 1383 / 574 → 574 / 0.7258 → 0.7259M |
    | Imperial | 45.3 → 33.1 s | 1667 → 1583 / 381 → 381 / 0.8332 → 0.7451M | 1517 → 1450 / 359 → 358 / 1.0939 → 0.9291M | 1183 → 1167 / 473 → 473 / 0.8951 → 0.8513M |
    | LSE | 37.4 → 33.3 s | 1633 → 1566 / 259 → 259 / 0.7647 → 0.6272M | 1267 → 1200 / 217 → 216 / 0.6299 → 0.5518M | 1517 → 1433 / 268 → 268 / 0.9359 → 0.8888M |
    | Queen Mary | 33.0 → 27.7 s | 1267 → 1233 / 363 → 363 / 0.6409 → 0.4593M | 1417 → 1417 / 315 → 315 / 0.8158 → 0.7129M | 1233 → 1200 / 357 → 355 / 1.0725 → 0.9138M |
    | King's | 34.0 → 32.2 s | 1533 → 1517 / 252 → 252 / 0.7412 → 0.6026M | 1150 → 1150 / 224 → 224 / 0.5594 → 0.5204M | 1467 → 1383 / 300 → 299 / 0.7944 → 0.7368M |

    | Mobile | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 7.3 → 7.7 s | 150 → 150 / 176 → 178 / 0.4643 → 0.4112M | 167 → 167 / 165 → 165 / 0.5078 → 0.4714M | 150 → 167 / 379 → 379 / 0.5232 → 0.5233M |
    | Imperial | 11.9 → 11.6 s | 133 → 150 / 306 → 306 / 0.4051 → 0.3935M | 167 → 167 / 288 → 288 / 0.5404 → 0.5027M | 133 → 150 / 416 → 416 / 0.4916 → 0.4759M |
    | LSE | 10.4 → 10.8 s | 133 → 133 / 185 → 185 / 0.3513 → 0.3283M | 133 → 133 / 170 → 170 / 0.3940 → 0.3484M | 167 → 150 / 229 → 229 / 0.7289 → 0.6806M |
    | Queen Mary | 11.1 → 10.8 s | 117 → 133 / 261 → 261 / 0.3379 → 0.2883M | 117 → 133 / 246 → 246 / 0.3888 → 0.3711M | 133 → 133 / 310 → 310 / 0.4677 → 0.4328M |
    | King's | 10.1 → 10.3 s | 133 → 133 / 189 → 189 / 0.3692 → 0.3271M | 133 → 133 / 177 → 177 / 0.3522 → 0.3246M | 167 → 167 / 262 → 262 / 0.5707 → 0.5224M |

  - Repeats where the table's mobile ms read up (each rAF step is about 17 ms):
    - Imperial mobile, four more pairs (before, after, before, after, then after, before, after, before): 0.36 at 133 / 133 / 150 / 150 ms before and 150 / 150 / 150 / 133 after; GPU (swiftshader) over all five pairs 143.5 ms before and 143.5 ms after. 0.47 at 167 / 150 / 167 / 150 → 167 / 150 / 150 / 150 ms; 0.56 at 167 / 133 / 150 / 183 → 150 / 133 / 133 / 133 ms. The frame sits at the 133/150 boundary: level.
    - Queen Mary mobile, two more pairs: 0.36 at 133 / 133 → 117 / 117 ms, 0.47 at 133 / 117 → 117 / 117 ms, 0.56 at 133 / 133 → 150 / 117 ms. Level.
    - UCL mobile, two more pairs: 0.36 at 150 / 150 → 150 / 150 ms with 178 draws in all four (the 176 in the before batch is the railings' draw range flipping), 0.47 at 167 / 167 → 183 / 167 ms, 0.56 at 167 / 167 → 150 / 167 ms. Level.
    - So: triangles lower at every frame at every university and device (by 3–28%) but UCL 0.56, where the camera is near the campus and only the near level draws (+0.0001M); draw calls level (−1 at a few desktop frames); programs level at start-up (42–47) and at the end (55–68); engine up lower on desktop at all five (by 2–12 s) and level within ±0.4 s on mobile; ms per frame lower or level within noise.
  - Size: city JSON gzipped +0.3 KB (UCL, Imperial: the new piers) to +3.1 KB (Queen Mary, LSE and King's: `fs`): 0.77 to 1.04 MB. City vertices −10% to −12% (desktop 2.55–2.74M → 2.25–2.43M, mobile 0.83–0.89M → 0.75–0.80M): the 20-triangle level no longer has vertices of its own.
  - Checks:
    - no console errors at any of the five universities, on desktop or mobile (only the usual parallel-compile warning);
    - the engine starts everywhere;
    - the hand-built UCL fallback still works with `ucl.json` missing (only its expected 404; the hand-built city renders, and the skip button clears the intro).
  - The bake commit is `[skip ci]`, so the extract fetch did not run on the branch; the site extracts are main's. Merging changes `bake_city.py` on main, which re-runs the fetch there, as the monthly refresh (due the 2nd) would.
  - Sheets: `renders/2026-12-01.jpg` (an after frame per university, with its triangles, and Tower Millennium Pier), `-pairs.jpg` (Bankside's foreshore, Tower Millennium Pier, a narrowboat on the Regent's Canal, Imperial at 0.47, before and after).
  - Next:
    - "The Thames, part 8": the foreshore beyond the maps (needs the beaches in the skyline extract), the towpaths' rings and the locks' beams, the canals beyond the map;
    - "The interior's remaining draw calls" is now the top lag item.

- 2026-11-28 (night, branch `city-refine-2026-11-28`): the piers' detail, Westminster Bridge's triple lanterns and the Embankment's dolphin lamps; the interior's furniture no longer drawn from outside its building; GPU times in `render_intro.py`.
  - Realism: the Thames, part 6 (the piers' detail and the two lamp items; the rest is split into part 7). All in `bridges.js`, in the bridges' mesh and its lamps' mesh: no new draw call.
    - The passenger piers: a navy name board with a pale band on two posts at the head of each brow on the Embankment, and a canopy on slim posts from the waiting room out over the boarding side (within 1.3 km of the campus; 700 m on mobile).
    - The brows' sides are lattice girders (top and bottom chords and diagonals) in place of a solid panel, and the floating pontoons' open-water sides have timber fenders down to the water and black bollards along the deck's edge (within 450 m; 250 m on mobile, where they are a pixel or more).
    - Westminster Bridge (its green paint) has the triple-lantern standards: a pedestal, the column, two lanterns on scrolled arms beside the top one (the arms and pedestals within 1.6 km).
    - The Embankment's lamps are dolphin lamps near the campus: the broad base round the column within 450 m, the collar and crown within 250 m (300 m and 150 m on mobile).
    - Tower Millennium Pier's glazed roof needs a name flag from the bake (part 7).
  - Results by university (`renders/2026-11-28.jpg`, `-pairs.jpg`):
    - King's: the clearest change, close up. Westminster Bridge's triple lanterns read at once along both parapets, Temple Pier's brow is an open girder, its pontoon has bollards, and the Embankment's lamps have their dolphin bases. From the intro's own frames (0.36 to 0.56) the piers are small and the frames barely change.
    - LSE: Westminster Bridge's triple lanterns (1.5 km off) and Temple Pier's detail; small from the intro's frames.
    - UCL, Imperial, Queen Mary: no pier or bridge detail near enough to see (the river is 1.8 km and more away). Their 0.56 frames look the same as before, drawn with far fewer triangles (below).
  - Lag: "Measure on a real GPU" (backlog), and the interior's furniture by distance (new item, ticked).
    - GPU: free GitHub-hosted runners have no GPU, so it cannot run in CI. `render_intro.py` now prints `gpu N ms` per frame from `EXT_disjoint_timer_query_webgl2` where the browser has it. Swiftshader exposes it too, but its times swing ±20% run to run (Imperial desktop 0.36 read 1382 → 1665 ms with fewer triangles), so the table keeps to ms between frames, draws and triangles; the GPU times are noted below.
    - The interior's furniture (the hand-built pieces, the scanned chairs, frames, busts and books, and the table lamps' shades) is on its own layer, which the camera sees only within 200 m of the interior; the shadow map is redrawn when it flips, and the scanned pieces' textures go up when they load (they used to on their first frame drawn, mid-flight). At 0.56 the camera is 235 m from UCL's reading room, 215 m from Imperial's hall and 211 m from Queen Mary's: their 0.56 frames lose 2.26M, 0.49M and 0.57M triangles (desktop), 1.72M, 0.48M and 0.39M (mobile), and 5 to 72 draw calls. LSE (198 m) and King's (125 m) are nearer at 0.56, so unchanged there. A first version used 120 m: the furniture then went missing through UCL's open doors at 0.62 (140 m), so 200 m. Frames 0.52 to 0.66 at every university, before and after, match.
    - Paying for the piers: the Embankment's lamp columns stop at 1.6 km (1 km on mobile; the lanterns go on) and the festoons beyond have half as many bulbs, a little larger; the bollards are crossed quads. A first version (detail out to 1.3 km, dolphins to 1.4 km) put King's 0.47 up 0.0035M (+0.6%); now it is level.
  - Before → after: before from main's build (a copy of `site/`), after from the final build; UCL, Imperial and Queen Mary interleaved with a second before batch, LSE and King's with a third (4-decimal triangles). Ms are swiftshader ms between frames, so only the change counts.

    | Desktop | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 26 → 28 s | 1450 → 1450 / 237 → 237 / 0.7111 → 0.7114M | 1150 → 1100 / 202 → 202 / 0.8207 → 0.8209M | 2383 → 1333 / 646 → 574 / 2.9831 → 0.7258M |
    | Imperial | 35 → 34 s | 1600 → 1617 / 381 → 381 / 0.8357 → 0.8332M | 1667 → 1566 / 358 → 358 / 1.0934 → 1.0899M | 1400 → 1167 / 479 → 473 / 1.3820 → 0.8951M |
    | LSE | 32 → 30 s | 1617 → 1683 / 259 → 260 / 0.7663 → 0.7657M | 1250 → 1217 / 216 → 216 / 0.6307 → 0.6299M | 1483 → 1467 / 268 → 268 / 0.9366 → 0.9359M |
    | Queen Mary | 33 → 30 s | 1383 → 1283 / 363 → 363 / 0.6409 → 0.6409M | 1083 → 1100 / 315 → 315 / 0.8158 → 0.8158M | 1400 → 1233 / 361 → 355 / 1.6339 → 1.0655M |
    | King's | 27 → 26 s | 1483 → 1617 / 252 → 252 / 0.7404 → 0.7411M | 1200 → 1233 / 224 → 224 / 0.5587 → 0.5577M | 1533 → 1450 / 299 → 299 / 0.7934 → 0.7942M |

    | Mobile | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 7.6 → 7.5 s | 167 → 150 / 178 → 178 / 0.4654 → 0.4657M | 167 → 167 / 165 → 165 / 0.5076 → 0.5078M | 450 → 167 / 451 → 379 / 2.2404 → 0.5232M |
    | Imperial | 11.4 → 11.9 s | 150 → 150 / 306 → 306 / 0.4049 → 0.4051M | 167 → 150 / 288 → 288 / 0.5402 → 0.5404M | 250 → 167 / 422 → 416 / 0.9757 → 0.4916M |
    | LSE | 10.3 → 10.8 s | 133 → 133 / 185 → 185 / 0.3520 → 0.3513M | 117 → 133 / 170 → 170 / 0.3947 → 0.3940M | 167 → 167 / 229 → 229 / 0.7296 → 0.7289M |
    | Queen Mary | 10.8 → 11.4 s | 133 → 133 / 261 → 261 / 0.3379 → 0.3379M | 133 → 117 / 246 → 246 / 0.3888 → 0.3888M | 217 → 133 / 315 → 310 / 0.8545 → 0.4677M |
    | King's | 10.8 → 10.3 s | 133 → 183 / 189 → 189 / 0.3693 → 0.3692M | 117 → 183 / 177 → 177 / 0.3523 → 0.3522M | 167 → 150 / 262 → 262 / 0.5708 → 0.5707M |

  - Repeats and spread:
    - King's mobile, six more runs alternating (before, after, after, before, before, after): 0.36 at 183 / 183 / 183 → 183 / 183 / 217 ms (GPU 149 / 146 → 151 / 151 / 148 ms), 0.47 at 133 / 133 → 117 / 117 / 133 ms, 0.56 at 167 / 183 → 150 / 150 / 150 ms. The table's 133 → 183 is the rAF quantum (about 17 ms) moving, not the build. Level.
    - King's desktop 0.36 read 1733, 1467 and 1483 ms before and 1500, 1617 and 1617 after across three batches: level within that spread. LSE desktop's draws at 0.36 read 258, 259, 259 before and 259, 260 after (the railings' draw range); level.
    - Engine up moved by ±5 s on desktop and ±1 s on mobile between the two before batches (Imperial desktop 43.5 and 35.3 s, Queen Mary mobile 12.7 and 10.8 s); the after runs sit inside that.
    - GPU (swiftshader, before → after) at 0.56: UCL 2414 → 1371 ms desktop and 410 → 183 ms mobile, Imperial 1428 → 1181 and 200 → 172, Queen Mary 1498 → 1242 and 191 → 129.
    - So: at 0.56, triangles down 35–77% at UCL, Imperial and Queen Mary (the furniture), with 5–72 fewer draw calls and ms down; elsewhere draws and triangles level (within ±0.1%) or lower; programs level at start-up (42–47) and at the end (55–68); ms per frame and engine up level within noise.
  - Size: no rebake, so the city JSON is unchanged (0.77 to 1.04 MB gzipped). City vertices −0.08% to +0.09% (desktop 2.55M to 2.74M, mobile 0.83M to 0.89M).
  - Checks:
    - no console errors at any of the five universities, on desktop or mobile (only the usual parallel-compile warning);
    - the engine starts everywhere;
    - the hand-built UCL fallback still works with `ucl.json` missing (only its expected 404; the hand-built city renders, and the skip button clears the intro).
  - Sheets: `renders/2026-11-28.jpg` (UCL, Imperial and Queen Mary at 0.56, now without the hidden furniture; Westminster Bridge from LSE and King's; King's Embankment by Temple Pier), `-pairs.jpg` (King's Westminster Bridge, Embankment and Temple Pier's brow, LSE's Westminster Bridge, UCL at 0.56, before and after).
  - Next:
    - "The Thames, part 7": Tower Millennium Pier's glazed roof (a name flag in the bake), the foreshore, the narrowboats' detail, the canals beyond the map;
    - "Tree canopies in the aerial frames" is now the top lag item.

- 2026-11-26 (night, branch `city-refine-2026-11-26`): the boats moored at the real piers, pontoons and moorings; the railings drawn only within sight of the camera.
  - Realism: the Thames, part 5 (its first item; the rest is split into part 6).
    - `bake_city.py` writes `pr`: the piers, pontoons, jetties and moorings (OSM `man_made=pier|jetty`, `mooring=*`) from the skyline extract within 4.6 km of each site, over the river or (moorings) along its bank (UCL 36, Imperial 103, LSE 50, Queen Mary 51, King's 50). Outlines give their rectangle over the water, the nearest bank point and the outline itself; lines stay lines. Flags: floating (the Thames is tidal, so every pier is a pontoon but for the jetties and those mapped `floating=no`), moorings (houseboats), passenger piers (named "… Pier", 70 m round or more), no mooring.
    - `bridges.js`: each pontoon is drawn from its mapped outline a metre above the water, with a brow (and its rails within the near ring) up to the top of the river wall; the passenger piers have a pale waiting room under a dark roof with lit windows and lamps at the pontoon's ends; jetties stand at the street's level on piles. Piers mapped as lines are pontoon walkways; moorings along a bank are rows of houseboats.
    - The boats: a river bus or cruiser alongside a passenger pier's outer edge (75% of piers, 55% on mobile), houseboats nose to tail (some two abreast) along the moorings' open-water edges (Chelsea Reach, Cadogan Pier, the pontoons by Temple), lighters or a cruiser at other pontoons and jetties. A boat needs open water at both ends and its outer side, so none sits against a wall or on a pontoon. The procedural boats spaced along the walls are gone; the boats under way stay. All in the bridges' mesh: no new draw call.
    - Boats beyond the near ring (2.6 km, 1.5 km on mobile) drop their painted band and wheelhouse (a few pixels long there): this pays for the piers.
  - Results by university (`renders/2026-11-26.jpg`, `-pairs.jpg`):
    - Imperial: the clearest change. Chelsea Reach's houseboat pontoons by Cheyne Walk, lined with houseboats, with brows up to the Embankment; the walls had a single moored boat before.
    - LSE and King's: Temple Pier off the Victoria Embankment, with its waiting room and a river bus alongside, the moorings beside it lined with boats, and the brows climbing to the parapet; the Savoy's long pontoon up river. Before, boats sat at random along the wall.
    - UCL: the same piers 2 km off; small from the intro's frames.
    - Queen Mary: the piers by Wapping and Tower, 2 to 4 km off; small.
    - The intro's own frames at 0.36 to 0.56 barely change anywhere (the river is small in them).
  - Lag: "Railings by distance" (backlog), plus the far boats.
    - The railings are sorted by distance from the campus, and a `THREE.LOD` holder sets the mesh's draw range each render to the runs within sight (the shader cuts a railing to nothing past 0.3 m a pixel). From higher up the mesh is not drawn: two draw calls fewer on mobile at 0.36 everywhere, and at Queen Mary (two) and LSE (one) on desktop at 0.36. Where the camera is low enough to see them, fewer railing triangles are drawn: desktop 0.36 at Imperial 0.8549 → 0.8356M. Measured with the old behaviour forced back on the new build (UCL desktop 0.36): 0.7156M → 0.7110M from the railings alone.
  - Before → after, interleaved (before, then after, for each university and device; 4-decimal triangles). Ms are swiftshader ms between frames, so only the change counts.

    | Desktop | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 33 → 28 s | 1500 → 1733 / 237 → 237 / 0.7147 → 0.7110M | 1483 → 1483 / 202 → 202 / 0.8282 → 0.8205M | 2416 → 2733 / 646 → 646 / 2.9907 → 2.9830M |
    | Imperial | 37 → 37 s | 1900 → 2000 / 381 → 381 / 0.8549 → 0.8356M | 1933 → 1933 / 358 → 358 / 1.0915 → 1.0953M | 1783 → 1817 / 479 → 479 / 1.3893 → 1.3820M |
    | LSE | 36 → 32 s | 1900 → 1833 / 259 → 258 / 0.7675 → 0.7607M | 1533 → 1533 / 217 → 217 / 0.6299 → 0.6317M | 2033 → 1850 / 268 → 268 / 0.9443 → 0.9370M |
    | Queen Mary | 31 → 33 s | 1517 → 1517 / 365 → 363 / 0.6440 → 0.6409M | 1700 → 1417 / 315 → 315 / 0.8147 → 0.8145M | 1883 → 1833 / 360 → 360 / 1.6329 → 1.6319M |
    | King's | 32 → 31 s | 1817 → 1767 / 252 → 252 / 0.7425 → 0.7420M | 1533 → 1467 / 224 → 224 / 0.5572 → 0.5566M | 1800 → 1833 / 299 → 299 / 0.7952 → 0.7900M |

    | Mobile | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 7.8 → 7.3 s | 167 → 183 / 180 → 178 / 0.4680 → 0.4654M | 167 → 167 / 165 → 165 / 0.5070 → 0.5076M | 400 → 450 / 451 → 451 / 2.2399 → 2.2404M |
    | Imperial | 11.8 → 12.1 s | 167 → 183 / 308 → 306 / 0.4087 → 0.4049M | 167 → 167 / 288 → 288 / 0.5393 → 0.5402M | 217 → 200 / 422 → 422 / 0.9745 → 0.9757M |
    | LSE | 10.5 → 10.3 s | 167 → 183 / 186 → 184 / 0.3483 → 0.3477M | 150 → 150 / 170 → 170 / 0.3959 → 0.3967M | 167 → 167 / 229 → 229 / 0.7249 → 0.7259M |
    | Queen Mary | 11.5 → 11.0 s | 167 → 167 / 263 → 261 / 0.3380 → 0.3381M | 117 → 133 / 248 → 246 / 0.3842 → 0.3843M | 200 → 183 / 316 → 316 / 0.8678 → 0.8683M |
    | King's | 10.5 → 10.1 s | 200 → 200 / 191 → 189 / 0.3691 → 0.3692M | 150 → 150 / 177 → 177 / 0.3437 → 0.3446M | 167 → 200 / 262 → 262 / 0.5699 → 0.5708M |

  - Repeats: UCL desktop, where 0.36 and 0.56 read up in this table (same draws, fewer triangles), twice more each: 0.36 at 1767 / 1550 → 1483 / 1483 ms, 0.56 at 2767 / 2816 → 2700 / 2867 ms. The batch before this one read 1516 → 1550 and 2417 → 2383 ms. Level within noise. Mobile ms are rAF-quantised at about 17 ms; they move by one or two steps either way.
  - So: draw calls level or lower everywhere (−2 on mobile at 0.36); triangles lower at desktop 0.36 and 0.56 everywhere and at mobile 0.36 at UCL, Imperial and LSE, level elsewhere within +0.0012M (+0.2%; Imperial desktop 0.47 +0.0038M, +0.35%: the Chelsea moorings in view); programs level at start-up and at the end (Imperial desktop's end count 57 → 58, within the run-to-run spread); ms per frame and engine up level within noise.
  - Size: city JSON gzipped +2.4 to +5.0 KB (`pr`): 0.77 to 1.04 MB. City vertices +0.1% to +0.3% (desktop 2.55M to 2.74M, mobile 0.83M to 0.89M).
  - Checks:
    - no console errors at any of the five universities, on desktop or mobile (only the usual parallel-compile warning);
    - the engine starts everywhere;
    - the hand-built UCL fallback still works with `ucl.json` missing (only its expected 404; the hand-built city renders, and the skip button clears the intro).
  - The bake commits kept main's site extracts (the fetch that the `bake_city.py` change set off on the branch was rolled back to main's and rebaked locally, `[skip ci]`). Merging changes `bake_city.py` on main, which re-runs the fetch there, as the monthly refresh would.
  - Sheets: `renders/2026-11-26.jpg` (the passenger pier close up at each university, and Imperial's Chelsea moorings), `-pairs.jpg` (Imperial's Chelsea Reach, LSE, King's, UCL and Queen Mary's piers, before and after).
  - Next:
    - "The Thames, part 6": the piers' signs, canopies and fenders, the foreshore, Westminster's lamps, the narrowboats' detail, the canals beyond the map;
    - "Measure on a real GPU" is now the top lag item.

- 2026-11-24 (night, branch `city-refine-2026-11-24`): the docks and basins beyond the map, lowered and walled, with boats; two wasted shader programs gone; the far river thinned.
  - Realism: the Thames, part 4 (its first item; the rest is split into part 5).
    - The skyline extract (`fetch-city-pbf.yml`, `pbf_filter.py`) now also keeps docks, harbours, marinas and named dock and canal basins (Limehouse Basin and City Road Basin are mapped as `water=canal`), and the piers, jetties and moorings (505 and 196), ready for part 5.
    - `bake_city.py` writes `od`: the docks and basins wholly outside each 3 km map, out to 7 km, simplified to 5 m (UCL 24, Imperial 6, LSE 21, Queen Mary 27, King's 21).
    - `city.js`: each is drawn in 1.5 m over its water (so neighbours that meet, like Millwall's inner and outer docks, keep a quay between them), kept clear of the river, set 1.7 m down like the map's own docks, cut out of the far ground, and painted into the river mask: the outer city's blocks no longer stand in them, and the cloud stage shows them as water. If the far ground cannot be cut round them they are left out.
    - `bridges.js`: their walls (one face, out to 2.2 km; 1.6 km on mobile) and cruisers, houseboats and lighters moored along the larger ones' quays (out to 3 km; 2 km on mobile). All in the bridges' mesh: no new draw call.
  - Results by university (`renders/2026-11-24.jpg`, `-pairs.jpg`):
    - Queen Mary: the clearest change. The West India and Millwall Docks wrap Canary Wharf's towers, Limehouse and Shadwell basins open between the outer blocks, and in the cloud stage the Isle of Dogs shows its docks as water instead of a solid grid of lit streets.
    - LSE and King's: St Katharine Docks, the Surrey docks and City Road Basin are water now, 2 to 7 km off; small from the intro's frames.
    - UCL: the same docks far to the east, and the basins by King's Cross beyond the map's edge; small.
    - Imperial: Chelsea Harbour and Paddington Basin; small.
    - The intro's own frames at 0.36 to 0.56 barely change anywhere (the docks are beyond the map); the outer city's random blocks reshuffle a little where they now skip the docks.
  - Lag: the remaining-programs item (backlog), plus measured cuts that pay for the docks.
    - The cloud shader, the heaviest, was compiled a second time for the screen before the picker (it is only drawn into `cloudRT`); now it is compiled for its target. The interior's reflection is no longer set on unlit materials (bulbs, flames, light shafts), which each compiled a second program mid-scroll. Programs at start-up 43–48 → 42–47 at every university and device (UCL mobile read 65 at start-up in two after runs: its furniture had already loaded; 72 → 67 at the end); at the end of a run 56–73 → 54–67.
    - The Thames' banks beyond 4 km are thinned to 7 m in the bake (`thin_far`), keeping a stretch whole wherever thinning would make any bank cross another (checked on the decimetre grid; no new crossings): river points UCL 2321 → 1941, Imperial 2414 → 1971, LSE 2100 → 1829, Queen Mary 1919 → 1539, King's 2101 → 1838, so fewer far-ground, water and wall triangles. The Thames' far walls stop at 5.5 km (they were drawn to 6.5 km, about a pixel tall there), and its boats at 4 km (2.7 km on mobile), about six pixels long beyond.
    - The outer docks skip the road-crossing and meeting checks, and the river mask is one blurred fill, so the build does less work.
  - Before → after, interleaved runs (before, then after, for each university and device, 01:2x to 02:0x; `exact.py` prints triangles to 4 decimals). Ms are swiftshader ms between frames, so only the change counts.

    | Desktop | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 28 → 24 s | 1166 → 1167 / 237 → 237 / 0.715 → 0.715M | 900 → 883 / 202 → 202 / 0.828 → 0.828M | 1850 → 1850 / 646 → 646 / 2.990 → 2.990M |
    | Imperial | 30 → 32 s | 1367 → 1317 / 381 → 381 / 0.857 → 0.855M | 1583 → 1533 / 359 → 359 / 1.098 → 1.096M | 1183 → 1167 / 479 → 479 / 1.391 → 1.389M |
    | LSE | 25 → 27 s | 1250 → 1267 / 259 → 259 / 0.770 → 0.769M | 1250 → 1267 / 216 → 216 / 0.629 → 0.629M | 1200 → 1167 / 268 → 268 / 0.955 → 0.955M |
    | Queen Mary | 25 → 24 s | 1083 → 1200 / 365 → 365 / 0.643 → 0.643M | 1117 → 1183 / 315 → 315 / 0.816 → 0.816M | 1383 → 1517 / 360 → 360 / 1.626 → 1.626M |
    | King's | 28 → 22 s | 1183 → 1417 / 253 → 253 / 0.755 → 0.755M | 1167 → 1100 / 224 → 224 / 0.556 → 0.554M | 1117 → 1483 / 300 → 300 / 0.792 → 0.792M |

    | Mobile | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 6.7 → 7.2 s | 117 → 117 / 180 → 180 / 0.468 → 0.467M | 150 → 117 / 165 → 165 / 0.509 → 0.508M | 367 → 383 / 451 → 451 / 2.242 → 2.241M |
    | Imperial | 10.8 → 10.6 s | 117 → 100 / 308 → 308 / 0.410 → 0.409M | 117 → 133 / 288 → 288 / 0.541 → 0.539M | 183 → 167 / 422 → 422 / 0.976 → 0.975M |
    | LSE | 9.9 → 10.7 s | 100 → 100 / 186 → 186 / 0.349 → 0.348M | 100 → 100 / 170 → 170 / 0.393 → 0.393M | 133 → 117 / 229 → 229 / 0.730 → 0.730M |
    | Queen Mary | 9.4 → 10.1 s | 100 → 100 / 264 → 264 / 0.338 → 0.337M | 100 → 83 / 248 → 248 / 0.393 → 0.393M | 150 → 167 / 315 → 315 / 0.863 → 0.852M |
    | King's | 9.2 → 9.4 s | 100 → 100 / 191 → 191 / 0.373 → 0.373M | 100 → 100 / 177 → 177 / 0.334 → 0.334M | 133 → 133 / 262 → 262 / 0.576 → 0.576M |

  - Repeats where the batch read up (the last two builds change only build-time work, not the frames):
    - King's desktop, five pairs in both orders: 0.36 at 1350 → 1403 ms on average, 0.47 at 1190 → 1216 ms, 0.56 at 1363 → 1470 ms, but the spread is 1117–1550 ms either way and the two in reverse order (after first) read 1367 / 1166 / 1550 and 1383 / 1433 / 1450 against 1417 / 1383 / 1483 and 1367 / 1150 / 1433. A per-material count of King's 0.56 frame: the same draws and 70 fewer triangles (bridges +19, water -69, outer blocks -70). Level within noise.
    - Queen Mary desktop, two pairs: 0.36 at 1183 / 1267 → 1267 / 1183 ms, 0.47 at 1333 / 1433 → 1350 / 1367 ms, 0.56 at 1417 / 1450 → 1483 / 1400 ms. Level.
    - Engine up, four runs each (before, after, after, before) on the final build: Queen Mary mobile 10.4 → 10.7 s, LSE mobile 9.8 → 9.9 s, UCL mobile 6.2 → 6.2 s, Imperial desktop 31.5 → 27.4 s, LSE desktop 25.3 → 28.9 s (other batches tonight read LSE desktop 40.7 → 35.2 s and 33.8 → 27.6 s). Queen Mary mobile is the one that leans up, by about 0.3 s (3%) across eleven runs, inside its 9.4–11.1 s spread; desktop engine up moves by ±5 s run to run.
    - So: draw calls level everywhere; triangles lower or level everywhere (by up to 0.011M, Queen Mary mobile 0.56); programs one fewer at start-up and 1–6 fewer at the end everywhere; ms per frame and engine up level within noise.
  - Size: city JSON gzipped 0.77 to 1.04 MB (-2.2 KB to +0.1 KB: `od` added, `rv` thinned). City vertices -0.2% to +0.04% (desktop 2.54M to 2.74M, mobile 0.83M to 0.89M).
  - Checks:
    - no console errors at any of the five universities, on desktop or mobile (only the usual parallel-compile warning);
    - the engine starts everywhere;
    - the hand-built UCL fallback still works with `ucl.json` missing (only its expected 404; the hand-built city renders, and skipping removes the intro).
  - The site extracts on the branch are main's (restored after each fetch and rebaked locally, bake commits `[skip ci]`); only the skyline extract is new. Merging changes `bake_city.py` and the fetch workflow on main, which re-runs the fetch there and brings the refreshed site extracts (and the usual park-tree reshuffle), as the monthly refresh would.
  - Sheets: `renders/2026-11-24.jpg` (Queen Mary's docks from the air and in the cloud stage, and one intro frame for UCL, Imperial, LSE and King's), `-pairs.jpg` (Queen Mary's Canary Wharf, cloud stage and Limehouse, LSE towards St Katharine Docks, Imperial's Chelsea Harbour, before and after).
  - Next:
    - "The Thames, part 5": boats moored at the real piers (the data is in the skyline extract now), the foreshore, Westminster's lamps, the canals' narrow runs beyond the map;
    - "Railings by distance" is now the top lag item.

- 2026-11-23 (day, branch `perf-smooth`, at Ammaar's request: "decrease the lag on mobile and on laptop, in the intro and on the homepage"): a lag pass on the homepage and the intro.
  - Homepage (phones skip the intro, so this is what they get):
    - framer-motion is gone from the homepage: reveal-on-scroll, magnetic buttons, the nav and the FAQ are CSS transitions with one shared IntersectionObserver (`ui.jsx`, `globals.css`). Homepage JS 712 → 586 KB; blocking time while loading on a phone (4× CPU throttle) about 400 → about 230 ms.
    - The scroll story (`story.js`) measures its sections' positions once (again on resize, content change, fonts loading, or each second) and its frame never reads layout. Main-thread time while scrolling the whole page on a laptop 1010–1070 → 745–785 ms; script 135–140 → 92–106 ms.
    - The story's pattern layers are half the size (as big as their movement needs), and the glass cards have no live backdrop blur (it was redrawn for every card on every scroll frame; the page behind them is already very soft).
    - The page under the intro is not painted while the intro covers it (`html.intro-live`), and the story's frame does nothing then; it is shown again as the intro starts to fade (`intro-out`).
  - Intro (laptops):
    - Adaptive quality judges every 30 frames, steps twice when most frames are very slow, and has a fourth, lower-resolution step. Under swiftshader (desktop, before → after, interleaved): UCL 0.47 at 1483 → 967 ms, 0.56 at 2783 → 2066 ms; Imperial 0.56 at 1750 → 1233 ms; Queen Mary 0.56 at 2033 → 1467 ms; King's 0.56 at 1850 → 1217 ms; LSE 0.56 at 2083 → 1950 ms. Draw calls and triangles unchanged; engine up level within noise.
    - No live backdrop blur on the picker cards, skip button and end card (each was re-blurred over the moving canvas every frame), and no CSS grain layer over the canvas (the engine's grade already adds grain; a full-screen blend layer was composited every frame).
  - Checks: no console errors (homepage on phone and laptop; intro at all five universities); the homepage looks the same at every scroll position on both; the FAQ opens and closes; every reveal fires; skipping the intro shows the page.

- 2026-11-21 (night, branch `city-refine-2026-11-21`): the canals and docks set below their towpaths between walls, with narrowboats; shader programs shared; the far ground no longer drawn under the map.
  - Realism: the Thames, part 3 (its first item; the rest is split into part 4).
    - `bake_city.py` flags the impounded water as `dk` (map area index, level): 1 for canals and locks (`water=canal|lock`), 2 for docks and basins (`waterway=dock`, `water=dock|harbour|marina`, and named `water=basin` such as Battlebridge Basin; unnamed basins are fountains and park ponds and stay flush). No refetch: the site extracts already carry them. The rest of the JSON is unchanged.
    - `city.js`: each one inside the map (clipped to it, clear of the river) is set down, canals 0.95 m and docks 1.7 m. It is cut from the map's ground alpha like the river at LSE and King's, its outline set 0.5 m out over the water so the ground always laps the wall. The far ground is cut round the map's square where the river stays clear of it (so it is never drawn under the map), else round the docks.
    - `bridges.js`: the walls, one face each, dark and wet at the water and clearing upward to stock brick (canals) or granite (docks), with a pale coping within 1 km (600 m on mobile); no wall where two pieces at the same level meet. Narrowboats (15–21 m, a black hull, a long painted cabin, some lit) moored along both banks within 1.3 km (800 m on mobile). Where a road or railway crosses, a deck at street level with its fascia and brick parapets. All in the bridges' mesh: no new draw call.
    - Queen Mary has 13 pieces in its map (the Regent's Canal past Mile End, the Hertford Union, the Lee Navigation's cuts and their locks), UCL 2 (the canal and basin by King's Cross, at the map's edge). Imperial, LSE and King's have none inside their maps; Limehouse, Shadwell and City Road basins are beyond the 3 km maps (part 4).
  - Results by university (`renders/2026-11-21.jpg`, `-pairs.jpg`):
    - Queen Mary: the clearest change. The Regent's Canal is a channel below its towpaths, brick walls catching the dawn along the bank, narrowboats moored nose to tail, and Mile End's road crossing on a deck. From the intro's own frames it shows as a darker, sharper channel past the campus.
    - UCL: the canal by King's Cross sits below its towpath; it is at the map's edge, so small in the intro.
    - Imperial, LSE and King's: unchanged to the eye (their lag changes below).
  - Lag: the shader-programs item (backlog), plus the far ground and some triangles.
    - `atmo()` now keys each program by its shader code rather than the material's name: unpatched materials share the haze program for their feature set, and the facades, foliage and triplanar surfaces share one program per patch family (`userData.prog`). Programs at start-up: UCL 118 → 44, Imperial 151 → 49, LSE 93 → 48, Queen Mary 91 → 46, King's 86 → 43; at the end of a run 203 → 73, 163 → 60, 102 → 56, 133 → 69, 125 → 63. That is where engine up falls, most on mobile.
    - The far ground (`farGeo`) has the map's square cut out where the river stays clear of the map (UCL, Imperial, Queen Mary), so it is not shaded under the map at all. A first version triangulated the map's ground round the docks; under MSAA its many triangles cost Queen Mary desktop about 15% a frame, so the docks are cut from the ground's alpha instead. A second version drew the far ground first without depth and with no holes; that cost every mobile run 15–25%, and was dropped.
    - Boat decks and Tower Bridge's roofs are real triangles, not quads with a degenerate half; the Thames' copings stop at 3.5 km and its walls at 6.5 km (under a pixel beyond); far tree canopies thin out from 1.1 km instead of 1.25 km. These pay for the canals' walls and boats.
    - `render_intro.py`: `SHOTS=dir` for the frames, `PROGS=1` lists the programs, and it prints how the docks were cut.
  - Before → after, batch runs (before at the start of the night from a copy of main's site, after at the end; Imperial's after row is from the final build, the others from the batch just before a bake change that only dropped Imperial's park ponds and some unnamed basins outside Queen Mary's map). Ms are swiftshader ms between frames, so only the change counts.

    | Desktop | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 38 → 37 s | 2200 → 1933 / 237 → 237 / 0.73 → 0.71M | 2250 → 1933 / 202 → 202 / 0.84 → 0.83M | 3783 → 3550 / 646 → 646 / 3.00 → 2.99M |
    | Imperial | 54 → 40 s | 2417 → 2117 / 381 → 381 / 0.88 → 0.86M | 2617 → 2483 / 359 → 359 / 1.11 → 1.10M | 2533 → 2383 / 479 → 479 / 1.42 → 1.39M |
    | LSE | 38 → 39 s | 2117 → 2116 / 259 → 259 / 0.79 → 0.77M | 2083 → 2083 / 216 → 216 / 0.64 → 0.63M | 2500 → 2500 / 268 → 268 / 0.96 → 0.96M |
    | Queen Mary | 37 → 29 s | 1933 → 1666 / 365 → 365 / 0.64 → 0.64M | 2067 → 1850 / 315 → 315 / 0.83 → 0.82M | 2700 → 2400 / 361 → 361 / 1.64 → 1.63M |
    | King's | 38 → 33 s | 1983 → 1967 / 253 → 253 / 0.77 → 0.75M | 1900 → 1966 / 224 → 224 / 0.57 → 0.56M | 2317 → 2333 / 299 → 299 / 0.80 → 0.79M |

    | Mobile | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 12.6 → 7.8 s | 233 → 217 / 178 → 178 / 0.47 → 0.47M | 217 → 250 / 165 → 165 / 0.51 → 0.51M | 516 → 483 / 451 → 451 / 2.25 → 2.24M |
    | Imperial | 19.0 → 11.8 s | 200 → 217 / 308 → 308 / 0.42 → 0.41M | 217 → 250 / 288 → 288 / 0.55 → 0.54M | 283 → 267 / 422 → 422 / 0.98 → 0.98M |
    | LSE | 12.7 → 10.5 s | 200 → 217 / 188 → 186 / 0.36 → 0.35M | 200 → 183 / 170 → 170 / 0.40 → 0.39M | 233 → 267 / 229 → 229 / 0.73 → 0.73M |
    | Queen Mary | 13.6 → 10.9 s | 200 → 217 / 264 → 264 / 0.34 → 0.34M | 200 → 167 / 248 → 248 / 0.40 → 0.39M | 284 → 250 / 316 → 315 / 0.87 → 0.85M |
    | King's | 12.8 → 11.0 s | 217 → 217 / 191 → 191 / 0.38 → 0.37M | 200 → 300 / 177 → 177 / 0.35 → 0.34M | 233 → 350 / 262 → 262 / 0.58 → 0.58M |

  - Interleaved runs (before, after, before, after) where the batch showed ms up, all on the final far-ground and alpha-cut build:
    - King's mobile: 0.36 at 233 / 217 → 217 / 233 ms; 0.47 at 300 / 250 → 267 / 217 ms; 0.56 at 316 / 267 → 233 / 283 ms (the batch's 300 / 350 was a hiccup); engine up 14.2 / 12.5 → 11.0 / 11.4 s.
    - UCL mobile: 0.36 at 250 → 233 ms; 0.47 at 267 → 267 ms; 0.56 at 567 → 550 ms; engine up 12.4 → 8.0 s.
    - Imperial mobile: 0.36 at 233 → 233 ms; 0.47 at 267 → 250 ms; 0.56 at 317 → 283 ms; engine up 19.7 → 12.4 s.
    - LSE mobile: 0.36 at 233 → 217 ms; 0.47 at 250 → 217 ms; 0.56 at 217 → 217 ms.
    - Queen Mary desktop: 0.36 at 1817 → 1667 ms; 0.47 at 2700 → 1983 ms; 0.56 at 2700 → 2433 ms; engine up 38.9 → 32.4 s.
    - Imperial desktop: 0.36 at 2500 → 2250 ms; 0.47 at 2850 → 2600 ms; 0.56 at 2583 → 2450 ms; engine up 57.0 → 50.4 s.
    - UCL desktop: 0.36 at 2233 → 1983 ms; 0.47 at 2300 → 1950 ms; 0.56 at 3883 → 3683 ms.
    - So ms per frame is lower or level within noise everywhere (mobile frames are rAF-quantised at about 17 ms); engine up is lower everywhere but LSE desktop (level, 38 → 39 s, within the ±10 s noise). Draw calls level (UCL mobile at 0.36 reads 180 in some after runs, +2); triangles lower or level everywhere, by up to 0.03M.
  - Size: city JSON gzipped +17 to +108 bytes (`dk`). City vertices -0.3% (UCL, Imperial, LSE, King's) and +0.3% (Queen Mary, the canals) on desktop; -1% / +0.4% on mobile (desktop 2.54M to 2.74M, mobile 0.83M to 0.89M).
  - Checks:
    - no console errors at any of the five universities, on desktop or mobile;
    - the engine starts everywhere;
    - the hand-built UCL fallback still works with `ucl.json` missing (only its expected 404; the frames match main's fallback. The skip check reads before the fade ends under swiftshader, on main's build too).
  - The bake commits were pushed with `[skip ci]`, so the branch kept main's extracts. Merging this into main changes `bake_city.py` there, which re-runs the fetch and brings the refreshed extracts (and the usual park-tree reshuffle), as the monthly refresh would.
  - Sheets: `renders/2026-11-21.jpg` (one after frame per university: the canals at Queen Mary and UCL close up, Imperial, LSE and King's at 0.47), `-pairs.jpg` (Queen Mary's canal, Mile End and UCL's canal, before and after).
  - Next:
    - "The Thames, part 4": the docks beyond the map (Limehouse and Shadwell basins at Queen Mary, City Road Basin at LSE) in the outer ring, boats at the real piers (needs `man_made=pier` in the extract), the foreshore, Westminster's lamps;
    - "The remaining programs" is now the top lag item.

- 2026-11-20 (day, branch `intro-fast-load`, at Ammaar's request: "the loading takes ages"): the intro starts in the clouds at once and the city is built behind them.
  - Before, every university's world (city, campus, shaders, buffers) was built in one go before the first frame. The picker took 8.5–13.5 s to appear under swiftshader, behind a 7–10 s freeze. Picking anything but UCL threw that world away and froze the page again for 5–14 s before the intro started.
  - Now:
    - the engine starts with the sky and clouds only, without waiting for the map to download;
    - `buildCityGen` and the world builders (`buildLondonGen`, `buildSouthKenGen`, `buildCityWorldGen`) yield between slices. The engine runs them in slices of 10–14 ms (three times a frame's cost where frames are slow, capped at 160–260 ms), then compiles the shaders and uploads the buffers a few objects at a time, then shows the world (`state.worldReady`);
    - while the world is being built, slow frames draw the clouds at half rate;
    - scrolling waits halfway down the cloud deck (with a small "Building the city" line) only if the city is not ready yet. While it waits, the clouds are drawn a few times a second;
    - a university's map is fetched as soon as its card is hovered, focused or touched, and at once on a pick. The blind Imperial prefetch behind the picker is gone;
    - the photo-scanned interior is fetched only after a pick, once the world is built;
    - the hand-built fallback still works (and is streamed too). The cloud shader then has no river under the clouds.
  - Loading under swiftshader, before → after (`load.py`: page load to the first frame, which is when the picker appears; pick to the intro starting; pick to the city shown; the longest main-thread freeze after the pick):

    | | picker appears | pick → intro starts | pick → city shown | longest freeze after pick |
    |---|---|---|---|---|
    | UCL desktop | 13.5 → 2.5 s | 1.6 → 1.7 s | 1.6 → 26.0 s (it was built behind the picker before) | 0.6 → 1.5 s |
    | UCL mobile | 8.9 → 1.2 s | 0.6 → 0.8 s | 0.6 → 7.1 s | 0.1 → 1.5 s |
    | Imperial desktop | 12.6 → 2.4 s | 25.0 → 2.6 s | 25.7 → 30.7 s | 14.5 → 2.1 s |
    | Imperial mobile | 8.8 → 1.1 s | 13.4 → 1.6 s | 13.5 → 12.1 s | 11.5 → 1.9 s |
    | LSE desktop | 13.0 → 2.4 s | 12.7 → 3.2 s | 13.7 → 18.3 s | 7.6 → 1.1 s |
    | LSE mobile | 8.5 → 1.1 s | 7.7 → 1.5 s | 7.8 → 7.8 s | 5.8 → 0.8 s |
    | Queen Mary desktop | 12.1 → 2.6 s | 16.4 → 3.0 s | 17.4 → 22.5 s | 9.1 → 1.7 s |
    | Queen Mary mobile | 8.5 → 1.2 s | 8.0 → 1.6 s | 8.2 → 7.8 s | 5.8 → 1.6 s |
    | King's desktop | 12.3 → 2.4 s | 10.7 → 3.2 s | 11.8 → 24.1 s | 7.3 → 1.5 s |
    | King's mobile | 8.6 → 1.1 s | 7.3 → 1.5 s | 7.5 → 6.9 s | 5.4 → 1.3 s |

  - On desktop under swiftshader the whole city takes longer to appear. There the clouds are software-rendered at 1280×800 and take the container's two cores from the build. On a real GPU the clouds cost the main thread little, so the build gets nearly all of it. The mobile runs (cheap clouds) are the better guide to that: the full city is level or a little sooner.
  - The intro frames once the city is shown are unchanged at every university and device: the same draw calls (±2) and triangles. No console errors anywhere; the UCL fallback works (only its expected 404).
  - For later runs: `render_intro.py` now prints `intro starts` (right after the pick) and waits for `state.worldReady` before `engine up`, so `engine up` is when the city is shown. Under swiftshader it is longer than before on desktop (UCL about 29 s), for the reason above. Compare like with like from here on.

- 2026-11-19 (night, branch `city-refine-2026-11-19`): the Thames 4.5 m below the streets between granite walls, with the Embankment's lamps and festoons and boats on the river; interiors merged per material; far trees and trunks lighter.
  - Realism: the Thames, part 2.
    - `city.js`: the far ground (the 60 km plane in `london.js`, `southken.js` and `cityworld.js`) is now `farGeo`, the plane with the mapped river cut out of it (islands put back). The triangulation is checked by area; if it fails, everything stays as before, flush. Where the river enters the 3 km map (LSE and King's), the map's ground has it cut out of its texture's alpha (an alpha test, only on those two sites). The water is the river's own outline at -4.5 m.
    - The map's own water areas that are the river are dropped triangle by triangle (docks, ponds and canals stay at street level). Moored ships mapped as buildings (the Tattershall Castle, HMS President) reach down to the water.
    - `bridges.js`: with the water lowered, the decks' crowns sit 1 to 4 m above the street, so they run nearly level onto the banks; piers, cutwaters and arches go down to the water.
    - The river walls along every bank: granite with a coping and a parapet, and a darker, wet band below the tide line (2.3 m above the water). Beyond 2.6 km of the campus (1.5 km on mobile) a wall is one face and its coping. Under a bridge only the face, up to the street.
    - Along the Thames within 2.6 km: dark iron lamp standards on the parapet every 26 m, lit, with festoons of bulbs strung between them (one small triangle each, every 2 m; 3.6 m on mobile).
    - Boats: houseboats, lighters (one to three abreast) and pleasure cruisers with lit cabins moored along the Thames' walls, and river buses and cruisers under way along the centreline, within 4.5 km (3 km on mobile).
    - Albert and Chelsea Bridges have strings of bulbs along their chains.
    - Walls, lamps' posts and boats are in the bridges' mesh, and the bulbs and lit windows in their lamps' mesh (now with vertex colours), so the river costs no new draw call.
  - Results by university (`renders/2026-11-19.jpg`, `-pairs.jpg`):
    - UCL: from the river, Hungerford and the Jubilee bridges run level onto walled banks; the Embankment's lamps line the far bank. The intro's own frames (river at 1.8 km) barely change.
    - Imperial: Albert and Chelsea Bridges with their chains lit, the Chelsea Embankment walled with its lamps and festoons. From the intro's frames, small.
    - LSE: Waterloo Bridge's arches now spring from the water, between granite walls; the river reads as a channel below the Embankment in the 0.36 and 0.47 frames.
    - Queen Mary: the walls and boats are on the Thames at Wapping and the City, 2 to 4 km off; the intro's frames barely change. The docks are not lowered yet (part 3).
    - King's: the clearest change. The Victoria Embankment's wall catches the dawn light along the river front, with the festoons on its parapet and houseboats moored below.
  - Lag: the furniture merge (backlog), plus far trees.
    - `mergeInterior` (`materials.js`, called from `engine.js`) merges each interior's static parts into one mesh per material. The scanned furniture was already instanced, so the saving is 5 to 13% of the draw calls in the interior frames, not the hundreds hoped for: what is left there is the city and the instanced furniture.
    - Tree canopies beyond 1.25 km of their tile draw every other lobe, a fifth larger (a third `THREE.LOD` level), and trunks are not drawn beyond 900 m. This more than pays for the walls, bulbs and boats.
    - A first version put one water plane under the whole city, and cut every site's map: ms looked up. The water is now the river's outline only, and the map is cut only at LSE and King's.
  - Before → after, batch runs (before at 23:44, after at 00:39; ms are swiftshader ms between frames, so only the change counts):

    | Desktop | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 29 → 22 s | 2216 → 2050 / 267 → 237 / 0.91 → 0.73M | 2067 → 2067 / 217 → 202 / 0.92 → 0.84M | 3400 → 3666 / 710 → 646 / 3.02 → 3.00M |
    | Imperial | 40 → 40 s | 2183 → 2366 / 415 → 381 / 1.03 → 0.88M | 2417 → 2733 / 380 → 359 / 1.18 → 1.11M | 2250 → 2500 / 518 → 479 / 1.45 → 1.42M |
    | LSE | 34 → 30 s | 2266 → 2050 / 295 → 260 / 0.99 → 0.79M | 2100 → 2033 / 239 → 216 / 0.74 → 0.64M | 2783 → 2417 / 293 → 268 / 1.01 → 0.96M |
    | Queen Mary | 37 → 31 s | 1933 → 1783 / 418 → 365 / 0.99 → 0.64M | 2117 → 2033 / 347 → 315 / 1.02 → 0.83M | 2483 → 2600 / 384 → 360 / 1.67 → 1.63M |
    | King's | 30 → 32 s | 2050 → 1950 / 285 → 253 / 0.90 → 0.77M | 1950 → 1866 / 241 → 224 / 0.62 → 0.57M | 2517 → 2366 / 333 → 299 / 0.84 → 0.80M |

    | Mobile | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 14 → 15 s | 183 → 217 / 187 → 180 / 0.49 → 0.47M | 183 → 233 / 168 → 165 / 0.51 → 0.51M | 433 → 533 / 506 → 451 / 2.24 → 2.25M |
    | Imperial | 23 → 29 s | 200 → 233 / 321 → 308 / 0.44 → 0.42M | 200 → 250 / 294 → 288 / 0.55 → 0.55M | 250 → 283 / 451 → 422 / 0.98 → 0.98M |
    | LSE | 21 → 22 s | 233 → 217 / 200 → 186 / 0.40 → 0.36M | 200 → 200 / 178 → 170 / 0.41 → 0.40M | 200 → 200 / 244 → 229 / 0.72 → 0.73M |
    | Queen Mary | 21 → 22 s | 200 → 200 / 284 → 264 / 0.42 → 0.34M | 200 → 200 / 260 → 248 / 0.44 → 0.40M | 300 → 250 / 328 → 315 / 0.85 → 0.85M |
    | King's | 21 → 22 s | 233 → 217 / 204 → 191 / 0.41 → 0.38M | 183 → 183 / 183 → 177 / 0.35 → 0.35M | 217 → 217 / 284 → 262 / 0.58 → 0.58M |

  - Interleaved runs (before, after, before, after, 00:55 to 01:20) where the batch showed ms up; the machine had slowed (a rerun of the before build of Imperial mobile at 00:37 gave 217 / 250 / 267 ms, against 200 / 200 / 250 in the before batch):
    - UCL mobile: 0.36 at 250 / 250 → 250 / 250 ms; 0.47 at 250 / 233 → 233 / 250 ms; 0.56 at 500 / 517 → 500 / 500 ms.
    - Imperial mobile: 0.36 at 233 / 233 → 250 / 233 ms; 0.47 at 267 / 250 → 267 / 250 ms; 0.56 at 300 / 317 → 317 / 317 ms; engine up 27 / 28 → 28 / 28 s.
    - Imperial desktop: 0.36 at 2450 / 2417 → 2350 / 2367 ms; 0.47 at 2666 / 2616 → 2616 / 2650 ms; 0.56 at 2433 / 2467 → 2466 / 2516 ms; engine up 39 / 38 → 40 / 37 s.
    - UCL desktop: 0.36 at 2283 / 2233 → 2133 / 2250 ms; 0.47 at 2216 / 2117 → 2117 / 2300 ms; 0.56 at 3783 / 3700 → 3616 / 3866 ms.
    - So ms per frame is level within noise at UCL and Imperial, and lower at LSE, Queen Mary and King's desktop in the batch. Engine up is lower or level.
  - What holds in every run: draw calls lower at every frame, university and device (by 1–13%), and triangles lower or level: by up to 35% on desktop at 0.36 (Queen Mary 0.99 → 0.64M), from the far trees. UCL and LSE mobile at 0.56 are +0.01M, within a run's rounding.
  - Interior frames (0.73 / 0.82, batch, before at 00:04, after at 01:29): draws 558 → 507 / 213 → 203 (UCL desktop), 337 → 301 / 277 → 247 (Imperial), 253 → 231 / 115 → 109 (LSE), 234 → 213 / 94 → 91 (Queen Mary), 248 → 218 / 97 → 95 (King's); on mobile 1–9% fewer. Triangles level (±0.02M), ms level within the drift (UCL desktop 0.73 at 5816 → 5883 ms, King's 3600 → 3533 ms).
  - Size: city JSON unchanged (no rebake). City vertices +0.5% to +1.9% (desktop 2.53M to 2.75M, mobile 0.84M to 0.90M). Shader programs at the end of each run: unchanged at every university (the start-up count varies with when the furniture loads, as before).
  - Checks:
    - no console errors at any of the five universities, on desktop or mobile, in the intro, interior and close-up runs;
    - the engine starts everywhere;
    - the hand-built UCL fallback still works with `ucl.json` missing (only its expected 404 is logged; the hand-built city renders, and the skip button clears the intro on mobile. On desktop the skip check reads before the fade ends under swiftshader, on main's build too).
  - Sheets: `renders/2026-11-19.jpg` (one after frame per university, along the river, and King's and LSE at 0.47), `-pairs.jpg` (UCL, Imperial, LSE and King's before and after).
  - Next:
    - "The Thames, part 3": the docks and the Lea lowered and walled at Queen Mary, boats at the real piers, the foreshore;
    - the shader-programs item is now the top lag item.

- 2026-11-17 (night, branch `city-refine-2026-11-17`): the Thames as mapped, with its bridges; landmarks and water merged into fewer draw calls.
  - Realism: the Thames.
    - `bake_city.py` writes the river surfaces (OSM `water=river`: the Thames, and the Lea near Queen Mary) from the skyline extract, simplified to 2.5 m and clipped to 12.5 km round each site, as `rv` (about 2,100 to 2,400 points, 10 polygons).
    - It also writes the bridges that cross them as `bg`, from the mapped `man_made=bridge` outlines in the site's and the skyline's extracts (within 5 km): the outline's smallest rectangle gives the deck's line, length and width, and sampling the river along it gives the stretch over water. Named bridges get a style, span count, paint and deck height (`BRIDGE_STYLE`); the rest go by `bridge:structure`. The skyline extract's filter now keeps named bridge outlines, so Lambeth, Vauxhall and Tower Bridge came with this run's fetch.
    - `city.js` draws the river from its outline for all five intros, merged with the map's own water into one mesh. UCL and Imperial had a made-up curve (`riverX`); Queen Mary, LSE and King's had a ribbon through the centreline's x(z) samples, which cut the Westminster bend.
    - A 1024 px mask of the river over ±12 km replaces the river functions in the cloud shader (the ground under the clouds) and keeps the outer ring of blocks off the water. It is softened by a pixel and a half before the shader's threshold, so the far banks are curves, not texel steps. The hand-built fallback keeps `riverX` and `RIVER_GLSL`.
    - `bridges.js`: Waterloo in Portland stone with five shallow arches; Westminster (green), Vauxhall, Lambeth and Blackfriars (red), Southwark and Battersea as painted iron arches with open spandrels on granite piers with cutwaters; London Bridge, Hungerford, the Golden Jubilee footbridges, the Millennium Bridge and the railway bridges as girders on piers; Chelsea and Albert (pink) as suspension bridges with towers, chains and hangers; Tower Bridge with its two towers, pyramid roofs, corner turrets, high-level walkways and the side spans' chains. Decks ramp down to the banks, with footways, parapets and lit lamps. All bridges are one mesh with vertex colours plus one for the lamps. Beyond 2.2 km from the campus a bridge drops its footways, inner parapets, lamp posts and hangers.
    - The London Eye and Battersea Power Station now stand at their mapped places in the Imperial intro (the Eye was about 1 km off, on the made-up river).
  - Results by university (`renders/2026-11-17.jpg`, `-pairs.jpg`, `-intro.jpg`):
    - UCL: the river beyond Bloomsbury follows the Embankment's bend, with Waterloo Bridge, Hungerford and the Jubilee footbridges on it. It was a straight synthetic band.
    - Imperial: the Chelsea and Battersea reaches as mapped, with Albert, Battersea and Chelsea Bridges, and Vauxhall further off. The made-up river ran about 600 m north of the real one at Chelsea.
    - LSE: the river now bends south at Westminster past the London Eye (it was land beyond the map's edge there), with Westminster Bridge; Waterloo Bridge crosses in front of Somerset House.
    - Queen Mary: the Thames at Limehouse and Tower Bridge on the river to the south-west, and the Lea to the east, in the cloud stage and from the air.
    - King's: Waterloo Bridge beside the King's Building's river front, Hungerford and Westminster up river.
    - The intro's own frames at 0.36 to 0.56 barely change, as the bridges are small from there; the change shows along the river and in the cloud stage.
  - Lag (the backlog's furniture merge is not done; this run's measured reduction instead):
    - the map's water areas (31 to 77 meshes, one draw each) and the river are one mesh;
    - St Paul's (about 50 meshes), the BT Tower (15), the London Eye, the Albert Memorial (about 65), the Royal Albert Hall, the Natural History Museum and the V&A are merged into one mesh per material (`mergeStatic`, `mergeSince` in `southken.js`). Facade boxes are left alone, as their windows come from each box's own scale;
    - boxes standing on the ground or on a roof (outer blocks, trunks, chimneys, plant) lose their hidden bottom face (`groundBox`): 10 triangles each, not 12. That more than pays for the bridges' triangles.
  - Before → after, batch runs (all before at 23:45, all after at 01:10). Ms are swiftshader ms between frames, so only the change counts.

    | Desktop | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 27 → 18 s | 2033 → 2100 / 292 → 267 / 0.93 → 0.91M | 1917 → 1967 / 219 → 217 / 0.93 → 0.92M | 3716 → 3833 / 721 → 710 / 3.03 → 3.02M |
    | Imperial | 40 → 39 s | 2200 → 2233 / 504 → 415 / 1.04 → 1.02M | 2333 → 2383 / 466 → 380 / 1.20 → 1.19M | 2383 → 2350 / 535 → 518 / 1.46 → 1.44M |
    | LSE | 34 → 30 s | 2083 → 2067 / 321 → 296 / 0.99 → 0.99M | 1983 → 2050 / 243 → 239 / 0.75 → 0.74M | 2383 → 2383 / 293 → 293 / 1.01 → 1.01M |
    | Queen Mary | 34 → 30 s | 1767 → 1883 / 463 → 418 / 1.01 → 0.99M | 1917 → 2017 / 375 → 347 / 1.04 → 1.02M | 2400 → 2516 / 394 → 384 / 1.69 → 1.67M |
    | King's | 30 → 30 s | 1900 → 1950 / 292 → 284 / 0.88 → 0.88M | 1800 → 1867 / 243 → 240 / 0.62 → 0.62M | 2267 → 2300 / 333 → 333 / 0.85 → 0.85M |

    | Mobile | engine up | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|---|
    | UCL | 14 → 14 s | 217 → 217 / 204 → 189 / 0.50 → 0.49M | 200 → 233 / 167 → 168 / 0.51 → 0.51M | 866 → 1000 / 517 → 506 / 2.25 → 2.24M |
    | Imperial | 25 → 26 s | 250 → 233 / 407 → 321 / 0.44 → 0.44M | 217 → 233 / 366 → 294 / 0.55 → 0.55M | 433 → 483 / 463 → 451 / 0.99 → 0.98M |
    | LSE | 19 → 21 s | 200 → 200 / 202 → 201 / 0.40 → 0.40M | 183 → 183 / 178 → 178 / 0.42 → 0.41M | 250 → 267 / 242 → 244 / 0.73 → 0.72M |
    | Queen Mary | 19 → 20 s | 233 → 250 / 303 → 284 / 0.44 → 0.42M | 217 → 217 / 273 → 260 / 0.46 → 0.44M | 350 → 350 / 333 → 328 / 0.86 → 0.85M |
    | King's | 20 → 20 s | 217 → 217 / 204 → 204 / 0.41 → 0.41M | 183 → 183 / 182 → 183 / 0.35 → 0.35M | 283 → 283 / 284 → 285 / 0.58 → 0.57M |

  - Interleaved runs (before, after, before, after) where the batch showed ms up:
    - King's desktop: 0.36 at 1917 / 1917 → 1917 / 1966 ms; 0.47 at 1833 / 1867 → 1883 / 1817 ms; 0.56 at 2333 / 2316 → 2333 ms.
    - Queen Mary desktop: 0.36 at 1917 / 1950 → 1850 / 1950 ms; 0.47 at 2083 / 2066 → 2033 / 2100 ms; 0.56 at 2483 / 2483 → 2333 / 2483 ms.
    - UCL mobile: 0.56 at 983 / 983 → 933 / 933 ms (the batch's 866 → 1000 was drift).
    - Imperial mobile: 0.36 at 233 / 250 → 250 / 233 ms; 0.56 at 450 / 467 → 467 / 467 ms.
    - So ms per frame is level within noise everywhere; engine up is lower or level (UCL desktop 27 → 18 s, LSE 34 → 30 s, Queen Mary 34 → 30 s).
  - What holds in every run: draw calls lower or level at every frame, university and device (Imperial by 17–21%, from the Albert Memorial and Royal Albert Hall merges; UCL, Queen Mary and LSE desktop at 0.36 by 2–10%; elsewhere at LSE and King's level, within two draws), and triangles lower or level (by up to 0.02M).
  - A note for later runs: a push that changes `bake_city.py` re-runs the fetch, which refreshes the site extracts too. Their small changes reshuffle the park trees (their random placement follows the map's areas) and moved King's 0.36 by +0.02M triangles (one more near tree tile). This branch keeps the site extracts as on main and takes only the new skyline extract; the monthly refresh brings the rest. The second push's fetch failed to reach Geofabrik (connection refused); nothing depended on it. Merging this into main re-runs the fetch there, which brings the refreshed extracts (and that tree reshuffle) to main, as the monthly refresh would.
  - Size: city JSON gzipped is 0.87 MB (UCL), 0.77 MB (Imperial), 1.04 MB (LSE), 0.84 MB (Queen Mary) and 1.02 MB (King's): `rv` and `bg` add about 13 KB each. City vertices: desktop +0.3% to +1.2% (2.52M to 2.74M), mobile +1% to +3% (0.82M to 0.88M), counted as in the 2026-11-12 note. Shader programs: +2 (the bridges and their lamps).
  - Checks:
    - no console errors at any of the five universities, on desktop or mobile (an Albert Bridge NaN on mobile, from a chain sample just past the deck's end, was found and fixed in this run);
    - the engine starts everywhere;
    - the hand-built UCL fallback still works with `ucl.json` missing (only its expected 404 is logged; the skip button still works).
  - Sheets: `renders/2026-11-17.jpg` (one after frame per university along the river), `-pairs.jpg` (LSE, King's, Imperial, UCL and Queen Mary before and after), `-intro.jpg` (intro frames at 0.47, after).
  - Next:
    - see "The Thames, part 2": the water sits flush with the streets, so the decks ramp down to it. Lowering the river with granite river walls would let them run level onto the banks;
    - the furniture merge (lag backlog) is still the top lag item.

- 2026-11-14 (night, branch `city-refine-2026-11-14`): roofs, and a stripped facade program for far tiles.
  - Realism: roofs.
    - `bake_city.py` now writes the roof shape as `rs + 10 × covering`. OSM `roof:shape=mansard` and `gambrel` are shape 5 (they were hipped, or unmapped). `roof:material` gives covering 1 glass, 2 zinc, lead or other sheet metal, 3 copper. Tagged: UCL 185 mansard or gambrel, 266 glass, 6 metal and 4 copper roofs; Imperial 66 mansards and 2 glass; LSE 125 mansards, 381 glass, 12 metal and 103 copper; Queen Mary 103 mansards, 7 glass and 2 metal. The city JSON version is now 3.
    - Mansards: individually mapped terrace houses (brick or stucco) of 13 m and over get a slate mansard 62% of the time (the rest keep a low pitched roof). The slopes run front and back between the party walls, behind a 0.6 m parapet, with a felt top. OSM-mapped mansards on blocks slope all round. Each slope has dormers (two or three on a house, one every 3 m on a block), with white-framed windows, lead cheeks and a zinc top; about one in seven is lit. The party-wall chimney stacks stay.
    - Parapets with copings on flat roofs (out to 1.6 km on desktop, 0.7 km on mobile): the roof drops 0.95 m (0.55 m on modern blocks) behind the wall top, and a strip runs from a stone or metal coping down to the roof, in the wall's colour in shade. Courtyards get one too.
    - Modern blocks (post-war, glass or concrete, 15 to 70 m, a clean rectangle), 30% of them: the top storey is set back 1.8 m behind a terrace, glazed, in a zinc-grey frame under a standing-seam zinc roof, with decking on part of the terrace.
    - Rooflights: on about half of the flat roofs over 120 m² (one to six, plus a long glazed strip on some large roofs), and in 40% of the terrace houses' slate roofs. They reflect the sky, and some are lit from below.
    - Roof terraces: timber decking and planters on about a fifth of the flat roofs between 60 and 1,500 m² and 9 m or taller. Banks of condenser units sit beside the existing plant.
    - Coverings: zinc with standing seams on modern pitched roofs and on mapped metal roofs, verdigris on copper, glass on mapped glass roofs (for example the Great Court and the LSE glass roofs).
    - All of this is drawn by the roof shader from a per-vertex covering code, so it adds no shader program and no draw call.
  - Results by university, from the close-up cameras (`renders/2026-11-14-pairs.jpg`):
    - UCL: the Bloomsbury terraces carry mansards with rows of dormers, and the flat-roofed blocks have parapets and rooflights.
    - Imperial: the stucco blocks south of the campus read as parapeted, with a dormered mansard terrace among them; flat roofs show their copings.
    - LSE: the flat-roofed blocks get parapets, copings and plant. There are fewer mansards, because few houses there are individually mapped.
    - Queen Mary: the tall Mile End terraces trade their street-facing gables for dormered mansards. The two-storey terraces keep their pitched roofs.
    - From the intro's own frames, the change is subtle at 0.36 and visible at 0.47, where the roofs gain copings, rooflights and plant (`renders/2026-11-14-intro.jpg`).
  - Lag:
    - Walls: each 400 m tile is a `THREE.LOD`. Beyond 720 m from the tile's centre, its walls draw with a stripped facade program on the same vertices. That program keeps the window grid, the rooms' mean glow and the shopfronts' averages, so the switch does not show. It drops the interior mapping, the photo textures, the doors, the glazing bars, the ironwork and the bay windows. The skyline beyond the map always uses it.
    - Roofs: a second `THREE.LOD` per tile draws the parapets, dormers, rooflights, decking and bay-window tops only within 470 m of the tile's centre. They are detail triangles at the end of the index, so the far level is a draw range on the same buffers, with no copy.
    - Chimneys, plant and planters are not drawn beyond 850 m from their tile's centre, where they are a couple of pixels across.
    - `render_intro.py` counts a far LOD copy's shared vertices once, and has close-up cameras (`CAMS="x,y,z,lx,ly,lz;…"`).
  - Before → after, batch runs (all of before, then all of after). Swiftshader seconds a frame, so only the change counts.

    | Desktop | engine up | 0.36: s / draws / tris | 0.47: s / draws / tris | 0.56: s / draws / tris |
    |---|---|---|---|---|
    | UCL | 26 → 20 s | 2.42 → 2.07 / 324 → 292 / 0.97 → 0.93M | 2.12 → 1.93 / 234 → 219 / 0.92 → 0.93M | 4.77 → 3.68 / 736 → 721 / 3.05 → 3.03M |
    | Imperial | 41 → 33 s | 2.60 → 2.33 / 539 → 504 / 1.11 → 1.04M | 2.67 → 2.48 / 489 → 466 / 1.25 → 1.20M | 2.70 → 2.47 / 552 → 535 / 1.46 → 1.46M |
    | LSE | 34 → 28 s | 2.42 → 2.10 / 361 → 322 / 1.05 → 1.00M | 2.13 → 2.00 / 266 → 243 / 0.77 → 0.75M | 2.53 → 2.42 / 306 → 293 / 1.02 → 1.01M |
    | Queen Mary | 35 → 28 s | 2.25 → 1.92 / 524 → 463 / 1.13 → 1.01M | 2.38 → 2.07 / 410 → 375 / 1.11 → 1.04M | 2.78 → 2.55 / 410 → 394 / 1.71 → 1.69M |

    | Mobile | engine up | 0.36: s / draws / tris | 0.47: s / draws / tris | 0.56: s / draws / tris |
    |---|---|---|---|---|
    | UCL | 16 → 14 s | 0.23 → 0.22 / 215 → 205 / 0.51 → 0.50M | 0.23 → 0.22 / 171 → 167 / 0.51 → 0.51M | 0.97 → 0.83 / 522 → 517 / 2.24 → 2.25M |
    | Imperial | 26 → 24 s | 0.28 → 0.27 / 421 → 407 / 0.46 → 0.44M | 0.30 → 0.22 / 373 → 366 / 0.56 → 0.55M | 0.45 → 0.43 / 467 → 463 / 0.99 → 0.99M |
    | LSE | 20 → 19 s | 0.25 → 0.18 / 217 → 201 / 0.42 → 0.40M | 0.20 → 0.18 / 187 → 178 / 0.42 → 0.42M | 0.28 → 0.25 / 248 → 242 / 0.72 → 0.73M |
    | Queen Mary | 21 → 19 s | 0.28 → 0.23 / 329 → 303 / 0.48 → 0.44M | 0.23 → 0.23 / 289 → 273 / 0.48 → 0.46M | 0.40 → 0.33 / 336 → 333 / 0.86 → 0.86M |

  - Interleaved runs (before, after, before, after), because the batch above may carry drift:
    - UCL desktop: engine up 22 / 21 → 22 / 23 s; 0.36 at 2.25 / 2.33 → 2.20 / 2.25 s; 0.47 at 2.17 / 2.03 → 2.18 / 2.05 s; 0.56 at 4.47 / 4.12 → 4.17 s.
    - LSE desktop: engine up 30 / 30 → 31 / 32 s; 0.36 at 2.42 / 2.42 → 2.32 / 2.27 s; 0.47 at 2.32 / 2.20 → 2.13 / 2.37 s; 0.56 at 2.63 / 2.68 → 2.65 / 2.62 s.
    - So, under swiftshader: ms per frame is level within noise at UCL and LSE (LSE 0.36 a little lower), not the 10–15% of the batch. Engine up is level within noise.
    - What does hold in every run: fewer draw calls at every frame, university and device (by 1–12%), and triangles lower or level (UCL desktop 0.47 at +0.01M, LSE and UCL mobile 0.56 at +0.01M, all within a run's rounding).
    - A first version with all roof detail out to 720 m (the wall distance) had 3–5% more triangles at UCL and LSE. The shorter roof distance and the chimney cut-off won that back.
  - Size: city JSON gzipped is 0.86 MB (UCL), 0.76 MB (Imperial), 1.03 MB (LSE) and 0.84 MB (Queen Mary), unchanged. City vertices are up on desktop by 9% (UCL 2.49 → 2.72M), 7% (Imperial 2.44 → 2.60M), 9% (LSE 2.46 → 2.68M) and 4% (Queen Mary 2.41 → 2.51M), and on mobile by 3–6% (0.81–0.87M). Shader programs: +1 at each university (the far facade program; LSE's start-up count varies by about 9 between runs).
  - Checks:
    - no console errors at any of the four universities, on desktop or mobile;
    - the engine starts everywhere;
    - the hand-built UCL fallback still works with `ucl.json` missing (only its expected 404 is logged).
  - Sheets: `renders/2026-11-14.jpg` (one close-up after frame per university), `-pairs.jpg` (UCL, Imperial and Queen Mary before and after, close up), `-intro.jpg` (intro frames at 0.47, after).
  - Next:
    - The roofs read very dark at dawn from the intro's height. The felt and slate colours could be lifted a little, and the copings could catch the low sun more, so the new roofscape shows in the aerial frames as well as close up.
    - The LiDAR 90th percentile (see 2026-11-13) could choose which terraces have pitched roofs and which have mansards, in place of the 62% split.

- 2026-11-13 (night, branch `city-refine-2026-11-13`): LiDAR heights for the guessed buildings, and one wall mesh per tile.
  - Realism: heights from Environment Agency LiDAR.
    - `lidar_heights.py` runs in CI (`fetch-city-lidar.yml`). It fetches the 2022 LiDAR Composite last-return DSM and DTM, 1 m, as 5 km tiles from the survey download API, and takes the median of DSM minus DTM under each footprint. It skips the 1 m pixels on the footprint's edge, where the beam mixes roof and street. The ArcGIS image service found no LiDAR layers, so the tile route is the one in use.
    - `bake_city.py` uses the measured height only where OSM has no height or levels tag, and only when at least 6 pixels and a quarter of the footprint were seen and the height is 2.5 to 160 m. A footprint built after the survey reads as near-ground, so it keeps its guess.
    - Measured: UCL 5,584 buildings, Imperial 1,201, LSE 4,533, Queen Mary 4,239. That is 97% of the guessed buildings; 184, 122, 220 and 401 stay guessed.
    - Check against buildings that do have tags: LiDAR over OSM `height` has a median ratio of 1.02 (UCL), 0.98 (LSE) and 0.85 (Queen Mary), with a median error of 2–3 m. Over levels × 3.3 m the ratio is 1.03, 1.01 and 0.88, with a median error of 1.4–2.1 m.
    - Change from the guesses: 3,290 buildings at UCL move by more than 3 m (median 3.8 m, no overall bias). Imperial: 719 (median 4.1 m). LSE: 2,727 (median 3.9 m). Queen Mary: 3,197 (median 5.4 m), where the guesses were about 5 m too tall on average. The Mile End terraces now sit lower.
    - The intro credit now reads "Map data © OpenStreetMap contributors · Heights © Environment Agency LiDAR (OGL)". On mobile it wraps to two lines.
    - City JSON gzipped: 0.85 MB (UCL), 0.76 MB (Imperial), 1.02 MB (LSE), 0.83 MB (Queen Mary). The LiDAR caches in `raw/` are 0.1–0.17 MB each.
  - Results by university, from the intro frames: the change is moderate from the air.
    - UCL: blocks around the Main Quad change height. The 0.47 frame shows the clearest differences in the foreground and on the right.
    - Imperial: few buildings were guessed (1.2k), so the frames barely change.
    - LSE: the blocks between the campus and the river change height, and the skyline in the 0.47 frame is more uneven.
    - Queen Mary: the guessed terraces drop by about 5 m on average. From the intro's height this is a subtle change.
  - Lag: the four wall families are layers of one array texture (`DataArrayTexture`), so every tile draws its walls in one call instead of up to four. This also applies to the shadow pass.
    - Walls beyond 650 m use their layer's average colour, and skip the photo and normal-map samples.
    - `textureGrad` keeps the mip level right across that branch.
  - Before → after, batch runs (one after another, desktop then mobile per university). Ms are swiftshader seconds a frame, so only the change matters. The machine slowed down during the night, and the before batch ran first, so the UCL desktop row is skewed; see the interleaved runs below.

    | Desktop | engine up | 0.36: s / draws / tris | 0.47: s / draws / tris | 0.56: s / draws / tris |
    |---|---|---|---|---|
    | UCL | 41 → 62 s (drift; interleaved: 58 → 48 s) | 8.8 → 10.0 / 417 → 324 / 0.97 → 0.97M | 8.2 → 9.5 / 292 → 234 / 0.93 → 0.92M | 19.9 → 20.7 / 799 → 736 / 3.05 → 3.05M |
    | Imperial | 113 → 106 s | 10.8 → 10.0 / 637 → 539 / 1.11 → 1.11M | 11.7 → 10.5 / 563 → 488 / 1.23 → 1.24M | 12.2 → 11.1 / 609 → 552 / 1.47 → 1.46M |
    | LSE | 74 → 82 s (interleaved: 77 → 75 s) | 10.7 → 10.2 / 474 → 361 / 1.05 → 1.05M | 9.8 → 9.5 / 347 → 265 / 0.77 → 0.77M | 13.0 → 12.6 / 363 → 306 / 1.01 → 1.02M |
    | Queen Mary | 90 → 84 s | 10.2 → 8.9 / 652 → 524 / 1.12 → 1.13M | 9.8 → 9.3 / 497 → 410 / 1.12 → 1.11M | 12.9 → 12.1 / 458 → 410 / 1.72 → 1.71M |

    | Mobile | engine up | 0.36: s / draws / tris | 0.47: s / draws / tris | 0.56: s / draws / tris |
    |---|---|---|---|---|
    | UCL | 38 → 33 s | 1.4 → 1.5 / 256 → 215 / 0.50 → 0.51M | 1.6 → 1.6 / 200 → 171 / 0.50 → 0.51M | 3.1 → 3.2 / 549 → 522 / 2.24 → 2.24M |
    | Imperial | 77 → 73 s | 1.5 → 1.4 / 459 → 421 / 0.46 → 0.46M | 1.7 → 1.6 / 397 → 373 / 0.56 → 0.56M | 1.8 → 1.6 / 489 → 467 / 1.01 → 0.99M |
    | LSE | 56 → 53 s | 1.6 → 1.4 / 266 → 219 / 0.42 → 0.42M | 1.5 → 1.5 / 220 → 187 / 0.42 → 0.42M | 2.3 → 2.3 / 274 → 248 / 0.73 → 0.72M |
    | Queen Mary | 48 → 55 s (interleaved: 54 → 56 s) | 1.3 → 1.3 / 394 → 329 / 0.48 → 0.48M | 1.3 → 1.2 / 331 → 289 / 0.48 → 0.48M | 2.0 → 1.8 / 355 → 338 / 0.86 → 0.87M |

  - Interleaved runs, alternating before and after so drift cancels:
    - UCL desktop, 3 pairs: engine up 65 / 60 / 48 → 48 / 43 / 53 s; 0.36 at 10.3 / 9.9 / 9.7 → 9.6 / 9.7 / 9.4 s; 0.47 at 9.5 / 9.1 / 8.3 → 9.3 / 9.8 / 8.7 s; 0.56 at 19.4 → 19.2 s.
    - UCL mobile, 2 pairs: engine up 33 / 30 → 31 / 31 s; 0.36 at 1.43 / 1.43 → 1.40 / 1.53 s; 0.47 at 1.65 / 1.68 → 1.65 / 1.80 s; 0.56 at 3.02 / 3.05 → 3.02 / 3.12 s.
    - LSE desktop, 1 pair: engine up 77 → 75 s; 0.36 at 9.6 → 9.5 s; 0.47 at 8.9 → 9.6 s.
    - Queen Mary mobile, 1 pair: engine up 54 → 56 s; 0.36 at 1.18 → 1.15 s; 0.47 at 1.18 → 1.23 s.
    - Run to run, the same build varies by about ±7% in ms and ±10 s in engine up.
  - Overall: draw calls are down at every frame, university and device (by 5–25%), triangles are level, and engine up is lower or within noise. Ms per frame is lower at Imperial and Queen Mary in the batch, and level within noise at UCL and LSE in the interleaved runs.
    - The far-wall path did not show as a measurable ms win under swiftshader. Its cost is the texture samples, which are cheap there next to the interior-mapping code.
    - City vertices are level, from -0.3% to +0.4% with the new heights. Shader programs are unchanged (199 UCL, 149 Imperial, 91 LSE, 89 Queen Mary at start-up).
  - A harness note: the intro steps its quality down (AO off, then lower resolution, then fewer cloud steps) after enough slow frames. How many frames a run has rendered before a shot therefore changes the ground's look between runs.
    - The after batch's Queen Mary park came out darker. A single-shot rerun of the same build, with and without the far-wall path, matched the before batch's brightness (20.0 / 20.0 against 20.1 in the park).
    - So compare like-for-like sequences.
  - Checks:
    - no console errors at any of the four universities, on desktop or mobile;
    - the engine starts everywhere;
    - the hand-built UCL fallback still works with `ucl.json` missing (only its expected 404 is logged).
  - Sheets: `renders/2026-11-13.jpg` (one after frame per university at 0.47) and `-pairs.jpg` (UCL and LSE before and after at 0.47, guessed heights against LiDAR).
  - Next:
    - The LiDAR caches also store the 90th percentile. Where it sits 2 m or more above the median on a small footprint, the roof is pitched, which can feed the Roofs item (roof shape and ridge height).
    - The far-facade program (the next lag item) should skip the interior mapping beyond about 600 m, which is where swiftshader spends its time.

- 2026-11-13: lag pass, at Ammaar's request (branch `city-perf-2026-11-13`). From now on every night reduces lag as well as adding realism; see the lag backlog and steps 4, 6 and 8.
  - `render_intro.py` now prints the lag numbers: engine up time, shader programs, vertices, and for each frame the ms between frames, draw calls and triangles.
  - Three changes, none of which shows in the frames:
    - the four wall families share one shader program;
    - tree canopies use 20-triangle lobes beyond 650 m, through a `THREE.LOD` per tile;
    - each campus's furnished interior is hidden until the camera is within 300 m of it.
  - Before → after at the intro frames. Swiftshader ms are only useful as a relative measure; on a real GPU they are much lower.

    | Desktop | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|
    | UCL | 20.0 → 8.1 s / 911 → 417 / 4.5 → 1.0M | 18.0 → 7.1 s / 786 → 292 / 3.9 → 0.9M | 18.9 → 16.1 s / 799 → 799 / 3.4 → 3.1M |
    | Imperial | 14.1 → 8.9 s / 824 → 637 / 3.1 → 1.1M | 12.5 → 9.3 s / 751 → 564 / 2.5 → 1.2M | 10.9 → 9.6 s / 609 → 609 / 2.0 → 1.5M |
    | LSE | 14.4 → 10.0 s / 566 → 475 / 2.8 → 1.1M | 12.4 → 8.8 s / 438 → 347 / 1.9 → 0.8M | 13.3 → 11.7 s / 363 → 363 / 1.6 → 1.0M |
    | Queen Mary | 15.7 → 8.5 s / 755 → 652 / 3.6 → 1.1M | 14.3 → 8.0 s / 599 → 496 / 3.1 → 1.1M | 12.0 → 10.4 s / 458 → 458 / 2.3 → 1.7M |

    | Mobile | 0.36: ms / draws / tris | 0.47: ms / draws / tris | 0.56: ms / draws / tris |
    |---|---|---|---|
    | UCL | 2.4 → 1.3 s / 600 → 255 / 2.5 → 0.5M | 2.8 → 1.6 s / 544 → 200 / 2.3 → 0.5M | 3.0 → 3.0 s / 549 → 549 / 2.3 → 2.2M |
    | Imperial | 1.8 → 1.3 s / 646 → 459 / 1.3 → 0.5M | 1.7 → 1.4 s / 584 → 397 / 1.2 → 0.6M | 1.6 → 1.6 s / 489 → 489 / 1.1 → 1.0M |
    | LSE | 1.9 → 1.3 s / 357 → 266 / 1.1 → 0.4M | 1.8 → 1.3 s / 311 → 220 / 1.0 → 0.4M | 2.1 → 1.9 s / 274 → 274 / 0.8 → 0.7M |
    | Queen Mary | 1.6 → 1.1 s / 497 → 394 / 1.4 → 0.5M | 1.5 → 1.2 s / 434 → 331 / 1.3 → 0.5M | 1.6 → 1.6 s / 355 → 355 / 0.9 → 0.9M |

  - Engine up was within noise in the batch runs. Run alone and back to back, it was UCL 30 / 29 s → 28 / 29 s and Imperial 70 / 75 s → 68 / 67 s.
  - Checks:
    - no console errors at any of the four universities, on desktop or mobile;
    - the frames are unchanged;
    - the reading room (UCL) and the exam hall (Imperial) still render at 0.8;
    - the hand-built UCL fallback still works.
  - The 0.56 frames improve least, because the interior is already in range there. The next lag items (one wall mesh per tile, cheaper far facades, merged interior furniture) target exactly that.
  - Sheet: `renders/2026-11-13-lag.jpg`.

- 2026-11-12: facade periods are live (branch `city-refine-2026-11-12`).
  - `bake_city.py` gives every building a period, written as `e` in the city JSON: 0 as before, 1 Georgian and Regency, 2 Victorian, 3 inter-war Portland stone, 4 post-war concrete.
    - The period comes from the building's own `start_date`, `building:architecture` or `heritage` tags first. Only about 1% of buildings have these.
    - Next it comes from the street: `addr:street`, or else the nearest named road. Each site has a list of streets with a known period (Gower Street and Bedford Square, Queen's Gate, Lincoln's Inn Fields, Kingsway, Antill Road and so on). Streets not on the list take the most common period among their tagged buildings.
    - Otherwise the building's type decides: houses take the site's terrace period, tall flats are post-war.
    - Where OSM gives no wall material, the period now picks the walls, the same along a whole street. South Kensington is mostly stucco, Mile End mostly stock-brick Victorian, Harrington Gardens red brick.
    - Counts: UCL 7.4k Georgian, 1.8k Victorian, 0.5k stone, 0.8k post-war; Imperial 8.2k / 1.5k / 0.1k / 0.2k; LSE 6.6k / 1.7k / 0.7k / 0.8k; Queen Mary 0.2k / 7.4k / 0.1k / 0.7k.
  - The street fronts of the period terraces are written as `ef` (building, wall, kind).
  - `city.js` dresses the periods in the facade shader:
    - Georgian: rusticated stucco ground floors, a first-floor band and a cornice under the top storey, six-over-six sashes, tall first-floor windows with iron balconettes, front doors with fanlights;
    - Victorian: stone string courses, keyed window surrounds and two-over-two sashes, with quoins on whole buildings' corners;
    - Portland stone: banded rustication, ashlar courses, steel casements and a deep cornice;
    - post-war: ribbon windows, board-marked and rain-streaked spandrels, and a dark ground floor on columns.
  - New geometry:
    - black area railings with spear heads, with a gap at each door, over a dark basement area painted into the map. They blend into their average cover with distance, with no dither;
    - canted bay windows with lead roofs on Victorian houses, within 1.1 km on desktop and 0.5 km on mobile.
  - The first pass put quoins on every terrace house, so they read as white stripes. They now only go on the corners of whole buildings, and the stone dressings are toned down.
  - Results by university:
    - UCL: Gower Street and Bedford Square read as Georgian Bloomsbury;
    - Imperial: the Queen's Gate stucco has balconettes, and Harrington Gardens is red brick with bays;
    - LSE: Lincoln's Inn Fields reads as Georgian. Kingsway barely changes, because its mapped brick blocks keep their tagged material;
    - Queen Mary: the Mile End terraces have bay windows and doors.
    - From the intro's own camera path the change is small: South Kensington and Bloomsbury are a little creamier at street level.
  - Checks, before → after, at `render_intro`-style frames 0.25 / 0.36 / 0.47 / 0.56 plus street cameras:
    - no console errors at any of the four universities, on desktop or mobile;
    - engine up on desktop: UCL 35 → 41 s, Imperial 84 → 89 s, LSE 64 → 68 s, Queen Mary 63 → 69 s;
    - engine up on mobile: UCL 28 → 31 s, Imperial 63 → 76 s, LSE 46 → 51 s, Queen Mary 46 → 52 s. The longer facade shader takes longer to compile under swiftshader;
    - city JSON gzipped is 0.86 MB (UCL), 0.76 MB (Imperial), 1.03 MB (LSE) and 0.84 MB (Queen Mary);
    - city mesh vertices go up by 48k (UCL), 32k (Imperial), 36k (LSE) and 89k (Queen Mary) on desktop, and by 4k to 20k on mobile. All of these are under 5%.
    - Note: counted as every mesh with a `city*` material, instances included, the city was already about 2.0M vertices on desktop and 0.7M on mobile before tonight. That is over the 900k / 350k limits above, so the limits should be checked against how they were meant to be counted.
  - Fallback: UCL still drops to the hand-built city when `ucl.json` is missing. LSE without its JSON shows only the outer ring and the campus, which is how it was already, since it has no hand-built city.
  - Sheets: `renders/2026-11-12.jpg` (one after frame per university, at street level), `-pairs.jpg` (Bedford Square and Harrington Gardens, before and after), `-intro.jpg` (intro frames, before and after).
  - Next period ideas:
    - columned porches on Italianate stucco;
    - Edwardian terracotta and the red-brick mansion blocks;
    - mews;
    - polychrome Victorian brick.

- 2026-11-11: shopfronts are live (finishes the unmerged attempt on `city-refine-2026-11-10`).
  - The extract now carries shop, cafe, pub and bank nodes (about 5k at UCL, 3k at Imperial). `bake_city.py` flags each street-facing ground-floor wall they sit on, plus unmapped units between two shops on the same parade, and writes them as `sf` in the city JSON: 4,987 walls at UCL, 1,685 at Imperial (QMUL and LSE get them too).
  - A wall only counts if the walk out to the street is clear, so kiosks, arcades and the next block across a yard no longer hide shopfronts behind them.
  - `city.js` draws them in the facade shader, with no new vertices. Each unit has pilasters, a painted fascia with lettering (pubs get gilt), a cornice, a stallriser, a door and the display glass. Behind the glass is a lit shop floor with stock on the shelves, a dark unit, or a roller shutter still down at dawn. Shop light also spills onto the pavement.
  - The interiors are toned to dawn after the first pass came out blown-out white.
  - Checks:
    - no console errors;
    - engine up in 49 to 55 s for UCL. Imperial desktop takes 93 to 98 s; it took 88 s before this change, so it was already over the 60 s target under swiftshader;
    - mobile still renders, with the engine up in 30 s (UCL) and 44 s (Imperial);
    - city JSON is 0.82 MB (UCL) and 0.72 MB (Imperial) gzipped;
    - the hand-built fallback still works.
  - From the intro's own camera path the change is small, because the campus streets carry few shops. It is clear at street level: see `renders/2026-11-11.jpg` (street close-ups, before and after).
  - Next shopfront ideas: awnings on cafes, hanging pub signs, and A-boards.
- 2026-11-10 (late): photoreal pass is live.
  - Rooms behind every window (interior mapping), with curtains, reveals, sills and lintels.
  - Scanned CC0 furniture from Poly Haven, listed in tools/assets/want.txt and fetched by fetch-assets.yml:
    - UCL reading room: chairs, chandeliers, busts, paintings, encyclopaedias and spectacles;
    - Imperial exam hall: stacking chairs.
  - Oak, mahogany, panelled plaster, a worn runner, veined marble, old glass, an interior HDRI, contact shadows and lamp pools.
  - Scanned ashlar on the Wilkins Building and the Queen's Tower.
  - Stand-in figures removed.
  - Next interior ideas: fluted marble columns with capitals, and more shelving on the end wall.
- 2026-11-10: Real OSM cities live for UCL and Imperial. They have:
  - 13.6k (UCL) and 11.3k (Imperial) buildings;
  - the real streets, parks and water;
  - 3.8k and 2.8k mapped trees;
  - CC0 textures;
  - a monthly data refresh.
