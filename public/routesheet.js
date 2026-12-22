/* Route sheets: the printable page dispatch keeps in the binder or hands to a sub driver.

   #/admin/routes/print        every route, one sheet to a page
   #/admin/routes/RT-14AM/print   one route

   A sheet is what someone needs to drive the route without the portal in front of them:
   who drives it, the bus, the school, the lot, the times, and every stop in order with its
   time, house number, riders and RoR coordinates. Two boxes add to it: "Rider names" puts each stop's
   riders under it, and "Directions" puts the turn-by-turn drive at the end. Both are off to
   start with, so the plain sheet is one page and carries no student names.

   Nothing here is editable. The sheet reads the route for the whole school year, not one
   day of it, so a sub driver covering Tuesday still gets the right stops.
*/

/* The route's riders, grouped by the stop they wait at. Students belong to a line
   ("Route 14"), which both of its runs share, so an AM and a PM sheet start from the same
   list; `elsewhere` is the ones whose stop this run doesn't make, so they aren't lost. */
function sheetRiders(route, students) {
  const line = lineOf(route.name);
  const onRun = new Set((route.stops || []).map((s) => s.name));
  const byStop = new Map();
  const elsewhere = [];
  for (const st of students) {
    if (!line || st.line !== line) continue;
    if (!onRun.has(st.stop)) { elsewhere.push(st); continue; }
    if (!byStop.has(st.stop)) byStop.set(st.stop, []);
    byStop.get(st.stop).push(st);
  }
  for (const list of byStop.values()) list.sort((a, b) => naturalSort(a.name, b.name));
  elsewhere.sort((a, b) => naturalSort(a.name, b.name));
  return { byStop, elsewhere };
}

function riderFlags(st) {
  const flags = [];
  if (st.needsAdult) flags.push('adult at the stop');
  if (st.wheelchair) flags.push('wheelchair');
  return flags.join(' · ');
}

// The riders at one stop, listed under it: name, grade, who to call, and anything to watch for.
function sheetRiderList(list) {
  if (!list || !list.length) return '';
  return html`<ul class="sheet-riders">${list.map((st) => html`
    <li>
      <span class="sheet-rider-name">${st.name}</span>${st.grade ? html` <span class="muted">${st.grade}</span>` : ''}
      ${st.phone ? html`<span class="muted small"> · ${st.guardian ? `${st.guardian} ` : ''}${st.phone}</span>` : ''}
      ${riderFlags(st) ? html`<span class="sheet-flag">${riderFlags(st)}</span>` : ''}
      ${st.notes ? html`<div class="muted small">${st.notes}</div>` : ''}
    </li>`)}</ul>`;
}

/* The map box is shaped like the drive it shows, so the route fills it instead of sitting in
   a corner of a letterbox: a run that crosses town gets a wide, short box, one that works a
   few streets gets a narrow, tall one. The box is never taller than SHEET_MAP_H of the
   sheet's width, and never flatter than SHEET_MAP_WIDE, so neither becomes a slit.

   The stops alone don't say what the map has to hold: a run often reaches its first stop by
   a road that leaves the stops' own corner of the map. So the shape is worked out again from
   the drive once the roads have loaded, and `path` is that drive. */
const SHEET_MAP_H = 0.44;      // beside the lot box: the map has the page's height to itself
const SHEET_MAP_H_WIDE = 0.32; // above it: the lot box and the notes want their share too
const SHEET_MAP_MIN = 38;      // per cent of the sheet's width
const SHEET_MAP_WIDE = 3.2;    // flattest the box gets, as width over height
const SHEET_MAP_SIDE = 62;     // wider than this and the lot box goes above the map, not beside it

function mapShape(r, path) {
  const pts = path && path.length > 1
    ? path
    : (r.stops || []).filter(hasXY).concat(hasXY(r.depot) ? [r.depot] : []).map((p) => [p.x, p.y]);
  let across = 1 / SHEET_MAP_H; // nothing to fit: fill the width
  if (pts.length > 1) {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    across = Math.max(1, Math.max(...xs) - Math.min(...xs)) / Math.max(1, Math.max(...ys) - Math.min(...ys));
  }
  const wide = across * SHEET_MAP_H * 100 >= SHEET_MAP_SIDE;
  const h = wide ? SHEET_MAP_H_WIDE : SHEET_MAP_H;
  const pct = Math.round(Math.min(100, Math.max(wide ? SHEET_MAP_SIDE : SHEET_MAP_MIN, h * across * 100)));
  return { pct, side: !wide, ratio: Math.min(SHEET_MAP_WIDE, Math.max(across, pct / 100 / h)).toFixed(3) };
}

// Shapes the box and, once it has settled, fits the drive into it again.
function shapeMapBox(box, map, shape, pts) {
  box.style.width = `${shape.pct}%`;
  box.style.aspectRatio = shape.ratio;
  const top = box.closest('.sheet-top');
  if (top) top.classList.toggle('is-side', shape.side);
  if (pts && map) requestAnimationFrame(() => map.fitTo(pts));
}

/* The directions name each stop as the table above them does: street stops numbered 1..n,
   the school by name. The map's own markers are left alone, so this works on a copy. */
function sheetDirOverlay(r) {
  const { overlay, index } = routeOverlay(r);
  let n = 0;
  const labels = (r.stops || []).map((s) => (s.type === 'School' ? '' : String(++n)));
  return { ...overlay, stops: overlay.stops.map((s, i) => ({ ...s, label: labels[index[i]] })) };
}

const sheetRunLabel = (r) => (r.run === 'AM' ? 'AM · lot to school' : r.run === 'PM' ? 'PM · school to lot' : 'Run');
const sheetFinishLabel = (r) => (r.run === 'PM' ? 'Back at lot' : r.run === 'AM' ? 'Done by' : 'Finish');
const sheetLotLabel = (r) => (r.run === 'PM' ? 'Finish at' : r.run === 'AM' ? 'Leave from' : 'Start and finish');

/* One route's sheet. `riders` is the grouped roster; names and directions only when asked. */
function routeSheet(r, riders, showNames, showDirs) {
  const stops = r.stops || [];
  const street = streetStops(r);
  const counted = riderCount(r); // the stop counts, so this matches the Riders column
  let n = 0;
  const rows = stops.map((s) => ({ s, n: s.type === 'School' ? '' : String(++n) })); // the school isn't a numbered stop
  const side = mapShape(r).side; // a tall, narrow map leaves room beside it

  return html`
    <article class="rsheet" data-sheet="${r.id}">
      <header class="sheet-head">
        <div>
          <p class="sheet-eyebrow">${brandLogo() ? html`<img class="sheet-logo" src="${brandLogo()}" alt="">` : ''}<span>${brandName()} · Route sheet</span></p>
          <h2>${r.name}</h2>
          <p class="sheet-sub">${[r.driverName || r.username, r.vehicle, r.school ? `${r.run === 'PM' ? 'from' : 'to'} ${r.school}` : ''].filter(Boolean).join(' · ')}</p>
        </div>
        <p class="sheet-run">${sheetRunLabel(r)}</p>
      </header>

      <div class="sheet-facts">
        <div><span>Report</span><strong>${fmtTime(r.reportTime) || '—'}</strong></div>
        <div><span>Depart</span><strong>${fmtTime(r.departTime) || '—'}</strong></div>
        <div><span>${sheetFinishLabel(r)}</span><strong>${fmtTime(r.endTime) || '—'}</strong></div>
        <div><span>Stops</span><strong>${street.length}</strong></div>
        <div><span>Riders</span><strong>${counted}</strong></div>
        <div><span>Distance</span><strong data-sheet-dist="${r.id}">${r.estMiles ? `about ${fmtMiles(r.estMiles)} mi` : '—'}</strong></div>
      </div>

      <div class="sheet-top ${side ? 'is-side' : ''}">
        <div class="sheet-map" data-sheet-map="${r.id}" aria-label="Map of ${r.name}"></div>
        <div class="sheet-side">
          <div class="sheet-where">
            <p><strong>${sheetLotLabel(r)}:</strong> ${r.depot && r.depot.name ? r.depot.name : 'No lot set'}${r.depot && hasXY(r.depot) ? html` <span class="mono muted small">${NQMap.ror(r.depot.x, r.depot.y)}</span>` : ''}</p>
            <p><strong>Dispatch:</strong> ${r.dispatcher && r.dispatcher.name ? r.dispatcher.name : 'Transportation office'}${r.dispatcher && r.dispatcher.phone ? ` · ${r.dispatcher.phone}` : ''}</p>
            <p class="muted small">Runs Monday to Friday on every school day.</p>
          </div>
          ${r.notes ? html`<div class="sheet-note"><strong>Dispatch notes</strong><p>${r.notes}</p></div>` : ''}
        </div>
      </div>

      ${stops.length ? html`
        <div class="sheet-table">
        <table class="sheet-stops">
          <thead>
            <tr><th class="col-n">#</th><th class="col-time">Time</th><th>Stop</th><th class="col-riders">Riders</th><th class="col-notes">Notes</th></tr>
          </thead>
          <tbody>
            ${rows.map(({ s, n: num }) => html`
              <tr class="${s.type === 'School' ? 'is-school' : ''}">
                <td class="col-n">${num}</td>
                <td class="col-time">${fmtTime(s.time) || '—'}</td>
                <td>
                  <span class="sheet-stop-name">${s.name}</span>
                  ${stopHouse(s) ? html`<span class="sheet-house">${stopHouse(s)}</span>` : ''}
                  ${s.type === 'School' ? html`<span class="sheet-tag">School</span>` : ''}
                  ${hasXY(s) ? html`<div class="mono muted small">${NQMap.ror(s.x, s.y)}</div>` : html`<div class="muted small">Not on the map</div>`}
                  ${showNames ? sheetRiderList(riders.byStop.get(s.name)) : ''}
                </td>
                <td class="col-riders">${s.type === 'School' ? '' : String(Number(s.riders) || 0)}</td>
                <td class="col-notes">${s.notes || ''}</td>
              </tr>`)}
          </tbody>
        </table>
        </div>` : html`<p class="sheet-empty">This route has no stops yet.</p>`}

      ${showNames && riders.elsewhere.length ? html`
        <div class="sheet-elsewhere">
          <strong>On ${lineOf(r.name)}, but not at a stop on this run</strong>
          ${sheetRiderList(riders.elsewhere)}
        </div>` : ''}

      <footer class="sheet-foot">
        <span>${plural(street.length, 'stop')} · ${plural(counted, 'rider')}</span>
        <span>${r.routeId || r.id}</span>
        <span>Printed ${fmtDay(state.today, true)}</span>
      </footer>

      ${showDirs ? html`
        <div class="sheet-dirs" data-sheet-dirs="${r.id}">
          <div class="sheet-dirs-head"><strong>Turn-by-turn directions · ${r.name}</strong><span class="dir-sum muted"></span></div>
          <ol class="dir-list"><li class="dir-wait muted small">Working out the drive along the streets…</li></ol>
        </div>` : ''}
    </article>`;
}

/* Keeps a picture of every map on a printable page, for the paper. */
function sheetSnapshots(page) {
  /* Printing lays the page out again at paper width. That resizes every map canvas, which
     wipes it, and the redraw only lands once the print is away, so printing the canvas
     itself gives a blank box. Each map is copied to a picture instead, and print shows the
     picture. A wiped canvas is all transparent: snapshots skip it and the last good picture
     stays, so the map on paper is the one that was on screen. */
  const wiped = (cv) => {
    try {
      const g = cv.getContext('2d');
      for (let i = 1; i <= 4; i++) {
        if (g.getImageData(Math.floor((cv.width * i) / 5), Math.floor(cv.height / 2), 1, 1).data[3]) return false;
      }
      return true;
    } catch { return true; }
  };
  const snapshot = () => {
    for (const box of page.querySelectorAll('.sheet-map')) {
      const cv = box.querySelector('canvas');
      if (!cv || !cv.width || !cv.height || wiped(cv)) continue;
      let img = box.querySelector('img');
      if (!img) { img = new Image(); img.alt = ''; box.append(img); }
      try { img.src = cv.toDataURL('image/png'); } catch { img.remove(); }
    }
  };
  // after the maps settle, and again whenever someone moves one
  let snapTimer = setTimeout(snapshot, 1200);
  const laterSnap = () => { clearTimeout(snapTimer); snapTimer = setTimeout(snapshot, 900); };
  page.addEventListener('pointerup', laterSnap);
  page.addEventListener('wheel', laterSnap, { passive: true });
  window.addEventListener('beforeprint', snapshot);
  const stopSnaps = () => { clearTimeout(snapTimer); window.removeEventListener('beforeprint', snapshot); };
  return { snapshot, laterSnap, stopSnaps };
}

/* The page itself: every route, or the one named in the link. */
async function viewRouteSheets(id) {
  const [routes, students] = await Promise.all([
    api('/admin/routes'),
    api('/admin/students').catch(() => []), // riders are a bonus; a sheet still prints without them
  ]);
  const wanted = id ? routes.filter((r) => routeIdOf(r) === id) : routes.slice().sort(byRouteName);
  if (id && !wanted.length) throw new Error('That route is gone. It may have been deleted.');

  const mapData = await NQMap.load();
  const riders = new Map(wanted.map((r) => [r.id, sheetRiders(r, students)]));
  const one = wanted.length === 1 ? wanted[0] : null;

  return {
    title: one ? `${one.name} sheet` : 'Route sheets',
    layout: 'wide',
    html: html`
      <div id="route-sheets">
        <a class="back" href="${one ? routeHref(one) : '#/admin/routes'}" data-print>${I.back}${one ? one.name : 'Routes'}</a>
        <section class="page-head head-row" data-print>
          <div>
            <h1>${one ? `${one.name} sheet` : 'Route sheets'}</h1>
            <p class="muted">${one
              ? 'For the binder, or to hand to a sub driver. It prints on its own page.'
              : `${plural(wanted.length, 'route')}, one sheet to a page. Print the lot for the binder.`}</p>
          </div>
          ${wanted.length ? html`<div class="actions">
            <label class="sheet-toggle"><input type="checkbox" id="sheet-names"> Rider names</label>
            <label class="sheet-toggle"><input type="checkbox" id="sheet-dirs"> Directions</label>
            <button type="button" class="btn btn-primary" id="sheet-print">${I.print}Print</button>
          </div>` : ''}
        </section>
        ${wanted.length ? html`<div class="sheets" id="sheets">${wanted.map((r) => routeSheet(r, riders.get(r.id), false, false))}</div>`
          : html`<div class="empty">No routes yet. <a href="#/admin/routes/new">Add the first one</a>.</div>`}
      </div>`,

    mount(main) {
      const page = main.querySelector('#route-sheets');
      if (!wanted.length) return undefined;
      const maps = [];
      const stops = [];

      const { snapshot, laterSnap, stopSnaps } = sheetSnapshots(page);

      // Each sheet gets its own map, with the route drawn along the streets.
      const drawMaps = () => {
        for (const r of wanted) {
          const box = page.querySelector(`[data-sheet-map="${CSS.escape(r.id)}"]`);
          if (!box) continue;
          const { overlay } = routeOverlay(r);
          // shaped here, not in the markup: the portal's CSP ignores a style attribute
          shapeMapBox(box, null, mapShape(r));
          // the box is shaped to the route, so it needs almost no padding around it
          const map = NQMap.create(box, mapData, { route: overlay, wheel: 'ctrl', fitPad: 16 });
          maps.push(map);
          stops.push(addStreetPath(map, overlay, (res) => {
            const el = page.querySelector(`[data-sheet-dist="${CSS.escape(r.id)}"]`);
            if (el && res.routed) el.textContent = `${fmtDist(res.metres)} by street`;
            fillDirections(page.querySelector(`[data-sheet-dirs="${CSS.escape(r.id)}"]`), mapData, sheetDirOverlay(r));
            shapeMapBox(box, map, mapShape(r, res.path), res.path); // now the whole drive is known
            laterSnap(); // the route line only follows the streets once this lands
          }));
        }
      };
      const clearMaps = () => {
        for (const s of stops.splice(0)) s();
        for (const m of maps.splice(0)) m.destroy();
      };
      drawMaps();

      // Rider names and directions are off to start with: either box redraws the sheets.
      const names = page.querySelector('#sheet-names');
      const dirs = page.querySelector('#sheet-dirs');
      const redraw = () => {
        clearMaps();
        page.querySelector('#sheets').innerHTML =
          html`${wanted.map((r) => routeSheet(r, riders.get(r.id), names.checked, dirs.checked))}`.s;
        drawMaps();
        laterSnap();
      };
      names.addEventListener('change', redraw);
      dirs.addEventListener('change', redraw);
      page.querySelector('#sheet-print').addEventListener('click', () => { snapshot(); window.print(); });

      return () => {
        stopSnaps();
        clearMaps();
      };
    },
  };
}

// These come before admin.js's #/admin/routes/<id>, so that "print" isn't read as a route id.
PAGES.unshift(
  { re: /^#\/admin\/routes\/print$/, view: () => viewRouteSheets(null), tab: 'a-routes', roles: ['admin'] },
  { re: /^#\/admin\/routes\/([\w-]+)\/print$/, view: viewRouteSheets, tab: 'a-routes', roles: ['admin'] },
);
