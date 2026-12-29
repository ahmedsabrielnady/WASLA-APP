import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../supabase/migrations/20261229100000_merchant_self_serve_products.sql", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const api = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");

test("a hidden store can still add its first product", () => {
  const fn = migration.slice(migration.indexOf("create or replace function public.merchant_add_product"), migration.indexOf("revoke all on function public.merchant_add_product"));
  assert.doesNotMatch(fn, /p\.active/);
  assert.match(fn, /p\.approved/);
  assert.match(fn, /not p\.is_test/);
});

test("a new product is hidden until the merchant marks it available", () => {
  const fn = migration.slice(migration.indexOf("create or replace function public.merchant_add_product"), migration.indexOf("revoke all on function public.merchant_add_product"));
  assert.match(fn, /p_stock, false, p_category/);
  assert.doesNotMatch(fn, /p_stock, true, p_category/);
  assert.match(main, /متاح للبيع/);
});

test("the merchant takes the photo with the phone camera", () => {
  assert.match(main, /<input name="photo" type="file" accept="image\/\*" capture="environment">/);
  assert.match(api, /object\/product-photos\//);
  assert.match(api, /async uploadProductPhoto\(providerId, file\)/);
});

test("the photo bucket only takes writes inside the merchant's own folder", () => {
  assert.match(migration, /'product-photos', 'product-photos', true/);
  assert.match(migration, /\(storage\.foldername\(name\)\)\[1\] = p\.id::text/);
});

test("adding one product leaves the form ready for the next", () => {
  const handler = main.slice(main.indexOf('if (form.dataset.form === "product-add")'), main.indexOf('if (form.dataset.form === "product-photo")'));
  assert.match(handler, /uploadProductPhoto/);
  assert.match(handler, /saveProduct/);
  assert.match(handler, /اتضاف مخفي/);
});

test("an existing product's photo can be replaced", () => {
  assert.match(main, /data-form="product-photo"/);
  assert.match(api, /"image_url" in changes/);
});
