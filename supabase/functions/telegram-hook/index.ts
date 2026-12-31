const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

async function rpc(name: string, args: unknown) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" },
    body: JSON.stringify(args ?? {}),
  });
  const t = await r.text();
  try { return JSON.parse(t); } catch { return t; }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  let update: any = null;
  try {
    const secret = String(await rpc("intake_webhook_secret", {}));
    const got = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
    if (!secret || got !== secret) return new Response("forbidden", { status: 403 });
    update = await req.json();
    const text = String(update?.message?.text ?? "");
    const chat = update?.message?.chat?.id;
    const start = text.match(/^\/start\s+([0-9a-f]{24})$/);
    if (start && chat) {
      const bound = await rpc("customer_bind_token", { p_chat: String(chat), p_token: start[1] });
      return Response.json({ ok: true, res: bound });
    }
    // A merchant links their own Telegram from the app: an 8-character uppercase code from
    // provider_telegram_link_code(). Kept separate from the 24-hex customer bind token above, so
    // neither path can swallow the other's message. Everything else still goes to
    // telegram_handle_update exactly as before.
    // A provider who found the bot by name and pressed Start sends "/start" with no code. That used to fall
    // through to the customer intake and answer him with a customer welcome, which tells him nothing about
    // the link he was trying to make. He gets the instruction instead; the customer line stays one line.
    if (/^\/start\s*$/.test(text) && chat) {
      await rpc("telegram_send_to", {
        p_chat: String(chat),
        p_text: "لو انت مقدم خدمة على وصلة: اربط حسابك من لوحة مقدم الخدمة — الزرار اسمه «فعّل إشعارات الطلب»، وهو اللي بيعمل كود الربط.\nولو بتدور على خدمة، اكتب اللي محتاجه هنا وهنساعدك.",
      });
      return Response.json({ ok: true, res: "provider-hint" });
    }
    const merchant = text.match(/^(?:\/start\s+)?([A-Z0-9]{8})$/);
    if (merchant && chat) {
      const linked = await rpc("telegram_link_chat", { p_code: merchant[1], p_chat: chat });
      const done = linked === true || linked === "true";
      await rpc("telegram_send_to", {
        p_chat: String(chat),
        p_text: done
          ? "تم ربط تيليجرام. هيوصلك تنبيه هنا لما يتسند لك طلب جديد."
          : "الكود غير صحيح أو انتهت صلاحيته. اطلب كود جديد من لوحة مقدم الخدمة.",
      });
      return Response.json({ ok: true, linked: done });
    }
    const res = await rpc("telegram_handle_update", { p_update: update });
    return Response.json({ ok: true, res });
  } catch (e) {
    try {
      await fetch(`${SUPABASE_URL}/rest/v1/intake_hook_errors`, {
        method: "POST",
        headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ update_id: update?.update_id ?? null, error: String(e).slice(0, 800) }),
      });
    } catch (_e) { /* never fail the hook */ }
    return Response.json({ ok: false }, { status: 200 });
  }
});
