/* Pixland — interface layer: boot, panels, claim flow, search, live activity */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const W = PP.world, body = document.body;
  const fmt = PP.fmt;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
  };

  let G = null;
  const ui = {
    panel: null, sel: null, logoImg: null, logoVer: 0, fit: 'contain', bg: '#ffffff', mine: [], user: null,
    artMode: 'upload', art: null, artVer: 0, px: { tool: 'pen', size: 1, color: '#4F7DFF', undo: [], last: null },
    offers: [], mineUnread: 0, lots: new Map(), pend: new Map(), reqs: [],
    lastClaimAt: Date.now() - 14000, pings: true, liveUnread: 0, z: 0, tour: null, previewKey: '',
  };

  if (store.get('pp-theme') !== 'light') { body.classList.add('dark'); document.querySelector('meta[name=theme-color]').setAttribute('content', '#07070D'); } // dark by default

  /* =========================================================
     BOOT
     ========================================================= */
  // cheap capability check — creating a throw-away WebGL context would cost ~0.6 s of GPU start-up;
  // the real context is created once by the renderer (and errors there are caught below)
  function webglOK() { return typeof WebGL2RenderingContext !== 'undefined'; }
  function fail(msg) {
    $('#loaderText').innerHTML = esc(msg);
    $('#loaderText').style.color = 'var(--bad)';
    $('.loader-bar').style.display = 'none';
  }
  async function boot() {
    const fill = $('#loaderFill'), text = $('#loaderText');
    const setP = (p, t) => { fill.style.width = (p * 100).toFixed(1) + '%'; if (t) text.textContent = t; };
    if (!webglOK()) return fail('This mockup needs WebGL 2 — please open it in a recent Chrome, Safari, Edge or Firefox.');
    try {
      const t0 = performance.now(), T = {};
      await W.generate((p) => setP(p * 0.8, `Generating 2,000,000 pixels… ${Math.round(p * 100)}%`));
      T.generate = performance.now() - t0;
      setP(0.84, 'Placing brands on the islands…'); await frame();
      let t = performance.now();
      PP.seedPlots();
      T.plots = performance.now() - t;
      setP(0.92, 'Stacking blocks…'); await frame();
      t = performance.now();
      G = PP.globe.init($('#globe'));
      T.globe = performance.now() - t;
      // start a little off to the south, then glide over the whole map
      const home = [0, 0, 0];
      G.state.tz = -0.35;
      wire();
      seedMarket();
      layout();
      setP(1, 'Ready');
      await frame(); await frame();
      body.classList.remove('is-loading');
      body.classList.add('ready');
      setTimeout(() => body.classList.add('map-covers'), 900); // after the loader fade
      G.flyTo(home, G.coverZoom(), { dur: 2.6 }); // open full screen; zoom out to see the whole map
      introStats();
      seedFeed();
      if (online) { syncWorld(); setInterval(() => { if (!document.hidden) syncWorld(); }, 20000); }
      T.boot = performance.now() - t0; for (const k in T) T[k] = Math.round(T[k]); window.__timing = T;
      window.__ready = true;
      PP.track('visit', { w: innerWidth, mob: isMobile() ? 1 : 0 });
    } catch (e) {
      console.error(e);
      window.__err = e.stack || String(e);
      fail('Something went wrong while building the map: ' + e.message);
    }
  }

  /* =========================================================
     LAYOUT — tells the globe where it may live on screen
     ========================================================= */
  const isMobile = () => innerWidth <= 720;
  function layout() {
    if (!G) return;
    const mobile = isMobile();
    const hh = $('.topbar').offsetHeight;
    const rail = mobile ? 0 : $('.rail').offsetWidth;
    const panelW = ui.panel && !mobile ? $('#panel').offsetWidth + 24 : 0;
    const left = rail + panelW;
    const right = ui.cardOpen && !mobile ? $('#plotCard').offsetWidth + 110 : 0;
    const bottomUI = mobile ? (ui.panel ? (body.classList.contains('panel-peek') ? 64 : innerHeight * 0.62) + 96 : 86) : 0;
    // the globe owns the whole sky: centred in the free area, nothing underneath it
    const mainH = innerHeight - hh - bottomUI;
    const cy = hh + mainH / 2;
    const r = Math.min(mainH * 0.4, (innerWidth - left - right) * (mobile ? 0.44 : 0.36));
    G.setLayout({ cx: left + (innerWidth - left - right) / 2, cy, mainCy: hh + mainH / 2, radiusPx: Math.max(70, r), sw: innerWidth - left - right, sh: mainH });
  }
  function updateHero() { updateExploreHint(); }
  function updateExploreHint() {
    const h = $('#exploreHint');
    if (h) h.classList.toggle('open', !!G && !ui.panel && G.state.mode !== 'select' && !ui.cardOpen && !ui.tour);
  }

  /* =========================================================
     THUMBNAILS — straight from the planet's pixels
     ========================================================= */
  function thumb(plot) {
    if (plot.thumb) return plot.thumb;
    const cv = document.createElement('canvas'); cv.width = plot.w; cv.height = plot.h;
    const c = cv.getContext('2d', { willReadFrequently: true }), img = c.createImageData(plot.w, plot.h);
    for (let y = 0; y < plot.h; y++) for (let x = 0; x < plot.w; x++) {
      const id = PP.cellId(plot.f, plot.i0 + x, plot.j0 + plot.h - 1 - y), s = id * 4, o = (y * plot.w + x) * 4;
      img.data[o] = W.tex[s]; img.data[o + 1] = W.tex[s + 1]; img.data[o + 2] = W.tex[s + 2]; img.data[o + 3] = 255;
    }
    c.putImageData(img, 0, 0);
    plot.thumb = cv.toDataURL();
    return plot.thumb;
  }
  function islandThumb(isl, size) {
    const S = size || 42;
    const cv = document.createElement('canvas'); cv.width = cv.height = S;
    const c = cv.getContext('2d'), img = c.createImageData(S, S);
    const step = (isl.r * 2.5) / S;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const id = PP.gridCell(Math.floor(isl.X + (x - S / 2) * step), Math.floor(isl.Y + (S / 2 - y) * step));
      const o = (y * S + x) * 4;
      if (id < 0) { img.data[o] = 45; img.data[o + 1] = 160; img.data[o + 2] = 235; img.data[o + 3] = 255; continue; }
      const s = id * 4;
      img.data[o] = W.tex[s]; img.data[o + 1] = W.tex[s + 1]; img.data[o + 2] = W.tex[s + 2]; img.data[o + 3] = 255;
    }
    c.putImageData(img, 0, 0);
    return cv;
  }
  const TERRAIN = (k, id) => {
    switch (k) {
      case PP.KIND.WATER: return 'Ocean';
      case PP.KIND.SAND: return 'Beach';
      case PP.KIND.GRASS: return W.deco[id] === PP.DECO.TREE || W.deco[id] === PP.DECO.PINE ? 'Forest' : W.deco[id] === PP.DECO.HOUSE ? 'Village' : 'Meadow';
      case PP.KIND.ROCK: return 'Mountain';
      case PP.KIND.SNOW: return 'Snow peak';
      case PP.KIND.ICE: return 'Ice shelf';
      default: return 'Pixel';
    }
  };

  /* =========================================================
     WIRING
     ========================================================= */
  function wire() {
    /* ---- rail & panel ---- */
    $$('.rail-item[data-tool]').forEach((b) => b.addEventListener('click', () => togglePanel(b.dataset.tool)));
    $$('[data-open]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); closeDrawer(); openPanel(b.dataset.open); }));
    $('#panelClose').addEventListener('click', closePanel);
    $('#panelPeek').addEventListener('click', () => setPeek(!$('#panel').classList.contains('peek')));
    // account menu: name / email, My pixels, Settings, Log out, Delete my account
    const acct = $('#acctMenu');
    const acctOpen = (on) => { acct.hidden = !on; $('#avatarBtn').setAttribute('aria-expanded', String(on)); };
    $('#avatarBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      $('#acctName').textContent = ui.user || 'You';
      $('#acctEmail').textContent = ui.email || '';
      $('#acctDelete').hidden = !window.VXAuth;
      acctOpen(acct.hidden);
    });
    document.addEventListener('click', (e) => { if (!acct.hidden && !acct.contains(e.target)) acctOpen(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') acctOpen(false); });
    $$('[data-acct]').forEach((b) => b.addEventListener('click', () => {
      acctOpen(false);
      const a = b.dataset.acct;
      if (a === 'mine') openPanel('mine');
      else if (a === 'settings') openPanel('settings');
      else if (a === 'logout') $('#logoutBtn').click();
      else if (a === 'delete') $('#deleteMeBtn').click();
    }));
    $('#mktHeaderBtn').addEventListener('click', () => { if (ui.panel === 'market' && mktTab() !== 'mine') closePanel(); else { setMktTab('sale'); openPanel('market'); } });
    wireBrush();
    wireMine();
    $('#rotateBtn').addEventListener('click', rotateLogo);

    /* ---- layers ---- */
    $$('[data-layer]').forEach((inp) => inp.addEventListener('change', () => G.setLayer(inp.dataset.layer, inp.checked)));
    renderIslands();

    /* ---- map controls ---- */
    G.on('selectionEnd', (sel, viaShift) => {
      // Shift+drag outside Claim: jump straight into the claim flow with that selection
      if (viaShift && sel && ui.panel !== 'claim') { openPanel('claim'); setSelectMode(ui.artMode !== 'draw'); }
      // in Draw mode, re-selecting the area hands the globe straight back to the brush
      else if (ui.artMode === 'draw' && G.state.mode === 'select') setSelectMode(false);
    });
    $('#spinToggle').addEventListener('change', (e) => setSpin(e.target.checked));
    ui.ignoreOffers = store.get('pp-ignore-offers') === '1';
    $('#ignoreOffersToggle').checked = ui.ignoreOffers;
    $('#ignoreOffersToggle').addEventListener('change', (e) => {
      ui.ignoreOffers = e.target.checked;
      PP.track('ignore_offers', { on: ui.ignoreOffers ? 1 : 0 });
      store.set('pp-ignore-offers', ui.ignoreOffers ? '1' : '0');
      if (ui.ignoreOffers) { ui.offers.forEach((o) => { if (o.dir === 'in' && o.status === 'pending') o.status = 'declined'; }); renderOffers(); }
      toast(ui.ignoreOffers ? '<b>Offers switched off</b><small>Nobody can send you offers. Your listings and auctions still work.</small>' : '<b>Offers switched on</b><small>Buyers can make offers on your pixels again.</small>', { plain: true });
    });
    $('#pingToggle').addEventListener('change', (e) => { ui.pings = e.target.checked; });
    $('#perfToggle').addEventListener('change', (e) => { $('#perf').hidden = !e.target.checked; });
    setSpin(G.state.autoSpin);

    /* ---- globe events ---- */
    G.on('zoom', (z) => {
      ui.z = z;
      updateHero();
    });
    let lastLoc = '';
    G.on('location', (d) => {
      const name = W.placeName(d), coord = PP.fmtLatLon(d);
      if (name + coord === lastLoc) return;
      lastLoc = name + coord;
      $('#locName').textContent = name;
      $('#locCoord').textContent = coord;
    });
    let hoverInfo = null, hoverRaf = 0;
    G.on('hover', (h) => { hoverInfo = h; if (!hoverRaf) hoverRaf = requestAnimationFrame(() => { hoverRaf = 0; renderTooltip(hoverInfo); }); });
    G.on('click', onGlobeClick);
    G.on('selection', onSelection);
    $('#globe').addEventListener('pointerdown', () => { if (ui.tour) stopTour(); });

    /* ---- claim panel ---- */
    $('#drawBtn').addEventListener('click', () => setSelectMode(G.state.mode !== 'select'));
    const sizeInput = () => {
      const w = clampInt($('#selW').value, 1, G.MAX_SEL), h = clampInt($('#selH').value, 1, G.MAX_SEL);
      if (ui.sel) {
        const cx = ui.sel.i0 + ui.sel.w / 2, cy = ui.sel.j0 + ui.sel.h / 2;
        G.setSelection({ f: ui.sel.f, i0: Math.round(cx - w / 2), j0: Math.round(cy - h / 2), w, h, rect: true });
      } else G.selectAtCenter(w, h);
    };
    $('#rectClear').addEventListener('click', () => { G.setSelection(null); G.setSelectionImage(null); ui.previewKey = ''; });
    $('#selW').addEventListener('input', sizeInput);
    $('#selH').addEventListener('input', sizeInput);

    const fileInput = $('#fileInput'), drop = $('#drop');
    fileInput.addEventListener('change', () => fileInput.files[0] && loadLogo(fileInput.files[0]));
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.add('over')));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
    $$('#fitRow .seg button').forEach((b) => b.addEventListener('click', () => {
      $$('#fitRow .seg button').forEach((x) => x.classList.toggle('on', x === b));
      ui.fit = b.dataset.fit; refreshPreview(true);
    }));
    $('#bgColor').addEventListener('input', (e) => { ui.bg = e.target.value; refreshPreview(true); });
    wireArt();
    wireOffers();
    $$('#mktSeg button').forEach((b) => b.addEventListener('click', () => {
      setMktTab(b.dataset.m); renderMarket();
      $$('.rail-item[data-tool=mine]').forEach((x) => x.classList.toggle('is-active', b.dataset.m === 'mine'));
      $$('.rail-item[data-tool=market]').forEach((x) => x.classList.toggle('is-active', b.dataset.m !== 'mine'));
    }));
    $('#brandName').addEventListener('input', () => refreshPreview(true));
    $('#checkoutBtn').addEventListener('click', () => (ui.edit ? saveEdit() : openCheckout()));
    $('#hudDone').addEventListener('click', () => {
      if (ui.edit) { saveEdit(); return; }
      // Done → straight to the test payment; once it goes through the pixels are yours
      setSelectMode(false);
      PP.track('done', { px: ui.sel ? ui.sel.px || ui.sel.w * ui.sel.h : 0 });
      if (ui.sel && ui.sel.status.ok) requireAuth(() => openCheckout(), 'Create an account to claim pixels');
    });
    $('#hudCancel').addEventListener('click', () => {
      if (ui.edit) { endEdit(); openPanel('mine'); return; }
      G.setSelection(null); setSelectMode(false);
    });
    $('#artRemove').addEventListener('click', removePicture);
    $('#artSplit').addEventListener('click', splitEdited);
    $('#artJoin').addEventListener('click', () => { if (ui.edit) startJoin(ui.edit); });
    $('#payBtn').addEventListener('click', pay);

    /* ---- top brands ---- */
    $$('#topSeg button').forEach((b) => b.addEventListener('click', () => {
      $$('#topSeg button').forEach((x) => x.classList.toggle('on', x === b));
      renderTop(b.dataset.sort);
    }));

    /* ---- header ---- */
    $('#menuBtn').addEventListener('click', openDrawer);
    $('#drawerClose').addEventListener('click', closeDrawer);
    $('#scrim').addEventListener('click', closeDrawer);
    $('#helpBtn').addEventListener('click', () => { openDrawer(); setTimeout(() => $('#how').scrollIntoView({ behavior: 'smooth', block: 'start' }), 350); });
    $$('.drawer a[href="#"]').forEach((a) => a.addEventListener('click', (e) => e.preventDefault()));
    $('#brandLink').addEventListener('click', (e) => { e.preventDefault(); closePanel(); closeCard(); G.resetView(); });
    $('#themeBtn').addEventListener('click', toggleTheme);
    G.setTheme(body.classList.contains('dark'));
    $('#loginBtn').addEventListener('click', () => openAuth('login'));
    $('#signupBtn').addEventListener('click', () => openAuth('signup'));
    $$('#authSeg button').forEach((b) => b.addEventListener('click', () => setAuthMode(b.dataset.auth)));
    $('#authForm').addEventListener('submit', (e) => { e.preventDefault(); submitAuth(); });
    $$('[data-sso]').forEach((b) => b.addEventListener('click', googleAuth));
    $('#authForgot').addEventListener('click', forgotPassword);
    $('#authVerified').addEventListener('click', checkCode);
    $('#authResend').addEventListener('click', () => sendCode(true));
    $('#authOut').addEventListener('click', () => { window.VXAuth.logOut(); setAuthMode('signup'); });
    wireOtp();
    $('#deleteMeBtn').addEventListener('click', () => { $('#delConfirm').value = ''; $('#delGo').disabled = true; $('#delErr').hidden = true; openModal($('#deleteModal')); });
    $('#delConfirm').addEventListener('input', (e) => { $('#delGo').disabled = e.target.value.trim().toUpperCase() !== 'DELETE'; });
    $('#delGo').addEventListener('click', deleteAccount);
    $('#logoutBtn').addEventListener('click', async () => {
      if (window.VXAuth) await window.VXAuth.logOut(); else signedOut();
      toast('<b>Logged out</b>', { plain: true });
    });
    $('#resetGo').addEventListener('click', saveNewPassword);
    $('#resetPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveNewPassword(); });
    // opened the confirmation link in another tab / on the phone: notice it when coming back here
    window.addEventListener('focus', () => { if (!$('#authVerify').hidden && $('#authModal').classList.contains('open')) checkCode(true); });
    if (window.VXAuthReady) emailAction(); else window.addEventListener('vxauth-ready', emailAction, { once: true });
    window.addEventListener('vxauth', (e) => onAuthUser(e.detail));
    if (window.VXAuth && window.VXAuth.user !== undefined) onAuthUser(window.VXAuth.user);
    $$('.modal').forEach((m) => {
      m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) closeModal(m); });
    });
    $('#tourBtn')?.addEventListener('click', startTour);
    wireSearch();

    /* ---- keyboard ---- */
    window.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#searchInput').focus(); return; }
      if (e.key === '/' && !/input|textarea/i.test(document.activeElement.tagName)) { e.preventDefault(); $('#searchInput').focus(); return; }
      if (e.key === 'Escape') {
        const openModal = $('.modal.open');
        if ($('#searchResults').classList.contains('open')) { $('#searchResults').classList.remove('open'); $('#searchInput').blur(); }
        else if (openModal) closeModal(openModal);
        else if ($('#drawer').classList.contains('open')) closeDrawer();
        else if ($('#plotCard').classList.contains('open')) closeCard();
        else if (G.state.mode === 'select') setSelectMode(false);
        else if (ui.panel) closePanel();
      }
    });

    /* ---- misc ---- */
    window.addEventListener('resize', () => { layout(); });
    renderSpecs();
    setInterval(tickStats, 1000);
    perfLoop();
  }
  const clampInt = (v, a, b) => Math.max(a, Math.min(b, Math.round(Number(v) || a)));

  function setSpin(on) {
    G.setAutoSpin(on);

    $('#spinToggle').checked = on;
  }

  /* =========================================================
     PANELS
     ========================================================= */
  const TITLES = { explore: 'Explore', claim: 'Claim pixels', mine: 'My pixels', top: 'Top brands', market: 'Market', live: 'Live activity', settings: 'Settings' };
  const mktTab = () => ($('#mktSeg .on') || {}).dataset?.m || 'sale';
  function setMktTab(t) { $$('#mktSeg button').forEach((x) => x.classList.toggle('on', x.dataset.m === t)); }
  function togglePanel(name) {
    const target = name === 'mine' ? 'market' : name;
    if (ui.panel === target && (name !== 'mine' && name !== 'market' || (name === 'mine') === (mktTab() === 'mine'))) closePanel();
    else openPanel(name);
  }
  function openPanel(name) {
    // "My pixels" is a tab of the Market
    if (name === 'mine') { setMktTab('mine'); name = 'market'; }
    // buying needs an account: sign up / log in first, then carry on where the visitor was
    if (name !== ui.panel) PP.track('open_' + name);
    if (name === 'claim' && (!ui.user || ui.verified === false)) { requireAuth(() => openPanel('claim'), 'Create an account to claim pixels'); return; }
    const prev = ui.panel;
    ui.panel = name;
    if ($('#panel').classList.contains('peek')) setPeek(false);
    $('#panel').classList.add('open');
    body.classList.add('panel-open');
    $('#panelTitle').textContent = TITLES[name];
    $$('.pane').forEach((p) => p.classList.toggle('on', p.dataset.pane === name));
    $$('.rail-item[data-tool]').forEach((b) => b.classList.toggle('is-active', b.dataset.tool === name));
    closeCard();
    if (name === 'claim') enterClaim(); else if (prev === 'claim') leaveClaim();
    if (name === 'top') renderTop($('#topSeg .on').dataset.sort);
    if (name === 'live') { ui.liveUnread = 0; $('#liveBadge').hidden = true; }
    if (name === 'market') { ui.mktUnread = 0; $('#mktBadge').hidden = true; renderMarket(); }
    $$('.rail-item[data-tool=mine]').forEach((b) => b.classList.toggle('is-active', name === 'market' && mktTab() === 'mine'));
    $$('.rail-item[data-tool=market]').forEach((b) => b.classList.toggle('is-active', name === 'market' && mktTab() !== 'mine'));
    if (name === 'settings') renderSpecs();
    updateMergeBar();
    updateHero(); layout();
  }
  // phones: fold the panel down to its title so the globe (and Done) are free to use
  function setPeek(on) {
    $('#panel').classList.toggle('peek', on);
    body.classList.toggle('panel-peek', on);
    $('#panelPeek').setAttribute('aria-expanded', String(!on));
    layout();
  }
  function closePanel() {
    const prev = ui.panel;
    setPeek(false);
    if (ui.join) { ui.join = null; ui.checked = new Set(); }
    ui.panel = null;
    $('#mergeBar').hidden = true;
    $('#panel').classList.remove('open');
    body.classList.remove('panel-open');
    $$('.rail-item[data-tool]').forEach((b) => b.classList.toggle('is-active', b.dataset.tool === 'explore'));
    if (prev === 'claim') leaveClaim();
    updateHero(); layout();
  }

  function renderIslands() {
    const counts = W.ISLANDS.map(() => 0);
    W.plots.forEach((p) => { const k = W.ISLANDS.findIndex((s) => s.name === p.place); if (k >= 0) counts[k] += p.px; });
    const ul = $('#islandList');
    ul.innerHTML = '';
    W.ISLANDS.map((s, k) => ({ s, k, land: W.islandCells[k].length, used: counts[k] }))
      .sort((a, b) => b.land - a.land)
      .forEach(({ s, land, used }) => {
        const li = document.createElement('li');
        const pct = land ? Math.min(100, used / land * 100) : 0;
        li.innerHTML = `<button class="island"><span class="island-ico"></span><div><b>${esc(s.name)}</b><small>${fmt(land)} px · ${pct.toFixed(1)}% claimed</small><div class="bar"><i style="width:${Math.max(2, pct)}%"></i></div></div><span class="go"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></span></button>`;
        $('.island-ico', li).appendChild(islandThumb(s));
        $('button', li).addEventListener('click', () => { closeCard(); G.flyTo(s.dir, 0.3); });
        ul.appendChild(li);
      });
  }
  // demo content (the brands the planet starts with, bot buyers): everything that isn't a real purchase or yours
  const isDemo = (p) => !p.lotId && !p.brand.mine;
  const DEMO = '<span class="badge demo" title="Demo brand — shows how the map fills up">Demo</span>';
  function plotRow(p, extra) {
    const li = document.createElement('li');
    li.innerHTML = `<button class="plot-row"><img alt="" src="${thumb(p)}"><div><b>${esc(p.brand.name)}${isDemo(p) ? DEMO : ''}</b><small>${esc(p.place)}</small></div><div class="px">${fmt(p.px)}<small>${extra || 'pixels'}</small></div></button>`;
    $('button', li).addEventListener('click', () => focusPlot(p));
    return li;
  }
  function renderTop(sort) {
    const list = W.plots.filter((p) => !p.merged && !p.pend).sort((a, b) => sort === 'new' ? b.idx - a.idx : b.px - a.px).slice(0, 20);
    const ol = $('#topList'); ol.innerHTML = '';
    list.forEach((p) => ol.appendChild(plotRow(p)));
  }
  /* ---------- MY PIXELS: pixels & logos, estates, offers ---------- */
  const PIN = '<svg viewBox="0 0 24 24"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/></svg>';
  const mineView = () => ($('#mineSeg .on') || {}).dataset?.v || 'pixels';
  function setMineView(v) { $$('#mineSeg button').forEach((x) => x.classList.toggle('on', x.dataset.v === v)); }
  const statusBadge = (p) => (p.review ? '<span class="badge warn">In review</span>' : p.auction ? `<span class="badge hot">Auction · $${fmt(p.auction.bid)} · <span data-ends="${p.auction.ends}">${left(p.auction.ends)}</span></span>`
    : p.listing ? `<span class="badge">For sale · $${fmt(p.listing.price)}</span>` : '');
  const plotTitle = (p) => (p.px === 1 ? `Pixel #${fmt(W.cellsOf(p)[0])}` : p.brand.name);
  function renderMine() {
    const has = ui.mine.length > 0;
    ui.checked = new Set([...(ui.checked || [])].filter((p) => ui.mine.includes(p)));
    const est = myEstates();
    $('#portfolio').hidden = !has;
    if (has) {
      const px = ui.mine.reduce((s, p) => s + p.px, 0), spent = ui.mine.reduce((s, p) => s + (p.boughtFor || p.paid || p.px), 0);
      $('#portfolio').innerHTML = `<div><b>${fmt(px)}</b><small>pixels owned</small></div><div><b>$${fmt(spent)}</b><small>invested</small></div><div><b>${est.length}</b><small>${est.length === 1 ? 'estate' : 'estates'}</small></div>`;
    }
    const ec = $('#estCount'); ec.hidden = !est.length; ec.textContent = est.length;
    const v = mineView();
    $$('[data-mv]').forEach((el) => { el.hidden = el.dataset.mv !== v; });
    $('#mineEmpty').hidden = has || v !== 'pixels';
    $('#mineMore').hidden = !has; $('#mineTip').hidden = ui.mine.length < 2;
    if (v === 'pixels') renderOwn(); else if (v === 'estates') renderEstates();
    updateMergeBar();
    renderOffers();
    updateMineBtn();
  }
  function updateMineBtn() {
    const px = ui.mine.reduce((s, p) => s + p.px, 0), b = $('#minePxCount');
    b.hidden = !px; b.textContent = px >= 1e4 ? Math.round(px / 1000) + 'k' : fmt(px);
  }
  function ownActions(p) {
    if (p.review) return '';
    const edit = '<button class="btn btn-ghost sm" data-a="edit" title="Edit pixels">Edit</button>';
    return ownTrade(p) + edit;
  }
  function ownTrade(p) {
    if (p.auction) return '<button class="btn btn-ghost sm" data-a="goauction">View auction</button>';
    if (p.listing) return '<button class="btn btn-ghost sm" data-a="unlist">Cancel listing</button>';
    return '<button class="btn btn-primary sm" data-a="sell">Sell</button><button class="btn btn-soft sm" data-a="auction">Auction</button>';
  }
  function wireOwnActions(el, p) {
    $('[data-a=sell]', el)?.addEventListener('click', () => openSell(p, 'fixed'));
    $('[data-a=auction]', el)?.addEventListener('click', () => openSell(p, 'auction'));
    $('[data-a=unlist]', el)?.addEventListener('click', () => { cancelLot(p.listing); renderMarket(); });
    $('[data-a=goauction]', el)?.addEventListener('click', () => goToAuction(p));
    $('[data-a=edit]', el)?.addEventListener('click', () => editPlot(p));
  }
  function renderOwn() {
    const ul = $('#mineList'); ul.innerHTML = '';
    if (ui.join && ![...ui.join.cluster].some((q) => ui.mine.includes(q) && joinable(q))) ui.join = null;
    const list = ui.join ? ui.mine.filter((q) => ui.join.cluster.has(q) && joinable(q)).reverse() : ui.mine.slice().reverse();
    if (ui.join) {
      const li = document.createElement('li'); li.className = 'join-banner';
      li.innerHTML = `<div><b>Join pixels</b><small>Tick the ones to join — here or on the globe. They must touch side by side, no gaps.</small></div>
        <div class="row-act"><button class="btn btn-soft sm" data-a="all">Select all ${fmt(list.length)}</button><button class="btn btn-ghost sm" data-a="stop">Cancel</button></div>`;
      $('[data-a=all]', li).addEventListener('click', () => { list.forEach((q) => ui.checked.add(q)); renderOwn(); updateMergeBar(); });
      $('[data-a=stop]', li).addEventListener('click', endJoin);
      ul.appendChild(li);
    }
    const MAXROWS = ui.ownAll ? 1e9 : 60;
    list.slice(0, MAXROWS).forEach((p) => {
      const li = document.createElement('li');
      const one = p.px === 1, on = ui.checked.has(p);
      li.className = 'own-row' + (on ? ' checked' : '');
      li.innerHTML = `<label class="own-check" title="Select"><input type="checkbox" ${on ? 'checked' : ''} aria-label="Select ${esc(plotTitle(p))}"></label>
        <img alt="" src="${thumb(p)}"${one ? ' class="one"' : ''}>
        <div class="own-main"><b>${esc(plotTitle(p))}</b><small>${one ? '1 pixel' : `Logo · ${fmt(p.px)} px`} · ${esc(p.place)}</small>
          <div class="own-badges">${p.estate ? `<span class="badge est">${esc(p.estate.name)}</span>` : ''}${statusBadge(p)}</div></div>
        <button class="icon-btn sm pin" data-a="go" title="Show on the map" aria-label="Show on the map">${PIN}</button>
        <div class="row-act">${ownActions(p)}</div>`;
      $('input', li).addEventListener('change', (e) => { if (e.target.checked) ui.checked.add(p); else ui.checked.delete(p); li.classList.toggle('checked', e.target.checked); updateMergeBar(); });
      $('[data-a=go]', li).addEventListener('click', () => goTo([p]));
      $('.own-main', li).addEventListener('click', () => focusPlot(p));
      wireOwnActions(li, p);
      ul.appendChild(li);
    });
    if (list.length > MAXROWS) {
      const li = document.createElement('li'); li.className = 'own-more';
      li.innerHTML = `<button class="btn btn-ghost sm wide">Show all ${fmt(list.length)}</button>`;
      $('button', li).addEventListener('click', () => { ui.ownAll = true; renderOwn(); });
      ul.appendChild(li);
    }
  }
  function updateMergeBar() {
    const n = (ui.checked || new Set()).size, bar = $('#mergeBar');
    bar.hidden = !n || mineView() !== 'pixels' || ui.panel !== 'market' || mktTab() !== 'mine';
    if (bar.hidden) return;
    const px = [...ui.checked].reduce((s, p) => s + p.px, 0);
    $('#mergeN').innerHTML = `<b>${n}</b> selected · ${fmt(px)} px`;
    $('#mergeGo').disabled = n < 2;
    $('#mergeGo').title = n < 2 ? 'Select at least two' : '';
    const chk = W.canMerge([...ui.checked]), busy = [...ui.checked].some((p) => p.review || p.listing || p.auction);
    $('#mergeJoin').disabled = !chk.ok || busy;
    $('#mergeJoin').title = busy ? 'Some of them are on the market — cancel those listings first' : chk.ok ? 'Make them one piece: one price, sold together' : chk.why;
    $('#mergeSell').disabled = [...ui.checked].some((p) => p.review || p.listing || p.auction);
  }
  function wireMine() {
    $$('#mineSeg button').forEach((b) => b.addEventListener('click', () => { setMineView(b.dataset.v); renderMine(); }));
    $('#mergeClear').addEventListener('click', () => { ui.checked.clear(); renderOwn(); updateMergeBar(); });
    $('#mergeGo').addEventListener('click', () => {
      const plots = [...ui.checked];
      if (plots.length < 2) return;
      const e = makeEstate(plots, `Estate ${++ui.estSeq}`);
      ui.checked.clear(); ui.hlEstate = e;
      setMineView('estates'); renderMine();
      toast(`<b>${esc(e.name)} created</b><small>${plots.length} parts · ${fmt(estPx(e))} px — sell it whole, part by part or pixel by pixel</small>`, { plain: true });
      goTo(e.plots);
    });
    $('#mergeJoin').addEventListener('click', () => {
      const plots = [...ui.checked];
      const chk = W.canMerge(plots);
      if (!chk.ok) { toast(`<b>Can't join these</b><small>${esc(chk.why)}</small>`, { plain: true }); return; }
      plots.forEach((q) => { if (q.estate) leaveEstate(q); });
      const keep = W.mergePlots(plots);
      if (!keep) return;
      PP.track('join', { px: keep.px, parts: plots.length });
      ui.mine = ui.mine.filter((q) => !q.merged);
      ui.join = null;
      G.refreshPlot(keep);
      ui.checked.clear();
      renderMine();
      toast(`<b>Joined into one piece</b><small>${fmt(keep.px)} px · sold together from now on. Split it again anytime in Edit.</small>`, { plain: true });
      goTo([keep]);
    });
    $('#mergeSell').addEventListener('click', () => { const plots = [...ui.checked]; if (plots.length) openSell(plots[0], 'fixed', plots); });
    $('#mineHeaderBtn').addEventListener('click', () => { if (ui.panel === 'market' && mktTab() === 'mine') closePanel(); else openPanel('mine'); });
  }
  function renderEstates() {
    const ul = $('#estateList'); ul.innerHTML = '';
    const list = myEstates().slice().reverse();
    $('#estEmpty').hidden = !!list.length;
    list.forEach((e) => {
      const li = document.createElement('li');
      li.className = 'estate-row' + (ui.hlEstate === e ? ' hl' : '');
      const listed = e.plots.filter((p) => p.listing || p.auction).length;
      li.innerHTML = `<div class="lot-thumbs multi">${e.plots.slice(0, 3).map((q) => `<img alt="" src="${thumb(q)}">`).join('')}</div>
        <div class="est-main"><input class="est-name" value="${esc(e.name)}" maxlength="40" aria-label="Estate name"><small>${e.plots.length} parts · ${fmt(estPx(e))} px · ${esc(e.plots[0].place)}</small>
          ${listed ? `<div class="own-badges"><span class="badge">${listed} of ${e.plots.length} on the market</span></div>` : ''}</div>
        <button class="icon-btn sm pin" data-a="go" title="Show on the map" aria-label="Show on the map">${PIN}</button>
        <div class="row-act"><button class="btn btn-primary sm" data-a="sell">Sell</button><button class="btn btn-soft sm" data-a="auction">Auction</button><button class="btn btn-ghost sm" data-a="split">Ungroup</button></div>`;
      const nm = $('.est-name', li);
      nm.addEventListener('change', () => { e.name = nm.value.trim() || e.name; nm.value = e.name; });
      nm.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') nm.blur(); });
      $('[data-a=go]', li).addEventListener('click', () => goTo(e.plots));
      const free = () => e.plots.filter((p) => !p.review && !p.listing && !p.auction);
      $('[data-a=sell]', li).addEventListener('click', () => { const f = free(); if (f.length) openSell(f[0], 'fixed', f); else toast('<b>Every part is already on the market</b>', { plain: true }); });
      $('[data-a=auction]', li).addEventListener('click', () => { const f = free(); if (f.length) openSell(f[0], 'auction', f); else toast('<b>Every part is already on the market</b>', { plain: true }); });
      $('[data-a=split]', li).addEventListener('click', () => { dissolve(e); renderMine(); toast(`<b>${esc(e.name)} ungrouped</b><small>Its parts are back in Pixels</small>`, { plain: true }); });
      ul.appendChild(li);
    });
    if (ui.hlEstate) setTimeout(() => { ui.hlEstate = null; $$('.estate-row.hl').forEach((x) => x.classList.remove('hl')); }, 2400);
  }

  /* ---------- estates: pixels and logos joined into one property ---------- */
  const ESTATES = [];
  ui.estSeq = 0;
  const estPx = (e) => e.plots.reduce((s, p) => s + p.px, 0);
  const myEstates = () => ESTATES.filter((e) => e.plots.length && e.plots[0].brand.mine);
  function makeEstate(plots, name) {
    plots.forEach((p) => { if (p.estate) leaveEstate(p); });
    const e = { name, plots: plots.slice() };
    plots.forEach((p) => { p.estate = e; });
    ESTATES.push(e);
    return e;
  }
  function dissolve(e) { e.plots.forEach((p) => { p.estate = null; }); e.plots = []; ESTATES.splice(ESTATES.indexOf(e), 1); }
  function leaveEstate(p) {
    const e = p.estate; if (!e) return;
    p.estate = null; e.plots = e.plots.filter((x) => x !== p);
    if (e.plots.length < 2) dissolve(e);
  }
  // a change of owner takes plots out of their estate — unless the whole estate changes hands together
  function detach(plots) { plots.forEach((p) => { if (p.estate && !p.estate.plots.every((x) => plots.includes(x))) leaveEstate(p); }); }
  // cut pixels out of a plot; the new piece stays in the same estate while it has the same owner
  function splitOff(p, ids) {
    const np = W.splitCells(p, ids);
    if (!np) return null;
    np.estate = null; np.thumb = null; p.thumb = null;
    if (p.estate) { np.estate = p.estate; p.estate.plots.push(np); }
    if (p.brand.mine) ui.mine.push(np);
    return np;
  }
  // every pixel of the given plots becomes a 1-pixel plot of its own (kept together as an estate)
  function pixelize(plots) {
    const out = [];
    plots.forEach((p) => {
      const box = { f: p.f, i0: p.i0, j0: p.j0, w: p.w, h: p.h };
      W.pixelizePlot(p).forEach((q) => {
        if (q !== p) {
          q.estate = null;
          if (p.estate) { q.estate = p.estate; p.estate.plots.push(q); }
          if (p.brand.mine && !ui.mine.includes(q)) ui.mine.push(q);
        }
        out.push(q);
      });
      G.refreshPlot(box);
    });
    if (out.length > 1 && !out.every((q) => q.estate && q.estate === out[0].estate)) makeEstate(out, plots[0].brand.name);
    return out;
  }
  // fly to pixels, a logo or a whole estate — framed so the whole thing is in view (a single pixel: close up)
  const PIXEL_ZOOM = 1; // closest view: one pixel fills a good part of the screen
  function goTo(plots) {
    closeCard();
    const ext = Math.max(...plots.map((q) => Math.max(q.w, q.h))) * PP.CELL;
    if (plots.length === 1 && plots[0].px === 1) G.flyTo(plots[0].center, PIXEL_ZOOM); // one pixel: right up close
    else G.fitView(plots.map((q) => q.center), ext);
    plots.slice(0, 16).forEach((q, k) => setTimeout(() => G.ping(q.center, '#FFC83D'), 900 + k * 110));
  }
  function renderSpecs() {
    const st = G.stats();
    const rows = [
      ['Pixels on the map', fmt(PP.TOTAL)], ['For sale', fmt(PP.FOR_SALE)], ['Reserved (HQ)', fmt(PP.RESERVED)],
      ['Grid', `6 faces × ${PP.N}²`], ['Claimed plots', fmt(W.plots.length)], ['Terrain chunks', st.chunks],
      ['Terrain triangles', fmt(st.terrainTris)], ['Trees & houses', fmt(st.decorations)],
      ['Built in', window.__timing ? (window.__timing.boot / 1000).toFixed(1) + ' s' : '—'],
    ];
    $('#specs').innerHTML = rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
  }
  function focusPlot(p) {
    goTo([p]);
    clearTimeout(ui.cardT);
    ui.cardT = setTimeout(() => showPlotCard(p), 1250);
  }

  /* =========================================================
     TOOLTIP & CARDS
     ========================================================= */
  function renderTooltip(h) {
    const tt = $('#tooltip');
    if (!h || (G.state.dragging) || ($('.modal.open'))) { tt.classList.remove('on'); return; }
    let html;
    if (h.plot >= 0) {
      const p = W.plots[h.plot];
      html = `<div class="tt-row"><img alt="" src="${thumb(p)}"><div><b>${esc(p.brand.name)}</b><div class="tt-sub">${fmt(p.px)} px · ${esc(p.place)}</div></div></div>`;
    } else if (h.plot === -2) {
      html = '<b>Voxelia HQ</b><div class="tt-sub">Reserved · North Pole</div>';
    } else {
      html = `<b>${TERRAIN(h.kind, h.id)} pixel</b><span class="tt-price">$${h.kind === PP.KIND.WATER ? 2 : 1}</span><div class="tt-sub">Pixel #${fmt(h.id + 1)} · ${esc(W.placeName(h.dir))} · ${PP.fmtLatLon(h.dir)}</div>`;
    }
    if (tt._html !== html) { tt.innerHTML = html; tt._html = html; }
    const r = tt.getBoundingClientRect();
    let x = h.x + 16, y = h.y + 18;
    if (x + r.width > innerWidth - 10) x = h.x - r.width - 14;
    if (y + r.height > innerHeight - 10) y = h.y - r.height - 14;
    tt.style.transform = `translate(${x}px, ${y}px)`;
    tt.classList.add('on');
  }
  function onGlobeClick(c) {
    if (!c) { closeCard(); return; }
    if (ui.join && c.plot >= 0 && ui.join.cluster.has(W.plots[c.plot]) && ui.panel === 'market') { toggleJoinPick(W.plots[c.plot]); return; }
    if (ui.panel === 'claim' && c.plot === -1) {
      // in claim mode a click moves the selection there
      const [f, i, j] = PP.cellFIJ(c.id);
      if (!ui.sel) G.setSelection({ f, i0: i, j0: j, w: 1, h: 1, rect: ui.selTool === 'rect' });
      return; // a box or shape you made is never moved by a stray click
    }
    if (c.plot >= 0) {
      const p = W.plots[c.plot];
      ui.cardCell = c.id;
      if (p.auction && !p.brand.mine) goToAuction(p); // someone's plot on auction → straight to the auction
      else showPlotCard(p, c.id);
    }
    else if (c.plot === -2) showHQCard();
    else showFreeCard(c);
  }
  const cardEl = () => $('#plotCard');
  function openCard(html, bind) {
    const el = cardEl();
    el.innerHTML = `<button class="icon-btn sm pc-close" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>${html}`;
    $('.pc-close', el).addEventListener('click', closeCard);
    bind && bind(el);
    el.classList.add('open');
    if (!ui.cardOpen) { ui.cardOpen = true; updateHero(); layout(); }
  }
  function closeCard() {
    cardEl().classList.remove('open'); clearTimeout(ui.cardT);
    if (ui.cardOpen) { ui.cardOpen = false; updateHero(); layout(); }
  }
  function showPlotCard(p, cell) {
    const b = p.brand;
    if (ui.cardPlot !== p) ui.cardCell = cell;
    if (cell != null) ui.cardCell = cell;
    ui.cardPlot = p;
    const e = p.estate && p.estate.plots.length > 1 ? p.estate : null;
    openCard(`
      <div class="pc-art"><img alt="${esc(b.name)} logo" src="${thumb(p)}"></div>
      <div class="pc-body">
        <h3>${esc(b.name)}${b.featured ? '<span class="badge">Featured</span>' : ''}${b.mine ? '<span class="badge">Yours</span>' : ''}${isDemo(p) ? DEMO : ''}</h3>
        <p>${esc(b.tag || '')} · <a href="#" class="pc-link" data-a="visit">${esc(b.url || '')} ↗</a></p>
        <div class="pc-owner">Owner <b>${b.mine ? 'You' : esc(p.owner || b.name)}</b>${p.review ? '<span class="badge warn">In review</span>' : ''}${p.listing ? `<span class="badge">For sale · $${fmt(p.listing.price)}${p.listing.plots.length > 1 ? ` · lot of ${p.listing.plots.length}` : ''}</span>` : ''}${p.auction ? `<span class="badge hot">Auction${p.auction.plots.length > 1 ? ` · lot of ${p.auction.plots.length}` : ''} · <span data-ends="${p.auction.ends}">${left(p.auction.ends)}</span></span>` : ''}</div>
        <div class="pc-grid">
          <div><small>Pixels</small><b>${fmt(p.px)}</b></div>
          <div><small>${b.mine ? 'You paid' : 'Paid'}</small><b>$${fmt(b.mine ? p.boughtFor || p.paid || p.px : p.paid || p.px)}</b></div>
          <div><small>Location</small><b>${esc(p.place)}</b></div>
          <div><small>Size</small><b>${p.px === 1 ? '1 pixel' : `${p.w} × ${p.h}`}</b></div>
        </div>
        ${e ? `<button class="pc-estate" data-a="estate"><span class="lot-thumbs multi">${e.plots.slice(0, 3).map((q) => `<img alt="" src="${thumb(q)}">`).join('')}</span><span><b>${esc(e.name)}</b><small>Estate · ${e.plots.length} parts · ${fmt(estPx(e))} px · show all</small></span></button>` : ''}
        <div class="pc-actions">${cardActions(p)}</div>
      </div>`, (el) => {
      $('[data-a=offer]', el)?.addEventListener('click', () => requireAuth(() => openOffer(p, W.plot[ui.cardCell] === p.idx ? ui.cardCell : null), 'Create an account to make offers'));
      $('[data-a=estate]', el)?.addEventListener('click', () => { goTo(e.plots); if (b.mine) { setMineView('estates'); ui.hlEstate = e; openPanel('mine'); } });
      $('[data-a=buy]', el)?.addEventListener('click', () => requireAuth(() => openTrade('buy', p), 'Create an account to buy pixels'));
      $('[data-a=bid]', el)?.addEventListener('click', () => requireAuth(() => openTrade('bid', p), 'Create an account to bid'));
      $('[data-a=sell]', el)?.addEventListener('click', () => openTrade('sell', p, 'fixed'));
      $('[data-a=auction]', el)?.addEventListener('click', () => openTrade('sell', p, 'auction'));
      $('[data-a=unlist]', el)?.addEventListener('click', () => { cancelLot(p.listing); toast('<b>Listing removed</b>', { plain: true }); showPlotCard(p); renderMarket(); });
      $('[data-a=goauction]', el)?.addEventListener('click', () => goToAuction(p, true));
      $('[data-a=buyall]', el)?.addEventListener('click', () => requireAuth(() => openBuy(otherFixedFrom(p.listing.seller)), 'Create an account to buy pixels'));
      $('[data-a=edit]', el)?.addEventListener('click', () => editPlot(p));
      $$('[data-a=visit]', el).forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); visitSite(p); }));
      $('[data-a=fly]', el)?.addEventListener('click', () => G.flyTo(p.center, Math.max(G.state.zT, 0.55)));
    });
  }
  function showHQCard() {
    openCard(`
      <div class="pc-art"><div class="free-ico"><svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/><rect x="13.5" y="3" width="7" height="7" rx="1.5"/></svg></div></div>
      <div class="pc-body"><h3>Voxelia HQ</h3><p>The ${fmt(PP.RESERVED)} pixels on the HQ island are ours, which leaves exactly ${fmt(PP.FOR_SALE)} for you.</p>
      <div class="pc-actions"><button class="btn btn-primary" data-open-claim>Claim your own</button></div></div>`, (el) => {
      $('[data-open-claim]', el).addEventListener('click', () => openPanel('claim'));
    });
  }
  // a selection that is exactly one whole free islet
  const wholeIslet = (sel) => !!sel && sel.islet != null && W.islets[sel.islet] && (sel.px || 0) === W.islets[sel.islet].size && (sel.status || {}).ok;
  const selPrice = (sel, px, water) => (wholeIslet(sel) ? px * PP.ISLET_RATE : PP.priceOf(px, water));
  function selectIslet(it) {
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    const xy = it.cells.map((c) => PP.cellXY(c));
    for (const [x, y] of xy) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const w = x1 - x0 + 1, h = y1 - y0 + 1, mask = new Uint8Array(w * h);
    for (const [x, y] of xy) mask[(y - y0) * w + (x - x0)] = 255;
    brushReset();
    const sel = { f: 0, i0: x0, j0: y0, w, h, mask, islet: it.id };
    G.setSelection(sel);
    G.fitView([PP.toWorld(x0, y0), PP.toWorld(x1 + 1, y1 + 1)]);
  }
  function showFreeCard(c) {
    const kind = TERRAIN(W.kind[c.id], c.id), islet = W.freeIslet(c.id);
    openCard(`
      <div class="pc-art"><div class="free-ico"><svg viewBox="0 0 24 24"><rect x="4.5" y="4.5" width="15" height="15" rx="2.5"/><path d="M12 8.5v7M8.5 12h7"/></svg></div></div>
      <div class="pc-body"><h3>This pixel is free</h3><p>${kind} · ${esc(W.placeName(c.dir))} · ${PP.fmtLatLon(c.dir)}</p>
        <div class="pc-grid"><div><small>Price</small><b>${W.kind[c.id] === PP.KIND.WATER ? '$5 · platform' : '$1'}</b></div><div><small>Terrain</small><b>${esc(kind)}</b></div></div>
        ${islet ? `<div class="pc-islet"><b>This whole islet is free</b><small>${fmt(islet.size)} px · $${fmt(islet.size * PP.ISLET_RATE)} · $${PP.ISLET_RATE} a pixel — the whole islet is yours</small><button class="btn btn-soft wide" data-a="islet">Buy the whole islet</button></div>` : ''}
        <div class="pc-actions"><button class="btn btn-primary" data-a="claim">Claim around here</button><button class="btn btn-ghost" data-a="zoom">Zoom in</button></div></div>`, (el) => {
      if (islet) $('[data-a=islet]', el).addEventListener('click', () => { openPanel('claim'); selectIslet(islet); PP.track('islet', { px: islet.size }); });
      $('[data-a=claim]', el).addEventListener('click', () => {
        openPanel('claim');
        const [f, i, j] = PP.cellFIJ(c.id);
        brushReset();
        G.setSelection({ f, i0: i, j0: j, w: 1, h: 1, rect: ui.selTool === 'rect' }); // just this pixel, grow it from here
        G.flyTo(c.dir, PIXEL_ZOOM); // fly right up to the pixel you picked
      });
      $('[data-a=zoom]', el).addEventListener('click', () => G.flyTo(c.dir, Math.min(1, G.state.zT + 0.3)));
    });
  }

  /* =========================================================
     CLAIM FLOW
     ========================================================= */
  function enterClaim() {
    ui.spinBefore = G.state.autoSpin;
    setSpin(false);
    if (ui.edit) { // editing pixels you already own: their shape is fixed, you change the picture
      const p = ui.edit;
      body.classList.add('editing');
      $('#panelTitle').textContent = 'Edit your pixels';
      brushReset();
      G.setSelection({ f: p.f, i0: p.i0, j0: p.j0, w: p.w, h: p.h, mask: p.mask, edit: p.idx });
      setArtMode('draw');
      $('#selHud').classList.add('open');
      goTo([p]);
      return;
    }
    // nothing is picked for you: a click takes one pixel, a drag paints or draws a box
    if (!ui.sel) { G.zoomTo(Math.max(G.state.zT, 0.6)); onSelection(null); } else onSelection(ui.sel);
    $('#selHud').classList.toggle('open', !!ui.sel);
    setSelectMode(ui.artMode !== 'draw'); // in Claim, dragging on the globe picks pixels (or paints them in Draw)
  }
  function leaveClaim() {
    if (ui.edit) endEdit();
    setSelectMode(false); G.setMode('explore'); $('#selectHint').classList.remove('open');
    $('#selHud').classList.remove('open');
    if (ui.spinBefore) setSpin(true);
    if (ui.sel) { G.setSelection(null); G.setSelectionImage(null); ui.previewKey = ''; }
  }
  // ----- editing pixels you own -----
  function editPlot(p) {
    if (p.review) { toast('<b>Still in review</b><small>You can edit it as soon as it\'s approved.</small>', { plain: true }); return; }
    closeCard();
    resetArtForm();
    ui.edit = p;
    ui.art = { w: p.w, h: p.h, data: plotArt(p) };
    $('#brandName').value = p.brand.name || '';
    $('#brandUrl').value = p.brand.realUrl ? p.brand.url : '';
    openPanel('claim');
  }
  // a plot's current picture; pixels that still show the planet come back as empty (transparent)
  function plotArt(p) {
    const d = new Uint8ClampedArray(p.w * p.h * 4), g = W.ground;
    for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
      const j = p.j0 + p.h - 1 - y;
      if (p.mask && !p.mask[(j - p.j0) * p.w + x]) continue;
      const c = PP.cellId(p.f, p.i0 + x, j), s = c * 4, o = (y * p.w + x) * 4;
      d[o] = W.tex[s]; d[o + 1] = W.tex[s + 1]; d[o + 2] = W.tex[s + 2];
      d[o + 3] = g && W.tex[s] === g[c * 3] && W.tex[s + 1] === g[c * 3 + 1] && W.tex[s + 2] === g[c * 3 + 2] ? 0 : 255;
    }
    return d;
  }
  function saveEdit() {
    const p = ui.edit, sel = ui.sel;
    if (!p || !sel) return;
    const raw = new Uint8ClampedArray(artData(sel.w, sel.h));
    const name = $('#brandName').value.trim(), url = $('#brandUrl').value.trim();
    if (name) p.brand.name = name;
    if (url) { p.brand.url = url.replace(/^https?:\/\//, ''); p.brand.realUrl = true; }
    pushLot(p, raw);
    endEdit();
    openPanel('mine');
    moderate(p, raw);
    goTo([p]);
  }
  function endEdit() {
    ui.edit = null;
    body.classList.remove('editing');
    resetArtForm();
    $('#brandName').value = ''; $('#brandUrl').value = '';
    $('#checkoutBtn').textContent = 'Continue to checkout'; $('#hudDone').textContent = 'Done';
    if (ui.sel) { G.setSelection(null); G.setSelectionImage(null); ui.previewKey = ''; }
    if (ui.artMode === 'draw') setArtMode('upload');
  }
  function resetArtForm() {
    ui.logoImg = null; ui.logoNotes = []; ui.logoVer++; ui.previewKey = '';
    $('#fileInput').value = ''; $('#logoPreview').hidden = true; $('#drop').classList.remove('has-img');
    ui.art = null; ui.px.undo = []; $('#autoNote').hidden = true; $('#editLogoBtn').hidden = true;
  }
  // take the picture off: the pixels stay yours and show the planet again
  function removePicture() {
    if (ui.logoImg) { ui.logoImg = null; ui.logoNotes = []; ui.logoVer++; $('#fileInput').value = ''; $('#logoPreview').hidden = true; $('#drop').classList.remove('has-img'); $('#autoNote').hidden = true; $('#editLogoBtn').hidden = true; }
    if (ui.sel) {
      if (ui.art && ui.art.w === ui.sel.w && ui.art.h === ui.sel.h) { pxBegin(); ui.art.data.fill(0); }
      else { ui.art = { w: ui.sel.w, h: ui.sel.h, data: new Uint8ClampedArray(ui.sel.w * ui.sel.h * 4) }; ui.px.undo = []; }
    } else ui.art = null;
    ui.artVer++;
    refreshPreview(true);
    toast(`<b>Picture removed</b><small>${ui.edit ? 'Save to show the bare ground on your pixels' : 'Your pixels show the map as it is'} — they stay ${ui.edit ? 'yours' : 'selected'}.</small>`, { plain: true });
  }
  function setSelectMode(on) {
    G.setMode(on ? 'select' : ui.artMode === 'draw' && ui.panel === 'claim' ? 'paint' : 'explore');
    $('#drawBtn').classList.toggle('on', on);
    $('#drawBtn').lastChild.textContent = on ? 'Selecting… drag on the map' : 'Select on the map';
    updateSelectHint();
    updateExploreHint();
    if (on) closeCard();
    updateHero(); layout();
  }
  function onSelection(sel) {
    const hadRect = !!(ui.sel && ui.sel.rect), first = !ui.sel;
    // a click that takes your first pixel flies right up to it (once you let go, so a paint stroke is never interrupted)
    if (first && sel && sel.edit == null) ui.pixelFly = true;
    if (sel && (sel.px || sel.w * sel.h) > 1) ui.pixelFly = false;
    ui.sel = sel;
    if (G.state.mode === 'select' && hadRect !== !!(sel && sel.rect)) updateSelectHint();
    const st = $('#selStatus'), hud = $('#selHud');
    if (!sel) {
      st.className = 'sel-status'; st.textContent = ui.selTool === 'brush' ? 'No pixels yet — paint some on the map.' : 'No area yet — drag a box on the map.';
      $('#sumBreak').textContent = '0 px'; $('#sumTotal').textContent = '$0';
      $('#checkoutBtn').disabled = true; hud.classList.remove('open');
      return;
    }
    const px = sel.px || sel.w * sel.h, s = sel.status, water = s.water || 0, price = selPrice(sel, px, water);
    sel.price = price;
    $('#selW').value = sel.w; $('#selH').value = sel.h;
    $('#sumBreak').innerHTML = wholeIslet(sel) ? `Whole islet · ${fmt(px)} px × $${PP.ISLET_RATE}` : water
      ? `${fmt(px - water)} land × $1<br>${fmt(water)} ocean × $5 <span class="muted">(platform)</span>`
      : `${fmt(px)} px × $1`;
    $('#sumTotal').textContent = '$' + fmt(price);
    $('#hudDims').textContent = px === 1 ? '1 pixel' : sel.rect ? `${sel.w} × ${sel.h}` : 'Custom shape';
    const share = px / PP.FOR_SALE * 100;
    $('#hudPx').textContent = fmt(px) + ' px' + (water ? ` · ${fmt(water)} ocean` : '') + ` · ${share < 0.01 ? '<0.01' : share.toFixed(share < 1 ? 2 : 1)}% of the map`;
    $('#hudPrice').textContent = '$' + fmt(price);
    const center = selCenter(sel);
    sel.place = W.placeName(center);
    sel.center = center;
    if (s.ok) {
      st.className = 'sel-status ok';
      st.innerHTML = `<span>✓</span><span><b>${sel.skipped ? `${fmt(px)} free pixels` : `All ${fmt(px)} pixels are free`}</b> · ${esc(sel.place)}${sel.skipped ? `<br>${fmt(sel.skipped)} taken pixels inside the box are left out.` : ''}${s.water ? `<br>${fmt(s.water)} ocean pixels become a floating platform ($5 each).` : ''}</span>`;
    } else {
      st.className = 'sel-status bad';
      const why = s.reason === 'empty' ? (sel.rect ? 'No free pixels in this box — move it a little.' : 'Paint some free pixels on the map.') : s.reason === 'reserved' ? 'Overlaps the Voxelia HQ island.'
        : s.reason === 'taken' ? `<b>${fmt(s.taken)} pixel${s.taken === 1 ? '' : 's'} here already belong to ${s.owners.slice(0, 3).map((o) => (W.plots[o].brand.mine ? 'you' : esc(W.plots[o].brand.name))).join(', ')}${s.owners.length > 3 ? ' and others' : ''}</b> (shown in red). Move or shrink the box to buy.`
          : 'Too close to a map edge.';
      st.innerHTML = `<span>!</span><span>${why}</span>`;
    }
    hud.classList.toggle('bad', !s.ok);
    $('#hudDone').disabled = !s.ok;
    $('#checkoutBtn').disabled = !s.ok;
    $('#checkoutBtn').textContent = s.ok ? `Continue — $${fmt(price)}` : 'Area unavailable';
    if (sel.edit != null) { // editing your own pixels: nothing to pay
      const p = W.plots[sel.edit];
      st.className = 'sel-status ok';
      st.innerHTML = `<span>✎</span><span><b>Editing ${esc(p.brand.name)}</b> · ${fmt(px)} pixels<br>Draw on them, upload a new picture, or erase pixels to leave them empty.</span>`;
      $('#hudDims').textContent = 'Editing ' + p.brand.name; $('#hudPx').textContent = `${fmt(px)} px · free to change`; $('#hudPrice').textContent = '';
      $('#checkoutBtn').disabled = false; $('#checkoutBtn').textContent = 'Save changes'; $('#hudDone').textContent = 'Save'; $('#hudDone').disabled = false;
      hud.classList.remove('bad');
    } else $('#hudDone').textContent = 'Done';
    if (ui.panel === 'claim' || G.state.mode === 'select') hud.classList.add('open');
    const steps = $$('.steps li');
    steps[0].classList.add('on');
    steps[1].classList.toggle('on', !!ui.logoImg || (ui.artMode === 'draw' && !!ui.art));
    steps[2].classList.toggle('on', !!$('#brandName').value.trim());
    refreshPreview();
  }
  // middle of an area (falls back to its first pixel when the middle is off the planet)
  function selCenter(sel) {
    const d = PP.unfoldToDir(sel.f, sel.i0 + sel.w / 2, sel.j0 + sel.h / 2);
    if (d && W.plot[PP.dirToCell(d[0], d[1], d[2])] === -1) return d;
    for (let y = 0; y < sel.h; y++) for (let x = 0; x < sel.w; x++) {
      if (sel.mask && !sel.mask[y * sel.w + x]) continue;
      const c = PP.unfoldCell(sel.f, sel.i0 + x, sel.j0 + y);
      if (c >= 0) return d && !sel.mask ? d : PP.cellCenter(c);
    }
    return d || PP.faceDir(sel.f, N2, N2);
  }
  const N2 = PP.N / 2;
  // render the buyer's artwork at its real pixel size and show it on the globe
  let previewRaf = 0;
  function refreshPreview(force) {
    if (force) ui.previewKey = '';
    if (previewRaf) return;
    previewRaf = requestAnimationFrame(() => {
      previewRaf = 0;
      if (!ui.sel) return;
      const { w, h } = ui.sel;
      const name = $('#brandName').value.trim();
      const key = [w, h, ui.sel.px, ui.sel.f, ui.sel.i0, ui.sel.j0, ui.fit, ui.bg, ui.logoVer, ui.artMode, ui.artVer, ui.edit ? ui.edit.idx : -1].join('|');
      if (key === ui.previewKey) return;
      ui.previewKey = key;
      const cv = previewCanvas(w, h);
      G.setSelectionImage(cv);
      ui.previewCanvas = cv;
      showLogoNote();
      if (ui.artMode === 'draw') renderEditor();
      if (ui.logoImg) {
        const pc = $('#logoPreview');
        pc.width = w; pc.height = h; pc.getContext('2d').drawImage(cv, 0, 0);
        const sc = Math.min(260 / w, 110 / h);
        pc.style.width = Math.round(w * sc) + 'px'; pc.style.height = Math.round(h * sc) + 'px';
      }
    });
  }
  // the picture for the chosen pixels (RGBA, row 0 = top); alpha 0 = an empty pixel that shows the planet
  function artData(w, h) {
    if (ui.artMode === 'draw' || (ui.edit && !ui.logoImg)) { ensureArt(w, h); return ui.art.data; }
    if (ui.logoImg) return uploadArt(w, h);
    return new Uint8ClampedArray(w * h * 4);
  }
  function previewCanvas(w, h) {
    const data = artData(w, h);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    paintPreview(cv, data);
    return cv;
  }
  // when editing, the plot's pixels currently hold the old picture, so empty ones are drawn with their ground
  function paintPreview(cv, data) {
    const w = cv.width, h = cv.height;
    const shown = ui.edit ? withGround(data, w, h, 255) : new Uint8ClampedArray(data);
    cv.getContext('2d').putImageData(new ImageData(shown, w, h), 0, 0);
    cv._data = data;
    ui.hasPicture = hasInk(data);
    $('#artRemove').hidden = !ui.hasPicture && !ui.logoImg;
    $('#artSplit').hidden = !(ui.edit && ui.edit.px > 1);
    $('#artJoin').hidden = !(ui.edit && joinCluster(ui.edit).length > 1);
  }
  /* ---------- join split pixels back: pick which ones, they must touch with no gap ---------- */
  // can this piece of yours be joined? not while it's in review or on the market
  const joinable = (q) => q && q.brand.mine && !q.merged && !q.review && !q.listing && !q.auction;
  // all your pieces that touch this one side by side, directly or through each other (same side of the planet)
  function joinCluster(p) {
    if (!joinable(p)) return [p];
    const seen = new Set([p]), stack = [p];
    while (stack.length) {
      const q = stack.pop();
      for (const c of W.cellsOf(q)) for (let e = 0; e < 4; e++) {
        const m = W.nb(c, e), k = W.plot[m];
        if (k < 0) continue;
        const r = W.plots[k];
        if (!seen.has(r) && r.f === p.f && joinable(r)) { seen.add(r); stack.push(r); }
      }
      if (seen.size > 5000) break;
    }
    return [...seen];
  }
  function startJoin(p) {
    const cluster = joinCluster(p);
    if (cluster.length < 2) { toast('<b>Nothing to join with</b><small>None of your other pixels touch this one.</small>', { plain: true }); return; }
    endEdit();
    ui.join = { from: p, cluster: new Set(cluster) };
    ui.checked = new Set([p]); ui.ownAll = false;
    setMineView('pixels'); openPanel('mine'); renderMine();
    toast('<b>Pick the pixels to join</b><small>Tick them in the list or tap them on the map. They must touch each other — no gaps.</small>', { plain: true, ms: 6000 });
    goTo(cluster);
  }
  function endJoin() { ui.join = null; ui.checked = new Set(); renderMine(); }
  function toggleJoinPick(q) {
    if (ui.checked.has(q)) ui.checked.delete(q); else ui.checked.add(q);
    G.ping(q.center, ui.checked.has(q) ? '#18C97A' : '#FF5A5A');
    renderOwn(); updateMergeBar();
  }
  // Edit → split a logo into separate pixels: the picture stays, every pixel can be sold on its own
  function splitEdited() {
    const p = ui.edit;
    if (!p || p.px < 2) return;
    if (p.listing || p.auction) { toast('<b>It\'s on the market</b><small>Cancel the listing or wait for the auction to end, then split it.</small>', { plain: true }); return; }
    if (!confirm(`Split "${p.brand.name}" into ${fmt(p.px)} separate pixels?\n\nThe picture stays the same. Each pixel can then be sold, auctioned or joined with its neighbours on its own.`)) return;
    const n = p.px;
    endEdit();
    PP.track('split', { px: n });
    const parts = pixelize([p]);
    ui.checked = new Set();
    setMineView('pixels'); openPanel('mine'); renderMine();
    toast(`<b>Split into ${fmt(n)} pixels</b><small>The picture stays. Sell them one by one, or tick neighbours and press “Join into one”.</small>`, { plain: true });
    goTo(parts.slice(0, 1).concat(parts.length > 1 ? [parts[parts.length - 1]] : []));
  }
  function hasInk(d) { for (let o = 3; o < d.length; o += 4) if (d[o] > 127) return true; return false; }
  // the planet's own colour under each pixel of the current selection
  let groundCache = { key: '', data: null };
  function selGround(w, h) {
    const s = ui.sel, key = s ? [s.f, s.i0, s.j0, w, h].join('|') : '';
    if (groundCache.key === key) return groundCache.data;
    const d = new Uint8ClampedArray(w * h * 4), t = [0, 0, 0];
    if (s) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const c = PP.unfoldCell(s.f, s.i0 + x, s.j0 + h - 1 - y);
      if (c < 0) continue;
      const o = (y * w + x) * 4;
      if (W.plot[c] >= 0 && W.ground) { d[o] = W.ground[c * 3]; d[o + 1] = W.ground[c * 3 + 1]; d[o + 2] = W.ground[c * 3 + 2]; }
      else { W.topColor(c, t); d[o] = t[0]; d[o + 1] = t[1]; d[o + 2] = t[2]; }
      d[o + 3] = 255;
    }
    groundCache = { key, data: d };
    return d;
  }
  function withGround(data, w, h, alpha) {
    const g = selGround(w, h), out = new Uint8ClampedArray(data);
    for (let o = 0; o < out.length; o += 4) if (out[o + 3] < 128) { out[o] = g[o]; out[o + 1] = g[o + 1]; out[o + 2] = g[o + 2]; out[o + 3] = alpha; }
    return out;
  }
  // Fit: the whole logo, upright, inside the biggest rectangle that fits in your shape (the rest gets its background)
  // Fill: the logo covers every pixel of the shape
  function uploadArt(w, h) {
    const sel = ui.sel;
    if (ui.fit === 'contain' && sel && sel.mask && sel.w === w && sel.h === h) {
      const r = innerRect(sel.mask, w, h);
      if (r && r.w * r.h >= 0.3 * (sel.px || 1)) {
        const out = new Uint8ClampedArray(w * h * 4), bg = hexToRGB(ui.bg);
        for (let o = 0; o < out.length; o += 4) { out[o] = bg[0]; out[o + 1] = bg[1]; out[o + 2] = bg[2]; out[o + 3] = 255; }
        const part = PP.pixelateHQ(ui.logoImg, r.w, r.h, 'contain', ui.bg, ui.logoPal);
        ui.logoRows = Math.round(Math.min(r.h, r.w / (ui.logoImg.width / ui.logoImg.height)));
        const top = h - (r.y + r.h); // mask rows count from the bottom, the picture's rows from the top
        for (let y = 0; y < r.h; y++) out.set(part.subarray(y * r.w * 4, (y + 1) * r.w * 4), ((top + y) * w + r.x) * 4);
        return out;
      }
    }
    const asp = ui.logoImg.width / ui.logoImg.height;
    ui.logoRows = Math.round(ui.fit === 'contain' ? Math.min(h, w / asp) : h);
    return PP.pixelateHQ(ui.logoImg, w, h, ui.fit, ui.bg, ui.logoPal);
  }
  function showLogoNote() {
    const note = $('#autoNote'), notes = (ui.logoNotes || []).slice();
    if (ui.sel) notes.push(`fitted upright to your ${fmt(ui.sel.px || ui.sel.w * ui.sel.h)} pixels`);
    if (!ui.logoImg || ui.artMode !== 'upload') { note.hidden = true; return; }
    note.hidden = !notes.length && !(ui.logoRows < 14);
    note.innerHTML = (notes.length ? '✨ ' + notes.join(' · ').replace(/^./, (c) => c.toUpperCase()) : '')
      + (ui.sel && ui.logoRows < 14 ? `<div class="note-tip">Your logo gets ${ui.logoRows} rows of pixels. 16 or more make lettering sharp — make the area a bit taller${ui.sel.mask && ui.fit === 'contain' ? ', paint it fuller, or switch to <b>Fill</b>' : ''}.</div>` : '');
  }
  const hexToRGB = (hx) => [1, 3, 5].map((i) => parseInt((hx || '#ffffff').slice(i, i + 2), 16));
  // largest fully selected rectangle in a mask (histogram method, O(w*h)); y counts mask rows
  function innerRect(mask, w, h) {
    const hist = new Int32Array(w), st = new Int32Array(w + 1);
    let best = null, bestA = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) hist[x] = mask[y * w + x] ? hist[x] + 1 : 0;
      let sp = 0;
      for (let x = 0; x <= w; x++) {
        const hx = x < w ? hist[x] : 0;
        while (sp && hist[st[sp - 1]] >= hx) {
          const H = hist[st[--sp]], x0 = sp ? st[sp - 1] + 1 : 0, W = x - x0;
          // prefer wide, logo-shaped boxes over tall slivers of the same area
          const A = W * H * (W >= H ? 1 : 0.92);
          if (H && A > bestA) { bestA = A; best = { x: x0, y: y - H + 1, w: W, h: H }; }
        }
        st[sp++] = x;
      }
    }
    return best;
  }
  function loadLogo(file) {
    if (!/^image\//.test(file.type)) { toast('<b>That file isn\'t an image</b><small>Use PNG, JPG, SVG or WebP.</small>', { plain: true }); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const prep = PP.prepareLogo(img);
        ui.logoImg = prep.canvas; ui.logoVer++; ui.art = null;
        // whole logo, on the colour it was drawn on
        ui.fit = 'contain';
        $$('#fitRow .seg button').forEach((x) => x.classList.toggle('on', x.dataset.fit === 'contain'));
        if (prep.bg) { ui.bg = prep.bg; $('#bgColor').value = prep.bg; }
        $('#logoPreview').hidden = false;
        $('#drop').classList.add('has-img');

        if (!$('#brandName').value) $('#brandName').value = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').slice(0, 28);
        // the picture is placed upright inside the pixels you chose; the area never changes by itself
        ui.logoPal = prep.palette;
        const notes = [];
        if (prep.trimmed) notes.push('empty margins trimmed');
        if (prep.palette) notes.push(`${prep.palette.length} colours kept crisp`);
        if (prep.bg) notes.push('background colour matched');
        ui.logoNotes = notes;
        showLogoNote();
        $('#editLogoBtn').hidden = false;
        if (ui.artMode !== 'upload') setArtMode('upload');
        refreshPreview(true);
        onSelection(ui.sel);
      };
      img.onerror = () => toast('<b>Couldn\'t read that image</b>', { plain: true });
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }
  /* =========================================================
     ARTWORK: pixel editor (in the panel and right on the globe)
     ========================================================= */
  const PALETTE = ['#111827', '#FFFFFF', '#9CA3AF', '#4F7DFF', '#7B5CFF', '#B05CFF', '#EC4899', '#EF4444', '#F97316',
    '#FACC15', '#FDE68A', '#22C55E', '#14B8A6', '#0EA5E9', '#1E3A8A', '#7C2D12', '#F5D0A9'];
  function updateSelectHint() {
    const h = $('#selectHint'), m = G.state.mode;
    h.innerHTML = m === 'paint'
      ? '<kbd>Drag</kbd> draw · <kbd>Right-drag</kbd> move the map · <kbd>Scroll</kbd> zoom'
      : ui.selTool === 'brush'
        ? '<kbd>Click</kbd> one pixel · <kbd>Drag</kbd> paint · <kbd>Alt</kbd>+drag erase · <kbd>Right-drag</kbd> move · <kbd>Scroll</kbd> zoom'
        : ui.sel && ui.sel.rect
          ? '<kbd>Handles</kbd> resize · <kbd>Drag inside</kbd> move · <kbd>Drag outside</kbd> turn · <kbd>←↑→↓</kbd> nudge · <kbd>Shift</kbd>+<kbd>←↑→↓</kbd> size'
          : '<kbd>Click</kbd> one pixel · <kbd>Drag</kbd> draw a box · <kbd>Right-drag</kbd> move · <kbd>Scroll</kbd> zoom';
    h.classList.toggle('open', m === 'select' || m === 'paint');
  }
  function wireArt() {
    $$('#artTabs button').forEach((b) => b.addEventListener('click', () => setArtMode(b.dataset.art)));
    $('#editLogoBtn').addEventListener('click', () => {
      if (!ui.sel) { toast('<b>Choose your pixels first</b><small>Then touch up the logo pixel by pixel.</small>', { plain: true }); return; }
      ui.art = null; setArtMode('draw');
      toast('<b>Touch up mode</b><small>Your logo is in the editor. Fix any pixel with the pen, here or right on the map.</small>', { plain: true });
    });
    $$('#pxTools [data-tool-px]').forEach((b) => b.addEventListener('click', () => setPxTool(b.dataset.toolPx)));
    $('#penWidth').addEventListener('input', (e) => { ui.px.size = +e.target.value; $('#penWidthVal').textContent = ui.px.size + ' px'; });
    $('#pxUndo').addEventListener('click', pxUndo);
    $('#pxClear').addEventListener('click', () => {
      if (!ui.art) return;
      pxBegin(); ui.art.data.fill(0); pxChanged();
    });
    const pal = $('#pxPalette');
    PALETTE.forEach((c) => {
      const b = document.createElement('button'); b.style.background = c; b.dataset.c = c; b.title = c; b.setAttribute('aria-label', 'Colour ' + c);
      b.addEventListener('click', () => setPxColor(c));
      pal.appendChild(b);
    });
    const custom = document.createElement('label'); custom.title = 'Any colour';
    custom.innerHTML = '<input type="color" value="#4F7DFF" aria-label="Custom colour">';
    $('input', custom).addEventListener('input', (e) => setPxColor(e.target.value));
    pal.appendChild(custom);
    setPxColor(ui.px.color);
    // drawing in the panel
    const cv = $('#pxCanvas');
    const at = (e) => {
      const r = cv.getBoundingClientRect();
      return [Math.floor((e.clientX - r.left) / r.width * cv.width), Math.floor((e.clientY - r.top) / r.height * cv.height)];
    };
    let drawing = false;
    cv.addEventListener('pointerdown', (e) => {
      if (!ui.art) return;
      cv.setPointerCapture(e.pointerId); drawing = true;
      pxBegin(); const [x, y] = at(e); pxApply(x, y, true);
    });
    cv.addEventListener('pointermove', (e) => { if (drawing) { const [x, y] = at(e); pxApply(x, y, false); } });
    const stop = () => { drawing = false; ui.px.last = null; };
    cv.addEventListener('pointerup', stop); cv.addEventListener('pointercancel', stop);
    // drawing on the globe: the selection's own pixels are the canvas
    G.on('paint', (p) => {
      const s = ui.sel;
      if (!s || !ui.art) return;
      const u = PP.unfoldDir(s.f, p.dir[0], p.dir[1], p.dir[2]);
      if (!u) return;
      const x = Math.floor(u.x) - s.i0, y = s.j0 + s.h - 1 - Math.floor(u.y);
      if (x < 0 || y < 0 || x >= s.w || y >= s.h) { if (!p.start) ui.px.last = null; return; }
      if (s.mask && !s.mask[(s.h - 1 - y) * s.w + x] && !p.start) return;
      if (p.start) pxBegin();
      pxApply(x, y, !!p.start);
    });
    G.on('paintEnd', () => { ui.px.last = null; });
    // shortcuts while drawing
    window.addEventListener('keydown', (e) => {
      if (ui.artMode !== 'draw' || ui.panel !== 'claim' || /input|textarea/i.test(document.activeElement.tagName)) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); pxUndo(); return; }
      const k = { b: 'pen', e: 'erase', g: 'fill', i: 'pick' }[e.key.toLowerCase()];
      if (k && !e.metaKey && !e.ctrlKey) setPxTool(k);
    });
  }
  function setArtMode(m) {
    ui.artMode = m;
    $$('#artTabs button').forEach((b) => b.classList.toggle('on', b.dataset.art === m));
    $$('.art-pane').forEach((p) => { p.hidden = p.dataset.artpane !== m; });
    if (m === 'draw' && ui.sel) ensureArt(ui.sel.w, ui.sel.h);
    if (ui.panel === 'claim') setSelectMode(false);
    ui.artVer++;
    refreshPreview(true);
    onSelection(ui.sel);
  }
  function setPxTool(t) { ui.px.tool = t; $$('#pxTools [data-tool-px]').forEach((b) => b.classList.toggle('on', b.dataset.toolPx === t)); }
  function setPxColor(c) {
    ui.px.color = c.toUpperCase();
    $$('#pxPalette button').forEach((b) => b.classList.toggle('on', b.dataset.c === ui.px.color));
    if (ui.px.tool === 'erase' || ui.px.tool === 'pick') setPxTool('pen');
  }
  // the drawing always matches the area: start from the logo (or blank), resample if the area is resized
  function ensureArt(w, h) {
    const a = ui.art;
    if (a && a.w === w && a.h === h) return;
    const data = new Uint8ClampedArray(w * h * 4);
    if (a) {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const sx = Math.min(a.w - 1, Math.floor(x * a.w / w)), sy = Math.min(a.h - 1, Math.floor(y * a.h / h));
        data.set(a.data.subarray((sy * a.w + sx) * 4, (sy * a.w + sx) * 4 + 4), (y * w + x) * 4);
      }
    } else if (ui.logoImg) data.set(uploadArt(w, h));
    // else: all empty, your pixels show the planet until you draw
    ui.art = { w, h, data };
    ui.px.undo = [];
  }
  function renderEditor() {
    const a = ui.art, cv = $('#pxCanvas');
    if (!a) return;
    if (cv.width !== a.w || cv.height !== a.h) { cv.width = a.w; cv.height = a.h; }
    const fits = ui.sel && ui.sel.w === a.w && ui.sel.h === a.h;
    const shown = fits ? withGround(a.data, a.w, a.h, 255) : new Uint8ClampedArray(a.data), m = fits && ui.sel.mask ? ui.sel.mask : null;
    if (m) for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) if (!m[(a.h - 1 - y) * a.w + x]) shown[(y * a.w + x) * 4 + 3] = 38; // outside your shape
    cv.getContext('2d').putImageData(new ImageData(shown, a.w, a.h), 0, 0);
    const room = Math.max(120, ($('.px-stage') && $('.px-stage').clientWidth || 280) - 18);
    const sc = Math.min(room / a.w, 220 / a.h, 24);
    cv.style.width = Math.round(a.w * sc) + 'px'; cv.style.height = Math.round(a.h * sc) + 'px';
  }
  const hexRGB = (c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  function pxBegin() {
    if (!ui.art) return;
    ui.px.undo.push(ui.art.data.slice());
    if (ui.px.undo.length > 40) ui.px.undo.shift();
    ui.px.last = null;
  }
  function pxUndo() { const u = ui.px.undo.pop(); if (u && ui.art && u.length === ui.art.data.length) { ui.art.data.set(u); pxChanged(); } }
  function pxApply(x, y, first) {
    const a = ui.art; if (!a) return;
    const t = ui.px.tool;
    if (t === 'pick') {
      if (x < 0 || y < 0 || x >= a.w || y >= a.h) return;
      const o = (y * a.w + x) * 4;
      if (a.data[o + 3] < 128) { ui.px.undo.pop(); return; } // an empty pixel has no colour to pick
      setPxColor('#' + [a.data[o], a.data[o + 1], a.data[o + 2]].map((v) => v.toString(16).padStart(2, '0')).join(''));
      ui.px.undo.pop(); return;
    }
    if (t === 'fill') { if (first) { floodFill(x, y, hexRGB(ui.px.color)); pxChanged(); } return; }
    const col = t === 'erase' ? null : hexRGB(ui.px.color); // the eraser empties pixels: they show the planet again
    const last = ui.px.last || [x, y];
    // Bresenham, so quick strokes never leave gaps
    let x0 = last[0], y0 = last[1];
    const dx = Math.abs(x - x0), dy = -Math.abs(y - y0), sx = x0 < x ? 1 : -1, sy = y0 < y ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      stamp(x0, y0, col);
      if (x0 === x && y0 === y) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
    ui.px.last = [x, y];
    pxChanged();
  }
  function stamp(cx, cy, col) {
    const a = ui.art, s = ui.px.size, h0 = Math.floor((s - 1) / 2);
    for (let y = cy - h0; y < cy - h0 + s; y++) for (let x = cx - h0; x < cx - h0 + s; x++) {
      if (x < 0 || y < 0 || x >= a.w || y >= a.h) continue;
      const o = (y * a.w + x) * 4;
      if (!col) { a.data[o] = a.data[o + 1] = a.data[o + 2] = a.data[o + 3] = 0; continue; }
      a.data[o] = col[0]; a.data[o + 1] = col[1]; a.data[o + 2] = col[2]; a.data[o + 3] = 255;
    }
  }
  function floodFill(x, y, col) {
    const a = ui.art; if (x < 0 || y < 0 || x >= a.w || y >= a.h) return;
    const d = a.data, o0 = (y * a.w + x) * 4, t = [d[o0], d[o0 + 1], d[o0 + 2], d[o0 + 3]];
    if (t[3] > 127 && t[0] === col[0] && t[1] === col[1] && t[2] === col[2]) return;
    const stack = [y * a.w + x], seen = new Uint8Array(a.w * a.h);
    while (stack.length) {
      const k = stack.pop(); if (seen[k]) continue; seen[k] = 1;
      const o = k * 4;
      if (d[o] !== t[0] || d[o + 1] !== t[1] || d[o + 2] !== t[2] || (d[o + 3] > 127) !== (t[3] > 127)) continue;
      d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255;
      const px = k % a.w, py = (k / a.w) | 0;
      if (px > 0) stack.push(k - 1); if (px < a.w - 1) stack.push(k + 1);
      if (py > 0) stack.push(k - a.w); if (py < a.h - 1) stack.push(k + a.w);
    }
  }
  // push the drawing to the panel canvas and the globe, at most once per frame
  let pxRaf = 0;
  function pxChanged() {
    if (pxRaf) return;
    pxRaf = requestAnimationFrame(() => {
      pxRaf = 0;
      const a = ui.art; if (!a) return;
      renderEditor();
      const cv = ui.previewCanvas;
      if (cv && cv.width === a.w && cv.height === a.h) {
        paintPreview(cv, a.data);
        G.updateSelectionImage();
      } else refreshPreview(true);
      $$('.steps li')[1].classList.add('on');
    });
  }

  /* =========================================================
     OFFERS: bid on someone else's pixels; owners accept or decline
     ========================================================= */
  const BUYERS = ['Nimbus Labs', 'Brightcart', 'Pocket Yeti', 'Lumen & Co', 'Bytebrew', 'Polar Pop', 'Zestly', 'Kitecraft'];
  // an offer can be for one pixel, a whole logo, or a whole estate
  function offerTarget(p, kind, cell) {
    const e = p.estate;
    if (kind === 'estate' && e) return { kind, plot: p, plots: e.plots.slice(), px: estPx(e), paid: e.plots.reduce((t, q) => t + (q.paid || q.px), 0), label: e.name };
    if (kind.startsWith('area:') && cell != null && p.px > 1) {
      const n = +kind.slice(5), cells = areaCells(p, cell, n);
      return { kind, plot: p, plots: [p], cells, cell, px: cells.length, paid: Math.max(1, Math.round((p.paid || p.px) / p.px * cells.length)), label: `${fmt(cells.length)} px area of ${p.brand.name}` };
    }
    if (kind === 'pixel' && cell != null && p.px > 1) return { kind, plot: p, plots: [p], cell, px: 1, paid: Math.max(1, Math.round((p.paid || p.px) / p.px)), label: `Pixel #${fmt(cell)}` };
    return { kind: 'plot', plot: p, plots: [p], px: p.px, paid: p.paid || p.px, label: plotTitle(p) };
  }
  // a square of n×n pixels around a pixel, only the ones that belong to this plot
  function areaCells(p, cell, n) {
    const [f, i, j] = PP.cellFIJ(cell), r = Math.floor(n / 2), out = [];
    for (let y = j - r; y < j - r + n; y++) for (let x = i - r; x < i - r + n; x++) {
      if (x < 0 || y < 0 || x >= PP.N || y >= PP.N) continue;
      const c = PP.cellId(f, x, y);
      if (W.plot[c] === p.idx) out.push(c);
    }
    return out;
  }
  // some owners switch offers off (you can too, in Settings)
  const noOffers = (p) => (p.brand.mine ? false : p.noOffers != null ? p.noOffers : (p.noOffers = PP.hash(p.idx * 7919 + 3) < 0.2));
  function wireOffers() {
    const inp = $('#ofAmount');
    const upd = () => {
      const t = ui.offerT; if (!t) return;
      const v = Math.max(1, Math.round(+inp.value || 0));
      $('#ofPer').innerHTML = `$${(v / t.px).toFixed(2)} per pixel · <b>${v >= t.paid * 1.5 ? 'strong offer' : v >= t.paid ? 'fair offer' : 'below what they paid'}</b>`;
      $('#ofSend').textContent = `Send offer — $${fmt(v)}`;
    };
    inp.addEventListener('input', upd);
    $$('#ofQuick button').forEach((b) => b.addEventListener('click', () => { inp.value = Math.max(1, Math.round(ui.offerT.paid * +b.dataset.k)); upd(); }));
    $('#ofSend').addEventListener('click', sendOffer);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendOffer(); });
    ui.updOffer = upd;
  }
  function setOfferScope(kind) {
    const p = ui.offerPlot, t = ui.offerT = offerTarget(p, kind, ui.offerCell);
    $$('#ofScope button').forEach((b) => b.classList.toggle('on', b.dataset.k === t.kind));
    $('#ofThumb').src = thumb(p);
    $('#ofTitle').textContent = `Make an offer to ${p.owner || p.brand.name}`;
    $('#ofSub').textContent = t.kind === 'estate' ? `${t.label} · ${t.plots.length} parts` : t.kind.startsWith('area:') ? `${fmt(t.px)} pixels around the one you tapped · ${p.place}` : t.kind === 'pixel' ? `${t.label} of ${p.brand.name} · ${p.place}` : `${p.w} × ${p.h} · ${p.place}`;
    $('#ofPx').textContent = fmt(t.px);
    $('#ofPaid').textContent = '$' + fmt(t.paid);
    $('#ofAmount').value = Math.max(1, Math.round(t.paid * 1.5));
    ui.updOffer();
  }
  function openOffer(p, cell) {
    if (ui.offers.some((o) => o.plot === p && o.dir === 'out' && o.status === 'pending')) {
      toast(`<b>You already have an offer on ${esc(p.brand.name)}</b><small>Wait for the owner to reply.</small>`, { plain: true }); return;
    }
    if (noOffers(p)) {
      toast(`<b>${esc(p.owner || p.brand.name)} isn't taking offers</b><small>The owner switched offers off. Keep an eye on the market — they may list it for sale.</small>`, { plain: true }); return;
    }
    ui.offerPlot = p; ui.offerCell = cell; p.paid = p.paid || p.px;
    const opts = [];
    if (cell != null && p.px > 1) opts.push(['pixel', 'This pixel']);
    if (cell != null && p.px > 4) [3, 5, 9].forEach((n) => { const k = areaCells(p, cell, n).length; if (k > 1 && k < p.px) opts.push([`area:${n}`, `Area ${n}×${n}`]); });
    opts.push(['plot', p.px === 1 ? 'This pixel' : 'Whole logo']);
    if (p.estate && p.estate.plots.length > 1) opts.push(['estate', 'Whole estate']);
    const sc = $('#ofScope');
    sc.hidden = opts.length < 2;
    sc.innerHTML = opts.map(([k, l]) => `<button data-k="${k}">${esc(l)}</button>`).join('');
    $$('button', sc).forEach((b) => b.addEventListener('click', () => setOfferScope(b.dataset.k)));
    setOfferScope('plot');
    openModal($('#offerModal'));
  }
  // the deal goes through: move whatever the offer was for to its new owner
  function settleOffer(t, toMe, buyer, amount) {
    let plots = t.plots;
    if (t.kind.startsWith('area:')) {
      if (t.cells.some((c) => W.plot[c] !== t.plot.idx)) return null; // part of it already changed hands
      const np = t.cells.length < t.plot.px ? splitOff(t.plot, t.cells) : null;
      plots = [np || t.plot];
    } else if (t.kind === 'pixel') {
      if (W.plot[t.cell] !== t.plot.idx) return null; // that pixel already changed hands
      const np = splitOff(t.plot, [t.cell]);
      plots = [np || t.plot];
    }
    detach(plots);
    const total = plots.reduce((s, q) => s + q.px, 0);
    if (toMe) plots.forEach((q) => { cancelLot(q.listing || { plots: [] }); transferToMe(q, Math.round(amount * q.px / total)); });
    else sellPlots(plots, buyer, amount);
    return plots;
  }
  function sendOffer() {
    const t = ui.offerT; if (!t) return;
    const p = t.plot;
    const amount = Math.max(1, Math.round(+$('#ofAmount').value || 0));
    const o = { plot: p, t, amount, dir: 'out', status: 'pending', time: Date.now() };
    PP.track('offer_sent', { usd: amount, px: t.px, kind: t.kind.replace(':', '') });
    ui.offers.push(o);
    closeModal($('#offerModal'));
    toast(`<img alt="" src="${thumb(p)}"><div><b>Offer sent — $${fmt(amount)}</b><small>${esc(t.label)} · ${esc(p.owner || p.brand.name)} will reply soon</small></div>`);
    renderOffers();
    // demo owner: the better the offer, the likelier a yes; sometimes a counter-offer
    setTimeout(() => {
      if (o.status !== 'pending') return;
      const ratio = amount / t.paid;
      const yes = Math.random() < Math.max(0.04, Math.min(0.95, (ratio - 1) * 0.9 + 0.2));
      if (yes && t.plots.every((q) => !q.brand.mine && !q.auction)) {
        o.status = 'accepted';
        const got = settleOffer(t, true, 'You', amount) || [];
        toast(`<img alt="" src="${thumb(got[0] || p)}"><div><b>${esc(p.owner || p.brand.name)} accepted $${fmt(amount)}</b><small>${esc(t.label)} · ${fmt(t.px)} pixels are yours now</small></div>`, { onClick: () => openPanel('mine') });
        got.forEach((q) => G.ping(q.center, '#18C97A'));
      } else {
        o.status = 'declined';
        o.counter = Math.round(t.paid * (1.6 + Math.random() * 1.4));
        toast(`<img alt="" src="${thumb(p)}"><div><b>${esc(p.owner || p.brand.name)} declined</b><small>They'd sell ${esc(t.label)} for $${fmt(o.counter)}</small></div>`, { onClick: () => openPanel('mine') });
      }
      bumpMarket(); renderOffers();
    }, 3500 + Math.random() * 3500);
  }
  function transferToMe(p, amount) {
    p.brand.mine = true; p.boughtFor = amount; p.owner = 'You'; p.listing = null;
    scheduleIncomingOffer(p);
    if (!ui.mine.includes(p)) ui.mine.push(p);
    if (ui.panel === 'market' && mktTab() === 'mine') renderMine();
    updateMineBtn();
    refreshViews(p);
  }
  function scheduleIncomingOffer(p) {
    setTimeout(() => {
      if (!ui.mine.includes(p) || ui.ignoreOffers) return;
      // buyers ask for a whole estate, a logo, an area, or now and then a single pixel
      const r = Math.random();
      const area = p.px > 20 && r > 0.62 && r <= 0.8 ? offerTarget(p, 'area:3', W.cellsOf(p)[(Math.random() * p.px) | 0]) : null;
      const t = area && area.px > 1 && area.px < p.px ? area : p.estate && p.estate.plots.length > 1 && r < 0.4 ? offerTarget(p, 'estate') : p.px > 4 && r > 0.8 ? offerTarget(p, 'pixel', W.cellsOf(p)[(Math.random() * p.px) | 0]) : offerTarget(p, 'plot');
      if (t.plots.some((q) => !ui.mine.includes(q))) return;
      const amount = Math.max(2, Math.round((t.kind === 'plot' ? p.boughtFor || p.paid : t.paid) * (1.2 + Math.random() * 1.3)));
      const o = { plot: p, t, amount, dir: 'in', status: 'pending', from: BUYERS[Math.floor(Math.random() * BUYERS.length)], time: Date.now() };
      ui.offers.push(o);
      toast(`<img alt="" src="${thumb(p)}"><div><b>${esc(o.from)} offers $${fmt(amount)}</b><small>for ${t.kind === 'estate' ? `your estate ${esc(t.label)}` : t.kind.startsWith('area:') ? `a ${fmt(t.px)}-pixel area of ${esc(p.brand.name)}` : t.kind === 'pixel' ? `one pixel of ${esc(p.brand.name)}` : `your ${fmt(p.px)} pixels`} · tap to answer</small></div>`, { onClick: () => { setMineView('offers'); openPanel('mine'); }, ms: 7000 });
      bumpMarket(); renderOffers();
    }, 22000 + Math.random() * 20000);
  }
  function renderOffers() {
    const ul = $('#offerList');
    $('#offersHead').hidden = !ui.offers.length;
    const pending = ui.offers.filter((o) => o.status === 'pending').length, cnt = $('#offersCount'), cnt2 = $('#offersCount2');
    cnt.hidden = cnt2.hidden = !pending; cnt.textContent = cnt2.textContent = pending;
    $('#offersEmpty').hidden = !!ui.offers.length;
    ul.innerHTML = '';
    ui.offers.slice().reverse().forEach((o) => {
      const p = o.plot, li = document.createElement('li');
      const st = { pending: o.dir === 'in' ? 'Waiting for you' : 'Waiting for owner', accepted: 'Accepted', declined: 'Declined', withdrawn: 'Withdrawn' }[o.status];
      const t = o.t || offerTarget(p, 'plot');
      const who = (o.dir === 'in' ? `${esc(o.from)} → you` : `You → ${esc(p.owner || p.brand.name)}`) + ` · ${esc(t.label)}`;
      li.className = 'offer ' + o.status;
      li.innerHTML = `<img alt="" src="${thumb(p)}"><div class="of-main"><b>$${fmt(o.amount)}</b><small>${who} · ${fmt(t.px)} px</small><span class="of-st">${st}${o.counter ? ` · they'd take $${fmt(o.counter)}` : ''}</span></div>
        <div class="of-act">${o.dir === 'in' && o.status === 'pending' ? '<button class="btn btn-primary sm" data-a="yes">Accept</button><button class="btn btn-ghost sm" data-a="no">Decline</button>'
          : o.dir === 'out' && o.status === 'pending' ? '<button class="btn btn-ghost sm" data-a="cancel">Withdraw</button>'
            : o.counter && o.status === 'declined' ? `<button class="btn btn-soft sm" data-a="counter">Offer $${fmt(o.counter)}</button>` : ''}</div>`;
      $('[data-a=yes]', li)?.addEventListener('click', () => {
        if (t.plots.some((q) => !ui.mine.includes(q) || q.auction)) { toast('<b>Not available any more</b><small>Part of it was sold or is on auction.</small>', { plain: true }); o.status = 'withdrawn'; renderOffers(); return; }
        o.status = 'accepted';
        PP.track('offer_accept', { usd: o.amount, px: t.px });
        t.plots.forEach((q) => cancelLot(q.listing || { plots: [] }));
        if (!settleOffer(t, false, o.from, o.amount)) { o.status = 'withdrawn'; renderOffers(); return; }
        toast(`<b>Sold for $${fmt(o.amount)} — you get $${fmt(net(o.amount))}</b><small>${esc(o.from)} now owns these pixels · 10% Voxelia fee</small>`, { plain: true });
        renderOffers();
      });
      $('[data-a=no]', li)?.addEventListener('click', () => { o.status = 'declined'; renderOffers(); });
      $('[data-a=cancel]', li)?.addEventListener('click', () => { o.status = 'withdrawn'; renderOffers(); });
      $('[data-a=counter]', li)?.addEventListener('click', () => {
        o.status = 'withdrawn'; renderOffers(); openOffer(p, t.cell); setOfferScope(t.kind); $('#ofAmount').value = o.counter; ui.updOffer();
      });
      li.querySelector('img').addEventListener('click', () => focusPlot(p));
      ul.appendChild(li);
    });
  }

  /* =========================================================
     MODERATION: every new artwork is checked before it goes live
     ========================================================= */
  function reviewPattern(w, h) {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4, s = ((x + y) >> 2) & 1, edge = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      const v = edge ? 170 : s ? 236 : 214;
      d[o] = v; d[o + 1] = v; d[o + 2] = edge ? 200 : v + 6; d[o + 3] = 255;
    }
    return d;
  }
  function moderate(plot, data, quiet) {
    plot.review = true;
    W.paintImage(plot, reviewPattern(plot.w, plot.h));
    plot.thumb = null;
    G.refreshPlot(plot);
    if (!quiet) toast(`<b>Sent to moderation</b><small>We check every artwork before it goes live — usually a few seconds.</small>`, { plain: true, ms: 3800 });
    setTimeout(() => {
      plot.review = false;
      W.paintImage(plot, data);
      plot.thumb = null;
      G.refreshPlot(plot);
      G.ping(plot.center, '#18C97A');
      if (!quiet) toast(`<img alt="" src="${thumb(plot)}"><div><b>Approved ✓ ${esc(plot.brand.name)} is live</b><small>Everyone on the map can see it now</small></div>`, { onClick: () => focusPlot(plot) });
      if (ui.panel === 'market') renderMarket();
      if (ui.cardOpen && ui.cardPlot === plot) showPlotCard(plot);
    }, 4200 + Math.random() * 2000);
  }
  function visitSite(p) {
    const url = p.brand.url || '';
    if (p.brand.realUrl && url) window.open('https://' + url.replace(/^https?:\/\//, ''), '_blank', 'noopener');
    else toast(`<b>Opening ${esc(url)}</b><small>Demo brand — in the live site this takes you to the owner's website.</small>`, { plain: true });
  }

  /* =========================================================
     MARKET: lots (one or many plots) for sale or auction, offers, 10% seller fee
     ========================================================= */
  const FEE = 0.10;                                   // Voxelia keeps 10% of every resale, paid by the seller
  const net = (v) => Math.round(v * (1 - FEE));
  const left = (ends) => {
    const s = Math.max(0, Math.round((ends - Date.now()) / 1000));
    return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor(s / 60) % 60}m` : s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
  };
  const sellerOf = (p) => (p.brand.mine ? 'You' : p.owner || p.brand.name);
  const lotsOf = (key) => [...new Set(W.plots.map((p) => p[key]).filter(Boolean))];
  const lotPx = (l) => l.plots.reduce((s, p) => s + p.px, 0);
  const lotName = (l) => (l.plots.length > 1 ? `${l.plots.length} plots from ${l.seller === 'You' ? 'you' : l.seller}` : l.plots[0].brand.name);
  const nextBidL = (l) => Math.max(l.bid + 1, Math.ceil(l.bid * 1.05));
  const nextBid = (p) => nextBidL(p.auction);
  function makeLot(kind, plots, o) {
    const l = Object.assign({ kind, plots, seller: sellerOf(plots[0]), since: Date.now() }, o);
    plots.forEach((p) => { if (kind === 'fixed') p.listing = l; else p.auction = l; });
    return l;
  }
  function cancelLot(l) { l.plots.forEach((p) => { if (p.listing === l) p.listing = null; if (p.auction === l) p.auction = null; }); }
  const otherFixedFrom = (seller) => lotsOf('listing').filter((l) => l.seller === seller);

  function cardActions(p) {
    const b = p.brand;
    if (p.pend) return '<button class="btn btn-ghost" disabled>Waiting for approval…</button>';
    if (b.mine) {
      if (p.review) return '<button class="btn btn-ghost" disabled>In review…</button>';
      const edit = '<button class="btn btn-ghost icon-only" data-a="edit" title="Edit pixels" aria-label="Edit pixels"><svg viewBox="0 0 24 24"><path d="M4 16v4h4L19 9l-4-4z"/></svg></button>';
      if (p.auction) return '<button class="btn btn-soft" data-a="goauction">View auction</button>' + edit;
      if (p.listing) return '<button class="btn btn-soft" data-a="unlist">Cancel listing</button>' + edit;
      return '<button class="btn btn-primary" data-a="sell">Sell</button><button class="btn btn-soft" data-a="auction">Auction</button>' + edit;
    }
    if (p.auction) return `<button class="btn btn-primary" data-a="goauction">Go to auction · $${fmt(p.auction.bid)}</button>`;
    if (p.listing) {
      const all = otherFixedFrom(p.listing.seller);
      const buyAll = all.length > 1 ? `<button class="btn btn-soft" data-a="buyall">Buy all ${all.length} · $${fmt(all.reduce((s, l) => s + l.price, 0))}</button>` : '<button class="btn btn-ghost" data-a="offer">Offer</button>';
      return `<button class="btn btn-primary" data-a="buy">Buy · $${fmt(p.listing.price)}</button>${buyAll}`;
    }
    if (noOffers(p)) return '<button class="btn btn-ghost" disabled title="The owner switched offers off">Not taking offers</button><button class="btn btn-ghost" data-a="visit">Visit site</button>';
    return '<button class="btn btn-primary" data-a="offer">Make an offer</button><button class="btn btn-ghost" data-a="visit">Visit site</button>';
  }
  // clicking someone's plot that's on auction takes you straight to that auction
  function goToAuction(p, bid) {
    ui.hlLot = p.auction;
    setMktTab('auction');
    if (ui.panel !== 'market') openPanel('market'); else renderMarket();
    $$('.rail-item[data-tool=market]').forEach((b) => b.classList.add('is-active'));
    if (bid && !p.brand.mine) requireAuth(() => p.auction && openBid(p.auction), 'Create an account to bid');
  }
  function showLotOnGlobe(l) { goTo(l.plots); }

  function seedMarket() {
    const rnd = PP.rng(4242);
    const pool = W.plots.filter((p) => !p.brand.mine && !p.brand.featured);
    const pick = () => pool.splice(Math.floor(rnd() * pool.length), 1)[0];
    W.plots.forEach((p) => { p.paid = p.paid || p.px; });
    // demo owners keep estates (no bot listings or bot auctions: the market only has what real people put up)
    const sellerA = [pick(), pick(), pick()];
    sellerA.forEach((p) => { p.owner = 'Bytebrew'; });
    makeEstate(sellerA, 'Bytebrew Estate');
    const bundle = [pick(), pick(), pick()];
    bundle.forEach((p) => { p.owner = 'Polar Pop'; });
    makeEstate(bundle, 'Polar Pop Isles');
    // a few owners keep estates that aren't on the market — make them an offer
    for (let k = 0; k < 4 && pool.length > 2; k++) {
      const g = [pick(), pick(), pick()], who = ['Nimbus Co', 'Kiwi Labs', 'Tidal', 'Orchard'][k];
      g.forEach((p) => { p.owner = who; });
      makeEstate(g, who + ' Estate');
    }
    setInterval(marketTick, 1000);
  }
  function marketTick() {
    const now = Date.now();
    ui.soldBatch = []; ui.mktDirty = false;
    // no bots: auctions just run their clock and close with the highest bid
    for (const l of lotsOf('auction')) if (now >= l.ends) endAuction(l);
    flushSold();
    if (ui.mktDirty) renderMarket();
    $$('[data-ends]').forEach((el) => { el.textContent = left(+el.dataset.ends); });
    const live = lotsOf('auction').length;
    if (live !== ui.liveAuc) { ui.liveAuc = live; $('#mktLiveCount').textContent = live; $('#mktLiveCount').parentElement.hidden = !live; }
  }
  // one toast per tick for everything of yours that sold (a pixel-by-pixel sale can close dozens at once)
  function flushSold() {
    const b = ui.soldBatch; if (!b || !b.length) return;
    ui.soldBatch = [];
    const sold = b.filter((x) => x.price > 0), none = b.length - sold.length;
    if (sold.length === 1) {
      const { l, buyer, price, how } = sold[0];
      toast(`<img alt="" src="${thumb(l.plots[0])}"><div><b>${how === 'auction' ? 'Auction closed — sold' : 'Sold'} for $${fmt(price)} — you get $${fmt(net(price))}</b><small>${esc(buyer)} bought ${esc(lotName(l))} · 10% Voxelia fee</small></div>`, { ms: 6500 });
    } else if (sold.length > 1) {
      const T = sold.reduce((t, x) => t + x.price, 0), px = sold.reduce((t, x) => t + lotPx(x.l), 0);
      toast(`<img alt="" src="${thumb(sold[0].l.plots[0])}"><div><b>${sold.length} sales · $${fmt(T)} — you get $${fmt(net(T))}</b><small>${fmt(px)} pixels found new owners · 10% Voxelia fee</small></div>`, { ms: 6500 });
    }
    if (none) toast(`<b>${none > 1 ? `${none} auctions` : 'An auction'} ended without bids</b><small>Those pixels stay yours. Try a lower starting price.</small>`, { plain: true });
    bumpMarket(); ui.mktDirty = true;
    if (ui.panel === 'market') renderMarket();
  }
  function endAuction(l) {
    cancelLot(l);
    if (l.bidder === 'You') {
      lotToMe(l, l.bid);
      toast(`<img alt="" src="${thumb(l.plots[0])}"><div><b>You won the auction 🎉</b><small>${esc(lotName(l))} · ${fmt(lotPx(l))} px for $${fmt(l.bid)}</small></div>`, { onClick: () => focusPlot(l.plots[0]), ms: 7000 });
      confetti(['#4F7DFF', '#7B5CFF', '#B05CFF', '#FFC83D', '#18C97A']);
    } else if (l.seller === 'You') {
      if (l.bids > 0 && l.bidder) {
        sellPlots(l.plots, l.bidder, l.bid);
        (ui.soldBatch || []).push({ l, buyer: l.bidder, price: l.bid, how: 'auction' });
      } else (ui.soldBatch || []).push({ l, price: 0, how: 'nobid' });
    } else if (l.bidder) { detach(l.plots); l.plots.forEach((p) => { p.owner = l.bidder; p.paid = Math.round(l.bid * p.px / lotPx(l)); }); }
    if (l.seller !== 'You') bumpMarket();
    ui.mktDirty = true;
    l.plots.forEach((p) => { if (ui.cardOpen && ui.cardPlot === p) showPlotCard(p); });
  }
  // keep the open plot card and market lists in step after any change of owner
  function refreshViews(p) {
    if (ui.cardOpen && ui.cardPlot === p) showPlotCard(p);
    if (ui.panel === 'market') renderMarket();
  }
  // buyer pays the full price; the seller receives 90%, Voxelia keeps 10%
  function sellPlots(plots, buyer, price) {
    detach(plots);
    const total = plots.reduce((s, p) => s + p.px, 0);
    plots.forEach((p) => {
      p.listing = null; p.auction = null;
      p.brand.mine = false; p.owner = buyer; p.paid = Math.round(price * p.px / total);
    });
    ui.mine = ui.mine.filter((x) => !plots.includes(x));
    ui.earned = (ui.earned || 0) + net(price);
    ui.fees = (ui.fees || 0) + (price - net(price));
    if (ui.cardOpen && plots.includes(ui.cardPlot)) showPlotCard(ui.cardPlot);
    if (ui.panel === 'market') renderMarket();
  }
  const sellToOther = (p, buyer, price) => sellPlots([p], buyer, price);
  function lotToMe(l, price, group) {
    const total = lotPx(l);
    cancelLot(l);
    detach(group || l.plots); // a whole estate bought together stays one estate
    l.plots.forEach((p) => transferToMe(p, Math.round(price * p.px / total)));
  }
  function bumpMarket() {
    if (ui.panel === 'market') return;
    ui.mktUnread = (ui.mktUnread || 0) + 1;
    const b = $('#mktBadge'); b.hidden = false; b.textContent = ui.mktUnread;
  }
  function marketRow(p, right, sub) {
    const li = document.createElement('li');
    li.innerHTML = `<button class="plot-row"><img alt="" src="${thumb(p)}"><div><b>${esc(p.brand.name)}${p.brand.mine ? ' <span class="badge">Yours</span>' : ''}</b><small>${sub}</small></div><div class="px">${right}</div></button>`;
    $('button', li).addEventListener('click', () => focusPlot(p));
    return li;
  }
  function lotRow(l) {
    const li = document.createElement('li');
    li.className = 'lot' + (ui.hlLot === l ? ' hl' : '');
    const p = l.plots[0], mine = l.seller === 'You', multi = l.plots.length > 1;
    const thumbs = l.plots.slice(0, 3).map((q) => `<img alt="" src="${thumb(q)}">`).join('');
    const right = l.kind === 'fixed'
      ? `<b>$${fmt(l.price)}</b><small>$${(l.price / lotPx(l)).toFixed(2)}/px</small>`
      : `<b>$${fmt(l.bid)}</b><small class="${l.bidder === 'You' ? 'lead' : ''}">${l.bidder === 'You' ? 'you lead' : l.bids + (l.bids === 1 ? ' bid' : ' bids')}</small>`;
    const sub = `${fmt(lotPx(l))} px · ${multi ? 'one lot' : esc(p.place)}${l.kind === 'auction' ? ` · <span data-ends="${l.ends}">${left(l.ends)}</span>` : ''}`;
    const act = mine ? (l.kind === 'fixed' ? '<button class="btn btn-ghost sm" data-a="cancel">Cancel</button>' : '<span class="muted sm">your auction</span>')
      : l.kind === 'fixed' ? '<button class="btn btn-primary sm" data-a="buy">Buy</button>' : '<button class="btn btn-primary sm" data-a="bid">Bid</button>';
    li.innerHTML = `<div class="lot-thumbs${multi ? ' multi' : ''}">${thumbs}</div>
      <div class="lot-main"><b>${esc(lotName(l))}${mine ? ' <span class="badge">Yours</span>' : ''}${!mine && l.plots.every(isDemo) ? DEMO : ''}</b><small>${sub}</small></div>
      <div class="lot-price">${right}</div>
      <div class="lot-act"><button class="icon-btn sm pin" data-a="pin" title="Show on the map" aria-label="Show on the map">${PIN}</button>${act}</div>`;
    $('[data-a=pin]', li).addEventListener('click', () => showLotOnGlobe(l));
    $('.lot-main', li).addEventListener('click', () => { showLotOnGlobe(l); setTimeout(() => showPlotCard(p), 400); });
    $('[data-a=buy]', li)?.addEventListener('click', () => requireAuth(() => openBuy([l]), 'Create an account to buy pixels'));
    $('[data-a=bid]', li)?.addEventListener('click', () => requireAuth(() => openBid(l), 'Create an account to bid'));
    $('[data-a=cancel]', li)?.addEventListener('click', () => { cancelLot(l); renderMarket(); });
    return li;
  }
  function renderMarket() {
    const tab = mktTab();
    $$('[data-mlist]').forEach((el) => { el.hidden = el.dataset.mlist !== tab; });
    $('#mktIntro').innerHTML = { sale: 'Pixels their owners are selling. Tap <b>📍</b> to see where they are on the map.',
      auction: 'Highest bid wins when the clock runs out. Late bids add 20 seconds. A lot can hold several plots.',
      mine: 'Everything you own. Tap <b>📍</b> to fly to a pixel or logo, tick several to join them into an estate. Voxelia keeps 10% of each sale.' }[tab];
    $('#panelTitle').textContent = tab === 'mine' ? 'My pixels' : 'Market';
    if (tab === 'mine') renderMine();
    // for sale, grouped by seller so you can buy everything a seller lists in one go
    const ul = $('#saleList'); ul.innerHTML = '';
    const sale = lotsOf('listing').sort((a, b) => a.price / lotPx(a) - b.price / lotPx(b));
    const bySeller = new Map();
    sale.forEach((l) => { if (!bySeller.has(l.seller)) bySeller.set(l.seller, []); bySeller.get(l.seller).push(l); });
    const done = new Set();
    sale.forEach((l) => {
      if (done.has(l.seller)) return;
      const group = bySeller.get(l.seller);
      if (group.length > 1) {
        done.add(l.seller);
        const total = group.reduce((s, x) => s + x.price, 0), px = group.reduce((s, x) => s + lotPx(x), 0);
        const head = document.createElement('li'); head.className = 'seller-head';
        head.innerHTML = `<div><b>${esc(l.seller === 'You' ? 'Your listings' : l.seller)}</b><small>${group.length} listings · ${fmt(px)} px</small></div>
          ${l.seller === 'You' ? '' : `<button class="btn btn-soft sm" data-a="all">Buy all · $${fmt(total)}</button>`}`;
        $('[data-a=all]', head)?.addEventListener('click', () => requireAuth(() => openBuy(group), 'Create an account to buy pixels'));
        ul.appendChild(head);
        group.forEach((x) => { const r = lotRow(x); r.classList.add('grouped'); ul.appendChild(r); });
      } else ul.appendChild(lotRow(l));
    });
    if (!sale.length) ul.innerHTML = '<li class="mkt-empty">Nothing for sale right now.</li>';
    const al = $('#auctionList'); al.innerHTML = '';
    const auc = lotsOf('auction').sort((a, b) => a.ends - b.ends);
    auc.forEach((l) => al.appendChild(lotRow(l)));
    if (!auc.length) al.innerHTML = '<li class="mkt-empty">No live auctions. Put some of your pixels up from <b>My pixels</b>.</li>';
    const hl = $('.lot.hl', tab === 'auction' ? al : ul);
    if (hl) { hl.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); setTimeout(() => { ui.hlLot = null; hl.classList.remove('hl'); }, 2600); }
    renderOffers();
  }

  /* ---------- trade dialogs ---------- */
  const tradeHead = (plots) => `<button class="icon-btn sm modal-x" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      <div class="co-preview">${plots.length > 1 ? `<div class="co-multi">${plots.slice(0, 4).map((p) => `<img alt="" src="${thumb(p)}">`).join('')}</div>` : `<img alt="" src="${thumb(plots[0])}">`}</div>`;
  const lines = (rows) => `<dl class="co-lines">${rows.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>`;
  function showTrade(html) {
    const card = $('#tradeCard'); card.innerHTML = html;
    $$('[data-close]', card).forEach((b) => b.addEventListener('click', () => closeModal($('#tradeModal'))));
    openModal($('#tradeModal'));
    return card;
  }
  function openBuy(lots) {
    lots = lots.filter((l) => l.plots[0].listing === l);
    if (!lots.length) return;
    const plots = lots.flatMap((l) => l.plots), total = lots.reduce((s, l) => s + l.price, 0), px = plots.reduce((s, p) => s + p.px, 0);
    const title = lots.length > 1 ? `Buy all ${plots.length} plots from ${esc(lots[0].seller)}` : `Buy ${esc(lotName(lots[0]))}`;
    showTrade(tradeHead(plots) + `<h2 id="trTitle">${title}</h2><p class="of-sub">${plots.length > 1 ? 'one payment for everything' : `${plots[0].w} × ${plots[0].h} · ${esc(plots[0].place)}`}</p>` +
      lines([['Seller', esc(lots[0].seller)], ['Pixels', fmt(px)], ['Per pixel', '$' + (total / px).toFixed(2)], ['Total', `<b>$${fmt(total)}</b>`]]) +
      `<div class="pay-method"><span class="card-chip"></span>Demo card •••• 4242<span class="muted">mockup</span></div>
      <button class="btn btn-primary wide lg" id="trGo">Buy now — $${fmt(total)}</button><p class="fine">You can replace the logo after buying. Demo — nothing is charged.</p>`);
    $('#trGo').addEventListener('click', () => {
      PP.track('buy', { usd: total, px });
      lots.forEach((l) => lotToMe(l, l.price, plots));
      closeModal($('#tradeModal'));
      toast(`<img alt="" src="${thumb(plots[0])}"><div><b>Bought for $${fmt(total)}</b><small>${fmt(px)} pixels are yours · replace the logo from its card</small></div>`, { onClick: () => focusPlot(plots[0]) });
      plots.forEach((p, k) => setTimeout(() => G.ping(p.center, '#18C97A'), k * 150));
      renderMarket(); if (ui.cardOpen) showPlotCard(ui.cardPlot);
    });
  }
  function openBid(l) {
    const plots = l.plots;
    const card = showTrade(tradeHead(plots) + `<h2 id="trTitle">Bid on ${esc(lotName(l))}</h2><p class="of-sub">${fmt(lotPx(l))} px · ends in <b data-ends="${l.ends}">${left(l.ends)}</b></p>` +
      lines([['Current bid', `$${fmt(l.bid)}`], ['Bids', fmt(l.bids)], ['Leading', l.bidder === 'You' ? '<b>You</b>' : esc(l.bidder || '—')]]) +
      `<label class="of-amount"><span>$</span><input type="number" id="trAmount" min="${nextBidL(l)}" value="${nextBidL(l)}" aria-label="Your bid"></label>
      <div class="of-per">Minimum bid $${fmt(nextBidL(l))} · bids in the last 20 s extend the auction</div>
      <button class="btn btn-primary wide lg" id="trGo">Place bid</button><p class="fine">If you win, ${plots.length > 1 ? 'all the plots in this lot move' : 'the pixels move'} to your account. Demo — nothing is charged.</p>`);
    $('#trGo').addEventListener('click', () => {
      if (plots[0].auction !== l) { closeModal($('#tradeModal')); return; }
      const v = Math.round(+$('#trAmount').value || 0);
      if (v >= nextBidL(l)) PP.track('bid', { usd: v });
      if (v < nextBidL(l)) { $('#trAmount').focus(); $('.of-per', card).innerHTML = `<b class="bad">Bid at least $${fmt(nextBidL(l))}</b>`; return; }
      l.bid = v; l.bids++; l.bidder = 'You';
      if (l.ends - Date.now() < 20e3) l.ends = Date.now() + 20e3;
      closeModal($('#tradeModal'));
      toast(`<img alt="" src="${thumb(plots[0])}"><div><b>You lead with $${fmt(v)}</b><small>${esc(lotName(l))} · ends in ${left(l.ends)}</small></div>`);
      renderMarket(); if (ui.cardOpen) showPlotCard(ui.cardPlot);
    });
  }
  // sell one plot or several — as one lot, each part separately, or pixel by pixel — at a fixed price or by auction
  const MAX_PIXEL_LOTS = 100;
  function openSell(p, mode, preset) {
    const free = ui.mine.filter((q) => !q.review && !q.listing && !q.auction);
    (preset || [p]).forEach((q) => { if (!free.includes(q)) free.unshift(q); });
    // the plots you started from come first
    const first = new Set(preset || [p]);
    free.sort((a, b) => (first.has(b) ? 1 : 0) - (first.has(a) ? 1 : 0));
    const chosen = new Set(preset || [p]);
    let kind = mode === 'auction' ? 'auction' : 'fixed', split = 'one', dur = 120, touched = false;
    const title = preset && preset.length > 1 && preset[0].estate && preset.every((q) => q.estate === preset[0].estate) ? `Sell ${esc(preset[0].estate.name)}` : 'Sell your pixels';
    showTrade(`<button class="icon-btn sm modal-x" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      <h2 id="trTitle" class="tr-h">${title}</h2>
      <div class="seg tr-seg" id="trSeg"><button data-k="fixed">Fixed price</button><button data-k="auction">Auction</button></div>
      ${free.length > 1 ? `<div class="tr-label">Which pixels? <small>pick one or many</small></div><ul class="tr-plots" id="trPlots">${free.map((q, k) => `<li><label><input type="checkbox" data-k="${k}" ${chosen.has(q) ? 'checked' : ''}><img alt="" src="${thumb(q)}"><span><b>${esc(plotTitle(q))}</b><small>${q.px === 1 ? '1 pixel' : `${fmt(q.px)} px`} · paid $${fmt(q.boughtFor || q.paid || q.px)}${q.estate ? ' · ' + esc(q.estate.name) : ''}</small></span></label></li>`).join('')}</ul>` : ''}
      <div class="tr-label" id="trSplitLabel">How to sell</div>
      <div class="seg tr-seg tr-split" id="trSplit"><button data-s="one">All in one lot</button><button data-s="each">Each part</button><button data-s="pixel">Each pixel</button></div>
      <div class="tr-label" id="trPriceLabel">Your price</div>
      <label class="of-amount"><span>$</span><input type="number" id="trAmount" min="1" aria-label="Price"></label>
      <div class="tr-dur" id="trDur" hidden><span>Duration</span><div class="seg"><button data-d="120" class="on">2 min</button><button data-d="600">10 min</button><button data-d="3600">1 hour</button></div></div>
      <div class="fee-box" id="trFee"></div>
      <button class="btn btn-primary wide lg" id="trGo">List for sale</button>
      <p class="fine">Voxelia keeps 10% of the sale price, paid by the seller. You can cancel a fixed-price listing anytime.</p>`);
    const amount = $('#trAmount');
    const sel = () => free.filter((q) => chosen.has(q));
    const pxOf = (list) => list.reduce((t, q) => t + q.px, 0);
    const base = () => sel().reduce((t, q) => t + (q.boughtFor || q.paid || q.px), 0);
    const suggest = () => {
      if (touched) return;
      const k = kind === 'fixed' ? 1.5 : 0.8, b = base();
      amount.value = Math.max(1, Math.round(split === 'pixel' ? b / Math.max(1, pxOf(sel())) * k : b * k));
    };
    const update = () => {
      const s = sel(), px = pxOf(s), v = Math.max(0, Math.round(+amount.value || 0)), b = base(), multi = s.length > 1;
      const canPixel = px > 1 && px <= MAX_PIXEL_LOTS;
      if (split === 'pixel' && !canPixel) split = 'one';
      if (split === 'each' && !multi) split = 'one';
      const sb = $$('#trSplit button');
      sb.forEach((x) => x.classList.toggle('on', x.dataset.s === split));
      sb[1].disabled = !multi; sb[2].disabled = !canPixel;
      sb[2].title = px > MAX_PIXEL_LOTS ? `Pixel by pixel works for up to ${MAX_PIXEL_LOTS} pixels — pick fewer` : '';
      $('#trSplit').hidden = $('#trSplitLabel').hidden = !(multi || px > 1);
      $$('#trSeg button').forEach((x) => x.classList.toggle('on', x.dataset.k === kind));
      $('#trDur').hidden = kind !== 'auction';
      const perPixel = split === 'pixel';
      $('#trPriceLabel').textContent = perPixel ? (kind === 'fixed' ? 'Price per pixel' : 'Starting price per pixel')
        : (kind === 'fixed' ? 'Your price' : 'Starting price') + (multi ? (split === 'each' ? ' (total, split by pixels)' : ' for the whole lot') : '');
      const T = perPixel ? v * px : v, profit = net(T) - b;
      $('#trFee').innerHTML = `<div><span>${kind === 'fixed' ? 'Sale price' : 'If it sells at the starting price'}${perPixel ? ` · ${fmt(px)} px × $${fmt(v)}` : ''}</span><b>$${fmt(T)}</b></div>
        <div><span>Voxelia fee (10%)</span><b class="bad">−$${fmt(T - net(T))}</b></div>
        <div class="you"><span>You receive</span><b>$${fmt(net(T))}</b></div>
        <div class="pl"><span>${profit >= 0 ? 'Profit' : 'Loss'} vs. what you paid ($${fmt(b)})</span><b class="${profit >= 0 ? 'good' : 'bad'}">${profit >= 0 ? '+' : '−'}$${fmt(Math.abs(profit))}</b></div>
        ${split === 'each' ? `<div class="split">${s.slice(0, 8).map((q) => `${esc(plotTitle(q))} $${fmt(Math.round(v * q.px / px))}`).join(' · ')}${s.length > 8 ? ' …' : ''}</div>` : ''}
        ${perPixel ? `<div class="split">Every pixel becomes its own ${kind === 'fixed' ? 'listing' : 'auction'} — buyers can take one or all of them.</div>` : ''}`;
      $('#trGo').disabled = !s.length || v < 1;
      const n = perPixel ? px : split === 'each' ? s.length : 1;
      $('#trGo').textContent = !s.length ? 'Pick at least one' : kind === 'fixed' ? (n > 1 ? `List ${fmt(n)} ${perPixel ? 'pixels' : 'parts'} · $${fmt(T)}` : `List for $${fmt(T)}`)
        : (n > 1 ? `Start ${fmt(n)} auctions` : 'Start auction');
    };
    $$('#trSeg button').forEach((x) => x.addEventListener('click', () => { kind = x.dataset.k; touched = false; suggest(); update(); }));
    $$('#trPlots input').forEach((x) => x.addEventListener('change', () => { const q = free[+x.dataset.k]; if (x.checked) chosen.add(q); else chosen.delete(q); update(); suggest(); update(); }));
    $$('#trSplit button').forEach((x) => x.addEventListener('click', () => { if (x.disabled) return; split = x.dataset.s; touched = false; update(); suggest(); update(); }));
    $$('#trDur button').forEach((x) => x.addEventListener('click', () => { dur = +x.dataset.d; $$('#trDur button').forEach((y) => y.classList.toggle('on', y === x)); }));
    amount.addEventListener('input', () => { touched = true; update(); });
    update(); suggest(); update();
    $('#trGo').addEventListener('click', () => {
      let s = sel();
      const v = Math.max(1, Math.round(+amount.value || 0));
      if (!s.length) return;
      const px = pxOf(s);
      PP.track(kind === 'fixed' ? 'list_sale' : 'list_auction', { usd: v, px, how: split });
      let groups;
      if (split === 'pixel') groups = pixelize(s).map((q) => [q]);
      else if (split === 'each') groups = s.map((q) => [q]);
      else groups = [s];
      groups.forEach((g) => {
        const price = split === 'pixel' ? v : groups.length > 1 ? Math.max(1, Math.round(v * pxOf(g) / px)) : v;
        if (kind === 'fixed') makeLot('fixed', g, { price });
        else makeLot('auction', g, { start: price, bid: price, bids: 0, bidder: null, ends: Date.now() + dur * 1000 });
      });
      const T = split === 'pixel' ? v * px : v, n = groups.length;
      toast(kind === 'fixed' ? `<b>${n > 1 ? `${fmt(n)} listings live` : `Listed for $${fmt(T)}`}</b><small>You'll receive $${fmt(net(T))} after the 10% fee</small>`
        : `<b>${n > 1 ? `${fmt(n)} auctions started` : 'Auction started'} · ${left(Date.now() + dur * 1000)}</b><small>Starting at $${fmt(T)}${n > 1 ? ' in total' : ''} · you'd receive $${fmt(net(T))}</small>`, { plain: true });
      closeModal($('#tradeModal'));
      ui.checked && ui.checked.clear();
      if (ui.cardOpen) showPlotCard(ui.cardPlot);
      renderMarket();
    });
  }
  // old entry point used across the UI
  function openTrade(kind, p, sellMode) {
    if (kind === 'buy') return openBuy([p.listing]);
    if (kind === 'bid') return openBid(p.auction);
    return openSell(p, sellMode);
  }

  /* =========================================================
     BRUSH SELECTION: pick pixels one by one, any shape
     ========================================================= */
  const NN = PP.N, BIG = 1e9; // brush bits cover the whole map, in map coordinates (anchor block 0)
  ui.selTool = 'brush';
  // the brush works in the unfolded grid of the face where the stroke began, so it can paint across face edges
  const B = { f: -1, bits: new Uint8Array(PP.MW * PP.MH), count: 0, i0: BIG, j0: BIG, i1: -BIG, j1: -BIG, size: 1, erase: false, last: null, sel: null, dirty: false, warned: 0 };
  const bidx = (x, y) => y * PP.MW + x;
  function brushReset() {
    if (B.count || B.i1 >= B.i0) for (let j = Math.max(0, B.j0); j <= Math.min(PP.MH - 1, B.j1); j++) B.bits.fill(0, bidx(B.i0, j), bidx(B.i1, j) + 1);
    B.count = 0; B.i0 = B.j0 = BIG; B.i1 = B.j1 = -BIG; B.f = -1; B.sel = null; B.last = null;
  }
  function brushFromSel(sel) {
    brushReset(); B.f = 0;
    const [ox, oy] = PP.faceOrigin(sel.f);
    for (let j = 0; j < sel.h; j++) for (let i = 0; i < sel.w; i++) {
      if (sel.mask && !sel.mask[j * sel.w + i]) continue;
      setBit(ox + sel.i0 + i, oy + sel.j0 + j, true);
    }
  }
  function setBit(x, y, on) {
    if (x < 0 || y < 0 || x >= PP.MW || y >= PP.MH) return;
    const k = bidx(x, y);
    if (on) {
      if (B.bits[k]) return;
      const c = PP.unfoldCell(B.f, x, y);
      if (c < 0 || W.plot[c] !== -1) return; // only free pixels on the planet
      B.bits[k] = 1; B.count++;
      if (x < B.i0) B.i0 = x; if (x > B.i1) B.i1 = x; if (y < B.j0) B.j0 = y; if (y > B.j1) B.j1 = y;
    } else if (B.bits[k]) { B.bits[k] = 0; B.count--; B.dirty = true; }
  }
  function brushStamp(ci, cj, on) {
    const s = B.size, r = (s - 1) / 2, r2 = (s / 2) * (s / 2) + 0.01;
    for (let dj = -Math.ceil(r); dj <= Math.ceil(r); dj++) for (let di = -Math.ceil(r); di <= Math.ceil(r); di++) {
      if (s > 2 && di * di + dj * dj > r2) continue; // round brush
      if (s <= 2 && (di < 0 || dj < 0 || di >= s || dj >= s)) continue;
      setBit(ci + di, cj + dj, on);
    }
  }
  function flyToPickedPixel() {
    if (!ui.pixelFly) return;
    ui.pixelFly = false;
    const s = ui.sel;
    if (!s || (s.px || s.w * s.h) !== 1 || ui.panel !== 'claim') return;
    const d = PP.unfoldToDir(s.f, s.i0 + 0.5, s.j0 + 0.5);
    if (d) G.flyTo(d, PIXEL_ZOOM);
  }
  function wireBrush() {
    window.addEventListener('pointerup', () => requestAnimationFrame(() => requestAnimationFrame(flyToPickedPixel)));
    G.state.selTool = 'brush';
    $$('#selTools button').forEach((b) => b.addEventListener('click', () => setSelTool(b.dataset.st)));
    $('#brushWidth').addEventListener('input', (e) => { B.size = +e.target.value; $('#brushWidthVal').textContent = B.size + ' px'; });
    $('#brushErase').addEventListener('click', () => {
      B.erase = !B.erase; $('#brushErase').classList.toggle('on', B.erase);
      $('#brushErase').textContent = B.erase ? 'Eraser on' : 'Eraser';
    });
    $('#brushClear').addEventListener('click', () => { brushReset(); G.setSelection(null); G.setSelectionImage(null); ui.previewKey = ''; });
    G.on('brush', (p) => {
      if (p.start) {
        // keep building on the current selection (a preset or box becomes the start of the shape)
        if (ui.sel && ui.sel !== B.sel) brushFromSel(ui.sel);
        B.last = null;
      }
      if (B.f < 0) B.f = 0;
      const u = PP.unfoldDir(B.f, p.dir[0], p.dir[1], p.dir[2]);
      if (!u) {
        if (Date.now() - B.warned > 4000) { B.warned = Date.now(); toast('<b>That\'s the other side of the planet</b><small>One area reaches across up to five sides of the globe — buy this one first, then start another.</small>', { plain: true }); }
        B.last = null; return;
      }
      const ci = Math.floor(u.x), cj = Math.floor(u.y), on = !(p.erase || B.erase);
      const l = B.last || [ci, cj];
      // walk the line between pointer samples so fast strokes stay solid
      const n = Math.max(Math.abs(ci - l[0]), Math.abs(cj - l[1]), 1);
      for (let t = 0; t <= n; t++) brushStamp(Math.round(l[0] + (ci - l[0]) * t / n), Math.round(l[1] + (cj - l[1]) * t / n), on);
      B.last = [ci, cj];
      brushCommit();
    });
    G.on('brushEnd', () => { B.last = null; });
  }
  let brushRaf = 0;
  function brushCommit() {
    if (brushRaf) return;
    brushRaf = requestAnimationFrame(() => {
      brushRaf = 0;
      if (B.dirty) { // erasing may shrink the bounding box
        let i0 = BIG, j0 = BIG, i1 = -BIG, j1 = -BIG;
        for (let j = B.j0; j <= B.j1; j++) for (let i = B.i0; i <= B.i1; i++) if (B.bits[bidx(i, j)]) { if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; }
        B.i0 = i0; B.j0 = j0; B.i1 = i1; B.j1 = j1; B.dirty = false;
      }
      if (!B.count) { B.sel = null; G.setSelection(null); return; }
      const w = B.i1 - B.i0 + 1, h = B.j1 - B.j0 + 1, mask = new Uint8Array(w * h);
      let full = true;
      for (let j = 0; j < h; j++) { const row = bidx(B.i0, B.j0 + j); for (let i = 0; i < w; i++) { const v = B.bits[row + i]; mask[j * w + i] = v ? 255 : 0; if (!v) full = false; } }
      const sel = { f: B.f, i0: B.i0, j0: B.j0, w, h, mask: full ? null : mask };
      B.sel = sel;
      G.setSelection(sel);
    });
  }
  function setSelTool(t) {
    ui.selTool = t; G.state.selTool = t;
    $$('#selTools button').forEach((b) => b.classList.toggle('on', b.dataset.st === t));
    $('#brushRow').hidden = t !== 'brush';
    $('#rectRow').hidden = t !== 'rect';
    $('#selHelp').textContent = t === 'brush' ? 'Click a pixel to take it, or drag to paint more.' : 'Drag a box on the map (a click takes one pixel), then pull its handles to adjust.';
    if (t === 'rect' && ui.sel && !ui.sel.rect) { brushReset(); G.setSelection(null); G.setSelectionImage(null); ui.previewKey = ''; }

    if (ui.panel === 'claim' && ui.artMode !== 'draw') setSelectMode(true);
    updateSelectHint();
  }
  // rotate an uploaded logo by 90° (and reshape a rectangular area to match)
  function rotated(src) {
    const cv = document.createElement('canvas');
    cv.width = src.height; cv.height = src.width;
    const c = cv.getContext('2d');
    c.translate(cv.width, 0); c.rotate(Math.PI / 2); c.drawImage(src, 0, 0);
    return cv;
  }
  // rotate the uploaded picture by 90° inside the same pixels — the area and the globe stay put
  function rotateLogo() {
    if (!ui.logoImg) return;
    ui.logoImg = rotated(ui.logoImg); ui.logoVer++; ui.art = null;
    refreshPreview(true);
  }

  function openCheckout() {
    const sel = ui.sel;
    if (!sel || !sel.status.ok) return;
    setSelectMode(false);
    const px = sel.px || sel.w * sel.h;
    const cv = $('#coCanvas');
    cv.width = sel.w; cv.height = sel.h;
    cv.getContext('2d').drawImage(ui.previewCanvas || previewCanvas(sel.w, sel.h), 0, 0);
    const sc = Math.min(260 / sel.w, 110 / sel.h);
    cv.style.width = Math.round(sel.w * sc) + 'px'; cv.style.height = Math.round(sel.h * sc) + 'px';
    $('#coPlace').textContent = sel.place;
    $('#coSize').textContent = sel.mask ? `Custom shape · ${sel.w} × ${sel.h} box` : `${sel.w} × ${sel.h}`;
    const water = sel.status.water || 0, price = selPrice(sel, px, water);
    $('#coPx').textContent = water ? `${fmt(px - water)} land + ${fmt(water)} ocean` : fmt(px);
    $('#coRate').textContent = wholeIslet(sel) ? `$${PP.ISLET_RATE}.00 · whole islet` : water ? '$1 land · $5 ocean' : '$1.00';
    $('#coTotal').textContent = '$' + fmt(price) + '.00';
    $('#payBtn').textContent = `Pay $${fmt(price)}`;
    $('#payBtn').disabled = false;
    PP.track('checkout', { px, usd: price });
    openModal($('#checkoutModal'));
  }
  function pay() {
    const btn = $('#payBtn');
    if (online && window.VXAuth) { payRequest(); return; }
    btn.disabled = true; btn.textContent = 'Processing…';
    setTimeout(() => {
      const sel = ui.sel;
      if (!sel) { closeModal($('#checkoutModal')); return; }
      const st = W.rectStatus(sel.f, sel.i0, sel.j0, sel.w, sel.h, sel.mask);
      if (!st.ok) { btn.textContent = 'Someone just took part of this area'; return; }
      const cv = ui.previewCanvas || previewCanvas(sel.w, sel.h);
      const data = cv._data;
      // one plot per side of the planet the area touches; together they form one estate
      const pieces = W.pieces(sel);
      let lv = 0, lc = 0;
      pieces.forEach((P) => { for (let k = 0; k < P.cells.length; k += 5) { lv += W.level[P.cells[k]]; lc++; } });
      const level = Math.max(1, Math.min(9, Math.round(lv / lc + 0.5)));
      let r = 0, g = 0, b = 0;
      let n = 0;
      for (let k = 0; k < data.length; k += 4) if (data[k + 3] > 127) { r += data[k]; g += data[k + 1]; b += data[k + 2]; n++; }
      const hex = n ? '#' + [r, g, b].map((v) => Math.round(v / n).toString(16).padStart(2, '0')).join('') : '#7FB069';
      const name = $('#brandName').value.trim() || 'Your brand';
      const url = $('#brandUrl').value.trim().replace(/^https?:\/\//, '') || name.toLowerCase().replace(/[^a-z0-9]+/g, '') + '.example';
      const brand = { name, tag: 'Your plot', color: hex, color2: hex, url, since: 'Dec 2026', mine: true };
      brand.realUrl = !!$('#brandUrl').value.trim();
      const plots = pieces.map((P, n) => {
        const pd = new Uint8ClampedArray(P.w * P.h * 4);
        for (let k = 0; k < P.cells.length; k += 5) {
          const cx = P.cells[k + 3] - sel.i0, cy = sel.h - 1 - (P.cells[k + 4] - sel.j0), so = (cy * sel.w + cx) * 4;
          const o = ((P.h - 1 - (P.cells[k + 2] - P.j0)) * P.w + (P.cells[k + 1] - P.i0)) * 4;
          pd[o] = data[so]; pd[o + 1] = data[so + 1]; pd[o + 2] = data[so + 2]; pd[o + 3] = data[so + 3] > 127 ? 255 : 0;
        }
        const pl = W.addPlot(PP.decoratePlot({ f: P.f, i0: P.i0, j0: P.j0, w: P.w, h: P.h, mask: P.mask, brand: Object.assign({}, brand), forceLevel: level }));
        pl.owner = 'You';
        if (wholeIslet(sel)) pl.paid = pl.px * PP.ISLET_RATE;
        moderate(pl, pd, n > 0);
        ui.mine.push(pl);
        return pl;
      });
      const plot = plots.reduce((a, b) => (b.px > a.px ? b : a));
      if (plots.length > 1) makeEstate(plots, name);
      brushReset();
      ui.lastClaimAt = Date.now();
      G.setSelection(null); G.setSelectionImage(null); ui.previewKey = '';
      closeModal($('#checkoutModal'));
      confetti(sampleColors(data));
      const total = plots.reduce((t, q) => t + q.px, 0);
      PP.track('pay', { px: total, usd: plots.reduce((t, q) => t + (q.paid || q.px), 0) });
      toast(`<img alt="" src="${thumb(plot)}"><div><b>You own ${fmt(total)} pixels</b><small>${esc(plot.place)}${plots.length > 1 ? ` · one estate in ${plots.length} parts` : ''} · welcome to Voxelia</small></div>`);
      openPanel('mine');
      goTo(plots);
      addFeed(plot, true);
      updateStats();
      renderIslands();
      // reset the claim form for the next purchase
      ui.logoImg = null; $('#fileInput').value = ''; $('#logoPreview').hidden = true; $('#drop').classList.remove('has-img');
      ui.art = null; ui.px.undo = []; $('#autoNote').hidden = true; $('#editLogoBtn').hidden = true;
      if (ui.artMode === 'draw') setArtMode('upload');
      plots.forEach(scheduleIncomingOffer);
      $('#brandName').value = ''; $('#brandUrl').value = '';
    }, 900);
  }
  function sampleColors(data) {
    const out = [];
    for (let k = 0; k < 8; k++) { const o = Math.floor(Math.random() * (data.length / 4)) * 4; out.push(`rgb(${data[o]},${data[o + 1]},${data[o + 2]})`); }
    return out.concat(['#4F7DFF', '#7B5CFF', '#B05CFF', '#FFC83D', '#18C97A']);
  }

  /* =========================================================
     STATS & LIVE ACTIVITY
     ========================================================= */
  function updateStats(animate) {
    const claimed = PP.claimedPixels();
    const vals = { statClaimed: claimed, statBrands: W.plots.filter((p) => !p.merged).length, statLeft: PP.FOR_SALE - claimed };
    for (const [id, v] of Object.entries(vals)) {
      const el = $('#' + id);
      if (!el) continue;
      if (animate) countUp(el, v); else el.textContent = fmt(v);
    }
    const meter = $('#statMeter'), eb = $('#eyebrowText');
    if (meter) meter.style.width = Math.max(1.5, claimed / PP.FOR_SALE * 100) + '%';
    if (eb) eb.textContent = `${fmt(PP.FOR_SALE - claimed)} of 2,000,000 pixels still free`;
  }
  function countUp(el, to) {
    const t0 = performance.now(), dur = 1400;
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - t, 4);
      el.textContent = fmt(to * e);
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function introStats() { updateStats(true); tickStats(); }
  function tickStats() {
    const s = Math.round((Date.now() - ui.lastClaimAt) / 1000);
    const el = $('#statLast'); if (!el) return;
    el.textContent = s < 5 ? 'just now' : s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + (s % 60) + 's';
  }
  function timeAgo(ms) { const s = Math.round(ms / 1000); return s < 60 ? s + 's ago' : s < 3600 ? Math.floor(s / 60) + 'm ago' : Math.floor(s / 3600) + 'h ago'; }
  function feedItem(p, ago) {
    const li = document.createElement('li');
    li.innerHTML = `<button class="plot-row"><img alt="" src="${thumb(p)}"><div><b>${esc(p.brand.name)}${isDemo(p) ? DEMO : ''}</b><small>claimed ${fmt(p.px)} px · ${esc(p.place)}</small></div><div class="px"><small>${ago}</small></div></button>`;
    $('button', li).addEventListener('click', () => focusPlot(p));
    return li;
  }
  function addFeed(p, mine) {
    const ul = $('#feed');
    ul.prepend(feedItem(p, mine ? 'you · now' : 'now'));
    while (ul.children.length > 30) ul.lastChild.remove();
  }
  function seedFeed() {
    const smalls = W.plots.filter((p) => !p.brand.featured);
    const ul = $('#feed');
    for (let k = 0; k < 10; k++) {
      const p = smalls[Math.floor(Math.random() * smalls.length)];
      ul.appendChild(feedItem(p, timeAgo((k + 1) * 47000 + Math.random() * 30000)));
    }
  }
  /* =========================================================
     SEARCH
     ========================================================= */
  function wireSearch() {
    const input = $('#searchInput'), box = $('#searchResults');
    let items = [], active = 0;
    const ICON_ISLAND = '<svg viewBox="0 0 24 24"><path d="M3 17c2.5 0 2.5-1.5 5-1.5S10.5 17 13 17s2.5-1.5 5-1.5 2.5 1.5 3 1.5"/><path d="M12 13V5.5M12 5.5c-2-1.5-4.5-1-5.5 1M12 5.5c2-1.5 4.5-1 5.5 1"/></svg>';
    const ICON_PIN = '<svg viewBox="0 0 24 24"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/></svg>';
    function run() {
      const q = input.value.trim().toLowerCase();
      if (!q) { box.classList.remove('open'); return; }
      items = [];
      const m = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
      if (m) {
        const lat = Math.max(-90, Math.min(90, +m[1])), lon = +m[2];
        items.push({ kind: 'coord', name: `Go to ${lat.toFixed(2)}, ${lon.toFixed(2)}`, sub: W.placeName(PP.fromLatLon(lat, lon)), dir: PP.fromLatLon(lat, lon) });
      }
      W.ISLANDS.forEach((s) => { if (s.name.toLowerCase().includes(q)) items.push({ kind: 'island', name: s.name, sub: 'Island', dir: s.dir, score: s.name.toLowerCase().startsWith(q) ? 0 : 1 }); });
      W.plots.forEach((p) => {
        if (p.merged) return;
        const n = p.brand.name.toLowerCase();
        if (n.includes(q) || (p.brand.tag || '').toLowerCase().includes(q)) items.push({ kind: 'plot', name: p.brand.name, sub: `${fmt(p.px)} px · ${p.place}`, plot: p, score: (n.startsWith(q) ? 0 : 1) - p.px / 1e5 });
      });
      items.sort((a, b) => (a.kind === 'coord' ? -9 : a.score) - (b.kind === 'coord' ? -9 : b.score));
      items = items.slice(0, 8);
      active = 0;
      box.innerHTML = items.length ? items.map((it, k) => `<button class="sr-item${k === 0 ? ' on' : ''}" data-k="${k}">${it.plot ? `<img alt="" src="${thumb(it.plot)}">` : `<span class="sr-ico">${it.kind === 'island' ? ICON_ISLAND : ICON_PIN}</span>`}<span><b>${esc(it.name)}</b><small>${esc(it.sub)}</small></span></button>`).join('')
        : `<div class="sr-empty">No brands or islands match “${esc(input.value)}”. Try “Nubo”, “Mango” or “12, -30”.</div>`;
      $$('.sr-item', box).forEach((b) => b.addEventListener('mousedown', (e) => { e.preventDefault(); pick(+b.dataset.k); }));
      box.classList.add('open');
    }
    function pick(k) {
      const it = items[k];
      if (!it) return;
      box.classList.remove('open');
      input.blur();
      if (it.plot) focusPlot(it.plot);
      else { closeCard(); G.flyTo(it.dir, it.kind === 'island' ? 0.3 : 0.5); }
    }
    input.addEventListener('input', run);
    input.addEventListener('focus', run);
    input.addEventListener('blur', () => setTimeout(() => box.classList.remove('open'), 120));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(1, items.length);
        $$('.sr-item', box).forEach((b, k) => b.classList.toggle('on', k === active));
      } else if (e.key === 'Enter') { e.preventDefault(); pick(active); }
    });
  }

  /* =========================================================
     TOUR
     ========================================================= */
  function startTour() {
    const stops = W.plots.filter((p) => p.brand.featured).sort((a, b) => b.px - a.px).slice(0, 5);
    ui.tour = { k: 0, stops };
    setSpin(false);
    updateHero(); layout();
    toast('<b>Tour started</b><small>Click the map anytime to take over.</small>', { plain: true });
    nextStop();
  }
  function nextStop() {
    const t = ui.tour;
    if (!t) return;
    if (t.k >= t.stops.length) { stopTour(true); return; }
    const p = t.stops[t.k++];
    G.flyTo(p.center, 0.5, { dur: 2.2 });
    t.timer = setTimeout(() => {
      if (!ui.tour) return;
      showPlotCard(p);
      G.ping(p.center, p.brand.color);
      t.timer = setTimeout(nextStop, 3200);
    }, 2300);
  }
  function stopTour(finished) {
    if (!ui.tour) return;
    clearTimeout(ui.tour.timer);
    ui.tour = null;
    if (finished) { closeCard(); G.resetView(); setSpin(true); }
    updateHero(); layout();
  }

  /* =========================================================
     DRAWER, MODALS, AUTH, THEME
     ========================================================= */
  function openDrawer() { $('#drawer').classList.add('open'); $('#scrim').classList.add('open'); $('#menuBtn').setAttribute('aria-expanded', 'true'); }
  function closeDrawer() { $('#drawer').classList.remove('open'); $('#scrim').classList.remove('open'); $('#menuBtn').setAttribute('aria-expanded', 'false'); }
  function openModal(m) { m.classList.add('open'); setTimeout(() => { const f = $('input, button.btn-primary', m); f && f.focus(); }, 60); $('#tooltip').classList.remove('on'); }
  function closeModal(m) { m.classList.remove('open'); }
  function openAuth(mode, why) {
    setAuthMode(mode);
    if (why) $('#authSub').textContent = why + ' — it takes a few seconds.';
    openModal($('#authModal'));
  }
  function requireAuth(fn, why) {
    if (ui.user && ui.verified !== false) { fn(); return; }
    if (ui.user) { ui.afterAuth = fn; openModal($('#authModal')); showVerify(); return; } // signed up, email not confirmed yet
    ui.afterAuth = fn;
    openAuth('signup', why || 'Create an account to trade pixels');
  }
  function setAuthMode(mode) {
    $$('#authSeg button').forEach((b) => b.classList.toggle('on', b.dataset.auth === mode));
    const up = mode === 'signup';
    authError('');
    $('#authForm').hidden = false; $('#authVerify').hidden = true; $('#authSeg').hidden = false; $('#authOr').hidden = false; $('#authSso').hidden = false;
    $('#authForgot').hidden = up || !window.VXAuth;
    $('#authPass').autocomplete = up ? 'new-password' : 'current-password';
    if (!window.VXAuth) $('#authFine').textContent = 'Demo sign-in: nothing is sent anywhere.';
    $('#authTitle').textContent = up ? 'Create your account' : 'Welcome back';
    $('#authSub').textContent = up ? 'Claim pixels, track your plots and swap logos anytime.' : 'Log in to manage your pixels.';
    $('#authName').style.display = up ? '' : 'none';
    $('#authSubmit').textContent = up ? 'Create account' : 'Log in';
  }
  /* ---------- real accounts (Firebase, js/auth.js); without its settings the demo sign-in below is used ---------- */
  function authError(msg) { const e = $('#authErr'); e.textContent = msg; e.hidden = !msg; }
  const emailOk = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
  async function submitAuth() {
    const A = window.VXAuth;
    if (!A && window.VX_FIREBASE) { authError('Sign-in is still loading — try again in a moment.'); return; }
    if (!A) { signIn(); return; }
    const up = ($('#authSeg .on') || {}).dataset?.auth !== 'login';
    const email = $('#authEmail').value.trim(), pass = $('#authPass').value, name = $('#authName').value.trim();
    if (!emailOk(email)) { authError('Enter a valid email.'); return; }
    if (up && pass.length < 8) { authError('Use at least 8 characters for the password.'); return; }
    if (!pass) { authError('Enter your password.'); return; }
    const btn = $('#authSubmit'), was = btn.textContent;
    btn.disabled = true; btn.textContent = up ? 'Creating…' : 'Logging in…'; authError('');
    const r = up ? await A.signUp(name, email, pass) : await A.logIn(email, pass);
    btn.disabled = false; btn.textContent = was;
    if (!r.ok) { authError(r.error); return; }
    $('#authPass').value = '';
    PP.track(up ? 'sign_up' : 'log_in');
    if (up) { ui.codeSentAt = Date.now(); showVerify(email); }
  }
  async function googleAuth() {
    const A = window.VXAuth;
    if (!A && window.VX_FIREBASE) { authError('Sign-in is still loading — try again in a moment.'); return; }
    if (!A) { signIn('Google user'); return; }
    authError('');
    const r = await A.google();
    if (!r.ok) { authError(r.error); return; }
    PP.track('google_login');
  }
  async function forgotPassword() {
    const email = $('#authEmail').value.trim();
    if (!emailOk(email)) { authError('Type your email above first, then press “Forgot password?”.'); return; }
    const r = await window.VXAuth.reset(email);
    if (!r.ok) { authError(r.error); return; }
    authError('');
    toast('<b>Check your email</b><small>If there is an account for it, we sent a link to set a new password.</small>', { plain: true, ms: 6000 });
  }
  function showVerify(email) {
    $('#authForm').hidden = true; $('#authSeg').hidden = true; $('#authOr').hidden = true; $('#authSso').hidden = true;
    $('#authVerify').hidden = false;
    $('#authTitle').textContent = 'Confirm your email';
    $('#authSub').textContent = 'One last step before you can claim pixels.';
    email = email || ui.email;
    if (email) $('#authVerifyTo').textContent = `We sent a confirmation link to ${email}.`;
    authError(''); otpError('');
    $('#authVerified').disabled = false;
  }
  // a link from our emails opened this page (see js/auth.js): finish what it was for
  function emailAction() {
    const a = window.VXAuth && window.VXAuth.pendingAction;
    if (!a) return;
    window.VXAuth.pendingAction = null;
    if (a.mode === 'verifyEmail') {
      ui.verified = true;
      setTimeout(() => toast('<b>Email confirmed ✓</b><small>Welcome to Voxelia — you can claim pixels now.</small>', { plain: true, ms: 6000 }), 600);
      if (online) api('/api/me').then(() => syncWorld());
    } else if (a.mode === 'resetPassword') {
      ui.resetCode = a.code;
      $('#resetFor').textContent = `For ${a.email}.`; $('#resetPass').value = ''; $('#resetErr').hidden = true;
      openModal($('#resetModal'));
      setTimeout(() => $('#resetPass').focus(), 80);
    } else if (a.mode === 'recoverEmail') {
      toast('<b>Your email is restored</b><small>Log in with it as before.</small>', { plain: true, ms: 6000 });
    } else {
      toast('<b>This link has expired</b><small>It was already used or is too old. Ask for a new one.</small>', { plain: true, ms: 7000 });
    }
  }
  async function saveNewPassword() {
    const pass = $('#resetPass').value, err = $('#resetErr'), btn = $('#resetGo');
    if (pass.length < 8) { err.textContent = 'Use at least 8 characters.'; err.hidden = false; return; }
    btn.disabled = true; btn.textContent = 'Saving…';
    const r = await window.VXAuth.confirmReset(ui.resetCode, pass);
    btn.disabled = false; btn.textContent = 'Save new password';
    if (!r.ok) { err.textContent = r.code === 'auth/expired-action-code' || r.code === 'auth/invalid-action-code' ? 'This link has expired — ask for a new one with “Forgot password?”.' : r.error; err.hidden = false; return; }
    closeModal($('#resetModal'));
    toast('<b>Password changed ✓</b><small>Log in with your new password.</small>', { plain: true, ms: 6000 });
    openAuth('login');
  }
  /* ---------- 6-digit email code ---------- */
  function otpError(msg) { const e = $('#otpErr'); e.textContent = msg; e.hidden = !msg; $('#otp').classList.toggle('bad', !!msg); }
  const otpValue = () => $$('#otp input').map((i) => i.value).join('');
  function wireOtp() {
    const boxes = $$('#otp input');
    const fill = (from, digits) => {
      let k = from;
      for (const d of digits) { if (k >= boxes.length) break; boxes[k].value = d; boxes[k].classList.add('filled'); k++; }
      (boxes[Math.min(k, boxes.length - 1)]).focus();
      const v = otpValue();
      $('#authVerified').disabled = v.length !== 6;
      if (v.length === 6) checkCode();
    };
    boxes.forEach((b, k) => {
      b.addEventListener('input', () => {
        const d = b.value.replace(/\D/g, '');
        b.value = ''; b.classList.remove('filled'); otpError('');
        if (d) fill(k, d.slice(0, 6 - k)); else $('#authVerified').disabled = true;
      });
      b.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace' && !b.value && k > 0) { boxes[k - 1].value = ''; boxes[k - 1].classList.remove('filled'); boxes[k - 1].focus(); e.preventDefault(); $('#authVerified').disabled = true; }
        else if (e.key === 'ArrowLeft' && k > 0) boxes[k - 1].focus();
        else if (e.key === 'ArrowRight' && k < boxes.length - 1) boxes[k + 1].focus();
        else if (e.key === 'Enter') checkCode();
        else if (e.key.length === 1 && !/\d/.test(e.key) && !e.metaKey && !e.ctrlKey) e.preventDefault(); // digits only
      });
      b.addEventListener('paste', (e) => {
        const d = (e.clipboardData.getData('text') || '').replace(/\D/g, '');
        e.preventDefault();
        if (d) fill(k, d.slice(0, 6 - k));
      });
    });
  }
  // the confirmation link (Firebase sends it, with our own text): send it again, once a minute
  async function sendCode(manual) {
    if (!online || ui.codeSending || !window.VXAuth) return;
    const btn = $('#authResend');
    ui.codeSending = true;
    const r = await window.VXAuth.sendVerify();
    ui.codeSending = false;
    if (!r.ok) { otpError(r.code === 'auth/too-many-requests' ? 'Too many emails — wait a few minutes and try again.' : r.error); return; }
    ui.codeSentAt = Date.now();
    PP.track('verify_sent');
    if (manual) toast('<b>New link sent</b><small>Check your inbox and the Spam folder.</small>', { plain: true });
    btn.disabled = true;
    const tick = () => {
      const left = 60 - Math.floor((Date.now() - ui.codeSentAt) / 1000);
      if (left > 0) { btn.textContent = `Send the link again in ${left} s`; setTimeout(tick, 1000); }
      else { btn.textContent = 'Send the link again'; btn.disabled = false; }
    };
    tick();
  }
  // "I've confirmed": ask Firebase whether the link was opened (quiet = automatic check when the tab gets focus)
  async function checkCode(quiet) {
    if (ui.checking || !window.VXAuth) return;
    ui.checking = true;
    const b = $('#authVerified'), was = "I've confirmed my email";
    if (quiet !== true) { b.disabled = true; b.textContent = 'Checking…'; }
    const ok = await window.VXAuth.checkVerified();
    ui.checking = false; b.disabled = false; b.textContent = was;
    if (!ok) { if (quiet !== true) otpError('Not confirmed yet — open the link in the email (check Spam), then press this button again.'); return; }
    ui.verified = true;
    PP.track('verified');
    await api('/api/me');
    afterVerified();
    syncWorld();
  }
  function afterVerified() {
    const m = $('#authModal');
    if (m.classList.contains('open')) closeModal(m);
    toast(`<b>Email confirmed ✓</b><small>Welcome to Voxelia, ${esc(ui.user || '')}.</small>`, { plain: true });
    const next = ui.afterAuth; ui.afterAuth = null;
    if (next) setTimeout(next, 250);
  }
  // Firebase told us who is signed in (or that nobody is)
  async function onAuthUser(u) {
    if (!u) { if (ui.user) signedOut(); return; }
    const first = !ui.user;
    showUser(u.name);
    ui.verified = u.google ? true : undefined;
    if (online) {
      const me = await api('/api/me');
      if (!window.VXAuth || !window.VXAuth.user) return; // logged out meanwhile
      if (!me.error) { ui.verified = me.verified; ui.email = me.email; ui.uid = me.uid; ui.admin = me.admin; }
      else ui.verified = !!u.verified;
      syncWorld();
    } else ui.verified = u.verified;
    const m = $('#authModal');
    if (!ui.verified) { if (m.classList.contains('open')) showVerify(); return; }
    if (m.classList.contains('open')) {
      closeModal(m);
      toast(`<b>Welcome, ${esc(u.name)}</b><small>You're signed in${u.google ? ' with Google' : ''}.</small>`, { plain: true });
    } else if (first) { /* returning visitor, signed in from last time: no toast */ }
    const next = ui.afterAuth; ui.afterAuth = null;
    if (next) setTimeout(next, 250);
  }
  function showUser(name) {
    ui.user = name;
    $('#loginBtn').hidden = true; $('#signupBtn').hidden = true;
    const av = $('#avatarBtn'); av.hidden = false; av.textContent = (name[0] || '?').toUpperCase();
    $('#mineHeaderBtn').hidden = false;
    $('#logoutBtn').hidden = false;
    $('#deleteMeBtn').hidden = !window.VXAuth;
  }
  function signedOut() {
    ui.user = null; ui.verified = undefined;
    $('#loginBtn').hidden = false; $('#signupBtn').hidden = false;
    $('#avatarBtn').hidden = true; $('#logoutBtn').hidden = true; $('#deleteMeBtn').hidden = true; $('#acctMenu').hidden = true;
    ui.email = ui.uid = null; ui.admin = false; ui.codeSentAt = 0;
    if (ui.panel === 'claim') closePanel();
    // your pixels are still on the planet, just not "yours" in this tab any more
    for (const e of ui.lots.values()) if (e.mine) { e.mine = false; e.plots.forEach((p) => setMine(p, false, e.owner)); }
    ui.reqs = []; renderPending();
  }
  function signIn(fallback) {
    const name = $('#authName').value.trim() || ($('#authEmail').value.split('@')[0]) || fallback || 'Pixel fan';
    PP.track(($('#authSeg .on') || {}).dataset?.auth === 'login' ? 'log_in' : 'sign_up');
    showUser(name);
    closeModal($('#authModal'));
    toast(`<b>Welcome, ${esc(name)}</b><small>You're signed in (demo).</small>`, { plain: true });
    const next = ui.afterAuth; ui.afterAuth = null;
    if (next) setTimeout(next, 250);
  }
  /* =========================================================
     SERVER (online only): everyone's real pixels (/api/world), my account (/api/me), email code (/api/code).
     Buying sends a request; an admin approves it in stats.html, then the pixels appear for everybody.
     ========================================================= */
  const online = !!window.VX_FIREBASE && /^https?:$/.test(location.protocol);
  async function api(path, opts) {
    opts = opts || {};
    // the database (js/fsapi.js, loaded by js/auth.js) — wait for it on the first calls
    if (!window.VXAuthReady) await new Promise((res) => { window.addEventListener('vxauth-ready', res, { once: true }); setTimeout(res, 15000); });
    if (window.VXApi) return window.VXApi(path, opts);
    const h = { 'content-type': 'application/json' };
    if (PP.vid) h['x-vx-vid'] = PP.vid; // lets admins see this browser's clicks under the signed-in account
    const A = window.VXAuth;
    const t = A && A.user ? await A.token().catch(() => null) : null;
    if (t) h.authorization = 'Bearer ' + t;
    try {
      const r = await fetch(path, { method: opts.method || 'GET', headers: h, body: opts.body ? JSON.stringify(opts.body) : undefined, cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return { error: j.error || 'Something went wrong. Please try again.', status: r.status };
      return j;
    } catch { return { error: 'No connection. Check your internet and try again.' }; }
  }
  const u8ToB64 = (u8) => { let t = ''; for (let i = 0; i < u8.length; i += 0x8000) t += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(t); };
  const b64ToU8 = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
  function toPNG(w, h, data) {
    const d = new Uint8ClampedArray(data);
    for (let k = 3; k < d.length; k += 4) d[k] = d[k] > 127 ? 255 : 0; // a pixel is either painted or empty
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    cv.getContext('2d').putImageData(new ImageData(d, w, h), 0, 0);
    return cv.toDataURL('image/png');
  }
  function fromPNG(url, w, h) {
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const g = cv.getContext('2d'); g.drawImage(im, 0, 0); res(g.getImageData(0, 0, w, h).data); };
      im.onerror = rej; im.src = url;
    });
  }
  function setMine(p, on, owner) {
    p.brand.mine = on; p.owner = on ? 'You' : (owner || p.owner);
    if (on && !ui.mine.includes(p)) ui.mine.push(p);
    if (!on) ui.mine = ui.mine.filter((q) => q !== p);
  }
  async function syncWorld() {
    if (!online || ui.syncing) return;
    ui.syncing = true;
    const r = await api('/api/world');
    ui.syncing = false;
    if (r.error || !r.lots) return;
    const seen = new Set();
    let changed = false;
    // purchases waiting for approval: gone ones first (approved → they come back as lots below, or declined)
    const pend = r.pend || [], pids = new Set(pend.map((q) => q.id));
    for (const id of [...ui.pend.keys()]) if (!pids.has(id)) { dropPending(id); changed = true; }
    for (const L of r.lots) { seen.add(L.id); if (applyLot(L)) changed = true; }
    for (const q of pend) if (!ui.lots.has(q.id) && applyPending(q)) changed = true;
    for (const id of [...ui.lots.keys()]) if (!seen.has(id)) { dropLot(id); changed = true; }
    // my requests that were answered since the last look
    const was = ui.reqs.map((q) => q.id), now = r.reqs || [];
    if (window.VXAuth && window.VXAuth.user) {
      was.filter((id) => !now.some((q) => q.id === id)).forEach((id) => {
        const e = ui.lots.get(id);
        if (e && e.mine) {
          const big = e.plots.reduce((a, b) => (b.px > a.px ? b : a));
          toast(`<b>Approved ✓ You own ${fmt(e.plots.reduce((t, q) => t + q.px, 0))} pixels</b><small>${esc(big.place)} · everyone can see your picture now</small>`, { plain: true, ms: 7000, onClick: () => goTo(e.plots) });
          confetti(['#8B5CF6', '#F0569C', '#18B6A0', '#FF8A3D']);
          goTo(e.plots);
        } else toast('<b>Purchase not approved</b><small>Your request was declined — nothing was charged.</small>', { plain: true, ms: 7000 });
      });
      ui.reqs = now;
    }
    renderPending();
    if (changed) { updateStats(); renderIslands(); if (ui.panel === 'market') renderMarket(); }
  }
  // one real lot: a purchase that may cover several sides of the cube (one plot per side, kept as an estate)
  function applyLot(L) {
    const e = ui.lots.get(L.id);
    if (e) {
      let ch = false;
      if (e.mine !== L.mine) { e.mine = L.mine; e.plots.forEach((p) => setMine(p, L.mine, L.owner)); ch = true; }
      if (JSON.stringify(e.brand) !== JSON.stringify(L.brand)) { e.brand = L.brand; e.plots.forEach((p) => { Object.assign(p.brand, L.brand); p.thumb = null; }); }
      if (e.iv !== L.iv) { e.iv = L.iv; loadLotImg(L, e); }
      return ch;
    }
    const plots = [];
    for (const P of L.pieces) {
      const mask = P.mask ? b64ToU8(P.mask) : null;
      // a demo claim made in this tab may sit there: the real owner wins
      for (let y = 0; y < P.h; y++) for (let x = 0; x < P.w; x++) {
        if (mask && !mask[y * P.w + x]) continue;
        const c = PP.cellId(P.f, P.i0 + x, P.j0 + y), q = W.plot[c] >= 0 ? W.plots[W.plot[c]] : null;
        if (q && (q.fake || q.pend) && !q.merged) { W.releasePlot(q); G.refreshPlot(q); }
      }
      const brand = Object.assign({ tag: 'Owner', since: 'Dec 2026', color: '#8B5CF6' }, L.brand);
      brand.color2 = brand.color;
      const pl = W.addPlot(PP.decoratePlot({ f: P.f, i0: P.i0, j0: P.j0, w: P.w, h: P.h, mask, brand, forceLevel: L.level }));
      pl.lotId = L.id; pl.owner = L.owner; pl.srv = { w: P.w, h: P.h };
      W.paintImage(pl, new Uint8ClampedArray(P.w * P.h * 4)); // bare ground until its picture arrives
      G.refreshPlot(pl);
      plots.push(pl);
    }
    if (plots.length > 1) makeEstate(plots, L.brand.name);
    const ne = { plots, mine: !!L.mine, iv: L.iv, brand: L.brand, owner: L.owner };
    ui.lots.set(L.id, ne);
    if (L.mine) plots.forEach((p) => setMine(p, true));
    loadLotImg(L, ne);
    return true;
  }
  // pixels someone bought that wait for approval: shown to everyone as reserved (grey, no picture)
  function applyPending(q) {
    if (ui.pend.has(q.id)) return false;
    const plots = [];
    for (const P of q.pieces) {
      const mask = P.mask ? b64ToU8(P.mask) : null;
      let free = true;
      for (let y = 0; y < P.h && free; y++) for (let x = 0; x < P.w; x++) {
        if (mask && !mask[y * P.w + x]) continue;
        const c = PP.cellId(P.f, P.i0 + x, P.j0 + y), o = W.plot[c] >= 0 ? W.plots[W.plot[c]] : null;
        if (W.plot[c] === -2 || (o && !o.fake && !o.merged)) { free = false; break; }
        if (o && o.fake && !o.merged) { W.releasePlot(o); G.refreshPlot(o); }
      }
      if (!free) continue;
      const brand = { name: q.mine ? 'Your purchase' : 'Reserved', tag: 'Waiting for approval', since: 'Dec 2026', color: '#A7AFC2', color2: '#C9CFDC' };
      const pl = W.addPlot(PP.decoratePlot({ f: P.f, i0: P.i0, j0: P.j0, w: P.w, h: P.h, mask, brand, forceLevel: q.level }));
      pl.lotId = 'pend:' + q.id; pl.pend = true; pl.review = true; pl.owner = q.mine ? 'You' : 'Someone (in review)';
      const img = new Uint8ClampedArray(P.w * P.h * 4);
      for (let k = 0; k < P.w * P.h; k++) { const x = k % P.w, y = (k / P.w) | 0, v = (x + y) % 4 < 2 ? 196 : 214; img[k * 4] = v; img[k * 4 + 1] = v + 4; img[k * 4 + 2] = v + 16; img[k * 4 + 3] = 255; }
      W.paintImage(pl, img);
      G.refreshPlot(pl);
      plots.push(pl);
    }
    ui.pend.set(q.id, plots);
    return plots.length > 0;
  }
  function dropPending(id) {
    (ui.pend.get(id) || []).forEach((p) => { if (!p.merged) { W.releasePlot(p); G.refreshPlot(p); } if (ui.cardOpen && ui.cardPlot === p) closeCard(); });
    ui.pend.delete(id);
  }
  function dropLot(id) {
    const e = ui.lots.get(id);
    if (!e) return;
    e.plots.forEach((p) => {
      setMine(p, false);
      if (p.estate) leaveEstate(p);
      if (!p.merged) { W.releasePlot(p); G.refreshPlot(p); }
    });
    ui.lots.delete(id);
    if (ui.cardOpen && e.plots.includes(ui.cardPlot)) closeCard();
  }
  async function loadLotImg(L, e) {
    const iv = L.iv;
    const imgs = await api(`/api/world?img=${encodeURIComponent(L.id)}&n=${iv}`);
    if (!Array.isArray(imgs) || e.iv !== iv) return;
    for (let k = 0; k < e.plots.length; k++) {
      const p = e.plots[k];
      if (p.merged || !imgs[k] || p.w !== p.srv.w || p.h !== p.srv.h || p.review) continue;
      const data = await fromPNG(imgs[k], p.w, p.h).catch(() => null);
      if (!data) continue;
      W.paintImage(p, data); p.thumb = null; G.refreshPlot(p);
    }
    if (ui.panel === 'market') renderMarket();
    if (ui.cardOpen && e.plots.includes(ui.cardPlot)) showPlotCard(ui.cardPlot);
  }
  function renderPending() {
    const box = $('#minePending');
    if (!box) return;
    box.hidden = !ui.reqs.length;
    box.innerHTML = ui.reqs.map((q) => `<div class="pend-row"><div><b>${esc((q.brand && q.brand.name) || 'Your pixels')}</b><small>${fmt(q.px)} px · $${fmt(q.usd)}</small></div><span class="tag">Waiting for approval</span></div>`).join('');
  }
  // checkout online: the purchase goes to Voxelia for approval (no real payment yet)
  async function payRequest() {
    const btn = $('#payBtn'), was = btn.textContent, sel = ui.sel;
    if (!sel) { closeModal($('#checkoutModal')); return; }
    const st = W.rectStatus(sel.f, sel.i0, sel.j0, sel.w, sel.h, sel.mask);
    if (!st.ok) { btn.textContent = 'Someone just took part of this area'; return; }
    btn.disabled = true; btn.textContent = 'Sending…';
    const data = (ui.previewCanvas || previewCanvas(sel.w, sel.h))._data;
    const pieces = W.pieces(sel);
    let lv = 0, lc = 0;
    pieces.forEach((P) => { for (let k = 0; k < P.cells.length; k += 5) { lv += W.level[P.cells[k]]; lc++; } });
    const level = Math.max(1, Math.min(9, Math.round(lv / lc + 0.5)));
    let r = 0, g = 0, b = 0, n = 0;
    for (let k = 0; k < data.length; k += 4) if (data[k + 3] > 127) { r += data[k]; g += data[k + 1]; b += data[k + 2]; n++; }
    const color = n ? '#' + [r, g, b].map((v) => Math.round(v / n).toString(16).padStart(2, '0')).join('') : '#7FB069';
    const imgs = pieces.map((P) => {
      const pd = new Uint8ClampedArray(P.w * P.h * 4);
      for (let k = 0; k < P.cells.length; k += 5) {
        const cx = P.cells[k + 3] - sel.i0, cy = sel.h - 1 - (P.cells[k + 4] - sel.j0), so = (cy * sel.w + cx) * 4;
        const o = ((P.h - 1 - (P.cells[k + 2] - P.j0)) * P.w + (P.cells[k + 1] - P.i0)) * 4;
        pd[o] = data[so]; pd[o + 1] = data[so + 1]; pd[o + 2] = data[so + 2]; pd[o + 3] = data[so + 3] > 127 ? 255 : 0;
      }
      return toPNG(P.w, P.h, pd);
    });
    const name = $('#brandName').value.trim() || 'Your brand';
    const urlIn = $('#brandUrl').value.trim();
    const px = pieces.reduce((t, P) => t + P.cells.length / 5, 0);
    const usd = Math.round(sel.price || selPrice(sel, px, st.water || 0));
    const res = await api('/api/world', { method: 'POST', body: {
      action: 'buy', level, px, usd, imgs,
      pieces: pieces.map((P) => ({ f: P.f, i0: P.i0, j0: P.j0, w: P.w, h: P.h, mask: P.mask ? u8ToB64(P.mask) : null })),
      brand: { name, url: urlIn.replace(/^https?:\/\//, '') || name.toLowerCase().replace(/[^a-z0-9]+/g, '') + '.example', realUrl: !!urlIn, color },
    } });
    btn.disabled = false; btn.textContent = was;
    if (res.error) { toast(`<b>Couldn't send the purchase</b><small>${esc(res.error)}</small>`, { plain: true, ms: 6000 }); return; }
    PP.track('pay', { px, usd });
    brushReset();
    G.setSelection(null); G.setSelectionImage(null); ui.previewKey = '';
    closeModal($('#checkoutModal'));
    ui.reqs.push({ id: res.id, px, usd, brand: { name } });
    renderPending();
    toast(`<b>Purchase sent for approval</b><small>${fmt(px)} px · $${fmt(usd)} — your pixels appear on the map as soon as Voxelia approves it.</small>`, { plain: true, ms: 7000 });
    ui.logoImg = null; $('#fileInput').value = ''; $('#logoPreview').hidden = true; $('#drop').classList.remove('has-img');
    ui.art = null; ui.px.undo = []; $('#autoNote').hidden = true; $('#editLogoBtn').hidden = true;
    if (ui.artMode === 'draw') setArtMode('upload');
    $('#brandName').value = ''; $('#brandUrl').value = '';
    openPanel('mine');
  }
  // an edited picture / name of a real lot goes to the server, so everyone sees it after reload too
  function pushLot(p, raw) {
    if (!online || !p.lotId) return;
    const e = ui.lots.get(p.lotId);
    if (!e || !e.mine) return;
    const same = e.plots.every((q) => !q.merged && q.w === q.srv.w && q.h === q.srv.h);
    if (!same) { toast('<b>Saved in this browser only</b><small>Split or joined pixels are not kept on the server yet.</small>', { plain: true }); return; }
    const imgs = e.plots.map((q) => (q === p ? toPNG(p.w, p.h, raw) : toPNG(q.w, q.h, plotArt(q))));
    const brand = { name: p.brand.name, url: p.brand.url, realUrl: !!p.brand.realUrl, color: p.brand.color };
    api('/api/world', { method: 'POST', body: { action: 'edit', id: p.lotId, imgs, brand } }).then((r) => {
      if (r.error) toast(`<b>Couldn't save the picture</b><small>${esc(r.error)}</small>`, { plain: true, ms: 6000 });
      else { e.iv = r.iv; e.brand = Object.assign({}, e.brand, brand); }
    });
  }
  // Settings → Delete my account: all pixels become free, pictures are deleted, the login is removed
  async function deleteAccount() {
    const btn = $('#delGo'), err = $('#delErr');
    btn.disabled = true; btn.textContent = 'Deleting…'; err.hidden = true;
    const r = await api('/api/me', { method: 'DELETE' });
    if (r.error) { err.textContent = r.error; err.hidden = false; btn.disabled = false; btn.textContent = 'Delete my account'; return; }
    const d = await window.VXAuth.deleteMe();
    PP.track('delete_account');
    if (!d.ok) await window.VXAuth.logOut();
    closeModal($('#deleteModal'));
    toast(d.ok ? '<b>Account deleted</b><small>Your pixels are free again and your pictures are gone.</small>'
      : '<b>Your pixels and pictures are deleted</b><small>To remove the login too, log in again and press “Delete my account” once more.</small>', { plain: true, ms: 8000 });
    btn.textContent = 'Delete my account';
    for (const [id, e] of [...ui.lots]) if (e.mine) dropLot(id);
    ui.reqs = []; renderPending();
    updateStats(); renderIslands();
  }
  function toggleTheme() {
    const dark = body.classList.toggle('dark');
    store.set('pp-theme', dark ? 'dark' : 'light');
    G.setTheme(dark);
    $('meta[name=theme-color]').setAttribute('content', dark ? '#07070D' : '#F5F5F7');
  }

  /* =========================================================
     TOASTS, CONFETTI, PERF
     ========================================================= */
  function toast(html, opts) {
    opts = opts || {};
    const box = $('#toasts');
    const el = document.createElement('div');
    el.className = 'toast' + (opts.plain ? ' plain' : '');
    el.innerHTML = html;
    if (opts.onClick) { el.style.cursor = 'pointer'; el.addEventListener('click', opts.onClick); }
    box.prepend(el);
    while (box.children.length > 3) box.lastChild.remove();
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 420); }, opts.ms || 4600);
  }
  function confetti(colors) {
    const box = $('#confetti');
    const cx = innerWidth / 2, cy = innerHeight * 0.42;
    for (let k = 0; k < 110; k++) {
      const i = document.createElement('i');
      const s = 6 + Math.random() * 8;
      i.style.cssText = `left:${cx}px;top:${cy}px;width:${s}px;height:${s}px;background:${colors[k % colors.length]}`;
      box.appendChild(i);
      const a = Math.random() * Math.PI * 2, v = 180 + Math.random() * 420;
      const dx = Math.cos(a) * v, dy = Math.sin(a) * v - 220;
      i.animate([
        { transform: 'translate(-50%,-50%) rotate(0deg)', opacity: 1 },
        { transform: `translate(${dx}px, ${dy + 520}px) rotate(${(Math.random() - 0.5) * 900}deg)`, opacity: 0 },
      ], { duration: 1500 + Math.random() * 900, easing: 'cubic-bezier(.2,.7,.4,1)' }).onfinish = () => i.remove();
    }
  }
  function perfLoop() {
    let frames = 0, t0 = performance.now();
    const tick = (now) => {
      frames++;
      if (now - t0 > 500) {
        const fps = frames * 1000 / (now - t0);
        frames = 0; t0 = now;
        if (!$('#perf').hidden) {
          const s = G.stats();
          $('#perf').textContent = `${fps.toFixed(0)} fps\ndraw calls  ${s.calls}\ntriangles   ${fmt(s.frameTris)}\nplots       ${fmt(W.plots.length)}`;
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  boot();
})();
