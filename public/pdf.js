'use strict';

/*
  A small PDF writer, so the portal can hand someone a file and not just a print dialog.

  There is no library here and nothing to install: the portal is static files served by
  server.ps1, and its Content-Security-Policy allows only its own scripts. So this writes
  the PDF itself — a few hundred lines, text and rules only, in the three fonts every
  reader already has (Helvetica, Helvetica-Bold, Courier). That is all a pre-trip, a work
  order or a list of them needs.

  Usage:
    const d = NQPdf.doc({ title: 'Pre-trip PR-240911-01', foot: 'Driver Portal' });
    d.title('Pre-trip inspection', 'Maria Rivera · Bus 14');
    d.facts([['Driver', 'Maria Rivera'], ['Bus', 'Bus 14']]);
    d.h2('Defects');
    d.para('Left mirror cracked.');
    d.table({ cols: [{ label: 'Date', w: 90 }, { label: 'Bus', w: 70 }], rows: [['11 Dec', 'Bus 14']] });
    d.save('pretrip-PR-240911-01.pdf');

  Lengths are PostScript points: 72 to the inch, so a Letter page is 612 x 792.
*/

window.NQPdf = (() => {
  const PAGE = { w: 612, h: 792 };
  const MARGIN = 48;
  const LINE = 1.35;          // line height, as a multiple of the type size
  const RULE = '0.85';        // the grey of a hairline between rows
  const LOGO_H = 30;          // how tall the logo stands in a report's masthead

  /* A colour is '0.4' (grey) or '0.9 0.95 0.9' (red green blue), 0 to 1. */
  const fill = (c) => `${c} ${String(c).trim().split(/\s+/).length === 3 ? 'rg' : 'g'}`;
  const stroke = (c) => `${c} ${String(c).trim().split(/\s+/).length === 3 ? 'RG' : 'G'}`;

  /* ---------- text ---------- */

  // The fonts are asked for in WinAnsi, which is Latin-1 apart from 0x80-0x9f. The portal
  // writes real punctuation ("don't", 7:05–7:20, a · between facts), so those are mapped.
  const HIGH = new Map([[0x20ac, 0x80], [0x201a, 0x82], [0x192, 0x83], [0x201e, 0x84], [0x2026, 0x85],
    [0x2020, 0x86], [0x2021, 0x87], [0x2c6, 0x88], [0x2030, 0x89], [0x160, 0x8a], [0x2039, 0x8b],
    [0x152, 0x8c], [0x17d, 0x8e], [0x2018, 0x91], [0x2019, 0x92], [0x201c, 0x93], [0x201d, 0x94],
    [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97], [0x2dc, 0x98], [0x2122, 0x99], [0x161, 0x9a],
    [0x203a, 0x9b], [0x153, 0x9c], [0x17e, 0x9e], [0x178, 0x9f]]);

  function winansi(s) {
    let out = '';
    for (const ch of String(s == null ? '' : s)) {
      const c = ch.codePointAt(0);
      if (c === 9) { out += ' '; continue; }
      if (c < 32) continue;
      if (c < 127) { out += ch; continue; }
      const high = HIGH.get(c);
      if (high) { out += String.fromCharCode(high); continue; }
      out += c >= 160 && c <= 255 ? String.fromCharCode(c) : '?';
    }
    return out;
  }

  const W_REG = ('278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 '
    + '556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 '
    + '722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 '
    + '278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584').split(' ').map(Number);
  const W_BOLD = ('278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 '
    + '556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 '
    + '722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 '
    + '333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584').split(' ').map(Number);

  // Every accented letter is as wide as the letter it is built on, which is near enough here.
  function charWidth(code, bold) {
    if (code >= 32 && code <= 126) return (bold ? W_BOLD : W_REG)[code - 32];
    if (code === 0xa0) return bold ? 278 : 278;
    if (code === 0xb7) return bold ? 278 : 278;   // ·
    if (code === 0x97) return 1000;               // em dash
    if (code === 0x96) return bold ? 556 : 556;   // en dash
    if (code === 0x85) return 1000;               // ellipsis
    if (code >= 0x91 && code <= 0x94) return bold ? 278 : 222; // curly quotes
    if (code >= 0xc0) return bold ? 611 : 556;
    return bold ? 611 : 556;
  }

  /* The width of a string, in points. `font` is 'r' (Helvetica), 'b' (Helvetica-Bold) or
     'm' (Courier, which is 600 wide whatever the character). */
  function textWidth(s, font, size) {
    const t = winansi(s);
    if (font === 'm') return (t.length * 600 * size) / 1000;
    const bold = font === 'b';
    let w = 0;
    for (let i = 0; i < t.length; i++) w += charWidth(t.charCodeAt(i), bold);
    return (w * size) / 1000;
  }

  // Breaks a string into lines that fit `max` points, at spaces where it can.
  function wrap(s, font, size, max) {
    const out = [];
    for (const para of String(s == null ? '' : s).split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (line && textWidth(next, font, size) > max) { out.push(line); line = word; }
        else line = next;
      }
      out.push(line);
    }
    return out.length ? out : [''];
  }

  // One line, cut with an ellipsis if it will not fit: for a table cell.
  function clip(s, font, size, max) {
    let t = winansi(s).replace(/\s+/g, ' ').trim();
    if (textWidth(t, font, size) <= max) return t;
    while (t && textWidth(`${t}…`, font, size) > max) t = t.slice(0, -1);
    return `${t.trim()}…`;
  }

  /* ---------- the document ---------- */

  const FONT = { r: 'F1', b: 'F2', m: 'F3' };
  const esc = (s) => winansi(s).replace(/[\\()]/g, (c) => `\\${c}`);
  const num = (n) => (Math.round(n * 100) / 100).toString();

  function doc(opts = {}) {
    const logo = opts.logo && opts.logo.data ? opts.logo : null;   // from NQPdf.logoBytes()
    const margin = Number.isFinite(opts.margin) ? opts.margin : MARGIN;
    const left = margin, right = PAGE.w - margin, width = right - left;
    const foot = opts.foot || '';
    const pages = [];
    let ops = null, y = 0;

    const page = () => { ops = []; pages.push(ops); y = PAGE.h - margin; };
    page();

    /* Does `h` points of space remain? If not, start a page. Pass keep: false where a
       block may be split across pages instead. */
    function need(h) {
      if (y - h >= margin + (foot ? 22 : 0)) return false;
      page();
      return true;
    }

    function put(x, yy, s, font, size, grey) {
      const t = esc(s);
      if (!t) return;
      ops.push(`BT ${grey ? `${fill(grey)} ` : ''}/${FONT[font]} ${num(size)} Tf 1 0 0 1 ${num(x)} ${num(yy)} Tm (${t}) Tj ET${grey ? ' 0 g' : ''}`);
    }

    const api = {
      get y() { return y; },
      set y(v) { y = v; },
      left, right, width, margin,
      pageCount: () => pages.length,

      newPage() { page(); return api; },
      space(h) { y -= h; return api; },

      /* A line of type. `at` is a distance in from the left; `align` 'right' or 'centre'
         measures from `to` (or the right margin). */
      line(s, { font = 'r', size = 10, grey = '', at = 0, align = '', to = right, gap = null } = {}) {
        const size_ = size;
        let x = left + at;
        if (align === 'right') x = to - textWidth(s, font, size_);
        else if (align === 'centre') x = left + at + (to - left - at - textWidth(s, font, size_)) / 2;
        need(size_ * LINE);
        y -= size_ * LINE;
        put(x, y, s, font, size_, grey);
        if (gap) y -= gap;
        return api;
      },

      /* Wrapped body text. */
      para(s, { font = 'r', size = 10, grey = '', at = 0, to = right, gap = 4 } = {}) {
        for (const l of wrap(s, font, size, to - left - at)) {
          need(size * LINE);
          y -= size * LINE;
          put(left + at, y, l, font, size, grey);
        }
        y -= gap;
        return api;
      },

      rule({ grey = RULE, gap = 6, at = 0, to = right } = {}) {
        need(gap + 2);
        y -= gap;
        ops.push(`${stroke(grey)} 0.6 w ${num(left + at)} ${num(y)} m ${num(to)} ${num(y)} l S 0 G`);
        y -= gap;
        return api;
      },

      /* A filled band, drawn behind the next `h` points: used for a verdict strip. */
      band(h, grey = '0.94') {
        need(h);
        ops.push(`${fill(grey)} ${num(left)} ${num(y - h)} ${num(width)} ${num(h)} re f 0 g`);
        return api;
      },

      /* The report's masthead: what it is, one line saying whose and when, and the portal's
         logo off to the right, where a letterhead would have it. */
      title(main, sub) {
        const top = y;
        const room = logo ? LOGO_H * (logo.w / logo.h) + 14 : 0;
        api.line(clip(main, 'b', 17, width - room), { font: 'b', size: 17 });
        if (sub) api.line(clip(sub, 'r', 10, width - room), { size: 10, grey: '0.35' });
        if (logo) {
          const w = LOGO_H * (logo.w / logo.h);
          ops.push(`q ${num(w)} 0 0 ${num(LOGO_H)} ${num(right - w)} ${num(top - LOGO_H - 2)} cm /Im1 Do Q`);
          if (y > top - LOGO_H - 6) y = top - LOGO_H - 6;
        }
        api.rule({ grey: '0.5', gap: 7 });
        return api;
      },

      h2(s) {
        api.space(5);
        need(26);
        api.line(s, { font: 'b', size: 11.5 });
        api.space(1);
        return api;
      },

      /* Label-and-value pairs in columns, the way the portal shows them on screen. */
      facts(pairs, cols = 3) {
        const list = pairs.filter(Boolean);
        const w = width / cols;
        for (let i = 0; i < list.length; i += cols) {
          const row = list.slice(i, i + cols);
          need(28);
          y -= 11;
          row.forEach(([label], c) => put(left + c * w, y, label.toUpperCase(), 'r', 7.5, '0.45'));
          y -= 12;
          row.forEach(([, value], c) => put(left + c * w, y, clip(String(value == null ? '' : value), 'b', 10.5, w - 8), 'b', 10.5));
          y -= 6;
        }
        return api;
      },

      /* A table with a heading row that comes back at the top of each page.
         cols: [{ label, w, align, font }]; rows: arrays of strings, or
         { cells, note } to hang a wrapped second line under a row. */
      table({ cols, rows, size = 9.5 }) {
        const total = cols.reduce((n, c) => n + c.w, 0);
        const scale = total > width ? width / total : 1;
        const xs = [];
        let x = left;
        for (const c of cols) { xs.push(x); x += c.w * scale; }
        const cw = (i) => cols[i].w * scale - 8;

        const head = () => {
          need(22);
          y -= 13;
          cols.forEach((c, i) => {
            const t = c.label.toUpperCase();
            const w = cw(i);
            const px = c.align === 'right' ? xs[i] + w - textWidth(t, 'r', 7.5) : xs[i];
            put(px, y, t, 'r', 7.5, '0.45');
          });
          y -= 5;
          ops.push(`0.35 G 0.7 w ${num(left)} ${num(y)} m ${num(right)} ${num(y)} l S 0 G`);
        };
        head();

        for (const raw of rows) {
          const row = Array.isArray(raw) ? { cells: raw } : raw;
          const note = row.note ? wrap(row.note, 'r', size - 0.5, width - 12) : [];
          const h = size * LINE + note.length * (size - 0.5) * LINE + 7;
          if (need(h)) head();
          y -= size * LINE;
          row.cells.forEach((cell, i) => {
            const c = cols[i] || {};
            const font = row.strong && i === (row.strongCol == null ? 0 : row.strongCol) ? 'b' : c.font || 'r';
            const t = clip(String(cell == null ? '' : cell), font, size, cw(i));
            const px = c.align === 'right' ? xs[i] + cw(i) - textWidth(t, font, size) : xs[i];
            put(px, y, t, font, size, c.grey || '');
          });
          for (const l of note) {
            y -= (size - 0.5) * LINE;
            put(left + 10, y, l, 'r', size - 0.5, '0.35');
          }
          y -= 4;
          ops.push(`${stroke(RULE)} 0.5 w ${num(left)} ${num(y)} m ${num(right)} ${num(y)} l S 0 G`);
          y -= 3;
        }
        return api;
      },

      /* Everything written, as a PDF file. */
      bytes() {
        const stamp = foot ? `${foot}` : '';
        const content = pages.map((p, i) => {
          const body = p.slice();
          if (stamp || pages.length > 1) {
            const t = esc(stamp);
            const n = esc(`Page ${i + 1} of ${pages.length}`);
            body.push(`BT 0.45 g /F1 8 Tf 1 0 0 1 ${num(left)} ${num(margin - 14)} Tm (${t}) Tj ET 0 g`);
            body.push(`BT 0.45 g /F1 8 Tf 1 0 0 1 ${num(right - textWidth(`Page ${i + 1} of ${pages.length}`, 'r', 8))} ${num(margin - 14)} Tm (${n}) Tj ET 0 g`);
          }
          return body.join('\n');
        });
        return build(content, opts.title || 'Report', logo, opts.maker);
      },

      blob() { return new Blob([api.bytes()], { type: 'application/pdf' }); },

      save(name) {
        const url = URL.createObjectURL(api.blob());
        const a = document.createElement('a');
        a.href = url;
        a.download = name.endsWith('.pdf') ? name : `${name}.pdf`;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        return api;
      },
    };
    return api;
  }

  /* ---------- the file itself ---------- */

  function build(contents, title, logo, maker) {
    const objs = [];                       // 1-based; objs[i] is the body of object i + 1
    const add = (s) => { objs.push(s); return objs.length; };

    const pageIds = contents.map(() => 0);
    const fonts = [
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>',
    ].map(add);
    const catalogId = add('');             // 4: filled in below
    const pagesId = add('');               // 5
    // The logo rides along as a JPEG, which a PDF takes as it is: no decoding, no compressing.
    const logoId = logo ? add(`<< /Type /XObject /Subtype /Image /Width ${logo.w} /Height ${logo.h} `
      + `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logo.data.length} >>\n`
      + `stream\n${logo.data}\nendstream`) : 0;
    contents.forEach((body, i) => {
      const streamId = add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
      pageIds[i] = add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] `
        + `/Resources << /Font << /F1 ${fonts[0]} 0 R /F2 ${fonts[1]} 0 R /F3 ${fonts[2]} 0 R >>`
        + `${logoId ? ` /XObject << /Im1 ${logoId} 0 R >>` : ''} >> `
        + `/Contents ${streamId} 0 R >>`);
    });
    const infoId = add(`<< /Title (${esc(title)}) /Producer (${esc(maker || 'Driver Portal')}) >>`);
    objs[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objs[pagesId - 1] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((n) => `${n} 0 R`).join(' ')}] >>`;

    let out = '%PDF-1.4\n%âãÏÓ\n';
    const at = [];
    objs.forEach((body, i) => {
      at.push(out.length);
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (const off of at) out += `${String(off).padStart(10, '0')} 00000 n \n`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\n`
      + `startxref\n${xref}\n%%EOF\n`;

    const u8 = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) u8[i] = out.charCodeAt(i) & 0xff;
    return u8;
  }

  /* A picture the page can load (the portal's logo) as the JPEG bytes a PDF holds directly:
     { data, w, h }. JPEG carries no transparency, so it is laid on white first. */
  async function logoBytes(src, box = 192) {
    const img = await new Promise((ok, no) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => no(new Error('that logo could not be read'));
      i.src = src;
    });
    const w0 = img.naturalWidth || img.width;
    const h0 = img.naturalHeight || img.height;
    if (!w0 || !h0) throw new Error('that logo has no size');
    const k = Math.min(1, box / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * k));
    const h = Math.max(1, Math.round(h0 * k));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    const url = c.toDataURL('image/jpeg', 0.92);
    return { data: atob(url.slice(url.indexOf(',') + 1)), w, h };
  }

  return { doc, logoBytes, textWidth, wrap, clip, PAGE, MARGIN };
})();
