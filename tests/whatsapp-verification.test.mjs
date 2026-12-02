import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const fn = readFileSync("supabase/functions/whatsapp-verify/index.ts", "utf8");
const sql = readFileSync("supabase/drafts/20261202000100_whatsapp_verification.sql", "utf8");

test("webhook verifies Meta's X-Hub-Signature-256 over the raw body before parsing", () => {
  assert.match(fn, /x-hub-signature-256/i);
  assert.match(fn, /crypto\.subtle\.sign\("HMAC"/);
  assert.match(fn, /hash: "SHA-256"/);
  const rawIdx = fn.indexOf("await req.text()");
  const parseIdx = fn.indexOf("JSON.parse(raw)");
  assert.ok(rawIdx > -1 && parseIdx > rawIdx, "raw body is read before JSON.parse");
  assert.match(fn, /if \(!\(await signatureOk\(raw, .*\)\)\) return new Response\("forbidden", \{ status: 401 \}\)/);
});

test("reverse verification never sends a business-initiated message", () => {
  assert.doesNotMatch(fn, /graph\.facebook\.com/);
  assert.doesNotMatch(fn, /api\.whatsapp\.com/);
});

test("codes expire, are attempt-capped, hashed, and rate limited per number", () => {
  assert.match(sql, /interval '10 minutes'/);
  assert.match(sql, /attempts >= 5/);
  assert.match(sql, /extensions\.digest\(v_code, 'sha256'\)/);
  assert.match(sql, /interval '60 seconds'/);
  assert.match(sql, /v_hour >= 3/);
  assert.match(sql, /interval '24 hours'/);
});

test("only the issue and status helpers are callable from the browser", () => {
  assert.match(sql, /grant execute on function public\.whatsapp_issue_code\(text\) to anon, authenticated, service_role/);
  assert.match(sql, /revoke all on function public\.whatsapp_confirm_code\(text, text\) from public, anon, authenticated/);
  assert.match(sql, /revoke all on public\.whatsapp_verification_codes from anon, authenticated/);
  assert.match(sql, /revoke all on public\.verified_phones from anon, authenticated/);
  assert.doesNotMatch(sql, /grant execute on function public\.whatsapp_confirm_code[^;]*to [^;]*anon/);
});

test("no phone numbers are hardcoded in the verification build", () => {
  assert.doesNotMatch(fn, /\+?\d{10,15}/);
  assert.doesNotMatch(sql, /\b20\d{10}\b/);
});
