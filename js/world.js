/* Voxelia — map data (1,003,686 pixels on a flat island map), async generation, pixel colour texture,
   greedy-meshed block geometry in 96 chunks. */
(function (PP) {
  'use strict';
  const N = PP.N, NN = PP.NN, TOTAL = PP.TOTAL;

  const KIND = { WATER: 0, SAND: 1, GRASS: 2, ROCK: 3, SNOW: 4, ICE: 5, PLOT: 6, HQ: 7 };
  const DECO = { NONE: 0, TREE: 1, PINE: 2, PALM: 3, HOUSE: 4 };
  PP.KIND = KIND; PP.DECO = DECO;
  const MAX_LEVEL = 15;
  const ISLET_MAX = 2500; // land pieces up to this many pixels count as islets

  // land on the flat map: overlapping named regions that merge into big continents (X west→east, Y south→north,
  // radius in map pixels, mountain height). Order matters: demo brands refer to regions by index.
  const ISLANDS = [
    // centre continent
    { name: 'Mango Atoll',    X: 1000, Y: 470, r: 190, h: 0.82 },
    { name: 'Pixel Peaks',    X: 980,  Y: 770, r: 165, h: 1.25 },
    { name: 'Coconut Keys',   X: 930,  Y: 230, r: 150, h: 0.45 },
    // north-west continent
    { name: 'Cobalt Bay',     X: 210,  Y: 600, r: 175, h: 0.72 },
    { name: 'Sunny Reef',     X: 400,  Y: 760, r: 180, h: 0.78 },
    // north-east continent
    { name: 'Ember Isle',     X: 1450, Y: 790, r: 210, h: 1.15 },
    { name: 'Kiwi Coast',     X: 1760, Y: 760, r: 195, h: 0.85 },
    // south-west continent
    { name: 'Lagoona',        X: 560,  Y: 310, r: 175, h: 0.7 },
    // north-east continent
    { name: 'Maple Ridge',    X: 1290, Y: 600, r: 150, h: 1.1 },
    // south-west continent
    { name: 'Papaya Islands', X: 470,  Y: 140, r: 130, h: 0.6 },
    // centre continent
    { name: 'Driftwood',      X: 1120, Y: 130, r: 110, h: 0.6 },
    // north-west continent
    { name: 'Saffron Sands',  X: 380,  Y: 540, r: 150, h: 0.55 },
    { name: 'Voxelia HQ',     X: 1252, Y: 250, r: 95,  h: 0.45 },
    // north-east continent
    { name: 'Coral Crown',    X: 1640, Y: 560, r: 170, h: 0.9 },
    // south-east continent
    { name: 'Turtle Cove',    X: 1700, Y: 250, r: 165, h: 0.6 },
    { name: 'Mint Lagoon',    X: 1530, Y: 320, r: 110, h: 0.55 },
    { name: 'Opal Isles',     X: 1880, Y: 190, r: 105, h: 0.5 },
    { name: 'Fig Island',     X: 640,  Y: 880, r: 90,  h: 0.7 },
  ];
  ISLANDS.forEach((s) => { s.dir = PP.toWorld(s.X, s.Y); s.size = s.r * PP.CELL; });

  const W = PP.world = {
    ISLANDS, MAX_LEVEL,
    level: new Uint8Array(TOTAL),
    kind: new Uint8Array(TOTAL),
    deco: new Uint8Array(TOTAL),
    sea: new Uint8Array(TOTAL),          // ocean shade 0 (shallow) .. 255 (deep)
    plot: new Int32Array(TOTAL).fill(-1), // -1 free, -2 reserved HQ, ≥0 plot index
    island: new Int8Array(TOTAL).fill(-1),
    tex: new Uint8Array(TOTAL * 4),       // sRGB top colour per pixel; alpha = material flag
    tone: new Uint8Array(TOTAL),          // terrain height used for colour tint (meadow → mountain → snow)
    plots: [],
    islandCells: ISLANDS.map(() => []),
    hqCells: null,
  };

  /* ---------------- neighbours (edge order S, E, N, W = CCW corner order) ---------------- */
  const EDGE_D = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const BORDER = new Int32Array(PP.BX * PP.BY * 4 * N);
  (function () {
    const d = [0, 0, 0];
    for (let f = 0; f < PP.BX * PP.BY; f++) for (let e = 0; e < 4; e++) for (let k = 0; k < N; k++) {
      const i = e === 1 ? N - 1 : e === 3 ? 0 : k;
      const j = e === 0 ? 0 : e === 2 ? N - 1 : k;
      PP.faceDir(f, i + 0.5 + EDGE_D[e][0], j + 0.5 + EDGE_D[e][1], d);
      BORDER[(f * 4 + e) * N + k] = PP.dirToCell(d[0], d[1], d[2]);
    }
  })();
  function nb(id, e) {
    const f = (id / NN) | 0, rem = id - f * NN, i = rem % N, j = (rem / N) | 0;
    if (e === 0) return j > 0 ? id - N : BORDER[(f * 4) * N + i];
    if (e === 1) return i < N - 1 ? id + 1 : BORDER[(f * 4 + 1) * N + j];
    if (e === 2) return j < N - 1 ? id + N : BORDER[(f * 4 + 2) * N + i];
    return i > 0 ? id - 1 : BORDER[(f * 4 + 3) * N + j];
  }
  W.nb = nb;

  /* ---------------- palette (sRGB bytes) ---------------- */
  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const PAL = {
    sand: hex('#F8DD95'), sandWall: hex('#E2B565'), sandLip: hex('#F3D386'),
    grassLo: hex('#B4E66A'), grassHi: hex('#58B046'), forest: hex('#3F9B45'), dirt: hex('#C48957'),
    rockLo: hex('#C4B9AB'), rockHi: hex('#9A9187'), rockWall: hex('#8C8379'),
    snow: hex('#FBFDFF'), snowWall: hex('#B9B1A7'),
    ice: hex('#EAF6FF'), iceWall: hex('#B9D9F2'),
    foam: hex('#C9FBF1'), shallow: hex('#62E3E4'), mid: hex('#33BDF2'), deep: hex('#2387E3'), abyss: hex('#1F6FD6'),
  };
  PP.PAL = PAL;
  // allocation-free: runs for every one of the 1,003,686 pixels
  W.topColor = function (id, out) {
    const k = W.kind[id], L = W.level[id];
    let a, b, t = 0;
    switch (k) {
      case KIND.SAND: a = b = PAL.sand; break;
      case KIND.GRASS: if (W.deco[id] === DECO.TREE || W.deco[id] === DECO.PINE) a = b = PAL.forest; else { a = PAL.grassLo; b = PAL.grassHi; t = (W.tone[id] - 2) / 6; } break;
      case KIND.ROCK: a = PAL.rockLo; b = PAL.rockHi; t = (W.tone[id] - 8) / 4; break;
      case KIND.SNOW: a = b = PAL.snow; break;
      case KIND.ICE: a = b = PAL.ice; break;
      default: { // water
        const s = W.sea[id] / 255;
        if (s < 0.33) { a = PAL.shallow; b = PAL.mid; t = s / 0.33; }
        else if (s < 0.7) { a = PAL.mid; b = PAL.deep; t = (s - 0.33) / 0.37; }
        else { a = PAL.deep; b = PAL.abyss; t = (s - 0.7) / 0.3; }
      }
    }
    const m = 1 + (PP.hash(id) - 0.5) * (k === KIND.WATER ? 0.035 : k === KIND.SNOW || k === KIND.ICE ? 0.03 : 0.1);
    out[0] = (a[0] + (b[0] - a[0]) * t) * m; out[1] = (a[1] + (b[1] - a[1]) * t) * m; out[2] = (a[2] + (b[2] - a[2]) * t) * m;
    return out;
  };
  W.wallColors = function (id) { // [body, lip]
    const k = W.kind[id], L = W.level[id];
    switch (k) {
      case KIND.SAND: return [PAL.sandWall, PAL.sandLip];
      case KIND.GRASS: return [PAL.dirt, mixc(PAL.grassLo, PAL.grassHi, (W.tone[id] - 2) / 6)];
      case KIND.ROCK: return [PAL.rockWall, mixc(PAL.rockLo, PAL.rockHi, (W.tone[id] - 8) / 4)];
      case KIND.SNOW: return [PAL.snowWall, PAL.snow];
      case KIND.ICE: return [PAL.iceWall, PAL.ice];
      case KIND.HQ: return [hex('#5B4BEA'), hex('#8E7BFF')];
      case KIND.PLOT: { const p = W.plots[W.plot[id]]; return [p.wallRGB, p.lipRGB]; }
    }
    return [PAL.shallow, PAL.shallow];
  };
  const PAINT_TMP = [0, 0, 0];
  W.paintCell = function (id) {
    const o = id * 4, t = W.tex;
    if (W.kind[id] === KIND.PLOT || W.kind[id] === KIND.HQ) return; // painted by logo
    const c = W.topColor(id, PAINT_TMP);
    t[o] = Math.min(255, c[0]); t[o + 1] = Math.min(255, c[1]); t[o + 2] = Math.min(255, c[2]);
    t[o + 3] = W.level[id] === 0 ? 255 : 0;
  };

  /* ---------------- async generation ---------------- */
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  function levelFromElevation(e) { return Math.min(MAX_LEVEL, 1 + Math.floor(e / 0.068)); }
  function kindFromLevel(L) { return L <= 1 ? KIND.SAND : L <= 7 ? KIND.GRASS : L <= 12 ? KIND.ROCK : KIND.SNOW; }

  function generateFresh(onProgress) {
    const n1 = PP.makeNoise(11), n2 = PP.makeNoise(29), n3 = PP.makeNoise(53), n4 = PP.makeNoise(97);
    const MW = PP.MW, MH = PP.MH, C = PP.CELL;
    let id = 0;
    const stages = [];
    // the coastline warp is very smooth: sample it on a 4-pixel lattice and interpolate
    const CW = 4, GX = Math.ceil(MW / CW) + 2, GY = Math.ceil(MH / CW) + 2, warpGrid = new Float32Array(GX * GY);
    for (let gy = 0; gy < GY; gy++) for (let gx = 0; gx < GX; gx++) {
      const x = (gx * CW - MW / 2) * C, z = (MH / 2 - gy * CW) * C;
      // ragged coasts: bays and peninsulas at several scales
      warpGrid[gy * GX + gx] = n1.fbm(x * 1.5, 0.37, z * 1.5, 6) * 0.95 + n2.fbm(x * 5.5, 1.7, z * 5.5, 3) * 0.18;
    }

    // stage 1 — elevation
    stages.push(function terrain(budget) {
      const end = Math.min(TOTAL, id + budget);
      for (; id < end; id++) {
        const f = (id / NN) | 0, rem = id - f * NN, X = (f % PP.BX) * N + rem % N, Y = ((f / PP.BX) | 0) * N + ((rem / N) | 0);
        const x = (X + 0.5 - MW / 2) * C, z = (MH / 2 - Y - 0.5) * C, y = 0.37;
        const gx = (X + 0.5) / CW, gy = (Y + 0.5) / CW, gi = gx | 0, gj = gy | 0, tx = gx - gi, ty = gy - gj, g0 = gj * GX + gi;
        const warp = (warpGrid[g0] * (1 - tx) + warpGrid[g0 + 1] * tx) * (1 - ty) + (warpGrid[g0 + GX] * (1 - tx) + warpGrid[g0 + GX + 1] * tx) * ty;
        let best = -1, bestV = -9;
        for (let k = 0; k < ISLANDS.length; k++) {
          const s = ISLANDS[k], dx = X - s.X, dy = Y - s.Y;
          if (Math.abs(dx) > s.r * 2.4 || Math.abs(dy) > s.r * 2.4) continue;
          const v = 1 - (Math.sqrt(dx * dx + dy * dy) / s.r + warp * (0.9 + (k % 3) * 0.12));
          if (v > bestV) { bestV = v; best = k; }
        }
        // near the map's edge the land recedes (a natural, ragged coast — never a straight cut)
        const edge = Math.min(X, Y, MW - 1 - X, MH - 1 - Y);
        if (edge < 170) bestV -= 0.75 * smooth(170, 0, edge);
        // grassy plains that rise from the beach + separate mountain ranges (ridged noise)
        let e;
        if (bestV > 0) {
          const plain = 0.32 * smooth(0, 0.32, bestV);
          const ridge = 1 - Math.abs(n4.fbm(x * 6.5, y * 6.5, z * 6.5, 2) * 1.7);
          const zone = smooth(0.02, 0.22, n1(x * 1.7 + 9.1, y * 1.7 - 4.2, z * 1.7 + 2.3)); // only some regions get mountains
          const mount = Math.max(0, ridge - 0.6) * 1.9 * ISLANDS[best].h * smooth(0.1, 0.5, bestV) * zone;
          e = plain + mount;
        } else e = Math.max(-1, bestV) * 0.55;
        e += n2.fbm(x * 6, y * 6, z * 6, 3) * 0.12;
        const s2 = n3.fbm(x * 11 + 3.1, y * 11 - 1.7, z * 11 + 8.2, 3);
        if (s2 > 0.37) e = Math.max(e, (s2 - 0.37) * 2.2 - 0.005);
        // open sea all around the edge of the map
        // …fading into the deepest blue right at the edge, the same colour as the open ocean around the map
        if (edge < 70) e = Math.min(e, -0.02 - 0.74 * smooth(70, 0, edge));

        let L = 0, kind = KIND.WATER;
        if (e > 0) { L = levelFromElevation(e); kind = kindFromLevel(L); }
        W.level[id] = L; W.kind[id] = kind;
        W.sea[id] = e < 0 ? Math.min(255, Math.round(-e * 340)) : 0;
        if (L > 0 && bestV > -0.55) W.island[id] = best;
      }
      return id / TOTAL;
    });
    // stage 2 — cleanup (lone pixels, beaches, gentle steps)
    stages.push(function cleanup() {
      const L = W.level, K = W.kind;
      for (let pass = 0; pass < 2; pass++) {
        for (let c = 0; c < TOTAL; c++) {
          let land = 0;
          for (let e = 0; e < 4; e++) if (L[nb(c, e)] > 0) land++;
          if (L[c] > 0 && land <= 1 && K[c] !== KIND.ICE) { L[c] = 0; K[c] = KIND.WATER; W.island[c] = -1; W.sea[c] = 8; }
          else if (L[c] === 0 && land >= 3) { L[c] = 1; K[c] = KIND.SAND; }
        }
      }
      // beaches: every coastal land pixel is sand at level 1
      for (let c = 0; c < TOTAL; c++) {
        if (L[c] < 1 || K[c] === KIND.ICE) continue;
        for (let e = 0; e < 4; e++) if (L[nb(c, e)] === 0) { L[c] = 1; K[c] = KIND.SAND; break; }
      }
      // limit steps for grass so hills read as terraces (cliffs allowed on rock)
      for (let pass = 0; pass < 3; pass++) {
        for (let c = 0; c < TOTAL; c++) {
          if (L[c] < 2 || K[c] === KIND.ICE) continue;
          let mn = 99;
          for (let e = 0; e < 4; e++) mn = Math.min(mn, L[nb(c, e)]);
          const lim = K[c] === KIND.ROCK || K[c] === KIND.SNOW ? 3 : 2;
          if (L[c] > mn + lim) { L[c] = mn + lim; K[c] = kindFromLevel(L[c]); }
        }
      }
      return 1;
    });
    // stage 3 — foam / shallow ring around every coast (BFS)
    stages.push(function shores() {
      const dist = new Uint8Array(TOTAL);
      let frontier = new Int32Array(TOTAL), next = new Int32Array(TOTAL), fn = 0;
      for (let c = 0; c < TOTAL; c++) if (W.level[c] > 0) frontier[fn++] = c;
      for (let dd = 1; dd <= 10 && fn; dd++) {
        let nn = 0;
        for (let q = 0; q < fn; q++) {
          const c = frontier[q];
          for (let e = 0; e < 4; e++) {
            const m = nb(c, e);
            if (W.level[m] === 0 && dist[m] === 0) { dist[m] = dd; next[nn++] = m; }
          }
        }
        const t = frontier; frontier = next; next = t; fn = nn;
      }
      for (let c = 0; c < TOTAL; c++) {
        const dd = dist[c];
        if (W.level[c] === 0 && dd > 0) W.sea[c] = Math.min(W.sea[c], dd <= 1 ? 0 : (dd - 1) * 10);
      }
      W._foam = dist;
      return 1;
    });
    // stage 4 — decoration (forests, pines, palms, villages)
    stages.push(function decorate() {
      const nz = PP.makeNoise(77), v = [0, 0, 0];
      for (let c = 0; c < TOTAL; c++) {
        const k = W.kind[c];
        if (k !== KIND.GRASS && k !== KIND.SAND && !(k === KIND.ROCK && W.level[c] <= 9)) continue;
        PP.cellCenter(c, v);
        const forest = nz.fbm(v[0] * 14, 5.3, v[2] * 14, 3);
        const h = PP.hash(c * 7 + 3);
        const L = W.level[c];
        if (k === KIND.GRASS) {
          if (forest > 0.08 && h < 0.07 + (forest - 0.08) * 1.4) W.deco[c] = L >= 6 ? DECO.PINE : DECO.TREE;
          else if (forest < -0.22 && L <= 4 && h < 0.022) W.deco[c] = DECO.HOUSE;
        } else if (k === KIND.ROCK) {
          if (forest > 0.15 && h < 0.08) W.deco[c] = DECO.PINE;
        } else if (k === KIND.SAND) {
          if (forest > -0.05 && h < 0.018) W.deco[c] = DECO.PALM;
        }
      }
      // colour tone follows the terrain height (meadow → mountain → snow)
      W.tone.set(W.level);
      // islets: small separate pieces of land that can be bought whole (see PP.ISLET_RATE)
      W.islet = new Int32Array(TOTAL).fill(-1); W.islets = [];
      const seen = new Uint8Array(TOTAL), stack = [];
      for (let c0 = 0; c0 < TOTAL; c0++) {
        if (seen[c0] || W.level[c0] === 0) continue;
        const cells = [c0]; seen[c0] = 1; stack.push(c0);
        while (stack.length) {
          const c = stack.pop();
          for (let e = 0; e < 4; e++) { const m = nb(c, e); if (!seen[m] && W.level[m] > 0) { seen[m] = 1; cells.push(m); if (cells.length < 4000) stack.push(m); } }
        }
        if (cells.length >= 12 && cells.length <= ISLET_MAX) {
          const id = W.islets.length;
          for (const c of cells) W.islet[c] = id;
          W.islets.push({ id, cells, size: cells.length });
        }
      }
      // island membership lists (for placing demo plots) — islets stay empty, ready to be bought whole
      for (let c = 0; c < TOTAL; c++) if (W.island[c] >= 0 && W.level[c] > 0 && W.kind[c] !== KIND.ICE && W.islet[c] < 0) W.islandCells[W.island[c]].push(c);
      return 1;
    });
    // stage 5 — Voxelia HQ: 8,008 pixels in the middle of block 2 (on the HQ island)
    stages.push(function hq() {
      const cand = [];
      const c0 = (N - 1) / 2;
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const di = i - c0, dj = j - c0;
        if (di * di + dj * dj < 56 * 56) cand.push([PP.cellId(2, i, j), di * di + dj * dj + PP.hash(i * 977 + j) * 0.01]);
      }
      cand.sort((a, b) => a[1] - b[1]);
      W.hqCells = cand.slice(0, PP.RESERVED).map((x) => x[0]);
      for (const c of W.hqCells) { W.plot[c] = -2; W.kind[c] = KIND.HQ; W.level[c] = 3; W.deco[c] = 0; }
      return 1;
    });
    // stage 6 — paint
    stages.push(function paint() { for (let c = 0; c < TOTAL; c++) W.paintCell(c); return 1; });

    const weights = [0.72, 0.08, 0.05, 0.07, 0.02, 0.06];
    return new Promise((resolve) => {
      let s = 0, done = 0;
      function tick() {
        const t0 = performance.now();
        while (s < stages.length && performance.now() - t0 < 30) {
          const p = s === 0 ? stages[0](24000) : stages[s]();
          if (p >= 1) { done += weights[s]; s++; if (s > 0) break; }
          else onProgress && onProgress(done + weights[s] * p);
        }
        onProgress && onProgress(Math.min(1, done));
        if (s < stages.length) setTimeout(tick, 0); else resolve();
      }
      tick();
    });
  }

  /* ---------------- map cache ----------------
     The map is the same for every visit, so after the first build it is kept in the browser (IndexedDB)
     and the next visit loads it in well under a second instead of generating 2,000,000 pixels again.
     The key follows the generator's own code, the islands and the grid: change any of them and the
     old copy is simply ignored. Bump GEN_VERSION after changing colours/noise outside these functions. */
  const GEN_VERSION = 'map-1';
  const FIELDS = ['level', 'kind', 'deco', 'sea', 'plot', 'island', 'tex', 'tone', 'islet'];
  function genKey() {
    const src = GEN_VERSION + PP.MW + 'x' + PP.MH + generateFresh + W.topColor + W.paintCell +
      JSON.stringify(ISLANDS.map((s) => [s.name, s.X, s.Y, s.r, s.h]));
    let h = 2166136261;
    for (let i = 0; i < src.length; i++) h = Math.imul(h ^ src.charCodeAt(i), 16777619);
    return 'v' + (h >>> 0).toString(36) + '-' + src.length;
  }
  function idb() {
    return new Promise((res, rej) => {
      if (!window.indexedDB) return rej(new Error('no idb'));
      const r = indexedDB.open('voxelia-map', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('map');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      setTimeout(() => rej(new Error('idb timeout')), 4000);
    });
  }
  async function loadCached(key) {
    const db = await idb();
    const v = await new Promise((res, rej) => {
      const q = db.transaction('map').objectStore('map').get('world');
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    });
    db.close();
    if (!v || v.key !== key || !FIELDS.every((f) => v[f] && v[f].length === (f === 'tex' ? TOTAL * 4 : TOTAL))) return false;
    for (const f of FIELDS) W[f] = v[f];
    W.islets = [];
    for (let k = 0, o = 0; k < v.isletSizes.length; k++) {
      const n = v.isletSizes[k];
      W.islets.push({ id: k, cells: Array.from(v.isletCells.subarray(o, o + n)), size: n }); o += n;
    }
    W.islandCells = v.islandCells.map((a) => Array.from(a));
    W.hqCells = Array.from(v.hqCells);
    return true;
  }
  function saveCached(key) {
    // copy now (before logos are painted into the map); the browser writes it in the background
    const v = { key };
    for (const f of FIELDS) v[f] = W[f].slice();
    v.isletSizes = Int32Array.from(W.islets.map((it) => it.size));
    v.isletCells = Int32Array.from([].concat(...W.islets.map((it) => it.cells)));
    v.islandCells = W.islandCells.map((l) => Int32Array.from(l));
    v.hqCells = Int32Array.from(W.hqCells);
    idb().then((db) => {
      const tx = db.transaction('map', 'readwrite');
      tx.objectStore('map').put(v, 'world');
      tx.oncomplete = tx.onerror = tx.onabort = () => db.close();
    }).catch(() => {});
  }
  W.generate = async function (onProgress) {
    const key = genKey();
    try {
      if (await loadCached(key)) { W.fromCache = true; onProgress && onProgress(1); return; }
    } catch (e) { /* private mode / no storage: just build it */ }
    await generateFresh(onProgress);
    try { saveCached(key); } catch (e) { /* storage full: fine, next visit builds again */ }
  };

  /* ---------------- plots ---------------- */
  // Areas live in unfolded coordinates of their anchor face f (see PP.unfoldCell), so they may cross face edges.
  // mask (optional): Uint8Array w×h, row = y - j0; only cells with mask > 0 belong to the area
  // own: index of a plot whose pixels count as free (editing your own plot)
  W.rectStatus = function (f, i0, j0, w, h, mask, own) {
    const owners = new Set();
    let water = 0, reserved = false, count = 0, taken = 0;
    for (let y = j0; y < j0 + h; y++) for (let x = i0; x < i0 + w; x++) {
      if (mask && !mask[(y - j0) * w + (x - i0)]) continue;
      const c = PP.unfoldCell(f, x, y);
      if (c < 0) continue;
      count++;
      const p = W.plot[c];
      if (p === -2) { reserved = true; taken++; } else if (p >= 0 && p !== own) { owners.add(p); taken++; }
      if (W.level[c] === 0) water++;
    }
    if (!count) return { ok: false, reason: 'empty', water, count };
    if (reserved) return { ok: false, reason: 'reserved', water, count, taken };
    if (owners.size) return { ok: false, reason: 'taken', owners: [...owners], water, count, taken };
    return { ok: true, water, count };
  };
  // a box takes only the free pixels inside it: taken, reserved and off-planet cells are left out
  W.freeMask = function (f, i0, j0, w, h) {
    const mask = new Uint8Array(w * h);
    let count = 0, skipped = 0, water = 0;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const c = PP.unfoldCell(f, i0 + x, j0 + y);
        if (c < 0) continue;
        if (W.plot[c] !== -1) { skipped++; continue; }
        mask[row + x] = 255; count++;
        if (W.level[c] === 0) water++;
      }
    }
    return { mask: count === w * h ? null : mask, count, skipped, water };
  };
  // split an area into one face-local piece per cube face it touches
  W.pieces = function (sel) {
    const by = new Map();
    for (let y = sel.j0; y < sel.j0 + sel.h; y++) for (let x = sel.i0; x < sel.i0 + sel.w; x++) {
      if (sel.mask && !sel.mask[(y - sel.j0) * sel.w + (x - sel.i0)]) continue;
      const c = PP.unfoldCell(sel.f, x, y);
      if (c < 0) continue;
      const [f, i, j] = PP.cellFIJ(c);
      let P = by.get(f);
      if (!P) by.set(f, P = { f, i0: i, j0: j, i1: i, j1: j, cells: [] });
      P.cells.push(c, i, j, x, y);
      if (i < P.i0) P.i0 = i; if (i > P.i1) P.i1 = i; if (j < P.j0) P.j0 = j; if (j > P.j1) P.j1 = j;
    }
    return [...by.values()].map((P) => {
      const w = P.i1 - P.i0 + 1, h = P.j1 - P.j0 + 1, mask = new Uint8Array(w * h);
      for (let k = 0; k < P.cells.length; k += 5) mask[(P.cells[k + 2] - P.j0) * w + (P.cells[k + 1] - P.i0)] = 255;
      return { f: P.f, i0: P.i0, j0: P.j0, w, h, mask: P.cells.length / 5 === w * h ? null : mask, cells: P.cells };
    });
  };
  // shrink a plot's box to the pixels it still has
  W.compactPlot = function (plot) {
    if (!plot.mask) return;
    let i0 = N, j0 = N, i1 = -1, j1 = -1, n = 0;
    for (let y = 0; y < plot.h; y++) for (let x = 0; x < plot.w; x++) if (plot.mask[y * plot.w + x]) {
      n++; if (x < i0) i0 = x; if (x > i1) i1 = x; if (y < j0) j0 = y; if (y > j1) j1 = y;
    }
    if (!n) return;
    const w = i1 - i0 + 1, h = j1 - j0 + 1, m = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = plot.mask[(y + j0) * plot.w + x + i0];
    plot.i0 += i0; plot.j0 += j0; plot.w = w; plot.h = h; plot.mask = n === w * h ? null : m;
    plot.center = PP.faceDir(plot.f, plot.i0 + w / 2, plot.j0 + h / 2);
  };
  // every pixel id of a plot
  W.cellsOf = function (plot) {
    const out = [];
    for (let y = 0; y < plot.h; y++) for (let x = 0; x < plot.w; x++) {
      if (plot.mask && !plot.mask[y * plot.w + x]) continue;
      out.push(PP.cellId(plot.f, plot.i0 + x, plot.j0 + y));
    }
    return out;
  };
  // cut some pixels out of a plot into a plot of their own (same artwork, same owner until it's sold)
  W.splitCells = function (plot, ids) {
    const mine = ids.filter((c) => W.plot[c] === plot.idx);
    if (!mine.length || mine.length >= plot.px) return null;
    let i0 = N, j0 = N, i1 = -1, j1 = -1;
    const fij = mine.map((c) => PP.cellFIJ(c));
    for (const [, i, j] of fij) { if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; }
    const w = i1 - i0 + 1, h = j1 - j0 + 1, mask = new Uint8Array(w * h);
    if (!plot.mask) plot.mask = new Uint8Array(plot.w * plot.h).fill(255);
    for (const [, i, j] of fij) {
      mask[(j - j0) * w + (i - i0)] = 255;
      plot.mask[(j - plot.j0) * plot.w + (i - plot.i0)] = 0;
    }
    const np = Object.assign({}, plot, { f: plot.f, i0, j0, w, h, mask: mine.length === w * h ? null : mask, brand: Object.assign({}, plot.brand),
      listing: null, auction: null, thumb: null, idx: W.plots.length, px: mine.length, review: false });
    for (const c of mine) W.plot[c] = np.idx;
    const share = mine.length / plot.px;
    np.paid = Math.max(1, Math.round((plot.paid || plot.px) * share));
    if (plot.boughtFor) np.boughtFor = Math.max(1, Math.round(plot.boughtFor * share));
    np.water = Math.round((plot.water || 0) * share);
    plot.paid = Math.max(1, (plot.paid || plot.px) - np.paid);
    if (plot.boughtFor) plot.boughtFor = Math.max(1, plot.boughtFor - (np.boughtFor || 0));
    plot.water = Math.max(0, (plot.water || 0) - np.water);
    plot.px -= mine.length; plot.thumb = null;
    W.compactPlot(plot);
    np.center = PP.faceDir(np.f, i0 + w / 2, j0 + h / 2);
    np.place = W.placeName(np.center);
    W.plots.push(np);
    return np;
  };
  // every pixel of a plot becomes a 1-pixel plot of its own; the picture stays exactly as it is.
  // One pass (fast even for big logos). The original plot keeps its first pixel. Returns all pieces.
  W.pixelizePlot = function (plot) {
    const cells = W.cellsOf(plot);
    if (cells.length < 2) return [plot];
    const total = plot.px, paid = plot.paid || plot.px, bought = plot.boughtFor || 0, water = plot.water || 0;
    const out = [plot];
    for (let k = 1; k < cells.length; k++) {
      const c = cells[k], [f, i, j] = PP.cellFIJ(c);
      const np = Object.assign({}, plot, { f, i0: i, j0: j, w: 1, h: 1, mask: null, brand: Object.assign({}, plot.brand),
        listing: null, auction: null, thumb: null, idx: W.plots.length, px: 1, review: false, estate: null });
      np.paid = Math.max(1, Math.round(paid / total));
      if (bought) np.boughtFor = Math.max(1, Math.round(bought / total));
      np.water = k < water ? 1 : 0; // ocean share carried over (which exact pixel was ocean isn't stored)
      np.center = PP.faceDir(f, i + 0.5, j + 0.5);
      np.place = plot.place;
      W.plot[c] = np.idx;
      W.plots.push(np);
      out.push(np);
    }
    const [f, i, j] = PP.cellFIJ(cells[0]);
    plot.f = f; plot.i0 = i; plot.j0 = j; plot.w = 1; plot.h = 1; plot.mask = null; plot.px = 1; plot.thumb = null; plot.water = 0;
    plot.paid = Math.max(1, Math.round(paid / total));
    if (bought) plot.boughtFor = Math.max(1, Math.round(bought / total));
    plot.center = PP.faceDir(f, i + 0.5, j + 0.5);
    return out;
  };
  // can these plots become one piece? They must sit on one face of the cube and touch side by side (no gaps)
  W.canMerge = function (plots) {
    if (plots.length < 2) return { ok: false, why: 'Select at least two' };
    const f = plots[0].f;
    if (plots.some((p) => p.f !== f)) return { ok: false, why: 'They are on different sides of the planet' };
    const set = new Set();
    plots.forEach((p) => W.cellsOf(p).forEach((c) => set.add(c)));
    // flood fill from one pixel across side-by-side neighbours inside the selection
    const start = set.values().next().value, seen = new Set([start]), stack = [start];
    while (stack.length) {
      const c = stack.pop();
      for (let e = 0; e < 4; e++) { const m = nb(c, e); if (set.has(m) && !seen.has(m)) { seen.add(m); stack.push(m); } }
    }
    if (seen.size !== set.size) return { ok: false, why: 'The pixels must touch each other side by side — no gaps' };
    return { ok: true, cells: [...set] };
  };
  // join touching plots into the first one: one piece, one price, the picture stays. The others are emptied (merged = true).
  W.mergePlots = function (plots) {
    const chk = W.canMerge(plots);
    if (!chk.ok) return null;
    const keep = plots[0], f = keep.f;
    let i0 = N, j0 = N, i1 = -1, j1 = -1;
    const fij = chk.cells.map((c) => PP.cellFIJ(c));
    for (const [, i, j] of fij) { if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; }
    const w = i1 - i0 + 1, h = j1 - j0 + 1, mask = new Uint8Array(w * h);
    for (const [, i, j] of fij) mask[(j - j0) * w + (i - i0)] = 255;
    let paid = 0, bought = 0, water = 0, lv = 0;
    plots.forEach((p) => { paid += p.paid || p.px; bought += p.boughtFor || 0; water += p.water || 0; });
    // one piece = one height
    chk.cells.forEach((c) => { lv += W.level[c]; });
    const level = Math.max(1, Math.min(9, Math.round(lv / chk.cells.length)));
    chk.cells.forEach((c) => { W.plot[c] = keep.idx; W.level[c] = level; });
    plots.slice(1).forEach((p) => { p.merged = true; p.px = 0; p.listing = null; p.auction = null; });
    Object.assign(keep, { f, i0, j0, w, h, mask: chk.cells.length === w * h ? null : mask, px: chk.cells.length, paid, water, level, thumb: null });
    if (bought) keep.boughtFor = bought;
    keep.center = PP.faceDir(f, i0 + w / 2, j0 + h / 2);
    return keep;
  };
  W.addPlot = function (plot) {
    let sum = 0, n = 0, water = 0;
    const has = (i, j) => !plot.mask || plot.mask[(j - plot.j0) * plot.w + (i - plot.i0)];
    for (let j = plot.j0; j < plot.j0 + plot.h; j++) for (let i = plot.i0; i < plot.i0 + plot.w; i++) {
      if (!has(i, j)) continue;
      const L = W.level[PP.cellId(plot.f, i, j)]; sum += L; n++; if (L === 0) water++;
    }
    plot.water = water;
    plot.paid = PP.priceOf(n, water);
    plot.level = plot.forceLevel || Math.max(1, Math.min(9, Math.round(sum / n + 0.5)));
    delete plot.forceLevel;
    plot.idx = W.plots.length;
    plot.px = n;
    if (!W.ground) W.ground = new Uint8Array(W.plot.length * 3);
    // what the planet was here (height, ground type), so the pixels can be given back later (W.releasePlot)
    const lv0 = new Uint8Array(n), kd0 = new Uint8Array(n);
    let k0 = 0;
    for (let j = plot.j0; j < plot.j0 + plot.h; j++) for (let i = plot.i0; i < plot.i0 + plot.w; i++) {
      if (!has(i, j)) continue;
      const c = PP.cellId(plot.f, i, j);
      lv0[k0] = W.level[c]; kd0[k0++] = W.kind[c];
      // remember what the planet looked like here: an empty pixel of a plot shows its ground
      const g = W.topColor(c, PAINT_TMP);
      W.ground[c * 3] = Math.min(255, g[0]); W.ground[c * 3 + 1] = Math.min(255, g[1]); W.ground[c * 3 + 2] = Math.min(255, g[2]);
      W.plot[c] = plot.idx; W.level[c] = plot.level; W.kind[c] = KIND.PLOT; W.deco[c] = 0;
    }
    // clear decorations hugging the plot so the billboard stays readable
    for (let j = plot.j0 - 1; j <= plot.j0 + plot.h; j++) for (let i = plot.i0 - 1; i <= plot.i0 + plot.w; i++) {
      if (i >= 0 && j >= 0 && i < N && j < N) W.deco[PP.cellId(plot.f, i, j)] = 0;
    }
    plot.prev = { lv: lv0, kind: kd0 };
    plot.center = PP.faceDir(plot.f, plot.i0 + plot.w / 2, plot.j0 + plot.h / 2);
    plot.place = W.placeName(plot.center);
    W.plots.push(plot);
    return plot;
  };
  // give a plot's pixels back to the planet: free to claim, original height and ground, no picture
  W.releasePlot = function (plot) {
    const cells = W.cellsOf(plot), pv = plot.prev && plot.prev.lv.length === cells.length ? plot.prev : null;
    cells.forEach((c, k) => {
      if (W.plot[c] !== plot.idx) return;
      W.plot[c] = -1;
      if (pv) { W.level[c] = pv.lv[k]; W.kind[c] = pv.kind[k]; } else W.kind[c] = W.level[c] === 0 ? KIND.WATER : KIND.GRASS;
      W.paintCell(c);
    });
    plot.merged = true; plot.px = 0; plot.listing = null; plot.auction = null; plot.thumb = null;
  };
  // write an RGBA image (w×h, row 0 = top) onto a plot's pixels; transparent pixels = empty (the planet's own ground)
  W.paintImage = function (plot, data) {
    for (let y = 0; y < plot.h; y++) for (let x = 0; x < plot.w; x++) {
      if (plot.mask && !plot.mask[(plot.h - 1 - y) * plot.w + x]) continue; // free-form plot: only its own pixels
      const c = PP.cellId(plot.f, plot.i0 + x, plot.j0 + plot.h - 1 - y);
      const s = (y * plot.w + x) * 4, o = c * 4;
      if (data[s + 3] < 128 && W.ground) { W.tex[o] = W.ground[c * 3]; W.tex[o + 1] = W.ground[c * 3 + 1]; W.tex[o + 2] = W.ground[c * 3 + 2]; }
      else { W.tex[o] = data[s]; W.tex[o + 1] = data[s + 1]; W.tex[o + 2] = data[s + 2]; }
      W.tex[o + 3] = 128;
    }
  };
  // the islet under a pixel, if every pixel of it is still free (null otherwise)
  W.freeIslet = function (c) {
    const k = W.islet ? W.islet[c] : -1;
    if (k < 0) return null;
    const it = W.islets[k];
    return it.cells.every((x) => W.plot[x] === -1) ? it : null;
  };
  W.placeName = function (d) {
    const c = PP.dirToCell(d[0], d[1], d[2]);
    if (W.plot[c] === -2) return 'Voxelia HQ';
    let best = null, bestA = 1e9;
    for (const s of ISLANDS) { const a = PP.angle(d, s.dir) / s.size; if (a < bestA) { bestA = a; best = s; } }
    if (bestA < 1.25) return best.name;
    return bestA < 2.4 ? best.name + ' Waters' : 'Open Ocean';
  };
  W.findSpot = function (rng, islandIdx, w, h, opts) {
    opts = opts || {};
    const list = islandIdx >= 0 ? W.islandCells[islandIdx] : null;
    for (let t = 0; t < 700; t++) {
      const id = list ? list[Math.floor(rng() * list.length)] : Math.floor(rng() * TOTAL);
      if (W.level[id] === 0 || W.kind[id] === KIND.ICE || W.plot[id] !== -1) continue;
      const f = (id / NN) | 0, rem = id - f * NN, i = rem % N, j = (rem / N) | 0;
      const i0 = i - (w >> 1), j0 = j - (h >> 1);
      if (i0 < 2 || j0 < 2 || i0 + w > N - 2 || j0 + h > N - 2) continue;
      let ok = true, minL = 99, maxL = 0, water = 0;
      const m = opts.margin == null ? 2 : opts.margin;
      for (let jj = j0 - m; jj < j0 + h + m && ok; jj++) for (let ii = i0 - m; ii < i0 + w + m; ii++) {
        const c = PP.cellId(f, ii, jj);
        if (W.plot[c] !== -1) { ok = false; break; }
        if (ii >= i0 && ii < i0 + w && jj >= j0 && jj < j0 + h) {
          const L = W.level[c];
          if (L === 0) { water++; if (!opts.allowWater) { ok = false; break; } }
          if (W.kind[c] === KIND.ICE) { ok = false; break; }
          if (L < minL) minL = L; if (L > maxL) maxL = L;
        }
      }
      if (!ok) continue;
      if (maxL - minL > (opts.maxSpread || 3)) continue;
      if (opts.maxLevel && maxL > opts.maxLevel) continue;
      return { f, i0, j0, w, h };
    }
    return null;
  };

  /* ---------------- block geometry: 6 faces × 4×4 chunks, greedy meshed ---------------- */
  const CH = 4, CS = Math.ceil(N / CH);
  W.CHUNKS = CH; W.CHUNK_SIZE = CS;
  W.chunkOf = (id) => { const f = (id / NN) | 0, rem = id - f * NN, i = rem % N, j = (rem / N) | 0; return f * CH * CH + ((j / CS) | 0) * CH + ((i / CS) | 0); };

  W.buildChunk = function (key) {
    const f = (key / (CH * CH)) | 0, r = key % (CH * CH), ci = r % CH, cj = (r / CH) | 0;
    const I0 = ci * CS, J0 = cj * CS, I1 = Math.min(N, I0 + CS), J1 = Math.min(N, J0 + CS);
    const SW = I1 - I0, SH = J1 - J0;
    const STEP = PP.STEP;
    const pos = [], col = [], idx = [];
    let vc = 0;
    const tmp = [0, 0, 0];
    const vert = (i, j, rad, r8, g8, b8, a8) => {
      PP.cornerInto(f, i, j, tmp, 0);
      pos.push(tmp[0], rad, tmp[2]);
      col.push(r8, g8, b8, a8);
      return vc++;
    };
    const quadTop = (i0, j0, i1, j1, rad) => {
      const a = vert(i0, j0, rad, 0, 0, 0, 0), b = vert(i1, j0, rad, 0, 0, 0, 0), c = vert(i1, j1, rad, 0, 0, 0, 0), d = vert(i0, j1, rad, 0, 0, 0, 0);
      idx.push(a, b, c, a, c, d);
    };
    // vertical quad between corner P and Q (face corner coords), from rb to rt, colours at bottom / top
    const quadWall = (pi, pj, qi, qj, rb, rt, cb, ct) => {
      const a = vert(pi, pj, rb, cb[0], cb[1], cb[2], 255), b = vert(qi, qj, rb, cb[0], cb[1], cb[2], 255);
      const c = vert(qi, qj, rt, ct[0], ct[1], ct[2], 255), d = vert(pi, pj, rt, ct[0], ct[1], ct[2], 255);
      idx.push(a, b, c, a, c, d);
    };

    // --- tops: greedy rectangles of equal level
    const used = new Uint8Array(SW * SH);
    for (let j = 0; j < SH; j++) for (let i = 0; i < SW; i++) {
      if (used[j * SW + i]) continue;
      const id0 = PP.cellId(f, I0 + i, J0 + j);
      const L = W.level[id0];
      const maxQ = L === 0 ? 16 : 8;
      let w = 1;
      while (i + w < SW && w < maxQ && !used[j * SW + i + w] && W.level[id0 + w] === L) w++;
      let h = 1;
      outer: while (j + h < SH && h < maxQ) {
        for (let k = 0; k < w; k++) if (used[(j + h) * SW + i + k] || W.level[id0 + h * N + k] !== L) break outer;
        h++;
      }
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) used[(j + y) * SW + i + x] = 1;
      quadTop(I0 + i, J0 + j, I0 + i + w, J0 + j + h, PP.radiusForLevel(L));
    }

    // --- walls: runs along each edge direction
    const shade = (c, s) => [Math.min(255, c[0] * s), Math.min(255, c[1] * s), Math.min(255, c[2] * s)];
    const wallKey = (id) => W.kind[id] === KIND.PLOT ? 100 + W.plot[id] : W.kind[id] * 16 + (W.kind[id] === KIND.GRASS || W.kind[id] === KIND.ROCK ? W.level[id] : 0);
    const emitRun = (e, idFirst, len, L, Ln, fixed, a) => {
      // fixed = row (e 0/2) or column (e 1/3) index in face coords; a = start along the run
      const rt = PP.radiusForLevel(L);
      const rb = Ln === 0 ? -STEP * 0.3 : PP.radiusForLevel(Ln);
      const [body, lip] = W.wallColors(idFirst);
      const lipH = Math.min(STEP * 0.28, rt - rb);
      const rl = rt - lipH;
      let pi, pj, qi, qj;
      if (e === 0) { pi = a; pj = fixed; qi = a + len; qj = fixed; }
      else if (e === 2) { pi = a + len; pj = fixed + 1; qi = a; qj = fixed + 1; }
      else if (e === 1) { pi = fixed + 1; pj = a; qi = fixed + 1; qj = a + len; }
      else { pi = fixed; pj = a + len; qi = fixed; qj = a; }
      const sideK = e & 1 ? 0.93 : 1.0;
      if (rl - rb > 1e-7) {
        // shade by height so tall cliffs show a soft gradient (fake AO at the bottom)
        const depthLv = (rt - rb) / STEP;
        quadWall(pi, pj, qi, qj, rb, rl, shade(body, (Ln === 0 ? 0.55 : 0.62) * sideK), shade(body, Math.min(1, 0.8 + 0.06 * depthLv) * sideK));
      }
      const lc = shade(lip, 0.9 * sideK);
      quadWall(pi, pj, qi, qj, rl, rt, lc, lc);
    };
    for (let e = 0; e < 4; e++) {
      const alongI = e === 0 || e === 2;
      const outerN = alongI ? SH : SW, innerN = alongI ? SW : SH;
      for (let o = 0; o < outerN; o++) {
        let runStart = -1, runLen = 0, runKey = -1, runL = 0, runLn = 0, runId = 0;
        const flush = () => {
          if (runLen > 0) emitRun(e, runId, runLen, runL, runLn, alongI ? J0 + o : I0 + o, (alongI ? I0 : J0) + runStart);
          runLen = 0; runStart = -1;
        };
        for (let k = 0; k < innerN; k++) {
          const i = alongI ? k : o, j = alongI ? o : k;
          const id = PP.cellId(f, I0 + i, J0 + j);
          const L = W.level[id];
          let ok = false, Ln = 0, key = 0;
          if (L > 0) {
            Ln = W.level[nb(id, e)];
            if (Ln < L) { ok = true; key = wallKey(id); }
          }
          if (ok && runLen > 0 && L === runL && Ln === runLn && key === runKey && runLen < 12) { runLen++; continue; }
          flush();
          if (ok) { runStart = k; runLen = 1; runKey = key; runL = L; runLn = Ln; runId = id; }
        }
        flush();
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aCol', new THREE.Uint8BufferAttribute(col, 4, true));
    g.setIndex(vc > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    // chunk centre direction + angular radius for horizon culling
    const cdir = PP.faceDir(f, (I0 + I1) / 2, (J0 + J1) / 2);
    const corner = PP.faceDir(f, I0, J0);
    g.userData = { key, f, dir: cdir, ang: PP.angle(cdir, corner) * 1.15, tris: idx.length / 3 };
    return g;
  };
})(window.PP);
