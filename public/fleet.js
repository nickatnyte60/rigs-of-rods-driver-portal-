'use strict';

/*
  The fleet as cards, and the fleet roster on paper. The Bus roster tab opens on the day's
  spreadsheet (roster.js); "Bus cards" there is this page.
  Uses the helpers in app.js, shop.js and roster.js and adds its pages to PAGES.

    #/admin/buses/cards                    a card a bus: what it is, its status, driver, odometer
                                           and last inspection, with a filter for each status
    #/admin/buses/print/cards|table        the fleet roster to print, as cards or a table; add
                                           /ok, /repair, /shop or /out for one status
    #/admin/buses/print/bus/Bus%2014       one bus's card to print

  A bus's status comes from the shop: out of service, in maintenance (a work order someone is
  working on or has parts coming for), needs repair (a work order no one has started) or operational.
  The driver is the one on its routes for the year, not a sub for the day.
*/

const FLEET_STATES = {
  ok: { label: 'Operational', chip: 'chip-ok' },
  repair: { label: 'Needs repair', chip: 'chip-warn' },
  shop: { label: 'In maintenance', chip: 'chip-upcoming' },
  out: { label: 'Out of service', chip: 'chip-bad' },
};
const fleetState = (b) => (!b.inService ? 'out' : b.workingOrders ? 'shop' : b.openOrders ? 'repair' : 'ok');

// Every bus with its status and its drivers.
async function loadFleetCards() {
  const [fleet, routes] = await Promise.all([api('/shop/fleet'), api('/admin/routes')]);
  return fleet.map((b) => {
    const runs = new Map(); // driver -> the runs they take it on
    for (const r of routes) {
      if (r.vehicle !== b.bus) continue;
      const who = r.driverName || r.username;
      runs.set(who, (runs.get(who) || []).concat(r.run || []));
    }
    const drivers = runs.size < 2 ? [...runs.keys()] : [...runs].map(([who, list]) => (list.length ? `${who} (${[...new Set(list)].join(', ')})` : who));
    return { ...b, state: fleetState(b), driver: drivers.join(', ') || 'Unassigned' };
  });
}

const fleetCount = (buses, key) => buses.filter((b) => b.state === key).length;
// "6 buses · 3 operational · 3 needing attention"
function fleetSummary(buses) {
  const ok = fleetCount(buses, 'ok');
  return [plural(buses.length, 'bus', 'buses'), `${ok} operational`, buses.length > ok && `${buses.length - ok} needing attention`].filter(Boolean).join(' · ');
}
const fleetSub = (b) => [b.seats && plural(b.seats, 'passenger'), b.plate].filter(Boolean).join(' · ');
const fleetInspected = (b) => (b.lastInspection
  ? new Date(`${b.lastInspection.date}T12:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '');
const fleetResult = (b) => (!b.lastInspection ? '' : b.lastInspection.safeToOperate && !b.lastInspection.defectCount ? 'Passed' : 'Flagged');
// what the shop says is wrong with it
const fleetWhy = (b) => (b.state === 'out' ? b.reason : b.state === 'ok' ? ''
  : `${plural(b.openOrders, 'open work order')}${b.urgentOrders ? `, ${b.urgentOrders} urgent` : ''}`);

// The square with a bus's number: "Bus 14" is BUS over 14. A name with no number goes in whole.
function fleetNo(bus) {
  const m = /^(\D+?)\s*(\d\S*)$/.exec(bus);
  return m ? html`<span class="fleet-no"><small>${m[1]}</small><b>${m[2]}</b></span>` : html`<span class="fleet-no"><b class="is-word">${bus}</b></span>`;
}

// One card. paper: the printed one, which has no buttons.
function fleetCard(b, paper) {
  const st = FLEET_STATES[b.state];
  const result = fleetResult(b);
  const at = encodeURIComponent(b.bus);
  return html`
    <article class="${paper ? '' : 'card '}fleet-card" data-bus="${b.bus}">
      <header class="fleet-top">
        ${fleetNo(b.bus)}
        <div class="fleet-what"><strong>${busLabel(b) || html`<span class="muted">No make or model yet</span>`}</strong><span class="muted">${fleetSub(b)}</span></div>
        <span class="chip ${st.chip}">${st.label}</span>
      </header>
      ${fleetWhy(b) ? html`<p class="fleet-why">${fleetWhy(b)}</p>` : ''}
      <dl class="fleet-facts">
        <div><dt>Driver</dt><dd>${b.driver}</dd></div>
        <div><dt>Odometer</dt><dd>${b.odometer ? `${fmtMiles(b.odometer)} mi` : '—'}</dd></div>
        <div><dt>Last inspection</dt><dd>${fleetInspected(b) || 'Not on file'}</dd></div>
        <div><dt>Result</dt><dd>${!result ? '—' : paper ? result
          : html`<a class="chip ${result === 'Passed' ? 'chip-ok' : 'chip-bad'}" href="#/shop/${b.lastInspection.kind}trips/${b.lastInspection.id}">${result}</a>`}</dd></div>
      </dl>
      <footer class="fleet-foot">
        <span class="fleet-vin">${b.vin ? `VIN ${b.vin}` : 'VIN not on file'}</span>
        ${paper ? '' : html`<span class="fleet-acts">
          <a class="btn btn-small btn-ghost" href="#/admin/buses/print/bus/${at}" aria-label="Print ${b.bus}">${I.print}Print</a>
          <a class="btn btn-small btn-ghost" href="${busHref(b.bus)}" data-edit aria-label="Edit ${b.bus}">${I.wrench}Edit</a>
        </span>`}
      </footer>
    </article>`;
}

/* ---------------------------------------------------------------- the cards */

// The Bus roster tab's two views.
function fleetTabs(active) {
  return html`
    <nav class="seg seg-links" aria-label="View">
      <a href="#/admin/buses" ${active === 'table' ? raw('aria-current="page"') : ''}>${I.list}Table</a>
      <a href="#/admin/buses/cards" ${active === 'cards' ? raw('aria-current="page"') : ''}>${I.bus}Bus cards</a>
    </nav>`;
}

async function viewFleetCards() {
  const buses = await loadFleetCards();
  state.busFrom = '#/admin/buses/cards'; // where the add and edit pages go back to
  if (state.fleetShow && !fleetCount(buses, state.fleetShow)) state.fleetShow = '';
  const shown = () => buses.filter((b) => !state.fleetShow || b.state === state.fleetShow);
  const printHref = () => `#/admin/buses/print/cards${state.fleetShow ? `/${state.fleetShow}` : ''}`;
  const filter = (key, label, n) => html`<button type="button" class="chip fleet-filter" data-show="${key}" aria-pressed="${key === (state.fleetShow || '')}">${label}${n === null ? '' : html` <span>${n}</span>`}</button>`;
  return {
    title: 'Bus roster',
    layout: 'wide',
    html: html`
      <div id="fleet-cards">
        <section class="page-head head-row">
          <div>
            <h1>Bus roster</h1>
            <p class="muted">${fleetSummary(buses)}</p>
          </div>
          <div class="actions">
            ${fleetTabs('cards')}
            ${buses.length ? html`<a class="btn" id="fleet-print" href="${printHref()}">${I.print}Print roster</a>` : ''}
            <a class="btn btn-primary" href="#/shop/buses/new">${I.plus}Add bus</a>
          </div>
        </section>
        ${buses.length ? html`
          <div class="chips fleet-filters" role="group" aria-label="Show">
            ${filter('', 'All buses', null)}
            ${Object.entries(FLEET_STATES).filter(([key]) => fleetCount(buses, key)).map(([key, s]) => filter(key, s.label, fleetCount(buses, key)))}
          </div>
          <div class="fleet-grid" id="fleet-grid">${shown().map((b) => fleetCard(b, false))}</div>`
        : html`<div class="empty">No buses in the fleet yet. <a href="#/shop/buses/new">Add the first one</a>.</div>`}
      </div>`,
    mount(main) {
      const page = main.querySelector('#fleet-cards');
      page.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-show]');
        if (!btn) return;
        state.fleetShow = btn.dataset.show;
        for (const b of page.querySelectorAll('[data-show]')) b.setAttribute('aria-pressed', String(b === btn));
        page.querySelector('#fleet-grid').innerHTML = html`${shown().map((b) => fleetCard(b, false))}`.s;
        page.querySelector('#fleet-print').setAttribute('href', printHref());
      });
    },
  };
}

/* ---------------------------------------------------------------- on paper */

const fleetTable = (buses) => html`
  <div class="sheet-table">
    <table class="fleet-table">
      <thead><tr><th>Bus</th><th>Vehicle</th><th>Status</th><th>Driver</th><th>Odometer</th><th>Last inspection</th><th>VIN</th></tr></thead>
      <tbody>${buses.map((b) => html`
        <tr>
          <td><strong>${b.bus}</strong></td>
          <td>${busLabel(b) || '—'}${fleetSub(b) ? html`<div class="muted small">${fleetSub(b)}</div>` : ''}</td>
          <td>${FLEET_STATES[b.state].label}${fleetWhy(b) ? html`<div class="muted small">${fleetWhy(b)}</div>` : ''}</td>
          <td>${b.driver}</td>
          <td class="nowrap">${b.odometer ? `${fmtMiles(b.odometer)} mi` : '—'}</td>
          <td class="nowrap">${fleetInspected(b) || 'Not on file'}${fleetResult(b) ? html`<div class="muted small">${fleetResult(b)}</div>` : ''}</td>
          <td class="fleet-vin">${b.vin || '—'}</td>
        </tr>`)}</tbody>
    </table>
  </div>`;

// as: cards or table; key: one status, or ''; bus: only this one
async function viewFleetPrint(as, key, bus) {
  const all = await loadFleetCards();
  const buses = all.filter((b) => (bus ? b.bus === bus : !key || b.state === key));
  if (bus && !buses.length) throw new Error(`${bus} isn’t in the fleet.`);
  const tail = key ? `/${key}` : '';
  const title = bus || 'Fleet roster';
  const sub = bus ? (busLabel(buses[0]) || 'No make or model yet')
    : key ? `${plural(buses.length, 'bus', 'buses')} · ${FLEET_STATES[key].label.toLowerCase()} only` : fleetSummary(buses);
  const today = parseDay(state.today).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
  return {
    title,
    layout: 'wide',
    html: html`
      <div id="fleet-print-page">
        <section class="page-head head-row" data-print>
          <h1>${bus ? `Print ${bus}` : 'Print the fleet roster'}</h1>
          <div class="actions">
            ${bus ? '' : html`<nav class="seg seg-links" aria-label="Print as">
              <a href="#/admin/buses/print/table${tail}" ${as === 'table' ? raw('aria-current="page"') : ''}>${I.list}Table</a>
              <a href="#/admin/buses/print/cards${tail}" ${as === 'cards' ? raw('aria-current="page"') : ''}>${I.bus}Bus cards</a>
            </nav>`}
            <a class="btn" href="${as === 'table' ? '#/admin/buses' : '#/admin/buses/cards'}">Close</a>
            <button type="button" class="btn btn-primary" id="fleet-go">${I.print}Print</button>
          </div>
        </section>
        <article class="fleet-paper">
          <header class="fleet-paper-head">
            <div>
              <p class="sheet-eyebrow">${brandLogo() ? html`<img class="sheet-logo" src="${brandLogo()}" alt="">` : ''}<span>${brandName()}</span></p>
              <h2>${title}</h2>
              <p class="muted">${sub}</p>
            </div>
            <p class="fleet-paper-when"><strong>Transportation Department</strong><span>Printed ${today}</span></p>
          </header>
          ${!buses.length ? html`<p class="sheet-empty">No buses to print.</p>`
            : as === 'table' ? fleetTable(buses) : html`<div class="fleet-grid ${bus ? 'is-one' : ''}">${buses.map((b) => fleetCard(b, true))}</div>`}
          <footer class="fleet-paper-foot">From ${brandName()}. Keep with the fleet maintenance records.</footer>
        </article>
      </div>`,
    mount(main) { main.querySelector('#fleet-go').addEventListener('click', () => window.print()); },
  };
}

/* ---------------------------------------------------------------- pages */

PAGES.push(
  { re: /^#\/admin\/buses\/cards$/, view: viewFleetCards, tab: 'a-buses', roles: ['admin'] },
  { re: /^#\/admin\/buses\/print\/(cards|table)(?:\/(ok|repair|shop|out))?$/, view: (as, key) => viewFleetPrint(as, key || '', ''), tab: 'a-buses', roles: ['admin'] },
  { re: /^#\/admin\/buses\/print\/bus\/([^/]+)$/, view: (bus) => viewFleetPrint('cards', '', decodeURIComponent(bus)), tab: 'a-buses', roles: ['admin'] },
);
