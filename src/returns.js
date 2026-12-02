// Returns for delivered store orders (goods only). DRAFT policy, TEST backend only.
// Pure rendering helpers: no network, no state. main.js owns data loading and click handling.
import { escapeHTML, formatEGP, formatEGPExact } from "./domain.js";

export const RETURN_STATUS_LABEL = {
  requested: "مطلوب",
  under_review: "قيد مراجعة التاجر",
  approved: "موافق عليه",
  rejected: "مرفوض",
  escalated: "مُصعَّد لدعم وصلة",
  handed_over: "تم تسليم المنتج للتاجر",
  inspected: "تم الفحص",
  refund_recorded: "التاجر سجّل رد المبلغ، بانتظار تأكيد العميل",
  refund_confirmed: "العميل أكد استلام المبلغ",
  closed: "مغلق"
};

export const RETURN_KIND_LABEL = { defect: "عيب أو عدم مطابقة", change_of_mind: "تغيير رأي" };

export const MIND_REJECTION_LABEL = {
  perishable: "سلعة سريعة التلف",
  hygiene_opened: "ملابس داخلية أو فستان زفاف اتشال غلافه",
  custom_made: "اتصنع بمواصفات حددها العميل",
  condition_changed: "حالة المنتج اتغيرت بسبب العميل",
  cosmetics: "مستلزمات أو مستحضرات تجميل",
  sealed_media: "كتب أو برامج",
  jewelry: "حلي أو مجوهرات",
  other_statutory: "استثناء قانوني تاني (اكتب المادة أو النص اللي بتستند له)"
};

export const DEFECT_REJECTION_LABEL = {
  no_defect_found: "ما لقيتش عيب في المنتج",
  not_this_order: "المنتج مش من الطلب ده",
  other: "سبب تاني (اكتب السبب)"
};

const NOTE_LABEL = { ...DEFECT_REJECTION_LABEL, ...MIND_REJECTION_LABEL };

const ROLE_LABEL = { customer: "العميل", merchant: "التاجر", staff: "دعم وصلة", admin: "دعم وصلة", system: "تلقائي" };

const ESCALATION_TEXT = {
  rejection_disputed: "العميل اعترض على الرفض، والطلب عند دعم وصلة.",
  merchant_late: "التاجر اتأخر عن الرد، والطلب عند دعم وصلة.",
  amount_dispute: "المبلغ المسجل أقل من المستحق، والفرق عند دعم وصلة.",
  refund_not_received: "العميل بيقول إنه ما استلمش المبلغ، والطلب عند دعم وصلة."
};

const WHEN = new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
function when(value) { const d = new Date(value); return Number.isNaN(d.getTime()) ? "" : WHEN.format(d); }

export function isActiveReturn(r) { return !!r && r.status !== "closed"; }

export function returnsForOrder(returns, orderId) {
  return (Array.isArray(returns) ? returns : []).filter((r) => r.order_id === orderId);
}

// Quantity still open for a new return: refunded ones and active ones count, cancelled or support-closed ones do not.
export function returnableQty(order, returns) {
  const used = returnsForOrder(returns, order.id).filter((r) => r.status !== "closed" || r.outcome === "refunded").reduce((sum, r) => sum + Number(r.qty || 0), 0);
  return Math.max(Number(order.quantity || 0) - used, 0);
}

export function canOfferReturn(order, returns) {
  if (!order || order.status !== "done" || order.product_id == null) return false;
  if (returnsForOrder(returns, order.id).some(isActiveReturn)) return false;
  return returnableQty(order, returns) > 0;
}

function disabledAttr(disabled) { return disabled ? "disabled" : ""; }

function timeline(events) {
  const list = Array.isArray(events) ? events : [];
  if (!list.length) return "";
  return `<ol class="ret-tl">${list.map((e) => `<li><strong>${escapeHTML(RETURN_STATUS_LABEL[e.to] || e.to)}</strong><span>${escapeHTML(ROLE_LABEL[e.role] || "")}${e.at ? ` · ${escapeHTML(when(e.at))}` : ""}</span>${e.note ? `<p>${escapeHTML(NOTE_LABEL[e.note] || e.note)}</p>` : ""}</li>`).join("")}</ol>`;
}

function shippingLine(r) {
  if (r.shipping_payer === "merchant") return "مصاريف شحن الإرجاع على التاجر.";
  if (r.shipping_payer === "customer") return "مصاريف شحن الإرجاع على العميل.";
  return "مصاريف شحن الإرجاع لسه ما اتحددتش. بتتفق عليها مع التاجر قبل التسليم.";
}

function rejectionText(r) {
  const label = r.reason_kind === "change_of_mind" ? MIND_REJECTION_LABEL[r.rejection_code] : DEFECT_REJECTION_LABEL[r.rejection_code];
  return `${label || ""}${r.rejection_note ? `${label ? ": " : ""}${r.rejection_note}` : ""}`;
}

function facts(r, role) {
  const out = [];
  out.push(`<div class="order-meta"><span>${escapeHTML(RETURN_KIND_LABEL[r.reason_kind] || "")} · ${escapeHTML(String(r.qty))} من ${escapeHTML(String(r.order_qty))}</span></div>`);
  if (r.reason_note) out.push(`<p class="order-detail"><b>${role === "customer" ? "ملاحظتك" : "ملاحظة العميل"}:</b> ${escapeHTML(r.reason_note)}</p>`);
  if (["requested", "under_review"].includes(r.status) && r.merchant_due_at) out.push(`<p class="order-detail">هدف رد التاجر: ${escapeHTML(when(r.merchant_due_at))}. ده هدف خدمة من وصلة، مش مدة قانونية.</p>`);
  if (r.status === "approved") out.push(`<p class="order-detail"><b>طريقة تسليم المنتج:</b> ${escapeHTML(r.handover_note || "")}</p><p class="order-detail">${escapeHTML(shippingLine(r))}</p>`);
  if (r.status === "rejected") out.push(`<p class="order-detail"><b>سبب الرفض:</b> ${escapeHTML(rejectionText(r))}</p>`);
  if (r.status === "escalated" && ESCALATION_TEXT[r.escalation_reason]) {
    // amount_dispute is also raised by the customer ("another amount is still owed") while the recorded refund equals the due amount.
    const text = r.escalation_reason === "amount_dispute" && !(Number(r.dispute_egp) > 0) ? "العميل بيقول إن فيه مبلغ تاني مستحق، والطلب مفتوح عند دعم وصلة." : ESCALATION_TEXT[r.escalation_reason];
    out.push(`<p class="order-detail">${escapeHTML(text)}</p>`);
  }
  if (role !== "customer" && r.internal_alert_at && ["approved", "handed_over", "inspected"].includes(r.status)) out.push(`<p class="order-detail"><b>تنبيه داخلي:</b> قربت مهلة الأسبوع المنصوص عليها ولسه مفيش رد مسجل. ده تنبيه من وصلة ومش بيغير أي مدة قانونية.</p>`);
  if (r.refund_due_egp != null) out.push(`<p class="order-detail"><b>قيمة المرتجع المستحقة:</b> ${escapeHTML(formatEGP(r.refund_due_egp))} (قيمة الكمية المرجعة بس)</p>`);
  if (r.refund_recorded_egp != null && r.status !== "inspected") out.push(`<p class="order-detail"><b>المبلغ اللي سجله التاجر:</b> ${escapeHTML(formatEGP(r.refund_recorded_egp))}${Number(r.dispute_egp) > 0 ? ` · الفرق المتنازع عليه ${escapeHTML(formatEGP(r.dispute_egp))}` : ""}</p>`);
  if (r.status === "refund_recorded") out.push(`<p class="order-detail">${r.referred_at ? "المرتجع لسه مفتوح واتحال لدعم وصلة لأن استلام المبلغ ما اتأكدش. السكوت لا يقفله." : "المرتجع لسه مفتوح لحد ما العميل يأكد استلام المبلغ."}</p>`);
  if (Number(r.delivery_fee_egp) > 0 && !(Number(r.wasla_fee_refund_due_egp) > 0)) out.push(`<p class="order-detail"><b>رسوم التوصيل المسجلة للطلب:</b> ${escapeHTML(formatEGP(r.delivery_fee_egp))} مش داخلة في قيمة المرتجع المحسوبة، وبتتراجع مع دعم وصلة.</p>`);
  if (Number(r.wasla_fee_refund_due_egp) > 0) {
    const fee = escapeHTML(formatEGPExact(r.wasla_fee_refund_due_egp));
    const partial = Number(r.order_qty) > 0 && Number(r.qty) < Number(r.order_qty);
    const feeLabel = partial ? `رسوم التوصيل بنسبة الكمية المرتجعة (${escapeHTML(String(r.qty))} من ${escapeHTML(String(r.order_qty))})` : "رسوم التوصيل الأصلية";
    let t;
    // The owner chose cash with the courier as the way Wasla hands this refund over; the customer confirms receipt in the app.
    if (r.wasla_fee_refund_recorded_egp == null) t = `لأن ده عيب أو عدم مطابقة، وصلة هترد ${feeLabel} ${fee} كاش مع المندوب من حسابها، مش من التاجر. لسه ما اتسجلش.`;
    else if (r.wasla_fee_refund_confirmed_at) t = `وصلة رددت ${feeLabel} ${fee} كاش مع المندوب، وانت أكدت استلامها.`;
    else if (r.wasla_fee_refund_disputed_at) t = `وصلة سجلت رد ${fee} كاش مع المندوب، وانت بلّغت إنك ما استلمتهوش. دعم وصلة بيراجع ومحتاج يسجل تفاصيل الرد.`;
    else t = `وصلة سجلت رد ${fee} كاش مع المندوب (${feeLabel}) من حسابها، مش من التاجر. تسجيلها مش إثبات إنك استلمته: أكد الاستلام أو بلّغ إنه ما وصلش.`;
    out.push(`<p class="order-detail"><b>رد رسوم التوصيل:</b> ${t}</p>`);
    if (r.status === "refund_confirmed") out.push(`<p class="order-detail">قيمة السلع اتأكدت، والمرتجع مفتوح لحد ما يتأكد رد رسوم التوصيل.</p>`);
  }
  else if (r.fee_partial_open) out.push(`<p class="order-detail"><b>رسوم التوصيل:</b> نسبة الكمية المرتجعة من الرسوم أقل من جنيه، فمفيش مبلغ مسجل، وبتتراجع مع دعم وصلة.</p>`);
  if (Array.isArray(r.photo_paths) && r.photo_paths.length) out.push(`<div class="order-card-actions"><button class="btn btn-outline btn-small" data-action="return-photos" data-return-id="${escapeHTML(r.id)}" data-paths="${escapeHTML(r.photo_paths.join("|"))}">عرض الصور (${r.photo_paths.length})</button></div><div class="ret-photos" aria-live="polite"></div>`);
  if (r.status === "closed") out.push(`<p class="order-detail">${r.outcome === "refunded" ? "اتقفل بتأكيد العميل استلام المبلغ." : r.outcome === "cancelled_by_customer" ? "العميل ألغى الطلب." : "اتقفل بقرار دعم وصلة."}</p>`);
  return out.join("");
}

function pill(status) { return `<span class="status-pill ret-st-${escapeHTML(status)}"><i></i>${escapeHTML(RETURN_STATUS_LABEL[status] || status)}</span>`; }

function customerFeeButtons(r, busy) {
  if (r.wasla_fee_refund_recorded_egp == null || r.wasla_fee_refund_confirmed_at || r.wasla_fee_refund_disputed_at || r.status === "closed") return "";
  const d = disabledAttr(busy);
  const id = escapeHTML(r.id);
  return `<div class="order-card-actions"><button class="btn btn-primary btn-small" data-action="return-fee-confirm" data-received="yes" data-return-id="${id}" ${d}>استلمت رد رسوم التوصيل</button><button class="btn btn-outline btn-small" data-action="return-fee-confirm" data-received="no" data-return-id="${id}" ${d}>ما استلمتش رد الرسوم</button></div>`;
}

function customerActions(r, busy) {
  return customerActionsMain(r, busy) + customerFeeButtons(r, busy);
}

function customerActionsMain(r, busy) {
  const d = disabledAttr(busy);
  const id = escapeHTML(r.id);
  if (r.status === "rejected") return `<div class="order-card-actions"><button class="btn btn-outline btn-small" data-action="return-dispute" data-return-id="${id}" ${d}>اعتراض على الرفض</button></div>`;
  if (r.status === "refund_recorded") return `<div class="order-card-actions"><button class="btn btn-primary btn-small" data-action="return-confirm" data-received="yes" data-return-id="${id}" ${d}>استلمت المبلغ</button><button class="btn btn-outline btn-small" data-action="return-confirm" data-received="no" data-return-id="${id}" ${d}>ما استلمتش</button><button class="btn btn-outline btn-small" data-action="return-other-amount" data-return-id="${id}" ${d}>استلمت قيمة الأصناف وفيه مبلغ تاني</button></div>`;
  if (["requested", "under_review", "approved"].includes(r.status)) return `<div class="order-card-actions"><button class="btn btn-outline btn-small" data-action="return-cancel" data-return-id="${id}" ${d}>إلغاء طلب المرتجع</button></div>`;
  return "";
}

function options(map) { return Object.entries(map).map(([k, v]) => `<option value="${escapeHTML(k)}">${escapeHTML(v)}</option>`).join(""); }

function merchantActions(r, busy) {
  const d = disabledAttr(busy);
  const id = escapeHTML(r.id);
  if (["requested", "under_review"].includes(r.status)) {
    const rej = r.reason_kind === "change_of_mind" ? MIND_REJECTION_LABEL : DEFECT_REJECTION_LABEL;
    return `${r.status === "requested" ? `<div class="order-card-actions"><button class="btn btn-outline btn-small" data-action="return-start-review" data-return-id="${id}" ${d}>بدأت المراجعة</button></div>` : ""}
      <form class="ret-form" data-form="return-approve" data-return-id="${id}"><label>طريقة تسليم المنتج ليك<input name="handover" maxlength="200" required placeholder="مثلًا: يسلمه في المحل من 10 لـ 5"></label><button class="btn btn-primary btn-small" type="submit" ${d}>موافقة</button></form>
      <form class="ret-form" data-form="return-reject" data-return-id="${id}"><label>سبب الرفض<select name="code" required><option value="">اختار</option>${options(rej)}</select></label><label>تفاصيل (مطلوبة لو اخترت "سبب تاني")<input name="note" maxlength="300"></label><p class="muted">${r.reason_kind === "change_of_mind" ? "رفض تغيير الرأي لازم يكون لاستثناء من القائمة." : "العميل يقدر يعترض، والخلاف على العيب بيروح لدعم وصلة."}</p><button class="btn btn-outline btn-small" type="submit" ${d}>رفض</button></form>`;
  }
  if (r.status === "approved") return `<div class="order-card-actions"><button class="btn btn-primary btn-small" data-action="return-received" data-return-id="${id}" ${d}>استلمت المنتج المرجع</button></div>`;
  if (r.status === "handed_over") return `<form class="ret-form" data-form="return-inspect" data-return-id="${id}"><label>ملاحظة الفحص (اختياري)<input name="note" maxlength="300"></label><button class="btn btn-primary btn-small" type="submit" ${d}>تم الفحص</button></form>`;
  if (r.status === "inspected") return `<form class="ret-form" data-form="return-refund" data-return-id="${id}"><p class="muted">المستحق هو قيمة الكمية المرجعة بس. لو سجلت أقل منه، الفرق بيتصعّد لدعم وصلة ولا يتقفل المرتجع.</p><label>المبلغ اللي رديته كاش (جنيه)<input name="amount" type="number" inputmode="numeric" min="1" max="${escapeHTML(String(r.refund_due_egp || ""))}" value="${escapeHTML(String(r.refund_due_egp || ""))}" required></label><button class="btn btn-primary btn-small" type="submit" ${d}>سجلت رد المبلغ</button></form>`;
  return "";
}

// Wasla-funded refund of the original delivery fee (defect or non-conformity, whole line). Staff records the exact due amount only.
function feeRefundForm(r, busy) {
  const due = Number(r.wasla_fee_refund_due_egp);
  const disputed = Boolean(r.wasla_fee_refund_disputed_at);
  if (!(due > 0) || (r.wasla_fee_refund_recorded_egp != null && !disputed)) return "";
  if (!["inspected", "refund_recorded", "refund_confirmed"].includes(r.status)) return "";
  return `<form class="ret-form" data-form="return-fee" data-return-id="${escapeHTML(r.id)}"><p class="muted">${disputed ? "العميل بلّغ إنه ما استلمش رد الرسوم. اكتب تفاصيل الرد وسجّله تاني." : "رد رسوم التوصيل الأصلية للعميل من حساب وصلة: " + escapeHTML(formatEGPExact(due)) + ". سجّل بعد ما ترد للعميل فعلًا. التسجيل مش إثبات استلام، والعميل هو اللي بيأكد."}</p><input type="hidden" name="amount" value="${escapeHTML(String(due))}"><label>${disputed ? "تفاصيل الرد (مطلوبة)" : "ملاحظة (اختياري)"}<input name="note" maxlength="300" ${disputed ? "minlength=\"3\" required" : ""}></label><button class="btn btn-primary btn-small" type="submit" ${disabledAttr(busy)}>سجّل رد الرسوم (${escapeHTML(formatEGPExact(due))})</button></form>`;
}

function staffActions(r, busy, couriers) {
  return staffDecisionForm(r, busy) + feeRefundForm(r, busy) + custodyBlock(r, busy, couriers);
}

// The custody stages stay separate: allocation caps the amount, the courier handover is a custody row, staff recording is the customer payment,
// and only the customer's own confirmation closes the custody as delivered. A returned custody needs a receiver and a written proof.
function custodyBlock(r, busy, couriers) {
  const due = Number(r.wasla_fee_refund_due_egp);
  if (!(due > 0) || r.status === "closed") return "";
  const c = r.fee_custody;
  const d = disabledAttr(busy);
  const list = Array.isArray(couriers) ? couriers : [];
  if (c && c.status === "with_courier") {
    return `<div class="ret-custody"><p class="order-detail"><b>عهدة مع المندوب:</b> ${escapeHTML(c.courier_name || "مندوب")} · ${escapeHTML(formatEGPExact(Number(c.amount)))} · مفتوحة</p><form class="ret-form" data-form="return-fee-custody-return" data-return-id="${escapeHTML(r.id)}" data-custody-id="${escapeHTML(c.id)}"><label>إثبات رجوع العهدة للإدارة (مطلوب)<input name="note" minlength="5" maxlength="300" required placeholder="مثال: استلمتها نقدًا في الخزنة"></label><button class="btn btn-outline btn-small" type="submit" ${d}>سجّل رجوع العهدة للإدارة</button></form><p class="muted ret-note">رجوع العهدة مش تأكيد استلام من العميل. العميل هو اللي بيأكد، وساعتها بس بتتقفل كمُسلّمة.</p></div>`;
  }
  if (c && c.status === "delivered") return `<p class="order-detail ret-custody"><b>العهدة اتقفلت:</b> العميل أكد استلام ${escapeHTML(formatEGPExact(Number(c.amount)))} من ${escapeHTML(c.courier_name || "المندوب")}.</p>`;
  if (c && c.status === "returned") return `<p class="order-detail ret-custody"><b>رجعت للإدارة:</b> ${escapeHTML(formatEGPExact(Number(c.amount)))} استلمها ${escapeHTML(c.returned_to_name || "الإدارة")}${c.close_note ? " · " + escapeHTML(c.close_note) : ""}.</p>`;
  if (r.wasla_fee_refund_recorded_egp != null) return `<p class="order-detail ret-custody">رد الرسوم اتسجل مدفوع، فمفيش عهدة جديدة.</p>`;
  if (!list.length) return `<p class="muted ret-note">مفيش مندوب معتمد ونشط لتسليم العهدة.</p>`;
  return `<form class="ret-form" data-form="return-fee-custody-issue" data-return-id="${escapeHTML(r.id)}"><p class="muted">عهدة للمندوب قبل الزيارة، بحد أقصى المستحق المعتمد ${escapeHTML(formatEGPExact(due))}. تسليم العهدة مش إثبات استلام العميل.</p><label>المندوب<select name="courier_id" required><option value="">اختر مندوبًا</option>${list.map((p) => `<option value="${escapeHTML(p.id)}">${escapeHTML(p.display_name)}</option>`).join("")}</select></label><input type="hidden" name="amount" value="${escapeHTML(String(due))}"><label>ملاحظة (اختياري)<input name="note" maxlength="300"></label><button class="btn btn-primary btn-small" type="submit" ${d}>تسليم عهدة ${escapeHTML(formatEGPExact(due))}</button></form>`;
}

function staffDecisionForm(r, busy) {
  const d = disabledAttr(busy);
  const referred = r.status === "refund_recorded" && r.referred_at;
  if (r.status !== "escalated" && !referred) return "";
  const acts = [];
  if (["rejection_disputed", "merchant_late"].includes(r.escalation_reason)) acts.push(["approve", "موافقة على المرتجع (اكتب طريقة التسليم)"]);
  if (r.status === "escalated") acts.push(["send_back", "رجّعه للتاجر أو للخطوة السابقة"]);
  acts.push(["close", "قفل المرتجع بقرار دعم"]);
  return `<form class="ret-form" data-form="return-staff" data-return-id="${escapeHTML(r.id)}"><label>القرار<select name="action" required>${acts.map(([k, v]) => `<option value="${k}">${escapeHTML(v)}</option>`).join("")}</select></label><label>ملاحظة القرار (مطلوبة)<input name="note" minlength="3" maxlength="300" required></label><button class="btn btn-primary btn-small" type="submit" ${d}>حفظ القرار</button></form>`;
}

export function returnCard(r, role, busy = false, couriers = []) {
  const title = `${escapeHTML(r.item_name || "منتج")}${r.order_ref ? ` · <bdi dir="ltr">#${escapeHTML(String(r.order_ref).replace(/^[A-Za-z]+-/, ""))}</bdi>` : ""}`;
  const actions = role === "customer" ? customerActions(r, busy) : role === "merchant" ? merchantActions(r, busy) : staffActions(r, busy, couriers);
  return `<article class="order-card ret-card" id="return-${escapeHTML(r.id)}" data-return-status="${escapeHTML(r.status)}">
    <div class="ret-head"><strong>${title}</strong>${pill(r.status)}</div>
    ${facts(r, role)}
    ${actions}
    <details class="ret-history"><summary>سجل الحالات</summary>${timeline(r.events)}</details>
  </article>`;
}

// Customer, inside the order card: the open return (or the last one) and, when allowed, the request form.
export function customerReturnPanel(order, returns, busy = false) {
  const mine = returnsForOrder(returns, order.id);
  const shown = mine.find(isActiveReturn) || mine[0];
  let html = shown ? returnCard(shown, "customer", busy) : "";
  if (canOfferReturn(order, returns)) {
    const max = returnableQty(order, returns);
    const qtyField = max > 1 ? `<label>الكمية المرجعة<input name="qty" type="number" inputmode="numeric" min="1" max="${max}" value="1" required></label>` : `<input type="hidden" name="qty" value="1">`;
    html += `<details class="ret-request"><summary>طلب مرتجع</summary>
      <form class="ret-form" data-form="return-request" data-order-id="${escapeHTML(order.id)}">
        <p class="muted">سياسة المرتجعات النهائية بتتحدد قبل الإطلاق. المرتجع للسلع بس. الفلوس بترجع كاش من التاجر وانت بتأكد استلامها.</p>
        <p class="muted ret-note">لو المنتج فيه عيب أو مش اللي طلبته: وصلة بتتحمل الإرجاع، ورسوم التوصيل الأصلية بترجع لك، ومش بتدفع حاجة. لو غيّرت رأيك والمنتج حالته سليمة ويقدر يتباع تاني: تكلفة الإرجاع تتقسم بالنص بينك وبين وصلة. ده مش بيلغي أي حق ليك قانونًا.</p>
        ${qtyField}
        <fieldset><legend>السبب</legend>
          <label class="check-row"><input type="radio" name="kind" value="defect" required><span>${escapeHTML(RETURN_KIND_LABEL.defect)} (المدة أطول، من غير تكلفة عليك)</span></label>
          <label class="check-row"><input type="radio" name="kind" value="change_of_mind"><span>${escapeHTML(RETURN_KIND_LABEL.change_of_mind)} (في استثناءات منصوص عليها)</span></label>
        </fieldset>
        <label>تفاصيل (اختياري)<textarea name="note" rows="2" maxlength="500"></textarea></label>
        <label>صور (اختياري، لحد 3)<input type="file" name="photos" accept="image/*" multiple></label>
        <button class="btn btn-primary btn-small" type="submit" ${disabledAttr(busy)}>ابعت طلب المرتجع</button>
      </form></details>`;
  }
  return html ? `<div class="ret-box">${html}</div>` : "";
}

export function merchantReturnsSection(returns, busy = false) {
  const list = (Array.isArray(returns) ? returns : []).filter(isActiveReturn);
  if (!list.length) return "";
  return `<section class="page-panel" id="merchant-returns"><div class="section-heading"><div><span class="eyebrow">مرتجعات</span><h2>طلبات المرتجع (${list.length})</h2></div></div>${list.map((r) => returnCard(r, "merchant", busy)).join("")}</section>`;
}

export function staffReturnsSection(returns, busy = false, couriers = []) {
  // A Wasla fee refund that is due, or recorded and still unconfirmed, needs support even when nothing
  // escalated the return: otherwise the staff fee form would be unreachable.
  const feePending = (r) => Number(r.wasla_fee_refund_due_egp) > 0 && !r.wasla_fee_refund_confirmed_at && r.status !== "closed";
  const list = (Array.isArray(returns) ? returns : []).filter((r) => r.status === "escalated" || (r.status === "refund_recorded" && r.referred_at) || (r.internal_alert_at && ["approved", "handed_over", "inspected"].includes(r.status)) || feePending(r));
  const open = (Array.isArray(returns) ? returns : []).filter(isActiveReturn).length;
  return `<section class="page-panel" id="staff-returns"><div class="section-heading"><div><span class="eyebrow">مرتجعات</span><h2>مرتجعات محتاجة دعم</h2></div></div><p class="muted">مفتوح دلوقتي: ${open} · محتاج قرار: ${list.length}</p>${list.length ? list.map((r) => returnCard(r, "staff", busy, couriers)).join("") : '<p class="tracking-empty">مفيش مرتجعات محتاجة دعم دلوقتي.</p>'}</section>`;
}
