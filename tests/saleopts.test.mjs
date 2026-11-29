import test from "node:test";
import assert from "node:assert/strict";
import { parseOptionsText, optionsToText, lineTotal, unitPrice, missingRequired, validSelection, toRpcLine, lineKey, formatWeight, needsSheet } from "../src/saleopts.js";

const coffee = { id: 5, sold_by: "weight", price_egp: 400, discount_price_egp: null, weight_step_g: 250,
  options: [{ label: "التحميص", required: true, choices: [{ label: "فاتح" }, { label: "غامق", delta_egp: 20 }] }, { label: "النوع", choices: [{ label: "سادة" }, { label: "محوج" }] }] };

test("parse and print options round trip", () => {
  const { options, error } = parseOptionsText("التحميص*: فاتح، وسط، غامق +20\nالنوع: سادة، محوج");
  assert.equal(error, "");
  assert.deepEqual(options[0], { label: "التحميص", required: true, choices: [{ label: "فاتح" }, { label: "وسط" }, { label: "غامق", delta_egp: 20 }] });
  assert.equal(optionsToText(options), "التحميص*: فاتح، وسط، غامق +20\nالنوع: سادة، محوج");
});
test("parse rejects bad input", () => {
  assert.ok(parseOptionsText("بدون نقطتين").error);
  assert.ok(parseOptionsText("أ: س، س").error);
  assert.ok(parseOptionsText("1: a\n2: a\n3: a\n4: a\n5: a").error);
});
test("weight total is price per kg times weight, rounded, plus option delta per kg", () => {
  assert.equal(unitPrice(coffee, { "التحميص": "غامق" }), 420);
  assert.equal(lineTotal(coffee, { weightG: 500, opts: {} }), 200);
  assert.equal(lineTotal(coffee, { weightG: 250, opts: { "التحميص": "غامق" } }), 105);
  assert.equal(lineTotal({ sold_by: "unit", price_egp: 30 }, { qty: 3 }), 90);
});
test("required groups and selection validity", () => {
  assert.equal(missingRequired(coffee, {}), "التحميص");
  assert.equal(missingRequired(coffee, { "التحميص": "فاتح" }), "");
  assert.equal(validSelection(coffee, { "التحميص": "غير موجود" }), false);
  assert.equal(validSelection(coffee, { "التحميص": "فاتح" }), true);
});
test("rpc line shape and keys", () => {
  assert.deepEqual(toRpcLine(coffee, { id: 5, qty: 1, weightG: 500, opts: { "النوع": "محوج" }, note: "طحن ناعم" }), { product: 5, weight_g: 500, options: { "النوع": "محوج" }, note: "طحن ناعم" });
  assert.deepEqual(toRpcLine({ sold_by: "unit" }, { id: 7, qty: 2, opts: {} }), { product: 7, qty: 2 });
  assert.equal(lineKey({ id: 5, opts: { a: "1", b: "2" } }), lineKey({ id: 5, opts: { b: "2", a: "1" } }));
  assert.equal(needsSheet(coffee), true);
  assert.equal(needsSheet({ sold_by: "unit", options: [] }), false);
  assert.match(formatWeight(500), /جرام/);
  assert.match(formatWeight(1500), /كجم/);
});
