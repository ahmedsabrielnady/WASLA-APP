import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The owner answers a ticket by replying to its alert inside Telegram. The reply is stored on the
// ticket, the customer reads it in «رسائلك», and the bell and their Telegram chat tell them.

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const api = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");
const sql = readFileSync(new URL("../supabase/migrations/20261207130000_support_ticket_replies.sql", import.meta.url), "utf8");

test("a reply is stored once, on the ticket the alert pointed at", () => {
  assert.match(sql, /create table if not exists public\.support_ticket_replies/);
  assert.match(sql, /telegram_update_id bigint unique/, "a repeated getUpdates answer cannot store the same reply twice");
  assert.match(sql, /on conflict \(telegram_update_id\) do nothing/);
  assert.match(sql, /select \* into v_ticket from public\.support_tickets where alert_message_id = v_reply_to/);
  assert.match(sql, /alter table public\.support_tickets add column if not exists alert_message_id bigint/);
});

test("only the owner's chat can answer, and only by replying to a ticket alert", () => {
  assert.match(sql, /v_chat::text <> pg_catalog\.btrim\(v_owner\) then return 'ignored'/);
  assert.match(sql, /if v_reply_to is not null then/);
  assert.match(sql, /if not found then return 'ignored'; end if;/);
});

test("an answered ticket says so, and a reply on a closed one brings it back", () => {
  assert.match(sql, /set status = 'answered', answered_at = coalesce\(answered_at, now\(\)\)/);
  assert.match(sql, /insert into public\.notifications \(user_id, kind, ref_id, info\)\s+values \(v_ticket\.user_id, 'support_reply'/);
  assert.match(sql, /perform public\.customer_notify\(v_ticket\.user_id/);
});

test("the customer reads the reply in the support page and hears about it in the bell", () => {
  assert.match(api, /rpc|rest\/v1\/support_ticket_replies/);
  assert.match(api, /select: "id,ticket_id,body,created_at"/);
  assert.match(main, /function supportRepliesHTML\(ticketId\)/);
  assert.match(main, /\$\{supportRepliesHTML\(ticket\.id\)\}/);
  assert.match(main, /support_reply: "فريق وصلة رد على رسالتك\."/);
  assert.match(main, /if \(kind === "support_reply"\)/);
});

test("a ticket carries its id, so its replies can be matched to it", () => {
  assert.match(api, /select: "id,ref,category,order_ref,body,status,created_at,answered_at"/);
});

test("a plain message from the owner answers the one waiting ticket, and asks for a Reply when there are more", () => {
  const fb = readFileSync(new URL("../supabase/migrations/20261207140000_support_reply_plain_message.sql", import.meta.url), "utf8");
  assert.match(fb, /elsif v_text !~\* '\^\/' then/);
  assert.match(fb, /select count\(\*\) into v_open from public\.support_tickets\s+where status <> 'closed' and alert_message_id is not null\s+and created_at > now\(\) - interval '24 hours'/);
  assert.match(fb, /if v_open > 1 then[\s\S]*?اعمل Reply على التذكرة اللي عايز ترد عليها[\s\S]*?return 'ambiguous'/);
  assert.match(fb, /on conflict \(telegram_update_id\) do nothing/);
});

test("a plain owner message is only a preview: nothing reaches a customer until the owner taps «أيوة ابعتها»", () => {
  const c = readFileSync(new URL("../supabase/migrations/20261207160000_support_reply_confirm.sql", import.meta.url), "utf8");
  assert.match(c, /create table if not exists public\.support_reply_drafts/);
  assert.match(c, /status text not null default 'pending' check \(status in \('pending', 'sent', 'cancelled'\)\)/);
  assert.match(c, /alter table public\.support_reply_drafts enable row level security/);
  // the plain-message branch creates drafts and a preview, never a reply
  assert.match(c, /insert into public\.support_reply_drafts \(owner_chat, ticket_id, body, source_update_id\)/);
  assert.match(c, /perform public\.telegram_send_markup\(v_chat::text,/);
  assert.match(c, /return case when v_open = 1 then 'preview' else 'preview-multi' end/);
  // only the tap publishes, and only once
  assert.match(c, /update public\.support_reply_drafts set status = 'sent', decided_at = now\(\)\s+where id = v_draft\.id and status = 'pending'/);
  assert.match(c, /if v_draft\.status <> 'pending' then[\s\S]*?return 'duplicate'/);
  // a Reply on an alert still publishes at once
  assert.match(c, /return 'ticket-reply'/);
  // a button tap from any chat other than the owner's writes nothing
  assert.match(c, /if v_chat is null or v_owner is null or v_chat::text <> pg_catalog\.btrim\(v_owner\) then return 'ignored'; end if;\n    if v_cb ~/);
});
