import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderProviderView } from "../src/provider.js";

const sql = readFileSync(
  new URL("../supabase/migrations/20261208000000_mandatory_telegram_onboarding.sql", import.meta.url),
  "utf8"
);

const gate = readFileSync(
  new URL("../supabase/migrations/20261208003000_provider_channel_gate.sql", import.meta.url),
  "utf8"
);

test("approval refuses an account with no channel at all, and accepts either one", () => {
  assert.match(sql, /create trigger providers_need_telegram_before_approval/);
  assert.match(sql, /before insert or update on public\.providers/);
  assert.match(sql, /guard_provider_approval_needs_telegram/);
  // The founder narrowed the rule: Telegram or a WhatsApp number is enough.
  assert.match(gate, /provider_telegram t[\s\S]{0,120}t\.chat_id is not null/);
  assert.match(gate, /provider_contacts c[\s\S]{0,120}c\.phone ~ '\^01\[0-9\]\{9\}\$'/);
  assert.match(gate, /اربط تيليجرام أو سجل رقم واتساب/);
  assert.doesNotMatch(gate, /مينفعش نعتمد الحساب قبل ما يربط تيليجرام/);
});

test("a provider can start the telegram link while his application is pending", () => {
  const fn = sql.slice(
    sql.indexOf("create or replace function public.provider_telegram_link_code"),
    sql.indexOf("create or replace function public.provider_set_phone")
  );
  assert.match(fn, /and p\.active/);
  assert.doesNotMatch(fn, /p\.approved/);
  const phone = sql.slice(
    sql.indexOf("create or replace function public.provider_set_phone"),
    sql.indexOf("create or replace function public.approve_provider")
  );
  assert.doesNotMatch(phone, /and approved|p\.approved|v_provider\.approved/);
});

test("every stalled-order alert carries the merchant's whatsapp as a ready link", () => {
  assert.match(sql, /'https:\/\/wa\.me\/2' \|\| c\.phone/);
  const msg = sql.slice(
    sql.indexOf("create or replace function public.order_stall_message"),
    sql.indexOf("create or replace function public.order_stall_sweep")
  );
  assert.match(msg, /v_wa_line text := case when p_wa is not null/);
  assert.match(msg, /واتساب التاجر: ' \|\| p_wa/);
  assert.match(msg, /مفيش رقم واتساب متسجل للتاجر/);
  const sweep = sql.slice(sql.indexOf("create or replace function public.order_stall_sweep"));
  assert.match(sweep, /v_wa := public\.provider_whatsapp_link\(r\.provider_id/);
  for (const stage of ["first", "stalled", "repeat"]) {
    assert.match(sweep, new RegExp("order_stall_message\\('" + stage + "'"));
  }
  assert.equal((sweep.match(/order_stall_message\(/g) || []).length, 3);
});

test("a pending provider sees the one step that decides whether orders reach him", () => {
  const base = {
    profile: { role: "merchant", display_name: "كولكشن" },
    provider: { id: "p1", kind: "merchant", display_name: "كولكشن", approved: false, active: true, is_test: false }
  };
  const unlinked = renderProviderView({ ...base, telegram: { linked: false } });
  // Approval still does not wait on Telegram, but the copy tells the truth: no link, no assigned orders.
  assert.doesNotMatch(unlinked, /يُفضّل/);
  assert.doesNotMatch(unlinked, /تقدر تكمل من غيرها/);
  // A shop publishes itself: the link is what makes its listing public, and the copy says so.
  assert.match(unlinked, /إعلانك بيظهر في قسمك/);
  assert.match(unlinked, /مش قناة تنبيه/);
  assert.match(unlinked, /data-action="link-telegram"/);
  assert.match(unlinked, /name="provider-phone"/);
  assert.match(unlinked, /إعلانك مش ظاهر للعملاء لسه/);

  // A courier is not self-published, so his page still says approval is what he is waiting for.
  const courier = renderProviderView({
    profile: { role: "courier", display_name: "مندوب" },
    provider: { id: "c1", kind: "courier", display_name: "مندوب", approved: false, active: true, is_test: false },
    telegram: { linked: false }
  });
  assert.match(courier, /مفيش طلب بيتسند لك/);
  assert.match(courier, /بانتظار مراجعة الإدارة/);

  const linked = renderProviderView({ ...base, telegram: { linked: true } });
  assert.match(linked, /تم ربط تيليجرام/);
  assert.doesNotMatch(linked, /data-action="link-telegram"/);

  const withLink = renderProviderView({ ...base, telegram: { linked: false, link: "https://t.me/WASLAA_BOT?start=ABC" } });
  assert.match(withLink, /https:\/\/t\.me\/WASLAA_BOT\?start=ABC/);
});

test("an approved provider keeps the dashboard and only the banner nags", () => {
  const html = renderProviderView({
    profile: { role: "merchant", display_name: "كولكشن" },
    provider: { id: "p1", kind: "merchant", display_name: "كولكشن", approved: true, active: true, is_test: false },
    telegram: { linked: false }
  });
  assert.doesNotMatch(html, /خطوة إلزامية/);
  assert.match(html, /الطلبات مش هتتسند لك/);
  assert.match(html, /اربط تليجرام/);
  assert.match(html, /data-action="link-telegram-open"/);
});
