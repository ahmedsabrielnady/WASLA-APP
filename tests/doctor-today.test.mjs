import test from "node:test";
import assert from "node:assert/strict";
import { todaysAppointments, cairoDateKey } from "../src/domain.js";
import { renderProviderView } from "../src/provider.js";
const now = Date.parse("2026-11-29T09:00:00Z"); // 11:00 Cairo
const o = (id, at, status = "confirmed", sector = "clinic") => ({ id, ref: "OR-" + id, sector, scheduled_at: at, status, created_at: "2026-11-27T10:00:00Z" });
test("todaysAppointments keeps only today's clinic bookings, sorted, no cancelled", () => {
  const list = todaysAppointments([o("c", "2026-11-29T15:00:00Z"), o("a", "2026-11-29T08:00:00Z"), o("x", "2026-11-29T10:00:00Z", "cancelled"), o("y", "2026-11-30T10:00:00Z"), o("z", "2026-11-29T10:00:00Z", "new", "nursing")], now);
  assert.deepEqual(list.map((x) => x.id), ["a", "c"]);
});
test("Cairo day boundary uses Cairo time, not UTC", () => {
  assert.equal(cairoDateKey("2026-11-28T22:30:00Z"), "2026-11-29");
});
test("doctor view shows the today section; other kinds do not", () => {
  const base = { profile: { role: "doctor" }, provider: { kind: "doctor", approved: true, active: true, display_name: "د. أ" }, orders: [o("a", "2026-11-29T08:00:00Z")], now };
  assert.match(renderProviderView(base), /مواعيد النهارده/);
  assert.doesNotMatch(renderProviderView({ ...base, profile: { role: "merchant" }, provider: { kind: "merchant", approved: true, active: true, display_name: "م" } }), /مواعيد النهارده/);
});
