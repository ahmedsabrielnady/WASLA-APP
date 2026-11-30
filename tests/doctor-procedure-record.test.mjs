import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const main = read("../src/main.js");
const api = read("../src/supabase.js");

test("the doctor marks each booking procedure performed or cancelled", () => {
  assert.match(main, /function doctorProcedureRecordSection\(\)/);
  assert.match(main, /data-action="doctor-load-procedures"/);
  assert.match(main, /value="performed" checked> منفَّذ/);
  assert.match(main, /value="cancelled"> ملغي/);
  assert.match(main, /data-action="doctor-save-procedures"/);
});

test("saving sends the marked arrays to the guarded RPC and nothing else", () => {
  assert.match(main, /action === "doctor-save-procedures"/);
  assert.match(main, /await dataApi\.doctorRecordVisitOutcome\(orderId, performed, cancelled, false\);/);
  assert.match(main, /if \(!performed\.length && !cancelled\.length\) throw new Error\("علّم إجراء واحد على الأقل\."\);/);
  assert.match(api, /async getOrderProcedures\(orderId\)/);
  assert.match(api, /select: "id,status,referral_label,procedure:procedure_types\(name\)"/);
});

test("no fee or price is read or sent by the recording screen", () => {
  assert.doesNotMatch(api, /getOrderProcedures[\s\S]{0,400}price_snapshot_egp/);
  assert.doesNotMatch(api, /getOrderProcedures[\s\S]{0,400}fee_snapshot_egp/);
  assert.match(main, /\+ doctorProceduresSection\(\) \+ doctorProcedureRecordSection\(\) \+ medicalNotesSection\(\)/);
});
