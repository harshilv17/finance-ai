/** Every call to our API goes through here: a time limit, one retry where repeating is harmless, and an error a person can act on. */
export type NetError = Error & { status?: number };

const fail = (message: string, status?: number): NetError => Object.assign(new Error(message), { status });

export const SLOW = "This is taking too long. Check your connection, then try again.";

/** `ms` covers all tries, download included. Only GET is repeated: after a timeout, a change may or may not have been made. */
export async function request(url: string, { ms = 12_000, ...init }: Omit<RequestInit, "signal"> & { ms?: number } = {}): Promise<Response> {
  const signal = AbortSignal.timeout?.(ms); // browsers from before 2022 lack it; there a request waits as long as it always did
  const again = (init.method ?? "GET") === "GET";
  for (let left = again ? 1 : 0; ; left--) {
    try {
      const r = await fetch(url, { ...init, signal });
      if (left && [502, 503, 504].includes(r.status)) await r.body?.cancel();
      else return r;
    } catch (e) {
      if (signal?.aborted) throw fail(SLOW);
      if (!left) throw fail("We couldn't reach the server. Check your connection, then try again.");
    }
    await new Promise((r) => setTimeout(r, 300 + Math.random() * 500)); // spread out, so everyone does not come back at once
  }
}

/** What to tell people about an answer that is not OK. The reference finds the request in our logs. */
export function problem(r: Response): NetError {
  const id = r.headers.get("x-request-id");
  return fail(r.status >= 500 ? `Something went wrong on our side. Try again in a minute.${id ? ` Reference: ${id}` : ""}` : `Request failed (${r.status})`, r.status);
}

export async function getJson<T>(url: string, init?: Parameters<typeof request>[1]): Promise<T> {
  const r = await request(url, init);
  if (!r.ok) throw problem(r);
  try {
    return await r.json();
  } catch {
    throw fail(SLOW); // the limit passed, or the connection dropped, halfway through the download
  }
}
