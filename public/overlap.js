'use strict';

/*
  Route overlap check for admins: #/admin/overlap

  Every route line of a day drawn on the city map in its own colour, with a list of the
  lines that share stops or streets, so two buses aren't covering the same area.

  - A line is a route's name without its run (lineOf): "Route 14 AM" and "Route 14 PM" are
    one line, drawn in one colour and never compared with each other.
  - Only the stretch where a bus picks up counts, from its first street stop to its last.
    Driving out from the lot and in to school (dashed on the map) goes along the same main
    roads for every bus, so it isn't an overlap.
  - Shared streets are neighbourhood streets and main roads. The avenues and the beltway are
    through roads and don't count. Shared stretches shorter than OVL_MIN_SHARED are crossings.
  - Stops of two lines within OVL_SAME_STOP metres of each other, or with the same name, are
    the same stop. A stop that another line drives straight past is listed too.
*/

const OVL_COLORS = ['#2563eb', '#d97706', '#7c3aed', '#059669', '#db2777', '#0891b2', '#65a30d', '#4f46e5', '#b45309', '#0f766e', '#c026d3', '#475569'];
const OVL_STEP = 4;          // metres between samples along a drive
const OVL_CELL = 8;          // samples in the same or a neighbouring 8 m square are the same spot
const OVL_SAME_STOP = 30;    // metres
const OVL_MIN_SHARED = 60;   // metres

const ovlKey = (x, y) => (Math.floor(x / OVL_CELL) + 4096) * 8192 + Math.floor(y / OVL_CELL) + 4096;
function ovlNear(set, x, y) {
  const bx = Math.floor(x / OVL_CELL) + 4096, by = Math.floor(y / OVL_CELL) + 4096;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) if (set.has((bx + dx) * 8192 + by + dy)) return true;
  }
  return false;
}
const ovlNorm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ovlLength = (m) => (m < 300 ? `${Math.max(10, Math.round(m * 3.28084 / 10) * 10)} ft` : `${(m / 1609.344).toFixed(1)} mi`);

// points every OVL_STEP metres along a line
function ovlSamples(path) {
  if (path.length === 1) return [path[0]];
  const out = [];
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1], [bx, by] = path[i];
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / OVL_STEP));
    for (let j = i === 1 ? 0 : 1; j <= n; j++) out.push([ax + (bx - ax) * j / n, ay + (by - ay) * j / n]);
  }
  return out;
}

// The streets a line picks up along, each counted once (an AM and a PM run on the
// same streets, or a bus coming back the way it went): pieces of line plus a lookup set.
function ovlCoverage(paths) {
  const set = new Set();
  const pieces = [];
  for (const path of paths) {
    const lag = []; // the last 40 m are always close by, so they join the set late
    let cur = null;
    for (const p of ovlSamples(path)) {
      if (ovlNear(set, p[0], p[1])) cur = null;
      else {
        if (!cur) pieces.push(cur = []);
        cur.push(p);
      }
      lag.push(p);
      if (lag.length > 10) { const q = lag.shift(); set.add(ovlKey(q[0], q[1])); }
    }
    for (const q of lag) set.add(ovlKey(q[0], q[1]));
  }
  let metres = 0;
  for (const piece of pieces) for (let i = 1; i < piece.length; i++) metres += Math.hypot(piece[i][0] - piece[i - 1][0], piece[i][1] - piece[i - 1][1]);
  return { set, pieces, metres };
}

// the named street a spot is on
function ovlStreet(D, x, y) {
  return NQMap.streetAt(D, x, y, 3) || '';
}

/* ---------------------------------------------------------------- the day's lines */

// One run's drive: dashed out from the lot and in to school, solid while picking up.
function ovlRun(r) {
  const lot = hasXY(r.depot) ? r.depot : null;
  const placed = (r.stops || []).filter(hasXY);
  const pm = r.run === 'PM';
  const pts = [pm ? null : lot, ...placed, pm ? lot : null].filter(Boolean);
  const street = (p) => p !== lot && p.type !== 'School';
  const i0 = pts.findIndex(street);
  let i1 = -1;
  for (let i = pts.length - 1; i >= 0; i--) if (street(pts[i])) { i1 = i; break; }
  const paths = [];
  let routed = true;
  const add = (seg, dash) => {
    if (seg.length < 2) return null;
    const res = NQRoads.route(seg);
    routed = routed && res.routed;
    paths.push({ pts: res.path, dash });
    return res.path;
  };
  let pickup = null;
  if (i0 < 0) add(pts, true);
  else {
    add(pts.slice(0, i0 + 1), true);
    pickup = add(pts.slice(i0, i1 + 1), false) || [[pts[i0].x, pts[i0].y]];
    add(pts.slice(i1), true);
  }
  return { paths, pickup, routed, unplaced: (r.stops || []).length - placed.length };
}

function ovlLines(routes) {
  const byLine = new Map();
  for (const r of routes) {
    const key = lineOf(r.name) || 'Unnamed route';
    if (!byLine.has(key)) byLine.set(key, []);
    byLine.get(key).push(r);
  }
  return [...byLine.keys()].sort(naturalSort).map((name, i) => {
    const runs = byLine.get(name).sort((p, q) => (minutesOf(p.reportTime) ?? 0) - (minutesOf(q.reportTime) ?? 0));
    const color = OVL_COLORS[i % OVL_COLORS.length];
    const drives = runs.map(ovlRun);
    const stops = new Map(), schools = new Map(), lots = new Map();
    for (const r of runs) {
      for (const s of r.stops || []) {
        const xy = hasXY(s);
        const key = s.type === 'School' ? ovlNorm(s.name) || `${Math.round(s.x)},${Math.round(s.y)}` : ovlNorm(s.name) || (xy ? `${Math.round(s.x)},${Math.round(s.y)}` : '');
        if (!key) continue;
        if (s.type === 'School') { if (xy && !schools.has(key)) schools.set(key, { x: s.x, y: s.y, kind: 'school', title: s.name || 'School' }); continue; }
        if (!stops.has(key)) stops.set(key, { name: s.name || 'Stop', x: s.x, y: s.y, xy });
      }
      if (hasXY(r.depot)) lots.set(`${Math.round(r.depot.x)},${Math.round(r.depot.y)}`, { x: r.depot.x, y: r.depot.y, title: r.depot.name || 'Bus lot' });
    }
    const cov = ovlCoverage(drives.map((d) => d.pickup).filter(Boolean));
    return {
      name, color, runs,
      buses: [...new Set(runs.map((r) => r.vehicle).filter(Boolean))],
      drivers: [...new Set(runs.map((r) => r.driverName || r.username).filter(Boolean))],
      stops: [...stops.values()],
      cov,
      unplaced: drives.reduce((n, d) => n + d.unplaced, 0),
      unrouted: drives.some((d) => !d.routed),
      layer: {
        color,
        paths: drives.flatMap((d) => d.paths),
        stops: [...[...stops.values()].filter((s) => s.xy).map((s) => ({ x: s.x, y: s.y, kind: 'stop', title: `${name} · ${s.name}` })), ...schools.values()],
        lots: [...lots.values()],
      },
    };
  });
}

/* ---------------------------------------------------------------- comparing two lines */

// Stretches of a's pickup drive that b also drives along (streets and main roads only).
function ovlShared(a, b) {
  const out = [];
  for (const piece of a.cov.pieces) {
    let cur = null, miss = 0;
    const flush = () => { if (cur && cur.metres >= OVL_MIN_SHARED) out.push(cur); cur = null; miss = 0; };
    for (const [x, y] of piece) {
      const shared = ovlNear(b.cov.set, x, y) && NQRoads.classAt(x, y) <= 2;
      if (!shared) {
        if (cur && ++miss > 3) flush(); // a short gap (a missed square) doesn't end a stretch
        continue;
      }
      miss = 0;
      if (!cur) cur = { pts: [], metres: 0 };
      const last = cur.pts[cur.pts.length - 1];
      if (last) cur.metres += Math.hypot(x - last[0], y - last[1]);
      cur.pts.push([x, y]);
    }
    flush();
  }
  return out;
}

function ovlStreets(D, stretches) {
  const byName = new Map();
  for (const st of stretches) {
    const count = new Map();
    for (const [x, y] of st.pts) { const n = ovlStreet(D, x, y); if (n) count.set(n, (count.get(n) || 0) + 1); }
    const names = [...count.entries()].filter(([, c]) => c >= st.pts.length * 0.2).sort((p, q) => q[1] - p[1]).slice(0, 3).map(([n]) => n);
    const mid = st.pts[Math.floor(st.pts.length / 2)];
    const name = names.length ? names.join(' and ') : `the road by ${NQMap.describe(D, mid[0], mid[1])}`;
    if (!byName.has(name)) byName.set(name, { name, metres: 0, places: 0, parts: [] });
    const g = byName.get(name);
    g.metres += st.metres; g.places += 1; g.parts.push(st.pts);
  }
  return [...byName.values()].sort((p, q) => q.metres - p.metres);
}

function ovlSameStops(a, b) {
  const out = [];
  for (const s of a.stops) {
    const t = b.stops.find((u) => (s.xy && u.xy && Math.hypot(s.x - u.x, s.y - u.y) <= OVL_SAME_STOP) || (ovlNorm(s.name) && ovlNorm(s.name) === ovlNorm(u.name)));
    if (t) out.push({ a: s, b: t, x: s.xy ? s.x : t.x, y: s.xy ? s.y : t.y, xy: s.xy || t.xy });
  }
  return out;
}

// stops of `stopsOf` that `driver` drives straight past while picking up
function ovlPasses(driver, stopsOf, same, sharedSet) {
  const taken = new Set(same.flatMap((m) => [m.a, m.b]));
  return stopsOf.stops.filter((s) => s.xy && !taken.has(s) && ovlNear(driver.cov.set, s.x, s.y) && !ovlNear(sharedSet, s.x, s.y))
    .map((s) => ({ driver, owner: stopsOf, stop: s }));
}

function ovlPairs(lines, D) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i], b = lines[j];
      const same = ovlSameStops(a, b);
      const streets = ovlStreets(D, ovlShared(a, b));
      const sharedSet = new Set();
      for (const g of streets) for (const part of g.parts) for (const [x, y] of part) sharedSet.add(ovlKey(x, y));
      const passes = [...ovlPasses(a, b, same, sharedSet), ...ovlPasses(b, a, same, sharedSet)];
      const metres = streets.reduce((n, g) => n + g.metres, 0);
      if (!same.length && !streets.length && !passes.length) continue;
      out.push({ a, b, same, streets, passes, metres, tone: same.length || metres >= 400 ? 'bad' : 'warn' });
    }
  }
  return out.sort((p, q) => q.same.length - p.same.length || q.metres - p.metres || q.passes.length - p.passes.length);
}

/* ---------------------------------------------------------------- the page */

async function viewOverlap() {
  const day = adminDay();
  const [D, , routes] = await Promise.all([NQMap.load(), NQRoads.load(), api(`/admin/routes?from=${day}&to=${day}`)]);
  const lines = ovlLines(routes);
  const pairs = ovlPairs(lines, D);
  const byName = new Map(lines.map((l) => [l.name, l]));
  const placeless = lines.filter((l) => l.unplaced);
  const unrouted = lines.filter((l) => l.unrouted);

  const swatch = (l) => html`<span class="ovl-swatch" data-color="${l.color}" aria-hidden="true"></span>`;
  const pairTitle = (p) => html`${swatch(p.a)}${p.a.name} <span class="muted">and</span> ${swatch(p.b)}${p.b.name}`;
  const lineMeta = (l) => [
    l.buses.join(', '),
    l.drivers.join(', '),
    plural(l.stops.length, 'stop'),
    l.cov.metres ? `${ovlLength(l.cov.metres)} picking up` : '',
  ].filter(Boolean).join(' · ');

  const summary = !lines.length
    ? html`<div class="empty">No routes on this day.</div>`
    : pairs.length
      ? html`
        <div class="status-card tone-${pairs.some((p) => p.tone === 'bad') ? 'bad' : 'warn'}">
          <div class="status-icon">${I.alert}</div>
          <div class="status-text">
            <strong>${plural(pairs.length, 'pair')} of lines overlap</strong>
            <span>Pick one to see where on the map.</span>
          </div>
        </div>`
      : html`
        <div class="status-card tone-ok">
          <div class="status-icon">${I.check}</div>
          <div class="status-text">
            <strong>No overlaps</strong>
            <span>${lines.length === 1 ? 'Only one line runs on this day.' : 'Every line picks up on its own streets and stops.'}</span>
          </div>
        </div>`;

  return {
    title: 'Route overlap',
    wide: true,
    html: html`
      <div class="ovl-page" id="ovl">
        <aside class="ovl-side">
          <div>
            <a class="back" href="#/admin/routes">${I.back}Routes</a>
            <h1>Route overlap</h1>
            <p class="muted small">Each line in its own colour, so you can see that two buses aren’t covering the same streets.</p>
          </div>
          <div class="toolbar ovl-day">
            <button type="button" class="btn btn-small" data-day="-1" aria-label="Previous day">${I.back}</button>
            <input type="date" class="date-pick" id="ovl-day" value="${day}" aria-label="Day">
            <button type="button" class="btn btn-small" data-day="1" aria-label="Next day">${I.chevron}</button>
            ${day === state.today ? '' : html`<button type="button" class="btn btn-small" data-day="0">Today</button>`}
            <strong>${dayLabel(day)}</strong>
          </div>
          ${summary}
          ${lines.length ? html`
            <section>
              <div class="ovl-sub">
                <h2>Lines <span class="muted">${lines.length}</span></h2>
                ${lines.length > 1 ? html`<button type="button" class="btn btn-small" id="ovl-all">Show all</button>` : ''}
              </div>
              <div class="ovl-lines">
                ${lines.map((l) => html`
                  <label class="ovl-line">
                    <input type="checkbox" data-line="${l.name}" aria-label="Show ${l.name} on the map" checked>
                    ${swatch(l)}
                    <span>
                      <strong>${l.name}</strong> <span class="muted small">${l.runs.map((r) => r.run || 'Run').join(' · ')}</span>
                      <small>${lineMeta(l)}</small>
                    </span>
                  </label>`)}
              </div>
              <div class="ovl-key" aria-label="Map key">
                <span><i></i>Picking up</span>
                <span><i class="dash"></i>To school or the lot</span>
                <span><i class="red"></i>Shared</span>
              </div>
            </section>` : ''}
          ${pairs.length ? html`
            <section>
              <div class="ovl-sub"><h2>Overlaps <span class="muted">${pairs.length}</span></h2></div>
              <div class="ovl-pairs">
                ${pairs.map((p, i) => html`
                  <div class="ovl-pair tone-${p.tone}" data-pair="${i}">
                    <button type="button" class="ovl-pair-head" aria-pressed="false">
                      <span>${pairTitle(p)}</span>
                      <span class="ovl-show">Show${I.chevron}</span>
                    </button>
                    <ul>
                      ${p.same.map((m) => html`<li><span class="chip chip-bad">Same stop</span> ${m.a.name}${ovlNorm(m.a.name) === ovlNorm(m.b.name) ? '' : html` <span class="muted">(${p.b.name}: ${m.b.name})</span>`}</li>`)}
                      ${p.streets.map((g) => html`<li><span class="chip chip-warn">Same street</span> ${ovlLength(g.metres)} of ${g.name}${g.places > 1 ? html` <span class="muted">in ${g.places} places</span>` : ''}</li>`)}
                      ${p.passes.map((s) => html`<li><span class="chip chip-upcoming">Drives past</span> ${s.driver.name} passes ${s.owner.name}’s stop ${s.stop.name}</li>`)}
                    </ul>
                  </div>`)}
              </div>
            </section>` : ''}
          ${placeless.length ? html`<p class="muted small">Not on the map: ${placeless.map((l) => `${l.name} (${plural(l.unplaced, 'stop')} without a map spot)`).join(', ')}. They can’t be checked until they’re placed in the route editor.</p>` : ''}
          ${unrouted.length ? html`<p class="muted small">${unrouted.map((l) => l.name).join(', ')}: part of the drive has no road link, so it’s drawn as a straight line.</p>` : ''}
        </aside>
        <div class="ovl-map" id="ovl-map"></div>
      </div>`,
    mount(main) {
      const page = main.querySelector('#ovl');
      for (const el of page.querySelectorAll('[data-color]')) el.style.background = el.dataset.color;
      const shown = new Set(lines.map((l) => l.name));
      let picked = -1; // the overlap being looked at

      const marksFor = (p) => [
        ...p.streets.flatMap((g) => g.parts.map((pts) => ({ pts, title: `${p.a.name} and ${p.b.name} both drive ${g.name}` }))),
        ...p.same.filter((m) => m.xy).map((m) => ({ pts: [[m.x, m.y]], title: `${p.a.name} and ${p.b.name} both stop at ${m.a.name}` })),
        ...p.passes.map((s) => ({ pts: [[s.stop.x, s.stop.y]], title: `${s.driver.name} drives past ${s.owner.name}’s stop ${s.stop.name}` })),
      ];
      const layers = () => lines.filter((l) => shown.has(l.name)).map((l) => l.layer);
      const marks = () => pairs.filter((p) => shown.has(p.a.name) && shown.has(p.b.name)).flatMap(marksFor);
      const map = NQMap.create(page.querySelector('#ovl-map'), D, { layers: layers(), marks: marks() });

      const sync = ({ fit = false } = {}) => {
        for (const box of page.querySelectorAll('[data-line]')) box.checked = shown.has(box.dataset.line);
        for (const card of page.querySelectorAll('[data-pair]')) {
          const on = Number(card.dataset.pair) === picked;
          card.classList.toggle('is-picked', on);
          card.querySelector('.ovl-pair-head').setAttribute('aria-pressed', String(on));
        }
        map.setLayers(layers(), { fit });
        map.setMarks(marks());
      };
      sync();

      page.querySelector('#ovl-day').addEventListener('change', (e) => {
        if (e.target.value) { state.adminDate = e.target.value; render(); }
      });
      page.addEventListener('change', (e) => {
        const box = e.target.closest('[data-line]');
        if (!box) return;
        if (box.checked) shown.add(box.dataset.line); else shown.delete(box.dataset.line);
        picked = -1;
        sync();
      });
      page.addEventListener('click', (e) => {
        const dayBtn = e.target.closest('[data-day]');
        if (dayBtn) {
          const n = Number(dayBtn.dataset.day);
          state.adminDate = n === 0 ? state.today : addDays(day, n);
          render();
          return;
        }
        if (e.target.closest('#ovl-all')) {
          for (const l of lines) shown.add(l.name);
          picked = -1;
          sync({ fit: true });
          return;
        }
        const pairBtn = e.target.closest('[data-pair]');
        if (pairBtn) {
          const i = Number(pairBtn.dataset.pair);
          const p = pairs[i];
          if (picked === i) { // a second click goes back to every line
            for (const l of lines) shown.add(l.name);
            picked = -1;
            sync({ fit: true });
            return;
          }
          picked = i;
          shown.clear();
          shown.add(p.a.name); shown.add(p.b.name);
          sync();
          const pts = marksFor(p).flatMap((m) => m.pts);
          map.fitTo(pts.length ? pts : [...p.a.layer.stops, ...p.b.layer.stops].map((s) => [s.x, s.y]));
          if (matchMedia('(max-width: 900px)').matches) page.querySelector('#ovl-map').scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
      return () => map.destroy();
    },
  };
}

PAGES.push({ re: /^#\/admin\/overlap$/, view: viewOverlap, tab: 'a-routes', roles: ['admin'] });
