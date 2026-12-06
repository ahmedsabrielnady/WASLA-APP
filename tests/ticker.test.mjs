import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tickerSeconds } from "../src/domain.js";

// The home announcement row crawled: one ad took 18 seconds to cross, about 15px a second.
// Three seconds per ad (never under six) keeps it moving and still readable.

test("the announcement row moves: three seconds per ad, never under six", () => {
  assert.equal(tickerSeconds(1), 6, "one ad still gets a readable six seconds");
  assert.equal(tickerSeconds(2), 6);
  assert.equal(tickerSeconds(3), 9);
  assert.equal(tickerSeconds(4), 12);
  assert.equal(tickerSeconds(6), 18);
  assert.equal(tickerSeconds(0), 6);
  assert.equal(tickerSeconds(undefined), 6);
});

test("the row loops with no dead pause between repeats", () => {
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.match(main, /--ticker-dur:\$\{tickerSeconds\(offers\.length\)\}s/, "the row uses the new timing");
  assert.match(main, /const twice = offers\.map\(\(m\) => item\(m, true\)\)\.join\(""\)/, "the list is drawn a second time for the loop");
  assert.match(main, /\$\{once\}\$\{twice\}/);
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(css, /@keyframes ad-slide \{ from \{ transform: translateX\(0\); \} to \{ transform: translateX\(50%\); \} \}/, "exactly one copy travels per loop, so the seam is invisible");
  assert.match(css, /animation: ad-slide var\(--ticker-dur, 24s\) linear infinite/, "linear and infinite, no ease-in pause");
  assert.match(css, /\.ad-ticker:hover \.ad-track[^{]*\{ animation-play-state: paused; \}/, "a reader can still stop it by touching it");
});
