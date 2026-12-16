import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const router = readFileSync(new URL("../src/router.js", import.meta.url), "utf8");
const sql = readFileSync(new URL("../supabase/migrations/20261216120000_licensed_agencies.sql", import.meta.url), "utf8");

function agencyBlock() {
  const start = main.indexOf("function agencyPageView()");
  const end = main.indexOf("function educationSection()");
  assert.ok(start > -1 && end > start, "agencyPageView is defined");
  return main.slice(start, end);
}

test("the agency page carries the licence facts, the rights, the complaints line and the report button", () => {
  const block = agencyBlock();
  for (const label of ["رقم الترخيص", "تاريخ إصدار الترخيص", "تاريخ انتهاء الترخيص", "عنوان المكتب المرخص", "آخر تحقق من الترخيص"]) {
    assert.ok(block.includes(label), "licence field on screen: " + label);
  }
  assert.match(block, /وصلة بتعرض بيانات الترخيص بس/, "says Wasla only displays the licence data");
  assert.match(block, /١٪ من أجر أول سنة/, "the 1% ceiling");
  assert.match(block, /بعد ما يتحقق التشغيل الفعلي/, "only after actual employment");
  assert.match(block, /أي مبلغ غير كده خارج القانون/);
  assert.match(block, /نسخة من عقد العمل قبل السفر/);
  assert.match(block, /إيصال/);
  assert.match(block, /حجز جواز السفر ممنوع/);
  assert.match(block, /الإدارة العامة لشركات إلحاق العمالة بوزارة العمل/);
  assert.match(block, /جهاز حماية المستهلك/);
  assert.match(block, /الشركة طلبت مني فلوس/);
  assert.match(block, /وُعدت بتأشيرة/);
  assert.match(block, /تجريبي في بيئة الاختبار/, "labelled as a test-environment page");
});

test("the agency page offers nothing to order, apply for, upload or pay", () => {
  const block = agencyBlock();
  for (const forbidden of ["قدّم الآن", "سفر مضمون", "type=\"file\"", "نوع الوظيفة", "الراتب", "الوظائف", "تأشيرات", "data-form=\"agency-apply\""]) {
    assert.ok(!block.includes(forbidden), "must not contain: " + forbidden);
  }
  assert.ok(!/data-form="(teacher-request|clinic-book|delivery-request|nursing-request)"/.test(block), "no request/booking form on the agency page");
  assert.ok(!/data-action="(add-cart|checkout|service-order)"/.test(block), "no cart or checkout action on the agency page");
  assert.ok(!/<input[^>]+name="(phone|passport|national_id|file)"/.test(block), "no identity or document field");
});

test("the route exists and the page reads from the public view with no token", () => {
  assert.match(router, /view: "agency", agency: agency\[1\]/);
  assert.match(router, /\?agency=/);
  assert.match(router, /agencyQuery/);
  const supabase = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");
  assert.match(supabase, /public_agencies\?/);
  assert.match(supabase, /async reportAgency/);
  assert.match(supabase, /rpc\/agency_report/);
});

test("an agency can never be ordered, booked or given a file", () => {
  // Not a providers row at all: the FK from orders to providers means no order can point at an agency.
  assert.match(sql, /create table if not exists public\.agencies/);
  assert.doesNotMatch(sql, /insert into public\.providers/i, "the migration never creates a provider row");
  // Defensive trigger, and no storage policy or bucket for agency documents.
  assert.match(sql, /providers_block_agency_kind/);
  assert.match(sql, /الوكالات مش مقدم خدمة قابل للطلب/);
  assert.doesNotMatch(sql, /storage\.buckets/i, "no bucket for agency documents");
  assert.doesNotMatch(sql, /create policy[\s\S]{0,80}storage\.objects/i);
  // The report function takes a reason only.
  assert.match(sql, /create or replace function public\.agency_report\(p_slug text, p_reason text\)/);
  assert.match(sql, /check \(reason in \('money', 'visa'\)\)/);
  assert.doesNotMatch(sql, /agency_reports[\s\S]{0,200}(attachment|file_path|document)/i);
});

test("the placeholder is unmistakably fake", () => {
  assert.match(sql, /وكالة تجريبية — بيانات وهمية/);
  assert.match(sql, /TEST-0000-0000/);
  assert.match(sql, /عنوان تجريبي/);
});

test("a pasted agency link loads its data at boot, like a teacher link", () => {
  assert.match(main, /initialRoute\.view === "agency" && initialRoute\.agency\) applyRoute\(\{ view: "agency", agency: initialRoute\.agency \}\)/);
});
