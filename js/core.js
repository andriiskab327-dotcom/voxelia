/* Voxelia — core math: seeded random, noise, flat map pixel grid
   The map: 4 × 2 blocks of 501 × 501 = 2,008,008 square pixels (2004 × 1002).
   8,008 pixels on the HQ island are reserved for Voxelia HQ → exactly 2,000,000 for sale. */
window.PP = window.PP || {};
(function (PP) {
  'use strict';

  const N = 501, NN = N * N;            // one block of the map: 501 × 501 pixels
  PP.N = N;
  PP.NN = NN;
  PP.TOTAL = 8 * N * N;                // 4 × 2 blocks = 2004 × 1002 = 2,008,008
  PP.FOR_SALE = 2000000;
  PP.RESERVED = PP.TOTAL - PP.FOR_SALE; // 8,008 (HQ island)
  // land pixels cost $1; ocean pixels cost $5, because a floating platform has to be built under them
  PP.PRICE_LAND = 1; PP.PRICE_WATER = 5;
  PP.ISLET_RATE = 2; // a whole islet at once: $2 per pixel instead of $1
  PP.priceOf = (px, water) => (px - (water || 0)) * PP.PRICE_LAND + (water || 0) * PP.PRICE_WATER;

  /* ---------- seeded random ---------- */
  PP.rng = function (seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  // fast integer hash → [0,1)
  PP.hash = function (n) {
    let x = (n | 0) ^ 0x9E3779B9;
    x = Math.imul(x ^ (x >>> 16), 0x85EBCA6B);
    x = Math.imul(x ^ (x >>> 13), 0xC2B2AE35);
    x ^= x >>> 16;
    return (x >>> 0) / 4294967296;
  };

  /* ---------- improved Perlin noise 3D ---------- */
  PP.makeNoise = function (seed) {
    const r = PP.rng(seed);
    const perm = new Uint8Array(256);
    for (let i = 0; i < 256; i++) perm[i] = i;
    for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
    const p = new Uint8Array(512);
    for (let i = 0; i < 512; i++) p[i] = perm[i & 255];
    function grad(h, x, y, z) {
      h &= 15;
      const u = h < 8 ? x : y;
      const v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
      return ((h & 1) ? -u : u) + ((h & 2) ? -v : v);
    }
    function noise(x, y, z) {
      const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
      const X = fx & 255, Y = fy & 255, Z = fz & 255;
      x -= fx; y -= fy; z -= fz;
      const u = x * x * x * (x * (x * 6 - 15) + 10);
      const v = y * y * y * (y * (y * 6 - 15) + 10);
      const w = z * z * z * (z * (z * 6 - 15) + 10);
      const A = p[X] + Y, AA = p[A] + Z, AB = p[A + 1] + Z, B = p[X + 1] + Y, BA = p[B] + Z, BB = p[B + 1] + Z;
      const x1 = x - 1, y1 = y - 1, z1 = z - 1;
      const g1 = grad(p[AA], x, y, z), g2 = grad(p[BA], x1, y, z), g3 = grad(p[AB], x, y1, z), g4 = grad(p[BB], x1, y1, z);
      const g5 = grad(p[AA + 1], x, y, z1), g6 = grad(p[BA + 1], x1, y, z1), g7 = grad(p[AB + 1], x, y1, z1), g8 = grad(p[BB + 1], x1, y1, z1);
      const l1 = g1 + u * (g2 - g1), l2 = g3 + u * (g4 - g3), l3 = g5 + u * (g6 - g5), l4 = g7 + u * (g8 - g7);
      const m1 = l1 + v * (l2 - l1), m2 = l3 + v * (l4 - l3);
      return m1 + w * (m2 - m1);
    }
    noise.fbm = function (x, y, z, oct) {
      let s = 0, a = 0.5, f = 1, norm = 0;
      for (let o = 0; o < oct; o++) { s += a * noise(x * f, y * f, z * f); norm += a; a *= 0.5; f *= 2.03; }
      return s / norm;
    };
    return noise;
  };

  /* ---------- flat map ----------
     The world is a flat map of 4 × 2 blocks, each 501 × 501 pixels, laid side by side: 2004 × 1002 pixels.
     A pixel id is (block f, i, j) → f·N² + j·N + i. A "dir" is a point on the map: [x, 0, z] in world units. */
  const BX = 4, BY = 2, MW = BX * N, MH = BY * N;
  const C = 3 / 1227;                   // world size of one pixel (the map is ~4.9 × 2.45 units)
  PP.MW = MW; PP.MH = MH; PP.BX = BX; PP.BY = BY;
  PP.CELL = C;
  PP.STEP = C * 0.92;                   // one terrain level ≈ one pixel → chunky cubic blocks
  PP.radiusForLevel = (l) => l * PP.STEP; // height of a block's top above sea level
  PP.MAP_W = MW * C; PP.MAP_H = MH * C;
  const ox = (f) => (f % BX) * N, oy = (f) => ((f / BX) | 0) * N;
  PP.faceOrigin = (f) => [ox(f), oy(f)];
  // grid (X, Y) → world point; Y grows to the north (away from the camera)
  PP.toWorld = (X, Y, out) => { out = out || [0, 0, 0]; out[0] = (X - MW / 2) * C; out[1] = 0; out[2] = (MH / 2 - Y) * C; return out; };
  PP.toGrid = (x, z) => [x / C + MW / 2, MH / 2 - z / C];
  PP.cornerInto = function (f, i, j, out, o) {
    out[o] = (ox(f) + i - MW / 2) * C; out[o + 1] = 0; out[o + 2] = (MH / 2 - oy(f) - j) * C;
  };
  PP.faceDir = (f, fi, fj, out) => PP.toWorld(ox(f) + fi, oy(f) + fj, out);
  PP.cellId = (f, i, j) => f * PP.NN + j * N + i;
  PP.cellFIJ = (id) => { const f = (id / PP.NN) | 0, rem = id - f * PP.NN; return [f, rem % N, (rem / N) | 0]; };
  PP.cellCenter = (id, out) => { const f = (id / PP.NN) | 0, rem = id - f * PP.NN; return PP.faceDir(f, (rem % N) + 0.5, ((rem / N) | 0) + 0.5, out); };
  PP.cellXY = (id) => { const [f, i, j] = PP.cellFIJ(id); return [ox(f) + i, oy(f) + j]; };
  // integer grid (X, Y) → pixel id, -1 off the map
  PP.gridCell = (X, Y) => {
    if (X < 0 || Y < 0 || X >= MW || Y >= MH) return -1;
    const bx = (X / N) | 0, by = (Y / N) | 0;
    return (by * BX + bx) * PP.NN + (Y - by * N) * N + (X - bx * N);
  };
  // point → {f, fi, fj} (continuous, clamped onto the map)
  PP.dirToFace = function (x, y, z) {
    const g = PP.toGrid(x, z);
    const X = Math.max(0, Math.min(MW - 1e-4, g[0])), Y = Math.max(0, Math.min(MH - 1e-4, g[1]));
    const bx = (X / N) | 0, by = (Y / N) | 0;
    return { f: by * BX + bx, fi: X - bx * N, fj: Y - by * N };
  };
  PP.faceCoords = (f, x, y, z) => { const g = PP.toGrid(x, z); return { f, fi: g[0] - ox(f), fj: g[1] - oy(f) }; };
  PP.dirToCell = function (x, y, z) {
    const c = PP.dirToFace(x, y, z);
    return PP.cellId(c.f, Math.min(N - 1, Math.floor(c.fi)), Math.min(N - 1, Math.floor(c.fj)));
  };

  /* ---------- areas: coordinates relative to an anchor block ----------
     A selection keeps the coordinates of the block it started on (sel.f); i0/j0 may be negative or past N,
     so a box or brush stroke runs on across the neighbouring blocks. */
  PP.UMIN = -(BX - 1) * N; PP.UMAX = BX * N;
  PP.unfoldDir = (A, x, y, z) => { const g = PP.toGrid(x, z); return { x: g[0] - ox(A), y: g[1] - oy(A) }; };
  PP.unfoldToDir = function (A, X, Y, out) {
    const gx = X + ox(A), gy = Y + oy(A);
    if (gx < 0 || gy < 0 || gx > MW || gy > MH) return null;
    return PP.toWorld(gx, gy, out);
  };
  PP.unfoldCell = (A, x, y) => PP.gridCell(x + ox(A), y + oy(A));
  PP.unfoldOf = (A, f, i, j) => [ox(f) + i - ox(A), oy(f) + j - oy(A)];

  // "lat / lon" are kept as plain map coordinates (−90…90 south→north, −180…180 west→east)
  PP.latLon = (d) => { const g = PP.toGrid(d[0], d[2]); return { lat: (g[1] / MH - 0.5) * 180, lon: (g[0] / MW - 0.5) * 360 }; };
  PP.fromLatLon = (lat, lon) => PP.toWorld((lon / 360 + 0.5) * MW, (lat / 180 + 0.5) * MH);
  PP.fmtLatLon = (d) => { const g = PP.toGrid(d[0], d[2]); return `X ${Math.floor(Math.max(0, Math.min(MW - 1, g[0])))} · Y ${Math.floor(Math.max(0, Math.min(MH - 1, g[1])))}`; };
  PP.fmt = (n) => Math.round(n).toLocaleString('en-US');
  PP.angle = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]); // distance on the map (world units)
})(window.PP);
