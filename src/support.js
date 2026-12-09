// The smart support page: a short list of the problems people have most often, each answered from the
// signed-in user's own orders and the stores' real fees. Nothing here is typed by hand per user.
// The functions are pure so a test can feed them orders and read the answer.

import { statusLabel, formatEGP } from "./domain.js";

export const SUPPORT_CASES = Object.freeze([
  { key: "where", title: "فين طلبي؟" },
  { key: "cancel", title: "عايز ألغي طلبي" },
  { key: "return", title: "مرتجع أو استرجاع" },
  { key: "fees", title: "رسوم التوصيل" },
  { key: "merchant", title: "التاجر مش بيرد" },
  { key: "payment", title: "مشكلة في الدفع" }
]);

export const TICKET_STATUS_LABEL = Object.freeze({ open: "مفتوحة", answered: "اتردّ عليها", closed: "اتقفلت" });

const DONE = new Set(["done", "delivered"]);
const ENDED = new Set(["done", "delivered", "cancelled"]);
// The same rule the database enforces in customer_cancel_order_v2 and the orders page shows its button for.
const SELF_CANCEL = new Set(["new"]);
const WAIT_MINUTES = 30;

function ageMinutes(value, now) {
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return null;
  return Math.max(0, Math.round((now - time) / 60000));
}

// Egyptian Arabic counts to ten take a plural, and one and two have their own words.
function count(n, one, two, few, many) {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n <= 10) return `${n} ${few}`;
  return `${n} ${many}`;
}

export function ageText(minutes) {
  if (minutes === null || minutes === undefined) return "";
  if (minutes < 1) return "دلوقتي";
  if (minutes < 60) return "من " + count(minutes, "دقيقة", "دقيقتين", "دقايق", "دقيقة");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return "من " + count(hours, "ساعة", "ساعتين", "ساعات", "ساعة");
  return "من " + count(Math.floor(hours / 24), "يوم", "يومين", "أيام", "يوم");
}

function pick(order, now) {
  return {
    id: order.id,
    ref: String(order.ref || ""),
    status: order.status,
    statusText: statusLabel(order.status),
    sector: order.sector,
    ageMin: ageMinutes(order.created_at, now),
    createdAt: order.created_at,
    due: Number(order.payment_due_egp) || 0,
    paymentStatus: order.payment_status || "",
    fee: order.sector === "store" && order.delivery_fee_egp != null ? Number(order.delivery_fee_egp) || 0 : null
  };
}

const NO_ACCOUNT = "سجّل دخولك عشان نعرض طلباتك هنا. الطلبات بتظهر لصاحب الحساب بس.";
const NO_ORDERS = "مفيش طلبات على حسابك لحد دلوقتي. أول ما تطلب هتلاقي حالته هنا.";

/**
 * ctx: { signedIn, orders, storeFees, now }
 * returns { key, title, lines, orders:[{...order, canCancel?}], needsLogin, empty, ticketCategory, fees }
 */
export function buildSupportCase(key, ctx = {}) {
  const now = Number.isFinite(ctx.now) ? ctx.now : Date.now();
  const signedIn = Boolean(ctx.signedIn);
  const all = (Array.isArray(ctx.orders) ? ctx.orders : []).map((o) => pick(o, now));
  const meta = SUPPORT_CASES.find((c) => c.key === key) || { key, title: "" };
  const base = { key, title: meta.title, lines: [], orders: [], needsLogin: false, empty: false, ticketCategory: key, fees: [] };

  if (key === "fees") {
    const stores = Array.isArray(ctx.storeFees) ? ctx.storeFees : [];
    const free = stores.filter((s) => !(Number(s.delivery_fee_egp) > 0));
    const paid = stores.filter((s) => Number(s.delivery_fee_egp) > 0);
    base.lines.push("رسوم التوصيل بيحددها كل متجر، وبتظهر في السلة قبل ما تأكد الطلب، وبتتدفع كاش للمندوب عند الاستلام.");
    base.lines.push("لو المتجر لسه محددش رقم، الرسوم بتبقى بالاتفاق معاه.");
    base.fees = stores.map((s) => ({ name: String(s.display_name), fee: Number(s.delivery_fee_egp) || 0 }));
    if (stores.length) {
      if (paid.length) base.lines.push(`المتاجر اللي ليها رسوم دلوقتي: ${paid.map((s) => `${s.display_name} (${formatEGP(Number(s.delivery_fee_egp))})`).join("، ")}.`);
      if (free.length) base.lines.push(`الرسوم بالاتفاق دلوقتي: ${free.map((s) => s.display_name).join("، ")}.`);
    } else {
      base.lines.push("مش قادرين نحمّل رسوم المتاجر دلوقتي. الرسوم الأكيدة بتظهر في السلة.");
    }
    if (signedIn) {
      const lastStore = all.find((o) => o.sector === "store" && o.fee !== null);
      if (lastStore) base.lines.push(`آخر طلب متجر ليك (${lastStore.ref}): ${lastStore.fee > 0 ? "رسوم التوصيل " + formatEGP(lastStore.fee) : "رسوم التوصيل بالاتفاق"}.`);
    }
    return base;
  }

  if (key === "payment") {
    base.lines.push("الدفع كله كاش عند الاستلام: بتدفع للمندوب وقت التسليم، ومفيش دفع إلكتروني جوه وصلة.");
    base.lines.push("لو المبلغ المطلوب منك مختلف عن اللي ظهر في السلة، أو حصل خلاف وقت الاستلام، ابعت لنا رقم الطلب وهنراجعه معاك.");
    if (!signedIn) { base.needsLogin = true; base.lines.push(NO_ACCOUNT); return base; }
    const last = all.find((o) => o.status !== "cancelled");
    if (last) {
      base.orders = [last];
      base.lines.push(last.due > 0
        ? `آخر طلب (${last.ref}): المطلوب عند الاستلام ${formatEGP(last.due)}.`
        : `آخر طلب (${last.ref}): مفيش مبلغ مسجّل لسه.`);
    } else base.lines.push(NO_ORDERS);
    return base;
  }

  if (!signedIn) { base.needsLogin = true; base.lines.push(NO_ACCOUNT); return base; }

  if (key === "where") {
    if (!all.length) { base.empty = true; base.lines.push(NO_ORDERS); return base; }
    base.orders = all.slice(0, 3);
    base.lines.push(all.length > 3 ? "دي آخر ٣ طلبات. الباقي في «طلباتي»." : "دي حالة طلباتك دلوقتي.");
    return base;
  }

  if (key === "cancel") {
    const cancellable = all.filter((o) => SELF_CANCEL.has(o.status));
    const running = all.filter((o) => !ENDED.has(o.status) && !SELF_CANCEL.has(o.status));
    base.orders = cancellable.map((o) => ({ ...o, canCancel: true })).concat(running.map((o) => ({ ...o, canCancel: false })));
    if (cancellable.length) base.lines.push("تقدر تلغي الطلب بنفسك طول ما هو «طلب جديد»، قبل ما المتجر يقبله.");
    if (running.length) base.lines.push("الطلب اللي المتجر قبله أو بدأ يجهزه مبيتلغيش بالإلغاء الذاتي: اكتب لنا رقم الطلب من «مش لاقي حاجتي» وهنتابع مع المتجر.");
    if (!cancellable.length && !running.length) { base.empty = true; base.lines.push(all.length ? "مفيش طلب شغال دلوقتي تلغيه. كل طلباتك اتسلمت أو اتلغت." : NO_ORDERS); }
    return base;
  }

  if (key === "return") {
    base.lines.push("لو استلمت منتج تالف أو مختلف عن طلبك، اختار الطلب واكتب المشكلة، وهنتابع مع المتجر. الدفع كاش، فمفيش استرداد إلكتروني.");
    const delivered = all.filter((o) => DONE.has(o.status));
    base.orders = delivered.slice(0, 3);
    if (!delivered.length) { base.empty = true; base.lines.push(all.length ? "مفيش طلب اتسلم لحد دلوقتي." : NO_ORDERS); }
    return base;
  }

  if (key === "merchant") {
    const waiting = all.filter((o) => SELF_CANCEL.has(o.status));
    const late = waiting.filter((o) => (o.ageMin ?? 0) >= WAIT_MINUTES);
    base.orders = (late.length ? late : waiting).slice(0, 3);
    if (late.length) base.lines.push(`في طلب لسه «طلب جديد» والمتجر ما قبلهوش بقاله ${WAIT_MINUTES} دقيقة أو أكتر. ابلغنا وهنتواصل مع التاجر، أو الغي الطلب لو مش عايز تستنى.`);
    else if (waiting.length) base.lines.push(`طلبك لسه «طلب جديد» ومعدّاش ${WAIT_MINUTES} دقيقة. المتاجر عادةً بتقبل في الفترة دي. لو اتأخر، ابلغنا من هنا.`);
    else { base.empty = true; base.lines.push(all.length ? "مفيش طلب مستني رد المتجر دلوقتي." : NO_ORDERS); }
    return base;
  }

  return base;
}

export function categoryLabel(key) {
  return ({ where: "فين طلبي", cancel: "إلغاء", return: "مرتجع", fees: "رسوم التوصيل", merchant: "التاجر مش بيرد", payment: "الدفع", other: "تاني" })[key] || "تاني";
}
