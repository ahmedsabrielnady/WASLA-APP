import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const headers = readFileSync(new URL("../_headers", import.meta.url), "utf8");

test("the site allows its own pages to ask for the microphone", () => {
  // A Permissions-Policy of microphone=() refuses getUserMedia on the real phone with no visible reason.
  assert.match(headers, /Permissions-Policy:[^\n]*microphone=\(self\)/);
  assert.doesNotMatch(headers, /microphone=\(\)/);
});

test("a section still loading is never announced as empty", () => {
  assert.match(main, /function sectorDataSettled\(code\)/);
  assert.match(main, /if \(code !== "nursing"\) return true;/);
  assert.match(main, /return Array\.isArray\(state\.nursingItems\) && \(Array\.isArray\(state\.nursingProviders\) \|\| Boolean\(state\.nursingProvidersError\)\)/);
  // The empty panel is only reachable once the data has settled.
  assert.match(main, /const waiting = Boolean\(state\.sectorLoading\) \|\| !sectorDataSettled\(sector\.code\);/);
  assert.match(main, /const stillWaiting = waiting && !sectorSkeletonCapped;/);
  assert.match(main, /stillWaiting \? '<div class="skeleton-list"/);
});

test("the nursing sector is one read now, and a settled answer is cached for the next visit", () => {
  const supa = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");
  // One request: the services and the providers behind them come back together.
  assert.match(supa, /async getNursingSector\(\)/);
  assert.match(supa, /rpc\/nursing_sector_public/);
  assert.match(supa, /dataApi\.getPublicNursingItems\(\),/);
  assert.match(supa, /dataApi\.getPublicNursingProviders\(\)/);
  assert.match(main, /const NURSING_CACHE_KEY = "wasla:nursing:v1"/);
  // The saved copy paints first, and it says so while the server answer is on its way.
  assert.match(main, /function openNursingSector\(\)/);
  assert.match(main, /state\.nursingFromCache = true/);
  assert.match(main, /بنتأكد من أحدث نسخة/);
});

test("a failed refresh takes the cached providers off the screen", () => {
  const fn = main.slice(main.indexOf("async function loadNursingSector()"), main.indexOf("async function loadNursingProviders()"));
  assert.match(fn, /state\.nursingProviders = null;/);
  assert.match(fn, /state\.nursingProvidersError = "مقدرناش نجيب مقدمي الخدمة دلوقتي\."/);
  assert.match(fn, /state\.nursingFromCache = false;/);
});

test("the voice note is reachable from the customer's order and the provider's card", () => {
  const provider = readFileSync(new URL("../src/provider.js", import.meta.url), "utf8");
  assert.match(main, /data-action="need-audio-play"/);
  assert.match(main, /action === "need-audio-play"/);
  assert.match(provider, /data-action="need-audio-play"/);
  assert.match(provider, /order\.need_audio_path/);
});

test("each microphone failure says what actually happened, and offers a retry", () => {
  assert.match(main, /function needVoiceProblem\(error\)/);
  assert.match(main, /name === "NotAllowedError" \|\| name === "SecurityError"/);
  assert.match(main, /name === "NotFoundError" \|\| name === "OverconstrainedError"/);
  assert.match(main, /name === "NotReadableError" \|\| name === "AbortError"/);
  assert.match(main, /المتصفح ده مش بيدعم التسجيل خالص/);
  assert.match(main, /data-action="need-voice-start">جرّب تاني</);
  // getUserMedia is called from the tap itself, with nothing awaited in front of it.
  assert.match(main, /Called straight from the tap, before any other await/);
  assert.match(main, /const stream = await navigator\.mediaDevices\.getUserMedia\(\{ audio: true \}\);/);
});

test("the account-wide prefetch waits behind the provider card on the nursing sector", () => {
  const fn = main.slice(main.indexOf("function prefetchCustomerData()"), main.indexOf("async function refreshMyOrders()"));
  assert.match(fn, /const nursingFirst = state\.view === "sector" && state\.activeSector === "nursing" && !Array\.isArray\(state\.nursingItems\)/);
  assert.match(fn, /loadNursingSector\(\)\.then/);
  assert.match(fn, /start\.then\(\(\) => loadCustomerData\(\)\)/);
});

test("a silent recording is refused before it is uploaded", () => {
  assert.match(main, /async function needVoiceIsSilent\(blob\)/);
  assert.match(main, /if \(await needVoiceIsSilent\(blob\)\)/);
  assert.match(main, /التسجيل مفيهوش صوت، جرّب تاني\./);
  // A decode failure is not proof of silence.
  assert.match(main, /catch \{ return false; \}/);
});

test("nursing orders join the round-robin assignment", () => {
  const mig = readFileSync(new URL("../supabase/migrations/20261231030000_nursing_auto_assign.sql", import.meta.url), "utf8");
  assert.match(mig, /new\.sector in \('maintenance','car','nursing'\)/);
  assert.match(mig, /o\.sector not in \('maintenance','car','nursing'\)/);
  assert.match(mig, /v_sector not in \('maintenance','car','nursing'\)/);
  // Only a credential-checked provider takes a home visit.
  assert.match(mig, /v_sector <> 'nursing' or p\.nursing_credential_verified/);
});
