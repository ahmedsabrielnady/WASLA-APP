import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../supabase/migrations/20261231003000_nursing_need_and_price_range.sql", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const api = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");
const ops = readFileSync(new URL("../src/operations.js", import.meta.url), "utf8");
const domain = readFileSync(new URL("../src/domain.js", import.meta.url), "utf8");

test("a visit carries a range of prices, not one number", () => {
  assert.match(migration, /add column if not exists price_min_egp integer/);
  assert.match(migration, /add column if not exists price_max_egp integer/);
  assert.match(migration, /check \(price_min_egp is null or price_max_egp is null or \(price_min_egp >= 0 and price_max_egp >= price_min_egp\)\)/);
  assert.match(migration, /create or replace view public\.public_nursing_items as[\s\S]*price_min_egp, price_max_egp/);
});

test("the customer says what he needs before anybody prices the visit", () => {
  assert.match(migration, /add column if not exists need_text text/);
  assert.match(migration, /add column if not exists need_audio_path text/);
  assert.match(migration, /add column if not exists need_voice_only boolean/);
  const fn = migration.slice(migration.indexOf("function public.request_nursing_visit_v2("), migration.indexOf("revoke all on function public.request_nursing_visit_v2"));
  assert.match(fn, /v_need text := nullif/);
  assert.match(fn, /v_audio not like v_uid::text \|\| '\/%'/);
  assert.match(fn, /need_text, need_audio_path, need_voice_only/);
});

test("a visit with a range starts unpriced, so the provider quotes it", () => {
  assert.match(migration, /v_price := case when v_item\.price_min_egp is not null or v_item\.price_max_egp is not null/);
  assert.match(migration, /return query select v_order\.id, v_order\.ref, v_order\.price_egp, v_order\.price_egp is null/);
});

test("the final price cannot leave the declared range", () => {
  const fn = migration.slice(migration.indexOf("function public.quote_order_v4("), migration.indexOf("revoke all on function public.quote_order_v4"));
  assert.match(fn, /p_price < v_item\.price_min_egp/);
  assert.match(fn, /p_price > v_item\.price_max_egp/);
  assert.match(fn, /raise exception 'السعر أقل من النطاق المعلن للخدمة/);
  assert.match(fn, /raise exception 'السعر أعلى من النطاق المعلن للخدمة/);
  // The assigned provider may quote his own order; staff keep the override they already had.
  assert.match(fn, /public\.current_provider_id\(\)/);
  assert.match(fn, /coalesce\(public\.is_staff\(\), false\)/);
});

test("the voice note is private, and always kept even when the text came through", () => {
  assert.match(migration, /'order-needs','order-needs',false/);
  assert.match(migration, /\(storage\.foldername\(name\)\)\[1\] = auth\.uid\(\)::text/);
  assert.match(migration, /order_needs_staff_read/);
  assert.match(api, /storage\/v1\/object\/order-needs\/\$\{path\}/);
  assert.match(api, /p_need_audio_path: String\(needAudioPath \|\| ""\)\.trim\(\) \|\| null/);
});

test("the form asks «محتاج إيه» in writing and by voice", () => {
  assert.match(main, /<textarea name="need" rows="3" maxlength="500"/);
  assert.match(main, /data-action="need-voice-start"/);
  assert.match(main, /data-action="need-voice-stop"/);
  assert.match(main, /MediaRecorder/);
  assert.match(main, /window\.SpeechRecognition \|\| window\.webkitSpeechRecognition/);
  assert.match(main, /sr\.lang = "ar-EG"/);
});

test("a voice-only request says so plainly, and a priced visit cannot go without one", () => {
  assert.match(main, /اللي بعته صوت بس/);
  assert.match(main, /العيادة هتسمع التسجيل، ومفيش نص مكتوب منه/);
  assert.match(main, /اكتب احتياجك أو سجّله بصوت قبل ما تبعت الطلب/);
  assert.match(main, /needVoiceOnly: Boolean\(state\.needVoice\?\.voiceOnly\)/);
});

test("a range reads as a range to the customer", () => {
  assert.match(domain, /export function priceRangeLabel\(item\)/);
  assert.match(domain, /return `من \$\{formatEGP\(Number\(min\)\)\} إلى \$\{formatEGP\(Number\(max\)\)\}`/);
  assert.match(main, /escapeHTML\(priceRangeLabel\(i\)\)/);
});

test("the provider reads what the customer needs, then quotes inside the range", () => {
  assert.match(ops, /العميل محتاج:/);
  assert.match(ops, /data-action="ops-need-audio"/);
  assert.match(ops, /نطاق الخدمة:/);
  assert.match(main, /dataApi\.quoteServiceOrder\(\{ orderId: form\.dataset\.orderId, price: values\.price \}\)/);
});
