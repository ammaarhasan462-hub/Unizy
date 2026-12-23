/* The marker: find any module at UCL, Imperial, Queen Mary or LSE, see its Module Map (topics, red/amber/green, mastery), practise at three levels
   (Foundation quick recall, Exam-style, First-class stretch), get answers marked against UCL's grade bands and the
   department's criteria, see exactly where marks were lost, rewrite and re-mark. Progress maths lives in study.js. */
(function () {
  'use strict';
  var CFG = window.UNIZY_CONFIG, BRAND = (window.SITE_BRAND || {}).name || 'Unizy';
  var SKEY = 'unizy.session', DKEY = 'mark:drafts', root = document.getElementById('mk');
  if (!root) return;
  var ST = window.UnizyStudy;
  // Base paths: the public marker lives at /mark and /modules/CODE; inside the dashboard it lives under /dashboard/practice.
  var BASE = root.getAttribute('data-base') || '/mark', MBASE = root.getAttribute('data-modbase') || '/modules/';
  var HOOKS = window.MarkHooks || null; // set by the dashboard: my modules, add/remove, exam dates
  // inside the dashboard, answers can include files, photos (e.g. a handwritten answer) and videos: see attach.js
  function tray() { return HOOKS && window.UnizyAttach ? window.UnizyAttach.tray('mk:' + draftKey()) : null; }
  var MODRE = new RegExp('^' + MBASE.replace(/[\/]/g, '\\/') + '([A-Za-z]{2,4}[0-9][0-9A-Za-z]{1,5}|[0-7][A-Za-z]{2,4}[0-9A-Za-z]{2,5})\\/?$');
  // universities: UCL modules (4-digit codes) and Imperial modules (5-digit codes) share one catalogue table
  var UNIS = { ucl: { short: 'UCL', poss: 'UCL’s', exam: 'a UCL', src: 'Full description on UCL’s catalogue', cat: 'UCL’s module catalogue' },
    imperial: { short: 'Imperial', poss: 'Imperial’s', exam: 'an Imperial', src: 'Imperial’s programme specification', cat: 'Imperial’s programme specifications' },
    qmul: { short: 'Queen Mary', poss: 'Queen Mary’s', exam: 'a Queen Mary', src: 'Queen Mary’s module directory', cat: 'Queen Mary’s module directory' },
    lse: { short: 'LSE', poss: 'LSE’s', exam: 'an LSE', src: 'the LSE course guide', cat: 'the LSE Calendar’s course guides' },
    kcl: { short: 'King’s', poss: 'King’s', exam: 'a King’s', src: 'King’s module page', cat: 'King’s College London’s module pages' } };
  function uniId() { return state.mod && state.mod.uni ? state.mod.uni : HOOKS && HOOKS.uni ? HOOKS.uni() : 'ucl'; }
  function U() { return UNIS[uniId()] || UNIS.ucl; }
  // public search: the university picked on the homepage (or in its tabs here); '' searches all of them
  var PUB_N = { ucl: 6682, imperial: 1180, qmul: 2194, lse: 579, kcl: 1082 };
  var pubUni = (function () { try { var u = localStorage.getItem('unizy:uni'); return UNIS[u] ? u : ''; } catch (e) { return ''; } })();
  function listUni() { return HOOKS && HOOKS.uni ? HOOKS.uni() : pubUni; }
  var uniOpen = false;
  function uniTabs() {
    var ids = ['ucl', 'imperial', 'qmul', 'lse', 'kcl'];
    // picked a university (in the intro or here)? Then it's only that university's modules, with a way to change it
    if (pubUni && !uniOpen) return '<div class="mk-unitabs one"><span class="mk-unione">' + esc(UNIS[pubUni].short) + ' ' + (pubUni === 'lse' ? 'courses' : 'modules') + ' only</span><button type="button" class="mk-clear" data-unichange="1">Change university</button></div>';
    return '<div class="mk-unitabs" role="tablist" aria-label="University"><button type="button" role="tab" data-puni=""' + (pubUni ? '' : ' class="on" aria-selected="true"') + '>All</button>' +
      ids.map(function (id) { return '<button type="button" role="tab" data-puni="' + id + '"' + (pubUni === id ? ' class="on" aria-selected="true"' : '') + '>' + UNIS[id].short + '</button>'; }).join('') + '</div>';
  }
  var state = { noSample: {},
    q: '', ug: true, results: [], mod: null, topics: null, questions: null, mapBusy: false, mapMsg: '', cur: null, result: null,
    attempts: null, recalls: [], ratings: {}, open: {}, shown: {}, steps: {}, itab: 'alloc', rewrite: null, busy: false, err: '',
    tierF: '', wmode: 'study', exam: 0, mono: false, pbusy: false, perr: '', ptext: {},
    ians: {}, quiz: null, instBusy: false, instMsg: ''
  };

  // ---------- helpers ----------
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function paras(s) { return esc(s).split(/\n{2,}/).map(function (p) { return '<p>' + p.replace(/\n/g, '<br>') + '</p>'; }).join(''); }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }
  function words(s) { var m = String(s || '').trim().match(/\S+/g); return m ? m.length : 0; }
  // Enough to mark? A paragraph for an essay; a few lines of working for a calculation or short structured answer.
  // Same rule as markable() in supabase/functions/marker/index.ts (the old flat 40 words turned away worked answers).
  var QUANT_RE = /\b(calculate|compute|derive|find|solve|prove|show that|determine|estimate|evaluate the|sketch|plot|simplify|differentiate|integrate)\b|=/i;
  var SHORT_MSG = 'Write a bit more so there’s something to mark: a paragraph for an essay, or your working for a calculation (or add a photo of it).';
  function isQuant(c) { return !!c && (c.kind === 'problem' || c.kind === 'short' || QUANT_RE.test(c.question || '')); }
  function markable(a, quant) {
    a = String(a || '').trim(); var w = words(a);
    if (w >= 40) return true;
    var eq = (a.match(/[=≈→⇒]/g) || []).length, dig = (a.match(/\d/g) || []).length;
    if (a.length >= 50 && (eq >= 2 || dig >= 6)) return true;
    return quant && w >= 12;
  }
  // exam pace: about 1.8 minutes a mark (a 3-hour paper worth 100 marks); 45 minutes when the question shows no marks
  function qMarks(t) { var tot = 0, m, re = /[\[(]\s*(\d{1,3})\s*marks?\s*[\])]/gi; t = String(t || ''); while ((m = re.exec(t))) tot += +m[1]; return tot; }
  function examMinutes(c) { var mk = (c && qMarks(c.question)) || (c && c.marks) || 0; return mk ? Math.max(10, Math.min(180, Math.round(mk * 1.8))) : 45; }
  // a drill rewrite that just copies the example paragraph: share of its 4-word runs that appear in the example
  function copied(a, b) {
    var g = function (s) { var w = String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean), o = {}; for (var i = 0; i + 3 < w.length; i++) o[w.slice(i, i + 4).join(' ')] = 1; return o; };
    var A = g(a), B = g(b), n = 0, hit = 0; for (var k in A) { n++; if (B[k]) hit++; } return n >= 6 && hit / n > 0.5;
  }
  function getSession() { try { return JSON.parse(localStorage.getItem(SKEY) || 'null'); } catch (e) { return null; } }
  function uid() { var s = getSession(); return s && s.user && s.user.id; }
  function track(ev) {
    try {
      if (navigator.webdriver || localStorage.getItem('unizy:notrack') === '1') return;
      fetch(CFG.supabaseUrl + '/rest/v1/rpc/track_event', { method: 'POST', keepalive: true, headers: { apikey: CFG.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_event: ev }) }).catch(function () {});
    } catch (e) {}
  }
  function token() {
    var s = getSession();
    if (!s || !s.access_token) return Promise.resolve(null);
    if (s.expires_at && s.expires_at - 60 > Date.now() / 1000) return Promise.resolve(s.access_token);
    return fetch(CFG.supabaseUrl + '/auth/v1/token?grant_type=refresh_token', { method: 'POST', headers: { apikey: CFG.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: s.refresh_token }) })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (b) {
        if (!b || !b.access_token) return null;
        s.access_token = b.access_token; s.refresh_token = b.refresh_token || s.refresh_token; s.expires_at = b.expires_at || Math.floor(Date.now() / 1000) + (b.expires_in || 3600);
        try { localStorage.setItem(SKEY, JSON.stringify(s)); } catch (e) {}
        return s.access_token;
      }).catch(function () { return null; });
  }
  function rest(path, opts) {
    opts = opts || {};
    return token().then(function (t) {
      var h = { apikey: CFG.anonKey, 'Content-Type': 'application/json' };
      if (t && opts.auth) h.Authorization = 'Bearer ' + t;
      if (opts.prefer) h.Prefer = opts.prefer;
      return fetch(CFG.supabaseUrl + '/rest/v1/' + path, { method: opts.method || 'GET', headers: h, body: opts.body ? JSON.stringify(opts.body) : undefined })
        .then(function (r) { return r.ok ? r.text().then(function (t) { if (!t) return null; try { return JSON.parse(t); } catch (e) { return null; } }) : Promise.reject(new Error('Couldn’t load that. Check your connection and try again.')); });
    });
  }
  function marker(body) {
    return token().then(function (t) {
      if (!t) { var e = new Error('signin'); e.signin = true; throw e; }
      return fetch(CFG.supabaseUrl + '/functions/v1/marker', { method: 'POST', headers: { apikey: CFG.anonKey, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (b) {
            if (r.ok) { b.status = r.status; return b; }
            var e = new Error(b.message || 'Something went wrong. Try again.'); e.status = r.status; e.upgrade = !!b.upgrade; e.signin = r.status === 401; throw e;
          });
        }, function () { throw new Error('Couldn’t reach the marker. Check your connection.'); });
    });
  }
  function drafts() { try { return JSON.parse(localStorage.getItem(DKEY) || '{}'); } catch (e) { return {}; } }
  function saveDraft(key, val) { var d = drafts(); if (val) d[key] = { t: val, at: Date.now() }; else delete d[key]; try { localStorage.setItem(DKEY, JSON.stringify(d)); } catch (e) {} }
  function draftKey() { return state.mod ? state.mod.code + ':' + (state.cur && state.cur.id ? state.cur.id : state.cur && state.cur.myq ? 'myq:' + state.cur.myq : 'own') : ''; }
  function planHtml(t) { var pts = String(t || '').split(/\n+/).map(function (x) { return x.replace(/^\s*[•\-*]\s*/, '').trim(); }).filter(Boolean); return '<ul class="mk-plan">' + pts.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul>'; }
  function signinUrl() { return '/signup?next=' + encodeURIComponent(location.pathname + location.search); }
  // Signed out: one free marked answer (per browser here; the marker also caps it per network and per day). No account needed.
  var GKEY = 'unizy:guestmark', CKEY = 'unizy:guestclaim';
  // After sign-up: save the free marked answer to the new account (the server checks its signature), then forget it.
  function claimGuest() {
    var c; try { c = JSON.parse(localStorage.getItem(CKEY) || 'null'); } catch (e) { c = null; }
    if (!c || !c.claim || !getSession()) return;
    marker({ action: 'claim_guest', code: c.code, claim: c.claim, claim_sig: c.claim_sig }).then(function (b) {
      try { localStorage.removeItem(CKEY); } catch (e) {}
      if (b && b.saved && !b.already) { track('guest_mark_claimed'); if (state.mod && state.mod.code === c.code) loadMine(); changed(); }
    }).catch(function (e) { if (e && e.status === 400) try { localStorage.removeItem(CKEY); } catch (x) {} });
  }
  // The sign-up ask for visitors. After a free mark it leads with their grade ("Save your 2:2 and see how to reach
  // a 2:1"); when the free mark is used up it offers more practice instead of a dead end. One email box: the sign-up
  // page sends a code straight away (?send=1), no password. The answer they wrote stays saved on this device.
  var NEXTCLS = { Fail: 'a Third', Third: 'a 2:2', '2:2': 'a 2:1', '2:1': 'a First', First: 'a high First' };
  function saveCard(kind, r) {
    var head, perks;
    if (kind === 'limit') {
      head = 'Keep practising, free';
      perks = ['You’ve used your go without an account. Sign up free and get 3 answers marked every day', 'A plan for your weakest topics every Monday', 'Your answer stays in the box, ready to mark'];
    } else {
      var c = r && r.class, nx = NEXTCLS[c];
      head = c ? 'Save your ' + (c === 'Fail' ? 'mark' : c) + (nx ? ' and see how to reach ' + nx : '') : 'Save this mark';
      perks = ['Keep this mark and the feedback in your own account', 'Rewrite your weakest paragraph and watch your mark move', '3 more answers marked every day, free, and a plan for your weakest topics every Monday'];
    }
    return '<form class="mk-guestcta mk-save' + (kind === 'end' ? ' mk-save-end' : '') + '" data-guestsave="' + kind + '" novalidate><div><b class="mk-savehead">' + esc(head) + '</b>' +
      (kind === 'end' ? '<p>Free account, email only. No password, no card.</p>' : '<ul class="mk-perks">' + perks.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>') + '</div>' +
      '<div class="mk-saverow"><input type="email" name="email" autocomplete="email" inputmode="email" placeholder="Personal or uni email" aria-label="Your email" required><button type="submit" class="btn primary">' + (kind === 'limit' ? 'Keep practising, free' : 'Save my grade, free') + '</button></div>' +
      '<p class="mk-fine mk-saveerr" hidden></p><p class="mk-fine mk-savefine">' + (kind === 'end' ? '' : 'Takes 20 seconds: we email you a code, no password and no card. ') + '<a class="mk-savealt" href="' + esc(signinUrl()) + '" data-guestsignup="1">Prefer a password? Sign up here</a></p></form>';
  }
  function guestUsed() { try { return !!localStorage.getItem(GKEY); } catch (e) { return true; } }
  function canGuest() { return !getSession() && !guestUsed() && !HOOKS; }
  function guestMarker(body) {
    return fetch(CFG.supabaseUrl + '/functions/v1/marker', { method: 'POST', headers: { apikey: CFG.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (b) {
          if (r.ok) return b;
          var e = new Error(b.message || 'Something went wrong. Try again.'); e.code = b.code; throw e;
        });
      }, function () { throw new Error('Couldn’t reach the marker. Check your connection.'); });
  }
  // Full packs: modules with every topic covered in depth (more questions, an example answer plan for every exam-style and
  // First-class question, checked twice). Listed in module_packs.
  var packs = null;
  function loadPacks() {
    if (packs) return;
    packs = {};
    rest('module_packs?select=code,questions&order=code.asc').then(function (rows) {
      packs = {}; (rows || []).forEach(function (p) { packs[p.code] = p.questions; }); packList = rows || [];
      if (!packList.length) return;
      render();
      return rest('ucl_modules?code=in.(' + packList.map(function (p) { return p.code; }).join(',') + ')&select=code,title,uni').then(function (ms) { (ms || []).forEach(function (m) { packTitles[m.code] = m.title; packUni[m.code] = m.uni || 'ucl'; }); render(); });
    }).catch(function () {});
  }
  var packList = [], packTitles = {}, packUni = {};
  function isPack(code) { return !!(packs && packs[code]); }
  var SHOW_PARSE = false; // Parse mode (slides → study units) is hidden while Unizy focuses on practice, marking and progress
  function levelName(l) { return l === 4 ? 'Year 1 (Level 4)' : l === 5 ? 'Year 2 (Level 5)' : l === 6 ? 'Final year (Level 6)' : l === 7 ? 'Level 7 (Master’s)' : 'Level ' + (l || '?'); }
  function clsSlug(c) { return c === 'First' ? 'first' : c === '2:1' ? 'u2' : c === '2:2' ? 'l2' : c === 'Third' ? 'third' : 'fail'; }
  function tierName(t) { return t === 'first' ? 'First-class stretch' : t === 'foundation' ? 'Quick recall' : 'Exam-style'; }
  function kindName(k) { return k === 'problem' ? 'Problem' : k === 'short' ? 'Short answers' : 'Essay'; }
  function changed() { if (HOOKS && HOOKS.changed) HOOKS.changed(); }
  function studyData() { return { questions: state.questions || [], attempts: state.attempts || [], recalls: state.recalls || [] }; }

  // ---------- routing ----------
  function go(params, replace) {
    var u = new URL(location.href);
    ['m', 'q', 'v', 't', 'exam', 'w', 'beat', 'by'].forEach(function (k) { u.searchParams.delete(k); });
    Object.keys(params || {}).forEach(function (k) { if (params[k] != null && params[k] !== '') u.searchParams.set(k, params[k]); });
    var path = params && params.m ? MBASE + params.m : BASE;
    u.searchParams.delete('m');
    var href = path + (u.search || '');
    if (replace) history.replaceState(null, '', href); else history.pushState(null, '', href);
    route();
  }
  // ?q=start (outreach links, 'Find your module', first question after set-up): open the quickest exam-style question
  // in the module (short answers first, then the earliest topic, then the shortest question) and label it a 5-minute question.
  // A practice answer for each full pack's starter question (site/data/samples.json, built by tools/build_samples.py),
  // pre-filled so a visitor can see the marking straight away; "Clear it and write my own" empties the box.
  var SHOW_SAMPLES = false; // switched off 16 Nov 2026 (Ammaar): course links open with an empty answer box for now
  var SAMPLES = null, samplesLoading = false;
  function loadSamples() {
    if (!SHOW_SAMPLES || SAMPLES || samplesLoading) return; samplesLoading = true;
    fetch('/data/samples.json?v=1').then(function (r) { return r.ok ? r.json() : {}; }).then(function (j) { SAMPLES = j || {}; render(); }, function () { SAMPLES = {}; });
  }
  function sampleFor(m, c) {
    if (!SAMPLES || !m || !c || !c.id || c.id !== state.starterId || state.noSample[c.id]) return null;
    var x = SAMPLES[m.code]; return x && c.id.indexOf(x.q) === 0 ? x.a : null;
  }
  function starterQ() {
    var rank = { short: 0, essay: 1, problem: 2 };
    var qs = (state.questions || []).filter(function (x) { return x.tier === 'exam'; });
    if (!qs.length) qs = (state.questions || []).filter(function (x) { return x.tier && x.tier !== 'foundation'; });
    qs.sort(function (a, b) {
      return ((rank[a.kind] != null ? rank[a.kind] : 3) - (rank[b.kind] != null ? rank[b.kind] : 3)) || ((a.topic_pos || 0) - (b.topic_pos || 0)) || (String(a.question).length - String(b.question).length);
    });
    return qs[0] || null;
  }
  // "Challenge a coursemate": a link to the same question that carries the mark to beat (?q=<id>&v=answer&beat=62-66).
  // Only the mark is in the link: never the answer or a name. state.beat lasts until this page is closed.
  // &by=unizy (unizy.uk/beat, used in our own posts) says the mark is from Unizy's practice answer, not a coursemate.
  function readBeat(r) {
    var b = /^(\d{1,2}|100)-(\d{1,2}|100)$/.exec(new URLSearchParams(location.search).get('beat') || '');
    if (!b || !r.q || r.q === 'own' || r.q === 'start') return;
    var lo = Math.min(+b[1], +b[2]), hi = Math.max(+b[1], +b[2]);
    if (state.beat && state.beat.q === r.q && state.beat.lo === lo && state.beat.hi === hi) return;
    state.beat = { q: r.q, lo: lo, hi: hi, ours: new URLSearchParams(location.search).get('by') === 'unizy' }; track('beat_open');
  }
  function beatFor(id) { return id && state.beat && state.beat.q === id ? state.beat : null; }
  // 1: this mark beats theirs, 0: level, -1: theirs is higher (middle of each range)
  function beatScore(r, b) { var d = (r.mark_low + r.mark_high) - (b.lo + b.hi); return d > 0 ? 1 : d < 0 ? -1 : 0; }
  function beatDone(r) { var b = beatFor(state.cur && state.cur.id); if (!b || r.mark_low == null) return; track('beat_done'); if (beatScore(r, b) > 0) track('beat_won'); }
  function canChallenge() { var r = state.result; return !!(r && r.mark_low != null && state.cur && state.cur.id && !state.cur.own); }
  function beatLink() { var r = state.result; return 'https://unizy.uk/modules/' + state.mod.code + '?q=' + encodeURIComponent(state.cur.id) + '&v=answer&beat=' + r.mark_low + '-' + r.mark_high; }
  function challenge() {
    if (!canChallenge()) return;
    var r = state.result, link = beatLink(), text = 'I got ' + r.mark_low + '–' + r.mark_high + ' on this ' + state.mod.code + ' question. Can you beat it? Free, no sign-up:';
    track('beat_share');
    var copy = function () {
      var done = function () { var els = document.querySelectorAll('[data-beatmsg]'); for (var i = 0; i < els.length; i++) els[i].textContent = 'Link copied. Paste it in your course group chat.'; };
      var old = function () { var t = document.createElement('textarea'); t.value = text + ' ' + link; t.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); done(); } catch (e) {} t.remove(); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text + ' ' + link).then(done, old); else old();
    };
    if (navigator.share && matchMedia('(pointer: coarse)').matches) { navigator.share({ text: text, url: link }).catch(function (e) { if (!e || e.name !== 'AbortError') copy(); }); return; }
    copy();
  }
  // On the question: the mark to beat. On the result: who won.
  function beatBanner() {
    var b = beatFor(state.cur && state.cur.id); if (!b) return '';
    return '<div class="mk-beat"><b>Beat ' + b.lo + '–' + b.hi + '</b><p>' + (b.ours ? 'Unizy’s practice answer' : 'A coursemate') + ' got <strong>' + b.lo + '–' + b.hi + '</strong> on this question. Write your answer and see who wins.' + (canGuest() ? ' It’s free and you don’t need an account.' : '') + '</p></div>';
  }
  function beatResult(r) {
    var b = beatFor(state.cur && state.cur.id); if (!b || r.mark_low == null) return '';
    var s = beatScore(r, b), me = r.mark_low + '–' + r.mark_high, them = b.lo + '–' + b.hi;
    return '<div class="mk-beat ' + (s > 0 ? 'won' : s < 0 ? 'lost' : 'tie') + '"><b>' + (s > 0 ? 'You win' : s < 0 ? (b.ours ? 'Not this time' : 'They’re still ahead') : 'It’s a draw') + '</b><p>You got <strong>' + me + '</strong>. ' + (b.ours ? 'Our practice answer' : 'They') + ' got <strong>' + them + '</strong>.' +
      (s > 0 ? (b.ours ? ' Now see if a coursemate can beat you.' : ' Send it back and see if they can catch you.') : s < 0 ? ' Fix the changes below and have another go.' : ' Send it to someone else to settle it.') + '</p></div>';
  }
  function beatBox() {
    if (!canChallenge()) return '';
    return '<div class="mk-beat send"><b>Think a coursemate could beat this?</b><p>Send them the same question with your mark to beat. They won’t see your answer or your name, and their first go is free without an account.</p><div class="mk-row start"><button type="button" class="btn primary" data-act="challenge">Challenge a coursemate</button><span class="mk-fine" data-beatmsg role="status"></span></div></div>';
  }
  function routeParams() {
    var p = new URLSearchParams(location.search), m = MODRE.exec(location.pathname);
    return { m: m ? m[1].toUpperCase() : (p.get('m') || '').toUpperCase(), q: p.get('q') || '', v: p.get('v') || '', t: p.get('t'), exam: +p.get('exam') || 0, w: p.get('w') || '' };
  }
  function route() {
    var r = routeParams();
    state.err = ''; state.guestErr = false; readBeat(r);
    if (!r.m) { state.mod = null; render(); setTitle(); return; }
    var after = function () {
      if (r.q === 'start') {
        if (!state.questions) { render(); return; } // loadMap() routes again
        if (isMed() && instQs().length) { track('start_q_open'); history.replaceState(null, '', MBASE + r.m); startQuiz(null); return; }
        if (isMed() && state.topics && state.topics.length) { go({ m: r.m }, true); return; }
        var sq = starterQ();
        if (sq) { state.starterId = sq.id; loadSamples(); track('start_q_open'); go({ m: r.m, q: sq.id, v: 'answer' }, true); }
        else go({ m: r.m }, true);
        return;
      }
      if (r.v === 'answer') {
        if (r.q === 'own') state.cur = state.cur && state.cur.own ? state.cur : { id: null, own: true, question: '' };
        else if (state.questions) state.cur = state.questions.filter(function (x) { return x.id === r.q && x.tier !== 'foundation'; })[0] || null;
        else { render(); return; } // questions still loading; loadMap() routes again
        if (!state.cur) { go({ m: r.m }, true); return; }
        // exam simulator: strict clock from the moment the question opens, no hints until it's marked
        if (r.exam && state.exam !== r.exam) { state.exam = r.exam; timer.limit = Math.min(180, r.exam); startTimer(); track('exam_open'); }
        else if (!r.exam && state.exam) { state.exam = 0; timer.limit = examMinutes(state.cur); }
        if (!state.exam && !timer.on) timer.limit = examMinutes(state.cur);
        state.itab = 'scheme';
      } else if (r.v !== 'result') { state.cur = null; state.result = null; if (state.exam) { state.exam = 0; stopTimer(); timer.on = false; timer.limit = 45; } }
      if (r.v === 'result' && !state.result) { go({ m: r.m }, true); return; }
      if (r.v === 'quiz' && !state.quiz) { if (!state.questions) { render(); return; } if (instQs().length) { startQuiz(null); return; } go({ m: r.m }, true); return; }
      if (!r.v && r.t != null && r.t !== '') { state.open[+r.t] = true; state.wmode = 'study'; }
      if (!r.v && r.w === 'parse') state.wmode = 'parse';
      render(); setTitle();
      var tEl = !r.v && r.t != null && r.t !== '' && document.getElementById('mk-t' + r.t);
      if (tEl) tEl.scrollIntoView({ block: 'start' }); else window.scrollTo(0, 0);
    };
    if (state.mod && state.mod.code === r.m) { after(); return; }
    state.mod = { code: r.m, loading: true }; state.topics = null; state.questions = null; state.cards = null; state.attempts = null; state.recalls = []; state.ratings = {}; state.open = {}; state.mapBusy = false; state.mapMsg = ''; stopPoll(); render();
    rest('ucl_modules?code=eq.' + encodeURIComponent(r.m) + '&select=code,title,level,credits,ects,faculty,department,term,summary,url,uni,programmes,year_of_study,mtype,status,exam_format').then(function (rows) {
      if (!rows || !rows.length) { state.mod = { code: r.m, missing: true }; render(); return; }
      state.mod = rows[0]; state.papers = undefined; state.slides = null; state.myq = null; state.serr = ''; loadMap(); loadMine(); loadPapers(); after();
    }).catch(function (e) { state.err = e.message; render(); });
  }
  function setTitle() {
    if (HOOKS) return;
    var m = state.mod;
    document.title = m && m.title ? m.code + ' ' + m.title + ' · practice questions and marking · ' + BRAND : 'Find your ' + U().short + ' module · ' + BRAND;
  }

  // ---------- data ----------
  var searchTimer = null, searchSeq = 0;
  function search(q) {
    state.q = q; clearTimeout(searchTimer);
    var term = q.trim();
    if (term.length < 2) { state.results = []; state.searching = false; renderList(); return; }
    // full packs that match show at once (no network); the catalogue search follows
    state.searching = true; renderList();
    searchTimer = setTimeout(function () {
      var seq = ++searchSeq, t = term.replace(/[%*,()]/g, ' ').trim();
      var filt = (/^[A-Za-z]{4}\d{0,5}$/.test(t) || /^[A-Za-z]{2,4}\d[0-9A-Za-z]{0,4}$/.test(t) || /^[0-7][A-Za-z]{1,4}[0-9A-Za-z]{0,5}$/.test(t)) ? 'code=ilike.' + encodeURIComponent(t.toUpperCase() + '*') : 'or=(title.ilike.*' + encodeURIComponent(t) + '*,code.ilike.*' + encodeURIComponent(t) + '*,department.ilike.*' + encodeURIComponent(t) + '*)';
      var sq = 'ucl_modules?select=code,title,level,credits,ects,department,uni' + (listUni() ? '&uni=eq.' + listUni() : '') + '&' + filt + (state.ug ? '&level=lte.6' : '') + '&order=level.asc,code.asc&limit=40';
      // modules students added (crowd_cards.sql) stay out of search until they're checked
      rest(sq + '&pending=is.false').catch(function () { return rest(sq); }).then(function (rows) {
        if (seq !== searchSeq) return;
        state.searching = false; state.results = rows || []; renderList();
      }).catch(function () { if (seq === searchSeq) { state.searching = false; state.results = null; renderList(); } });
    }, 180);
  }
  // The Module Map: topics + questions (saved for everyone). If a module has none yet, ask the marker to write them and wait.
  function fetchMap(code) {
    return Promise.all([
      rest('module_topics?code=eq.' + code + '&select=position,title,summary&order=position.asc'),
      rest('module_questions?code=eq.' + code + '&select=id,topic,kind,tier,topic_pos,question,answer,guide,steps,position,options,accept,explain&order=position.asc'),
      rest('module_flashcards?code=eq.' + code + '&select=id,topic_pos,position,front,back,diagram&order=topic_pos.asc,position.asc').catch(function () { return []; })
    ]);
  }
  function loadMap() {
    var code = state.mod.code;
    fetchMap(code).then(function (res) {
      if (!state.mod || state.mod.code !== code) return;
      state.topics = res[0] || []; state.questions = res[1] || []; state.cards = res[2] || [];
      var r = routeParams();
      if ((r.v === 'answer' && r.q && r.q !== 'own' && !state.cur) || r.q === 'start' || (r.v === 'quiz' && !state.quiz)) route(); else render();
      if (state.questions.length) loadModelAnswers();
      var lp = new URLSearchParams(location.search).get('learn');
      if (lp != null && state.topics.length && !state.learnAuto) { state.learnAuto = true; learnOpen(lp === 'all' || lp === '' ? 'all' : +lp); }
      if (!state.topics.length && getSession()) startMap();
      else if (needInstant() && getSession()) startInstant();
    }).catch(function () { state.topics = []; state.questions = []; render(); });
  }
  function startMap() {
    var code = state.mod.code;
    state.mapBusy = true; state.mapMsg = ''; render();
    track('map_start');
    marker({ action: 'questions', code: code }).then(function (b) {
      if (!state.mod || state.mod.code !== code) return;
      if (b.topics && b.topics.length) { state.mapBusy = false; state.topics = b.topics; state.questions = b.questions || []; render(); loadModelAnswers(); return; }
      poll(code, Date.now());
    }).catch(function (e) {
      if (!state.mod || state.mod.code !== code) return;
      state.mapBusy = false; state.mapMsg = e.signin ? '' : e.message; render();
    });
  }
  var pollId = null;
  function stopPoll() { clearTimeout(pollId); pollId = null; }
  function poll(code, t0) {
    stopPoll();
    pollId = setTimeout(function () {
      if (!state.mod || state.mod.code !== code) return;
      fetchMap(code).then(function (res) {
        if (!state.mod || state.mod.code !== code) return;
        if (res[0] && res[0].length) { state.mapBusy = false; state.topics = res[0]; state.questions = res[1] || []; track('map_ready'); render(); loadModelAnswers(); if (needInstant()) startInstant(); return; }
        if (Date.now() - t0 > 210e3) { state.mapBusy = false; state.mapMsg = 'This is taking longer than usual.'; state.mapRetry = true; render(); return; }
        poll(code, t0);
      }).catch(function () { poll(code, t0); });
    }, 6000);
  }
  var modelAnswers = {};
  function loadModelAnswers() {
    var ids = (state.questions || []).filter(function (q) { return q.tier !== 'foundation'; }).map(function (q) { return q.id; });
    if (!ids.length) return;
    rest('model_answers?question_id=in.(' + ids.join(',') + ')&select=question_id,author_name,author_mark,author_role,answer,checked_by').then(function (rows) {
      (rows || []).forEach(function (a) { modelAnswers[a.question_id] = a; }); render();
    }).catch(function () {});
  }
  // the student's own progress on this module: marked answers, recall results, red/amber/green
  function loadMine() {
    if (!getSession()) { state.attempts = []; return; }
    var code = state.mod.code;
    rest('mark_attempts?code=eq.' + code + '&select=id,question,question_id,topic_pos,tier,prev_id,result,real_mark,created_at,minutes&order=created_at.desc&limit=80', { auth: true }).then(function (rows) {
      if (state.mod && state.mod.code === code) { state.attempts = rows || []; render(); }
    }).catch(function () { state.attempts = []; });
    rest('recall_log?code=eq.' + code + '&select=question_id,topic_pos,got,created_at&order=created_at.desc&limit=400', { auth: true }).then(function (rows) {
      if (state.mod && state.mod.code === code) { state.recalls = rows || []; render(); }
    }).catch(function () {});
    rest('topic_ratings?code=eq.' + code + '&select=topic_pos,rating', { auth: true }).then(function (rows) {
      if (!state.mod || state.mod.code !== code) return;
      state.ratings = {}; (rows || []).forEach(function (r) { state.ratings[r.topic_pos] = r.rating; }); render();
    }).catch(function () {});
    loadSlides(); loadMyQ();
  }
  // ---------- exam technique: real past papers, the student's own slides, their saved questions (Nov 2026) ----------
  // Official past-paper pages for this module, its department and its university (past_paper_links; we link, never copy).
  function loadPapers() {
    var code = state.mod.code;
    fetch(CFG.supabaseUrl + '/rest/v1/rpc/paper_links_for', { method: 'POST', headers: { apikey: CFG.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_code: code }) })
      .then(function (r) { return r.ok ? r.json() : []; }).then(function (rows) { if (state.mod && state.mod.code === code) { state.papers = rows || []; render(); } }, function () { state.papers = []; });
  }
  function loadSlides() {
    var code = state.mod.code;
    rest('lecture_packs?module_key=eq.' + code + '&select=id,title,pages,created_at&order=created_at.desc&limit=40', { auth: true }).then(function (rows) {
      if (state.mod && state.mod.code === code) { state.slides = rows || []; render(); }
    }).catch(function () { state.slides = []; });
  }
  function loadMyQ() {
    var code = state.mod.code;
    rest('my_questions?code=eq.' + code + '&select=id,question,source,label,marks,created_at&order=created_at.desc&limit=60', { auth: true }).then(function (rows) {
      if (state.mod && state.mod.code === code) { state.myq = rows || []; render(); }
    }).catch(function () { state.myq = []; });
  }
  // Slides are read in the browser: PDFs with pdf.js (vendored in /assets/pdfjs, loaded only when needed), PowerPoint
  // and Word with attach.js's readers, text as it is. One entry per page or slide goes to lecture-pack "store".
  var pdfjs = null;
  function pdfPages(f) {
    var lib = pdfjs ? Promise.resolve(pdfjs) : import('/assets/pdfjs/pdf.min.mjs').then(function (m) { m.GlobalWorkerOptions.workerSrc = '/assets/pdfjs/pdf.worker.min.mjs'; pdfjs = m; return m; });
    return lib.then(function (m) { return f.arrayBuffer().then(function (buf) { return m.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise; }); }).then(function (doc) {
      var out = [], n = Math.min(doc.numPages, 300), chain = Promise.resolve();
      for (var i = 1; i <= n; i++) (function (i) {
        chain = chain.then(function () { return doc.getPage(i); }).then(function (pg) { return pg.getTextContent(); }).then(function (tc) {
          var t = '', lastY = null;
          tc.items.forEach(function (it) { var y = it.transform ? Math.round(it.transform[5]) : null; if (lastY != null && y != null && Math.abs(y - lastY) > 2) t += '\n'; else if (t && !/\s$/.test(t)) t += ' '; t += it.str || ''; if (it.hasEOL) t += '\n'; lastY = y; });
          out.push({ n: i, text: t.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() });
        });
      })(i);
      return chain.then(function () { return out; });
    });
  }
  function textPages(t, sep) {
    if (sep) return String(t).split(/^### Slide (\d+)\s*$/m).reduce(function (acc, part, i, arr) { if (i % 2 === 1) acc.push({ n: +part, text: (arr[i + 1] || '').trim() }); return acc; }, []);
    var out = [], s = String(t || ''), i = 0, n = 1;
    while (i < s.length) { var end = Math.min(s.length, i + 1800); if (end < s.length) { var br = s.lastIndexOf('\n', end); if (br > i + 600) end = br; } out.push({ n: n++, text: s.slice(i, end).trim() }); i = end; }
    return out;
  }
  function filePages(f) {
    var n = (f.name || '').toLowerCase();
    if (/\.pdf$/.test(n) || f.type === 'application/pdf') return pdfPages(f);
    if (/\.(pptx|docx)$/.test(n)) return attachLib().then(function (A) { return A.readText(f); }).then(function (t) { return textPages(t, /\.pptx$/.test(n)); });
    if (/\.(txt|md)$/.test(n) || /^text\//.test(f.type)) return f.text().then(function (t) { return textPages(t); });
    return Promise.reject(new Error('Add a PDF, PowerPoint (.pptx), Word (.docx) or text file.'));
  }
  // attach.js (PowerPoint / Word readers) is loaded by the dashboard; on public module pages it's fetched when needed
  function attachLib() {
    if (window.UnizyAttach && window.UnizyAttach.readText) return Promise.resolve(window.UnizyAttach);
    return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = '/assets/attach.js?v=3'; s.onload = function () { window.UnizyAttach && window.UnizyAttach.readText ? ok(window.UnizyAttach) : no(new Error('Couldn’t read that file.')); }; s.onerror = function () { no(new Error('Couldn’t load the file reader. Check your connection.')); }; document.head.appendChild(s); });
  }
  function lecturePack(body) {
    return token().then(function (t) {
      if (!t) { var e = new Error('signin'); e.signin = true; throw e; }
      return fetch(CFG.supabaseUrl + '/functions/v1/lecture-pack', { method: 'POST', headers: { apikey: CFG.anonKey, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { if (r.ok && b.ok !== false) return b; throw new Error(b.message || 'Couldn’t save your slides. Try again.'); }); });
    });
  }
  function addSlides(files) {
    var code = state.mod.code, list = Array.prototype.slice.call(files || [], 0, 6);
    if (!list.length) return;
    state.serr = ''; track('slides_add');
    var next = function (i) {
      if (i >= list.length) { state.sbusy = ''; render(); loadSlides(); return; }
      var f = list[i];
      if (f.size > 60e6) { state.serr = '“' + f.name + '” is over 60 MB.'; next(i + 1); return; }
      state.sbusy = 'Reading ' + f.name + '…'; render();
      filePages(f).then(function (pages) {
        pages = pages.filter(function (p) { return p.text && p.text.replace(/\s/g, '').length >= 20; });
        if (!pages.length) throw new Error('We couldn’t find any text in “' + f.name + '”. If it’s scanned pages, add the PowerPoint or a text PDF instead.');
        state.sbusy = 'Saving ' + plural(pages.length, 'page') + '…'; render();
        return lecturePack({ action: 'store', code: code, title: f.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 120), pages: pages.slice(0, 300) });
      }).then(function () { track('slides_done'); next(i + 1); }, function (e) { if (e.signin) { location.href = signinUrl(); return; } track('slides_fail'); state.serr = e.message || 'Couldn’t read that file.'; next(i + 1); });
    };
    next(0);
  }
  function deleteSlides(id) {
    if (!confirm('Remove these slides from ' + state.mod.code + '?')) return;
    rest('lecture_packs?id=eq.' + id, { method: 'DELETE', auth: true, prefer: 'return=minimal' }).then(function () { track('slides_delete'); loadSlides(); }).catch(function (e) { state.serr = e.message; render(); });
  }
  function slideQuestions() {
    state.sqbusy = true; state.serr = ''; render();
    marker({ action: 'slide_questions', code: state.mod.code }).then(function (b) {
      state.sqbusy = false; state.myq = (b.questions || []).concat(state.myq || []); render();
      var el = document.getElementById('mk-myq'); if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }).catch(function (e) { state.sqbusy = false; if (e.signin) { location.href = signinUrl(); return; } state.serr = e.message; state.supgrade = e.upgrade; render(); });
  }
  function saveMyQ(question) {
    var c = state.cur; if (!c || !c.own || !c.paper || c.myq || !uid()) return;
    rest('my_questions', { method: 'POST', auth: true, prefer: 'return=representation', body: { user_id: uid(), code: state.mod.code, question: question.slice(0, 6000), source: 'paper', label: (c.label || '').trim().slice(0, 120) || null, marks: qMarks(question) || null } })
      .then(function (rows) { if (rows && rows[0]) { c.myq = rows[0].id; state.myq = [rows[0]].concat(state.myq || []); } track('paper_saved'); }).catch(function () {});
  }
  function openMyQ(id) {
    var q = (state.myq || []).filter(function (x) { return x.id === id; })[0]; if (!q) return;
    state.cur = { id: null, own: true, question: q.question, paper: q.source === 'paper', label: q.label || '', myq: q.id, marks: q.marks, fromSlides: q.source === 'slides' };
    state.err = ''; track('myq_open'); go({ m: state.mod.code, q: 'own', v: 'answer' });
  }
  function rate(pos, rating) {
    if (!getSession()) { location.href = signinUrl(); return; }
    var code = state.mod.code, was = state.ratings[pos];
    state.ratings[pos] = rating; render();
    rest('topic_ratings', { method: 'POST', auth: true, prefer: 'resolution=merge-duplicates,return=minimal', body: { user_id: uid(), code: code, topic_pos: pos, rating: rating, updated_at: new Date().toISOString() } })
      .then(function () { track('rag_' + rating); changed(); })
      .catch(function () { state.ratings[pos] = was; render(); });
  }
  function recall(qid, got) {
    if (!getSession()) { location.href = signinUrl(); return; }
    var q = (state.questions || []).filter(function (x) { return x.id === qid; })[0]; if (!q) return;
    var code = state.mod.code, row = { question_id: qid, topic_pos: q.topic_pos, got: got, created_at: new Date().toISOString() };
    state.recalls.unshift(row); render();
    rest('recall_log', { method: 'POST', auth: true, prefer: 'return=minimal', body: { user_id: uid(), code: code, topic_pos: q.topic_pos, question_id: qid, got: got } }).catch(function () {});
    track(got ? 'recall_got' : 'recall_miss'); changed();
    // a missed recall question becomes a flashcard in "Due today"
    if (!got && q.answer) rest('review_cards?on_conflict=user_id,code,front', { method: 'POST', auth: true, prefer: 'resolution=ignore-duplicates,return=minimal', body: { user_id: uid(), code: code, topic_pos: q.topic_pos, front: q.question.slice(0, 600), back: q.answer.slice(0, 1200) } }).catch(function () {});
  }

  // ---------- medicine: instant single best answer (SBA) and very short answer (VSA) questions ----------
  // Medical and dental exams are SBAs and 1-5 word answers, so these modules get questions marked right here in the
  // browser: no marker call and no wait. Results go into the same recall log as quick recall, so mastery and
  // "Due today" flashcards work as they do everywhere else.
  function isMed() { return !!(state.mod && state.mod.exam_format === 'sba'); }
  function isInst(q) { return !!q && (q.kind === 'sba' || q.kind === 'vsa'); }
  function instQs(pos) { return (state.questions || []).filter(function (q) { return isInst(q) && (pos == null || q.topic_pos === pos); }); }
  function needInstant() { return isMed() && state.topics && state.topics.length && !instQs().length; }
  var instPoll = null;
  function startInstant() {
    var code = state.mod.code;
    if (state.instBusy) return;
    state.instBusy = true; state.instMsg = ''; render();
    marker({ action: 'instant', code: code }).then(function (b) {
      if (!state.mod || state.mod.code !== code) return;
      if (b.questions && b.questions.some(isInst)) { state.instBusy = false; state.questions = b.questions; render(); return; }
      var t0 = Date.now();
      (function again() {
        clearTimeout(instPoll);
        instPoll = setTimeout(function () {
          if (!state.mod || state.mod.code !== code) return;
          fetchMap(code).then(function (res) {
            if (!state.mod || state.mod.code !== code) return;
            if ((res[1] || []).some(isInst)) { state.instBusy = false; state.questions = res[1]; render(); return; }
            if (Date.now() - t0 > 240e3) { state.instBusy = false; state.instMsg = 'This is taking longer than usual. Refresh in a minute.'; render(); return; }
            again();
          }).catch(again);
        }, 6000);
      })();
    }).catch(function (e) { if (!state.mod || state.mod.code !== code) return; state.instBusy = false; state.instMsg = e.signin ? '' : e.message; render(); });
  }
  // Answers in different words, spellings or forms: lower case, no accents or punctuation, British and US spellings
  // (haem/hem, oesophagus/esophagus), no "the"/"a"/"of", no plural s; then a small typo allowance on longer answers.
  function normAns(s) {
    return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/æ|ae/g, 'e').replace(/œ|oe/g, 'e')
      .replace(/[^a-z0-9%.+\-\/]+/g, ' ').replace(/\b(the|a|an|of)\b/g, ' ').replace(/\s+/g, ' ').trim().replace(/(\w{3,})s\b/g, '$1');
  }
  function lev(a, b) {
    var m = a.length, n = b.length, d = [], i, j;
    for (i = 0; i <= m; i++) d[i] = [i];
    for (j = 0; j <= n; j++) d[0][j] = j;
    for (i = 1; i <= m; i++) for (j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[m][n];
  }
  // Typo allowance only on longer words (8+ letters, one slip), never for numbers, and never where one letter makes a
  // different term (ileum/ilium, peroneal/perineal, abduct/adduct, afferent/efferent…). A near miss is accepted with
  // the correct spelling shown.
  var CONFUSE = [['ileum', 'ilium'], ['peroneal', 'perineal'], ['abduct', 'adduct'], ['abductor', 'adductor'], ['afferent', 'efferent'], ['insulin', 'inulin'], ['malleus', 'malleolus'], ['humeral', 'humoral'], ['mucous', 'mucus'], ['prostate', 'prostrate'], ['dysphagia', 'dysphasia'], ['aphagia', 'aphasia'], ['hypercalcaemia', 'hypocalcaemia'], ['hyperkalaemia', 'hypokalaemia']];
  function confusable(k, t) {
    return CONFUSE.some(function (p) { var a = normAns(p[0]), b = normAns(p[1]); return (k.indexOf(a) >= 0 && k.replace(a, b) === t) || (k.indexOf(b) >= 0 && k.replace(b, a) === t); });
  }
  function vsaOk(q, text) {
    var t = normAns(text); if (!t) return false;
    var keys = [q.answer].concat(q.accept || []).map(normAns).filter(Boolean);
    if (keys.indexOf(t) >= 0) return 'exact';
    return keys.some(function (k) {
      if (/\d/.test(k) || /\d/.test(t) || confusable(k, t)) return false; // numbers and values must be exact
      var kw = k.split(' '), tw = t.split(' ');
      if (kw.length !== tw.length) return false;
      var slips = 0;
      for (var i = 0; i < kw.length; i++) {
        if (kw[i] === tw[i]) continue;
        if (kw[i].length < 8 || lev(kw[i], tw[i]) > 1) return false;
        slips++;
      }
      return slips === 1;
    }) ? 'close' : false;
  }
  function optText(q, l) { var i = 'ABCDE'.indexOf(l); return q.options && i >= 0 ? q.options[i] : ''; }
  function rightText(q) { return q.kind === 'sba' ? q.answer + '. ' + optText(q, q.answer) : q.answer; }
  function answerInst(q, val, override) {
    if (!q) return;
    var prev = state.ians[q.id];
    if (prev && prev.done && !override) return;
    var res = override ? 'exact' : q.kind === 'sba' ? (val === q.answer ? 'exact' : false) : vsaOk(q, val), got = !!res;
    state.ians[q.id] = { val: override ? prev.val : val, got: got, done: true, over: !!override, close: res === 'close' };
    if (!override) track(q.kind === 'sba' ? 'sba_answer' : 'vsa_answer');
    var code = state.mod.code, row = { question_id: q.id, topic_pos: q.topic_pos, got: got, created_at: new Date().toISOString() };
    if (override && state.recalls[0] && state.recalls[0].question_id === q.id) state.recalls[0].got = true; else state.recalls.unshift(row);
    if (!getSession()) return;
    rest('recall_log', { method: 'POST', auth: true, prefer: 'return=minimal', body: { user_id: uid(), code: code, topic_pos: q.topic_pos, question_id: q.id, got: got } }).catch(function () {});
    changed();
    if (!got) rest('review_cards?on_conflict=user_id,code,front', { method: 'POST', auth: true, prefer: 'resolution=ignore-duplicates,return=minimal', body: { user_id: uid(), code: code, topic_pos: q.topic_pos, front: q.question.slice(0, 600), back: (rightText(q) + (q.explain ? '\n' + q.explain : '')).slice(0, 1200) } }).catch(function () {});
  }
  function lastInst(q) { return (state.recalls || []).filter(function (r) { return r.question_id === q.id; })[0]; }
  // one question, as a card: SBA options or a short answer box, then the verdict and explanation straight away
  function instCard(q, inQuiz) {
    var a = state.ians[q.id], last = !a && lastInst(q), h = '<div class="mk-inst' + (a ? (a.got ? ' ok' : ' no') : '') + '" data-iq="' + q.id + '">';
    h += '<p class="mk-iq">' + paras(q.question).replace(/^<p>|<\/p>$/g, '') + (last ? ' <span class="mk-rlast ' + (last.got ? 'ok' : 'no') + '">' + (last.got ? '✓ Got it last time' : '✗ Missed last time') + '</span>' : '') + '</p>';
    if (q.kind === 'sba') {
      h += '<ol class="mk-opts" role="list">' + (q.options || []).map(function (o, i) {
        var l = 'ABCDE'[i], cls = a ? (l === q.answer ? ' right' : a.val === l ? ' wrong' : ' dim') : '';
        return '<li><button type="button" class="mk-opt' + cls + '" data-pick="' + l + '" data-qid="' + q.id + '"' + (a ? ' disabled' : '') + '><b>' + l + '</b><span>' + esc(o) + '</span>' + (a && l === q.answer ? '<i aria-label="correct answer">✓</i>' : a && a.val === l ? '<i aria-label="your answer">✗</i>' : '') + '</button></li>';
      }).join('') + '</ol>';
    } else if (!a) {
      h += '<form class="mk-vsa" data-vsa="' + q.id + '"><input type="text" name="v" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="80" placeholder="1 to 5 words" aria-label="Your answer"' + (inQuiz ? ' id="mk-vsain"' : '') + '><button type="submit" class="btn dark small">Check</button></form>';
    } else {
      h += '<p class="mk-vyou">You wrote: <b>' + esc(a.val || '—') + '</b></p>';
    }
    if (a) {
      h += '<div class="mk-iverd"><b>' + (a.got ? (a.over ? '✓ Counted as right' : a.close ? '✓ Correct, but check the spelling' : '✓ Correct') : '✗ Not quite') + '</b>' + (a.got && !a.over && q.kind === 'sba' ? '' : '<span>Answer: <b>' + esc(rightText(q)) + '</b>' + (q.kind === 'vsa' && q.accept && q.accept.length ? ' <small>(also accepted: ' + esc(q.accept.join(', ')) + ')</small>' : '') + '</span>') + '</div>' +
        (q.explain ? '<p class="mk-iexp">' + esc(q.explain) + '</p>' : '') +
        (q.kind === 'vsa' && !a.got ? '<button type="button" class="mk-clear" data-over="' + q.id + '">My answer means the same: count it as right</button>' : '');
    }
    return h + '</div>';
  }
  function instList(list) { return '<ul class="mk-insts">' + list.map(function (q) { return '<li>' + instCard(q, false) + '</li>'; }).join('') + '</ul>'; }

  // Quick-fire quiz: one question at a time, unseen and missed first, keyboard friendly (A-E or 1-5 to pick, Enter for next)
  function startQuiz(pos, ids) {
    var pool = instQs(pos == null ? null : pos);
    if (!pool.length) return;
    var pick = ids && ids.length ? pool.filter(function (q) { return ids.indexOf(q.id) >= 0; }) : null;
    if (!pick) {
      var score = function (q) { var l = lastInst(q); return l ? (l.got ? 2 : 0) : 1; };
      pick = pool.slice().sort(function () { return Math.random() - 0.5; }).sort(function (a, b) { return score(a) - score(b); }).slice(0, pos == null ? 10 : pool.length);
    }
    pick.forEach(function (q) { delete state.ians[q.id]; });
    state.quiz = { ids: pick.map(function (q) { return q.id; }), i: 0, pos: pos, t0: Date.now() };
    track('quiz_start');
    go({ m: state.mod.code, v: 'quiz' });
  }
  function quizQ() { var z = state.quiz; return z ? (state.questions || []).filter(function (q) { return q.id === z.ids[z.i]; })[0] : null; }
  function quizNext() {
    var z = state.quiz; if (!z) return;
    z.i++; if (z.i >= z.ids.length) { z.done = true; track('quiz_done'); }
    render(); window.scrollTo(0, 0);
    var inp = document.getElementById('mk-vsain'); if (inp) inp.focus();
  }
  function viewQuiz() {
    var z = state.quiz, m = state.mod;
    if (!z) return viewModule();
    var qs = z.ids.map(function (id) { return (state.questions || []).filter(function (q) { return q.id === id; })[0]; }).filter(Boolean);
    var right = qs.filter(function (q) { return state.ians[q.id] && state.ians[q.id].got; }).length, answered = qs.filter(function (q) { return state.ians[q.id]; }).length;
    var topic = z.pos != null && state.topics ? state.topics.filter(function (t) { return t.position === z.pos; })[0] : null;
    var html = head() + '<section class="mk-card mk-quiz"><div class="mk-qzbar"><span class="mk-topic">' + esc(m.code) + (topic ? ' · ' + esc(topic.title) : ' · Quick-fire') + '</span><span class="mk-qzscore"><b>' + right + '</b>/' + answered + ' correct</span></div>' +
      '<div class="mk-qzprog" aria-hidden="true"><i style="width:' + Math.round(100 * (z.done ? qs.length : z.i) / qs.length) + '%"></i></div>';
    if (z.done) {
      var miss = qs.filter(function (q) { return !(state.ians[q.id] && state.ians[q.id].got); });
      var secs = Math.round((Date.now() - z.t0) / 1000);
      html += '<div class="mk-qzend"><b class="mk-qzbig">' + right + ' / ' + qs.length + '</b><p>' + (right === qs.length ? 'Full marks.' : right / qs.length >= 0.7 ? 'Strong. Go over the ones you missed below.' : 'Go over the ones you missed below, then try them again.') + ' ' + Math.floor(secs / 60) + ' min ' + (secs % 60) + ' s.</p>' +
        (getSession() ? (miss.length ? '<p class="mk-fine">Missed questions are now flashcards in your ' + esc(m.code) + ' deck.</p>' : '') : '<p class="mk-fine"><a href="' + esc(signinUrl()) + '">Sign up free</a> to keep your score, track each topic and turn misses into flashcards.</p>') +
        '<div class="mk-row start">' + (miss.length ? '<button type="button" class="btn primary" data-act="qzmiss">Retry the ' + miss.length + ' I missed</button>' : '') + '<button type="button" class="btn dark" data-act="qzagain">Another ' + (z.pos == null ? '10' : 'round') + '</button><a class="btn line" href="' + MBASE + m.code + '" data-go="mod">Module Map</a></div></div>';
      if (miss.length) html += '<h3>Review</h3>' + instList(miss);
      return html + '</section>';
    }
    var q = quizQ(); if (!q) { z.done = true; return viewQuiz(); }
    var a = state.ians[q.id];
    html += '<p class="mk-qzn">Question ' + (z.i + 1) + ' of ' + qs.length + ' · ' + (q.kind === 'sba' ? (q.tier === 'first' ? 'Harder single best answer' : 'Single best answer') : 'Very short answer') + '</p>' + instCard(q, true) +
      '<div class="mk-row end">' + (a ? '<button type="button" class="btn primary td-go" data-act="qznext" id="mk-qznext">' + (z.i + 1 < qs.length ? 'Next question' : 'See my score') + '<span class="arr" aria-hidden="true">→</span></button>' : '<button type="button" class="mk-clear" data-act="qzskip">Skip</button>') + '</div>' +
      '<p class="mk-fine">' + (q.kind === 'sba' ? 'Press A–E (or 1–5) to answer, Enter for the next question.' : 'Type your answer and press Enter. Spelling slips and British or US spellings are fine.') + '</p></section>';
    return html;
  }
  function medBar() {
    var n = instQs().length;
    if (!n) {
      if (state.instBusy) return '<div class="mk-writing"><span class="spin"></span><div><b>Writing single best answer and very short answer questions for ' + esc(state.mod.code) + '</b><p>In the format your exams use, each one checked by a second examiner. This takes about two minutes and is saved for everyone on the course.</p></div></div>';
      if (!getSession()) return '<div class="mk-qzcta"><div><b>SBA and very short answer practice</b><span>Sign up free and we’ll write ' + esc(state.mod.code) + ' questions in the format your exams use, marked instantly.</span></div><a class="btn primary small" href="' + esc(signinUrl()) + '">Sign up free</a></div>';
      return state.instMsg ? '<p class="mk-err">' + esc(state.instMsg) + '</p>' : '';
    }
    return '<div class="mk-qzcta"><div><b>Quick-fire: 10 questions, marked instantly</b><span>' + n + ' single best answer and very short answer questions in the format your exams use. Unseen and missed questions come first.</span></div><button type="button" class="btn primary small" data-act="quiz">Start 10 questions</button></div>';
  }

  // ---------- timer ----------
  var timer = { on: false, start: 0, id: null, limit: 45 };
  function startTimer() { timer.on = true; timer.start = Date.now(); clearInterval(timer.id); timer.id = setInterval(tick, 1000); tick(); }
  function stopTimer() { clearInterval(timer.id); timer.id = null; }
  function elapsedMin() { return timer.on ? Math.max(1, Math.round((Date.now() - timer.start) / 60000)) : null; }
  function tick() {
    var el = document.getElementById('mk-clock'); if (!el) return;
    var s = Math.floor((Date.now() - timer.start) / 1000), left = timer.limit * 60 - s;
    var fmt = function (n) { n = Math.abs(n); return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0'); };
    el.textContent = left >= 0 ? fmt(left) + ' left' : fmt(left) + ' over';
    el.classList.toggle('over', left < 0);
  }

  // ---------- marking ----------
  // What the marker is doing, shown step by step while it works (about 20 seconds; under a minute with attachments).
  function busySteps() {
    var u = U().poss, att = state.busyAtt;
    return (att ? ['Reading your photos and files…'] : []).concat(['Reading your answer…', 'Checking it against ' + u + ' grade bands…', 'Comparing it with the 2:1 and First-class descriptors…', 'Finding the exact sentences that cost you marks…', 'Working out the 3 changes that would move you up a class…', 'Writing a First-class paragraph to compare against…', 'Nearly there…']);
  }
  function busyText() { var st = busySteps(), t = (Date.now() - (state.busyAt || Date.now())) / 1000, per = state.busyAtt ? 8 : 3; return st[Math.min(st.length - 1, Math.floor(t / per))]; }
  function busyPct() { var t = (Date.now() - (state.busyAt || Date.now())) / 1000, tot = state.busyAtt ? 50 : 22; return Math.min(95, Math.round(100 * (1 - Math.exp(-t / (tot / 1.6))))); }
  setInterval(function () {
    if (!state.busy) return;
    var el = document.getElementById('mk-busytxt'), bar = document.getElementById('mk-busybar');
    if (el) { var t = busyText(); if (el.textContent !== t) el.textContent = t; }
    if (bar) bar.style.width = busyPct() + '%';
  }, 1000);
  function submit() {
    var qEl = document.getElementById('mk-qtext'), aEl = document.getElementById('mk-answer'), ok = document.getElementById('mk-practice');
    var question = state.cur.own ? (qEl ? qEl.value.trim() : '') : state.cur.question;
    var answer = aEl ? aEl.value : '', t = tray(), hasAtt = !!(t && t.count());
    state.err = ''; state.guestErr = false;
    var smpNow = sampleFor(state.mod, state.cur); if (smpNow && answer.trim() === smpNow.trim()) track('start_sample_mark');
    if (state.cur.own && question.length < 10) { state.err = 'Paste the question you’re answering first.'; render(); return; }
    if (hasAtt && t.busy()) { state.err = 'Your attachments are still being prepared. Try again in a moment.'; render(); return; }
    if (!hasAtt && !markable(answer, isQuant({ kind: state.cur.kind, question: question }))) { state.err = SHORT_MSG; track('mark_short'); render(); return; }
    if (ok && !ok.checked) { state.err = 'Tick the box to confirm this is exam practice.'; render(); return; }
    if (!getSession()) {
      if (state.cur.own) { location.href = signinUrl(); return; }
      if (!canGuest()) { state.guestErr = true; track('guest_limit_seen'); render(); var lc = document.querySelector('form[data-guestsave="limit"]'); if (lc) lc.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
      state.busy = true; state.busyAt = Date.now(); state.busyAtt = false; render();
      track('guest_mark_submit');
      guestMarker({ action: 'guest_mark', code: state.mod.code, question_id: state.cur.id, answer: answer.trim(), minutes: elapsedMin(), limit: timer.on ? timer.limit : null, practice: true }).then(function (b) {
        state.busy = false; stopTimer(); timer.on = false;
        if (b.refused) { state.err = b.message; render(); return; }
        try { localStorage.setItem(GKEY, String(Date.now())); if (b.claim && b.claim_sig) localStorage.setItem(CKEY, JSON.stringify({ code: state.mod.code, claim: b.claim, claim_sig: b.claim_sig })); } catch (e) {}
        state.result = b; state.result.question = question; state.result.answer = answer; state.result.guest = true;
        state.itab = 'alloc'; state.exam = 0; timer.limit = 45;
        // guest_mark_done is counted by the marker itself (counting it here too doubled it)
        beatDone(b);
        go({ m: state.mod.code, q: state.cur.id, v: 'result' });
      }).catch(function (e) {
        state.busy = false;
        if (e.code === 'guest_used') { try { localStorage.setItem(GKEY, 'used'); } catch (x) {} }
        state.err = e.message; state.guestErr = e.code === 'guest_used' || e.code === 'guest_busy'; render();
      });
      return;
    }
    if (state.cur.own) state.cur.question = question;
    state.busy = true; state.busyAt = Date.now(); state.busyAtt = hasAtt; render();
    var rw = state.rewrite && state.rewrite.qkey === draftKey() ? state.rewrite : null;
    track(rw ? 'mark_rewrite' : hasAtt ? 'mark_submit_att' : 'mark_submit');
    var body = { action: 'mark', code: state.mod.code, question: question, question_id: state.cur.id, answer: answer.trim(), minutes: elapsedMin(), practice: true };
    if (timer.on) body.limit = timer.limit; // timing feedback compares the time taken with the time allowed
    if (state.cur.own && state.cur.paper) { body.paper = true; track('paper_own'); }
    if (rw) body.prev_id = rw.id;
    if (hasAtt) body.attachments = t.payload();
    marker(body).then(function (b) {
      state.busy = false; stopTimer(); timer.on = false;
      if (b.refused) { state.err = b.message; render(); return; }
      state.result = b; state.result.question = question; state.result.answer = b.answer || answer;
      state.rewrite = null; state.itab = 'alloc'; state.exam = 0; timer.limit = 45; state.drillText = null; state.drillErr = '';
      if (state.cur.own && state.cur.paper) saveMyQ(question);
      track('mark_done'); beatDone(b); changed();
      loadMine();
      go({ m: state.mod.code, q: state.cur.id || 'own', v: 'result' });
    }).catch(function (e) {
      state.busy = false;
      if (e.signin) { location.href = signinUrl(); return; }
      track('mark_fail');
      state.err = e.message; state.upgrade = e.upgrade; render();
    });
  }
  // Fix-it drill: rewrite only the weakest paragraph (shown next to the same paragraph one class up), put it back into
  // the answer and mark again. The marker judges the new paragraph ("drill") and re-marks the whole answer.
  function submitDrill() {
    var r = state.result, nb = r && r.next_band, el = document.getElementById('mk-drill');
    if (!r || !nb || !nb.original || !el || state.busy) return;
    var txt = el.value.trim(); state.drillErr = ''; state.drillText = el.value; state.drillFor = r.id;
    if (words(txt) < 15) { state.drillErr = 'Write the whole paragraph again (at least a couple of sentences).'; render(); return; }
    if (txt === nb.original.trim()) { state.drillErr = 'Change the paragraph first, using the changes listed above.'; render(); return; }
    if (copied(txt, nb.improved)) { state.drillErr = 'That’s very close to the example on the right. Put it in your own words, or the new mark won’t tell you much.'; render(); return; }
    var full = String(r.answer || '');
    if (full.indexOf(nb.original) < 0) { state.drillErr = 'We couldn’t find that paragraph in your answer any more. Use “Rewrite it and remark” instead.'; render(); return; }
    var answer = full.replace(nb.original, txt), q = r.question;
    state.busy = true; state.busyAt = Date.now(); state.busyAtt = false; render(); track('drill_submit');
    var body = { action: 'mark', code: state.mod.code, question: q, question_id: state.cur && state.cur.id || null, answer: answer, practice: true, prev_id: r.id, focus: { text: txt, was: nb.original, target: nb.target } };
    if (r.paper) body.paper = true;
    marker(body).then(function (b) {
      state.busy = false;
      if (b.refused) { state.drillErr = b.message; render(); return; }
      state.result = b; state.result.question = q; state.result.answer = b.answer || answer;
      state.drillText = null; state.itab = 'alloc';
      saveDraft(draftKey(), answer); // a later full rewrite starts from the improved answer
      track('drill_done'); changed(); loadMine(); render(); window.scrollTo(0, 0);
    }).catch(function (e) {
      state.busy = false;
      if (e.signin) { location.href = signinUrl(); return; }
      state.drillErr = e.message; state.upgrade = e.upgrade; render();
    });
  }
  function startRewrite() {
    var r = state.result;
    state.rewrite = { id: r.id, qkey: draftKey(), mark_low: r.mark_low, mark_high: r.mark_high, cls: r.class, quote: r.rewrite && r.rewrite.quote, task: r.rewrite && r.rewrite.task };
    // start from the answer that was just marked, so only the weak paragraph needs rewriting
    var cur = drafts()[draftKey()];
    if ((!cur || !cur.t) && r.answer && !/^\[Attached:/m.test(r.answer)) saveDraft(draftKey(), r.answer);
    state.err = ''; track('rewrite_start');
    go({ m: state.mod.code, q: state.cur.id || 'own', v: 'answer' });
  }
  function saveReal(id) {
    var el = document.getElementById('mk-real'), v = el ? parseInt(el.value, 10) : NaN;
    if (!(v >= 0 && v <= 100)) return;
    rest('mark_attempts?id=eq.' + id, { method: 'PATCH', auth: true, body: { real_mark: v }, prefer: 'return=minimal' }).then(function () {
      var n = document.getElementById('mk-real-done'); if (n) n.textContent = 'Thanks. This helps us check the marker is accurate.';
      track('mark_realmark');
    }).catch(function () {});
  }
  function deleteAttempt(id) {
    if (!confirm('Delete this marked answer?')) return;
    rest('mark_attempts?id=eq.' + id, { method: 'DELETE', auth: true, prefer: 'return=minimal' }).then(loadMine).catch(function () {});
  }

  // ---------- "where you lost marks": find each quoted sentence in the answer and highlight it ----------
  function findQuote(text, quote) {
    var w = String(quote || '').replace(/[“”"‘’'…]/g, ' ').trim().split(/\s+/).filter(Boolean);
    if (w.length < 3) return null;
    var tries = [w, w.slice(0, 8), w.slice(-8)];
    for (var i = 0; i < tries.length; i++) {
      if (tries[i].length < 3) continue;
      var re = new RegExp(tries[i].map(function (x) { return x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('[\\s“”"‘’\'…]+'), 'i');
      var m = re.exec(text);
      if (m && !/\n\s*\n/.test(m[0])) {
        if (i === 0) return [m.index, m.index + m[0].length];
        // only part of the quote matched: extend to the end (or start) of that sentence
        var s = m.index, e = m.index + m[0].length;
        if (i === 1) { var stop = text.slice(e).search(/[.!?](\s|$)|\n/); e = stop < 0 ? text.length : e + stop + 1; }
        else { var back = text.slice(0, s).search(/[^.!?\n]*$/); s = back < 0 ? s : back; }
        return [s, e];
      }
    }
    return null;
  }
  function annotated(text, lost) {
    var ranges = [];
    lost.forEach(function (l, i) { var r = findQuote(text, l.quote); if (r) ranges.push({ s: r[0], e: r[1], n: i + 1 }); l.found = !!r; });
    ranges.sort(function (a, b) { return a.s - b.s; });
    var out = '', at = 0;
    ranges.forEach(function (r) {
      if (r.s < at) return; // overlapping quote: keep the first
      out += esc(text.slice(at, r.s)) + '<mark class="mk-lost" id="mk-lm' + r.n + '" data-lost="' + r.n + '" title="' + esc(lost[r.n - 1].issue) + '"><sup>' + r.n + '</sup>' + esc(text.slice(r.s, r.e)) + '</mark>';
      at = r.e;
    });
    out += esc(text.slice(at));
    return out.split(/\n{2,}/).map(function (p) { return '<p>' + p.replace(/\n/g, '<br>') + '</p>'; }).join('');
  }

  // ---------- views ----------
  function head() {
    return '<div class="mk-crumbs"><a href="' + BASE + '" data-go="home">' + (HOOKS ? 'Practice' : U().short + ' modules') + '</a>' + (state.mod && state.mod.title ? ' <span>›</span> <a href="' + MBASE + state.mod.code + '" data-go="mod">' + esc(state.mod.code) + '</a>' : '') + '</div>';
  }
  function viewSearch() {
    var mine = HOOKS ? HOOKS.myModules() : [];
    var picks = mine.length ? '<div class="mk-mine"><p class="mk-lab">Your modules</p><ul class="mk-results">' + mine.map(function (m) { return '<li><a href="' + MBASE + m.code + '" data-code="' + m.code + '"><span class="mk-code">' + esc(m.code) + '</span><span class="mk-title">' + esc(m.title) + '</span><span class="mk-meta">' + esc(m.department || '') + ' · ' + esc(levelName(m.level)) + '</span></a></li>'; }).join('') + '</ul></div>' : '';
    if (HOOKS) return '<section class="mk-hero dash"><h1>Practice &amp; marking</h1><p class="lead">Pick a module, work through it topic by topic, and get your answers marked against your department’s criteria.</p>' + picks + '<p class="mk-lab">' + (mine.length ? 'Or find another module' : 'Find a module') + '</p><div class="mk-search"><input id="mk-q" type="search" autocomplete="off" placeholder="e.g. ECON0013, Contract Law, History" value="' + esc(state.q) + '" aria-label="Search UCL modules"><label class="mk-ug"><input type="checkbox" id="mk-ugonly"' + (state.ug ? ' checked' : '') + '> Undergraduate only</label></div><div id="mk-list" aria-live="polite"></div></section>';
    var pn = pubUni ? 'Search ' + PUB_N[pubUni].toLocaleString('en-GB') + ' ' + UNIS[pubUni].short + (pubUni === 'lse' ? ' courses' : ' modules') : 'Search modules at UCL, Imperial, Queen Mary, LSE and King’s';
    var pl = packList.filter(function (p) { return packUni[p.code] && (!pubUni || packUni[p.code] === pubUni); });
    var pk = pl.length ? '<div class="mk-mine mk-packs" id="mk-packs"' + (state.q.trim().length >= 2 ? ' hidden' : '') + '><p class="mk-lab">Full packs · ' + pl.length + ' big first-year ' + (pubUni === 'lse' ? 'courses' : 'modules') + (pubUni ? ' at ' + UNIS[pubUni].short : '') + '</p><p class="mk-fine">Every topic covered in depth: quick recall, exam-style and First-class questions, with an example answer plan for each one, checked twice.' + (canGuest() ? ' <b>Try one marked answer free, no sign-up.</b>' : '') + '</p><ul class="mk-results">' + pl.map(function (p) { return '<li><a href="' + MBASE + p.code + '" data-code="' + p.code + '"><span class="mk-code">' + esc(p.code) + '</span><span class="mk-title">' + esc(packTitles[p.code] || p.code) + '</span><span class="mk-meta">' + (!pubUni && UNIS[packUni[p.code]] ? UNIS[packUni[p.code]].short + ' · ' : '') + 'Full pack · ' + p.questions + ' questions</span></a></li>'; }).join('') + '</ul></div>' : '';
    // signed-out visitors (the home page's "Mark one answer free" lands here via /try): say how the free try works
    var tryLine = canGuest() ? '<p class="mk-trybar"><b>Mark one answer free, no sign-up.</b> Pick a module, choose an exam-style question and write your answer. You’ll get your mark and exactly what would move you up.</p>' : '';
    return '<section class="mk-hero"><span class="kicker">' + pn + '</span><h1>' + (canGuest() ? 'Pick a module to try.' : 'Find your module.') + '</h1>' + tryLine + uniTabs() +
      '<p class="lead">Search by module code, title or department. ' + (pl.length ? 'Full packs cover ' + pl.length + ' big first-year ' + (pubUni === 'lse' ? 'course' : 'module') + (pl.length === 1 ? '' : 's') + '; any other module gets practice questions written the first time a student opens it.' : 'Work through each topic at three levels, write an answer, and get it marked.') + '</p>' +
      '<div class="mk-search mk-stick" role="search"><span class="mk-sicon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg></span><input id="mk-q" type="search" autocomplete="off" placeholder="Code or name, e.g. ECON0013" value="' + esc(state.q) + '" aria-label="Search ' + (pubUni ? UNIS[pubUni].short + ' ' : '') + 'modules">' +
      '<label class="mk-ug"><input type="checkbox" id="mk-ugonly"' + (state.ug ? ' checked' : '') + '> Undergraduate only</label></div>' +
      '<div id="mk-list" aria-live="polite"></div>' + pk + '</section>';
  }
  // full packs whose code or title has every word typed (instant, no network)
  function packMatches(q) {
    var w = q.trim().toLowerCase().split(/\s+/).filter(Boolean), u = listUni();
    if (!w.length || q.trim().length < 2) return [];
    return packList.filter(function (p) {
      if (u && packUni[p.code] && packUni[p.code] !== u) return false;
      var hay = (p.code + ' ' + (packTitles[p.code] || '')).toLowerCase();
      return w.every(function (x) { return hay.indexOf(x) >= 0; });
    });
  }
  function listHtml() {
    var q = state.q.trim();
    if (q.length < 2) return HOOKS || !packList.length ? '<p class="mk-hint">Start typing a module code (like <b>HIST0003</b>), a title or a department.</p>' : '';
    var w = q.toLowerCase().split(/\s+/).filter(Boolean), seen = {}, items = [];
    packMatches(q).forEach(function (p) { seen[p.code] = 1; items.push({ code: p.code, title: packTitles[p.code] || p.code, uni: packUni[p.code], pack: p.questions }); });
    // the last catalogue results, narrowed to the words now typed, stay up until the new ones arrive
    (state.results || []).forEach(function (m) {
      if (seen[m.code]) return;
      var hay = (m.code + ' ' + (m.title || '') + ' ' + (m.department || '')).toLowerCase();
      if (state.searching && !w.every(function (x) { return hay.indexOf(x) >= 0; })) return;
      seen[m.code] = 1; items.push(m);
    });
    if (!items.length) {
      if (state.searching) return '<p class="mk-hint">Searching…</p>';
      if (state.results === null) return '<p class="mk-err">Couldn’t search just now. Try again.</p>';
      return '<p class="mk-hint">No ' + (listUni() ? UNIS[listUni()].short + ' ' : '') + 'modules match that. Try the module code from your timetable' + (listUni() === 'ucl' ? ' or Moodle' : '') + '.</p>' + ownModHtml(q);
    }
    return '<ul class="mk-results">' + items.map(function (m) {
      var meta = m.pack ? (!listUni() && UNIS[m.uni] ? UNIS[m.uni].short + ' · ' : '') + '<b class="mk-packb">Full pack</b> · ' + m.pack + ' questions'
        : (!listUni() && UNIS[m.uni] ? UNIS[m.uni].short + ' · ' : '') + esc(m.department || '') + ' · ' + esc(levelName(m.level)) + (m.credits ? ' · ' + m.credits + ' credits' : m.ects ? ' · ' + m.ects + ' ECTS' : '') + (m.status ? ' · ' + esc(m.status) : '') + (isPack(m.code) ? ' · <b class="mk-packb">Full pack</b>' : '');
      return '<li><a href="/modules/' + m.code + '" data-code="' + m.code + '"><span class="mk-code">' + esc(m.code) + '</span><span class="mk-title">' + esc(m.title) + '</span><span class="mk-meta">' + meta + '</span></a></li>';
    }).join('') + '</ul>' + (state.searching ? '<p class="mk-hint">Searching all modules…</p>' : state.results === null ? '<p class="mk-err">Couldn’t search the full list just now.</p>' : ownModHtml(q, true));
  }
  // Can't find your module? (dashboard only, signed in): add it yourself with its code and name. It's in your modules at
  // once and its questions are written the first time you open it; others find it once it's checked (crowd_cards.sql).
  function ownModHtml(q, small) {
    if (!HOOKS || !HOOKS.addOwn || !getSession() || !listUni()) return '';
    if (!state.ownOpen) return '<p class="mk-own"><button type="button" class="mk-ownb" data-act="ownopen">' + (small ? 'Not in the list? Add your module' : 'Add ' + esc(/^[A-Za-z]{2,}\d/.test(q.trim()) ? q.trim().toUpperCase() : 'your module') + ' yourself') + '</button></p>';
    var guessCode = /^[A-Za-z0-9]{3,12}$/.test(q.trim()) && /\d/.test(q) ? q.trim().toUpperCase() : '';
    return '<form class="mk-card mk-ownf" data-ownf="1"><h3>Add your module</h3><p class="mk-fine">Use the code and name from your timetable or ' + (listUni() === 'ucl' ? 'Moodle' : 'module page') + '. It goes straight into your modules.</p>' +
      '<label class="mk-lab" for="own-code">Module code</label><input id="own-code" name="code" maxlength="12" autocomplete="off" autocapitalize="characters" placeholder="e.g. ECON0013" value="' + esc(guessCode) + '">' +
      '<label class="mk-lab" for="own-title">Module name</label><input id="own-title" name="title" maxlength="140" autocomplete="off" placeholder="e.g. Microeconomics" value="' + esc(guessCode ? '' : q.trim()) + '">' +
      '<div class="mk-row start"><button type="submit" class="btn primary">Add module</button><button type="button" class="btn line" data-act="ownclose">Cancel</button></div><p class="mk-fine" data-ownmsg role="status"></p></form>';
  }
  // Daily progress (Dec 2026, from student feedback): what the student got on each of the last 14 days they studied this
  // module, as a bar per day (UnizyStudy.daily: quick recall / multiple choice as the share right, marked answers by mark).
  var DAY_FMT = { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' };
  function dailyHtml() {
    if (!state.attempts || (!state.attempts.length && !(state.recalls || []).length)) return '';
    var D = ST.daily(state.recalls || [], state.attempts, 14), on = D.filter(function (d) { return d.pct != null; }), today = D[D.length - 1];
    var lastWk = on.filter(function (d) { return D.indexOf(d) >= 7; }), wk = lastWk.length ? Math.round(lastWk.reduce(function (s, d) { return s + d.pct; }, 0) / lastWk.length) : null;
    var head = today.pct != null ? 'Today <b>' + today.pct + '%</b>' : on.length ? 'Last studied ' + esc(on[on.length - 1].date.toLocaleDateString('en-GB', DAY_FMT)) : 'Nothing in the last 2 weeks';
    var col = function (d, i) {
      var lab = d.date.toLocaleDateString('en-GB', DAY_FMT), bits = [];
      if (d.tries) bits.push(d.got + ' of ' + d.tries + ' right');
      if (d.marked) bits.push(d.marked + ' answer' + (d.marked === 1 ? '' : 's') + ' marked, about ' + d.mark);
      var say = lab + ': ' + (d.pct == null ? 'no practice' : d.pct + '% (' + bits.join('; ') + ')');
      var cls = d.pct == null ? ' off' : d.pct >= 70 ? ' hi' : d.pct >= 40 ? ' mid' : ' lo';
      return '<div class="mk-day' + cls + (i === D.length - 1 ? ' today' : '') + '" role="listitem" aria-label="' + esc(say) + '" title="' + esc(say) + '">' +
        '<span class="v">' + (d.pct == null ? '' : d.pct) + '</span><span class="b"><i style="height:' + (d.pct == null ? 0 : Math.max(4, d.pct)) + '%"></i></span><span class="d">' + d.dow + '</span></div>';
    };
    return '<section class="mk-card mk-daily"><div class="mk-dhead"><h2>Daily progress</h2><span>' + head + (wk != null ? ' · This week <b>' + wk + '%</b>' : '') + '</span></div>' +
      '<p class="mk-fine">What you got each day you studied ' + esc(state.mod.code) + ': the share of questions right, and marked answers by their mark.</p>' +
      '<div class="mk-days" role="list" aria-label="Your score each day, last 14 days">' + D.map(col).join('') + '</div></section>';
  }
  function bar(pct, cls) { return '<span class="mk-bar' + (cls ? ' ' + cls : '') + '" role="img" aria-label="' + pct + '% mastered"><i style="width:' + Math.max(0, Math.min(100, pct)) + '%"></i></span>'; }
  function examRow(m) {
    if (!HOOKS || !HOOKS.has(m.code) || !HOOKS.examDate) return '';
    var d = HOOKS.examDate(m.code);
    return '<p class="mk-exam"><label for="mk-exd">Exam date</label><input type="date" id="mk-exd" value="' + esc(d || '') + '">' + (d ? '<b>' + esc(ST.countdown(d)) + '</b>' : '<span>Add it for a countdown on your dashboard</span>') + '</p>';
  }
  function viewModule() {
    var m = state.mod;
    if (m.missing) return head() + '<section class="mk-card"><h1>Module not found</h1><p>We couldn’t find <b>' + esc(m.code) + '</b> in ' + U().cat + '. Check the code and <a href="' + BASE + '" data-go="home">search again</a>.</p></section>';
    if (m.loading) return head() + '<section class="mk-card"><p class="mk-hint">Loading module…</p></section>';
    // in the dashboard you only practise your own university's modules
    if (HOOKS && listUni() && m.uni && m.uni !== listUni() && UNIS[m.uni] && UNIS[listUni()]) return head() + '<section class="mk-card"><h1>' + esc(m.code) + ' is a ' + esc(UNIS[m.uni].short) + ' ' + (m.uni === 'lse' ? 'course' : 'module') + '</h1><p>Your dashboard is set up for ' + esc(UNIS[listUni()].short) + ', so you can only practise ' + esc(UNIS[listUni()].short) + ' modules here. <a href="' + BASE + '" data-go="home">Find a ' + esc(UNIS[listUni()].short) + ' module</a>, or change your university under Account → Change course.</p></section>';
    var html = head();
    var mm = state.topics && state.topics.length ? ST.moduleMastery(state.topics, studyData()) : null, signed = !!getSession();
    if (isMed() && state.topics && state.topics.length && instQs().length) html += !getSession() ? '<div class="mk-trybar"><b>Free, no sign-up.</b> Single best answer and very short answer questions in the format your exams use, marked the moment you answer.</div>' : '';
    else if (canGuest() && state.topics && state.topics.length) html += '<div class="mk-trybar"><b>Try it free, no sign-up.</b> Pick any exam-style or First-class question below, write your answer, and get it marked against ' + U().poss + ' grade bands. One free marked answer.</div>';
    html += '<section class="mk-modhead"><span class="mk-code big">' + esc(m.code) + '</span>' + (isPack(m.code) ? '<span class="mk-packb">Full pack · checked twice</span>' : '') + '<h1>' + esc(m.title) + '</h1>' +
      '<p class="mk-meta">' + esc(m.department || '') + ' · ' + esc(levelName(m.level)) + (m.uni === 'lse' ? (m.credits == 0.5 ? ' · Half unit' : m.credits == 1 ? ' · Full unit' : '') : m.credits ? ' · ' + m.credits + ' credits' : m.ects ? ' · ' + m.ects + ' ECTS' : '') + (m.term ? ' · ' + esc(m.term) : '') + '</p>' +
      (HOOKS ? '<p class="mk-star"><button type="button" class="btn ' + (HOOKS.has(m.code) ? 'line' : 'dark') + ' small" data-act="star">' + (HOOKS.has(m.code) ? '✓ In my modules' : '+ Add to my modules') + '</button>' + (HOOKS.has(m.code) ? ' <a class="mk-tutorlink" href="/dashboard/tutor?m=' + m.code + '">Ask the tutor about ' + esc(m.code) + ' →</a>' : '') + '</p>' : '') +
      examRow(m) +
      (m.summary || (m.uni && m.uni !== 'ucl') ? '<p class="mk-sum">' + esc((m.summary || (m.programmes && m.programmes.length ? 'Taught on ' + m.programmes.slice(0, 3).join(', ') + (m.programmes.length > 3 ? ' and ' + (m.programmes.length - 3) + ' more' : '') + '.' : '')).replace(/\.\.\.$/, '…')) + (m.url ? ' <a href="' + esc(m.url) + '" target="_blank" rel="noopener">' + U().src + '</a>' : '') + '</p>' : '') + '</section>';
    if (SHOW_PARSE && HOOKS && signed) html += '<div class="mk-wmode" role="tablist" aria-label="Workspace mode">' + [['study', 'Study mode', 'Structured topics and practice'], ['parse', 'Parse mode', 'Drop slides, transcripts or notes']].map(function (w) { return '<button type="button" role="tab" data-wmode="' + w[0] + '" aria-selected="' + (state.wmode === w[0]) + '"><b>' + w[1] + '</b><span>' + w[2] + '</span></button>'; }).join('') + '</div>';
    if (SHOW_PARSE && HOOKS && signed && state.wmode === 'parse') return html + parseHtml();
    if (mm && signed) html += '<section class="mk-mastery"><div><b>' + mm.pct + '%</b><span>mastered</span></div>' + bar(mm.pct, 'big') + '<p>' + mm.started + ' of ' + mm.total + ' topics started. ' + (isMed() && instQs().length ? 'Mastery is the share of each topic’s questions you got right on your latest try.' : 'Mastery grows with quick recall and marked answers; a First on the First-class questions takes a topic to 100%.') + '</p></section>';
    if (signed) html += dailyHtml();
    if (SHOW_PARSE && HOOKS && signed) html += unitsHtml(true);
    html += mapHtml();
    html += myqHtml() + papersHtml() + slidesHtml();
    html += attemptsHtml();
    return html;
  }
  function papersHtml() {
    var L = state.papers; if (L === undefined) return '';
    var html = '<section class="mk-card mk-papers" id="mk-papers"><h2>Real past papers</h2>';
    if (L && L.length) html += '<p class="mk-fine">Official past papers from ' + U().short + ' and its departments. Open one, pick a question, then paste it in (or photograph your answer) and get it marked as the real thing.</p><ul class="mk-plinks">' +
      L.map(function (p) { return '<li><a href="' + esc(p.url) + '" target="_blank" rel="noopener" data-plink="1">' + esc(p.title) + '</a>' + (p.years ? ' <span class="mk-py">' + esc(p.years) + '</span>' : '') + (p.access === 'login' ? ' <em>' + esc(U().short) + ' login</em>' : '') + (p.note ? '<small>' + esc(p.note) + '</small>' : '') + '</li>'; }).join('') + '</ul>';
    else html += '<p class="mk-fine">' + U().poss + ' past papers are usually on Moodle or the library website, behind your uni login. Open one there, then paste a question here (or photograph your answer) and get it marked as the real thing.</p>';
    return html + '<div class="mk-row start"><button type="button" class="btn line small" data-act="paper">Practise a real past-paper question</button></div><p class="mk-fine">Real questions come with several parts, mark weights and traps that practice questions rarely copy. The marker checks every part against its marks.</p></section>';
  }
  function slidesHtml() {
    var signed = !!getSession(), sl = state.slides, m = state.mod;
    var html = '<section class="mk-card mk-slides" id="mk-slides"><h2>Your lecture slides</h2><p class="mk-fine">Add your own slides, handouts or notes for ' + esc(m.code) + '. The marker then uses your lecturer’s terms and examples when it marks you, and can write exam questions from what was actually taught this year. Only you can see them.</p>';
    if (!signed) return html + '<div class="mk-row start"><a class="btn line small" href="' + esc(signinUrl()) + '">Sign up free to add your slides</a></div></section>';
    if (sl && sl.length) html += '<ul class="mk-slist">' + sl.map(function (p) { return '<li><span class="mk-sic" aria-hidden="true"></span><b>' + esc(p.title) + '</b><span>' + plural(p.pages || 0, 'page') + '</span><button type="button" class="mk-clear" data-sdel="' + esc(p.id) + '">Remove</button></li>'; }).join('') + '</ul>';
    html += '<input type="file" id="mk-sfile" accept=".pdf,.pptx,.docx,.txt,.md,application/pdf" multiple hidden>' +
      '<div class="mk-row start mk-sbtns"><button type="button" class="btn line small" data-act="sadd"' + (state.sbusy ? ' disabled' : '') + '>' + (state.sbusy ? esc(state.sbusy) : '+ Add slides (PDF, PowerPoint, Word)') + '</button>' +
      (sl && sl.length ? '<button type="button" class="btn primary small" data-act="sq"' + (state.sqbusy || state.sbusy ? ' disabled' : '') + '>' + (state.sqbusy ? 'Writing questions from your slides…' : 'Write exam questions from my slides') + '</button>' : '') + '</div>' +
      (state.serr ? '<p class="mk-err">' + esc(state.serr) + '</p>' : '');
    return html + '</section>';
  }
  function myqHtml() {
    var L = state.myq; if (!L || !L.length) return '';
    return '<section class="mk-card mk-myq" id="mk-myq"><h2>My questions</h2><p class="mk-fine">Real past-paper questions you’ve practised, and questions written from your own slides. Only you can see these.</p><ul class="mk-myql">' + L.map(function (q) {
      var last = (state.attempts || []).filter(function (a) { return a.question === q.question && a.result; })[0];
      return '<li><span class="mk-tag ' + (q.source === 'paper' ? 'e' : 'x') + '">' + (q.source === 'paper' ? 'Past paper' : 'From slides') + '</span><div><p>' + esc(q.question.length > 240 ? q.question.slice(0, 238) + '…' : q.question) + '</p><small>' + esc(q.label || '') + (q.marks ? (q.label ? ' · ' : '') + q.marks + ' marks' : '') + (last ? ' · last time <span class="mk-cls ' + clsSlug(last.result.class) + '">' + esc(last.result.class) + '</span>' : '') + '</small></div><button type="button" class="btn line small" data-myq="' + esc(q.id) + '">' + (last ? 'Try again' : 'Answer it') + '</button></li>';
    }).join('') + '</ul></section>';
  }
  function mapHtml() {
    var m = state.mod, topics = state.topics, qs = state.questions || [], signed = !!getSession();
    var own = '<div class="mk-own"><div><b>Got a past-paper question?</b><span>Paste any question from ' + U().exam + ' past paper or problem sheet and get your answer marked as the real thing.</span></div><div class="mk-row start"><button type="button" class="btn line small" data-act="paper">Real past-paper question</button><button type="button" class="mk-clear" data-act="own">Or any other question</button></div></div>';
    var html = '<section class="mk-card mk-map"><div class="mk-row"><h2>Module Map</h2>' + (topics && topics.length && signed ? '<span class="mk-legend"><i class="r"></i>Not confident <i class="a"></i>Getting there <i class="g"></i>Confident</span>' : '') + '</div>';
    if (topics === null) return html + '<p class="mk-hint">Loading…</p></section>';
    if (!topics.length) {
      if (state.mapBusy) html += '<div class="mk-writing"><span class="spin"></span><div><b>Writing the Module Map for ' + esc(m.code) + '</b><p>Topics in teaching order, each with quick-recall, exam-style and First-class questions. This takes about a minute and is saved for everyone taking ' + esc(m.code) + '. You can paste your own question below in the meantime.</p></div></div>';
      else if (!signed) html += '<p>Sign up free and we’ll set out ' + esc(m.code) + ' topic by topic, with practice questions at three levels: quick recall, exam-style and First-class.</p><a class="btn primary" href="' + esc(signinUrl()) + '">Sign up free to see the questions</a>';
      else html += '<p>' + esc(state.mapMsg || 'The questions for this module aren’t ready yet.') + '</p><button type="button" class="btn primary" data-act="genq">' + (state.mapRetry ? 'Try again' : 'Write the practice questions') + '</button>';
      // older modules may still have a few questions without topics
      var loose0 = qs.filter(function (q) { return q.topic_pos == null && q.tier !== 'foundation'; });
      if (loose0.length) html += '<h3>Practice questions</h3>' + qList(loose0);
      return html + own + '</section>';
    }
    var d = studyData(), tf = state.tierF, med = isMed() && instQs().length > 0; d.qById = ST.index(qs);
    if (isMed()) html += medBar();
    html += '<div class="mk-tiers" role="tablist" aria-label="Filter questions by level">' + (med ? MTIERS : TIERS).map(function (x) {
      var n = qs.filter(function (q) { return q.topic_pos != null && (!med || isInst(q)) && (!x[0] || q.tier === x[0]); }).length;
      return '<button type="button" role="tab" data-tierf="' + x[0] + '" aria-selected="' + (tf === x[0]) + '" class="t-' + (x[0] || 'all') + '"><b>' + x[1] + '</b><span>' + x[2] + ' · ' + n + '</span></button>';
    }).join('') + '</div>';
    var allCards = cardsFor('all');
    if (allCards.length) html += '<div class="mk-fcall"><span class="mk-fcic" aria-hidden="true"></span><div><b>Flashcards for every topic</b><span>' + allCards.length + ' cards written for ' + esc(m.code) + '. Flip each one and say whether you know it; the ones you\u2019re still learning go into your Flashcards deck.</span></div><button type="button" class="btn small mk-fcgo" data-act="learn" data-pos="all">Learn all ' + allCards.length + '</button></div>';
    html += '<ol class="mk-topics' + (tf ? ' tf' : '') + '">' + topics.map(function (t) {
      var pos = t.position, open = !!state.open[pos], ms = ST.topicMastery(pos, d), rg = state.ratings[pos];
      var tq = qs.filter(function (q) { return q.topic_pos === pos && (!med || isInst(q)); }), rs = signed ? ST.ragStatus(ms, rg) : '';
      var warn = signed && rg === 'g' && ms.started && ms.pct < 50 ? '<p class="mk-warn">You rated this green, but you’re at ' + ms.pct + '%. Try the exam-style question to check.</p>' : signed && rg === 'r' && ms.pct >= 70 ? '<p class="mk-good">You rated this red, but you’re at ' + ms.pct + '%. You know more than you think.</p>' : '';
      var top = '<div class="mk-thead"><button type="button" class="mk-ttog" data-topic="' + pos + '" aria-expanded="' + open + '"><span class="mk-tnum">' + (pos + 1) + '</span><span class="mk-ttl"><b>' + esc(t.title) + '</b>' + (t.summary ? '<span>' + esc(t.summary) + '</span>' : '') + '</span><span class="mk-tpct">' + (signed ? (ms.started ? ms.pct + '%' : 'Not started') : tq.length + ' questions') + (signed ? bar(ms.pct) : '') + '</span><span class="mk-chev" aria-hidden="true"></span></button>' +
        (signed ? '<div class="mk-rag" role="group" aria-label="How confident are you on ' + esc(t.title) + '?">' + ['r', 'a', 'g'].map(function (k) { return '<button type="button" class="' + k + (rg === k ? ' on' : '') + '" data-rag="' + k + '" data-pos="' + pos + '" aria-pressed="' + (rg === k) + '" title="' + ST.RAG[k] + '"><span class="sr">' + ST.RAG[k] + '</span></button>'; }).join('') + '</div>' : '') + '</div>';
      var body = '';
      if (open && med) {
        var tv = tq.filter(function (q) { return q.kind === 'vsa' && (!tf || tf === 'foundation'); }), ts = tq.filter(function (q) { return q.kind === 'sba' && q.tier === 'exam' && (!tf || tf === 'exam'); }), th = tq.filter(function (q) { return q.kind === 'sba' && q.tier === 'first' && (!tf || tf === 'first'); });
        var wr = qs.filter(function (q) { return q.topic_pos === pos && !isInst(q) && q.tier !== 'foundation'; });
        body = '<div class="mk-tbody">' + warn + fcStrip(pos) + '<div class="mk-row start mk-tquiz"><button type="button" class="btn dark small" data-act="tquiz" data-pos="' + pos + '">Quiz this topic (' + tq.length + ')</button></div>' +
          (tv.length ? '<div class="mk-tier"><h4><span class="mk-tag f">VSA</span> Very short answer <small>Type 1 to 5 words. Marked instantly.</small></h4>' + instList(tv) + '</div>' : '') +
          (ts.length ? '<div class="mk-tier"><h4><span class="mk-tag e">SBA</span> Single best answer <small>Pick the one best option. Marked instantly.</small></h4>' + instList(ts) + '</div>' : '') +
          (th.length ? '<div class="mk-tier"><h4><span class="mk-tag x">Harder SBA</span> Data and application <small>Interpret the findings, then pick the best answer.</small></h4>' + instList(th) + '</div>' : '') +
          (!tv.length && !ts.length && !th.length ? '<p class="mk-hint">No questions at this level in this topic.</p>' : '') +
          (wr.length && !tf ? '<details class="mk-more"><summary>Written practice (' + wr.length + ') <small>optional, marked in about 20 seconds</small></summary>' + qList(wr) + '</details>' : '') +
          '</div>';
      } else if (open) {
        var rec = tq.filter(function (q) { return q.tier === 'foundation' && (!tf || tf === 'foundation'); }), ex = tq.filter(function (q) { return q.tier === 'exam' && (!tf || tf === 'exam'); }), fc = tq.filter(function (q) { return q.tier === 'first' && (!tf || tf === 'first'); });
        body = '<div class="mk-tbody">' + warn + fcStrip(pos) +
          (rec.length ? '<div class="mk-tier"><h4><span class="mk-tag f">Foundation</span> Quick recall <small>Check yourself, then say how you did. Misses become flashcards.</small></h4><ul class="mk-recall">' + rec.map(recallItem).join('') + '</ul></div>' : '') +
          (ex.length ? '<div class="mk-tier"><h4><span class="mk-tag e">Exam-style</span> Answer under exam conditions <small>Marked against your department’s criteria.</small></h4>' + qList(ex) + '</div>' : '') +
          (fc.length ? '<div class="mk-tier"><h4><span class="mk-tag x">First-Class</span> Stretch question <small>Links topics, weighs arguments or pushes the hard case. This is where 70+ comes from.</small></h4>' + qList(fc) + '</div>' : '') +
          (!rec.length && !ex.length && !fc.length ? '<p class="mk-hint">No ' + esc(tierName(tf)) + ' questions in this topic.</p>' : '') +
          '</div>';
      } else if (warn) body = '<div class="mk-tbody slim">' + warn + '</div>';
      return '<li class="mk-tp' + (open ? ' open' : '') + (rg ? ' rg-' + rg : '') + '" id="mk-t' + pos + '"' + (signed ? ' data-rs="' + rs + '"' : '') + '>' + top + body + '</li>';
    }).join('') + '</ol>';
    var loose = qs.filter(function (q) { return q.topic_pos == null && q.tier !== 'foundation'; });
    if (loose.length) html += '<details class="mk-more"><summary>More practice questions (' + loose.length + ')</summary>' + qList(loose) + '</details>';
    html += own + '<p class="mk-fine">Questions are written for revision from the module’s public description, in the style your department examines. They are not taken from ' + U().short + ' exam papers.</p></section>';
    return html;
  }
  // ---------- Flashcards in every topic (Nov 2026) ----------
  // Ready-made cards from module_flashcards (written with each pack); a topic without them yet falls back to its
  // quick-recall questions. "Still learning" puts the card in the student's spaced-repetition deck (review_cards);
  // "Know it" is remembered on this device so the strip can show progress.
  var KKEY = 'unizy:known:';
  function knownGet(code) { try { return JSON.parse(localStorage.getItem(KKEY + code) || '{}') || {}; } catch (e) { return {}; } }
  function knownSet(code, o) { try { localStorage.setItem(KKEY + code, JSON.stringify(o)); } catch (e) {} }
  function cardsFor(pos) {
    if (pos === 'all') { var all = []; (state.topics || []).forEach(function (t) { all = all.concat(cardsFor(t.position)); }); return all; }
    var own = (state.cards || []).filter(function (c) { return c.topic_pos === pos; });
    if (own.length) return own.map(function (c) { return { k: 'c' + c.id, f: c.front, b: c.back, d: c.diagram || '', tp: pos }; });
    if (isMed()) return [];
    return (state.questions || []).filter(function (q) { return q.topic_pos === pos && q.tier === 'foundation' && q.kind === 'recall' && q.answer; })
      .map(function (q) { return { k: 'q' + q.id, f: q.question, b: q.answer, tp: pos, rec: true }; });
  }
  function fcStrip(pos) {
    var cs = cardsFor(pos); if (!cs.length) return '';
    var kn = knownGet(state.mod.code), n = cs.filter(function (c) { return kn[c.k]; }).length;
    return '<div class="mk-fcs"><span class="mk-fcic" aria-hidden="true"></span><div><b>Flashcards</b><span>' + cs.length + ' card' + (cs.length === 1 ? '' : 's') + (n ? ' · ' + n + ' known' : '') + (cs[0].rec ? ' · from quick recall until this topic’s own cards are written' : '') + '</span>' + (n ? bar(Math.round(100 * n / cs.length)) : '') + '</div><button type="button" class="btn small mk-fcgo" data-act="learn" data-pos="' + pos + '">' + (n && n < cs.length ? 'Keep learning' : n === cs.length ? 'Go through again' : 'Learn the flashcards') + '</button></div>';
  }
  // A card's optional diagram (module_flashcards.diagram, an SVG) is shown as an <img> data URI on the answer side,
  // so nothing inside it can run.
  function diaImg(svg) {
    svg = String(svg || '').trim();
    if (!/^<svg[\s>]/i.test(svg) || svg.length > 30000) return '';
    return '<img class="lx-dia" alt="Diagram for this card" src="data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) + '">';
  }
  function topicTitle(pos) { var t = (state.topics || []).filter(function (x) { return x.position === pos; })[0]; return t ? t.title : ''; }
  function learnOpen(pos, only) {
    var cs = cardsFor(pos); if (only) cs = cs.filter(function (c) { return only.indexOf(c.k) >= 0; });
    if (!cs.length) return;
    if (!only && pos !== 'all') { var kn = knownGet(state.mod.code), todo = cs.filter(function (c) { return !kn[c.k]; }); if (todo.length && todo.length < cs.length) cs = todo.concat(cs.filter(function (c) { return kn[c.k]; })); }
    state.learn = { pos: pos, cards: cs, i: 0, flip: false, known: [], learning: [], done: false };
    track('fc_learn_' + (pos === 'all' ? 'all' : 'topic'));
    learnRender();
  }
  function learnClose() {
    try { var u = new URL(location.href); if (u.searchParams.has('learn')) { u.searchParams.delete('learn'); history.replaceState(history.state, '', u.pathname + u.search + u.hash); } } catch (e) {}
    state.learn = null; var el = document.getElementById('mk-learn'); if (el) el.remove(); document.documentElement.classList.remove('mk-lock'); render(); }
  function learnAnswer(know) {
    var L = state.learn; if (!L || L.done) return;
    var c = L.cards[L.i], code = state.mod.code, kn = knownGet(code);
    if (know) { L.known.push(c.k); kn[c.k] = 1; }
    else {
      L.learning.push(c.k); delete kn[c.k];
      if (getSession()) rest('review_cards?on_conflict=user_id,code,front', { method: 'POST', auth: true, prefer: 'resolution=ignore-duplicates,return=minimal', body: { user_id: uid(), code: code, topic_pos: c.tp, front: c.f.slice(0, 600), back: c.b.slice(0, 1200) } }).then(changed).catch(function () {});
    }
    knownSet(code, kn); track(know ? 'fc_know' : 'fc_learning');
    if (L.i + 1 >= L.cards.length) L.done = true; else { L.i++; L.flip = false; L.fix = false; }
    learnRender();
  }
  function learnRender() {
    var L = state.learn; if (!L) return;
    var el = document.getElementById('mk-learn');
    if (!el) { el = document.createElement('div'); el.id = 'mk-learn'; el.className = 'lx'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); document.body.appendChild(el); el.addEventListener('click', learnClick); el.addEventListener('submit', learnFixSubmit); }
    document.documentElement.classList.add('mk-lock');
    var m = state.mod, where = L.pos === 'all' ? 'All topics' : 'Topic ' + (L.pos + 1) + ': ' + topicTitle(L.pos);
    var head = '<div class="lx-top"><div class="lx-where"><b>' + esc(m.code) + ' flashcards</b><span>' + esc(where) + '</span></div><button type="button" class="lx-x" data-lx="close" aria-label="Close flashcards">×</button></div>';
    var html;
    if (L.done) {
      var nk = L.known.length, nl = L.learning.length, signed = !!getSession();
      var nextPos = typeof L.pos === 'number' ? L.pos + 1 : null, hasNext = nextPos != null && cardsFor(nextPos).length > 0;
      html = head + '<div class="lx-end"><div class="lx-ring" style="--p:' + Math.round(100 * nk / L.cards.length) + '"><b>' + nk + '/' + L.cards.length + '</b><span>known</span></div>' +
        '<h3>' + (nl ? 'Nice work. ' + nl + ' still to learn.' : 'You know every card here.') + '</h3>' +
        '<p>' + (nl ? (signed ? 'The ' + (nl === 1 ? 'card' : nl + ' cards') + ' you’re still learning ' + (nl === 1 ? 'is' : 'are') + ' in your Flashcards deck and will come back just before you’d forget ' + (nl === 1 ? 'it' : 'them') + '.' : 'Sign up free to save the cards you’re still learning, so they come back just before you’d forget them.') : 'Try the topic’s exam-style question to check you can use it under exam conditions.') + '</p>' +
        '<div class="lx-acts">' + (nl ? '<button type="button" class="btn primary" data-lx="again">Go again with the ' + nl + '</button>' : '') + (hasNext ? '<button type="button" class="btn ' + (nl ? 'line' : 'primary') + '" data-lx="next" data-pos="' + nextPos + '">Next topic</button>' : '') +
        (!signed && nl ? '<a class="btn line" href="' + esc(signinUrl()) + '">Sign up free</a>' : '') + '<button type="button" class="btn line" data-lx="close">Done</button></div></div>';
    } else {
      var c = L.cards[L.i], pct = Math.round(100 * L.i / L.cards.length);
      html = head + '<div class="lx-prog"><span><i style="width:' + pct + '%"></i></span><b>' + (L.i + 1) + ' / ' + L.cards.length + '</b></div>' +
        '<button type="button" class="lx-card' + (L.flip ? ' flip' : '') + '" data-lx="flip" aria-live="polite">' +
        (L.pos === 'all' ? '<span class="lx-tp">' + esc(topicTitle(c.tp)) + '</span>' : '') +
        (L.flip ? '<span class="lx-qs">' + esc(c.f) + '</span><span class="lx-a">' + esc(c.b) + '</span>' + diaImg(c.d) : '<span class="lx-q">' + esc(c.f) + '</span><span class="lx-hint">Tap or press Space to see the answer</span>') + '</button>' +
        (L.flip ? '<div class="lx-btns"><button type="button" class="lx-b lx-no" data-lx="no" title="Keyboard: 1"><b>Still learning</b><span>Goes in your deck</span></button><button type="button" class="lx-b lx-yes" data-lx="yes" title="Keyboard: 2"><b>Know it</b><span>Next card</span></button></div>'
          : '<div class="lx-btns"><button type="button" class="btn primary lx-show" data-lx="flip">Show answer</button></div>');
    }
    if (!L.done) html += fixHtml(L);
    el.innerHTML = '<div class="lx-box">' + html + '</div>';
    var f = el.querySelector(L.done ? '.lx-acts .btn' : (L.flip ? '.lx-yes' : '.lx-show')); if (f) try { f.focus({ preventScroll: true }); } catch (e) {}
  }
  // Spotted a mistake on one of the module's ready-made cards? Suggest a fix (rpc/suggest_card with p_target). It's
  // checked before the card changes for everyone (supabase/sql/crowd_cards.sql).
  function fixHtml(L) {
    var c = L.cards[L.i]; if (!c || !L.flip || c.k.charAt(0) !== 'c' || !getSession()) return '';
    if (L.fixMsg && L.fixMsg.k === c.k) return '<p class="lx-fixmsg" role="status">' + esc(L.fixMsg.t) + '</p>';
    if (!L.fix) return '<p class="lx-fixl"><button type="button" class="lx-fixb" data-lx="fix">Spotted a mistake? Suggest a fix</button></p>';
    return '<form class="lx-fix" data-lxfix="1"><label class="mk-lab" for="lx-ff">Front</label><textarea id="lx-ff" name="front" rows="2" maxlength="600">' + esc(c.f) + '</textarea>' +
      '<label class="mk-lab" for="lx-fb">Back</label><textarea id="lx-fb" name="back" rows="3" maxlength="1200">' + esc(c.b) + '</textarea>' +
      '<div class="mk-row start"><button type="submit" class="btn primary small">Send fix</button><button type="button" class="btn line small" data-lx="fixx">Cancel</button></div></form>';
  }
  function learnFixSubmit(e) {
    var L = state.learn, f = e.target; if (!L || !f.hasAttribute || !f.hasAttribute('data-lxfix')) return;
    e.preventDefault();
    var c = L.cards[L.i], btn = f.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Sending…';
    rest('rpc/suggest_card', { method: 'POST', auth: true, body: { p_code: state.mod.code, p_front: f.front.value, p_back: f.back.value, p_target: +c.k.slice(1) } })
      .then(function (d) { return d || {}; }, function () { return { ok: false, message: 'Couldn’t send that just now. Try again later.' }; })
      .then(function (d) { if (state.learn !== L) return; L.fix = false; L.fixMsg = { k: c.k, t: d.message || (d.ok ? 'Thanks, sent.' : 'Couldn’t send that.') }; if (d.ok) track('card_fix'); learnRender(); });
  }
  function learnClick(e) {
    var L = state.learn; if (!L) return;
    if (e.target.id === 'mk-learn') { learnClose(); return; }
    var b = e.target.closest('[data-lx]'); if (!b) return;
    var k = b.getAttribute('data-lx');
    if (k === 'close') learnClose();
    else if (k === 'flip') { L.flip = !L.flip; learnRender(); }
    else if (k === 'fix') { L.fix = true; learnRender(); var t = document.getElementById('lx-ff'); if (t) t.focus(); }
    else if (k === 'fixx') { L.fix = false; learnRender(); }
    else if (k === 'yes' || k === 'no') learnAnswer(k === 'yes');
    else if (k === 'again') learnOpen(L.pos, L.learning.slice());
    else if (k === 'next') { var np = +b.getAttribute('data-pos'); state.open[np] = true; learnOpen(np); }
  }
  document.addEventListener('keydown', function (e) {
    var L = state.learn; if (!L) return;
    if (e.key === 'Escape') { e.preventDefault(); if (L.fix) { L.fix = false; learnRender(); } else learnClose(); return; }
    if (/^(INPUT|TEXTAREA)$/.test((e.target && e.target.tagName) || '')) return; // typing a fix
    if (L.done || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === ' ' || e.key === 'Enter') { if (e.target.closest && e.target.closest('.lx-b')) return; e.preventDefault(); L.flip = !L.flip; learnRender(); }
    else if (L.flip && (e.key === '1' || e.key === 'ArrowLeft')) { e.preventDefault(); learnAnswer(false); }
    else if (L.flip && (e.key === '2' || e.key === 'ArrowRight')) { e.preventDefault(); learnAnswer(true); }
  });

  // Tiered practice: the three levels as grade targets
  var TIERS = [['', 'All levels', 'Every question'], ['foundation', 'Pass (50%)', 'Quick recall'], ['exam', 'Merit (60%)', 'Exam-style'], ['first', '1st Class (70%+)', 'Stretch']];
  var MTIERS = [['', 'All questions', 'Single best answer'], ['exam', 'Single best answer', 'SBA'], ['first', 'Harder SBA', 'Data and application']];

  // ---------- Parse mode: lecture slides, transcripts or notes → micro-units with flashcards ----------
  var UKEY = 'unizy:units:';
  function unitsGet(code) { try { return JSON.parse(localStorage.getItem(UKEY + code) || 'null'); } catch (e) { return null; } }
  function unitsSet(code, v) { try { if (v) localStorage.setItem(UKEY + code, JSON.stringify(v)); else localStorage.removeItem(UKEY + code); } catch (e) {} }
  function ptray() { return window.UnizyAttach ? window.UnizyAttach.tray('parse:' + state.mod.code) : null; }
  function parseHtml() {
    var m = state.mod, t = ptray();
    var html = '<section class="mk-card mk-parse"><div class="mk-row"><h2>Turn your material into study units</h2></div><p class="mk-sub">Drop lecture slides, a Moodle transcript or your raw notes for ' + esc(m.code) + '. You get short study units with the key points, and flashcards you can add to your ' + esc(m.code) + ' deck in one click.</p>' +
      '<div class="mk-drop"><div class="mk-dropin"><span class="mk-dropic" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg></span><b>Drag &amp; drop slides, transcripts or notes</b><span>PDF, Word, text or photos of slides</span></div>' + (t ? t.html() : '') +
      '<label class="mk-lab" for="mk-ptext">…or paste text</label><textarea id="mk-ptext" rows="6" placeholder="Paste a lecture transcript, your notes or the text of the slides">' + esc(state.ptext[m.code] || '') + '</textarea></div>' +
      (state.perr ? '<p class="mk-err">' + state.perr + '</p>' : '') +
      '<div class="mk-row end"><span class="mk-fine">Counts as one tutor question (more for long PDFs). Your units stay on this device until you remove them.</span>' + (state.pbusy ? '<p class="mk-busy"><span class="spin"></span>Reading your material… about 30 seconds</p>' : '<button type="button" class="btn primary td-go" data-act="parse">Make study units<span class="arr" aria-hidden="true">→</span></button>') + '</div></section>';
    return html + unitsHtml(false);
  }
  function unitsHtml(compact) {
    var u = unitsGet(state.mod.code);
    if (!u || !u.units || !u.units.length) return '';
    var cards = 0, added = 0; u.units.forEach(function (x) { cards += (x.cards || []).length; if (x.added) added += (x.cards || []).length; });
    var body = '<ol class="mk-units">' + u.units.map(function (x, i) {
      return '<li><span class="mk-tnum">' + (i + 1) + '</span><div><b>' + esc(x.title) + '</b>' + (x.summary ? '<p>' + esc(x.summary) + '</p>' : '') + (x.points && x.points.length ? '<ul>' + x.points.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul>' : '') +
        (x.cards && x.cards.length ? '<details class="mk-ucards"><summary>' + x.cards.length + ' flashcard' + (x.cards.length === 1 ? '' : 's') + (x.added ? ' · in your deck' : '') + '</summary><ul>' + x.cards.map(function (c) { return '<li><b>' + esc(c.front) + '</b><span>' + esc(c.back) + '</span></li>'; }).join('') + '</ul></details>' : '') + '</div></li>';
    }).join('') + '</ol>';
    var act = '<div class="mk-row start">' + (added < cards ? '<button type="button" class="btn dark small" data-act="ucards">Add ' + (cards - added) + ' flashcards to my ' + esc(state.mod.code) + ' deck</button>' : '<a class="btn line small" href="/dashboard/cards?m=' + state.mod.code + '">✓ In your deck · review them</a>') + '<button type="button" class="mk-clear" data-act="uclear">× Remove these units</button></div>';
    if (compact) return '<details class="mk-card mk-unitsbox"><summary><h2>Your parsed notes</h2><span>' + u.units.length + ' study units' + (u.source ? ' from ' + esc(u.source) : '') + '</span></summary>' + body + act + '</details>';
    return '<section class="mk-card"><div class="mk-row"><h2>' + u.units.length + ' study units</h2><span class="mk-fine">' + (u.source ? 'From ' + esc(u.source) : '') + '</span></div>' + body + act + '</section>';
  }
  function parseJsonText(t) {
    t = String(t || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    try { return JSON.parse(t); } catch (e) {}
    var a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (e) {} }
    return null;
  }
  function runParse() {
    var m = state.mod, t = ptray(), text = (state.ptext[m.code] || '').trim(), hasAtt = !!(t && t.count());
    state.perr = '';
    if (!hasAtt && text.split(/\s+/).length < 40) { state.perr = 'Add some slides or notes first (a few paragraphs at least).'; render(); return; }
    if (hasAtt && t.busy()) { state.perr = 'Your files are still being prepared. Try again in a moment.'; render(); return; }
    if (text.length > 60000) text = text.slice(0, 60000);
    var source = hasAtt ? t.summary() : 'pasted notes';
    var prompt = 'Turn this lecture material for ' + m.code + ' ' + (m.title || '') + ' (' + U().short + ', ' + (m.department || '') + ') into structured revision micro-units for a student.\n\n' +
      (text ? '<material>\n' + text + '\n</material>\n\n' : '') + (hasAtt ? 'The material is ' + (text ? 'also ' : '') + 'in the attached files.\n\n' : '') +
      'Rules:\n- 4 to 10 units, in the order the material teaches them. Each unit covers one idea, model, case, method or argument.\n- "title" under 8 words. "summary" one sentence under 30 words. "points" = 3 to 6 key points the student must know, each under 25 words, exam-useful (definitions, mechanisms, conditions, key evidence, common confusions).\n- "cards" = 2 or 3 flashcards per unit: "front" a short question (under 20 words), "back" the answer (under 40 words).\n- Use what is in the material, plus only well-established facts needed to make it clear. Never invent cases, studies, statistics or quotations.\n- If the material is not study material, return {"units": []}.\n\nReturn one JSON object: {"units": [{"title": "...", "summary": "...", "points": ["..."], "cards": [{"front": "...", "back": "..."}]}]}';
    state.pbusy = true; render(); track('parse_start');
    token().then(function (tk) {
      if (!tk) { var e = new Error('signin'); e.signin = true; throw e; }
      return fetch(CFG.supabaseUrl + '/functions/v1/ai', { method: 'POST', headers: { apikey: CFG.anonKey, Authorization: 'Bearer ' + tk, 'Content-Type': 'application/json' }, body: JSON.stringify({ input: prompt, kind: 'notes', json: true, cache: false, stream: false, attachments: hasAtt ? t.payload() : undefined }) });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (b) { if (!r.ok) { var e = new Error(b.message || 'That didn’t work. Try again.'); e.upgrade = !!b.upgrade; throw e; } return b; });
    }).then(function (b) {
      state.pbusy = false;
      var out = parseJsonText(b.text), units = out && Array.isArray(out.units) ? out.units : null;
      if (!units) { state.perr = 'We couldn’t read the result. Try again.'; render(); return; }
      units = units.filter(function (x) { return x && x.title; }).slice(0, 12).map(function (x) {
        return { title: String(x.title).slice(0, 120), summary: String(x.summary || '').slice(0, 300), points: (Array.isArray(x.points) ? x.points : []).slice(0, 8).map(function (p) { return String(p).slice(0, 300); }),
          cards: (Array.isArray(x.cards) ? x.cards : []).filter(function (c) { return c && c.front && c.back; }).slice(0, 4).map(function (c) { return { front: String(c.front).slice(0, 300), back: String(c.back).slice(0, 600) }; }) };
      });
      if (!units.length) { state.perr = 'That doesn’t look like lecture material. Try your slides or notes.'; render(); return; }
      unitsSet(m.code, { at: Date.now(), source: source, units: units });
      if (t) t.clear(); state.ptext[m.code] = '';
      track('parse_done'); render();
    }).catch(function (e) {
      state.pbusy = false;
      if (e.signin) { location.href = signinUrl(); return; }
      state.perr = esc(e.message); render();
    });
  }
  function addUnitCards() {
    var m = state.mod, u = unitsGet(m.code); if (!u) return;
    var rows = []; u.units.forEach(function (x) { if (!x.added) (x.cards || []).forEach(function (c) { rows.push({ user_id: uid(), code: m.code, topic_pos: null, front: c.front, back: c.back }); }); });
    if (!rows.length) return;
    rest('review_cards?on_conflict=user_id,code,front', { method: 'POST', auth: true, prefer: 'resolution=ignore-duplicates,return=minimal', body: rows }).then(function () {
      u.units.forEach(function (x) { x.added = true; }); unitsSet(m.code, u); track('parse_cards'); changed(); render();
    }).catch(function (e) { state.perr = esc(e.message); render(); });
  }

  function recallItem(q) {
    var shown = !!state.shown[q.id], last = (state.recalls || []).filter(function (r) { return r.question_id === q.id; })[0];
    return '<li><p class="mk-rq">' + esc(q.question) + (last ? ' <span class="mk-rlast ' + (last.got ? 'ok' : 'no') + '">' + (last.got ? '✓ Got it' : '✗ Not yet') + '</span>' : '') + '</p>' +
      (shown ? '<div class="mk-ra"><p>' + esc(q.answer || '') + '</p><div class="mk-row start"><span class="mk-rhow">How did you do?</span><button type="button" class="btn dark small" data-recall="' + q.id + '" data-got="1">Got it</button><button type="button" class="btn line small" data-recall="' + q.id + '" data-got="0">Not yet</button></div></div>'
        : '<button type="button" class="mk-reveal" data-show="' + q.id + '">Show answer</button>') + '</li>';
  }
  function qList(list) {
    return '<ol class="mk-qs">' + list.map(function (q) {
      var ma = modelAnswers[q.id], mine = (state.attempts || []).filter(function (a) { return a.question_id === q.id; })[0];
      return '<li><div><span class="mk-topic">' + esc(kindName(q.kind)) + (q.steps && q.steps.length ? ' · step-by-step help' : '') + (ma ? ' · <b class="mk-badge">First-class model answer</b>' : q.answer ? ' · example answer plan' : '') + (mine && mine.result ? ' · your best so far <span class="mk-cls ' + clsSlug(mine.result.class) + '">' + esc(mine.result.class) + '</span>' : '') + '</span><p>' + esc(q.question) + '</p></div><button type="button" class="btn dark small" data-q="' + q.id + '">' + (mine ? 'Try again' : 'Answer this') + '</button></li>';
    }).join('') + '</ol>';
  }
  function attemptsHtml() {
    var a = state.attempts;
    if (!a || !a.length) return '';
    var pts = a.slice().reverse().map(function (x) { var r = x.result || {}; return (r.mark_low + r.mark_high) / 2; });
    var spark = '';
    if (pts.length > 1) {
      var w = 240, h = 54, min = 30, max = 85, step = w / (pts.length - 1);
      var y = function (v) { return h - 4 - (Math.max(min, Math.min(max, v)) - min) / (max - min) * (h - 8); };
      spark = '<svg class="mk-spark" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="Your marks over time"><line x1="0" x2="' + w + '" y1="' + y(70) + '" y2="' + y(70) + '" class="l70"/><line x1="0" x2="' + w + '" y1="' + y(60) + '" y2="' + y(60) + '" class="l60"/><polyline points="' + pts.map(function (v, i) { return (i * step).toFixed(1) + ',' + y(v).toFixed(1); }).join(' ') + '"/></svg>';
    }
    return '<section class="mk-card"><div class="mk-row"><h2>Your marked answers</h2>' + spark + '</div><ul class="mk-hist">' + a.map(function (x) {
      var r = x.result || {};
      return '<li><span class="mk-cls ' + clsSlug(r.class) + '">' + esc(r.class || '?') + '</span><span class="mk-hq">' + esc(String(x.question).slice(0, 140)) + (String(x.question).length > 140 ? '…' : '') + '</span><span class="mk-hm">' + (r.mark_low != null ? r.mark_low + '–' + r.mark_high : '') + ' · ' + new Date(x.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + '</span><button type="button" class="mk-x" data-del="' + x.id + '" aria-label="Delete this marked answer">×</button></li>';
    }).join('') + '</ul></section>';
  }
  // ---------- maths / code formatting toolbar for the answer box ----------
  var SUP = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ', x: 'ˣ', t: 'ᵗ', k: 'ᵏ', a: 'ᵃ', b: 'ᵇ', T: 'ᵀ' };
  var SUB = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉', '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎', t: 'ₜ', i: 'ᵢ', n: 'ₙ', x: 'ₓ', k: 'ₖ', a: 'ₐ', e: 'ₑ', j: 'ⱼ' };
  var FMT = [
    ['Maths', [['sup', 'xⁿ', 'Superscript (select text first)'], ['sub', 'xₙ', 'Subscript (select text first)'], ['frac', 'a⁄b', 'Fraction'], ['√', '√', 'Square root'], ['±', '±'], ['×', '×'], ['÷', '÷'], ['≤', '≤'], ['≥', '≥'], ['≠', '≠'], ['≈', '≈'], ['∞', '∞'], ['Σ', 'Σ', 'Sum'], ['∫', '∫', 'Integral'], ['∂', '∂', 'Partial'], ['→', '→'], ['⇒', '⇒'], ['∴', '∴', 'Therefore']]],
    ['Greek', [['α', 'α'], ['β', 'β'], ['γ', 'γ'], ['δ', 'δ'], ['Δ', 'Δ'], ['ε', 'ε'], ['θ', 'θ'], ['λ', 'λ'], ['μ', 'μ'], ['π', 'π'], ['ρ', 'ρ'], ['σ', 'σ'], ['ω', 'ω']]],
    ['Code', [['code', '`x`', 'Inline code'], ['block', '{ }', 'Code block'], ['mono', 'Mono', 'Monospace answer box']]],
    ['Structure', [['bullet', '•', 'Bullet point'], ['num', '1.', 'Numbered point']]]
  ];
  function toolbarHtml() {
    return '<div class="mk-fmt" role="toolbar" aria-label="Maths and code formatting">' + FMT.map(function (g) {
      return '<div class="mk-fg"><span class="mk-fgl">' + g[0] + '</span>' + g[1].map(function (b) { return '<button type="button" data-fmt="' + esc(b[0]) + '" title="' + esc(b[2] || b[1]) + '"' + (b[0] === 'mono' ? ' aria-pressed="' + state.mono + '"' : '') + '>' + esc(b[1]) + '</button>'; }).join('') + '</div>';
    }).join('') + '</div>';
  }
  function applyFmt(kind) {
    var ta = document.getElementById('mk-answer'); if (!ta) return;
    if (kind === 'mono') { state.mono = !state.mono; ta.classList.toggle('mono', state.mono); var mb = root.querySelector('[data-fmt="mono"]'); if (mb) mb.setAttribute('aria-pressed', state.mono); return; }
    var s = ta.selectionStart, e = ta.selectionEnd, sel = ta.value.slice(s, e), ins = kind, caret = null;
    var map = function (m, txt) { var ok = txt.split('').every(function (ch) { return m[ch]; }); return ok ? txt.split('').map(function (ch) { return m[ch]; }).join('') : null; };
    var lineStart = ta.value.lastIndexOf('\n', s - 1) + 1, atLine = s === lineStart;
    if (kind === 'sup') { ins = sel ? (map(SUP, sel) || '^(' + sel + ')') : '^()'; if (!sel) caret = 2; }
    else if (kind === 'sub') { ins = sel ? (map(SUB, sel) || '_(' + sel + ')') : '_()'; if (!sel) caret = 2; }
    else if (kind === 'frac') { ins = sel ? '(' + sel + ')/()' : '()/()'; caret = sel ? ins.length - 1 : 1; }
    else if (kind === '√') { ins = '√(' + sel + ')'; if (!sel) caret = 2; }
    else if (kind === 'Σ') ins = sel ? 'Σ(' + sel + ')' : 'Σ';
    else if (kind === 'code') { ins = '`' + sel + '`'; if (!sel) caret = 1; }
    else if (kind === 'block') { ins = (atLine ? '' : '\n') + '```\n' + (sel || '') + '\n```\n'; if (!sel) caret = (atLine ? 0 : 1) + 4; }
    else if (kind === 'bullet') ins = (atLine ? '' : '\n') + '• ' + sel;
    else if (kind === 'num') ins = (atLine ? '' : '\n') + '1. ' + sel;
    else if (sel) ins = kind + sel;
    ta.focus(); ta.setRangeText(ins, s, e, 'end');
    if (caret != null) { ta.selectionStart = ta.selectionEnd = s + caret; }
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    track('fmt_' + (kind.length > 2 ? kind : 'sym'));
  }

  // ---------- the inspector: evaluation, mark scheme / allocation, model answer, examiner warnings ----------
  var BANDS = [['Fail', 0, 40, 'fail'], ['Third', 40, 50, 'third'], ['2:2', 50, 60, 'l2'], ['2:1', 60, 70, 'u2'], ['First', 70, 100, 'first']];
  function scaleHtml(lo, hi) {
    var pos = function (v) { return Math.max(0, Math.min(100, (v - 25) / 60 * 100)); };
    return '<div class="mk-scale" aria-hidden="true"><div class="mk-sbar">' + BANDS.map(function (b) { return '<span class="' + b[3] + '" style="left:' + pos(b[1]) + '%;width:' + (pos(b[2]) - pos(b[1])) + '%"></span>'; }).join('') +
      (lo != null ? '<i class="mk-srange" style="left:' + pos(lo) + '%;width:' + Math.max(1.5, pos(hi) - pos(lo)) + '%"></i>' : '') + '</div><div class="mk-slab">' + BANDS.map(function (b) { return '<span style="left:' + pos(b[1] === 0 ? 25 : b[1]) + '%">' + (b[1] ? b[1] : '') + '</span>'; }).join('') + '</div></div>';
  }
  function itabs(list) {
    return '<div class="mk-itabs" role="tablist">' + list.map(function (t) { return '<button type="button" role="tab" data-itab="' + t[0] + '" aria-selected="' + (state.itab === t[0]) + '">' + t[1] + '</button>'; }).join('') + '</div>';
  }
  function warnHtml(list, label) {
    return list.map(function (w) { return '<p class="mk-wcall"><b>' + (label || 'Examiner warning') + '</b>' + esc(w) + '</p>'; }).join('');
  }
  function prevForCur() { var c = state.cur; return c && c.id ? (state.attempts || []).filter(function (a) { return a.question_id === c.id && a.result; }) : []; }
  function inspectorBefore() {
    var c = state.cur, q = c && c.id ? (state.questions || []).filter(function (x) { return x.id === c.id; })[0] : null, ex = !!state.exam;
    var prev = prevForCur(), best = null;
    prev.forEach(function (a) { var m = (a.result.mark_low + a.result.mark_high) / 2; if (!best || m > (best.result.mark_low + best.result.mark_high) / 2) best = a; });
    var html = '<aside class="mk-insp" aria-label="Mark scheme and feedback"><div class="mk-eval wait"><span class="mk-ilab">Evaluation</span>' +
      (best ? '<p class="mk-ebest">Your best so far <span class="mk-cls ' + clsSlug(best.result.class) + '">' + esc(best.result.class) + '</span> ' + best.result.mark_low + '–' + best.result.mark_high + '</p>' : '<p class="mk-epl">Your grade band and mark range appear here when it’s marked.</p>') +
      scaleHtml(best ? best.result.mark_low : null, best ? best.result.mark_high : null) + '</div>';
    if (ex) return html + '<div class="mk-ibody"><div class="mk-exlock"><b>Exam conditions</b><p>The mark scheme, model answer and examiner warnings unlock when your answer is marked.</p></div></div></aside>';
    if (['scheme', 'model', 'warn'].indexOf(state.itab) < 0) state.itab = 'scheme';
    var warns = []; prev.forEach(function (a) { (a.result.warnings || []).forEach(function (w) { if (warns.indexOf(w) < 0) warns.push(w); }); });
    html += itabs([['scheme', 'Mark scheme'], ['model', 'Model answer'], ['warn', 'Warnings' + (warns.length ? ' (' + warns.length + ')' : '')]]) + '<div class="mk-ibody">';
    if (state.itab === 'scheme') {
      if (q && q.guide) html += '<p class="mk-fine">What each band needs on this question:</p><dl class="mk-guide2"><dt><span class="mk-cls first">First</span></dt><dd>' + esc(q.guide.first) + '</dd><dt><span class="mk-cls u2">2:1</span></dt><dd>' + esc(q.guide.two_one) + '</dd><dt><span class="mk-cls l2">2:2</span></dt><dd>' + esc(q.guide.two_two) + '</dd></dl>';
      else html += '<p class="mk-fine">Marked against ' + (state.mod.department ? esc(state.mod.department) + '’s published criteria (where it has them) and ' : '') + U().poss + ' grade bands for ' + esc(levelName(state.mod.level)) + '.</p>';
      html += '<p class="mk-fine">You get a line-by-line mark allocation with your result.</p>';
    } else if (state.itab === 'model') {
      var ma = c && c.id ? modelAnswers[c.id] : null;
      var qa = q && q.tier !== 'foundation' && q.answer ? q.answer : '';
      html += ma ? '<details class="mk-acc"><summary>Reveal the First-class model answer <small>(spoiler)</small></summary><p class="mk-author">By ' + esc(ma.author_name) + (ma.author_mark ? ', who scored ' + ma.author_mark : '') + '.</p><div class="mk-prose">' + paras(ma.answer) + '</div></details>'
        : qa ? '<details class="mk-acc"><summary>Reveal an example First-class answer plan <small>(spoiler)</small></summary>' + planHtml(qa) + '<p class="mk-fine">A plan for this question, written to its mark scheme and checked twice. Try it yourself first: the plan is the shape of a First, not the words.</p></details>'
        : '<p class="mk-fine">A First-class plan and a model paragraph for your weakest part come back with your marking. Try it yourself first.</p>';
    } else html += warns.length ? warnHtml(warns) : '<p class="mk-fine">Examiner warnings for this question (the traps students most often fall into) appear after your first marking.</p>';
    return html + '</div></aside>';
  }
  function inspectorAfter(r, q, ma) {
    var lost = r.lost || [], al = r.allocation || [], warns = r.warnings || [];
    if (['alloc', 'model', 'warn'].indexOf(state.itab) < 0) state.itab = 'alloc';
    var html = '<aside class="mk-insp" aria-label="Your evaluation"><div class="mk-eval ' + clsSlug(r.class) + '"><span class="mk-ilab">Evaluation</span><div class="mk-everd"><span class="mk-cls big ' + clsSlug(r.class) + '">' + esc(r.class) + '</span><div><b>' + r.mark_low + '–' + r.mark_high + '</b><span>predicted mark range</span></div></div>' + scaleHtml(r.mark_low, r.mark_high);
    if (r.prev && r.prev.mark_low != null) {
      var dm = (r.mark_low + r.mark_high) / 2 - (r.prev.mark_low + r.prev.mark_high) / 2;
      html += '<p class="mk-delta ' + (dm > 0 ? 'up' : dm < 0 ? 'down' : '') + '">' + (dm > 0 ? '▲ Up ' + plural(Math.round(dm), 'mark') : dm < 0 ? '▼ Down ' + plural(Math.round(-dm), 'mark') : 'Same mark') + ' from ' + r.prev.mark_low + '–' + r.prev.mark_high + '</p>';
    }
    html += '<p class="mk-efine">Practice estimate against ' + (r.rubric && !/-wide$/.test(r.rubric) ? esc(r.rubric) + ' criteria and ' : '') + U().poss + ' grade bands. Not an official mark.</p></div>';
    html += itabs([['alloc', 'Mark allocation'], ['model', '1st Class model'], ['warn', 'Warnings' + ((warns.length || lost.length) ? ' (' + (warns.length || lost.length) + ')' : '')]]) + '<div class="mk-ibody">';
    if (state.itab === 'alloc') {
      if (al.length) {
        var got = al.reduce(function (t, a) { return t + a.awarded; }, 0), avail = al.reduce(function (t, a) { return t + a.available; }, 0);
        html += '<ul class="mk-alloc">' + al.map(function (a) { var p = Math.round(a.awarded / a.available * 100); return '<li><span class="it">' + esc(a.item) + '</span><span class="sc"><b>' + a.awarded + '</b>/' + a.available + '</span><span class="ab' + (p < 50 ? ' low' : '') + '"><i style="width:' + p + '%"></i></span>' + (a.awarded < a.available ? '<span class="ms">−' + (a.available - a.awarded) + ' missed</span>' : '<span class="ms ok">Full marks</span>') + '</li>'; }).join('') + '</ul><p class="mk-atot"><span>Total</span><b>' + got + ' / ' + avail + '</b></p>';
      } else html += '<p class="mk-fine">Answers marked from now on also get a line-by-line allocation of the marks. Here’s how each criterion went:</p>';
      if (r.criteria && r.criteria.length) html += '<h4 class="mk-ih">By criterion</h4><ul class="mk-crit2">' + r.criteria.map(function (c) { return '<li><details><summary><span class="mk-cls ' + clsSlug(c.band) + '">' + esc(c.band || '–') + '</span><b>' + esc(c.name) + '</b></summary><p>' + esc(c.comment) + '</p></details></li>'; }).join('') + '</ul>';
    } else if (state.itab === 'model') {
      var acc = function (title, body, open) { return '<details class="mk-acc"' + (open ? ' open' : '') + '><summary>' + title + '</summary>' + body + '</details>'; };
      var any = false;
      if (r.model_plan && r.model_plan.length) { any = true; html += acc('First-class plan', '<ul class="mk-plan">' + r.model_plan.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul>', true); }
      if (r.model_paragraph) { any = true; html += acc('Model paragraph <small>your weakest part, at First standard</small>', '<div class="mk-prose mk-modelp">' + paras(r.model_paragraph) + '</div>'); }
      if (r.example_answer) { any = true; html += acc('Example First-class answer', '<div class="mk-prose">' + paras(r.example_answer) + '</div>'); }
      if (q && q.tier !== 'foundation' && q.answer) { any = true; html += acc('Example First-class answer plan <small>checked twice</small>', planHtml(q.answer)); }
      if (ma) { any = true; html += acc('Model answer by a student who got a First', '<p class="mk-author">Written by ' + esc(ma.author_name) + (ma.author_role ? ', ' + esc(ma.author_role) : '') + (ma.author_mark ? ', who scored ' + ma.author_mark + ' in this module' : '') + (ma.checked_by ? '. Checked by ' + esc(ma.checked_by) : '') + '.</p><div class="mk-prose">' + paras(ma.answer) + '</div>'); }
      if (q && q.guide) { any = true; html += acc('Marking guide for this question', '<dl class="mk-guide2"><dt><span class="mk-cls first">First</span></dt><dd>' + esc(q.guide.first) + '</dd><dt><span class="mk-cls u2">2:1</span></dt><dd>' + esc(q.guide.two_one) + '</dd><dt><span class="mk-cls l2">2:2</span></dt><dd>' + esc(q.guide.two_two) + '</dd></dl>'); }
      if (!any) html += '<p class="mk-fine">No model answer came back with this marking.</p>';
      html += '<p class="mk-fine">Use these to see the level, not to copy.</p>';
    } else {
      if (warns.length) html += warnHtml(warns);
      else if (lost.length) html += warnHtml(lost.map(function (l) { return l.issue; }), 'Where this answer slipped');
      else html += '<p class="mk-fine">No warnings for this one.</p>';
    }
    return html + '</div></aside>';
  }

  function viewAnswer() {
    var m = state.mod, c = state.cur, d = drafts()[draftKey()], ex = !!state.exam;
    var topic = !c.own && c.topic_pos != null && state.topics ? state.topics.filter(function (t) { return t.position === c.topic_pos; })[0] : null;
    var rw = state.rewrite && state.rewrite.qkey === draftKey() ? state.rewrite : null;
    var smp = !d && !ex ? sampleFor(m, c) : null;
    var html = head() + '<div class="mk-ws"><section class="mk-card mk-answer' + (ex ? ' exam' : '') + '"><span class="mk-topic">' + (ex ? '<b class="mk-exbadge">Exam simulator</b> ' : '') + esc(m.code) + (topic ? ' · ' + esc(topic.title) : '') + (c.own ? '' : ' · ' + esc(tierName(c.tier))) + '</span>';
    if (!ex) html += beatBanner();
    if (rw) html += '<div class="mk-rwbox"><b>Rewrite challenge</b><p>Last time: <span class="mk-cls ' + clsSlug(rw.cls) + '">' + esc(rw.cls) + '</span> ' + rw.mark_low + '–' + rw.mark_high + '.' + (rw.quote ? ' Rewrite the paragraph starting “' + esc(rw.quote) + '…”' : '') + (rw.task ? ' ' + esc(rw.task) : '') + ' Then mark it again to see your new mark.</p><button type="button" class="mk-clear" data-act="norewrite">Cancel the challenge</button></div>';
    if (c.own) {
      if (c.fromSlides) html += '<p class="mk-starter"><b>From your slides</b> ' + esc(c.label || 'Written from your own lecture slides.') + '</p>';
      html += '<label class="mk-lab" for="mk-qtext">' + (c.paper ? 'The question, exactly as it is on the paper (every part, with its marks)' : 'The question (paste it from your past paper, problem sheet or reading list)') + '</label><textarea id="mk-qtext" rows="' + (c.paper ? 5 : 3) + '" placeholder="Paste the exam question here' + (c.paper ? ', e.g. “(a) Derive… [6 marks] (b) Critically evaluate… [19 marks]”' : '') + '">' + esc(c.question || '') + '</textarea>';
      if (!c.fromSlides) html += '<label class="mk-check"><input type="checkbox" id="mk-paper"' + (c.paper ? ' checked' : '') + '> This is a real past-paper question</label>' +
        (c.paper ? '<input type="text" id="mk-plabel" class="mk-plabel" maxlength="100" placeholder="Which paper? e.g. 2023 summer exam, Q3 (optional)" value="' + esc(c.label || '') + '" aria-label="Which paper"><p class="mk-fine">Marked as the real thing: every part against its marks, and the trap the question sets. It’s saved under My questions so you can come back to it.</p>' : '');
    }
    else html += (c.id && c.id === state.starterId && !ex ? (isQuant(c) ? '<p class="mk-starter"><b>⏱ Starter question</b> Show your working: equations and short lines are fine. Stuck? Do part (a) first and get it marked.</p>' : '<p class="mk-starter"><b>⏱ 5-minute question</b> Aim for 150–200 words. Bullet points are fine.</p>') : '') + '<h2 class="mk-question">' + esc(c.question) + '</h2>';
    if (c.steps && c.steps.length && !ex) {
      var n = state.steps[c.id] || 0;
      html += '<div class="mk-steps"><p class="mk-lab">Stuck? Work through it one step at a time</p>' + (n ? '<ol>' + c.steps.slice(0, n).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' : '') +
        (n < c.steps.length ? '<button type="button" class="btn line small" data-act="step">' + (n ? 'Show step ' + (n + 1) + ' of ' + c.steps.length : 'Show step 1 of ' + c.steps.length) + '</button>' : '<p class="mk-fine">That’s the full worked solution. Now write it up in your own words below.</p>') + '</div>';
    }
    var starter = c.id && c.id === state.starterId && !ex;
    html += '<div class="mk-tools">' + (timer.on ? '<span id="mk-clock" class="mk-clock"></span>' : starter ? '<span></span>' : '<button type="button" class="btn line small" data-act="timer" title="' + (qMarks(c.question) ? 'About 1.8 minutes a mark, the pace of a 3-hour paper worth 100 marks' : 'Exam pace for one essay') + '">Start a ' + timer.limit + '-minute exam timer</button>') + '<span class="mk-wc" id="mk-wc">' + words(d ? d.t : smp) + ' words</span></div>' +
      (smp ? '<div class="mk-sample"><p><b>We’ve put a practice answer in the box</b> so you can see the marking straight away. Mark it as it is, or clear it and write your own to test how accurate the marking really is.</p><button type="button" class="btn line small" data-act="clearsample">Clear it and write my own</button></div>' : '') +
      '<label class="mk-lab" for="mk-answer">Your answer</label><div class="mk-abox">' + toolbarHtml() + '<textarea id="mk-answer" class="' + (state.mono ? 'mono' : '') + '" rows="18" placeholder="Write your answer as you would in the exam. Plan first if you like.' + (tray() ? ' Or add photos of a handwritten answer below.' : '') + '">' + esc(d ? d.t : smp || '') + '</textarea></div>' +
      (tray() ? tray().html() : '') +
      (c.own || tray() ? '<label class="mk-check"><input type="checkbox" id="mk-practice"> This is exam practice, not coursework I’m going to submit.</label>' : '') +
      (state.guestErr ? saveCard('limit') : state.err ? '<p class="mk-err">' + esc(state.err) + '</p>' : '') +
      '<div class="mk-row end mk-actions">' + (d ? '<button type="button" class="mk-clear" data-act="clear">× Clear my answer</button>' : '<span></span>') +
      (state.busy ? '<div class="mk-busy"><span class="spin"></span><span id="mk-busytxt">' + esc(busyText()) + '</span></div><div class="mk-busybar"><i id="mk-busybar" style="width:' + busyPct() + '%"></i></div>' : '<button type="button" class="btn primary big td-go" data-act="submit">' + (getSession() ? (rw ? 'Mark my rewrite' : ex ? 'Hand it in' : 'Mark my answer') : canGuest() && !c.own ? 'Mark my answer free' : 'Sign up free to get it marked') + '<span class="arr" aria-hidden="true">→</span></button>') + '</div>' +
      '<p class="mk-fine">' + (!getSession() && canGuest() && !c.own ? 'No account needed for your first marked answer. ' : '') + 'Your draft is saved on this device as you type. Marked answers are saved to your account, and only you can see them.</p></section>' + inspectorBefore() + '</div>';
    return html;
  }
  // The published criteria behind a mark (rpc/rubric_sources): department grade descriptors first, then the uni-wide bands.
  var srcCache = {};
  function srcHtml() {
    var m = state.mod; if (!m) return '';
    var key = (m.uni || 'ucl') + '|' + (m.department || ''), v = srcCache[key];
    if (v === undefined) {
      srcCache[key] = null;
      fetch(CFG.supabaseUrl + '/rest/v1/rpc/rubric_sources', { method: 'POST', headers: { apikey: CFG.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_uni: m.uni || 'ucl', p_department: m.department || null }) })
        .then(function (r) { return r.ok ? r.json() : []; }).then(function (rows) { srcCache[key] = rows || []; var el = document.getElementById('mk-src'); if (el) el.innerHTML = srcHtml(); }, function () { srcCache[key] = []; });
      return '';
    }
    if (!v || !v.length) return '';
    return '<b>Marked against:</b> ' + v.map(function (x) { return x.url ? '<a href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.title) + '</a>' : esc(x.title); }).join(' and ') + '.';
  }
  // "Share my grade": a 1080x1920 story image drawn on a canvas (no server, no upload), shared or downloaded.
  function shareCard() {
    var r = state.result, m = state.mod; if (!r || !m) return;
    track('share_grade');
    var W = 1080, H = 1920, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var x = cv.getContext('2d'), gold = '#D7A84A', cream = '#F1DDA9', bg = '#2B4F44';
    x.fillStyle = bg; x.fillRect(0, 0, W, H);
    x.fillStyle = 'rgba(241,221,169,0.07)'; for (var i = 0; i < W; i += 44) for (var j = 0; j < H; j += 44) { x.beginPath(); x.arc(i, j, 2, 0, 7); x.fill(); }
    x.textAlign = 'center'; x.fillStyle = gold; x.font = '600 40px ui-monospace, Menlo, monospace'; x.fillText('UNIZY · ' + U().short.toUpperCase(), W / 2, 230);
    x.fillStyle = cream; x.font = '700 64px system-ui, -apple-system, Segoe UI, sans-serif'; x.fillText('I just got a', W / 2, 520);
    x.fillStyle = '#17302A'; var bw = 620, bh = 420; x.fillRect(W / 2 - bw / 2 + 18, 600 + 18, bw, bh);
    x.fillStyle = r.class === 'First' ? '#B8862F' : r.class === '2:1' ? '#3E6B5C' : r.class === 'Third' ? '#9B4A3A' : '#8A6A3E'; x.fillRect(W / 2 - bw / 2, 600, bw, bh);
    x.fillStyle = cream; x.font = '800 260px Impact, Anton, system-ui, sans-serif'; x.fillText(String(r.class || ''), W / 2, 600 + bh / 2 + 92);
    x.font = '700 64px system-ui, -apple-system, Segoe UI, sans-serif'; x.fillText('on ' + m.code, W / 2, 1160);
    x.fillStyle = 'rgba(241,221,169,0.75)'; x.font = '500 40px system-ui, -apple-system, Segoe UI, sans-serif';
    var title = String(m.title || ''); if (title.length > 44) title = title.slice(0, 42) + '…'; x.fillText(title, W / 2, 1230);
    x.fillText('Predicted ' + r.mark_low + '–' + r.mark_high + ' against ' + U().poss + ' grade bands', W / 2, 1300);
    x.fillStyle = gold; x.font = '700 52px system-ui, -apple-system, Segoe UI, sans-serif'; x.fillText('Can you beat it?', W / 2, 1520);
    x.fillStyle = cream; x.font = '800 76px system-ui, -apple-system, Segoe UI, sans-serif'; x.fillText('unizy.uk', W / 2, 1640);
    x.fillStyle = 'rgba(241,221,169,0.6)'; x.font = '500 34px system-ui, -apple-system, Segoe UI, sans-serif'; x.fillText('Practice estimate · first answer marked free', W / 2, 1720);
    cv.toBlob(function (blob) {
      if (!blob) return;
      var name = 'unizy-' + m.code + '-' + String(r.class).replace(/[^0-9A-Za-z]/g, '') + '.png';
      var file = typeof File !== 'undefined' ? new File([blob], name, { type: 'image/png' }) : null;
      var text = 'I got a ' + r.class + ' on ' + m.code + ' on Unizy. Try the same question free: ' + (canChallenge() ? beatLink() : 'https://unizy.uk/modules/' + m.code + '?q=start');
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) { navigator.share({ files: [file], text: text }).catch(function () {}); return; }
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }, 'image/png');
  }
  // exam technique on the result: the drill verdict, the command word, timing, and whether the student's slides were used
  function techHtml(r) {
    var h = '';
    if (r.drill) h += '<div class="mk-dverd' + (r.drill.reached ? ' ok' : '') + '"><b>' + (r.drill.reached ? '✓ Your new paragraph reaches ' + esc(r.drill.target || 'the next class') : 'Not ' + esc(r.drill.target || 'the next class') + ' yet') + '</b>' + (r.drill.verdict ? '<p>' + esc(r.drill.verdict) + '</p>' : '') + '</div>';
    if (r.command) h += '<div class="mk-cmd ' + esc(r.command.met) + '"><span class="mk-ilab">Command word</span><p class="mk-cmdw"><b>“' + esc(r.command.words) + '”</b><span>' + (r.command.met === 'yes' ? '✓ Answered' : r.command.met === 'partly' ? 'Partly answered' : '✗ Not answered') + '</span></p>' + (r.command.note ? '<p>' + esc(r.command.note) + '</p>' : '') + '</div>';
    if (r.pacing) h += '<div class="mk-pace' + (r.pacing.finished ? ' ok' : ' warn') + '"><span class="mk-ilab">Timing</span><p class="mk-cmdw"><b>' + r.pacing.minutes + ' of ' + r.pacing.limit + ' minutes</b><span>' + (r.pacing.finished ? '✓ Finished' : 'Not finished') + '</span></p>' + (r.pacing.verdict ? '<p>' + esc(r.pacing.verdict) + '</p>' : '') + (r.pacing.tips && r.pacing.tips.length ? '<ul>' + r.pacing.tips.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>' : '') + '</div>';
    if (r.slides) h += '<p class="mk-fine mk-slnote">Marked with ' + plural(r.slides, 'passage') + ' from your own lecture slides, so the feedback uses your lecturer’s terms.</p>';
    return h;
  }
  // The weakest paragraph next to the same paragraph one class up, what changed, and the fix-it drill.
  function nextBandHtml(r) {
    var nb = r.next_band; if (!nb || !nb.improved) return '';
    var cur = r.class, tgt = nb.target || 'First', same = tgt === cur;
    var html = '<section class="mk-nb" id="mk-nb"><h3>' + (same ? 'Your weakest paragraph, made stronger' : 'What your weakest paragraph looks like at ' + esc(tgt)) + '</h3><p class="mk-fine">The same paragraph side by side: yours, and ' + (same ? 'a stronger First-class version' : 'a ' + esc(tgt) + ' version that keeps your ideas') + '. Look at what changed, not just the words.</p>' +
      '<div class="mk-nbgrid"><div class="mk-nbcol you"><span class="mk-nblab"><span class="mk-cls ' + clsSlug(cur) + '">' + esc(cur) + '</span> Yours</span><div class="mk-prose">' + (nb.original ? paras(nb.original) : '<p class="mk-fine">' + (r.rewrite && r.rewrite.quote ? 'Your paragraph starting “' + esc(r.rewrite.quote) + '…”' : 'Your weakest paragraph') + '</p>') + '</div></div>' +
      '<div class="mk-nbcol up"><span class="mk-nblab"><span class="mk-cls ' + clsSlug(tgt) + '">' + esc(tgt) + '</span> ' + (same ? 'Stronger' : 'One class up') + '</span><div class="mk-prose">' + paras(nb.improved) + '</div></div></div>';
    if (nb.moves && nb.moves.length) html += '<ul class="mk-moves">' + nb.moves.map(function (m, i) { return '<li><span class="n">' + (i + 1) + '</span><div><b>' + esc(m.label) + '</b>' + (m.detail ? '<span>' + esc(m.detail) + '</span>' : '') + '</div></li>'; }).join('') + '</ul>';
    if (r.id && nb.original) {
      var dv = state.drillText != null && state.drillFor === r.id ? state.drillText : nb.original;
      html += '<div class="mk-drill"><b>Fix just this paragraph</b><p>Rewrite it in your own words using the changes above (don’t copy the version on the right), then mark it again. The rest of your answer stays as it is' + (same ? '.' : ', and you’ll see whether it reaches ' + esc(tgt) + '.') + '</p>' +
        '<textarea id="mk-drill" rows="8" aria-label="Your rewritten paragraph">' + esc(dv) + '</textarea><span class="mk-wc" id="mk-dwc">' + words(dv) + ' words</span>' +
        (state.drillErr ? '<p class="mk-err">' + esc(state.drillErr) + '</p>' : '') +
        '<div class="mk-row end">' + (state.busy ? '<div class="mk-busy"><span class="spin"></span><span id="mk-busytxt">' + esc(busyText()) + '</span></div>' : '<button type="button" class="btn primary" data-act="drill">Mark my new paragraph<span class="arr" aria-hidden="true">→</span></button>') + '</div></div>';
    }
    return html + '</section>';
  }
  function viewResult() {
    var r = state.result, m = state.mod, ma = state.cur && state.cur.id ? modelAnswers[state.cur.id] : null, q = state.cur && state.cur.id ? (state.questions || []).filter(function (x) { return x.id === state.cur.id; })[0] : null;
    var lost = r.lost || [];
    var html = head() + '<div class="mk-ws res"><div class="mk-wsmain"><section class="mk-card mk-result"><span class="mk-topic">' + esc(m.code) + ' · Your marked answer</span><h2 class="mk-question sm">' + esc(r.question || (state.cur && state.cur.question) || '') + '</h2>' + beatResult(r) +
      '<div class="mk-gbar"><span class="mk-cls big ' + clsSlug(r.class) + '">' + esc(r.class) + '</span><div class="mk-gnum"><b>' + r.mark_low + '–' + r.mark_high + '</b><span>predicted mark · ' + esc(U().poss) + ' grade bands</span></div>' +
        '<div class="mk-gbtns">' + (r.id ? '<button type="button" class="btn primary" data-act="rewrite">Rewrite it and remark</button>' : '') + (canChallenge() ? '<button type="button" class="btn line" data-act="challenge">Challenge a coursemate</button>' : '') + '<button type="button" class="btn line" data-act="share">Share my grade</button></div></div><p class="mk-fine mk-beatmsg" data-beatmsg role="status"></p>' +
      '<p class="mk-headline">' + esc(r.headline) + '</p>' + techHtml(r) +
      (HOOKS && r.cards ? '<p class="mk-cardsnote">We made ' + r.cards + ' flashcard' + (r.cards === 1 ? '' : 's') + ' from what you missed. They’re in your <a href="/dashboard/cards?m=' + m.code + '">' + esc(m.code) + ' deck</a>.</p>' : '');
    // "Save this mark?": one email box. The sign-up page sends the code straight away (?send=1); once signed in,
    // claimGuest() saves this result to the new account. Google / Microsoft are one tap away on the same page.
    if (r.guest) html += saveCard('top', r);
    var text = String(r.answer || '').replace(/^\[Attached:[^\]]*\]\s*/m, '');
    if (lost.length) {
      html += '<h3>Where you lost marks</h3><p class="mk-fine">Your answer, with the places you lost marks highlighted. Tap a highlight to see why.</p><div class="mk-prose mk-annot">' + annotated(text, lost) + '</div>' +
        '<ol class="mk-lostlist">' + lost.map(function (l, i) { return '<li id="mk-li' + (i + 1) + '" data-lostli="' + (i + 1) + '"><span class="n">' + (i + 1) + '</span><div>' + (l.quote ? '<q>' + esc(l.quote) + '</q>' : '') + '<p><b>Why:</b> ' + esc(l.issue) + '</p>' + (l.fix ? '<p class="fix"><b>Fix:</b> ' + esc(l.fix) + '</p>' : '') + '</div></li>'; }).join('') + '</ol>';
    } else html += '<details class="mk-det" open><summary>Your answer</summary><div class="mk-prose">' + paras(r.answer || '') + '</div></details>';
    html += nextBandHtml(r);
    if (r.strengths && r.strengths.length) html += '<h3>What’s working</h3><ul class="mk-plain">' + r.strengths.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>';
    if (r.changes && r.changes.length) html += '<h3>3 changes to move up a class</h3><ol class="mk-changes">' + r.changes.map(function (c) { return '<li><b>' + esc(c.change) + '</b>' + (c.why ? '<span>' + esc(c.why) + '</span>' : '') + '</li>'; }).join('') + '</ol>';
    if (r.criteria && r.criteria.length) html += '<h3>How it was judged</h3><ul class="mk-crit">' + r.criteria.map(function (c) { return '<li><span class="mk-cls ' + clsSlug(c.band) + '">' + esc(c.band) + '</span><div><b>' + esc(c.name) + '</b><p>' + esc(c.comment || '') + '</p></div></li>'; }).join('') + '</ul>';
    html += '<p class="mk-src" id="mk-src">' + srcHtml() + '</p>';
    if (r.id && !(r.next_band && r.next_band.original)) html += '<div class="mk-challenge"><b>Rewrite challenge</b><p>' + (r.rewrite && r.rewrite.quote ? 'Rewrite your paragraph starting “' + esc(r.rewrite.quote) + '…”' + (r.rewrite.task ? ': ' + esc(r.rewrite.task) : '.') : 'Rewrite your weakest paragraph using the changes above.') + ' Then mark it again and see how far your mark moves.</p><button type="button" class="btn primary" data-act="rewrite">Start the rewrite</button></div>';
    html += beatBox();
    if (r.guest) html += saveCard('end', r);
    html += '<div class="mk-row"><a class="btn line small" href="' + MBASE + m.code + (r.topic_pos != null ? '?t=' + r.topic_pos : '') + '" data-go="mod">Back to the Module Map</a></div></section>';
    if (r.id) html += '<section class="mk-card mk-realbox"><h3>Got a real mark for a similar answer?</h3><p>Tell us and we’ll use it to check the marker stays accurate for ' + esc(m.code) + '.</p><div class="mk-row start"><input id="mk-real" type="number" min="0" max="100" inputmode="numeric" placeholder="e.g. 64" aria-label="Your real mark"><button type="button" class="btn line small" data-real="' + r.id + '">Save</button></div><p id="mk-real-done" class="mk-fine"></p></section>';
    return html + '</div>' + inspectorAfter(r, q, ma) + '</div>';
  }

  function render() {
    var r = routeParams(), html;
    if (!state.mod) html = viewSearch();
    else if (r.v === 'answer' && state.cur && !state.mod.loading) html = viewAnswer();
    else if (r.v === 'result' && state.result) html = viewResult();
    else if (r.v === 'quiz' && state.quiz && !state.mod.loading) html = viewQuiz();
    else html = viewModule();
    if (state.err && !(r.v === 'answer')) html += '<p class="mk-err">' + esc(state.err) + '</p>';
    var focusId = document.activeElement && document.activeElement.id, selS, selE;
    if (focusId && document.activeElement.selectionStart != null) { selS = document.activeElement.selectionStart; selE = document.activeElement.selectionEnd; }
    root.innerHTML = html;
    if (r.v === 'answer' && tray()) tray().mount();
    if (state.mod && !state.mod.loading && !state.mod.missing && !r.v && state.wmode === 'parse' && HOOKS && ptray()) ptray().mount();
    if (!state.mod) renderList();
    if (focusId) { var el = document.getElementById(focusId); if (el) { el.focus(); try { if (selS != null) el.setSelectionRange(selS, selE); } catch (e) {} } }
    if (timer.on) tick();
  }
  function renderList() { var el = document.getElementById('mk-list'); if (el) el.innerHTML = listHtml(); var pk = document.getElementById('mk-packs'); if (pk) pk.hidden = state.q.trim().length >= 2; }

  // ---------- events ----------
  root.addEventListener('input', function (e) {
    var t = e.target;
    if (t.id === 'mk-q') search(t.value);
    if (t.id === 'mk-answer') { saveDraft(draftKey(), t.value); var wc = document.getElementById('mk-wc'); if (wc) wc.textContent = words(t.value) + ' words'; }
    if (t.id === 'mk-qtext' && state.cur) {
      state.cur.question = t.value;
      if (!timer.on && !state.exam) { timer.limit = examMinutes(state.cur); var tb = root.querySelector('[data-act="timer"]'); if (tb) tb.textContent = 'Start a ' + timer.limit + '-minute exam timer'; }
    }
    if (t.id === 'mk-plabel' && state.cur) state.cur.label = t.value;
    if (t.id === 'mk-drill') { state.drillText = t.value; state.drillFor = state.result && state.result.id; var dw = document.getElementById('mk-dwc'); if (dw) dw.textContent = words(t.value) + ' words'; }
    if (t.id === 'mk-ptext' && state.mod) state.ptext[state.mod.code] = t.value;
  });
  root.addEventListener('change', function (e) {
    if (e.target.id === 'mk-ugonly') { state.ug = e.target.checked; search(state.q); }
    if (e.target.id === 'mk-paper' && state.cur) { state.cur.paper = e.target.checked; render(); }
    if (e.target.id === 'mk-sfile') { addSlides(e.target.files); e.target.value = ''; }
    if (e.target.id === 'mk-exd' && HOOKS && HOOKS.setExamDate) { HOOKS.setExamDate(state.mod.code, e.target.value || null).then(render).catch(function () {}); track('exam_date'); }
  });
  root.addEventListener('mousedown', function (e) { if (e.target.closest('[data-fmt]')) e.preventDefault(); });
  document.addEventListener('keydown', function (e) {
    if (routeParams().v !== 'quiz' || !state.quiz || state.quiz.done || e.metaKey || e.ctrlKey || e.altKey) return;
    var q = quizQ(); if (!q) return;
    var typing = e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName);
    if (state.ians[q.id] && e.key === 'Enter' && !typing) { e.preventDefault(); quizNext(); return; }
    if (q.kind === 'sba' && !state.ians[q.id] && !typing) {
      var k = e.key.toUpperCase(), l = 'ABCDE'.indexOf(k) >= 0 ? k : '12345'.indexOf(k) >= 0 ? 'ABCDE'['12345'.indexOf(k)] : '';
      if (l) { e.preventDefault(); answerInst(q, l); render(); }
    }
  });
  root.addEventListener('keydown', function (e) { if (e.target.id === 'mk-real' && e.key === 'Enter') { var b = root.querySelector('[data-real]'); if (b) saveReal(b.getAttribute('data-real')); } });
  root.addEventListener('click', function (e) {
    if (e.target.closest('[data-unichange]')) { uniOpen = true; render(); return; }
    var pu = e.target.closest('[data-puni]');
    if (pu) {
      pubUni = pu.getAttribute('data-puni'); uniOpen = !pubUni;
      try { if (pubUni) localStorage.setItem('unizy:uni', pubUni); else localStorage.removeItem('unizy:uni'); } catch (er) {}
      root.querySelectorAll('[data-puni]').forEach(function (b) { var on = b === pu; b.classList.toggle('on', on); if (on) b.setAttribute('aria-selected', 'true'); else b.removeAttribute('aria-selected'); });
      var k = root.querySelector('.mk-hero .kicker');
      if (k) k.textContent = pubUni ? 'Search ' + PUB_N[pubUni].toLocaleString('en-GB') + ' ' + UNIS[pubUni].short + (pubUni === 'lse' ? ' courses' : ' modules') : 'Search modules at UCL, Imperial, Queen Mary, LSE and King’s';
      render(); search(state.q); renderList(); return; // re-render so the full packs list follows the university
    }
    var hl = e.target.closest('mark[data-lost]');
    if (hl) { var li = document.getElementById('mk-li' + hl.getAttribute('data-lost')); if (li) { li.scrollIntoView({ block: 'center', behavior: 'smooth' }); li.classList.add('flash'); setTimeout(function () { li.classList.remove('flash'); }, 1200); } return; }
    var lli = e.target.closest('[data-lostli]');
    if (lli && !e.target.closest('a,button')) { var mk = document.getElementById('mk-lm' + lli.getAttribute('data-lostli')); if (mk) { mk.scrollIntoView({ block: 'center', behavior: 'smooth' }); mk.classList.add('flash'); setTimeout(function () { mk.classList.remove('flash'); }, 1200); } return; }
    var a = e.target.closest('a,button'); if (!a) return;
    if (a.hasAttribute('data-code')) { e.preventDefault(); go({ m: a.getAttribute('data-code') }); return; }
    if (a.getAttribute('data-go') === 'home') { e.preventDefault(); go({}); return; }
    if (a.getAttribute('data-go') === 'mod') { e.preventDefault(); var tp = state.result && state.result.topic_pos; state.result = null; go({ m: state.mod.code, t: tp != null ? tp : null }); return; }
    if (a.hasAttribute('data-topic')) { var p = +a.getAttribute('data-topic'); state.open[p] = !state.open[p]; if (state.open[p]) track('topic_open'); render(); return; }
    if (a.hasAttribute('data-rag')) { var pos = +a.getAttribute('data-pos'), k = a.getAttribute('data-rag'); rate(pos, k); return; }
    if (a.hasAttribute('data-show')) { state.shown[a.getAttribute('data-show')] = true; render(); return; }
    if (a.hasAttribute('data-recall')) { var qid = a.getAttribute('data-recall'); recall(qid, a.getAttribute('data-got') === '1'); state.shown[qid] = false; render(); return; }
    if (a.hasAttribute('data-itab')) { state.itab = a.getAttribute('data-itab'); render(); track('itab_' + state.itab); return; }
    if (a.hasAttribute('data-fmt')) { applyFmt(a.getAttribute('data-fmt')); return; }
    if (a.hasAttribute('data-wmode')) { state.wmode = a.getAttribute('data-wmode'); state.perr = ''; track('wmode_' + state.wmode); render(); return; }
    if (a.hasAttribute('data-tierf')) { state.tierF = a.getAttribute('data-tierf'); if (state.tierF && state.topics) state.topics.forEach(function (t) { state.open[t.position] = true; }); track('tierf_' + (state.tierF || 'all')); render(); var tl = root.querySelector('.mk-tiers'); if (tl && tl.getBoundingClientRect().top < 0) tl.scrollIntoView({ block: 'start' }); return; }
    if (a.hasAttribute('data-q')) { var id = a.getAttribute('data-q'); state.cur = (state.questions || []).filter(function (x) { return x.id === id; })[0]; state.err = ''; go({ m: state.mod.code, q: id, v: 'answer' }); return; }
    if (a.hasAttribute('data-del')) { deleteAttempt(a.getAttribute('data-del')); return; }
    if (a.hasAttribute('data-real')) { saveReal(a.getAttribute('data-real')); return; }
    if (a.hasAttribute('data-guestsignup')) { track('guest_mark_signup'); return; }
    if (a.hasAttribute('data-plink')) { track('paper_link'); return; }
    if (a.hasAttribute('data-sdel')) { deleteSlides(a.getAttribute('data-sdel')); return; }
    if (a.hasAttribute('data-myq')) { openMyQ(a.getAttribute('data-myq')); return; }
    if (a.hasAttribute('data-pick')) { var pq = (state.questions || []).filter(function (x) { return x.id === a.getAttribute('data-qid'); })[0]; answerInst(pq, a.getAttribute('data-pick')); render(); var nb = document.getElementById('mk-qznext'); if (nb) nb.focus(); return; }
    if (a.hasAttribute('data-over')) { var oq = (state.questions || []).filter(function (x) { return x.id === a.getAttribute('data-over'); })[0]; answerInst(oq, null, true); render(); return; }
    var act = a.getAttribute('data-act');
    if (act === 'ownopen') { state.ownOpen = true; renderList(); var oc = document.getElementById('own-code'); if (oc) oc.focus(); return; }
    if (act === 'ownclose') { state.ownOpen = false; renderList(); return; }
    if (act === 'learn') { var lp2 = a.getAttribute('data-pos'); learnOpen(lp2 === 'all' ? 'all' : +lp2); return; }
    if (act === 'quiz') { startQuiz(null); return; }
    if (act === 'tquiz') { startQuiz(+a.getAttribute('data-pos')); return; }
    if (act === 'qznext' || act === 'qzskip') { quizNext(); return; }
    if (act === 'qzagain') { startQuiz(state.quiz ? state.quiz.pos : null); return; }
    if (act === 'qzmiss') { var z0 = state.quiz; startQuiz(z0.pos, z0.ids.filter(function (id) { return !(state.ians[id] && state.ians[id].got); })); return; }
    if (act === 'own') { state.cur = { id: null, own: true, question: '' }; state.err = ''; go({ m: state.mod.code, q: 'own', v: 'answer' }); }
    else if (act === 'paper') { state.cur = { id: null, own: true, question: '', paper: true }; state.err = ''; track('paper_open'); go({ m: state.mod.code, q: 'own', v: 'answer' }); }
    else if (act === 'sadd') { if (!getSession()) { location.href = signinUrl(); return; } var sf = document.getElementById('mk-sfile'); if (sf) sf.click(); }
    else if (act === 'sq') slideQuestions();
    else if (act === 'drill') submitDrill();
    else if (act === 'genq') { if (!getSession()) { location.href = signinUrl(); return; } state.mapRetry = false; startMap(); }
    else if (act === 'timer') { startTimer(); track('timer_start'); render(); }
    else if (act === 'step') { state.steps[state.cur.id] = (state.steps[state.cur.id] || 0) + 1; track('step_reveal'); render(); }
    else if (act === 'submit') submit();
    else if (act === 'share') shareCard();
    else if (act === 'challenge') challenge();
    else if (act === 'clearsample') { if (state.cur && state.cur.id) state.noSample[state.cur.id] = true; track('start_sample_clear'); render(); var ta = document.getElementById('mk-answer'); if (ta) ta.focus(); }
    else if (act === 'clear') { if (confirm('Clear your answer? This can’t be undone.')) { saveDraft(draftKey(), ''); render(); } }
    else if (act === 'star' && HOOKS) { HOOKS.toggle(state.mod).then(render); }
    else if (act === 'rewrite') startRewrite();
    else if (act === 'norewrite') { state.rewrite = null; render(); }
    else if (act === 'parse') runParse();
    else if (act === 'ucards') addUnitCards();
    else if (act === 'uclear') { if (confirm('Remove these study units? Flashcards already in your deck stay there.')) { unitsSet(state.mod.code, null); render(); } }
  });
  root.addEventListener('submit', function (e) {
    var of = e.target.closest && e.target.closest('form[data-ownf]');
    if (of) {
      e.preventDefault();
      var oc = of.code.value.trim(), ot = of.title.value.trim(), om = of.querySelector('[data-ownmsg]'), ob = of.querySelector('button[type=submit]');
      if (!/^[A-Za-z0-9 ]{3,14}$/.test(oc)) { om.textContent = 'Enter the module code, like ECON0013.'; of.code.focus(); return; }
      if (ot.length < 3) { om.textContent = 'Enter the module’s full name.'; of.title.focus(); return; }
      ob.disabled = true; om.textContent = 'Adding…';
      HOOKS.addOwn(oc, ot).then(function (d) {
        if (!d.ok) { ob.disabled = false; om.textContent = d.message || 'Couldn’t add that module. Try again.'; return; }
        state.ownOpen = false; om.textContent = d.message || 'Added.';
        go({ m: d.code });
      });
      return;
    }
    var vf = e.target.closest && e.target.closest('form[data-vsa]');
    if (vf) {
      e.preventDefault();
      var vq = (state.questions || []).filter(function (x) { return x.id === vf.getAttribute('data-vsa'); })[0], vv = (vf.querySelector('input').value || '').trim();
      if (!vq || !vv) return;
      answerInst(vq, vv); render(); var nb2 = document.getElementById('mk-qznext'); if (nb2) nb2.focus(); return;
    }
    var f = e.target.closest && e.target.closest('form[data-guestsave]'); if (!f) return;
    e.preventDefault();
    var em = (f.querySelector('input[name=email]').value || '').trim(), er = f.querySelector('.mk-saveerr');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { er.hidden = false; er.textContent = 'Enter a valid email address.'; f.querySelector('input').focus(); return; }
    var kind = f.getAttribute('data-guestsave');
    track(kind === 'limit' ? 'guest_limit_email' : 'guest_save_email');
    var back = kind === 'limit' ? location.pathname + location.search : MBASE + state.mod.code;
    location.href = '/signup?send=1&email=' + encodeURIComponent(em) + '&next=' + encodeURIComponent(back);
  });
  function inScope() { var p = location.pathname.replace(/\/$/, ''); return p === BASE.replace(/\/$/, '') || MODRE.test(location.pathname); }
  window.addEventListener('popstate', function () { if (inScope()) route(); });
  window.Marker = { route: function () { if (inScope()) route(); }, render: render, inScope: inScope };
  loadPacks();
  setTimeout(claimGuest, 600);
  if (inScope()) route();
})();
