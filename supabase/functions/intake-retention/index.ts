// Deletes visit-intake images 30 days after the visit is done or cancelled, through the real Storage API, then verifies each deletion and removes the intake rows.
// Called daily by pg_cron (job intake-retention-daily) with the x-retention-secret header, checked against a vault secret through intake_retention_verify. Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (both provided by Supabase). Deploy with verify_jwt off.
export async function handle(req: Request, env: Record<string, string>, f: typeof fetch) {
  const given = req.headers.get("x-retention-secret");
  if (!given) return new Response("unauthorized", { status: 401 });
  const h = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY, "content-type": "application/json" };
  const v = await f(env.SUPABASE_URL + "/rest/v1/rpc/intake_retention_verify", { method: "POST", headers: h, body: JSON.stringify({ p: given }) });
  if (!v.ok || (await v.json()) !== true) return new Response("unauthorized", { status: 401 });
  const c = await f(env.SUPABASE_URL + "/rest/v1/rpc/intake_retention_candidates", { method: "POST", headers: h, body: "{}" });
  if (!c.ok) return new Response("candidates failed", { status: 502 });
  const names: string[] = await c.json();
  const res = { deleted: 0, failed: [] as string[], rows_removed: 0 };
  for (const name of names) {
    const url = env.SUPABASE_URL + "/storage/v1/object/visit-intake/" + name;
    const d = await f(url, { method: "DELETE", headers: h });
    const g = d.ok ? await f(url, { headers: h }) : null;
    if (d.ok && g && g.status >= 400) res.deleted++; else res.failed.push(name);
  }
  const done = await f(env.SUPABASE_URL + "/rest/v1/rpc/intake_retention_finish", { method: "POST", headers: h, body: "{}" });
  if (done.ok) res.rows_removed = await done.json();
  return new Response(JSON.stringify(res), { status: res.failed.length ? 207 : 200, headers: { "content-type": "application/json", "Cache-Control": "no-store" } });
}
declare const Deno: any;
if (typeof Deno !== "undefined") Deno.serve((req: Request) => handle(req, Deno.env.toObject(), fetch));
