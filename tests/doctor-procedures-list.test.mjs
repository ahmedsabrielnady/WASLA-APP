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
  // The row columns are listed once and reused, so the embed and the plain fallback cannot drift apart.
  assert.match(api, /const cols = "id,order_id,status,referral_label,created_at,performed_at,decided_at"/);
  assert.match(api, /select: cols \+ ",procedure:procedure_types\(name\)"/);
  assert.match(api, /select: cols,/);
  assert.doesNotMatch(api, /consultation_procedures\?[^`]*price_snapshot_egp/);
  assert.doesNotMatch(api, /consultation_procedures\?[^`]*note/);
});

test("a missing procedures schema hides the section instead of breaking the doctor page", () => {
  const fn = api.slice(api.indexOf("async getDoctorProcedures()"), api.indexOf("async getCourses("));
  // The embed can fail on policy or a missing relation; the plain read is the fallback and a second failure means no section.
  assert.match(fn, /catch \{\n      \/\/ Embeds can fail[\s\S]*?select: cols,/);
  assert.match(fn, /catch \{\n        return null;\n      \}/);
  assert.match(main, /if \(state\.profile\?\.role === "doctor"\) \{\n    try \{ state\.doctorProcedures = await dataApi\.getDoctorProcedures\(\); \} catch \{ state\.doctorProcedures = null; \}/);
});
