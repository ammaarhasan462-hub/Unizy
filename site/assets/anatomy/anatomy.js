// Unizy Anatomy (dashboard → Anatomy, medicine students): 3D recall games on real anatomy models.
// Sets: /dashboard/anatomy. A set: /dashboard/anatomy/<id>. Modes: Learn (copy → cue → recall), Test (against the
// clock, leaderboard), Find it (tap the part named) and Explore. Opened by dashboard.js, which passes `host`.
import { Viewer, loadSetData } from './viewer.js';

const BASE = '/assets/anatomy/';
const GROUPS = [
  ['Bones and joints', ['skull', 'spine', 'arm', 'hand', 'leg', 'foot', 'knee']],
  ['Head and neck', ['teeth', 'eye', 'orbit', 'larynx', 'throat', 'neck']],
  ['Brain', ['brain', 'deepbrain', 'brainstem', 'brainarteries']],
  ['Chest and abdomen', ['heart', 'heartinside', 'lungs', 'airways', 'organs', 'bowel', 'liver', 'kidney']],
  ['Reproductive', ['malepelvis', 'femalepelvis', 'breast']],
  ['Muscles', ['armmuscles', 'forearm', 'handmuscles', 'legmuscles', 'hipmuscles', 'legfoot', 'back', 'trunkwall', 'pelvicfloor']],
  ['Blood vessels', ['aorta', 'armarteries', 'legarteries', 'veins', 'armveins', 'legveins']]
];
const PEN = { miss: 2000, hint: 2000, reveal: 5000 };
const NOUN = { skull: 'bones of the skull', arm: 'bones of the shoulder and arm', hand: 'bones of the hand and wrist', leg: 'bones of the hip and leg',
  foot: 'bones of the foot and ankle', spine: 'parts of the spine and ribcage', brain: 'parts of the brain', deepbrain: 'deep brain structures',
  heart: 'parts of the heart', lungs: 'parts of the lungs and airways', organs: 'organs of the chest and abdomen', armmuscles: 'upper limb muscles', legmuscles: 'lower limb muscles',
  knee: 'parts of the knee joint', teeth: 'types of adult teeth', eye: 'parts of the eye', orbit: 'eye muscles and orbital nerves', larynx: 'parts of the larynx',
  throat: 'muscles and glands of the mouth and throat', neck: 'neck muscles', brainstem: 'parts of the brainstem and cerebellum', brainarteries: 'arteries of the brain',
  heartinside: 'structures inside the heart', airways: 'parts of the bronchial tree', bowel: 'parts of the bowel', liver: 'parts of the liver, bile ducts and pancreas',
  kidney: 'parts of the kidney and bladder', malepelvis: 'parts of the male reproductive system', femalepelvis: 'parts of the female reproductive system', breast: 'parts of the breast',
  forearm: 'forearm muscles', handmuscles: 'hand muscles', hipmuscles: 'deep hip and thigh muscles', legfoot: 'leg and foot muscles', back: 'back muscles',
  trunkwall: 'muscles of the chest and abdominal wall', pelvicfloor: 'pelvic floor muscles', aorta: 'branches of the aorta', armarteries: 'arteries of the arm',
  legarteries: 'arteries of the leg', veins: 'major veins', armveins: 'veins of the arm', legveins: 'veins of the leg' };
const KB = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const norm = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const letters = (s) => s.replace(/ /g, '');
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const fmt = (ms) => { const s = Math.max(0, ms) / 1000; return s < 60 ? s.toFixed(1) + 's' : Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0'); };
const store = {
  get() { try { return JSON.parse(localStorage.getItem('unizy:anat') || '{}'); } catch (e) { return {}; } },
  set(v) { try { localStorage.setItem('unizy:anat', JSON.stringify(v)); } catch (e) { /* ignore */ } }
};
const icon = (d) => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>';

let MAN = null;
async function manifest() {
  if (!MAN) MAN = fetch(BASE + 'sets.json?v=5').then((r) => { if (!r.ok) throw new Error('Couldn’t load the anatomy sets.'); return r.json(); });
  return MAN;
}

class App {
  constructor(host, ctx) {
    this.host = host; this.ctx = ctx; this.viewer = null; this.timers = [];
    this.host.classList.add('an');
    this.onKey = (e) => this.key(e);
    document.addEventListener('keydown', this.onKey);
  }

  // ---------- routing ----------
  async route() {
    const m = /^\/dashboard\/anatomy\/?([a-z]+)?\/?(learn|test|find|explore)?/.exec(location.pathname);
    const id = m && m[1], mode = m && m[2];
    const man = await manifest().catch((e) => { this.host.innerHTML = '<p class="an-err">' + esc(e.message) + '</p>'; return null; });
    if (!man) return;
    this.man = man;
    const set = id && man.sets.find((s) => s.id === id);
    if (set && mode) { if (!(this.game && this.game.set.id === set.id && this.game.mode === mode && this.view === 'play')) { this.set = set; this.start(mode); } }
    else if (set) { if (!(this.view === 'lobby' && this.set === set)) this.lobby(set); }
    else if (this.view !== 'picker') this.picker();
  }
  stopGame() { this.game = null; this.timers.forEach(clearInterval); this.timers = []; if (this.dockRO) { this.dockRO.disconnect(); this.dockRO = null; } }
  dropViewer() { if (this.viewer) { this.viewer.dispose(); this.viewer = null; } }

  // ---------- sets ----------
  picker() {
    this.stopGame(); this.dropViewer(); this.view = 'picker';
    const loc = store.get(); const known = loc.known || {}; const best = Object.assign({}, loc.best || {}, (this.ctx.best || {}));
    const byId = Object.fromEntries(this.man.sets.map((s) => [s.id, s]));
    let h = '<header class="an-head"><p class="an-kick">Anatomy · 3D</p><h1>What do you want to know by heart?</h1>' +
      '<p class="an-sub">Real 3D anatomy you can turn and zoom. Learn a set in three rounds, then race the clock in Test mode against other medics.</p></header>';
    for (const [g, ids] of GROUPS) {
      h += '<section class="an-group"><h2>' + esc(g) + '</h2><div class="an-grid">';
      for (const id of ids) {
        const s = byId[id]; if (!s) continue;
        const k = Object.values(known[id] || {}).filter((x) => x >= 1).length, n = s.targets.length;
        h += '<a class="an-card" href="/dashboard/anatomy/' + id + '"><span class="an-thumb"><img src="' + BASE + 'thumbs/' + id + '.webp?v=3" alt="" loading="lazy" width="320" height="240"></span>' +
          '<span class="an-cbody"><span class="an-ctop"><b>' + esc(s.title) + '</b>' + (s.level === 'Stretch' ? '<em>Stretch</em>' : '') + '</span>' +
          '<span class="an-cdesc">' + n + ' parts · ' + esc(s.targets.slice(0, 3).map((t) => t.name.toLowerCase()).join(', ')) + '…</span>' +
          '<span class="an-cmeta"><span class="an-know" style="--k:' + (k / n).toFixed(3) + '"><i></i>' + k + '/' + n + ' known</span>' + (best[id] ? '<span class="an-best">Best ' + fmt(best[id]) + '</span>' : '') + '</span></span></a>';
      }
      h += '</div></section>';
    }
    h += '<p class="an-credit">' + esc(this.man.credit) + '</p>';
    this.host.innerHTML = '<div class="an-pick">' + h + '</div>';
  }

  // ---------- one set: 3D preview, modes, parts, leaderboard ----------
  async lobby(set) {
    this.stopGame(); this.view = 'lobby'; this.set = set;
    const loc = store.get(); const known = (loc.known || {})[set.id] || {};
    this.host.innerHTML = '<div class="an-lobby">' + this.stageHtml(set, true) +
      '<aside class="an-panel"><a class="an-back" href="/dashboard/anatomy">← All sets</a><h1>' + esc(set.title) + '</h1><p class="an-blurb">' + esc(set.blurb) + '</p>' +
      '<div class="an-modes">' +
      '<button type="button" class="an-mode an-m1" data-mode="learn"><b>Learn</b><small>Three rounds: copy, then a cue, then from memory</small></button>' +
      '<button type="button" class="an-mode an-m2" data-mode="test"><b>Test</b><small>Name every part against the clock · leaderboard</small></button>' +
      '<button type="button" class="an-mode" data-mode="find"><b>Find it</b><small>We name a part, you tap it</small></button>' +
      '<button type="button" class="an-mode" data-mode="explore"><b>Explore</b><small>Turn it round and tap anything</small></button></div>' +
      '<h2 class="an-h2">In this set <span>' + set.targets.length + '</span></h2><ul class="an-parts">' +
      set.targets.map((t, i) => '<li><button type="button" data-t="' + i + '"><span>' + esc(t.name) + '</span>' + (known[t.id] >= 1 ? '<i class="an-tick" title="Known">✓</i>' : '') + '</button></li>').join('') + '</ul>' +
      '<div class="an-board" id="an-board"><h2 class="an-h2">Test leaderboard</h2><p class="an-note">Loading…</p></div></aside></div>';
    this.bindStage(set);
    this.host.querySelector('.an-modes').onclick = (e) => { const b = e.target.closest('[data-mode]'); if (b) this.ctx.nav('/dashboard/anatomy/' + set.id + '/' + b.getAttribute('data-mode')); };
    const parts = this.host.querySelector('.an-parts');
    parts.onclick = (e) => { const b = e.target.closest('[data-t]'); if (!b) return; const i = +b.getAttribute('data-t'); this.peek(i); parts.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); };
    this.loadBoard(set).then((b) => this.paintBoard(this.host.querySelector('#an-board'), b, set));
    await this.loadModel(set);
    if (this.view === 'lobby' && this.viewer) { this.viewer.setInset(0, 48); this.viewer.set({ target: -1, glassIdle: 0 }); this.viewer.home(false); this.viewer.setAuto(true); }
  }
  peek(i) {
    if (!this.viewer || !this.viewer.meta) return;
    this.viewer.setAuto(false); this.viewer.state.glass = 0.4; this.viewer.light(i); this.tag(i, true);
  }

  stageHtml(set, lobby, extra) {
    const tools = [['front', 'Front'], ['back', 'Back'], ['left', 'Left'], ['right', 'Right'], ['top', 'Top'], ['below', 'Below']];
    return '<div class="an-stage' + (lobby ? ' an-stage-lobby' : '') + '">' + (extra || '') + '<div class="an-gl" id="an-gl"></div>' +
      '<div class="an-load" id="an-load"><span>Loading 3D model</span><i><b style="width:0%"></b></i></div>' +
      '<div class="an-tag" id="an-tag" hidden></div>' +
      '<div class="an-tools" role="toolbar" aria-label="View">' + tools.map(([k, l]) => '<button type="button" data-v="' + k + '">' + l + '</button>').join('') +
      '<span class="an-tsep"></span><button type="button" data-z="0.8" aria-label="Zoom in">+</button><button type="button" data-z="1.25" aria-label="Zoom out">−</button><button type="button" data-v="frame">Frame</button>' +
      '<span class="an-tsep"></span><label class="an-see"><span>See-through</span><input type="range" min="0" max="100" value="' + (lobby ? 0 : 50) + '" id="an-glass" aria-label="See-through"></label>' +
      '<button type="button" data-v="only" id="an-only" aria-pressed="false">Only this</button><button type="button" data-v="names" id="an-names" aria-pressed="false">Names</button></div></div>';
  }
  bindStage(set) {
    const tools = this.host.querySelector('.an-tools');
    tools.onclick = (e) => {
      const b = e.target.closest('button'); if (!b || !this.viewer) return;
      const v = b.getAttribute('data-v'), z = b.getAttribute('data-z');
      if (z) this.viewer.zoom(+z);
      else if (v === 'frame') { if (this.game && this.game.cur >= 0) this.viewer.focus(this.game.cur, { side: this.game.round && this.game.round.side }); else this.viewer.home(true); }
      else if (v === 'only') { const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', on); this.viewer.set({ only: on }); }
      else if (v === 'names') { const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', on); this.namesOn = on; this.tag(this.viewer.state.target); }
      else this.viewer.view(v);
      this.refocusInput();
    };
    const g = this.host.querySelector('#an-glass');
    g.oninput = () => { if (!this.viewer) return; const x = +g.value / 100; this.viewer.set(this.viewer.state.target >= 0 ? { glass: Math.max(0.04, 1 - x * 0.92) } : { glassIdle: x > 0 ? Math.max(0.06, 1 - x * 0.92) : 0 }); };
    g.onchange = () => this.refocusInput();
  }
  async loadModel(set) {
    const gl = this.host.querySelector('#an-gl'); const load = this.host.querySelector('#an-load');
    if (!this.viewer || this.viewer.host !== gl) { this.dropViewer(); try { this.viewer = new Viewer(gl, {}); } catch (e) { load.innerHTML = '<span>3D isn’t available in this browser. Try Chrome, Edge, Safari or Firefox with hardware acceleration turned on.</span>'; return; } }
    const v = this.viewer;
    v.onFrame = () => this.placeTag();
    v.onPick = (t, e) => this.picked(t, e);
    v.onUserMove = () => { v.setAuto(false); };
    v.onLost = () => { load.hidden = false; load.innerHTML = '<span>The 3D view stopped. <button type="button" class="an-link" onclick="location.reload()">Reload</button></span>'; };
    try {
      const bar = load.querySelector('b');
      const buf = await loadSetData(set, BASE, (p) => { if (bar) bar.style.width = Math.round(p * 100) + '%'; });
      if (this.viewer !== v) return;
      v.load(set, buf);
      load.hidden = true;
    } catch (e) { load.innerHTML = '<span>' + esc(e.message) + ' <button type="button" class="an-link" id="an-retry">Try again</button></span>'; const r = load.querySelector('#an-retry'); if (r) r.onclick = () => this.lobby(set); }
  }

  // ---------- label tag on the 3D model ----------
  tag(ti, force) {
    const el = this.host.querySelector('#an-tag'); if (!el) return;
    const g = this.game; const allowed = force || this.namesOn || (g && (g.mode === 'explore' || (g.round && g.round.kind === 'copy') || g.reveal));
    if (ti == null || ti < 0 || !allowed || !this.viewer || !this.viewer.meta) { el.hidden = true; this.tagT = -1; return; }
    el.textContent = this.viewer.meta.targets[ti].name; el.hidden = false; this.tagT = ti; this.placeTag();
  }
  placeTag() {
    const el = this.host.querySelector('#an-tag'); if (!el || el.hidden || this.tagT < 0 || !this.viewer) return;
    const p = this.viewer.project(this.tagT);
    el.style.transform = 'translate(' + Math.round(p.x) + 'px,' + Math.round(p.y) + 'px)';
    el.style.opacity = p.z > 1 ? 0 : 1;
  }

  // ---------- starting a game ----------
  async start(mode) {
    const set = this.set; if (!set) return;
    const n = set.targets.length, order = [...Array(n).keys()];
    let rounds;
    if (mode === 'learn') rounds = [
      { kind: 'copy', label: 'Round 1 · Copy', order, tip: 'Type the name. Wrong keys don’t count this round.' },
      { kind: 'cue', label: 'Round 2 · Cue', order: shuffle(order), tip: 'Shuffled, with a clue. Tab gives you a letter.' },
      { kind: 'recall', label: 'Round 3 · Recall', order: shuffle(order), side: true, tip: 'No clue, and the view turns to the other side. Tab gives you a letter.' }];
    else if (mode === 'test') rounds = [{ kind: 'test', label: 'Test', order: shuffle(order), tip: 'Wrong key +2s · hint +2s · show answer +5s' }];
    else if (mode === 'find') rounds = [{ kind: 'find', label: 'Find it', order: shuffle(order), tip: 'Tap the part on the model. Turn it round if you need to.' }];
    else rounds = [{ kind: 'explore', label: 'Explore', order }];
    this.game = { set, mode, rounds, ri: 0, cur: -1, stats: { keys: 0, ok: 0, miss: 0, hint: 0, reveal: 0, streak: 0, best: 0, letters: 0 }, slips: {}, t0: 0, done: new Set() };
    this.playView();
    if (mode === 'test') this.loadBoard(set).then((b) => { if (this.game) { this.game.board = b; this.paintLive(); } });
    if (mode === 'explore') this.explore(); else this.beginRound();
  }

  playView() {
    const g = this.game, set = g.set; this.view = 'play';
    const keep = this.viewer && this.viewer.meta && this.viewer.meta.id === set.id ? this.viewer : null;
    const gl = keep && this.host.querySelector('#an-gl');
    if (gl) gl.remove();
    const typing = g.mode === 'learn' || g.mode === 'test';
    const hud = '<div class="an-hud"><a class="an-quit" href="/dashboard/anatomy/' + set.id + '" aria-label="Leave">✕</a><span class="an-crumb" id="an-crumb"></span><span class="an-segs" id="an-segs"></span><span class="an-clock" id="an-clock"></span></div>' +
      (g.mode === 'test' ? '<aside class="an-live" id="an-live"></aside>' : '');
    this.host.innerHTML = '<div class="an-play an-' + g.mode + '">' + this.stageHtml(set, false, hud) +
      '<div class="an-dock">' +
      '<div class="an-meta" id="an-meta"></div>' +
      (typing ? '<div class="an-wordbox"><div class="an-word" id="an-word" aria-hidden="true"></div><input id="an-in" class="an-in" type="text" inputmode="text" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="next" aria-label="Type the name of the highlighted part"></div>' : '<div class="an-prompt" id="an-prompt" aria-live="polite"></div>') +
      '<p class="an-cue" id="an-cue"></p>' +
      '<div class="an-btns" id="an-btns"></div>' +
      (typing ? '<div class="an-kb" id="an-kb">' + KB.map((r) => '<div>' + [...r].map((c) => '<button type="button" tabindex="-1" data-k="' + c + '">' + c + '</button>').join('') + '</div>').join('') + '</div>' : '') +
      '</div><div class="an-over" id="an-over" hidden></div></div>';
    // keep the loaded 3D view
    const slot = this.host.querySelector('#an-gl');
    if (keep) { slot.replaceWith(gl); this.host.querySelector('#an-load').hidden = true; this.fitInset(); keep.resize(); }
    this.bindStage(set);
    const gs = this.host.querySelector('#an-glass'); if (gs && g.mode === 'find') gs.value = 0;
    this.watchDock();
    if (!keep) this.loadModel(set).then(() => { this.fitInset(); if (this.game) this.show(); });
    const inp = this.host.querySelector('#an-in');
    if (inp) {
      inp.addEventListener('input', () => { const v = inp.value; inp.value = ''; for (const ch of v) this.type(ch); });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Tab') { e.preventDefault(); this.hint(); } else if (e.key === 'Enter') { e.preventDefault(); this.enter(); } });
      this.host.querySelector('.an-wordbox').addEventListener('click', () => inp.focus());
    }
    const kb = this.host.querySelector('#an-kb');
    if (kb) kb.addEventListener('pointerdown', (e) => { const b = e.target.closest('[data-k]'); if (!b) return; e.preventDefault(); this.type(b.getAttribute('data-k')); });
    this.host.querySelector('#an-btns').onclick = (e) => { const b = e.target.closest('[data-a]'); if (!b) return; const a = b.getAttribute('data-a'); if (a === 'hint') this.hint(); else if (a === 'reveal') this.reveal(); else if (a === 'skip') this.findGiveUp(); else if (a === 'next') this.exploreStep(1); else if (a === 'prev') this.exploreStep(-1); this.refocusInput(); };
    this.timers.push(setInterval(() => this.tick(), 100));
  }
  // on wide screens the answer panel floats over the bottom of the 3D view, so the model is framed above it
  fitInset() {
    if (!this.viewer) return;
    const d = this.host.querySelector('.an-dock');
    if (!d) { this.viewer.setInset(0, 48); return; }
    const over = getComputedStyle(d).position === 'absolute';
    this.viewer.setInset(over ? 100 : 46, over ? Math.round(d.offsetHeight * 0.92) : 48);
  }
  watchDock() {
    if (this.dockRO) this.dockRO.disconnect();
    const d = this.host.querySelector('.an-dock'); if (!d) return;
    this.dockRO = new ResizeObserver(() => this.fitInset()); this.dockRO.observe(d);
  }
  refocusInput() { const inp = this.host.querySelector('#an-in'); if (inp && this.game && !this.game.paused && matchMedia('(pointer:fine)').matches) inp.focus({ preventScroll: true }); }

  // ---------- rounds ----------
  beginRound() {
    const g = this.game; const r = g.round = g.rounds[g.ri];
    g.queue = r.order.slice(); g.pos = 0; g.roundMiss = 0;
    if (g.mode === 'test' || g.ri === 0) { g.t0 = performance.now(); g.stats.keysT0 = g.t0; }
    this.next();
  }
  next() {
    const g = this.game; if (!g) return;
    if (g.pos >= g.queue.length) return this.endRound();
    const ti = g.queue[g.pos]; g.cur = ti; g.reveal = false;
    const t = g.set.targets[ti];
    const forms = [t.answer, ...(t.aliases || [])].map(norm).filter(Boolean);
    g.w = { forms, show: forms[0], typed: '', missed: 0, hinted: 0, findMiss: 0 };
    this.show();
  }
  show() {
    const g = this.game; if (!g || !this.viewer || !this.viewer.meta) return;
    const r = g.round, ti = g.cur;
    if (r.kind === 'find') { this.viewer.set({ target: -1, glassIdle: 0, flash: null, done: g.done, tintDone: false }); if (g.pos === 0) this.viewer.home(true); }
    else { this.viewer.state.glass = this.viewer.state.glass || 0.5; this.viewer.light(ti, { side: !!r.side }); }
    this.tag(r.kind === 'find' ? -1 : ti);
    this.paint();
    this.refocusInput();
  }

  paint() {
    const g = this.game, r = g.round, t = g.set.targets[g.cur], n = g.queue.length;
    const $ = (id) => this.host.querySelector('#' + id);
    $('an-crumb').textContent = g.set.title + ' · ' + r.label;
    $('an-segs').innerHTML = g.queue.map((_, i) => '<i class="' + (i < g.pos ? 'd' : i === g.pos ? 'c' : '') + '"></i>').join('');
    const acc = g.stats.keys ? Math.round(100 * g.stats.ok / g.stats.keys) : 100;
    $('an-meta').innerHTML = '<span>' + (r.kind === 'find' ? 'Find it' : 'Name it') + ' · ' + Math.min(g.pos + 1, n) + ' / ' + n + '</span><span>' + (g.stats.miss ? g.stats.miss + ' miss' + (g.stats.miss > 1 ? 'es' : '') : 'No misses') + '</span><span>' + acc + '%</span>' + (r.tip ? '<span class="an-tip">' + esc(r.tip) + '</span>' : '');
    if (r.kind === 'find') {
      $('an-prompt').innerHTML = '<small>Find the</small><b>' + esc(t.name) + '</b>';
      $('an-cue').textContent = '';
      $('an-btns').innerHTML = '<button type="button" data-a="skip">Show me</button>';
      return;
    }
    this.paintWord();
    let cue = '';
    if (r.kind === 'copy' || r.kind === 'cue') cue = this.maskFact(t);
    $('an-cue').textContent = cue;
    $('an-btns').innerHTML = (r.kind === 'copy' ? '' : '<button type="button" data-a="hint">Hint next letter <kbd>Tab</kbd></button>') + '<button type="button" data-a="reveal">Show answer</button>';
  }
  maskFact(t) {
    let f = t.fact;
    for (const w of norm(t.answer).split(' ').concat((t.aliases || []).map(norm))) if (w.length > 3) f = f.replace(new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\w*', 'gi'), '▢▢▢');
    return f;
  }
  paintWord() {
    const g = this.game, w = g.w, r = g.round, t = g.set.targets[g.cur];
    const el = this.host.querySelector('#an-word'); if (!el) return;
    let li = 0, h = '';
    for (const ch of w.show) {
      if (ch === ' ') { h += '<span class="sp"> </span>'; continue; }
      if (li < w.typed.length) h += '<span class="ok">' + esc(w.typed[li]) + '</span>';
      else if (li === w.typed.length) h += '<span class="cur' + (r.kind === 'copy' || g.reveal ? ' gh' : '') + '">' + (r.kind === 'copy' || g.reveal ? esc(ch) : '') + '</span>';
      else h += '<span class="bl' + (r.kind === 'copy' || g.reveal ? ' gh' : '') + '">' + (r.kind === 'copy' || g.reveal ? esc(ch) : '') + '</span>';
      li++;
    }
    if (t.suffix) h += '<span class="sp"> </span><span class="suf">' + esc(t.suffix) + '</span>';
    el.innerHTML = h;
    el.classList.toggle('long', w.show.length > 16);
    el.classList.toggle('xl', w.show.length > 24);
  }

  // ---------- typing ----------
  key(e) {
    const g = this.game; if (!g || this.view !== 'play') return;
    if (e.key === 'Escape') { if (g.paused && !g.over) return; e.preventDefault(); this.ctx.nav('/dashboard/anatomy/' + g.set.id); return; }
    const inp = this.host.querySelector('#an-in');
    if (g.paused || g.over) { if (e.key === 'Enter') { const b = this.host.querySelector('#an-over .an-go'); if (b) { e.preventDefault(); b.click(); } } return; }
    if (g.mode === 'explore' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { this.exploreStep(e.key === 'ArrowRight' ? 1 : -1); return; }
    if (!inp || document.activeElement === inp) return;
    if (e.target.closest && e.target.closest('input,textarea,select')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Tab') { e.preventDefault(); this.hint(); inp.focus(); return; }
    if (/^[a-zA-Z0-9]$/.test(e.key)) { e.preventDefault(); inp.focus(); this.type(e.key); }
  }
  type(ch) {
    const g = this.game; if (!g || g.paused || g.over || !g.w || g.reveal || g.lock) return;
    const r = g.round; if (r.kind === 'find' || r.kind === 'explore') return;
    ch = norm(ch); if (!ch || ch === ' ') return;
    const w = g.w; const nxt = w.typed + ch;
    const cand = w.forms.filter((f) => letters(f).startsWith(nxt));
    this.flashKey(ch, cand.length > 0);
    if (!cand.length) {
      if (r.kind !== 'copy') { g.stats.miss++; g.stats.keys++; w.missed++; g.stats.streak = 0; g.roundMiss++; }
      this.shake();
      this.paint();
      return;
    }
    if (r.kind !== 'copy') { g.stats.keys++; g.stats.ok++; }
    g.stats.letters++;
    w.typed = nxt;
    if (!cand.includes(w.show)) w.show = cand[0];
    if (cand.some((f) => letters(f) === nxt)) { w.show = cand.find((f) => letters(f) === nxt); return this.correct(); }
    this.paintWord();
  }
  hint() {
    const g = this.game; if (!g || !g.w || g.reveal || g.over || g.paused) return;
    const r = g.round; if (r.kind === 'find' || r.kind === 'explore' || r.kind === 'copy') return;
    const w = g.w; const f = w.forms.find((x) => letters(x).startsWith(w.typed) && x === w.show) || w.forms.find((x) => letters(x).startsWith(w.typed));
    if (!f) return;
    const ch = letters(f)[w.typed.length]; if (!ch) return;
    g.stats.hint++; w.hinted++; g.stats.streak = 0;
    w.typed += ch; w.show = f;
    if (letters(f) === w.typed) return this.correct();
    this.paintWord(); this.paint();
  }
  reveal() {
    const g = this.game; if (!g || !g.w || g.reveal || g.over) return;
    g.reveal = true; g.stats.reveal++; g.stats.streak = 0; g.w.missed++;
    g.w.typed = letters(g.w.show);
    this.tag(g.cur); this.paintWord();
    this.slip(g.cur);
    g.lock = true;
    setTimeout(() => { if (this.game !== g) return; g.lock = false; this.advance(false); }, 1500);
  }
  correct() {
    const g = this.game, w = g.w;
    const clean = !w.missed && !w.hinted;
    if (g.round.kind !== 'copy') {
      if (clean) { g.stats.streak++; g.stats.best = Math.max(g.stats.best, g.stats.streak); } else this.slip(g.cur);
      this.remember(g.cur, clean);
    }
    this.paintWord();
    const el = this.host.querySelector('#an-word'); if (el) { el.classList.remove('win'); void el.offsetWidth; el.classList.add('win'); }
    this.viewer.set({ flash: { t: g.cur, ok: true } });
    g.lock = true;
    setTimeout(() => { if (this.game !== g) return; g.lock = false; this.advance(true); }, 420);
  }
  advance() {
    const g = this.game; g.done.add(g.cur); g.pos++; this.viewer.set({ flash: null });
    this.next();
  }
  slip(ti) { const g = this.game; g.slips[ti] = (g.slips[ti] || 0) + 1; }
  shake() { const el = this.host.querySelector('#an-word') || this.host.querySelector('#an-prompt'); if (!el) return; el.classList.remove('bad'); void el.offsetWidth; el.classList.add('bad'); }
  flashKey(ch, ok) { const b = this.host.querySelector('#an-kb [data-k="' + ch + '"]'); if (!b) return; b.classList.remove('ok', 'no'); void b.offsetWidth; b.classList.add(ok ? 'ok' : 'no'); }
  enter() { const g = this.game; if (g && (g.paused || g.over)) { const b = this.host.querySelector('#an-over .an-go'); if (b) b.click(); } }
  remember(ti, clean) {
    const st = store.get(); st.known = st.known || {}; const k = st.known[this.game.set.id] = st.known[this.game.set.id] || {};
    const id = this.game.set.targets[ti].id; k[id] = clean ? Math.min(3, (k[id] || 0) + 1) : 0; store.set(st);
  }

  // ---------- find it ----------
  picked(t, e) {
    const g = this.game;
    if (this.view === 'lobby') { if (t >= 0) { this.peek(t); this.host.querySelectorAll('.an-parts button').forEach((x) => x.classList.toggle('on', +x.getAttribute('data-t') === t)); } return; }
    if (!g || g.over || g.paused) return;
    if (g.mode === 'explore') { if (t >= 0) this.exploreShow(t); return; }
    if (g.round.kind !== 'find' || g.lock || t < 0) return;
    const ask = g.cur;
    // with See-through on, a part just behind the glass counts too
    const hit = t === ask || (this.viewer.state.glassIdle > 0 && (this.viewer.lastHits || []).slice(0, 2).includes(ask));
    if (hit) t = ask;
    g.stats.keys++;
    if (hit) {
      g.stats.ok++; const clean = !g.w.findMiss; if (clean) { g.stats.streak++; g.stats.best = Math.max(g.stats.best, g.stats.streak); } else this.slip(ask);
      this.remember(ask, clean);
      this.viewer.set({ flash: { t: ask, ok: true } });
      this.tag(ask, true);
      g.lock = true; setTimeout(() => { if (this.game !== g) return; g.lock = false; this.tag(-1); this.advance(); }, 650);
    } else {
      g.stats.miss++; g.stats.streak = 0; g.w.findMiss++;
      this.viewer.set({ flash: { t, ok: false } }); this.tag(t, true); this.shake();
      setTimeout(() => { if (this.game === g && this.viewer.state.flash && this.viewer.state.flash.t === t) { this.viewer.set({ flash: null }); if (this.tagT === t) this.tag(-1); } }, 900);
      if (g.w.findMiss >= 3) this.findGiveUp();
      this.paint();
      const p2 = this.host.querySelector('#an-cue'); if (p2) p2.textContent = 'That’s the ' + this.viewer.meta.targets[t].name.toLowerCase() + '.';
    }
  }
  findGiveUp() {
    const g = this.game; if (!g || g.round.kind !== 'find' || g.lock) return;
    g.stats.reveal++; g.stats.streak = 0; this.slip(g.cur); this.remember(g.cur, false);
    g.lock = true; this.viewer.light(g.cur); this.tag(g.cur, true);
    setTimeout(() => { if (this.game !== g) return; g.lock = false; this.viewer.set({ target: -1 }); this.tag(-1); this.advance(); }, 1600);
  }

  // ---------- explore ----------
  explore() {
    const g = this.game; g.cur = 0; g.round = g.rounds[0]; g.queue = g.round.order; g.pos = 0;
    const go = () => { if (!this.viewer || !this.viewer.meta) return setTimeout(go, 120); this.viewer.set({ glass: 0.45 }); this.exploreShow(0); };
    go();
  }
  exploreStep(d) { const g = this.game; if (!g || g.mode !== 'explore') return; const n = g.set.targets.length; this.exploreShow((g.cur + d + n) % n); }
  exploreShow(i) {
    const g = this.game; g.cur = i; g.pos = i; this.viewer.light(i); this.tag(i, true);
    const t = g.set.targets[i];
    const $ = (id) => this.host.querySelector('#' + id);
    $('an-crumb').textContent = g.set.title + ' · Explore';
    $('an-segs').innerHTML = '';
    $('an-meta').innerHTML = '<span>' + (i + 1) + ' / ' + g.set.targets.length + '</span><span class="an-tip">Tap any part, or use ← →</span>';
    $('an-prompt').innerHTML = '<b>' + esc(t.name) + '</b>';
    $('an-cue').textContent = t.fact;
    $('an-btns').innerHTML = '<button type="button" data-a="prev">← Previous</button><button type="button" data-a="next">Next →</button>';
  }

  // ---------- clock, live board ----------
  tick() {
    const g = this.game; if (!g || this.view !== 'play') return;
    const c = this.host.querySelector('#an-clock'); if (!c) return;
    if (g.mode === 'explore' || !g.t0) { c.textContent = ''; return; }
    const ms = (g.over ? g.endMs : performance.now() - g.t0);
    const pen = g.mode === 'test' ? this.penalty() : 0;
    c.innerHTML = fmt(ms) + (pen ? '<small> +' + Math.round(pen / 1000) + 's</small>' : '');
    if (g.mode === 'test' && !g.over) this.paintLive();
  }
  penalty() { const s = this.game.stats; return s.miss * PEN.miss + s.hint * PEN.hint + s.reveal * PEN.reveal; }
  paintLive() {
    const g = this.game, el = this.host.querySelector('#an-live'); if (!el || !g) return;
    const rows = ((g.board && g.board.rows) || []).filter((r) => !r.me).slice(0, 7);
    const now = g.t0 ? (performance.now() - g.t0) + this.penalty() : 0;
    let h = '<p class="an-lh"><i></i>Live board</p><ol>'; let placed = false; let rank = 1;
    for (const r of rows) {
      if (!placed && now < r.score) { h += '<li class="me"><span>' + rank + '</span><b>You</b><em>' + (g.pos ? fmt(now) : 'starting') + '</em></li>'; placed = true; rank++; }
      h += '<li><span>' + rank + '</span><b>' + esc(r.name) + '</b><em>' + fmt(r.score) + '</em></li>'; rank++;
    }
    if (!placed) h += '<li class="me"><span>' + rank + '</span><b>You</b><em>' + (g.pos ? fmt(now) : 'starting') + '</em></li>';
    h += '</ol>';
    if (!rows.length) h += '<p class="an-note">' + (g.board && g.board.off ? 'Your time is saved on this device.' : 'No times yet. Set the first one.') + '</p>';
    el.innerHTML = h;
  }

  // ---------- end of a round / game ----------
  endRound() {
    const g = this.game;
    if (g.ri < g.rounds.length - 1) {
      const nx = g.rounds[g.ri + 1];
      g.paused = true;
      this.viewer.set({ target: -1, flash: null, glassIdle: 0 }); this.tag(-1); this.viewer.home(true);
      this.overlay('<p class="an-kick">' + esc(g.set.title) + ' · Learn</p><h2>Round ' + (g.ri + 1) + ' done.</h2><p>' +
        (nx.kind === 'cue' ? 'Next: shuffled, with a clue. Wrong keys count now.' : 'Next: no clue, and the view turns to the other side. Tab gives you a letter.') + '</p>' +
        '<div class="an-rbtns"><button type="button" class="an-btn an-go">Continue <kbd>Enter</kbd></button></div>', () => { g.paused = false; g.ri++; this.beginRound(); });
      return;
    }
    this.finish();
  }
  async finish() {
    const g = this.game; g.over = true; g.endMs = performance.now() - g.t0;
    this.viewer.set({ target: -1, flash: null, glassIdle: 0 }); this.tag(-1); this.viewer.home(true); this.viewer.setAuto(true);
    const s = g.stats, set = g.set, n = set.targets.length;
    const acc = s.keys ? Math.round(100 * s.ok / s.keys) : 100;
    const mins = Math.max(g.endMs / 60000, 1 / 60);
    const lpm = Math.round(s.letters / mins);
    const look = Object.entries(g.slips).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([i]) => set.targets[+i].name);
    let score = g.endMs + this.penalty();
    let boardHtml = '', pbLine = '';
    if (g.mode === 'test') {
      const loc = store.get(); loc.best = loc.best || {};
      const prevLocal = loc.best[set.id];
      if (!prevLocal || score < prevLocal) { loc.best[set.id] = Math.round(score); store.set(loc); }
      let res = null;
      try { res = await this.ctx.rpc('anatomy_submit', { p_set: set.id, p_parts: n, p_ms: Math.round(g.endMs), p_misses: s.miss, p_hints: s.hint, p_reveals: s.reveal, p_uni: this.ctx.uni || '' }); } catch (e) { res = null; }
      if (res && res.board) { g.board = res.board; if (this.ctx.best) this.ctx.best[set.id] = res.best; }
      const pb = res ? res.pb : (!prevLocal || score < prevLocal);
      const prev = res ? res.prev : prevLocal;
      pbLine = pb ? (prev ? '<p class="an-pb">New personal best, ' + fmt(prev - score) + ' faster than before.</p>' : '<p class="an-pb">First time on the board.</p>') : (prev ? '<p class="an-note">Your best: ' + fmt(Math.min(prev, score)) + '</p>' : '');
      boardHtml = '<div class="an-board an-rboard">' + this.boardRows(res && res.board ? res.board : (g.board && !g.board.off ? g.board : null), set) + '</div>';
    }
    const can = s.reveal === 0 && s.hint === 0 ? '<p class="an-can">You can now ' + (g.mode === 'find' ? 'find' : 'name') + ' all ' + n + ' ' + (NOUN[set.id] || 'parts in this set') + '.</p>' : '';
    const title = acc >= 95 && !s.reveal ? 'Nicely done.' : acc >= 80 ? 'Good run.' : 'Keep going.';
    const nextMode = g.mode === 'learn' ? ['test', 'Next: Test'] : g.mode === 'test' ? ['find', 'Next: Find it'] : ['test', 'Next: Test'];
    this.overlay('<p class="an-kick">' + esc(set.title) + ' · ' + esc(g.mode === 'learn' ? 'Learn' : g.rounds[0].label) + '</p><h2>' + title + '</h2>' +
      '<div class="an-stats"><div><b>' + n + '</b><span>Parts</span></div><div><b>' + fmt(g.mode === 'test' ? score : g.endMs) + '</b><span>' + (g.mode === 'test' ? 'Score' : 'Time') + '</span></div><div><b>' + acc + '%</b><span>Accuracy</span></div><div><b>' + s.best + '</b><span>Best streak</span></div>' + (g.mode !== 'find' ? '<div><b>' + lpm + '</b><span>Letters / min</span></div>' : '') + '</div>' +
      (g.mode === 'test' ? '<p class="an-calc">Your score ' + fmt(score) + ' (' + fmt(g.endMs) + (s.miss ? ' + ' + s.miss * 2 + 's for ' + s.miss + ' wrong key' + (s.miss > 1 ? 's' : '') : '') + (s.hint ? ' + ' + s.hint * 2 + 's for ' + s.hint + ' hint' + (s.hint > 1 ? 's' : '') : '') + (s.reveal ? ' + ' + s.reveal * 5 + 's for ' + s.reveal + ' shown' : '') + ')</p>' : '') +
      pbLine + can +
      (look.length ? '<p class="an-look"><b>Worth another look:</b> ' + esc(look.join(', ')) + '</p>' : '<p class="an-look"><b>Clean run:</b> no slips at all.</p>') +
      boardHtml +
      '<div class="an-rbtns"><button type="button" class="an-btn an-go" data-r="' + nextMode[0] + '">' + nextMode[1] + '</button><button type="button" class="an-btn line" data-r="again">Play again</button><a class="an-btn line" href="/dashboard/anatomy">All sets</a></div>', null, true);
    this.host.querySelector('#an-over').onclick = (e) => {
      const b = e.target.closest('[data-r]'); if (!b) return; const r = b.getAttribute('data-r');
      if (r === 'again' || r === g.mode) this.start(g.mode); else this.ctx.nav('/dashboard/anatomy/' + set.id + '/' + r);
    };
  }
  overlay(html, onGo, final) {
    const o = this.host.querySelector('#an-over'); o.hidden = false;
    o.innerHTML = '<div class="an-res' + (final ? ' an-final' : '') + '" role="dialog" aria-modal="true">' + html + '</div>';
    const go = o.querySelector('.an-go');
    if (onGo && go) go.onclick = () => { o.hidden = true; o.innerHTML = ''; onGo(); };
    const inp = this.host.querySelector('#an-in'); if (inp) inp.blur();
    if (go) setTimeout(() => go.focus({ preventScroll: true }), 50);
  }

  // ---------- leaderboard ----------
  async loadBoard(set) {
    try { const b = await this.ctx.rpc('anatomy_board', { p_set: set.id }); return b || { rows: [] }; } catch (e) { return { rows: [], off: true }; }
  }
  boardRows(b, set) {
    const loc = store.get(); const mine = (loc.best || {})[set.id];
    if (!b || b.off) return '<h3>Leaderboard</h3><p class="an-note">The leaderboard is switching on soon.' + (mine ? ' Your best on this device: <b>' + fmt(mine) + '</b>.' : ' Play Test mode to set a time.') + '</p>';
    let h = '<h3>Leaderboard <small>' + (b.total || 0) + ' medic' + (b.total === 1 ? '' : 's') + '</small></h3>';
    if (!b.rows.length) return h + '<p class="an-note">No times yet. Play Test mode to set the first one.</p>';
    h += '<ol>' + b.rows.map((r) => '<li' + (r.me ? ' class="me"' : '') + '><span>' + r.rank + '</span><b>' + esc(r.me ? r.name + ' (you)' : r.name) + '</b><em>' + fmt(r.score) + '</em></li>').join('') + '</ol>';
    if (b.mine && !b.rows.some((r) => r.me)) h += '<ol class="an-mine"><li class="me"><span>' + b.mine.rank + '</span><b>You</b><em>' + fmt(b.mine.score) + '</em></li></ol>';
    return h;
  }
  paintBoard(el, b, set) { if (el && this.view === 'lobby') el.innerHTML = this.boardRows(b, set).replace('<h3>', '<h2 class="an-h2">').replace('</h3>', '</h2>'); }

  destroy() { this.stopGame(); this.dropViewer(); document.removeEventListener('keydown', this.onKey); }
}

let app = null;
export function mount(host, ctx) {
  if (!app || app.host !== host) { if (app) app.destroy(); app = new App(host, ctx); }
  app.ctx = ctx;
  return app.route();
}
export function leave() { if (app) { app.stopGame(); app.dropViewer(); app.view = null; } }
