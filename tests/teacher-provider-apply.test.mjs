import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Ahmed, 12 Dec: «المدرسين برضه عاوزين نروجلهم زى العيادات». A teacher signs up from the same /join page
// with what he teaches, the area and his week, lands in the same approval queue, and appears on the
// education section by himself once approved.

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const api = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");
const sql = readFileSync(new URL("../supabase/migrations/20261212160000_teacher_apply.sql", import.meta.url), "utf8");

test("the signup offers a teacher path with the three kinds he named, the area and the week", () => {
  const fields = main.slice(main.indexOf("function providerApplyFields()"), main.indexOf("function providerApplyFields()") + 5200);
  assert.match(fields, /<option value="teacher">مدرس \/ مدرب \(تعليم قيادة\)<\/option>/);
  assert.match(fields, /data-apply-group="teacher" hidden/);
  assert.match(fields, /<select name="teacher_kind" data-teacher-kind disabled>/);
  // Ahmed: «عاوزك تعمل لكله» — school lessons, courses, Quran, picked inside the one path.
  assert.match(fields, /<option value="school">دروس مدرسية<\/option>/);
  assert.match(fields, /<option value="courses">كورسات<\/option>/);
  assert.match(fields, /<option value="quran">قرآن<\/option>/);
  assert.match(fields, /data-teacher-sub="school" hidden[\s\S]*?name="teacher_stage"/);
  assert.match(fields, /name="teacher_subject"/);
  assert.match(fields, /data-teacher-sub="courses" hidden[\s\S]*?name="teacher_course"/);
  assert.match(fields, /data-teacher-sub="quran" hidden[\s\S]*?name="teacher_quran"/);
  assert.match(fields, /<option value="ابتدائي">ابتدائي<\/option>/);
  assert.match(fields, /<option value="تحفيظ">تحفيظ<\/option>/);
  assert.match(fields, /name="teacher_area"/);
  assert.match(fields, /مواعيد التدريس في الأسبوع/);
});

test("the teacher path is disabled until chosen, and only the chosen kind is filled", () => {
  const fields = main.slice(main.indexOf("function providerApplyFields()"), main.indexOf("function providerApplyFields()") + 5200);
  assert.match(fields, /name="teacher_kind" data-teacher-kind disabled/);
  assert.match(fields, /name="teacher_area"[^>]*disabled/);
  const toggle = main.match(/if \(event\.target\.matches\?\.\("\[data-apply-trade\]"\)\)[\s\S]*?return;/);
  assert.ok(toggle);
  assert.match(toggle[0], /group\.dataset\.applyGroup === trade/);
  const kindSwitch = main.match(/if \(event\.target\.matches\?\.\("\[data-teacher-kind\]"\)\)[\s\S]*?return;/);
  assert.ok(kindSwitch, "the kind switch is handled in one place");
  assert.match(kindSwitch[0], /el\.disabled = !active/);
});

test("what he teaches is composed into one line the card can show", () => {
  assert.match(main, /\["دروس مدرسية", String\(values\.teacher_stage/);
  assert.match(main, /\["كورسات", String\(values\.teacher_course/);
  assert.match(main, /\["قرآن", String\(values\.teacher_quran/);
  assert.match(main, /اختار بيدرّس إيه الأول\./);
});

test("the teacher application calls its own function with the week", () => {
  assert.match(api, /rpc\/apply_provider_teacher/);
  assert.match(api, /p_teaches/);
  assert.match(main, /await dataApi\.applyProviderTeacher\(\{ display_name: displayName, teaches: specialty, area, hours, price: teacherPrice \}\)/);
  assert.match(main, /تم استلام طلبك كمدرس/);
});

test("the function creates a teacher row that is not approved, keeps the week, and asks for one open day", () => {
  assert.match(sql, /create or replace function public\.apply_provider_teacher\(/);
  assert.match(sql, /values \(v_uid, 'teacher', v_name, v_teaches, v_area, false, true, false\)/);
  assert.match(sql, /insert into public\.provider_schedules \(provider_id, weekday, start_time, end_time, slot_minutes, active\)/);
  assert.match(sql, /if v_open = 0 then/);
  assert.match(sql, /update public\.profiles set role = 'teacher' where id = v_uid/);
  assert.match(sql, /grant execute on function public\.apply_provider_teacher\(text, text, text, jsonb\) to authenticated/);
});

test("a visitor reads the teacher card from a public view, and education opens when one is approved", () => {
  const pagesSql = readFileSync(new URL("../supabase/migrations/20261212230000_teacher_page_and_requests.sql", import.meta.url), "utf8");
  assert.match(pagesSql, /create or replace view public\.public_teacher_pages as/);
  assert.match(sql, /where p\.kind = 'teacher' and p\.approved and p\.active and not p\.is_test/);
  assert.match(pagesSql, /grant select on public\.public_teacher_pages to anon, authenticated/);
  assert.match(sql, /select 'education', \(\s*exists \(select 1 from live where kind = 'teacher'\)/);
  assert.match(api, /rest\/v1\/public_teacher_pages/);
});

test("the education section lists teachers and says so honestly when there are none", () => {
  assert.match(main, /function teacherCards\(\)/);
  assert.match(main, /مدرسين ومدربين/);
  assert.match(main, /مفيش مدرسين معتمدين لسه/);
  assert.match(main, /data-action="provider-apply">سجل كمدرس في وصلة/);
  assert.match(main, /fill\("teachers", \(\) => dataApi\.getPublicTeachers\(\)\)/);
});

test("only the visible path's week is sent", () => {
  // Both the clinic and the teacher group carry a week. Reading the whole form sent every day twice.
  const payload = main.match(/function clinicHoursPayload\(form\)[\s\S]*?\n\}/);
  assert.ok(payload);
  assert.match(payload[0], /data-apply-group\]:not\(\[hidden\]\)/);
});
