// مساعد وصلة: يجيب من بياناتنا الحقيقية بس - المنتجات، الخدمات، والعروض المنشورة.
// مفيش سعر ولا عرض بيتألف هنا: لو البيانات مش موجودة، الرد بيقول كده.
import { rankItems, normalizeArabic } from "./search.js";

const AR_DIGITS = { "٠": 0, "١": 1, "٢": 2, "٣": 3, "٤": 4, "٥": 5, "٦": 6, "٧": 7, "٨": 8, "٩": 9 };

const BUDGET_WORDS = [
  [/مية|ميه|١٠٠|100/, 100],
  [/ميتين|مئتين|٢٠٠|200/, 200],
  [/تلاتمية|تلتمية|٣٠٠|300/, 300],
  [/ربعمية|أربعمية|٤٠٠|400/, 400],
  [/خمسمية|٥٠٠|500/, 500],
  [/ستمية|٦٠٠|600/, 600],
  [/سبعمية|٧٠٠|700/, 700],
  [/تمنية|٨٠٠|800/, 800],
  [/تسعمية|٩٠٠|900/, 900],
  [/ألف|الف|١٠٠٠|1000/, 1000]
];

export function toNumber(text) {
  const raw = String(text || "");
  const digits = raw.replace(/[٠-٩]/g, (d) => String(AR_DIGITS[d]));
  const plain = digits.match(/\d{2,6}/);
  if (plain) return Number(plain[0]);
  for (const [pattern, value] of BUDGET_WORDS) if (pattern.test(raw)) return value;
  return null;
}

const FILLER = ["عايز", "عاوز", "محتاج", "محتاجه", "عندكم", "عندك", "بتبيعوا", "بتعملوا", "فيه", "في", "هل", "ممكن", "أطلب", "اطلب", "اجيب", "أجيب", "لو سمحت", "من فضلك", "بدور", "بدور على"];

// "عايز شوكولاتة بلجيكي" searches for "شوكولاتة بلجيكي".
export function stripFiller(text) {
  let out = String(text || "").trim();
  for (const word of FILLER) {
    out = out.replace(new RegExp(`(^|\\s)${word}(?=\\s|$)`, "g"), " ");
  }
  return out.replace(/\s+/g, " ").trim();
}

export function detectIntent(text) {
  const q = normalizeArabic(text);
  if (!q.trim()) return "empty";
  if (/معايا|ميزانيه|ميزانية| budget|بمبلغ|عندي \d/.test(q) || /\d{2,6}/.test(q)) return "budget";
  if (/عرض|عروض|خصم|تخفيض|اوفر|أوفر/.test(q)) return "offers";
  if (/توصيل|توصلكم|منطقه|منطقة|بتغطوا|شغالين فين/.test(q)) return "coverage";
  if (/ازيك|السلام|هاي|مرحبا|اهلا/.test(q)) return "greeting";
  if (/سعر|بكام|كام/.test(q)) return "price";
  return "search";
}

const CATEGORY_HINTS = [
  { key: "market", words: ["بقاله", "سوبر", "ماركت", "بقالة", "خضار", "فاكهه", "لحمه", "فراخ", "لبن", "زيت", "رز", "سكر"] },
  { key: "food", words: ["اكل", "مطعم", "وجبه", "فطار", "غدا", "عشا", "كشري", "شاورما", "بيتزا"] },
  { key: "supplies", words: ["مستلزمات", "طبيه", "صيدليه", "ضماد", "جهاز"] }
];

function categoryOf(text) {
  const q = normalizeArabic(text);
  for (const entry of CATEGORY_HINTS) if (entry.words.some((w) => q.includes(normalizeArabic(w)))) return entry.key;
  return null;
}

function countLabel(n) {
  if (n === 1) return "صنف واحد";
  if (n === 2) return "صنفين";
  if (n >= 3 && n <= 10) return `${n} أصناف`;
  return `${n} صنف`;
}

function money(n) {
  return `${new Intl.NumberFormat("ar-EG").format(Math.round(Number(n) || 0))} ج.م`;
}

// A budget answer: the most useful basket the catalogue can actually fill, cheapest-first by value.
export function budgetPlan(budget, products) {
  const pool = (products || [])
    .filter((p) => p && p.name && Number(p.price_egp) > 0 && Number(p.stock) > 0)
    .map((p) => ({ ...p, effective: Number(p.discount_price_egp) || Number(p.price_egp) }))
    // A budget answer should look like a shopping list, not one expensive thing: cheapest
    // first fills more of the list, and the market comes before the rest.
    .sort((a, b) => (a.category === "market" ? 0 : 1) - (b.category === "market" ? 0 : 1) || a.effective - b.effective);
  const picked = [];
  let left = budget;
  // Essentials first, then spend what is left on the biggest thing that still fits.
  for (const item of pool) {
    if (picked.length >= 6) break;
    if (item.effective <= left) {
      picked.push(item);
      left -= item.effective;
    }
  }
  for (let round = 0; round < 2; round += 1) {
    const fit = pool.filter((item) => !picked.includes(item) && item.effective <= left).sort((a, b) => b.effective - a.effective)[0];
    if (!fit) break;
    picked.push(fit);
    left -= fit.effective;
  }
  picked.sort((a, b) => a.effective - b.effective);
  return { picked, left };
}

// The first questions a new customer asks are about the service, not the catalogue.
// Each answer states only what the platform really does; nothing here invents a fee or an area.
export function detectServiceTopic(text) {
  const q = normalizeArabic(text);
  if (!q) return null;
  if (/دعم|كلم حد|كلمني حد|اتواصل|التواصل مع|خدمه العملاء|شكوي|اشتكي|مشكله|واتساب|ارقم|رقم الخدمه/.test(q)) return "support";
  if (/(طلبي|الطلب|الاوردر|اوردري|طلبيتي|الطلبيه).*(فين|وصل|حاله|اتاخر|متاخر|ليه|اتقبل|اتاكد|هيوصل)|(فين|حاله|تتبع|متابعه) .*(طلبي|الطلب|الاوردر|اوردري|طلبيتي|الطلبيه)/.test(q)) return "status";
  if (/(رسوم|مصاريف|مصروفات|تكلفه|اجره|سعر|بكام|بكم|كام).*(توصيل|دليفري|ديليفري|التوصيل)|(توصيل|دليفري|ديليفري|التوصيل).*(بكام|بكم|كام|رسوم|مصاريف|تكلفه|اجره|ببلاش|مجاني|فري)/.test(q)) return "fee";
  if (/كاش|نقدا|نقدي|ادفع|الدفع|دفع|فيزا|كارت|اونلاين|عند الاستلام|فودافون كاش|انستا باي/.test(q)) return "cash";
  if (/توصل|توصيل|توصلوا|دليفري|ديليفري|منطقه|مناطق|بتغطوا|شغالين فين|بتخدموا|بتشتغلوا فين/.test(q)) return "areas";
  return null;
}

const PLACE_STOP = new Set(["هل", "بتوصلوا", "توصلوا", "بتوصل", "توصل", "توصيل", "التوصيل", "لحد", "الي", "الى", "لل", "في", "فى", "عندكم", "عندك", "ممكن", "دليفري", "ديليفري", "منطقه", "مناطق", "المنطقه", "انتو", "بتغطوا", "شغالين", "فين", "ايه", "اي", "من", "علي", "على", "و", "ل"]);

function areaAnswer(q, areas) {
  const names = [...new Set((areas || []).map((a) => String(a?.name || "").trim()).filter(Boolean))];
  if (!names.length) {
    return { reply: "مش قدامي قايمة مناطق التوصيل من هنا دلوقتي، فمش هأكدلك منطقة معينة. اضغط «كلم حد من الدعم» تحت واسأل عن منطقتك قبل ما تطلب.", cards: [] };
  }
  const nq = normalizeArabic(q);
  const words = nq.split(" ").filter(Boolean);
  const hit = names.find((n) => {
    const nn = normalizeArabic(n).replace(/^ال/, "");
    return nn && (nq.includes(nn) || nq.includes("ال" + nn));
  });
  if (hit) return { reply: `أيوه، «${hit}» من مناطق التوصيل المسجلة. رسوم التوصيل بتظهر لك في السلة قبل ما تأكد الطلب.`, cards: [] };
  const asked = words.filter((w) => !PLACE_STOP.has(w) && w.length > 2);
  const list = names.slice(0, 15).join("، ");
  const tail = names.length > 15 ? " وغيرها." : ".";
  if (asked.length) {
    return { reply: `مش لاقي «${asked.join(" ")}» في مناطق التوصيل المسجلة عندي، فمش هأكدلك إننا بنوصلها. المناطق المسجلة: ${list}${tail} لو مكانك مش فيها، اضغط «كلم حد من الدعم» تحت واسأل قبل ما تطلب.`, cards: [] };
  }
  return { reply: `مناطق التوصيل المسجلة: ${list}${tail} لو مكانك مش فيها، اضغط «كلم حد من الدعم» تحت واسأل قبل ما تطلب.`, cards: [] };
}

function serviceAnswer(topic, q, data) {
  if (topic === "areas") return areaAnswer(q, data?.areas);
  if (topic === "fee") {
    return { reply: "رسوم التوصيل بيحددها كل متجر، فمفيش رقم واحد أقوله. الرسوم بتظهر لك في السلة قبل ما تأكد الطلب، وبتدفعها نقدًا للمندوب مع الطلب. لو المتجر مش حاطط رقم، الرسوم بتبقى بالاتفاق معاه.", cards: [] };
  }
  if (topic === "cash") {
    return { reply: "الدفع عند الاستلام نقدًا للمندوب: سعر الطلب مع رسوم التوصيل. مفيش دفع أونلاين ولا كارت ولا بتدفع حاجة على وصلة قبل ما الطلب يوصلك.", cards: [] };
  }
  if (topic === "status") {
    return { reply: "حالة طلبك بتلاقيها في «طلباتي» من الشريط اللي تحت. لو لسه مش جديد أو اتأخر عن اللي اتوقعته، اضغط «كلم حد من الدعم» تحت وقول رقم الطلب.", cards: [] };
  }
  return { reply: "اضغط «كلم حد من الدعم» تحت وهتوصل للدعم مباشرة. لو بخصوص طلب، قول رقم الطلب.", cards: [] };
}

export function answer(text, data) {
  const products = data?.products || [];
  const services = data?.services || [];
  const offers = data?.offers || [];
  const intent = detectIntent(text);
  const q = String(text || "").trim();

  if (intent === "empty") {
    return { reply: "اكتب اللي محتاجه: حاجة معينة، ميزانية، أو عايز تشوف العروض.", cards: [] };
  }

  if (intent === "greeting") {
    return { reply: "أهلاً بيك في وصلة. أقدر أدوّر لك على منتج أو خدمة بسعرها الحقيقي، أو أقولك تجيب إيه بميزانيتك.", cards: [] };
  }

  const serviceTopic = detectServiceTopic(q);
  if (serviceTopic) return serviceAnswer(serviceTopic, q, data);

  if (intent === "coverage") {
    return { reply: "مناطق التوصيل مش متاحة للعرض من هنا دلوقتي، فمش هأدّعي إني أعرفها. اتأكد من صفحة التوصيل أو كلّم الدعم.", cards: [] };
  }

  if (intent === "offers") {
    // An offer only counts when something orderable is behind it: a published product or a service
    // with an approved provider. A slogan or an announcement is not an offer.
    const named = [
      ...products.filter((p) => p && p.name).map((p) => String(p.name)),
      ...services.filter((s) => s && s.name).map((s) => String(s.name))
    ].filter((name) => name.trim().length >= 3);
    const backed = (text) => { const t = String(text); return named.some((name) => t.includes(name)); };
    const live = offers.filter((o) => o && o.text && o.active !== false && backed(o.text));
    if (!live.length) return { reply: "مفيش عروض بسعرها متاحة على وصلة دلوقتي. اللي بينزل عرض وراه صنف أو خدمة متاحة بيظهر هنا.", cards: [] };
    return {
      reply: "دي العروض المنشورة حالياً. مش كلها فيها خصم بسعر، فمش هأحسب لك رقم من عندي:",
      cards: live.map((o) => ({ name: String(o.text).replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu, "").trim(), meta: "عرض منشور", price: null }))
    };
  }

  const budget = intent === "budget" ? toNumber(q) : null;
  if (budget) {
    const { picked, left } = budgetPlan(budget, products);
    if (!picked.length) {
      return { reply: `مفيش حاجة في الكتالوج بسعر ${money(budget)} أو أقل دلوقتي. الأرخص المتاح أعلى من كده، ومش هألف لك سعر.`, cards: [] };
    }
    return {
      reply: `بـ${money(budget)} تقدر تجيب ${countLabel(picked.length)} من اللي متاح فعلاً، وتفضل معاك ${money(left)}. دي الأصناف بسعرها المسجل:`,
      cards: picked.map((p) => ({ name: p.name, price: p.effective, meta: p.category === "food" ? "مطاعم" : p.category === "supplies" ? "مستلزمات" : "سوبر ماركت" }))
    };
  }

  // A named thing: search products first, then services, and say which one answered.
  // The filler words of a sentence must not become part of the search term.
  const term = stripFiller(q);
  const prodHits = rankItems(term, products.filter((p) => Number(p.stock) > 0), (p) => [p.name, p.keywords || []], { limit: 5, fuzzy: true });
  const svcHits = rankItems(term, services, (s) => [s.name, s.keywords || []], { limit: 5, fuzzy: true });
  const cards = [
    ...prodHits.map(({ item, score }) => ({ name: item.name, price: Number(item.discount_price_egp) || Number(item.price_egp), meta: score >= 50 ? "منتج متاح" : "أقرب منتج", score })),
    ...svcHits.map(({ item, score }) => ({ name: item.name, price: Number(item.price_egp) || null, meta: score >= 50 ? "خدمة" : "أقرب خدمة", score }))
  ].sort((a, b) => b.score - a.score).slice(0, 6);

  if (!cards.length) {
    return { reply: `مفيش حاجة اسمها "${term || q}" في الكتالوج، ومفيش حاجة قريبة منها. جرّب كلمة تانية أو اختار قسم من الأقسام.`, cards: [] };
  }
  const exact = cards.some((c) => c.score >= 50);
  return {
    reply: exact ? "دي اللي عندنا بالاسم ده، بسعرها المسجل:" : "مفيش حاجة مطابقة بالظبط. دي أقرب حاجة عندنا:",
    cards: cards.map(({ name, price, meta }) => ({ name, price, meta }))
  };
}
