'use strict';

/*
  Shop pages: for people whose role is "shop" (mechanics), and for admins.
  Uses the helpers in app.js and adds its pages to PAGES.

    #/shop                    work orders: what needs fixing
    #/shop/orders/new         add a work order (scheduled service, something found in the yard)
    #/shop/orders/:id         one work order: status, priority, notes, the bus
    #/shop/buses              every bus: in or out of service, open work orders, last inspection
    #/shop/pretrips/:id       the inspection a defect came from
    #/shop/posttrips/:id

  Work orders are created by the server from every defect on a driver's pre-trip or post-trip.
  A driver answering "not safe" takes the bus out of service until the shop returns it.
*/

const STATUS_ORDER = ['open', 'working', 'parts', 'done'];
const naturalSort = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });

function ago(iso) {
  const mins = Math.round((Date.now() - new Date(iso)) / 60000);
  if (!Number.isFinite(mins)) return '';
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)} h ago`;
  return plural(Math.round(mins / 1440), 'day') + ' ago';
}

function askText(title, label, okLabel, required) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'dialog';
    dlg.innerHTML = html`
      <form method="dialog">
        <h2>${title}</h2>
        <div class="field">
          <label for="ask-text">${label}</label>
          <textarea id="ask-text" rows="3" maxlength="300" ${required ? raw('required') : ''}></textarea>
        </div>
        <div class="form-actions">
          <button value="cancel" class="btn btn-ghost" formnovalidate>Cancel</button>
          <button value="ok" class="btn btn-primary">${okLabel}</button>
        </div>
      </form>`.s;
    document.body.appendChild(dlg);
    dlg.addEventListener('close', () => {
      const v = dlg.returnValue === 'ok' ? dlg.querySelector('textarea').value.trim() : null;
      dlg.remove();
      resolve(v);
    });
    dlg.showModal();
  });
}

const fromDriver = (o) => Boolean(o.source && (o.source.kind === 'pre' || o.source.kind === 'post'));
// a driver's own words make the best headline; the checklist item goes underneath
const orderHeadline = (o) => (fromDriver(o) && o.description ? o.description : o.title);

function sourceText(o) {
  const s = o.source || {};
  if (fromDriver(o)) return `${s.by}'s ${s.kind === 'post' ? 'post-trip' : 'pre-trip'} · ${fmtStamp(s.at)}`;
  return `Added by ${s.by || 'the shop'} · ${fmtStamp(o.createdAt)}`;
}

function statusChip(status) {
  const st = WORK_STATUS[status] || { label: status, chip: 'chip-plain' };
  return html`<span class="chip ${st.chip}">${st.label}</span>`;
}

function busChip(b) {
  return b.inService
    ? html`<span class="chip chip-ok">In service</span>`
    : html`<span class="chip chip-bad">Out of service</span>`;
}

async function setBusStatus(bus, inService) {
  let reason = '';
  if (!inService) {
    reason = await askText(`Take ${bus} out of service`, 'Why? Drivers and dispatch will see this.', 'Take out of service', true);
    if (reason === null) return false;
  } else if (!confirm(`Return ${bus} to service? Drivers can use it again.`)) {
    return false;
  }
  await api('/shop/fleet', { method: 'POST', body: { bus, inService, reason } });
  state.flash = inService ? `${bus} is back in service.` : `${bus} is out of service.`;
  return true;
}

// Deleting a bus takes it out of the fleet. The server refuses while a route or a run from today on uses it,
// and says which, so the shop can ask dispatch to move them.
async function deleteShopBus(bus, openOrders) {
  const ask = `Delete ${bus} from the fleet?\n\nIt comes off this page and dispatch's bus roster. Its past runs and inspections are kept`
    + (openOrders ? `, and its ${plural(openOrders, 'open work order')} ${openOrders === 1 ? 'stays' : 'stay'} on Work orders.` : '.');
  if (!confirm(ask)) return false;
  await api('/shop/buses', { method: 'DELETE', body: { bus } });
  state.flash = `${bus} deleted. To bring it back, use Add bus with the same number.`;
  return true;
}

/* ---------------------------------------------------------------- work orders */

function orderCard(o) {
  return html`
    <a class="card row-card order-card" href="#/shop/orders/${o.id}" data-id="${o.id}" data-status="${o.status}" data-bus="${o.bus}" data-urgent="${o.priority === 'urgent' ? '1' : ''}">
      <div class="row-main">
        <div class="order-top">
          ${o.priority === 'urgent' ? html`<span class="chip chip-bad">Urgent</span>` : ''}
          <span class="chip chip-plain">${o.bus}</span>
          <span class="muted small mono">${o.id}</span>
        </div>
        <strong>${orderHeadline(o)}</strong>
        <span class="muted small">${fromDriver(o) ? `${o.title} · ` : ''}${sourceText(o)}${o.assignedTo ? ` · ${o.assignedTo}` : ''}</span>
      </div>
      ${statusChip(o.status)}
      <span class="card-go">${I.chevron}</span>
    </a>`;
}

async function viewShopOrders() {
  const [orders, fleet] = await Promise.all([api('/shop/workorders'), api('/shop/fleet')]);
  const count = (s) => orders.filter((o) => o.status === s).length;
  const active = orders.filter((o) => o.status !== 'done');
  const urgent = active.filter((o) => o.priority === 'urgent').length;
  const out = fleet.filter((b) => !b.inService);
  // not fixed first, then urgent, then most recent activity
  const sorted = orders.slice().sort((a, b) => (a.status === 'done') - (b.status === 'done')
    || (b.priority === 'urgent') - (a.priority === 'urgent')
    || String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const buses = [...new Set(orders.map((o) => o.bus))].sort(naturalSort);
  const pickBus = state.shopBus || '';
  state.shopBus = null;

  return {
    title: 'Work orders',
    layout: 'wide',
    html: html`
      <div id="shop-orders">
        <section class="page-head head-row">
          <div>
            <h1>Work orders</h1>
            <p class="muted">Defects from drivers’ pre-trips and post-trips land here on their own.</p>
          </div>
          <div class="head-actions">
            ${orders.length ? reportBtns('PDF') : ''}
            <a class="btn btn-primary" href="#/shop/orders/new">${I.plus}New work order</a>
          </div>
        </section>
        ${out.length ? html`
          <a class="status-card tone-bad alert-card" href="#/shop/buses">
            <div class="status-icon">${I.stop}</div>
            <div class="status-text">
              <strong>${plural(out.length, 'bus', 'buses')} out of service</strong>
              ${out.map((b) => html`<span><strong>${b.bus}:</strong> ${b.reason || 'no reason given'}</span>`)}
            </div>
            ${I.chevron}
          </a>` : ''}
        <div class="stats">
          <div class="stat ${count('open') ? 'stat-warn' : ''}"><span>New</span><strong>${count('open')}</strong></div>
          <div class="stat"><span>In progress</span><strong>${count('working')}</strong></div>
          <div class="stat"><span>Waiting on parts</span><strong>${count('parts')}</strong></div>
          <div class="stat ${urgent ? 'stat-bad' : ''}"><span>Urgent</span><strong>${urgent}</strong></div>
        </div>
        <div class="toolbar toolbar-gap-top">
          <label class="sr-only" for="wo-status">Status</label>
          <select id="wo-status" class="select">
            <option value="active">Not fixed yet</option>
            ${STATUS_ORDER.map((s) => html`<option value="${s}">${workStatusLabel(s)}</option>`)}
            <option value="">All</option>
          </select>
          <label class="sr-only" for="wo-bus">Bus</label>
          <select id="wo-bus" class="select">
            <option value="">All buses</option>
            ${buses.map((b) => html`<option ${b === pickBus ? raw('selected') : ''}>${b}</option>`)}
          </select>
          <label class="check check-inline"><input type="checkbox" id="wo-urgent"><span>Only urgent</span></label>
          <span class="toolbar-gap"></span>
          <span class="muted" id="wo-count"></span>
        </div>
        ${orders.length ? html`<div class="list" id="wo-list">${sorted.map(orderCard)}</div>` : ''}
        <p class="empty" id="wo-none" hidden>No work orders match.</p>
      </div>`,
    mount(main) {
      const page = main.querySelector('#shop-orders');
      // what the filters leave on the page: the orders to show, and the words for a report
      const picked = () => {
        const status = page.querySelector('#wo-status').value;
        const bus = page.querySelector('#wo-bus').value;
        const onlyUrgent = page.querySelector('#wo-urgent').checked;
        return {
          rows: sorted.filter((o) => (status === '' || (status === 'active' ? o.status !== 'done' : o.status === status))
            && (!bus || o.bus === bus) && (!onlyUrgent || o.priority === 'urgent')),
          filter: [status === 'active' ? 'Not fixed yet' : status ? workStatusLabel(status) : 'Every work order',
            bus, onlyUrgent ? 'urgent only' : ''].filter(Boolean).join(' · '),
        };
      };
      const apply = () => {
        const keep = new Set(picked().rows.map((o) => o.id));
        let shown = 0;
        for (const a of page.querySelectorAll('#wo-list > a')) {
          const ok = keep.has(a.dataset.id);
          a.hidden = !ok;
          shown += ok;
        }
        page.querySelector('#wo-count').textContent = plural(shown, 'work order');
        page.querySelector('#wo-none').hidden = shown > 0;
      };
      page.addEventListener('change', apply);
      apply();
      wireReport(page, () => { const { rows, filter } = picked(); pdfWorkOrderList(rows, { filter }); });
    },
  };
}

/* ---------------------------------------------------------------- one work order */

async function viewShopOrder(id) {
  const [o, fleet] = await Promise.all([api('/shop/workorders/' + encodeURIComponent(id)), api('/shop/fleet')]);
  const bus = fleet.find((b) => b.bus === o.bus) || { bus: o.bus, inService: true };
  const src = o.source || {};
  const log = (o.log || []).slice().reverse();
  const isMine = o.assignedTo && o.assignedTo === state.user.name;

  return {
    title: `${o.id} · ${o.bus}`,
    html: html`
      <div id="shop-order">
        <a class="back" href="#/shop">${I.back}Work orders</a>
        <section class="page-head">
          <div class="head-row">
            <div class="chips">
              ${o.priority === 'urgent' ? html`<span class="chip chip-bad">Urgent</span>` : ''}
              <span class="chip chip-plain">${o.bus}</span>
              <span class="chip chip-plain">${o.id}</span>
              ${statusChip(o.status)}
            </div>
            ${reportBtns()}
          </div>
          <h1>${orderHeadline(o)}</h1>
          ${fromDriver(o) ? html`<p class="muted">${o.title}</p>` : o.description ? html`<p class="muted">${o.description}</p>` : ''}
        </section>

        <section class="card print-hide">
          <h2 class="card-title">Status</h2>
          <div class="seg seg-wide status-seg" role="group" aria-label="Work order status">
            ${STATUS_ORDER.map((s) => html`<button type="button" data-status="${s}" aria-pressed="${o.status === s ? 'true' : 'false'}">${workStatusLabel(s)}</button>`)}
          </div>
          <div class="order-actions">
            <span>${o.assignedTo ? html`Assigned to <strong>${o.assignedTo}</strong>` : html`<span class="muted">Not assigned</span>`}</span>
            ${isMine ? '' : html`<button type="button" class="btn btn-small" data-act="assign">Assign to me</button>`}
            <button type="button" class="btn btn-small ${o.priority === 'urgent' ? '' : 'btn-danger'}" data-act="priority">${o.priority === 'urgent' ? 'Mark normal priority' : 'Mark urgent'}</button>
          </div>
        </section>

        <section class="card facts">
          <div class="fact"><span>Bus</span><strong>${o.bus}</strong>${busLabel(bus) ? html`<em class="fact-sub">${busLabel(bus)}</em>` : ''}</div>
          <div class="fact"><span>${fromDriver(o) ? 'Reported by' : 'Added by'}</span><strong>${src.by || '—'}</strong></div>
          <div class="fact"><span>Opened</span><strong>${fmtStamp(o.createdAt)}</strong></div>
          ${fromDriver(o) ? html`<div class="fact"><span>From</span><strong><a href="#/shop/${src.kind}trips/${src.id}">${src.kind === 'post' ? 'Post-trip' : 'Pre-trip'} ${src.id}</a></strong></div>` : ''}
          <div class="fact"><span>Last update</span><strong>${ago(o.updatedAt)}</strong></div>
          ${o.status === 'done' ? html`<div class="fact"><span>Fixed</span><strong>${fmtStamp(o.closedAt)}${o.closedBy ? ` by ${o.closedBy}` : ''}</strong></div>` : ''}
        </section>

        <div class="status-card ${bus.inService ? 'tone-plain' : 'tone-bad'}">
          <div class="status-icon">${bus.inService ? I.bus : I.stop}</div>
          <div class="status-text">
            <strong>${bus.bus} is ${bus.inService ? 'in service' : 'out of service'}</strong>
            <span>${bus.inService ? 'Drivers can take it out.' : `${bus.reason || 'No reason given'}${bus.since ? ` · since ${fmtStamp(bus.since)}` : ''}`}</span>
          </div>
          <button type="button" class="btn" data-act="bus">${bus.inService ? 'Take out of service' : 'Return to service'}</button>
        </div>

        <section class="card print-hide">
          <h2 class="card-title">Add a note</h2>
          <form id="note-form" novalidate>
            <div class="field">
              <label class="sr-only" for="note">Note</label>
              <textarea id="note" rows="3" maxlength="1000" placeholder="What you found, what you did, parts ordered…"></textarea>
            </div>
            <div class="form-error" id="order-error" role="alert" hidden></div>
            <div class="form-actions"><span></span><button type="submit" class="btn btn-primary">Add note</button></div>
          </form>
        </section>

        <section class="card">
          <h2 class="card-title">History</h2>
          <ol class="timeline">
            ${log.map((e) => html`
              <li>
                <div class="timeline-head"><strong>${e.change || 'Note'}</strong><span class="muted small">${e.by} · ${fmtStamp(e.at)}</span></div>
                ${e.note ? html`<p>${e.note}</p>` : ''}
                ${e.ref ? html`<a class="small" href="#/shop/${/^PO-/.test(e.ref) ? 'post' : 'pre'}trips/${e.ref}">See inspection ${e.ref}</a>` : ''}
              </li>`)}
          </ol>
        </section>
      </div>`,

    mount(main) {
      const page = main.querySelector('#shop-order');
      const errBox = page.querySelector('#order-error');
      wireReport(page, () => pdfWorkOrder(o, bus));
      const update = async (body, flash) => {
        try {
          await api('/shop/workorders/' + encodeURIComponent(o.id), { method: 'PUT', body });
          state.flash = flash;
          render();
        } catch (ex) {
          if (ex instanceof AuthError) return;
          errBox.textContent = ex.message;
          errBox.hidden = false;
        }
      };

      page.addEventListener('click', async (e) => {
        const st = e.target.closest('[data-status]');
        if (st && st.dataset.status !== o.status) {
          const next = st.dataset.status;
          if (next === 'done' && !bus.inService && confirm(`${o.bus} is out of service. Return it to service now that this is fixed?`)) {
            try { await api('/shop/fleet', { method: 'POST', body: { bus: o.bus, inService: true, reason: '' } }); } catch (ex) { if (ex instanceof AuthError) return; }
          }
          await update({ status: next }, `${o.id} is now ${workStatusLabel(next).toLowerCase()}.`);
          return;
        }
        const act = e.target.closest('[data-act]');
        if (!act) return;
        if (act.dataset.act === 'assign') await update({ assign: 'me' }, `${o.id} is assigned to you.`);
        if (act.dataset.act === 'priority') await update({ priority: o.priority === 'urgent' ? 'normal' : 'urgent' }, `${o.id} priority changed.`);
        if (act.dataset.act === 'bus') {
          try { if (await setBusStatus(o.bus, !bus.inService)) render(); } catch (ex) { if (!(ex instanceof AuthError)) alert(ex.message); }
        }
      });

      page.querySelector('#note-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const note = page.querySelector('#note').value.trim();
        if (!note) { errBox.textContent = 'Type a note first.'; errBox.hidden = false; return; }
        await update({ note }, 'Note added.');
      });
    },
  };
}

/* ---------------------------------------------------------------- new work order */

async function viewShopOrderNew() {
  const fleet = await api('/shop/fleet');
  const pickBus = state.shopNewBus || '';
  state.shopNewBus = null;
  return {
    title: 'New work order',
    html: html`
      <a class="back" href="#/shop">${I.back}Work orders</a>
      <section class="page-head">
        <h1>New work order</h1>
        <p class="muted">For scheduled service or anything found outside a driver’s inspection.</p>
      </section>
      <form id="wo-form" class="card" novalidate>
        <div class="grid-2">
          <div class="field">
            <label for="wo-bus-in">Bus</label>
            <input id="wo-bus-in" list="fleet-list" maxlength="20" value="${pickBus}" placeholder="Bus 14" autocomplete="off">
            <datalist id="fleet-list">${fleet.map((b) => html`<option value="${b.bus}"></option>`)}</datalist>
          </div>
          <div class="field" id="wo-priority-field">
            <span class="field-label" id="wo-priority-label">Priority</span>
            <div class="seg seg-wide" role="radiogroup" aria-labelledby="wo-priority-label">
              <label class="opt opt-na"><input type="radio" name="priority" value="normal" checked><span>Normal</span></label>
              <label class="opt opt-defect"><input type="radio" name="priority" value="urgent"><span>Urgent</span></label>
            </div>
          </div>
        </div>
        <div class="field">
          <label for="wo-title">What needs doing</label>
          <input id="wo-title" maxlength="100" placeholder="60,000-mile service, replace wiper blades…" autocomplete="off">
        </div>
        <div class="field">
          <label for="wo-desc">Details <span class="muted">(optional)</span></label>
          <textarea id="wo-desc" rows="3" maxlength="1000"></textarea>
        </div>
        <label class="check">
          <input type="checkbox" id="wo-out">
          <span>Take the bus out of service until this is fixed</span>
        </label>
        <div class="form-error" id="wo-error" role="alert" hidden></div>
        <div class="form-actions">
          <a class="btn btn-ghost" href="#/shop">Cancel</a>
          <button type="submit" class="btn btn-primary btn-lg">Add work order</button>
        </div>
      </form>`,
    mount(main) {
      const form = main.querySelector('#wo-form');
      const errBox = form.querySelector('#wo-error');
      const fail = (msg, el) => { errBox.textContent = msg; errBox.hidden = false; if (el) el.focus(); };
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        const bus = form.querySelector('#wo-bus-in').value.trim();
        const title = form.querySelector('#wo-title').value.trim();
        if (!bus) return fail('Enter the bus number.', form.querySelector('#wo-bus-in'));
        if (!title) return fail('Say what needs doing.', form.querySelector('#wo-title'));
        try {
          const wo = await api('/shop/workorders', {
            method: 'POST',
            body: {
              bus, title,
              description: form.querySelector('#wo-desc').value.trim(),
              priority: form.querySelector('[name=priority]:checked').value,
              outOfService: form.querySelector('#wo-out').checked,
            },
          });
          state.flash = `${wo.id} added for ${wo.bus}.`;
          location.hash = '#/shop/orders/' + wo.id;
        } catch (ex) { if (!(ex instanceof AuthError)) fail(ex.message); }
      });
    },
  };
}

/* ---------------------------------------------------------------- buses */

// Suggestions for the make and model fields (anything can be typed)
const BUS_MODELS = {
  'Blue Bird': ['Vision', 'All American', 'Micro Bird G5'],
  'Thomas Built Buses': ['Saf-T-Liner C2', 'Saf-T-Liner HDX', 'Minotour'],
  'IC Bus': ['CE Series', 'RE Series'],
  Collins: ['Type A', 'NexBus'],
  'Micro Bird': ['T-Series', 'G5'],
  'Lion Electric': ['LionC', 'LionD', 'LionA'],
  'Trans Tech': ['SST', 'Patriot'],
};
const busHref = (bus) => '#/shop/buses/edit/' + encodeURIComponent(bus);

async function viewShopBuses() {
  state.busFrom = ''; // the add and edit pages come back here
  const fleet = await api('/shop/fleet');
  const out = fleet.filter((b) => !b.inService).length;
  return {
    title: 'Buses',
    layout: 'wide',
    html: html`
      <div id="shop-buses">
        <section class="page-head head-row">
          <div>
            <h1>Buses</h1>
            <p class="muted">${plural(fleet.length, 'bus', 'buses')} · ${out ? `${out} out of service` : 'all in service'}</p>
          </div>
          <div class="head-actions">
            ${fleet.length ? reportBtns('PDF') : ''}
            <a class="btn" href="#/lot">${I.pin}Bus lot</a>
            <a class="btn btn-primary" href="#/shop/buses/new">${I.plus}Add bus</a>
          </div>
        </section>
        <div class="table-wrap card card-flush">
          <table class="table">
            <thead><tr><th>Bus</th><th>Status</th><th>Open work orders</th><th>Last inspection</th><th></th></tr></thead>
            <tbody>
              ${fleet.map((b) => {
                const li = b.lastInspection;
                return html`
                  <tr>
                    <td class="cell-bus">
                      <strong>${b.bus}</strong>
                      ${busLabel(b) ? html`<div class="muted small">${busLabel(b)}</div>` : ''}
                      <a class="small edit-link" href="${busHref(b.bus)}">${busLabel(b) ? 'Edit details' : 'Add make and model'}</a>
                    </td>
                    <td class="cell-wide">${busChip(b)}${!b.inService ? html`<div class="muted small">${b.reason}${b.since ? ` · since ${fmtDay(b.since.slice(0, 10))}` : ''}</div>` : ''}</td>
                    <td class="nowrap">${b.openOrders
                      ? html`<button type="button" class="link-btn" data-orders="${b.bus}">${b.openOrders} open${b.urgentOrders ? html` <span class="chip chip-bad">${b.urgentOrders} urgent</span>` : ''}</button>`
                      : html`<span class="muted">None</span>`}</td>
                    <td>${li ? html`<a href="#/shop/${li.kind}trips/${li.id}">${li.kind === 'post' ? 'Post-trip' : 'Pre-trip'} · ${dayLabel(li.date)} ${fmtClock(li.submittedAt)}</a>
                      <div class="muted small">${li.driverName}${b.odometer ? ` · ${fmtMiles(b.odometer)} mi` : ''}${li.defectCount ? ` · ${plural(li.defectCount, 'defect')}` : ''}${li.safeToOperate ? '' : ' · marked not safe'}</div>` : html`<span class="muted">None yet</span>`}</td>
                    <td class="right">
                      <div class="row-actions">
                        <button type="button" class="btn btn-small" data-new="${b.bus}">${I.plus}Work order</button>
                        <button type="button" class="btn btn-small ${b.inService ? 'btn-danger' : ''}" data-service="${b.bus}" data-in="${b.inService ? '1' : ''}">${b.inService ? 'Take out of service' : 'Return to service'}</button>
                        <button type="button" class="btn btn-small btn-ghost" data-delete="${b.bus}" data-orders-open="${b.openOrders || 0}" aria-label="Delete ${b.bus}">Delete</button>
                      </div>
                    </td>
                  </tr>`;
              })}
            </tbody>
          </table>
        </div>
      </div>`,
    mount(main) {
      const page = main.querySelector('#shop-buses');
      wireReport(page, () => pdfBusList(fleet));
      page.addEventListener('click', async (e) => {
        const orders = e.target.closest('[data-orders]');
        if (orders) { state.shopBus = orders.dataset.orders; location.hash = '#/shop'; return; }
        const add = e.target.closest('[data-new]');
        if (add) { state.shopNewBus = add.dataset.new; location.hash = '#/shop/orders/new'; return; }
        const svc = e.target.closest('[data-service]');
        if (svc) {
          try { if (await setBusStatus(svc.dataset.service, !svc.dataset.in)) render(); } catch (ex) { if (!(ex instanceof AuthError)) alert(ex.message); }
        }
        const del = e.target.closest('[data-delete]');
        if (del) {
          try { if (await deleteShopBus(del.dataset.delete, Number(del.dataset.ordersOpen))) render(); } catch (ex) { if (!(ex instanceof AuthError)) alert(ex.message); }
        }
      });
    },
  };
}

/* ---------------------------------------------------------------- add or edit a bus */

async function viewShopBusForm(name) {
  const isNew = !name;
  const fleet = await api('/shop/fleet');
  const back = state.busFrom || '#/shop/buses'; // the page they came from: this list, or dispatch's cards
  const b = isNew ? { bus: '', make: '', model: '', year: null } : fleet.find((x) => x.bus === name);
  if (!b) throw new Error(`${name} isn’t in the fleet.`);
  const makes = [...new Set(Object.keys(BUS_MODELS).concat(fleet.map((x) => x.make).filter(Boolean)))].sort();
  const modelsFor = (make) => [...new Set((BUS_MODELS[make] || []).concat(fleet.filter((x) => x.make === make && x.model).map((x) => x.model)))];
  const nextYear = new Date().getFullYear() + 1;

  return {
    title: isNew ? 'Add bus' : `Edit ${b.bus}`,
    html: html`
      <a class="back" href="${back}">${I.back}${state.busFrom ? 'Bus roster' : 'Buses'}</a>
      <section class="page-head">
        <h1>${isNew ? 'Add a bus' : b.bus}</h1>
        <p class="muted">${isNew ? 'New buses show up on the roster board, so dispatch can put them on runs.' : busLabel(b) || 'No make or model yet.'}</p>
      </section>
      <form id="bus-form" class="card" novalidate>
        <div class="grid-2">
          <div class="field">
            <label for="b-bus">Bus number</label>
            <input id="b-bus" maxlength="20" value="${b.bus}" placeholder="Bus 31" autocomplete="off" ${isNew ? '' : raw('readonly')}>
            ${isNew ? html`<span class="muted small">Just a number works too: 31 becomes Bus 31.</span>` : html`<span class="muted small">Bus numbers can’t change, because routes and inspections use them.</span>`}
          </div>
          <div class="field">
            <label for="b-year">Year</label>
            <input id="b-year" type="number" min="1950" max="${nextYear + 1}" value="${b.year || ''}" placeholder="${nextYear - 1}">
          </div>
          <div class="field">
            <label for="b-make">Make</label>
            <input id="b-make" maxlength="40" value="${b.make || ''}" list="b-makes" placeholder="Blue Bird" autocomplete="off">
            <datalist id="b-makes">${makes.map((m) => html`<option value="${m}"></option>`)}</datalist>
          </div>
          <div class="field">
            <label for="b-model">Model</label>
            <input id="b-model" maxlength="40" value="${b.model || ''}" list="b-models" placeholder="Vision" autocomplete="off">
            <datalist id="b-models">${modelsFor(b.make).map((m) => html`<option value="${m}"></option>`)}</datalist>
          </div>
          <div class="field">
            <label for="b-seats">Passengers <span class="muted">(how many it seats)</span></label>
            <input id="b-seats" type="number" min="1" max="120" step="1" value="${b.seats || ''}" placeholder="72">
          </div>
          <div class="field">
            <label for="b-plate">Plate or unit number</label>
            <input id="b-plate" maxlength="15" value="${b.plate || ''}" autocomplete="off">
          </div>
          <div class="field">
            <label for="b-vin">VIN</label>
            <input id="b-vin" class="mono" maxlength="20" value="${b.vin || ''}" autocomplete="off" autocapitalize="characters" spellcheck="false">
          </div>
        </div>
        <div class="form-error" id="bus-error" role="alert" hidden></div>
        <div class="form-actions">
          <a class="btn btn-ghost" href="${back}">Cancel</a>
          <button type="submit" class="btn btn-primary btn-lg">${isNew ? 'Add bus' : 'Save'}</button>
        </div>
      </form>`,
    mount(main) {
      const form = main.querySelector('#bus-form');
      const $ = (sel) => form.querySelector(sel);
      const errBox = $('#bus-error');
      const fail = (msg, sel) => { errBox.textContent = msg; errBox.hidden = false; if (sel) $(sel).focus(); };
      // suggest the models of whichever make is typed
      $('#b-make').addEventListener('input', () => {
        $('#b-models').innerHTML = html`${modelsFor($('#b-make').value.trim()).map((m) => html`<option value="${m}"></option>`)}`.s;
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        const bus = $('#b-bus').value.trim();
        const year = $('#b-year').value.trim();
        if (!bus) return fail('Enter the bus number.', '#b-bus');
        if (year && (!/^\d{4}$/.test(year) || Number(year) < 1950 || Number(year) > nextYear + 1)) return fail(`Enter a year from 1950 to ${nextYear + 1}.`, '#b-year');
        if (!$('#b-seats').validity.valid) return fail('Passengers is a number from 1 to 120.', '#b-seats');
        const vin = $('#b-vin').value.replace(/[\s-]/g, '').toUpperCase();
        if (vin && !/^[A-Z0-9]{5,17}$/.test(vin)) return fail('A VIN is letters and numbers only, up to 17 of them.', '#b-vin');
        try {
          const saved = await api('/shop/buses', {
            method: 'POST',
            body: {
              bus, make: $('#b-make').value.trim(), model: $('#b-model').value.trim(), year, isNew,
              seats: $('#b-seats').value.trim(), plate: $('#b-plate').value.trim(), vin,
            },
          });
          state.flash = isNew ? `${saved.bus} added to the fleet.` : `${saved.bus} saved.`;
          location.hash = back;
        } catch (ex) { if (!(ex instanceof AuthError)) fail(ex.message); }
      });
    },
  };
}

/* ---------------------------------------------------------------- pages */

const SHOP_ROLES = ['shop', 'admin'];
PAGES.push(
  { re: /^#\/shop$/, view: viewShopOrders, tab: 'shop', roles: SHOP_ROLES },
  { re: /^#\/shop\/orders\/new$/, view: viewShopOrderNew, tab: 'shop', roles: SHOP_ROLES },
  { re: /^#\/shop\/orders\/(WO-\d+)$/, view: viewShopOrder, tab: 'shop', roles: SHOP_ROLES },
  { re: /^#\/shop\/buses$/, view: viewShopBuses, tab: 'shop-buses', roles: SHOP_ROLES },
  { re: /^#\/shop\/buses\/new$/, view: () => viewShopBusForm(null), tab: 'shop-buses', roles: SHOP_ROLES },
  { re: /^#\/shop\/buses\/edit\/([^/]+)$/, view: (name) => viewShopBusForm(decodeURIComponent(name)), tab: 'shop-buses', roles: SHOP_ROLES },
  { re: /^#\/shop\/pretrips\/([\w-]+)$/, view: (id) => viewInspection(id, { kind: 'pre', scope: 'shop' }), tab: 'shop', roles: SHOP_ROLES },
  { re: /^#\/shop\/posttrips\/([\w-]+)$/, view: (id) => viewInspection(id, { kind: 'post', scope: 'shop' }), tab: 'shop', roles: SHOP_ROLES },
);
