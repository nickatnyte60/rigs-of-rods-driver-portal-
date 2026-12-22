'use strict';

/*
  The bus lot: which bus parks in which spot.
  Uses the helpers in app.js, roster.js and schoolbuses.js and adds its pages to PAGES.

    #/lot          everyone: the lot, read only, with a Print button; a driver's own bus is marked
    #/admin/lot    dispatch: the same lot, where buses are put in spots (it saves as you go)

  The lot is rows of numbered spots: { name, first, spots: ['Bus 14', ''] }. first is what the first
  spot in the row is called ("1", "21", "A1") and the rest count up from it. A spot holds a bus, or
  any other words ("Fuel truck", "Visitor"). A bus is only ever in one spot.
*/

// What the painted lot behind the Schools Transportation Office holds, counted off the map.
const LOT_START = [
  { name: 'Back row', first: '1', count: 20 },
  { name: 'Front row', first: '21', count: 10 },
];
const LOT_MAX_SPOTS = 100;

// The nth spot of a row: "21" and 3 -> "24", "A1" and 3 -> "A4", "B" and 0 -> "B1".
function lotSpotName(first, i) {
  const m = /^(.*?)(\d+)$/.exec(String(first || '1'));
  return m ? m[1] + String(Number(m[2]) + i).padStart(m[2].length, '0') : `${first}${i + 1}`;
}

// "14" -> "Bus 14", and a fleet bus in the fleet's own spelling; other words stay as typed.
function lotBusName(text, fleet) {
  const t = String(text || '').trim().replace(/\s+/g, ' ');
  const name = /^\d+$/.test(t) ? `Bus ${t}` : t;
  const known = fleet.find((b) => b.bus.toLowerCase() === name.toLowerCase());
  return known ? known.bus : name;
}

const lotUpdated = (lot) => (lot.updatedAt ? `Last changed ${fmtStamp(lot.updatedAt)}${lot.updatedBy ? ` by ${lot.updatedBy}` : ''}.` : '');
const lotTaken = (row) => row.spots.filter(Boolean).length;

/* ---------------------------------------------------------------- the lot, read only */

function lotRows(lot, fleet, mine) {
  const out = new Set(fleet.filter((b) => !b.inService).map((b) => b.bus));
  return lot.rows.map((row) => html`
    <section class="card lot-row">
      <h2 class="lot-name">${row.name}<span class="muted">${lotTaken(row)} of ${plural(row.spots.length, 'spot')} taken</span></h2>
      <ol class="stalls">${row.spots.map((bus, i) => html`
        <li class="stall ${bus ? 'is-taken' : ''} ${mine.has(bus) ? 'is-mine' : ''}">
          <span class="stall-no">${lotSpotName(row.first, i)}</span>
          <span class="stall-bus">${bus}</span>
          ${out.has(bus) ? html`<span class="stall-tag">Out of service</span>` : ''}
        </li>`)}</ol>
    </section>`);
}

async function viewLot() {
  const isDriver = state.user.role === 'driver';
  const [lot, fleet, routes] = await Promise.all([api('/lot'), api('/fleet'), isDriver ? api('/routes') : Promise.resolve([])]);
  setLotSpots(lot);
  // a driver's buses: the ones on their runs from today on (usually just one)
  const mine = new Set(routes.filter((r) => r.date >= state.today && r.vehicle).map((r) => r.vehicle));
  return {
    title: 'Bus lot',
    layout: 'wide',
    html: html`
      <section class="page-head head-row">
        <div>
          <h1>Bus lot</h1>
          <p class="muted">Which bus parks in which spot. ${lotUpdated(lot)}</p>
        </div>
        ${isDriver ? driverRosterTabs('lot') : ''}
      </section>
      ${lot.rows.length ? html`
        <div class="toolbar">
          ${mine.size ? html`<p class="board-mine">${I.bus}<span>${[...mine].sort(naturalSort).map((b) => (lotSpotOf(b)
            ? html`${b} parks in <strong>spot ${lotSpotOf(b)}</strong>. ` : html`${b} has no spot yet. `))}</span></p>` : ''}
          <span class="toolbar-gap"></span>
          ${state.user.role === 'admin' ? html`<a class="btn btn-small" href="#/admin/lot" data-print>${I.list}Change spots</a>` : ''}
          <button type="button" class="btn btn-small" data-print>${I.print}Print</button>
        </div>
        <div class="lot">${lotRows(lot, fleet, mine)}</div>`
      : html`<div class="empty">Dispatch hasn’t set up the bus lot yet.</div>`}`,
    mount(main) {
      const btn = main.querySelector('button[data-print]');
      if (btn) btn.addEventListener('click', () => window.print());
    },
  };
}

/* ---------------------------------------------------------------- dispatch: assigning spots */

async function viewAdminLot() {
  const [lot, fleet] = await Promise.all([api('/lot'), api('/fleet')]);
  const model = { rev: lot.rev, updatedAt: lot.updatedAt, updatedBy: lot.updatedBy, rows: lot.rows.map((r) => ({ ...r, spots: r.spots.slice() })) };
  const info = new Map(fleet.map((b) => [b.bus, b]));
  const isBus = (t) => info.has(t) || /^bus \d/i.test(t);
  const rowName = (row, r) => row.name.trim() || `Row ${r + 1}`;

  // what to flag on a spot
  const tagFor = (bus) => {
    const b = info.get(bus);
    return b ? (b.inService ? '' : 'Out of service') : isBus(bus) ? 'Not in the fleet' : '';
  };
  const stallHtml = (row, r, i) => {
    const bus = row.spots[i];
    return html`
      <li class="stall ${bus ? 'is-taken' : ''}" data-r="${r}" data-i="${i}">
        <span class="stall-no">${lotSpotName(row.first, i)}</span>
        <input data-k="spot" value="${bus}" maxlength="30" list="lot-buses" autocomplete="off" spellcheck="false" aria-label="${rowName(row, r)}, spot ${lotSpotName(row.first, i)}">
        <span class="stall-tag">${tagFor(bus)}</span>
      </li>`;
  };
  const rowHtml = (row, r) => html`
    <section class="card lot-row" data-row="${r}">
      <div class="lot-tools">
        <label class="lot-row-name">Row <input data-k="name" value="${row.name}" maxlength="40" placeholder="Back row" autocomplete="off"></label>
        <label>First spot <input data-k="first" value="${row.first}" maxlength="8" placeholder="1" autocomplete="off"></label>
        <label>Spots <input type="number" data-k="count" min="1" max="${LOT_MAX_SPOTS}" value="${row.spots.length}"></label>
        <span class="muted small lot-count">${lotTaken(row)} taken</span>
        <span class="toolbar-gap"></span>
        <span class="lot-btns">
          <button type="button" class="btn btn-small btn-ghost btn-icon" data-move="-1" aria-label="Move ${rowName(row, r)} up" ${r === 0 ? raw('disabled') : ''}>${I.up}</button>
          <button type="button" class="btn btn-small btn-ghost btn-icon" data-move="1" aria-label="Move ${rowName(row, r)} down" ${r === model.rows.length - 1 ? raw('disabled') : ''}>${I.down}</button>
          <button type="button" class="btn btn-small btn-ghost" data-drop aria-label="Remove ${rowName(row, r)}">Remove row</button>
        </span>
      </div>
      <ol class="stalls">${row.spots.map((_, i) => stallHtml(row, r, i))}</ol>
    </section>`;
  const rowsHtml = () => (model.rows.length ? html`${model.rows.map(rowHtml)}` : html`
    <div class="empty">
      <p>No spots yet. The lot behind the Schools Transportation Office has two rows painted for buses on the map:
        ${LOT_START[0].count} along the back and ${LOT_START[1].count} in front of them.</p>
      <p><button type="button" class="btn btn-primary" id="lot-start">Start with those ${LOT_START.reduce((n, r) => n + r.count, 0)} spots</button>
        <button type="button" class="btn" data-add>${I.plus}Make my own rows</button></p>
    </div>`);

  return {
    title: 'Bus lot',
    layout: 'wide',
    html: html`
      <div id="lot-page">
        <section class="page-head head-row">
          <div>
            <h1>Roster</h1>
            <p class="muted">Which bus parks in which spot. Click a spot and type a bus number, or pick a bus below and then click its spot.
              Changes save as you go, and drivers see their spot with their route.</p>
          </div>
          ${rosterTabs('lot')}
        </section>
        <div class="toolbar">
          <button type="button" class="btn btn-small" data-add>${I.plus}Add a row</button>
          <span class="sheet-status" id="lot-status" role="status" aria-live="polite">${lotUpdated(model)}</span>
          <span class="toolbar-gap"></span>
          <a class="btn btn-small" href="#/lot">${I.print}Print view</a>
        </div>
        <datalist id="lot-buses">${fleet.map((b) => html`<option value="${b.bus}"></option>`)}</datalist>
        <div class="card lot-waiting" id="lot-waiting">
          <strong id="lot-waiting-title"></strong>
          <div class="chips">${fleet.map((b) => html`<button type="button" class="chip lot-chip" data-bus="${b.bus}" aria-pressed="false">${b.bus}${b.inService ? '' : ' · out of service'}</button>`)}</div>
        </div>
        <p class="warn-text small" id="lot-warn" role="status"></p>
        <div class="lot" id="lot-rows">${rowsHtml()}</div>
      </div>`,
    mount(main) {
      const page = main.querySelector('#lot-page');
      const holder = page.querySelector('#lot-rows');
      const statusEl = page.querySelector('#lot-status');
      const waiting = page.querySelector('#lot-waiting');
      let placing = '';   // the bus picked from the list, waiting for a click on its spot
      let dirty = false, saving = false, again = false;

      const setStatus = (text, bad = false) => { statusEl.textContent = text; statusEl.classList.toggle('is-bad', bad); };
      const stallAt = (r, i) => holder.querySelector(`.stall[data-r="${r}"][data-i="${i}"]`);

      // Everything here is changed in place, never drawn again: a spot is saved as someone tabs or
      // clicks out of it, and what they are moving to has to still be there.
      function paintStall(r, i) {
        const li = stallAt(r, i);
        const bus = model.rows[r].spots[i];
        li.classList.toggle('is-taken', Boolean(bus));
        li.querySelector('input').value = bus;
        li.querySelector('.stall-tag').textContent = tagFor(bus);
      }
      function paintAround() {
        const parked = new Set(model.rows.flatMap((row) => row.spots));
        let left = 0;
        for (const chip of waiting.querySelectorAll('.lot-chip')) {
          const isIn = parked.has(chip.dataset.bus);
          chip.hidden = isIn;
          chip.setAttribute('aria-pressed', String(placing === chip.dataset.bus));
          if (!isIn) left++;
        }
        waiting.hidden = !model.rows.length || !fleet.length;
        page.querySelector('#lot-waiting-title').textContent = placing ? `Click the spot for ${placing}. Esc to cancel.`
          : left ? `${plural(left, 'bus', 'buses')} without a spot` : 'Every bus has a spot';
        page.classList.toggle('is-placing', Boolean(placing));
        model.rows.forEach((row, r) => { holder.querySelector(`[data-row="${r}"] .lot-count`).textContent = `${lotTaken(row)} taken`; });
        const names = model.rows.flatMap((row) => row.spots.map((_, i) => lotSpotName(row.first, i).toLowerCase()));
        const twice = names.find((n, i) => names.indexOf(n) !== i);
        page.querySelector('#lot-warn').textContent = twice ? `Two spots are both called ${twice.toUpperCase()}. Change where one of the rows starts.` : '';
      }
      function redraw(focus) {
        holder.innerHTML = rowsHtml().s;
        paintAround();
        const el = focus && holder.querySelector(focus);
        if (el) el.focus();
      }

      // Puts a bus (or any words) in a spot. A bus that was in another spot leaves it.
      function park(r, i, text) {
        const bus = lotBusName(text, fleet);
        const was = model.rows[r].spots[i];
        if (bus === was) { paintStall(r, i); return; }
        let moved = '';
        if (bus && isBus(bus)) {
          model.rows.forEach((row, r2) => row.spots.forEach((b, i2) => {
            if (b.toLowerCase() !== bus.toLowerCase()) return;
            row.spots[i2] = '';
            moved = lotSpotName(row.first, i2);
            paintStall(r2, i2);
          }));
        }
        model.rows[r].spots[i] = bus;
        paintStall(r, i);
        paintAround();
        save(moved ? `Moved ${bus} from spot ${moved} to ${lotSpotName(model.rows[r].first, i)}. ` : '');
      }

      // Saves the whole lot. One save at a time; changes made meanwhile go in the next one.
      async function save(note = '') {
        dirty = true;
        if (saving) { again = true; return; }
        saving = true;
        setStatus('Saving…');
        try {
          const res = await api('/admin/lot', { method: 'PUT', body: { rev: model.rev, rows: model.rows.map((row, r) => ({ name: rowName(row, r), first: row.first.trim() || '1', spots: row.spots })) } });
          model.rev = res.rev;
          model.updatedAt = res.updatedAt;
          model.updatedBy = res.updatedBy;
          dirty = again;
          if (!again) setStatus(`${note}Saved. ${lotUpdated(model)}`);
        } catch (err) {
          again = false;
          setStatus(err.message, true);
        } finally { saving = false; }
        if (again) { again = false; save(note); }
      }

      function addRow(name, first, count) {
        const last = model.rows[model.rows.length - 1];
        model.rows.push({ name, first: first || (last ? lotSpotName(last.first, last.spots.length) : '1'), spots: Array(count).fill('') });
      }
      const pick = (bus) => { placing = bus; paintAround(); };

      page.addEventListener('change', (e) => {
        const el = e.target;
        const k = el.dataset.k;
        if (k === 'spot') {
          const li = el.closest('.stall');
          park(Number(li.dataset.r), Number(li.dataset.i), el.value);
          return;
        }
        if (!k) return;
        const box = el.closest('[data-row]');
        const r = Number(box.dataset.row);
        const row = model.rows[r];
        if (k === 'name') row.name = el.value.trim();
        if (k === 'first') row.first = el.value = el.value.trim() || '1';
        if (k === 'count') {
          const n = Math.max(1, Math.min(LOT_MAX_SPOTS, Math.floor(Number(el.value)) || row.spots.length));
          const lost = row.spots.slice(n).filter(Boolean);
          if (lost.length && !confirm(`${lost.join(', ')} ${lost.length === 1 ? 'is' : 'are'} parked past spot ${lotSpotName(row.first, n - 1)} and will have no spot. Go on?`)) { el.value = row.spots.length; return; }
          row.spots = Array.from({ length: n }, (_, i) => row.spots[i] || '');
          el.value = n;
        }
        box.querySelector('.stalls').innerHTML = html`${row.spots.map((_, i) => stallHtml(row, r, i))}`.s;
        paintAround();
        save();
      });

      page.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && placing) { pick(''); return; }
        if (e.key !== 'Enter' || e.target.dataset.k !== 'spot') return;
        e.preventDefault();
        const all = [...holder.querySelectorAll('input[data-k="spot"]')];
        const next = all[all.indexOf(e.target) + 1];
        if (next) { next.focus(); next.select(); } else e.target.blur();
      });

      page.addEventListener('click', (e) => {
        const chip = e.target.closest('.lot-chip');
        if (chip) { pick(placing === chip.dataset.bus ? '' : chip.dataset.bus); return; }
        const stall = e.target.closest('.stall');
        if (stall && placing) {
          const bus = placing;
          placing = '';
          park(Number(stall.dataset.r), Number(stall.dataset.i), bus);
          stall.querySelector('input').blur();
          return;
        }
        if (e.target.closest('#lot-start')) {
          for (const row of LOT_START) addRow(row.name, row.first, row.count);
          redraw('input[data-k="spot"]');
          save();
          return;
        }
        if (e.target.closest('[data-add]')) {
          addRow(model.rows.length ? `Row ${model.rows.length + 1}` : 'Row 1', '', 10);
          redraw(`[data-row="${model.rows.length - 1}"] [data-k="name"]`);
          save();
          return;
        }
        const box = e.target.closest('[data-row]');
        if (!box) return;
        const r = Number(box.dataset.row);
        const mv = e.target.closest('[data-move]');
        if (mv) {
          const to = r + Number(mv.dataset.move);
          [model.rows[r], model.rows[to]] = [model.rows[to], model.rows[r]];
          redraw(`[data-row="${to}"] [data-move="${mv.dataset.move}"]`);
          save();
        } else if (e.target.closest('[data-drop]')) {
          const n = lotTaken(model.rows[r]);
          if (!confirm(`Remove ${rowName(model.rows[r], r)}?${n ? ` The ${n === 1 ? 'one parked in it has' : `${n} parked in it have`} no spot after that.` : ''}`)) return;
          model.rows.splice(r, 1);
          redraw();
          save();
        }
      });

      const onBeforeUnload = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
      window.addEventListener('beforeunload', onBeforeUnload);
      paintAround();
      return () => window.removeEventListener('beforeunload', onBeforeUnload);
    },
  };
}

/* ---------------------------------------------------------------- pages */

PAGES.push(
  { re: /^#\/lot$/, view: viewLot, tab: 'roster', roles: ['driver', 'admin', 'shop'] },
  { re: /^#\/admin\/lot$/, view: viewAdminLot, tab: 'a-roster', roles: ['admin'] },
);
