// Fails the build when a public function a signed-in customer can execute is neither an app RPC nor
// an explicit entry in scripts/grants-allowlist.txt. See scripts/grants-lib.mjs for the rules.
import { audit } from "./grants-lib.mjs";

const { open, offenders, rpc, allow } = await audit();

if (offenders.length) {
  process.stderr.write(
    "\nThese functions can be executed by any signed-in customer, the app does not call them,\n" +
      "and they are not on the allowlist:\n\n" +
      offenders.map((name) => `  public.${name}`).join("\n") +
      "\n\nClose the function in a migration:\n" +
      "  revoke all on function public.<name>(<args>) from public, anon, authenticated;\n" +
      "  grant execute on function public.<name>(<args>) to service_role;\n" +
      "or, if a signed-in customer is meant to reach it, add it to scripts/grants-allowlist.txt\n" +
      "with a one-line reason.\n\n"
  );
  process.exit(1);
}

process.stdout.write(
  `Function grants: ${open.length} authenticated-executable functions, all app RPCs (${rpc.size}) or allowlisted (${allow.size}).\n`
);
