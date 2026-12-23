'use strict';

/*
  Time off and call-outs, and filling the runs they leave.
  Uses the helpers in app.js, shop.js and roster.js and adds its pages to PAGES.

    #/timeoff         drivers: ask for days off, and see the answers
    #/callout         drivers: "I can't drive" for today or the next few days; it counts at once
    #/admin/timeoff   dispatch: runs that need a driver, requests to answer, who is off

  A request from the server: { id, kind: timeoff|callout, name, from, to, part (AM, PM or ''),
  reason, note, status: waiting|approved|declined|cancelled, at, by, reply, ... }. A run is filled by
  giving it to someone else for its day only, the same as on the Roster board.

  While dispatch has the portal open it asks once a minute whether anyone has called out
  (watchTimeOff), shows how many runs need a driver on the Roster tab, and says so when a new
  call-out comes in.
*/

const TIME_OFF_REASONS = ['Vacation', 'Personal', 'Medical', 'Family', 'Bereavement', 'Jury duty', 'Other'];
const CALL_OUT_REASONS = ['Sick', 'Family emergency', 'Car trouble', 'Weather or roads', 'Other'];
const OFF_PARTS = { '': 'All day', AM: 'Morning only', PM: 'Afternoon only' };
const OFF_STATES = {
  waiting: ['Waiting for dispatch', 'chip-warn'], approved: ['Approved', 'chip-ok'],
  declined: ['Declined', 'chip-bad'], cancelled: ['Cancelled', 'chip-past'],
};
const offPartText = (part) => (part === 'AM' ? ', morning' : part === 'PM' ? ', afternoon' : '');
// "Thu, Dec 24" or "Dec 24 – Dec 31, morning"
const offDates = (r) => (r.from === r.to ? fmtDay(r.from) : fmtSpan(r.from, r.to)) + offPartText(r.part);
// "today", "tomorrow" or "Thu, Dec 24"
const offDay = (day) => (dayDiff(day) === 0 ? 'today' : dayDiff(day) === 1 ? 'tomorrow' : fmtDay(day));
const offRunText = (r) => `${r.name}${r.reportTime ? ` ${fmtTime(r.reportTime)}` : ''}`;
const offUpcoming = (r) => r.to >= state.today && (r.status === 'approved' || r.status === 'waiting');

/* ---------------------------------------------------------------- drivers */

// Which of a driver's runs are covered: "Route 14 AM: Tom Cole has it."
function offRunsList(r) {
  if (r.status !== 'approved' || !r.runs.length) return '';
  const left = r.runs.filter((x) => !x.driver).length;
  if (r.runs.length > 6) return html`<p class="muted small">${r.runs.length - left} of ${plural(r.runs.length, 'run')} covered so far.</p>`;
  return html`<ul class="off-runs">${r.runs.map((x) => html`
    <li>${x.driver ? I.check : I.clock}<span>${x.name}${r.from === r.to ? '' : `, ${fmtDay(x.date)}`}: ${x.driver ? html`<strong>${x.driver}</strong> has it` : 'dispatch is finding a driver'}</span></li>`)}</ul>`;
}

function offCard(r) {
  const [label, chip] = r.kind === 'callout' && r.status === 'approved' ? ['Called out', 'chip-bad'] : OFF_STATES[r.status];
  const when = r.kind === 'callout' ? `Dispatch was told ${fmtStamp(r.at)}` : `Asked ${fmtStamp(r.at)}`;
  return html`
    <article class="card off-card">
      <div class="off-card-top"><strong>${offDates(r)}</strong><span class="chip ${chip}">${label}</span></div>
      <p class="muted small">${r.reason}${r.note ? ` · ${r.note}` : ''}</p>
      <p class="muted small">${r.by ? `Put in by ${r.by} ${fmtStamp(r.at)}` : when}${r.decidedAt ? ` · ${OFF_STATES[r.status][0].toLowerCase()} by ${r.decidedBy} ${fmtStamp(r.decidedAt)}` : ''}</p>
      ${r.reply ? html`<p class="note">${r.decidedBy}: ${r.reply}</p>` : ''}
      ${offRunsList(r)}
      ${r.canCancel ? html`<button type="button" class="btn btn-small" data-off-cancel="${r.id}">${r.kind === 'callout' ? 'I can work after all' : 'Take it back'}</button>`
        : offUpcoming(r) ? html`<p class="muted small">Someone else has your run now. To change it, call dispatch.</p>` : ''}
    </article>`;
}

// the buttons on a driver's own cards, on both pages
function wireOffCards(main, list) {
  main.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-off-cancel]');
    if (!btn) return;
    const r = list.find((x) => x.id === btn.dataset.offCancel);
    if (!confirm(r.kind === 'callout' ? `Tell dispatch you can work ${offDates(r)} after all?` : `Take back your request for ${offDates(r)}?`)) return;
    btn.disabled = true;
    try {
      await api('/timeoff/' + r.id, { method: 'DELETE' });
      state.flash = r.kind === 'callout' ? `You’re back on for ${offDates(r)}.` : 'Request taken back.';
    } catch (ex) { if (ex instanceof AuthError) return; alert(ex.message); }
    render();
  });
}

const offPartPick = (name, value = '') => html`
  <div class="field">
    <span class="field-label" id="${name}-label">How much of the day</span>
    <div class="seg off-part" role="radiogroup" aria-labelledby="${name}-label">${Object.entries(OFF_PARTS).map(([v, label]) => html`
      <label class="opt"><input type="radio" name="${name}" value="${v}" ${v === value ? raw('checked') : ''}><span>${label}</span></label>`)}</div>
  </div>`;
const offReasonPick = (id, list, value = '') => html`
  <div class="field">
    <label for="${id}">Reason</label>
    <select id="${id}" class="select" required><option value="">Pick one…</option>${list.map((x) => html`<option ${x === value ? raw('selected') : ''}>${x}</option>`)}</select>
    <span class="muted small">Only dispatch sees it.</span>
  </div>`;

async function viewTimeOff() {
  const { mine } = await api('/timeoff');
  const now = mine.filter(offUpcoming).reverse();
  const old = mine.filter((r) => !offUpcoming(r));
  return {
    title: 'Time off',
    html: html`
      <div id="timeoff">
        <a class="back" href="#/">${I.back}Home</a>
        <section class="page-head">
          <h1>Time off</h1>
          <p class="muted">Ask for days off. Dispatch approves it and finds someone for your runs.</p>
        </section>
        <a class="status-card tone-warn link-card" href="#/callout">
          <div class="status-icon">${I.phone}</div>
          <div class="status-text"><strong>Can’t make it today or tomorrow?</strong><span>Call out instead, so dispatch knows right away.</span></div>
          ${I.chevron}
        </a>
        <form id="off-form" class="card" novalidate>
          <div class="grid-2">
            <div class="field"><label for="off-from">First day off</label><input type="date" id="off-from" min="${state.today}" required></div>
            <div class="field"><label for="off-to">Last day off</label><input type="date" id="off-to" min="${state.today}"><span class="muted small">Leave it empty for one day.</span></div>
          </div>
          ${offPartPick('off-part')}
          ${offReasonPick('off-reason', TIME_OFF_REASONS)}
          <div class="field"><label for="off-note">Anything dispatch should know <span class="muted">(optional)</span></label><textarea id="off-note" rows="2" maxlength="300"></textarea></div>
          <div class="form-error" id="off-error" role="alert" hidden></div>
          <div class="form-actions"><span></span><button type="submit" class="btn btn-primary btn-lg">Send request</button></div>
        </form>
        ${now.length ? html`<h2 class="section-title">Coming up</h2><div class="list">${now.map(offCard)}</div>` : ''}
        ${old.length ? html`<h2 class="section-title">Earlier <span class="muted small">(last 60 days)</span></h2><div class="list">${old.map(offCard)}</div>` : ''}
      </div>`,
    mount(main) {
      const $ = (sel) => main.querySelector(sel);
      wireOffCards(main.querySelector('#timeoff'), mine);
      $('#off-from').addEventListener('change', () => { $('#off-to').min = $('#off-from').value || state.today; });
      $('#off-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = $('#off-error');
        const fail = (msg, sel) => { err.textContent = msg; err.hidden = false; if (sel) $(sel).focus(); };
        err.hidden = true;
        const body = { from: $('#off-from').value, to: $('#off-to').value, part: $('input[name=off-part]:checked').value, reason: $('#off-reason').value, note: $('#off-note').value.trim() };
        if (!body.from) return fail('Pick the first day off.', '#off-from');
        if (body.to && body.to < body.from) return fail('The last day is before the first.', '#off-to');
        if (!body.reason) return fail('Pick a reason.', '#off-reason');
        const btn = $('#off-form [type=submit]');
        btn.disabled = true;
        try {
          await api('/timeoff', { method: 'POST', body });
          state.flash = 'Request sent. You’ll see dispatch’s answer here.';
          render();
        } catch (ex) { if (ex instanceof AuthError) return; btn.disabled = false; fail(ex.message); }
      });
    },
  };
}

async function viewCallOut() {
  const { mine, days } = await api('/timeoff');
  const out = mine.filter((r) => offUpcoming(r) && r.kind === 'callout').reverse();
  // a day can still be called out for unless they are off for all of it
  const open = days.filter((d) => !d.off.includes('') && !(d.off.includes('AM') && d.off.includes('PM')));
  const first = open.find((d) => d.runs.length || d.trips.length) || open[0];
  const has = (d) => [...d.runs.map(offRunText), ...d.trips.map((t) => `${t} trip`)];
  return {
    title: 'Call out',
    html: html`
      <div id="callout">
        <a class="back" href="#/">${I.back}Home</a>
        <section class="page-head">
          <h1>Call out</h1>
          <p class="muted">Can’t drive today or in the next few days? Tell dispatch here and they’ll give your runs to someone else.
            For days further off, <a href="#/timeoff">ask for time off</a>.</p>
        </section>
        ${out.length ? html`<div class="list">${out.map(offCard)}</div>` : ''}
        ${open.length ? html`
          <form id="co-form" class="card" novalidate>
            <fieldset class="off-days">
              <legend class="field-label">${out.length ? 'Another day' : 'Which day'}</legend>
              ${open.map((d) => html`
                <label class="off-day"><input type="radio" name="co-day" value="${d.date}" ${d === first ? raw('checked') : ''}>
                  <span><strong>${dayDiff(d.date) < 2 ? `${dayLabel(d.date)}, ${fmtDay(d.date)}` : fmtDay(d.date)}</strong><span class="muted small">${has(d).join(' · ') || 'No runs left'}</span></span></label>`)}
            </fieldset>
            ${offPartPick('co-part')}
            ${offReasonPick('co-reason', CALL_OUT_REASONS)}
            <div class="field"><label for="co-note">Anything dispatch should know <span class="muted">(optional)</span></label><textarea id="co-note" rows="2" maxlength="300" placeholder="Bus keys, a rider to watch for…"></textarea></div>
            <p class="callout callout-warn" id="co-soon" hidden></p>
            <div class="form-error" id="co-error" role="alert" hidden></div>
            <button type="submit" class="btn btn-danger btn-lg off-go" id="co-go"></button>
          </form>` : html`<div class="empty">${days.length ? 'You’re already off for the next few days.' : 'There’s no school in the next few days, so there’s nothing to call out for.'}</div>`}
      </div>`,
    mount(main) {
      const $ = (sel) => main.querySelector(sel);
      wireOffCards(main.querySelector('#callout'), mine);
      const form = $('#co-form');
      if (!form) return;
      const picked = () => open.find((d) => d.date === $('input[name=co-day]:checked').value);
      const part = () => $('input[name=co-part]:checked').value;
      const runs = () => picked().runs.filter((r) => !part() || r.run === part());
      const draw = () => {
        const d = picked();
        $('#co-go').textContent = `Call out for ${offDay(d.date)}${offPartText(part())}`;
        // a run in the next two hours: the page may not be seen in time, so say to phone as well
        const next = d.date === state.today ? runs().find((r) => hhmmMinutes(r.reportTime) !== null) : null;
        const mins = next ? hhmmMinutes(next.reportTime) - (new Date().getHours() * 60 + new Date().getMinutes()) : 999;
        $('#co-soon').hidden = mins > 120;
        $('#co-soon').innerHTML = mins > 120 ? '' : html`${next.name} reports at ${fmtTime(next.reportTime)}. <strong>Phone dispatch too</strong>, so it isn’t missed${d.phone ? html`: <a href="${telUrl(d.phone)}">${d.phone}</a>` : ''}.`.s;
      };
      form.addEventListener('change', draw);
      draw();
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = $('#co-error');
        const fail = (msg, sel) => { err.textContent = msg; err.hidden = false; if (sel) $(sel).focus(); };
        err.hidden = true;
        const d = picked();
        const body = { from: d.date, part: part(), reason: $('#co-reason').value, note: $('#co-note').value.trim() };
        if (!body.reason) return fail('Pick a reason.', '#co-reason');
        const list = runs().map((r) => r.name);
        if (!confirm(`Call out for ${offDay(d.date)}${offPartText(body.part)}?${list.length ? ` Dispatch will give ${list.join(' and ')} to someone else.` : ''}`)) return;
        $('#co-go').disabled = true;
        try {
          await api('/callout', { method: 'POST', body });
          state.flash = `Dispatch knows you’re out ${offDay(d.date)}${offPartText(body.part)}.`;
          render();
        } catch (ex) { if (ex instanceof AuthError) return; $('#co-go').disabled = false; fail(ex.message); }
      });
    },
  };
}

// On a driver's Home page: a day they are off today or tomorrow, and an answer to a request.
function offHomeCards(data) {
  if (!data) return '';
  const cards = data.mine.filter((r) => r.status === 'approved' && r.to >= state.today && dayDiff(r.from) <= 1).map((r) => {
    const left = r.runs.filter((x) => !x.driver && dayDiff(x.date) <= 1).length;
    return html`
      <a class="status-card tone-plain link-card" href="#/${r.kind === 'callout' ? 'callout' : 'timeoff'}">
        <div class="status-icon">${I.calendar}</div>
        <div class="status-text"><strong>${r.kind === 'callout' ? 'You called out' : 'You’re off'}: ${offDates(r)}</strong><span>${left ? 'Dispatch is finding a driver for your runs.' : 'You have no runs to drive.'}</span></div>
        ${I.chevron}
      </a>`;
  });
  const answered = data.mine.filter((r) => r.kind === 'timeoff' && r.decidedAt && r.from >= state.today && r.status !== 'cancelled'
    && dayDiff(r.from) > 1 && Date.now() - new Date(r.decidedAt) < 3 * 86400000);
  for (const r of answered) {
    cards.push(html`
      <a class="status-card ${r.status === 'approved' ? 'tone-ok' : 'tone-warn'} link-card" href="#/timeoff">
        <div class="status-icon">${I.calendar}</div>
        <div class="status-text"><strong>Time off ${r.status}: ${offDates(r)}</strong><span>${r.reply || (r.status === 'approved' ? 'Dispatch will cover your runs.' : 'Talk to dispatch if you need it.')}</span></div>
        ${I.chevron}
      </a>`);
  }
  return cards;
}

/* ---------------------------------------------------------------- dispatch */

// On the overview: runs with no driver in the next two weeks, and requests to answer.
function adminOffCard(c) {
  if (!c || (!c.open.length && !c.waiting)) return '';
  const soon = c.open.filter((r) => dayDiff(r.date) <= 1).length;
  const list = c.open.slice(0, 3).map((r) => `${r.name} ${offDay(r.date)} (${r.driver} ${r.kind === 'callout' ? 'called out' : 'is off'})`).join(' · ');
  return html`
    <a class="status-card ${soon ? 'tone-bad' : c.open.length ? 'tone-warn' : 'tone-todo'} link-card" href="#/admin/timeoff">
      <div class="status-icon">${c.open.length ? I.alert : I.calendar}</div>
      <div class="status-text">
        <strong>${c.open.length ? `${plural(c.open.length, 'run')} ${c.open.length === 1 ? 'needs' : 'need'} a driver` : `${plural(c.waiting, 'time off request')} to answer`}</strong>
        <span>${c.open.length ? `${list}${c.open.length > 3 ? ' · …' : ''}${c.waiting ? ` · ${plural(c.waiting, 'request')} to answer` : ''}` : 'Approve or decline on the Time off page.'}</span>
      </div>
      <span class="btn btn-small">${c.open.length ? 'Fill runs' : 'Time off'}</span>
    </a>`;
}

// the drivers to pick from: free ones, then ones with something else on, which asks first
function offDriverOptions(free, busy, nameOf) {
  return html`
    <option value="">Pick a driver…</option>
    ${free.length ? html`<optgroup label="Free">${free.map((u) => html`<option value="${u}">${nameOf(u)}</option>`)}</optgroup>` : ''}
    ${busy.length ? html`<optgroup label="Busy at that time">${busy.map((b) => html`<option value="${b.username}" data-with="${b.with}">${nameOf(b.username)} · ${b.with}</option>`)}</optgroup>` : ''}`;
}

function offGroup(r, nameOf) {
  const isCall = r.kind === 'callout';
  // drivers free for every one of the open runs, to give them all to one person
  const all = r.open.length > 1 ? r.open.map((x) => x.free).reduce((a, b) => a.filter((u) => b.includes(u))) : [];
  return html`
    <article class="card off-group ${isCall ? 'is-call' : ''}" data-off="${r.id}">
      <header class="off-card-top">
        <div><strong>${r.name}</strong> <span class="chip ${isCall ? 'chip-bad' : 'chip-upcoming'}">${isCall ? 'Called out' : 'Time off'}</span>
          <div>${offDates(r)}${dayDiff(r.from) <= 1 && r.from === r.to ? html` <strong>(${offDay(r.from)})</strong>` : ''}</div>
          <div class="muted small">${r.reason}${r.note ? ` · ${r.note}` : ''} · ${r.by ? `put in by ${r.by}` : isCall ? 'told us' : 'asked'} ${fmtStamp(r.at)}</div></div>
        <button type="button" class="btn btn-small btn-ghost" data-off-stop>${isCall ? 'Back to work' : 'Cancel time off'}</button>
      </header>
      ${r.open.length > 1 ? html`
        <div class="off-fill off-all">
          <span><strong>All ${r.open.length} runs</strong><span class="muted small">${all.length ? 'Give every one to the same driver' : 'No one is free for all of them'}</span></span>
          ${all.length ? html`<select class="select select-small" aria-label="Driver for all of ${r.name}’s runs">${offDriverOptions(all, [], nameOf)}</select>
            <button type="button" class="btn btn-small" data-off-fill="${r.open.map((x) => x.id).join(' ')}">Assign all</button>` : ''}
        </div>` : ''}
      ${r.open.map((x) => html`
        <div class="off-fill is-open">
          <span><strong>${x.name}</strong><span class="muted small">${[r.from === r.to ? '' : fmtDay(x.date), x.reportTime && `${fmtTime(x.reportTime)}${x.endTime ? ` – ${fmtTime(x.endTime)}` : ''}`, x.vehicle].filter(Boolean).join(' · ')}</span></span>
          <select class="select select-small" aria-label="Driver for ${x.name} on ${fmtDay(x.date)}">${offDriverOptions(x.free, x.busy, nameOf)}</select>
          <button type="button" class="btn btn-small btn-primary" data-off-fill="${x.id}">Assign</button>
        </div>`)}
      ${r.trips.map((t) => html`
        <div class="off-fill is-open"><span><strong>${t.title} trip</strong><span class="muted small">${fmtDay(t.date)} · leaves ${fmtTime(t.departTime)}. ${r.name} is signed up to drive it.</span></span>
          <a class="btn btn-small" href="#/admin/trips/${t.id}">Change drivers</a></div>`)}
      ${r.covered.length > 8 ? html`<p class="off-done">${I.check}<span>${plural(r.covered.length, 'run')} covered by ${[...new Set(r.covered.map((x) => x.driver))].join(', ')}.</span></p>`
        : r.covered.map((x) => html`<p class="off-done">${I.check}<span>${x.name}${r.from === r.to ? '' : `, ${fmtDay(x.date)}`}: <strong>${x.driver}</strong> has it.</span> <button type="button" class="link-btn" data-off-day="${x.date}">Change</button></p>`)}
      ${!r.open.length && !r.covered.length && !r.trips.length ? html`<p class="muted small">No runs to fill.</p>` : ''}
    </article>`;
}

function offRequest(r) {
  const days = new Set(r.runs.map((x) => x.date)).size;
  return html`
    <article class="card off-group" data-off="${r.id}">
      <header class="off-card-top">
        <div><strong>${r.name}</strong> <span class="chip chip-warn">Waiting</span>
          <div>${offDates(r)}</div>
          <div class="muted small">${r.reason}${r.note ? ` · ${r.note}` : ''} · asked ${fmtStamp(r.at)}</div></div>
        <div class="actions"><button type="button" class="btn btn-small" data-off-answer="declined">Decline</button>
          <button type="button" class="btn btn-small btn-primary" data-off-answer="approved">Approve</button></div>
      </header>
      <p class="small">${r.runs.length ? `If you approve it, ${plural(r.runs.length, 'run')} on ${plural(days, 'school day')} will need a driver: ${[...new Set(r.runs.map((x) => x.name))].join(', ')}.` : 'They have no runs on those days.'}
        ${r.trips.length ? ` They’re also signed up to drive ${r.trips.join(' and ')}.` : ''}</p>
      ${r.alsoOff.length ? html`<p class="usual">Also off then: ${r.alsoOff.map((o) => `${o.name} (${offDates(o)})`).join(', ')}</p>` : ''}
    </article>`;
}

// Who can take each open run comes as text, a driver to a line, busy ones with what they have on.
function offUnpack(data) {
  const lines = (t) => (t ? t.split('\n') : []);
  for (const x of data.off.flatMap((r) => r.open)) {
    x.free = lines(x.free);
    x.busy = lines(x.busy).map((l) => { const [username, what] = l.split('\t'); return { username, with: what }; });
  }
  return data;
}

async function viewAdminTimeOff() {
  let data = offUnpack(await api('/admin/timeoff'));
  const nameOf = (u) => (data.drivers.find((d) => d.username === u) || { name: u }).name;
  const needs = (r) => r.open.length || r.trips.length;
  const body = () => {
    const fill = data.off.filter(needs);
    const done = data.off.filter((r) => !needs(r));
    const open = fill.reduce((n, r) => n + r.open.length, 0);
    return html`
      <h2 class="section-title">Runs to fill${open ? ` · ${open}` : ''}</h2>
      ${fill.length ? html`<div class="list">${fill.map((r) => offGroup(r, nameOf))}</div>` : html`<div class="empty">Every run has a driver.</div>`}
      <h2 class="section-title">Requests to answer${data.waiting.length ? ` · ${data.waiting.length}` : ''}</h2>
      ${data.waiting.length ? html`<div class="list">${data.waiting.map(offRequest)}</div>` : html`<div class="empty">No requests waiting.</div>`}
      ${done.length ? html`<h2 class="section-title">Off, and covered</h2><div class="list">${done.map((r) => offGroup(r, nameOf))}</div>` : ''}
      ${data.past.length ? html`
        <h2 class="section-title">Earlier <span class="muted small">(last 60 days)</span></h2>
        <div class="table-wrap card card-flush"><table class="table">
          <thead><tr><th>Driver</th><th>Days</th><th>Reason</th><th>What happened</th></tr></thead>
          <tbody>${data.past.map((r) => html`
            <tr><td><strong>${r.name}</strong></td><td>${offDates(r)}</td><td>${r.reason}</td>
              <td><span class="chip ${r.kind === 'callout' && r.status === 'approved' ? 'chip-bad' : OFF_STATES[r.status][1]}">${r.kind === 'callout' && r.status === 'approved' ? 'Called out' : r.status === 'waiting' ? 'Never answered' : OFF_STATES[r.status][0]}</span>${r.reply ? html`<div class="muted small">${r.reply}</div>` : ''}</td></tr>`)}
          </tbody></table></div>` : ''}`;
  };
  return {
    title: 'Time off',
    layout: 'wide',
    html: html`
      <div id="admin-off">
        <section class="page-head head-row">
          <div>
            <h1>Roster</h1>
            <p class="muted">Who called out, who asked for time off, and the runs that need a driver. Giving a run to someone is for that day only.</p>
          </div>
          ${rosterTabs('timeoff')}
        </section>
        <div class="toolbar">
          <button type="button" class="btn btn-small" id="ao-new" aria-expanded="false">${I.plus}A driver phoned in</button>
          <span class="sheet-status" id="ao-status" role="status"></span>
        </div>
        <form id="ao-form" class="card" novalidate hidden>
          <div class="grid-2">
            <div class="field"><label for="ao-who">Driver</label><select id="ao-who" class="select"><option value="">Pick a driver…</option>${data.drivers.map((d) => html`<option value="${d.username}">${d.name}</option>`)}</select></div>
            <div class="field"><label for="ao-kind">They are</label><select id="ao-kind" class="select"><option value="callout">Calling out</option><option value="timeoff">Taking time off</option></select></div>
            <div class="field"><label for="ao-from">First day</label><input type="date" id="ao-from" min="${state.today}" value="${state.today}"></div>
            <div class="field"><label for="ao-to">Last day <span class="muted">(empty for one day)</span></label><input type="date" id="ao-to" min="${state.today}"></div>
          </div>
          ${offPartPick('ao-part')}
          <div class="grid-2">
            <div class="field"><label for="ao-reason">Reason</label><select id="ao-reason" class="select">${[...new Set(CALL_OUT_REASONS.concat(TIME_OFF_REASONS))].map((x) => html`<option>${x}</option>`)}</select></div>
            <div class="field"><label for="ao-note">Note <span class="muted">(optional)</span></label><input id="ao-note" maxlength="300" autocomplete="off"></div>
          </div>
          <div class="form-error" id="ao-error" role="alert" hidden></div>
          <div class="form-actions"><button type="button" class="btn btn-ghost" id="ao-cancel">Cancel</button><button type="submit" class="btn btn-primary">Save</button></div>
        </form>
        <div id="ao-body">${body()}</div>
      </div>`,
    mount(main) {
      const page = main.querySelector('#admin-off');
      const $ = (sel) => page.querySelector(sel);
      const holder = $('#ao-body');
      const form = $('#ao-form');
      const status = (text, bad) => { $('#ao-status').textContent = text; $('#ao-status').classList.toggle('is-bad', Boolean(bad)); };
      const find = (el) => { const id = el.closest('[data-off]').dataset.off; return data.off.concat(data.waiting).find((r) => r.id === id); };
      const showForm = (on) => { form.hidden = !on; $('#ao-new').setAttribute('aria-expanded', String(on)); if (on) $('#ao-who').focus(); };
      // does something on the server, which answers with the whole page's data
      async function act(btn, call, done) {
        if (btn) btn.disabled = true;
        status('Saving…');
        try {
          const got = await call();
          data = offUnpack(got);
          holder.innerHTML = body().s;
          status(typeof done === 'function' ? done(got) : done);
          watchTimeOff(true);
          return true;
        } catch (ex) {
          if (ex instanceof AuthError) return false;
          if (btn) btn.disabled = false;
          status(ex.message, true);
          return false;
        }
      }
      $('#ao-new').addEventListener('click', () => showForm(form.hidden));
      $('#ao-cancel').addEventListener('click', () => showForm(false));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = $('#ao-error');
        err.hidden = true;
        const body2 = {
          username: $('#ao-who').value, kind: $('#ao-kind').value, from: $('#ao-from').value, to: $('#ao-to').value,
          part: page.querySelector('input[name=ao-part]:checked').value, reason: $('#ao-reason').value, note: $('#ao-note').value.trim(),
        };
        if (!body2.username) { err.textContent = 'Pick a driver.'; err.hidden = false; $('#ao-who').focus(); return; }
        const btn = form.querySelector('[type=submit]');
        if (await act(btn, () => api('/admin/timeoff', { method: 'POST', body: body2 }), `${nameOf(body2.username)} is off. Fill their runs below.`)) {
          btn.disabled = false;
          form.reset();
          showForm(false);
        } else if ($('#ao-status').classList.contains('is-bad')) { err.textContent = $('#ao-status').textContent; err.hidden = false; status(''); }
      });
      holder.addEventListener('click', async (e) => {
        const fill = e.target.closest('[data-off-fill]');
        if (fill) {
          const sel = fill.closest('.off-fill').querySelector('select');
          if (!sel.value) { sel.focus(); status('Pick a driver first.', true); return; }
          const busy = sel.selectedOptions[0].dataset.with;
          const who = nameOf(sel.value);
          if (busy && !confirm(`${who} already has ${busy} at that time. Give them this run too?`)) return;
          const runs = fill.dataset.offFill.split(' ');
          act(fill, () => api('/admin/timeoff/fill', { method: 'POST', body: { runs, username: sel.value } }), `${who} has ${runs.length === 1 ? 'it' : `all ${runs.length} runs`}.`);
          return;
        }
        const answer = e.target.closest('[data-off-answer]');
        if (answer) {
          const r = find(answer);
          const yes = answer.dataset.offAnswer === 'approved';
          let reply = '';
          if (!yes) {
            reply = await askText(`Decline ${r.name}’s time off?`, 'Why, or another idea (they see this)', 'Decline', false);
            if (reply === null) return;
          }
          act(answer, () => api('/admin/timeoff/' + r.id, { method: 'PUT', body: { status: answer.dataset.offAnswer, reply } }),
            yes ? `${r.name}’s time off is approved.${r.runs.length ? ' Its runs are in Runs to fill.' : ''}` : `${r.name}’s request is declined.`);
          return;
        }
        const stop = e.target.closest('[data-off-stop]');
        if (stop) {
          const r = find(stop);
          if (!confirm(`${r.kind === 'callout' ? `Put ${r.name} back to work` : `Cancel ${r.name}’s time off`} for ${offDates(r)}?${r.covered.length ? ' Runs you gave to someone else from this page go back to them.' : ''}`)) return;
          act(stop, () => api('/admin/timeoff/' + r.id, { method: 'DELETE' }), (got) => `${r.name} is back on.${got.givenBack ? ` ${plural(got.givenBack, 'run')} given back.` : ''}`);
          return;
        }
        const day = e.target.closest('[data-off-day]');
        if (day) { state.adminDate = day.dataset.offDay; location.hash = '#/admin/roster'; }
      });
    },
  };
}

/* ---------------------------------------------------------------- telling dispatch */

let offTimer = 0;
let offSeen = null; // the newest call-out already known about

// Puts the count on the Roster tab, and says so when someone new calls out. The first look, when the
// portal opens, only counts: the overview already shows what's there.
async function watchTimeOff(quiet) {
  if (!state.user || state.user.role !== 'admin') { clearInterval(offTimer); offTimer = 0; offSeen = null; return; }
  if (!offTimer) offTimer = setInterval(() => { if (!document.hidden) watchTimeOff(); }, 60000);
  let c;
  // not api(): a session that has ended shouldn't throw someone out of a form they are typing in
  try { const res = await fetch('/api/admin/timeoff/count'); if (!res.ok) return; c = await res.json(); } catch { return; }
  const tab = document.querySelector('.tabs a[data-tab="a-roster"]');
  if (tab) {
    const n = c.open.length + c.waiting;
    let badge = tab.querySelector('.tab-badge');
    if (!badge) { badge = document.createElement('b'); badge.className = 'tab-badge'; tab.append(badge); }
    badge.hidden = !n;
    badge.textContent = n;
    badge.setAttribute('aria-label', `${plural(c.open.length, 'run')} to fill, ${plural(c.waiting, 'request')} to answer`);
  }
  const id = c.latest ? `${c.latest.at} ${c.latest.id}` : '';
  const isNew = offSeen !== null && id > offSeen;
  if (offSeen === null || id > offSeen) offSeen = id;
  if (!isNew || quiet === true) return;
  document.querySelector('.off-alert')?.remove();
  const box = document.createElement('div');
  box.className = 'off-alert';
  box.setAttribute('role', 'alert');
  box.innerHTML = html`${I.alert}<span><strong>${c.latest.name} called out for ${offDay(c.latest.date)}.</strong></span>
    <button type="button" class="btn btn-small" data-go>Fill runs</button><button type="button" class="btn btn-small btn-ghost" data-x aria-label="Dismiss">✕</button>`.s;
  box.addEventListener('click', (e) => {
    if (!e.target.closest('button')) return;
    const go = e.target.closest('[data-go]');
    box.remove();
    if (go) { if (location.hash === '#/admin/timeoff') render(); else location.hash = '#/admin/timeoff'; }
  });
  document.body.append(box);
}

/* ---------------------------------------------------------------- pages */

PAGES.push(
  { re: /^#\/timeoff$/, view: viewTimeOff, tab: 'home' },
  { re: /^#\/callout$/, view: viewCallOut, tab: 'home' },
  { re: /^#\/admin\/timeoff$/, view: viewAdminTimeOff, tab: 'a-roster', roles: ['admin'] },
);
