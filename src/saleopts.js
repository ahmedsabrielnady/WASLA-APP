// Selling by weight and merchant-defined options (roast, plain/spiced, size, colour). Pure helpers, no DOM.
// Weight products: price_egp is the price per kg, stock is in grams. Option choices may add a price per kg (or per unit).
export const WEIGHT_STEPS = [100, 250, 500, 1000];
export const MAX_WEIGHT_G = 20000;

export function isWeightProduct(p) { return p?.sold_by === "weight"; }
export function hasOptions(p) { return Array.isArray(p?.options) && p.options.length > 0; }
export function needsSheet(p) { return isWeightProduct(p) || hasOptions(p); }

export function parseOptionsText(text) {
  const options = [];
  const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length > 4) return { options: [], error: "الحد الأقصى 4 مجموعات خيارات." };
  for (const line of lines) {
    const m = line.match(/^([^:：]+)[:：](.+)$/);
    if (!m) return { options: [], error: `السطر "${line.slice(0, 30)}" ناقص. الشكل: الاسم: خيار، خيار` };
    let label = m[1].trim();
    const required = /\*$/.test(label);
    if (required) label = label.replace(/\*+$/, "").trim();
    if (!label || label.length > 30) return { options: [], error: "اسم المجموعة من 1 إلى 30 حرفًا." };
    if (options.some((o) => o.label === label)) return { options: [], error: `المجموعة "${label}" مكررة.` };
    const choices = [];
    for (const raw of m[2].split(/[،,]/).map((s) => s.trim()).filter(Boolean)) {
      // "S +5 =3": a price add-on and a stock for this choice, both optional. The stock goes last.
      const st = raw.match(/\s*=\s*([0-9٠-٩]{1,5})\s*$/);
      const stock = st ? Number(String(st[1]).replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 1632))) : null;
      const rest = st ? raw.slice(0, st.index) : raw;
      const d = rest.match(/^(.*?)\s*\+\s*([0-9٠-٩]{1,6})$/);
      const cl = (d ? d[1] : rest).trim();
      const delta = d ? Number(String(d[2]).replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 1632))) : 0;
      if (!cl || cl.length > 30) return { options: [], error: "اسم الخيار من 1 إلى 30 حرفًا." };
      if (choices.some((c) => c.label === cl)) return { options: [], error: `الخيار "${cl}" مكرر في "${label}".` };
      const ch = delta > 0 ? { label: cl, delta_egp: delta } : { label: cl };
      if (stock !== null) ch.stock = stock;
      choices.push(ch);
    }
    const withStock = choices.filter((c) => "stock" in c).length;
    if (withStock && withStock !== choices.length) return { options: [], error: `في "${label}" اكتب المخزون لكل الخيارات أو لا تكتبه لأي خيار.` };
    if (!choices.length || choices.length > 12) return { options: [], error: `"${label}" لازم يكون فيها من 1 إلى 12 خيار.` };
    options.push(required ? { label, required: true, choices } : { label, choices });
  }
  if (options.filter((g) => g.choices.every((c) => "stock" in c)).length > 1) return { options: [], error: "المخزون بالخيار يتحدد لمجموعة واحدة بس (مثلًا المقاس)." };
  return { options, error: "" };
}

export function optionsToText(options) {
  return (Array.isArray(options) ? options : []).map((g) => `${g.label}${g.required ? "*" : ""}: ${(g.choices || []).map((c) => c.label + (c.delta_egp ? ` +${c.delta_egp}` : "") + ("stock" in c ? ` =${c.stock}` : "")).join("، ")}`).join("\n");
}

export function optionsDelta(product, opts) {
  let delta = 0;
  for (const g of product?.options || []) {
    const picked = opts?.[g.label];
    const c = (g.choices || []).find((x) => x.label === picked);
    if (c) delta += Number(c.delta_egp) || 0;
  }
  return delta;
}

export function unitPrice(product, opts) {
  return (Number(product?.discount_price_egp ?? product?.price_egp) || 0) + optionsDelta(product, opts);
}

export function lineTotal(product, line) {
  const unit = unitPrice(product, line?.opts);
  if (isWeightProduct(product)) return Math.round((unit * (Number(line?.weightG) || 0)) / 1000);
  return unit * (Number(line?.qty) || 0);
}

// The first required group with no choice, or "".
export function missingRequired(product, opts) {
  for (const g of product?.options || []) if (g.required && !opts?.[g.label]) return g.label;
  return "";
}

export function validSelection(product, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  for (const [k, v] of Object.entries(o)) {
    const g = (product?.options || []).find((x) => x.label === k);
    if (!g || !(g.choices || []).some((c) => c.label === v)) return false;
  }
  return true;
}

export function formatWeight(g) {
  const n = Number(g) || 0;
  if (n < 1000) return `${n.toLocaleString("ar-EG")} جرام`;
  return `${(n / 1000).toLocaleString("ar-EG", { maximumFractionDigits: 3 })} كجم`;
}

export function lineKey(line) {
  const opts = Object.keys(line?.opts || {}).sort().map((k) => [k, line.opts[k]]);
  return JSON.stringify([Number(line?.id), opts, String(line?.note || "")]);
}

export function optionsSummary(line) {
  return Object.entries(line?.opts || {}).map(([k, v]) => `${k}: ${v}`).join("، ");
}

// Cart line to the payload place_cart_order expects.
export function toRpcLine(product, line) {
  const out = { product: Number(line.id) };
  if (isWeightProduct(product)) out.weight_g = Number(line.weightG); else out.qty = Number(line.qty);
  if (line.opts && Object.keys(line.opts).length) out.options = line.opts;
  if (line.note) out.note = String(line.note).slice(0, 60);
  return out;
}

// Stock per choice (for example per size). A group carries stock when every choice has a stock number.
export function stockGroup(product) {
  return (Array.isArray(product?.options) ? product.options : []).find((g) => (g.choices || []).length && (g.choices || []).every((c) => c && c.stock !== undefined && c.stock !== null)) || null;
}
export function hasVariantStock(product) { return !!stockGroup(product); }
export function choiceSoldOut(choice) { return choice && choice.stock !== undefined && choice.stock !== null && Number(choice.stock) <= 0; }
// Stock of the chosen option in the stock group, or null when the product has no stock per choice or nothing is chosen yet.
export function selectedChoiceStock(product, opts) {
  const g = stockGroup(product);
  if (!g) return null;
  const c = (g.choices || []).find((x) => x.label === opts?.[g.label]);
  return c ? Number(c.stock) : null;
}
