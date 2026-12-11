import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const config = readFileSync(new URL("../src/config.js", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const api = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");

test("receipt confirmation is limited to the test backend", () => {
  assert.match(config, /receiptConfirmEnabled:\s*ON_TEST_ALIAS/);
  assert.match(main, /order\.status === "done" && CONFIG\.receiptConfirmEnabled/);
});

test("clinic booking is open on both backends, and the database still owns the gate", () => {
  // Approved by the founder on 12 Dec: booking is live. The gate is the grant on book_clinic_slot, not the bundle.
  assert.match(config, /clinicBookingEnabled:\s*true/);
  assert.match(api, /حجز العيادات غير مفعل حاليًا/);
});

test("loyalty config read fails soft when the RPC is missing", () => {
  assert.match(api, /try \{ return await request\("\/rest\/v1\/rpc\/admin_get_loyalty_config"[^]*?catch \{ return null; \}/);
});
