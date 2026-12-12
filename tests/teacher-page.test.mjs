import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Ahmed, 12 Dec: «تمام نفذ كله». A teacher's own shareable page, with price and stage readable before any
// contact, an honest rating that is never invented, and a request that reaches him or the founder — never a
// silent success.

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const api = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");
const router = readFileSync(new URL("../src/router.js", import.meta.url), "utf8");
const sql = readFileSync(new URL("../supabase/migrations/20261212230000_teacher_page_and_requests.sql", import.meta.url), "utf8");

test("a short shareable link opens the teacher's page", () => {
  assert.match(router, /const teacher = path\.match\(\/\^\\\/t\\\/\(\[a-z0-9-\]\{4,24\}\)\$\/\);/);
  assert.match(router, /return \{ view: "teacher", teacher: teacher\[1\] \};/);
  assert.match(main, /state\.view === "teacher" \? teacherPageView\(\)/);
  assert.match(sql, /create unique index if not exists providers_slug_key/);
  assert.match(sql, /set slug = 't-' \|\| pg_catalog\.substr/);
});

test("the page carries name, what he teaches, area, hours and price", () => {
  const page = main.slice(main.indexOf("function teacherPageView()"), main.indexOf("function educationSection()"));
  assert.match(page, /escapeHTML\(t\.display_name\)/);
  assert.match(page, /escapeHTML\(t\.teaches/);
  assert.match(page, /escapeHTML\(t\.area/);
  assert.match(page, /weeklyHoursText\(t\.hours\)/);
  assert.match(page, /formatEGP\(t\.price_egp\)/);
});

test("«حضوري في شبين» leads the page and the card", () => {
  const page = main.slice(main.indexOf("function teacherPageView()"), main.indexOf("function educationSection()"));
  assert.match(page, /<span class="teacher-inperson">حضوري في شبين<\/span>\s*<h1>/);
  assert.match(main, /<span class="teacher-inperson">حضوري في شبين<\/span>\s*<h3>/);
});

test("no invented rating: «جديد على وصلة» until real reviews exist", () => {
  const page = main.slice(main.indexOf("function teacherPageView()"), main.indexOf("function educationSection()"));
  assert.match(page, /reviews > 0 && t\.rating_avg !== null/);
  assert.match(page, /"جديد على وصلة"/);
  assert.match(sql, /as rating_count/);
  assert.match(sql, /round\(avg\(r\.rating\)::numeric, 1\)/);
  assert.match(sql, /ts\.starts_at < now\(\)\) as students_count/);
});

test("the request says which way it went, and a teacher without Telegram falls back to the founder", () => {
  assert.match(main, /channel === "teacher" && delivered/);
  assert.match(main, /طلبك وصل للمدرس على تليجرام/);
  assert.match(main, /طلبك وصل لفريق وصلة\. المدرس لسه مش مربوط بتليجرام/);
  assert.match(sql, /perform public\.telegram_send_to\(v_chat, v_text\)/);
  assert.match(sql, /v_alert := public\.owner_telegram_send\(/);
  assert.match(sql, /v_channel := 'owner'/);
  assert.match(sql, /'request_id', v_id,/);
  assert.match(sql, /'delivered', v_delivered/);
  assert.match(main, /const delivered = result\?\.delivered === true;/);
});

test("the request keeps the student name, phone and what he wants", () => {
  assert.match(sql, /create table if not exists public\.teacher_requests/);
  assert.match(sql, /student_name text not null/);
  assert.match(sql, /student_phone text not null check \(student_phone ~ '\^01\[0-9\]\{9\}\$'\)/);
  assert.match(sql, /wants text not null/);
  assert.match(main, /data-form="teacher-request"/);
  assert.match(main, /name="phone" type="tel"/);
});

test("a rating needs a session that already happened", () => {
  assert.match(sql, /create table if not exists public\.teacher_reviews/);
  assert.match(sql, /unique \(provider_id, student_id\)/);
  assert.match(sql, /ts\.starts_at < now\(\)/);
  assert.match(sql, /raise exception 'التقييم بعد ما تحضر حصة مع المدرس'/);
});

test("the teacher application carries his price", () => {
  assert.match(main, /name="teacher_price"/);
  assert.match(main, /اكتب سعر الحصة\./);
  assert.match(api, /p_price: Number\.isFinite/);
  assert.match(sql, /proposed_price_egp\)/);
});
