"use client";

/** Copies these localStorage keys to the server under a private code. Last change wins; every page load and
 *  every return to the tab fetches first, so two devices only clash if both are edited while open. */
export const SYNCED = ["fa:lists", "fa:filters", "fa:notes", "fa:cols"];
const KEY = "fa:sync";

export const newCode = () => crypto.randomUUID();

/** Read the code; pass a string to set it, null to forget it. */
export function syncCode(set?: string | null): string {
  if (typeof window === "undefined") return "";
  if (set) localStorage.setItem(KEY, set);
  if (set === null) localStorage.removeItem(KEY);
  return localStorage.getItem(KEY) ?? "";
}

async function call(method: "GET" | "PUT", body?: string) {
  const r = await fetch("/api/sync", { method, body, cache: "no-store", headers: { "X-Sync-Code": syncCode() } });
  if (!r.ok) throw new Error("Could not sync. Try again later.");
  return r.json();
}

export const push = () => call("PUT", JSON.stringify(Object.fromEntries(SYNCED.flatMap((k) => (localStorage.getItem(k) ? [[k, JSON.parse(localStorage.getItem(k)!)]] : [])))));

let timer: ReturnType<typeof setTimeout> | undefined;
export function pushSoon() {
  if (!syncCode()) return;
  clearTimeout(timer);
  timer = setTimeout(() => { timer = undefined; push().catch(() => {}); }, 800);
}

/** Bring the server's copy into this browser. False when the code has nothing stored. */
export async function pull(): Promise<boolean> {
  if (!syncCode() || timer) return false; // a change made here is still on its way up
  const { data } = await call("GET");
  if (!data) return false;
  for (const k of SYNCED) if (data[k] !== undefined) localStorage.setItem(k, JSON.stringify(data[k]));
  window.dispatchEvent(new Event("fa:synced"));
  return true;
}

if (typeof window !== "undefined") {
  const go = () => document.visibilityState === "visible" && pull().catch(() => {});
  go();
  document.addEventListener("visibilitychange", go);
}
