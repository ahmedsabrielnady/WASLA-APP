import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const storage = new Map();
globalThis.localStorage = {
  getItem(key) { return storage.get(key) ?? null; },
  setItem(key, value) { storage.set(key, String(value)); },
  removeItem(key) { storage.delete(key); }
};
globalThis.window = { location: { hostname: "wasla-app-gg2f.vercel.app" } };

const { dataApi } = await import("../src/supabase.js");

function signIn() {
  localStorage.setItem("wasla.auth.session.v1", JSON.stringify({
    access_token: "customer-access-token",
    refresh_token: "customer-refresh-token",
    expires_at: Math.floor(Date.now() / 1000) + 3600
  }));
}

const carOrder = { id: "o-car", ref: "OR-CAR", sector: "car", status: "confirmed", quantity: 1, price_egp: null };

test("a car order shows its vehicle details even with no saved location", async (t) => {
  signIn();
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    calls.push({ u, body: options.body ? String(options.body) : "" });
    if (/rpc\/get_order_vehicles/.test(u)) {
      return { ok: true, status: 200, text: async () => JSON.stringify([{ order_id: "o-car", make: "تويوتا", model: "كورولا", plate: "س ب ج 4321", color: "رمادي", year: 2016, fault: "بتفصل بعد التشغيل" }]) };
    }
    if (/rest\/v1\/products/.test(u)) return { ok: true, status: 200, text: async () => JSON.stringify([]) };
    return { ok: true, status: 200, text: async () => JSON.stringify([carOrder]) };
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const rows = await dataApi.getMyOrders("11111111-1111-4111-8111-111111111111");

  const rpc = calls.find((c) => /rpc\/get_order_vehicles/.test(c.u));
  assert.ok(rpc, "the vehicle read must go through get_order_vehicles");
  assert.match(rpc.body, /o-car/);
  assert.equal(rows[0].vehicle_make, "تويوتا");
  assert.equal(rows[0].vehicle_year, 2016);
  assert.equal(rows[0].vehicle_fault, "بتفصل بعد التشغيل");
});

test("a refused vehicle read leaves the order list working", async (t) => {
  signIn();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (/rpc\/get_order_vehicles/.test(u)) return { ok: false, status: 403, text: async () => JSON.stringify({ message: "not allowed" }) };
    if (/rest\/v1\/products/.test(u)) return { ok: true, status: 200, text: async () => JSON.stringify([]) };
    return { ok: true, status: 200, text: async () => JSON.stringify([carOrder]) };
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const rows = await dataApi.getMyOrders("11111111-1111-4111-8111-111111111111");

  assert.equal(rows.length, 1);
  assert.equal(rows[0].vehicle_make, undefined);
});

test("both cards render the vehicle details", () => {
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  const provider = readFileSync(new URL("../src/provider.js", import.meta.url), "utf8");
  assert.match(main, /order\.vehicle_make/);
  assert.match(provider, /order\.vehicle_make/);
});
