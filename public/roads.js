'use strict';

/*
  Street routing for the Bartlett map.

  Routes follow the map's own road centrelines: the "roads" list in /map/bartlett.json,
  loaded through NQMap.load(). The roads are joined into one network: road points that
  meet are one junction, and a road that ends against the side of another joins it there.
  route() finds the shortest drive through that network between each pair of points
  (A* search), slightly preferring main roads and keeping off very narrow lanes.

  Usage:
    await NQRoads.load();
    const { path, metres, routed } = NQRoads.route([{ x, y }, { x, y }, ...]);
    // path: [[x, y], ...] in map metres (RoR x, z); routed: false where a leg had no road link
    NQRoads.classAt(x, y); // road class at a spot: 1 street, 2 main road, 3 wide main road, 0 not a road
*/

window.NQRoads = (() => {
  const CLASS_COST = [0, 1, 0.92, 0.88]; // per road class: streets, main roads, wide main roads
  const MIN_COST = 0.88;
  const NARROW = 6;          // m: lanes narrower than this cost more, so buses keep off them
  const SNAP = 600;          // m: how far a point may be from the nearest road
  const MIN_NETWORK = 1500;  // m of road: smaller separate pieces are car parks or closed lots
  const JOIN = 2.5;          // m: road points this close together are one junction
  const GC = 50;             // m: roads are filed in cells this size
  let G = null;
  let loading = null;
  const legCache = new Map();

  const classOf = (w, major) => (major ? (w >= 15 ? 3 : 2) : 1);

  function proj(x, y, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    const px = ax + t * dx, py = ay + t * dy;
    return { t, x: px, y: py, d: Math.hypot(px - x, py - y) };
  }

  function fileEdges(n, ax, ay, bx, by) {
    const cells = new Map();
    for (let e = 0; e < n; e++) {
      const gx0 = Math.floor(Math.min(ax(e), bx(e)) / GC), gx1 = Math.floor(Math.max(ax(e), bx(e)) / GC);
      const gy0 = Math.floor(Math.min(ay(e), by(e)) / GC), gy1 = Math.floor(Math.max(ay(e), by(e)) / GC);
      for (let gy = gy0; gy <= gy1; gy++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          const key = gx * 100000 + gy;
          let l = cells.get(key);
          if (!l) cells.set(key, (l = []));
          l.push(e);
        }
      }
    }
    return cells;
  }

  function build(roads) {
    // junctions: road points closer than JOIN are one node
    const nx = [], ny = [], near = new Map();
    const node = (x, y) => {
      const gx = Math.floor(x / JOIN), gy = Math.floor(y / JOIN);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const l = near.get((gx + dx) * 100000 + gy + dy);
          if (l) for (const i of l) if (Math.hypot(nx[i] - x, ny[i] - y) <= JOIN) return i;
        }
      }
      const i = nx.length;
      nx.push(x); ny.push(y);
      const key = gx * 100000 + gy;
      let l = near.get(key);
      if (!l) near.set(key, (l = []));
      l.push(i);
      return i;
    };
    let E = []; // [from node, to node, class, width]
    for (const r of roads) {
      const cls = classOf(r[0], r[1]);
      let prev = node(r[2], r[3]);
      for (let i = 4; i < r.length; i += 2) {
        const cur = node(r[i], r[i + 1]);
        if (cur !== prev) E.push([prev, cur, cls, r[0]]);
        prev = cur;
      }
    }

    // a road that ends against the side of another joins it there
    const deg = new Int32Array(nx.length), own = new Array(nx.length);
    for (const e of E) {
      deg[e[0]]++; deg[e[1]]++;
      own[e[0]] = e; own[e[1]] = e;
    }
    const cells = fileEdges(E.length, (e) => nx[E[e][0]], (e) => ny[E[e][0]], (e) => nx[E[e][1]], (e) => ny[E[e][1]]);
    const splits = new Map();
    const links = [];
    for (let n = 0; n < deg.length; n++) {
      if (deg[n] !== 1) continue;
      const x = nx[n], y = ny[n], mine = own[n];
      let best = -1, bp = null;
      const gx = Math.floor(x / GC), gy = Math.floor(y / GC);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const l = cells.get((gx + dx) * 100000 + gy + dy);
          if (!l) continue;
          for (const e of l) {
            const [a, b, , w] = E[e];
            if (a === n || b === n) continue;
            const p = proj(x, y, nx[a], ny[a], nx[b], ny[b]);
            if (p.d <= w / 2 + mine[3] / 2 + 1 && (!bp || p.d < bp.d)) { best = e; bp = p; }
          }
        }
      }
      if (best < 0) continue;
      const [a, b] = E[best];
      const len = Math.hypot(nx[b] - nx[a], ny[b] - ny[a]);
      if (bp.t * len <= JOIN) links.push([n, a, mine[2], mine[3]]);
      else if ((1 - bp.t) * len <= JOIN) links.push([n, b, mine[2], mine[3]]);
      else {
        if (!splits.has(best)) splits.set(best, []);
        splits.get(best).push([bp.t, n]);
      }
    }
    for (const [e, list] of splits) {
      const [a, b, cls, w] = E[e];
      const len = Math.hypot(nx[b] - nx[a], ny[b] - ny[a]);
      list.sort((p, q) => p[0] - q[0]);
      let prev = a, lastT = -1;
      for (const [t, n] of list) {
        if (lastT < 0 || (t - lastT) * len > JOIN) {
          const p = nx.length;
          nx.push(nx[a] + t * (nx[b] - nx[a])); ny.push(ny[a] + t * (ny[b] - ny[a]));
          E.push([prev, p, cls, w]);
          prev = p; lastT = t;
        }
        links.push([n, prev, own[n][2], own[n][3]]);
      }
      E.push([prev, b, cls, w]);
      E[e] = null;
    }
    E = E.filter(Boolean).concat(links);

    // the network as arrays: each edge both ways
    const N = nx.length, M = E.length;
    const X = Float64Array.from(nx), Y = Float64Array.from(ny);
    const ea = new Int32Array(M), eb = new Int32Array(M), ecls = new Uint8Array(M), ew = new Float32Array(M), elen = new Float32Array(M), ecost = new Float32Array(M);
    const start = new Int32Array(N + 1);
    E.forEach(([a, b, cls, w], e) => {
      ea[e] = a; eb[e] = b; ecls[e] = cls; ew[e] = w;
      elen[e] = Math.hypot(X[b] - X[a], Y[b] - Y[a]);
      ecost[e] = CLASS_COST[cls] * (w < NARROW ? 1.6 : 1);
      start[a + 1]++; start[b + 1]++;
    });
    for (let i = 0; i < N; i++) start[i + 1] += start[i];
    const fill = start.slice(0, N), to = new Int32Array(2 * M), via = new Int32Array(2 * M);
    for (let e = 0; e < M; e++) {
      to[fill[ea[e]]] = eb[e]; via[fill[ea[e]]++] = e;
      to[fill[eb[e]]] = ea[e]; via[fill[eb[e]]++] = e;
    }

    // separate pieces of road: only a network long enough to drive somewhere counts
    const comp = new Int32Array(N).fill(-1), length = [];
    const queue = new Int32Array(N);
    for (let s = 0; s < N; s++) {
      if (comp[s] >= 0) continue;
      const id = length.length;
      let head = 0, tail = 0, metres = 0;
      queue[tail++] = s; comp[s] = id;
      while (head < tail) {
        const i = queue[head++];
        for (let k = start[i]; k < start[i + 1]; k++) {
          const j = to[k];
          if (i < j || (i === j)) metres += elen[via[k]];
          if (comp[j] < 0) { comp[j] = id; queue[tail++] = j; }
        }
      }
      length.push(metres);
    }
    const drivable = new Uint8Array(M);
    for (let e = 0; e < M; e++) drivable[e] = length[comp[ea[e]]] >= MIN_NETWORK ? 1 : 0;

    return {
      N, M, X, Y, ea, eb, ecls, ew, elen, ecost, start, to, via, drivable,
      cells: fileEdges(M, (e) => X[ea[e]], (e) => Y[ea[e]], (e) => X[eb[e]], (e) => Y[eb[e]]),
      g: new Float64Array(N + 2), from: new Int32Array(N + 2), seen: new Uint32Array(N + 2), done: new Uint32Array(N + 2), gen: 0,
    };
  }

  function load() {
    if (G) return Promise.resolve(G);
    if (!loading) {
      loading = NQMap.load().then((D) => { G = build(D.roads); return G; });
      loading.catch(() => { loading = null; });
    }
    return loading;
  }

  // the nearest spot on a drivable road
  function snap(x, y) {
    let best = null;
    const gx = Math.floor(x / GC), gy = Math.floor(y / GC), R = Math.ceil(SNAP / GC);
    for (let r = 0; r <= R; r++) {
      for (let dy = -r; dy <= r; dy++) {
        const step = Math.abs(dy) === r ? 1 : 2 * r || 1; // walk only the ring's edge
        for (let dx = -r; dx <= r; dx += step) {
          const l = G.cells.get((gx + dx) * 100000 + gy + dy);
          if (!l) continue;
          for (const e of l) {
            if (!G.drivable[e]) continue;
            const p = proj(x, y, G.X[G.ea[e]], G.Y[G.ea[e]], G.X[G.eb[e]], G.Y[G.eb[e]]);
            if (!best || p.d < best.d) { best = p; best.e = e; }
          }
        }
      }
      if (best && best.d <= r * GC) break;
    }
    return best && best.d <= SNAP ? best : null;
  }

  // ---------- A* through the network ----------

  let heapF = new Float64Array(1 << 12), heapI = new Int32Array(1 << 12), heapN = 0;
  function push(f, i) {
    if (heapN === heapF.length) {
      const nf = new Float64Array(heapN * 2), ni = new Int32Array(heapN * 2);
      nf.set(heapF); ni.set(heapI); heapF = nf; heapI = ni;
    }
    let k = heapN++;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (heapF[p] <= f) break;
      heapF[k] = heapF[p]; heapI[k] = heapI[p]; k = p;
    }
    heapF[k] = f; heapI[k] = i;
  }
  function pop() {
    const top = heapI[0];
    const f = heapF[--heapN], i = heapI[heapN];
    let k = 0;
    for (;;) {
      let c = 2 * k + 1;
      if (c >= heapN) break;
      if (c + 1 < heapN && heapF[c + 1] < heapF[c]) c++;
      if (heapF[c] >= f) break;
      heapF[k] = heapF[c]; heapI[k] = heapI[c]; k = c;
    }
    heapF[k] = f; heapI[k] = i;
    return top;
  }

  // From one snapped spot to another: the junctions passed on the way, or null.
  function search(s, t) {
    const { N, X, Y, ea, eb, elen, ecost, start, to, via, g, from, seen, done } = G;
    const S = N, T = N + 1;
    const gen = ++G.gen;
    const h = (i) => (i === T ? 0 : MIN_COST * Math.hypot(X[i] - t.x, Y[i] - t.y));
    const relax = (i, j, ng) => {
      if (done[j] === gen) return;
      if (seen[j] !== gen || ng < g[j]) { seen[j] = gen; g[j] = ng; from[j] = i; push(ng + h(j), j); }
    };
    heapN = 0;
    seen[S] = gen; g[S] = 0; from[S] = -1;
    const sc = elen[s.e] * ecost[s.e], tc = elen[t.e] * ecost[t.e];
    relax(S, ea[s.e], s.t * sc);
    relax(S, eb[s.e], (1 - s.t) * sc);
    while (heapN) {
      const i = pop();
      if (done[i] === gen) continue;
      done[i] = gen;
      if (i === T) {
        const out = [];
        for (let k = from[T]; k !== S; k = from[k]) out.push(k);
        return out.reverse();
      }
      if (i === ea[t.e]) relax(i, T, g[i] + t.t * tc);
      if (i === eb[t.e]) relax(i, T, g[i] + (1 - t.t) * tc);
      for (let k = start[i]; k < start[i + 1]; k++) relax(i, to[k], g[i] + elen[via[k]] * ecost[via[k]]);
    }
    return null;
  }

  function leg(p, q) {
    const key = `${Math.round(p.x)},${Math.round(p.y)}>${Math.round(q.x)},${Math.round(q.y)}`;
    if (legCache.has(key)) return legCache.get(key);
    const a = snap(p.x, p.y), b = snap(q.x, q.y);
    let out = { pts: [[p.x, p.y], [q.x, q.y]], routed: false };
    if (a && b) {
      const nodes = a.e === b.e ? [] : search(a, b);
      if (nodes) {
        const pts = [[p.x, p.y]];
        const put = (x, y) => { const l = pts[pts.length - 1]; if (Math.hypot(l[0] - x, l[1] - y) > 1) pts.push([x, y]); };
        put(a.x, a.y);
        for (const n of nodes) put(G.X[n], G.Y[n]);
        put(b.x, b.y);
        put(q.x, q.y);
        if (pts.length === 1) pts.push([q.x, q.y]);
        out = { pts, routed: true };
      }
    }
    if (legCache.size > 500) legCache.clear();
    legCache.set(key, out);
    return out;
  }

  function route(points) {
    if (!G) throw new Error('Call NQRoads.load() first.');
    const ok = points.filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
    const path = [];
    let metres = 0, routed = true;
    for (let k = 1; k < ok.length; k++) {
      const l = leg(ok[k - 1], ok[k]);
      routed = routed && l.routed;
      for (let m = path.length ? 1 : 0; m < l.pts.length; m++) path.push(l.pts[m]);
    }
    if (ok.length === 1) path.push([ok[0].x, ok[0].y]);
    for (let k = 1; k < path.length; k++) metres += Math.hypot(path[k][0] - path[k - 1][0], path[k][1] - path[k - 1][1]);
    return { path, metres, routed };
  }

  // The class of the road at a spot (0 = no road): the nearest road whose surface it is on.
  function classAt(x, y) {
    if (!G) return 0;
    let best = 0, bd = Infinity;
    const gx = Math.floor(x / GC), gy = Math.floor(y / GC);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const l = G.cells.get((gx + dx) * 100000 + gy + dy);
        if (!l) continue;
        for (const e of l) {
          const d = proj(x, y, G.X[G.ea[e]], G.Y[G.ea[e]], G.X[G.eb[e]], G.Y[G.eb[e]]).d;
          if (d <= G.ew[e] / 2 + 3 && d < bd) { bd = d; best = G.ecls[e]; }
        }
      }
    }
    return best;
  }

  return { load, route, classAt, ready: () => Boolean(G) };
})();
