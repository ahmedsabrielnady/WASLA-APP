/**
 * Public-surface language switch (Arabic default, English optional).
 *
 * Phase 1 scope: the public shell and the home screen. Strings are matched by their
 * exact Arabic source text, so a screen either has every one of its strings in the
 * dictionary or it is left fully Arabic. `arabicLeft()` reports what is not covered
 * so a half-translated screen can never be claimed as done.
 */
const STORE_KEY = "wasla-lang";
const AR = "ar";
const EN = "en";

let lang = AR;
try {
  const saved = localStorage.getItem(STORE_KEY);
  if (saved === EN || saved === AR) lang = saved;
} catch (e) { /* private mode: stay Arabic */ }

export const AR2EN = Object.freeze({
  // shell
  "وصلة، الرئيسية": "Wasla, home",
  "شبين القناطر": "Shibin El Qanater",
  "وصلة · شبين القناطر": "Wasla · Shibin El Qanater",
  "التنبيهات": "Notifications",
  "الحساب": "Account",
  "الوضع الفاتح": "Light mode",
  "الوضع الداكن": "Dark mode",
  "العربية": "Arabic",
  "English": "English",
  // bottom nav
  "التنقل الرئيسي": "Main navigation",
  "الرئيسية": "Home",
  "الأقسام": "Sections",
  "طلباتي": "My orders",
  "خدمة العملاء": "Support",
  "حسابي": "Account",
  // home
  "محتاج إيه النهاردة؟": "What do you need today?",
  "كل خدمات يومك، من مكان واحد. اختار اللي تحتاجه، ووصلة معاك.": "Every service you need, in one place. Pick what you want, and Wasla is with you.",
  "شوف الخدمات": "Services",
  "ابحث عن خدمة أو منتج": "Search for a service or product",
  "ابحث عن منتج أو قسم": "Search for a product or section",
  "بحث": "Search",
  "توصيل مجاني لفترة محدودة": "Free delivery for a limited time",
  "عرض من وصلة": "A Wasla offer",
  // sectors
  "العيادات": "Clinics",
  "التمريض المنزلي": "Home nursing",
  "المطاعم": "Restaurants",
  "سوبر ماركت": "Supermarket",
  "تسوق": "Shopping",
  "الصيانة المنزلية": "Home maintenance",
  "التعليم": "Education",
  "خدمات السيارات": "Car services",
  "التوصيل": "Delivery",
  // footer
  "السياسات": "Policies",
  "الشروط": "Terms",
  "الخصوصية": "Privacy",
  "الإلغاء والاسترداد": "Cancellation and refunds"
});

const ATTRS = ["placeholder", "aria-label", "title", "alt"];

export function getLang() {
  return lang;
}

export function setLang(next) {
  lang = next === EN ? EN : AR;
  try { localStorage.setItem(STORE_KEY, lang); } catch (e) { /* ignore */ }
  applyLang();
}

const TITLES = {
  ar: "WASLA | وصلة — كل اللي محتاجه، قريب منك.",
  en: "WASLA — everything you need, close to you."
};

export function applyLang() {
  const d = document.documentElement;
  d.setAttribute("lang", lang === EN ? "en" : "ar");
  d.setAttribute("dir", lang === EN ? "ltr" : "rtl");
  d.setAttribute("data-lang", lang);
  if (document.title) document.title = TITLES[lang];
}

export function t(arabic) {
  if (lang !== EN) return arabic;
  return AR2EN[arabic] ?? arabic;
}

/** Replace known Arabic text and attributes in place, keeping whitespace intact. */
export function translateDOM(root) {
  if (lang !== EN || !root) return;
  const doc = root.ownerDocument || document;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const parent = node.parentElement;
    if (!parent || /^(SCRIPT|STYLE|TEXTAREA)$/.test(parent.tagName)) continue;
    const raw = node.nodeValue;
    const key = raw.trim();
    if (!key) continue;
    const hit = AR2EN[key];
    if (!hit) continue;
    node.nodeValue = raw.replace(key, hit);
  }
  for (const el of root.querySelectorAll("*")) {
    for (const attr of ATTRS) {
      const v = el.getAttribute(attr);
      if (!v) continue;
      const hit = AR2EN[v.trim()];
      if (hit) el.setAttribute(attr, hit);
    }
  }
}

/** Exact Arabic strings still visible inside `root` that the dictionary does not cover. */
export function arabicLeft(root) {
  if (!root) return [];
  const doc = root.ownerDocument || document;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  const left = new Set();
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const parent = node.parentElement;
    if (!parent || /^(SCRIPT|STYLE)$/.test(parent.tagName)) continue;
    const text = node.nodeValue.trim();
    if (!text) continue;
    if (!/[\u0600-\u06FF]/.test(text)) continue;
    if (AR2EN[text]) continue;
    left.add(text);
  }
  return [...left];
}

applyLang();
