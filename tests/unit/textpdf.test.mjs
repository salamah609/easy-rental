// Text PDF engine: bidi ordering, wrapping, and a real render whose text is extracted again with pdf.js
// (proves the PDF holds selectable/searchable text in both languages, not images).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const TP = require("../../js/textpdf.js");
const root = new URL("../../", import.meta.url).pathname;

const AR = /[؀-ۿ]/;
// what the eye sees left to right (the shaper reverses Arabic runs, simulate that)
const visual = (runs) => runs.map((r) => (r.rtl && AR.test(r.text) ? Array.from(r.text).reverse().join("") : r.text)).join("");

test("bidi: Arabic with numbers, isolates, brackets, mixed paragraphs", () => {
  assert.equal(visual(TP.bidiRuns("رقم 15 يوم", true)), "موي 15 مقر");
  assert.equal(visual(TP.bidiRuns("Total: 1,250.00 $", false)), "Total: 1,250.00 $");
  assert.equal(visual(TP.bidiRuns("المبلغ: " + TP.ltr("$ 1,250.00"), true)), "$ 1,250.00 :غلبملا");
  assert.equal(visual(TP.bidiRuns("Customer: محمد علي (VIP)", false)), "Customer: يلع دمحم (VIP)");
  assert.equal(visual(TP.bidiRuns("(ملاحظة)", true)), "(ةظحالم)", "brackets are mirrored in right-to-left text");
  assert.equal(visual(TP.bidiRuns("30/11/2026 10:30", true)), "10:30 30/11/2026", "plain UBA order");
  assert.equal(visual(TP.bidiRuns(TP.ltr("30/11/2026 10:30"), true)), "30/11/2026 10:30", "isolate keeps date then time");
  assert.equal(visual(TP.bidiRuns("عقد - B", true)), "B - دقع");
  assert.equal(visual(TP.bidiRuns("السيارة Toyota Corolla 2020", true)), "Toyota Corolla 2020 ةرايسلا");
  assert.equal(visual(TP.bidiRuns("رقم الهاتف: " + TP.ltr("+961 70 123 456"), true)), "+961 70 123 456 :فتاهلا مقر");
  assert.deepEqual(TP.bidiRuns("", true), []);
});

test("wrap: words, long words, explicit line breaks", () => {
  const m = (s) => s.length;
  assert.deepEqual(TP.wrap("aaa bbb ccc", 7, m), ["aaa bbb", "ccc"]);
  assert.deepEqual(TP.wrap("abcdefghij", 4, m), ["abcd", "efgh", "ij"]);
  assert.deepEqual(TP.wrap("one\ntwo three", 20, m), ["one", "two three"]);
  assert.deepEqual(TP.wrap("", 10, m), [""]);
});

async function extract(bytes) {
  const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.js")).default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const pg = await doc.getPage(i);
    const ops = await pg.getOperatorList();
    const tc = await pg.getTextContent();
    pages.push({ text: tc.items.map((x) => x.str).join(" "), images: ops.fnArray.filter((f) => f === pdfjs.OPS.paintImageXObject).length });
  }
  return { pages, meta: await doc.getMetadata() };
}
const env = async () => ({
  PDFLib: require("../../vendor/pdf-lib.min.js"), fontkit: require("../../vendor/fontkit.umd.min.js"),
  fonts: { regular: fs.readFileSync(root + "vendor/fonts/Cairo-Regular.ttf"), bold: fs.readFileSync(root + "vendor/fonts/Cairo-Bold.ttf") }, images: {},
});

test("render: Arabic contract text is real text and searchable; long content paginates", async () => {
  const terms = Array.from({ length: 40 }, (_, i) => `البند ${i + 1}: يلتزم المستأجر بإعادة السيارة في الموعد المحدد وبنفس حالتها.`).join("\n");
  const model = { lang: "ar", title: "عقد إيجار #15", footer: "شركة الاختبار", pageLabel: "صفحة {n} من {total}", blocks: [
    { t: "header", start: [{ text: "شركة الاختبار", size: 15, bold: true }, { text: "بيروت · " + TP.ltr("+961 1 111 111") }], end: [{ text: "عقد إيجار سيارة", bold: true, size: 12 }, { text: "#15" }] },
    { t: "h", text: "الزبون" },
    { t: "kv", rows: [["الاسم", "محمد علي"], ["الهاتف", TP.ltr("+961 70 123 456")], ["السيارة", "Toyota Corolla 2020 · " + TP.ltr("B 12345")], ["المجموع", TP.ltr("$ 1,250.00"), { bold: true }]] },
    { t: "h", text: "الشروط" }, { t: "p", text: terms },
    { t: "sigs", items: [{ label: "توقيع الزبون", name: "محمد علي" }, { label: "توقيع الشركة", name: "شركة الاختبار" }] },
  ] };
  const bytes = await TP.render(model, await env());
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), "%PDF-");
  const { pages, meta } = await extract(bytes);
  assert.ok(pages.length >= 2, "long terms continue on a second page");
  const all = pages.map((p) => p.text).join(" ");
  for (const s of ["عقد إيجار سيارة", "محمد علي", "Toyota Corolla 2020", "B 12345", "1,250.00", "يلتزم المستأجر بإعادة السيارة", "البند 40"]) assert.ok(all.includes(s), "searchable: " + s);
  assert.ok(all.includes("صفحة 1 من " + pages.length), "page numbers");
  assert.ok(pages.every((p) => p.images === 0), "no page images: text only");
  assert.equal(meta.info.Title, "عقد إيجار #15");
});

test("render: English document, unsupported symbols replaced, images embedded", async () => {
  const e = await env();
  // 1×1 PNG
  e.images.sig = { type: "png", bytes: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") };
  const bytes = await TP.render({ lang: "en", title: "Rental agreement #7", blocks: [
    { t: "header", start: [{ text: "Test Rentals", bold: true }], end: [{ text: "Rental agreement" }] },
    { t: "kv", rows: [["Period", "01/12/2026 → 05/12/2026"], ["Customer", "John Smith (محمد)"], ["Emoji", "ok 🚗 done"]] },
    { t: "sigs", items: [{ label: "Customer", image: "sig", name: "John Smith" }] },
  ] }, e);
  const { pages } = await extract(bytes);
  assert.ok(pages[0].text.includes("Rental agreement") && pages[0].text.includes("John Smith"));
  assert.ok(pages[0].text.includes("01/12/2026 – 05/12/2026"), "arrow replaced by a dash the font has");
  assert.ok(pages[0].text.includes("ok  done") || pages[0].text.includes("ok done"), "unsupported emoji dropped instead of a blank box");
  assert.equal(pages[0].images, 1, "signature image embedded");
});
