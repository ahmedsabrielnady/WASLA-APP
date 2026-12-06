import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { SECTORS, SECTOR_PHOTO, sectorPhoto, AISLE_PHOTO, aislePhoto } from "../src/domain.js";
import { PRODUCT_AISLES, STORE_SECTORS } from "../src/product-import.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("a sector photo is only advertised when the file actually ships", () => {
  for (const [code, path] of Object.entries(SECTOR_PHOTO)) {
    assert.ok(SECTORS.some((sector) => sector.code === code), `${code} is not a sector code`);
    assert.equal(path, `/assets/sectors/${code}.jpg`);
    assert.ok(existsSync(join(root, path.slice(1))), `${path} is missing from the build`);
  }
});

test("a sector without a photo falls back to its inline icon", () => {
  assert.equal(sectorPhoto("market"), SECTOR_PHOTO.market || "");
  assert.equal(sectorPhoto("no-such-sector"), "");
  assert.equal(sectorPhoto(null), "");
  assert.equal(sectorPhoto(undefined), "");
});

test("a store photo is only advertised for a real group or shelf code and a shipped file", () => {
  const codes = new Set(Object.values(STORE_SECTORS).flatMap((def) => def.groups.map((g) => g.code)));
  for (const [code] of PRODUCT_AISLES) codes.add(code);
  for (const [code, path] of Object.entries(AISLE_PHOTO)) {
    assert.ok(codes.has(code), `${code} is neither a store group nor a shelf code`);
    assert.match(path, /^\/assets\/aisles\/[a-z0-9-]+\.jpg$/);
    assert.ok(existsSync(join(root, path.slice(1))), `${path} is missing from the build`);
  }
});

test("a store group without a photo falls back to its aisle icon", () => {
  assert.equal(aislePhoto("veg"), AISLE_PHOTO.veg);
  assert.equal(aislePhoto("no-such-group"), "");
  assert.equal(aislePhoto(null), "");
  assert.equal(aislePhoto(undefined), "");
});
