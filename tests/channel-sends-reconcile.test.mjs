import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A delivered Telegram message sat in public.channel_sends with ok = null (row 17, 2026-12-06 20:20:57 UTC,
// net response 544 = HTTP 200) because the only reconcile step lived in channel_health_check(), which cron
// runs once a day, and pg_net drops stored responses after a few hours. The log then says neither «sent»
// nor «failed», and the health check reports «رسايل من غير رد» forever.

const sql = readFileSync(new URL("../supabase/migrations/20261206224000_channel_sends_reconcile.sql", import.meta.url), "utf8");

test("the reconcile writes ok, the status code, the response body and the resolve time", () => {
  assert.match(sql, /create or replace function public\.channel_sends_reconcile\(\)/i);
  const body = sql.slice(sql.indexOf("as $function$"), sql.indexOf("end $function$"));
  assert.match(body, /update public\.channel_sends/);
  assert.match(body, /ok = \(r\.status_code = 200/);
  assert.match(body, /status_code = r\.status_code/);
  assert.match(body, /error = nullif\(r\.content, ''\)/);
  assert.match(body, /resolved_at = now\(\)/);
  assert.match(body, /from net\._http_response r/);
  assert.match(body, /s\.resolved_at is null/, "an already resolved row is never rewritten");
});

test("it runs every minute on its own, not once a day inside the health check", () => {
  assert.match(sql, /cron\.schedule\('channel-sends-reconcile', '\* \* \* \* \*'/);
  assert.match(sql, /cron\.unschedule\('channel-sends-reconcile'\)/, "re-running the migration does not stack jobs");
  assert.match(sql, /revoke all on function public\.channel_sends_reconcile\(\) from public/);
});
