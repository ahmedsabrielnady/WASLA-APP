// Real addresses for the customer screens.
//
// Before this, every screen lived at "/" and only in memory: the back button left
// the site entirely and a link to a sector could not be shared or refreshed.
// Each screen now owns a path, and the app maps state to that path and back.

const ADMIN_VIEWS = new Set(["operations", "crm", "provider", "verify-phone", "queue"]);

export function routeForState(state) {
  if (ADMIN_VIEWS.has(state.view)) return "/?view=" + encodeURIComponent(state.view);
  if (state.view === "store" && state.store && state.store.slug) return "/?store=" + encodeURIComponent(state.store.slug);
  // A teacher's page keeps the address it was opened with, so the bar still shows the link a visitor can share.
  if (state.view === "teacher" && state.teacherSlug) return "/t/" + encodeURIComponent(state.teacherSlug);
  // A clinic page keeps its own address too: it is the link the doctor opens.
  if (state.view === "doctor" && state.doctorSlug) return "/c/" + encodeURIComponent(state.doctorSlug);
  // A directory clinic keeps its own address too: the link the clinic pastes in its WhatsApp status.
  if (state.view === "clinicDir" && state.clinicDirSlug) return "/clinic/" + encodeURIComponent(state.clinicDirSlug);
  // The reception screen keeps the clinic and its key in the address, so a tablet can bookmark it once.
  if (state.view === "clinicBoard" && state.clinicBoardSlug) {
    const key = String(state.clinicBoardKey || "").trim();
    // The board rides on the clinic link the host already rewrites, so the address never depends on a
    // deeper path being served.
    return "/clinic/" + encodeURIComponent(state.clinicBoardSlug) + (key ? "?board=" + encodeURIComponent(key) : "?board");
  }
  if (state.view === "sector" && state.activeSector) {
    const base = "/sector/" + encodeURIComponent(state.activeSector);
    const term = String(state.search || "").trim();
    return term ? base + "?q=" + encodeURIComponent(term) : base;
  }
  if (state.view === "join") return "/join";
  if (state.view === "orders") return "/orders";
  if (state.view === "support") return "/support";
  if (state.view === "notfound" && typeof location !== "undefined") return location.pathname + location.search;
  return "/";
}

export function parseRoute(pathname, search) {
  const path = String(pathname || "/").replace(/\/+$/, "") || "/";
  const params = new URLSearchParams(search || "");
  const admin = params.get("view");
  if (admin && ADMIN_VIEWS.has(admin)) return { view: admin };
  const store = String(params.get("store") || "").trim().toLowerCase();
  if (/^[a-z0-9-]{2,60}$/.test(store)) return { view: "store", store };
  const sector = path.match(/^\/sector\/([A-Za-z0-9_-]{1,32})$/);
  if (sector) {
    return {
      view: "sector",
      sector: sector[1],
      search: String(params.get("q") || "").slice(0, 80)
    };
  }
  // The reception screen for one clinic: /b/<slug>?key=<board key>. One path segment, like /c/ and /t/,
  const clinicBoard = path.match(/^\/b\/([a-z0-9-]{4,60})$/);
  if (clinicBoard) return { view: "clinicBoard", clinicBoard: clinicBoard[1], key: String(params.get("key") || "").slice(0, 64) };
  // A clinic's page: one short link, opened by the doctor himself.
  const clinicDir = path.match(/^\/clinic\/([a-z0-9-]{4,60})$/);
  // The clinic's reception board: the same link with ?board=<key>.
  if (clinicDir && params.has("board")) {
    return { view: "clinicBoard", clinicBoard: clinicDir[1], key: String(params.get("board") || "").slice(0, 64) };
  }
  if (clinicDir) return { view: "clinicDir", clinicDir: clinicDir[1] };
  const doctor = path.match(/^\/c\/([a-z0-9-]{2,60})$/);
  if (doctor) return { view: "doctor", doctor: doctor[1] };
  // A teacher's page, short enough to paste into a WhatsApp status.
  const teacher = path.match(/^\/t\/([a-z0-9-]{4,24})$/);
  if (teacher) return { view: "teacher", teacher: teacher[1] };
  if (path === "/join") return { view: "join" };
  if (path === "/orders") return { view: "orders" };
  if (path === "/support") return { view: "support" };
  if (path === "/") return { view: "home" };
  // Any other address is one nobody built: say so instead of showing the home page under a wrong URL.
  return { view: "notfound" };
}

export function isAdminView(view) {
  return ADMIN_VIEWS.has(view);
}
