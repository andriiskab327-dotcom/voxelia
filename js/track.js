/* Voxelia MVP — anonymous action stats.
   Every event: what happened + a random visitor id + a random visit id. No email, name, password,
   card or wallet data is ever recorded. Events go to Cloud Firestore (collection "events", in batches of up
   to 40 per write, sent every few seconds and when the tab is hidden) when the site is online,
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
  // rough country from the time zone (no IP lookup, nothing personal)
  const TZ_CC = { Kyiv: 'UA', Kiev: 'UA', Uzhgorod: 'UA', Zaporozhye: 'UA', Simferopol: 'UA', Warsaw: 'PL', Berlin: 'DE', London: 'GB', Paris: 'FR', Madrid: 'ES', Rome: 'IT', Amsterdam: 'NL', Brussels: 'BE', Vienna: 'AT', Prague: 'CZ', Bratislava: 'SK', Budapest: 'HU', Bucharest: 'RO', Chisinau: 'MD', Vilnius: 'LT', Riga: 'LV', Tallinn: 'EE', Helsinki: 'FI', Stockholm: 'SE', Oslo: 'NO', Copenhagen: 'DK', Dublin: 'IE', Lisbon: 'PT', Zurich: 'CH', Istanbul: 'TR', Athens: 'GR', Sofia: 'BG', Belgrade: 'RS', Zagreb: 'HR', Minsk: 'BY', Moscow: 'RU', Tbilisi: 'GE', New_York: 'US', Chicago: 'US', Denver: 'US', Los_Angeles: 'US', Phoenix: 'US', Toronto: 'CA', Vancouver: 'CA', Mexico_City: 'MX', Sao_Paulo: 'BR', Buenos_Aires: 'AR', Dubai: 'AE', Tel_Aviv: 'IL', Jerusalem: 'IL', Kolkata: 'IN', Calcutta: 'IN', Singapore: 'SG', Tokyo: 'JP', Seoul: 'KR', Shanghai: 'CN', Hong_Kong: 'HK', Sydney: 'AU', Melbourne: 'AU', Auckland: 'NZ' };
  let cc = '--';
  try { const z = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; cc = TZ_CC[z.split('/').pop()] || '--'; } catch { /* keep -- */ }
  // batches to Firestore (REST: works on page close too, thanks to keepalive)
  let queue = [], flushT = 0;
  const fsVal = (v) => (typeof v === 'number' ? { integerValue: String(Math.round(v)) } : { stringValue: String(v) });
  function flush() {
    clearTimeout(flushT); flushT = 0;
    const cfg = window.VX_FIREBASE;
    if (!queue.length || !cfg || !cfg.apiKey || !cfg.projectId) return;
    const ev = queue.splice(0, 40);
    const doc = { fields: {
      v: { stringValue: vid }, s: { stringValue: sid }, cc: { stringValue: cc }, t: { integerValue: String(ev[0].t) },
      ev: { arrayValue: { values: ev.map((e) => ({ mapValue: { fields: {
        n: { stringValue: e.n }, t: { integerValue: String(e.t) },
        p: { mapValue: { fields: Object.fromEntries(Object.entries(e.p).map(([k, x]) => [k, fsVal(x)])) } },
      } } })) } },
    } };
    try {
      fetch(`https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/(default)/documents/events?key=${cfg.apiKey}`,
        { method: 'POST', body: JSON.stringify(doc), keepalive: true, headers: { 'content-type': 'application/json' } }).catch(() => {});
    } catch { /* stats must never break the site */ }
    if (queue.length) flush();
  }
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  addEventListener('pagehide', flush);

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
    queue.push({ n: ev.n, t: ev.t, p: ev.p });
    if (queue.length >= 40) flush();
    else if (!flushT) flushT = setTimeout(flush, 8000);
  };
  PP.vid = vid; // random id of this browser; linked to an account only after sign-in (see /api/me)
  PP.trackLocal = () => { try { return JSON.parse(store.get(LOCAL_KEY) || '[]'); } catch { return []; } };
})(window.PP = window.PP || {});
