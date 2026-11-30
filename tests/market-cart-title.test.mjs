import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { marketCartTitle } from "../src/product-import.js";

test("market cart title follows the sector of its items", () => {
  assert.equal(marketCartTitle(["dairy", "fruit"]), "سلة الماركت");
  assert.equal(marketCartTitle([null]), "سلة الماركت");
  assert.equal(marketCartTitle(["clothing"]), "سلة التسوق");
  assert.equal(marketCartTitle(["household", "other"]), "سلة التسوق");
  assert.equal(marketCartTitle(["clothing", "dairy"]), "سلة الماركت والتسوق");
  assert.equal(marketCartTitle([]), "سلة الماركت");
});

test("cart overview uses the helper for the market cart", () => {
  const src = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.match(src, /marketCartTitle\(cartLines\(category\)/);
});
