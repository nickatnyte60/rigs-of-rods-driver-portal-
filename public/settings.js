'use strict';

/*
  Portal settings: what this portal calls itself.

    #/admin/settings    the name and the logo, for admins

  The name goes wherever the portal names itself - the tab bar, the sign-in page, the browser
  tab, route sheets and downloaded reports. The logo goes beside it, and becomes the icon on the
  browser tab. Both are the school's, not ours: a district with three portals can tell them apart.

  Whatever an admin picks - a PNG, a JPEG, a photo from a phone - is drawn onto a canvas here and
  sent as one small square PNG. So only one kind of image is ever stored, it is never bigger than
  it needs to be, and nothing the picked file carried with it (an EXIF location, a colour profile,
  a second frame) goes with it. The server keeps it as a data: URL in data\branding.json.

  The page also names the build the server is running, so you can tell whether a server has the
  files you copied onto it. The server answers that itself: the pages change as soon as they are
  copied, but the server keeps running its old code until it restarts, and only it knows which.
*/

const LOGO_STEPS = [256, 192, 144, 96];   // sizes in pixels, tried in turn until one fits
const LOGO_MAX = 140000;      // characters of data: URL the server will take

/* A file the admin picked, as a square-ish PNG data URL. Throws a sentence a person can read. */
async function logoFromFile(file) {
  if (!file) throw new Error('Pick an image file.');
  if (!/^image\//.test(file.type)) throw new Error('That isn’t an image. Pick a PNG, JPEG, GIF or SVG file.');
  if (file.size > 8 * 1024 * 1024) throw new Error('That image is over 8 MB. Pick a smaller one.');
  // read as a data: URL, not a blob: one — the portal's Content-Security-Policy allows images
  // from itself and from data:, and nothing else
  const url = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('That file couldn’t be read. Try another.'));
    r.readAsDataURL(file);
  });
  const img = await new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('That image couldn’t be opened. Try a PNG or JPEG.'));
    i.src = url;
  });
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) throw new Error('That image has no size the browser can read.');
  for (const box of LOGO_STEPS) {
    const out = drawLogo(img, w, h, box);
    if (out.length <= LOGO_MAX) return out;
  }
  throw new Error('That image won’t fit, even made small. Try a simpler logo.');
}

// The image at its own shape, no bigger than box x box, on a transparent canvas.
function drawLogo(img, w, h, box) {
  const scale = Math.min(1, box / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));
  const c = document.createElement('canvas');
  c.width = cw;
  c.height = ch;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, cw, ch);
  return c.toDataURL('image/png');
}

// To the second, unlike fmtStamp: a restart that is due can be a minute's difference, and two
// times that read the same would make the line below look wrong.
const fmtExact = (iso) => new Date(iso).toLocaleString(undefined,
  { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' });

const brandPreviewMark = (logo) => (logo
  ? html`<img class="brand-mark is-logo" src="${logo}" alt="" width="40" height="40">`
  : html`<span class="brand-mark">${I.bus}</span>`);

async function viewAdminSettings() {
  const saved = await api('/admin/branding');
  // Only the server knows which copy of the files it is running. A server too old to have this
  // endpoint answers 404, which is itself the answer, so a failure here is not an error.
  const ver = await api('/admin/version').catch(() => null);
  let name = saved.name || '';
  let logo = saved.logo || '';

  return {
    title: 'Settings',
    html: html`
      <a class="back" href="#/admin/drivers">${I.back}People</a>
      <section class="page-head">
        <h1>Portal settings</h1>
        <p class="muted">What this portal calls itself. Everyone sees it, on the sign-in page as well.</p>
      </section>

      <form id="brand-form" class="card" novalidate>
        <div class="field">
          <label for="b-name">Name</label>
          <input id="b-name" maxlength="60" value="${name}" placeholder="Driver Portal" autocomplete="off">
          <span class="muted small">Your district or company: “Bartlett Schools Transportation”. Leave it empty for Driver Portal.</span>
        </div>

        <div class="field">
          <span class="field-label">Logo</span>
          <div class="logo-pick">
            <div class="logo-box" id="b-box">${brandPreviewMark(logo)}</div>
            <div class="logo-acts">
              <label class="btn" for="b-file">${I.plus}Choose an image</label>
              <input id="b-file" type="file" accept="image/*" class="sr-only">
              <button type="button" class="btn btn-ghost" id="b-clear" ${logo ? '' : raw('hidden')}>Remove logo</button>
              <span class="muted small">A square PNG with a transparent background looks best. Anything else is cut down to size here.</span>
            </div>
          </div>
          <div class="drop" id="b-drop">Or drop an image here</div>
        </div>

        <h2 class="card-title">How it looks</h2>
        <div class="brand-demo">
          <div class="demo-bar"><span class="brand" id="b-bar"></span></div>
          <div class="demo-login" id="b-login"></div>
        </div>

        <div class="form-error" id="b-error" role="alert" hidden></div>
        <div class="form-actions">
          <span class="muted small">${saved.updatedAt ? `Last changed by ${saved.updatedBy || 'an admin'} · ${fmtStamp(saved.updatedAt)}` : 'Not changed yet.'}</span>
          <button type="submit" class="btn btn-primary btn-lg">Save</button>
        </div>
      </form>

      <section class="card">
        <h2 class="card-title">This portal</h2>
        ${ver ? html`
          <dl class="kv about-kv">
            <div><dt>Build</dt><dd class="mono">${ver.build}</dd></div>
            <div><dt>Running since</dt><dd>${ver.startedAt ? fmtExact(ver.startedAt) : '—'}</dd></div>
            <div><dt>Files last changed</dt><dd>${ver.filesAt ? fmtExact(ver.filesAt) : '—'}</dd></div>
          </dl>
          ${ver.restartDue ? html`
            <p class="callout callout-warn about-note">
              <strong>This server needs a restart.</strong>
              <span>Its files are newer than the portal that’s running, so the new ones haven’t taken effect.
              On the server, in an administrator PowerShell: <span class="mono">Stop-ScheduledTask 'Driver Portal'</span>
              then <span class="mono">Start-ScheduledTask 'Driver Portal'</span>.</span>
            </p>` : ''}
          <p class="muted small about-note">Compare the build with the one you copied over. If they don’t match, the new files aren’t on this server yet.</p>
        ` : html`
          <p class="callout callout-warn">
            <strong>This server is running a build from before it could say which one.</strong>
            <span>Copy the new files over and restart the portal, then this line will name the build.</span>
          </p>`}
      </section>`,

    mount(main) {
      const form = main.querySelector('#brand-form');
      const $ = (sel) => form.querySelector(sel);
      const errBox = $('#b-error');
      const fail = (msg) => { errBox.textContent = msg; errBox.hidden = false; };

      // the box, the tab bar and the sign-in card, as they will look once this is saved
      const paint = () => {
        const shown = name.trim() || 'Driver Portal';
        $('#b-box').innerHTML = brandPreviewMark(logo).s;
        $('#b-bar').innerHTML = html`${brandPreviewMark(logo)}<span class="brand-text">${shown}</span><span class="brand-tag">Admin</span>`.s;
        $('#b-login').innerHTML = html`
          ${logo ? html`<img class="login-mark is-logo" src="${logo}" alt="" width="54" height="54">` : html`<div class="login-mark">${I.bus}</div>`}
          <strong>${shown}</strong>
          <span class="muted small">Sign in to see your bus routes.</span>`.s;
        $('#b-clear').hidden = !logo;
      };
      paint();

      $('#b-name').addEventListener('input', (e) => { name = e.target.value; paint(); });

      const take = async (file) => {
        errBox.hidden = true;
        try {
          logo = await logoFromFile(file);
          paint();
        } catch (ex) { fail(ex.message); }
      };
      $('#b-file').addEventListener('change', (e) => { if (e.target.files[0]) take(e.target.files[0]); });
      $('#b-clear').addEventListener('click', () => { logo = ''; $('#b-file').value = ''; paint(); });

      const drop = $('#b-drop');
      const over = (on) => (e) => { e.preventDefault(); drop.classList.toggle('is-over', on); };
      drop.addEventListener('dragover', over(true));
      drop.addEventListener('dragleave', over(false));
      drop.addEventListener('drop', (e) => {
        over(false)(e);
        const file = e.dataTransfer && e.dataTransfer.files[0];
        if (file) take(file);
      });

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        const btn = form.querySelector('button[type=submit]');
        btn.disabled = true;
        try {
          const brand = await api('/admin/branding', { method: 'PUT', body: { name: name.trim(), logo } });
          refreshBrand(brand);
          state.flash = `Saved. This portal is ${brand.name} now.`;
          render();
        } catch (ex) {
          if (!(ex instanceof AuthError)) fail(ex.message);
          btn.disabled = false;
        }
      });
    },
  };
}

PAGES.push(
  { re: /^#\/admin\/settings$/, view: viewAdminSettings, tab: 'a-drivers', roles: ['admin'] },
);
