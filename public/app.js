'use strict';

/*
  Driver Portal front end. Plain JavaScript, no build step.
  Pages (hash routes):
    #/login            sign in
    #/                 home: today's pre-trip status and route
    #/routes           all assigned routes
    #/routes/:id       one route: its stops on the Bartlett map
    #/bid              the route bid: rank the routes you want for the year
    #/trips            extra trips: sign up for field trips and games (trips.js)
    #/map              the whole Bartlett map with today's route
    #/pretrip          pre-trip history
    #/pretrip/new      pre-trip inspection form
    #/pretrip/:id      one submitted inspection
    #/posttrip         post-trips: today's runs and history
    #/posttrip/new[/:routeId]   post-trip form with the child check (after every run)
    #/posttrip/:id     one submitted post-trip
*/

const app = document.getElementById('app');
// brand: the portal's name and logo; brandPdf: the same logo, ready for a report's masthead
const state = { user: null, today: null, checklists: {}, flash: null, next: null, brand: null, brandPdf: null };

/* ---------------------------------------------------------------- HTML templates
   Every value interpolated into html`` is escaped unless it is itself html``. */

class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const raw = (s) => new Safe(s);
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function piece(v) {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof Safe) return v.s;
  if (Array.isArray(v)) return v.map(piece).join('');
  return String(v).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}
function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => { out += piece(v) + strings[i + 1]; });
  return new Safe(out);
}

const icon = (paths) => raw(`<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`);
const I = {
  bus: icon('<rect x="3" y="4" width="18" height="13" rx="2.5"/><path d="M3 10h18"/><path d="M8 4v6M16 4v6"/><circle cx="7.5" cy="19" r="1.6"/><circle cx="16.5" cy="19" r="1.6"/>'),
  riders: icon('<circle cx="9" cy="8" r="3.2"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 5.2a3.2 3.2 0 0 1 0 6"/><path d="M18 14.5a6 6 0 0 1 3 5.5"/>'),
  map: icon('<path d="M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z"/><path d="M9 4v13.5M15 6.5V20"/>'),
  home: icon('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>'),
  route: icon('<circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h8.5a3.5 3.5 0 0 0 0-7h-9a3.5 3.5 0 0 1 0-7H16"/>'),
  clipboard: icon('<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.8h6V4"/><path d="m9 12.5 2 2 4-4"/>'),
  flag: icon('<path d="M5 21V4"/><path d="M5 4h12l-2.5 4.5L17 13H5"/>'),
  list: icon('<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.2"/><circle cx="4.5" cy="12" r="1.2"/><circle cx="4.5" cy="18" r="1.2"/>'),
  wrench: icon('<path d="M14.5 6.5a4 4 0 0 0 5.2 5.2l-8.9 8.9a2.1 2.1 0 0 1-3-3l8.9-8.9a4 4 0 0 1-2.2-2.2z"/><path d="m14.5 6.5 3-3"/>'),
  clock: icon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  pin: icon('<path d="M12 21s-7-6.1-7-11.2A7 7 0 0 1 19 9.8C19 14.9 12 21 12 21z"/><circle cx="12" cy="10" r="2.5"/>'),
  phone: icon('<path d="M5 3h3.5l2 5-2.6 1.6a11.5 11.5 0 0 0 6.5 6.5L16 13.5l5 2V19a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z"/>'),
  check: icon('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
  alert: icon('<path d="M12 3.5 22 20H2z"/><path d="M12 10v4.5"/><path d="M12 17.5h.01"/>'),
  stop: icon('<circle cx="12" cy="12" r="9"/><path d="m8.5 8.5 7 7m0-7-7 7"/>'),
  back: icon('<path d="m15 18-6-6 6-6"/>'),
  chevron: icon('<path d="m9 6 6 6-6 6"/>'),
  up: icon('<path d="m6 15 6-6 6 6"/>'),
  down: icon('<path d="m6 9 6 6 6-6"/>'),
  medal: icon('<circle cx="12" cy="15" r="6"/><path d="M8.5 10.2 6 3h4l2 4.5L14 3h4l-2.5 7.2"/><path d="m12 12.5.9 1.8 2 .3-1.45 1.4.35 2-1.8-.95-1.8.95.35-2-1.45-1.4 2-.3z"/>'),
  trip: icon('<path d="M12 3v2M12 10v2M12 17v4"/><path d="M6 5h10l3 2.5-3 2.5H6z"/><path d="M18 12H8l-3 2.5L8 17h10z"/>'),
  plus: icon('<path d="M12 5v14M5 12h14"/>'),
  logout: icon('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="m10 8-4 4 4 4"/><path d="M6 12h10"/>'),
  print: icon('<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>'),
  download: icon('<path d="M12 3v12"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4 20h16"/>'),
  calendar: icon('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  box: icon('<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/>'),
  user: icon('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
  book: icon('<path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H19v16H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H19v4H6.5A2.5 2.5 0 0 1 4 20.5z"/><path d="M8 7h7M8 10.5h7"/>'),
  gear: icon('<path d="M4 7h9M17.5 7H20M4 17h2.5M11 17h9"/><circle cx="15" cy="7" r="2.3"/><circle cx="8.5" cy="17" r="2.3"/>'),
};

/* ---------------------------------------------------------------- formatting */

function parseDay(day) { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d); }
function fmtDay(day, long) {
  return parseDay(day).toLocaleDateString(undefined, long
    ? { weekday: 'long', month: 'long', day: 'numeric' }
    : { weekday: 'short', month: 'short', day: 'numeric' });
}
function dayDiff(day) { return Math.round((parseDay(day) - parseDay(state.today)) / 86400000); }
function dayLabel(day) {
  const d = dayDiff(day);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d === -1) return 'Yesterday';
  return fmtDay(day);
}
function routeStatus(day) { const d = dayDiff(day); return d < 0 ? 'past' : d === 0 ? 'today' : 'upcoming'; }
const fmtLongDay = (day) => parseDay(day).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

/* The school calendar (from /api/calendar): { first, last, off: [{ from, to, label }] }. Routes
   run Monday to Friday on every school day. noSchoolReason is '' on a school day, otherwise why
   there's no school ("Weekend", "Thanksgiving break", ...). */
function noSchoolReason(cal, day) {
  const wd = parseDay(day).getDay();
  if (wd === 0 || wd === 6) return 'Weekend';
  if (cal && cal.first && day < cal.first) return 'Before the school year starts';
  if (cal && cal.last && day > cal.last) return 'After the school year ends';
  const off = cal && (cal.off || []).find((o) => day >= o.from && day <= o.to);
  return off ? off.label || 'Day off' : '';
}
// "Sep 8 – Sep 10" or "Nov 26"
function fmtSpan(from, to) {
  const f = (d) => parseDay(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return !to || to === from ? f(from) : `${f(from)} – ${f(to)}`;
}
function fmtTime(hhmm) {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
function fmtWindow(w) {
  if (!w) return '';
  const [a, b] = w.split('-');
  return b ? `${fmtTime(a)} – ${fmtTime(b)}` : fmtTime(a);
}
const fmtClock = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const fmtStamp = (iso) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const fmtMiles = (n) => Number(n || 0).toLocaleString();
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
// 1st, 2nd, 3rd, 4th ... 11th, 12th, 13th ... 21st
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'}`;
// how long until a moment: "in 3 days", "in 5 hours", "in 20 minutes"
function fmtUntil(iso) {
  const min = Math.round((new Date(iso) - Date.now()) / 60000);
  if (min < 1) return 'now';
  if (min < 90) return `in ${plural(min, 'minute')}`;
  const h = Math.round(min / 60);
  return h < 48 ? `in ${plural(h, 'hour')}` : `in ${plural(Math.round(h / 24), 'day')}`;
}
const equipment = (x) => (x.trailer ? `${x.vehicle} / ${x.trailer}` : x.vehicle);
const hasXY = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
const telUrl = (phone) => 'tel:' + String(phone).replace(/[^\d+]/g, '');

// "2021 Blue Bird Vision", or '' when the shop hasn't entered the bus's details
const busLabel = (b) => (b ? [b.year, b.make, b.model].filter(Boolean).join(' ') : '');

// A route line is a route's name without its run: "Route 14 AM" -> "Route 14". Students ride a line.
const lineOf = (name) => String(name || '').replace(/\s+(AM|PM)$/i, '').trim();

function riderFlags(st) {
  return [
    st.needsAdult && html`<span class="chip chip-warn">Adult must meet</span>`,
    st.wheelchair && html`<span class="chip chip-plain">Wheelchair</span>`,
  ];
}

/* One student on a stop. On today's run the driver marks them Rode or Absent. */
function riderRow(st, mark, editable) {
  return html`
    <li class="rider${mark ? ' is-' + mark : ''}" data-student="${st.id}">
      <div class="rider-name">
        <strong>${st.name}</strong>
        ${st.grade ? html`<span class="muted small">Grade ${st.grade}</span>` : ''}
        ${riderFlags(st)}
      </div>
      ${editable ? html`
        <div class="rider-marks" role="group" aria-label="${st.name}">
          <button type="button" class="mark-btn mark-rode" data-mark="rode" aria-pressed="${mark === 'rode' ? 'true' : 'false'}">${I.check}Rode</button>
          <button type="button" class="mark-btn mark-absent" data-mark="absent" aria-pressed="${mark === 'absent' ? 'true' : 'false'}">Absent</button>
        </div>`
        : mark ? html`<span class="chip ${mark === 'rode' ? 'chip-ok' : 'chip-plain'}">${mark === 'rode' ? 'Rode' : 'Absent'}</span>` : ''}
    </li>`;
}

// shop work order statuses, in the order a repair moves through them
const WORK_STATUS = {
  open: { label: 'New', chip: 'chip-today' },
  working: { label: 'In progress', chip: 'chip-upcoming' },
  parts: { label: 'Waiting on parts', chip: 'chip-pickup' },
  done: { label: 'Fixed', chip: 'chip-ok' },
};
const workStatusLabel = (s) => (WORK_STATUS[s] ? WORK_STATUS[s].label : s);

function verdict(p, kind) {
  const okText = kind === 'post' ? 'Ready for the next run' : 'Safe to operate';
  if (!p.safeToOperate) return { tone: 'bad', title: kind === 'post' ? 'Not ready: out of service' : 'Not safe to operate', short: 'Out of service', icon: I.stop };
  if (p.defectCount > 0) return { tone: 'warn', title: `${plural(p.defectCount, 'defect')} noted · ${okText}`, short: plural(p.defectCount, 'defect'), icon: I.alert };
  return { tone: 'ok', title: `No defects · ${okText}`, short: 'No defects', icon: I.check };
}

/* ---------------------------------------------------------------- server calls */

class AuthError extends Error {}

async function api(path, { method = 'GET', body } = {}) {
  const init = { method, credentials: 'same-origin', headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch('/api' + path, init);
  } catch {
    throw new Error('Can’t reach the portal. Check your connection and try again.');
  }
  let data = null;
  try { data = await res.json(); } catch { /* no body */ }

  if (res.status === 401 && path !== '/login') {
    state.user = null;
    if (!location.hash.startsWith('#/login')) {
      state.next = location.hash;
      location.hash = '#/login';
    }
    throw new AuthError('Signed out');
  }
  // The pages update as soon as new files are copied in, but the server only runs new code after a
  // restart. Until then it turns down anything new with 405, so say what to do about it.
  if (res.status === 405) throw new Error('The portal’s server is still running an older version. Restart the portal, then try again.');
  if (!res.ok) throw new Error((data && data.error) || `Something went wrong (${res.status}).`);
  return data;
}

async function loadMe() {
  const me = await api('/me');
  state.user = me;
  state.today = me.today;
}

/* ---------------------------------------------------------------- the portal's own name and logo

   An admin sets both on Settings. They go wherever the portal names itself: the tab bar, the
   sign-in page, the browser tab and its icon, route sheets and downloaded reports. Until one is
   set, the portal uses its own name and the bus icon it ships with. The sign-in page needs them
   before anyone has signed in, so /api/branding asks for no session. */

const BRAND_FALLBACK = { name: 'Driver Portal', logo: '' };
const brandName = () => (state.brand && state.brand.name) || BRAND_FALLBACK.name;
const brandLogo = () => (state.brand && state.brand.logo) || '';

// The logo, or the bus icon the portal ships with. `cls` places it: brand-mark, login-mark.
function brandMark(cls) {
  const logo = brandLogo();
  return logo
    ? html`<img class="${cls} is-logo" src="${logo}" alt="" width="40" height="40">`
    : html`<span class="${cls}">${I.bus}</span>`;
}

async function loadBrand() {
  if (state.brand) return state.brand;
  try {
    const b = await api('/branding');
    state.brand = { name: String(b.name || '').trim() || BRAND_FALLBACK.name, logo: String(b.logo || '') };
  } catch {
    state.brand = { ...BRAND_FALLBACK };   // a portal that can't say its name still works
  }
  applyBrand();
  return state.brand;
}

/* The browser tab: its icon, and the name after the page's own title. */
function applyBrand() {
  const logo = brandLogo();
  const link = document.querySelector('link[rel=icon]');
  if (link) link.href = logo || '/icon.svg';
  const dot = document.title.indexOf(' · ');
  document.title = dot < 0 ? brandName() : `${document.title.slice(0, dot)} · ${brandName()}`;
  // the same logo as JPEG bytes, for the masthead of a downloaded report: made now, so that
  // pressing Download never waits for it, and left undone if the browser won't play along
  state.brandPdf = null;
  if (logo && window.NQPdf) {
    NQPdf.logoBytes(logo).then((im) => { if (brandLogo() === logo) state.brandPdf = im; }).catch(() => { /* reports go out without it */ });
  }
}

/* After Settings saves: everything on screen that carries the name or the logo. */
function refreshBrand(brand) {
  state.brand = { name: brand.name || BRAND_FALLBACK.name, logo: brand.logo || '' };
  applyBrand();
  const shell = document.querySelector('.topbar .brand');
  if (shell) shell.innerHTML = html`${brandMark('brand-mark')}<span class="brand-text">${brandName()}</span>${ROLE_TAG[state.user.role] ? html`<span class="brand-tag">${ROLE_TAG[state.user.role]}</span>` : ''}`.s;
}

async function getChecklist(kind) {
  if (!state.checklists[kind]) state.checklists[kind] = await api(kind === 'post' ? '/checklist?kind=post' : '/checklist');
  return state.checklists[kind];
}

async function signOut() {
  try { await api('/logout', { method: 'POST', body: {} }); } catch { /* signed out either way */ }
  state.user = null;
  state.checklists = {};
  location.hash = '#/login';
}

/* ---------------------------------------------------------------- router */

const PAGES = [
  { re: /^#\/login$/, view: viewLogin, open: true },
  { re: /^#\/$/, view: viewHome, tab: 'home' },
  { re: /^#\/routes$/, view: viewRoutes, tab: 'routes' },
  { re: /^#\/routes\/([\w-]+)$/, view: viewRoute, tab: 'routes' },
  { re: /^#\/bid$/, view: viewBid, tab: 'routes' },
  { re: /^#\/map$/, view: viewMap, tab: 'map' },
  { re: /^#\/pretrip$/, view: viewPretrips, tab: 'pretrip' },
  { re: /^#\/pretrip\/new$/, view: () => viewInspectionForm('pre'), tab: 'pretrip' },
  { re: /^#\/pretrip\/([\w-]+)$/, view: (id) => viewInspection(id, { kind: 'pre' }), tab: 'pretrip' },
  { re: /^#\/posttrip$/, view: viewPosttrips, tab: 'posttrip' },
  { re: /^#\/posttrip\/new$/, view: () => viewInspectionForm('post'), tab: 'posttrip' },
  { re: /^#\/posttrip\/new\/([\w-]+)$/, view: (routeId) => viewInspectionForm('post', routeId), tab: 'posttrip' },
  { re: /^#\/posttrip\/([\w-]+)$/, view: (id) => viewInspection(id, { kind: 'post' }), tab: 'posttrip' },
];

let renderId = 0;
let unmount = null; // cleanup for the page on screen (e.g. stops its map)

function runUnmount() {
  if (unmount) { try { unmount(); } catch { /* ignore */ } }
  unmount = null;
}

async function render() {
  const id = ++renderId;
  const hash = location.hash.length > 1 ? location.hash : '#/';
  let page = null;
  let params = [];
  for (const p of PAGES) {
    const m = hash.match(p.re);
    if (m) { page = p; params = m.slice(1); break; }
  }
  if (!page) { location.replace('#/'); return; }

  // the name and logo come first: the sign-in page wears them too
  if (!state.brand) {
    await loadBrand();
    if (id !== renderId) return;
  }

  if (!state.user) {
    try {
      await loadMe();
    } catch (err) {
      if (!page.open) {
        if (!(err instanceof AuthError)) app.innerHTML = errorBlock(err).s;
        return; // AuthError: api() already sent us to the login page
      }
    }
    if (id !== renderId) return;
  }
  if (page.open && state.user) { location.replace(state.next || '#/'); state.next = null; return; }
  // each role has its own pages: driver pages list no roles, the others say who may open them
  const role = state.user ? state.user.role : null;
  const allowed = page.roles ? page.roles.includes(role) : role === 'driver';
  if (!page.open && !allowed) { location.replace(ROLE_HOME[role] || '#/'); return; }

  if (page.open) {
    const out = await page.view(...params);
    if (id !== renderId) return;
    runUnmount();
    app.innerHTML = out.html.s;
    document.title = `${out.title} · ${brandName()}`;
    if (out.mount) out.mount(app);
    return;
  }

  const main = ensureShell(page.tab);
  main.setAttribute('aria-busy', 'true');
  const slow = setTimeout(() => { if (id === renderId) main.innerHTML = '<p class="loading">Loading…</p>'; }, 200);
  try {
    const out = await page.view(...params);
    if (id !== renderId) return;
    const flash = state.flash;
    state.flash = null;
    runUnmount();
    main.classList.toggle('main-wide', Boolean(out.wide));            // edge to edge (the city map)
    main.classList.toggle('main-xl', out.layout === 'wide');           // wider page (admin tables, editor)
    main.innerHTML = html`${flash ? html`<div class="flash" role="status">${I.check}<span>${flash}</span></div>` : ''}${out.html}`.s;
    document.title = `${out.title} · ${brandName()}`;
    if (out.mount) {
      const cleanup = out.mount(main);
      if (typeof cleanup === 'function') unmount = cleanup;
    }
    window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
  } catch (err) {
    if (err instanceof AuthError || id !== renderId) return;
    runUnmount();
    main.classList.remove('main-wide', 'main-xl');
    main.innerHTML = errorBlock(err).s;
  } finally {
    clearTimeout(slow);
    if (id === renderId) main.removeAttribute('aria-busy');
  }
}

const DRIVER_TABS = [
  ['#/', 'home', 'home', 'Home'],
  ['#/routes', 'routes', 'route', 'Routes'],
  ['#/trips', 'trips', 'trip', 'Trips'],
  ['#/roster', 'roster', 'list', 'Roster'],
  ['#/map', 'map', 'map', 'Map'],
  ['#/pretrip', 'pretrip', 'clipboard', 'Pre-trip', '', 'Pre'],
  ['#/posttrip', 'posttrip', 'flag', 'Post-trip', '', 'Post'],
  ['#/handbook', 'handbook', 'book', 'Handbook', '', 'Book'],   // "Book" on a phone, where eight tabs are tight
];
const ADMIN_TABS = [
  ['#/admin', 'a-home', 'home', 'Overview'],
  ['#/admin/routes', 'a-routes', 'route', 'Routes'],
  ['#/admin/trips', 'a-trips', 'trip', 'Trips'],
  ['#/admin/roster', 'a-roster', 'list', 'Roster'],
  ['#/admin/buses', 'a-buses', 'bus', 'Bus roster'],
  ['#/admin/drivers', 'a-drivers', 'riders', 'People'],
  ['#/admin/inspections', 'a-inspections', 'clipboard', 'Inspections'],
  ['#/shop', 'shop', 'wrench', 'Shop', 'shop-buses'],
];
const SHOP_TABS = [
  ['#/shop', 'shop', 'wrench', 'Work orders'],
  ['#/shop/buses', 'shop-buses', 'bus', 'Buses'],
];
const ROLE_TABS = { driver: DRIVER_TABS, admin: ADMIN_TABS, shop: SHOP_TABS };
const ROLE_HOME = { driver: '#/', admin: '#/admin', shop: '#/shop' };
const ROLE_TAG = { admin: 'Admin', shop: 'Shop' };

function ensureShell(tab) {
  const role = ROLE_TABS[state.user.role] ? state.user.role : 'driver';
  let main = document.getElementById('main');
  if (main && main.dataset.role !== role) main = null;
  if (!main) {
    const tabs = ROLE_TABS[role];
    app.innerHTML = html`
      <header class="topbar">
        <a class="brand" href="${tabs[0][0]}">${brandMark('brand-mark')}<span class="brand-text">${brandName()}</span>${ROLE_TAG[role] ? html`<span class="brand-tag">${ROLE_TAG[role]}</span>` : ''}</a>
        <nav class="tabs" aria-label="Main" data-count="${tabs.length}">
          ${tabs.map(([href, key, ic, label, also, short]) => html`<a href="${href}" data-tab="${key}" data-also="${also || ''}">${I[ic]}<span>${short
            ? html`<span class="tab-long">${label}</span><span class="tab-short">${short}</span>`
            : label}</span></a>`)}
        </nav>
        <div class="who">
          <span class="who-name">${state.user.name}</span>
          <button type="button" class="btn-signout" id="signout">${I.logout}<span>Sign out</span></button>
        </div>
      </header>
      <main id="main" class="main" tabindex="-1" data-role="${role}"></main>`.s;
    document.getElementById('signout').addEventListener('click', signOut);
    main = document.getElementById('main');
    if (role === 'admin') watchTimeOff(); // the count on the Roster tab, and word of a new call-out
  }
  for (const a of app.querySelectorAll('.tabs a')) {
    if (a.dataset.tab === tab || (a.dataset.also && a.dataset.also === tab)) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  return main;
}

function errorBlock(err) {
  return html`
    <div class="empty tone-bad">
      <strong>Couldn’t load this page.</strong>
      <p>${err.message}</p>
      <button type="button" class="btn" data-retry>Try again</button>
    </div>`;
}

/* ---------------------------------------------------------------- login */

async function viewLogin() {
  return {
    title: 'Sign in',
    html: html`
      <div class="login-wrap">
        <div class="login-card">
          ${brandMark('login-mark')}
          <h1>${brandName()}</h1>
          <p class="muted">Sign in to see your bus routes and complete your pre-trip inspection.</p>
          <form id="login-form" novalidate>
            <div class="field">
              <label for="username">Username</label>
              <input id="username" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required>
            </div>
            <div class="field">
              <label for="password">Password</label>
              <div class="pw">
                <input id="password" name="password" type="password" autocomplete="current-password" required>
                <button type="button" class="pw-toggle" aria-pressed="false" aria-controls="password">Show</button>
              </div>
            </div>
            <div class="form-error" role="alert" hidden></div>
            <button class="btn btn-primary btn-lg btn-block" type="submit">Sign in</button>
          </form>
          <p class="muted small center">Trouble signing in? Contact dispatch.</p>
        </div>
      </div>`,
    mount(root) {
      const form = root.querySelector('#login-form');
      const errBox = form.querySelector('.form-error');
      const submit = form.querySelector('button[type=submit]');
      const user = form.querySelector('#username');
      const pass = form.querySelector('#password');
      const toggle = form.querySelector('.pw-toggle');

      toggle.addEventListener('click', () => {
        const show = pass.type === 'password';
        pass.type = show ? 'text' : 'password';
        toggle.textContent = show ? 'Hide' : 'Show';
        toggle.setAttribute('aria-pressed', String(show));
      });
      user.focus();

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        const username = user.value.trim();
        if (!username || !pass.value) {
          errBox.textContent = 'Enter your username and password.';
          errBox.hidden = false;
          (username ? pass : user).focus();
          return;
        }
        submit.disabled = true;
        submit.textContent = 'Signing in…';
        try {
          const me = await api('/login', { method: 'POST', body: { username, password: pass.value } });
          state.user = me;
          state.today = me.today;
          const next = state.next && !state.next.startsWith('#/login') ? state.next : '#/';
          state.next = null;
          location.hash = next;
        } catch (ex) {
          errBox.textContent = ex.message;
          errBox.hidden = false;
          submit.disabled = false;
          submit.textContent = 'Sign in';
          pass.select();
        }
      });
    },
  };
}

/* ---------------------------------------------------------------- home */

function pretripStatusCard(pt) {
  if (!pt) {
    return html`
      <div class="status-card tone-todo">
        <div class="status-icon">${I.alert}</div>
        <div class="status-text">
          <strong>Pre-trip not done yet</strong>
          <span>Inspect your bus before you roll.</span>
        </div>
        <a class="btn btn-primary" href="#/pretrip/new">Start pre-trip</a>
      </div>`;
  }
  const v = verdict(pt);
  return html`
    <a class="status-card tone-${v.tone}" href="#/pretrip/${pt.id}">
      <div class="status-icon">${v.icon}</div>
      <div class="status-text">
        <strong>${v.tone === 'bad' ? 'Pre-trip: vehicle out of service' : 'Pre-trip complete'}</strong>
        <span>${fmtClock(pt.submittedAt)} · ${equipment(pt)} · ${v.short}</span>
      </div>
      ${I.chevron}
    </a>`;
}

// What's different about this one day of a route: the driver is covering it, or a spare bus.
const isCovering = (r) => Boolean(r.usual && r.usual.username && r.username && r.username !== r.usual.username);
const onSpareBus = (r) => Boolean(r.usual && r.usual.vehicle && r.vehicle !== r.usual.vehicle);

// Which lot spot each bus parks in (lot.js): "bus 14" -> "12". Pages that name a driver's bus load
// it first; without it (no lot set up, or it couldn't be read) they just leave the spot out.
let lotSpots = new Map();
function setLotSpots(lot) {
  lotSpots = new Map(lot.rows.flatMap((row) => row.spots.map((bus, i) => [bus.toLowerCase(), lotSpotName(row.first, i)]).filter(([bus]) => bus)));
}
const loadLotSpots = () => api('/lot').then(setLotSpots, () => {});
const lotSpotOf = (bus) => lotSpots.get(String(bus || '').toLowerCase()) || '';

function routeCard(r) {
  const status = routeStatus(r.date);
  return html`
    <a class="card route-card" href="#/routes/${r.id}">
      <div class="route-card-top">
        <span class="chip chip-${status}">${dayLabel(r.date)}</span>
        ${r.run ? html`<span class="chip chip-plain">${r.run}</span>` : ''}
        ${isCovering(r) ? html`<span class="chip chip-pickup">Covering</span>` : ''}
        <span class="muted small">${status === 'today' ? '' : fmtDay(r.date)}</span>
      </div>
      <h3>${r.name}</h3>
      ${r.school ? html`<p class="route-school">${r.run === 'PM' ? 'From' : 'To'} ${r.school}</p>` : ''}
      <div class="meta">
        <span>${I.clock}Report ${fmtTime(r.reportTime)}</span>
        <span>${I.bus}${equipment(r)}${onSpareBus(r) ? ` (instead of ${r.usual.vehicle})` : ''}${lotSpotOf(r.vehicle) ? ` · lot spot ${lotSpotOf(r.vehicle)}` : ''}</span>
        <span>${I.pin}${plural(r.stopCount, 'stop')}${r.riders ? ` · ${plural(r.riders, 'rider')}` : ''}</span>
      </div>
      ${r.dayNote ? html`<p class="day-note">${status === 'today' ? 'Today' : 'This day'}: ${r.dayNote}</p>` : ''}
      <span class="card-go">${I.chevron}</span>
    </a>`;
}

/* The days ahead (or behind) as one line each: the runs that day, or why there's no school.
   Weekends are left out. */
function dayList(days, runs, cal) {
  return html`<ol class="day-list">${days.map((day) => {
    const list = runs.filter((r) => r.date === day);
    const why = noSchoolReason(cal, day);
    return html`
      <li class="day-row ${list.length ? '' : 'is-off'}">
        <span class="day-when">${dayLabel(day) === fmtDay(day) ? fmtDay(day) : html`${dayLabel(day)} <span class="muted small">${fmtDay(day)}</span>`}</span>
        <span class="day-runs">
          ${list.length ? list.map((r) => html`
            <a class="run-pill ${r.changed || r.dayNote ? 'is-changed' : ''}" href="#/routes/${r.id}">
              <strong>${r.name}</strong> <span class="muted">${fmtTime(r.reportTime)}</span>
              ${isCovering(r) ? html`<span class="chip chip-pickup">Covering</span>` : ''}
              ${onSpareBus(r) ? html`<span class="chip chip-pickup">${r.vehicle}</span>` : ''}
              ${r.dayNote ? html`<span class="pill-note">${r.dayNote}</span>` : ''}
            </a>`)
          : html`<span class="muted">${why ? `No school · ${why}` : 'No runs for you'}</span>`}
        </span>
      </li>`;
  })}</ol>`;
}

// The weekdays in the n days after a day (n < 0: the days before it, nearest first).
function weekdaysFrom(day, n) {
  const out = [];
  const d = parseDay(day);
  for (let i = 0; i < Math.abs(n); i++) {
    d.setDate(d.getDate() + Math.sign(n));
    if (d.getDay() !== 0 && d.getDay() !== 6) out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  }
  return out;
}

// The bus lot: the place on the map that buses leave from.
const busLot = (mapData) => mapData.places.find((p) => /bus (lot|depot|yard)|transportation office/i.test(p.name)) || null;

const fmtDist = (metres) => `${(metres / 1609.344).toFixed(1)} mi`;

/* Draws a route along the streets once the road network has loaded (until then the
   stops are joined with straight dashed lines). Returns a function that cancels it. */
function addStreetPath(map, overlay, onDone) {
  let alive = true;
  const pts = overlay ? [overlay.start, ...overlay.stops, overlay.end].filter(Boolean) : [];
  if (pts.length > 1) {
    NQRoads.load().then(() => {
      if (!alive) return;
      const res = NQRoads.route(pts);
      map.setPath(res.path, { refit: true });
      if (onDone) onDone(res);
    }).catch(() => { /* keep the straight lines */ });
  } else if (onDone) {
    onDone({ path: [], metres: 0, routed: false }); // nothing to drive: let the caller say so
  }
  return () => { alive = false; };
}

/* ---------- turn-by-turn directions ---------- */

const dirArrow = (key) => icon(NQDirections.arrow(key));

/* One step of the drive: the arrow, what to do, and how far it runs. */
function dirSteps(steps) {
  return html`${steps.map((s) => html`
    <li class="dir dir-${s.kind}">
      <span class="dir-arrow">${dirArrow(s.key)}</span>
      <span class="dir-cue">${s.text}</span>
      <span class="dir-dist">${s.dist}</span>
    </li>`)}`;
}

/* The empty shell, filled in once the drive has been worked out along the streets. */
function dirBox(id, title) {
  return html`
    <details class="card dirs" id="${id}">
      <summary>${title}<span class="dir-sum muted"></span></summary>
      <ol class="dir-list"><li class="dir-wait muted small">Working out the drive along the streets…</li></ol>
    </details>`;
}

/* Fills a dirBox. Call it once the road network has loaded, i.e. from addStreetPath's
   callback: the legs are cached by then, so the walk through them costs nothing. */
function fillDirections(box, mapData, overlay) {
  if (!box) return;
  const list = box.querySelector('.dir-list');
  const sum = box.querySelector('.dir-sum');
  const { steps, metres, routed, turns } = NQDirections.build(mapData, overlay);
  if (!steps.length) {
    list.innerHTML = html`<li class="dir-wait muted small">These stops aren’t on the map, so there is no drive to describe.</li>`.s;
    if (sum) sum.textContent = '';
    return;
  }
  list.innerHTML = dirSteps(steps).s;
  if (!routed) {
    list.insertAdjacentHTML('beforeend',
      html`<li class="dir-wait muted small">Part of this run has no road on the map, so it is taken in a straight line.</li>`.s);
  }
  if (sum) sum.textContent = `${fmtDist(metres)} · ${plural(turns, 'turn')}`;
}

/* A stop's house number, worded for wherever the stop is named: "House 10", "Houses 6, 10", or a
   whole address as it was typed. Nothing when the stop's name already starts with it, as it does
   for a stop added by its address ("10 Kendall Rd"). */
function stopHouse(s) {
  const h = String(s.house || '').trim();
  if (!h || `${s.name} `.toLowerCase().startsWith(`${h.toLowerCase()} `)) return '';
  if (/^\d+[a-z]?$/i.test(h)) return `House ${h}`;
  return /^\d+[a-z]?(\s*(,|&|and|-|\/)\s*\d+[a-z]?)+$/i.test(h) ? `Houses ${h}` : h;
}
const stopTitle = (s) => [s.name, stopHouse(s)].filter(Boolean).join(' · ');

/* Turns a route from the server into what the map draws. Stops without map
   coordinates are left off the map but keep their place in the list. */
function routeOverlay(r) {
  const lot = hasXY(r.depot) ? { x: r.depot.x, y: r.depot.y, name: r.depot.name, title: `${r.depot.name} · ${NQMap.ror(r.depot.x, r.depot.y)}` } : null;
  const stops = [];
  const index = []; // map stop -> position in r.stops
  (r.stops || []).forEach((s, i) => {
    if (!hasXY(s)) return;
    const n = s.seq || i + 1;
    stops.push({
      x: s.x, y: s.y, label: String(n), name: stopTitle(s),
      kind: s.type === 'School' ? 'school' : 'stop',
      title: `${n}. ${stopTitle(s)}${s.time ? ' · ' + fmtTime(s.time) : ''}`,
    });
    index.push(i);
  });
  return { overlay: { stops, start: r.run === 'PM' ? null : lot, end: r.run === 'PM' ? lot : null }, index };
}

function posttripStatusCard(todays, done) {
  if (!todays.length) return '';
  const left = todays.filter((r) => !done.has(r.id));
  if (!left.length) {
    return html`
      <a class="status-card tone-ok" href="#/posttrip">
        <div class="status-icon">${I.check}</div>
        <div class="status-text"><strong>Post-trips done</strong><span>All ${plural(todays.length, 'run')} checked. Child checks recorded.</span></div>
        ${I.chevron}
      </a>`;
  }
  const next = left[0];
  return html`
    <div class="status-card tone-plain">
      <div class="status-icon">${I.flag}</div>
      <div class="status-text">
        <strong>Post-trip after each run</strong>
        <span>${todays.length - left.length} of ${plural(todays.length, 'run')} checked · next: ${next.name}</span>
      </div>
      <a class="btn" href="#/posttrip/new/${next.id}">Start post-trip</a>
    </div>`;
}

// A red card when a bus the driver needs is out of service (the shop or a driver took it out).
function busOutCards(buses, fleet) {
  const out = fleet.filter((b) => !b.inService && buses.includes(b.bus));
  return out.map((b) => html`
    <div class="status-card tone-bad" role="alert">
      <div class="status-icon">${I.stop}</div>
      <div class="status-text">
        <strong>${b.bus} is out of service</strong>
        <span>${(b.reason || 'The shop has it').replace(/[.!?]?$/, '.')} Check with dispatch for a spare bus.</span>
      </div>
    </div>`);
}

async function viewHome() {
  const [routes, pretrips, posttrips, fleet, cal, bid, trips, book, , off] = await Promise.all([
    api('/routes'), api('/pretrips'), api('/posttrips'), api('/fleet'), api('/calendar'), api('/bid'), api('/trips'), api('/handbook'), loadLotSpots(),
    api('/timeoff').catch(() => null),
  ]);
  const todays = routes.filter((r) => r.date === state.today);
  const next = routes.find((r) => r.date > state.today);
  const noSchool = noSchoolReason(cal, state.today);
  const pt = pretrips.find((p) => p.date === state.today);
  const done = postsByRun(posttrips);
  const buses = [...new Set(todays.map((r) => r.vehicle))];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const firstName = String(state.user.name || '').split(' ')[0];

  return {
    title: 'Home',
    html: html`
      <section class="page-head head-row">
        <div>
          <p class="eyebrow">${fmtDay(state.today, true)}</p>
          <h1>${greeting}, ${firstName}</h1>
        </div>
        <div class="actions home-off">
          <a class="btn btn-small" href="#/callout">${I.phone}Call out</a>
          <a class="btn btn-small" href="#/timeoff">${I.calendar}Time off</a>
        </div>
      </section>
      ${offHomeCards(off)}
      ${busOutCards(buses, fleet)}
      ${pretripStatusCard(pt)}
      ${pt ? posttripStatusCard(todays, done) : ''}
      ${bidCard(bid)}
      ${tripHomeCards(trips)}
      ${handbookHomeCard(book)}
      <h2 class="section-title">Today’s ${todays.length === 1 ? 'route' : 'routes'}</h2>
      ${todays.length
        ? html`<div class="list">${todays.map(routeCard)}</div>`
        : noSchool ? html`<div class="empty">No school today: ${noSchool}.</div>`
        : html`<div class="empty">No route assigned for today. Check with dispatch.</div>`}
      ${next ? html`<h2 class="section-title">Up next</h2>${routeCard(next)}` : ''}`,
  };
}

/* ---------------------------------------------------------------- routes */

// The driver's runs: today's as cards, then the next two weeks and the past week day by day.
// Their routes run every school day, so the lists are mostly the same routes each day.
async function viewRoutes() {
  const [routes, cal, bid] = await Promise.all([api('/routes'), api('/calendar'), api('/bid'), loadLotSpots()]);
  const today = state.today;
  const todays = routes.filter((r) => r.date === today);
  const noSchool = noSchoolReason(cal, today);
  const ahead = weekdaysFrom(today, 14);
  const behind = weekdaysFrom(today, -7).filter((d) => routes.some((r) => r.date === d));
  const lines = [...new Set(routes.filter((r) => !isCovering(r)).map((r) => r.name))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  return {
    title: 'Routes',
    html: html`
      <section class="page-head">
        <h1>Routes</h1>
        <p class="muted">${lines.length
          ? `Your routes run Monday to Friday on every school day: ${lines.join(', ')}. Changes for one day (covering a route, a spare bus, a note) show below.`
          : 'Routes dispatch has assigned to you.'}</p>
      </section>
      ${bidCard(bid)}
      <h2 class="section-title">Today</h2>
      ${todays.length ? html`<div class="list">${todays.map(routeCard)}</div>`
        : html`<div class="empty">${noSchool ? `No school today: ${noSchool}.` : 'No route for you today. Check with dispatch.'}</div>`}
      ${routes.length ? html`
        <h2 class="section-title">Next two weeks</h2>
        ${dayList(ahead, routes, cal)}
        ${behind.length ? html`<h2 class="section-title">Past week</h2>${dayList(behind, routes, cal)}` : ''}`
        : html`<div class="empty">No routes assigned yet. Check with dispatch.</div>`}`,
  };
}

/* ---------------------------------------------------------------- route bid
   Drivers rank the routes they want for the year. When bidding closes, in seniority order each
   driver gets the highest route on their list that's still open; dispatch then awards them.
   A bid's routes are lines: { line, runs: [route summaries], drivers, driverNames }, where a line
   is a route with its other run ("Route 14" is Route 14 AM and Route 14 PM). */

const byLineName = (a, b) => a.line.localeCompare(b.line, undefined, { numeric: true });
const hhmmMinutes = (t) => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null; };

// "Bus 14 · Maranacook Community Middle School · about 2 h 40 min a day"
function lineFacts(l) {
  const buses = [...new Set(l.runs.map((r) => r.vehicle).filter(Boolean))];
  const schools = [...new Set(l.runs.map((r) => r.school).filter(Boolean))];
  let min = 0;
  for (const r of l.runs) {
    const a = hhmmMinutes(r.reportTime);
    const b = hhmmMinutes(r.endTime);
    if (a !== null && b !== null && b > a) min += b - a;
  }
  const time = min ? `about ${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''} a day` : '';
  return [buses.join(', '), schools.join(', '), time].filter(Boolean).join(' · ');
}

// Each run of a line: report time, on the road, stops and riders.
function lineRuns(l) {
  return html`<ul class="line-runs">${l.runs.map((r) => html`
    <li>
      <span class="chip chip-plain">${r.run || 'Run'}</span>
      <span>Report ${fmtTime(r.reportTime) || '—'}${r.departTime && r.endTime ? ` · ${fmtTime(r.departTime)} – ${fmtTime(r.endTime)}` : ''}</span>
      <span class="muted">${plural(r.stopCount, 'stop')} · ${plural(r.riders, 'rider')}${r.estMiles ? ` · ${fmtMiles(r.estMiles)} mi` : ''}</span>
    </li>`)}</ul>`;
}

// when each run of a line reports: "Report 6:30 AM · 2:15 PM"
const lineTimes = (l) => (l && l.runs.length ? `Report ${l.runs.map((r) => fmtTime(r.reportTime) || '—').join(' · ')}` : '');

// Why a line went to who it did: { how: bid|kept|dispatch|none, rank }.
function awardWhy(res) {
  if (!res) return '';
  if (res.how === 'bid') return `${ordinal(res.rank)} choice`;
  if (res.how === 'kept') return 'Stays: no one else won it';
  if (res.how === 'dispatch') return 'Picked by dispatch';
  return 'No bids';
}

// The card on Home and Routes while a bid is going, and for two weeks after its results.
function bidCard(bid) {
  if (!bid || bid.state === 'none') return '';
  let tone = 'tone-plain';
  let title;
  let text;
  let button = '';
  if (bid.state === 'open') {
    const n = bid.picks.length;
    if (!n) tone = 'tone-todo';
    title = `Route bid open: ${bid.title}`;
    text = `Closes ${fmtStamp(bid.closesAt)} (${fmtUntil(bid.closesAt)}) · ${n ? `You ranked ${plural(n, 'route')}` : 'You haven’t bid yet'}`;
    button = html`<span class="btn btn-small ${n ? '' : 'btn-primary'}">${n ? 'Change my bid' : 'Bid now'}</span>`;
  } else if (bid.state === 'closed') {
    title = `Route bid closed: ${bid.title}`;
    text = 'Dispatch is checking the results. They’ll show on the bid page.';
  } else {
    if (!bid.awardedAt || Date.now() - new Date(bid.awardedAt) > 14 * 86400000) return '';
    const mine = bid.results.filter((r) => r.mine);
    if (mine.length) tone = 'tone-ok';
    title = `Route bid results: ${bid.title}`;
    text = mine.length ? `You got ${mine.map((r) => r.line).join(' and ')}.` : 'You didn’t get a route in this bid. Check with dispatch.';
  }
  return html`
    <a class="status-card ${tone} link-card" href="#/bid">
      <div class="status-icon">${I.medal}</div>
      <div class="status-text"><strong>${title}</strong><span>${text}</span></div>
      ${button || I.chevron}
    </a>`;
}

async function viewBid() {
  const bid = await api('/bid');
  const head = (title, lead) => html`
    <a class="back" href="#/routes">${I.back}Routes</a>
    <section class="page-head">
      <p class="eyebrow">Route bid</p>
      <h1>${title}</h1>
      ${lead ? html`<p class="muted">${lead}</p>` : ''}
    </section>`;
  if (bid.state === 'none') {
    return {
      title: 'Route bid',
      html: html`${head('Route bid')}<div class="empty">No route bid is going. Dispatch opens one before the school year, or when a route opens up.</div>`,
    };
  }

  const open = bid.state === 'open';
  const lines = [...bid.lines].sort(byLineName);
  const byName = new Map(lines.map((l) => [l.line, l]));
  const results = new Map((bid.results || []).map((r) => [r.line, r]));
  let saved = bid.picks.filter((p) => byName.has(p));
  let picks = [...saved];
  let pickedAt = bid.pickedAt;
  const same = () => picks.length === saved.length && picks.every((p, i) => p === saved[i]);
  const mineNow = lines.filter((l) => l.mine).map((l) => l.line);

  let lead = 'Each route is its AM and PM runs together.';
  if (open) {
    lead = 'Rank the routes you want, best first. When bidding closes, drivers get their highest choice that’s still open, in seniority order. Each route is its AM and PM runs together.';
    if (mineNow.length) lead += ` ${mineNow.join(' and ')} ${mineNow.length === 1 ? 'is' : 'are'} yours now: you keep ${mineNow.length === 1 ? 'it' : 'them'} if no one else wins ${mineNow.length === 1 ? 'it' : 'them'} and you don’t win another route.`;
  }

  let status;
  if (open) {
    const place = bid.place
      ? `You pick ${ordinal(bid.place)} of ${bid.of} by seniority${bid.seniority ? ` (seniority date ${fmtLongDay(bid.seniority)})` : '. Dispatch hasn’t set your seniority date, so you come after the drivers who have one'}.`
      : '';
    status = html`
      <div class="status-card tone-todo">
        <div class="status-icon">${I.clock}</div>
        <div class="status-text"><strong>Bidding closes ${fmtStamp(bid.closesAt)}</strong><span>${fmtUntil(bid.closesAt).replace(/^./, (c) => c.toUpperCase())}. ${place}</span></div>
      </div>`;
  } else if (bid.state === 'closed') {
    status = html`
      <div class="status-card tone-plain">
        <div class="status-icon">${I.clock}</div>
        <div class="status-text"><strong>Bidding closed ${fmtStamp(bid.closesAt)}</strong><span>Dispatch is checking the results. They’ll show here.</span></div>
      </div>`;
  } else {
    const mine = (bid.results || []).filter((r) => r.mine);
    const why = (r) => (r.how === 'bid' ? `your ${ordinal(r.rank)} choice` : r.how === 'kept' ? 'no one else won it, so it stays yours' : 'given to you by dispatch');
    status = mine.length ? html`
      <div class="status-card tone-ok">
        <div class="status-icon">${I.medal}</div>
        <div class="status-text"><strong>You got ${mine.map((r) => r.line).join(' and ')}</strong><span>${mine.map((r) => `${r.line}: ${why(r)}`).join(' · ')}. It’s on your schedule now.</span></div>
        <a class="btn btn-small" href="#/routes">My routes</a>
      </div>` : html`
      <div class="status-card tone-plain">
        <div class="status-icon">${I.medal}</div>
        <div class="status-text"><strong>You didn’t get a route in this bid</strong><span>Check with dispatch about your runs for the year.</span></div>
      </div>`;
  }

  const picksHtml = () => (picks.length
    ? html`${picks.map((p, i) => {
      const l = byName.get(p);
      return html`
        <li class="pick-row">
          <span class="pick-rank" aria-hidden="true">${i + 1}</span>
          <span class="pick-main"><strong>${p}</strong><span class="muted small">${lineTimes(l)}${l && l.mine ? ' · yours now' : ''}</span></span>
          ${open ? html`<span class="pick-tools">
            <button type="button" class="btn btn-small btn-ghost btn-icon" data-move="-1" data-line="${p}" aria-label="Move ${p} up" ${i === 0 ? raw('disabled') : ''}>${I.up}</button>
            <button type="button" class="btn btn-small btn-ghost btn-icon" data-move="1" data-line="${p}" aria-label="Move ${p} down" ${i === picks.length - 1 ? raw('disabled') : ''}>${I.down}</button>
            <button type="button" class="btn btn-small btn-ghost" data-remove="${p}" aria-label="Remove ${p} from your list">Remove</button>
          </span>` : ''}
        </li>`;
    })}`
    : html`<li class="pick-empty muted">${open ? 'Add routes from the list, best first.' : 'You didn’t bid.'}</li>`);

  const linesHtml = () => html`${lines.map((l) => {
    const at = picks.indexOf(l.line);
    const res = results.get(l.line);
    let act = '';
    if (open) {
      act = at >= 0
        ? html`<span class="chip chip-ok">#${at + 1} on your list</span><button type="button" class="btn btn-small btn-ghost" data-remove="${l.line}" aria-label="Remove ${l.line} from your list">Remove</button>`
        : html`<button type="button" class="btn btn-small" data-add="${l.line}">${I.plus}Add to my list</button>`;
    } else if (at >= 0) {
      act = html`<span class="chip">Your #${at + 1}</span>`;
    }
    return html`
      <article class="card line-card${at >= 0 ? ' is-picked' : ''}">
        <div class="line-head">
          <h3>${l.line}</h3>
          ${l.mine && !res ? html`<span class="chip chip-today">Yours now</span>` : ''}
          ${res ? html`<span class="chip ${res.mine ? 'chip-ok' : ''}">${res.mine ? 'Yours' : `Went to ${res.name || '—'}`}</span>` : ''}
          <span class="line-act">${act}</span>
        </div>
        <p class="muted small line-facts">${lineFacts(l)}</p>
        ${lineRuns(l)}
      </article>`;
  })}`;

  return {
    title: 'Route bid',
    layout: 'wide',
    html: html`
      ${head(bid.title, lead)}
      ${status}
      <div class="bid-layout" id="bid-page">
        <section class="bid-lines" aria-labelledby="bid-lines-title">
          <h2 class="section-title" id="bid-lines-title">${open ? `Routes up for bid (${lines.length})` : 'Routes in this bid'}</h2>
          <div class="list" id="bid-lines">${linesHtml()}</div>
        </section>
        <aside class="card bid-choices" aria-labelledby="bid-picks-title">
          <h2 class="card-title" id="bid-picks-title">Your list</h2>
          <ol class="pick-list" id="bid-picks">${picksHtml()}</ol>
          ${open ? html`
            <p class="muted small" id="bid-status" aria-live="polite"></p>
            <div class="form-error" id="bid-error" role="alert" hidden></div>
            <button type="button" class="btn btn-primary btn-block" id="bid-save">Save my bid</button>` : ''}
        </aside>
      </div>`,
    mount(main) {
      const page = main.querySelector('#bid-page');
      if (!open) return undefined;
      const btn = page.querySelector('#bid-save');
      const err = page.querySelector('#bid-error');

      // redraws both lists, then puts the focus back on the matching control
      const draw = (focus) => {
        page.querySelector('#bid-lines').innerHTML = linesHtml().s;
        page.querySelector('#bid-picks').innerHTML = picksHtml().s;
        page.querySelector('#bid-status').textContent = !same() ? 'Changes not saved yet.'
          : saved.length ? `Saved ${fmtStamp(pickedAt)}.` : 'You haven’t bid yet.';
        btn.disabled = same();
        btn.textContent = saved.length && !picks.length ? 'Take back my bid' : 'Save my bid';
        for (const sel of focus || []) {
          const el = page.querySelector(sel);
          if (el && !el.disabled) { el.focus(); break; }
        }
      };
      const q = (attr, line) => `[${attr}="${CSS.escape(line)}"]`;

      page.addEventListener('click', (e) => {
        const add = e.target.closest('[data-add]');
        const rm = e.target.closest('[data-remove]');
        const mv = e.target.closest('[data-move]');
        if (add) {
          picks.push(add.dataset.add);
          draw([`#bid-lines ${q('data-remove', add.dataset.add)}`]);
        } else if (rm) {
          const line = rm.dataset.remove;
          const fromList = Boolean(rm.closest('#bid-picks'));
          const i = picks.indexOf(line);
          picks = picks.filter((p) => p !== line);
          const next = picks[Math.min(i, picks.length - 1)];
          draw(fromList && next ? [`#bid-picks ${q('data-remove', next)}`] : [`#bid-lines ${q('data-add', line)}`]);
        } else if (mv) {
          const line = mv.dataset.line;
          const i = picks.indexOf(line);
          const j = i + Number(mv.dataset.move);
          if (j < 0 || j >= picks.length) return;
          [picks[i], picks[j]] = [picks[j], picks[i]];
          draw([`#bid-picks ${q('data-line', line)}[data-move="${mv.dataset.move}"]`, `#bid-picks ${q('data-line', line)}[data-move="${-mv.dataset.move}"]`]);
        }
      });

      btn.addEventListener('click', async () => {
        err.hidden = true;
        if (saved.length && !picks.length && !confirm('Take back your bid? You can bid again until bidding closes.')) return;
        btn.disabled = true;
        try {
          const out = await api('/bid', { method: 'PUT', body: { lines: picks } });
          saved = out.picks;
          picks = [...saved];
          pickedAt = out.pickedAt;
          draw();
        } catch (ex) {
          if (ex instanceof AuthError) return;
          err.textContent = ex.message;
          err.hidden = false;
          btn.disabled = false;
        }
      });

      // a link away (a tab, Routes) with changes not saved asks first
      const guard = (e) => {
        const a = e.target.closest && e.target.closest('a[href]');
        if (a && !same() && !confirm('Leave without saving your bid?')) { e.preventDefault(); e.stopPropagation(); }
      };
      document.addEventListener('click', guard, true);
      draw();
      return () => document.removeEventListener('click', guard, true);
    },
  };
}

/* roster (optional): { byStop: Map(stop name -> students), marks: Map(student id -> status), editable } */
function stopItem(s, i, roster) {
  const type = String(s.type || 'Stop');
  const chip = type === 'School' ? 'school' : type === 'Pickup' ? 'pickup' : 'delivery';
  const onRoster = roster && type !== 'School' ? roster.byStop.get(s.name) || [] : [];
  return html`
    <li class="stop${type === 'School' ? ' stop-school' : ''}" data-stop="${i}">
      <div class="stop-num" aria-hidden="true">${s.seq || i + 1}</div>
      <div class="stop-body">
        <div class="stop-head">
          <span class="chip chip-${chip}">${type}</span>
          ${s.time ? html`<span class="stop-window">${I.clock}${fmtTime(s.time)}</span>` : ''}
          ${s.window ? html`<span class="stop-window">${I.clock}${fmtWindow(s.window)}</span>` : ''}
        </div>
        <h3><span class="sr-only">Stop ${s.seq || i + 1}: </span>${s.name}</h3>
        ${stopHouse(s) ? html`<p class="addr">${stopHouse(s)}</p>` : ''}
        ${onRoster.length
          ? html`<ul class="riders">${onRoster.map((st) => riderRow(st, roster.marks.get(st.id), roster.editable))}</ul>`
          : s.riders ? html`<p class="kv-line">${I.riders}${plural(s.riders, 'rider')}</p>` : ''}
        ${s.notes ? html`<p class="note">${s.notes}</p>` : ''}
        <div class="stop-foot">
          ${hasXY(s) ? html`<button type="button" class="btn btn-small" data-show="${i}">${I.map}Show on map</button><span class="muted small mono">${NQMap.ror(s.x, s.y)}</span>` : ''}
          ${s.phone ? html`<a class="btn btn-small" href="${telUrl(s.phone)}">${I.phone}Call ${s.phone}</a>` : ''}
        </div>
      </div>
    </li>`;
}

async function viewRoute(id) {
  const [r, pretrips, posttrips, mapData, rosterData, fleet] = await Promise.all([
    api('/routes/' + encodeURIComponent(id)), api('/pretrips'), api('/posttrips'), NQMap.load(),
    api('/roster/run/' + encodeURIComponent(id)), api('/fleet'), loadLotSpots(),
  ]);
  const bus = fleet.find((b) => b.bus === r.vehicle);
  const post = postsByRun(posttrips).get(r.id);
  const status = routeStatus(r.date);
  const needsPretrip = status === 'today' && !pretrips.some((p) => p.date === state.today);
  const stops = r.stops || [];
  const street = stops.filter((s) => s.type !== 'School');

  // the rider roster for this route line, grouped by stop, with this run's Rode/Absent marks
  const roster = { byStop: new Map(), marks: new Map(rosterData.marks.map((m) => [m.studentId, m.status])), editable: status === 'today' };
  for (const st of rosterData.students) {
    if (!roster.byStop.has(st.stop)) roster.byStop.set(st.stop, []);
    roster.byStop.get(st.stop).push(st);
  }
  const stopNames = new Set(street.map((s) => s.name));
  const elsewhere = rosterData.students.filter((st) => !stopNames.has(st.stop)); // on the line, but not at one of these stops
  const riders = rosterData.students.length || street.reduce((n, s) => n + (Number(s.riders) || 0), 0);
  const countMarks = () => {
    let rode = 0, absent = 0;
    for (const v of roster.marks.values()) { if (v === 'rode') rode++; else if (v === 'absent') absent++; }
    return { rode, absent, open: rosterData.students.length - rode - absent };
  };
  const tally = (c) => `${c.rode} rode · ${c.absent} absent · ${c.open} not marked`;
  const { overlay, index } = routeOverlay(r);
  const finishLabel = r.run === 'PM' ? 'Back at lot' : r.run === 'AM' ? 'Done by' : 'Finish';

  return {
    title: r.name,
    html: html`<div id="route-page">
      <a class="back" href="#/routes">${I.back}Routes</a>
      <section class="page-head">
        <div class="chips">
          <span class="chip chip-${status}">${dayLabel(r.date)}</span>
          ${r.run ? html`<span class="chip chip-plain">${r.run} run</span>` : ''}
          ${isCovering(r) ? html`<span class="chip chip-pickup">Covering this day</span>` : ''}
          <span class="chip chip-plain">${r.routeId || r.id}</span>
        </div>
        <h1>${r.name}</h1>
        <p class="muted">${fmtDay(r.date, true)}${r.school ? ` · ${r.run === 'PM' ? 'from' : 'to'} ${r.school}` : ''}</p>
      </section>
      ${needsPretrip ? html`
        <div class="status-card tone-todo">
          <div class="status-icon">${I.alert}</div>
          <div class="status-text"><strong>Pre-trip required</strong><span>Inspect your bus before leaving the lot.</span></div>
          <a class="btn btn-primary" href="#/pretrip/new">Start pre-trip</a>
        </div>` : ''}
      ${r.dayNote || onSpareBus(r) ? html`
        <section class="callout callout-day">
          <strong>${status === 'today' ? 'For today only' : `For ${fmtDay(r.date)} only`}</strong>
          ${onSpareBus(r) ? html`<p>You’re on ${r.vehicle} instead of the usual ${r.usual.vehicle}.</p>` : ''}
          ${r.dayNote ? html`<p>${r.dayNote}</p>` : ''}
        </section>` : ''}
      <div class="route-map" id="route-map" aria-label="Map of ${r.name}"></div>
      <section class="card facts">
        <div class="fact"><span>Report</span><strong>${fmtTime(r.reportTime)}</strong></div>
        <div class="fact"><span>Depart</span><strong>${fmtTime(r.departTime)}</strong></div>
        <div class="fact"><span>${finishLabel}</span><strong>${fmtTime(r.endTime) || '—'}</strong></div>
        <div class="fact"><span>Bus</span><strong>${r.vehicle}</strong>${busLabel(bus) ? html`<em class="fact-sub">${busLabel(bus)}</em>` : ''}${lotSpotOf(r.vehicle) ? html`<a class="fact-sub" href="#/lot">Lot spot ${lotSpotOf(r.vehicle)}</a>` : ''}</div>
        <div class="fact"><span>Riders</span><strong>${riders} on ${plural(street.length, 'stop')}</strong></div>
        <div class="fact"><span>Distance</span><strong id="route-dist">about ${fmtMiles(r.estMiles)} mi</strong></div>
      </section>
      ${r.notes ? html`<section class="callout"><strong>Dispatch notes</strong><p>${r.notes}</p></section>` : ''}
      ${r.depot ? html`
        <section class="card depot">
          <div>
            <span class="label">${r.run === 'PM' ? 'Finish at' : r.run === 'AM' ? 'Leave from' : 'Start and finish'}</span>
            <strong>${r.depot.name}</strong>
            ${hasXY(r.depot) ? html`<p class="muted small mono">${NQMap.ror(r.depot.x, r.depot.y)}</p>` : ''}
          </div>
          <div class="actions">
            ${hasXY(r.depot) ? html`<button type="button" class="btn btn-small" data-show-lot>${I.map}Show on map</button>` : ''}
            ${r.dispatcher && r.dispatcher.phone ? html`<a class="btn btn-small" href="${telUrl(r.dispatcher.phone)}">${I.phone}${r.dispatcher.name || 'Dispatch'}</a>` : ''}
          </div>
        </section>` : ''}
      ${overlay.stops.length ? dirBox('route-dirs', 'Turn-by-turn directions') : ''}
      <h2 class="section-title">Stops</h2>
      ${rosterData.students.length && status !== 'upcoming' ? html`
        <div class="rider-tally card">
          <div>
            <strong>${rosterData.line} roster: ${plural(rosterData.students.length, 'student')}</strong>
            <span class="muted small">${roster.editable ? `Mark each rider as ${r.run === 'PM' ? 'they get off' : 'they get on'}.` : 'Riders marked on this run.'}</span>
          </div>
          <span class="tally" id="rider-tally">${tally(countMarks())}</span>
        </div>` : ''}
      ${stops.length ? html`<ol class="stops">${stops.map((s, i) => stopItem(s, i, roster))}</ol>` : html`<div class="empty">No stops on this route yet.</div>`}
      ${elsewhere.length ? html`
        <section class="card">
          <h2 class="card-title">Other riders on ${rosterData.line}</h2>
          <p class="muted small">Their stop isn’t on this run.</p>
          <ul class="riders">${elsewhere.map((st) => riderRow(st, roster.marks.get(st.id), roster.editable))}</ul>
        </section>` : ''}
      ${post ? html`
        <h2 class="section-title">End of run</h2>
        <a class="status-card tone-ok" href="#/posttrip/${post.id}">
          <div class="status-icon">${I.check}</div>
          <div class="status-text"><strong>Post-trip done</strong><span>Child check at ${fmtTime(post.childCheckAt)} · ${verdict(post, 'post').short}</span></div>
          ${I.chevron}
        </a>` : status !== 'upcoming' ? html`
        <h2 class="section-title">End of run</h2>
        <div class="status-card tone-plain">
          <div class="status-icon">${I.flag}</div>
          <div class="status-text"><strong>Child check and post-trip</strong><span>Walk to the back of the bus, then finish the post-trip.</span></div>
          <a class="btn btn-primary" href="#/posttrip/new/${r.id}">Start post-trip</a>
        </div>` : ''}
      </div>`,

    mount(main) {
      const page = main.querySelector('#route-page');
      const mapEl = page.querySelector('#route-map');
      const items = [...page.querySelectorAll('.stop')];
      const mark = (pos) => items.forEach((li, j) => li.classList.toggle('is-active', j === pos));
      const map = NQMap.create(mapEl, mapData, {
        route: overlay,
        wheel: 'ctrl',
        onStopClick(i) { mark(index[i]); },
      });
      page.addEventListener('click', async (e) => {
        // Rode / Absent on a rider (tap the same one again to clear it)
        const markBtn = e.target.closest('[data-mark]');
        if (markBtn) {
          const li = markBtn.closest('.rider');
          const studentId = li.dataset.student;
          const next = roster.marks.get(studentId) === markBtn.dataset.mark ? '' : markBtn.dataset.mark;
          markBtn.disabled = true;
          try {
            const res = await api('/roster/run/' + encodeURIComponent(r.id), { method: 'POST', body: { studentId, status: next } });
            roster.marks = new Map(res.marks.map((m) => [m.studentId, m.status]));
            for (const row of page.querySelectorAll(`.rider[data-student="${studentId}"]`)) {
              row.classList.toggle('is-rode', next === 'rode');
              row.classList.toggle('is-absent', next === 'absent');
              for (const b of row.querySelectorAll('[data-mark]')) b.setAttribute('aria-pressed', String(b.dataset.mark === next));
            }
            const t = page.querySelector('#rider-tally');
            if (t) t.textContent = tally(countMarks());
          } catch (ex) {
            if (!(ex instanceof AuthError)) alert(ex.message);
          } finally {
            markBtn.disabled = false;
          }
          return;
        }
        const show = e.target.closest('[data-show]');
        const lot = e.target.closest('[data-show-lot]');
        if (!show && !lot) return;
        mapEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (lot) { map.focusPoint(r.depot.x, r.depot.y); mark(-1); return; }
        const pos = Number(show.dataset.show);
        map.focusStop(index.indexOf(pos));
        mark(pos);
      });
      const stopPath = addStreetPath(map, overlay, (res) => {
        const el = page.querySelector('#route-dist');
        if (el && res.routed) el.textContent = `${fmtDist(res.metres)} by street`;
        fillDirections(page.querySelector('#route-dirs'), mapData, overlay);
      });
      return () => { stopPath(); map.destroy(); };
    },
  };
}

/* ---------------------------------------------------------------- city map */

async function viewMap() {
  const [mapData, routes] = await Promise.all([NQMap.load(), api('/routes')]);
  const todays = routes.filter((r) => r.date === state.today);
  const full = await Promise.all(todays.map((r) => api('/routes/' + encodeURIComponent(r.id))));
  return cityMap(mapData, full, { linkBase: '#/routes/', label: (r) => r.name });
}

/* The whole city map with one of `full` (complete routes) drawn on it. */
function cityMap(mapData, full, opts) {
  const pick = (i) => (full[i] ? routeOverlay(full[i]).overlay : null);
  const picker = full.length > 3
    ? html`<label class="sr-only" for="map-route">Route shown on the map</label>
      <select id="map-route" name="map-route" class="select">
        ${full.map((r, i) => html`<option value="${i}">${opts.label(r)}</option>`)}
        <option value="-1">No route</option>
      </select>`
    : html`<div class="seg seg-pick" role="radiogroup" aria-label="Route shown on the map">
        ${full.map((r, i) => html`<label class="opt"><input type="radio" name="map-route" value="${i}" ${i === 0 ? raw('checked') : ''}><span>${opts.label(r)}</span></label>`)}
        <label class="opt"><input type="radio" name="map-route" value="-1"><span>None</span></label>
      </div>`;

  return {
    title: 'Map',
    wide: true,
    html: html`
      <div class="map-page">
        <div class="map-bar">
          <div>
            <h1>${mapData.name.split(',')[0]}</h1>
            <p class="muted small">${full.length ? opts.lead || 'Today’s route is drawn along the streets.' : opts.empty || 'No route today.'} Drag to move, pinch or scroll to zoom.</p>
          </div>
          ${full.length ? html`
            ${picker}
            <a class="btn btn-small" id="map-open" href="${opts.linkBase}${full[0].id}">Open route${I.chevron}</a>` : ''}
        </div>
        <div class="map-full" id="map-full"></div>
      </div>`,
    mount(main) {
      const page = main.querySelector('.map-page');
      const first = pick(0);
      const map = NQMap.create(page.querySelector('#map-full'), mapData, { route: first });
      let stopPath = addStreetPath(map, first);
      const open = page.querySelector('#map-open');
      page.addEventListener('change', (e) => {
        if (e.target.name !== 'map-route') return;
        const i = Number(e.target.value);
        const overlay = pick(i);
        stopPath();
        map.setRoute(overlay);
        stopPath = addStreetPath(map, overlay);
        if (open) { open.hidden = i < 0; if (i >= 0) open.href = opts.linkBase + full[i].id; }
      });
      return () => { stopPath(); map.destroy(); };
    },
  };
}

/* ---------------------------------------------------------------- pre-trip history */

function pretripRow(p) {
  const v = verdict(p);
  return html`
    <a class="card row-card" href="#/pretrip/${p.id}">
      <div class="row-main">
        <strong>${dayLabel(p.date)} · ${fmtClock(p.submittedAt)}</strong>
        <span class="muted">${equipment(p)} · ${fmtMiles(p.odometer)} mi</span>
      </div>
      <span class="chip chip-${v.tone}">${v.short}</span>
      <span class="card-go">${I.chevron}</span>
    </a>`;
}

async function viewPretrips() {
  const list = await api('/pretrips');
  const doneToday = list.some((p) => p.date === state.today);
  return {
    title: 'Pre-trip',
    html: html`
      <section class="page-head head-row">
        <div>
          <h1>Pre-trip inspections</h1>
          <p class="muted">Your submitted inspections, newest first.</p>
        </div>
        <div class="head-actions">
          ${list.length ? reportBtns('PDF') : ''}
          <a class="btn btn-primary" href="#/pretrip/new">${I.plus}New pre-trip</a>
        </div>
      </section>
      ${doneToday ? '' : pretripStatusCard(null)}
      ${list.length
        ? html`<div class="list">${list.map(pretripRow)}</div>`
        : html`<div class="empty">No inspections submitted yet.</div>`}`,
    mount(main) {
      wireReport(main, () => pdfInspectionList(list, {
        kinds: 'pre', title: 'Pre-trip inspections', who: state.user.name, file: 'pre-trips',
      }));
    },
  };
}

/* ---------------------------------------------------------------- post-trip */

// newest post-trip for each run
function postsByRun(posts) {
  const m = new Map();
  for (const p of posts) if (p.routeId && !m.has(p.routeId)) m.set(p.routeId, p);
  return m;
}

function posttripRow(p) {
  const v = verdict(p, 'post');
  return html`
    <a class="card row-card" href="#/posttrip/${p.id}">
      <div class="row-main">
        <strong>${p.routeName || 'Post-trip'} · ${dayLabel(p.date)} ${fmtClock(p.submittedAt)}</strong>
        <span class="muted">${p.vehicle} · child check ${fmtTime(p.childCheckAt)} · fuel ${fuelLabel(p.fuel)}</span>
      </div>
      <span class="chip chip-${v.tone}">${v.short}</span>
      <span class="card-go">${I.chevron}</span>
    </a>`;
}

/* One line per run today: done (with its child-check time) or a button to start. */
function runChecklistHtml(todays, done) {
  return html`
    <div class="card card-flush run-list">
      ${todays.map((r) => {
        const p = done.get(r.id);
        return html`
          <div class="run-row">
            <div class="row-main">
              <strong>${r.name}</strong>
              <span class="muted small">${r.school ? `${r.run === 'PM' ? 'from' : 'to'} ${r.school} · ` : ''}${r.endTime ? `done by ${fmtTime(r.endTime)}` : r.vehicle}</span>
            </div>
            ${p
              ? html`<a class="chip chip-ok" href="#/posttrip/${p.id}">${I.check}Checked ${fmtTime(p.childCheckAt)}</a>`
              : html`<a class="btn btn-small btn-primary" href="#/posttrip/new/${r.id}">Start post-trip</a>`}
          </div>`;
      })}
    </div>`;
}

async function viewPosttrips() {
  const [routes, list] = await Promise.all([api('/routes'), api('/posttrips')]);
  const todays = routes.filter((r) => r.date === state.today);
  const done = postsByRun(list);
  return {
    title: 'Post-trip',
    html: html`
      <section class="page-head head-row">
        <div>
          <h1>Post-trip inspections</h1>
          <p class="muted">After every run: child check, walk-around, park the bus.</p>
        </div>
        <div class="head-actions">
          ${list.length ? reportBtns('PDF') : ''}
          <a class="btn btn-primary" href="#/posttrip/new">${I.plus}New post-trip</a>
        </div>
      </section>
      ${todays.length ? html`<h2 class="section-title">Today’s runs</h2>${runChecklistHtml(todays, done)}` : ''}
      <h2 class="section-title">History</h2>
      ${list.length
        ? html`<div class="list">${list.map(posttripRow)}</div>`
        : html`<div class="empty">No post-trips submitted yet.</div>`}`,
    mount(main) {
      wireReport(main, () => pdfInspectionList(list, {
        kinds: 'post', title: 'Post-trip inspections', who: state.user.name, file: 'post-trips',
      }));
    },
  };
}

/* ---------------------------------------------------------------- inspection forms (pre-trip and post-trip) */

const INSPECTION = {
  pre: { title: 'Pre-trip inspection', short: 'Pre-trip', list: '#/pretrip', detail: '#/pretrip/', api: '/pretrips' },
  post: { title: 'Post-trip inspection', short: 'Post-trip', list: '#/posttrip', detail: '#/posttrip/', api: '/posttrips' },
};
const FUEL_LEVELS = [['full', 'Full'], ['3/4', '3/4'], ['1/2', '1/2'], ['1/4', '1/4'], ['low', 'Low']];
const fuelLabel = (v) => (FUEL_LEVELS.find(([k]) => k === v) || [v, v || '—'])[1];

// Unfinished answers stay on this device until the form is submitted.
const draftKey = (kind) => `dp-${kind}-draft:${state.user.username}`;
function loadDraft(kind) {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(kind)) || 'null');
    return d && d.date === state.today ? d : null;
  } catch { return null; }
}
function saveDraft(kind, d) { try { localStorage.setItem(draftKey(kind), JSON.stringify(d)); } catch { /* storage full or blocked */ } }
function clearDraft(kind) { try { localStorage.removeItem(draftKey(kind)); } catch { /* ignore */ } }

function readForm(form, checklist) {
  const fd = new FormData(form);
  const get = (k) => String(fd.get(k) || '').trim();
  const items = {};
  for (const s of checklist) for (const it of s.items) items[it.id] = { status: get('item-' + it.id), note: get('note-' + it.id) };
  return {
    date: state.today,
    routeId: get('routeId'),
    vehicle: get('vehicle'),
    trailer: get('trailer'),
    odometer: get('odometer').replace(/[,\s]/g, ''),
    remarks: get('remarks'),
    safe: get('safe'),
    certify: fd.get('certify') === 'on',
    signature: get('signature'),
    childCheck: fd.get('childcheck') === 'on',
    childCheckAt: get('childCheckAt'),
    fuel: get('fuel'),
    lostItems: get('lostItems'),
    items,
  };
}

function itemRow(item, saved) {
  const st = (saved && saved.status) || '';
  const name = 'item-' + item.id;
  const opt = (value, label) => html`
    <label class="opt opt-${value}"><input type="radio" name="${name}" value="${value}" ${st === value ? raw('checked') : ''}><span>${label}</span></label>`;
  return html`
    <li class="item${st === 'defect' ? ' is-defect' : ''}" data-item="${item.id}">
      <div class="item-row">
        <span class="item-label" id="lbl-${item.id}">${item.label}</span>
        <div class="seg" role="radiogroup" aria-labelledby="lbl-${item.id}">
          ${opt('ok', 'OK')}${opt('defect', 'Defect')}${opt('na', 'N/A')}
        </div>
      </div>
      <div class="defect-note">
        <label class="sr-only" for="note-${item.id}">Describe the defect: ${item.label}</label>
        <textarea id="note-${item.id}" name="note-${item.id}" rows="2" maxlength="500" placeholder="What’s wrong? Where is it?">${(saved && saved.note) || ''}</textarea>
      </div>
    </li>`;
}

/* The OK / Defect / N/A sections with the sticky progress bar above them. */
function checklistHtml(checklist, saved) {
  const total = checklist.reduce((n, s) => n + s.items.length, 0);
  return html`
    <div class="progress" aria-live="polite">
      <div class="progress-text">
        <span><strong id="pt-count">0</strong> of ${total} checked<span id="pt-defects"></span></span>
        <span class="progress-error" id="pt-error" role="alert"></span>
      </div>
      <div class="bar"><div class="bar-fill" id="pt-bar"></div></div>
    </div>
    ${checklist.map((s) => html`
      <fieldset class="card section" data-section="${s.id}">
        <div class="section-head">
          <legend>${s.title}</legend>
          <div class="section-actions">
            <button type="button" class="btn btn-small" data-all="ok">${I.check}All OK</button>
            ${s.optional ? html`<button type="button" class="btn btn-small" data-all="na">N/A</button>` : ''}
          </div>
        </div>
        ${s.hint ? html`<p class="muted small hint">${s.hint}</p>` : ''}
        <ul class="items">${s.items.map((it) => itemRow(it, saved[it.id]))}</ul>
      </fieldset>`)}`;
}

function signOffHtml(d, kind) {
  const checked = (cond) => (cond ? raw('checked') : '');
  const post = kind === 'post';
  return html`
    <fieldset class="card">
      <legend>Sign off</legend>
      <div class="field">
        <label for="remarks">Remarks <span class="muted">(optional)</span></label>
        <textarea id="remarks" name="remarks" rows="3" maxlength="1000">${d.remarks || ''}</textarea>
      </div>
      <div class="field" id="safe-field">
        <span class="field-label" id="safe-label">${post ? 'Is the bus ready for its next run?' : 'Is the vehicle safe to operate?'}</span>
        <div class="seg seg-wide" role="radiogroup" aria-labelledby="safe-label">
          <label class="opt opt-ok"><input type="radio" name="safe" value="yes" ${checked(d.safe === 'yes')}><span>${post ? 'Yes, ready' : 'Yes, safe'}</span></label>
          <label class="opt opt-defect"><input type="radio" name="safe" value="no" ${checked(d.safe === 'no')}><span>No, out of service</span></label>
        </div>
      </div>
      <label class="check" id="certify-field">
        <input type="checkbox" name="certify">
        <span>I certify that I inspected this ${post ? 'bus after the run' : 'vehicle'} as marked above and the defects listed are accurate.</span>
      </label>
      <div class="field">
        <label for="signature">Signature: type your full name</label>
        <input id="signature" name="signature" maxlength="80" autocomplete="off" value="${d.signature || ''}">
      </div>
    </fieldset>`;
}

/* Wires up the checklist: progress, "All OK" buttons, defect notes. onUserChange runs after
   each answer (used to save the draft). Returns helpers for validating and showing problems. */
function wireChecklist(form, onUserChange) {
  const total = form.querySelectorAll('.item').length;
  const countEl = form.querySelector('#pt-count');
  const defectsEl = form.querySelector('#pt-defects');
  const bar = form.querySelector('#pt-bar');
  const errEl = form.querySelector('#pt-error');

  const update = (byUser) => {
    errEl.textContent = '';
    let done = 0;
    let defects = 0;
    for (const li of form.querySelectorAll('.item')) {
      const picked = li.querySelector('input[type=radio]:checked');
      const v = picked ? picked.value : '';
      if (v) { done++; li.classList.remove('is-missing'); }
      if (v === 'defect') defects++;
      li.classList.toggle('is-defect', v === 'defect');
    }
    countEl.textContent = done;
    bar.style.width = `${(100 * done) / total}%`;
    bar.classList.toggle('is-done', done === total);
    defectsEl.textContent = defects ? ` · ${plural(defects, 'defect')}` : '';
    defectsEl.className = defects ? 'progress-defects' : '';
    if (byUser && onUserChange) onUserChange();
  };

  form.addEventListener('input', () => update(true));
  form.addEventListener('change', (e) => {
    update(true);
    if (e.target.type === 'radio' && e.target.value === 'defect' && e.target.name.startsWith('item-')) {
      e.target.closest('.item').querySelector('textarea').focus();
    }
  });
  form.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-all]');
    if (!btn) return;
    const value = btn.dataset.all;
    for (const li of btn.closest('.section').querySelectorAll('.item')) {
      const picked = li.querySelector('input:checked');
      if (value === 'ok' && picked && picked.value === 'defect') continue; // keep defects already marked
      li.querySelector(`input[value="${value}"]`).checked = true;
    }
    update(true);
  });
  update(false);

  return {
    showProblem(message, el) {
      errEl.textContent = message;
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const focusable = el.matches('input, textarea, select') ? el : el.querySelector('input, textarea, select');
        if (focusable) setTimeout(() => focusable.focus({ preventScroll: true }), 350);
      }
    },
    // the first unanswered item or defect without a note, as [message, element]
    checkItems(items) {
      const missing = [];
      for (const li of form.querySelectorAll('.item')) {
        if (!items[li.dataset.item].status) { li.classList.add('is-missing'); missing.push(li); }
      }
      if (missing.length) return [`${plural(missing.length, 'item')} still ${missing.length === 1 ? 'needs' : 'need'} an answer.`, missing[0]];
      for (const li of form.querySelectorAll('.item.is-defect')) {
        if (!items[li.dataset.item].note) return ['Describe each defect you marked.', li.querySelector('textarea')];
      }
      return null;
    },
  };
}

const nowHHMM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

/* The pre-trip form (once a day) and the post-trip form (after every run). */
async function viewInspectionForm(kind, routeParam) {
  const K = INSPECTION[kind];
  const post = kind === 'post';
  const [checklist, routes, mine, pretrips, fleet] = await Promise.all([
    getChecklist(kind), api('/routes'), api(K.api), post ? api('/pretrips') : Promise.resolve([]), api('/fleet'),
  ]);
  const todays = routes.filter((r) => r.date === state.today);
  const doneRuns = new Set(mine.map((p) => p.routeId).filter(Boolean));
  let draft = loadDraft(kind);
  if (draft && post && routeParam && draft.routeId !== routeParam) draft = null; // a draft for another run
  const d = draft || { items: {} };

  let route = null;
  if (!post) route = todays[0] || null;
  else {
    const wanted = routeParam || (draft && draft.routeId) || (todays.find((r) => !doneRuns.has(r.id)) || todays[0] || {}).id;
    route = routes.find((r) => r.id === wanted) || null;
  }
  const runs = post ? todays.concat(route && !todays.includes(route) ? [route] : []) : [];
  const earlier = post ? (route ? mine.find((p) => p.routeId === route.id) : null) : mine.find((p) => p.date === state.today);
  const preToday = pretrips.find((p) => p.date === state.today);
  const prefill = (key, fallback) => (draft ? d[key] || '' : fallback || '');
  const checked = (cond) => (cond ? raw('checked') : '');

  return {
    title: post ? 'New post-trip' : 'New pre-trip',
    html: html`
      <a class="back" href="${K.list}">${I.back}${K.short}</a>
      <section class="page-head">
        <h1>${K.title}</h1>
        <p class="muted">${fmtDay(state.today, true)}${route ? ` · ${route.name}` : ''}</p>
      </section>
      ${route && !post ? busOutCards([route.vehicle], fleet) : ''}
      ${earlier && !post ? html`<div class="callout"><strong>You already submitted one today</strong><p>At ${fmtClock(earlier.submittedAt)} for ${equipment(earlier)}. Submit another only if you switched equipment.</p></div>` : ''}
      ${earlier && post ? html`<div class="callout"><strong>This run already has a post-trip</strong><p>Done at ${fmtClock(earlier.submittedAt)}. Submit another only if something changed.</p></div>` : ''}
      ${draft ? html`<div class="callout callout-quiet"><p>Picked up where you left off. Your answers are saved on this device until you submit.</p></div>` : ''}

      <form id="pt-form" class="pt-form" novalidate>
        ${post ? html`
          <fieldset class="card child-check" id="child-field">
            <legend>${I.riders}Child check</legend>
            <p>Before you leave the bus, walk all the way to the back. Check every seat, under the seats and the floor.</p>
            <label class="check check-big">
              <input type="checkbox" name="childcheck">
              <span>I walked to the back of the bus and checked every seat. <strong>No children are on board.</strong></span>
            </label>
            <div class="field field-time">
              <label for="childCheckAt">Time checked</label>
              <input type="time" id="childCheckAt" name="childCheckAt" value="${prefill('childCheckAt', nowHHMM())}">
            </div>
          </fieldset>` : ''}

        <fieldset class="card">
          <legend>${post ? 'Run and bus' : 'Vehicle'}</legend>
          <div class="grid-2">
            ${post ? html`
              <div class="field">
                <label for="routeId">Run</label>
                <select id="routeId" name="routeId" class="select">
                  ${runs.map((r) => html`<option value="${r.id}" ${route && r.id === route.id ? raw('selected') : ''}>${r.name}${r.date !== state.today ? ` (${fmtDay(r.date)})` : ''}${doneRuns.has(r.id) ? ' · done' : ''}</option>`)}
                  <option value="" ${!route ? raw('selected') : ''}>Other: not on my route list</option>
                </select>
              </div>` : ''}
            <div class="field">
              <label for="vehicle">Bus #</label>
              <input id="vehicle" name="vehicle" maxlength="20" autocomplete="off" required value="${prefill('vehicle', route && route.vehicle)}">
            </div>
            <div class="field">
              <label for="odometer">${post ? 'End odometer (miles)' : 'Odometer (miles)'}</label>
              <input id="odometer" name="odometer" inputmode="numeric" maxlength="9" autocomplete="off" required value="${prefill('odometer', '')}">
              ${post && preToday ? html`<span class="muted small">This morning’s pre-trip: ${fmtMiles(preToday.odometer)} mi on ${preToday.vehicle}</span>` : ''}
            </div>
          </div>
          ${post ? html`
            <div class="field" id="fuel-field">
              <span class="field-label" id="fuel-label">Fuel level</span>
              <div class="seg seg-wide seg-pick" role="radiogroup" aria-labelledby="fuel-label">
                ${FUEL_LEVELS.map(([v, label]) => html`<label class="opt"><input type="radio" name="fuel" value="${v}" ${checked(d.fuel === v)}><span>${label}</span></label>`)}
              </div>
            </div>` : ''}
        </fieldset>

        ${checklistHtml(checklist, d.items)}

        ${post ? html`
          <fieldset class="card">
            <legend>Left on the bus</legend>
            <div class="field">
              <label for="lostItems">Anything left behind? <span class="muted">(optional)</span></label>
              <textarea id="lostItems" name="lostItems" rows="2" maxlength="300" placeholder="What it is, which seat, and where you put it">${d.lostItems || ''}</textarea>
            </div>
          </fieldset>` : ''}

        ${signOffHtml(d, kind)}

        <div class="form-actions">
          <button type="button" class="btn btn-ghost" id="pt-clear">Clear form</button>
          <button type="submit" class="btn btn-primary btn-lg">Submit ${K.short.toLowerCase()}</button>
        </div>
      </form>`,

    mount(main) {
      const form = main.querySelector('#pt-form');
      const submit = form.querySelector('button[type=submit]');
      let saveTimer = 0;
      const ui = wireChecklist(form, () => {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => saveDraft(kind, readForm(form, checklist)), 250);
      });

      // picking another run fills in its bus, unless the driver typed a different one
      const runSelect = form.querySelector('#routeId');
      if (runSelect) {
        let lastBus = route ? route.vehicle : '';
        runSelect.addEventListener('change', () => {
          const r = routes.find((x) => x.id === runSelect.value);
          const bus = form.querySelector('#vehicle');
          if (r && (!bus.value || bus.value === lastBus)) bus.value = r.vehicle;
          lastBus = r ? r.vehicle : lastBus;
        });
      }

      const validate = (data) => {
        if (post && !data.childCheck) return ['Do the child check first: walk to the back and check every seat.', form.querySelector('#child-field')];
        if (!data.vehicle) return ['Enter the bus number.', form.querySelector('#vehicle')];
        if (!/^\d{1,7}$/.test(data.odometer)) return ['Enter the odometer reading in whole miles.', form.querySelector('#odometer')];
        if (post && preToday && preToday.vehicle === data.vehicle && Number(data.odometer) < preToday.odometer) {
          return [`The end odometer is lower than this morning’s ${fmtMiles(preToday.odometer)} mi. Check the reading.`, form.querySelector('#odometer')];
        }
        if (post && !data.fuel) return ['Pick the fuel level.', form.querySelector('#fuel-field')];
        const itemProblem = ui.checkItems(data.items);
        if (itemProblem) return itemProblem;
        if (!data.safe) return [post ? 'Answer whether the bus is ready for its next run.' : 'Answer whether the vehicle is safe to operate.', form.querySelector('#safe-field')];
        if (!data.certify) return ['Check the box to certify the inspection.', form.querySelector('#certify-field')];
        if (!data.signature) return ['Type your full name to sign.', form.querySelector('#signature')];
        return null;
      };

      main.querySelector('#pt-clear').addEventListener('click', () => {
        if (!confirm('Clear every answer on this form?')) return;
        clearDraft(kind);
        render();
      });

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const data = readForm(form, checklist);
        const problem = validate(data);
        if (problem) { ui.showProblem(...problem); return; }

        const body = {
          vehicle: data.vehicle,
          trailer: data.trailer,
          odometer: data.odometer,
          items: Object.entries(data.items).map(([id, a]) => ({ id, status: a.status, note: a.status === 'defect' ? a.note : '' })),
          remarks: data.remarks,
          safeToOperate: data.safe === 'yes',
          certify: data.certify,
          signature: data.signature,
          routeId: post ? data.routeId : route ? route.id : '',
        };
        if (post) Object.assign(body, { childCheck: data.childCheck, childCheckAt: data.childCheckAt, fuel: data.fuel, lostItems: data.lostItems });

        submit.disabled = true;
        submit.textContent = 'Submitting…';
        try {
          const saved = await api(K.api, { method: 'POST', body });
          clearTimeout(saveTimer);
          clearDraft(kind);
          state.flash = post
            ? `Post-trip saved. Child check recorded at ${fmtTime(saved.childCheckAt)}.${saved.safeToOperate ? '' : ' Tell dispatch the bus is out of service.'}`
            : saved.safeToOperate ? 'Pre-trip submitted. Drive safe!' : 'Pre-trip submitted. Let dispatch know the vehicle is out of service.';
          location.hash = K.detail + saved.id;
        } catch (ex) {
          if (ex instanceof AuthError) return; // answers stay saved; you'll come back here after signing in
          ui.showProblem(ex.message);
          submit.disabled = false;
          submit.textContent = `Submit ${K.short.toLowerCase()}`;
        }
      });
    },
  };
}

/* ---------------------------------------------------------------- inspection detail */

/* scope: 'driver' (their own), 'admin' or 'shop' (anyone's). */
async function viewInspection(id, opts = {}) {
  const scope = opts.scope || 'driver';
  const admin = scope === 'admin';
  const kind = opts.kind === 'post' ? 'post' : 'pre';
  const K = INSPECTION[kind];
  const post = kind === 'post';
  const apiBase = scope === 'driver' ? '' : '/' + scope;
  const [p, orders] = await Promise.all([
    api(apiBase + K.api + '/' + encodeURIComponent(id)),
    scope === 'driver' ? Promise.resolve([]) : api('/shop/workorders'),
  ]);
  const items = p.items || [];
  const defects = items.filter((i) => i.status === 'defect');
  const v = verdict({ ...p, defectCount: defects.length }, kind);
  const routeHref = scope === 'shop' ? '' : (admin ? '#/admin/routes/' : '#/routes/') + p.routeId;
  // the shop's work order for each defect (one may cover several reports of the same problem)
  const orderFor = (d) => orders.find((o) => o.itemId === d.id
    && ((o.source && o.source.id === p.id) || (o.log || []).some((e) => e.ref === p.id)));
  const backHref = scope === 'shop' ? '#/shop' : admin ? '#/admin/inspections' : K.list;
  const backLabel = scope === 'shop' ? 'Work orders' : admin ? 'Inspections' : K.short;
  const groups = [];
  for (const it of items) {
    let g = groups[groups.length - 1];
    if (!g || g.title !== it.section) { g = { title: it.section, items: [] }; groups.push(g); }
    g.items.push(it);
  }
  const statusPill = (s) => (s === 'defect'
    ? html`<span class="chip chip-bad">Defect</span>`
    : s === 'na' ? html`<span class="chip chip-plain">N/A</span>` : html`<span class="chip chip-ok">OK</span>`);

  return {
    title: `${K.short} ${p.id}`,
    html: html`
      <a class="back" href="${backHref}">${I.back}${backLabel}</a>
      <section class="page-head head-row">
        <div>
          <h1>${K.title}</h1>
          <p class="muted">${post && p.routeName ? `${p.routeName} · ` : ''}${fmtStamp(p.submittedAt)} · ${p.id}</p>
        </div>
        ${reportBtns()}
      </section>

      ${post ? html`<div class="verdict tone-ok child-done">${I.riders}<strong>Child check done at ${fmtTime(p.childCheckAt)}. No children on board.</strong></div>` : ''}
      <div class="verdict tone-${v.tone}">${v.icon}<strong>${v.title}</strong></div>

      <section class="card facts">
        <div class="fact"><span>Driver</span><strong>${p.driverName}</strong></div>
        <div class="fact"><span>Bus</span><strong>${p.vehicle}</strong></div>
        ${p.trailer ? html`<div class="fact"><span>Trailer</span><strong>${p.trailer}</strong></div>` : ''}
        <div class="fact"><span>${post ? 'End odometer' : 'Odometer'}</span><strong>${fmtMiles(p.odometer)} mi</strong></div>
        ${post ? html`<div class="fact"><span>Fuel</span><strong>${fuelLabel(p.fuel)}</strong></div>` : ''}
        <div class="fact"><span>${post ? 'Run' : 'Route'}</span><strong>${!p.routeId ? '—' : routeHref ? html`<a href="${routeHref}">${(post && p.routeName) || p.routeId}</a>` : (post && p.routeName) || p.routeId}</strong></div>
        <div class="fact"><span>Signed</span><strong>${p.signature}</strong></div>
      </section>

      ${post && p.lostItems ? html`<section class="callout"><strong>Left on the bus</strong><p>${p.lostItems}</p></section>` : ''}

      ${defects.length ? html`
        <section class="card">
          <h2 class="card-title">Defects</h2>
          <ul class="defect-list">
            ${defects.map((d) => {
              const o = orderFor(d);
              return html`<li><strong>${d.label}</strong><span class="muted small">${d.section}</span><p>${d.note}</p>
                ${o ? html`<a class="chip ${WORK_STATUS[o.status] ? WORK_STATUS[o.status].chip : 'chip-plain'} wo-chip" href="#/shop/orders/${o.id}">${I.wrench}${o.id} · ${workStatusLabel(o.status)}</a>` : ''}</li>`;
            })}
          </ul>
        </section>` : ''}

      ${p.remarks ? html`<section class="callout"><strong>Remarks</strong><p>${p.remarks}</p></section>` : ''}

      <details class="card all-items">
        <summary>All inspection items (${items.length})</summary>
        ${groups.map((g) => html`
          <h3 class="group-title">${g.title}</h3>
          <ul class="result-list">
            ${g.items.map((it) => html`<li><span>${it.label}</span>${statusPill(it.status)}</li>`)}
          </ul>`)}
      </details>

      <p class="muted small certify-line">${I.check}Certified by ${p.signature} on ${fmtStamp(p.submittedAt)}.</p>`,
    mount(main) {
      wireReport(main, () => pdfInspection(p, { kind, orders }));
    },
  };
}

/* ---------------------------------------------------------------- start */

app.addEventListener('click', (e) => { if (e.target.closest('[data-retry]')) render(); });
window.addEventListener('beforeprint', () => { for (const d of document.querySelectorAll('details')) d.open = true; });
window.addEventListener('hashchange', render);
// admin.js adds its pages after this file loads, so start once every script is in
document.addEventListener('DOMContentLoaded', render);
