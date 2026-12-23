// Unizy homepage story (everything after the try-it hero). Plain JS, no dependencies, so the same file runs
// inside the Next app and in a standalone test page.
//   STORY_TOP / STORY_END: the markup (server-rendered by the React wrappers in components/Story.jsx)
//   mountStory(root, { track, authed }): wires up the hero, university switching and the few scroll effects left.
// 28 Nov 2026: the pinned 3D booklet hero (which repeated the headline) and the zoom section were removed, and
// How it works and the gap section became plain sections, to make the page shorter, easier to read and lighter.

import { uniCopy, getUni, loadStats } from './unis.js';
import { TRY_HTML, mountTry } from './tryhero.js';

const A = uniCopy(''); // server-rendered copy (all universities); applyUni() swaps it in the browser
const u = (k, html) => `<span data-u="${k}">${html}</span>`;
const tagsHtml = (c) => c.tags.map((t) => `<span class="uz-tag">${t}</span>`).join('') + `<span class="uz-tag"><b>${c.more}</b> more</span>`;
const modsHtml = (c) => c.mods.map(([k, t]) => `<span><code>${k}</code>${t}</span>`).join('');
const mqHtml = (items) => items.map((x) => `<span>${x}</span>`).join('');
const courseHtml = (c) => c.course[1].map(([k, t, on]) => `<li${on ? ' class="on"' : ''}><code>${k}</code>${t}<span>${on ? '✓' : '+'}</span></li>`).join('');
const backList = (c) => c.back.map(([k, v]) => `<li>${k}<b>${v}</b></li>`).join('') + '<li>unizy.uk<b>✦</b></li>';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

// ---------- doodle pattern: formulas, ticks and grades instead of the jar site's leaves ----------
function pattern(color) {
  const items = [
    ['MR = MC', 20, 40, -8, 22], ['✓', 190, 30, 10, 30], ['2:1', 270, 80, -12, 26], ['§', 90, 120, 0, 34], ['ε', 330, 150, 6, 32],
    ['First', 150, 190, -6, 24], ['∂y/∂x', 20, 230, 8, 20], ['A*', 260, 250, -10, 26], ['?', 360, 40, 14, 30], ['✦', 110, 290, 0, 18],
    ['P(1+1/ε)', 200, 330, -5, 18], ['✓', 40, 340, -14, 26], ['70+', 330, 330, 8, 22],
  ];
  const t = items.map(([s, x, y, r, f]) => `<text x='${x}' y='${y}' transform='rotate(${r} ${x} ${y})' font-size='${f}'>${s}</text>`).join('');
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='400' height='380'><g fill='${color}' font-family='Georgia,serif' font-style='italic'>${t}</g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
const PAT_L = pattern('#F1DDA9');
const PAT_D = pattern('#17302A');
const pat = (light, speed = 0.15) => `<div class="uz-pat" data-pat="${speed}" data-light="${light ? 1 : 0}" style="background-image:${light ? PAT_L : PAT_D}" aria-hidden="true"></div>`;

const ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
const mega = (lines, cls = '', tag = 'h2') =>
  `<${tag} class="uz-mega ${cls}" data-echo><span class="main">${lines.map((l) => `<span class="ln"><span>${l}</span></span>`).join('')}</span></${tag}>`;

// ---------- section markup ----------
// How it works: a plain section (no pinned scroll). The three steps on the left, and on the right the same
// question answered and then marked, so the feedback is the example visitors see.
const SAMPLE_A = 'A monopolist maximises profit where MR = MC. Since MR = P(1 + 1/ε) and MC is positive, MR must be positive, so |ε| > 1. Demand is therefore elastic at the chosen output…';
const SPLIT = `
<section class="uz-split sp-static" id="how" aria-label="How it works">
  <div class="sp-stage">
    <div class="sp-left">
      <span class="uz-kick">How it works · three steps</span>
      <h2><span class="f">No guesswork.</span><span class="o">No waiting for</span><span class="f">results day.</span></h2>
      <div class="sp-steps">
        <div class="sp-step on"><span class="n">01</span><div><h3>Pick your course and modules</h3><p>Sign up and choose your course and year. Your modules sit in your dashboard, and ${u('anyOf', A.anyOf)} can be added.</p></div></div>
        <div class="sp-step on"><span class="n">02</span><div><h3>Answer an exam-style question</h3><p>Pick one written in your module’s style, or paste one from your own past paper. Timer on for exam conditions.</p></div></div>
        <div class="sp-step on"><span class="n">03</span><div><h3>See your class, and how to go up one</h3><p>Marked in about 20 seconds against ${u('bands', A.bands)} and your department’s criteria, with the 3 changes that would move you up a class.</p></div></div>
      </div>
    </div>
    <div class="sp-right">
      ${pat(false, 0.1)}
      <div class="sp-cards">
        <div class="sp-card">
          <div class="t"><span><span data-u="code">${A.book[0]}</span> · Q3</span><span class="sp-timer">⏱ 38:12 left</span></div>
          <h4>“Explain why a profit-maximising monopolist always produces on the elastic part of the demand curve.”</h4>
          <div class="sp-type">${SAMPLE_A}</div>
        </div>
        <div class="sp-card">
          <div class="t"><span>Marked · <span data-u="critShort">${A.critShort}</span></span><span>20 s</span></div>
          <div class="sp-res"><span class="cls">2:1</span><div><b>62–66</b><small>predicted mark range</small></div></div>
          <div class="sp-fix"><div>1. Derive MR = P(1 + 1/ε) before using it</div><div>2. Add the labelled diagram</div><div>3. Finish with the intuition</div></div>
        </div>
      </div>
    </div>
  </div>
</section>`;

const ICON_CHECK = '<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11"/><path d="m3.5 6 1.2 1.2L7 5M3.5 12l1.2 1.2L7 11M3.5 18l1.2 1.2L7 17"/></svg>';
const ICON_CHAT = '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/></svg>';
const ICON_UP = '<svg viewBox="0 0 24 24"><path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/></svg>';

const GAP_TEXT = 'At A-level you had past papers and *mark* *schemes.* @AT you get the papers, and *nothing* to check your answers against.';
const GAP = `
<section class="uz-gap gap-static" aria-label="The gap">
  ${pat(false, 0.08)}
  <div class="uz-wrap">
    <div class="gap-top">
    <p class="gap-banner" data-words>${GAP_TEXT.split(' ').map((w) => w === '@AT' ? `<span class="w" data-u="gapAt">${A.gapAt}</span>` : `<span class="w${w.startsWith('*') ? ' hi' : ''}">${w.replace(/\*/g, '')}</span>`).join(' ')}</p>

    </div>

    <div class="gap-why">
      <h2><span>Why the</span><br><span class="s">mark scheme<svg viewBox="0 0 300 30" preserveAspectRatio="none" aria-hidden="true"><path pathLength="1" d="M4 18 C 60 6, 120 26, 180 14 S 270 8, 296 16"/></svg></span><br><span>matters</span></h2>
      <span class="uz-serif">You should know what a First looks like before the exam, not after it.</span>
    </div>

    <div class="gap-cols" id="features">
      <div class="gcol" data-col>
        <span class="ic">${ICON_CHECK}</span><h3>Marked by<br>criterion</h3>
        <p>Your class on each of your department’s published criteria, not one vague score.</p>
        <div class="mini"><div class="r"><span class="ms-chip ch-21">2:1</span>Argument answers the question</div><div class="r"><span class="ms-chip ch-1">First</span>Evidence well-chosen</div><div class="r"><span class="ms-chip ch-22">2:2</span>Historiography not engaged</div></div>
      </div>
      <div class="gcol" data-col>
        <span class="ic">${ICON_CHAT}</span><h3 data-u="tutorH">${A.tutorH}</h3>
        <p>Ask why you lost marks and how to fix it, in your module’s own terms.</p>
        <div class="mini"><div class="bub me">How would that earn marks?</div><div class="bub tu">Label the compensated budget line, then sign each effect. That’s 2:2 to 2:1.</div></div>
      </div>
      <div class="gcol" data-col>
        <span class="ic">${ICON_UP}</span><h3>Watch your<br>marks climb</h3>
        <p>Every answer you’ve had marked is saved, with your marks over time.</p>
        <div class="mini"><svg class="ln" viewBox="0 0 300 70" aria-hidden="true"><path d="M0 16 H300" stroke="#B8862F" stroke-dasharray="4 5" fill="none"/><text x="2" y="11" font-size="10" fill="#8A5E1E" font-family="monospace">FIRST</text><path data-draw d="M4 62 L54 56 L104 47 L154 42 L204 31 L254 22 L296 12" pathLength="1" fill="none" stroke="#3E6B5C" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" /></svg></div>
      </div>
    </div>
  </div>
</section>`;

const mq = (key, html, cls, d) => `<div class="uz-mq ${cls}" style="--d:${d}s" aria-hidden="true"><div data-u="${key}">${html}${html}</div></div>`;

const NUMS = `
<section class="uz-nums" aria-label="Unizy in numbers">
  <div class="uz-wrap">
    <h2 class="nm-h" data-u="numsH">${A.numsH}</h2>
    <div class="nm-grid">
      ${A.nums.map(([v, t], i) => `<div class="nm"><b data-count="${v}" data-n="${i}">${Number(v).toLocaleString('en-GB')}</b><span data-u="nums${i}">${t}</span></div>`).join('')}
    </div>
  </div>
  ${mq('mods', modsHtml(A), 'mq-a', 60)}
  ${mq('mq', mqHtml(A.mq), 'mq-b rev', 34)}
</section>`;

// The page is split round the plans (Dec 2026): the try-it hero, then what it costs (nothing) straight away so visitors see what
// an account gets them, then How it works, the gap and the numbers. STORY_TOP (all three) is kept for the test page.
export const STORY_HERO = `<div class="uz" data-uz>${TRY_HTML}</div>`;
export const STORY_MID = `<div class="uz" data-uz>${SPLIT}${GAP}${NUMS}</div>`;
export const STORY_TOP = `<div class="uz" data-uz>${TRY_HTML}${SPLIT}${GAP}${NUMS}</div>`;

export const STORY_END = `<div class="uz" data-uz>
<section class="uz-final" data-final aria-label="Get started">
  ${pat(true, 0.1)}
  <div class="fn-float" data-speed="-0.25" data-rot="-10" style="left:6%;top:16%"><div class="uz-stk"><div>Free<br>to start<small>NO CARD</small></div></div></div>
  <div class="fn-float" data-speed="0.2" data-rot="8" style="right:7%;top:58%"><div class="uz-stk" style="background:var(--gold-b)"><div>First<small>70+</small></div></div></div>
  <div class="fn-float" data-speed="0.32" data-rot="-5" style="right:14%;top:12%"><div class="gf hand" style="font-size:20px">“so THAT’S what a First looks like”</div></div>
  <div class="uz-wrap">
    ${mega(['Let’s get', 'marking.'])}
    <p class="sub">Free to start. No card needed. Your first answer marked in about 20 seconds.</p>
    <div class="row">
      <a href="#try" class="uz-btn uz-btn-gold" data-track="lp_final_signup" data-auth-href="/dashboard" data-auth-text="Practise in my dashboard"><span>Mark one answer free, no sign-up</span>${ARROW}</a>
      <a href="/mark" class="uz-btn uz-btn-line">Find your module</a>
    </div>
  </div>
</section></div>`;

// Swap every university-specific line, figure, module and doodle colour in place ('' = all universities).
export function applyUni(root, id) {
  if (!root) return;
  const c = uniCopy(id);
  const set = (k, html) => root.querySelectorAll(`[data-u="${k}"]`).forEach((el) => { if (el.innerHTML !== html) el.innerHTML = html; });
  set('book', c.book[0] + ' · ' + c.book[1]); set('code', c.book[0]);
  set('backH', c.backH); set('back', backList(c)); set('crit', c.crit); set('critShort', c.critShort);
  set('kick', c.kick); set('modulesLine', c.modulesLine); set('tags', tagsHtml(c)); set('bands', c.bands); set('corner', c.corner);
  set('anyOf', c.anyOf); set('course', c.course[0]); set('courseMods', courseHtml(c));
  set('gapAt', c.gapAt); set('tutor', c.tutor); set('tutorH', c.tutorH); set('numsH', c.numsH);
  c.nums.forEach(([v, t], i) => {
    set('nums' + i, t);
    root.querySelectorAll(`[data-n="${i}"]`).forEach((b) => { b.dataset.count = v; if (!b.dataset.running) b.textContent = Number(v).toLocaleString('en-GB'); });
  });
  set('mods', modsHtml(c) + modsHtml(c)); set('mq', mqHtml(c.mq) + mqHtml(c.mq));
  const L = pattern(c.pat[0]), D = pattern(c.pat[1]);
  root.querySelectorAll('[data-pat]').forEach((el) => { el.style.backgroundImage = el.dataset.light === '1' ? L : D; });
}

export function mountStory(root, opts = {}) {
  if (!root) return () => {};
  const track = opts.track || (() => {});
  // the simple version (html.lite, lib/boot.js) counts as reduced motion: nothing moves on its own
  const isLite = () => document.documentElement.classList.contains('lite');
  let reduce = (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches) || isLite();
  const $$ = (s, el = root) => Array.from(el.querySelectorAll(s));
  const offs = [];
  const on = (el, ev, fn, o) => { el.addEventListener(ev, fn, o); offs.push(() => el.removeEventListener(ev, fn, o)); };

  // signed-in visitors: CTAs go to the dashboard
  if (opts.authed) $$('[data-auth-href]').forEach((a) => { a.href = a.dataset.authHref; const s = a.querySelector('span'); if (s) s.textContent = a.dataset.authText; });
  $$('[data-track]').forEach((a) => on(a, 'click', () => track(a.dataset.track)));

  // the try-it hero at the top: a real question, answer box, sample marked answer and module search
  const unTry = mountTry(root, { track, authed: !!opts.authed, sbUrl: opts.sbUrl, sbKey: opts.sbKey });
  offs.push(unTry);

  // the university picked in the intro or in the tabs: its copy, modules and figures
  applyUni(root, getUni());
  on(window, 'unizy:uni', (e) => applyUni(root, e.detail || ''));
  if (opts.sbUrl) loadStats(opts.sbUrl, opts.sbKey).then((ok) => { if (ok) applyUni(root, getUni()); });
  // live number of modules with a full practice pack (falls back to the figure in the markup)
  if (opts.sbUrl && $$('[data-packs]').length) {
    fetch(opts.sbUrl + '/rest/v1/rpc/public_pack_count', { method: 'POST', headers: { apikey: opts.sbKey, 'Content-Type': 'application/json' }, body: '{}' })
      .then((r) => (r.ok ? r.json() : null))
      .then((n) => { if (+n > 0) $$('[data-packs]').forEach((el) => { el.textContent = Number(n).toLocaleString('en-GB'); }); })
      .catch(() => {});
  }

  // echo layers behind each big headline (the stacked outline copies)
  $$('[data-echo]').forEach((h) => {
    if (h.querySelector('.uz-echo')) return;
    const main = h.querySelector('.main');
    ['e2', 'e1'].forEach((c) => {
      const e = main.cloneNode(true);
      e.className = 'uz-echo ' + c;
      e.setAttribute('aria-hidden', 'true');
      h.insertBefore(e, main);
    });
  });

  const fit = () => {
    $$('.uz-mega').forEach((h) => {
      h.style.fontSize = '';
      const main = h.querySelector('.main');
      const wrap = h.closest('.uz-wrap');
      const avail = (wrap ? wrap.clientWidth - 10 : innerWidth * 0.92);
      let max = 0;
      main.querySelectorAll('.ln > span').forEach((s) => { max = Math.max(max, s.offsetWidth); });
      if (max > avail) h.style.fontSize = (parseFloat(getComputedStyle(h).fontSize) * avail / max).toFixed(1) + 'px';
    });
  };
  fit();
  on(window, 'resize', fit);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);

  // counters: count up once, the first time each figure comes into view
  const counted = new WeakSet();
  const io = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver((ents) => {
    ents.forEach((en) => {
      if (!en.isIntersecting || counted.has(en.target)) return;
      counted.add(en.target);
      const el = en.target, t0 = performance.now(), dur = +el.dataset.count > 100 ? 1800 : 1100;
      if (reduce) { el.textContent = (+el.dataset.count).toLocaleString('en-GB'); return; }
      el.dataset.running = 1;
      const step = (now) => {
        const k = clamp((now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
        el.textContent = Math.round(+el.dataset.count * e).toLocaleString('en-GB');
        if (k < 1) requestAnimationFrame(step); else delete el.dataset.running;
      };
      el.textContent = '0';
      requestAnimationFrame(step);
    });
  }, { threshold: 0.6 }) : null;
  if (io) $$('[data-count]').forEach((el) => io.observe(el));

  // what still moves with the scroll: the closing headline rising in, the stickers drifting past it and the
  // doodle pattern. Positions are measured once (and again on resize), so a frame never forces a layout.
  const fin = root.querySelector('[data-final]');
  const F = fin && { sec: fin, lines: $$('.ln > span', fin), e1: fin.querySelector('.uz-echo.e1'), e2: fin.querySelector('.uz-echo.e2') };
  const floats = $$('[data-speed]').map((el) => ({ el, sp: +el.dataset.speed, rot: +(el.dataset.rot || 0), sec: el.closest('section'), ph: Math.random() * 6 }));
  const pats = $$('[data-pat]').map((el) => ({ el, sp: +el.dataset.pat, sec: el.closest('section') }));
  const watched = [...new Set([F && F.sec, ...floats.map((f) => f.sec), ...pats.map((pt) => pt.sec)].filter(Boolean))];
  const geo = new Map();
  let dirty = true;
  const remeasure = () => { dirty = true; };
  const pageTop = (el) => { let y = 0; for (let e = el; e; e = e.offsetParent) y += e.offsetTop; return y; };
  on(window, 'resize', remeasure);
  on(window, 'unizy:uni', remeasure);
  on(window, 'load', remeasure);
  on(window, 'smg:intro-end', remeasure);
  on(window, 'unizy:lite', () => { reduce = true; remeasure(); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(remeasure);
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(remeasure);
    ro.observe(document.documentElement); ro.observe(root);
    offs.push(() => ro.disconnect());
  }
  const rect = (el) => { const [top, h] = geo.get(el) || [0, 0]; const t = top - scrollY; return { top: t, height: h, bottom: t + h }; };
  const near = (r) => r.height > 0 && r.bottom > -innerHeight * 0.2 && r.top < innerHeight * 1.2;

  let raf = 0, lastY = scrollY, vel = 0, lastSkew = 0, lastSy = -1, lastW = -1;
  const megas = $$('.uz-mega');
  const html = document.documentElement;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    // nothing to do while the 3D intro covers the page (it is not painted then, see globals.css)
    if (html.classList.contains('intro-live') && !html.classList.contains('intro-out')) return;
    if (dirty) { dirty = false; lastSy = -1; watched.forEach((el) => geo.set(el, [pageTop(el), el.offsetHeight || 0])); }
    // with reduced motion nothing moves on its own, so only a scroll or a resize gives a frame work to do
    if (reduce && scrollY === lastSy && innerWidth === lastW) return;
    lastSy = scrollY; lastW = innerWidth;
    const t = now / 1000;
    vel = lerp(vel, scrollY - lastY, 0.18);
    lastY = scrollY;
    const skew = reduce ? 0 : Math.round(clamp(-vel * 0.06, -5, 5) * 10) / 10;
    if (skew !== lastSkew) { lastSkew = skew; const v = skew.toFixed(1) + 'deg'; megas.forEach((m) => m.style.setProperty('--skew', v)); }

    if (F) {
      const r = rect(F.sec);
      if (near(r)) {
        const e0 = clamp((innerHeight - r.top) / (innerHeight * 0.8));
        const n = F.lines.length / 3; // the headline and its two outline copies
        F.lines.forEach((s, i) => {
          const li = i % n;
          const e = reduce ? 1 : ss(0.15 + li * 0.12, 0.65 + li * 0.12, e0);
          s.style.transform = `translate3d(0,${((1 - e) * 112).toFixed(2)}%,0) rotate(${((1 - e) * 5).toFixed(2)}deg)`;
        });
        const spread = (reduce ? 0 : 1 - ss(0.3, 1, e0)) + Math.abs(vel) * 0.006 + (reduce ? 0 : Math.sin(t * 1.2) * 0.04 + 0.04);
        if (F.e1) F.e1.style.transform = `translate3d(0,${(0.08 + spread * 0.4).toFixed(3)}em,0)`;
        if (F.e2) F.e2.style.transform = `translate3d(0,${(0.16 + spread * 0.8).toFixed(3)}em,0)`;
      }
    }

    if (!reduce) {
      floats.forEach((f) => {
        if (!f.sec) return;
        const r = rect(f.sec);
        if (!near(r)) return;
        const off = r.top + r.height / 2 - innerHeight / 2;
        f.el.style.transform = `translate3d(${(Math.sin(t * 0.5 + f.ph) * 10).toFixed(1)}px,${(off * f.sp + Math.sin(t * 0.8 + f.ph) * 8).toFixed(1)}px,0) rotate(${(f.rot + Math.sin(t * 0.6 + f.ph) * 3).toFixed(2)}deg)`;
      });
      const wrap = (v, n) => ((v % n) + n) % n;
      pats.forEach((pt) => {
        if (!pt.sec) return;
        const r = rect(pt.sec);
        if (!near(r)) return;
        // the layer is one tile (400 x 380) bigger on each side, so wrapping the offset never shows an edge
        pt.el.style.transform = `translate3d(${(wrap(Math.sin(t * 0.12) * 30, 400) - 400).toFixed(1)}px,${(wrap(r.top * pt.sp - t * 8, 380) - 380).toFixed(1)}px,0)`;
      });
    }
  }
  raf = requestAnimationFrame(frame);

  return () => {
    cancelAnimationFrame(raf);
    if (io) io.disconnect();
    offs.forEach((f) => f());
  };
}
