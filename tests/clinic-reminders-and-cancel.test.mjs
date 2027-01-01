import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../supabase/migrations/20261229113000_clinic_reminders_and_cancel.sql", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");

// The clinic action handlers moved to their own module; the wiring still has to exist somewhere.
const clinicActions = readFileSync(new URL("../src/views/clinic-actions.js", import.meta.url), "utf8");
const app = main + clinicActions;
const api = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");

test("the two reminder times are written from the appointment, not from a fixed hour", () => {
  assert.match(migration, /new\.scheduled_at - interval '1 day'/);
  assert.match(migration, /new\.scheduled_at - interval '3 hours'/);
});

test("a canceled or finished appointment sends no reminder", () => {
  assert.match(migration, /if new\.status in \('cancelled', 'done'\) then/);
  assert.match(migration, /set canceled_at = now\(\)/);
  const due = migration.slice(migration.indexOf("create or replace function public.clinic_reminders_due"));
  assert.match(due, /r\.sent_at is null/);
  assert.match(due, /r\.canceled_at is null/);
  assert.match(due, /o\.status in \('new', 'confirmed'\)/);
  assert.match(due, /o\.scheduled_at > now\(\)/);
});

test("giving the appointment back is the patient's own, and only before it starts", () => {
  assert.match(migration, /where id = p_order and customer_id = v_uid and sector = 'clinic'/);
  assert.match(migration, /if v_row\.scheduled_at is not null and v_row\.scheduled_at <= now\(\) then/);
  assert.match(migration, /set status = 'cancelled'/);
});

test("the clinic is told the slot is free again", () => {
  assert.match(migration, /insert into public\.notifications \(user_id, kind, ref_id, info\)/);
  assert.match(migration, /from public\.providers p where p\.id = v_row\.provider_id/);
});

test("the patient is asked before the appointment is given up", () => {
  assert.match(main, /data-action="pat-cancel-ask"/);
  assert.match(main, /data-action="pat-cancel-yes"/);
  assert.match(main, /data-action="pat-cancel-no"/);
  const yes = app.slice(app.indexOf('if (action === "pat-cancel-yes")'), main.indexOf('if (action === "pat-arrive")'));
  assert.match(yes, /clinicPatientCancelAppointment/);
  assert.match(api, /rpc\/clinic_patient_cancel_appointment/);
});

test("no phone notification is promised before a sender exists", () => {
  const view = main.slice(main.indexOf("const canGiveBack"), main.indexOf("const giveBack"));
  assert.doesNotMatch(view, /هنبعتلك|رسالة على موبايلك|إشعار على موبايلك/);
});
