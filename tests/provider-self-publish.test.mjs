import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderProviderView } from "../src/provider.js";

const sql = readFileSync(
  new URL("../supabase/migrations/20261226090000_provider_self_publish.sql", import.meta.url),
  "utf8"
);
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const api = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");
const hook = readFileSync(new URL("../supabase/functions/telegram-hook/index.ts", import.meta.url), "utf8");

test("a tradesman, a shop and a teacher publish themselves; a doctor and a courier do not", () => {
  const kinds = sql.slice(
    sql.indexOf("create or replace function public.provider_self_publish_kind"),
    sql.indexOf("create or replace function public.provider_sector_of")
  );
  for (const kind of ["technician", "merchant", "teacher"]) {
    assert.match(kinds, new RegExp("'" + kind + "'"));
  }
  assert.doesNotMatch(kinds, /'doctor'/);
  assert.doesNotMatch(kinds, /'courier'/);
});

test("the gate is the telegram link, and a hidden listing never comes back by itself", () => {
  const publish = sql.slice(
    sql.indexOf("create or replace function public.provider_self_publish("),
    sql.indexOf("create or replace function public.provider_self_publish_notice")
  );
  // no chat, no listing
  assert.match(publish, /provider_telegram t[\s\S]{0,120}t\.chat_id is not null/);
  assert.match(publish, /if v_chat is null then return false; end if;/);
  // the founder's no wins over any later link
  assert.match(publish, /if v\.hidden_at is not null then return false; end if;/);
  // a test account is never published
  assert.match(publish, /coalesce\(v\.is_test, false\) then return false/);
  // and the update cannot overwrite a hidden row
  assert.match(publish, /where id = v\.id and hidden_at is null/);
});

test("the founder's alert carries the listing and two buttons", () => {
  const notice = sql.slice(
    sql.indexOf("create or replace function public.provider_self_publish_notice"),
    sql.indexOf("alter table public.owner_alert_queue add column if not exists markup")
  );
  for (const field of ["الاسم", "القسم", "المنطقة", "التليفون", "الصفحة"]) {
    assert.match(notice, new RegExp(field));
  }
  assert.match(notice, /'callback_data', 'pv:ok:' \|\| v\.id::text/);
  assert.match(notice, /'callback_data', 'pv:hide:' \|\| v\.id::text/);
  assert.match(notice, /✅ موافق/);
  assert.match(notice, /🗑 شيل/);
});

test("a tap only counts from the founder's own chat", () => {
  const decide = sql.slice(sql.indexOf("create or replace function public.owner_provider_decision"));
  assert.match(decide, /name = 'wasla_telegram_chat_id'/);
  assert.match(decide, /return 'ignored';/);
  assert.match(decide, /set approved = false, hidden_at = now\(\), hidden_by = 'owner_telegram'/);
  assert.match(decide, /grant execute on function public\.owner_provider_decision\(uuid, text, text, text\) to service_role/);
  // the hook routes the button to that function
  assert.match(hook, /pv:\(ok\|hide\):\[0-9a-f-\]\{36\}/);
  assert.match(hook, /rpc\("owner_provider_decision"/);
});

test("the console writes the same column the button writes", () => {
  const staff = sql.slice(
    sql.indexOf("create or replace function public.staff_set_provider_hidden"),
    sql.indexOf("drop view if exists public.public_provider_cards")
  );
  assert.match(staff, /if not public\.is_staff\(\)/);
  assert.match(staff, /hidden_at = now\(\), hidden_by = 'admin'/);
  assert.match(api, /setProviderHidden\(providerId, hidden\)/);
  assert.match(api, /rpc\/staff_set_provider_hidden/);
  assert.match(main, /action === "hide-provider"/);
});

test("the section lists the published tradesmen and marks the new ones", () => {
  assert.match(sql, /create view public\.public_provider_cards as/);
  assert.match(sql, /p\.kind = 'technician'/);
  assert.match(sql, /interval '14 days'\) as is_new/);
  assert.match(api, /getPublicProviderCards\(\)/);
  assert.match(api, /rest\/v1\/public_provider_cards/);
  assert.match(main, /providerCardsStrip\(sector\.code\)/);
  assert.match(main, /card\.is_new \? '<span class="new-badge">جديد<\/span>'/);
});

test("a hidden listing tells the provider why he is not visible", () => {
  assert.match(sql, /hidden_by text/);
  assert.match(sql, /providers_hidden_by_check/);
});

test("a stopped listing gives the provider a real way to reach the platform", () => {
  const stopped = renderProviderView({
    profile: { role: "technician" },
    provider: { id: "p2", kind: "technician", display_name: "أسطى سيد", approved: false, active: true, is_test: false, hidden_at: "2026-12-26T04:53:00Z" },
    telegram: { linked: true },
    supportPhone: "01006481522",
    orders: []
  });
  assert.match(stopped, /الإدارة وقفت إعلانك/);
  assert.match(stopped, /href="tel:\+201006481522"/);
  assert.match(stopped, /https:\/\/wa\.me\/201006481522/);
  // nothing on this screen can put the listing back
  assert.doesNotMatch(stopped, /data-action="link-telegram"/);

  // with no number on file the page says where to find it instead of inventing one
  const noNumber = renderProviderView({
    profile: { role: "technician" },
    provider: { id: "p3", kind: "technician", display_name: "أسطى سيد", approved: false, active: true, is_test: false, hidden_at: "2026-12-26T04:53:00Z" },
    telegram: { linked: true },
    orders: []
  });
  assert.doesNotMatch(noNumber, /href="tel:/);
  assert.match(noNumber, /خدمة العملاء/);
});
