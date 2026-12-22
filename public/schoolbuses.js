'use strict';

/*
  Buses by school: which buses go to which school, laid out like the garage's spreadsheet.
  Uses the helpers in app.js, shop.js and roster.js and adds its pages to PAGES.

    #/schools          everyone: the board, read only, with a Print button; a driver's own buses
                       are marked
    #/admin/schools    dispatch: the same board, editable in place (it saves as you go)

  Each school is a column, and each cell a bus, with whoever drives it if you like ("59 Matt").
  A school can take every bus instead ("All buses go here"), apart from the buses listed under
  it ("51 does not go here").
*/

const BOARD_MIN_ROWS = 12;   // the editor shows at least this many rows, like an empty sheet
const BOARD_SPARE_ROWS = 3;  // and keeps this many blank rows under the longest column

// The bus number a cell starts with: "59 Matt" -> "59", "Bus 7" -> "7", "12A" -> "12a".
function boardBus(text) {
  const m = String(text || '').trim().match(/^(?:bus\s*)?#?\s*(\d+[a-z]?)(?![\w-])/i);
  return m ? m[1].toLowerCase() : '';
}

// "51", "51 and 33", "51, 33 and 40"
function boardAnd(list) {
  return list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}
const boardExceptText = (s) => `${boardAnd(s.except)} ${s.except.length === 1 ? 'does' : 'do'} not go here`;

// What dispatch types under an all-buses school: "51, 33 and 40" or "Bus 51 33" -> ["51", "33", "40"]
function boardExceptList(text) {
  const parts = String(text || '').split(/,|;|\band\b|\s+/i).map((x) => x.trim()).filter((x) => x && !/^bus$/i.test(x));
  return [...new Set(parts)].slice(0, 50);
}

// the schools a bus goes to
function boardSchoolsFor(board, bus) {
  return board.schools.filter((s) => (s.all ? !s.except.some((x) => boardBus(x) === bus) : s.cells.some((c) => boardBus(c) === bus)));
}

function boardUpdated(board) {
  return board.updatedAt ? `Last changed ${fmtStamp(board.updatedAt)}${board.updatedBy ? ` by ${board.updatedBy}` : ''}.` : '';
}

// The drivers' Roster tab has three pages: their riders, this board and the bus lot (lot.js).
function driverRosterTabs(active) {
  return html`
    <nav class="seg seg-links" aria-label="Roster">
      <a href="#/roster" ${active === 'riders' ? raw('aria-current="page"') : ''}>${I.riders}Rider roster</a>
      <a href="#/schools" ${active === 'schools' ? raw('aria-current="page"') : ''}>${I.bus}Buses by school</a>
      <a href="#/lot" ${active === 'lot' ? raw('aria-current="page"') : ''}>${I.pin}Bus lot</a>
    </nav>`;
}

/* ---------------------------------------------------------------- the board, read only */

// mine: the bus numbers to mark (a driver's own)
function boardTable(board, mine = new Set()) {
  const S = board.schools;
  const last = S.length - 1;
  const rows = Math.max(1, ...S.map((s) => (s.all ? 1 : s.cells.length)));
  const anyExcept = S.some((s) => s.all && s.except.length);
  const edge = (i) => (i === last ? 'is-last' : '');
  const mineIn = (s) => [...mine].some((b) => !s.except.some((x) => boardBus(x) === b));
  const mineOut = (s) => s.except.some((x) => mine.has(boardBus(x)));
  return html`
    <div class="sheet-wrap board-wrap">
      <table class="board">
        <thead><tr>${S.map((s, i) => html`<th scope="col" class="${edge(i)}">${s.name}</th>`)}</tr></thead>
        <tbody>
          ${Array.from({ length: rows }, (_, r) => html`<tr>${S.map((s, i) => {
            if (s.all) return r ? '' : html`<td class="board-all ${edge(i)} ${mineIn(s) ? 'is-mine' : ''}" rowspan="${rows}">All buses go here</td>`;
            const c = s.cells[r] || '';
            return html`<td class="${edge(i)} ${c && mine.has(boardBus(c)) ? 'is-mine' : ''}">${c}</td>`;
          })}</tr>`)}
        </tbody>
        ${anyExcept ? html`<tfoot><tr>${S.map((s, i) => html`
          <td class="${edge(i)} ${s.all && mineOut(s) ? 'is-mine-out' : ''}">${s.all && s.except.length ? boardExceptText(s) : ''}</td>`)}</tr></tfoot>` : ''}
      </table>
    </div>`;
}

async function viewSchoolBoard() {
  const isDriver = state.user.role === 'driver';
  const [board, routes] = await Promise.all([api('/schoolbuses'), isDriver ? api('/routes') : Promise.resolve([])]);
  // a driver's buses: the ones on their runs from today on (usually just one)
  const mine = new Set(routes.filter((r) => r.date >= state.today && r.vehicle).map((r) => boardBus(r.vehicle)).filter(Boolean));
  const myBuses = [...mine].sort(naturalSort);
  const goes = (b) => {
    const list = boardSchoolsFor(board, b).map((s) => s.name);
    return list.length ? html`Bus ${b} goes to <strong>${boardAnd(list)}</strong>.` : html`Bus ${b} isn’t listed for any school.`;
  };

  return {
    title: 'Buses by school',
    layout: 'wide',
    html: html`
      <section class="page-head head-row">
        <div>
          <h1>Buses by school</h1>
          <p class="muted">Which buses go to which school. ${boardUpdated(board)}</p>
        </div>
        ${isDriver ? driverRosterTabs('schools') : ''}
      </section>
      ${board.schools.length ? html`
        <div class="toolbar">
          ${myBuses.length ? html`<p class="board-mine">${I.bus}<span>${myBuses.map((b) => html`${goes(b)} `)}${myBuses.some((b) => boardSchoolsFor(board, b).length) ? 'It’s marked in green below.' : ''}</span></p>` : ''}
          <span class="toolbar-gap"></span>
          ${state.user.role === 'admin' ? html`<a class="btn btn-small" href="#/admin/schools" data-print>${I.list}Edit the board</a>` : ''}
          <button type="button" class="btn btn-small" data-print>${I.print}Print</button>
        </div>
        ${boardTable(board, mine)}`
      : html`<div class="empty">Dispatch hasn’t filled in which buses go to which school yet.</div>`}`,
    mount(main) {
      const btn = main.querySelector('button[data-print]');
      if (btn) btn.addEventListener('click', () => window.print());
    },
  };
}

/* ---------------------------------------------------------------- dispatch: the editable board */

async function viewAdminSchoolBoard() {
  const board = await api('/schoolbuses');
  const model = {
    rev: board.rev,
    updatedAt: board.updatedAt,
    updatedBy: board.updatedBy,
    schools: board.schools.map((s) => ({ name: s.name, all: s.all, except: s.except.slice(), cells: s.cells.slice() })),
  };
  let rows = 0;
  const fitRows = () => {
    rows = Math.max(rows, BOARD_MIN_ROWS, ...model.schools.map((s) => s.cells.length + BOARD_SPARE_ROWS));
  };
  const schoolLabel = (s, i) => s.name.trim() || `School ${i + 1}`;
  // a bus already higher up in the same column
  const isDupe = (s, r) => {
    const b = boardBus(s.cells[r]);
    return !!b && s.cells.slice(0, r).some((c) => boardBus(c) === b);
  };

  const rowHtml = (r) => {
    const S = model.schools;
    const last = S.length - 1;
    return html`<tr>${S.map((s, i) => {
      const edge = i === last ? 'is-last' : '';
      if (s.all) return r ? '' : html`<td class="board-all ${edge}" rowspan="${rows}">All buses go here</td>`;
      return html`<td class="${edge} ${isDupe(s, r) ? 'is-dup' : ''}" title="${isDupe(s, r) ? 'This bus is already in this column' : ''}"><input data-k="cell" data-col="${i}" data-row="${r}" value="${s.cells[r] || ''}" maxlength="60" autocomplete="off" spellcheck="false" aria-label="${schoolLabel(s, i)}, row ${r + 1}"></td>`;
    })}</tr>`;
  };

  const tableHtml = () => {
    fitRows();
    const S = model.schools;
    const last = S.length - 1;
    const edge = (i) => (i === last ? 'is-last' : '');
    if (!S.length) return html`<div class="empty">No schools on the board yet. <button type="button" class="btn btn-small" data-add>${I.plus}Add a school</button></div>`;
    return html`
      <div class="sheet-wrap board-wrap">
        <table class="board board-edit">
          <thead>
            <tr>${S.map((s, i) => html`
              <th scope="col" class="${edge(i)} ${s.name.trim() ? '' : 'is-missing'}">
                <input data-k="name" data-col="${i}" value="${s.name}" maxlength="80" placeholder="School name" autocomplete="off" aria-label="School ${i + 1} name">
              </th>`)}</tr>
            <tr class="board-tools">${S.map((s, i) => html`
              <td class="${edge(i)}">
                <label class="board-allbox"><input type="checkbox" data-k="all" data-col="${i}" ${s.all ? raw('checked') : ''}>All buses</label>
                <span class="board-btns">
                  <button type="button" class="sheet-del" data-move="-1" data-col="${i}" aria-label="Move ${schoolLabel(s, i)} left" ${i === 0 ? raw('disabled') : ''}>${I.back}</button>
                  <button type="button" class="sheet-del" data-move="1" data-col="${i}" aria-label="Move ${schoolLabel(s, i)} right" ${i === last ? raw('disabled') : ''}>${I.chevron}</button>
                  <button type="button" class="sheet-del" data-drop="${i}" aria-label="Remove ${schoolLabel(s, i)}">✕</button>
                </span>
              </td>`)}</tr>
          </thead>
          <tbody>${Array.from({ length: rows }, (_, r) => rowHtml(r))}</tbody>
          <tfoot><tr>${S.map((s, i) => html`<td class="${edge(i)}">${s.all
            ? html`<label class="board-except"><span>Not these buses</span><input data-k="except" data-col="${i}" value="${s.except.join(', ')}" placeholder="like 51" autocomplete="off" aria-label="Buses that don’t go to ${schoolLabel(s, i)}"></label>`
            : html`<span class="muted">${plural(s.cells.filter((c) => c.trim()).length, 'bus', 'buses')}</span>`}</td>`)}</tr></tfoot>
        </table>
      </div>`;
  };

  return {
    title: 'Buses by school',
    layout: 'wide',
    html: html`
      <div id="board-page">
        <section class="page-head head-row">
          <div>
            <h1>Roster</h1>
            <p class="muted">Which buses go to which school. Click a cell and type a bus number, with its driver if you like (“59 Matt”).
              Changes save when you leave the cell. Tick <strong>All buses</strong> for a school every bus goes to.</p>
          </div>
          ${rosterTabs('schools')}
        </section>
        <div class="toolbar">
          <button type="button" class="btn btn-small" data-add>${I.plus}Add a school</button>
          <span class="sheet-status" id="board-status" role="status" aria-live="polite">${boardUpdated(model)}</span>
          <span class="toolbar-gap"></span>
          <a class="btn btn-small" href="#/schools">${I.print}Print view</a>
        </div>
        <div id="board-table">${tableHtml()}</div>
        <p class="muted sheet-help">Enter moves down a column. You can paste a column or a block of cells from Excel or Google Sheets.
          Drivers see this board under Roster.</p>
      </div>`,
    mount(main) {
      const page = main.querySelector('#board-page');
      const holder = page.querySelector('#board-table');
      const statusEl = page.querySelector('#board-status');
      let dirty = false;
      let saving = false;
      let again = false;

      const setStatus = (text, bad = false) => {
        statusEl.textContent = text;
        statusEl.classList.toggle('is-bad', bad);
      };
      const cellAt = (col, row) => holder.querySelector(`input[data-k="cell"][data-col="${col}"][data-row="${row}"]`);

      // Draws the board again, keeping focus (and the caret) where it was.
      function redraw(focusSel) {
        const a = document.activeElement;
        let sel = focusSel;
        let caret = null;
        if (!sel && a && holder.contains(a) && a.dataset.k) {
          sel = `[data-k="${a.dataset.k}"][data-col="${a.dataset.col}"]${a.dataset.row ? `[data-row="${a.dataset.row}"]` : ''}`;
          if (a.type !== 'checkbox') caret = [a.selectionStart, a.selectionEnd];
        }
        holder.innerHTML = tableHtml().s;
        const el = sel && holder.querySelector(sel);
        if (el) {
          el.focus();
          if (caret) el.setSelectionRange(caret[0], caret[1]);
        }
      }

      // more blank rows under the board, without drawing it again
      function addRows(n) {
        const tbody = holder.querySelector('tbody');
        if (!tbody) return;
        const from = rows;
        rows += n;
        tbody.insertAdjacentHTML('beforeend', Array.from({ length: n }, (_, k) => rowHtml(from + k).s).join(''));
        for (const td of tbody.querySelectorAll('.board-all')) td.rowSpan = rows;
      }

      function markDupes(col) {
        const s = model.schools[col];
        for (const input of holder.querySelectorAll(`input[data-k="cell"][data-col="${col}"]`)) {
          const dup = isDupe(s, Number(input.dataset.row));
          input.parentElement.classList.toggle('is-dup', dup);
          input.parentElement.title = dup ? 'This bus is already in this column' : '';
        }
      }

      function focusCell(col, row) {
        if (row < 0) { holder.querySelector(`input[data-k="name"][data-col="${col}"]`).focus(); return; }
        if (row >= rows) addRows(BOARD_SPARE_ROWS);
        const el = cellAt(col, row);
        if (el) { el.focus(); el.select(); }
      }

      // Saves the whole board. One save at a time; changes made meanwhile go in the next one.
      async function save() {
        dirty = true;
        const i = model.schools.findIndex((s) => !s.name.trim());
        if (i >= 0) {
          setStatus('Give every school a name. The board saves once it has one.', true);
          return;
        }
        if (saving) { again = true; return; }
        saving = true;
        setStatus('Saving…');
        try {
          const res = await api('/admin/schoolbuses', {
            method: 'PUT',
            body: {
              rev: model.rev,
              schools: model.schools.map((s) => ({ name: s.name.trim(), all: s.all, except: s.except, cells: s.cells })),
            },
          });
          model.rev = res.rev;
          model.updatedAt = res.updatedAt;
          model.updatedBy = res.updatedBy;
          dirty = again;
          if (!again) setStatus(`Saved. ${boardUpdated(model)}`);
        } catch (err) {
          again = false;
          setStatus(err.message, true);
        } finally {
          saving = false;
        }
        if (again) { again = false; save(); }
      }

      function addSchool() {
        model.schools.push({ name: '', all: false, except: [], cells: [] });
        redraw(`input[data-k="name"][data-col="${model.schools.length - 1}"]`);
        const wrap = holder.querySelector('.sheet-wrap');
        if (wrap) wrap.scrollLeft = wrap.scrollWidth;
      }

      page.addEventListener('input', (e) => {
        const el = e.target;
        const s = model.schools[Number(el.dataset.col)];
        if (!s) return;
        if (el.dataset.k === 'name') {
          s.name = el.value;
          el.closest('th').classList.toggle('is-missing', !el.value.trim());
        } else if (el.dataset.k === 'cell') {
          const r = Number(el.dataset.row);
          while (s.cells.length <= r) s.cells.push('');
          s.cells[r] = el.value;
          if (el.value.trim() && r >= rows - 2) addRows(BOARD_SPARE_ROWS);
        }
      });

      page.addEventListener('change', (e) => {
        const el = e.target;
        const col = Number(el.dataset.col);
        const s = model.schools[col];
        if (!s) return;
        if (el.dataset.k === 'all') {
          const n = s.cells.filter((c) => c.trim()).length;
          if (el.checked && n && !confirm(`Switch ${schoolLabel(s, col)} to all buses? Its list of ${plural(n, 'bus', 'buses')} is cleared.`)) {
            el.checked = false;
            return;
          }
          s.all = el.checked;
          s.cells = [];
          s.except = [];
          redraw();
        } else if (el.dataset.k === 'except') {
          s.except = boardExceptList(el.value);
          el.value = s.except.join(', ');
        } else if (el.dataset.k === 'cell') {
          markDupes(col);
          const foot = holder.querySelectorAll('tfoot td')[col];
          if (foot && !s.all) foot.innerHTML = html`<span class="muted">${plural(s.cells.filter((c) => c.trim()).length, 'bus', 'buses')}</span>`.s;
        } else if (el.dataset.k !== 'name') {
          return;
        }
        save();
      });

      page.addEventListener('keydown', (e) => {
        const el = e.target;
        if (!el.dataset || !el.dataset.k || e.altKey || e.ctrlKey || e.metaKey) return;
        const col = Number(el.dataset.col);
        if (el.dataset.k === 'cell') {
          const r = Number(el.dataset.row);
          let d = 0;
          if (e.key === 'Enter') d = e.shiftKey ? -1 : 1;
          else if (e.key === 'ArrowDown') d = 1;
          else if (e.key === 'ArrowUp') d = -1;
          if (!d) return;
          e.preventDefault();
          focusCell(col, r + d);
        } else if (el.dataset.k === 'name' && (e.key === 'Enter' || e.key === 'ArrowDown')) {
          e.preventDefault();
          if (model.schools[col].all) holder.querySelector(`input[data-k="except"][data-col="${col}"]`).focus();
          else focusCell(col, 0);
        } else if (el.dataset.k === 'except' && e.key === 'Enter') {
          e.preventDefault();
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });

      // Paste a column or a block from a spreadsheet: lines go down, and each column goes to the
      // next school that lists its buses, starting at this one. Blank columns (spacers in the
      // sheet) are left out, and so is a first row that is just the schools' names.
      page.addEventListener('paste', (e) => {
        const el = e.target;
        if (el.dataset.k !== 'cell') return;
        const text = (e.clipboardData || window.clipboardData).getData('text');
        if (!/[\t\n]/.test(text.replace(/\r?\n$/, ''))) return;
        e.preventDefault();
        const col = Number(el.dataset.col);
        const row = Number(el.dataset.row);
        let grid = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((line) => line.split('\t').map((x) => x.trim()));
        const width = Math.max(...grid.map((g) => g.length));
        const keep = Array.from({ length: width }, (_, k) => k).filter((k) => grid.some((g) => g[k]));
        grid = grid.map((g) => keep.map((k) => g[k] || ''));
        const targets = model.schools.map((s, i) => i).filter((i) => i >= col && !model.schools[i].all);
        const norm = (x) => x.toLowerCase().replace(/\s+/g, ' ');
        if (grid.length > 1 && grid[0].some(Boolean) && grid[0].every((x, k) => !x || (targets[k] !== undefined && norm(x) === norm(model.schools[targets[k]].name)))) grid.shift();
        let skipped = 0;
        grid.forEach((line, j) => line.forEach((part, k) => {
          const s = model.schools[targets[k]];
          if (!s) { if (part) skipped += 1; return; }
          while (s.cells.length <= row + j) s.cells.push('');
          s.cells[row + j] = part.slice(0, 60);
        }));
        redraw(`input[data-k="cell"][data-col="${col}"][data-row="${row}"]`);
        save().then(() => {
          if (skipped && !statusEl.classList.contains('is-bad')) setStatus(`Saved. ${plural(skipped, 'pasted cell')} didn’t fit: there were more columns than schools. Add a school and paste again.`);
        });
      });

      page.addEventListener('click', (e) => {
        if (e.target.closest('[data-add]')) { addSchool(); return; }
        const mv = e.target.closest('[data-move]');
        if (mv) {
          const i = Number(mv.dataset.col);
          const j = i + Number(mv.dataset.move);
          if (j < 0 || j >= model.schools.length) return;
          [model.schools[i], model.schools[j]] = [model.schools[j], model.schools[i]];
          const btn = j === 0 || j === model.schools.length - 1 ? `[data-move="${-mv.dataset.move}"][data-col="${j}"]` : `[data-move="${mv.dataset.move}"][data-col="${j}"]`;
          redraw(btn);
          save();
          return;
        }
        const drop = e.target.closest('[data-drop]');
        if (drop) {
          const i = Number(drop.dataset.drop);
          const s = model.schools[i];
          const n = s.cells.filter((c) => c.trim()).length;
          if ((s.name.trim() || n || s.all) && !confirm(`Take ${schoolLabel(s, i)} off the board${n ? ` with its ${plural(n, 'bus', 'buses')}` : ''}?`)) return;
          model.schools.splice(i, 1);
          const next = Math.min(i, model.schools.length - 1);
          redraw(next >= 0 ? `input[data-k="name"][data-col="${next}"]` : '[data-add]');
          save();
          return;
        }
        if (e.target.closest('a[href]') && dirty && !confirm('Some changes to the board aren’t saved. Leave anyway?')) e.preventDefault();
      });
    },
  };
}

PAGES.push(
  { re: /^#\/schools$/, view: viewSchoolBoard, tab: 'roster', roles: ['driver', 'admin', 'shop'] },
  { re: /^#\/admin\/schools$/, view: viewAdminSchoolBoard, tab: 'a-roster', roles: ['admin'] },
);
