import { CONFIG } from "./config.js";
import { googleDisplayName, isPhoneAliasSignupReady, resolveAuthIdentifier, shouldAdoptGoogleName, shouldShowGoogleButton, shouldShowLinkGoogle } from "./auth-utils.js";
import { SECTORS, stripPictographs, pageSlice, FILE_PAGE_SIZE, ORDERS_PAGE_SIZE, sectorIconSvg, sectorPhoto, aislePhoto, sectionPhoto, ICON_SVG, sectorEntryPlan, canRequestService, filterOrderableServices, splitServices, escapeHTML, formatDate, formatEGP, isEgyptianPhone, isValidAddress, isValidCoordinates, runWithBusyState, sectorLabel, homeSectorTiles, tickerSeconds, statusLabel, validateRoadmapUpdate, filterCourses, isNewCourse, coursePriceLabel, priceRangeLabel } from "./domain.js";
import { setAnonymousView, authApi, dataApi } from "./supabase.js";
import { customRequestModal, customRequestTracker, customDraft, addCustomPhotos, customPhotos, photoStateLabel } from "./custom.js";
import { rxModal, rxDraft, resetRxDraft, addRxLine, removeRxLine, addPresetLines, openRxSheet, closeRxSheet } from "./prescription.js";
import { pushConfigured, pushSupported, enablePush, disablePush } from "./push.js";
import { SUPPORT_CASES, buildSupportCase, TICKET_STATUS_LABEL, categoryLabel, ageText } from "./support.js";
import { rankItems, normalizeArabic } from "./search.js";
import { routeForState, parseRoute } from "./router.js";
import { applySectionTabs } from "./tabs.js";
import { aisleArt, foodArt, searchArt } from "./art.js";
import { WEIGHT_STEPS, MAX_WEIGHT_G, isWeightProduct, needsSheet, parseOptionsText, optionsToText, hasVariantStock, choiceSoldOut, selectedChoiceStock, unitPrice, lineTotal, missingRequired, validSelection, formatWeight, lineKey, optionsSummary, toRpcLine } from "./saleopts.js";
import { PRODUCT_AISLES, STORE_SECTORS, groupOfAisle, storeGroup, sectorAisles, aisleLabel, rowsFromCsv, rowsFromPaste, roundPrices, templateCsv, chunkRows, mergeImportResults, marketCartTitle } from "./product-import.js";
import { noteNotifications, soundEnabled, setSoundEnabled, vibrationEnabled, setVibrationEnabled, buzz, primeNotificationSound } from "./sound.js";
import { watchNotifications } from "./live.js";
import { DEFAULT_CENTER, directionsLinks, isValidEgyptPhone, isValidPoint, mountMap, mountRouteMap, telHref, validateVehicle } from "./geo.js";
import { captureDraft, clearDraft, gateConsent, restoreDrafts, showFormError, validateForm } from "./formguard.js";
import { getLang, setLang, translateDOM, arabicLeft } from "./i18n.js";

// Staff and merchant screens are heavy and no customer sees them on the first paint,
// so their modules are fetched when the screen opens instead of on every visit.
const LAZY_MODULES = Object.create(null);
function lazyModule(key, importer) {
  let entry = LAZY_MODULES[key];
  if (!entry) entry = LAZY_MODULES[key] = { mod: null, loading: false, failed: false };
  if (!entry.mod && !entry.loading && !entry.failed) {
    entry.loading = true;
    importer().then(
      (mod) => { entry.mod = mod; entry.loading = false; render(); },
      () => { entry.loading = false; entry.failed = true; render(); }
    );
  }
  return entry;
}
// A lazy screen must say something while it loads, and must stop saying it if the load fails.
function lazyScreen(entry) {
  if (entry.failed) return '<section class="page-panel"><div class="empty-state" role="alert"><strong>مش قادرين نحمّل الشاشة</strong><p>النت ضعيف أو مقطوع. جرّب تحديث الصفحة.</p></div></section>';
  return '<section class="page-panel"><div class="skeleton-list" role="status" aria-label="بنجهّز الشاشة"><div class="skeleton-card"></div><div class="skeleton-card"></div><div class="skeleton-card"></div></div></section>';
}
// A returns panel is additive: while its module loads the card renders without it.
function returnsPart(name, ...args) {
  const entry = lazyModule("returns", () => import("./returns.js"));
  const fn = entry.mod && entry.mod[name];
  return typeof fn === "function" ? fn(...args) : "";
}

const root = document.querySelector("#app");
const PENDING_ORDER_SERVICE_KEY = "wasla.pending-order-service.v1";

const initialRoute = parseRoute(location.pathname, location.search);

const state = {
  services: [],
  offers: [],
  catalogLoaded: false,
  user: null,
  profile: null,
  session: null,
  view: initialRoute.view,
  store: null,
  storeAll: {},
  ratingStats: null,
  myRatings: {},
  modal: null,
  authMode: "login",
  googleAuthEnabled: false,
  phoneAuthReady: false,
  pendingService: null,
  pendingLocation: null,
  activeSector: initialRoute.sector || "",
  approvalDrafts: {},
  sectorLoading: false,
  sectorError: false,
  customerDataAt: 0,
  customerDataPromise: null,
  geoForm: { landmark: "", phone: "", make: "", model: "", plate: "", color: "", year: "", fault: "", consent: false },
  geoCards: {},
  clinicLocations: {},
  deliveryPins: { pickup: null, dropoff: null, share: false },
  carts: { market: [], food: [], supplies: [] },
  merchantNames: {},
  storeDir: {},
  merchantFees: {},
  lastOrderRef: "",
  productImport: null,
  staffImport: null,
  staffImportMerchant: "",
  storeSearch: {},
  storeGroup: {},
  storeSeller: {},
  merchantGroup: "",
  deliveryRoutes: {},
  clinicDraft: null,
  locatedOrderIds: [],
  pendingAddress: "",
  addrAuto: "",
  addrNote: "",
  deliveryAuto: { pickup: "", dropoff: "", area: "", note: { pickup: "", dropoff: "" } },
  search: initialRoute.search || "",
  myOrders: [],
  returns: [],
  nursingTimeRetry: null,
  changeRequests: [],
  notifications: [],
  loyalty: null,
  loyaltyConfig: null,
  supportPhone: null,
  confirmedOrderIds: [],
  opsChangeRequests: [],
  deliveries: null,
  doctors: null,
  sessions: null,
  enrollments: null,
  teacherSessions: null,
  clinicDoctorId: "",
  clinicSpec: "",
  clinicDay: "",
  clinicSlots: [],
  doctorSlug: "",
  doctorPage: null,
  doctorLoading: false,
  doctorRetried: false,
  doctorRetriedFor: "",
  doctorTriesFor: "",
  doctorTries: 0,
  doctorStartedAt: 0,
  calMonth: "",
  pickedSlot: "",
  clinicDir: null,
  clinicDirPage: null,
  clinicDirSlug: "",
  clinicDirLoading: false,
  dirSpec: "",
  dirType: "",
  nursingProvidersError: "",
  nursingItemsError: "",
  nursingFromCache: false,
  needText: "",
  needVoice: null,
  nursingSelectedItem: "",
  ticketType: "كشف",
  ticketDay: "",
  ticket: null,
  clinicBoardSlug: "",
  clinicBoardKey: "",
  boardDay: "",
  board: null,
  boardLoading: false,
  boardDenied: false,
  boardBusy: false,
  dirArea: "",
  queueRows: null,
  queueClinic: null,
  queueLoading: false,
  staffInviteCode: "",
  openHour: "",
  products: null,
  homeTop: null,
  serviceNames: new Map(),
  serviceAll: null,
  serviceSupply: null,
  assistant: { open: false, messages: [] },
  deliveryQueue: null,
  cash: { summary: null, rows: {}, ledger: null },
  deliveryPromo: null,
  deliveryAreas: [],
  sectorAvail: null,
  promoStatus: null,
  clinicFees: {},
  doctorHours: {},
  mySchedule: null,
  trackingOrderId: "",
  trackingLoadingId: "",
  orderTracking: null,
  support: null,
  operationsOrders: [],
  operationsServices: [],
  operationsCoverage: [],
  operationsOffers: [],
  analytics: null,
  paymentSummary: null,
  returnTo: null,
  afterAuthModal: null,
  authNotice: "",
  commissionErrors: null,
  commissionStatement: null,
  whatsappStatus: null,
  whatsappRecent: [],
  customRequests: [],
  customQueue: [],
  telegramLinked: false,
  providerPhone: "",
  telegramLink: "",
  telegramLinkStale: false,
  activeOffer: null,
  operationsSaving: false,
  latestInviteCode: "",
  providerInviteSaving: false,
  busy: false,
  loadError: "",
  pageTabs: {},
  providerFilter: "",
  edu: { q: "", subject: "", view: "grid" },
  opsFilter: { status: "", sector: "", q: "" },
  roadmapItems: [],
  roadmapLoaded: false,
  roadmapAudit: [],
  roadmapError: "",
  roadmapSavingId: "",
  pendingOrderIdempotencyKey: "",
  crmMetrics: null,
  crmCustomers: [],
  crmLeads: [],
  crmTasks: [],
  crmTickets: [],
  crmProviders: [],
  crmSelectedCustomerId: "",
  crmCustomer360: null,
  crmError: "",
  crmSaving: false,
  providerRecord: null,
  providerOrders: [],
  providerMissed: [],
  walkinOpen: false,
  cancelAskId: "",
  doctorProcedures: null,
  doctorOrderProcedures: {},
  providerError: "",
  providerSaving: false
};

function icon(html) {
  return `<span class="icon" aria-hidden="true">${html}</span>`;
}

function showToast(message, kind = "info") {
  const toast = document.querySelector("#toast");
  if (!toast) return;
  toast.textContent = message;
  toast.dataset.kind = kind;
  toast.classList.add("show");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.remove("show"), 3600);
}

// The build-progress plan (and its percentages) is founder-only: the admin role. Staff, providers and customers never see it.
// The founder asked for it off the customer app, so nobody sees it here. The data and the page code stay for later.
function canSeeRoadmap() {
  return false;
}

export const BUILD_ID = 247;

// The clinic section is a directory for now: patients are not booking online, so nothing in the section may
// say they can. Set this false the day the parent confirms booking is live, and the form comes back as it was.
const CLINIC_DIRECTORY_ONLY = true;

// The account chip shows the first name, for every role, not a single letter. A name that is only an email shows
// the part before the @. A long first name is cut with an ellipsis so the header never wraps.
function firstNameOf(raw) {
  let text = String(raw || "").trim();
  if (text.includes("@")) text = text.split("@")[0].replace(/[._\-+\d]+/g, " ").trim();
  const word = (text.split(/\s+/)[0] || "").trim();
  if (!word) return "حسابي";
  const chars = Array.from(word);
  return chars.length > 9 ? chars.slice(0, 8).join("") + "…" : word;
}

// "Preview as customer": the founder sees the app exactly as a first-time visitor does, in the same browser,
// without signing out. The real session stays saved and untouched; requests go out as a visitor while the mode is on.
// The visitor cart keys are saved on entry and put back on exit, so nothing the founder does here leaks into the account.
const CART_GUEST_KEYS = () => CART_CATEGORIES.map((c) => `${CART_STORAGE_PREFIX}guest:${c}`);
function enterGuestPreview() {
  if (state.previewGuest || state.profile?.role !== "admin") return;
  const savedGuest = {};
  try { CART_GUEST_KEYS().forEach((k) => { savedGuest[k] = localStorage.getItem(k); }); } catch { /* memory only */ }
  state.previewGuest = {
    user: state.user, profile: state.profile, session: state.session, view: state.view,
    myOrders: state.myOrders, customRequests: state.customRequests, notifications: state.notifications, loyalty: state.loyalty,
    carts: state.carts, savedGuest
  };
  try { CART_GUEST_KEYS().forEach((k) => localStorage.removeItem(k)); } catch { /* memory only */ }
  setAnonymousView(true);
  state.user = state.profile = state.session = null;
  state.myOrders = []; state.customRequests = []; state.notifications = []; state.loyalty = null;
  state.support = null;
  state.menuOpen = false; state.modal = null; state.view = "home";
  state.products = null;
  restoreCarts();
  render();
  ensureProducts().then(() => { if (state.previewGuest) { restoreCarts(); render(); } }).catch(() => {});
  window.scrollTo({ top: 0 });
}
function exitGuestPreview() {
  const saved = state.previewGuest;
  if (!saved) return;
  state.previewGuest = null;
  setAnonymousView(false);
  state.user = saved.user; state.profile = saved.profile; state.session = saved.session;
  state.myOrders = saved.myOrders; state.customRequests = saved.customRequests; state.notifications = saved.notifications; state.loyalty = saved.loyalty;
  try { CART_GUEST_KEYS().forEach((k) => localStorage.removeItem(k)); } catch { /* memory only */ }
  state.carts = saved.carts;
  state.menuOpen = false; state.modal = null; state.view = "home";
  try { Object.entries(saved.savedGuest).forEach(([k, v]) => { if (v !== null) localStorage.setItem(k, v); }); } catch { /* memory only */ }
  state.products = null;
  render();
  ensureProducts().then(() => { if (!state.previewGuest) { restoreCarts(); render(); } }).catch(() => {});
  window.scrollTo({ top: 0 });
}
// The founder (admin) sees and can use every customer screen: the role gates that used to shut the admin out of
// the customer app let the admin through. Staff, provider and courier roles are unchanged.
function isCustomerLike() { return ["customer", "admin"].includes(state.profile?.role); }
function seesCustomerUi() { return !state.user || isCustomerLike(); }

function offerTicker() {
  const offers = state.offers.map((offer) => ({ id: offer.id, sector: offer.sector, text: stripPictographs(offer.text) })).filter((m) => m.text).slice(0, 6);
  if (!offers.length) return "";
  // Only an offer with a real sector has somewhere to go. A plain announcement stays visible and
  // is not a button, so tapping it can never open a page that does not exist.
  const known = new Set(SECTORS.map((entry) => entry.code));
  const item = (m, hidden) => {
    const label = `<span class="ad-tag">إعلان</span><span>${escapeHTML(m.text)}</span>`;
    if (!known.has(m.sector)) return `<span class="ad-card ticker-item" ${hidden ? 'aria-hidden="true"' : ""}>${label}</span>`;
    return `<button type="button" class="ad-card ticker-item" ${hidden ? 'aria-hidden="true" tabindex="-1"' : ""} data-action="offer" data-offer-id="${escapeHTML(String(m.id))}" data-sector="${escapeHTML(m.sector)}">${label}</button>`;
  };
  if (offers.length === 1) return `<div class="ad-row ad-single" aria-label="إعلانات">${item(offers[0], false)}</div>`;
  const once = offers.map((m) => item(m, false)).join("");
  const twice = offers.map((m) => item(m, true)).join("");
  return `<div class="ad-row ad-ticker" aria-label="إعلانات" style="--ticker-dur:${tickerSeconds(offers.length)}s"><div class="ad-track">${once}${twice}</div></div>`;
}

const SVGH = (b) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${b}</svg>`;
const BELL_SVG = SVGH('<path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9z"/><path d="M10 20a2 2 0 0 0 4 0"/>');
const MOON_SVG = SVGH('<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>');
const ASSIST_SVG = SVGH('<path d="M12 3.5l1.7 4.3 4.3 1.7-4.3 1.7L12 15.5l-1.7-4.3L6 9.5l4.3-1.7z"/><path d="M18 16.5l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z"/>');
const SUN_SVG = SVGH('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>');
function isDarkTheme() { return document.documentElement.getAttribute("data-theme") === "dark"; }
function setTheme(mode) {
  document.documentElement.setAttribute("data-theme", mode);
  try { localStorage.setItem("wasla-theme", mode); } catch {}
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", mode === "dark" ? "#0b1117" : "#FF6A1F");
}
// Opening the bell is reading the list: the rows are marked read in the database, so the badge clears
// now and a reload does not bring the count back. Before this the only way to clear it was a separate
// «تمت قراءة الكل» button, and the count sat on the bell until someone found it.
async function markShownNotificationsRead() {
  if (!state.user?.id) return;
  try {
    const rows = await dataApi.getMyNotifications();
    state.notifications = Array.isArray(rows) ? rows : [];
    if (state.notifications.some((n) => n.read_at == null && NOTIFICATION_TEXT[n.kind])) {
      await dataApi.markNotificationsRead();
      state.notifications = await dataApi.getMyNotifications();
    }
    render();
  } catch (error) {
    showToast(error.message || "مش قادرين نعلّم التنبيهات كمقروءة.", "error");
  }
}

// Coming back to the app re-reads the count from the database, so a notification read on another
// device (or a stale tab) never leaves a number on the bell.
let notificationsFreshAt = 0;
async function refreshNotificationBadge() {
  if (!state.user?.id) return;
  if (Date.now() - notificationsFreshAt < 5000) return;
  notificationsFreshAt = Date.now();
  const before = unreadNotifCount();
  try {
    const rows = await dataApi.getMyNotifications();
    state.notifications = Array.isArray(rows) ? rows : [];
  } catch { return; }
  if (unreadNotifCount() !== before) render();
}

function unreadNotifCount() {
  const seen = new Set();
  return (state.notifications || []).filter((n) => NOTIFICATION_TEXT[n.kind] && !n.read_at).filter((n) => { const k = `${n.kind}:${n.ref_id || ""}`; if (seen.has(k)) return false; seen.add(k); return true; }).length;
}

// A notification that lands while the page is open must say so on screen, not only change a dot.
const notifStamp = (n) => Date.parse(n && n.created_at) || 0;
let lastAlertedStamp = 0;
let notifBaselineSet = false;
// The patient's own action already said what happened in its own words («الميعاد رجع للعيادة، وبلغناها.»).
// The notification the same action writes must not land on top of it and replace it with «تم إلغاء الطلب.».
const selfActionedRefs = new Set();
function alertNewNotifications() {
  const list = (Array.isArray(state.notifications) ? state.notifications : []).filter((n) => !selfActionedRefs.has(String(n.ref_id || "")));
  const max = list.reduce((m, n) => Math.max(m, notifStamp(n)), 0);
  if (!max) return;
  if (!notifBaselineSet) {
    notifBaselineSet = true;
    // Opening the page must not replay old alerts; only something from the last couple of minutes is news.
    if (Date.now() - max > 120000) { lastAlertedStamp = max; return; }
    lastAlertedStamp = 0;
  }
  if (max <= lastAlertedStamp) return;
  const fresh = list.filter((n) => notifStamp(n) > lastAlertedStamp).sort((a, b) => notifStamp(b) - notifStamp(a));
  lastAlertedStamp = max;
  const top = fresh[0] || {};
  const label = NOTIFICATION_TEXT[top.kind] || "عندك تنبيه جديد";
  const info = notificationInfoLine(top);
  // A status code is said in Arabic, and the row's own line already reads "طلب جديد: …", so the sentence
  // in front of it would only repeat it.
  const text = NOTIFICATION_CODE_KINDS.has(top.kind)
    ? (info || label)
    : (info && !info.startsWith("طلب جديد") ? `${label} ${info}` : (info || label));
  showToast(text, "info");
}

function header() {
  const displayName = state.profile?.full_name || state.user?.email || "حسابي";
  const authenticated = Boolean(state.user);
  const role = state.profile?.role;
  const isStaff = ["staff", "admin"].includes(role);
  const isProvider = ["doctor", "technician", "teacher", "courier", "merchant"].includes(role);
  const initial = escapeHTML(firstNameOf(displayName));
  const items = [];
  if (authenticated && role === "customer") items.push(['orders', "سلتي وطلباتي"], ['provider-apply', "سجل كمقدم خدمة"]);
  if (authenticated && role === "admin") items.push(['orders', "سلتي وطلباتي"], ['preview-guest', "معاينة كعميل"]);
  if (authenticated && seesCustomerUi()) items.push(['nav-support', "خدمة العملاء"]);
  if (isProvider) items.push(['provider', `طلبات مقدم الخدمة${providerAlertCount() ? ` (${providerAlertCount()})` : ""}`]);
  if (isStaff) items.push(['operations', "التشغيل"], ['crm', "العملاء CRM"]);
  if (canSeeRoadmap()) items.push(['roadmap', "خطة الإنجاز"]);
  if (authenticated && shouldShowLinkGoogle({ googleEnabled: state.googleAuthEnabled, isPublicPreview: CONFIG.isPublicPreview, user: state.user })) items.push(['link-google', "ربط حساب Google"]);
  const sheet = authenticated && state.menuOpen ? `<div class="menu-scrim" data-action="menu"></div><div class="menu-sheet" role="menu"><span class="menu-grab"></span>
      <div class="menu-who"><span class="avatar" aria-hidden="true">${escapeHTML(Array.from(firstNameOf(displayName))[0] || "؟")}</span><div><strong>${escapeHTML(displayName)}</strong><small>${escapeHTML(roleLabel(role))}</small></div></div>
      ${items.map(([act, label]) => `<button role="menuitem" class="${act === "provider-invite" ? "menu-divide" : ""}" data-action="${act}">${label}</button>`).join("")}
      <button role="menuitem" class="menu-out" data-action="logout">تسجيل الخروج</button></div>` : "";
  const unread = unreadNotifCount();
  return `
    <header class="hdr hdr-v2">
      <a class="hdr-brand hm-brand" href="/" data-action="home" aria-label="وصلة، الرئيسية">
        <span class="wl" aria-hidden="true"><span class="wl-ar">وصلة</span><span class="wl-en">WASLA</span></span>
      </a>
      <nav class="hdr-nav" aria-label="التنقل الرئيسي">
        <button type="button" class="hdr-link" data-action="nav-sections">الأقسام</button>
        <button type="button" class="hdr-link" data-action="orders">طلباتي</button>
        <button type="button" class="hdr-link" data-action="nav-support">خدمة العملاء</button>
        <button type="button" class="hdr-link" data-action="nav-account">حسابي</button>
      </nav>
      <div class="hdr-end">
        <span class="hm-loc"><span class="hm-loc-ico" aria-hidden="true">${icon(ICON_SVG.pin)}</span><span>${escapeHTML(getLang() === "en" ? "Shibin" : CONFIG.appCity)}</span></span>
        ${authenticated ? `<button class="hdr-icon hdr-bell" data-action="open-notifs" aria-label="التنبيهات${unread ? ` (${unread} جديد)` : ""}">${BELL_SVG}${unread ? `<b class="hdr-count" aria-hidden="true">${unread > 9 ? "9+" : unread}</b>` : ""}</button>` : ""}
        <button class="hdr-icon hdr-assist" data-action="assist-open" aria-label="مساعد وصلة" title="مساعد وصلة">${ASSIST_SVG}</button>
        <button class="hdr-icon hdr-theme" data-action="toggle-theme" aria-label="${isDarkTheme() ? "الوضع الفاتح" : "الوضع الداكن"}" aria-pressed="${isDarkTheme() ? "true" : "false"}">${isDarkTheme() ? SUN_SVG : MOON_SVG}</button>
        ${authenticated
          ? `<button class="hdr-avatar" data-action="menu" aria-label="الحساب، ${initial}" aria-expanded="${state.menuOpen ? "true" : "false"}">${initial}</button>`
          : ""}
      </div>
      ${sheet}
    </header>
  `;
}

const BRAND_SVG = `<span class="wl wl-foot" aria-hidden="true"><span class="wl-ar">وصلة</span><span class="wl-en">WASLA</span></span>`;

function roleLabel(role) {
  return ({ customer: "عميل", doctor: "دكتور", technician: "فني", teacher: "مدرس", courier: "مندوب توصيل", merchant: "تاجر", staff: "فريق التشغيل", admin: "الإدارة" })[role] || "حسابي";
}

const SECTOR_BLURB = Object.freeze({
  clinic: "حجز كشف ومتابعة",
  nursing: "رعاية في البيت",
  food: "أكل من مطاعم شبين",
  market: "بقالة وفاكهة وخضار",
  shop: "أدوات منزلية وملابس",
  maintenance: "فنيين لبيتك",
  education: "مدرسين ودورات",
  car: "غسيل وبطارية وصيانة",
  delivery: "مندوب لأي حاجة"
});

const WIDE_SECTORS = new Set(["clinic", "delivery"]);

// A sector with no approved provider says so instead of opening onto an empty list. The mark goes away by itself
// once a provider is approved: the answer comes from the database, not from a setting.
function sectorComingSoon(code) {
  // Every section opens to the customer (Ahmed, 7 Dec): supply decides what a page shows, never whether
  // the door is locked. A section with nothing in it says «قريبًا» inside the section, where the list would
  // have been, and keeps its header and its groups (Ahmed, 8 Dec).
  return Boolean(state.sectorAvail) && state.sectorAvail[code] === false;
}

function comingSoonPanel(title, capability = "coming-soon") {
  return `<section class="page-panel store-panel coming-soon" data-capability="${capability}">
    <div class="empty-state"><span class="support-soon-tag">قريبًا</span><strong>${escapeHTML(title)} قريبًا</strong><p>بنجهّز الخدمة دي، وهتفتح أول ما تكون جاهزة. تقدر تطلب من باقي الأقسام دلوقتي.</p><button class="btn btn-primary" type="button" data-action="home">الرئيسية</button></div>
  </section>`;
}

// A section, a shelf group or a service with nothing in it yet says one warm line where the list would
// have been (Ahmed, 8 Dec): deliberate, never an error, an empty list or a spinner. No dates, no promises.
// A service section with several unavailable services names them on their own lines rather than in one
// long sentence.
function soonState(kind = "section", label = "") {
  const names = (Array.isArray(label) ? label : [label]).map((n) => String(n || "").trim()).filter(Boolean);
  const copy = kind === "group"
    ? { title: names[0] || "قريبًا هنا", body: "الرف ده لسه بيتجهّز، وباقي الرفوف مفتوحة ومستنياك." }
    : kind === "service"
      ? {
        title: names.length && names.length <= 2 ? names.join("، ") : "الخدمات دي لسه بتتجهّز",
        body: names.length > 2 ? "بنجهّزها دلوقتي، وباقي الأقسام مفتوحة ومستنياك." : "بنجهّز الخدمة دي، وباقي الأقسام مفتوحة ومستنياك."
      }
      : { title: "القسم ده لسه بيتجهّز", body: "بنجهّز القسم ده على أصوله، وباقي الأقسام مفتوحة ومستنياك." };
  const list = kind === "service" && names.length > 2
    ? `<ul class="soon-list">${names.map((n) => `<li>${escapeHTML(n)}</li>`).join("")}</ul>`
    : "";
  return `<div class="soon-state" role="status">
    <span class="soon-tag">قريبًا</span>
    <strong>${escapeHTML(copy.title)}</strong>
    <p>${escapeHTML(copy.body)}</p>${list}
  </div>`;
}

// A section with no supply still opens properly: a shelf keeps its header, its search and its groups,
// and only the products are missing. A service section shows its own header and the one line.
// An open section with nothing in it yet says what is missing and invites the provider, instead of telling
// the visitor the section itself is not ready. The door is open; the shelf is empty.
function emptySectorPanel(sector) {
  const what = {
    food: "مطاعم معتمدة", market: "محلات معتمدة", shop: "محلات معتمدة",
    nursing: "ممرضين معتمدين", delivery: "مندوبين معتمدين", maintenance: "فنيين معتمدين", car: "مراكز معتمدة"
  }[sector.code] || "مقدمين معتمدين";
  return `<div class="empty-state"><strong>مفيش ${escapeHTML(what)} لسه</strong><p>القسم مفتوح، وأول ما نعتمد أول واحد هتلاقيه هنا. تقدر تسجل نفسك وتكون أول واحد.</p><button class="btn btn-primary" type="button" data-action="provider-apply">سجل كمقدم خدمة</button></div>`;
}

// A service list with nothing orderable yet is open, not closed: the services are announced and the first
// approved provider fills them. «قريبًا» on a service tag would tell a customer the section is shut.
function openServicesPanel(names) {
  const list = (Array.isArray(names) ? names : [names]).map((n) => String(n || "").trim()).filter(Boolean);
  return `<div class="empty-state"><strong>الخدمات دي مفتوحة، وأول ما نعتمد أول صنايعي هتلاقيه هنا</strong><p>${list.length ? `الخدمات المعلنة: ${list.slice(0, 6).map((n) => escapeHTML(n)).join(" · ")}` : "القسم مفتوح ومستني أول مقدم خدمة."}</p><button class="btn btn-primary" type="button" data-action="provider-apply">سجل كمقدم خدمة</button></div>`;
}

function soonSectorBody(sector) {
  const shelf = sector.code === "market" || sector.code === "shop" || sector.code === "food";
  const panel = shelf ? sectorPanels(sector.code).trim() : "";
  if (panel) return panel;
  return `<div class="sector-hero"><span class="hero-kicker">وصلة · ${escapeHTML(sector.title)}</span><h2>${escapeHTML(sector.title)}</h2><p>${escapeHTML(SECTOR_BLURB[sector.code] || sector.description)}</p></div>${soonState("section")}`;
}

// Suggestion chips name only the sections a customer can actually get something from right now, and
// every page draws them from this one list, so the count never changes from section to section (Ahmed, 8 Dec).
function sectorsWithStock() {
  const codes = new Set();
  for (const product of Array.isArray(state.products) ? state.products : []) {
    if (!product || product.active === false) continue;
    const stock = Number(product.stock);
    if (Number.isFinite(stock) && stock <= 0) continue;
    if (product.category) codes.add(String(product.category));
  }
  const supply = state.serviceSupply instanceof Map ? state.serviceSupply : null;
  for (const item of filterOrderableServices(state.services)) {
    if (supply && supply.get(Number(item.id)) !== true) continue;
    codes.add(String(item.sector));
  }
  return SECTORS.filter((sector) => codes.has(sector.code));
}

function suggestionChips() {
  return sectorsWithStock()
    .map((sector) => `<button type="button" class="grp-chip" data-action="sector" data-sector="${escapeHTML(sector.code)}">${escapeHTML(sector.title)}</button>`)
    .join("");
}

// Every section tile looks the same and opens (Ahmed, 8 Dec): a section with nothing in it yet says so
// inside the section, where the list would be, not on the tile. No badge, no dimming, no dead tile.
function sectorCards() {
  return SECTORS.map((sector) => {
    return `
      <button class="sec ${WIDE_SECTORS.has(sector.code) ? "sec-wide" : ""}" data-theme="${sector.code}" data-action="sector" data-sector="${sector.code}">
        <span class="sec-ico">${sectorIconSvg(sector.code)}</span>
        <span class="sec-txt"><strong>${escapeHTML(sector.title)}</strong><small>${escapeHTML(SECTOR_BLURB[sector.code] || sector.description)}</small></span>
      </button>
    `;
  }).join("");
}

const SECTOR_SYNONYM_KEY = { market: "market", shop: "market", food: "food", supplies: "supplies" };
function synonymsFor(sector) {
  const key = SECTOR_SYNONYM_KEY[sector];
  return (key && state.categorySynonyms && state.categorySynonyms[key]) || [];
}

// Suggestions while typing: categories first, then services, then products. Nothing loads here;
// it ranks what the catalogue already holds, so it stays instant on a phone.
function searchSuggestionsHtml(term) {
  const q = String(term || "").trim();
  if (q.length < 2) return "";
  const cats = rankItems(q, SECTORS, (sec) => [sec.title, SECTOR_BLURB[sec.code] || "", synonymsFor(sec.code)], { limit: 3, fuzzy: true });
  const svc = rankItems(q, filterOrderableServices(state.services), (item) => [item.name, sectorLabel(item.sector), item.keywords || []], { limit: 4, fuzzy: false });
  const prods = rankItems(q, state.products || [], (prod) => [prod.name, prod.keywords || []], { limit: 4, fuzzy: false });
  // The assistant row is the escape hatch, so it appears even when nothing matched yet.
  if (!cats.length && !svc.length && !prods.length) {
    return `<div class="sug-group" role="group" aria-label="مساعد وصلة"><button type="button" class="sug-row sug-ask" role="option" data-action="assist-ask" data-term="${escapeHTML(q)}"><span class="sug-txt"><strong>اسأل مساعد وصلة: ${escapeHTML(q)}</strong><small>ميزانية، عرض، أو سعر</small></span></button></div>`;
  }
  const catHtml = cats.map(({ item }) => `<button type="button" class="sug-row sug-cat" role="option" data-action="sector" data-sector="${escapeHTML(item.code)}"><span class="sug-ico" aria-hidden="true">${sectorIconSvg(item.code)}</span><span class="sug-txt"><strong>${escapeHTML(item.title)}</strong><small>قسم</small></span></button>`).join("");
  const svcHtml = svc.map(({ item }) => `<button type="button" class="sug-row" role="option" data-action="suggest-service" data-item-id="${Number(item.id)}"><span class="sug-txt"><strong>${escapeHTML(item.name)}</strong><small>${escapeHTML(sectorLabel(item.sector))}</small></span></button>`).join("");
  const prodHtml = prods.map(({ item }) => `<button type="button" class="sug-row" role="option" data-action="suggest-term" data-term="${escapeHTML(item.name)}"><span class="sug-txt"><strong>${escapeHTML(item.name)}</strong><small>${escapeHTML(formatEGP(item.price_egp))}</small></span></button>`).join("");
  const askRow = `<div class="sug-group" role="group" aria-label="مساعد وصلة"><button type="button" class="sug-row sug-ask" role="option" data-action="assist-ask" data-term="${escapeHTML(q)}"><span class="sug-txt"><strong>اسأل مساعد وصلة: ${escapeHTML(q)}</strong><small>ميزانية، عرض، أو سعر</small></span></button></div>`;
  return `<div class="sug-group" role="group" aria-label="أقسام">${catHtml}</div>${svcHtml || prodHtml ? `<div class="sug-group" role="group" aria-label="خدمات ومنتجات">${svcHtml}${prodHtml}</div>` : ""}`;
}

let suggestTimer = null;

// A skeleton is a promise that something is coming. If the read never lands, the promise has to expire:
// after this long the section shows what it already has and offers a retry, instead of shimmering forever.
const SECTOR_SKELETON_CAP_MS = 12000;
let sectorWaitSince = 0;
let sectorWaitTimer = 0;
let sectorSkeletonCapped = false;
function updateSuggestions(target) {
  const isHome = target.matches?.('[data-form="home-search"] input[name="q"]');
  const isStore = target.matches?.("[data-store-q]");
  const isSector = target.matches?.("[data-search]");
  if (!isHome && !isStore && !isSector) return;
  const scope = isHome
    ? target.closest(".hm-hero") || target.closest("section") || document
    : isStore ? target.closest(".store-search") : target.closest("section");
  const box = scope && scope.querySelector("[data-suggest]");
  if (!box) return;
  clearTimeout(suggestTimer);
  const value = target.value;
  // Products arrive lazily; a suggestion list is worth one load, not a dead box.
  const draw = () => {
    const html = searchSuggestionsHtml(target.value);
    box.innerHTML = html;
    box.hidden = !html;
  };
  if (!state.products && value.trim().length >= 2 && !state.productsLoading) {
    state.productsLoading = true;
    ensureProducts().then(draw).catch(() => {}).finally(() => { state.productsLoading = false; });
  }
  suggestTimer = setTimeout(() => {
    const html = searchSuggestionsHtml(value);
    box.innerHTML = html;
    box.hidden = !html;
    // A query that suggests nothing is the one worth remembering: it becomes the synonym list.
    if (!html && value.trim().length >= 3) {
      dataApi.logSearch({ q: value.trim(), scope: isStore ? "store" : "services", results: 0 });
    }
  }, 140);
}

function serviceCards(onlySector = null) {
  if (!state.catalogLoaded) {
    if (sectorSkeletonCapped) {
      return '<div class="empty-state" role="alert"><strong>الخدمات لسه بتوصل</strong><p>النت بطيء دلوقتي. جرّب تحديث الصفحة بعد شوية.</p><button class="btn btn-primary" type="button" data-action="reload">حدّث الصفحة</button></div>';
    }
    return '<div class="skeleton-list" role="status" aria-label="بنجهّز الخدمات"><div class="skeleton-card"></div><div class="skeleton-card"></div><div class="skeleton-card"></div></div>';
  }

  const search = state.search.trim();
  // A service is waiting when the database says no approved, active, non-test provider can take it, or
  // when it has not been published yet. Without service_supply() on the backend the publish flag is the
  // only signal the app has, which is why that fallback stays.
  const supply = state.serviceSupply instanceof Map ? state.serviceSupply : null;
  const waiting = (item) => (supply ? supply.get(Number(item.id)) !== true || item.public_orderable !== true : item.public_orderable !== true);
  // Only services a customer can actually get are offered as cards; the rest are named once, below.
  const pool = filterOrderableServices(state.services)
    .filter((item) => !onlySector || item.sector === onlySector)
    .filter((item) => !waiting(item));
  const serviceFields = (item) => [item.name, sectorLabel(item.sector), item.keywords || [], synonymsFor(item.sector)];
  let filtered = pool;
  let nearest = false;
  if (search) {
    const ranked = rankItems(search, pool, serviceFields, { limit: 60, fuzzy: false });
    if (ranked.length) {
      filtered = ranked.map((entry) => entry.item);
    } else {
      const near = rankItems(search, pool, serviceFields, { limit: 6, fuzzy: true });
      filtered = near.map((entry) => entry.item);
      nearest = filtered.length > 0;
    }
  }

  if (state.loadError) {
    return `<div class="empty-state"><strong>مش قادرين نحمّل الخدمات</strong><p>${escapeHTML(state.loadError)}</p><button class="btn btn-outline" data-action="reload">جرّب تاني</button></div>`;
  }

  // Active services nobody can deliver yet used to vanish without a word; now they are named once,
  // where the list would have been.
  const pendingNames = (state.serviceAll || [])
    .filter((item) => item && item.active !== false && canRequestService(item) && (!onlySector || item.sector === onlySector) && waiting(item))
    .map((item) => item.name)
    .filter(Boolean);
  const pendingNote = pendingNames.length ? openServicesPanel(pendingNames) : "";

  if (!filtered.length) {
    const sectionName = onlySector ? sectorLabel(onlySector) : "";
    if (search) {
      // A section's own announced services answer the search even when nobody can deliver them yet, and
      // the «قريبًا» card stays under the answer instead of disappearing (Ahmed, 8 Dec).
      const announced = pendingNames.length
        ? rankItems(search, pendingNames, (name) => [name], { limit: 6, fuzzy: true }).map((entry) => entry.item)
        : [];
      const lead = announced.length
        ? `<p class="nearest-note" role="status">${sectionName ? `الخدمة دي معلنة في ${escapeHTML(sectionName)}` : "الخدمة دي معلنة عندنا"} ولسه بتتجهّز:</p>`
        : `<div class="empty-state"><strong>مفيش حاجة بالاسم ده</strong><p>${sectionName ? `مفيش خدمة مطابقة في ${escapeHTML(sectionName)}.` : ""} جرّب كلمة تانية، أو اختار قسم من الأقسام:</p></div>`;
      const soonCard = announced.length ? openServicesPanel(announced) : pendingNote;
      const chips = suggestionChips();
      return `${lead}${soonCard}${chips ? `<div class="grp-bar grp-bar-flat">${chips}</div>` : ""}<button class="btn btn-outline" data-action="clear-search">امسح البحث</button>`;
    }
    // Nothing here yet: one deliberate line where the list would have been, never an error state.
    return pendingNote || emptySectorPanel({ code: onlySector || "" });
  }
  const nearestNote = nearest ? '<p class="nearest-note" role="status">مفيش حاجة مطابقة بالظبط. دي أقرب حاجة عندنا:</p>' : "";

  return nearestNote + filtered.map((item) => {
    const canOrder = canRequestService(item);
    const iconBySector = sectorIconSvg(item.sector);
    const action = canOrder ? "request-service" : (item.sector === "clinic" ? "clinic-info" : "coming-soon");
    const buttonText = canOrder ? "اطلب الخدمة" : (item.sector === "clinic" ? "الحجز قيد التجهيز" : "قريبًا");
    const price = formatEGP(item.price_egp);

    return `
      <article class="service-card" data-theme="${escapeHTML(item.sector)}" data-sector-card="${escapeHTML(item.sector)}">
        <div class="service-icon">${iconBySector}</div>
        <div class="service-content">
          <span class="eyebrow">${escapeHTML(sectorLabel(item.sector))}</span>
          <h3>${escapeHTML(item.name)}</h3>
          <div class="service-bottom">
            <strong class="price">${escapeHTML(price)}</strong>
            <button class="btn ${canOrder ? "btn-primary" : "btn-muted"} btn-small"
              data-action="${action}" data-item-id="${Number(item.id)}" ${canOrder ? "" : "aria-disabled=\"true\""}>
              ${buttonText}
            </button>
          </div>
        </div>
      </article>
    `;
  }).join("") + pendingNote;
}

// Variant B of the home screen (for the owner to compare). Original drawings, no outside images.
const HOME_B = (() => { try { const q = new URLSearchParams(location.search).get("home"); if (q) sessionStorage.setItem("wasla.home", q); return sessionStorage.getItem("wasla.home") !== "a"; } catch { return true; } })();
const SEC_ART = Object.freeze({
  clinic: '<svg viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="40" fill="#fff" fill-opacity=".16"/><rect x="38" y="20" width="20" height="56" rx="6" fill="#fff"/><rect x="20" y="38" width="56" height="20" rx="6" fill="#fff"/><circle cx="48" cy="48" r="7" fill="currentColor"/></svg>',
  nursing: '<svg viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="40" fill="#fff" fill-opacity=".16"/><path d="M18 50 48 24l30 26v26H18z" fill="#fff"/><path d="M48 70c-9-6-14-10-14-16a8 8 0 0 1 14-5 8 8 0 0 1 14 5c0 6-5 10-14 16z" fill="currentColor"/></svg>',
  food: '<svg viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="40" fill="#fff" fill-opacity=".16"/><path d="M18 50h60a30 26 0 0 1-60 0z" fill="#fff"/><path d="M36 42c-5-6 5-9 0-15M50 42c-5-6 5-9 0-15M64 42c-5-6 5-9 0-15" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/></svg>',
  market: '<svg viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="40" fill="#fff" fill-opacity=".16"/><path d="M22 38h52l-6 34H28z" fill="#fff"/><path d="M34 38c0-14 6-20 14-20s14 6 14 20" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/><circle cx="40" cy="54" r="4" fill="currentColor"/><circle cx="56" cy="54" r="4" fill="currentColor"/></svg>',
  maintenance: '<svg viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="40" fill="#fff" fill-opacity=".16"/><path d="M62 18a18 18 0 0 0-17 24L20 67a7 7 0 0 0 10 10l25-25a18 18 0 0 0 24-17l-12 12-10-4-4-10z" fill="#fff"/></svg>',
  education: '<svg viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="40" fill="#fff" fill-opacity=".16"/><path d="M48 22 14 40l34 18 34-18z" fill="#fff"/><path d="M28 52v14c10 8 30 8 40 0V52L48 62z" fill="#fff" fill-opacity=".85"/><rect x="78" y="40" width="4" height="22" rx="2" fill="#fff"/></svg>',
  car: '<svg viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="40" fill="#fff" fill-opacity=".16"/><path d="M16 58V50l8-16h48l8 16v8z" fill="#fff"/><rect x="28" y="38" width="40" height="11" rx="3" fill="currentColor" fill-opacity=".35"/><circle cx="32" cy="60" r="8" fill="#fff" stroke="currentColor" stroke-width="4"/><circle cx="64" cy="60" r="8" fill="#fff" stroke="currentColor" stroke-width="4"/></svg>',
  delivery: '<svg viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="40" fill="#fff" fill-opacity=".16"/><rect x="26" y="30" width="34" height="30" rx="4" fill="#fff"/><path d="M60 40h12l8 10v10H60z" fill="#fff" fill-opacity=".9"/><circle cx="36" cy="64" r="7" fill="#fff" stroke="currentColor" stroke-width="4"/><circle cx="68" cy="64" r="7" fill="#fff" stroke="currentColor" stroke-width="4"/></svg>'
});

// A sector tile shows its photo when one ships with the build, otherwise its inline icon.
function sectorArt(code, photoClass, photoOverride = "") {
  const photo = photoOverride || sectorPhoto(code);
  if (!photo) return icon(sectorIconSvg(code));
  return `<img class="${photoClass}" src="${escapeHTML(photo)}" alt="" loading="lazy" decoding="async">`;
}

function sectorCardsB() {
  return SECTORS.map((sector) => {
    return `<button class="secb ${WIDE_SECTORS.has(sector.code) ? "secb-wide" : ""}" data-theme="${sector.code}" data-action="sector" data-sector="${sector.code}">
      <span class="secb-art">${sectorArt(sector.code, "secb-photo")}</span>
      <span class="secb-txt"><strong>${escapeHTML(sector.title)}</strong><small>${escapeHTML(SECTOR_BLURB[sector.code] || sector.description)}</small></span>
    </button>`;
  }).join("");
}

const ACTIVE_ORDER_STATUSES = Object.freeze(["new", "quoted", "confirmed", "in_progress", "pending", "accepted", "preparing", "assigned", "picked_up"]);
const ACTIVE_ORDER_PHRASE = Object.freeze({
  new: "وصل، مستني التأكيد",
  quoted: "وصلك عرض سعر، راجعه",
  accepted: "اتأكد وجارٍ التجهيز",
  confirmed: "اتأكد وجارٍ التجهيز",
  pending: "قيد المراجعة",
  in_progress: "بيتنفّذ",
  preparing: "بيتجهز",
  assigned: "المندوب في الطريق",
  picked_up: "مع المندوب"
});
const GRID_SVG = SVGH('<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>');
const GIFT_SVG = SVGH('<rect x="3.5" y="9" width="17" height="11" rx="2"/><path d="M2.5 9h19M12 9v11"/><path d="M12 9c-4 0-5.5-1.5-5.5-3.2C6.5 4.4 8 3.5 9.4 4.2 11 5 12 9 12 9zM12 9c4 0 5.5-1.5 5.5-3.2 0-1.4-1.5-2.3-2.9-1.6C13 5 12 9 12 9z"/>');
const PIN_SVG = SVGH('<path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 0 0-13 0c0 5.4 6.5 11 6.5 11z"/><circle cx="12" cy="10" r="2.4"/>');
const SEARCH_SVG = SVGH('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>');

function cairoHour() {
  try { return Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Africa/Cairo" }).format(new Date())); }
  catch { return new Date().getHours(); }
}
function homeGreeting() {
  return cairoHour() < 12 ? "صباح الخير" : "مساء الخير";
}
function homeFirstName() {
  const raw = String(state.profile?.full_name || "").trim();
  if (!raw) return "";
  const first = raw.split(/\s+/)[0].replace(/[.,،]/g, "");
  return /^(أ|م|د|eng|mr|mrs|dr)$/i.test(first) ? (raw.split(/\s+/)[1] || "") : first;
}
function homeShortDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  try { return new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "short" }).format(date); } catch { return ""; }
}
function homeActiveOrder() {
  if (!state.user?.id || !isCustomerLike()) return null;
  return (state.myOrders || []).filter((order) => order && ACTIVE_ORDER_STATUSES.includes(order.status))[0] || null;
}
function homeActiveBar() {
  const order = homeActiveOrder();
  if (!order) return "";
  const prep = String(order.notes || "").match(/وقت التجهيز:\s*(\d+)\s*دقيقة/);
  const eta = prep ? ` · متوقع ${prep[1]} دقيقة` : "";
  const noun = order.sector === "clinic" ? "حجزك" : "طلبك";
  const phrase = ACTIVE_ORDER_PHRASE[order.status] || "بيتنفّذ";
  const line = `${noun} ${phrase}`;
  return `<section class="hm-live" aria-label="طلب جاري">
      <div class="hm-live-txt"><strong>${escapeHTML(line)}${escapeHTML(eta)}</strong><small>${escapeHTML(order.ref || "")} · ${escapeHTML(statusLabel(order.status))}</small></div>
      <button type="button" class="hm-live-btn" data-action="home-track" data-order-id="${escapeHTML(String(order.id))}">تتبع</button>
    </section>`;
}
function homeSectorGrid() {
  // Fixed list: a sector with nothing available today still belongs in the grid, in its own place.
  return `<div class="hm-grid">${homeSectorTiles().map((sector) => `<button type="button" class="hm-tile" data-theme="${escapeHTML(sector.code)}" data-action="sector" data-sector="${escapeHTML(sector.code)}"><span class="hm-ico">${sectorArt(sector.code, "hm-photo")}</span><strong>${escapeHTML(sector.title)}</strong>${sectorComingSoon(sector.code) ? '<small class="hm-soon">قريبًا</small>' : ""}</button>`).join("")}</div>`;
}
// A patient's own follow-ups: the day the clinic set, so he does not have to remember it himself.
function homeFollowUps() {
  const rows = state.myFollowups || [];
  if (!state.user?.id || !rows.length) return "";
  const next = rows[0];
  const day = formatDayMonth(next.due_on);
  return `<section class="hm-sec" id="my-followups">
      <h2 class="hm-h">مواعيد المتابعة</h2>
      <div class="hm-reorder">
        <div class="hm-re-body"><strong>${escapeHTML(day || "")}${next.clinic ? " · " + escapeHTML(next.clinic) : ""}</strong><small>${escapeHTML(next.note || (next.doctor ? next.doctor : ""))}</small><small>${rows.length > 1 ? `وعندك ${rows.length - 1} متابعة كمان` : "المتابعة مش بتحجز ميعاد — بتقدر تحجز كشف عادي في أي وقت"}</small></div>
      </div>
    </section>`;
}

function homeLastOrder() {
  if (!state.user?.id || !isCustomerLike()) return "";
  const orders = (state.myOrders || [])
    .filter((order) => order && order.product_id != null && order.status !== "cancelled")
    .slice()
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  const order = orders[0];
  if (!order) return "";
  const product = (state.products || []).find((entry) => String(entry.id) === String(order.product_id));
  const weight = String(order.notes || "").match(/الوزن: ([^·|]+?)(?: ·| \||$)/);
  const name = product?.name || "منتج";
  const qty = weight ? weight[1].trim() : `${Number(order.quantity) || 1}×`;
  const store = state.merchantNames?.[order.provider_id] || sectorLabel(order.sector);
  return `<section class="hm-sec">
      <h2 class="hm-h">اطلب تاني بسرعة <span>· آخر طلباتك</span></h2>
      <div class="hm-reorder">
        <div class="hm-re-body"><strong>${escapeHTML(name)} ${escapeHTML(qty)}</strong><small>${escapeHTML(store)}</small><small>${escapeHTML(homeShortDate(order.created_at))} · ${escapeHTML(formatEGP(order.price_egp))}</small></div>
        <button type="button" class="hm-re-btn" data-action="reorder" data-id="${escapeHTML(String(order.id))}">اطلبهم تاني</button>
      </div>
    </section>`;
}
function homeOfferBanner() { // kept for when offers have a screen to open
  const offers = (state.offers || []).map((offer) => ({ id: offer.id, sector: offer.sector, text: stripPictographs(offer.text) })).filter((offer) => offer.text);
  const pick = offers.find((offer) => /توصيل|شحن|مجان/.test(offer.text)) || offers[0] || null;
  const text = pick ? pick.text : "الدفع عند الاستلام، ورسوم التوصيل نقدًا للمندوب.";
  const sub = pick ? "عرض من وصلة" : "كل خدمات يومك، من مكان واحد.";
  const inner = `<span class="hm-off-ico" aria-hidden="true">${GIFT_SVG}</span><span class="hm-off-txt"><strong>${escapeHTML(text)}</strong><small>${escapeHTML(sub)}</small></span>`;
  return `<div class="hm-offer">${inner}</div>`;
}

function pickedForYou() {
  const products = Array.isArray(state.products) ? state.products : [];
  if (!products.length) return "";
  const byId = new Map(products.map((p) => [String(p.id), p]));
  const seen = readViewHistory().map((id) => byId.get(id)).filter((p) => p && Number(p.stock) > 0);
  const inStock = products.filter((p) => Number(p.stock) > 0);
  // Opened products lead the row; a first visit or a short history is topped up so the strip never
  // shrinks to one card. An empty catalogue hides the row instead of showing an empty shelf.
  const rest = inStock.filter((p) => !seen.some((q) => String(q.id) === String(p.id)));
  const items = seen.concat(rest).slice(0, 6);
  if (!items.length) return "";
  return `
    <section class="hm-sec hm-picked" id="picked">
      <h2 class="hm-h">اخترنا لك</h2>
      <div class="picked-strip" role="list">
        ${items.map((p) => productCard(p, p.category || "market", p.category || "market", { hideSeller: true })).join("")}
      </div>
    </section>`;
}


// Three real shelves. «وصل جديد» orders by the moment a product was actually added; the two sales
// shelves read the orders the app already stores. A shelf with nothing real yet stays on the page and
// says «قريبًا» inside it, so the home page never shows an invented number.
function homeShelf(title, sub, body) {
  return `<section class="hm-sec hm-picked hm-shelf">
      <h2 class="hm-h">${escapeHTML(title)}${sub ? ` <span>· ${escapeHTML(sub)}</span>` : ""}</h2>
      ${body}
    </section>`;
}
function homeShelfSoon(text) {
  return `<div class="hm-shelf-soon"><strong>قريبًا</strong><small>${escapeHTML(text)}</small></div>`;
}
function homeShelfStrip(items) {
  return `<div class="picked-strip" role="list">${items.map((p) => productCard(p, p.category || "market", p.category || "market", { hideSeller: true })).join("")}</div>`;
}
function homeArrivals() {
  const list = (Array.isArray(state.products) ? state.products : [])
    .filter((p) => p && Number(p.stock) > 0)
    .slice()
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")) || Number(b.id) - Number(a.id))
    .slice(0, 6);
  return homeShelf("وصل جديد", "آخر اللي وصل",
    list.length ? homeShelfStrip(list) : homeShelfSoon("أول ما يوصل منتج جديد من أي متجر، هتلاقيه هنا."));
}
function homeTopList(kind) {
  const rows = state.homeTop && Array.isArray(state.homeTop[kind]) ? state.homeTop[kind] : [];
  const byId = new Map((Array.isArray(state.products) ? state.products : []).map((p) => [String(p.id), p]));
  return rows.map((row) => byId.get(String(row.product_id))).filter((p) => p && Number(p.stock) > 0).slice(0, 6);
}
function homeTopShelf(kind) {
  const list = homeTopList(kind);
  let body;
  if (!list.length) {
    body = homeShelfSoon("لسه مفيش مبيعات حقيقية. أول ما تبقى فيه طلبات، القسم ده بيتعبّى لوحده.");
  } else if (kind === "most") {
    // «الأكثر طلبًا» counts different customers, «الأكثر مبيعًا» counts units. While the catalogue is small
    // both can name the same products, and two identical rows side by side read like a bug: the section
    // keeps its place and waits, and fills itself the moment the two lists part ways.
    const same = homeTopList("best").map((p) => String(p.id)).join(",") === list.map((p) => String(p.id)).join(",");
    body = same ? homeShelfSoon("هنا هتلاقي الأصناف اللي الناس بترجع تطلبها.") : homeShelfStrip(list);
  } else {
    body = homeShelfStrip(list);
  }
  return kind === "best" ? homeShelf("الأكثر مبيعًا", "آخر ٩٠ يوم", body) : homeShelf("الأكثر طلبًا", "آخر ٩٠ يوم", body);
}

function homeViewB() {
  const canSeeOrders = seesCustomerUi();
  // «اطلب أي حاجة» is the one door on this page that works today: with no catalogue and no approved
  // provider yet, every shelf below is waiting to fill. So the ask is the hero itself — title, promise
  // and primary button — and the card that used to say the same thing further down the page is gone
  // rather than repeated.
  return `
    ${homeActiveBar()}
    <section class="hm-hero">
      <span class="hm-eyebrow">محتاج إيه النهاردة؟</span>
      <h1 class="hm-title">اطلب أي حاجة في شبين</h1>
      <p class="hm-sub">اكتب أو ابعت صورة أو فويس نوت لأي حاجة محتاجها، حتى من محل مش على وصلة. فريقنا بيرجعلك بالسعر والتوصيل قبل ما ننفذ.</p>
      <div class="hm-ctas hm-ctas-ask${canSeeOrders ? "" : " is-single"}">
        <button type="button" class="hm-cta hm-cta-primary" data-action="open-custom-request">اطلب أي حاجة</button>
        <button type="button" class="hm-cta hm-cta-secondary" data-action="home-sectors" href="#sectors">شوف الخدمات</button>
        ${canSeeOrders ? '<button type="button" class="hm-cta hm-cta-secondary" data-action="orders">طلباتي</button>' : ""}
      </div>
      <form class="hm-search hm-search-sm" data-form="home-search" role="search" aria-autocomplete="list">
        <input type="search" name="q" placeholder="ابحث عن خدمة أو منتج" aria-label="ابحث عن منتج أو قسم" maxlength="60" autocomplete="off" aria-controls="home-suggest">
        <button type="submit" aria-label="بحث">${SEARCH_SVG}</button>
      </form>
      <div class="search-suggest" id="home-suggest" data-suggest role="listbox" aria-label="اقتراحات البحث" hidden></div>
    </section>
    ${offerTicker()}
    ${CART_CATEGORIES.map((category) => cartBar(category)).join("")}
    ${pickedForYou()}
    ${homeArrivals()}
    ${homeTopShelf("best")}
    ${homeTopShelf("most")}
    <section class="hm-sec" id="sectors">
      <h2 class="hm-h">الأقسام</h2>
      ${homeSectorGrid()}
    </section>
    ${homeFollowUps()}
    ${homeLastOrder()}
  `;
}

function homeView() {
  if (HOME_B) return homeViewB();

  return `
    <section class="home-hero">
      <p class="home-kicker">شبين القناطر</p>
      <h1>كل خدمات مدينتك،<br>في مكان واحد.</h1>
      <p class="home-sub">دكاترة ومدرسين وفنيين وماركت وأكل. اطلب من موبايلك وادفع عند الاستلام.</p>
      <div class="home-actions">
        <a class="btn btn-light" href="#sectors">استكشف الأقسام</a>
        ${seesCustomerUi() ? '<button class="btn btn-ghost" data-action="orders">طلباتي</button>' : ""}
      </div>
    </section>


    ${pickedForYou()}
    <section class="section-block" id="sectors">
      <h2 class="sec-title">الأقسام</h2>
      <div class="sec-grid">${sectorCards()}</div>
    </section>

    <section class="promises">
      <div><strong>الدفع عند الاستلام</strong><span>مفيش دفع أونلاين دلوقتي.</span></div>
      <div><strong>تابع طلبك</strong><span>حالة الطلب بتظهر لك خطوة بخطوة.</span></div>
      <div><strong>خصوصيتك محفوظة</strong><span>موقعك ورقمك بيوصلوا لمقدم الخدمة المسند للطلب بس.</span></div>
    </section>
  `;
}

// A section page shows only that section's content (Telegram 20474355: tapping a section opens its own page, no scrolling down the home page).
function sectorPanels(code) {
  switch (code) {
    case "clinic": return clinicSection() + labPriceSection() + labRequestsSection() + healthTimelineSection() + prescriptionSection() + myRxSection() + medicalNotesSection() + storePanel("supplies", "الصحة", "مستلزمات طبية", "كمامات وشاش وأجهزة قياس منزلية.");
    case "nursing": return nursingSection();
    case "food": return storePanel("food", "المطاعم", "اطلب وجبة", "وجبات من مطاعم شبين القناطر.");
    case "market": return storePanel("market", "الماركت", "سوبر ماركت", "بقالة وفاكهة وخضار.", true, "market");
    case "shop": return storePanel("market", "تسوق", "تسوق", "أدوات منزلية وملابس ومنوعات.", true, "shop");
    case "education": return educationSection() + courseCatalogueSection();
    case "delivery": return deliverySection();
    default: return "";
  }
}

function notFoundView() {
  return `<section class="page-panel store-panel" id="not-found-page"><div class="empty-state"><strong>الرابط ده مش موجود</strong><p>اتأكد من اللينك، أو ارجع للرئيسية واختار القسم اللي محتاجه.</p><button class="btn btn-primary" type="button" data-action="home">الرئيسية</button></div></section>`;
}

// A section whose data has not settled yet is loading, not empty. Only a settled, successful read may
// turn into «مفيش … لسه», because that sentence is a fact the customer will act on.
function sectorDataSettled(code) {
  if (code !== "nursing") return true;
  return Array.isArray(state.nursingItems) && (Array.isArray(state.nursingProviders) || Boolean(state.nursingProvidersError));
}

function sectorView() {
  const sector = SECTORS.find((entry) => entry.code === state.activeSector);
  if (!sector) return notFoundView();
  // The skeleton is bounded. A read that never lands must not leave three cards shimmering for ever:
  // at the cap the section renders whatever it has, with a retry, which is a fact the customer can act on.
  const waiting = Boolean(state.sectorLoading) || !sectorDataSettled(sector.code);
  if (waiting && !sectorWaitSince) {
    sectorWaitSince = Date.now();
    sectorWaitTimer = setTimeout(() => { if (state.sectorLoading) render(); }, SECTOR_SKELETON_CAP_MS + 50);
  } else if (!waiting) {
    sectorWaitSince = 0;
    if (sectorWaitTimer) { clearTimeout(sectorWaitTimer); sectorWaitTimer = 0; }
  }
  sectorSkeletonCapped = Boolean(waiting && sectorWaitSince && (Date.now() - sectorWaitSince >= SECTOR_SKELETON_CAP_MS));
  const stillWaiting = waiting && !sectorSkeletonCapped;
  const comingSoon = sectorComingSoon(sector.code);
  const body = comingSoon ? soonSectorBody(sector) : sector.mode === "order"
    ? `<label class="search-box"><span aria-hidden="true">⌕</span><input data-search type="search" value="${escapeHTML(state.search)}" placeholder="ابحث عن خدمة..." autocomplete="off"></label><div class="search-suggest" data-suggest role="listbox" aria-label="اقتراحات البحث" hidden></div><div class="service-grid">${serviceCards(sector.code)}</div>`
    : (stillWaiting ? '<div class="skeleton-list" role="status" aria-label="بنجهّز المحتوى"><div class="skeleton-card"></div><div class="skeleton-card"></div><div class="skeleton-card"></div></div>' : sectorPanels(sector.code).trim()) || (stillWaiting ? '' : state.sectorError ? `<div class="empty-state" role="alert"><strong>مش قادرين نحمّل القسم</strong><p>الاتصال ضعيف أو مقطوع. اتأكد من النت وجرّب تاني.</p><button class="btn btn-primary" type="button" data-action="sector" data-sector="${escapeHTML(sector.code)}">جرّب تاني</button></div>` : emptySectorPanel(sector));
  const offerBanner = state.activeOffer && state.activeOffer.sector === sector.code
    ? `<div class="sector-offer" role="note"><span class="eyebrow">عرض</span><strong>${escapeHTML(stripPictographs(state.activeOffer.text))}</strong></div>`
    : "";
  const trust = {
    maintenance: ["فنيين لبيتك", "السعر بعد الكشف", "الدفع عند الاستلام"],
    car: ["خدمات لعربيتك", "السعر قبل التنفيذ", "الدفع عند الاستلام"],
    nursing: ["ممرض معتمد", "رعاية في البيت", "بياناتك الصحية محمية"],
    delivery: ["مندوب وصلة", "تتبع الطلب", "الدفع عند الاستلام"],
    market: ["بقالة وخضار", "الدفع عند الاستلام", "توصيل لبابك"],
    shop: ["أدوات ومنوعات", "الدفع عند الاستلام", "توصيل لبابك"],
    food: ["أكل ومطاعم", "الدفع عند الاستلام", "توصيل لبابك"],
    clinic: CLINIC_DIRECTORY_ONLY ? ["دليل الصحة", "اتصل بالمنشأة", "بياناتك محمية"] : ["كشف ومتابعة", "حجز بموعد", "بياناتك محمية"],
    education: ["مدرسين قريبين", "حصص أونلاين وحضوري", "الدفع للمدرس"]
  }[sector.code];
  // The cover follows the shopper: inside فاكهة it shows fruit, inside the ألبان shelf it shows dairy.
  const storeDef = STORE_SECTORS[sector.code];
  const activeGroup = storeDef ? storeGroup(sector.code, state.storeGroup?.[sector.code]) : null;
  const aislePick = storeDef ? String(state.storeSearch?.[sector.code]?.aisle || "") : "";
  const oneAisle = aislePick && !aislePick.includes(",") ? aislePick : "";
  // A one-shelf group (فاكهة, أدوات منزلية) would otherwise read «فاكهة › فاكهة».
  const shelfDiffers = Boolean(oneAisle) && aisleLabel(oneAisle) !== activeGroup?.label;
  const coverPhoto = activeGroup ? sectionPhoto({ sector: sector.code, group: activeGroup.code, aisle: oneAisle }) : "";
  // The headline stays two levels deep: a three-level line wraps over the cover photo at 390px.
  // The shelf keeps its own cover and names itself on the line below.
  const heroTitle = activeGroup ? `${sector.title} › ${activeGroup.label}` : sector.title;
  const heroBlurb = activeGroup ? (shelfDiffers ? `رف ${aisleLabel(oneAisle)}` : (activeGroup.sub || `قسم ${activeGroup.label}`)) : (SECTOR_BLURB[sector.code] || sector.description);
  // The cover is a wide photo across the whole card, with the title sitting on a dark veil under it,
  // not a small square on the corner (Ahmed, 70092900: «صورة بالعرض… وتكون احترافية»).
  const heroPhoto = coverPhoto || sectorPhoto(sector.code);
  const hero = HOME_B && trust ? `<div class="sh ${heroPhoto ? "has-cover" : ""}" data-theme="${escapeHTML(sector.code)}">
      ${heroPhoto ? `<img class="sh-cover" src="${escapeHTML(heroPhoto)}" alt="" decoding="async">` : `<span class="secb-art">${SEC_ART[sector.code] || ""}</span>`}
      <span class="sh-veil" aria-hidden="true"></span>
      <button class="sh-back" data-action="home">› كل الأقسام</button>
      <div class="sh-body"><h1>${escapeHTML(heroTitle)}</h1><p>${escapeHTML(heroBlurb)}</p><div class="sh-chips">${trust.map((t) => `<span>${escapeHTML(t)}</span>`).join("")}</div></div>
    </div>` : "";
  return `
    <section class="sector-page ${hero ? "has-sh" : ""}" id="sector-${escapeHTML(sector.code)}" data-sector-page="${escapeHTML(sector.code)}">
      ${hero}
      <div class="sector-back">
        <button class="back-link" data-action="home">› كل الأقسام</button>
        ${hero ? "" : `<h1 class="sr-only">${escapeHTML(sector.title)}</h1>`}
      </div>
      ${offerBanner}
    </section>
    ${body}
  `;
}

const TRACK_STEPS = [
  { label: "استلمنا طلبك", statuses: ["new"] },
  { label: "التاجر بيجهّز الأصناف", statuses: ["confirmed", "accepted", "preparing"] },
  { label: "المندوب في الطريق", statuses: ["assigned", "picked_up", "in_progress"] },
  { label: "وصل لحد عندك", statuses: ["delivered", "done"] }
];

function trackStepIndex(status, hasCourier = false) {
  if (hasCourier && !["delivered", "done", "cancelled"].includes(status)) return 2;
  const index = TRACK_STEPS.findIndex((step) => step.statuses.includes(status));
  return index < 0 ? 0 : index;
}

function storeTrackCard(order, tracking, events) {
  const courierName = String(tracking.courier_name || "").trim();
  const courierPhone = String(tracking.courier_phone || "").replace(/[^0-9+]/g, "");
  const current = trackStepIndex(tracking.status, Boolean(courierName));
  const stamp = (statuses) => {
    const hit = events.find((entry) => statuses.includes(entry.status));
    return hit ? shortWhen(hit.at) : "";
  };
  const steps = TRACK_STEPS.map((step, index) => {
    const when = stamp(step.statuses);
    const cls = index < current ? "is-done" : index === current ? "is-now" : "";
    return `<li class="${cls}"><span class="tl-dot" aria-hidden="true"></span><div><strong>${escapeHTML(step.label)}</strong>${when ? `<small>${escapeHTML(when)}</small>` : ""}</div></li>`;
  }).join("");
  const total = Number(order.price_egp);
  const hasTotal = Number.isFinite(total) && total > 0;
  const courierLine = courierName ? "مندوب التوصيل · في الطريق إليك" : "هيتحدد قبل التحرك";
  const courierCard = courierName
    ? `<div class="track-courier"><div class="tc-body"><strong>${escapeHTML(courierName)}</strong><small>${escapeHTML(courierLine)}</small></div>${courierPhone ? `<a class="tc-call" href="tel:${escapeHTML(courierPhone)}">اتصال</a>` : ""}</div>`
    : `<div class="track-courier"><div class="tc-body"><strong>المندوب</strong><small>${escapeHTML(courierLine)}</small></div></div>`;
  return `
    <div class="track-card"><ol class="track-steps">${steps}</ol></div>
    ${courierCard}
    <div class="track-sum">
      <div class="ts-row"><span>الطلب</span><strong>${escapeHTML(orderItemName(order))}</strong></div>
      <div class="ts-row"><span>الدفع</span><strong>عند الاستلام</strong></div>
      ${hasTotal ? `<div class="ts-row is-total"><span>الإجمالي</span><strong>${escapeHTML(formatEGP(total))}</strong></div>` : ""}
    </div>
    <p class="track-note">هنقولك أول ما يتحرك، مش هنزعجك كل دقيقة.</p>`;
}

// One read of an order's tracking plus, for a clinic visit, the live place in today's queue.
async function loadOrderTracking(orderId) {
  const tracking = await dataApi.getMyOrderTracking(orderId);
  if (tracking && tracking.sector === "clinic" && tracking.scheduled_at) {
    try {
      const q = await dataApi.clinicQueue(orderId);
      if (q) {
        tracking.queue_position = q.queue_position;
        tracking.ahead_count = q.ahead_count;
        tracking.queue_total = q.total_count;
        tracking.queue_arrived = Boolean(q.arrived);
      }
    } catch { /* the queue line simply stays hidden */ }
  }
  return tracking;
}

// The queue moves while the patient is looking at it, so the panel refreshes itself every half minute.
let queuePollTimer = null;
function stopQueuePolling() {
  if (queuePollTimer) { clearInterval(queuePollTimer); queuePollTimer = null; }
}
function startQueuePolling(orderId) {
  stopQueuePolling();
  queuePollTimer = setInterval(async () => {
    if (state.view !== "orders" || state.trackingOrderId !== orderId) { stopQueuePolling(); return; }
    try {
      const fresh = await loadOrderTracking(orderId);
      if (state.trackingOrderId === orderId && fresh) { state.orderTracking = fresh; render(); }
    } catch { /* a failed poll keeps the last known number on screen */ }
  }, 30000);
}

function orderTrackingPanel(order) {
  if (state.trackingOrderId !== order.id) return "";
  if (state.trackingLoadingId === order.id) {
    return '<div class="order-tracking-panel" role="status" aria-label="بنجهّز سجل الطلب"><div class="sk-line"></div><div class="sk-line short"></div></div>';
  }
  const tracking = state.orderTracking;
  if (!tracking) {
    return '<div class="order-tracking-panel">مش قادرين نحمّل تفاصيل المتابعة. جرّب تاني.</div>';
  }
  const events = Array.isArray(tracking.events) ? tracking.events : [];
  // A clinic visit is a queue of people standing there, so the patient has two states: he is in the
  // line with a number, or he is expected and the secretary has not seen him yet.
  const isClinicToday = tracking.sector === "clinic" && tracking.scheduled_at && cairoDateOf(tracking.scheduled_at) === cairoDay(0);
  const queue = tracking.sector !== "clinic" || !tracking.scheduled_at
    ? ""
    : tracking.queue_arrived && Number.isFinite(Number(tracking.queue_position))
      ? `<p class="tracking-queue">ترتيبك في الدور: ${Number(tracking.queue_position)} · أمامك ${Number(tracking.ahead_count) || 0}</p>`
      : isClinicToday && tracking.status !== "done" && tracking.status !== "cancelled"
        ? `<div class="tracking-arrive"><p>لسه مسجلناش وصولك. لما توصل العيادة اضغط الزرار وهتدخل الطابور.</p>
            <button class="btn btn-primary btn-small" type="button" data-action="pat-arrive" data-order-id="${escapeHTML(order.id)}" ${CONFIG.isPublicPreview ? "disabled" : ""}>أنا وصلت العيادة</button></div>`
        : "";

  // An appointment the patient cannot make is better given back than lost. Only before it starts.
  const canGiveBack = tracking.sector === "clinic" && tracking.scheduled_at
    && ["new", "confirmed"].includes(tracking.status)
    && new Date(tracking.scheduled_at).getTime() > Date.now();
  const giveBack = !canGiveBack ? ""
    : state.cancelAskId === order.id
      ? `<div class="tracking-arrive"><p>متأكد إنك مش هتقدر تيجي؟ الميعاد هيرجع للعيادة ومش هينفع ترجعه.</p>
          <div class="order-card-actions">
            <button class="btn btn-primary btn-small" type="button" data-action="pat-cancel-yes" data-order-id="${escapeHTML(order.id)}" ${CONFIG.isPublicPreview ? "disabled" : ""}>أيوه، مش هقدر أجي</button>
            <button class="btn btn-outline btn-small" type="button" data-action="pat-cancel-no">لأ، هاجي</button>
          </div></div>`
      : `<div class="tracking-arrive"><p>مش هتعرف تيجي؟ بلّغنا بدل ما الميعاد يضيع.</p>
          <button class="btn btn-outline btn-small" type="button" data-action="pat-cancel-ask" data-order-id="${escapeHTML(order.id)}" ${CONFIG.isPublicPreview ? "disabled" : ""}>مش هقدر أجي</button></div>`;
  return `
    <section class="order-tracking-panel" aria-label="تفاصيل متابعة الطلب">
      <div class="track-head"><span class="track-ref" dir="ltr">#${escapeHTML(String(tracking.ref || order.ref || "").replace(/^[A-Za-z]+-/, ""))}</span><span class="status-pill st-${escapeHTML(tracking.status)}"><i></i>${escapeHTML(statusLabel(tracking.status))}</span></div>
      ${tracking.sector === "store" ? storeTrackCard(order, tracking, events) : `<div class="tracking-summary"><strong>الحالة الحالية</strong><span>${escapeHTML(statusLabel(tracking.status))}</span></div>`}
      ${tracking.scheduled_at ? `<p class="tracking-schedule">الموعد: ${escapeHTML(formatDate(tracking.scheduled_at))}</p>` : ""}
      ${queue}
      ${giveBack}
      <strong class="tracking-heading">سجل التحديثات</strong>
      ${events.length
        ? `<ol class="order-tracking-list">${events.map((entry) => `<li><span>${escapeHTML(statusLabel(entry.status))}</span><time>${escapeHTML(formatDate(entry.at))}</time></li>`).join("")}</ol>`
        : '<p class="tracking-empty">لم تُسجل تحديثات إضافية بعد.</p>'}
    </section>
  `;
}

function orderItemName(order) {
  const item = order.item_id == null ? null : state.services.find((service) => String(service.id) === String(order.item_id));
  const itemName = order.item_id == null
    ? null
    : (state.serviceNames instanceof Map ? state.serviceNames.get(String(order.item_id)) : null) || item?.name || null;
  const sector = sectorLabel(order.sector);
  if (order.product_id != null) {
    const product = (state.products || []).find((entry) => String(entry.id) === String(order.product_id));
    const cat = order.product_category || product?.category;
    const label = cat === "food" ? "المطعم" : cat === "supplies" ? "مستلزمات طبية" : sector;
    const wm = String(order.notes || "").match(/الوزن: ([^·|]+?)(?: ·| \||$)/);
    return `${label} · ${product?.name || order.product_name || "منتج"} × ${wm ? wm[1].trim() : (Number(order.quantity) || 1)}`;
  }
  return itemName ? `${sector} · ${itemName}` : sector;
}

const AR_SHORT = new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
function shortWhen(value) { const d = new Date(value); return Number.isNaN(d.getTime()) ? "" : AR_SHORT.format(d); }
function orderDayGroup(value) {
  const d = new Date(value); if (Number.isNaN(d.getTime())) return "أقدم";
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(new Date()) - start(d)) / 86400000);
  return diff <= 0 ? "اليوم" : diff === 1 ? "أمس" : "أقدم";
}
function orderCardsGrouped(items) {
  let last = ""; let out = "";
  for (const o of items) { const g = orderDayGroup(o.created_at); if (g !== last) { last = g; out += `<h3 class="oc-group">${g}</h3>`; } out += orderCard(o); }
  return out;
}

function orderIconKey(order) { if (order.sector !== "store") return order.sector || "market"; return /^المطعم/.test(orderItemName(order)) ? "food" : "market"; }

// In-app dialogs. A native confirm or prompt is blocked by the in-app browsers of Facebook and Instagram,
// and then the button does nothing with no message. These render inside the page instead.
function askDialog({ message, input = false, defaultValue = "", okLabel = "تأكيد", cancelLabel = "رجوع" }) {
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const overlay = document.createElement("div");
    overlay.className = "app-dialog-overlay";
    overlay.innerHTML = `<div class="app-dialog" role="dialog" aria-modal="true" aria-label="${escapeHTML(String(message).slice(0, 80))}">
      <p class="app-dialog-msg"></p>
      ${input ? '<input class="app-dialog-input" type="text" inputmode="decimal" autocomplete="off">' : ""}
      <div class="app-dialog-actions"><button type="button" class="btn btn-primary" data-dlg="ok"></button><button type="button" class="btn btn-outline" data-dlg="cancel"></button></div>
    </div>`;
    overlay.querySelector(".app-dialog-msg").textContent = String(message);
    overlay.querySelector('[data-dlg="ok"]').textContent = okLabel;
    overlay.querySelector('[data-dlg="cancel"]').textContent = cancelLabel;
    const field = overlay.querySelector(".app-dialog-input");
    if (field) field.value = String(defaultValue ?? "");
    const done = (value) => {
      document.removeEventListener("keydown", onKey, true);
      overlay.remove();
      if (previous && typeof previous.focus === "function") { try { previous.focus(); } catch { /* the page may have re-rendered */ } }
      resolve(value);
    };
    const onKey = (event) => {
      if (event.key === "Escape") { event.preventDefault(); done(input ? null : false); }
      else if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement)) { event.preventDefault(); done(input ? field.value : true); }
    };
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) { done(input ? null : false); return; }
      const which = event.target instanceof Element ? event.target.closest("[data-dlg]")?.dataset.dlg : null;
      if (which === "ok") done(input ? field.value : true);
      else if (which === "cancel") done(input ? null : false);
    });
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(overlay);
    (field || overlay.querySelector('[data-dlg="ok"]')).focus();
  });
}
function askConfirm(message) { return askDialog({ message }); }
function askPrompt(message, defaultValue = "") { return askDialog({ message, input: true, defaultValue, okLabel: "حفظ" }); }

// One honest line per order about the cash. The figure is what the customer hands over (goods plus delivery),
// never the courier ledger.
function paymentLine(order) {
  if (order.payment_due_egp === null || order.payment_due_egp === undefined) return "";
  const due = Number(order.payment_due_egp);
  const st = order.payment_status || "due";
  const got = Number(order.payment_collected_egp) || 0;
  // A clinic appointment is paid at the clinic, not on delivery: the same figure, honest wording.
  const clinic = order.sector === "clinic";
  const text = ({
    due: clinic ? `الدفع في العيادة · المستحق ${formatEGP(due)}` : `الدفع نقدًا عند الاستلام · المستحق ${formatEGP(due)}`,
    collected: `تم الدفع نقدًا · ${formatEGP(got)}`,
    short: `اتدفع ${formatEGP(got)} من ${formatEGP(due)} نقدًا`,
    unpaid: `مدفعتش حاجة · كان المستحق ${formatEGP(due)}`,
    void: "اتلغى قبل أي دفع",
    reversed: `اتلغى بعد تسجيل الدفع · ${formatEGP(got)} محتاجة مراجعة`
  })[st] || "";
  if (!text) return "";
  const manual = order.payment_auto === false && ["collected", "short", "unpaid"].includes(st) ? " · اتسجل يدويًا" : "";
  return `<p class="pay-line pay-${escapeHTML(st)}">${escapeHTML(text + manual)}</p>`;
}

const TRACK_PATH = "/orders";

function orderTrackLink() {
  try { return `${location.origin}${TRACK_PATH}`; } catch { return TRACK_PATH; }
}

function orderRefRow(order) {
  if (!order?.ref) return "";
  const ref = String(order.ref);
  return `<div class="order-ref-row"><span>رقم الطلب: <bdi dir="ltr">${escapeHTML(ref)}</bdi></span>
    <button class="btn btn-outline btn-small" data-action="copy-order-ref" data-ref="${escapeHTML(ref)}">انسخ رقم الطلب ورابط التتبع</button></div>`;
}

function orderRefBanner() {
  const ref = String(state.lastOrderRef || "");
  if (!ref) return "";
  return `<div class="order-confirm-box">
      <strong>طلبك اتسجل ✅</strong>
      <p>رقم الطلب: <bdi dir="ltr">${escapeHTML(ref)}</bdi> — احتفظ بيه، هتحتاجه لو كلمتنا.</p>
      <p class="order-confirm-link">تابع طلبك من هنا: <bdi dir="ltr">${escapeHTML(orderTrackLink())}</bdi></p>
      <button class="btn btn-outline btn-small" data-action="copy-order-ref" data-ref="${escapeHTML(ref)}">انسخ رقم الطلب ورابط التتبع</button>
    </div>`;
}

// سلة العميل بقت طلب واحد: الطلب بيحمل سطوره في order_items، فالكارت لازم يعرضهم كلهم مرة واحدة.
function orderLinesOf(order) {
  return Array.isArray(order?.items) ? order.items.filter((line) => line && line.product_name) : [];
}
function orderTitle(order) {
  const lines = orderLinesOf(order);
  if (lines.length > 1) return `${lines.length} أصناف`;
  return orderItemName(order);
}
function orderLinesBlock(order) {
  const lines = orderLinesOf(order);
  if (lines.length < 2) return "";
  return `<ul class="oc-items">${lines.map((line) => {
    const grams = Number(line.weight_g);
    const qty = grams > 0 ? formatWeight(grams) : `× ${Number(line.quantity) || 1}`;
    const total = Number(line.line_total_egp);
    return `<li><span>${escapeHTML(String(line.product_name))} <small>${escapeHTML(String(qty))}</small></span>${Number.isFinite(total) ? `<b>${escapeHTML(formatEGP(total))}</b>` : ""}</li>`;
  }).join("")}</ul>`;
}

function orderCard(order) {
  const price = order.price_egp === null ? (order.status === "quoted" ? "بانتظار موافقتك" : "السعر يتحدد بالاتفاق") : formatEGP(order.price_egp);
  return `
    <article class="order-card" id="order-${escapeHTML(order.id)}">
      <div class="oc-head" data-theme="${escapeHTML(orderIconKey(order))}"><span class="oc-ico">${icon(sectorIconSvg(orderIconKey(order)))}</span>
        <div class="oc-main"><strong class="oc-title">${escapeHTML(orderTitle(order))}</strong><span class="oc-sub">${escapeHTML(shortWhen(order.created_at))}${order.ref ? ` · <bdi dir="ltr" class="oc-ref">${escapeHTML(String(order.ref))}</bdi>` : ""}</span></div>
        <div class="oc-side"><strong class="oc-price">${escapeHTML(price)}</strong><span class="status-pill st-${escapeHTML(order.status)}"><i></i>${escapeHTML(statusLabel(order.status))}</span></div></div>
      ${orderLinesBlock(order)}
      ${orderRefRow(order)}
      ${paymentLine(order)}
      ${order.sector === "store" && Number(order.delivery_fee_egp) > 0 ? `<p class="order-detail"><b>التوصيل:</b> ${escapeHTML(formatEGP(order.delivery_fee_egp))} نقدًا للمندوب عند الاستلام</p>` : ""}
      ${order.address && order.sector !== "clinic" ? `<p class="order-detail"><b>العنوان:</b> ${escapeHTML(String(order.address).slice(0, 140))}</p>` : ""}
      ${order.need_text || order.need_audio_path ? `<div class="order-need"><b>اللي طلبته:</b><span class="need-text">${order.need_text ? escapeHTML(String(order.need_text).slice(0, 300)) : "بعَت تسجيل صوتي بس، من غير نص."}</span>${order.need_audio_path ? `<button class="btn btn-outline btn-small btn-block" data-action="need-audio-play" data-path="${escapeHTML(String(order.need_audio_path))}">اسمع التسجيل</button>` : ""}</div>` : ""}
      ${order.notes ? `<p class="order-detail"><b>ملاحظتك:</b> ${escapeHTML(String(order.notes).slice(0, 160))}</p>` : ""}
      ${order.vehicle_make ? `<p class="order-detail"><b>السيارة:</b> ${escapeHTML(order.vehicle_make)} ${escapeHTML(order.vehicle_model || "")}${order.vehicle_year ? ` · موديل ${escapeHTML(String(order.vehicle_year))}` : ""}${order.vehicle_plate ? ` · ${escapeHTML(order.vehicle_plate)}` : ""}</p>` : ""}
      ${order.vehicle_fault ? `<p class="order-detail"><b>وصف العطل:</b> ${escapeHTML(String(order.vehicle_fault).slice(0, 200))}</p>` : ""}
      ${order.scheduled_at ? `<div class="order-meta"><span>${order.status === "new" ? `الموعد المطلوب: ${escapeHTML(formatAppointment(order.scheduled_at))}` : `الموعد المؤكد: ${escapeHTML(formatAppointment(order.scheduled_at))}`}</span></div>` : ""}
      ${order.preferred_at && !order.scheduled_at ? `<div class="order-meta"><span>الموعد المقترح منك: ${escapeHTML(formatAppointment(order.preferred_at))} (مقترح فقط، لسه متأكدش)</span></div>` : ""}
      ${order.status === "quoted" ? `<div class="quote-box"><strong>عرض سعر: ${escapeHTML(formatEGP(order.quote_price_egp))}</strong><p>هذا السعر المقترح من فريق وصلة. لن يبدأ التنفيذ ولن يُسجل أي التزام إلا بعد موافقتك. مفيش أي دفع جوه وصلة.</p><div class="order-card-actions"><button class="btn btn-primary btn-small" data-action="respond-quote" data-decision="accept" data-order-id="${escapeHTML(order.id)}" data-version="${escapeHTML(order.quote_version)}" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>أوافق على السعر</button><button class="btn btn-outline btn-small" data-action="respond-quote" data-decision="decline" data-order-id="${escapeHTML(order.id)}" data-version="${escapeHTML(order.quote_version)}" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>أرفض وألغي الطلب</button></div></div>` : ""}
      ${Number(order.deposit_egp) > 0 ? `<p class="deposit-note">عربون مسجل: ${escapeHTML(formatEGP(order.deposit_egp))} · ${order.deposit_paid ? "مدفوع" : "غير مسدد"}</p>` : ""}
      ${state.locatedOrderIds.includes(order.id) ? `<p class="location-note">${ICON_SVG.pin} تم تسجيل موقع التنفيذ</p>` : ""}
      ${["confirmed", "in_progress"].includes(order.status) ? `<button class="btn btn-outline btn-small" data-action="provider-contact" data-order-id="${escapeHTML(order.id)}">بيانات التواصل مع مقدم الخدمة</button>${geoCardMarkup(state.geoCards[`c-${order.id}`])}` : ""}
      ${ratingRow(order)}
      ${changeRequestPanel(order)}
      ${order.status === "done" && CONFIG.receiptConfirmEnabled ? (state.confirmedOrderIds.includes(order.id) ? '<p class="recv-ok">تم تأكيد الاستلام</p>' : `<button class="btn btn-primary btn-small" data-action="confirm-receipt" data-order-id="${escapeHTML(order.id)}">${order.sector === "clinic" ? "أكد إن الكشف تم" : "أكد إنك استلمت الطلب"}</button>`) : ""}
      ${CONFIG.returnsEnabled ? returnsPart("customerReturnPanel", order, state.returns, state.busy || CONFIG.isPublicPreview) : ""}
      <div class="order-card-actions">
        <button class="btn btn-outline btn-small" data-action="track-order" data-order-id="${escapeHTML(order.id)}" ${state.trackingLoadingId === order.id ? "disabled" : ""}>${state.trackingOrderId === order.id ? "إخفاء التفاصيل" : "متابعة الطلب"}</button>
        ${order.status === "new" ? `<button class="btn btn-outline btn-small" data-action="customer-cancel-order" data-order-id="${escapeHTML(order.id)}" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>إلغاء الطلب قبل التأكيد</button>` : ""}
        ${order.sector === "store" && order.product_id && order.status !== "cancelled" ? `<button class="btn btn-outline btn-small" data-action="reorder" data-batch="${escapeHTML(order.cart_id || order.id)}">اطلب تاني</button>` : ""}
      </div>
      ${orderTrackingPanel(order)}
    </article>
  `;
}

// One tap after delivery. The stars go on every line of that delivered batch, so the average
// shows on the product and on the merchant.
function ratingRow(order) {
  if (order.sector !== "store" || !order.product_id) return "";
  if (!["delivered", "done"].includes(order.status)) return "";
  // One prompt per batch: the customer rates the delivered order once, not once per line.
  const batchKey = String(order.cart_id || order.id);
  const firstOfBatch = (state.myOrders || []).find((o) => o.sector === "store" && o.product_id && ["delivered", "done"].includes(o.status) && String(o.cart_id || o.id) === batchKey);
  if (firstOfBatch && String(firstOfBatch.id) !== String(order.id)) return "";
  const mine = Number(state.myRatings?.[String(order.id)]) || 0;
  if (mine) return `<p class="rate-done">قيّمت الطلب ${"★".repeat(mine)}</p>`;
  return `<div class="rate-row" role="group" aria-label="قيّم طلبك"><span>قيّم طلبك</span>${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="rate-star" data-action="rate-order" data-order-id="${escapeHTML(order.id)}" data-stars="${n}" aria-label="${n} من ٥">★</button>`).join("")}</div>`;
}

// The customer's last delivered store batch, so "اطلب تاني" is one tap and never re-picks items.
function lastStoreBatch() {
  const rows = (state.myOrders || []).filter((o) => o.sector === "store" && o.product_id && o.status !== "cancelled");
  if (!rows.length) return null;
  const key = String(rows[0].cart_id || rows[0].id);
  const items = rows.filter((o) => String(o.cart_id || o.id) === key);
  return { key, items, created_at: rows[0].created_at };
}

function reorderCard() {
  const batch = lastStoreBatch();
  if (!batch) return "";
  const names = batch.items.map((o) => String(o.product_name || orderItemName(o)).replace(/\s*\(تجريبي\)\s*/g, " ").trim());
  const total = batch.items.reduce((sum, o) => sum + (Number(o.price_egp) || 0), 0);
  return `<div class="reorder-card" id="reorder">
    <div class="section-heading"><div><span class="eyebrow">آخر طلب</span><h3>اطلب تاني</h3></div></div>
    <p class="muted">${escapeHTML(names.slice(0, 3).join(" · "))}${names.length > 3 ? ` و${escapeHTML(String(names.length - 3))} كمان` : ""}${total ? ` · ${escapeHTML(formatEGP(total))}` : ""}</p>
    <button class="btn btn-primary btn-small" type="button" data-action="reorder" data-batch="${escapeHTML(batch.key)}">اطلب تاني في خطوة واحدة</button>
    <p class="muted">السعر والمخزون بيتأكدوا تاني وقت التأكيد. الدفع عند الاستلام.</p>
  </div>`;
}

// Puts the batch back in the cart from live products. Anything sold out or gone is reported,
// never silently dropped, and nothing is ordered without the customer confirming the cart.
async function reorderBatch(batchKey) {
  const rows = (state.myOrders || []).filter((o) => o.sector === "store" && o.product_id && String(o.cart_id || o.id) === String(batchKey));
  if (!rows.length) return { ok: false, message: "مفيش طلب سابق تكرره." };
  if (!Array.isArray(state.products)) {
    try { state.products = await dataApi.getProducts(); } catch { state.products = []; }
  }
  let added = 0;
  let missing = 0;
  for (const row of rows) {
    const product = (state.products || []).find((p) => Number(p.id) === Number(row.product_id) && p.active !== false);
    if (!product || Number(product.stock) <= 0 || needsSheet(product) || missingRequired(product, {})) { missing += 1; continue; }
    const category = product.category || "market";
    if (!CART_CATEGORIES.includes(category)) { missing += 1; continue; }
    const lines = state.carts[category] || [];
    const want = Math.min(Math.max(Number(row.quantity) || 1, 1), 20, Number(product.stock) || 0);
    const existing = lines.find((line) => String(line.id) === String(product.id));
    if (existing) {
      const next = Math.min((Number(existing.qty) || 0) + want, 20, Number(product.stock) || 0);
      state.carts[category] = lines.map((line) => (line === existing ? { ...line, qty: next } : line));
    } else if (lines.length >= 10) {
      missing += 1;
      continue;
    } else {
      state.carts[category] = [...lines, { id: product.id, qty: want }];
    }
    persistCart(category);
    added += 1;
  }
  try {
    const ids = CART_CATEGORIES.flatMap((category) => cartLines(category)).map((line) => line.merchant).filter((id) => id && !state.merchantNames[id]);
    if (ids.length) {
      state.merchantNames = { ...state.merchantNames, ...(await dataApi.getMerchantNames(ids)) };
      state.merchantFees = { ...(state.merchantFees || {}), ...(await dataApi.getMerchantFees(ids)) };
    }
  } catch { /* names are cosmetic */ }
  render();
  if (!added) return { ok: false, message: "الأصناف دي مش متاحة دلوقتي. شوف المتجر لبدائل." };
  return { ok: true, message: missing ? `اتضاف ${added} صنف للسلة. ${missing} صنف مش متاح دلوقتي.` : `اتضاف ${added} صنف للسلة.` };
}

const CHANGE_STATUS_LABEL = { open: "طلبك مفتوح، لسه ماتراجعش", applied: "تم التنفيذ", declined: "تمت المراجعة بدون تغيير" };
const CHANGE_KIND_LABEL = { change_time: "تغيير الموعد", cancel: "إلغاء الزيارة" };

function changeRequestPanel(order) {
  if (order.sector !== "nursing" || !["confirmed", "in_progress"].includes(order.status)) return "";
  const mine = (state.changeRequests || []).filter((r) => r.order_id === order.id);
  const open = mine.filter((r) => r.status === "open");
  const lines = mine.slice(0, 4).map((r) => `<p class="deposit-note change-${escapeHTML(r.status)}"><strong>${escapeHTML(CHANGE_KIND_LABEL[r.kind] || r.kind)}:</strong> ${escapeHTML(CHANGE_STATUS_LABEL[r.status] || statusLabel(r.status))}${r.status === "declined" ? " (الطلب زي ما هو)" : ""}</p>`).join("");
  const kinds = [["cancel", "طلب إلغاء الزيارة"]];
  if (order.status === "confirmed") kinds.unshift(["change_time", "طلب تغيير الموعد"]);
  const available = kinds.filter(([k]) => !open.some((r) => r.kind === k));
  const disabled = state.busy || CONFIG.isPublicPreview ? "disabled" : "";
  const form = available.length ? `
    <form class="change-request-form" data-form="order-change-request" data-order-id="${escapeHTML(order.id)}" novalidate>
      <label>نوع الطلب<select name="kind">${available.map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label>
      <label>ملاحظة (اختياري)<input name="note" maxlength="300"></label>
      <p class="deposit-note">ده طلب بس. الطلب مش بيتغير أو يتلغي إلا لما فريق وصلة يراجعه ويأكد معاك.</p>
      <button class="btn btn-outline btn-small" type="submit" ${disabled}>إرسال الطلب</button>
    </form>` : "";
  return `<div class="change-requests">${lines}${form}</div>`;
}

function formatAppointment(value) {
  try {
    return new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }).format(new Date(value));
  } catch { return String(value); }
}

// The day picker speaks Arabic: a native date field prints 12/28/2026 in Latin digits in the middle of an
// Arabic form, and the browser's own labels cannot be translated. Thirty days ahead, the earliest first.
function cairoDayOptions(selected) {
  const out = [];
  for (let i = 0; i <= 30; i += 1) {
    const iso = cairoDay(i);
    const label = new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${iso}T12:00:00`));
    out.push(`<option value="${escapeHTML(iso)}" ${iso === selected ? "selected" : ""}>${escapeHTML(label)}</option>`);
  }
  return out.join("");
}

function cairoDateOf(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

function cairoDay(offsetDays) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + offsetDays * 86400000));
  return parts;
}

/** In-app reminder only (free). No SMS or push is sent. */
function appointmentAlert() {
  const now = Date.now();
  const upcoming = (state.myOrders || [])
    .filter((o) => o.sector === "clinic" && o.scheduled_at && ["new", "confirmed"].includes(o.status))
    .map((o) => ({ o, t: new Date(o.scheduled_at).getTime() }))
    .filter((x) => x.t > now && x.t - now <= 24 * 3600 * 1000)
    .sort((a, b) => a.t - b.t);
  if (!upcoming.length) return "";
  const first = upcoming[0].o;
  return `<div class="notice appointment-alert" role="status"><strong>تذكير بموعدك:</strong> ${escapeHTML(formatAppointment(first.scheduled_at))} · ${escapeHTML(statusLabel(first.status))}. هذا تنبيه داخل التطبيق فقط.</div>`;
}

function clinicHero() {
  // While the section is a directory it must not promise online booking: a patient who reads «احجز موعد»
  // and finds no working booking is a promise the clinics and the patients both remember.
  if (CLINIC_DIRECTORY_ONLY) return `
    <div class="sector-hero" data-theme="clinic">
      <span class="hero-kicker">وصلة · العيادات</span>
      <h2>دليل الصحة في شبين القناطر</h2>
      <p>عيادات ومعامل ومراكز أشعة. اتصل بالمنشأة أو افتح موقعها على الخريطة، والحجز أونلاين لسه مش متاح.</p>
      <div class="hero-actions"><a class="btn btn-primary" href="#clinic-directory">شوف الدليل</a></div>
    </div>`;
  return `
    <div class="sector-hero" data-theme="clinic">
      <span class="hero-kicker">وصلة · العيادات</span>
      <h2>احجز دكتورك،<br>من غير مكالمات.</h2>
      <p>اختار التخصص والسعر قبل ما تتحرك، والطبيب يأكد ميعادك.</p>
      <div class="hero-actions"><a class="btn btn-primary" href="#clinic-form">احجز موعد</a></div>
    </div>`;
}

// The weekly clinic hours as one short line per time range, e.g. «الأحد–الخميس · من 10:00 لـ 14:00».
function clinicHoursText(providerId) {
  const rows = (state.doctorHours || {})[providerId] || [];
  if (!rows.length) return "";
  const groups = [];
  for (const row of rows) {
    const start = String(row.start_time || "").slice(0, 5);
    const end = String(row.end_time || "").slice(0, 5);
    if (!start || !end) continue;
    const key = `${start}-${end}`;
    const found = groups.find((g) => g.key === key);
    if (found) found.days.push(Number(row.weekday));
    else groups.push({ key, start, end, days: [Number(row.weekday)] });
  }
  return groups.slice(0, 2).map((g) => {
    const days = [...new Set(g.days)].sort((a, b) => a - b);
    const label = days.length > 2 && days[days.length - 1] - days[0] === days.length - 1
      ? `${WEEKDAYS_AR[days[0]]}–${WEEKDAYS_AR[days[days.length - 1]]}`
      : days.map((d) => WEEKDAYS_AR[d]).filter(Boolean).join("، ");
    return `${label} · من ${g.start} لـ ${g.end}`;
  }).join(" | ");
}

function doctorCards() {
  const docs = state.doctors || [];
  const specs = [...new Set(docs.map((d) => String(d.specialty || "").trim()).filter(Boolean))];
  const shown = docs.filter((d) => !state.clinicSpec || String(d.specialty || "").trim() === state.clinicSpec);
  const chips = specs.length > 1 ? `<div class="chip-filter"><button class="chip ${state.clinicSpec ? "" : "is-active"}" data-action="clinic-spec" data-spec="">الكل</button>${specs.map((sp) => `<button class="chip ${state.clinicSpec === sp ? "is-active" : ""}" data-action="clinic-spec" data-spec="${escapeHTML(sp)}">${escapeHTML(sp)}</button>`).join("")}</div>` : "";
  const cards = shown.map((d) => {
    const hours = clinicHoursText(d.id);
    // Booking is open without a fee: the price is settled at the clinic, and the slot comes from the doctor's week.
    const bookable = Boolean(hours);
    return `
      <article class="doctor-card" data-theme="clinic">
        <div class="doctor-avatar" aria-hidden="true">${icon(ICON_SVG.user)}</div>
        <div class="doctor-body">
          <h3>${escapeHTML(d.display_name)}</h3>
          <p class="doctor-spec">${escapeHTML(d.specialty || "طبيب")}${d.area ? ` · ${escapeHTML(d.area)}` : ""}</p>
          <p class="doctor-hours" data-doctor-hours>${hours ? escapeHTML(hours) : "مواعيد العيادة لسه مش منشورة"}</p>
          <div class="doctor-row">
            <strong class="price">${d.clinic_fee_egp !== null && Number.isFinite(Number(d.clinic_fee_egp)) ? escapeHTML(formatEGP(d.clinic_fee_egp)) : "الدفع في العيادة"}</strong>
            <button class="btn btn-primary btn-small" data-action="clinic-choose" data-doctor-id="${escapeHTML(d.id)}" ${bookable ? "" : "disabled"}>${bookable ? "احجز ميعادك" : "الحجز مش متاح دلوقتي"}</button>
          </div>
        </div>
      </article>`;
  }).join("");
  return `<div class="section-heading"><div><h2>دكاترة شبين</h2></div><span class="section-aside">${shown.length} من ${docs.length}</span></div>${chips}<div class="doctor-list">${cards || '<div class="empty-state"><strong>مفيش دكاترة في التخصص ده لسه</strong></div>'}</div>`;
}

// The same week, printed the same way for a teacher: one line per distinct time, the days grouped.
function weeklyHoursText(rows) {
  const groups = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const start = String(row.start || row.start_time || "").slice(0, 5);
    const end = String(row.end || row.end_time || "").slice(0, 5);
    if (!start || !end) continue;
    const key = `${start}-${end}`;
    const found = groups.find((g) => g.key === key);
    if (found) found.days.push(Number(row.weekday));
    else groups.push({ key, start, end, days: [Number(row.weekday)] });
  }
  return groups.slice(0, 2).map((g) => {
    const days = [...new Set(g.days)].sort((a, b) => a - b);
    const label = days.length > 2 && days[days.length - 1] - days[0] === days.length - 1
      ? `${WEEKDAYS_AR[days[0]]}–${WEEKDAYS_AR[days[days.length - 1]]}`
      : days.map((d) => WEEKDAYS_AR[d]).filter(Boolean).join("، ");
    return `${label} · من ${g.start} لـ ${g.end}`;
  }).join(" | ");
}

// A teacher's card: what he teaches, where, and his week. No price, because the money is settled with him.
function teacherCards() {
  const teachers = state.teachers || [];
  if (!teachers.length) return "";
  const cards = teachers.map((t) => {
    const hours = weeklyHoursText(t.hours);
    return `
      <article class="doctor-card" data-teacher-id="${escapeHTML(t.id)}">
        <div class="doctor-avatar" aria-hidden="true">${icon(ICON_SVG.user)}</div>
        <div class="doctor-body">
          <span class="teacher-inperson">حضوري في شبين</span>
          <h3>${escapeHTML(t.display_name)}</h3>
          <p class="doctor-spec">${escapeHTML(t.teaches || "مدرس")}${t.area ? ` · ${escapeHTML(t.area)}` : ""}</p>
          <p class="doctor-hours">${hours ? escapeHTML(hours) : "مواعيد التدريس لسه مش منشورة"}</p>
          <p class="doctor-spec">${Number(t.rating_count) > 0 && t.rating_avg !== null ? `${Number(t.rating_avg).toFixed(1)} من ٥ · ${t.rating_count} تقييم` : "جديد على وصلة"}${Number(t.price_egp) > 0 ? ` · ${escapeHTML(formatEGP(t.price_egp))} للحصة` : ""}</p>
          <div class="doctor-row"><a class="btn btn-primary btn-small" href="/t/${escapeHTML(t.slug || "")}">صفحة المدرس</a></div>
        </div>
      </article>`;
  }).join("");
  return `<div class="section-heading"><div><h2>مدرسين ومدربين</h2></div><span class="section-aside">${teachers.length}</span></div><div class="doctor-list">${cards}</div>`;
}

// The directory is the phone book first: a clinic that has no account on Wasla is still a clinic people
// look for. Everything here comes from public_clinic_directory, which only ever serves published rows.
// Two facts are honest rather than blank: a number we could not confirm gets no call button, and a clinic
// with no published hours says so instead of showing an empty line.
// A radiology centre and a lab are health facilities, not clinics: Ahmed refused to list them as clinics.
// The data carries facility_type; until a row has one it is read from the specialty, so the split works today.
const FACILITY_TYPES = [
  { key: "clinic", label: "عيادات" },
  { key: "hospital", label: "مستشفيات ومجمعات" },
  { key: "lab", label: "معامل تحاليل" },
  { key: "imaging", label: "مراكز أشعة" },
  { key: "pharmacy", label: "صيدليات" }
];
const FACILITY_LABEL = Object.fromEntries(FACILITY_TYPES.map((t) => [t.key, t.label]));
function facilityTypeOf(row) {
  const raw = String(row.facility_type || "").trim().toLowerCase();
  if (raw) {
    if (FACILITY_LABEL[raw]) return raw;
    if (/pharmacy|صيدلية|صيدليات/.test(raw)) return "pharmacy";
    if (/lab|معمل|تحليل/.test(raw)) return "lab";
    if (/rad|imag|أشعة|اشعة|رنين/.test(raw)) return "imaging";
    if (/hospital|مستشفى|مجمع/.test(raw)) return "hospital";
    return "clinic";
  }
  const spec = String(row.specialty || "");
  if (/صيدلية|صيدليات/.test(spec)) return "pharmacy";
  if (/أشعة|اشعة|رنين|سونار|أشعه/.test(spec)) return "imaging";
  if (/تحاليل|تحليل|معمل/.test(spec)) return "lab";
  if (/مستشفى|مجمع/.test(spec)) return "hospital";
  return "clinic";
}

// A clinic's own photo is a cover when we have one. Without one the card shows the clinic mark on the
// section tint and the specialty, never an empty grey box.
function clinicPhotoBlock(row, cls) {
  const photo = String(row.photo_url || "").trim();
  if (photo) {
    const width = Number(row.photo_width) || 0;
    const small = width > 0 && width < CLINIC_PHOTO_BANNER_MIN ? " is-small" : "";
    return `<div class="${cls}${small}"><img src="${escapeHTML(photo)}" alt="${escapeHTML(row.name || "")}" loading="lazy" decoding="async"></div>`;
  }
  return `<div class="${cls} is-empty"><span class="cdir-ph-icon" aria-hidden="true">${icon(ICON_SVG.clinic)}</span><span class="cdir-ph-spec">${escapeHTML(row.specialty || "عيادة")}</span></div>`;
}

function clinicDirectoryCards() {
  const rows = Array.isArray(state.clinicDir) ? state.clinicDir : [];
  if (!rows.length) return "";
  const spec = String(state.dirSpec || "");
  const area = String(state.dirArea || "");
  const type = String(state.dirType || "");
  const specs = [...new Set(rows.map((r) => String(r.specialty || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ar"));
  const areas = [...new Set(rows.map((r) => String(r.area || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ar"));
  const types = FACILITY_TYPES.filter((t) => rows.some((r) => facilityTypeOf(r) === t.key));
  const shown = rows.filter((r) => (!spec || String(r.specialty || "").trim() === spec) && (!area || String(r.area || "").trim() === area) && (!type || facilityTypeOf(r) === type));
  const chips = (label, list, active, action, allLabel) => list.length < 2 ? "" : `
    <div class="chip-filter" role="group" aria-label="${escapeHTML(label)}">
      <button class="chip ${active ? "" : "is-active"}" type="button" data-action="${action}" data-value="">${escapeHTML(allLabel)}</button>
      ${list.map((v) => `<button class="chip ${active === v ? "is-active" : ""}" type="button" data-action="${action}" data-value="${escapeHTML(v)}">${escapeHTML(v)}</button>`).join("")}
    </div>`;
  const cards = shown.map((r) => {
    const phone = String(r.phone || "").trim();
    return `
      <article class="cdir-card">
        ${clinicPhotoBlock(r, "cdir-photo")}
        <div class="cdir-body">
          <h3 class="cdir-name">${escapeHTML(r.name)}</h3>
          <p class="cdir-type">${escapeHTML(FACILITY_LABEL[facilityTypeOf(r)] || "عيادات")}</p>
          <p class="cdir-spec">${escapeHTML(r.specialty || "عيادة")}${r.area ? ` · ${escapeHTML(r.area)}` : ""}</p>
          ${r.address ? `<p class="cdir-addr">${icon(ICON_SVG.pin)}<span>${escapeHTML(r.address)}</span></p>` : ""}
          <p class="cdir-hours${r.hours_text ? "" : " is-empty"}">${r.hours_text ? escapeHTML(r.hours_text) : "المواعيد غير متاحة"}</p>
          <div class="cdir-row">
            ${phone ? `<a class="btn btn-primary btn-small" href="tel:${escapeHTML(phone)}">اتصل</a>` : `<span class="cdir-nophone">الرقم مش متاح</span>`}
            <button class="btn btn-outline btn-small" type="button" data-action="dir-open" data-slug="${escapeHTML(r.slug)}">التفاصيل</button>
            ${phone || !clinicMapUrl(r) ? "" : `<a class="btn btn-outline btn-small" href="${escapeHTML(clinicMapUrl(r))}" target="_blank" rel="noopener">افتح الموقع على الخريطة</a>`}
          </div>
        </div>
      </article>`;
  }).join("");
  const typeChips = types.length < 2 ? "" : `
    <div class="chip-filter" role="group" aria-label="فلتر نوع المنشأة">
      <button class="chip ${type ? "" : "is-active"}" type="button" data-action="dir-type" data-value="">كل الأنواع</button>
      ${types.map((t) => `<button class="chip ${type === t.key ? "is-active" : ""}" type="button" data-action="dir-type" data-value="${t.key}">${escapeHTML(t.label)}</button>`).join("")}
    </div>`;
  return `<div class="section-heading cdir-heading" id="clinic-directory"><div><span class="eyebrow">دليل</span><h2>دليل الصحة في شبين القناطر</h2></div><span class="section-aside">${shown.length} من ${rows.length}</span></div>
    <div class="cdir-filters">
      ${typeChips}
      ${chips("فلتر التخصص", specs, spec, "dir-spec", "كل التخصصات")}
      ${chips("فلتر المنطقة", areas, area, "dir-area", "كل المناطق")}
    </div>
    <div class="cdir-list">${cards || '<div class="empty-state"><strong>مفيش نتايج بالفلتر ده</strong><p>جرّب نوع أو تخصص أو منطقة تانية.</p></div>'}</div>`;
}

// A photo smaller than a card is not a banner: blowing it up is what made Ahmed say «مش HD». Anything
// under 600px wide is drawn as a small picture beside the name instead, at its own size.
const CLINIC_PHOTO_BANNER_MIN = 600;
function markClinicPhotos(scope) {
  (scope || document).querySelectorAll(".cdir-photo img, .cdir-hero-img").forEach((img) => {
    const box = img.parentElement;
    if (!box) return;
    const target = box.classList.contains("cdir-photo") ? box : img;
    if (target.classList.contains("is-small")) return;
    const apply = () => {
      const width = img.naturalWidth || 0;
      target.classList.toggle("is-small", width > 0 && width < CLINIC_PHOTO_BANNER_MIN);
    };
    if (img.complete && img.naturalWidth) apply();
    else img.addEventListener("load", apply, { once: true });
  });
}

// «خد رقمك»: a patient leaves a name and a number, and walks in with a turn. No account, no payment.
const TICKET_TYPES = ["كشف", "استشارة", "متابعة"];
function ticketDayOptions(selected) {
  const out = [];
  const fmt = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { weekday: "long", day: "numeric", month: "numeric", timeZone: "Africa/Cairo" });
  for (let i = 0; i < 8; i++) {
    const day = cairoDay(i);
    const label = i === 0 ? `النهاردة · ${fmt.format(new Date(Date.now()))}` : i === 1 ? `بكرة · ${fmt.format(new Date(Date.now() + 86400000))}` : fmt.format(new Date(Date.now() + i * 86400000));
    out.push(`<option value="${escapeHTML(day)}" ${day === selected ? "selected" : ""}>${escapeHTML(label)}</option>`);
  }
  return out.join("");
}

function clinicTicketCard(row) {
  const t = state.ticket;
  if (t && t.ticket_no) {
    return `<div class="ticket-card" role="status">
      <span class="ticket-kicker">رقمك في ${escapeHTML(t.facility_name || "")}</span>
      <strong class="ticket-no">${escapeHTML(String(t.ticket_no))}</strong>
      <p class="ticket-line">${t.now_serving ? `الدور الحالي ${escapeHTML(String(t.now_serving))}` : "لسه محدش اتنده"} · قدامك ${escapeHTML(String(t.ahead))} · مستني ${escapeHTML(String(t.waiting))}</p>
      <p class="ticket-note">${escapeHTML(t.day || "")} · ${escapeHTML(t.visit_type || "كشف")} · الدفع في المكان</p>
      <p class="ticket-foot">صوّر الشاشة دي، وورّيها للاستقبال. الرقم ده خاص بيك النهاردة.</p>
    </div>`;
  }
  return `<form class="ticket-form" data-form="clinic-ticket" novalidate>
    <input type="hidden" name="slug" value="${escapeHTML(row.slug)}">
    <div class="ticket-head"><strong>خد رقمك قبل ما تروح</strong><span>من غير حساب، والدفع في المكان</span></div>
    <div class="chip-filter" role="group" aria-label="نوع الزيارة">
      ${TICKET_TYPES.map((v) => `<button class="chip ${state.ticketType === v ? "is-active" : ""}" type="button" data-action="ticket-type" data-value="${escapeHTML(v)}">${escapeHTML(v)}</button>`).join("")}
    </div>
    <label>اليوم<select name="day">${ticketDayOptions(state.ticketDay || cairoDay(0))}</select></label>
    <label>اسمك<input name="name" required minlength="2" maxlength="60" autocomplete="name" placeholder="الاسم اللي هيتنده بيه"></label>
    <label>رقم موبايلك<input name="phone" required inputmode="tel" autocomplete="tel" placeholder="01xxxxxxxxx"></label>
    <button class="btn btn-primary btn-block" type="submit">خد رقمك</button>
    <p class="form-hint">الرقم بيستخدم لتأكيد دورك بس، ومش بيظهر للزوار.</p>
  </form>`;
}

// «شاشة الاستقبال»: the clinic's own screen for the day's queue. One clinic, one day, one key.
function boardTicketRow(t) {
  const status = String(t.status || "waiting");
  const isCalled = status === "called";
  return `<li class="board-row${isCalled ? " is-called" : ""}">
    <span class="board-no" dir="ltr">${escapeHTML(String(t.no))}</span>
    <div class="board-who"><strong>${escapeHTML(String(t.name || ""))}</strong><span>${escapeHTML(String(t.type || "كشف"))}${isCalled ? " · اتنده" : ""}</span></div>
    <div class="board-row-actions">
      <button class="board-mini" type="button" data-action="board-done" data-ticket="${escapeHTML(String(t.id))}">تم</button>
      <button class="board-mini is-quiet" type="button" data-action="board-cancel" data-ticket="${escapeHTML(String(t.id))}">ملغي</button>
    </div>
  </li>`;
}

function clinicBoardPage() {
  const slug = String(state.clinicBoardSlug || "");
  const key = String(state.clinicBoardKey || "");
  const head = `<header class="board-head"><span class="board-kicker">شاشة الاستقبال</span><h1>حجز الدور</h1></header>`;
  if (!slug) {
    return `<section class="pg board-page">${head}<div class="empty-state"><strong>اللينك ناقص</strong><p>افتح اللينك اللي وصلك من وصلة زي ما هو.</p></div></section>`;
  }
  if (!key) {
    return `<section class="pg board-page">${head}<div class="empty-state"><strong>اللينك مش كامل</strong><p>لينك شاشة الاستقبال فيه كود خاص بعيادتك. اطلبه من وصلة، أو افتح اللينك اللي وصلك زي ما هو.</p></div></section>`;
  }
  if (state.boardDenied) {
    return `<section class="pg board-page">${head}<div class="empty-state"><strong>اللينك ده مش شغال</strong><p>الكود اللي في اللينك مش بتاع العيادة دي. كل عيادة ليها كود خاص بيها من وصلة.</p><a class="btn btn-outline" href="/support">كلم وصلة</a></div></section>`;
  }
  if (!state.board) {
    return `<section class="pg board-page">${head}<div class="empty-state is-loading"><strong>بنجيب دور النهاردة…</strong><p>ثانية واحدة.</p></div></section>`;
  }
  const b = state.board;
  const serving = b.now_serving === null || b.now_serving === undefined ? "" : String(b.now_serving);
  const tickets = Array.isArray(b.tickets) ? b.tickets : [];
  const called = tickets.filter((t) => t.status === "called");
  const waiting = tickets.filter((t) => t.status !== "called");
  const dayLabel = state.boardDay === cairoDay(0) ? "النهاردة" : state.boardDay;
  return `<section class="pg board-page">
    ${head}
    <div class="board-top">
      <label class="board-day">اليوم<select data-board-day>${ticketDayOptions(state.boardDay)}</select></label>
      <button class="board-mini" type="button" data-action="board-refresh">تحديث</button>
    </div>
    <div class="board-now">
      <span class="board-now-label">الدور الحالي</span>
      <strong class="board-now-no" dir="ltr">${serving ? escapeHTML(serving) : "—"}</strong>
      <div class="board-stats">
        <div><span>النهاردة</span><strong dir="ltr">${escapeHTML(String(b.today_total ?? 0))}</strong></div>
        <div><span>مستني</span><strong dir="ltr">${escapeHTML(String(b.waiting_count ?? 0))}</strong></div>
        <div><span>خلص</span><strong dir="ltr">${escapeHTML(String(b.done_count ?? 0))}</strong></div>
      </div>
    </div>
    <button class="btn btn-primary btn-block board-next" type="button" data-action="board-next" ${state.boardBusy ? "disabled" : ""}>النداء التالي</button>
    ${called.length ? `<h2 class="board-h2">اتنده</h2><ul class="board-list">${called.map(boardTicketRow).join("")}</ul>` : ""}
    <h2 class="board-h2">المستنيين <span dir="ltr">${escapeHTML(String(waiting.length))}</span></h2>
    ${waiting.length ? `<ul class="board-list">${waiting.map(boardTicketRow).join("")}</ul>` : `<p class="board-empty">مفيش حد مستني ${escapeHTML(dayLabel === "النهاردة" ? "دلوقتي" : "في اليوم ده")}.</p>`}
    <p class="board-foot">الشاشة دي بتتعرض على تابلت الاستقبال. سيبها مفتوحة، ودوس «تحديث» بعد كل مريض لو مش بتتحدث لوحدها.</p>
  </section>`;
}

async function loadClinicBoard(slug, key, day) {
  const d = String(day || state.boardDay || cairoDay(0));
  state.boardLoading = true;
  try {
    const b = await dataApi.getClinicBoard({ slug, key, day: d });
    if (state.clinicBoardSlug !== slug || state.clinicBoardKey !== key) return;
    state.board = b || { now_serving: null, today_total: 0, waiting_count: 0, done_count: 0, tickets: [] };
    state.boardDenied = false;
  } catch {
    if (state.clinicBoardSlug !== slug || state.clinicBoardKey !== key) return;
    state.board = null;
    state.boardDenied = true;
  }
  state.boardLoading = false;
  if (state.view === "clinicBoard") render();
}

function clinicMapUrl(row) {
  const lat = Number(row && row.lat), lng = Number(row && row.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && row.lat !== null && row.lng !== null
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(lat + "," + lng)}` : "";
}

function clinicDirPage() {
  const r = state.clinicDirPage;
  if (!r) {
    if (state.clinicDirLoading) return '<section class="pg clinic-dir-page"><div class="empty-state is-loading"><strong>بنجيب بيانات العيادة…</strong><p>ثانية واحدة.</p></div></section>';
    return `<section class="pg clinic-dir-page"><div class="empty-state"><strong>العيادة دي مش موجودة</strong><p>اتأكد من اللينك اللي وصلك.</p><a class="btn btn-primary" href="/sector/clinic">كل العيادات</a></div></section>`;
  }
  const phone = String(r.phone || "").trim();
  const mapUrl = clinicMapUrl(r);
  return `
    <section class="pg clinic-dir-page">
      <a class="sector-back" href="/sector/clinic">› كل العيادات</a>
      <header class="cdir-hero${String(r.photo_url || "").trim() ? " has-photo" : ""}">
        ${String(r.photo_url || "").trim() ? `<img class="cdir-hero-img${(Number(r.photo_width) || 0) > 0 && (Number(r.photo_width) || 0) < CLINIC_PHOTO_BANNER_MIN ? " is-small" : ""}" src="${escapeHTML(String(r.photo_url).trim())}" alt="${escapeHTML(r.name)}" decoding="async">` : ""}
        <span class="cdir-hero-type">${escapeHTML(FACILITY_LABEL[facilityTypeOf(r)] || "عيادات")}</span>
        <h1 class="cdir-hero-name">${escapeHTML(r.name)}</h1>
        <p class="cdir-hero-spec">${escapeHTML(r.specialty || "عيادة")}${r.area ? ` · ${escapeHTML(r.area)}` : ""}</p>
      </header>
      <div class="cdir-facts">
        ${r.address ? `<div class="cdir-fact">${icon(ICON_SVG.pin)}<div><span class="cdir-fact-label">العنوان</span><strong>${escapeHTML(r.address)}</strong></div></div>` : ""}
        ${r.area ? `<div class="cdir-fact"><div><span class="cdir-fact-label">المنطقة</span><strong>${escapeHTML(r.area)}</strong></div></div>` : ""}
        <div class="cdir-fact"><div><span class="cdir-fact-label">المواعيد</span><strong class="${r.hours_text ? "" : "is-muted"}">${r.hours_text ? escapeHTML(r.hours_text) : "المواعيد غير متاحة"}</strong></div></div>
        ${phone ? `<div class="cdir-fact"><div><span class="cdir-fact-label">التليفون</span><strong dir="ltr">${escapeHTML(phone)}</strong></div></div>` : ""}
      </div>
      <div class="cdir-actions">
        ${phone ? `<a class="btn btn-primary" href="tel:${escapeHTML(phone)}">اتصل بالعيادة</a>` : '<p class="cdir-nophone">الرقم مش متاح دلوقتي، وبنأكده قبل ما ننشره.</p>'}
        ${mapUrl ? `<a class="btn btn-outline" href="${escapeHTML(mapUrl)}" target="_blank" rel="noopener">افتح الموقع على الخريطة</a>` : ""}
      </div>
      ${clinicTicketCard(r)}
      <p class="cdir-note">دي عيادة مدرجة في دليل وصلة. الحجز أونلاين بيتفتح لما العيادة تنضم للوصلة.</p>
      <p class="cdir-remove">صاحب العيادة ومش عايزها تظهر؟ <a href="/support">شيل عيادتي</a> · بنشيلها في نفس اليوم اللي توصلك فيه.</p>
    </section>`;
}

function clinicSection() {
  if (sectorComingSoon("clinic")) return comingSoonPanel("حجز العيادات", "clinic-booking-unavailable");
  if (!Array.isArray(state.doctors) || !state.doctors.length) {
    // The section is open and the list is empty: say so where the list would have been, and offer the
    // clinic signup, instead of drawing a blank page.
    return `<section class="page-panel clinic-panel" id="clinic" data-theme="clinic">
      ${clinicDirectoryCards()}
      <div class="empty-state"><strong>مفيش عيادات معتمدة لسه</strong>
      <p>أول ما نعتمد أول عيادة، هتلاقي هنا التخصص والمنطقة ومواعيد الأسبوع وتحجز ميعادك.</p>
      <button class="btn btn-primary" type="button" data-action="provider-apply">سجل عيادتك في وصلة</button></div>
    </section>`;
  }
  if (!CONFIG.clinicBookingEnabled) {
    // Booking itself stays closed on production until the reviewed booking function is applied, but the
    // section is open: it says what is happening instead of pretending the whole section is absent.
    return `<section class="page-panel clinic-panel" id="clinic" data-theme="clinic">
      ${clinicDirectoryCards()}
      <div class="empty-state"><strong>حجز العيادات بيتجهز</strong>
      <p>القسم مفتوح، وحجز الكشف هيفتح أول ما نعتمد أول عيادة. تقدر تشوف التحاليل والمستلزمات الصحية من هنا، ولو دكتور تقدر تسجل نفسك.</p>
      <button class="btn btn-primary" type="button" data-action="provider-apply">سجل كمقدم خدمة</button></div>
    </section>`;
  }
  if (CLINIC_DIRECTORY_ONLY) {
    return `<section class="page-panel clinic-panel" id="clinic" data-theme="clinic">
      ${clinicHero()}
      ${clinicDirectoryCards()}
      <div class="empty-state"><strong>الحجز أونلاين لسه مش متاح</strong>
      <p>اختار المنشأة واتصل بيها، والدفع في العيادة. لو دكتور وعايز عيادتك تظهر في الدليل، سجلها وهنعتمدها.</p>
      <button class="btn btn-primary" type="button" data-action="provider-apply">سجل عيادتك في وصلة</button></div>
    </section>`;
  }
  const disabled = state.busy || CONFIG.isPublicPreview ? "disabled" : "";
  const slotOptions = state.clinicSlots.length
    ? state.clinicSlots.map((slot) => `<option value="${escapeHTML(slot)}">${escapeHTML(formatAppointment(slot))}</option>`).join("")
    : "";
  return `
    <section class="page-panel clinic-panel" id="clinic" data-theme="clinic">
      ${clinicHero()}
      ${clinicDirectoryCards()}
      ${doctorCards()}
      <div class="section-heading" id="clinic-form"><div><span class="eyebrow">العيادات</span><h2>احجز موعد كشف</h2></div></div>
      <p>اختر الطبيب واليوم ثم الموعد. الطبيب يؤكد الموعد، ومفيش أي دفع جوه وصلة. لا تكتب بيانات صحية حساسة في الملاحظات.</p>
      <form data-form="clinic-book" novalidate>
        <label>الطبيب<select name="doctor" data-clinic-pick="doctor" required>
          <option value="">اختر الطبيب</option>
          ${state.doctors.map((d) => `<option value="${escapeHTML(d.id)}" ${d.id === state.clinicDoctorId ? "selected" : ""}>${escapeHTML(d.display_name)}${d.specialty ? " - " + escapeHTML(d.specialty) : ""}${d.clinic_fee_egp ? " - " + escapeHTML(formatEGP(d.clinic_fee_egp)) : ""}</option>`).join("")}
        </select></label>
        ${(() => { const d = state.doctors.find((x) => x.id === state.clinicDoctorId); if (!d) return ""; return d.clinic_fee_egp ? `<p class="geo-hint" data-clinic-fee>سعر الكشف عند هذا الطبيب ${escapeHTML(formatEGP(d.clinic_fee_egp))} (الدفع في العيادة).</p>` : '<p class="geo-hint" data-clinic-fee>الحجز متاح، والدفع في العيادة.</p>'; })()}
        ${state.clinicDoctorId ? clinicLocationInfo(state.clinicDoctorId) : ""}
        <label>اليوم<select name="day" data-clinic-pick="day" required>${cairoDayOptions(state.clinicDay)}</select></label>
        <label>الموعد<select name="slot" required>
          <option value="">${state.clinicDoctorId ? (state.clinicSlots.length ? "اختر الموعد" : "لا توجد مواعيد في هذا اليوم") : "اختر الطبيب أولًا"}</option>
          ${slotOptions}
        </select></label>
        <fieldset class="intake-box">
          <legend>قبل الكشف (اختياري)</legend>
          <label>اكتب شكواك<textarea name="complaint" rows="3" maxlength="1000" placeholder="مثلًا: ألم في الضهر من أسبوع، وبياخد دوا كذا"></textarea></label>
          <div class="intake-files">
            <input type="file" id="intake-images" name="intake_images" accept="image/*" multiple data-intake-files class="intake-file-input">
            <label for="intake-images" class="btn btn-outline btn-small">اختار صور (لحد ٣)</label>
            <span class="intake-file-names" data-intake-names></span>
          </div>
          <p class="geo-hint" data-intake-count>الصور بتتصغر تلقائيًا قبل الرفع.</p>
          <label class="check-row"><input type="checkbox" name="intake_consent"><span>ملفك الطبي في العيادة بيشوفه دكاترة العيادة اللي حجزت فيها.<br>الشكوى والصور بيشوفها الدكتور اللي حجزت عنده بس، وبتتحذف بعد ٣٠ يوم من انتهاء الحجز.</span></label>
        </fieldset>
        <label class="check-row"><input type="checkbox" name="terms" required><span>أوافق على <a href="/terms.html" target="_blank" rel="noopener">شروط الاستخدام</a>.</span></label>
        <label class="check-row"><input type="checkbox" name="privacy" required><span>أوافق على <a href="/privacy.html" target="_blank" rel="noopener">سياسة الخصوصية</a>.</span></label>
        <button class="btn btn-primary" type="submit" ${disabled}>احجز الموعد</button>
      </form>
    </section>`;
}

function sessionModeLabel(mode) { return mode === "online" ? "أونلاين" : "حضوري"; }

function safeMeetingUrl(value) {
  const text = String(value || "").trim();
  return /^https:\/\/[^/@\s]+(\/\S*)?$/.test(text) && text.length <= 300 ? text : "";
}

async function loadSessionLinks() {
  try { state.sessionLinks = await dataApi.getSessionLinks(); } catch { state.sessionLinks = {}; }
}

// A clinic hour written the way the doctor says it: 17:30 is «5:30 م», and 00:00 is «12:00 م».
function clinicHour12(value) {
  const text = String(value || "").slice(0, 5);
  const m = /^(\d{1,2}):(\d{2})$/.exec(text);
  if (!m) return text;
  let h = Number(m[1]);
  const suffix = h >= 12 ? "م" : "ص";
  h %= 12; if (h === 0) h = 12;
  return `${h}:${m[2]} ${suffix}`;
}

function clinicHoursLine(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return "";
  const groups = [];
  for (const row of list) {
    const start = String(row.start || row.start_time || "").slice(0, 5);
    const end = String(row.end || row.end_time || "").slice(0, 5);
    if (!start || !end) continue;
    const key = `${start}-${end}`;
    const found = groups.find((g) => g.key === key);
    if (found) found.days.push(Number(row.weekday));
    else groups.push({ key, start, end, days: [Number(row.weekday)] });
  }
  return groups.slice(0, 2).map((g) => {
    const days = [...new Set(g.days)].sort((a, b) => a - b);
    const label = days.length === 7
      ? "كل يوم"
      : days.length > 2 && days[days.length - 1] - days[0] === days.length - 1
        ? `${WEEKDAYS_AR[days[0]]}–${WEEKDAYS_AR[days[days.length - 1]]}`
        : days.map((d) => WEEKDAYS_AR[d]).filter(Boolean).join("، ");
    return `${label} · من ${clinicHour12(g.start)} لـ ${clinicHour12(g.end)}`;
  }).join(" | ");
}

// The secretary's screen. She owns the queue: one big button moves the person in front, the list under it
// is the day. Nothing medical here on purpose — no prescription, no file, no complaint, no phone number.
async function loadClinicQueue() {
  state.queueLoading = true;
  try {
    const [me, rows] = await Promise.all([
      dataApi.clinicStaffMe().catch(() => null),
      dataApi.clinicStaffQueue().catch(() => [])
    ]);
    state.queueClinic = me;
    state.queueRows = rows;
  } finally {
    state.queueLoading = false;
  }
}

// The secretary's screen, two lists and one big button. In a Shebin clinic the queue is the people
// standing in the room, not the people who booked: whoever is here is in it, in arrival order, and a
// newborn goes to the front. The people who booked and have not come yet sit in their own section.
// Nothing medical here on purpose — no prescription, no file, no complaint, and no phone but her own entry.
function queueView() {
  if (state.queueLoading && !state.queueRows) {
    return '<section class="pg queue-page"><p class="tracking-empty">بنحمّل الطابور…</p></section>';
  }
  if (!state.queueClinic) {
    return `<section class="pg queue-page"><div class="empty-state"><strong>الحساب ده مش مربوط بعيادة</strong>
      <p>اطلب من الدكتور كود الدعوة واكتبه تحت.</p>
      <form data-form="staff-join" novalidate><label>كود الدعوة<input name="code" inputmode="numeric" maxlength="6" required placeholder="123456"></label>
      <button class="btn btn-primary" type="submit">اربط حسابي بالعيادة</button></form></div></section>`;
  }
  const rows = state.queueRows || [];
  const waiting = rows.filter((r) => r.section === "waiting");
  const expected = rows.filter((r) => r.section === "expected");
  const done = rows.filter((r) => r.section === "done");
  const head = waiting[0] || null;
  const longest = waiting.reduce((max, r) => Math.max(max, Number(r.waited_minutes) || 0), 0);

  const waitingRows = waiting.map((r) => `<article class="q-row${head && r.order_id === head.order_id ? " is-head" : ""}">
      <span class="q-pos">${Number(r.queue_position) || 0}</span>
      <div class="q-body">
        <strong>${escapeHTML(r.patient_name || "مريض")}</strong>
        <span class="q-time">${r.is_walkin ? "جه من غير حجز" : "حاجز"} · واقف من ${escapeHTML(clinicSlotLabel(r.arrived_at))}${Number(r.waited_minutes) > 0 ? ` · استنى ${Number(r.waited_minutes)} دقيقة` : ""}</span>
        ${r.priority_newborn ? '<span class="pill-newborn">حديث ولادة · أولوية</span>' : ""}
      </div>
      <div class="q-actions">
        ${r.status === "in_progress" ? `<button class="btn btn-primary btn-small" type="button" data-action="q-done" data-order-id="${escapeHTML(r.order_id)}">خلص</button>` : ""}
        ${r.priority_newborn ? `<button class="btn btn-outline btn-small" type="button" data-action="q-clear-priority" data-order-id="${escapeHTML(r.order_id)}">شيل الأولوية</button>` : ""}
      </div>
    </article>`).join("");

  const expectedRows = expected.map((r) => `<article class="q-row q-row-expected">
      <div class="q-body">
        <strong>${escapeHTML(r.patient_name || "مريض")}</strong>
        <span class="q-time">حاجز ${escapeHTML(clinicSlotLabel(r.scheduled_at))} · لسه مجاش</span>
        ${r.priority_newborn ? '<span class="pill-newborn">حديث ولادة</span>' : ""}
      </div>
      <div class="q-actions">
        <button class="btn btn-outline btn-small q-arrive" type="button" data-action="q-arrive" data-order-id="${escapeHTML(r.order_id)}">وصلت</button>
      </div>
    </article>`).join("");

  const walkin = state.walkinOpen
    ? `<form class="q-walkin-form" data-form="walkin-add" novalidate>
        <label>اسم المريض<input name="name" required maxlength="60" autocomplete="off" placeholder="مثال: سيد رجب"></label>
        <label>الموبايل (اختياري)<input name="phone" inputmode="tel" maxlength="20" autocomplete="off" placeholder="01xxxxxxxxx"></label>
        <label class="q-check"><input type="checkbox" name="newborn"> حديث ولادة</label>
        <div class="q-walkin-actions">
          <button class="btn btn-primary" type="submit">ضيفه آخر الطابور</button>
          <button class="btn btn-outline" type="button" data-action="walkin-cancel">إلغاء</button>
        </div>
      </form>`
    : '<button class="q-walkin-open" type="button" data-action="walkin-open">+ مريض جه من غير حجز</button>';

  return `
    <section class="pg queue-page">
      <div class="q-head">
        <span class="hero-kicker">${escapeHTML(state.queueClinic.clinic_name || "العيادة")}</span>
        <h1>طابور النهارده</h1>
        <p class="q-sub">${escapeHTML(state.queueClinic.doctor_name || "")}${state.queueClinic.staff_name ? " · " + escapeHTML(state.queueClinic.staff_name) : ""}</p>
      </div>
      <div class="q-stats">
        <div><strong>${waiting.length}</strong><span>واقفين</span></div>
        <div><strong>${expected.length}</strong><span>متوقعين</span></div>
        <div><strong>${done.length}</strong><span>خلصوا</span></div>
      </div>
      ${head ? `<div class="q-next">
        <span class="q-next-label">اللي عليه الدور</span>
        <strong class="q-next-name">${escapeHTML(head.patient_name || "مريض")}</strong>
        <span class="q-next-meta">واقف من ${escapeHTML(clinicSlotLabel(head.arrived_at))}${head.priority_newborn ? " · حديث ولادة" : ""}</span>
        <button class="q-next-btn" type="button" data-action="q-call">نادي</button>
        <span class="q-next-hint">${head.status === "in_progress" ? "بينادي نفس المريض تاني" : "بينادي اللي واقف اللي عليه الدور"}</span>
      </div>` : `<div class="empty-state"><strong>مفيش حد واقف في الطابور دلوقتي</strong><p>اللي يحجز ويوصل هيتحط هنا لوحده.</p></div>`}
      <div class="section-heading"><div><h2>في الطابور</h2></div><span class="section-aside">${waiting.length}</span></div>
      <div class="q-list">${waitingRows || '<p class="tracking-empty">مفيش حد واقف لسه. دوست «وصلت» على أي حاجز وهو بيدخل الطابور.</p>'}</div>
      <div class="section-heading"><div><h2>متوقعين النهارده</h2></div><span class="section-aside">${expected.length}</span></div>
      <div class="q-list">${expectedRows || '<p class="tracking-empty">مفيش حجوزات لسه مجاتش النهارده.</p>'}</div>
      <p class="q-expected-note">الحاجز اللي لسه مجاش مش في الطابور. أول ما تدوسي «وصلت» بيدخل آخر الطابور، ولو حديث ولادة بيطلع فوق.</p>
      ${walkin}
      ${done.length ? `<p class="q-done-line">${done.length} خلصوا النهارده · أطول انتظار ${longest} دقيقة</p>` : ""}
    </section>`;
}

// A slot on a phone reads like a clock, not like a database: «5:30 م», Latin digits, no leading zero.
function clinicSlotLabel(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false }).format(d).split(":");
  let h = Number(parts[0]);
  const m = parts[1];
  const suffix = h >= 12 ? "م" : "ص";
  h %= 12; if (h === 0) h = 12;
  return `${h}:${m} ${suffix}`;
}

// A month the patient can read: one grid, today onwards, the past greyed out and a tapped day loading its times.
function clinicCalendarHtml() {
  const today = cairoDay(0);
  const month = /^\d{4}-\d{2}$/.test(state.calMonth) ? state.calMonth : today.slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  // Arabic month name with Latin digits: the year in Arabic-Indic digits flips inside an RTL line.
  const monthName = new Intl.DateTimeFormat("ar-EG", { month: "long", timeZone: "Africa/Cairo" }).format(new Date(Date.UTC(y, m - 1, 1)));
  const monthLabel = `${monthName} ${y}`;
  const canBack = month > today.slice(0, 7);
  let cells = "";
  for (let i = 0; i < firstDow; i += 1) cells += '<span class="cal-blank"></span>';
  for (let day = 1; day <= daysInMonth; day += 1) {
    const iso = `${month}-${String(day).padStart(2, "0")}`;
    const past = iso < today;
    const active = iso === state.clinicDay;
    cells += `<button type="button" class="cal-day${active ? " is-active" : ""}" data-action="cal-day" data-day="${iso}"${past ? " disabled" : ""}>${day}</button>`;
  }
  return `<div class="cal">
    <div class="cal-head">
      <button type="button" class="cal-nav" data-action="cal-prev"${canBack ? "" : " disabled"} aria-label="الشهر السابق">‹</button>
      <strong>${escapeHTML(monthLabel)}</strong>
      <button type="button" class="cal-nav" data-action="cal-next" aria-label="الشهر الجاي">›</button>
    </div>
    <div class="cal-grid cal-dows">${["أحد", "اثن", "ثلا", "أرب", "خمي", "جمع", "سبت"].map((d) => `<span>${escapeHTML(d)}</span>`).join("")}</div>
    <div class="cal-grid">${cells}</div>
  </div>`;
}

// The day's free times, folded by the hour. A five-minute visit fills seventy-eight slots in a day,
// and seventy-eight squares on a phone is a page nobody reads: one line per hour, opened on tap.
function clinicSlotsHtml() {
  const slots = state.clinicSlots || [];
  if (!slots.length) return '<p class="geo-hint">مفيش مواعيد متاحة في اليوم ده. جرّب يوم تاني.</p>';
  const hourOf = (iso) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", hour12: false }).format(new Date(iso)));
  const hours = [];
  for (const slot of slots) {
    const h = hourOf(slot);
    const found = hours.find((x) => x.hour === h);
    if (found) found.slots.push(slot);
    else hours.push({ hour: h, slots: [slot] });
  }
  // The first hour opens on its own, so the patient sees times without an extra tap.
  const openHour = state.openHour === "" || state.openHour === undefined ? hours[0].hour : state.openHour;
  return hours.map((group) => {
    const open = group.hour === openHour;
    const last = group.slots[group.slots.length - 1];
    const range = `${clinicSlotLabel(group.slots[0]).replace(/ (ص|م)$/, "")} – ${clinicSlotLabel(last)}`;
    return `<div class="slot-hour${open ? " is-open" : ""}">
      <button type="button" class="slot-hour-head" data-action="slot-hour" data-hour="${group.hour}">
        <span>${escapeHTML(range)}</span><em>${group.slots.length} ميعاد</em>
      </button>
      ${open ? `<div class="slot-grid">${group.slots.map((slot) => `<button type="button" class="slot${state.pickedSlot === slot ? " is-active" : ""}" data-action="pick-slot" data-slot="${escapeHTML(slot)}">${clinicSlotLabel(slot).replace(/ (ص|م)$/, "")}</button>`).join("")}</div>` : ""}
    </div>`;
  }).join("");
}

// The clinic's own page: one link a doctor can open on his phone. It says what the clinic is, when it
// opens, and the free times — the fee is only shown when the doctor actually set one. A preview clinic
// says so in one quiet line, because the page is his to look at before anyone else does.
// The sheet carries the clinic's address and number when the doctor's own record has them: a pharmacist
// needs a place and a phone to call, and they are never invented — empty stays empty.
function withClinicContact(data, contact) {
  if (!data) return data;
  const p = contact || state.providerRecord || {};
  return { ...data, clinic_address: data.clinic_address || p.address || "", clinic_phone: data.clinic_phone || p.phone || "" };
}

function doctorPageView() {
  if (state.doctorLoading) return '<section class="pg doctor-page"><p class="tracking-empty">بنحمّل صفحة العيادة…</p></section>';
  const d = state.doctorPage;
  if (!d) {
    // Never a not-found while the page is still on its way: a visitor reads that as «the link is dead».
    // And never one before we even know which clinic was asked for — the boot hands us the link a beat
    // after the screen opens, and the old code turned that beat into «الصفحة دي مش موجودة».
    if (!state.doctorSlug || state.doctorLoading || (Date.now() - (state.doctorStartedAt || 0) < 10000)) {
      return '<section class="pg doctor-page"><p class="tracking-empty">بنحمّل صفحة العيادة…</p></section>';
    }
    return `<section class="pg doctor-page"><div class="empty-state"><strong>الصفحة دي مش موجودة</strong>
      <p>اتأكد من اللينك اللي وصلك.</p>
      <button class="btn btn-primary" type="button" data-action="retry-doctor-page">جرّب تاني</button>
      <a class="btn btn-outline" href="/">رجوع لوصلة</a></div></section>`;
  }
  const hours = clinicHoursLine(d.hours);
  const fee = d.clinic_fee_egp !== null && Number.isFinite(Number(d.clinic_fee_egp)) && Number(d.clinic_fee_egp) > 0
    ? formatEGP(d.clinic_fee_egp) : "";
  const slotOptions = state.clinicSlots.length
    ? state.clinicSlots.map((slot) => `<option value="${escapeHTML(slot)}">${escapeHTML(new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit" }).format(new Date(slot)))}</option>`).join("")
    : "";
  const previewNote = d.preview_only
    ? '<p class="doctor-preview-note">معاينة غير منشورة — بتتفتح باللينك ده بس.</p>'
    : "";
  return `
    <section class="pg doctor-page" data-theme="clinic">
      <div class="doctor-page-head">
        ${d.photo_url ? `<img class="doctor-page-photo" src="${escapeHTML(d.photo_url)}" alt="${escapeHTML(d.display_name)}" width="96" height="96" loading="eager">` : ""}
        <h1>${escapeHTML(d.display_name)}</h1>
        <p class="doctor-spec">${escapeHTML(d.specialty || "طبيب")}${d.area ? ` · ${escapeHTML(d.area)}` : ""}</p>
        ${d.address ? `<p class="doctor-address">${escapeHTML(d.address)}</p>` : ""}
        <p class="doctor-hours">${hours ? escapeHTML(hours) : "مواعيد العيادة لسه مش منشورة"}</p>
        <p class="doctor-fee">${fee ? `سعر الكشف: ${escapeHTML(fee)} · الدفع في العيادة` : "الدفع في العيادة"}</p>
        ${d.phone ? `<a class="btn btn-primary doctor-call" href="tel:${escapeHTML(d.phone)}">اتصل بالعيادة · ${escapeHTML(d.phone)}</a>` : ""}
        ${previewNote}
      </div>
      <div class="section-heading" id="clinic-form"><div><span class="eyebrow">الحجز</span><h2>احجز ميعادك</h2></div></div>
      <p>اختار اليوم والموعد. الموعد بيتأكد من العيادة، ومفيش أي دفع جوه وصلة.</p>
      <form data-form="clinic-book" novalidate>
        <input type="hidden" name="doctor" value="${escapeHTML(d.id)}">
        <input type="hidden" name="slot" value="${escapeHTML(state.pickedSlot || "")}">
        <div class="cal-wrap">${clinicCalendarHtml()}</div>
        <label class="check-row newborn-row"><input type="checkbox" name="newborn"><span><strong>حديث ولادة — أقل من ٤٠ يوم</strong><br>الطفل الصغير بيدخل قبل اللي حاجز، عشان ميستناش وسط أطفال مرضى.</span></label>
        <div class="slots-wrap">${clinicSlotsHtml()}</div>
        <fieldset class="intake-box">
          <legend>قبل الكشف (اختياري)</legend>
          <label>اكتب شكواك<textarea name="complaint" rows="3" maxlength="1000" placeholder="مثلًا: سخونية من يومين وكحة"></textarea></label>
          <div class="intake-files">
            <input type="file" id="doctor-intake-images" name="intake_images" accept="image/*" multiple data-intake-files class="intake-file-input">
            <label for="doctor-intake-images" class="btn btn-outline btn-small">اختار صور (لحد ٣)</label>
            <span class="intake-file-names" data-intake-names></span>
          </div>
          <label class="check-row"><input type="checkbox" name="intake_consent"><span>الشكوى والصور بيشوفها الدكتور اللي حجزت عنده بس، وبتتحذف بعد ٣٠ يوم من انتهاء الحجز.</span></label>
        </fieldset>
        <label class="check-row"><input type="checkbox" name="terms" required><span>أوافق على <a href="/terms.html" target="_blank" rel="noopener">شروط الاستخدام</a>.</span></label>
        <label class="check-row"><input type="checkbox" name="privacy" required><span>أوافق على <a href="/privacy.html" target="_blank" rel="noopener">سياسة الخصوصية</a>.</span></label>
        <button class="btn btn-primary" type="submit" ${state.busy ? "disabled" : ""}>احجز الموعد</button>
      </form>
    </section>`;
}

// The teacher's own page: the one link he can put in a WhatsApp status. «حضوري في شبين» comes first because
// that is the thing an online course platform cannot say. Price, subject, stage and area are all readable
// before anyone calls. The rating line never invents a number: with no real reviews it says «جديد على وصلة».
function teacherPageView() {
  if (state.teacherLoading) {
    return '<section class="pg teacher-page"><p class="tracking-empty">بنحمّل صفحة المدرس…</p></section>';
  }
  const t = state.teacherPage;
  if (!t) {
    // A deep link can lose its first read (a cold REST cache, a dropped connection). One quiet retry,
    // then the honest empty state, so a visitor never lands on «مش موجود» because of a first-request hiccup.
    if (state.teacherSlug && !state.teacherRetried) {
      state.teacherRetried = true;
      setTimeout(() => { if (state.view === "teacher" && !state.teacherPage) applyRoute({ view: "teacher", teacher: state.teacherSlug }); }, 700);
      return '<section class="pg teacher-page"><p class="tracking-empty">بنحمّل صفحة المدرس…</p></section>';
    }
    return `<section class="pg teacher-page">
      <div class="empty-state"><strong>المدرس مش موجود</strong>
      <p>الرابط ممكن يكون قديم، أو الحساب لسه مستني اعتماد وصلة.</p>
      <button class="btn btn-primary" type="button" data-action="sector" data-sector="education">شوف كل المدرسين</button></div>
    </section>`;
  }
  const hours = weeklyHoursText(t.hours);
  const reviews = Number(t.rating_count) || 0;
  const ratingLine = reviews > 0 && t.rating_avg !== null && t.rating_avg !== undefined
    ? `${Number(t.rating_avg).toFixed(1)} من ٥ · ${reviews} تقييم`
    : "جديد على وصلة";
  const students = Number(t.students_count) || 0;
  const price = Number(t.price_egp) > 0 ? `${formatEGP(t.price_egp)} للحصة` : "السعر يتفق عليه";
  const sent = state.teacherRequestSent;
  return `<section class="pg teacher-page" data-theme="education">
    <span class="teacher-inperson">حضوري في شبين</span>
    <h1>${escapeHTML(t.display_name)}</h1>
    <p class="teacher-teaches">${escapeHTML(t.teaches || "مدرس")}</p>
    <div class="teacher-facts">
      <div><span>المنطقة</span><strong>${escapeHTML(t.area || "شبين القناطر")}</strong></div>
      <div><span>السعر</span><strong>${escapeHTML(price)}</strong></div>
      <div><span>المواعيد</span><strong>${hours ? escapeHTML(hours) : "لسه مش منشورة"}</strong></div>
      <div><span>التقييم</span><strong data-teacher-rating>${escapeHTML(ratingLine)}</strong></div>
      ${students > 0 ? `<div><span>الطلبة</span><strong>${students} طالب حضر معاه</strong></div>` : ""}
    </div>
    <p class="geo-hint">الدفع مع المدرس مباشرة. وصلة بتوصلك بيه وبس.</p>
    <form data-form="teacher-request" novalidate>
      <label>اسمك<input name="name" required minlength="2" maxlength="60" placeholder="اسمك"></label>
      <label>رقم موبايلك<input name="phone" type="tel" inputmode="tel" dir="ltr" required placeholder="01XXXXXXXXX"></label>
      <label>محتاج إيه<textarea name="wants" rows="3" required minlength="2" maxlength="400" placeholder="مثال: عايز دروس رياضيات لإعدادي مرتين في الأسبوع"></textarea></label>
      <button class="btn btn-primary btn-block" type="submit" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>ابعت الطلب للمدرس</button>
    </form>
    ${sent ? `<p class="notice" role="status">${escapeHTML(sent)}</p>` : ""}
    <button class="btn btn-outline btn-block" type="button" data-action="sector" data-sector="education">شوف كل المدرسين</button>
  </section>`;
}

function educationSection() {
  if (sectorComingSoon("education")) return comingSoonPanel("التعليم", "education-unavailable");
  const teachers = teacherCards();
  const hasSessions = Array.isArray(state.sessions) && (state.sessions.length > 0 || (state.enrollments || []).length > 0);
  if (!teachers && !hasSessions) {
    // Same rule as the clinic: the section says what is missing where the list would be, and offers the
    // teacher signup, instead of drawing a blank page.
    return `<section class="page-panel education-panel" id="education">
      <div class="empty-state"><strong>مفيش مدرسين معتمدين لسه</strong>
      <p>أول ما نعتمد أول مدرس، هتلاقي هنا المادة والمنطقة ومواعيد التدريس في الأسبوع.</p>
      <button class="btn btn-primary" type="button" data-action="provider-apply">سجل كمدرس في وصلة</button></div>
    </section>`;
  }
  const disabled = state.busy || CONFIG.isPublicPreview ? "disabled" : "";
  const liveEnrollments = (state.enrollments || []).filter((e) => e.status === "booked" && e.session?.title);
  const enrolledIds = new Set(liveEnrollments.map((e) => e.session_id));
  const open = pagedRows("sessions", state.sessions, (item) => `
    <article class="order-card">
      <div class="order-card-top"><strong>${escapeHTML(item.title)}</strong><span class="status-pill">${escapeHTML(sessionModeLabel(item.mode))}</span></div>
      <div class="order-name">${escapeHTML(item.subject)} · ${escapeHTML(item.teacher?.display_name || "مدرس")}</div>
      ${item.course_id ? `<p class="deposit-note">ضمن الدورة: ${escapeHTML(item.course?.title || "")}. الحجز لمن سجل في الدورة فقط.</p>` : ""}
      <div class="order-meta"><span>${escapeHTML(formatAppointment(item.starts_at))} · ${escapeHTML(item.duration_min)} دقيقة</span>${item.course_id ? "" : `<strong>${escapeHTML(formatEGP(item.price_egp))}</strong>`}</div>
      ${item.course_id ? "" : '<p class="deposit-note">بتدفع للمدرس على طول. مفيش أي دفع جوه وصلة.</p>'}
      <div class="order-card-actions">${enrolledIds.has(item.id)
        ? '<span class="status-pill">أنت مسجل</span>'
        : `<button class="btn btn-primary btn-small" data-action="enroll-session" data-session-id="${escapeHTML(item.id)}" ${disabled}>سجل في الحصة</button>`}</div>
    </article>`);
  const mine = pagedRows("enrollments", liveEnrollments, (e) => `
    <article class="order-card" id="session-${escapeHTML(e.session_id)}">
      <div class="order-card-top"><strong>${escapeHTML(e.session?.title || "حصة")}</strong><span class="status-pill">مسجل</span></div>
      <div class="order-meta"><span>${escapeHTML(e.session?.starts_at ? formatAppointment(e.session.starts_at) : "")}</span></div>
      ${e.status === "booked" && safeMeetingUrl(state.sessionLinks?.[e.session_id]) ? `<p class="deposit-note">الرابط من المدرس ويفتح خدمة خارج وصلة.</p><div class="order-card-actions"><a class="btn btn-primary btn-small session-link" href="${escapeHTML(safeMeetingUrl(state.sessionLinks[e.session_id]))}" target="_blank" rel="noopener noreferrer">فتح رابط الحصة</a></div>` : ""}
      <div class="order-card-actions"><button class="btn btn-outline btn-small" data-action="cancel-enrollment" data-enrollment-id="${escapeHTML(e.id)}" ${disabled}>إلغاء التسجيل</button></div>
    </article>`);
  return `
    <section class="page-panel education-panel" id="education">
      <div class="section-heading"><div><span class="eyebrow">التعليم</span><h2>حصص ودروس</h2></div></div>
      <p>التسجيل يتطلب موافقتك على الشروط والخصوصية. الإلغاء متاح قبل الحصة بساعتين على الأقل.</p>
      ${teachers}
      ${mine ? `<h3>تسجيلاتي</h3><div class="orders-list">${mine}</div>` : ""}
      ${open ? `<h3>حصص متاحة</h3><div class="orders-list">${open}</div>` : '<p class="tracking-empty">مفيش حصص متاحة دلوقتي.</p>'}
    </section>`;
}

async function loadMedicalNotes() {
  state.medicalNotes = null;
  state.doctorFile = null;
  state.clinicFile = null;
  state.clinicFollowups = null;
  state.myFollowups = null;
  try { state.medicalNotes = await dataApi.getMedicalNotes(); } catch { state.medicalNotes = null; }
  if (state.profile?.role === "doctor") {
    try { state.clinic = await dataApi.getClinicStats(); } catch { state.clinic = null; }
  } else {
    state.clinic = null;
  }
  state.doctorProcedures = null;
  if (state.profile?.role === "doctor") {
    try { state.doctorProcedures = await dataApi.getDoctorProcedures(); } catch { state.doctorProcedures = null; }
  }
}

function doctorProcedureRecordSection() {
  if (state.profile?.role !== "doctor") return "";
  const rows = (state.providerOrders || []).filter((o) => o.sector === "clinic" && ["in_progress", "done"].includes(o.status)).slice(0, 6);
  if (!rows.length) return "";
  return `<section class="page-panel"><div class="section-heading"><div><span class="eyebrow">العيادة</span><h2>تسجيل إجراءات الزيارة</h2></div></div>
    <p class="geo-hint">علّم كل إجراء: اتعمل ولا اتلغى. المبالغ مش بتتحدد من هنا.</p>
    ${rows.map((o) => {
      const list = state.doctorOrderProcedures[o.id];
      const body = list === undefined
        ? `<button class="btn btn-outline btn-small" data-action="doctor-load-procedures" data-order-id="${escapeHTML(o.id)}">عرض إجراءات الحجز</button>`
        : !Array.isArray(list)
          ? '<p class="form-error">تعذر تحميل إجراءات الحجز.</p>'
          : list.length === 0
            ? '<p class="tracking-empty">مفيش إجراءات مضافة على الحجز ده.</p>'
            : `${list.map((p) => {
                const name = p.procedure?.name || p.referral_label || "إجراء";
                if (p.status !== "confirmed") return `<div class="order-meta"><span>${escapeHTML(name)} — ${escapeHTML(p.status === "performed" ? "منفَّذ" : p.status === "cancelled" ? "ملغي" : p.status)}</span></div>`;
                return `<div class="check-row"><span>${escapeHTML(name)}</span><label><input type="radio" name="p_${escapeHTML(p.id)}" value="performed" checked> منفَّذ</label><label><input type="radio" name="p_${escapeHTML(p.id)}" value="cancelled"> ملغي</label></div>`;
              }).join("")}<button class="btn btn-primary btn-small" data-action="doctor-save-procedures" data-order-id="${escapeHTML(o.id)}" ${state.providerSaving || CONFIG.isPublicPreview ? "disabled" : ""}>حفظ نتيجة الزيارة</button>`;
      return `<article class="order-card"><div class="order-card-top"><strong>${escapeHTML(o.ref || "")}</strong><span class="status-pill">${escapeHTML(statusLabel(o.status))}</span></div>${body}</article>`;
    }).join("")}</section>`;
}

function doctorProceduresSection() {
  if (state.profile?.role !== "doctor" || !Array.isArray(state.doctorProcedures)) return "";
  const labels = { performed: "منفَّذة", cancelled: "ملغية", confirmed: "بانتظار تسجيل الطبيب" };
  const rows = state.doctorProcedures.slice(0, 20).map((p) => {
    const name = p.procedure?.name || p.referral_label || "إجراء";
    const when = p.performed_at || p.decided_at || p.created_at;
    return `<article class="order-card"><div class="order-card-top"><strong>${escapeHTML(name)}</strong><span class="status-pill">${escapeHTML(labels[p.status] || statusLabel(p.status))}</span></div><div class="order-meta"><span>${when ? escapeHTML(formatAppointment(when)) : ""}</span></div></article>`;
  }).join("");
  return `<section class="page-panel"><div class="section-heading"><div><span class="eyebrow">العيادة</span><h2>إجراءاتي</h2></div></div><p class="geo-hint">آخر 20 إجراء على حجوزاتك وحالتها، من غير تفاصيل طبية إضافية.</p>${rows || '<p class="tracking-empty">مفيش إجراءات مسجَّلة لسه.</p>'}</section>`;
}

// notifications.info carries a short status code from the database (new, confirmed, done...), never a
// sentence. The bell and the toast say it in Arabic, and a code we do not know falls back to the
// notification's own line instead of printing the raw value at the customer or the provider.
const NOTIFICATION_STATUS_TEXT = Object.freeze({
  new: "تم استلام الطلب.",
  quoted: "السعر جاهز للموافقة.",
  confirmed: "تم تأكيد الطلب.",
  in_progress: "الطلب جارٍ التنفيذ.",
  out_for_delivery: "الطلب في الطريق.",
  done: "تم إتمام الطلب.",
  cancelled: "تم إلغاء الطلب.",
  pending: "الطلب قيد المراجعة.",
  accepted: "تم قبول الطلب.",
  preparing: "الطلب قيد التجهيز.",
  assigned: "تم تعيين مقدم الخدمة.",
  picked_up: "تم الاستلام من المرسل.",
  delivered: "تم التسليم."
});

const NOTIFICATION_CODE_KINDS = new Set(["order_status", "delivery_status"]);

// A follow-up notification carries "clinic|YYYY-MM-DD"; it prints as one Arabic sentence instead.
function formatDayMonth(value) {
  const date = new Date(String(value || ""));
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "long" }).format(date);
}

function followUpNotificationTitle(notification) {
  const [who, due] = String((notification && notification.info) || "").split("|");
  const day = formatDayMonth(due);
  const clinic = (who || "").trim() || "العيادة";
  return day ? `${clinic} حددتلك متابعة يوم ${day}.` : `${clinic} حددتلك متابعة.`;
}

function notificationInfoLine(notification) {
  if (notification && notification.kind === "clinic_followup") return "";
  const code = String((notification && notification.info) || "").trim();
  if (!code) return "";
  if (NOTIFICATION_CODE_KINDS.has(notification.kind)) return NOTIFICATION_STATUS_TEXT[code] || "";
  return code;
}

const NOTIFICATION_TEXT = {
  provider_signup: "مقدم خدمة جديد سجل بكود دعوة ومستني موافقة.",
  provider_approved: "مقدم خدمة اتوافق عليه.",
  provider_no_phone: "سجل رقم موبايلك عشان نكلمك لو الطلب محتاج متابعة.",
  provider_rejected: "مقدم خدمة اترفض.",
  order_status: "حالة طلبك اتغيرت. افتح الطلب لتشوف التفاصيل.",
  support_reply: "فريق وصلة رد على رسالتك.",
  custom_new: "وصلنا طلبك الخاص، بنسعّره وبنرجعلك.",
  custom_status: "حالة طلبك الخاص اتغيرت. افتحه تشوف التفاصيل.",
  custom_quoted: "السعر جاهز — افتح طلبك ووافق أو ارفض.",
  custom_accepted: "سجلنا موافقتك على السعر، وهنأكد الطلب.",
  custom_confirmed: "الطلب اتأكد وهنبدأ التنفيذ.",
  custom_bought: "اشتريناه وبنجهزه للتوصيل.",
  custom_out_for_delivery: "طلبك خرج مع المندوب.",
  custom_delivered: "طلبك وصل لباب البيت.",
  custom_closed: "الطلب اتقفل.",
  custom_cancelled: "الطلب اتلغى — لو ده مش صح كلمنا.",
  custom_refused: "الطلب اترفض — كلمنا لو محتاج توضيح.",
  order_scheduled: "موعد طلبك اتحدد أو اتغير. افتح الطلب لتشوف الموعد.",
  change_request_applied: "تم تنفيذ طلبك.",
  change_request_declined: "تمت مراجعة طلبك بدون تغيير.",
  delivery_status: "حالة طلب التوصيل اتغيرت.",
  delivery_new: "طلب توصيل جديد في انتظار تعيين مندوب.",
  delivery_assigned: "تم إسناد طلب توصيل لك. افتح توصيلاتي.",
  provider_new_order: "طلب جديد:",
  order_unassigned: "طلب جديد من غير محل — وزّعه من لوحة التشغيل.",
  order_waiting: "طلب مستني ردك من أكتر من ساعتين — افتح لوحة التشغيل ورد عليه.",
  channel_health: "قناة التنبيه واقعة — افتح صحة التنبيهات في لوحة التشغيل.",
  prescription_quote: "وصلك رد جديد على أحد طلباتك.",
  prescription_quote_revised: "تم تعديل رد على أحد طلباتك.",
  session_cancelled: "تم إلغاء إحدى حصصك.",
  session_link: "المدرس أضاف أو غيّر رابط إحدى حصصك.",
  doctor_note: "الدكتور أضاف ملاحظة على أحد حجوزاتك.",
  clinic_followup: "العيادة حددتلك متابعة. افتح الحجز تشوف اليوم.",
  course_changed: "حصل تغيير في إحدى الدورات المسجل فيها.",
  lab_status: "حالة أحد طلباتك اتغيرت.",
  lab_result_ready: "في نتيجة جاهزة لأحد طلباتك.",
  return_update: "فيه تحديث على طلب مرتجع. افتحه من طلباتي أو من لوحتك."
};

const NOTIFICATION_TARGET = {
  delivery_status: "delivery",
  delivery_new: "delivery",
  delivery_assigned: "delivery",
  prescription_quote: "rx",
  prescription_quote_revised: "rx",
  session_cancelled: "session",
  session_link: "session",
  course_changed: "course",
  lab_status: "lab",
  lab_result_ready: "lab",
  return_update: "return"
};

function notificationTargetLabel(n) {
  const type = NOTIFICATION_TARGET[n.kind];
  if (type === "delivery") return (state.deliveries || []).find((d) => d.id === n.ref_id)?.ref || "";
  if (type === "rx") { const r = (state.prescriptions || []).find((x) => x.id === n.ref_id); return r?.created_at ? `طلب ${formatDate(r.created_at)}` : ""; }
  if (type === "lab") { const r = (state.labRequests || []).find((x) => x.id === n.ref_id); return r?.created_at ? `طلب ${formatDate(r.created_at)}` : ""; }
  if (type === "course") return (state.courses || []).find((c) => c.id === n.ref_id)?.title || "";
  if (type === "session") return (state.enrollments || []).find((e) => e.session_id === n.ref_id)?.session?.title || "";
  if (type === "return") return (state.returns || []).find((r) => r.id === n.ref_id)?.order_ref || "";
  return "";
}

// The text follows the order's current status, so a late reader never sees an outdated claim.
function orderStatusNotificationText(order) {
  const isStore = order?.sector === "store" && order.product_id != null;
  switch (order?.status) {
    case "confirmed": return isStore ? "التاجر قبل طلبك." : "تم تأكيد طلبك.";
    case "cancelled":
      if (order.cancelled_by === "customer") return "تم إلغاء طلبك بناءً على طلبك.";
      if (isStore && order.cancelled_by === "provider") return "التاجر اعتذر عن الطلب.";
      if (order.cancelled_by === "staff") return "تم إلغاء طلبك لعدم توفر التاجر. لو حابب، تقدر تطلب تاني في أي وقت.";
      return "تم إلغاء طلبك.";
    case "in_progress": return "طلبك قيد التنفيذ.";
    case "done": return "تم إتمام طلبك.";
    default: return null;
  }
}

// Where each notification kind opens, by the role that receives it.
const NOTIF_ORDER_KINDS = ["order_status", "order_scheduled", "change_request_applied", "change_request_declined", "doctor_note", "clinic_followup", "return_update"];
const NOTIF_PROVIDER_KINDS = ["provider_signup", "provider_approved", "provider_rejected"];

function flashCard(card) {
  card.style.scrollMarginTop = "110px";
  card.scrollIntoView({ behavior: "smooth", block: "start" });
  card.classList.add("notification-target");
  setTimeout(() => card.classList.remove("notification-target"), 2500);
}

async function openOrderCard(orderId) {
  let card = document.getElementById(`order-${orderId}`);
  if (!card && orderId) {
    const fetched = await dataApi.getOrder(orderId);
    if (fetched && !(state.myOrders || []).some((o) => o.id === fetched.id)) state.myOrders = [fetched, ...(state.myOrders || [])];
    if (fetched) {
      const need = (state.myOrders || []).findIndex((o) => o.id === orderId) + 1;
      if (need > (state.ordersLimit || ORDERS_PAGE_SIZE)) state.ordersLimit = need;
      render();
      await new Promise((r) => setTimeout(r, 60));
      card = document.getElementById(`order-${orderId}`);
    }
  }
  if (!card) throw new Error("الطلب مش ظاهر في القائمة.");
  flashCard(card);
}

async function openNotification(nid, kind, ref, orderIdHint) {
  const n = (state.notifications || []).find((x) => x.id === nid);
  if (n && !n.read_at) {
    n.read_at = new Date().toISOString();
    try { await dataApi.markNotificationRead(nid); } catch { /* the tap still opens the item; the dot clears on the next full read */ }
  }
  const role = state.profile?.role;
  const staffRole = ["staff", "admin"].includes(role);
  const providerRole = ["doctor", "technician", "teacher", "courier", "merchant"].includes(role);
  state.menuOpen = false;
  // A reply to a support ticket opens the support page, where the ticket and its answer live.
  if (kind === "support_reply") {
    state.view = "support";
    state.support = { ...supportState(), tickets: null, replies: null };
    render();
    await new Promise((r) => setTimeout(r, 60));
    const box = document.getElementById("support-ticket");
    if (box) { box.style.scrollMarginTop = "110px"; box.scrollIntoView({ behavior: "smooth", block: "start" }); }
    return;
  }
  state.view = role === "customer" ? "orders" : staffRole ? "operations" : providerRole ? "provider" : state.view;
  if (role === "customer") { try { await refreshMyOrders(); } catch { render(); } } else render();
  await new Promise((r) => setTimeout(r, 80));
  let card = null;
  let miss = "العنصر ده مش متاح دلوقتي (اتلغى أو اتقفل).";
  if (String(kind).startsWith("custom_")) {
    const el = document.getElementById("custom-tracker");
    if (el) { el.scrollIntoView({ block: "start" }); flashCard(el); return; }
    render();
    throw new Error("طلبك الخاص فوق في «طلباتي الخاصة».");
  }
  if (NOTIF_PROVIDER_KINDS.includes(kind)) {
    card = document.getElementById(`provider-${ref}`) || document.getElementById("join-requests");
    if (card?.id === "join-requests") showToast("مقدم الخدمة ده اتعالج خلاص ومفيش طلب مستني.", "info");
  } else if (kind === "provider_new_order") {
    card = document.querySelector(`[data-order-id="${CSS.escape(ref)}"].mo-card`) || document.getElementById(`porder-${ref}`) || document.getElementById("merchant-orders");
  } else if (NOTIF_ORDER_KINDS.includes(kind)) {
    const ret = kind === "return_update" ? (state.returns || []).find((r) => r.id === ref) : null;
    const oid = orderIdHint || ret?.order_id || ref;
    if (role === "customer") { await openOrderCard(oid); return; }
    card = document.getElementById(`ops-order-${oid}`) || document.getElementById(`porder-${oid}`) || document.getElementById(`order-${oid}`);
  } else if (NOTIFICATION_TARGET[kind]) {
    card = document.getElementById(`${NOTIFICATION_TARGET[kind]}-${ref}`);
    if (kind === "session_cancelled") miss = "الحصة دي اتلغت ومش ظاهرة في تسجيلاتك.";
    if (kind === "course_changed") miss = "الدورة دي مش ظاهرة دلوقتي (اتخفت أو اتقفلت).";
  }
  if (!card) { render(); throw new Error(miss); }
  flashCard(card);
}

function notificationItem(n) {
  const order = (state.myOrders || []).find((o) => o.id === n.ref_id);
  const targetType = NOTIFICATION_TARGET[n.kind];
  const targetLabel = targetType ? notificationTargetLabel(n) : "";
  // No identifier is printed when the row it points at is not loaded: a uuid fragment is not a reference
  // a person can use, and it reads like a raw database value.
  const ref = order ? escapeHTML(order.ref || "") : escapeHTML(targetLabel);
  // A notification may carry its own line (a new order names the product, the amount and what to do).
  // A status kind says the change in Arabic, never the raw status code the database stored.
  const label = NOTIFICATION_TEXT[n.kind] || "عندك تنبيه جديد";
  const infoLine = notificationInfoLine(n);
  const statusLine = (n.kind === "order_status" && orderStatusNotificationText(order)) || (NOTIFICATION_CODE_KINDS.has(n.kind) ? infoLine : "");
  const title = n.kind === "clinic_followup" ? followUpNotificationTitle(n) : (statusLine || (infoLine ? `${label} ${infoLine}`.trim() : label));
  // A return notification names the return, so the order to open comes from the return itself; the
  // open-order handler fetches that order by id when the list has not loaded it.
  const ret = n.kind === "return_update" ? (state.returns || []).find((r) => r.id === n.ref_id) : null;
  const orderId = order?.id || ret?.order_id || "";
  const attrs = `data-action="notif-open" data-nid="${escapeHTML(n.id)}" data-kind="${escapeHTML(n.kind)}" data-ref="${escapeHTML(n.ref_id || "")}" data-order-id="${escapeHTML(orderId)}"`;
  return `<article class="order-card nc${n.read_at ? "" : " notification-unread"}" ${attrs} role="button" tabindex="0"><span class="nc-dot" aria-hidden="true"></span><div class="nc-body"><strong>${escapeHTML(title)}</strong><span class="nc-when">${escapeHTML(shortWhen(n.created_at))}</span></div><span class="nc-link" aria-hidden="true">فتح ›</span></article>`;
}

// Opt-in device alerts. Hidden unless a VAPID public key is configured and the browser supports push, so today it renders nothing.
function pushSection() {
  const role = state.profile?.role;
  const staff = ["merchant", "admin"].includes(role);
  // A patient is asked once he has an appointment worth being reminded about, never on a first visit,
  // and never again after his browser refused: the refusal is the answer, not a pause.
  const upcoming = (state.myOrders || []).some((o) => o.sector === "clinic" && o.scheduled_at
    && ["new", "confirmed"].includes(o.status) && new Date(o.scheduled_at).getTime() > Date.now());
  const patient = !staff && Boolean(upcoming);
  if (!state.user?.id || (!staff && !patient) || !pushConfigured(CONFIG.pushPublicKey) || !pushSupported()) return "";
  if (typeof Notification !== "undefined" && Notification.permission === "denied") return "";
  const copy = patient
    ? "هنبعتلك تذكير على موبايلك قبل ميعاد العيادة بيوم وقبله ٣ ساعات، حتى لو الصفحة مقفولة. تقدر توقفه في أي وقت."
    : "هنبعتلك تنبيه على الجهاز لما يوصلك طلب جديد، حتى لو الصفحة مقفولة. تقدر توقفه في أي وقت.";
  return `<div class="notifications-box" id="push-optin"><p class="muted">${copy}</p><button class="btn btn-outline btn-small" data-action="enable-push">تفعيل التنبيهات</button> <button class="btn btn-outline btn-small" data-action="disable-push">إيقاف التنبيهات</button></div>`;
}

const TELEGRAM_BOT_URL = "https://t.me/WASLAA_BOT";

function telegramAlertsSection() {
  if (!state.user?.id) return "";
  const linked = (state.myOrders || []).some((o) => o.customer_reachable === true);
  return `<div class="notifications-box" id="telegram-alerts">
      <div class="section-heading"><div><span class="eyebrow">تليجرام</span><h2>تحديثات طلبك</h2></div></div>
      <p class="muted">${linked ? "إشعارات طلبك مفعّلة على تليجرام. أي تغيير في حالة الطلب هيوصلك هناك." : "فعّل إشعارات الطلب وهنبعتهالك على تليجرام أول ما حالة الطلب تتغير، من غير ما تفتح الموقع."}</p>
      <button class="btn btn-outline btn-small" data-action="enable-telegram-alerts">${linked ? "تأكيد الربط من تاني" : "فعّل إشعارات الطلب"}</button>
    </div>`;
}

function providerAlertCount() {
  return (state.notifications || []).filter((n) => n.kind === "provider_new_order" && !n.read_at).length;
}

function notificationsSection() {
  const seenKeys = new Set();
  const list = (state.notifications || []).filter((n) => NOTIFICATION_TEXT[n.kind]).filter((n) => { const k = `${n.kind}:${n.ref_id || ""}`; if (seenKeys.has(k)) return false; seenKeys.add(k); return true; });
  if (!list.length) return "";
  const unread = list.filter((n) => !n.read_at).length;
  const nLimit = (state.listLimits && state.listLimits.notif) || 3;
  return `
    <div class="notifications-box" id="my-notifications">
      <div class="section-heading"><div><span class="eyebrow">تنبيهات</span><h2>آخر التنبيهات${unread ? ` <span class="badge-count">${unread} جديد</span>` : ""}</h2></div></div>
      <button class="btn btn-outline btn-small" data-action="toggle-sound">${soundEnabled() ? "كتم صوت التنبيه" : "تشغيل صوت التنبيه"}</button>
      <button class="btn btn-outline btn-small" data-action="toggle-vibration">${vibrationEnabled() ? "كتم الاهتزاز" : "تشغيل الاهتزاز"}</button>
      ${unread ? '<button class="btn btn-outline btn-small" data-action="mark-notifications-read">تمت قراءة الكل</button>' : ""}
      <div class="orders-list">${list.slice(0, nLimit).map((n) => `${notificationItem(n)}`).join("")}</div>
      ${list.length > nLimit ? `<button class="btn btn-outline btn-small" data-action="more-list" data-list-key="notif">عرض ${list.length - nLimit} تنبيه أقدم</button>` : ""}
    </div>`;
}

// A doctor's patients are his clinic's patients: the file spans every doctor there, so a patient who came
// back to the same clinic and saw a colleague is the same file, not a new one. A doctor with no clinic keeps
// the doctor-only file he had before.
// The clinic's follow-up for one patient: what is already set, plus a day and a note to set another.
// Only a clinic doctor sees it, so a doctor without a clinic keeps the file he had.
function followUpSection(patientId) {
  const rows = state.clinicFollowups || [];
  const twoWeeks = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const list = rows.length
    ? rows.map((r) => `<div class="order-meta"><span>${escapeHTML(formatDayMonth(r.due_on))}${r.note ? " · " + escapeHTML(r.note) : ""}${r.doctor ? " · " + escapeHTML(r.doctor) : ""}</span></div>`).join("")
    : '<p class="tracking-empty">مفيش متابعة محددة.</p>';
  return `<div class="followup-box" id="clinic-followup">
      <h3>المتابعة</h3>
      ${list}
      <div class="followup-form">
        <label>يوم المتابعة<input type="date" data-followup-date value="${twoWeeks}"></label>
        <output class="geo-hint" data-followup-date-label>${escapeHTML(formatDayMonth(twoWeeks))}</output>
        <label>ملاحظة<input type="text" data-followup-note maxlength="200" placeholder="مثلًا: مراجعة بعد أسبوعين"></label>
        <button class="btn btn-primary btn-small" data-action="save-followup" data-patient-id="${escapeHTML(patientId)}" ${state.busy ? "disabled" : ""}>حدد المتابعة</button>
      </div>
      <p class="geo-hint">المريض بيوصله تنبيه جوه التطبيق أول ما تفتحه. المتابعة مش بتحجز ميعاد ومش بتاخد مكان حد.</p>
    </div>`;
}

function doctorPatientFilesHTML(targets, disabled) {
  const seen = new Map();
  for (const o of targets) if (o.customer_id && !seen.has(o.customer_id)) seen.set(o.customer_id, o);
  const hasClinic = Boolean(state.clinic?.clinic);
  const stats = state.clinic?.stats || null;
  const statsHTML = hasClinic && stats
    ? `<div class="stats-grid clinic-stats">${[["إجمالي الحالات", stats.visits], ["مرضى مختلفين", stats.patients], ["حالات الشهر ده", stats.month_visits], ["مواعيد جاية", stats.upcoming]].map(([label, value]) => `<div class="stat-card"><span>${escapeHTML(label)}</span><strong>${Number(value) || 0}</strong></div>`).join("")}</div>`
    : "";
  const buttons = [...seen.entries()].map(([id, o]) => `<button class="btn btn-outline btn-small" data-action="open-patient-file" data-patient-id="${escapeHTML(id)}" ${disabled}>${hasClinic ? "ملف المريض في العيادة" : "فتح ملف المريض"} #${escapeHTML(String(id).slice(0, 4).toUpperCase())} (آخر حالة ${escapeHTML(o.ref || "")})</button>`).join("");
  const f = hasClinic ? state.clinicFile : state.doctorFile;
  const visits = hasClinic ? (f?.data?.visits || []) : (f?.data?.orders || []);
  const notes = f?.data?.notes || [];
  const visitsPage = pageSlice(visits, f?.limit);
  const notesPage = pageSlice(notes, f?.limit);
  const file = f ? `
    <div class="order-card" id="patient-file">
      <div class="order-card-top"><strong>${hasClinic ? "ملف المريض في العيادة" : "ملف المريض"}${f.name ? ` · ${escapeHTML(f.name)}` : ""} <span class="geo-hint">#${escapeHTML(String(f.patientId).slice(0, 4).toUpperCase())}</span></strong><button class="btn btn-outline btn-small" data-action="close-patient-file">إغلاق</button></div>
      <p class="deposit-note">${hasClinic ? "الملف بيجمع كل زيارات المريض في العيادة وملاحظات دكاترتها. كل فتح بيتسجل في سجل الوصول." : "فتح الملف بيتسجل في سجل الوصول. تظهر لك حالاتك وملاحظاتك أنت فقط."}</p>
      ${hasClinic ? followUpSection(f.patientId) : ""}
      <h3>الزيارات</h3>
      ${visitsPage.items.map((o) => `<div class="order-meta"><span>${escapeHTML(o.ref || "")} · ${escapeHTML(formatDate(o.created_at))}${o.doctor ? " · " + escapeHTML(o.doctor) : ""}</span></div>`).join("") || '<p class="tracking-empty">مفيش زيارات.</p>'}
      ${visitsPage.remaining ? `<button class="btn btn-outline btn-small" data-action="more-patient-file">عرض ${visitsPage.remaining} زيارة أخرى</button>` : ""}
      <h3>الملاحظات</h3>
      ${notesPage.items.map((n) => `<article class="order-card"><div class="order-card-top"><strong>${escapeHTML(n.note)}</strong></div><div class="order-meta"><span>${escapeHTML(formatDate(n.created_at))}${n.doctor ? " · " + escapeHTML(n.doctor) : ""}</span></div></article>`).join("") || '<p class="tracking-empty">مفيش ملاحظات.</p>'}
      ${notesPage.remaining ? `<button class="btn btn-outline btn-small" data-action="more-patient-file">عرض ${notesPage.remaining} ملاحظة أخرى</button>` : ""}
    </div>` : "";
  return `${statsHTML}${buttons ? `<div class="order-card-actions">${buttons}</div>` : ""}${file}`;
}

function medicalNotesSection() {
  const data = state.medicalNotes;
  if (!data) return "";
  const isDoctor = state.providerRecord?.kind === "doctor";
  const disabled = state.busy || CONFIG.isPublicPreview ? "disabled" : "";
  const list = pagedRows("notes", data.notes || [], (n) => `
    <article class="order-card"><div class="order-card-top"><strong>${escapeHTML(n.note)}</strong></div>
      <div class="order-meta"><span>${escapeHTML(formatDate(n.created_at))}</span></div></article>`);
  if (isDoctor) {
    const options = (data.targets || []).map((o) => `<option value="${escapeHTML(o.id)}">${escapeHTML(o.ref || o.id.slice(0, 8))}</option>`).join("");
    return `
    <section class="page-panel health-panel" id="doctor-notes">
      <div class="section-heading"><div><span class="eyebrow">السجل الطبي</span><h2>ملاحظات الحالات</h2></div></div>
      <p class="deposit-note">الملاحظة تظهر للمريض صاحب الحالة فقط. لا تكتب بيانات هوية أو أرقام تواصل.</p>
      ${options ? `<form data-form="doctor-note" novalidate>
        <label>الحالة<select name="order" required>${options}</select></label>
        <label>الملاحظة<textarea name="note" rows="3" maxlength="2000" required></textarea></label>
        <button class="btn btn-primary btn-small" type="submit" ${disabled}>حفظ الملاحظة</button>
      </form>` : '<p class="tracking-empty">مفيش حالات مؤكدة تضيف عليها ملاحظات.</p>'}
      ${doctorPatientFilesHTML(data.targets || [], disabled)}
    </section>`;
  }
  if (!list) return "";
  // The patient's own notes are the customer's record. Any other role (a technician, a courier, a
  // merchant) must not see «ملاحظات الطبيب الخاصة بك» at all (Ahmed, 8 Dec).
  if (!isCustomerLike()) return "";
  return `
    <section class="page-panel health-panel" id="my-notes">
      <div class="section-heading"><div><span class="eyebrow">السجل الطبي</span><h2>ملاحظات الطبيب الخاصة بك</h2></div></div>
      <p class="deposit-note">هذه الملاحظات تظهر لك أنت فقط.</p>
      <div class="orders-list">${list}</div>
    </section>`;
}

async function loadCourses() {
  state.courses = null; state.teacherCourses = null; state.tutorProfile = null;
  try { state.courses = await dataApi.getCourses(); } catch { state.courses = null; }
  state.courseEnrollments = null;
  try { state.courseEnrollments = await dataApi.getCourseEnrollments(); } catch { state.courseEnrollments = null; }
  const teacher = state.providerRecord;
  if (state.profile?.role === "teacher" && teacher?.id) {
    try { state.teacherCourses = await dataApi.getCourses(teacher.id); state.tutorProfile = await dataApi.getMyTutorProfile(teacher.id); } catch { state.teacherCourses = null; }
  }
}

function courseCard(item, extra = "") {
  const price = coursePriceLabel(item.price_egp);
  return `
    <article class="course-card" id="course-${escapeHTML(item.id)}">
      <div class="course-card-top">
        <span class="course-subject">${escapeHTML(item.subject)}</span>
        ${isNewCourse(item) ? '<span class="course-new">جديد</span>' : ""}
        <span class="course-mode">${escapeHTML(sessionModeLabel(item.mode))}</span>
      </div>
      <h3 class="course-title">${escapeHTML(item.title)}</h3>
      ${item.teacher?.display_name ? `<div class="course-teacher"><span class="course-avatar" aria-hidden="true" title="صورة توضيحية">${demoAvatar(item.teacher.display_name)}</span>${escapeHTML(item.teacher.display_name)}</div>` : ""}
      ${item.description ? `<p class="course-desc">${escapeHTML(item.description)}</p>` : ""}
      <div class="course-facts"><span>${escapeHTML(item.lessons)} حصة</span><span>${escapeHTML(item.seats)} مقعد</span></div>
      <div class="course-foot"><strong class="course-price">${escapeHTML(price)}</strong>${extra}</div>
    </article>`;
}

function courseEnrollButton(course) {
  const disabled = state.busy || CONFIG.isPublicPreview ? "disabled" : "";
  const mine = (state.courseEnrollments || []).find((e) => e.course_id === course.id && e.status === "booked");
  if (mine) return `<div class="order-card-actions"><button class="btn btn-outline btn-small" data-action="cancel-course-enrollment" data-enrollment-id="${escapeHTML(mine.id)}" ${disabled}>إلغاء التسجيل</button></div>`;
  return `<div class="order-card-actions"><button class="btn btn-primary btn-small" data-action="enroll-course" data-course-id="${escapeHTML(course.id)}" ${disabled}>سجل في الدورة</button></div>`;
}

function courseCatalogueSection() {
  if (!Array.isArray(state.courses) || !state.courses.length || state.profile?.role === "teacher") return "";
  const booked = (state.courseEnrollments || []).filter((e) => e.status === "booked").length;
  const mineCourses = booked ? `<p class="deposit-note">أنت مسجل في ${escapeHTML(booked)} دورة.</p>` : "";
  const f = state.edu;
  const subjects = [...new Set(state.courses.map((c) => c.subject).filter(Boolean))];
  const shown = filterCourses(state.courses, f);
  const rows = shown.length
    ? pagedRows("courses", shown, (c) => courseCard(c, courseEnrollButton(c)))
    : '<div class="empty-state"><strong>مفيش دورات بالشكل ده</strong><p>جرّب مادة تانية أو امسح البحث.</p></div>';
  return `
    <section class="page-panel education-panel edu-theme" id="course-catalogue">
      <div class="edu-hero">
        <span class="edu-kicker">التعليم · شبين القناطر</span>
        <h2>اتعلم من مدرسين قريبين منك</h2>
        <p>دورات وحصص حضوري وأونلاين. الاتفاق والدفع مع المدرس مباشرة، ومفيش أي دفع جوه وصلة.</p>
        <div class="edu-ctas"><a class="btn btn-primary" href="#course-list" data-action="edu-jump">تصفح الدورات</a><a class="btn btn-outline" href="#education" data-action="edu-jump">حصصي والحصص القادمة</a></div>
      </div>
      ${mineCourses}
      <div class="list-filter edu-filter" id="course-list">
        <label class="search-box"><span aria-hidden="true">⌕</span><input data-edu-q type="search" value="${escapeHTML(f.q)}" placeholder="ابحث عن دورة أو مدرس..." autocomplete="off"></label>
        <select data-edu-subject aria-label="المادة"><option value="">كل المواد</option>${subjects.map((x) => `<option value="${escapeHTML(x)}"${f.subject === x ? " selected" : ""}>${escapeHTML(x)}</option>`).join("")}</select>
        <div class="view-toggle" role="group" aria-label="طريقة العرض"><button type="button" class="${f.view === "grid" ? "is-active" : ""}" data-action="edu-view" data-view="grid" aria-pressed="${f.view === "grid"}">شبكة</button><button type="button" class="${f.view === "list" ? "is-active" : ""}" data-action="edu-view" data-view="list" aria-pressed="${f.view === "list"}">قائمة</button></div>
        <small class="ops-muted">${shown.length} من ${state.courses.length} دورة</small>
      </div>
      <div class="course-grid ${f.view === "list" ? "is-list" : ""}">${rows}</div>
    </section>`;
}

function demoAvatar(name) {
  let h = 0; for (const ch of String(name || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const bgs = ["#dcefe5", "#e4e9f8", "#f8e8d8", "#f3e1ec", "#dff0f3"];
  const skins = ["#e8c4a0", "#d6a47c", "#f0d2b4", "#b98763"];
  const hairs = ["#2b2118", "#4a3322", "#1f2a37", "#6b4a2f"];
  const bg = bgs[h % bgs.length], skin = skins[(h >>> 3) % skins.length], hair = hairs[(h >>> 5) % hairs.length];
  const top = ["#0e7a4a", "#3b4ba8", "#a8541f", "#7a2f62"][(h >>> 7) % 4];
  return `<svg viewBox="0 0 40 40" width="100%" height="100%" role="img" aria-label="صورة توضيحية"><rect width="40" height="40" fill="${bg}"/><path d="M6 40c1-9 7-13 14-13s13 4 14 13z" fill="${top}"/><circle cx="20" cy="16" r="7.5" fill="${skin}"/><path d="M12.5 15c0-6 4-9 8-9s7.5 3 7.5 9c-2-3-5-4.5-8-4.5S14.5 12 12.5 15z" fill="${hair}"/></svg>`;
}

function teacherCatalogueSection() {
  if (state.profile?.role !== "teacher" || !Array.isArray(state.teacherCourses)) return "";
  const disabled = state.busy || CONFIG.isPublicPreview ? "disabled" : "";
  const p = state.tutorProfile || {};
  const cards = pagedRows("teacherCourses", state.teacherCourses, (c) => courseCard(c, `<div class="order-card-actions"><span class="status-pill">${c.active ? "ظاهرة للطلاب" : "مخفية"}</span><span class="status-pill">${(state.courseEnrollments || []).filter((e) => e.course_id === c.id && e.status === "booked").length} من ${escapeHTML(c.seats)} مسجلين</span><button class="btn btn-outline btn-small" data-action="toggle-course" data-course-id="${escapeHTML(c.id)}" data-active="${c.active ? "no" : "yes"}" ${disabled}>${c.active ? "إخفاء" : "إظهار"}</button></div>`));
  return `
    <section class="page-panel health-panel education-panel" id="teacher-catalogue">
      <div class="section-heading"><div><span class="eyebrow">مساحة المدرس</span><h2>ملفي ودوراتي</h2></div></div>
      <form data-form="teacher-profile" novalidate>
        <label>العنوان التعريفي<input name="headline" maxlength="100" value="${escapeHTML(p.headline || "")}" required></label>
        <label>نبذة (اختياري)<textarea name="bio" rows="3" maxlength="1000">${escapeHTML(p.bio || "")}</textarea></label>
        <label>المواد (افصل بفاصلة)<input name="subjects" maxlength="200" value="${escapeHTML((p.subjects || []).join("، "))}"></label>
        <button class="btn btn-outline btn-small" type="submit" ${disabled}>حفظ الملف</button>
      </form>
      <form data-form="teacher-course" novalidate>
        <label>عنوان الدورة<input name="title" maxlength="120" required></label>
        <label>المادة<input name="subject" maxlength="60" required></label>
        <label>وصف (اختياري)<textarea name="description" rows="3" maxlength="1000"></textarea></label>
        <label>عدد الحصص<input type="number" name="lessons" min="1" max="200" required></label>
        <label>النوع<select name="mode"><option value="online">أونلاين</option><option value="in_person">حضوري</option></select></label>
        <label>السعر بالجنيه (اختياري، يُدفع للمدرس مباشرة)<input type="number" name="price" min="0" max="20000"></label>
        <label>عدد المقاعد<input type="number" name="seats" min="1" max="200" value="20"></label>
        <button class="btn btn-primary btn-small" type="submit" ${disabled}>أضف الدورة</button>
      </form>
      ${cards ? `<div class="orders-list">${cards}</div>` : '<p class="tracking-empty">مفيش دورات لسه.</p>'}
    </section>`;
}

async function loadHealthWork() {
  await loadCourses();
  await loadMedicalNotes();
  const provider = state.providerRecord;
  state.healthWork = null;
  state.merchantProducts = null;
  state.commissionStatement = null;
  if (!provider?.id) { state.telegramLinked = false; state.telegramLink = ""; state.providerPhone = ""; }
  else {
    try {
      const channel = await dataApi.providerChannelStatus();
      state.telegramLinked = channel?.telegram === true;
      state.providerPhone = String(channel?.phone || "");
    } catch { state.telegramLinked = false; state.providerPhone = ""; }
  }
  if (provider?.id) {
    try { state.commissionStatement = await dataApi.merchantCommissionStatement(); } catch { state.commissionStatement = null; }
  }
  if (provider?.id && provider.kind === "merchant") {
    try { state.merchantProducts = await dataApi.getMyProducts(provider.id); } catch { state.merchantProducts = null; }
    try { state.merchantViews = await dataApi.getMerchantViewStats(); } catch { state.merchantViews = null; }
    try { state.merchantTop = await dataApi.getMerchantTopProducts(5); } catch { state.merchantTop = []; }
  }
  if (!provider?.id || provider.kind !== "merchant") return;
  try { state.labRequests = await dataApi.getMyLabRequests(); } catch { state.labRequests = null; }
  try { state.healthWork = await dataApi.getProviderHealthWorkspace(provider); } catch { state.healthWork = null; }
}

const PRODUCT_CATEGORY_LABELS = { market: "ماركت", food: "مطعم", supplies: "مستلزمات طبية" };

function importStateKey(scope) { return scope === "staff" ? "staffImport" : "productImport"; }

async function runImportPreview(raw, round, fileName, scope = "self", paste = "") {
  const rows = round ? roundPrices(raw) : raw;
  const chunks = chunkRows(rows);
  const merchant = scope === "staff" ? String(root.querySelector("[data-staff-merchant]")?.value || state.staffImportMerchant || "") : "";
  if (scope === "staff" && !merchant) throw new Error("اختر التاجر الأول.");
  state.staffImportMerchant = merchant || state.staffImportMerchant;
  const results = [];
  for (const chunk of chunks) results.push(scope === "staff" ? await dataApi.staffImportProducts(merchant, chunk, false) : await dataApi.importProducts(chunk, false));
  state[importStateKey(scope)] = { file: fileName, raw, round: Boolean(round), chunks, merchant, paste, result: mergeImportResults(results) };
}

function staffProductImportSection() {
  if (!["admin", "staff"].includes(state.profile?.role)) return "";
  const disabled = state.busy || CONFIG.isPublicPreview ? "disabled" : "";
  return `<section class="page-panel" id="staff-products"><div class="section-heading"><div><span class="eyebrow">رفع بالجملة</span><h2>استيراد منتجات</h2></div></div>${productImportCard(disabled, "staff")}</section>`;
}

function productImportCard(disabled, scope = "self") {
  const imp = state[importStateKey(scope)];
  const staff = scope === "staff";
  const merchants = staff ? (state.operationsProviders || []).filter((p) => p.kind === "merchant") : [];
  const res = imp?.result;
  const issues = res ? res.rows.slice(0, 30).map((x) => `<li class="${x.status === "error" ? "import-err" : "import-warn"}">صف ${escapeHTML(x.sheetRow)}: ${escapeHTML(x.msg)}</li>`).join("") : "";
  const pasteIssues = imp?.pasteIssues?.length ? `<ul class="import-issues">${imp.pasteIssues.slice(0, 30).map((x) => `<li class="import-err">سطر ${x.line}: ${escapeHTML(x.msg)}</li>`).join("")}</ul>` : "";
  const summary = res ? `<div class="notice" role="status"><strong>معاينة قبل الحفظ:</strong> ${res.total} صف · جديد ${res.new} · تحديث ${res.update} · أخطاء ${res.errors} · تنبيهات ${res.warnings}${res.errors ? ". صلّح الأخطاء وارفع الملف تاني. مفيش حاجة اتحفظت." : ". لسه ما اتحفظش حاجة."}</div>${issues ? `<ul class="import-issues">${issues}</ul>` : ""}${pasteIssues}${res.rows.length > 30 ? `<p class="muted">ظاهر أول 30 ملاحظة من ${res.rows.length}.</p>` : ""}<div class="order-card-actions"><button class="btn btn-primary" type="button" data-action="import-confirm" data-scope="${scope}" ${res.errors || disabled || !(res.new + res.update) ? "disabled" : ""}>تأكيد الاستيراد (${res.new + res.update} منتج)</button><button class="btn btn-outline" type="button" data-action="import-cancel" data-scope="${scope}">إلغاء</button></div>` : "";
  return `<div class="notifications-box" id="${staff ? "staff-product-import" : "product-import"}">
    <div class="section-heading"><div><span class="eyebrow">رفع بالجملة</span><h3>${staff ? "استيراد منتجات لتاجر (موظف)" : "استيراد منتجات من ملف"}</h3></div></div>
    ${staff ? `<label>التاجر<select data-staff-merchant><option value="">اختر التاجر</option>${merchants.map((m) => `<option value="${escapeHTML(m.id)}" ${state.staffImportMerchant === m.id ? "selected" : ""}>${escapeHTML(m.display_name || m.id)}</option>`).join("")}</select></label>` : ""}
    <p class="muted">حمّل النموذج، املاه من Excel، واحفظه CSV (UTF-8)، ثم ارفعه. بنراجع كل صف قبل ما نحفظ أي حاجة. المنتج الموجود (بنفس الباركود أو الاسم) بيتحدّث. السعر بالجنيه الصحيح.</p>
    <p class="muted">الأقسام المقبولة: ${PRODUCT_AISLES.map((a) => escapeHTML(a[1])).join("، ")}.</p>
    <div class="order-card-actions"><button class="btn btn-outline btn-small" type="button" data-action="import-template" data-scope="${scope}">تحميل النموذج</button></div>
    <label>الصق المنتجات: كل سطر منتج — الاسم، السعر، الوحدة (اختياري)، القسم (اختياري)
      <textarea rows="6" data-import-paste="${scope}" placeholder="لبن كامل الدسم 1 لتر، 38&#10;أرز مصري سايب، 32، كيس&#10;شاي العروسة 250 جم، 45، علبة، مشروبات">${escapeHTML(imp?.paste || "")}</textarea>
    </label>
    <p class="muted">الوحدة الافتراضية قطعة، والمخزون 20 لكل منتج. لو مفيش قسم، المنتج بيروح «منتجات أخرى».</p>
    <div class="order-card-actions"><button class="btn btn-outline btn-small" type="button" data-action="import-paste-preview" data-scope="${scope}" ${disabled}>راجع اللصق</button></div>
    <label>أو ارفع ملف (CSV)<input type="file" accept=".csv,text/csv,text/plain" data-product-file="${scope}" ${disabled}></label>
    ${imp?.error ? `<p class="form-error" role="alert">${escapeHTML(imp.error)}</p>` : ""}
    ${imp?.working ? '<p class="muted">جاري المراجعة...</p>' : ""}
    ${imp?.raw ? `<label class="check-row"><input type="checkbox" data-import-round="${scope}" ${imp.round ? "checked" : ""}><span>قرّب الأسعار لأقرب جنيه (12.5 تبقى 13)</span></label>` : ""}
    ${summary}
  </div>`;
}

// Merchant list grouping: market products sit in the same groups customers see; other categories keep their own label.
function productGroupKey(p) {
  if ((p.category || "market") !== "market") return "cat:" + (p.category || "market");
  const g = groupOfAisle(p.aisle);
  return g ? g.sector + ":" + g.group : "market:grocery";
}
function productGroupLabel(key) {
  if (key.startsWith("cat:")) return PRODUCT_CATEGORY_LABELS[key.slice(4)] || key.slice(4);
  const [sec, code] = key.split(":");
  const g = storeGroup(sec, code);
  return g ? `${STORE_SECTORS[sec].title} › ${g.label}` : key;
}
function merchantGroupBar(list) {
  const counts = new Map();
  list.forEach((p) => counts.set(productGroupKey(p), (counts.get(productGroupKey(p)) || 0) + 1));
  if (counts.size < 2) return "";
  const now = state.merchantGroup || "";
  const chip = (key, label, n) => `<button type="button" class="grp-chip ${now === key ? "is-active" : ""}" data-action="merchant-group" data-group="${escapeHTML(key)}">${escapeHTML(label)} (${n})</button>`;
  return `<div class="grp-bar grp-bar-flat" role="group" aria-label="أقسام منتجاتي">${chip("", "الكل", list.length)}${[...counts.entries()].map(([k, n]) => chip(k, productGroupLabel(k), n)).join("")}</div>`;
}

// How many people saw my shelf and my products. Merchant-only, always visible to the owner.
function merchantViewsCard() {
  const v = state.merchantViews;
  if (!v) return "";
  const n = (x) => {
    const v = Number(x) || 0;
    // Latin digits on purpose: the Arabic-Indic zero (٠) renders as a dot at this size and reads like a loading dash.
    return v > 999 ? new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v) : new Intl.NumberFormat("en-US").format(v);
  };
  const top = Array.isArray(state.merchantTop) ? state.merchantTop.slice(0, 5) : [];
  return `<section class="page-panel health-panel" id="merchant-views">
    <div class="section-heading"><div><span class="eyebrow">المشاهدات</span><h2>كام واحد شاف صفحتي</h2></div></div>
    <div class="mv-grid"><div class="mv-cell"><b class="mv-num">${n(v.page_total)}</b><span class="mv-lbl">مشاهدة لصفحتي</span></div><div class="mv-cell"><b class="mv-num">${n(v.page_7d)}</b><span class="mv-lbl">آخر ٧ أيام</span></div><div class="mv-cell"><b class="mv-num">${n(v.product_total)}</b><span class="mv-lbl">مشاهدة لمنتجاتي</span></div></div>
    ${top.length ? `<div class="orders-list">${top.map((row) => `<article class="order-card"><div class="order-card-top"><strong>${escapeHTML(row.name)}</strong><span class="status-pill">${n(row.views)} مشاهدة</span></div></article>`).join("")}</div>` : '<p class="tracking-empty">لسه مفيش مشاهدات لمنتجاتك.</p>'}
    <p class="deposit-note">مشاهداتك انت مش بتتحسب، والزيارة المتكررة من نفس الجهاز في نفس الجلسة بتتحسب مرة واحدة.</p>
  </section>`;
}

function merchantProductsSection() {
  if (!Array.isArray(state.merchantProducts) || state.profile?.role !== "merchant") return "";
  const disabled = state.busy || CONFIG.isPublicPreview ? "disabled" : "";
  const shownList = state.merchantGroup ? state.merchantProducts.filter((p) => productGroupKey(p) === state.merchantGroup) : state.merchantProducts;
  const rows = pagedRows("merchantProducts", shownList, (p) => `
    <article class="order-card">
      <div class="order-card-top"><strong>${escapeHTML(p.name)}</strong><span class="status-pill">${!p.active ? "مخفي" : (Number(p.stock) <= 0 ? "نفد · مخفي عن العملاء" : "ظاهر للعملاء")}</span></div>
      <div class="product-photo-row">
        ${p.image_url ? `<img class="product-thumb" src="${escapeHTML(p.image_url)}" alt="${escapeHTML(p.name)}" loading="lazy" decoding="async">` : '<span class="product-thumb is-empty">مفيش صورة</span>'}
        <form data-form="product-photo" data-product-id="${escapeHTML(p.id)}" novalidate>
          <label>${p.image_url ? "غيّر الصورة" : "صوّر الصنف"}<input name="photo" type="file" accept="image/*" capture="environment"></label>
          <button class="btn btn-outline btn-small" type="submit" ${disabled}>ارفع الصورة</button>
        </form>
      </div>
      <div class="order-meta"><span>${escapeHTML(productGroupLabel(productGroupKey(p)))} · المخزون ${escapeHTML(isWeightProduct(p) ? formatWeight(p.stock) : p.stock)}</span><strong>${escapeHTML(formatEGP(p.price_egp))}${isWeightProduct(p) ? " / كجم" : ""}</strong></div>
      <form data-form="product-edit" data-product-id="${escapeHTML(p.id)}" novalidate>
        <label>الاسم<input name="name" maxlength="120" value="${escapeHTML(p.name)}" required></label>
        <label>التصنيف<select name="category">${Object.entries(PRODUCT_CATEGORY_LABELS).map(([k, v]) => `<option value="${k}" ${k === p.category ? "selected" : ""}>${v}</option>`).join("")}</select></label>
        <label>${isWeightProduct(p) ? "السعر للكيلو بالجنيه" : "السعر بالجنيه"}<input type="number" name="price" min="1" max="100000" value="${escapeHTML(p.price_egp)}" required></label>
        <div class="order-card-actions"><button class="btn btn-outline btn-small" type="submit" ${disabled}>حفظ الاسم والسعر والتصنيف</button></div>
      </form>
      <form data-form="product-keywords" data-product-id="${escapeHTML(p.id)}" novalidate>
        <label>كلمات البحث (افصل بينها بفاصلة)<input name="keywords" maxlength="200" value="${escapeHTML((p.keywords || []).join("، "))}" placeholder="زيوت، سمن، أجبان"></label>
        <p class="muted">الكلمات دي بتوصّل العميل لمنتجك لو دوّر بيها، حتى لو مش مكتوبة في الاسم.</p>
        <div class="order-card-actions"><button class="btn btn-outline btn-small" type="submit" ${disabled}>حفظ كلمات البحث</button></div>
      </form>
      <form data-form="product-stock" data-product-id="${escapeHTML(p.id)}" ${isWeightProduct(p) ? 'data-weight="1"' : ""} novalidate>
        ${isWeightProduct(p) ? `<label>المخزون بالكيلو<input type="number" name="stock" min="0" max="1000" step="0.25" value="${escapeHTML(String(Number(p.stock) / 1000))}" required></label>` : hasVariantStock(p) ? `<p class="muted">المخزون (${escapeHTML(String(p.stock))}) محسوب من مخزون كل خيار. عدّله من خيارات العميل تحت.</p>` : `<label>المخزون<input type="number" name="stock" min="0" max="10000" value="${escapeHTML(p.stock)}" required></label>`}
        <div class="order-card-actions"><button class="btn btn-outline btn-small" type="submit" ${disabled}>حفظ المخزون</button><button class="btn btn-outline btn-small" type="button" data-action="toggle-product" data-product-id="${escapeHTML(p.id)}" data-active="${p.active ? "no" : "yes"}" ${disabled}>${p.active ? "إخفاء" : "متاح للبيع"}</button></div>
      </form>
      <form data-form="product-sale" data-product-id="${escapeHTML(p.id)}" novalidate>
        <label>طريقة البيع<select name="soldBy"><option value="unit" ${isWeightProduct(p) ? "" : "selected"}>بالقطعة</option><option value="weight" ${isWeightProduct(p) ? "selected" : ""}>بالوزن (السعر للكيلو)</option></select></label>
        <label class="step-field" ${isWeightProduct(p) ? "" : "hidden"}>خطوة الوزن<select name="stepG">${WEIGHT_STEPS.map((g) => `<option value="${g}" ${Number(p.weight_step_g || 250) === g ? "selected" : ""}>${escapeHTML(formatWeight(g))}</option>`).join("")}</select></label>
        ${p.category === "market" ? `<label>القسم (الرف)<select name="aisle"><option value="">بدون قسم</option>${Object.values(STORE_SECTORS).map((sec) => `<optgroup label="${escapeHTML(sec.title)}">${sec.groups.flatMap((g) => g.aisles.filter((a) => a !== "none").map((a) => `<option value="${a}" ${p.aisle === a ? "selected" : ""}>${escapeHTML(g.label === aisleLabel(a) ? g.label : g.label + " › " + aisleLabel(a))}</option>`)).join("")}</optgroup>`).join("")}</select></label>` : ""}
        <label>خيارات للعميل (سطر لكل مجموعة)<textarea name="options" rows="3" maxlength="600" placeholder="المقاس*: S =5، M =3، L =0&#10;اللون: أسود، أبيض +5">${escapeHTML(optionsToText(p.options))}</textarea></label>
        <p class="muted">النجمة بعد الاسم تعني اختيار إجباري. "+ رقم" بعد الخيار يزود السعر بالجنيه. "= رقم" بعد الخيار هو المخزون المتاح منه (مثلًا <bdi dir="ltr" style="white-space:nowrap">S=5, M=3</bdi>) لمجموعة واحدة بس.</p>
        <div class="order-card-actions"><button class="btn btn-outline btn-small" type="submit" ${disabled}>حفظ طريقة البيع</button></div>
      </form>
    </article>`);
  return `
    <section class="page-panel health-panel" id="merchant-products">
      <div class="section-heading"><div><span class="eyebrow">التاجر</span><h2>منتجاتي</h2></div></div>
      <p class="deposit-note">إنت اللي بتحدد الاسم والسعر والمخزون. الدفع عند الاستلام ومفيش أي دفع جوه وصلة.</p>
      ${merchantViewsCard()}
      ${storeLinkCard()}
      <form class="delivery-fee-form" data-form="merchant-delivery-fee" novalidate>
        <p class="muted">رسوم التوصيل النقدي: الرقم ده يظهر للعميل في السلة ويُدفع نقدًا للمندوب عند الاستلام. مش بيدخل حساب وصلة ولا عمولة وصلة.</p>
        <label>رسوم التوصيل بالجنيه<input name="fee" type="number" min="0" max="500" step="1" value="${Number(state.providerRecord?.delivery_fee_egp) || 0}" required></label>
        ${Number(state.providerRecord?.delivery_fee_egp) > 0 ? "" : '<p class="muted ret-note">رسوم التوصيل دلوقتي صفر، يعني العميل هيشوف «الرسوم بالاتفاق» والرسوم بتتحدد معاك.</p>'}
        <button class="btn btn-outline btn-small" type="submit" ${disabled}>حفظ رسوم التوصيل</button>
      </form>
      <form class="delivery-fee-form" data-form="merchant-delivery-mode" novalidate>
        <p class="muted">مين يوصّل طلباتك؟ لو اخترت وصلة، أول ما الطلب يبقى جاهز بيتبعت تلقائي للمناديب المتاحين على تليجرام، وأول مندوب يستلمه هو اللي بيوصّله ويحصّل الفلوس.</p>
        <label>التوصيل<select name="mode">
          <option value="merchant" ${(state.providerRecord?.delivery_mode || "merchant") === "merchant" ? "selected" : ""}>أنا بوصّل بنفسي</option>
          <option value="wasla" ${state.providerRecord?.delivery_mode === "wasla" ? "selected" : ""}>وصلة تبعت مندوب</option>
        </select></label>
        <button class="btn btn-outline btn-small" type="submit" ${disabled}>حفظ طريقة التوصيل</button>
      </form>
      ${productImportCard(disabled)}
      <form class="product-add-form" data-form="product-add" novalidate>
        <p class="muted">اسم، سعر، وصورة. الباقي اختياري. الصنف بيتحفظ مخفي لحد ما تعلّمه «متاح للبيع».</p>
        <label>اسم الصنف<input name="name" maxlength="120" required placeholder="مثال: أرز مصري ١ كيلو"></label>
        <label>السعر بالجنيه<input name="price" type="number" min="1" max="100000" required inputmode="numeric"></label>
        <label>صورة الصنف<input name="photo" type="file" accept="image/*" capture="environment"></label>
        <details class="product-add-more"><summary>حاجات إضافية (اختياري)</summary>
          <label>التصنيف<select name="category"><option value="market">ماركت</option><option value="food">مطعم</option><option value="supplies">مستلزمات طبية</option></select></label>
          <label>المخزون<input name="stock" type="number" min="0" max="10000" value="1" inputmode="numeric"></label>
        </details>
        <button class="btn btn-primary" type="submit" ${disabled}>أضف الصنف</button>
      </form>
      ${merchantGroupBar(state.merchantProducts)}
      ${rows ? `<div class="orders-list">${rows}</div>` : '<p class="tracking-empty">مفيش منتجات لسه.</p>'}
    </section>`;
}

function healthProviderSection() {
  const work = state.healthWork;
  if (!work) return "";
  const disabled = state.busy || CONFIG.isPublicPreview ? "disabled" : "";
  if (work.kind === "pharmacy") {
    const cards = (work.requests || []).map((r) => {
      const mine = (r.quotes || [])[0];
      return `
    <article class="order-card">
      <div class="order-card-top"><strong>${escapeHTML(r.note)}</strong><span class="status-pill">${escapeHTML(prescriptionStatusLabel(r.status))}</span></div>
      ${r.attachment_path ? `<div class="order-card-actions"><button class="btn btn-outline btn-small" data-action="open-rx-file" data-path="${escapeHTML(r.attachment_path)}" ${disabled}>عرض صورة الروشتة</button></div>` : ""}
      ${mine ? `<div class="order-meta"><span>ردك: ${mine.delivery_available ? "توصيل" : "استلام"}${mine.eta_minutes ? ` · ${escapeHTML(mine.eta_minutes)} دقيقة` : ""}</span><strong>${escapeHTML(formatEGP(mine.price_egp))}</strong></div>` : ""}
      <form data-form="pharmacy-quote" data-request-id="${escapeHTML(r.id)}" novalidate>
        <label>السعر الإجمالي بالجنيه<input type="number" name="price" min="1" max="20000" required></label>
        <label>ملاحظة (اختياري)<input name="note" maxlength="300"></label>
        <label class="check-row"><input type="checkbox" name="delivery" value="yes"> متاح توصيل</label>
        <label>مدة التوصيل بالدقائق (اختياري)<input type="number" name="eta" min="5" max="2880"></label>
        <button class="btn btn-primary btn-small" type="submit" ${disabled}>${mine ? "حدّث الرد" : "أرسل الرد"}</button>
      </form>
    </article>`;
    }).join("");
    return `
    <section class="page-panel health-panel" id="pharmacy-work">
      <div class="section-heading"><div><span class="eyebrow">الصيدلية</span><h2>طلبات الأدوية الموجهة لك</h2></div></div>
      <p class="deposit-note">تظهر لك فقط الطلبات التي اختارك العميل لها. لا تشارك أي بيانات من الروشتة خارج هذا الرد. السعر والدفع بينك وبين العميل مباشرة.</p>
      ${cards ? `<div class="orders-list">${cards}</div>` : '<p class="tracking-empty">مفيش طلبات موجهة لك دلوقتي.</p>'}
    </section>`;
  }
  const kindLabel = work.kind === "radiology" ? "الأشعة" : "التحاليل";
  const rows = (work.tests || []).map((t) => `
    <article class="order-card">
      <div class="order-card-top"><strong>${escapeHTML(t.name)}</strong><span class="status-pill">${t.active ? "ظاهر للعملاء" : "مخفي"}</span></div>
      <div class="order-meta"><span></span><strong>${escapeHTML(formatEGP(t.price_egp))}</strong></div>
      <div class="order-card-actions"><button class="btn btn-outline btn-small" data-action="toggle-lab-test" data-test-id="${escapeHTML(t.id)}" data-active="${t.active ? "no" : "yes"}" ${disabled}>${t.active ? "إخفاء" : "إظهار"}</button></div>
    </article>`).join("");
  return `
    <section class="page-panel health-panel" id="lab-work">
      <div class="section-heading"><div><span class="eyebrow">${kindLabel}</span><h2>قائمة أسعار ${kindLabel}</h2></div></div>
      <form data-form="lab-test" data-kind="${escapeHTML(work.kind)}" novalidate>
        <label>الاسم<input name="name" maxlength="120" required></label>
        <label>السعر بالجنيه<input type="number" name="price" min="1" max="20000" required></label>
        <button class="btn btn-primary" type="submit" ${disabled}>أضف أو حدّث السعر</button>
      </form>
      ${rows ? `<div class="orders-list">${rows}</div>` : '<p class="tracking-empty">مفيش أسعار لسه.</p>'}
    </section>
    ${labIncomingSection()}`;
}

const LAB_STATUS_LABELS = { requested: "تم الطلب", sample_done: "تم أخذ العينة", result_ready: "النتيجة جاهزة", cancelled: "ملغي" };

function healthTimelineSection() {
  if (!isCustomerLike()) return "";
  const items = [];
  for (const o of state.myOrders || []) if (o.sector === "clinic" || o.sector === "nursing") items.push({ at: o.created_at, label: o.sector === "nursing" ? "طلب تمريض" : "حجز عيادة", detail: o.ref || "" });
  for (const n of (state.medicalNotes?.notes) || []) items.push({ at: n.created_at, label: "ملاحظة من الطبيب", detail: n.note });
  for (const r of state.prescriptions || []) items.push({ at: r.created_at, label: "طلب أدوية", detail: prescriptionStatusLabel(r.status) });
  for (const r of state.labRequests || []) items.push({ at: r.created_at, label: r.test?.kind === "radiology" ? "طلب أشعة" : "طلب تحليل", detail: LAB_STATUS_LABELS[r.status] || "" });
  for (const r of state.labRequests || []) if (r.status === "result_ready" && (r.result_text || r.result_file_path) && r.updated_at) items.push({ at: r.updated_at, label: "نتيجة من المعمل", detail: r.test?.name || "" });
  const rows = items.filter((i) => i.at).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 15);
  if (!rows.length) return "";
  return `
    <section class="page-panel health-panel" id="health-timeline">
      <div class="section-heading"><div><span class="eyebrow">الصحة</span><h2>ملفي الصحي</h2></div></div>
      <p class="deposit-note">آخر ${escapeHTML(rows.length)} أحداث. النتائج والملاحظات كتبها مقدم الخدمة، ووصلة لا تفسّرها.</p>
      <div class="orders-list">${rows.map((i) => `<article class="order-card"><div class="order-card-top"><strong>${escapeHTML(i.label)}</strong><span class="status-pill">${escapeHTML(formatDate(i.at))}</span></div><div class="order-meta"><span>${escapeHTML(i.detail)}</span></div></article>`).join("")}</div>
    </section>`;
}

function labRequestsSection() {
  if (!Array.isArray(state.labRequests) || !state.labRequests.length || !isCustomerLike()) return "";
  const disabled = state.busy || CONFIG.isPublicPreview ? "disabled" : "";
  const cards = state.labRequests.map((r) => `
    <article class="order-card" id="lab-${escapeHTML(r.id)}">
      <div class="order-card-top"><strong>${escapeHTML(r.test?.name || "")}</strong><span class="status-pill">${escapeHTML(LAB_STATUS_LABELS[r.status] || "")}</span></div>
      <div class="order-meta"><span>${escapeHTML(r.provider?.display_name || "")} · ${escapeHTML(formatDate(r.created_at))}</span><strong>${escapeHTML(formatEGP(r.price_egp))}</strong></div>
      <p class="deposit-note">السعر وقت الطلب. الدفع للمعمل مباشرة.</p>
      ${r.result_text ? `<div class="deposit-note"><strong>النتيجة من ${escapeHTML(r.provider?.display_name || "المعمل")}:</strong><p>${escapeHTML(r.result_text)}</p><p>النتيجة كتبها المعمل. وصلة لا تفسّر النتائج ولا تقدم تشخيصًا. استشر طبيبك.</p></div>` : ""}
      ${r.result_file_path ? `<div class="order-card-actions"><button class="btn btn-outline btn-small" data-action="open-lab-file" data-path="${escapeHTML(r.result_file_path)}" ${disabled}>عرض ملف النتيجة (كتبه المعمل)</button></div>` : ""}
      ${r.status === "requested" ? `<div class="order-card-actions"><button class="btn btn-outline btn-small" data-action="cancel-lab-request" data-request-id="${escapeHTML(r.id)}" ${disabled}>إلغاء الطلب</button></div>` : ""}
    </article>`).join("");
  return `
    <section class="page-panel health-panel" id="lab-requests">
      <div class="section-heading"><div><span class="eyebrow">الصحة</span><h2>طلبات التحاليل والأشعة</h2></div></div>
      <div class="orders-list">${cards}</div>
    </section>`;
}

function labIncomingSection() {
  if (!Array.isArray(state.labRequests) || !state.labRequests.length) return "";
  const disabled = state.busy || CONFIG.isPublicPreview ? "disabled" : "";
  const cards = state.labRequests.map((r) => `
    <article class="order-card" id="lab-${escapeHTML(r.id)}">
      <div class="order-card-top"><strong>${escapeHTML(r.test?.name || "")}</strong><span class="status-pill">${escapeHTML(LAB_STATUS_LABELS[r.status] || "")}</span></div>
      <div class="order-meta"><span>${escapeHTML(formatDate(r.created_at))}</span><strong>${escapeHTML(formatEGP(r.price_egp))}</strong></div>
      ${r.status === "requested" ? `<div class="order-card-actions"><button class="btn btn-primary btn-small" data-action="lab-sample-done" data-request-id="${escapeHTML(r.id)}" ${disabled}>تم أخذ العينة</button></div>` : ""}
      ${r.status === "sample_done" ? `<form data-form="lab-result" data-request-id="${escapeHTML(r.id)}" novalidate>
        <label>نتيجة المعمل (نص قصير)<textarea name="result" rows="3" maxlength="2000"></textarea></label>
        <label>أو ملف النتيجة (PDF أو JPG أو PNG حتى 5 ميجا)<input type="file" name="file" accept="application/pdf,image/jpeg,image/png"></label>
        <button class="btn btn-primary" type="submit" ${disabled}>انشر النتيجة للعميل</button>
      </form>` : ""}
      ${r.status === "result_ready" ? '<p class="deposit-note">تم نشر النتيجة للعميل.</p>' : ""}
    </article>`).join("");
  return `
    <section class="page-panel health-panel" id="lab-incoming">
      <div class="section-heading"><div><span class="eyebrow">الطلبات</span><h2>طلبات العملاء</h2></div></div>
      <div class="orders-list">${cards}</div>
    </section>`;
}

function labPriceSection() {
  if (!Array.isArray(state.labTests) || !state.labTests.length) return "";
  const rows = pagedRows("labTests", state.labTests, (t) => `
    <article class="order-card">
      <div class="order-card-top"><strong>${escapeHTML(t.name)}</strong><span class="status-pill">${t.kind === "radiology" ? "أشعة" : "تحليل"}</span></div>
      <div class="order-meta"><span>${escapeHTML(t.provider?.display_name || "")}</span><strong>${escapeHTML(formatEGP(t.price_egp))}</strong></div>
      ${isCustomerLike() ? `<div class="order-card-actions"><button class="btn btn-outline btn-small" data-action="request-lab-test" data-test-id="${escapeHTML(t.id)}" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>اطلب الخدمة دي</button></div>` : ""}
    </article>`);
  return `
    <section class="page-panel health-panel" id="lab-prices">
      <div class="section-heading"><div><span class="eyebrow">الصحة</span><h2>أسعار التحاليل والأشعة</h2></div></div>
      <p class="deposit-note">الأسعار يحددها كل معمل أو مركز. مفيش أي دفع جوه وصلة.</p>
      <div class="orders-list">${rows}</div>
    </section>`;
}

function myRxSection() {
  const list = Array.isArray(state.myRx) ? state.myRx : [];
  if (!list.length) return "";
  const cards = list.map((r) => {
    const count = Array.isArray(r.items) ? r.items.length : 0;
    return `<article class="order-card rx-mine-card">
      <div class="order-card-top"><strong>${escapeHTML(r.doctor_name || "دكتور")}</strong><span class="status-pill">${escapeHTML(formatDate(r.issued_at))}</span></div>
      <div class="order-meta"><span>${escapeHTML(String(count))} دوا${r.clinic_name ? ` · ${escapeHTML(r.clinic_name)}` : ""}</span>${r.order_ref ? `<span>زيارة ${escapeHTML(r.order_ref)}</span>` : ""}</div>
      <div class="order-card-actions"><button class="btn btn-primary btn-small" data-action="rx-open-patient" data-rx="${escapeHTML(r.id)}">اعرض الروشتة · حفظ PDF</button></div>
    </article>`;
  }).join("");
  return `<section class="page-panel health-panel" id="my-prescriptions">
    <div class="section-heading"><div><span class="eyebrow">الصحة</span><h2>روشتتاتي</h2></div></div>
    <p>الروشتة اللي كتبها الدكتور في زيارتك. اعرضها من موبايلك واحفظها PDF.</p>
    <div class="rx-mine">${cards}</div>
  </section>`;
}

function prescriptionStatusLabel(status) {
  return status === "answered" ? "تم الرد" : status === "open" ? "بانتظار الردود" : "مغلق";
}

function prescriptionSection() {
  if (!Array.isArray(state.prescriptions)) return "";
  const disabled = state.busy || CONFIG.isPublicPreview ? "disabled" : "";
  const pharmacies = Array.isArray(state.pharmacies) ? state.pharmacies : [];
  const cards = state.prescriptions.map((r) => {
    const quotes = (r.quotes || []).map((q) => `
      <div class="order-meta"><span>${escapeHTML(q.pharmacy?.display_name || "صيدلية")}${q.delivery_available ? ` · توصيل${q.eta_minutes ? ` خلال ${escapeHTML(q.eta_minutes)} دقيقة` : ""}` : " · استلام من الصيدلية"}${q.note ? ` · ${escapeHTML(q.note)}` : ""}</span><strong>${escapeHTML(formatEGP(q.price_egp))}</strong></div>`).join("");
    return `
    <article class="order-card" id="rx-${escapeHTML(r.id)}">
      <div class="order-card-top"><strong>${escapeHTML(r.note)}</strong><span class="status-pill">${escapeHTML(prescriptionStatusLabel(r.status))}</span></div>
      ${r.attachment_path ? '<div class="order-meta"><span>مرفق: صورة الروشتة</span></div>' : ""}
      ${quotes || '<p class="tracking-empty">مفيش ردود لسه.</p>'}
      <div class="order-card-actions"><button class="btn btn-outline btn-small" data-action="close-prescription" data-request-id="${escapeHTML(r.id)}" ${disabled}>إغلاق الطلب وسحب المشاركة</button></div>
    </article>`;
  }).join("");
  const choices = pharmacies.map((p) => `
    <label class="check-row"><input type="checkbox" name="pharmacy" value="${escapeHTML(p.id)}"> ${escapeHTML(p.display_name)}${p.area ? ` · ${escapeHTML(p.area)}` : ""}</label>`).join("");
  return `
    <section class="page-panel health-panel" id="prescriptions">
      <div class="section-heading"><div><span class="eyebrow">الصحة</span><h2>اطلب أدويتك من الصيدليات</h2></div></div>
      <p>اكتب أسماء الأدوية أو ارفع صورة الروشتة، واختر الصيدليات التي تريد أن ترد عليك. مش هتشوفها أي صيدلية غير اللي تختارها، وتقدر تقفل الطلب وتسحب المشاركة في أي وقت. الدفع للصيدلية مباشرة.</p>
      ${pharmacies.length ? `<form data-form="prescription" novalidate>
        <label>الأدوية المطلوبة<textarea name="note" rows="3" maxlength="500" required></textarea></label>
        <label>صورة الروشتة (اختياري، JPG أو PNG أو WebP أو PDF حتى 5 ميجا)<input type="file" name="file" accept="image/jpeg,image/png,image/webp,application/pdf"></label>
        <fieldset><legend>الصيدليات التي سترى طلبك (حتى 5)</legend>${choices}</fieldset>
        <label class="check-row"><input type="checkbox" name="consent" value="yes"> أوافق على مشاركة هذا الطلب والمرفق مع الصيدليات التي اخترتها فقط. الصيدلية قد ترى معلومات صحية تظهر في الروشتة.</label>
        <button class="btn btn-primary" type="submit" ${disabled}>أرسل الطلب</button>
      </form>` : '<p class="tracking-empty">مفيش صيدليات متاحة دلوقتي.</p>'}
      ${cards ? `<h3>طلباتي</h3><div class="orders-list">${cards}</div>` : ""}
    </section>`;
}

function teacherSection() {
  if (state.profile?.role !== "teacher" || !Array.isArray(state.teacherSessions)) return "";
  const disabled = state.busy || CONFIG.isPublicPreview ? "disabled" : "";
  const courseOptions = (Array.isArray(state.teacherCourses) ? state.teacherCourses : []).filter((c) => c.active).map((c) => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.title)}</option>`).join("");
  const cards = pagedRows("teacherSessions", state.teacherSessions, (item) => `
    <article class="order-card">
      <div class="order-card-top"><strong>${escapeHTML(item.title)}</strong><span class="status-pill">${item.status === "open" ? "مفتوحة" : "ملغاة"}</span></div>
      ${item.course?.title ? `<div class="order-name">ضمن الدورة: ${escapeHTML(item.course.title)}</div>` : ""}
      <div class="order-meta"><span>${escapeHTML(formatAppointment(item.starts_at))} · ${escapeHTML(sessionModeLabel(item.mode))} · ${escapeHTML(item.seats)} مقاعد</span><strong>${escapeHTML(formatEGP(item.price_egp))}</strong></div>
      ${item.status === "open" && item.mode === "online" ? `<form class="session-link-form" data-form="teacher-session-link" data-session-id="${escapeHTML(item.id)}" novalidate>
        <label>رابط الحصة (https، من أي خدمة اجتماعات تستخدمها، يراه المسجلون فقط)<input name="url" type="url" inputmode="url" maxlength="300" dir="ltr" value="${escapeHTML(safeMeetingUrl(state.sessionLinks?.[item.id]))}" placeholder="https://"></label>
        <button class="btn btn-outline btn-small" type="submit" ${disabled}>حفظ الرابط</button>
      </form>` : ""}
      ${item.status === "open" ? `<div class="order-card-actions"><button class="btn btn-outline btn-small" data-action="teacher-cancel-session" data-session-id="${escapeHTML(item.id)}" ${disabled}>إلغاء الحصة</button></div>` : ""}
    </article>`);
  return `
    <section class="page-panel education-panel health-panel" id="teacher-sessions">
      <div class="section-heading"><div><span class="eyebrow">مساحة المدرس</span><h2>حصصي</h2></div></div>
      <form data-form="teacher-session" novalidate>
        <label>عنوان الحصة<input name="title" maxlength="120" required></label>
        <label>المادة<input name="subject" maxlength="60" required></label>
        <label>الموعد<input type="datetime-local" name="starts" required></label>
        <label>النوع<select name="mode"><option value="online">أونلاين</option><option value="in_person">حضوري</option></select></label>
        <label>عدد المقاعد<input type="number" name="seats" min="1" max="30" value="5" required></label>
        <label>السعر بالجنيه (يُدفع مباشرة للمدرس، لا ينطبق على حصص الدورة)<input type="number" name="price" min="0" max="5000" value="0" required></label>
        ${courseOptions ? `<label>الدورة (اختياري)<select name="course"><option value="">حصة مستقلة</option>${courseOptions}</select></label>` : ""}
        <button class="btn btn-primary" type="submit" ${disabled}>أضف الحصة</button>
      </form>
      ${cards ? `<div class="orders-list">${cards}</div>` : '<p class="tracking-empty">مفيش حصص لسه.</p>'}
    </section>`;
}

// One cart per section. Market, food and medical supplies never share a cart, a checkout or a storage key.
const CART_CATEGORIES = ["market", "food", "supplies"];
// The تسوق shelf is the household, clothing and other aisles of the same market catalogue. The database
// allows only market/food/supplies as a product category (and orders carry the same three), so the shelf
// is decided by aisle rather than by a fourth category.
const SHOP_SHELF_AISLES = ["household", "clothing", "other"];
function onShelf(product, sectorKey) {
  if (sectorKey !== "market" && sectorKey !== "shop") return true;
  const shop = SHOP_SHELF_AISLES.includes(String(product?.aisle || "").toLowerCase());
  return sectorKey === "shop" ? shop : !shop;
}
const CART_STORAGE_PREFIX = "wasla.cart.v2:";
function cartKey(category) { return CART_CATEGORIES.includes(category) ? `${CART_STORAGE_PREFIX}${state.user?.id || "guest"}:${category}` : null; }
function persistCart(category) {
  const key = cartKey(category);
  if (!key) return;
  const lines = state.carts?.[category] || [];
  try {
    if (lines.length) localStorage.setItem(key, JSON.stringify(lines.map((line) => ({ id: Number(line.id), qty: Number(line.qty), weightG: line.weightG ? Number(line.weightG) : undefined, opts: line.opts && Object.keys(line.opts).length ? line.opts : undefined, note: line.note || undefined }))));
    else localStorage.removeItem(key);
  } catch { /* private mode: the cart simply stays in memory */ }
}
// Only product ids and quantities are stored. Prices and stock are re-read live and checked again by the database at checkout.
function cartProductIds() {
  const ids = [];
  for (const category of CART_CATEGORIES) {
    try { for (const entry of JSON.parse(localStorage.getItem(cartKey(category)) || "[]")) if (Number.isInteger(Number(entry?.id))) ids.push(Number(entry.id)); } catch { /* ignore */ }
  }
  return ids;
}

function mergeProducts(rows) {
  if (!Array.isArray(state.products) || !Array.isArray(rows)) return;
  const have = new Set(state.products.map((p) => Number(p.id)));
  const add = rows.filter((p) => !have.has(Number(p.id)));
  if (add.length) state.products = [...state.products, ...add];
}

async function runStoreSearch(key, reset, over = {}) {
  const category = key === "shop" ? "market" : key;
  const prev = state.storeSearch[key] || {};
  const q = over.q != null ? over.q : reset ? String(root.querySelector(`[data-store-q="${key}"]`)?.value || "") : prev.q || "";
  const aisle = over.aisle != null ? over.aisle : reset ? String(root.querySelector(`[data-store-aisle="${key}"]`)?.value || "") : prev.aisle || "";
  // The seller filter belongs to the sector, so it survives searching and switching aisles until the visitor clears it.
  const seller = over.seller != null ? over.seller : state.storeSeller?.[key] || "";
  state.storeSeller = { ...(state.storeSeller || {}), [key]: seller };
  const aisleInput = root.querySelector(`[data-store-aisle="${key}"]`);
  if (aisleInput && aisleInput.value !== aisle) aisleInput.value = aisle;
  const offset = reset ? 0 : prev.offset || 0;
  state.storeAll = { ...(state.storeAll || {}), [key]: false };
  state.storeSearch[key] = { ...prev, q, aisle, seller, loading: true, ids: reset ? prev.ids : prev.ids || [] };
  render();
  try {
    let rows = [];
    let more = false;
    let fuzzy = false;
    if (q) {
      const ranked = await dataApi.searchProductsRanked({ category, q, limit: 24 });
      rows = ranked.rows;
      fuzzy = ranked.fuzzy;
      if (!rows.length) {
        // Nothing on the server, not even a near miss: rank what the catalogue already holds.
        const near = rankItems(q, (state.products || []).filter((p) => (p.category || "market") === category), (p) => [p.name, p.keywords || []], { limit: 8, fuzzy: true });
        rows = near.map((entry) => entry.item);
        fuzzy = rows.length > 0;
      }
      dataApi.logSearch({ q, scope: key, results: rows.length });
    } else {
      const page = await dataApi.searchProducts({ category, q, aisle, seller, offset, limit: 24 });
      rows = page.rows;
      more = page.more;
    }
    // The ranked search returns the whole market category, so a shelf trims the rows it does not own.
    rows = rows.filter((p) => onShelf(p, key));
    // «طقم ٥» must not come back as ten sets that have no 5: the server's rank treats a digit like any
    // other word and matches near misses, so a typed number is enforced here as a hard filter.
    const nums = normalizeArabic(q).split(" ").filter((t) => /^\d+$/.test(t));
    if (nums.length) {
      rows = rows.filter((p) => {
        const words = normalizeArabic([p.name, p.keywords || []].flat().join(" ")).split(" ");
        return nums.every((n) => words.includes(n));
      });
    }
    mergeProducts(rows);
    const ids = (reset ? [] : prev.ids || []).concat(rows.map((p) => Number(p.id)));
    state.storeSearch[key] = { q, aisle, seller, ids, offset: offset + rows.length, more, loading: false, fuzzy };
  } catch (error) {
    state.storeSearch[key] = { ...prev, q, aisle, loading: false, error: "البحث مش شغال دلوقتي. جرّب تاني." };
  }
  render();
}

function restoreCarts() {
  state.carts = { market: [], food: [], supplies: [] };
  if (!Array.isArray(state.products)) return;
  // A cart built before signing in belongs to the same person: carry it into the account, then drop the guest copy.
  if (state.user?.id) {
    for (const category of CART_CATEGORIES) {
      try {
        const guestKey = `${CART_STORAGE_PREFIX}guest:${category}`;
        const guestLines = JSON.parse(localStorage.getItem(guestKey) || "[]");
        if (Array.isArray(guestLines) && guestLines.length) {
          const userKey = `${CART_STORAGE_PREFIX}${state.user.id}:${category}`;
          const ownRaw = JSON.parse(localStorage.getItem(userKey) || "[]");
          const merged = Array.isArray(ownRaw) ? ownRaw.slice() : [];
          for (const line of guestLines) {
            if (!line || !line.id) continue;
            const twin = merged.find((entry) => Number(entry.id) === Number(line.id) && JSON.stringify(entry.opts || {}) === JSON.stringify(line.opts || {}));
            if (twin) twin.qty = Math.min(20, Number(twin.qty || 1) + Number(line.qty || 1));
            else if (merged.length < 10) merged.push(line);
          }
          localStorage.setItem(userKey, JSON.stringify(merged));
        }
        localStorage.removeItem(guestKey);
      } catch { /* a locked-down browser keeps the cart in memory only */ }
    }
  }
  adoptGuestViews();
  try { localStorage.removeItem("wasla.cart.v1:" + state.user.id); } catch { /* old mixed cart format is dropped */ }
  for (const category of CART_CATEGORIES) {
    const key = cartKey(category);
    let saved = [];
    try { saved = JSON.parse(localStorage.getItem(key) || "[]"); } catch { saved = []; }
    const lines = [];
    for (const entry of Array.isArray(saved) ? saved : []) {
      const product = state.products.find((p) => Number(p.id) === Number(entry?.id) && (p.category || "market") === category);
      if (!product) continue;
      const opts = entry.opts && typeof entry.opts === "object" ? entry.opts : {};
      if (!validSelection(product, opts) || missingRequired(product, opts)) continue;
      const line = { id: product.id, qty: 1, opts, note: String(entry.note || "").slice(0, 60) };
      if (isWeightProduct(product)) {
        const step = Number(product.weight_step_g) || 250;
        const w = Math.min(Number(entry.weightG) || 0, MAX_WEIGHT_G, Number(product.stock) || 0);
        if (w < step || w % step !== 0) continue;
        line.weightG = w;
      } else {
        line.qty = Math.min(Number(entry.qty) || 0, 20, Number(product.stock) || 0);
        if (line.qty < 1) continue;
      }
      if (lines.some((l) => lineKey(l) === lineKey(line))) continue;
      if (lines.length < 10) lines.push(line);
    }
    state.carts[category] = lines;
    persistCart(category);
  }
}

function cartLines(category) {
  return (state.carts?.[category] || []).map((line) => {
    const product = (state.products || []).find((p) => String(p.id) === String(line.id));
    if (!product) return null;
    return { product, qty: line.qty, weightG: line.weightG, opts: line.opts || {}, note: line.note || "", key: lineKey(line), unit: unitPrice(product, line.opts), total: lineTotal(product, line), merchant: String(product.merchant_id || "") };
  }).filter(Boolean);
}

function merchantFee(merchantId) {
  const value = Number(state.merchantFees?.[String(merchantId)]);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

// The cart's total comes from the database, not from a number the browser guessed. cart_quote() prices the
// same lines with the same function the order uses, so the fee the customer sees is the fee he is charged.
function cartQuoteKey(category) {
  return JSON.stringify((state.carts?.[category] || []).map((line) => [Number(line.id), Number(line.qty) || 0, Number(line.weightG) || 0, line.opts || {}]));
}
function cartQuoteFor(category) {
  const entry = state.cartQuotes?.[category];
  if (!entry || entry.key !== cartQuoteKey(category)) return { status: "loading" };
  if (entry.error) return { status: "error", message: entry.error };
  const row = entry.data;
  if (!row) return { status: "loading" };
  if (row.ok !== true) return { status: "error", message: row.message || "مش قادرين نحسب السلة دلوقتي. جرّب تحدّث الصفحة." };
  return { status: "ready", data: row };
}
function ensureCartQuotes() {
  if (!state.cartQuotes) state.cartQuotes = {};
  for (const category of CART_CATEGORIES) {
    const lines = state.carts?.[category] || [];
    if (!lines.length) { delete state.cartQuotes[category]; continue; }
    const key = cartQuoteKey(category);
    const entry = state.cartQuotes[category];
    if (entry && entry.key === key) continue;
    state.cartQuotes[category] = { key, data: null, error: null };
    const payload = lines.map((line) => toRpcLine((state.products || []).find((p) => String(p.id) === String(line.id)) || {}, line));
    dataApi.cartQuote(payload).then((row) => {
      const current = state.cartQuotes?.[category];
      if (!current || current.key !== key) return;
      if (!row) { current.error = "مش قادرين نحسب السلة دلوقتي. جرّب تحدّث الصفحة."; }
      else { current.data = row; }
      render();
    }).catch((error) => {
      const current = state.cartQuotes?.[category];
      if (!current || current.key !== key) return;
      current.error = String(error?.message || "مش قادرين نحسب السلة دلوقتي. جرّب تحدّث الصفحة.");
      render();
    });
  }
}

// Slots are read once per merchant and kept for the session, the same way the catalogue is. The cart
// asks for them when it first shows a merchant, then re-renders with the real times.
function ensureCartSlots() {
  state.cartSlots = state.cartSlots || {};
  state.cartSlotsBoot = state.cartSlotsBoot || {};
  const merchants = new Set();
  CART_CATEGORIES.forEach((category) => cartLines(category).forEach((line) => { if (line.merchant) merchants.add(String(line.merchant)); }));
  merchants.forEach((id) => {
    if (state.cartSlots[id] !== undefined || state.cartSlotsBoot[id]) return;
    state.cartSlotsBoot[id] = true;
    dataApi.merchantSlots(id).then((rows) => { state.cartSlots[id] = Array.isArray(rows) ? rows : []; })
      .catch(() => { state.cartSlots[id] = []; })
      .then(() => { if (state.view === "orders") render(); });
  });
}

function cartPanel(category) {
  const lines = cartLines(category);
  if (!lines.length) return "";
  ensureCartQuotes();
  // Checkout stays closed until the database has priced the cart: no total, no button.
  const quote = cartQuoteFor(category);
  const quoteReady = quote.status === "ready";
  const disabled = state.busy || CONFIG.isPublicPreview || !quoteReady ? "disabled" : "";
  const groups = new Map();
  lines.forEach((line) => { if (!groups.has(line.merchant)) groups.set(line.merchant, []); groups.get(line.merchant).push(line); });
  let index = 0;
  const blocks = [...groups.entries()].map(([merchant, rows]) => {
    index += 1;
    const name = state.merchantNames?.[merchant] || `متجر ${index}`;
    const subtotal = rows.reduce((sum, row) => sum + row.total, 0);
    const feeRow = quoteReady ? (quote.data.merchants || []).find((row) => String(row.merchant) === String(merchant)) : null;
    const fee = quoteReady ? Number(feeRow?.delivery_fee || 0) : null;
    const trash = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6"/></svg>';
    return `<div class="cart-group" data-cart-merchant="${escapeHTML(merchant)}"><strong class="cart-store">${escapeHTML(String(name).replace(/\s*\(تجريبي\)\s*/g, " ").trim())}</strong>
      ${rows.map((row) => { const w = isWeightProduct(row.product); const sub = [w ? formatWeight(row.weightG) : "", optionsSummary(row), row.note ? `ملاحظة: ${row.note}` : ""].filter(Boolean).join(" · "); const k = escapeHTML(row.key); const thumb = row.product.image_url ? `<img class="cl-img" src="${escapeHTML(row.product.image_url)}" alt="" loading="lazy" decoding="async">` : `<span class="cl-art">${row.product.category === "food" ? foodArt() : aisleArt(row.product.aisle || "other")}</span>`; return `<div class="cart-line"><span class="cl-main"><span class="cl-thumb">${thumb}</span><span class="cl-name">${escapeHTML(String(row.product.name).replace(/\s*\(تجريبي\)\s*/g, " ").trim())}<small class="cl-unit">${escapeHTML(w ? `الكيلو بـ${formatEGP(row.unit)}` : `${row.qty} × ${formatEGP(row.unit)}`)}</small>${sub ? `<small class="cl-sub">${escapeHTML(sub)}</small>` : ""}</span></span>
        <div class="cl-step"><button type="button" aria-label="إنقاص" data-action="cart-step" data-category="${category}" data-product="${escapeHTML(row.product.id)}" data-key="${k}" data-delta="-1">−</button><b>${w ? escapeHTML(formatWeight(row.weightG)) : escapeHTML(String(row.qty))}</b><button type="button" aria-label="زيادة" data-action="cart-step" data-category="${category}" data-product="${escapeHTML(row.product.id)}" data-key="${k}" data-delta="1">+</button></div>
        <span class="cl-price">${escapeHTML(formatEGP(row.total))}</span>
        <button class="cl-del" type="button" aria-label="حذف" data-action="cart-remove" data-category="${category}" data-product="${escapeHTML(row.product.id)}" data-key="${k}">${trash}</button></div>`; }).join("")}
      <div class="cart-subtotal"><span>إجمالي المنتجات</span><strong>${escapeHTML(formatEGP(subtotal))}</strong></div>
      <div class="cart-subtotal"><span>التوصيل (نقدًا للمندوب عند الاستلام)</span><strong>${fee === null ? "بنجهّز الإجمالي…" : fee > 0 ? escapeHTML(formatEGP(fee)) : "الرسوم بالاتفاق"}</strong></div>
      ${groups.size > 1 ? `<div class="cart-subtotal"><span>الإجمالي</span><strong>${fee === null ? "—" : escapeHTML(formatEGP(subtotal + fee))}</strong></div>` : ""}</div>`;
  }).join("");
  const grand = quoteReady ? Number(quote.data.grand_total) : null;
  const onlyMerchant = groups.size === 1 ? String([...groups.keys()][0]) : null;
  const slots = onlyMerchant ? state.cartSlots?.[onlyMerchant] : null;
  const pickup = groups.size > 1
    ? '<div class="cart-pickup"><span>ميعاد الاستلام</span><b>في أقرب وقت</b><small>كل متجر هيكلمك ويظبط الميعاد معاك.</small></div>'
    : slots === undefined
      ? '<div class="cart-pickup is-loading"><span>ميعاد الاستلام</span><b>بنجهّز المواعيد…</b></div>'
      : slots.length
        ? `<div class="cart-pickup"><label for="pickup-${category}">ميعاد الاستلام</label><select id="pickup-${category}" name="pickup_slot"><option value="">في أقرب وقت</option>${slots.slice(0, 20).map((slot) => `<option value="${escapeHTML(String(slot.slot_start))}">${escapeHTML(formatAppointment(slot.slot_start))}</option>`).join("")}</select></div>`
        : '<div class="cart-pickup"><span>ميعاد الاستلام</span><b>في أقرب وقت</b><small>التاجر مش ناشر ساعات عمل، فبنبلغه يظبط الميعاد معاك.</small></div>';
  return `<div class="cart-panel" id="cart-${category}" data-cart-category="${category}"><h3>سلتك</h3>${blocks}
    <p class="cart-note">كل متجر يستلم طلبًا منفصلًا. السعر النهائي يحسبه النظام عند التأكيد، والدفع عند الاستلام. لو أي صنف غير متوفر، لا يُسجل أي طلب.</p>
    <form data-form="cart-checkout" data-category="${category}" novalidate>
      ${pickup}
      <label>عنوان التسليم بالتفصيل<input name="address" maxlength="255" required minlength="5" autocomplete="street-address" value="${escapeHTML(state.pendingAddress || "")}" placeholder="الشارع، رقم العقار، الدور، الشقة">${addrNoteHtml()}</label>
      <label>ملاحظة للمندوب (اختياري)<input name="courier_note" maxlength="120" value="${escapeHTML(state.courierNote || "")}" placeholder="مثال: عمارة بجوار الصيدلية، الدور الثالث، شقة 7"></label>
      ${locationFields("مكان التسليم", "المندوب")}
      <label class="check-row"><input type="checkbox" name="terms" required><span>أوافق على <a href="/terms.html" target="_blank" rel="noopener">الشروط</a> و<a href="/privacy.html" target="_blank" rel="noopener">الخصوصية</a>.</span></label>
      <div class="cart-sticky"><div class="cart-total"><span>الإجمالي</span><strong>${grand === null ? "بنجهّز الإجمالي…" : escapeHTML(formatEGP(grand))}</strong></div><button class="btn btn-primary btn-cta" type="submit" ${disabled}>${quoteReady ? "إتمام الشراء" : "بنجهّز الإجمالي…"}</button></div>
      ${quote.status === "error" ? `<p class="form-error" role="alert">${escapeHTML(quote.message || "مش قادرين نحسب السلة دلوقتي. جرّب تحدّث الصفحة.")}</p>` : ""}
      <button class="cart-clear-link" type="button" data-action="cart-clear" data-category="${category}">إفراغ السلة</button>
    </form></div>`;
}

function storeHero(category, title, intro, sectorKey = category) {
  const kick = category === "food" ? "المطاعم" : category === "supplies" ? "مستلزمات طبية" : sectorKey === "shop" ? "تسوق" : "سوبر ماركت";
  const head = sectorKey === "shop" ? "تسوق براحتك،<br>توصل لبابك." : category === "market" ? "احتياجات بيتك،<br>توصل لبابك." : escapeHTML(title);
  return `<div class="sector-hero"><span class="hero-kicker">وصلة · ${kick}</span><h2>${head}</h2><p>${escapeHTML(intro)}</p></div>`;
}

// heading=true only when this card IS the page: the store link (/?store=slug). The same card also sits
// at the top of the سوبر ماركت shelf, where the sector hero already carries the page's h1, so there it
// stays a plain label.
function storeHeadCard(title, heading = false) {
  const initial = String(title || "و").trim().charAt(0);
  const name = heading ? `<h1>${escapeHTML(title)}</h1>` : `<strong>${escapeHTML(title)}</strong>`;
  return `<div class="store-head-card">
    <span class="store-head-avatar" aria-hidden="true">${escapeHTML(initial)}</span>
    <div class="store-head-body">${name}<small>توصيل لبابك · الدفع عند الاستلام</small></div>
    <span class="store-head-badge">شبين القناطر</span>
  </div>`;
}

// Seller names already loaded for the shelves in view, so the filter never needs an extra request.
// A seller only appears where that seller actually has something to show.
// A visitor is a browser, not a visit. The device half survives reloads and coming back next week,
// the visit half keeps one count per product per visit, and the pair is the single dedupe key.
const VISITOR_DEVICE_KEY = "wasla.device";
function visitorKey() {
  try {
    let device = localStorage.getItem(VISITOR_DEVICE_KEY);
    if (!device) {
      device = globalThis.crypto?.randomUUID ? crypto.randomUUID() : `d-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(VISITOR_DEVICE_KEY, device);
    }
    let visit = sessionStorage.getItem("wasla.visitor");
    if (!visit) {
      visit = globalThis.crypto?.randomUUID ? crypto.randomUUID() : `s-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      sessionStorage.setItem("wasla.visitor", visit);
    }
    return `${device}.${visit}`;
  } catch { return ""; }
}

const VIEW_STORAGE_PREFIX = "wasla.views.v1:";
const VIEW_HISTORY_MAX = 12;

// Which products this device opened. Kept on the device: a guest's history never leaves the phone,
// and a signed-in customer's history follows the account on this device.
function viewHistoryKey(userId) {
  const owner = userId === undefined ? state.user?.id : userId;
  return `${VIEW_STORAGE_PREFIX}${owner || "guest"}`;
}

function readViewHistory(userId) {
  try {
    const raw = JSON.parse(localStorage.getItem(viewHistoryKey(userId)) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw.map((entry) => String(entry ?? "")).filter(Boolean).slice(0, VIEW_HISTORY_MAX);
  } catch { return []; }
}

function recordProductView(id) {
  const pid = String(id ?? "").trim();
  if (!pid) return;
  try {
    const next = [pid, ...readViewHistory().filter((entry) => entry !== pid)].slice(0, VIEW_HISTORY_MAX);
    localStorage.setItem(viewHistoryKey(), JSON.stringify(next));
  } catch { /* a locked-down browser keeps no history */ }
}

function adoptGuestViews() {
  if (!state.user?.id) return;
  try {
    const guest = readViewHistory(null);
    if (!guest.length) return;
    const merged = [...guest, ...readViewHistory()].filter((id, index, all) => all.indexOf(id) === index).slice(0, VIEW_HISTORY_MAX);
    localStorage.setItem(viewHistoryKey(), JSON.stringify(merged));
    localStorage.removeItem(viewHistoryKey(null));
  } catch { /* ignore a browser that refuses storage */ }
}

// The offers board reads these: a sector opened, something added to a cart, an order placed.
// Each one counts once per visit, so a person tapping back and forth is one person, not five.
const trackedThisVisit = new Set();
function trackEvent(kind, target) {
  const id = String(target ?? "").trim().slice(0, 60);
  if (!id) return;
  const key = `${kind}:${id}`;
  if (trackedThisVisit.has(key)) return;
  trackedThisVisit.add(key);
  dataApi.recordView(kind, id, visitorKey());
}

function sellersForCategory(category, aisleScope = null) {
  const allowed = Array.isArray(aisleScope) ? new Set(aisleScope.map((a) => a || "none")) : null;
  const names = new Set();
  for (const p of state.products || []) {
    if ((p.category || "market") !== category) continue;
    if (allowed && !allowed.has(p.aisle || "none")) continue;
    const name = String(p.seller_name || "").replace(/\s*\(تجريبي\)\s*/g, " ").trim();
    if (name) names.add(name);
  }
  return [...names].sort((a, b) => a.localeCompare(b, "ar"));
}

function productCard(p, category, sectorKey = "", opts = {}) {
  const price = p.discount_price_egp ?? p.price_egp;
  const sheetProduct = needsSheet(p);
  const inCart = (state.carts?.[category] || []).filter((line) => String(line.id) === String(p.id)).reduce((n, line) => n + (sheetProduct ? 1 : Number(line.qty) || 0), 0);
  const store = state.merchantNames?.[p.merchant_id];
  const sellerName = String(p.seller_name || store || "").replace(/\s*\(تجريبي\)\s*/g, " ").trim();
  const sellerSlug = String(state.storeDir?.[String(p.merchant_id)] || "");
  const aisle = (PRODUCT_AISLES.find((a) => a[0] === p.aisle) || [])[1] || "";
  const was = p.discount_price_egp != null && p.price_egp > p.discount_price_egp ? `<s class="was">${escapeHTML(formatEGP(p.price_egp))}</s>` : "";
  const isDemo = /\(تجريبي\)/.test(String(p.name || "")) || /\(تجريبي\)/.test(String(store || ""));
  const cleanName = String(p.name || "").replace(/\s*\(تجريبي\)\s*/g, " ").trim();
  const cantBuy = Boolean(state.user?.id) && !isCustomerLike();
  const ctrl = cantBuy ? "" : sheetProduct
    ? `<button type="button" class="add-btn" aria-label="اختر ${escapeHTML(cleanName)} وأضفه للسلة" data-action="ps-open" data-category="${category}" data-product="${escapeHTML(p.id)}">${inCart ? escapeHTML(String(inCart)) : "+"}</button>`
    : inCart
    ? `<div class="stepper ${String(state.popProduct) === String(p.id) ? "pop" : ""}"><button type="button" aria-label="زيادة" data-action="cart-step" data-category="${category}" data-product="${escapeHTML(p.id)}" data-delta="1">+</button><b>${inCart}</b><button type="button" aria-label="إنقاص" data-action="cart-step" data-category="${category}" data-product="${escapeHTML(p.id)}" data-delta="-1">−</button></div>`
    : `<button type="button" class="add-btn" aria-label="أضف ${escapeHTML(cleanName)} للسلة" data-action="cart-step" data-category="${category}" data-product="${escapeHTML(p.id)}" data-delta="1">+</button>`;
  const wk = isWeightProduct(p);
  const low = wk ? (Number(p.stock) < 2000 ? `<span class="low-stock">باقي ${escapeHTML(formatWeight(p.stock))}</span>` : "") : p.stock <= 5 ? `<span class="low-stock">باقي ${escapeHTML(String(p.stock))}</span>` : "";
  return `<article class="product-card pcv2 pcrow" data-action="ps-open" data-product="${escapeHTML(p.id)}" data-category="${category}" data-aisle-ico="${escapeHTML(p.aisle || "other")}">
    <div class="pc-tile product-art">${p.image_url ? `<img class="pc-img" src="${escapeHTML(p.image_url)}" alt="${escapeHTML(cleanName)}" loading="lazy" decoding="async">` : `<span class="pc-art">${category === "food" ? foodArt() : aisleArt(p.aisle || "other")}</span>`}${isDemo ? '<span class="pc-demo">تجريبي</span>' : ""}</div>
    <div class="pc-body">
      <h3>${escapeHTML(cleanName)}</h3>
      ${opts.hideSeller ? "" : sellerName ? (sectorKey ? (sellerSlug ? `<a class="product-store seller-link" href="/?store=${encodeURIComponent(sellerSlug)}" data-action="open-store" data-slug="${escapeHTML(sellerSlug)}" aria-label="افتح متجر ${escapeHTML(sellerName)}">البائع ${escapeHTML(sellerName)}<span class="sl-chev" aria-hidden="true">›</span></a>` : `<button type="button" class="product-store seller-link" data-action="store-seller" data-category="${escapeHTML(sectorKey)}" data-seller="${escapeHTML(sellerName)}" data-seller-id="${escapeHTML(p.merchant_id || "")}" data-open="1" aria-label="اعرض منتجات البائع ${escapeHTML(sellerName)}">البائع ${escapeHTML(sellerName)}<span class="sl-chev" aria-hidden="true">›</span></button>`) : `<p class="product-store">البائع ${escapeHTML(sellerName)}</p>`) : ""}
      <p class="product-meta">${escapeHTML([wk ? "بالوزن" : p.unit, aisle].filter(Boolean).join(" · "))}</p>
      <div class="pc-price"><strong>${escapeHTML(formatEGP(price))}${wk ? " / كجم" : ""}</strong>${was}${low}</div>
      ${(() => { const rs = state.ratingStats?.byProduct?.[String(p.id)]; return rs && rs.n ? `<span class="pc-stars" aria-label="تقييم ${escapeHTML(String(rs.avg))} من ٥">★ ${escapeHTML(String(rs.avg))} <small>(${escapeHTML(String(rs.n))})</small></span>` : ""; })()}
    </div>
    <div class="pc-ctl ${inCart ? "has-qty" : ""}">${ctrl}</div>
  </article>`;
}

function cartBar(category) {
  const lines = cartLines(category);
  if (!lines.length) return "";
  ensureCartQuotes();
  const count = lines.reduce((n, l) => n + l.qty, 0);
  // A number here that the order will not charge is worse than no number at all.
  const quote = cartQuoteFor(category);
  const feeNote = quote.status === "ready"
    ? (Number(quote.data.delivery_total) > 0 ? `شامل توصيل ${formatEGP(quote.data.delivery_total)}` : "رسوم التوصيل بالاتفاق")
    : quote.status === "error" ? "تعذر حساب السلة" : "بنجهّز الإجمالي…";
  const total = quote.status === "ready" ? formatEGP(quote.data.grand_total) : "—";
  return `<a class="cart-bar" href="./" data-action="open-cart"><span><b>عرض السلة · ${count}</b><small>${escapeHTML(feeNote)}</small></span><strong>${escapeHTML(total)}</strong></a>`;
}

function storePanel(category, eyebrow, title, intro, showCart = true, sectorKey = category) {
  const all = (state.products || []).filter((p) => (p.category || "market") === category).filter((p) => onShelf(p, sectorKey));
  const ss = state.storeSearch?.[sectorKey];
  // Any shelf that has its own tiles gets them: the shop shelf was listing its products flat because
  // this was gated on the market category alone.
  const def = STORE_SECTORS[sectorKey] || null;
  // A shelf with no products still shows its header and its groups, and says «قريبًا» once where the
  // products would be. Only a shelf with neither products nor groups has nothing to say at all.
  if (!all.length && !ss && !def) {
    // The shop shelf has its own catalogue: when it is empty it says «قريبًا» here rather than
    // showing the market's products, which is what it used to do.
    if (sectorKey === "shop") return `<section class="page-panel store-panel" id="store-shop-empty"><div class="store-intro"><h2>تسوق</h2><p>أدوات منزلية وملابس ومنوعات.</p></div>${emptySectorPanel({ code: "shop" })}</section>`;
    return "";
  }
  const group = def ? storeGroup(sectorKey, state.storeGroup?.[sectorKey]) : null;
  const searching = Boolean(ss?.q);
  const allMode = Boolean(state.storeAll?.[sectorKey]);
  // A seller filter turns the sector straight into a list of that seller's products.
  const sellerActive = Boolean(state.storeSeller?.[sectorKey]);
  const showTiles = Boolean(def) && !group && !searching && !sellerActive && !allMode;
  const items = allMode ? all : ss?.ids ? ss.ids.map((id) => all.find((p) => Number(p.id) === id)).filter(Boolean) : def ? [] : all.slice(0, 24);
  const aisleNow = ss?.aisle || "";
  const groupAisles = group ? group.aisles.join(",") : def ? sectorAisles(sectorKey).join(",") : "";
  const placeholder = category === "food" ? "دوّر على وجبة أو مطعم..." : category === "supplies" ? "دوّر على مستلزم طبي..." : group ? `دوّر في ${group.label}...` : sectorKey === "shop" ? "دوّر على منتج... مقلاة، تيشيرت" : "دوّر على منتج... زيت، رز، جبنة";
  // A shelf row on an empty store is a promise with nothing behind it: with no products at all the
  // section shows its honest empty state and nothing above it (27 Dec).
  const groupChips = def && all.length > 0 && (group || searching || sellerActive) ? `<div class="grp-bar" role="tablist" aria-label="أقسام ${escapeHTML(def.title)}">${def.groups.map((g) => `<button type="button" class="grp-chip ${group?.code === g.code ? "is-active" : ""}" data-action="store-group" data-category="${sectorKey}" data-group="${g.code}">${escapeHTML(g.label)}</button>`).join("")}</div>` : "";
  // The shelf row is only useful when its labels say something the group name does not.
  const extraAisles = group ? group.aisles.filter((a) => a !== "none" && aisleLabel(a) !== group.label) : [];
  const aisleChips = group && extraAisles.length > 1 ? `<div class="aisle-row"><span class="aisle-row-label">الرف</span><div class="aisle-grid">${[`<button type="button" class="aisle-tile ${!aisleNow || aisleNow === groupAisles ? "is-active" : ""}" data-action="store-aisle" data-category="${sectorKey}" data-aisle="${groupAisles}"><span>الكل</span></button>`].concat(extraAisles.map((a) => `<button type="button" class="aisle-tile ${aisleNow === a ? "is-active" : ""}" data-action="store-aisle" data-category="${sectorKey}" data-aisle="${a}"><span>${escapeHTML(aisleLabel(a))}</span></button>`)).join("")}</div></div>` : "";
  const sellerNow = state.storeSeller?.[sectorKey] || "";
  const sellerScope = group ? group.aisles : def ? sectorAisles(sectorKey) : null;
  const sellerNames = sellersForCategory(category, sellerScope);
  const sellerBar = sellerNames.length > 1 ? `<div class="seller-bar" role="group" aria-label="فلتر البائع"><span class="seller-bar-label">البائع</span><button type="button" class="seller-chip ${!sellerNow ? "is-active" : ""}" data-action="store-seller" data-category="${sectorKey}" data-seller="">الكل</button>${sellerNames.map((n) => `<button type="button" class="seller-chip ${sellerNow === n ? "is-active" : ""}" data-action="store-seller" data-category="${sectorKey}" data-seller="${escapeHTML(n)}">${escapeHTML(n)}</button>`).join("")}</div>` : "";
  const searchBox = `<div class="store-search store-search-v2">
        <label class="store-q"><span class="sr-only">بحث بالاسم</span><input type="search" data-store-q="${sectorKey}" maxlength="60" value="${escapeHTML(ss?.q || "")}" placeholder="${placeholder}" autocomplete="off"></label>
        <div class="search-suggest" data-suggest role="listbox" aria-label="اقتراحات البحث" hidden></div>
        <button class="btn btn-primary btn-small" type="button" data-action="store-search" data-category="${sectorKey}" ${ss?.loading ? "disabled" : ""}>بحث</button>
        ${def ? `<input type="hidden" data-store-aisle="${sectorKey}" value="${escapeHTML(aisleNow || groupAisles)}">` : ""}
        ${ss?.error ? `<p class="form-error" role="alert">${escapeHTML(ss.error)}</p>` : ""}
        ${ss?.loading ? '<p class="muted">جاري البحث...</p>' : ""}
        ${searching && ss?.ids && !items.length && !ss.loading ? `<div class="search-empty"><span class="empty-art">${searchArt()}</span><strong>مفيش حاجة بالاسم ده في ${escapeHTML(def ? def.title : title)}</strong><p>جرّب كلمة تانية، أو اختار قسم من الأقسام اللي فوق.</p></div>` : ""}
        ${searching && ss?.fuzzy && items.length ? '<p class="nearest-note" role="status">مفيش حاجة مطابقة بالظبط. دي أقرب حاجة عندنا:</p>' : ""}
      </div>`;
  const tiles = showTiles ? `<div class="grp-grid">${def.groups.map((g) => { const ico = g.aisles[0] === "none" ? "other" : g.aisles[0]; const photo = aislePhoto(g.code); return `<button type="button" class="grp-tile" data-aisle-ico="${escapeHTML(ico)}" data-action="store-group" data-category="${sectorKey}" data-group="${g.code}"><span class="grp-art product-art">${photo ? `<img class="grp-photo" src="${escapeHTML(photo)}" alt="" loading="lazy" decoding="async">` : aisleArt(ico)}</span><strong>${escapeHTML(g.label)}</strong>${g.sub ? `<small>${escapeHTML(g.sub)}</small>` : ""}</button>`; }).join("")}</div>` : "";
  const head2 = group ? `<div class="grp-head"><button type="button" class="link-btn" data-action="store-group" data-category="${sectorKey}" data-group="">› ${escapeHTML(def.back)}</button><h3>${escapeHTML(group.label)}</h3></div>` : "";
  const moreBtn = ss?.more && !ss.loading ? `<button class="btn btn-outline btn-small" type="button" data-action="store-more" data-category="${sectorKey}">عرض المزيد</button>` : "";
  const showList = !showTiles;
  // A shelf that opens on group tiles alone reads as empty. The first products sit under the tiles, so the section is never a blank list.
  const starter = showTiles && all.length
    ? `<div class="grp-head"><h3>منتجات متاحة</h3></div><div class="product-grid">${all.slice(0, 12).map((p) => productCard(p, category, sectorKey)).join("")}</div>`
    : "";
  {
    return `
    <section class="page-panel store-panel" data-theme="${category === "supplies" ? "clinic" : sectorKey}" id="${category === "food" ? "food" : category === "supplies" ? "supplies" : "store"}">
      ${group || category === "market" ? "" : storeHero(category, title, intro, sectorKey)}
      ${category === "market" ? storeHeadCard(def?.title || "سوبر ماركت") : ""}
      ${group ? "" : '<p class="store-note">الدفع عند الاستلام ومفيش أي دفع جوه وصلة. رسوم التوصيل بتتدفع كاش للمندوب، والسعر النهائي بيحسبه النظام.</p>'}
      ${head2}
      ${searchBox}
      ${groupChips}
      ${aisleChips}
      ${sellerBar}
      ${tiles}
      ${showTiles && !all.length ? emptySectorPanel({ code: sectorKey }) : ""}
      ${starter}
      ${showList ? `<div class="results-bar" ${items.length ? "" : "hidden"}><strong>${items.length} ${category === "food" ? "وجبة" : "منتج"}</strong>${def && searching && !group ? `<button type="button" class="link-btn" data-action="store-group" data-category="${sectorKey}" data-group="">كل الأقسام</button>` : ""}</div>
      <div class="product-grid">${items.map((p) => productCard(p, category, sectorKey)).join("")}</div>
      ${showList && !items.length && !searching ? soonState("group", group ? group.label : (def ? def.title : title)) : ""}
      ${moreBtn}` : ""}
      ${cartBar(category)}
    </section>`;
  }
}

// ---- Store link: one address per merchant, generated by the database on approval ----
const STORE_CAT_TITLES = { market: "منتجات الماركت", food: "من المطعم", supplies: "مستلزمات طبية" };

function storeUrl(slug) {
  try { return `${location.origin}/?store=${encodeURIComponent(String(slug || ""))}`; } catch { return ""; }
}

function storeShareRow(slug, name) {
  const url = storeUrl(slug);
  if (!url) return "";
  const text = `${name} على وصلة — اطلب وادفع عند الاستلام: ${url}`;
  return `<div class="store-share" role="group" aria-label="مشاركة رابط المتجر">
    <a class="btn btn-outline btn-small" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">واتساب</a>
    <a class="btn btn-outline btn-small" href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}" target="_blank" rel="noopener">فيسبوك</a>
    <button class="btn btn-outline btn-small" type="button" data-action="copy-store-link" data-url="${escapeHTML(url)}">انسخ الرابط</button>
  </div>`;
}

async function loadStore(slug) {
  const clean = String(slug || "").trim().toLowerCase().slice(0, 60);
  state.view = "store";
  state.store = { slug: clean, loading: true, error: "", merchant: null, products: [] };
  render();
  try {
    // A provider who opens his own store link lands here, not on the account page, so his provider row is not
    // loaded yet and the shelf would talk about him instead of to him. Read it before the first paint.
    if (state.session && !state.providerRecord && ["doctor", "technician", "teacher", "courier", "merchant"].includes(state.profile?.role)) {
      try { state.providerRecord = (await dataApi.getProviderWorkspace()).provider || null; } catch { /* the visitor line is still correct for anyone else */ }
    }
    const merchant = await dataApi.getStorePublic(clean);
    if (!merchant) {
      state.store = { slug: clean, loading: false, error: "notfound", merchant: null, products: [] };
      render();
      return;
    }
    let products = [];
    try { products = await dataApi.getStoreProducts(merchant.id); } catch { products = []; }
    // A visitor can land straight on a store link, so the averages must be here before the first paint of the grid.
    if (!state.ratingStats) { try { await loadRatings(); } catch { /* stars are optional */ } }
    if (!Array.isArray(state.products)) state.products = [];
    mergeProducts(products);
    // A store link is often the first page of a visit: the saved cart has to be rebuilt here too.
    restoreCarts();
    state.merchantNames = { ...(state.merchantNames || {}), [String(merchant.id)]: merchant.display_name };
    if (Number(merchant.delivery_fee_egp) > 0) state.merchantFees = { ...(state.merchantFees || {}), [String(merchant.id)]: Number(merchant.delivery_fee_egp) };
    state.store = { slug: clean, loading: false, error: "", merchant, products };
  } catch {
    state.store = { slug: clean, loading: false, error: "load", merchant: null, products: [] };
  }
  render();
}

function storePageView() {
  const s = state.store;
  if (!s || s.loading) {
    return '<section class="sector-page"><div class="skeleton-list" role="status" aria-label="بنجهّز المحتوى"><div class="skeleton-card"></div><div class="skeleton-card"></div><div class="skeleton-card"></div></div></section>';
  }
  if (s.error || !s.merchant) {
    const missing = s.error === "notfound";
    return `<section class="page-panel store-panel" id="store-page"><div class="empty-state"><strong>${missing ? "الرابط ده مش موجود" : "مش قادرين نفتح المتجر"}</strong><p>${missing ? "اتأكد من اللينك، أو ارجع للرئيسية واختار القسم اللي محتاجه." : "الاتصال ضعيف أو مقطوع. جرّب تحديث الصفحة."}</p><button class="btn btn-primary" type="button" data-action="home">الرئيسية</button></div></section>`;
  }
  const m = s.merchant;
  // The owner reads his own store page too, so an empty shelf must speak to him, not about him.
  const mine = Boolean(state.providerRecord && (String(state.providerRecord.id || "") === String(m.id || "") || (state.providerRecord.store_slug && String(state.providerRecord.store_slug) === String(m.store_slug || ""))));
  const list = Array.isArray(s.products) ? s.products : [];
  const cats = [...new Set(list.map((p) => p.category || "market"))];
  const groups = cats.map((cat) => {
    const items = list.filter((p) => (p.category || "market") === cat);
    return `<div class="store-group"><div class="results-bar"><strong>${escapeHTML(STORE_CAT_TITLES[cat] || "منتجات")}</strong><span>${escapeHTML(Number(items.length).toLocaleString("ar-EG"))}</span></div><div class="product-grid">${items.map((p) => productCard(p, cat, "", { hideSeller: true })).join("")}</div></div>`;
  }).join("");
  const fee = Number(m.delivery_fee_egp) || 0;
  return `<section class="page-panel store-panel" id="store-page" data-store-slug="${escapeHTML(m.store_slug)}">
    <div class="sector-back"><button class="back-link" type="button" data-action="home">› الرئيسية</button><span class="crumb-here">${escapeHTML(m.display_name)}</span></div>
    ${storeHeadCard(m.display_name, true)}
    <div class="store-meta-row"><span>${fee ? "توصيل " + escapeHTML(formatEGP(fee)) : "رسوم التوصيل بالاتفاق"}</span><span>الدفع عند الاستلام</span><span>${(() => { const rs = state.ratingStats?.byMerchant?.[String(m.id)]; return rs && rs.n ? `★ ${escapeHTML(String(rs.avg))} من ٥ · ${escapeHTML(String(rs.n))} تقييم` : (mine ? "لسه محدش قيّم متجرك" : "لسه مفيش تقييمات"); })()}</span></div>
    ${storeShareRow(m.store_slug, m.display_name)}
    ${list.length ? groups : (mine
      ? '<div class="empty-state"><strong>لسه مضفتش منتجات</strong><p>ضيف أول منتج وهيبان هنا على لينك متجرك على طول.</p><button class="btn btn-primary" type="button" data-action="goto-merchant-products">ضيف أول منتج</button></div>'
      : '<div class="empty-state"><strong>التاجر لسه مضيفش منتجات</strong><p>منتجات المتجر هتظهر هنا أول ما يضيفها.</p></div>')}
    ${cats.map((c) => cartBar(c)).join("")}
  </section>`;
}

// The merchant's own link, inside منتجاتي. The database fills it; nothing here is manual.
function storeLinkCard() {
  if (state.profile?.role !== "merchant") return "";
  const slug = state.providerRecord?.store_slug;
  const url = slug ? storeUrl(slug) : "";
  return `<section class="store-link-card" id="store-link">
    <div class="section-heading"><div><span class="eyebrow">رابط متجري</span><h3>لينك متجرك</h3></div></div>
    ${slug
      ? `<p class="muted">حطه في بوست فيسبوك أو حالة واتساب. أي حد يفتحه يشوف منتجاتك ويطلب، حتى لو مش مسجل عندنا.</p><code class="store-link-url" dir="ltr">${escapeHTML(url)}</code>${storeShareRow(slug, state.providerRecord?.display_name || "متجري")}<a class="btn btn-primary btn-small" href="./?store=${encodeURIComponent(slug)}">اعرض متجري</a>`
      : '<p class="muted">اللينك بيتولد تلقائي مع اعتماد حسابك. حدّث الصفحة بعد الاعتماد.</p>'}
  </section>`;
}

// Who is behind the service matters as much as the service: a home visit means a stranger in the house.
// The list comes from public_nursing_providers, which already keeps it to approved, credential-checked,
// non-test providers, so a card here is never a promise the desk has not checked.
// The nursing sector is two reads. They run together, a settled answer is cached for a few minutes so a
// second visit paints at once, and a failed read is remembered as a failure, never as "nobody is approved".
const NURSING_CACHE_KEY = "wasla:nursing:v1";
function nursingCacheRead() {
  try {
    const raw = sessionStorage.getItem(NURSING_CACHE_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (!d || Date.now() - Number(d.at) > 10 * 60 * 1000) return null;
    return Array.isArray(d.items) && Array.isArray(d.providers) ? d : null;
  } catch { return null; }
}
function nursingCacheWrite() {
  try {
    if (!Array.isArray(state.nursingItems) || !Array.isArray(state.nursingProviders)) return;
    sessionStorage.setItem(NURSING_CACHE_KEY, JSON.stringify({ at: Date.now(), items: state.nursingItems, providers: state.nursingProviders }));
  } catch { /* storage blocked or full: the cache is an optimisation, never a requirement */ }
}
async function loadNursingSector() {
  // One request now, not two: the services and the providers behind them come back together.
  let fresh = null;
  try { fresh = await dataApi.getNursingSector(); } catch { fresh = null; }
  if (fresh && (Array.isArray(fresh.items) || Array.isArray(fresh.providers))) {
    if (Array.isArray(fresh.items)) { state.nursingItems = fresh.items; state.nursingItemsError = ""; }
    else { state.nursingItems = null; state.nursingItemsError = "مقدرناش نجيب خدمات التمريض دلوقتي."; }
    if (Array.isArray(fresh.providers)) { state.nursingProviders = fresh.providers; state.nursingProvidersError = ""; }
    else { state.nursingProviders = null; state.nursingProvidersError = "مقدرناش نجيب مقدمي الخدمة دلوقتي."; }
    state.nursingFromCache = false;
    nursingCacheWrite();
    return;
  }
  // A refresh that failed must never leave a provider on the screen: the desk may have suspended him a
  // minute ago. The cached cards come off, and the section says it could not load instead.
  state.nursingProviders = null;
  state.nursingProvidersError = "مقدرناش نجيب مقدمي الخدمة دلوقتي.";
  state.nursingFromCache = false;
  if (!Array.isArray(state.nursingItems)) state.nursingItemsError = "مقدرناش نجيب خدمات التمريض دلوقتي.";
}

// The nursing sector paints from the copy this device kept last time, then asks the server for the truth.
// The cached cards carry «بنتأكد من أحدث نسخة», and a refresh that fails takes them off the screen.
function openNursingSector() {
  const cached = nursingCacheRead();
  if (cached && !Array.isArray(state.nursingItems)) {
    state.nursingItems = cached.items;
    state.nursingProviders = cached.providers;
    state.nursingFromCache = true;
  }
  render();
  loadNursingSector().then(() => {
    if (state.view === "sector" && state.activeSector === "nursing") render();
  }).finally(() => { prefetchCustomerData(); });
}

async function loadNursingProviders() {
  // A failed read is not "no providers": the section has to say it could not load them, because the
  // card is the only thing telling a customer who is coming into his house.
  try {
    state.nursingProviders = await dataApi.getPublicNursingProviders();
    state.nursingProvidersError = "";
  } catch {
    state.nursingProviders = null;
    state.nursingProvidersError = "مقدرناش نجيب مقدمي الخدمة دلوقتي.";
  }
  if (state.view === "sector" && state.activeSector === "nursing") render(); else renderIfIdle();
}

function nursingProvidersPanel() {
  if (state.nursingProvidersError) {
    return `<div class="npro-state" role="status"><strong>${escapeHTML(state.nursingProvidersError)}</strong><p>مش بنعرض طلب قبل ما تعرف مين هيخدمك.</p><button class="btn btn-outline btn-small" type="button" data-action="nursing-providers-retry">جرّب تاني</button></div>`;
  }
  if (!Array.isArray(state.nursingProviders)) {
    return `<div class="npro-state is-loading" role="status"><strong>بنجيب مقدمي الخدمة المعتمدين…</strong><p>ثانية واحدة.</p></div>`;
  }
  if (!state.nursingProviders.length) {
    return `<div class="npro-state" role="status"><strong>مفيش مقدم خدمة معتمد ظاهر دلوقتي.</strong><p>أول ما نعتمد مقدم خدمة في منطقتك هيظهر هنا بالاسم والخدمات.</p><button class="btn btn-outline btn-small" type="button" data-action="nursing-providers-retry">تحديث</button></div>`;
  }
  return (state.nursingFromCache ? `<p class="npro-refreshing" role="status">بنتأكد من أحدث نسخة…</p>` : "") + nursingProviderCards();
}

function nursingProviderCards() {
  const providers = Array.isArray(state.nursingProviders) ? state.nursingProviders : [];
  if (!providers.length) return "";
  const cards = providers.map((p) => {
    const services = Array.isArray(p.services) ? p.services.filter(Boolean) : [];
    const chips = services.length
      ? `<div class="npro-chips">${services.map((name) => `<span class="npro-chip">${escapeHTML(name)}</span>`).join("")}</div>`
      : "";
    const cover = p.photo_url
      ? `<img src="${escapeHTML(p.photo_url)}" alt="${escapeHTML(p.display_name)}" loading="lazy">`
      : icon(ICON_SVG.nursing);
    return `
      <article class="npro-card" data-nursing-provider-id="${escapeHTML(p.id)}">
        <div class="npro-cover">${cover}</div>
        <div class="npro-body">
          <div class="npro-top">
            <h3 class="npro-name">${escapeHTML(p.display_name)}</h3>
            <span class="npro-badge">${icon(ICON_SVG.verified)}معتمد</span>
          </div>
          ${p.specialty ? `<p class="npro-spec">${escapeHTML(p.specialty)}</p>` : ""}
          ${p.area ? `<p class="npro-area">${icon(ICON_SVG.pin)}<span>${escapeHTML(p.area)}</span></p>` : ""}
          ${chips}
        </div>
      </article>`;
  }).join("");
  return `<div class="section-heading"><div><span class="eyebrow">الفريق</span><h2>الممرضين المعتمدين</h2></div><span class="section-aside">${providers.length}</span></div><div class="npro-list">${cards}</div>`;
}

// «محتاج إيه»: the customer says what the visit really needs before anybody prices it, in writing or by
// voice. The recording is kept either way; the text is what the provider reads first.
function nursingNeedFields() {
  const v = state.needVoice || {};
  const text = String(state.needText || "");
  return `<div class="need-block">
    <label>محتاج إيه بالظبط؟<textarea name="need" rows="3" maxlength="500" placeholder="مثال: حقنة عضل ومحلول، والممرض يجيب معاه الحقنة. عندي والد مسن في الدور التالت.">${escapeHTML(text)}</textarea></label>
    <div class="need-voice-row">
      ${v.recording
        ? `<button class="btn btn-outline btn-small need-rec is-on" type="button" data-action="need-voice-stop"><span class="need-dot" aria-hidden="true"></span>خلصت التسجيل (${escapeHTML(String(v.seconds || 0))} ث)</button>`
        : `<button class="btn btn-outline btn-small" type="button" data-action="need-voice-start">سجّل احتياجك بصوتك</button>`}
      <span class="need-voice-state" data-need-state>${escapeHTML(String(v.state || ""))}</span>
    </div>
    ${v.error ? `<p class="need-voice-error" role="alert"><strong>التسجيل مش شغال دلوقتي.</strong> ${escapeHTML(String(v.error))} <button class="btn btn-outline btn-small" type="button" data-action="need-voice-start">جرّب تاني</button></p>` : ""}
    ${v.audioPath && !v.recording ? `<p class="need-voice-done">التسجيل اتحفظ${v.voiceOnly ? "" : " والنص اللي فوق اتكتب منه"}.</p>` : ""}
    ${v.voiceOnly ? `<p class="need-voice-only" role="status"><strong>اللي بعته صوت بس.</strong> العيادة هتسمع التسجيل، ومفيش نص مكتوب منه على التليفون ده. لو تقدر، اكتب سطر كمان.</p>` : ""}
  </div>`;
}

const NEED_REC = { recorder: null, chunks: [], speech: null, timer: null };

function needTextNode() {
  return root.querySelector('textarea[name="need"]');
}

function appendNeedText(chunk) {
  const node = needTextNode();
  if (!node) return;
  const add = String(chunk || "").trim();
  if (!add) return;
  const joined = (node.value ? node.value.trim() + " " : "") + add;
  node.value = joined.slice(0, 500);
  state.needText = node.value;
}

// Each way a microphone can fail means something different to the person holding the phone, so each
// one gets its own sentence instead of one catch-all that leaves everybody guessing.
function needVoiceProblem(error) {
  const name = String(error?.name || "");
  if (name === "NotAllowedError" || name === "SecurityError") return "المتصفح رفض المايك. دوس على القفل جنب العنوان، اسمح بالمايك، وجرّب تاني.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "مفيش مايك في الجهاز ده. اكتب احتياجك في الخانة.";
  if (name === "NotReadableError" || name === "AbortError") return "المايك مشغول في تطبيق تاني. اقفله وجرّب تاني.";
  return "مقدرناش نوصل للمايك. جرّب تاني أو اكتب احتياجك في الخانة.";
}

async function startNeedVoice() {
  // No device API at all is its own answer: an old browser cannot record, and saying so beats a guess.
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function" || typeof window.MediaRecorder === "undefined") {
    state.needVoice = { recording: false, seconds: 0, state: "", audioPath: "", voiceOnly: false, error: "المتصفح ده مش بيدعم التسجيل خالص. اكتب احتياجك في الخانة، والعيادة تقراه." };
    render();
    return;
  }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  try {
    // Called straight from the tap, before any other await, so the browser still sees a user gesture.
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recorder = new MediaRecorder(stream);
    NEED_REC.recorder = recorder;
    NEED_REC.chunks = [];
    recorder.ondataavailable = (e) => { if (e.data && e.data.size) NEED_REC.chunks.push(e.data); };
    recorder.start();
    state.needVoice = { recording: true, seconds: 0, state: SR ? "بنسجل وبنجهّز النص…" : "بنسجل بس — المتصفح ده مش بيحوّل الكلام لنص.", audioPath: "", voiceOnly: false };
    if (SR) {
      try {
        const sr = new SR();
        sr.lang = "ar-EG"; sr.continuous = true; sr.interimResults = true;
        sr.onresult = (ev) => {
          let add = "";
          for (let i = ev.resultIndex; i < ev.results.length; i += 1) if (ev.results[i].isFinal) add += ev.results[i][0].transcript + " ";
          if (add) appendNeedText(add);
        };
        sr.onerror = () => {};
        sr.start();
        NEED_REC.speech = sr;
      } catch { NEED_REC.speech = null; }
    }
    NEED_REC.timer = setInterval(() => {
      if (!state.needVoice?.recording) return;
      state.needVoice = { ...state.needVoice, seconds: (state.needVoice.seconds || 0) + 1 };
      const node = root.querySelector("[data-need-state]");
      const btn = root.querySelector('[data-action="need-voice-stop"]');
      if (btn) btn.textContent = `خلصت التسجيل (${state.needVoice.seconds} ث)`;
      if (node && !SR) node.textContent = "بنسجل بس — المتصفح ده مش بيحوّل الكلام لنص.";
    }, 1000);
    render();
  } catch (error) {
    const problem = needVoiceProblem(error);
    state.needVoice = { recording: false, seconds: 0, state: "", audioPath: "", voiceOnly: false, error: problem };
    render();
    showToast(problem, "error");
  }
}

// Silence is measured, not assumed: a decode that fails is never treated as proof of silence, because a
// browser that cannot read its own recording back must not block a real need note.
async function needVoiceIsSilent(blob) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx || !blob || !blob.size) return true;
    const ctx = new Ctx();
    const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
    const data = buffer.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < data.length; i += 16) peak = Math.max(peak, Math.abs(data[i]));
    try { ctx.close(); } catch { /* already closed */ }
    return peak < 0.01;
  } catch { return false; }
}

async function stopNeedVoice() {
  const recorder = NEED_REC.recorder;
  if (!recorder) return;
  const stopped = new Promise((resolve) => { recorder.onstop = () => resolve(); });
  try { recorder.stop(); } catch { /* already stopped */ }
  if (NEED_REC.speech) { try { NEED_REC.speech.stop(); } catch { /* best effort */ } }
  if (NEED_REC.timer) { clearInterval(NEED_REC.timer); NEED_REC.timer = null; }
  await stopped;
  try { recorder.stream.getTracks().forEach((t) => t.stop()); } catch { /* stream already closed */ }
  NEED_REC.recorder = null;
  NEED_REC.speech = null;
  const blob = new Blob(NEED_REC.chunks, { type: recorder.mimeType || "audio/webm" });
  NEED_REC.chunks = [];
  const typed = String(needTextNode()?.value || state.needText || "").trim();
  // A silent take looks exactly like a working one: it uploads, the order is placed, and the provider opens
  // a recording with nothing in it. The level is measured before anything leaves the phone.
  if (await needVoiceIsSilent(blob)) {
    state.needVoice = { recording: false, seconds: 0, state: "التسجيل مفيهوش صوت — جرّب تاني وقول احتياجك قريب من المايك.", audioPath: "", voiceOnly: false };
    showToast("التسجيل مفيهوش صوت، جرّب تاني.", "error");
    render();
    return;
  }
  state.needVoice = { recording: false, seconds: state.needVoice?.seconds || 0, state: "بنرفع التسجيل…", audioPath: "", voiceOnly: !typed };
  render();
  try {
    const path = await dataApi.uploadOrderNeedAudio(blob);
    state.needVoice = { recording: false, seconds: state.needVoice?.seconds || 0, state: "التسجيل اتحفظ.", audioPath: path, voiceOnly: !String(needTextNode()?.value || state.needText || "").trim() };
    showToast("التسجيل اتحفظ.", "success");
  } catch (error) {
    state.needVoice = { recording: false, seconds: state.needVoice?.seconds || 0, state: "التسجيل ما اترفعش. جرّب تاني أو اكتب احتياجك.", audioPath: "", voiceOnly: false };
    showToast(error.message || "التسجيل ما اترفعش.", "error");
  }
  render();
}

function nursingSection() {
  // «لسه بنجيب» is not «مفيش»: the section says it is loading instead of letting the sector decide it is empty.
  if (!Array.isArray(state.nursingItems)) {
    return `<section class="page-panel health-panel" id="nursing">
      <div class="section-heading"><div><span class="eyebrow">الصحة</span><h2>تمريض منزلي</h2></div></div>
      <div class="npro-state is-loading" role="status"><strong>بنجيب الخدمات والممرضين المعتمدين…</strong><p>ثانية واحدة.</p></div>
      <div class="skeleton-list" aria-hidden="true"><div class="skeleton-card"></div><div class="skeleton-card"></div></div>
    </section>`;
  }
  if (!state.nursingItems.length) return "";
  const disabled = state.busy || CONFIG.isPublicPreview ? "disabled" : "";
  const options = state.nursingItems.map((i) => `<option value="${escapeHTML(i.id)}">${escapeHTML(i.name)} - ${escapeHTML(priceRangeLabel(i))}</option>`).join("");
  return `
    <section class="page-panel health-panel" id="nursing">
      <div class="section-heading"><div><span class="eyebrow">الصحة</span><h2>تمريض منزلي</h2></div></div>
      ${nursingProvidersPanel()}
      <p class="deposit-note">الطلب بيراجعه فريق وصلة وبيتسند لممرض معتمد بس. المواعيد والإلغاء بنأكدها معاك على طول بعد التعيين. الدفع عند الزيارة.</p>
      ${state.nursingTimeRetry ? `<div class="deposit-note" role="alert"><strong>طلبك ${escapeHTML(state.nursingTimeRetry.ref || "")} اتسجل، لكن الموعد المقترح ما اتحفظش.</strong> متبعتش الطلب تاني. اختار الموعد من هنا، أو اتخطاه وفريق وصلة هيتواصل معاك.
        <form data-form="nursing-time-retry" novalidate><label>الموعد المقترح (مقترح فقط)<input type="datetime-local" name="preferred_at" required></label>
        <button class="btn btn-primary" type="submit" ${disabled}>احفظ الموعد المقترح</button> <button class="btn btn-outline" type="button" data-action="nursing-time-skip">تخطي</button></form></div>` : ""}
      <form data-form="nursing-request" novalidate ${state.nursingTimeRetry || !Array.isArray(state.nursingProviders) || !state.nursingProviders.length ? 'hidden aria-hidden="true" style="display:none"' : ""}>
        <label>الخدمة<select name="item" required>${options}</select></label>
        ${nursingNeedFields()}
        <label>عنوان الزيارة<input name="address" maxlength="300" required minlength="8" value="${escapeHTML(state.pendingAddress || "")}">${addrNoteHtml()}</label>
        ${locationFields("مكان الزيارة", "الممرض")}
        <label>ملاحظات (اختياري)<input name="notes" maxlength="300"></label>
        <label>الموعد المفضل (اختياري، مقترح فقط ولا يتأكد إلا من فريق وصلة)<input type="datetime-local" name="preferred_at"></label>
        <label class="check-row"><input type="checkbox" name="terms" value="yes"><span>أوافق على <a href="/terms.html" target="_blank" rel="noopener">شروط الاستخدام</a> و<a href="/privacy.html" target="_blank" rel="noopener">سياسة الخصوصية</a>.</span></label>
        <label class="check-row"><input type="checkbox" name="consent" value="yes"><span>أوافق على استخدام بياناتي الصحية لتنفيذ هذا الطلب فقط.</span></label>
        <button class="btn btn-primary" type="submit" ${disabled}>أرسل طلب التمريض</button>
      </form>
    </section>`;
}


async function loadClinicSlots() {
  state.clinicSlots = [];
  if (state.clinicDoctorId && state.clinicDay) {
    try { state.clinicSlots = await dataApi.getClinicSlots(state.clinicDoctorId, state.clinicDay); } catch { state.clinicSlots = []; }
  }
}

// Long customer lists show ORDERS_PAGE_SIZE rows, then more on tap. The limit is kept per list key.
function pagedRows(key, list, render) {
  const limit = (state.listLimits && state.listLimits[key]) || ORDERS_PAGE_SIZE;
  const page = pageSlice(list, limit);
  const more = page.remaining ? `<button class="btn btn-outline btn-small" data-action="more-list" data-list-key="${key}">عرض ${page.remaining} أخرى</button>` : "";
  return page.items.map(render).join("") + more;
}

function deliveryFeeLabel(item) {
  if (item.promo_applied) return "مجاني (عرض)";
  if (item.customer_fee_egp > 0) return `رسوم التوصيل ${formatEGP(item.customer_fee_egp)}`;
  return "الرسوم بالاتفاق";
}

function deliveryPromoBanner() {
  const p = state.deliveryPromo;
  const fee = p && Number.isFinite(Number(p.out_list_fee)) ? Number(p.out_list_fee) : null;
  if (p && p.out_open) {
    const until = p.out_ends_at ? ` حتى ${escapeHTML(formatDate(p.out_ends_at))}` : "";
    return `<p class="delivery-promo" data-delivery-promo="open"><strong>خصم على التوصيل لفترة محدودة${until}.</strong> السعر المعتاد ${escapeHTML(formatEGP(fee ?? 20))}. العرض لعدد محدود من الطلبات.</p><p>مفيش أي دفع جوه وصلة، والتنفيذ حسب توفر مندوب.</p>`;
  }
  if (fee !== null) return `<p class="delivery-promo" data-delivery-promo="closed">رسوم التوصيل ${escapeHTML(formatEGP(fee))}. مفيش أي دفع جوه وصلة، وطريقة الدفع يحددها فريق وصلة قبل التنفيذ.</p>`;
  return "<p>رسوم التوصيل بتتدفع كاش للمندوب. مفيش أي دفع جوه وصلة، والتنفيذ حسب الاتفاق مع المتجر.</p>";
}

const WEEKDAYS_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

function deliverySection() {
  if (!Array.isArray(state.deliveries)) return "";
  const cards = pagedRows("deliveries", state.deliveries, (item) => `
    <article class="order-card" id="delivery-${escapeHTML(item.id)}">
      <div class="order-card-top"><strong>${escapeHTML(item.ref)}</strong><span class="status-pill">${escapeHTML(statusLabel(item.status))}</span></div>
      <div class="order-name">${escapeHTML(item.what_to_deliver)}</div>
      <div class="order-meta"><span>من: ${escapeHTML(item.pickup_address)}</span></div>
      <div class="order-meta"><span>إلى: ${escapeHTML(item.dropoff_address)}</span></div>
      <div class="order-meta"><span>${escapeHTML(formatDate(item.created_at))}</span><strong>${escapeHTML(deliveryFeeLabel(item))}</strong></div>
      ${item.status === "new" ? `<div class="order-card-actions"><button class="btn btn-outline btn-small" data-action="customer-cancel-delivery" data-request-id="${escapeHTML(item.id)}" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>إلغاء الطلب قبل التعيين</button></div>` : ""}
      ${item.status === "delivered" && CONFIG.receiptConfirmEnabled ? (item.customer_confirmed_at ? '<p class="recv-ok">تم تأكيد الاستلام</p>' : `<div class="order-card-actions"><button class="btn btn-primary btn-small" data-action="customer-confirm-delivery" data-request-id="${escapeHTML(item.id)}" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>أكد إنك استلمت الطلب</button></div>`) : ""}
    </article>`);
  return `
    <section class="page-panel delivery-panel" id="delivery-request">
      <div class="section-heading"><div><span class="eyebrow">توصيل</span><h2>اطلب توصيل</h2></div></div>
      ${deliveryPromoBanner()}
      <form data-form="delivery-request" novalidate>
        ${(state.deliveryAreas || []).length ? `<label>المنطقة<select name="area" required><option value="">اختر المنطقة</option>${state.deliveryAreas.map((a) => `<option value="${escapeHTML(a.name)}">${escapeHTML(a.name)}</option>`).join("")}</select></label>` : ""}
        <label>عنوان الاستلام<input name="pickup" maxlength="255" required><small class="addr-note" data-addr-note="pickup" ${state.deliveryAuto.note.pickup ? "" : "hidden"}>${escapeHTML(state.deliveryAuto.note.pickup)}</small></label>
        <label>عنوان التسليم<input name="dropoff" maxlength="255" required><small class="addr-note" data-addr-note="dropoff" ${state.deliveryAuto.note.dropoff ? "" : "hidden"}>${escapeHTML(state.deliveryAuto.note.dropoff)}</small></label>
        <label>ما الذي سيتم توصيله؟<input name="what" maxlength="300" required></label>
        <label>رقم للتواصل مع المندوب (اختياري)<input name="contact_phone" type="tel" inputmode="tel" autocomplete="tel" maxlength="20" dir="ltr" placeholder="01xxxxxxxxx"></label>
        <label class="check-row"><input type="checkbox" name="share_contact"><span>أوافق على مشاركة رقم موبايلي مع المندوب المسند للطلب فقط أثناء تنفيذه. يُحذف الرقم بعد 30 يومًا من انتهاء الطلب.</span></label>
        <fieldset class="geo-card delivery-pins">
          <legend>الموقع على الخريطة (اختياري)</legend>
          <label class="check-row"><input type="checkbox" name="share_locations" data-delivery-share ${state.deliveryPins.share ? "checked" : ""}><span>أوافق على مشاركة موقعي الاستلام والتسليم مع المندوب المسند فقط.</span></label>
          ${state.deliveryPins.share ? `<p class="geo-hint">حرّك كل دبوس إلى مكانه. الاستلام ثم التسليم. موضع دبوس التسليم يحدد داخل شبين ولا خارجها.</p>
          <span class="geo-label">الاستلام</span><div class="geo-map geo-picker" data-delivery-picker="pickup"></div>
          <span class="geo-label">التسليم</span><div class="geo-map geo-picker" data-delivery-picker="dropoff"></div>` : ""}
        </fieldset>
        <label class="check-row"><input type="checkbox" name="terms" required><span>أوافق على <a href="/terms.html" target="_blank" rel="noopener">شروط الاستخدام</a>.</span></label>
        <label class="check-row"><input type="checkbox" name="privacy" required><span>أوافق على <a href="/privacy.html" target="_blank" rel="noopener">سياسة الخصوصية</a>.</span></label>
        <button class="btn btn-primary" type="submit" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>إرسال طلب التوصيل</button>
      </form>
      ${cards ? `<div class="orders-list">${cards}</div>` : '<p class="tracking-empty">مفيش طلبات توصيل لسه.</p>'}
    </section>`;
}

// Overview only: every section keeps its own cart and its own checkout. Nothing here merges carts.
const CART_SECTION_TITLES = { market: "سلة الماركت", food: "سلة المطاعم", supplies: "سلة المستلزمات الطبية" };
function cartCountAll() { return CART_CATEGORIES.reduce((n, category) => n + (state.carts?.[category] || []).reduce((m, l) => m + (Number(l.qty) || 0), 0), 0); }
const LOYALTY_TIER = { basic: "عضو", silver: "فضي", gold: "ذهبي" };
function loyaltyCard() {
  const l = state.loyalty;
  if (!l) return "";
  const n = (v) => new Intl.NumberFormat("ar-EG").format(Number(v) || 0);
  const next = l.next_tier_points ? `<span class="ly-next">باقي ${n(Math.max(0, l.next_tier_points - l.points))} نقطة للمستوى الجاي</span>` : '<span class="ly-next">وصلت لأعلى مستوى</span>';
  return `<section class="ly-card"><div class="ly-top"><span class="ly-tier ly-${escapeHTML(l.tier)}">${LOYALTY_TIER[l.tier] || "عضو"}</span><strong>مكافآت وصلة</strong></div><div class="ly-nums"><div><b>${n(l.points)}</b><small>نقطة</small></div><div><b>${n(l.cashback_egp)} ج.م</b><small>رصيد تجريبي (غير قابل للصرف)</small></div><div><b>${n(l.confirmed_orders)}</b><small>طلب مؤكد</small></div></div>${next}<p class="ly-note">سجل تجريبي بيتحسب بعد ما تأكد استلام الطلب. الرصيد ده لسه ما ينفعش تستخدمه في الدفع ولا يتسحب نقدا. الخصم هيتفعّل لما نعلن عنه.</p></section>`;
}

// A cart lives in this browser, not on the server: it is there the moment the page opens, before the
// catalogue that names its products has arrived. Saying «سلتك فاضية» in that gap is what made a fresh
// load of /orders look empty until someone pressed «تحديث».
function cartRestorePending() {
  if (Array.isArray(state.products)) return false;
  const keys = CART_CATEGORIES.map((category) => cartKey(category)).filter(Boolean).concat(CART_GUEST_KEYS());
  return keys.some((key) => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(saved) && saved.length > 0;
    } catch { return false; }
  });
}

function pendingCartsOverview() {
  const open = CART_CATEGORIES.filter((category) => cartLines(category).length);
  if (!open.length && cartRestorePending()) return `<div class="pending-carts is-loading" id="my-cart"><h3>سلتي</h3><p class="cart-empty">بنجهّز سلتك…</p></div>`;
  if (!open.length) return `<div class="pending-carts is-empty" id="my-cart"><span class="empty-art">${aisleArt("other")}</span><h3>سلتي</h3><p class="cart-empty">سلتك فاضية دلوقتي. ضيف منتجات من الماركت أو المطاعم وهتلاقيها هنا.</p><div class="cart-empty-actions"><button class="btn btn-primary btn-small" data-action="sector" data-sector="market">الماركت</button><button class="btn btn-outline btn-small" data-action="sector" data-sector="food">المطاعم</button></div></div>`;
  return `<div class="pending-carts" id="my-cart"><h3>سلاتي الحالية</h3><p class="muted">كل قسم له سلة ودفع منفصلين.</p>${open.map((category) => `<h4>${category === "market" ? marketCartTitle(cartLines(category).map((l) => l.product.aisle)) : CART_SECTION_TITLES[category]}</h4>${cartPanel(category)}`).join("")}</div>`;
}

function ordersView() {
  if (!state.user) {
    return `<section class="page-panel"><div class="section-heading"><div><span class="eyebrow">سلتي</span><h1>سلتي وطلباتي</h1></div></div>${pendingCartsOverview()}<div class="guest-orders-note"><p>سجل الدخول لتأكيد الطلب ومتابعة طلباتك.</p><button class="btn btn-primary" data-action="auth">تسجيل الدخول</button></div></section>`;
  }

  return `
    <section class="page-panel">
      <div class="section-heading"><div><span class="eyebrow">حساب العميل</span><h1>طلباتي</h1></div><button class="btn btn-outline btn-small" data-action="reload-orders">تحديث</button></div>
      ${orderRefBanner()}
      ${pendingCartsOverview()}
      ${reorderCard()}
      ${appointmentAlert()}
      ${loyaltyCard()}
      ${pushSection()}
      ${telegramAlertsSection()}
      ${notificationsSection()}
      ${customRequestTracker(state.customRequests)}
      ${state.myOrders.length
        ? (() => { const page = pageSlice(state.myOrders, state.ordersLimit || ORDERS_PAGE_SIZE); return `<div class="orders-list">${orderCardsGrouped(page.items)}</div>${page.remaining ? `<button class="btn btn-outline btn-small" data-action="more-orders">عرض ${page.remaining} طلب آخر</button>` : ""}`; })()
        : (!state.customerDataAt && !state.customRequests.length
            ? '<div class="empty-state is-loading"><strong>بنجيب طلباتك…</strong><p>ثانية واحدة، بنحمّل طلباتك من حسابك.</p></div>'
            : (state.customRequests.length
            ? '<div class="empty-state"><strong>مفيش طلبات عادية لسه</strong><p>طلباتك الخاصة فوق. أي طلب من الأقسام هتلاقيه هنا كمان.</p><button class="btn btn-primary" data-action="home">اكتشف الخدمات</button></div>'
            : '<div class="empty-state"><strong>مفيش طلبات لسه</strong><p>أول ما تعمل طلب، هتلاقي حالته هنا.</p><button class="btn btn-primary" data-action="home">اكتشف الخدمات</button></div>'))}
    </section>
    ${clinicSection()}
    ${educationSection()}
    ${courseCatalogueSection()}
    ${labPriceSection()}
    ${labRequestsSection()}
    ${healthTimelineSection()}
    ${nursingSection()}
    ${prescriptionSection()}
    ${medicalNotesSection()}
    ${deliverySection()}
  `;
}

// Product decision (delegated by the founder, 2026-11-30): a delivered request the customer never
// confirmed is marked «مسلَّم بدون تأكيد» in operations after 7 days. Nothing is auto-confirmed and no money moves.
const NO_CONFIRM_DAYS = 7;

function deliveredDaysWithoutConfirm(item) {
  if (!item || item.status !== "delivered" || item.customer_confirmed_at) return null;
  const stamp = item.delivered_at || item.updated_at;
  const at = stamp ? new Date(stamp).getTime() : NaN;
  if (!Number.isFinite(at)) return null;
  const days = Math.floor((Date.now() - at) / 86400000);
  return days >= 0 ? days : null;
}

function noConfirmFlag(item, role) {
  if (role !== "staff") return "";
  const days = deliveredDaysWithoutConfirm(item);
  if (days === null || days < NO_CONFIRM_DAYS) return "";
  return `<p class="no-confirm-flag">مسلَّم بدون تأكيد<span>عدّى ${escapeHTML(String(days))} يوم على التسليم والعميل ما أكّدش الاستلام.</span></p>`;
}

function deliveryMoneyLine(item, role) {
  if (role === "courier") return Number.isFinite(Number(item.courier_pay_egp)) ? `<div class="order-meta"><span>أجرك عن هذا التوصيل</span><strong>${escapeHTML(formatEGP(item.courier_pay_egp))}</strong></div>` : "";
  if (item.customer_fee_egp === undefined) return "";
  const zoneLabel = item.zone === "outside" ? " (خارج شبين)" : item.zone === "inside" ? " (داخل شبين)" : "";
  const pay = Number.isFinite(Number(item.courier_pay_egp)) ? ` · أجر المندوب ${formatEGP(item.courier_pay_egp)}${zoneLabel}` : "";
  return `<div class="order-meta"><span>${escapeHTML(deliveryFeeLabel(item))}${escapeHTML(pay)}${item.order_id ? " · طلب متجر" : ""}</span></div>`;
}

function staffDeliveryTools() {
  const isAdmin = state.profile?.role === "admin";
  const st = state.promoStatus;
  const dispatched = new Set((state.deliveryQueue || []).filter((d) => d.order_id && d.status !== "cancelled").map((d) => d.order_id));
  const ready = (state.operationsOrders || []).filter((o) => o.product_id && ["confirmed", "in_progress"].includes(o.status) && !dispatched.has(o.id));
  const areaSelect = (state.deliveryAreas || []).length ? `<select name="area" required><option value="">المنطقة</option>${state.deliveryAreas.map((a) => `<option value="${escapeHTML(a.name)}">${escapeHTML(a.name)}</option>`).join("")}</select>` : "";
  const dispatchCards = ready.map((o) => `<article class="order-card"><div class="order-card-top"><strong>${escapeHTML(o.ref)}</strong><span class="status-pill">${escapeHTML(statusLabel(o.status))}</span></div><div class="order-meta"><span>إلى: ${escapeHTML(o.address || "")}</span></div><form data-form="dispatch-order" data-order-id="${escapeHTML(o.id)}">${areaSelect}<button class="btn btn-primary btn-small" type="submit" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>تحويل لمندوب توصيل</button></form></article>`).join("");
  const num = (v) => (v == null ? "" : escapeHTML(v));
  const promoPanel = !isAdmin ? "" : `
    <section class="page-panel delivery-panel" id="delivery-promo-admin">
      <div class="section-heading"><div><span class="eyebrow">عرض التوصيل</span><h2>خصم التوصيل (بحد أقصى)</h2></div></div>
      ${st ? `<p data-promo-status><strong>${st.out_open ? "العرض يعمل" : "العرض متوقف"}</strong> · المستخدم ${escapeHTML(st.out_free_used)} من ${escapeHTML(st.out_free_max)} توصيلة · الملتزم به ${escapeHTML(formatEGP(st.out_committed_egp))} من ${escapeHTML(formatEGP(st.out_budget_egp))} · المتبقي ${escapeHTML(formatEGP(st.out_remaining_egp))} · تم تسليم ${escapeHTML(st.out_delivered_free)} · داخل شبين ${escapeHTML(st.out_free_inside)} / خارجها ${escapeHTML(st.out_free_outside)} · أقصى تكلفة محتملة ${escapeHTML(formatEGP(st.out_worst_case_egp))}</p>` : ""}
      <form data-form="delivery-promo">
        <label class="check-row"><input type="checkbox" name="enabled" ${st && st.out_enabled ? "checked" : ""}><span>تشغيل العرض</span></label>
        <label>السعر المعتاد (جنيه)<input name="listFee" type="number" min="0" max="500" value="${num(st ? st.out_list_fee : 20)}"></label>
        <label>أجر المندوب داخل شبين (جنيه، اتجاه واحد)<input name="payInside" type="number" min="0" max="500" value="${num(st ? st.out_pay_inside : 20)}" required></label>
        <label>أجر المندوب خارج شبين (جنيه، اتجاه واحد)<input name="payOutside" type="number" min="0" max="500" value="${num(st ? st.out_pay_outside : 35)}" required></label>
        <label>أقصى عدد توصيلات بالعرض<input name="maxFree" type="number" min="1" max="100000" value="${num(st ? st.out_free_max : "")}" required></label>
        <label>الحد لكل عميل<input name="perCustomer" type="number" min="1" max="20" value="${num(st ? st.out_per_customer : 1)}" required></label>
        <label>الميزانية القصوى (جنيه، حتى 5000)<input name="budget" type="number" min="1" max="5000" value="${num(st ? st.out_budget_egp : "")}" required></label>
        <label>ينتهي في (اختياري)<input name="ends" type="datetime-local"></label>
        <button class="btn btn-primary" type="submit" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>حفظ العرض</button>
      </form>
      <form data-form="delivery-areas"><p class="muted">المنطقة التي يختارها العميل (أو الموظف لطلبات المتجر) تحدد أجر المندوب: داخل شبين أو خارجها. بدون مناطق لا يمكن تشغيل العرض.</p><label>داخل شبين القناطر (واحدة في كل سطر)<textarea name="inside" rows="3">${escapeHTML((state.deliveryAreas || []).filter((a) => a.zone === "inside").map((a) => a.name).join("\n"))}</textarea></label><label>خارج شبين (واحدة في كل سطر)<textarea name="outside" rows="3">${escapeHTML((state.deliveryAreas || []).filter((a) => a.zone === "outside").map((a) => a.name).join("\n"))}</textarea></label><button class="btn btn-outline" type="submit" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>حفظ المناطق</button></form>
    </section>`;
  const lc = state.loyaltyConfig;
  const loyaltyPanel = !isAdmin || !lc ? "" : `
    <section class="page-panel delivery-panel" id="loyalty-admin">
      <div class="section-heading"><div><span class="eyebrow">المكافآت</span><h2>إعدادات نقاط وكاش باك العملاء</h2></div></div>
      <p class="muted">إعدادات فقط. مفيش سحب نقدي ولا دفع. النقاط بتتسجل بعد ما العميل يأكد استلام الطلب.</p>
      <form data-form="loyalty-config">
        <label>نقاط لكل 100 جنيه<input name="pointsPer100" type="number" min="0" max="100" value="${num(lc.points_per_100egp)}" required></label>
        <label>الكاش باك بالنسبة المئوية (بالـ bp: 100 = 1%)<input name="cashbackBp" type="number" min="0" max="1000" value="${num(lc.cashback_bp)}" required></label>
        <label>حد المستوى الفضي (نقطة)<input name="silver" type="number" min="1" value="${num(lc.silver_points)}" required></label>
        <label>حد المستوى الذهبي (نقطة)<input name="gold" type="number" min="2" value="${num(lc.gold_points)}" required></label>
        <button class="btn btn-primary" type="submit" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>حفظ الإعدادات</button>
      </form>
    </section>`;
  const supportPanel = !isAdmin ? "" : `
    <section class="page-panel delivery-panel" id="support-admin">
      <div class="section-heading"><div><span class="eyebrow">خدمة العملاء</span><h2>رقم الدعم الرسمي</h2></div></div>
      <p class="muted">بيظهر في تبويب خدمة العملاء كزر اتصال وواتساب. سيبه فاضي لإخفائه.</p>
      <form data-form="support-contact">
        <label>رقم الدعم<input name="phone" type="tel" inputmode="tel" dir="ltr" maxlength="20" value="${escapeHTML(state.supportPhone || "")}" placeholder="01XXXXXXXXX"></label>
        <button class="btn btn-primary" type="submit" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>حفظ الرقم</button>
      </form>
    </section>`;
  const doctors = (state.operationsProviders || []).filter((p) => p.kind === "doctor" && p.approved);
  const feePanel = !isAdmin || !doctors.length ? "" : `
    <section class="page-panel" id="clinic-fees-admin"><div class="section-heading"><div><span class="eyebrow">العيادات</span><h2>سعر الكشف لكل طبيب</h2></div></div>
      ${doctors.map((p) => `<form data-form="clinic-fee" data-provider-id="${escapeHTML(p.id)}"><label>${escapeHTML(p.display_name)}${p.is_test ? " (تجريبي)" : ""}<input name="fee" type="number" min="1" max="100000" value="${num(state.clinicFees[p.id])}" placeholder="غير محدد"></label><button class="btn btn-outline btn-small" type="submit" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>حفظ السعر</button></form>`).join("")}
    </section>`;
  return promoPanel + loyaltyPanel + supportPanel + `<section class="page-panel delivery-panel" id="dispatch-orders"><div class="section-heading"><div><span class="eyebrow">توصيل</span><h2>طلبات المتجر الجاهزة للتوصيل</h2></div></div>${dispatchCards || '<p class="tracking-empty">مفيش طلبات متجر مؤكدة مستنية مندوب.</p>'}</section>` + feePanel;
}

function hasIntakeContent(v) {
  return !!v && ((String(v.complaint || "").trim().length > 0) || (Array.isArray(v.urls) && v.urls.length > 0));
}

function clinicIntakeOrders() {
  const cache = state.intakeView || {};
  return (state.providerOrders || [])
    .filter((o) => o.sector === "clinic" && ["new", "confirmed"].includes(o.status))
    .map((o) => ({ order: o, view: cache[o.id] }))
    .filter((row) => hasIntakeContent(row.view))
    .sort((x, y) => String(y.order.scheduled_at || "").localeCompare(String(x.order.scheduled_at || "")));
}

async function prefetchClinicIntake() {
  if (state.profile?.role !== "doctor") return;
  const cache = state.intakeView || {};
  const pending = (state.providerOrders || [])
    .filter((o) => o.sector === "clinic" && ["new", "confirmed"].includes(o.status) && !(o.id in cache))
    .slice(0, 20);
  if (!pending.length) return;
  const next = { ...cache };
  let changed = false;
  await Promise.all(pending.map(async (o) => {
    try {
      const v = await dataApi.getVisitIntake(o.id);
      const urls = v ? (await Promise.all((v.image_paths || []).map((x) => dataApi.getIntakeImageUrl(x).catch(() => null)))).filter(Boolean) : [];
      next[o.id] = v ? { complaint: v.complaint || "", urls, patient_name: v.patient_name || "" } : null;
      changed = true;
    } catch { /* keep it uncached and try again on the next load */ }
  }));
  if (!changed) return;
  state.intakeView = next;
  render();
}

function clinicIntakeSection() {
  if (state.profile?.role !== "doctor") return "";
  const rows = clinicIntakeOrders().slice(0, 6);
  if (!rows.length) return "";
  return `<section class="page-panel intake-panel"><div class="section-heading"><div><span class="eyebrow">قبل الكشف</span><h2>شكاوى المرضى وصورهم</h2></div></div>
    <p class="geo-hint">بتظهر لك الحجوزات اللي فيها شكوى أو صور بس، الأحدث الأول، وبتتحذف بعد 30 يوم من انتهاء الحجز.</p>
    ${rows.map(({ order: o, view: v }) => `<article class="intake-card"><strong>${escapeHTML(v.patient_name || o.ref || "")}</strong> <span>${o.scheduled_at ? escapeHTML(formatAppointment(o.scheduled_at)) : ""}</span>${v.patient_name ? `<span class="geo-hint">${escapeHTML(o.ref || "")}</span>` : ""}
      ${String(v.complaint || "").trim() ? `<p>${escapeHTML(v.complaint)}</p>` : ""}
      ${(v.urls || []).length ? `<div class="intake-imgs">${(v.urls || []).map((u) => `<a href="${escapeHTML(u)}" target="_blank" rel="noopener"><img src="${escapeHTML(u)}" alt="صورة من المريض"></a>`).join("")}</div>` : ""}
    </article>`).join("")}</section>`;
}

// The doctor hands his secretary a code from his own account. She signs in with her phone, not his.
function clinicStaffSection() {
  if (state.profile?.role !== "doctor") return "";
  return `<section class="page-panel" id="clinic-staff"><div class="section-heading"><div><span class="eyebrow">العيادة</span><h2>سكرتيرة العيادة</h2></div></div>
    <p>الكود اللي هيطلع هنا هيستخدمه مرة واحدة: هي تدخل بحسابها ورقم موبايلها وتكتبه، فتبقى ماسكة طابور النهارده. <strong>مش بتدخل بحسابك، ومش بتشوف روشتة ولا ملف طبي.</strong></p>
    <form data-form="staff-invite" novalidate>
      <label>اسمها<input name="name" maxlength="60" placeholder="مثال: أ. هدى"></label>
      <label>موبايلها (اختياري)<input name="phone" inputmode="numeric" maxlength="11" placeholder="01xxxxxxxxx"></label>
      <button class="btn btn-primary btn-small" type="submit" ${state.busy ? "disabled" : ""}>اعمل كود دعوة</button>
    </form>
    ${state.staffInviteCode ? `<p class="staff-code">الكود: <strong dir="ltr">${escapeHTML(state.staffInviteCode)}</strong></p><p class="geo-hint">صالح ٧ أيام ولمرة واحدة.</p>` : ""}
  </section>`;
}

function doctorScheduleSection() {
  if (state.profile?.role !== "doctor" || !state.providerRecord?.id || !Array.isArray(state.mySchedule)) return "";
  const byDay = Object.fromEntries(state.mySchedule.map((r) => [r.weekday, r]));
  const hm = (v) => String(v || "").slice(0, 5);
  const rows = WEEKDAYS_AR.map((name, i) => {
    const r = byDay[i];
    return `<form class="schedule-row" data-form="doctor-schedule" data-weekday="${i}"><strong>${name}</strong>
      <label>من<select name="start" required>${clinicTimeOptions(r ? hm(r.start_time) : APPLY_CLINIC_DEFAULT_START)}</select></label>
      <label>إلى<select name="end" required>${clinicTimeOptions(r ? hm(r.end_time) : APPLY_CLINIC_DEFAULT_END)}</select></label>
      <label>مدة الكشف (دقيقة)<input name="slot" type="number" min="10" max="120" value="${r ? r.slot_minutes : 30}" required></label>
      <button class="btn btn-outline btn-small" type="submit" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>حفظ</button>
      ${r ? `<button class="btn btn-outline btn-small" type="button" data-action="schedule-clear" data-weekday="${i}" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>مسح اليوم</button>` : ""}</form>`;
  }).join("");
  return `<section class="page-panel" id="doctor-schedule"><div class="section-heading"><div><span class="eyebrow">العيادة</span><h2>مواعيد الكشف الأسبوعية</h2></div></div><p>اختر ساعات عملك لكل يوم. المرضى يحجزون فقط داخل هذه الساعات.</p>${rows}</section>`;
}

function cashBlock(item, role) {
  if (role !== "courier" || !["picked_up", "delivered"].includes(item.status) || !(item.customer_fee_egp > 0)) return "";
  const c = (state.cash.rows || {})[item.id];
  if (!c) return "";
  if (c.status === "pending") {
    const off = state.busy || CONFIG.isPublicPreview ? "disabled" : "";
    return `<div class="geo-card cash-box" data-cash-box="${escapeHTML(item.id)}"><strong>تحصيل الرسوم: ${escapeHTML(formatEGP(c.due))}</strong><span class="geo-hint">حصّل المبلغ من العميل قبل التحرك. لا يمكن تسليم الطلب قبل تسجيل التحصيل.</span><label>المبلغ الذي حصّلته<input name="cash_amount" type="number" min="0" max="5000" value="${escapeHTML(String(c.due))}"></label><label>ملاحظة (مطلوبة لو المبلغ مختلف أو لم تحصّل)<input name="cash_note" maxlength="200"></label><div class="geo-actions"><button class="btn btn-primary btn-small" data-action="courier-collect" data-collected="1" data-request-id="${escapeHTML(item.id)}" ${off}>تم التحصيل</button><button class="btn btn-outline btn-small" data-action="courier-collect" data-collected="0" data-request-id="${escapeHTML(item.id)}" ${off}>لم يتم التحصيل</button></div></div>`;
  }
  const label = c.status === "collected" ? `تم تحصيل ${formatEGP(c.collected)}${c.remitted ? " (تم توريده لوصلة)" : " (لم يتم توريده بعد)"}` : c.status === "waived" ? "تم التنازل عن الرسوم" : "لم يتم التحصيل";
  return `<p class="geo-hint">${escapeHTML(label)}</p>`;
}

function burnHtml() {
  const b = state.cash.burn;
  if (!b) return "";
  return `<div class="geo-card cash-burn"><strong>تكلفة تسويق / اكتساب عملاء (التوصيل)، تراكمي: ${escapeHTML(formatEGP(b.total))}</strong><span>عروض مجانية: ${escapeHTML(String(b.freeCount))} طلب بتكلفة ${escapeHTML(formatEGP(b.freeCost))} · دعم التوصيل داخل شبين: ${escapeHTML(String(b.subsidyCount))} طلب بتكلفة ${escapeHTML(formatEGP(b.subsidy))} ${b.cap > 0 ? `· سقف الميزانية ${escapeHTML(formatEGP(b.cap))} · المتبقي ${escapeHTML(formatEGP(b.remaining))}` : "· لا يوجد سقف ميزانية مفعّل"}</span><span class="geo-hint">بند منفصل، لعرضه فقط. يُقابَل لاحقًا بعمولات الخدمات الأخرى، ولا توجد إيرادات أخرى حتى الآن.</span></div>`;
}

function cashSummaryHtml(role) {
  return (role === "staff" ? burnHtml() : "") + cashSummaryInner(role);
}

function cashSummaryInner(role) {
  if (role === "courier" && state.cash.summary) {
    const s = state.cash.summary;
    return `<div class="geo-card cash-summary"><strong>النقدية معك: ${escapeHTML(formatEGP(s.holding))}</strong><span>لم تُورَّد لوصلة بعد. بانتظار تسجيل التحصيل: ${escapeHTML(String(s.pending))}. تم توريده: ${escapeHTML(formatEGP(s.remitted))}.</span></div>`;
  }
  if (role === "staff" && Array.isArray(state.cash.ledger) && state.cash.ledger.length) {
    const off = state.busy || CONFIG.isPublicPreview ? "disabled" : "";
    return `<div class="geo-card cash-ledger"><strong>النقدية مع المناديب</strong>${state.cash.ledger.map((l) => `<div class="order-meta"><span>${escapeHTML(l.name)}: معه ${escapeHTML(formatEGP(l.holding))} · بانتظار التسجيل ${escapeHTML(String(l.pending))} · لم يحصّل ${escapeHTML(String(l.notCollected))} · تم توريد ${escapeHTML(formatEGP(l.remitted))} · أجر المندوب ${escapeHTML(formatEGP(l.courierPay))} · صافي وصلة ${escapeHTML(formatEGP(l.share))}${l.subsidy > 0 ? ` (دعم ${escapeHTML(formatEGP(l.subsidy))})` : ""}</span>${l.holding > 0 ? `<button class="btn btn-primary btn-small" data-action="staff-remit" data-courier="${escapeHTML(l.courier)}" data-amount="${escapeHTML(String(l.holding))}" ${off}>تسجيل توريد ${escapeHTML(formatEGP(l.holding))}</button>` : ""}</div>`).join("")}</div>`;
  }
  return "";
}

async function loadCash() {
  const role = state.profile?.role;
  try {
    if (role === "courier") {
      state.cash.summary = await dataApi.getCashSummary();
      state.cash.rows = Object.fromEntries((await dataApi.getCourierCollections()).map((r) => [r.delivery, r]));
    } else if (role === "admin" || role === "staff") {
      state.cash.ledger = await dataApi.getStaffCashLedger();
      state.cash.burn = await dataApi.getStaffBurn();
    }
  } catch { state.cash = { summary: null, rows: {}, ledger: null }; }
}

function deliveryQueueCards(role) {
  return state.deliveryQueue.map((item) => {
    const couriers = (state.operationsProviders || []).filter((p) => p.kind === "courier" && p.approved && p.active && !p.is_test);
    let action = "";
    if (role === "staff" && item.status === "new") {
      action = `<form data-form="delivery-assign" data-request-id="${escapeHTML(item.id)}"><label>المندوب<select name="courier_id" required><option value="">اختر مندوبًا</option>${couriers.map((p) => `<option value="${escapeHTML(p.id)}">${escapeHTML(p.display_name)}</option>`).join("")}</select></label><button class="btn btn-primary btn-small" type="submit" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>تعيين</button></form>${couriers.length ? "" : '<p class="tracking-empty">مفيش مندوب معتمد ونشط.</p>'}`;
    }
    if (role === "courier" && item.status === "assigned") {
      action = `<button class="btn btn-primary btn-small" data-action="courier-delivery" data-to="picked_up" data-request-id="${escapeHTML(item.id)}" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>تم الاستلام من المرسل</button>`;
    }
    if (role === "courier" && item.status === "picked_up") {
      action = `<button class="btn btn-primary btn-small" data-action="courier-delivery" data-to="delivered" data-request-id="${escapeHTML(item.id)}" ${state.busy || CONFIG.isPublicPreview || (state.cash.rows || {})[item.id]?.status === "pending" ? "disabled" : ""}>تم التسليم</button>`;
    }
    let mapBlock = "";
    if (["assigned", "picked_up"].includes(item.status) && (role === "courier" || role === "staff")) {
      const route = state.deliveryRoutes[item.id];
      if (route && route.none) mapBlock = '<p class="geo-hint">لم يحدد العميل موقعًا على الخريطة لهذا الطلب.</p>';
      else if (route && route.pickup) {
        const to = directionsLinks(route.dropoff.lat, route.dropoff.lng);
        const from = directionsLinks(route.pickup.lat, route.pickup.lng);
        mapBlock = `<div class="geo-card"><div class="geo-map" data-route-map="${escapeHTML(item.id)}" aria-label="خريطة الاستلام والتسليم"></div><div class="geo-actions"><a class="btn btn-outline btn-small" href="${escapeHTML(from.google)}" target="_blank" rel="noopener">اتجاهات للاستلام</a><a class="btn btn-outline btn-small" href="${escapeHTML(to.google)}" target="_blank" rel="noopener">اتجاهات للتسليم</a></div></div>`;
      } else if (route && route.error) mapBlock = `<p class="form-error">${escapeHTML(route.error)}</p>`;
      else mapBlock = `<button class="btn btn-outline btn-small" data-action="delivery-map" data-request-id="${escapeHTML(item.id)}">عرض الاستلام والتسليم على الخريطة</button>`;
    }
    return `<article class="order-card"><div class="order-card-top"><strong>${escapeHTML(item.ref)}</strong><span class="status-pill">${escapeHTML(statusLabel(item.status))}</span></div><div class="order-name">${escapeHTML(item.what_to_deliver)}</div>${cashBlock(item, role)}${mapBlock}<div class="order-meta"><span>من: ${escapeHTML(item.pickup_address)}</span></div><div class="order-meta"><span>إلى: ${escapeHTML(item.dropoff_address)}</span></div>${item.area ? `<div class="order-meta"><span>المنطقة: ${escapeHTML(item.area)}</span></div>` : ""}${noConfirmFlag(item, role)}${deliveryMoneyLine(item, role)}${action}</article>`;
  }).join("");
}

function deliveryQueueSection(role) {
  if (!Array.isArray(state.deliveryQueue)) return "";
  const cards = deliveryQueueCards(role);
  return `<section class="page-panel delivery-panel"><div class="section-heading"><div><span class="eyebrow">توصيل</span><h2>${role === "staff" ? "طلبات التوصيل" : "توصيلاتي"}</h2></div></div>${cashSummaryHtml(role)}${cards || '<p class="tracking-empty">مفيش طلبات توصيل.</p>'}</section>`;
}

function operationsView() {
  const ops = lazyModule("operations", () => import("./operations.js"));
  if (!ops.mod) return lazyScreen(ops);
  return ops.mod.renderOperationsView({
    profile: state.profile,
    orders: state.operationsOrders,
    providers: state.operationsProviders,
    services: state.operationsServices,
    latestInviteCode: state.latestInviteCode,
    coverage: state.operationsCoverage,
    changeRequests: state.opsChangeRequests,
    preview: CONFIG.isPublicPreview,
    saving: state.operationsSaving,
    approvalDrafts: state.approvalDrafts,
    offers: state.operationsOffers,
    analytics: state.analytics,
    paymentSummary: state.paymentSummary,
    commissionErrors: state.commissionErrors,
    health: state.channelHealth,
    accountRecovery: state.accountRecovery,
    whatsapp: { status: state.whatsappStatus, recent: state.whatsappRecent },
    customRequests: state.customQueue,
    orderFilter: state.opsFilter,
    ordersLimit: (state.listLimits && state.listLimits.opsOrders) || ORDERS_PAGE_SIZE
  }) + staffProductImportSection() + notificationsSection() + (CONFIG.returnsEnabled ? returnsPart("staffReturnsSection", state.returns, state.busy || state.operationsSaving || CONFIG.isPublicPreview, (state.operationsProviders || []).filter((p) => p.kind === "courier" && p.approved && p.active && !p.is_test)) : "") + deliveryQueueSection("staff") + staffDeliveryTools();
}

function crmView() {
  const crm = lazyModule("crm", () => import("./crm.js"));
  if (!crm.mod) return lazyScreen(crm);
  return crm.mod.renderCrmView({
    profile: state.profile,
    metrics: state.crmMetrics,
    providers: state.crmProviders,
    customers: state.crmCustomers,
    leads: state.crmLeads,
    tasks: state.crmTasks,
    tickets: state.crmTickets,
    selectedCustomerId: state.crmSelectedCustomerId,
    customer360: state.crmCustomer360,
    preview: CONFIG.isPublicPreview,
    saving: state.crmSaving,
    error: state.crmError
  });
}


function intakeJumpCard() {
  if (state.profile?.role !== "doctor") return "";
  const n = clinicIntakeOrders().length;
  if (!n) return "";
  return `<button type="button" class="intake-jump" data-action="goto-intake"><strong>شكاوى المرضى وصورهم</strong><span>${n} شكوى من المرضى. اضغط تشوف الشكوى والصور قبل الكشف.</span></button>`;
}

function providerGuestView() {
  const authed = !!state.profile;
  const canApply = authed && isCustomerLike();
  return `<section class="pg" data-theme="maintenance"><div class="pg-ico">${icon(sectorIconSvg("maintenance"))}</div><h1>عندك سباكة أو كهرباء أو نجارة؟</h1><p>سجل كمقدم خدمة في وصلة، واعتمد حسابك، واستقبل طلبات منطقتك.</p><ul class="pg-list"><li>طلبات بتوصلك على جهازك</li><li>إدارة مواعيدك أو منتجاتك من مكان واحد</li><li>الدفع عند الاستلام وبدون عمولات مخفية</li></ul><p class="form-footnote">الحساب بيتعتمد قبل استقبال الطلبات.</p><a class="btn btn-primary btn-cta" href="/join">سجل كمقدم خدمة</a>${authed ? '<button class="btn btn-outline btn-block" data-action="provider-invite">عندي دعوة مقدم خدمة</button>' : ""}<button class="btn btn-outline btn-block" data-action="home">رجوع للرئيسية</button></section>`;
}

function merchantDayKey(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function merchantOrderCard(order) {
  const pick = state.prepPick?.[order.id];
  const total = Number(order.price_egp);
  const qty = Number(order.quantity) || 1;
  const name = order.product_name || "منتج";
  const lines = orderLinesOf(order);
  // One order, several lines: the merchant reads every صنف under the same order number.
  const itemsHtml = lines.length > 1
    ? lines.map((line) => `<div class="mo-item"><span>${escapeHTML(String(line.product_name))} × ${escapeHTML(String(Number(line.quantity) || 1))}</span><strong>${escapeHTML(formatEGP(Number(line.line_total_egp) || 0))}</strong></div>`).join("")
    : `<div class="mo-item"><span>${escapeHTML(name)} × ${escapeHTML(String(qty))}</span><strong>${escapeHTML(formatEGP(Number.isFinite(total) ? total : 0))}</strong></div>`;
  const chips = [10, 20, 30].map((minutes) => `<button type="button" class="mo-prep-chip ${Number(pick) === minutes ? "is-active" : ""}" data-action="prep-pick" data-order-id="${escapeHTML(order.id)}" data-minutes="${minutes}">${minutes} د</button>`).join("");
  return `<article class="mo-card" data-order-id="${escapeHTML(order.id)}">
    <div class="mo-head"><strong dir="ltr">#${escapeHTML(String(order.ref || "").replace(/^[A-Za-z]+-/, ""))}</strong><span class="mo-when">${escapeHTML(shortWhen(order.created_at))}</span></div>
    <div class="mo-items">${itemsHtml}</div>
    ${order.address ? `<p class="mo-addr">${escapeHTML(String(order.address).slice(0, 120))}</p>` : ""}
    <div class="mo-total"><span>الدفع عند الاستلام</span><strong>${escapeHTML(formatEGP(Number.isFinite(total) ? total : 0))}</strong></div>
    <div class="mo-prep" role="group" aria-label="وقت التجهيز"><span>وقت التجهيز</span>${chips}</div>
    ${state.telegramLinked === true ? "" : '<div class="mo-no-channel" role="status"><p>الطلب ده مش هيوصلك عليه تنبيه: مفيش تيليجرام مربوط. اربط تيليجرام من هنا في دقيقة.</p><button class="btn btn-primary btn-small" type="button" data-action="link-telegram-open">اربط تيليجرام الآن</button></div>'}
    <div class="mo-actions">
      <button class="btn btn-primary" type="button" data-action="store-respond" data-accept="yes" data-order-id="${escapeHTML(order.id)}" ${state.providerSaving || CONFIG.isPublicPreview ? "disabled" : ""}>اقبل الطلب</button>
      <button class="btn btn-outline" type="button" data-action="store-respond" data-accept="no" data-order-id="${escapeHTML(order.id)}" ${state.providerSaving || CONFIG.isPublicPreview ? "disabled" : ""}>معتذر</button>
    </div>
  </article>`;
}

// Cash for the orders accepted today. A delivered order counts as collected on its own; the button is for exceptions.
function merchantCashSection(accepted) {
  if (!accepted.length) return "";
  const collected = accepted.filter((o) => ["collected", "short"].includes(o.payment_status)).reduce((sum, o) => sum + (Number(o.payment_collected_egp) || 0), 0);
  const open = accepted.filter((o) => o.payment_status === "due").reduce((sum, o) => sum + (Number(o.payment_due_egp) || 0), 0);
  const corrected = accepted.filter((o) => o.payment_auto === false && ["short", "unpaid", "collected"].includes(o.payment_status)).length;
  const off = state.providerSaving || CONFIG.isPublicPreview ? "disabled" : "";
  const rows = accepted.map((o) => `<article class="mo-cash-row">
      <div class="mo-head"><strong dir="ltr">#${escapeHTML(String(o.ref || "").replace(/^[A-Za-z]+-/, ""))}</strong><span class="mo-when">${escapeHTML(statusLabel(o.status))}</span></div>
      ${paymentLine(o)}
      ${o.status === "done" && o.payment_due_egp != null && ["collected", "short", "unpaid"].includes(o.payment_status) ? `<button class="btn btn-outline btn-small" type="button" data-action="order-payment-correct" data-order-id="${escapeHTML(o.id)}" data-due="${escapeHTML(String(o.payment_due_egp))}" ${off}>المبلغ اللي اتحصل مختلف</button>` : ""}
    </article>`).join("");
  return `<div class="mo-cash" id="merchant-cash">
    <h3>الدفع النقدي النهارده</h3>
    <div class="mb-stats">
      <div class="mb-stat"><span>نقدًا محصّل</span><strong>${escapeHTML(formatEGP(collected))}</strong><small>${corrected ? `منها ${corrected} اتسجل يدويًا` : "بعد تسليم الطلب"}</small></div>
      <div class="mb-stat"><span>لسه مستحق</span><strong>${escapeHTML(formatEGP(open))}</strong><small>طلبات لم تُسلّم بعد</small></div>
    </div>
    <p class="mo-cash-note">الطلب اللي يتسلّم بيتسجل إنه اتدفع كامل لوحده. لو العميل دفع أقل، اضغط على الزرار. المبلغ هنا هو كل اللي العميل بيدفعه (البضاعة + التوصيل)، مش حساب المندوب.</p>
    ${rows}
  </div>`;
}

function merchantOrderBoard() {
  if (state.profile?.role !== "merchant") return "";
  const all = (state.providerOrders || []).filter((order) => order.sector === "store");
  const todayKey = merchantDayKey(new Date());
  const fresh = all.filter((order) => order.status === "new").sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const accepted = all.filter((order) => !["new", "cancelled"].includes(order.status) && merchantDayKey(order.created_at) === todayKey);
  const sales = accepted.reduce((sum, order) => sum + (Number(order.price_egp) || 0), 0);
  return `<section class="page-panel merchant-board" id="merchant-orders">
    <div class="section-heading"><div><span class="eyebrow">متجري</span><h2>طلبات المتجر</h2></div></div>
    <div class="mb-stats">
      <div class="mb-stat"><span>مبيعات النهارده</span><strong>${escapeHTML(formatEGP(sales))}</strong><small>${accepted.length} طلب مقبول</small></div>
      <div class="mb-stat is-fresh"><span>طلبات جديدة</span><strong>${fresh.length}</strong><small>مستنية ردك</small></div>
    </div>
    ${pushSection()}
    ${fresh.length ? `<div class="mo-list">${fresh.map((order) => merchantOrderCard(order)).join("")}</div>` : '<p class="tracking-empty">مفيش طلبات جديدة دلوقتي.</p>'}
    ${merchantCashSection(accepted)}
  </section>`;
}

function providerView() {
  if (!["doctor", "technician", "teacher", "courier", "merchant"].includes(state.profile?.role)) return providerGuestView();
  const prov = lazyModule("provider", () => import("./provider.js"));
  if (!prov.mod) return lazyScreen(prov);
  const pTheme = ({ doctor: "clinic", teacher: "education", merchant: "market", courier: "delivery", technician: "maintenance" })[state.providerRecord?.kind] || "maintenance";
  return `<div class="prov-wrap" data-theme="${pTheme}">` + (["merchant", "technician"].includes(state.profile?.role) ? prov.mod.telegramBanner({ linked: state.telegramLinked, stale: state.telegramLinkStale }) : "") + (state.providerRecord?.approved && !state.providerPhone ? prov.mod.merchantPhoneBanner() : "") + merchantOrderBoard() + (CONFIG.returnsEnabled && state.profile?.role === "merchant" ? returnsPart("merchantReturnsSection", state.returns, state.providerSaving || state.busy || CONFIG.isPublicPreview) : "") + intakeJumpCard() + prov.mod.renderProviderView({
    art: SEC_ART[pTheme] || "",
    profile: state.profile,
    provider: state.providerRecord,
    orders: state.providerOrders,
    missed: state.providerMissed,
    products: state.merchantProducts,
    statement: state.commissionStatement,
    telegram: { linked: state.telegramLinked, link: state.telegramLink },
    limit: (state.listLimits && state.listLimits.providerOrders) || ORDERS_PAGE_SIZE,
    preview: CONFIG.isPublicPreview,
    saving: state.providerSaving,
    error: state.providerError,
    geoCards: state.geoCards,
    clinicDraft: state.clinicDraft,
    orderFilter: state.providerFilter
  }) + notificationsSection() + (state.profile?.role === "courier" ? deliveryQueueSection("courier") : "") + clinicIntakeSection() + clinicStaffSection() + doctorScheduleSection() + teacherSection() + teacherCatalogueSection() + merchantProductsSection() + healthProviderSection() + doctorProceduresSection() + doctorProcedureRecordSection() + medicalNotesSection() + "</div>";
}

function roadmapView() {
  const rm = lazyModule("roadmap", () => import("./roadmap.js"));
  if (!rm.mod) return lazyScreen(rm);
  return rm.mod.renderRoadmapPage({
    items: state.roadmapItems,
    profile: state.profile,
    preview: CONFIG.isPublicPreview,
    error: state.roadmapError,
    audit: state.roadmapAudit,
    savingId: state.roadmapSavingId
  });
}

function authModal() {
  // Signup is closed on the isolated test backend and on preview hosts: no registration copy or switch to it.
  const signupClosed = CONFIG.isPublicPreview || CONFIG.isTestBackend;
  const register = state.authMode === "register" && !signupClosed;
  return `
    <div class="modal-backdrop" data-action="backdrop">
      <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="auth-title">
        <button class="modal-close" data-action="close-modal" aria-label="إغلاق">×</button>
        <span class="eyebrow">حساب وصلة</span>
        <h2 id="auth-title">${register ? "إنشاء حساب جديد" : "مرحبًا بعودتك"}</h2>
        ${state.authNotice ? `<p class="auth-notice" role="status">${escapeHTML(state.authNotice)}</p>` : ""}
        <p class="modal-subtitle">${register ? "استخدم رقم موبايلك أو بريدك الإلكتروني لإنشاء الحساب." : signupClosed ? "الدخول متاح بحسابات الاختبار فقط في هذه النسخة." : "ادخل برقم الموبايل أو البريد الإلكتروني وكلمة المرور."}</p>
        <form data-form="auth" novalidate>
          ${register ? `
            <label>الاسم بالكامل<input name="full_name" required minlength="2" maxlength="60" autocomplete="name" placeholder="الاسم بالكامل"></label>
          ` : ""}
          <label>رقم الموبايل أو البريد الإلكتروني
            <input name="identifier" type="text" required autocomplete="username" inputmode="text"
              placeholder="01xxxxxxxxx أو name@gmail.com">
          </label>
          <label>كلمة المرور<input name="password" type="password" required minlength="8" autocomplete="${register ? "new-password" : "current-password"}" placeholder="8 أحرف على الأقل"></label>
          ${register ? `
            <label>بريد إلكتروني للاستعادة (اختياري)
              <input name="recovery_email" type="email" autocomplete="email" placeholder="name@gmail.com">
              <span class="field-hint">لو سجلت برقم الموبايل، البريد ده هو الطريق الوحيد اللي تقدر ترجّع بيه كلمة السر بنفسك.</span>
            </label>
          ` : ""}
          ${register ? `
            <label class="check-row"><input type="checkbox" name="terms" required><span>أوافق على <a href="/terms.html" target="_blank" rel="noopener">شروط الاستخدام</a>.</span></label>
            <label class="check-row"><input type="checkbox" name="privacy" required><span>أوافق على <a href="/privacy.html" target="_blank" rel="noopener">سياسة الخصوصية</a>.</span></label>
          ` : ""}
          ${CONFIG.turnstileSiteKey ? '<div class="cf-turnstile" data-turnstile-slot="auth"></div>' : ""}
          <button class="btn btn-primary btn-block" type="submit" ${state.busy ? "disabled" : ""}>${state.busy ? "بيتنفّذ..." : (register ? "إنشاء الحساب" : "تسجيل الدخول")}</button>
        </form>
        ${!register && !signupClosed ? '<button class="switch-auth" data-action="forgot-password">استعادة حساب البريد الإلكتروني</button>' : ""}
        ${!register ? '<button class="switch-auth" data-action="account-recovery">مش قادر تدخل؟ اطلب استعادة الحساب</button>' : ""}
        ${shouldShowGoogleButton({ googleEnabled: state.googleAuthEnabled, isPublicPreview: CONFIG.isPublicPreview, register }) ? '<button class="btn btn-outline btn-block" type="button" data-action="google-auth">المتابعة باستخدام Google</button>' : ""}
        ${signupClosed ? "" : `<p class="form-footnote">${state.phoneAuthReady ? "الدخول وإنشاء الحساب برقم الهاتف وكلمة مرور دون SMS. اكتب بريدك الإلكتروني في الخانة الاختيارية عشان تقدر ترجّع كلمة السر بنفسك." : "تقدر تدخل برقم الموبايل للحسابات الموجودة من غير SMS. تسجيل حساب جديد برقم الهاتف يحتاج إعدادًا إضافيًا؛ استخدم بريدًا إلكترونيًا حقيقيًا للتسجيل."}</p>`}
        ${signupClosed
          ? `<p class="form-footnote preview-auth-note">${CONFIG.isPublicPreview ? "إنشاء الحسابات متوقف في نسخة المعاينة لحماية قاعدة البيانات الحية." : "إنشاء الحسابات متوقف في بيئة الاختبار. الدخول بحسابات الاختبار فقط."}</p>`
          : `<button class="switch-auth" data-action="switch-auth">${register ? "لديك حساب بالفعل؟ تسجيل الدخول" : "ليس لديك حساب؟ إنشاء حساب جديد"}</button>`}
      </section>
    </div>
  `;
}

function passwordResetModal() {
  // Email only. The phone route needed a support line we could not verify was monitored, so it is gone.
  return `
    <div class="modal-backdrop" data-action="backdrop">
      <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="reset-title">
        <button class="modal-close" data-action="close-modal" aria-label="إغلاق">×</button>
        <span class="eyebrow">استعادة الحساب</span>
        <h2 id="reset-title">نسيت كلمة المرور؟</h2>
        <p class="modal-subtitle">اكتب البريد الإلكتروني اللي على حسابك، وهنبعتلك عليه رابط آمن لإعادة تعيين كلمة المرور.</p>
        <form data-form="password-reset" novalidate>
          <label>البريد الإلكتروني<input name="email" type="email" required autocomplete="email" placeholder="name@example.com"></label>
          <button class="btn btn-outline btn-block" type="submit">إرسال رابط الاستعادة على البريد</button>
        </form>
      </section>
    </div>
  `;
}

// «مش قادر تدخل؟»: no phone call and no SMS. The request goes to the operations queue for a human, and
// nothing is promised about how fast the answer comes back.
function accountRecoveryModal() {
  if (state.recoveryRef) {
    return `
      <div class="modal-backdrop" data-action="backdrop">
        <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="recovery-request-title">
          <button class="modal-close" data-action="close-modal" aria-label="إغلاق">×</button>
          <span class="eyebrow">استعادة الحساب</span>
          <h2 id="recovery-request-title">وصلنا طلبك</h2>
          <p class="modal-subtitle">طلبك في قائمة فريق التشغيل، وحد هيراجعه ويتصرف.</p>
          <p class="auth-notice" role="status">رقم الطلب: <strong dir="ltr">${escapeHTML(state.recoveryRef)}</strong></p>
          <p class="form-footnote">لو رجعت تسأل، اذكر الرقم ده.</p>
          <button class="btn btn-outline btn-block" type="button" data-action="close-modal">تمام</button>
        </section>
      </div>
    `;
  }
  return `
    <div class="modal-backdrop" data-action="backdrop">
      <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="recovery-request-title">
        <button class="modal-close" data-action="close-modal" aria-label="إغلاق">×</button>
        <span class="eyebrow">استعادة الحساب</span>
        <h2 id="recovery-request-title">مش قادر تدخل حسابك؟</h2>
        <p class="modal-subtitle">لو حسابك على رقم موبايل ومفيش عليه بريد استعادة، اكتب رقمك وإيه اللي حصل في سطر، وفريق التشغيل هيراجع الطلب.</p>
        <form data-form="account-recovery" novalidate>
          <label>الرقم أو البريد اللي سجلت بيه
            <input name="identifier" type="text" required minlength="5" maxlength="120" autocomplete="username" placeholder="01xxxxxxxxx أو name@gmail.com">
          </label>
          <label>إيه اللي حصل؟
            <textarea name="note" rows="3" required minlength="5" maxlength="500" placeholder="مثال: نسيت كلمة السر ومفيش بريد على الحساب"></textarea>
          </label>
          <button class="btn btn-primary btn-block" type="submit" ${state.busy ? "disabled" : ""}>${state.busy ? "بيتبعت..." : "ابعت الطلب"}</button>
        </form>
        <p class="form-footnote">الطلب بيتراجع من فريق التشغيل، ومش بيتم في الحال.</p>
      </section>
    </div>
  `;
}

function passwordRecoveryModal() {
  return `
    <div class="modal-backdrop">
      <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="recovery-title">
        <span class="eyebrow">تأمين الحساب</span>
        <h2 id="recovery-title">تعيين كلمة مرور جديدة</h2>
        <p class="modal-subtitle">اختر كلمة مرور قوية لا تقل عن 8 أحرف.</p>
        <form data-form="password-recovery" novalidate>
          <label>كلمة المرور الجديدة<input name="password" type="password" required minlength="8" autocomplete="new-password"></label>
          <label>تأكيد كلمة المرور<input name="confirm_password" type="password" required minlength="8" autocomplete="new-password"></label>
          <button class="btn btn-primary btn-block" type="submit">حفظ كلمة المرور</button>
        </form>
      </section>
    </div>
  `;
}

function providerInviteModal() {
  return `
    <div class="modal-backdrop" data-action="backdrop">
      <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="provider-invite-title">
        <button class="modal-close" data-action="close-modal" aria-label="إغلاق">×</button>
        <span class="eyebrow">الانضمام إلى وصلة</span>
        <h2 id="provider-invite-title">تفعيل حساب مقدم خدمة</h2>
        <p class="modal-subtitle">أدخل كود الدعوة والبيانات المهنية. سيظل الحساب قيد المراجعة حتى اعتماد الإدارة.</p>
        <ol class="join-steps">
          <li>ابعت طلب الانضمام بالبيانات تحت.</li>
          <li>فريق وصلة يعتمد الحساب ويفتح لك لوحة مقدم الخدمة.</li>
          <li>بعد الاعتماد، اربط تيليجرام من لوحة مقدم الخدمة: الطلبات بتوصلك عليه، ومن غيره مش هتتسند لك.</li>
        </ol>
        <form data-form="provider-invite" novalidate>
          <label>كود الدعوة<input name="code" required minlength="6" maxlength="32" autocomplete="off" placeholder="كود الدعوة"></label>
          <label>الاسم الذي سيظهر للعملاء<input name="display_name" required minlength="2" maxlength="100" placeholder="الاسم أو اسم النشاط"></label>
          <label>التخصص أو نوع الخدمة<input name="specialty" required minlength="2" maxlength="120" placeholder="سباكة، كهرباء، باطنة..."></label>
          <label>منطقة التغطية<input name="area" required minlength="2" maxlength="120" placeholder="شبين القناطر والمناطق القريبة"></label>
          <button class="btn btn-primary btn-block" type="submit" ${state.providerInviteSaving || CONFIG.isPublicPreview ? "disabled" : ""}>${state.providerInviteSaving ? "بنبعت الطلب..." : "إرسال طلب الانضمام"}</button>
        </form>
        ${CONFIG.isPublicPreview ? '<p class="form-footnote preview-auth-note">تفعيل الحسابات متوقف في نسخة المعاينة.</p>' : ""}
      </section>
    </div>
  `;
}

// Open applications (Ahmed, 71939237: «فعل من غير كود دعوة، ولكن أنا أدخل أدي موافقة من عندي»).
// The trades match the approval screen one for one, so every approved provider lands on an
// existing service item instead of creating a near-duplicate.
const APPLY_SPECIALTIES = Object.freeze(["سباكة", "كهرباء", "نجارة", "تنظيف", "مكافحة حشرات", "صيانة موبايلات"]);
// The home page has nine sections. A nursing centre, a car workshop and a courier were not among the
// trades the form offered, so the people working in those three sections could not sign up at all.
const APPLY_NURSING_SPECIALTIES = Object.freeze(["رعاية كبار سن", "حقن ومحاليل", "غيار جروح", "تمريض بعد العمليات", "رعاية حديثي ولادة"]);
const APPLY_CAR_SPECIALTIES = Object.freeze(["غسيل سيارات", "بطاريات", "إطارات", "صيانة وميكانيكا", "كهرباء سيارات"]);

// A clinic signs up from the same page (Ahmed, 12 Dec: dentists hear about وصلة on reels, and until
// now a doctor had no way in). The trades above stay for technicians; «عيادة» opens the clinic
// fields: the specialty and the week's hours, day by day, with a closed day allowed.
const APPLY_CLINIC_SPECIALTIES = Object.freeze(["أسنان", "جلدية", "باطنة", "أطفال", "عيون", "أنف وأذن", "نساء وتوليد", "عظام"]);
// The shop categories the site already has. The value is what the merchant's specialty is stored as,
// the same word the admin screen and the sector pages use.
const APPLY_MERCHANT_CATEGORIES = Object.freeze([
  ["سوبر ماركت", "سوبر ماركت (بقالة وخضار)"],
  ["تسوق", "تسوق (أدوات منزلية وملابس ومنوعات)"]
]);
const APPLY_CLINIC_DEFAULT_START = "16:00";
const APPLY_CLINIC_DEFAULT_END = "20:00";

// The browser's own time field prints "04:00 PM" whatever the page language is, and the rest of the form
// is Arabic. The clinic week therefore picks from half-hour options written the way the site writes a
// time («4:00 م»), and the value that travels stays the plain 24-hour "16:00".
function clinicTimeOptions(selected) {
  const options = [];
  const extra = String(selected || "");
  const known = [];
  for (let minutes = 8 * 60; minutes <= 23 * 60 + 30; minutes += 30) {
    const value = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    let label = value;
    try {
      label = new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", hour: "numeric", minute: "2-digit" })
        .format(new Date(`2026-01-01T${value}:00+02:00`));
    } catch { /* keep the 24-hour value as the label */ }
    known.push(value);
    options.push(`<option value="${value}" ${value === selected ? "selected" : ""}>${escapeHTML(label)}</option>`);
  }
  // A saved time that is not on the half hour still has to show up, or opening the row would silently move it.
  if (/^[0-2][0-9]:[0-5][0-9]$/.test(extra) && !known.includes(extra)) {
    options.unshift(`<option value="${extra}" selected>${escapeHTML(extra)}</option>`);
  }
  return options.join("");
}

function clinicHoursRows() {
  return WEEKDAYS_AR.map((label, weekday) => `<div class="hours-row" data-hours-row data-weekday="${weekday}">
              <span class="hours-day">${escapeHTML(label)}</span>
              <label class="check-row"><input type="checkbox" data-hours-open checked disabled> فاتح</label>
              <select data-hours-start aria-label="من" disabled>${clinicTimeOptions(APPLY_CLINIC_DEFAULT_START)}</select>
              <select data-hours-end aria-label="لـ" disabled>${clinicTimeOptions(APPLY_CLINIC_DEFAULT_END)}</select>
            </div>`).join("");
}

// One row per day, exactly what the doctor typed. A closed day travels as closed with no times, so the
// function never has to guess what an empty time meant.
function clinicHoursPayload(form) {
  // Only the path being filled: both the clinic and the teacher group carry a week, and reading the whole
  // form sent every day twice.
  const scope = form?.querySelector?.("[data-apply-group]:not([hidden])") || form;
  return [...(scope?.querySelectorAll?.("[data-hours-row]") || [])].map((row) => {
    const open = row.querySelector("[data-hours-open]")?.checked !== false;
    return {
      weekday: Number(row.dataset.weekday),
      closed: !open,
      start: open ? String(row.querySelector("[data-hours-start]")?.value || "") : "",
      end: open ? String(row.querySelector("[data-hours-end]")?.value || "") : ""
    };
  });
}

// The fields are the same ones the in-app modal asks for, written once so /join and the modal can
// never drift apart.
function providerApplyFields() {
  return `<label>الاسم الذي سيظهر للعملاء<input name="display_name" required minlength="2" maxlength="60" placeholder="الاسم أو اسم النشاط"></label>
          <label>نوع النشاط<select name="trade" data-apply-trade>
            ${APPLY_SPECIALTIES.map((name) => `<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join("")}
            <option value="clinic">عيادة (دكتور)</option>
            <option value="nursing">تمريض منزلي</option>
            <option value="car">خدمات السيارات</option>
            <option value="delivery">توصيل</option>
            <option value="teacher">مدرس / مدرب (تعليم قيادة)</option>
            <option value="merchant">تاجر (محل)</option>
          </select></label>
          <div data-apply-group="technician">
            <label>التخصص<select name="specialty" required>${APPLY_SPECIALTIES.map((name) => `<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join("")}</select></label>
            <label>منطقة التغطية<input name="area" required minlength="2" maxlength="120" placeholder="شبين القناطر والمناطق القريبة"></label>
            <label>السعر اللي عايزه (ج.م) <small class="form-hint">اقتراح بس، والإدارة هي اللي تعتمد السعر النهائي</small><input name="price" type="number" inputmode="numeric" min="0" max="10000000" step="1" placeholder="مثال: 150"></label>
          </div>
          <div data-apply-group="clinic" hidden>
            <label>تخصص العيادة<select name="clinic_specialty" disabled>${APPLY_CLINIC_SPECIALTIES.map((name) => `<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join("")}</select></label>
            <label>منطقة العيادة<input name="clinic_area" minlength="2" maxlength="120" placeholder="شبين القناطر" disabled></label>
            <fieldset class="hours-box">
              <legend>مواعيد العيادة في الأسبوع</legend>
              <p class="form-hint">علّم اليوم اللي العيادة فاتحة فيه، واكتب من ساعة لساعة. شيل العلامة لو اليوم مقفول.</p>
              ${clinicHoursRows()}
            </fieldset>
            <p class="form-hint">مفيش دفع أونلاين في وصلة: المريض بيحجز ميعاد، والدفع في العيادة.</p>
          </div>
          <div data-apply-group="merchant" hidden>
            <label>قسم المحل<select name="merchant_category" disabled>${APPLY_MERCHANT_CATEGORIES.map(([value, label]) => `<option value="${escapeHTML(value)}">${escapeHTML(label)}</option>`).join("")}</select></label>
            <label>منطقة المحل<input name="merchant_area" minlength="2" maxlength="120" placeholder="شبين القناطر" disabled></label>
            <p class="form-hint">بعد ما الإدارة تعتمد المحل، بترفع منتجاتك من مساحتك.</p>
          </div>
          <div data-apply-group="teacher" hidden>
            <label>بيدرّس إيه<select name="teacher_kind" data-teacher-kind disabled>
              <option value="">اختر</option>
              <option value="school">دروس مدرسية</option>
              <option value="courses">كورسات</option>
              <option value="quran">قرآن</option>
            </select></label>
            <div data-teacher-sub="school" hidden>
              <label>المرحلة<select name="teacher_stage" disabled>
                <option value="">اختر</option>
                <option value="ابتدائي">ابتدائي</option>
                <option value="إعدادي">إعدادي</option>
                <option value="ثانوي">ثانوي</option>
              </select></label>
              <label>المادة<input name="teacher_subject" minlength="2" maxlength="60" placeholder="مثال: رياضيات، لغة عربية، علوم" disabled></label>
            </div>
            <div data-teacher-sub="courses" hidden>
              <label>اسم الكورس<input name="teacher_course" minlength="2" maxlength="80" placeholder="مثال: كورس الفيزياء للثانوية" disabled></label>
            </div>
            <div data-teacher-sub="quran" hidden>
              <label>تحفيظ ولا تجويد<select name="teacher_quran" disabled>
                <option value="">اختر</option>
                <option value="تحفيظ">تحفيظ</option>
                <option value="تجويد">تجويد</option>
              </select></label>
            </div>
            <label>منطقة التدريس<input name="teacher_area" minlength="2" maxlength="120" placeholder="شبين القناطر" disabled></label>
            <label>سعر الحصة (ج.م) <small class="form-hint">بيظهر على صفحتك، والدفع معاك مباشرة</small><input name="teacher_price" type="number" inputmode="numeric" min="0" max="100000" step="1" placeholder="مثال: 100" disabled></label>
            <fieldset class="hours-box">
              <legend>مواعيد التدريس في الأسبوع</legend>
              <p class="form-hint">علّم اليوم اللي بتدرّس فيه، واكتب من ساعة لساعة. شيل العلامة لو اليوم مقفول.</p>
              ${clinicHoursRows()}
            </fieldset>
          </div>
          <div data-apply-group="nursing" hidden>
            <label>التخصص<select name="nursing_specialty" disabled>${APPLY_NURSING_SPECIALTIES.map((name) => `<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join("")}</select></label>
            <label>منطقة التغطية<input name="nursing_area" minlength="2" maxlength="120" placeholder="شبين القناطر والمناطق القريبة" disabled></label>
            <label>السعر اللي عايزه (ج.م) <small class="form-hint">اقتراح بس، والإدارة هي اللي تعتمد السعر النهائي</small><input name="nursing_price" type="number" inputmode="numeric" min="0" max="10000000" step="1" placeholder="مثال: 150" disabled></label>
          </div>
          <div data-apply-group="car" hidden>
            <label>التخصص<select name="car_specialty" disabled>${APPLY_CAR_SPECIALTIES.map((name) => `<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join("")}</select></label>
            <label>منطقة التغطية<input name="car_area" minlength="2" maxlength="120" placeholder="شبين القناطر والمناطق القريبة" disabled></label>
            <label>السعر اللي عايزه (ج.م) <small class="form-hint">اقتراح بس، والإدارة هي اللي تعتمد السعر النهائي</small><input name="car_price" type="number" inputmode="numeric" min="0" max="10000000" step="1" placeholder="مثال: 100" disabled></label>
          </div>
          <div data-apply-group="delivery" hidden>
            <label>منطقة التغطية<input name="delivery_area" minlength="2" maxlength="120" placeholder="شبين القناطر والمناطق القريبة" disabled></label>
            <label>سعر المشوار (ج.م) <small class="form-hint">اقتراح بس، والإدارة هي اللي تعتمد السعر النهائي</small><input name="delivery_price" type="number" inputmode="numeric" min="0" max="10000000" step="1" placeholder="مثال: 25" disabled></label>
          </div>`;
}

// The public address a tradesman can be sent to from anywhere: /join. It works signed out: the
// fields are there, and the only thing missing is an account, which is asked for in plain words
// instead of a dead end.
function joinView() {
  const role = state.profile?.role;
  const isProvider = ["doctor", "technician", "teacher", "courier", "merchant"].includes(role);
  const canApply = role === "customer";
  const body = isProvider
    ? `<div class="empty-state"><strong>انت مسجل بالفعل كمقدم خدمة</strong><p>طلباتك وتنبيهاتك في مساحتك.</p><button class="btn btn-primary" type="button" data-action="provider-space">افتح مساحتي</button></div>`
    : canApply
      ? `<form data-form="provider-apply" novalidate>${providerApplyFields()}<button class="btn btn-primary btn-block" type="submit" ${state.providerInviteSaving || CONFIG.isPublicPreview ? "disabled" : ""}>${state.providerInviteSaving ? "بنبعت الطلب..." : "إرسال طلب الانضمام"}</button></form>`
      : `<div class="join-gate">${providerApplyFields()}
          <p class="form-footnote">محتاجين حساب عشان نبعتلك حالة الطلب. التسجيل دقيقة واحدة بإيميل أو جوجل، وبعدها نرجعك لنفس الصفحة وتكمل من غير ما تعيد الكتابة.</p>
          <button class="btn btn-primary btn-block" type="button" data-action="join-auth">سجل حساب وأكمل</button>
        </div>`;
  return `<section class="pg join-page" data-theme="maintenance">
    <span class="eyebrow">الانضمام إلى وصلة</span>
    <h1>سجل شغلك في وصلة</h1>
    <p>وصلة بتوصل طلبات شبين القناطر لأهلها. سجل بياناتك، وفريق وصلة بيراجع حسابك قبل ما يظهر.</p>
    <ol class="join-steps"><li>ابعت بياناتك من الفورم.</li><li>فريق وصلة بيراجع الحساب ويعتمده.</li><li>بعد الاعتماد، طلبات منطقتك تظهر في لوحة مقدم الخدمة.</li></ol>
    ${body}
    <button class="btn btn-outline btn-block" type="button" data-action="home">رجوع للرئيسية</button>
  </section>`;
}

function providerApplyModal() {
  return `
    <div class="modal-backdrop" data-action="backdrop">
      <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="provider-apply-title">
        <button class="modal-close" data-action="close-modal" aria-label="إغلاق">×</button>
        <span class="eyebrow">الانضمام إلى وصلة</span>
        <h2 id="provider-apply-title">طلب انضمام مقدم خدمة</h2>
        <p class="modal-subtitle">اكتب بياناتك المهنية. الحساب يفضل «بانتظار الاعتماد» لحد ما الإدارة تعتمده وتحدد سعر الخدمة.</p>
        <form data-form="provider-apply" novalidate>
          ${providerApplyFields()}
          <button class="btn btn-primary btn-block" type="submit" ${state.providerInviteSaving || CONFIG.isPublicPreview ? "disabled" : ""}>${state.providerInviteSaving ? "بنبعت الطلب..." : "إرسال طلب الانضمام"}</button>
        </form>
        ${CONFIG.isPublicPreview ? '<p class="form-footnote preview-auth-note">تفعيل الحسابات متوقف في نسخة المعاينة.</p>' : ""}
      </section>
    </div>
  `;
}

function locationFields(what, who = "مقدم الخدمة") {
  const loc = state.pendingLocation;
  const weak = loc && loc.accuracy > 150;
  return `<div class="geo-box">
          <div class="geo-actions">
            <button class="btn btn-outline location-button" type="button" data-action="get-location" ${state.busy ? "disabled" : ""}>${ICON_SVG.pin} استخدم موقعي الحالي</button>
            <button class="btn btn-outline" type="button" data-action="pick-on-map" ${state.busy ? "disabled" : ""}>حدد على الخريطة</button>
          </div>
          <p class="location-help">${loc
            ? (loc.accuracy ? `تم تحديد موقعك بدقة تقريبية ${Math.round(loc.accuracy)} متر. اسحب الدبوس أو اضغط على الخريطة لتعديله.` : `اسحب الدبوس أو اضغط على الخريطة لتحديد ${what} بدقة.`)
            : `اختياري: اضغط "استخدم موقعي الحالي" وسيطلب المتصفح إذنك. لو رفضت، اكتب العنوان بالتفصيل.`}</p>
          ${weak ? '<p class="geo-warn">دقة الموقع ضعيفة. اكتب العنوان بالتفصيل ولا تعتمد على الدبوس وحده.</p>' : ""}
          ${loc ? `<div class="geo-map" data-geo-picker aria-label="خريطة تحديد الموقع"></div>
          <label>علامة مميزة قريبة (اختياري)<input data-geo="landmark" maxlength="200" value="${escapeHTML(state.geoForm.landmark)}" placeholder="مثال: بجوار مسجد الرحمة"></label>
          <label>رقم موبايل للتواصل مع ${who}<input data-geo="phone" inputmode="tel" maxlength="11" value="${escapeHTML(state.geoForm.phone)}" placeholder="01XXXXXXXXX"></label>
          <label class="check-row"><input type="checkbox" data-geo="consent" ${state.geoForm.consent ? "checked" : ""}><span>أوافق على مشاركة موقعي الدقيق ورقم موبايلي مع ${who} المسند للطلب فقط أثناء تنفيذه. يُحذف الموقع بعد 30 يومًا من انتهاء الطلب.</span></label>` : ""}
        </div>`;
}

function orderModal() {
  const item = state.pendingService;
  if (!item) return "";
  return `
    <div class="modal-backdrop" data-action="backdrop">
      <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="order-title">
        <button class="modal-close" data-action="close-modal" aria-label="إغلاق">×</button>
        <span class="eyebrow">${escapeHTML(sectorLabel(item.sector))}</span>
        <h2 id="order-title">طلب خدمة: ${escapeHTML(item.name)}</h2>
        <p class="modal-subtitle">السعر المعروض من قاعدة البيانات: <strong>${escapeHTML(formatEGP(item.price_egp))}</strong></p>
        <form data-form="order" novalidate>
          ${item.sector === "clinic" ? '<p class="geo-hint">موقع العيادة يظهر للمريض بعد تأكيد الموعد، والكشف يتم في عيادة الطبيب.</p>' : `
          ${locationFields("مكان تنفيذ الخدمة")}`}
          ${item.sector === "car" ? `<fieldset class="vehicle-fields"><legend>بيانات السيارة</legend>
            <label>الماركة<input data-geo="make" maxlength="40" value="${escapeHTML(state.geoForm.make)}" placeholder="تويوتا"></label>
            <label>الموديل<input data-geo="model" maxlength="40" value="${escapeHTML(state.geoForm.model)}" placeholder="كورولا"></label>
            <label>رقم اللوحة<input data-geo="plate" maxlength="20" value="${escapeHTML(state.geoForm.plate)}" placeholder="أ ب ج 1234"></label>
            <label>سنة الموديل<input data-geo="year" inputmode="numeric" maxlength="4" value="${escapeHTML(state.geoForm.year)}" placeholder="2015"></label>
            <label>اللون (اختياري)<input data-geo="color" maxlength="30" value="${escapeHTML(state.geoForm.color)}"></label>
            <label>وصف العطل أو الطلب (اختياري)<textarea data-geo="fault" maxlength="300" rows="2" placeholder="مثال: العربية بتفصل بعد التشغيل بدقيقتين">${escapeHTML(state.geoForm.fault)}</textarea></label>
          </fieldset>` : ""}
          <label>عنوان تنفيذ الخدمة<input name="address" required minlength="4" maxlength="255" autocomplete="street-address" value="${escapeHTML(state.pendingAddress || "")}" placeholder="الشارع والمنطقة ورقم العقار">${addrNoteHtml()}</label>
          <label>ملاحظات إضافية<textarea name="notes" maxlength="500" rows="3" placeholder="تفاصيل تساعد مقدم الخدمة"></textarea></label>
          <div class="consent-panel">
            <label class="check-row"><input type="checkbox" name="terms" required><span>أوافق على <a href="/terms.html" target="_blank" rel="noopener">شروط الاستخدام</a>.</span></label>
            <label class="check-row"><input type="checkbox" name="privacy" required><span>أوافق على <a href="/privacy.html" target="_blank" rel="noopener">سياسة الخصوصية</a>.</span></label>
          </div>
          <p class="form-footnote">الطلب بيتبعت كطلب مبدئي، وفريق وصلة بيتفق معاك على الفني والميعاد والتكلفة قبل التنفيذ. مفيش أي دفع جوه وصلة دلوقتي.</p>
          ${CONFIG.isPublicPreview ? '<p class="form-footnote preview-auth-note">هذه نسخة معاينة متصلة بقاعدة بيانات حية؛ إرسال الطلبات الفعلية متوقف هنا.</p>' : ""}
          <button class="btn btn-primary btn-block" type="submit" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>${CONFIG.isPublicPreview ? "الإرسال متوقف في المعاينة" : (state.busy ? "بنبعت الطلب..." : "تأكيد إرسال الطلب")}</button>
        </form>
      </section>
    </div>
  `;
}

function productSheetView() {
  const sh = state.psheet;
  if (!sh) return "";
  const p = (state.products || []).find((x) => String(x.id) === String(sh.id));
  if (!p) return "";
  const w = isWeightProduct(p);
  const total = lineTotal(p, { weightG: sh.weightG, qty: sh.qty, opts: sh.opts });
  const name = String(p.name || "").replace(/\s*\(تجريبي\)\s*/g, " ").trim();
  const groups = (p.options || []).map((g) => `<fieldset class="ps-group"><legend>${escapeHTML(g.label)}${g.required ? " <small>مطلوب</small>" : ""}</legend><div class="ps-chips">${(g.choices || []).map((c) => { const on = sh.opts?.[g.label] === c.label; const out = choiceSoldOut(c); return `<button type="button" class="ps-chip ${on ? "is-on" : ""}${out ? " is-out" : ""}" aria-pressed="${on}" ${out ? "disabled" : ""} data-action="ps-opt" data-group="${escapeHTML(g.label)}" data-choice="${escapeHTML(c.label)}">${escapeHTML(c.label)}${out ? " <small>نفد</small>" : ""}${c.delta_egp ? ` <small>+${escapeHTML(formatEGP(c.delta_egp))}${w ? " / كجم" : ""}</small>` : ""}</button>`; }).join("")}</div></fieldset>`).join("");
  const amount = w
    ? `<div class="ps-qty"><button type="button" aria-label="إنقاص الوزن" data-action="ps-w" data-delta="-1">−</button><b>${escapeHTML(formatWeight(sh.weightG))}</b><button type="button" aria-label="زيادة الوزن" data-action="ps-w" data-delta="1">+</button></div>`
    : `<div class="ps-qty"><button type="button" aria-label="إنقاص" data-action="ps-q" data-delta="-1">−</button><b>${escapeHTML(String(sh.qty))}</b><button type="button" aria-label="زيادة" data-action="ps-q" data-delta="1">+</button></div>`;
  const seller = String(p.seller_name || state.merchantNames?.[p.merchant_id] || "").replace(/\s*\(تجريبي\)\s*/g, " ").trim();
  const shelf = (PRODUCT_AISLES.find((a) => a[0] === p.aisle) || [])[1] || "";
  const metaLine = [seller ? `البائع ${seller}` : "", w ? "بالوزن" : p.unit, shelf].filter(Boolean).join(" · ");
  return `<div class="menu-scrim" data-action="ps-close"></div><div class="menu-sheet ps-sheet" role="dialog" aria-label="${escapeHTML(name)}"><span class="menu-grab"></span>
    ${p.image_url ? `<div class="ps-photo"><img src="${escapeHTML(p.image_url)}" alt="${escapeHTML(name)}" decoding="async"></div>` : ""}
    <div class="ps-head"><strong>${escapeHTML(name)}</strong><span>${escapeHTML(formatEGP(p.discount_price_egp ?? p.price_egp))}${w ? " / كجم" : ""}</span></div>
    ${metaLine ? `<p class="ps-meta">${escapeHTML(metaLine)}</p>` : ""}
    <p class="ps-cod">الدفع عند الاستلام · التوصيل يُدفع نقدًا للمندوب.</p>
    ${state.user?.id ? "" : '<p class="ps-guest">هتسجل الدخول وقت تأكيد الطلب.</p>'}
    <div class="ps-row"><span>${w ? "الوزن" : "الكمية"}</span>${amount}</div>
    ${groups}
    <label class="ps-note">ملاحظة (اختياري)<input data-ps-note maxlength="60" value="${escapeHTML(sh.note || "")}" placeholder="${w ? "مثال: طحن ناعم" : "مثال: من غير تغليف"}"></label>
    <button type="button" class="btn btn-primary btn-cta" data-action="ps-add">أضف للسلة · ${escapeHTML(formatEGP(total))}</button>
    <button type="button" class="cart-clear-link" data-action="ps-close">إلغاء</button></div>`;
}

function modalView() {
  if (state.modal === "auth") return authModal();
  if (state.modal === "password-reset") return passwordResetModal();
  if (state.modal === "account-recovery") return accountRecoveryModal();
  if (state.modal === "custom-request") return customRequestModal(state);
  if (state.modal === "rx") return rxModal(state);
  if (state.modal === "password-recovery") return passwordRecoveryModal();
  if (state.modal === "order") return orderModal();
  if (state.modal === "provider-invite") return providerInviteModal();
  if (state.modal === "provider-apply") return providerApplyModal();
  return "";
}

const NAV_ICON = {
  home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/></svg>',
  sections: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/></svg>',
  orders: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14l-1.2 11a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8z"/><path d="M9 7V6a3 3 0 0 1 6 0v1"/></svg>',
  support: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13v-1a8 8 0 0 1 16 0v1"/><rect x="3" y="13" width="4" height="6" rx="1.5"/><rect x="17" y="13" width="4" height="6" rx="1.5"/><path d="M19 19c0 1.5-2 2.5-5 2.5"/></svg>',
  account: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.8"/><path d="M4.5 20c.8-3.8 3.7-5.8 7.5-5.8s6.7 2 7.5 5.8"/></svg>'
};

function showBottomNav() {
  if (state.user?.id && !seesCustomerUi()) return false;
  if (!state.user?.id && !state.profile && state.authLoading) return false;
  return !["operations", "crm", "provider", "roadmap"].includes(state.view);
}

function bottomNav() {
  if (!showBottomNav()) return "";
  const cartCount = Object.values(state.carts || {}).reduce((n, lines) => n + (Array.isArray(lines) ? lines.length : 0), 0);
  const active = state.view === "orders" ? "orders" : state.view === "support" ? "support" : state.view === "sector" ? "sections" : state.menuOpen ? "account" : "home";
  const tab = (key, label, action, extra = "") => `<button type="button" class="bnav-tab ${active === key ? "is-active" : ""}" data-action="${action}" ${active === key ? 'aria-current="page"' : ""}><span class="bnav-ico">${NAV_ICON[key]}${extra}</span><span class="bnav-label">${label}</span></button>`;
  return `<nav class="bnav" aria-label="التنقل الرئيسي">${tab("home", "الرئيسية", "home")}${tab("sections", "الأقسام", "nav-sections")}${tab("orders", "طلباتي", "orders", cartCount ? `<b class="bnav-badge">${cartCount > 9 ? "9+" : cartCount}</b>` : "")}${tab("support", "خدمة العملاء", "nav-support")}${tab("account", "حسابي", "nav-account")}</nav>`;
}

function supportDial(phone) {
  const d = String(phone || "").replace(/\D/g, "");
  if (/^01\d{9}$/.test(d)) return { tel: "+20" + d.slice(1), wa: "20" + d.slice(1), shown: d };
  if (/^\d{9,15}$/.test(d)) return { tel: "+" + d, wa: d, shown: "+" + d };
  return null;
}

// The owner confirmed on 2026-12-08 that the support number published in the sign-in modal is his
// own line and that he answers it. The number itself still comes from the platform settings, so it
// is never written into the code; this flag only says the line is his to publish.
const SUPPORT_PHONE_CONFIRMED = true;

function supportContactCard() {
  const dial = SUPPORT_PHONE_CONFIRMED ? supportDial(state.supportPhone) : null;
  if (!dial) return `<div class="support-soon" role="note"><span class="support-soon-tag">قريبًا</span><strong>قنوات الدعم المباشر لسه بتتجهز</strong><p>لما يتحدد رقم الدعم الرسمي هيظهر هنا.</p></div>`;
  return `<div class="support-call"><strong>كلمنا مباشرة</strong><p>رقم خدمة العملاء <bdi dir="ltr">${escapeHTML(dial.shown)}</bdi></p><div class="support-call-btns"><a class="btn btn-primary" href="tel:${dial.tel}">اتصل</a><a class="btn btn-secondary" href="https://wa.me/${dial.wa}" target="_blank" rel="noopener">واتساب</a></div></div>`;
}

// ── خدمة العملاء ────────────────────────────────────────────────────────────
// Six common problems, each answered from the signed-in user's own orders and the stores' real
// fees (src/support.js decides the answer). This half only draws it and sends «مش لاقي حاجتي».

function supportState() {
  if (!state.support || typeof state.support !== "object") state.support = {};
  const s = state.support;
  if (!s.tracking || typeof s.tracking !== "object") s.tracking = {};
  if (!s.form || typeof s.form !== "object") s.form = { category: "other", order: "" };
  if (s.case === undefined) s.case = "";
  if (s.fees === undefined) s.fees = null;
  if (s.tickets === undefined) s.tickets = null;
  if (s.replies === undefined) s.replies = null;
  if (s.sent === undefined) s.sent = null;
  return s;
}

let supportLoadPromise = null;
function loadSupportData() {
  const s = supportState();
  if (supportLoadPromise) return supportLoadPromise;
  // The stores' fees are public, so a guest gets the same real answer; tickets are the user's own.
  const ticketsJob = state.user?.id ? dataApi.getMySupportTickets() : Promise.resolve(null);
  // The owner answers from Telegram; his reply is what the customer reads here.
  const repliesJob = state.user?.id ? dataApi.getMySupportReplies() : Promise.resolve(null);
  supportLoadPromise = Promise.allSettled([dataApi.getStoreFees(), ticketsJob, repliesJob])
    .then(([fees, tickets, replies]) => {
      if (fees.status === "fulfilled") s.fees = fees.value;
      if (tickets.status === "fulfilled" && Array.isArray(tickets.value)) s.tickets = tickets.value;
      if (replies.status === "fulfilled" && Array.isArray(replies.value)) s.replies = replies.value;
      const el = document.activeElement;
      const typing = el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
      if (state.view === "support" && !typing) render();
    })
    .finally(() => { supportLoadPromise = null; });
  return supportLoadPromise;
}

function supportOrderRow(order, key) {
  const s = supportState();
  const tracking = s.tracking[order.id];
  const data = tracking?.data;
  const events = Array.isArray(data?.events) ? data.events : [];
  const status = data?.status || order.status;
  const actions = [];
  if (key === "where") {
    actions.push(`<button type="button" class="btn btn-outline btn-small" data-action="support-track" data-order-id="${escapeHTML(order.id)}">${tracking ? "إخفاء المتابعة" : "تفاصيل المتابعة"}</button>`);
  }
  if (key === "cancel" && order.canCancel) {
    actions.push(`<button type="button" class="btn btn-outline btn-small" data-action="support-cancel" data-order-id="${escapeHTML(order.id)}" ${state.busy || CONFIG.isPublicPreview ? "disabled" : ""}>إلغاء الطلب</button>`);
  } else if (key !== "where") {
    actions.push(`<button type="button" class="btn btn-outline btn-small" data-action="support-compose" data-case="${escapeHTML(key)}" data-order-id="${escapeHTML(order.id)}">اكتب لنا عن الطلب ده</button>`);
  }
  const meta = [
    order.ageMin === null || order.ageMin === undefined ? "" : `اتعمل ${ageText(order.ageMin)}`,
    order.due > 0 ? `المطلوب عند الاستلام ${formatEGP(order.due)}` : "",
    order.fee === null || order.fee === undefined ? "" : (order.fee > 0 ? `التوصيل ${formatEGP(order.fee)}` : "رسوم التوصيل بالاتفاق")
  ].filter(Boolean);
  return `<div class="sup-order">
    <div class="sup-order-top"><strong dir="ltr">#${escapeHTML(String(order.ref || "").replace(/^[A-Za-z]+-/, ""))}</strong><span class="status-pill st-${escapeHTML(status)}"><i></i>${escapeHTML(statusLabel(status))}</span></div>
    ${meta.length ? `<p class="sup-order-meta">${escapeHTML(meta.join(" · "))}</p>` : ""}
    ${actions.length ? `<div class="sup-order-actions">${actions.join("")}</div>` : ""}
    ${tracking ? `<div class="sup-track">${tracking.loading ? '<p class="muted">بنجهّز سجل الطلب…</p>' : (events.length ? `<ol class="sup-track-list">${events.map((entry) => `<li><span>${escapeHTML(statusLabel(entry.status))}</span><time>${escapeHTML(formatDate(entry.at))}</time></li>`).join("")}</ol>` : '<p class="muted">مفيش تحديثات إضافية على الطلب لسه.</p>')}</div>` : ""}
  </div>`;
}

function supportCaseBody(view) {
  const fees = view.key === "fees" && view.fees.length
    ? `<ul class="sup-fee-list">${view.fees.map((f) => `<li><span>${escapeHTML(f.name)}</span><strong>${f.fee > 0 ? escapeHTML(formatEGP(f.fee)) : "بالاتفاق"}</strong></li>`).join("")}</ul>`
    : "";
  const login = view.needsLogin
    ? '<button type="button" class="btn btn-primary btn-small" data-action="support-login">سجّل الدخول</button>'
    : "";
  const orders = view.orders.length ? `<div class="sup-orders">${view.orders.map((order) => supportOrderRow(order, view.key)).join("")}</div>` : "";
  const compose = `<button type="button" class="btn btn-outline btn-small" data-action="support-compose" data-case="${escapeHTML(view.ticketCategory)}">مش لاقي حاجتي، اكتب لنا</button>`;
  return `<div class="sup-case-body">
    ${view.lines.map((line) => `<p>${escapeHTML(line)}</p>`).join("")}
    ${login}${fees}${orders}
    <div class="sup-case-foot">${compose}</div>
  </div>`;
}

// The owner's answer, in the order it was written, under the ticket it belongs to.
function supportRepliesHTML(ticketId) {
  const s = supportState();
  const all = Array.isArray(s.replies) ? s.replies : null;
  if (!all) return "";
  const mine = all.filter((r) => String(r.ticket_id) === String(ticketId));
  if (!mine.length) return "";
  return `<div class="sup-replies">${mine.map((r) => `<div class="sup-reply"><p>${escapeHTML(r.body)}</p><small>${escapeHTML(formatDate(r.created_at))}</small></div>`).join("")}</div>`;
}

function supportTicketSection() {
  const s = supportState();
  const list = Array.isArray(s.tickets) ? s.tickets : null;
  const listHTML = list === null
    ? (state.user?.id ? '<p class="muted">بنجهّز رسائلك…</p>' : "")
    : (list.length
      ? `<ul class="sup-tickets">${list.map((ticket) => `<li>
          <div class="sup-ticket-top"><strong dir="ltr">${escapeHTML(ticket.ref)}</strong><span class="sup-tag sup-${escapeHTML(ticket.status)}">${escapeHTML(TICKET_STATUS_LABEL[ticket.status] || ticket.status)}</span></div>
          <small>${escapeHTML(categoryLabel(ticket.category))}${ticket.order_ref ? " · " + escapeHTML(ticket.order_ref) : ""} · ${escapeHTML(formatDate(ticket.created_at))}</small>
          <p>${escapeHTML(ticket.body)}</p>
          ${supportRepliesHTML(ticket.id)}
        </li>`).join("")}</ul>`
      : '<p class="muted">مفيش رسائل لسه.</p>');
  const orders = (state.myOrders || []).map((order) => `<option value="${escapeHTML(order.id)}" ${String(s.form.order) === String(order.id) ? "selected" : ""}>${escapeHTML(order.ref || "")} · ${escapeHTML(statusLabel(order.status))}</option>`).join("");
  const form = state.user?.id
    ? `<form class="sup-form" data-form="support-ticket">
        <label>اكتب المشكلة<textarea name="body" rows="4" maxlength="1000" required placeholder="قول لنا إيه اللي حصل بالظبط."></textarea></label>
        <label>المشكلة في طلب معين؟<select name="order"><option value="">مفيش طلب محدد</option>${orders}</select></label>
        <input type="hidden" name="category" value="${escapeHTML(s.form.category || "other")}">
        <button type="submit" class="btn btn-primary" ${state.busy ? "disabled" : ""}>ابعت الرسالة</button>
      </form>`
    : '<p>الرسائل بتحتاج تسجيل دخول، عشان نعرف نربطها بطلبك ونرد عليك بنفس الرقم.</p><button type="button" class="btn btn-primary btn-small" data-action="support-login">سجّل الدخول</button>';
  const sent = s.sent
    ? `<div class="sup-sent" role="status">
        <strong>وصلتنا رسالتك</strong>
        <p>رقم المتابعة <bdi dir="ltr">${escapeHTML(s.sent.ref)}</bdi></p>
        <p>هنرد عليك هنا في «رسائلك» على نفس الرقم.</p>
        <button type="button" class="btn btn-outline btn-small" data-action="support-compose" data-case="other">ابعت رسالة تانية</button>
      </div>`
    : form;
  return `<section class="sup-ticket" id="support-ticket">
    <h2 class="support-h">مش لاقي حاجتي؟</h2>
    ${sent}
    ${state.user?.id ? `<h3 class="sup-sub">رسائلك</h3>${listHTML}` : ""}
  </section>`;
}

function supportView() {
  const s = supportState();
  // A direct /support load or a refresh never passes through the nav action, so the real fees and the
  // user's own tickets are asked for here too. The guard inside loadSupportData stops a second fetch.
  if (s.fees === null || (state.user?.id && s.tickets === null)) loadSupportData();
  const ctx = { signedIn: Boolean(state.user?.id), orders: state.myOrders || [], storeFees: s.fees || [], now: Date.now() };
  const cards = SUPPORT_CASES.map((item) => {
    const open = s.case === item.key;
    const view = buildSupportCase(item.key, ctx);
    return `<article class="sup-case${open ? " is-open" : ""}">
      <button type="button" class="sup-case-head" data-action="support-case" data-case="${escapeHTML(item.key)}" aria-expanded="${open}">
        <strong>${escapeHTML(item.title)}</strong><span class="sup-case-mark" aria-hidden="true">${open ? "−" : "+"}</span>
      </button>
      ${open ? supportCaseBody(view) : ""}
    </article>`;
  }).join("");
  return `
    <section class="support-page">
      <div class="support-head"><span class="eyebrow">خدمة العملاء</span><h1>محتاج مساعدة؟</h1><p>اختار مشكلتك، والإجابة بتتكتب من طلباتك الحقيقية ومن بيانات المتاجر.</p></div>
      ${supportContactCard()}
      <h2 class="support-h">اختار مشكلتك</h2>
      <div class="sup-cases">${cards}</div>
      ${supportTicketSection()}
      <div class="support-links"><a href="/terms.html">الشروط</a><a href="/privacy.html">الخصوصية</a><a href="./cancellation.html">الإلغاء والاسترداد</a></div>
    </section>`;
}

// Keeps one live channel open for the signed-in user, so a new notification beeps
// without a reload. The periodic refresh stays as the fallback when the socket drops.
let notificationWatch = null;
let notificationWatchUser = "";

function startNotificationWatch() {
  const userId = state.user?.id;
  if (!userId) {
    if (notificationWatch) { try { notificationWatch(); } catch { /* already closed */ } }
    notificationWatch = null;
    notificationWatchUser = "";
    return;
  }
  if (notificationWatch && notificationWatchUser === userId) return;
  if (notificationWatch) { try { notificationWatch(); } catch { /* already closed */ } }
  notificationWatchUser = userId;
  notificationWatch = watchNotifications({
    supabaseUrl: CONFIG.supabaseUrl,
    publishableKey: CONFIG.supabasePublishableKey,
    userId,
    getAccessToken: () => authApi.getAccessToken(),
    onInsert: (row) => {
      const list = Array.isArray(state.notifications) ? state.notifications.slice() : [];
      if (list.some((item) => String(item.id) === String(row.id))) return;
      list.unshift({ id: row.id, kind: row.kind, ref_id: row.ref_id, info: row.info, created_at: row.created_at, read_at: row.read_at });
      state.notifications = list.slice(0, 20);
      noteNotifications(state.notifications);
      alertNewNotifications();
      render();
    }
  });
}

// مساعد وصلة: سطح محادثة صغير، بيجاوب من نفس بيانات الصفحة (منتجات، خدمات، عروض).
function assistantView() {
  const a = state.assistant || {};
  const messages = a.messages || [];
  const panel = a.open ? `
    <section class="assist-panel" role="dialog" aria-label="مساعد وصلة" aria-modal="false">
      <header class="assist-head">
        <strong>مساعد وصلة</strong>
        <button type="button" class="assist-close" data-action="assist-close" aria-label="إغلاق المساعد">×</button>
      </header>
      <div class="assist-log" role="log" aria-live="polite">
        ${messages.length ? messages.map((m) => `
          <div class="assist-msg assist-${m.role}">
            <p>${escapeHTML(m.text)}</p>
            ${(m.cards || []).length ? `<div class="assist-cards">${m.cards.map((c) => `
              <div class="assist-card"><strong>${escapeHTML(c.name)}</strong><span>${c.price ? escapeHTML(formatEGP(c.price)) : escapeHTML(c.meta || "")}</span>${c.price ? `<small>${escapeHTML(c.meta || "")}</small>` : ""}</div>`).join("")}</div>` : ""}
          </div>`).join("") : '<div class="assist-msg assist-bot"><p>اسألني عن أي حاجة في وصلة: منتج بسعره، ميزانية معاك، أو العروض المنشورة. اللي مش في البيانات مش هألفه.</p></div>'}
      </div>
      <form class="assist-form" data-form="assistant" novalidate>
        <label class="sr-only" for="assist-input">اكتب سؤالك</label>
        <input id="assist-input" name="q" maxlength="120" placeholder="مثال: معايا ٣٠٠ جنيه أطلب إيه؟" autocomplete="off">
        <button class="btn btn-primary btn-small" type="submit">اسأل</button>
      </form>
      <button type="button" class="assist-support" data-action="assist-support">كلم حد من الدعم</button>
    </section>` : "";
  return `
    ${panel}`;
}

async function runAssistant(text) {
  const question = String(text || "").trim();
  if (!question) return;
  state.assistant = { open: true, messages: [...((state.assistant && state.assistant.messages) || []), { role: "user", text: question }] };
  render();
  if (!Array.isArray(state.products)) {
    try { await ensureProducts(); } catch { /* the answer says what is missing instead of guessing */ }
  }
  if (!(state.deliveryAreas || []).length) {
    try { state.deliveryAreas = await dataApi.getDeliveryAreas(); } catch { /* the answer says the list is missing */ }
  }
  const { answer: assistantAnswer } = await import("./assistant.js");
  const result = assistantAnswer(question, {
    areas: Array.isArray(state.deliveryAreas) ? state.deliveryAreas : [],
    products: Array.isArray(state.products) ? state.products : [],
    services: filterOrderableServices(state.services),
    offers: Array.isArray(state.offers) ? state.offers : []
  });
  state.assistant = { open: true, messages: [...(state.assistant.messages || []), { role: "bot", text: result.reply, cards: result.cards }] };
  render();
  const log = root.querySelector(".assist-log");
  const lastBot = log && [...log.querySelectorAll(".assist-bot")].pop();
  // Show the start of the answer, not the tail of a long card list.
  if (lastBot) lastBot.scrollIntoView({ block: "start" });
}


// The address bar follows the screen. First paint corrects the URL in place; every
// later screen change pushes an entry, so Back returns to the previous screen
// instead of leaving the site.
let urlSynced = false;
function syncUrl() {
  let path;
  try { path = routeForState(state); } catch { return; }
  const current = location.pathname + location.search;
  if (path === current) { urlSynced = true; return; }
  try {
    if (!urlSynced) { history.replaceState({ wasla: 1 }, "", path); urlSynced = true; }
    else history.pushState({ wasla: 1 }, "", path);
  } catch { /* an embedded browser without history still renders the app */ }
}

function applyRoute(route) {
  if (route.view === "clinicBoard") {
    // The reception screen: /clinic/<slug>?board=<key>. The key is the only thing that lets it read
    // today's queue, so a wrong or missing key is a screen of its own, never an empty list.
    const slug = String(route.clinicBoard || "");
    const key = String(route.key || "").trim();
    const changed = state.clinicBoardSlug !== slug || state.clinicBoardKey !== key;
    state.view = "clinicBoard";
    state.clinicBoardSlug = slug;
    state.clinicBoardKey = key;
    if (changed) { state.board = null; state.boardDenied = false; state.boardDay = cairoDay(0); }
    if (!state.boardDay) state.boardDay = cairoDay(0);
    render();
    if (key) loadClinicBoard(slug, key, state.boardDay);
    return;
  }
  if (route.view === "clinicDir") {
    const slug = String(route.clinicDir || "");
    state.view = "clinicDir";
    state.clinicDirSlug = slug;
    state.clinicDirPage = (Array.isArray(state.clinicDir) ? state.clinicDir : []).find((r) => r.slug === slug) || null;
    state.clinicDirLoading = !state.clinicDirPage;
    if (!state.clinicDirPage) {
      dataApi.getPublicClinicBySlug(slug).then((row) => {
        if (state.view !== "clinicDir" || state.clinicDirSlug !== slug) return;
        state.clinicDirPage = row;
        state.clinicDirLoading = false;
        render();
      }).catch(() => { state.clinicDirLoading = false; render(); });
    }
    render();
    return;
  }
  if (route.view === "sector") {
    state.view = "sector";
    state.activeSector = route.sector || "";
    state.search = route.search || "";
    if (state.activeSector === "nursing") openNursingSector();
    else prefetchCustomerData();
  } else if (route.view === "doctor") {
    const slug = String(route.doctor || "");
    // A clinic link is opened from outside the app, and boot applies it twice: once from the address and
    // once more after the account loads. A page that is already here stays; a page that is still on its
    // way is left alone instead of being thrown away and refetched.
    if (state.doctorSlug === slug && state.doctorPage) {
      state.view = "doctor";
      render();
      return;
    }
    state.view = "doctor";
    state.doctorSlug = slug;
    if (state.doctorTriesFor !== slug) { state.doctorTriesFor = slug; state.doctorTries = 0; }
    state.doctorPage = null;
    state.doctorLoading = true;
    state.clinicDoctorId = "";
    state.clinicDay = cairoDay(0);
    state.clinicSlots = [];
    state.pickedSlot = "";
    state.calMonth = "";
    state.openHour = "";
    // A clinic link is shown to a doctor standing next to the phone, so the page must never say
    // «مش موجودة» while it is still trying: it keeps asking for up to ten seconds, showing a loading
    // state the whole time, and only reports a missing page after that has really run out.
    const startedAt = Date.now();
    state.doctorStartedAt = startedAt;
    const attempt = () => {
      state.doctorTries += 1;
      dataApi.getDoctorPage(slug).then((row) => {
        if (state.doctorSlug !== slug) return;
        state.doctorPage = row;
        state.doctorLoading = false;
        if (row) {
          state.clinicDoctorId = row.id;
          loadClinicSlots().then(() => { if (state.view === "doctor") render(); }).catch(() => {});
        }
        if (state.view === "doctor") { render(); syncUrl(); } else renderIfIdle();
      }).catch(() => {
        if (state.doctorSlug !== slug) return;
        if (Date.now() - startedAt < 10000) { setTimeout(attempt, 900); return; }
        state.doctorLoading = false;
        if (state.view === "doctor") render(); else renderIfIdle();
      });
    };
    attempt();
  } else if (route.view === "teacher") {
    state.view = "teacher";
    state.teacherSlug = String(route.teacher || "");
    state.teacherPage = null;
    if (state.teacherRetriedFor !== state.teacherSlug) { state.teacherRetried = false; state.teacherRetriedFor = state.teacherSlug; }
    state.teacherLoading = true;
    dataApi.getTeacherPage(state.teacherSlug).then((row) => {
      if (state.teacherSlug !== String(route.teacher || "")) return;
      state.teacherPage = row;
      state.teacherLoading = false;
      // renderIfIdle only repaints the home, sector and orders screens, so a teacher link would stay on
      // «بنحمّل صفحة المدرس…» forever. This screen owns its own repaint.
      if (state.view === "teacher") { render(); syncUrl(); } else renderIfIdle();
    }).catch(() => { state.teacherLoading = false; if (state.view === "teacher") render(); else renderIfIdle(); });
  } else if (route.view === "orders") {
    state.view = "orders";
    // A guest's cart lives in storage, not in an account. Load the catalogue it points at so the
    // cart can render, and leave signing in to the moment the order is confirmed.
    if (!state.user?.id) ensureProducts().then(() => { restoreCarts(); renderIfIdle(); }).catch(() => {});
    else prefetchCustomerData();
  } else {
    state.view = route.view;
  }
  state.modal = null;
  state.menuOpen = false;
  render();
  window.scrollTo({ top: 0, behavior: "auto" });
}

// Closing every overlay goes through one place, so the x button, a tap on the backdrop, Escape and the phone's back
// button all leave the same state behind: nothing open and no half-finished draft left on the device.
function closeOverlays() {
  state.modal = null;
  state.authNotice = "";
  state.returnTo = null;
  if (state.pendingService) {
    localStorage.removeItem(PENDING_ORDER_SERVICE_KEY);
    state.pendingService = null;
    state.pendingLocation = null;
    resetGeoForm();
    state.pendingAddress = ""; state.addrAuto = ""; state.addrNote = "";
    state.pendingOrderIdempotencyKey = "";
  }
  state.psheet = null;
  state.menuOpen = false;
  if (state.assistant?.open) state.assistant = { ...state.assistant, open: false };
  render();
}

function overlayIsOpen() {
  return Boolean(state.modal || state.psheet || state.menuOpen || state.assistant?.open);
}

// An open overlay owns one history entry, so the phone's back button closes it instead of leaving the site.
let overlayEntry = 0;
let swallowPop = 0;
function syncOverlayHistory() {
  const open = overlayIsOpen();
  if (open && !overlayEntry) {
    try { history.pushState({ ...(history.state || {}), waslaOverlay: 1 }, "", location.href); overlayEntry = 1; } catch { overlayEntry = 0; }
    return;
  }
  if (!open && overlayEntry) {
    overlayEntry = 0;
    if (history.state && history.state.waslaOverlay) { swallowPop += 1; try { history.back(); } catch { swallowPop -= 1; } }
  }
}

window.addEventListener("popstate", () => {
  if (swallowPop > 0) { swallowPop -= 1; return; }
  if (overlayIsOpen()) { overlayEntry = 0; closeOverlays(); return; }
  applyRoute(parseRoute(location.pathname, location.search));
});

// Escape closes whatever is open, the same way the close button does.
document.addEventListener("change", (event) => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || input.name !== "photos") return;
  addCustomPhotos(input.files);
  const label = document.querySelector('[data-photo-state]');
  if (label) label.textContent = photoStateLabel();
});

// What the customer typed has to survive the same re-render the photo does.
document.addEventListener("input", (event) => {
  const field = event.target;
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
  if (!field.form || field.form.dataset.form !== "custom-request") return;
  if (!["body", "area", "address"].includes(field.name)) return;
  customDraft.pending = { ...(customDraft.pending || {}), [field.name]: field.value };
});

// A shelf search box has no form of its own, so Enter used to do nothing there. It now runs the same
// search the «بحث» button runs, on every sector page.
document.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.defaultPrevented) return;
  const field = event.target;
  if (!(field instanceof HTMLInputElement) || !field.matches("[data-store-q]")) return;
  const key = field.dataset.storeQ;
  if (!key) return;
  const go = root.querySelector(`[data-action="store-search"][data-category="${key}"]`);
  if (!(go instanceof HTMLElement)) return;
  event.preventDefault();
  go.click();
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  if (document.querySelector(".app-dialog-overlay")) return;
  if (!overlayIsOpen()) return;
  event.preventDefault();
  closeOverlays();
});

// One title per screen: the browser tab and the back stack both say where the customer is.
const VIEW_TITLES = Object.freeze({
  home: "الرئيسية",
  orders: "طلباتي",
  support: "خدمة العملاء",
  operations: "التشغيل",
  crm: "سجل العملاء",
  provider: "لوحة مقدم الخدمة",
  roadmap: "خطة المنتج",
  store: "متجر",
  "verify-phone": "تأكيد الموبايل",
  notfound: "الرابط مش موجود"
});
function applyPageTitle() {
  const brand = "وصلة | WASLA";
  let label = VIEW_TITLES[state.view] || VIEW_TITLES.home;
  if (state.view === "sector") {
    const sector = SECTORS.find((entry) => entry.code === state.activeSector);
    label = sector ? sector.title : VIEW_TITLES.store;
  }
  if (state.view === "store" && state.store?.name) label = String(state.store.name);
  const full = state.view === "home" ? brand + " — كل اللي محتاجه، قريب منك." : label + " · " + brand;
  if (document.title !== full) document.title = full;
}

function render() {
  startNotificationWatch();
  applyPageTitle();
  syncOverlayHistory();
  const view = state.view === "orders" ? ordersView()
    : state.view === "operations" ? operationsView()
    : state.view === "crm" ? crmView()
    : state.view === "provider" ? providerView()
    : state.view === "store" ? storePageView()
    : state.view === "sector" ? sectorView()
    : state.view === "support" ? supportView()
    : state.view === "join" ? joinView()
    : state.view === "teacher" ? teacherPageView()
    : state.view === "clinicDir" ? clinicDirPage()
    : state.view === "clinicBoard" ? clinicBoardPage()
    : state.view === "doctor" ? doctorPageView()
    : state.view === "queue" ? queueView()
    : state.view === "notfound" ? notFoundView()
    : state.view === "roadmap" && canSeeRoadmap() ? roadmapView()
    : homeView();

  root.innerHTML = `
    ${state.previewGuest ? '<div class="guest-preview-bar" role="status"><span>معاينة كعميل</span><button type="button" data-action="exit-preview">رجوع لحسابي</button></div>' : ""}
    ${header()}
    ${CONFIG.isTestBackend ? `<div class="preview-banner" role="note">بيئة اختبار: بيانات تجريبية فقط، ولا تدخل أي بيانات حقيقية. ${CONFIG.isPublicPreview ? "الكتابة متوقفة من هذا العنوان." : "الدخول بحسابات الاختبار فقط."}</div>` : CONFIG.isPublicPreview ? '<div class="preview-banner" role="note">نسخة معاينة — يمكنك تصفح الخدمات وتسجيل الدخول للقراءة، لكن إنشاء الحسابات والطلبات وحفظ الموافقات متوقف لحماية قاعدة البيانات الحية.</div>' : ""}
    <main class="app-main">${view}</main>
    <footer class="site-footer">
      <div class="footer-brand">${BRAND_SVG}</div>
      <nav class="footer-policy-links" aria-label="السياسات"><a href="/support" data-action="nav-support">خدمة العملاء</a><a href="/terms.html">الشروط</a><a href="/privacy.html">الخصوصية</a><a href="./cancellation.html">الإلغاء والاسترداد</a></nav>
      <small>وصلة · شبين القناطر${state.profile?.role === "admin" ? ` <span class="build-tag" dir="ltr">b${BUILD_ID}</span>` : ""}</small>
    </footer>
    ${bottomNav()}
    ${assistantView()}
    ${modalView()}
    ${productSheetView()}
  `;
  // A clinic photo is measured, not guessed: the small ones must not be blown up.
  if (root.querySelector(".cdir-photo img, .cdir-hero-img")) markClinicPhotos(root);
  // A render must never look like a wiped form: put back whatever the customer already typed.
  restoreDrafts(root);
  // Consent is the customer's own tick: a restored draft never carries it, and the submit waits for it.
  gateConsent(root);
  // The captcha widget lives inside the auth modal, so it is mounted after every render that could show it.
  mountTurnstile();
  document.body.classList.toggle("has-bnav", Boolean(root.querySelector(".bnav")));
  syncUrl();
  document.body.classList.toggle("bnav-off", Boolean(state.modal || state.psheet || state.menuOpen));
  // The home page leads with اخترنا لك, so the catalogue has to be here without a trip to a store.
  if (state.view === "home" && !Array.isArray(state.products) && !state.productsBoot) {
    state.productsBoot = true;
    ensureProducts().then(() => { if (state.view === "home") render(); });
  }
  { const key = state.view + ":" + (state.view === "sector" ? state.activeSector : "") + ":" + (state.user?.id || ""); const app = root.querySelector(".app-main"); if (app && key !== window.__wvKey) { window.__wvKey = key; app.classList.add("is-entering"); setTimeout(() => app.classList.remove("is-entering"), 800); } }
  if (state.view === "orders" && CART_CATEGORIES.some((category) => cartLines(category).length)) ensureCartSlots();
  if (state.view === "operations" || state.view === "provider") applySectionTabs(root.querySelector(".app-main"), state.pageTabs[state.view], document, state.view === "provider");
  mountGeoWidgets();
  if (getLang() === "en" && ["home", "sector", "support"].includes(state.view)) translateDOM(root);
}

async function loadCatalog() {
  state.loadError = "";

  const [servicesResult, offersResult, synonymsResult, storeDirResult, supplyResult] = await Promise.allSettled([
    dataApi.getServices(),
    dataApi.getOffers(),
    dataApi.getCategorySynonyms(),
    dataApi.getStoreDirectory(),
    dataApi.getServiceSupply()
  ]);
  // Per-service supply from the database. null when the function is not installed there, and then the
  // app falls back to the public_orderable flag it already had.
  state.serviceSupply = supplyResult.status === "fulfilled" ? supplyResult.value : null;
  // Merchant id to store slug. Supplemental: without it a seller link filters the shelf instead of opening the store.
  state.storeDir = storeDirResult.status === "fulfilled" ? storeDirResult.value || {} : {};
  state.categorySynonyms = synonymsResult.status === "fulfilled" ? synonymsResult.value || {} : {};

  if (servicesResult.status === "fulfilled") {
    const { catalogue, names } = splitServices(servicesResult.value);
    state.services = catalogue;
    state.serviceAll = Array.isArray(servicesResult.value) ? servicesResult.value : [];
    state.serviceNames = names;
  } else {
    state.services = [];
    state.serviceAll = [];
    state.serviceNames = new Map();
    state.loadError = servicesResult.reason?.message || "مش قادرين نحمّل الخدمات.";
  }

  if (offersResult.status === "fulfilled") {
    state.offers = Array.isArray(offersResult.value) ? offersResult.value : [];
  } else {
    // Offers are supplemental; an offers failure must not hide the service catalogue.
    state.offers = [];
  }
  state.catalogLoaded = true;
}

async function loadRoadmap() {
  state.roadmapLoaded = false;
  state.roadmapError = "";
  try {
    const rows = await dataApi.getRoadmap();
    state.roadmapItems = Array.isArray(rows) ? rows : [];
  } catch (error) {
    state.roadmapItems = [];
    state.roadmapError = error.message || "تعذر تحميل خطة الإنجاز.";
  } finally {
    state.roadmapLoaded = true;
  }
}

async function loadRoadmapAudit() {
  if (state.profile?.role !== "admin" || CONFIG.isPublicPreview) {
    state.roadmapAudit = [];
    return;
  }
  try {
    state.roadmapAudit = await dataApi.getRoadmapAudit(10);
  } catch (error) {
    state.roadmapAudit = [];
    showToast(error.message || "تعذر تحميل سجل تغييرات الخطة.", "error");
  }
}

async function refreshRoadmap() {
  await loadRoadmap();
  await loadRoadmapAudit();
  state.view = "roadmap";
  render();
}

async function submitRoadmapMilestone(form) {
  if (state.profile?.role !== "admin") {
    throw new Error("تعديل خطة الإنجاز متاح لحساب المؤسس فقط.");
  }
  if (CONFIG.isPublicPreview) {
    throw new Error("تعديل الخطة متوقف في نسخة المعاينة.");
  }

  const id = String(form.dataset.milestoneId || "");
  const values = Object.fromEntries(new FormData(form).entries());
  const validation = validateRoadmapUpdate(
    values.status,
    Number(values.progress_percent),
    values.test_status
  );
  if (!validation.valid) throw new Error(validation.message);

  state.roadmapSavingId = id;
  render();
  try {
    await dataApi.updateRoadmapMilestone(id, {
      status: values.status,
      progressPercent: Number(values.progress_percent),
      testStatus: values.test_status
    });
    await loadRoadmap();
    await loadRoadmapAudit();
    showToast("تم تحديث البند وإعادة حساب نسبة الإنجاز.", "success");
  } finally {
    state.roadmapSavingId = "";
    render();
  }
}

async function loadAccount() {
  if (state.previewGuest) return;
  try {
    state.session = await authApi.getSession();
    if (!state.session) return;
    state.user = await authApi.getUser();
    if (!state.user?.id) return;
    state.profile = await dataApi.getProfile(state.user.id);
    try {
      await dataApi.completePendingConsent(state.user);
    } catch (error) {
      showToast("دخلت، بس مش قادرين نزامن موافقات السياسات. هنحاول تاني بعد شوية.", "error");
    }
    // The operations queue has to be there on the first paint of the console, not after a refresh.
    if (["staff", "admin"].includes(state.profile?.role)) {
      try {
        state.customQueue = await dataApi.customRequestQueue();
        // Opening the queue is the moment a human sees the request: say so on the customer's card.
        dataApi.customRequestMarkSeen().catch(() => {});
      } catch { /* the queue renders its own empty state */ }
    }
    // A returning customer's own «اطلب أي حاجة» requests load with the account, not only in the
    // session that created them: a cold load has to show the price the team already set.
    if (state.profile?.role === "customer") {
      try { state.customRequests = await dataApi.customRequestMine(); } catch { /* the tracker stays empty rather than breaking the page */ }
    }
    // A cart filled before signing in is this customer's cart: take it with them.
    restoreCarts();
    // A cold load of «طلباتي» (a shared /orders link, a refresh) must show the orders without a manual
    // refresh: the boot prefetch runs before the profile is known, so it is asked again here.
    if (state.profile?.role === "customer") prefetchCustomerData();
  } catch (error) {
    state.user = null;
    state.carts = { market: [], food: [], supplies: [] };
    state.profile = null;
    state.session = null;
    if (String(error.message).includes("الاتصال")) showToast(error.message, "error");
  }
}

function openAuth(mode = "login") {
  if (state.previewGuest) { showToast("ده وضع معاينة العميل. ارجع لحسابك الأول.", "info"); return; }
  state.authMode = mode;
  state.modal = "auth";
  render();
  root.querySelector('input[name="identifier"]')?.focus();
}

function openOrder(item) {
  if (state.user && !isCustomerLike()) {
    showToast("إرسال الطلبات متاح لحسابات العملاء فقط.", "error");
    return;
  }
  state.pendingOrderIdempotencyKey = globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `wsl-${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
  state.pendingLocation = null;
  state.pendingAddress = ""; state.addrAuto = ""; state.addrNote = "";
  state.pendingService = item;
  localStorage.setItem(PENDING_ORDER_SERVICE_KEY, String(item.id));
  if (!state.user) {
    showToast("سجّل دخولك عشان تطلب الخدمة.", "info");
    openAuth("register");
    return;
  }
  state.pendingService = item;
  state.pendingLocation = null;
  state.pendingAddress = ""; state.addrAuto = ""; state.addrNote = "";
  state.modal = "order";
  render();
  root.querySelector('input[name="address"]')?.focus();
}

// One catalogue read fills the shelves. A visitor uses the publishable key alone; the row policy limits it.
// What a visitor needs to browse a sector before signing in: the public catalogue rows for it, nothing personal.
async function ensureGuestSectorData(code) {
  const jobs = [];
  const fill = (key, fn) => {
    if (Array.isArray(state[key])) return;
    jobs.push(fn().then((rows) => { state[key] = Array.isArray(rows) ? rows : []; }).catch(() => { state[key] = []; }));
  };
  if (code === "clinic") {
    fill("doctors", () => dataApi.getPublicDoctors());
    fill("clinicDir", () => dataApi.getPublicClinicDirectory());
    // Opening hours are public too: a visitor sees when the clinic works before he signs in.
    if (!Object.keys(state.doctorHours || {}).length) {
      jobs.push(dataApi.getClinicDoctorHours().then((rows) => {
        const byProvider = {};
        for (const row of rows || []) { (byProvider[row.provider_id] ||= []).push(row); }
        state.doctorHours = byProvider;
      }).catch(() => { state.doctorHours = {}; }));
    }
  }
  if (code === "nursing") {
    if (!Array.isArray(state.nursingItems) || (!Array.isArray(state.nursingProviders) && !state.nursingProvidersError)) jobs.push(loadNursingSector());
  }
  if (code === "education") {
    fill("courses", () => dataApi.getPublicCourses());
    fill("teachers", () => dataApi.getPublicTeachers());
  }
  if (code === "delivery") fill("deliveryAreas", () => dataApi.getDeliveryAreas());
  if (!jobs.length) return;
  state.sectorLoading = true;
  render();
  await Promise.all(jobs);
  state.sectorLoading = false;
}

async function ensureProducts() {
  if (Array.isArray(state.products)) return;
  try { state.products = await dataApi.getProducts(); } catch { state.products = null; }
  try { state.homeTop = await dataApi.homeTopProducts(); } catch { state.homeTop = null; }
  finally { state.sectorLoading = false; }
  // The saved cart can only be rebuilt once the products it points at are here.
  restoreCarts();
}

function openSectorPage(code) {
  state.activeSector = code;
  state.search = "";
  state.view = "sector";
  trackEvent("sector", code);
  render();
  window.scrollTo({ top: 0, behavior: "auto" });
}

// One search box over every shelf. The market is asked first, then تسوق when the
// market has nothing, so a household item is never hidden behind a sector. The term
// stays in the address bar, so a refresh or a shared link repeats the same search.
async function runHomeSearch(term) {
  const clean = String(term || "").trim().slice(0, 60);
  if (!clean) return;
  const sector = SECTORS.find((entry) => entry.title.includes(clean) || clean.includes(entry.title));
  if (sector) {
    openSectorPage(sector.code);
    if (sector.code === "market" || sector.code === "shop") { state.sectorLoading = true; render(); await ensureProducts(); if (state.view === "sector") render(); }
    return;
  }
  state.storeSearch.market = { q: clean };
  openSectorPage("market");
  state.sectorLoading = true; render(); await ensureProducts();
  await runStoreSearch("market", true, { q: clean });
  let empty = !(((state.storeSearch.market && state.storeSearch.market.ids) || []).length);
  if (empty) {
    state.storeSearch.shop = { q: clean };
    openSectorPage("shop");
    state.sectorLoading = true; render(); await ensureProducts();
    await runStoreSearch("shop", true, { q: clean });
    empty = !(((state.storeSearch.shop && state.storeSearch.shop.ids) || []).length);
  }
  // The search is over: the spinner must stop, and an empty result has to say so.
  state.sectorLoading = false;
  if (state.view === "sector") render();
  try { history.replaceState(null, "", "/?q=" + encodeURIComponent(clean)); } catch { /* the search still ran */ }
  return empty;
}

// Customer data is loaded once, in parallel, and cached. Opening a section renders at once from the cache;
// a stale cache is refreshed in the background. A first load shows a skeleton, never a blank wait.
const CUSTOMER_DATA_TTL_MS = 45000;

async function fetchCustomerData() {
  const soft = (fn, fallback) => fn().catch(() => fallback);
  const customP = dataApi.customRequestMine().then((rows) => { state.customRequests = rows || []; }).catch(() => {});
  dataApi.getMyFollowups().then((rows) => { state.myFollowups = rows || []; }).catch(() => {});
  const hard = Promise.all([
    dataApi.getMyOrders(state.user.id),
    dataApi.getLocatedOrderIds(),
    dataApi.getMyChangeRequests(),
    dataApi.getMyNotifications()
  ]);
  hard.catch(() => {});
  const sessionsP = (async () => {
    try {
      const [sessions, enrollments] = await Promise.all([dataApi.getSessions(), dataApi.getMyEnrollments(), loadSessionLinks()]);
      state.sessions = sessions; state.enrollments = enrollments;
    } catch { state.sessions = null; state.enrollments = null; }
  })();
  const labP = (async () => {
    try {
      const [tests, requests, prescriptions, myRx] = await Promise.all([dataApi.getLabTests(), dataApi.getMyLabRequests(), dataApi.getMyPrescriptions(), dataApi.myPrescriptions()]);
      state.labTests = tests; state.labRequests = requests; state.prescriptions = prescriptions; state.myRx = myRx;
      state.pharmacies = prescriptions ? await dataApi.getPharmacies() : null;
      const leftover = await dataApi.retryPendingFileCleanups();
      if (leftover) showToast("ملف مرفوع من طلب فاشل لم يُحذف بعد. سنعيد المحاولة عند فتح التطبيق.", "error");
    } catch { state.labTests = null; state.prescriptions = null; state.pharmacies = null; }
  })();
  const productsP = (async () => {
    try { state.products = await dataApi.getProducts(); } catch { state.products = null; }
    try { state.homeTop = await dataApi.homeTopProducts(); } catch { state.homeTop = null; }
    try {
      const have = new Set((state.products || []).map((p) => Number(p.id)));
      const missing = cartProductIds().filter((id) => !have.has(id));
      if (missing.length && Array.isArray(state.products)) mergeProducts(await dataApi.getProductsByIds(missing));
    } catch { /* the cart simply drops products it cannot find */ }
    restoreCarts();
    try { const ids = [...CART_CATEGORIES.flatMap((category) => cartLines(category)).map((line) => line.merchant), ...(state.myOrders || []).map((order) => order.provider_id)].filter(Boolean); if (ids.length) { state.merchantNames = { ...state.merchantNames, ...(await dataApi.getMerchantNames(ids)) }; state.merchantFees = { ...(state.merchantFees || {}), ...(await dataApi.getMerchantFees(ids)) }; } } catch { /* names are cosmetic */ }
  })();
  const rest = Promise.all([
    soft(() => dataApi.getMyDeliveries(), null).then((v) => { state.deliveries = v; }),
    soft(() => dataApi.getDeliveryPromo(), null).then((v) => { state.deliveryPromo = v; }),
    soft(() => dataApi.getDeliveryAreas(), []).then((v) => { state.deliveryAreas = v; }),
    soft(() => dataApi.getPublicDoctors(), []).then((v) => { state.doctors = Array.isArray(v) && v.length ? v : null; }),
    soft(() => dataApi.getPublicTeachers(), []).then((v) => { state.teachers = Array.isArray(v) && v.length ? v : null; }),
    soft(async () => { const rows = await dataApi.getClinicDoctorHours(); const byProvider = {}; for (const row of rows || []) { (byProvider[row.provider_id] ||= []).push(row); } return byProvider; }, {}).then((v) => { state.doctorHours = v; }),
    soft(async () => Object.fromEntries((await dataApi.getClinicLocations()).map((row) => [row.provider_id, row])), {}).then((v) => { state.clinicLocations = v; }),
    soft(() => dataApi.getNursingItems(), null).then((v) => { state.nursingItems = v; }),
    soft(() => dataApi.getMyLoyalty(), null).then((v) => { state.loyalty = v; }),
    CONFIG.returnsEnabled ? soft(() => dataApi.listReturns(), []).then((v) => { state.returns = v; }) : Promise.resolve(),
    soft(() => dataApi.getMyConfirmedOrderIds(), []).then((v) => { state.confirmedOrderIds = v; }),
    loadMedicalNotes(), loadCourses(), sessionsP, labP, productsP
  ]);
  const [orders, located, changes, notifications] = await hard;
  await rest;
  state.myOrders = orders; state.locatedOrderIds = located; state.changeRequests = changes; state.notifications = notifications; noteNotifications(state.notifications);
  try {
    const missing = [...new Set((orders || []).map((order) => order.provider_id).filter((id) => id && !state.merchantNames?.[id]))];
    if (missing.length) state.merchantNames = { ...state.merchantNames, ...(await dataApi.getMerchantNames(missing)) };
  } catch { /* names are cosmetic */ }
  await loadRatings();
  if (!state.clinicDay) state.clinicDay = cairoDay(1);
  state.customerDataAt = Date.now();
}

async function loadRatings() {
  try {
    const [stats, mine] = await Promise.all([
      dataApi.getRatingStats().catch(() => []),
      state.user?.id ? dataApi.getMyRatings().catch(() => []) : Promise.resolve([])
    ]);
    const byProduct = {};
    const merchant = {};
    for (const row of stats || []) {
      const n = Number(row.ratings) || 0;
      const avg = Number(row.avg_stars) || 0;
      if (n <= 0) continue;
      if (row.product_id != null) byProduct[String(row.product_id)] = { avg, n };
      if (row.provider_id) {
        const cell = merchant[String(row.provider_id)] || { sum: 0, n: 0 };
        cell.sum += avg * n;
        cell.n += n;
        merchant[String(row.provider_id)] = cell;
      }
    }
    const byMerchant = {};
    for (const [id, cell] of Object.entries(merchant)) byMerchant[id] = { avg: Math.round((cell.sum / cell.n) * 10) / 10, n: cell.n };
    state.ratingStats = { byProduct, byMerchant };
    state.myRatings = Object.fromEntries((mine || []).map((row) => [String(row.order_id), Number(row.stars) || 0]));
  } catch {
    state.ratingStats = state.ratingStats || { byProduct: {}, byMerchant: {} };
  }
}

function loadCustomerData() {
  if (!state.customerDataPromise) {
    const owner = state.user?.id;
    state.customerDataPromise = fetchCustomerData().finally(() => { if (state.user?.id === owner) state.customerDataPromise = null; else state.customerDataPromise = null; });
  }
  return state.customerDataPromise;
}

// Re-render after a background refresh only when it cannot wipe what the user is typing.
function renderIfIdle() {
  const el = document.activeElement;
  const typing = el && root.contains(el) && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
  if (typing || state.modal || state.busy) return;
  if (state.view === "home" || state.view === "sector" || state.view === "orders") {
    const y = window.scrollY;
    render();
    window.scrollTo({ top: y, behavior: "auto" });
  }
}

function prefetchCustomerData() {
  if (!state.user?.id || !isCustomerLike()) return;
  if (state.customerDataAt && Date.now() - state.customerDataAt < CUSTOMER_DATA_TTL_MS) return;
  // A signed-in visitor opens the nursing sector and this batch fires on boot: orders, other sectors'
  // lists, loyalty. It used to take the connection ahead of the two reads behind the provider card.
  // On that sector the card's reads go first, and the account-wide batch follows them.
  const nursingFirst = state.view === "sector" && state.activeSector === "nursing" && !Array.isArray(state.nursingItems);
  const start = nursingFirst
    ? loadNursingSector().then(() => { if (state.view === "sector" && state.activeSector === "nursing") render(); })
    : Promise.resolve();
  start.then(() => loadCustomerData()).then(renderIfIdle).catch(() => { /* the section open path reports errors */ });
}

async function refreshMyOrders() {
  // A visitor with no account still has a cart to see. The orders screen shows it and asks for a
  // sign-in only when the order is confirmed, so this must not open the login modal.
  if (!state.user?.id) {
    if (!Array.isArray(state.products)) { try { await ensureProducts(); } catch { /* the empty cart still renders */ } }
    restoreCarts();
    return;
  }
  if (!isCustomerLike()) {
    showToast("سجل الطلبات متاح لحسابات العملاء فقط.", "error");
    return;
  }
  try {
    await loadCustomerData();
    // No forced view switch here: a slow load must not pull the user back to "orders" after they navigated away. Callers that want the orders view set it before awaiting.
  } catch (error) {
    showToast(error.message, "error");
  }
  render();
}

async function refreshOperations() {
  if (!["staff", "admin"].includes(state.profile?.role)) {
    showToast("الصفحة دي مش متاحة للحساب ده.", "error");
    return;
  }
  try {
    const [orders, providers, services, coverage] = await Promise.all([
      dataApi.getOperationsOrders(),
      dataApi.getOperationsProviders(),
      state.profile?.role === "admin" ? dataApi.getOperationsServices() : Promise.resolve([]),
      state.profile?.role === "admin" ? dataApi.getOperationsCoverage() : Promise.resolve([])
    ]);
    state.operationsOrders = Array.isArray(orders) ? orders : [];
    state.operationsProviders = Array.isArray(providers) ? providers : [];
    try {
      const channels = await dataApi.getStaffProviderChannels();
      const byId = new Map((Array.isArray(channels) ? channels : []).map((row) => [row.provider_id, row]));
      state.operationsProviders = state.operationsProviders.map((item) => {
        const channel = byId.get(item.id) || {};
        return { ...item, phone: channel.phone || item.phone || null, telegram_linked: channel.telegram_linked === true };
      });
    } catch { /* the console still works without the number */ }
    state.operationsServices = Array.isArray(services) ? services : [];
    state.operationsCoverage = Array.isArray(coverage) ? coverage : [];
    try { state.commissionErrors = await dataApi.staffCommissionErrors(); } catch { state.commissionErrors = null; }
    try { state.channelHealth = await dataApi.staffChannelHealth(); } catch { state.channelHealth = null; }
    try { state.accountRecovery = await dataApi.staffAccountRecoveryOpen(); } catch { state.accountRecovery = []; }
    try { state.customQueue = await dataApi.customRequestQueue(); } catch { state.customQueue = []; }
    try { state.whatsappStatus = await dataApi.whatsappStatus(); } catch { state.whatsappStatus = null; }
    try { state.whatsappRecent = await dataApi.whatsappRecent(8); } catch { state.whatsappRecent = []; }
    try { state.operationsOffers = state.profile?.role === "admin" ? await dataApi.getOperationsOffers() : []; } catch { state.operationsOffers = []; }
    try { state.analytics = state.profile?.role === "admin" ? await dataApi.getAdminAnalytics(30) : null; } catch { state.analytics = null; }
    try { state.paymentSummary = state.profile?.role === "admin" ? await dataApi.getAdminPaymentSummary(14) : null; } catch { state.paymentSummary = null; }
    try { state.deliveryQueue = await dataApi.getDeliveryQueue(); } catch { state.deliveryQueue = null; }
    await loadCash();
    try { state.promoStatus = state.profile?.role === "admin" ? await dataApi.getDeliveryPromoStatus() : null; } catch { state.promoStatus = null; }
    try { state.supportPhone = await dataApi.getSupportContact(); } catch { state.supportPhone = ""; }
    try { state.loyaltyConfig = state.profile?.role === "admin" ? await dataApi.adminGetLoyaltyConfig() : null; } catch { state.loyaltyConfig = null; }
    try { state.deliveryAreas = await dataApi.getDeliveryAreas(); } catch { state.deliveryAreas = []; }
    try { state.clinicFees = state.profile?.role === "admin" ? await dataApi.getClinicFees() : {}; } catch { state.clinicFees = {}; }
    state.opsChangeRequests = await dataApi.getMyChangeRequests();
    if (CONFIG.returnsEnabled) { try { state.returns = await dataApi.listReturns(); } catch { state.returns = []; } }
    state.view = "operations";
  } catch (error) {
    showToast(error.message, "error");
  }
  render();
}


// Returns (draft policy, TEST backend only). Every action reloads the list so all three roles see the same history.
const inflightReturnActions = new Set();

async function runReturnAction(fn, okMessage, key = "") {
  if (CONFIG.isPublicPreview) throw new Error("المرتجعات متوقفة في نسخة المعاينة.");
  if (!CONFIG.returnsEnabled) throw new Error("المرتجعات متاحة على نسخة الاختبار بس.");
  if (!state.user?.id) throw new Error("سجل الدخول أولًا.");
  // A tap that lands while the same action is still in flight must not send a second request.
  const lock = key || "return-action";
  if (inflightReturnActions.has(lock)) {
    showToast("العملية دي شغالة بالفعل. استنى لما تخلص.", "info");
    return;
  }
  inflightReturnActions.add(lock);
  try {
    await runWithBusyState(state, async () => {
      render();
      await fn();
      try { state.returns = await dataApi.listReturns(); } catch { /* the toast below is still true; the next reload shows the list */ }
      showToast(okMessage, "success");
    });
    render();
  } finally {
    inflightReturnActions.delete(lock);
  }
}

async function refreshProvider() {
  const providerRoles = ["doctor", "technician", "teacher", "courier", "merchant"];
  if (!providerRoles.includes(state.profile?.role)) {
    showToast("هذه المساحة مخصصة لمقدمي الخدمة فقط.", "error");
    return;
  }
  state.providerError = "";
  try {
    const result = await dataApi.getProviderWorkspace();
    state.providerRecord = result.provider || null;
    state.providerOrders = Array.isArray(result.orders) ? result.orders : [];
    state.providerMissed = Array.isArray(result.missed) ? result.missed : [];
    try { state.notifications = await dataApi.getMyNotifications(); } catch { state.notifications = []; } noteNotifications(state.notifications);
    if (CONFIG.returnsEnabled && state.profile?.role === "merchant") { try { state.returns = await dataApi.listReturns(); } catch { state.returns = []; } }
    await loadClinicDraft();
    state.mySchedule = null;
    if (state.profile?.role === "doctor" && state.providerRecord?.id) {
      try { state.mySchedule = await dataApi.getMySchedule(state.providerRecord.id); } catch { state.mySchedule = null; }
    }
    if (state.profile?.role === "doctor") {
      try { state.doctorProcedures = await dataApi.getDoctorProcedures(); } catch { state.doctorProcedures = null; }
    }
    state.deliveryQueue = null;
    if (state.profile?.role === "courier") {
      try { state.deliveryQueue = await dataApi.getDeliveryQueue(); } catch { state.deliveryQueue = null; }
    await loadCash();
    }
    await loadHealthWork();
    state.teacherSessions = null;
    if (state.profile?.role === "teacher" && state.providerRecord?.id) {
      try { state.teacherSessions = await dataApi.getSessions(state.providerRecord.id); await loadSessionLinks(); } catch { state.teacherSessions = null; }
    }
    state.view = "provider";
    if (state.profile?.role === "doctor") prefetchClinicIntake();
  } catch (error) {
    state.providerRecord = null;
    state.providerOrders = [];
    state.providerError = error.message || "تعذر تحميل طلبات مقدم الخدمة.";
    state.view = "provider";
  }
  render();
}

async function refreshCrm() {
  if (!["staff", "admin"].includes(state.profile?.role)) {
    showToast("وحدة CRM متاحة لفريق التشغيل والإدارة فقط.", "error");
    return;
  }
  state.crmError = "";
  try {
    const [metrics, customers, leads, tasks, tickets, providers] = await Promise.all([
      dataApi.getCrmMetrics(),
      dataApi.getCrmCustomers(),
      dataApi.getCrmLeads(),
      dataApi.getCrmTasks(),
      dataApi.getCrmTickets(),
      dataApi.getOperationsProviders()
    ]);
    state.crmMetrics = metrics || {};
    state.crmCustomers = Array.isArray(customers) ? customers : [];
    state.crmLeads = Array.isArray(leads) ? leads : [];
    state.crmTasks = Array.isArray(tasks) ? tasks : [];
    state.crmTickets = Array.isArray(tickets) ? tickets : [];
    state.crmProviders = Array.isArray(providers) ? providers : [];
    if (state.crmSelectedCustomerId) {
      state.crmCustomer360 = await dataApi.getCrmCustomer360(state.crmSelectedCustomerId);
    }
    state.view = "crm";
  } catch (error) {
    state.crmError = error.message || "تعذر تحميل بيانات CRM.";
  }
  render();
}

async function openCrmCustomer(customerId) {
  if (!["staff", "admin"].includes(state.profile?.role)) throw new Error("غير مصرح.");
  state.crmSelectedCustomerId = customerId;
  state.crmCustomer360 = await dataApi.getCrmCustomer360(customerId);
  state.view = "crm";
  render();
}

async function afterLogin() {
  state.session = await authApi.getSession();
  state.user = await authApi.getUser();
  state.profile = await dataApi.getProfile(state.user.id);
  try {
    await dataApi.completePendingConsent(state.user);
  } catch (error) {
    showToast("دخلت، بس مش قادرين نزامن موافقات السياسات. هنحاول تاني بعد شوية.", "error");
  }
  if (state.profile?.role === "admin") await loadRoadmapAudit();
  if (state.profile?.role === "customer") {
    try { state.customRequests = await dataApi.customRequestMine(); } catch { state.customRequests = []; }
  }

  state.modal = null;
  state.authNotice = "";
  if (state.pendingService && state.profile?.role === "customer") {
    state.modal = "order";
    render();
  } else if (state.pendingService) {
    localStorage.removeItem(PENDING_ORDER_SERVICE_KEY);
    state.pendingService = null;
    state.pendingLocation = null;
    state.pendingAddress = ""; state.addrAuto = ""; state.addrNote = "";
    state.pendingOrderIdempotencyKey = "";
    showToast("تم تسجيل الدخول، لكن إرسال الطلبات متاح لحسابات العملاء فقط.", "error");
    if (["doctor", "technician", "teacher", "courier", "merchant"].includes(state.profile?.role)) {
      await refreshProvider();
    } else {
      state.view = "home";
      render();
    }
  } else if (["doctor", "technician", "teacher", "courier", "merchant"].includes(state.profile?.role)) {
    await refreshProvider();
  } else if (state.afterAuthModal === "custom-request" && state.profile?.role === "customer") {
    state.afterAuthModal = null;
    state.authNotice = "";
    state.modal = "custom-request";
    render();
  } else if (state.returnTo === "join" && state.profile?.role === "customer") {
    state.returnTo = null;
    state.authNotice = "";
    state.view = "join";
    render();
  } else if (state.returnTo === "orders" && state.profile?.role === "customer") {
    state.returnTo = null;
    state.authNotice = "";
    state.view = "orders";
    render();
    try { await refreshMyOrders(); } catch { /* the orders screen shows its own error */ }
  } else {
    state.view = "home";
    render();
    prefetchCustomerData();
  }

  await replaySharedQuery();
}

// A shared search link opens the same search after the screen has settled. It runs for a
// visitor too, so it lives in init() as well as afterLogin(): boot alone never runs afterLogin.
async function replaySharedQuery() {
  // marker: shared-query-replay-visitor
  const sharedQuery = new URLSearchParams(location.search).get("q");
  if (!sharedQuery || !sharedQuery.trim()) return;
  try { await runHomeSearch(sharedQuery); } catch { /* the home screen still renders */ }
}

function readTurnstileToken() {
  if (!CONFIG.turnstileSiteKey) return "";
  const el = document.querySelector(".cf-turnstile");
  const api = globalThis.turnstile;
  if (!el || !api || typeof api.getResponse !== "function") return "";
  try { return String(api.getResponse(el) || ""); } catch { return ""; }
}

async function submitAuth(form) {
  const values = Object.fromEntries(new FormData(form).entries());
  const captchaToken = readTurnstileToken();
  const identifier = String(values.identifier ?? "").trim();
  const password = String(values.password ?? "");
  const register = state.authMode === "register";

  if (!identifier || !password) throw new Error("أدخل رقم الموبايل أو البريد الإلكتروني وكلمة المرور.");
  const resolvedIdentifier = resolveAuthIdentifier(identifier);
  if (!resolvedIdentifier) throw new Error("أدخل رقم موبايل مصري صحيحًا أو بريدًا إلكترونيًا صحيحًا.");
  // A phone signup that gives a real email is created as an email account, so recovery mail reaches
  // an inbox he owns. The phone stays on the profile and phone sign-in still works.
  const recoveryEmail = register ? String(values.recovery_email ?? "").trim() : "";
  if (recoveryEmail && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(recoveryEmail)) {
    throw new Error("البريد الإلكتروني للاستعادة غير صحيح.");
  }
  const signupByEmail = register && resolvedIdentifier.type === "phone" && Boolean(recoveryEmail);
  if (register && resolvedIdentifier.type === "phone" && !signupByEmail && !state.phoneAuthReady) {
    throw new Error("الدخول برقم الهاتف متاح للحسابات الموجودة دون SMS. إنشاء حساب جديد برقم الهاتف متوقف حتى تفعيل التأكيد التلقائي للبريد في Supabase؛ استخدم بريدًا إلكترونيًا حقيقيًا للتسجيل دلوقتي.");
  }

  let fullName = "";
  if (register) {
    fullName = String(values.full_name ?? "").trim();
    if (fullName.length < 2 || fullName.length > 60) {
      throw new Error("اكتب الاسم من حرفين إلى 60 حرفًا.");
    }
    if (values.terms !== "on" || values.privacy !== "on") {
      throw new Error("يجب الموافقة على الشروط وسياسة الخصوصية.");
    }
  }

  await runWithBusyState(state, async () => {
    render();

    if (!register) {
      await authApi.signIn(identifier, password, captchaToken);
      await afterLogin();
      showToast("تم تسجيل الدخول.", "success");
      return;
    }

    dataApi.markConsentPending();
    const result = await authApi.signUp({
      identifier: signupByEmail ? recoveryEmail : identifier,
      password,
      fullName,
      phone: resolvedIdentifier.type === "phone" ? identifier : "",
      contactEmail: recoveryEmail,
      captchaToken
    });

    if (result?.access_token) {
      await afterLogin();
      showToast("تم إنشاء الحساب وتسجيل الموافقات.", "success");
    } else {
      state.modal = null;
      render();
      const phoneSignup = result?.identifier_type === "phone";
      showToast(
        phoneSignup
          ? "تم إنشاء الحساب، لكن Supabase ما زال يطلب تأكيد الموبايل. يجب إيقاف Confirm Phone حتى يعمل الدخول دون SMS."
          : "تم إنشاء الحساب. افتح رسالة تأكيد البريد؛ اختيار الخدمة محفوظ على هذا الجهاز، وبعد التأكيد ستكمل طلبك.",
        phoneSignup ? "error" : "success"
      );
    }
  });
}

function resetGeoForm() {
  state.geoForm = { landmark: "", phone: "", make: "", model: "", plate: "", color: "", year: "", fault: "", consent: false };
}

function syncGeoForm(scope = root) {
  scope.querySelectorAll("[data-geo]").forEach((el) => {
    state.geoForm[el.dataset.geo] = el.type === "checkbox" ? el.checked : el.value;
  });
}

async function loadClinicDraft() {
  const provider = state.providerRecord;
  if (!provider || provider.kind !== "doctor") { state.clinicDraft = null; return; }
  if (state.clinicDraft && state.clinicDraft.providerId === provider.id) return;
  let saved = null;
  try { saved = (await dataApi.getClinicLocations()).find((row) => row.provider_id === provider.id) || null; } catch { saved = null; }
  state.clinicDraft = saved
    ? { providerId: provider.id, lat: saved.lat, lng: saved.lng, address: saved.address, saved: true }
    : { providerId: provider.id, lat: DEFAULT_CENTER.lat, lng: DEFAULT_CENTER.lng, address: "", saved: false };
}

function clinicLocationInfo(doctorId) {
  const loc = state.clinicLocations[doctorId];
  if (!loc || !isValidPoint(loc.lat, loc.lng)) return "";
  const links = directionsLinks(loc.lat, loc.lng);
  return `<div class="geo-card clinic-info" data-clinic-info><strong>موقع العيادة</strong><p>${escapeHTML(loc.address)}</p>
    <div class="geo-map" data-geo-view data-lat="${escapeHTML(String(loc.lat))}" data-lng="${escapeHTML(String(loc.lng))}" aria-label="خريطة العيادة"></div>
    <div class="geo-actions"><a class="btn btn-outline btn-small" href="${escapeHTML(links.google)}" target="_blank" rel="noopener">الاتجاهات في Google Maps</a><a class="btn btn-outline btn-small" href="${escapeHTML(links.osm)}" target="_blank" rel="noopener">OpenStreetMap</a></div></div>`;
}

// Turnstile renders explicitly: the widget div is mounted by the register modal. The API script
// loads only when that widget is actually on screen, so it never costs the first paint.
function ensureTurnstileScript() {
  if (globalThis.turnstile || document.querySelector('script[data-turnstile="1"]')) return;
  const s = document.createElement("script");
  s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
  s.async = true;
  s.defer = true;
  s.dataset.turnstile = "1";
  document.head.appendChild(s);
}
function mountTurnstile(attempt = 0) {
  const el = document.querySelector(".cf-turnstile");
  if (!el || !CONFIG.turnstileSiteKey || el.dataset.rendered === "1") return;
  ensureTurnstileScript();
  const api = globalThis.turnstile;
  if (!api?.render) {
    if (attempt < 20) setTimeout(() => mountTurnstile(attempt + 1), 300);
    return;
  }
  el.dataset.rendered = "1";
  api.render(el, { sitekey: CONFIG.turnstileSiteKey, theme: "auto" });
}

const deliveryFixTimers = {};
function mountGeoWidgets() {
  if (state.deliveryPins.share) {
    ["pickup", "dropoff"].forEach((key) => {
      const el = root.querySelector(`[data-delivery-picker="${key}"]`);
      if (!el) return;
      const start = state.deliveryPins[key] || { lat: DEFAULT_CENTER.lat + (key === "dropoff" ? 0.004 : 0), lng: DEFAULT_CENTER.lng + (key === "dropoff" ? 0.004 : 0) };
      state.deliveryPins[key] = start;
      mountMap(el, { lat: start.lat, lng: start.lng, editable: true, zoom: 15, onChange: (point) => { state.deliveryPins[key] = { lat: point.lat, lng: point.lng }; if (key === "dropoff") state.deliveryPins.dropoffMoved = true; clearTimeout(deliveryFixTimers[key]); deliveryFixTimers[key] = setTimeout(() => { fillDeliveryFromFix(key).catch(() => {}); }, 700); } });
    });
  }
  root.querySelectorAll("[data-route-map]").forEach((el) => {
    const route = state.deliveryRoutes[el.dataset.routeMap];
    if (route && route.pickup) mountRouteMap(el, route);
  });
  const clinicPicker = root.querySelector("[data-clinic-picker]");
  if (clinicPicker && state.clinicDraft) {
    mountMap(clinicPicker, {
      lat: state.clinicDraft.lat,
      lng: state.clinicDraft.lng,
      editable: true,
      onChange: (point) => { state.clinicDraft.lat = point.lat; state.clinicDraft.lng = point.lng; }
    });
  }
  const picker = root.querySelector("[data-geo-picker]");
  if (picker && state.pendingLocation) {
    mountMap(picker, {
      lat: state.pendingLocation.lat,
      lng: state.pendingLocation.lng,
      editable: true,
      onChange: (point) => { state.pendingLocation = { lat: point.lat, lng: point.lng, accuracy: 0 }; prefillGeoPhone(); scheduleFillFromFix(700); }
    });
  }
  root.querySelectorAll("[data-geo-view]").forEach((el) => {
    mountMap(el, { lat: el.dataset.lat, lng: el.dataset.lng, editable: false });
  });
}

function geoCardMarkup(card) {
  if (!card) return "";
  if (card.loading) return '<p class="geo-hint">جارٍ تحميل الموقع...</p>';
  if (card.error) return `<p class="form-error">${escapeHTML(card.error)}</p>`;
  return card.html || "";
}

async function loadProviderGeo(orderId) {
  state.geoCards[orderId] = { loading: true };
  render();
  try {
    const row = await dataApi.getProviderOrderLocation(orderId);
    if (!row || !isValidPoint(row.out_lat, row.out_lng)) {
      state.geoCards[orderId] = { error: "لم يحدد العميل موقعه لهذا الطلب." };
    } else {
      const links = directionsLinks(row.out_lat, row.out_lng);
      const tel = telHref(row.out_customer_phone);
      const vehicle = row.out_vehicle_plate ? `<dt>السيارة</dt><dd>${escapeHTML(row.out_vehicle_make)} ${escapeHTML(row.out_vehicle_model)}${row.out_vehicle_color ? ` · ${escapeHTML(row.out_vehicle_color)}` : ""}${row.out_vehicle_year ? ` · موديل ${escapeHTML(String(row.out_vehicle_year))}` : ""} · ${escapeHTML(row.out_vehicle_plate)}</dd>${row.out_vehicle_fault ? `<dt>وصف العطل</dt><dd>${escapeHTML(row.out_vehicle_fault)}</dd>` : ""}` : "";
      state.geoCards[orderId] = { html: `<div class="geo-card">
        <div class="geo-map" data-geo-view data-lat="${escapeHTML(row.out_lat)}" data-lng="${escapeHTML(row.out_lng)}"></div>
        <dl>${row.out_landmark ? `<dt>علامة مميزة</dt><dd>${escapeHTML(row.out_landmark)}</dd>` : ""}${vehicle}</dl>
        <div class="geo-actions">
          <a class="btn btn-primary btn-small" href="${escapeHTML(links.google)}" target="_blank" rel="noopener noreferrer">الاتجاهات (Google Maps)</a>
          <a class="btn btn-outline btn-small" href="${escapeHTML(links.osm)}" target="_blank" rel="noopener noreferrer">الاتجاهات (OpenStreetMap)</a>
          <a class="btn btn-outline btn-small" href="${escapeHTML(links.geo)}">فتح في تطبيق الخرائط</a>
          ${tel ? `<a class="btn btn-outline btn-small" href="${escapeHTML(tel)}">اتصال بالعميل</a>` : '<span class="geo-hint">لم يضف العميل رقم موبايل.</span>'}
        </div></div>` };
    }
  } catch (error) {
    state.geoCards[orderId] = { error: error.message || "تعذر تحميل الموقع." };
  }
  render();
}

async function loadCustomerProviderContact(orderId) {
  const key = `c-${orderId}`;
  state.geoCards[key] = { loading: true };
  render();
  try {
    const row = await dataApi.getMyProviderContact(orderId);
    if (!row) state.geoCards[key] = { error: "لم يُسند الطلب لمقدم خدمة بعد، أو انتهى الطلب." };
    else {
      const tel = telHref(row.out_provider_phone);
      state.geoCards[key] = { html: `<div class="geo-card"><strong>${escapeHTML(row.out_provider_name || "مقدم الخدمة")}</strong>${tel ? `<div class="geo-actions"><a class="btn btn-primary btn-small" href="${escapeHTML(tel)}">اتصال بمقدم الخدمة</a></div>` : '<p class="geo-hint">لم يضف مقدم الخدمة رقم تواصل بعد.</p>'}</div>` };
    }
  } catch (error) {
    state.geoCards[key] = { error: error.message || "تعذر تحميل بيانات التواصل." };
  }
  render();
}

// A location fix fills what the platform can know about the place, and says so. The zone and area come from the
// platform's own zone polygon and area list, the street from the map service, or from an address the customer
// already used at the same place. Anything that cannot be determined stays empty: no street is ever guessed.
// One lookup per rounded point per page: repeated pins on the same spot, re-renders and a second form share the answer.
// A slow or failed lookup gives up after 4 seconds and the address simply stays for him to type; nothing waits on it.
const streetLookups = new Map();
function fetchStreetAt(lat, lng) {
  const key = `${Number(lat).toFixed(4)},${Number(lng).toFixed(4)}`;
  if (streetLookups.has(key)) return streetLookups.get(key);
  const job = (async () => {
    try {
      const res = await fetch(`/api/reverse?lat=${encodeURIComponent(Number(lat).toFixed(4))}&lng=${encodeURIComponent(Number(lng).toFixed(4))}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(4000) });
      if (!res.ok) return null;
      const d = await res.json();
      return { road: d.road || null, place: d.place || null, locality: d.locality || null };
    } catch { return null; }
  })();
  streetLookups.set(key, job);
  job.then((v) => { if (!v) streetLookups.delete(key); });
  return job;
}

async function resolveFix(point) {
  const fine = !point.accuracy || point.accuracy <= 150;
  const [located, street] = await Promise.all([
    dataApi.locatePoint(point.lat, point.lng).catch(() => null),
    fine ? fetchStreetAt(point.lat, point.lng) : Promise.resolve(null)
  ]);
  const area = located?.area || street?.locality || "";
  let address = "", source = "";
  if (street?.road) { address = area ? `${street.road}، ${area}` : street.road; source = "map"; }
  else if (located?.savedAddress) { address = located.savedAddress; source = "saved"; }
  const landmark = located?.savedLandmark || street?.place || "";
  return { address, source, area, zone: located?.zone || "", landmark, fine, areaName: located?.area || "" };
}

function fixNote(fix) {
  if (fix.source === "map") return "العنوان اتملى من موقعك على الخريطة. راجعه وعدّله لو مش مظبوط، وأضف رقم العمارة والدور والشقة.";
  if (fix.source === "saved") return "العنوان ده من عنوان استخدمته قبل كده في نفس المكان. راجعه وعدّله لو اتغير، وأضف رقم العمارة والدور والشقة.";
  if (!fix.fine) return "دقة الموقع ضعيفة، فمملاناش الشارع. اكتب العنوان بالتفصيل.";
  return fix.area ? `موقعك في ${fix.area}. مقدرناش نحدد الشارع، اكتبه بنفسك.` : "مقدرناش نحدد الشارع من الموقع، اكتب العنوان بنفسك.";
}

function addrNoteHtml() {
  return `<small class="addr-note" data-addr-note ${state.addrNote ? "" : "hidden"}>${escapeHTML(state.addrNote || "")}</small>`;
}

function prefillGeoPhone() {
  const phone = String(state.profile?.phone || "").trim();
  if (!state.geoForm.phone && isValidEgyptPhone(phone)) state.geoForm.phone = phone;
}

let fixTimer = null;
let fixSeq = 0;
function scheduleFillFromFix(delay = 0) {
  clearTimeout(fixTimer);
  fixTimer = setTimeout(() => { fillFromFix().catch(() => {}); }, delay);
}

// Orders, cart checkout and nursing visits share one address input and one pin.
async function fillFromFix() {
  const point = state.pendingLocation;
  if (!point || !isValidPoint(point.lat, point.lng)) return;
  const seq = ++fixSeq;
  const fix = await resolveFix(point);
  if (seq !== fixSeq || state.pendingLocation !== point && (state.pendingLocation?.lat !== point.lat || state.pendingLocation?.lng !== point.lng)) return;
  const input = root.querySelector('input[name="address"]');
  const typed = (input ? input.value : state.pendingAddress || "").trim();
  // Only write over an empty field or over an address this feature wrote itself. What he typed stays.
  if (fix.address && (!typed || typed === state.addrAuto)) {
    state.pendingAddress = fix.address; state.addrAuto = fix.address;
    if (input) input.value = fix.address;
    state.addrNote = fixNote(fix);
  } else if (!typed || typed === state.addrAuto) {
    // The old fill belongs to a place he moved away from, so it goes rather than stay as a wrong address.
    if (typed && typed === state.addrAuto) { state.pendingAddress = ""; state.addrAuto = ""; if (input) input.value = ""; }
    state.addrNote = fixNote(fix);
  } else {
    state.addrNote = "";
  }
  if (fix.landmark && !state.geoForm.landmark.trim()) {
    state.geoForm.landmark = fix.landmark;
    const lm = root.querySelector('[data-geo="landmark"]');
    if (lm) lm.value = fix.landmark;
  }
  root.querySelectorAll("[data-addr-note]").forEach((el) => { el.textContent = state.addrNote; el.hidden = !state.addrNote; });
}

// Delivery form: each pin fills its own address, and the drop-off pin also picks the area.
async function fillDeliveryFromFix(key) {
  const point = state.deliveryPins[key];
  if (!point || !isValidPoint(point.lat, point.lng)) return;
  const fix = await resolveFix({ lat: point.lat, lng: point.lng, accuracy: 0 });
  const cur = state.deliveryPins[key];
  if (!cur || cur.lat !== point.lat || cur.lng !== point.lng) return;
  const form = root.querySelector('[data-form="delivery-request"]');
  if (!form) return;
  const auto = state.deliveryAuto;
  const input = form.querySelector(`[name="${key}"]`);
  const typed = (input?.value || "").trim();
  let note = "";
  if (fix.address && input && (!typed || typed === auto[key])) {
    input.value = fix.address; auto[key] = fix.address;
    note = fixNote(fix);
  } else if (!typed || typed === auto[key]) {
    if (typed && input) { input.value = ""; auto[key] = ""; }
    note = fixNote(fix);
  }
  auto.note[key] = note;
  if (key === "dropoff") {
    const select = form.querySelector('select[name="area"]');
    if (select && fix.areaName && (!select.value || select.value === auto.area) && [...select.options].some((o) => o.value === fix.areaName)) {
      select.value = fix.areaName; auto.area = fix.areaName;
    }
  }
  const el = form.querySelector(`[data-addr-note="${key}"]`);
  if (el) { el.textContent = note; el.hidden = !note; }
}

async function captureDeviceLocation() {
  if (!navigator.geolocation) {
    throw new Error("المتصفح لا يدعم تحديد الموقع.");
  }

  const position = await new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      resolve,
      (error) => {
        const messages = {
          1: "لم تسمح بالوصول إلى الموقع. يمكنك كتابة العنوان يدويًا.",
          2: "تعذر تحديد موقعك الحالي. حاول مرة أخرى أو اكتب العنوان.",
          3: "انتهت مهلة تحديد الموقع. حاول مرة أخرى."
        };
        reject(new Error(messages[error.code] || "تعذر تحديد الموقع."));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 120000 }
    );
  });

  const { latitude, longitude, accuracy } = position.coords;
  if (!isValidCoordinates(latitude, longitude)) {
    throw new Error("إحداثيات الموقع التي أرجعها الجهاز غير صالحة.");
  }

  syncGeoForm();
  state.pendingLocation = {
    lat: latitude,
    lng: longitude,
    accuracy: Number.isFinite(accuracy) ? accuracy : 0
  };
  prefillGeoPhone();
  render();
  showToast("تم تحديد موقعك. بنملّي العنوان منه، راجعه وعدّله لو محتاج.", "success");
  scheduleFillFromFix(0);
}

async function submitOrder(form) {
  if (CONFIG.isPublicPreview) {
    throw new Error("إرسال الطلبات الفعلية متوقف في نسخة المعاينة؛ يمكنك تصفح الخدمات واختبار خطوات النموذج فقط.");
  }
  const values = Object.fromEntries(new FormData(form).entries());
  state.pendingAddress = String(values.address ?? "");
  if (!state.pendingService) throw new Error("اختر الخدمة من جديد.");
  if (!isValidAddress(values.address)) {
    throw new Error("أدخل عنوانًا واضحًا لا يقل عن 4 أحرف.");
  }
  if (String(values.notes ?? "").length > 500) {
    throw new Error("الملاحظات يجب ألا تتجاوز 500 حرف.");
  }
  if (values.terms !== "on" || values.privacy !== "on") {
    throw new Error("يجب الموافقة على الشروط وسياسة الخصوصية.");
  }
  syncGeoForm(form);
  const geo = state.geoForm;
  const location = state.pendingService.sector === "clinic" ? null : state.pendingLocation;
  if (state.pendingService.sector === "car") {
    const vehicleError = validateVehicle(geo);
    if (vehicleError) throw new Error(vehicleError);
  }
  if (location) {
    if (!isValidPoint(location.lat, location.lng)) throw new Error("موقع الخريطة غير صالح.");
    if (!geo.consent) throw new Error("وافق على مشاركة موقعك مع مقدم الخدمة أو احذف الموقع المحدد.");
    if (geo.phone && !isValidEgyptPhone(geo.phone)) throw new Error("رقم الموبايل غير صحيح. اكتب 11 رقمًا يبدأ بـ 01.");
  }

  await runWithBusyState(state, async () => {
    render();

    await dataApi.acceptRequiredConsents();
    const result = await dataApi.createServiceOrder(state.pendingService, {
      address: values.address,
      notes: values.notes,
      idempotencyKey: state.pendingOrderIdempotencyKey
    });
    const record = Array.isArray(result) ? result[0] : result;
    trackEvent("order", state.pendingService.sector);
    let geoSaveError = "";
    if (record?.out_order_id) {
      try {
        if (location) {
          await dataApi.saveOrderLocation(record.out_order_id, { lat: location.lat, lng: location.lng, accuracy: location.accuracy || null, landmark: geo.landmark, contactPhone: geo.phone, consent: true });
        }
        if (state.pendingService.sector === "car") {
          await dataApi.saveOrderVehicle(record.out_order_id, { make: geo.make, model: geo.model, plate: geo.plate, color: geo.color, year: geo.year, fault: geo.fault });
        }
      } catch (error) {
        geoSaveError = error.message || "تعذر حفظ الموقع أو بيانات السيارة.";
      }
    }
    state.pendingOrderIdempotencyKey = "";

    state.modal = null;
    localStorage.removeItem(PENDING_ORDER_SERVICE_KEY);
    state.pendingService = null;
    state.pendingLocation = null;
    resetGeoForm();
    state.pendingAddress = ""; state.addrAuto = ""; state.addrNote = "";
    state.pendingOrderIdempotencyKey = "";
    let ordersReloaded = true;
    try {
      state.myOrders = await dataApi.getMyOrders(state.user.id);
      state.locatedOrderIds = await dataApi.getLocatedOrderIds();
    } catch {
      ordersReloaded = false;
      state.myOrders = [];
      state.nursingTimeRetry = null;
      state.trackingOrderId = "";
      state.trackingLoadingId = "";
      state.orderTracking = null;
    }

    state.lastOrderRef = String(record?.out_ref || "");
    state.view = "orders";
    render();

    const ref = record?.out_ref ? `رقم ${record.out_ref}` : "طلبك";
    if (geoSaveError) {
      showToast(`تم استلام ${ref}، لكن لم يُحفظ الموقع أو بيانات السيارة: ${geoSaveError}`, "error");
      return;
    }
    showToast(
      ordersReloaded
        ? `تم استلام ${ref}`
        : `تم استلام ${ref}، لكن تعذر تحديث قائمة الطلبات. افتح طلباتي واضغط تحديث.`,
      ordersReloaded ? "success" : "error"
    );
  });
}

for (const type of ["pointerdown", "touchstart", "mouseover"]) {
  root.addEventListener(type, (event) => {
    const tile = event.target.closest?.('[data-action="sector"]');
    if (!tile) return;
    prefetchCustomerData();
    // Warm the shelf while the finger is still on the tile, so the section opens with its products.
    if (["market", "shop", "food"].includes(tile.dataset.sector) && !Array.isArray(state.products)) {
      ensureProducts().then(renderIfIdle).catch(() => {});
    }
  }, { passive: true });
}

root.addEventListener("click", async (event) => {
  // Tapping a card body counts a product view; the add button does not.
  const card = event.target.closest?.(".product-card");
  if (card && !event.target.closest("[data-action]")) {
    const pid = card.querySelector("[data-product]")?.dataset.product;
    if (pid) { recordProductView(pid); if (state.user?.id) dataApi.recordView("product", pid, visitorKey()); }
  }
  const button = event.target.closest("[data-action]");
  if (!button) return;

  const action = button.dataset.action;
  if (action === "reorder") {
    const result = await reorderBatch(button.dataset.batch || "");
    showToast(result.message, result.ok ? "success" : "error");
    return;
  }
  if (action === "rate-order") {
    const orderId = button.dataset.orderId || "";
    const stars = Number(button.dataset.stars) || 0;
    const order = (state.myOrders || []).find((o) => String(o.id) === String(orderId));
    const key = order ? String(order.cart_id || order.id) : "";
    const batch = (state.myOrders || []).filter((o) => o.sector === "store" && ["delivered", "done"].includes(o.status) && (!key || String(o.cart_id || o.id) === key)).map((o) => o.id);
    const ids = batch.length ? batch : [orderId];
    try {
      await runWithBusyState(state, async () => {
        await dataApi.rateOrders(ids, stars);
        state.myRatings = { ...(state.myRatings || {}), ...Object.fromEntries(ids.map((id) => [String(id), stars])) };
        await loadRatings();
      });
      render();
      showToast("شكرًا، تم تسجيل تقييمك.", "success");
    } catch (error) {
      render();
      showToast(error.message || "تعذر تسجيل التقييم.", "error");
    }
    return;
  }
  if (action === "copy-store-link") {
    const url = button.dataset.url || "";
    try { await navigator.clipboard.writeText(url); showToast("تم نسخ اللينك.", "success"); }
    catch { showToast(url, "info"); }
    return;
  }
  // The brand link points at "./"; without this a tap reloads the whole page (drops the cart and the open section).
  if ((action === "home" || action === "open-cart") && button.tagName === "A") event.preventDefault();
  if (action === "backdrop" && event.target !== button) return;

  try {
    if (action === "page-tab") { state.pageTabs[state.view] = Number(button.dataset.tabIndex) || 0; render(); window.scrollTo({ top: 0 }); return; }
    if (action === "edu-view") { state.edu = { ...state.edu, view: button.dataset.view === "list" ? "list" : "grid" }; render(); return; }
    if (action === "edu-jump") { event.preventDefault(); root.querySelector(button.getAttribute("href"))?.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
    if (action === "home-sectors") { event.preventDefault(); root.querySelector("#sectors")?.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
    if (action === "clinic-spec") { state.clinicSpec = button.dataset.spec || ""; render(); return; }
    if (action === "nursing-providers-retry") { state.nursingProviders = null; state.nursingProvidersError = ""; render(); await loadNursingProviders(); return; }
    if (action === "need-voice-start") { await startNeedVoice(); return; }
    if (action === "need-voice-stop") { await stopNeedVoice(); return; }
    if (action === "ticket-type") { state.ticketType = button.dataset.value || "كشف"; render(); return; }
    if (action === "board-refresh") { loadClinicBoard(state.clinicBoardSlug, state.clinicBoardKey, state.boardDay); return; }
    if (action === "board-next") {
      if (state.boardBusy) return;
      state.boardBusy = true;
      render();
      try {
        const no = await dataApi.callNextClinicTicket({ slug: state.clinicBoardSlug, key: state.clinicBoardKey, day: state.boardDay });
        showToast(no === null || no === undefined ? "مفيش حد مستني." : `اتنده رقم ${no}.`, no === null || no === undefined ? "info" : "success");
      } catch { showToast("مقدرناش ننده. جرّب تاني.", "error"); }
      state.boardBusy = false;
      loadClinicBoard(state.clinicBoardSlug, state.clinicBoardKey, state.boardDay);
      return;
    }
    if (action === "board-done" || action === "board-cancel") {
      const ticket = button.dataset.ticket || "";
      if (!ticket) return;
      try {
        await dataApi.setClinicTicketStatus({ slug: state.clinicBoardSlug, key: state.clinicBoardKey, ticket, status: action === "board-done" ? "done" : "cancelled" });
      } catch { showToast("مقدرناش نعدّل التذكرة. جرّب تاني.", "error"); }
      loadClinicBoard(state.clinicBoardSlug, state.clinicBoardKey, state.boardDay);
      return;
    }
    if (action === "dir-type") { state.dirType = button.dataset.value || ""; render(); return; }
    if (action === "dir-spec") { state.dirSpec = button.dataset.value || ""; render(); return; }
    if (action === "dir-area") { state.dirArea = button.dataset.value || ""; render(); return; }
    if (action === "dir-open") {
      const slug = button.dataset.slug || "";
      if (!slug) return;
      applyRoute({ view: "clinicDir", clinicDir: slug });
      syncUrl();
      window.scrollTo({ top: 0, behavior: "auto" });
      return;
    }
    if (action === "cal-day") {
      state.clinicDay = button.dataset.day || state.clinicDay;
      state.pickedSlot = "";
      await loadClinicSlots();
      render();
      return;
    }
    if (action === "cal-prev" || action === "cal-next") {
      const today = cairoDay(0);
      const month = /^\d{4}-\d{2}$/.test(state.calMonth) ? state.calMonth : today.slice(0, 7);
      const [y, m] = month.split("-").map(Number);
      const next = new Date(Date.UTC(y, m - 1 + (action === "cal-next" ? 1 : -1), 1));
      const label = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
      if (label < today.slice(0, 7)) return;
      state.calMonth = label;
      render();
      return;
    }
    if (action === "slot-hour") {
      const hour = Number(button.dataset.hour);
      state.openHour = state.openHour === hour ? -1 : hour;
      render();
      return;
    }
    if (action === "pat-cancel-ask") {
      state.cancelAskId = button.dataset.orderId || "";
      render();
      return;
    }
    if (action === "pat-cancel-no") {
      state.cancelAskId = "";
      render();
      return;
    }
    if (action === "pat-cancel-yes") {
      const orderId = button.dataset.orderId || "";
      if (!orderId) throw new Error("الموعد مش محدد.");
      await runWithBusyState(state, async () => {
        await dataApi.clinicPatientCancelAppointment(orderId, "مش هقدر أجي");
        selfActionedRefs.add(String(orderId));
        state.cancelAskId = "";
        state.orderTracking = await loadOrderTracking(orderId);
        showToast("الميعاد رجع للعيادة، وبلغناها.", "success");
      });
      render();
      return;
    }
    if (action === "pat-arrive") {
      const orderId = button.dataset.orderId || "";
      if (!orderId) throw new Error("الزيارة مش محددة.");
      await runWithBusyState(state, async () => {
        await dataApi.clinicPatientArrive(orderId);
        state.orderTracking = await loadOrderTracking(orderId);
        showToast("سجلنا وصولك — السكرتيرة شايفاك.", "success");
      });
      render();
      return;
    }
    if (action === "retry-doctor-page") {
      state.doctorRetried = false;
      state.doctorTries = 0;
      state.doctorTriesFor = "";
      applyRoute({ view: "doctor", doctor: state.doctorSlug });
      render();
      return;
    }
    if (action === "q-call") {
      await runWithBusyState(state, async () => {
        const called = await dataApi.clinicStaffCallNext();
        await loadClinicQueue();
        const name = Array.isArray(called) ? called[0]?.patient_name : called?.patient_name;
        showToast(name ? `بينادي: ${name}` : "بينادي اللي عليه الدور.", "success");
      });
      render();
      return;
    }
    if (action === "q-arrive") {
      const orderId = button.dataset.orderId || "";
      if (!orderId) throw new Error("الزيارة مش محددة.");
      await runWithBusyState(state, async () => {
        await dataApi.clinicStaffArrive(orderId);
        await loadClinicQueue();
      });
      render();
      return;
    }
    if (action === "q-done") {
      const orderId = button.dataset.orderId || "";
      if (!orderId) throw new Error("الزيارة مش محددة.");
      await runWithBusyState(state, async () => {
        await dataApi.clinicStaffSetStatus(orderId, "done");
        await loadClinicQueue();
      });
      render();
      return;
    }
    if (action === "walkin-open") {
      state.walkinOpen = true;
      render();
      return;
    }
    if (action === "walkin-cancel") {
      state.walkinOpen = false;
      render();
      return;
    }
    if (action === "q-clear-priority") {
      const orderId = button.dataset.orderId || "";
      await runWithBusyState(state, async () => {
        await dataApi.clinicStaffClearPriority(orderId);
        await loadClinicQueue();
      });
      render();
      return;
    }
    if (action === "clear-newborn") {
      const orderId = button.dataset.orderId || "";
      if (!orderId) throw new Error("الزيارة مش محددة.");
      await runWithBusyState(state, async () => {
        await dataApi.clinicSetNewborn(orderId, false);
        await refreshProvider();
        showToast("اتشالت الأولوية.", "success");
      });
      render();
      return;
    }
    if (action === "pick-slot") {
      // No full repaint here: a repaint would wipe the consent boxes the patient just ticked.
      state.pickedSlot = button.dataset.slot || "";
      root.querySelectorAll(".slot").forEach((el) => el.classList.toggle("is-active", el.dataset.slot === state.pickedSlot));
      const slotField = root.querySelector('form[data-form="clinic-book"] input[name="slot"]');
      if (slotField) { slotField.value = state.pickedSlot; slotField.dispatchEvent(new Event("change", { bubbles: true })); }
      return;
    }
    if (action === "clinic-choose") { state.clinicDoctorId = button.dataset.doctorId || ""; await loadClinicSlots(); render(); document.getElementById("clinic-form")?.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
    if (action === "provider-filter") { state.providerFilter = button.dataset.filter || ""; state.listLimits = { ...(state.listLimits || {}), providerOrders: ORDERS_PAGE_SIZE }; render(); return; }
    if (typeof action === "string" && action.startsWith("ps-")) {
      try {
        if (action === "ps-open") {
          if (CONFIG.isPublicPreview) throw new Error("الطلب متوقف في نسخة المعاينة.");
          // The product page is public: a visitor who is not signed in can read it and put it in the
          // cart. Sign-in is asked for at checkout, not at the product.
          const product = (state.products || []).find((p) => String(p.id) === String(button.dataset.product));
          if (!product) throw new Error("المنتج مش متاح.");
          state.psheet = { id: product.id, category: button.dataset.category, weightG: Number(product.weight_step_g) || 250, qty: 1, opts: {}, note: "" };
          recordProductView(product.id);
          if (state.user?.id) { try { dataApi.recordView("product", product.id, visitorKey()); } catch { /* a view count is cosmetic */ } }
          render();
          return;
        }
        const sh = state.psheet;
        if (!sh) return;
        const product = (state.products || []).find((p) => String(p.id) === String(sh.id));
        sh.note = root.querySelector("[data-ps-note]")?.value ?? sh.note;
        if (action === "ps-close" || !product) { state.psheet = null; render(); return; }
        if (action === "ps-opt") {
          const g = button.dataset.group, c = button.dataset.choice;
          const def = (product.options || []).find((x) => x.label === g);
          if ((def?.choices || []).some((x) => x.label === c && choiceSoldOut(x))) return;
          if (sh.opts[g] === c) { if (!def?.required) delete sh.opts[g]; } else sh.opts[g] = c;
          const vs = selectedChoiceStock(product, sh.opts);
          if (vs !== null) sh.qty = Math.max(1, Math.min(sh.qty, vs));
        } else if (action === "ps-w") {
          const step = Number(product.weight_step_g) || 250;
          const cap = Math.min(MAX_WEIGHT_G, Math.floor(Number(product.stock) / step) * step);
          sh.weightG = Math.max(step, Math.min(cap, sh.weightG + (Number(button.dataset.delta) < 0 ? -step : step)));
        } else if (action === "ps-q") {
          const vs = selectedChoiceStock(product, sh.opts);
          sh.qty = Math.max(1, Math.min(20, Number(product.stock) || 1, vs === null ? 20 : vs, sh.qty + (Number(button.dataset.delta) < 0 ? -1 : 1)));
        } else if (action === "ps-add") {
          const miss = missingRequired(product, sh.opts);
          if (miss) throw new Error(`اختار ${miss} الأول.`);
          const category = sh.category;
          if (!CART_CATEGORIES.includes(category)) throw new Error("قسم السلة غير صالح.");
          const lines = state.carts[category] || [];
          const fresh = { id: product.id, qty: sh.qty, weightG: isWeightProduct(product) ? sh.weightG : undefined, opts: { ...sh.opts }, note: String(sh.note || "").trim().slice(0, 60) };
          const existing = lines.find((line) => lineKey(line) === lineKey(fresh));
          if (isWeightProduct(product)) {
            const w = (existing?.weightG || 0) + fresh.weightG;
            if (w > MAX_WEIGHT_G) throw new Error("الحد الأقصى 20 كجم للصنف.");
            if (w > Number(product.stock)) throw new Error("الكمية المطلوبة مش متوفرة. المتوفر " + formatWeight(product.stock) + ".");
            fresh.weightG = w; fresh.qty = 1;
          } else {
            const q = (existing?.qty || 0) + fresh.qty;
            if (q > 20) throw new Error("الحد الأقصى 20 من نفس الصنف.");
            if (q > Number(product.stock)) throw new Error("الكمية المطلوبة مش متوفرة. المتوفر " + product.stock + ".");
            const vs = selectedChoiceStock(product, sh.opts);
            if (vs !== null && q > vs) throw new Error("المقاس ده المتوفر منه " + vs + " بس.");
            fresh.qty = q;
          }
          if (!existing && lines.length >= 10) throw new Error("السلة تتسع لـ 10 أصناف.");
          state.carts[category] = existing ? lines.map((line) => (line === existing ? fresh : line)) : [...lines, fresh];
          persistCart(category);
          trackEvent("cart", product.id);
          state.psheet = null;
          const ids = cartLines(category).map((line) => line.merchant).filter((id) => id && !state.merchantNames[id]);
          if (ids.length) state.merchantNames = { ...state.merchantNames, ...(await dataApi.getMerchantNames(ids)) };
          showToast("اتضاف للسلة");
        }
        render();
      } catch (error) { showToast(error.message || "تعذر التعديل.", "error"); }
      return;
    }
    if (action === "menu") { state.menuOpen = !state.menuOpen; render(); return; }
    if (state.menuOpen) state.menuOpen = false;
    if (action === "auth") openAuth("login");
    else if (action === "goto-merchant-products") {
      await refreshProvider();
      setTimeout(() => document.getElementById("merchant-products")?.scrollIntoView({ block: "start" }), 250);
    }
    else if (action === "goto-intake") {
      const tab = Array.from(root.querySelectorAll(".page-tab")).find((b) => b.textContent.includes("شكاوى"));
      tab?.click();
      setTimeout(() => root.querySelector(".intake-panel")?.scrollIntoView({ block: "start" }), 150);
    }
    else if (action === "open-intake") {
      const id = button.dataset.orderId;
      try {
        const v = await dataApi.getVisitIntake(id);
        state.intakeView = { ...(state.intakeView || {}), [id]: v ? { complaint: v.complaint, patient_name: v.patient_name || "", urls: await Promise.all((v.image_paths || []).map((x) => dataApi.getIntakeImageUrl(x).catch(() => null))).then((a) => a.filter(Boolean)) } : null };
      } catch (error) { showToast(error.message || "تعذر فتح الشكوى.", "error"); }
      render();
    }
    else if (action === "get-location") {
      const currentAddress = root.querySelector('input[name="address"]')?.value ?? state.pendingAddress;
      state.pendingAddress = currentAddress;
      await captureDeviceLocation();
    }
    else if (action === "pick-on-map") {
      syncGeoForm();
      state.pendingAddress = root.querySelector('input[name="address"]')?.value ?? state.pendingAddress;
      if (!state.pendingLocation) state.pendingLocation = { lat: DEFAULT_CENTER.lat, lng: DEFAULT_CENTER.lng, accuracy: 0 };
      render();
    }
    else if (action === "geo-open") await loadProviderGeo(button.dataset.orderId);
    else if (action === "provider-contact") await loadCustomerProviderContact(button.dataset.orderId);
    else if (action === "delivery-map") {
      const id = button.dataset.requestId;
      try {
        const row = await dataApi.getDeliveryLocations(id);
        state.deliveryRoutes[id] = row && isValidPoint(row.out_pickup_lat, row.out_pickup_lng)
          ? { pickup: { lat: row.out_pickup_lat, lng: row.out_pickup_lng }, dropoff: { lat: row.out_dropoff_lat, lng: row.out_dropoff_lng } }
          : { none: true };
      } catch (error) {
        state.deliveryRoutes[id] = { error: error.message || "تعذر تحميل الخريطة." };
      }
      render();
    }
    else if (action === "clinic-use-gps") {
      if (!navigator.geolocation) throw new Error("المتصفح لا يدعم تحديد الموقع. حرّك الدبوس على الخريطة.");
      const pos = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, () => reject(new Error("تعذر تحديد موقعك. اسمح بالوصول للموقع أو حرّك الدبوس يدويًا.")), { enableHighAccuracy: true, timeout: 12000 }));
      state.clinicDraft = { ...state.clinicDraft, lat: pos.coords.latitude, lng: pos.coords.longitude };
      render();
    }
    else if (action === "clinic-save-location") {
      const draft = state.clinicDraft;
      const address = (root.querySelector("[data-clinic-address]")?.value ?? "").trim();
      if (!draft || !isValidPoint(draft.lat, draft.lng)) throw new Error("حدد موقع العيادة على الخريطة أولًا.");
      if (address.length < 4) throw new Error("اكتب عنوان العيادة (4 أحرف على الأقل).");
      await dataApi.setClinicLocation({ lat: draft.lat, lng: draft.lng, address });
      state.clinicDraft = { ...draft, address, saved: true };
      if (state.providerRecord?.id) state.clinicLocations[state.providerRecord.id] = { provider_id: state.providerRecord.id, lat: draft.lat, lng: draft.lng, address };
      showToast("تم حفظ موقع العيادة.", "success");
      render();
    }
    else if (action === "open-custom-request") {
      state.modal = "custom-request";
      render();
    }
    else if (action === "rx-open") {
      const orderId = root.querySelector('[data-action="rx-open"]')?.dataset.orderId || "";
      if (!orderId) throw new Error("الزيارة مش محددة.");
      resetRxDraft();
      rxDraft.orderId = orderId;
      rxDraft.loading = true;
      state.modal = "rx";
      render();
      try {
        const [drugs, presets, existing] = await Promise.all([
          dataApi.doctorDrugsList(), dataApi.doctorPresetsList(), dataApi.doctorPrescriptionOf(orderId)
        ]);
        rxDraft.drugs = Array.isArray(drugs) ? drugs : [];
        rxDraft.presets = Array.isArray(presets) ? presets : [];
        rxDraft.existing = existing || null;
        if (existing && Array.isArray(existing.items)) {
          rxDraft.lines = existing.items.map((l) => ({ name: String(l.name || ""), dose: String(l.dose || ""), duration: String(l.duration || "") }));
        }
      } catch (err) {
        rxDraft.error = err?.message || "مش قادر أجيب قايمة الأدوية.";
      }
      rxDraft.loading = false;
      render();
    }
    else if (action === "rx-close") {
      resetRxDraft();
      state.modal = null;
      render();
    }
    else if (action === "rx-pick-drug") {
      const el = root.querySelector('[data-action="rx-pick-drug"]');
      const added = addRxLine({ name: el?.dataset.name, dose: el?.dataset.dose, duration: el?.dataset.duration });
      if (!added) showToast("الدوا ده في الروشتة خلاص.", "info");
      render();
    }
    else if (action === "rx-add-new") {
      // A plain button, not a form submit: the generic submit path re-renders the page and the sheet
      // would close under the doctor's hands while he is still typing the visit.
      const val = (key) => String(root.querySelector(`[data-rx-field="${key}"]`)?.value || "").trim();
      const name = val("name");
      if (name.length < 2) throw new Error("اكتب اسم الدوا.");
      const added = addRxLine({ name, dose: val("dose"), duration: val("duration") });
      if (!added) throw new Error("الدوا ده في الروشتة خلاص.");
      render();
    }
    else if (action === "rx-remove-line") {
      const index = Number(root.querySelector('[data-action="rx-remove-line"]')?.dataset.index);
      if (Number.isInteger(index)) removeRxLine(index);
      render();
    }
    else if (action === "rx-use-preset") {
      const id = root.querySelector('[data-action="rx-use-preset"]')?.dataset.preset || "";
      const preset = (rxDraft.presets || []).find((p) => String(p.id) === id);
      const added = preset ? addPresetLines(preset.items) : 0;
      showToast(added ? "اتضافت " + added + " سطور." : "كل سطور التركيبة موجودة خلاص.", added ? "success" : "info");
      render();
    }
    else if (action === "rx-save") {
      const orderId = rxDraft.orderId;
      if (!orderId || !rxDraft.lines.length) throw new Error("الروشتة فاضية.");
      await runWithBusyState(state, async () => {
        const id = await dataApi.doctorPrescriptionSave(orderId, rxDraft.lines);
        const data = await dataApi.prescriptionGet(id);
        const contact = await dataApi.getProviderContact(state.user?.id).catch(() => null);
        resetRxDraft();
        state.modal = null;
        render();
        openRxSheet(withClinicContact(data, contact));
        showToast("الروشتة اتحفظت.", "success");
      });
    }
    else if (action === "rx-open-patient") {
      const id = root.querySelector('[data-action="rx-open-patient"]')?.dataset.rx || "";
      if (!id) throw new Error("الروشتة مش محددة.");
      const data = await dataApi.prescriptionGet(id);
      const contact = await dataApi.getProviderContact(state.user?.id).catch(() => null);
      openRxSheet(withClinicContact(data, contact));
    }
    else if (action === "rx-print-close") {
      closeRxSheet();
    }
    else if (action === "record-custom-voice") {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        showToast("المتصفح ده مش بيسجل صوت. ارفع ملف صوت من الخانة اللي تحت.", "error");
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks = [];
      recorder.ondataavailable = (event) => { if (event.data && event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        try { stream.getTracks().forEach((track) => track.stop()); } catch { /* already stopped */ }
        customDraft.audioBlob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        customDraft.audioSeconds = Math.max(1, Math.round((Date.now() - customDraft.startedAt) / 1000));
        customDraft.recording = false;
        render();
      };
      customDraft.recorder = recorder;
      customDraft.recording = true;
      customDraft.startedAt = Date.now();
      recorder.start();
      render();
    }
    else if (action === "stop-custom-voice") {
      try { customDraft.recorder?.stop(); } catch { customDraft.recording = false; render(); }
    }
    else if (action === "custom-accept" || action === "custom-decline") {
      const id = root.querySelector(`[data-action="${action}"]`)?.dataset.requestId || "";
      if (!id) throw new Error("الطلب مش محدد.");
      await runWithBusyState(state, async () => {
        if (action === "custom-accept") {
          const addr = root.querySelector('input[name="custom-address"]')?.value || "";
          await dataApi.customRequestAccept(id, addr);
        }
        else await dataApi.customRequestDecline(id);
        state.customRequests = await dataApi.customRequestMine();
        render();
        showToast(action === "custom-accept" ? "سجلنا موافقتك، هنبدأ التنفيذ." : "سجلنا إنك مش موافق. لو ده غلط كلمنا.", "success");
      });
    }
    else if (action === "custom-cancel-mine") {
      const id = root.querySelector('[data-action="custom-cancel-mine"]')?.dataset.requestId || "";
      if (!id) throw new Error("الطلب مش محدد.");
      await runWithBusyState(state, async () => {
        await dataApi.customRequestCancelMine(id);
        state.customRequests = await dataApi.customRequestMine();
        render();
        showToast("اتلغى الطلب. لو محتاج حاجة تانية ابعت طلب جديد.", "success");
      });
    }
    else if (action === "custom-confirm") {
      const id = root.querySelector('[data-action="custom-confirm"]')?.dataset.requestId || "";
      if (!id) throw new Error("الطلب مش محدد.");
      await dataApi.customRequestConfirm(id);
      state.customQueue = await dataApi.customRequestQueue();
      render();
      showToast("تم تأكيد الطلب.", "success");
    }
    else if (action === "custom-voice") {
      const button = root.querySelector('[data-action="custom-voice"]');
      const path = button?.dataset.path || "";
      const id = button?.dataset.requestId || "";
      if (!path) return;
      const url = await dataApi.customFileUrl(path);
      const player = root.querySelector('audio[data-voice-id="' + id + '"]');
      if (player) { player.src = url; player.play().catch(() => {}); }
    }
    else if (action === "custom-photo") {
      const path = root.querySelector('[data-action="custom-photo"]')?.dataset.path || "";
      if (!path) return;
      const url = await dataApi.customFileUrl(path);
      window.open(url, "_blank", "noopener");
    }
    else if (action === "link-telegram") {
      state.telegramLinkStale = false;
      const code = String(await dataApi.telegramLinkCode() || "").replace(/^"|"$/g, "").trim();
      if (!code) throw new Error("تعذر إنشاء رابط الربط. جرّب تاني.");
      state.telegramLink = "https://t.me/WASLAA_BOT?start=" + encodeURIComponent(code);
      render();
      showToast("الرابط جاهز. افتحه من موبايلك واضغط «ابدأ» في تليجرام.", "success");
    }
    else if (action === "link-telegram-open") {
      state.telegramLinkStale = false;
      const code = String(await dataApi.telegramLinkCode() || "").replace(/^"|"$/g, "").trim();
      if (!code) throw new Error("تعذر إنشاء رابط الربط. جرّب تاني.");
      state.telegramLink = "https://t.me/WASLAA_BOT?start=" + encodeURIComponent(code);
      render();
      // One tap has to actually leave for Telegram. A popup opened after an await can be blocked,
      // so fall back to opening the bot in this tab; the section keeps the link visible either way.
      const opened = window.open(state.telegramLink, "_blank", "noopener");
      if (!opened) window.location.href = state.telegramLink;
      showToast("افتح تيليجرام واضغط «ابدأ»، والشات هيتربط بحسابك لوحده.", "success");
    }
    else if (action === "unlink-telegram") {
      await dataApi.telegramUnlink();
      state.telegramLinked = false;
      state.telegramLink = "";
      render();
      showToast("تم فصل تيليجرام. مش هيوصلك تنبيه عليه لحد ما تربطه تاني.", "success");
    }
    else if (action === "phone-open") {
      const input = root.querySelector('input[name="provider-phone"]');
      if (input) { input.scrollIntoView({ block: "center" }); input.focus({ preventScroll: true }); return; }
      showToast("افتح قسم «رقم موبايل التواصل» في مساحتك وسجّل الرقم.", "success");
    }
    else if (action === "tg-open") {
      const tab = Array.from(root.querySelectorAll(".page-tabs .page-tab")).find((b) => b.textContent.trim() === "تليجرام");
      if (tab) { tab.click(); return; }
      const sec = root.querySelector(".telegram-section");
      if (sec) sec.scrollIntoView({ block: "start" });
    }
    else if (action === "save-provider-phone") {
      const phone = root.querySelector('input[name="provider-phone"]')?.value ?? "";
      if (!isValidEgyptPhone(phone)) throw new Error("رقم الموبايل غير صحيح. اكتب 11 رقمًا يبدأ بـ 01.");
      await dataApi.setProviderPhone(phone);
      showToast("تم حفظ رقم التواصل.", "success");
    }
    else if (action === "close-modal" || action === "backdrop") {
      closeOverlays();
    } else if (action === "switch-auth") {
      state.authMode = state.authMode === "login" ? "register" : "login";
      render();
    } else if (action === "google-auth") {
      if (CONFIG.isPublicPreview) throw new Error("تسجيل Google متوقف في نسخة المعاينة.");
      await authApi.signInWithGoogle();
    } else if (action === "forgot-password") {
      state.modal = "password-reset";
      render();
      root.querySelector('input[name="email"]')?.focus();
    } else if (action === "account-recovery") {
      state.recoveryRef = "";
      state.modal = "account-recovery";
      render();
      root.querySelector('input[name="identifier"]')?.focus();
    } else if (action === "account-recovery-close") {
      await dataApi.staffAccountRecoveryClose(button.dataset.id);
      try { state.accountRecovery = await dataApi.staffAccountRecoveryOpen(); } catch { state.accountRecovery = []; }
      render();
    } else if (action === "link-google") {
      await authApi.linkGoogle();
    } else if (action === "logout") {
      // Release this device's push subscription while still signed in, so the next account on a shared device can register it (a subscribed endpoint is never taken over by another user).
      if (pushConfigured(CONFIG.pushPublicKey) && pushSupported()) {
        try {
          const registration = await navigator.serviceWorker.ready;
          await disablePush({ registration, unsubscribeRpc: (e) => dataApi.pushUnsubscribe(e) });
        } catch { /* best effort; logout must not fail */ }
      }
      await authApi.signOut();
      state.user = state.profile = state.session = null; state.customerDataAt = 0; state.customerDataPromise = null;
      state.myOrders = [];
      state.nursingTimeRetry = null;
      state.trackingOrderId = "";
      state.trackingLoadingId = "";
      state.orderTracking = null;
      state.operationsOrders = [];
      state.operationsProviders = [];
      state.operationsServices = [];
      state.operationsCoverage = [];
      state.latestInviteCode = "";
      state.doctorFile = null;
      state.roadmapAudit = [];
      state.view = "home";
      render();
      showToast("تم تسجيل الخروج.", "success");
    } else if (action === "roadmap" || action === "reload-roadmap") {
      if (!canSeeRoadmap()) return;
      await refreshRoadmap();
    } else if (action === "preview-guest") {
      enterGuestPreview();
    } else if (action === "exit-preview") {
      exitGuestPreview();
    } else if (action === "toggle-theme") {
      setTheme(isDarkTheme() ? "light" : "dark");
      render();
    } else if (action === "open-notifs") {
      const role = state.profile?.role;
      if (role === "customer") state.view = "orders";
      else if (["doctor", "technician", "teacher", "courier", "merchant"].includes(role)) state.view = "provider";
      else if (["staff", "admin"].includes(role)) state.view = "operations";
      state.menuOpen = false;
      if (role === "customer") await refreshMyOrders(); else render();
      const box = document.getElementById("my-notifications");
      if (box) { box.style.scrollMarginTop = "84px"; box.scrollIntoView({ behavior: "smooth", block: "start" }); }
      else showToast("مفيش تنبيهات جديدة دلوقتي.", "info");
      await markShownNotificationsRead();
    } else if (action === "open-cart" && !state.user?.id) {
      state.view = "orders"; state.menuOpen = false; render(); window.scrollTo({ top: 0 });
    } else if (action === "orders" || action === "open-cart" || action === "reload-orders") {
      // From a section page the nav entry must leave the section and open the cart and orders overview.
      // «طلباتي» is the visitor's cart as well: with no account the hero button and the bottom tab must
      // land on /orders and show the cart they filled, not do nothing. A staff or provider account keeps
      // whatever screen it is on; its own orders live elsewhere.
      if ((action === "orders" || action === "open-cart") && seesCustomerUi()) state.view = "orders";
      if (state.profile?.role === "customer") {
        try { state.customRequests = await dataApi.customRequestMine(); } catch { /* keep the list already on screen */ }
      }
      await refreshMyOrders();
      // refreshMyOrders renders for a customer but returns early for a visitor, so the visitor's new
      // view has to be painted here.
      if (!state.user) render();
      if (action === "open-cart") window.scrollTo({ top: 0 });
    } else if (action === "notif-open") {
      await openNotification(button.dataset.nid, button.dataset.kind, button.dataset.ref, button.dataset.orderId);
    } else if (action === "open-notification-order") {
      const orderId = button.dataset.orderId;
      let card = document.getElementById(`order-${orderId}`);
      if (!card && orderId) {
        // The notification names its order; fetch it by id instead of depending on the loaded list.
        const fetched = await dataApi.getOrder(orderId);
        if (fetched && !(state.myOrders || []).some((o) => o.id === fetched.id)) {
          state.myOrders = [fetched, ...(state.myOrders || [])];
        }
        if (fetched) {
          const need = (state.myOrders || []).findIndex((o) => o.id === orderId) + 1;
          if (need > (state.ordersLimit || ORDERS_PAGE_SIZE)) state.ordersLimit = need;
          render();
          await new Promise((r) => setTimeout(r, 60));
          card = document.getElementById(`order-${orderId}`);
        }
      }
      if (!card) throw new Error("الطلب مش ظاهر في القائمة.");
      card.style.scrollMarginTop = "110px";
      card.scrollIntoView({ behavior: "smooth", block: "start" });
      card.classList.add("notification-target");
      setTimeout(() => card.classList.remove("notification-target"), 2500);
    } else if (action === "open-notification-target") {
      const card = document.getElementById(`${button.dataset.targetType}-${button.dataset.targetId}`);
      if (!card) throw new Error(button.dataset.kind === "session_cancelled" ? "الحصة دي اتلغت ومش ظاهرة في تسجيلاتك." : button.dataset.kind === "course_changed" ? "الدورة دي مش ظاهرة دلوقتي (اتخفت أو اتقفلت)." : "العنصر ده مش متاح دلوقتي (اتلغى أو اتقفل).");
      card.style.scrollMarginTop = "110px";
      card.scrollIntoView({ behavior: "smooth", block: "start" });
      card.classList.add("notification-target");
      setTimeout(() => card.classList.remove("notification-target"), 2500);
    } else if (action === "copy-order-ref") {
      const ref = String(button.dataset.ref || "");
      const text = `طلبك ${ref}\nتابعه من هنا: ${orderTrackLink()}`;
      try {
        await navigator.clipboard.writeText(text);
        showToast("اتنسخ. تقدر تلصقه في أي مكان.", "success");
      } catch {
        showToast(`رقم الطلب: ${ref} — ${orderTrackLink()}`);
      }
    } else if (action === "enable-telegram-alerts") {
      try {
        const token = await dataApi.customerChannelToken();
        const link = `${TELEGRAM_BOT_URL}?start=${encodeURIComponent(String(token || ""))}`;
        window.open(link, "_blank", "noopener");
        showToast("افتح البوت واضغط ابدأ، وهنربط حسابك في ثانية.");
      } catch (e) {
        showToast(String(e?.message || "ما قدرناش نجهز رابط الربط. جرّب تاني."));
      }
    } else if (action === "enable-push") {
      const registration = await navigator.serviceWorker.ready;
      const result = await enablePush({ publicKey: CONFIG.pushPublicKey, registration, requestPermission: () => Notification.requestPermission(), subscribeRpc: (e, k, a) => dataApi.pushSubscribe(e, k, a) });
      showToast(result.ok ? "تم تفعيل التنبيهات على هذا الجهاز." : "ما قدرناش نفعل التنبيهات. جرّب تاني.");
    } else if (action === "disable-push") {
      const registration = await navigator.serviceWorker.ready;
      await disablePush({ registration, unsubscribeRpc: (e) => dataApi.pushUnsubscribe(e) });
      showToast("تم إيقاف التنبيهات على هذا الجهاز.");
    } else if (action === "toggle-sound") {
      const next = !soundEnabled();
      setSoundEnabled(next);
      showToast(next ? "صوت التنبيه شغال." : "صوت التنبيه مقفول.");
      render();
    } else if (action === "toggle-vibration") {
      const next = !vibrationEnabled();
      setVibrationEnabled(next);
      if (next) buzz([40, 60, 40]);
      showToast(next ? "الاهتزاز شغال." : "الاهتزاز مقفول.");
      render();
    } else if (action === "mark-notifications-read") {
      await dataApi.markNotificationsRead();
      state.notifications = await dataApi.getMyNotifications();
      render();
    } else if (action === "home-track") {
      // From the home bar: open the order in طلباتي with its tracking expanded.
      if (!state.user?.id) throw new Error("سجل الدخول لمتابعة الطلب.");
      const orderId = button.dataset.orderId;
      if (!orderId) throw new Error("الطلب غير محدد.");
      state.view = "orders";
      state.trackingOrderId = orderId;
      state.trackingLoadingId = orderId;
      state.orderTracking = null;
      render();
      try {
        state.orderTracking = await loadOrderTracking(orderId);
      } finally {
        state.trackingLoadingId = "";
        render();
      }
      startQueuePolling(orderId);
      const card = document.getElementById(`order-${orderId}`);
      if (card) {
        card.style.scrollMarginTop = "110px";
        card.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    } else if (action === "track-order") {
      if (!state.user?.id) throw new Error("سجل الدخول لمتابعة الطلب.");
      const orderId = button.dataset.orderId;
      if (!orderId) throw new Error("الطلب غير محدد.");
      if (state.trackingOrderId === orderId) {
        state.trackingOrderId = "";
        state.orderTracking = null;
        stopQueuePolling();
        render();
        return;
      }
      state.trackingOrderId = orderId;
      state.trackingLoadingId = orderId;
      state.orderTracking = null;
      render();
      try {
        state.orderTracking = await loadOrderTracking(orderId);
      } finally {
        state.trackingLoadingId = "";
        render();
      }
      startQueuePolling(orderId);
    } else if (action === "respond-quote") {
      if (!state.user?.id) throw new Error("سجل الدخول للرد على عرض السعر.");
      if (CONFIG.isPublicPreview) throw new Error("الرد على عروض الأسعار متوقف في نسخة المعاينة.");
      const accept = button.dataset.decision === "accept";
      const orderId = button.dataset.orderId;
      if (!(await askConfirm(accept ? "هل توافق على السعر المعروض؟ سيتم تأكيد الطلب بهذا السعر." : "هل ترفض السعر؟ سيتم إلغاء الطلب."))) return;
      await runWithBusyState(state, async () => {
        render();
        await dataApi.respondToQuote(orderId, button.dataset.version, accept);
        state.myOrders = await dataApi.getMyOrders(state.user.id);
        state.view = "orders";
        showToast(accept ? "تمت الموافقة وتأكيد الطلب." : "تم رفض السعر وإلغاء الطلب.", "success");
      });
      render();
    } else if (action === "enroll-session") {
      if (!state.user?.id) { showToast("سجّل دخولك عشان تسجل في الحصة.", "info"); openAuth("login"); return; }
      if (!isCustomerLike()) throw new Error("التسجيل متاح لحسابات العملاء فقط.");
      if (!(await askConfirm("تأكيد التسجيل في الحصة؟ بالتسجيل توافق على الشروط وسياسة الخصوصية."))) return;
      await runWithBusyState(state, async () => {
        render();
        await dataApi.acceptRequiredConsents();
        await dataApi.enrollInSession(button.dataset.sessionId);
        state.sessions = await dataApi.getSessions();
        state.enrollments = await dataApi.getMyEnrollments();
        await loadSessionLinks();
        showToast("تم تسجيلك في الحصة.", "success");
      });
      render();
    } else if (action === "enroll-course") {
      if (!state.user?.id) { showToast("سجّل دخولك عشان تسجل في الدورة.", "info"); openAuth("login"); return; }
      if (!isCustomerLike()) throw new Error("التسجيل متاح لحسابات العملاء فقط.");
      if (!(await askConfirm("تأكيد التسجيل في الدورة؟ بالتسجيل توافق على الشروط وسياسة الخصوصية. الدفع للمدرس مباشرة."))) return;
      await runWithBusyState(state, async () => {
        render();
        await dataApi.acceptRequiredConsents();
        await dataApi.enrollInCourse(button.dataset.courseId);
        await loadCourses();
        showToast("تم تسجيلك في الدورة.", "success");
      });
      render();
    } else if (action === "cancel-course-enrollment") {
      if (!(await askConfirm("إلغاء التسجيل في الدورة؟"))) return;
      await runWithBusyState(state, async () => {
        render();
        await dataApi.cancelCourseEnrollment(button.dataset.enrollmentId);
        await loadCourses();
        showToast("تم إلغاء التسجيل.", "success");
      });
      render();
    } else if (action === "toggle-course") {
      await runWithBusyState(state, async () => {
        render();
        await dataApi.teacherSetCourseActive(button.dataset.courseId, button.dataset.active === "yes");
        await loadCourses();
        showToast("تم التحديث.", "success");
      });
      render();
    } else if (action === "store-aisle") {
      const category = button.dataset.category;
      const input = root.querySelector(`[data-store-aisle="${category}"]`);
      if (input) input.value = button.dataset.aisle || "";
      await runStoreSearch(category, true);
    } else if (action === "merchant-group") {
      state.merchantGroup = button.dataset.group || "";
      state.listLimits = { ...(state.listLimits || {}), merchantProducts: ORDERS_PAGE_SIZE };
      render();
    } else if (action === "store-group") {
      const key = button.dataset.category;
      const code = button.dataset.group || "";
      state.storeAll = { ...(state.storeAll || {}), [key]: false };
      state.storeGroup = { ...(state.storeGroup || {}), [key]: code };
      const g = storeGroup(key, code);
      if (g) await runStoreSearch(key, true, { q: "", aisle: g.aisles.join(",") });
      else { state.storeSearch[key] = undefined; state.storeSeller = { ...(state.storeSeller || {}), [key]: "" }; render(); }
      window.scrollTo({ top: 0 });
    } else if (action === "store-all") {
      const key = button.dataset.category;
      state.storeAll = { ...(state.storeAll || {}), [key]: true };
      state.storeGroup = { ...(state.storeGroup || {}), [key]: "" };
      state.storeSearch = { ...(state.storeSearch || {}), [key]: undefined };
      state.storeSeller = { ...(state.storeSeller || {}), [key]: "" };
      render();
      root.querySelector(`.store-panel[data-theme="${key}"]`)?.scrollIntoView({ block: "start" });
    } else if (action === "store-seller") {
      const key = button.dataset.category;
      const seller = button.dataset.seller || "";
      if (button.dataset.open === "1") {
        if (button.dataset.sellerId && state.user?.id) dataApi.recordView("seller", button.dataset.sellerId, visitorKey());
        // Tapping the seller name on a card shows that seller's shelf: the whole sector, every aisle, no group.
        state.storeGroup = { ...(state.storeGroup || {}), [key]: "" };
        const def = STORE_SECTORS[key];
        await runStoreSearch(key, true, { q: "", aisle: def ? sectorAisles(key).join(",") : "", seller });
        const panel = root.querySelector(`.store-panel[data-theme="${key}"]`);
        if (panel) panel.scrollIntoView({ block: "start" });
      } else {
        await runStoreSearch(key, true, { seller });
      }
    } else if (action === "cart-step") {
      try {
        if (CONFIG.isPublicPreview) throw new Error("الطلب متوقف في نسخة المعاينة.");
        if (state.user?.id && !isCustomerLike()) throw new Error("الطلب متاح لحسابات العملاء فقط.");
        const category = button.dataset.category;
        if (!CART_CATEGORIES.includes(category)) throw new Error("قسم السلة غير صالح.");
        const product = (state.products || []).find((p) => String(p.id) === String(button.dataset.product));
        if (!product || (product.category || "market") !== category) throw new Error("المنتج مش متاح.");
        const delta = Number(button.dataset.delta) < 0 ? -1 : 1;
        const lines = state.carts[category] || [];
        const key = button.dataset.key || lineKey({ id: product.id });
        const existing = lines.find((line) => lineKey(line) === key);
        if (!existing && delta > 0) { state.popProduct = String(product.id); setTimeout(() => { state.popProduct = null; }, 700); trackEvent("cart", product.id); }
        let next;
        if (isWeightProduct(product)) {
          if (!existing) throw new Error("اختر الوزن والخيارات الأول.");
          const step = Number(product.weight_step_g) || 250;
          next = (existing.weightG || 0) + delta * step;
          if (next > MAX_WEIGHT_G) throw new Error("الحد الأقصى 20 كجم للصنف.");
          if (next > Number(product.stock)) throw new Error("الكمية المطلوبة مش متوفرة. المتوفر " + formatWeight(product.stock) + ".");
          state.carts[category] = next < step ? lines.filter((line) => line !== existing) : lines.map((line) => (line === existing ? { ...line, weightG: next } : line));
        } else {
          next = (existing?.qty || 0) + delta;
          if (next > 20) throw new Error("الحد الأقصى 20 من نفس الصنف.");
          if (next > Number(product.stock)) throw new Error("الكمية المطلوبة مش متوفرة. المتوفر " + product.stock + ".");
          if (!existing && delta > 0 && lines.length >= 10) throw new Error("السلة تتسع لـ 10 أصناف.");
          state.carts[category] = next <= 0 ? lines.filter((line) => line !== existing) : existing ? lines.map((line) => (line === existing ? { ...line, qty: next } : line)) : [...lines, { id: product.id, qty: next, opts: {}, note: "" }];
        }
        persistCart(category);
        const ids = cartLines(category).map((line) => line.merchant).filter((id) => id && !state.merchantNames[id]);
        if (ids.length) state.merchantNames = { ...state.merchantNames, ...(await dataApi.getMerchantNames(ids)) };
        render();
        if (!existing && next > 0) showToast("اتضاف للسلة");
      } catch (error) { showToast(error.message || "تعذر التعديل.", "error"); }
    } else if (action === "reorder") {
      const order = (state.myOrders || []).find((entry) => String(entry.id) === String(button.dataset.id));
      const product = order ? (state.products || []).find((entry) => String(entry.id) === String(order.product_id)) : null;
      if (!order || !product) throw new Error("الصنف ده مش متاح للطلب دلوقتي.");
      if (isWeightProduct(product)) {
        openSectorPage(product.category === "food" ? "food" : "market");
        showToast("افتح المتجر واختار الوزن من جديد.", "info");
      } else {
        const category = CART_CATEGORIES.includes(product.category) ? product.category : "market";
        const lines = state.carts[category] || [];
        const key = lineKey({ id: product.id });
        const existing = lines.find((line) => lineKey(line) === key);
        const qty = Math.max(1, Number(order.quantity) || 1);
        if (existing) existing.qty = Math.min(99, Number(existing.qty || 0) + qty);
        else lines.push({ id: product.id, qty, merchant: product.merchant_id });
        state.carts[category] = lines;
        persistCart(category);
        showToast("ضفناهم للسلة تاني.", "info");
        openSectorPage(category);
      }
    } else if (action === "assist-open") {
      state.assistant = { open: true, messages: (state.assistant && state.assistant.messages) || [] };
      render();
      setTimeout(() => root.querySelector("#assist-input")?.focus(), 30);
    } else if (action === "assist-support") {
      // The app's own service desk is a view, not a file: support.html never existed.
      state.assistant = { ...(state.assistant || {}), open: false };
      if (state.supportPhone === null) dataApi.getSupportContact().then((v) => { state.supportPhone = v; if (state.view === "support") render(); });
      state.view = "support";
      state.menuOpen = false;
      render();
      window.scrollTo({ top: 0 });
    } else if (action === "assist-close") {
      state.assistant = { ...(state.assistant || {}), open: false };
      render();
    } else if (action === "assist-ask") {
      const term = button.dataset.term || "";
      await runAssistant(term);
    } else if (action === "assist-open") {
      state.assistant = { open: true, messages: (state.assistant && state.assistant.messages) || [] };
      render();
      setTimeout(() => root.querySelector("#assist-input")?.focus(), 30);
    } else if (action === "assist-support") {
      // The app's own service desk is a view, not a file: support.html never existed.
      state.assistant = { ...(state.assistant || {}), open: false };
      if (state.supportPhone === null) dataApi.getSupportContact().then((v) => { state.supportPhone = v; if (state.view === "support") render(); });
      state.view = "support";
      state.menuOpen = false;
      render();
      window.scrollTo({ top: 0 });
    } else if (action === "assist-close") {
      state.assistant = { ...(state.assistant || {}), open: false };
      render();
    } else if (action === "assist-ask") {
      const term = button.dataset.term || "";
      await runAssistant(term);
    } else if (action === "suggest-service") {
      const id = button.dataset.itemId;
      const item = filterOrderableServices(state.services).find((entry) => String(entry.id) === String(id));
      const box = root.querySelector("[data-suggest]");
      if (box) { box.innerHTML = ""; box.hidden = true; }
      if (item) { state.search = ""; openSectorPage(item.sector); }
    } else if (action === "suggest-term") {
      const term = button.dataset.term || "";
      const form = root.querySelector('[data-form="home-search"]');
      const box = root.querySelector("[data-suggest]");
      if (box) { box.innerHTML = ""; box.hidden = true; }
      if (form) {
        const input = form.querySelector('input[name="q"]');
        if (input) input.value = term;
        form.requestSubmit();
      }
    } else if (action === "store-search") {
      await runStoreSearch(button.dataset.category, true);
    } else if (action === "store-more") {
      await runStoreSearch(button.dataset.category, false);
    } else if (action === "import-template") {
      const url = URL.createObjectURL(new Blob([templateCsv()], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a"); a.href = url; a.download = "wasla-products-template.csv"; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } else if (action === "import-cancel") {
      state[importStateKey(button.dataset.scope)] = null;
      render();
    } else if (action === "import-paste-preview") {
      const scope = button.dataset.scope === "staff" ? "staff" : "self";
      const key = importStateKey(scope);
      const text = String(root.querySelector(`[data-import-paste="${scope}"]`)?.value || "");
      if (scope === "staff" && !String(root.querySelector("[data-staff-merchant]")?.value || state.staffImportMerchant || "")) { state[key] = { error: "اختر التاجر الأول.", paste: text }; render(); return; }
      const parsed = rowsFromPaste(text);
      if (parsed.error) { state[key] = { error: parsed.error, paste: text }; render(); return; }
      if (parsed.issues.length) { state[key] = { error: `فيه ${parsed.issues.length} سطر محتاج تصليح. مفيش حاجة اتحفظت.`, pasteIssues: parsed.issues, paste: text }; render(); return; }
      state[key] = { working: true, paste: text };
      render();
      try { await runImportPreview(parsed.rows, false, "لصق", scope, text); } catch (error) { state[key] = { error: error?.message || "تعذرت مراجعة اللصق.", paste: text }; }
      render();
    } else if (action === "import-confirm") {
      const scope = button.dataset.scope === "staff" ? "staff" : "self";
      const imp = state[importStateKey(scope)];
      if (!imp?.chunks || imp.result?.errors) return;
      await runWithBusyState(state, async () => {
        render();
        for (const chunk of imp.chunks) await (scope === "staff" ? dataApi.staffImportProducts(imp.merchant, chunk, true) : dataApi.importProducts(chunk, true));
        state[importStateKey(scope)] = null;
        if (scope === "self") await loadHealthWork();
        showToast("تم استيراد المنتجات.", "success");
      });
      render();
    } else if (action === "toggle-product") {
      await runWithBusyState(state, async () => {
        render();
        await dataApi.updateProduct(button.dataset.productId, { active: button.dataset.active === "yes" });
        await loadHealthWork();
        showToast("تم التحديث.", "success");
      });
      render();
    } else if (action === "request-lab-test") {
      await runWithBusyState(state, async () => {
        render();
        await dataApi.requestLabTest(button.dataset.testId);
        state.labRequests = await dataApi.getMyLabRequests();
        showToast("تم إرسال الطلب.", "success");
      });
      render();
    } else if (action === "cancel-lab-request") {
      await runWithBusyState(state, async () => {
        render();
        await dataApi.cancelLabRequest(button.dataset.requestId);
        state.labRequests = await dataApi.getMyLabRequests();
        showToast("تم إلغاء الطلب.", "success");
      });
      render();
    } else if (action === "lab-sample-done") {
      await runWithBusyState(state, async () => {
        render();
        await dataApi.labMarkSampleDone(button.dataset.requestId);
        state.labRequests = await dataApi.getMyLabRequests();
        showToast("تم التحديث.", "success");
      });
      render();
    } else if (action === "open-patient-file") {
      await runWithBusyState(state, async () => {
        render();
        const data = state.clinic?.clinic
          ? await dataApi.getClinicPatientFile(button.dataset.patientId, state.clinic.clinic)
          : await dataApi.doctorOpenPatientFile(button.dataset.patientId);
        const slot = state.clinic?.clinic ? "clinicFile" : "doctorFile";
        let patientName = "";
        try { patientName = await dataApi.getPatientFileName(button.dataset.patientId); } catch { patientName = ""; }
        if (state.clinic?.clinic) { try { state.clinicFollowups = await dataApi.getClinicFollowups(button.dataset.patientId); } catch { state.clinicFollowups = []; } }
        state[slot] = { patientId: button.dataset.patientId, name: patientName, data, limit: FILE_PAGE_SIZE };
      });
      render();
      const card = document.getElementById("patient-file");
      if (card) { card.style.scrollMarginTop = "110px"; card.scrollIntoView({ behavior: "smooth", block: "start" }); }
    } else if (action === "save-followup") {
      const followPatient = button.dataset.patientId;
      const due = (root.querySelector("[data-followup-date]")?.value || "").trim();
      const note = (root.querySelector("[data-followup-note]")?.value || "").trim();
      if (!due) { showToast("اختار يوم المتابعة.", "error"); return; }
      await runWithBusyState(state, async () => {
        await dataApi.createClinicFollowup(followPatient, due, note);
        state.clinicFollowups = await dataApi.getClinicFollowups(followPatient);
        showToast("المتابعة اتحددت، والمريض وصله تنبيه.", "success");
      });
      render();
    } else if (action === "more-list") {
      const key = button.dataset.listKey;
      state.listLimits = { ...(state.listLimits || {}), [key]: ((state.listLimits || {})[key] || ORDERS_PAGE_SIZE) + ORDERS_PAGE_SIZE };
      render();
    } else if (action === "more-orders") {
      state.ordersLimit = (state.ordersLimit || ORDERS_PAGE_SIZE) + ORDERS_PAGE_SIZE;
      render();
    } else if (action === "more-patient-file") {
      if (state.doctorFile) state.doctorFile.limit = (state.doctorFile.limit || FILE_PAGE_SIZE) + FILE_PAGE_SIZE;
      if (state.clinicFile) state.clinicFile.limit = (state.clinicFile.limit || FILE_PAGE_SIZE) + FILE_PAGE_SIZE;
      render();
    } else if (action === "close-patient-file") {
      state.doctorFile = null;
      state.clinicFile = null;
      render();
    } else if (action === "toggle-lab-test") {
      await runWithBusyState(state, async () => {
        render();
        await dataApi.setLabTestActive(button.dataset.testId, button.dataset.active === "yes");
        await loadHealthWork();
        showToast("تم التحديث.", "success");
      });
      render();
    } else if (action === "open-lab-file") {
      const url = await dataApi.getLabResultFileUrl(button.dataset.path);
      window.open(url, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } else if (action === "open-rx-file") {
      const url = await dataApi.getPrescriptionFileUrl(button.dataset.path);
      window.open(url, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } else if (action === "close-prescription") {
      if (!(await askConfirm("إغلاق الطلب؟ لن تتمكن أي صيدلية من رؤيته بعد ذلك."))) return;
      await runWithBusyState(state, async () => {
        render();
        await dataApi.closePrescription(button.dataset.requestId);
        state.prescriptions = await dataApi.getMyPrescriptions();
        showToast("تم إغلاق الطلب وسحب المشاركة.", "success");
      });
      render();
    } else if (action === "cancel-enrollment") {
      if (!isCustomerLike()) throw new Error("هذه العملية للعملاء فقط.");
      await runWithBusyState(state, async () => {
        render();
        await dataApi.cancelEnrollment(button.dataset.enrollmentId);
        state.enrollments = await dataApi.getMyEnrollments();
        await loadSessionLinks();
        showToast("تم إلغاء التسجيل.", "success");
      });
      render();
    } else if (action === "teacher-cancel-session") {
      if (state.profile?.role !== "teacher") throw new Error("هذه العملية للمدرس فقط.");
      if (!(await askConfirm("إلغاء الحصة سيلغي تسجيل كل الطلاب. متابعة؟"))) return;
      await runWithBusyState(state, async () => {
        render();
        await dataApi.teacherCancelSession(button.dataset.sessionId);
        state.teacherSessions = await dataApi.getSessions(state.providerRecord.id);
        showToast("تم إلغاء الحصة.", "success");
      });
      render();
    } else if (action === "courier-collect") {
      if (state.profile?.role !== "courier") throw new Error("هذه العملية للمندوب فقط.");
      const box = button.closest("[data-cash-box]");
      const collected = button.dataset.collected === "1";
      await runWithBusyState(state, async () => {
        render();
        await dataApi.courierRecordCollection(button.dataset.requestId, collected, box?.querySelector('[name="cash_amount"]')?.value, box?.querySelector('[name="cash_note"]')?.value);
        await loadCash();
        showToast("تم تسجيل التحصيل.", "success");
      });
      render();
    } else if (action === "staff-remit") {
      if (!["admin", "staff"].includes(state.profile?.role)) throw new Error("هذه العملية لفريق وصلة فقط.");
      await runWithBusyState(state, async () => {
        render();
        await dataApi.staffRecordRemittance(button.dataset.courier, button.dataset.amount);
        await loadCash();
        showToast("تم تسجيل التوريد.", "success");
      });
      render();
    } else if (action === "courier-delivery") {
      if (state.profile?.role !== "courier") throw new Error("هذه العملية للمندوب فقط.");
      const to = button.dataset.to;
      if (!["picked_up", "delivered"].includes(to)) throw new Error("الحالة غير مسموحة.");
      await runWithBusyState(state, async () => {
        render();
        await dataApi.courierSetDeliveryStatus(button.dataset.requestId, to);
        state.deliveryQueue = await dataApi.getDeliveryQueue();
        await loadCash();
        showToast("تم تحديث حالة التوصيل.", "success");
      });
      render();
    } else if (action === "schedule-clear") {
      if (state.profile?.role !== "doctor") throw new Error("هذه العملية للطبيب فقط.");
      await runWithBusyState(state, async () => {
        render();
        await dataApi.doctorClearScheduleDay(button.dataset.weekday);
        state.mySchedule = await dataApi.getMySchedule(state.providerRecord.id);
        showToast("تم مسح اليوم.", "success");
      });
      render();
    } else if (action === "customer-cancel-delivery") {
      if (!state.user?.id) throw new Error("سجل الدخول لإلغاء الطلب.");
      if (!(await askConfirm("هل تريد إلغاء طلب التوصيل؟ يمكن الإلغاء قبل التعيين فقط."))) return;
      await runWithBusyState(state, async () => {
        render();
        await dataApi.cancelDelivery(button.dataset.requestId);
        state.deliveries = await dataApi.getMyDeliveries();
        showToast("تم إلغاء طلب التوصيل.", "success");
      });
      render();
    } else if (action === "customer-confirm-delivery") {
      if (!state.user?.id) throw new Error("سجل الدخول لتأكيد الاستلام.");
      await runWithBusyState(state, async () => {
        render();
        await dataApi.confirmDeliveryReceipt(button.dataset.requestId);
        state.deliveries = await dataApi.getMyDeliveries();
        showToast("تم تأكيد الاستلام، شكرًا ليك.", "success");
      });
      render();
    } else if (action === "nursing-time-skip") {
      state.nursingTimeRetry = null;
      render();
    } else if (action === "confirm-receipt") {
      const orderId = button.dataset.orderId;
      if (!orderId) throw new Error("الطلب غير محدد.");
      await runWithBusyState(state, async () => {
        await dataApi.confirmOrderReceipt(orderId);
        state.confirmedOrderIds = await dataApi.getMyConfirmedOrderIds();
        state.loyalty = await dataApi.getMyLoyalty();
        showToast("تم تأكيد الاستلام، شكرًا ليك", "success");
        render();
      });
    } else if (action === "return-dispute") {
      if (!(await askConfirm("هتعترض على رفض التاجر؟ الطلب هيروح لدعم وصلة."))) return;
      await runReturnAction(() => dataApi.disputeReturn(button.dataset.returnId), "اتبعت اعتراضك لدعم وصلة.", `return-dispute:${button.dataset.returnId}`);
    } else if (action === "return-cancel") {
      if (!(await askConfirm("تلغي طلب المرتجع؟"))) return;
      await runReturnAction(() => dataApi.cancelReturn(button.dataset.returnId), "اتلغى طلب المرتجع.", `return-cancel:${button.dataset.returnId}`);
    } else if (action === "return-confirm") {
      const received = button.dataset.received === "yes";
      if (!(await askConfirm(received ? "تأكد إنك استلمت المبلغ كاش. المرتجع هيتقفل لما يتأكد كل اللي مستحق ليك." : "هتبلّغ إنك ما استلمتش المبلغ؟ الطلب هيروح لدعم وصلة."))) return;
      await runReturnAction(() => dataApi.confirmReturnRefund(button.dataset.returnId, received), received ? "تم تأكيد استلام المبلغ." : "اتبلغ دعم وصلة إنك ما استلمتش المبلغ.", `return-confirm:${button.dataset.returnId}`);
    } else if (action === "return-fee-confirm") {
      const received = button.dataset.received === "yes";
      if (!(await askConfirm(received ? "تأكد إنك استلمت رد رسوم التوصيل من وصلة." : "هتبلّغ إنك ما استلمتش رد رسوم التوصيل؟ دعم وصلة هيراجعه."))) return;
      await runReturnAction(() => dataApi.confirmFeeRefund(button.dataset.returnId, received), received ? "تم تأكيد استلام رد رسوم التوصيل." : "اتبلغ دعم وصلة إنك ما استلمتش رد الرسوم.", `return-fee-confirm:${button.dataset.returnId}:${received ? "yes" : "no"}`);
    } else if (action === "return-photos") {
      const box = button.closest(".ret-card")?.querySelector(".ret-photos");
      const paths = String(button.dataset.paths || "").split("|").filter(Boolean);
      if (box && !box.childElementCount) {
        const urls = await Promise.all(paths.map((path) => dataApi.getReturnPhotoUrl(path).catch(() => "")));
        urls.forEach((url) => { if (!url) return; const a = document.createElement("a"); a.href = url; a.target = "_blank"; a.rel = "noopener"; const img = document.createElement("img"); img.src = url; img.alt = "صورة المرتجع"; img.loading = "lazy"; a.appendChild(img); box.appendChild(a); });
        if (!box.childElementCount) showToast("تعذر فتح الصور.", "error");
      }
    } else if (action === "return-other-amount") {
      const note = await askPrompt("اكتب المبلغ أو السبب اللي شايف إنه لسه مستحق (مثلًا رسوم التوصيل). المرتجع هيفضل مفتوح عند دعم وصلة.");
      if (note === null) return;
      await runReturnAction(() => dataApi.flagReturnOtherAmount(button.dataset.returnId, note), "اتبعت للدعم إن فيه مبلغ تاني مستحق، والمرتجع لسه مفتوح.", `return-other-amount:${button.dataset.returnId}`);
    } else if (action === "return-start-review") {
      await runReturnAction(() => dataApi.startReturnReview(button.dataset.returnId), "اتسجلت بداية المراجعة.", `return-start-review:${button.dataset.returnId}`);
    } else if (action === "return-received") {
      if (!(await askConfirm("تأكد إنك استلمت المنتج المرجع."))) return;
      await runReturnAction(() => dataApi.markReturnReceived(button.dataset.returnId), "اتسجل استلام المنتج.", `return-received:${button.dataset.returnId}`);
    } else if (action === "customer-cancel-order") {
      if (!state.user?.id) throw new Error("سجل الدخول لإلغاء الطلب.");
      if (CONFIG.isPublicPreview) throw new Error("إلغاء الطلبات متوقف في نسخة المعاينة.");
      const orderId = button.dataset.orderId;
      if (!orderId) throw new Error("الطلب غير محدد.");
      if (!(await askConfirm("هل تريد إلغاء الطلب؟ يمكن الإلغاء قبل تأكيده فقط."))) return;
      await runWithBusyState(state, async () => {
        render();
        await dataApi.customerCancelOrder(orderId, "إلغاء بطلب العميل من صفحة طلباتي");
        if (state.trackingOrderId === orderId) {
          state.trackingOrderId = "";
          state.orderTracking = null;
        }
        let refreshed = true;
        try {
          state.myOrders = await dataApi.getMyOrders(state.user.id);
        } catch {
          refreshed = false;
        }
        state.view = "orders";
        showToast(
          refreshed
            ? "تم إلغاء الطلب قبل تأكيده."
            : "تم الإلغاء، لكن تعذر تحديث القائمة. اضغط تحديث لعرض الحالة الجديدة.",
          refreshed ? "success" : "error"
        );
      });
      render();
    } else if (action === "operations" || action === "reload-operations") {
      await refreshOperations();
    } else if (action === "run-channel-health") {
      const res = await dataApi.staffRunChannelHealth();
      await refreshOperations();
      showToast(res?.ok ? "القناة سليمة." : "القناة واقعة — التفاصيل في كارت صحة التنبيهات.", res?.ok ? "success" : "error");
    } else if (action === "crm" || action === "reload-crm") {
      await refreshCrm();
    } else if (action === "provider" || action === "reload-provider") {
      await refreshProvider();
    } else if (action === "crm-customer") {
      await openCrmCustomer(button.dataset.customerId);
    } else if (action === "crm-back-customers") {
      state.crmSelectedCustomerId = "";
      state.crmCustomer360 = null;
      render();
    } else if (action === "crm-task-done") {
      if (CONFIG.isPublicPreview) throw new Error("التعديل متوقف في نسخة المعاينة.");
      state.crmSaving = true;
      render();
      try {
        await dataApi.completeCrmTask(button.dataset.taskId);
        await refreshCrm();
        showToast("تم إغلاق المهمة.", "success");
      } finally {
        state.crmSaving = false;
        render();
      }
    } else if (action === "need-audio-play") {
      // The customer who recorded it, and the provider it was assigned to, hear the same private file.
      const path = button.dataset.path || "";
      if (!path) return;
      try {
        const url = await dataApi.getOrderNeedAudioUrl(path);
        const audio = new Audio(url);
        audio.play().catch(() => { window.open(url, "_blank", "noopener"); });
      } catch (error) { showToast(error.message || "تعذر فتح التسجيل.", "error"); }
    } else if (action === "ops-need-audio") {
      // The recording is private: it is read with the staff session and handed to the browser as a blob.
      if (!["staff", "admin"].includes(state.profile?.role)) throw new Error("غير مصرح بالاستماع للتسجيل.");
      const path = button.dataset.path || "";
      if (!path) return;
      try {
        const url = await dataApi.getOrderNeedAudioUrl(path);
        const audio = new Audio(url);
        audio.play().catch(() => { window.open(url, "_blank", "noopener"); });
      } catch (error) { showToast(error.message || "تعذر فتح التسجيل.", "error"); }
    } else if (action === "ops-resolve-change") {
      if (CONFIG.isPublicPreview) throw new Error("التعديل متوقف في نسخة المعاينة.");
      if (!["staff", "admin"].includes(state.profile?.role)) throw new Error("غير مصرح.");
      state.operationsSaving = true;
      render();
      try {
        await dataApi.resolveOrderChange({ requestId: button.dataset.requestId, status: button.dataset.status });
        showToast(button.dataset.status === "applied" ? "تم تسجيل التنفيذ." : "تم تسجيل المراجعة بدون تغيير.", "success");
        await refreshOperations();
      } finally {
        state.operationsSaving = false;
        render();
      }
    } else if (action === "ops-set-status") {
      if (CONFIG.isPublicPreview) throw new Error("التعديل متوقف في نسخة المعاينة.");
      if (!["staff", "admin"].includes(state.profile?.role)) throw new Error("غير مصرح بتغيير حالة الطلب.");
      const orderId = button.dataset.orderId;
      const nextStatus = button.dataset.status;
      const labels = { confirmed:"تأكيد الطلب", in_progress:"بدء التنفيذ", done:"إنهاء الطلب", cancelled:"إلغاء الطلب" };
      if (!(await askConfirm(`هل تريد ${labels[nextStatus] || "تغيير الحالة"}؟`))) return;
      state.operationsSaving = true;
      render();
      try {
        await dataApi.updateOrderStatus(orderId, nextStatus, "تم التحديث من لوحة التشغيل");
        showToast("تم تحديث حالة الطلب.", "success");
        await refreshOperations();
      } finally {
        state.operationsSaving = false;
        render();
      }
    } else if (action === "cart-remove") {
      const category = button.dataset.category;
      if (!CART_CATEGORIES.includes(category)) throw new Error("قسم السلة غير صالح.");
      state.carts[category] = (state.carts[category] || []).filter((line) => lineKey(line) !== (button.dataset.key || lineKey({ id: button.dataset.product })));
      persistCart(category);
      render();
    } else if (action === "cart-clear") {
      const category = button.dataset.category;
      if (!CART_CATEGORIES.includes(category)) throw new Error("قسم السلة غير صالح.");
      state.carts[category] = [];
      persistCart(category);
      render();
    } else if (action === "order-payment-correct") {
      if (CONFIG.isPublicPreview) throw new Error("التسجيل متوقف في نسخة المعاينة.");
      const due = Number(button.dataset.due) || 0;
      const answer = await askPrompt(`كام اتحصل فعلًا من ${due} جنيه؟ اكتب رقم (0 لو مفيش حاجة اتدفعت).`, String(due));
      if (answer === null) return;
      const amount = Number(String(answer).replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 1632).trim());
      if (!Number.isFinite(amount) || amount < 0 || amount > due) { showToast("اكتب رقم من صفر لحد المبلغ المستحق.", "error"); return; }
      const why = amount < due ? (await askPrompt("سبب الفرق (اختياري)", "") || "") : "";
      state.providerSaving = true;
      render();
      try {
        await dataApi.setOrderPayment(button.dataset.orderId, amount, why);
        showToast("اتسجل المبلغ المحصّل.", "success");
        await refreshProvider();
      } finally {
        state.providerSaving = false;
        render();
      }
    } else if (action === "store-respond") {
      if (CONFIG.isPublicPreview) throw new Error("الرد متوقف في نسخة المعاينة.");
      if (state.profile?.role !== "merchant") throw new Error("غير مصرح بالرد على الطلب.");
      const accept = button.dataset.accept === "yes";
      if (!(await askConfirm(accept ? "هل تريد قبول الطلب؟" : "هل تريد رفض الطلب؟ سيعود المخزون تلقائيًا."))) return;
      const picked = Number(state.prepPick?.[button.dataset.orderId]);
      const note = accept && Number.isFinite(picked) && picked > 0 ? `وقت التجهيز: ${picked} دقيقة` : null;
      state.providerSaving = true;
      render();
      try {
        await dataApi.merchantRespondStoreOrder(button.dataset.orderId, accept, note);
        if (state.prepPick) delete state.prepPick[button.dataset.orderId];
        showToast(accept ? "تم قبول الطلب." : "تم رفض الطلب.", "success");
        await refreshProvider();
      } finally {
        state.providerSaving = false;
        render();
      }
    } else if (action === "provider-accept-service" || action === "provider-release-service") {
      if (CONFIG.isPublicPreview) throw new Error("الرد متوقف في نسخة المعاينة.");
      if (!["technician", "merchant"].includes(state.profile?.role)) throw new Error("غير مصرح بالرد على الطلب.");
      const accept = action === "provider-accept-service";
      if (!(await askConfirm(accept ? "هل تقبل الطلب؟" : "هل تعتذر عن الطلب؟ هيتحول لفني تاني على طول."))) return;
      state.providerSaving = true;
      render();
      try {
        if (accept) await dataApi.providerAcceptServiceOrder(button.dataset.orderId);
        else await dataApi.providerReleaseServiceOrder(button.dataset.orderId);
        showToast(accept ? "تم قبول الطلب." : "تم الاعتذار عن الطلب.", "success");
        await refreshProvider();
      } finally {
        state.providerSaving = false;
        render();
      }
    } else if (action === "prep-pick") {
      const orderId = button.dataset.orderId;
      const minutes = Number(button.dataset.minutes);
      if (!orderId || ![10, 20, 30].includes(minutes)) return;
      state.prepPick = { ...(state.prepPick || {}), [orderId]: minutes };
      render();
    } else if (action === "provider-set-status") {
      if (CONFIG.isPublicPreview) throw new Error("تحديث الحالات متوقف في نسخة المعاينة.");
      if (!["doctor", "technician", "teacher", "courier", "merchant"].includes(state.profile?.role)) throw new Error("غير مصرح بتحديث الطلب.");
      const orderId = button.dataset.orderId;
      const nextStatus = button.dataset.status;
      const label = nextStatus === "done" ? "تأكيد إتمام الخدمة" : nextStatus === "confirmed" ? "تأكيد الموعد" : "بدء التنفيذ";
      if (!(await askConfirm("هل تريد " + label + "؟"))) return;
      state.providerSaving = true;
      render();
      try {
        if (button.dataset.kind === "clinic") {
          // One tap ends the visit: with 78 slots a day, asking for «record that nothing extra was done»
          // before «end the visit» doubles the taps. It is recorded for him unless he already said something.
          if (nextStatus === "done") {
            try { await dataApi.doctorRecordVisitOutcome(orderId, null, null, true); } catch { /* already recorded */ }
          }
          await dataApi.doctorSetAppointmentStatus(orderId, nextStatus, "تم تحديث الموعد من مساحة الطبيب");
        } else {
          await dataApi.providerSetOrderStatus(orderId, nextStatus, "تم تحديث الحالة من مساحة مقدم الخدمة");
        }
        showToast("تم تحديث حالة الطلب.", "success");
        await refreshProvider();
      } finally {
        state.providerSaving = false;
        render();
      }
    } else if (action === "doctor-load-procedures") {
      if (state.profile?.role !== "doctor") throw new Error("غير مصرح بعرض إجراءات الحجز.");
      const orderId = button.dataset.orderId;
      state.providerSaving = true;
      render();
      try {
        state.doctorOrderProcedures[orderId] = await dataApi.getOrderProcedures(orderId);
      } finally {
        state.providerSaving = false;
        render();
      }
    } else if (action === "doctor-save-procedures") {
      if (state.profile?.role !== "doctor") throw new Error("غير مصرح بتسجيل إجراءات الزيارة.");
      const orderId = button.dataset.orderId;
      const card = button.closest(".order-card");
      const performed = [];
      const cancelled = [];
      (card ? [...card.querySelectorAll("input[type=radio]:checked")] : []).forEach((r) => {
        const id = r.name.replace(/^p_/, "");
        (r.value === "performed" ? performed : cancelled).push(id);
      });
      if (!performed.length && !cancelled.length) throw new Error("علّم إجراء واحد على الأقل.");
      state.providerSaving = true;
      render();
      try {
        await dataApi.doctorRecordVisitOutcome(orderId, performed, cancelled, false);
        showToast("اتسجلت نتيجة الزيارة.", "success");
        delete state.doctorOrderProcedures[orderId];
        await refreshProvider();
      } finally {
        state.providerSaving = false;
        render();
      }
    } else if (action === "doctor-record-visit-outcome") {
      if (state.profile?.role !== "doctor") throw new Error("غير مصرح بتسجيل إجراءات الزيارة.");
      const orderId = button.dataset.orderId;
      if (!(await askConfirm("تأكيد إن الزيارة دي ما اتعملش فيها أي إجراء إضافي غير الكشف؟ الإقرار ده هيتسجل في سجل الزيارة باسمك."))) return;
      state.providerSaving = true;
      render();
      try {
        await dataApi.doctorRecordVisitOutcome(orderId, null, null, true);
        showToast("اتسجل في سجل الزيارة: لم تُنفّذ إجراءات إضافية.", "success");
        await refreshProvider();
      } finally {
        state.providerSaving = false;
        render();
      }
    } else if (action === "approve-provider") {
      if (CONFIG.isPublicPreview) throw new Error("الاعتماد متوقف في نسخة المعاينة.");
      if (!["staff", "admin"].includes(state.profile?.role)) throw new Error("غير مصرح باعتماد مقدم الخدمة.");
      if (!(await askConfirm("هل راجعت بيانات مقدم الخدمة وتريد اعتماده؟"))) return;
      state.operationsSaving = true;
      render();
      try {
        await dataApi.approveProvider(button.dataset.providerId);
        showToast("تم اعتماد مقدم الخدمة.", "success");
        await refreshOperations();
      } finally {
        state.operationsSaving = false;
        render();
      }
    } else if (action === "join-auth") {
      state.returnTo = "join";
      state.modal = "auth";
      render();
    } else if (action === "provider-space") {
      await refreshProvider();
    } else if (action === "provider-apply") {
      if (!state.user || !isCustomerLike()) throw new Error("تسجيل الانضمام متاح لحسابات العملاء فقط.");
      state.modal = "provider-apply";
      render();
    } else if (action === "provider-invite") {
      if (!state.user || !isCustomerLike()) throw new Error("تسجيل الانضمام متاح لحسابات العملاء فقط.");
      state.modal = "provider-invite";
      render();
    } else if (action === "set-nursing-credential") {
      if (CONFIG.isPublicPreview) throw new Error("الاعتماد متوقف في نسخة المعاينة.");
      if (!["staff", "admin"].includes(state.profile?.role)) throw new Error("غير مصرح باعتماد التمريض.");
      const grant = button.dataset.verified === "yes";
      if (!(await askConfirm(grant ? "هل راجعت ترخيص مقدم الخدمة للتمريض وتريد اعتماده؟" : "سحب اعتماد التمريض؟"))) return;
      await dataApi.setNursingCredential(button.dataset.providerId, grant);
      await refreshOperations();
      showToast(grant ? "تم اعتماد مقدم الخدمة للتمريض." : "تم سحب اعتماد التمريض.", "success");
    } else if (action === "disable-provider-coverage") {
      if (CONFIG.isPublicPreview) throw new Error("إدارة التغطية متوقفة في نسخة المعاينة.");
      if (state.profile?.role !== "admin") throw new Error("إدارة التغطية مخصصة للمؤسس فقط.");
      await dataApi.adminSetProviderServiceCoverage(
        button.dataset.providerId,
        button.dataset.serviceId,
        false
      );
      await Promise.all([refreshOperations(), loadCatalog()]);
      showToast("تم إيقاف التغطية. ستتوقف الخدمة عن استقبال الطلبات إذا لم يوجد بديل.", "success");
    } else if (action === "toggle-lang") {
      setLang(getLang() === "en" ? "ar" : "en");
      render();
      showToast(getLang() === "en" ? "Language: English" : "اللغة: العربية", "success");
    } else if (action === "copy-invite") {
      if (!state.latestInviteCode) throw new Error("لا يوجد كود دعوة لنسخه.");
      await navigator.clipboard.writeText(state.latestInviteCode);
      showToast("تم نسخ كود الدعوة.", "success");
    } else if (action === "home") {
      state.view = "home";
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (action === "nav-sections") {
      state.view = "home";
      render();
      document.getElementById("sectors")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } else if (action === "nav-support") {
      if (state.supportPhone === null) dataApi.getSupportContact().then((v) => { state.supportPhone = v; if (state.view === "support") render(); });
      state.view = "support";
      state.menuOpen = false;
      render();
      window.scrollTo({ top: 0 });
      loadSupportData();
    } else if (action === "support-login") {
      openAuth("login");
    } else if (action === "support-case") {
      const s = supportState();
      const key = String(button.dataset.case || "");
      s.case = s.case === key ? "" : key;
      render();
    } else if (action === "support-compose") {
      const s = supportState();
      s.form.category = String(button.dataset.case || "other");
      s.form.order = String(button.dataset.orderId || "");
      s.sent = null;
      render();
      document.getElementById("support-ticket")?.scrollIntoView({ behavior: "smooth", block: "start" });
      root.querySelector('textarea[name="body"]')?.focus({ preventScroll: true });
    } else if (action === "support-track") {
      const s = supportState();
      const orderId = String(button.dataset.orderId || "");
      if (!orderId) throw new Error("الطلب غير محدد.");
      if (s.tracking[orderId]) { delete s.tracking[orderId]; render(); return; }
      s.tracking[orderId] = { loading: true, data: null };
      render();
      try {
        s.tracking[orderId] = { loading: false, data: await dataApi.getMyOrderTracking(orderId) };
      } catch (error) {
        delete s.tracking[orderId];
        throw error;
      }
      render();
    } else if (action === "support-cancel") {
      if (!state.user?.id) throw new Error("سجل الدخول لإلغاء الطلب.");
      if (CONFIG.isPublicPreview) throw new Error("إلغاء الطلبات متوقف في نسخة المعاينة.");
      const orderId = String(button.dataset.orderId || "");
      if (!orderId) throw new Error("الطلب غير محدد.");
      if (!(await askConfirm("هل تريد إلغاء الطلب؟ يمكن الإلغاء قبل تأكيده فقط."))) return;
      await runWithBusyState(state, async () => {
        render();
        await dataApi.customerCancelOrder(orderId, "إلغاء بطلب العميل من خدمة العملاء");
        let refreshed = true;
        try {
          state.myOrders = await dataApi.getMyOrders(state.user.id);
        } catch { refreshed = false; }
        delete supportState().tracking[orderId];
        showToast(refreshed ? "اتلغى الطلب." : "اتلغى الطلب، حدّث الصفحة عشان تشوف الحالة الجديدة.", refreshed ? "success" : "info");
      });
      render();
    } else if (action === "nav-account") {
      if (state.user?.id) { state.menuOpen = true; render(); } else openAuth("login");
    } else if (action === "request-service") {
      const item = state.services.find((service) => Number(service.id) === Number(button.dataset.itemId));
      if (item && canRequestService(item)) openOrder(item);
    } else if (action === "clinic-info") {
      showToast("حجز العيادات سيتاح بعد اعتماد جداول العمل الحقيقية.", "info");
    } else if (action === "coming-soon") {
      showToast("هذا القطاع لم يكتمل تشغيله بعد.", "info");
    } else if (action === "open-store") {
      const slug = String(button.dataset.slug || "").trim().toLowerCase();
      if (!/^[a-z0-9-]{2,60}$/.test(slug)) throw new Error("المتجر مش متاح.");
      await loadStore(slug);
    } else if (action === "sector" || action === "offer") {
      const code = button.dataset.sector;
      // An advertisement that is not tied to a section has nothing to open; say so instead of
      // walking into the sector view with an empty code.
      if (!SECTORS.some((entry) => entry.code === code)) {
        const offer = state.offers.find((o) => String(o.id) === button.dataset.offerId);
        showToast(stripPictographs(offer?.text || "الإعلان مش مربوط بقسم."), "info");
        return;
      }
      state.activeOffer = action === "offer" ? (state.offers.find((o) => String(o.id) === button.dataset.offerId) || null) : null;
      if (code === "market" || code === "shop") { state.storeGroup = { ...(state.storeGroup || {}), [code]: "" }; state.storeSearch[code] = undefined; }
      const customer = isCustomerLike();
      let plan = sectorEntryPlan({ code, signedIn: Boolean(state.user?.id), isCustomer: customer, present: new Set() });
      if (plan.kind === "services") {
        openSectorPage(code);
      } else if (plan.kind === "login") {
        showToast("سجّل دخولك الأول عشان تشوف المتاح في القطاع ده.", "info");
        openAuth("login");
      } else if (plan.kind === "browse") {
        // Every shelf stays open to a visitor. A cart, a booking and an order still start with an account.
        openSectorPage(code);
        const needsProducts = ["market", "shop", "food", "clinic"].includes(code);
        if (needsProducts && !Array.isArray(state.products)) { state.sectorLoading = true; render(); await ensureProducts(); }
        await ensureGuestSectorData(code);
        if (state.view === "sector" && state.activeSector === code) render();
      } else if (plan.kind === "customer-only") {
        showToast("أقسام الخدمات دي بتظهر لحسابات العملاء.", "info");
      } else {
        // Open from the cache at once. Only a first load (nothing cached yet) shows a skeleton.
        const cached = Boolean(state.customerDataAt);
        state.sectorLoading = !cached;
        state.sectorError = false;
        openSectorPage(code);
        const stale = !cached || Date.now() - state.customerDataAt >= CUSTOMER_DATA_TTL_MS;
        if (stale) {
          try { await loadCustomerData(); } catch (error) { state.sectorError = !cached; showToast(error.message, "error"); } finally { state.sectorLoading = false; }
          if (state.view === "sector" && state.activeSector === code) { if (cached) renderIfIdle(); else render(); }
        }
      }
    } else if (action === "clear-search") {
      state.search = "";
      render();
    } else if (action === "reload") {
      await loadCatalog();
      render();
    } else if (action === "account") {
      showToast(`الدور الحالي: ${state.profile?.role || "غير معروف"}`, "info");
    }
  } catch (error) {
    render();
    showToast(error.message || "حدث خطأ غير متوقع.", "error");
  }
});

root.addEventListener("submit", async (event) => {
  const form = event.target.closest("form[data-form]");
  if (!form) return;
  event.preventDefault();
  // A visitor browses every shelf freely; ordering, booking and requesting a service always start with an account.
  if (["cart-checkout", "clinic-book", "delivery-request", "nursing-request"].includes(form.dataset.form) && !state.user?.id) {
    showToast("سجّل دخولك عشان تكمل الطلب.", "info");
    openAuth("login");
    return;
  }
  // Keep the typed values before anything can re-render, then stop on the wrong field only.
  captureDraft(form);
  if (validateForm(form).length) return;
  let submitted = false;

  try {
    if (form.dataset.form === "home-search") {
      const term = String(new FormData(form).get("q") || "").trim();
      if (!term) return;
      const sector = SECTORS.find((entry) => entry.title.includes(term) || term.includes(entry.title));
      if (sector) {
        openSectorPage(sector.code);
        if (sector.code === "market" || sector.code === "shop") { state.sectorLoading = true; render(); await ensureProducts(); if (state.view === "sector") render(); }
        return;
      }
      // One search box over both product sectors: the market first, then تسوق when
      // the market has nothing, so a household item is never hidden behind a sector.
      state.storeSearch.market = { q: term };
      openSectorPage("market");
      state.sectorLoading = true; render(); await ensureProducts();
      await runStoreSearch("market", true, { q: term });
      const marketIds = (state.storeSearch.market && state.storeSearch.market.ids) || [];
      if (!marketIds.length) {
        // Only leave سوبر ماركت when تسوق really has something for this word. A grocery word used to
        // be dropped on an empty تسوق shelf, which is both the wrong section and a false «مفيش حاجة».
        const shopRows = await dataApi.searchProductsRanked({ category: "shop", q: term, limit: 24 }).then((r) => r.rows).catch(() => []);
        if (shopRows.length) {
          state.storeSearch.shop = { q: term };
          openSectorPage("shop");
          state.sectorLoading = true; render(); await ensureProducts();
          await runStoreSearch("shop", true, { q: term });
        }
      }
      // The search owns the screen now; a stuck loading flag would leave skeletons behind it.
      state.sectorLoading = false;
      render();
      return;
    }
    if (form.dataset.form === "assistant") {
      const text = String(new FormData(form).get("q") || "").trim();
      if (!text) return;
      await runAssistant(text);
      return;
    }
    if (form.dataset.form === "support-ticket") {
      if (!state.user?.id) { showToast("سجّل دخولك عشان تبعت رسالة.", "info"); openAuth("login"); return; }
      const values = new FormData(form);
      const body = String(values.get("body") || "").trim();
      const orderId = String(values.get("order") || "").trim();
      const category = String(values.get("category") || "other").trim() || "other";
      if (body.length < 5) throw new Error("اكتب مشكلتك في كام كلمة على الأقل.");
      if (body.length > 1000) throw new Error("الرسالة طويلة. اختصرها في ١٠٠٠ حرف.");
      const created = await runWithBusyState(state, () => dataApi.createSupportTicket({ body, orderId: orderId || null, category }));
      const s = supportState();
      s.sent = { ref: created.ref };
      s.form = { category: "other", order: "" };
      s.tickets = await dataApi.getMySupportTickets().catch(() => s.tickets);
      render();
      showToast("وصلتنا رسالتك.", "success");
      document.getElementById("support-ticket")?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (form.dataset.form === "auth") { await submitAuth(form); render(); }
    if (form.dataset.form === "delivery-request") {
      if (CONFIG.isPublicPreview) throw new Error("طلبات التوصيل متوقفة في نسخة المعاينة.");
      if (!isCustomerLike()) throw new Error("طلب التوصيل متاح لحسابات العملاء فقط.");
      const values = Object.fromEntries(new FormData(form).entries());
      if (values.terms !== "on" || values.privacy !== "on") throw new Error("يجب الموافقة على الشروط وسياسة الخصوصية.");
      const contactPhone = String(values.contact_phone || "").replace(/[\s-]/g, "");
      if (contactPhone && !/^\+?[0-9]{8,15}$/.test(contactPhone)) throw new Error("رقم التواصل غير صحيح.");
      if (contactPhone && values.share_contact !== "on") throw new Error("وافق على مشاركة الرقم مع المندوب، أو امسح الرقم.");
      await runWithBusyState(state, async () => {
        render();
        await dataApi.acceptRequiredConsents();
        const requestId = await dataApi.placeDeliveryRequest(values.pickup, values.dropoff, values.what, values.area, state.deliveryPins.share && state.deliveryPins.dropoffMoved ? state.deliveryPins.dropoff : null);
        let contactSaved = true;
        if (contactPhone) {
          try { await dataApi.saveDeliveryContact(String(requestId).replace(/"/g, ""), contactPhone, true); } catch { contactSaved = false; }
        }
        let pinsSaved = true;
        if (state.deliveryPins.share && state.deliveryPins.pickup && state.deliveryPins.dropoff) {
          try { await dataApi.saveDeliveryLocations(String(requestId).replace(/"/g, ""), state.deliveryPins.pickup, state.deliveryPins.dropoff, true); } catch { pinsSaved = false; }
        }
        state.deliveryPins = { pickup: null, dropoff: null, share: false };
        state.deliveries = await dataApi.getMyDeliveries();
        showToast(!contactSaved ? "تم استلام طلب التوصيل، لكن تعذر حفظ رقم التواصل." : pinsSaved ? "تم استلام طلب التوصيل." : "تم استلام طلب التوصيل، لكن تعذر حفظ الموقع على الخريطة.", pinsSaved && contactSaved ? "success" : "info");
      });
      render();
    }
    if (form.dataset.form === "clinic-ticket") {
      const data = new FormData(form);
      const slug = String(data.get("slug") || "");
      const name = String(data.get("name") || "").trim();
      const phone = String(data.get("phone") || "").trim();
      if (name.length < 2) throw new Error("اكتب اسمك زي ما تحب يتنده بيه.");
      if (!/^01[0-9]{9}$/.test(phone.replace(/\D/g, ""))) throw new Error("اكتب رقم موبايل مصري صح، مثل 01012345678.");
      await runWithBusyState(state, async () => {
        render();
        const rows = await dataApi.takeClinicTicket({ slug, day: String(data.get("day") || ""), visitType: state.ticketType, name, phone });
        const first = Array.isArray(rows) ? rows[0] : rows;
        if (!first) throw new Error("مقدرناش نطلعلك رقم دلوقتي. جرّب تاني.");
        const view = await dataApi.getClinicTicket(first.ticket_id);
        state.ticket = view || { ticket_no: first.ticket_no, ahead: first.ahead, waiting: first.waiting, day: first.day, visit_type: state.ticketType };
        showToast(`رقمك ${first.ticket_no}.`, "success");
      });
      render();
      return;
    }
    if (form.dataset.form === "clinic-book" && !CONFIG.clinicBookingEnabled) { showToast("حجز العيادات غير متاح دلوقتي.", "error"); return; }
    if (form.dataset.form === "clinic-book") {
      if (CONFIG.isPublicPreview) throw new Error("الحجز متوقف في نسخة المعاينة.");
      if (!isCustomerLike()) throw new Error("الحجز متاح لحسابات العملاء فقط.");
      const values = Object.fromEntries(new FormData(form).entries());
      if (!values.doctor || !values.slot) throw new Error("اختر الطبيب والموعد.");
      if (values.terms !== "on" || values.privacy !== "on") throw new Error("يجب الموافقة على الشروط وسياسة الخصوصية.");
      await runWithBusyState(state, async () => {
        render();
        const files = Array.from(form.querySelector('input[name="intake_images"]')?.files || []);
        const names = form.querySelector("[data-intake-names]");
        if (names) names.textContent = files.length ? `${files.length} صورة` : "";
        const complaint = String(values.complaint || "").trim();
        if (files.length > 3) throw new Error("الحد الأقصى 3 صور.");
        if ((complaint || files.length) && values.intake_consent !== "on") throw new Error("وافق على مشاركة الشكوى والصور مع الدكتور الأول.");
        if (files.length && complaint.length < 3) throw new Error("اكتب الشكوى مع الصور.");
        await dataApi.acceptRequiredConsents();
        const booked = await dataApi.bookClinicSlot(values.doctor, values.slot, "");
        const bookedId = (Array.isArray(booked) ? booked[0] : booked)?.out_order_id;
        if (bookedId && values.newborn === "on") {
          try { await dataApi.clinicSetNewborn(bookedId, true); } catch { /* the visit is booked either way */ }
        }
        const orderId = (Array.isArray(booked) ? booked[0] : booked)?.out_order_id;
        let intakeFailed = false;
        if (orderId && complaint) { try { await dataApi.saveVisitIntake(orderId, complaint, files, true); } catch { intakeFailed = true; } }
        if (intakeFailed) showToast("اتحجز الموعد، لكن تعذر حفظ الشكوى والصور. كلم الدكتور مباشرة.", "info");
        state.myOrders = await dataApi.getMyOrders(state.user.id);
        await loadClinicSlots();
        if (!intakeFailed) showToast("تم حجز الموعد. بانتظار تأكيد الطبيب.", "success");
      });
      render();
    }
    if (form.dataset.form === "teacher-request") {
      if (CONFIG.isPublicPreview) throw new Error("إرسال الطلب متوقف في نسخة المعاينة.");
      const values = Object.fromEntries(new FormData(form).entries());
      const name = String(values.name || "").trim();
      const phone = String(values.phone || "").trim();
      const wants = String(values.wants || "").trim();
      if (name.length < 2) throw new Error("اكتب اسمك.");
      if (!/^01[0-9]{9}$/.test(phone)) throw new Error("اكتب رقم موبايل صحيح زي 01xxxxxxxxx.");
      if (wants.length < 2) throw new Error("اكتب محتاج إيه.");
      await runWithBusyState(state, async () => {
        render();
        const result = await dataApi.requestTeacher({ slug: state.teacherSlug, name, phone, wants });
        const channel = String(result?.channel || "owner");
        const delivered = result?.delivered === true;
        // The page says which way it went. «تم الإرسال» when nobody received it would be a lie, and a
        // visitor never sees the teacher's own number: the team carries the follow-up instead.
        state.teacherRequestSent = channel === "teacher" && delivered
          ? "طلبك وصل للمدرس على تليجرام. هيكلمك على الرقم اللي كتبته."
          : delivered
            ? "طلبك وصل لفريق وصلة. المدرس لسه مش مربوط بتليجرام، فالفريق هيكلمه على رقمه ويوصلك."
            : "طلبك اتسجل عندنا. التنبيه ما وصلش للمدرس دلوقتي، وفريق وصلة بيتابعه معاه ويوصلك على رقمك.";
        showToast(delivered ? "وصل طلبك." : "اتسجل الطلب، والتنبيه محتاج متابعة.", delivered ? "success" : "info");
      });
      render();
    }
    if (form.dataset.form === "teacher-profile") {
      if (CONFIG.isPublicPreview) throw new Error("الحفظ متوقف في نسخة المعاينة.");
      const data = new FormData(form);
      await runWithBusyState(state, async () => {
        render();
        await dataApi.teacherSaveProfile({ headline: data.get("headline"), bio: data.get("bio"), subjects: data.get("subjects") });
        await loadCourses();
        showToast("تم حفظ الملف.", "success");
      });
      render();
    }
    if (form.dataset.form === "teacher-course") {
      if (CONFIG.isPublicPreview) throw new Error("الإضافة متوقفة في نسخة المعاينة.");
      const data = new FormData(form);
      await runWithBusyState(state, async () => {
        render();
        await dataApi.teacherCreateCourse({ title: data.get("title"), subject: data.get("subject"), description: data.get("description"), lessons: data.get("lessons"), mode: data.get("mode"), price: data.get("price"), seats: data.get("seats") });
        await loadCourses();
        showToast("تمت إضافة الدورة.", "success");
      });
      render();
    }
    if (form.dataset.form === "doctor-note") {
      if (CONFIG.isPublicPreview) throw new Error("الإضافة متوقفة في نسخة المعاينة.");
      const data = new FormData(form);
      await runWithBusyState(state, async () => {
        render();
        await dataApi.doctorAddNote({ orderId: data.get("order"), note: data.get("note") });
        await loadMedicalNotes();
        state.doctorFile = null;
        showToast("تم حفظ الملاحظة. افتح ملف المريض لتشوفها.", "success");
      });
      render();
    }
    if (form.dataset.form === "pharmacy-quote") {
      if (CONFIG.isPublicPreview) throw new Error("الإرسال متوقف في نسخة المعاينة.");
      const data = new FormData(form);
      await runWithBusyState(state, async () => {
        render();
        await dataApi.pharmacyQuote({ requestId: form.dataset.requestId, price: data.get("price"), note: data.get("note"), delivery: data.get("delivery") === "yes", eta: data.get("eta") });
        await loadHealthWork();
        showToast("تم إرسال ردك للعميل.", "success");
      });
      render();
    }
    if (form.dataset.form === "merchant-delivery-fee") {
      if (CONFIG.isPublicPreview) throw new Error("التعديل متوقف في نسخة المعاينة.");
      const data = new FormData(form);
      await runWithBusyState(state, async () => {
        render();
        await dataApi.setMerchantDeliveryFee(data.get("fee"));
        await loadHealthWork();
        showToast("تم حفظ رسوم التوصيل.", "success");
      });
      render();
    }
    if (form.dataset.form === "merchant-delivery-mode") {
      if (CONFIG.isPublicPreview) throw new Error("التعديل متوقف في نسخة المعاينة.");
      const data = new FormData(form);
      await runWithBusyState(state, async () => {
        render();
        const mode = String(data.get("mode"));
        await dataApi.setMerchantDeliveryMode(mode);
        state.providerRecord = { ...(state.providerRecord || {}), delivery_mode: mode };
        await loadHealthWork();
        showToast(mode === "wasla" ? "تم الحفظ. طلباتك الجاهزة هتتبعت للمناديب." : "تم الحفظ. إنت اللي هتوصّل طلباتك.", "success");
      });
      render();
    }
    if (form.dataset.form === "product-add") {
      if (CONFIG.isPublicPreview) throw new Error("الإضافة متوقفة في نسخة المعاينة.");
      const data = new FormData(form);
      const photo = form.querySelector('input[name="photo"]')?.files?.[0] || null;
      const providerId = state.providerRecord?.id || "";
      await runWithBusyState(state, async () => {
        render();
        const imageUrl = photo ? await dataApi.uploadProductPhoto(providerId, photo) : "";
        await dataApi.saveProduct({ name: data.get("name"), category: data.get("category") || "market", price: data.get("price"), stock: data.get("stock") || 1, imageUrl });
        await loadHealthWork();
        // One after another: the form comes back empty and in place, so the next item is one tap away.
        showToast("اتضاف مخفي — علّمه «متاح للبيع» لما تخلص.", "success");
      });
      render();
    }
    if (form.dataset.form === "product-edit") {
      if (CONFIG.isPublicPreview) throw new Error("التعديل متوقف في نسخة المعاينة.");
      const data = new FormData(form);
      await runWithBusyState(state, async () => {
        render();
        await dataApi.updateProduct(form.dataset.productId, { name: data.get("name"), price: data.get("price"), category: data.get("category") });
        await loadHealthWork();
        showToast("تم حفظ بيانات المنتج.", "success");
      });
      render();
    }
    if (form.dataset.form === "product-photo") {
      const productId = form.dataset.productId || "";
      const file = form.querySelector('input[name="photo"]')?.files?.[0] || null;
      if (!file) throw new Error("اختار صورة الأول.");
      await runWithBusyState(state, async () => {
        const url = await dataApi.uploadProductPhoto(state.providerRecord?.id || "", file);
        await dataApi.updateProduct(Number(productId), { image_url: url });
        await loadHealthWork();
        showToast("الصورة اتغيرت.", "success");
      });
      render();
      return;
    }
    if (form.dataset.form === "product-keywords") {
      if (CONFIG.isPublicPreview) throw new Error("التعديل متوقف في نسخة المعاينة.");
      const data = new FormData(form);
      // Commas in either script separate the words; empty pieces are dropped.
      const words = String(data.get("keywords") || "")
        .split(/[،,\n]/)
        .map((word) => word.trim())
        .filter(Boolean)
        .slice(0, 12);
      await runWithBusyState(state, async () => {
        render();
        await dataApi.updateProduct(form.dataset.productId, { keywords: words });
        await loadHealthWork();
        showToast("تم حفظ كلمات البحث.", "success");
      });
      render();
    }
    if (form.dataset.form === "order-change-request") {
      if (CONFIG.isPublicPreview) throw new Error("الطلب متوقف في نسخة المعاينة.");
      const data = new FormData(form);
      await runWithBusyState(state, async () => {
        render();
        await dataApi.requestOrderChange({ orderId: form.dataset.orderId, kind: data.get("kind"), note: data.get("note") });
        state.changeRequests = await dataApi.getMyChangeRequests();
        showToast("تم إرسال طلبك. فريق وصلة هيراجعه ويتواصل معاك. الطلب لسه زي ما هو.", "success");
      });
      render();
    }
    if (form.dataset.form === "nursing-time-retry") {
      if (CONFIG.isPublicPreview) throw new Error("الطلب متوقف في نسخة المعاينة.");
      const pending = state.nursingTimeRetry;
      if (!pending) return;
      const data = new FormData(form);
      await runWithBusyState(state, async () => {
        render();
        await dataApi.setNursingPreferredTime({ orderId: pending.orderId, value: data.get("preferred_at") });
        state.nursingTimeRetry = null;
        state.myOrders = await dataApi.getMyOrders(state.user?.id);
        showToast("تم حفظ الموعد المقترح. هيتأكد من فريق وصلة.", "success");
      });
      render();
    }
    if (form.dataset.form === "nursing-request") {
      if (CONFIG.isPublicPreview) throw new Error("الطلب متوقف في نسخة المعاينة.");
      if (state.pendingLocation && !state.geoForm.consent) throw new Error("وافق على مشاركة موقعك مع الممرض أو احذف الموقع المحدد.");
      const data = new FormData(form);
      await runWithBusyState(state, async () => {
        render();
        const needText = String(data.get("need") || "").trim();
        const needAudio = String(state.needVoice?.audioPath || "");
        const itemId = Number(data.get("item"));
        const item = (state.nursingItems || []).find((i) => Number(i.id) === itemId);
        const needsPrice = item && ((item.price_min_egp !== null && item.price_min_egp !== undefined) || (item.price_max_egp !== null && item.price_max_egp !== undefined) || item.price_after_quote);
        if (needsPrice && !needText && !needAudio) throw new Error("اكتب احتياجك أو سجّله بصوت قبل ما تبعت الطلب، عشان العيادة تحدد السعر.");
        const sent = await dataApi.requestNursingVisit({ itemId: data.get("item"), address: data.get("address"), notes: data.get("notes"), consent: data.get("consent") === "yes", terms: data.get("terms") === "yes", preferredAt: data.get("preferred_at") || null, needText, needAudioPath: needAudio, needVoiceOnly: Boolean(state.needVoice?.voiceOnly) });
        let nurseGeoFailed = false;
        const nLoc = state.pendingLocation;
        if (nLoc && sent?.out_order_id) {
          if (!state.geoForm.consent) nurseGeoFailed = true;
          else { try { await dataApi.saveOrderLocation(sent.out_order_id, { lat: nLoc.lat, lng: nLoc.lng, accuracy: nLoc.accuracy || null, landmark: state.geoForm.landmark, contactPhone: state.geoForm.phone, consent: true }); } catch { nurseGeoFailed = true; } }
        }
        state.pendingLocation = null; state.pendingAddress = ""; state.addrAuto = ""; state.addrNote = ""; state.geoForm = { ...state.geoForm, landmark: "", consent: false };
        state.needText = ""; state.needVoice = null;
        if (nurseGeoFailed) showToast("اتبعت الطلب، لكن الموقع ما اتحفظش. اكتب العنوان للممرض لو سألك.", "info");
        state.myOrders = await dataApi.getMyOrders(state.user?.id);
        if (sent && sent.preferredTimeSaved === false) {
          state.nursingTimeRetry = { orderId: sent.out_order_id, ref: sent.out_ref };
          showToast("تم إرسال طلب التمريض لكن الموعد المقترح ما اتحفظش. متبعتش الطلب تاني، فريق وصلة هيتواصل معاك لتحديد الموعد.", "error");
        } else {
          showToast("تم إرسال طلب التمريض. هيتم تعيين ممرض معتمد وتأكيد الموعد معاك.", "success");
        }
      });
      render();
    }
    if (form.dataset.form === "product-sale") {
      if (CONFIG.isPublicPreview) throw new Error("التعديل متوقف في نسخة المعاينة.");
      const data = new FormData(form);
      const parsed = parseOptionsText(data.get("options"));
      if (parsed.error) throw new Error(parsed.error);
      await runWithBusyState(state, async () => {
        render();
        await dataApi.setProductSaleOptions(form.dataset.productId, { soldBy: data.get("soldBy"), stepG: data.get("stepG"), options: parsed.options });
        if (data.has("aisle")) await dataApi.setProductAisle(form.dataset.productId, data.get("aisle"));
        await loadHealthWork();
        showToast("تم حفظ طريقة البيع.", "success");
      });
      render();
    }
    if (form.dataset.form === "product-stock") {
      if (CONFIG.isPublicPreview) throw new Error("التعديل متوقف في نسخة المعاينة.");
      const data = new FormData(form);
      await runWithBusyState(state, async () => {
        render();
        await dataApi.updateProduct(form.dataset.productId, { stock: form.dataset.weight ? Math.round(Number(data.get("stock")) * 1000) : data.get("stock") });
        await loadHealthWork();
        showToast("تم حفظ المخزون.", "success");
      });
      render();
    }
    if (form.dataset.form === "lab-result") {
      const data = new FormData(form);
      await runWithBusyState(state, async () => {
        render();
        const resultFile = data.get("file");
        if (resultFile && resultFile.size) await dataApi.labPublishResultFile(form.dataset.requestId, resultFile, data.get("result"));
        else await dataApi.labPublishResult(form.dataset.requestId, data.get("result"));
        state.labRequests = await dataApi.getMyLabRequests();
        showToast("تم نشر النتيجة.", "success");
      });
      render();
    }
    if (form.dataset.form === "lab-test") {
      if (CONFIG.isPublicPreview) throw new Error("الإضافة متوقفة في نسخة المعاينة.");
      const data = new FormData(form);
      await runWithBusyState(state, async () => {
        render();
        await dataApi.upsertLabTest({ kind: form.dataset.kind, name: data.get("name"), price: data.get("price") });
        await loadHealthWork();
        showToast("تم حفظ السعر.", "success");
      });
      render();
    }
    if (form.dataset.form === "prescription") {
      if (CONFIG.isPublicPreview) throw new Error("الإرسال متوقف في نسخة المعاينة.");
      const data = new FormData(form);
      const values = { note: data.get("note"), file: data.get("file"), pharmacies: data.getAll("pharmacy"), consent: data.get("consent") === "yes" };
      await runWithBusyState(state, async () => {
        render();
        await dataApi.acceptRequiredConsents();
        await dataApi.submitPrescription(values);
        state.prescriptions = await dataApi.getMyPrescriptions();
        showToast("تم إرسال الطلب للصيدليات التي اخترتها.", "success");
      });
      render();
    }
    if (form.dataset.form === "teacher-session-link") {
      if (CONFIG.isPublicPreview) throw new Error("الحفظ متوقف في نسخة المعاينة.");
      if (state.profile?.role !== "teacher") throw new Error("هذه العملية للمدرس فقط.");
      const url = safeMeetingUrl(new FormData(form).get("url"));
      if (!url) throw new Error("الرابط لازم يبدأ بـ \u2066https://\u2069 وبدون مسافات.");
      await runWithBusyState(state, async () => {
        render();
        await dataApi.teacherSetSessionLink(form.dataset.sessionId, url);
        await loadSessionLinks();
        showToast("تم حفظ رابط الحصة. يراه المسجلون فقط.", "success");
      });
      render();
    }
    if (form.dataset.form === "teacher-session") {
      if (CONFIG.isPublicPreview) throw new Error("الإضافة متوقفة في نسخة المعاينة.");
      if (state.profile?.role !== "teacher") throw new Error("هذه العملية للمدرس فقط.");
      const values = Object.fromEntries(new FormData(form).entries());
      await runWithBusyState(state, async () => {
        render();
        await dataApi.teacherCreateSession({ ...values, minutes: 60 });
        state.teacherSessions = await dataApi.getSessions(state.providerRecord.id);
        showToast("تمت إضافة الحصة.", "success");
      });
      render();
    }
    if (form.dataset.form === "cart-add") {
      if (CONFIG.isPublicPreview) throw new Error("الطلب متوقف في نسخة المعاينة.");
      if (state.user?.id && !isCustomerLike()) throw new Error("الطلب متاح لحسابات العملاء فقط.");
      const category = form.dataset.category;
      if (!CART_CATEGORIES.includes(category)) throw new Error("قسم السلة غير صالح.");
      const values = Object.fromEntries(new FormData(form).entries());
      const product = (state.products || []).find((p) => String(p.id) === String(values.product));
      if (!product) throw new Error("اختر المنتج.");
      if ((product.category || "market") !== category) throw new Error("هذا المنتج ليس من هذا القسم.");
      if (needsSheet(product)) throw new Error("اختر الوزن والخيارات من بطاقة المنتج.");
      const qty = Number(values.qty);
      if (!Number.isInteger(qty) || qty < 1 || qty > 20) throw new Error("الكمية من 1 إلى 20.");
      const lines = state.carts[category] || [];
      const existing = lines.find((line) => String(line.id) === String(product.id));
      const next = (existing?.qty || 0) + qty;
      if (next > 20) throw new Error("الحد الأقصى 20 من نفس الصنف.");
      if (next > Number(product.stock)) throw new Error("الكمية المطلوبة غير متوفرة. المتوفر " + product.stock + ".");
      if (!existing && lines.length >= 10) throw new Error("السلة تتسع لـ 10 أصناف.");
      state.carts[category] = existing ? lines.map((line) => (line === existing ? { ...line, qty: next } : line)) : [...lines, { id: product.id, qty }];
      persistCart(category);
      const ids = cartLines(category).map((line) => line.merchant).filter((id) => id && !state.merchantNames[id]);
      if (ids.length) state.merchantNames = { ...state.merchantNames, ...(await dataApi.getMerchantNames(ids)) };
      render();
      showToast("تمت الإضافة إلى السلة.", "success");
      return;
    }
    if (form.dataset.form === "cart-checkout") {
      if (CONFIG.isPublicPreview) throw new Error("الطلب متوقف في نسخة المعاينة.");
      if (!state.user?.id) { showToast("سجّل دخولك عشان تكمّل الطلب. سلة الطلب محفوظة.", "info"); openAuth("login"); return; }
      if (!isCustomerLike()) throw new Error("الطلب متاح لحسابات العملاء فقط.");
      const values = Object.fromEntries(new FormData(form).entries());
      if (values.terms !== "on") throw new Error("يجب الموافقة على الشروط وسياسة الخصوصية.");
      const category = form.dataset.category;
      if (!CART_CATEGORIES.includes(category)) throw new Error("قسم السلة غير صالح.");
      const lines = (state.carts[category] || []).map((line) => toRpcLine((state.products || []).find((p) => String(p.id) === String(line.id)) || {}, line));
      if (!lines.length) throw new Error("السلة فارغة.");
      const quoteNow = cartQuoteFor(category);
      if (quoteNow.status !== "ready") throw new Error(quoteNow.status === "error" ? (quoteNow.message || "مش قادرين نحسب السلة دلوقتي. جرّب تحدّث الصفحة.") : "لسه بنحسب السلة، استنى لحظة وجرّب تاني.");
      const addr = String(values.address ?? "").trim();
      if (addr.length < 5 || /^موقعي( الحالي)?$/.test(addr)) throw new Error("اكتب عنوان التسليم بالتفصيل: الشارع ورقم العقار والدور.");
      syncGeoForm(form);
      const geo = state.geoForm;
      const point = state.pendingLocation;
      if (point) {
        if (!isValidPoint(point.lat, point.lng)) throw new Error("موقع الخريطة غير صالح.");
        if (!geo.consent) throw new Error("وافق على مشاركة موقعك مع المندوب أو امسح الموقع المحدد.");
        if (geo.phone && !isValidEgyptPhone(geo.phone)) throw new Error("رقم الموبايل غير صحيح. اكتب 11 رقمًا يبدأ بـ 01.");
      }
      const courierNote = String(values.courier_note ?? "").trim().slice(0, 120);
      const pickupSlot = String(values.pickup_slot ?? "").trim();
      let placed = [];
      await runWithBusyState(state, async () => {
        render();
        await dataApi.acceptRequiredConsents();
        try {
          placed = await dataApi.placeCartOrder(lines, addr, courierNote ? `ملاحظة للمندوب: ${courierNote}` : null, pickupSlot || null);
        } catch (error) {
          // Same customer, same product, same quantity inside two minutes: the order already went through.
          // Send him to his orders with the number of the first one instead of letting him send it twice.
          if (!/طلبك اتبعت خلاص/.test(String(error?.message || ""))) throw error;
          state.carts[category] = [];
          persistCart(category);
          try { state.myOrders = await dataApi.getMyOrders(state.user.id); } catch { /* refreshed on next load */ }
          showToast(String(error.message), "info");
          state.view = "orders"; state.activeSector = null;
          return;
        }
        trackEvent("order", category);
        if (point) {
          let failed = 0;
          for (const row of (Array.isArray(placed) ? placed : [])) {
            try { await dataApi.saveOrderLocation(row.out_order_id, { lat: point.lat, lng: point.lng, accuracy: point.accuracy || null, landmark: geo.landmark, contactPhone: geo.phone, consent: true }); } catch { failed += 1; }
          }
          if (failed) showToast("اتسجل الطلب لكن تعذر حفظ الموقع. المندوب هيعتمد على العنوان المكتوب.", "info");
        }
        state.pendingLocation = null; state.pendingAddress = ""; state.addrAuto = ""; state.addrNote = ""; state.courierNote = ""; state.geoForm = { ...state.geoForm, landmark: "", consent: false };
        state.carts[category] = [];
        persistCart(category);
        if (state.cartQuotes) delete state.cartQuotes[category];
        try { state.myOrders = await dataApi.getMyOrders(state.user.id); } catch { /* refreshed on next load */ }
        try { state.products = await dataApi.getProducts(); } catch { /* keep current list */ }
        const rows = Array.isArray(placed) ? placed : [];
        const firstRef = rows[0]?.out_ref ? String(rows[0].out_ref) : "";
        showToast(rows.length > 1
          ? `تم استلام ${rows.length} طلبات (طلب لكل متجر). الدفع عند الاستلام.`
          : `تم استلام طلبك${firstRef ? ` رقم ${firstRef}` : ""}. الدفع عند الاستلام.`, "success");
        state.view = "orders"; state.activeSector = null;
      });
      render();
      window.scrollTo({ top: 0 });
      return;
    }
    if (form.dataset.form === "store-order") {
      if (CONFIG.isPublicPreview) throw new Error("الطلب متوقف في نسخة المعاينة.");
      if (!isCustomerLike()) throw new Error("الطلب متاح لحسابات العملاء فقط.");
      const values = Object.fromEntries(new FormData(form).entries());
      if (!values.product) throw new Error("اختر المنتج.");
      if (values.terms !== "on" || values.privacy !== "on") throw new Error("يجب الموافقة على الشروط وسياسة الخصوصية.");
      await runWithBusyState(state, async () => {
        render();
        await dataApi.acceptRequiredConsents();
        await dataApi.placeProductOrder(values.product, values.qty, values.address, null);
        state.myOrders = await dataApi.getMyOrders(state.user.id);
        state.products = await dataApi.getProducts();
        showToast("تم استلام طلب المنتج.", "success");
      });
      render();
    }
    if (form.dataset.form === "password-reset") {
      const email = String(new FormData(form).get("email") || "").trim();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("أدخل بريدًا إلكترونيًا صحيحًا.");
      await authApi.requestPasswordReset(email);
      state.modal = null;
      render();
      showToast("إذا كان البريد مسجلًا، ستصلك رسالة تحتوي على رابط الاستعادة.", "success");
    }
    if (form.dataset.form === "account-recovery") {
      const values = Object.fromEntries(new FormData(form).entries());
      const identifier = String(values.identifier || "").trim();
      const note = String(values.note || "").trim();
      if (identifier.length < 5) throw new Error("اكتب الرقم أو البريد اللي سجلت بيه.");
      if (note.length < 5) throw new Error("اكتب في سطر إيه اللي حصل.");
      await runWithBusyState(state, async () => {
        render();
        state.recoveryRef = await dataApi.requestAccountRecovery({ identifier, note });
      });
      render();
    }
    if (form.dataset.form === "password-recovery") {
      const values = Object.fromEntries(new FormData(form).entries());
      const password = String(values.password || "");
      if (password.length < 8) throw new Error("كلمة المرور يجب ألا تقل عن 8 أحرف.");
      if (password !== String(values.confirm_password || "")) throw new Error("تأكيد كلمة المرور غير مطابق.");
      await authApi.updatePassword(password);
      try { await authApi.signOut(); } catch { /* Password change already succeeded; local session is cleared in signOut's finally block. */ }
      state.user = state.profile = state.session = null; state.customerDataAt = 0; state.customerDataPromise = null;
      state.modal = "auth";
      state.authMode = "login";
      render();
      showToast("تم تحديث كلمة المرور. سجل الدخول بكلمتك الجديدة.", "success");
    }
    if (form.dataset.form === "order") await submitOrder(form);
    if (form.dataset.form === "roadmap-milestone") await submitRoadmapMilestone(form);
    if (form.dataset.form === "crm-lead") {
      if (CONFIG.isPublicPreview) throw new Error("الإضافة متوقفة في نسخة المعاينة.");
      const values = Object.fromEntries(new FormData(form).entries());
      if (String(values.full_name || "").trim().length < 2 || !String(values.phone || "").trim()) {
        throw new Error("أدخل اسم العميل ورقم هاتفه.");
      }
      state.crmSaving = true;
      render();
      try {
        await dataApi.createCrmLead(values);
        await refreshCrm();
        showToast("تمت إضافة العميل المحتمل.", "success");
      } finally {
        state.crmSaving = false;
        render();
      }
    }
    if (form.dataset.form === "crm-lead-update") {
      if (CONFIG.isPublicPreview) throw new Error("التعديل متوقف في نسخة المعاينة.");
      const values = Object.fromEntries(new FormData(form).entries());
      state.crmSaving = true;
      render();
      try {
        await dataApi.updateCrmLead(form.dataset.leadId, values.status);
        await refreshCrm();
        showToast("تم تحديث حالة العميل المحتمل.", "success");
      } finally {
        state.crmSaving = false;
        render();
      }
    }
    if (form.dataset.form === "crm-task") {
      if (CONFIG.isPublicPreview) throw new Error("الإضافة متوقفة في نسخة المعاينة.");
      const values = Object.fromEntries(new FormData(form).entries());
      if (!values.customer_id) throw new Error("اختر العميل المرتبط بالمهمة.");
      state.crmSaving = true;
      render();
      try {
        await dataApi.createCrmTask(values);
        await refreshCrm();
        showToast("تم إنشاء المهمة.", "success");
      } finally {
        state.crmSaving = false;
        render();
      }
    }
    if (form.dataset.form === "crm-interaction") {
      if (CONFIG.isPublicPreview) throw new Error("التسجيل متوقف في نسخة المعاينة.");
      const values = Object.fromEntries(new FormData(form).entries());
      values.customer_id = form.dataset.customerId;
      if (!String(values.body || "").trim() && !String(values.subject || "").trim()) {
        throw new Error("أدخل ملخص التواصل أو تفاصيله.");
      }
      state.crmSaving = true;
      render();
      try {
        await dataApi.createCrmInteraction(values);
        state.crmCustomer360 = await dataApi.getCrmCustomer360(values.customer_id);
        await refreshCrm();
        showToast("تم تسجيل التواصل.", "success");
      } finally {
        state.crmSaving = false;
        render();
      }
    }
    if (form.dataset.form === "crm-ticket") {
      if (CONFIG.isPublicPreview) throw new Error("فتح التذاكر متوقف في نسخة المعاينة.");
      const values = Object.fromEntries(new FormData(form).entries());
      if (!values.customer_id || String(values.description || "").trim().length < 5) {
        throw new Error("اختر العميل واكتب وصفًا واضحًا للتذكرة.");
      }
      state.crmSaving = true;
      render();
      try {
        await dataApi.createCrmTicket(values);
        await refreshCrm();
        showToast("تم فتح تذكرة الدعم وتسجيل الحدث.", "success");
      } finally {
        state.crmSaving = false;
        render();
      }
    }
    if (form.dataset.form === "crm-ticket-update") {
      if (CONFIG.isPublicPreview) throw new Error("تحديث التذاكر متوقف في نسخة المعاينة.");
      const values = Object.fromEntries(new FormData(form).entries());
      state.crmSaving = true;
      render();
      try {
        await dataApi.updateCrmTicket(form.dataset.ticketId, values.status, "", "تحديث من لوحة CRM");
        await refreshCrm();
        showToast("تم تحديث التذكرة.", "success");
      } finally {
        state.crmSaving = false;
        render();
      }
    }
    if (form.dataset.form === "provider-apply") {
      if (CONFIG.isPublicPreview) throw new Error("تسجيل مقدمي الخدمة متوقف في نسخة المعاينة.");
      if (!state.user || !isCustomerLike()) throw new Error("سجل الدخول بحساب عميل أولًا.");
      const values = Object.fromEntries(new FormData(form).entries());
      const trade = String(values.trade || "") === "clinic" ? "clinic" : String(values.trade || "") === "teacher" ? "teacher" : String(values.trade || "") === "merchant" ? "merchant" : String(values.trade || "") === "nursing" ? "nursing" : String(values.trade || "") === "car" ? "car" : String(values.trade || "") === "delivery" ? "delivery" : "technician";
      const isClinic = trade === "clinic";
      const isTeacher = trade === "teacher";
      const isMerchant = trade === "merchant";
      const displayName = String(values.display_name || "").trim();
      // A teacher says what he teaches in one of three shapes, and the card shows that line as it was chosen.
      const teacherKind = String(values.teacher_kind || "").trim();
      const teaches = !isTeacher ? "" : teacherKind === "school"
        ? ["دروس مدرسية", String(values.teacher_stage || "").trim(), String(values.teacher_subject || "").trim()].filter(Boolean).join(" · ")
        : teacherKind === "courses"
          ? ["كورسات", String(values.teacher_course || "").trim()].filter(Boolean).join(" · ")
          : teacherKind === "quran"
            ? ["قرآن", String(values.teacher_quran || "").trim()].filter(Boolean).join(" · ")
            : "";
      const nursing = trade === "nursing";
      const car = trade === "car";
      const delivery = trade === "delivery";
      const specialty = String((
        isClinic ? values.clinic_specialty
          : isTeacher ? teaches
            : isMerchant ? values.merchant_category
              : nursing ? `تمريض منزلي · ${String(values.nursing_specialty || "").trim()}`
                : car ? `خدمات السيارات · ${String(values.car_specialty || "").trim()}`
                  : delivery ? "توصيل طلبات ومشاوير"
                    : values.specialty
      ) || "").trim();
      const area = String((
        isClinic ? values.clinic_area
          : isTeacher ? values.teacher_area
            : isMerchant ? values.merchant_area
              : nursing ? values.nursing_area
                : car ? values.car_area
                  : delivery ? values.delivery_area
                    : values.area
      ) || "").trim();
      const tradePrice = nursing ? values.nursing_price : car ? values.car_price : delivery ? values.delivery_price : values.price;
      const teacherPrice = isTeacher ? Math.round(Number(values.teacher_price)) : null;
      if (isTeacher && (!Number.isFinite(teacherPrice) || teacherPrice === null || teacherPrice < 0 || teacherPrice > 100000)) {
        throw new Error("اكتب سعر الحصة.");
      }
      if (isTeacher && teaches.split(" · ").length < 2) {
        throw new Error(teacherKind === "school" ? "اختار المرحلة واكتب المادة." : teacherKind === "courses" ? "اكتب اسم الكورس." : teacherKind === "quran" ? "اختار تحفيظ ولا تجويد." : "اختار بيدرّس إيه الأول.");
      }
      if (displayName.length < 2 || specialty.length < 2 || area.length < 2) {
        throw new Error(isClinic
          ? "أكمل الاسم وتخصص العيادة ومنطقة العيادة."
          : isTeacher ? "أكمل الاسم واللي بتدرّسه ومنطقة التدريس." : isMerchant ? "أكمل الاسم وقسم المحل ومنطقة المحل."
          : nursing || car ? "أكمل الاسم والتخصص ومنطقة التغطية." : delivery ? "أكمل الاسم ومنطقة التغطية." : "أكمل الاسم والتخصص ومنطقة التغطية.");
      }
      // Read the week before the first render: the form element is replaced by render() below.
      const hours = isClinic || isTeacher ? clinicHoursPayload(form) : null;
      if ((isClinic || isTeacher) && !hours.some((day) => !day.closed && day.start && day.end)) {
        throw new Error(isClinic ? "اختار يوم واحد على الأقل العيادة فاتحة فيه." : "اختار يوم واحد على الأقل بتدرّس فيه.");
      }
      state.providerInviteSaving = true;
      render();
      try {
        if (isClinic) {
          await dataApi.applyProviderClinic({ display_name: displayName, specialty, area, hours });
        } else if (isTeacher) {
          await dataApi.applyProviderTeacher({ display_name: displayName, teaches: specialty, area, hours, price: teacherPrice });
        } else if (isMerchant) {
          await dataApi.applyProviderMerchant({ display_name: displayName, specialty, area });
        } else if (nursing || car || delivery) {
          await dataApi.applyProviderTrade({
            kind: delivery ? "courier" : "technician",
            display_name: displayName,
            specialty,
            area,
            price: String(tradePrice || "").trim()
          });
        } else {
          await dataApi.applyProvider({
            display_name: displayName,
            specialty,
            area,
            price: String(values.price || "").trim()
          });
        }
        state.modal = null;
        await loadAccount();
        await refreshProvider();
        showToast(isClinic
          ? "تم استلام طلب عيادتك. الحساب بانتظار اعتماد الإدارة."
          : isTeacher ? "تم استلام طلبك كمدرس. الحساب بانتظار اعتماد الإدارة."
          : isMerchant ? "تم استلام طلب محلّك. الحساب بانتظار اعتماد الإدارة قبل ما يظهر للعملاء."
          : nursing ? "تم استلام طلب التمريض المنزلي. الحساب بانتظار اعتماد الإدارة."
          : car ? "تم استلام طلب خدمات السيارات. الحساب بانتظار اعتماد الإدارة."
          : delivery ? "تم استلام طلب التوصيل. الحساب بانتظار اعتماد الإدارة."
          : "تم استلام طلبك. الحساب بانتظار اعتماد الإدارة.", "success");
      } finally {
        state.providerInviteSaving = false;
        render();
      }
    }
    if (form.dataset.form === "provider-invite") {
      if (CONFIG.isPublicPreview) throw new Error("تفعيل حسابات مقدمي الخدمة متوقف في نسخة المعاينة.");
      if (!state.user || !isCustomerLike()) throw new Error("سجل الدخول بحساب عميل أولًا.");
      const values = Object.fromEntries(new FormData(form).entries());
      if (String(values.code || "").trim().length < 6
        || String(values.display_name || "").trim().length < 2
        || String(values.specialty || "").trim().length < 2
        || String(values.area || "").trim().length < 2) {
        throw new Error("أكمل كود الدعوة والاسم والتخصص ومنطقة التغطية.");
      }
      state.providerInviteSaving = true;
      render();
      try {
        const kind = await dataApi.redeemProviderInvite(values);
        state.modal = null;
        await loadAccount();
        if (["doctor", "technician", "teacher", "courier", "merchant"].includes(kind)) {
          await refreshProvider();
          showToast("تم استلام طلب انضمامك. الحساب ينتظر اعتماد الإدارة.", "success");
        } else {
          render();
          showToast("تم تفعيل الدور المصرح به.", "success");
        }
      } finally {
        state.providerInviteSaving = false;
        render();
      }
    }
    if (form.dataset.form === "save-offer") {
      if (CONFIG.isPublicPreview) throw new Error("إدارة الإعلانات متوقفة في نسخة المعاينة.");
      if (state.profile?.role !== "admin") throw new Error("إدارة الإعلانات مخصصة للمؤسس فقط.");
      const values = Object.fromEntries(new FormData(form).entries());
      state.operationsSaving = true;
      render();
      try {
        await dataApi.adminSaveOffer({ id: form.dataset.offerId, text: values.text, sector: values.sector, active: values.active === "on", sortOrder: values.sort_order });
        await Promise.all([refreshOperations(), loadCatalog()]);
        showToast("تم حفظ الإعلان.", "success");
      } finally {
        state.operationsSaving = false;
        render();
      }
    }
    if (form.dataset.form === "approve-provider-service") {
      if (CONFIG.isPublicPreview) throw new Error("الاعتماد متوقف في نسخة المعاينة.");
      if (state.profile?.role !== "admin") throw new Error("اعتماد مقدم الخدمة بالسعر والتخصص مخصص للمؤسس فقط.");
      const values = Object.fromEntries(new FormData(form).entries());
      const price = Number(values.price);
      if (!values.sector || !values.specialty) throw new Error("اختر القسم ثم التخصص.");
      if (!Number.isInteger(price) || price < 0) throw new Error("اكتب سعرًا صحيحًا بالجنيه.");
      if (!(await askConfirm(`اعتماد ${values.display_name} في ${values.specialty} بسعر ${price} ج.م؟`))) return;
      state.operationsSaving = true;
      render();
      try {
        await dataApi.approveProviderWithService(form.dataset.providerId, { sector: values.sector, specialty: values.specialty, displayName: values.display_name, price });
        delete state.approvalDrafts[form.dataset.providerId];
        await Promise.all([refreshOperations(), loadCatalog()]);
        showToast("تم اعتماد مقدم الخدمة وتفعيل الخدمة بسعرها.", "success");
      } finally {
        state.operationsSaving = false;
        render();
      }
    }
    if (form.dataset.form === "operations-provider-commission") {
      if (CONFIG.isPublicPreview) throw new Error("تحديد العمولة متوقف في نسخة المعاينة.");
      if (state.profile?.role !== "admin") throw new Error("تحديد العمولة مخصص للمؤسس فقط.");
      const values = Object.fromEntries(new FormData(form).entries());
      const percent = Number(values.percent);
      if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new Error("اكتب نسبة من 0 إلى 100.");
      const bp = Math.round(percent * 100);
      const target = (state.operationsProviders || []).find((p) => p.id === form.dataset.providerId);
      const name = target?.display_name || "مقدم الخدمة";
      if (!(await askConfirm(bp > 0
        ? `تحفظ عمولة ${name} على ${percent}%؟ بتتطبق على الطلبات الجديدة من بعد الحفظ.`
        : `تشيل العمولة عن ${name}؟ من بعد الحفظ مفيش عمولة على طلباته الجديدة.`))) return;
      state.operationsSaving = true;
      render();
      try {
        await dataApi.adminSetProviderCommission(form.dataset.providerId, bp);
        await refreshOperations();
        showToast("تم حفظ نسبة العمولة.", "success");
      } finally {
        state.operationsSaving = false;
        render();
      }
    }
    if (form.dataset.form === "operations-provider-coverage") {
      if (CONFIG.isPublicPreview) throw new Error("إدارة التغطية متوقفة في نسخة المعاينة.");
      if (state.profile?.role !== "admin") throw new Error("إدارة التغطية مخصصة للمؤسس فقط.");
      const values = Object.fromEntries(new FormData(form).entries());
      if (!values.provider_id || !values.service_item_id) throw new Error("اختر مقدم الخدمة والخدمة.");
      await dataApi.adminSetProviderServiceCoverage(values.provider_id, values.service_item_id, true);
      await Promise.all([refreshOperations(), loadCatalog()]);
      showToast("تم ربط مقدم الخدمة بالخدمة بعد التحقق من التخصص.", "success");
    }
    if (form.dataset.form === "staff-invite") {
      if (state.profile?.role !== "doctor") throw new Error("الدعوة من حساب الدكتور بس.");
      const values = Object.fromEntries(new FormData(form).entries());
      const code = await dataApi.clinicStaffInvite(String(values.name || "").trim(), String(values.phone || "").trim());
      state.staffInviteCode = String(code || "");
      render();
      showToast("الكود جاهز — ابعته للسكرتيرة.", "success");
      return;
    }
    if (form.dataset.form === "walkin-add") {
      const values = Object.fromEntries(new FormData(form).entries());
      const name = String(values.name || "").trim();
      if (name.length < 2) throw new Error("اكتب اسم المريض.");
      await runWithBusyState(state, async () => {
        await dataApi.clinicStaffAddWalkin(name, String(values.phone || "").trim(), Boolean(values.newborn));
        state.walkinOpen = false;
        await loadClinicQueue();
      });
      render();
      showToast("اتضاف آخر الطابور.", "success");
      return;
    }
    if (form.dataset.form === "staff-join") {
      const values = Object.fromEntries(new FormData(form).entries());
      const code = String(values.code || "").trim();
      if (!/^\d{6}$/.test(code)) throw new Error("الكود ٦ أرقام.");
      await dataApi.clinicStaffJoin(code);
      await loadClinicQueue();
      showToast("اتربط حسابك بالعيادة.", "success");
      render();
      return;
    }
    if (form.dataset.form === "rx-new-drug") {
      const values = Object.fromEntries(new FormData(form).entries());
      const name = String(values.name || "").trim();
      if (name.length < 2) throw new Error("اكتب اسم الدوا.");
      const added = addRxLine({ name, dose: values.dose, duration: values.duration });
      if (!added) throw new Error("الدوا ده في الروشتة خلاص.");
      render();
      return;
    }
    if (form.dataset.form === "rx-new-preset") {
      const values = Object.fromEntries(new FormData(form).entries());
      const label = String(values.label || "").trim();
      if (label.length < 2) throw new Error("اكتب اسم التركيبة.");
      if (!rxDraft.lines.length) throw new Error("مفيش سطور تحفظها في تركيبة.");
      await dataApi.doctorPresetSave(label, rxDraft.lines);
      rxDraft.presets = await dataApi.doctorPresetsList();
      render();
      showToast("التركيبة اتحفظت.", "success");
      return;
    }
    if (form.dataset.form === "custom-request") {
      if (CONFIG.isPublicPreview) throw new Error("اطلب أي حاجة متوقف في نسخة المعاينة.");
      const values = Object.fromEntries(new FormData(form).entries());
      const pickedPhotos = Array.from(form.querySelector('input[name="photos"]')?.files || []).slice(0, 2);
      if (!state.user) {
        // Nothing the customer wrote is thrown away: the words, the area and the photo wait for the sign-in.
        customDraft.pending = {
          body: String(values.body || ""),
          area: String(values.area || ""),
          address: String(values.address || ""),
          files: pickedPhotos.length ? pickedPhotos : (customDraft.pending?.files || [])
        };
        state.afterAuthModal = "custom-request";
        openAuth("login");
        showToast("طلبك محفوظ. سجل دخولك وهنرجعه لك على طول.", "info");
        return;
      }
      const body = String(values.body || "").trim();
      if (body.length < 4) throw new Error("اكتب اللي محتاجه.");
      const photos = customPhotos().length ? customPhotos() : pickedPhotos.slice(0, 2);
      const voiceFile = form.querySelector('input[name="voice_file"]')?.files?.[0] || null;
      await runWithBusyState(state, async () => {
        render();
        const paths = [];
        for (const file of photos) {
          const ext = (file.type || "").includes("png") ? "png" : "jpg";
          paths.push(await dataApi.uploadCustomFile(file, ext));
        }
        // A photo the customer picked must reach the request. Sending without it would look like it worked.
        if (photos.length && paths.length !== photos.length) throw new Error("الصورة مرفعتش. جرّب تبعتها تاني.");
        let voicePath = null;
        let voiceSeconds = null;
        const voiceBlob = customDraft.audioBlob || voiceFile;
        if (voiceBlob) {
          // Keep the real container: a wav or mp3 recorded on the phone must not be stored as webm.
          const type = String(voiceBlob.type || "").toLowerCase();
          const name = String(voiceBlob.name || "").toLowerCase();
          const fromName = (name.match(/\.([a-z0-9]{2,5})$/) || [])[1] || "";
          const ext = type.includes("ogg") || fromName === "ogg" || fromName === "opus" ? "ogg"
            : type.includes("mp4") || type.includes("m4a") || type.includes("aac") || ["m4a","mp4","aac"].includes(fromName) ? "m4a"
            : type.includes("wav") || fromName === "wav" ? "wav"
            : type.includes("mpeg") || fromName === "mp3" ? "mp3"
            : type.includes("3gpp") || fromName === "3gp" ? "3gp"
            : ["webm","ogg","m4a","wav","mp3","3gp"].includes(fromName) ? fromName
            : "webm";
          voicePath = await dataApi.uploadCustomFile(voiceBlob, ext);
          voiceSeconds = customDraft.audioBlob ? customDraft.audioSeconds : null;
        }
        const created = await dataApi.customRequestCreate({
          p_body: body,
          p_photo_paths: paths,
          p_voice_path: voicePath,
          p_voice_seconds: voiceSeconds,
          p_area: String(values.area || "").trim(),
          p_address: String(values.address || "").trim()
        });
        customDraft.audioBlob = null;
        customDraft.audioSeconds = 0;
        customDraft.recording = false;
        customDraft.pending = null;
        state.modal = null;
        try { state.customRequests = await dataApi.customRequestMine(); } catch { /* shown on next load */ }
        state.view = "orders";
        render();
        showToast("وصلنا طلبك. رقمه " + String(created?.ref || ""), "success");
      });
      return;
    }
    if (form.dataset.form === "custom-transcript") {
      if (!["staff", "admin"].includes(state.profile?.role)) throw new Error("غير مصرح بتعديل الطلبات.");
      const id = form.dataset.requestId || "";
      const values = Object.fromEntries(new FormData(form).entries());
      await dataApi.customRequestTranscript(id, values.transcript);
      state.customQueue = await dataApi.customRequestQueue();
      render();
      showToast("اتحفظ نص الفويس.", "success");
      return;
    }
    if (form.dataset.form === "custom-quote") {
      if (!["staff", "admin"].includes(state.profile?.role)) throw new Error("غير مصرح بتسعير الطلبات.");
      const id = form.dataset.requestId || "";
      const values = Object.fromEntries(new FormData(form).entries());
      const price = Number(values.price);
      const fee = Number(values.fee);
      if (!Number.isFinite(price) || price < 0) throw new Error("اكتب سعر صحيح.");
      if (!Number.isFinite(fee) || fee < 0) throw new Error("اكتب رسوم توصيل صحيحة.");
      await dataApi.customRequestQuote(id, price, fee, values.note);
      state.customQueue = await dataApi.customRequestQueue();
      render();
      showToast("اتحفظ السعر، والعميل هيشوفه في طلباته.", "success");
      return;
    }
    if (["custom-bought", "custom-dispatch", "custom-delivered", "custom-close"].includes(form.dataset.form)) {
      if (!["staff", "admin"].includes(state.profile?.role)) throw new Error("غير مصرح بتحديث الطلبات.");
      const id = form.dataset.requestId || "";
      const values = Object.fromEntries(new FormData(form).entries());
      if (form.dataset.form === "custom-bought") {
        const cost = Number(values.cost);
        if (!Number.isFinite(cost) || cost < 0) throw new Error("اكتب تكلفة الشراء.");
        await dataApi.customRequestBought(id, cost);
      } else if (form.dataset.form === "custom-dispatch") {
        if (!String(values.courier || "").trim()) throw new Error("اكتب اسم الكوريير.");
        await dataApi.customRequestDispatch(id, values.courier);
      } else if (form.dataset.form === "custom-delivered") {
        const cash = Number(values.cash);
        if (!Number.isFinite(cash) || cash < 0) throw new Error("اكتب المبلغ اللي اتحصل.");
        await dataApi.customRequestDelivered(id, cash);
      } else {
        await dataApi.customRequestClose(id, values.reason);
      }
      state.customQueue = await dataApi.customRequestQueue();
      render();
      showToast("اتحدّث الطلب، والعميل وصله في الشات.", "success");
      return;
    }
    if (form.dataset.form === "operations-whatsapp-test") {
      if (CONFIG.isPublicPreview) throw new Error("إرسال واتساب متوقف في نسخة المعاينة.");
      if (!["staff", "admin"].includes(state.profile?.role)) throw new Error("غير مصرح بإرسال رسائل واتساب.");
      const values = Object.fromEntries(new FormData(form).entries());
      const phone = String(values.phone || "").replace(/[\s-]/g, "");
      if (!/^01[0-25][0-9]{8}$/.test(phone)) throw new Error("اكتب رقم موبايل مصري صحيح.");
      const template = String(values.template || "confirmed");
      state.operationsSaving = true;
      render();
      try {
        await dataApi.whatsappTestSend(phone, template);
        try { state.whatsappStatus = await dataApi.whatsappStatus(); } catch { /* keep last known */ }
        try { state.whatsappRecent = await dataApi.whatsappRecent(8); } catch { /* keep last known */ }
        showToast("اتسجلت محاولة الإرسال. شوف نتيجتها في السجل تحت.", "success");
      } finally {
        state.operationsSaving = false;
        render();
      }
      return;
    }
    if (form.dataset.form === "operations-reset-password") {
      if (CONFIG.isPublicPreview) throw new Error("تغيير الأرقام السرية متوقف في نسخة المعاينة.");
      if (!["staff", "admin"].includes(state.profile?.role)) throw new Error("غير مصرح بتغيير الأرقام السرية.");
      const values = Object.fromEntries(new FormData(form).entries());
      const phone = String(values.phone || "").replace(/[\s-]/g, "");
      const newPassword = String(values.new_password || "");
      if (!/^01[0-25][0-9]{8}$/.test(phone)) throw new Error("اكتب رقم موبايل مصري صحيح.");
      if (newPassword.length < 8) throw new Error("الرقم السري الجديد لازم 8 أحرف على الأقل.");
      state.operationsSaving = true;
      render();
      try {
        await dataApi.resetUserPassword(phone, newPassword);
        form.reset();
        showToast("تم تغيير الرقم السري. بلّغ العميل بالرقم الجديد.", "success");
      } finally {
        state.operationsSaving = false;
        render();
      }
      return;
    }
    if (form.dataset.form === "operations-invite") {
      if (CONFIG.isPublicPreview) throw new Error("إنشاء الدعوات متوقف في نسخة المعاينة.");
      if (!["staff", "admin"].includes(state.profile?.role)) throw new Error("غير مصرح بإنشاء الدعوات.");
      const values = Object.fromEntries(new FormData(form).entries());
      state.operationsSaving = true;
      render();
      try {
        const code = await dataApi.createProviderInvite(values.kind);
        state.latestInviteCode = String(code || "").replace(/^"|"$/g, "");
        await refreshOperations();
        showToast("تم إنشاء كود الدعوة. أرسله لمقدم الخدمة بعد مراجعة بياناته.", "success");
      } finally {
        state.operationsSaving = false;
        render();
      }
    }
    if (form.dataset.form === "operations-service-price") {
      if (CONFIG.isPublicPreview) throw new Error("تعديل أسعار الخدمات متوقف في نسخة المعاينة.");
      if (state.profile?.role !== "admin") throw new Error("تعديل أسعار الخدمات مخصص للمؤسس فقط.");
      const values = Object.fromEntries(new FormData(form).entries());
      const rawPrice = String(values.price ?? "").trim();
      const price = rawPrice === "" ? null : Number(rawPrice);
      if (price !== null && (!Number.isInteger(price) || price < 0 || price > 10000000)) {
        throw new Error("أدخل سعرًا صحيحًا أو اترك الحقل فارغًا للتسعير بعد المعاينة.");
      }
      state.operationsSaving = true;
      render();
      try {
        await dataApi.adminUpdateServicePrice(form.dataset.itemId, price);
        await Promise.all([refreshOperations(), loadCatalog()]);
        showToast("تم تحديث سعر الخدمة وتسجيل التغيير.", "success");
      } finally {
        state.operationsSaving = false;
        render();
      }
    }
    if (form.dataset.form === "operations-quote") {
      if (CONFIG.isPublicPreview) throw new Error("تعديل الأسعار متوقف في نسخة المعاينة.");
      if (!["staff", "admin"].includes(state.profile?.role)) throw new Error("غير مصرح بإرسال عرض سعر.");
      const values = Object.fromEntries(new FormData(form).entries());
      state.operationsSaving = true;
      render();
      try {
        // quote_order_v4 refuses a price outside the service's declared range, and says which end it hit.
        await dataApi.quoteServiceOrder({ orderId: form.dataset.orderId, price: values.price });
        showToast("تم إرسال عرض السعر للعميل. لن يتأكد الطلب إلا بعد موافقته.", "success");
        await refreshOperations();
      } finally {
        state.operationsSaving = false;
        render();
      }
    }
    if (form.dataset.form && form.dataset.form.startsWith("return-")) {
      const values = Object.fromEntries(new FormData(form).entries());
      const id = form.dataset.returnId;
      const kind = form.dataset.form;
      if (kind === "return-request") {
        let photosFailed = false;
        await runReturnAction(async () => { const res = await dataApi.requestReturn(form.dataset.orderId, values.qty, values.kind, values.note, form.querySelector("input[name=photos]")?.files); photosFailed = res?.photosFailed === true; }, "اتبعت طلب المرتجع للتاجر.", `return-request:${form.dataset.orderId}`);
        if (photosFailed) showToast("اتبعت الطلب، لكن الصور ما اترفعتش. كلم خدمة العملاء لو محتاج تضيفها.", "error");
      }
      else if (kind === "return-approve") await runReturnAction(() => dataApi.approveReturn(id, values.handover), "وافقت على المرتجع.", `return-approve:${id}`);
      else if (kind === "return-reject") await runReturnAction(() => dataApi.rejectReturn(id, values.code, values.note), "اتسجل رفض المرتجع والعميل يقدر يعترض.", `return-reject:${id}`);
      else if (kind === "return-inspect") await runReturnAction(() => dataApi.inspectReturn(id, values.note), "اتسجل الفحص.", `return-inspect:${id}`);
      else if (kind === "return-refund") await runReturnAction(() => dataApi.recordReturnRefund(id, values.amount), "اتسجل رد المبلغ، والمرتجع مستني تأكيد العميل.", `return-refund:${id}`);
      else if (kind === "return-fee") await runReturnAction(() => dataApi.staffRecordFeeRefund(id, values.amount, values.note), "اتسجل رد رسوم التوصيل من وصلة.", `return-fee:${id}`);
      else if (kind === "return-staff") await runReturnAction(() => dataApi.staffResolveReturn(id, values.action, values.note), "اتسجل قرار الدعم.", `return-staff:${id}`);
      else if (kind === "return-fee-custody-issue") await runReturnAction(() => dataApi.staffIssueFeeCustody(id, values.courier_id, values.amount, values.note), "اتسجلت عهدة رد الرسوم مع المندوب.", `return-fee-custody-issue:${id}`);
      else if (kind === "return-fee-custody-return") await runReturnAction(() => dataApi.staffReturnFeeCustody(form.dataset.custodyId, state.user?.id, values.note), "اتسجل رجوع العهدة للإدارة.", `return-fee-custody-return:${form.dataset.custodyId}`);
      return;
    }
    if (form.dataset.form === "dispatch-order") {
      if (CONFIG.isPublicPreview) throw new Error("التحويل متوقف في نسخة المعاينة.");
      if (!["staff", "admin"].includes(state.profile?.role)) throw new Error("غير مصرح.");
      const values = Object.fromEntries(new FormData(form).entries());
      await runWithBusyState(state, async () => {
        render();
        await dataApi.staffDispatchOrder(form.dataset.orderId, values.area);
        state.deliveryQueue = await dataApi.getDeliveryQueue();
        if (state.profile?.role === "admin") state.promoStatus = await dataApi.getDeliveryPromoStatus().catch(() => state.promoStatus);
        showToast("تم تحويل الطلب لقائمة التوصيل.", "success");
      });
      render();
    }
    if (form.dataset.form === "delivery-promo") {
      if (state.profile?.role !== "admin") throw new Error("هذه العملية للمؤسس فقط.");
      const data = Object.fromEntries(new FormData(form).entries());
      await runWithBusyState(state, async () => {
        render();
        await dataApi.adminSetDeliveryPromo({ enabled: data.enabled === "on", listFee: data.listFee, payInside: data.payInside, payOutside: data.payOutside, maxFree: data.maxFree, perCustomer: data.perCustomer, budget: data.budget, ends: data.ends ? new Date(data.ends).toISOString() : null });
        state.promoStatus = await dataApi.getDeliveryPromoStatus();
        showToast("تم حفظ عرض التوصيل.", "success");
      });
      render();
    }
    if (form.dataset.form === "support-contact") {
      if (state.profile?.role !== "admin") throw new Error("هذه العملية للمؤسس فقط.");
      const phone = String(new FormData(form).get("phone") || "");
      await runWithBusyState(state, async () => {
        render();
        await dataApi.adminSetSupportContact(phone);
        state.supportPhone = await dataApi.getSupportContact();
        showToast("تم حفظ رقم الدعم.", "success");
      });
      render();
    }
    if (form.dataset.form === "loyalty-config") {
      if (state.profile?.role !== "admin") throw new Error("هذه العملية للمؤسس فقط.");
      const data = Object.fromEntries(new FormData(form).entries());
      await runWithBusyState(state, async () => {
        render();
        await dataApi.adminSetLoyaltyConfig(data);
        state.loyaltyConfig = await dataApi.adminGetLoyaltyConfig();
        showToast("تم حفظ إعدادات المكافآت.", "success");
      });
      render();
    }
    if (form.dataset.form === "delivery-areas") {
      if (state.profile?.role !== "admin") throw new Error("هذه العملية للمؤسس فقط.");
      const lines = (k) => String(new FormData(form).get(k) || "").split("\n").map((x) => x.trim()).filter(Boolean);
      const inside = lines("inside"); const outside = lines("outside");
      await runWithBusyState(state, async () => {
        render();
        await dataApi.adminSetDeliveryAreas(inside, outside);
        state.deliveryAreas = await dataApi.getDeliveryAreas();
        showToast("تم حفظ مناطق التوصيل.", "success");
      });
      render();
    }
    if (form.dataset.form === "clinic-fee") {
      if (state.profile?.role !== "admin") throw new Error("هذه العملية للمؤسس فقط.");
      const data = Object.fromEntries(new FormData(form).entries());
      await runWithBusyState(state, async () => {
        render();
        await dataApi.adminSetClinicFee(form.dataset.providerId, data.fee);
        state.clinicFees = await dataApi.getClinicFees();
        showToast("تم حفظ سعر الكشف.", "success");
      });
      render();
    }
    if (form.dataset.form === "doctor-schedule") {
      if (state.profile?.role !== "doctor") throw new Error("هذه العملية للطبيب فقط.");
      const data = Object.fromEntries(new FormData(form).entries());
      await runWithBusyState(state, async () => {
        render();
        await dataApi.doctorSetSchedule(form.dataset.weekday, data.start, data.end, data.slot);
        state.mySchedule = await dataApi.getMySchedule(state.providerRecord.id);
        showToast("تم حفظ الموعد.", "success");
      });
      render();
    }
    if (form.dataset.form === "delivery-assign") {
      if (CONFIG.isPublicPreview) throw new Error("التعيين متوقف في نسخة المعاينة.");
      if (!["staff", "admin"].includes(state.profile?.role)) throw new Error("غير مصرح بتعيين المندوب.");
      const values = Object.fromEntries(new FormData(form).entries());
      await runWithBusyState(state, async () => {
        render();
        await dataApi.assignDelivery(form.dataset.requestId, values.courier_id);
        state.deliveryQueue = await dataApi.getDeliveryQueue();
        showToast("تم تعيين المندوب.", "success");
      });
      render();
    }
    if (form.dataset.form === "operations-schedule") {
      if (CONFIG.isPublicPreview) throw new Error("التعديل متوقف في نسخة المعاينة.");
      if (!["staff", "admin"].includes(state.profile?.role)) throw new Error("غير مصرح بتحديد الموعد.");
      const data = new FormData(form);
      state.operationsSaving = true;
      render();
      try {
        await dataApi.staffScheduleOrder({ orderId: form.dataset.orderId, value: data.get("scheduled_at") });
        showToast("تم تحديد الموعد المؤكد.", "success");
        await refreshOperations();
      } finally {
        state.operationsSaving = false;
        render();
      }
    }
    if (form.dataset.form === "operations-assign") {
      if (CONFIG.isPublicPreview) throw new Error("التعيين متوقف في نسخة المعاينة.");
      if (!["staff", "admin"].includes(state.profile?.role)) throw new Error("غير مصرح بتعيين مقدم الخدمة.");
      const values = Object.fromEntries(new FormData(form).entries());
      state.operationsSaving = true;
      render();
      try {
        await dataApi.assignOrder(form.dataset.orderId, values.provider_id);
        showToast("تم تعيين مقدم الخدمة.", "success");
        await refreshOperations();
      } finally {
        state.operationsSaving = false;
        render();
      }
    }
    submitted = true;
  } catch (error) {
    // Never re-render the form away on an error: the customer keeps every field he filled.
    const message = error.message || "تعذر إكمال العملية.";
    if (form.isConnected === false) {
      render();
      showFormError(root.querySelector(`form[data-form="${form.dataset.form}"]`) || form, message);
    } else {
      showFormError(form, message);
    }
    showToast(message, "error");
  } finally {
    if (submitted) { clearDraft(form); render(); }
  }
});

// The visual viewport shrinks when a phone keyboard opens; publish that height so fixed
// sheets can lift above it instead of being cut off at the bottom edge.
function syncKeyboardInset() {
  const vv = window.visualViewport;
  if (!vv) return;
  const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
  document.documentElement.style.setProperty("--kb", inset > 60 ? inset + "px" : "0px");
}
window.visualViewport?.addEventListener("resize", syncKeyboardInset);
window.visualViewport?.addEventListener("scroll", syncKeyboardInset);
syncKeyboardInset();
document.addEventListener("focusin", (e) => { syncKeyboardInset(); if (e.target?.matches?.("input:not([type=checkbox]):not([type=radio]), textarea, select")) document.body.classList.add("kb-open"); });
document.addEventListener("focusout", () => { setTimeout(() => { syncKeyboardInset(); if (!document.activeElement?.matches?.("input:not([type=checkbox]):not([type=radio]), textarea, select")) document.body.classList.remove("kb-open"); }, 120); });
// The floating cart bar hides while the cart itself is on screen, so it never covers the order button.
let cartBarTick = 0;
const syncCartBar = () => {
  cartBarTick = 0;
  const bar = document.querySelector(".cart-bar"); if (!bar) return;
  const panel = document.querySelector(".cart-panel"); if (!panel) return;
  const r = panel.getBoundingClientRect();
  bar.classList.toggle("is-hidden", r.top < window.innerHeight - 120 && r.bottom > 80);
};
window.addEventListener("scroll", () => { if (!cartBarTick) cartBarTick = requestAnimationFrame(syncCartBar); }, { passive: true });
window.addEventListener("hashchange", () => setTimeout(syncCartBar, 400));
// The merchant leaves the page to press Start in Telegram. When he comes back the card should say linked
// without making him reload and guess whether it worked.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refreshNotificationBadge();
});

document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible") return;
  if (!state.telegramLink || state.telegramLinked) return;
  try {
    if ((await dataApi.telegramStatus()) === true) {
      state.telegramLinked = true; state.telegramLink = ""; state.telegramLinkStale = false; render();
      showToast("تم ربط تليجرام. هتوصلك تنبيهات الطلبات الجديدة هنا.", "success");
    } else {
      // He came back without linking. The code lives 15 minutes; a banner that still says «مفيش مربوط»
      // with no reason is the silent screen that leaves him waiting. Say it, once, on the banner.
      state.telegramLinkStale = true; render();
    }
  } catch { /* the next load picks it up */ }
});
new MutationObserver(() => { if (!cartBarTick) cartBarTick = requestAnimationFrame(syncCartBar); }).observe(root, { childList: true, subtree: true });
root.addEventListener("input", (event) => {
  const form = event.target?.closest?.("form[data-form]");
  if (form) captureDraft(form);
  // A native date input prints its own locale (01/10/2027); the Arabic day beside it is what the doctor reads.
  if (event.target?.matches?.("[data-followup-date]")) {
    const label = root.querySelector("[data-followup-date-label]");
    if (label) label.textContent = formatDayMonth(event.target.value) || "";
  }
});
root.addEventListener("change", async (event) => {
  const typedForm = event.target?.closest?.("form[data-form]");
  if (typedForm) captureDraft(typedForm);
  if (event.target.matches?.('select[name="item"]') && event.target.closest?.('form[data-form="nursing-request"]')) {
    state.nursingSelectedItem = String(event.target.value || "");
  }
  if (event.target.matches?.('textarea[name="need"]')) {
    state.needText = String(event.target.value || "").slice(0, 500);
  }
  if (event.target.matches?.("[data-board-day]")) {
    state.boardDay = String(event.target.value || cairoDay(0));
    state.board = null;
    render();
    loadClinicBoard(state.clinicBoardSlug, state.clinicBoardKey, state.boardDay);
    return;
  }
  // /join: «عيادة» swaps the technician fields for the clinic ones without re-rendering, so nothing the
  // applicant already typed is lost.
  if (event.target.matches?.("[data-apply-trade]")) {
    const scope = event.target.closest("form") || event.target.closest(".join-gate") || root;
    const trade = event.target.value === "clinic" ? "clinic" : event.target.value === "teacher" ? "teacher" : event.target.value === "merchant" ? "merchant" : event.target.value === "nursing" ? "nursing" : event.target.value === "car" ? "car" : event.target.value === "delivery" ? "delivery" : "technician";
    scope.querySelectorAll?.("[data-apply-group]").forEach((group) => {
      const active = group.dataset.applyGroup === trade;
      group.hidden = !active;
      // A hidden field still counts as required, and that silently stopped the submit button from doing
      // anything at all. Turning the other path's controls off keeps the form to the one being filled.
      group.querySelectorAll("input, select, textarea").forEach((el) => { el.disabled = !active; });
    });
    return;
  }
  // «بيدرّس إيه» has three shapes: school subjects, a course, or Quran. Only the chosen one is filled and sent.
  if (event.target.matches?.("[data-teacher-kind]")) {
    const group = event.target.closest("[data-apply-group=\"teacher\"]");
    const kind = event.target.value;
    group?.querySelectorAll?.("[data-teacher-sub]").forEach((sub) => {
      const active = sub.dataset.teacherSub === kind;
      sub.hidden = !active;
      sub.querySelectorAll("input, select").forEach((el) => { el.disabled = !active; });
    });
    return;
  }
  // A closed day keeps its times visible but disabled, so it can never be submitted by accident.
  if (event.target.matches?.("[data-hours-open]")) {
    const row = event.target.closest("[data-hours-row]");
    const open = event.target.checked;
    row?.querySelectorAll?.("[data-hours-start], [data-hours-end]").forEach((el) => { el.disabled = !open; });
    return;
  }
  if (event.target?.name === "soldBy") { const lab = event.target.closest("form")?.querySelector(".step-field"); if (lab) lab.hidden = event.target.value !== "weight"; }
  if (event.target.matches?.("[data-edu-subject]")) { state.edu = { ...state.edu, subject: event.target.value }; render(); return; }
  if (event.target.matches?.("[data-ops-status], [data-ops-sector]")) {
    const k = event.target.matches("[data-ops-status]") ? "status" : "sector";
    state.opsFilter = { ...state.opsFilter, [k]: event.target.value };
    state.listLimits = { ...(state.listLimits || {}), opsOrders: ORDERS_PAGE_SIZE };
    render();
    return;
  }
  const aisleSel = event.target.matches?.("[data-store-aisle]") ? event.target : null;
  if (aisleSel) { await runStoreSearch(aisleSel.dataset.storeAisle, true); return; }
  if (event.target.matches?.("[data-import-round]")) {
    const scope = event.target.dataset.importRound === "staff" ? "staff" : "self";
    const imp = state[importStateKey(scope)];
    if (!imp?.raw) return;
    state[importStateKey(scope)] = { ...imp, working: true, round: event.target.checked };
    render();
    try { await runImportPreview(imp.raw, event.target.checked, imp.file, scope, imp.paste || ""); } catch (error) { state[importStateKey(scope)] = { ...imp, round: event.target.checked, error: error?.message || "تعذرت مراجعة الملف." }; }
    render();
    return;
  }
  if (event.target.matches?.("[data-staff-merchant]")) { state.staffImportMerchant = event.target.value; state.staffImport = null; render(); return; }
  const productFile = event.target.matches?.("[data-product-file]") ? event.target : null;
  if (productFile) {
    const scope = productFile.dataset.productFile === "staff" ? "staff" : "self";
    const key = importStateKey(scope);
    const file = productFile.files?.[0];
    if (!file) return;
    if (scope === "staff" && !String(root.querySelector("[data-staff-merchant]")?.value || "")) { state.staffImport = { error: "اختر التاجر الأول." }; render(); return; }
    if (file.size > 5 * 1024 * 1024) { state[key] = { error: "الملف أكبر من 5 ميجا." }; render(); return; }
    state[key] = { working: true, file: file.name };
    render();
    try {
      const parsed = rowsFromCsv(await file.text());
      if (parsed.error) { state[key] = { error: parsed.error }; render(); return; }
      await runImportPreview(parsed.rows, false, file.name, scope);
    } catch (error) {
      state[key] = { error: error?.message || "تعذرت مراجعة الملف." };
    }
    render();
    return;
  }
  const approvalSector = event.target.closest?.("[data-approval-sector]");
  if (approvalSector) {
    const form = approvalSector.closest("form");
    const id = approvalSector.dataset.providerId;
    state.approvalDrafts[id] = { sector: approvalSector.value, display_name: form.elements.display_name?.value, price: form.elements.price?.value };
    render();
    return;
  }
  if (event.target.matches?.("[data-delivery-share]")) {
    state.deliveryPins.share = event.target.checked;
    if (!event.target.checked) { state.deliveryPins.pickup = null; state.deliveryPins.dropoff = null; }
    const form = event.target.closest("form");
    state.deliveryDraft = form ? Object.fromEntries(new FormData(form).entries()) : null;
    render();
    const f = root.querySelector('form[data-form="delivery-request"]');
    if (f && state.deliveryDraft) ["pickup", "dropoff", "what"].forEach((k) => { if (f.elements[k]) f.elements[k].value = state.deliveryDraft[k] || ""; });
    return;
  }
  const pick = event.target.closest?.("[data-clinic-pick]");
  if (!pick) return;
  if (state.busy) return;
  if (pick.dataset.clinicPick === "doctor") state.clinicDoctorId = pick.value;
  if (pick.dataset.clinicPick === "day") state.clinicDay = pick.value;
  await loadClinicSlots();
  render();
});

root.addEventListener("input", (event) => {
  if (event.target.matches?.("[data-geo]")) {
    const el = event.target;
    state.geoForm[el.dataset.geo] = el.type === "checkbox" ? el.checked : el.value;
    return;
  }
  if (event.target.matches('input[name="address"]')) {
    state.pendingAddress = event.target.value;
    return;
  }
  if (event.target.matches('input[name="courier_note"]')) {
    state.courierNote = event.target.value;
    return;
  }
  if (event.target.matches?.("[data-ops-q]")) {
    const cur = event.target.selectionStart;
    state.opsFilter = { ...state.opsFilter, q: event.target.value };
    state.listLimits = { ...(state.listLimits || {}), opsOrders: ORDERS_PAGE_SIZE };
    render();
    const n = root.querySelector("[data-ops-q]");
    n?.focus();
    if (cur !== null) n?.setSelectionRange(cur, cur);
    return;
  }
  if (event.target.matches?.("[data-edu-q]")) {
    const cur = event.target.selectionStart;
    state.edu = { ...state.edu, q: event.target.value };
    render();
    const n = root.querySelector("[data-edu-q]");
    n?.focus();
    if (cur !== null) n?.setSelectionRange(cur, cur);
    return;
  }
  if (!event.target.matches("[data-search]")) { updateSuggestions(event.target); return; }
  const cursor = event.target.selectionStart;
  state.search = event.target.value;
  render();
  const next = root.querySelector("[data-search]");
  next?.focus();
  if (cursor !== null) next?.setSelectionRange(cursor, cursor);
});

async function init() {
  let oauthError = "";
  // The one-tap preview link signs in before anything else, so the doctor lands on his own workspace.
  {
    let ltToken = "";
    try { ltToken = String(new URLSearchParams(location.search).get("lt") || "").trim(); } catch { ltToken = ""; }
    if (ltToken) {
      try {
        await dataApi.previewLoginAndSignIn(ltToken);
        try { history.replaceState({ wasla: 1 }, "", "/?view=provider"); } catch { /* an embedded browser without history still opens */ }
      } catch (error) {
        showToast(error.message || "اللينك ده مش صالح.", "error");
      }
    }
  }
  const authSettingsPromise = authApi.getAuthSettings().catch(() => null);
  try {
    const oauthResult = await authApi.acceptOAuthFromUrl();
    oauthError = oauthResult?.error || "";
  } catch (error) {
    oauthError = error.message || "تعذر إكمال تسجيل Google.";
  }
  const signupConfirmed = authApi.acceptSignupFromUrl();
  const recoveryLink = authApi.acceptRecoveryFromUrl();
  if (recoveryLink) state.modal = "password-recovery";
  render();
  const [authSettings] = await Promise.all([
    authSettingsPromise,
    loadCatalog(),
    loadAccount(),
    dataApi.getSectorAvailability().then((v) => { state.sectorAvail = v; }),
    (state.supportPhone === null ? dataApi.getSupportContact().then((v) => { state.supportPhone = v; }).catch(() => { state.supportPhone = ""; }) : null),
  ]);
  state.googleAuthEnabled = Boolean(authSettings?.external?.google);
  state.phoneAuthReady = isPhoneAliasSignupReady(authSettings);

  const pendingServiceId = recoveryLink ? null : localStorage.getItem(PENDING_ORDER_SERVICE_KEY);
  if (pendingServiceId) {
    const pendingService = filterOrderableServices(state.services)
      .find((service) => String(service.id) === pendingServiceId);
    if (!pendingService) {
      localStorage.removeItem(PENDING_ORDER_SERVICE_KEY);
    } else if (state.profile?.role === "customer") {
      state.pendingService = pendingService;
      state.modal = "order";
    } else if (!state.user) {
      state.pendingService = pendingService;
      state.authMode = "register";
      state.modal = "auth";
    } else {
      localStorage.removeItem(PENDING_ORDER_SERVICE_KEY);
    }
  }

  if (oauthError) showToast(oauthError, "error");
  if (signupConfirmed) {
    showToast("تم تأكيد بريدك الإلكتروني. أكمل بيانات الطلب.", "success");
  }
  if (state.profile?.role === "admin") await loadRoadmapAudit();

  if (["doctor", "technician", "teacher", "courier", "merchant"].includes(state.profile?.role) && state.view === "home") {
    state.view = "provider";
  }

  // A cold load of a shared link has to land on that screen with its data.
  if (state.view === "sector") {
    prefetchCustomerData();
    const code = state.activeSector;
    trackEvent("sector", code);
    if (["market", "shop", "food", "clinic"].includes(code) && !Array.isArray(state.products)) {
      state.sectorLoading = true;
      render();
      try { await ensureProducts(); } catch { /* the screen says what is missing */ }
      finally { state.sectorLoading = false; }
    }
    try { await ensureGuestSectorData(code); } catch { /* the screen stays browsable */ }
    render();
  } else if (state.view === "orders" && !state.user) {
    // A shared tracking link opened cold: a signed-in visitor whose session has not finished restoring must
    // never be shown a sign-in screen. Only a visitor with no stored session at all is asked to sign in.
    if (authApi.getSession()) {
      try { await loadAccount(); } catch { /* the orders screen shows its own empty state */ }
      state.view = state.profile?.role === "customer" ? "orders" : "home";
      state.returnTo = state.view === "orders" ? "orders" : null;
      render();
    } else {
      // A visitor with no session at all keeps the cart screen and no sign-in sheet: the cart is theirs
      // before they have an account, and signing in is asked for at the moment the order is confirmed.
      state.view = "orders";
      state.returnTo = "orders";
      try { await ensureProducts(); } catch { /* the empty cart still renders */ }
      restoreCarts();
      render();
    }
  } else if (state.view === "orders" && state.profile && !isCustomerLike()) {
    // A signed-in account that has no orders screen of its own goes home; a guest stays on the link.
    state.view = "home";
  }

  if (state.view === "operations" && ["staff", "admin"].includes(state.profile?.role)) {
    try {
      const [orders, providers, services, coverage] = await Promise.all([
        dataApi.getOperationsOrders(),
        dataApi.getOperationsProviders(),
        state.profile?.role === "admin" ? dataApi.getOperationsServices() : Promise.resolve([]),
        state.profile?.role === "admin" ? dataApi.getOperationsCoverage() : Promise.resolve([])
      ]);
      state.operationsOrders = Array.isArray(orders) ? orders : [];
      state.operationsProviders = Array.isArray(providers) ? providers : [];
      state.operationsServices = Array.isArray(services) ? services : [];
      state.operationsCoverage = Array.isArray(coverage) ? coverage : [];
      try { state.commissionErrors = await dataApi.staffCommissionErrors(); } catch { state.commissionErrors = null; }
      try { state.channelHealth = await dataApi.staffChannelHealth(); } catch { state.channelHealth = null; }
      try { state.accountRecovery = await dataApi.staffAccountRecoveryOpen(); } catch { state.accountRecovery = []; }
      try { state.operationsOffers = state.profile?.role === "admin" ? await dataApi.getOperationsOffers() : []; } catch { state.operationsOffers = []; }
      try { state.analytics = state.profile?.role === "admin" ? await dataApi.getAdminAnalytics(30) : null; } catch { state.analytics = null; }
    try { state.paymentSummary = state.profile?.role === "admin" ? await dataApi.getAdminPaymentSummary(14) : null; } catch { state.paymentSummary = null; }
      try { state.notifications = await dataApi.getMyNotifications(); } catch { state.notifications = []; } noteNotifications(state.notifications);
      if (CONFIG.returnsEnabled) { try { state.returns = await dataApi.listReturns(); } catch { state.returns = []; } }
    } catch (error) {
      showToast(error.message, "error");
    }
  } else if (state.view === "queue") {
    await loadClinicQueue();
  } else if (state.view === "operations") {
    state.view = "home";
  } else if (state.view === "crm" && ["staff", "admin"].includes(state.profile?.role)) {
    await refreshCrm();
  } else if (state.view === "crm") {
    state.view = "home";
  } else if (state.view === "provider" && ["doctor", "technician", "teacher", "courier", "merchant"].includes(state.profile?.role)) {
    const result = await dataApi.getProviderWorkspace().catch((error) => {
      state.providerError = error.message || "تعذر تحميل مساحة مقدم الخدمة.";
      return { provider: null, orders: [], missed: [] };
    });
    state.providerRecord = result.provider || null;
    state.providerOrders = Array.isArray(result.orders) ? result.orders : [];
    state.providerMissed = Array.isArray(result.missed) ? result.missed : [];
    if (state.profile?.role === "doctor") prefetchClinicIntake();
    try { state.notifications = await dataApi.getMyNotifications(); } catch { state.notifications = []; } noteNotifications(state.notifications);
    if (CONFIG.returnsEnabled && state.profile?.role === "merchant") { try { state.returns = await dataApi.listReturns(); } catch { state.returns = []; } }
    await loadClinicDraft();
    // The provider workspace opens here on a fresh load too, so the merchant panels
    // (منتجاتي and the views card) must load their data here, not only after a manual refresh.
    await loadHealthWork();
    if (state.profile?.role === "doctor") {
      try { state.doctorProcedures = await dataApi.getDoctorProcedures(); } catch { state.doctorProcedures = null; }
    }
  }

  render();
  prefetchCustomerData();
  // The next screen should already be warm: the market shelves are the heaviest read, so they load while the home screen idles.
  const warmShelves = () => { if (!Array.isArray(state.products)) ensureProducts().then(renderIfIdle).catch(() => { /* the section open path reports errors */ }); };
  if ("requestIdleCallback" in window) requestIdleCallback(warmShelves, { timeout: 2500 }); else setTimeout(warmShelves, 1200);
  const storeSlug = initialRoute.store || (() => { try { return String(new URLSearchParams(location.search).get("store") || "").trim(); } catch { return ""; } })();
  if (storeSlug) await loadStore(storeSlug);
  // A teacher's link is opened from a WhatsApp status, not from inside the app: the boot has to load it,
  // the same way a store link is loaded, or the page would sit on «المدرس مش موجود» with the slug unread.
  if (initialRoute.view === "doctor" && initialRoute.doctor) applyRoute({ view: "doctor", doctor: initialRoute.doctor });
  // A clinic's directory page is pasted into a WhatsApp status, so a cold open has to load it too.
  if (initialRoute.view === "clinicDir" && initialRoute.clinicDir) applyRoute({ view: "clinicDir", clinicDir: initialRoute.clinicDir });
  if (initialRoute.view === "clinicBoard" && initialRoute.clinicBoard) applyRoute({ view: "clinicBoard", clinicBoard: initialRoute.clinicBoard, key: initialRoute.key });
  if (initialRoute.view === "teacher" && initialRoute.teacher) applyRoute({ view: "teacher", teacher: initialRoute.teacher });
  else await replaySharedQuery();

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    // A phone keeps the app alive in memory for days, so a new deploy never reached it: the new worker
    // took over but the page kept running the old scripts. Now the page asks for the worker file again
    // every time it comes back to the front, and reloads once when a new worker takes control.
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloaded = false;
    const reloadIfIdle = () => {
      if (reloaded) return;
      const el = document.activeElement;
      const typing = el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
      if (typing || state.modal || state.psheet) { window.__waslaReloadPending = true; return; }
      reloaded = true;
      location.reload();
    };
    if (hadController) navigator.serviceWorker.addEventListener("controllerchange", reloadIfIdle);
    navigator.serviceWorker.register("/sw.js").then((registration) => {
      let last = Date.now();
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "visible") return;
        if (window.__waslaReloadPending) { window.__waslaReloadPending = false; reloadIfIdle(); return; }
        if (Date.now() - last < 60000) return;
        last = Date.now();
        registration.update().catch(() => { /* offline: keep the version on screen */ });
      });
    }).catch(() => {
      // Offline install is optional; the online app remains usable.
    });
  }

  // A tap is what lets the browser play anything at all, so the chime is unlocked on the first one.
  document.addEventListener("pointerdown", primeNotificationSound, { once: true, passive: true });
  // Fallback refresh so a new notification still reaches an open page if the live channel drops.
  // It only runs while the tab is visible, and it never overlaps itself.
  if (!window.__notifPoll) {
    window.__notifPoll = setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      if (!state.user?.id) return;
      if (window.__notifBusy) return;
      window.__notifBusy = true;
      try {
        const list = await dataApi.getMyNotifications();
        const next = Array.isArray(list) ? list : state.notifications;
        const previous = state.notifications || [];
        const after = (next || []).map((n) => String(n.id)).join(",");
        const before = previous.map((n) => String(n.id)).join(",");
        if (before !== after) {
          const fresh = (next || []).filter((n) => !previous.some((old) => String(old.id) === String(n.id)));
          state.notifications = next;
          noteNotifications(state.notifications);
          alertNewNotifications();
          // A new order must appear on the merchant's own panel even with no Telegram and no WhatsApp:
          // the notification alone would leave the order sitting behind a stale list.
          const providerRoles = ["doctor", "technician", "teacher", "courier", "merchant"];
          const newOrder = fresh.some((n) => String(n.kind || "") === "provider_new_order");
          if (newOrder && providerRoles.includes(state.profile?.role) && !window.__provOrdersBusy) {
            window.__provOrdersBusy = true;
            try { await refreshProvider(); } catch { render(); } finally { window.__provOrdersBusy = false; }
          } else {
            render();
          }
        }
      } catch { /* offline: keep what is on screen */ } finally { window.__notifBusy = false; }
    }, 25000);
  }
}

init();
