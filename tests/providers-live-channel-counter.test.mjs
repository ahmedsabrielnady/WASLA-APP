import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ops = readFileSync(new URL("../src/operations.js", import.meta.url), "utf8");
const sql = readFileSync(new URL("../supabase/migrations/20270102000100_providers_without_live_channel.sql", import.meta.url), "utf8");

test("the console counts approved providers with no live channel", () => {
  // A live channel is Telegram or push. A phone number is not one: it needs a human to open WhatsApp.
  assert.match(sql, /'providers_no_live_channel'/);
  assert.match(sql, /provider_telegram t where t\.user_id = p\.user_id and t\.chat_id is not null/);
  assert.match(sql, /push_subscriptions s where s\.user_id = p\.user_id/);
  assert.match(sql, /not coalesce\(p\.is_test, false\)/);
  // The number is shown above the other counters, not buried in the grid.
  const card = ops.slice(ops.indexOf("function renderChannelHealth"), ops.indexOf("export function renderOperationsView"));
  assert.match(card, /providers_no_live_channel/);
  assert.match(card, /ops-alert-line/);
  assert.ok(card.indexOf("noChannelLine") < card.indexOf("stats-grid-3"), "the count must sit above the stat grid");
});
