import test from "node:test";
import assert from "node:assert/strict";
import { filterOrders } from "../src/domain.js";
import { renderOperationsView } from "../src/operations.js";
const orders = Array.from({ length: 25 }, (_, i) => ({ id: "o" + i, ref: "OR-" + String(i).padStart(4, "0"), sector: i % 2 ? "maintenance" : "nursing", status: i % 5 === 0 ? "done" : "new", address: "شارع " + i, created_at: "2026-11-28T10:00:00Z" }));
test("filterOrders by status, sector and text", () => {
  assert.equal(filterOrders(orders, {}).length, 25);
  assert.equal(filterOrders(orders, { status: "done" }).length, 5);
  assert.equal(filterOrders(orders, { status: "active" }).length, 20);
  assert.equal(filterOrders(orders, { sector: "nursing" }).length, 13);
  assert.equal(filterOrders(orders, { q: "or-0007" }).length, 1);
  assert.equal(filterOrders(orders, { q: "zzz" }).length, 0);
});
test("operations view paginates and shows filter bar", () => {
  const html = renderOperationsView({ profile: { role: "staff" }, orders, providers: [], services: [], coverage: [], orderFilter: { status: "active" } });
  assert.match(html, /data-ops-q/);
  assert.match(html, /data-list-key="opsOrders"/);
  // Counts order cards only: the action row inside a card is class="order-card-actions".
  assert.equal((html.match(/class="order-card[ "]/g) || []).length <= 10, true);
});
