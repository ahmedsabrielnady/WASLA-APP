// Reads the migration history and works out which public functions a signed-in customer can execute.
//
// Why this exists: the project grants EXECUTE on every new public function to `authenticated` by
// default (schema default privileges), so a function the app never calls is still reachable from any
// signed-in browser. That is how the bot helpers, the courier bot commands and the owner's send
// funnel were exposed until 2026-12-08. This scan is the offline guard the build runs; the live
// database ACLs remain the source of truth.
//
// Rules, applied in file order across supabase/migrations/*.sql:
//   create [or replace] function public.x(...)                    -> open (PUBLIC gets EXECUTE)
//   revoke ... on function public.x(...) from public|anon|auth...  -> closed
//   grant execute on function public.x(...) to authenticated|...   -> open
// A function that ends up open is allowed only when the app calls it (rest/v1/rpc/<name> anywhere
// in src/ or functions/) or when it is listed in scripts/grants-allowlist.txt.

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = fileURLToPath(new URL("..", import.meta.url));

async function walkJs(directory, out = []) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) await walkJs(full, out);
    else if (/\.(m?js)$/.test(entry.name)) out.push(full);
  }
  return out;
}

export async function appRpcNames(root = DEFAULT_ROOT) {
  const files = [...(await walkJs(join(root, "src"))), ...(await walkJs(join(root, "functions")))];
  const names = new Set();
  for (const file of files) {
    const text = await readFile(file, "utf8");
    for (const match of text.matchAll(/rest\/v1\/rpc\/([a-z0-9_]+)/g)) names.add(match[1]);
  }
  return names;
}

export async function allowlist(root = DEFAULT_ROOT) {
  const text = await readFile(join(root, "scripts", "grants-allowlist.txt"), "utf8").catch(() => "");
  const names = new Set();
  for (const line of text.split("\n")) {
    const name = line.split("#")[0].trim();
    if (name) names.add(name);
  }
  return names;
}

export async function functionStates(root = DEFAULT_ROOT) {
  const directory = join(root, "supabase", "migrations");
  const files = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
  const state = new Map();
  const grantedTo = (list) => /(^|,)\s*(public|anon|authenticated)\b/.test(list.toLowerCase());

  for (const file of files) {
    const text = await readFile(join(directory, file), "utf8");
    const events = [];
    for (const match of text.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.([a-z0-9_]+)\s*\(/gi)) {
      events.push([match.index, "open", match[1]]);
    }
    for (const match of text.matchAll(/revoke\s+(?:all|execute)\s+on\s+function\s+public\.([a-z0-9_]+)\s*\([^;]*?\)\s*from\s+([^;]+);/gi)) {
      if (grantedTo(match[2])) events.push([match.index, "closed", match[1]]);
    }
    for (const match of text.matchAll(/grant\s+execute\s+on\s+function\s+public\.([a-z0-9_]+)\s*\([^;]*?\)\s*to\s+([^;]+);/gi)) {
      if (grantedTo(match[2])) events.push([match.index, "open", match[1]]);
    }
    events.sort((a, b) => a[0] - b[0]);
    for (const [, kind, name] of events) state.set(name, kind);
  }
  return state;
}

export async function audit(root = DEFAULT_ROOT) {
  const states = await functionStates(root);
  const rpc = await appRpcNames(root);
  const allow = await allowlist(root);
  const open = [];
  const offenders = [];
  for (const [name, state] of states) {
    if (state !== "open") continue;
    open.push(name);
    if (!rpc.has(name) && !allow.has(name)) offenders.push(name);
  }
  return { open: open.sort(), offenders: offenders.sort(), rpc, allow };
}
