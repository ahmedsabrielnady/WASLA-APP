// Channel intake: turns a message that arrived on a chat channel into the same «اطلب أي حاجة» request
// the website creates, and keeps the reply in the same chat. Telegram is the adapter today; a WhatsApp
// webhook posts the same normalized body here and nothing else changes.
//
// The bot token never leaves the server: it is read through a service-role-only database function,
// used for getFile and the download, and is never returned to a caller or written to a row.
const SB = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const BUCKET = "custom-requests";

async function rpc(name: string, body: Record<string, unknown>) {
  const r = await fetch(SB + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: { apikey: KEY, authorization: "Bearer " + KEY, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(name + " " + r.status);
  return r.json();
}

function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function fetchTelegramFile(token: string, fileId: string): Promise<Uint8Array> {
  const info = await (await fetch("https://api.telegram.org/bot" + token + "/getFile", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ file_id: fileId }),
  })).json();
  const path = info?.result?.file_path;
  if (!path) throw new Error("no file_path");
  const file = await fetch("https://api.telegram.org/file/bot" + token + "/" + path);
  if (!file.ok) throw new Error("download " + file.status);
  return new Uint8Array(await file.arrayBuffer());
}

async function store(bytes: Uint8Array, ext: string, contentType: string): Promise<string> {
  const folder = crypto.randomUUID();
  const path = folder + "/" + Date.now() + "-" + crypto.randomUUID().slice(0, 8) + "." + ext;
  const r = await fetch(SB + "/storage/v1/object/" + BUCKET + "/" + path, {
    method: "POST",
    headers: { apikey: KEY, authorization: "Bearer " + KEY, "content-type": contentType },
    body: bytes,
  });
  if (!r.ok) throw new Error("upload " + r.status);
  return path;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  try {
    const secret = String(await rpc("telegram_hook_secret", {}));
    if (!secret || !same(req.headers.get("x-wasla-hook") ?? "", secret)) return new Response("forbidden", { status: 403 });

    const body = await req.json();
    const channel = String(body?.channel ?? "");
    const external = String(body?.external_id ?? "");
    if (!channel || !external) return Response.json({ ok: false, error: "channel and external_id required" }, { status: 400 });

    const media: Record<string, unknown> = {};
    const photoIds: string[] = Array.isArray(body?.photo) ? body.photo.map(String).filter(Boolean) : [];
    const voiceId = String(body?.voice?.file_id ?? "");
    let token = "";

    if (photoIds.length || voiceId) {
      token = String(await rpc("intake_bot_token", {}));
      if (!token) return Response.json({ ok: false, error: "no bot token" }, { status: 503 });
    }

    const photoPaths: string[] = [];
    for (const id of photoIds.slice(0, 2)) {
      try {
        photoPaths.push(await store(await fetchTelegramFile(token, id), "jpg", "image/jpeg"));
      } catch (_e) { /* one bad photo must not lose the request */ }
    }
    if (photoPaths.length) media.photo_paths = photoPaths;

    if (voiceId) {
      try {
        media.voice_path = await store(await fetchTelegramFile(token, voiceId), "ogg", "audio/ogg");
        const seconds = Number(body?.voice?.seconds ?? 0);
        if (Number.isFinite(seconds) && seconds > 0) media.voice_seconds = Math.round(seconds);
      } catch (_e) { /* the text still carries the request */ }
    }

    const turn = await rpc("intake_turn", {
      p_channel: channel,
      p_external: external,
      p_text: String(body?.text ?? ""),
      p_media: media,
      p_display_name: body?.display_name ? String(body.display_name) : null,
    });

    return Response.json({ ok: true, media: Object.keys(media), turn });
  } catch (e) {
    return Response.json({ ok: false, error: String((e as Error)?.message ?? "failed").slice(0, 120) }, { status: 500 });
  }
});
