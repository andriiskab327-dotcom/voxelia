/* Voxelia MVP — anonymous action stats.
   Every event: what happened + a random visitor id + a random visit id. No email, name, password,
   card or wallet data is ever recorded. Events go to /api/track (Netlify) when the site is online,
   and a copy stays in this browser so stats.html also works when the site is opened from disk. */
// three.js r160's UMD build prints a one-time deprecation notice; keep the console clean (was inline in index.html)
(function () { const w = console.warn; console.warn = function (m) { if (typeof m === 'string' && m.indexOf('build/three') > -1) return; return w.apply(console, arguments); }; })();
(function (PP) {
  'use strict';
  const LOCAL_KEY = 'vx-events', LOCAL_MAX = 2000;
  const NAME_RE = /^[a-z_]{2,24}$/;
  const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode: skip */ } },
  };
  let vid = store.get('vx-vid');
  if (!vid) { vid = rid(); store.set('vx-vid', vid); }
  const sid = rid();
  const online = /^https?:$/.test(location.protocol) && !/^(localhost|127\.)/.test(location.hostname);

  // props: only short numbers / words (counts, prices, which button) — never personal data
  function clean(props) {
    const out = {};
    if (!props) return out;
    for (const [k, v] of Object.entries(props).slice(0, 4)) {
      if (!/^[a-z]{1,8}$/.test(k)) continue;
      if (typeof v === 'number' && isFinite(v)) out[k] = Math.round(v);
      else if (typeof v === 'string' && /^[a-z0-9_:-]{1,16}$/i.test(v)) out[k] = v;
    }
    return out;
  }

  PP.track = function (name, props) {
    if (!NAME_RE.test(name)) return;
    const ev = { n: name, t: Date.now(), v: vid, s: sid, p: clean(props) };
    try {
      const list = JSON.parse(store.get(LOCAL_KEY) || '[]');
      list.push(ev);
      store.set(LOCAL_KEY, JSON.stringify(list.slice(-LOCAL_MAX)));
    } catch { /* ignore */ }
    if (!online) return;
    const body = JSON.stringify({ n: ev.n, v: ev.v, s: ev.s, p: ev.p });
    try {
      if (navigator.sendBeacon) navigator.sendBeacon('/api/track', new Blob([body], { type: 'text/plain' }));
      else fetch('/api/track', { method: 'POST', body, keepalive: true, headers: { 'content-type': 'text/plain' } });
    } catch { /* stats must never break the site */ }
  };
  PP.vid = vid; // random id of this browser; linked to an account only after sign-in (see /api/me)
  PP.trackLocal = () => { try { return JSON.parse(store.get(LOCAL_KEY) || '[]'); } catch { return []; } };
})(window.PP = window.PP || {});
