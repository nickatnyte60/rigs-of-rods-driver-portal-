'use strict';

/*
  The paper side of the portal: a report someone can keep.

  Every list and every record that an inspector, a mechanic or a parent might ask for has
  two buttons — Print, which uses the browser's own dialog and the print rules in
  styles.css, and Download PDF, which builds a file here with NQPdf (public/pdf.js).

    reportBtns()                 the two buttons, for a page's head
    wireReport(root, build)      hooks them up; `build` makes and saves the PDF
    pdfInspection(p, opts)       one pre-trip or post-trip
    pdfInspectionList(list, o)   a page of them
    pdfWorkOrder(o, bus)         one work order, with its history
    pdfWorkOrderList(orders, o)  a page of them
    pdfBusList(fleet)            the shop's buses

  A PDF carries what is on the screen at the time, filters included, so what someone
  downloads matches what they were looking at.
*/

/* ---------------------------------------------------------------- buttons */

// Printing is the browser's job; the PDF is ours. Both sit in a page's head row.
function reportBtns(label = 'Download PDF') {
  return html`
    <div class="report-btns">
      <button type="button" class="btn btn-ghost" data-print>${I.print}Print</button>
      <button type="button" class="btn btn-ghost" data-pdf>${I.download}${label}</button>
    </div>`;
}

/* `build` is called when Download is pressed, so it reads the filters as they are then. */
function wireReport(root, build) {
  const print = root.querySelector('[data-print]');
  if (print) print.addEventListener('click', () => window.print());
  const pdf = root.querySelector('[data-pdf]');
  if (!pdf) return;
  pdf.addEventListener('click', () => {
    try {
      build();
    } catch (ex) {
      alert(`Sorry — the PDF didn’t come out: ${ex.message}\n\nUse Print instead, and choose “Save as PDF”.`);
    }
  });
}

/* ---------------------------------------------------------------- pieces every report shares */

const TONE = { ok: '0.90 0.95 0.91', warn: '1 0.95 0.86', bad: '0.98 0.90 0.90', plain: '0.94' };
const reportDay = () => (state.today || new Date().toISOString().slice(0, 10));
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function newReport(title, foot) {
  if (!window.NQPdf) throw new Error('the PDF part of the portal didn’t load');
  // the portal's own name and logo: a report leaves the building, so it says whose it is
  return NQPdf.doc({ title, foot: foot || brandName(), maker: brandName(), logo: state.brandPdf });
}

// The strip under a report's title: the verdict, or a count, in its own tinted band.
function verdictBand(d, text, tone) {
  d.space(3);
  d.band(21, TONE[tone] || TONE.plain);
  d.line(text, { font: 'b', size: 11, at: 8 });
  d.space(9);
  return d;
}

// "Thu, Dec 11, 6:12 AM" — the same wording the screen uses, so the two match.
const stampOf = (iso) => (iso ? fmtStamp(iso) : '—');
// "Dec 11, 6:12 AM": the weekday costs a table column more room than it is worth.
const shortStamp = (iso) => (iso
  ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  : '—');

/* ---------------------------------------------------------------- one inspection */

/* p is the full record from the server; orders are the shop's work orders, where the
   reader is allowed to see them, so a defect can name the repair it became. */
function pdfInspection(p, opts = {}) {
  const kind = opts.kind === 'post' ? 'post' : 'pre';
  const post = kind === 'post';
  const items = p.items || [];
  const defects = items.filter((i) => i.status === 'defect');
  const v = verdict({ ...p, defectCount: defects.length }, kind);
  const orders = opts.orders || [];
  const orderFor = (dfct) => orders.find((o) => o.itemId === dfct.id
    && ((o.source && o.source.id === p.id) || (o.log || []).some((e) => e.ref === p.id)));

  const d = newReport(`${post ? 'Post-trip' : 'Pre-trip'} ${p.id}`);
  d.title(post ? 'Post-trip inspection' : 'Pre-trip inspection',
    `${p.driverName || ''}${p.driverName ? ' · ' : ''}${p.vehicle} · ${stampOf(p.submittedAt)}`);
  verdictBand(d, v.title, v.tone);
  if (post) d.line(`Child check done at ${fmtTime(p.childCheckAt)}. No children on board.`, { size: 10, grey: '0.25' });

  d.space(4);
  d.facts([
    ['Driver', p.driverName || '—'],
    ['Bus', p.vehicle],
    p.trailer && ['Trailer', p.trailer],
    [post ? 'End odometer' : 'Odometer', `${fmtMiles(p.odometer)} mi`],
    post && ['Fuel', fuelLabel(p.fuel)],
    [post ? 'Run' : 'Route', (post && p.routeName) || p.routeId || '—'],
    ['Signed', p.signature || '—'],
    ['Report id', p.id],
  ]);

  if (post && p.lostItems) { d.h2('Left on the bus'); d.para(p.lostItems); }

  if (defects.length) {
    d.h2(`Defects (${defects.length})`);
    for (const f of defects) {
      d.space(2);
      d.line(f.label, { font: 'b', size: 10 });
      d.line(f.section, { size: 8.5, grey: '0.45' });
      if (f.note) d.para(f.note, { size: 10, gap: 2 });
      const o = orderFor(f);
      if (o) d.line(`Work order ${o.id} · ${workStatusLabel(o.status)}${o.assignedTo ? ` · ${o.assignedTo}` : ''}`, { size: 9, grey: '0.35' });
      d.space(3);
    }
  }

  if (p.remarks) { d.h2('Remarks'); d.para(p.remarks); }

  if (items.length) {
    d.h2(`All inspection items (${items.length})`);
    let was = '';
    d.table({
      cols: [{ label: 'Section', w: 132 }, { label: 'Item', w: 300 }, { label: 'Result', w: 84, align: 'right' }],
      rows: items.map((it) => {
        const head = it.section === was ? '' : it.section;
        was = it.section;
        return { cells: [head, it.label, it.status === 'defect' ? 'Defect' : it.status === 'na' ? 'N/A' : 'OK'], strong: Boolean(head) };
      }),
    });
  }

  d.space(6);
  d.line(`Certified by ${p.signature || p.driverName || '—'} on ${stampOf(p.submittedAt)}.`, { size: 9, grey: '0.4' });
  return d.save(`${post ? 'posttrip' : 'pretrip'}-${p.id}.pdf`);
}

/* ---------------------------------------------------------------- a list of inspections */

/* list: the rows on the screen, already filtered and in order. `kinds` is 'pre', 'post'
   or 'both' — with both, the kind gets its own column. */
function pdfInspectionList(list, opts = {}) {
  const kinds = opts.kinds || 'pre';
  const both = kinds === 'both';
  const post = kinds === 'post';
  const withDriver = list.some((p) => p.driverName);
  const d = newReport(opts.title || 'Inspections');
  d.title(opts.title || 'Inspections', [opts.who, opts.filter, `${plural(list.length, 'inspection')} · as of ${stampOf(new Date().toISOString())}`]
    .filter(Boolean).join(' · '));

  if (!list.length) {
    d.space(6);
    d.para('Nothing to show.', { grey: '0.4' });
    return d.save(`${opts.file || 'inspections'}-${reportDay()}.pdf`);
  }

  const cols = [{ label: 'Date', w: 96 }];
  if (both) cols.push({ label: 'Kind', w: 58 });
  if (withDriver) cols.push({ label: 'Driver', w: 104 });
  if (both || post) cols.push({ label: 'Run', w: 92 });
  cols.push({ label: 'Bus', w: 74 }, { label: 'Odometer', w: 70, align: 'right' }, { label: 'Result', w: 96, align: 'right' });

  const rows = list.map((p) => {
    const isPost = both ? p.kind === 'post' : post;
    const v = verdict(p, isPost ? 'post' : 'pre');
    const cells = [shortStamp(p.submittedAt)];
    if (both) cells.push(isPost ? 'Post-trip' : 'Pre-trip');
    if (withDriver) cells.push(p.driverName || '—');
    if (both || post) cells.push(isPost ? (p.routeName || '—') : '—');
    cells.push(equipment(p), `${fmtMiles(p.odometer)} mi`, p.safeToOperate ? v.short : 'Out of service');
    return { cells, note: p.id + (isPost && p.childCheckAt ? ` · child check ${fmtTime(p.childCheckAt)}` : '') };
  });
  d.table({ cols, rows });
  return d.save(`${opts.file || 'inspections'}-${reportDay()}.pdf`);
}

/* ---------------------------------------------------------------- one work order */

function pdfWorkOrder(o, bus) {
  const src = o.source || {};
  const driver = fromDriver(o);
  const log = (o.log || []).slice();     // oldest first reads better on paper
  const d = newReport(`${o.id} · ${o.bus}`);
  d.title(orderHeadline(o), `${o.id} · ${o.bus} · ${sourceText(o)}`);
  verdictBand(d, `${workStatusLabel(o.status)}${o.priority === 'urgent' ? ' · Urgent' : ''}`,
    o.status === 'done' ? 'ok' : o.priority === 'urgent' ? 'bad' : o.status === 'open' ? 'warn' : 'plain');

  if (driver && o.title) { d.space(2); d.line(`Checklist item: ${o.title}`, { size: 10, grey: '0.3' }); }
  else if (!driver && o.description) { d.space(2); d.para(o.description, { size: 10 }); }

  d.space(4);
  d.facts([
    ['Bus', busLabel(bus) ? `${o.bus} · ${busLabel(bus)}` : o.bus],
    ['Status', workStatusLabel(o.status)],
    ['Priority', o.priority === 'urgent' ? 'Urgent' : 'Normal'],
    [driver ? 'Reported by' : 'Added by', src.by || '—'],
    ['Opened', stampOf(o.createdAt)],
    ['Assigned to', o.assignedTo || 'Nobody yet'],
    driver && src.id && ['From', `${src.kind === 'post' ? 'Post-trip' : 'Pre-trip'} ${src.id}`],
    ['Last update', stampOf(o.updatedAt)],
    o.status === 'done' && ['Fixed', `${stampOf(o.closedAt)}${o.closedBy ? ` by ${o.closedBy}` : ''}`],
  ]);

  if (bus) {
    d.space(2);
    d.line(`${bus.bus} is ${bus.inService ? 'in service' : 'out of service'}${bus.inService ? '.' : `: ${bus.reason || 'no reason given'}`}`,
      { size: 10, grey: '0.25' });
  }

  d.h2(`History (${log.length})`);
  if (!log.length) d.para('Nothing logged yet.', { grey: '0.4' });
  for (const e of log) {
    d.space(2);
    d.line(e.change || 'Note', { font: 'b', size: 10 });
    d.line(`${e.by} · ${stampOf(e.at)}`, { size: 8.5, grey: '0.45' });
    if (e.note) d.para(e.note, { size: 10, gap: 2 });
    d.space(3);
  }

  d.space(6);
  d.line('Signed off:  ______________________________        Date:  ______________', { size: 9.5, grey: '0.3' });
  return d.save(`workorder-${o.id}.pdf`);
}

/* ---------------------------------------------------------------- a list of work orders */

function pdfWorkOrderList(orders, opts = {}) {
  const d = newReport('Work orders');
  d.title('Work orders', [opts.filter, `${plural(orders.length, 'work order')} · as of ${stampOf(new Date().toISOString())}`]
    .filter(Boolean).join(' · '));

  if (!orders.length) {
    d.space(6);
    d.para('Nothing to show.', { grey: '0.4' });
    return d.save(`work-orders-${reportDay()}.pdf`);
  }

  d.table({
    cols: [
      { label: 'Order', w: 70 },
      { label: 'Bus', w: 52 },
      { label: 'What', w: 178 },
      { label: 'Status', w: 84 },
      { label: 'Priority', w: 48 },
      { label: 'Updated', w: 84, align: 'right' },
    ],
    rows: orders.map((o) => ({
      cells: [o.id, o.bus, orderHeadline(o), workStatusLabel(o.status), o.priority === 'urgent' ? 'Urgent' : '', shortStamp(o.updatedAt)],
      note: `${sourceText(o)}${o.assignedTo ? ` · ${o.assignedTo}` : ''}`,
      strong: true,
    })),
  });
  return d.save(`work-orders-${reportDay()}.pdf`);
}

/* ---------------------------------------------------------------- the fleet */

function pdfBusList(fleet, opts = {}) {
  const out = fleet.filter((b) => !b.inService);
  const d = newReport('Buses');
  d.title('Buses', `${plural(fleet.length, 'bus', 'buses')} · ${out.length ? `${out.length} out of service` : 'all in service'} · as of ${stampOf(new Date().toISOString())}`);
  if (out.length) {
    verdictBand(d, `Out of service: ${out.map((b) => b.bus).join(', ')}`, 'bad');
  }

  if (!fleet.length) {
    d.space(6);
    d.para('No buses in the fleet.', { grey: '0.4' });
    return d.save(`buses-${reportDay()}.pdf`);
  }

  d.table({
    cols: [
      { label: 'Bus', w: 58 },
      { label: 'Make and model', w: 184 },
      { label: 'Status', w: 90 },
      { label: 'Open orders', w: 80, align: 'right' },
      { label: 'Last inspection', w: 104, align: 'right' },
    ],
    rows: fleet.map((b) => {
      const li = b.lastInspection;
      const notes = [];
      if (!b.inService) notes.push(`${b.reason || 'No reason given'}${b.since ? ` · since ${fmtDay(b.since.slice(0, 10))}` : ''}`);
      if (li) {
        notes.push(`${li.kind === 'post' ? 'Post-trip' : 'Pre-trip'} ${li.id} · ${li.driverName}`
          + `${b.odometer ? ` · ${fmtMiles(b.odometer)} mi` : ''}`
          + `${li.defectCount ? ` · ${plural(li.defectCount, 'defect')}` : ''}${li.safeToOperate ? '' : ' · marked not safe'}`);
      }
      return {
        cells: [
          b.bus,
          busLabel(b) || '—',
          b.inService ? 'In service' : 'Out of service',
          b.openOrders ? `${b.openOrders}${b.urgentOrders ? ` (${b.urgentOrders} urgent)` : ''}` : 'None',
          li ? shortStamp(li.submittedAt) : 'None yet',
        ],
        note: notes.join('  ·  '),
        strong: true,
      };
    }),
  });
  return d.save(`buses-${reportDay()}.pdf`);
}
