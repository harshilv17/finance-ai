/** Run: bun lib/net.check.ts. Talks to a small server that misbehaves on purpose. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { getJson, request, type NetError } from "./net";
import { streamNdjson } from "./screener";

let hits = 0;
let stored: string | null = null;
let syncDown = false;
const server = createServer((req, res) => {
  hits++;
  const path = req.url!;
  if (path === "/silent") return;
  if (path === "/half") return void res.writeHead(200, { "content-type": "application/json" }).write('{"a":');
  if (path === "/flaky") return void res.writeHead(hits === 1 ? 503 : 200).end('{"ok":1}');
  if (path === "/broken") return void res.writeHead(500, { "x-request-id": "abc123def456" }).end("{}");
  if (path === "/cut") return void res.end('{"type":"tool"}\n');
  if (path === "/whole") return void res.end('{"type":"tool"}\n{"type":"report"}\n');
  if (path === "/api/sync") {
    if (syncDown) return void res.writeHead(500).end();
    if (req.method === "GET") return void res.end(JSON.stringify({ data: stored && JSON.parse(stored) }));
    let body = "";
    req.on("data", (d) => (body += d)).on("end", () => { stored = body; res.end("{}"); });
    return;
  }
  res.writeHead(404).end("{}");
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const errorOf = (p: Promise<unknown>) => p.then(() => assert.fail("should have failed"), (e: NetError) => e);

for (const path of ["/silent", "/half"]) {
  const t = Date.now();
  assert.match((await errorOf(getJson(at + path, { ms: 300 }))).message, /too long/);
  assert(Date.now() - t < 1000, "gave up in time");
}
hits = 0;
assert.deepEqual(await getJson(`${at}/flaky`), { ok: 1 });
hits = 0;
assert.equal((await request(`${at}/flaky`, { method: "POST" })).status, 503);
assert.equal(hits, 1, "a change is never repeated");
assert.match((await errorOf(getJson(`${at}/broken`))).message, /Reference: abc123def456/);
assert.equal((await errorOf(getJson(`${at}/nope`))).status, 404);

await streamNdjson<{ type: string }>(`${at}/whole`, ["report"], () => {});
assert.match((await errorOf(streamNdjson<{ type: string }>(`${at}/cut`, ["report"], () => {}))).message, /before the answer was finished/);

// Sync: an edit the server never got must survive the next visit, then reach the server.
const box = new Map<string, string>();
const g = globalThis as unknown as Record<string, unknown>;
g.localStorage = { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => box.set(k, v), removeItem: (k: string) => box.delete(k) };
g.window = { addEventListener() {}, dispatchEvent() {} };
g.document = { visibilityState: "hidden", addEventListener() {} };
const realFetch = fetch;
g.fetch = (url: string, init: RequestInit) => realFetch(url.startsWith("/") ? at + url : url, init);
const sync = await import("./sync");
sync.syncCode("x".repeat(36));
stored = '{"fa:lists":"old"}';
box.set("fa:lists", '"new"');
syncDown = true;
sync.pushSoon();
await new Promise((r) => setTimeout(r, 1000));
syncDown = false;
await sync.pull();
assert.equal(box.get("fa:lists"), '"new"', "the edit is still here");
assert.equal(JSON.parse(stored!)["fa:lists"], "new", "and the server has it now");
stored = '{"fa:lists":"from the phone"}';
await sync.pull();
assert.equal(box.get("fa:lists"), '"from the phone"', "other devices' edits still arrive");
console.log("ok: network and sync");
process.exit(0);
