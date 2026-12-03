// Web Push sender. Called by the database (pg_net) with the shared hook header after a
// notification row is written, so the phone alert and the in-app alert come from the same place.
// Only the notification id arrives. The function reads the notification line and the device
// subscriptions with the service role, then signs and encrypts one push per device (RFC 8291, aes128gcm).
const SB = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

function b64u(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64u(value: string): Uint8Array {
  const p = value.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(p + "=".repeat((4 - (p.length % 4)) % 4));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function cat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

const enc = new TextEncoder();

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8);
  return new Uint8Array(bits);
}

// One encrypted request body for one device (RFC 8291).
async function encryptBody(payload: Uint8Array, p256dh: Uint8Array, auth: Uint8Array): Promise<Uint8Array> {
  const uaPublic = await crypto.subtle.importKey("raw", p256dh, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const eph = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaPublic }, eph.privateKey, 256));
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const ikm = await hkdf(auth, shared, cat(enc.encode("WebPush: info\u0000"), p256dh, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\u0000"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\u0000"), 12);
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, cat(payload, new Uint8Array([2]))));
  const header = new Uint8Array(21 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return cat(header, cipher);
}

async function vapidHeader(endpoint: string, privB64: string, pubB64: string, subject: string): Promise<string> {
  const aud = new URL(endpoint).origin;
  const pub = unb64u(pubB64);
  const unsigned = `${b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })))}.${b64u(enc.encode(JSON.stringify({
    aud,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: subject
  })))}`;
  const jwk = { kty: "EC", crv: "P-256", d: privB64, x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), ext: true };
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(unsigned)));
  return `vapid t=${unsigned}.${b64u(sig)}, k=${pubB64}`;
}

async function rpc(name: string, body: Record<string, unknown>) {
  const r = await fetch(`${SB}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: KEY, authorization: `Bearer ${KEY}`, "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!r.ok) throw new Error(`${name} ${r.status}`);
  return r.json();
}

function same(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method", { status: 405 });
  try {
    const secret = String(await rpc("push_hook_secret", {}));
    if (!same(req.headers.get("x-wasla-hook") ?? "", secret)) return new Response("forbidden", { status: 403 });
    const { notification_id } = await req.json();
    if (!/^[0-9a-f-]{36}$/i.test(String(notification_id))) return new Response("bad id", { status: 400 });
    const alert = await rpc("push_alert_for", { p_notification: notification_id });
    if (!alert || !alert.targets?.length) return new Response("no targets", { status: 200 });
    const keys = await rpc("push_vapid", {});
    if (!keys?.private || !keys?.public) return new Response("no vapid", { status: 503 });
    const body = enc.encode(JSON.stringify({ title: alert.title, body: alert.body, url: alert.url, tag: alert.tag }));
    const results: string[] = [];
    for (const target of alert.targets) {
      try {
        const auth = await vapidHeader(target.endpoint, keys.private, keys.public, keys.subject || "https://wasla-prod.pages.dev");
        const r = await fetch(target.endpoint, {
          method: "POST",
          headers: {
            authorization: auth,
            "content-encoding": "aes128gcm",
            "content-type": "application/octet-stream",
            ttl: "86400",
            urgency: "high"
          },
          body: await encryptBody(body, unb64u(target.p256dh), unb64u(target.auth))
        });
        if (r.status === 404 || r.status === 410) {
          await rpc("push_drop_endpoint", { p_endpoint: target.endpoint });
          results.push(`gone:${r.status}`);
        } else {
          results.push(`${r.status}`);
        }
      } catch (_e) {
        results.push("err");
      }
    }
    return new Response(results.join(","), { status: 200 });
  } catch (_e) {
    return new Response("error", { status: 500 });
  }
});
