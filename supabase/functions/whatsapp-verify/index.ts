// wasla-test ONLY. WhatsApp reverse verification: the customer messages Wasla's number first,
// so no business-initiated (paid) message is ever sent. We only receive the webhook.
// Meta signs every delivery with X-Hub-Signature-256 = sha256 HMAC of the raw body using the app secret.
const SB = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const APP_SECRET = Deno.env.get("WHATSAPP_APP_SECRET") ?? "";
const VERIFY_TOKEN = Deno.env.get("WHATSAPP_VERIFY_TOKEN") ?? "";

async function rpc(name: string, body: Record<string, unknown>) {
  const r = await fetch(`${SB}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: KEY, authorization: `Bearer ${KEY}`, "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!r.ok) throw new Error(`${name} ${r.status}`);
  return r.json();
}

function hex(bytes: ArrayBuffer) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// Constant-time check of Meta's signature over the exact bytes we received.
async function signatureOk(raw: string, header: string) {
  if (!APP_SECRET || !header) return false;
  const expected = "sha256=" + hex(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", new TextEncoder().encode(APP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), new TextEncoder().encode(raw)));
  return same(expected.toLowerCase(), header.trim().toLowerCase());
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  // Meta's one-time webhook handshake. The token is ours, held as a function secret.
  if (req.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge") ?? "";
    if (mode === "subscribe" && VERIFY_TOKEN && token && same(token, VERIFY_TOKEN)) return new Response(challenge, { status: 200 });
    return new Response("forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("ok");

  const raw = await req.text();
  if (!(await signatureOk(raw, req.headers.get("x-hub-signature-256") ?? ""))) return new Response("forbidden", { status: 401 });

  try {
    const payload = JSON.parse(raw);
    const results: unknown[] = [];
    for (const entry of payload?.entry ?? []) {
      for (const change of entry?.changes ?? []) {
        for (const msg of change?.value?.messages ?? []) {
          const from = String(msg?.from ?? "").replace(/\D/g, "");
          const text = String(msg?.text?.body ?? "");
          const code = text.match(/\b(\d{6})\b/)?.[1] ?? "";
          if (!from || !code) continue;
          results.push(await rpc("whatsapp_confirm_code", { p_phone: from, p_code: code }));
        }
      }
    }
    // Meta only needs a 200. Never echo codes or numbers back.
    return Response.json({ ok: true, handled: results.length });
  } catch (_e) {
    return new Response("ok");
  }
});
