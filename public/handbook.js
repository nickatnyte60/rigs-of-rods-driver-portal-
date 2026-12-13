'use strict';

/*
  The driver handbook: the garage's rules, phone numbers and what-to-do-ifs.
  Uses the helpers in app.js and adds its pages to PAGES.

    #/handbook         everyone: the handbook, with a search box, a Print button and
                       "I've read it" for drivers
    #/admin/handbook   dispatch: the same sections, written and reordered in place

  A section's text is plain: a blank line starts a paragraph, a line starting with "-" or "*"
  is a bullet, and "1." starts a numbered list. Phone numbers become tap-to-call links.
*/

/* ---------------------------------------------------------------- the text drivers read */

// Phone numbers in a section's text become tap-to-call links. Ten digits, so dates and route
// numbers are left alone.
const HB_PHONE = /(?:\+?1[\s.-]?)?(?:\(\d{3}\)\s?|\d{3}[\s.-])\d{3}[\s.-]\d{4}(?:\s*(?:x|ext\.?)\s*\d{1,5})?/gi;

function hbPhones(line) {
  const out = [];
  let at = 0;
  HB_PHONE.lastIndex = 0;
  for (let m = HB_PHONE.exec(line); m; m = HB_PHONE.exec(line)) {
    const before = line[m.index - 1] || '';
    const after = line[m.index + m[0].length] || '';
    if (/[\d-]/.test(before) || /\d/.test(after)) continue;   // part of a longer number, not a phone
    if (m.index > at) out.push(line.slice(at, m.index));
    out.push(html`<a href="${telUrl(m[0])}">${m[0]}</a>`);
    at = m.index + m[0].length;
  }
  out.push(line.slice(at));
  return out;
}

const HB_BULLET = /^\s*[-*•]\s+/;
const HB_NUMBER = /^\s*\d{1,2}[.)]\s+/;

// Plain text as the garage types it -> paragraphs, bullet lists and numbered lists.
function handbookBody(text) {
  const blocks = String(text || '').replace(/\r\n?/g, '\n').split(/\n{2,}/);
  return blocks.filter((b) => b.trim()).map((block) => {
    const lines = block.split('\n').filter((l) => l.trim());
    if (lines.every((l) => HB_BULLET.test(l))) {
      return html`<ul>${lines.map((l) => html`<li>${hbPhones(l.replace(HB_BULLET, ''))}</li>`)}</ul>`;
    }
    if (lines.length > 1 && lines.every((l) => HB_NUMBER.test(l))) {
      return html`<ol>${lines.map((l) => html`<li>${hbPhones(l.replace(HB_NUMBER, ''))}</li>`)}</ol>`;
    }
    // single newlines inside a paragraph stay as line breaks (an address, a list of names)
    return html`<p>${lines.map((l, i) => html`${i ? raw('<br>') : ''}${hbPhones(l)}`)}</p>`;
  });
}

const handbookUpdated = (book) => (book.updatedAt
  ? `Last changed ${fmtStamp(book.updatedAt)}${book.updatedBy ? ` by ${book.updatedBy}` : ''}.`
  : '');

// The line under the handbook's heading, on the page drivers read, in dispatch's editor and on
// the card that nudges a driver to read it. One place, so the three never drift apart.
const HB_SUB = 'Company Agreed Contract - School Year 2026-2027';

// Does this section mention what was typed in the search box?
const hbMatches = (s, find) => !find || `${s.title}\n${s.body}`.toLowerCase().includes(find);

/* ---------------------------------------------------------------- the handbook, read only */

function hbReadCard(book) {
  if (!book.sections.length || state.user.role !== 'driver') return '';
  const read = Boolean(book.readAt);
  if (read && book.readRev === book.rev) {
    return html`
      <div class="status-card tone-ok hb-readbar">
        <div class="status-icon">${I.check}</div>
        <div class="status-text">
          <strong>You marked this read on ${fmtStamp(book.readAt)}.</strong>
          <span>Dispatch keeps a note of who has read the handbook.</span>
        </div>
      </div>`;
  }
  return html`
    <div class="status-card tone-todo hb-readbar">
      <div class="status-icon">${I.clipboard}</div>
      <div class="status-text">
        <strong>${read ? 'The handbook has changed since you read it.' : 'Have you read the handbook?'}</strong>
        <span>${read
          ? `You last marked it read on ${fmtStamp(book.readAt)}. Read it through again, then say so here.`
          : 'Read it through, then tell dispatch you have. They keep a note of who has read it.'}</span>
      </div>
      <button type="button" class="btn btn-primary" id="hb-read" data-print>${read ? 'I\u2019ve read it again' : 'I\u2019ve read it'}</button>
    </div>`;
}

// A quiet card on the driver's home page while they haven't marked the handbook read.
function handbookHomeCard(book) {
  if (!book || !book.sections.length || state.user.role !== 'driver') return '';
  const read = Boolean(book.readAt);
  if (read && book.readRev === book.rev) return '';
  return html`
    <a class="status-card tone-plain link-card" href="#/handbook">
      <div class="status-icon">${I.book}</div>
      <div class="status-text">
        <strong>${read ? 'The Employee Handbook has changed' : 'Employee Handbook'}</strong>
        <span>${read ? 'Dispatch has changed it since you read it.' : HB_SUB}</span>
      </div>
      ${I.chevron}
    </a>`;
}

async function viewHandbook() {
  const book = await api('/handbook');
  const isAdmin = state.user.role === 'admin';

  const sectionsHtml = (find) => {
    const shown = book.sections.filter((s) => hbMatches(s, find));
    if (!shown.length) {
      return html`<div class="empty">No section mentions “${find}”. <button type="button" class="link-btn" data-clear>Show the whole handbook</button></div>`;
    }
    return html`
      ${shown.length > 1 ? html`
        <nav class="hb-contents card" aria-label="Contents">
          <h2>Contents</h2>
          <ol>${shown.map((s) => html`<li><button type="button" class="link-btn" data-go="${s.id}">${s.title}</button></li>`)}</ol>
        </nav>` : ''}
      ${shown.map((s) => html`
        <section class="card hb-section" id="hb-${s.id}" tabindex="-1">
          <h2>${s.title}</h2>
          <div class="hb-body">${handbookBody(s.body)}</div>
        </section>`)}`;
  };

  return {
    title: 'Employee Handbook',
    html: html`
      <section class="page-head head-row">
        <div>
          <h1>Employee Handbook</h1>
          <p class="hb-sub">${HB_SUB}</p>
          ${handbookUpdated(book) ? html`<p class="muted">${handbookUpdated(book)}</p>` : ''}
        </div>
        ${isAdmin ? html`<a class="btn" href="#/admin/handbook" data-print>${I.list}Edit the handbook</a>` : ''}
      </section>
      ${book.sections.length ? html`
        ${hbReadCard(book)}
        <div class="toolbar">
          <div class="field hb-find">
            <label class="sr-only" for="hb-search">Search the handbook</label>
            <input id="hb-search" type="search" placeholder="Search the handbook" autocomplete="off" enterkeyhint="search">
          </div>
          <span class="toolbar-gap"></span>
          <button type="button" class="btn btn-small" data-print>${I.print}Print</button>
        </div>
        <div id="hb-list">${sectionsHtml('')}</div>`
      : html`<div class="empty">Dispatch hasn’t written the handbook yet.${isAdmin ? html` <a href="#/admin/handbook">Write the first section</a>.` : ''}</div>`}`,

    mount(main) {
      const list = main.querySelector('#hb-list');
      const search = main.querySelector('#hb-search');
      const printBtn = main.querySelector('button[data-print]');
      if (printBtn) printBtn.addEventListener('click', () => window.print());

      if (search) {
        let timer = null;
        const draw = () => { list.innerHTML = sectionsHtml(search.value.trim().toLowerCase()).s; };
        search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(draw, 120); });
      }
      if (list) {
        list.addEventListener('click', (e) => {
          const clear = e.target.closest('[data-clear]');
          if (clear) { search.value = ''; list.innerHTML = sectionsHtml('').s; search.focus(); return; }
          const go = e.target.closest('[data-go]');
          if (!go) return;
          // jump without touching location.hash, which belongs to the router
          const card = list.querySelector(`#hb-${CSS.escape(go.dataset.go)}`);
          if (card) { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); card.focus({ preventScroll: true }); }
        });
      }

      const readBtn = main.querySelector('#hb-read');
      if (readBtn) {
        readBtn.addEventListener('click', async () => {
          readBtn.disabled = true;
          try {
            await api('/handbook/read', { method: 'POST', body: {} });
            state.flash = 'Thanks. Dispatch can see you’ve read the handbook.';
            render();
          } catch (ex) {
            readBtn.disabled = false;
            if (!(ex instanceof AuthError)) alert(ex.message);
          }
        });
      }
    },
  };
}

/* ---------------------------------------------------------------- dispatch writes it */

const HB_HINT = 'A blank line starts a new paragraph. A line starting with “-” is a bullet, “1.” a numbered step. Phone numbers become tap-to-call links.';

function hbReadersCard(book) {
  const readers = book.readers || [];
  if (!readers.length || !book.sections.length) return '';
  const done = readers.filter((r) => r.current);
  return html`
    <details class="card hb-readers">
      <summary>${done.length} of ${plural(readers.length, 'driver')} ${done.length === 1 ? 'has' : 'have'} read the handbook as it stands now</summary>
      <ul class="hb-reader-list">
        ${readers.map((r) => html`
          <li>
            <span>${r.name}</span>
            ${r.current ? html`<span class="chip chip-ok">Read ${fmtStamp(r.at)}</span>`
              : r.at ? html`<span class="chip chip-warn">Read an older version on ${fmtStamp(r.at)}</span>`
              : html`<span class="chip chip-plain">Not yet</span>`}
          </li>`)}
      </ul>
      <p class="muted small">Drivers say they have read it with a button on their Handbook page. Every save makes a new version.</p>
    </details>`;
}

async function viewAdminHandbook() {
  const book = await api('/admin/handbook');
  const sections = book.sections.map((s) => ({ ...s }));
  let rev = book.rev;
  let dirty = false;
  let saving = false;

  const cardHtml = (s, i, last) => html`
    <section class="card hb-edit" data-i="${i}">
      <div class="hb-edit-head">
        <div class="field">
          <label class="sr-only" for="hb-t-${i}">Heading</label>
          <input id="hb-t-${i}" class="hb-title" maxlength="80" value="${s.title}" placeholder="What is this section about?" autocomplete="off">
        </div>
        <div class="row-actions">
          <button type="button" class="btn btn-small" data-up="${i}" ${i === 0 ? raw('disabled') : ''} aria-label="Move up">${I.up}</button>
          <button type="button" class="btn btn-small" data-down="${i}" ${last ? raw('disabled') : ''} aria-label="Move down">${I.down}</button>
          <button type="button" class="btn btn-small btn-danger" data-del="${i}">Delete</button>
        </div>
      </div>
      <div class="field">
        <label class="sr-only" for="hb-b-${i}">Text</label>
        <textarea id="hb-b-${i}" class="hb-text" rows="9" maxlength="5000" placeholder="What drivers need to know.">${s.body}</textarea>
      </div>
    </section>`;

  return {
    title: 'Employee Handbook',
    layout: 'wide',
    html: html`
      <section class="page-head head-row">
        <div>
          <h1>Employee Handbook</h1>
          <p class="hb-sub">${HB_SUB}</p>
          <p class="muted">This is what drivers read on their Handbook page, heading and all.
            Changes save as you go. ${handbookUpdated(book)}</p>
        </div>
        <div class="actions">
          <a class="btn" href="#/handbook">${I.clipboard}See it as a driver does</a>
          <button type="button" class="btn btn-primary" id="hb-add">${I.plus}Add section</button>
        </div>
      </section>
      ${hbReadersCard(book)}
      <p class="muted small hb-hint">${HB_HINT}</p>
      <div id="hb-edit-list">${sections.map((s, i) => cardHtml(s, i, i === sections.length - 1))}</div>
      <div class="toolbar hb-foot">
        <span class="hb-status" id="hb-status" role="status" aria-live="polite"></span>
        <span class="toolbar-gap"></span>
        <button type="button" class="btn" id="hb-add-foot">${I.plus}Add section</button>
      </div>
      <div class="empty" id="hb-empty" ${sections.length ? raw('hidden') : ''}>No sections yet. Add the first one: a heading like “Calling in sick” and what drivers should do.</div>`,

    mount(main) {
      const list = main.querySelector('#hb-edit-list');
      const status = main.querySelector('#hb-status');
      const empty = main.querySelector('#hb-empty');

      const say = (text, bad) => {
        status.textContent = text;
        status.classList.toggle('is-bad', Boolean(bad));
      };

      const draw = () => {
        list.innerHTML = html`${sections.map((s, i) => cardHtml(s, i, i === sections.length - 1))}`.s;
        if (empty) empty.hidden = sections.length > 0;
      };

      // Everything (a word typed, a delete, a move) saves the whole handbook, so the sections
      // keep their order. rev stops two people overwriting each other.
      const save = async () => {
        if (saving || !dirty) return;
        if (sections.some((s) => !s.title.trim() || !s.body.trim())) {
          say('Give every section a heading and some text to save it.', true);
          return;
        }
        saving = true;
        say('Saving…');
        try {
          const saved = await api('/admin/handbook', { method: 'PUT', body: { sections, rev } });
          rev = saved.rev;
          saved.sections.forEach((s, i) => { if (sections[i]) sections[i].id = s.id; });
          dirty = false;
          say('Saved.');
        } catch (ex) {
          if (ex instanceof AuthError) return;
          say(ex.message, true);
        } finally {
          saving = false;
        }
      };

      const touch = () => { dirty = true; say('Not saved yet.'); };

      list.addEventListener('input', (e) => {
        const card = e.target.closest('.hb-edit');
        if (!card) return;
        const s = sections[Number(card.dataset.i)];
        if (!s) return;
        if (e.target.classList.contains('hb-title')) s.title = e.target.value;
        if (e.target.classList.contains('hb-text')) s.body = e.target.value;
        touch();
      });
      // leaving a box saves it: clicking a link or another section saves first
      list.addEventListener('focusout', (e) => {
        if (e.target.matches('.hb-title, .hb-text')) save();
      });

      list.addEventListener('click', async (e) => {
        const del = e.target.closest('[data-del]');
        if (del) {
          const i = Number(del.dataset.del);
          const s = sections[i];
          if (s.title.trim() || s.body.trim()) {
            if (!confirm(`Delete “${s.title || 'this section'}”? Drivers stop seeing it.`)) return;
          }
          sections.splice(i, 1);
          dirty = true;
          draw();
          await save();
          return;
        }
        const up = e.target.closest('[data-up]');
        const down = e.target.closest('[data-down]');
        if (up || down) {
          const i = Number((up || down).dataset[up ? 'up' : 'down']);
          const to = up ? i - 1 : i + 1;
          if (to < 0 || to >= sections.length) return;
          [sections[i], sections[to]] = [sections[to], sections[i]];
          dirty = true;
          draw();
          const moved = list.querySelector(`.hb-edit[data-i="${to}"] [data-${up ? 'up' : 'down'}]`);
          if (moved && !moved.disabled) moved.focus();
          await save();
        }
      });

      const add = () => {
        sections.push({ id: '', title: '', body: '' });
        draw();
        const title = list.querySelector(`.hb-edit[data-i="${sections.length - 1}"] .hb-title`);
        if (title) { title.focus(); title.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        say('Give the section a heading and some text. It saves when you click away.');
      };
      main.querySelector('#hb-add').addEventListener('click', add);
      main.querySelector('#hb-add-foot').addEventListener('click', add);

      const warn = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
      window.addEventListener('beforeunload', warn);
      return () => window.removeEventListener('beforeunload', warn);
    },
  };
}

PAGES.push(
  { re: /^#\/handbook$/, view: viewHandbook, tab: 'handbook', roles: ['driver', 'admin', 'shop'] },
  { re: /^#\/admin\/handbook$/, view: viewAdminHandbook, tab: 'a-drivers', roles: ['admin'] },
);
