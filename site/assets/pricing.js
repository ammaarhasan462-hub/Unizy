/* Unizy "It's free" page (/pricing): signed-in students see what they have left today. Nothing is sold here. */
(function () {
  'use strict';
  var CFG = window.UNIZY_CONFIG, SKEY = 'unizy.session', cur = document.getElementById('current');
  function session() { try { return JSON.parse(localStorage.getItem(SKEY) || 'null'); } catch (e) { return null; } }
  function headers(t) { var h = { apikey: CFG.anonKey, 'Content-Type': 'application/json' }; if (t) h.Authorization = 'Bearer ' + t; return h; }
  function fresh() {
    var s = session();
    if (!s || !s.refresh_token) return Promise.resolve(null);
    if ((s.expires_at || 0) - 60 > Date.now() / 1000) return Promise.resolve(s);
    return fetch(CFG.supabaseUrl + '/auth/v1/token?grant_type=refresh_token', { method: 'POST', headers: headers(), body: JSON.stringify({ refresh_token: s.refresh_token }) })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (b) {
        if (!b || !b.access_token) return null;
        var ns = Object.assign({}, s, { access_token: b.access_token, refresh_token: b.refresh_token, expires_at: b.expires_at || Math.floor(Date.now() / 1000) + (b.expires_in || 3600) });
        try { localStorage.setItem(SKEY, JSON.stringify(ns)); } catch (e) {}
        return ns;
      }).catch(function () { return s; });
  }
  function day(iso) { return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }); }
  fresh().then(function (s) {
    if (!s) return;
    var f = document.getElementById('free-cta'), b = document.getElementById('boost-cta');
    if (f) { f.href = '/dashboard'; f.textContent = 'Open my dashboard'; }
    if (b) b.href = '/dashboard/account';
    return fetch(CFG.supabaseUrl + '/rest/v1/rpc/my_plan', { method: 'POST', headers: headers(s.access_token), body: '{}' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !cur) return;
        cur.textContent = d.tier === 'pro' ? 'You have Boost until ' + day(d.until) + '.'
          : 'Today you have ' + d.assessLeft + ' of ' + d.assessPerDay + ' marked answers and ' + d.actionsLeft + ' of ' + d.actionsPerDay + ' tutor questions left.';
        cur.hidden = false;
      });
  }).catch(function () {});
})();
