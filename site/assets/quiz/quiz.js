// Unizy Quiz (dashboard → Quiz): quick games built from the student's own modules, for every course except medicine
// and dentistry (they get Anatomy). Each topic's flashcards are a "set" (a topic without its own cards yet uses its
// quick-recall questions), and every module also has a "whole module" set that mixes all its topics.
// Sets: /dashboard/quiz. A set: /dashboard/quiz/<CODE>/<topic position|all>. Modes (…/<mode>):
//   Learn  — three rounds: read the cards, pick the answer, then pick the prompt for an answer
//   Test   — pick the right answer out of four for every card, against the clock (+5 s a wrong pick), leaderboard
//   Match  — pair prompts with their answers, a few at a time, against the clock (+2 s a wrong pair), leaderboard
//   Browse — every card in the set, front and back
// Opened by dashboard.js, which passes `host` and ctx { rest, rpc, mods, modCol, uni, nav, best, track, addToDeck }.

const PEN = { test: 5000, match: 2000 };
const MIN = 4;    // a set needs four cards: one right answer and three wrong ones
const CAP = 20;   // the most cards in one game; bigger sets (and whole modules) draw 20 at random
const PAIRS = 4;  // pairs on the board at once in Match
const enc = encodeURIComponent;
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const txt = (s) => esc(String(s == null ? '' : s).trim()).replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/\n+/g, '<br>');
const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const fmt = (ms) => { const s = Math.max(0, ms) / 1000; return s < 60 ? s.toFixed(1) + 's' : Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0'); };
const store = {
  get() { try { return JSON.parse(localStorage.getItem('unizy:quiz') || '{}') || {}; } catch (e) { return {}; } },
  set(v) { try { localStorage.setItem('unizy:quiz', JSON.stringify(v)); } catch (e) { /* ignore */ } }
};
// a flashcard's optional diagram (an SVG) is shown as an <img> data URI, so nothing inside it can run
const dia = (svg) => { svg = String(svg || '').trim(); return /^<svg[\s>]/i.test(svg) && svg.length < 30000 ? '<img class="qz-dia" alt="Diagram for this card" src="data:image/svg+xml;charset=utf-8,' + enc(svg) + '">' : ''; };
const MODES = {
  learn: ['Learn', 'Three rounds: read, pick the answer, then pick the question'],
  test: ['Test', 'Pick the right answer against the clock · leaderboard'],
  match: ['Match', 'Pair every prompt with its answer · leaderboard'],
  browse: ['Browse', 'Every card in this set, front and back']
};

class App {
  constructor(host, ctx) {
    this.host = host; this.ctx = ctx; this.timers = []; this.cache = {}; this.view = null;
    this.host.classList.add('qz');
    this.onKey = (e) => this.key(e);
    document.addEventListener('keydown', this.onKey);
  }
  rest(path) { return this.ctx.rest(path); }

  // ---------- routing ----------
  async route() {
    const m = /^\/dashboard\/quiz\/?([A-Za-z0-9]+)?\/?(all|\d+)?\/?(learn|test|match|browse)?/.exec(location.pathname);
    const code = m && m[1], tp = m && m[2], mode = m && m[3];
    if (code && tp != null) {
      if (!(this.set && this.set.id === code + ':' + tp)) {
        if (this.view !== 'lobby' && this.view !== 'play') this.busy('Loading the cards…');
        let set;
        try { set = await this.loadSet(code, tp); } catch (e) { this.fail(e); return; }
        if (!this.still(code, tp)) return;
        this.set = set;
      }
      const set = this.set;
      if (mode) { if (!(this.game && this.game.set === set && this.game.mode === mode && this.view === 'play')) this.start(mode); }
      else if (this.view !== 'lobby') this.lobby(set);
      return;
    }
    this.set = null;
    if (this.view !== 'picker' || this.modsKey !== this.keyOfMods()) this.picker();
  }
  still(code, tp) { const m = /^\/dashboard\/quiz\/([A-Za-z0-9]+)\/(all|\d+)/.exec(location.pathname); return !!m && m[1] === code && m[2] === tp; }
  busy(msg) { this.stopGame(); this.view = 'busy'; this.host.innerHTML = '<p class="mk-busy qz-busy"><span class="spin"></span>' + esc(msg) + '</p>'; }
  fail(e) { this.stopGame(); this.view = 'error'; this.host.innerHTML = '<div class="qz-msg"><p>' + esc((e && e.message) || 'Couldn’t load that.') + '</p><p><a class="btn" href="/dashboard/quiz">Back to all topics</a></p></div>'; }
  stopGame() { this.game = null; this.timers.forEach(clearInterval); this.timers = []; }
  keyOfMods() { return (this.ctx.mods || []).map((m) => m.code).join(','); }
  colours(code) { const c = (this.ctx.modCol && this.ctx.modCol(code)) || ['#0F8B7E', '#E0F3EF', '#0B5F56']; return '--mc:' + c[0] + ';--mt:' + c[1] + ';--mx:' + c[2]; }

  // ---------- data ----------
  async loadCounts(codes) {
    const rows = await this.rest('quiz_topic_counts?code=in.(' + codes.map(enc).join(',') + ')&select=code,topic_pos,title,cards,recall&order=code.asc,topic_pos.asc');
    const by = {};
    (rows || []).forEach((r) => { (by[r.code] = by[r.code] || []).push({ tp: r.topic_pos, title: r.title, n: r.cards || r.recall || 0 }); });
    return by;
  }
  loadModule(code) {
    if (this.cache[code]) return this.cache[code];
    const p = Promise.all([
      this.rest('module_topics?code=eq.' + enc(code) + '&select=position,title,summary&order=position.asc'),
      this.rest('module_flashcards?code=eq.' + enc(code) + '&select=id,topic_pos,front,back,diagram&order=topic_pos.asc,position.asc'),
      this.rest('module_questions?code=eq.' + enc(code) + '&tier=eq.foundation&kind=eq.recall&select=id,topic_pos,question,answer&order=position.asc')
    ]).then(([topics, fc, rq]) => {
      topics = topics || []; const cardsBy = {};
      topics.forEach((t) => {
        const own = (fc || []).filter((c) => c.topic_pos === t.position && c.front && c.back)
          .map((c) => ({ k: 'c' + c.id, f: c.front, b: c.back, d: c.diagram || '', tp: t.position }));
        cardsBy[t.position] = own.length ? own : (rq || []).filter((q) => q.topic_pos === t.position && q.question && q.answer)
          .map((q) => ({ k: 'q' + q.id, f: q.question, b: q.answer, d: '', tp: t.position, rec: true }));
      });
      return { topics, cardsBy, all: topics.flatMap((t) => cardsBy[t.position] || []) };
    });
    this.cache[code] = p; p.catch(() => { delete this.cache[code]; });
    return p;
  }
  async loadSet(code, tp) {
    const mod = (this.ctx.mods || []).find((m) => m.code === code) || { code, title: code };
    const data = await this.loadModule(code);
    if (!data.topics.length) throw new Error('This module’s topics haven’t been written yet. Try another module.');
    let cards, title, blurb, label;
    if (tp === 'all') {
      cards = data.all; title = 'Whole module'; label = 'All topics';
      blurb = 'Cards from all ' + data.topics.length + ' topics of ' + mod.title + ', mixed together. Each game draws ' + CAP + ' at random.';
    } else {
      const t = data.topics.find((x) => x.position === +tp);
      if (!t) throw new Error('That topic isn’t in this module.');
      cards = data.cardsBy[t.position] || []; title = t.title; blurb = t.summary || ''; label = 'Topic ' + (t.position + 1);
    }
    return { id: code + ':' + tp, code, tp, mod, title, blurb, label, cards, pool: data.all, rec: cards.some((c) => c.rec) };
  }

  // ---------- all sets ----------
  async picker() {
    this.stopGame(); this.view = 'picker'; this.modsKey = this.keyOfMods();
    const mods = this.ctx.mods || [];
    const head = '<header class="qz-head"><p class="qz-kick">Quiz · your modules</p><h1>Know every topic cold.</h1>' +
      '<p class="qz-sub">Every topic of your modules as a quick game. Learn a set in three rounds, then race the clock in Test or Match against other students on the same module.</p></header>';
    if (!mods.length) {
      this.host.innerHTML = '<div class="qz-pick">' + head + '<div class="qz-msg"><p>Add your modules and every topic turns into a game here.</p><p><a class="btn primary" href="/dashboard/practice">Add your modules</a></p></div></div>';
      return;
    }
    if (!this.counts || this.countsKey !== this.modsKey) {
      this.host.innerHTML = '<div class="qz-pick">' + head + '<p class="mk-busy"><span class="spin"></span>Loading your topics…</p></div>';
      try { this.counts = await this.loadCounts(mods.map((m) => m.code)); this.countsKey = this.modsKey; } catch (e) { if (this.view === 'picker') this.fail(e); return; }
      if (this.view !== 'picker') return;
    }
    const loc = store.get(), prog = loc.prog || {}, best = Object.assign({}, loc.best || {}, this.ctx.best || {});
    let h = head;
    for (const m of mods) {
      const ts = this.counts[m.code] || [];
      const total = ts.reduce((a, t) => a + t.n, 0);
      h += '<section class="qz-mod" style="' + this.colours(m.code) + '"><h2><span class="qz-code">' + esc(m.code) + '</span>' + esc(m.title || m.code) + '</h2>';
      if (!ts.length) { h += '<p class="qz-note">This module’s pack is still being written, so its games aren’t ready yet. Check back soon.</p></section>'; continue; }
      h += '<div class="qz-grid">';
      h += this.cardHtml(m.code, 'all', 'Whole module', Math.min(total, CAP) + ' cards from all ' + ts.length + ' topics, mixed', total >= MIN, prog[m.code + ':all'], best[m.code + ':all/test'], 'All');
      for (const t of ts) h += this.cardHtml(m.code, String(t.tp), t.title, t.n >= MIN ? t.n + ' cards' : 'Cards being written', t.n >= MIN, prog[m.code + ':' + t.tp], best[m.code + ':' + t.tp + '/test'], String(t.tp + 1));
      h += '</div></section>';
    }
    this.host.innerHTML = '<div class="qz-pick">' + h + '</div>';
  }
  cardHtml(code, tp, title, desc, on, pr, best, big) {
    const k = pr ? pr.k : 0, n = pr ? pr.n : 0;
    const inner = '<span class="qz-thumb' + (tp === 'all' ? ' qz-tall' : '') + '"><b>' + esc(big) + '</b><small>' + (tp === 'all' ? 'topics' : 'topic') + '</small></span>' +
      '<span class="qz-cbody"><b class="qz-ct">' + esc(title) + '</b><span class="qz-cdesc">' + esc(desc) + '</span>' +
      (on ? '<span class="qz-cmeta"><span class="qz-know" style="--k:' + (n ? (k / n).toFixed(3) : 0) + '"><i></i>' + (n ? k + '/' + n + ' known' : 'Not started') + '</span>' + (best ? '<span class="qz-best">Best ' + fmt(best) + '</span>' : '') + '</span>' : '') + '</span>';
    return on ? '<a class="qz-card" href="/dashboard/quiz/' + enc(code) + '/' + tp + '">' + inner + '</a>' : '<div class="qz-card off" aria-disabled="true">' + inner + '</div>';
  }

  // ---------- one set: modes, cards, leaderboards ----------
  lobby(set) {
    this.stopGame(); this.view = 'lobby';
    const kn = (store.get().known || {})[set.code] || {};
    const ok = set.cards.length >= MIN;
    this.host.innerHTML = '<div class="qz-lobby" style="' + this.colours(set.code) + '">' +
      '<div class="qz-hero"><a class="qz-back" href="/dashboard/quiz">← All topics</a><p class="qz-kick">' + esc(set.code) + ' · ' + esc(set.label) + '</p><h1>' + esc(set.title) + '</h1>' +
      (set.blurb ? '<p class="qz-blurb">' + esc(set.blurb) + '</p>' : '') +
      '<p class="qz-count">' + set.cards.length + ' card' + (set.cards.length === 1 ? '' : 's') + (set.rec ? ' · from quick-recall questions until this topic’s own flashcards are written' : '') + '</p>' +
      (ok ? '<div class="qz-modes">' + Object.keys(MODES).map((k, i) => '<button type="button" class="qz-mode qz-m' + i + '" data-mode="' + k + '"><b>' + MODES[k][0] + '</b><small>' + MODES[k][1] + '</small></button>').join('') + '</div>'
        : '<p class="qz-note">This set needs at least ' + MIN + ' cards before it can be played.</p>') + '</div>' +
      '<aside class="qz-boards"><div class="qz-board" id="qz-b-test"><h2>Test leaderboard</h2><p class="qz-note">Loading…</p></div><div class="qz-board" id="qz-b-match"><h2>Match leaderboard</h2><p class="qz-note">Loading…</p></div></aside>' +
      '<section class="qz-inset"><h2>In this set <span>' + set.cards.length + '</span></h2><ol class="qz-list">' +
      set.cards.slice(0, 30).map((c) => '<li><span>' + txt(c.f) + '</span>' + (kn[c.k] >= 1 ? '<i class="qz-tick" title="Known">✓</i>' : '') + '</li>').join('') + '</ol>' +
      (set.cards.length > 30 ? '<p class="qz-note">and ' + (set.cards.length - 30) + ' more. Browse shows them all.</p>' : '') + '</section></div>';
    const modes = this.host.querySelector('.qz-modes');
    if (modes) modes.onclick = (e) => { const b = e.target.closest('[data-mode]'); if (b) this.ctx.nav('/dashboard/quiz/' + enc(set.code) + '/' + set.tp + '/' + b.getAttribute('data-mode')); };
    for (const mode of ['test', 'match']) this.loadBoard(set, mode).then((b) => { const el = this.host.querySelector('#qz-b-' + mode); if (el && this.view === 'lobby' && this.set === set) el.innerHTML = this.boardRows(b, set, mode, 'h2'); });
  }

  // ---------- a game ----------
  start(mode) {
    const set = this.set;
    if (!set || set.cards.length < MIN) { if (set) this.lobby(set); return; }
    const deck = mode === 'browse' ? set.cards.slice() : (set.cards.length > CAP ? shuffle(set.cards).slice(0, CAP) : set.cards.slice());
    let rounds;
    if (mode === 'learn') rounds = [
      { kind: 'read', label: 'Round 1 · Read', tip: 'Read each card, then Next. Enter works too.' },
      { kind: 'pick', label: 'Round 2 · Pick the answer', tip: 'Shuffled. Choose the right answer: tap it or press 1 to 4.' },
      { kind: 'rev', label: 'Round 3 · Pick the question', tip: 'The other way round: which prompt does this answer?' }];
    else if (mode === 'test') rounds = [{ kind: 'test', label: 'Test', tip: 'Wrong pick +5s · keys 1 to 4' }];
    else if (mode === 'match') rounds = [{ kind: 'match', label: 'Match', tip: 'Tap a prompt, then its answer · wrong pair +2s' }];
    else rounds = [{ kind: 'browse', label: 'Browse' }];
    this.game = { set, mode, deck, rounds, ri: 0, stats: { picks: 0, ok: 0, miss: 0, streak: 0, best: 0 }, slips: {}, t0: 0 };
    if (this.ctx.track) this.ctx.track('quiz_' + mode);
    this.playView();
    if (mode === 'test' || mode === 'match') this.loadBoard(set, mode).then((b) => { if (this.game && this.game.mode === mode && this.game.set === set) { this.game.board = b; this.paintLive(); } });
    if (mode === 'browse') this.browse(); else this.beginRound();
  }
  playView() {
    const g = this.game, set = g.set; this.view = 'play';
    const timed = g.mode === 'test' || g.mode === 'match';
    this.host.innerHTML = '<div class="qz-play qz-' + g.mode + '" style="' + this.colours(set.code) + '">' +
      '<div class="qz-hud"><a class="qz-quit" href="/dashboard/quiz/' + enc(set.code) + '/' + set.tp + '" aria-label="Leave">✕</a><span class="qz-crumb" id="qz-crumb"></span><span class="qz-segs" id="qz-segs"></span><span class="qz-clock" id="qz-clock"></span></div>' +
      '<div class="qz-arena"><div class="qz-main" id="qz-main" aria-live="polite"></div>' + (timed ? '<aside class="qz-live" id="qz-live"></aside>' : '') + '</div>' +
      '<div class="qz-over" id="qz-over" hidden></div></div>';
    this.host.querySelector('#qz-main').onclick = (e) => this.click(e);
    this.timers.push(setInterval(() => this.tick(), 100));
  }
  beginRound() {
    const g = this.game, r = g.round = g.rounds[g.ri];
    g.queue = r.kind === 'read' ? g.deck.slice() : shuffle(g.deck); g.pos = 0;
    if (g.ri === 0) g.t0 = performance.now();
    if (r.kind === 'match') {
      const n = g.queue.length, boards = Math.max(1, Math.round(n / PAIRS)), out = [];
      for (let b = 0, i = 0; b < boards; b++) { const size = Math.floor(n / boards) + (b < n % boards ? 1 : 0); out.push(g.queue.slice(i, i + size)); i += size; }
      g.boards = out; g.bi = 0; g.matched = 0;
      return this.matchBoard();
    }
    this.next();
  }
  next() {
    const g = this.game; if (!g) return;
    if (g.pos >= g.queue.length) return this.endRound();
    const card = g.queue[g.pos], r = g.round;
    g.w = { card, missed: 0, out: new Set(), done: false };
    if (r.kind === 'pick' || r.kind === 'test') g.w.opts = this.options(card, 'b');
    else if (r.kind === 'rev') g.w.opts = this.options(card, 'f');
    this.paint();
  }
  // the right card plus three others from the same topic (then the rest of the module), with no two the same
  options(card, field) {
    const pool = this.game.set.pool;
    const same = shuffle(pool.filter((c) => c.tp === card.tp && c.k !== card.k)), other = shuffle(pool.filter((c) => c.tp !== card.tp));
    const out = [card], seen = new Set([norm(card[field])]);
    for (const c of same.concat(other)) { const t = norm(c[field]); if (!t || seen.has(t)) continue; seen.add(t); out.push(c); if (out.length === 4) break; }
    return shuffle(out);
  }
  paint() {
    const g = this.game, r = g.round, w = g.w, c = w.card, n = g.queue.length;
    this.hud(r.label, g.pos, n);
    const main = this.host.querySelector('#qz-main'); if (!main) return;
    const meta = this.metaHtml(r.kind === 'read' ? 'Card' : 'Question', Math.min(g.pos + 1, n), n, r.tip);
    if (r.kind === 'read') {
      main.innerHTML = meta + '<div class="qz-cardv"><p class="qz-ask"><small>Prompt</small></p><div class="qz-q">' + txt(c.f) + '</div><div class="qz-a"><small>Answer</small>' + txt(c.b) + dia(c.d) + '</div></div>' +
        '<div class="qz-btns"><button type="button" class="qz-btn qz-go" data-a="next">Next <kbd>Enter</kbd></button></div>';
      return;
    }
    const rev = r.kind === 'rev', field = rev ? 'f' : 'b';
    main.innerHTML = meta + '<p class="qz-ask"><small>' + (rev ? 'Which prompt does this answer?' : 'Pick the answer') + '</small></p>' +
      '<div class="qz-q' + (rev ? ' qz-qrev' : '') + '" id="qz-q">' + txt(rev ? c.b : c.f) + '</div>' +
      '<ol class="qz-opts' + (rev ? ' qz-short' : '') + '">' + w.opts.map((o, i) => '<li><button type="button" data-o="' + i + '"><kbd>' + (i + 1) + '</kbd><span>' + txt(o[field]) + '</span></button></li>').join('') + '</ol>' +
      '<p class="qz-cue" id="qz-cue"></p><div class="qz-btns" id="qz-btns"></div>';
  }
  metaHtml(what, i, n, tip) {
    const s = this.game.stats, acc = s.picks ? Math.round(100 * s.ok / s.picks) : 100;
    return '<div class="qz-meta"><span>' + what + ' ' + i + ' / ' + n + '</span>' + (this.game.round.kind === 'read' || this.game.round.kind === 'browse' ? '' : '<span>' + (s.miss ? s.miss + ' miss' + (s.miss > 1 ? 'es' : '') : 'No misses') + '</span><span>' + acc + '%</span>' + (s.streak > 2 ? '<span class="qz-streak">' + s.streak + ' in a row</span>' : '')) + (tip ? '<span class="qz-tip">' + esc(tip) + '</span>' : '') + '</div>';
  }
  hud(label, done, n) {
    const g = this.game, $ = (id) => this.host.querySelector('#' + id);
    const crumb = $('qz-crumb'); if (crumb) crumb.textContent = g.set.code + ' · ' + label;
    const segs = $('qz-segs'); if (segs) segs.innerHTML = n > 40 ? '' : Array.from({ length: n }, (_, i) => '<i class="' + (i < done ? 'd' : i === done ? 'c' : '') + '"></i>').join('');
  }

  // ---------- picking ----------
  click(e) {
    const g = this.game; if (!g) return;
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-o')) return this.pick(+b.getAttribute('data-o'));
    if (b.hasAttribute('data-l')) return this.matchTap('l', b.getAttribute('data-l'));
    if (b.hasAttribute('data-r')) return this.matchTap('r', b.getAttribute('data-r'));
    const a = b.getAttribute('data-a');
    if (a === 'next') this.advance();
  }
  pick(i) {
    const g = this.game; if (!g || g.lock || g.paused || g.over) return;
    const r = g.round, w = g.w; if (!w || !w.opts || w.done || w.out.has(i)) return;
    const o = w.opts[i]; if (!o) return;
    const btn = this.host.querySelector('[data-o="' + i + '"]');
    g.stats.picks++;
    if (o.k === w.card.k) {
      g.stats.ok++; w.done = true;
      const clean = !w.missed;
      if (clean) { g.stats.streak++; g.stats.best = Math.max(g.stats.best, g.stats.streak); }
      this.remember(w.card, clean);
      if (btn) btn.classList.add('ok');
      g.lock = true;
      setTimeout(() => { if (this.game !== g) return; g.lock = false; this.advance(); }, clean ? 360 : 650);
      return;
    }
    g.stats.miss++; g.stats.streak = 0; w.missed++; w.out.add(i); this.slip(w.card);
    if (btn) { btn.classList.add('no'); btn.disabled = true; }
    this.shake();
    const cue = this.host.querySelector('#qz-cue'), meta = this.host.querySelector('.qz-meta');
    if (meta) meta.outerHTML = this.metaHtml('Question', g.pos + 1, g.queue.length, r.tip);
    if (r.kind === 'test') { if (cue) cue.textContent = '+5s. Try another one.'; return; }
    // learning rounds: show the right one, say what the wrong one was, and wait for Next
    w.done = true; this.remember(w.card, false);
    const ri = w.opts.findIndex((x) => x.k === w.card.k), rb = this.host.querySelector('[data-o="' + ri + '"]');
    if (rb) rb.classList.add('ok', 'show');
    this.host.querySelectorAll('.qz-opts button').forEach((x) => { x.disabled = true; });
    if (cue) cue.innerHTML = r.kind === 'rev' ? 'Not that one. The highlighted prompt is the one this answers.' : 'Not that one: it answers “' + esc(o.f.length > 110 ? o.f.slice(0, 107) + '…' : o.f) + '”';
    const bt = this.host.querySelector('#qz-btns'); if (bt) bt.innerHTML = '<button type="button" class="qz-btn qz-go" data-a="next">Next <kbd>Enter</kbd></button>';
  }
  advance() {
    const g = this.game; if (!g || g.paused || g.over) return;
    if (g.round.kind === 'match' || g.round.kind === 'browse') return;
    if (g.round.kind !== 'read' && g.w && !g.w.done) return;
    g.pos++; this.next();
  }
  slip(c) { const g = this.game; g.slips[c.k] = (g.slips[c.k] || 0) + 1; }
  shake() { const el = this.host.querySelector('#qz-q'); if (!el) return; el.classList.remove('bad'); void el.offsetWidth; el.classList.add('bad'); }
  remember(c, clean) {
    const st = store.get(); st.known = st.known || {}; const k = st.known[this.game.set.code] = st.known[this.game.set.code] || {};
    k[c.k] = clean ? Math.min(3, (k[c.k] || 0) + 1) : 0; store.set(st);
  }

  // ---------- match ----------
  matchBoard() {
    const g = this.game, cards = g.boards[g.bi];
    g.m = { cards, sel: null, done: new Set(), wrong: {} };
    const n = g.deck.length;
    this.hud(this.matchLabel(), g.matched, n);
    const main = this.host.querySelector('#qz-main'); if (!main) return;
    const s = g.stats;
    main.innerHTML = '<div class="qz-meta"><span>Matched ' + g.matched + ' / ' + n + '</span><span>' + (s.miss ? s.miss + ' wrong pair' + (s.miss > 1 ? 's' : '') : 'No misses') + '</span><span class="qz-tip">' + esc(g.round.tip) + '</span></div>' +
      '<div class="qz-match"><div class="qz-col"><p class="qz-ask"><small>Prompts</small></p>' + shuffle(cards).map((c) => '<button type="button" class="qz-tile qz-tl" data-l="' + esc(c.k) + '">' + txt(c.f) + '</button>').join('') + '</div>' +
      '<div class="qz-col"><p class="qz-ask"><small>Answers</small></p>' + shuffle(cards).map((c) => '<button type="button" class="qz-tile qz-tr" data-r="' + esc(c.k) + '">' + txt(c.b) + '</button>').join('') + '</div></div>';
  }
  matchLabel() { const g = this.game; return 'Match' + (g.boards.length > 1 ? ' ' + (g.bi + 1) + '/' + g.boards.length : ''); }
  matchTap(side, k) {
    const g = this.game; if (!g || g.over || g.paused || !g.m || g.lock) return;
    const m = g.m; if (m.done.has(k)) return;
    const el = (s, key) => this.host.querySelector('[data-' + s + '="' + (window.CSS && CSS.escape ? CSS.escape(key) : key) + '"]');
    if (!m.sel || m.sel.side === side) {
      if (m.sel) { const p = el(m.sel.side, m.sel.k); if (p) p.classList.remove('sel'); }
      if (m.sel && m.sel.side === side && m.sel.k === k) { m.sel = null; return; }
      m.sel = { side, k }; const b = el(side, k); if (b) b.classList.add('sel'); return;
    }
    const a = m.sel; m.sel = null;
    const ea = el(a.side, a.k), eb = el(side, k);
    g.stats.picks++;
    const lk = a.side === 'l' ? a.k : k; const card = m.cards.find((c) => c.k === lk);
    if (a.k === k) {
      g.stats.ok++; m.done.add(k); g.matched++;
      const clean = !m.wrong[k];
      if (clean) { g.stats.streak++; g.stats.best = Math.max(g.stats.best, g.stats.streak); }
      if (card) this.remember(card, clean);
      [ea, eb].forEach((x) => { if (x) { x.classList.remove('sel'); x.classList.add('ok'); x.disabled = true; } });
      this.hud(this.matchLabel(), g.matched, g.deck.length);
      const meta = this.host.querySelector('.qz-meta span'); if (meta) meta.textContent = 'Matched ' + g.matched + ' / ' + g.deck.length;
      if (m.done.size === m.cards.length) {
        g.lock = true;
        setTimeout(() => { if (this.game !== g) return; g.lock = false; if (g.bi < g.boards.length - 1) { g.bi++; this.matchBoard(); } else this.finish(); }, 420);
      }
      return;
    }
    g.stats.miss++; g.stats.streak = 0; m.wrong[lk] = 1; if (card) { this.slip(card); }
    [ea, eb].forEach((x) => { if (x) { x.classList.remove('sel'); x.classList.remove('no'); void x.offsetWidth; x.classList.add('no'); } });
    const sp = this.host.querySelectorAll('.qz-meta span')[1]; if (sp) sp.textContent = g.stats.miss + ' wrong pair' + (g.stats.miss > 1 ? 's' : '');
  }

  // ---------- browse ----------
  browse() {
    const g = this.game, set = g.set, kn = (store.get().known || {})[set.code] || {};
    this.hud('Browse', 0, 0);
    const main = this.host.querySelector('#qz-main');
    main.innerHTML = '<div class="qz-meta"><span>' + set.cards.length + ' cards</span><span class="qz-tip">Read through, then try Learn or Test</span></div><ol class="qz-browse">' +
      set.cards.map((c) => '<li><div class="qz-bq">' + txt(c.f) + (kn[c.k] >= 1 ? ' <i class="qz-tick" title="Known">✓</i>' : '') + '</div><div class="qz-ba">' + txt(c.b) + dia(c.d) + '</div></li>').join('') + '</ol>' +
      '<div class="qz-btns"><a class="qz-btn qz-go" href="/dashboard/quiz/' + enc(set.code) + '/' + set.tp + '/learn">Learn this set</a><a class="qz-btn line" href="/dashboard/quiz/' + enc(set.code) + '/' + set.tp + '/test">Test</a></div>';
  }

  // ---------- clock, live board ----------
  tick() {
    const g = this.game; if (!g || this.view !== 'play') return;
    const c = this.host.querySelector('#qz-clock'); if (!c) return;
    if (g.mode === 'browse' || !g.t0) { c.textContent = ''; return; }
    const ms = g.over ? g.endMs : performance.now() - g.t0;
    const pen = PEN[g.mode] ? g.stats.miss * PEN[g.mode] : 0;
    c.innerHTML = fmt(ms) + (pen ? '<small> +' + Math.round(pen / 1000) + 's</small>' : '');
    if (PEN[g.mode] && !g.over) this.paintLive();
  }
  paintLive() {
    const g = this.game, el = this.host.querySelector('#qz-live'); if (!el || !g) return;
    const rows = ((g.board && g.board.rows) || []).filter((r) => !r.me).slice(0, 7);
    const started = g.mode === 'match' ? g.matched > 0 : g.pos > 0;
    const now = g.t0 ? (performance.now() - g.t0) + g.stats.miss * PEN[g.mode] : 0;
    let h = '<p class="qz-lh"><i></i>Live board</p><ol>', placed = false, rank = 1;
    for (const r of rows) {
      if (!placed && now < r.score) { h += '<li class="me"><span>' + rank + '</span><b>You</b><em>' + (started ? fmt(now) : 'starting') + '</em></li>'; placed = true; rank++; }
      h += '<li><span>' + rank + '</span><b>' + esc(r.name) + '</b><em>' + fmt(r.score) + '</em></li>'; rank++;
    }
    if (!placed) h += '<li class="me"><span>' + rank + '</span><b>You</b><em>' + (started ? fmt(now) : 'starting') + '</em></li>';
    h += '</ol>';
    if (!rows.length) h += '<p class="qz-note">' + (g.board && g.board.off ? 'Your time is saved on this device.' : 'No times yet. Set the first one.') + '</p>';
    el.innerHTML = h;
  }

  // ---------- end of a round / game ----------
  endRound() {
    const g = this.game;
    if (g.ri < g.rounds.length - 1) {
      const nx = g.rounds[g.ri + 1]; g.paused = true;
      this.overlay('<p class="qz-kick">' + esc(g.set.title) + ' · Learn</p><h2>Round ' + (g.ri + 1) + ' done.</h2><p>' +
        (nx.kind === 'pick' ? 'Next: the cards are shuffled and you pick each answer out of four.' : 'Next: the other way round. You see an answer and pick the prompt it belongs to.') + '</p>' +
        '<div class="qz-rbtns"><button type="button" class="qz-btn qz-go">Continue <kbd>Enter</kbd></button></div>', () => { g.paused = false; g.ri++; this.beginRound(); });
      return;
    }
    this.finish();
  }
  async finish() {
    const g = this.game; if (!g || g.over) return;
    g.over = true; g.endMs = performance.now() - g.t0;
    const s = g.stats, set = g.set, n = g.deck.length, timed = !!PEN[g.mode];
    const acc = s.picks ? Math.round(100 * s.ok / s.picks) : 100;
    const score = g.endMs + (timed ? s.miss * PEN[g.mode] : 0);
    const look = Object.entries(g.slips).sort((a, b) => b[1] - a[1]).map(([k]) => set.pool.find((c) => c.k === k)).filter(Boolean);
    // progress on this set, for the topic cards
    const loc = store.get(), kn = (loc.known || {})[set.code] || {};
    loc.prog = loc.prog || {}; loc.prog[set.id] = { k: set.cards.filter((c) => kn[c.k] >= 1).length, n: set.cards.length };
    let pbLine = '', boardHtml = '';
    if (timed) {
      const key = set.id + '/' + g.mode; loc.best = loc.best || {};
      const prevLocal = loc.best[key];
      if (!prevLocal || score < prevLocal) loc.best[key] = Math.round(score);
      store.set(loc);
      let res = null;
      try { res = await this.ctx.rpc('quiz_submit', { p_set: set.id, p_mode: g.mode, p_cards: n, p_ms: Math.round(g.endMs), p_misses: s.miss, p_uni: this.ctx.uni || '' }); } catch (e) { res = null; }
      if (this.game !== g) return;
      if (res && res.board) { g.board = res.board; if (this.ctx.best) this.ctx.best[key] = res.best; }
      const pb = res ? res.pb : (!prevLocal || score < prevLocal), prev = res ? res.prev : prevLocal;
      pbLine = pb ? (prev ? '<p class="qz-pb">New personal best, ' + fmt(prev - score) + ' faster than before.</p>' : '<p class="qz-pb">First time on the board.</p>') : (prev ? '<p class="qz-note">Your best: ' + fmt(Math.min(prev, score)) + '</p>' : '');
      boardHtml = '<div class="qz-board qz-rboard">' + this.boardRows(res && res.board ? res.board : (g.board && !g.board.off ? g.board : null), set, g.mode, 'h3') + '</div>';
    } else store.set(loc);
    const title = !s.miss ? 'Clean sweep.' : acc >= 85 ? 'Nicely done.' : acc >= 65 ? 'Good run.' : 'Keep going.';
    const nextMode = g.mode === 'learn' ? ['test', 'Next: Test'] : g.mode === 'test' ? ['match', 'Next: Match'] : ['test', 'Next: Test'];
    const deckBtn = look.length && this.ctx.addToDeck ? '<button type="button" class="qz-link" data-r="deck">Add ' + (look.length === 1 ? 'it' : 'these ' + look.length) + ' to my flashcard deck</button>' : '';
    this.overlay('<p class="qz-kick">' + esc(set.code) + ' · ' + esc(set.title) + ' · ' + esc(MODES[g.mode][0]) + '</p><h2>' + title + '</h2>' +
      '<div class="qz-stats"><div><b>' + n + '</b><span>Cards</span></div><div><b>' + fmt(timed ? score : g.endMs) + '</b><span>' + (timed ? 'Score' : 'Time') + '</span></div><div><b>' + acc + '%</b><span>Accuracy</span></div><div><b>' + s.best + '</b><span>Best streak</span></div></div>' +
      (timed ? '<p class="qz-calc">Your score ' + fmt(score) + ' (' + fmt(g.endMs) + (s.miss ? ' + ' + (s.miss * PEN[g.mode] / 1000) + 's for ' + s.miss + ' wrong ' + (g.mode === 'match' ? 'pair' : 'pick') + (s.miss > 1 ? 's' : '') : '') + ')</p>' : '') +
      pbLine +
      (look.length ? '<div class="qz-look"><b>Worth another look:</b><ul>' + look.slice(0, 5).map((c) => '<li>' + txt(c.f) + '</li>').join('') + '</ul>' + deckBtn + '</div>' : '<p class="qz-can">You got every card in this set right first time.</p>') +
      boardHtml +
      '<div class="qz-rbtns"><button type="button" class="qz-btn qz-go" data-r="' + nextMode[0] + '">' + nextMode[1] + '</button><button type="button" class="qz-btn line" data-r="again">Play again</button><a class="qz-btn line" href="/dashboard/quiz">All topics</a></div>', null, true);
    this.host.querySelector('#qz-over').onclick = (e) => {
      const b = e.target.closest('[data-r]'); if (!b) return; const r = b.getAttribute('data-r');
      if (r === 'deck') { b.disabled = true; b.textContent = 'Adding…'; Promise.resolve(this.ctx.addToDeck(set.code, look)).then(() => { b.textContent = 'Added to your flashcard deck ✓'; }).catch(() => { b.disabled = false; b.textContent = 'Couldn’t add them. Try again'; }); return; }
      if (r === 'again' || r === g.mode) this.start(g.mode); else this.ctx.nav('/dashboard/quiz/' + enc(set.code) + '/' + set.tp + '/' + r);
    };
  }
  overlay(html, onGo, final) {
    const o = this.host.querySelector('#qz-over'); if (!o) return;
    o.hidden = false;
    o.innerHTML = '<div class="qz-res' + (final ? ' qz-final' : '') + '" role="dialog" aria-modal="true">' + html + '</div>';
    const go = o.querySelector('.qz-go');
    if (onGo && go) go.onclick = () => { o.hidden = true; o.innerHTML = ''; onGo(); };
    if (go) setTimeout(() => go.focus({ preventScroll: true }), 50);
  }

  // ---------- keys ----------
  key(e) {
    const g = this.game; if (!g || this.view !== 'play') return;
    if (e.target && e.target.closest && e.target.closest('input,textarea,select')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape') { if (g.paused && !g.over) return; e.preventDefault(); this.ctx.nav('/dashboard/quiz/' + enc(g.set.code) + '/' + g.set.tp); return; }
    if (g.paused || g.over) { if (e.key === 'Enter') { const b = this.host.querySelector('#qz-over .qz-go'); if (b && document.activeElement !== b) { e.preventDefault(); b.click(); } } return; }
    const k = g.round && g.round.kind;
    if (/^[1-4]$/.test(e.key) && (k === 'pick' || k === 'rev' || k === 'test')) { e.preventDefault(); this.pick(+e.key - 1); return; }
    if ((e.key === 'Enter' || e.key === 'ArrowRight') && (k === 'read' || (g.w && g.w.done && k !== 'test'))) {
      if (document.activeElement && document.activeElement.closest && document.activeElement.closest('#qz-main button[data-o]')) return;
      e.preventDefault(); this.advance();
    }
  }

  // ---------- leaderboards ----------
  async loadBoard(set, mode) {
    try { const b = await this.ctx.rpc('quiz_board', { p_set: set.id, p_mode: mode }); return b || { rows: [] }; } catch (e) { return { rows: [], off: true }; }
  }
  boardRows(b, set, mode, tag) {
    const name = MODES[mode][0], mine = ((store.get().best) || {})[set.id + '/' + mode];
    const h0 = '<' + tag + '>' + name + ' leaderboard' + (b && !b.off ? ' <small>' + (b.total || 0) + ' student' + (b.total === 1 ? '' : 's') + '</small>' : '') + '</' + tag + '>';
    if (!b || b.off) return h0 + '<p class="qz-note">The leaderboard is switching on soon.' + (mine ? ' Your best on this device: <b>' + fmt(mine) + '</b>.' : '') + '</p>';
    if (!b.rows.length) return h0 + '<p class="qz-note">No times yet. Play ' + name + ' to set the first one.</p>';
    let h = h0 + '<ol>' + b.rows.map((r) => '<li' + (r.me ? ' class="me"' : '') + '><span>' + r.rank + '</span><b>' + esc(r.me ? r.name + ' (you)' : r.name) + '</b><em>' + fmt(r.score) + '</em></li>').join('') + '</ol>';
    if (b.mine && !b.rows.some((r) => r.me)) h += '<ol class="qz-mine"><li class="me"><span>' + b.mine.rank + '</span><b>You</b><em>' + fmt(b.mine.score) + '</em></li></ol>';
    return h;
  }

  leave() { this.stopGame(); this.view = null; }
  destroy() { this.stopGame(); document.removeEventListener('keydown', this.onKey); }
}

let app = null;
export function mount(host, ctx) {
  if (!app || app.host !== host) { if (app) app.destroy(); app = new App(host, ctx); }
  app.ctx = ctx;
  return app.route();
}
export function leave() { if (app) app.leave(); }
