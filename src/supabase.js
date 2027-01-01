import { CONFIG } from "./config.js";
import { shrinkProductPhoto } from "./image-shrink.js";
import { validateRoadmapUpdate, patientFileDeniedMessage } from "./domain.js";
import { normalizeEgyptianPhone, resolveAuthIdentifier, toWaslaAuthEmail } from "./auth-utils.js";
import { fetchTextWithTimeout } from "./network.js";

const SESSION_KEY = "wasla.auth.session.v1";
const PENDING_CONSENT_KEY = "wasla.pending-consent.v1";
const OAUTH_VERIFIER_KEY = "wasla.auth.google-pkce-verifier.v1";
const HEALTH_CONSENT_VERSION = "draft-2026-11-24.2";
const PRODUCT_SELECT = "id,name,price_egp,discount_price_egp,stock,category,merchant_id,aisle,unit,sold_by,weight_step_g,options,keywords,image_url,created_at";
const POLICY_VERSION = "draft-2026-11-24.2";

const API_ROOT = CONFIG.supabaseUrl.replace(/\/$/, "");

let refreshInFlight = null;

function assertLiveWritesAllowed(action) {
  if (CONFIG.isPublicPreview) {
    throw new Error(`هذه نسخة معاينة؛ ${action} متوقف حتى لا نكتب بيانات تجريبية في قاعدة البيانات الحية.`);
  }
}

function getStoredSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    localStorage.removeItem(SESSION_KEY);
    return null;
  }
}

function saveSession(session) {
  if (!session?.access_token || !session?.refresh_token) {
    localStorage.removeItem(SESSION_KEY);
    return null;
  }

  const normalized = {
    ...session,
    expires_at: session.expires_at
      ?? Math.floor(Date.now() / 1000) + Number(session.expires_in ?? 3600)
  };

  localStorage.setItem(SESSION_KEY, JSON.stringify(normalized));
  return normalized;
}

function clearSession() {
  localStorage.removeItem(SESSION_KEY);
}

const PENDING_CLEANUP_KEY = "wasla.pending-file-cleanup.v1";

function readPendingCleanups() {
  try { const list = JSON.parse(localStorage.getItem(PENDING_CLEANUP_KEY) || "[]"); return Array.isArray(list) ? list : []; } catch { return []; }
}

function writePendingCleanups(list) {
  try { if (list.length) localStorage.setItem(PENDING_CLEANUP_KEY, JSON.stringify(list.slice(-20))); else localStorage.removeItem(PENDING_CLEANUP_KEY); } catch { /* storage unavailable */ }
}

// Deletes through the Storage API, then verifies by LISTING the folder (a POST, never served from a CDN cache).
// Returns true only when the listing succeeds and the file is not in it.
async function removeUploadedPrescriptionFile(token, path) {
  const headers = { apikey: CONFIG.supabasePublishableKey, Authorization: `Bearer ${token}` };
  const [folder, name] = String(path).split("/");
  try {
    await fetch(`${API_ROOT}/storage/v1/object/prescriptions/${path}`, { method: "DELETE", headers });
    const listed = await fetch(`${API_ROOT}/storage/v1/object/list/prescriptions`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ prefix: folder, limit: 100 }) });
    if (!listed.ok) return false;
    const items = await listed.json();
    return Array.isArray(items) && !items.some((item) => item?.name === name);
  } catch {
    return false;
  }
}

async function request(path, options = {}) {
  const {
    method = "GET",
    body,
    token = null,
    headers = {},
    cache = "no-store"
  } = options;

  const requestHeaders = {
    apikey: CONFIG.supabasePublishableKey,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    Accept: "application/json",
    ...headers
  };

  if (body !== undefined) {
    requestHeaders["Content-Type"] = "application/json";
  }

  let response;
  let raw;
  try {
    const result = await fetchTextWithTimeout(`${API_ROOT}${path}`, {
      method,
      headers: requestHeaders,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache
    });
    response = result.response;
    raw = result.text;
  } catch (error) {
    if (error?.code === "WASLA_REQUEST_TIMEOUT") {
      throw new Error("استغرق الاتصال بالخدمة وقتًا أطول من المتوقع. أعد المحاولة.");
    }
    throw new Error("تعذر الاتصال بالخدمة. تحقق من الإنترنت ثم أعد المحاولة.");
  }
  let data = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = { message: raw };
    }
  }

  if (!response.ok) {
    const message = data?.msg || data?.message || data?.error_description || data?.error;
    if (response.status === 401) {
      throw new Error("انتهت جلسة الدخول. سجل الدخول مرة أخرى.");
    }
    if (response.status === 409) {
      throw new Error("البيانات مسجلة بالفعل.");
    }
    throw new Error(message || "تعذر تنفيذ العملية. حاول مرة أخرى.");
  }

  return data;
}

// The founder's "preview as customer" mode asks every request to go out as a visitor, without touching the saved session.
let anonymousView = false;
export function setAnonymousView(on) { anonymousView = Boolean(on); }

async function getValidSession() {
  if (anonymousView) return null;
  let session = getStoredSession();
  if (!session) return null;

  const expiresAt = Number(session.expires_at ?? 0);
  if (expiresAt > Math.floor(Date.now() / 1000) + 90) return session;
  if (!session.refresh_token) {
    clearSession();
    return null;
  }

  if (!refreshInFlight) {
    refreshInFlight = request("/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      body: { refresh_token: session.refresh_token }
    })
      .then((nextSession) => saveSession(nextSession))
      .catch(() => {
        clearSession();
        return null;
      })
      .finally(() => {
        refreshInFlight = null;
      });
  }

  session = await refreshInFlight;
  return session;
}

async function authRequest(path, body) {
  return request(path, { method: "POST", body });
}

export const SIGN_IN_DENIED = "الرقم أو البريد الإلكتروني أو كلمة المرور مش صح. راجع البيانات وجرّب تاني.";

export function signInMessage(error) {
  const text = String(error?.message || "");
  if (/invalid login credentials|invalid_credentials|invalid_grant|user not found|email not confirmed|email_not_confirmed/i.test(text)) return SIGN_IN_DENIED;
  if (/captcha/i.test(text)) return "التحقق الأمني مش مكتمل. أكمله وجرّب تاني.";
  if (/rate limit|too many requests|over_email_send_rate_limit|over_request_rate_limit/i.test(text)) return "محاولات كتير في وقت قصير. استنى شوية وجرّب تاني.";
  if (/[\u0600-\u06FF]/.test(text)) return text;
  return "تعذر تسجيل الدخول دلوقتي. جرّب تاني بعد شوية.";
}

// The real address on a phone account, returned only when the password matches it.
async function recoveryEmailForPhone(identifier, password) {
  try {
    const found = await request("/rest/v1/rpc/wasla_login_email", {
      method: "POST",
      body: { p_phone: identifier, p_password: password }
    });
    return typeof found === "string" && found.includes("@") ? found : null;
  } catch {
    return null;
  }
}

export const authApi = {
  getSession: getStoredSession,

  // Used by the live notification channel, which needs a current token to open its socket.
  async getAccessToken() {
    const session = await getValidSession();
    return session?.access_token || "";
  },

  async getAuthSettings() {
    return request("/auth/v1/settings");
  },

  async getUser() {
    const session = await getValidSession();
    if (!session?.access_token) return null;

    try {
      return await request("/auth/v1/user", { token: session.access_token });
    } catch (error) {
      if (String(error.message).includes("انتهت جلسة")) clearSession();
      throw error;
    }
  },

  async signIn(identifier, password, captchaToken = "") {
    const resolved = resolveAuthIdentifier(identifier);
    if (!resolved) throw new Error("أدخل رقم موبايل مصري صحيحًا أو بريدًا إلكترونيًا صحيحًا.");
    const email = toWaslaAuthEmail(identifier);
    if (!email) throw new Error("بيانات الدخول غير صحيحة.");
    let result;
    try {
      result = await authRequest("/auth/v1/token?grant_type=password", {
        email,
        password,
        ...(captchaToken ? { gotrue_meta_security: { captcha_token: captchaToken } } : {})
      });
    } catch (error) {
      // An account that signed up by phone and gave a real email signs in with that email.
      const realEmail = resolved.type === "phone" ? await recoveryEmailForPhone(identifier, password) : null;
      if (!realEmail) throw new Error(signInMessage(error));
      try {
        result = await authRequest("/auth/v1/token?grant_type=password", {
          email: realEmail,
          password
        });
      } catch (retryError) {
        throw new Error(signInMessage(retryError));
      }
    }
    saveSession(result);
    return result;
  },

  async signUp({ identifier, email, password, fullName, phone, contactEmail, captchaToken = "" }) {
    assertLiveWritesAllowed("إنشاء الحسابات");
    // Keep the previous email + phone signup contract working for callers and existing tests.
    const signupIdentifier = identifier ?? email;
    const resolved = resolveAuthIdentifier(signupIdentifier);
    if (!resolved) throw new Error("أدخل رقم موبايل مصري صحيحًا أو بريدًا إلكترونيًا صحيحًا.");
    const phoneInput = resolved.type === "phone" ? signupIdentifier : phone;
    const normalizedPhone = phoneInput ? normalizeEgyptianPhone(phoneInput) : null;
    if (phoneInput && !normalizedPhone) throw new Error("رقم الموبايل يجب أن يكون رقمًا مصريًا صحيحًا.");
    const localPhone = normalizedPhone ? `0${normalizedPhone.slice(3)}` : "";
    const recoveryEmail = String(contactEmail ?? (resolved.type === "email" ? signupIdentifier : "") ?? "").trim().toLowerCase();
    if (recoveryEmail && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(recoveryEmail)) {
      throw new Error("البريد الإلكتروني للاستعادة غير صحيح.");
    }
    const data = {
      full_name: String(fullName).trim(),
      ...(localPhone ? { phone: localPhone } : {}),
      ...(recoveryEmail ? { contact_email: recoveryEmail } : {}),
      terms_version: POLICY_VERSION,
      privacy_version: POLICY_VERSION,
      consent_accepted_at: new Date().toISOString()
    };
    const authEmail = toWaslaAuthEmail(signupIdentifier);
    if (!authEmail) throw new Error("بيانات التسجيل غير صحيحة.");
    const result = await authRequest("/auth/v1/signup", {
      email: authEmail,
      password,
      data,
      ...(captchaToken ? { gotrue_meta_security: { captcha_token: captchaToken } } : {})
    });

    if (result?.access_token && result?.refresh_token) {
      saveSession(result);
    }
    return { ...result, identifier_type: resolved.type };
  },

  async signInWithGoogle() {
    if (!globalThis.crypto?.subtle || !globalThis.crypto?.getRandomValues) {
      throw new Error("المتصفح لا يدعم تسجيل Google الآمن. حدّث المتصفح.");
    }
    const bytes = new Uint8Array(32);
    globalThis.crypto.getRandomValues(bytes);
    const verifier = btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
    const digest = await globalThis.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(verifier)
    );
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
    sessionStorage.setItem(OAUTH_VERIFIER_KEY, verifier);
    const redirectTo = window.location.origin + window.location.pathname + window.location.search;
    const query = new URLSearchParams({
      provider: "google",
      redirect_to: redirectTo,
      code_challenge: challenge,
      code_challenge_method: "s256"
    });
    window.location.assign(`${API_ROOT}/auth/v1/authorize?${query}`);
  },

  async linkGoogle() {
    // Signed-in users attach their own Google account. Supabase requires manual linking to be enabled
    // and refuses to attach a Google identity that already belongs to another user.
    if (!globalThis.crypto?.subtle || !globalThis.crypto?.getRandomValues) {
      throw new Error("المتصفح لا يدعم ربط Google الآمن. حدّث المتصفح.");
    }
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const bytes = new Uint8Array(32);
    globalThis.crypto.getRandomValues(bytes);
    const verifier = btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
    sessionStorage.setItem(OAUTH_VERIFIER_KEY, verifier);
    const query = new URLSearchParams({
      provider: "google",
      redirect_to: window.location.origin + window.location.pathname + window.location.search,
      code_challenge: challenge,
      code_challenge_method: "s256",
      skip_http_redirect: "true"
    });
    let result;
    try {
      result = await request(`/auth/v1/user/identities/authorize?${query}`, { token: session.access_token });
    } catch (error) {
      sessionStorage.removeItem(OAUTH_VERIFIER_KEY);
      throw error;
    }
    if (!result?.url) {
      sessionStorage.removeItem(OAUTH_VERIFIER_KEY);
      throw new Error("تعذر بدء ربط Google. تأكد أن الربط مفعّل ثم أعد المحاولة.");
    }
    window.location.assign(result.url);
  },

  async acceptOAuthFromUrl() {
    const url = new URL(window.location.href);
    const code = url.searchParams.get("code");
    if (!code) {
      const error = url.searchParams.get("error_description") || url.searchParams.get("error");
      if (error) {
        url.searchParams.delete("error");
        url.searchParams.delete("error_description");
        url.searchParams.delete("error_code");
        window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
        return { error };
      }
      return { ok: false };
    }

    const verifier = sessionStorage.getItem(OAUTH_VERIFIER_KEY);
    sessionStorage.removeItem(OAUTH_VERIFIER_KEY);
    if (!verifier) throw new Error("انتهت محاولة تسجيل Google. ابدأ تسجيل الدخول من جديد.");
    const result = await authRequest("/auth/v1/token?grant_type=pkce", {
      auth_code: code,
      code_verifier: verifier
    });
    saveSession(result);
    url.searchParams.delete("code");
    url.searchParams.delete("state");
    window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
    return { ok: true };
  },

  acceptSignupFromUrl() {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    if (hash.get("type") !== "signup" || !hash.get("access_token") || !hash.get("refresh_token")) return false;
    saveSession({
      access_token: hash.get("access_token"),
      refresh_token: hash.get("refresh_token"),
      token_type: hash.get("token_type") || "bearer",
      expires_in: Number(hash.get("expires_in") || 3600)
    });
    window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
    return true;
  },

  acceptRecoveryFromUrl() {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    if (hash.get("type") !== "recovery" || !hash.get("access_token") || !hash.get("refresh_token")) return false;
    saveSession({
      access_token: hash.get("access_token"),
      refresh_token: hash.get("refresh_token"),
      token_type: hash.get("token_type") || "bearer",
      expires_in: Number(hash.get("expires_in") || 3600)
    });
    window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
    return true;
  },

  async requestPasswordReset(email) {
    assertLiveWritesAllowed("استعادة الحسابات");
    const redirectTo = window.location.origin + window.location.pathname;
    return request(`/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo)}`, {
      method: "POST",
      body: { email: String(email).trim() }
    });
  },

  async updatePassword(password) {
    assertLiveWritesAllowed("تغيير كلمات المرور");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("رابط الاستعادة غير صالح أو انتهت صلاحيته. اطلب رابطًا جديدًا.");
    return request("/auth/v1/user", {
      method: "PUT",
      token: session.access_token,
      body: { password }
    });
  },

  async signOut() {
    const session = await getValidSession();
    try {
      if (session?.access_token) {
        await request("/auth/v1/logout", {
          method: "POST",
          token: session.access_token
        });
      }
    } finally {
      clearSession();
    }
  }
};

// A datetime-local value has no zone. The service area is Cairo time, so read it as Cairo wall-clock time
// whatever the browser zone is. Egypt uses daylight saving, so the offset is computed for that date.
export function resolveCairoLocal(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(value || ""));
  if (!m) return { status: "invalid", date: new Date(NaN) };
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  if (new Date(wall).getUTCFullYear() !== y || new Date(wall).getUTCMonth() !== mo - 1 || new Date(wall).getUTCDate() !== d || h > 23 || mi > 59) return { status: "invalid", date: new Date(NaN) };
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Cairo", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const wallOf = (t) => { const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, x.value])); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute); };
  // Cairo is UTC+2 or UTC+3. A candidate instant is valid only if it shows exactly the typed wall time in Cairo.
  const hits = [3, 2].map((off) => wall - off * 3600000).filter((t) => wallOf(t) === wall);
  if (hits.length === 0) return { status: "gap", date: new Date(NaN) };
  if (hits.length === 2) return { status: "ambiguous", date: new Date(NaN) };
  return { status: "ok", date: new Date(hits[0]) };
}
// Kept for callers that only need the instant: anything that is not exactly one valid instant is an invalid date.
export function cairoLocalToDate(value) { return resolveCairoLocal(value).date; }

export function cairoLocalProblem(value) {
  const r = resolveCairoLocal(value);
  if (r.status === "gap") return "الوقت ده مش موجود بسبب تغيير الساعة. اختار وقت تاني.";
  if (r.status === "ambiguous") return "الوقت ده بيتكرر بسبب تغيير الساعة. اختار وقت تاني.";
  if (r.status === "invalid") return "الموعد غير صالح.";
  const ms = r.date.getTime() - Date.now();
  if (ms < 3600000) return "الموعد المقترح لازم يكون بعد ساعة على الأقل.";
  if (ms > 60 * 86400000) return "الموعد المقترح لازم يكون خلال ٦٠ يوم.";
  return "";
}

const DELIVERY_FEE_COLUMNS = ",customer_fee_egp,list_fee_egp,promo_applied,courier_pay_egp,order_id,area,zone";


// Shrinks a photo to at most 1280px and about 0.7 JPEG quality (under 1 MB) before upload. Stripping EXIF happens because the canvas re-encodes.
async function compressIntakeImage(file) {
  if (!file || !/^image\//.test(file.type || "")) throw new Error("الملف لازم يكون صورة.");
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  for (const q of [0.7, 0.55, 0.4]) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", q));
    if (blob && blob.size <= 1000000) return blob;
  }
  throw new Error("الصورة كبيرة، جرب صورة تانية.");
}

async function returnRpc(name, body) {
  assertLiveWritesAllowed("المرتجعات");
  const session = await getValidSession();
  if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
  return request(`/rest/v1/rpc/${name}`, { method: "POST", token: session.access_token, body });
}

// Customer order cards show the product name. Products are loaded lazily for the market pages, so
// an order whose product is out of stock (and therefore not in that list) would fall back to "منتج".
// Attaching the name here keeps the card accurate without a schema change.
async function attachProductNames(rows, token) {
  const list = Array.isArray(rows) ? rows : [];
  const ids = [...new Set(list.map((o) => o.product_id).filter((id) => id != null).map(Number).filter(Number.isInteger))];
  if (!ids.length) return list;
  try {
    const names = await request(`/rest/v1/products?${new URLSearchParams({ select: "id,name", id: `in.(${ids.join(",")})` })}`, { token });
    const byId = new Map((Array.isArray(names) ? names : []).map((row) => [String(row.id), row.name]));
    list.forEach((o) => { if (o.product_id != null && !o.product_name) o.product_name = byId.get(String(o.product_id)) || null; });
  } catch { /* the order list still works without product names */ }
  return list;
}

// Vehicle details for car orders, read through a function that only returns rows to the order's own
// customer, its assigned provider or staff. This keeps the car visible to the technician even when the
// customer never shared a location, which the location-based read requires.
async function attachVehicleDetails(rows, token) {
  const list = Array.isArray(rows) ? rows : [];
  const ids = [...new Set(list.filter((o) => o.sector === "car" && o.id).map((o) => o.id))];
  if (!ids.length) return list;
  try {
    const found = await request("/rest/v1/rpc/get_order_vehicles", { method: "POST", token, body: { p_orders: ids } });
    const byId = new Map((Array.isArray(found) ? found : []).map((row) => [String(row.order_id), row]));
    list.forEach((o) => {
      const v = byId.get(String(o.id));
      if (!v) return;
      o.vehicle_make = v.make; o.vehicle_model = v.model; o.vehicle_year = v.year;
      o.vehicle_plate = v.plate; o.vehicle_fault = v.fault;
    });
  } catch { /* cards still work without vehicle details */ }
  return list;
}

// The address of a teacher's page is derived, not stored twice: «t-» plus the first eight hex of his uuid.
export function teacherSlugFor(id) {
  const hex = String(id || "").replace(/-/g, "").toLowerCase();
  return hex.length >= 8 ? `t-${hex.slice(0, 8)}` : "";
}

export const dataApi = {
  async getProfile(userId) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");

    const query = new URLSearchParams({
      select: "id,full_name,phone,role",
      id: `eq.${userId}`,
      limit: "1"
    });

    const rows = await request(`/rest/v1/profiles?${query}`, {
      token: session.access_token
    });
    return Array.isArray(rows) ? rows[0] ?? null : null;
  },

  async adoptGoogleName(userId, fullName) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const query = new URLSearchParams({
      id: `eq.${userId}`,
      or: "(full_name.is.null,full_name.eq.,full_name.eq.مستخدم)",
      select: "id,full_name"
    });
    const rows = await request(`/rest/v1/profiles?${query}`, {
      method: "PATCH",
      token: session.access_token,
      headers: { Prefer: "return=representation" },
      body: { full_name: String(fullName).trim() }
    });
    return Array.isArray(rows) ? rows[0] ?? null : null;
  },

  async getRoadmap() {
    const session = await getValidSession();
    const query = new URLSearchParams({
      select: "id,area,title,description,weight,status,progress_percent,test_status,sort_order,public_visible,updated_at",
      public_visible: "eq.true",
      order: "sort_order.asc"
    });
    return request(`/rest/v1/roadmap_milestones?${query}`, {
      token: session?.access_token ?? null
    });
  },

  async getRoadmapAudit(limit = 10) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل دخول المؤسس لعرض سجل التغييرات.");

    const query = new URLSearchParams({
      select: "id,milestone_id,milestone_title_snapshot,actor_id,old_status,new_status,old_progress_percent,new_progress_percent,old_test_status,new_test_status,created_at",
      order: "created_at.desc",
      limit: String(Math.max(1, Math.min(25, Number(limit) || 10)))
    });
    return request(`/rest/v1/roadmap_milestone_audit?${query}`, {
      token: session.access_token
    });
  },

  async updateRoadmapMilestone(id, { status, progressPercent, testStatus }) {
    assertLiveWritesAllowed("تحديث خطة الإنجاز");
    const validation = validateRoadmapUpdate(status, progressPercent, testStatus);
    if (!validation.valid) throw new Error(validation.message);

    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل دخول المؤسس أولًا.");

    const query = new URLSearchParams({ id: `eq.${String(id)}` });
    return request(`/rest/v1/roadmap_milestones?${query}`, {
      method: "PATCH",
      token: session.access_token,
      headers: { Prefer: "return=minimal" },
      body: {
        status,
        progress_percent: Number(progressPercent),
        test_status: testStatus
      }
    });
  },

  async getServices() {
    const query = new URLSearchParams({
      select: "id,sector,name,price_egp,active,public_orderable,keywords",
      active: "eq.true",
      order: "sector.asc,name.asc"
    });
    return request(`/rest/v1/service_items?${query}`);
  },

  async getCategorySynonyms() {
    try {
      const rows = await request(`/rest/v1/category_synonyms?${new URLSearchParams({ select: "category,synonyms", limit: "50" })}`);
      const map = {};
      for (const row of Array.isArray(rows) ? rows : []) map[row.category] = Array.isArray(row.synonyms) ? row.synonyms : [];
      return map;
    } catch { return {}; }
  },

  async getOffers() {
    const query = new URLSearchParams({
      select: "id,text,sort_order,sector",
      active: "eq.true",
      order: "sort_order.asc,id.asc"
    });
    return request(`/rest/v1/offers?${query}`);
  },

  async getOperationsOffers() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const query = new URLSearchParams({ select: "id,text,sort_order,sector,active", order: "sort_order.asc,id.asc" });
    return request(`/rest/v1/offers?${query}`, { token: session.access_token });
  },

  async adminSaveOffer({ id = null, text, sector = "", active = true, sortOrder = 0 }) {
    assertLiveWritesAllowed("إدارة إعلانات البانر");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/admin_save_offer", {
      method: "POST",
      token: session.access_token,
      body: { p_id: id ? Number(id) : null, p_text: text, p_sector: sector || null, p_active: Boolean(active), p_sort: Number(sortOrder) || 0 }
    });
  },

  async getMyOrderTracking(orderId) {
    if (!orderId) throw new Error("الطلب غير محدد.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول لمتابعة طلباتك.");
    const rows = await request("/rest/v1/rpc/my_order_tracking", {
      method: "POST",
      token: session.access_token,
      body: { p_order: orderId }
    });
    return Array.isArray(rows) ? (rows[0] ?? null) : (rows ?? null);
  },

  async getMyOrders(userId) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول لعرض طلباتك.");

    const base = "id,ref,sector,status,price_egp,deposit_egp,deposit_paid,created_at,scheduled_at,item_id,product_id,quantity,address,notes,provider_id,cart_id,payment_due_egp,payment_status,payment_collected_egp,payment_auto,payment_note,cancelled_by";
    const PAGE = 30;
    const MAX = 300;
    const build = (select, offset) => new URLSearchParams({
      select,
      customer_id: `eq.${userId}`,
      order: "created_at.desc",
      limit: String(PAGE),
      offset: String(offset)
    });
    // Every order page is loaded, so an old order (and its return card or return notification) is reachable
    // without the newest 30 hiding it. The list still shows ORDERS_PAGE_SIZE at a time.
    const loadAll = async (select) => {
      const rows = [];
      for (let offset = 0; offset < MAX; offset += PAGE) {
        const page = await request(`/rest/v1/orders?${build(select, offset)}`, { token: session.access_token });
        const list = Array.isArray(page) ? page : [];
        rows.push(...list);
        if (list.length < PAGE) break;
      }
      return rows;
    };

    // Optional columns exist only after the draft migrations (quote acceptance, product category
    // snapshot). Older schemas drop them one at a time and keep the base columns.
    // A cart is one order now, so an order carries its lines: order_items comes with the order itself.
    const optional = { quote: true, category: true, preferred: true, name: true, items: true, need: true };
    const itemsSelect = "order_items(product_name,quantity,unit_price_egp,line_total_egp,weight_g)";
    const withItems = (rows) => {
      (Array.isArray(rows) ? rows : []).forEach((order) => {
        if (Array.isArray(order.order_items)) { order.items = order.order_items; delete order.order_items; }
      });
      return rows;
    };
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const select = [base, optional.quote ? "quote_price_egp,quote_version" : "", optional.category ? "product_category" : "", optional.preferred ? "preferred_at" : "", optional.name ? "product_name" : "", optional.need ? "need_text,need_audio_path,need_voice_only" : "", optional.items ? itemsSelect : ""].filter(Boolean).join(",");
      try {
        return await attachVehicleDetails(await attachProductNames(withItems(await loadAll(select)), session.access_token), session.access_token);
      } catch (error) {
        const message = String(error?.message);
        if (optional.preferred && /preferred_at/.test(message)) optional.preferred = false;
        else if (optional.need && /need_text|need_audio_path|need_voice_only/.test(message)) optional.need = false;
        else if (optional.name && /product_name/.test(message)) optional.name = false;
        else if (optional.items && /order_items|product_name|unit_price_egp|line_total_egp|weight_g/.test(message)) optional.items = false;
        else if (optional.category && /product_category/.test(message)) optional.category = false;
        else if (optional.quote && /quote_price_egp|quote_version/.test(message)) optional.quote = false;
        else throw error;
      }
    }
    return attachVehicleDetails(await attachProductNames(withItems(await loadAll(base)), session.access_token), session.access_token);
  },

  async getOrder(orderId) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول لعرض طلبك.");
    const base = "id,ref,sector,status,price_egp,deposit_egp,deposit_paid,created_at,scheduled_at,item_id,product_id,quantity,address,notes";
    const build = (select) => new URLSearchParams({ select, id: `eq.${orderId}`, limit: "1" });
    const optional = { quote: true, category: true, preferred: true, name: true };
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const select = [base, optional.quote ? "quote_price_egp,quote_version" : "", optional.category ? "product_category" : "", optional.preferred ? "preferred_at" : "", optional.name ? "product_name" : ""].filter(Boolean).join(",");
      try {
        const rows = await request(`/rest/v1/orders?${build(select)}`, { token: session.access_token });
        return Array.isArray(rows) ? rows[0] || null : null;
      } catch (error) {
        const message = String(error?.message);
        if (optional.preferred && /preferred_at/.test(message)) optional.preferred = false;
        else if (optional.name && /product_name/.test(message)) optional.name = false;
        else if (optional.category && /product_category/.test(message)) optional.category = false;
        else if (optional.quote && /quote_price_egp|quote_version/.test(message)) optional.quote = false;
        else throw error;
      }
    }
    const rows = await request(`/rest/v1/orders?${build(base)}`, { token: session.access_token });
    return Array.isArray(rows) ? rows[0] || null : null;
  },

  async getOperationsOrders() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول لعرض لوحة التشغيل.");

    // Test orders never reach the operations board: they are seeded rows, and counting them inflates the
    // "orders shown" tile and the list with work nobody can act on. The filter runs on the server.
    const build = (select) => new URLSearchParams({ select, order: "created_at.desc", limit: "50", is_test: "eq.false" });
    const base = "id,ref,sector,status,price_egp,deposit_egp,deposit_paid,created_at,updated_at,scheduled_at,address,provider_id,item_id,product_id,quantity,payment_due_egp,payment_status,payment_collected_egp,payment_auto,payment_note,cancelled_by,customer_reachable,is_test";
    try {
      try {
        return await request(`/rest/v1/orders?${build(base + ",preferred_at,quote_price_egp")}`, { token: session.access_token });
      } catch (quoteError) {
        if (!/quote_price_egp/.test(String(quoteError?.message))) throw quoteError;
      }
      return await request(`/rest/v1/orders?${build(base + ",preferred_at")}`, { token: session.access_token });
    } catch (error) {
      if (!/preferred_at/.test(String(error?.message))) throw error;
      return request(`/rest/v1/orders?${build(base)}`, { token: session.access_token });
    }
  },

  // Requests to change or cancel a confirmed nursing order. A request is not a change: only 'applied' means staff did it.
  async getSupportContact() {
    try { const r = await request("/rest/v1/rpc/support_contact", { method: "POST", body: {} }); return String(r?.phone || ""); } catch { return ""; }
  },
  async adminSetSupportContact(phone) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول الأول.");
    return request("/rest/v1/rpc/admin_set_support_contact", { method: "POST", token: session.access_token, body: { p_phone: String(phone || "") } });
  },
  async adminGetLoyaltyConfig() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    try { return await request("/rest/v1/rpc/admin_get_loyalty_config", { method: "POST", token: session.access_token, body: {} }); } catch { return null; }
  },
  async adminSetLoyaltyConfig({ pointsPer100, cashbackBp, silver, gold }) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول الأول.");
    return request("/rest/v1/rpc/admin_set_loyalty_config", { method: "POST", token: session.access_token, body: { p_points_per_100egp: Number(pointsPer100), p_cashback_bp: Number(cashbackBp), p_silver: Number(silver), p_gold: Number(gold) } });
  },
  async getMyLoyalty() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    try { return await request("/rest/v1/rpc/my_loyalty", { method: "POST", token: session.access_token, body: {} }); } catch { return null; }
  },
  async getMyConfirmedOrderIds() {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    try { const rows = await request("/rest/v1/rpc/my_confirmed_order_ids", { method: "POST", token: session.access_token, body: {} }); return Array.isArray(rows) ? rows.map((r) => (typeof r === "string" ? r : Object.values(r)[0])) : []; } catch { return []; }
  },
  async confirmOrderReceipt(orderId) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول الأول.");
    return request("/rest/v1/rpc/confirm_order_receipt", { method: "POST", token: session.access_token, body: { p_order_id: orderId } });
  },
  async getMyNotifications() {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    try {
      return await request(`/rest/v1/notifications?${new URLSearchParams({ select: "id,kind,ref_id,info,created_at,read_at", order: "created_at.desc", limit: "20" })}`, { token: session.access_token });
    } catch { return []; }
  },

  // Web Push opt-in (draft 3000). Stores only the browser endpoint and keys for the signed-in user. Nothing sends.
  async pushSubscribe(endpoint, p256dh, auth) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولاً.");
    return request("/rest/v1/rpc/push_subscribe", { method: "POST", token: session.access_token, body: { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth } });
  },

  async pushUnsubscribe(endpoint) {
    const session = await getValidSession();
    if (!session?.access_token) return 0;
    return request("/rest/v1/rpc/push_unsubscribe", { method: "POST", token: session.access_token, body: { p_endpoint: endpoint } });
  },

  async staffCommissionErrors() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    try { return await request("/rest/v1/rpc/staff_commission_error_summary", { method: "POST", token: session.access_token, body: {} }); } catch { return null; }
  },

  async staffChannelHealth() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    try { return await request("/rest/v1/rpc/staff_channel_health", { method: "POST", token: session.access_token, body: {} }); } catch { return null; }
  },

  async staffRunChannelHealth() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/staff_run_channel_health", { method: "POST", token: session.access_token, body: {} });
  },

  async merchantCommissionStatement() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    try { return await request("/rest/v1/rpc/merchant_commission_statement", { method: "POST", token: session.access_token, body: {} }); } catch { return null; }
  },

  async markNotificationsRead() {
    const session = await getValidSession();
    if (!session?.access_token) return 0;
    return request("/rest/v1/rpc/mark_notifications_read", { method: "POST", token: session.access_token, body: {} });
  },

  async markNotificationRead(id) {
    const session = await getValidSession();
    if (!session?.access_token || !id) return 0;
    return request("/rest/v1/rpc/mark_notification_read", { method: "POST", token: session.access_token, body: { p_id: String(id) } });
  },

  async getMyChangeRequests() {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    try {
      return await request(`/rest/v1/order_change_requests?${new URLSearchParams({ select: "id,order_id,kind,status,note,created_at", order: "created_at.desc", limit: "100" })}`, { token: session.access_token });
    } catch { return []; }
  },

  async requestOrderChange({ orderId, kind, note }) {
    assertLiveWritesAllowed("طلب تعديل أو إلغاء");
    if (!["change_time", "cancel"].includes(kind)) throw new Error("نوع الطلب غير صالح.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/customer_request_order_change", { method: "POST", token: session.access_token, body: { p_order: orderId, p_kind: kind, p_note: String(note || "").trim().slice(0, 300) || null } });
  },

  async resolveOrderChange({ requestId, status }) {
    assertLiveWritesAllowed("مراجعة طلب التعديل");
    if (!["applied", "declined"].includes(status)) throw new Error("حالة غير صالحة.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    await request("/rest/v1/rpc/staff_resolve_order_change", { method: "POST", token: session.access_token, body: { p_request: requestId, p_status: status } });
  },

  // Staff fix the agreed visit time. The server only accepts open nursing orders; the time is read as Cairo wall-clock time.
  async staffScheduleOrder({ orderId, value }) {
    assertLiveWritesAllowed("تحديد موعد الزيارة");
    const r = resolveCairoLocal(value);
    if (r.status === "gap") throw new Error("الوقت ده مش موجود بسبب تغيير الساعة. اختار وقت تاني.");
    if (r.status === "ambiguous") throw new Error("الوقت ده بيتكرر بسبب تغيير الساعة. اختار وقت تاني.");
    if (r.status !== "ok") throw new Error("الموعد غير صالح.");
    if (r.date.getTime() < Date.now() || r.date.getTime() > Date.now() + 60 * 86400000) throw new Error("الموعد لازم يكون في المستقبل وخلال ٦٠ يوم.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    await request("/rest/v1/rpc/staff_schedule_order", { method: "POST", token: session.access_token, body: { p_order: orderId, p_at: r.date.toISOString() } });
  },

  async getOperationsProviders() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول لعرض مقدمي الخدمة.");

    const build = (select) => new URLSearchParams({ select, order: "created_at.desc", limit: "100" });
    const withCommission = async (rows) => {
      if (!Array.isArray(rows) || !rows.length) return rows;
      let byProvider = new Map();
      try {
        const commissions = await request("/rest/v1/rpc/provider_commissions", { method: "POST", token: session.access_token, body: {} });
        byProvider = new Map((Array.isArray(commissions) ? commissions : []).map((c) => [c.provider_id, c.commission_bp]));
      } catch { /* without the staff function the console shows no commission rather than a broken list */ }
      return rows.map((row) => ({ ...row, commission_bp: byProvider.has(row.id) ? byProvider.get(row.id) : 0 }));
    };
    // commission_bp is not in the table grant any more: it is commercial data, read through a staff-only function.
    const base = "id,kind,display_name,specialty,area,approved,active,is_test,created_at";
    try {
      return await withCommission(await request(`/rest/v1/providers?${build(base + ",nursing_credential_verified")}`, { token: session.access_token }));
    } catch (error) {
      // Before the nursing credential draft is applied nobody is credentialed.
      if (!/nursing_credential_verified/.test(String(error?.message))) throw error;
      const rows = await withCommission(await request(`/rest/v1/providers?${build(base)}`, { token: session.access_token }));
      return Array.isArray(rows) ? rows.map((row) => ({ ...row, nursing_credential_verified: false })) : rows;
    }
  },

  // Which channel a merchant can actually be reached on, and the number behind it. Staff only.
  async getStaffProviderChannels() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول لعرض قنوات التجار.");
    return request("/rest/v1/rpc/staff_provider_contacts", {
      method: "POST",
      token: session.access_token,
      body: {}
    });
  },

  // The founder's one control over revenue: one provider's rate, set by hand. Basis points,
  // 100 = 1%. Nothing recalculates it and nothing changes it on its own.
  async adminSetProviderCommission(providerId, commissionBp) {
    assertLiveWritesAllowed("تحديد العمولة");
    if (!providerId) throw new Error("اختر مقدم الخدمة.");
    const bp = Number(commissionBp);
    if (!Number.isInteger(bp) || bp < 0 || bp > 10000) throw new Error("النسبة لازم تكون من 0 إلى 100.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/admin_set_provider_commission", {
      method: "POST", token: session.access_token,
      body: { p_provider: providerId, p_bp: bp }
    });
  },

  async setNursingCredential(providerId, verified) {
    assertLiveWritesAllowed("اعتماد التمريض");
    if (!providerId) throw new Error("اختر مقدم الخدمة.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/staff_set_nursing_credential", {
      method: "POST", token: session.access_token,
      body: { p_provider: providerId, p_verified: verified === true }
    });
  },

  async getOperationsServices() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول لعرض قائمة الخدمات.");

    const query = new URLSearchParams({
      select: "id,sector,name,price_egp,active,public_orderable",
      order: "sector.asc,name.asc",
      limit: "200"
    });

    return request(`/rest/v1/service_items?${query}`, {
      token: session.access_token
    });
  },

  async getOperationsCoverage() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول لعرض تغطية مقدمي الخدمة.");

    const query = new URLSearchParams({
      select: "id,provider_id,service_item_id,active,created_at",
      order: "created_at.desc",
      limit: "500"
    });

    return request(`/rest/v1/provider_service_coverage?${query}`, {
      token: session.access_token
    });
  },

  async adminSetProviderServiceCoverage(providerId, serviceItemId, active = true) {
    assertLiveWritesAllowed("إدارة تغطية مقدمي الخدمة");
    const numericServiceId = Number(serviceItemId);
    if (!providerId || !Number.isInteger(numericServiceId) || numericServiceId <= 0) {
      throw new Error("حدد مقدم الخدمة والخدمة أولًا.");
    }
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");

    return request("/rest/v1/rpc/admin_set_provider_service_coverage", {
      method: "POST",
      token: session.access_token,
      body: {
        p_provider_id: providerId,
        p_service_item_id: numericServiceId,
        p_active: Boolean(active)
      }
    });
  },

  async adminUpdateServicePrice(itemId, price) {
    assertLiveWritesAllowed("تعديل أسعار الخدمات");
    const numericId = Number(itemId);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      throw new Error("الخدمة غير محددة.");
    }
    if (price !== null && (!Number.isInteger(price) || price < 0 || price > 10000000)) {
      throw new Error("السعر غير صالح.");
    }
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");

    return request("/rest/v1/rpc/admin_update_service_item_price", {
      method: "POST",
      token: session.access_token,
      body: { p_item_id: numericId, p_price: price }
    });
  },

  async getProviderWorkspace() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول لعرض مساحة مقدم الخدمة.");

    const user = await request("/auth/v1/user", { token: session.access_token });
    if (!user?.id) throw new Error("تعذر التحقق من حساب مقدم الخدمة.");

    const providerQuery = new URLSearchParams({
      select: "id,kind,display_name,specialty,area,approved,active,is_test,delivery_fee_egp,delivery_mode,store_slug",
      user_id: `eq.${user.id}`,
      limit: "1"
    });
    const providers = await request(`/rest/v1/providers?${providerQuery}`, {
      token: session.access_token
    });
    const provider = Array.isArray(providers) ? providers[0] ?? null : null;
    if (!provider || !provider.approved || !provider.active || provider.is_test) {
      return { provider, orders: [] };
    }

    const providerSelect = "id,ref,sector,status,price_egp,deposit_egp,created_at,updated_at,scheduled_at,address,notes,priority_newborn,quantity,product_id,product_category,delivery_fee_egp,payment_due_egp,payment_status,payment_collected_egp,payment_auto,payment_note,cancelled_by,customer_reachable,walkin_name,need_text,need_audio_path,need_voice_only";
    const fetchProviderOrders = (select) => request(`/rest/v1/orders?${new URLSearchParams({
      select,
      provider_id: `eq.${provider.id}`,
      order: "created_at.desc",
      limit: "100"
    })}`, { token: session.access_token });
    // One order carries several lines now; the merchant reads them under the order, never as separate orders.
    let orders;
    try { orders = await fetchProviderOrders(providerSelect + ",order_items(product_name,quantity,unit_price_egp,line_total_egp,weight_g)"); }
    catch {
      try { orders = await fetchProviderOrders(providerSelect); }
      // A backend without the «محتاج إيه» columns still shows the assigned orders, just without them.
      catch { orders = await fetchProviderOrders(providerSelect.replace(",need_text,need_audio_path,need_voice_only", "")); }
    }
    const list = Array.isArray(orders) ? orders : [];
    list.forEach((order) => { if (Array.isArray(order.order_items)) { order.items = order.order_items; delete order.order_items; } });
    const ids = [...new Set(list.map((o) => o.product_id).filter((id) => id != null).map(Number).filter(Number.isInteger))];
    if (ids.length) {
      try {
        const names = await request(`/rest/v1/products?${new URLSearchParams({ select: "id,name", id: `in.(${ids.join(",")})` })}`, { token: session.access_token });
        const byId = new Map((Array.isArray(names) ? names : []).map((row) => [String(row.id), row.name]));
        list.forEach((o) => { if (o.product_id != null) o.product_name = byId.get(String(o.product_id)) || null; });
      } catch { /* the order list still works without product names */ }
    }
    await attachVehicleDetails(list, session.access_token);
    // A provider who was asleep for the five minutes loses the order without a trace: it moves to the next
    // man and the card just disappears from his list. The assignment he lost stays readable for half a day,
    // so the screen can say «فاتك طلب» once instead of leaving him to think the platform stopped working.
    let missed = [];
    try { missed = await request("/rest/v1/rpc/provider_missed_orders", { method: "POST", token: session.access_token, body: {} }); } catch { missed = []; }
    return { provider, orders: list, missed: Array.isArray(missed) ? missed : [] };
  },

  async providerSetOrderStatus(orderId, status, note = null) {
    assertLiveWritesAllowed("تحديث حالة طلب مقدم الخدمة");
    if (!orderId || !["in_progress", "out_for_delivery", "done"].includes(status)) {
      throw new Error("تحديث الحالة المطلوبة غير صالح.");
    }
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/provider_set_order_status_v2", {
      method: "POST",
      token: session.access_token,
      body: { p_order: orderId, p_to: status, p_note: note }
    });
  },

  async providerAcceptServiceOrder(orderId) {
    assertLiveWritesAllowed("قبول طلب الخدمة");
    if (!orderId) throw new Error("الطلب غير محدد.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/provider_accept_service_order", {
      method: "POST",
      token: session.access_token,
      body: { p_order: orderId }
    });
  },

  async providerReleaseServiceOrder(orderId) {
    assertLiveWritesAllowed("الاعتذار عن طلب الخدمة");
    if (!orderId) throw new Error("الطلب غير محدد.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/provider_release_service_order", {
      method: "POST",
      token: session.access_token,
      body: { p_order: orderId }
    });
  },

  async getCrmMetrics() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول لعرض CRM.");
    const rows = await request("/rest/v1/crm_dashboard_metrics?select=*", {
      token: session.access_token
    });
    return Array.isArray(rows) ? rows[0] ?? null : null;
  },

  async getCrmCustomers() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول لعرض العملاء.");
    const query = new URLSearchParams({
      select: "id,full_name,phone,created_at",
      role: "eq.customer",
      order: "created_at.desc",
      limit: "100"
    });
    return request(`/rest/v1/profiles?${query}`, { token: session.access_token });
  },

  async getCrmLeads() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول لعرض العملاء المحتملين.");
    const query = new URLSearchParams({ select: "*", order: "created_at.desc", limit: "100" });
    return request(`/rest/v1/crm_leads?${query}`, { token: session.access_token });
  },

  async getCrmTasks() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول لعرض المهام.");
    const query = new URLSearchParams({
      select: "*",
      status: "not.in.(done,cancelled)",
      order: "due_at.asc.nullslast,created_at.desc",
      limit: "100"
    });
    return request(`/rest/v1/crm_tasks?${query}`, { token: session.access_token });
  },

  async getCrmTickets() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول لعرض التذاكر.");
    const query = new URLSearchParams({ select: "*", order: "opened_at.desc", limit: "100" });
    return request(`/rest/v1/crm_tickets?${query}`, { token: session.access_token });
  },

  async getCrmCustomer360(customerId) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول لعرض ملف العميل.");
    return request("/rest/v1/rpc/crm_customer_360", {
      method: "POST",
      token: session.access_token,
      body: { p_customer: customerId }
    });
  },

  async createCrmLead(values) {
    assertLiveWritesAllowed("إضافة العملاء المحتملين");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/crm_leads", {
      method: "POST",
      token: session.access_token,
      headers: { Prefer: "return=representation" },
      body: {
        full_name: String(values.full_name || "").trim(),
        phone: String(values.phone || "").trim(),
        source: values.source || "manual",
        sector_interest: String(values.sector_interest || "").trim() || null,
        priority: Number(values.priority || 2),
        owner_id: session.user?.id || null,
        next_follow_up_at: values.next_follow_up_at || null
      }
    });
  },

  async updateCrmLead(leadId, status) {
    assertLiveWritesAllowed("تحديث العملاء المحتملين");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const query = new URLSearchParams({ id: `eq.${leadId}` });
    return request(`/rest/v1/crm_leads?${query}`, {
      method: "PATCH",
      token: session.access_token,
      headers: { Prefer: "return=minimal" },
      body: { status }
    });
  },

  async createCrmTask(values) {
    assertLiveWritesAllowed("إنشاء مهام CRM");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/crm_tasks", {
      method: "POST",
      token: session.access_token,
      headers: { Prefer: "return=representation" },
      body: {
        title: String(values.title || "").trim(),
        customer_id: values.customer_id || null,
        kind: values.kind || "call_customer",
        priority: Number(values.priority || 2),
        assignee_id: session.user?.id || null,
        due_at: values.due_at ? new Date(values.due_at).toISOString() : null
      }
    });
  },

  async completeCrmTask(taskId, outcome = "") {
    assertLiveWritesAllowed("إغلاق مهام CRM");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const query = new URLSearchParams({ id: `eq.${taskId}` });
    return request(`/rest/v1/crm_tasks?${query}`, {
      method: "PATCH",
      token: session.access_token,
      headers: { Prefer: "return=minimal" },
      body: { status: "done", completed_at: new Date().toISOString(), outcome: outcome || null }
    });
  },

  async createCrmInteraction(values) {
    assertLiveWritesAllowed("تسجيل تواصل CRM");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/crm_interactions", {
      method: "POST",
      token: session.access_token,
      headers: { Prefer: "return=representation" },
      body: {
        customer_id: values.customer_id || null,
        lead_id: values.lead_id || null,
        kind: values.kind || "note",
        subject: String(values.subject || "").trim() || null,
        body: String(values.body || "").trim() || null,
        actor_id: session.user?.id
      }
    });
  },

  async createCrmTicket(values) {
    assertLiveWritesAllowed("فتح تذاكر الدعم");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/crm_create_ticket", {
      method: "POST",
      token: session.access_token,
      body: {
        p_customer: values.customer_id,
        p_order: values.order_id || null,
        p_sector: values.sector || null,
        p_kind: values.kind || "inquiry",
        p_priority: Number(values.priority || 2),
        p_description: String(values.description || "").trim()
      }
    });
  },

  async updateCrmTicket(ticketId, status, resolution = "", note = "") {
    assertLiveWritesAllowed("تحديث تذاكر الدعم");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/crm_update_ticket", {
      method: "POST",
      token: session.access_token,
      body: {
        p_ticket: ticketId,
        p_to_status: status,
        p_assignee: null,
        p_resolution: resolution || null,
        p_note: note || null
      }
    });
  },

  async respondToQuote(orderId, version, accept) {
    assertLiveWritesAllowed(accept ? "الموافقة على عرض السعر" : "رفض عرض السعر");
    if (!orderId || !Number.isInteger(Number(version))) throw new Error("عرض السعر غير محدد.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request(`/rest/v1/rpc/${accept ? "accept_quote" : "decline_quote"}`, {
      method: "POST",
      token: session.access_token,
      body: { p_order: orderId, p_version: Number(version) }
    });
  },

  async getMyDeliveries() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    const query = new URLSearchParams({
      select: "id,ref,pickup_address,dropoff_address,what_to_deliver,status,created_at" + (CONFIG.receiptConfirmEnabled ? ",customer_confirmed_at" : "") + DELIVERY_FEE_COLUMNS,
      order: "created_at.desc",
      limit: "20"
    });
    try {
      try {
        return await request(`/rest/v1/delivery_requests?${query}`, { token: session.access_token });
      } catch (inner) {
        if (!/customer_fee_egp|promo_applied|courier_pay_egp|order_id|area|zone/.test(String(inner?.message))) throw inner;
        query.set("select", "id,ref,pickup_address,dropoff_address,what_to_deliver,status,created_at");
        return await request(`/rest/v1/delivery_requests?${query}`, { token: session.access_token });
      }
    } catch (error) {
      // Table absent (schema not migrated): hide the delivery section instead of failing the page.
      if (/delivery_requests/.test(String(error?.message))) return null;
      throw error;
    }
  },

  async getDoctorProcedures() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    const token = session.access_token;
    const cols = "id,order_id,status,referral_label,created_at,performed_at,decided_at";
    try {
      return await request(`/rest/v1/consultation_procedures?${new URLSearchParams({
        select: cols + ",procedure:procedure_types(name)",
        order: "created_at.desc",
        limit: "50"
      })}`, { token });
    } catch {
      // Embeds can fail (policy or missing relation); the plain rows still give the list its name and status.
      try {
        return await request(`/rest/v1/consultation_procedures?${new URLSearchParams({
          select: cols,
          order: "created_at.desc",
          limit: "50"
        })}`, { token });
      } catch {
        return null;
      }
    }
  },

  async getCourses(teacherId = null) {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    const query = new URLSearchParams({
      select: "id,title,subject,description,lessons,mode,price_egp,seats,active,teacher_id,created_at,teacher:providers(display_name)",
      order: "created_at.desc", limit: "50"
    });
    if (teacherId) query.set("teacher_id", `eq.${teacherId}`); else query.set("active", "eq.true");
    try {
      return await request(`/rest/v1/courses?${query}`, { token: session.access_token });
    } catch (error) {
      if (/courses|schema cache|relation/i.test(String(error?.message))) return null;
      throw error;
    }
  },

  async getMyTutorProfile(teacherId) {
    const session = await getValidSession();
    if (!session?.access_token || !teacherId) return null;
    try {
      const rows = await request(`/rest/v1/tutor_profiles?${new URLSearchParams({ select: "headline,bio,subjects", teacher_id: `eq.${teacherId}`, limit: "1" })}`, { token: session.access_token });
      return rows?.[0] || null;
    } catch { return null; }
  },

  async teacherSaveProfile(values) {
    assertLiveWritesAllowed("حفظ الملف التعريفي");
    const headline = String(values?.headline || "").trim(), bio = String(values?.bio || "").trim();
    const subjects = String(values?.subjects || "").split(/[,،]/).map((s) => s.trim()).filter((s) => s.length >= 2 && s.length <= 40).slice(0, 8);
    if (headline.length < 3 || headline.length > 100) throw new Error("العنوان التعريفي من 3 إلى 100 حرف.");
    if (bio.length > 1000) throw new Error("النبذة حتى 1000 حرف.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/teacher_upsert_profile", { method: "POST", token: session.access_token, body: { p_headline: headline, p_bio: bio, p_subjects: subjects } });
  },

  async teacherCreateCourse(values) {
    assertLiveWritesAllowed("إضافة دورة");
    const title = String(values?.title || "").trim(), subject = String(values?.subject || "").trim(), description = String(values?.description || "").trim();
    const lessons = Number(values?.lessons), price = values?.price === "" || values?.price == null ? 0 : Number(values.price);
    if (title.length < 3 || title.length > 120) throw new Error("عنوان الدورة من 3 إلى 120 حرف.");
    if (subject.length < 2 || subject.length > 60) throw new Error("اكتب المادة.");
    if (description.length > 1000) throw new Error("الوصف حتى 1000 حرف.");
    if (!Number.isInteger(lessons) || lessons < 1 || lessons > 200) throw new Error("عدد الحصص من 1 إلى 200.");
    if (!Number.isInteger(price) || price < 0 || price > 20000) throw new Error("السعر من 0 إلى 20000.");
    if (!["online", "in_person"].includes(values?.mode)) throw new Error("اختر نوع الدورة.");
    const seats = values?.seats === "" || values?.seats == null ? 20 : Number(values.seats);
    if (!Number.isInteger(seats) || seats < 1 || seats > 200) throw new Error("عدد المقاعد من 1 إلى 200.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/teacher_create_course", { method: "POST", token: session.access_token, body: { p_title: title, p_subject: subject, p_description: description, p_lessons: lessons, p_mode: values.mode, p_price: price, p_seats: seats } });
  },

  async getCourseEnrollments() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    try {
      return await request(`/rest/v1/course_enrollments?${new URLSearchParams({ select: "id,course_id,status,created_at", order: "created_at.desc", limit: "200" })}`, { token: session.access_token });
    } catch (error) {
      if (/course_enrollments|schema cache|relation/i.test(String(error?.message))) return null;
      throw error;
    }
  },

  async enrollInCourse(courseId) {
    assertLiveWritesAllowed("التسجيل في دورة");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(courseId || ""))) throw new Error("اختر الدورة.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    try {
      return await request("/rest/v1/rpc/enroll_in_course", { method: "POST", token: session.access_token, body: { p_course: courseId } });
    } catch (error) {
      const text = String(error?.message || "");
      if (/course full/i.test(text)) throw new Error("الدورة مكتملة العدد.");
      if (/already enrolled/i.test(text)) throw new Error("أنت مسجل في الدورة دي بالفعل.");
      if (/course unavailable/i.test(text)) throw new Error("الدورة دي مش متاحة.");
      if (/own course/i.test(text)) throw new Error("لا يمكن التسجيل في دورتك.");
      if (/permission denied|schema cache|does not exist/i.test(text)) throw new Error("التسجيل في الدورات غير مفعل حاليًا.");
      throw error;
    }
  },

  async cancelCourseEnrollment(enrollmentId) {
    assertLiveWritesAllowed("إلغاء التسجيل في دورة");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(enrollmentId || ""))) throw new Error("تسجيل غير معروف.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/cancel_course_enrollment", { method: "POST", token: session.access_token, body: { p_enrollment: enrollmentId } });
  },

  async teacherSetCourseActive(courseId, active) {
    assertLiveWritesAllowed("تغيير ظهور الدورة");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(courseId || ""))) throw new Error("دورة غير معروفة.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/teacher_set_course_active", { method: "POST", token: session.access_token, body: { p_course: courseId, p_active: active === true } });
  },

  async getSessions(teacherId = null) {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    const base = "id,title,subject,starts_at,duration_min,mode,seats,price_egp,status,teacher_id,teacher:providers(display_name)";
    const build = (select) => {
      const query = new URLSearchParams({ select, order: "starts_at.asc", limit: "50" });
      if (teacherId) query.set("teacher_id", `eq.${teacherId}`); else query.set("status", "eq.open");
      return query;
    };
    try {
      try {
        return await request(`/rest/v1/tutor_sessions?${build(base + ",course_id,course:courses(title)")}`, { token: session.access_token });
      } catch (error) {
        // Before the course/session link draft is applied sessions are standalone.
        if (!/course/.test(String(error?.message))) throw error;
        const rows = await request(`/rest/v1/tutor_sessions?${build(base)}`, { token: session.access_token });
        return Array.isArray(rows) ? rows.map((row) => ({ ...row, course_id: null, course: null })) : rows;
      }
    } catch (error) {
      if (/tutor_sessions/.test(String(error?.message))) return null;
      throw error;
    }
  },

  async getMyEnrollments() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    const query = new URLSearchParams({
      select: "id,session_id,status,created_at,session:tutor_sessions(title,subject,starts_at,mode)",
      status: "eq.booked", order: "created_at.desc", limit: "30"
    });
    try {
      return await request(`/rest/v1/session_enrollments?${query}`, { token: session.access_token });
    } catch (error) {
      if (/session_enrollments|tutor_sessions/.test(String(error?.message))) return null;
      throw error;
    }
  },

  async enrollInSession(sessionId) {
    assertLiveWritesAllowed("التسجيل في حصة");
    if (!sessionId) throw new Error("اختر الحصة.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    try {
      return await request("/rest/v1/rpc/enroll_in_session", { method: "POST", token: session.access_token, body: { p_session: sessionId } });
    } catch (error) {
      if (/permission denied/i.test(String(error?.message))) throw new Error("التسجيل في الحصص غير مفعل حاليًا.");
      throw error;
    }
  },

  async cancelEnrollment(enrollmentId) {
    assertLiveWritesAllowed("إلغاء التسجيل");
    if (!enrollmentId) throw new Error("اختر التسجيل.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/cancel_enrollment", { method: "POST", token: session.access_token, body: { p_enrollment: enrollmentId } });
  },

  async getMyLabRequests() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    const query = new URLSearchParams({ select: "id,status,price_egp,result_text,result_file_path,created_at,updated_at,test:lab_tests(name,kind),provider:providers(display_name)", order: "created_at.desc", limit: "50" });
    try {
      return await request(`/rest/v1/lab_requests?${query}`, { token: session.access_token });
    } catch (error) {
      if (/lab_requests|schema cache|relation/i.test(String(error?.message))) return null;
      throw error;
    }
  },

  async labRpc(name, body, label) {
    assertLiveWritesAllowed(label);
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request(`/rest/v1/rpc/${name}`, { method: "POST", token: session.access_token, body });
  },

  requestLabTest(testId) { return this.labRpc("request_lab_test", { p_test: testId }, "طلب تحليل"); },
  cancelLabRequest(requestId) { return this.labRpc("patient_cancel_lab_request", { p_request: requestId }, "إلغاء طلب تحليل"); },
  labMarkSampleDone(requestId) { return this.labRpc("lab_set_request_status", { p_request: requestId, p_to: "sample_done" }, "تحديث حالة طلب"); },
  // Publishes a result FILE (pdf/jpeg/png, 5 MB) held in the private bucket 'lab-results', with an optional short note. Synthetic data only on the test project.
  async labPublishResultFile(requestId, file, text) {
    assertLiveWritesAllowed("نشر نتيجة");
    const types = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };
    if (!file || !types[file.type] || file.size < 1 || file.size > 5 * 1024 * 1024) throw new Error("الملف PDF أو JPG أو PNG بحد أقصى 5 ميجا.");
    const note = String(text || "").trim();
    if (note && (note.length < 3 || note.length > 2000)) throw new Error("الملاحظة من 3 إلى 2000 حرف.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const token = session.access_token;
    const path = `${requestId}/res-${Date.now()}.${types[file.type]}`;
    const headers = { apikey: CONFIG.supabasePublishableKey, Authorization: `Bearer ${token}` };
    const upload = await fetch(`${API_ROOT}/storage/v1/object/lab-results/${path}`, { method: "POST", headers: { ...headers, "Content-Type": file.type }, body: file });
    if (!upload.ok) throw new Error("تعذر رفع الملف. تأكد إن العينة اتأخدت أولًا.");
    try {
      return await request("/rest/v1/rpc/lab_publish_result_file", { method: "POST", token, body: { p_request: requestId, p_path: path, p_text: note || null } });
    } catch (error) {
      let removed = false;
      try { removed = (await fetch(`${API_ROOT}/storage/v1/object/lab-results/${path}`, { method: "DELETE", headers })).ok; } catch { /* reported below */ }
      if (!removed) throw new Error("تعذر نشر النتيجة، وفشل حذف الملف المرفوع. الملف ظاهر للمعمل فقط ولم يُنشر للعميل.");
      throw error;
    }
  },

  async saveVisitIntake(orderId, complaint, files, consent) {
    assertLiveWritesAllowed("حفظ شكوى الكشف");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const list = Array.from(files || []).slice(0, 3);
    const headers = { apikey: CONFIG.supabasePublishableKey, Authorization: `Bearer ${session.access_token}` };
    const paths = [];
    try {
      for (let i = 0; i < list.length; i += 1) {
        const blob = await compressIntakeImage(list[i]);
        const path = `${orderId}/${i + 1}.jpg`;
        const up = await fetch(`${API_ROOT}/storage/v1/object/visit-intake/${path}`, { method: "POST", headers: { ...headers, "Content-Type": "image/jpeg", "x-upsert": "true" }, body: blob });
        if (!up.ok) throw new Error("تعذر رفع إحدى الصور.");
        paths.push(path);
      }
      return await request("/rest/v1/rpc/save_visit_intake", { method: "POST", token: session.access_token, body: { p_order: orderId, p_complaint: String(complaint || "").trim().slice(0, 1000), p_paths: paths, p_consent: consent === true } });
    } catch (error) {
      for (const path of paths) { try { await fetch(`${API_ROOT}/storage/v1/object/visit-intake/${path}`, { method: "DELETE", headers }); } catch { /* best effort */ } }
      throw error;
    }
  },

  async getVisitIntake(orderId) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const rows = await request("/rest/v1/rpc/get_visit_intake", { method: "POST", token: session.access_token, body: { p_order: orderId } });
    return Array.isArray(rows) ? rows[0] || null : null;
  },

  async getIntakeImageUrl(path) {
    if (!/^[0-9a-f-]{36}\/[1-3]\.jpg$/.test(String(path || ""))) throw new Error("مسار الصورة غير صالح.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const response = await fetch(`${API_ROOT}/storage/v1/object/authenticated/visit-intake/${path}`, { headers: { apikey: CONFIG.supabasePublishableKey, Authorization: `Bearer ${session.access_token}` }, cache: "no-store" });
    if (!response.ok) throw new Error("تعذر فتح الصورة.");
    return URL.createObjectURL(await response.blob());
  },

  async getLabResultFileUrl(path) {
    if (!/^[0-9a-f-]{36}\/[A-Za-z0-9._-]{1,80}$/.test(String(path || ""))) throw new Error("مسار الملف غير صالح.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const response = await fetch(`${API_ROOT}/storage/v1/object/authenticated/lab-results/${path}`, { headers: { apikey: CONFIG.supabasePublishableKey, Authorization: `Bearer ${session.access_token}` }, cache: "no-store" });
    if (!response.ok) throw new Error("تعذر فتح ملف النتيجة.");
    return URL.createObjectURL(await response.blob());
  },

  labPublishResult(requestId, text) {
    const value = String(text || "").trim();
    if (value.length < 3 || value.length > 2000) throw new Error("النتيجة من 3 إلى 2000 حرف.");
    return this.labRpc("lab_publish_result", { p_request: requestId, p_text: value }, "نشر نتيجة");
  },

  async getLabTests() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    const query = new URLSearchParams({ select: "id,kind,name,price_egp,provider:providers(display_name)", active: "eq.true", order: "kind.asc,name.asc", limit: "100" });
    try {
      return await request(`/rest/v1/lab_tests?${query}`, { token: session.access_token });
    } catch (error) {
      if (/lab_tests|schema cache|relation/i.test(String(error?.message))) return null;
      throw error;
    }
  },

  async getPharmacies() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    try {
      return await request("/rest/v1/rpc/list_pharmacies", { method: "POST", token: session.access_token, body: {} });
    } catch (error) {
      if (/list_pharmacies|schema cache/i.test(String(error?.message))) return null;
      throw error;
    }
  },

  async getMyPrescriptions() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    const query = new URLSearchParams({
      select: "id,note,status,expires_at,created_at,attachment_path,quotes:prescription_quotes(id,price_egp,note,delivery_available,eta_minutes,pharmacy:providers(display_name))",
      status: "neq.closed", order: "created_at.desc", limit: "20"
    });
    try {
      return await request(`/rest/v1/prescription_requests?${query}`, { token: session.access_token });
    } catch (error) {
      if (/prescription_requests|schema cache|relation/i.test(String(error?.message))) return null;
      throw error;
    }
  },

  async submitPrescription(values) {
    assertLiveWritesAllowed("إرسال روشتة");
    const note = String(values?.note || "").trim();
    const pharmacies = [...new Set(values?.pharmacies || [])];
    const file = values?.file && values.file.size ? values.file : null;
    if (note.length < 5) throw new Error("اكتب أسماء الأدوية (5 حروف على الأقل).");
    if (pharmacies.length < 1 || pharmacies.length > 5) throw new Error("اختر من صيدلية إلى 5 صيدليات.");
    if (values?.consent !== true) throw new Error("وافق على مشاركة الروشتة مع الصيدليات المختارة.");
    const types = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
    if (file && (!types[file.type] || file.size > 5 * 1024 * 1024)) throw new Error("الملف صورة JPG أو PNG أو WebP أو PDF بحد أقصى 5 ميجا.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const token = session.access_token;
    const id = await request("/rest/v1/rpc/submit_prescription_request", { method: "POST", token, body: { p_note: note } });
    let uploadedPath = null;
    try {
      if (file) {
        const path = `${id}/rx-${Date.now()}.${types[file.type]}`;
        uploadedPath = path; // set before the request: a timeout may still have stored the file
        const upload = await fetch(`${API_ROOT}/storage/v1/object/prescriptions/${path}`, { method: "POST", headers: { apikey: CONFIG.supabasePublishableKey, Authorization: `Bearer ${token}`, "Content-Type": file.type }, body: file });
        if (!upload.ok) throw new Error("تعذر رفع الملف.");
        await request("/rest/v1/rpc/attach_prescription_file", { method: "POST", token, body: { p_request: id, p_path: path } });
      }
      await request("/rest/v1/rpc/rx_set_audience", { method: "POST", token, body: { p_request: id, p_pharmacies: pharmacies, p_consent: true } });
    } catch (error) {
      // Compensate: delete the uploaded file through the Storage API and verify it is gone, then close the request.
      const cleaned = uploadedPath ? await removeUploadedPrescriptionFile(token, uploadedPath) : true;
      try { await request("/rest/v1/rpc/customer_close_prescription_request", { method: "POST", token, body: { p_request: id } }); } catch { /* best effort */ }
      if (!cleaned) {
        writePendingCleanups([...readPendingCleanups(), { path: uploadedPath, at: Date.now() }]); // actionable record, retried by retryPendingFileCleanups
        throw new Error("تعذر إرسال الطلب، وفشل حذف الملف المرفوع وقد يظل موجودًا. أُغلق الطلب، وسُجل الملف على هذا الجهاز لإعادة محاولة حذفه عند فتح التطبيق.");
      }
      throw error;
    }
    return id;
  },

  async retryPendingFileCleanups() {
    const pending = readPendingCleanups();
    if (!pending.length) return 0;
    const session = await getValidSession();
    if (!session?.access_token) return pending.length;
    const remaining = [];
    for (const item of pending) {
      if (!(await removeUploadedPrescriptionFile(session.access_token, item.path))) remaining.push(item);
    }
    writePendingCleanups(remaining);
    return remaining.length;
  },

  async getProviderHealthWorkspace(provider) {
    const session = await getValidSession();
    if (!session?.access_token || provider?.kind !== "merchant") return null;
    const token = session.access_token;
    try {
      if (provider.specialty === "pharmacy") {
        const query = new URLSearchParams({
          select: "id,note,status,expires_at,created_at,attachment_path,quotes:prescription_quotes(id,price_egp,note,delivery_available,eta_minutes)",
          status: "neq.closed", order: "created_at.desc", limit: "30"
        });
        return { kind: "pharmacy", requests: await request(`/rest/v1/prescription_requests?${query}`, { token }) };
      }
      if (["lab", "radiology"].includes(provider.specialty)) {
        const query = new URLSearchParams({ select: "id,kind,name,price_egp,active", provider_id: `eq.${provider.id}`, order: "name.asc", limit: "100" });
        return { kind: provider.specialty, tests: await request(`/rest/v1/lab_tests?${query}`, { token }) };
      }
    } catch (error) {
      if (/prescription_requests|lab_tests|schema cache|relation/i.test(String(error?.message))) return null;
      throw error;
    }
    return null;
  },

  async getMyProducts(providerId) {
    const session = await getValidSession();
    if (!session?.access_token || !providerId) return null;
    const query = new URLSearchParams({ select: "id,name,price_egp,stock,active,category,aisle,sold_by,weight_step_g,options", merchant_id: `eq.${providerId}`, order: "id.desc", limit: "100" });
    return request(`/rest/v1/products?${query}`, { token: session.access_token });
  },

  // A photo from the merchant's phone camera. It goes into the public product bucket under his own
  // provider folder, and the product keeps the public link.
  async uploadProductPhoto(providerId, file) {
    assertLiveWritesAllowed("رفع صورة منتج");
    if (!providerId) throw new Error("حساب التاجر غير محدد.");
    if (!file || !file.size) throw new Error("اختار صورة الأول.");
    if (!/^image\//.test(String(file.type || ""))) throw new Error("الملف لازم يكون صورة.");
    if (file.size > 5 * 1024 * 1024) throw new Error("الصورة أكبر من ٥ ميجا.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    // A phone camera writes a 4-6 MB photo; the shop only needs a picture that loads on a slow line.
    // Shrinking here keeps the file the merchant picked and sends a smaller copy of it.
    const upload = await shrinkProductPhoto(file);
    const type = String(upload.type || file.type || "image/jpeg");
    const ext = (type.split("/")[1] || "jpg").replace(/[^a-z0-9]/gi, "").slice(0, 5) || "jpg";
    const path = `${providerId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const response = await fetch(`${API_ROOT}/storage/v1/object/product-photos/${path}`, {
      method: "POST",
      headers: { apikey: CONFIG.supabasePublishableKey, Authorization: `Bearer ${session.access_token}`, "Content-Type": type },
      body: upload
    });
    if (!response.ok) throw new Error("مقدرناش نرفع الصورة. جرّب تاني.");
    return `${API_ROOT}/storage/v1/object/public/product-photos/${path}`;
  },

  async saveProduct(values) {
    assertLiveWritesAllowed("إضافة منتج");
    const name = String(values?.name || "").trim(), price = Number(values?.price), stock = Number(values?.stock);
    if (name.length < 2 || name.length > 120) throw new Error("اكتب اسم المنتج (من 2 إلى 120 حرفًا).");
    if (!["market", "food", "supplies"].includes(values.category)) throw new Error("اختر تصنيف المنتج.");
    if (!Number.isInteger(price) || price < 1 || price > 100000) throw new Error("السعر من 1 إلى 100000 جنيه.");
    if (!Number.isInteger(stock) || stock < 0 || stock > 10000) throw new Error("المخزون من 0 إلى 10000.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const rows = await request("/rest/v1/rpc/merchant_add_product", { method: "POST", token: session.access_token, body: { p_name: name, p_category: values.category, p_price: price, p_stock: stock } });
    if (!Array.isArray(rows) || rows.length !== 1) throw new Error("لم يتم حفظ المنتج.");
    if (values?.imageUrl) {
      try {
        await request(`/rest/v1/products?${new URLSearchParams({ id: `eq.${Number(rows[0].out_id)}` })}`, {
          method: "PATCH", token: session.access_token, headers: { Prefer: "return=representation" }, body: { image_url: String(values.imageUrl) }
        });
      } catch { /* the product is saved; the merchant can add the photo from the card */ }
    }
    return rows[0];
  },

  async importProducts(rows, commit) {
    if (commit) assertLiveWritesAllowed("استيراد منتجات");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/merchant_import_products", { method: "POST", token: session.access_token, body: { p_rows: rows, p_commit: commit === true } });
  },

  async staffImportProducts(merchantId, rows, commit) {
    if (commit) assertLiveWritesAllowed("استيراد منتجات");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/staff_import_products", { method: "POST", token: session.access_token, body: { p_merchant: merchantId, p_rows: rows, p_commit: commit === true } });
  },

  async updateProduct(productId, changes) {
    assertLiveWritesAllowed("تعديل منتج");
    if (!Number.isInteger(Number(productId))) throw new Error("اختر المنتج.");
    const body = {};
    if (changes && "active" in changes) body.active = changes.active === true;
    if (changes && "name" in changes) {
      const name = String(changes.name || "").trim();
      if (name.length < 2 || name.length > 120) throw new Error("اكتب اسم المنتج (من 2 إلى 120 حرفًا).");
      body.name = name;
    }
    if (changes && "price" in changes) {
      const price = Number(changes.price);
      if (!Number.isInteger(price) || price < 1 || price > 100000) throw new Error("السعر من 1 إلى 100000 جنيه.");
      body.price_egp = price;
    }
    if (changes && "category" in changes) {
      if (!["market", "food", "supplies"].includes(changes.category)) throw new Error("اختر تصنيف المنتج.");
      body.category = changes.category;
    }
    if (changes && "keywords" in changes) {
      const words = (Array.isArray(changes.keywords) ? changes.keywords : [])
        .map((word) => String(word || "").trim().slice(0, 30))
        .filter(Boolean)
        .slice(0, 12);
      body.keywords = words;
    }
    if (changes && "stock" in changes) {
      const stock = Number(changes.stock);
      if (!Number.isInteger(stock) || stock < 0 || stock > 1000000) throw new Error("المخزون من 0 إلى 1000000.");
      body.stock = stock;
    }
    if (changes && "image_url" in changes) {
      const url = String(changes.image_url || "").trim();
      if (url && !/^https:\/\//.test(url)) throw new Error("رابط الصورة غير صالح.");
      body.image_url = url || null;
    }
    if (!Object.keys(body).length) throw new Error("لا يوجد تغيير.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const rows = await request(`/rest/v1/products?${new URLSearchParams({ id: `eq.${Number(productId)}` })}`, { method: "PATCH", token: session.access_token, headers: { Prefer: "return=representation" }, body });
    if (!Array.isArray(rows) || rows.length !== 1) throw new Error("لم يتم تعديل المنتج. قد لا يكون ملكك.");
    return rows[0];
  },

  async pharmacyQuote(values) {
    assertLiveWritesAllowed("الرد على روشتة");
    const price = Number(values?.price), eta = values?.eta === "" || values?.eta == null ? null : Number(values.eta);
    if (!values?.requestId) throw new Error("اختر الطلب.");
    if (!Number.isInteger(price) || price < 1 || price > 20000) throw new Error("السعر من 1 إلى 20000.");
    if (eta !== null && (!Number.isInteger(eta) || eta < 5 || eta > 2880)) throw new Error("مدة التوصيل من 5 إلى 2880 دقيقة.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/pharmacy_quote_request", {
      method: "POST", token: session.access_token,
      body: { p_request: values.requestId, p_price: price, p_note: String(values.note || "").trim() || null, p_delivery: values.delivery === true, p_eta: eta }
    });
  },

  async upsertLabTest(values) {
    assertLiveWritesAllowed("تحديث سعر تحليل");
    const name = String(values?.name || "").trim(), price = Number(values?.price);
    if (!["lab", "radiology"].includes(values?.kind)) throw new Error("نوع الحساب غير مناسب.");
    if (name.length < 3 || name.length > 120) throw new Error("اكتب اسم التحليل أو الأشعة.");
    if (!Number.isInteger(price) || price < 1 || price > 20000) throw new Error("السعر من 1 إلى 20000.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/provider_upsert_lab_test", { method: "POST", token: session.access_token, body: { p_name: name, p_kind: values.kind, p_price: price } });
  },

  async setLabTestActive(testId, active) {
    assertLiveWritesAllowed("تعديل تحليل");
    if (!testId) throw new Error("اختر التحليل.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/provider_set_lab_test_active", { method: "POST", token: session.access_token, body: { p_test: testId, p_active: active === true } });
  },

  // Returns a short-lived blob URL for the prescription file. Reads go straight to private storage (see draft 0801 for the audited proxy path).
  async getPrescriptionFileUrl(path) {
    if (!/^[0-9a-f-]{36}\/[A-Za-z0-9._-]{1,80}$/.test(String(path || ""))) throw new Error("مسار الملف غير صالح.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const response = await fetch(`${API_ROOT}/storage/v1/object/authenticated/prescriptions/${path}`, { headers: { apikey: CONFIG.supabasePublishableKey, Authorization: `Bearer ${session.access_token}` }, cache: "no-store" });
    if (!response.ok) throw new Error("تعذر فتح المرفق. قد يكون الطلب أُغلق أو سُحبت المشاركة.");
    return URL.createObjectURL(await response.blob());
  },

  async getMedicalNotes() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    const token = session.access_token;
    try {
      const notes = await request(`/rest/v1/medical_notes?${new URLSearchParams({ select: "id,note,created_at,order_id", order: "created_at.desc", limit: "30" })}`, { token });
      const targets = await request(`/rest/v1/orders?${new URLSearchParams({ select: "id,ref,created_at,customer_id", sector: "in.(clinic,nursing)", order: "created_at.desc", limit: "20" })}`, { token }).catch(() => []);
      return { notes, targets };
    } catch (error) {
      if (/medical_notes|schema cache|relation/i.test(String(error?.message))) return null;
      throw error;
    }
  },

  // The clinic a doctor belongs to, and the numbers that belong to it. Both come from the database so the
  // screen never counts anything itself. Null when the doctor has no clinic, and the screen keeps the
  // doctor-only file it had before.
  async getClinicStats() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    try {
      const clinic = await request("/rest/v1/rpc/my_clinic", { method: "POST", token: session.access_token, body: {} });
      if (!clinic || typeof clinic !== "string") return null;
      const stats = await request("/rest/v1/rpc/clinic_case_stats", { method: "POST", token: session.access_token, body: { p_clinic: clinic } });
      return { clinic, stats: stats && typeof stats === "object" ? stats : null };
    } catch {
      return null;
    }
  },

  // The clinic's follow-up: a day the doctor picks in the patient file. It holds no slot and creates no
  // order; the patient gets one in-app notification when it is set.
  async createClinicFollowup(patientId, dueOn, note) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return await request("/rest/v1/rpc/clinic_followup_create", {
      method: "POST", token: session.access_token,
      body: { p_patient: patientId, p_due: dueOn, p_note: note || null }
    });
  },

  async getClinicFollowups(patientId) {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    return (await request("/rest/v1/rpc/clinic_followups_list", {
      method: "POST", token: session.access_token, body: { p_patient: patientId }
    })) || [];
  },

  async getMyFollowups() {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    return (await request("/rest/v1/rpc/my_followups", { method: "POST", token: session.access_token })) || [];
  },

  async getClinicPatientFile(patientId, clinicId) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(patientId || ""))) throw new Error("اختر المريض.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const clinic = String(clinicId || "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clinic)) throw new Error("حسابك مش مربوط بعيادة.");
    try {
      return await request("/rest/v1/rpc/clinic_patient_file", { method: "POST", token: session.access_token, body: { p_clinic: clinic, p_patient: patientId } });
    } catch (error) {
      throw new Error(patientFileDeniedMessage(error?.message));
    }
  },

  async getPatientFileName(patientId) {
    if (!patientId) return "";
    const session = await getValidSession();
    if (!session?.access_token) return "";
    const name = await request("/rest/v1/rpc/patient_file_name", { method: "POST", token: session.access_token, body: { p_patient: patientId } });
    return typeof name === "string" ? name : "";
  },

  async doctorOpenPatientFile(patientId) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(patientId || ""))) throw new Error("اختر المريض.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    try {
      return await request("/rest/v1/rpc/doctor_open_patient_file", { method: "POST", token: session.access_token, body: { p_patient: patientId } });
    } catch (error) {
      throw new Error(patientFileDeniedMessage(error?.message));
    }
  },

  async doctorAddNote(values) {
    assertLiveWritesAllowed("إضافة ملاحظة طبية");
    const note = String(values?.note || "").trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(values?.orderId || ""))) throw new Error("اختر الحالة.");
    if (note.length < 3 || note.length > 2000) throw new Error("الملاحظة من 3 إلى 2000 حرف.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/doctor_add_note", { method: "POST", token: session.access_token, body: { p_order: values.orderId, p_note: note } });
  },

  async closePrescription(requestId) {
    assertLiveWritesAllowed("إغلاق الطلب");
    if (!requestId) throw new Error("اختر الطلب.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/customer_close_prescription_request", { method: "POST", token: session.access_token, body: { p_request: requestId } });
  },

  async teacherCreateSession(values) {
    assertLiveWritesAllowed("إنشاء حصة");
    const title = String(values?.title || "").trim(), subject = String(values?.subject || "").trim();
    const seats = Number(values?.seats), price = Number(values?.price), minutes = Number(values?.minutes || 60);
    if (title.length < 3 || subject.length < 2) throw new Error("اكتب عنوان الحصة والمادة.");
    if (!values?.starts || Number.isNaN(new Date(values.starts).getTime())) throw new Error("اختر موعد الحصة.");
    if (!Number.isInteger(seats) || seats < 1 || seats > 30) throw new Error("عدد المقاعد من 1 إلى 30.");
    if (!Number.isInteger(price) || price < 0 || price > 5000) throw new Error("السعر من 0 إلى 5000.");
    if (!["online", "in_person"].includes(values?.mode)) throw new Error("اختر نوع الحصة.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    if (values?.course) {
      // A session of a course is free to join for enrolled students; the course carries any price.
      return request("/rest/v1/rpc/teacher_create_course_session", {
        method: "POST", token: session.access_token,
        body: { p_course: String(values.course), p_title: title, p_subject: subject, p_starts: new Date(values.starts).toISOString(), p_minutes: minutes, p_mode: values.mode, p_seats: seats }
      });
    }
    return request("/rest/v1/rpc/teacher_create_session", {
      method: "POST", token: session.access_token,
      body: { p_title: title, p_subject: subject, p_starts: new Date(values.starts).toISOString(), p_minutes: minutes, p_mode: values.mode, p_seats: seats, p_price: price }
    });
  },

  async getSessionLinks() {
    const session = await getValidSession();
    if (!session?.access_token) return {};
    try {
      const rows = await request("/rest/v1/session_join_links?select=session_id,url", { token: session.access_token });
      return Object.fromEntries((Array.isArray(rows) ? rows : []).map((row) => [row.session_id, row.url]));
    } catch (error) {
      if (/session_join_links/.test(String(error?.message))) return {};
      throw error;
    }
  },

  async teacherSetSessionLink(sessionId, url) {
    assertLiveWritesAllowed("حفظ رابط الحصة");
    if (!sessionId) throw new Error("اختر الحصة.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/teacher_set_session_link", { method: "POST", token: session.access_token, body: { p_session: sessionId, p_url: url } });
  },

  async teacherCancelSession(sessionId) {
    assertLiveWritesAllowed("إلغاء حصة");
    if (!sessionId) throw new Error("اختر الحصة.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/teacher_cancel_session", { method: "POST", token: session.access_token, body: { p_session: sessionId } });
  },

  // View counting is fire-and-forget: a failed count must never block browsing.
  async recordView(kind, id, visitorKey) {
    try {
      await request("/rest/v1/rpc/record_view", { method: "POST", body: { p_kind: String(kind), p_target: String(id), p_visitor_key: String(visitorKey || "") } });
    } catch { /* counting is best effort */ }
  },

  // Admin only: what people open, add and search for, in one read. The function checks the role.
  async getAdminAnalytics(days = 30) {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    try {
      return await request("/rest/v1/rpc/admin_analytics", { method: "POST", token: session.access_token, body: { p_days: Number(days) || 30 } });
    } catch { return null; }
  },

  // Cash payment record. The merchant of the order, or an admin, records a different amount than the due one.
  async setOrderPayment(orderId, collectedEgp, note = "") {
    assertLiveWritesAllowed("تسجيل التحصيل");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/set_order_payment", { method: "POST", token: session.access_token, body: { p_order: orderId, p_collected_egp: Math.round(Number(collectedEgp)), p_note: String(note || "").trim().slice(0, 200) || null } });
  },

  // Admin only: order cash by day and by merchant. Not the courier ledger.
  async getAdminPaymentSummary(days = 14) {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    try {
      return await request("/rest/v1/rpc/admin_payment_summary", { method: "POST", token: session.access_token, body: { p_days: Number(days) || 14 } });
    } catch { return null; }
  },

  async getMerchantViewStats() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    try {
      const rows = await request("/rest/v1/rpc/merchant_view_stats", { method: "POST", token: session.access_token, body: {} });
      return Array.isArray(rows) ? rows[0] || null : rows || null;
    } catch { return null; }
  },

  async getMerchantTopProducts(limit = 5) {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    try {
      const rows = await request("/rest/v1/rpc/merchant_top_products", { method: "POST", token: session.access_token, body: { p_limit: Number(limit) || 5 } });
      return Array.isArray(rows) ? rows : [];
    } catch { return []; }
  },

  // Visitor-facing catalogue reads. Each one goes through a view that exposes only public columns to the publishable key.
  async getPublicDoctors() {
    try {
      return await request(`/rest/v1/public_doctors?${new URLSearchParams({ select: "id,display_name,specialty,area,clinic_fee_egp", order: "display_name.asc", limit: "20" })}`, { token: null });
    } catch { return []; }
  },

  async getPublicNursingItems() {
    const base = { order: "id.asc", limit: "30" };
    try {
      // The range and the description arrived with the «محتاج إيه» batch; a backend that has not been
      // migrated yet still answers the plain three columns, so the section keeps working.
      return await request(`/rest/v1/public_nursing_items?${new URLSearchParams({ select: "id,name,price_egp,price_min_egp,price_max_egp,description", ...base })}`, { token: null });
    } catch {
      try {
        return await request(`/rest/v1/public_nursing_items?${new URLSearchParams({ select: "id,name,price_egp", ...base })}`, { token: null });
      } catch { return []; }
    }
  },

  // The clinic directory: places we list before they have an account. Public read, published only.
  async getPublicClinicDirectory() {
    const cols = "id,name,specialty,area,address,phone,hours_text,slug,lat,lng,photo_url";
    try {
      return await request(`/rest/v1/public_clinic_directory?${new URLSearchParams({ select: cols + ",facility_type,photo_width,photo_height", order: "name.asc", limit: "300" })}`, { token: null });
    } catch {
      // A backend that has not taken the facility_type column yet still lists its facilities.
      try { return await request(`/rest/v1/public_clinic_directory?${new URLSearchParams({ select: cols, order: "name.asc", limit: "300" })}`, { token: null }); }
      catch { return []; }
    }
  },

  // A queue number without an account: the function validates the facility, the day, the name and the phone,
  // and returns the same ticket when the same phone asks twice on the same day.
  async takeClinicTicket({ slug, day, visitType, name, phone }) {
    return await request(`/rest/v1/rpc/clinic_take_ticket`, {
      token: null,
      method: "POST",
      body: { p_slug: slug, p_day: day, p_visit_type: visitType, p_name: name, p_phone: phone }
    });
  },
  async getClinicTicket(id) {
    try {
      const rows = await request(`/rest/v1/rpc/clinic_ticket_view`, { token: null, method: "POST", body: { p_ticket: id } });
      return Array.isArray(rows) && rows.length ? rows[0] : null;
    } catch { return null; }
  },

  async getClinicBoard({ slug, key, day }) {
    const rows = await request(`/rest/v1/rpc/clinic_board`, {
      token: null,
      method: "POST",
      body: { p_slug: slug, p_key: key, p_day: day }
    });
    return Array.isArray(rows) && rows.length ? rows[0] : null;
  },
  async callNextClinicTicket({ slug, key, day }) {
    return await request(`/rest/v1/rpc/clinic_board_call_next`, {
      token: null,
      method: "POST",
      body: { p_slug: slug, p_key: key, p_day: day }
    });
  },
  async setClinicTicketStatus({ slug, key, ticket, status }) {
    return await request(`/rest/v1/rpc/clinic_board_set_status`, {
      token: null,
      method: "POST",
      body: { p_slug: slug, p_key: key, p_ticket: ticket, p_status: status }
    });
  },

  async getPublicClinicBySlug(slug) {
    try {
      const cols = "id,name,specialty,area,address,phone,hours_text,slug,lat,lng,photo_url";
      let rows;
      try {
        rows = await request(`/rest/v1/public_clinic_directory?${new URLSearchParams({ select: cols + ",facility_type,photo_width,photo_height", slug: `eq.${slug}`, limit: "1" })}`, { token: null });
      } catch {
        rows = await request(`/rest/v1/public_clinic_directory?${new URLSearchParams({ select: cols, slug: `eq.${slug}`, limit: "1" })}`, { token: null });
      }
      return Array.isArray(rows) && rows.length ? rows[0] : null;
    } catch { return null; }
  },

  // The approved, credential-checked providers behind those services: a visitor sees who is coming.
  async getPublicNursingProviders() {
    // No silent empty list: a read that failed has to be told apart from "nobody is approved yet",
    // otherwise the section drops the provider card and still offers the order form.
    return await request(`/rest/v1/public_nursing_providers?${new URLSearchParams({ select: "id,display_name,specialty,area,photo_url,services", order: "display_name.asc", limit: "30" })}`, { token: null });
  },

  // The sector's two reads in one request. A backend without the function still answers through the
  // two views, so the section keeps working while a migration is on its way.
  async getNursingSector() {
    try {
      const row = await request("/rest/v1/rpc/nursing_sector_public", { method: "POST", token: null, body: {} });
      const data = Array.isArray(row) ? row[0] : row;
      if (data && Array.isArray(data.items) && Array.isArray(data.providers)) {
        return { items: data.items, providers: data.providers, single: true };
      }
    } catch { /* no function yet: fall through to the two views */ }
    const [items, providers] = await Promise.all([
      dataApi.getPublicNursingItems(),
      dataApi.getPublicNursingProviders()
    ]);
    return { items, providers, single: false };
  },

  // A teacher's card is public: name, what he teaches, the area and his week, all readable before signing in.
  async getPublicTeachers() {
    try {
      return await request(`/rest/v1/public_teacher_pages?${new URLSearchParams({ select: "slug,id,display_name,teaches,area,price_egp,hours,rating_count,rating_avg,students_count", order: "display_name.asc", limit: "30" })}`, { token: null });
    } catch { return []; }
  },

  // One teacher's page, read by anyone with the link. Rating numbers are whatever the database really has.
  // The clinic page behind /c/<slug>: the clinic name, the doctor, the week and the fee, plus whether it
  // is still a preview. The function is granted to anon because the page is opened before anyone signs in.
  // The clinic's own address and number, for the printed sheet. Read straight from the provider row the
  // doctor owns; a clinic that has not filled them in prints nothing rather than something invented.
  // A one-tap preview link: /?lt=<token> trades the token for a fresh password and signs the doctor in,
  // so he can open his own clinic on his phone without ever typing one.
  async previewLoginAndSignIn(token) {
    const rows = await request("/rest/v1/rpc/preview_login", { method: "POST", token: null, body: { p_token: String(token || "") } });
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row?.email || !row?.password) throw new Error("اللينك ده مش صالح.");
    const result = await request("/auth/v1/token?grant_type=password", { method: "POST", token: null, body: { email: row.email, password: row.password } });
    return saveSession(result);
  },

  // Where the patient stands in today's queue at this doctor: a number, and how many are ahead.
  // A newborn visit moves to the front of the day. The clinic can take the flag off again.
  async clinicSetNewborn(orderId, on) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/clinic_set_newborn", { method: "POST", token: session.access_token, body: { p_order: orderId, p_on: Boolean(on) } });
  },

  // The secretary's side of the clinic: her queue, and the three moves she makes on it.
  async clinicStaffMe() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    try {
      const rows = await request("/rest/v1/rpc/clinic_staff_me", { method: "POST", token: session.access_token, body: {} });
      return Array.isArray(rows) && rows.length ? rows[0] : null;
    } catch { return null; }
  },

  async clinicStaffQueue() {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    const rows = await request("/rest/v1/rpc/clinic_staff_queue", { method: "POST", token: session.access_token, body: {} });
    return Array.isArray(rows) ? rows : [];
  },

  // «وصلت»: the booking becomes a person standing in the room.
  async clinicStaffArrive(orderId) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/clinic_staff_arrive", { method: "POST", token: session.access_token, body: { p_order: orderId } });
  },

  // The one big button: call whoever is standing at the head of the queue.
  async clinicStaffCallNext() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const rows = await request("/rest/v1/rpc/clinic_staff_call_next", { method: "POST", token: session.access_token, body: {} });
    return Array.isArray(rows) ? rows[0] || null : rows;
  },

  // Someone who walked in without booking. A name, an optional phone, nothing medical.
  async clinicStaffAddWalkin(name, phone, newborn) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const rows = await request("/rest/v1/rpc/clinic_staff_add_walkin", { method: "POST", token: session.access_token, body: { p_name: name, p_phone: phone || null, p_newborn: Boolean(newborn) } });
    return Array.isArray(rows) ? rows[0] || null : rows;
  },

  // «مش هقدر أجي»: the patient gives the slot back before it starts, and the clinic hears it.
  async clinicPatientCancelAppointment(orderId, reason) {
    assertLiveWritesAllowed("إلغاء موعد");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/clinic_patient_cancel_appointment", { method: "POST", token: session.access_token, body: { p_order: orderId, p_reason: reason || null } });
  },

  // The patient says he is here from his own phone.
  async clinicPatientArrive(orderId) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/clinic_patient_arrive", { method: "POST", token: session.access_token, body: { p_order: orderId } });
  },

  async clinicStaffSetStatus(orderId, to) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/clinic_staff_set_status", { method: "POST", token: session.access_token, body: { p_order: orderId, p_to: to } });
  },

  async clinicStaffClearPriority(orderId) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/clinic_staff_clear_priority", { method: "POST", token: session.access_token, body: { p_order: orderId } });
  },

  async clinicStaffInvite(name, phone) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/clinic_staff_invite", { method: "POST", token: session.access_token, body: { p_name: name, p_phone: phone } });
  },

  async clinicStaffJoin(code) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/clinic_staff_join", { method: "POST", token: session.access_token, body: { p_code: code } });
  },

  async clinicQueue(orderId) {
    const session = await getValidSession();
    if (!session?.access_token || !orderId) return null;
    const rows = await request("/rest/v1/rpc/clinic_queue", { method: "POST", token: session.access_token, body: { p_order: orderId } });
    return Array.isArray(rows) && rows.length ? rows[0] : null;
  },

  async getProviderContact(userId) {
    if (!userId) return null;
    const session = await getValidSession();
    if (!session?.access_token) return null;
    const rows = await request(`/rest/v1/providers?${new URLSearchParams({ select: "address,phone", user_id: `eq.${userId}`, limit: "1" })}`, { token: session.access_token });
    return Array.isArray(rows) && rows.length ? rows[0] : null;
  },

  async getDoctorPage(slug) {
    const clean = String(slug || "").trim().toLowerCase();
    if (!/^[a-z0-9-]{2,60}$/.test(clean)) return null;
    const rows = await request("/rest/v1/rpc/doctor_page", {
      method: "POST", token: null, body: { p_slug: clean }
    });
    return Array.isArray(rows) && rows.length ? rows[0] : null;
  },
  async getTeacherPage(slug) {
    const clean = String(slug || "").trim();
    // The page view carries the price and the honest rating. It is the first choice whenever it answers.
    try {
      const rows = await request(`/rest/v1/public_teacher_pages?${new URLSearchParams({ select: "slug,id,display_name,teaches,area,price_egp,hours,rating_count,rating_avg,students_count", slug: `eq.${clean}`, limit: "1" })}`, { token: null });
      if (Array.isArray(rows) && rows.length) return rows[0];
    } catch { /* the view may not be in the schema cache yet; the public card below still opens the page */ }
    // The same public teacher card the education section already reads, matched by the slug built from his id:
    // «t-» plus the first eight hex of the uuid. A visitor can always open the page this way.
    try {
      const list = await request(`/rest/v1/public_teachers?${new URLSearchParams({ select: "id,display_name,teaches,area,hours", limit: "200" })}`, { token: null });
      const row = (Array.isArray(list) ? list : []).find((r) => teacherSlugFor(r && r.id) === clean);
      if (!row) return null;
      return { slug: clean, id: row.id, display_name: row.display_name, teaches: row.teaches, area: row.area, hours: row.hours, price_egp: 0, rating_count: 0, rating_avg: null, students_count: 0 };
    } catch { return null; }
  },

  // The request goes to the teacher on Telegram when he is linked, and to the founder when he is not.
  async requestTeacher({ slug, name, phone, wants }) {
    assertLiveWritesAllowed("إرسال الطلب للمدرس");
    return request("/rest/v1/rpc/request_teacher", {
      method: "POST",
      token: null,
      body: {
        p_slug: String(slug || "").trim(),
        p_name: String(name || "").trim(),
        p_phone: String(phone || "").trim(),
        p_wants: String(wants || "").trim()
      }
    });
  },

  async rateTeacher({ slug, rating, note }) {
    assertLiveWritesAllowed("تقييم المدرس");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/rate_teacher", {
      method: "POST",
      token: session.access_token,
      body: { p_slug: String(slug || "").trim(), p_rating: Number(rating), p_note: String(note || "").trim() || null }
    });
  },

  async getPublicCourses() {
    try {
      const rows = await request(`/rest/v1/public_courses?${new URLSearchParams({ select: "id,title,subject,description,lessons,mode,price_egp,seats,teacher_name", order: "created_at.desc", limit: "50" })}`, { token: null });
      return (Array.isArray(rows) ? rows : []).map((row) => ({ ...row, teacher: row.teacher_name ? { display_name: row.teacher_name } : null }));
    } catch { return []; }
  },

  async getDoctors() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    const query = new URLSearchParams({
      select: "id,display_name,specialty,area,clinic_fee_egp",
      kind: "eq.doctor", approved: "eq.true", active: "eq.true", is_test: "eq.false",
      order: "display_name.asc", limit: "20"
    });
    try {
      return await request(`/rest/v1/providers?${query}`, { token: session.access_token });
    } catch (error) {
      // Per-doctor fee column exists only after the fee draft.
      if (!/clinic_fee_egp/.test(String(error?.message))) throw error;
      query.set("select", "id,display_name,specialty,area");
      return request(`/rest/v1/providers?${query}`, { token: session.access_token });
    }
  },

  async getClinicFees() {
    const session = await getValidSession();
    if (!session?.access_token) return {};
    const rows = await request(`/rest/v1/providers?${new URLSearchParams({ select: "id,clinic_fee_egp", kind: "eq.doctor", limit: "100" })}`, { token: session.access_token });
    return Object.fromEntries((Array.isArray(rows) ? rows : []).map((r) => [r.id, r.clinic_fee_egp]));
  },

  async adminSetClinicFee(providerId, fee) {
    assertLiveWritesAllowed("سعر الكشف");
    const n = Number(fee);
    if (!Number.isInteger(n) || n < 1 || n > 100000) throw new Error("اكتب سعر كشف صحيح بالجنيه.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/admin_set_clinic_fee", { method: "POST", token: session.access_token, body: { p_provider: providerId, p_fee: n } });
  },

  async getMySchedule(providerId) {
    const session = await getValidSession();
    if (!session?.access_token || !providerId) return [];
    const rows = await request(`/rest/v1/provider_schedules?${new URLSearchParams({ select: "weekday,start_time,end_time,slot_minutes,active", provider_id: `eq.${providerId}`, order: "weekday.asc", limit: "20" })}`, { token: session.access_token });
    return Array.isArray(rows) ? rows : [];
  },

  async doctorSetSchedule(weekday, start, end, slot) {
    assertLiveWritesAllowed("جدول المواعيد");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/doctor_set_schedule", { method: "POST", token: session.access_token, body: { p_weekday: Number(weekday), p_start: start, p_end: end, p_slot: Number(slot) } });
  },

  async doctorClearScheduleDay(weekday) {
    assertLiveWritesAllowed("جدول المواعيد");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/doctor_clear_schedule_day", { method: "POST", token: session.access_token, body: { p_weekday: Number(weekday) } });
  },

  async getDeliveryPromo() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    const rows = await request("/rest/v1/rpc/delivery_promo_public", { method: "POST", token: session.access_token, body: {} });
    return Array.isArray(rows) ? (rows[0] || null) : rows;
  },

  // Which sectors have an approved provider. Public: signed-out visitors see the same tiles. null = unknown, show nothing special.
  async getSectorAvailability() {
    try {
      const rows = await request("/rest/v1/rpc/sector_availability", { method: "POST", token: null, body: {} });
      if (!Array.isArray(rows)) return null;
      return Object.fromEntries(rows.map((r) => [String(r.sector), r.available === true]));
    } catch { return null; }
  },

  // Which services have a provider who can actually take the work. Public, and optional: on a backend
  // where service_supply() is not installed yet this returns null and the app falls back to the
  // public_orderable flag. A Map of service_item_id -> covered, or null when unknown.
  async getServiceSupply() {
    try {
      const rows = await request("/rest/v1/rpc/service_supply", { method: "POST", token: null, body: {} });
      if (!Array.isArray(rows)) return null;
      return new Map(rows.map((r) => [Number(r.service_item_id), r.covered === true]));
    } catch { return null; }
  },

  async locatePoint(lat, lng) {    let token = null;
    try { token = (await getValidSession())?.access_token || null; } catch { token = null; }
    const rows = await request("/rest/v1/rpc/locate_point", { method: "POST", token, body: { p_lat: Number(lat), p_lng: Number(lng) } });
    const r = Array.isArray(rows) ? rows[0] : rows;
    return r ? { zone: r.out_zone || "", area: r.out_area || "", savedAddress: r.out_saved_address || "", savedLandmark: r.out_saved_landmark || "" } : null;
  },

  async getDeliveryAreas() {
    // The list of areas is public: signed-out visitors read it with the publishable key alone.
    const session = await getValidSession();
    const rows = await request("/rest/v1/rpc/delivery_areas_public", { method: "POST", token: session?.access_token || null, body: {} });
    return Array.isArray(rows) ? rows.map((r) => ({ name: r.out_name, zone: r.out_zone || "inside" })) : [];
  },

  async getDeliveryPromoStatus() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    const rows = await request("/rest/v1/rpc/admin_delivery_promo_status", { method: "POST", token: session.access_token, body: {} });
    return Array.isArray(rows) ? (rows[0] || null) : rows;
  },

  async adminSetDeliveryPromo(v) {
    assertLiveWritesAllowed("عرض التوصيل");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const int = (x) => (x === "" || x == null ? null : Number(x));
    return request("/rest/v1/rpc/admin_set_delivery_promo", { method: "POST", token: session.access_token, body: {
      p_enabled: v.enabled === true, p_list_fee: int(v.listFee), p_starts: v.starts || null, p_ends: v.ends || null,
      p_max_free: int(v.maxFree), p_per_customer: int(v.perCustomer), p_pay_inside: int(v.payInside), p_pay_outside: int(v.payOutside), p_budget: int(v.budget) } });
  },

  async adminSetDeliveryAreas(inside, outside) {
    assertLiveWritesAllowed("مناطق التوصيل");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/admin_set_delivery_areas", { method: "POST", token: session.access_token, body: { p_inside: inside, p_outside: outside } });
  },

  async staffDispatchOrder(orderId, area) {
    assertLiveWritesAllowed("تحويل الطلب لمندوب");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/staff_dispatch_order", { method: "POST", token: session.access_token, body: area ? { p_order: orderId, p_area: area } : { p_order: orderId } });
  },

  // Weekly clinic hours for the public doctor list. Readable signed out: it is opening hours, nothing personal.
  async getClinicDoctorHours() {
    try {
      const rows = await request("/rest/v1/rpc/clinic_doctor_hours", { method: "POST", token: null, body: {} });
      return Array.isArray(rows) ? rows : [];
    } catch { return []; }
  },

  async getClinicSlots(providerId, day) {
    if (!providerId || !/^\d{4}-\d{2}-\d{2}$/.test(String(day || ""))) return [];
    // Opening hours, not personal data: the slot function is granted to anon, so a signed-out visitor
    // must still see the free times or nobody can book a clinic appointment.
    const rows = await request("/rest/v1/rpc/clinic_available_slots", {
      method: "POST", token: null, body: { p_provider: providerId, p_day: day }
    });
    return Array.isArray(rows) ? rows.map((r) => r.slot) : [];
  },

  async bookClinicSlot(providerId, slot, notes) {
    assertLiveWritesAllowed("حجز موعد العيادة");
    if (!providerId || !slot) throw new Error("اختر الطبيب والموعد.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    try {
      return await request("/rest/v1/rpc/book_clinic_slot", {
        method: "POST", token: session.access_token,
        body: { p_provider: providerId, p_at: slot, p_notes: String(notes || "").trim().slice(0, 300) || null, p_source: "web" }
      });
    } catch (error) {
      if (/permission denied/i.test(String(error?.message))) throw new Error("حجز العيادات غير مفعل حاليًا.");
      throw error;
    }
  },

  async doctorSetAppointmentStatus(orderId, status, note = null) {
    assertLiveWritesAllowed("تحديث حالة الموعد");
    if (!orderId || !["confirmed", "in_progress", "done", "cancelled"].includes(status)) throw new Error("تحديث الحالة غير صالح.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/doctor_set_appointment_status", {
      method: "POST", token: session.access_token, body: { p_order: orderId, p_to: status, p_note: note }
    });
  },

  async getOrderProcedures(orderId) {
    const session = await getValidSession();
    if (!session?.access_token || !orderId) return null;
    try {
      return await request(`/rest/v1/consultation_procedures?${new URLSearchParams({
        select: "id,status,referral_label,procedure:procedure_types(name)",
        order_id: `eq.${orderId}`,
        order: "created_at.asc"
      })}`, { token: session.access_token });
    } catch { return null; }
  },

  async doctorRecordVisitOutcome(orderId, performed = null, cancelled = null, none = false) {
    assertLiveWritesAllowed("تسجيل إجراءات الزيارة");
    if (!orderId) throw new Error("الحجز غير محدد.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/doctor_record_visit_outcome", {
      method: "POST", token: session.access_token,
      body: { p_order: orderId, p_performed: performed, p_cancelled: cancelled, p_none: none === true }
    });
  },

  // Guest-safe seller names: the product_seller view exposes only the product id and the display name.
  async getProductSellers(ids, token) {
    const list = [...new Set((ids || []).map((id) => Number(id)).filter((id) => Number.isFinite(id)))];
    if (!list.length) return {};
    try {
      const rows = await request(`/rest/v1/product_seller?${new URLSearchParams({ select: "product_id,seller_name", product_id: `in.(${list.join(",")})` })}`, { token: token || null });
      return Object.fromEntries((Array.isArray(rows) ? rows : []).map((row) => [String(row.product_id), row.seller_name]));
    } catch { return {}; }
  },

  async getProducts() {
    const session = await getValidSession();
    // A visitor browses the shelves with the publishable key alone; row access is limited by the anon policy.
    const token = session?.access_token || null;
    const build = (select, category) => { const p = new URLSearchParams({ select, active: "eq.true", stock: "gt.0", order: "id.asc", limit: "50" }); if (category) p.set("category", `eq.${category}`); return p; };
    try {
      // One small page per category, so a big market catalogue cannot crowd out restaurants or supplies.
      const pages = await Promise.all(["market", "food", "supplies"].map((c) => request(`/rest/v1/products?${build(PRODUCT_SELECT, c)}`, { token })));
      const rows = pages.flat();
      const sellers = await this.getProductSellers(rows.map((row) => row.id), token);
      return rows.map((row) => (sellers[String(row.id)] ? { ...row, seller_name: sellers[String(row.id)] } : row));
    } catch (error) {
      // Before the category/aisle drafts are applied the extra columns do not exist.
      if (!/category|aisle|unit|image_url|barcode|sold_by|weight_step_g|options/.test(String(error?.message))) throw error;
      const rows = await request(`/rest/v1/products?${build("id,name,price_egp,discount_price_egp,stock")}`, { token });
      return Array.isArray(rows) ? rows.map((row) => ({ ...row, category: "market" })) : rows;
    }
  },

  // Server-side search and paging for big catalogues. Asks for one extra row to know whether more exist.
  // Product ids for one seller, read from the guest-safe product_seller view.
  async getSellerProductIds(sellerName, token = null) {
    const name = String(sellerName || "").trim().slice(0, 80);
    if (!name) return [];
    const ids = async (filter) => {
      const rows = await request(`/rest/v1/product_seller?${new URLSearchParams({ select: "product_id", seller_name: filter, limit: "200" })}`, { token });
      return (Array.isArray(rows) ? rows : []).map((row) => Number(row.product_id)).filter((n) => Number.isInteger(n));
    };
    try {
      const exact = await ids(`eq.${name}`);
      if (exact.length) return exact;
      // The card shows the seller name without the "(تجريبي)" tag the row still carries, so a filter
      // built from the display name has to fall back to a contains match before it calls the shelf empty.
      const bare = name.replace(/\([^)]*\)/g, " ").replace(/\s{2,}/g, " ").trim();
      if (!bare) return [];
      return await ids(`ilike.*${bare}*`);
    } catch { return []; }
  },

  // Merchant id to store slug, so a product card can open the seller's own store page instead of
  // only filtering the shelf. The public view is readable without a session.
  async getStoreDirectory() {
    try {
      const rows = await request(`/rest/v1/store_public?${new URLSearchParams({ select: "id,store_slug", limit: "200" })}`, { token: null });
      const map = {};
      for (const row of Array.isArray(rows) ? rows : []) {
        if (row?.id != null && row.store_slug) map[String(row.id)] = String(row.store_slug);
      }
      return map;
    } catch { return {}; }
  },

  async searchProducts({ category, q, aisle, seller, offset = 0, limit = 24 }) {
    const session = await getValidSession();
    const token = session?.access_token || null;
    if (!["market", "food", "supplies"].includes(category)) return { rows: [], more: false };
    const p = new URLSearchParams({ select: PRODUCT_SELECT, active: "eq.true", stock: "gt.0", category: `eq.${category}`, order: "id.asc", limit: String(limit + 1), offset: String(Math.max(0, Number(offset) || 0)) });
    const term = String(q || "").replace(/[%*,()\\]/g, " ").trim().slice(0, 60);
    if (term) p.set("name", `ilike.*${term}*`);
    const tokens = String(aisle || "").split(",").map((t) => t.trim()).filter((t) => /^[a-z]{3,12}$/.test(t));
    const named = [...new Set(tokens.filter((t) => t !== "none"))];
    const wantNone = tokens.includes("none");
    if (named.length && wantNone) p.set("or", `(aisle.in.(${named.join(",")}),aisle.is.null)`);
    else if (named.length === 1) p.set("aisle", `eq.${named[0]}`);
    else if (named.length > 1) p.set("aisle", `in.(${named.join(",")})`);
    else if (wantNone) p.set("aisle", "is.null");
    const sellerName = String(seller || "").trim().slice(0, 80);
    if (sellerName) {
      const ids = await this.getSellerProductIds(sellerName, token);
      if (!ids.length) return { rows: [], more: false };
      p.set("id", `in.(${ids.join(",")})`);
    }
    const rows = await request(`/rest/v1/products?${p}`, { token });
    const list = Array.isArray(rows) ? rows : [];
    return { rows: list.slice(0, limit), more: list.length > limit };
  },

  // A store link is public: a visitor who is not signed in reads the merchant behind the slug,
  // then that merchant's sellable products. Both reads use the public (anon) key only.
  async getStorePublic(slug) {
    const clean = String(slug || "").trim().toLowerCase().slice(0, 60);
    if (!/^[a-z0-9-]{2,60}$/.test(clean)) return null;
    const query = new URLSearchParams({ select: "id,store_slug,display_name,delivery_fee_egp,area", store_slug: `eq.${clean}`, limit: "1" });
    const rows = await request(`/rest/v1/store_public?${query}`, { token: null });
    return Array.isArray(rows) ? rows[0] || null : null;
  },

  async getStoreProducts(merchantId) {
    const id = String(merchantId || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return [];
    const query = new URLSearchParams({ select: PRODUCT_SELECT, merchant_id: `eq.${id}`, active: "eq.true", stock: "gt.0", order: "category.asc,id.asc", limit: "60" });
    const rows = await request(`/rest/v1/products?${query}`, { token: null });
    return Array.isArray(rows) ? rows : [];
  },

  // Ranked search: exact, prefix, substring, keyword, then similarity. Returns rows in rank order.
  async searchProductsRanked({ category, q, limit = 24 }) {
    const term = String(q || "").trim().slice(0, 60);
    if (!term) return { rows: [], fuzzy: false };
    const scored = await request("/rest/v1/rpc/wasla_search_products", {
      method: "POST",
      body: { p_category: category, p_q: term, p_limit: Math.max(1, Math.min(Number(limit) || 24, 60)) }
    }).catch(() => []);
    const list = Array.isArray(scored) ? scored : [];
    const ids = list.map((row) => Number(row.id)).filter((n) => Number.isInteger(n));
    if (!ids.length) return { rows: [], fuzzy: false };
    // Hydrate through the public read path: a visitor has no session token, and search must not
    // go empty just because of that.
    let rows = [];
    try {
      rows = await request(`/rest/v1/products?${new URLSearchParams({ select: PRODUCT_SELECT, id: `in.(${ids.join(",")})` })}`, { token: null });
    } catch { rows = []; }
    if (!Array.isArray(rows) || !rows.length) rows = await this.getProductsByIds(ids);
    const byId = new Map((Array.isArray(rows) ? rows : []).map((row) => [Number(row.id), row]));
    const best = Number(list[0]?.score) || 0;
    return { rows: ids.map((id) => byId.get(id)).filter(Boolean), fuzzy: best < 0.8 };
  },

  // A zero-result query is the raw material for the synonym list, so it is logged once per search.
  async logSearch({ q, scope, results }) {
    const term = String(q || "").trim().replace(/\s+/g, " ").slice(0, 60);
    if (!term) return;
    // Nothing that looks like a person is kept: a long digit run (phone, id), an email, or a sentence.
    const latin = term.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) & 15));
    if (latin.replace(/\D/g, "").length >= 7) return;
    if (/@/.test(term) || term.split(" ").length > 5) return;
    try {
      await request("/rest/v1/search_queries", {
        method: "POST",
        body: { q: term, scope: String(scope || "").slice(0, 40), results: Number(results) || 0 },
        headers: { Prefer: "return=minimal" }
      });
    } catch { /* logging must never block a search */ }
  },

  async getProductsByIds(ids) {
    const session = await getValidSession();
    const list = [...new Set((ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 30);
    if (!session?.access_token || !list.length) return [];
    const p = new URLSearchParams({ select: PRODUCT_SELECT, active: "eq.true", stock: "gt.0", id: `in.(${list.join(",")})` });
    const rows = await request(`/rest/v1/products?${p}`, { token: session.access_token });
    return Array.isArray(rows) ? rows : [];
  },

  // One tap after delivery rates the whole delivered batch; the function checks ownership and status.
  async rateOrders(orderIds, stars, comment = null) {
    assertLiveWritesAllowed("تقييم الطلب");
    const ids = (orderIds || []).map(String).filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 20);
    const value = Number(stars);
    if (!ids.length) throw new Error("الطلب غير صالح.");
    if (!Number.isInteger(value) || value < 1 || value > 5) throw new Error("التقييم من ١ لـ ٥ نجوم.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول الأول.");
    return request("/rest/v1/rpc/rate_orders", {
      method: "POST",
      token: session.access_token,
      body: { p_orders: ids, p_stars: value, p_comment: comment ? String(comment).slice(0, 300) : null }
    });
  },

  async getMyRatings() {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    const rows = await request(`/rest/v1/order_ratings?${new URLSearchParams({ select: "order_id,stars", order: "created_at.desc", limit: "200" })}`, { token: session.access_token });
    return Array.isArray(rows) ? rows : [];
  },

  // Public averages. Small table, read once, so a product card never waits on its own request.
  async getRatingStats() {
    const rows = await request(`/rest/v1/rating_stats?${new URLSearchParams({ select: "provider_id,product_id,avg_stars,ratings", limit: "500" })}`, { token: null }).catch(() => []);
    return Array.isArray(rows) ? rows : [];
  },

  async getMerchantFees(ids) {
    const list = [...new Set((ids || []).map(String).filter((id) => /^[0-9a-f-]{36}$/i.test(id)))];
    if (!list.length) return {};
    const session = await getValidSession();
    if (!session?.access_token) return {};
    try {
      const rows = await request(`/rest/v1/providers?${new URLSearchParams({ select: "id,delivery_fee_egp", id: `in.(${list.join(",")})` })}`, { token: session.access_token });
      return Object.fromEntries((Array.isArray(rows) ? rows : []).map((row) => [String(row.id), Number(row.delivery_fee_egp) || 0]));
    } catch { return {}; }
  },

  async customerChannelToken() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/customer_channel_token", { method: "POST", token: session.access_token, body: {} });
  },

  async setMerchantDeliveryMode(mode) {
    assertLiveWritesAllowed("طريقة التوصيل");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/merchant_set_delivery_mode", { method: "POST", token: session.access_token, body: { p_mode: String(mode) } });
  },

  async setMerchantDeliveryFee(fee) {
    assertLiveWritesAllowed("رسوم التوصيل");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/merchant_set_delivery_fee", { method: "POST", token: session.access_token, body: { p_fee: Number(fee) } });
  },

  async getMerchantNames(ids) {
    const list = [...new Set((ids || []).map(String).filter((id) => /^[0-9a-f-]{36}$/i.test(id)))];
    if (!list.length) return {};
    const session = await getValidSession();
    if (!session?.access_token) return {};
    try {
      const rows = await request(`/rest/v1/providers?${new URLSearchParams({ select: "id,display_name", id: `in.(${list.join(",")})` })}`, { token: session.access_token });
      return Object.fromEntries((Array.isArray(rows) ? rows : []).map((row) => [String(row.id), row.display_name]));
    } catch { return {}; }
  },

  // The pickup times a cart offers are the merchant's own working hours, read from provider_schedules
  // through merchant_slots. A merchant with no rows there returns nothing, and the cart says
  // «في أقرب وقت» rather than inventing a time he never agreed to.
  async merchantSlots(providerId) {
    try { return await request("/rest/v1/rpc/merchant_slots", { method: "POST", body: { p_provider: providerId, p_days: 7 } }); }
    catch { return null; }
  },

  // The cart shows the numbers the order will actually charge: the database computes them with the same
  // function the order uses, so nothing can change between the button and the order row.
  async cartQuote(lines) {
    const clean = (Array.isArray(lines) ? lines : []).map((line) => {
      const out = { product: Number(line.product) };
      if (line.weight_g != null) out.weight_g = Number(line.weight_g); else out.qty = Number(line.qty);
      if (line.options && typeof line.options === "object" && Object.keys(line.options).length) out.options = line.options;
      return out;
    });
    if (!clean.length) return null;
    const rows = await request("/rest/v1/rpc/cart_quote", { method: "POST", body: { p_lines: clean } });
    return Array.isArray(rows) ? rows[0] || null : rows || null;
  },

  async placeCartOrder(lines, address, notes, preferredAt) {
    assertLiveWritesAllowed("طلب منتجات");
    const clean = (Array.isArray(lines) ? lines : []).map((line) => {
      const out = { product: Number(line.product) };
      if (line.weight_g != null) out.weight_g = Number(line.weight_g); else out.qty = Number(line.qty);
      if (line.options && typeof line.options === "object" && Object.keys(line.options).length) out.options = line.options;
      if (line.note) out.note = String(line.note).slice(0, 60);
      return out;
    });
    if (!clean.length || clean.length > 10) throw new Error("السلة من 1 إلى 10 أصناف.");
    if (clean.some((line) => !Number.isInteger(line.product) || (line.weight_g != null ? (!Number.isInteger(line.weight_g) || line.weight_g < 50 || line.weight_g > 20000) : (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > 20)))) throw new Error("الكمية أو الوزن غير صالح.");
    const a = String(address || "").trim();
    if (a.length < 5) throw new Error("اكتب عنوان التسليم بوضوح.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/place_cart_order", {
      method: "POST", token: session.access_token,
      body: { p_lines: clean, p_address: a, p_notes: String(notes || "").trim().slice(0, 300) || null, p_source: "web", p_preferred_at: preferredAt || null }
    });
  },

  async setProductSaleOptions(productId, { soldBy, stepG, options }) {
    assertLiveWritesAllowed("تعديل طريقة بيع منتج");
    if (!Number.isInteger(Number(productId))) throw new Error("اختر المنتج.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/set_product_sale_options", { method: "POST", token: session.access_token, body: { p_product: Number(productId), p_sold_by: soldBy === "weight" ? "weight" : "unit", p_step_g: Number(stepG) || 250, p_options: Array.isArray(options) ? options : [] } });
  },

  async setProductAisle(productId, aisle) {
    assertLiveWritesAllowed("تعديل قسم منتج");
    if (!Number.isInteger(Number(productId))) throw new Error("اختر المنتج.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/set_product_aisle", { method: "POST", token: session.access_token, body: { p_product: Number(productId), p_aisle: String(aisle || "") } });
  },

  async merchantRespondStoreOrder(orderId, accept, note = null) {
    assertLiveWritesAllowed("الرد على طلب متجر");
    if (!orderId || typeof accept !== "boolean") throw new Error("بيانات الرد غير صالحة.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/merchant_respond_store_order", {
      method: "POST", token: session.access_token,
      body: { p_order: orderId, p_accept: accept, p_note: note ? String(note).slice(0, 300) : null }
    });
  },

  async placeProductOrder(productId, qty, address, notes) {
    assertLiveWritesAllowed("طلب منتج");
    const q = Number(qty);
    if (!productId) throw new Error("اختر المنتج.");
    if (!Number.isInteger(q) || q < 1 || q > 20) throw new Error("الكمية من 1 إلى 20.");
    const a = String(address || "").trim();
    if (a.length < 4) throw new Error("اكتب عنوان التسليم بوضوح.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    try {
      return await request("/rest/v1/rpc/place_product_order", {
        method: "POST", token: session.access_token,
        body: { p_product: Number(productId), p_qty: q, p_address: a, p_notes: String(notes || "").trim().slice(0, 300) || null, p_source: "web" }
      });
    } catch (error) {
      if (/permission denied/i.test(String(error?.message))) throw new Error("طلب المنتجات غير مفعل حاليًا.");
      throw error;
    }
  },

  async getNursingItems() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    const query = new URLSearchParams({ select: "id,name,price_egp", sector: "eq.nursing", active: "eq.true", nursing_intake_open: "eq.true", order: "id.asc" });
    return request(`/rest/v1/service_items?${query}`, { token: session.access_token });
  },

  // Health-data consent is separate from terms and privacy. It is asked at the nursing form, never silently.
  // «محتاج إيه»: the voice note goes to a private bucket under the customer's own folder, and the order
  // carries its path. The text is what the provider reads; the recording is what he can hear.
  async uploadOrderNeedAudio(blob) {
    assertLiveWritesAllowed("تسجيل الاحتياج");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    if (!blob || !blob.size) throw new Error("التسجيل فاضي، جرّب تاني.");
    if (blob.size > 4 * 1024 * 1024) throw new Error("التسجيل طويل أوي. جرّب تسجيل أقصر.");
    const type = String(blob.type || "audio/webm");
    const ext = /mp4|m4a|aac/.test(type) ? "m4a" : /ogg/.test(type) ? "ogg" : "webm";
    const path = `${session.user.id}/${crypto.randomUUID()}.${ext}`;
    const up = await fetch(`${API_ROOT}/storage/v1/object/order-needs/${path}`, {
      method: "POST",
      headers: { apikey: CONFIG.supabasePublishableKey, Authorization: `Bearer ${session.access_token}`, "Content-Type": type },
      body: blob
    });
    if (!up.ok) throw new Error("تعذر رفع التسجيل. جرّب تاني.");
    return path;
  },

  async getOrderNeedAudioUrl(path) {
    if (!/^[0-9a-f-]{36}\/[A-Za-z0-9-]{8,60}\.(webm|ogg|m4a)$/.test(String(path || ""))) throw new Error("مسار التسجيل غير صالح.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل دخولك الأول.");
    const response = await fetch(`${API_ROOT}/storage/v1/object/authenticated/order-needs/${path}`, {
      headers: { apikey: CONFIG.supabasePublishableKey, Authorization: `Bearer ${session.access_token}` }, cache: "no-store"
    });
    if (!response.ok) throw new Error("تعذر فتح التسجيل.");
    return URL.createObjectURL(await response.blob());
  },

  // The provider (or staff) names the final price; the server refuses anything outside the service's range.
  async quoteServiceOrder({ orderId, price }) {
    assertLiveWritesAllowed("عرض السعر");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const n = Number(price);
    if (!Number.isFinite(n) || n < 0) throw new Error("اكتب سعر صحيح.");
    return await request("/rest/v1/rpc/quote_order_v4", { method: "POST", token: session.access_token, body: { p_order: orderId, p_price: Math.round(n) } });
  },

  async requestNursingVisit({ itemId, address, notes, consent, terms, preferredAt, needText, needAudioPath, needVoiceOnly }) {
    assertLiveWritesAllowed("طلب زيارة تمريض");
    if (!Number.isInteger(Number(itemId))) throw new Error("اختر الخدمة.");
    const a = String(address || "").trim();
    if (a.length < 8) throw new Error("اكتب عنوان الزيارة بوضوح.");
    if (terms !== true) throw new Error("لازم توافق على الشروط والخصوصية.");
    if (consent !== true) throw new Error("لازم توافق على استخدام بياناتك الصحية لطلب التمريض.");
    // Validate the proposed time before anything is created, so a bad time never leaves an order behind.
    if (preferredAt) { const problem = cairoLocalProblem(preferredAt); if (problem) throw new Error(problem); }
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    await this.acceptRequiredConsents();
    await request("/rest/v1/rpc/accept_consent", { method: "POST", token: session.access_token, body: { p_kind: "health_data", p_version: HEALTH_CONSENT_VERSION } });
    const need = String(needText || "").trim().slice(0, 500);
    const rows = await request("/rest/v1/rpc/request_nursing_visit_v2", {
      method: "POST", token: session.access_token,
      body: {
        p_item: Number(itemId), p_address: a, p_notes: String(notes || "").trim().slice(0, 300) || null,
        p_idempotency_key: crypto.randomUUID(),
        p_need_text: need || null, p_need_audio_path: String(needAudioPath || "").trim() || null,
        p_need_voice_only: Boolean(needVoiceOnly) && !need
      }
    });
    if (!Array.isArray(rows) || rows.length !== 1) throw new Error("لم يتم إرسال الطلب.");
    // The preferred time is only a proposal. A failure here must not lose the order that was already created.
    if (preferredAt) {
      try { await this.setNursingPreferredTime({ orderId: rows[0].out_order_id, value: preferredAt }); }
      catch { return { ...rows[0], preferredTimeSaved: false }; }
      return { ...rows[0], preferredTimeSaved: true };
    }
    return rows[0];
  },

  // Time-only step, also used to retry without creating another order.
  async setNursingPreferredTime({ orderId, value }) {
    assertLiveWritesAllowed("تحديد موعد مقترح");
    const problem = cairoLocalProblem(value);
    if (problem) throw new Error(problem);
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    await request("/rest/v1/rpc/set_nursing_preferred_time", { method: "POST", token: session.access_token, body: { p_order: orderId, p_at: cairoLocalToDate(value).toISOString() } });
  },

  async placeDeliveryRequest(pickup, dropoff, what, area, pin) {
    assertLiveWritesAllowed("طلب التوصيل");
    const p = String(pickup || "").trim(), q = String(dropoff || "").trim(), w = String(what || "").trim();
    if (p.length < 4 || q.length < 4) throw new Error("اكتب عنوان الاستلام وعنوان التسليم بوضوح.");
    if (w.length < 2) throw new Error("اكتب ما سيتم توصيله.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/place_delivery_request", {
      method: "POST",
      token: session.access_token,
      body: { p_pickup: p, p_dropoff: q, p_what: w, ...(area ? { p_area: String(area) } : {}), ...(pin && Number.isFinite(Number(pin.lat)) && Number.isFinite(Number(pin.lng)) ? { p_lat: Number(pin.lat), p_lng: Number(pin.lng) } : {}) }
    });
  },

  async saveDeliveryContact(requestId, phone, consent) {
    assertLiveWritesAllowed("حفظ رقم التواصل");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/save_delivery_contact", {
      method: "POST",
      token: session.access_token,
      body: { p_request: requestId, p_phone: String(phone), p_consent: Boolean(consent) }
    });
  },

  async saveDeliveryLocations(requestId, pickup, dropoff, consent) {
    assertLiveWritesAllowed("حفظ مواقع التوصيل");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/save_delivery_locations", {
      method: "POST",
      token: session.access_token,
      body: { p_request: requestId, p_pickup_lat: Number(pickup.lat), p_pickup_lng: Number(pickup.lng), p_dropoff_lat: Number(dropoff.lat), p_dropoff_lng: Number(dropoff.lng), p_consent: Boolean(consent) }
    });
  },

  async getDeliveryLocations(requestId) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const rows = await request("/rest/v1/rpc/courier_get_delivery_locations", { method: "POST", token: session.access_token, body: { p_request: requestId } });
    return Array.isArray(rows) ? (rows[0] || null) : rows;
  },

  async cancelDelivery(requestId) {
    assertLiveWritesAllowed("إلغاء طلب التوصيل");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/customer_cancel_delivery", {
      method: "POST",
      token: session.access_token,
      body: { p_request: requestId }
    });
  },

  async getDeliveryQueue() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    const query = new URLSearchParams({
      select: "id,ref,pickup_address,dropoff_address,what_to_deliver,status,courier_id,created_at" + (CONFIG.receiptConfirmEnabled ? ",customer_confirmed_at,delivered_at" : "") + DELIVERY_FEE_COLUMNS,
      order: "created_at.desc",
      limit: "50"
    });
    try {
      try {
        return await request(`/rest/v1/delivery_requests?${query}`, { token: session.access_token });
      } catch (inner) {
        // Fee columns exist only after the promo draft; fall back to the base columns.
        if (!/customer_fee_egp|promo_applied|courier_pay_egp|order_id|area|zone/.test(String(inner?.message))) throw inner;
        query.set("select", "id,ref,pickup_address,dropoff_address,what_to_deliver,status,courier_id,created_at" + (CONFIG.receiptConfirmEnabled ? ",customer_confirmed_at,delivered_at" : ""));
        return await request(`/rest/v1/delivery_requests?${query}`, { token: session.access_token });
      }
    } catch (error) {
      if (/delivery_requests/.test(String(error?.message))) return null;
      throw error;
    }
  },

  async assignDelivery(requestId, courierId) {
    assertLiveWritesAllowed("تعيين مندوب التوصيل");
    if (!requestId || !courierId) throw new Error("اختر الطلب والمندوب.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/assign_delivery", {
      method: "POST",
      token: session.access_token,
      body: { p_request: requestId, p_courier: courierId }
    });
  },

  async confirmDeliveryReceipt(requestId) {
    assertLiveWritesAllowed("تأكيد استلام التوصيل");
    if (!requestId) throw new Error("اختر الطلب.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/customer_confirm_delivery", {
      method: "POST",
      token: session.access_token,
      body: { p_request: requestId }
    });
  },

  async getCashSummary() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    const rows = await request("/rest/v1/rpc/courier_cash_summary", { method: "POST", token: session.access_token, body: {} });
    return Array.isArray(rows) && rows[0] ? { pending: rows[0].out_pending, holding: rows[0].out_holding_egp, remitted: rows[0].out_remitted_egp, notCollected: rows[0].out_not_collected } : null;
  },

  async getCourierCollections() {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    const rows = await request("/rest/v1/rpc/courier_my_collections", { method: "POST", token: session.access_token, body: {} });
    return Array.isArray(rows) ? rows.map((r) => ({ delivery: r.out_delivery, ref: r.out_ref, due: r.out_due, status: r.out_status, collected: r.out_collected, remitted: r.out_remitted })) : [];
  },

  async courierRecordCollection(deliveryId, collected, amount, note) {
    assertLiveWritesAllowed("تسجيل التحصيل");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const body = { p_delivery: deliveryId, p_collected: Boolean(collected) };
    if (collected && Number.isFinite(Number(amount)) && String(amount).trim() !== "") body.p_amount = Math.round(Number(amount));
    if (String(note || "").trim()) body.p_note = String(note).trim();
    return request("/rest/v1/rpc/courier_record_collection", { method: "POST", token: session.access_token, body });
  },

  async getStaffBurn() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    const rows = await request("/rest/v1/rpc/staff_delivery_burn", { method: "POST", token: session.access_token, body: {} });
    const r = Array.isArray(rows) ? rows[0] : null;
    return r ? { freeCount: r.out_free_count, freeCost: r.out_free_cost_egp, subsidyCount: r.out_subsidy_count, subsidy: r.out_subsidy_egp, total: r.out_total_burn_egp, cap: r.out_cap_egp, remaining: r.out_remaining_egp } : null;
  },

  async getStaffCashLedger() {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    const rows = await request("/rest/v1/rpc/staff_cash_ledger", { method: "POST", token: session.access_token, body: {} });
    return Array.isArray(rows) ? rows.map((r) => ({ courier: r.out_courier, name: r.out_name, pending: r.out_pending, holding: r.out_holding_egp, remitted: r.out_remitted_egp, notCollected: r.out_not_collected, waived: r.out_waived, courierPay: r.out_courier_pay_egp, share: r.out_platform_share_egp, subsidy: r.out_subsidy_egp })) : [];
  },

  async staffRecordRemittance(courierId, amount) {
    assertLiveWritesAllowed("تسجيل التوريد");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/staff_record_remittance", { method: "POST", token: session.access_token, body: { p_courier: courierId, p_amount: Math.round(Number(amount)) } });
  },

  async courierSetDeliveryStatus(requestId, status) {
    assertLiveWritesAllowed("تحديث حالة التوصيل");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/courier_set_delivery_status", {
      method: "POST",
      token: session.access_token,
      body: { p_request: requestId, p_to: status }
    });
  },

  // «مش لاقي حاجتي»: a signed-in user's short message to the platform owner. Returns the follow-up number.
  async createSupportTicket({ body, orderId = null, category = "other" }) {
    assertLiveWritesAllowed("إرسال رسالة لخدمة العملاء");
    const text = String(body || "").trim();
    if (text.length < 5) throw new Error("اكتب مشكلتك في كام كلمة على الأقل.");
    if (text.length > 1000) throw new Error("الرسالة طويلة. اختصرها في ١٠٠٠ حرف.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول عشان تبعت رسالة لخدمة العملاء.");
    const rows = await request("/rest/v1/rpc/support_ticket_create", {
      method: "POST",
      token: session.access_token,
      body: { p_body: text, p_order: orderId || null, p_category: category }
    });
    const row = Array.isArray(rows) ? rows[0] : rows;
    return { id: row?.out_id || null, ref: row?.out_ref || "" };
  },

  async getMySupportTickets() {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    // id travels with the ticket so the reply the owner wrote can be found for it.
    const query = new URLSearchParams({ select: "id,ref,category,order_ref,body,status,created_at,answered_at", order: "created_at.desc", limit: "10" });
    const rows = await request(`/rest/v1/support_tickets?${query}`, { token: session.access_token });
    return Array.isArray(rows) ? rows : [];
  },

  // The real delivery fee of every public store, for the «رسوم التوصيل» answer.
  // The owner answers support tickets from Telegram; these are the replies on this user's own tickets.
  async getMySupportReplies() {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    try {
      return await request(`/rest/v1/support_ticket_replies?${new URLSearchParams({ select: "id,ticket_id,body,created_at", order: "created_at.asc", limit: "100" })}`, { token: session.access_token });
    } catch { return []; }
  },

  // «مش قادر تدخل؟»: a signed-out visitor asks a human to help them back into their account. No session,
  // no SMS, and the answer is the same whether or not the identifier matches an account.
  async requestAccountRecovery({ identifier, note }) {
    assertLiveWritesAllowed("طلب استعادة حساب");
    const rows = await request("/rest/v1/rpc/account_recovery_create", {
      method: "POST",
      token: null,
      body: { p_identifier: String(identifier || "").trim(), p_note: String(note || "").trim() }
    });
    const ref = typeof rows === "string" ? rows : Array.isArray(rows) ? rows[0] : rows;
    return String(ref || "");
  },

  async staffAccountRecoveryOpen() {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    const rows = await request("/rest/v1/rpc/staff_account_recovery_open", { method: "POST", token: session.access_token, body: {} });
    return Array.isArray(rows) ? rows : [];
  },

  async staffAccountRecoveryClose(id) {
    assertLiveWritesAllowed("قفل طلب استعادة");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/staff_account_recovery_close", { method: "POST", token: session.access_token, body: { p_id: id } });
  },

  // A chat bound to the wrong account is worse than none, so the merchant can unbind his own.
  async telegramUnlink() {
    assertLiveWritesAllowed("فصل تيليجرام");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/provider_telegram_unlink", { method: "POST", token: session.access_token, body: {} });
  },

  async getStoreFees() {
    try {
      const rows = await request(`/rest/v1/store_public?${new URLSearchParams({ select: "display_name,delivery_fee_egp,store_slug", limit: "100" })}`, { token: null });
      return Array.isArray(rows) ? rows.filter((r) => r && r.display_name) : [];
    } catch { return []; }
  },

  async customerCancelOrder(orderId, reason = "") {
    assertLiveWritesAllowed("إلغاء الطلب");
    if (!orderId) throw new Error("الطلب غير محدد.");
    const note = String(reason || "").trim();
    if (note.length > 500) throw new Error("سبب الإلغاء يجب ألا يتجاوز 500 حرف.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/customer_cancel_order_v2", {
      method: "POST",
      token: session.access_token,
      body: { p_order: orderId, p_reason: note || null }
    });
  },

  async listReturns() {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    const rows = await request("/rest/v1/rpc/list_returns", { method: "POST", token: session.access_token, body: {} });
    return Array.isArray(rows) ? rows : [];
  },
  async requestReturn(orderId, qty, kind, note = "", files = []) {
    if (!orderId) throw new Error("الطلب غير محدد.");
    const n = Number(qty);
    if (!Number.isInteger(n) || n < 1) throw new Error("اكتب كمية صحيحة.");
    if (!["defect", "change_of_mind"].includes(kind)) throw new Error("اختار سبب المرتجع.");
    const text = String(note || "").trim();
    if (text.length > 500) throw new Error("التفاصيل يجب ألا تتجاوز 500 حرف.");
    const returnId = await returnRpc("customer_request_return", { p_order: orderId, p_qty: n, p_kind: kind, p_note: text || null });
    const list = Array.from(files || []).filter((f) => f && f.size > 0).slice(0, 3);
    if (!list.length) return { id: returnId, photosFailed: false };
    // The return exists already; a photo problem must not lose it, so report it instead of throwing.
    const session = await getValidSession();
    const headers = { apikey: CONFIG.supabasePublishableKey, Authorization: `Bearer ${session?.access_token || ""}` };
    const paths = [];
    try {
      for (let i = 0; i < list.length; i += 1) {
        const blob = await compressIntakeImage(list[i]);
        const path = `${returnId}/${i + 1}.jpg`;
        const up = await fetch(`${API_ROOT}/storage/v1/object/return-photos/${path}`, { method: "POST", headers: { ...headers, "Content-Type": "image/jpeg", "x-upsert": "true" }, body: blob });
        if (!up.ok) throw new Error("upload");
        paths.push(path);
      }
      await returnRpc("customer_attach_return_photos", { p_return: returnId, p_paths: paths });
      return { id: returnId, photosFailed: false };
    } catch {
      for (const path of paths) { try { await fetch(`${API_ROOT}/storage/v1/object/return-photos/${path}`, { method: "DELETE", headers }); } catch { /* best effort */ } }
      return { id: returnId, photosFailed: true };
    }
  },
  async getReturnPhotoUrl(path) {
    if (!/^[0-9a-f-]{36}\/[1-3]\.jpg$/.test(String(path || ""))) throw new Error("مسار الصورة غير صالح.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const response = await fetch(`${API_ROOT}/storage/v1/object/authenticated/return-photos/${path}`, { headers: { apikey: CONFIG.supabasePublishableKey, Authorization: `Bearer ${session.access_token}` }, cache: "no-store" });
    if (!response.ok) throw new Error("تعذر فتح الصورة.");
    return URL.createObjectURL(await response.blob());
  },
  async flagReturnOtherAmount(returnId, note) { return returnRpc("customer_flag_return_other_amount", { p_return: returnId, p_note: String(note || "").trim() }); },
  async startReturnReview(returnId) { return returnRpc("merchant_start_return_review", { p_return: returnId }); },
  async approveReturn(returnId, handover) {
    const text = String(handover || "").trim();
    if (!text) throw new Error("اكتب طريقة تسليم المنتج.");
    if (text.length > 200) throw new Error("طريقة التسليم يجب ألا تتجاوز 200 حرف.");
    return returnRpc("merchant_review_return", { p_return: returnId, p_decision: "approve", p_code: null, p_note: null, p_handover: text });
  },
  async rejectReturn(returnId, code, note = "") {
    if (!code) throw new Error("اختار سبب الرفض.");
    const text = String(note || "").trim();
    if (text.length > 300) throw new Error("التفاصيل يجب ألا تتجاوز 300 حرف.");
    return returnRpc("merchant_review_return", { p_return: returnId, p_decision: "reject", p_code: code, p_note: text || null, p_handover: null });
  },
  async disputeReturn(returnId, note = "") { return returnRpc("customer_dispute_return", { p_return: returnId, p_note: String(note || "").trim() || null }); },
  async cancelReturn(returnId) { return returnRpc("customer_cancel_return", { p_return: returnId }); },
  async markReturnReceived(returnId) { return returnRpc("merchant_mark_return_received", { p_return: returnId }); },
  async inspectReturn(returnId, note = "") { return returnRpc("merchant_inspect_return", { p_return: returnId, p_note: String(note || "").trim() || null }); },
  async recordReturnRefund(returnId, amount) {
    const n = Number(amount);
    if (!Number.isInteger(n) || n < 1) throw new Error("اكتب مبلغ صحيح بالجنيه.");
    return returnRpc("merchant_record_return_refund", { p_return: returnId, p_amount: n });
  },
  async confirmReturnRefund(returnId, received, note = "") { return returnRpc("customer_confirm_return_refund", { p_return: returnId, p_received: !!received, p_note: String(note || "").trim() || null }); },
  async confirmFeeRefund(returnId, received, note = "") { return returnRpc("customer_confirm_fee_refund", { p_return: returnId, p_received: !!received, p_note: String(note || "").trim() || null }); },
  async staffRecordFeeRefund(returnId, amount, note = "") {
    // The Wasla fee refund is a share of the paid delivery fee, so it can carry piasters.
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0 || Math.round(n * 100) !== n * 100) throw new Error("اكتب مبلغ صحيح بالجنيه والقروش.");
    const text = String(note || "").trim();
    if (text.length > 300) throw new Error("الملاحظة أطول من 300 حرف.");
    return returnRpc("staff_record_fee_refund", { p_return: returnId, p_amount: n, p_note: text || null });
  },
  async staffIssueFeeCustody(returnId, courierId, amount, note = "") {
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0 || Math.round(n * 100) !== n * 100) throw new Error("اكتب مبلغ صحيح بالجنيه والقروش.");
    return returnRpc("staff_issue_fee_custody", { p_return: returnId, p_courier: courierId, p_amount: n, p_note: String(note || "").trim() || null });
  },
  async staffReturnFeeCustody(custodyId, receivedBy, note) {
    const text = String(note || "").trim();
    if (text.length < 5) throw new Error("اكتب إثبات رجوع العهدة (5 حروف على الأقل).");
    if (!receivedBy) throw new Error("سجل مين استلم العهدة في الإدارة.");
    return returnRpc("staff_return_fee_custody", { p_custody: custodyId, p_received_by: receivedBy, p_note: text });
  },
  async staffResolveReturn(returnId, action, note) {
    if (!["approve", "send_back", "close"].includes(action)) throw new Error("اختار القرار.");
    const text = String(note || "").trim();
    if (text.length < 3 || text.length > 300) throw new Error("اكتب ملاحظة من 3 لحد 300 حرف.");
    return returnRpc("staff_resolve_return", { p_return: returnId, p_action: action, p_note: text });
  },

  async updateOrderStatus(orderId, status, note = null) {
    assertLiveWritesAllowed("تغيير حالات الطلبات");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");

    return request("/rest/v1/rpc/staff_set_order_status_v2", {
      method: "POST",
      token: session.access_token,
      body: { p_order: orderId, p_to: status, p_note: note }
    });
  },

  async quoteOrder(orderId, price) {
    assertLiveWritesAllowed("إرسال عروض الأسعار");
    const numericPrice = Number(price);
    if (!Number.isInteger(numericPrice) || numericPrice < 0 || numericPrice > 10000000) {
      throw new Error("أدخل سعرًا صحيحًا بالجنيه.");
    }
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");

    // Quotes must wait for the customer's acceptance. If the versioned RPC is missing
    // (database not migrated), refuse instead of falling back to the legacy confirm-immediately RPC.
    try {
      const version = await request("/rest/v1/rpc/quote_order_v3", {
        method: "POST",
        token: session.access_token,
        body: { p_order: orderId, p_price: numericPrice }
      });
      return { version };
    } catch (error) {
      if (/quote_order_v3/.test(String(error?.message)) && /find the function|schema cache/i.test(String(error?.message))) {
        throw new Error("إرسال عروض الأسعار يحتاج تحديث قاعدة البيانات أولًا (ترحيل موافقة العميل على السعر). لم يتم إرسال أي عرض.");
      }
      throw error;
    }
  },

  async assignOrder(orderId, providerId) {
    assertLiveWritesAllowed("تعيين مقدمي الخدمة");
    if (!orderId || !providerId) throw new Error("اختر الطلب ومقدم الخدمة.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");

    return request("/rest/v1/rpc/assign_order_v2", {
      method: "POST",
      token: session.access_token,
      body: { p_order: orderId, p_provider: providerId }
    });
  },

  // روشتة العيادة: the doctor's own drug list, his reusable combos, and the prescription of a visit.
  async doctorDrugsList() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/doctor_drugs_list", { method: "POST", token: session.access_token, body: {} });
  },

  async doctorDrugSave(name, dose, duration) {
    assertLiveWritesAllowed("حفظ دوا في قايمتك");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/doctor_drug_save", {
      method: "POST", token: session.access_token,
      body: { p_name: String(name || "").trim(), p_dose: String(dose || "").trim() || null, p_duration: String(duration || "").trim() || null }
    });
  },

  async doctorDrugDelete(id) {
    assertLiveWritesAllowed("مسح دوا من قايمتك");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/doctor_drug_delete", { method: "POST", token: session.access_token, body: { p_id: id } });
  },

  async doctorPresetsList() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/doctor_presets_list", { method: "POST", token: session.access_token, body: {} });
  },

  async doctorPresetSave(label, items) {
    assertLiveWritesAllowed("حفظ تركيبة");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/doctor_preset_save", { method: "POST", token: session.access_token, body: { p_label: label, p_items: items } });
  },

  async doctorPresetDelete(id) {
    assertLiveWritesAllowed("مسح تركيبة");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/doctor_preset_delete", { method: "POST", token: session.access_token, body: { p_id: id } });
  },

  async doctorPrescriptionSave(orderId, items) {
    assertLiveWritesAllowed("حفظ الروشتة");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/doctor_prescription_save", { method: "POST", token: session.access_token, body: { p_order: orderId, p_items: items } });
  },

  async doctorPrescriptionOf(orderId) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/doctor_prescription_of", { method: "POST", token: session.access_token, body: { p_order: orderId } });
  },

  async prescriptionGet(id) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/prescription_get", { method: "POST", token: session.access_token, body: { p_id: id } });
  },

  async myPrescriptions() {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/my_prescriptions", { method: "POST", token: session.access_token, body: {} });
  },

  // «اطلب أي حاجة»: the customer's own requests, and the team's queue.
  async customRequestCreate(payload) {
    assertLiveWritesAllowed("طلب أي حاجة");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/custom_request_create", { method: "POST", token: session.access_token, body: payload });
  },

  async customRequestMine() {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    const rows = await request("/rest/v1/rpc/custom_request_mine", { method: "POST", token: session.access_token, body: {} });
    return Array.isArray(rows) ? rows : [];
  },

  async customRequestQueue() {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    const rows = await request("/rest/v1/rpc/custom_request_queue", { method: "POST", token: session.access_token, body: {} });
    return Array.isArray(rows) ? rows : [];
  },

  async customRequestQuote(id, price, fee, note) {
    assertLiveWritesAllowed("تسعير طلب");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/custom_request_quote", {
      method: "POST", token: session.access_token,
      body: { p_id: id, p_price_egp: Number(price), p_delivery_fee_egp: Number(fee), p_note: String(note || "") }
    });
  },

  async customRequestConfirm(id) {
    assertLiveWritesAllowed("تأكيد طلب");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/custom_request_confirm", { method: "POST", token: session.access_token, body: { p_id: id } });
  },
  async customRequestBought(id, cost) {
    assertLiveWritesAllowed("تسجيل شراء");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/custom_request_bought", { method: "POST", token: session.access_token, body: { p_id: id, p_cost: Number(cost) } });
  },
  async customRequestDispatch(id, courier) {
    assertLiveWritesAllowed("تسليم للكوريير");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/custom_request_dispatch", { method: "POST", token: session.access_token, body: { p_id: id, p_courier: String(courier || "") } });
  },
  async customRequestDelivered(id, cash) {
    assertLiveWritesAllowed("تسجيل التسليم");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/custom_request_delivered", { method: "POST", token: session.access_token, body: { p_id: id, p_cash: Number(cash) } });
  },
  async customRequestClose(id, reason) {
    assertLiveWritesAllowed("إغلاق طلب");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/custom_request_close", { method: "POST", token: session.access_token, body: { p_id: id, p_reason: String(reason || "") } });
  },

  async customRequestCancel(id) {
    assertLiveWritesAllowed("إلغاء طلب");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/custom_request_cancel", { method: "POST", token: session.access_token, body: { p_id: id } });
  },

  async customRequestAccept(id, address) {
    assertLiveWritesAllowed("الموافقة على سعر طلب خاص");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/custom_request_accept", { method: "POST", token: session.access_token, body: { p_id: id, p_address: String(address || "").trim() || null } });
  },

  async customRequestDecline(id) {
    assertLiveWritesAllowed("رفض سعر طلب خاص");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/custom_request_decline", { method: "POST", token: session.access_token, body: { p_id: id } });
  },

  async customRequestCancelMine(id) {
    assertLiveWritesAllowed("إلغاء طلب خاص");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/custom_request_customer_cancel", { method: "POST", token: session.access_token, body: { p_id: id } });
  },

  async customRequestMarkSeen() {
    const session = await getValidSession();
    if (!session?.access_token) return 0;
    return request("/rest/v1/rpc/custom_request_mark_seen", { method: "POST", token: session.access_token, body: {} });
  },

  async customRequestTranscript(id, text) {
    assertLiveWritesAllowed("حفظ نص الفويس");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/custom_request_transcript", { method: "POST", token: session.access_token, body: { p_id: id, p_text: String(text || "") } });
  },

  // One file into the private bucket, under the caller's own folder so the storage policy allows it.
  async uploadCustomFile(blob, ext) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    let uid = session.user?.id;
    if (!uid) {
      try { uid = JSON.parse(atob(session.access_token.split(".")[1])).sub; } catch { uid = ""; }
    }
    if (!uid) throw new Error("تعذر تحديد الحساب.");
    const suffix = (ext || "bin").replace(/[^a-z0-9]/gi, "").slice(0, 5) || "bin";
    const path = `${uid}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${suffix}`;
    const upload = await fetch(`${API_ROOT}/storage/v1/object/custom-requests/${path}`, {
      method: "POST",
      headers: { apikey: CONFIG.supabasePublishableKey, Authorization: `Bearer ${session.access_token}`, "Content-Type": blob.type || "application/octet-stream" },
      body: blob
    });
    if (!upload.ok) throw new Error("تعذر رفع الملف.");
    return path;
  },

  async customFileUrl(path) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const response = await fetch(`${API_ROOT}/storage/v1/object/authenticated/custom-requests/${path}`, {
      headers: { apikey: CONFIG.supabasePublishableKey, Authorization: `Bearer ${session.access_token}` },
      cache: "no-store"
    });
    if (!response.ok) throw new Error("تعذر فتح الملف.");
    return URL.createObjectURL(await response.blob());
  },

  async whatsappStatus() {
    const session = await getValidSession();
    if (!session?.access_token) return null;
    return request("/rest/v1/rpc/whatsapp_status", { method: "POST", token: session.access_token, body: {} });
  },

  async whatsappRecent(limit) {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    return request("/rest/v1/rpc/whatsapp_recent", { method: "POST", token: session.access_token, body: { p_limit: limit || 20 } });
  },

  async whatsappTestSend(phone, template) {
    assertLiveWritesAllowed("إرسال واتساب");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/whatsapp_test_send", {
      method: "POST",
      token: session.access_token,
      body: { p_to: phone, p_template: template || "confirmed" }
    });
  },

  // The two sales shelves on the home page: which products really sold and which were really ordered.
  // The database answers from the orders table itself, so a number shown here is a number that happened.
  async homeTopProducts() {
    try { return await request("/rest/v1/rpc/home_top_products", { method: "POST", token: null, body: { p_days: 90 } }); }
    catch { return null; }
  },

  async telegramStatus() {
    const session = await getValidSession();
    if (!session?.access_token) return false;
    // The database answers with both channel facts now ({telegram, phone}); a bare boolean is still
    // accepted so an older backend cannot break the auto-refresh after linking (Ahmed, 8 Dec).
    const value = await request("/rest/v1/rpc/provider_telegram_status", { method: "POST", token: session.access_token, body: {} });
    if (value && typeof value === "object") return value.telegram === true;
    return value === true;
  },

  // Which channel this provider can actually be reached on, and the number behind it.
  async providerChannelStatus() {
    const session = await getValidSession();
    if (!session?.access_token) return { telegram: false, phone: null };
    try {
      return await request("/rest/v1/rpc/provider_channel_status", { method: "POST", token: session.access_token, body: {} });
    } catch {
      return { telegram: false, phone: null };
    }
  },

  async telegramLinkCode() {
    assertLiveWritesAllowed("ربط تليجرام");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/provider_telegram_link_code", { method: "POST", token: session.access_token, body: {} });
  },

  // The console reset that always works: finds the customer by phone, no email needed.
  async resetUserPassword(phone, newPassword) {
    assertLiveWritesAllowed("تغيير الأرقام السرية");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/admin_reset_user_password", {
      method: "POST",
      token: session.access_token,
      body: { p_phone: phone, p_new_password: newPassword }
    });
  },

  async createProviderInvite(kind) {
    assertLiveWritesAllowed("إنشاء دعوات مقدمي الخدمة");
    const allowed = ["doctor", "merchant", "teacher", "courier", "technician"];
    if (!allowed.includes(kind)) throw new Error("نوع مقدم الخدمة غير صالح.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");

    return request("/rest/v1/rpc/create_invite", {
      method: "POST",
      token: session.access_token,
      body: { p_kind: kind }
    });
  },

  async redeemProviderInvite(values) {
    assertLiveWritesAllowed("تفعيل دعوة مقدم الخدمة");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");

    return request("/rest/v1/rpc/redeem_invite", {
      method: "POST",
      token: session.access_token,
      body: {
        p_code: String(values.code || "").trim().toUpperCase(),
        p_display_name: String(values.display_name || "").trim(),
        p_specialty: String(values.specialty || "").trim(),
        p_area: String(values.area || "").trim()
      }
    });
  },

  // Open provider application: no invite code, the founder still approves with a price.
  async applyProvider({ display_name, specialty, area, price }) {
    assertLiveWritesAllowed("تسجيل مقدمي الخدمة");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const raw = String(price ?? "").trim();
    const parsed = raw === "" ? null : Math.round(Number(raw));
    if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0 || parsed > 10000000)) {
      throw new Error("السعر غير صالح.");
    }
    return request("/rest/v1/rpc/apply_provider", {
      method: "POST",
      token: session.access_token,
      body: {
        p_display_name: String(display_name || "").trim(),
        p_specialty: String(specialty || "").trim(),
        p_area: String(area || "").trim(),
        p_price: parsed
      }
    });
  },

  // The trades the home page shows that the original form did not: nursing, cars and delivery.
  // Same application, same approval; only the kind of work the row carries is different.
  async applyProviderTrade({ kind, display_name, specialty, area, price }) {
    assertLiveWritesAllowed("تسجيل مقدمي الخدمة");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const raw = String(price ?? "").trim();
    const parsed = raw === "" ? null : Math.round(Number(raw));
    if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0 || parsed > 10000000)) {
      throw new Error("السعر غير صالح.");
    }
    return request("/rest/v1/rpc/apply_provider_trade", {
      method: "POST",
      token: session.access_token,
      body: {
        p_kind: String(kind || "technician"),
        p_display_name: String(display_name || "").trim(),
        p_specialty: String(specialty || "").trim(),
        p_area: String(area || "").trim(),
        p_price: parsed
      }
    });
  },

  // A clinic applies from /join with its week: same approval, same admin screen, plus the hours that
  // become the bookable slots once the founder approves.
  async applyProviderClinic({ display_name, specialty, area, hours }) {
    assertLiveWritesAllowed("تسجيل العيادات");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const week = (Array.isArray(hours) ? hours : []).map((day) => ({
      weekday: Number(day?.weekday),
      closed: Boolean(day?.closed),
      start: day?.closed ? "" : String(day?.start || ""),
      end: day?.closed ? "" : String(day?.end || "")
    }));
    return request("/rest/v1/rpc/apply_provider_clinic", {
      method: "POST",
      token: session.access_token,
      body: {
        p_display_name: String(display_name || "").trim(),
        p_specialty: String(specialty || "").trim(),
        p_area: String(area || "").trim(),
        p_hours: week
      }
    });
  },

  // A teacher applies from /join with what he teaches and his week: same approval, same admin screen.
  async applyProviderTeacher({ display_name, teaches, area, hours, price }) {
    assertLiveWritesAllowed("تسجيل المدرسين");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    const week = (Array.isArray(hours) ? hours : []).map((day) => ({
      weekday: Number(day?.weekday),
      closed: Boolean(day?.closed),
      start: day?.closed ? "" : String(day?.start || ""),
      end: day?.closed ? "" : String(day?.end || "")
    }));
    return request("/rest/v1/rpc/apply_provider_teacher", {
      method: "POST",
      token: session.access_token,
      body: {
        p_display_name: String(display_name || "").trim(),
        p_teaches: String(teaches || "").trim(),
        p_area: String(area || "").trim(),
        p_hours: week,
        p_price: Number.isFinite(Number(price)) ? Math.round(Number(price)) : null
      }
    });
  },

  // A shop applies from /join with its category: same approval, same admin screen. The row is created
  // with approved = false, so the shop is invisible to customers and cannot sell until the founder
  // approves it from the admin panel.
  async applyProviderMerchant({ display_name, specialty, area }) {
    assertLiveWritesAllowed("تسجيل التجار");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/apply_provider_merchant", {
      method: "POST",
      token: session.access_token,
      body: {
        p_display_name: String(display_name || "").trim(),
        p_specialty: String(specialty || "").trim(),
        p_area: String(area || "").trim()
      }
    });
  },

  async approveProvider(providerId) {
    assertLiveWritesAllowed("اعتماد مقدمي الخدمة");
    if (!providerId) throw new Error("مقدم الخدمة غير محدد.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");

    return request("/rest/v1/rpc/approve_provider", {
      method: "POST",
      token: session.access_token,
      body: { p_provider: providerId }
    });
  },

  async approveProviderWithService(providerId, { sector, specialty, displayName, price }) {
    assertLiveWritesAllowed("اعتماد مقدمي الخدمة");
    if (!providerId) throw new Error("مقدم الخدمة غير محدد.");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");
    return request("/rest/v1/rpc/admin_approve_provider_with_service", {
      method: "POST",
      token: session.access_token,
      body: { p_provider: providerId, p_sector: sector, p_specialty: String(specialty).trim(), p_display_name: String(displayName).trim(), p_price: Math.round(Number(price)) }
    });
  },

  async acceptRequiredConsents() {
    assertLiveWritesAllowed("حفظ الموافقات");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("سجل الدخول أولًا.");

    await request("/rest/v1/rpc/accept_consent", {
      method: "POST",
      token: session.access_token,
      body: { p_kind: "terms", p_version: POLICY_VERSION }
    });

    await request("/rest/v1/rpc/accept_consent", {
      method: "POST",
      token: session.access_token,
      body: { p_kind: "privacy", p_version: POLICY_VERSION }
    });

    localStorage.removeItem(PENDING_CONSENT_KEY);
  },

  markConsentPending() {
    localStorage.setItem(PENDING_CONSENT_KEY, "1");
  },

  async completePendingConsent(user = null) {
    const pending = localStorage.getItem(PENDING_CONSENT_KEY) === "1";
    const metadata = user?.user_metadata ?? {};
    const acceptedOnSignup = metadata.terms_version === POLICY_VERSION
      && metadata.privacy_version === POLICY_VERSION
      && Boolean(metadata.consent_accepted_at);
    if (!pending && !acceptedOnSignup) return;
    if (CONFIG.isPublicPreview) return;

    const session = await getValidSession();
    if (!session?.access_token) return;

    if (user?.id) {
      const query = new URLSearchParams({
        select: "kind,version",
        user_id: `eq.${user.id}`,
        kind: "in.(terms,privacy)"
      });
      const rows = await request(`/rest/v1/consents?${query}`, {
        token: session.access_token
      });
      const accepted = new Set(
        (Array.isArray(rows) ? rows : [])
          .filter((row) => row.version === POLICY_VERSION)
          .map((row) => row.kind)
      );
      if (accepted.has("terms") && accepted.has("privacy")) {
        localStorage.removeItem(PENDING_CONSENT_KEY);
        return;
      }
    }

    await this.acceptRequiredConsents();
  },

  // Exact coordinates live in order_locations (not on orders). Saved after the order exists, with explicit consent.
  async saveOrderLocation(orderId, { lat, lng, accuracy = null, landmark = null, contactPhone = null, consent = false }) {
    assertLiveWritesAllowed("حفظ موقع الطلب");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("انتهت جلسة الدخول. سجل الدخول مرة أخرى.");
    return request("/rest/v1/rpc/save_order_location", {
      method: "POST",
      token: session.access_token,
      body: {
        p_order: orderId,
        p_lat: Number(lat),
        p_lng: Number(lng),
        p_accuracy: Number.isFinite(Number(accuracy)) && accuracy !== null ? Math.round(Number(accuracy)) : null,
        p_landmark: landmark ? String(landmark).trim() : null,
        p_contact_phone: contactPhone ? String(contactPhone).trim() : null,
        p_consent: consent === true
      }
    });
  },

  async saveOrderVehicle(orderId, { make, model, plate, color = null, year = null, fault = null }) {
    assertLiveWritesAllowed("حفظ بيانات السيارة");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("انتهت جلسة الدخول. سجل الدخول مرة أخرى.");
    return request("/rest/v1/rpc/save_order_vehicle", {
      method: "POST",
      token: session.access_token,
      body: {
        p_order: orderId, p_make: make, p_model: model, p_plate: plate,
        p_color: color ? String(color).trim() : null,
        p_year: year === null || String(year).trim() === "" ? null : Number(year),
        p_fault: fault ? String(fault).trim() : null
      }
    });
  },

  // Assigned provider only, active orders only (enforced in the database).
  async getProviderOrderLocation(orderId) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("انتهت جلسة الدخول. سجل الدخول مرة أخرى.");
    const rows = await request("/rest/v1/rpc/provider_get_order_location", {
      method: "POST",
      token: session.access_token,
      body: { p_order: orderId }
    });
    return Array.isArray(rows) ? (rows[0] ?? null) : (rows ?? null);
  },

  async getMyProviderContact(orderId) {
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("انتهت جلسة الدخول. سجل الدخول مرة أخرى.");
    const rows = await request("/rest/v1/rpc/customer_get_provider_contact", {
      method: "POST",
      token: session.access_token,
      body: { p_order: orderId }
    });
    return Array.isArray(rows) ? (rows[0] ?? null) : (rows ?? null);
  },

  async getLocatedOrderIds() {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    try {
      const rows = await request("/rest/v1/order_locations?select=order_id&limit=100", { token: session.access_token });
      return Array.isArray(rows) ? rows.map((row) => row.order_id) : [];
    } catch {
      return [];
    }
  },

  async getClinicLocations() {
    const session = await getValidSession();
    if (!session?.access_token) return [];
    const rows = await request("/rest/v1/clinic_locations?select=provider_id,lat,lng,address&limit=200", { token: session.access_token });
    return Array.isArray(rows) ? rows : [];
  },

  async setClinicLocation({ lat, lng, address }) {
    assertLiveWritesAllowed("حفظ موقع العيادة");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("انتهت جلسة الدخول. سجل الدخول مرة أخرى.");
    return request("/rest/v1/rpc/provider_set_clinic_location", {
      method: "POST",
      token: session.access_token,
      body: { p_lat: Number(lat), p_lng: Number(lng), p_address: String(address || "").trim() }
    });
  },

  async setProviderPhone(phone) {
    assertLiveWritesAllowed("حفظ رقم التواصل");
    const session = await getValidSession();
    if (!session?.access_token) throw new Error("انتهت جلسة الدخول. سجل الدخول مرة أخرى.");
    return request("/rest/v1/rpc/provider_set_phone", {
      method: "POST",
      token: session.access_token,
      body: { p_phone: String(phone).trim() }
    });
  },

  async createServiceOrder(service, { address, notes, location = null, idempotencyKey = null }) {
    assertLiveWritesAllowed("إرسال الطلبات");
    if (!service?.id || !service?.sector) {
      throw new Error("الخدمة المختارة غير صالحة.");
    }

    const session = await getValidSession();
    if (!session?.access_token) throw new Error("انتهت جلسة الدخول. سجل الدخول مرة أخرى.");

    const key = idempotencyKey || (globalThis.crypto?.randomUUID
      ? globalThis.crypto.randomUUID()
      : `wsl-${Date.now()}-${Math.random().toString(36).slice(2, 14)}`);

    return request("/rest/v1/rpc/place_order_v2", {
      method: "POST",
      token: session.access_token,
      body: {
        p_sector: service.sector,
        p_item_id: Number(service.id),
        p_address: String(address).trim(),
        p_notes: String(notes ?? "").trim() || null,
        p_source: "web",
        p_idempotency_key: key,
        p_lat: null,
        p_lng: null
      }
    });
  }
};

export function hasPendingConsent() {
  return localStorage.getItem(PENDING_CONSENT_KEY) === "1";
}
