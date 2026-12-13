import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const storage = new Map();
globalThis.localStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) };
globalThis.window = { location: { hostname: "test-delivery-dispatch.wasla-app-d5v.pages.dev" } };

const { dataApi } = await import("../src/supabase.js");
const S = await import("../src/support.js");

const NOW = Date.parse("2026-12-06T20:00:00Z");
const minutesAgo = (m) => new Date(NOW - m * 60000).toISOString();
const order = (over = {}) => ({
  id: "o-" + Math.random().toString(16).slice(2),
  ref: "OR-TEST01",
  sector: "store",
  status: "new",
  created_at: minutesAgo(5),
  payment_due_egp: 0,
  ...over
});

test("a guest gets the case list and the fee answer, but no orders and no ticket", () => {
  const fees = S.buildSupportCase("fees", { signedIn: false, storeFees: [{ display_name: "بقالة النور", delivery_fee_egp: 0 }], now: NOW });
  assert.equal(fees.needsLogin, false);
  assert.ok(fees.lines.some((l) => l.includes("بقالة النور")));
  assert.ok(fees.lines.some((l) => l.includes("بالاتفاق")));

  for (const key of ["where", "cancel", "return", "merchant", "payment"]) {
    const view = S.buildSupportCase(key, { signedIn: false, orders: [order()], now: NOW });
    assert.equal(view.needsLogin, true, key + " needs a login");
    assert.equal(view.orders.length, 0, key + " shows no orders to a guest");
  }
});

test("فين طلبي lists the newest three real orders with their real status", () => {
  const orders = [order({ ref: "OR-A" }), order({ ref: "OR-B", status: "confirmed" }), order({ ref: "OR-C" }), order({ ref: "OR-D" })];
  const view = S.buildSupportCase("where", { signedIn: true, orders, now: NOW });
  assert.equal(view.orders.length, 3);
  assert.equal(view.orders[1].statusText, "تم التأكيد");
  assert.ok(view.lines.some((l) => l.includes("آخر ٣")));
});

test("no orders is answered as no orders, never as an empty screen", () => {
  const view = S.buildSupportCase("where", { signedIn: true, orders: [], now: NOW });
  assert.equal(view.empty, true);
  assert.ok(view.lines[0].includes("مفيش طلبات"));
});

test("الإلغاء allows only طلب جديد, the same rule the database enforces", () => {
  const view = S.buildSupportCase("cancel", {
    signedIn: true,
    orders: [order({ status: "new", ref: "OR-NEW" }), order({ status: "confirmed", ref: "OR-CONF" }), order({ status: "done", ref: "OR-DONE" })],
    now: NOW
  });
  const byRef = Object.fromEntries(view.orders.map((o) => [o.ref, o]));
  assert.equal(byRef["OR-NEW"].canCancel, true);
  assert.equal(byRef["OR-CONF"].canCancel, false);
  assert.equal(byRef["OR-DONE"], undefined, "a finished order is not offered for cancellation");
});

test("المرتجع offers only delivered orders", () => {
  const view = S.buildSupportCase("return", {
    signedIn: true,
    orders: [order({ status: "done", ref: "OR-DONE" }), order({ status: "out_for_delivery", ref: "OR-ROAD" })],
    now: NOW
  });
  assert.deepEqual(view.orders.map((o) => o.ref), ["OR-DONE"]);
});

test("التاجر مش بيرد points at the order the merchant has sat on for 30 minutes or more", () => {
  const late = S.buildSupportCase("merchant", { signedIn: true, orders: [order({ ref: "OR-LATE", created_at: minutesAgo(95) })], now: NOW });
  assert.ok(late.lines[0].includes("٣٠") || late.lines[0].includes("30"));
  const fresh = S.buildSupportCase("merchant", { signedIn: true, orders: [order({ ref: "OR-FRESH", created_at: minutesAgo(4) })], now: NOW });
  assert.ok(fresh.lines[0].includes("لسه"));
});

test("رسوم التوصيل reads the stores' real fee and splits paid from free", () => {
  const view = S.buildSupportCase("fees", {
    signedIn: true,
    storeFees: [{ display_name: "بقالة النور", delivery_fee_egp: 0 }, { display_name: "سوق الخضار", delivery_fee_egp: 15 }],
    orders: [order({ sector: "store", delivery_fee_egp: 15, ref: "OR-FEE" })],
    now: NOW
  });
  assert.deepEqual(view.fees, [{ name: "بقالة النور", fee: 0 }, { name: "سوق الخضار", fee: 15 }]);
  assert.ok(view.lines.some((l) => l.includes("سوق الخضار")));
  assert.ok(view.lines.some((l) => l.includes("OR-FEE")));
});

test("مشكلة في الدفع answers cash on delivery and shows the real amount due", () => {
  const view = S.buildSupportCase("payment", { signedIn: true, orders: [order({ status: "done", payment_due_egp: 120 })], now: NOW });
  assert.ok(view.lines[0].includes("كاش"));
  assert.ok(view.lines.some((l) => l.includes("١٢٠") || l.includes("120")));
});

test("ageText says how long in words", () => {
  assert.equal(S.ageText(0), "دلوقتي");
  assert.equal(S.ageText(1), "من دقيقة");
  assert.equal(S.ageText(12), "من 12 دقيقة");
  assert.equal(S.ageText(60), "من ساعة");
  assert.equal(S.ageText(120), "من ساعتين");
  assert.equal(S.ageText(60 * 24 * 2), "من يومين");
  assert.equal(S.ageText(60 * 24 * 5), "من 5 أيام");
});

function withSession(t, handler) {
  localStorage.setItem("wasla.auth.session.v1", JSON.stringify({ access_token: "tok", refresh_token: "ref", expires_at: Math.floor(Date.now() / 1000) + 3600 }));
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return { ok: true, status: 200, text: async () => (handler ? handler(String(url)) : "") };
  };
  t.after(() => { globalThis.fetch = original; });
  return calls;
}

test("createSupportTicket posts the real RPC and returns the follow-up number", async (t) => {
  const calls = withSession(t, () => JSON.stringify([{ out_id: "11111111-1111-1111-1111-111111111111", out_ref: "SP-ABC123" }]));
  const created = await dataApi.createSupportTicket({ body: "الطلب اتأخر ومحدش بيرد", orderId: "o-1", category: "where" });
  assert.equal(created.ref, "SP-ABC123");
  assert.match(calls[0].url, /\/rest\/v1\/rpc\/support_ticket_create$/);
  assert.equal(calls[0].options.headers.Authorization, "Bearer tok");
  assert.deepEqual(JSON.parse(calls[0].options.body), { p_body: "الطلب اتأخر ومحدش بيرد", p_order: "o-1", p_category: "where" });
});

test("createSupportTicket refuses a message that is too short before any call", async (t) => {
  const calls = withSession(t);
  await assert.rejects(() => dataApi.createSupportTicket({ body: "a" }), /كام كلمة/);
  assert.equal(calls.length, 0);
});

test("getMySupportTickets reads only the signed-in user's own rows", async (t) => {
  const calls = withSession(t, () => "[]");
  await dataApi.getMySupportTickets();
  assert.match(calls[0].url, /\/rest\/v1\/support_tickets\?/);
  assert.equal(calls[0].options.headers.Authorization, "Bearer tok");
  assert.ok(!/user_id=/.test(calls[0].url), "the row filter is the database policy, not a client parameter");
});

test("the migration creates the table, the RPC, the alert trigger and the admin-only status change", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261206200000_support_tickets.sql", import.meta.url), "utf8");
  assert.match(sql, /create table if not exists public\.support_tickets/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /using \(user_id = \(select auth\.uid\(\)\)\)/);
  assert.match(sql, /create or replace function public\.support_ticket_create/);
  assert.match(sql, /if v_uid is null then raise exception/);
  assert.match(sql, /o\.customer_id = v_uid/, "an order is attached only when it is the sender's own");
  assert.match(sql, /create trigger support_tickets_alert_owner/);
  assert.match(sql, /owner_telegram_send/);
  assert.match(sql, /channel_send_failure\('telegram', 'owner', 'support-ticket-alert'/);
  assert.match(sql, /role = 'admin'/);
  assert.doesNotMatch(sql, /insert into public\.orders/i, "support never writes orders");
  assert.doesNotMatch(sql, /custom_requests/i);
});

test("the support page is wired: cases, the ticket form and the follow-up number", () => {
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.match(main, /data-action="support-case"/);
  assert.match(main, /data-form="support-ticket"/);
  assert.match(main, /data-action="support-cancel"/);
  assert.match(main, /data-action="support-track"/);
  assert.match(main, /support_tickets|createSupportTicket/);
  assert.match(main, /رقم المتابعة/);
  assert.match(main, /items\.push\(\['nav-support', "خدمة العملاء"\]\)/);
  assert.match(main, /data-action="nav-support">خدمة العملاء/);
});

test("a direct load of /support asks for the owner's number, so the card never stays «قريبًا»", () => {
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  // The number used to arrive only through the nav action; the view itself must ask for it too.
  assert.match(main, /function loadSupportContact\(\)/);
  assert.match(main, /if \(state\.supportPhone !== null\) return Promise\.resolve\(state\.supportPhone\)/);
  const view = main.slice(main.indexOf("function supportView()"), main.indexOf("function supportView()") + 900);
  assert.match(view, /loadSupportContact\(\);/, "supportView fetches the number on a direct load");
  assert.match(view, /loadSupportData\(\);/, "supportView still fetches the fees");
  assert.match(main, /const SUPPORT_PHONE_CONFIRMED = true;/);
});
