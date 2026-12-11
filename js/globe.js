/* Voxelia — WebGL map: flat island map rendering, camera, picking, selection, effects
   (was a globe until v2026.12.09-1; the globe lives on in git: branch `globe`, tag backup-globe-v2026.12.09-1) */
(function (PP) {
  'use strict';
  const W = PP.world, N = PP.N, NN = PP.NN;
  const G = PP.globe = {};
  const listeners = {};
  G.on = (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); };
  const emit = (ev, d, e) => { (listeners[ev] || []).forEach((fn) => fn(d, e)); };

  const FOV = 30, TANH = Math.tan(FOV * Math.PI / 360);
  const D_NEAR = 0.1; // closest camera distance (world units): a pixel is ~40 px tall on screen
  const reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  let renderer, scene, camera, globe, terrainGroup, chunks = [], dataTex, terrainMat;
  let sun, hemi, cloudsGroup, cloudMesh, cloudMat;
  let treeGroup, ringPool = [];
  const U = {
    uData: { value: null }, uN: { value: N }, uTime: { value: 0 }, uGrid: { value: 0 },
    uHover: { value: new THREE.Vector4(-1, 0, 0, 0) },
    uSel: { value: new THREE.Vector4(0, 0, 0, 0) }, uSelFace: { value: -1 }, uSelColor: { value: new THREE.Color('#7B5CFF') },
    uSelMask: { value: null }, uSelMaskOn: { value: 0 },
    uSelR: { value: new THREE.Vector3() }, uSelU: { value: new THREE.Vector3() }, uSelN: { value: new THREE.Vector3() },
    uSelTex: { value: null }, uSelTexOn: { value: 0 }, uSelWarn: { value: 0 }, uFar: { value: 1 }, uLogoGlow: { value: 0.16 },
  };

  const state = {
    tx: 0, tz: 0, z: 0, zT: 0, vx: 0, vz: 0, // camera target on the map, zoom 0 (whole map) … 1 (close)
    fly: null, dragging: false, lastInteract: -1e9, autoSpin: false, mode: 'explore',
    layout: { W: 1, H: 1, cx: 0.5, cy: 0.5, mainCy: 0.5, radiusPx: 200, sw: 800, sh: 600 }, dFar: 8,
    layers: { logos: true, grid: false, clouds: true, trees: true },
  };
  G.state = state;

  /* ---------------- shaders ---------------- */
  const F1 = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(v));
  const FACE_GLSL = `
    // world point → (block, i, j) on the flat map (blocks are the old cube faces laid out 3 × 2)
    vec3 ppFace(vec3 d) {
      float X = d.x / ${PP.CELL} + ${F1(PP.MW / 2)}, Y = ${F1(PP.MH / 2)} - d.z / ${PP.CELL};
      float bx = clamp(floor(X / uN), 0.0, ${F1(PP.BX - 1)}), by = clamp(floor(Y / uN), 0.0, ${F1(PP.BY - 1)});
      return vec3(by * ${F1(PP.BX)} + bx, clamp(X - bx * uN, 0.0, uN - 0.001), clamp(Y - by * uN, 0.0, uN - 0.001));
    }
    float ppHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  `;

  function makeTerrainMaterial() {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.88, metalness: 0.0, flatShading: true });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aCol;\nvarying vec4 vCol;\nvarying vec3 vObj;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCol = aCol;\nvObj = position;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform highp sampler2DArray uData; uniform sampler2D uSelTex;
          uniform float uN, uTime, uGrid, uSelFace, uSelTexOn, uFar, uLogoGlow, uSelWarn;
          uniform vec4 uHover, uSel; uniform vec3 uSelColor; uniform sampler2D uSelMask; uniform float uSelMaskOn;
          uniform vec3 uSelR, uSelU, uSelN;
          // free-form selections: 1 texel per pixel of the bounding box, r > 0.5 = selected
          float ppMask(vec2 c) {
            if (c.x < 0.0 || c.y < 0.0 || c.x >= uSel.z || c.y >= uSel.w) return 0.0;
            return texture2D(uSelMask, (floor(c) + 0.5) / uSel.zw).r;
          }
          varying vec4 vCol; varying vec3 vObj;
          ${FACE_GLSL}
          // the selection's coordinates: relative to its anchor block, running on across the neighbouring blocks
          vec2 ppUnfold(vec3 d, out float ok) {
            ok = 1.0;
            vec2 g = vec2(d.x / ${PP.CELL} + ${F1(PP.MW / 2)}, ${F1(PP.MH / 2)} - d.z / ${PP.CELL});
            return g - vec2(mod(uSelFace, ${F1(PP.BX)}), floor(uSelFace / ${F1(PP.BX)} + 0.01)) * uN;
          }
          vec3 ppTap(vec2 c, float f) { c = clamp(floor(c), 0.0, uN - 1.0); return textureLod(uData, vec3((c + 0.5) / uN, f), 0.0).rgb; }`)
        .replace('#include <color_fragment>', `
          vec3 dd = vObj;
          vec3 fc = ppFace(dd);
          vec2 cell = fc.yz;
          float isWall = step(0.5, vCol.a);
          float foot = length(fwidth(vObj)) / ${PP.CELL};
          float lod = log2(max(foot, 1e-4)) + 0.25;
          vec2 cdx = dFdx(cell), cdy = dFdy(cell);
          vec4 tx = textureLod(uData, vec3(cell / uN, fc.x), lod);
          // logos stay sharp when the whole planet is in view: their pixels are read at full resolution
          // (4 rotated-grid taps for clean edges) instead of the softened mip level the terrain uses
          if (foot > 0.8) {
            vec4 tc = textureLod(uData, vec3((floor(cell) + 0.5) / uN, fc.x), 0.0);
            if (tc.a > 0.3 && tc.a < 0.9) {
              if (foot < 3.2) {
                vec3 acc = ppTap(cell + cdx * 0.125 + cdy * 0.375, fc.x) + ppTap(cell - cdx * 0.375 + cdy * 0.125, fc.x)
                         + ppTap(cell + cdx * 0.375 - cdy * 0.125, fc.x) + ppTap(cell - cdx * 0.125 - cdy * 0.375, fc.x);
                tx = vec4(acc * 0.25, tc.a);
              } else tx = vec4(textureLod(uData, vec3(cell / uN, fc.x), max(0.0, lod - 1.5)).rgb, tc.a);
            }
          }
          vec3 base = mix(tx.rgb, pow(vCol.rgb, vec3(2.2)), isWall);
          float water = step(0.9, tx.a) * (1.0 - isWall);
          float plot = step(0.3, tx.a) * (1.0 - step(0.9, tx.a)) * (1.0 - isWall);
          vec2 gw = fwidth(cell);
          float gm = max(gw.x, gw.y);
          float near = 1.0 - smoothstep(0.1, 0.4, gm);
          vec2 gf = fract(cell);
          vec2 inside = smoothstep(vec2(0.0), gw * 1.25, gf) * smoothstep(vec2(0.0), gw * 1.25, 1.0 - gf);
          float line = (1.0 - min(inside.x, inside.y)) * near * (1.0 - isWall);
          base *= 1.0 - line * (0.05 + 0.1 * uGrid + water * 0.06 * uGrid) * (1.0 - plot * 0.5);
          // water: gentle per-pixel shimmer + rare sparkles
          vec2 cid = floor(cell) + vec2(fc.x * 613.0, fc.x * 211.0);
          float h = ppHash(cid);
          base *= 1.0 + water * 0.045 * sin(uTime * 1.3 + h * 6.2831 + (dd.x + dd.z) * 22.0);
          float sp = smoothstep(0.9, 1.0, sin(uTime * 0.7 + h * 97.0)) * step(0.975, h) * near;
          base = mix(base, vec3(1.0), sp * 0.5 * water);
          float ppGlow = plot * uLogoGlow;
          // hover pixel
          if (uHover.x > -0.5 && abs(fc.x - uHover.x) < 0.5) {
            vec2 hc = cell - uHover.yz;
            if (hc.x > -0.02 && hc.y > -0.02 && hc.x < 1.02 && hc.y < 1.02) {
              float e = min(min(hc.x, 1.0 - hc.x), min(hc.y, 1.0 - hc.y));
              float b = 1.0 - smoothstep(0.0, max(0.14, gm * 2.2), e);
              base = mix(base, vec3(1.0), 0.28 + b * 0.72);
              ppGlow += 0.35;
            }
          }
          // selection rectangle
          float uok = 0.0;
          vec2 ucell = uSelFace > -0.5 ? ppUnfold(dd, uok) : vec2(0.0);
          if (uok > 0.5) {
            vec2 sc = ucell - uSel.xy;
            bool inSel = sc.x > -0.02 && sc.y > -0.02 && sc.x < uSel.z + 0.02 && sc.y < uSel.w + 0.02;
            float e = min(min(sc.x, uSel.z - sc.x), min(sc.y, uSel.w - sc.y));
            if (inSel && uSelMaskOn > 0.5) {
              vec2 k = floor(sc), fr = sc - k;
              inSel = ppMask(k) > 0.5;
              // outline only where the shape meets unselected pixels
              e = 9.0;
              if (ppMask(k - vec2(1.0, 0.0)) < 0.5) e = min(e, fr.x);
              if (ppMask(k + vec2(1.0, 0.0)) < 0.5) e = min(e, 1.0 - fr.x);
              if (ppMask(k - vec2(0.0, 1.0)) < 0.5) e = min(e, fr.y);
              if (ppMask(k + vec2(0.0, 1.0)) < 0.5) e = min(e, 1.0 - fr.y);
              e *= 0.6;
            }
            if (inSel) {
              float b = 1.0 - smoothstep(0.0, max(0.25, gm * 2.5), e);
              // your pixels look like the planet itself (or your picture where you've drawn one) ...
              vec4 lc = uSelTexOn > 0.5 ? texture2D(uSelTex, (floor(sc) + 0.5) / uSel.zw) : vec4(0.0);
              if (lc.a > 0.5) { base = lc.rgb; ppGlow = 0.16; }
              // ... with a clear grid, so every pixel you take is visible; far away a light tint instead
              vec2 sf = fract(sc), sw = max(fwidth(sc), vec2(1e-4));
              vec2 sIn = smoothstep(vec2(0.0), sw * 1.6, sf) * smoothstep(vec2(0.0), sw * 1.6, 1.0 - sf);
              float sl = (1.0 - min(sIn.x, sIn.y)) * (1.0 - smoothstep(0.12, 0.45, gm));
              base = mix(base, vec3(1.0), sl * 0.7);
              base = mix(base, uSelColor, (1.0 - near) * 0.3 + 0.06);
              ppGlow += sl * 0.25 + 0.05;
              // a box over pixels that already belong to someone: those pixels turn red
              if (uSelWarn > 0.5 && plot > 0.5) { base = mix(base, vec3(1.0, 0.18, 0.3), 0.62); ppGlow += 0.25; }
              base = mix(base, uSelColor * 1.15 + 0.1, b);
              ppGlow += b * 0.6;
            }
          }
          diffuseColor.rgb = base;
        `)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * ppGlow;');
    };
    m.customProgramCacheKey = () => 'pp-terrain-flat-v2';
    return m;
  }

  /* ---------------- decorations ---------------- */
  function boxInto(P, C, w, h, d, x, y, z, col, opts) {
    // axis-aligned box, y up, no bottom face (never visible)
    const x0 = x - w / 2, x1 = x + w / 2, y0 = y, y1 = y + h, z0 = z - d / 2, z1 = z + d / 2;
    const faces = [
      [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 1.0],       // top
      [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0.86],     // front
      [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], 0.8],      // back
      [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 0.9],      // right
      [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], 0.78],     // left
    ];
    const c = new THREE.Color(col);
    for (const [a, b, cc, dd, s] of faces) {
      for (const v of [a, b, cc, a, cc, dd]) {
        P.push(v[0], v[1], v[2]);
        const ao = opts && opts.ao && v[1] === y0 ? 0.72 : 1;
        C.push(c.r * s * ao, c.g * s * ao, c.b * s * ao);
      }
    }
  }
  function geo(build) {
    const P = [], C = [];
    build(P, C);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    g.computeVertexNormals();
    return g;
  }
  const DECO_GEOS = {
    tree: () => geo((P, C) => {
      boxInto(P, C, 0.22, 0.5, 0.22, 0, 0, 0, '#8B5A33', { ao: true });
      boxInto(P, C, 0.86, 0.6, 0.86, 0, 0.45, 0, '#49B04A', { ao: true });
      boxInto(P, C, 0.56, 0.36, 0.56, 0, 1.05, 0, '#6FD05A');
    }),
    pine: () => geo((P, C) => {
      boxInto(P, C, 0.2, 0.42, 0.2, 0, 0, 0, '#7A4E2D', { ao: true });
      boxInto(P, C, 0.84, 0.42, 0.84, 0, 0.34, 0, '#2E8B4E', { ao: true });
      boxInto(P, C, 0.6, 0.4, 0.6, 0, 0.76, 0, '#36A05A');
      boxInto(P, C, 0.34, 0.42, 0.34, 0, 1.16, 0, '#46B868');
    }),
    palm: () => geo((P, C) => {
      boxInto(P, C, 0.16, 0.5, 0.16, 0, 0, 0, '#A9774A', { ao: true });
      boxInto(P, C, 0.14, 0.5, 0.14, 0.05, 0.5, 0, '#B9875A');
      boxInto(P, C, 1.1, 0.1, 0.24, 0.05, 1.0, 0, '#4FBF4A');
      boxInto(P, C, 0.24, 0.1, 1.1, 0.05, 1.0, 0, '#5ACB52');
      boxInto(P, C, 0.2, 0.16, 0.2, 0.05, 0.92, 0, '#7A4E2D');
    }),
    house: () => geo((P, C) => {
      boxInto(P, C, 0.74, 0.5, 0.6, 0, 0, 0, '#FFF6E6', { ao: true });
      boxInto(P, C, 0.86, 0.14, 0.72, 0, 0.5, 0, '#ffffff');
      boxInto(P, C, 0.6, 0.16, 0.5, 0, 0.64, 0, '#ffffff');
      boxInto(P, C, 0.16, 0.24, 0.16, 0.2, 0.62, 0.12, '#D9D2C7');
    }),
  };
  const ROOFS = ['#F25F4C', '#4F7DFF', '#F6A623', '#7B5CFF', '#26B3A5'];

  let decoGeos = null, decoMat = null;
  const decoCounts = new Int32Array(PP.BX * PP.BY * 16);
  // decorations are bucketed per terrain chunk: each bucket is frustum- and horizon-culled with its chunk,
  // so only the trees you can actually see are drawn (and cast shadows)
  function buildDecorations(keys) {
    if (!treeGroup) { treeGroup = new THREE.Group(); globe.add(treeGroup); }
    if (!decoGeos) {
      decoGeos = { 1: DECO_GEOS.tree(), 2: DECO_GEOS.pine(), 3: DECO_GEOS.palm(), 4: DECO_GEOS.house() };
      decoMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true });
    }
    const all = !keys;
    const keySet = new Set(keys || []);
    for (const m of treeGroup.children.slice()) if (all || keySet.has(m.userData.chunk)) { treeGroup.remove(m); m.dispose(); }
    const geos = decoGeos, mat = decoMat;
    const lists = new Map();
    const CS = W.CHUNK_SIZE, CH = W.CHUNKS;
    const scan = (key) => {
      const f = (key / (CH * CH)) | 0, r = key % (CH * CH), ci = r % CH, cj = (r / CH) | 0;
      const bucket = { 1: [], 2: [], 3: [], 4: [] };
      for (let j = cj * CS; j < Math.min(N, cj * CS + CS); j++) for (let i = ci * CS; i < Math.min(N, ci * CS + CS); i++) {
        const id = PP.cellId(f, i, j), d = W.deco[id];
        if (d) bucket[d].push(id);
      }
      lists.set(key, bucket);
      decoCounts[key] = 0;
    };
    if (all) for (let k = 0; k < PP.BX * PP.BY * CH * CH; k++) scan(k); else keySet.forEach(scan);
    const m4 = new THREE.Matrix4(), vx = new THREE.Vector3(), vy = new THREE.Vector3(), vz = new THREE.Vector3(), col = new THREE.Color();
    const c = [0, 0, 0];
    for (const [key, bucket] of lists) for (const type of [1, 2, 3, 4]) {
      const ids = bucket[type];
      if (!ids.length) continue;
      const mesh = new THREE.InstancedMesh(geos[type], mat, ids.length);
      mesh.castShadow = true; mesh.receiveShadow = true;
      ids.forEach((id, k) => {
        PP.cellCenter(id, c);
        const r = PP.radiusForLevel(W.level[id]), cw = PP.CELL;
        vy.set(0, 1, 0); vx.set(1, 0, 0); vz.set(0, 0, 1);
        const hs = PP.hash(id * 13 + 7);
        const s = cw * (type === 4 ? 0.95 : 0.85 + hs * 0.45);
        const turn = Math.floor(PP.hash(id * 5 + 1) * 4);
        const X = vx.clone(), Z = vz.clone();
        if (turn & 1) { X.copy(vz); Z.copy(vx).negate(); }
        if (turn & 2) { X.negate(); Z.negate(); }
        m4.makeBasis(X.multiplyScalar(s), vy.clone().multiplyScalar(s * (type === 4 ? 1 : 0.9 + hs * 0.5)), Z.multiplyScalar(s));
        m4.setPosition(c[0], r, c[2]);
        mesh.setMatrixAt(k, m4);
        if (type === 4) col.set(ROOFS[Math.floor(hs * ROOFS.length)]).lerp(new THREE.Color('#ffffff'), 0.15);
        else col.setRGB(0.86 + hs * 0.26, 0.9 + PP.hash(id) * 0.18, 0.86 + hs * 0.16);
        mesh.setColorAt(k, col);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.userData.chunk = key;
      treeGroup.add(mesh);
      decoCounts[key] += ids.length;
    }
    G.decoCount = decoCounts.reduce((a, b) => a + b, 0);
  }

  function buildClouds() {
    const rng = PP.rng(4242);
    const boxes = [];
    for (let k = 0; k < 24; k++) {
      const cx = (rng() - 0.5) * PP.MAP_W * 0.85, cz = (rng() - 0.5) * PP.MAP_H * 0.85;
      const alt = 0.05 + rng() * 0.02;
      const parts = 4 + Math.floor(rng() * 5);
      const scale = 0.8 + rng() * 0.8;
      // a cloud = a flat base slab + stacked puffs on top
      boxes.push({ x: cx, y: alt, z: cz, w: 0.085 * scale, d: 0.05 * scale, h: 0.008 * scale });
      for (let p = 0; p < parts; p++) {
        boxes.push({ x: cx + (rng() - 0.5) * 0.06 * scale, y: alt + 0.004 * scale, z: cz + (rng() - 0.5) * 0.03 * scale,
          w: (0.022 + rng() * 0.028) * scale, d: (0.02 + rng() * 0.022) * scale, h: (0.008 + rng() * 0.01) * scale });
      }
    }
    const g = new THREE.BoxGeometry(1, 1, 1);
    cloudMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, emissive: '#ffffff', emissiveIntensity: 0.28, transparent: true, opacity: 0.96, flatShading: true });
    cloudMesh = new THREE.InstancedMesh(g, cloudMat, boxes.length);
    cloudMesh.castShadow = true; cloudMesh.frustumCulled = false;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), sc = new THREE.Vector3();
    boxes.forEach((b, k) => { m4.compose(pos.set(b.x, b.y, b.z), q, sc.set(b.w, b.h, b.d)); cloudMesh.setMatrixAt(k, m4); });
    cloudsGroup = new THREE.Group();
    cloudsGroup.add(cloudMesh);
    globe.add(cloudsGroup);
  }

  // open ocean all around the map (same deep blue as the map's own edge), so zooming out never shows empty space
  function buildBoard() {
    const g = new THREE.PlaneGeometry(80, 80);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#1F6FD6', roughness: 0.88, metalness: 0, flatShading: true }));
    m.position.y = -PP.STEP * 0.05;
    m.receiveShadow = true;
    globe.add(m);
  }

  function makeRing() {
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uT: { value: 0 }, uColor: { value: new THREE.Color('#7B5CFF') } },
      vertexShader: 'varying vec2 vU; void main(){ vU = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform float uT; uniform vec3 uColor; varying vec2 vU;
        void main(){ float r = length(vU); float ring = smoothstep(uT - 0.14, uT, r) * smoothstep(uT + 0.02, uT - 0.02, r);
        float a = ring * (1.0 - uT) + smoothstep(0.2, 0.0, r) * (1.0 - uT) * 0.9; gl_FragColor = vec4(uColor, a);
        #include <colorspace_fragment>
        }`,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m);
    mesh.visible = false; mesh.renderOrder = 5;
    globe.add(mesh);
    return { mesh, t: 1, dur: 1.8 };
  }

  /* ---------------- device class ----------------
     Weak devices (few cores, little memory, integrated / old mobile GPU) get the same picture,
     but the map is drawn at a slightly lower resolution only while it moves and goes back to full
     sharpness the moment it stops. Detected up front and confirmed by the real frame rate. */
  const FULL_DPR = Math.min(window.devicePixelRatio || 1, 2);
  function detectLowEnd(gl) {
    if (/[?&]fx=(low|high)/.test(location.search)) return /fx=low/.test(location.search);
    const cores = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || 8;
    let gpu = '';
    try { const ext = gl.getExtension('WEBGL_debug_renderer_info'); gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : ''; } catch (e) { /* hidden GPU name */ }
    const weakGpu = /Intel.*(HD|UHD) Graphics( [1-6]\d{2,3}\b|$| Family)|Intel.*Iris(?! Xe)|Mali-[GT]?\d{1,3}\b|Adreno \(TM\) [1-5]\d\d|PowerVR|SwiftShader|llvmpipe|Apple A(8|9|10|11)\b/i.test(gpu);
    return cores <= 2 || mem <= 3 || weakGpu || (cores <= 4 && mem <= 4);
  }
  G.perf = { lowEnd: false, fps: 60, draws: 0 };
  let curDpr = FULL_DPR, lastInput = 0, lastDraw = 0, lastMotion = 0;
  G.wake = () => { lastInput = performance.now(); };
  function setDpr(d) {
    if (Math.abs(d - curDpr) < 0.01) return false;
    curDpr = d; renderer.setPixelRatio(d);
    const c = renderer.domElement;
    renderer.setSize(c.clientWidth || window.innerWidth, c.clientHeight || window.innerHeight, false);
    return true; // the canvas was cleared: draw this frame
  }

  /* ---------------- init ---------------- */
  G.init = function (canvas) {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    if (!renderer.capabilities.isWebGL2) throw new Error('WebGL2 required');
    renderer.setPixelRatio(FULL_DPR);
    G.perf.lowEnd = detectLowEnd(renderer.getContext());
    document.body.classList.toggle('low-fx', G.perf.lowEnd);
    // any input wakes the renderer to full frame rate (it idles when nothing on screen changes)
    for (const ev of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart']) window.addEventListener(ev, G.wake, { passive: true, capture: true });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false; // updated on demand, see loop()
    renderer.setClearColor(0x000000, 0);

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 50);
    globe = new THREE.Group();
    globe.rotation.order = 'XYZ';
    scene.add(globe);

    hemi = new THREE.HemisphereLight('#ffffff', '#9fb2d9', 1.45);
    scene.add(hemi);
    sun = new THREE.DirectionalLight('#fff4e3', 2.35);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0;
    sun.shadow.radius = 2.5;
    scene.add(sun); scene.add(sun.target);

    // one texture layer per cube face → mipmaps never bleed across face seams
    dataTex = new THREE.DataArrayTexture(W.tex, N, N, PP.BX * PP.BY);
    dataTex.format = THREE.RGBAFormat; dataTex.type = THREE.UnsignedByteType;
    dataTex.colorSpace = THREE.SRGBColorSpace;
    dataTex.magFilter = THREE.NearestFilter;
    dataTex.minFilter = THREE.LinearMipmapLinearFilter;
    dataTex.generateMipmaps = true;
    dataTex.needsUpdate = true;
    U.uData.value = dataTex;

    terrainMat = makeTerrainMaterial();
    terrainGroup = new THREE.Group();
    globe.add(terrainGroup);
    const tt = performance.now();
    const total = PP.BX * PP.BY * W.CHUNKS * W.CHUNKS;
    for (let k = 0; k < total; k++) {
      const mesh = new THREE.Mesh(W.buildChunk(k), terrainMat);
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.userData.key = k;
      terrainGroup.add(mesh);
      chunks.push(mesh);
    }
    G.timing = { chunks: performance.now() - tt };
    let t2 = performance.now();
    buildDecorations();
    G.timing.deco = performance.now() - t2; t2 = performance.now();
    buildClouds();
    buildBoard();
    for (let k = 0; k < 6; k++) ringPool.push(makeRing());

    // compile everything up front → no hitch on the first rotation
    t2 = performance.now();
    renderer.compile(scene, camera);
    G.timing.compile = performance.now() - t2;

    bindInput(canvas);
    makeHandles(canvas);
    G.resize();
    window.addEventListener('resize', G.resize);
    last = performance.now();
    requestAnimationFrame(loop);
    return G;
  };

  G.stats = () => {
    let tris = 0;
    chunks.forEach((c) => { tris += c.geometry.userData.tris; });
    return { chunks: chunks.length, terrainTris: tris, decorations: G.decoCount, calls: renderer.info.render.calls, frameTris: renderer.info.render.triangles };
  };

  /* ---------------- layout & camera ---------------- */
  // layout targets are eased every frame, so opening a panel glides the globe instead of jumping
  const target = {};
  let layoutInit = false;
  G.setLayout = function (l) {
    Object.assign(target, l);
    if (!layoutInit) { Object.assign(state.layout, l); layoutInit = true; }
  };
  function easeLayout(dt) {
    const L = state.layout, k = 1 - Math.exp(-dt * 7);
    for (const key of ['cx', 'cy', 'mainCy', 'radiusPx', 'sw', 'sh']) if (target[key] != null) L[key] += (target[key] - L[key]) * k;
    // farthest view: the whole map in the free part of the screen (open ocean fills the rest)
    const all = 1.02 * Math.max(PP.MAP_W * L.H / (2 * TANH * Math.max(120, L.sw)), PP.MAP_H * L.H / (2 * TANH * Math.max(120, L.sh)));
    state.dFar = Math.max(D_NEAR * 2, all);
  }
  G.resize = function () {
    const c = renderer.domElement;
    const w = c.clientWidth || window.innerWidth, h = c.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const L = state.layout;
    L.W = w; L.H = h;
    easeLayout(1);
    camera.updateProjectionMatrix();
  };
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  // zoom at which the map just fills the whole screen (the opening view)
  G.coverZoom = function () {
    const L = state.layout, D = Math.min(PP.MAP_W * L.H / (2 * TANH * Math.max(1, L.W)), PP.MAP_H / (2 * TANH));
    return Math.max(0, Math.min(1, Math.log(D / state.dFar) / Math.log(D_NEAR / state.dFar)));
  };
  G.distance = (z) => state.dFar * Math.pow(D_NEAR / state.dFar, z);
  const pitchOf = () => 0; // camera looks straight down: the map is a true rectangle with right-angle corners
  // keep the screen inside the map: its edges never come into view (the camera target sits at the layout centre)
  const viewCy = () => { const L = state.layout, s = smooth(0, 0.55, state.z); return L.cy + (L.mainCy - L.cy) * s; };
  const clampT = () => {
    const L = state.layout, k = 2 * TANH * G.distance(state.z) / Math.max(1, L.H), cy = viewCy();
    const x0 = -PP.MAP_W / 2 + L.cx * k, x1 = PP.MAP_W / 2 - (L.W - L.cx) * k;
    const z0 = -PP.MAP_H / 2 + cy * k, z1 = PP.MAP_H / 2 - (L.H - cy) * k;
    state.tx = x0 <= x1 ? Math.max(x0, Math.min(x1, state.tx)) : (x0 + x1) / 2;
    state.tz = z0 <= z1 ? Math.max(z0, Math.min(z1, state.tz)) : (z0 + z1) / 2;
  };

  function updateCamera() {
    const L = state.layout, z = state.z;
    const D = G.distance(z), ph = pitchOf(z);
    camera.position.set(state.tx, D * Math.cos(ph), state.tz + D * Math.sin(ph));
    camera.up.set(0, 0, -1); // north at the top of the screen
    camera.lookAt(state.tx, 0, state.tz);
    camera.near = Math.max(0.002, D * 0.05);
    camera.far = D * 3 + 6;
    const cy = viewCy();
    camera.setViewOffset(L.W, L.H, L.W / 2 - L.cx, L.H / 2 - cy, L.W, L.H);
    camera.updateProjectionMatrix();
  }

  // shadow frustum tightly fitted to what the camera sees → crisp shadows at every zoom level
  const LIGHT_DIR = new THREE.Vector3(-0.55, 0.62, 0.56).normalize();
  function updateSun() {
    const D = G.distance(state.z);
    const ext = Math.min(3, Math.max(0.05, D * TANH * Math.max(1, camera.aspect) * 1.35));
    const focus = new THREE.Vector3(state.tx, 0, state.tz);
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(LIGHT_DIR, 3);
    const sc = sun.shadow.camera;
    sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext;
    sc.near = 0.5; sc.far = 7;
    sc.updateProjectionMatrix();
    sun.shadow.bias = -0.00025 - 0.0006 * (ext / 3);
  }

  /* ---------------- horizon & layer culling ---------------- */
  const invQ = new THREE.Quaternion();
  function cull() {
    const showTrees = state.layers.trees && state.z > 0.22;
    treeGroup.visible = showTrees;
  }

  /* ---------------- picking ---------------- */
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const o = new THREE.Vector3(), dvec = new THREE.Vector3();
  function rayLocal(clientX, clientY) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    invQ.copy(globe.quaternion).invert();
    o.copy(ray.ray.origin).applyQuaternion(invQ);
    dvec.copy(ray.ray.direction).applyQuaternion(invQ);
    return { o, d: dvec };
  }
  // ray → height plane y = h (null when it never gets there)
  function hitPlane(o, d, h) {
    if (Math.abs(d.y) < 1e-9) return null;
    const t = (h - o.y) / d.y;
    return t > 0 ? t : null;
  }
  const onMap = (p) => Math.abs(p.x) <= PP.MAP_W / 2 && Math.abs(p.z) <= PP.MAP_H / 2;
  G.pick = function (clientX, clientY) {
    const { o, d } = rayLocal(clientX, clientY);
    // march down from the highest block: find the first pixel whose block top is hit
    let t = hitPlane(o, d, PP.radiusForLevel(W.MAX_LEVEL)), id = -1;
    if (t == null) return null;
    const p = new THREE.Vector3();
    for (let it = 0; it < 24; it++) {
      p.copy(o).addScaledVector(d, t);
      id = PP.dirToCell(p.x, 0, p.z);
      const t2 = hitPlane(o, d, PP.radiusForLevel(onMap(p) ? W.level[id] : 0));
      if (t2 == null || t2 - t < 1e-6) break;
      // step at most one pixel at a time so cliffs in front are not skipped
      const lim = PP.CELL / Math.max(1e-6, Math.hypot(d.x, d.z));
      t = Math.min(t2, t + lim);
    }
    p.copy(o).addScaledVector(d, t);
    if (!onMap(p)) return null;
    const fc = PP.dirToFace(p.x, 0, p.z);
    id = PP.cellId(fc.f, Math.floor(fc.fi), Math.floor(fc.fj));
    return { id, f: fc.f, fi: fc.fi, fj: fc.fj, dir: [p.x, 0, p.z] };
  };
  /* ---------------- input ---------------- */
  const pointers = new Map();
  let downInfo = null, pinch = null, hoverId = -1, lastMove = { x: 0, y: 0, t: 0 }, spaceDown = false;
  function bindInput(cv) {
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      state.fly = null;
      state.lastInteract = performance.now();
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: state.zT, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
        downInfo = null; state.dragging = false;
        return;
      }
      downInfo = { x: e.clientX, y: e.clientY, moved: false, sel: null };
      // paint mode: left button / one finger paints the pixels of your area
      if (state.mode === 'paint' && !spaceDown && (e.pointerType === 'touch' ? pointers.size === 1 : e.button === 0)) {
        const p = G.pick(e.clientX, e.clientY);
        downInfo.paint = true; state.dragging = false;
        if (p) emit('paint', { f: p.f, fi: p.fi, fj: p.fj, dir: p.dir, start: true });
        return;
      }
      // pixel selection: in select mode a plain drag, anywhere a Shift+drag; Space or right button always rotates
      // brush selection: paint the exact pixels you want (Alt erases)
      if (state.mode === 'select' && state.selTool === 'brush' && !spaceDown && !e.shiftKey && (e.pointerType === 'touch' ? pointers.size === 1 : e.button === 0)) {
        const p = G.pick(e.clientX, e.clientY);
        downInfo.brush = true; state.dragging = false;
        if (p) emit('brush', { f: p.f, fi: p.fi, fj: p.fj, dir: p.dir, start: true, erase: e.altKey });
        return;
      }
      const mouseSel = e.pointerType !== 'touch' && e.button === 0 && !spaceDown && (state.mode === 'select' || e.shiftKey);
      const touchSel = e.pointerType === 'touch' && state.mode === 'select' && pointers.size === 1;
      if (mouseSel || touchSel) {
        const p = G.pick(e.clientX, e.clientY);
        const s = G.selection;
        if (p && s && s.rect && state.mode === 'select' && !e.shiftKey) {
          // with a box on the globe: drag inside moves it, drag outside turns the planet
          const u = PP.unfoldDir(s.f, p.dir[0], p.dir[1], p.dir[2]);
          if (u && u.x >= s.i0 && u.x < s.i0 + s.w && u.y >= s.j0 && u.y < s.j0 + s.h) downInfo.move = { f: s.f, ox: u.x - s.i0, oy: u.y - s.j0, w: s.w, h: s.h };
        } else if (p) {
          const u = PP.unfoldDir(p.f, p.dir[0], p.dir[1], p.dir[2]);
          downInfo.sel = { f: p.f, x: u.x, y: u.y, shift: state.mode !== 'select' };
          updateSelectionDrag(u);
        }
      }
      state.dragging = !downInfo.sel && !downInfo.move;
      state.vx = 0; state.vz = 0;
      lastMove = { x: e.clientX, y: e.clientY, t: performance.now() };
      cv.classList.add('is-grabbing');
    });
    cv.addEventListener('pointermove', (e) => {
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        state.zT = Math.min(1, Math.max(0, pinch.z + Math.log(d / pinch.d) * 0.55));
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        panBy(mx - pinch.mx, my - pinch.my); pinch.mx = mx; pinch.my = my;
        return;
      }
      if (downInfo) {
        const dx = e.clientX - lastMove.x, dy = e.clientY - lastMove.y;
        if (Math.abs(e.clientX - downInfo.x) + Math.abs(e.clientY - downInfo.y) > 4) downInfo.moved = true;
        if (downInfo.brush) {
          const p = G.pick(e.clientX, e.clientY);
          if (p) emit('brush', { f: p.f, fi: p.fi, fj: p.fj, dir: p.dir, erase: e.altKey });
        } else if (downInfo.paint) {
          const p = G.pick(e.clientX, e.clientY);
          if (p) emit('paint', { f: p.f, fi: p.fi, fj: p.fj, dir: p.dir });
        } else if (downInfo.sel) {
          updateSelectionDrag(G.unfoldAt(downInfo.sel.f, e.clientX, e.clientY));
        } else if (downInfo.move) {
          const m = downInfo.move, u = G.unfoldAt(m.f, e.clientX, e.clientY);
          if (u && downInfo.moved) G.setSelection({ f: m.f, i0: Math.round(u.x - m.ox), j0: Math.round(u.y - m.oy), w: m.w, h: m.h, rect: true });
        } else if (state.dragging) {
          const now = performance.now(), dt = Math.max(1, now - lastMove.t);
          const [mx, mz] = panBy(dx, dy);
          state.vx = mx / dt * 1000 * 0.9 + state.vx * 0.1; state.vz = mz / dt * 1000 * 0.9 + state.vz * 0.1;
          lastMove.t = now;
        }
        lastMove.x = e.clientX; lastMove.y = e.clientY;
        state.lastInteract = performance.now();
      }
      hover(e.clientX, e.clientY);
    });
    const end = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (!downInfo) return;
      if (performance.now() - lastMove.t > 90) { state.vx = 0; state.vz = 0; }
      if (downInfo.brush) emit('brushEnd');
      else if (downInfo.paint) emit('paintEnd');
      else if (downInfo.sel) emit('selectionEnd', G.selection, downInfo.sel.shift);
      else if (downInfo.move && downInfo.moved) emit('selectionEnd', G.selection, false);
      else if (!downInfo.moved) click(e.clientX, e.clientY);
      downInfo = null; state.dragging = false;
      cv.classList.remove('is-grabbing');
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    cv.addEventListener('pointerleave', () => { if (!downInfo) { setHover(-1); emit('hover', null); } });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      state.zT = Math.min(1, Math.max(0, state.zT - dy * (e.ctrlKey ? 0.006 : 0.0011)));
      state.fly = state.fly && state.fly.keepZoom ? state.fly : null;
      state.lastInteract = performance.now();
    }, { passive: false });
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('dblclick', (e) => {
      const p = G.pick(e.clientX, e.clientY);
      if (p) G.flyTo(p.dir, Math.min(1, state.zT + 0.3));
    });
    window.addEventListener('keyup', (e) => { if (e.code === 'Space') { spaceDown = false; cv.classList.remove('is-pan'); } });
    window.addEventListener('blur', () => { spaceDown = false; cv.classList.remove('is-pan'); });
    window.addEventListener('keydown', (e) => {
      if (/input|textarea|select/i.test(document.activeElement && document.activeElement.tagName)) return;
      if (e.code === 'Space') { spaceDown = true; cv.classList.add('is-pan'); e.preventDefault(); return; }
      if (G.handlesOn() && /^Arrow/.test(e.key)) {
        const s = G.selection, dx = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0, dy = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
        if (e.shiftKey) G.setSelection({ f: s.f, i0: s.i0, j0: s.j0, w: Math.max(1, s.w + dx), h: Math.max(1, s.h + dy), rect: true });
        else G.setSelection({ f: s.f, i0: s.i0 + dx, j0: s.j0 + dy, w: s.w, h: s.h, rect: true });
        state.lastInteract = performance.now(); e.preventDefault();
        return;
      }
      const step = state.layout.H * 0.08;
      let used = true;
      if (e.key === 'ArrowLeft') panBy(step, 0);
      else if (e.key === 'ArrowRight') panBy(-step, 0);
      else if (e.key === 'ArrowUp') panBy(0, step);
      else if (e.key === 'ArrowDown') panBy(0, -step);
      else if (e.key === '+' || e.key === '=') G.zoomBy(0.12);
      else if (e.key === '-' || e.key === '_') G.zoomBy(-0.12);
      else used = false;
      if (used) { state.fly = null; state.lastInteract = performance.now(); e.preventDefault(); }
    });
  }
  // move the map with the pointer: dx, dy in screen pixels → returns the world move
  function panBy(dx, dy) {
    const k = 2 * TANH * G.distance(state.z) / state.layout.H;
    const mx = -dx * k, mz = -dy * k / Math.cos(pitchOf(state.z));
    state.tx += mx; state.tz += mz; clampT();
    return [mx, mz];
  }

  function setHover(id) {
    hoverId = id;
    if (id < 0) { U.uHover.value.set(-1, 0, 0, 0); return; }
    const [f, i, j] = PP.cellFIJ(id);
    U.uHover.value.set(f, i, j, 1);
  }
  function hover(x, y) {
    if (state.dragging && downInfo && downInfo.moved) { setHover(-1); emit('hover', null); return; }
    const p = G.pick(x, y);
    // over a box you can edit: the cursor says what a drag will do
    let cur = '';
    if (G.handlesOn() && !downInfo) {
      const s = G.selection, u = p && PP.unfoldDir(s.f, p.dir[0], p.dir[1], p.dir[2]);
      cur = u && u.x >= s.i0 && u.x < s.i0 + s.w && u.y >= s.j0 && u.y < s.j0 + s.h ? 'move' : 'grab';
    }
    if (renderer.domElement.style.cursor !== cur) renderer.domElement.style.cursor = cur;
    if (!p) { setHover(-1); emit('hover', null); return; }
    setHover(state.mode === 'select' && downInfo && downInfo.sel ? -1 : p.id);
    emit('hover', { id: p.id, x, y, plot: W.plot[p.id], level: W.level[p.id], kind: W.kind[p.id], dir: p.dir, fij: PP.cellFIJ(p.id) });
  }
  function click(x, y) {
    const p = G.pick(x, y);
    if (!p) { emit('click', null); return; }
    emit('click', { id: p.id, plot: W.plot[p.id], dir: p.dir, x, y });
  }

  /* ---------------- selection ----------------
     A selection lives in the unfolded grid of its anchor face (sel.f): i0/j0 may be negative or past N,
     so one box or brush stroke can run across the cube's edges — up to 5/6 of the planet at once. */
  G.selection = null;
  G.MAX_SEL = 3 * N;
  // pointer → continuous unfolded coordinates on anchor A (off the planet: the closest point to the ray)
  G.unfoldAt = function (A, clientX, clientY) {
    const { o, d } = rayLocal(clientX, clientY);
    const t = hitPlane(o, d, 0);
    if (t == null) return null;
    const p = o.clone().addScaledVector(d, t);
    return PP.unfoldDir(A, p.x, 0, p.z);
  };
  const clampU = (v) => Math.max(PP.UMIN, Math.min(PP.UMAX - 1, v));
  function updateSelectionDrag(u) {
    const a = downInfo.sel;
    if (!u) return;
    let i0 = clampU(Math.floor(Math.min(a.x, u.x))), j0 = clampU(Math.floor(Math.min(a.y, u.y)));
    let i1 = clampU(Math.floor(Math.max(a.x, u.x))), j1 = clampU(Math.floor(Math.max(a.y, u.y)));
    G.setSelection({ f: a.f, i0, j0, w: i1 - i0 + 1, h: j1 - j0 + 1, rect: true });
  }
  let maskTex = null;
  G.setSelection = function (sel) {
    G.selection = sel;
    if (!sel) { U.uSelFace.value = -1; emit('selection', null); return; }
    sel.w = Math.max(1, Math.min(G.MAX_SEL, sel.w)); sel.h = Math.max(1, Math.min(G.MAX_SEL, sel.h));
    sel.i0 = Math.max(PP.UMIN, Math.min(PP.UMAX - sel.w, sel.i0)); sel.j0 = Math.max(PP.UMIN, Math.min(PP.UMAX - sel.h, sel.j0));
    // a box is exactly what you drew: if it covers someone's pixels it can't be bought (they show red)
    if (sel.rect) { sel.mask = null; sel.skipped = 0; }
    U.uSelWarn.value = sel.rect ? 1 : 0;
    U.uSelFace.value = sel.f;
    U.uSel.value.set(sel.i0, sel.j0, sel.w, sel.h);
    sel.status = W.rectStatus(sel.f, sel.i0, sel.j0, sel.w, sel.h, sel.mask, sel.edit);
    sel.px = sel.status.count;
    if (sel.mask) {
      if (maskTex && maskTex.image.width === sel.w && maskTex.image.height === sel.h) { maskTex.image.data = sel.mask; maskTex.needsUpdate = true; }
      else {
        if (maskTex) maskTex.dispose();
        maskTex = new THREE.DataTexture(sel.mask, sel.w, sel.h, THREE.RedFormat, THREE.UnsignedByteType);
        maskTex.magFilter = maskTex.minFilter = THREE.NearestFilter; maskTex.generateMipmaps = false;
        maskTex.unpackAlignment = 1; maskTex.needsUpdate = true;
      }
      U.uSelMask.value = maskTex; U.uSelMaskOn.value = 1;
    } else U.uSelMaskOn.value = 0;
    U.uSelColor.value.set(sel.status.ok ? '#7B5CFF' : '#FF4D6D');
    emit('selection', sel);
  };
  // place a w×h box on the pixel in the middle of the view (the view stays where it is)
  G.selectAtCenter = function (w, h) {
    const d = G.centerDir();
    const fc = PP.dirToFace(d[0], d[1], d[2]);
    G.setSelection({ f: fc.f, i0: Math.round(fc.fi - w / 2), j0: Math.round(fc.fj - h / 2), w, h, rect: true });
  };
  // fly so that everything in dirs fits on screen; extent = angular size in radians
  G.fitView = function (dirs, extent) {
    const c = [0, 0, 0];
    dirs.forEach((d) => { c[0] += d[0]; c[2] += d[2]; });
    c[0] /= dirs.length || 1; c[2] /= dirs.length || 1;
    let span = extent || 0;
    dirs.forEach((d) => { span = Math.max(span, 2 * PP.angle(c, d) + (extent || 0)); });
    // the object should fill about 40% of the screen height; a single pixel gets a close, comfortable view
    const D = Math.max(span, 14 * PP.CELL) / (0.8 * TANH);
    const z = Math.log(Math.max(1e-6, D / state.dFar)) / Math.log(D_NEAR / state.dFar);
    G.flyTo(c, Math.max(0, Math.min(0.97, z)));
  };

  /* ---- box handles: resize from the corners and edges, drag inside to move, outside to turn the globe ---- */
  const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  let handleBox = null, handleEls = {}, handleDrag = null;
  function makeHandles(cv) {
    handleBox = document.createElement('div');
    handleBox.className = 'sel-handles';
    HANDLES.forEach((k) => {
      const h = document.createElement('div');
      h.className = 'sel-h sel-h-' + k; h.dataset.h = k; h.hidden = true;
      h.setAttribute('aria-hidden', 'true');
      h.addEventListener('pointerdown', (e) => {
        const s = G.selection; if (!s) return;
        e.preventDefault(); e.stopPropagation();
        h.setPointerCapture(e.pointerId);
        handleDrag = { k, x0: s.i0, y0: s.j0, x1: s.i0 + s.w, y1: s.j0 + s.h, f: s.f };
        state.fly = null; state.lastInteract = performance.now();
        document.body.classList.add('is-resizing');
      });
      h.addEventListener('pointermove', (e) => {
        if (!handleDrag) return;
        const u = G.unfoldAt(handleDrag.f, e.clientX, e.clientY);
        if (!u) return;
        const D = handleDrag, gx = Math.round(clampU(u.x)), gy = Math.round(clampU(u.y));
        if (D.k.includes('w')) D.x0 = Math.min(gx, D.x1 - 1);
        if (D.k.includes('e')) D.x1 = Math.max(gx, D.x0 + 1);
        if (D.k.includes('s')) D.y0 = Math.min(gy, D.y1 - 1); // the face's j axis points "up" (north on the side faces)
        if (D.k.includes('n')) D.y1 = Math.max(gy, D.y0 + 1);
        G.setSelection({ f: D.f, i0: D.x0, j0: D.y0, w: Math.min(G.MAX_SEL, D.x1 - D.x0), h: Math.min(G.MAX_SEL, D.y1 - D.y0), rect: true });
        state.lastInteract = performance.now();
      });
      const end = () => { if (!handleDrag) return; handleDrag = null; document.body.classList.remove('is-resizing'); emit('selectionEnd', G.selection, false); };
      h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end);
      handleBox.appendChild(h);
      handleEls[k] = h;
    });
    sizeTag = document.createElement('div');
    sizeTag.className = 'sel-size'; sizeTag.hidden = true;
    handleBox.appendChild(sizeTag);
    cv.parentElement.appendChild(handleBox);
  }
  let sizeTag = null, sizeKey = '';
  G.handlesOn = () => state.mode === 'select' && state.selTool === 'rect' && !!G.selection && !!G.selection.rect;
  const hv = new THREE.Vector3(), hn = new THREE.Vector3(), hc = new THREE.Vector3(), hd = [0, 0, 0];
  function screenOf(A, X, Y) {
    if (!PP.unfoldToDir(A, X, Y, hd)) return null;
    const id = PP.dirToCell(hd[0], 0, hd[2]);
    const R = PP.radiusForLevel(W.level[id]) + 0.0005;
    hv.set(hd[0], R, hd[2]);
    hv.project(camera);
    if (hv.z > 1) return null;
    return [(hv.x + 1) / 2 * state.layout.W, (1 - hv.y) / 2 * state.layout.H];
  }
  // the part of the screen where the globe is actually visible (right of the panel, under the header)
  let stageAt = 0; const stage = { l: 0, t: 0, r: 0, b: 0 };
  function stageRect() {
    const now = performance.now();
    if (now - stageAt < 250) return stage;
    stageAt = now;
    stage.l = 0; stage.t = 0; stage.r = innerWidth; stage.b = innerHeight;
    const hdr = document.querySelector('.topbar, header');
    if (hdr) stage.t = Math.max(stage.t, hdr.getBoundingClientRect().bottom);
    for (const el of document.querySelectorAll('.rail, #panel.open')) {
      const r = el.getBoundingClientRect();
      if (r.width && r.height > innerHeight * 0.5 && r.left < innerWidth * 0.5 && r.right < innerWidth * 0.7) stage.l = Math.max(stage.l, r.right);
    }
    return stage;
  }
  function updateHandles() {
    if (!handleBox) return;
    const on = G.handlesOn();
    handleBox.classList.toggle('on', on);
    if (!on) { sizeKey = ''; return; }
    const s = G.selection, x0 = s.i0, y0 = s.j0, x1 = s.i0 + s.w, y1 = s.j0 + s.h;
    const pts = {};
    // corners where they exist on the planet; edges at the middle of their visible stretch
    pts.sw = screenOf(s.f, x0, y0); pts.se = screenOf(s.f, x1, y0); pts.nw = screenOf(s.f, x0, y1); pts.ne = screenOf(s.f, x1, y1);
    const edge = (ax, ay, bx, by) => {
      const vis = [];
      for (let k = 1; k < 24; k++) { const t = k / 24, q = screenOf(s.f, ax + (bx - ax) * t, ay + (by - ay) * t); if (q) vis.push(q); }
      return vis.length ? vis[vis.length >> 1] : null;
    };
    pts.s = edge(x0, y0, x1, y0); pts.n = edge(x0, y1, x1, y1); pts.w = edge(x0, y0, x0, y1); pts.e = edge(x1, y0, x1, y1);
    // too small on screen: keep only the corners so the handles don't pile up
    const small = pts.sw && pts.ne && Math.hypot(pts.sw[0] - pts.ne[0], pts.sw[1] - pts.ne[1]) < 70;
    const st = stageRect();
    for (const k of HANDLES) { const q = pts[k]; if (q && (q[0] < st.l + 6 || q[0] > st.r - 6 || q[1] < st.t + 6 || q[1] > st.b - 6)) pts[k] = null; }
    for (const k of HANDLES) {
      const q = pts[k], el = handleEls[k];
      const show = !!q && !(small && k.length === 1);
      if (el.hidden !== !show) el.hidden = !show;
      if (show) el.style.transform = `translate(${q[0].toFixed(1)}px, ${q[1].toFixed(1)}px)`;
    }
    // live size above the box: the highest visible handle
    let top = null;
    for (const k of HANDLES) { const q = pts[k]; if (q && (!top || q[1] < top[1])) top = q; }
    sizeTag.hidden = !top;
    if (top) {
      const key = `${s.w}|${s.h}|${s.px}`;
      if (key !== sizeKey) { sizeKey = key; sizeTag.innerHTML = `<b>${s.w} × ${s.h}</b> · ${PP.fmt(s.px)} px`; }
      // keep the badge fully on screen, whatever part of the box is visible
      const bw = sizeTag.offsetWidth || 150, bh = sizeTag.offsetHeight || 26;
      const x = Math.min(st.r - bw / 2 - 10, Math.max(st.l + bw / 2 + 10, top[0])), y = Math.min(st.b - 10, Math.max(st.t + bh + 10, top[1] - 16));
      sizeTag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
    }
  }
  let selTex = null;
  G.setSelectionImage = function (canvas) {
    if (selTex) { selTex.dispose(); selTex = null; }
    if (!canvas) { U.uSelTexOn.value = 0; return; }
    selTex = new THREE.CanvasTexture(canvas);
    selTex.colorSpace = THREE.SRGBColorSpace;
    selTex.magFilter = THREE.NearestFilter; selTex.minFilter = THREE.NearestFilter; selTex.generateMipmaps = false;
    U.uSelTex.value = selTex; U.uSelTexOn.value = 1;
  };
  G.setMode = function (m) {
    state.mode = m;
    renderer.domElement.classList.toggle('is-select', m === 'select');
    renderer.domElement.classList.toggle('is-paint', m === 'paint');
  };
  G.updateSelectionImage = function () { if (selTex) selTex.needsUpdate = true; };

  /* ---------------- commits (purchases) ---------------- */
  G.refreshPlot = function (plot) {
    const keys = new Set();
    for (let j = plot.j0 - 1; j <= plot.j0 + plot.h; j++) for (let i = plot.i0 - 1; i <= plot.i0 + plot.w; i++) {
      if (i < 0 || j < 0 || i >= N || j >= N) {
        // neighbour on another face
        const ci = Math.max(0, Math.min(N - 1, i)), cj = Math.max(0, Math.min(N - 1, j));
        const id = PP.cellId(plot.f, ci, cj);
        for (let e = 0; e < 4; e++) keys.add(W.chunkOf(W.nb(id, e)));
        continue;
      }
      keys.add(W.chunkOf(PP.cellId(plot.f, i, j)));
    }
    keys.forEach((k) => { const m = chunks[k]; m.geometry.dispose(); m.geometry = W.buildChunk(k); });
    dataTex.needsUpdate = true;
    buildDecorations([...keys]);
    shadowDirty = 3;
  };

  /* ---------------- camera moves ---------------- */
  G.centerDir = () => [state.tx, 0, state.tz];
  G.flyTo = function (dir, zoom, opts) {
    const dist = Math.hypot(dir[0] - state.tx, dir[2] - state.tz);
    state.fly = { x0: state.tx, z0w: state.tz, zz0: state.zT, x1: dir[0], z1w: dir[2], zz1: zoom == null ? state.zT : zoom, t: 0, dur: (opts && opts.dur) || 1.6, dist };
    state.vx = state.vz = 0;
    state.lastInteract = performance.now();
  };
  G.zoomBy = (d) => { state.zT = Math.min(1, Math.max(0, state.zT + d)); state.lastInteract = performance.now(); };
  G.zoomTo = (z) => { state.zT = Math.min(1, Math.max(0, z)); };
  G.resetView = function () { G.flyTo([0, 0, 0], 0, { dur: 1.4 }); };
  G.setAutoSpin = (on) => { state.autoSpin = on; };
  G.setLayer = function (name, on) {
    state.layers[name] = on;
    if (name === 'grid') U.uGrid.value = on ? 1 : 0;
    if (name === 'clouds') cloudsGroup.visible = on;
    if (name === 'logos') U.uLogoGlow.value = on ? 0.16 : 0;
  };
  G.ping = function (dir, color) {
    const r = ringPool.find((x) => x.t >= 1) || ringPool[0];
    const R = PP.radiusForLevel(W.level[PP.dirToCell(dir[0], 0, dir[2])]) + 0.0015;
    r.mesh.position.set(dir[0], R, dir[2]);
    r.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0));
    r.mesh.material.uniforms.uColor.value.set(color || '#7B5CFF');
    r.t = 0; r.mesh.visible = true;
  };
  G.setTheme = function (dark) {
    hemi.groundColor.set(dark ? '#7f8fb8' : '#9fb2d9');
  };

  /* ---------------- main loop ---------------- */
  let last = 0, lastEmitZ = -1, lastLocT = 0, shadowDirty = 3, frameNo = 0;
  const prevView = { yaw: 0, tilt: 0, z: -1, cx: 0, cy: 0 };
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  function loop(now) {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    U.uTime.value = now / 1000;

    if (state.fly) {
      const f = state.fly;
      f.t = Math.min(1, f.t + dt / f.dur);
      const e = easeInOut(f.t);
      state.tx = f.x0 + (f.x1 - f.x0) * e;
      state.tz = f.z0w + (f.z1w - f.z0w) * e;
      // zoom out a little in the middle of long flights (cinematic arc)
      const arc = Math.sin(Math.PI * e) * Math.min(0.3, f.dist * 0.18) * (f.zz0 > 0.2 ? 1 : 0);
      state.zT = f.zz0 + (f.zz1 - f.zz0) * e - arc;
      if (f.t >= 1) state.fly = null;
    } else if (!state.dragging) {
      state.tx += state.vx * dt; state.tz += state.vz * dt; clampT();
      const damp = Math.exp(-dt * 3.2);
      state.vx *= damp; state.vz *= damp;
    }
    state.z += (state.zT - state.z) * (1 - Math.exp(-dt * (state.fly ? 30 : 9)));
    if (Math.abs(state.zT - state.z) < 1e-4) state.z = state.zT;
    easeLayout(0);
    clampT();

    if (cloudsGroup) {
      cloudsGroup.position.x = Math.sin(now / 1000 * 0.012) * 0.25;
      // clouds drift past only at a middle zoom: never blocks over the whole map, never in your face up close
      const cz = smooth(0.1, 0.22, state.z) * (1 - smooth(0.3, 0.45, state.z));
      cloudMat.opacity = 0.96 * cz;
      cloudsGroup.visible = state.layers.clouds && cz > 0.02;
    }
    for (const r of ringPool) {
      if (r.t >= 1) continue;
      r.t = Math.min(1, r.t + dt / r.dur);
      const D = G.distance(state.z);
      const s = Math.max(0.006, D * 0.1);
      r.mesh.scale.setScalar(s * (0.3 + r.t * 0.9));
      r.mesh.material.uniforms.uT.value = r.t;
      if (r.t >= 1) r.mesh.visible = false;
    }

    easeLayout(dt);
    updateCamera();
    globe.updateMatrixWorld();
    updateSun();
    cull();
    // shadows: re-render the shadow map every frame while the view moves noticeably,
    // a few times a second for slow auto-spin / drifting clouds, never when nothing changes
    frameNo++;
    const L = state.layout;
    const pxPerUnit = L.H / (2 * TANH * G.distance(state.z));
    const moved = (Math.abs(state.tx - prevView.yaw) + Math.abs(state.tz - prevView.tilt)) * pxPerUnit
      + Math.abs(state.z - prevView.z) * 400 + Math.abs(L.cx - prevView.cx) + Math.abs(L.cy - prevView.cy);
    prevView.yaw = state.tx; prevView.tilt = state.tz; prevView.z = state.z; prevView.cx = L.cx; prevView.cy = L.cy;
    const cloudsOn = cloudsGroup && cloudsGroup.visible;
    if (moved > 0.6 || shadowDirty > 0 || (moved > 0.02 && frameNo % 2 === 0) || (cloudsOn && frameNo % 8 === 0)) {
      renderer.shadowMap.needsUpdate = true;
      if (shadowDirty > 0) shadowDirty--;
    }
    // Drawing: full frame rate while anything changes; when the view is still only the gentle water
    // shimmer moves, so it is redrawn ~24×/s (12×/s on weak devices) — looks the same, far less work.
    const ringsOn = ringPool.some((r) => r.t < 1);
    const active = moved > 0.01 || state.fly || state.dragging || ringsOn || cloudsOn || shadowDirty > 0 || now - lastInput < 600;
    if (moved > 0.01 || state.dragging || state.fly) lastMotion = now;
    const resized = G.perf.lowEnd && setDpr(now - lastMotion < 220 ? Math.max(1, FULL_DPR * 0.67) : FULL_DPR);
    if (active || resized || now - lastDraw >= (G.perf.lowEnd ? 80 : 40)) {
      // confirm the device class from the real frame rate while moving
      if (active && lastDraw) {
        const ft = now - lastDraw;
        if (ft < 250) G.perf.fps += (1000 / ft - G.perf.fps) * 0.05;
        if (!G.perf.lowEnd && G.perf.fps < 30 && frameNo > 240) { G.perf.lowEnd = true; document.body.classList.add('low-fx'); }
      }
      lastDraw = now; G.perf.draws++;
      renderer.render(scene, camera);
    }
    updateHandles();

    if (Math.abs(state.z - lastEmitZ) > 0.001) { lastEmitZ = state.z; emit('zoom', state.z); }
    if (now - lastLocT > 250) { lastLocT = now; emit('location', G.centerDir()); }
  }
})(window.PP);
