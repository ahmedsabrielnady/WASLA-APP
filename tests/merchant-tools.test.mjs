import test from "node:test";
import assert from "node:assert/strict";
import { filterProviderOrders, merchantSalesSummary, needsReply } from "../src/domain.js";
import { renderProviderView } from "../src/provider.js";
const st = (id, status, price, extra = {}) => ({ id, sector: "store", product_id: 1, status, price_egp: price, ref: "OR-" + id, created_at: "2026-11-28T10:00:00Z", ...extra });
const orders = [st(1, "new", 100), st(2, "done", 200), st(3, "done", null), st(4, "confirmed", 50), st(5, "cancelled", 70), { id: 6, sector: "clinic", status: "new", price_egp: 150 }];
test("needs-reply filter = new store orders only", () => {
  assert.deepEqual(filterProviderOrders(orders, "needs_reply").map((o) => o.id), [1]);
  assert.equal(needsReply(orders[5]), false);
  assert.equal(filterProviderOrders(orders, "done").length, 2);
  assert.equal(filterProviderOrders(orders, "").length, 6);
});
test("merchant sales summary ignores empty prices and non-store orders", () => {
  const m = merchantSalesSummary(orders);
  assert.deepEqual(m, { doneCount: 2, doneTotal: 200, openCount: 1, openTotal: 50, replyCount: 1 });
});
test("merchant view shows summary and filter chips; doctor view does not show sales", () => {
  const base = { profile: { role: "merchant" }, provider: { kind: "merchant", approved: true, active: true, display_name: "م" }, orders, orderFilter: "needs_reply" };
  const html = renderProviderView(base);
  assert.match(html, /ملخص المبيعات/);
  assert.match(html, /data-action="provider-filter" data-filter="needs_reply"/);
  assert.equal((html.match(/class="provider-order-card"/g) || []).length, 1);
  assert.doesNotMatch(renderProviderView({ ...base, profile: { role: "doctor" }, provider: { kind: "doctor", approved: true, active: true, display_name: "د" } }), /ملخص المبيعات/);
});
