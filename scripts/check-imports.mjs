// Module link check: every named import from a relative module must exist as an export there.
// `node --check` parses one file at a time and cannot see this; the browser fails the whole graph,
// which is how a missing export once shipped four times in one night.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const roots = ["src", "scripts"];

async function walk(directory, out) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) await walk(full, out);
    else if (/\.m?js$/.test(entry.name)) out.push(full);
  }
}

function exportsOf(text) {
  const names = new Set();
  for (const m of text.matchAll(/export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z0-9_$]+)/g)) names.add(m[1]);
  for (const m of text.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(",")) {
      const clean = part.trim();
      if (!clean) continue;
      names.add(clean.split(/\s+as\s+/).pop().trim());
    }
  }
  if (/export\s+default/.test(text)) names.add("default");
  return names;
}

const files = [];
for (const root of roots) await walk(root, files);

const cache = new Map();
async function exportsFor(path) {
  if (!cache.has(path)) {
    try {
      cache.set(path, exportsOf(await readFile(path, "utf8")));
    } catch {
      cache.set(path, null);
    }
  }
  return cache.get(path);
}

const problems = [];
for (const file of files) {
  const text = await readFile(file, "utf8");
  for (const m of text.matchAll(/import\s+(?:([A-Za-z0-9_$]+)\s*,?\s*)?(?:\{([^}]*)\})?\s*from\s*["'](\.[^"']+)["']/g)) {
    const [, defaultName, named, spec] = m;
    const target = join(file.slice(0, file.lastIndexOf("/")), spec);
    const exported = await exportsFor(target);
    if (exported === null) {
      problems.push(`${file}: cannot read ${spec}`);
      continue;
    }
    if (defaultName && !exported.has("default")) problems.push(`${file}: ${spec} has no default export (imported as ${defaultName})`);
    for (const part of (named || "").split(",")) {
      const name = part.trim().split(/\s+as\s+/)[0].trim();
      if (name && !exported.has(name)) problems.push(`${file}: ${spec} does not export ${name}`);
    }
  }
}

if (problems.length) {
  for (const p of problems) process.stderr.write(`\nLink error: ${p}\n`);
  process.exit(1);
}
process.stdout.write(`Import/export link check passed for ${files.length} modules.\n`);
