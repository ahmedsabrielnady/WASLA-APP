import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const storage = new Map();
globalThis.localStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) };
globalThis.window = { location: { hostname: "test-delivery-dispatch.wasla-app-d5v.pages.dev" } };

const { dataApi } = await import("../src/supabase.js");
const R = await import("../src/returns.js");

const order = { id: "o1", status: "done", product_id: 5, quantity: 3 };
const base = { id: "r1", order_id: "o1", item_name: "منتج", order_ref: "ORD-1234", order_qty: 3, qty: 2, reason_kind: "change_of_mind", reason_note: null, status: "requested", events: [{ at: "2026-11-30T08:00:00Z", role: "customer", from: null, to: "requested", note: null }] };

function withSession(t, handler) {
  localStorage.setItem("wasla.auth.session.v1", JSON.stringify({ access_token: "tok", refresh_token: "ref", expires_at: Math.floor(Date.now() / 1000) + 3600 }));
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => { calls.push({ url: String(url), options }); return { ok: true, status: 200, text: async () => (handler ? handler(String(url)) : "") }; };
  t.after(() => { globalThis.fetch = original; });
  return calls;
}

test("returns API calls the right RPCs with the customer token", async (t) => {
  const calls = withSession(t);
  await dataApi.requestReturn("o1", 2, "defect", " فيه عيب ");
  await dataApi.confirmReturnRefund("r1", false);
  await dataApi.staffResolveReturn("r1", "close", "تمت المراجعة");
  assert.match(calls[0].url, /\/rpc\/customer_request_return$/);
  assert.deepEqual(JSON.parse(calls[0].options.body), { p_order: "o1", p_qty: 2, p_kind: "defect", p_note: "فيه عيب" });
  assert.equal(calls[0].options.headers.Authorization, "Bearer tok");
  assert.match(calls[1].url, /\/rpc\/customer_confirm_return_refund$/);
  assert.equal(JSON.parse(calls[1].options.body).p_received, false);
  assert.match(calls[2].url, /\/rpc\/staff_resolve_return$/);
});

test("returns API rejects bad input before any network call", async (t) => {
  const calls = withSession(t);
  await assert.rejects(dataApi.requestReturn("", 1, "defect"), /الطلب غير محدد/);
  await assert.rejects(dataApi.requestReturn("o1", 0, "defect"), /كمية/);
  await assert.rejects(dataApi.requestReturn("o1", 1, "other"), /سبب/);
  await assert.rejects(dataApi.requestReturn("o1", 1, "defect", "x".repeat(501)), /500/);
  await assert.rejects(dataApi.approveReturn("r1", "  "), /طريقة تسليم/);
  await assert.rejects(dataApi.rejectReturn("r1", ""), /سبب الرفض/);
  await assert.rejects(dataApi.recordReturnRefund("r1", 0), /مبلغ/);
  await assert.rejects(dataApi.staffResolveReturn("r1", "delete", "ملاحظة"), /القرار/);
  await assert.rejects(dataApi.staffResolveReturn("r1", "close", "x"), /ملاحظة/);
  assert.equal(calls.length, 0);
});

test("listReturns returns an array and tolerates a non-array body", async (t) => {
  withSession(t, () => JSON.stringify([base]));
  assert.equal((await dataApi.listReturns()).length, 1);
  withSession(t, () => JSON.stringify({ x: 1 }));
  assert.deepEqual(await dataApi.listReturns(), []);
});

test("customer panel offers a request only for a delivered store order with quantity left", () => {
  assert.match(R.customerReturnPanel(order, [], false), /data-form="return-request"/);
  assert.match(R.customerReturnPanel(order, [], false), /name="qty" type="number"[^>]*max="3"/);
  assert.equal(R.customerReturnPanel({ ...order, status: "confirmed" }, [], false), "");
  assert.equal(R.customerReturnPanel({ ...order, product_id: null }, [], false), "");
  const used = [{ ...base, qty: 3, status: "closed", outcome: "refunded" }];
  assert.equal(R.canOfferReturn(order, used), false);
  const cancelled = [{ ...base, qty: 3, status: "closed", outcome: "cancelled_by_customer" }];
  assert.equal(R.returnableQty(order, cancelled), 3);
  assert.doesNotMatch(R.customerReturnPanel(order, [base], false), /data-form="return-request"/, "one active return at a time");
});

test("customer sees the exact status wording and the matching actions", () => {
  const rec = { ...base, status: "refund_recorded", refund_due_egp: 80, refund_recorded_egp: 80, dispute_egp: 0 };
  const html = R.customerReturnPanel(order, [rec], false);
  assert.match(html, /التاجر سجّل رد المبلغ، بانتظار تأكيد العميل/);
  assert.match(html, /data-received="yes"/);
  assert.match(html, /data-received="no"/);
  assert.match(html, /السكوت لا يقفله|لحد ما العميل يأكد/);
  const late = R.customerReturnPanel(order, [{ ...rec, referred_at: "2026-12-08T00:00:00Z" }], false);
  assert.match(late, /اتحال لدعم وصلة/);
  assert.match(late, /data-return-status="refund_recorded"/, "silence must not change the status");
  const rej = R.customerReturnPanel(order, [{ ...base, status: "rejected", rejection_code: "perishable" }], false);
  assert.match(rej, /data-action="return-dispute"/);
  assert.match(rej, /سريعة التلف/);
});

test("48 hour target is labelled as an internal service target, not a legal deadline", () => {
  const html = R.customerReturnPanel(order, [{ ...base, merchant_due_at: "2026-12-02T08:00:00Z" }], false);
  assert.match(html, /هدف رد التاجر/);
  assert.match(html, /مش مدة قانونية/);
});

test("amount dispute shows recorded, due and the open difference", () => {
  const html = R.returnCard({ ...base, status: "escalated", escalation_reason: "amount_dispute", refund_due_egp: 80, refund_recorded_egp: 50, dispute_egp: 30 }, "customer");
  assert.match(html, /المبلغ اللي سجله التاجر/);
  assert.match(html, /الفرق المتنازع عليه/);
  assert.match(html, /عند دعم وصلة/);
});

test("merchant refund form cannot exceed the entitlement and warns that a lower amount escalates", () => {
  const html = R.returnCard({ ...base, status: "inspected", refund_due_egp: 80 }, "merchant");
  assert.match(html, /name="amount"[^>]*max="80"/);
  assert.match(html, /الفرق بيتصعّد/);
  assert.doesNotMatch(html, /data-action="return-confirm"/, "merchant cannot confirm for the customer");
});

test("merchant rejection of a change of mind lists statutory exceptions only; a defect has its own list", () => {
  const mind = R.returnCard({ ...base, status: "requested" }, "merchant");
  assert.match(mind, /value="perishable"/);
  assert.doesNotMatch(mind, /no_defect_found/);
  const defect = R.returnCard({ ...base, reason_kind: "defect", status: "under_review" }, "merchant");
  assert.match(defect, /no_defect_found/);
  assert.doesNotMatch(defect, /value="perishable"/);
});

test("staff only get decisions that fit the escalation", () => {
  const dispute = R.returnCard({ ...base, status: "escalated", escalation_reason: "rejection_disputed" }, "staff");
  assert.match(dispute, /value="approve"/);
  const amount = R.returnCard({ ...base, status: "escalated", escalation_reason: "amount_dispute" }, "staff");
  assert.doesNotMatch(amount, /value="approve"/);
  assert.match(amount, /value="send_back"/);
  const referred = R.returnCard({ ...base, status: "refund_recorded", referred_at: "2026-12-08T00:00:00Z" }, "staff");
  assert.doesNotMatch(referred, /value="send_back"/);
  assert.match(referred, /value="close"/);
  assert.equal(R.returnCard({ ...base, status: "requested" }, "staff").includes("data-form=\"return-staff\""), false);
});

test("user text in notes is escaped", () => {
  const html = R.returnCard({ ...base, reason_note: "<img src=x onerror=alert(1)>", events: [{ at: null, role: "merchant", to: "rejected", note: "<b>x</b>" }] }, "merchant");
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /<b>x<\/b>/);
});

test("wiring: returns exist only on the test backend and the policy limits are in the SQL, not the repo contacts", () => {
  const cfg = readFileSync(new URL("../src/config.js", import.meta.url), "utf8");
  assert.match(cfg, /returnsEnabled: ON_TEST_ALIAS/);
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.match(main, /CONFIG\.returnsEnabled \? returnsPart\("customerReturnPanel"/);
  assert.match(main, /CONFIG\.returnsEnabled && state\.profile\?\.role === "merchant" \? returnsPart\("merchantReturnsSection"/);
  assert.match(main, /CONFIG\.returnsEnabled \? returnsPart\("staffReturnsSection"/);
  assert.match(main, /return_update:/);
  const sql = readFileSync(new URL("../supabase/drafts/20261130000500_returns.sql", import.meta.url), "utf8");
  assert.match(sql, /wasla-test ONLY/);
  assert.match(sql, /return_events_no_change before update or delete/);
  assert.match(sql, /status = 'refund_recorded' and referred_at is null/, "silence refers to support, never closes");
  assert.doesNotMatch(sql, /status = 'closed'[^;]*refund_recorded_at < /, "no automatic close on silence");
  assert.doesNotMatch(sql, /\b01[0-9]{9}\b/, "no phone numbers in the draft");
  assert.doesNotMatch(readFileSync(new URL("../src/returns.js", import.meta.url), "utf8"), /\b01[0-9]{9}\b/);
  assert.match(sql, /p_amount > r\.refund_due_egp/);
});

test("delivery fee is shown for review only, photos open on demand, and another amount can stay open", () => {
  const r = { id: "r1", status: "refund_recorded", reason_kind: "defect", qty: 1, order_qty: 1, item_name: "x", delivery_fee_egp: 20, photo_paths: ["11111111-1111-1111-1111-111111111111/1.jpg"], refund_due_egp: 40, refund_recorded_egp: 40, events: [] };
  const html = R.returnCard(r, "customer", false);
  assert.match(html, /رسوم التوصيل المسجلة للطلب/);
  assert.match(html, /مش داخلة في قيمة المرتجع المحسوبة/);
  assert.match(html, /data-action="return-photos"/);
  assert.match(html, /data-action="return-other-amount"/);
  assert.doesNotMatch(R.returnCard({ ...r, delivery_fee_egp: 0, photo_paths: [] }, "customer"), /رسوم التوصيل المسجلة|return-photos/);
  const sql = readFileSync(new URL("../supabase/drafts/20261130000600_return_photos_fee_review.sql", import.meta.url), "utf8");
  assert.match(sql, /public = false|false, 2097152/);
  assert.match(sql, /escalation_reason = 'amount_dispute'/);
  assert.doesNotMatch(sql, /status = 'closed'/, "flagging another amount never closes the return");
  assert.match(readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8"), /return-photos/);
});

test("amount dispute wording follows the facts, and the day-6 alert is internal only", () => {
  const base = { id: "r2", reason_kind: "defect", qty: 1, order_qty: 1, item_name: "x", events: [], status: "escalated", escalation_reason: "amount_dispute", refund_due_egp: 40, refund_recorded_egp: 40 };
  assert.match(R.returnCard(base, "staff"), /مبلغ تاني مستحق/);
  assert.doesNotMatch(R.returnCard(base, "staff"), /أقل من المستحق/);
  assert.match(R.returnCard({ ...base, refund_recorded_egp: 30, dispute_egp: 10 }, "staff"), /أقل من المستحق/);
  const alert = { ...base, status: "approved", escalation_reason: null, internal_alert_at: "2026-11-30T10:00:00Z" };
  assert.match(R.returnCard(alert, "staff"), /تنبيه داخلي/);
  assert.match(R.returnCard(alert, "staff"), /مش بيغير أي مدة قانونية/);
  assert.doesNotMatch(R.returnCard(alert, "customer"), /تنبيه داخلي/);
  assert.match(R.staffReturnsSection([alert]), /محتاج قرار: 1/);
  assert.doesNotMatch(R.returnCard(alert, "staff"), /data-form="return-staff"/, "the alert gives staff no new power over the return");
  const sql = readFileSync(new URL("../supabase/drafts/20261130000700_return_internal_alert.sql", import.meta.url), "utf8");
  assert.match(sql, /never changes the status|no status change/);
  assert.match(sql, /art\. 16/);
  assert.match(sql, /returns_alert_defect_days/);
  assert.doesNotMatch(sql, /set status = 'closed'/);
});

test("Wasla-funded delivery fee refund: scope, display and staff recording", async (t) => {
  const due = { ...base, reason_kind: "defect", qty: 3, status: "inspected", refund_due_egp: 120, delivery_fee_egp: 20, wasla_fee_refund_due_egp: 20, wasla_fee_refund_recorded_egp: null };
  const customerView = R.returnCard(due, "customer");
  assert.match(customerView, /رد رسوم التوصيل/);
  assert.match(customerView, /من حسابها، مش من التاجر/);
  assert.doesNotMatch(customerView, /وبتتراجع مع دعم وصلة/, "no contradicting generic fee line when Wasla funds the fee refund");
  assert.match(R.returnCard(due, "staff"), /data-form="return-fee"/);
  assert.match(R.returnCard(due, "staff"), /name="amount" value="20"/);
  assert.doesNotMatch(R.returnCard(due, "merchant"), /data-form="return-fee"/, "the merchant never records or bears the Wasla fee refund");
  const done = { ...due, wasla_fee_refund_recorded_egp: 20 };
  assert.doesNotMatch(R.returnCard(done, "staff"), /data-form="return-fee"/);
  assert.match(R.returnCard(done, "customer"), /وصلة سجلت رد/);
  const mind = { ...due, reason_kind: "change_of_mind", wasla_fee_refund_due_egp: null };
  assert.doesNotMatch(R.returnCard(mind, "customer") + R.returnCard(mind, "staff"), /data-form="return-fee"|هترد رسوم التوصيل الأصلية/);
  const partial = { ...due, qty: 1, wasla_fee_refund_due_egp: null, fee_partial_open: true };
  assert.match(R.returnCard(partial, "customer"), /نسبة الكمية المرتجعة من الرسوم أقل من جنيه/);
  assert.doesNotMatch(R.returnCard(partial, "staff"), /data-form="return-fee"/);
  const share = { ...due, order_qty: 2, qty: 1, wasla_fee_refund_due_egp: 10 };
  const shareView = R.returnCard(share, "customer");
  assert.match(shareView, /بنسبة الكمية المرتجعة \(1 من 2\)/, "a partial refund names the returned share, not the whole original fee");
  assert.match(shareView, /١٠/, "the proportional amount is what the customer sees");
  assert.doesNotMatch(shareView, /رسوم التوصيل الأصلية ١٠/, "the proportional share is not labelled as the original fee");
  assert.match(R.returnCard(share, "staff"), /name="amount" value="10"/, "staff record the exact proportional due");
  const propSql = readFileSync(new URL("../supabase/drafts/20261130001000_return_fee_proportional.sql", import.meta.url), "utf8");
  assert.match(propSql, /v_fee::numeric \* r\.qty \/ o\.quantity/, "the due is proportional to the returned quantity");
  assert.match(propSql, /round\(/, "rounding is explicit");
  assert.match(propSql, /reason_kind = 'defect'/, "change of mind still gets no fee refund");
  const calls = withSession(t);
  await dataApi.staffRecordFeeRefund("r1", 20, "تم");
  assert.match(calls[0].url, /\/rpc\/staff_record_fee_refund$/);
  assert.deepEqual(JSON.parse(calls[0].options.body), { p_return: "r1", p_amount: 20, p_note: "تم" });
  await assert.rejects(() => dataApi.staffRecordFeeRefund("r1", 0));
  const sql = readFileSync(new URL("../supabase/drafts/20261130000800_return_fee_funded.sql", import.meta.url), "utf8");
  assert.match(sql, /status = 'delivered'/);
  assert.match(sql, /r\.reason_kind = 'defect' and r\.qty = o\.quantity/);
  assert.match(sql, /if not public\.is_staff\(\)/);
});

test("fee refund: staff recording is not proof of receipt, and the customer confirms or disputes it", async (t) => {
  const rec = { ...base, reason_kind: "defect", qty: 3, status: "refund_confirmed", refund_due_egp: 120, wasla_fee_refund_due_egp: 20, wasla_fee_refund_recorded_egp: 20, wasla_fee_refund_confirmed_at: null, wasla_fee_refund_disputed_at: null };
  const cust = R.returnCard(rec, "customer");
  assert.match(cust, /مش إثبات إنك استلمته/);
  assert.match(cust, /data-action="return-fee-confirm" data-received="yes"/);
  assert.match(cust, /data-action="return-fee-confirm" data-received="no"/);
  assert.match(cust, /المرتجع مفتوح لحد ما يتأكد رد رسوم التوصيل/, "goods confirmation does not close a return with an unconfirmed fee refund");
  assert.doesNotMatch(R.returnCard(rec, "staff"), /data-form="return-fee"/, "no second recording unless disputed");
  assert.doesNotMatch(R.returnCard(rec, "merchant"), /return-fee-confirm/);
  const confirmed = R.returnCard({ ...rec, wasla_fee_refund_confirmed_at: "2026-11-30T12:00:00Z" }, "customer");
  assert.match(confirmed, /انت أكدت استلامها/);
  assert.doesNotMatch(confirmed, /return-fee-confirm/);
  const disputed = { ...rec, wasla_fee_refund_disputed_at: "2026-11-30T12:00:00Z" };
  assert.match(R.returnCard(disputed, "customer"), /ما استلمتهوش/);
  assert.doesNotMatch(R.returnCard(disputed, "customer"), /return-fee-confirm/);
  assert.match(R.returnCard(disputed, "staff"), /data-form="return-fee"[\s\S]*required/, "a dispute needs details to re-record");
  const calls = withSession(t);
  await dataApi.confirmFeeRefund("r1", false, "ما وصلش");
  assert.match(calls[0].url, /\/rpc\/customer_confirm_fee_refund$/);
  assert.deepEqual(JSON.parse(calls[0].options.body), { p_return: "r1", p_received: false, p_note: "ما وصلش" });
  const sql = readFileSync(new URL("../supabase/drafts/20261130000900_return_fee_confirmation.sql", import.meta.url), "utf8");
  assert.match(sql, /wasla_fee_refund_confirmed_at is not null then\s+update public\.return_requests set status = 'closed'/);
  assert.match(sql, /raise exception 'رسوم التوصيل المستحقة لسه ما اتأكدش ردها/);
});

test("custody: issued against the approved due, delivered only by the customer, returned with proof", async (t) => {
  const couriers = [{ id: "c1", display_name: "مندوب أ" }];
  const due = { ...base, status: "inspected", wasla_fee_refund_due_egp: "20.00", wasla_fee_refund_recorded_egp: null, events: [] };
  const issue = R.staffReturnsSection([due], false, couriers);
  assert.match(issue, /data-form="return-fee-custody-issue"/, "staff can hand custody before anything is recorded as paid");
  assert.match(issue, /بحد أقصى المستحق المعتمد/, "the cap is the approved entitlement");
  assert.match(issue, /name="courier_id"/);

  const withCourier = { ...due, fee_custody: { id: "k1", status: "with_courier", amount: "20.00", courier_name: "مندوب أ" } };
  const open = R.staffReturnsSection([withCourier], false, couriers);
  assert.match(open, /عهدة مع المندوب/);
  assert.match(open, /data-form="return-fee-custody-return"/);
  assert.doesNotMatch(open, /data-form="return-fee-custody-issue"/, "no second active custody");

  const delivered = { ...due, fee_custody: { id: "k1", status: "delivered", amount: "20.00", courier_name: "مندوب أ" } };
  assert.match(R.staffReturnsSection([delivered], false, couriers), /العميل أكد استلام/);

  const returned = { ...due, fee_custody: { id: "k1", status: "returned", amount: "20.00", returned_to_name: "إدارة", close_note: "استلمتها في الخزنة" } };
  assert.match(R.staffReturnsSection([returned], false, couriers), /رجعت للإدارة/);

  const recorded = { ...due, wasla_fee_refund_recorded_egp: "20.00" };
  assert.match(R.staffReturnsSection([recorded], false, couriers), /مفيش عهدة جديدة/, "no payout twice");

  const calls = withSession(t);
  await dataApi.staffIssueFeeCustody("r1", "c1", "20.00", "تسليم");
  assert.match(calls[0].url, /\/rpc\/staff_issue_fee_custody$/);
  assert.deepEqual(JSON.parse(calls[0].options.body), { p_return: "r1", p_courier: "c1", p_amount: 20, p_note: "تسليم" });
  await dataApi.staffReturnFeeCustody("k1", "u1", "استلمتها في الخزنة");
  assert.match(calls[1].url, /\/rpc\/staff_return_fee_custody$/);
  await assert.rejects(() => dataApi.staffReturnFeeCustody("k1", "u1", "لا"), /إثبات/);

  const sql = readFileSync(new URL("../supabase/drafts/20261130001300_return_fee_custody.sql", import.meta.url), "utf8");
  assert.match(sql, /ممنوع صرف تاني/);
  assert.match(sql, /return_fee_custody_open_idx/);
  assert.match(sql, /if new\.wasla_fee_refund_confirmed_at is not null and old\.wasla_fee_refund_confirmed_at is null then/);
});
