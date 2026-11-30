// Text PDF engine: real, selectable and searchable text (not page images), Arabic and English.
// pdf-lib draws the pages, fontkit shapes Arabic (joining forms, lam-alef), and the small bidi
// implementation below (a subset of the Unicode Bidirectional Algorithm: weak types, bracket pairs,
// neutrals, isolates, reordering) puts mixed Arabic / Latin / number runs in visual order.
// Loaded on demand. Works in the browser (window.TextPdf) and in Node (module.exports) for tests.
(function (root, factory) {
  const m = factory();
  if (typeof module === "object" && module.exports) module.exports = m; else root.TextPdf = m;
})(typeof self !== "undefined" ? self : this, () => {
"use strict";
const AR = /[֐-ࣿיִ-﷿ﹰ-ﻼ]/;
const AR_DIGIT = /[٠-٩۰-۹]/;
const MIRROR = { "(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{", "<": ">", ">": "<", "«": "»", "»": "«" };
const OPEN = { "(": ")", "[": "]", "{": "}" };
const LRI = "⁦", RLI = "⁧", FSI = "⁨", PDI = "⁩";
const ltr = (s) => LRI + s + PDI; // keep a phone number, plate, amount… left-to-right inside Arabic text

function cls(ch) {
  if (/[0-9]/.test(ch) || AR_DIGIT.test(ch)) return "EN";
  if (/\p{M}/u.test(ch)) return "NSM";
  if (ch === "،") return "CS"; // Arabic comma
  if (AR.test(ch)) return "R";
  if (ch === "+" || ch === "-") return "ES";
  if (",.:/".includes(ch)) return "CS";
  if ("%$€£¥#°٪".includes(ch)) return "ET";
  if (/\p{L}/u.test(ch)) return "L";
  return "N";
}
// strong direction of a resolved type for neutral resolution (numbers count as R)
const strongOf = (t) => (t === "L" ? "L" : t === "R" || t === "EN" ? "R" : null);

// Visual runs of one line. Returns [{ text, rtl }] left to right; an rtl run is given in logical order when it
// contains Arabic (the shaper reverses it) and already reversed otherwise. Brackets in rtl runs are mirrored.
// idx = logical position, used to write runs to the PDF in reading order (copy/search) at their visual x.
function bidiRuns(text, rtl) {
  const units = [];
  const chars = Array.from(String(text));
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === LRI || ch === RLI || ch === FSI) {
      let j = i + 1, depth = 1, inner = "";
      for (; j < chars.length; j++) { if ([LRI, RLI, FSI].includes(chars[j])) depth++; if (chars[j] === PDI && !--depth) break; inner += chars[j]; }
      units.push({ iso: inner, isoRtl: ch === RLI }); i = j; continue;
    }
    if (ch === PDI || ch === "‎" || ch === "‏") continue;
    units.push({ ch });
  }
  const n = units.length, e = rtl ? "R" : "L", o = rtl ? "L" : "R";
  const T = units.map((u) => (u.iso !== undefined ? "N" : cls(u.ch)));
  for (let i = 0; i < n; i++) if (T[i] === "NSM") T[i] = i ? T[i - 1] : "N";
  for (let i = 1; i < n - 1; i++) if ((T[i] === "ES" || T[i] === "CS") && T[i - 1] === "EN" && T[i + 1] === "EN") T[i] = "EN"; // W4
  for (let pass = 0; pass < 2; pass++) // W5 (both directions)
    for (let k = 0; k < n; k++) { const i = pass ? n - 1 - k : k, j = pass ? i + 1 : i - 1; if (T[i] === "ET" && j >= 0 && j < n && T[j] === "EN") T[i] = "EN"; }
  for (let i = 0; i < n; i++) if (["ES", "CS", "ET"].includes(T[i])) T[i] = "N"; // W6
  let last = e; for (let i = 0; i < n; i++) { if (T[i] === "L" || T[i] === "R") last = T[i]; else if (T[i] === "EN" && last === "L") T[i] = "L"; } // W7
  // N0: paired brackets
  const stack = [], pairs = [];
  for (let i = 0; i < n; i++) {
    const c = units[i].ch; if (c === undefined || T[i] !== "N") continue;
    if (OPEN[c]) stack.push(i);
    else if (Object.values(OPEN).includes(c)) { for (let k = stack.length - 1; k >= 0; k--) if (OPEN[units[stack[k]].ch] === c) { pairs.push([stack[k], i]); stack.length = k; break; } }
  }
  pairs.sort((a, b) => a[0] - b[0]);
  for (const [a, b] of pairs) {
    let hasE = false, hasO = false;
    for (let i = a + 1; i < b; i++) { const s = strongOf(T[i]); if (s === e) hasE = true; else if (s === o) hasO = true; }
    let dir = null;
    if (hasE) dir = e;
    else if (hasO) { let prev = e; for (let i = a - 1; i >= 0; i--) { const s = strongOf(T[i]); if (s) { prev = s; break; } } dir = prev === o ? o : e; }
    if (dir) T[a] = T[b] = dir;
  }
  // N1/N2: neutral sequences
  for (let i = 0; i < n;) {
    if (T[i] !== "N") { i++; continue; }
    let j = i; while (j < n && T[j] === "N") j++;
    let before = e; for (let k = i - 1; k >= 0; k--) { const s = strongOf(T[k]); if (s) { before = s; break; } }
    let after = e; for (let k = j; k < n; k++) { const s = strongOf(T[k]); if (s) { after = s; break; } }
    const d = before === after ? before : e;
    for (let k = i; k < j; k++) T[k] = d;
    i = j;
  }
  const lvl = T.map((t) => (rtl ? (t === "R" ? 1 : 2) : t === "L" ? 0 : t === "R" ? 1 : 2));
  // runs of equal level; an isolate is always its own run
  const runs = [];
  for (let i = 0; i < n; i++) {
    const u = units[i], r = runs[runs.length - 1];
    if (u.iso === undefined && r && r.iso === undefined && r.level === lvl[i]) r.text += u.ch;
    else runs.push(u.iso !== undefined ? { iso: u.iso, isoRtl: u.isoRtl, level: lvl[i], pos: i } : { text: u.ch, level: lvl[i], pos: i });
  }
  // L2: reverse from the highest level down to the lowest odd level
  const max = Math.max(0, ...runs.map((r) => r.level));
  for (let k = max; k >= 1; k--) {
    for (let i = 0; i < runs.length;) {
      if (runs[i].level < k) { i++; continue; }
      let j = i; while (j < runs.length && runs[j].level >= k) j++;
      const seg = runs.slice(i, j).reverse(); runs.splice(i, j - i, ...seg); i = j;
    }
  }
  const out = [];
  for (const r of runs) {
    if (r.iso !== undefined) { out.push(...bidiRuns(r.iso, !!r.isoRtl).map((p) => ({ ...p, idx: r.pos + p.idx / 1e4 }))); continue; }
    if (r.level % 2) {
      const m = Array.from(r.text).map((c) => MIRROR[c] || c);
      out.push({ text: AR.test(r.text) ? m.join("") : m.reverse().join(""), rtl: true, idx: r.pos });
    } else out.push({ text: r.text, rtl: false, idx: r.pos });
  }
  return out.filter((p) => p.text);
}

const stripControls = (s) => String(s).replace(/[⁦-⁩‎‏]/g, "");
// Greedy word wrap on logical text; measure(str) gives its width. Keeps explicit line breaks.
function wrap(text, maxW, measure) {
  const lines = [];
  for (const para of String(text ?? "").split(/\r?\n/)) {
    const words = para.split(/ +/).filter((w, i, a) => w || a.length === 1);
    let cur = "";
    for (let w of words) {
      const cand = cur ? cur + " " + w : w;
      if (measure(cand) <= maxW || !cur && measure(w) <= maxW) { cur = cand; continue; }
      if (cur) lines.push(cur);
      cur = "";
      while (measure(w) > maxW) { // a single word wider than the line: break it
        const cs = Array.from(w); let k = 1;
        while (k < cs.length && measure(cs.slice(0, k + 1).join("")) <= maxW) k++;
        lines.push(cs.slice(0, k).join("")); w = cs.slice(k).join("");
      }
      cur = w;
    }
    lines.push(cur);
  }
  return lines;
}

const REPL = { "→": "–", "←": "–", "✓": "+", "✗": "×", "✔": "+", "✘": "×", "−": "-", "\t": " " };
function sanitizer(fk) {
  return (s) => Array.from(String(s ?? "")).map((c) => {
    if (/[⁦-⁩]/.test(c)) return c;
    if (REPL[c] !== undefined && !fk.hasGlyphForCodePoint(c.codePointAt(0))) return REPL[c];
    if (c === "\n" || c === " ") return c;
    if (/[\u0000-\u001F\u007F-\u009F​-‏﻿]/.test(c)) return "";
    return fk.hasGlyphForCodePoint(c.codePointAt(0)) ? c : "";
  }).join("");
}

// Text extractors read right-to-left text in visual order and reverse it, which would turn the
// Unicode of a lam-alef ligature glyph ("لا") into "ال". Store multi-character Arabic glyph mappings
// in visual order so that extraction and search give the logical text back.
function rtlLigatures(pdfFont) {
  const fk = pdfFont && pdfFont.embedder && pdfFont.embedder.font;
  if (!fk || fk.__rtlLig) return;
  const layout = fk.layout.bind(fk);
  fk.layout = (...a) => {
    const run = layout(...a);
    for (const g of run.glyphs) if (!g.__rtlLig && g.codePoints && g.codePoints.length > 1 && AR.test(String.fromCodePoint(g.codePoints[0]))) { g.codePoints = g.codePoints.slice().reverse(); g.__rtlLig = true; }
    return run;
  };
  fk.__rtlLig = true;
}

/**
 * Render a document model to PDF bytes.
 * model: { lang: "ar"|"en", title, author, subject, footer, pageLabel: "Page {n} / {total}", blocks: [...] }
 *   blocks: { t: "header", start: [{text,size,bold}], end: [{text,size,bold}], logo: imageKey }
 *           { t: "h", text } · { t: "sub", text } · { t: "p", text, size, muted } · { t: "kv", rows: [[label, value, {bold}]] }
 *           { t: "sigs", items: [{ label, image, name, sub }] } · { t: "gap", h } · { t: "keep", h }
 * env: { PDFLib, fontkit, fonts: { regular, bold } (TTF bytes), images: { key: { bytes, type: "png"|"jpg" } } }
 */
async function render(model, env) {
  const { PDFDocument, rgb } = env.PDFLib;
  const doc = await PDFDocument.create();
  doc.registerFontkit(env.fontkit);
  // ccmp off: keeps dotted letters as single glyphs (no mark positioning needed, exact text mapping);
  // optional ligatures off; the required lam-alef ligature stays (see rtlLigatures).
  const opt = { subset: true, features: { ccmp: false, liga: false, dlig: false, clig: false } };
  const F = { r: await doc.embedFont(env.fonts.regular, opt), b: await doc.embedFont(env.fonts.bold, opt) };
  rtlLigatures(F.r); rtlLigatures(F.b);
  const clean = sanitizer(env.fontkit.create(env.fonts.regular));
  const rtl = model.lang === "ar";
  const W = 595.28, H = 841.89, M = 40, CW = W - 2 * M, BOTTOM = M + 18;
  const INK = rgb(0.11, 0.12, 0.15), MUTED = rgb(0.42, 0.45, 0.5), RULE = rgb(0.8, 0.82, 0.86), SHADE = rgb(0.95, 0.96, 0.97);
  const pages = []; let page, y;
  const newPage = () => { page = doc.addPage([W, H]); pages.push(page); y = H - M; };
  const ensure = (h) => { if (y - h < BOTTOM) newPage(); };
  const font = (bold) => (bold ? F.b : F.r);
  const width = (s, size, bold) => font(bold).widthOfTextAtSize(stripControls(s), size);
  const embedded = {};
  const image = async (key) => {
    if (!key || !env.images || !env.images[key]) return null;
    if (!(key in embedded)) {
      const im = env.images[key];
      try { embedded[key] = im.type === "png" ? await doc.embedPng(im.bytes) : await doc.embedJpg(im.bytes); } catch (e) { embedded[key] = null; }
    }
    return embedded[key];
  };
  // one line of text in the box [x0, x0 + w]; align "start" | "end" | "center" (start = right in Arabic)
  const line = (s, x0, w, yy, size, bold, align = "start", color = INK) => {
    const f = font(bold), pieces = bidiRuns(s, rtl);
    const tot = pieces.reduce((a, p) => a + f.widthOfTextAtSize(p.text, size), 0);
    let x = align === "center" ? x0 + (w - tot) / 2 : (rtl ? align !== "end" : align === "end") ? x0 + w - tot : x0;
    const placed = pieces.map((p) => { const at = x; x += f.widthOfTextAtSize(p.text, size); return { ...p, x: at }; });
    for (const p of placed.sort((a, b) => a.idx - b.idx)) page.drawText(p.text, { x: p.x, y: yy, size, font: f, color });
  };
  const lines = (s, w, size, bold) => wrap(clean(s), w, (t) => width(t, size, bold));
  const hr = (yy, color = RULE, th = 0.7) => page.drawLine({ start: { x: M, y: yy }, end: { x: M + CW, y: yy }, thickness: th, color });

  newPage();
  for (const b of model.blocks) {
    if (b.t === "gap") { y -= b.h || 8; continue; }
    if (b.t === "keep") { ensure(b.h || 0); continue; } // keep what follows together (e.g. agreement line + signatures)
    if (b.t === "header") {
      const sw = CW * 0.6, ew = CW * 0.4 - 8;
      const sx = rtl ? M + CW - sw : M, ex = rtl ? M : M + CW - ew;
      let ys = y, ye = y;
      const logo = await image(b.logo);
      if (logo) {
        const sc = Math.min(110 / logo.width, 46 / logo.height);
        const lw = logo.width * sc, lh = logo.height * sc;
        page.drawImage(logo, { x: rtl ? sx + sw - lw : sx, y: ys - lh, width: lw, height: lh }); ys -= lh + 6;
      }
      for (const l of b.start || []) for (const t of lines(l.text, sw, l.size || 9, l.bold)) { ys -= (l.size || 9) * 1.4; line(t, sx, sw, ys, l.size || 9, l.bold, "start", l.muted ? MUTED : INK); }
      for (const l of b.end || []) for (const t of lines(l.text, ew, l.size || 9, l.bold)) { ye -= (l.size || 9) * 1.4; line(t, ex, ew, ye, l.size || 9, l.bold, "end", l.muted ? MUTED : INK); }
      y = Math.min(ys, ye) - 8; hr(y, INK, 1.2); y -= 4;
      continue;
    }
    if (b.t === "h") { ensure(44); y -= 20; line(clean(b.text), M, CW, y, 12, true); y -= 6; hr(y, INK, 0.9); y -= 2; continue; }
    if (b.t === "sub") { ensure(34); y -= 15; line(clean(b.text), M, CW, y, 10, true); y -= 3; continue; }
    if (b.t === "p") {
      const size = b.size || 9, lh = size * 1.5;
      for (const t of lines(b.text, CW, size, b.bold)) { ensure(lh); y -= lh; line(t, M, CW, y, size, b.bold, b.align || "start", b.muted ? MUTED : INK); }
      y -= 2; continue;
    }
    if (b.t === "kv") {
      const lw = CW * 0.33, vw = CW - lw, size = 9, lh = 13, pad = 4;
      for (const [k, v, o = {}] of b.rows) {
        const kl = lines(k, lw - 2 * pad - 2, size, true), vl = lines(v, vw - 2 * pad - 2, size, !!o.bold);
        const rh = Math.max(kl.length, vl.length) * lh + 2 * pad - 2;
        ensure(rh);
        const top = y, bot = y - rh, kx = rtl ? M + vw : M, vx = rtl ? M : M + lw;
        page.drawRectangle({ x: kx, y: bot, width: lw, height: rh, color: SHADE });
        page.drawRectangle({ x: M, y: bot, width: CW, height: rh, borderColor: RULE, borderWidth: 0.6 });
        page.drawLine({ start: { x: M + (rtl ? vw : lw), y: top }, end: { x: M + (rtl ? vw : lw), y: bot }, thickness: 0.6, color: RULE });
        kl.forEach((t, i) => line(t, kx + pad, lw - 2 * pad, top - pad - 9.5 - i * lh, size, true));
        vl.forEach((t, i) => line(t, vx + pad, vw - 2 * pad, top - pad - 9.5 - i * lh, size, !!o.bold));
        y = bot;
      }
      continue;
    }
    if (b.t === "sigs") {
      ensure(120); y -= 14;
      const cols = b.items.length || 1, gap = 24, cw = (CW - gap * (cols - 1)) / cols, top = y;
      for (let i = 0; i < cols; i++) {
        const it = b.items[i], x = rtl ? M + CW - (i + 1) * cw - i * gap : M + i * (cw + gap);
        let yy = top - 11; line(clean(it.label), x, cw, yy, 9, true);
        const im = await image(it.image);
        if (im) { const sc = Math.min(150 / im.width, 54 / im.height); const iw = im.width * sc, ih = im.height * sc; page.drawImage(im, { x: rtl ? x + cw - iw : x, y: yy - 6 - ih, width: iw, height: ih }); }
        yy -= 66; page.drawLine({ start: { x, y: yy }, end: { x: x + cw, y: yy }, thickness: 0.7, color: MUTED });
        if (it.name) { yy -= 12; line(clean(it.name), x, cw, yy, 9, false); }
        if (it.sub) { yy -= 11; line(clean(it.sub), x, cw, yy, 8, false, "start", MUTED); }
      }
      y = top - 104; continue;
    }
  }
  const total = pages.length;
  pages.forEach((p, i) => {
    page = p;
    const label = clean((model.pageLabel || "{n} / {total}").replace("{n}", i + 1).replace("{total}", total));
    const foot = model.footer ? clean(model.footer) + "  ·  " + label : label;
    page.drawLine({ start: { x: M, y: M + 6 }, end: { x: M + CW, y: M + 6 }, thickness: 0.5, color: RULE });
    line(foot, M, CW, M - 6, 7.5, false, "center", MUTED);
  });
  doc.setTitle(clean(stripControls(model.title || "")), { showInWindowTitleBar: true });
  if (model.author) doc.setAuthor(stripControls(model.author));
  if (model.subject) doc.setSubject(stripControls(model.subject));
  doc.setLanguage(rtl ? "ar" : "en");
  doc.setCreator("Easy Rental"); doc.setProducer("Easy Rental (pdf-lib)");
  doc.setCreationDate(new Date()); doc.setModificationDate(new Date());
  return doc.save();
}

return { bidiRuns, wrap, render, ltr, sanitizer, stripControls };
});
