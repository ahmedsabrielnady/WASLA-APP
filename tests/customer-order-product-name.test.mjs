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

test("customer orders carry the product name even when the product is not in the market list", async (t) => {
  localStorage.setItem("wasla.auth.session.v1", JSON.stringify({
    access_token: "customer-access-token",
    refresh_token: "customer-refresh-token",
    expires_at: Math.floor(Date.now() / 1000) + 3600
  }));
  const originalFetch = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    urls.push(u);
    if (/\/rest\/v1\/products/.test(u)) return { ok: true, status: 200, text: async () => JSON.stringify([{ id: 3, name: "زيت 1 لتر" }]) };
    return { ok: true, status: 200, text: async () => JSON.stringify([{ id: "o1", ref: "OR-1", sector: "store", status: "done", product_id: 3, quantity: 2, price_egp: 150 }]) };
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const rows = await dataApi.getMyOrders("11111111-1111-4111-8111-111111111111");

  assert.equal(rows[0].product_name, "زيت 1 لتر");
  assert.ok(urls.some((u) => /\/rest\/v1\/products/.test(u) && /3/.test(u)));
});

test("the customer card falls back to the attached product name", () => {
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.match(main, /product\?\.name \|\| order\.product_name \|\| "منتج"/);
});
