import test from "node:test";
import assert from "node:assert/strict";
import { customDraft, customPhotos, addCustomPhotos, photoStateLabel } from "../src/custom.js";

// The <input type=file> is rebuilt on every render, so the chosen photos have to live in state.
test("a chosen photo survives a re-render and shows on the form", () => {
  customDraft.pending = null;
  assert.deepEqual(customPhotos(), []);
  assert.equal(photoStateLabel(), "مفيش صورة");

  addCustomPhotos([{ name: "tire.jpg" }]);
  assert.equal(customPhotos().length, 1);
  assert.match(photoStateLabel(), /tire\.jpg/);

  // A second pick adds to the first instead of replacing it, and never goes past two.
  addCustomPhotos([{ name: "b.jpg" }, { name: "c.jpg" }]);
  assert.equal(customPhotos().length, 2);
  assert.deepEqual(customPhotos().map((f) => f.name), ["tire.jpg", "b.jpg"]);

  customDraft.pending = null;
  assert.deepEqual(customPhotos(), []);
});

test("photos are kept next to the words the customer already typed", () => {
  customDraft.pending = { body: "فردة كاوتش", area: "شبين القناطر" };
  addCustomPhotos([{ name: "x.jpg" }]);
  assert.equal(customDraft.pending.body, "فردة كاوتش");
  assert.equal(customDraft.pending.files.length, 1);
  customDraft.pending = null;
});
