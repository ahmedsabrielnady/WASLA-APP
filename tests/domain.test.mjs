import test from "node:test";
import assert from "node:assert/strict";
import {
  SECTORS,
  canRequestService,
  filterOrderableServices,
  splitServices,
  escapeHTML,
  formatEGP,
  isEgyptianPhone,
  isValidAddress,
  isValidCoordinates,
  calculateRoadmapMetrics,
  validateRoadmapUpdate,
  isPreviewHost,
  runWithBusyState,
  sectorLabel,
  statusLabel
} from "../src/domain.js";

test("only service sectors with live supported order flow are orderable", () => {
  assert.equal(canRequestService({ sector: "nursing", id: 1 }), false);
  assert.equal(canRequestService({ sector: "maintenance", id: 2 }), true);
  assert.equal(canRequestService({ sector: "car", id: 3 }), true);
  assert.equal(canRequestService({ sector: "clinic", id: 4 }), false);
  assert.equal(canRequestService({ sector: "delivery", id: 5 }), false);
  assert.equal(canRequestService({ sector: "food", id: 6 }), false);
  assert.equal(canRequestService(null), false);
});

test("public order catalogue requires an explicit provider-backed orderability flag", () => {
  const services = [
    { id: 1, sector: "car", public_orderable: true },
    { id: 2, sector: "maintenance", public_orderable: true },
    { id: 3, sector: "maintenance", public_orderable: false },
    { id: 4, sector: "clinic", public_orderable: true },
    { id: 5, sector: "nursing", public_orderable: true },
    { id: 6, sector: "delivery", public_orderable: true }
  ];
  assert.deepEqual(filterOrderableServices(services).map((item) => item.id), [1, 2]);
  assert.deepEqual(filterOrderableServices(null), []);
});

test("the customer catalogue never carries a service that is not orderable", () => {
  const rows = [
    { id: 1, sector: "car", name: "غسيل", public_orderable: true },
    { id: 2, sector: "maintenance", name: "سباك", public_orderable: false },
    { id: 3, sector: "clinic", name: "كشف", public_orderable: true },
    { id: 4, sector: "car", name: "بطارية", public_orderable: true }
  ];
  const { catalogue, names } = splitServices(rows);
  assert.deepEqual(catalogue.map((item) => item.id), [1, 4]);
  // A de-listed service keeps its name so an existing order still reads correctly.
  assert.equal(names.get("2"), "سباك");
  assert.equal(names.get("3"), "كشف");
  const empty = splitServices(null);
  assert.deepEqual(empty.catalogue, []);
  assert.equal(empty.names.size, 0);
});

test("the nine intended WASLA sectors are present", () => {
  assert.deepEqual(SECTORS.map((sector) => sector.code), [
    "clinic", "nursing", "food", "market", "shop",
    "maintenance", "education", "car", "delivery"
  ]);
});

test("Egyptian mobile number validation matches the database format", () => {
  assert.equal(isEgyptianPhone("01012345678"), true);
  assert.equal(isEgyptianPhone("01112345678"), true);
  assert.equal(isEgyptianPhone("01212345678"), true);
  assert.equal(isEgyptianPhone("01512345678"), true);
  assert.equal(isEgyptianPhone("0101234567"), false);
  assert.equal(isEgyptianPhone("+201012345678"), false);
  assert.equal(isEgyptianPhone("01A12345678"), false);
  assert.equal(isEgyptianPhone("01312345678"), false);
});

test("address validation uses the current orders table constraints", () => {
  assert.equal(isValidAddress("شارع المحطة"), true);
  assert.equal(isValidAddress("بيت"), false);
  assert.equal(isValidAddress("x".repeat(256)), false);
});

test("database text is escaped before insertion into markup", () => {
  assert.equal(escapeHTML("<script>alert(1)</script>"), "&lt;script&gt;alert(1)&lt;/script&gt;");
  assert.equal(escapeHTML("وصلة & WASLA"), "وصلة &amp; WASLA");
});

test("sector and status labels have safe fallbacks", () => {
  assert.equal(sectorLabel("maintenance"), "الصيانة المنزلية");
  assert.equal(sectorLabel("not-a-sector"), "خدمة وصلة");
  assert.equal(statusLabel("new"), "طلب جديد");
  assert.equal(statusLabel("unrecognised"), "حالة غير معروفة");
});

test("EGP formatter handles absent and numeric values", () => {
  assert.equal(formatEGP(null), "السعر يتحدد بالاتفاق");
  assert.match(formatEGP(150), /١٥٠|150/);
});

test("GPS coordinate validation enforces latitude and longitude ranges", () => {
  assert.equal(isValidCoordinates(30.32, 31.25), true);
  assert.equal(isValidCoordinates(-90, 180), true);
  assert.equal(isValidCoordinates(90.01, 31), false);
  assert.equal(isValidCoordinates(30, -181), false);
  assert.equal(isValidCoordinates("north", 31), false);
});


test("roadmap weighted completion gives greater influence to higher-weight work", () => {
  const metrics = calculateRoadmapMetrics([
    { weight: 2, progress_percent: 100, status: "done", test_status: "passed" },
    { weight: 3, progress_percent: 50, status: "in_progress", test_status: "not_tested" }
  ]);

  assert.equal(metrics.weightedProgress, 70);
  assert.equal(metrics.verifiedCompletion, 40);
  assert.equal(metrics.testedProgress, 40);
  assert.equal(metrics.doneCount, 1);
  assert.equal(metrics.totalWeight, 5);
});

test("roadmap metrics handle empty and invalid rows without NaN", () => {
  assert.equal(calculateRoadmapMetrics([]).weightedProgress, 0);
  const metrics = calculateRoadmapMetrics([
    { weight: 0, progress_percent: 100 },
    { weight: 2, progress_percent: 50, status: "in_progress", test_status: "failed" }
  ]);
  assert.equal(metrics.weightedProgress, 50);
  assert.equal(metrics.passedTestProgress, 0);
});

test("roadmap completion requires 100 percent and a passed test", () => {
  assert.equal(validateRoadmapUpdate("done", 100, "passed").valid, true);
  assert.equal(validateRoadmapUpdate("done", 100, "not_tested").valid, false);
  assert.equal(validateRoadmapUpdate("done", 90, "passed").valid, false);
  assert.equal(validateRoadmapUpdate("planned", 10, "not_tested").valid, false);
  assert.equal(validateRoadmapUpdate("blocked", 25, "not_tested").valid, true);
});


test("only the canonical production host can write to the live database", () => {
  assert.equal(isPreviewHost("wasla-app-gg2f.vercel.app"), false);
  assert.equal(isPreviewHost("localhost"), true);
  assert.equal(isPreviewHost("127.0.0.1"), true);
  assert.equal(isPreviewHost("deploy-preview-8--wasla2026.netlify.app"), true);
  assert.equal(isPreviewHost("wasla2026.netlify.app"), false, "approved standby host");
  assert.equal(isPreviewHost("wasla-prod.pages.dev"), false, "approved Cloudflare primary host");
  assert.equal(isPreviewHost("abc123.wasla-prod.pages.dev"), true, "per-deployment host stays read-only");
  assert.equal(isPreviewHost("wasla-prod.pages.dev", "https://mekeirlgmergmzsdkaon.supabase.co"), true, "approved production host with the test backend stays read-only");
  assert.equal(isPreviewHost("ahmedsabrielnady.github.io"), true);
  assert.equal(isPreviewHost("wasla-app-git-feature-p0-crm-live-dashboard-ahmedsabrielnady.vercel.app"), true);
  assert.equal(isPreviewHost("wasla-app-gg2f-1faosz77c-ahmedsabrielnady.vercel.app"), true);
  assert.equal(isPreviewHost("wasla-app.vercel.app"), true);
  assert.equal(isPreviewHost("unknown.example.com"), true);
});


test("busy state is cleared after a successful async operation", async () => {
  const state = { busy: false };
  const result = await runWithBusyState(state, async () => {
    assert.equal(state.busy, true);
    return "completed";
  });

  assert.equal(result, "completed");
  assert.equal(state.busy, false);
});

test("busy state is cleared when an async operation fails", async () => {
  const state = { busy: false };
  await assert.rejects(
    runWithBusyState(state, async () => {
      assert.equal(state.busy, true);
      throw new Error("simulated failure");
    }),
    /simulated failure/
  );

  assert.equal(state.busy, false);
});

test("a second operation while one is in flight is rejected and does not clear busy", async () => {
  const state = { busy: false };
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  const first = runWithBusyState(state, async () => { calls += 1; await gate; });
  await assert.rejects(
    runWithBusyState(state, async () => { calls += 1; }),
    /جارٍ تنفيذ/
  );
  assert.equal(calls, 1);
  assert.equal(state.busy, true);
  release();
  await first;
  assert.equal(state.busy, false);
});

test("main.js never clears busy outside runWithBusyState", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../src/main.js", import.meta.url), "utf8");
  assert.equal(/state\.busy\s*=\s*(false|true)/.test(src), false);
});
