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
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f6f9f8; color: #172b3b;
    font-family: "Alexandria", Tahoma, Arial, sans-serif; padding: 24px; }
  main { max-width: 420px; text-align: center; background: #fff; border-radius: 22px; padding: 28px 22px;
    box-shadow: 0 12px 36px rgba(24, 59, 50, .08); }
  h1 { font-size: 20px; margin: 0 0 8px; }
  p { margin: 0 0 18px; color: #70808e; line-height: 1.7; }
  a { display: inline-block; background: #0f9b70; color: #fff; text-decoration: none; font-weight: 600;
    padding: 10px 22px; border-radius: 999px; }
</style>
</head>
<body>
<main>
  <h1>الرابط ده مش موجود</h1>
  <p>الصفحة اللي بتدور عليها اتشالت أو العنوان مكتوب غلط.</p>
  <a href="/">الرئيسية</a>
</main>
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
  const sector = clean.match(/^\/sector\/([A-Za-z0-9_-]{1,32})$/);
  if (sector && SECTOR_CODES.has(sector[1].toLowerCase())) return context.next();
  return notFound();
}
