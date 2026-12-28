import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderProviderView } from "../src/provider.js";

const now = Date.parse("2026-11-29T09:00:00Z");
const base = { profile: { role: "doctor" }, provider: { kind: "doctor", approved: true, active: true, display_name: "د. أ" }, now };
const visit = { id: "o1", ref: "OR-1", sector: "clinic", status: "in_progress", scheduled_at: "2026-11-29T08:00:00Z", created_at: "2026-11-27T10:00:00Z" };

test("doctor gets a visit-outcome control on a started clinic visit", () => {
  assert.match(renderProviderView({ ...base, orders: [visit] }), /data-action="doctor-record-visit-outcome"/);
});

test("no visit-outcome control before the visit starts, and a finished visit keeps it", () => {
  assert.doesNotMatch(renderProviderView({ ...base, orders: [{ ...visit, status: "confirmed" }] }), /doctor-record-visit-outcome/);
  // Finishing the visit records «لا إجراءات» in one tap; the doctor can still add procedures afterwards.
  assert.match(renderProviderView({ ...base, orders: [{ ...visit, status: "done" }] }), /doctor-record-visit-outcome/);
});

test("the control is an explicit statement, not a silent bypass", () => {
  const html = renderProviderView({ ...base, orders: [visit] });
  assert.match(html, /لم تُنفّذ إجراءات إضافية/);
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.match(main, /ما اتعملش فيها أي إجراء إضافي غير الكشف/);
  assert.doesNotMatch(html, />تسجيل إجراءات الزيارة</);
});

test("the control calls the existing visit-outcome RPC, not a new one", () => {
  const api = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");
  assert.match(api, /rpc\/doctor_record_visit_outcome/);
  assert.match(api, /p_none: none === true/);
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.match(main, /action === "doctor-record-visit-outcome"/);
});

test("a clinic booking that is still new shows the requested time, not the confirmed one", () => {
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.match(main, /الموعد المطلوب:/);
  assert.match(main, /الموعد المؤكد:/);
});

test("a finished clinic visit asks the patient to confirm the visit, not a delivery receipt", () => {
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.match(main, /order\.sector === "clinic" \? "أكد إن الكشف تم" : "أكد إنك استلمت الطلب"/);
});
