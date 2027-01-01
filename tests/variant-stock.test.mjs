import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseOptionsText, optionsToText, stockGroup, hasVariantStock, choiceSoldOut, selectedChoiceStock } from "../src/saleopts.js";

const sizes = "المقاس*: S =5، M =3، L =0\nاللون: أسود، أبيض +5";

test("options text reads a stock number per choice and writes it back", () => {
  const r = parseOptionsText(sizes);
  assert.equal(r.error, "");
  assert.deepEqual(r.options[0].choices, [{ label: "S", stock: 5 }, { label: "M", stock: 3 }, { label: "L", stock: 0 }]);
  assert.deepEqual(r.options[1].choices, [{ label: "أسود" }, { label: "أبيض", delta_egp: 5 }]);
  assert.equal(optionsToText(r.options), sizes);
});

test("price add-on and stock can share a choice, Arabic digits work", () => {
  const r = parseOptionsText("المقاس*: XL +١٠ =٢، M =٣");
  assert.deepEqual(r.options[0].choices, [{ label: "XL", delta_egp: 10, stock: 2 }, { label: "M", stock: 3 }]);
});

test("stock must be on every choice of a group and on one group only", () => {
  assert.match(parseOptionsText("المقاس: S =5، M").error, /لكل الخيارات/);
  assert.match(parseOptionsText("المقاس: S =5، M =1\nاللون: أسود =2، أبيض =1").error, /مجموعة واحدة/);
  assert.equal(parseOptionsText("المقاس: S، M").error, "");
});

test("helpers find the stock group, sold-out choices and the chosen size stock", () => {
  const p = { options: parseOptionsText(sizes).options };
  assert.equal(stockGroup(p).label, "المقاس");
  assert.equal(hasVariantStock(p), true);
  assert.equal(hasVariantStock({ options: parseOptionsText("المقاس: S، M").options }), false);
  assert.equal(choiceSoldOut({ label: "L", stock: 0 }), true);
  assert.equal(choiceSoldOut({ label: "S", stock: 5 }), false);
  assert.equal(choiceSoldOut({ label: "S" }), false);
  assert.equal(selectedChoiceStock(p, { "المقاس": "M" }), 3);
  assert.equal(selectedChoiceStock(p, {}), null);
  assert.equal(selectedChoiceStock({ options: [] }, { "المقاس": "M" }), null);
});

test("draft SQL: choice stock is checked and deducted inside place_cart_order, sum kept by trigger, rollback shipped", () => {
  const sql = readFileSync(new URL("../supabase/drafts/20261130000400_variant_stock.sql", import.meta.url), "utf8");
  assert.match(sql, /create trigger products_variant_stock_sync/);
  assert.match(sql, /from public\.products where id = r\.pid for update/);
  assert.match(sql, /v_vstock < v_qty/);
  assert.match(sql, /options_with_choice_stock\(options, v_vgroup, v_vchoice, v_vstock - v_qty\)/);
  assert.match(sql, /wasla-test ONLY/);
  const rb = readFileSync(new URL("../supabase/drafts/20261130000401_variant_stock_rollback.sql", import.meta.url), "utf8");
  assert.match(rb, /drop trigger if exists products_variant_stock_sync/);
  assert.match(rb, /create or replace function public\.place_cart_order/);
});

test("customer sheet disables sold-out choices and merchant form derives stock", () => {
  // The product sheet actions moved to the clinic action module; check the whole app.
  const src = readFileSync(new URL("../src/main.js", import.meta.url), "utf8") + readFileSync(new URL("../src/views/clinic-actions.js", import.meta.url), "utf8");
  assert.match(src, /choiceSoldOut\(c\)/);
  assert.match(src, /selectedChoiceStock\(product, sh\.opts\)/);
  assert.match(src, /hasVariantStock\(p\)/);
});
