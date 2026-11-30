import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const main = read("../src/main.js");
const api = read("../src/supabase.js");

test("the doctor sees a list of recorded procedures with their status", () => {
  assert.match(main, /function doctorProceduresSection\(\)/);
  assert.match(main, /state\.profile\?\.role !== "doctor" \|\| !Array\.isArray\(state\.doctorProcedures\)/);
  assert.match(main, /performed: "منفَّذة", cancelled: "ملغية"/);
  assert.match(main, /مفيش إجراءات مسجَّلة لسه\./);
  assert.match(main, /\+ healthProviderSection\(\) \+ doctorProceduresSection\(\) \+ doctorProcedureRecordSection\(\) \+ medicalNotesSection\(\)/);
});

test("the list reads only the minimum fields and no medical or money columns", () => {
  assert.match(api, /async getDoctorProcedures\(\)/);
  assert.match(api, /select: "id,order_id,status,referral_label,created_at,performed_at,decided_at,procedure:procedure_types\(name\),order:orders\(ref,scheduled_at\)"/);
  assert.doesNotMatch(api, /consultation_procedures\?[^`]*price_snapshot_egp/);
  assert.doesNotMatch(api, /consultation_procedures\?[^`]*note/);
});

test("a missing procedures schema hides the section instead of breaking the doctor page", () => {
  assert.match(api, /if \(\/consultation_procedures\|procedure_types\|schema cache\|relation\/i\.test\(String\(error\?\.message\)\)\) return null;/);
  assert.match(main, /if \(state\.profile\?\.role === "doctor"\) \{\n    try \{ state\.doctorProcedures = await dataApi\.getDoctorProcedures\(\); \} catch \{ state\.doctorProcedures = null; \}/);
});
