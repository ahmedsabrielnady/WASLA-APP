// Form guard: keeps what the customer typed and points at the one field that is wrong.
//
// The app re-renders every view from state, so any error used to wipe the whole form and
// report a single toast. Drafts live here (outside state) so a render cannot drop them,
// and they are cleared only after the form submits successfully.

const drafts = new Map();

const SKIP_TYPES = new Set(["submit", "button", "reset", "file", "image", "hidden"]);

// Consent is an act, not a remembered state (Ahmed, 8 Dec): the terms and privacy boxes are never
// captured or restored from a draft, and a form's submit stays disabled until the customer ticks them.
const CONSENT_NAMES = new Set(["terms", "privacy"]);

function isConsentBox(el) {
  return el?.type === "checkbox" && (CONSENT_NAMES.has(el.name) || Boolean(el.hasAttribute?.("data-consent")));
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^(?:\+?\d{9,15}|01\d{9})$/;

export function formKey(form) {
  const parts = [];
  for (const attr of Array.from(form?.attributes || [])) {
    if (!attr.name.startsWith("data-") || attr.name === "data-form") continue;
    parts.push(`${attr.name}=${attr.value}`);
  }
  parts.sort();
  return [form?.dataset?.form || "form", ...parts].join("|");
}

export function captureDraft(form) {
  if (!form) return null;
  const fields = {};
  for (const el of Array.from(form.elements || [])) {
    if (!el.name || el.disabled) continue;
    if (SKIP_TYPES.has(el.type)) continue;
    if (isConsentBox(el)) continue;
    if (el.type === "radio") {
      if (el.checked) fields[el.name] = { kind: "radio", value: el.value };
      continue;
    }
    if (el.type === "checkbox") {
      fields[el.name] = { kind: "checkbox", checked: Boolean(el.checked) };
      continue;
    }
    fields[el.name] = { kind: "value", value: String(el.value ?? "") };
  }
  drafts.set(formKey(form), fields);
  return fields;
}

export function hasDraft(form) {
  return drafts.has(formKey(form));
}

export function clearDraft(form) {
  drafts.delete(formKey(form));
}

export function dropDrafts() {
  drafts.clear();
}

export function restoreDrafts(scope) {
  if (!scope?.querySelectorAll) return 0;
  let restored = 0;
  for (const form of Array.from(scope.querySelectorAll("form[data-form]"))) {
    const draft = drafts.get(formKey(form));
    if (!draft) continue;
    for (const el of Array.from(form.elements || [])) {
      const saved = el.name ? draft[el.name] : null;
      if (!saved) continue;
      if (isConsentBox(el)) { el.checked = false; continue; }
      if (saved.kind === "checkbox") el.checked = saved.checked;
      else if (saved.kind === "radio") { if (el.value === saved.value) el.checked = true; }
      else if (el.value !== saved.value) el.value = saved.value;
      restored += 1;
    }
  }
  return restored;
}

// The submit button of a form that carries a consent box waits for the customer's own tick. A form that
// was already disabled for another reason (a busy screen, a preview host) stays disabled either way.
export function gateConsent(scope) {
  if (!scope?.querySelectorAll) return 0;
  let gated = 0;
  for (const form of Array.from(scope.querySelectorAll("form"))) {
    const boxes = Array.from(form.elements || []).filter(isConsentBox);
    if (!boxes.length) continue;
    const submit = form.querySelector('button[type="submit"], input[type="submit"]');
    if (!submit) continue;
    const sync = () => {
      const ticked = boxes.every((box) => box.checked);
      submit.disabled = !ticked || submit.dataset.consentBase === "1";
    };
    if (submit.dataset.consentGate !== "1") {
      submit.dataset.consentGate = "1";
      submit.dataset.consentBase = submit.disabled ? "1" : "0";
      boxes.forEach((box) => box.addEventListener("change", sync));
      gated += 1;
    }
    sync();
  }
  return gated;
}

export function fieldLabel(el) {
  const label = el?.closest?.("label");
  if (!label) return el?.getAttribute?.("aria-label") || el?.name || "الحقل";
  const clone = label.cloneNode(true);
  for (const node of Array.from(clone.querySelectorAll("input, select, textarea, option, fieldset, button, small"))) node.remove();
  const text = String(clone.textContent || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(أوافق على|الموافقة على)\s*/, "")
    .replace(/[.:،؛]+$/g, "")
    .trim();
  return text || el?.name || "الحقل";
}

export function looksLikeIdentifier(value) {
  const v = String(value || "").trim();
  if (!v) return false;
  if (v.includes("@")) return EMAIL_RE.test(v);
  return PHONE_RE.test(v.replace(/[\s-]/g, ""));
}

// Pure check so it can be tested without a DOM. Returns one Arabic message, or null.
export function fieldProblem(spec = {}) {
  const label = spec.label || spec.name || "الحقل";
  const type = spec.type || "text";
  const value = String(spec.value ?? "").trim();
  if (type === "checkbox") {
    return spec.required && !spec.checked ? `لازم توافق على ${label}.` : null;
  }
  if (!value) {
    if (!spec.required) return null;
    return type === "select" || type === "select-one" || type === "radio" ? `اختار ${label}.` : `اكتب ${label}.`;
  }
  const minLength = Number(spec.minLength || 0);
  if (minLength > 0 && value.length < minLength) return `${label}: لازم ${minLength} أحرف على الأقل.`;
  if (type === "email" && !EMAIL_RE.test(value)) return "اكتب بريد إلكتروني صحيح.";
  if (spec.name === "identifier" && !looksLikeIdentifier(value)) return "اكتب رقم موبايل يبدأ بـ 01 أو بريد إلكتروني صحيح.";
  if (spec.name === "phone" && !PHONE_RE.test(value.replace(/[\s-]/g, ""))) return "اكتب رقم موبايل صحيح.";
  if (type === "number" && Number.isFinite(Number(value))) {
    const n = Number(value);
    const min = spec.min === undefined || spec.min === null || spec.min === "" ? null : Number(spec.min);
    const max = spec.max === undefined || spec.max === null || spec.max === "" ? null : Number(spec.max);
    if (min !== null && Number.isFinite(min) && n < min) return `${label}: لازم ${min} أو أكتر.`;
    if (max !== null && Number.isFinite(max) && n > max) return `${label}: لازم ${max} أو أقل.`;
  }
  return null;
}

export function clearFieldErrors(form) {
  if (!form?.querySelectorAll) return;
  for (const node of Array.from(form.querySelectorAll("[data-field-error]"))) node.remove();
  for (const node of Array.from(form.querySelectorAll("[data-form-error]"))) node.remove();
  for (const node of Array.from(form.querySelectorAll('[aria-invalid="true"]'))) node.removeAttribute("aria-invalid");
}

function errorHost(el) {
  if (el.type === "radio") return el.closest?.("fieldset") || el.closest?.("label") || el.parentElement;
  return el.closest?.("label") || el.parentElement;
}

export function markFieldError(el, message) {
  el.setAttribute("aria-invalid", "true");
  const host = errorHost(el);
  if (!host) return;
  const node = document.createElement("span");
  node.className = "field-error";
  node.setAttribute("data-field-error", el.name || "");
  node.setAttribute("role", "alert");
  node.textContent = message;
  if (host.tagName === "FIELDSET" || host.tagName === "LABEL") host.appendChild(node);
  else if (host.insertAdjacentElement) host.insertAdjacentElement("afterend", node);
}

function radioSpec(form, el) {
  const group = Array.from(form.elements || []).filter((x) => x.name === el.name);
  const checked = group.find((x) => x.checked);
  return {
    name: el.name,
    label: fieldLabel(el),
    type: "radio",
    value: checked ? checked.value : "",
    required: group.some((x) => x.required)
  };
}

// Marks every wrong field and returns them. An empty list means the form may be sent.
export function validateForm(form) {
  if (!form?.elements) return [];
  clearFieldErrors(form);
  const problems = [];
  const handled = new Set();
  for (const el of Array.from(form.elements)) {
    if (!el.name || el.disabled) continue;
    if (SKIP_TYPES.has(el.type)) continue;
    if (handled.has(el.name)) continue;
    let spec;
    if (el.type === "radio") {
      spec = radioSpec(form, el);
      handled.add(el.name);
    } else if (el.type === "checkbox") {
      spec = { name: el.name, label: fieldLabel(el), type: "checkbox", checked: Boolean(el.checked), required: Boolean(el.required) };
    } else {
      spec = {
        name: el.name,
        label: fieldLabel(el),
        type: el.type || "text",
        value: el.value,
        required: Boolean(el.required),
        minLength: Number(el.minLength) > 0 ? Number(el.minLength) : 0,
        min: el.getAttribute?.("min"),
        max: el.getAttribute?.("max")
      };
    }
    const message = fieldProblem(spec);
    if (!message) continue;
    problems.push({ name: el.name, message });
    markFieldError(el, message);
  }
  if (problems.length) {
    const first = form.querySelector?.('[aria-invalid="true"]');
    if (first) {
      first.scrollIntoView?.({ block: "center", behavior: "smooth" });
      first.focus?.({ preventScroll: true });
    }
  }
  return problems;
}

// One message for the whole form: for server and business errors that belong to no single field.
export function showFormError(form, message) {
  if (!form?.appendChild) return false;
  let node = form.querySelector?.("[data-form-error]");
  if (!node) {
    node = document.createElement("p");
    node.className = "form-error";
    node.setAttribute("data-form-error", "");
    node.setAttribute("role", "alert");
    form.appendChild(node);
  }
  node.textContent = message;
  node.scrollIntoView?.({ block: "center", behavior: "smooth" });
  return true;
}
