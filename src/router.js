// Real addresses for the customer screens.
//
// Before this, every screen lived at "/" and only in memory: the back button left
// the site entirely and a link to a sector could not be shared or refreshed.
// Each screen now owns a path, and the app maps state to that path and back.

const ADMIN_VIEWS = new Set(["operations", "crm", "provider", "verify-phone"]);

export function routeForState(state) {
  if (ADMIN_VIEWS.has(state.view)) return "/?view=" + encodeURIComponent(state.view);
  if (state.view === "store" && state.store && state.store.slug) return "/?store=" + encodeURIComponent(state.store.slug);
  // A teacher's page keeps the address it was opened with, so the bar still shows the link a visitor can share.
  if (state.view === "teacher" && state.teacherSlug) return "/t/" + encodeURIComponent(state.teacherSlug);
  if (state.view === "agency" && state.agencySlug) return "/?agency=" + encodeURIComponent(state.agencySlug);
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
  // An agency link travels as a query on the home address, so it opens on any host without a new
  // server-side route. The path form below stays for hosts that do rewrite /agency/*.
  const agencyQuery = String(params.get("agency") || "").trim().toLowerCase();
  if (/^[a-z0-9-]{4,24}$/.test(agencyQuery)) return { view: "agency", agency: agencyQuery };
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
  // A teacher's page, short enough to paste into a WhatsApp status.
  const teacher = path.match(/^\/t\/([a-z0-9-]{4,24})$/);
  if (teacher) return { view: "teacher", teacher: teacher[1] };
  // A licensed labour-recruitment agency: licence data, the worker's rights and a report button. Nothing to order.
  const agency = path.match(/^\/agency\/([a-z0-9-]{4,24})$/);
  if (agency) return { view: "agency", agency: agency[1] };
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
