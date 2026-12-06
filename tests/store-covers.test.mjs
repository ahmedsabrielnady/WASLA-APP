import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { AISLE_PHOTO, aislePhoto, sectionPhoto, sectorPhoto } from "../src/domain.js";
import { PRODUCT_AISLES, STORE_SECTORS } from "../src/product-import.js";

// Ahmed (70004042): «عاوز صورة تبقى كڤر للقسم لأي قسم ادخله — أنا في الفاكهة يبقى الكڤر يظهر فاكهة».
// The cover follows the shopper down to the shelf, and every photo that ships must actually exist.

const root = new URL("../", import.meta.url);
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");

test("every store group has a real cover photo that ships with the build", () => {
  for (const sector of Object.values(STORE_SECTORS)) {
    for (const group of sector.groups) {
      const photo = aislePhoto(group.code);
      assert.ok(photo, `group ${group.code} has no photo`);
      assert.ok(existsSync(new URL(photo.replace(/^\//, ""), root)), `${photo} is missing from the build`);
    }
  }
});

test("every shelf inside a group has a photo of its own", () => {
  for (const [code] of PRODUCT_AISLES) {
    const photo = aislePhoto(code);
    assert.ok(photo, `shelf ${code} has no photo`);
    assert.ok(existsSync(new URL(photo.replace(/^\//, ""), root)), `${photo} is missing from the build`);
  }
});

test("the cover is the shelf, then the group, then the sector", () => {
  assert.equal(sectionPhoto({ sector: "market", group: "grocery", aisle: "dairy" }), AISLE_PHOTO.dairy);
  assert.equal(sectionPhoto({ sector: "market", group: "grocery", aisle: "" }), AISLE_PHOTO.grocery);
  assert.equal(sectionPhoto({ sector: "market", group: "fruit" }), AISLE_PHOTO.fruit);
  assert.equal(sectionPhoto({ sector: "clinic" }), sectorPhoto("clinic"));
  assert.equal(sectionPhoto({ sector: "clinic", group: "unknown", aisle: "unknown" }), sectorPhoto("clinic"), "an unknown section never borrows a lookalike");
  assert.equal(sectionPhoto({}), "", "no sector, no photo: the icon is the fallback");
});

test("the sector hero shows the cover of the section you are standing in", () => {
  const start = main.indexOf("const storeDef = STORE_SECTORS[sector.code];");
  assert.ok(start > -1);
  const block = main.slice(start, start + 2600);
  assert.match(block, /sectionPhoto\(\{ sector: sector\.code, group: activeGroup\.code, aisle: oneAisle \}\)/);
  assert.match(block, /const heroPhoto = coverPhoto \|\| sectorPhoto\(sector\.code\)/, "the cover falls back to the sector photo");
  assert.match(block, /<img class="sh-cover" src="\$\{escapeHTML\(heroPhoto\)\}"/, "the hero paints that photo across the whole card");
  assert.match(block, /<span class="sh-veil"/, "a veil keeps the text readable on the photo");
  assert.match(block, /<div class="sh-body"><h1>/, "the title sits in the veil body");
  assert.match(block, /`\$\{sector\.title\} › \$\{activeGroup\.label\}`/, "the headline names the group");
});
