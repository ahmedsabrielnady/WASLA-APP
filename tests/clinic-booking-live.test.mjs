import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

const main = read("../src/main.js");
const api = read("../src/supabase.js");
const config = read("../src/config.js");
const migration = read("../supabase/migrations/20261212000000_clinic_booking_live.sql");

test("the public doctor list comes from the anonymous-readable view, so a visitor sees doctors", () => {
  assert.match(main, /soft\(\(\) => dataApi\.getPublicDoctors\(\), \[\]\)/);
  assert.match(api, /\/rest\/v1\/public_doctors\?/);
  assert.match(api, /token: null/);
});

test("weekly hours are read from a public function, not from the schedules table", () => {
  assert.match(api, /rpc\/clinic_doctor_hours/);
  assert.match(migration, /create or replace function public\.clinic_doctor_hours\(\)/);
  assert.match(migration, /grant execute on function public\.clinic_doctor_hours\(\) to anon, authenticated/);
  assert.match(migration, /p\.kind = 'doctor'[\s\S]*p\.approved[\s\S]*p\.active[\s\S]*not p\.is_test/);
});

test("the doctor card shows name, specialty, area and the weekly hours", () => {
  assert.match(main, /function clinicHoursText\(providerId\)/);
  assert.match(main, /data-doctor-hours/);
  assert.match(main, /\$\{d\.area \? ` · \$\{escapeHTML\(d\.area\)\}` : ""\}/);
  assert.match(main, /المواعيد لسه مش منشورة|مواعيد العيادة لسه مش منشورة/);
});

test("a doctor is bookable without any fee: the price is settled at the clinic", () => {
  assert.match(main, /const bookable = Boolean\(hours\)/);
  assert.doesNotMatch(main, /const bookable = Boolean\(d\.clinic_fee_egp\)/);
  assert.match(main, /الدفع في العيادة/);
});

test("booking and appointment status are open to signed-in users only, never anonymous", () => {
  assert.match(migration, /grant execute on function public\.book_clinic_slot\(uuid, timestamp with time zone, text, text\) to authenticated/);
  assert.match(migration, /revoke all on function public\.book_clinic_slot\(uuid, timestamp with time zone, text, text\) from public, anon/);
  assert.match(migration, /grant execute on function public\.doctor_set_appointment_status\(uuid, text, text\) to authenticated/);
  assert.match(migration, /revoke all on function public\.doctor_set_appointment_status\(uuid, text, text\) from public, anon/);
});

test("the queue number is only read through the owner's tracking call", () => {
  assert.match(api, /rpc\/my_order_tracking|my_order_tracking/);
  assert.match(main, /tracking\.queue_arrived = Boolean\(q\.arrived\)/);
  assert.match(main, /tracking\.queue_arrived && Number\.isFinite\(Number\(tracking\.queue_position\)\)/);
});

test("there is no payment step on the clinic path", () => {
  const sec = main.slice(main.indexOf("function clinicSection()"), main.indexOf("function sessionModeLabel"));
  assert.doesNotMatch(sec, /pay|payment|فيزا|visa/i);
  assert.match(sec, /مفيش أي دفع جوه وصلة/);
});
