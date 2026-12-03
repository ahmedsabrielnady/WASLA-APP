/* in-app notification tone. Web Audio only: no audio files, no network calls. */
const SOUND_KEY = "wasla.sound.enabled";
const SEEN_KEY = "wasla.sound.lastId";

export function soundEnabled() {
  try { return localStorage.getItem(SOUND_KEY) !== "off"; } catch { return true; }
}

export function setSoundEnabled(on) {
  try { localStorage.setItem(SOUND_KEY, on ? "on" : "off"); } catch { /* storage can be blocked */ }
}

let ctx = null;

function audioContext() {
  if (ctx) return ctx;
  const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Ctor) return null;
  try { ctx = new Ctor(); } catch { return null; }
  return ctx;
}

// Browsers keep audio blocked until the page has been touched once, so the first tap unlocks it.
// Without this a notification that arrives while the page sits open makes no sound at all.
export function primeNotificationSound() {
  const audio = audioContext();
  if (!audio) return;
  try { if (audio.state === "suspended") audio.resume(); } catch { /* stays blocked until the next tap */ }
}

// A short two-tone chime. Browsers only allow audio after the user has interacted with the page,
// so a rejected context just returns false and nothing plays.
export async function playNotificationSound() {
  if (!soundEnabled()) return false;
  const audio = audioContext();
  if (!audio) return false;
  try {
    if (audio.state === "suspended") await audio.resume();
  } catch { return false; }
  const now = audio.currentTime;
  const gain = audio.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
  gain.connect(audio.destination);
  const tone = audio.createOscillator();
  tone.type = "sine";
  tone.frequency.setValueAtTime(880, now);
  tone.frequency.setValueAtTime(660, now + 0.14);
  tone.connect(gain);
  tone.start(now);
  tone.stop(now + 0.32);
  return true;
}

// Notification ids are UUIDs, so "newest" is the newest created_at, not the biggest number.
function newestStamp(list) {
  let max = 0;
  for (const item of list || []) {
    const t = Date.parse(item && item.created_at) || 0;
    if (t > max) max = t;
  }
  return max;
}

// Plays once when a notification newer than the last seen one shows up.
// The first load only records the baseline, so a reload never beeps for old notifications.
export function noteNotifications(list, options = {}) {
  const play = options.play || playNotificationSound;
  const max = newestStamp(list);
  if (!max) return false;
  let last = 0;
  try { last = Number(localStorage.getItem(SEEN_KEY) || 0) || 0; } catch { last = 0; }
  try { localStorage.setItem(SEEN_KEY, String(max)); } catch { /* storage can be blocked */ }
  if (!last || max <= last) return false;
  play();
  buzz();
  return true;
}

export function vibrationEnabled() {
  try { return localStorage.getItem("wasla.vibrate.enabled") !== "off"; } catch { return true; }
}

export function setVibrationEnabled(on) {
  try { localStorage.setItem("wasla.vibrate.enabled", on ? "on" : "off"); } catch { /* storage can be blocked */ }
}

// The Vibration API is unsupported on Safari and iOS Safari, so this is a no-op there.
export function buzz(pattern = [40, 60, 40]) {
  if (!vibrationEnabled()) return false;
  const vibrate = globalThis.navigator && globalThis.navigator.vibrate;
  if (typeof vibrate !== "function") return false;
  try { return Boolean(vibrate.call(globalThis.navigator, pattern)); } catch { return false; }
}
