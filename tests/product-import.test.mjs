import test from "node:test";
import assert from "node:assert/strict";
import { roundPrices, parseCsv, rowsFromCsv, templateCsv, chunkRows, mergeImportResults, arabicDigitsToLatin } from "../src/product-import.js";

test("template parses back with its own headers", () => {
  const { rows, error } = rowsFromCsv(templateCsv());
  assert.equal(error, "");
  assert.equal(rows.length, 3);
  assert.equal(rows[0].name, "لبن كامل الدسم 1 لتر");
  assert.equal(rows[0].price, "38");
  assert.equal(rows[0].barcode, "6221000000011");
});
test("semicolon delimiter, quotes and Arabic digits", () => {
  const { rows } = rowsFromCsv('الاسم;السعر;المخزون\r\n"شاي ""ليبتون"" 100";١٢٠;٥\r\n');
  assert.equal(rows[0].name, 'شاي "ليبتون" 100');
  assert.equal(rows[0].price, "120");
  assert.equal(rows[0].stock, "5");
});
test("missing required column and empty file are reported", () => {
  assert.match(rowsFromCsv("الاسم,السعر\r\nx,5\r\n").error, /المخزون/);
  assert.match(rowsFromCsv("").error, /فاضي/);
});
test("chunking and merge map rows back to sheet rows", () => {
  const rows = Array.from({ length: 2500 }, (_, i) => ({ name: String(i) }));
  const chunks = chunkRows(rows, 1000);
  assert.deepEqual(chunks.map((c) => c.length), [1000, 1000, 500]);
  const merged = mergeImportResults([{ total: 1000, new: 999, update: 0, errors: 1, warnings: 0, rows: [{ n: 5, status: "error", msg: "x" }] }, { total: 1000, new: 1000, update: 0, errors: 0, warnings: 0, rows: [] }], 1000);
  assert.equal(merged.rows[0].sheetRow, 6);
  assert.equal(merged.errors, 1);
});
test("digits", () => assert.equal(arabicDigitsToLatin("٣٫٥"), "3.5"));
test("roundPrices rounds piasters only", () => {
  assert.deepEqual(roundPrices([{ price: "12.5" }, { price: "12.4" }, { price: "30" }, { price: "abc" }, { price: "" }]).map((r) => r.price), ["13", "12", "30", "abc", ""]);
});

import { parseOptions, normalizeSoldBy } from "../src/product-import.js";
test("sale method and options columns parse", () => {
  const { rows } = rowsFromCsv(templateCsv());
  assert.equal(rows[1].sold_by, "weight");
  assert.equal(rows[1].weight_step_g, "250");
  assert.deepEqual(rows[1].options, []);
  assert.equal(rows[0].sold_by, "unit");
  assert.deepEqual(rows[2].options, [
    { label: "المقاس", required: true, choices: [{ label: "S" }, { label: "M" }, { label: "L" }, { label: "XL" }] },
    { label: "اللون", required: true, choices: [{ label: "أبيض" }, { label: "أسود" }] }
  ]);
});
test("options text: deltas, optional groups, arabic digits, bad input", () => {
  assert.deepEqual(parseOptions("التحميص؟: فاتح|غامق +٥"), [{ label: "التحميص", required: false, choices: [{ label: "فاتح" }, { label: "غامق", delta_egp: 5 }] }]);
  assert.equal(parseOptions("من غير نقطتين"), null);
  assert.equal(parseOptions("الحجم:"), null);
  assert.deepEqual(parseOptions(""), []);
  assert.equal(normalizeSoldBy("بالوزن"), "weight");
  assert.equal(normalizeSoldBy("كيس"), "كيس");
});
test("files without the new columns keep working and send no new keys", () => {
  const { rows, error } = rowsFromCsv("الاسم,السعر,المخزون\nشاي,10,5\n");
  assert.equal(error, "");
  assert.equal("sold_by" in rows[0], false);
  assert.equal("options" in rows[0], false);
});

import { STORE_SECTORS, groupOfAisle, sectorAisles, PRODUCT_AISLES } from "../src/product-import.js";
test("every aisle belongs to exactly one store group, and groups map to sectors", () => {
  for (const [code] of PRODUCT_AISLES) {
    const hits = Object.values(STORE_SECTORS).flatMap((s) => s.groups).filter((g) => g.aisles.includes(code));
    assert.equal(hits.length, 1, code);
  }
  assert.deepEqual(groupOfAisle("fruit"), { sector: "market", group: "fruit" });
  assert.deepEqual(groupOfAisle("produce"), { sector: "market", group: "veg" });
  assert.deepEqual(groupOfAisle("clothing"), { sector: "shop", group: "clothes" });
  assert.deepEqual(groupOfAisle(null), { sector: "market", group: "grocery" });
  assert.ok(sectorAisles("shop").includes("household"));
});
