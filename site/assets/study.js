/* Shared study maths for the marker (mark.js) and the dashboard (dashboard.js):
   topic mastery from marked answers and quick-recall results, flashcard scheduling, exam countdowns. */
(function () {
  'use strict';
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function mid(r) { return r && r.mark_low != null ? (r.mark_low + r.mark_high) / 2 : null; }
  function todayStr(d) { d = d || new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function addDays(n) { var d = new Date(); d.setDate(d.getDate() + n); return todayStr(d); }

  // Which topic an attempt belongs to: its own topic_pos, or its question's.
  function topicOf(a, qById) { return a.topic_pos != null ? a.topic_pos : (a.question_id && qById[a.question_id] ? qById[a.question_id].topic_pos : null); }

  /* Mastery of one topic, 0-100.
     - Quick recall (Foundation): share of the topic's recall questions whose latest answer was "Got it".
     - Marked answers: the best of the last 5 in the topic, 40 marks = 0 and 70 = full. Exam-style answers count up to 85%;
       reaching 100% needs a First on a First-class stretch question.
     - Recall is a quarter of the score once there are marked answers; on its own it can reach 30%.
     - Fades by 15% if the topic hasn't been touched for 4 weeks. */
  function topicMastery(pos, d) {
    var qs = d.questions || [], qById = d.qById || index(qs);
    // medicine / dentistry topics: single best answer and very short answer questions, marked instantly. Mastery is the
    // share of the topic's questions whose latest answer was right (fading the same way when left for 4 weeks).
    var iq = qs.filter(function (q) { return q.topic_pos === pos && (q.kind === 'sba' || q.kind === 'vsa'); });
    if (iq.length) {
      var lt = {}, lst = 0;
      (d.recalls || []).forEach(function (r) {
        if (!r.question_id || !qById[r.question_id] || qById[r.question_id].topic_pos !== pos) return;
        var tt = Date.parse(r.created_at) || 0;
        if (!lt[r.question_id] || lt[r.question_id].t < tt) lt[r.question_id] = { t: tt, got: r.got };
        lst = Math.max(lst, tt);
      });
      var done = iq.filter(function (q) { return lt[q.id]; }).length;
      if (!done) return { pct: 0, started: false, marked: 0, recallDone: 0, recallTotal: iq.length, best: null };
      var share = iq.filter(function (q) { return lt[q.id] && lt[q.id].got; }).length / iq.length;
      if (lst && Date.now() - lst > 28 * 864e5) share *= 0.85;
      return { pct: Math.round(share * 100), started: true, marked: 0, recallDone: done, recallTotal: iq.length, best: null, last: lst };
    }
    var fq = qs.filter(function (q) { return q.tier === 'foundation' && q.topic_pos === pos; });
    var latest = {}, last = 0;
    (d.recalls || []).forEach(function (r) {
      if (r.topic_pos !== pos && !(r.question_id && qById[r.question_id] && qById[r.question_id].topic_pos === pos)) return;
      var t = Date.parse(r.created_at) || 0;
      if (!latest[r.question_id] || latest[r.question_id].t < t) latest[r.question_id] = { t: t, got: r.got };
      last = Math.max(last, t);
    });
    var recallDone = fq.filter(function (q) { return latest[q.id]; }).length;
    var recall = fq.length && recallDone ? fq.filter(function (q) { return latest[q.id] && latest[q.id].got; }).length / fq.length : null;
    var atts = (d.attempts || []).filter(function (a) { return topicOf(a, qById) === pos && mid(a.result) != null; })
      .sort(function (a, b) { return Date.parse(b.created_at) - Date.parse(a.created_at); });
    var marked = null, best = null;
    atts.slice(0, 5).forEach(function (a) {
      var m = mid(a.result), sc = clamp((m - 40) / 30, 0, 1);
      if (a.tier !== 'first') sc = Math.min(sc, 0.85);
      if (marked == null || sc > marked) marked = sc;
      if (best == null || m > best) best = m;
    });
    if (atts[0]) last = Math.max(last, Date.parse(atts[0].created_at) || 0);
    if (marked == null && recall == null) return { pct: 0, started: false, marked: 0, recallDone: recallDone, recallTotal: fq.length, best: null };
    var m = marked == null ? 0.3 * recall : recall == null ? marked : 0.25 * recall + 0.75 * marked;
    if (last && Date.now() - last > 28 * 864e5) m *= 0.85;
    return { pct: Math.round(m * 100), started: true, marked: atts.length, recallDone: recallDone, recallTotal: fq.length, best: best, last: last };
  }
  function index(qs) { var o = {}; (qs || []).forEach(function (q) { o[q.id] = q; }); return o; }
  function moduleMastery(topics, d) {
    if (!topics || !topics.length) return null;
    d.qById = d.qById || index(d.questions);
    var per = topics.map(function (t) { return topicMastery(t.position, d); });
    return { pct: Math.round(per.reduce(function (s, x) { return s + x.pct; }, 0) / per.length), started: per.filter(function (x) { return x.started; }).length, total: per.length, per: per };
  }

  // Flashcard scheduling (a light SM-2): again = tomorrow, good = 1, 3, then interval x ease, easy = a longer jump.
  function schedule(card, grade) {
    var c = { interval_days: card.interval_days || 0, ease: card.ease || 2.5, reps: card.reps || 0 };
    if (grade === 'again') { c.reps = 0; c.interval_days = 1; c.ease = Math.max(1.3, c.ease - 0.2); }
    else if (grade === 'good') { c.interval_days = c.reps === 0 ? 1 : c.reps === 1 ? 3 : Math.round(Math.max(1, c.interval_days) * c.ease); c.reps++; }
    else { c.interval_days = c.reps === 0 ? 3 : Math.round(Math.max(1, c.interval_days) * c.ease * 1.3) + 1; c.ease = Math.min(3.2, c.ease + 0.15); c.reps++; }
    c.interval_days = Math.min(c.interval_days, 120);
    c.due = addDays(c.interval_days);
    return c;
  }

  function daysUntil(date) {
    if (!date) return null;
    var p = String(date).split('-'), d = new Date(+p[0], +p[1] - 1, +p[2]), t = new Date(); t.setHours(0, 0, 0, 0);
    return Math.round((d - t) / 864e5);
  }
  function countdown(date) {
    var n = daysUntil(date);
    if (n == null) return '';
    return n < 0 ? 'Exam done' : n === 0 ? 'Exam today' : n === 1 ? 'Exam tomorrow' : n + ' days to go';
  }
  var RAG = { r: 'Not confident', a: 'Getting there', g: 'Confident' };
  /* One red/amber/green status per topic, used for the sidebar dots and the global R/A/G filter:
     from practice results once the topic is started (under 40% weak, under 70% medium, else mastered),
     otherwise from the student's own rating; '' if neither. */
  function ragStatus(ms, rating) {
    if (ms && ms.started) return ms.pct < 40 ? 'r' : ms.pct < 70 ? 'a' : 'g';
    return rating === 'r' || rating === 'a' || rating === 'g' ? rating : '';
  }
  var RAGF = { r: 'Weak', a: 'Medium', g: 'Mastered' };

  /* Daily progress (Dec 2026, from student feedback): how a student did on one module on each of the last n days, 0-100.
     Quick recall and multiple-choice answers count as the share they got right; marked answers as their mark (the middle
     of the range). A day with both is the average of the two, so one essay isn't drowned out by twenty quick questions.
     UK days. Returns oldest first: { day: 'YYYY-MM-DD', dow: 'M', pct: 0-100 or null, tries, got, marked, mark }. */
  function ukDay(t) {
    var d = t instanceof Date ? t : new Date(t);
    try { return d.toLocaleDateString('en-CA', { timeZone: 'Europe/London' }); } catch (e) { return todayStr(d); }
  }
  function avg(a) { return a.reduce(function (s, v) { return s + v; }, 0) / a.length; }
  function daily(recalls, attempts, n) {
    n = n || 14;
    var by = {}, get = function (k) { return by[k] || (by[k] = { got: 0, tries: 0, marks: [] }); };
    (recalls || []).forEach(function (r) { if (!r || !r.created_at) return; var x = get(ukDay(r.created_at)); x.tries++; if (r.got) x.got++; });
    (attempts || []).forEach(function (a) { var m = a && mid(a.result); if (m == null || isNaN(m) || !a.created_at) return; get(ukDay(a.created_at)).marks.push(m); });
    var t = ukDay(new Date()).split('-'), out = [];
    for (var i = n - 1; i >= 0; i--) {
      var noon = new Date(Date.UTC(+t[0], +t[1] - 1, +t[2] - i, 12)), k = noon.toISOString().slice(0, 10), x = by[k], parts = [];
      if (x && x.tries) parts.push(100 * x.got / x.tries);
      if (x && x.marks.length) parts.push(avg(x.marks));
      out.push({ day: k, dow: 'SMTWTFS'.charAt(noon.getUTCDay()), date: noon, pct: parts.length ? Math.round(avg(parts)) : null,
        tries: x ? x.tries : 0, got: x ? x.got : 0, marked: x ? x.marks.length : 0, mark: x && x.marks.length ? Math.round(avg(x.marks)) : null });
    }
    return out;
  }

  window.UnizyStudy = { topicMastery: topicMastery, moduleMastery: moduleMastery, index: index, topicOf: topicOf, schedule: schedule, daysUntil: daysUntil, countdown: countdown, today: todayStr, mid: mid, RAG: RAG, ragStatus: ragStatus, RAGF: RAGF, daily: daily, ukDay: ukDay };
})();
