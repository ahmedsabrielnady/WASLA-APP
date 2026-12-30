// Keep SQL drafts and database tooling out of the published site, and give an address nobody built a real 404
// instead of the app shell served as a 200. The whole repo is the Pages output directory, so without the first
// guard everything under /supabase/ would be publicly fetchable.
const SECTOR_CODES = new Set(["clinic", "nursing", "food", "market", "shop", "maintenance", "education", "car", "delivery"]);
const PLAIN_PAGES = new Set(["/", "/index.html", "/orders", "/support"]);
// Pages answers /terms.html by redirecting to /terms, so the clean address has to serve the real file.
const CLEAN_PAGES = new Set(["/terms", "/privacy", "/cancellation", "/admin", "/shibin-boundary", "/join"]);

const NOT_FOUND_HTML = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>الرابط ده مش موجود · وصلة</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; flex-direction: column; background: #f6f9f8; color: #172b3b;
    font-family: "Alexandria", Tahoma, Arial, sans-serif; }
  .topbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 16px;
    background: #fff; border-bottom: 1px solid #e3ece8; }
  .brand { color: #0f9b70; font-weight: 900; letter-spacing: .06em; text-decoration: none; font-size: 18px; }
  .city { display: inline-flex; align-items: center; gap: 6px; background: #eef7f2; color: #0b6b4d; border-radius: 999px;
    padding: 6px 12px; font-size: 13px; font-weight: 600; }
  main { flex: 1 1 auto; display: grid; place-items: center; padding: 28px 16px; }
  .card { max-width: 440px; text-align: center; background: #fff; border: 1px solid #e3ece8; border-radius: 22px;
    padding: 30px 22px; box-shadow: 0 12px 36px rgba(24, 59, 50, .08); }
  h1 { font-size: 20px; margin: 0 0 8px; }
  p { margin: 0 0 18px; color: #70808e; line-height: 1.7; }
  .actions { display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; }
  .btn { display: inline-block; background: #0f9b70; color: #fff; text-decoration: none; font-weight: 600;
    padding: 11px 22px; border-radius: 999px; }
  .btn.ghost { background: #fff; color: #0b6b4d; border: 1px solid #cfe3da; }
  .site-footer { background: #fff; border-top: 1px solid #e3ece8; padding: 16px; text-align: center; }
  .site-footer nav { display: flex; gap: 14px; justify-content: center; flex-wrap: wrap; margin-bottom: 8px; }
  .site-footer a { color: #0b6b4d; text-decoration: none; font-size: 13px; font-weight: 600; }
  .site-footer small { color: #70808e; font-size: 12px; }
</style>
</head>
<body>
<header class="topbar">
  <a class="brand" href="/">وصلة</a>
  <span class="city">شبين القناطر</span>
</header>
<main>
  <div class="card">
    <h1>الرابط ده مش موجود</h1>
    <p>الصفحة اللي بتدور عليها اتشالت أو العنوان مكتوب غلط.</p>
    <div class="actions">
      <a class="btn" href="/">الرئيسية</a>
      <a class="btn ghost" href="/support">خدمة العملاء</a>
    </div>
  </div>
</main>
<footer class="site-footer">
  <nav aria-label="السياسات">
    <a href="/support">خدمة العملاء</a>
    <a href="/terms.html">الشروط</a>
    <a href="/privacy.html">الخصوصية</a>
    <a href="/cancellation.html">الإلغاء والاسترداد</a>
  </nav>
  <small>وصلة · شبين القناطر</small>
</footer>
</body>
</html>`;

function notFound() {
  return new Response(NOT_FOUND_HTML, {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }
  });
}

// Every request runs through here, so a hiccup in the asset server must never surface as a raw
// Cloudflare «1101 Worker threw exception»: a missing asset answers the not-found page instead.
async function fetchAsset(context, request) {
  try { return await context.env.ASSETS.fetch(request); }
  catch { return null; }
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const path = url.pathname;
  if (path === "/supabase" || path.startsWith("/supabase/")) {
    return new Response("Not found", { status: 404 });
  }
  const clean = path.replace(/\/+$/, "") || "/";
  // Anything with a file extension is a real file (or missing, and the asset server answers for it).
  const lastSegment = clean.slice(clean.lastIndexOf("/") + 1);
  if (PLAIN_PAGES.has(clean) || clean.startsWith("/api/")) return context.next();
  // A file address answers only when the file is really there. Anything else is a 404, never the app shell.
  if (lastSegment.includes(".")) {
    const asset = await fetchAsset(context, new Request(url.toString(), { method: "GET", redirect: "manual" }));
    if (!asset) return notFound();
    // Pages' own redirect (a .html address to its clean one) stands: the clean address is handled above.
    if (asset.status >= 300 && asset.status < 400) return asset;
    const type = asset.headers.get("content-type") || "";
    const isHtml = type.includes("text/html");
    // A real file answers with its own type; the app shell answering a file address is a miss, not a page.
    if (asset.status === 200 && (clean.endsWith(".html") ? isHtml : !isHtml)) return asset;
    return notFound();
  }
  if (CLEAN_PAGES.has(clean)) {
    // The asset server answers the clean address with the real page; when it redirects instead, follow it once here
    // rather than sending the browser back into this worker.
    const direct = await fetchAsset(context, new Request(url.toString(), { method: "GET", redirect: "manual" }));
    if (direct && direct.status === 200) return direct;
    const file = await fetchAsset(context, new Request(new URL(clean + ".html", url.origin).toString(), { method: "GET", redirect: "follow" }));
    if (file && file.status === 200) return file;
    return notFound();
  }
  // A teacher's page is a real address: /t/<slug>, short enough to paste into a WhatsApp status.
  if (/^\/t\/[a-z0-9-]{4,24}$/.test(clean)) return context.next();
  // A clinic's page is a real address too: /c/<slug>, the link the doctor opens on his phone.
  if (/^\/c\/[a-z0-9-]{2,60}$/.test(clean)) return context.next();
  // A directory clinic's page: /clinic/<slug>, the link the clinic pastes into its WhatsApp status.
  if (/^\/clinic\/[a-z0-9-]{4,60}$/.test(clean)) return context.next();
  const sector = clean.match(/^\/sector\/([A-Za-z0-9_-]{1,32})$/);
  if (sector && SECTOR_CODES.has(sector[1].toLowerCase())) return context.next();
  return notFound();
}
