import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const main = read("../src/main.js");
const api = read("../src/supabase.js");
const css = read("../styles.css");
const draft = read("../supabase/drafts/20261130230000_delivery_no_confirm_flag.sql");

test("a delivered request without confirmation is flagged after seven days", () => {
  assert.match(main, /const NO_CONFIRM_DAYS = 7;/);
  assert.match(main, /function deliveredDaysWithoutConfirm\(item\)/);
  assert.match(main, /item\.status !== "delivered" \|\| item\.customer_confirmed_at/);
  assert.match(main, /const stamp = item\.delivered_at \|\| item\.updated_at;/);
  assert.match(main, /days < NO_CONFIRM_DAYS/);
  assert.match(main, /مسلَّم بدون تأكيد/);
});

test("the flag belongs to operations and confirms nothing by itself", () => {
  assert.match(main, /function noConfirmFlag\(item, role\) \{\n  if \(role !== "staff"\) return "";/);
  assert.match(main, /\$\{noConfirmFlag\(item, role\)\}/);
  assert.doesNotMatch(main, /noConfirmFlag[\s\S]{0,200}customer_confirm_delivery/);
});

test("the operations queue asks for the confirmation columns only where they exist", () => {
  assert.match(
    api,
    /select: "id,ref,pickup_address,dropoff_address,what_to_deliver,status,courier_id,created_at" \+ \(CONFIG\.receiptConfirmEnabled \? ",customer_confirmed_at,delivered_at" : ""\) \+ DELIVERY_FEE_COLUMNS,/
  );
  assert.match(
    api,
    /query\.set\("select", "id,ref,pickup_address,dropoff_address,what_to_deliver,status,courier_id,created_at" \+ \(CONFIG\.receiptConfirmEnabled \? ",customer_confirmed_at,delivered_at" : ""\)\);/
  );
});

test("the delivered timestamp is stored on the transition and never overwritten", () => {
  assert.match(draft, /add column if not exists delivered_at timestamptz/);
  assert.match(draft, /set delivered_at = updated_at\s+where status = 'delivered' and delivered_at is null;/);
  assert.match(draft, /delivered_at = case when p_to = 'delivered' then coalesce\(delivered_at, now\(\)\) else delivered_at end/);
});

test("the flag is readable in both themes", () => {
  assert.match(css, /\.no-confirm-flag \{/);
  assert.match(css, /html\[data-theme=dark\] \.no-confirm-flag \{/);
});
