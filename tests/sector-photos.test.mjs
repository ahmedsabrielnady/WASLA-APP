import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { SECTORS, SECTOR_PHOTO, sectorPhoto } from "../src/domain.js";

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
