// «اطلب أي حاجة في شبين»: the customer asks for anything, from any shop, by text, photo or voice note.
// The request gets its own number, the team prices it, and the customer follows it like an order.
import { escapeHTML, formatEGP, formatDate } from "./domain.js";

export const CUSTOM_STATUS_LABEL = Object.freeze({
  new: "وصلنا طلبك وبنحدد السعر",
  quoted: "السعر جاهز — محتاجين موافقتك",
  accepted: "سجلنا موافقتك على السعر",
  confirmed: "الطلب اتأكد وهنبدأ التنفيذ",
  bought: "اشتريناه وبنجهزه للتوصيل",
  out_for_delivery: "خرج مع المندوب",
  delivered: "وصل لباب البيت",
  closed: "الطلب اتقفل",
  cancelled: "اتلغى",
  refused: "مرفوض — كلمنا لو ده مش صح"
});

// The recording lives outside the rendered state so a re-render does not throw it away.
export const customDraft = { audioBlob: null, audioSeconds: 0, recording: false, recorder: null, startedAt: 0, pending: null };
// A chosen photo has to survive a re-render: the <input type=file> is rebuilt every time the modal
// draws again, and its selection goes with it. The File objects live here instead.
export function customPhotos() {
  const files = customDraft.pending?.files;
  return Array.isArray(files) ? files.slice(0, 2) : [];
}

export function addCustomPhotos(picked) {
  const next = customPhotos().concat(Array.from(picked || []));
  customDraft.pending = { ...(customDraft.pending || {}), files: next.slice(0, 2) };
  return customPhotos();
}

export function photoStateLabel() {
  const files = customPhotos();
  if (!files.length) return "مفيش صورة";
  return files.map((file, i) => "صورة " + (i + 1) + (file && file.name ? ": " + file.name : "")).join(" · ");
}


export function customRequestCard() {
  return '<section class="ops-section custom-cta">' +
    '<div class="section-heading"><div><span class="eyebrow">مش لاقي اللي بتدور عليه؟</span><h2>اطلب أي حاجة في شبين</h2></div></div>' +
    '<p class="ops-muted">اكتب أو ابعت صورة أو فويس نوت لأي حاجة محتاجها، حتى من محل مش على وصلة. فريقنا بيرجعلك بالسعر والتوصيل قبل ما ننفذ.</p>' +
    '<button class="btn btn-primary btn-block" data-action="open-custom-request">اطلب أي حاجة</button>' +
    '</section>';
}

export function customRequestModal(state) {
  const recording = customDraft.recording;
  const pending = customDraft.pending || {};
  const canRecord = typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
  const recorded = customDraft.audioBlob ? customDraft.audioSeconds : 0;
  return `
    <div class="modal-backdrop" data-action="backdrop">
      <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="cq-title">
        <button class="modal-close" data-action="close-modal" aria-label="إغلاق">×</button>
        <span class="eyebrow">اطلب أي حاجة</span>
        <h2 id="cq-title">اكتب اللي محتاجه</h2>
        <p class="modal-subtitle">أي حاجة في شبين، حتى من محل مش على وصلة. بنسعّرها ونرجعلك قبل ما ننفذ.</p>
        <form data-form="custom-request" novalidate>
          <label>محتاج إيه؟
            <textarea name="body" required minlength="4" maxlength="800" rows="3" placeholder="مثال: شاحن آيفون من محل الموبايلات اللي في شارع الجمهورية">${escapeHTML(String(pending.body || ""))}</textarea>
          </label>
          <div class="custom-file-row">
            <span class="custom-file-label">صور (اختياري، حتى صورتين)</span>
            <div class="custom-file-actions">
              <label class="btn btn-outline btn-small custom-file-btn">
                <input name="photos" type="file" accept="image/*" multiple hidden>
                <span>اختار صورة</span>
              </label>
              <span class="ops-muted" data-photo-state>${photoStateLabel()}</span>
            </div>
          </div>
          <div class="custom-voice">
            <span class="custom-voice-label">فويس نوت (اختياري)</span>
            <div class="custom-voice-row">
              <button class="btn btn-outline btn-small" type="button" data-action="${recording ? "stop-custom-voice" : "record-custom-voice"}">${recording ? "وقف التسجيل" : "سجل فويس"}</button>
              <span class="ops-muted" data-voice-state>${recording ? "بنسجل..." : recorded ? "مسجل " + recorded + " ثانية" : "اضغط وسجل طلبك بصوتك"}</span>
            </div>
            <input name="voice_file" type="file" accept="audio/*" hidden>
            ${canRecord ? "" : '<label class="btn btn-outline btn-small custom-file-btn"><input name="voice_file_fallback" type="file" accept="audio/*" hidden><span>ارفع ملف صوت</span></label>'}
          </div>
          <label>المنطقة
            <input name="area" type="text" maxlength="60" placeholder="مثال: شبين القناطر" value="${escapeHTML(String(pending.area || ""))}">
          </label>
          <label>العنوان أو أقرب علامة
            <input name="address" type="text" maxlength="120" placeholder="الشارع أو المكان اللي نسلم فيه" value="${escapeHTML(String(pending.address || ""))}">
          </label>
          <p class="custom-fee">التوصيل: بنحدده مع السعر قبل التنفيذ، ومش بننفذ حاجة قبل ما توافق.</p>
          ${state.user ? "" : '<p class="ops-muted custom-auth-note">اكتب طلبك براحتك. هنسألك تسجل دخول لحظة الإرسال بس، وكل اللي كتبته هيفضل زي ما هو.</p>'}
          ${pending.files && pending.files.length ? `<p class="ops-muted">الصورة اللي اخترتها محفوظة (${pending.files.length}).</p>` : ""}
          <button class="btn btn-primary btn-block" type="submit" ${state.busy ? "disabled" : ""}>${state.busy ? "بيتبعت..." : "ابعت الطلب"}</button>
        </form>
      </section>
    </div>
  `;
}

export function customRequestTracker(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return "";
  const cards = list.map(function (r) {
    const status = (String(r.status) === "new" && r.seen_at) ? "شافه فريقنا وبيحدد السعر" : (CUSTOM_STATUS_LABEL[r.status] || "قيد المتابعة");
    const total = r.price_egp == null ? "" :
      '<div class="custom-figures"><span>' + escapeHTML(formatEGP(Number(r.price_egp) || 0)) + '</span>' +
      '<small>توصيل ' + escapeHTML(formatEGP(Number(r.delivery_fee_egp) || 0)) + '</small></div>';
    const quoted = String(r.status) === "quoted";
    const addressBox = quoted ?
      '<label class="custom-address">العنوان أو أقرب علامة (مطلوب قبل الموافقة)' +
      '<input name="custom-address" type="text" maxlength="120" value="' + escapeHTML(String(r.address || "")) + '" placeholder="الشارع أو المكان اللي نسلم فيه"></label>' : "";
    const actions = quoted ?
      '<div class="custom-actions">' +
      '<button class="btn btn-primary btn-small" data-action="custom-accept" data-request-id="' + escapeHTML(String(r.id || "")) + '">موافق على السعر</button>' +
      '<button class="btn btn-outline btn-small" data-action="custom-decline" data-request-id="' + escapeHTML(String(r.id || "")) + '">مش موافق</button>' +
      '</div>'
      : (["new", "accepted", "confirmed"].includes(String(r.status)) ?
        '<div class="custom-actions"><button class="btn btn-outline btn-small" data-action="custom-cancel-mine" data-request-id="' + escapeHTML(String(r.id || "")) + '">إلغاء الطلب</button></div>' : "");
    return '<article class="custom-row is-' + escapeHTML(String(r.status)) + '" id="custom-req-' + escapeHTML(String(r.ref || "")) + '">' +
      '<div class="custom-row-head"><strong dir="ltr">' + escapeHTML(String(r.ref || "")) + '</strong>' +
      '<span class="status-pill">' + escapeHTML(String(status)) + '</span>' +
      '<small>' + escapeHTML(formatDate(r.created_at)) + '</small></div>' +
      '<p class="custom-body">' + escapeHTML(String(r.body || "")) + '</p>' +
      (r.quote_note ? '<p class="ops-muted">' + escapeHTML(String(r.quote_note)) + '</p>' : "") +
      total +
      addressBox +
      actions +
      '</article>';
  }).join("");
  return '<section class="ops-section custom-tracker" id="custom-tracker">' +
    '<div class="section-heading"><div><span class="eyebrow">اطلب أي حاجة</span><h2>طلباتي الخاصة</h2></div></div>' +
    '<div class="custom-list">' + cards + '</div></section>';
}
