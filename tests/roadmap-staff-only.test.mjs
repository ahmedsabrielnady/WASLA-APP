import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");

test("roadmap card, nav button and page are admin only", () => {
  assert.match(main, /function canSeeRoadmap\(\)[\s\S]{0,120}role === "admin"/);
  // The plan card left the homepage: an admin sees the same home screen as a customer.
  assert.doesNotMatch(main, /canSeeRoadmap\(\) \? renderRoadmapHome\(/);
  assert.doesNotMatch(main, /^\s*\$\{renderRoadmapHome\(/m);
  assert.match(main, /if \(canSeeRoadmap\(\)\) items\.push\(\['roadmap', "خطة الإنجاز"\]\)/);
  assert.match(main, /state\.view === "roadmap" && canSeeRoadmap\(\) \? roadmapView\(\)/);
  assert.match(main, /if \(!canSeeRoadmap\(\)\) return;\s+await refreshRoadmap\(\)/);
});
