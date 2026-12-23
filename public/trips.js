'use strict';

/*
  Extra trips: field trips, games and events. Dispatch posts them and drivers sign up.
  Uses the helpers in app.js and admin.js and adds its pages to PAGES.

    #/trips              drivers: trips open for sign-up, their own trips, the ones they drove
    #/trips/:id/directions         the trip sheet: a map and turn-by-turn directions, to print
    #/admin/trips/:id/directions   the same, for dispatch
    #/admin/trips        dispatch: every trip, who's driving, which still need drivers
    #/admin/trips/new    post a trip
    #/admin/trips/:id    change a trip, set who drives and who's on standby, cancel it

  The first drivers to sign up drive the trip and the rest wait on standby in order: when one
  drops out, the next moves up. Sign-up closes when dispatch says, or else when the trip leaves.
  After that only dispatch changes who drives.

  A trip from the server: { id, title, destination, pickup, date, reportTime, departTime,
  returnTime, drivers (how many it needs), passengers (how many ride, or null), buses (['Bus 14'], the ones dispatch put on it),
  spot and pickupSpot ({ x, y }, where it goes and picks up on the map, or null when dispatch
  hasn't placed it),
  closesAt (what dispatch set, or ''), signupEnds, notes,
  state: open|closed|past|cancelled, filled, standby, ... }. Dispatch also gets signups:
  [{ username, name, at, by, place, driving, conflicts }]; a driver gets names (who's driving),
  mine (driving|standby|''), standbyPlace and their own conflicts. A conflict is something else
  on at the same time: { kind: route|trip, name, from, to }. Dispatch gets busStatus too, how each
  of the trip's buses stands: { bus, inFleet, inService, reason, spare, conflicts }.
*/

/* ---------------------------------------------------------------- shared */

// "Report 2:30 PM · Leaves 3:00 PM · Back about 9:30 PM"
function tripTimes(t) {
  return [
    t.reportTime && `Report ${fmtTime(t.reportTime)}`,
    `Leaves ${fmtTime(t.departTime)}`,
    t.returnTime && `Back about ${fmtTime(t.returnTime)}`,
  ].filter(Boolean).join(' · ');
}

// how long from reporting (or leaving) until it's back: "about 7 h", "about 4 h 30 min", or ''
function tripLength(t) {
  const a = hhmmMinutes(t.reportTime || t.departTime);
  const b = hhmmMinutes(t.returnTime);
  if (a === null || b === null || b <= a) return '';
  const h = Math.floor((b - a) / 60);
  const m = (b - a) % 60;
  return `about ${[h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ')}`;
}

// "your Route 7 PM (2:05 – 3:35 PM)" or "the Band festival trip (4:30 – 10:00 PM)";
// own: false leaves out "your" (for dispatch)
function tripConflictText(c, own = true) {
  if (c.kind === 'off') return own ? 'your time off' : 'their time off';
  const span = c.from && c.to ? `${fmtTime(c.from)} – ${fmtTime(c.to)}` : c.from ? `from ${fmtTime(c.from)}` : '';
  const what = c.kind === 'route' ? `${own ? 'your ' : ''}${c.name}` : `the ${c.name} trip`;
  return span ? `${what} (${span})` : what;
}
const tripConflicts = (cs, own) => cs.map((c) => tripConflictText(c, own)).join(' and ');
const tripNeeds = (t) => Math.max(0, t.drivers - t.filled);
const tripLive = (t) => t.state === 'open' || t.state === 'closed';
const tripBuses = (t) => (t.buses || []).join(', ');

// Where a trip goes, as the one pin on a map.
const tripPin = (spot, name) => (spot
  ? { stops: [{ x: spot.x, y: spot.y, label: '', name: name.split(',')[0], title: name, kind: 'stop' }], start: null, end: null }
  : null);
function tripMap(box, mapData, spot, name, opts) {
  const map = NQMap.create(box, mapData, { ...opts, spot: true, route: tripPin(spot, name) });
  map.setActive(0);
  return map;
}

// How full a trip is, as a chip.
function tripFillChip(t) {
  if (t.state === 'cancelled') return html`<span class="chip chip-bad">Cancelled</span>`;
  const need = tripNeeds(t);
  if (need) return html`<span class="chip chip-warn">Needs ${plural(need, 'driver')}</span>`;
  return html`<span class="chip chip-ok">Full${t.standby ? ` · ${t.standby} on standby` : ''}</span>`;
}

/* ---------------------------------------------------------------- drivers */

function tripCard(t) {
  const cancelled = t.state === 'cancelled';
  const open = t.state === 'open';
  const need = tripNeeds(t);
  let chip;
  if (cancelled) chip = html`<span class="chip chip-bad">Cancelled</span>`;
  else if (t.mine === 'driving') chip = html`<span class="chip chip-ok">${I.check}You’re driving</span>`;
  else if (t.mine === 'standby') chip = html`<span class="chip chip-warn">Standby: ${ordinal(t.standbyPlace)} in line</span>`;
  else chip = need ? html`<span class="chip chip-upcoming">Needs ${plural(need, 'driver')}</span>` : html`<span class="chip">Full: standby only</span>`;

  let action = '';
  if (open && !t.mine) action = html`<button type="button" class="btn ${need ? 'btn-primary' : ''}" data-signup="${t.id}">${need ? 'Sign up' : 'Join standby'}</button>`;
  else if (open) action = html`<button type="button" class="btn btn-danger" data-dropout="${t.id}">${t.mine === 'standby' ? 'Leave standby' : 'Drop out'}</button>`;
  let foot = '';
  if (cancelled) foot = `Cancelled ${fmtStamp(t.cancelledAt)}${t.cancelledBy ? ` by ${t.cancelledBy}` : ''}. You don’t need to drive it.`;
  else if (open) foot = `Sign-up closes ${fmtStamp(t.signupEnds)} (${fmtUntil(t.signupEnds)})`;
  else if (t.state === 'closed') foot = t.mine ? 'Sign-up has closed. To drop out, call dispatch.' : 'Sign-up has closed.';

  const length = tripLength(t);
  const changed = t.mine && !cancelled && t.updatedAt && t.myAt && new Date(t.updatedAt) > new Date(t.myAt);
  const who = `${t.filled} of ${plural(t.drivers, 'driver')}${t.names.length ? `: ${t.names.join(', ')}` : ''}`;
  return html`
    <article class="card trip-card${t.mine === 'driving' && !cancelled ? ' is-mine' : ''}${cancelled ? ' is-cancelled' : ''}">
      <div class="route-card-top">
        <span class="chip chip-${routeStatus(t.date)}">${dayLabel(t.date)}</span>
        ${chip}
        ${Math.abs(dayDiff(t.date)) === 1 ? html`<span class="muted small">${fmtDay(t.date)}</span>` : ''}
      </div>
      <h3>${t.title}</h3>
      <p class="route-school">To ${t.destination}</p>
      <div class="meta">
        <span>${I.clock}${tripTimes(t)}${length ? ` · ${length}` : ''}</span>
        ${t.pickup ? html`<span>${I.pin}Pick up at ${t.pickup}</span>` : ''}
        ${t.passengers ? html`<span>${I.riders}${plural(t.passengers, 'passenger')}</span>` : ''}
        ${tripBuses(t) ? html`<span>${I.bus}${tripBuses(t)}</span>` : ''}
        <span>${I.user}${who}</span>
      </div>
      ${t.spot && !cancelled ? html`
        <p class="trip-spot"><button type="button" class="btn btn-small" data-trip-map="${t.id}" aria-expanded="false">${I.map}Show on map</button><a class="btn btn-small" href="#/trips/${t.id}/directions">${I.print}Directions</a><span class="muted small mono">${NQMap.ror(t.spot.x, t.spot.y)}</span></p>
        <div class="trip-map" data-trip-map-box="${t.id}" hidden></div>` : ''}
      ${t.notes ? html`<p class="note trip-note">${t.notes}</p>` : ''}
      ${changed ? html`<p class="usual">Dispatch changed this trip ${fmtStamp(t.updatedAt)}, after you signed up. Check the times, the bus and where it goes.</p>` : ''}
      ${t.conflicts.length && !cancelled ? html`
        <p class="trip-warn">${I.alert}<span>Overlaps ${tripConflicts(t.conflicts)}. ${t.mine ? 'Make sure dispatch has it covered.' : 'Dispatch would need to cover it if you sign up.'}</span></p>` : ''}
      ${foot || action ? html`<div class="trip-foot"><span class="muted small">${foot}</span>${action}</div>` : ''}
    </article>`;
}

// Cards for the driver's Home page: their next trip this week, a trip of theirs that was
// cancelled, and trips that still need drivers.
function tripHomeCards(data) {
  if (!data || !data.trips) return '';
  const trips = data.trips.filter((t) => t.state !== 'past');
  const cards = [];
  const next = trips.find((t) => t.mine === 'driving' && t.state !== 'cancelled' && dayDiff(t.date) <= 7);
  if (next) {
    const d = dayDiff(next.date);
    cards.push(html`
      <a class="status-card tone-plain link-card" href="#/trips">
        <div class="status-icon">${I.trip}</div>
        <div class="status-text"><strong>Your trip ${d === 0 ? 'today' : d === 1 ? 'tomorrow' : `on ${fmtDay(next.date)}`}: ${next.title}</strong><span>${tripTimes(next)} · to ${next.destination}${tripBuses(next) ? ` · ${tripBuses(next)}` : ''}</span></div>
        ${I.chevron}
      </a>`);
  }
  for (const t of trips.filter((x) => x.state === 'cancelled')) {
    cards.push(html`
      <a class="status-card tone-warn link-card" href="#/trips">
        <div class="status-icon">${I.trip}</div>
        <div class="status-text"><strong>Trip cancelled: ${t.title}</strong><span>${fmtDay(t.date)}. You don’t need to drive it.</span></div>
        ${I.chevron}
      </a>`);
  }
  const needing = trips.filter((t) => t.state === 'open' && !t.mine && tripNeeds(t));
  if (needing.length) {
    cards.push(html`
      <a class="status-card tone-todo link-card" href="#/trips">
        <div class="status-icon">${I.trip}</div>
        <div class="status-text"><strong>${plural(needing.length, 'trip')} ${needing.length === 1 ? 'needs' : 'need'} drivers</strong><span>Next: ${needing[0].title}, ${fmtDay(needing[0].date)}. The first to sign up drive.</span></div>
        <span class="btn btn-small btn-primary">See trips</span>
      </a>`);
  }
  return cards;
}

async function viewTrips() {
  const { trips } = await api('/trips');
  const upcoming = trips.filter((t) => t.state !== 'past');
  const mine = upcoming.filter((t) => t.mine);
  const open = upcoming.filter((t) => !t.mine && t.state === 'open');
  const drove = trips.filter((t) => t.state === 'past' && t.mine === 'driving').reverse();
  const byId = new Map(trips.map((t) => [t.id, t]));

  return {
    title: 'Trips',
    html: html`
      <div id="trips-page">
        <section class="page-head">
          <h1>Trips</h1>
          <p class="muted">Field trips, games and other extra trips from dispatch. The first drivers to sign up drive the trip.
            After that you go on standby, and you move up if a driver drops out. You can drop out until sign-up closes.</p>
        </section>
        ${mine.length ? html`<h2 class="section-title">Your trips</h2><div class="list">${mine.map(tripCard)}</div>` : ''}
        <h2 class="section-title">Open for sign-up</h2>
        ${open.length ? html`<div class="list">${open.map(tripCard)}</div>`
          : html`<div class="empty">No trips are open for sign-up right now. New ones show up here when dispatch posts them.</div>`}
        ${drove.length ? html`
          <h2 class="section-title">Trips you drove <span class="muted small">(last 60 days)</span></h2>
          <div class="table-wrap card card-flush">
            <table class="table">
              <thead><tr><th>Day</th><th>Trip</th><th>Times</th></tr></thead>
              <tbody>${drove.map((t) => html`
                <tr>
                  <td class="nowrap">${fmtLongDay(t.date)}</td>
                  <td><strong>${t.title}</strong><div class="muted small">To ${t.destination}${tripBuses(t) ? ` · ${tripBuses(t)}` : ''}</div></td>
                  <td class="small">${tripTimes(t)}${tripLength(t) ? html`<div class="muted">${tripLength(t)}</div>` : ''}</td>
                </tr>`)}
              </tbody>
            </table>
          </div>` : ''}
      </div>`,
    mount(main) {
      const page = main.querySelector('#trips-page');
      const maps = new Map(); // trip id -> its map, once it has been opened
      page.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-trip-map]');
        if (!btn) return;
        const t = byId.get(btn.dataset.tripMap);
        const box = page.querySelector(`[data-trip-map-box="${t.id}"]`);
        const show = box.hidden;
        box.hidden = !show;
        btn.setAttribute('aria-expanded', String(show));
        btn.lastChild.textContent = show ? 'Hide map' : 'Show on map';
        if (!show || maps.has(t.id)) return;
        maps.set(t.id, null);
        try {
          const mapData = await NQMap.load();
          if (box.isConnected) maps.set(t.id, tripMap(box, mapData, t.spot, t.destination, { wheel: 'ctrl' }));
        } catch (ex) { maps.delete(t.id); box.textContent = ex.message; }
      });
      page.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-signup], [data-dropout]');
        if (!b) return;
        const on = 'signup' in b.dataset;
        const t = byId.get(on ? b.dataset.signup : b.dataset.dropout);
        if (on && t.conflicts.length
          && !confirm(`${t.title} overlaps ${tripConflicts(t.conflicts)}. Sign up anyway? Dispatch would need to cover it.`)) return;
        if (!on && !confirm(t.mine === 'standby'
          ? `Leave the standby list for ${t.title}?`
          : `Drop out of ${t.title} on ${fmtDay(t.date)}? ${t.standby ? 'The next driver on standby gets your spot.' : 'Dispatch will need another driver.'}`)) return;
        b.disabled = true;
        try {
          const r = await api(`/trips/${encodeURIComponent(t.id)}/signup`, { method: on ? 'POST' : 'DELETE' });
          state.flash = r.mine === 'driving' ? `You’re driving ${r.title} on ${fmtDay(r.date)}.`
            : r.mine === 'standby' ? `You’re on standby for ${r.title}, ${ordinal(r.standbyPlace)} in line. You move up if a driver drops out.`
            : `You’re off ${r.title}.`;
          render();
        } catch (ex) {
          if (ex instanceof AuthError) return;
          alert(ex.message);
          render();
        }
      });
      return () => { for (const m of maps.values()) if (m) m.destroy(); };
    },
  };
}

/* ---------------------------------------------------------------- dispatch */

// On the overview: trips in the next two weeks that still need drivers.
function adminTripsCard(data) {
  const short = data.trips.filter((t) => tripLive(t) && tripNeeds(t) && dayDiff(t.date) <= 14);
  if (!short.length) return '';
  const closed = short.filter((t) => t.state === 'closed').length;
  return html`
    <a class="status-card ${closed ? 'tone-warn' : 'tone-todo'} link-card" href="#/admin/trips">
      <div class="status-icon">${I.trip}</div>
      <div class="status-text">
        <strong>${plural(short.length, 'trip')} in the next two weeks ${short.length === 1 ? 'needs' : 'need'} drivers</strong>
        <span>${short.slice(0, 3).map((t) => `${t.title}, ${fmtDay(t.date)} (${tripNeeds(t)} more)`).join(' · ')}${short.length > 3 ? ' · …' : ''}${closed ? `. Sign-up has closed on ${closed === 1 ? 'one' : closed}: add drivers yourself.` : ''}</span>
      </div>
      <span class="btn btn-small">Trips</span>
    </a>`;
}

// who's driving, with a red chip for anyone who has something else on at the time
function tripDriversCell(t) {
  const driving = t.signups.filter((s) => s.driving);
  const clash = driving.filter((s) => s.conflicts.length);
  return html`
    ${driving.length ? html`<div>${driving.map((s) => s.name || s.username).join(', ')}</div>` : ''}
    <div class="chips trip-chips">${tripFillChip(t)}${clash.map((s) => html`<span class="chip chip-bad" title="${tripConflicts(s.conflicts, false)}">Overlap: ${s.name}</span>`)}</div>`;
}

// a trip's buses, with a red chip for any that is out of service or busy at the time
function tripBusesCell(t) {
  if (!tripBuses(t)) return html`<span class="muted">—</span>`;
  const bad = (t.busStatus || []).filter((b) => tripBusProblem(b));
  return html`
    <div>${tripBuses(t)}</div>
    ${bad.length ? html`<div class="chips trip-chips">${bad.map((b) => html`<span class="chip chip-bad" title="${tripBusProblem(b)}">${!b.inFleet ? 'Not in the fleet' : !b.inService ? 'Out of service' : 'Overlap'}: ${b.bus}</span>`)}</div>` : ''}`;
}

// What is wrong with putting a bus on a trip, or ''.
function tripBusProblem(b) {
  return [
    !b.inFleet && 'No longer in the fleet',
    !b.inService && `Out of service${b.reason ? `: ${b.reason}` : ''}`,
    b.conflicts.length && `Overlaps ${tripConflicts(b.conflicts, false)}`,
  ].filter(Boolean).join('. ');
}

async function viewAdminTrips() {
  const { trips } = await api('/admin/trips');
  const upcoming = trips.filter(tripLive);
  const earlier = trips.filter((t) => !tripLive(t) && dayDiff(t.date) >= -90).reverse();
  const short = upcoming.filter((t) => tripNeeds(t));
  const standby = upcoming.reduce((n, t) => n + t.standby, 0);
  const dayCell = (t) => html`<strong>${fmtDay(t.date)}</strong>${dayDiff(t.date) === 0 ? html` <span class="chip chip-today">Today</span>` : dayDiff(t.date) === 1 ? html` <span class="chip chip-upcoming">Tomorrow</span>` : ''}`;

  return {
    title: 'Trips',
    layout: 'wide',
    html: html`
      <section class="page-head head-row">
        <div>
          <h1>Trips</h1>
          <p class="muted">Field trips, games and other extra trips. Post a trip and drivers sign up on their Trips page: the first
            to sign up drive it, and the rest wait on standby in order. You can change who drives at any time.</p>
        </div>
        <a class="btn btn-primary" href="#/admin/trips/new">${I.plus}Post a trip</a>
      </section>
      <div class="stats stats-3">
        <div class="stat"><span>Upcoming trips</span><strong>${upcoming.length}</strong></div>
        <div class="stat ${short.length ? 'stat-warn' : upcoming.length ? 'stat-ok' : ''}"><span>Still need drivers</span><strong>${short.length}</strong></div>
        <div class="stat"><span>Drivers on standby</span><strong>${standby}</strong></div>
      </div>

      <h2 class="section-title">Upcoming</h2>
      ${upcoming.length ? html`
        <div class="table-wrap card card-flush">
          <table class="table trip-table">
            <thead><tr><th>Day</th><th>Trip</th><th>Times</th><th>Drivers</th><th>Buses</th><th>Sign-up</th><th></th></tr></thead>
            <tbody>
              ${upcoming.map((t) => html`
                <tr>
                  <td class="nowrap">${dayCell(t)}</td>
                  <td><a href="#/admin/trips/${t.id}"><strong>${t.title}</strong></a><div class="muted small">To ${t.destination}</div>${t.passengers ? html`<div class="muted small">${plural(t.passengers, 'passenger')}</div>` : ''}${t.spot ? html`<a class="small" href="#/admin/trips/${t.id}/directions">Directions</a>` : ''}</td>
                  <td class="small">${tripTimes(t)}</td>
                  <td>${tripDriversCell(t)}</td>
                  <td>${tripBusesCell(t)}</td>
                  <td class="small">${t.state === 'open' ? `Open until ${fmtStamp(t.signupEnds)}` : html`<span class="chip">Closed</span>`}</td>
                  <td class="right nowrap"><a class="btn btn-small" href="#/admin/trips/${t.id}">Open</a></td>
                </tr>`)}
            </tbody>
          </table>
        </div>` : html`<div class="empty">No upcoming trips. <a href="#/admin/trips/new">Post one</a> and drivers can sign up right away.</div>`}

      ${earlier.length ? html`
        <h2 class="section-title">Past and cancelled <span class="muted small">(last 90 days)</span></h2>
        <div class="table-wrap card card-flush">
          <table class="table trip-table">
            <thead><tr><th>Day</th><th>Trip</th><th>Drivers</th><th>Buses</th><th></th></tr></thead>
            <tbody>
              ${earlier.map((t) => html`
                <tr>
                  <td class="nowrap">${fmtLongDay(t.date)}</td>
                  <td><a href="#/admin/trips/${t.id}"><strong>${t.title}</strong></a><div class="muted small">To ${t.destination}</div></td>
                  <td>${t.state === 'cancelled' ? html`<span class="chip chip-bad">Cancelled</span>` : t.signups.filter((s) => s.driving).map((s) => s.name).join(', ') || '—'}</td>
                  <td>${tripBuses(t) || '—'}</td>
                  <td class="right nowrap"><a class="btn btn-small" href="#/admin/trips/${t.id}">Open</a></td>
                </tr>`)}
            </tbody>
          </table>
        </div>` : ''}`,
  };
}

// The drivers on a trip, in order, for dispatch: the first `drivers` drive, the rest are on standby.
function tripSignupPanel(t, everyone) {
  const list = t.signups;
  const locked = t.state === 'cancelled';
  const free = everyone.filter((d) => !list.some((s) => s.username === d.username));
  const need = tripNeeds(t);
  const row = (s, i) => html`
    ${i === t.drivers ? html`<li class="signup-split">Standby, in order</li>` : ''}
    <li class="pick-row${s.driving ? '' : ' is-standby'}">
      <span class="pick-rank" aria-hidden="true">${s.driving ? s.place : s.place - t.drivers}</span>
      <span class="pick-main">
        <strong>${s.name || s.username}</strong>
        <span class="muted small">${s.by ? `Added by ${s.by}` : 'Signed up'}${s.at ? ` ${fmtStamp(s.at)}` : ''}</span>
        ${s.conflicts.length ? html`<span class="usual">Overlaps ${tripConflicts(s.conflicts, false)}</span>` : ''}
      </span>
      ${locked ? '' : html`<span class="pick-tools">
        <button type="button" class="btn btn-small btn-ghost btn-icon" data-move="-1" data-user="${s.username}" aria-label="Move ${s.name} up" ${i === 0 ? raw('disabled') : ''}>${I.up}</button>
        <button type="button" class="btn btn-small btn-ghost btn-icon" data-move="1" data-user="${s.username}" aria-label="Move ${s.name} down" ${i === list.length - 1 ? raw('disabled') : ''}>${I.down}</button>
        <button type="button" class="btn btn-small btn-ghost" data-remove="${s.username}" aria-label="Take ${s.name} off this trip">Remove</button>
      </span>`}
    </li>`;
  return html`
    <h2 class="card-title" id="td-title">Drivers <span class="muted">· ${t.filled} of ${t.drivers}${t.standby ? ` · ${t.standby} on standby` : ''}</span></h2>
    <ul class="pick-list">${list.length ? list.map(row) : html`<li class="pick-empty muted">No one has signed up yet.</li>`}</ul>
    ${need && !locked ? html`<p class="usual td-need">Needs ${plural(need, 'more driver')}.</p>` : ''}
    ${!locked && free.length ? html`
      <div class="add-driver">
        <label class="sr-only" for="td-add">Add a driver</label>
        <select id="td-add" class="select select-small">
          <option value="">Add a driver…</option>
          ${free.map((d) => html`<option value="${d.username}">${d.name}</option>`)}
        </select>
        <button type="button" class="btn btn-small" id="td-add-btn">${I.plus}Add</button>
      </div>` : ''}
    <div class="form-error" id="td-error" role="alert" hidden></div>
    <p class="muted small">${locked ? 'The trip is cancelled. Put it back to change who drives.'
      : `${t.drivers === 1 ? 'The first driver on the list drives' : `The first ${t.drivers} drivers on the list drive`}; the rest wait on standby in this order. Changes save right away${t.state === 'open' ? ', and drivers can still sign up or drop out until sign-up closes' : ''}.`}</p>`;
}

// The Buses part of the trip form. `picked` are the bus names on the trip, `fleet` every bus and
// how it stands at the trip's day and times.
function tripBusPicker(picked, fleet, locked) {
  const byName = new Map(fleet.map((b) => [b.bus, b]));
  const rest = fleet.filter((b) => !picked.includes(b.bus));
  const groups = [
    ['Free', rest.filter((b) => b.inService && !b.conflicts.length)],
    ['Busy at that time', rest.filter((b) => b.inService && b.conflicts.length)],
    ['Out of service', rest.filter((b) => !b.inService)],
  ].filter(([, list]) => list.length);
  const option = (b) => html`<option value="${b.bus}">${b.bus}${b.spare ? ' (spare)' : ''}${b.conflicts.length ? ` · ${b.conflicts.map((c) => c.name).join(', ')}` : ''}</option>`;
  return html`
    ${picked.length ? html`<ul class="pick-list">${picked.map((name) => {
      const b = byName.get(name) || { bus: name, inFleet: false, inService: true, conflicts: [] };
      return html`
        <li class="pick-row">
          <span class="trip-bus-icon">${I.bus}</span>
          <span class="pick-main"><strong>${name}</strong>${tripBusProblem(b) ? html`<span class="usual">${tripBusProblem(b)}</span>` : ''}</span>
          ${locked ? '' : html`<span class="pick-tools"><button type="button" class="btn btn-small btn-ghost" data-bus-remove="${name}" aria-label="Take ${name} off this trip">Remove</button></span>`}
        </li>`;
    })}</ul>` : locked ? html`<p class="muted small">No buses on this trip.</p>` : ''}
    ${locked ? '' : rest.length ? html`
      <div class="add-driver">
        <select id="t-bus-add" class="select select-small" aria-label="Add a bus">
          <option value="">Add a bus…</option>
          ${groups.map(([label, list]) => html`<optgroup label="${label}">${list.map(option)}</optgroup>`)}
        </select>
        <button type="button" class="btn btn-small" id="t-bus-btn">${I.plus}Add</button>
      </div>` : fleet.length ? '' : html`<p class="muted small">There are no buses in the fleet yet. Add them on the Bus roster page.</p>`}`;
}

const tripBusQuery = (v) => '/admin/trips/buses?' + new URLSearchParams({
  id: v.id || '', date: v.date || '', reportTime: v.reportTime || '', departTime: v.departTime || '', returnTime: v.returnTime || '',
});

/* ---------- a place on the map, on the trip form ---------- */

// The button under a place's box ("Going to", "Pick up at") and the map it opens. `id` is the box's.
const spotRow = (id, what) => html`
  <div class="trip-spot">
    <button type="button" class="btn btn-small" id="${id}-btn" aria-expanded="false" aria-controls="${id}-place">${I.pin}<span>Place on map</span><span class="sr-only"> for ${what}</span></button>
    <span class="small" id="${id}-spot"></span>
  </div>`;
const spotPanel = (id, title) => html`
  <div class="trip-place" id="${id}-place" hidden>
    <span class="field-label">${title}</span>
    <div class="trip-map" id="${id}-map"></div>
    <p class="muted small" id="${id}-help" role="status"></p>
  </div>`;

// Runs one of them: "Place on map" opens the map, and a click or a drag sets the pin. spot() is
// what to save with the form. words: { pin, ask } name the pin and say what to click. onOpen runs
// when its map opens, so the form can close the other one.
function spotPicker(root, id, first, locked, words, onOpen) {
  const $ = (part) => root.querySelector(`#${id}${part}`);
  const input = $(''), btn = $('-btn'), place = $('-place');
  let spot = first || null;
  let map = null;
  let mapData = null;
  let named = ''; // the name a click put in the box, replaced by the next click until it's typed over
  const help = (text) => { $('-help').textContent = text; };
  const pinName = () => input.value.trim() || words.pin;
  const show = () => {
    $('-spot').innerHTML = spot ? html`<span class="muted mono">${NQMap.ror(spot.x, spot.y)}</span>${locked ? '' : html` <button type="button" class="link-btn" data-spot-off>Take off the map</button>`}`.s : '';
    btn.querySelector('span').textContent = !place.hidden ? 'Close map' : spot ? 'Change spot' : 'Place on map';
    btn.setAttribute('aria-expanded', String(!place.hidden));
  };
  const setSpot = (p) => {
    spot = p ? { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 } : null;
    if (map) { map.setRoute(tripPin(spot, pinName()), { fit: false }); map.setActive(0); }
    show();
  };
  // a click or a drop: names the place too, unless a name has been typed
  const pick = (x, y) => {
    const house = map.showsHouses() ? NQMap.houseAt(mapData, x, y) : null;
    const name = house ? house.address : NQMap.describe(mapData, x, y);
    if ((!input.value.trim() || input.value === named) && name !== NQMap.ror(x, y)) { input.value = name; named = name; }
    setSpot(house || { x, y });
    help('Drag the pin or click somewhere else to move it.');
  };
  // what is typed in the box, when the map knows it: a place's name or a house's address
  const known = (text) => {
    const at = mapData.places.find((p) => text.toLowerCase().includes(p.name.toLowerCase()));
    if (at) return at;
    for (const part of text.split(',')) {
      const found = NQMap.findHouses(mapData, part);
      if (found && found.houses.length === 1) return found.houses[0];
    }
    return null;
  };
  btn.addEventListener('click', async () => {
    place.hidden = !place.hidden;
    show();
    if (place.hidden) return;
    onOpen();
    if (!mapData) {
      help('Loading the map…');
      try { mapData = await NQMap.load(); } catch (ex) { help(ex.message); return; }
      if (!place.isConnected || place.hidden) return;
    }
    const text = input.value.trim();
    const at = !spot && text ? known(text) : null;
    if (at) setSpot(at);
    help(at ? `Found ${at.address || at.name}. Drag the pin or click somewhere else if that’s not it.`
      : spot ? 'Drag the pin or click somewhere else to move it.'
      : text ? `The map has no “${text.split(',')[0]}”. Click where it is.` : words.ask);
    if (!map) map = tripMap($('-map'), mapData, spot, pinName(), { editable: true, onMapClick: pick, onStopMove: (i, x, y) => pick(x, y) });
    else if (at) map.focusPoint(spot.x, spot.y);
    place.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  $('-spot').addEventListener('click', (e) => {
    if (!e.target.closest('[data-spot-off]')) return;
    setSpot(null);
    help(words.ask);
    btn.focus();
  });
  input.addEventListener('change', () => { if (map && spot) setSpot(spot); }); // the pin carries the name
  show();
  return { spot: () => spot, close() { place.hidden = true; show(); }, destroy() { if (map) map.destroy(); } };
}

async function viewAdminTripEdit(id) {
  const isNew = !id;
  const data = isNew ? null : await api('/admin/trips/' + encodeURIComponent(id));
  const t = isNew ? null : data.trip;
  const everyone = isNew ? [] : data.drivers;
  const v = t || { title: '', destination: '', pickup: '', date: '', reportTime: '', departTime: '', returnTime: '', drivers: 1, passengers: null, buses: [], spot: null, pickupSpot: null, closesAt: '', notes: '' };
  let fleet = (await api(tripBusQuery(v))).buses;
  const picked = (v.buses || []).slice();
  const closes = v.closesAt ? new Date(v.closesAt) : null;
  const locked = Boolean(t && t.state === 'cancelled');

  let top = '';
  if (t) {
    const counts = `${t.filled} of ${plural(t.drivers, 'driver')}${t.standby ? ` · ${t.standby} on standby` : ''}`;
    if (t.state === 'open') {
      top = html`
        <div class="status-card tone-todo">
          <div class="status-icon">${I.clock}</div>
          <div class="status-text"><strong>Sign-up open until ${fmtStamp(t.signupEnds)}</strong><span>Closes ${fmtUntil(t.signupEnds)} · ${counts}</span></div>
        </div>`;
    } else if (t.state === 'closed') {
      top = html`
        <div class="status-card ${tripNeeds(t) ? 'tone-warn' : 'tone-ok'}">
          <div class="status-icon">${I.clock}</div>
          <div class="status-text"><strong>Sign-up closed ${fmtStamp(t.signupEnds)}</strong><span>${counts}. ${tripNeeds(t) ? 'Add the drivers it still needs yourself.' : 'You can still change who drives.'}</span></div>
        </div>`;
    } else if (t.state === 'past') {
      top = html`
        <div class="status-card tone-plain">
          <div class="status-icon">${I.check}</div>
          <div class="status-text"><strong>This trip was ${fmtLongDay(t.date)}</strong><span>${counts}</span></div>
        </div>`;
    } else {
      top = html`
        <div class="status-card tone-bad">
          <div class="status-icon">${I.stop}</div>
          <div class="status-text"><strong>Cancelled ${fmtStamp(t.cancelledAt)}${t.cancelledBy ? ` by ${t.cancelledBy}` : ''}</strong><span>Drivers who signed up see that it was cancelled.</span></div>
          ${t.date >= state.today ? html`<button type="button" class="btn" id="trip-restore">Put the trip back</button>` : ''}
        </div>`;
    }
  }

  const form = html`
    <form id="trip-form" class="card trip-form" novalidate>
      <fieldset ${locked ? raw('disabled') : ''}>
        <div class="grid-2">
          <div class="field">
            <label for="t-title">Group or event</label>
            <input id="t-title" maxlength="80" value="${v.title}" placeholder="BHS Varsity Basketball" autocomplete="off" required>
          </div>
          <div class="field">
            <label for="t-dest">Going to</label>
            <input id="t-dest" maxlength="120" value="${v.destination}" placeholder="Lewiston High School, 156 East Ave" autocomplete="off" required>
            ${spotRow('t-dest', 'where the trip goes')}
          </div>
          <div class="field">
            <label for="t-pickup">Pick up at <span class="muted">(optional)</span></label>
            <input id="t-pickup" maxlength="120" value="${v.pickup}" placeholder="Bartlett High School, gym door" autocomplete="off">
            ${spotRow('t-pickup', 'the pick-up')}
          </div>
          <div class="field">
            <label for="t-date">Day</label>
            <input type="date" id="t-date" value="${v.date}" ${isNew ? raw(`min="${state.today}"`) : ''} required>
          </div>
        </div>
        ${spotPanel('t-dest', 'Going to, on the map')}
        ${spotPanel('t-pickup', 'Pick up at, on the map')}
        <div class="grid-3 trip-times">
          <div class="field">
            <label for="t-report">Report <span class="muted">(optional)</span></label>
            <input type="time" id="t-report" value="${v.reportTime}">
          </div>
          <div class="field">
            <label for="t-depart">Leaves</label>
            <input type="time" id="t-depart" value="${v.departTime}" required>
          </div>
          <div class="field">
            <label for="t-return">Back about <span class="muted">(optional)</span></label>
            <input type="time" id="t-return" value="${v.returnTime}">
          </div>
        </div>
        <div class="grid-2 trip-times">
          <div class="field">
            <label for="t-passengers">Passengers <span class="muted">(optional)</span></label>
            <input type="number" id="t-passengers" min="1" max="2000" step="1" value="${v.passengers || ''}" placeholder="45" inputmode="numeric">
          </div>
          <div class="field">
            <label for="t-drivers">Drivers needed</label>
            <input type="number" id="t-drivers" min="1" max="20" step="1" value="${v.drivers}" required>
          </div>
          <div class="field">
            <span class="field-label" id="t-close-label">Sign-up closes <span class="muted">(optional)</span></span>
            <div class="close-time">
              <input type="date" id="t-close-date" value="${closes ? toDay(closes) : ''}" aria-labelledby="t-close-label">
              <input type="time" id="t-close-time" value="${closes ? hhmmOf(closes) : '15:00'}" aria-label="Sign-up closing time">
            </div>
            <span class="muted small">With no day, sign-up stays open until the trip leaves.</span>
          </div>
        </div>
        <div class="field trip-buses" role="group" aria-labelledby="t-buses-label">
          <span class="field-label" id="t-buses-label">Buses <span class="muted">(optional)</span></span>
          <div id="t-buses">${tripBusPicker(picked, fleet, locked)}</div>
          ${locked ? '' : html`<span class="muted small">Drivers see these on their Trips page once you ${isNew ? 'post the trip' : 'save'}.</span>`}
        </div>
        <div class="field">
          <label for="t-notes">Notes for drivers <span class="muted">(optional)</span></label>
          <textarea id="t-notes" rows="3" maxlength="600" placeholder="Where to park, who to meet, meal money…">${v.notes}</textarea>
        </div>
      </fieldset>
      <div class="form-error" id="trip-error" role="alert" hidden></div>
      <div class="form-actions">
        ${t && tripLive(t) ? html`<button type="button" class="btn btn-danger" id="trip-cancel">Cancel this trip</button>` : html`<a class="btn btn-ghost" href="#/admin/trips">Back to trips</a>`}
        ${locked ? '' : html`<button type="submit" class="btn btn-primary btn-lg">${isNew ? 'Post trip' : 'Save changes'}</button>`}
      </div>
    </form>`;

  return {
    title: t ? t.title : 'Post a trip',
    layout: t ? 'wide' : undefined,
    html: html`
      <a class="back" href="#/admin/trips">${I.back}Trips</a>
      <section class="page-head head-row">
        <div>
          ${t ? html`<p class="eyebrow">${fmtLongDay(t.date)}</p>` : ''}
          <h1>${t ? t.title : 'Post a trip'}</h1>
          ${t ? html`<p class="muted">To ${t.destination}</p>`
            : html`<p class="muted">Drivers see it on their Trips page as soon as it’s posted, and the first to sign up drive it.</p>`}
        </div>
        ${t ? html`<div class="actions"><a class="btn" id="t-directions" href="#/admin/trips/${t.id}/directions">${I.print}Directions</a></div>` : ''}
      </section>
      ${top}
      ${t ? html`
        <div class="trip-layout">
          ${form}
          <aside class="card trip-drivers" id="trip-drivers" aria-labelledby="td-title">${tripSignupPanel(t, everyone)}</aside>
        </div>` : form}`,
    mount(main) {
      const formEl = main.querySelector('#trip-form');
      const $ = (sel) => main.querySelector(sel);
      const errBox = $('#trip-error');
      const fail = (msg, sel) => { errBox.textContent = msg; errBox.hidden = false; if (sel) $(sel).focus(); };

      // a new trip: sign-up closes the day before at 3 PM, unless that's already past
      // (then it stays open until the trip leaves). Typing a closing day yourself stops this.
      let closeTouched = !isNew;
      $('#t-close-date').addEventListener('input', () => { closeTouched = true; });
      $('#t-date').addEventListener('change', () => {
        if (closeTouched) return;
        const day = $('#t-date').value;
        const before = day ? addDays(day, -1) : '';
        const ok = before && new Date(`${before}T15:00`) > new Date();
        $('#t-close-date').value = ok ? before : '';
        $('#t-close-time').value = '15:00';
      });

      const goes = spotPicker(main, 't-dest', v.spot, locked, { pin: 'The trip goes here', ask: 'Click the map where the trip goes.' }, () => picks.close());
      const picks = spotPicker(main, 't-pickup', v.pickupSpot, locked, { pin: 'Pick up here', ask: 'Click the map where the bus picks up.' }, () => goes.close());
      const cleanup = () => { goes.destroy(); picks.destroy(); };

      // buses: picked here, saved with the rest of the form. A new day or time asks the server
      // again which are free.
      const busBox = $('#t-buses');
      const drawBuses = (focus) => {
        const chosen = $('#t-bus-add') ? $('#t-bus-add').value : '';
        busBox.innerHTML = tripBusPicker(picked, fleet, locked).s;
        const sel = $('#t-bus-add');
        if (sel && !focus) sel.value = chosen;
        if (focus && $(focus)) $(focus).focus();
      };
      const addBus = () => {
        const sel = $('#t-bus-add');
        if (!sel || !sel.value) return false;
        picked.push(sel.value);
        return true;
      };
      busBox.addEventListener('click', (e) => {
        const rm = e.target.closest('[data-bus-remove]');
        if (rm) { picked.splice(picked.indexOf(rm.dataset.busRemove), 1); drawBuses('#t-bus-add'); }
        else if (e.target.closest('#t-bus-btn')) { if (addBus()) drawBuses('#t-bus-add'); else $('#t-bus-add').focus(); }
      });
      let busAsk = 0;
      const recheckBuses = async () => {
        const mine = ++busAsk;
        try {
          const got = await api(tripBusQuery({
            id: t ? t.id : '', date: $('#t-date').value, reportTime: $('#t-report').value, departTime: $('#t-depart').value, returnTime: $('#t-return').value,
          }));
          if (mine !== busAsk || !busBox.isConnected) return;
          fleet = got.buses;
          drawBuses();
        } catch { /* the buses stay as they were; saving still checks them */ }
      };
      if (!locked) for (const sel of ['#t-date', '#t-report', '#t-depart', '#t-return']) $(sel).addEventListener('change', recheckBuses);

      formEl.addEventListener('submit', async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        if (addBus()) drawBuses(); // a bus chosen but not added yet still counts
        const body = {
          title: $('#t-title').value.trim(),
          destination: $('#t-dest').value.trim(),
          pickup: $('#t-pickup').value.trim(),
          date: $('#t-date').value,
          reportTime: $('#t-report').value,
          departTime: $('#t-depart').value,
          returnTime: $('#t-return').value,
          drivers: Number($('#t-drivers').value),
          passengers: $('#t-passengers').value.trim() ? Number($('#t-passengers').value) : null,
          buses: picked,
          spot: goes.spot(),
          pickupSpot: picks.spot(),
          notes: $('#t-notes').value.trim(),
          closesAt: '',
        };
        if (!body.title) return fail('Say who the trip is for, like “BHS Varsity Basketball”.', '#t-title');
        if (!body.destination) return fail('Enter where the trip goes.', '#t-dest');
        if (!body.date) return fail('Pick the day of the trip.', '#t-date');
        if (!body.departTime) return fail('Enter when the trip leaves.', '#t-depart');
        if (!Number.isInteger(body.drivers) || body.drivers < 1 || body.drivers > 20) return fail('Drivers needed is a number from 1 to 20.', '#t-drivers');
        if (!$('#t-passengers').validity.valid) return fail('Passengers is a number from 1 to 2000. Leave it empty if you don’t know yet.', '#t-passengers');
        const closeDay = $('#t-close-date').value;
        if (closeDay) body.closesAt = momentFrom(closeDay, $('#t-close-time').value);
        if (t && body.drivers < t.filled && !confirm(`${plural(t.filled - body.drivers, 'driver')} on this trip will move to standby. Save anyway?`)) return;
        const btn = formEl.querySelector('[type=submit]');
        btn.disabled = true;
        try {
          await api(isNew ? '/admin/trips' : '/admin/trips/' + encodeURIComponent(t.id), { method: isNew ? 'POST' : 'PUT', body });
          state.flash = isNew ? `Posted ${body.title}. Drivers can sign up now.` : `${body.title} saved.`;
          if (isNew) location.hash = '#/admin/trips'; else render();
        } catch (ex) {
          if (ex instanceof AuthError) return;
          btn.disabled = false;
          fail(ex.message);
        }
      });

      // the directions are for the trip as it was last saved
      const asPosted = () => JSON.stringify([[...formEl.elements].map((el) => el.value), picked, goes.spot(), picks.spot()]);
      const opened = asPosted();
      const dirs = $('#t-directions');
      if (dirs) {
        dirs.addEventListener('click', (e) => {
          if (asPosted() !== opened && !confirm('Your changes to this trip aren’t saved, so the directions won’t have them. Leave without saving?')) e.preventDefault();
        });
      }

      const act = async (btn, call, flash) => {
        btn.disabled = true;
        try {
          await call();
          state.flash = flash;
          render();
        } catch (ex) {
          if (ex instanceof AuthError) return;
          btn.disabled = false;
          alert(ex.message);
        }
      };
      const cancel = $('#trip-cancel');
      if (cancel) {
        cancel.addEventListener('click', () => {
          const n = t.signups.length;
          if (!confirm(`Cancel ${t.title} on ${fmtDay(t.date)}?${n ? ` ${plural(n, 'driver')} signed up will see that it was cancelled.` : ''} You can put it back later.`)) return;
          act(cancel, () => api('/admin/trips/' + encodeURIComponent(t.id), { method: 'DELETE' }), `${t.title} is cancelled.`);
        });
      }
      const restore = $('#trip-restore');
      if (restore) {
        restore.addEventListener('click', () => act(restore, () => api(`/admin/trips/${encodeURIComponent(t.id)}/restore`, { method: 'POST' }),
          `${t.title} is back on. Drivers who signed up keep their places.`));
      }

      // who drives: move, remove and add save right away and redraw only this panel, so the
      // trip form keeps anything typed in it
      const panel = $('#trip-drivers');
      if (!panel || locked) return cleanup;
      let trip = t;
      const save = async (usernames, focus) => {
        const err = panel.querySelector('#td-error');
        for (const b of panel.querySelectorAll('button, select')) b.disabled = true;
        try {
          const out = await api(`/admin/trips/${encodeURIComponent(trip.id)}/signups`, { method: 'PUT', body: { usernames } });
          trip = out.trip;
          panel.innerHTML = tripSignupPanel(trip, out.drivers).s;
          for (const sel of focus) {
            const el = panel.querySelector(sel);
            if (el && !el.disabled) { el.focus(); break; }
          }
        } catch (ex) {
          if (ex instanceof AuthError) return;
          for (const b of panel.querySelectorAll('button, select')) b.disabled = false;
          err.textContent = ex.message;
          err.hidden = false;
        }
      };
      const q = (attr, user) => `[${attr}="${CSS.escape(user)}"]`;
      panel.addEventListener('click', (e) => {
        const names = trip.signups.map((s) => s.username);
        const mv = e.target.closest('[data-move]');
        const rm = e.target.closest('[data-remove]');
        if (mv) {
          const i = names.indexOf(mv.dataset.user);
          const j = i + Number(mv.dataset.move);
          if (i < 0 || j < 0 || j >= names.length) return;
          [names[i], names[j]] = [names[j], names[i]];
          save(names, [`${q('data-user', mv.dataset.user)}[data-move="${mv.dataset.move}"]`, `${q('data-user', mv.dataset.user)}[data-move="${-mv.dataset.move}"]`]);
        } else if (rm) {
          const s = trip.signups.find((x) => x.username === rm.dataset.remove);
          const i = names.indexOf(rm.dataset.remove);
          if (s.driving && trip.standby && !confirm(`Take ${s.name} off this trip? The next driver on standby moves up.`)) return;
          names.splice(i, 1);
          const next = names[Math.min(i, names.length - 1)];
          save(names, next ? [q('data-remove', next)] : ['#td-add']);
        } else if (e.target.closest('#td-add-btn')) {
          const pick = panel.querySelector('#td-add').value;
          if (!pick) { panel.querySelector('#td-add').focus(); return; }
          save([...names, pick], ['#td-add', q('data-remove', pick)]);
        }
      });
      return cleanup;
    },
  };
}

/* ---------------------------------------------------------------- the trip sheet */

/* A trip on paper: its times, buses and drivers, a map, and turn-by-turn directions from the bus
   lot to the pick-up (when it's on the map) and on to where the trip goes. "Way back" adds the
   drive home. It borrows the route sheet's layout and its way of printing maps. */
async function viewTripDirections(id, admin) {
  const t = admin ? (await api('/admin/trips/' + encodeURIComponent(id))).trip
    : (await api('/trips')).trips.find((x) => x.id === id);
  if (!t) throw new Error('That trip isn’t posted any more.');
  const back = admin ? `#/admin/trips/${t.id}` : '#/trips';
  const backLink = html`<a class="back" href="${back}" data-print>${I.back}${admin ? t.title : 'Trips'}</a>`;
  if (!t.spot) {
    return {
      title: `Directions: ${t.title}`,
      html: html`${backLink}
        <section class="page-head"><h1>${t.title}</h1><p class="muted">To ${t.destination}</p></section>
        <div class="empty">${admin ? html`There are no directions yet, because this trip isn’t on the map. <a href="${back}">Open the trip</a>, press <strong>Place on map</strong> under Going to, and save.`
          : 'There are no directions yet, because dispatch hasn’t put this trip on the map.'}</div>`,
    };
  }

  const mapData = await NQMap.load();
  const lot = busLot(mapData);
  const from = lot ? { x: lot.x, y: lot.y, name: lot.name, title: lot.name } : null;
  const point = (spot, name, label) => ({ x: spot.x, y: spot.y, label, name, title: name, kind: 'stop' });
  const pickup = t.pickupSpot ? point(t.pickupSpot, t.pickup || 'the pick-up', 'A') : null;
  const dest = point(t.spot, t.destination, pickup ? 'B' : 'A');
  const there = { start: from, stops: [pickup, dest].filter(Boolean), end: null };
  // on paper each place is called by its name, so the directions leave the letters out
  const unlettered = (p) => p && { ...p, label: '' };
  const dirsThere = { ...there, stops: there.stops.map(unlettered) };
  const dirsBack = { start: unlettered(dest), stops: [unlettered(pickup)].filter(Boolean), end: from };
  const shapeOf = { stops: there.stops, depot: from };
  const drivers = admin ? t.signups.filter((s) => s.driving).map((s) => s.name) : t.names;
  const where = (label, name, spot, letter) => html`
    <p><strong>${letter ? `${letter} · ` : ''}${label}:</strong> ${name}${spot ? html` <span class="mono muted small">${NQMap.ror(spot.x, spot.y)}</span>` : ''}</p>`;
  const dirsBox = (key, title) => html`
    <div class="sheet-dirs" data-trip-dirs="${key}" ${key === 'back' ? raw('hidden') : ''}>
      <div class="sheet-dirs-head"><strong>${title}</strong><span class="dir-sum muted"></span></div>
      <ol class="dir-list"><li class="dir-wait muted small">Working out the drive along the streets…</li></ol>
    </div>`;

  return {
    title: `Directions: ${t.title}`,
    layout: 'wide',
    html: html`
      <div id="trip-sheet">
        ${backLink}
        <section class="page-head head-row" data-print>
          <div>
            <h1>Directions</h1>
            <p class="muted">The drive to ${t.destination}, to print or read on a phone.</p>
          </div>
          <div class="actions">
            <label class="sheet-toggle"><input type="checkbox" id="trip-back"> Way back</label>
            <button type="button" class="btn btn-primary" id="trip-print">${I.print}Print</button>
          </div>
        </section>
        <article class="rsheet trip-sheet">
          <header class="sheet-head">
            <div>
              <p class="sheet-eyebrow">${brandLogo() ? html`<img class="sheet-logo" src="${brandLogo()}" alt="">` : ''}<span>${brandName()} · Trip sheet</span></p>
              <h2>${t.title}</h2>
              <p class="sheet-sub">To ${t.destination}</p>
            </div>
            <p class="sheet-run">${t.state === 'cancelled' ? html`<strong>Cancelled</strong> · ` : ''}${fmtLongDay(t.date)}</p>
          </header>
          <div class="sheet-facts">
            <div><span>Report</span><strong>${fmtTime(t.reportTime) || '—'}</strong></div>
            <div><span>Leaves</span><strong>${fmtTime(t.departTime) || '—'}</strong></div>
            <div><span>Back about</span><strong>${fmtTime(t.returnTime) || '—'}</strong></div>
            <div><span>${(t.buses || []).length > 1 ? 'Buses' : 'Bus'}</span><strong>${tripBuses(t) || '—'}</strong></div>
            <div><span>${drivers.length > 1 ? 'Drivers' : 'Driver'}</span><strong>${drivers.join(', ') || '—'}</strong></div>
            <div><span>Distance there</span><strong id="trip-dist">—</strong></div>
          </div>
          <div class="sheet-top ${mapShape(shapeOf).side ? 'is-side' : ''}">
            <div class="sheet-map" id="trip-sheet-map" aria-label="Map of the drive to ${t.destination}"></div>
            <div class="sheet-side">
              <div class="sheet-where">
                ${from ? where('Leave from', from.name, from) : ''}
                ${t.pickup || pickup ? where('Pick up', t.pickup || 'On the map', pickup, pickup && pickup.label) : ''}
                ${t.pickup && !pickup ? html`<p class="muted small">The pick-up isn’t on the map, so the directions go straight to ${t.destination}.</p>` : ''}
                ${where('Going to', t.destination, dest, dest.label)}
                ${t.passengers ? html`<p><strong>Passengers:</strong> ${t.passengers}</p>` : ''}
              </div>
              ${t.notes ? html`<div class="sheet-note"><strong>Notes for drivers</strong><p>${t.notes}</p></div>` : ''}
            </div>
          </div>
          ${dirsBox('there', `Directions to ${t.destination}`)}
          ${dirsBox('back', 'Way back')}
          <footer class="sheet-foot"><span>${t.id}</span><span>Printed ${fmtDay(state.today, true)}</span></footer>
        </article>
      </div>`,
    mount(main) {
      const page = main.querySelector('#trip-sheet');
      const box = page.querySelector('#trip-sheet-map');
      const dirs = (key) => page.querySelector(`[data-trip-dirs="${key}"]`);
      const { snapshot, laterSnap, stopSnaps } = sheetSnapshots(page);
      shapeMapBox(box, null, mapShape(shapeOf));
      const map = NQMap.create(box, mapData, { route: there, wheel: 'ctrl', fitPad: 28 });
      const stopPath = addStreetPath(map, there, (res) => {
        if (res.routed) page.querySelector('#trip-dist').textContent = `${fmtDist(res.metres)} by street`;
        fillDirections(dirs('there'), mapData, dirsThere);
        fillDirections(dirs('back'), mapData, dirsBack);
        shapeMapBox(box, map, mapShape(shapeOf, res.path), res.path);
        laterSnap();
      });
      page.querySelector('#trip-back').addEventListener('change', (e) => { dirs('back').hidden = !e.target.checked; });
      page.querySelector('#trip-print').addEventListener('click', () => { snapshot(); window.print(); });
      return () => { stopSnaps(); stopPath(); map.destroy(); };
    },
  };
}

/* ---------------------------------------------------------------- pages */

PAGES.push(
  { re: /^#\/trips$/, view: viewTrips, tab: 'trips' },
  { re: /^#\/trips\/(TR-[0-9A-F]{6})\/directions$/, view: (id) => viewTripDirections(id, false), tab: 'trips' },
  { re: /^#\/admin\/trips\/(TR-[0-9A-F]{6})\/directions$/, view: (id) => viewTripDirections(id, true), tab: 'a-trips', roles: ADMIN_ONLY },
  { re: /^#\/admin\/trips$/, view: viewAdminTrips, tab: 'a-trips', roles: ADMIN_ONLY },
  { re: /^#\/admin\/trips\/new$/, view: () => viewAdminTripEdit(null), tab: 'a-trips', roles: ADMIN_ONLY },
  { re: /^#\/admin\/trips\/(TR-[0-9A-F]{6})$/, view: viewAdminTripEdit, tab: 'a-trips', roles: ADMIN_ONLY },
);
