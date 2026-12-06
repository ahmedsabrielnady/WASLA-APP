import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SECTORS, HOME_SECTOR_ORDER, homeSectorTiles } from "../src/domain.js";

// The home «الأقسام» grid dropped from 9 tiles to 5 on PROD (12:39 PM, 431aca8) because it hid every
// sector whose live data was empty that day. The grid is the app's catalogue, so its size is fixed here.

test("the home sector grid always shows the nine sectors, in a fixed order", () => {
  const tiles = homeSectorTiles();
  assert.equal(tiles.length, 9, "nine tiles, whatever today's data looks like");
  assert.deepEqual(tiles.map((tile) => tile.code), [...HOME_SECTOR_ORDER]);
  assert.deepEqual(tiles.map((tile) => tile.title), [
    "سوبر ماركت", "المطاعم", "العيادات", "التوصيل", "الصيانة المنزلية", "تسوق", "التمريض المنزلي", "التعليم", "خدمات السيارات"
  ]);
  assert.equal(new Set(tiles.map((tile) => tile.code)).size, 9, "no duplicate tile");
  assert.deepEqual([...HOME_SECTOR_ORDER].sort(), SECTORS.map((sector) => sector.code).sort(), "every sector has a tile and none is invented");
});

test("homeSectorGrid renders the fixed list and never filters on live data", () => {
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  const start = main.indexOf("function homeSectorGrid()");
  const grid = main.slice(start, main.indexOf("function homeLastOrder()"));
  assert.ok(start > -1);
  assert.match(grid, /homeSectorTiles\(\)/);
  assert.doesNotMatch(grid, /sectorHasLiveData|\.filter\(/, "the grid does not shrink when a sector has no rows");
  assert.doesNotMatch(main, /HOME_TILE_SECTORS|function sectorHasLiveData/, "the data-driven gate is gone, not just bypassed");
});
