/* Unizy dashboard: the signed-in area. Separate tabs (Home, Practice & marking, Tutor, Marked answers,
   Account), your modules kept in the sidebar, and a first-run "pick your course" set-up.
   The Practice tab runs the marker (mark.js) under /dashboard/practice. */
(function () {
  'use strict';
  var CFG = window.UNIZY_CONFIG, BRAND = (window.SITE_BRAND || {}).name || 'Unizy', SKEY = 'unizy.session';
  var TABS = [
    { id: 'home', label: 'Home', path: '/dashboard', icon: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z' },
    { id: 'practice', label: 'Practice & marking', path: '/dashboard/practice', icon: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4' },
    { id: 'tutor', label: 'Tutor', path: '/dashboard/tutor', icon: 'M4 5h16v11H8l-4 4z' },
    { id: 'play', label: 'Play', path: '/dashboard/play', icon: 'M17 8h1a4 4 0 0 1 0 8h-1M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4zM6 2v3M10 2v3M14 2v3' },
    { id: 'history', label: 'Marked answers', path: '/dashboard/history', icon: 'M5 4h14v16H5zM8 9h8M8 13h8M8 17h5' },
    { id: 'account', label: 'Account', path: '/dashboard/account', icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-8 9a8 8 0 0 1 16 0' },
    { id: 'cards', label: 'Flashcards', path: '/dashboard/cards' },
    { id: 'exam', label: 'Exam simulator', path: '/dashboard/exam' },
    { id: 'anatomy', label: 'Anatomy', path: '/dashboard/anatomy' },
    { id: 'quiz', label: 'Quiz', path: '/dashboard/quiz' }
  ];
  var S = { session: null, profile: undefined, mods: [], attempts: null, plan: null, courses: null, depts: null, setup: null, tutorBusy: false, histOpen: {}, histMod: '', today: null, cards: null, card: { i: 0, show: false }, all: null, rev: null, exam: { tier: 'exam', min: 45, fresh: true },
    mode: lsGet('unizy:mode') || 'arena', ragf: lsGet('unizy:ragf') || '', treeOpen: lsJson('unizy:tree') || {} };
  var ST = window.UnizyStudy;
  var $ = function (id) { return document.getElementById(id); };
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null || v === '') localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function lsJson(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }

  // ---------- helpers ----------
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function paras(s) { return esc(s).split(/\n{2,}/).map(function (p) { return '<p>' + p.replace(/\n/g, '<br>') + '</p>'; }).join(''); }
  // Small, safe Markdown for tutor replies: paragraphs, - / 1. lists, **bold**, *italic*, `code`, tables, code blocks,
  // maths (\( \), \[ \], $$ $$; drawn by KaTeX, loaded on first use) and ```svg diagrams. Diagrams are shown as
  // <img> data URIs, so nothing inside them can run. An unfinished ```svg block (while a reply streams in) shows a placeholder.
  function inlineMd(t) {
    return t.replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>');
  }
  function mathSpan(tex, display) {
    return '<span class="db-tex' + (display ? ' d' : '') + '" data-tex="' + esc(tex) + '">' + esc(display ? '\\[' + tex + '\\]' : '\\(' + tex + '\\)') + '</span>';
  }
  function svgFig(code) {
    var s = String(code || '').trim(), i = s.search(/<svg[\s>]/i), j = s.lastIndexOf('</svg>');
    if (i < 0 || j < i || s.length > 120000) return '<pre class="db-code"><code>' + esc(s) + '</code></pre>';
    s = s.slice(i, j + 6);
    if (!/^<svg[^>]*\sxmlns=/i.test(s)) s = s.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    var src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
    return '<figure class="db-fig"><img alt="Diagram" src="' + src + '"><figcaption><a href="' + src + '" download="diagram.svg">Save diagram</a></figcaption></figure>';
  }
  function tableMd(rows) {
    var cells = function (l) { return l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (c) { return inlineMd(c.trim()); }); };
    return '<div class="db-tablewrap"><table class="db-table"><thead><tr>' + cells(rows[0]).map(function (c) { return '<th>' + c + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.slice(2).map(function (r) { return '<tr>' + cells(r).map(function (c) { return '<td>' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  }
  function blockMd(s) {
    var lines = esc(s).split('\n'), out = '', list = null, row = /^\s*\|.*\|\s*$/;
    function close() { if (list) { out += '</' + list + '>'; list = null; } }
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      if (row.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
        close(); var rows = [l, lines[i + 1]]; i += 2;
        while (i < lines.length && row.test(lines[i])) rows.push(lines[i++]);
        i--; out += tableMd(rows); continue;
      }
      var b = /^\s*[-*•]\s+(.*)/.exec(l), n = /^\s*\d+[.)]\s+(.*)/.exec(l);
      if (b || n) { var t = b ? 'ul' : 'ol'; if (list !== t) { close(); out += '<' + t + '>'; list = t; } out += '<li>' + inlineMd((b || n)[1]) + '</li>'; continue; }
      close();
      if (/^\s*#{1,4}\s+/.test(l)) { out += '<p><b>' + inlineMd(l.replace(/^\s*#{1,4}\s+/, '')) + '</b></p>'; continue; }
      if (l.trim()) out += '<p>' + inlineMd(l) + '</p>';
    }
    close();
    return out;
  }
  function textMd(t) {
    var toks = [];
    t = t.replace(/\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$|\\\(([\s\S]+?)\\\)/g, function (_, a, b, c) { toks.push(mathSpan((a || b || c).trim(), !c)); return '\u0001' + (toks.length - 1) + '\u0002'; });
    return blockMd(t).replace(/\u0001(\d+)\u0002/g, function (_, k) { return toks[+k]; });
  }
  function md(s) {
    var src = String(s == null ? '' : s), re = /```([A-Za-z0-9_+-]*)[^\n]*\n([\s\S]*?)(```|$)/g, out = '', last = 0, m;
    while ((m = re.exec(src))) {
      out += textMd(src.slice(last, m.index));
      var lang = m[1].toLowerCase(), code = m[2], open = m[3] !== '```';
      if (lang === 'svg' || (!lang && /^\s*<svg[\s>]/i.test(code))) out += open ? '<p class="db-drawing"><span class="spin"></span>Drawing the diagram…</p>' : svgFig(code);
      else if (/^(math|latex|tex)$/.test(lang) && !open) out += mathSpan(code.trim(), true);
      else out += '<pre class="db-code"><code>' + esc(code.replace(/\n$/, '')) + '</code></pre>';
      last = re.lastIndex;
      if (open) break;
    }
    return out + (last < src.length ? textMd(src.slice(last)) : '');
  }
  var katexP = null;
  function loadKatex() {
    if (window.katex) return Promise.resolve(window.katex);
    if (katexP) return katexP;
    katexP = new Promise(function (res, rej) {
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/assets/katex/katex.min.css?v=1'; document.head.appendChild(l);
      var s = document.createElement('script'); s.src = '/assets/katex/katex.min.js?v=1';
      s.onload = function () { var c = document.createElement('script'); c.src = '/assets/katex/mhchem.min.js?v=1'; c.onload = c.onerror = function () { res(window.katex); }; document.head.appendChild(c); };
      s.onerror = function () { katexP = null; rej(new Error('katex')); };
      document.head.appendChild(s);
    });
    return katexP;
  }
  function renderMath(root) {
    var els = (root || document).querySelectorAll('.db-tex:not([data-done])');
    if (!els.length) return;
    loadKatex().then(function (k) {
      Array.prototype.forEach.call(els, function (el) {
        try { k.render(el.getAttribute('data-tex'), el, { displayMode: el.classList.contains('d'), throwOnError: false }); el.setAttribute('data-done', '1'); } catch (e) {}
      });
    }).catch(function () {});
  }
  function getSession() { try { return JSON.parse(localStorage.getItem(SKEY) || 'null'); } catch (e) { return null; } }
  function toLogin() { location.replace('/login?next=' + encodeURIComponent(location.pathname + location.search)); }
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
        if (b.user) s.user = { id: b.user.id, email: b.user.email, name: (b.user.user_metadata || {}).full_name || (s.user && s.user.name) || '' };
        try { localStorage.setItem(SKEY, JSON.stringify(s)); } catch (e) {}
        return s.access_token;
      }).catch(function () { return null; });
  }
  function rawRest(path, opts) {
    opts = opts || {};
    return token().then(function (t) {
      var h = { apikey: CFG.anonKey, 'Content-Type': 'application/json' };
      if (t) h.Authorization = 'Bearer ' + t;
      if (opts.prefer) h.Prefer = opts.prefer;
      return fetch(CFG.supabaseUrl + '/rest/v1/' + path, { method: opts.method || 'GET', headers: h, body: opts.body == null ? undefined : (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)) });
    });
  }
  function rest(path, opts) {
    return rawRest(path, opts).then(function (r) {
      if (r.status === 401) { toLogin(); throw new Error('signin'); }
      if (!r.ok) throw new Error('Couldn’t load that. Check your connection and try again.');
      // an upsert that updates an existing row answers 200 with an empty body, so parse only when there is a body
      return r.text().then(function (t) { if (!t) return null; try { return JSON.parse(t); } catch (e) { return null; } });
    });
  }
  function uid() { var s = getSession(); return s && s.user && s.user.id; }
  function firstName() { var s = getSession(), n = s && s.user && (s.user.name || ''); return n ? n.split(/\s+/)[0] : ''; }
  function levelName(l) { return l === 4 ? 'Year 1' : l === 5 ? 'Year 2' : l === 6 ? 'Final year' : l === 7 ? 'Master’s level' : ''; }
  function clsOf(mark) { return mark >= 70 ? 'First' : mark >= 60 ? '2:1' : mark >= 50 ? '2:2' : mark >= 40 ? 'Third' : 'Fail'; }
  function clsSlug(c) { return c === 'First' ? 'first' : c === '2:1' ? 'u2' : c === '2:2' ? 'l2' : c === 'Third' ? 'third' : 'fail'; }
  function mid(r) { return r && r.mark_low != null ? (r.mark_low + r.mark_high) / 2 : null; }
  function day(iso) { try { return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); } catch (e) { return ''; } }
  // the student's university (UCL or Imperial): set in the first-run set-up, stored on study_profile
  var UNIS = { ucl: { short: 'UCL', long: 'UCL', name: 'University College London', exam: 'a UCL exam answer', src: 'Module description from UCL’s public catalogue' },
    imperial: { short: 'Imperial', long: 'Imperial College London', name: 'Imperial College London', exam: 'an Imperial exam answer', src: 'Module information from Imperial’s official programme specifications', eg: 'MATH40001', course: 'e.g. MEng Mechanical Engineering' },
    qmul: { short: 'Queen Mary', tutor: 'QMUL', long: 'Queen Mary University of London', name: 'Queen Mary University of London', exam: 'a Queen Mary exam answer', src: 'Module information from Queen Mary’s official module directory', eg: 'ECN115', course: 'e.g. BSc Economics' },
    lse: { short: 'LSE', long: 'LSE', name: 'London School of Economics', exam: 'an LSE exam answer', src: 'Course information from the LSE Calendar’s course guides', eg: 'EC1A1', course: 'e.g. BSc Economics' },
    kcl: { short: 'King’s', tutor: 'King’s', long: 'King’s College London', name: 'King’s College London', exam: 'a King’s exam answer', src: 'Module information from King’s College London’s module pages', eg: '4SSPS101', course: 'e.g. BSc Economics' } };
  var UNI_ORDER = ['ucl', 'imperial', 'qmul', 'lse', 'kcl'];
  var CODE_RE = /^(?:[A-Za-z]{2,4}\d[0-9A-Za-z]{1,5}|[0-7][A-Za-z]{2,4}[0-9A-Za-z]{2,5})$/; // UCL ECON0013, Imperial MATH40001, Queen Mary ECN115, LSE EC1A1, King's 4SSPS101
  function codeSearch(t) { return /^[A-Za-z]{4}\d{0,5}$/.test(t) || CODE_RE.test(t) || /^[A-Za-z]{2,3}\d{1,4}$/.test(t) || /^[0-7][A-Za-z]{1,4}[0-9A-Za-z]{0,5}$/.test(t); }
  function uniId() { return (S.profile && S.profile.uni) || (S.setup && S.setup.uni) || 'ucl'; }
  function UN(u) { return UNIS[u || uniId()] || UNIS.ucl; }
  function tutorName(dept, u) { return (/medic|surgery|neurolog|infection|cardio|cancer|health|ear institute|pharmacy/i.test(dept || '') ? 'Dr ' : 'Professor ') + (UN(u).tutor || UN(u).short); }
  // each module gets its own colour (strong, tint, text on tint), like subjects on revision sites
  var MOD_COLS = [['#0F8B7E', '#E0F3EF', '#0B5F56'], ['#4F5BD5', '#ECEEFC', '#343E9E'], ['#D9603B', '#FDEBE4', '#A33A1C'], ['#8A4FCF', '#F2EAFC', '#5F2F9A'],
    ['#C98500', '#FFF2D3', '#7A5100'], ['#1F7AC4', '#E3EFFA', '#145387'], ['#CC467A', '#FCE7EF', '#962A52'], ['#2E8A4E', '#E4F4E9', '#1F6337']];
  function modCol(code) { var i = -1; S.mods.forEach(function (m, k) { if (m.code === code) i = k; }); if (i < 0) { i = 0; for (var k = 0; k < code.length; k++) i += code.charCodeAt(k); } return MOD_COLS[i % MOD_COLS.length]; }
  function modVars(code) { var c = modCol(code); return '--mc:' + c[0] + ';--mt:' + c[1] + ';--mx:' + c[2]; }
  function modInit(code) { var l = String(code).replace(/^[0-9]+/, '').replace(/[^A-Za-z]/g, ''); return (l.slice(0, 2) || String(code).slice(0, 2)).toUpperCase(); }
  function icon(d) { return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>'; }

  // ---------- routing ----------
  function tabOf(path) {
    path = path.replace(/\/$/, '') || '/dashboard';
    if (path.indexOf('/dashboard/practice') === 0) return 'practice';
    if (path.indexOf('/dashboard/anatomy') === 0) return 'anatomy';
    if (path.indexOf('/dashboard/quiz') === 0) return 'quiz';
    for (var i = 1; i < TABS.length; i++) if (path === TABS[i].path) return TABS[i].id;
    return 'home';
  }
  function nav(href) { history.pushState(null, '', href); show(); }
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest('a[href]'); if (!a || a.target) return;
    var href = a.getAttribute('href');
    if (/^\/dashboard(\/|$|\?)/.test(href)) { e.preventDefault(); closeMenu(); nav(href); }
  });
  window.addEventListener('popstate', show);

  function show() {
    if (S.profile === undefined) return; // still loading
    if (!S.profile || (S.setup && S.setup.editing)) { renderSetup(); return; }
    $('db').classList.remove('setup');
    var tab = tabOf(location.pathname);
    document.querySelectorAll('.db-nav a').forEach(function (a) { if (a.getAttribute('data-tab') === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    document.querySelectorAll('.db-tab').forEach(function (sec) { sec.hidden = sec.getAttribute('data-tab') !== tab; });
    var t = TABS.filter(function (x) { return x.id === tab; })[0];
    document.title = (t ? t.label : 'Dashboard') + ' · ' + BRAND;
    if (tab === 'cards' || tab === 'exam') setMode(tab); else if (tab === 'practice') setMode(/[?&]exam=/.test(location.search) ? 'exam' : 'arena');
    renderSide(); renderTop(); navAnatomy();
    if (tab !== 'anatomy' && anatMod) anatMod.leave();
    if (tab !== 'quiz' && quizMod) quizMod.leave();
    if (tab === 'home') renderHome();
    else if (tab === 'cards') renderCards();
    else if (tab === 'exam') renderExam();
    else if (tab === 'practice') { if (window.Marker) window.Marker.route(); }
    else if (tab === 'tutor') renderTutor();
    else if (tab === 'history') renderHistory();
    else if (tab === 'account') renderAccount();
    else if (tab === 'play') renderPlay();
    else if (tab === 'anatomy') renderAnatomy();
    else if (tab === 'quiz') renderQuiz();
    if (tab !== 'practice') window.scrollTo(0, 0); // the marker scrolls itself (e.g. to an opened topic)
  }

  // ---------- data ----------
  function loadMods() {
    return rest('my_modules?select=code,added_at,exam_date,ucl_modules(code,title,level,credits,department,summary,uni)&order=added_at.asc').then(function (rows) {
      S.fcn = null; S.mods = (rows || []).map(function (r) { var m = r.ucl_modules || { code: r.code, title: r.code }; m.exam_date = r.exam_date || null; return m; })
        .filter(function (m) { var u = S.profile && S.profile.uni; return !u || !m.uni || m.uni === u; }); // modules from another university stay hidden
    });
  }
  function loadAttempts() {
    return rest('mark_attempts?select=id,code,question,question_id,topic_pos,tier,answer,minutes,result,real_mark,created_at&order=created_at.desc&limit=300').then(function (rows) { S.attempts = rows || []; return S.attempts; });
  }
  function loadPlan() {
    return rest('rpc/my_plan', { method: 'POST', body: '{}' }).then(function (d) { S.plan = d; }).catch(function () { S.plan = null; });
  }
  function hasMod(code) { return S.mods.some(function (m) { return m.code === code; }); }
  function addMods(list) {
    var rows = list.filter(function (m) { return !hasMod(m.code); });
    if (!rows.length) return Promise.resolve();
    return rest('my_modules', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal', body: rows.map(function (m) { return { code: m.code }; }) })
      .then(function () { rows.forEach(function (m) { S.mods.push(m); }); renderSide(); });
  }
  function removeMod(code) {
    return rest('my_modules?code=eq.' + encodeURIComponent(code), { method: 'DELETE', prefer: 'return=minimal' })
      .then(function () { S.mods = S.mods.filter(function (m) { return m.code !== code; }); renderSide(); });
  }
  var chTimer = null;
  window.MarkHooks = {
    myModules: function () { return S.mods; },
    uni: function () { return uniId(); },
    has: hasMod,
    changed: function () { clearTimeout(chTimer); chTimer = setTimeout(function () { refreshStudy(true); }, 700); },
    toggle: function (mod) { return hasMod(mod.code) ? removeMod(mod.code) : addMods([mod]); },
    // a module that isn't in the catalogue (rpc/add_own_module, supabase/sql/crowd_cards.sql): it joins my modules at once
    addOwn: function (code, title) {
      return rest('rpc/add_own_module', { method: 'POST', body: { p_code: code, p_title: title, p_uni: uniId() } }).then(function (d) {
        if (d && d.ok) { track(d.added ? 'module_added_own' : 'module_added'); if (!hasMod(d.code)) { S.mods.push({ code: d.code, title: d.title, uni: d.uni, exam_date: null }); renderSide(); } }
        return d || { ok: false };
      }, function () { return { ok: false, message: 'Adding modules isn’t available just yet. Try again later.' }; });
    },
    examDate: function (code) { var m = S.mods.filter(function (x) { return x.code === code; })[0]; return m ? m.exam_date : null; },
    setExamDate: function (code, date) {
      return rest('my_modules?code=eq.' + encodeURIComponent(code), { method: 'PATCH', prefer: 'return=minimal', body: { exam_date: date || null } })
        .then(function () { S.mods.forEach(function (m) { if (m.code === code) m.exam_date = date || null; }); });
    }
  };

  // ---------- sidebar: revision mode + University → Module → Topic tree with R/A/G dots ----------
  function setMode(m) { if (S.mode === m) return; S.mode = m; lsSet('unizy:mode', m); }
  function modeHref(code) { return '/dashboard/practice/' + code; } // Flashcards and Exam simulator have their own pages in the sidebar
  function topicsOf(code) { return S.today ? S.today.topics.filter(function (t) { return t.code === code; }) : null; }
  function ratingOf(code, pos) { var r = S.today && S.today.ratings.filter(function (x) { return x.code === code && x.topic_pos === pos; })[0]; return r ? r.rating : ''; }
  function topicStatus(code, pos, d) { d = d || modData(code); if (!d.qById) d.qById = ST.index(d.questions); return ST.ragStatus(ST.topicMastery(pos, d), ratingOf(code, pos)); }
  function curCode() {
    var m = /\/dashboard\/practice\/([A-Z]{2,4}[0-9][0-9A-Z]{1,5}|[0-7][A-Z]{2,4}[0-9A-Z]{2,5})/.exec(location.pathname);
    if (m) return m[1];
    var t = tabOf(location.pathname);
    return t === 'cards' || t === 'exam' || t === 'tutor' ? new URLSearchParams(location.search).get('m') : null;
  }
  function renderSide() {
    document.querySelectorAll('.db-seg a').forEach(function (a) { if (a.getAttribute('data-mode') === S.mode) a.setAttribute('aria-pressed', 'true'); else a.removeAttribute('aria-pressed'); });
    var el = $('db-mods'); if (!el) return;
    var cur = curCode(), curT = new URLSearchParams(location.search).get('t');
    if (!S.mods.length) { el.innerHTML = '<li class="db-empty">No modules yet. <a href="/dashboard/practice">Add one</a></li>'; return; }
    var unis = []; S.mods.forEach(function (m) { var u = m.uni || 'ucl'; if (unis.indexOf(u) < 0) unis.push(u); });
    el.innerHTML = unis.map(function (u) {
      return (unis.length > 1 ? '<li class="db-uni">' + esc(UN(u).long) + '</li>' : '') + S.mods.filter(function (m) { return (m.uni || 'ucl') === u; }).map(function (m) {
        var tps = topicsOf(m.code), d = modData(m.code), ms = tps && tps.length ? masteryOf(m.code) : null;
        var st = tps ? tps.map(function (t) { return topicStatus(m.code, t.position, d); }) : [];
        var hit = S.ragf && st.indexOf(S.ragf) >= 0;
        var open = S.treeOpen[m.code] != null ? S.treeOpen[m.code] : cur === m.code;
        if (hit) open = true;
        var row = '<div class="db-trow"><button type="button" class="db-tx" data-tx="' + m.code + '" aria-expanded="' + !!open + '" aria-label="Show topics in ' + esc(m.code) + '"><span></span></button><a href="' + modeHref(m.code) + '"' + (cur === m.code && curT == null ? ' aria-current="page"' : '') + '><span class="db-mcode">' + esc(m.code) + '</span><span class="db-mtitle">' + esc(m.title) + '</span></a>' + '</div>';
        var kids = '';
        if (open) {
          if (tps === null) kids = '<li class="db-tnone">Loading topics…</li>';
          else if (!tps.length) kids = '<li class="db-tnone"><a href="/dashboard/practice/' + m.code + '">Open to build its topic map →</a></li>';
          else kids = tps.map(function (t, i) {
            var rs = st[i];
            return '<li><a href="/dashboard/practice/' + m.code + '?t=' + t.position + '" data-rs="' + rs + '"' + (cur === m.code && curT === String(t.position) ? ' aria-current="page"' : '') + ' title="' + esc(rs ? ST.RAGF[rs] : 'Not started') + '"><i class="dot ' + (rs || 'n') + '"></i><span class="n">T' + (t.position + 1) + '</span><span class="tt">' + esc(t.title) + '</span></a></li>';
          }).join('');
          kids = '<ul class="db-tt">' + kids + '</ul>';
        }
        return '<li class="db-tm' + (open ? ' open' : '') + (cur === m.code ? ' cur' : '') + '" style="' + modVars(m.code) + '">' + row + kids + '</li>';
      }).join('');
    }).join('');
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-tx]'); if (!b) return;
    var c = b.getAttribute('data-tx'); S.treeOpen[c] = b.getAttribute('aria-expanded') !== 'true';
    try { localStorage.setItem('unizy:tree', JSON.stringify(S.treeOpen)); } catch (er) {}
    renderSide();
  });
  document.addEventListener('click', function (e) { var a = e.target.closest('.db-seg a'); if (a) setMode(a.getAttribute('data-mode')); }, true);

  // ---------- top bar: command palette, cards due, R/A/G highlight, plan ----------
  function renderTop() {
    var n = S.cards ? S.cards.length : null, nb = $('db-navdue');
    if (nb) { nb.hidden = !n; nb.textContent = n >= 60 ? '60+' : String(n || ''); nb.title = (n || 0) + ' flashcard' + (n === 1 ? '' : 's') + ' due today'; }
    var counts = { r: 0, a: 0, g: 0 };
    if (S.today) S.mods.forEach(function (m) { var d = modData(m.code); (topicsOf(m.code) || []).forEach(function (t) { var rs = topicStatus(m.code, t.position, d); if (rs) counts[rs]++; }); });
    var rf = $('db-ragf');
    if (rf) rf.innerHTML = S.mods.length ? '<label class="db-ragsel"><span>Show</span><select id="db-ragsel" aria-label="Highlight topics by how confident you are">' +
      '<option value=""' + (!S.ragf ? ' selected' : '') + '>All topics</option>' + ['r', 'a', 'g'].map(function (k) {
        return '<option value="' + k + '"' + (S.ragf === k ? ' selected' : '') + '>' + ST.RAGF[k] + ' topics' + (S.today ? ' (' + counts[k] + ')' : '') + '</option>';
      }).join('') + '</select></label>' : '';
    document.documentElement.setAttribute('data-rag', S.ragf || '');
    var pl = $('db-plan'); if (pl) pl.innerHTML = planChip();
    var k = $('db-kbd'); if (k && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) k.textContent = '⌘K';
  }
  document.addEventListener('change', function (e) {
    if (!e.target || e.target.id !== 'db-ragsel') return;
    S.ragf = e.target.value; lsSet('unizy:ragf', S.ragf); track('ragf_' + (S.ragf || 'all'));
    renderTop(); renderSide();
  });
  // one refresh of everything the sidebar, top bar and Home need (topics, questions, ratings, recall, attempts, due cards)
  var studyP = null, studyAt = 0;
  function refreshStudy(force) {
    if (studyP) return studyP;
    if (!force && S.today && Date.now() - studyAt < 8000) return Promise.resolve();
    studyP = Promise.all([loadAttempts().catch(function () {}), loadToday().catch(function () { S.today = S.today || { topics: [], qs: [], recalls: [], ratings: [] }; S.cards = S.cards || []; })])
      .then(function () { studyAt = Date.now(); studyP = null; renderSide(); renderTop(); var t = tabOf(location.pathname); if (t === 'home' && homeDraw) homeDraw(); if (t === 'exam') renderExam(); if (t === 'home') maybeTour(); });
    return studyP;
  }

  // ---------- one-time dashboard tour (tour.js): first visit to Home after sign-up and set-up ----------
  function authUser(method, body) {
    return token().then(function (t) {
      if (!t) throw new Error('signin');
      return fetch(CFG.supabaseUrl + '/auth/v1/user', { method: method || 'GET', headers: { apikey: CFG.anonKey, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
        .then(function (r) { if (!r.ok) throw new Error('auth'); return r.json(); });
    });
  }
  function tourCtx() {
    var n = S.today ? nextUp() : null, m = S.mods[0];
    return { uid: uid(), plan: S.plan, uni: UN().short, tutor: m ? tutorName(m.department, m.uni) : 'Professor ' + (UN().tutor || UN().short),
      nextHref: n && n.href ? n.href : n && n.mod ? '/dashboard/practice/' + n.mod.code : '',
      nav: nav, track: track, auth: authUser, ready: function () { return !!S.today && tabOf(location.pathname) === 'home' && !PAL.open; } };
  }
  function replayTour() {
    track('tour_replay');
    var go = function () { if (window.UnizyTour && !window.UnizyTour.active()) window.UnizyTour.start(tourCtx()); };
    if (tabOf(location.pathname) === 'home') go(); else { nav('/dashboard'); setTimeout(go, 700); }
  }
  document.addEventListener('click', function (e) { if (e.target.closest('#db-replay')) replayTour(); });
  var tourTried = false;
  function maybeTour() {
    if (tourTried || !window.UnizyTour || !S.profile) return;
    tourTried = true;
    window.UnizyTour.maybe(tourCtx());
  }

  // command palette (Ctrl/⌘ K): any of your modules or topics, any catalogue module, "ECON0002 W3" jumps to topic 3
  var PAL = { open: false, q: '', sel: 0, items: [], cat: [], seq: 0 };
  var ACTIONS = [['Home', '/dashboard', 'Next up and your modules'], ['Practice & marking', '/dashboard/practice', 'Questions by topic'], ['Flashcards', '/dashboard/cards', 'Decks and cards due'], ['Exam simulator', '/dashboard/exam', 'Timed, no hints'], ['Tutor', '/dashboard/tutor', 'Ask'], ['Marked answers', '/dashboard/history', 'History'], ['Account', '/dashboard/account', 'Settings']];
  function palItems() {
    var q = PAL.q.trim(), out = [], low = q.toLowerCase();
    var jump = /^([A-Za-z]{2,4}\d[0-9A-Za-z]{1,5}|[0-7][A-Za-z]{2,4}[0-9A-Za-z]{2,5})\s*[-·:]?\s*(?:w|wk|week|t|topic|lecture|l)?\s*(\d{1,2})$/i.exec(q);
    if (jump) {
      var code = jump[1].toUpperCase(), n = +jump[2], t = (topicsOf(code) || []).filter(function (x) { return x.position === n - 1; })[0];
      out.push({ g: 'Jump to', label: code + ' · Topic ' + n, sub: t ? t.title : 'Opens the module at topic ' + n, href: '/dashboard/practice/' + code + '?t=' + (n - 1), rs: t ? topicStatus(code, t.position) : '' });
    }
    var tok = low.split(/\s+/).filter(Boolean);
    var ok = function (h) { h = h.toLowerCase(); return tok.every(function (w) { return h.indexOf(w) >= 0; }); };
    if (!tok.length) ACTIONS.forEach(function (a) { out.push({ g: 'Go to', label: a[0], sub: a[2], href: a[1] }); });
    if (anatomyOn() && (!tok.length || ok('anatomy 3d bones skull muscles organs brain heart'))) out.push({ g: 'Go to', label: 'Anatomy', sub: '3D bones, organs and muscles', href: '/dashboard/anatomy' });
    if (quizOn() && (!tok.length || ok('quiz game test match learn flashcards race leaderboard'))) out.push({ g: 'Go to', label: 'Quiz', sub: 'Games built from your modules', href: '/dashboard/quiz' });
    S.mods.forEach(function (m) { if (!tok.length || ok(m.code + ' ' + m.title)) out.push({ g: 'My modules', label: m.code, sub: m.title, href: '/dashboard/practice/' + m.code }); });
    if (tok.length) {
      var tops = [];
      S.mods.forEach(function (m) { (topicsOf(m.code) || []).forEach(function (t) { if (ok(m.code + ' w' + (t.position + 1) + ' t' + (t.position + 1) + ' week ' + (t.position + 1) + ' ' + t.title)) tops.push({ g: 'Topics', label: m.code + ' · T' + (t.position + 1), sub: t.title, href: '/dashboard/practice/' + m.code + '?t=' + t.position, rs: topicStatus(m.code, t.position) }); }); });
      out = out.concat(tops.slice(0, 12));
      ACTIONS.forEach(function (a) { if (ok(a[0])) out.push({ g: 'Go to', label: a[0], sub: a[2], href: a[1] }); });
      PAL.cat.forEach(function (m) { if (!hasMod(m.code)) out.push({ g: 'All ' + UN().short + ' modules', label: m.code, sub: m.title + (m.department ? ' · ' + m.department : ''), href: '/dashboard/practice/' + m.code }); });
    }
    return out;
  }
  var palTimer = null;
  function palSearch() {
    clearTimeout(palTimer);
    var t = PAL.q.trim().replace(/[%*,()]/g, ' ').trim().replace(/\s*(?:w|wk|week|t|topic)?\s*\d{1,2}$/i, function (x) { return /^(?:[A-Za-z]{2,4}\d[0-9A-Za-z]{1,4}|[0-7][A-Za-z]{2,4}[0-9A-Za-z]{2,5})\b/.test(PAL.q.trim()) ? '' : x; }).trim();
    if (t.length < 2) { PAL.cat = []; return; }
    palTimer = setTimeout(function () {
      var seq = ++PAL.seq;
      var filt = codeSearch(t) ? 'code=ilike.' + encodeURIComponent(t.toUpperCase() + '*') : 'or=(title.ilike.*' + encodeURIComponent(t) + '*,code.ilike.*' + encodeURIComponent(t) + '*)';
      rest('ucl_modules?select=code,title,department&uni=eq.' + uniId() + '&' + filt + '&level=lte.7&order=level.asc,code.asc&limit=8').then(function (rows) { if (seq === PAL.seq && PAL.open) { PAL.cat = rows || []; palPaint(); } }).catch(function () {});
    }, 160);
  }
  function palOpen() {
    if (PAL.open || !S.profile) return;
    PAL.open = true; PAL.q = ''; PAL.sel = 0; PAL.cat = [];
    var d = document.createElement('div'); d.id = 'db-pal'; d.className = 'db-pal';
    d.innerHTML = '<div class="db-palbox" role="dialog" aria-modal="true" aria-label="Jump to a module or topic"><div class="db-palin"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4"/></svg><input id="db-palq" type="text" autocomplete="off" spellcheck="false" placeholder="Module code, topic or page… e.g. ECON0002 W3" aria-controls="db-pallist"><kbd>Esc</kbd></div><ul id="db-pallist" class="db-pallist" role="listbox"></ul><p class="db-palfoot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span><span>Type a code + week, e.g. <b>ECON0002 W3</b></span></p></div>';
    document.body.appendChild(d);
    d.addEventListener('mousedown', function (e) { if (e.target === d) palClose(); });
    d.addEventListener('click', function (e) { var li = e.target.closest('[data-pi]'); if (li) { PAL.sel = +li.getAttribute('data-pi'); palGo(); } });
    var inp = $('db-palq');
    inp.addEventListener('input', function () { PAL.q = inp.value; PAL.sel = 0; palSearch(); palPaint(); });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); PAL.sel = Math.min(PAL.items.length - 1, PAL.sel + 1); palPaint(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); PAL.sel = Math.max(0, PAL.sel - 1); palPaint(); }
      else if (e.key === 'Enter') { e.preventDefault(); palGo(); }
      else if (e.key === 'Escape') { e.preventDefault(); palClose(); }
    });
    palPaint(); inp.focus(); track('palette_open');
  }
  function palPaint() {
    var ul = $('db-pallist'); if (!ul) return;
    PAL.items = palItems();
    if (PAL.sel >= PAL.items.length) PAL.sel = Math.max(0, PAL.items.length - 1);
    var g = '';
    ul.innerHTML = PAL.items.length ? PAL.items.map(function (it, i) {
      var head = it.g !== g ? '<li class="db-palg" role="presentation">' + esc(it.g) + '</li>' : ''; g = it.g;
      return head + '<li role="option" data-pi="' + i + '"' + (i === PAL.sel ? ' aria-selected="true"' : '') + '>' + (it.rs != null ? '<i class="dot ' + (it.rs || 'n') + '"></i>' : '') + '<b>' + esc(it.label) + '</b><span>' + esc(it.sub || '') + '</span>' + (i === PAL.sel ? '<kbd>↵</kbd>' : '') + '</li>';
    }).join('') : '<li class="db-palnone">Nothing matches. Try a module code like ECON0002.</li>';
    var s2 = ul.querySelector('[aria-selected]'); if (s2) s2.scrollIntoView({ block: 'nearest' });
  }
  function palGo() { var it = PAL.items[PAL.sel]; if (!it) return; palClose(); track('palette_go'); nav(it.href); }
  function palClose() { PAL.open = false; var d = $('db-pal'); if (d) d.remove(); }
  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); if (PAL.open) palClose(); else palOpen(); return; }
    if (e.key === '/' && !PAL.open && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || '') && !(document.activeElement || {}).isContentEditable) { e.preventDefault(); palOpen(); }
  });
  document.addEventListener('click', function (e) { if (e.target.closest('#db-cmdk')) palOpen(); });

  function closeMenu() { var d = $('db'); if (d) d.classList.remove('menu'); }

  // ---------- set-up (first run, and "Change course & modules" later): university, course, year, modules ----------
  // Course lists: UCL from /data/courses-ucl.json (every undergraduate course, with the catalogue code prefixes each one
  // uses); Imperial, Queen Mary and LSE from their official programme specifications / directories via uni_courses().
  // A course that isn't listed can be typed in, with the subjects it covers picked by search.
  var LEGACY = null;
  function loadLegacy() {
    if (LEGACY) return Promise.resolve(LEGACY);
    return fetch('/data/ucl-courses.json').then(function (r) { return r.json(); }).then(function (c) { LEGACY = c || []; return LEGACY; }).catch(function () { LEGACY = []; return LEGACY; });
  }
  S.coursesBy = {};
  function prettyCourse(n) {
    n = String(n || '').trim();
    var m = /^(BA|BSc|BEng|MEng|MSci|LLB|iBSc|MBBS(?:\/BSc)?|MA)\s+(?:in\s+)?(.+)$/.exec(n);
    if (m) n = m[2] + ' ' + m[1];
    return n.replace(/\s+/g, ' ');
  }
  function loadCourses(u) {
    u = u || uniId();
    if (S.coursesBy[u]) return Promise.resolve(S.coursesBy[u]);
    var p = u === 'ucl'
      ? Promise.all([fetch('/data/courses-ucl.json').then(function (r) { return r.json(); }), loadLegacy()]).then(function (r) {
          var leg = {}; r[1].forEach(function (c) { leg[c.name.replace(/\s*\(Hons\)$/, '').toLowerCase()] = c; });
          return r[0].map(function (c) { return { id: c.id, n: c.n, y: c.y, p: c.p, legacy: leg[c.n.toLowerCase()] || null }; });
        })
      : rest('rpc/uni_courses', { method: 'POST', body: { p_uni: u } }).then(function (rows) {
          var seen = {};
          return (rows || []).map(function (c) { return { id: u + ':' + c.prog, n: prettyCourse(c.name), y: c.years, prog: c.prog }; })
            .filter(function (c) { var k = c.n.toLowerCase(); if (seen[k]) return false; seen[k] = 1; return true; })
            .sort(function (a, b) { return a.n.localeCompare(b.n); });
        });
    return p.then(function (list) { S.coursesBy[u] = list; return list; }).catch(function () { S.coursesBy[u] = []; return []; });
  }
  function loadDepts() {
    if (S.depts && S.deptsUni === S.setup.uni) return Promise.resolve(S.depts);
    var u = S.setup.uni;
    return rest('ucl_departments?select=department,ug_modules&uni=eq.' + u + '&ug_modules=gt.0&order=department.asc').then(function (d) { S.depts = d || []; S.deptsUni = u; return S.depts; });
  }
  var POPULAR = { ucl: ['Economics BSc (Econ)', 'Law LLB', 'Medicine MBBS BSc', 'History BA', 'Psychology BSc', 'Computer Science BSc', 'Linguistics BA', 'Philosophy, Politics and Economics BSc', 'English BA', 'Politics and International Relations BSc'] };
  function lsUni() { var u = lsGet('unizy:uni'); return UNI_ORDER.indexOf(u) >= 0 ? u : null; }
  // the student's university colours (dash.css html[data-uni] rules, the same colours as the homepage); none = Unizy's own
  function themeUni(u) { try { document.documentElement.setAttribute('data-uni', UNI_ORDER.indexOf(u) >= 0 ? u : 'all'); } catch (e) {} }
  // a uni email tells us the university (student.ucl.ac.uk, live.ucl.ac.uk … match too)
  var EMAIL_UNI = [[/(^|\.)ucl\.ac\.uk$/, 'ucl'], [/(^|\.)(imperial|ic)\.ac\.uk$/, 'imperial'], [/(^|\.)qmul\.ac\.uk$/, 'qmul'], [/(^|\.)lse\.ac\.uk$/, 'lse'], [/(^|\.)kcl\.ac\.uk$/, 'kcl']];
  function emailUni() {
    var s = getSession(), dom = String((s && s.user && s.user.email) || '').toLowerCase().split('@')[1] || '';
    for (var i = 0; i < EMAIL_UNI.length; i++) if (EMAIL_UNI[i][0].test(dom)) return EMAIL_UNI[i][1];
    return null;
  }
  function startSetup(editing) {
    var p = S.profile || {};
    var guess = !p.uni && !lsUni() ? emailUni() : null;
    if (guess) track('setup_uni_guess');
    S.setup = { step: 1, uni: p.uni || lsUni() || guess, guessed: !!guess, course: null, cq: '', name: '', subjects: [], subq: '', subres: null, year: null, picks: {}, sugg: null, q: '', results: [], editing: !!editing, current: {} };
    if (editing) {
      S.mods.forEach(function (m) { S.setup.picks[m.code] = m; S.setup.current[m.code] = true; });
      S.setup.year = p.year || null;
    }
    renderSetup();
    if (S.setup.uni) loadCourses(S.setup.uni).then(function () {
      var st = S.setup; if (!st) return;
      if (editing && p.course) {
        var hit = (S.coursesBy[st.uni] || []).filter(function (c) { return c.n === p.course || (p.course_id && c.id === p.course_id); })[0];
        if (hit) st.course = hit; else { st.course = 'other'; st.name = p.course; if (p.department) st.subjects = [{ dept: p.department }]; }
      }
      renderSetup();
    });
  }
  function courseMatches(st) {
    var all = S.coursesBy[st.uni];
    if (!all) return null;
    var q = st.cq.trim().toLowerCase().replace(/[()]/g, ' ');
    if (!q) {
      var pop = POPULAR[st.uni];
      return pop ? pop.map(function (n) { return all.filter(function (c) { return c.n === n; })[0]; }).filter(Boolean) : all.slice(0, 10);
    }
    var words = q.split(/\s+/).filter(Boolean);
    return all.filter(function (c) { var h = c.n.toLowerCase(); return words.every(function (w) { return h.indexOf(w) >= 0; }); })
      .sort(function (a, b) { return (a.n.toLowerCase().indexOf(words[0]) === 0 ? 0 : 1) - (b.n.toLowerCase().indexOf(words[0]) === 0 ? 0 : 1) || a.n.length - b.n.length; })
      .slice(0, 14);
  }
  function renderSetup() {
    $('db').classList.add('setup');
    var st = S.setup || startSetup(false) || S.setup;
    var U0 = UNIS[st.uni] || null;
    var cancel = st.editing ? '<button type="button" class="btn line" data-setup="cancel">Cancel</button>' : '';
    var box = $('db-setup'), html = '<div class="db-setup-in"><p class="db-steps"><span' + (st.step === 1 ? ' class="on"' : '') + '>1. Course and year</span><span' + (st.step === 3 ? ' class="on"' : '') + '>2. Modules</span></p>';
    if (st.step === 1) {
      var changing = st.editing && S.profile && S.profile.course;
      html += '<h1>' + (changing ? 'Change your course' : (firstName() ? 'Welcome, ' + esc(firstName()) + '. ' : '') + 'Where do you study?') + '</h1>';
      if (changing) html += '<p class="lead">Pick a different university or course. You choose which modules to keep on the last step.</p>';
      else if (st.guessed && U0) html += '<p class="lead">We’ve picked ' + esc(U0.short) + ' from your email. Tap another university if that’s wrong.</p>';
      html += '<div class="db-unis">' + UNI_ORDER.map(function (u) { return '<button type="button" class="db-course db-uni-' + u + (st.uni === u ? ' on' : '') + '" data-uni="' + u + '"><b>' + esc(UNIS[u].short) + '</b><small>' + esc(UNIS[u].name) + '</small></button>'; }).join('') + '</div>';
      if (U0) {
        var all = S.coursesBy[st.uni], list = courseMatches(st);
        html += '<h2 class="db-sub">What do you study at ' + esc(U0.short) + '?</h2>';
        if (st.course && st.course !== 'other') html += '<div class="db-picked"><span>Your course</span><b>' + esc(st.course.n) + '</b><button type="button" class="mk-clear" data-setup="unpick">Change</button></div>';
        else if (st.course !== 'other') {
          html += '<input id="db-cq" class="db-cq" type="search" autocomplete="off" placeholder="' + (all ? (all.length ? 'Search ' + all.length.toLocaleString('en-GB') + ' ' + esc(U0.short) + ' courses' : 'Type your course') + ', e.g. ' + (st.uni === 'ucl' ? 'Linguistics' : st.uni === 'lse' ? 'Economics' : st.uni === 'imperial' ? 'Mechanical Engineering' : 'Law') : 'Loading courses…') + '" value="' + esc(st.cq) + '" aria-label="Search for your course">';
          html += '<p class="db-cq-h">' + (st.cq.trim() ? (list && list.length ? 'Matching courses' : 'No course matches “' + esc(st.cq.trim()) + '”.') : (st.uni === 'ucl' ? 'Popular courses' : 'Courses')) + '</p>';
          html += '<div class="db-courses db-clist">' + (list || []).map(function (c) { return '<button type="button" class="db-course" data-course="' + esc(c.id) + '">' + esc(c.n) + '</button>'; }).join('') + '</div>';
          html += '<button type="button" class="db-notlisted" data-course="other">My course isn’t listed →</button>';
        }
        if (st.course === 'other') {
          var subs = st.subjects;
          html += '<div class="db-other"><label class="mk-lab" for="db-cname">Your course</label><input id="db-cname" type="text" placeholder="e.g. ' + (st.uni === 'ucl' ? 'Linguistics BA' : esc(U0.course ? U0.course.replace(/^e\.g\. /, '') : 'Economics BSc')) + '" value="' + esc(st.name) + '">' +
            '<label class="mk-lab" for="db-subq">What subjects does it cover? <small>Pick up to 4</small></label>' +
            (subs.length ? '<div class="db-chips">' + subs.map(function (s2, i) { return '<span class="db-chip2">' + esc(s2.dept) + '<button type="button" data-subrm="' + i + '" aria-label="Remove">×</button></span>'; }).join('') + '</div>' : '') +
            (subs.length < 4 ? '<input id="db-subq" type="search" autocomplete="off" placeholder="Type a subject, e.g. linguistics, law, chemistry" value="' + esc(st.subq) + '"><ul class="db-sres" id="db-subres"></ul>' : '') +
            '<button type="button" class="mk-clear" data-setup="unpick">← Back to the course list</button></div>';
        }
      } else html += '<p class="lead">Pick your university to see its courses.</p>';
      var courseOk = st.course && (st.course !== 'other' || (st.name.trim() && st.subjects.length));
      if (courseOk) {
        var years = st.course !== 'other' ? st.course.y : /medic|mbbs/i.test(st.name) ? 6 : 4;
        html += '<h2 class="db-sub">Which year are you in?</h2><div class="db-years">';
        for (var y = 1; y <= Math.max(1, years); y++) html += '<button type="button" class="db-course' + (st.year === y ? ' on' : '') + '" data-year="' + y + '">Year ' + y + '</button>';
        html += '</div>';
      }
      var skip = st.editing ? '' : '<button type="button" class="btn line" data-setup="skip">Skip for now</button>';
      html += '<div class="db-setup-act">' + cancel + skip + '<button type="button" class="btn primary" data-setup="next1"' + (courseOk && st.year ? '' : ' disabled') + '>Continue</button></div>';
    } else {
      html += '<h1>Pick your modules</h1><p class="lead">These sit in your sidebar so you can practise them in one click. ' + (st.sugg && st.sugg.some(function (m) { return m.compulsory; }) ? 'Compulsory modules are ticked for you.' : 'Tick the ones you take this year.') + '</p>';
      if (st.sugg === null) html += '<p class="mk-hint">Finding your modules…</p>';
      else if (!st.sugg.length) html += '<p class="mk-hint">We couldn’t suggest modules for that year. Search for them below.</p>';
      else html += '<p class="mk-lab">Suggested for Year ' + st.year + '</p><ul class="db-picks">' + st.sugg.map(function (m) { return '<li><label><input type="checkbox" data-pick="' + m.code + '"' + (st.picks[m.code] ? ' checked' : '') + '><span class="db-mcode">' + esc(m.code) + '</span><span>' + esc(m.title) + (m.compulsory ? ' <em>Compulsory</em>' : '') + '</span></label></li>'; }).join('') + '</ul>';
      var sugg = {}; (st.sugg || []).forEach(function (m) { sugg[m.code] = 1; });
      var extra = Object.keys(st.picks).filter(function (c) { return !sugg[c]; });
      var cur = extra.filter(function (c) { return st.current[c]; }), added = extra.filter(function (c) { return !st.current[c] && st.picks[c]; });
      var other = Object.keys(st.current).filter(function (c) { var m = S.mods.filter(function (x) { return x.code === c; })[0]; return m && m.uni && m.uni !== st.uni; });
      var cur2 = Object.keys(st.current).filter(function (c) { return !sugg[c] && !st.picks[c] && other.indexOf(c) < 0; });
      if (other.length) html += '<p class="mk-hint">' + other.length + ' module' + (other.length === 1 ? '' : 's') + ' from your old university will be removed: ' + esc(other.join(', ')) + '.</p>';
      if (cur.length || cur2.length) html += '<p class="mk-lab">Your current modules <small>untick to remove them from your dashboard</small></p><ul class="db-picks">' + cur.concat(cur2).map(function (c) { var m = st.picks[c] || (S.mods.filter(function (x) { return x.code === c; })[0]) || {}; return '<li><label><input type="checkbox" data-pick="' + c + '"' + (st.picks[c] ? ' checked' : '') + '><span class="db-mcode">' + esc(c) + '</span><span>' + esc(m.title || '') + '</span></label></li>'; }).join('') + '</ul>';
      if (added.length) html += '<p class="mk-lab">Also added</p><ul class="db-picks">' + added.map(function (c) { var m = st.picks[c]; return '<li><label><input type="checkbox" data-pick="' + c + '" checked><span class="db-mcode">' + esc(c) + '</span><span>' + esc(m.title || '') + '</span></label></li>'; }).join('') + '</ul>';
      html += '<label class="mk-lab" for="db-sq">Add another module</label><input id="db-sq" type="search" autocomplete="off" placeholder="Search ' + esc((UNIS[st.uni] || UNIS.ucl).short) + ' modules by code or title, e.g. ' + esc((UNIS[st.uni] || {}).eg || 'PLIN0001') + '" value="' + esc(st.q) + '"><ul class="db-sres" id="db-sres"></ul>';
      var n = Object.keys(st.picks).filter(function (c) { return st.picks[c]; }).length;
      var rm = Object.keys(st.current).filter(function (c) { return !st.picks[c]; }).length;
      html += '<div class="db-setup-act">' + cancel + '<button type="button" class="btn line" data-setup="back">Back</button><button type="button" class="btn primary" data-setup="finish">' + (st.editing ? 'Save changes (' + n + ' module' + (n === 1 ? '' : 's') + (rm ? ', ' + rm + ' removed' : '') + ')' : n ? 'Go to my dashboard (' + n + ' module' + (n === 1 ? '' : 's') + ')' : 'Skip for now') + '</button></div>';
    }
    html += '<p class="db-err" id="db-serr" hidden></p></div>';
    var f = document.activeElement && document.activeElement.id;
    box.innerHTML = html;
    if (f && $(f)) { var el = $(f); el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) {} }
    if (st.step === 3) setupResults();
    if (st.step === 1 && st.course === 'other') subResults();
  }
  function setupResults() {
    var st = S.setup, ul = $('db-sres'); if (!ul) return;
    ul.innerHTML = (st.results || []).map(function (m) { return '<li><button type="button" data-addpick="' + m.code + '"><span class="db-mcode">' + esc(m.code) + '</span> ' + esc(m.title) + ' <small>' + esc(m.department || '') + '</small></button></li>'; }).join('');
  }
  var sTimer = null;
  function setupSearch(q) {
    var st = S.setup; st.q = q; clearTimeout(sTimer);
    var t = q.trim().replace(/[%*,()"]/g, ' ').trim();
    if (t.length < 2) { st.results = []; setupResults(); return; }
    sTimer = setTimeout(function () {
      var filt = codeSearch(t) ? 'code=ilike.' + encodeURIComponent(t.toUpperCase() + '*') : 'or=(title.ilike.*' + encodeURIComponent(t) + '*,code.ilike.*' + encodeURIComponent(t) + '*)';
      rest('ucl_modules?select=code,title,level,department&uni=eq.' + st.uni + '&' + filt + '&level=lte.7&order=level.asc,code.asc&limit=12').then(function (rows) { st.results = rows || []; setupResults(); }).catch(function () {});
    }, 180);
  }
  // "My course isn't listed": find the subjects (departments) by name, or by the modules they teach
  var subTimer = null;
  function subSearch(q) {
    var st = S.setup; st.subq = q; clearTimeout(subTimer);
    var t = q.trim().replace(/[%*,()"]/g, ' ').trim();
    if (t.length < 2) { st.subres = null; subResults(); return; }
    subTimer = setTimeout(function () {
      Promise.all([loadDepts(), rest('ucl_modules?select=department&uni=eq.' + st.uni + '&level=lte.6&title=ilike.*' + encodeURIComponent(t) + '*&limit=400').catch(function () { return []; })]).then(function (r) {
        var low = t.toLowerCase(), counts = {};
        (r[1] || []).forEach(function (m) { if (m.department) counts[m.department] = (counts[m.department] || 0) + 1; });
        var byName = (S.depts || []).filter(function (d) { return d.department.toLowerCase().indexOf(low) >= 0; }).map(function (d) { return { dept: d.department, why: 'Department' }; });
        var byMods = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).slice(0, 6).map(function (d) { return { dept: d, why: counts[d] + ' module' + (counts[d] === 1 ? '' : 's') + ' about “' + t + '”' }; });
        var seen = {}; st.subres = byName.concat(byMods).filter(function (x) { if (seen[x.dept] || st.subjects.some(function (s2) { return s2.dept === x.dept; })) return false; seen[x.dept] = 1; return true; }).slice(0, 8);
        subResults();
      });
    }, 220);
  }
  function subResults() {
    var st = S.setup, ul = $('db-subres'); if (!ul) return;
    if (!st.subres) { ul.innerHTML = ''; return; }
    ul.innerHTML = st.subres.length ? st.subres.map(function (x, i) { return '<li><button type="button" data-subadd="' + i + '"><b>' + esc(x.dept) + '</b> <small>' + esc(x.why) + '</small></button></li>'; }).join('') : '<li class="db-empty">Nothing found. Try another word.</li>';
  }
  function levelFor(st) {
    var c = st.course, integrated = c && c !== 'other' ? /\b(MEng|MSci|MPharm|MEngArch|MBBS)\b/.test(c.n) : false;
    return Math.min(integrated ? 7 : 6, 3 + (st.year || 1));
  }
  function suggest() {
    var st = S.setup; st.sugg = null; renderSetup();
    var c = st.course, lvl = levelFor(st), p;
    if (c && c !== 'other' && c.legacy && c.legacy.y[String(st.year)]) {
      var list = c.legacy.y[String(st.year)], codes = list.map(function (m) { return m.c; });
      p = rest('ucl_modules?select=code,title,level,department,credits&uni=eq.' + st.uni + '&code=in.(' + codes.join(',') + ')').then(function (rows) {
        var byCode = {}; (rows || []).forEach(function (r) { byCode[r.code] = r; });
        return list.filter(function (m) { return byCode[m.c]; }).map(function (m) { var r = byCode[m.c]; r.compulsory = m.s === 'c'; return r; });
      });
    } else if (c && c !== 'other' && c.prog) {
      p = rest('ucl_modules?select=code,title,level,department,credits,mtype,year_of_study&uni=eq.' + st.uni + '&programmes=cs.' + encodeURIComponent('{"' + c.prog.replace(/"/g, '\\"') + '"}') + '&order=code.asc&limit=400').then(function (rows) {
        return (rows || []).filter(function (m) { return m.year_of_study != null ? m.year_of_study === st.year : m.level === lvl; })
          .map(function (m) { m.compulsory = /compulsory|core/i.test(m.mtype || '') && !/stream|option|elective/i.test(m.mtype || ''); return m; })
          .sort(function (a, b) { return (b.compulsory ? 1 : 0) - (a.compulsory ? 1 : 0) || a.code.localeCompare(b.code); });
      });
    } else if (c && c !== 'other' && c.p && c.p.length) {
      p = rest('ucl_modules?select=code,title,level,department,credits&uni=eq.' + st.uni + '&level=eq.' + lvl + '&or=(' + c.p.map(function (x) { return 'code.like.' + x + '*'; }).join(',') + ')&order=code.asc&limit=150');
    } else {
      var depts = st.subjects.map(function (s2) { return '"' + s2.dept.replace(/"/g, '') + '"'; });
      p = depts.length ? rest('ucl_modules?select=code,title,level,department,credits&uni=eq.' + st.uni + '&department=in.(' + encodeURIComponent(depts.join(',')) + ')&level=eq.' + lvl + '&order=department.asc,code.asc&limit=160') : Promise.resolve([]);
    }
    p.then(function (rows) {
      st.sugg = rows || [];
      st.sugg.forEach(function (m) { if (m.compulsory) st.picks[m.code] = m; });
      renderSetup();
    }).catch(function () { st.sugg = []; renderSetup(); });
  }
  // "Skip for now": save just the university so the dashboard opens; Home then offers "Add your course"
  function skipSetup() {
    var st = S.setup, body = { user_id: uid(), uni: st.uni || 'ucl', updated_at: new Date().toISOString() };
    var btn = document.querySelector('[data-setup="skip"]'); if (btn) { btn.disabled = true; btn.textContent = 'Opening…'; }
    rest('study_profile', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: body }).then(function () {
      S.profile = { uni: body.uni, course: null, course_id: null, department: null, year: null }; S.setup = null; S.today = null; lsSet('unizy:uni', body.uni); themeUni(body.uni);
      track('setup_skip'); $('db').classList.remove('setup'); nav('/dashboard');
    }).catch(function (e) { var er = $('db-serr'); if (er) { er.hidden = false; er.textContent = e.message; } if (btn) { btn.disabled = false; btn.textContent = 'Skip for now'; } });
  }
  function finishSetup() {
    var st = S.setup, c = st.course;
    var picks = Object.keys(st.picks).filter(function (k) { return st.picks[k]; }).map(function (k) { return st.picks[k]; });
    var drop = Object.keys(st.current).filter(function (k) { return !st.picks[k]; });
    var body = { user_id: uid(), uni: st.uni, course: c === 'other' ? (st.name.trim() || null) : c.n, course_id: c === 'other' ? null : (c.legacy ? c.legacy.id : c.id).slice(0, 200),
      department: c === 'other' ? (st.subjects[0] ? st.subjects[0].dept : null) : null, year: st.year, updated_at: new Date().toISOString() };
    var btn = document.querySelector('[data-setup="finish"]'); if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    rest('study_profile', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: body })
      .then(function () { return Promise.all(drop.map(removeMod)); })
      .then(function () { return addMods(picks); })
      .then(function () {
        S.profile = body; var was = st.editing; S.setup = null; S.today = null; lsSet('unizy:uni', body.uni); themeUni(body.uni);
        track(was ? 'dash_course_changed' : 'dash_setup_done');
        $('db').classList.remove('setup');
        if (S.codeWelcome) { var cw = S.codeWelcome; S.codeWelcome = null; setTimeout(function () { codeWelcome(cw); }, 700); }
        if (was) { nav('/dashboard/account'); refreshStudy(true); return; }
        // new students go straight into a 5-minute question on their first module with a full pack, not an empty Home
        var codes = picks.map(function (m) { return m && m.code; }).filter(Boolean);
        if (!codes.length) { nav('/dashboard'); return; }
        rest('module_packs?status=eq.done&select=code&code=in.(' + codes.map(encodeURIComponent).join(',') + ')').then(function (rows) {
          var have = (rows || []).map(function (r) { return r.code; });
          var first = codes.filter(function (c) { return have.indexOf(c) >= 0; })[0];
          if (first) { track('setup_first_q'); nav('/dashboard/practice/' + first + '?q=start'); } else nav('/dashboard');
        }).catch(function () { nav('/dashboard'); });
      })
      .catch(function (e) { var er = $('db-serr'); if (er) { er.hidden = false; er.textContent = e.message; } if (btn) { btn.disabled = false; btn.textContent = 'Try again'; } });
  }
  document.addEventListener('click', function (e) {
    if (!S.setup || !$('db').classList.contains('setup')) return;
    var b = e.target.closest('button'); if (!b) return;
    var st = S.setup;
    if (b.hasAttribute('data-uni')) {
      var u = b.getAttribute('data-uni'); if (u === st.uni) return;
      st.uni = u; st.course = null; st.cq = ''; st.subjects = []; st.subq = ''; st.subres = null; S.depts = null;
      if (!st.editing) st.picks = {};
      // your modules always belong to your university: switching drops the old university's modules
      else Object.keys(st.picks).forEach(function (c) { var m = st.picks[c] || {}; if (m.uni && m.uni !== u) delete st.picks[c]; });
      lsSet('unizy:uni', u); themeUni(u);
      renderSetup(); loadCourses(u).then(renderSetup);
    } else if (b.hasAttribute('data-course')) {
      var id = b.getAttribute('data-course');
      st.course = id === 'other' ? 'other' : (S.coursesBy[st.uni] || []).filter(function (c) { return c.id === id; })[0] || null;
      if (id === 'other' && !st.name) st.name = st.cq.trim();
      if (st.course && st.course !== 'other' && st.year && st.year > st.course.y) st.year = null;
      renderSetup();
      if (id === 'other') { var ci = $('db-cname'); if (ci) ci.focus(); }
    } else if (b.hasAttribute('data-subadd')) {
      var x = (st.subres || [])[+b.getAttribute('data-subadd')]; if (x) st.subjects.push({ dept: x.dept }); st.subq = ''; st.subres = null; renderSetup();
      var sq = $('db-subq'); if (sq) sq.focus();
    } else if (b.hasAttribute('data-subrm')) { st.subjects.splice(+b.getAttribute('data-subrm'), 1); renderSetup(); }
    else if (b.hasAttribute('data-year')) { st.year = +b.getAttribute('data-year'); renderSetup(); }
    else if (b.hasAttribute('data-addpick')) {
      var c = b.getAttribute('data-addpick'), m = (st.results || []).filter(function (x2) { return x2.code === c; })[0];
      if (m && (!m.uni || m.uni === st.uni)) st.picks[c] = m; st.q = ''; st.results = []; renderSetup();
    } else {
      var a = b.getAttribute('data-setup');
      if (a === 'next1') { st.step = 3; suggest(); window.scrollTo(0, 0); }
      else if (a === 'back') { st.step = 1; renderSetup(); }
      else if (a === 'skip') skipSetup();
      else if (a === 'unpick') { st.course = null; renderSetup(); var cq = $('db-cq'); if (cq) cq.focus(); }
      else if (a === 'cancel') { S.setup = null; $('db').classList.remove('setup'); nav('/dashboard/account'); }
      else if (a === 'finish') finishSetup();
    }
  });
  document.addEventListener('change', function (e) {
    if (!S.setup) return;
    var t = e.target;
    if (t.hasAttribute && t.hasAttribute('data-pick')) {
      var c = t.getAttribute('data-pick'), st = S.setup;
      var m = (st.sugg || []).filter(function (x) { return x.code === c; })[0] || st.picks[c] || S.mods.filter(function (x) { return x.code === c; })[0];
      if (t.checked) st.picks[c] = m; else delete st.picks[c];
      renderSetup();
    }
  });
  document.addEventListener('input', function (e) {
    if (!S.setup) return;
    var id = e.target.id;
    if (id === 'db-sq') setupSearch(e.target.value);
    else if (id === 'db-cname') { S.setup.name = e.target.value; var nb = document.querySelector('[data-setup="next1"]'); if (nb) nb.disabled = !(S.setup.name.trim() && S.setup.subjects.length); }
    else if (id === 'db-cq') { S.setup.cq = e.target.value; renderSetup(); }
    else if (id === 'db-subq') subSearch(e.target.value);
  });

  // ---------- Home: Today ----------
  function stats(list) {
    var marks = list.map(function (a) { return mid(a.result); }).filter(function (x) { return x != null; });
    var avg = marks.length ? marks.reduce(function (s, x) { return s + x; }, 0) / marks.length : null;
    return { n: list.length, avg: avg, best: marks.length ? Math.max.apply(null, marks) : null };
  }
  // everything Today needs for the student's modules: topics, questions, recall results, ratings, due flashcards
  function loadToday() {
    var codes = S.mods.map(function (m) { return m.code; });
    var cards = rest('review_cards?due=lte.' + ST.today() + '&select=id,code,topic_pos,front,back,interval_days,ease,reps,due&order=due.asc,created_at.asc&limit=60').catch(function () { return []; });
    if (!codes.length) return Promise.all([cards]).then(function (r) { S.today = { topics: [], qs: [], recalls: [], ratings: [] }; S.cards = r[0] || []; });
    var inList = 'code=in.(' + codes.join(',') + ')';
    return Promise.all([
      rest('module_topics?' + inList + '&select=code,position,title&order=code.asc,position.asc'),
      rest('module_questions?' + inList + '&select=id,code,tier,topic_pos,question,kind&order=position.asc'),
      rest('recall_log?select=code,question_id,topic_pos,got,created_at&order=created_at.desc&limit=1000').catch(function () { return []; }),
      rest('topic_ratings?select=code,topic_pos,rating').catch(function () { return []; }),
      cards
    ]).then(function (r) { S.today = { topics: r[0] || [], qs: r[1] || [], recalls: r[2] || [], ratings: r[3] || [] }; S.cards = r[4] || []; });
  }
  function modData(code) {
    var t = S.today || { topics: [], qs: [], recalls: [], ratings: [] };
    var by = function (x) { return x.code === code; };
    return { topics: t.topics.filter(by), questions: t.qs.filter(by), recalls: t.recalls.filter(by), attempts: (S.attempts || []).filter(by), ratings: t.ratings.filter(by) };
  }
  function masteryOf(code) { var d = modData(code); return d.topics.length ? ST.moduleMastery(d.topics, d) : null; }
  // the one question to do next: the nearest exam (or weakest module), its weakest topic, and the right level for it
  function nextUp() {
    var mods = S.mods.filter(function (m) { return masteryOf(m.code); });
    if (!mods.length) return S.mods.length ? { none: true, mod: S.mods[0] } : null;
    mods.sort(function (a, b) {
      var da = ST.daysUntil(a.exam_date), db = ST.daysUntil(b.exam_date);
      da = da != null && da >= 0 ? da : 1e4; db = db != null && db >= 0 ? db : 1e4;
      return da - db || masteryOf(a.code).pct - masteryOf(b.code).pct;
    });
    var mod = mods[0], d = modData(mod.code); d.qById = ST.index(d.questions);
    var rg = {}; d.ratings.forEach(function (r) { rg[r.topic_pos] = r.rating; });
    var best = null;
    d.topics.forEach(function (t) {
      var ms = ST.topicMastery(t.position, d), score = ms.pct + (rg[t.position] === 'r' ? -15 : rg[t.position] === 'a' ? -5 : rg[t.position] === 'g' ? 10 : 0);
      if (!best || score < best.score) best = { t: t, ms: ms, score: score };
    });
    var t = best.t, tq = d.questions.filter(function (q) { return q.topic_pos === t.position; });
    var days = ST.daysUntil(mod.exam_date);
    var why = days != null && days >= 0 ? 'Nearest exam · ' + ST.countdown(mod.exam_date) : rg[t.position] === 'r' ? 'You rated this topic red' : best.ms.started ? 'Your weakest topic in ' + mod.code : 'Next topic to start in ' + mod.code;
    var done = {}; (S.attempts || []).forEach(function (a) { if (a.question_id) done[a.question_id] = true; });
    var latest = {}; d.recalls.forEach(function (r) { if (!(r.question_id in latest)) latest[r.question_id] = r.got; });
    var rec = tq.filter(function (q) { return q.tier === 'foundation' && latest[q.id] !== true; });
    if (best.ms.pct < 25 && rec.length) return { mod: mod, topic: t, why: why, recall: rec.length, href: '/dashboard/practice/' + mod.code + '?t=' + t.position };
    var pick = tq.filter(function (q) { return q.tier === 'exam' && !done[q.id]; })[0] || tq.filter(function (q) { return q.tier === 'first' && !done[q.id]; })[0] || tq.filter(function (q) { return q.tier === 'first'; })[0] || tq.filter(function (q) { return q.tier === 'exam'; })[0];
    if (!pick) return { mod: mod, topic: t, why: why, href: '/dashboard/practice/' + mod.code + '?t=' + t.position };
    return { mod: mod, topic: t, why: why, q: pick, href: '/dashboard/practice/' + mod.code + '?q=' + pick.id + '&v=answer' };
  }
  var IC = {
    book: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19V5M8 7h7',
    pen: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
    cards: 'M4 7h12v12H4zM8 3h12v12',
    clock: 'M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9v4l3 2M9 2h6',
    chat: 'M4 5h16v11H8l-4 4z'
  };
  // ---------- Home (Nov 2026 redesign): one "next up", flashcards due, then each module with its resources ----------
  function lab(t) { return '<p class="hm-lab">' + t + '</p>'; }
  function nextHtml(n) {
    if (!n) return '<section class="hm-card hm-next">' + lab('Start here') + '<h2>Add your modules</h2><p class="hm-q">Pick the modules you’re taking and this page will tell you what to practise next.</p><a class="btn primary" href="/dashboard/practice">Find a module</a></section>';
    if (n.none) return '<section class="hm-card hm-next">' + lab('Start here') + '<h2>Open ' + esc(n.mod.code) + '</h2><p class="hm-meta">' + esc([n.mod.title, levelName(n.mod.level)].filter(Boolean).join(' · ')) + '</p><p class="hm-q">Opening it sets up its topics, each with quick-recall, exam-style and First-class questions. It takes about a minute, once.</p><a class="btn primary" href="/dashboard/practice/' + n.mod.code + '">Open ' + esc(n.mod.code) + '</a></section>';
    var tps = topicsOf(n.mod.code) || [];
    var level = n.q ? (n.q.tier === 'first' ? 'First-class question' : 'Exam-style question') : n.recall ? 'Quick recall' : '';
    var html = '<section class="hm-card hm-next">' + lab('Next up <span>· ' + esc(n.why) + '</span>') + '<h2>' + esc(n.topic.title) + '</h2>' +
      '<p class="hm-meta">' + esc([n.mod.code + ' ' + n.mod.title, 'Topic ' + (n.topic.position + 1) + ' of ' + tps.length, level].filter(Boolean).join(' · ')) + '</p>';
    if (n.recall) html += '<p class="hm-q">Warm up with ' + n.recall + ' quick-recall question' + (n.recall === 1 ? '' : 's') + ', then try the exam-style question.</p><a class="btn primary" href="' + n.href + '">Start quick recall</a>';
    else if (n.q) { var qt = String(n.q.question); html += '<p class="hm-q">' + esc(qt.slice(0, 220)) + (qt.length > 220 ? '…' : '') + '</p><a class="btn primary" href="' + n.href + '">' + (n.q.tier === 'first' ? 'Try this question' : 'Answer this question') + '</a>'; }
    else html += '<a class="btn primary" href="' + n.href + '">Open the topic</a>';
    return html + '</section>';
  }
  function cardsBox() {
    var n = S.cards ? S.cards.length : null;
    var html = '<section class="hm-card hm-fc" id="td-cards"><i class="hm-fcic" aria-hidden="true">' + icon(IC.cards) + '</i>' + lab('Flashcards');
    if (n == null) return html + '<p class="hm-big">…</p></section>';
    loadFcCounts();
    var tot = 0; if (S.fcn) Object.keys(S.fcn).forEach(function (k) { tot += S.fcn[k]; });
    var first = S.mods.filter(function (m) { return S.fcn && S.fcn[m.code]; })[0] || S.mods[0];
    var learn = first ? '/dashboard/practice/' + encodeURIComponent(first.code) + '?learn=all' : '/dashboard/cards';
    if (!n) return html + '<p class="hm-big">' + (tot ? '<b>' + tot + '</b> cards to learn' : 'Nothing due today') + '</p><p class="hm-sub">' + (tot ? 'Ready-made flashcards for your modules, topic by topic. Nothing is due for review today.' : 'Marks you lose and recall questions you miss turn into cards, and come back just before you’d forget them.') + '</p><span class="hm-fca"><a class="btn line" href="' + learn + '">Learn flashcards</a><a class="hm-link" href="/dashboard/cards">All decks</a></span></section>';
    return html + '<p class="hm-big"><b>' + (n >= 60 ? '60+' : n) + '</b> due today</p><p class="hm-sub">A few minutes now keeps them fresh for the exam.' + (tot ? ' Plus ' + tot + ' ready-made cards to learn.' : '') + '</p><span class="hm-fca"><a class="btn line" href="/dashboard/cards">Review cards</a>' + (tot ? '<a class="hm-link" href="' + learn + '">Learn new ones</a>' : '') + '</span></section>';
  }
  function examLine(m) {
    var d = ST.daysUntil(m.exam_date);
    if (d == null || d < 0) return '<a class="hm-exam add" href="/dashboard/practice/' + m.code + '">Add exam date</a>';
    return '<span class="hm-exam' + (d <= 14 ? ' soon' : '') + '">' + esc(d === 0 ? 'Exam today' : 'Exam in ' + d + ' day' + (d === 1 ? '' : 's')) + '</span>';
  }
  // the last 7 days on one module, a small bar per day (UnizyStudy.daily; the module page has the full 14 days)
  function weekStrip(code) {
    var d = modData(code), D = ST.daily(d.recalls, d.attempts, 7), on = D.filter(function (x) { return x.pct != null; });
    if (!on.length) return '';
    var fmt = { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' };
    return '<span class="hm-days"><span class="hm-dlab">Last 7 days</span><span class="hm-dbars">' + D.map(function (x) {
      var say = x.date.toLocaleDateString('en-GB', fmt) + ': ' + (x.pct == null ? 'no practice' : x.pct + '%');
      return '<span class="hm-dd' + (x.pct == null ? ' off' : x.pct >= 70 ? ' hi' : x.pct >= 40 ? ' mid' : ' lo') + '" title="' + esc(say) + '" aria-label="' + esc(say) + '" role="img"><span class="t"><i style="height:' + (x.pct == null ? 0 : Math.max(8, x.pct)) + '%"></i></span><b>' + x.dow + '</b></span>';
    }).join('') + '</span></span>';
  }
  function modulesHtml() {
    if (!S.mods.length) return '';
    var res = function (cls, href, ic, t) { return '<a class="rs ' + cls + '" href="' + href + '"><i>' + icon(IC[ic]) + '</i><span>' + t + '</span></a>'; };
    return '<section class="hm-sec"><div class="hm-sechead"><h2>My modules</h2><span class="hm-acts"><a href="/dashboard/practice">+ Add a module</a><a href="/dashboard/account#course">Change course</a></span></div><ul class="hm-mods">' + S.mods.map(function (m) {
      var tps = topicsOf(m.code) || [], ms = tps.length ? masteryOf(m.code) : null;
      var prog = !S.today ? '<span class="hm-pt">…</span>'
        : ms ? '<span class="hm-bar"><i style="width:' + Math.max(ms.started ? 2 : 0, ms.pct) + '%"></i></span><span class="hm-pt"><b>' + ms.pct + '%</b> mastered · ' + ms.started + ' of ' + ms.total + ' topics started</span>' + weekStrip(m.code)
        : '<span class="hm-pt">Not opened yet</span>';
      return '<li class="hm-mod" style="' + modVars(m.code) + '"><div class="hm-mtop"><span class="hm-av" aria-hidden="true">' + esc(modInit(m.code)) + '</span><span class="hm-mtx"><span class="hm-code">' + esc(m.code) + '</span><a class="hm-title" href="/dashboard/practice/' + m.code + '">' + esc(m.title) + '</a></span>' + examLine(m) + '</div>' +
        '<div class="hm-mbody"><div class="hm-prog">' + prog + '</div><nav class="hm-res" aria-label="' + esc(m.code) + ' resources">' + res('rs-q', '/dashboard/practice/' + m.code, 'pen', 'Questions') + res('rs-f', '/dashboard/cards?m=' + m.code, 'cards', 'Flashcards') + res('rs-e', '/dashboard/exam?m=' + m.code, 'clock', 'Exam practice') + res('rs-t', '/dashboard/tutor?m=' + m.code, 'chat', 'Ask tutor') + '</nav></div></li>';
    }).join('') + '</ul></section>';
  }
  // Focus this week: the weekly plan (same as the Monday email) or, until it loads, the red and amber topics
  function focusHtml() {
    loadWeekPlan();
    var rows = [], w = S.wplan;
    var stOf = function (c, pos) { return S.today && hasMod(c) ? topicStatus(c, pos) : ''; };
    if (w && w.length) w.forEach(function (m) { (m.topics || []).forEach(function (t) { rows.push({ code: m.code, pos: t.pos, title: t.title, rs: stOf(m.code, t.pos), sub: t.tried ? 'Your mark so far about ' + t.score + '%' : 'Not practised yet', days: m.days }); }); });
    else if (S.today) S.mods.forEach(function (m) { var d = modData(m.code); (topicsOf(m.code) || []).forEach(function (t) { var rs = topicStatus(m.code, t.position, d); if (rs === 'r' || rs === 'a') rows.push({ code: m.code, pos: t.position, title: t.title, rs: rs, sub: ST.RAGF[rs] }); }); });
    if (!rows.length) return '';
    if (!(w && w.length)) rows.sort(function (x, y) { return (x.rs === 'r' ? 0 : 1) - (y.rs === 'r' ? 0 : 1); });
    return '<section class="hm-sec"><div class="hm-sechead"><h2>Focus this week</h2><span class="hm-note">Your weakest topics, nearest exam first' + (w && w.length ? '. Also emailed to you on Mondays.' : '') + '</span></div><ul class="hm-list">' + rows.slice(0, 6).map(function (r) {
      var stl = r.rs === 'r' ? 'Weak' : r.rs === 'a' ? 'Medium' : r.rs === 'g' ? 'Mastered' : 'Not started';
      return '<li><a href="/dashboard/practice/' + encodeURIComponent(r.code) + '?t=' + r.pos + '" data-plan="topic"><span class="hm-lt"><b>' + esc(r.title) + '</b><small><span class="hm-mchip" style="' + modVars(r.code) + '">' + esc(r.code) + '</span>' + (r.sub && !/^Not practised/.test(r.sub) && r.sub !== stl ? esc(r.sub) : '') + '</small></span><span class="hm-st st-' + (r.rs || 'n') + '">' + stl + '</span><span class="hm-go">Practise</span></a></li>';
    }).join('') + '</ul></section>';
  }
  function recentHtml(a, st) {
    var head = '<section class="hm-sec"><div class="hm-sechead"><h2>Marked answers</h2>' + (a.length ? '<a class="hm-all" href="/dashboard/history">See all</a>' : '') + '</div>';
    if (!a.length) return head + '<p class="hm-empty">Nothing marked yet. Answer an exam-style question and it’s marked against ' + esc(UN().short) + '’s grade bands, with feedback on where you lost marks.</p></section>';
    var cls = function (v) { return v == null ? '' : ' (' + clsOf(v) + ')'; };
    return head + '<p class="hm-stats"><span class="sc sc-n"><b>' + st.n + '</b> marked</span>' + (st.avg != null ? '<span class="sc sc-a">Average <b>' + Math.round(st.avg) + '%</b>' + cls(st.avg) + '</span>' : '') + (st.best != null ? '<span class="sc sc-b">Best <b>' + Math.round(st.best) + '%</b>' + cls(st.best) + '</span>' : '') + '</p><ul class="mk-hist hm-hist">' + a.slice(0, 3).map(histRow).join('') + '</ul></section>';
  }
  function renderHome() {
    var el = $('db-home');
    var draw = homeDraw = function () {
      if (tabOf(location.pathname) !== 'home') return;
      var a = S.attempts || [], st = stats(a), p = S.profile || {};
      var today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
      var html = '<header class="hm-head"><p class="hm-date">' + esc(today) + '</p><h1>' + (firstName() ? 'Hi ' + esc(firstName()) : 'Welcome back') + '</h1><p>' + esc([p.course, p.year ? 'Year ' + p.year : '', UN(p.uni).long].filter(Boolean).join(' · ') || UN().long) + (p.course ? '<button type="button" class="db-chg" id="db-chgcourse">Change</button>' : '') + '</p>' + (S.plan ? '<p class="hm-plan">' + planChip() + '</p>' : '') + '</header>';
      if (!p.course && !S.mods.length) html += '<div class="hm-card hm-addcourse"><div><b>Add your course</b><p>Pick your course and year and we’ll add your modules, so practice questions and your tutor match what you study.</p></div><button type="button" class="btn primary" id="db-addcourse">Add my course</button></div>';
      html += '<div class="hm-top">' + (S.today ? nextHtml(nextUp()) : '<section class="hm-card hm-next">' + lab('Next up') + '<h2>Finding your next question…</h2></section>') + cardsBox() + '</div>';
      html += installHtml();
      html += anatHomeCard() + quizHomeCard();
      html += modulesHtml();
      html += focusHtml();
      html += recentHtml(a, st);
      html += '<a class="hm-play" href="/dashboard/play"><i aria-hidden="true">' + icon('M17 8h1a4 4 0 0 1 0 8h-1M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4zM6 2v3M10 2v3M14 2v3') + '</i><span class="hm-ptx"><b>Done for today?</b><span>Play Unwind or Thin Air, two short daily games.</span></span><span class="hm-pgo">Play</span></a>';
      el.innerHTML = html;
    };
    draw();
    el.onclick = function (e) {
      var pl = e.target.closest('[data-plan]'); if (pl) track('plan_open');
      var b = e.target.closest('button'); if (!b) return;
      if (b.id === 'db-a2hs-x') { try { localStorage.setItem('unizy:a2hs', '1'); } catch (x) {} track('a2hs_dismiss'); if (homeDraw) homeDraw(); return; }
      if (b.id === 'db-a2hs-go' && installEvt) { installEvt.prompt(); installEvt.userChoice.then(function (c) { if (c && c.outcome === 'accepted') { track('a2hs_install'); try { localStorage.setItem('unizy:a2hs', '1'); } catch (x) {} } installEvt = null; if (homeDraw) homeDraw(); }); return; }
      if (b.id === 'db-addcourse' || b.id === 'db-chgcourse') { track('dash_change_course'); startSetup(true); window.scrollTo(0, 0); }
    };
    refreshStudy();
  }
  var homeDraw = null;
  // This week's plan (rpc/my_weekly_plan): the 2 weakest topics in up to 3 modules, nearest exam first. The same
  // plan goes out in the Monday email. Loaded once per visit; no marking credit used.
  function loadWeekPlan() {
    if (S.wplan !== undefined) return;
    S.wplan = null;
    rest('rpc/my_weekly_plan', { method: 'POST', body: '{}' }).then(function (d) { S.wplan = Array.isArray(d) ? d : []; if (homeDraw) homeDraw(); }).catch(function () { S.wplan = []; });
  }
  // "Add Unizy to your home screen" on phones (once per device, until dismissed or installed). Android/Chrome gets a
  // real Install button via beforeinstallprompt; iPhone gets the Share > Add to Home Screen steps.
  var installEvt = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEvt = e; if (homeDraw) homeDraw(); });
  function installHtml() {
    var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone;
    var off; try { off = localStorage.getItem('unizy:a2hs'); } catch (e) { off = '1'; }
    if (standalone || off || window.innerWidth > 760) return '';
    var ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    if (!ios && !installEvt) return '';
    return '<div class="db-a2hs"><span class="ic" aria-hidden="true"><img src="/assets/icons/icon-192.png" alt="" width="40" height="40"></span><div><b>Add Unizy to your home screen</b><p>' +
      (ios ? 'Tap <b>Share</b> <span aria-hidden="true">⎙</span> in Safari, then <b>Add to Home Screen</b>. It opens like an app.' : 'Open it like an app, straight to your plan and questions.') +
      '</p></div>' + (!ios ? '<button type="button" class="btn primary small" id="db-a2hs-go">Install</button>' : '') + '<button type="button" class="db-a2hs-x" id="db-a2hs-x" aria-label="Dismiss">×</button></div>';
  }
  function planChip() {
    var p = S.plan; if (!p) return '';
    if (p.tier === 'pro') return '<span class="db-chip pro">Pro</span>';
    if (p.tier === 'trial') return '<a class="db-chip trial" href="/pricing" title="3 markings and 3 tutor questions a day during your trial">Free trial until ' + esc(day(p.until)) + '<span> · Upgrade</span></a>';
    return '<a class="db-chip ended" href="/pricing" title="1 answer marked free every week">Free plan<span> · Upgrade</span></a>';
  }
  function histRow(x) {
    var r = x.result || {};
    return '<li><span class="mk-cls ' + clsSlug(r.class) + '">' + esc(r.class || '?') + '</span><a class="mk-hq" href="/dashboard/history?a=' + x.id + '"><b>' + esc(x.code) + '</b> ' + esc(String(x.question).slice(0, 120)) + (String(x.question).length > 120 ? '…' : '') + '</a><span class="mk-hm">' + (r.mark_low != null ? r.mark_low + '–' + r.mark_high : '') + ' · ' + day(x.created_at) + '</span></li>';
  }

  // ---------- Flashcards (revision mode): a deck per module, review what's due, browse and delete ----------
  function loadAllCards() {
    return rest('review_cards?select=id,code,topic_pos,front,back,interval_days,ease,reps,due,created_at&order=due.asc,created_at.asc&limit=2000').then(function (r) { S.all = r || []; });
  }
  function deckStats(code) {
    var list = (S.all || []).filter(function (c) { return !code || c.code === code; }), t = ST.today();
    return { n: list.length, due: list.filter(function (c) { return !c.due || c.due <= t; }).length, solid: list.filter(function (c) { return (c.interval_days || 0) >= 21; }).length };
  }
  // ready-made flashcards per module (written with each pack): counts for the decks page and Home
  function loadFcCounts() {
    if (S.fcnLoading || S.fcn) return;
    var codes = S.mods.map(function (m) { return m.code; }); if (!codes.length) return;
    S.fcnLoading = true;
    rest('module_flashcard_counts?select=code,n&code=in.(' + codes.map(encodeURIComponent).join(',') + ')').then(function (rows) {
      S.fcn = {}; (rows || []).forEach(function (r) { S.fcn[r.code] = r.n; }); S.fcnLoading = false;
      if (tabOf(location.pathname) === 'cards' && cardsDraw) cardsDraw(); else if (homeDraw) homeDraw();
    }).catch(function () { S.fcnLoading = false; });
  }
  function learnRow(code) {
    var n = S.fcn ? S.fcn[code] || 0 : null;
    return '<div class="cd-learn"><span><b>' + (n == null ? '…' : n || 'Quick-recall') + '</b> ' + (n ? 'ready-made cards to learn' : n === 0 ? 'cards to learn while this module’s own cards are written' : 'ready-made cards') + '</span><a class="btn small cd-lgo" href="/dashboard/practice/' + encodeURIComponent(code) + '?learn=all">Learn</a></div>';
  }
  // ---------- your own cards: add, edit, and share with everyone on the module (Dec 2026, from student feedback) ----------
  // Shared cards go to rpc/suggest_card and wait to be checked (supabase/sql/crowd_cards.sql); approved ones join the
  // module's ready-made cards for everyone. Which of your cards you've shared is remembered on this device.
  var SHARED_KEY = 'unizy:shared-cards';
  function sharedList() { try { return JSON.parse(localStorage.getItem(SHARED_KEY) || '[]'); } catch (e) { return []; } }
  function sharedHas(id) { return sharedList().indexOf(id) >= 0; }
  function sharedAdd(id) { try { var l = sharedList(); if (l.indexOf(id) < 0) l.push(id); localStorage.setItem(SHARED_KEY, JSON.stringify(l.slice(-500))); } catch (e) {} }
  function cardForm(code, c) {
    var id = c ? 'e' + c.id : 'n' + code;
    return '<form class="cd-add" data-cform="' + (c ? c.id : '') + '" data-code="' + esc(code) + '">' +
      '<label class="mk-lab" for="cf-f-' + id + '">Front</label><textarea id="cf-f-' + id + '" name="front" rows="2" maxlength="600" required placeholder="A question, term or prompt">' + esc(c ? c.front : '') + '</textarea>' +
      '<label class="mk-lab" for="cf-b-' + id + '">Back</label><textarea id="cf-b-' + id + '" name="back" rows="3" maxlength="1200" required placeholder="The answer">' + esc(c ? c.back : '') + '</textarea>' +
      (c ? '' : '<label class="mk-check"><input type="checkbox" name="share" checked> Share it with everyone studying ' + esc(code) + ' (we check it first)</label>') +
      '<div class="mk-row start"><button type="submit" class="btn primary small">' + (c ? 'Save changes' : 'Save card') + '</button><button type="button" class="btn line small" data-cformx="1">Cancel</button></div><p class="mk-fine cd-fmsg" role="status"></p></form>';
  }
  function shareCard(c) {
    return rest('rpc/suggest_card', { method: 'POST', body: { p_code: c.code, p_front: c.front, p_back: c.back, p_topic_pos: c.topic_pos == null ? null : c.topic_pos } })
      .then(function (d) { if (d && d.ok) { sharedAdd(c.id); track('card_shared'); } return d || { ok: false }; })
      .catch(function () { return { ok: false, message: 'Sharing isn’t available just yet. Your card is saved in your deck.' }; });
  }
  var cardsDraw = null;
  function renderCards() {
    var el = $('db-cards'), pm = new URLSearchParams(location.search).get('m');
    var draw = cardsDraw = function () {
      if (tabOf(location.pathname) !== 'cards') return;
      var html = '<header class="db-hello"><h1>Flashcards</h1><p>Learn the ready-made cards for each of your modules, topic by topic. Cards you’re still learning, marks you lose and quick-recall misses go into your deck and come back just before you’d forget them.</p></header>';
      loadFcCounts();
      if (S.all === null) { el.innerHTML = html + '<p class="mk-hint">Loading your decks…</p>'; return; }
      if (S.rev) { el.innerHTML = html + reviewHtml(); return; }
      var all = deckStats('');
      html += '<div class="cd-sum"><div><b>' + all.n + '</b><span>cards</span></div><div><b>' + all.due + '</b><span>due today</span></div><div><b>' + all.solid + '</b><span>well learned (3+ weeks)</span></div>' + (all.due ? '<button type="button" class="btn primary td-go" data-rev="">Review all ' + all.due + ' due<span class="arr" aria-hidden="true">→</span></button>' : '') + '</div>';
      var codes = S.mods.map(function (m) { return m.code; });
      (S.all || []).forEach(function (c) { if (codes.indexOf(c.code) < 0) codes.push(c.code); });
      html += '<ul class="cd-decks">' + codes.map(function (code) {
        var m = S.mods.filter(function (x) { return x.code === code; })[0] || { code: code, title: '' }, d = deckStats(code), pct = d.n ? Math.round(d.solid / d.n * 100) : 0;
        return '<li class="cd-deck' + (pm === code ? ' on' : '') + '" id="cd-' + code + '" style="' + modVars(code) + '"><div class="cd-dh"><span class="db-mcode">' + esc(code) + '</span><b>' + esc(m.title) + '</b></div><p class="cd-dm"><span><b>' + d.n + '</b> cards</span><span' + (d.due ? ' class="due"' : '') + '><b>' + d.due + '</b> due</span></p><span class="mk-bar"><i style="width:' + pct + '%"></i></span>' +
          learnRow(code) + '<div class="cd-da">' + (d.due ? '<button type="button" class="btn dark small" data-rev="' + code + '">Review ' + d.due + '</button>' : '') + (d.n ? '<button type="button" class="btn line small" data-browse="' + code + '">' + (S.browse === code ? 'Hide cards' : 'Browse') + '</button>' : '') + '<button type="button" class="btn line small" data-cadd="' + code + '"' + (S.cardAdd === code ? ' aria-expanded="true"' : '') + '>+ Add a card</button><a class="btn line small" href="/dashboard/practice/' + code + '?w=parse">+ From my notes</a></div>' +
          (S.cardAdd === code ? cardForm(code, null) : '') +
          (S.browse === code ? '<ul class="cd-list">' + (S.all || []).filter(function (c) { return c.code === code; }).map(function (c) {
            if (S.cardEdit === c.id) return '<li class="cd-editing">' + cardForm(code, c) + '</li>';
            return '<li><div><b>' + esc(c.front) + '</b><p>' + esc(c.back) + '</p></div><span class="cd-due">' + (c.due && c.due > ST.today() ? 'Next: ' + esc(day(c.due)) : 'Due') + '</span><span class="cd-ca"><button type="button" class="cd-lk" data-cedit="' + c.id + '">Edit</button>' + (sharedHas(c.id) ? '<span class="cd-sh">Shared</span>' : '<button type="button" class="cd-lk" data-cshare="' + c.id + '" title="Send it to be checked and added to ' + esc(code) + ' for everyone">Share</button>') + '<button type="button" class="mk-x" data-cdel="' + c.id + '" aria-label="Delete this card">×</button></span></li>';
          }).join('') + '</ul>' : '') + '</li>';
      }).join('') + '</ul>';
      if (!codes.length) html += '<section class="mk-card"><p>No cards yet. Answer a quick-recall question or get an answer marked and your first cards appear here.</p></section>';
      el.innerHTML = html;
      if (pm && !S.rev) { var dk = $('cd-' + pm); if (dk) dk.scrollIntoView({ block: 'center' }); }
    };
    function reviewHtml() {
      var r = S.rev, c = r.list[r.i];
      if (!c) return '<section class="mk-card cd-done"><h2>Deck done</h2><p>' + r.done + ' card' + (r.done === 1 ? '' : 's') + ' reviewed. They’ll come back when they’re due.</p><button type="button" class="btn primary" data-revend="1">Back to decks</button></section>';
      var m = S.mods.filter(function (x) { return x.code === c.code; })[0];
      return '<section class="cd-rev"><div class="mk-row"><span class="db-kick">' + esc(r.code || 'All decks') + ' · ' + (r.list.length - r.i) + ' left</span><button type="button" class="mk-clear" data-revend="1">× End review</button></div><span class="mk-bar"><i style="width:' + Math.round(r.done / (r.done + r.list.length - r.i) * 100) + '%"></i></span>' +
        '<div class="td-fc cd-fc"><span class="meta">' + esc(c.code) + (m ? ' · ' + esc(m.title) : '') + '</span><div class="front">' + esc(c.front) + '</div>' +
        (r.show ? '<div class="back">' + esc(c.back) + '</div><div class="td-grades"><button type="button" class="btn line small" data-cgrade="again">Again <kbd>1</kbd></button><button type="button" class="btn dark small" data-cgrade="good">Good <kbd>2</kbd></button><button type="button" class="btn line small" data-cgrade="easy">Easy <kbd>3</kbd></button></div>'
          : '<div><button type="button" class="btn dark small" data-cflip="1">Show answer <kbd>Space</kbd></button></div>') + '</div></section>';
    }
    function grade(g) {
      var r = S.rev, c = r.list[r.i]; if (!c) return;
      var n = ST.schedule(c, g); Object.assign(c, n);
      if (g === 'again') r.list.push(c); else r.done++;
      r.i++; r.show = false; track('card_' + g);
      rest('review_cards?id=eq.' + c.id, { method: 'PATCH', prefer: 'return=minimal', body: n }).catch(function () {});
      if (S.cards && g !== 'again') S.cards = S.cards.filter(function (x) { return x.id !== c.id; });
      renderTop(); draw();
    }
    el.onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-rev')) { var code = b.getAttribute('data-rev'), t = ST.today(); S.rev = { code: code, i: 0, done: 0, show: false, list: (S.all || []).filter(function (c) { return (!code || c.code === code) && (!c.due || c.due <= t); }) }; track('deck_review'); draw(); window.scrollTo(0, 0); }
      else if (b.hasAttribute('data-revend')) { S.rev = null; draw(); }
      else if (b.hasAttribute('data-cflip')) { S.rev.show = true; draw(); }
      else if (b.hasAttribute('data-cgrade')) grade(b.getAttribute('data-cgrade'));
      else if (b.hasAttribute('data-browse')) { var bc = b.getAttribute('data-browse'); S.browse = S.browse === bc ? null : bc; S.cardEdit = null; draw(); }
      else if (b.hasAttribute('data-cadd')) { var ac = b.getAttribute('data-cadd'); S.cardAdd = S.cardAdd === ac ? null : ac; draw(); if (S.cardAdd) { var ta = el.querySelector('form[data-code="' + ac + '"] textarea'); if (ta) ta.focus(); } }
      else if (b.hasAttribute('data-cformx')) { S.cardAdd = null; S.cardEdit = null; draw(); }
      else if (b.hasAttribute('data-cedit')) { S.cardEdit = b.getAttribute('data-cedit'); draw(); var et = el.querySelector('.cd-editing textarea'); if (et) et.focus(); }
      else if (b.hasAttribute('data-cshare')) {
        var sc = (S.all || []).filter(function (c) { return c.id === b.getAttribute('data-cshare'); })[0]; if (!sc) return;
        b.disabled = true; b.textContent = 'Sharing…';
        shareCard(sc).then(function (d) { draw(); toastPromo(d.message || (d.ok ? 'Shared.' : 'Couldn’t share that card. Try again.')); });
      }
      else if (b.hasAttribute('data-cdel') && confirm('Delete this card?')) { var id = b.getAttribute('data-cdel'); S.all = S.all.filter(function (c) { return c.id !== id; }); if (S.cards) S.cards = S.cards.filter(function (c) { return c.id !== id; }); rest('review_cards?id=eq.' + id, { method: 'DELETE', prefer: 'return=minimal' }).catch(function () {}); renderTop(); draw(); }
    };
    el.onsubmit = function (e) {
      var f = e.target.closest('form[data-cform]'); if (!f) return;
      e.preventDefault();
      var code = f.getAttribute('data-code'), id = f.getAttribute('data-cform'), msg = f.querySelector('.cd-fmsg'), btn = f.querySelector('button[type=submit]');
      var front = f.front.value.trim(), back = f.back.value.trim();
      if (front.length < 2 || !back) { msg.textContent = 'Write both sides of the card.'; return; }
      btn.disabled = true; msg.textContent = 'Saving…';
      var fail = function (t) { btn.disabled = false; msg.textContent = t; };
      if (id) {
        rest('review_cards?id=eq.' + id, { method: 'PATCH', prefer: 'return=minimal', body: { front: front, back: back } }).then(function () {
          (S.all || []).forEach(function (c) { if (c.id === id) { c.front = front; c.back = back; } });
          S.cardEdit = null; track('card_edited'); draw();
        }).catch(function () { fail('Couldn’t save. You may already have a card with that front.'); });
        return;
      }
      var share = f.share && f.share.checked;
      rest('review_cards', { method: 'POST', prefer: 'return=representation', body: { code: code, front: front, back: back } }).then(function (rows) {
        var c = rows && rows[0]; if (!c) throw new Error('none');
        (S.all = S.all || []).push(c); S.cardAdd = null; S.browse = code; track('card_added');
        if (!share) { draw(); toastPromo('Card added to your ' + code + ' deck.'); return; }
        return shareCard(c).then(function (d) { draw(); toastPromo('Card added to your deck. ' + (d.message || '')); });
      }).catch(function () { fail('Couldn’t save. You may already have a card with that front.'); });
    };
    cardKeys = function (e) {
      if (tabOf(location.pathname) !== 'cards' || !S.rev || PAL.open || /INPUT|TEXTAREA/.test((document.activeElement || {}).tagName || '')) return;
      if (e.key === ' ' && !S.rev.show) { e.preventDefault(); S.rev.show = true; draw(); }
      else if (S.rev.show && /^[123]$/.test(e.key)) grade(['again', 'good', 'easy'][+e.key - 1]);
    };
    draw();
    loadAllCards().then(draw).catch(function () { S.all = []; draw(); });
  }
  var cardKeys = null;
  document.addEventListener('keydown', function (e) { if (cardKeys) cardKeys(e); });

  // ---------- Exam simulator (revision mode): one unseen question, a strict clock, no hints ----------
  function renderExam() {
    var el = $('db-exam'), x = S.exam, pm = new URLSearchParams(location.search).get('m');
    if (pm && hasMod(pm)) x.code = pm;
    if (!x.code || !hasMod(x.code)) x.code = S.mods[0] && S.mods[0].code;
    var html = '<header class="db-hello"><h1>Exam simulator</h1><p>One question you haven’t seen, a clock that counts down, and no hints or mark scheme until it’s marked. The closest thing to the exam hall.</p></header>';
    if (!S.mods.length) { el.innerHTML = html + '<a class="btn primary" href="/dashboard/practice">Add a module first</a>'; return; }
    var qs = S.today ? S.today.qs.filter(function (q) { return q.code === x.code && q.tier !== 'foundation'; }) : null;
    var done = {}; (S.attempts || []).forEach(function (a) { if (a.question_id) done[a.question_id] = true; });
    var pool = qs ? qs.filter(function (q) { return (x.tier === 'any' || q.tier === x.tier) && (!x.fresh || !done[q.id]); }) : [];
    var seg = function (name, val, opts) { return '<div class="ex-seg" role="radiogroup" aria-label="' + name + '">' + opts.map(function (o) { return '<button type="button" role="radio" aria-checked="' + (String(val) === String(o[0])) + '" data-ex="' + name + '" data-v="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</div>'; };
    html += '<section class="mk-card ex-set"><label class="mk-lab" for="ex-mod">Module</label><select id="ex-mod">' + S.mods.map(function (m) { return '<option value="' + m.code + '"' + (m.code === x.code ? ' selected' : '') + '>' + esc(m.code + ' ' + m.title) + '</option>'; }).join('') + '</select>' +
      '<div class="ex-row"><div><span class="mk-lab">Paper</span>' + seg('tier', x.tier, [['exam', 'Exam-style'], ['first', 'First-class stretch'], ['any', 'Either']]) + '</div><div><span class="mk-lab">Time allowed</span>' + seg('min', x.min, [[30, '30 min'], [45, '45 min'], [60, '1 hour'], [90, '90 min']]) + '</div></div>' +
      '<label class="mk-check"><input type="checkbox" id="ex-fresh"' + (x.fresh ? ' checked' : '') + '> Only questions I haven’t answered yet</label>';
    if (qs === null) html += '<p class="mk-hint">Loading questions…</p>';
    else if (!qs.length) html += '<div class="mk-warn">' + esc(x.code) + ' doesn’t have practice questions yet. <a href="/dashboard/practice/' + x.code + '">Open it once</a> to write its Module Map (about a minute), then come back.</div>';
    else if (!pool.length) html += '<div class="mk-warn">You’ve answered every ' + (x.tier === 'first' ? 'First-class' : x.tier === 'exam' ? 'exam-style' : '') + ' question in ' + esc(x.code) + '. Untick “only questions I haven’t answered” to sit one again.</div>';
    html += '<div class="ex-go"><p><b>' + (pool.length || 0) + '</b> question' + (pool.length === 1 ? '' : 's') + ' in the pool · picked at random · timer starts as soon as you open it</p><button type="button" class="btn primary big td-go" id="ex-start"' + (pool.length ? '' : ' disabled') + '>Start the exam<span class="arr" aria-hidden="true">→</span></button></div></section>' +
      '<ul class="ex-rules"><li><b>No hints.</b> Worked steps, the mark scheme and examiner warnings stay hidden until it’s marked.</li><li><b>The clock is real.</b> It turns red when you go over, and the time you took is sent with your answer.</li><li><b>Same marking.</b> Your answer is marked against your department’s criteria, with a full mark allocation afterwards.</li></ul>';
    el.innerHTML = html;
    el.onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-ex')) { var k = b.getAttribute('data-ex'), v = b.getAttribute('data-v'); x[k] = k === 'min' ? +v : v; renderExam(); }
      if (b.id === 'ex-start' && pool.length) { var q = pool[Math.floor(Math.random() * pool.length)]; track('exam_start'); nav('/dashboard/practice/' + x.code + '?q=' + q.id + '&v=answer&exam=' + x.min); }
    };
    el.onchange = function (e) { if (e.target.id === 'ex-mod') { x.code = e.target.value; history.replaceState(null, '', '/dashboard/exam?m=' + x.code); renderSide(); renderExam(); } if (e.target.id === 'ex-fresh') { x.fresh = e.target.checked; renderExam(); } };
    if (!S.today) refreshStudy();
  }

  // ---------- Play (Unwind, the daily word game in play.js) ----------
  // ---------- Anatomy (3D recall games) for medicine and dentistry; Quiz (games from your modules) for every other course ----------
  // A medic is anyone whose course is Medicine (MBBS, MBChB, BMBS…) or Dentistry (BDS), or who has a module from a medical
  // or dental school. They get Anatomy in the menu; everyone else gets Quiz instead. Owner/admin accounts see both.
  var anatMod = null, anatLoading = null, quizMod = null, quizLoading = null;
  function isMedic() {
    var p = S.profile || {}, c = p.course || '';
    if (/\b(medicine|mbbs|mbchb|bmbs|mb ?bs|mb ?chb|dentistry|dental surgery|bds)\b/i.test(c) && !/veterinary|dental (therapy|hygiene|technology|nursing)/i.test(c)) return true;
    return S.mods.some(function (m) { return /^(MBBS|MDSC|MEDI4|PCSM|MED\d|MEM\d|BDS\d)/.test(m.code || '') || /^(UCL Medical School|School of Medicine|School of Medicine and Dentistry|Institute of Dentistry|UCL Eastman Dental Institute)$/i.test(m.department || ''); });
  }
  function anatomyOn() { return isMedic() || !!S.anatAdmin; }
  function quizOn() { return !isMedic() || !!S.anatAdmin; }
  function navAnatomy() {
    var a = document.querySelector('.db-nav a[data-tab="anatomy"]'); if (a) a.hidden = !anatomyOn();
    var q = document.querySelector('.db-nav a[data-tab="quiz"]'); if (q) q.hidden = !quizOn();
  }
  function renderAnatomy() {
    var host = $('db-anatomy'); if (!host) return;
    if (!anatomyOn()) {
      host.innerHTML = '<div class="db-hello"><h1>Anatomy</h1><p>3D anatomy games are for medicine and dentistry students. Your course has Quiz instead: every topic of your modules as a quick game.</p></div><p><a class="btn primary" href="/dashboard/quiz">Open Quiz</a> <a class="btn" href="/dashboard/account#course">Change course and modules</a></p>';
      return;
    }
    if (!$('an-css')) { var l = document.createElement('link'); l.id = 'an-css'; l.rel = 'stylesheet'; l.href = '/assets/anatomy/anatomy.css?v=1'; document.head.appendChild(l); }
    if (!host.firstChild) host.innerHTML = '<p class="mk-busy"><span class="spin"></span>Loading anatomy…</p>';
    anatLoading = anatLoading || import('/assets/anatomy/anatomy.js?v=2');
    anatLoading.then(function (m) {
      anatMod = m; if (tabOf(location.pathname) !== 'anatomy') return;
      m.mount(host, { rpc: function (name, args) { return rest('rpc/' + name, { method: 'POST', body: args || {} }); }, uni: uniId(), nav: nav, best: S.anatBest || {} });
    }).catch(function () { anatLoading = null; host.innerHTML = '<p>Couldn’t load Anatomy. Check your connection and refresh the page.</p>'; });
  }
  function anatHomeCard() {
    if (!anatomyOn()) return '';
    return '<a class="hm-anat" href="/dashboard/anatomy"><img src="/assets/anatomy/thumbs/skull.webp?v=3" alt="" width="120" height="90"><span class="hm-ptx"><b>3D anatomy</b><span>Name every bone, organ and muscle on a real 3D model, then race other medics in Test mode.</span></span><span class="hm-pgo">Open</span></a>';
  }
  function renderQuiz() {
    var host = $('db-quiz'); if (!host) return;
    if (!quizOn()) {
      host.innerHTML = '<div class="db-hello"><h1>Quiz</h1><p>Medicine and dentistry students have 3D Anatomy games instead.</p></div><p><a class="btn primary" href="/dashboard/anatomy">Open Anatomy</a></p>';
      return;
    }
    if (!$('qz-css')) { var l = document.createElement('link'); l.id = 'qz-css'; l.rel = 'stylesheet'; l.href = '/assets/quiz/quiz.css?v=1'; document.head.appendChild(l); }
    if (!host.firstChild) host.innerHTML = '<p class="mk-busy"><span class="spin"></span>Loading Quiz…</p>';
    quizLoading = quizLoading || import('/assets/quiz/quiz.js?v=1');
    quizLoading.then(function (m) {
      quizMod = m; if (tabOf(location.pathname) !== 'quiz') return;
      m.mount(host, {
        rest: function (path) { return rest(path); },
        rpc: function (name, args) { return rest('rpc/' + name, { method: 'POST', body: args || {} }); },
        mods: S.mods.slice(), modCol: modCol, uni: uniId(), nav: nav, best: S.quizBest || (S.quizBest = {}), track: track,
        addToDeck: function (code, cards) {
          var me = uid(); if (!me || !cards.length) return Promise.resolve();
          return rest('review_cards?on_conflict=user_id,code,front', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal',
            body: cards.map(function (c) { return { user_id: me, code: code, topic_pos: c.tp, front: String(c.f).slice(0, 600), back: String(c.b).slice(0, 1200) }; }) })
            .then(function () { S.all = null; S.today = null; renderTop(); });
        }
      });
    }).catch(function () { quizLoading = null; host.innerHTML = '<p>Couldn’t load Quiz. Check your connection and refresh the page.</p>'; });
  }
  function quizHomeCard() {
    if (!quizOn() || !S.mods.length) return '';
    return '<a class="hm-anat hm-quiz" href="/dashboard/quiz"><span class="hm-qzart" aria-hidden="true"><b>Q</b><i></i><i></i><i></i></span><span class="hm-ptx"><b>Quiz your modules</b><span>Every topic of your modules as a quick game. Learn the cards, then race other students in Test and Match.</span></span><span class="hm-pgo">Play</span></a>';
  }

  function renderPlay() {
    if (!window.UnizyWeb) {
      // play.js talks to the site through this small bridge (the old study app provided the same one)
      window.UnizyWeb = { _internal: {
        Auth: {
          get session() { var s = getSession(); return s && s.access_token ? s : null; },
          headers: function () { var s = getSession(), h = { apikey: CFG.anonKey, 'Content-Type': 'application/json' }; if (s && s.access_token) h.Authorization = 'Bearer ' + s.access_token; return h; }
        },
        Sync: { rest: function (path, opts) { return rawRest(path, opts); } }
      } };
    }
    // two games: Unwind (play.js) and Thin Air (thinair.js, loaded the first time it's opened)
    var host = $('uz-play'); if (!host) return;
    var games = [
      { id: 'unwind', name: 'Unwind', icon: '☕', sub: 'Find the hidden word' },
      { id: 'thinair', name: 'Thin Air', icon: '🎈', sub: 'Rare answers climb higher' }
    ];
    if (!$('pl-switch')) {
      host.insertAdjacentHTML('beforebegin', '<nav class="pl-switch" id="pl-switch" aria-label="Choose a game">' + games.map(function (g) {
        return '<button type="button" data-game="' + g.id + '"><span class="ic" aria-hidden="true">' + g.icon + '</span><span class="tx"><b>' + g.name + '</b><small>' + g.sub + '</small></span></button>';
      }).join('') + '</nav>');
      host.insertAdjacentHTML('afterend', '<div id="uz-thinair" class="uz-thinair" hidden></div>');
      $('pl-switch').onclick = function (e) {
        var b = e.target.closest('[data-game]'); if (!b) return;
        var g = b.getAttribute('data-game');
        try { localStorage.setItem('unizy:playgame', g); } catch (err) { /* ignore */ }
        history.replaceState(null, '', '/dashboard/play' + (g === 'thinair' ? '?g=thinair' : ''));
        track('play_switch_' + g);
        renderPlay();
      };
    }
    var want = new URLSearchParams(location.search).get('g');
    if (!want) { try { want = localStorage.getItem('unizy:playgame'); } catch (err) { /* ignore */ } }
    var game = want === 'thinair' ? 'thinair' : 'unwind';
    [].forEach.call($('pl-switch').querySelectorAll('[data-game]'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-game') === game)); });
    host.hidden = game !== 'unwind';
    $('uz-thinair').hidden = game !== 'thinair';
    var kit = { uniId: uniId(), uniShort: UN().short };
    if (game === 'unwind') { if (window.UnizyPlay) window.UnizyPlay.mount(null, kit); return; }
    if (window.UnizyThinAir) { window.UnizyThinAir.mount(kit); return; }
    if (!document.querySelector('link[href^="/assets/thinair.css"]')) document.head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="/assets/thinair.css?v=1">');
    if (!document.querySelector('script[src^="/assets/thinair.js"]')) {
      $('uz-thinair').innerHTML = '<p class="pl-note">Loading Thin Air…</p>';
      var sc = document.createElement('script'); sc.src = '/assets/thinair.js?v=1';
      sc.onload = function () { if (window.UnizyThinAir && !$('uz-thinair').hidden) window.UnizyThinAir.mount(kit); };
      sc.onerror = function () { $('uz-thinair').innerHTML = '<p class="pl-note">Couldn’t load Thin Air. Check your connection and try again.</p>'; };
      document.body.appendChild(sc);
    }
  }

  // ---------- Marked answers (history) ----------
  function renderHistory() {
    var el = $('db-history');
    var open = new URLSearchParams(location.search).get('a');
    if (open) S.histOpen[open] = true;
    var draw = function () {
      var all = S.attempts || [];
      var codes = []; all.forEach(function (x) { if (codes.indexOf(x.code) < 0) codes.push(x.code); });
      var list = S.histMod ? all.filter(function (x) { return x.code === S.histMod; }) : all;
      var html = '<header class="db-hello"><h1>Marked answers</h1><p>Every answer you’ve had marked, newest first.</p></header>';
      if (S.attempts === null) { el.innerHTML = html + '<p class="mk-hint">Loading…</p>'; return; }
      if (!all.length) { el.innerHTML = html + '<section class="mk-card"><p>No marked answers yet.</p><a class="btn primary" href="/dashboard/practice">Practise a question</a></section>'; return; }
      html += '<div class="db-filter"><label for="db-hmod">Module</label><select id="db-hmod"><option value="">All modules (' + all.length + ')</option>' + codes.map(function (c) { var n = all.filter(function (x) { return x.code === c; }).length; return '<option value="' + c + '"' + (S.histMod === c ? ' selected' : '') + '>' + esc(c) + ' (' + n + ')</option>'; }).join('') + '</select></div>';
      html += chart(list);
      html += '<ul class="db-hlist">' + list.map(function (x) {
        var r = x.result || {}, on = !!S.histOpen[x.id];
        var body = on ? '<div class="db-hbody"><p class="mk-headline">' + esc(r.headline || '') + '</p>' +
          (r.criteria && r.criteria.length ? '<ul class="mk-crit">' + r.criteria.map(function (c) { return '<li><span class="mk-cls ' + clsSlug(c.band) + '">' + esc(c.band || '–') + '</span><div><b>' + esc(c.name) + '</b><p>' + esc(c.comment) + '</p></div></li>'; }).join('') + '</ul>' : '') +
          (r.allocation && r.allocation.length ? '<h3>Mark allocation</h3><ul class="mk-alloc">' + r.allocation.map(function (a) { return '<li><span class="it">' + esc(a.item) + '</span><span class="sc"><b>' + a.awarded + '</b>/' + a.available + '</span><span class="ab"><i style="width:' + Math.round(a.awarded / a.available * 100) + '%"></i></span></li>'; }).join('') + '</ul>' : '') +
          (r.warnings && r.warnings.length ? '<div class="mk-warns">' + r.warnings.map(function (w) { return '<p class="mk-wcall"><b>Examiner warning</b>' + esc(w) + '</p>'; }).join('') + '</div>' : '') +
          (r.changes && r.changes.length ? '<h3>3 changes to move up a class</h3><ol class="mk-changes">' + r.changes.map(function (c) { return '<li><b>' + esc(c.change) + '</b>' + (c.why ? '<span>' + esc(c.why) + '</span>' : '') + '</li>'; }).join('') + '</ol>' : '') +
          (r.lost && r.lost.length ? '<h3>Where you lost marks</h3><ol class="mk-lostlist">' + r.lost.map(function (l, i) { return '<li><span class="n">' + (i + 1) + '</span><div>' + (l.quote ? '<q>' + esc(l.quote) + '</q>' : '') + '<p><b>Why:</b> ' + esc(l.issue) + '</p>' + (l.fix ? '<p class="fix"><b>Fix:</b> ' + esc(l.fix) + '</p>' : '') + '</div></li>'; }).join('') + '</ol>' : '') +
          (r.model_plan && r.model_plan.length ? '<details class="db-det"><summary>A First-class plan</summary><ul class="mk-plan">' + r.model_plan.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' + (r.model_paragraph ? '<div class="mk-prose mk-modelp">' + paras(r.model_paragraph) + '</div>' : '') + '</details>' : '') +
          '<details class="db-det"><summary>Your answer</summary><div class="mk-prose">' + paras(x.answer || '') + '</div></details>' +
          (r.example_answer ? '<details class="db-det"><summary>Example First-class answer</summary><div class="mk-prose">' + paras(r.example_answer) + '</div></details>' : '') +
          '<div class="mk-row start"><a class="btn dark small" href="/dashboard/practice/' + x.code + (x.question_id ? '?q=' + x.question_id + '&v=answer' : '') + '">Try it again</a><button type="button" class="btn line small" data-hdel="' + x.id + '">Delete</button></div></div>' : '';
        return '<li class="db-hitem' + (on ? ' open' : '') + '"><button type="button" class="db-htop" data-hopen="' + x.id + '" aria-expanded="' + on + '"><span class="mk-cls ' + clsSlug(r.class) + '">' + esc(r.class || '?') + '</span><span class="db-hq"><b>' + esc(x.code) + '</b> ' + esc(String(x.question).slice(0, 160)) + (String(x.question).length > 160 ? '…' : '') + '</span><span class="mk-hm">' + (r.mark_low != null ? r.mark_low + '–' + r.mark_high : '') + ' · ' + day(x.created_at) + '</span></button>' + body + '</li>';
      }).join('') + '</ul>';
      el.innerHTML = html;
      if (open) { var it = el.querySelector('[data-hopen="' + open + '"]'); if (it) it.scrollIntoView({ block: 'start' }); }
    };
    draw();
    loadAttempts().then(function () { if (tabOf(location.pathname) === 'history') draw(); }).catch(function () {});
    el.onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-hopen')) { var id = b.getAttribute('data-hopen'); S.histOpen[id] = !S.histOpen[id]; draw(); }
      if (b.hasAttribute('data-hdel') && confirm('Delete this marked answer?')) {
        var did = b.getAttribute('data-hdel');
        rest('mark_attempts?id=eq.' + did, { method: 'DELETE', prefer: 'return=minimal' }).then(function () { S.attempts = S.attempts.filter(function (x) { return x.id !== did; }); draw(); });
      }
    };
    el.onchange = function (e) { if (e.target.id === 'db-hmod') { S.histMod = e.target.value; draw(); } };
  }
  function chart(list) {
    var pts = list.slice().reverse().map(function (x) { return mid(x.result); }).filter(function (v) { return v != null; });
    if (pts.length < 2) return '';
    var w = 640, h = 150, padL = 34, padB = 8, min = 30, max = 85, step = (w - padL - 10) / (pts.length - 1);
    var y = function (v) { return 8 + (1 - (Math.max(min, Math.min(max, v)) - min) / (max - min)) * (h - 16 - padB); };
    var lines = [40, 50, 60, 70].map(function (b) { return '<line x1="' + padL + '" x2="' + (w - 6) + '" y1="' + y(b) + '" y2="' + y(b) + '" class="' + (b === 70 ? 'l70' : 'lg') + '"/><text x="' + (padL - 6) + '" y="' + (y(b) + 4) + '" text-anchor="end">' + (b === 70 ? 'First' : b === 60 ? '2:1' : b === 50 ? '2:2' : '3rd') + '</text>'; }).join('');
    var poly = pts.map(function (v, i) { return (padL + i * step).toFixed(1) + ',' + y(v).toFixed(1); }).join(' ');
    var dots = pts.map(function (v, i) { return '<circle cx="' + (padL + i * step).toFixed(1) + '" cy="' + y(v).toFixed(1) + '" r="3.5"/>'; }).join('');
    return '<figure class="db-chart"><svg viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="Your marks over time">' + lines + '<polyline points="' + poly + '"/>' + dots + '</svg><figcaption>Your marks over time (middle of each range)</figcaption></figure>';
  }

  // ---------- Tutor ----------
  var TKEY = 'smg:tutor:';
  function chatGet(code) { try { return JSON.parse(localStorage.getItem(TKEY + code) || '[]'); } catch (e) { return []; } }
  function chatSet(code, list) { try { if (list.length) localStorage.setItem(TKEY + code, JSON.stringify(list.slice(-40))); else localStorage.removeItem(TKEY + code); } catch (e) {} }
  function tutorModule() {
    var m = new URLSearchParams(location.search).get('m');
    var mod = S.mods.filter(function (x) { return x.code === m; })[0];
    return mod || S.mods[0] || null;
  }
  // Students can send questions one after another: each waits its turn (marked "Queued") and every reply streams in
  // as it is written. TQ = questions waiting per module; TLIVE = the reply being written per module.
  var TQ = {}, TLIVE = {}, paintT = null;
  function onTutor(mod) { var t = tutorModule(); return tabOf(location.pathname) === 'tutor' && !!t && t.code === mod.code; }
  function idxOf(list, id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return i; return -1; }
  function renderTutor() {
    var el = $('db-tutor'), mod = tutorModule();
    if (!S.mods.length) { el.innerHTML = '<header class="db-hello"><h1>Tutor</h1><p>Add a module first so your tutor knows what you’re studying.</p></header><a class="btn primary" href="/dashboard/practice">Find a module</a>'; return; }
    var name = tutorName(mod.department, mod.uni), chat = chatGet(mod.code), live = TLIVE[mod.code];
    var queued = (TQ[mod.code] || []).map(function (j) { return j.id; });
    var html = '<header class="db-hello"><h1>' + esc(name) + '</h1><p>Your tutor for ' + esc(mod.code) + ' ' + esc(mod.title) + '. Ask about anything in the module, or how to approach an exam question. Diagrams, tables and worked maths come up when they help.</p></header>';
    html += '<div class="db-tmods">' + S.mods.map(function (m) { return '<a href="/dashboard/tutor?m=' + m.code + '" class="db-tmod' + (m.code === mod.code ? ' on' : '') + '">' + esc(m.code) + '</a>'; }).join('') + '</div>';
    var body = chat.map(function (m) { return msgHtml(m, m.id && queued.indexOf(m.id) >= 0) + (live && m.id && m.id === live.id ? liveHtml(live) : ''); }).join('');
    html += '<div class="db-chat" id="db-chat">' + (chat.length ? body : '<div class="db-msg tutor"><div class="db-bubble"><p>Hi! I’m ' + esc(name) + '. Ask me to explain a topic from ' + esc(mod.title) + ', draw a diagram, work through a problem, check your understanding, or plan an answer to an exam question.</p></div></div>') + '</div>';
    var tr = ttray(mod);
    html += '<form class="db-ask" id="db-ask"><textarea id="db-q" rows="2" placeholder="Ask ' + esc(name) + ' about ' + esc(mod.code) + ' or paste a screenshot… (Enter to send, Shift+Enter for a new line)"></textarea><button class="btn primary" type="submit">Send</button></form>' + (tr ? tr.html() : '');
    html += '<div class="mk-row"><p class="db-err" id="db-terr" hidden></p>' + (chat.length && !live ? '<button type="button" class="mk-clear" id="db-tclear">× Clear this chat</button>' : '') + '</div>';
    var draft = $('db-q') ? $('db-q').value : '', focused = document.activeElement && document.activeElement.id === 'db-q';
    el.innerHTML = html;
    if (draft) $('db-q').value = draft;
    if (focused) $('db-q').focus();
    renderMath(el);
    var c = $('db-chat'); c.scrollTop = c.scrollHeight;
    $('db-ask').onsubmit = function (e) { e.preventDefault(); askTutor(mod); };
    $('db-q').onkeydown = function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); askTutor(mod); } };
    if (tr) tr.mount();
    if ($('db-tclear')) $('db-tclear').onclick = function () { if (confirm('Clear this chat?')) { chatSet(mod.code, []); renderTutor(); } };
  }
  function liveHtml(live) { return '<div class="db-msg tutor"><div class="db-bubble" id="db-live">' + (live.text ? md(live.text) : '<p class="mk-busy"><span class="spin"></span>Thinking…</p>') + '</div></div>'; }
  function msgHtml(m, queued) { return '<div class="db-msg ' + (m.role === 'user' ? 'me' : 'tutor') + '"><div class="db-bubble">' + (m.role === 'user' ? paras(m.content) : md(m.content)) + (m.att ? '<div class="ua-chips">' + m.att.split(', ').map(function (a) { return '<span class="ua-chip">📎 ' + esc(a) + '</span>'; }).join('') + '</div>' : '') + (queued ? '<span class="db-queued">Queued: sends when the answer above is done</span>' : '') + '</div></div>'; }
  // files, photos and videos sent with a tutor question (attach.js); one tray per module, kept while the dashboard is open
  function ttray(mod) { return window.UnizyAttach ? window.UnizyAttach.tray('tutor:' + mod.code) : null; }
  var detailCache = {};
  function moduleContext(mod) {
    if (detailCache[mod.code]) return Promise.resolve(detailCache[mod.code]);
    return rest('ucl_modules?select=details,summary,uni,programmes,year_of_study,mtype,ects,credits,status,url&code=eq.' + mod.code).then(function (r) {
      var d = (r && r[0]) || {};
      var size = d.uni === 'lse' ? (d.credits == 0.5 ? ', half unit' : d.credits == 1 ? ', full unit' : '') : d.uni === 'qmul' ? (d.credits ? ', ' + d.credits + ' credits' : '') : (d.ects ? ', ' + d.ects + ' ECTS' : '');
      var extra = d.uni && d.uni !== 'ucl' ? [UN(d.uni).name + (d.uni === 'lse' ? ' course ' : ' module ') + mod.code + ' ' + mod.title + size + (d.year_of_study ? ', usually taken in Year ' + d.year_of_study : '') + (d.mtype ? ' (' + d.mtype + ')' : '') + (d.status ? '. ' + d.status : '') + '.', d.programmes && d.programmes.length ? 'Part of: ' + d.programmes.join('; ') + '.' : '', d.url ? 'Source: ' + d.url : ''].filter(Boolean).join('\n') : '';
      detailCache[mod.code] = ([d.details || d.summary || '', extra].filter(Boolean).join('\n\n')).slice(0, 6000); return detailCache[mod.code]; }).catch(function () { return mod.summary || ''; });
  }
  // The module's practice pack (topic map + checked questions and answers) is the tutor's knowledge base: every reply gets
  // the topic map and the pack items most relevant to the student's latest question (keyword overlap), up to ~14k chars.
  var packCache = {};
  function packData(mod) {
    if (packCache[mod.code]) return Promise.resolve(packCache[mod.code]);
    return Promise.all([
      rest('module_topics?code=eq.' + encodeURIComponent(mod.code) + '&select=position,title,summary&order=position.asc'),
      rest('module_questions?code=eq.' + encodeURIComponent(mod.code) + '&select=topic_pos,tier,kind,question,answer,options,explain&order=position.asc')
    ]).then(function (r) { return (packCache[mod.code] = { topics: r[0] || [], qs: r[1] || [] }); })
      .catch(function () { return { topics: [], qs: [] }; });
  }
  var PSTOP = /^(the|and|for|that|this|with|what|when|where|which|how|why|does|are|was|were|from|have|has|can|you|your|about|into|than|then|them|they|their|there|explain|please|tell|give|just|also|more|some|any|its|not|but|should|would|could|will|between|difference|mean|means|question|answer)$/;
  function pwords(s) { return (String(s || '').toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter(function (w) { return !PSTOP.test(w); }); }
  function packBrief(pk, query) {
    if (!pk || (!pk.topics.length && !pk.qs.length)) return '';
    var L = 'ABCDE', want = {}, nq = 0; pwords(query).forEach(function (w) { if (!want[w]) { want[w] = 1; nq++; } });
    var tText = {}; pk.topics.forEach(function (t) { tText[t.position] = t.title + ' ' + (t.summary || ''); });
    var scored = pk.qs.map(function (q, i) {
      var seen = {}, s = 0;
      pwords(q.question + ' ' + (q.answer || '') + ' ' + (q.explain || '') + ' ' + (tText[q.topic_pos] || '')).forEach(function (w) { if (want[w] && !seen[w]) { seen[w] = 1; s++; } });
      return { q: q, s: s, i: i };
    }).sort(function (a, b) { return b.s - a.s || a.i - b.i; });
    var out = [], used = 0;
    for (var k = 0; k < scored.length && out.length < 14; k++) {
      if (nq && scored[k].s === 0 && out.length >= 4) break;
      var q = scored[k].q;
      var item = '[' + (q.kind === 'sba' ? 'Multiple choice' : q.tier === 'foundation' ? 'Recall' : q.tier === 'first' ? 'First-class stretch' : 'Exam-style') + ', topic ' + ((q.topic_pos | 0) + 1) + '] ' + q.question;
      if (q.kind === 'sba' && Array.isArray(q.options)) item += '\nOptions: ' + q.options.map(function (o, j) { return L[j] + ') ' + o; }).join('  ') + '\nCorrect: ' + (q.answer || '') + (q.explain ? '\nWhy: ' + q.explain : '');
      else if (q.answer) item += '\n' + (q.tier === 'foundation' ? 'Answer: ' : 'Example First-class answer plan:\n') + q.answer;
      if (used + item.length > 14000) break;
      out.push(item); used += item.length;
    }
    var map = pk.topics.map(function (t) { return (t.position + 1) + '. ' + t.title + (t.summary ? ': ' + t.summary : ''); }).join('\n');
    return (map ? 'Module topic map (the syllabus as ' + BRAND + ' covers it):\n' + map : '') +
      (out.length ? '\n\nChecked reference material from this module’s ' + BRAND + ' practice pack (most relevant to the student’s latest question first):\n"""\n' + out.join('\n\n') + '\n"""' : '');
  }
  function askTutor(mod) {
    var box = $('db-q'), q = (box.value || '').trim(), tr = ttray(mod), hasAtt = !!(tr && tr.count());
    if (!q && !hasAtt) return;
    if (hasAtt && tr.busy()) { var eb = $('db-terr'); if (eb) { eb.hidden = false; eb.textContent = 'Your attachments are still being prepared. Send again in a moment.'; } return; }
    var attachments = hasAtt ? tr.payload() : null, attSum = hasAtt ? tr.summary() : '';
    if (!q) q = 'Can you take a look at what I’ve attached?';
    var msg = { role: 'user', content: q, id: 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) }; if (hasAtt) msg.att = attSum;
    var chat = chatGet(mod.code); chat.push(msg); chatSet(mod.code, chat);
    if (hasAtt) tr.clear();
    box.value = '';
    (TQ[mod.code] = TQ[mod.code] || []).push({ id: msg.id, attachments: attachments });
    track('tutor_ask');
    if (!TLIVE[mod.code]) nextTutor(mod); else renderTutor();
  }
  function tutorIntro(mod, name, desc, brief) {
    var p = S.profile || {}, Un = UN(mod.uni);
    return 'You are ' + name + ', a friendly, expert tutor on ' + BRAND + ' for ' + Un.long + ' students. The student is studying ' + mod.code + ' ' + mod.title + ' at ' + Un.name + ' (' + (mod.department || Un.short) + (levelName(mod.level) ? ', ' + levelName(mod.level) : '') + ')' + (p.course ? ' on the ' + p.course + ' course' : '') + '.\n\n' + Un.src + ':\n"""' + desc + '"""\n\n' +
      (brief ? brief + '\n\nUse this module material as your main reference: keep your facts, explanations and model answers consistent with it, name the topic it belongs to, and point the student to the matching practice question when that helps. When a question goes beyond it, answer from sound, well-established subject knowledge at the level of this module. For clinical questions follow current UK practice (NICE, BNF, Resuscitation Council) and say when local guidance may differ; medicine and dentistry exams here are single-best-answer multiple choice, so explain why the best option beats the tempting alternatives.\n\n' : '') +
      'How to tutor: explain clearly at the right level for this module, use short examples, check understanding with a quick question when useful, and show how ideas would earn marks in ' + Un.exam + '. Keep replies under about 250 words unless the student asks for more or the question needs a worked solution. The student may send several questions in a row: answer the latest one directly and don’t repeat earlier answers. Never write coursework or assessed essays for the student to submit; for coursework, give guidance and feedback only. Refer to yourself as ' + name + ' and don’t mention the technology behind you unless the student sincerely asks what you are, in which case be honest. Never invent sources, cases, statistics or quotations.\n\n' +
      'Formatting: short paragraphs and "- " bullet lists. Use a small Markdown table (| A | B | with a |---|---| line) when comparing or tabulating. Write maths and formulas in LaTeX, inline as \\( ... \\) and on their own line as \\[ ... \\] (chemistry with \\ce{...}); show worked calculations step by step with units. ' +
      'Diagrams: when a picture would genuinely help (an economics or finance graph such as supply and demand, cost curves, AD/AS, IS-LM, indifference curves or an Edgeworth box; a maths or statistics plot; a circuit or block diagram; a force or free-body diagram; a flowchart, process, cycle or timeline; a framework or comparison grid; a simple labelled scientific or anatomical schematic), or the student asks for one, draw it as ONE SVG inside a fenced ```svg block. Rules: a complete <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 360"> (any sensible size up to 800 wide), a white background rect, dark lines (#17302A) with at most 3 accent colours, text at font-size 14 or more in font-family Arial, every axis, curve, point, component and arrow clearly labelled, shifts shown with arrows and new curves labelled (e.g. S1, S2), equilibrium points marked, nothing outside the viewBox, no scripts, links, images, foreignObject or external fonts, and under about 6,000 characters. The diagram must be correct for the subject; explain it in a sentence or two after the block. Don’t draw when words or a table are clearer, and draw at most two diagrams per reply.\n\n' +
      'Attachments: the student may send screenshots, photos, handwritten working, lecture slides, readings, charts, data, code or spreadsheets (an Excel screenshot, or a workbook sent as text where each line is a row of "cell: value" and [=…] is that cell’s formula). Look at everything carefully and help with it in the context of this module and their course: say briefly what you see when that helps, explain it, check it for mistakes (wrong formulas or cell references, calculation slips, units, misread data, weak arguments) and say exactly how to fix them, walk through how to do it themselves, and link it to the ideas in this module and to how it would earn marks. For a spreadsheet, refer to cells by their references and give corrected formulas they can type in. If part of an image can’t be read, say which part and ask for a closer screenshot. If an attachment isn’t about this module, still help, and connect it to their studies where it naturally fits.';
  }
  // Reads the streamed reply (server-sent events from the ai function) and reports the text so far.
  function readTutorStream(r, onText) {
    var ct = r.headers.get('Content-Type') || '';
    if (ct.indexOf('event-stream') < 0 || !r.body || !r.body.getReader) return r.json().then(function (b) { return { text: b.text || '', truncated: !!b.truncated }; });
    var reader = r.body.getReader(), dec = new TextDecoder(), buf = '', text = '', truncated = false;
    function handle(ev) {
      var data = ev.split('\n').filter(function (l) { return l.indexOf('data:') === 0; }).map(function (l) { return l.slice(5).trim(); }).join('');
      if (!data) return;
      var d; try { d = JSON.parse(data); } catch (e) { return; }
      if (d.type === 'content_block_delta' && d.delta && d.delta.type === 'text_delta') { text += d.delta.text; onText(text); }
      else if (d.type === 'message_delta' && d.delta && d.delta.stop_reason === 'max_tokens') truncated = true;
      else if (d.type === 'error') throw new Error(d.error && d.error.type === 'overloaded_error' ? 'Your tutor is busy right now. Try again in a minute.' : 'Your tutor had a problem. Try again.');
    }
    function pump() {
      return reader.read().then(function (res) {
        if (res.done) { if (buf.trim()) handle(buf); return { text: text, truncated: truncated }; }
        buf += dec.decode(res.value, { stream: true });
        var parts = buf.split('\n\n'); buf = parts.pop(); parts.forEach(handle);
        return pump();
      });
    }
    return pump();
  }
  function paintLive(mod, live) {
    if (paintT) return;
    paintT = setTimeout(function () {
      paintT = null;
      if (!onTutor(mod) || TLIVE[mod.code] !== live) return;
      var el = $('db-live'), c = $('db-chat'); if (!el) return;
      var atEnd = c && c.scrollHeight - c.scrollTop - c.clientHeight < 120;
      el.innerHTML = md(live.text); renderMath(el);
      if (c && atEnd) c.scrollTop = c.scrollHeight;
    }, 70);
  }
  function nextTutor(mod) {
    var job = (TQ[mod.code] || []).shift();
    if (!job) { delete TLIVE[mod.code]; if (onTutor(mod)) renderTutor(); return; }
    var live = TLIVE[mod.code] = { id: job.id, text: '' }, name = tutorName(mod.department, mod.uni);
    if (onTutor(mod)) renderTutor();
    Promise.all([moduleContext(mod), packData(mod)]).then(function (ctx) {
      var desc = ctx[0], chat = chatGet(mod.code), k = idxOf(chat, job.id), upto = k >= 0 ? chat.slice(0, k + 1) : chat;
      var lastQ = upto.length ? upto[upto.length - 1].content : '';
      var turns = [{ role: 'user', content: tutorIntro(mod, name, desc, packBrief(ctx[1], lastQ)) }, { role: 'assistant', content: 'Understood. I’m ' + name + ', ready to help with ' + mod.code + '.' }].concat(upto.slice(-16).map(function (m) { return { role: m.role, content: m.att ? m.content + '\n\n[Attached: ' + m.att + ']' : m.content }; }));
      return token().then(function (t) {
        if (!t) { toLogin(); throw new Error('signin'); }
        return fetch(CFG.supabaseUrl + '/functions/v1/ai', { method: 'POST', headers: { apikey: CFG.anonKey, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: JSON.stringify({ input: turns, kind: 'tutor', cache: false, stream: true, attachments: job.attachments || undefined }) });
      });
    }).then(function (r) {
      if (!r.ok) return r.json().catch(function () { return {}; }).then(function (b) { var e = new Error(b.message || 'Your tutor had a problem. Try again.'); e.upgrade = !!b.upgrade; throw e; });
      return readTutorStream(r, function (text) { live.text = text; paintLive(mod, live); });
    }).then(function (res) {
      var c2 = chatGet(mod.code), k = idxOf(c2, job.id), reply = { role: 'assistant', content: (res.text || '…') + (res.truncated ? '\n\n*That reply hit its length limit. Ask me to carry on.*' : '') };
      if (k >= 0) c2.splice(k + 1, 0, reply); else c2.push(reply);
      chatSet(mod.code, c2);
      delete TLIVE[mod.code];
      nextTutor(mod);
    }).catch(function (e) {
      // put this question and any queued after it back in the box, so nothing typed is lost
      delete TLIVE[mod.code];
      var pending = [job].concat(TQ[mod.code] || []), c3 = chatGet(mod.code), texts = [], hadAtt = false;
      TQ[mod.code] = [];
      pending.forEach(function (j) { var k = idxOf(c3, j.id); if (j.attachments) hadAtt = true; if (k >= 0) { texts.push(c3[k].content); c3.splice(k, 1); } });
      chatSet(mod.code, c3);
      if (!onTutor(mod) || e.message === 'signin') return;
      renderTutor();
      var box = $('db-q'); if (box && !box.value) box.value = texts.join('\n\n');
      var er = $('db-terr'); if (er) { er.hidden = false; er.innerHTML = esc(e.message) + (hadAtt ? ' Add your attachments again before you resend.' : '') + (e.upgrade ? ' <a href="/pricing">See Pro</a>' : ''); }
    });
  }

  // ---------- Account ----------
  // Owner only (Account → Student suggestions): shared cards, fixes to ready-made cards and student-added modules
  // waiting to be checked (rpc/admin_suggestions, review_card_suggestion, review_module in crowd_cards.sql).
  function loadSuggestions() {
    var box = $('db-suggl'); if (!box) return;
    rest('rpc/admin_suggestions', { method: 'POST', body: '{}' }).then(function (d) {
      if (!d || !d.ok) { box.innerHTML = '<p class="mk-fine">Not switched on yet: apply supabase/sql/crowd_cards.sql to the database.</p>'; return; }
      var cards = d.cards || [], mods = d.modules || [];
      if (!cards.length && !mods.length) { box.innerHTML = '<p class="mk-fine">Nothing waiting to be checked.</p>'; return; }
      var acts = function (kind, id, no) { return '<span class="sg-acts"><button type="button" class="btn primary small" data-sg="' + kind + '" data-id="' + esc(id) + '" data-ok="1">Approve</button><button type="button" class="btn line small" data-sg="' + kind + '" data-id="' + esc(id) + '" data-ok="0">' + no + '</button></span>'; };
      box.innerHTML = (mods.length ? '<h3 class="db-h3">Modules added by students (' + mods.length + ')</h3><ul class="sg-list">' + mods.map(function (m) {
          return '<li><div><span class="db-mcode">' + esc(m.code) + '</span> <b>' + esc(m.title) + '</b><p class="mk-fine">' + esc(String(m.uni || '').toUpperCase()) + ' · in ' + m.students + ' student' + (m.students === 1 ? '’s' : 's’') + ' modules · ' + esc(day(m.added)) + '</p></div>' + acts('mod', m.code, 'Remove') + '</li>';
        }).join('') + '</ul>' : '') +
        (cards.length ? '<h3 class="db-h3">Cards (' + cards.length + ')</h3><ul class="sg-list">' + cards.map(function (c) {
          return '<li><div><span class="db-mcode">' + esc(c.code) + '</span>' + (c.target ? ' <em class="sg-tag">Fix</em>' : '') + (c.same > 1 ? ' <span class="mk-fine">shared by ' + c.same + ' students</span>' : '') +
            '<b class="sg-f">' + esc(c.front) + '</b><p>' + esc(c.back) + '</p>' + (c.target ? '<p class="mk-fine">Now: ' + esc(c.old_front) + ' · ' + esc(c.old_back) + '</p>' : '') + '</div>' + acts('card', c.id, 'Reject') + '</li>';
        }).join('') + '</ul>' : '');
      box.onclick = function (e) {
        var b = e.target.closest('button[data-sg]'); if (!b) return;
        var kind = b.getAttribute('data-sg'), id = b.getAttribute('data-id'), ok = b.getAttribute('data-ok') === '1';
        if (kind === 'mod' && !ok && !confirm('Remove ' + id + '? It leaves the modules of every student who added it.')) return;
        b.disabled = true;
        (kind === 'card' ? rest('rpc/review_card_suggestion', { method: 'POST', body: { p_id: +id, p_approve: ok } }) : rest('rpc/review_module', { method: 'POST', body: { p_code: id, p_approve: ok } }))
          .then(function (r) { toastPromo((r && r.message) || 'Done.'); loadSuggestions(); }, function () { b.disabled = false; toastPromo('Couldn’t save that. Try again.'); });
      };
    }).catch(function () { box.innerHTML = '<p class="mk-fine">Not switched on yet: apply supabase/sql/crowd_cards.sql to the database.</p>'; });
  }
  function renderAccount() {
    var el = $('db-account'), s = getSession() || {}, u = s.user || {}, p = S.profile || {}, pl = S.plan;
    var plan = !pl ? 'Loading…' : pl.tier === 'pro' ? 'Pro until ' + new Date(pl.until).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : pl.tier === 'trial' ? 'Free trial until ' + new Date(pl.until).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }) + (pl.assessPerDay ? '. Today: ' + Math.max(0, pl.assessLeft) + ' of ' + pl.assessPerDay + ' markings and ' + Math.max(0, pl.actionsLeft) + ' of ' + pl.actionsPerDay + ' tutor questions left' : '') : 'Free plan: 1 answer marked every week (resets on Monday). Go Pro for more marking and the tutor';
    el.innerHTML = '<header class="db-hello"><h1>Account</h1></header>' +
      '<section class="mk-card"><dl class="db-dl"><dt>Name</dt><dd>' + esc(u.name || '–') + '</dd><dt>Email</dt><dd>' + esc(u.email || '') + '</dd><dt>Plan</dt><dd>' + esc(plan) + '</dd></dl>' +
      '<div class="mk-row start">' + (pl && pl.tier === 'pro' ? (CFG.stripe && CFG.stripe.portal ? '<a class="btn line small" href="' + esc(CFG.stripe.portal) + '" target="_blank" rel="noopener">Manage billing</a>' : '') : '<a class="btn primary small" href="/pricing">Go Pro</a>') + '<a class="btn line small" href="/reset.html">Change password</a><button type="button" class="btn line small" id="db-logout">Log out</button><button type="button" class="btn line small" id="db-tour">Replay the dashboard tour</button></div></section>' +
      '<section class="mk-card" id="db-course"><div class="mk-row"><h2>Your course and modules</h2><button type="button" class="btn primary small" id="db-recourse">Change university or course</button></div>' +
      '<dl class="db-dl"><dt>University</dt><dd>' + esc(UN().name) + '</dd><dt>Course</dt><dd>' + esc(p.course || 'Not set') + '</dd><dt>Year</dt><dd>' + (p.year ? 'Year ' + p.year : '–') + '</dd></dl>' +
      '<p class="mk-fine">Picked the wrong university or course while trying Unizy out? Change it here: pick a different university, course or year, then choose your modules. Switching university swaps your modules for that university’s. Your marked answers and flashcards stay.</p>' +
      '<h3 class="db-h3">Modules (' + S.mods.length + ')</h3><ul class="db-mlist">' + (S.mods.length ? S.mods.map(function (m) { return '<li><span class="db-mcode">' + esc(m.code) + '</span><span>' + esc(m.title) + '</span><button type="button" class="db-rmbtn" data-rm="' + m.code + '" aria-label="Remove ' + esc(m.code) + '">Remove</button></li>'; }).join('') : '<li class="db-empty">No modules yet.</li>') + '</ul><div class="mk-row start"><a class="btn line small" href="/dashboard/practice">+ Add a module</a></div></section>' +
      '<section class="mk-card" id="db-invite"><h2>Invite a coursemate</h2><p class="mk-fine">Send them your link. When they sign up, you both get 7 days of Pro free.</p><div class="mk-row start db-promoform"><input id="db-invlink" type="text" readonly value="Loading your link…" aria-label="Your invite link" style="text-transform:none;letter-spacing:0"><button type="button" class="btn primary small" id="db-invcopy">Copy link</button>' + (navigator.share ? '<button type="button" class="btn line small" id="db-invshare">Share</button>' : '') + '</div><p class="mk-fine" id="db-invmsg" role="status"></p></section>' +
      '<section class="mk-card" id="db-share"><h2>Got an essay back with its mark? Get a free week of Pro</h2><p class="mk-fine">Share it and we’ll use it to calibrate the marking to how your department really marks, so Unizy’s predictions get closer to your real grades. Once we’ve checked it, you get a free week of Pro for each one. It’s only used to set the marking scale, never shown to anyone else, and your name isn’t attached.</p>' +
        '<details class="db-sharebox"><summary class="btn line small">Share a marked answer, get a week of Pro</summary><form id="db-shareform" class="db-shareform" novalidate>' +
        '<div class="db-sharerow"><label>Module code<input name="code" type="text" autocomplete="off" autocapitalize="characters" placeholder="e.g. ECON0002" maxlength="20" value="' + esc((S.mods[0] && S.mods[0].code) || '') + '"></label><label>Mark you got (out of 100)<input name="mark" type="number" min="0" max="100" inputmode="numeric" placeholder="e.g. 64"></label></div>' +
        '<label>The question<textarea name="question" rows="2" maxlength="2000" placeholder="Paste the essay or exam question"></textarea></label>' +
        '<label>Your answer<textarea name="answer" rows="8" maxlength="15000" placeholder="Paste the whole answer, as you handed it in"></textarea></label>' +
        '<label>Examiner’s comments (optional)<textarea name="feedback" rows="3" maxlength="4000" placeholder="Any feedback you got with the mark"></textarea></label>' +
        '<label class="db-check"><input type="checkbox" name="consent"> <span>I wrote this answer and I’m happy for Unizy to use it, without my name, to calibrate its marking.</span></label>' +
        '<div class="mk-row start"><button type="submit" class="btn primary small">Share it</button></div><p class="mk-fine" id="db-sharemsg" role="status"></p></form></details></section>' +
      '<section class="mk-card" id="db-emails"><h2>Emails</h2><label class="db-check"><input type="checkbox" id="db-weekly" checked> <span><b>Weekly revision plan</b><br><span class="mk-fine">Every Monday: your weakest topics in each module and a 5-minute question to start on. One email a week.</span></span></label><p class="mk-fine" id="db-weeklymsg" role="status"></p></section>' +
      '<section class="mk-card" id="db-promo"><h2>Got a society code?</h2><p class="mk-fine">Societies we partner with give their members free Pro. Enter the code they shared.</p><form class="mk-row start db-promoform" id="db-promoform"><input id="db-promoin" type="text" autocomplete="off" autocapitalize="characters" placeholder="e.g. UCLEFS" aria-label="Society code" maxlength="24"><button type="submit" class="btn primary small">Apply code</button></form><p class="mk-fine" id="db-promomsg" role="status"></p></section>' +
      (S.anatAdmin ? '<section class="mk-card" id="db-sugg"><h2>Student suggestions</h2><p class="mk-fine">Cards students shared, fixes to ready-made cards and modules they added. Only you see this.</p><div id="db-suggl"><p class="mk-hint">Loading…</p></div></section>' : '') +
      '<p class="db-more">Need help? Email <a href="mailto:' + esc(CFG.contactEmail || 'hello@unizy.uk') + '">' + esc(CFG.contactEmail || 'hello@unizy.uk') + '</a>. Notes and flashcards are in the <a href="/app">study tools</a>.</p>';
    $('db-promoform').onsubmit = function (e) { e.preventDefault(); redeemPromo($('db-promoin').value, $('db-promomsg')); };
    accountExtras();
    if (S.anatAdmin) loadSuggestions();
    $('db-shareform').onsubmit = function (e) {
      e.preventDefault(); var f = e.target, msg = $('db-sharemsg'), btn = f.querySelector('button[type=submit]');
      msg.textContent = 'Sending…'; btn.disabled = true;
      rest('rpc/share_marked_answer', { method: 'POST', body: { p_code: f.code.value, p_mark: f.mark.value === '' ? null : +f.mark.value, p_question: f.question.value, p_answer: f.answer.value, p_feedback: f.feedback.value, p_consent: f.consent.checked } })
        .then(function (d) { btn.disabled = false; msg.textContent = (d && d.message) || 'Something went wrong. Try again.'; if (d && d.ok) { track('anchor_shared'); f.reset(); } })
        .catch(function () { btn.disabled = false; msg.textContent = 'Couldn’t send it. Try again.'; });
    };
    $('db-logout').onclick = logout;
    $('db-tour').onclick = replayTour;
    $('db-recourse').onclick = function () { track('dash_change_course'); startSetup(true); window.scrollTo(0, 0); };
    el.querySelectorAll('[data-rm]').forEach(function (b) { b.onclick = function () { var c = b.getAttribute('data-rm'); if (!confirm('Remove ' + c + ' from your dashboard? Your marked answers and flashcards for it are kept.')) return; b.disabled = true; removeMod(c).then(function () { S.today = null; renderAccount(); refreshStudy(true); }); }; });
    if (location.hash === '#course') { var cs = $('db-course'); if (cs) cs.scrollIntoView({ block: 'start' }); }
  }
  // Society codes (rpc/redeem_code): free Pro until the code's date. A ?code= link (or /join/CODE) is remembered
  // on the device and applied once the student is signed in.
  function redeemPromo(code, msgEl) {
    code = String(code || '').trim(); if (!code) return;
    if (msgEl) msgEl.textContent = 'Checking…';
    rest('rpc/redeem_code', { method: 'POST', body: { p_code: code } }).then(function (d) {
      try { localStorage.removeItem('unizy:promo'); } catch (e) {}
      if (d && d.ok) {
        if (!d.already) track('promo_redeemed');
        loadPlan().then(function () {
          renderTop(); if (tabOf(location.pathname) === 'account') renderAccount();
          if (d.already && !msgEl) { toastPromo(d.message); return; }
          // show which university, course and modules the code is for; wait until set-up is finished if it's showing
          if ($('db').classList.contains('setup')) S.codeWelcome = d; else codeWelcome(d);
        });
      }
      if (msgEl) msgEl.textContent = (d && d.message) || 'Something went wrong. Try again.';
      else if (d && !d.ok) toastPromo(d.message);
    }).catch(function () { if (msgEl) msgEl.textContent = 'Couldn’t check that code. Try again.'; });
  }
  // Invite link (rpc/my_referral) and the weekly email switch (email_prefs + rpc/set_weekly_email)
  function accountExtras() {
    var link = '';
    rest('rpc/my_referral', { method: 'POST', body: '{}' }).then(function (d) {
      if (!d || !d.code || !$('db-invlink')) return;
      link = 'https://unizy.uk/r/' + d.code; $('db-invlink').value = link;
      if (d.invited) $('db-invmsg').textContent = d.invited + ' coursemate' + (d.invited === 1 ? ' has' : 's have') + ' joined with your link' + (d.invited >= d.cap ? '. You’ve reached the ' + d.cap + '-invite reward limit, but they still get their 7 days.' : '.');
    }).catch(function () { if ($('db-invlink')) $('db-invlink').value = 'Couldn’t load your link. Refresh to try again.'; });
    $('db-invcopy').onclick = function () {
      if (!link) return; var ok = function () { $('db-invmsg').textContent = 'Link copied. Send it to someone on your course.'; track('invite_copy'); };
      if (navigator.clipboard) navigator.clipboard.writeText(link).then(ok, function () { $('db-invlink').select(); document.execCommand('copy'); ok(); });
      else { $('db-invlink').select(); document.execCommand('copy'); ok(); }
    };
    if ($('db-invshare')) $('db-invshare').onclick = function () {
      if (!link) return; track('invite_share');
      navigator.share({ title: 'Unizy', text: 'I’ve been practising for exams on Unizy. It marks your answers like an examiner. Sign up with my link and we both get 7 days of Pro free:', url: link }).catch(function () {});
    };
    rest('email_prefs?select=weekly').then(function (r) { if (r && r[0] && $('db-weekly')) $('db-weekly').checked = !!r[0].weekly; }).catch(function () {});
    $('db-weekly').onchange = function () {
      var on = this.checked; $('db-weeklymsg').textContent = 'Saving…';
      rest('rpc/set_weekly_email', { method: 'POST', body: { p_on: on } }).then(function () { track(on ? 'weekly_on' : 'weekly_off'); $('db-weeklymsg').textContent = on ? 'You’ll get your plan on Mondays.' : 'Weekly emails are off.'; })
        .catch(function () { $('db-weeklymsg').textContent = 'Couldn’t save. Try again.'; });
    };
  }
  // A friend's invite (/r/CODE -> ?invite=CODE) is remembered on the device and claimed once signed in
  function claimInvite() {
    var c; try { c = localStorage.getItem('unizy:invite'); } catch (e) {}
    if (!c) return;
    rest('rpc/claim_referral', { method: 'POST', body: { p_code: c } }).then(function (d) {
      try { localStorage.removeItem('unizy:invite'); } catch (e) {}
      if (d && d.ok) { track('invite_claimed'); loadPlan().then(function () { renderTop(); toastPromo(d.message); }); }
      else if (d && d.message) toastPromo(d.message);
    }).catch(function () {});
  }
  // After a society code: what it unlocked, the university and course it's for, and that course's modules (rpc/redeem_code)
  function codeWelcome(d) {
    if (!d) return;
    var old = $('db-cw'); if (old) old.remove();
    var mods = d.modules || [], missing = mods.filter(function (m) { return !hasMod(m.code); });
    var where = [d.uni_name, d.course].filter(Boolean).join(' · ');
    var first = mods.filter(function (m) { return m.full; })[0] || mods[0];
    var el = document.createElement('div'); el.id = 'db-cw'; el.className = 'db-cw';
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'db-cw-h');
    el.innerHTML = '<div class="db-cw-in"><button type="button" class="db-cw-x" data-cw="close" aria-label="Close">×</button>' +
      '<p class="db-cw-k">' + esc(d.label || 'Society code') + '</p>' +
      '<h2 id="db-cw-h">' + (d.already ? 'Your free Pro is on' : 'You’re in: free Pro is on') + '</h2>' +
      '<p>Free Pro until <b>' + esc(d.until_text || '') + '</b>: unlimited marking, every practice question and the full packs.</p>' +
      (where ? '<p class="db-cw-where">' + esc(where) + '</p>' : '') +
      (mods.length ? '<p class="db-cw-lead">Your first-year modules are ready, each with a full practice pack:</p><ul class="db-cw-mods">' + mods.map(function (m) {
        return '<li><a href="/modules/' + encodeURIComponent(m.code) + '?q=start" data-cw="mod"><b>' + esc(m.code) + '</b><span>' + esc(m.title) + '</span></a><em>' + (m.full ? 'Full pack · ' : '') + (m.questions || 0) + ' questions</em></li>';
      }).join('') + '</ul>' : '') +
      '<div class="db-cw-acts">' +
      (missing.length ? '<button type="button" class="btn line" data-cw="add">Add ' + (missing.length === mods.length ? 'all ' + missing.length : 'the other ' + missing.length) + ' to my dashboard</button>' : '') +
      (first ? '<a class="btn primary" href="/modules/' + encodeURIComponent(first.code) + '?q=start" data-cw="go">Start with ' + esc(first.code) + '</a>' : '<button type="button" class="btn primary" data-cw="close">Start practising</button>') +
      '</div><p class="db-cw-msg" data-cw="msg" role="status"></p></div>';
    document.body.appendChild(el);
    track('code_welcome');
    var close = function () { el.remove(); document.removeEventListener('keydown', onKey); };
    var onKey = function (e) { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    el.addEventListener('click', function (e) {
      if (e.target === el) { close(); return; }
      var b = e.target.closest('[data-cw]'); if (!b) return;
      var a = b.getAttribute('data-cw');
      if (a === 'close') close();
      else if (a === 'go' || a === 'mod') track('code_welcome_start');
      else if (a === 'add') {
        b.disabled = true; b.textContent = 'Adding…';
        addMods(missing.map(function (m) { return { code: m.code, title: m.title }; })).then(function () {
          track('code_welcome_add'); b.textContent = 'Added to your dashboard'; S.today = null; refreshStudy(true);
        }).catch(function () { b.disabled = false; b.textContent = 'Try again'; el.querySelector('[data-cw="msg"]').textContent = 'Couldn’t add them. Check your connection.'; });
      }
    });
    var f = el.querySelector('.btn.primary'); if (f) f.focus();
  }
  function toastPromo(t) {
    if (!t) return; document.querySelectorAll('.db-toast').forEach(function (o) { o.remove(); }); var el = document.createElement('div'); el.className = 'db-toast'; el.setAttribute('role', 'status'); el.textContent = t;
    document.body.appendChild(el); setTimeout(function () { el.classList.add('out'); setTimeout(function () { el.remove(); }, 400); }, 6000);
  }
  function pendingPromo() {
    try { var q = new URLSearchParams(location.search).get('code'); if (q) localStorage.setItem('unizy:promo', q.toUpperCase()); return localStorage.getItem('unizy:promo'); } catch (e) { return null; }
  }
  function logout() {
    token().then(function (t) { if (t) fetch(CFG.supabaseUrl + '/auth/v1/logout', { method: 'POST', headers: { apikey: CFG.anonKey, Authorization: 'Bearer ' + t } }).catch(function () {}); });
    try { localStorage.removeItem(SKEY); } catch (e) {}
    location.href = '/';
  }

  // ---------- start ----------
  function boot() {
    var s = getSession();
    if (!s || !s.access_token) { toLogin(); return; }
    themeUni(lsUni());
    if (window.UnizyWelcome) window.UnizyWelcome.prehide(s);
    $('db-menu').onclick = function () { $('db').classList.toggle('menu'); };
    token().then(function (t) {
      if (!t) { try { localStorage.removeItem(SKEY); } catch (e) {} toLogin(); return; }
      return Promise.all([
        rest('study_profile?select=uni,course,course_id,department,year').then(function (r) { S.profile = (r && r[0]) || null; themeUni((S.profile && S.profile.uni) || lsUni()); }).then(loadMods),
        loadPlan()
      ]).then(function () {
        // older accounts that already have modules skip set-up
        if (!S.profile && S.mods.length) S.profile = { course: null, year: null };
        show();
        refreshStudy();
        if (window.Marker && tabOf(location.pathname) === 'practice') window.Marker.render();
        rest('rpc/touch_activity', { method: 'POST', body: '{}' }).then(function (d) { if (d && d.excluded) { try { localStorage.setItem('unizy:notrack', '1'); } catch (e) {} S.anatAdmin = true; navAnatomy(); if (tabOf(location.pathname) === 'anatomy') renderAnatomy(); if (tabOf(location.pathname) === 'quiz') renderQuiz(); if (tabOf(location.pathname) === 'account') renderAccount(); } }).catch(function () {});
        rawRest('rpc/quiz_me', { method: 'POST', body: '{}' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) { if (d) Object.assign(S.quizBest || (S.quizBest = {}), d); }).catch(function () {});
        rawRest('rpc/anatomy_me', { method: 'POST', body: '{}' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
          if (!d) return; S.anatBest = d.best || {}; if (d.admin && !S.anatAdmin) { S.anatAdmin = true; navAnatomy(); if (tabOf(location.pathname) === 'anatomy') renderAnatomy(); }
        }).catch(function () {});
        if (window.UnizyWelcome) window.UnizyWelcome.check(rawRest, null, uid());
        var pc = pendingPromo(); if (pc) redeemPromo(pc, null);
        claimInvite();
      });
    }).catch(function (e) {
      if (e && e.message === 'signin') return;
      $('db-setup').innerHTML = '<div class="db-setup-in"><h1>Couldn’t load your dashboard</h1><p>' + esc(e && e.message || 'Check your connection and try again.') + '</p><button class="btn primary" onclick="location.reload()">Try again</button></div>';
      $('db').classList.add('setup');
      if (window.UnizyWelcome) window.UnizyWelcome.release();
    });
  }
  boot();
})();
