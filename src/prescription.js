// روشتة العيادة: قايمة أدوية الدكتور، التركيبات الجاهزة، وورقة A4 تطلع من الموبايل.
//
// The doctor's list is the only source. Nothing here suggests a drug, checks a dose or knows a
// drug database: the doctor types a line once, and taps it afterwards. The sheet carries his name
// and his clinic's name, and a line saying it was issued by him.
import { escapeHTML, formatDate } from "./domain.js";

function e(value) {
  return escapeHTML(value == null ? "" : value);
}

// The draft survives a re-render: the lines the doctor picked, and which visit they belong to.
export const rxDraft = {
  orderId: "",
  lines: [],
  drugs: [],
  presets: [],
  existing: null,
  loading: false,
  error: "",
  busy: false
};

export function resetRxDraft() {
  rxDraft.orderId = "";
  rxDraft.lines = [];
  rxDraft.drugs = [];
  rxDraft.presets = [];
  rxDraft.existing = null;
  rxDraft.loading = false;
  rxDraft.error = "";
  rxDraft.busy = false;
}

export function rxLine(name, dose, duration) {
  return { name: String(name || "").trim(), dose: String(dose || "").trim(), duration: String(duration || "").trim() };
}

function sameLine(a, b) {
  return rxLine(a.name).name.toLowerCase() === rxLine(b.name).name.toLowerCase();
}

export function addRxLine(line) {
  const next = rxLine(line.name, line.dose, line.duration);
  if (next.name.length < 2) return false;
  if (rxDraft.lines.some((l) => sameLine(l, next))) return false;
  rxDraft.lines = rxDraft.lines.concat([next]).slice(0, 20);
  return true;
}

export function removeRxLine(index) {
  rxDraft.lines = rxDraft.lines.filter((_, i) => i !== index);
}

export function addPresetLines(items) {
  const list = Array.isArray(items) ? items : [];
  let added = 0;
  for (const item of list) {
    if (addRxLine(item)) added += 1;
  }
  return added;
}

function lineRow(line, index, disabled) {
  return '<li class="rx-line">' +
    '<div class="rx-line-main"><strong>' + e(line.name) + '</strong>' +
    (line.dose ? '<span>' + e(line.dose) + '</span>' : '') +
    (line.duration ? '<span>' + e(line.duration) + '</span>' : '') +
    '</div>' +
    '<button type="button" class="rx-line-x" data-action="rx-remove-line" data-index="' + index + '" aria-label="امسح السطر"' + (disabled ? ' disabled' : '') + '>×</button>' +
    '</li>';
}

function drugChip(drug, disabled) {
  return '<button type="button" class="rx-chip" data-action="rx-pick-drug" data-name="' + e(drug.name) + '"' +
    ' data-dose="' + e(drug.dose || '') + '" data-duration="' + e(drug.duration || '') + '"' + (disabled ? ' disabled' : '') + '>' +
    '<strong>' + e(drug.name) + '</strong>' +
    (drug.dose || drug.duration ? '<small>' + e([drug.dose, drug.duration].filter(Boolean).join(' · ')) + '</small>' : '') +
    '</button>';
}

export function rxModal(state) {
  const disabled = Boolean(state.busy) || rxDraft.busy;
  const drugs = Array.isArray(rxDraft.drugs) ? rxDraft.drugs : [];
  const presets = Array.isArray(rxDraft.presets) ? rxDraft.presets : [];
  const lines = Array.isArray(rxDraft.lines) ? rxDraft.lines : [];
  const head = '<div class="rx-head"><span class="eyebrow">روشتة</span><h2>روشتة الزيارة</h2>' +
    '<p class="modal-subtitle">اختار من قايمتك أو اكتب دوا جديد — الجديد بيتحفظ في قايمتك لوحده.</p></div>';

  if (rxDraft.loading) {
    return '<div class="modal-backdrop" data-action="rx-close"><section class="modal-card rx-card" role="dialog" aria-modal="true" aria-label="روشتة">' +
      '<button class="modal-close" data-action="rx-close" aria-label="إغلاق">×</button>' + head +
      '<p class="geo-hint">بنجهّز قايمة الأدوية…</p></section></div>';
  }

  const picked = lines.length
    ? '<ul class="rx-lines">' + lines.map((l, i) => lineRow(l, i, disabled)).join('') + '</ul>'
    : '<p class="geo-hint">لسه مفيش أدوية في الروشتة.</p>';

  const presetRow = presets.length
    ? '<div class="rx-presets">' + presets.map((p) =>
        '<button type="button" class="rx-preset" data-action="rx-use-preset" data-preset="' + e(p.id) + '"' + (disabled ? ' disabled' : '') + '>' +
        '<strong>' + e(p.label) + '</strong><small>' + e(String((p.items || []).length)) + ' دوا</small></button>').join('') + '</div>'
    : '';

  const listRow = drugs.length
    ? '<div class="rx-drugs">' + drugs.map((d) => drugChip(d, disabled)).join('') + '</div>'
    : '<p class="geo-hint">قايمتك فاضية. أول دوا تكتبه هنا هيتحفظ فيها وتلاقيه بضغطة المرة الجاية.</p>';

  return '<div class="modal-backdrop" data-action="rx-close"><section class="modal-card rx-card" role="dialog" aria-modal="true" aria-label="روشتة">' +
    '<button class="modal-close" data-action="rx-close" aria-label="إغلاق">×</button>' +
    head +
    (rxDraft.error ? '<p class="form-error">' + e(rxDraft.error) + '</p>' : '') +
    '<section class="rx-block"><h3>الروشتة (' + lines.length + ')</h3>' + picked + '</section>' +
    (presetRow ? '<section class="rx-block"><h3>تركيبات جاهزة</h3>' + presetRow + '</section>' : '') +
    '<section class="rx-block"><h3>قايمتي</h3>' + listRow + '</section>' +
    '<section class="rx-block"><h3>دوا جديد</h3>' +
      '<div class="rx-new" data-rx-new>' +
        '<label>اسم الدوا<input data-rx-field="name" maxlength="120" autocomplete="off" placeholder="مثال: باراسيتامول شراب"></label>' +
        '<label>الجرعة<input data-rx-field="dose" maxlength="80" autocomplete="off" placeholder="مثال: 5 مل 3 مرات"></label>' +
        '<label>المدة<input data-rx-field="duration" maxlength="80" autocomplete="off" placeholder="مثال: 5 أيام"></label>' +
        '<button type="button" class="btn btn-outline btn-small" data-action="rx-add-new"' + (disabled ? ' disabled' : '') + '>أضف للروشتة</button>' +
      '</div>' +
      '<form data-form="rx-new-preset" novalidate class="rx-new rx-new-preset">' +
        '<label>اسم التركيبة (مثال: برد أطفال)<input name="label" minlength="2" maxlength="60" autocomplete="off" placeholder="مثال: برد أطفال"></label>' +
        '<button type="submit" class="btn btn-outline btn-small"' + (disabled || !lines.length ? ' disabled' : '') + '>احفظها تركيبة</button>' +
      '</form>' +
    '</section>' +
    '<div class="rx-actions">' +
      '<button type="button" class="btn btn-primary btn-cta" data-action="rx-save"' + (disabled || !lines.length ? ' disabled' : '') + '>حفظ الروشتة واعرضها</button>' +
      '<button type="button" class="rx-cancel" data-action="rx-close">إلغاء</button>' +
    '</div>' +
    '</section></div>';
}

// A date the pharmacist reads in one glance: «٢٨ ديسمبر ٢٠٢٦ · ٥:٤٦ م».
function rxDate(value) {
  const d = value ? new Date(value) : new Date();
  if (Number.isNaN(d.getTime())) return "";
  const day = new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", day: "numeric", month: "long", year: "numeric" }).format(d);
  const time = new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", hour: "numeric", minute: "2-digit" }).format(d);
  return day + " · " + time;
}

// The A4 sheet. Black on white, no fills, so it prints the same on any printer.
export function rxSheetHtml(data) {
  const items = Array.isArray(data?.items) ? data.items : [];
  const rows = items.map((it, i) =>
    '<tr><td class="rx-n">' + e(String(i + 1)) + '</td>' +
    '<td class="rx-d">' + e(it.name) + (it.dose ? '<div class="rx-sub">' + e(it.dose) + '</div>' : '') + '</td>' +
    '<td class="rx-t">' + e(it.duration || '') + '</td></tr>').join('');
  return '<div class="rx-sheet" dir="rtl">' +
    '<header class="rx-sheet-head">' +
      '<div class="rx-sheet-clinic"><h1>' + e(data?.clinic_name || data?.doctor_name || 'عيادة') + '</h1>' +
        (data?.specialty ? '<p>' + e(data.specialty) + '</p>' : '') + '</div>' +
      '<div class="rx-sheet-doc"><strong>' + e(data?.doctor_name || '') + '</strong>' +
        '<span>' + e(data?.specialty || 'طبيب') + '</span></div>' +
    '</header>' +
    ((data?.clinic_address || data?.clinic_phone)
      ? '<div class="rx-sheet-contact">' +
          (data.clinic_address ? '<span>' + e(data.clinic_address) + '</span>' : '') +
          (data.clinic_phone ? '<span dir="ltr">' + e(data.clinic_phone) + '</span>' : '') +
        '</div>'
      : '') +
    '<div class="rx-sheet-meta">' +
      '<span><b>المريض:</b> ' + e(data?.patient_name || '—') + '</span>' +
      '<span><b>التاريخ:</b> ' + e(rxDate(data?.issued_at)) + '</span>' +
      (data?.order_ref ? '<span><b>الزيارة:</b> ' + e(data.order_ref) + '</span>' : '') +
    '</div>' +
    '<div class="rx-mark">℞</div>' +
    '<table class="rx-table"><thead><tr><th>#</th><th>الدوا والجرعة</th><th>المدة</th></tr></thead><tbody>' + rows + '</tbody></table>' +
    '<footer class="rx-sheet-foot">' +
      '<p>هذه الروشتة صادرة من الطبيب المذكور أعلاه. وصلة تطبع الورقة فقط.</p>' +
      '<div class="rx-sign"><span>توقيع الطبيب</span><i></i></div>' +
    '</footer>' +
    '</div>';
}

// A print overlay attached to <body> so the app chrome never reaches the paper.
export function openRxSheet(data) {
  closeRxSheet();
  const wrap = document.createElement("div");
  wrap.id = "rx-print";
  wrap.innerHTML = '<div class="rx-print-bar"><button type="button" class="btn btn-primary btn-small" data-rx-print>حفظ PDF / طباعة</button>' +
    '<button type="button" class="btn btn-outline btn-small" data-rx-close>رجوع</button></div>' + rxSheetHtml(data);
  document.body.appendChild(wrap);
  document.body.classList.add("rx-print-open");
  wrap.querySelector("[data-rx-print]")?.addEventListener("click", () => window.print());
  wrap.querySelector("[data-rx-close]")?.addEventListener("click", closeRxSheet);
  return wrap;
}

export function closeRxSheet() {
  document.getElementById("rx-print")?.remove();
  document.body.classList.remove("rx-print-open");
}
