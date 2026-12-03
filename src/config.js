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
  // Web Push opt-in for order alerts. The private half of this key pair lives only in the database vault,
  // and the sender is an Edge Function the database calls after it writes the notification row.
  pushPublicKey: ON_TEST_ALIAS ? "" : "BAxAwnHFeWzNKZm5_8PosgtjtYLHHYHdxEAz2n9z-SWmOiIa7OnvwachtjiTPpaKqFxg5zH6ynT8QaBdJivJFDA",
  appName: "WASLA",
  appCity: "شبين القناطر",
  appRegion: "القليوبية",
  isTestBackend: ON_TEST_ALIAS,
  // Clinic booking needs book_clinic_slot, which is revoked on production on purpose. Closed there until a reviewed replacement is applied.
  clinicBookingEnabled: ON_TEST_ALIAS,
  // Receipt confirmation and loyalty exist only on the test backend. Production lacks confirm_order_receipt, so the button stays hidden there.
  receiptConfirmEnabled: ON_TEST_ALIAS,
  // Returns (draft policy) exist only on the test backend. Production has no returns tables or functions.
  returnsEnabled: ON_TEST_ALIAS,
  isPublicPreview: isPreviewHost(window.location.hostname, SUPABASE_URL)
});
