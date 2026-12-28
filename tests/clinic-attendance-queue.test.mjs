import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../supabase/migrations/20261228250000_clinic_attendance_queue.sql", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const api = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");

test("a visit carries the time the patient actually arrived, not a flag", () => {
  assert.match(migration, /add column if not exists arrived_at timestamptz/);
  assert.doesNotMatch(migration, /add column if not exists arrived boolean/);
});

test("the queue is the people standing there, ordered by newborn then arrival", () => {
  assert.match(migration, /where t\.arrived_at is not null and t\.status <> 'done'/);
  assert.match(migration, /order by t\.pr desc, t\.arrived_at asc, t\.id asc/);
  assert.match(migration, /when t\.arrived_at is not null then 'waiting'/);
  assert.match(migration, /else 'expected' end/);
});

test("someone who walked in without booking has a place in the queue", () => {
  assert.match(migration, /create or replace function public\.clinic_staff_add_walkin\(/);
  assert.match(migration, /walkin_name text/);
  assert.match(migration, /alter column customer_id drop not null/);
  // No medical field is ever written by the secretary: a name, an optional phone, a newborn flag.
  const fn = migration.slice(migration.indexOf("function public.clinic_staff_add_walkin("), migration.indexOf("function public.clinic_patient_arrive("));
  assert.doesNotMatch(fn, /complaint|diagnos|prescri/i);
});

test("«نادي» calls the arrived person at the head, and nobody else", () => {
  assert.match(migration, /create or replace function public\.clinic_staff_call_next\(/);
  assert.match(migration, /and o\.arrived_at is not null/);
  assert.match(migration, /order by coalesce\(o\.priority_newborn, false\) desc, o\.arrived_at asc/);
  assert.match(main, /data-action="q-call"/);
  assert.match(main, />نادي</);
});

test("the secretary's screen has two lists and no confirm button", () => {
  const view = main.slice(main.indexOf("function queueView()"), main.indexOf("// A slot on a phone reads like a clock"));
  assert.match(view, /في الطابور/);
  assert.match(view, /متوقعين النهارده/);
  assert.match(view, /data-action="q-arrive"/);
  assert.match(view, /data-action="walkin-open"/);
  assert.doesNotMatch(view, /تأكيد الموعد/);
  assert.doesNotMatch(view, /data-action="q-next"/);
});

test("the patient can say he arrived from his own phone", () => {
  assert.match(migration, /create or replace function public\.clinic_patient_arrive\(p_order uuid\)/);
  assert.match(migration, /where id = p_order and customer_id = v_uid and sector = 'clinic'/);
  assert.match(main, /data-action="pat-arrive"/);
  assert.match(api, /rpc\/clinic_patient_arrive/);
});

test("the queue still carries no medical data and no booked patient's phone", () => {
  const fn = migration.slice(migration.indexOf("create or replace function public.clinic_staff_queue()"), migration.indexOf("function public.clinic_staff_arrive("));
  assert.doesNotMatch(fn, /notes|complaint|prescri|diagnos/i);
  assert.match(fn, /case when o\.customer_id is null then o\.walkin_phone else null end/);
});
