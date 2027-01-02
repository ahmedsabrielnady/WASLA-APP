import { escapeHTML, formatDate, formatEGP, sectorLabel, statusLabel, filterOrders, pageSlice, ORDERS_PAGE_SIZE, SECTORS } from "./domain.js";

const KIND_LABELS = Object.freeze({
  doctor: "طبيب",
  technician: "فني",
  teacher: "معلم",
  courier: "مندوب",
  merchant: "تاجر"
});

const SECTOR_PROVIDER_KINDS = Object.freeze({
  nursing: ["doctor", "technician"],
  maintenance: ["technician"],
  car: ["technician"],
  education: ["teacher"],
  delivery: ["courier"],
  food: ["merchant", "courier"]
});

function kindLabel(kind) {
  return KIND_LABELS[kind] || "مقدم خدمة";
}

function operationProviderName(providerId, providers) {
  const provider = providers.find((item) => item.id === providerId);
  if (!provider) return "غير معيّن";
  return provider.is_test
    ? `${provider.display_name} — تجريبي / لا يُستخدم للتعيين`
    : provider.display_name;
}

// An order that nobody answered is the customer giving up quietly. The console says how long it has waited;
// nothing is cancelled and no status is changed from here.
const WAIT_ALERT_MINUTES = 10;

// A new order nobody confirmed is the customer giving up quietly. The console keeps them in one
// place at the top, with the two choices, instead of leaving them buried in the orders list.
function stalledOrders(orders) {
  const now = Date.now();
  return orders
    .filter((order) => order.status === "new" && !order.is_test && order.created_at
      && (now - new Date(order.created_at).getTime()) / 60000 >= WAIT_ALERT_MINUTES)
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
}

// The owner's next move on a stalled order is a message to the merchant. Build it here so the
// console and the Telegram alert open the same chat with the same sentence already typed.
export function merchantWhatsApp(provider, order) {
  const phone = String(provider?.phone || "").trim();
  if (!/^01[0-9]{9}$/.test(phone)) return "";
  const text = encodeURIComponent("أهلاً، بخصوص الطلب " + String(order?.ref || "") + " — محتاج تأكيد حضرتك");
  return "https://wa.me/2" + phone + "?text=" + text;
}

function merchantChannel(provider, order) {
  const wa = merchantWhatsApp(provider, order);
  if (provider?.telegram_linked === true) return '<small class="ops-muted">تيليجرام مربوط</small>';
  if (wa) {
    return '<a class="btn btn-outline btn-small" href="' + escapeHTML(wa) + '" target="_blank" rel="noopener">واتساب التاجر</a>' +
      '<small class="ops-muted">قناة التاجر: واتساب فقط · ' + escapeHTML(String(provider.phone)) + '</small>';
  }
  return '<small class="ops-muted">مفيش قناة للتاجر: لا تيليجرام ولا رقم مسجل</small>';
}

function renderStalledOrders(orders, providers, canWrite) {
  const list = stalledOrders(orders);
  const head = '<div class="section-heading"><div><span class="eyebrow">متابعة</span><h2>طلبات واقفة</h2></div></div>';
  if (!list.length) {
    return `<section class="ops-section" id="stalled-orders">${head}<p class="ops-muted">مفيش طلبات واقفة دلوقتي.</p></section>`;
  }
  return `<section class="ops-section" id="stalled-orders">${head}
    <p class="ops-muted">طلبات عدّى عليها أكتر من ${WAIT_ALERT_MINUTES} دقيقة ولسه مستنية تأكيد. التاجر بيوصله تنبيه أول ما الطلب يتعمل، وإنت بيوصلك تنبيه بعد ${WAIT_ALERT_MINUTES} دقايق وتنبيه تاني بعد ٣٠ دقيقة. مفيش إلغاء تلقائي: القرار ليك.</p>
    <div class="ops-order-list">${list.map((order) => {
      const mins = Math.floor((Date.now() - new Date(order.created_at).getTime()) / 60000);
      const provider = providers.find((item) => item.id === order.provider_id);
      return `<article class="ops-order-card">
        <div class="ops-order-main">
          <strong>${escapeHTML(order.ref || "طلب")}</strong>
          <span>${escapeHTML(provider?.display_name || "بدون مقدم خدمة")}</span>
          <span class="ops-chip-warn">واقف من ${waitingLabel(mins)}</span>
          ${order.product_name ? `<small>${escapeHTML(order.product_name)}${order.price_egp != null ? " · " + escapeHTML(String(order.price_egp)) + " ج.م" : ""}</small>` : ""}
          <div class="ops-order-channel">${merchantChannel(provider, order)}</div>
        </div>
        <div class="order-card-actions">
          <button class="btn btn-primary btn-small" data-action="ops-set-status" data-order-id="${escapeHTML(order.id)}" data-status="confirmed" ${canWrite ? "" : "disabled"}>تأكيد الطلب</button>
          <button class="btn btn-danger-outline btn-small" data-action="ops-set-status" data-order-id="${escapeHTML(order.id)}" data-status="cancelled" ${canWrite ? "" : "disabled"}>إلغاء</button>
        </div>
      </article>`;
    }).join("")}</div></section>`;
}

function waitingMinutes(order) {
  if (!order || order.status !== "new" || !order.created_at) return null;
  const ms = Date.now() - new Date(order.created_at).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.floor(ms / 60000);
}

// Anything over an hour reads in hours, anything over a day in days. The Telegram alert and this
// console use the same rule, so a stalled order never says «4788 دقيقة» to anyone.
export function waitingLabel(minutes) {
  const mins = Math.max(0, Math.round(Number(minutes) || 0));
  const [n, unit] = mins < 60 ? [mins, "min"] : mins < 1440 ? [Math.round(mins / 60), "hour"] : [Math.round(mins / 1440), "day"];
  const words = {
    min: ["دقيقة", "دقيقتين", "دقايق"],
    hour: ["ساعة", "ساعتين", "ساعات"],
    day: ["يوم", "يومين", "أيام"]
  }[unit];
  if (n === 2) return words[1];
  if (n === 1) return `1 ${words[0]}`;
  if (n >= 3 && n <= 10) return `${n} ${words[2]}`;
  return `${n} ${words[0]}`;
}

function waitingChip(order) {
  const mins = waitingMinutes(order);
  if (mins === null) return "";
  if (mins < WAIT_ALERT_MINUTES) return `<span class="ops-muted">مستني رد من ${waitingLabel(mins)}</span>`;
  return `<span class="ops-chip-warn">مستني رد من ${waitingLabel(mins)} — عدّى ${WAIT_ALERT_MINUTES} دقيقة</span>`;
}

function renderOrderCard(order, providers, canWrite) {
  const transitions = ({
    new: [["confirmed", "تأكيد الطلب"], ["cancelled", "إلغاء"]],
    confirmed: [["in_progress", "بدء التنفيذ"], ["cancelled", "إلغاء"]],
    in_progress: [["done", "إنهاء الطلب"], ["cancelled", "إلغاء"]]
  })[order.status] || [];

  const statusActions = transitions.map(([nextStatus, label]) =>
    `<button class="btn ${nextStatus === "cancelled" ? "btn-danger-outline" : "btn-primary"} btn-small"
      data-action="ops-set-status"
      data-order-id="${escapeHTML(order.id)}"
      data-status="${nextStatus}"
      ${canWrite ? "" : "disabled"}>${label}</button>`
  ).join("");

  const compatibleKinds = SECTOR_PROVIDER_KINDS[order.sector] || [];
  const candidates = providers.filter((provider) =>
    provider.approved
    && provider.active
    && !provider.is_test
    && compatibleKinds.includes(provider.kind)
    && (order.sector !== "nursing" || provider.nursing_credential_verified === true)
  );

  let assignment = "";
  if (compatibleKinds.length && candidates.length) {
    assignment = `
      <form class="ops-action-form" data-form="operations-assign" data-order-id="${escapeHTML(order.id)}">
        <label>مقدم الخدمة
          <select name="provider_id" required>
            <option value="">اختر مقدمًا معتمدًا</option>
            ${candidates.map((provider) => `
              <option value="${escapeHTML(provider.id)}" ${provider.id === order.provider_id ? "selected" : ""}>
                ${escapeHTML(provider.display_name)} — ${escapeHTML(kindLabel(provider.kind))}
              </option>
            `).join("")}
          </select>
        </label>
        <button class="btn btn-outline btn-small" type="submit" ${canWrite ? "" : "disabled"}>تعيين</button>
      </form>`;
  } else if (order.sector === "nursing" && compatibleKinds.length) {
    assignment = '<p class="ops-muted">لا يوجد مقدم خدمة معتمد للتمريض. اعتمد بيانات التمريض من قسم اعتماد التمريض أولًا.</p>';
  } else if (compatibleKinds.length) {
    assignment = '<p class="ops-muted">لا يوجد مقدم خدمة معتمد ومتوافق مع هذا القطاع حاليًا.</p>';
  } else if (order.sector === "clinic") {
    assignment = '<p class="ops-muted">الحجوزات الطبية لها مسار مستقل؛ لا يتم تعيينها من أداة الطلبات العامة.</p>';
  }

  const schedulable = order.sector === "nursing" && ["new", "confirmed"].includes(order.status);
  const schedule = schedulable ? `
    ${order.preferred_at ? `<p class="ops-muted">الموعد المقترح من المريض: ${escapeHTML(formatCairoTime(order.preferred_at))} (مقترح فقط)</p>` : '<p class="ops-muted">المريض لم يقترح موعدًا.</p>'}
    <form class="ops-action-form" data-form="operations-schedule" data-order-id="${escapeHTML(order.id)}">
      <label>الموعد المؤكد (بتوقيت القاهرة)
        <input name="scheduled_at" type="datetime-local" required>
      </label>
      <button class="btn btn-outline btn-small" type="submit" ${canWrite ? "" : "disabled"}>تحديد الموعد المؤكد</button>
    </form>` : "";

  // «محتاج إيه»: what the customer wrote (or recorded) is what the price is set against, so it sits right
  // above the price box. A service with a range shows its ends and the server refuses anything outside them.
  const needBox = order.need_text || order.need_audio_path ? `
    <div class="ops-need">
      <strong>العميل محتاج:</strong>
      ${order.need_text ? `<p>${escapeHTML(String(order.need_text))}</p>` : '<p class="ops-muted">بعَت تسجيل صوتي بس، من غير نص.</p>'}
      ${order.need_audio_path ? `<button class="btn btn-outline btn-small" type="button" data-action="ops-need-audio" data-path="${escapeHTML(String(order.need_audio_path))}">اسمع التسجيل</button>` : ""}
    </div>` : "";
  const range = order.price_min_egp != null || order.price_max_egp != null
    ? `نطاق الخدمة: ${order.price_min_egp != null ? escapeHTML(formatEGP(order.price_min_egp)) : "—"} إلى ${order.price_max_egp != null ? escapeHTML(formatEGP(order.price_max_egp)) : "—"}`
    : "";
  const quote = ["new", "quoted"].includes(order.status) ? `
    ${needBox}
    ${order.status === "quoted" && order.quote_price_egp != null ? `<p class="ops-muted">عرض السعر المرسل: ${escapeHTML(Number(order.quote_price_egp))} ج.م. بانتظار موافقة العميل.</p>` : ""}
    <form class="ops-action-form" data-form="operations-quote" data-order-id="${escapeHTML(order.id)}">
      <label>عرض السعر بالجنيه ${range ? `<span class="ops-muted">(${range})</span>` : ""}
        <input name="price" type="number" min="${order.price_min_egp != null ? Number(order.price_min_egp) : 0}" max="${order.price_max_egp != null ? Number(order.price_max_egp) : 10000000}" step="1"
          value="${order.status === "quoted" && order.quote_price_egp != null ? Number(order.quote_price_egp) : (order.price_egp === null ? "" : Number(order.price_egp))}" required>
      </label>
      <button class="btn btn-outline btn-small" type="submit" ${canWrite ? "" : "disabled"}>إرسال عرض السعر</button>
    </form>` : "";

  const provider = operationProviderName(order.provider_id, providers);
  const address = order.sector === "clinic" ? "داخل العيادة" : (order.address || "لم يسجل عنوان");

  return `
    <article class="ops-order-card" id="ops-order-${escapeHTML(order.id)}">
      <div class="ops-order-head">
        <div><strong>${escapeHTML(order.ref || "طلب")}</strong><p>${escapeHTML(sectorLabel(order.sector))}</p></div>
        <span class="status-pill">${escapeHTML(statusLabel(order.status))}</span>
      </div>
      <div class="ops-order-meta">
        <span>أُنشئ: ${escapeHTML(formatDate(order.created_at))}</span>
        <span>السعر: ${order.price_egp === null ? "غير محدد" : escapeHTML(formatEGP(order.price_egp))}</span>
        <span>العربون: ${Number(order.deposit_egp) > 0 ? escapeHTML(formatEGP(order.deposit_egp)) : "لا يوجد"}</span>
        ${order.scheduled_at ? `<span>الموعد المؤكد: ${escapeHTML(formatCairoTime(order.scheduled_at))}</span>` : ""}
        <span>العنوان: ${escapeHTML(address)}</span>
        <span>مقدم الخدمة: ${escapeHTML(provider)}</span>
        ${order.customer_reachable === false ? '<span class="ops-chip-warn">العميل مش متابع على تليجرام — إشعارات الطلب مش هتوصله</span>' : ""}
        ${waitingChip(order)}
      </div>
      <div class="ops-action-area">
        ${statusActions}
        ${quote}
        ${assignment}
        ${schedule}
      </div>
    </article>
  `;
}

function formatCairoTime(value) {
  try {
    return new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }).format(new Date(value));
  } catch { return "غير محدد"; }
}

// Founder approval: section first, then specialty, then provider name and service price.
// The section list is built from the same SECTORS the storefront renders, so a sector can never
// exist in the shop and be missing from the approval screen. Specialties and the provider kinds
// each sector accepts are the only things kept here.
const SECTOR_KINDS = Object.freeze({
  clinic: ["doctor"],
  nursing: ["doctor", "technician"],
  food: ["merchant", "courier"],
  market: ["merchant"],
  shop: ["merchant"],
  maintenance: ["technician"],
  education: ["teacher"],
  car: ["technician"],
  delivery: ["courier"]
});

const SECTOR_SPECIALTIES = Object.freeze({
  clinic: ["باطنة", "أطفال", "نساء وتوليد", "عظام", "أسنان", "جلدية"],
  nursing: ["تغيير على جرح", "رعاية مسنين (بالساعة)", "سحب عينات"],
  food: ["مطعم", "مطبخ منزلي"],
  market: ["بقالة وسوبرماركت", "خضار وفاكهة", "مخبز"],
  shop: ["أدوات منزلية", "ملابس", "منوعات"],
  maintenance: ["سباكة", "كهرباء", "نجارة", "تنظيف", "مكافحة حشرات", "صيانة موبايلات"],
  education: ["رياضيات", "لغة عربية", "لغة إنجليزية", "علوم"],
  car: ["غسيل سيارات", "ميكانيكا سيارات", "بطاريات سيارات", "إطارات سيارات"],
  delivery: ["مندوب توصيل"]
});

export const APPROVAL_SECTORS = Object.freeze(Object.fromEntries(SECTORS.map((sector) => [
  sector.code,
  {
    label: sector.title,
    kinds: SECTOR_KINDS[sector.code] || ["merchant"],
    specialties: SECTOR_SPECIALTIES[sector.code] || [sector.title]
  }
])));

export function approvalSectorsFor(kind) {
  return Object.entries(APPROVAL_SECTORS).filter(([, def]) => def.kinds.includes(kind)).map(([code, def]) => ({ code, ...def }));
}

function renderGuidedApproval(provider, canWrite, draft = {}) {
  const sectors = approvalSectorsFor(provider.kind);
  if (!sectors.length) {
    return `<p class="ops-muted">نوع مقدم الخدمة هذا (${escapeHTML(kindLabel(provider.kind))}) لا يملك قسم اعتماد موجّه بعد.</p>`;
  }
  const sector = sectors.find((entry) => entry.code === draft.sector) || null;
  return `
    <form class="ops-action-form approval-form" data-form="approve-provider-service" data-provider-id="${escapeHTML(provider.id)}">
      <label>1. القسم
        <select name="sector" data-approval-sector data-provider-id="${escapeHTML(provider.id)}" required>
          <option value="">اختر القسم</option>
          ${sectors.map((entry) => `<option value="${escapeHTML(entry.code)}" ${sector?.code === entry.code ? "selected" : ""}>${escapeHTML(entry.label)}</option>`).join("")}
        </select>
      </label>
      <label>2. التخصص
        <select name="specialty" required ${sector ? "" : "disabled"}>
          <option value="">${sector ? "اختر التخصص" : "اختر القسم أولًا"}</option>
          ${(sector?.specialties || []).map((name) => `<option value="${escapeHTML(name)}" ${draft.specialty === name ? "selected" : ""}>${escapeHTML(name)}</option>`).join("")}
        </select>
      </label>
      <label>3. اسم مقدم الخدمة
        <input name="display_name" required minlength="2" maxlength="60" value="${escapeHTML(draft.display_name ?? provider.display_name ?? "")}">
      </label>
      <label>4. سعر الخدمة (ج.م)
        <input name="price" type="number" inputmode="numeric" min="0" max="10000000" step="1" required value="${escapeHTML(draft.price ?? "")}">
      </label>
      <button class="btn btn-primary btn-small" type="submit" ${canWrite && sector ? "" : "disabled"}>اعتماد وتفعيل الخدمة</button>
    </form>`;
}

function renderPendingProvider(provider, canWrite, role = "staff", draft = {}) {
  if (role === "admin") {
    return `
    <article class="ops-provider-card approval-card" id="provider-${escapeHTML(provider.id)}">
      <div><strong>${escapeHTML(provider.display_name)}</strong>
        <span>${escapeHTML(kindLabel(provider.kind))}</span>
        <small>${escapeHTML(provider.specialty || provider.area || "بيانات مهنية لم تكتمل")}</small>
      </div>
      ${renderGuidedApproval(provider, canWrite, draft)}
    </article>`;
  }
  return `
    <article class="ops-provider-card" id="provider-${escapeHTML(provider.id)}">
      <div><strong>${escapeHTML(provider.display_name)}</strong>
        <span>${escapeHTML(kindLabel(provider.kind))}</span>
        <small>${escapeHTML(provider.specialty || provider.area || "بيانات مهنية لم تكتمل")}</small>
      </div>
      <button class="btn btn-primary btn-small"
        data-action="approve-provider"
        data-provider-id="${escapeHTML(provider.id)}"
        ${canWrite ? "" : "disabled"}>اعتماد مقدم الخدمة</button>
    </article>`;
}

function renderChangeRequests(requests, orders, canWrite) {
  const open = requests.filter((r) => r.status === "open");
  if (!open.length) return "";
  const byId = new Map(orders.map((o) => [o.id, o]));
  const kind = { change_time: "تغيير الموعد", cancel: "إلغاء الزيارة" };
  return `
    <section class="ops-section" id="order-change-requests">
      <div class="section-heading"><div><span class="eyebrow">تمريض</span><h2>طلبات تعديل أو إلغاء بعد التأكيد</h2></div></div>
      <p class="ops-muted">الطلب مجرد طلب من العميل. "تم التنفيذ" بتتقبل بس لو الزيارة اتلغت فعلًا أو الموعد اتغير فعلًا. غير كده اختار "مراجعة بدون تغيير".</p>
      ${open.map((r) => { const ord = byId.get(r.order_id); return `
        <article class="ops-provider-card">
          <div><strong>${escapeHTML(ord?.ref || "طلب")}</strong> <span>${escapeHTML(kind[r.kind] || r.kind)} (طلب فقط)</span>
            ${r.note ? `<small>ملاحظة العميل: ${escapeHTML(r.note)}</small>` : ""}
          </div>
          <div class="order-card-actions">
            <button class="btn btn-primary btn-small" data-action="ops-resolve-change" data-request-id="${escapeHTML(r.id)}" data-status="applied" ${canWrite ? "" : "disabled"}>تم التنفيذ</button>
            <button class="btn btn-outline btn-small" data-action="ops-resolve-change" data-request-id="${escapeHTML(r.id)}" data-status="declined" ${canWrite ? "" : "disabled"}>مراجعة بدون تغيير</button>
          </div>
        </article>`; }).join("")}
    </section>`;
}

function renderNursingCredentialManager(providers, canWrite) {
  const list = providers.filter((p) => ["doctor", "technician"].includes(p.kind) && p.approved && p.active && !p.is_test);
  return `
    <section class="ops-section" id="nursing-credentials">
      <div class="section-heading"><div><span class="eyebrow">التمريض المنزلي</span><h2>اعتماد التمريض</h2></div></div>
      <p class="ops-muted">لا يُسند طلب تمريض إلا لمقدم خدمة اعتمدته السكرتارية هنا بعد مراجعة الترخيص خارج النظام. دور الطبيب أو الفني وحده لا يكفي.</p>
      ${list.length ? `<div class="ops-order-list">${list.map((p) => `
        <article class="ops-order-card">
          <div class="ops-order-main">
            <strong>${escapeHTML(p.display_name)}</strong>
            <span>${escapeHTML(kindLabel(p.kind))}</span>
            <span class="status-pill">${p.nursing_credential_verified ? "معتمد للتمريض" : "غير معتمد للتمريض"}</span>
          </div>
          <button class="btn btn-outline btn-small" type="button" data-action="set-nursing-credential" data-provider-id="${escapeHTML(p.id)}" data-verified="${p.nursing_credential_verified ? "no" : "yes"}" ${canWrite ? "" : "disabled"}>${p.nursing_credential_verified ? "سحب الاعتماد" : "اعتماد للتمريض"}</button>
        </article>`).join("")}</div>` : '<p class="ops-muted">لا يوجد طبيب أو فني معتمد ونشط.</p>'}
    </section>`;
}

function renderServicePriceManager(services, canWrite) {
  if (!services.length) {
    return '<p class="ops-muted">تعذر تحميل قائمة الخدمات أو لا توجد عناصر مسجلة.</p>';
  }

  return `
    <div class="ops-order-list ops-service-price-list">
      ${services.map((service) => `
        <form class="ops-action-form ops-service-price-form" data-form="operations-service-price" data-item-id="${escapeHTML(service.id)}">
          <div class="ops-service-price-info">
            <strong>${escapeHTML(service.name)}</strong>
            <small>${escapeHTML(sectorLabel(service.sector))}</small>
            <span class="status-pill">${service.public_orderable ? "مسموح بالطلب" : "غير متاح للطلب"}</span>
            <span class="ops-muted">${service.active ? "نشطة في الكتالوج" : "مخفية من الكتالوج"}</span>
          </div>
          <label>السعر بالجنيه
            <input name="price" type="number" min="0" max="10000000" step="1"
              value="${service.price_egp === null ? "" : Number(service.price_egp)}"
              placeholder="بعد المعاينة">
          </label>
          <button class="btn btn-outline btn-small" type="submit" ${canWrite ? "" : "disabled"}>حفظ السعر</button>
        </form>
      `).join("")}
    </div>
  `;
}

// One rate per provider, set by the founder himself. No category rate, no automatic change:
// a zero means this provider pays no commission until the founder agrees a number with him.
function renderCommissionManager(providers, canWrite) {
  const list = providers
    .filter((p) => p.approved && !p.is_test)
    .sort((a, b) => String(a.display_name || "").localeCompare(String(b.display_name || ""), "ar"));
  if (!list.length) {
    return '<p class="ops-muted">لا يوجد مقدمو خدمة معتمدون بعد. النسبة بتتحدد بعد الاعتماد.</p>';
  }
  return `
    <div class="ops-order-list ops-commission-list">
      ${list.map((provider) => {
        const bp = Number(provider.commission_bp) || 0;
        return `
        <form class="ops-action-form" data-form="operations-provider-commission" data-provider-id="${escapeHTML(provider.id)}">
          <div class="ops-service-price-info">
            <strong>${escapeHTML(provider.display_name)}</strong>
            <small>${escapeHTML(kindLabel(provider.kind))}${provider.specialty ? " · " + escapeHTML(provider.specialty) : ""}</small>
            <span class="status-pill">${bp > 0 ? escapeHTML(String(bp / 100)) + "٪ عمولة" : "بدون عمولة"}</span>
          </div>
          <label>العمولة %
            <input name="percent" type="number" inputmode="decimal" min="0" max="100" step="0.01"
              value="${bp > 0 ? escapeHTML(String(bp / 100)) : "0"}">
          </label>
          <button class="btn btn-outline btn-small" type="submit" ${canWrite ? "" : "disabled"}>حفظ النسبة</button>
        </form>`;
      }).join("")}
    </div>`;
}

function renderProviderInviteManager(latestInviteCode, canWrite) {
  return `
    <section class="ops-section">
      <div class="section-heading"><div><span class="eyebrow">توسيع شبكة وصلة</span><h2>دعوات مقدمي الخدمة</h2></div></div>
      <p class="ops-muted">أنشئ دعوة لمقدم خدمة تمت مراجعته مبدئيًا. لا يصبح الحساب معتمدًا أو قابلًا لاستقبال الطلبات إلا بعد مراجعة الإدارة.</p>
      <form class="ops-action-form" data-form="operations-invite">
        <label>نوع مقدم الخدمة
          <select name="kind" required>
            <option value="technician">فني صيانة</option>
            <option value="doctor">طبيب</option>
            <option value="merchant">تاجر / متجر</option>
            <option value="courier">مندوب توصيل</option>
            <option value="teacher">مدرس</option>
          </select>
        </label>
        <button class="btn btn-primary btn-small" type="submit" ${canWrite ? "" : "disabled"}>إنشاء كود دعوة</button>
      </form>
      ${latestInviteCode ? `
        <div class="invite-code-panel">
          <span>كود الدعوة الجديد</span>
          <strong dir="ltr">${escapeHTML(latestInviteCode)}</strong>
          <button class="btn btn-outline btn-small" type="button" data-action="copy-invite" ${canWrite ? "" : "disabled"}>نسخ الكود</button>
        </div>
      ` : ""}
    </section>
  `;
}

// «مش قادر تدخل؟»: signed-out people asking a human back into their account. The account behind each
// request is shown next to it, so whoever picks it up knows who they are dealing with.
function renderAccountRecoveryQueue(rows, canWrite) {
  const list = Array.isArray(rows) ? rows : [];
  const cards = list.map(function (r) {
    const roleText = { customer: "عميل", staff: "فريق", admin: "إدارة", provider: "مقدم خدمة" }[String(r.account_role || "")] || "";
    const account = r.matched
      ? [r.account_name, r.account_phone, roleText].filter(Boolean).join(" · ")
      : "مفيش حساب مطابق للرقم أو البريد ده";
    return `<article class="order-card">
      <div class="order-card-top"><strong dir="ltr">${escapeHTML(String(r.ref || ""))}</strong><span class="status-pill">مفتوح</span></div>
      <div class="order-name">بيكتب بـ: ${escapeHTML(String(r.identifier || ""))}</div>
      <div class="order-meta"><span>الحساب: ${escapeHTML(account)}</span></div>
      <div class="order-meta"><span>إيه اللي حصل: ${escapeHTML(String(r.note || ""))}</span></div>
      <div class="order-meta"><span>اتقدم: ${escapeHTML(String(r.created_at || "").slice(0, 16).replace("T", " "))}</span></div>
      <button class="btn btn-outline btn-small" type="button" data-action="account-recovery-close" data-id="${escapeHTML(String(r.id || ""))}" ${canWrite ? "" : "disabled"}>اتظبط</button>
    </article>`;
  }).join("");
  return `
    <section class="ops-section">
      <div class="section-heading"><div><span class="eyebrow">حسابات العملاء</span><h2>طلبات استعادة الحساب</h2></div></div>
      <p class="ops-muted">حد مش قادر يدخل حسابه ومفيش عليه بريد استعادة. راجع الحساب، ظبطه، وبعدين اقفل الطلب.</p>
      ${cards || '<p class="ops-muted">مفيش طلبات مفتوحة.</p>'}
    </section>
  `;
}

// The reset that always works, for a customer who cannot open any email or has none on file.
function renderAccountResetManager(canWrite) {
  return `
    <section class="ops-section">
      <div class="section-heading"><div><span class="eyebrow">حسابات العملاء</span><h2>إعادة تعيين رقم سري</h2></div></div>
      <p class="ops-muted">لما العميل ما يقدرش يستقبل رابط الاستعادة، اكتب رقمه والرقم السري الجديد وبلّغه بيه بنفسك.</p>
      <form class="ops-action-form" data-form="operations-reset-password">
        <label>رقم موبايل العميل<input name="phone" required inputmode="numeric" autocomplete="off" placeholder="01xxxxxxxxx"></label>
        <label>الرقم السري الجديد<input name="new_password" required minlength="8" autocomplete="new-password" placeholder="8 أحرف على الأقل"></label>
        <button class="btn btn-primary btn-small" type="submit" ${canWrite ? "" : "disabled"}>تغيير الرقم السري</button>
      </form>
    </section>
  `;
}

// WhatsApp to customers: off by default, and the console says plainly whether a message would go out.
// «اطلب أي حاجة»: what the team has to work, with the price they set before the customer hears a number.
function renderCustomRequestQueue(rows, canWrite) {
  const list = Array.isArray(rows) ? rows : [];
  const cards = list.map(function (r) {
    const id = escapeHTML(String(r.id || ""));
    const status = String(r.status || "");
    const statusText = { new: "جديد", quoted: "اتسعّر", accepted: "وافق على العرض", confirmed: "متأكد", bought: "اتشرى", out_for_delivery: "مع الكوريير", delivered: "اتسلّم", closed: "مقفول", cancelled: "اتلغى", refused: "رفض" }[status] || status;
    const photos = Array.isArray(r.photo_paths) ? r.photo_paths : [];
    const photoButtons = photos.map(function (path, index) {
      return '<button class="btn btn-outline btn-small" type="button" data-action="custom-photo" data-path="' + escapeHTML(String(path)) + '">صورة ' + (index + 1) + '</button>';
    }).join(" ");
    const voice = r.voice_path
      ? '<div class="custom-queue-voice"><button class="btn btn-outline btn-small" type="button" data-action="custom-voice" data-request-id="' + id + '" data-path="' + escapeHTML(String(r.voice_path)) + '">شغل الفويس' + (r.voice_seconds ? " (" + Number(r.voice_seconds) + " ث)" : "") + '</button>' +
        '<audio controls preload="none" data-voice-id="' + id + '"></audio></div>' +
        '<form class="ops-action-form" data-form="custom-transcript" data-request-id="' + id + '">' +
        '<label>نص الفويس (اكتبه بعد ما تسمعه)<textarea name="transcript" rows="2" maxlength="800" placeholder="اكتب اللي العميل قاله">' + escapeHTML(String(r.voice_transcript || "")) + '</textarea></label>' +
        '<button class="btn btn-outline btn-small" type="submit" ' + (canWrite ? "" : "disabled") + '>حفظ النص</button></form>'
      : "";
    const quote = status === "new" || status === "quoted"
      ? '<form class="ops-action-form custom-quote-form" data-form="custom-quote" data-request-id="' + id + '">' +
        '<label>السعر (جنيه)<input name="price" type="number" min="0" step="1" required value="' + (r.price_egp == null ? "" : Number(r.price_egp)) + '"></label>' +
        '<label>التوصيل (جنيه)<input name="fee" type="number" min="0" step="1" required value="' + (r.delivery_fee_egp == null ? "" : Number(r.delivery_fee_egp)) + '"></label>' +
        '<label>ملاحظة للعميل<input name="note" type="text" maxlength="200" value="' + escapeHTML(String(r.quote_note || "")) + '"></label>' +
        '<button class="btn btn-primary btn-small" type="submit" ' + (canWrite ? "" : "disabled") + '>احفظ السعر</button></form>' +
        (status === "quoted" ? '<button class="btn btn-primary btn-small" type="button" data-action="custom-confirm" data-request-id="' + id + '" ' + (canWrite ? "" : "disabled") + '>تأكيد الطلب للعميل</button>' : "")
      : '<p class="ops-muted">السعر: ' + (r.price_egp == null ? "-" : escapeHTML(formatEGP(Number(r.price_egp)))) + ' · التوصيل: ' + (r.delivery_fee_egp == null ? "-" : escapeHTML(formatEGP(Number(r.delivery_fee_egp)))) + '</p>';
    const lifecycle = (function () {
      const open = ["new", "quoted", "accepted", "confirmed", "bought", "out_for_delivery", "delivered"].includes(status);
      const cancel = open
        ? '<form class="ops-action-form" data-form="custom-close" data-request-id="' + id + '">' +
          '<label>سبب الإلغاء<input name="reason" type="text" maxlength="120" placeholder="مثال: العميل رجع في كلامه"></label>' +
          '<button class="btn btn-outline btn-small" type="submit" ' + (canWrite ? "" : "disabled") + '>إلغاء الطلب</button></form>'
        : "";
      if (status === "accepted" || status === "confirmed") {
        return '<form class="ops-action-form" data-form="custom-bought" data-request-id="' + id + '">' +
          '<label>تكلفة الشراء الفعلية (جنيه)<input name="cost" type="number" min="0" step="1" required></label>' +
          '<button class="btn btn-primary btn-small" type="submit" ' + (canWrite ? "" : "disabled") + '>سجل الشراء</button></form>' + cancel;
      }
      if (status === "bought") {
        return '<form class="ops-action-form" data-form="custom-dispatch" data-request-id="' + id + '">' +
          '<label>اسم الكوريير<input name="courier" type="text" maxlength="60" required></label>' +
          '<button class="btn btn-primary btn-small" type="submit" ' + (canWrite ? "" : "disabled") + '>طلع مع الكوريير</button></form>' + cancel;
      }
      if (status === "out_for_delivery") {
        return '<form class="ops-action-form" data-form="custom-delivered" data-request-id="' + id + '">' +
          '<label>المبلغ اللي اتحصل (جنيه)<input name="cash" type="number" min="0" step="1" required></label>' +
          '<button class="btn btn-primary btn-small" type="submit" ' + (canWrite ? "" : "disabled") + '>تم التسليم</button></form>' + cancel;
      }
      return cancel;
    })();
    const money = '<p class="ops-muted">' +
      (r.purchase_cost_egp == null ? "" : 'تكلفة الشراء: ' + escapeHTML(formatEGP(Number(r.purchase_cost_egp))) + ' · ') +
      (r.courier_name ? 'الكوريير: ' + escapeHTML(String(r.courier_name)) + ' · ' : "") +
      (r.cash_collected_egp == null ? "" : 'اتحصل: ' + escapeHTML(formatEGP(Number(r.cash_collected_egp)))) +
      (r.cash_mismatch ? ' · <strong>المبلغ مختلف عن المتفق</strong>' : "") +
      (r.customer_confirmed_at ? ' · العميل أكد الاستلام' : "") +
      '</p>';
    return '<article class="ops-order-card custom-queue-card">' +
      '<div class="order-card-top"><strong dir="ltr">' + escapeHTML(String(r.ref || "")) + '</strong>' +
      '<span class="status-pill">' + escapeHTML(statusText) + '</span>' +
      '<small>' + escapeHTML(formatDate(r.created_at)) + '</small></div>' +
      '<p class="custom-body">' + escapeHTML(String(r.body || "")) + '</p>' +
      '<div class="order-meta"><span>' + escapeHTML(String(r.customer || "عميل")) + (r.phone ? " · " + escapeHTML(String(r.phone)) : "") + (r.phone && r.phone_verified === false ? " · الرقم غير مؤكد" : "") + '</span></div>' +
      ((r.area || r.address) ? '<div class="order-meta"><span>' + escapeHTML([r.area, r.address].filter(Boolean).join(" · ")) + '</span></div>' : "") +
      ((r.lat != null && r.lng != null)
        ? '<div class="order-meta"><a class="btn btn-outline btn-small" href="https://www.google.com/maps?q=' + Number(r.lat) + ',' + Number(r.lng) + '" target="_blank" rel="noopener">افتح اللوكيشن على الخريطة</a>' +
          (r.location_source === "pin" ? '<span>لوكيشن من العميل</span>' : "") + '</div>'
        : (r.location_source === "typed" ? '<div class="order-meta"><span>المنطقة مكتوبة</span></div>' : "")) +
      (photoButtons ? '<div class="custom-queue-files">' + photoButtons + '</div>' : "") +
      voice + quote + lifecycle + money +
      '</article>';
  }).join("");
  return '<section class="ops-section" id="custom-requests">' +
    '<div class="section-heading"><div><span class="eyebrow">اطلب أي حاجة</span><h2>طلبات «أي حاجة» (' + list.length + ')</h2></div></div>' +
    '<p class="ops-muted">العميل بيكتب أو يبعت صورة أو فويس. سعّر الطلب وحدد التوصيل، وبعدها أكّده عشان يتحول لطلب مؤكد عنده.</p>' +
    (list.length ? '<div class="ops-order-list">' + cards + '</div>' : '<div class="empty-state"><strong>مفيش طلبات «أي حاجة» دلوقتي</strong><p>أول ما عميل يطلب حاجة مش على الموقع هتلاقيها هنا.</p></div>') +
    '</section>';
}

function renderWhatsappManager(wa, canWrite) {
  const status = wa && wa.status ? wa.status : null;
  const recent = wa && Array.isArray(wa.recent) ? wa.recent : [];
  const enabled = status ? status.enabled === true : false;
  const ready = enabled && status.has_token === true && status.phone_number_id_set === true;
  const line = !status
    ? "تعذر قراءة حالة واتساب دلوقتي."
    : ready
      ? "واتساب مفعّل وجاهز: أي طلب يتأكد أو يخرج للتوصيل بيتبعت للعميل تلقائيًا."
      : enabled
        ? "واتساب مفعّل لكن الإعداد ناقص (التوكن أو رقم الهاتف). مفيش رسائل بتوصل للعملاء."
        : "واتساب متوقف. مفيش أي رسالة بتتبعت للعملاء لحد ما يتفتح.";
  const tpl = status && status.templates ? status.templates : {};
  const log = recent.length
    ? '<div class="commission-list">' + recent.map(function (r) {
        const ok = String(r.status) === "sent";
        const detail = String(r.error || (r.http_status ? "http " + r.http_status : "") || "");
        return '<article class="commission-row' + (ok ? "" : " is-cancelled") + '">' +
          '<div class="commission-main"><strong dir="ltr">' + escapeHTML(String(r.to_phone || "")) + '</strong>' +
          '<span class="status-pill">' + escapeHTML(String(r.status || "")) + '</span>' +
          '<small dir="ltr">' + escapeHTML(String(r.template || "")) + '</small></div>' +
          '<div class="commission-figures"><small dir="ltr">' + escapeHTML(detail) + '</small></div>' +
          '</article>';
      }).join("") + '</div>'
    : '<p class="ops-muted">مفيش محاولات إرسال مسجلة.</p>';
  return `
    <section class="ops-section">
      <div class="section-heading"><div><span class="eyebrow">رسائل العملاء</span><h2>واتساب</h2></div></div>
      <p class="ops-muted">${escapeHTML(line)}</p>
      <p class="ops-muted">القوالب: <bdi dir="ltr">${escapeHTML(String(tpl.confirmed || ""))}</bdi> · <bdi dir="ltr">${escapeHTML(String(tpl.on_the_way || ""))}</bdi> — تصنيف Utility، لغة ar.</p>
      <form class="ops-action-form" data-form="operations-whatsapp-test">
        <label>رقم الموبايل<input name="phone" required inputmode="numeric" autocomplete="off" placeholder="01xxxxxxxxx"></label>
        <label>القالب
          <select name="template">
            <option value="confirmed">طلبك اتأكد</option>
            <option value="on_the_way">طلبك في الطريق</option>
          </select>
        </label>
        <button class="btn btn-primary btn-small" type="submit" ${canWrite ? "" : "disabled"}>إرسال رسالة تجريبية</button>
      </form>
      <p class="ops-muted">الرسالة التجريبية بتتبعت بنفس القالب الحقيقي ببيانات تجريبية (متجر وصلة، TEST-…، 100 جنيه).</p>
      ${log}
    </section>
  `;
}

function renderProviderCoverageManager(providers, services, coverage, canWrite) {
  const eligibleProviders = providers.filter((provider) =>
    provider.approved && provider.active && !provider.is_test
  );
  const activeServices = services.filter((service) => service.active);
  const providerById = new Map(providers.map((provider) => [provider.id, provider]));
  const serviceById = new Map(services.map((service) => [service.id, service]));

  return `
    <section class="ops-section">
      <div class="section-heading"><div><span class="eyebrow">ضبط التغطية التشغيلية</span><h2>ربط مقدم الخدمة بالخدمات</h2></div></div>
      <p class="ops-muted">اربط مقدمًا معتمدًا بخدمة بعد التحقق من تخصصه وقدرته على تنفيذها. التغطية النشطة هي التي تسمح بظهور الخدمة للطلب، والإسناد يتحقق من نفس الربط.</p>
      ${eligibleProviders.length && activeServices.length ? `
        <form class="ops-action-form" data-form="operations-provider-coverage">
          <label>مقدم الخدمة
            <select name="provider_id" required>
              <option value="">اختر مقدم الخدمة</option>
              ${eligibleProviders.map((provider) => `<option value="${escapeHTML(provider.id)}">${escapeHTML(provider.display_name)} — ${escapeHTML(provider.specialty || provider.kind)}</option>`).join("")}
            </select>
          </label>
          <label>الخدمة
            <select name="service_item_id" required>
              <option value="">اختر الخدمة</option>
              ${activeServices.map((service) => `<option value="${escapeHTML(service.id)}">${escapeHTML(sectorLabel(service.sector))} — ${escapeHTML(service.name)}</option>`).join("")}
            </select>
          </label>
          <button class="btn btn-primary btn-small" type="submit" ${canWrite ? "" : "disabled"}>اعتماد التغطية</button>
        </form>
      ` : '<p class="ops-muted">لا يوجد حاليًا مقدم خدمة معتمد ونشط يمكن ربطه بالخدمات.</p>'}
      <div class="ops-order-list">
        ${coverage.length ? coverage.map((entry) => {
          const provider = providerById.get(entry.provider_id);
          const service = serviceById.get(entry.service_item_id);
          if (!provider || !service) return "";
          return `
            <article class="ops-order-card">
              <div class="ops-order-main">
                <strong>${escapeHTML(service.name)}</strong>
                <span>${escapeHTML(provider.display_name)} — ${escapeHTML(provider.specialty || provider.kind)}</span>
                <span class="status-pill">${entry.active ? (service.public_orderable ? "مغطاة وقابلة للطلب" : "مغطاة — القطاع غير مفتوح") : "تغطية موقوفة"}</span>
              </div>
              ${entry.active ? `<button class="btn btn-outline btn-small" type="button" data-action="disable-provider-coverage" data-provider-id="${escapeHTML(entry.provider_id)}" data-service-id="${escapeHTML(entry.service_item_id)}" ${canWrite ? "" : "disabled"}>إيقاف التغطية</button>` : ""}
            </article>
          `;
        }).join("") : '<p class="ops-muted">لا توجد روابط تغطية مسجلة حتى الآن.</p>'}
      </div>
    </section>
  `;
}

const OFFER_SECTORS = Object.freeze([
  ["", "بدون قسم (إعلان فقط)"], ["clinic", "العيادات"], ["nursing", "التمريض المنزلي"], ["food", "المطاعم"],
  ["market", "الماركت"], ["maintenance", "الصيانة المنزلية"], ["education", "التعليم"], ["car", "خدمات السيارات"], ["delivery", "التوصيل"]
]);

function renderOfferForm(offer, canWrite) {
  const o = offer || { id: "", text: "", sector: "", active: true, sort_order: 0 };
  const options = OFFER_SECTORS.map(([code, label]) => `<option value="${code}"${(o.sector || "") === code ? " selected" : ""}>${label}</option>`).join("");
  return `
    <form class="ops-offer-form${o.id && !o.active ? " is-off" : ""}" data-form="save-offer" data-offer-id="${escapeHTML(String(o.id))}">
      <label>نص الإعلان<input name="text" maxlength="140" required value="${escapeHTML(o.text || "")}"></label>
      <label>القسم الذي يفتحه<select name="sector">${options}</select></label>
      <label>الترتيب<input name="sort_order" type="number" min="0" step="1" value="${Number(o.sort_order) || 0}"></label>
      <label class="ops-offer-active"><input name="active" type="checkbox"${o.active ? " checked" : ""}> ظاهر في البانر</label>
      <button class="btn btn-primary btn-small" type="submit"${canWrite ? "" : " disabled"}>${o.id ? "حفظ" : "إضافة الإعلان"}</button>
    </form>`;
}

function renderOfferManager(offers, canWrite) {
  return `
    <section class="ops-section" data-offer-manager>
      <div class="section-heading"><div><span class="eyebrow">الإعلانات</span><h2>بانر العروض</h2></div></div>
      <p class="ops-muted">الإعلانات الظاهرة تتحرك في أعلى الصفحة الرئيسية. عند اختيار قسم، يفتح الضغط على الإعلان صفحة هذا القسم مع الإعلان ظاهرًا فيها. لا يُحتسب خصم تلقائي.</p>
      <div class="ops-offer-list">${offers.map((offer) => renderOfferForm(offer, canWrite)).join("")}</div>
      <h3>إعلان جديد</h3>
      ${renderOfferForm(null, canWrite)}
    </section>`;
}

function renderOrderFilter(f, total, shown) {
  const st = [["", "كل الحالات"], ["active", "قيد التنفيذ"], ["new", "جديد"], ["confirmed", "مؤكد"], ["in_progress", "جارٍ"], ["done", "مكتمل"], ["cancelled", "ملغي"]];
  const opt = (v, l, cur) => `<option value="${escapeHTML(v)}"${String(cur || "") === v ? " selected" : ""}>${escapeHTML(l)}</option>`;
  return `<div class="list-filter">
    <label class="search-box"><span aria-hidden="true">⌕</span><input data-ops-q type="search" value="${escapeHTML(f.q || "")}" placeholder="ابحث برقم الطلب أو العنوان..." autocomplete="off"></label>
    <select data-ops-status aria-label="الحالة">${st.map(([v, l]) => opt(v, l, f.status)).join("")}</select>
    <select data-ops-sector aria-label="القطاع">${opt("", "كل القطاعات", f.sector)}${[...SECTORS.map((x) => [x.code, x.title]), ["store", "المتجر"]].map(([v, l]) => opt(v, l, f.sector)).join("")}</select>
    <small class="ops-muted">${shown} من ${total}</small>
  </div>`;
}

const opsNum = (value) => new Intl.NumberFormat("ar-EG").format(Number(value) || 0);

function commissionErrorsLine(summary) {
  if (!summary || typeof summary !== "object") return "";
  const count = Number(summary.errors || 0);
  if (!count) return '<p class="muted commission-errors-line">أخطاء ترحيل العمولة: لا يوجد.</p>';
  const when = summary.newest_at ? formatDate(summary.newest_at) : "—";
  const ref = String(summary.newest_order_ref || "").trim();
  const reason = String(summary.newest_reason || "").trim();
  return `<p class="muted commission-errors-line">أخطاء ترحيل العمولة: <strong>${opsNum(count)}</strong> — آخر خطأ ${escapeHTML(when)}${ref ? ` — الطلب ${escapeHTML(ref)}` : ""}${reason ? ` — السبب: ${escapeHTML(reason)}` : ""}</p>`;
}

// The only alarm that reaches the founder is Telegram. If that drops, this card says so on the console
// instead of failing quietly in a log nobody opens.
function renderChannelHealth(health, canWrite) {
  const h = health && typeof health === "object" ? health : null;
  const checked = h?.last_check_at ? formatCairoTime(h.last_check_at) : "";
  // The location purge deletes nothing most days, so silence looks identical to a broken job. The last
  // recorded run is the only thing that tells them apart.
  const purgeAgeH = h?.purge_last_at ? (Date.now() - new Date(h.purge_last_at).getTime()) / 3600000 : null;
  const purgeLine = !h?.purge_last_at
    ? '<p class="ops-muted">مسح اللوكيشنز القديمة: لسه ما اتسجلش ولا تشغيل.</p>'
    : `<p class="ops-muted">مسح اللوكيشنز القديمة: آخر تشغيل ${escapeHTML(formatCairoTime(h.purge_last_at))} — ${opsNum(h.purge_last_deleted)} صف${purgeAgeH !== null && purgeAgeH > 36 ? ' <span class="ops-chip-warn">متأخر</span>' : ''}</p>`;
  // A merchant alert that dies because the bot token is missing leaves no trace in the send log, and
  // the health card above still reads «القناة سليمة» from the last successful check. The owner line
  // says it plainly, so nobody on this console believes alerts are running when they are not.
  const ownerAlert = !h?.owner_alert
    ? ""
    : h.owner_alert.ready
      ? `<p class="ops-muted">تنبيه المالك: شغال${h.owner_alert.last_success_at ? ` — آخر إرسال ${escapeHTML(formatCairoTime(h.owner_alert.last_success_at))}` : ""}</p>`
      : `<p class="ops-muted">تنبيه المالك: <span class="ops-chip-warn">متوقف</span> — السبب: ${escapeHTML(String(h.owner_alert.last_failure_reason || "مفيش اعتماد"))}</p>`;
  // The number that matters most on this console: approved providers nobody can reach. A live channel
  // is a linked Telegram or a push subscription; a phone number is a human opening WhatsApp by hand.
  const noChannel = Number(h?.providers_no_live_channel ?? 0);
  const noChannelLine = !h || h.providers_no_live_channel === undefined
    ? ""
    : noChannel > 0
      ? `<p class="ops-alert-line">مزوّدين معتمدين من غير قناة حيّة: <strong>${noChannel}</strong> — التنبيه بيدخل للمالك على تيليجرام لحد ما يربطوا.</p>`
      : '<p class="ops-muted">كل المزوّدين المعتمدين عندهم قناة حيّة.</p>';
  const level = !h?.last_check_at ? "unknown" : String(h.level || (h.ok === true ? "ok" : "failed"));
  const state = level === "unknown"
    ? '<span class="ops-chip-warn">لسه ما اتفحصتش</span>'
    : level === "ok"
      ? '<span class="ops-chip-ok">القناة سليمة</span>'
      : level === "idle"
        ? '<span class="ops-chip-idle">مفيش مقدمين شغالين</span>'
        : level === "warn"
          ? '<span class="ops-chip-warn">مفيش قناة تنبيه لمقدم معتمد</span>'
          : '<span class="ops-chip-danger">القناة واقعة</span>';
  const levelNote = level === "warn"
    ? '<p class="ops-muted">المقدم محتاج يفعّل إشعارات الطلب.</p>'
    : "";
  return `<section class="ops-section" id="channel-health">
    <div class="section-heading"><div><span class="eyebrow">شبكة الأمان</span><h2>صحة التنبيهات</h2></div>${state}</div>
    ${noChannelLine}
    <p class="ops-muted">${escapeHTML(String(h?.detail || "مفيش فحص لسه. اضغط «افحص القناة دلوقتي»."))}</p>
    ${levelNote}
    <p class="ops-muted">${checked ? `آخر فحص: ${escapeHTML(checked)}` : "لسه ما اتعملش فحص."}</p>
    ${purgeLine}
    ${ownerAlert}
    <div class="stats-grid stats-grid-3">
      <div class="stat-card"><span>رسايل خرجت (٢٤ ساعة)</span><strong>${Number(h?.sends_24h || 0)}</strong></div>
      <div class="stat-card"><span>تليجرام رفض (٢٤ ساعة)</span><strong>${Number(h?.refused_24h || 0)}</strong></div>
      <div class="stat-card"><span>فشل إرسال مسجل</span><strong>${Number(h?.failures_24h || 0)}</strong></div>
      <div class="stat-card"><span>طلبات من غير محل</span><strong>${Number(h?.unassigned_new || 0)}</strong></div>
      <div class="stat-card"><span>تذكير اتبعت (٢٤ ساعة)</span><strong>${Number(h?.reminders_sent_24h || 0)}</strong></div>
      <div class="stat-card"><span>تذكير بلا قناة (٢٤ ساعة)</span><strong>${Number(h?.reminders_skipped_24h || 0)}</strong></div>
    </div>
    ${Number(h?.test_excluded_24h || 0) > 0 ? `<p class="ops-muted">مستبعد من العدّ: ${Number(h.test_excluded_24h)} إرسال ترافيك اختبار</p>` : ""}
    ${h?.last_failure_at ? `<p class="ops-muted">آخر فشل مسجل: ${escapeHTML(formatCairoTime(h.last_failure_at))} — ${escapeHTML(String(h.last_failure_reason || ""))}</p>` : ""}
    <button class="btn btn-outline btn-small" data-action="run-channel-health"${canWrite ? "" : " disabled"}>افحص القناة دلوقتي</button>
  </section>`;
}

export function renderOperationsView(options = {}) {
  const profile = options.profile || null;
  const orders = Array.isArray(options.orders) ? options.orders : [];
  const providers = Array.isArray(options.providers) ? options.providers : [];
  const services = Array.isArray(options.services) ? options.services : [];
  const latestInviteCode = String(options.latestInviteCode || "");
  const coverage = Array.isArray(options.coverage) ? options.coverage : [];
  const changeRequests = Array.isArray(options.changeRequests) ? options.changeRequests : [];
  const preview = Boolean(options.preview);
  const saving = Boolean(options.saving);
  const approvalDrafts = options.approvalDrafts || {};
  const offers = Array.isArray(options.offers) ? options.offers : [];
  const role = profile?.role;

  if (!["staff", "admin"].includes(role)) {
    return '<section class="page-panel"><h1>لوحة التشغيل</h1><div class="empty-state"><strong>غير مصرح</strong><p>هذه الصفحة مخصصة للموظفين والإدارة المعتمدة.</p></div></section>';
  }

  const activeCount = orders.filter((order) => !["done", "cancelled"].includes(order.status)).length;
  const completedCount = orders.filter((order) => order.status === "done").length;
  const pendingProviders = providers.filter((provider) =>
    !provider.approved && provider.active && !provider.is_test
  );
  const canWrite = !preview && !saving;
  const filtered = filterOrders(orders, options.orderFilter || {});
  const page = pageSlice(filtered, options.ordersLimit || ORDERS_PAGE_SIZE);

  return `
    <section class="page-panel operations-page">
      <div class="section-heading">
        <div><span class="eyebrow">${role === "admin" ? "إدارة المؤسس" : "إدارة الموظف"}</span><h1>لوحة التشغيل</h1></div>
        <button class="btn btn-outline btn-small" data-action="reload-operations">تحديث</button>
      </div>
      <p class="notice">تُنفذ تغييرات الطلبات والاعتماد عبر دوال قاعدة البيانات، وتُسجل الأحداث. صلاحيات الموظف والمؤسس تُفرض في PostgreSQL.</p>
      ${commissionErrorsLine(options.commissionErrors)}
      ${renderChannelHealth(options.health, canWrite)}
      ${renderCustomRequestQueue(options.customRequests, canWrite)}
      <div class="stats-grid">
        <div class="stat-card"><span>الطلبات المعروضة</span><strong>${orders.length}</strong></div>
        <div class="stat-card"><span>قيد التنفيذ</span><strong>${activeCount}</strong></div>
        <div class="stat-card"><span>مكتملة</span><strong>${completedCount}</strong></div>
        <div class="stat-card"><span>طلبات اعتماد جديدة</span><strong>${pendingProviders.length}</strong></div>
      </div>
      ${preview ? '<p class="roadmap-lock-note">هذه نسخة معاينة للقراءة فقط. أدوات تغيير الحالات والأسعار والتعيين والاعتماد متوقفة لحماية قاعدة الإنتاج.</p>' : ""}
      ${renderStalledOrders(orders, providers, canWrite)}
      <section class="ops-section" id="join-requests">
        <div class="section-heading"><div><span class="eyebrow">مراجعة مقدمي الخدمة</span><h2>طلبات الانضمام</h2></div></div>
        ${pendingProviders.length
          ? `<div class="ops-provider-list">${pendingProviders.map((provider) => renderPendingProvider(provider, canWrite, role, approvalDrafts[provider.id] || {})).join("")}</div>`
          : '<p class="ops-muted">لا توجد طلبات انضمام تنتظر الاعتماد.</p>'}
      </section>
      ${role === "admin" ? `
        <section class="ops-section">
          <div class="section-heading"><div><span class="eyebrow">إدارة الكتالوج</span><h2>أسعار الخدمات</h2></div></div>
          <p class="ops-muted">يمكن للمؤسس تعديل السعر أو تركه فارغًا للتسعير بعد المعاينة. تعديل السعر لا يفعّل الطلب؛ الإتاحة مرتبطة بتغطية مقدم خدمة معتمد.</p>
          ${renderServicePriceManager(services, canWrite)}
        </section>
      ` : ""}
      ${role === "admin" ? renderPaymentBoard(options.paymentSummary) : ""}
      ${role === "admin" ? renderAnalyticsBoard(options.analytics) : ""}
      ${role === "admin" ? renderOfferManager(offers, canWrite) : ""}
      ${role === "admin" ? `
        <section class="ops-section" id="provider-commission">
          <div class="section-heading"><div><span class="eyebrow">الإيراد</span><h2>عمولة كل مقدم خدمة</h2></div></div>
          <p class="ops-muted">كل تاجر وكل مقدم خدمة له نسبته اللي بتتفق عليها معاه بنفسك. النسبة بتتطبق على الطلبات الجديدة بعد الحفظ، ومفيش نسبة موحدة ومفيش أي تغيير تلقائي. صفر يعني بدون عمولة.</p>
          ${renderCommissionManager(providers, canWrite)}
        </section>
      ` : ""}
      ${role === "admin" ? renderProviderCoverageManager(providers, services, coverage, canWrite) : ""}
      ${renderChangeRequests(changeRequests, orders, canWrite)}
      ${renderNursingCredentialManager(providers, canWrite)}
      ${renderProviderInviteManager(latestInviteCode, canWrite)}
      ${renderAccountRecoveryQueue(options.accountRecovery, canWrite)}
      ${renderAccountResetManager(canWrite)}
      ${renderWhatsappManager(options.whatsapp, canWrite)}
      <section class="ops-section">
        <div class="section-heading"><div><span class="eyebrow">إدارة الطلبات</span><h2>الطلبات الواردة</h2></div></div>
        ${renderOrderFilter(options.orderFilter || {}, orders.length, filtered.length)}
        ${filtered.length
          ? `<div class="ops-order-list">${page.items.map((order) => renderOrderCard(order, providers, canWrite)).join("")}</div>${page.remaining ? `<button class="btn btn-outline btn-small" data-action="more-list" data-list-key="opsOrders">عرض ${page.remaining} أخرى</button>` : ""}`
          : orders.length
            ? '<div class="empty-state"><strong>لا توجد طلبات بهذه الفلاتر</strong><p>غيّر الحالة أو امسح البحث.</p></div>'
            : '<div class="empty-state"><strong>لا توجد طلبات</strong><p>ستظهر الطلبات هنا عند وصولها.</p></div>'}
      </section>
    </section>
  `;
}

// What people actually open, add and search for, in the same place where the offers are written.
// A zero-result search is the most useful line here: it is a shelf someone wanted and did not find.
function analyticsList(title, hint, rows, emptyText) {
  const body = rows.length
    ? `<div class="an-list">${rows.map((row) => `<div class="an-row"><span class="an-name">${escapeHTML(String(row.name || ""))}</span><b class="an-num">${Number(row.count) || 0}</b></div>`).join("")}</div>`
    : `<p class="ops-muted">${emptyText}</p>`;
  return `<div class="an-block"><h3>${escapeHTML(title)}</h3>${hint ? `<p class="an-hint">${escapeHTML(hint)}</p>` : ""}${body}</div>`;
}

export function renderPaymentBoard(sum) {
  if (!sum) {
    return `<section class="ops-section" id="ops-payments">
      <div class="section-heading"><div><span class="eyebrow">الدفع النقدي</span><h2>تحصيل الطلبات</h2></div></div>
      <p class="ops-muted">القراءة لم تصل بعد. اضغط تحديث.</p>
    </section>`;
  }
  const t = sum.totals || {};
  const egp = (v) => escapeHTML(formatEGP(Number(v) || 0));
  const dayRows = (sum.days_rows || []).map((r) => `<tr><td>${escapeHTML(String(r.day))}</td><td>${Number(r.orders) || 0}</td><td>${egp(r.due_egp)}</td><td>${egp(r.collected_egp)}</td><td>${egp(r.open_egp)}</td></tr>`).join("");
  const merRows = (sum.merchants || []).map((r) => `<tr><td>${escapeHTML(r.name)}</td><td>${Number(r.orders) || 0}</td><td>${egp(r.due_egp)}</td><td>${egp(r.collected_egp)}</td><td>${egp(r.open_egp)}</td><td>${Number(r.corrected) || 0}</td></tr>`).join("");
  const head = "<th>الطلبات</th><th>المستحق من العملاء</th><th>اتحصل نقدًا</th><th>لسه مفتوح</th>";
  return `<section class="ops-section" id="ops-payments">
    <div class="section-heading"><div><span class="eyebrow">الدفع النقدي</span><h2>تحصيل الطلبات</h2></div><span class="an-period">آخر ${Number(sum.days) || 14} يوم</span></div>
    <p class="ops-muted">ده اللي العملاء دفعوه للتجار (البضاعة + التوصيل) على الطلب. مش حساب المناديب: اللي المندوب عليه أو سلّمه من أجرة التوصيل ليه جدول لوحده في قسم الكاش.</p>
    <div class="stats-grid">
      <div class="stat-card"><span>مستحق من العملاء</span><strong>${egp(t.due_egp)}</strong></div>
      <div class="stat-card"><span>اتحصل نقدًا</span><strong>${egp(t.collected_egp)}</strong></div>
      <div class="stat-card"><span>لسه مفتوح</span><strong>${egp(t.open_egp)}</strong></div>
    </div>
    <p class="an-hint">${Number(t.corrected_count) || 0} طلب اتعدّل مبلغه يدويًا · ${Number(t.reversed_count) || 0} اتلغى بعد التحصيل (${egp(t.reversed_egp)}) ومحتاج مراجعة، مش محسوب في المحصّل · ${egp(t.void_egp)} اتلغى قبل الدفع.</p>
    <h3 class="pay-sub">كل يوم</h3>
    <div class="pay-table-wrap"><table class="pay-table"><thead><tr><th>اليوم</th>${head}</tr></thead><tbody>${dayRows || '<tr><td colspan="5">لا طلبات.</td></tr>'}</tbody></table></div>
    <h3 class="pay-sub">كل متجر</h3>
    <div class="pay-table-wrap"><table class="pay-table"><thead><tr><th>المتجر</th>${head}<th>معدّل</th></tr></thead><tbody>${merRows || '<tr><td colspan="6">لا طلبات.</td></tr>'}</tbody></table></div>
  </section>`;
}

export function renderAnalyticsBoard(analytics) {
  if (!analytics) {
    return `<section class="ops-section" id="ops-analytics">
      <div class="section-heading"><div><span class="eyebrow">الطلب الحقيقي</span><h2>ماذا يفتح الناس</h2></div></div>
      <p class="ops-muted">القراءة لم تصل بعد. اضغط تحديث.</p>
    </section>`;
  }
  const days = Number(analytics.days) || 30;
  const num = (value) => new Intl.NumberFormat("en-US").format(Number(value) || 0);
  const sectors = (analytics.sectors || []).map((row) => ({ name: sectorLabel(row.code) || row.code, count: row.views }));
  const products = (analytics.products || []).map((row) => ({ name: row.name, count: row.views }));
  const searches = (analytics.searches || []).map((row) => ({ name: row.q, count: row.count }));
  const zero = (analytics.zero_results || []).map((row) => ({ name: row.q, count: row.count }));
  const cartAdds = Number(analytics.cart_adds) || 0;
  const visitOrders = Number(analytics.orders) || 0;
  const realOrders = Number(analytics.real_orders) || 0;
  const dropNote = cartAdds > 0
    ? `في نفس الزيارة: من ${num(cartAdds)} إضافة للسلة اتعمل ${num(visitOrders)} طلب. الرقم ده عدّ زيارات، مش الطلبات الفعلية.`
    : "لسه مفيش إضافات للسلة في الفترة دي.";
  return `<section class="ops-section" id="ops-analytics">
    <div class="section-heading"><div><span class="eyebrow">الطلب الحقيقي</span><h2>ماذا يفتح الناس</h2></div><span class="an-period">آخر ${num(days)} يوم</span></div>
    <p class="ops-muted">أرقام من زوار الموقع، محسوبة مرة لكل زيارة. الأرقام دي هي اللي تبني عليها العروض تحت.</p>
    <div class="stats-grid">
      <div class="stat-card"><span>فتح قسم</span><strong>${num((analytics.sectors || []).reduce((sum, row) => sum + (Number(row.views) || 0), 0))}</strong></div>
      <div class="stat-card"><span>إضافة للسلة</span><strong>${num(cartAdds)}</strong></div>
      <div class="stat-card"><span>طلبات فعلية (من غير الملغي)</span><strong>${num(realOrders)}</strong></div>
    </div>
    <p class="an-hint">${escapeHTML(dropNote)}</p>
    <div class="an-grid">
      ${analyticsList("الأقسام الأكثر فتحًا", "", sectors, "لسه محدش فتح قسم في الفترة دي.")}
      ${analyticsList("المنتجات الأكثر مشاهدة", "", products, "لسه مفيش مشاهدات للمنتجات.")}
      ${analyticsList("أكثر ما يُبحث عنه", "", searches, "لسه مفيش بحث متسجل.")}
      ${analyticsList("بحث بلا نتائج", "لو الكلمة دي بتتكرر، ضيفها كمرادف أو ضيف الصنف اللي بيتدور عليه.", zero, "مفيش بحث رجع فاضي. ده خبر كويس.")}
    </div>
  </section>`;
}
