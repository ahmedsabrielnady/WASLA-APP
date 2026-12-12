import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Ahmed, 12 Dec: he is recruiting dentists on reels, and /join offered six trades only — a doctor who
// tapped sign up had nowhere to go. A clinic now applies from the same page: same approval, same admin
// screen, plus its week, which becomes the bookable slots once the founder approves.

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const api = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");
const sql = readFileSync(new URL("../supabase/migrations/20261212120000_clinic_provider_apply.sql", import.meta.url), "utf8");

test("the signup offers a clinic path next to the trades, with the parent's specialties", () => {
  const list = main.match(/const APPLY_CLINIC_SPECIALTIES = Object\.freeze\(\[([^\]]+)\]\)/);
  assert.ok(list, "the clinic specialties are a named list");
  const specialties = list[1].split(",").map((value) => value.trim().replace(/^"|"$/g, "")).filter(Boolean);
  for (const name of ["أسنان", "جلدية", "باطنة", "أطفال", "عيون", "أنف وأذن", "نساء وتوليد", "عظام"]) {
    assert.ok(specialties.includes(name), `${name} is offered`);
  }
  assert.match(main, /<option value="clinic">عيادة \(دكتور\)<\/option>/);
});

test("choosing the clinic swaps in its own specialty, area and the week, day by day", () => {
  const start = main.indexOf("function providerApplyFields()");
  const block = main.slice(start, start + 3200);
  assert.match(block, /data-apply-trade/);
  assert.match(block, /data-apply-group="technician"/);
  assert.match(block, /data-apply-group="clinic" hidden/);
  assert.match(block, /name="clinic_specialty"/);
  assert.match(block, /name="clinic_area"/);
  assert.match(block, /مواعيد العيادة في الأسبوع/);
  // One row per day, each with an open switch and two times, so a closed day is possible.
  const rows = main.match(/function clinicHoursRows\(\)[\s\S]*?\n\}/);
  assert.ok(rows, "the week rows are built in one place");
  assert.match(rows[0], /data-hours-row data-weekday="\$\{weekday\}"/);
  assert.match(rows[0], /data-hours-open checked/);
  assert.match(rows[0], /data-hours-start/);
  assert.match(rows[0], /data-hours-end/);
  assert.match(rows[0], /WEEKDAYS_AR\.map/);
});

test("a closed day travels as closed with no times, and the client refuses a week with nothing open", () => {
  const payload = main.match(/function clinicHoursPayload\(form\)[\s\S]*?\n\}/);
  assert.ok(payload, "the payload is built in one place");
  assert.match(payload[0], /closed: !open/);
  assert.match(payload[0], /start: open \?/);
  assert.match(main, /اختار يوم واحد على الأقل العيادة فاتحة فيه\./);
});

test("the clinic application is a database call, not a client-side role change", () => {
  assert.match(api, /rpc\/apply_provider_clinic/);
  assert.match(api, /p_hours: week/);
  assert.match(api, /weekday: Number\(day\?\.weekday\)/);
  assert.match(main, /await dataApi\.applyProviderClinic\(\{ display_name: displayName, specialty, area, hours \}\)/);
  assert.match(main, /const hours = isClinic \|\| isTeacher \? clinicHoursPayload\(form\) : null;/);
});

test("the function creates a doctor row that is not approved, keeps the week, and asks for one open day", () => {
  assert.match(sql, /create or replace function public\.apply_provider_clinic\(/);
  assert.match(sql, /security definer/);
  assert.match(sql, /insert into public\.providers \(user_id, kind, display_name, specialty, area, approved, active, is_test\)\s*values \(v_uid, 'doctor', v_name, v_spec, v_area, false, true, false\)/);
  assert.match(sql, /insert into public\.provider_schedules \(provider_id, weekday, start_time, end_time, slot_minutes, active\)/);
  assert.match(sql, /if v_open = 0 then/);
  assert.match(sql, /update public\.profiles set role = 'doctor' where id = v_uid/);
  assert.match(sql, /revoke all on function public\.apply_provider_clinic\(text, text, text, jsonb\) from public/);
  assert.match(sql, /grant execute on function public\.apply_provider_clinic\(text, text, text, jsonb\) to authenticated/);
  assert.doesNotMatch(sql, /grant execute on function public\.apply_provider_clinic[\s\S]{0,80}to anon/);
});

test("an empty clinic section says so honestly instead of drawing a blank page", () => {
  assert.match(main, /مفيش عيادات معتمدة لسه/);
  assert.match(main, /data-action="provider-apply">سجل عيادتك في وصلة/);
  // The section still closes itself when the database says the sector has nothing (sector_availability).
  assert.match(main, /if \(sectorComingSoon\("clinic"\)\) return comingSoonPanel\("حجز العيادات"/);
});

test("the path not being filled cannot block the submit button", () => {
  // A hidden field still counts as required. Before this, pressing «إرسال طلب الانضمام» on the clinic
  // path did nothing at all: validation stopped on the empty technician price field and returned silently.
  const rows = main.match(/function clinicHoursRows\(\)[\s\S]*?\n\}/);
  assert.ok(rows);
  assert.match(rows[0], /data-hours-open checked disabled/);
  assert.match(rows[0], /data-hours-start aria-label="من" disabled/);
  const fields = main.slice(main.indexOf("function providerApplyFields()"), main.indexOf("function providerApplyFields()") + 3200);
  assert.match(fields, /name="clinic_specialty" disabled/);
  assert.match(fields, /name="clinic_area"[^>]*disabled/);
  const toggle = main.match(/if \(event\.target\.matches\?\.\("\[data-apply-trade\]"\)\)[\s\S]*?return;/);
  assert.ok(toggle, "the trade switch is handled in one place");
  assert.match(toggle[0], /el\.disabled = !active/);
  assert.match(toggle[0], /group\.hidden = !active/);
});
