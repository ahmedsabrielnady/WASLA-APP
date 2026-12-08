import test from "node:test";
import assert from "node:assert/strict";
import { audit } from "../scripts/grants-lib.mjs";

test("no function a signed-in customer can execute is missing from the allowlist", async () => {
  const { offenders } = await audit();
  assert.deepEqual(
    offenders,
    [],
    `unlisted functions reachable by authenticated: ${offenders.join(", ")}. ` +
      "Revoke them from public, anon, authenticated in a migration, or add them to scripts/grants-allowlist.txt."
  );
});
