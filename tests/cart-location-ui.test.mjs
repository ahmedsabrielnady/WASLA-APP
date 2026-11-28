import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
test("cart checkout offers consented location, courier note and requires a written address", () => {
  assert.match(main, /locationFields\("مكان التسليم", "المندوب"\)/);
  assert.match(main, /name="courier_note"/);
  assert.match(main, /اكتب عنوان التسليم بالتفصيل/);
  assert.match(main, /if \(!geo\.consent\) throw new Error\("وافق على مشاركة موقعك مع المندوب/);
  assert.match(main, /saveOrderLocation\(row\.out_order_id/);
});
test("device location never fills the address with a placeholder and warns on weak accuracy", () => {
  assert.doesNotMatch(main, /pendingAddress = "موقعي الحالي"/);
  assert.match(main, /دقة الموقع ضعيفة/);
});
