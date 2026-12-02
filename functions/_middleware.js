// Keep SQL drafts and database tooling out of the published site.
// The whole repo is the Pages output directory, so without this guard
// everything under /supabase/ would be publicly fetchable.
export async function onRequest(context) {
  const path = new URL(context.request.url).pathname;
  if (path === "/supabase" || path.startsWith("/supabase/")) {
    return new Response("Not found", { status: 404 });
  }
  return context.next();
}
