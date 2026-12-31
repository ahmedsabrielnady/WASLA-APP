import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { telegramBanner } from "../src/provider.js";

const hook = readFileSync(new URL("../supabase/functions/telegram-hook/index.ts", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");

test("a provider who pressed Start without a code is told how to link", () => {
  assert.match(hook, /\/\^\\\/start\\s\*\$\/\.test\(text\)/);
  assert.match(hook, /اربط حسابك من لوحة مقدم الخدمة/);
  assert.match(hook, /فعّل إشعارات الطلب/);
});

test("coming back unlinked says why instead of showing the same silent banner", () => {
  const stale = telegramBanner({ linked: false, stale: true });
  assert.match(stale, /الربط ما تمّش/);
  assert.match(stale, /ربع ساعة/);
  const fresh = telegramBanner({ linked: false });
  assert.doesNotMatch(fresh, /الربط ما تمّش/);
});

test("the stale note is cleared when a new link is asked for and when the link lands", () => {
  assert.match(main, /state\.telegramLinkStale = false; render\(\);/);
  assert.match(main, /state\.telegramLinkStale = false;\s*\n\s*const code = String\(await dataApi\.telegramLinkCode\(\)/);
});
