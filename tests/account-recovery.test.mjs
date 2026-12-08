import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderOperationsView } from "../src/operations.js";

const migration = readFileSync(
  new URL("../supabase/migrations/20261208170000_account_recovery_request.sql", import.meta.url),
  "utf8"
);
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");

test("a signed-out visitor can ask, and only a signed-out visitor", () => {
  assert.match(migration, /grant execute on function public\.account_recovery_create\(text, text\) to anon/);
  assert.match(migration, /revoke all on function public\.account_recovery_create\(text, text\) from public, authenticated/);
});

test("the queue cannot be used to find out who has an account", () => {
  // One answer either way: the reference comes back whether or not the identifier matched.
  assert.match(migration, /return v_ref;/);
  assert.doesNotMatch(migration, /raise exception 'مفيش حساب/);
  // And it cannot be flooded from one place.
  assert.match(migration, /if v_same >= 3 then/);
  assert.match(migration, /if v_total >= 40 then/);
});

test("the request carries the account it belongs to", () => {
  assert.match(migration, /matched_user_id uuid references auth\.users/);
  assert.match(migration, /left join public\.profiles p on p\.id = r\.matched_user_id/);
  assert.match(migration, /if not public\.is_staff\(\) then/);
});

test("the sign-in sheet offers the path, and promises no time", () => {
  assert.match(main, /data-action="account-recovery"/);
  assert.match(main, /data-form="account-recovery"/);
  assert.match(main, /مش قادر تدخل حسابك؟/);
  assert.match(main, /ومش بيتم في الحال/);
});

test("staff see the request with the account beside it", () => {
  const html = renderOperationsView({
    profile: { role: "admin", display_name: "أحمد" },
    accountRecovery: [
      { id: "r1", ref: "RC-ABC123", identifier: "01012345678", matched: true, account_name: "منى", account_phone: "01012345678", account_role: "customer", note: "نسيت كلمة السر", created_at: "2026-12-08T08:00:00Z" },
      { id: "r2", ref: "RC-DEF456", identifier: "01111111111", matched: false, note: "مش عارف", created_at: "2026-12-08T09:00:00Z" }
    ]
  });
  assert.match(html, /طلبات استعادة الحساب/);
  assert.match(html, /RC-ABC123/);
  assert.match(html, /منى · 01012345678 · عميل/);
  assert.match(html, /مفيش حساب مطابق للرقم أو البريد ده/);
  assert.match(html, /data-action="account-recovery-close" data-id="r1"/);
});

test("a customer never sees the recovery queue", () => {
  const html = renderOperationsView({ profile: { role: "customer" }, accountRecovery: [] });
  assert.doesNotMatch(html, /طلبات استعادة الحساب/);
});
