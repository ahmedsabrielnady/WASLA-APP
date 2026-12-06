import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");

// The bell kept a «1» after the notifications list was opened (Ahmed, 69940845): opening the list never
// marked anything read, and two kinds written by database triggers had no text so their rows were invisible.
// These tests lock the three fixes: a kind is never silent, opening the list marks it read, and the count
// is the number of real unread rows.

function textKinds() {
  const block = main.slice(main.indexOf("const NOTIFICATION_TEXT"), main.indexOf("const NOTIFICATION_TARGET"));
  return new Set([...block.matchAll(/^\s{2}([a-z_]+):/gm)].map((m) => m[1]));
}

function sqlKinds() {
  const dir = new URL("../supabase/migrations/", import.meta.url);
  const kinds = new Set();
  for (const file of readdirSync(dir)) {
    const sql = readFileSync(new URL(file, dir), "utf8");
    const list = sql.match(/v_all := array\[([\s\S]*?)\];/);
    if (!list) continue;
    for (const m of list[1].matchAll(/'([a-z_]+)'/g)) kinds.add(m[1]);
  }
  return kinds;
}

test("every notification kind the database writes has text on the client", () => {
  const client = textKinds();
  const sql = sqlKinds();
  assert.ok(sql.size >= 30, "read the kind list from the migrations");
  const silent = [...sql].filter((kind) => !client.has(kind));
  assert.deepEqual(silent, [], "a kind without text is a notification nobody can see");
});

test("opening the bell marks the list read, not just scrolls to it", () => {
  const start = main.indexOf('} else if (action === "open-notifs") {');
  assert.ok(start > -1);
  const branch = main.slice(start, main.indexOf('} else if (', start + 10));
  assert.match(branch, /await markShownNotificationsRead\(\)/, "the tap must write the read state");
  const helper = main.slice(main.indexOf("async function markShownNotificationsRead()"), main.indexOf("function unreadNotifCount()"));
  assert.match(helper, /dataApi\.markNotificationsRead\(\)/);
  assert.match(helper, /state\.notifications = await dataApi\.getMyNotifications\(\)/, "the count comes back from the database");
  assert.match(helper, /render\(\)/, "the badge redraws in the same tap");
});

test("the count is real unread rows of kinds that render", () => {
  const fn = main.slice(main.indexOf("function unreadNotifCount()"), main.indexOf("function unreadNotifCount()") + 400);
  assert.match(fn, /!n\.read_at/, "a row read before is not counted");
  assert.match(fn, /NOTIFICATION_TEXT\[n\.kind\]/, "an unrelated kind is not counted");
  const visibility = main.slice(main.indexOf("refreshNotificationBadge();\n});") - 200, main.indexOf("refreshNotificationBadge();\n});") + 40);
  assert.match(visibility, /visibilitychange/, "returning to the page re-reads the count");
});
