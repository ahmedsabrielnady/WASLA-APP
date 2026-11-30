// Bulk product import helpers: CSV parsing, Arabic template, chunking. Validation is done by the database (dry run first).
export const PRODUCT_AISLES = [
  ["dairy", "ألبان وأجبان"], ["grains", "أرز ومكرونة"], ["oils", "زيوت وسمن"], ["canned", "معلبات"], ["drinks", "مشروبات"],
  ["snacks", "سناكس وحلويات"], ["produce", "خضار"], ["fruit", "فاكهة"], ["meat", "لحوم ودواجن"], ["bakery", "مخبوزات"], ["coffee", "بن وشاي"],
  ["cleaning", "منظفات"], ["personal", "عناية شخصية"], ["household", "أدوات منزلية"], ["baby", "مستلزمات أطفال"], ["clothing", "ملابس"], ["other", "أخرى"]
];

const HEADER_MAP = {
  "الاسم": "name", "اسم المنتج": "name", name: "name",
  "القسم": "aisle", aisle: "aisle",
  "التصنيف": "category", category: "category",
  "السعر": "price", "السعر بالجنيه": "price", price: "price",
  "المخزون": "stock", "الكمية": "stock", stock: "stock",
  "الوحدة": "unit", unit: "unit",
  "الباركود": "barcode", barcode: "barcode", sku: "barcode",
  "رابط الصورة": "image_url", image_url: "image_url", image: "image_url",
  "طريقة البيع": "sold_by", sold_by: "sold_by",
  "خطوة الوزن": "weight_step_g", "خطوة الوزن بالجرام": "weight_step_g", weight_step_g: "weight_step_g",
  "الخيارات": "options", options: "options"
};

// Sale method: "وزن" (price per kg, stock in grams) or "وحدة". Anything else is passed through so the database reports it.
export function normalizeSoldBy(v) {
  const t = String(v ?? "").trim().toLowerCase();
  if (["", "وحدة", "قطعة", "unit"].includes(t)) return "unit";
  if (["وزن", "بالوزن", "كيلو", "كجم", "weight"].includes(t)) return "weight";
  return t;
}

// Options text: groups split by ";" or "؛", "الاسم: خيار|خيار +زيادة". A group ending with "؟" is optional.
// Example: "الحجم: S|M|L ; اللون: أحمر|أزرق +5". Returns an array, or null when the text cannot be read.
export function parseOptions(text) {
  const t = arabicDigitsToLatin(text).trim();
  if (!t) return [];
  const out = [];
  for (const part of t.split(/[;؛]/).map((x) => x.trim()).filter(Boolean)) {
    const i = part.indexOf(":");
    if (i < 1) return null;
    let label = part.slice(0, i).trim(); let required = true;
    if (/[؟?]$/.test(label)) { required = false; label = label.replace(/[؟?]+$/, "").trim(); }
    const choices = [];
    for (const c of part.slice(i + 1).split("|").map((x) => x.trim()).filter(Boolean)) {
      const m = c.match(/^(.*?)\s*\+\s*([0-9]{1,6})$/);
      const ch = m ? { label: m[1].trim(), delta_egp: Number(m[2]) } : { label: c };
      if (!ch.label) return null;
      choices.push(ch);
    }
    if (!label || !choices.length) return null;
    out.push({ label, required, choices });
  }
  return out;
}

export const IMPORT_CHUNK = 1000;
export const IMPORT_MAX_ROWS = 10000;

export function arabicDigitsToLatin(text) {
  return String(text ?? "").replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/٫/g, ".");
}

export function parseCsv(text) {
  let src = String(text ?? "").replace(/^\uFEFF/, "");
  const first = src.split(/\r?\n/, 1)[0] || "";
  const counts = { ",": (first.match(/,/g) || []).length, ";": (first.match(/;/g) || []).length, "\t": (first.match(/\t/g) || []).length };
  const delim = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0 ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] : ",";
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (q) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i += 1; } else q = false; } else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && src[i + 1] === "\n") i += 1; row.push(cell); cell = ""; if (row.some((x) => x.trim() !== "")) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

// Returns { rows: [{name, aisle, ...}], error }. Row i of the result is data row i+2 of the sheet (row 1 is the header).
export function rowsFromCsv(text) {
  const table = parseCsv(text);
  if (table.length < 2) return { rows: [], error: "الملف فاضي أو من غير صفوف بيانات." };
  const keys = table[0].map((h) => HEADER_MAP[String(h).trim().toLowerCase()] || HEADER_MAP[String(h).trim()] || null);
  for (const need of ["name", "price", "stock"]) if (!keys.includes(need)) return { rows: [], error: "العمود الناقص: " + ({ name: "الاسم", price: "السعر", stock: "المخزون" })[need] + ". حمّل النموذج واستخدم نفس العناوين." };
  if (table.length - 1 > IMPORT_MAX_ROWS) return { rows: [], error: `الحد الأقصى ${IMPORT_MAX_ROWS} صف في الملف.` };
  const rows = table.slice(1).map((cells) => {
    const o = {};
    keys.forEach((k, i) => { if (k) o[k] = ["price", "stock", "weight_step_g"].includes(k) ? arabicDigitsToLatin(cells[i] ?? "").replace(/[,\s]/g, "") : String(cells[i] ?? "").trim(); });
    if ("sold_by" in o) o.sold_by = normalizeSoldBy(o.sold_by);
    if ("options" in o) { const parsed = parseOptions(o.options); o.options = parsed === null ? "INVALID" : parsed; }
    return o;
  });
  return { rows, error: "" };
}

export function templateCsv() {
  const head = ["الاسم", "القسم", "السعر", "المخزون", "الوحدة", "الباركود", "رابط الصورة", "طريقة البيع", "خطوة الوزن بالجرام", "الخيارات"];
  const sample = [
    ["لبن كامل الدسم 1 لتر", "ألبان وأجبان", "38", "40", "عبوة", "6221000000011", "", "وحدة", "", ""],
    ["أرز مصري سايب", "أرز ومكرونة", "32", "20000", "", "", "", "وزن", "250", ""],
    ["تيشيرت قطن", "ملابس", "250", "30", "قطعة", "", "", "وحدة", "", "المقاس: S|M|L|XL ; اللون: أبيض|أسود"]
  ];
  return "\uFEFF" + [head, ...sample].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n") + "\r\n";
}

export function chunkRows(rows, size = IMPORT_CHUNK) {
  const out = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

// Merges per-chunk RPC results into one preview. Row numbers are mapped back to the sheet row (header = row 1).
export function mergeImportResults(results, size = IMPORT_CHUNK) {
  const total = { total: 0, new: 0, update: 0, errors: 0, warnings: 0, rows: [] };
  results.forEach((r, ci) => {
    total.total += r.total; total.new += r.new; total.update += r.update; total.errors += r.errors; total.warnings += r.warnings;
    (r.rows || []).forEach((x) => total.rows.push({ ...x, sheetRow: ci * size + x.n + 1 }));
  });
  return total;
}

// Optional: round prices that have piasters to the nearest whole pound (12.5 becomes 13). Other values are left as typed.
export function roundPrices(rows) {
  return rows.map((r) => {
    const n = Number(r.price);
    return Number.isFinite(n) && String(r.price).trim() !== "" && !Number.isInteger(n) ? { ...r, price: String(Math.round(n)) } : r;
  });
}

// Two-level shopping structure. Level 1 is the sector (سوبر ماركت, تسوق), level 2 is a group, level 3 is an aisle filter.
// The token "none" means products without an aisle (kept in the grocery group so nothing disappears).
export const STORE_SECTORS = {
  market: { title: "سوبر ماركت", back: "سوبر ماركت", groups: [
    { code: "grocery", label: "بقالة", sub: "ألبان وأرز وزيوت ومعلبات", aisles: ["dairy", "grains", "oils", "canned", "drinks", "snacks", "bakery", "coffee", "none"] },
    { code: "fruit", label: "فاكهة", sub: "اطلب بالكيلو", aisles: ["fruit"] },
    { code: "veg", label: "خضار", sub: "اطلب بالكيلو", aisles: ["produce"] },
    { code: "meat", label: "لحوم ودواجن", sub: "", aisles: ["meat"] },
    { code: "care", label: "منظفات وعناية", sub: "منظفات وعناية شخصية وأطفال", aisles: ["cleaning", "personal", "baby"] }
  ] },
  shop: { title: "تسوق", back: "تسوق", groups: [
    { code: "home", label: "أدوات منزلية", sub: "", aisles: ["household"] },
    { code: "clothes", label: "ملابس", sub: "", aisles: ["clothing"] },
    { code: "misc", label: "منوعات", sub: "", aisles: ["other"] }
  ] }
};
export function storeGroup(sector, code) { return (STORE_SECTORS[sector]?.groups || []).find((g) => g.code === code) || null; }
export function sectorAisles(sector) { return (STORE_SECTORS[sector]?.groups || []).flatMap((g) => g.aisles); }
export function aisleLabel(code) { return (PRODUCT_AISLES.find((a) => a[0] === code) || [])[1] || (code === "none" ? "منتجات أخرى" : ""); }
// Which sector and group an aisle code belongs to (null aisle belongs to grocery).
export function groupOfAisle(code) {
  const c = code || "none";
  for (const [sector, def] of Object.entries(STORE_SECTORS)) for (const g of def.groups) if (g.aisles.includes(c)) return { sector, group: g.code };
  return null;
}

// Title of a cart that lives in the "market" category. Shop items (clothing, household) share that cart,
// so the title follows the sector of what is actually inside: سوبر ماركت, تسوق, or both.
export function marketCartTitle(aisles) {
  const sectors = new Set((aisles || []).map((a) => (groupOfAisle(a)?.sector) || "market"));
  if (sectors.has("shop") && sectors.has("market")) return "سلة الماركت والتسوق";
  if (sectors.has("shop")) return "سلة التسوق";
  return "سلة الماركت";
}
