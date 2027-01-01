// Sends the two clinic reminders (day before, three hours before) as a web push.
// Called every five minutes by pg_cron through pg_net. Nothing medical goes in the text:
// «عندك موعد في العيادة» and the time only. A dead subscription (404/410) is deleted, not retried.
import { createClient } from "jsr:@supabase/supabase-js@2";

const enc = new TextEncoder();

const b64urlToBytes = (s: string): Uint8Array => {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "=".repeat((4 - (t.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const bytesToB64url = (b: Uint8Array): string => {
  let s = "";
  for (const byte of b) s += String.fromCharCode(byte);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const concat = (...parts: Uint8Array[]): Uint8Array => {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const u32be = (n: number): Uint8Array => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, len * 8);
  return new Uint8Array(bits);
}

async function encrypt(payload: Uint8Array, p256dh: string, auth: string): Promise<Uint8Array> {
  const uaPub = b64urlToBytes(p256dh);
  const authSecret = b64urlToBytes(auth);
  const asKeys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const asPubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", asKeys.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asKeys.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode("WebPush: info\0"), uaPub, asPubRaw), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const body = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, concat(payload, new Uint8Array([2])));
  return concat(salt, u32be(4096), new Uint8Array([asPubRaw.length]), asPubRaw, new Uint8Array(body));
}

async function vapidAuth(endpoint: string, keys: { public: string; private: string; subject: string }): Promise<string> {
  const aud = new URL(endpoint).origin;
  const head = bytesToB64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = bytesToB64url(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: keys.subject })));
  const signingInput = `${head}.${body}`;
  const pubRaw = b64urlToBytes(keys.public);
  let jwk: JsonWebKey;
  try {
    const parsed = JSON.parse(keys.private);
    jwk = parsed.d ? parsed : { kty: "EC", crv: "P-256", d: keys.private, x: bytesToB64url(pubRaw.slice(1, 33)), y: bytesToB64url(pubRaw.slice(33, 65)) };
  } catch {
    jwk = { kty: "EC", crv: "P-256", d: keys.private, x: bytesToB64url(pubRaw.slice(1, 33)), y: bytesToB64url(pubRaw.slice(33, 65)) };
  }
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(signingInput)));
  return `vapid t=${signingInput}.${bytesToB64url(sig)}, k=${keys.public}`;
}

// «عندك موعد في عيادة د. فلان الساعة ٨:٠٠ م» — where and when, nothing about why he is coming.
// The place is not medical content: a patient can have appointments in two places.
function reminderText(scheduledAt: string, place?: string): string {
  const time = new Date(scheduledAt).toLocaleTimeString("ar-EG", { timeZone: "Africa/Cairo", hour: "numeric", minute: "2-digit" });
  const where = String(place ?? "").trim();
  return where
    ? `عندك موعد في ${where} الساعة ${time}. لو مش هتقدر تيجي، بلّغنا من «طلباتي».`
    : `عندك موعد في العيادة الساعة ${time}. لو مش هتقدر تيجي، بلّغنا من «طلباتي».`;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method", { status: 405 });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  const { data: vapid, error: vapidErr } = await admin.rpc("push_vapid");
  if (vapidErr || !vapid) return Response.json({ ok: false, error: "no vapid keys" }, { status: 500 });

  const { data: claimed, error: claimErr } = await admin.rpc("clinic_reminder_claim", { p_limit: 20 });
  if (claimErr) return Response.json({ ok: false, error: claimErr.message }, { status: 500 });

  const report: unknown[] = [];
  for (const row of claimed ?? []) {
    const endpoints = Array.isArray(row.endpoints) ? row.endpoints : [];
    if (!endpoints.length) {
      // Nothing to send to: not sent, and not a delivery failure either. Its own terminal
      // state, counted apart, so «اتبعت» and «مفيش قناة» never read as the same number.
      await admin.rpc("clinic_reminder_mark_skipped", { p_id: row.reminder_id });
      report.push({ reminder: row.reminder_id, result: "skipped-no-channel" });
      continue;
    }
    const payload = enc.encode(JSON.stringify({ title: "وصلة", body: reminderText(row.scheduled_at, row.provider_name), url: "/?view=orders", tag: `rem-${row.reminder_id}` }));
    let delivered = 0;
    for (const sub of endpoints) {
      try {
        const authorization = await vapidAuth(sub.endpoint, { public: vapid.public, private: vapid.private, subject: vapid.subject });
        const body = await encrypt(payload, sub.p256dh, sub.auth);
        const res = await fetch(sub.endpoint, {
          method: "POST",
          headers: { Authorization: authorization, "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "86400", Urgency: "normal" },
          body,
        });
        if (res.status === 404 || res.status === 410) {
          await admin.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
          report.push({ reminder: row.reminder_id, result: `dead-subscription ${res.status}` });
          continue;
        }
        if (res.ok) { delivered += 1; }
        else { report.push({ reminder: row.reminder_id, result: `http ${res.status}` }); }
      } catch (error) {
        report.push({ reminder: row.reminder_id, result: `error ${(error as Error).message}` });
      }
    }
    if (delivered > 0) {
      await admin.rpc("clinic_reminder_mark_sent", { p_id: row.reminder_id });
      report.push({ reminder: row.reminder_id, result: `sent ${delivered}` });
    }
  }
  return Response.json({ ok: true, due: (claimed ?? []).length, report });
});
