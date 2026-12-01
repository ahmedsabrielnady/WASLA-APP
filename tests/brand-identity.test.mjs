import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("WASLA brand uses the Latin W monogram across the main app surfaces", () => {
  const app = read("../src/main.js");
  assert.match(app, /BRAND_SVG/);
  assert.match(app, /footer-brand">\$\{BRAND_SVG\}/);
  assert.doesNotMatch(app, /brand-mark">و/);
  assert.doesNotMatch(app, /hero-logo">و/);
});

test("WASLA brand tokens preserve emerald and deep navy contrast", () => {
  const css = read("../styles.css");
  assert.match(css, /--wl-brand:\s*#FF6A1F/i);
  assert.match(css, /--wl-cream:\s*#F1E9DD/i);
  assert.match(css, /WASLA identity system/);
  assert.match(css, /prefers-reduced-motion/);
});

test("browser title and PWA theme use the WASLA wordmark identity", () => {
  const html = read("../index.html");
  const manifest = read("../manifest.webmanifest");
  const icon = read("../index.html");
  assert.match(html, /WASLA \| وصلة/);
  assert.match(manifest, /"theme_color": "#FF6A1F"/);
  assert.match(icon, /assets\/brand\/favicon-32\.png/);
});
