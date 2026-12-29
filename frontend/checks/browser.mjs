// The site in a real browser, against a running copy of it: SITE=http://localhost:3000 bun run check:browser
// Every check waits for the thing it expects instead of sleeping, so a slow machine is slower and not wrong.
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, mkdirSync } from "node:fs";
import puppeteer from "puppeteer-core";

const SITE = process.env.SITE ?? "http://localhost:3000";
const SHOTS = process.env.SHOTS; // a folder for screenshots of every page at every width
const AT_ONCE = 5;
const browsers = [process.env.CHROME, "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"];
const browser = await puppeteer.launch({ executablePath: browsers.find((p) => p && existsSync(p)), args: process.env.CI ? ["--no-sandbox"] : [] });

const job = new AsyncLocalStorage(); // which job is running, so a failure can name it
const failed = [], errors = new Set();
let passed = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Passes as soon as `is` does; fails when it has not within the limit. */
async function ok(name, is, limit = 8000) {
  let got;
  const end = Date.now() + limit;
  for (; Date.now() < end; await sleep(80)) {
    got = await Promise.resolve().then(is).catch((e) => `threw ${e.message.slice(0, 120)}`);
    if (got === true) {
      const took = limit - (end - Date.now());
      if (took > 5000) console.log(`slow: ${job.getStore().name}: ${name}, ${Math.round(took / 1000)} s`);
      return void passed++;
    }
  }
  failed.push(`${job.getStore().name}: ${name} (got ${JSON.stringify(got)})`);
}

/** fake: { url, status, body, headers }, an answer to give in place of the API until `fixed` is called. */
async function open(path, { width = 1280, fake } = {}) {
  const page = await (await browser.createBrowserContext()).newPage();
  job.getStore().pages.push(page);
  page.on("pageerror", (e) => errors.add(`${path}: ${e.message.slice(0, 200)}`));
  await page.setViewport({ width, height: 844, isMobile: width < 700, hasTouch: width < 700 });
  // Faked inside the page: puppeteer's request interception upsets preloads, and React then reports errors no visitor gets.
  if (fake) await page.evaluateOnNewDocument((f) => {
    const real = window.fetch;
    window.fake = true;
    window.fetch = (url, o) => (window.fake && String(url.url ?? url).includes(f.url) ? Promise.resolve(new Response(f.body ?? "{}", { status: f.status ?? 200, headers: f.headers })) : real(url, o));
  }, fake);
  await page.goto(SITE + path, { waitUntil: "networkidle2" });
  return page;
}

const fixed = (page) => page.evaluate(() => { window.fake = false; });

/** Clicks the first visible button, link or summary whose text matches, once there is one. */
async function tap(page, text) {
  const find = (s) => [...document.querySelectorAll("button, summary, a")].find((x) => new RegExp(s).test(x.innerText.trim()) && x.checkVisibility() && !x.disabled);
  await page.waitForFunction(find, { timeout: 8000 }, text).then((h) => h.evaluate((e) => e.click()), () => { throw new Error(`nothing to tap: ${text}`); });
}
const main = (page) => page.evaluate(() => document.querySelector("main").innerText);
const has = (page, re) => main(page).then((t) => re.test(t));
const heading = (page) => page.evaluate(() => document.querySelector("h1").innerText.replace(/\s+/g, " "));
const count = async (page) => +(await heading(page)).split(" ")[0].replace(/\D/g, "");
const background = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

/** Only the page itself scrolls: nothing inside it does, and never sideways. True, or what breaks the rule. */
const calm = (page) => page.evaluate(() => {
  const scrolls = (e, s) => (/auto|scroll/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1) || (/auto|scroll/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1);
  const bad = [...document.querySelectorAll("main *")].filter((e) => e.checkVisibility() && scrolls(e, getComputedStyle(e))).map((e) => String(e.className).slice(0, 60));
  if (document.documentElement.scrollWidth > innerWidth) bad.push("sideways");
  return bad.length ? bad : true;
});

const jobs = {
  async "screener: the sentence and the numbers agree"() {
    const p = await open("/screener", { width: 1440 });
    const want = await p.evaluate(async () => {
      const d = await (await fetch("/api/scanner/snapshot?market=IN")).json();
      const col = (k) => d.data[d.cols.indexOf(k)], [traded, out, rs, sector] = ["turnoverCr", "breakoutPass", "rsRankScore", "sector"].map(col);
      const n = (f) => traded.filter((_, i) => f(i)).length, leader = (i) => traded[i] >= 5 && out[i] && rs[i] >= 80;
      return { liquid: n((i) => traded[i] >= 5), out: n((i) => traded[i] >= 5 && out[i]), leaders: n(leader), health: n((i) => leader(i) && sector[i] === "Healthcare"), all: traded.length };
    });
    if (!(want.health > 0 && want.health < want.leaders && want.leaders < want.out && want.out < want.liquid && want.liquid < want.all)) throw new Error(`the test data cannot tell filters apart: ${JSON.stringify(want)}`);
    const shows = async (n, re = /./) => ((await count(p)) === n && re.test(await heading(p))) || heading(p);
    await ok("opens with tradeable stocks", () => shows(want.liquid));
    await tap(p, "^Broke out$");
    await ok("breakouts", () => shows(want.out, /with a breakout/));
    await tap(p, "^Leaders$");
    await ok("two conditions", () => shows(want.leaders, /a breakout ?× and strength of 80\+/));
    await p.select("select[aria-label=Sector]", "Healthcare");
    await ok("sector", () => shows(want.health, /in Healthcare/));
    await p.select("select[aria-label=Sector]", "");
    await p.select("select[aria-label=Order]", "3");
    await ok("order", () => p.evaluate(() => { const v = [...document.querySelectorAll("[data-row]")].slice(0, 6).map((r) => parseFloat(r.innerText.match(/([\d.]+)×/)[1])); return v.every((x, i) => !i || x <= v[i - 1]) || v; }));
    await p.click('button[aria-label^="Remove: a breakout"]');
    await ok("× takes a condition out", async () => !/breakout/.test(await heading(p)));
    await tap(p, "^Include them$");
    await tap(p, "^Leaders$");
    await ok("every stock, when asked", () => shows(want.all));
  },

  async "screener: filters can be searched and changed"() {
    const p = await open("/screener", { width: 1440 });
    await tap(p, "^More filters$");
    await p.waitForSelector("dialog input[type=search]", { visible: true });
    await p.type("dialog input[type=search]", "debt");
    await ok("search narrows the filters", async () => (await p.$$("dialog [id^=rule-]")).length <= 3 && !!(await p.$("#rule-lowdebt")));
    await p.click("#rule-lowdebt input[type=checkbox]");
    await tap(p, "^Show matches$");
    await ok("the stocks show the number asked about", async () => /low debt/.test(await heading(p)) && p.evaluate(() => /debt/i.test(document.querySelector("[data-row]").innerText)));
    await tap(p, "^low debt$");
    await p.waitForSelector("dialog #rule-lowdebt", { visible: true });
    // Closing and opening again at once: the browser reports the first close late, and that must not shut the second.
    await p.evaluate(async () => {
      const hit = (t) => [...document.querySelectorAll("button")].find((x) => x.innerText.trim() === t && x.checkVisibility()).click();
      hit("Show matches");
      while (document.querySelector("dialog[open]")) await null; // React has closed it, the browser has not said so yet
      hit("low debt");
    });
    await sleep(300);
    await ok("tapping a condition opens its settings", () => p.evaluate(() => { const r = document.getElementById("rule-lowdebt").getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; }));
  },

  async "screener: stocks open in place"() {
    const p = await open("/screener", { width: 1440 });
    const [one, two] = await p.$$eval("[data-row]", (rows) => rows.map((r) => r.dataset.row));
    const opened = (s) => p.evaluate((s) => /Checks it passes/.test(document.querySelector(`[data-row="${s}"]`).innerText), s);
    await p.click(`[data-row="${one}"] button`);
    await ok("opens with its chart", async () => (await opened(one)) && !!(await p.$("[data-row] canvas")));
    await p.keyboard.press("ArrowRight");
    await ok("→ opens the next one", () => opened(two));
    await p.keyboard.press("Escape");
    await ok("Esc closes it", async () => !(await has(p, /Checks it passes/)));
    const watched = () => p.evaluate((s) => s in (JSON.parse(localStorage["fa:lists"] ?? "{}").A?.items ?? {}), one);
    await p.click(`[data-row="${one}"] button[aria-label^=Watch]`);
    await ok("watch", watched);
    await p.click(`[data-row="${one}"] button[aria-label^="Stop"]`);
    await ok("stop watching", async () => !(await watched()));
    await tap(p, "^Undo$");
    await ok("undo", watched);
  },

  async "screener: wide tables turn their columns"() {
    const p = await open("/screener", { width: 1440 });
    await tap(p, "^Numbers$");
    await p.waitForSelector("thead th");
    const seen = new Set();
    for (let i = 0; i < 12; i++) {
      (await p.$$eval("thead th", (t) => t.map((x) => x.innerText))).forEach((x) => seen.add(x));
      const more = await p.evaluate(() => { const e = [...document.querySelectorAll("button")].find((x) => /More numbers/.test(x.innerText)); return !e.disabled && (e.click(), true); });
      if (!more) break;
      await sleep(150);
    }
    await ok("every number can be reached", () => seen.size === 29 || seen.size, 100);
    await p.evaluate(() => scrollTo(0, 0));
    await ok("the page scrolls at once", () => p.evaluate(() => { scrollTo(0, 700); return scrollY === 700 || scrollY; }), 100);
    await ok("the heading row stays in view", () => p.evaluate(() => { const { top } = document.querySelector("thead").getBoundingClientRect(); return (top >= -1 && top < 70) || top; }));
  },

  async "screener: the US, and menus that stay on screen"() {
    const p = await open("/screener", { width: 1440 });
    await ok("menus stay on screen", () => p.evaluate(() => { const s = [...document.querySelectorAll("summary")].find((x) => /^More/.test(x.innerText)); s.parentElement.open = true; const r = s.nextElementSibling.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }));
    await p.select("select[aria-label=Market]", "US");
    await ok("the US", async () => /US stocks/.test(await heading(p)) && p.evaluate(() => /\$/.test(document.querySelector("[data-row]").innerText)));
  },

  async "screener: trouble is explained"() {
    const p = await open("/screener", { fake: { url: "/scanner/snapshot", status: 500 } });
    await ok("says so", () => has(p, /couldn't load the stocks/));
    await fixed(p);
    await tap(p, "^Try again$");
    await ok("try again works", async () => (await count(p)) > 100);
  },

  async "tonight: the page says what the data says"() {
    const p = await open("/");
    const { counts } = await p.evaluate(() => fetch("/api/tonight?market=IN").then((r) => r.json()));
    if (!(counts.out > 0 && counts.down > 8)) throw new Error(`the test data has too little news: ${JSON.stringify(counts)}`);
    await ok("the sentence", async () => { const t = await main(p); return t.includes(`${counts.out} stocks broke out.`) && t.includes(`${counts.down} dropped out of one.`); });
    const colour = await background(p);
    await p.click("#tab-down");
    await ok("a list has its own colour", async () => (await background(p)) !== colour && (await p.$$("ol > li")).length === 8);
    await tap(p, "^Show (all|the strongest)");
    await ok("show all", async () => (await p.$$("ol > li")).length === Math.min(60, counts.down) || (await p.$$("ol > li")).length);
    await p.click("ol > li button");
    await ok("a watched stock counts as yours", () => has(p, /1 of yours has news/));
    await p.reload({ waitUntil: "networkidle2" });
    await ok("also after a reload", () => has(p, /1 of yours has news/));
    await tap(p, "^US$");
    await ok("the US in dollars", async () => { const t = (await main(p)).split("The exact")[0]; return /\$[\d,]+/.test(t) && !/₹\d/.test(t); });
    await p.waitForSelector("ol > li a");
    await p.click("ol > li a");
    await ok("a stock page has the site's own colour", async () => p.url().includes("/stock/") && ((await background(p)) === "rgb(255, 244, 207)" || background(p)));
  },

  async "tonight: a quiet night, and trouble"() {
    const quiet = { scanDate: "2026-12-24", stocks: 9, trends: false, counts: { out: 0, up: 0, down: 0 }, lists: { out: [], up: [], down: [] }, changed: {} };
    const p = await open("/", { fake: { url: "/api/tonight", body: JSON.stringify(quiet) } });
    await ok("a quiet night", () => has(p, /No stock broke out/));
    const q = await open("/", { fake: { url: "/api/tonight", status: 500, headers: { "x-request-id": "ref777" } } });
    await ok("trouble is explained, with its reference", async () => (await has(q, /didn't load/)) && has(q, /ref777/));
    await fixed(q);
    await tap(q, "^Try again$");
    await ok("try again works", () => has(q, /broke out/));
  },

  async "tonight: the picture to share"() {
    const p = await open("/");
    const words = () => p.evaluate(() => document.querySelector("dialog p").innerText);
    await tap(p, "^Share tonight");
    await ok("the whole night", async () => {
      const [wide, says] = await p.evaluate(() => [document.querySelector("dialog img")?.naturalWidth, document.querySelector("dialog [role=status]").innerText]);
      return (wide === 1080 && /broke out[^]*not advice/.test(await words())) || [wide, says, await words()];
    }, 25_000);
    await tap(p, "^Breakouts$");
    await ok("one list", async () => !/uptrend/.test(await words()));
  },

  async "phone: a stock on the first screen"() {
    const first = (p, sel) => p.evaluate((s) => document.querySelector(s).getBoundingClientRect().bottom < innerHeight - 56, sel);
    const [a, b] = await Promise.all([open("/", { width: 390 }), open("/screener", { width: 390 })]);
    await ok("tonight", () => first(a, "ol > li h2"));
    await ok("screener", () => first(b, "[data-row]"));
  },
};

for (const width of [390, 768, 1440]) jobs[`only the page scrolls, ${width} wide`] = async () => {
  const p = await open("/screener", { width });
  await ok("Stocks", () => calm(p));
  for (const tab of ["Numbers", "Map", "Charts", "Market", "Ranking", "Indices", "Buying vs selling", "Turnover", "Fund holdings", "Strength"]) {
    await tap(p, `^${tab}$`);
    await sleep(700); // a box that overflows shows it only once its content is in
    await ok(tab, () => calm(p), 3000);
  }
};

const pages = ["/", "/about", "/screener", "/stock/TCS", "/stock/BRK-B.US", "/research", "/ideas", "/algo"];
for (const path of pages) for (const width of [320, 360, 768, 1024, 1440]) jobs[`layout of ${path}, ${width} wide`] = async () => {
  const p = await open("/about", { width }); // any page, to be there before the one that is measured
  await p.evaluateOnNewDocument(() => { window.shift = 0; new PerformanceObserver((l) => l.getEntries().forEach((e) => e.hadRecentInput || (window.shift += e.value))).observe({ type: "layout-shift", buffered: true }); });
  await p.goto(SITE + path, { waitUntil: "networkidle2" });
  await sleep(800);
  const bad = await p.evaluate(() => {
    const name = (e) => `${e.tagName.toLowerCase()} "${(e.innerText || e.getAttribute("aria-label") || e.placeholder || e.className || "").toString().trim().slice(0, 20)}"`;
    const wide = document.documentElement.clientWidth, all = [...document.querySelectorAll("body *")], out = [];
    if (window.shift > 0.1) out.push(`moves while loading: ${window.shift.toFixed(3)}`);
    if (document.documentElement.scrollWidth > wide + 1) out.push(`too wide: ${all.filter((e) => e.getBoundingClientRect().right > wide + 1).slice(0, 3).map(name)}`);
    const small = all.filter((e) => e.matches("button,[role=button],input:not([type=hidden]),select,nav a,summary") && e.checkVisibility()).filter((e) => { const r = (e.closest("label") ?? e).getBoundingClientRect(); return r.width > 0 && (r.width < 24 || r.height < 24); });
    if (small.length) out.push(`too small to tap: ${[...new Set(small.map(name))].slice(0, 4)}`);
    const zooms = wide < 700 ? all.filter((e) => e.matches("input:not([type=checkbox]),select,textarea") && e.checkVisibility() && parseFloat(getComputedStyle(e).fontSize) < 16) : [];
    if (zooms.length) out.push(`iPhones zoom in on: ${[...new Set(zooms.map(name))].slice(0, 3)}`);
    return out;
  });
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: `${SHOTS}/${path.replace(/\W+/g, "-").replace(/^-|-$/g, "") || "tonight"}-${width}.png` }); }
  bad.length ? failed.push(`${job.getStore().name}: ${bad.join("; ")}`) : passed++;
};

const only = process.argv[2]; // bun run check:browser tonight
const queue = Object.entries(jobs).filter(([name]) => !only || name.includes(only)), t0 = Date.now();
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  for (let next; (next = queue.shift());) {
    const [name, run] = next, mine = { name, pages: [] };
    await job.run(mine, run).catch((e) => failed.push(`${name}: stopped, ${e.message.slice(0, 200)}`));
    await Promise.all(mine.pages.map((p) => p.browserContext().close()));
  }
}));
await browser.close();
for (const f of failed) console.log("FAIL", f);
for (const e of errors) console.log("PAGE ERROR", e);
console.log(`${passed} browser checks passed, ${failed.length} failed, ${errors.size} page errors, ${Math.round((Date.now() - t0) / 1000)} s`);
process.exit(failed.length || errors.size || !passed ? 1 : 0);
