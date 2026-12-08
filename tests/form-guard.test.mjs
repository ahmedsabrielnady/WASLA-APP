import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fieldProblem, looksLikeIdentifier, formKey, captureDraft, clearDraft, restoreDrafts, hasDraft, validateForm } from "../src/formguard.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const main = read("../src/main.js");
const css = read("../styles.css");

function node(tag) {
  return {
    tagName: tag.toUpperCase(),
    className: "",
    textContent: "",
    children: [],
    attrs: {},
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return this.attrs[name] ?? null; },
    appendChild(child) { this.children.push(child); return child; },
    insertAdjacentElement(_position, child) { this.children.push(child); return child; },
    remove() {}
  };
}

globalThis.document = { createElement: (tag) => node(tag) };

function field(spec) {
  const label = node("label");
  label.textContent = spec.labelText || spec.name;
  label.cloneNode = () => ({ querySelectorAll: () => [], textContent: label.textContent });
  const el = {
    name: spec.name,
    type: spec.type || "text",
    value: spec.value ?? "",
    checked: Boolean(spec.checked),
    required: Boolean(spec.required),
    disabled: Boolean(spec.disabled),
    minLength: spec.minLength ?? -1,
    attrs: {},
    label,
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return spec[name] === undefined ? null : String(spec[name]); },
    closest: (selector) => (selector === "label" ? label : null),
    parentElement: label,
    focus() {},
    scrollIntoView() {}
  };
  return el;
}

function form(name, fields, dataset = {}) {
  const f = {
    dataset: { form: name, ...dataset },
    attributes: [{ name: "data-form", value: name }, ...Object.entries(dataset).map(([k, v]) => ({ name: "data-" + k, value: String(v) }))],
    elements: fields,
    isConnected: true,
    appended: [],
    appendChild(child) { this.appended.push(child); return child; },
    querySelectorAll(selector) {
      if (selector === '[aria-invalid="true"]') return this.elements.filter((el) => el.attrs["aria-invalid"] === "true");
      return [];
    },
    querySelector(selector) {
      if (selector === '[aria-invalid="true"]') return this.elements.find((el) => el.attrs["aria-invalid"] === "true") || null;
      return null;
    }
  };
  return f;
}

test("a required field gets one Arabic message and only that field is marked", () => {
  const address = field({ name: "address", required: true, minLength: 4 });
  const terms = field({ name: "terms", type: "checkbox", required: true, labelText: "أوافق على شروط الاستخدام (مسودة)." });
  const notes = field({ name: "notes" });
  const orderForm = form("order", [address, terms, notes]);

  const problems = validateForm(orderForm);

  assert.deepEqual(problems.map((p) => p.name), ["address", "terms"]);
  assert.equal(address.attrs["aria-invalid"], "true");
  assert.equal(terms.attrs["aria-invalid"], "true");
  assert.equal(notes.attrs["aria-invalid"], undefined);
  assert.equal(address.label.children.length, 1);
  assert.equal(address.label.children[0].className, "field-error");
  assert.match(address.label.children[0].textContent, /اكتب/);
  assert.match(terms.label.children[0].textContent, /لازم توافق/);
});

test("a filled form passes with nothing marked", () => {
  const address = field({ name: "address", value: "شارع ١٠، شبين القناطر", required: true, minLength: 4 });
  const terms = field({ name: "terms", type: "checkbox", required: true, checked: true });
  const orderForm = form("order", [address, terms]);

  assert.deepEqual(validateForm(orderForm), []);
  assert.equal(address.attrs["aria-invalid"], undefined);
});

test("a select says pick one, not write one", () => {
  const area = field({ name: "area", type: "select", required: true });
  const problems = validateForm(form("delivery-request", [area]));
  assert.equal(problems.length, 1);
  assert.match(problems[0].message, /^اختار /);
});

test("login identifier accepts a phone or an email and rejects the rest", () => {
  assert.equal(looksLikeIdentifier("01000000001"), true);
  assert.equal(looksLikeIdentifier("ahmed@example.com"), true);
  assert.equal(looksLikeIdentifier("0100"), false);
  const identifier = field({ name: "identifier", value: "0100", required: true });
  const password = field({ name: "password", value: "12345678", type: "password", required: true, minLength: 8 });
  const problems = validateForm(form("auth", [identifier, password]));
  assert.deepEqual(problems.map((p) => p.name), ["identifier"]);
  assert.match(problems[0].message, /رقم موبايل/);
});

test("short passwords and out-of-range quantities are named in the message", () => {
  assert.match(fieldProblem({ name: "password", label: "كلمة المرور", type: "password", value: "123", required: true, minLength: 8 }), /8 أحرف/);
  assert.match(fieldProblem({ name: "qty", label: "الكمية المرجعة", type: "number", value: "5", required: true, min: "1", max: "3" }), /3 أو أقل/);
  assert.match(fieldProblem({ name: "email", label: "البريد الإلكتروني", type: "email", value: "not-an-email", required: true }), /بريد إلكتروني صحيح/);
  assert.equal(fieldProblem({ name: "notes", label: "ملاحظات", value: "" }), null);
});

test("typed values survive a re-render and are dropped only after success", () => {
  const pickup = field({ name: "pickup", value: "شارع اختبار ١٠" });
  const area = field({ name: "area", type: "select", value: "شبين القناطر" });
  const share = field({ name: "share_locations", type: "checkbox", checked: true });
  const deliveryForm = form("delivery-request", [pickup, area, share]);

  captureDraft(deliveryForm);
  assert.equal(hasDraft(deliveryForm), true);

  pickup.value = "";
  area.value = "";
  share.checked = false;
  const scope = { querySelectorAll: (selector) => (selector === "form[data-form]" ? [deliveryForm] : []) };
  assert.equal(restoreDrafts(scope), 3);
  assert.equal(pickup.value, "شارع اختبار ١٠");
  assert.equal(area.value, "شبين القناطر");
  assert.equal(share.checked, true);

  clearDraft(deliveryForm);
  pickup.value = "";
  restoreDrafts(scope);
  assert.equal(pickup.value, "");
});

test("two forms of the same kind keep separate drafts", () => {
  const first = form("product-edit", [field({ name: "name", value: "زيت" })], { "product-id": "p1" });
  const second = form("product-edit", [field({ name: "name", value: "سكر" })], { "product-id": "p2" });
  assert.notEqual(formKey(first), formKey(second));
  captureDraft(first);
  captureDraft(second);
  assert.equal(hasDraft(second), true);
  clearDraft(first);
  assert.equal(hasDraft(first), false);
  assert.equal(hasDraft(second), true);
  clearDraft(second);
});

test("the app validates before submitting, keeps the DOM on error and restores drafts on render", () => {
  assert.match(main, /import \{ captureDraft, clearDraft, gateConsent, restoreDrafts, showFormError, validateForm \} from "\.\/formguard\.js"/);
  assert.match(main, /captureDraft\(form\);\n  if \(validateForm\(form\)\.length\) return;/);
  assert.match(main, /restoreDrafts\(root\);/);
  assert.match(main, /gateConsent\(root\);/);
  assert.match(main, /showFormError\(form, message\)/);
  assert.match(main, /if \(submitted\) \{ clearDraft\(form\); render\(\); \}/);
  // The old failure path re-rendered the whole app and wiped every field.
  assert.doesNotMatch(main, /catch \(error\) \{\n    render\(\);\n    showToast\(error\.message \|\| "تعذر إكمال العملية\.", "error"\);/);
});

test("error styling exists for light and dark, and only the marked field turns red", () => {
  assert.match(css, /\.field-error \{[^}]*color: #b42318/);
  assert.match(css, /input\[aria-invalid="true"\], select\[aria-invalid="true"\], textarea\[aria-invalid="true"\]/);
  assert.match(css, /html\[data-theme=dark\] \.field-error/);
  assert.doesNotMatch(css, /form:invalid/);
});
