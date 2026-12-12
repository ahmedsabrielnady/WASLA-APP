import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

// Ahmed (71939237): «ايوة فعل من غير كود دعوة، ولكن أنا أدخل أدي موافقة من عندي».
// A technician can apply without an invite code, and nothing is orderable until the founder approves.

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const api = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");
const ops = readFileSync(new URL("../src/operations.js", import.meta.url), "utf8");
const migrationPath = new URL("../supabase/migrations/20261207090000_provider_apply_open.sql", import.meta.url);
const sql = readFileSync(migrationPath, "utf8");

test("the provider landing invites a new tradesman instead of asking for an invitation", () => {
  assert.match(main, /عندك سباكة أو كهرباء أو نجارة؟/);
  assert.match(main, /سجل كمقدم خدمة في وصلة، واعتمد حسابك، واستقبل طلبات منطقتك/);
  assert.match(main, /الحساب بيتعتمد قبل استقبال الطلبات/);
  assert.doesNotMatch(main, /لو عندك دعوة من فريق وصلة/, "the invite-only wording is gone from the main path");
  assert.match(main, /data-action="provider-invite"/, "the invitation stays as a second, smaller route");
});

test("the application form asks for the trade, the area and a proposed price, and never for a code", () => {
  // The modal and /join share one set of fields, so the assertions read the shared function.
  const start = main.indexOf("function providerApplyFields()");
  assert.ok(start > -1);
  const block = main.slice(start, start + 3200);
  assert.match(main, /<form data-form="provider-apply" novalidate>/);
  assert.match(block, /name="display_name"/);
  assert.match(block, /name="specialty"/);
  assert.match(block, /name="area"/);
  assert.match(block, /name="price"/);
  assert.doesNotMatch(block, /name="code"/, "no invite code in the open application");
  assert.match(block, /الإدارة هي اللي تعتمد السعر النهائي/);
});

test("the applied trades match the approval screen, so an approval always finds its service item", () => {
  const applyList = main.match(/const APPLY_SPECIALTIES = Object\.freeze\(\[([^\]]+)\]\)/);
  assert.ok(applyList, "the applied trades are a named list");
  const applied = applyList[1].split(",").map((value) => value.trim().replace(/^"|"$/g, "")).filter(Boolean);
  const specStart = ops.indexOf("const SECTOR_SPECIALTIES = Object.freeze({");
  assert.ok(specStart > -1, "the approval screen keeps a trades list per sector");
  const approval = ops.slice(specStart, specStart + 1400).match(/maintenance: \[([^\]]+)\]/);
  assert.ok(approval, "the approval screen lists maintenance trades");
  const approvable = approval[1].split(",").map((value) => value.trim().replace(/^"|"$/g, "")).filter(Boolean);
  assert.deepEqual(applied.slice().sort(), approvable.slice().sort());
});

test("the application is a database call, not a client-side role change", () => {
  assert.match(api, /rpc\/apply_provider/);
  assert.match(api, /p_display_name/);
  assert.match(api, /p_specialty/);
  assert.match(api, /p_area/);
  assert.match(api, /p_price/);
  assert.match(main, /dataApi\.applyProvider\(/);
});

test("the database refuses to publish an application on its own", () => {
  assert.ok(existsSync(migrationPath));
  assert.match(sql, /create or replace function public\.apply_provider/);
  assert.match(sql, /security definer/);
  assert.match(sql, /values \(v_uid, 'technician', v_name, v_spec, v_area, false, true, false, p_price\)/,
    "an application lands unapproved, active and not a test row");
  assert.match(sql, /v_role <> 'customer'/);
  assert.match(sql, /create unique index if not exists providers_user_id_key on public\.providers \(user_id\)/);
  assert.match(sql, /proposed_price_egp/);
});

test("a new application pings the owner on Telegram and keeps the in-app notification", () => {
  assert.match(sql, /provider_apply_alert_owner/);
  assert.match(sql, /perform public\.owner_telegram_send\(/);
  assert.match(sql, /create trigger providers_alert_owner_on_apply/);
  assert.match(sql, /if new\.approved or new\.is_test then/);
});
