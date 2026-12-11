/* Pixland — fictional demo brands, procedural logo drawing, plot placement */
(function (PP) {
  'use strict';
  const W = PP.world;

  const FONT = '-apple-system, "SF Pro Display", "Helvetica Neue", Inter, Arial, sans-serif';

  /* ---------- glyphs, drawn in a unit box ---------- */
  const GLYPHS = {
    cloud(c, s, fg) {
      c.fillStyle = fg; c.beginPath();
      c.arc(s * 0.32, s * 0.6, s * 0.2, 0, 7); c.arc(s * 0.52, s * 0.45, s * 0.26, 0, 7); c.arc(s * 0.72, s * 0.6, s * 0.19, 0, 7);
      c.fill(); c.fillRect(s * 0.32, s * 0.6, s * 0.4, s * 0.19);
    },
    cup(c, s, fg) {
      c.fillStyle = fg; c.strokeStyle = fg; c.lineWidth = s * 0.07; c.lineCap = 'round';
      c.beginPath(); c.moveTo(s * 0.2, s * 0.42); c.lineTo(s * 0.7, s * 0.42); c.lineTo(s * 0.64, s * 0.8); c.lineTo(s * 0.26, s * 0.8); c.closePath(); c.fill();
      c.beginPath(); c.arc(s * 0.72, s * 0.56, s * 0.09, -1.4, 1.4); c.stroke();
      for (let k = 0; k < 3; k++) { c.beginPath(); const x = s * (0.32 + k * 0.13); c.moveTo(x, s * 0.33); c.quadraticCurveTo(x + s * 0.06, s * 0.25, x, s * 0.17); c.stroke(); }
    },
    leaf(c, s, fg, bg) {
      c.save(); c.translate(s / 2, s / 2); c.rotate(-0.7); c.fillStyle = fg;
      c.beginPath(); c.ellipse(0, 0, s * 0.36, s * 0.2, 0, 0, 7); c.fill();
      c.strokeStyle = bg; c.lineWidth = s * 0.05; c.beginPath(); c.moveTo(-s * 0.3, 0); c.lineTo(s * 0.3, 0); c.stroke(); c.restore();
    },
    sun(c, s, fg) {
      c.fillStyle = fg; c.strokeStyle = fg; c.lineWidth = s * 0.07; c.lineCap = 'round';
      c.beginPath(); c.arc(s / 2, s / 2, s * 0.18, 0, 7); c.fill();
      for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; c.beginPath(); c.moveTo(s / 2 + Math.cos(a) * s * 0.29, s / 2 + Math.sin(a) * s * 0.29); c.lineTo(s / 2 + Math.cos(a) * s * 0.4, s / 2 + Math.sin(a) * s * 0.4); c.stroke(); }
    },
    ring(c, s, fg) { c.strokeStyle = fg; c.lineWidth = s * 0.14; c.beginPath(); c.arc(s / 2, s / 2, s * 0.26, 0, 7); c.stroke(); },
    bolt(c, s, fg) {
      c.fillStyle = fg; c.beginPath();
      c.moveTo(s * 0.56, s * 0.1); c.lineTo(s * 0.24, s * 0.56); c.lineTo(s * 0.47, s * 0.56); c.lineTo(s * 0.4, s * 0.9); c.lineTo(s * 0.76, s * 0.42); c.lineTo(s * 0.53, s * 0.42); c.closePath(); c.fill();
    },
    wave(c, s, fg) {
      c.strokeStyle = fg; c.lineWidth = s * 0.09; c.lineCap = 'round';
      for (let k = 0; k < 2; k++) {
        c.beginPath(); const y = s * (0.42 + k * 0.2);
        c.moveTo(s * 0.14, y);
        c.bezierCurveTo(s * 0.3, y - s * 0.16, s * 0.4, y + s * 0.16, s * 0.52, y);
        c.bezierCurveTo(s * 0.64, y - s * 0.16, s * 0.74, y + s * 0.16, s * 0.86, y); c.stroke();
      }
    },
    peak(c, s, fg, bg) {
      c.fillStyle = fg; c.beginPath(); c.moveTo(s * 0.1, s * 0.8); c.lineTo(s * 0.42, s * 0.24); c.lineTo(s * 0.58, s * 0.5); c.lineTo(s * 0.68, s * 0.36); c.lineTo(s * 0.9, s * 0.8); c.closePath(); c.fill();
      c.fillStyle = bg; c.beginPath(); c.moveTo(s * 0.34, s * 0.38); c.lineTo(s * 0.42, s * 0.24); c.lineTo(s * 0.5, s * 0.38); c.lineTo(s * 0.42, s * 0.34); c.closePath(); c.fill();
    },
    hex(c, s, fg) {
      c.strokeStyle = fg; c.lineWidth = s * 0.1; c.lineJoin = 'round'; c.beginPath();
      for (let k = 0; k < 6; k++) { const a = Math.PI / 6 + k * Math.PI / 3; const x = s / 2 + Math.cos(a) * s * 0.32, y = s / 2 + Math.sin(a) * s * 0.32; k ? c.lineTo(x, y) : c.moveTo(x, y); }
      c.closePath(); c.stroke(); c.fillStyle = fg; c.beginPath(); c.arc(s / 2, s / 2, s * 0.08, 0, 7); c.fill();
    },
    drop(c, s, fg) {
      c.fillStyle = fg; c.beginPath(); c.moveTo(s / 2, s * 0.12);
      c.bezierCurveTo(s * 0.72, s * 0.42, s * 0.78, s * 0.56, s * 0.78, s * 0.62); c.arc(s / 2, s * 0.62, s * 0.28, 0, Math.PI); c.bezierCurveTo(s * 0.22, s * 0.56, s * 0.28, s * 0.42, s / 2, s * 0.12); c.fill();
    },
    plane(c, s, fg) {
      c.fillStyle = fg; c.beginPath(); c.moveTo(s * 0.12, s * 0.5); c.lineTo(s * 0.88, s * 0.18); c.lineTo(s * 0.62, s * 0.86); c.lineTo(s * 0.5, s * 0.58); c.closePath(); c.fill();
    },
    moon(c, s, fg, bg) {
      c.fillStyle = fg; c.beginPath(); c.arc(s / 2, s / 2, s * 0.32, 0, 7); c.fill();
      c.fillStyle = bg; c.beginPath(); c.arc(s * 0.64, s * 0.4, s * 0.28, 0, 7); c.fill();
    },
    star(c, s, fg) {
      c.fillStyle = fg; c.beginPath();
      for (let k = 0; k < 10; k++) { const r = k % 2 ? s * 0.16 : s * 0.38; const a = -Math.PI / 2 + k * Math.PI / 5; const x = s / 2 + Math.cos(a) * r, y = s * 0.53 + Math.sin(a) * r; k ? c.lineTo(x, y) : c.moveTo(x, y); }
      c.closePath(); c.fill();
    },
    play(c, s, fg) { c.fillStyle = fg; c.beginPath(); c.moveTo(s * 0.32, s * 0.2); c.lineTo(s * 0.8, s * 0.5); c.lineTo(s * 0.32, s * 0.8); c.closePath(); c.fill(); },
    pixel(c, s, fg) {
      c.fillStyle = fg; const g = s * 0.2, o = s * 0.24;
      [[0, 0], [1, 0], [0, 1], [2, 1], [1, 2]].forEach(([x, y]) => c.fillRect(o + x * (g + s * 0.02), o + y * (g + s * 0.02), g, g));
    },
    heart(c, s, fg) {
      c.fillStyle = fg; c.beginPath(); c.moveTo(s / 2, s * 0.8);
      c.bezierCurveTo(s * 0.1, s * 0.5, s * 0.2, s * 0.18, s / 2, s * 0.36); c.bezierCurveTo(s * 0.8, s * 0.18, s * 0.9, s * 0.5, s / 2, s * 0.8); c.fill();
    },
    planet(c, s, fg) {
      c.fillStyle = fg; c.strokeStyle = fg; c.lineWidth = s * 0.06;
      c.beginPath(); c.arc(s / 2, s / 2, s * 0.2, 0, 7); c.fill();
      c.beginPath(); c.ellipse(s / 2, s / 2, s * 0.38, s * 0.12, -0.4, 0, 7); c.stroke();
    },
  };
  PP.GLYPHS = GLYPHS;

  function roundRect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  PP.roundRect = roundRect;


  /* ---------- 5×7 pixel font: crisp text at 1 px = 1 pixel ---------- */
  const PFONT = {
    A: '01110100011000111111100011000110001', B: '11110100011000111110100011000111110', C: '01110100011000010000100001000101110',
    D: '11110100011000110001100011000111110', E: '11111100001000011110100001000011111', F: '11111100001000011110100001000010000',
    G: '01110100011000010111100011000101111', H: '10001100011000111111100011000110001', I: '01110001000010000100001000010001110',
    J: '00111000100001000010000101001001100', K: '10001100101010011000101001001010001', L: '10000100001000010000100001000011111',
    M: '10001110111010110101100011000110001', N: '10001100011100110101100111000110001', O: '01110100011000110001100011000101110',
    P: '11110100011000111110100001000010000', Q: '01110100011000110001101011001001101', R: '11110100011000111110101001001010001',
    S: '01111100001000001110000010000111110', T: '11111001000010000100001000010000100', U: '10001100011000110001100011000101110',
    V: '10001100011000110001100010101000100', W: '10001100011000110101101011010101010', X: '10001100010101000100010101000110001',
    Y: '10001100010101000100001000010000100', Z: '11111000010001000100010001000011111',
    0: '01110100011001110101110011000101110', 1: '00100011000010000100001000010001110', 2: '01110100010000100010001000100011111',
    3: '11111000100010000010000011000101110', 4: '00010001100101010010111110001000010', 5: '11111100001111000001000011000101110',
    6: '00110010001000011110100011000101110', 7: '11111000010001000100010000100001000', 8: '01110100011000101110100011000101110',
    9: '01110100011000101111000010001001100', '.': '00000000000000000000000000110001100', '-': '00000000000000011111000000000000000',
    '&': '01100100101010001000101011001001101', '!': '00100001000010000100001000000000100', '?': '01110100010000100010001000000000100',
    ' ': '00000000000000000000000000000000000',
  };
  PP.pixelTextWidth = (t) => Math.max(0, [...t].length * 6 - 1);
  PP.pixelText = function (c, text, x, y, s, color) {
    c.fillStyle = color;
    [...text.toUpperCase()].forEach((ch, k) => {
      const g = PFONT[ch] || PFONT['?'];
      for (let r = 0; r < 7; r++) for (let q = 0; q < 5; q++) if (g[r * 5 + q] === '1') c.fillRect(x + (k * 6 + q) * s, y + r * s, s, s);
    });
  };
  // a crisp pixel-art lockup drawn directly at w×h: gradient, border, Pixland-style mark, name in the pixel font
  PP.drawPixelLogo = function (name, w, h, c1, c2, fg) {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const c = cv.getContext('2d', { willReadFrequently: true });
    const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, c1); g.addColorStop(1, c2);
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    if (Math.min(w, h) >= 9) { c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect(0, 0, w, 1); c.fillRect(0, h - 1, w, 1); c.fillRect(0, 0, 1, h); c.fillRect(w - 1, 0, 1, h); }
    const words = name.toUpperCase().replace(/[^A-Z0-9 .&!?-]/g, '').trim().split(/\s+/).filter(Boolean);
    const candidates = [words.join(' '), words[0] || '', words.map((x) => x[0]).join('').slice(0, 3)].filter((t, k, a) => t && a.indexOf(t) === k);
    const mark = (x, y, s) => { // 2×2 pixel mark, top-right square lifted in yellow
      const u = 3 * s, gap = s;
      c.fillStyle = fg; c.fillRect(x, y + u + gap, u, u); c.fillRect(x + u + gap, y + u + gap, u, u); c.fillRect(x, y, u, u);
      c.fillStyle = '#FFE066'; c.fillRect(x + u + gap, y, u, u);
    };
    const markW = (s) => 7 * s;
    // pick the biggest layout that fits: [mark + text] in a row, else mark above text
    let best = null;
    for (const text of candidates) {
      const tw = PP.pixelTextWidth(text);
      for (let t = 6; t >= 1; t--) {
        const area = t * t * tw;
        if (markW(t) + 2 * t + tw * t <= w - 4 && 7 * t <= h - 4) { if (!best || area > best.area * 1.2) best = { text, t, row: true, area }; break; }
        if (tw * t <= w - 4 && 16 * t <= h - 4) { if (!best || area > best.area * 1.2) best = { text, t, row: false, area }; break; }
      }
      if (best && best.text === text) break;
    }
    if (best) {
      const { text, t: s, row } = best;
      const tw = PP.pixelTextWidth(text) * s;
      if (row) {
        const total = markW(s) + 2 * s + tw;
        const x0 = Math.floor((w - total) / 2), y0 = Math.floor((h - 7 * s) / 2);
        mark(x0, y0, s);
        PP.pixelText(c, text, x0 + markW(s) + 2 * s, y0, s, fg);
      } else {
        const y0 = Math.floor((h - 16 * s) / 2);
        mark(Math.floor((w - 7 * s) / 2), y0, s);
        PP.pixelText(c, text, Math.floor((w - tw) / 2), y0 + 9 * s, s, fg);
      }
    } else {
      const ms = Math.max(1, Math.floor(Math.min(w, h) * 0.8 / 7));
      mark(Math.floor((w - 7 * ms) / 2), Math.floor((h - 7 * ms) / 2), ms);
    }
    return cv;
  };

  /* ---------- logo canvas (hi-res, later sampled down to 1 px = 1 pixel on the planet) ---------- */
  // canvases are expensive to create: bulk rendering reuses scratch canvases (CPU-backed → no GPU read-back stalls)
  const scratch = (cv) => { cv = cv || document.createElement('canvas'); cv._ctx = cv._ctx || cv.getContext('2d', { willReadFrequently: true }); return cv; };
  const SCR_BIG = scratch(), SCR_SMALL = scratch();
  PP.drawLogo = function (brand, w, h, ppc, target) {
    const cw = Math.round(w * ppc), ch = Math.round(h * ppc);
    const cv = target ? scratch(target) : scratch();
    if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; } else cv._ctx.clearRect(0, 0, cw, ch);
    const c = cv._ctx;
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.lineCap = 'butt'; c.lineJoin = 'miter';
    const g = c.createLinearGradient(0, 0, cw, ch);
    g.addColorStop(0, brand.color); g.addColorStop(1, brand.color2 || brand.color);
    c.fillStyle = g; c.fillRect(0, 0, cw, ch);
    const hl = c.createLinearGradient(0, 0, 0, ch); hl.addColorStop(0, 'rgba(255,255,255,0.18)'); hl.addColorStop(0.55, 'rgba(255,255,255,0)');
    c.fillStyle = hl; c.fillRect(0, 0, cw, ch);
    const unit = Math.min(cw, ch);
    if (Math.min(w, h) >= 10 && !brand.noFrame) {
      c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = ppc;
      c.strokeRect(ppc * 1.5, ppc * 1.5, cw - ppc * 3, ch - ppc * 3);
    }
    const fg = brand.fg || '#fff', bg = brand.color;
    const glyph = GLYPHS[brand.glyph] || GLYPHS.pixel;
    const drawG = (x, y, s) => { c.save(); c.translate(x, y); glyph(c, s, fg, bg); c.restore(); };
    if (brand.small) {
      if (brand.letter) {
        c.fillStyle = fg; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.font = `800 ${unit * 0.7}px ${FONT}`;
        c.fillText(brand.name[0].toUpperCase(), cw / 2, ch / 2 + unit * 0.05);
      } else {
        const s = unit * 1.0; drawG((cw - s) / 2, (ch - s) / 2, s);
      }
      return cv;
    }
    c.fillStyle = fg; c.textBaseline = 'middle';
    const name = brand.name;
    if (cw / ch >= 1.45) {
      const gs = ch * 0.6;
      let fs = ch * 0.36;
      c.font = `800 ${fs}px ${FONT}`;
      const maxText = cw - gs - ch * 0.45;
      const tw = c.measureText(name).width;
      if (tw > maxText) { fs *= maxText / tw; c.font = `800 ${fs}px ${FONT}`; }
      const total = gs * 0.92 + c.measureText(name).width;
      const x0 = (cw - total) / 2;
      drawG(x0 - gs * 0.1, (ch - gs) / 2, gs);
      c.textAlign = 'left';
      c.fillText(name, x0 + gs * 0.92, ch / 2 + fs * 0.04);
    } else {
      const gs = ch * 0.5;
      drawG((cw - gs) / 2, ch * 0.08, gs);
      let fs = ch * 0.22;
      c.font = `800 ${fs}px ${FONT}`;
      const tw = c.measureText(name).width;
      if (tw > cw * 0.86) { fs *= cw * 0.86 / tw; c.font = `800 ${fs}px ${FONT}`; }
      c.textAlign = 'center';
      c.fillText(name, cw / 2, ch * 0.74);
    }
    return cv;
  };

  // sample any canvas/image down to w×h pixels (what the buyer actually gets on the globe)
  PP.pixelate = function (src, w, h, fit, bgColor, target) {
    const cv = target ? scratch(target) : scratch();
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } else cv._ctx.clearRect(0, 0, w, h);
    const c = cv._ctx;
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    if (bgColor) { c.fillStyle = bgColor; c.fillRect(0, 0, w, h); }
    const sw = src.width, sh = src.height;
    if (fit === 'contain') {
      const s = Math.min(w / sw, h / sh); const dw = sw * s, dh = sh * s;
      c.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
    } else if (fit === 'cover') {
      const s = Math.max(w / sw, h / sh); const dw = sw * s, dh = sh * s;
      c.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
    } else c.drawImage(src, 0, 0, w, h);
    return c.getImageData(0, 0, w, h).data;
  };

  /* ---------- uploaded logos: auto-trim + high-quality downscale ---------- */
  // Draws any image (incl. SVG without a size) big, finds the logo's real bounds by cutting away transparent or
  // flat-colour margins, and returns the trimmed artwork plus the background colour it sat on.
  PP.prepareLogo = function (img) {
    let sw = img.naturalWidth || img.width, sh = img.naturalHeight || img.height;
    if (!sw || !sh) { sw = 1024; sh = 1024; }
    const k = Math.min(4, 2048 / Math.max(sw, sh)); // small or vector art renders bigger, huge photos are capped at 2048 px
    const W0 = Math.max(1, Math.round(sw * k)), H0 = Math.max(1, Math.round(sh * k));
    const cv = document.createElement('canvas'); cv.width = W0; cv.height = H0;
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    c.drawImage(img, 0, 0, W0, H0);
    const d = c.getImageData(0, 0, W0, H0).data;
    // background = the corners' colour if they agree and are opaque, else transparency
    const px = (x, y) => (y * W0 + x) * 4;
    const corners = [px(0, 0), px(W0 - 1, 0), px(0, H0 - 1), px(W0 - 1, H0 - 1)];
    const transparent = corners.filter((o) => d[o + 3] < 30).length >= 3;
    let bg = null;
    if (!transparent) {
      const r = corners.map((o) => d[o]), g = corners.map((o) => d[o + 1]), b = corners.map((o) => d[o + 2]);
      const spread = Math.max(...r) - Math.min(...r) + Math.max(...g) - Math.min(...g) + Math.max(...b) - Math.min(...b);
      if (spread < 40) bg = [r, g, b].map((a) => Math.round(a.reduce((s, v) => s + v, 0) / 4));
    }
    const isBg = (o) => transparent ? d[o + 3] < 24 : bg ? Math.abs(d[o] - bg[0]) + Math.abs(d[o + 1] - bg[1]) + Math.abs(d[o + 2] - bg[2]) < 36 && d[o + 3] > 200 : false;
    let x0 = W0, y0 = H0, x1 = -1, y1 = -1;
    if (transparent || bg) {
      for (let y = 0; y < H0; y++) for (let x = 0; x < W0; x++) if (!isBg(px(x, y))) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    if (x1 < 0) { x0 = 0; y0 = 0; x1 = W0 - 1; y1 = H0 - 1; }
    // breathing room: 6% of the shorter side, so the logo never touches the banner's edge
    const pad = Math.round(Math.min(x1 - x0 + 1, y1 - y0 + 1) * 0.06) + 1;
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(W0 - 1, x1 + pad); y1 = Math.min(H0 - 1, y1 + pad);
    const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
    out.getContext('2d').drawImage(cv, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
    const hex = bg ? '#' + bg.map((v) => v.toString(16).padStart(2, '0')).join('') : null;
    return { canvas: out, bg: hex, transparent, aspect: out.width / out.height, trimmed: x0 > 0 || y0 > 0 || x1 < W0 - 1 || y1 < H0 - 1, palette: logoPalette(out) };
  };
  // the handful of flat colours a logo is made of (null for photos and gradients)
  function logoPalette(src) {
    const k = Math.min(1, 200 / Math.max(src.width, src.height));
    const w = Math.max(1, Math.round(src.width * k)), h = Math.max(1, Math.round(src.height * k));
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.drawImage(src, 0, 0, w, h);
    const d = c.getImageData(0, 0, w, h).data;
    const bins = new Map();
    let n = 0;
    for (let o = 0; o < d.length; o += 4) {
      if (d[o + 3] < 200) continue;
      const key = ((d[o] >> 4) << 8) | ((d[o + 1] >> 4) << 4) | (d[o + 2] >> 4);
      let b = bins.get(key);
      if (!b) bins.set(key, b = [0, 0, 0, 0]);
      b[0] += d[o]; b[1] += d[o + 1]; b[2] += d[o + 2]; b[3]++; n++;
    }
    if (n < 16) return null;
    const top = [...bins.values()].sort((a, b) => b[3] - a[3]);
    const pal = [];
    let cov = 0;
    for (const b of top) {
      const col = [b[0] / b[3], b[1] / b[3], b[2] / b[3]];
      const near = pal.find((q) => Math.abs(q[0] - col[0]) + Math.abs(q[1] - col[1]) + Math.abs(q[2] - col[2]) < 54);
      if (!near) { if (pal.length >= 12) break; pal.push(col); }
      cov += b[3];
      if (cov / n > 0.94) break;
    }
    // flat-colour art covers almost every pixel with a few colours; photos don't
    return cov / n > 0.86 ? pal.map((q) => q.map(Math.round)) : null;
  }
  PP.logoPalette = logoPalette;
  const hexRGB = (hx) => [1, 3, 5].map((i) => parseInt(hx.slice(i, i + 2), 16));
  // every pixel snaps to the logo's own colours → crisp pixel art instead of muddy anti-aliased edges
  function snapToPalette(d, w, h, pal, bg) {
    const P = pal.slice(), bgc = bg ? hexRGB(bg) : null;
    let bgi = -1;
    if (bgc) {
      bgi = P.findIndex((q) => Math.abs(q[0] - bgc[0]) + Math.abs(q[1] - bgc[1]) + Math.abs(q[2] - bgc[2]) < 54);
      if (bgi < 0) { P.push(bgc); bgi = P.length - 1; }
    }
    const dist = (o, q) => { const a = d[o] - q[0], b = d[o + 1] - q[1], c = d[o + 2] - q[2]; return a * a * 0.3 + b * b * 0.59 + c * c * 0.11; };
    for (let o = 0; o < w * h * 4; o += 4) {
      let i1 = 0, i2 = -1, d1 = 1e9, d2 = 1e9;
      for (let i = 0; i < P.length; i++) {
        const v = dist(o, P[i]);
        if (v < d1) { d2 = d1; i2 = i1; d1 = v; i1 = i; } else if (v < d2) { d2 = v; i2 = i; }
      }
      // thin strokes: a pixel that is partly logo shouldn't vanish into the background
      // (it is at least a third of the way from the background to the logo colour → it's logo)
      if (i1 === bgi && i2 >= 0 && Math.sqrt(d1) > 0.5 * Math.sqrt(d2)) i1 = i2;
      const q = P[i1];
      d[o] = q[0]; d[o + 1] = q[1]; d[o + 2] = q[2]; d[o + 3] = 255;
    }
  };
  // area-averaging downscale by repeated halving (sharper and cleaner than one big drawImage step),
  // then a gentle unsharp mask so thin strokes and lettering survive at 1 px = 1 pixel
  PP.pixelateHQ = function (src, w, h, fit, bgColor, palette) {
    let cur = src, cw = src.width, ch = src.height;
    // target box for the art inside w×h
    let dw = w, dh = h, dx = 0, dy = 0;
    if (fit === 'contain' || fit === 'cover') {
      const s = fit === 'contain' ? Math.min(w / cw, h / ch) : Math.max(w / cw, h / ch);
      dw = cw * s; dh = ch * s; dx = (w - dw) / 2; dy = (h - dh) / 2;
    }
    while (cw / 2 >= dw * 1.5 && ch / 2 >= dh * 1.5) {
      const nw = Math.ceil(cw / 2), nh = Math.ceil(ch / 2);
      const t = document.createElement('canvas'); t.width = nw; t.height = nh;
      const tc = t.getContext('2d'); tc.imageSmoothingEnabled = true; tc.imageSmoothingQuality = 'high';
      tc.drawImage(cur, 0, 0, cw, ch, 0, 0, nw, nh);
      cur = t; cw = nw; ch = nh;
    }
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    c.fillStyle = bgColor || '#ffffff'; c.fillRect(0, 0, w, h);
    c.drawImage(cur, 0, 0, cw, ch, dx, dy, dw, dh);
    const img = c.getImageData(0, 0, w, h), d = img.data;
    const mode = PP.pixelMode || 'hybrid';
    if (palette && palette.length && mode === 'snap') { snapToPalette(d, w, h, palette, bgColor || '#ffffff'); return d; }
    if (w >= 6 && h >= 6) {
      const src2 = new Uint8ClampedArray(d), A = 0.45;
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const o = (y * w + x) * 4;
        for (let ch2 = 0; ch2 < 3; ch2++) {
          const blur = (src2[o - 4 + ch2] + src2[o + 4 + ch2] + src2[o - w * 4 + ch2] + src2[o + w * 4 + ch2]) / 4;
          d[o + ch2] = src2[o + ch2] + (src2[o + ch2] - blur) * A;
        }
      }
    }
    // hybrid: the logo's own colours plus a few in-between shades where they meet the background,
    // so edges are clean but small lettering stays readable
    if (palette && palette.length && mode === 'hybrid') snapToPalette(d, w, h, extendPalette(palette, bgColor || '#ffffff'), null);
    return d;
  };
  function extendPalette(pal, bg) {
    const b = hexRGB(bg), out = pal.slice();
    if (!out.some((q) => Math.abs(q[0] - b[0]) + Math.abs(q[1] - b[1]) + Math.abs(q[2] - b[2]) < 54)) out.push(b);
    for (const q of pal) for (const t of [0.33, 0.66]) out.push([0, 1, 2].map((i) => Math.round(b[i] + (q[i] - b[i]) * t)));
    return out;
  }

  /* ---------- demo brands (all fictional) ---------- */
  const FEATURED = [
    { name: 'Nubo', tag: 'Cloud storage', color: '#3D7BFF', color2: '#6AA8FF', glyph: 'cloud', w: 92, h: 48, island: 0 },
    { name: 'Orbita', tag: 'Coffee roasters', color: '#4A2E22', color2: '#7A4A30', fg: '#FBE7C6', glyph: 'cup', w: 72, h: 38, island: 0 },
    { name: 'Voltrix', tag: 'Electric bikes', color: '#6D3BFF', color2: '#A26BFF', glyph: 'bolt', w: 52, h: 52, island: 0 },
    { name: 'Kiwiq', tag: 'Mobile banking', color: '#16A34A', color2: '#4ADE80', glyph: 'leaf', w: 64, h: 34, island: 2 },
    { name: 'Lumora', tag: 'Smart lighting', color: '#FFC83D', color2: '#FFE07A', fg: '#2A1B00', glyph: 'sun', w: 66, h: 34, island: 1 },
    { name: 'Saltwave', tag: 'Surf school', color: '#06B6D4', color2: '#3CD6EA', glyph: 'wave', w: 76, h: 36, island: 3 },
    { name: 'Foxtrail', tag: 'Outdoor gear', color: '#F97316', color2: '#FB923C', glyph: 'peak', w: 48, h: 48, island: 8 },
    { name: 'Hexa Labs', tag: 'Robotics', color: '#111827', color2: '#1F2937', fg: '#8BE9FF', glyph: 'hex', w: 84, h: 38, island: 4 },
    { name: 'Papaya', tag: 'Design studio', color: '#FF6B81', color2: '#FF8FA3', glyph: 'drop', w: 44, h: 44, island: 9 },
    { name: 'Cobalt Air', tag: 'Airline', color: '#1E40AF', color2: '#2563EB', glyph: 'plane', w: 84, h: 38, island: 7 },
    { name: 'Moonbean', tag: 'Tea house', color: '#1E1B4B', color2: '#312E81', fg: '#FDE68A', glyph: 'moon', w: 48, h: 48, island: 5 },
    { name: 'Taco Loco', tag: 'Street food', color: '#E11D48', color2: '#F43F5E', fg: '#FFF1C1', glyph: 'star', w: 72, h: 36, island: 6 },
    { name: 'Quokka', tag: 'Indie games', color: '#A855F7', color2: '#C084FC', glyph: 'play', w: 48, h: 40, island: 6 },
    { name: 'Mochiya', tag: 'Desserts', color: '#F9A8D4', color2: '#FBCFE8', fg: '#831843', glyph: 'heart', w: 40, h: 40, island: 1 },
    { name: 'Astrolab', tag: 'Space tours', color: '#0F172A', color2: '#334155', fg: '#FDBA74', glyph: 'planet', w: 68, h: 36, island: 10 },
    { name: 'Dunebrew', tag: 'Craft soda', color: '#B45309', color2: '#F59E0B', fg: '#FFF7E0', glyph: 'drop', w: 60, h: 32, island: 11 },
  ];
  PP.FEATURED = FEATURED;
  const SMALL_COLORS = [
    ['#FF5A5F', '#fff'], ['#FFB020', '#2B1A00'], ['#22C55E', '#fff'], ['#0EA5E9', '#fff'], ['#6366F1', '#fff'], ['#A855F7', '#fff'],
    ['#EC4899', '#fff'], ['#14B8A6', '#fff'], ['#111827', '#fff'], ['#F97316', '#fff'], ['#FFFFFF', '#111827'], ['#FDE047', '#1F2937'],
    ['#84CC16', '#1A2E05'], ['#3B82F6', '#fff'], ['#E11D48', '#fff'], ['#0F766E', '#fff'], ['#7C3AED', '#FDE68A'], ['#1D4ED8', '#BFDBFE'],
  ];
  const SYL = ['zo', 'mi', 'ka', 'lu', 'pi', 'ro', 'va', 'ne', 'qu', 'ti', 'bo', 'sa', 'fe', 'ly', 'xo', 'da', 'ru', 'no', 'ze', 'mo', 'ji', 'po'];
  const TAGS = ['Bakery', 'Fitness', 'Podcast', 'Studio', 'Tattoo', 'Pet care', 'Books', 'Music', 'Dev tools', 'Bikes', 'Plants', 'Pizza', 'Yoga', 'Sneakers', 'Coffee', 'Travel', 'Toys', 'Newsletter', 'Florist', 'Barber', 'Ceramics', 'Bootcamp'];
  const GLYPH_KEYS = Object.keys(GLYPHS);
  const MONTHS = ['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const toRGB = (hx, k) => [0, 1, 2].map((q) => Math.min(255, parseInt(hx.slice(1 + q * 2, 3 + q * 2), 16) * (k || 1)));
  PP.decoratePlot = function (plot) {
    const b = plot.brand;
    plot.wallRGB = toRGB(b.color, 0.66);
    plot.lipRGB = toRGB(b.color2 || b.color, 1.0);
    return plot;
  };
  // demo logos as clean pixel art: the background is sampled as usual, but the symbol and lettering are
  // either fully on or fully off in every pixel (no blurry half-tones around them)
  function crispLogo(brand, w, h, ppc) {
    const bgOnly = Object.assign({}, brand, { fg: 'rgba(0,0,0,0)', noFrame: true });
    const out = PP.pixelate(PP.drawLogo(bgOnly, w, h, ppc, SCR_BIG), w, h, null, null, SCR_SMALL).slice();
    // the light frame: exactly one pixel wide, one pixel in from the edge, the same on all four sides
    if (Math.min(w, h) >= 10) for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      if (x !== 1 && x !== w - 2 && y !== 1 && y !== h - 2) continue;
      const o = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) out[o + k] = Math.round(out[o + k] + (255 - out[o + k]) * 0.38);
    }
    const mask = Object.assign({}, brand, { color: '#000000', color2: '#000000', fg: '#ffffff', noFrame: true });
    const cov = PP.pixelate(PP.drawLogo(mask, w, h, ppc, SCR_BIG), w, h, null, null, SCR_SMALL);
    const fg = hexRGB(/^#[0-9a-f]{6}$/i.test(brand.fg || '') ? brand.fg : '#ffffff');
    for (let o = 0; o < out.length; o += 4) if (cov[o] > 105) { out[o] = fg[0]; out[o + 1] = fg[1]; out[o + 2] = fg[2]; out[o + 3] = 255; }
    return out;
  }
  PP.renderPlot = function (plot, image, fit, bg) {
    let data;
    if (image) data = PP.pixelate(image, plot.w, plot.h, fit || 'cover', bg || '#ffffff');
    else {
      const ppc = Math.max(8, Math.ceil(96 / Math.min(plot.w, plot.h)));
      data = crispLogo(plot.brand, plot.w, plot.h, ppc);
    }
    W.paintImage(plot, data);
    plot.thumb = null;
  };
  PP.plotThumb = function (plot, size) {
    if (plot.thumb) return plot.thumb;
    const cv = plot.image ? plot.image : PP.drawLogo(plot.brand, plot.w, plot.h, Math.max(4, Math.ceil((size || 160) / Math.max(plot.w, plot.h))));
    const out = document.createElement('canvas');
    const s = Math.min(1, (size || 160) / Math.max(cv.width, cv.height));
    out.width = Math.round(cv.width * s); out.height = Math.round(cv.height * s);
    out.getContext('2d').drawImage(cv, 0, 0, out.width, out.height);
    plot.thumb = out.toDataURL();
    return plot.thumb;
  };

  PP.makeRandomBrand = function (rng, big) {
    const nm = SYL[Math.floor(rng() * SYL.length)] + SYL[Math.floor(rng() * SYL.length)] + (rng() < 0.4 ? SYL[Math.floor(rng() * SYL.length)] : '');
    const [color, fg] = SMALL_COLORS[Math.floor(rng() * SMALL_COLORS.length)];
    const b = {
      name: nm[0].toUpperCase() + nm.slice(1), tag: TAGS[Math.floor(rng() * TAGS.length)],
      color, color2: color, fg, glyph: GLYPH_KEYS[Math.floor(rng() * GLYPH_KEYS.length)], letter: rng() < 0.72, small: !big || rng() < 0.5,
      since: MONTHS[Math.floor(rng() * 7)] + ' 2026',
    };
    b.url = b.name.toLowerCase() + '.example';
    return b;
  };

  PP.seedPlots = function () {
    const rng = PP.rng(2026);
    FEATURED.forEach((b, k) => {
      let spot = W.findSpot(rng, b.island, b.w, b.h, { maxSpread: 5, margin: 3 });
      if (!spot) spot = W.findSpot(rng, b.island, Math.round(b.w * 0.75), Math.round(b.h * 0.75), { maxSpread: 6, margin: 3 });
      if (!spot) spot = W.findSpot(rng, -1, Math.round(b.w * 0.75), Math.round(b.h * 0.75), { maxSpread: 6 });
      if (!spot) return;
      b.featured = true;
      b.url = b.name.toLowerCase().replace(/\s+/g, '') + '.example';
      b.since = MONTHS[k % 7] + ' 2026';
      const plot = W.addPlot(PP.decoratePlot(Object.assign(spot, { brand: b })));
      PP.renderPlot(plot);
    });
    // lots of small claims, Million-Dollar-Homepage style
    const weights = W.islandCells.map((l) => l.length);
    const totalW = weights.reduce((a, c) => a + c, 0);
    for (let n = 0; n < 520; n++) {
      let r = rng() * totalW, isl = 0;
      while (isl < weights.length - 1 && r > weights[isl]) { r -= weights[isl]; isl++; }
      const big = rng() < 0.22;
      // big enough that every demo logo reads as a clear little picture
      const w = big ? 16 + Math.floor(rng() * 10) : 8 + Math.floor(rng() * 6);
      const h = big ? 12 + Math.floor(rng() * 6) : 8 + Math.floor(rng() * 4);
      const spot = W.findSpot(rng, isl, w, h, { margin: 3, maxSpread: 2 });
      if (!spot) continue;
      const b = PP.makeRandomBrand(rng, big);
      const plot = W.addPlot(PP.decoratePlot(Object.assign(spot, { brand: b })));
      PP.renderPlot(plot);
    }
    PP.paintHQ();
  };

  // Pixland HQ badge painted across the reserved polar pixels
  PP.paintHQ = function () {
    const S = 116;
    const cv = document.createElement('canvas'); cv.width = cv.height = S * 8;
    const c = cv.getContext('2d', { willReadFrequently: true }), Z = S * 8;
    const g = c.createLinearGradient(0, 0, Z, Z); g.addColorStop(0, '#FF7A45'); g.addColorStop(0.55, '#FF4F7B'); g.addColorStop(1, '#8A4DFF');
    c.fillStyle = g; c.fillRect(0, 0, Z, Z);
    c.strokeStyle = 'rgba(255,255,255,0.9)'; c.lineWidth = Z * 0.035;
    c.beginPath(); c.arc(Z / 2, Z / 2, Z * 0.405, 0, 7); c.stroke();
    // logo mark (Voxelia): a little white planet with pixel continents
    const q = Z / 32;
    c.fillStyle = '#ffffff'; c.beginPath(); c.arc(Z / 2, Z / 2, q * 9.5, 0, 7); c.fill();
    c.fillStyle = '#18B6A0'; c.fillRect(q * 10, q * 11, q * 5, q * 5); c.fillRect(q * 15, q * 16, q * 5, q * 5);
    c.fillStyle = '#FF8A3D'; c.fillRect(q * 18, q * 10, q * 4, q * 4); c.fillRect(q * 11, q * 19, q * 3, q * 3);
    const data = PP.pixelate(cv, S, S);
    const c0 = (PP.N - 1) / 2;
    for (const id of W.hqCells) {
      const [, i, j] = PP.cellFIJ(id);
      const x = Math.round(i - c0 + S / 2 - 0.5), y = Math.round(S / 2 - 0.5 - (j - c0));
      const s = (Math.max(0, Math.min(S - 1, y)) * S + Math.max(0, Math.min(S - 1, x))) * 4, o = id * 4;
      W.tex[o] = data[s]; W.tex[o + 1] = data[s + 1]; W.tex[o + 2] = data[s + 2]; W.tex[o + 3] = 128;
    }
  };

  PP.claimedPixels = () => W.plots.reduce((s, p) => s + p.px, 0);
})(window.PP);
