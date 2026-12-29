import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PRODUCT_PHOTO_MAX_SIDE, needsPhotoShrink, shrunkSize, shrinkProductPhoto } from "../src/image-shrink.js";

const source = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");

test("a product photo is capped at 1200 px on its longest side", () => {
  assert.equal(PRODUCT_PHOTO_MAX_SIDE, 1200);
  assert.equal(needsPhotoShrink(4000, 3000), true);
  assert.equal(needsPhotoShrink(1200, 900), false);
  assert.deepEqual(shrunkSize(4000, 3000), { width: 1200, height: 900 });
  assert.deepEqual(shrunkSize(800, 600), { width: 800, height: 600 });
});

test("uploading a product photo shrinks it first and uploads the smaller copy", () => {
  const body = source.slice(source.indexOf("async uploadProductPhoto"), source.indexOf("async saveProduct"));
  assert.match(body, /const upload = await shrinkProductPhoto\(file\)/);
  assert.match(body, /body: upload/);
  assert.match(body, /"Content-Type": type/);
});

test("without a canvas or a decodable image the original file is uploaded", async () => {
  const file = { type: "image/jpeg", size: 10 };
  assert.equal(await shrinkProductPhoto(file), file);
});
