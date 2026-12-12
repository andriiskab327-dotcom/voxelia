/* Voxelia — the "server" without a server: the same answers the old Netlify Functions gave
   (/api/me, /api/world, /api/admin, /api/stats), now read and written straight in Cloud Firestore.
   Who may do what is enforced by firebase/firestore.rules (the only real guard: keep it strict);
   the checks here are for friendly error messages and to keep the data tidy.
   Used by js/auth.js (site) and js/admin.js (stats.html): makeApi(app, auth) → call(path, { method, body }). */
const V = '13.4.0';
const N = 501, NN = N * N, BLOCKS = 8;

export async function makeApi(app, auth) {
  const F = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore-lite.js`);
  const db = F.getFirestore(app);
  const ref = (c, id) => F.doc(db, c, id);
  const all = async (c, ...w) => (await F.getDocs(w.length ? F.query(F.collection(db, c), ...w) : F.collection(db, c))).docs.map((d) => d.data());
  const one = async (c, id) => { try { const s = await F.getDoc(ref(c, id)); return s.exists() ? s.data() : null; } catch (e) { return null; } };
  const now = () => Date.now();
  const me = () => auth.currentUser;
  const lower = (s) => String(s || '').toLowerCase();
  const rid = (p) => p + now().toString(36) + Math.random().toString(36).slice(2, 6);
  const fail = (error, status = 400) => ({ error, status });
  const bump = (b) => b.set(ref('meta', 'world'), { v: F.increment(1), t: now() }, { merge: true });

  // ---- pixels ----
  const b64ToBytes = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
  function pieceCells(P) {
    const out = [], m = P.mask ? b64ToBytes(P.mask) : null;
    for (let y = 0; y < P.h; y++) for (let x = 0; x < P.w; x++) if (!m || m[y * P.w + x]) out.push(P.f * NN + (P.j0 + y) * N + P.i0 + x);
    return out;
  }
  function validPiece(P) {
    const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
    if (!P || !int(P.f, 0, BLOCKS - 1) || !int(P.i0, 0, N - 1) || !int(P.j0, 0, N - 1) || !int(P.w, 1, N) || !int(P.h, 1, N)) return false;
    if (P.i0 + P.w > N || P.j0 + P.h > N) return false;
    return P.mask == null || (typeof P.mask === 'string' && b64ToBytes(P.mask).length === P.w * P.h);
  }
  function taken(lots, pend, skip) {
    const set = new Set();
    for (const L of [...lots, ...pend]) if (L.id !== skip) for (const P of L.pieces) pieceCells(P).forEach((c) => set.add(c));
    return set;
  }
  const okImage = (d) => typeof d === 'string' && d.startsWith('data:image/png;base64,');
  const cleanBrand = (b) => ({
    name: String((b && b.name) || 'Your brand').slice(0, 40),
    url: String((b && b.url) || '').replace(/^https?:\/\//, '').slice(0, 120),
    realUrl: !!(b && b.realUrl),
    color: /^#[0-9a-f]{6}$/i.test((b && b.color) || '') ? b.color : '#8B5CF6',
  });
  const cleanPieces = (pieces) => pieces.map(({ f, i0, j0, w, h, mask }) => ({ f, i0, j0, w, h, mask: mask || null }));

  // ---- account ----
  let lastSeenWrite = 0;
  async function account() {
    const u = me();
    const tok = await u.getIdTokenResult();
    const verified = tok.claims.email_verified === true;
    const email = lower(u.email);
    const old = await one('users', u.uid);
    const provider = (u.providerData[0] && u.providerData[0].providerId) || 'password';
    const a = Object.assign({ uid: u.uid, created: now(), vids: [] }, old || {}, { email, verified, provider });
    a.name = String((old && old.name) || u.displayName || email.split('@')[0] || '').slice(0, 40);
    const vid = window.PP && window.PP.vid;
    let dirty = !old || old.verified !== verified || old.email !== email || now() - (old.seen || 0) > 60000;
    if (vid && /^[a-z0-9]{6,20}$/.test(vid) && !(a.vids || []).includes(vid)) { a.vids = [...(a.vids || []), vid].slice(-20); dirty = true; }
    if (dirty && now() - lastSeenWrite > 3000) {
      a.seen = now(); lastSeenWrite = now();
      await F.setDoc(ref('users', u.uid), { uid: a.uid, email: a.email, name: a.name, provider: a.provider, verified: a.verified, created: a.created, seen: a.seen, vids: a.vids || [] });
    }
    return a;
  }
  async function amAdmin() {
    const u = me();
    if (!u || !u.emailVerified) return false;
    return !!(await one('admins', lower(u.email)));
  }

  // removes every lot / request / picture of a person
  async function wipe(uid) {
    const [lots, reqs] = await Promise.all([all('lots', F.where('uid', '==', uid)), all('reqs', F.where('uid', '==', uid))]);
    const b = F.writeBatch(db);
    for (const L of lots) { b.delete(ref('lots', L.id)); b.delete(ref('imgs', `${L.id}-${L.iv || 0}`)); }
    for (const R of reqs) { b.delete(ref('reqs', R.id)); b.delete(ref('pend', R.id)); b.delete(ref('imgs', `${R.id}-0`)); }
    if (lots.length || reqs.length) bump(b);
    await b.commit();
  }

  // ---- the map: only re-read when its version changed ----
  let cache = { v: -1, lots: [], pend: [] };
  async function world(force) {
    const m = await one('meta', 'world');
    const v = (m && m.v) || 0;
    if (force || v !== cache.v) {
      const [lots, pend] = await Promise.all([all('lots'), all('pend')]);
      cache = { v, lots, pend };
    }
    return cache;
  }

  /* ================= site endpoints ================= */
  const routes = {
    async 'GET /api/me'() {
      if (!me()) return fail('Sign in first', 401);
      const a = await account();
      return { uid: a.uid, email: a.email, name: a.name, verified: a.verified, admin: await amAdmin() };
    },
    async 'DELETE /api/me'() {
      const u = me();
      if (!u) return fail('Sign in first', 401);
      await wipe(u.uid);
      const email = lower(u.email);
      const adm = await one('admins', email);
      if (adm && !adm.founder) await F.deleteDoc(ref('admins', email)).catch(() => {});
      await F.deleteDoc(ref('users', u.uid)).catch(() => {});
      return { ok: true };
    },
    async 'GET /api/world'(b, q) {
      if (q.get('img')) {
        const d = await one('imgs', `${q.get('img')}-${parseInt(q.get('n') || '0', 10)}`);
        return d ? d.imgs : fail('Not found', 404);
      }
      const u = me(), { v, lots, pend } = await world();
      const uid = u && u.uid;
      const mine = uid ? (await all('reqs', F.where('uid', '==', uid)).catch(() => [])).map((R) => ({ id: R.id, px: R.px, usd: R.usd, brand: R.brand, created: R.created, pieces: R.pieces })) : [];
      return {
        v,
        lots: lots.map((L) => ({ id: L.id, owner: L.owner, brand: L.brand, level: L.level, pieces: L.pieces, px: L.px, iv: L.iv || 0, mine: !!uid && L.uid === uid })),
        reqs: mine,
        pend: pend.map((R) => ({ id: R.id, level: R.level, pieces: R.pieces, mine: !!uid && R.uid === uid })),
      };
    },
    async 'POST /api/world'(b) {
      const u = me();
      if (!u) return fail('Sign in first', 401);
      const a = await account();
      if (!a.verified) return fail('Confirm your email first', 403);

      if (b.action === 'buy') {
        const pieces = Array.isArray(b.pieces) ? b.pieces.slice(0, 7) : [];
        const imgs = Array.isArray(b.imgs) ? b.imgs : [];
        if (!pieces.length || !pieces.every(validPiece)) return fail('Bad area');
        if (imgs.length !== pieces.length || !imgs.every(okImage)) return fail('Bad picture');
        if (imgs.reduce((t, s) => t + s.length, 0) > 900000) return fail('This picture is too big — try a smaller area or a simpler logo.');
        const cells = pieces.flatMap(pieceCells);
        const px = cells.length;
        if (!px || px > 250000 || new Set(cells).size !== px) return fail('Bad area');
        const usd = Math.round(+b.usd || 0);
        if (!(usd >= px && usd <= px * 5)) return fail('Bad price');
        const level = Math.max(1, Math.min(9, Math.round(+b.level || 1)));
        const waiting = await all('reqs', F.where('uid', '==', u.uid));
        if (waiting.length >= 5) return fail('You already have 5 purchases waiting for approval.', 409);
        const { lots, pend } = await world(true);
        const busy = taken(lots, pend);
        if (cells.some((c) => busy.has(c))) return fail('Someone just took part of this area', 409);
        const id = rid('r');
        const P = cleanPieces(pieces);
        const batch = F.writeBatch(db);
        batch.set(ref('reqs', id), { id, uid: u.uid, email: a.email, owner: a.name || a.email.split('@')[0], brand: cleanBrand(b.brand), level, pieces: P, px, usd, created: now() });
        batch.set(ref('pend', id), { id, uid: u.uid, level, pieces: P });
        batch.set(ref('imgs', `${id}-0`), { lot: id, uid: u.uid, imgs, pub: false });
        bump(batch);
        await batch.commit();
        return { ok: true, id };
      }

      if (b.action === 'edit') {
        const id = String(b.id || '');
        const L = await one('lots', id);
        if (!L || L.uid !== u.uid) return fail('Not yours', 403);
        const imgs = Array.isArray(b.imgs) ? b.imgs : null;
        if (imgs && (imgs.length !== L.pieces.length || !imgs.every(okImage))) return fail('Bad picture');
        if (imgs && imgs.reduce((t, s) => t + s.length, 0) > 900000) return fail('This picture is too big.');
        const brand = b.brand ? cleanBrand(b.brand) : L.brand;
        const iv = (L.iv || 0) + (imgs ? 1 : 0);
        const batch = F.writeBatch(db);
        batch.update(ref('lots', id), { brand, iv });
        if (imgs) {
          batch.set(ref('imgs', `${id}-${iv}`), { lot: id, uid: u.uid, imgs, pub: true });
          batch.delete(ref('imgs', `${id}-${L.iv || 0}`));
        }
        bump(batch);
        await batch.commit();
        return { ok: true, iv };
      }
      return fail('Unknown action');
    },

    /* ================= admin endpoints (stats.html) ================= */
    async 'GET /api/admin'() {
      if (!(await amAdmin())) return fail('Admins only', 403);
      const [users, lots, reqs, admins] = await Promise.all([all('users'), all('lots'), all('reqs'), all('admins')]);
      let props = await all('adminProps');
      if (await settle(admins, props)) { admins.splice(0, admins.length, ...(await all('admins'))); props = await all('adminProps'); }
      const myEmail = lower(me().email);
      const adminSet = new Set(admins.map((x) => x.email));
      const nameOf = (e) => (users.find((x) => x.email === e) || {}).name || '';
      const per = {};
      for (const L of lots) { const p = per[L.uid] || (per[L.uid] = { lots: 0, px: 0, usd: 0, reqs: 0 }); p.lots++; p.px += L.px; p.usd += L.usd || 0; }
      for (const R of reqs) { const p = per[R.uid] || (per[R.uid] = { lots: 0, px: 0, usd: 0, reqs: 0 }); p.reqs++; }
      const meDoc = admins.find((x) => x.email === myEmail) || {};
      return {
        firebaseDelete: false,
        me: myEmail,
        iAmFounder: !!meDoc.founder,
        admins: admins.sort((x, y) => (y.founder ? 1 : 0) - (x.founder ? 1 : 0) || (x.added || 0) - (y.added || 0))
          .map((x) => ({ email: x.email, name: x.name || nameOf(x.email), founder: !!x.founder, added: x.added, by: x.by })),
        adminCount: adminSet.size,
        props: props.map((p) => ({ id: p.id, email: p.email, name: p.name, by: p.by, created: p.created, yes: p.yes, mine: p.yes.includes(myEmail) })),
        users: users.map((x) => Object.assign({ uid: x.uid, email: x.email, name: x.name, provider: x.provider, verified: !!x.verified, created: x.created, seen: x.seen, admin: adminSet.has(x.email) }, per[x.uid] || { lots: 0, px: 0, usd: 0, reqs: 0 }))
          .sort((x, y) => (y.created || 0) - (x.created || 0)),
        reqs: reqs.sort((x, y) => x.created - y.created).map((R) => ({ id: R.id, uid: R.uid, email: R.email, owner: R.owner, brand: R.brand, px: R.px, usd: R.usd, created: R.created })),
        lots: lots.sort((x, y) => (y.approved || 0) - (x.approved || 0)).slice(0, 200).map((L) => ({ id: L.id, uid: L.uid, owner: L.owner, brand: L.brand, px: L.px, usd: L.usd, approved: L.approved })),
      };
    },
    async 'POST /api/admin'(b) {
      if (!(await amAdmin())) return fail('Admins only', 403);
      const myEmail = lower(me().email);

      if (b.action === 'approve' || b.action === 'reject') {
        const id = String(b.id || '');
        const R = await one('reqs', id);
        if (!R) return fail('Already handled', 409);
        const batch = F.writeBatch(db);
        batch.delete(ref('reqs', id)); batch.delete(ref('pend', id));
        if (b.action === 'reject') {
          batch.delete(ref('imgs', `${id}-0`));
        } else {
          const { lots, pend } = await world(true);
          const busy = taken(lots, pend, id);
          if (R.pieces.some((P) => pieceCells(P).some((c) => busy.has(c)))) return fail('These pixels are already taken', 409);
          batch.set(ref('lots', id), { id, uid: R.uid, owner: R.owner, brand: R.brand, level: R.level, pieces: R.pieces, px: R.px, usd: R.usd, iv: 0, created: R.created, approved: now(), by: myEmail });
          batch.update(ref('imgs', `${id}-0`), { pub: true });
        }
        bump(batch);
        await batch.commit();
        return { ok: true };
      }

      if (b.action === 'deleteUser') {
        const uid = String(b.uid || '');
        if (!/^[A-Za-z0-9]{10,128}$/.test(uid)) return fail('Bad id');
        if (uid === me().uid) return fail("Delete your own account from the site's Settings");
        const target = await one('users', uid);
        if (target && (await one('admins', target.email))) return fail("Admins can't delete other admins.", 403);
        if (target) for (const p of await all('adminProps', F.where('email', '==', target.email))) await F.deleteDoc(ref('adminProps', p.id));
        await wipe(uid);
        await F.deleteDoc(ref('users', uid));
        return { ok: true, loginRemoved: false };
      }

      if (b.action === 'search') {
        const q = lower(b.q).trim().slice(0, 80);
        if (q.length < 2) return fail('Type at least 2 letters');
        const [users, lots, reqs] = await Promise.all([all('users'), all('lots'), all('reqs')]);
        const people = users.filter((a) => (a.email || '').includes(q) || lower(a.name).includes(q)).slice(0, 20)
          .map((a) => ({ uid: a.uid, email: a.email, name: a.name, verified: !!a.verified, created: a.created }));
        const emailOf = (uid) => (users.find((x) => x.uid === uid) || {}).email || '';
        const brands = [
          ...lots.map((L) => ({ id: L.id, uid: L.uid, brand: L.brand, px: L.px, usd: L.usd, status: 'owned', at: L.approved })),
          ...reqs.map((R) => ({ id: R.id, uid: R.uid, brand: R.brand, px: R.px, usd: R.usd, status: 'waiting', at: R.created })),
        ].filter((x) => lower(x.brand && x.brand.name).includes(q) || lower(x.brand && x.brand.url).includes(q))
          .slice(0, 20).map((x) => Object.assign(x, { email: emailOf(x.uid) }));
        return { people, brands };
      }

      if (b.action === 'person') {
        const a = await one('users', String(b.uid || ''));
        if (!a) return fail('No such account', 404);
        const days = Math.max(1, Math.min(60, Math.round(+b.days || 30)));
        const since = now() - days * 864e5;
        const vids = (a.vids || []).slice(-30);
        const events = [];
        if (vids.length) {
          for (const batch of await all('events', F.where('v', 'in', vids))) {
            for (const e of batch.ev || []) if (e.t >= since) events.push({ t: e.t, v: batch.v, s: batch.s, cc: batch.cc, n: e.n, p: e.p || {} });
          }
        }
        events.sort((x, y) => y.t - x.t);
        const [lots, reqs] = await Promise.all([all('lots', F.where('uid', '==', a.uid)), all('reqs', F.where('uid', '==', a.uid))]);
        return {
          user: { uid: a.uid, email: a.email, name: a.name, provider: a.provider, verified: !!a.verified, created: a.created, seen: a.seen, browsers: vids.length, admin: !!(await one('admins', a.email)) },
          lots: lots.map((L) => ({ id: L.id, brand: L.brand, px: L.px, usd: L.usd, at: L.approved, status: 'owned' })),
          reqs: reqs.map((R) => ({ id: R.id, brand: R.brand, px: R.px, usd: R.usd, at: R.created, status: 'waiting' })),
          events: events.slice(0, 600), total: events.length, days,
        };
      }

      if (b.action === 'findUser') {
        const q = lower(b.q).trim().slice(0, 80);
        if (q.length < 2) return fail('Type at least 2 letters of a name or email');
        const [users, admins, props] = await Promise.all([all('users'), all('admins'), all('adminProps')]);
        const hits = users.filter((a) => (a.email || '').includes(q) || lower(a.name).includes(q))
          .sort((x, y) => (x.email === q ? -1 : 0) - (y.email === q ? -1 : 0)).slice(0, 10);
        const adm = new Set(admins.map((x) => x.email));
        return { users: hits.map((a) => ({ uid: a.uid, email: a.email, name: a.name, verified: !!a.verified, admin: adm.has(a.email), pending: props.some((p) => p.email === a.email) })) };
      }

      if (b.action === 'proposeAdmin') {
        const t = await one('users', String(b.uid || ''));
        if (!t || !t.email) return fail('No such account');
        if (!t.verified) return fail("This person hasn't confirmed their email yet.");
        if (await one('admins', t.email)) return fail('Already an admin', 409);
        const props = await all('adminProps');
        if (props.some((p) => p.email === t.email)) return fail('Already suggested — waiting for the other admins', 409);
        const id = rid('a');
        await F.setDoc(ref('adminProps', id), { id, email: t.email, name: t.name || '', uid: t.uid, by: myEmail, created: now(), yes: [myEmail] });
        const added = await settle(await all('admins'), await all('adminProps'));
        return { ok: true, nowAdmin: added.includes(t.email) };
      }

      if (b.action === 'voteAdmin') {
        const p = await one('adminProps', String(b.id || ''));
        if (!p) return fail('This suggestion is already closed', 409);
        if (!b.yes) { await F.deleteDoc(ref('adminProps', p.id)); return { ok: true, declined: true }; }
        if (!p.yes.includes(myEmail)) await F.updateDoc(ref('adminProps', p.id), { yes: [...p.yes, myEmail] });
        const added = await settle(await all('admins'), await all('adminProps'));
        return { ok: true, nowAdmin: added.length > 0 };
      }

      if (b.action === 'removeAdmin') {
        const email = lower(b.email);
        const x = await one('admins', email);
        if (!x) return fail('Not an admin', 404);
        if (x.founder) return fail("The main admin can't be removed.", 403);
        const mine = await one('admins', myEmail);
        if (!(mine && mine.founder) && email !== myEmail) return fail('Only the main admin can remove admins.', 403);
        await F.deleteDoc(ref('admins', email));
        return { ok: true };
      }
      return fail('Unknown action');
    },

    // numbers for stats.html (admins only)
    async 'GET /api/stats'(b, q) {
      if (!(await amAdmin())) return fail('Admins only', 403);
      const days = Math.max(1, Math.min(60, Math.round(+q.get('days') || 7)));
      const list = [];
      for (let d = days - 1; d >= 0; d--) list.push(new Date(now() - d * 864e5).toISOString().slice(0, 10));
      const since = Date.parse(list[0] + 'T00:00:00Z');
      // read each batch once: later refreshes only fetch what arrived since (with a margin for late batches)
      if (!statsCache || statsCache.from > since - 864e5) statsCache = { from: since - 864e5, upto: 0, byId: new Map() };
      const fromT = statsCache.upto ? statsCache.upto - 10 * 60000 : statsCache.from;
      const snap = await F.getDocs(F.query(F.collection(db, 'events'), F.where('t', '>=', fromT)));
      snap.docs.forEach((d) => statsCache.byId.set(d.id, d.data()));
      statsCache.upto = now();
      const events = [];
      for (const batch of statsCache.byId.values()) {
        for (const e of batch.ev || []) if (e.t >= since) events.push({ t: e.t, v: batch.v, s: batch.s, cc: batch.cc, n: e.n, p: e.p || {} });
      }
      events.sort((x, y) => x.t - y.t);
      return { days: list, events, generatedAt: now() };
    },
  };

  let statsCache = null;
  // a suggestion becomes an admin once every current admin said yes
  async function settle(admins, props) {
    const emails = admins.map((x) => x.email), done = [];
    for (const p of props) {
      if (!emails.every((e) => p.yes.includes(e))) continue;
      const b = F.writeBatch(db);
      b.set(ref('admins', p.email), { email: p.email, name: p.name || '', added: now(), by: p.by, founder: false });
      b.delete(ref('adminProps', p.id));
      await b.commit(); done.push(p.email);
    }
    return done;
  }

  return async function call(path, opts) {
    opts = opts || {};
    const u = new URL(path, location.href);
    const fn = routes[`${opts.method || 'GET'} ${u.pathname.replace(/^.*(\/api\/)/, '$1')}`];
    if (!fn) return fail('Unknown request', 404);
    try { return await fn(opts.body || {}, u.searchParams); } catch (e) {
      console.warn('voxelia api', path, e && e.code, e && e.message);
      if (e && e.code === 'permission-denied') return fail("You don't have permission for this.", 403);
      if (e && (e.code === 'unavailable' || e.code === 'deadline-exceeded')) return fail('No connection. Check your internet and try again.', 503);
      return fail('Something went wrong. Please try again.', 500);
    }
  };
}
