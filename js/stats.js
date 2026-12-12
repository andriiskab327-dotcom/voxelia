/* Voxelia — stats page logic (stats.html) */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LABEL = {
    visit: 'Opened the site', sign_up: 'Signed up', log_in: 'Logged in', google_login: 'Signed in with Google', verify_sent: 'Got the email code', verified: 'Confirmed their email', delete_account: 'Deleted their account',
    open_claim: 'Opened Claim', open_market: 'Opened Market / My pixels', open_explore: 'Opened Explore', open_top: 'Opened Top brands', open_live: 'Opened Live', open_settings: 'Opened Settings', open_mine: 'Opened My pixels',
    done: 'Pressed Done', checkout: 'Saw the payment window', pay: 'Sent a purchase (test)', buy: 'Bought from market', bid: 'Placed a bid',
    list_sale: 'Listed for sale', list_auction: 'Started an auction', offer_sent: 'Sent an offer', offer_accept: 'Accepted an offer',
    islet: 'Picked a whole islet', split: 'Split a logo into pixels', join: 'Joined pixels', ignore_offers: 'Ignore offers switch',
  };
  window.VX_LABEL = LABEL;
  const FUNNEL = [['visit', 'Opened the site'], ['open_claim', 'Opened Claim'], ['done', 'Pressed Done'], ['checkout', 'Saw payment'], ['pay', 'Paid (test)']];
  let days = 7, timer = 0;

  const dayKey = (t) => new Date(t).toISOString().slice(0, 10);
  function rangeDays(n) { const out = []; for (let d = n - 1; d >= 0; d--) out.push(new Date(Date.now() - d * 864e5).toISOString().slice(0, 10)); return out; }

  async function load() {
    const online = /^https?:$/.test(location.protocol);
    if (online && window.VXStatsLoad) {
      const d = await window.VXStatsLoad(days);
      if (d && !d.error) { render(d.events, d.days, 'on'); return; }
    }
    const list = rangeDays(days), from = list[0];
    const ev = (PP.trackLocal ? PP.trackLocal() : []).filter((e) => dayKey(e.t) >= from).map((e) => ({ t: e.t, v: e.v, s: e.s, n: e.n, p: e.p || {}, cc: '--' }));
    render(ev, list, 'local');
  }

  function bars(el, rows, max) {
    el.innerHTML = rows.length ? rows.map(([label, n, sub]) => `<div class="bar"><span>${esc(label)}</span><span class="tr"><i style="width:${max ? Math.max(1.5, n / max * 100) : 0}%"></i></span><span class="n">${fmt(n)}${sub != null ? ` <small>${esc(sub)}</small>` : ''}</span></div>`).join('') : '<div class="empty">No data yet</div>';
  }

  function render(ev, dayList, mode) {
    const src = $('#src');
    src.className = 'src ' + mode;
    src.textContent = mode === 'on' ? 'Live · all visitors' : 'This browser only';
    $('#note').innerHTML = mode === 'on'
      ? 'Anonymous: every visitor is a random id. No emails, names, passwords, card or wallet data are recorded. Updates every minute.'
      : /^https?:$/.test(location.protocol)
        ? '<b>Sign in as an admin</b> (Admin section below) to see every visitor. Until then: only what happened in this browser.'
        : '<b>Opened from disk</b>: shows only what happened in this browser. Open the online address + <code>/stats.html</code> to see every visitor.';

    const by = (name) => ev.filter((e) => e.n === name);
    const uniq = (list) => new Set(list.map((e) => e.v)).size;
    const sum = (list, k) => list.reduce((t, e) => t + (+e.p?.[k] || 0), 0);
    const pays = by('pay'), buys = by('buy');
    const k = [
      [uniq(ev), 'visitors'], [new Set(ev.map((e) => e.s)).size, 'visits'], [uniq(by('sign_up')), 'sign-ups'],
      [uniq(by('done')), 'pressed Done'], [pays.length, 'test payments'], [sum(pays, 'px'), 'pixels bought'], ['$' + fmt(sum(pays, 'usd') + sum(buys, 'usd')), 'test revenue'],
    ];
    $('#kpis').innerHTML = k.map(([v, l]) => `<div class="kpi"><b>${typeof v === 'number' ? fmt(v) : v}</b><small>${l}</small></div>`).join('');

    // visitors per day
    const perDay = dayList.map((d) => [d, new Set(ev.filter((e) => dayKey(e.t) === d).map((e) => e.v)).size]);
    const mx = Math.max(1, ...perDay.map((x) => x[1]));
    $('#days').innerHTML = perDay.map(([d, n]) => `<div title="${d}: ${n} visitors"><em>${n || ''}</em><i style="height:${n / mx * 100}%"></i><span>${d.slice(5).replace('-', '.')}</span></div>`).join('');

    // funnel
    const base = uniq(by('visit')) || uniq(ev);
    bars($('#funnel'), FUNNEL.map(([n, l]) => { const u = uniq(by(n)); return [l, u, base ? Math.round(u / base * 100) + '%' : '']; }), base);

    // events
    const counts = {};
    ev.forEach((e) => { (counts[e.n] = counts[e.n] || { n: 0, v: new Set() }).n++; counts[e.n].v.add(e.v); });
    const rows = Object.entries(counts).sort((a, b) => b[1].n - a[1].n).map(([n, c]) => [LABEL[n] || n, c.n, c.v.size + ' ppl']);
    bars($('#events'), rows, Math.max(1, ...rows.map((r) => r[1])));

    // countries & devices (from the visit event)
    const visits = by('visit');
    const cc = {};
    visits.forEach((e) => { (cc[e.cc] = cc[e.cc] || new Set()).add(e.v); });
    const cr = Object.entries(cc).map(([c, s]) => [c === '--' ? 'Unknown' : c, s.size]).sort((a, b) => b[1] - a[1]).slice(0, 10);
    bars($('#countries'), cr, Math.max(1, ...cr.map((r) => r[1])));
    const dv = { Phone: new Set(), Computer: new Set() };
    visits.forEach((e) => dv[e.p?.mob ? 'Phone' : 'Computer'].add(e.v));
    const dr = Object.entries(dv).map(([k, s]) => [k, s.size]);
    bars($('#devices'), dr, Math.max(1, ...dr.map((r) => r[1])));

    // recent
    const rec = ev.slice(-80).reverse();
    $('#recent').innerHTML = rec.length ? rec.map((e) => `<tr><td class="muted">${new Date(e.t).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td><td>${esc(LABEL[e.n] || e.n)}</td><td class="muted">${esc(Object.entries(e.p || {}).map(([a, b]) => a === 'usd' ? '$' + b : b + ' ' + a).join(' · '))}</td><td class="muted">#${esc(String(e.v).slice(0, 5))}</td><td class="muted">${esc(e.cc === '--' ? '' : e.cc || '')}</td></tr>`).join('') : '<tr><td colspan="5" class="empty">No actions yet</td></tr>';
  }

  document.querySelectorAll('#range button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('#range button').forEach((x) => x.classList.toggle('on', x === b));
    days = +b.dataset.d; load();
  }));
  load();
  window.addEventListener('vx-admin-auth', load);
  timer = setInterval(() => { if (!document.hidden) load(); }, 60000);
})();
