'use strict';

/*
  Bartlett map for the Driver Portal.

  Adapted from the "Bartlett street map" artifact: the same terrain tiles
  (/map/t/{zoom}/{x}_{y}.png) and the same street, road and place data
  (/map/bartlett.json), drawn on a canvas. On top of that it draws a bus route:
  the start or finish lot, numbered stops, and a line joining them in order.

  Coordinates are Rigs of Rods metres, used as they are: x is RoR x (growing to the
  right) and y is RoR z (growing downwards), so a spot reads the same in the game,
  on the map and in the saved routes. The map is oriented like the in-game map.

  Usage:
    const data = await NQMap.load();
    const map = NQMap.create(element, data, { route, wheel: 'ctrl', onStopClick(i) {} });
    map.setRoute(route); map.focusStop(i); map.focusPoint(x, y); map.home(); map.destroy();

  A route is { stops: [{ x, y, label, kind: 'stop' | 'school', name, title }], start, end, path }
  where start and end are optional { x, y, name, title } points (the bus lot) and path is
  an optional [[x, y], ...] line along the streets (from NQRoads). Without a path the stops
  are joined with straight dashed lines.

  Several routes at once (the route overlap page): map.setLayers([{ color, paths, stops, lots }])
  where paths is [{ pts: [[x, y], ...], dash }] (dash for driving to school or the lot), stops is
  [{ x, y, kind, title }] and lots is [{ x, y, title }]. map.setMarks([{ pts, title }]) draws
  red bands along shared stretches (or a red ring for a single point); map.fitTo(pts) shows them.

  One spot on its own (where a trip goes): pass { spot: true } with a route of one stop. The map
  opens close in on it, and the home button shows the whole map.

  Editing (the admin route editor): pass { editable: true, onMapClick(x, y), onStopMove(i, x, y) }.
  Stop markers can then be dragged, and a tap on the map reports where it landed.
  NQMap.describe(data, x, y) names a spot: a place, a street corner or a street.
  NQMap.corner(data, x, y) finds the street corner near a spot, to snap a new stop onto it.
  NQMap.streetAt(data, x, y) is the named street at a spot, and NQMap.placeAt(data, x, y) the
  place (school, estates, transportation office...) whose sign is near it; null when there is none.
  data.places lists the places once each as { name, x, y, kind }.
  NQMap.houseAt(data, x, y) is the numbered house at a spot, NQMap.findHouses(data, '10 Kendall Rd')
  the houses an address could mean, and NQMap.curb(data, house) the spot on its street out front.

  House numbers come with the street data (each street's "h": number, x, z, one house after
  another). They show close in, and pointing at a house or tapping it gives its address.
*/

window.NQMap = (() => {
  const KMAX = 4; // the sharpest tiles are 2 pixels per metre
  // House numbers show from this many pixels per metre. A route fitted to the map stops at 1.2,
  // so they stay off whole-route views and printed route sheets, and show around a chosen stop.
  const KHOME = 1.25;
  const HOUSE = 11; // metres from a house's middle that still count as pointing at it
  const FF = '"Barlow Semi Condensed", "Arial Narrow", "Segoe UI", system-ui, sans-serif';
  const F = {
    minor: `500 13px ${FF}`, major: `600 13.5px ${FF}`, plate: `600 14px ${FF}`, place: `600 13px ${FF}`,
    area: `italic 500 21px ${FF}`, town: `italic 500 12.5px ${FF}`, shield: `700 12px ${FF}`, stop: `700 13.5px ${FF}`,
    home: `600 12px ${FF}`,
  };
  const C = {
    ground: '#ebeae2', halo: '#ffffffee', minor: '#353b30', major: '#3a3320', place: '#22281e', area: '#5b6150', town: '#6b6355', home: '#7a3b12',
    mnCase: '#bfb8ac', mjCase: '#cfab55', mnFill: '#ffffff', mjFill: '#ffe8a3',
  };
  const KIND = { school: ['#8a3d7a', 'School'], transport: ['#1f5fa8', 'Transport'], nature: ['#2e8b57', 'Nature'], homes: ['#b5541c', 'Homes'], other: ['#6b6b6b', 'Place'] };
  // the transportation office is the bus lot, not a school, though its name says Schools
  const kindOf = (n) => (/transport|\bbus\b|depot/i.test(n) ? 'transport' : /school/i.test(n) ? 'school' : /preserve|park|nature|forest/i.test(n) ? 'nature'
    : /estates|apartments|cooperative|village|homes|manor/i.test(n) ? 'homes' : 'other');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tiles = new Map();
  const live = new Set();
  let dataPromise = null;
  // Tiles are cached by browsers for a day; their URLs carry the tile fingerprint that
  // tools\stamp-tiles.ps1 writes to tiles.json, so updated tiles load straight away.
  let tileVersion = '';

  function load() {
    if (!dataPromise) {
      const stamp = fetch('/map/tiles.json')
        .then((r) => (r.ok ? r.json() : {}))
        .then((info) => { tileVersion = info.tiles ? '?v=' + encodeURIComponent(info.tiles) : ''; })
        .catch(() => {});
      dataPromise = Promise.all([fetch('/map/bartlett.json'), stamp]).then(async ([r]) => {
        if (!r.ok) throw new Error('Could not load the map.');
        const D = await r.json();
        // places in the portal's own terms: spots are every sign, places one entry per name
        D.spots = D.places.map((p) => ({ name: p.n, x: p.x, y: p.z }));
        D.places = [];
        for (const s of D.spots) if (!D.places.some((q) => q.name === s.name)) D.places.push({ ...s, kind: kindOf(s.name) });
        return D;
      });
      dataPromise.catch(() => { dataPromise = null; });
    }
    return dataPromise;
  }

  function tile(z, x, y) {
    const key = z + '/' + x + '_' + y;
    let im = tiles.get(key);
    if (!im) {
      im = new Image();
      im.decoding = 'async';
      im.onload = () => { for (const m of live) m.req(); };
      im.src = '/map/t/' + key + '.png' + tileVersion;
      tiles.set(key, im);
    }
    return im;
  }

  const ror = (x, y) => `RoR x ${Math.round(x)}, z ${Math.round(y)}`;
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const upright = (a) => a > -1.6755 && a <= 1.4661; // reads left to right; vertical text reads upwards
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- the street data, prepared once per map file ---------- */

  const PREP = new WeakMap();
  const SC = 60; // street segments are filed in 60 m cells

  function mkLine(a) {
    const n = a.length / 2, x = new Float64Array(n), z = new Float64Array(n), c = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      x[i] = a[2 * i]; z[i] = a[2 * i + 1];
      if (i) c[i] = c[i - 1] + Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]);
    }
    return { x, z, c, n, len: c[n - 1] };
  }

  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
    return Math.hypot(ax + t * dx - px, ay + t * dy - py);
  }

  function prep(D) {
    let P = PREP.get(D);
    if (P) return P;
    const ST = D.streets.map((s) => {
      const lines = s.p.map(mkLine).filter((L) => L.n > 1);
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (const L of lines) {
        for (let j = 0; j < L.n; j++) {
          a = Math.min(a, L.x[j]); b = Math.min(b, L.z[j]); c = Math.max(c, L.x[j]); d = Math.max(d, L.z[j]);
        }
      }
      return { name: s.n, major: !!s.m, w: s.w, len: s.l, lines, bb: [a, b, c, d] };
    });
    const SEG = new Map();
    for (const s of ST) {
      for (const L of s.lines) {
        for (let j = 0; j + 1 < L.n; j++) {
          const gx0 = Math.floor(Math.min(L.x[j], L.x[j + 1]) / SC), gx1 = Math.floor(Math.max(L.x[j], L.x[j + 1]) / SC);
          const gy0 = Math.floor(Math.min(L.z[j], L.z[j + 1]) / SC), gy1 = Math.floor(Math.max(L.z[j], L.z[j + 1]) / SC);
          for (let gy = gy0; gy <= gy1; gy++) {
            for (let gx = gx0; gx <= gx1; gx++) {
              const key = gx * 100000 + gy;
              let l = SEG.get(key);
              if (!l) SEG.set(key, (l = []));
              l.push([s, L, j]);
            }
          }
        }
      }
    }
    const PL = D.places;
    // every road's centreline, for views too far out for the tiles to show them
    const RD = { mn: new Path2D(), mj: new Path2D() };
    for (const r of D.roads) {
      const p = r[1] ? RD.mj : RD.mn;
      p.moveTo(r[2], r[3]);
      for (let i = 4; i < r.length; i += 2) p.lineTo(r[i], r[i + 1]);
    }
    const HM = [];
    for (const s of D.streets) {
      const h = s.h || [];
      for (let i = 0; i + 2 < h.length; i += 3) HM.push({ no: String(h[i]), x: h[i + 1], y: h[i + 2], street: s.n });
    }
    P = {
      ST, SEG, PL, RD, HM, CN: null,
      BY: new Map(ST.map((s) => [s.name, s])),
      ORDER: ST.slice().sort((p, q) => (q.major - p.major) || (q.len - p.len)),
      UNP: D.unplaced.map((u) => ({ name: u.n, x: u.x, y: u.z, ang: u.a * Math.PI / 180 })),
    };
    PREP.set(D, P);
    return P;
  }

  function eachSeg(P, x, y, r, fn) {
    for (let gy = Math.floor((y - r) / SC); gy <= Math.floor((y + r) / SC); gy++) {
      for (let gx = Math.floor((x - r) / SC); gx <= Math.floor((x + r) / SC); gx++) {
        const l = P.SEG.get(gx * 100000 + gy);
        if (l) for (const e of l) fn(e[0], e[1], e[2]);
      }
    }
  }

  // The named street whose edge is nearest a spot, within tol metres of its edge.
  function streetNear(P, x, y, tol) {
    let best = null, bd = Infinity;
    eachSeg(P, x, y, tol + 13, (s, L, j) => {
      const d = segDist(x, y, L.x[j], L.z[j], L.x[j + 1], L.z[j + 1]) - s.w / 2;
      if (d <= tol && d < bd) { bd = d; best = s; }
    });
    return best;
  }

  function distTo(s, x, y) {
    let d = Infinity;
    for (const L of s.lines) for (let j = 0; j + 1 < L.n; j++) d = Math.min(d, segDist(x, y, L.x[j], L.z[j], L.x[j + 1], L.z[j + 1]));
    return d;
  }

  // Street corners: where two named streets cross, or where one ends against another.
  // Streets meeting end to end in a nearly straight line are a change of name, not a corner.
  function corners(P) {
    if (P.CN) return P.CN;
    const CN = [];
    const put = (a, b, x, y) => {
      if (a === b) return;
      for (const c of CN) if (Math.abs(c.x - x) < 25 && Math.abs(c.y - y) < 25 && ((c.a === a && c.b === b) || (c.a === b && c.b === a))) return;
      CN.push({ a, b, x, y });
    };
    for (const list of P.SEG.values()) {
      for (let i = 0; i < list.length; i++) {
        const [s, L, j] = list[i];
        const ax = L.x[j], ay = L.z[j], rx = L.x[j + 1] - ax, ry = L.z[j + 1] - ay;
        for (let m = i + 1; m < list.length; m++) {
          const [o, M, q] = list[m];
          if (o === s) continue;
          const cx = M.x[q], cy = M.z[q], qx = M.x[q + 1] - cx, qy = M.z[q + 1] - cy;
          const den = rx * qy - ry * qx;
          if (Math.abs(den) < 0.5 * Math.hypot(rx, ry) * Math.hypot(qx, qy)) continue;
          const t = ((cx - ax) * qy - (cy - ay) * qx) / den, u = ((cx - ax) * ry - (cy - ay) * rx) / den;
          if (t >= 0 && t <= 1 && u >= 0 && u <= 1) put(s.name, o.name, ax + t * rx, ay + t * ry);
        }
      }
    }
    for (const s of P.ST) {
      for (const L of s.lines) {
        for (const end of [0, L.n - 1]) {
          const ex = L.x[end], ey = L.z[end], nb = end ? end - 1 : 1;
          const dx = ex - L.x[nb], dy = ey - L.z[nb], dl = Math.hypot(dx, dy) || 1;
          let best = null, bd = Infinity;
          eachSeg(P, ex, ey, 20, (o, M, q) => {
            if (o === s) return;
            const ax = M.x[q], ay = M.z[q], vx = M.x[q + 1] - ax, vy = M.z[q + 1] - ay, vl = Math.hypot(vx, vy) || 1;
            if (Math.abs(dx * vy - dy * vx) / (dl * vl) < 0.5) return;
            const t = Math.max(0, Math.min(1, ((ex - ax) * vx + (ey - ay) * vy) / (vl * vl)));
            const px = ax + t * vx, py = ay + t * vy, d = Math.hypot(px - ex, py - ey);
            if (d <= Math.max(s.w, o.w) / 2 + 6 && d < bd) { bd = d; best = [o, px, py]; }
          });
          if (best) put(s.name, best[0].name, best[1], best[2]);
        }
      }
    }
    return (P.CN = CN);
  }

  /* ---------- the map ---------- */

  function create(box, D, opts = {}) {
    const P = prep(D);
    const X0 = D.x0, Y0 = D.z0, X1 = D.x0 + D.w, Y1 = D.z0 + D.h;
    const LV = D.levels, T = D.tile, HAS = D.tiles.map((a) => new Set(a));
    box.classList.add('nqmap');
    box.innerHTML = `
      <canvas tabindex="0" role="img" aria-label="Map of ${esc(D.name.split(',')[0])}"></canvas>
      <div class="nqmap-ctl">
        <button type="button" data-z="in" aria-label="Zoom in">+</button>
        <button type="button" data-z="out" aria-label="Zoom out">−</button>
        <button type="button" data-z="home" class="nqmap-home"></button>
      </div>
      <div class="nqmap-coord" aria-hidden="true">Point at the map for RoR coordinates</div>
      <div class="nqmap-tip" hidden></div>
      <div class="nqmap-hint" hidden><span>Hold Ctrl and scroll to zoom the map</span></div>`;
    const cv = box.querySelector('canvas');
    const ctx = cv.getContext('2d');
    const tip = box.querySelector('.nqmap-tip');
    const coord = box.querySelector('.nqmap-coord');
    const hint = box.querySelector('.nqmap-hint');
    const homeBtn = box.querySelector('.nqmap-home');
    const overlays = [box.querySelector('.nqmap-ctl'), coord];

    let vw = 1, vh = 1, dpr = 1, k = 0.05, kmin = 0.01;
    let cx = (X0 + X1) / 2, cy = (Y0 + Y1) / 2;
    let raf = 0, hl = null, route = null, active = -1, sized = false, hintTimer = 0;
    let layers = [], marks = []; // several routes at once, and the stretches they share
    let dragging = -1; // stop being dragged in the editor
    let touched = false; // the viewer has moved the map themselves

    const sx = (x) => (x - cx) * k + vw / 2;
    const sy = (y) => (y - cy) * k + vh / 2;
    const wx = (px) => (px - vw / 2) / k + cx;
    const wy = (py) => (py - vh / 2) / k + cy;
    const req = () => { if (!raf) raf = requestAnimationFrame(draw); };
    const clampView = () => {
      k = Math.min(KMAX, Math.max(kmin, k));
      cx = Math.min(X1, Math.max(X0, cx));
      cy = Math.min(Y1, Math.max(Y0, cy));
    };

    /* ---------- terrain tiles, and roads drawn from their centrelines far out ---------- */

    function drawLevel(z) {
      const s = LV[z], m = T / s;
      const tx0 = Math.max(0, Math.floor((wx(0) - X0) / m)), tx1 = Math.floor((wx(vw) - X0) / m);
      const ty0 = Math.max(0, Math.floor((wy(0) - Y0) / m)), ty1 = Math.floor((wy(vh) - Y0) / m);
      for (let ty = ty0; ty <= ty1; ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          if (!HAS[z].has(tx + '_' + ty)) continue;
          const im = tile(z, tx, ty);
          if (!im.complete || !im.naturalWidth) continue;
          const a = Math.round(sx(X0 + tx * m) * dpr), b = Math.round(sy(Y0 + ty * m) * dpr);
          const c = Math.round(sx(X0 + tx * m + im.naturalWidth / s) * dpr), d = Math.round(sy(Y0 + ty * m + im.naturalHeight / s) * dpr);
          ctx.drawImage(im, a, b, c - a, d - b);
        }
      }
    }

    function drawRoads() {
      // far out the tiles lose the narrower roads, so every road is drawn from its centreline
      if (k >= 0.5) return;
      ctx.save();
      ctx.setTransform(k * dpr, 0, 0, k * dpr, (vw / 2 - cx * k) * dpr, (vh / 2 - cy * k) * dpr);
      ctx.globalAlpha = Math.min(1, (0.5 - k) / 0.15);
      ctx.lineCap = ctx.lineJoin = 'round';
      const mn = Math.max(8, 1.6 / k), mj = Math.max(12, 2.8 / k), cs = 1.3 / k;
      ctx.strokeStyle = C.mnCase; ctx.lineWidth = mn + cs; ctx.stroke(P.RD.mn);
      ctx.strokeStyle = C.mjCase; ctx.lineWidth = mj + cs; ctx.stroke(P.RD.mj);
      ctx.strokeStyle = C.mnFill; ctx.lineWidth = mn; ctx.stroke(P.RD.mn);
      ctx.strokeStyle = C.mjFill; ctx.lineWidth = mj; ctx.stroke(P.RD.mj);
      ctx.restore();
    }

    /* ---------- labels (placed on a screen grid so they never overlap) ---------- */

    const G = 40;
    let grid = new Map();
    function cells(r, f) {
      const x0 = Math.floor(r[0] / G), x1 = Math.floor(r[2] / G), y0 = Math.floor(r[1] / G), y1 = Math.floor(r[3] / G);
      for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) if (f((gx + 500) * 4000 + gy + 500)) return true;
      return false;
    }
    const hits = (r) => cells(r, (key) => {
      const l = grid.get(key);
      if (l) for (const b of l) if (r[0] < b[2] && r[2] > b[0] && r[1] < b[3] && r[3] > b[1]) return true;
      return false;
    });
    const free = (rs) => !rs.some(hits);
    const add = (rs) => { for (const r of rs) cells(r, (key) => { let l = grid.get(key); if (!l) grid.set(key, (l = [])); l.push(r); return false; }); };
    const inView = (r, m = 2) => r[0] > m && r[1] > m && r[2] < vw - m && r[3] < vh - m;
    const onScreen = (x, y, m = 0) => x > -m && x < vw + m && y > -m && y < vh + m;

    function text(t, x, y, o) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(o.ang || 0);
      ctx.font = o.font;
      ctx.textAlign = o.align || 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = o.halo || 4;
      ctx.strokeStyle = o.haloc || C.halo;
      ctx.strokeText(t, 0, 0);
      ctx.fillStyle = o.color;
      ctx.fillText(t, 0, 0);
      ctx.restore();
    }

    function label(t, x, y, o) {
      // a straight label; o.align 'left' starts at x, 'right' ends at x
      ctx.font = o.font;
      const w = ctx.measureText(t).width, h = o.h || 16;
      const r = o.align === 'left' ? [x - 2, y - h / 2, x + w + 2, y + h / 2]
        : o.align === 'right' ? [x - w - 2, y - h / 2, x + 2, y + h / 2] : [x - w / 2 - 2, y - h / 2, x + w / 2 + 2, y + h / 2];
      const rs = [r, ...(o.with || [])];
      if (!inView(r) || !free(rs)) return false;
      add(rs);
      if (o.before) o.before();
      text(t, x, y, o);
      return true;
    }

    // labels along the streets
    function at(L, s) {
      s = Math.max(0, Math.min(L.len, s));
      let lo = 0, hi = L.n - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L.c[m] <= s) lo = m; else hi = m; }
      const seg = L.c[hi] - L.c[lo], f = seg > 1e-9 ? (s - L.c[lo]) / seg : 0;
      return [L.x[lo] + f * (L.x[hi] - L.x[lo]), L.z[lo] + f * (L.z[hi] - L.z[lo])];
    }
    function dirAt(L, s, h) { const p = at(L, s - h), q = at(L, s + h); return Math.atan2(q[1] - p[1], q[0] - p[0]); }
    function fitAlong(L, s0, tw, h, maxDev) {
      // room for tw px of text centred at s0 metres along the street, which must not bend too much under it
      const half = tw / 2 / k;
      if (s0 - half < 0 || s0 + half > L.len) return null;
      const p0 = at(L, s0 - half), p1 = at(L, s0 + half);
      const chord = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
      const nS = Math.max(2, Math.ceil(tw / 10));
      let dev = 0, last = null;
      for (let i = 0; i <= nS; i++) {
        const a = dirAt(L, s0 - half + 2 * half * i / nS, 4 / k);
        dev = Math.max(dev, Math.abs(wrap(a - chord)));
        if (last !== null && Math.abs(wrap(a - last)) > 0.45) return null;
        last = a;
      }
      if (dev > maxDev) return null;
      const bx = [], n = Math.max(1, Math.ceil(tw / (h * 0.8)));
      for (let i = 0; i <= n; i++) {
        const p = at(L, s0 + (-tw / 2 + tw * i / n) / k), X = sx(p[0]), Y = sy(p[1]);
        bx.push([X - h / 2, Y - h / 2, X + h / 2, Y + h / 2]);
      }
      if (!bx.every((b) => inView(b)) || !free(bx)) return null;
      return { chord, rev: !upright(chord), dev, boxes: bx };
    }
    function drawAlong(L, s0, t, o, f) {
      const pc = at(L, s0);
      if (f.dev < 0.07) { text(t, sx(pc[0]), sy(pc[1]), { ...o, ang: f.rev ? f.chord + Math.PI : f.chord }); return; }
      // a curved street: letter by letter
      ctx.save();
      ctx.font = o.font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
      const ch = [...t], ws = ch.map((c) => ctx.measureText(c).width), tw = ctx.measureText(t).width;
      const sc = tw / ws.reduce((a, b) => a + b, 0);
      const pos = [];
      let acc = -tw / 2;
      for (let i = 0; i < ch.length; i++) {
        const d = acc + ws[i] * sc / 2;
        acc += ws[i] * sc;
        const s = s0 + (f.rev ? -d : d) / k, p = at(L, s);
        pos.push([sx(p[0]), sy(p[1]), dirAt(L, s, 6 / k) + (f.rev ? Math.PI : 0)]);
      }
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < ch.length; i++) {
          const [X, Y, a] = pos[i];
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.translate(X, Y); ctx.rotate(a);
          if (pass === 0) { ctx.lineWidth = o.halo || 4; ctx.strokeStyle = o.haloc || C.halo; ctx.strokeText(ch[i], 0, 0); }
          else { ctx.fillStyle = o.color; ctx.fillText(ch[i], 0, 0); }
        }
      }
      ctx.restore();
    }
    function drawPlate(L, s0, t, f, w, h) {
      // a green overhead-sign plate for the main roads
      const pc = at(L, s0), a = f.rev ? f.chord + Math.PI : f.chord;
      ctx.save();
      ctx.translate(sx(pc[0]), sy(pc[1])); ctx.rotate(a);
      ctx.fillStyle = '#0f4a37'; ctx.beginPath(); ctx.roundRect(-w / 2, -h / 2, w, h, 4); ctx.fill();
      ctx.strokeStyle = '#ffffffb8'; ctx.lineWidth = 1; ctx.beginPath(); ctx.roundRect(-w / 2 + 2.5, -h / 2 + 2.5, w - 5, h - 5, 2.5); ctx.stroke();
      ctx.font = F.plate; ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(t, 0, 1);
      ctx.restore();
    }
    const OFFS = [0, 0.1, -0.1, 0.22, -0.22, 0.36, -0.36];
    function streetLabel(s) {
      const [a, b, c, d] = s.bb;
      if (sx(c) < -40 || sx(a) > vw + 40 || sy(d) < -40 || sy(b) > vh + 40) return 0;
      const tryStyle = (plate) => {
        ctx.font = plate ? F.plate : s.major ? F.major : F.minor;
        const tw = ctx.measureText(s.name).width + (plate ? 18 : 0), h = plate ? 24 : 15;
        const step = Math.max(tw * 2.4 + 240, plate ? 620 : 520);
        const o = { font: s.major ? F.major : F.minor, color: s.major ? C.major : C.minor, halo: 3.5 };
        let placed = 0;
        for (const L of s.lines) {
          const span = L.len * k;
          if (span < tw + 10) continue;
          const n = Math.max(1, Math.floor(span / step));
          for (let i = 0; i < n; i++) {
            const base = span * (i + 0.5) / n, pc = at(L, base / k);
            if (!onScreen(sx(pc[0]), sy(pc[1]), step / 2 + tw)) continue;
            for (const off of OFFS) {
              const cp = base + off * step;
              if (cp - tw / 2 < 4 || cp + tw / 2 > span - 4) continue;
              const f = fitAlong(L, cp / k, tw, h, plate ? 0.1 : 0.55);
              if (!f) continue;
              add(f.boxes);
              if (plate) drawPlate(L, cp / k, s.name, f, tw, 21); else drawAlong(L, cp / k, s.name, o, f);
              placed++;
              break;
            }
          }
        }
        return placed;
      };
      if (s.major && k >= 0.06 && tryStyle(true)) return 1;
      if (!s.major && k < 0.38 && !(k >= 0.14 && s.len * k > 900)) return 0;
      return tryStyle(false);
    }
    function unplacedLabel(u) {
      // a street sign that matched no road: its name sits at the sign
      const X = sx(u.x), Y = sy(u.y);
      if (!onScreen(X, Y, 20)) return;
      let a = wrap(u.ang);
      if (!upright(a)) a += Math.PI;
      ctx.font = F.minor;
      const w = ctx.measureText(u.name).width, c = Math.cos(a), s = Math.sin(a);
      const bx = [];
      for (let i = 0; i <= 4; i++) { const d = -w / 2 + w * i / 4; bx.push([X + c * d - 8, Y + s * d - 8, X + c * d + 8, Y + s * d + 8]); }
      if (!bx.every((b) => inView(b)) || !free(bx)) return;
      add(bx);
      text(u.name, X, Y, { font: F.minor, color: C.minor, halo: 3.5, ang: a });
    }
    function homeLabel(h) {
      const X = sx(h.x), Y = sy(h.y);
      if (!onScreen(X, Y, 10)) return;
      ctx.font = F.home;
      const w = ctx.measureText(h.no).width, r = [X - w / 2 - 1, Y - 6, X + w / 2 + 1, Y + 6];
      if (!inView(r) || !free([r])) return;
      add([r]);
      text(h.no, X, Y, { font: F.home, color: C.home, halo: 3 });
    }
    function dotMark(X, Y, col, r = 5) {
      ctx.fillStyle = col; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(X, Y, r, 0, 7); ctx.fill(); ctx.stroke();
    }
    function placeLabel(p) {
      const X = sx(p.x), Y = sy(p.y);
      if (!onScreen(X, Y, 10)) return;
      const dot = [X - 7, Y - 7, X + 7, Y + 7];
      const o = { font: F.place, color: C.place, h: 17, with: [dot], before: () => dotMark(X, Y, KIND[p.kind][0]) };
      for (const [lx, ly, al] of [[X + 11, Y, 'left'], [X - 11, Y, 'right'], [X, Y - 15, 'center'], [X, Y + 15, 'center'],
        [X + 9, Y - 12, 'left'], [X + 9, Y + 12, 'left'], [X - 9, Y - 12, 'right'], [X - 9, Y + 12, 'right']]) {
        if (label(p.name, lx, ly, { ...o, align: al })) return;
      }
      if (k > 0.25 && free([dot])) { add([dot]); dotMark(X, Y, KIND[p.kind][0]); }
    }
    function shield(n, X, Y) {
      // a route number sign
      ctx.font = F.shield;
      const w = Math.max(20, ctx.measureText(n).width + 10), h = 18, r = [X - w / 2 - 2, Y - h / 2 - 2, X + w / 2 + 2, Y + h / 2 + 2];
      if (!inView(r) || !free([r])) return;
      add([r]);
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#111'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(X - w / 2, Y - h / 2, w, h, 3.5); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#111'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(n, X, Y + 0.5);
    }

    function drawLabels() {
      if (k < 0.3) {
        for (const a of D.areas) {
          const X = sx(a.x), Y = sy(a.z);
          if (onScreen(X, Y, 100)) label(a.n, X, Y, { font: F.area, color: C.area, h: 26, halo: 4 });
        }
      }
      if (k >= 0.06) for (const r of D.routes) { const X = sx(r.x), Y = sy(r.z); if (onScreen(X, Y, 20)) shield(r.n, X, Y); }
      for (const p of P.PL) placeLabel(p);
      for (const s of P.ORDER) streetLabel(s);
      if (k >= 0.38) for (const u of P.UNP) unplacedLabel(u);
      if (k >= KHOME) for (const h of P.HM) homeLabel(h);
      if (k >= 0.22) {
        for (const t of D.townlines) {
          const X = sx(t.x), Y = sy(t.z);
          if (!onScreen(X, Y)) continue;
          const m = [X - 5, Y - 5, X + 5, Y + 5];
          label(t.n, X + 9, Y, {
            font: F.town, color: C.town, align: 'left', with: [m],
            before: () => { ctx.save(); ctx.fillStyle = C.town; ctx.translate(X, Y); ctx.rotate(Math.PI / 4); ctx.fillRect(-3.5, -3.5, 7, 7); ctx.restore(); },
          });
        }
      }
    }

    /* ---------- the bus route ---------- */

    const path = () => (route ? [route.start, ...route.stops, route.end].filter(Boolean) : []);

    function drawRouteLine() {
      if (route && route.path && route.path.length > 1 && dragging < 0) {
        // the drive along the streets, with arrows showing the direction of travel
        const pts = route.path.map(([x, y]) => [sx(x), sy(y)]);
        ctx.save();
        ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.beginPath();
        pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 9; ctx.stroke();
        ctx.strokeStyle = '#d97706'; ctx.lineWidth = 5; ctx.stroke();
        ctx.fillStyle = '#fff';
        let carry = 60;
        for (let i = 1; i < pts.length; i++) {
          const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
          const len = Math.hypot(bx - ax, by - ay);
          if (!len) continue;
          const ux = (bx - ax) / len, uy = (by - ay) / len;
          let along = carry;
          while (along < len) {
            const px = ax + ux * along, py = ay + uy * along;
            if (onScreen(px, py, 10)) {
              ctx.beginPath();
              ctx.moveTo(px + ux * 4.5, py + uy * 4.5);
              ctx.lineTo(px - ux * 3.5 - uy * 3.8, py - uy * 3.5 + ux * 3.8);
              ctx.lineTo(px - ux * 3.5 + uy * 3.8, py - uy * 3.5 - ux * 3.8);
              ctx.closePath(); ctx.fill();
            }
            along += 110;
          }
          carry = along - len;
        }
        ctx.restore();
        return;
      }
      const pts = path();
      if (pts.length < 2) return;
      ctx.save();
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(sx(p.x), sy(p.y)) : ctx.moveTo(sx(p.x), sy(p.y))));
      ctx.strokeStyle = 'rgba(255,255,255,.92)'; ctx.lineWidth = 7; ctx.stroke();
      ctx.setLineDash([10, 7]); ctx.strokeStyle = '#c56a00'; ctx.lineWidth = 3.5; ctx.stroke();
      ctx.restore();
    }

    function reserveRoute() {
      // the route's markers and stop names go first, so no map label covers them
      add(path().map((p) => { const px = sx(p.x), py = sy(p.y); return [px - 14, py - 14, px + 14, py + 14]; }));
      for (const L of layers) {
        for (const p of [...L.stops, ...(L.lots || [])]) {
          const px = sx(p.x), py = sy(p.y);
          if (onScreen(px, py, 20)) add([[px - 11, py - 11, px + 11, py + 11]]);
        }
      }
      if (!route || k < 0.55) return;
      route.stops.forEach((s, i) => {
        const px = sx(s.x), py = sy(s.y);
        if (!onScreen(px, py, 40) || !s.name) return;
        const o = { font: F.stop, color: i === active ? '#7a3f00' : '#101828', halo: 4.5, h: 17 };
        label(s.name, px + 17, py, { ...o, align: 'left' }) || label(s.name, px - 17, py, { ...o, align: 'right' });
      });
      for (const e of [route.start, route.end]) {
        if (!e || !e.name) continue;
        const px = sx(e.x), py = sy(e.y);
        if (onScreen(px, py, 40)) label(e.name, px + 17, py, { font: F.stop, color: '#101828', align: 'left', halo: 4.5, h: 17 });
      }
    }

    function drawLot(p) {
      const px = sx(p.x), py = sy(p.y);
      ctx.save();
      ctx.fillStyle = '#f5a524'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.roundRect(px - 12, py - 12, 24, 24, 6); ctx.fill(); ctx.stroke();
      // a small bus
      ctx.fillStyle = '#1a1200';
      ctx.beginPath(); ctx.roundRect(px - 7.5, py - 6, 15, 10, 2); ctx.fill();
      ctx.fillStyle = '#f5a524';
      ctx.fillRect(px - 5.5, py - 4, 11, 3);
      ctx.fillStyle = '#1a1200';
      ctx.beginPath(); ctx.arc(px - 4, py + 5, 2, 0, 7); ctx.arc(px + 4, py + 5, 2, 0, 7); ctx.fill();
      ctx.restore();
    }

    function drawRouteMarkers() {
      if (!route) return;
      for (const e of [route.start, route.end]) if (e) drawLot(e);
      route.stops.forEach((s, i) => {
        const px = sx(s.x), py = sy(s.y);
        if (!onScreen(px, py, 20)) return;
        const on = i === active, r = on ? 14 : 11;
        ctx.save();
        if (on) {
          ctx.fillStyle = 'rgba(245,165,36,.35)';
          ctx.beginPath(); ctx.arc(px, py, r + 7, 0, 7); ctx.fill();
        }
        ctx.fillStyle = on ? '#f5a524' : s.kind === 'school' ? '#0f4a37' : '#0e1a2b';
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5;
        ctx.beginPath();
        if (s.kind === 'school') ctx.roundRect(px - r, py - r, 2 * r, 2 * r, 5); else ctx.arc(px, py, r, 0, 7);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = on ? '#1a1200' : '#fff';
        ctx.font = `700 ${on ? 14 : 12.5}px system-ui, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(s.label, px, py + 0.5);
        ctx.restore();
      });
    }

    /* ---------- several routes at once ---------- */

    function trace(pts) {
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(sx(x), sy(y)) : ctx.moveTo(sx(x), sy(y))));
    }

    function drawLayerLines() {
      if (!layers.length && !marks.length) return;
      ctx.save();
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      // shared stretches first, as a wide red band under the route lines
      for (const m of marks) {
        if (m.pts.length > 1) {
          trace(m.pts);
          ctx.strokeStyle = 'rgba(220,38,38,.55)'; ctx.lineWidth = 20; ctx.stroke();
        }
      }
      // all the white halos, then all the colours, so crossings stay clean
      for (const L of layers) {
        for (const p of L.paths) {
          if (p.pts.length < 2) continue;
          trace(p.pts);
          ctx.strokeStyle = 'rgba(255,255,255,.92)'; ctx.lineWidth = p.dash ? 5 : 8; ctx.stroke();
        }
      }
      for (const L of layers) {
        for (const p of L.paths) {
          if (p.pts.length < 2) continue;
          trace(p.pts);
          ctx.setLineDash(p.dash ? [7, 6] : []);
          ctx.strokeStyle = L.color; ctx.lineWidth = p.dash ? 2.5 : 4.5; ctx.stroke();
        }
      }
      ctx.restore();
    }

    function drawLayerMarkers() {
      if (!layers.length && !marks.length) return;
      const seen = new Set();
      const once = (p) => {
        const key = Math.round(p.x) + ',' + Math.round(p.y);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      };
      for (const L of layers) for (const p of L.lots || []) if (once(p)) drawLot(p);
      for (const L of layers) {
        for (const s of L.stops) {
          const px = sx(s.x), py = sy(s.y);
          if (!onScreen(px, py, 20)) continue;
          ctx.save();
          ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5;
          if (s.kind === 'school') {
            if (!once(s)) { ctx.restore(); continue; }
            ctx.fillStyle = '#0f4a37';
            ctx.beginPath(); ctx.roundRect(px - 10, py - 10, 20, 20, 5); ctx.fill(); ctx.stroke();
            ctx.fillStyle = '#fff'; ctx.font = '700 12px system-ui, sans-serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText('S', px, py + 0.5);
          } else {
            const r = k > 0.5 ? 7.5 : 6;
            ctx.fillStyle = L.color;
            ctx.beginPath(); ctx.arc(px, py, r, 0, 7); ctx.fill(); ctx.stroke();
          }
          ctx.restore();
        }
      }
      // shared stops: a red ring around the spot
      for (const m of marks) {
        if (m.pts.length !== 1) continue;
        const px = sx(m.pts[0][0]), py = sy(m.pts[0][1]);
        if (!onScreen(px, py, 30)) continue;
        ctx.save();
        ctx.strokeStyle = 'rgba(220,38,38,.9)'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(px, py, 15, 0, 7); ctx.stroke();
        ctx.restore();
      }
    }

    function layerHit(px, py) {
      for (let j = layers.length - 1; j >= 0; j--) {
        const L = layers[j];
        for (let i = L.stops.length - 1; i >= 0; i--) {
          const s = L.stops[i];
          if (Math.hypot(sx(s.x) - px, sy(s.y) - py) <= 12) return s;
        }
        for (const p of L.lots || []) if (Math.hypot(sx(p.x) - px, sy(p.y) - py) <= 14) return p;
      }
      return null;
    }

    function markHit(px, py) {
      for (const m of marks) {
        if (m.pts.length === 1) {
          if (Math.hypot(sx(m.pts[0][0]) - px, sy(m.pts[0][1]) - py) <= 17) return m;
          continue;
        }
        for (let i = 1; i < m.pts.length; i++) {
          if (segDist(px, py, sx(m.pts[i - 1][0]), sy(m.pts[i - 1][1]), sx(m.pts[i][0]), sy(m.pts[i][1])) <= 9) return m;
        }
      }
      return null;
    }

    function drawPulse(now) {
      if (!hl) return;
      const t = (now - hl.t0) / 1000;
      if (t > 2.4) { hl = null; return; }
      if (t > 0) {
        const px = sx(hl.x), py = sy(hl.y);
        ctx.save();
        ctx.strokeStyle = `rgba(197,106,0,${0.9 * (1 - t / 2.4)})`;
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(px, py, 16 + (t % 0.8) * 30, 0, 7); ctx.stroke();
        ctx.restore();
      }
      req();
    }

    function draw(now) {
      raf = 0;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = C.ground;
      ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      drawLevel(0);
      const want = k * dpr;
      let z = LV.findIndex((s) => s >= want * 0.9);
      if (z < 0) z = LV.length - 1;
      if (z > 0) { if (z > 1) drawLevel(z - 1); drawLevel(z); }
      drawRoads();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      grid = new Map();
      // labels keep clear of the buttons and readouts drawn over the map
      const o = box.getBoundingClientRect();
      add(overlays.map((el) => { const r = el.getBoundingClientRect(); return [r.left - o.left - 4, r.top - o.top - 4, r.right - o.left + 4, r.bottom - o.top + 4]; }));
      drawLayerLines();
      drawRouteLine();
      reserveRoute();
      drawLabels();
      drawLayerMarkers();
      drawRouteMarkers();
      drawPulse(now || performance.now());
    }

    /* ---------- moving the view ---------- */

    function viewOf(x0, y0, x1, y1, padPx, maxK) {
      const kk = Math.min(maxK, (vw - padPx * 2) / Math.max(1, x1 - x0), (vh - padPx * 2) / Math.max(1, y1 - y0));
      return [(x0 + x1) / 2, (y0 + y1) / 2, kk];
    }
    const allView = () => [(X0 + X1) / 2, (Y0 + Y1) / 2, Math.min(vw / (X1 - X0), vh / (Y1 - Y0)) * 0.96];
    // opts.fitPad: how much room to leave around a fitted route, in pixels. A big map on a
    // page someone scrolls wants plenty; a small one shaped to its route wants hardly any.
    const fitPad = () => (Number.isFinite(opts.fitPad) ? opts.fitPad : Math.min(100, vw / 5));
    function fitView(pts, maxK = 1.2) {
      if (!pts.length) return allView();
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of pts) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      return viewOf(x0, y0, x1, y1, fitPad(), maxK);
    }
    const routeView = () => fitView(path().map((p) => [p.x, p.y]).concat(route && route.path ? route.path : []));
    function layerPoints() {
      const pts = [];
      for (const L of layers) {
        for (const p of [...L.stops, ...(L.lots || [])]) pts.push([p.x, p.y]);
        for (const p of L.paths) for (const q of p.pts) pts.push(q);
      }
      return pts;
    }
    const homeView = () => (opts.spot ? allView() : route && path().length ? routeView() : layers.length ? fitView(layerPoints()) : allView());

    function fly(tx, ty, tk) {
      if (reduce) { cx = tx; cy = ty; k = tk; clampView(); req(); return; }
      const fx = cx, fy = cy, fk = Math.log(k), t0 = performance.now(), dur = 600;
      const step = (now) => {
        const u = Math.min(1, (now - t0) / dur), e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
        cx = fx + (tx - fx) * e; cy = fy + (ty - fy) * e; k = Math.exp(fk + (Math.log(tk) - fk) * e);
        clampView(); draw(now);
        if (u < 1 && live.has(api)) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }

    function zoomAt(f, px, py) {
      const ax = wx(px), ay = wy(py);
      k *= f; clampView();
      cx = ax - (px - vw / 2) / k; cy = ay - (py - vh / 2) / k; clampView(); req();
    }

    const ro = new ResizeObserver(() => {
      dpr = Math.min(2, devicePixelRatio || 1);
      vw = box.clientWidth || 1; vh = box.clientHeight || 1;
      cv.width = Math.round(vw * dpr); cv.height = Math.round(vh * dpr);
      kmin = Math.min(vw / (X1 - X0), vh / (Y1 - Y0)) * 0.9;
      if (!sized && vw > 1) {
        sized = true;
        [cx, cy, k] = opts.spot && path().length ? [path()[0].x, path()[0].y, 0.8] : homeView();
      }
      clampView(); req();
    });
    ro.observe(box);

    /* ---------- what is under the pointer ---------- */

    function routeHit(px, py) {
      if (!route) return null;
      for (let i = route.stops.length - 1; i >= 0; i--) {
        const s = route.stops[i];
        if (Math.hypot(sx(s.x) - px, sy(s.y) - py) <= 15) return { i, p: s };
      }
      for (const e of [route.start, route.end]) if (e && Math.hypot(sx(e.x) - px, sy(e.y) - py) <= 15) return { i: -1, p: e };
      return null;
    }
    function showTip(textValue, px, py) {
      tip.textContent = textValue;
      tip.style.left = px + 'px';
      tip.style.top = py + 'px';
      tip.classList.toggle('flip', px > vw * 0.6); // open to the left near the right edge
      tip.hidden = false;
    }
    function inspect(px, py, showCoords) {
      const x = wx(px), y = wy(py);
      const inside = x >= X0 && x <= X1 && y >= Y0 && y <= Y1;
      if (showCoords) {
        const st = inside ? streetNear(P, x, y, Math.max(3, 6 / k)) : null;
        coord.textContent = inside ? `${st ? st.name + ' · ' : ''}${ror(x, y)}` : 'Outside the map';
      }
      const hit = routeHit(px, py);
      if (hit) return showTip(hit.p.title || hit.p.name, px, py);
      const spot = layerHit(px, py) || markHit(px, py);
      if (spot && spot.title) return showTip(spot.title, px, py);
      for (const p of P.PL) if (Math.hypot(sx(p.x) - px, sy(p.y) - py) < 9) return showTip(`${p.name} · ${KIND[p.kind][1]}`, px, py);
      if (k >= 0.06) for (const r of D.routes) if (Math.hypot(sx(r.x) - px, sy(r.z) - py) < 11) return showTip(`Route ${r.n} sign`, px, py);
      if (k >= KHOME) {
        const home = houseAt(D, x, y);
        if (home) return showTip(home.address, px, py);
      }
      tip.hidden = true;
    }

    /* ---------- pointer, wheel, keys, buttons ---------- */

    const ptr = new Map();
    let pinch = 0, moved = false;
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      touched = true;
      if (ptr.size === 0 && opts.editable) {
        const hit = routeHit(e.offsetX, e.offsetY);
        dragging = hit && hit.i >= 0 ? hit.i : -1;
      } else {
        dragging = -1; // a second finger means pinch, not drag
      }
      ptr.set(e.pointerId, [e.offsetX, e.offsetY, e.offsetX, e.offsetY]);
      moved = false;
      cv.classList.add('drag');
    });
    cv.addEventListener('pointermove', (e) => {
      const p = ptr.get(e.pointerId);
      if (!p) { if (e.pointerType === 'mouse') { inspect(e.offsetX, e.offsetY, true); hoverCursor(e.offsetX, e.offsetY); } return; }
      if (Math.hypot(e.offsetX - p[2], e.offsetY - p[3]) > 4) { moved = true; tip.hidden = true; }
      if (dragging >= 0 && ptr.size === 1) {
        if (moved && route && route.stops[dragging]) {
          route.stops[dragging].x = wx(e.offsetX);
          route.stops[dragging].y = wy(e.offsetY);
          req();
        }
        p[0] = e.offsetX; p[1] = e.offsetY;
        return;
      }
      if (ptr.size === 1) { cx -= (e.offsetX - p[0]) / k; cy -= (e.offsetY - p[1]) / k; clampView(); req(); }
      p[0] = e.offsetX; p[1] = e.offsetY;
      if (ptr.size === 2) {
        const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch) zoomAt(d / pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        pinch = d;
      }
    });
    const up = (e) => {
      const tapped = ptr.size === 1 && !moved && e.type === 'pointerup';
      const dropped = dragging;
      dragging = -1;
      ptr.delete(e.pointerId);
      if (ptr.size < 2) pinch = 0;
      if (!ptr.size) cv.classList.remove('drag');
      if (dropped >= 0 && moved && route && route.stops[dropped]) {
        const s = route.stops[dropped];
        setActive(dropped);
        if (opts.onStopMove) opts.onStopMove(dropped, s.x, s.y);
        return;
      }
      if (!tapped) { req(); return; }
      const hit = routeHit(e.offsetX, e.offsetY);
      if (hit && hit.i >= 0) {
        setActive(hit.i);
        if (opts.onStopClick) opts.onStopClick(hit.i);
      } else if (!hit && opts.onMapClick) {
        const x = wx(e.offsetX), y = wy(e.offsetY);
        if (x >= X0 && x <= X1 && y >= Y0 && y <= Y1) opts.onMapClick(x, y);
        return;
      }
      inspect(e.offsetX, e.offsetY, false);
    };
    function hoverCursor(px, py) {
      const hit = routeHit(px, py);
      cv.style.cursor = hit && hit.i >= 0 ? (opts.editable ? 'move' : 'pointer') : opts.onMapClick ? 'crosshair' : '';
    }
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') tip.hidden = true; });
    cv.addEventListener('wheel', (e) => {
      if (opts.wheel === 'ctrl' && !e.ctrlKey && !e.metaKey) {
        hint.hidden = false;
        clearTimeout(hintTimer);
        hintTimer = setTimeout(() => { hint.hidden = true; }, 1200);
        return; // let the page scroll
      }
      e.preventDefault();
      hint.hidden = true;
      touched = true;
      zoomAt(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0016)), e.offsetX, e.offsetY);
    }, { passive: false });
    cv.addEventListener('dblclick', (e) => zoomAt(2, e.offsetX, e.offsetY));
    cv.addEventListener('keydown', (e) => {
      const m = 90 / k;
      const acts = {
        ArrowLeft: () => { cx -= m; }, ArrowRight: () => { cx += m; }, ArrowUp: () => { cy -= m; }, ArrowDown: () => { cy += m; },
        '+': () => zoomAt(1.5, vw / 2, vh / 2), '=': () => zoomAt(1.5, vw / 2, vh / 2), '-': () => zoomAt(1 / 1.5, vw / 2, vh / 2),
        0: () => fly(...homeView()),
      };
      if (acts[e.key]) { e.preventDefault(); acts[e.key](); clampView(); req(); }
    });
    box.querySelector('.nqmap-ctl').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.z === 'in') zoomAt(1.6, vw / 2, vh / 2);
      else if (b.dataset.z === 'out') zoomAt(1 / 1.6, vw / 2, vh / 2);
      else fly(...homeView());
    });

    function labelHome() {
      const r = !opts.spot && route && path().length;
      const many = !r && layers.length;
      homeBtn.textContent = r ? 'Route' : many ? 'Routes' : 'All';
      homeBtn.setAttribute('aria-label', r ? 'Show the whole route' : many ? 'Show every route' : 'Show the whole map');
    }

    function setActive(i) { active = i; req(); }

    const api = {
      req,
      setPath(p, { refit = false } = {}) {
        if (!route) return;
        route.path = p;
        if (refit && sized && !touched) fly(...homeView()); else req();
      },
      setRoute(r, { fit = true } = {}) {
        route = r && (r.stops.length || r.start || r.end) ? r : null;
        active = -1;
        tip.hidden = true;
        labelHome();
        if (fit && sized) fly(...homeView()); else req();
      },
      setActive,
      focusStop(i) {
        if (!route || !route.stops[i]) return;
        const s = route.stops[i];
        setActive(i);
        hl = { x: s.x, y: s.y, t0: performance.now() + (reduce ? 0 : 600) };
        fly(s.x, s.y, Math.max(k, 1.3));
      },
      focusPoint(x, y) {
        hl = { x, y, t0: performance.now() + (reduce ? 0 : 600) };
        fly(x, y, Math.max(k, 1.1));
      },
      home() { fly(...homeView()); },
      showsHouses: () => k >= KHOME, // close enough in for house numbers to be on the map
      setLayers(list, { fit = true } = {}) {
        layers = list || [];
        tip.hidden = true;
        labelHome();
        if (fit && sized) fly(...homeView()); else req();
      },
      setMarks(list) { marks = list || []; tip.hidden = true; req(); },
      fitTo(pts, maxK = 1.6) { if (pts.length && sized) fly(...fitView(pts, maxK)); },
      destroy() { ro.disconnect(); live.delete(api); if (raf) cancelAnimationFrame(raf); clearTimeout(hintTimer); },
    };

    route = opts.route && (opts.route.stops.length || opts.route.start || opts.route.end) ? opts.route : null;
    layers = opts.layers || [];
    marks = opts.marks || [];
    labelHome();
    live.add(api);
    return api;
  }

  /* ---------- naming spots ---------- */

  // A readable name for a spot: the place it is at, the nearest street corner,
  // the street it is on, or the street it is near.
  function describe(D, x, y) {
    const P = prep(D);
    const place = placeAt(D, x, y);
    if (place) return place;
    let c = null, cd = 30;
    for (const q of corners(P)) { const d = Math.hypot(q.x - x, q.y - y); if (d < cd) { cd = d; c = q; } }
    if (c) {
      // name the street the spot is on first
      const a = P.BY.get(c.a), b = P.BY.get(c.b);
      return distTo(b, x, y) < distTo(a, x, y) ? `${c.b} & ${c.a}` : `${c.a} & ${c.b}`;
    }
    const on = streetNear(P, x, y, 12);
    if (on) return on.name;
    const near = streetNear(P, x, y, 60);
    if (near) return `near ${near.name}`;
    return ror(x, y);
  }

  // The street corner within `within` metres of a spot, to snap new stops onto it.
  function corner(D, x, y, within = 18) {
    let best = null, bd = within;
    for (const q of corners(prep(D))) {
      const d = Math.hypot(q.x - x, q.y - y);
      if (d < bd) { bd = d; best = { x: q.x, y: q.y }; }
    }
    return best;
  }

  function streetAt(D, x, y, tol = 3) {
    const s = streetNear(prep(D), x, y, tol);
    return s ? s.name : null;
  }

  // The place whose sign is within `within` metres of a spot, or null.
  function placeAt(D, x, y, within = 70) {
    let best = null, bd = within;
    for (const p of D.spots) { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = p.name; } }
    return best;
  }

  /* ---------- houses and addresses ---------- */

  const asHouse = (h) => ({ no: h.no, street: h.street, address: `${h.no} ${h.street}`, x: h.x, y: h.y });

  // The numbered house at a spot, or null.
  function houseAt(D, x, y, within = HOUSE) {
    let best = null, bd = within;
    for (const h of prep(D).HM) { const d = Math.hypot(h.x - x, h.y - y); if (d < bd) { bd = d; best = h; } }
    return best ? asHouse(best) : null;
  }

  // Street names are compared without dots or capitals, and with the long words cut to the
  // map's own short ones, so "10 north harmon avenue" finds 10 N. Harmon Ave.
  const SHORT = {
    street: 'st', road: 'rd', avenue: 'ave', lane: 'ln', drive: 'dr', court: 'ct', boulevard: 'blvd', highway: 'hwy',
    terrace: 'terr', circle: 'cir', expressway: 'expwy', north: 'n', south: 's', east: 'e', west: 'w',
  };
  const plain = (t) => String(t).toLowerCase().replace(/[.,]/g, ' ').trim().split(/\s+/).join(' ');
  const shorten = (t) => plain(t).split(' ').map((w) => SHORT[w] || w).join(' ');

  // The houses "10 Kendall Rd" could mean: { no, houses, near }. houses have that number on a street
  // of that name (or, failing that, one starting with it). near is the closest numbers there are
  // when that number isn't one of them. null when the text isn't a number and a street.
  function findHouses(D, text) {
    const m = /^#?(\d+)\s+(\S.*)$/.exec(String(text).trim());
    if (!m) return null;
    const P = prep(D), want = shorten(m[2]), raw = plain(m[2]);
    const named = (test) => P.ST.filter((s) => test(shorten(s.name)) || test(plain(s.name))).map((s) => s.name);
    let streets = named((n) => n === want || n === raw);
    if (!streets.length) streets = named((n) => n.startsWith(want) || n.startsWith(raw));
    const on = new Set(streets), no = Number(m[1]);
    const all = P.HM.filter((h) => on.has(h.street));
    const houses = all.filter((h) => Number(h.no) === no).map(asHouse);
    const near = houses.length ? [] : all.slice()
      .sort((a, b) => Math.abs(a.no - no) - Math.abs(b.no - no) || a.street.localeCompare(b.street)).slice(0, 3).map(asHouse);
    return { no, streets, houses, near };
  }

  // The spot on a house's own street that is closest to it: where a bus would stop for it.
  function curb(D, house) {
    const s = prep(D).BY.get(house.street);
    let best = null, bd = Infinity;
    for (const L of s ? s.lines : []) {
      for (let j = 0; j + 1 < L.n; j++) {
        const ax = L.x[j], ay = L.z[j], dx = L.x[j + 1] - ax, dy = L.z[j + 1] - ay, l2 = dx * dx + dy * dy;
        const t = l2 ? Math.max(0, Math.min(1, ((house.x - ax) * dx + (house.y - ay) * dy) / l2)) : 0;
        const x = ax + t * dx, y = ay + t * dy, d = Math.hypot(x - house.x, y - house.y);
        if (d < bd) { bd = d; best = { x, y }; }
      }
    }
    return best || { x: house.x, y: house.y };
  }

  return { load, create, ror, describe, corner, streetAt, placeAt, houseAt, findHouses, curb };
})();
