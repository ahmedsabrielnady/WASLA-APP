/* Live notifications over Supabase Realtime.
 *
 * One WebSocket per signed-in user, joined to a channel filtered to that user's rows.
 * Realtime applies the notifications table's row-level policy to the token sent in the
 * join, so a user cannot receive another user's rows. If the socket cannot stay up, the
 * periodic refresh in main.js keeps the page current.
 */

const TOPIC = "realtime:wasla-notifications";
const HEARTBEAT_MS = 30000;
const MAX_BACKOFF_MS = 60000;

export function watchNotifications({ supabaseUrl, publishableKey, userId, getAccessToken, onInsert, onState }) {
  const report = (value) => { try { if (typeof onState === "function") onState(value); } catch { /* state is informational */ } };
  const Ctor = globalThis.WebSocket;
  if (!userId || !supabaseUrl || typeof Ctor !== "function") { report("unsupported"); return () => {}; }

  const endpoint = String(supabaseUrl).replace(/^http/, "ws").replace(/\/$/, "")
    + "/realtime/v1/websocket?apikey=" + encodeURIComponent(publishableKey || "") + "&vsn=1.0.0";

  let socket = null;
  let heartbeat = null;
  let retryTimer = null;
  let attempts = 0;
  let closed = false;
  let counter = 0;

  const nextRef = () => String(++counter);

  function send(message) {
    try { socket?.send(JSON.stringify(message)); } catch { /* the close handler reschedules */ }
  }

  function stopHeartbeat() { if (heartbeat) { clearInterval(heartbeat); heartbeat = null; } }

  function schedule() {
    if (closed || retryTimer) return;
    attempts += 1;
    const wait = Math.min(1000 * Math.pow(2, Math.min(attempts, 6)), MAX_BACKOFF_MS);
    retryTimer = setTimeout(() => { retryTimer = null; connect(); }, wait);
  }

  function handle(event) {
    let message = null;
    try { message = JSON.parse(event.data); } catch { return; }
    if (!message || typeof message !== "object") return;
    if (message.event === "phx_reply") {
      if (message.payload?.status === "ok") { attempts = 0; report("live"); }
      else report("unavailable");
      return;
    }
    if (message.event === "system" && message.payload?.status === "error") { report("unavailable"); return; }
    if (message.event !== "postgres_changes") return;
    const record = message.payload?.data?.record;
    if (!record || record.user_id !== userId) return;
    try { onInsert?.(record); } catch { /* a render failure must not drop the channel */ }
  }

  async function connect() {
    if (closed) return;
    let token = "";
    try { token = (await getAccessToken?.()) || ""; } catch { token = ""; }
    if (closed) return;
    let ws = null;
    try { ws = new Ctor(endpoint); } catch { schedule(); return; }
    socket = ws;
    ws.addEventListener("open", () => {
      const ref = nextRef();
      send({
        topic: TOPIC,
        event: "phx_join",
        ref,
        join_ref: ref,
        payload: {
          config: {
            broadcast: { ack: false, self: false },
            presence: { key: "" },
            postgres_changes: [{ event: "INSERT", schema: "public", table: "notifications", filter: "user_id=eq." + userId }],
            private: false
          },
          access_token: token
        }
      });
      stopHeartbeat();
      heartbeat = setInterval(() => send({ topic: "phoenix", event: "heartbeat", payload: {}, ref: nextRef(), join_ref: null }), HEARTBEAT_MS);
    });
    ws.addEventListener("message", handle);
    ws.addEventListener("error", () => report("offline"));
    ws.addEventListener("close", () => {
      stopHeartbeat();
      if (socket === ws) socket = null;
      schedule();
    });
  }

  connect();

  return function stop() {
    closed = true;
    stopHeartbeat();
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    try { socket?.close(); } catch { /* already gone */ }
    socket = null;
    report("stopped");
  };
}
