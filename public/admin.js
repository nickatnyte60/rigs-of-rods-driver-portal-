'use strict';

/*
  Admin pages for the Driver Portal (people whose role is "admin").
  Uses the helpers in app.js (html, api, state, icons, formatting) and adds its pages to PAGES.

    #/admin                  today at a glance: runs, pre-trip status, defects
    #/admin/routes           the year's routes (each runs Monday to Friday on school days)
    #/admin/routes/new       route editor (click the map to add stops)
    #/admin/routes/:id       (a route id, or a run id: a route on one day opens its route)
    #/admin/calendar         the school calendar: first and last day, days off
    #/admin/bid              the route bid: drivers rank routes, seniority decides, dispatch awards
    #/admin/trips            extra trips: post field trips and games, drivers sign up (trips.js)
    #/admin/drivers          people who can sign in
    #/admin/handbook         the driver handbook drivers read (handbook.js)
    #/admin/settings         the portal's own name and logo (settings.js)
    #/admin/drivers/new
    #/admin/drivers/:username
    #/admin/inspections      every driver's pre-trips and post-trips
    #/admin/pretrips/:id
    #/admin/posttrips/:id
    #/admin/map              the city map with any of today's routes
    #/admin/overlap          every line of a day on the map, and where they overlap (overlap.js)
*/

/* ---------------------------------------------------------------- small helpers */

const toDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function addDays(day, n) { const d = parseDay(day); d.setDate(d.getDate() + n); return toDay(d); }
const adminDay = () => state.adminDate || state.today;

// Changes one day of a route only (a sub driver, a spare bus, a note): { username, vehicle, note }.
// The route itself stays as it is for the rest of the year. Returns that day's run.
const changeDay = (run, changes) => api('/admin/runs/' + encodeURIComponent(run.id), { method: 'PUT', body: changes });

// The route a run belongs to (a run's id is its route's id and the date).
const routeIdOf = (r) => r.routeId || r.id;
const routeHref = (r) => '#/admin/routes/' + encodeURIComponent(routeIdOf(r));
const byRouteName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || String(a.reportTime).localeCompare(String(b.reportTime));

// What changed on this day only, for the run's row: "Sub for the day", "Spare bus", a note.
function dayChangeHtml(r) {
  if (!r.usual) return '';
  const parts = [];
  if (r.username !== r.usual.username) parts.push(html`<span class="chip chip-pickup" title="Usually ${r.usual.username}">Sub driver</span>`);
  if (r.vehicle !== r.usual.vehicle) parts.push(html`<span class="chip chip-pickup" title="Usually ${r.usual.vehicle}">Spare bus</span>`);
  return html`${parts.length ? html`<div class="chips day-chips">${parts}</div>` : ''}${r.dayNote ? html`<div class="day-note">${r.dayNote}</div>` : ''}`;
}

const ROLE_NAME = { driver: 'Driver', shop: 'Shop', admin: 'Admin' };
const ROLE_CHIP = { driver: 'chip-plain', shop: 'chip-pickup', admin: 'chip-today' };

const streetStops = (r) => (r.stops || []).filter((s) => s.type !== 'School');
const riderCount = (r) => streetStops(r).reduce((n, s) => n + (Number(s.riders) || 0), 0);

function pretripChip(pt) {
  if (!pt) return html`<span class="chip chip-warn">Not done</span>`;
  const v = verdict(pt);
  return html`<a class="chip chip-${v.tone}" href="#/admin/pretrips/${pt.id}">${v.tone === 'ok' ? 'Done' : v.short} · ${fmtClock(pt.submittedAt)}</a>`;
}

const minutesOf = (hhmm) => { const [h, m] = String(hhmm || '').split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null; };

// A run is overdue for its child check 20 minutes after its finish time.
function postOverdue(r) {
  if (r.date !== state.today) return r.date < state.today;
  const end = minutesOf(r.endTime);
  const now = new Date();
  return end !== null && now.getHours() * 60 + now.getMinutes() > end + 20;
}

function posttripChip(r, post) {
  if (post) {
    const v = verdict(post, 'post');
    return html`<a class="chip chip-${v.tone}" href="#/admin/posttrips/${post.id}">${v.tone === 'ok' ? 'Checked' : v.short} · ${fmtTime(post.childCheckAt)}</a>`;
  }
  return postOverdue(r) ? html`<span class="chip chip-bad">Missing</span>` : html`<span class="chip chip-plain">After run</span>`;
}

/* ---------------------------------------------------------------- overview */

async function viewAdminHome() {
  const today = state.today;
  const [routes, pretrips, posttrips, fleet, cal, bid, trips, off] = await Promise.all([
    api(`/admin/routes?from=${today}&to=${today}`), api('/admin/pretrips'), api('/admin/posttrips'), api('/shop/fleet'), api('/calendar'), api('/admin/bid'),
    api('/admin/trips'), api('/admin/timeoff/count').catch(() => null),
  ]);
  const noSchool = noSchoolReason(cal, today);
  const busOut = new Map(fleet.filter((b) => !b.inService).map((b) => [b.bus, b]));
  const openOrders = fleet.reduce((n, b) => n + b.openOrders, 0);
  const todayPts = pretrips.filter((p) => p.date === today);
  const latest = new Map(); // newest pre-trip today per driver
  for (const p of todayPts) if (!latest.has(p.username)) latest.set(p.username, p);
  const posts = postsByRun(posttrips);
  const drivers = [...new Set(routes.map((r) => r.username))];
  const done = drivers.filter((u) => latest.has(u)).length;
  const postsDone = routes.filter((r) => posts.has(r.id)).length;
  const missing = routes.filter((r) => !posts.has(r.id) && postOverdue(r));
  const runsOnOutBus = routes.filter((r) => busOut.has(r.vehicle));
  const defects = tagKinds(pretrips, posttrips).filter((p) => p.defectCount > 0 || !p.safeToOperate).slice(0, 6);

  return {
    title: 'Overview',
    layout: 'wide',
    html: html`
      <section class="page-head">
        <p class="eyebrow">${fmtDay(today, true)}</p>
        <h1>Transportation overview</h1>
      </section>
      ${missing.length ? html`
        <div class="status-card tone-bad alert-card" role="alert">
          <div class="status-icon">${I.alert}</div>
          <div class="status-text">
            <strong>No child check recorded for ${plural(missing.length, 'finished run')}</strong>
            <span>${missing.map((r) => `${r.name} (${r.driverName || r.username}, done by ${fmtTime(r.endTime)})`).join(' · ')}. Contact the driver now.</span>
          </div>
        </div>` : ''}
      <div class="stats">
        <div class="stat"><span>Runs today</span><strong>${routes.length}</strong></div>
        <div class="stat ${done < drivers.length ? 'stat-warn' : 'stat-ok'}"><span>Pre-trips done</span><strong>${done} of ${drivers.length}</strong></div>
        <div class="stat ${missing.length ? 'stat-bad' : postsDone === routes.length && routes.length ? 'stat-ok' : ''}"><span>Post-trips done</span><strong>${postsDone} of ${routes.length}</strong></div>
        <a class="stat stat-link ${runsOnOutBus.length ? 'stat-bad' : ''}" href="#/shop/buses"><span>Buses out of service</span><strong>${busOut.size}</strong><em class="muted small">${plural(openOrders, 'open work order')}</em></a>
      </div>
      ${runsOnOutBus.length ? html`
        <div class="status-card tone-bad alert-card">
          <div class="status-icon">${I.stop}</div>
          <div class="status-text">
            <strong>${plural(runsOnOutBus.length, 'run')} today ${runsOnOutBus.length === 1 ? 'uses a bus' : 'use buses'} that ${runsOnOutBus.length === 1 ? 'is' : 'are'} out of service</strong>
            <span>${runsOnOutBus.map((r) => `${r.name} (${r.vehicle})`).join(' · ')}. Assign a spare bus in the route.</span>
          </div>
        </div>` : ''}
      ${adminOffCard(off)}
      ${adminBidCard(bid, true)}
      ${adminTripsCard(trips)}

      <div class="head-row section-row">
        <h2 class="section-title">Today’s runs</h2>
        <a class="btn btn-small" href="#/admin/routes">${I.route}All routes</a>
      </div>
      ${routes.length ? html`
        <div class="table-wrap card card-flush">
          <table class="table">
            <thead><tr><th>Report</th><th>Route</th><th>Driver</th><th>Bus</th><th>Stops</th><th>Pre-trip</th><th>Post-trip</th><th></th></tr></thead>
            <tbody>
              ${routes.map((r) => html`
                <tr>
                  <td class="nowrap">${fmtTime(r.reportTime) || '—'}</td>
                  <td><strong>${r.name}</strong>${r.school ? html`<div class="muted small">${r.run === 'PM' ? 'from' : 'to'} ${r.school}</div>` : ''}${dayChangeHtml(r)}</td>
                  <td>${r.driverName || r.username}</td>
                  <td class="nowrap">${r.vehicle}${busOut.has(r.vehicle) ? html`<div><span class="chip chip-bad">Out of service</span></div>` : ''}</td>
                  <td class="nowrap">${streetStops(r).length} · ${plural(riderCount(r), 'rider')}</td>
                  <td>${pretripChip(latest.get(r.username))}</td>
                  <td>${posttripChip(r, posts.get(r.id))}</td>
                  <td class="right nowrap"><a class="btn btn-small" href="${routeHref(r)}">Edit route</a></td>
                </tr>`)}
            </tbody>
          </table>
        </div>` : noSchool ? html`<div class="empty">No school today: ${noSchool}. <a href="#/admin/calendar">School calendar</a></div>`
        : html`<div class="empty">No runs today. <a href="#/admin/routes/new">Add a route</a>.</div>`}

      <div class="head-row section-row">
        <h2 class="section-title">Recent defects</h2>
        <a class="btn btn-small" href="#/admin/inspections">${I.clipboard}All inspections</a>
      </div>
      ${defects.length
        ? html`<div class="list">${defects.map(adminInspectionRow)}</div>`
        : html`<div class="empty">No defects reported.</div>`}`,
  };
}

/* ---------------------------------------------------------------- routes list */

// One line about the school year for the Routes page: its dates, school days, and the next break.
function schoolYearHtml(cal) {
  const today = state.today;
  const why = noSchoolReason(cal, today);
  const nextOff = (cal.off || []).find((o) => o.to >= today && (!cal.last || o.from <= cal.last));
  const head = cal.first && cal.last
    ? `School year ${fmtLongDay(cal.first)} – ${fmtLongDay(cal.last)}`
    : 'No school calendar yet: routes run every weekday';
  const bits = [];
  if (cal.schoolDays) bits.push(plural(cal.schoolDays, 'school day'));
  bits.push(why ? `No school today (${why})` : 'School today');
  if (nextOff && nextOff.from > today) bits.push(`Next day off: ${nextOff.label || 'Day off'}, ${fmtSpan(nextOff.from, nextOff.to)}`);
  if (!cal.first || !cal.last) bits.push('Set the first and last day, holidays and breaks');
  return html`
    <a class="status-card tone-plain cal-card" href="#/admin/calendar">
      <div class="status-icon">${I.calendar}</div>
      <div class="status-text"><strong>${head}</strong><span>${bits.join(' · ')}</span></div>
      <span class="btn btn-small">School calendar</span>
    </a>`;
}

async function viewAdminRoutes() {
  const [routes, cal, bid] = await Promise.all([api('/admin/routes'), api('/admin/calendar'), api('/admin/bid')]);
  routes.sort(byRouteName);
  const byId = new Map(routes.map((r) => [r.id, r]));

  return {
    title: 'Routes',
    layout: 'wide',
    html: html`
      <div id="admin-routes">
        <section class="page-head head-row">
          <div>
            <h1>Routes</h1>
            <p class="muted">Set up once for the school year. Every route runs Monday to Friday on each school day.
              For one day only (a sub driver, a spare bus, a note), use the <a href="#/admin/roster">Roster</a> or the <a href="#/admin/buses">Bus roster</a>.</p>
          </div>
          <div class="actions">
            <a class="btn" href="#/admin/map">${I.map}City map</a>
            <a class="btn" href="#/admin/overlap">${I.route}Overlap check</a>
            <a class="btn" href="#/admin/routes/print">${I.print}Route sheets</a>
            <a class="btn btn-primary" href="#/admin/routes/new">${I.plus}New route</a>
          </div>
        </section>
        ${schoolYearHtml(cal)}
        ${routes.length ? adminBidCard(bid) : ''}
        ${routes.length ? html`
          <div class="table-wrap card card-flush">
            <table class="table">
              <thead><tr><th>Route</th><th>Report</th><th>Driver</th><th>Bus</th><th>Stops</th><th>Distance</th><th></th></tr></thead>
              <tbody>
                ${routes.map((r) => html`
                  <tr>
                    <td><a href="${routeHref(r)}"><strong>${r.name}</strong></a>${r.school ? html`<div class="muted small">${r.run === 'PM' ? 'from' : 'to'} ${r.school}</div>` : ''}</td>
                    <td class="nowrap">${fmtTime(r.reportTime) || '—'}</td>
                    <td>${r.driverName || html`<span class="muted">${r.username} (removed)</span>`}</td>
                    <td class="nowrap">${r.vehicle}</td>
                    <td class="nowrap">${streetStops(r).length} · ${plural(riderCount(r), 'rider')}</td>
                    <td class="nowrap">${r.estMiles ? `${fmtMiles(r.estMiles)} mi` : '—'}</td>
                    <td class="right nowrap">
                      <a class="btn btn-small" href="${routeHref(r)}">Edit</a>
                      <button type="button" class="btn btn-small btn-danger" data-delete="${r.id}" aria-label="Delete ${r.name}">Delete</button>
                    </td>
                  </tr>`)}
              </tbody>
            </table>
          </div>` : html`<div class="empty">No routes yet. <a href="#/admin/routes/new">Add the first one</a>: you set it up once and it runs every school day.</div>`}
      </div>`,
    mount(main) {
      main.querySelector('#admin-routes').addEventListener('click', async (e) => {
        const delBtn = e.target.closest('[data-delete]');
        if (!delBtn) return;
        const r = byId.get(delBtn.dataset.delete);
        if (!confirm(`Delete ${r.name} for the whole school year? Its changes for single days go too. Past inspections and rider marks are kept. This can't be undone.`)) return;
        try {
          await api('/admin/routes/' + encodeURIComponent(r.id), { method: 'DELETE' });
          state.flash = `Deleted ${r.name}.`;
          render();
        } catch (ex) { if (!(ex instanceof AuthError)) alert(ex.message); }
      });
    },
  };
}

/* ---------------------------------------------------------------- school calendar */

async function viewAdminCalendar() {
  const cal = await api('/admin/calendar');
  const off = (cal.off || []).map((o) => ({ ...o }));
  if (!off.length) off.push({ label: '', from: '', to: '' });

  const offRow = (o, i) => html`
    <li class="off-row" data-i="${i}">
      <label class="grow">What <input data-f="label" maxlength="60" value="${o.label}" placeholder="Thanksgiving break" aria-label="Day off ${i + 1}: name"></label>
      <label>First day <input type="date" data-f="from" value="${o.from}" aria-label="Day off ${i + 1}: first day"></label>
      <label>Last day <input type="date" data-f="to" value="${o.to}" aria-label="Day off ${i + 1}: last day (empty for one day)"></label>
      <button type="button" class="btn btn-small btn-ghost" data-remove="${i}" aria-label="Remove ${o.label || 'this day off'}">Remove</button>
    </li>`;

  return {
    title: 'School calendar',
    layout: 'wide',
    html: html`
      <div id="calendar-page">
        <a class="back" href="#/admin/routes">${I.back}Routes</a>
        <section class="page-head">
          <h1>School calendar</h1>
          <p class="muted">Every route runs Monday to Friday on each school day, from the first day of school to the last.
            Add holidays and breaks as days off: no route runs on them.</p>
        </section>
        <div class="cal-layout">
          <form id="cal-form" class="card" novalidate>
            <div class="grid-2">
              <div class="field">
                <label for="c-first">First day of school</label>
                <input type="date" id="c-first" value="${cal.first}">
              </div>
              <div class="field">
                <label for="c-last">Last day of school</label>
                <input type="date" id="c-last" value="${cal.last}">
              </div>
            </div>
            <div class="section-head">
              <h2 class="card-title">Days off</h2>
              <button type="button" class="btn btn-small" id="add-off">${I.plus}Add day off</button>
            </div>
            <p class="muted small">For one day, leave the last day empty.</p>
            <ol class="off-list" id="off-list"></ol>
            <p class="muted small" id="cal-count" aria-live="polite"></p>
            <div class="form-error" id="cal-error" role="alert" hidden></div>
            <div class="form-actions">
              <a class="btn btn-ghost" href="#/admin/routes">Cancel</a>
              <button type="submit" class="btn btn-primary btn-lg">Save calendar</button>
            </div>
          </form>
          <section class="card year-view" aria-label="The school year">
            <div class="year-legend">
              <span><i class="cal-key day-school"></i>School day</span>
              <span><i class="cal-key day-off"></i>Day off</span>
              <span><i class="cal-key day-out"></i>No school</span>
            </div>
            <div class="months" id="months"></div>
          </section>
        </div>
      </div>`,
    mount(main) {
      const page = main.querySelector('#calendar-page');
      const form = page.querySelector('#cal-form');
      const list = page.querySelector('#off-list');
      const errBox = page.querySelector('#cal-error');
      const count = page.querySelector('#cal-count');
      const months = page.querySelector('#months');
      let dirty = false;

      const current = () => ({
        first: form.querySelector('#c-first').value,
        last: form.querySelector('#c-last').value,
        off: off.filter((o) => o.from || o.to).map((o) => ({ label: o.label.trim(), from: o.from || o.to, to: o.to || o.from })),
      });

      const renderList = () => { list.innerHTML = off.map(offRow).join(''); };

      // Month grids from the first to the last day (or this month and the next 9 without them).
      const renderYear = () => {
        const c = current();
        const start = parseDay(c.first || state.today);
        const end = c.last && c.last >= (c.first || '') ? parseDay(c.last) : new Date(start.getFullYear(), start.getMonth() + 10, 0);
        const parts = [];
        let school = 0;
        for (let m = new Date(start.getFullYear(), start.getMonth(), 1), n = 0; m <= end && n < 14; m = new Date(m.getFullYear(), m.getMonth() + 1, 1), n++) {
          const cells = [];
          for (let i = 0; i < m.getDay(); i++) cells.push('<span></span>');
          const days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
          for (let d = 1; d <= days; d++) {
            const day = toDay(new Date(m.getFullYear(), m.getMonth(), d));
            const why = noSchoolReason(c, day);
            const inYear = (!c.first || day >= c.first) && (!c.last || day <= c.last);
            if (!why) school++;
            // a weekday in the school year with no school is a day off; weekends and summer are grey
            const cls = !why ? 'day-school' : inYear && why !== 'Weekend' ? 'day-off' : 'day-out';
            cells.push(html`<span class="${cls}${day === state.today ? ' day-today' : ''}" title="${fmtDay(day)}${why ? ` · ${why}` : ' · School day'}">${d}</span>`.s);
          }
          parts.push(html`<div class="month"><h3>${m.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h3>
            <div class="month-grid"><b>S</b><b>M</b><b>T</b><b>W</b><b>T</b><b>F</b><b>S</b>${raw(cells.join(''))}</div></div>`.s);
        }
        months.innerHTML = parts.join('');
        count.textContent = c.first && c.last
          ? `${plural(school, 'school day')} from ${fmtLongDay(c.first)} to ${fmtLongDay(c.last)}.`
          : 'Set the first and last day of school to count the school days.';
      };

      list.addEventListener('input', (e) => {
        const row = e.target.closest('[data-i]');
        if (!row || !e.target.dataset.f) return;
        off[Number(row.dataset.i)][e.target.dataset.f] = e.target.value;
        dirty = true;
        renderYear();
      });
      form.addEventListener('input', (e) => { if (!e.target.closest('#off-list')) { dirty = true; renderYear(); } });
      page.addEventListener('click', (e) => {
        const rm = e.target.closest('[data-remove]');
        if (rm) { off.splice(Number(rm.dataset.remove), 1); dirty = true; renderList(); renderYear(); return; }
        if (e.target.closest('#add-off')) {
          off.push({ label: '', from: '', to: '' });
          renderList();
          list.querySelector(`[data-i="${off.length - 1}"] [data-f="label"]`).focus();
          return;
        }
        if (e.target.closest('a[href]') && dirty && !confirm('Leave without saving the calendar?')) e.preventDefault();
      });

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        const c = current();
        const problem = c.first && c.last && c.last < c.first ? 'The last day of school is before the first.'
          : c.off.find((o) => o.to < o.from) ? `${c.off.find((o) => o.to < o.from).label || 'A day off'}: the last day is before the first.`
          : off.find((o) => o.label.trim() && !o.from && !o.to) ? `${off.find((o) => o.label.trim() && !o.from && !o.to).label}: pick the date.`
          : null;
        if (problem) { errBox.textContent = problem; errBox.hidden = false; return; }
        const submit = form.querySelector('button[type=submit]');
        submit.disabled = true;
        try {
          const saved = await api('/admin/calendar', { method: 'PUT', body: c });
          dirty = false;
          state.flash = saved.schoolDays ? `Calendar saved: ${plural(saved.schoolDays, 'school day')}.` : 'Calendar saved.';
          location.hash = '#/admin/routes';
        } catch (ex) {
          if (ex instanceof AuthError) return;
          errBox.textContent = ex.message;
          errBox.hidden = false;
          submit.disabled = false;
        }
      });

      renderList();
      renderYear();
    },
  };
}

/* ---------------------------------------------------------------- route editor */

async function viewAdminRouteEdit(id) {
  const isNew = !id;
  const [mapData, people, original] = await Promise.all([
    NQMap.load(),
    api('/admin/drivers'),
    isNew ? Promise.resolve(null) : api('/admin/routes/' + encodeURIComponent(id)),
  ]);
  const drivers = people.filter((p) => p.role === 'driver');
  const places = mapData.places.slice().sort((a, b) => a.name.localeCompare(b.name));
  const defaultLot = busLot(mapData);
  const routeId = original ? original.id : null; // the link may name one day's run of it
  const r = original ? JSON.parse(JSON.stringify(original)) : {
    username: drivers.length ? drivers[0].username : '', run: 'AM', name: '', vehicle: '', school: '',
    reportTime: '', departTime: '', endTime: '', estMiles: 0, notes: '',
    depot: defaultLot ? { name: defaultLot.name, x: defaultLot.x, y: defaultLot.y } : null,
    dispatcher: { name: 'Transportation office', phone: '' }, stops: [],
  };
  const stops = (r.stops || []).map((s) => ({ type: s.type, name: s.name, time: s.time || '', riders: s.riders || 0, notes: s.notes || '', house: s.house || '', x: s.x, y: s.y, auto: false }));
  const lotIndex = r.depot ? places.findIndex((p) => p.name === r.depot.name) : -1;
  const knownDriver = drivers.some((d) => d.username === r.username);
  const schools = mapData.places.filter((p) => p.kind === 'school').map((p) => p.name);

  return {
    title: isNew ? 'New route' : `Edit ${r.name}`,
    layout: 'wide',
    html: html`
      <div id="route-editor">
        <a class="back" href="#/admin/routes" data-leave>${I.back}Routes</a>
        <section class="page-head head-row">
          <div>
            <h1>${isNew ? 'New route' : r.name}</h1>
            <p class="muted">Click the map to add a stop at that spot, or add one by its address. Drag a stop to move it.</p>
            <p class="muted small">This route runs Monday to Friday on every school day (<a href="#/admin/calendar" data-leave>school calendar</a>).
              Changes here apply to the whole year. For one day only, use the <a href="#/admin/roster" data-leave>Roster</a>.</p>
          </div>
          ${isNew ? '' : html`<div class="actions">
            <a class="btn" href="#/admin/routes/${encodeURIComponent(routeId)}/print" data-leave>${I.print}Route sheet</a>
          </div>`}
        </section>
        <div class="editor">
          <form id="route-form" class="editor-form" novalidate>
            <fieldset class="card">
              <legend>Run</legend>
              <div class="grid-2">
                <div class="field">
                  <label for="f-driver">Driver</label>
                  <select id="f-driver" class="select" required>
                    ${!knownDriver && r.username ? html`<option value="${r.username}" selected>${r.username} (removed)</option>` : ''}
                    ${drivers.map((d) => html`<option value="${d.username}" ${d.username === r.username ? raw('selected') : ''}>${d.name}</option>`)}
                  </select>
                </div>
                <div class="field">
                  <label for="f-name">Route name</label>
                  <input id="f-name" maxlength="60" value="${r.name}" placeholder="Route 14 AM" required>
                </div>
                <div class="field">
                  <label for="f-run">Run</label>
                  <select id="f-run" class="select">
                    <option value="AM" ${r.run === 'AM' ? raw('selected') : ''}>AM: lot to school</option>
                    <option value="PM" ${r.run === 'PM' ? raw('selected') : ''}>PM: school to lot</option>
                    <option value="" ${!r.run ? raw('selected') : ''}>Other</option>
                  </select>
                </div>
                <div class="field">
                  <label for="f-bus">Bus</label>
                  <input id="f-bus" maxlength="20" value="${r.vehicle}" placeholder="Bus 14" required>
                </div>
                <div class="field">
                  <label for="f-school">School</label>
                  <input id="f-school" maxlength="80" value="${r.school}" list="school-list">
                  <datalist id="school-list">${schools.map((s) => html`<option value="${s}"></option>`)}</datalist>
                </div>
                <div class="field">
                  <label for="f-lot">Bus lot</label>
                  <select id="f-lot" class="select">
                    <option value="-1">None</option>
                    ${lotIndex < 0 && r.depot ? html`<option value="custom" selected>${r.depot.name}</option>` : ''}
                    ${places.map((p, i) => html`<option value="${i}" ${i === lotIndex ? raw('selected') : ''}>${p.name}</option>`)}
                  </select>
                </div>
                <div class="field">
                  <label for="f-dispatch">Dispatch phone</label>
                  <input id="f-dispatch" maxlength="30" value="${(r.dispatcher && r.dispatcher.phone) || ''}" inputmode="tel">
                </div>
              </div>
              <div class="grid-3 times">
                <div class="field"><label for="f-report">Report</label><input type="time" id="f-report" value="${r.reportTime}"></div>
                <div class="field"><label for="f-depart">Depart</label><input type="time" id="f-depart" value="${r.departTime}"></div>
                <div class="field"><label for="f-end">Finish</label><input type="time" id="f-end" value="${r.endTime}"></div>
              </div>
              <div class="field">
                <label for="f-notes">Dispatch notes <span class="muted">(drivers see these every day)</span></label>
                <textarea id="f-notes" rows="2" maxlength="600">${r.notes}</textarea>
              </div>
            </fieldset>

            <fieldset class="card">
              <div class="section-head">
                <legend>Stops</legend>
                <div class="section-actions">
                  <button type="button" class="btn btn-small" id="reverse-stops" title="Reverse the order and swap pickups and drop-offs">Reverse</button>
                  <button type="button" class="btn btn-small" id="add-stop">${I.plus}Stop without map</button>
                </div>
              </div>
              <p class="muted small" id="route-summary"></p>
              <div class="add-address">
                <div class="field">
                  <label for="f-address">Add a stop by address</label>
                  <input id="f-address" maxlength="80" placeholder="10 Kendall Rd" autocomplete="off" list="address-list" aria-describedby="address-note">
                  <datalist id="address-list"></datalist>
                </div>
                <button type="button" class="btn" id="add-address">${I.plus}Add</button>
              </div>
              <p class="muted small add-address-note" id="address-note" role="status"></p>
              <ol class="stop-edit-list" id="stop-list"></ol>
            </fieldset>

            <div class="form-error" id="route-error" role="alert" hidden></div>
            <div class="form-actions">
              ${isNew ? html`<a class="btn btn-ghost" href="#/admin/routes" data-leave>Cancel</a>` : html`<button type="button" class="btn btn-danger" id="delete-route">Delete route</button>`}
              <button type="submit" class="btn btn-primary btn-lg">${isNew ? 'Create route' : 'Save changes'}</button>
            </div>
          </form>
          <div class="editor-map-wrap">
            <div class="editor-map" id="editor-map"></div>
            <p class="muted small map-help" id="map-help">Click the map to add stop ${stops.length + 1}.</p>
          </div>
        </div>
      </div>`,

    mount(main) {
      const page = main.querySelector('#route-editor');
      const form = page.querySelector('#route-form');
      const list = page.querySelector('#stop-list');
      const summary = page.querySelector('#route-summary');
      const help = page.querySelector('#map-help');
      const errBox = page.querySelector('#route-error');
      const $ = (sel) => form.querySelector(sel);
      let placing = -1;   // stop waiting for a spot on the map
      let metres = 0;
      let dirty = false;
      let alive = true;
      let current = null; // { overlay, index }
      let pathTimer = 0, pathSeq = 0;

      const run = () => $('#f-run').value;
      const lot = () => {
        const v = $('#f-lot').value;
        if (v === 'custom') return r.depot;
        const p = places[Number(v)];
        return p ? { name: p.name, x: p.x, y: p.y } : null;
      };

      function buildOverlay() {
        const l = lot();
        const lotPt = l && hasXY(l) ? { x: l.x, y: l.y, name: l.name, title: l.name } : null;
        const pts = [], index = [];
        stops.forEach((s, i) => {
          if (!hasXY(s)) return;
          pts.push({ x: s.x, y: s.y, label: String(i + 1), name: s.name, kind: s.type === 'School' ? 'school' : 'stop', title: `${i + 1}. ${s.name}` });
          index.push(i);
        });
        return { overlay: { stops: pts, start: run() === 'PM' ? null : lotPt, end: run() === 'PM' ? lotPt : null }, index };
      }

      function updateSummary() {
        const street = stops.filter((s) => s.type !== 'School');
        const riders = street.reduce((n, s) => n + (Number(s.riders) || 0), 0);
        const parts = [plural(stops.length, 'stop'), plural(riders, 'rider')];
        if (metres) parts.push(`${fmtDist(metres)} by street`);
        summary.textContent = parts.join(' · ');
        help.textContent = placing >= 0
          ? `Click the map to place stop ${placing + 1}. Press Esc to cancel.`
          : `Click the map to add stop ${stops.length + 1}. Drag a stop to move it.`;
        help.classList.toggle('is-placing', placing >= 0);
      }

      function refreshPath() {
        clearTimeout(pathTimer);
        pathTimer = setTimeout(async () => {
          const seq = ++pathSeq;
          try { await NQRoads.load(); } catch { return; }
          if (!alive || seq !== pathSeq) return;
          const ov = current.overlay;
          const pts = [ov.start, ...ov.stops, ov.end].filter(Boolean);
          if (pts.length < 2) { metres = 0; map.setPath(null); updateSummary(); return; }
          const res = NQRoads.route(pts);
          metres = res.metres;
          map.setPath(res.path);
          updateSummary();
        }, 120);
      }

      function refreshMap() {
        current = buildOverlay();
        map.setRoute(current.overlay, { fit: false });
        refreshPath();
      }

      function stopRow(s, i) {
        const types = ['Pickup', 'Drop-off', 'School'];
        return html`
          <li class="stop-edit${placing === i ? ' is-placing' : ''}" data-i="${i}">
            <div class="stop-edit-head">
              <span class="stop-badge${s.type === 'School' ? ' is-school' : ''}">${i + 1}</span>
              <select class="select select-small" data-f="type" aria-label="Stop ${i + 1} type">
                ${types.map((t) => html`<option ${t === s.type ? raw('selected') : ''}>${t}</option>`)}
              </select>
              <input class="grow" data-f="name" value="${s.name}" maxlength="80" placeholder="Stop name" aria-label="Stop ${i + 1} name">
              <div class="icon-btns">
                <button type="button" class="icon-btn" data-act="locate" title="Show on the map" aria-label="Show stop ${i + 1} on the map" ${hasXY(s) ? '' : raw('disabled')}>${I.map}</button>
                <button type="button" class="icon-btn" data-act="up" title="Move up" aria-label="Move stop ${i + 1} up" ${i === 0 ? raw('disabled') : ''}>↑</button>
                <button type="button" class="icon-btn" data-act="down" title="Move down" aria-label="Move stop ${i + 1} down" ${i === stops.length - 1 ? raw('disabled') : ''}>↓</button>
                <button type="button" class="icon-btn icon-btn-danger" data-act="remove" title="Remove" aria-label="Remove stop ${i + 1}">✕</button>
              </div>
            </div>
            <div class="stop-edit-row">
              <label class="is-time">Time <input type="time" data-f="time" value="${s.time}"></label>
              <label class="is-short">House no. <input data-f="house" maxlength="60" value="${s.house}" placeholder="10" autocomplete="off"></label>
              <label class="is-short">Riders <input type="number" data-f="riders" min="0" max="99" value="${s.riders}"></label>
              <label class="grow">Notes <input data-f="notes" maxlength="300" value="${s.notes}" placeholder="Anything the driver should know"></label>
            </div>
            <p class="stop-edit-where">${stopWhere(s)}</p>
          </li>`;
      }
      function stopWhere(s) {
        const h = houseOf(s);
        const at = h && NQMap.curb(mapData, h);
        const away = at && (!hasXY(s) || Math.hypot(at.x - s.x, at.y - s.y) > 20);
        return html`
          ${hasXY(s) ? html`<span class="muted small mono">${NQMap.ror(s.x, s.y)}</span>` : html`<span class="small warn-text">Not on the map yet.</span>`}
          <button type="button" class="link-btn" data-act="place">${hasXY(s) ? 'Move to a new spot' : 'Place it on the map'}</button>
          ${away ? html`<button type="button" class="link-btn" data-act="to-house">Put it at ${h.address}</button>` : ''}`;
      }

      // The house a stop's number means, when it can only mean one: a whole address, or a number
      // on a street the stop is named for ("Camp Ave & Gateway Rd" and 12). null otherwise.
      function houseOf(s) {
        const t = s.house.trim();
        if (/^\d+$/.test(t)) {
          const found = s.name.replace(/^near /, '').split(' & ')
            .flatMap((street) => (NQMap.findHouses(mapData, `${t} ${street.replace(/^\d+\s+/, '')}`) || { houses: [] }).houses);
          return found.length === 1 ? found[0] : null;
        }
        const found = NQMap.findHouses(mapData, t);
        return found && found.houses.length === 1 ? found.houses[0] : null;
      }

      function renderStops() {
        list.innerHTML = stops.length
          ? html`${stops.map(stopRow)}`.s
          : html`<li class="empty">No stops yet. Click the map where the bus should stop.</li>`.s;
        updateSummary();
      }

      function nameSpot(x, y) { return NQMap.describe(mapData, x, y); }
      function snapSpot(x, y) { return NQMap.corner(mapData, x, y) || { x, y }; }
      const tenth = (v) => Math.round(v * 10) / 10;
      // Where a click or a drop lands. A house, once its number shows, puts the stop on the street
      // out front and brings its number; anywhere else snaps to the street corner.
      function landing(x, y) {
        const h = map.showsHouses() ? NQMap.houseAt(mapData, x, y) : null;
        const p = h ? NQMap.curb(mapData, h) : snapSpot(x, y);
        return { x: tenth(p.x), y: tenth(p.y), house: h };
      }
      // Moves a stop, keeping a name or house number someone typed.
      function moveStop(s, p) {
        s.x = p.x; s.y = p.y;
        if (s.auto || !s.name) { s.name = p.house ? p.house.address : nameSpot(p.x, p.y); s.auto = true; }
        if (s.autoHouse || !s.house) { s.house = p.house ? p.house.no : ''; s.autoHouse = Boolean(p.house); }
      }
      function addHouseStop(h) {
        const p = NQMap.curb(mapData, h);
        stops.push({
          type: run() === 'PM' ? 'Drop-off' : 'Pickup', name: h.address, time: '', riders: 1, notes: '',
          house: h.no, autoHouse: true, x: tenth(p.x), y: tenth(p.y), auto: true,
        });
      }
      function typeFor(x, y) {
        const name = NQMap.placeAt(mapData, x, y);
        const place = name && mapData.places.find((p) => p.name === name);
        if (place && place.kind === 'school') return 'School';
        return run() === 'PM' ? 'Drop-off' : 'Pickup';
      }

      const map = NQMap.create(page.querySelector('#editor-map'), mapData, {
        route: null,
        editable: true,
        onMapClick(x, y) {
          const p = landing(x, y);
          if (placing >= 0 && stops[placing]) {
            moveStop(stops[placing], p);
            placing = -1;
          } else if (p.house) {
            addHouseStop(p.house);
          } else {
            const type = typeFor(p.x, p.y);
            stops.push({ type, name: nameSpot(p.x, p.y), time: '', riders: type === 'School' ? 0 : 1, notes: '', house: '', x: p.x, y: p.y, auto: true });
          }
          dirty = true;
          renderStops();
          refreshMap();
        },
        onStopMove(k, x, y) {
          const i = current.index[k];
          const s = stops[i];
          if (!s) return;
          moveStop(s, landing(x, y));
          dirty = true;
          renderStops();
          refreshMap();
          markRow(i);
        },
        onStopClick(k) { markRow(current.index[k]); },
      });

      function markRow(i) {
        for (const li of list.querySelectorAll('.stop-edit')) li.classList.toggle('is-active', Number(li.dataset.i) === i);
        const li = list.querySelector(`.stop-edit[data-i="${i}"]`);
        if (li) li.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }

      // typing in a stop row updates that stop without redrawing the list
      list.addEventListener('input', (e) => {
        const li = e.target.closest('.stop-edit');
        const f = e.target.dataset.f;
        if (!li || !f) return;
        const s = stops[Number(li.dataset.i)];
        s[f] = f === 'riders' ? Math.max(0, Math.min(99, Number(e.target.value) || 0)) : e.target.value;
        if (f === 'name') s.auto = false;
        if (f === 'house') s.autoHouse = false;
        dirty = true;
        if (f === 'name' || f === 'house') li.querySelector('.stop-edit-where').innerHTML = stopWhere(s).s;
        if (f === 'name' || f === 'riders') { updateSummary(); if (f === 'name') refreshMap(); }
      });
      list.addEventListener('change', (e) => {
        if (e.target.dataset.f === 'type') { renderStops(); refreshMap(); }
      });
      list.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-act]');
        if (!btn) return;
        const i = Number(btn.closest('.stop-edit').dataset.i);
        const act = btn.dataset.act;
        if (act === 'locate') {
          const k = current.index.indexOf(i);
          if (k >= 0) { map.focusStop(k); page.querySelector('#editor-map').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
          markRow(i);
          return;
        }
        if (act === 'place') { placing = placing === i ? -1 : i; renderStops(); return; }
        if (act === 'to-house') {
          const h = houseOf(stops[i]);
          if (!h) return;
          const p = NQMap.curb(mapData, h);
          stops[i].x = tenth(p.x); stops[i].y = tenth(p.y);
          if (stops[i].auto || !stops[i].name) { stops[i].name = h.address; stops[i].auto = true; }
          if (placing === i) placing = -1;
          dirty = true;
          renderStops();
          refreshMap();
          map.focusStop(current.index.indexOf(i));
          markRow(i);
          return;
        }
        if (act === 'up' && i > 0) [stops[i - 1], stops[i]] = [stops[i], stops[i - 1]];
        if (act === 'down' && i < stops.length - 1) [stops[i + 1], stops[i]] = [stops[i], stops[i + 1]];
        if (act === 'remove') { stops.splice(i, 1); if (placing === i) placing = -1; }
        dirty = true;
        renderStops();
        refreshMap();
      });

      // "10 Kendall Rd" and Enter: a stop out front of that house, ready for the next one
      const addr = page.querySelector('#f-address');
      const addrNote = page.querySelector('#address-note');
      const sayAddr = (text, bad) => { addrNote.textContent = text; addrNote.classList.toggle('is-bad', Boolean(bad)); };
      const orList = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} or ${list[list.length - 1]}`);
      function addByAddress() {
        const text = addr.value.trim();
        if (!text) { addr.focus(); return; }
        const found = NQMap.findHouses(mapData, text);
        if (!found) { sayAddr('Type the house number, then the street, like 10 Kendall Rd.', true); return; }
        if (!found.streets.length) { sayAddr(`No street on the map matches “${text.replace(/^#?\d+\s+/, '')}”.`, true); return; }
        if (!found.houses.length) {
          sayAddr(found.near.length ? `There is no ${found.no} there. The closest ${found.near.length === 1 ? 'is' : 'are'} ${orList(found.near.map((h) => h.address))}.`
            : `The map has no numbered houses on ${orList(found.streets.slice(0, 3))}.`, true);
          return;
        }
        if (found.houses.length > 1) { sayAddr(`Which one: ${orList(found.houses.slice(0, 4).map((h) => h.address))}?`, true); return; }
        addHouseStop(found.houses[0]);
        dirty = true;
        renderStops();
        refreshMap();
        map.focusStop(current.overlay.stops.length - 1);
        markRow(stops.length - 1);
        addr.value = '';
        sayAddr(`Added stop ${stops.length}, ${found.houses[0].address}.`);
        addr.focus({ preventScroll: true });
      }
      addr.addEventListener('input', (e) => {
        e.stopPropagation(); // not a change to the route until it is added
        sayAddr('');
        const found = NQMap.findHouses(mapData, addr.value);
        const list = found ? (found.houses.length ? found.houses : found.near).slice(0, 8) : [];
        page.querySelector('#address-list').innerHTML = html`${list.map((h) => html`<option value="${h.address}"></option>`)}`.s;
      });
      addr.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addByAddress(); } }); // Enter would save the route
      page.querySelector('#add-address').addEventListener('click', addByAddress);

      page.querySelector('#add-stop').addEventListener('click', () => {
        stops.push({ type: run() === 'PM' ? 'Drop-off' : 'Pickup', name: '', time: '', riders: 1, notes: '', house: '', auto: false });
        placing = stops.length - 1;
        dirty = true;
        renderStops();
        list.querySelector(`.stop-edit[data-i="${placing}"] [data-f="name"]`).focus();
      });
      page.querySelector('#reverse-stops').addEventListener('click', () => {
        stops.reverse();
        for (const s of stops) s.type = s.type === 'Pickup' ? 'Drop-off' : s.type === 'Drop-off' ? 'Pickup' : s.type;
        dirty = true;
        renderStops();
        refreshMap();
      });

      form.addEventListener('input', (e) => { if (!e.target.closest('#stop-list')) dirty = true; });
      $('#f-run').addEventListener('change', refreshMap);
      $('#f-lot').addEventListener('change', refreshMap);

      const onKey = (e) => { if (e.key === 'Escape' && placing >= 0) { placing = -1; renderStops(); } };
      document.addEventListener('keydown', onKey);
      const onBeforeUnload = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
      window.addEventListener('beforeunload', onBeforeUnload);
      page.addEventListener('click', (e) => {
        if (e.target.closest('[data-leave]') && dirty && !confirm('Leave without saving your changes?')) e.preventDefault();
      });

      const delBtn = page.querySelector('#delete-route');
      if (delBtn) {
        delBtn.addEventListener('click', async () => {
          if (!confirm(`Delete ${r.name} for the whole school year? Its changes for single days go too. Past inspections and rider marks are kept. This can't be undone.`)) return;
          try {
            await api('/admin/routes/' + encodeURIComponent(routeId), { method: 'DELETE' });
            dirty = false;
            state.flash = `Deleted ${r.name}.`;
            location.hash = '#/admin/routes';
          } catch (ex) { if (!(ex instanceof AuthError)) { errBox.textContent = ex.message; errBox.hidden = false; } }
        });
      }

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        const problem = !$('#f-driver').value ? ['Pick a driver.', '#f-driver']
          : !$('#f-name').value.trim() ? ['Give the route a name.', '#f-name']
          : !$('#f-bus').value.trim() ? ['Enter the bus number.', '#f-bus']
          : !stops.length ? ['Add at least one stop. Click the map where the bus should stop.', null]
          : stops.some((s) => !s.name.trim()) ? ['Every stop needs a name.', null]
          : null;
        if (problem) {
          errBox.textContent = problem[0];
          errBox.hidden = false;
          if (problem[1]) $(problem[1]).focus();
          return;
        }
        const l = lot();
        const body = {
          username: $('#f-driver').value,
          run: run(),
          name: $('#f-name').value.trim(),
          vehicle: $('#f-bus').value.trim(),
          school: $('#f-school').value.trim(),
          reportTime: $('#f-report').value,
          departTime: $('#f-depart').value,
          endTime: $('#f-end').value,
          estMiles: metres ? Math.round(metres / 160.9344) / 10 : r.estMiles || 0,
          notes: $('#f-notes').value.trim(),
          depot: l,
          dispatcher: { name: (r.dispatcher && r.dispatcher.name) || 'Transportation office', phone: $('#f-dispatch').value.trim() },
          stops: stops.map((s) => ({ type: s.type, name: s.name.trim(), time: s.time, riders: Number(s.riders) || 0, notes: s.notes.trim(), house: s.house.trim(), x: s.x, y: s.y })),
        };
        const submit = form.querySelector('button[type=submit]');
        submit.disabled = true;
        try {
          const saved = await api(isNew ? '/admin/routes' : '/admin/routes/' + encodeURIComponent(routeId), { method: isNew ? 'POST' : 'PUT', body });
          dirty = false;
          state.flash = isNew ? `${saved.name} created. It runs every school day.` : `${saved.name} saved for the school year.`;
          location.hash = '#/admin/routes';
        } catch (ex) {
          if (ex instanceof AuthError) return;
          errBox.textContent = ex.message;
          errBox.hidden = false;
          submit.disabled = false;
        }
      });

      renderStops();
      current = buildOverlay();
      map.setRoute(current.overlay);
      refreshPath();

      return () => {
        alive = false;
        clearTimeout(pathTimer);
        document.removeEventListener('keydown', onKey);
        window.removeEventListener('beforeunload', onBeforeUnload);
        map.destroy();
      };
    },
  };
}

/* ---------------------------------------------------------------- drivers */

async function viewAdminDrivers() {
  const [people, yearRoutes] = await Promise.all([api('/admin/drivers'), api('/admin/routes')]);
  const runs = new Map(); // username -> their routes this school year
  for (const r of yearRoutes) runs.set(r.username, (runs.get(r.username) || 0) + 1);
  const roleOrder = { driver: 0, shop: 1, admin: 2 };
  people.sort((a, b) => (roleOrder[a.role] - roleOrder[b.role]) || a.name.localeCompare(b.name));

  return {
    title: 'Drivers',
    layout: 'wide',
    html: html`
      <section class="page-head head-row">
        <div>
          <h1>People</h1>
          <p class="muted">Everyone who can sign in to the portal.</p>
        </div>
        <div class="actions">
          <a class="btn" href="#/admin/settings">${I.gear}Portal settings</a>
          <a class="btn" href="#/admin/handbook">${I.book}Employee Handbook</a>
          <a class="btn btn-primary" href="#/admin/drivers/new">${I.plus}Add person</a>
        </div>
      </section>
      <div class="table-wrap card card-flush">
        <table class="table">
          <thead><tr><th>Name</th><th>Username</th><th>Employee ID</th><th>Role</th><th>Seniority date</th><th>Routes</th><th></th></tr></thead>
          <tbody>
            ${people.map((p) => html`
              <tr>
                <td><strong>${p.name}</strong>${p.username === state.user.username ? html` <span class="muted small">(you)</span>` : ''}</td>
                <td class="mono">${p.username}</td>
                <td>${p.employeeId || '—'}</td>
                <td><span class="chip ${ROLE_CHIP[p.role] || 'chip-plain'}">${ROLE_NAME[p.role] || p.role}</span></td>
                <td class="nowrap">${p.role !== 'driver' ? '—' : p.seniority ? fmtLongDay(p.seniority) : html`<span class="chip chip-warn">Not set</span>`}</td>
                <td>${p.role === 'driver' ? runs.get(p.username) || 0 : '—'}</td>
                <td class="right"><a class="btn btn-small" href="#/admin/drivers/${p.username}">Edit</a></td>
              </tr>`)}
          </tbody>
        </table>
      </div>`,
  };
}

async function viewAdminDriverEdit(username) {
  const isNew = !username;
  const people = await api('/admin/drivers');
  const p = isNew ? { username: '', name: '', employeeId: '', role: 'driver', seniority: '' } : people.find((x) => x.username === username);
  if (!p) throw new Error('No one has that username.');
  const self = !isNew && p.username === state.user.username;

  return {
    title: isNew ? 'Add person' : p.name,
    html: html`
      <a class="back" href="#/admin/drivers">${I.back}Drivers</a>
      <section class="page-head">
        <h1>${isNew ? 'Add a driver, mechanic or admin' : p.name}</h1>
        ${isNew ? '' : html`<p class="muted mono">${p.username}</p>`}
      </section>
      <form id="person-form" class="card" novalidate>
        <div class="grid-2">
          <div class="field">
            <label for="p-name">Full name</label>
            <input id="p-name" maxlength="60" value="${p.name}" autocomplete="off" required>
          </div>
          <div class="field">
            <label for="p-username">Username</label>
            <input id="p-username" maxlength="32" value="${p.username}" autocomplete="off" autocapitalize="none" spellcheck="false" ${isNew ? '' : raw('readonly')} required>
          </div>
          <div class="field">
            <label for="p-emp">Employee ID <span class="muted">(optional)</span></label>
            <input id="p-emp" maxlength="20" value="${p.employeeId || ''}" autocomplete="off">
          </div>
          <div class="field">
            <label for="p-role">Role</label>
            <select id="p-role" class="select" ${self ? raw('disabled') : ''}>
              <option value="driver" ${p.role === 'driver' ? raw('selected') : ''}>Driver: their own routes, pre-trips and post-trips</option>
              <option value="shop" ${p.role === 'shop' ? raw('selected') : ''}>Shop: work orders and bus service status</option>
              <option value="admin" ${p.role === 'admin' ? raw('selected') : ''}>Admin: routes, people, inspections and the shop</option>
            </select>
          </div>
          <div class="field">
            <label for="p-sen">Seniority date <span class="muted">(drivers: route bids go earliest first)</span></label>
            <input type="date" id="p-sen" value="${p.seniority || ''}">
          </div>
          <div class="field"></div>
          <div class="field">
            <label for="p-pass">${isNew ? 'Password' : 'New password'} <span class="muted">${isNew ? '(at least 8 characters)' : '(leave blank to keep the current one)'}</span></label>
            <input id="p-pass" type="password" autocomplete="new-password" maxlength="128">
          </div>
          <div class="field">
            <label for="p-pass2">Type it again</label>
            <input id="p-pass2" type="password" autocomplete="new-password" maxlength="128">
          </div>
        </div>
        ${isNew ? '' : html`<p class="muted small">Setting a new password signs this person out on their other devices.</p>`}
        <div class="form-error" id="person-error" role="alert" hidden></div>
        <div class="form-actions">
          ${isNew || self ? html`<a class="btn btn-ghost" href="#/admin/drivers">Cancel</a>` : html`<button type="button" class="btn btn-danger" id="remove-person">Remove ${p.name}</button>`}
          <button type="submit" class="btn btn-primary btn-lg">${isNew ? 'Add person' : 'Save changes'}</button>
        </div>
      </form>`,
    mount(main) {
      const form = main.querySelector('#person-form');
      const errBox = form.querySelector('#person-error');
      const $ = (sel) => form.querySelector(sel);
      const fail = (msg, sel) => { errBox.textContent = msg; errBox.hidden = false; if (sel) $(sel).focus(); };

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        const name = $('#p-name').value.trim();
        const user = $('#p-username').value.trim().toLowerCase();
        const pass = $('#p-pass').value;
        if (!name) return fail('Enter their full name.', '#p-name');
        if (!/^[a-z0-9._-]{2,32}$/.test(user)) return fail('Usernames are 2-32 letters, numbers, dots, dashes or underscores.', '#p-username');
        if ((isNew || pass) && pass.length < 8) return fail('Passwords need at least 8 characters.', '#p-pass');
        if (pass !== $('#p-pass2').value) return fail('The two passwords don’t match.', '#p-pass2');
        const body = { name, employeeId: $('#p-emp').value.trim(), role: $('#p-role').value, seniority: $('#p-sen').value };
        if (pass) body.password = pass;
        if (isNew) body.username = user;
        try {
          await api(isNew ? '/admin/drivers' : '/admin/drivers/' + encodeURIComponent(p.username), { method: isNew ? 'POST' : 'PUT', body });
          state.flash = isNew ? `${name} can now sign in as ${user}.` : `${name} saved.`;
          location.hash = '#/admin/drivers';
        } catch (ex) { if (!(ex instanceof AuthError)) fail(ex.message); }
      });

      const remove = form.querySelector('#remove-person');
      if (remove) {
        remove.addEventListener('click', async () => {
          if (!confirm(`Remove ${p.name}? They won't be able to sign in. Their past routes and pre-trips stay.`)) return;
          try {
            await api('/admin/drivers/' + encodeURIComponent(p.username), { method: 'DELETE' });
            state.flash = `${p.name} removed.`;
            location.hash = '#/admin/drivers';
          } catch (ex) { if (!(ex instanceof AuthError)) fail(ex.message); }
        });
      }
    },
  };
}

/* ---------------------------------------------------------------- inspections (pre-trip and post-trip) */

// both kinds in one list, newest first
function tagKinds(pre, post) {
  return pre.map((p) => ({ ...p, kind: 'pre' }))
    .concat(post.map((p) => ({ ...p, kind: 'post' })))
    .sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
}

function adminInspectionRow(p) {
  const v = verdict(p, p.kind);
  const post = p.kind === 'post';
  return html`
    <a class="card row-card" href="#/admin/${p.kind}trips/${p.id}" data-id="${p.id}" data-user="${p.username}" data-kind="${p.kind}" data-flag="${v.tone === 'ok' ? '' : '1'}">
      <span class="chip ${post ? 'chip-school' : 'chip-plain'}">${post ? 'Post-trip' : 'Pre-trip'}</span>
      <div class="row-main">
        <strong>${p.driverName} · ${post && p.routeName ? `${p.routeName} · ` : ''}${dayLabel(p.date)} ${fmtClock(p.submittedAt)}</strong>
        <span class="muted">${equipment(p)} · ${fmtMiles(p.odometer)} mi${post ? ` · child check ${fmtTime(p.childCheckAt)}` : ''}</span>
      </div>
      <span class="chip chip-${v.tone}">${v.short}</span>
      <span class="card-go">${I.chevron}</span>
    </a>`;
}

async function viewAdminInspections() {
  const [pre, post] = await Promise.all([api('/admin/pretrips'), api('/admin/posttrips')]);
  const list = tagKinds(pre, post);
  const drivers = [...new Map(list.map((p) => [p.username, p.driverName])).entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  return {
    title: 'Inspections',
    layout: 'wide',
    html: html`
      <div id="admin-inspections">
        <section class="page-head head-row">
          <div>
            <h1>Inspections</h1>
            <p class="muted">Every driver’s pre-trips and post-trips, newest first.</p>
          </div>
          ${list.length ? reportBtns() : ''}
        </section>
        <div class="toolbar">
          <label class="sr-only" for="pt-kind">Kind</label>
          <select id="pt-kind" class="select">
            <option value="">Pre-trips and post-trips</option>
            <option value="pre">Pre-trips only</option>
            <option value="post">Post-trips only</option>
          </select>
          <label class="sr-only" for="pt-driver">Driver</label>
          <select id="pt-driver" class="select">
            <option value="">All drivers</option>
            ${drivers.map(([u, n]) => html`<option value="${u}">${n}</option>`)}
          </select>
          <label class="check check-inline"><input type="checkbox" id="pt-flagged"><span>Only defects and out of service</span></label>
          <span class="toolbar-gap"></span>
          <span class="muted" id="pt-count">${plural(list.length, 'inspection')}</span>
        </div>
        ${list.length ? html`<div class="list" id="pt-list">${list.map(adminInspectionRow)}</div>` : html`<div class="empty">No inspections yet.</div>`}
        <p class="empty" id="pt-none" hidden>No inspections match.</p>
      </div>`,
    mount(main) {
      const page = main.querySelector('#admin-inspections');
      // what the three filters leave on the page: the rows to show, and the words for a report
      const picked = () => {
        const kind = page.querySelector('#pt-kind').value;
        const who = page.querySelector('#pt-driver').value;
        const flagged = page.querySelector('#pt-flagged').checked;
        const rows = list.filter((p) => (!kind || p.kind === kind)
          && (!who || p.username === who)
          && (!flagged || !(p.safeToOperate && !p.defectCount)));
        return {
          kind, who, rows,
          name: who ? (drivers.find(([u]) => u === who) || [, who])[1] : '',
          filter: [kind ? (kind === 'post' ? 'Post-trips only' : 'Pre-trips only') : '',
            flagged ? 'defects and out of service only' : ''].filter(Boolean).join(' · '),
        };
      };
      const apply = () => {
        const { rows } = picked();
        const keep = new Set(rows.map((p) => `${p.kind}:${p.id}`));
        let shown = 0;
        for (const a of page.querySelectorAll('#pt-list > a')) {
          const ok = keep.has(`${a.dataset.kind}:${a.dataset.id}`);
          a.hidden = !ok;
          shown += ok;
        }
        page.querySelector('#pt-count').textContent = plural(shown, 'inspection');
        page.querySelector('#pt-none').hidden = shown > 0 || !list.length;
      };
      page.addEventListener('change', apply);
      wireReport(page, () => {
        const { kind, rows, name, filter } = picked();
        pdfInspectionList(rows, {
          kinds: kind || 'both',
          title: 'Inspections',
          who: name,
          filter,
          file: 'inspections',
        });
      });
    },
  };
}

/* ---------------------------------------------------------------- route bid */

// the page's date and time boxes (local time) <-> a moment the server stores
const hhmmOf = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const momentFrom = (day, hhmm) => new Date(`${day}T${hhmm || '15:00'}`).toISOString();
const busesOf = (l) => [...new Set(l.runs.map((r) => r.vehicle).filter(Boolean))].join(', ');
const bidCount = (bid) => `${bid.bidders} of ${plural(bid.driverCount, 'driver')} ${bid.bidders === 1 ? 'has' : 'have'} bid`;

// The route bid as a card: on the Routes page always, on the overview while one is going.
function adminBidCard(bid, onlyGoing) {
  const going = bid.state === 'open' || bid.state === 'closed';
  if (onlyGoing && !going) return '';
  let tone = 'tone-plain';
  let title = 'Route bid';
  let text = 'Drivers rank the routes they want and seniority decides. Start one before the school year, or when a route opens up.';
  if (bid.state === 'open') {
    tone = 'tone-todo';
    title = `Route bid open until ${fmtStamp(bid.closesAt)}`;
    text = `${bid.title} · ${bidCount(bid)}`;
  } else if (bid.state === 'closed') {
    tone = 'tone-warn';
    title = 'Route bid closed: award the routes';
    text = `${bid.title} · ${bidCount(bid)}`;
  } else if (bid.state === 'awarded') {
    text = `Last bid: ${bid.title}, awarded ${fmtStamp(bid.awardedAt)}. Start the next one when routes open up.`;
  }
  return html`
    <a class="status-card ${tone} link-card" href="#/admin/bid">
      <div class="status-icon">${I.medal}</div>
      <div class="status-text"><strong>${title}</strong><span>${text}</span></div>
      <span class="btn btn-small">Route bid</span>
    </a>`;
}

async function viewAdminBid() {
  const bid = await api('/admin/bid');
  const { state: st } = bid;
  const going = st === 'open' || st === 'closed';
  const lines = (bid.lines || []).slice().sort(byLineName);
  const all = bid.allLines.slice().sort(byLineName);
  const drivers = bid.drivers || [];

  const intro = html`
    <a class="back" href="#/admin/routes">${I.back}Routes</a>
    <section class="page-head">
      <h1>Route bid</h1>
      <p class="muted">Drivers rank the routes they want. When bidding closes, each driver gets their highest choice that no one
        with more seniority took, and a route nobody won stays with its driver. You check the results, change any you need to,
        and award: the routes get their new drivers right away. Each route is its AM and PM runs together.</p>
    </section>
    ${bid.noSeniority && st !== 'awarded' ? html`
      <div class="callout callout-day">
        <strong>${bid.noSeniority} of ${plural(bid.driverCount, 'driver')} ${bid.noSeniority === 1 ? 'has' : 'have'} no seniority date</strong>
        <span>They come after the drivers who have one, by name. Set seniority dates on <a href="#/admin/drivers">People</a>.</span>
      </div>` : ''}`;

  let top = '';
  if (st === 'open') {
    top = html`
      <div class="status-card tone-todo">
        <div class="status-icon">${I.clock}</div>
        <div class="status-text"><strong>Bidding is open until ${fmtStamp(bid.closesAt)}</strong><span>${bid.title} · ${bidCount(bid)} · closes ${fmtUntil(bid.closesAt)}</span></div>
        <button type="button" class="btn" id="bid-close-now">Close bidding now</button>
      </div>`;
  } else if (st === 'closed') {
    top = html`
      <div class="status-card tone-warn">
        <div class="status-icon">${I.clock}</div>
        <div class="status-text"><strong>Bidding closed ${fmtStamp(bid.closesAt)}</strong><span>${bid.title} · ${bidCount(bid)}. Check the results, change any you need to, then award the routes.</span></div>
      </div>`;
  } else if (st === 'awarded') {
    top = html`
      <div class="status-card tone-ok">
        <div class="status-icon">${I.medal}</div>
        <div class="status-text"><strong>Awarded: ${bid.title}</strong><span>${fmtStamp(bid.awardedAt)} by ${bid.awardedBy}. The routes have their new drivers.</span></div>
      </div>`;
  }
  if (going) {
    const closes = new Date(bid.closesAt);
    top = html`${top}
      <form id="bid-time" class="card bid-time" novalidate>
        <span class="field-label" id="bt-label">${st === 'open' ? 'Change when bidding closes' : 'Open bidding again until'}</span>
        <div class="close-time">
          <input type="date" id="bt-date" value="${st === 'open' ? toDay(closes) : ''}" aria-labelledby="bt-label">
          <input type="time" id="bt-time" value="${st === 'open' ? hhmmOf(closes) : '15:00'}" aria-label="Closing time">
          <button type="submit" class="btn btn-small">${st === 'open' ? 'Save' : 'Open again'}</button>
        </div>
        <div class="form-error" id="bt-error" role="alert" hidden></div>
      </form>`;
  }

  const closed = st === 'closed';
  const awarded = st === 'awarded';
  const results = lines.length ? html`
    <div class="table-wrap card card-flush">
      <table class="table bid-table">
        <thead><tr><th>Route</th><th>Bus</th><th>${awarded ? 'Was' : 'Now'}</th>${awarded ? '' : html`<th>Bids</th>`}<th>${awarded ? 'Now' : 'Goes to'}</th><th>Why</th></tr></thead>
        <tbody>
          ${lines.map((l, i) => {
            const r = l.result || {};
            return html`
              <tr data-line="${l.line}">
                <td><strong>${l.line}</strong><div class="muted small">${lineTimes(l)}</div></td>
                <td class="nowrap">${busesOf(l)}</td>
                <td>${((awarded ? l.wasNames : l.driverNames) || []).join(', ') || '—'}</td>
                ${awarded ? '' : html`<td class="nowrap">${plural(l.bids, 'bid')}${l.firstChoice ? html`<div class="muted small">${l.firstChoice} as first choice</div>` : ''}</td>`}
                <td>
                  ${closed ? html`
                    <label class="sr-only" for="aw-${i}">Driver for ${l.line}</label>
                    <select class="select select-small" id="aw-${i}" data-award="${l.line}" data-auto="${r.username || ''}">
                      ${r.username ? '' : html`<option value="">Pick a driver</option>`}
                      ${drivers.map((d) => html`<option value="${d.username}" ${d.username === r.username ? raw('selected') : ''}>${d.place}. ${d.name}</option>`)}
                    </select>
                    <div class="usual" data-dup hidden></div>`
                  : html`<strong>${r.name || '—'}</strong>`}
                </td>
                <td class="small" data-why>${awardWhy(r)}</td>
              </tr>`;
          })}
        </tbody>
      </table>
    </div>` : html`<div class="empty">None of this bid’s routes are left.</div>`;

  const driverTable = drivers.length ? html`
    <div class="table-wrap card card-flush">
      <table class="table">
        <thead><tr><th>#</th><th>Driver</th><th>Seniority date</th><th>Their list</th><th>Saved</th><th>${awarded ? 'Got' : 'Gets'}</th></tr></thead>
        <tbody>
          ${drivers.map((d) => html`
            <tr>
              <td class="nowrap">${d.place}</td>
              <td><strong>${d.name}</strong>${d.employeeId ? html`<div class="muted small">${d.employeeId}</div>` : ''}</td>
              <td class="nowrap">${d.seniority ? fmtLongDay(d.seniority) : html`<a class="chip chip-warn" href="#/admin/drivers/${d.username}">Not set</a>`}</td>
              <td>${d.picks.length ? html`<ol class="inline-picks">${d.picks.map((p) => html`<li>${p}</li>`)}</ol>` : html`<span class="chip">No bid</span>`}</td>
              <td class="nowrap small">${d.at ? fmtStamp(d.at) : ''}</td>
              <td>${d.gets.length ? d.gets.join(', ') : '—'}</td>
            </tr>`)}
        </tbody>
      </table>
    </div>` : html`<div class="empty">No drivers yet. <a href="#/admin/drivers/new">Add one</a>.</div>`;

  const week = new Date();
  week.setDate(week.getDate() + 7);
  const startForm = all.length ? html`
    <form id="bid-start" class="card bid-start" novalidate>
      <h2 class="card-title">${awarded ? 'Start the next route bid' : 'Start a route bid'}</h2>
      <div class="grid-2">
        <div class="field">
          <label for="b-title">Name</label>
          <input id="b-title" maxlength="80" placeholder="2027-28 school year" autocomplete="off" required>
        </div>
        <div class="field">
          <span class="field-label" id="b-close-label">Bidding closes</span>
          <div class="close-time">
            <input type="date" id="b-date" value="${toDay(week)}" aria-labelledby="b-close-label">
            <input type="time" id="b-time" value="15:00" aria-label="Closing time">
          </div>
        </div>
      </div>
      <div class="section-head">
        <span class="field-label">Routes up for bid</span>
        <span class="actions"><button type="button" class="btn btn-small btn-ghost" data-all="1">All</button><button type="button" class="btn btn-small btn-ghost" data-all="0">None</button></span>
      </div>
      <ul class="line-checks">
        ${all.map((l) => html`
          <li><label class="check check-inline">
            <input type="checkbox" name="bid-line" value="${l.line}" checked>
            <span><strong>${l.line}</strong> <span class="muted small">${l.driverNames.join(', ') || 'No driver'} now · ${busesOf(l)} · ${lineTimes(l)}</span></span>
          </label></li>`)}
      </ul>
      <p class="muted small">Drivers see the bid on their Home and Routes pages and can change their list until it closes.</p>
      <div class="form-error" id="bid-start-error" role="alert" hidden></div>
      <div class="form-actions"><span></span><button type="submit" class="btn btn-primary btn-lg">Open bidding</button></div>
    </form>` : html`<div class="empty">No routes yet. <a href="#/admin/routes/new">Add routes</a> first, then start a bid.</div>`;

  return {
    title: 'Route bid',
    layout: 'wide',
    html: html`
      <div id="bid-admin">
        ${intro}
        ${top}
        ${st !== 'none' ? html`
          <div class="head-row section-row">
            <h2 class="section-title">${st === 'open' ? 'Results so far' : 'Results'}</h2>
          </div>
          ${st === 'open' ? html`<p class="muted small">What drivers get if bidding closed now. They can still change their lists.</p>` : ''}
          ${results}
          ${closed && lines.length ? html`
            <div class="form-error" id="award-error" role="alert" hidden></div>
            <div class="form-actions">
              <span class="muted small">Each route gets its new driver from today on. Changes for single days stay.</span>
              <button type="button" class="btn btn-primary btn-lg" id="bid-award">Award routes</button>
            </div>` : ''}
          <h2 class="section-title">Drivers in seniority order</h2>
          ${driverTable}` : ''}
        ${going ? html`<div class="form-actions bid-cancel"><span></span><button type="button" class="btn btn-danger" id="bid-cancel">Cancel this bid</button></div>`
          : html`<div class="bid-start-wrap">${startForm}</div>`}
      </div>`,
    mount(main) {
      const page = main.querySelector('#bid-admin');
      const fail = (box, msg) => { box.textContent = msg; box.hidden = false; };
      const act = async (btn, call, flash) => {
        if (btn) btn.disabled = true;
        try {
          await call();
          state.flash = flash;
          render();
        } catch (ex) {
          if (ex instanceof AuthError) return;
          if (btn) btn.disabled = false;
          throw ex;
        }
      };

      // starting a bid
      const start = page.querySelector('#bid-start');
      if (start) {
        page.addEventListener('click', (e) => {
          const b = e.target.closest('[data-all]');
          if (b) for (const c of start.querySelectorAll('[name="bid-line"]')) c.checked = b.dataset.all === '1';
        });
        start.addEventListener('submit', async (e) => {
          e.preventDefault();
          const err = start.querySelector('#bid-start-error');
          err.hidden = true;
          const title = start.querySelector('#b-title').value.trim();
          const day = start.querySelector('#b-date').value;
          const chosen = [...start.querySelectorAll('[name="bid-line"]:checked')].map((c) => c.value);
          if (!title) { fail(err, 'Give the bid a name, like “2027-28 school year”.'); start.querySelector('#b-title').focus(); return; }
          if (!day) { fail(err, 'Pick the day bidding closes.'); return; }
          if (!chosen.length) { fail(err, 'Pick at least one route to put up for bid.'); return; }
          const closesAt = momentFrom(day, start.querySelector('#b-time').value);
          try {
            await act(start.querySelector('[type=submit]'),
              () => api('/admin/bid', { method: 'POST', body: { title, closesAt, lines: chosen } }),
              `Bidding is open until ${fmtStamp(closesAt)}. Drivers can see it now.`);
          } catch (ex) { fail(err, ex.message); }
        });
      }

      // closing time: change it, or open a closed bid again
      const timeForm = page.querySelector('#bid-time');
      if (timeForm) {
        timeForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const err = timeForm.querySelector('#bt-error');
          err.hidden = true;
          const day = timeForm.querySelector('#bt-date').value;
          if (!day) { fail(err, 'Pick the day bidding closes.'); return; }
          const closesAt = momentFrom(day, timeForm.querySelector('#bt-time').value);
          try {
            await act(timeForm.querySelector('[type=submit]'),
              () => api('/admin/bid', { method: 'PUT', body: { closesAt } }),
              `Bidding is open until ${fmtStamp(closesAt)}.`);
          } catch (ex) { fail(err, ex.message); }
        });
      }

      const closeNow = page.querySelector('#bid-close-now');
      if (closeNow) {
        closeNow.addEventListener('click', async () => {
          if (!confirm('Close bidding now? Drivers can’t change their lists after this. You can open it again.')) return;
          try {
            await act(closeNow, () => api('/admin/bid', { method: 'PUT', body: { close: true } }), 'Bidding closed. Check the results, then award the routes.');
          } catch (ex) { alert(ex.message); }
        });
      }

      const cancel = page.querySelector('#bid-cancel');
      if (cancel) {
        cancel.addEventListener('click', async () => {
          if (!confirm(`Cancel ${bid.title}? Drivers’ lists are set aside and no route changes. This can’t be undone.`)) return;
          try {
            await act(cancel, () => api('/admin/bid', { method: 'DELETE' }), 'Route bid cancelled. No routes changed.');
          } catch (ex) { alert(ex.message); }
        });
      }

      // results: dispatch can give a route to someone else before awarding
      const selects = [...page.querySelectorAll('[data-award]')];
      const nameOf = new Map(drivers.map((d) => [d.username, d.name]));
      const byLine = new Map(lines.map((l) => [l.line, l]));
      const check = () => {
        const count = new Map();
        for (const s of selects) if (s.value) count.set(s.value, [...(count.get(s.value) || []), s.dataset.award]);
        for (const s of selects) {
          const row = s.closest('tr');
          const others = (count.get(s.value) || []).filter((x) => x !== s.dataset.award);
          const dup = row.querySelector('[data-dup]');
          dup.hidden = !others.length;
          dup.textContent = others.length ? `Also gets ${others.join(', ')}` : '';
          row.querySelector('[data-why]').textContent = s.value === s.dataset.auto ? awardWhy(byLine.get(s.dataset.award).result) : s.value ? 'Picked by dispatch' : 'No bids';
        }
        return count;
      };
      for (const s of selects) s.addEventListener('change', check);
      if (selects.length) check();

      const award = page.querySelector('#bid-award');
      if (award) {
        award.addEventListener('click', async () => {
          const err = page.querySelector('#award-error');
          err.hidden = true;
          const empty = selects.find((s) => !s.value);
          if (empty) { fail(err, `Pick a driver for ${empty.dataset.award}.`); empty.focus(); return; }
          const twice = [...check().entries()].filter(([, ls]) => ls.length > 1);
          if (twice.length && !confirm(`${twice.map(([u, ls]) => `${nameOf.get(u)} gets ${ls.join(' and ')}`).join('. ')}. Award anyway?`)) return;
          if (!confirm(`Award ${plural(selects.length, 'route')}? Each one gets its new driver from today on, and drivers see the results.`)) return;
          try {
            await act(award, () => api('/admin/bid/award', { method: 'POST', body: { awards: selects.map((s) => ({ line: s.dataset.award, username: s.value })) } }),
              'Routes awarded. Drivers can see the results.');
          } catch (ex) { fail(err, ex.message); }
        });
      }
    },
  };
}

/* ---------------------------------------------------------------- map */

async function viewAdminMap() {
  // the year's routes: each one runs every school day
  const [mapData, routes] = await Promise.all([NQMap.load(), api('/admin/routes')]);
  routes.sort(byRouteName);
  return cityMap(mapData, routes, {
    linkBase: '#/admin/routes/', label: (r) => `${r.name} · ${r.driverName || r.username}`,
    lead: 'The route is drawn along the streets.', empty: 'No routes yet.',
  });
}

/* ---------------------------------------------------------------- pages */

const ADMIN_ONLY = ['admin'];
PAGES.push(
  { re: /^#\/admin$/, view: viewAdminHome, tab: 'a-home', roles: ADMIN_ONLY },
  { re: /^#\/admin\/routes$/, view: viewAdminRoutes, tab: 'a-routes', roles: ADMIN_ONLY },
  { re: /^#\/admin\/routes\/new$/, view: () => viewAdminRouteEdit(null), tab: 'a-routes', roles: ADMIN_ONLY },
  { re: /^#\/admin\/routes\/([\w-]+)$/, view: viewAdminRouteEdit, tab: 'a-routes', roles: ADMIN_ONLY },
  { re: /^#\/admin\/drivers$/, view: viewAdminDrivers, tab: 'a-drivers', roles: ADMIN_ONLY },
  { re: /^#\/admin\/drivers\/new$/, view: () => viewAdminDriverEdit(null), tab: 'a-drivers', roles: ADMIN_ONLY },
  { re: /^#\/admin\/drivers\/([\w.-]+)$/, view: viewAdminDriverEdit, tab: 'a-drivers', roles: ADMIN_ONLY },
  { re: /^#\/admin\/(inspections|pretrips|posttrips)$/, view: viewAdminInspections, tab: 'a-inspections', roles: ADMIN_ONLY },
  { re: /^#\/admin\/pretrips\/([\w-]+)$/, view: (id) => viewInspection(id, { kind: 'pre', scope: 'admin' }), tab: 'a-inspections', roles: ADMIN_ONLY },
  { re: /^#\/admin\/posttrips\/([\w-]+)$/, view: (id) => viewInspection(id, { kind: 'post', scope: 'admin' }), tab: 'a-inspections', roles: ADMIN_ONLY },
  { re: /^#\/admin\/map$/, view: viewAdminMap, tab: 'a-routes', roles: ADMIN_ONLY },
  { re: /^#\/admin\/calendar$/, view: viewAdminCalendar, tab: 'a-routes', roles: ADMIN_ONLY },
  { re: /^#\/admin\/bid$/, view: viewAdminBid, tab: 'a-routes', roles: ADMIN_ONLY },
);
