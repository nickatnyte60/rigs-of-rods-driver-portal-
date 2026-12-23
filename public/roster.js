'use strict';

/*
  Rosters. Uses the helpers in app.js, admin.js and shop.js and adds its pages to PAGES.

  Drivers
    #/roster                    the students on their route lines: stop, grade, guardian, notes
                                (riders are marked Rode / Absent on each stop of today's route page)
  Admins
    #/admin/roster              buses and drivers: who drives which bus on each run of a day
    #/admin/buses               the bus roster: a spreadsheet with one row per bus (its AM, PM and
                                other runs and their drivers), editable in place
    #/admin/students            the rider roster as an editable spreadsheet (cells save as you go),
                                with a CSV download and paste-in from Excel / Google Sheets
    #/schools, #/admin/schools  which buses go to which school (schoolbuses.js); drivers reach it
                                from their Roster tab, dispatch from the Roster sub-menu

  A route line is a route's name without its run ("Route 14 AM" -> "Route 14"); students
  belong to a line, so one roster covers both runs on every day.
*/

const GRADES = ['PK', 'K', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];

// The street stops of a line, in morning order, taken from its routes.
function lineStops(routes, line) {
  const runs = routes.filter((r) => lineOf(r.name) === line && Array.isArray(r.stops));
  const names = [];
  const add = (stops) => { for (const s of stops) if (s.type !== 'School' && !names.includes(s.name)) names.push(s.name); };
  runs.filter((r) => r.run === 'AM').forEach((r) => add(r.stops));
  runs.filter((r) => r.run !== 'AM').forEach((r) => add(r.stops.slice().reverse())); // afternoon runs go backwards
  return names;
}

/* ---------------------------------------------------------------- spreadsheet pieces */

const gradeRank = (g) => { const i = GRADES.indexOf(g); return i < 0 ? 99 : i; };
// text order with blanks last
const cmpText = (x, y) => ((x ? 0 : 1) - (y ? 0 : 1)) || naturalSort(x || '', y || '');

// The header row: a row-number corner, then one cell per column. Columns with a key sort.
function sheetHead(cols, sort) {
  return html`<tr>
    <th class="rownum" scope="col"><span class="sr-only">Row</span></th>
    ${cols.map((c) => (c.key
      ? html`<th scope="col" data-sort="${c.key}" aria-sort="${sort.key === c.key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" class="sort-btn">${c.label}</button></th>`
      : html`<th scope="col">${c.label ? c.label : html`<span class="sr-only">Actions</span>`}</th>`))}
  </tr>`;
}

/* ---------------------------------------------------------------- driver: my roster */

const DRIVER_COLS = [
  { key: 'name', label: 'Student' }, { key: 'stop', label: 'Stop' }, { key: 'grade', label: 'Grade' },
  { label: 'Needs' }, { key: 'guardian', label: 'Guardian' }, { label: 'Phone' }, { label: 'Notes' },
];

async function viewRoster() {
  const [roster, routes] = await Promise.all([api('/roster'), api('/routes')]);
  // full routes (with stops) for each line, to put the stops in driving order
  const pick = new Map();
  for (const r of routes) {
    const line = lineOf(r.name);
    const best = pick.get(line);
    const score = (x) => Math.abs(dayDiff(x.date)) * 2 + (x.run === 'AM' ? 0 : 1);
    if (!best || score(r) < score(best)) pick.set(line, r);
  }
  const full = await Promise.all([...pick.values()].map((r) => api('/routes/' + encodeURIComponent(r.id))));
  const todays = routes.filter((r) => r.date === state.today);

  const sections = roster.lines
    .map((line) => ({ line, students: roster.students.filter((s) => s.line === line), order: lineStops(full, line), sort: { key: 'stop', dir: 1 } }))
    .filter((sec) => sec.students.length);

  const stopIndex = (sec, st) => { const i = sec.order.indexOf(st.stop); return i < 0 ? 999 : i; };
  function sortedRows(sec) {
    const { key, dir } = sec.sort;
    return sec.students.slice().sort((a, b) => {
      const c = key === 'stop' ? stopIndex(sec, a) - stopIndex(sec, b) : key === 'grade' ? gradeRank(a.grade) - gradeRank(b.grade) : cmpText(a[key], b[key]);
      return c * dir || stopIndex(sec, a) - stopIndex(sec, b) || naturalSort(a.name, b.name);
    });
  }
  const rowHtml = (sec, st, n) => html`
    <tr data-find="${`${st.name} ${st.guardian} ${st.stop}`.toLowerCase()}">
      <td class="rownum">${n}</td>
      <td class="nowrap"><strong>${st.name}</strong></td>
      <td class="nowrap">${sec.order.includes(st.stop) ? html`<span class="sheet-stopno">${sec.order.indexOf(st.stop) + 1}</span>` : ''}${st.stop || '—'}</td>
      <td class="center">${st.grade}</td>
      <td class="nowrap">${riderFlags(st)}</td>
      <td class="nowrap">${st.guardian}</td>
      <td class="nowrap">${st.phone ? html`<a href="${telUrl(st.phone)}">${st.phone}</a>` : ''}</td>
      <td class="sheet-notes">${st.notes}</td>
    </tr>`;
  const sheetHtml = (sec) => html`${sheetHead(DRIVER_COLS, sec.sort)}`;
  const bodyHtml = (sec) => html`${sortedRows(sec).map((st, i) => rowHtml(sec, st, i + 1))}`;

  return {
    title: 'Roster',
    layout: 'wide',
    html: html`
      <div id="roster-page">
        <section class="page-head head-row">
          <div>
            <h1>Rider roster</h1>
            <p class="muted">The students on your routes. Click a column to sort; tap a number to call a guardian. Mark riders on today’s route page.</p>
          </div>
          ${driverRosterTabs('riders')}
        </section>
        <div class="toolbar">
          ${roster.students.length ? html`
            <label class="sr-only" for="roster-q">Search the roster</label>
            <input id="roster-q" type="search" class="date-pick" placeholder="Search student, guardian or stop" autocomplete="off">` : ''}
          <span class="toolbar-gap"></span>
          ${todays.map((r) => html`<a class="btn btn-small" href="#/routes/${r.id}">${I.check}Mark riders: ${r.name}</a>`)}
        </div>
        ${sections.length ? sections.map((sec, k) => html`
          <section class="roster-line" data-sec="${k}">
            <h2 class="section-title">${sec.line} · ${plural(sec.students.length, 'student')}</h2>
            <div class="sheet-wrap">
              <table class="sheet sheet-read sheet-freeze">
                <thead>${sheetHtml(sec)}</thead>
                <tbody>${bodyHtml(sec)}</tbody>
              </table>
            </div>
          </section>`) : html`<div class="empty">No students are on your routes yet. Dispatch adds them to the roster.</div>`}
        <p class="empty" id="roster-none" hidden>No one matches.</p>
      </div>`,
    mount(main) {
      const page = main.querySelector('#roster-page');
      const q = page.querySelector('#roster-q');
      const filter = () => {
        const term = q ? q.value.trim().toLowerCase() : '';
        let shown = 0;
        for (const tr of page.querySelectorAll('.sheet tbody tr')) {
          const ok = !term || tr.dataset.find.includes(term);
          tr.hidden = !ok;
          shown += ok;
        }
        for (const sec of page.querySelectorAll('.roster-line')) sec.hidden = !sec.querySelector('tbody tr:not([hidden])');
        page.querySelector('#roster-none').hidden = shown > 0 || !sections.length;
      };
      if (q) q.addEventListener('input', filter);
      page.addEventListener('click', (e) => {
        const th = e.target.closest('th[data-sort]');
        if (!th) return;
        const secEl = th.closest('.roster-line');
        const sec = sections[Number(secEl.dataset.sec)];
        sec.sort = { key: th.dataset.sort, dir: sec.sort.key === th.dataset.sort ? -sec.sort.dir : 1 };
        secEl.querySelector('thead').innerHTML = sheetHtml(sec).s;
        secEl.querySelector('tbody').innerHTML = bodyHtml(sec).s;
        filter();
        const btn = secEl.querySelector(`th[data-sort="${sec.sort.key}"] button`);
        if (btn) btn.focus();
      });
    },
  };
}

/* ---------------------------------------------------------------- admin: shared header */

function rosterTabs(active) {
  return html`
    <nav class="seg seg-links" aria-label="Roster">
      <a href="#/admin/roster" ${active === 'buses' ? raw('aria-current="page"') : ''}>${I.bus}Buses and drivers</a>
      <a href="#/admin/students" ${active === 'students' ? raw('aria-current="page"') : ''}>${I.riders}Students</a>
      <a href="#/admin/schools" ${active === 'schools' ? raw('aria-current="page"') : ''}>${I.list}Buses by school</a>
      <a href="#/admin/lot" ${active === 'lot' ? raw('aria-current="page"') : ''}>${I.pin}Bus lot</a>
      <a href="#/admin/timeoff" ${active === 'timeoff' ? raw('aria-current="page"') : ''}>${I.calendar}Time off</a>
    </nav>`;
}

/* ---------------------------------------------------------------- admin: buses and drivers */

// minutes the run keeps its driver and bus busy: report time to finish time
function runWindow(r) {
  const start = minutesOf(r.reportTime) ?? minutesOf(r.departTime) ?? 0;
  const end = minutesOf(r.endTime) ?? start + 120;
  return [start, Math.max(end, start + 1)];
}

async function viewAdminRoster() {
  const day = adminDay();
  const [routes, people, fleet, cal, offList] = await Promise.all([api(`/admin/routes?from=${day}&to=${day}`), api('/admin/drivers'), api('/shop/fleet'), api('/calendar'),
    api('/admin/timeoff/day?day=' + day).catch(() => [])]);
  const drivers = people.filter((p) => p.role === 'driver').sort((a, b) => a.name.localeCompare(b.name));
  const nameOf = (u) => (people.find((p) => p.username === u) || { name: u }).name;
  // someone who called out or has the day off (timeoff.js), for a run or, with none given, at all
  const offOf = (u, r) => offList.find((o) => o.username === u && (!r || !o.part || o.part === r.run));
  const busInfo = new Map(fleet.map((b) => [b.bus, b]));
  const buses = [...new Set(fleet.map((b) => b.bus).concat(routes.map((r) => r.vehicle)))].sort(naturalSort);
  const byId = new Map(routes.map((r) => [r.id, r]));
  const noSchool = noSchoolReason(cal, day);

  const overlaps = (a, b) => { const [a0, a1] = runWindow(a), [b0, b1] = runWindow(b); return a0 < b1 && b0 < a1; };

  // the same driver or bus on two runs whose times overlap
  const clash = new Map();
  const note = (id, text) => { if (!clash.has(id)) clash.set(id, []); clash.get(id).push(text); };
  for (let i = 0; i < routes.length; i++) {
    for (let j = i + 1; j < routes.length; j++) {
      const a = routes[i], b = routes[j];
      if (!overlaps(a, b)) continue;
      if (a.username === b.username) { note(a.id, `Driver also on ${b.name}`); note(b.id, `Driver also on ${a.name}`); }
      if (a.vehicle === b.vehicle) { note(a.id, `${a.vehicle} also on ${b.name}`); note(b.id, `${b.vehicle} also on ${a.name}`); }
    }
  }
  for (const r of routes) {
    const o = offOf(r.username, r);
    if (o) note(r.id, `${nameOf(r.username)} ${o.kind === 'callout' ? 'called out' : 'is off'}`);
  }
  // buses in service with no other run at the same time as r
  const freeFor = (r) => fleet.filter((b) => b.inService && b.bus !== r.vehicle
    && !routes.some((o) => o.id !== r.id && o.vehicle === b.bus && overlaps(o, r))).map((b) => b.bus);
  const onOutBus = routes.filter((r) => busInfo.has(r.vehicle) && !busInfo.get(r.vehicle).inService);
  const runsOf = (pred) => routes.filter(pred).map((r) => r.name);

  return {
    title: 'Roster',
    layout: 'wide',
    html: html`
      <div id="admin-roster">
        <section class="page-head head-row">
          <div>
            <h1>Roster</h1>
            <p class="muted">Who drives which bus on each run, day by day. A change here is for this day only and saves as you pick;
              the route stays the same the rest of the year. To change a route for good, edit the route.</p>
          </div>
          ${rosterTabs('buses')}
        </section>
        <div class="toolbar">
          <button type="button" class="btn btn-small" data-day="-1" aria-label="Previous day">${I.back}</button>
          <input type="date" class="date-pick" id="roster-day" value="${day}" aria-label="Day">
          <button type="button" class="btn btn-small" data-day="1" aria-label="Next day">${I.chevron}</button>
          <button type="button" class="btn btn-small" data-day="0">Today</button>
          <span class="toolbar-gap"></span>
          <strong>${dayLabel(day)}</strong><span class="muted">${plural(routes.length, 'run')}</span>
        </div>

        ${onOutBus.length ? html`
          <div class="status-card tone-bad alert-card">
            <div class="status-icon">${I.stop}</div>
            <div class="status-text">
              <strong>${plural(onOutBus.length, 'run')} on a bus that’s out of service</strong>
              ${onOutBus.map((r) => {
                const free = freeFor(r);
                return html`<span>${r.name} is on ${r.vehicle}. ${free.length ? `Free at that time: ${free.join(', ')}.` : 'No other bus is free at that time.'}</span>`;
              })}
            </div>
          </div>` : ''}

        ${routes.length ? html`
          <div class="table-wrap card card-flush">
            <table class="table roster-table table-grid">
              <thead><tr><th>Report</th><th>Run</th><th>Driver</th><th>Bus</th><th>Note for this day</th><th>Check</th></tr></thead>
              <tbody>
                ${routes.map((r) => {
                  const bus = busInfo.get(r.vehicle);
                  const out = bus && !bus.inService;
                  const issues = clash.get(r.id) || [];
                  const spare = out ? freeFor(r)[0] : null;
                  const subbed = r.usual && r.username !== r.usual.username;
                  const swapped = r.usual && r.vehicle !== r.usual.vehicle;
                  return html`
                    <tr data-route="${r.id}" class="${subbed || swapped ? 'row-changed' : ''}">
                      <td class="nowrap">${fmtTime(r.reportTime) || '—'}${r.endTime ? html`<div class="muted small">to ${fmtTime(r.endTime)}</div>` : ''}</td>
                      <td><a href="${routeHref(r)}" title="Edit the route for the whole year"><strong>${r.name}</strong></a>${r.school ? html`<div class="muted small">${r.school}</div>` : ''}</td>
                      <td>
                        <label class="sr-only" for="drv-${r.id}">Driver for ${r.name} on this day</label>
                        <select id="drv-${r.id}" class="select" data-field="username">
                          ${drivers.some((d) => d.username === r.username) ? '' : html`<option value="${r.username}" selected>${r.username} (removed)</option>`}
                          ${drivers.map((d) => html`<option value="${d.username}" ${d.username === r.username ? raw('selected') : ''}>${d.name}${offOf(d.username, r) ? ' (off)' : ''}</option>`)}
                        </select>
                        ${subbed ? html`<div class="usual">Sub for this day · usually ${nameOf(r.usual.username)}</div>` : ''}
                      </td>
                      <td>
                        <label class="sr-only" for="bus-${r.id}">Bus for ${r.name} on this day</label>
                        <select id="bus-${r.id}" class="select" data-field="vehicle">
                          ${buses.map((b) => {
                            const info = busInfo.get(b);
                            return html`<option value="${b}" ${b === r.vehicle ? raw('selected') : ''}>${b}${info && !info.inService ? ' (out of service)' : ''}</option>`;
                          })}
                        </select>
                        ${swapped ? html`<div class="usual">For this day · usually ${r.usual.vehicle}</div>` : ''}
                      </td>
                      <td>
                        <label class="sr-only" for="note-${r.id}">Note for ${r.name} on this day</label>
                        <input id="note-${r.id}" class="day-note-input" data-field="note" maxlength="300" value="${r.dayNote}" placeholder="Drivers see it on this day" autocomplete="off">
                      </td>
                      <td>
                        ${out ? html`<span class="chip chip-bad">Bus out of service</span>
                          ${spare ? html`<button type="button" class="btn btn-small" data-spare="${spare}">Use ${spare}</button>` : ''}` : ''}
                        ${issues.map((t) => html`<span class="chip chip-warn">${t}</span>`)}
                        ${!out && !issues.length ? html`<span class="chip chip-ok">${I.check}OK</span>` : ''}
                        ${subbed || swapped || r.dayNote ? html`<button type="button" class="btn btn-small btn-ghost" data-usual>Back to usual</button>` : ''}
                      </td>
                    </tr>`;
                })}
              </tbody>
            </table>
          </div>` : noSchool ? html`<div class="empty">No school on this day: ${noSchool}. No routes run. <a href="#/admin/calendar">School calendar</a></div>`
          : html`<div class="empty">No runs on this day. <a href="#/admin/routes">Set up routes</a> first.</div>`}

        <div class="roster-panels">
          <section class="card">
            <h2 class="card-title">Buses</h2>
            <ul class="roster-board">
              ${buses.map((b) => {
                const info = busInfo.get(b);
                const runs = runsOf((r) => r.vehicle === b);
                return html`
                  <li>
                    <strong>${b}</strong>
                    ${busLabel(info) ? html`<span class="small">${busLabel(info)}</span>` : ''}
                    ${info && !info.inService ? html`<span class="chip chip-bad">Out of service</span>` : runs.length ? '' : html`<span class="chip chip-ok">Spare</span>`}
                    <span class="muted small">${runs.length ? runs.join(', ') : info && !info.inService ? (info.reason || '') : 'Not on a run'}</span>
                  </li>`;
              })}
            </ul>
          </section>
          <section class="card">
            <h2 class="card-title">Drivers</h2>
            <ul class="roster-board">
              ${drivers.map((d) => {
                const runs = runsOf((r) => r.username === d.username);
                return html`
                  <li>
                    <strong>${d.name}</strong>
                    ${offOf(d.username) ? html`<span class="chip chip-bad">${offOf(d.username).kind === 'callout' ? 'Called out' : 'Time off'}</span>` : runs.length ? '' : html`<span class="chip chip-plain">Off</span>`}
                    <span class="muted small">${runs.length ? runs.join(', ') : 'No runs this day'}</span>
                  </li>`;
              })}
            </ul>
          </section>
        </div>
      </div>`,
    mount(main) {
      const page = main.querySelector('#admin-roster');
      // changes this day's run only; the route keeps its usual driver and bus
      const save = async (id, changes, label) => {
        const r = byId.get(id);
        try {
          await changeDay(r, changes);
          state.flash = `${r.name} on ${fmtDay(day)}: ${label}.`;
          render();
        } catch (ex) { if (!(ex instanceof AuthError)) { alert(ex.message); render(); } }
      };
      page.querySelector('#roster-day').addEventListener('change', (e) => {
        if (e.target.value) { state.adminDate = e.target.value; render(); }
      });
      page.addEventListener('change', (e) => {
        const el = e.target.closest('[data-field]');
        if (!el) return;
        const id = el.closest('tr').dataset.route;
        const field = el.dataset.field;
        const label = field === 'vehicle' ? `on ${el.value}`
          : field === 'note' ? (el.value.trim() ? 'note saved' : 'note removed')
          : `driven by ${el.options[el.selectedIndex].text}`;
        save(id, { [field]: field === 'note' ? el.value.trim() : el.value }, label);
      });
      page.addEventListener('click', (e) => {
        const dayBtn = e.target.closest('[data-day]');
        if (dayBtn) {
          const n = Number(dayBtn.dataset.day);
          state.adminDate = n === 0 ? state.today : addDays(day, n);
          render();
          return;
        }
        const spare = e.target.closest('[data-spare]');
        if (spare) { save(spare.closest('tr').dataset.route, { vehicle: spare.dataset.spare }, `on ${spare.dataset.spare}`); return; }
        if (e.target.closest('[data-usual]')) save(e.target.closest('tr').dataset.route, { username: '', vehicle: '', note: '' }, 'back to the usual driver and bus');
      });
    },
  };
}

/* ---------------------------------------------------------------- admin: students (a spreadsheet) */

const STUDENT_COLS = [
  { key: 'name', label: 'Name' }, { key: 'grade', label: 'Grade' }, { key: 'school', label: 'School' },
  { key: 'line', label: 'Route' }, { key: 'stop', label: 'Stop' }, { key: 'guardian', label: 'Guardian' },
  { key: 'phone', label: 'Phone' }, { key: 'needsAdult', label: 'Adult must meet' }, { key: 'wheelchair', label: 'Wheelchair' },
  { key: 'notes', label: 'Notes' }, { label: '' },
];
// Column order of a CSV download, and of rows pasted in from a spreadsheet
const SHEET_FIELDS = ['name', 'grade', 'school', 'line', 'stop', 'guardian', 'phone', 'needsAdult', 'wheelchair', 'notes'];
const SHEET_TITLES = ['Name', 'Grade', 'School', 'Route', 'Stop', 'Guardian', 'Phone', 'Adult must meet', 'Wheelchair', 'Notes'];

function csvCell(v) {
  let s = typeof v === 'boolean' ? (v ? 'Yes' : '') : String(v ?? '');
  if (/^[=+\-@]/.test(s)) s = "'" + s; // so spreadsheet apps don't treat it as a formula
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// titles: the header row; rows: arrays of cell values in the same order
function downloadCsv(titles, rows, filename) {
  const lines = [titles.map(csvCell).join(',')].concat(rows.map((cells) => cells.map(csvCell).join(',')));
  // the leading mark tells Excel the file is UTF-8
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// One CSV line into cells; understands quotes and doubled quotes.
function csvLine(line) {
  const out = [];
  let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') quoted = false; else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

// Rows copied from Excel or Google Sheets (tab-separated) or CSV text. A header row is skipped.
function parseSheetText(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim());
  const tabs = lines.some((l) => l.includes('\t'));
  const rows = lines.map((l) => (tabs ? l.split('\t') : csvLine(l)));
  if (rows.length && /^name$/i.test(String(rows[0][0]).trim())) rows.shift();
  return rows;
}

// Cells in SHEET_FIELDS order into a student, matching route and stop names to the real ones.
function toStudent(cells, lines, stopsByLine) {
  const c = (i) => String(cells[i] ?? '').trim().replace(/^'/, '');
  const yes = (v) => /^(y|yes|true|x|1|✓)$/i.test(v);
  let grade = c(1).toUpperCase().replace(/^GRADE\s*/, '');
  if (grade === 'KINDERGARTEN') grade = 'K';
  if (grade === 'PRE-K' || grade === 'PREK') grade = 'PK';
  if (!GRADES.includes(grade)) grade = '';
  const line = lines.find((l) => l.toLowerCase() === c(3).toLowerCase()) || c(3);
  const stop = (stopsByLine.get(line) || []).find((s) => s.toLowerCase() === c(4).toLowerCase()) || c(4);
  return { name: c(0), grade, school: c(2), line, stop, guardian: c(5), phone: c(6), needsAdult: yes(c(7)), wheelchair: yes(c(8)), notes: c(9) };
}

function pasteDialog(lines, stopsByLine) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'dialog dialog-wide';
    dlg.innerHTML = html`
      <form method="dialog">
        <h2>Paste from a spreadsheet</h2>
        <p class="muted small">Copy rows in Excel or Google Sheets and paste them below. Columns in this order:
          ${SHEET_TITLES.join(', ')}. Only Name is needed, and a header row is skipped. A CSV downloaded from this page pastes back in as it is.</p>
        <label class="sr-only" for="paste-box">Rows to add</label>
        <textarea id="paste-box" class="import-box" spellcheck="false" placeholder="Paste rows here"></textarea>
        <p class="small" id="paste-count">Nothing pasted yet.</p>
        <div class="form-actions">
          <button value="cancel" class="btn btn-ghost" formnovalidate>Cancel</button>
          <button value="ok" class="btn btn-primary" id="paste-ok" disabled>Add students</button>
        </div>
      </form>`.s;
    document.body.appendChild(dlg);
    const box = dlg.querySelector('#paste-box');
    const count = dlg.querySelector('#paste-count');
    const ok = dlg.querySelector('#paste-ok');
    let rows = [];
    box.addEventListener('input', () => {
      rows = parseSheetText(box.value).map((cells) => toStudent(cells, lines, stopsByLine));
      const good = rows.filter((r) => r.name);
      const skipped = rows.length - good.length;
      count.textContent = good.length
        ? `${plural(good.length, 'student')} to add${skipped ? ` (${skipped} without a name will be skipped)` : ''}. First: ${good[0].name}${good[0].line ? `, ${good[0].line}` : ''}${good[0].stop ? `, ${good[0].stop}` : ''}.`
        : rows.length ? 'No names in the first column.' : 'Nothing pasted yet.';
      ok.disabled = !good.length;
      ok.textContent = good.length ? `Add ${plural(good.length, 'student')}` : 'Add students';
    });
    dlg.addEventListener('close', () => {
      const result = dlg.returnValue === 'ok' ? rows.filter((r) => r.name) : null;
      dlg.remove();
      resolve(result);
    });
    dlg.showModal();
    box.focus();
  });
}

async function viewAdminStudents() {
  const [students, routes, mapData] = await Promise.all([api('/admin/students'), api('/admin/routes'), NQMap.load()]);
  const lines = [...new Set(routes.map((r) => lineOf(r.name)).concat(students.map((s) => s.line).filter(Boolean)))].sort(naturalSort);
  const stopsByLine = new Map(lines.map((l) => [l, lineStops(routes, l)]));
  const schools = [...new Set(mapData.places.filter((p) => p.kind === 'school').map((p) => p.name).concat(students.map((s) => s.school).filter(Boolean)))];
  const byId = new Map(students.map((s) => [s.id, s]));
  let sort = state.studentSort || { key: 'line', dir: 1 };
  const pickLine = state.studentLine || '';

  const stopIdx = (s) => { const i = (stopsByLine.get(s.line) || []).indexOf(s.stop); return i < 0 ? 999 : i; };
  const compare = (a, b) => {
    const k = sort.key;
    let c;
    if (k === 'grade') c = gradeRank(a.grade) - gradeRank(b.grade);
    else if (k === 'line' || k === 'stop') c = cmpText(a.line, b.line) || stopIdx(a) - stopIdx(b);
    else if (k === 'needsAdult' || k === 'wheelchair') c = (b[k] ? 1 : 0) - (a[k] ? 1 : 0);
    else c = cmpText(a[k], b[k]);
    return c * sort.dir || naturalSort(a.name, b.name);
  };

  const opt = (value, label, current) => html`<option value="${value}" ${value === current ? raw('selected') : ''}>${label}</option>`;
  const stopOptions = (line, current) => {
    const names = (stopsByLine.get(line) || []).slice();
    if (current && !names.includes(current)) names.push(current);
    return html`${opt('', line ? 'Pick a stop' : '', current)}${names.map((n) => opt(n, n, current))}`;
  };
  // one student as a row of fields; a student with no id is the empty row at the bottom
  function rowHtml(s, n) {
    const isNew = !s.id;
    const lineList = s.line && !lines.includes(s.line) ? lines.concat([s.line]) : lines;
    const label = (col) => `${col}, ${isNew ? 'new row' : `row ${n}`}`;
    return html`
      <tr data-id="${s.id || ''}" ${isNew ? raw('class="is-new"') : ''}>
        <td class="rownum">${isNew ? '+' : n}</td>
        <td><input data-f="name" value="${s.name}" maxlength="60" autocomplete="off" aria-label="${label('Name')}" ${isNew ? raw('placeholder="Type a name to add a student"') : ''}></td>
        <td><select data-f="grade" aria-label="${label('Grade')}">${opt('', '', s.grade)}${GRADES.map((g) => opt(g, g, s.grade))}</select></td>
        <td><input data-f="school" value="${s.school}" maxlength="80" list="sheet-schools" autocomplete="off" aria-label="${label('School')}"></td>
        <td><select data-f="line" aria-label="${label('Route')}">${opt('', '', s.line)}${lineList.map((l) => opt(l, l, s.line))}</select></td>
        <td class="${s.line && !s.stop ? 'cell-missing' : ''}"><select data-f="stop" aria-label="${label('Stop')}">${stopOptions(s.line, s.stop)}</select></td>
        <td><input data-f="guardian" value="${s.guardian}" maxlength="60" autocomplete="off" aria-label="${label('Guardian')}"></td>
        <td><input data-f="phone" value="${s.phone}" maxlength="30" inputmode="tel" autocomplete="off" aria-label="${label('Phone')}"></td>
        <td class="cell-check"><input type="checkbox" data-f="needsAdult" ${s.needsAdult ? raw('checked') : ''} aria-label="${label('Adult must meet the bus')}"></td>
        <td class="cell-check"><input type="checkbox" data-f="wheelchair" ${s.wheelchair ? raw('checked') : ''} aria-label="${label('Wheelchair')}"></td>
        <td><input data-f="notes" value="${s.notes}" maxlength="300" autocomplete="off" aria-label="${label('Notes')}"></td>
        <td class="cell-act">${isNew ? '' : delButton(s)}</td>
      </tr>`;
  }
  const delButton = (s) => html`<button type="button" class="sheet-del" data-del title="Remove ${s.name}" aria-label="Remove ${s.name}">✕</button>`;

  return {
    title: 'Students',
    layout: 'wide',
    html: html`
      <div id="admin-students">
        <section class="page-head head-row">
          <div>
            <h1>Roster</h1>
            <p class="muted">${plural(students.length, 'student')} on ${plural(lines.length, 'route line')}. Click a cell and type; changes save when you leave the cell.</p>
          </div>
          ${rosterTabs('students')}
        </section>
        <div class="toolbar">
          <label class="sr-only" for="st-line">Route line</label>
          <select id="st-line" class="select">
            <option value="">All route lines</option>
            ${lines.map((l) => html`<option ${l === pickLine ? raw('selected') : ''}>${l}</option>`)}
            <option value="-" ${pickLine === '-' ? raw('selected') : ''}>Not on a route</option>
          </select>
          <label class="sr-only" for="st-q">Search</label>
          <input id="st-q" type="search" class="date-pick" placeholder="Search names" autocomplete="off">
          <span class="toolbar-gap"></span>
          <span class="sheet-status" id="sheet-status" role="status">All changes saved</span>
          <button type="button" class="btn btn-small" id="paste-rows">Paste from a spreadsheet</button>
          <button type="button" class="btn btn-small" id="download-csv">Download CSV</button>
        </div>
        <datalist id="sheet-schools">${schools.map((n) => html`<option value="${n}"></option>`)}</datalist>
        <div class="sheet-wrap">
          <table class="sheet sheet-edit sheet-freeze" id="student-sheet">
            <thead></thead>
            <tbody></tbody>
          </table>
        </div>
        <p class="muted small sheet-help">Enter moves down a row, the arrow keys move up and down, Tab moves right and Esc undoes the cell you’re in.
          Type a name in the last row to add a student. A red stop cell means that student still needs a stop.</p>
      </div>`,

    mount(main) {
      const page = main.querySelector('#admin-students');
      const thead = page.querySelector('#student-sheet thead');
      const tbody = page.querySelector('#student-sheet tbody');
      const statusEl = page.querySelector('#sheet-status');
      const lineSel = page.querySelector('#st-line');
      const search = page.querySelector('#st-q');
      let pending = 0;

      const setStatus = (text, bad) => { statusEl.textContent = text; statusEl.classList.toggle('is-bad', Boolean(bad)); };
      const blank = () => ({
        id: '', name: '', grade: '', school: '', line: lines.includes(lineSel.value) ? lineSel.value : '', stop: '',
        guardian: '', phone: '', needsAdult: false, wheelchair: false, notes: '',
      });
      const readRow = (tr) => {
        const o = {};
        for (const el of tr.querySelectorAll('[data-f]')) o[el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value.trim();
        return o;
      };
      const renumber = () => {
        let n = 0;
        for (const tr of tbody.rows) if (!tr.classList.contains('is-new')) tr.cells[0].textContent = tr.hidden ? '' : String(++n);
      };
      const applyFilter = () => {
        const line = lineSel.value;
        state.studentLine = line;
        const term = search.value.trim().toLowerCase();
        for (const tr of tbody.rows) {
          if (tr.classList.contains('is-new')) continue;
          const s = byId.get(tr.dataset.id);
          const lineOk = !line || (line === '-' ? !s.line : s.line === line);
          tr.hidden = !(lineOk && (!term || `${s.name} ${s.guardian}`.toLowerCase().includes(term)));
        }
        renumber();
      };
      const drawSheet = () => {
        thead.innerHTML = sheetHead(STUDENT_COLS, sort).s;
        tbody.innerHTML = html`${students.slice().sort(compare).map((s, i) => rowHtml(s, i + 1))}${rowHtml(blank(), 0)}`.s;
        applyFilter();
      };

      // the empty row became a student: give it a remove button and add a new empty row below
      const becomeRow = (tr, s) => {
        tr.classList.remove('is-new');
        tr.querySelector('[data-f=name]').removeAttribute('placeholder');
        tr.cells[tr.cells.length - 1].innerHTML = delButton(s).s;
        tbody.insertAdjacentHTML('beforeend', rowHtml(blank(), 0).s);
        renumber();
        if (tr.enterPressed) { tr.enterPressed = false; tbody.lastElementChild.querySelector('[data-f=name]').focus(); }
      };

      async function saveRow(tr) {
        const body = readRow(tr);
        const id = tr.dataset.id;
        if (!body.name) return; // an empty new row has nothing to save yet
        pending++;
        setStatus('Saving…');
        tr.classList.remove('is-error', 'is-saved');
        tr.classList.add('is-saving');
        tr.cells[0].title = '';
        try {
          const saved = await api(id ? '/admin/students/' + encodeURIComponent(id) : '/admin/students', { method: id ? 'PUT' : 'POST', body });
          if (id) {
            Object.assign(byId.get(id), saved);
          } else {
            tr.dataset.id = saved.id;
            students.push(saved);
            byId.set(saved.id, saved);
            if (tr.isConnected) becomeRow(tr, saved); else drawSheet();
          }
          tr.classList.add('is-saved');
          setTimeout(() => tr.classList.remove('is-saved'), 1300);
        } catch (ex) {
          if (!(ex instanceof AuthError)) {
            tr.classList.add('is-error');
            tr.cells[0].title = ex.message;
            setStatus(`Not saved: ${ex.message}`, true);
          }
        } finally {
          pending--;
          tr.classList.remove('is-saving');
        }
        if (!pending && !tbody.querySelector('tr.is-error')) setStatus('All changes saved');
      }
      // saves for one row go out one at a time, in order
      const queueSave = (tr) => { tr.saveChain = (tr.saveChain || Promise.resolve()).then(() => saveRow(tr)); };

      tbody.addEventListener('change', (e) => {
        const el = e.target.closest('[data-f]');
        if (!el) return;
        const tr = el.closest('tr');
        const id = tr.dataset.id;
        if (el.dataset.f === 'name' && !el.value.trim() && id) {
          el.value = byId.get(id).name;
          setStatus('A student needs a name. To take someone off the roster, use ✕ at the end of the row.', true);
          return;
        }
        if (el.dataset.f === 'line') tr.querySelector('[data-f=stop]').innerHTML = stopOptions(el.value, '').s;
        if (el.dataset.f === 'line' || el.dataset.f === 'stop') {
          const row = readRow(tr);
          tr.querySelector('[data-f=stop]').closest('td').classList.toggle('cell-missing', Boolean(row.line && !row.stop));
        }
        if (id) Object.assign(byId.get(id), readRow(tr)); // keep the change even if the sheet is redrawn before it saves
        queueSave(tr);
      });

      // spreadsheet keys in text cells
      tbody.addEventListener('keydown', (e) => {
        const el = e.target.closest('[data-f]');
        if (!el || el.tagName !== 'INPUT') return;
        const td = el.closest('td');
        const tr = td.parentElement;
        const go = (dir) => {
          let r = tr;
          do { r = dir > 0 ? r.nextElementSibling : r.previousElementSibling; } while (r && r.hidden);
          const target = r && r.cells[td.cellIndex].querySelector('input, select');
          if (!target) return false;
          target.focus();
          if (target.type !== 'checkbox' && target.select) target.select();
          return true;
        };
        if (e.key === 'Enter') {
          e.preventDefault();
          if (!go(1) && tr.classList.contains('is-new')) { tr.enterPressed = true; el.blur(); }
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          go(e.key === 'ArrowDown' ? 1 : -1);
        } else if (e.key === 'Escape' && tr.dataset.id && el.type !== 'checkbox') {
          el.value = byId.get(tr.dataset.id)[el.dataset.f] || '';
          el.select();
        }
      });

      page.addEventListener('click', async (e) => {
        const th = e.target.closest('th[data-sort]');
        if (th) {
          sort = { key: th.dataset.sort, dir: sort.key === th.dataset.sort ? -sort.dir : 1 };
          state.studentSort = sort;
          drawSheet();
          const btn = thead.querySelector(`th[data-sort="${sort.key}"] button`);
          if (btn) btn.focus();
          return;
        }
        const del = e.target.closest('[data-del]');
        if (del) {
          const tr = del.closest('tr');
          const s = byId.get(tr.dataset.id);
          if (!confirm(`Remove ${s.name} from the roster?`)) return;
          try {
            await api('/admin/students/' + encodeURIComponent(s.id), { method: 'DELETE' });
            students.splice(students.indexOf(s), 1);
            byId.delete(s.id);
            tr.remove();
            renumber();
            setStatus(`${s.name} removed.`);
          } catch (ex) { if (!(ex instanceof AuthError)) setStatus(ex.message, true); }
          return;
        }
        if (e.target.closest('#download-csv')) {
          const rows = [...tbody.rows].filter((tr) => !tr.hidden && tr.dataset.id).map((tr) => byId.get(tr.dataset.id));
          downloadCsv(SHEET_TITLES, rows.map((s) => SHEET_FIELDS.map((f) => s[f])), `roster-${state.today}.csv`);
          setStatus(`Downloaded ${plural(rows.length, 'student')}.`);
          return;
        }
        if (e.target.closest('#paste-rows')) {
          const rows = await pasteDialog(lines, stopsByLine);
          if (!rows || !rows.length) return;
          let added = 0;
          for (const body of rows) {
            setStatus(`Adding ${added + 1} of ${rows.length}…`);
            try {
              const saved = await api('/admin/students', { method: 'POST', body });
              students.push(saved);
              byId.set(saved.id, saved);
              added++;
            } catch (ex) {
              if (ex instanceof AuthError) return;
              setStatus(`Stopped at ${body.name}: ${ex.message}`, true);
              break;
            }
          }
          drawSheet();
          if (added === rows.length) setStatus(`Added ${plural(added, 'student')}.`);
        }
      });

      lineSel.addEventListener('change', () => {
        applyFilter();
        const empty = tbody.querySelector('tr.is-new');
        if (empty && !empty.querySelector('[data-f=name]').value.trim()) empty.outerHTML = rowHtml(blank(), 0).s;
      });
      search.addEventListener('input', applyFilter);
      drawSheet();
    },
  };
}

/* ---------------------------------------------------------------- admin: bus roster (a spreadsheet, one row per bus) */

const slotOf = (r) => (r.run === 'AM' ? 'am' : r.run === 'PM' ? 'pm' : 'other');
const BUS_STATUS = { out: 'Out of service', busy: 'On runs', spare: 'Spare' };
const BUS_STATUS_RANK = { out: 0, busy: 1, spare: 2 };

/* Pasting buses in from a spreadsheet. With a header row, columns are found by name;
   without one they're taken in the new-bus row's order: Bus, Year, Make, Model, Status. */
const BUS_PASTE_HEADS = {
  bus: /^(bus|buses|bus ?(#|no\.?|num|number|id)|unit|unit ?(#|no\.?|num|number)|vehicle|vehicle ?(#|no\.?|num|number)|fleet ?(#|no\.?|num|number)|#)$/,
  year: /^(year|yr|model ?year)$/,
  make: /^(make|manufacturer|mfr|brand|maker)$/,
  model: /^model$/,
  makeModel: /^(make ?(\/|and|&) ?model|description)$/,
  status: /^(status|use|spare ?(\/|or) ?(on )?runs)$/,
  seats: /^(seats|passengers|capacity|seating( capacity)?)$/,
  plate: /^(plate|license|license ?plate|plate ?(#|no\.?|num|number)|tag)$/,
  vin: /^vin ?(#|no\.?|num|number)?$/,
};
const BUS_PASTE_ORDER = ['bus', 'year', 'make', 'model', 'status'];

// rows: [{ bus, year, make, model, use, action: 'new' | 'update' | 'same' | 'skip', changes, notes, body }]
function parseBusSheet(text, fleet) {
  const lines = String(text).replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim());
  const tabs = lines.some((l) => l.includes('\t'));
  const cells = lines.map((l) => (tabs ? l.split('\t') : csvLine(l)).map((c) => String(c).trim().replace(/^'/, '')));
  const headOf = (c) => {
    const h = c.toLowerCase().replace(/\s+/g, ' ').replace(/[:.]$/, '').trim();
    return Object.keys(BUS_PASTE_HEADS).find((k) => BUS_PASTE_HEADS[k].test(h)) || '';
  };
  let cols = BUS_PASTE_ORDER;
  let ignored = [];
  // a header row names the bus column, or at least two of the others (so a data row is never taken for one)
  const heads = cells.length ? cells[0].map(headOf) : [];
  if (heads.includes('bus') || heads.filter(Boolean).length >= 2) {
    const head = cells.shift();
    cols = head.map(headOf);
    cols = cols.map((k, i) => (k && cols.indexOf(k) === i ? k : '')); // a name used twice: the first column counts
    ignored = head.filter((h, i) => h && !cols[i]);
  }

  const makes = [...new Set(Object.keys(BUS_MODELS).concat(fleet.map((b) => b.make).filter(Boolean)))].sort((a, b) => b.length - a.length);
  const knownMake = (m) => makes.find((x) => x.toLowerCase() === m.toLowerCase()) || m;
  const latest = new Date().getFullYear() + 2;
  const byName = new Map(fleet.map((b) => [b.bus.toLowerCase(), b]));
  const byNumber = new Map(); // "7" -> Bus 7, so 07 or #7 finds it (unless two buses share the number)
  for (const b of fleet) {
    const m = /^bus\s*0*(\d+)$/i.exec(b.bus);
    if (m) byNumber.set(m[1], byNumber.has(m[1]) ? null : b);
  }
  // "14", "#14", "Bus #14", "Unit 14" -> Bus 14, or the bus already in the fleet with that number
  function findBus(raw) {
    const bare = raw.replace(/\s+/g, ' ').trim().replace(/^(bus|unit|vehicle)\s*/i, '').replace(/^(#|no\.?)\s*/i, '').trim();
    if (!bare) return { name: '' };
    const digits = /^\d+$/.test(bare);
    const name = digits ? `Bus ${bare}` : raw.replace(/\s+/g, ' ').trim();
    const info = byName.get(name.toLowerCase()) || (digits ? byNumber.get(String(Number(bare))) : null) || null;
    return { name: info ? info.bus : name, info };
  }
  // "2018 Thomas Built Buses Saf-T-Liner C2" -> year, make, model
  function splitMakeModel(s) {
    let t = s.replace(/\s+/g, ' ').trim();
    let year = '';
    const y = /^(19|20)\d\d\b/.exec(t);
    if (y) { year = y[0]; t = t.slice(4).trim(); }
    const make = makes.find((m) => t.toLowerCase() === m.toLowerCase() || t.toLowerCase().startsWith(m.toLowerCase() + ' '));
    if (make) return { year, make, model: t.slice(make.length).trim() };
    const sp = t.indexOf(' ');
    return sp < 0 ? { year, make: t, model: '' } : { year, make: t.slice(0, sp), model: t.slice(sp + 1) };
  }
  function useOf(s) {
    const v = s.toLowerCase();
    if (!v) return { use: '' };
    if (/^(spare|reserve|back-?up|sub|substitute|extra)\b/.test(v)) return { use: 'spare' };
    if (/out of service|^out\b|^down\b|repair|^oos$/.test(v)) return { use: '', note: 'out of service is set on the shop’s Buses page' };
    if (/^(on runs?|runs?|route|regular|active|assigned|in use|daily)\b/.test(v)) return { use: 'runs' };
    return { use: '', note: `status “${s}” not understood` };
  }

  const seen = new Set();
  const rows = cells.map((row) => {
    const get = (k) => { const i = cols.indexOf(k); return i < 0 ? '' : String(row[i] ?? '').trim(); };
    const notes = [];
    const found = findBus(get('bus'));
    const r = { bus: found.name, year: get('year'), make: get('make'), model: get('model'), use: '', notes, changes: [], action: 'skip' };
    const mm = get('makeModel');
    if (mm) {
      const p = splitMakeModel(mm);
      r.year = r.year || p.year; r.make = r.make || p.make; r.model = r.model || p.model;
    }
    if (r.make) r.make = knownMake(r.make);
    if (r.year && (!/^\d{4}$/.test(r.year) || Number(r.year) < 1950 || Number(r.year) > latest)) {
      notes.push(`year “${r.year}” left out`);
      r.year = '';
    }
    r.seats = get('seats'); r.plate = get('plate'); r.vin = get('vin').replace(/[\s-]/g, '').toUpperCase();
    if (r.seats && !(/^\d{1,3}$/.test(r.seats) && Number(r.seats) >= 1 && Number(r.seats) <= 120)) { notes.push(`passengers “${r.seats}” left out`); r.seats = ''; }
    if (r.plate.length > 15) { notes.push('plate is too long, left out'); r.plate = ''; }
    if (r.vin && !/^[A-Z0-9]{5,17}$/.test(r.vin)) { notes.push(`VIN “${r.vin}” left out`); r.vin = ''; }
    const st = useOf(get('status'));
    r.use = st.use;
    if (st.note) notes.push(st.note);
    if (!r.bus) { notes.unshift('no bus number'); return r; }
    if (r.bus.length > 20) { notes.unshift('bus number is too long'); return r; }
    const key = r.bus.toLowerCase();
    if (seen.has(key)) { notes.unshift('listed twice; the first row is used'); return r; }
    seen.add(key);
    const fields = { year: r.year, make: r.make, model: r.model, use: r.use, seats: r.seats, plate: r.plate, vin: r.vin };
    const body = { bus: r.bus };
    if (found.info) {
      for (const [k, v] of Object.entries(fields)) {
        if (v && v !== String(found.info[k] ?? '')) { body[k] = v; r.changes.push({ use: 'status', seats: 'passengers', vin: 'VIN' }[k] || k); }
      }
      r.action = r.changes.length ? 'update' : 'same';
    } else {
      for (const [k, v] of Object.entries(fields)) if (v) body[k] = v;
      body.isNew = true;
      r.action = 'new';
    }
    r.body = body;
    return r;
  });
  return { rows, ignored };
}

function busPasteDialog(fleet) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'dialog dialog-wide';
    dlg.innerHTML = html`
      <form method="dialog">
        <h2>Paste buses from a spreadsheet</h2>
        <p class="muted small">Copy the rows in Excel or Google Sheets and paste them below, or choose a CSV file.
          With a header row, columns are matched by name: Bus, Year, Make, Model (or one Make / model column), Status, Passengers, Plate and VIN.
          Without one, the order is Bus, Year, Make, Model, Status. Only the bus number is needed, and Status is Spare or On runs.
          Buses already in the fleet get the details you paste; blank cells leave them as they are.</p>
        <div class="field paste-file">
          <label for="bp-file">CSV file</label>
          <input type="file" id="bp-file" accept=".csv,.tsv,.txt,text/csv">
        </div>
        <label class="sr-only" for="bp-box">Rows to import</label>
        <textarea id="bp-box" class="import-box" spellcheck="false" placeholder="Or paste rows here"></textarea>
        <p class="small" id="bp-count" role="status">Nothing pasted yet.</p>
        <div class="table-wrap import-preview" id="bp-preview" hidden></div>
        <div class="form-actions">
          <button value="cancel" class="btn btn-ghost" formnovalidate>Cancel</button>
          <button value="ok" class="btn btn-primary" id="bp-ok" disabled>Import buses</button>
        </div>
      </form>`.s;
    document.body.appendChild(dlg);
    const box = dlg.querySelector('#bp-box');
    const count = dlg.querySelector('#bp-count');
    const preview = dlg.querySelector('#bp-preview');
    const ok = dlg.querySelector('#bp-ok');
    const STATUS_WORD = { spare: 'Spare', runs: 'On runs', '': '' };
    let todo = [];

    function show() {
      const { rows, ignored } = parseBusSheet(box.value, fleet);
      todo = rows.filter((r) => r.action === 'new' || r.action === 'update');
      const n = (a) => rows.filter((r) => r.action === a).length;
      const what = (r) => (r.action === 'new' ? 'Add' : r.action === 'update' ? `Update ${r.changes.join(', ')}` : r.action === 'same' ? 'No change' : 'Skip');
      const parts = [n('new') && `${plural(n('new'), 'new bus', 'new buses')}`, n('update') && `${n('update')} to update`,
        n('same') && `${n('same')} already up to date`, n('skip') && `${n('skip')} skipped`].filter(Boolean);
      count.textContent = rows.length
        ? `${parts.join(' · ')}.${ignored.length ? ` Not imported: ${ignored.join(', ')}.` : ''}`
        : 'Nothing pasted yet.';
      preview.hidden = !rows.length;
      preview.innerHTML = rows.length ? html`
        <table class="table">
          <thead><tr><th>Bus</th><th>Year</th><th>Make</th><th>Model</th><th>Status</th><th>What happens</th></tr></thead>
          <tbody>${rows.map((r) => html`
            <tr class="${r.action === 'skip' ? 'is-skip' : ''}">
              <td><strong>${r.bus || '—'}</strong></td><td>${r.year}</td><td>${r.make}</td><td>${r.model}</td><td>${STATUS_WORD[r.use]}</td>
              <td><span class="chip ${r.action === 'new' ? 'chip-ok' : r.action === 'update' ? 'chip-upcoming' : r.action === 'skip' ? 'chip-warn' : 'chip-plain'}">${what(r)}</span>${r.notes.length ? html`<div class="muted small">${r.notes.join('; ')}</div>` : ''}</td>
            </tr>`)}</tbody>
        </table>`.s : '';
      ok.disabled = !todo.length;
      ok.textContent = todo.length ? `Import ${plural(todo.length, 'bus', 'buses')}` : 'Import buses';
    }
    box.addEventListener('input', show);
    dlg.querySelector('#bp-file').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (/\.xlsx?$/i.test(file.name)) {
        count.textContent = 'That’s an Excel file. Save it as CSV first (File > Save As > CSV), or copy the rows and paste them here.';
        return;
      }
      box.value = await file.text();
      show();
    });
    dlg.addEventListener('close', () => {
      const result = dlg.returnValue === 'ok' ? todo : null;
      dlg.remove();
      resolve(result);
    });
    dlg.showModal();
    box.focus();
  });
}

async function viewBusRoster() {
  const day = adminDay();
  const [routes, people, fleet, cal] = await Promise.all([api(`/admin/routes?from=${day}&to=${day}`), api('/admin/drivers'), api('/shop/fleet'), api('/calendar')]);
  const drivers = people.filter((p) => p.role === 'driver').sort((a, b) => a.name.localeCompare(b.name));
  const nameOf = (u) => (people.find((p) => p.username === u) || {}).name || u;
  const busInfo = new Map(fleet.map((b) => [b.bus, b]));
  const byId = new Map(routes.map((r) => [r.id, r]));
  const noSchool = noSchoolReason(cal, day);
  // a mark on a cell changed for this day only (the route keeps its usual bus and driver)
  const dayMark = (usual) => html`<span class="cell-day" title="For this day only. Usually ${usual}.">this day</span>`;
  const hasOther = routes.some((r) => slotOf(r) === 'other');
  const cols = [
    { key: 'bus', label: 'Bus' }, { key: 'model', label: 'Make / model' }, { key: 'status', label: 'Status' },
    { label: 'AM run' }, { label: 'AM driver' }, { label: 'PM run' }, { label: 'PM driver' },
  ].concat(hasOther ? [{ label: 'Other runs' }] : [], [{ label: 'Check' }]);
  let sort = state.busSort || { key: 'bus', dir: 1 };
  const byTime = (a, b) => runWindow(a)[0] - runWindow(b)[0] || naturalSort(a.name, b.name);
  const overlaps = (a, b) => { const [a0, a1] = runWindow(a), [b0, b1] = runWindow(b); return a0 < b1 && b0 < a1; };

  // Everything on the sheet comes from the runs, so it's worked out again after each change.
  function work() {
    const names = [...new Set(fleet.map((b) => b.bus).concat(routes.map((r) => r.vehicle)))].filter(Boolean);
    return names.map((bus) => {
      const info = busInfo.get(bus) || null;
      const runs = routes.filter((r) => r.vehicle === bus).sort(byTime);
      // Spare or on runs is set per bus (fleet "use"); a bus without one counts as on runs if it has runs this day.
      // Out of service comes from the shop and wins over both.
      const use = info && (info.use === 'spare' || info.use === 'runs') ? info.use : '';
      const status = info && !info.inService ? 'out' : use === 'spare' ? 'spare' : use === 'runs' || runs.length ? 'busy' : 'spare';
      const issues = new Map(); // text -> tone, so a problem shows once ('upcoming' is a note, not a problem)
      if (status === 'out' && runs.length) issues.set(`Out of service but on ${plural(runs.length, 'run')}`, 'bad');
      if (status === 'spare' && runs.length) issues.set(`Spare covering ${runs.map((r) => r.name).join(', ')}`, 'upcoming');
      if (status === 'busy' && !runs.length && routes.length) issues.set('No runs this day', 'warn');
      for (let i = 0; i < runs.length; i++) {
        for (let j = i + 1; j < runs.length; j++) if (overlaps(runs[i], runs[j])) issues.set(`${runs[i].name} and ${runs[j].name} overlap`, 'warn');
        for (const o of routes) {
          if (o.vehicle !== bus && o.username === runs[i].username && overlaps(o, runs[i])) issues.set(`${nameOf(o.username)} also on ${o.name}`, 'warn');
        }
      }
      // an in-service bus that's free for every one of this bus's runs
      const spare = status === 'out' && runs.length
        ? fleet.find((b) => b.inService && b.bus !== bus && runs.every((r) => !routes.some((o) => o.vehicle === b.bus && overlaps(o, r))))
        : null;
      return {
        bus, info, model: busLabel(info), status, use, runs, issues, spare: spare ? spare.bus : '',
        am: runs.filter((r) => slotOf(r) === 'am'), pm: runs.filter((r) => slotOf(r) === 'pm'), other: runs.filter((r) => slotOf(r) === 'other'),
      };
    });
  }
  const compare = (a, b) => {
    const k = sort.key;
    const c = k === 'status' ? BUS_STATUS_RANK[a.status] - BUS_STATUS_RANK[b.status] : k === 'model' ? cmpText(a.model, b.model) : 0;
    return c * sort.dir || naturalSort(a.bus, b.bus) * (k === 'bus' ? sort.dir : 1);
  };
  const statusText = (row) => (row.status === 'out' && row.info.reason ? `${BUS_STATUS.out}: ${row.info.reason}` : BUS_STATUS[row.status]);

  const slotRuns = (slot) => routes.filter((r) => slotOf(r) === slot).sort(byTime);
  const runOptions = (slot, current, bus) => html`
    ${current ? '' : html`<option value="" selected></option>`}
    ${slotRuns(slot).map((r) => html`<option value="${r.id}" ${current && r.id === current.id ? raw('selected') : ''}>${r.name} · ${fmtTime(r.reportTime)}${r.vehicle !== bus ? ` (on ${r.vehicle})` : ''}</option>`)}`;
  function runCell(row, slot) {
    if (!slotRuns(slot).length) return html`<td></td>`;
    const lines = row[slot].length ? row[slot] : [null];
    return html`<td class="cell-lines">${lines.map((r, i) => html`
      <div class="cell-run">
        <select data-k="run" data-route="${r ? r.id : ''}" aria-label="${slot.toUpperCase()} run on ${row.bus}${lines.length > 1 ? ` (${i + 1})` : ''}">${runOptions(slot, r, row.bus)}</select>
        ${r && r.usual && r.vehicle !== r.usual.vehicle ? dayMark(`on ${r.usual.vehicle}`) : ''}
        ${r ? html`<a class="cell-link" href="${routeHref(r)}" title="Open ${r.name} (the whole year)" aria-label="Open ${r.name}">${I.chevron}</a>` : ''}
      </div>`)}</td>`;
  }
  function driverCell(row, slot) {
    if (!row[slot].length) return html`<td></td>`;
    return html`<td class="cell-lines">${row[slot].map((r) => html`
      <div class="cell-run"><select data-k="driver" data-route="${r.id}" aria-label="Driver for ${r.name}">
        ${drivers.some((d) => d.username === r.username) ? '' : html`<option value="${r.username}" selected>${r.username} (removed)</option>`}
        ${drivers.map((d) => html`<option value="${d.username}" ${d.username === r.username ? raw('selected') : ''}>${d.name}</option>`)}
      </select>${r.usual && r.username !== r.usual.username ? dayMark(nameOf(r.usual.username)) : ''}</div>`)}</td>`;
  }
  const otherCell = (row) => html`<td class="cell-text cell-other">${row.other.map((r) => html`
    <div><a href="${routeHref(r)}">${r.name}</a> <span class="muted small">${fmtTime(r.reportTime)} · ${nameOf(r.username)}</span></div>`)}</td>`;
  // the Status cell: a Spare / On runs picker, or the shop's out-of-service note
  const useSelect = (attr, value, label) => html`
    <select ${raw(attr)} data-v="${value}" aria-label="${label}">
      <option value="runs" ${value === 'runs' ? raw('selected') : ''}>On runs</option>
      <option value="spare" ${value === 'spare' ? raw('selected') : ''}>Spare</option>
    </select>`;
  const statusCell = (row) => (row.status === 'out'
    ? html`<td class="cell-text"><span class="chip chip-bad">${BUS_STATUS.out}</span>${row.info.reason ? html`<div class="muted small">${row.info.reason}</div>` : ''}</td>`
    : html`<td>${useSelect('data-k="use"', row.status === 'busy' ? 'runs' : 'spare', `${row.bus}: spare or on runs`)}</td>`);
  const hasProblem = (row) => [...row.issues.values()].some((tone) => tone !== 'upcoming');
  const checkCell = (row) => html`
    ${[...row.issues].map(([text, tone]) => html`<span class="chip chip-${tone}">${text}</span>`)}
    ${row.spare ? html`<button type="button" class="btn btn-small" data-spare="${row.spare}">Move runs to ${row.spare}</button>` : ''}
    ${row.runs.length && !hasProblem(row) ? html`<span class="chip chip-ok">${I.check}OK</span>` : ''}`;
  const rowHtml = (row, n) => html`
    <tr data-bus="${row.bus}">
      <td class="rownum">${n}</td>
      <td class="cell-text"><div class="cell-busno"><strong>${row.bus}</strong>${row.info
        ? html`<button type="button" class="sheet-del" data-del-bus title="Delete ${row.bus}" aria-label="Delete ${row.bus}">✕</button>` : ''}</div></td>
      <td class="cell-text">${row.model || html`<span class="muted">—</span>`}</td>
      ${statusCell(row)}
      ${runCell(row, 'am')}${driverCell(row, 'am')}${runCell(row, 'pm')}${driverCell(row, 'pm')}
      ${hasOther ? otherCell(row) : ''}
      <td class="cell-text cell-issues">${checkCell(row)}</td>
    </tr>`;
  // the empty row at the bottom: type a bus number (and year, make and model) to add a bus
  const makes = [...new Set(Object.keys(BUS_MODELS).concat(fleet.map((b) => b.make).filter(Boolean)))].sort();
  const modelsFor = (make) => [...new Set((BUS_MODELS[make] || []).concat(fleet.filter((b) => b.make === make && b.model).map((b) => b.model)))];
  // in the new-bus row, a run to put the new bus on straight away
  const newRunPick = (slot, v) => (slotRuns(slot).length
    ? html`<td><select data-n="${slot}" aria-label="${slot.toUpperCase()} run for the new bus">
        <option value=""></option>
        ${slotRuns(slot).map((r) => html`<option value="${r.id}" ${v[slot] === r.id ? raw('selected') : ''}>${r.name} · ${fmtTime(r.reportTime)} (on ${r.vehicle})</option>`)}
      </select></td>`
    : html`<td></td>`);
  const newRowHtml = (v = {}) => html`
    <tr class="is-new" data-new>
      <td class="rownum">+</td>
      <td><input data-n="bus" value="${v.bus || ''}" maxlength="20" autocomplete="off" placeholder="New bus" aria-label="New bus number"></td>
      <td><div class="cell-trio">
        <input data-n="year" value="${v.year || ''}" maxlength="4" inputmode="numeric" autocomplete="off" placeholder="Year" aria-label="New bus year">
        <input data-n="make" value="${v.make || ''}" maxlength="40" list="br-makes" autocomplete="off" placeholder="Make" aria-label="New bus make">
        <input data-n="model" value="${v.model || ''}" maxlength="40" list="br-models" autocomplete="off" placeholder="Model" aria-label="New bus model">
      </div></td>
      <td>${useSelect('data-n="use"', v.use || 'spare', 'New bus: spare or on runs')}</td>
      ${newRunPick('am', v)}<td></td>${newRunPick('pm', v)}<td></td>
      ${hasOther ? html`<td></td>` : ''}
      <td class="cell-text">
        <button type="button" class="btn btn-small btn-primary" data-add-bus>${I.plus}Add bus</button>
        <span class="muted small">Type a bus number (14 becomes Bus 14) and press Enter. Pick its runs to put it straight on them.</span>
      </td>
    </tr>`;

  return {
    title: 'Bus roster',
    layout: 'wide',
    html: html`
      <div id="bus-roster">
        <section class="page-head head-row">
          <div>
            <h1>Bus roster</h1>
            <p class="muted">Every bus and who drives it on each run, day by day. Pick a run or a driver in a cell; changes save as you go
              and are for this day only. To change a route's usual bus or driver for the year, edit the route.</p>
          </div>
          ${fleetTabs('table')}
        </section>
        <div class="toolbar">
          <button type="button" class="btn btn-small" data-day="-1" aria-label="Previous day">${I.back}</button>
          <input type="date" class="date-pick" id="br-day" value="${day}" aria-label="Day">
          <button type="button" class="btn btn-small" data-day="1" aria-label="Next day">${I.chevron}</button>
          <button type="button" class="btn btn-small" data-day="0">Today</button>
          ${day === state.today ? '' : html`<strong>${dayLabel(day)}</strong>`}
          <label class="sr-only" for="br-show">Show</label>
          <select id="br-show" class="select">
            ${[['', 'All buses'], ['busy', 'On runs'], ['spare', 'Spare'], ['out', 'Out of service']].map(([v, l]) => html`<option value="${v}" ${v === (state.busShow || '') ? raw('selected') : ''}>${l}</option>`)}
          </select>
          <span class="toolbar-gap"></span>
          <span class="sheet-status" id="br-status" role="status">All changes saved</span>
          <button type="button" class="btn btn-small" id="br-paste">Paste from a spreadsheet</button>
          <button type="button" class="btn btn-small" id="br-csv">Download CSV</button>
          <a class="btn btn-small" href="#/admin/buses/print/table">${I.print}Print roster</a>
        </div>
        <p class="muted small sheet-summary" id="br-summary"></p>
        <datalist id="br-makes">${makes.map((m) => html`<option value="${m}"></option>`)}</datalist>
        <datalist id="br-models"></datalist>
        <div class="sheet-wrap">
          <table class="sheet sheet-edit sheet-freeze sheet-bus" id="bus-sheet">
            <thead></thead>
            <tbody></tbody>
          </table>
        </div>
        <p class="small sheet-help" id="br-off"></p>
        <p class="muted small">Picking a run that’s on another bus moves it to this one for this day. If this bus already had a run there, the two buses swap runs.
          Cells marked “this day” differ from the route’s usual bus or driver.
          Set each bus to Spare or On runs in its Status cell (out of service is set by the shop).
          To add a bus, type its number in the last row, choose Spare or On runs, and pick its runs if it has any.
          To delete a bus, use the ✕ beside its number (give its routes another bus first).
          To bring in a list of buses, use Paste from a spreadsheet.
          ${routes.length ? '' : noSchool ? html`No school on this day (${noSchool}), so no routes run.` : html`There are no runs on this day; <a href="#/admin/routes">set up routes</a> first.`}</p>
      </div>`,

    mount(main) {
      const page = main.querySelector('#bus-roster');
      const thead = page.querySelector('#bus-sheet thead');
      const tbody = page.querySelector('#bus-sheet tbody');
      const statusEl = page.querySelector('#br-status');
      const showSel = page.querySelector('#br-show');
      let rows = [];
      let pending = 0;
      const setStatus = (text, bad) => { statusEl.textContent = text; statusEl.classList.toggle('is-bad', Boolean(bad)); };
      const shown = () => rows.filter((row) => !showSel.value || row.status === showSel.value);

      const readNew = () => {
        const v = {};
        for (const el of tbody.querySelectorAll('tr[data-new] [data-n]')) v[el.dataset.n] = el.value.trim();
        return v;
      };
      // keepNew: carry over what's typed in the new-bus row (false right after it was added)
      function draw(focus, keepNew = true) {
        const typed = keepNew ? readNew() : {};
        rows = work().sort(compare);
        thead.innerHTML = sheetHead(cols, sort).s;
        const list = shown();
        tbody.innerHTML = (list.length
          ? html`${list.map((row, i) => rowHtml(row, i + 1))}`
          : html`<tr><td class="rownum"></td><td class="cell-text muted" colspan="${cols.length}">No buses match.</td></tr>`).s + newRowHtml(typed).s;
        page.querySelector('#br-models').innerHTML = html`${modelsFor(typed.make || '').map((m) => html`<option value="${m}"></option>`)}`.s;
        const count = (s) => rows.filter((row) => row.status === s).length;
        page.querySelector('#br-summary').textContent = `${plural(rows.length, 'bus', 'buses')} · ${count('busy')} on runs · ${count('spare')} spare · ${count('out')} out of service · ${plural(routes.length, 'run')}`;
        const off = drivers.filter((d) => !routes.some((r) => r.username === d.username)).map((d) => d.name);
        page.querySelector('#br-off').textContent = !drivers.length ? '' : off.length ? `Drivers with no runs this day: ${off.join(', ')}.` : 'Every driver has a run this day.';
        if (focus) { const el = tbody.querySelector(focus); if (el) el.focus(); }
      }

      // changes: [[run, { field: value }], ...], saved one after another
      async function saveAll(changes, done, focus) {
        pending++;
        setStatus('Saving…');
        let ok = true;
        try {
          for (const [r, ch] of changes) Object.assign(r, await changeDay(r, ch)); // this day only
        } catch (ex) {
          ok = false;
          if (ex instanceof AuthError) return;
          setStatus(`Not saved: ${ex.message}`, true);
        } finally {
          pending--;
        }
        draw(focus);
        if (ok) setStatus(pending ? 'Saving…' : done);
      }

      async function addBus() {
        const tr = tbody.querySelector('tr[data-new]');
        const typed = readNew();
        const body = { bus: typed.bus, year: typed.year, make: typed.make, model: typed.model, use: typed.use || 'spare', isNew: true };
        if (!body.bus) {
          setStatus('Type the bus number first.', true);
          tr.querySelector('[data-n=bus]').focus();
          return;
        }
        pending++;
        setStatus('Saving…');
        tr.classList.add('is-saving');
        try {
          const saved = await api('/shop/buses', { method: 'POST', body });
          const rec = {
            bus: saved.bus, make: saved.make || '', model: saved.model || '', year: saved.year ?? null,
            use: saved.use || '', inService: saved.inService !== false, reason: saved.reason || '',
          };
          fleet.push(rec);
          busInfo.set(rec.bus, rec);
          // then put it on the runs picked in its row
          const picks = [typed.am, typed.pm].filter(Boolean).map((id) => byId.get(id)).filter(Boolean);
          const moved = [];
          let moveError = '';
          for (const r of picks) {
            try {
              Object.assign(r, await changeDay(r, { vehicle: rec.bus }));
              moved.push(r.name);
            } catch (ex) {
              if (ex instanceof AuthError) { pending--; return; }
              moveError = `${rec.bus} was added, but ${r.name} wasn’t moved: ${ex.message}`;
              break;
            }
          }
          if (showSel.value) { showSel.value = ''; state.busShow = ''; }
          pending--;
          draw('tr[data-new] [data-n=bus]', false);
          if (moveError) setStatus(moveError, true);
          else if (pending) setStatus('Saving…');
          else if (moved.length) setStatus(`${rec.bus} added and put on ${moved.join(' and ')}.`);
          else if (rec.use === 'runs') setStatus(`${rec.bus} added as on runs. Pick its runs in its AM run and PM run cells.`);
          else setStatus(`${rec.bus} added as a spare.`);
          const row = tbody.querySelector(`tr[data-bus="${CSS.escape(rec.bus)}"]`);
          if (row) { row.classList.add('is-saved'); setTimeout(() => row.classList.remove('is-saved'), 1300); }
        } catch (ex) {
          pending--;
          tr.classList.remove('is-saving');
          if (!(ex instanceof AuthError)) {
            setStatus(`Not added: ${ex.message}`, true);
            tr.querySelector('[data-n=bus]').focus();
          }
        }
      }
      tbody.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target.closest('tr[data-new] [data-n]')) { e.preventDefault(); addBus(); }
      });
      tbody.addEventListener('input', (e) => {
        if (e.target.matches('tr[data-new] [data-n=make]')) {
          page.querySelector('#br-models').innerHTML = html`${modelsFor(e.target.value.trim()).map((m) => html`<option value="${m}"></option>`)}`.s;
        }
      });

      // Spare / On runs for a bus already on the sheet
      async function saveUse(bus, use) {
        pending++;
        setStatus('Saving…');
        try {
          const saved = await api('/shop/buses', { method: 'POST', body: { bus, use } });
          let info = busInfo.get(bus);
          if (!info) {
            info = { bus, make: '', model: '', year: null, inService: true, reason: '' };
            fleet.push(info);
            busInfo.set(bus, info);
          }
          info.use = saved.use || use;
          pending--;
          draw(`tr[data-bus="${CSS.escape(bus)}"] select[data-k=use]`);
          setStatus(pending ? 'Saving…' : `${bus} is now ${use === 'spare' ? 'a spare' : 'on runs'}.`);
        } catch (ex) {
          pending--;
          if (ex instanceof AuthError) return;
          draw();
          setStatus(`Not saved: ${ex.message}`, true);
        }
      }

      // Buses from a spreadsheet: new ones are added, ones already in the fleet get the details pasted.
      async function importBuses() {
        const list = await busPasteDialog(fleet);
        if (!list || !list.length) return;
        const added = list.filter((r) => r.action === 'new').length;
        let done = 0;
        pending++;
        for (const r of list) {
          setStatus(`Importing ${done + 1} of ${list.length}…`);
          try {
            const saved = await api('/shop/buses', { method: 'POST', body: r.body });
            let info = busInfo.get(saved.bus);
            if (!info) {
              info = { bus: saved.bus, inService: saved.inService !== false, reason: saved.reason || '', openOrders: 0 };
              fleet.push(info);
              busInfo.set(saved.bus, info);
            }
            Object.assign(info, { make: saved.make || '', model: saved.model || '', year: saved.year ?? null, use: saved.use || '', seats: saved.seats ?? null, plate: saved.plate || '', vin: saved.vin || '' });
            done++;
          } catch (ex) {
            pending--;
            if (ex instanceof AuthError) return;
            draw();
            setStatus(`Stopped at ${r.bus} after ${plural(done, 'bus', 'buses')}: ${ex.message}`, true);
            return;
          }
        }
        pending--;
        if (showSel.value) { showSel.value = ''; state.busShow = ''; }
        draw();
        const updated = list.length - added;
        setStatus(`Imported ${plural(list.length, 'bus', 'buses')}: ${added} added${updated ? `, ${updated} updated` : ''}.`);
      }

      // Deleting a bus takes it out of the fleet. The server refuses while it has runs from today on.
      async function deleteBus(bus) {
        const row = rows.find((x) => x.bus === bus);
        if (!row) return;
        if (row.runs.length && day >= state.today) {
          setStatus(`${bus} is on ${row.runs.map((r) => r.name).join(', ')}. Move ${row.runs.length === 1 ? 'that run' : 'those runs'} to another bus before deleting it.`, true);
          return;
        }
        const orders = row.info.openOrders || 0;
        const ask = `Delete ${bus} from the fleet?\n\nIt comes off the bus roster and the shop's Buses page. Its past runs and inspections are kept`
          + (orders ? `, and its ${plural(orders, 'open work order')} ${orders === 1 ? 'stays' : 'stay'} on the shop's Work orders page.` : '.');
        if (!confirm(ask)) return;
        pending++;
        setStatus('Saving…');
        const tr = tbody.querySelector(`tr[data-bus="${CSS.escape(bus)}"]`);
        if (tr) tr.classList.add('is-saving');
        try {
          await api('/shop/buses', { method: 'DELETE', body: { bus } });
          const i = fleet.findIndex((b) => b.bus === bus);
          if (i >= 0) fleet.splice(i, 1);
          busInfo.delete(bus);
          pending--;
          draw();
          setStatus(pending ? 'Saving…' : row.runs.length
            ? `${bus} deleted. It still shows here because it drove runs on this day.`
            : `${bus} deleted. To bring it back, add it again in the last row.`);
        } catch (ex) {
          pending--;
          if (tr) tr.classList.remove('is-saving');
          if (!(ex instanceof AuthError)) setStatus(`Not deleted: ${ex.message}`, true);
        }
      }

      tbody.addEventListener('change', (e) => {
        // the new-bus row saves only when it's added; picking a run there makes it a bus on runs
        const pickRun = e.target.closest('tr[data-new] select[data-n=am], tr[data-new] select[data-n=pm]');
        if (pickRun && pickRun.value) {
          const useSel = pickRun.closest('tr').querySelector('[data-n=use]');
          useSel.value = 'runs';
          useSel.dataset.v = 'runs';
        }
        if (e.target.matches('select[data-n=use]')) e.target.dataset.v = e.target.value;
        const sel = e.target.closest('select[data-k]');
        if (!sel) return;
        const bus = sel.closest('tr').dataset.bus;
        if (sel.dataset.k === 'use') { sel.dataset.v = sel.value; saveUse(bus, sel.value); return; }
        if (sel.dataset.k === 'driver') {
          const r = byId.get(sel.dataset.route);
          saveAll([[r, { username: sel.value }]], `${r.name}: now driven by ${nameOf(sel.value)}.`,
            `select[data-k=driver][data-route="${CSS.escape(r.id)}"]`);
          return;
        }
        const target = byId.get(sel.value);
        const old = sel.dataset.route ? byId.get(sel.dataset.route) : null;
        if (!target || target === old || target.vehicle === bus) { draw(); return; }
        const from = target.vehicle;
        const changes = [[target, { vehicle: bus }]];
        if (old) changes.push([old, { vehicle: from }]);
        saveAll(changes, old ? `${target.name} is now on ${bus}, and ${old.name} on ${from}.` : `${target.name} moved from ${from} to ${bus}.`,
          `tr[data-bus="${CSS.escape(bus)}"] select[data-k=run][data-route="${CSS.escape(target.id)}"]`);
      });

      page.addEventListener('click', (e) => {
        const th = e.target.closest('th[data-sort]');
        if (th) {
          sort = { key: th.dataset.sort, dir: sort.key === th.dataset.sort ? -sort.dir : 1 };
          state.busSort = sort;
          draw();
          const btn = thead.querySelector(`th[data-sort="${sort.key}"] button`);
          if (btn) btn.focus();
          return;
        }
        if (e.target.closest('[data-add-bus]')) { addBus(); return; }
        const delBtn = e.target.closest('[data-del-bus]');
        if (delBtn) { deleteBus(delBtn.closest('tr').dataset.bus); return; }
        const spareBtn = e.target.closest('[data-spare]');
        if (spareBtn) {
          const row = rows.find((x) => x.bus === spareBtn.closest('tr').dataset.bus);
          const to = spareBtn.dataset.spare;
          saveAll(row.runs.map((r) => [r, { vehicle: to }]), `${plural(row.runs.length, 'run')} moved from ${row.bus} to ${to}.`);
          return;
        }
        const dayBtn = e.target.closest('[data-day]');
        if (dayBtn) {
          const n = Number(dayBtn.dataset.day);
          state.adminDate = n === 0 ? state.today : addDays(day, n);
          render();
          return;
        }
        if (e.target.closest('#br-paste')) { importBuses(); return; }
        if (e.target.closest('#br-csv')) {
          const list = shown();
          const titles = ['Bus', 'Make / model', 'Status', 'AM run', 'AM driver', 'PM run', 'PM driver'].concat(hasOther ? ['Other runs'] : [], ['Check']);
          const names = (runs) => runs.map((r) => `${r.name} ${r.reportTime || ''}`.trim()).join('; ');
          const who = (runs) => runs.map((r) => nameOf(r.username)).join('; ');
          const cells = list.map((row) => [row.bus, row.model, statusText(row), names(row.am), who(row.am), names(row.pm), who(row.pm)]
            .concat(hasOther ? [row.other.map((r) => `${r.name} ${r.reportTime || ''} (${nameOf(r.username)})`).join('; ')] : [],
              [[...row.issues.keys()].join('; ') || (row.runs.length ? 'OK' : '')]));
          downloadCsv(titles, cells, `bus-roster-${day}.csv`);
          setStatus(`Downloaded ${plural(list.length, 'bus', 'buses')}.`);
        }
      });

      page.querySelector('#br-day').addEventListener('change', (e) => {
        if (e.target.value) { state.adminDate = e.target.value; render(); }
      });
      showSel.addEventListener('change', () => { state.busShow = showSel.value; draw(); });
      draw();
    },
  };
}

/* ---------------------------------------------------------------- pages */

PAGES.push(
  { re: /^#\/roster$/, view: viewRoster, tab: 'roster' },
  { re: /^#\/admin\/roster$/, view: viewAdminRoster, tab: 'a-roster', roles: ['admin'] },
  { re: /^#\/admin\/students$/, view: viewAdminStudents, tab: 'a-roster', roles: ['admin'] },
  { re: /^#\/admin\/buses$/, view: viewBusRoster, tab: 'a-buses', roles: ['admin'] },
);
