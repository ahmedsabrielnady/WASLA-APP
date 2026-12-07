import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderOperationsView, merchantWhatsApp } from "../src/operations.js";

const gate = readFileSync(
  new URL("../supabase/migrations/20261208003000_provider_channel_gate.sql", import.meta.url),
  "utf8"
);

test("the alert names the channel the merchant can be reached on", () => {
  assert.match(gate, /when p_linked then ''/);
  assert.match(gate, /قناة التاجر: واتساب فقط/);
  assert.match(gate, /when p_linked then ''/);
  assert.match(gate, /مفيش رقم مسجل: التنبيه وصله في جرس الموقع بس/);
  assert.match(gate, /واتساب التاجر: ' \\|\\| p_wa/);
});

test("the console reads the merchant channel for staff only", () => {
  assert.match(gate, /create or replace function public\.staff_provider_contacts\(\)/);
  assert.match(gate, /security definer/);
  assert.match(gate, /where public\.is_staff\(\)/);
  assert.match(gate, /grant execute on function public\.staff_provider_contacts\(\) to authenticated/);
});

test("one tap opens the merchant chat with the ref already typed", () => {
  const link = merchantWhatsApp({ phone: "01012345678" }, { ref: "OR-C279780F" });
  assert.match(link, /^https:\/\/wa\.me\/201012345678\?text=/);
  assert.match(decodeURIComponent(link), /OR-C279780F/);
  assert.equal(merchantWhatsApp({ phone: "" }, { ref: "OR-1" }), "");
  assert.equal(merchantWhatsApp({ phone: "12345" }, { ref: "OR-1" }), "");
});

function stalled(provider) {
  const orders = [{ id: "o1", ref: "OR-C279780F", status: "new", created_at: new Date(Date.now() - 3 * 1440 * 60000).toISOString(), provider_id: "p1", product_name: "طلب خاص", price_egp: 350 }];
  return renderOperationsView({ profile: { role: "admin", display_name: "أحمد" }, orders, providers: [{ id: "p1", display_name: "كولكشن", approved: true, active: true, ...provider }] });
}

test("a merchant with a number gets a WhatsApp button in طلبات واقفة", () => {
  const html = stalled({ phone: "01012345678", telegram_linked: false });
  assert.match(html, /href="https:\/\/wa\.me\/201012345678\?text=/);
  assert.match(html, /قناة التاجر: واتساب فقط/);
  assert.match(html, /واقف من 3 أيام/);
});

test("a linked merchant shows telegram, and a merchant with neither is called out", () => {
  assert.match(stalled({ phone: "01012345678", telegram_linked: true }), /تيليجرام مربوط/);
  assert.match(stalled({ phone: null, telegram_linked: false }), /مفيش قناة للتاجر/);
});
