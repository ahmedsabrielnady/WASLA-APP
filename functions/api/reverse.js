// Street lookup for a location fix. The browser asks this route, not the map service, so the page keeps
// connect-src 'self', the map service sees a rounded point (about 11 m) and one identifying agent, and
// repeated fixes are cached for a day. It returns only the street and a named place at that point.
const EGYPT = { south: 21.5, north: 31.9, west: 24.5, east: 36.9 };
export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const lat = Number(url.searchParams.get("lat"));
  const lng = Number(url.searchParams.get("lng"));
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=86400" } });
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < EGYPT.south || lat > EGYPT.north || lng < EGYPT.west || lng > EGYPT.east) return json({ road: null, place: null, locality: null }, 400);
  const rlat = lat.toFixed(4), rlng = lng.toFixed(4);
  const target = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=ar&lat=${rlat}&lon=${rlng}`;
  const cache = caches.default;
  const key = new Request(`https://reverse.invalid/${rlat},${rlng}`);
  const hit = await cache.match(key);
  if (hit) return hit;
  // A failure is remembered for a minute so a struggling map service is not asked again for every tap.
  const failed = () => {
    const r = new Response(JSON.stringify({ road: null, place: null, locality: null }), { status: 502, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=60" } });
    context.waitUntil(cache.put(key, r.clone()));
    return r;
  };
  try {
    const res = await fetch(target, { headers: { "User-Agent": "WASLA-shibin-app/1.0 (reverse lookup for address prefill)", "Accept-Language": "ar" }, signal: AbortSignal.timeout(3500) });
    if (!res.ok) return failed();
    const d = await res.json();
    const a = d.address || {};
    const out = {
      locality: [a.town, a.city, a.village, a.suburb].find((v) => typeof v === "string" && v.trim())?.trim().slice(0, 80) || null,
      road: typeof a.road === "string" && a.road.trim() ? a.road.trim().slice(0, 120) : null,
      place: ["amenity", "shop", "tourism", "leisure", "office"].includes(d.category) && typeof d.name === "string" && d.name.trim() ? d.name.trim().slice(0, 100) : null
    };
    const response = json(out);
    context.waitUntil(cache.put(key, response.clone()));
    return response;
  } catch {
    return failed();
  }
}
