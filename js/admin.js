/* Voxelia — admin part of stats.html.
   Sign in with Google (an account listed in Netlify env VX_ADMINS) → purchase requests (approve / reject),
   accounts with their emails (delete: pixels become free, pictures are deleted), owned pixels.
   Data: Cloud Firestore through js/fsapi.js; what an admin may do is enforced by firebase/firestore.rules.
   Click stats (top of the page) are also read from Firestore — only for a signed-in admin. */
import { makeApi } from './fsapi.js';
const V = '13.4.0';
const cfg = window.VX_FIREBASE;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const when = (t) => (t ? new Date(t).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const err = (m) => { const e = $('#aErr'); e.textContent = m || ''; e.hidden = !m; };

if (!cfg || !cfg.apiKey || !/^https?:$/.test(location.protocol)) {
  $('#aIn').hidden = true;
  $('#aWho').textContent = 'Admin works on the live site only.';
} else {
  const app = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
  const A = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`);
  // a separate Firebase app name = a separate sign-in: the admin login never mixes with the account used on the main site
  const fbApp = app.initializeApp(cfg, 'voxelia-admin');
  const auth = A.getAuth(fbApp);
  const call = await makeApi(fbApp, auth);
  // stats.js asks for the numbers through this (admins only)
  window.VXStatsLoad = (days) => (auth.currentUser ? call('/api/stats?days=' + days) : Promise.resolve({ error: 'Sign in as an admin to see the stats.' }));
  const google = new A.GoogleAuthProvider();
  google.setCustomParameters({ prompt: 'select_account' });

  const api = (method, body) => call('/api/admin', { method, body });
  async function picture(id) {
    const imgs = await call(`/api/world?img=${encodeURIComponent(id)}&n=0`);
    return Array.isArray(imgs) ? imgs[0] : null;
  }

  let data = null, timer = null;
  async function load() {
    const r = await api('GET');
    if (r.error) { err(r.error === 'Admins only' ? 'This Google account is not an admin.' : r.error); $('#aBody').hidden = true; return; }
    err(''); data = r; $('#aBody').hidden = false; render();
  }
  function render() {
    $('#aReqN').textContent = data.reqs.length;
    $('#aUserN').textContent = data.users.length;
    $('#aLotN').textContent = data.lots.length;
    $('#aAdmN').textContent = data.admins.length + (data.props.length ? ` +${data.props.length}` : '');
    $('#aAdmins').innerHTML = data.admins.map((a) => `<tr data-email="${esc(a.email)}"><td>${esc(a.email)}${a.email === data.me ? ' <span class="who">(you)</span>' : ''}</td><td>${esc(a.name)}</td><td><span class="pill adm">${a.founder ? 'Main admin' : 'Admin'}</span></td><td>${a.founder ? '<span class="who">can\'t be removed</span>' : esc(a.by || '')}${!a.founder && data.iAmFounder ? ' <button class="btn bad sm" data-a="rmadm">Remove admin</button>' : ''}</td></tr>`).join('');
    $('#aProps').innerHTML = data.props.length ? data.props.map((p) => `<tr data-pid="${esc(p.id)}"><td>${esc(p.email)}</td><td>${esc(p.name)}</td><td>${esc(p.by)}</td>
      <td>${p.yes.length} of ${data.adminCount}</td>
      <td><div class="act">${p.mine ? '<span class="who">you approved</span>' : '<button class="btn ok sm" data-a="vyes">Approve</button>'}<button class="btn bad sm" data-a="vno">Decline</button></div></td></tr>`).join('')
      : '<tr><td colspan="5" class="empty">Nothing waiting.</td></tr>';
    $('#aReqs').innerHTML = data.reqs.length ? data.reqs.map((q) => `<tr data-id="${esc(q.id)}">
      <td><img class="pv" alt="" data-img="${esc(q.id)}"></td>
      <td><button class="a-link" data-person="${esc(q.uid)}">${esc(q.email)}</button><br><span class="who">${esc(q.owner)}</span></td>
      <td>${esc(q.brand && q.brand.name)}${q.brand && q.brand.realUrl ? `<br><span class="who">${esc(q.brand.url)}</span>` : ''}</td>
      <td class="r">${fmt(q.px)}</td><td class="r">$${fmt(q.usd)}</td><td>${when(q.created)}</td>
      <td><div class="act"><button class="btn ok sm" data-a="approve">Approve</button><button class="btn bad sm" data-a="reject">Reject</button></div></td></tr>`).join('')
      : '<tr><td colspan="7" class="empty">No purchases waiting.</td></tr>';
    $$('#aReqs img[data-img]').forEach(async (im) => { const src = await picture(im.dataset.img); if (src) im.src = src; });
    $('#aUsers').innerHTML = data.users.length ? data.users.map((u) => `<tr data-uid="${esc(u.uid)}">
      <td><button class="a-link" data-person="${esc(u.uid)}">${esc(u.email)}</button></td><td>${esc(u.name)}</td><td>${u.provider === 'google.com' ? 'Google' : 'Email'}</td>
      <td><span class="pill ${u.verified ? 'yes' : 'no'}">${u.verified ? 'yes' : 'no'}</span></td>
      <td class="r">${fmt(u.px)}</td><td class="r">${fmt(u.reqs)}</td><td>${when(u.created)}</td>
      <td><div class="act">${u.uid === auth.currentUser.uid ? '<span class="who">you</span>' : u.admin ? '<span class="pill adm">admin</span>' : '<button class="btn bad sm" data-a="del">Delete</button>'}</div></td></tr>`).join('')
      : '<tr><td colspan="8" class="empty">No accounts yet.</td></tr>';
    $('#aFbNote').textContent = data.firebaseDelete ? 'Delete removes the account, its pixels, pictures and the login itself.'
      : 'Delete removes the account, its pixels and pictures. The login stays in Firebase until the service key is added — then the same email can register again. Meanwhile remove it in Firebase console → Authentication → Users.';
    $('#aLots').innerHTML = data.lots.length ? data.lots.map((L) => `<tr><td>${esc(L.owner)}</td><td>${esc(L.brand && L.brand.name)}</td><td class="r">${fmt(L.px)}</td><td class="r">$${fmt(L.usd)}</td><td>${when(L.approved)}</td></tr>`).join('')
      : '<tr><td colspan="5" class="empty">Nobody owns pixels yet.</td></tr>';
  }
  const $$ = (s) => [...document.querySelectorAll(s)];

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-a]');
    if (!b || !$('#admin').contains(b)) return;
    const row = b.closest('tr');
    if (b.dataset.a === 'rmadm') {
      if (!confirm(`Remove ${row.dataset.email} from admins?\n\nThe account and its pixels stay; it just can't open the admin any more.`)) return;
      b.disabled = true;
      const r = await api('POST', { action: 'removeAdmin', email: row.dataset.email });
      if (r.error) { alert(r.error); b.disabled = false; return; }
      load(); return;
    }
    if (b.dataset.a === 'make') {
      if (!confirm(`Suggest ${row.dataset.email} as an admin?\n\nAll other admins have to approve it.`)) return;
      b.disabled = true;
      const r = await api('POST', { action: 'proposeAdmin', uid: row.dataset.uid });
      if (r.error) { err(r.error); b.disabled = false; return; }
      err(''); $('#aFound').innerHTML = `<tr><td class="empty">${r.nowAdmin ? `${esc(row.dataset.email)} is an admin now.` : `Suggested ${esc(row.dataset.email)} — waiting for the other admins to approve.`}</td></tr>`;
      load(); return;
    }
    if (b.dataset.a === 'vyes' || b.dataset.a === 'vno') {
      if (b.dataset.a === 'vno' && !confirm('Decline this admin? The suggestion will be cancelled for everyone.')) return;
      b.disabled = true;
      const r = await api('POST', { action: 'voteAdmin', id: row.dataset.pid, yes: b.dataset.a === 'vyes' });
      if (r.error) err(r.error); else err('');
      load(); return;
    }
    if (b.dataset.a === 'del') {
      const email = row.children[0].textContent.trim();
      if (!confirm(`Delete the account ${email}?\n\nAll its pixels become free and its pictures are deleted. This can't be undone.`)) return;
      b.disabled = true;
      const r = await api('POST', { action: 'deleteUser', uid: row.dataset.uid });
      if (r.error) { err(r.error); b.disabled = false; return; }
      err(r.loginRemoved ? '' : `Deleted ${email}. Its login is still in Firebase (see the note below).`);
    } else {
      $$('#aReqs tr[data-id="' + row.dataset.id + '"] button').forEach((x) => { x.disabled = true; });
      const r = await api('POST', { action: b.dataset.a, id: row.dataset.id });
      if (r.error) err(r.error);
    }
    load();
  });
  /* ---- search people / brands, and one person's full history ---- */
  const LBL = (n) => (window.VX_LABEL && window.VX_LABEL[n]) || n.replace(/_/g, ' ');
  const details = (p) => Object.entries(p || {}).map(([k, v]) => `${k} ${v}`).join(' · ');
  $('#aSearch').addEventListener('submit', async (e) => {
    e.preventDefault();
    const box = $('#aSRes');
    const r = await api('POST', { action: 'search', q: $('#aSQ').value.trim() });
    if (r.error) { err(r.error); return; }
    err(''); box.hidden = false;
    box.innerHTML = `<table><thead><tr><th>People</th><th>Name</th><th>Confirmed</th><th>Created</th></tr></thead><tbody>${r.people.length ? r.people.map((x) => `<tr><td><button class="a-link" data-person="${esc(x.uid)}">${esc(x.email)}</button></td><td>${esc(x.name)}</td><td>${x.verified ? 'yes' : 'no'}</td><td>${when(x.created)}</td></tr>`).join('') : '<tr><td colspan="4" class="empty">No people found.</td></tr>'}</tbody></table>
      <table><thead><tr><th>Brands</th><th>Owner</th><th class="r">Pixels</th><th>Status</th></tr></thead><tbody>${r.brands.length ? r.brands.map((x) => `<tr><td>${esc(x.brand && x.brand.name)}</td><td><button class="a-link" data-person="${esc(x.uid)}">${esc(x.email)}</button></td><td class="r">${fmt(x.px)}</td><td>${x.status === 'owned' ? 'owned' : 'waiting for approval'}</td></tr>`).join('') : '<tr><td colspan="4" class="empty">No brands found.</td></tr>'}</tbody></table>`;
  });
  async function openPerson(uid) {
    const box = $('#aPerson');
    box.hidden = false; box.innerHTML = '<p class="who">Loading…</p>';
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const r = await api('POST', { action: 'person', uid, days: 30 });
    if (r.error) { box.innerHTML = `<p class="a-err">${esc(r.error)}</p>`; return; }
    const u = r.user, own = [...r.reqs, ...r.lots];
    box.innerHTML = `<div class="p-head"><div><h3>${esc(u.email)} ${u.admin ? '<span class="pill adm">admin</span>' : ''}</h3>
      <div class="meta">${esc(u.name || 'no name')} · ${u.provider === 'google.com' ? 'Google' : 'Email'} · email ${u.verified ? 'confirmed' : 'not confirmed'} · joined ${when(u.created)} · last seen ${when(u.seen)} · ${u.browsers} browser${u.browsers === 1 ? '' : 's'}</div></div>
      <span class="sp"></span><button class="btn ghost sm" type="button" data-close-person>Close</button></div>
      <h3 class="a-h">Brands &amp; pixels</h3>
      <table><tbody>${own.length ? own.map((x) => `<tr><td>${esc(x.brand && x.brand.name)}</td><td class="r">${fmt(x.px)} px</td><td class="r">$${fmt(x.usd)}</td><td>${x.status === 'owned' ? 'owned' : 'waiting for approval'}</td><td>${when(x.at)}</td></tr>`).join('') : '<tr><td class="empty">Nothing yet.</td></tr>'}</tbody></table>
      <h3 class="a-h">What they clicked · last ${r.days} days · ${fmt(r.total)} actions</h3>
      ${u.browsers ? '' : '<p class="who">No clicks linked yet — they show up after this person signs in on the updated site.</p>'}
      <div class="tl"><table><thead><tr><th>When</th><th>Action</th><th>Details</th><th>Country</th></tr></thead><tbody>${r.events.map((e) => `<tr><td>${new Date(e.t).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td><td>${esc(LBL(e.n))}</td><td class="muted">${esc(details(e.p))}</td><td>${esc(e.cc)}</td></tr>`).join('')}</tbody></table></div>
      ${r.total > r.events.length ? `<p class="who">Showing the latest ${r.events.length}.</p>` : ''}`;
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-person]');
    if (a) { e.preventDefault(); openPerson(a.dataset.person); return; }
    if (e.target.closest('[data-close-person]')) $('#aPerson').hidden = true;
  });
  $('#aFind').addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = $('#aQ').value.trim();
    const r = await api('POST', { action: 'findUser', q });
    if (r.error) { err(r.error); return; }
    err('');
    $('#aFound').innerHTML = r.users.length ? r.users.map((x) => `<tr data-uid="${esc(x.uid)}" data-email="${esc(x.email)}"><td>${esc(x.email)}</td><td>${esc(x.name)}</td>
      <td><div class="act">${x.admin ? '<span class="pill adm">already admin</span>' : x.pending ? '<span class="who">waiting for approval</span>' : !x.verified ? '<span class="who">email not confirmed</span>' : '<button class="btn sm" data-a="make">Make admin</button>'}</div></td></tr>`).join('')
      : '<tr><td class="empty">Nobody found. The person must register on the site first.</td></tr>';
  });
  $$('.a-tabs button').forEach((b) => b.addEventListener('click', () => {
    $$('.a-tabs button').forEach((x) => x.classList.toggle('on', x === b));
    $$('.a-wrap').forEach((w) => { w.hidden = w.dataset.p !== b.dataset.t; });
  }));
  $('#aIn').addEventListener('click', async () => {
    err('');
    try { await A.signInWithPopup(auth, google); } catch (x) { if (x && x.code !== 'auth/popup-closed-by-user') err('Sign-in failed. Try again.'); }
  });
  $('#aOut').addEventListener('click', () => A.signOut(auth));
  A.onAuthStateChanged(auth, (u) => {
    $('#aIn').hidden = !!u; $('#aOut').hidden = !u;
    $('#aWho').textContent = u ? `Signed in as ${u.email}` : 'Only for Voxelia admins.';
    clearInterval(timer);
    if (u) { load(); timer = setInterval(() => { if (!document.hidden) load(); }, 30000); } else { $('#aBody').hidden = true; err(''); }
    window.dispatchEvent(new Event('vx-admin-auth')); // stats.js reloads its numbers
  });
}
