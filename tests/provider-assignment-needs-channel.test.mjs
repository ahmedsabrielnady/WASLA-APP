import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const assignment = readFileSync(
  new URL("../supabase/migrations/20261224180000_provider_assignment_needs_channel.sql", import.meta.url),
  "utf8"
);

const channel = readFileSync(
  new URL("../supabase/migrations/20261208150000_merchant_channel_push.sql", import.meta.url),
  "utf8"
);

test("an order is never assigned to a provider the platform cannot alert", () => {
  const pick = assignment.slice(
    assignment.indexOf("create or replace function public.service_order_pick_provider"),
    assignment.indexOf("revoke all on function public.service_order_pick_provider")
  );
  assert.match(pick, /and public\.merchant_has_channel\(p\.user_id\)/);
  // Everything the round-robin already required stays required.
  assert.match(pick, /p\.approved and p\.active and not p\.is_test/);
  assert.match(pick, /join public\.provider_service_coverage c/);
  // Approval itself is untouched: this migration adds no gate on the providers table.
  assert.doesNotMatch(assignment, /before insert or update on public\.providers/);
  assert.doesNotMatch(assignment, /providers_need_telegram_before_approval/);
});

test("a channel means a real delivery path, never a saved phone number and never a key pair alone", () => {
  const fn = channel.slice(channel.indexOf("create or replace function public.merchant_has_channel"));
  // A linked Telegram chat.
  assert.match(fn, /provider_telegram t[\s\S]{0,140}t\.chat_id is not null/);
  // Or a device that actually registered, not merely the presence of the sender keys.
  assert.match(fn, /exists \(select 1 from public\.push_subscriptions s where s\.user_id = p_user\)/);
  assert.match(fn, /wasla_push_fn_url', 'wasla_push_hook'/);
  // The number in provider_contacts is contact information, not a channel.
  assert.doesNotMatch(fn, /provider_contacts/);
});

test("when nobody reachable is left, the owner is told which of the two cases it is", () => {
  const trigger = assignment.slice(
    assignment.indexOf("create or replace function public.orders_auto_assign_service")
  );
  assert.match(trigger, /v_pid := public\.assign_service_order\(new\.id, 'auto'\)/);
  assert.match(trigger, /request manual assignment|طلب خدمة محتاج إسناد يدوي/);
  // The reachable-but-unlinked case and the nobody-covers-it case read differently.
  assert.match(trigger, /case when v_any/);
  // An alert failure still never blocks the customer's order.
  assert.match(trigger, /exception when others then\s*\n\s*return new;/);
});
