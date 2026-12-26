import { escapeHTML, formatDate, formatEGP, pageSlice, sectorLabel, statusLabel, todaysAppointments, filterProviderOrders, merchantSalesSummary } from "./domain.js";

const PROVIDER_ROLES = new Set(["doctor", "technician", "teacher", "courier", "merchant"]);
const KIND_LABELS = Object.freeze({
  doctor: "طبيب",
  technician: "فني",
  teacher: "معلم",
  courier: "مندوب",
  merchant: "تاجر"
});

function e(value) {
  return escapeHTML(value == null ? "" : value);
}

function geoCardHtml(card) {
  if (!card) return "";
  if (card.loading) return '<p class="geo-hint">جارٍ تحميل الموقع...</p>';
  if (card.error) return '<p class="form-error">' + e(card.error) + '</p>';
  return card.html || "";
}

function clinicLocationCard(provider, draft, disabled) {
  if (!provider || provider.kind !== "doctor") return "";
  const d = draft || { lat: "", lng: "", address: "", saved: false };
  return '<div class="geo-card clinic-location-card" data-clinic-location>' +
    '<strong>موقع العيادة</strong>' +
    '<p class="geo-hint">' + (d.saved ? "هذا الموقع يظهر للعملاء عند اختيارك للحجز. اسحب الدبوس أو اضغط على الخريطة لتعديله." : "لم تحدد موقع العيادة بعد. استخدم موقعك الحالي أو حرّك الدبوس على الخريطة، ثم اكتب العنوان واحفظ.") + '</p>' +
    '<div class="geo-map geo-picker" data-clinic-picker aria-label="خريطة موقع العيادة"></div>' +
    '<label>عنوان العيادة<input data-clinic-address maxlength="255" value="' + e(d.address) + '" placeholder="الشارع، المنطقة، علامة مميزة"></label>' +
    '<div class="geo-actions"><button class="btn btn-outline btn-small" data-action="clinic-use-gps"' + (disabled ? " disabled" : "") + '>استخدم موقعي الحالي</button>' +
    '<button class="btn btn-primary btn-small" data-action="clinic-save-location"' + (disabled ? " disabled" : "") + '>حفظ موقع العيادة</button></div></div>';
}

function todayTime(value) {
  try { return new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", hour: "numeric", minute: "2-digit" }).format(new Date(value)); } catch { return ""; }
}

function todaySection(orders, disabled, now) {
  const list = todaysAppointments(orders, now);
  const next = list.find((o) => ["new", "confirmed", "in_progress"].includes(o.status));
  const rows = list.map((o) => {
    const action = ({ new: ["confirmed", "تأكيد الموعد"], confirmed: ["in_progress", "بدء الكشف"], in_progress: ["done", "إنهاء الكشف"] })[o.status] || null;
    return '<article class="today-row' + (next && next.id === o.id ? ' is-next' : '') + '">' +
      '<div class="today-time">' + e(todayTime(o.scheduled_at)) + '</div>' +
      '<div class="today-body"><strong>' + e(o.ref || "حجز") + '</strong>' +
      '<span class="status-pill">' + e(statusLabel(o.status)) + '</span>' +
      (o.notes ? '<small>ملاحظات العميل: ' + e(o.notes) + '</small>' : '') + '</div>' +
      (action ? '<button class="btn btn-primary btn-small" data-action="provider-set-status" data-kind="clinic" data-order-id="' + e(o.id) + '" data-status="' + action[0] + '"' + (disabled ? ' disabled' : '') + '>' + action[1] + '</button>' : '') +
      (o.status === "in_progress" ? '<button class="btn btn-outline btn-small" data-action="doctor-record-visit-outcome" data-order-id="' + e(o.id) + '"' + (disabled ? ' disabled' : '') + '>لم تُنفّذ إجراءات إضافية</button>' : '') +
      '</article>';
  }).join("");
  return '<section class="ops-section today-section"><div class="section-heading"><div><span class="eyebrow">النهارده</span><h2>مواعيد النهارده</h2></div><span class="today-count">' + list.length + '</span></div>' +
    (list.length ? '<div class="today-list">' + rows + '</div>' : '<div class="empty-state"><strong>مفيش مواعيد النهارده</strong><p>لما عميل يحجز ميعاد النهارده هيظهر هنا بالترتيب.</p></div>') +
    '</section>';
}

function salesSection(orders) {
  const m = merchantSalesSummary(orders);
  return '<section class="ops-section sales-section"><div class="section-heading"><div><span class="eyebrow">حسابك</span><h2>ملخص المبيعات</h2></div></div>' +
    '<div class="stats-grid">' +
    '<div class="stat-card"><span>تحتاج ردك</span><strong>' + m.replyCount + '</strong></div>' +
    '<div class="stat-card"><span>مبيعات مكتملة (' + m.doneCount + ')</span><strong>' + e(formatEGP(m.doneTotal)) + '</strong></div>' +
    '<div class="stat-card"><span>قيد التنفيذ (' + m.openCount + ')</span><strong>' + e(formatEGP(m.openTotal)) + '</strong></div></div>' +
    '<p class="ops-muted">الأرقام من طلباتك الظاهرة هنا. عمولة وصلة بتتحسب عند اكتمال الطلب وبتظهر في كشف الحساب، مش مخصومة من الأرقام دي.</p></section>';
}

const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

function monthLabel(value) {
  const m = String(value || "").match(/^(\d{4})-(\d{2})$/);
  if (!m) return "الشهر ده";
  return (MONTHS_AR[Number(m[2]) - 1] || "الشهر ده") + " " + m[1];
}

// The merchant's own statement: this month's orders, what they sold, the platform's cut and
// what is left for him. A record only — nothing is collected or transferred from this screen.
function commissionSection(statement) {
  const head = '<div class="section-heading"><div><span class="eyebrow">حسابك</span><h2>كشف الحساب</h2></div></div>';
  if (!statement || typeof statement !== "object") {
    return '<section class="ops-section commission-section">' + head + '<p class="ops-muted">كشف الحساب بيظهر هنا أول ما يبدأ يجيلك طلبات.</p></section>';
  }
  const rows = Array.isArray(statement.rows) ? statement.rows : [];
  const rateBp = Number(statement.rate_bp) || 0;
  const rateLine = rateBp > 0
    ? 'عمولة وصلة ' + e(String(rateBp / 100)) + '٪ من قيمة الطلب.'
    : 'مفيش عمولة على حسابك دلوقتي.';
  const list = rows.length
    ? '<div class="commission-list">' + rows.map((r) => {
        const cancelled = String(r.status) === "cancelled" || String(r.commission_status) === "reversed";
        const commission = Number(r.commission_egp) || 0;
        return '<article class="commission-row' + (cancelled ? " is-cancelled" : "") + '">' +
          '<div class="commission-main"><strong>' + e(r.ref || "طلب") + '</strong>' +
          '<span class="status-pill">' + e(cancelled ? "اتلغى" : statusLabel(r.status)) + '</span>' +
          '<small>' + e(formatDate(r.at)) + '</small></div>' +
          '<div class="commission-figures"><span>' + e(formatEGP(Number(r.value_egp) || 0)) + '</span>' +
          '<small>عمولة ' + e(formatEGP(commission)) + '</small></div>' +
          '</article>';
      }).join("") + '</div>'
    : '<div class="empty-state"><strong>مفيش طلبات الشهر ده</strong><p>أول ما يوصلك طلب هيتسجل هنا هو وعمولته.</p></div>';

  return '<section class="ops-section commission-section">' + head +
    '<p class="ops-muted">كشف ' + e(monthLabel(statement.month)) + ' — ' + rateLine + '</p>' +
    '<div class="stats-grid commission-stats">' +
    '<div class="stat-card"><span>طلبات الشهر</span><strong>' + (Number(statement.orders) || 0) + '</strong></div>' +
    '<div class="stat-card"><span>إجمالي المبيعات</span><strong>' + e(formatEGP(Number(statement.sales_egp) || 0)) + '</strong></div>' +
    '<div class="stat-card"><span>عمولة وصلة</span><strong>' + e(formatEGP(Number(statement.commission_egp) || 0)) + '</strong></div>' +
    '<div class="stat-card"><span>الصافي بعد العمولة</span><strong>' + e(formatEGP(Number(statement.net_egp) || 0)) + '</strong></div>' +
    '<div class="stat-card"><span>المستحق من المكتمل</span><strong>' + e(formatEGP(Number(statement.due_egp) || 0)) + '</strong></div>' +
    '</div>' + list +
    '<p class="ops-muted">العمولة بتتسجل أول ما الطلب يتعمل، وبتتشال لو الطلب اتلغى. الكشف ده سجل بس: مفيش أي مبلغ بيتحصّل أو بيتحوّل من هنا.</p></section>';
}

function providerFilterBar(active, orders) {
  const n = filterProviderOrders(orders, "needs_reply").length;
  const opts = [["", "الكل"], ["needs_reply", "تحتاج رد" + (n ? " (" + n + ")" : "")], ["active", "نشطة"], ["done", "مكتملة"]];
  return '<div class="chip-filter" role="group" aria-label="تصفية الطلبات">' + opts.map(([v, l]) => '<button type="button" class="chip' + (active === v ? " is-active" : "") + '" data-action="provider-filter" data-filter="' + v + '" aria-pressed="' + (active === v) + '">' + e(l) + '</button>').join("") + '</div>';
}

// A merchant or courier connects his own Telegram: the bot reads the /start payload and links the
// chat to his account, so nobody has to pass chat ids by hand.
function telegramSection(tg, disabled) {
  const head = '<div class="section-heading"><div><span class="eyebrow">تنبيهات فورية</span><h2>تليجرام</h2></div></div>';
  if (tg.linked === true) {
    return '<section class="ops-section telegram-section">' + head +
      '<p class="tg-done">متصل ✓</p>' +
      '<p class="ops-muted">الشات مربوط. كل طلب جديد هيوصلك تنبيه عليه على تليجرام، ولو ما ردّتش على الطلب بيجيلك تنبيه تاني.</p>' +
      '<button class="btn btn-outline btn-small" type="button" data-action="unlink-telegram"' + (disabled ? " disabled" : "") + '>افصل الربط</button></section>';
  }
  const link = String(tg.link || "");
  if (link) {
    return '<section class="ops-section telegram-section">' + head +
      '<p class="ops-muted">افتح الرابط ده من موبايلك واضغط «ابدأ» في تليجرام. الشات هيتربط بحسابك لوحده.</p>' +
      '<a class="btn btn-primary btn-block" href="' + e(link) + '" target="_blank" rel="noopener">افتح تليجرام واربط الشات</a>' +
      '<p class="ops-muted">الرابط صالح ربع ساعة. لو خلص، اطلب رابط جديد.</p>' +
      '<button class="btn btn-outline btn-small" data-action="link-telegram"' + (disabled ? " disabled" : "") + '>رابط جديد</button></section>';
  }
  return '<section class="ops-section telegram-section">' + head +
    '<p class="ops-muted">مفيش تيليجرام مربوط، والطلبات مش هتتسند لك لحد ما تربط: الطلب بيوصلك على تيليجرام، ومن غيره مش هتعرف بيه.</p>' +
    '<button class="btn btn-primary btn-block" type="button" data-action="link-telegram-open"' + (disabled ? " disabled" : "") + '>اربط تليجرام</button>' +
    '<p class="ops-muted">دوسة واحدة تفتح تليجرام على حسابك، والكود صالح ربع ساعة.</p></section>';
}

// A merchant whose chat is not linked misses every order alert, so the banner sits above the dashboard
// until the link is real. The button jumps straight to the تليجرام tab.
export function telegramBanner(tg) {
  if (tg.linked === true) return "";
  return '<div class="tg-banner" role="status">' +
    '<p>مفيش تيليجرام مربوط: الطلبات مش هتتسند لك لحد ما تربط.</p>' +
    '<button class="btn btn-primary btn-small" type="button" data-action="tg-open">اربط تيليجرام</button></div>';
}

const SELF_PUBLISH_KINDS = new Set(["technician", "merchant", "teacher"]);

// The same support line the customer screens publish (state.supportPhone, read from the platform
// settings), so a provider whose listing was taken down has somewhere real to go instead of a
// sentence telling him to "contact us" with nothing behind it. No number is written here.
function supportRoute(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (/^01\d{9}$/.test(digits)) return { tel: "+20" + digits.slice(1), wa: "20" + digits.slice(1), shown: digits };
  if (/^\d{9,15}$/.test(digits)) return { tel: "+" + digits, wa: digits, shown: "+" + digits };
  return null;
}


// Telegram is not an extra here: a merchant nobody can alert is a merchant whose orders go quiet,
// which is exactly how OR-C279780F sat unanswered for three days. So the link is the first thing a
// new account sees, and approval waits for it.
function pendingOnboarding(provider, tg, disabled, options) {
  // The founder took this listing down from the alert or the console. Nothing on this screen can put
  // it back: only he can, and the page says so instead of showing a link that will not change it.
  if (provider.hidden_at) {
    const route = supportRoute(options && options.supportPhone);
    const contact = route
      ? '<div class="support-call"><strong>كلمنا مباشرة</strong>' +
        '<p>رقم خدمة العملاء <bdi dir="ltr">' + e(route.shown) + '</bdi></p>' +
        '<div class="support-call-btns">' +
        '<a class="btn btn-primary" href="tel:' + e(route.tel) + '">اتصل</a>' +
        '<a class="btn btn-secondary" href="https://wa.me/' + e(route.wa) + '" target="_blank" rel="noopener">واتساب</a>' +
        '</div></div>'
      : '<p class="ops-muted">رقم خدمة العملاء بيظهر في صفحة «خدمة العملاء» على وصلة.</p>';
    return '<section class="page-panel provider-page">' +
      '<span class="eyebrow">إعلانك متوقف</span><h1>أهلًا ' + e(provider.display_name) + '</h1>' +
      '<div class="empty-state"><strong>الإدارة وقفت إعلانك</strong><p>إعلانك مش ظاهر للعملاء دلوقتي. كلمنا على الرقم اللي تحت، ولما الموضوع يتظبط بيرجعوه.</p></div>' +
      contact +
      '</section>';
  }
  const link = String(tg.link || "");
  const selfPublish = SELF_PUBLISH_KINDS.has(String(provider.kind || ""));
  const intro = selfPublish
    ? '<p class="ops-muted">إعلانك بيظهر في قسمك أول ما تربط تليجرام، وبيوصلك عليه كل طلب في منطقتك. الربط مجاني والخطوة دقيقتين.</p>'
    : '<p class="ops-muted">الطلبات بتوصلك على تليجرام. من غير الربط الحساب بيتعمد عادي، بس مفيش طلب بيتسند لك لأنك مش هتعرف بيه. الخطوة دقيقتين.</p>';
  const linkBlock = tg.linked === true
    ? '<p class="tg-done">تم ربط تيليجرام ✓</p><p class="ops-muted">اضغط «تحديث» بعد ما تربط، وطلبك هيتعرض على الإدارة للاعتماد.</p>'
    : link
      ? '<a class="btn btn-primary btn-block" href="' + e(link) + '" target="_blank" rel="noopener">افتح تيليجرام واربط الشات</a>' +
        '<p class="ops-muted">الرابط صالح ربع ساعة. لو خلص، اطلب رابط جديد.</p>' +
        '<button class="btn btn-outline btn-small" data-action="link-telegram"' + (disabled ? " disabled" : "") + '>رابط جديد</button>'
      : '<button class="btn btn-primary btn-block" data-action="link-telegram"' + (disabled ? " disabled" : "") + '>اعمل رابط الربط</button>';
  return '<section class="page-panel provider-page">' +
    '<span class="eyebrow">تفعيل الحساب</span><h1>أهلًا ' + e(provider.display_name) + '</h1>' +
    '<section class="ops-section telegram-section">' +
    '<div class="section-heading"><div><span class="eyebrow">خطوة واحدة</span><h2>اربط تيليجرام</h2></div></div>' +
    intro +
    linkBlock +
    '</section>' +
    '<div class="geo-card geo-phone"><label>رقم موبايل للتواصل (بنكلمك عليه لو الطلب اتأخر، ومش قناة تنبيه)<input name="provider-phone" inputmode="tel" maxlength="11" placeholder="01XXXXXXXXX"></label><button class="btn btn-outline btn-small" data-action="save-provider-phone"' + (disabled ? " disabled" : "") + '>حفظ الرقم</button></div>' +
    (selfPublish
      ? '<div class="empty-state"><strong>إعلانك مش ظاهر للعملاء لسه</strong><p>اربط تليجرام، وبعدها إعلانك يظهر في قسمك على طول بشارة «جديد».</p></div>'
      : '<div class="empty-state"><strong>' + (provider.approved ? "حسابك غير نشط حاليًا" : "حسابك بانتظار مراجعة الإدارة") + '</strong><p>لن تظهر لك طلبات العملاء قبل اعتماد ملفك وتفعيل حسابك من إدارة وصلة.</p></div>') +
    '</section>';
}

// The launch offer the founder set on 8 December, in his exact words. It sits above the join form and
// on the provider-facing pitch; nothing here promises what happens after the three months.
export const PROVIDER_LAUNCH_OFFER = "أول ١٠ حرفيين يسجلوا في وصلة: ٣ شهور مجاناً بالكامل، من غير عمولة ولا اشتراك.";

export function launchOfferBanner() {
  return '<div class="launch-offer" role="status">' +
    '<span class="launch-offer-tag">عرض الإطلاق</span>' +
    '<p>' + e(PROVIDER_LAUNCH_OFFER) + '</p></div>';
}

// A merchant with no WhatsApp number on file is one stalled order away from losing a sale: the
// Telegram alert cannot reach him and the owner has no chat to open. Not blocking, but it stays.
export function merchantPhoneBanner() {
  return '<div class="tg-banner phone-banner" role="status">' +
    '<p>مفيش رقم موبايل مسجل. سجّله عشان نكلمك لو الطلب محتاج متابعة.</p>' +
    '<button class="btn btn-primary btn-small" type="button" data-action="phone-open">سجّل رقمك</button></div>';
}

export function renderProviderView(options = {}) {
  const profile = options.profile || null;
  const provider = options.provider || null;
  const orders = Array.isArray(options.orders) ? options.orders : [];
  const limit = Number(options.limit) > 0 ? Number(options.limit) : 10;
  const preview = Boolean(options.preview);
  const saving = Boolean(options.saving);
  const error = String(options.error || "");
  const geoCards = options.geoCards || {};

  if (!PROVIDER_ROLES.has(profile?.role)) {
    return '<section class="page-panel"><h1>مساحة مقدم الخدمة</h1><div class="empty-state"><strong>غير مصرح</strong><p>هذه المساحة مخصصة لحسابات مقدمي الخدمة المسجلة.</p></div></section>';
  }

  if (!provider) {
    return '<section class="page-panel provider-page"><h1>مساحة مقدم الخدمة</h1><div class="empty-state"><strong>ملف مقدم الخدمة غير موجود</strong><p>تواصل مع إدارة وصلة لاستكمال تسجيل ملفك المهني وربطه بحسابك.</p></div></section>';
  }

  if (provider.is_test) {
    return '<section class="page-panel provider-page"><h1>مساحة مقدم الخدمة</h1><div class="empty-state"><strong>هذا حساب تجريبي</strong><p>لا يمكن استخدام الحسابات التجريبية لاستلام طلبات العملاء.</p></div></section>';
  }

  if (!provider.approved || !provider.active) {
    return pendingOnboarding(provider, options.telegram || {}, preview || saving, options);
  }

  const assigned = orders.filter((order) => !["done", "cancelled"].includes(order.status)).length;
  const completed = orders.filter((order) => order.status === "done").length;
  const filterKey = String(options.orderFilter || "");
  const shownOrders = filterProviderOrders(orders, filterKey);
  const ordersPage = pageSlice(shownOrders, limit);
  const cards = ordersPage.items.map((order) => {
    const isClinic = order.sector === "clinic";
    const isStore = order.sector === "store" && order.product_id != null;
    const action = isClinic
      ? ({ new: ["confirmed", "تأكيد الموعد"], confirmed: ["in_progress", "بدء الكشف"], in_progress: ["done", "إنهاء الكشف"] })[order.status] || null
      : order.status === "confirmed"
      ? ["in_progress", "بدء التنفيذ"]
      : order.status === "in_progress"
        ? isStore ? ["out_for_delivery", "خرج للتوصيل"] : ["done", "تأكيد إتمام الخدمة"]
        : order.status === "out_for_delivery"
          ? ["done", "تم التسليم"]
          : null;
    const isNewStore = order.sector === "store" && order.product_id != null && order.status === "new";
    const storeMarkup = isNewStore
      ? '<button class="btn btn-primary btn-small" data-action="store-respond" data-accept="yes" data-order-id="' + e(order.id) + '"' + (preview || saving ? " disabled" : "") + '>قبول الطلب</button> ' +
        '<button class="btn btn-outline btn-small" data-action="store-respond" data-accept="no" data-order-id="' + e(order.id) + '"' + (preview || saving ? " disabled" : "") + '>رفض الطلب</button>'
      : "";
    const isNewService = (order.sector === "maintenance" || order.sector === "car") && order.status === "new";
    const serviceMarkup = isNewService
      ? '<button class="btn btn-primary btn-small" data-action="provider-accept-service" data-order-id="' + e(order.id) + '"' + (preview || saving ? " disabled" : "") + '>قبول الطلب</button> ' +
        '<button class="btn btn-outline btn-small" data-action="provider-release-service" data-order-id="' + e(order.id) + '"' + (preview || saving ? " disabled" : "") + '>مش متاح</button>'
      : "";
    const actionMarkup = storeMarkup ? storeMarkup : serviceMarkup ? serviceMarkup : action
      ? '<button class="btn btn-primary btn-small" data-action="provider-set-status" data-kind="' + (isClinic ? "clinic" : "order") + '" data-order-id="' + e(order.id) + '" data-status="' + action[0] + '"' + (preview || saving ? " disabled" : "") + '>' + action[1] + '</button>'
      : "";
    const visitMarkup = isClinic && order.status === "in_progress"
      ? '<button class="btn btn-outline btn-small" data-action="doctor-record-visit-outcome" data-order-id="' + e(order.id) + '"' + (preview || saving ? " disabled" : "") + '>لم تُنفّذ إجراءات إضافية</button>'
      : "";

    return '<article class="provider-order-card" id="porder-' + e(order.id) + '">' +
      '<div class="provider-order-head"><div><strong>' + e(order.ref || "طلب وصلة") + '</strong><small>' + e(sectorLabel(order.sector)) + '</small>' + (order.product_id != null ? '<small class="provider-order-product">' + e(order.product_name || "منتج") + ' × ' + e(String(Number(order.quantity) || 1)) + '</small>' : "") + '</div>' +
      '<span class="status-pill">' + e(statusLabel(order.status)) + '</span></div>' +
      '<div class="provider-order-meta">' +
      '<span>تاريخ الطلب: ' + e(formatDate(order.created_at)) + '</span>' +
      '<span>العنوان: ' + e(order.address || "لم يسجل عنوان") + '</span>' +
      '<span>السعر: ' + (order.price_egp == null ? "يتحدد بالاتفاق" : e(formatEGP(order.price_egp))) + '</span>' +
      (order.scheduled_at ? '<span>الموعد: ' + e(formatDate(order.scheduled_at)) + '</span>' : (order.preferred_at ? '<span>ميعاد الاستلام المطلوب: ' + e(formatDate(order.preferred_at)) + '</span>' : "")) +
      (order.vehicle_make ? '<span>السيارة: ' + e(order.vehicle_make) + ' ' + e(order.vehicle_model || "") + (order.vehicle_year ? ' · موديل ' + e(String(order.vehicle_year)) : "") + (order.vehicle_plate ? ' · ' + e(order.vehicle_plate) : "") + '</span>' : "") +
      (order.vehicle_fault ? '<span>وصف العطل: ' + e(order.vehicle_fault) + '</span>' : "") +
      (order.notes ? '<span>ملاحظات العميل: ' + e(order.notes) + '</span>' : "") +
      (isNewService ? '<span class="provider-order-deadline">عندك ٥ دقايق تقبل الطلب، وبعدها بيتحول لفني تاني.</span>' : "") +
      '</div>' + (!["done", "cancelled"].includes(order.status) && order.sector !== "clinic" ? '<div class="provider-order-actions"><button class="btn btn-outline btn-small" data-action="geo-open" data-order-id="' + e(order.id) + '">موقع العميل والاتجاهات</button></div>' + geoCardHtml(geoCards[order.id]) : "") + ((actionMarkup || visitMarkup) ? '<div class="provider-order-actions">' + actionMarkup + visitMarkup + '</div>' : "") +
      '</article>';
  }).join("") + (ordersPage.remaining ? '<button class="btn btn-outline btn-small" data-action="more-list" data-list-key="providerOrders">عرض ' + ordersPage.remaining + ' أخرى</button>' : "");

  const products = Array.isArray(options.products) ? options.products : null;
  const offeredCount = products ? products.filter((product) => product.active !== false).length : null;
  const offeredStat = provider.kind === "merchant"
    ? '<div class="stat-card"><span>إجمالي المعروض</span><strong>' + (offeredCount == null ? "—" : offeredCount) + '</strong></div>'
    : "";
  const theme = ({ doctor: "clinic", teacher: "education", merchant: "market", courier: "delivery", technician: "maintenance" })[provider.kind] || "maintenance";
  const chips = [KIND_LABELS[provider.kind] || "مقدم خدمة", [provider.specialty, provider.area].find((x) => x && /[\u0600-\u06FF]/.test(x)) || "شبين القناطر", "الطلبات المسندة لك فقط"];
  return '<section class="page-panel provider-page" data-theme="' + theme + '">' +
    '<div class="sh"><span class="secb-art">' + (options.art || "") + '</span><button class="sh-back" data-action="reload-provider">تحديث الطلبات</button><h1>أهلًا ' + e(provider.display_name) + '</h1><p>مساحة مقدم الخدمة: طلباتك وتنبيهاتك في مكان واحد.</p><div class="sh-chips">' + chips.map((c) => '<span>' + e(c) + '</span>').join("") + '</div></div>' +
    '<div class="geo-card geo-phone"><label>رقم موبايل التواصل والواتساب (بيظهر للعميل أثناء تنفيذ طلبه، وبنكلمك عليه لو طلب اتأخر، ومش قناة تنبيه)<input name="provider-phone" inputmode="tel" maxlength="11" placeholder="01XXXXXXXXX"></label><button class="btn btn-outline btn-small" data-action="save-provider-phone"' + (preview || saving ? " disabled" : "") + '>حفظ الرقم</button></div>' +
    clinicLocationCard(provider, options.clinicDraft, preview || saving) +
    '<p class="notice">تظهر هنا الطلبات المسندة إلى حسابك فقط. تحديث الحالة يُسجل في سجل الطلب.</p>' +
    (preview ? '<p class="roadmap-lock-note">هذه نسخة معاينة للقراءة فقط؛ تحديث حالات الطلبات متوقف.</p>' : "") +
    (error ? '<p class="form-error">' + e(error) + '</p>' : "") +
    '<div class="stats-grid">' +
    '<div class="stat-card"><span>الطلبات المسندة النشطة</span><strong>' + assigned + '</strong></div>' +
    '<div class="stat-card"><span>الطلبات المكتملة</span><strong>' + completed + '</strong></div>' +
    offeredStat +
    '</div>' + (provider.kind === "doctor" ? todaySection(orders, preview || saving, options.now) : "") + (provider.kind === "merchant" ? salesSection(orders) : "") + commissionSection(options.statement) + telegramSection(options.telegram || {}, preview || saving) + '<section class="ops-section"><div class="section-heading"><div><span class="eyebrow">قائمة العمل</span><h2>طلباتي المسندة</h2></div></div>' +
    providerFilterBar(filterKey, orders) + (shownOrders.length ? '<div class="provider-order-list">' + cards + '</div>' : '<div class="empty-state"><strong>' + (orders.length ? 'مفيش طلبات بالتصفية دي' : 'لا توجد طلبات مسندة إليك حاليًا') + '</strong><p>ستظهر الطلبات هنا بعد إسنادها من فريق وصلة.</p></div>') +
    '</section></section>';
}
