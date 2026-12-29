/**
 * Public browser configuration for WASLA.
 *
 * The publishable key is designed for browser use. It is NOT a service-role key.
 * Row Level Security and database policies remain the actual authorization layer.
 */
import { TEST_BACKEND, TEST_WRITE_HOST, isPreviewHost } from "./domain.js";

// Only the isolated test preview alias talks to the test backend. All other hosts keep production config.
const HOST = String(window.location.hostname ?? "").trim().toLowerCase();
const ON_TEST_ALIAS = Boolean(TEST_WRITE_HOST) && HOST === TEST_WRITE_HOST;
const SUPABASE_URL = ON_TEST_ALIAS ? TEST_BACKEND : "https://yfgvimcqbtthnrbzbhft.supabase.co";
const TEST_PUBLISHABLE_KEY = "sb_publishable_Z-1vjfz6rsD3an_EP-4wqQ_bglZ_KSx";

export const CONFIG = Object.freeze({
  supabaseUrl: SUPABASE_URL,
  supabasePublishableKey: ON_TEST_ALIAS ? TEST_PUBLISHABLE_KEY : "sb_publishable_Aej6zAcIojeoTI7GUxcXbA_lSKKqUmh",
  // Web Push opt-in for order alerts. The sender, the vault keys and the database trigger are in place, but the
  // key stays empty until a real device has been shown to receive an alert; otherwise the merchant gets a
  // button that promises something unproven. Setting this one value turns the opt-in on.
  // The public half of the project VAPID pair (public.push_vapid()). The sender is the clinic-reminder-sender function.
  pushPublicKey: "BAxAwnHFeWzNKZm5_8PosgtjtYLHHYHdxEAz2n9z-SWmOiIa7OnvwachtjiTPpaKqFxg5zH6ynT8QaBdJivJFDA",
  // Cloudflare Turnstile. The test backend has captcha switched on in Supabase, so the widget has to be there and
  // the token has to travel with every sign-in and sign-up, otherwise GoTrue answers captcha_failed. The key below
  // is Cloudflare's always-pass test key, and it is set for the test host only: production keeps an empty value,
  // which renders no widget and sends no token, exactly as before.
  turnstileSiteKey: ON_TEST_ALIAS ? "1x00000000000000000000AA" : "",
  appName: "WASLA",
  appCity: "شبين القناطر",
  appRegion: "القليوبية",
  isTestBackend: ON_TEST_ALIAS,
  // Clinic booking is open on both backends: book_clinic_slot and doctor_set_appointment_status are granted to
  // signed-in users only, and a patient needs an account before he can hold a slot.
  clinicBookingEnabled: true,
  // Receipt confirmation and loyalty exist only on the test backend. Production lacks confirm_order_receipt, so the button stays hidden there.
  receiptConfirmEnabled: ON_TEST_ALIAS,
  // Returns (draft policy) exist only on the test backend. Production has no returns tables or functions.
  returnsEnabled: ON_TEST_ALIAS,
  isPublicPreview: isPreviewHost(window.location.hostname, SUPABASE_URL)
});
