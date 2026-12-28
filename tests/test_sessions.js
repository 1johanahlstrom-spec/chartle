// Scenarier som kräver flera flikar, ett dygnsskifte eller ett fördröjt pussel.
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer");
const game = require("../docs/game.js");
const base = process.env.CHARTLE_URL || "http://127.0.0.1:8137";
const errors = [];
const savedState = page => page.evaluate(() => JSON.parse(localStorage.getItem("chartle-v4")));
// Interval-polling (50 ms) undviker Puppeteer 25:s MutationPoller-race när sista
// DOM-mutationen sker mellan första async-kollen och observer.observe().
const ready = page => page.waitForFunction(
  () => document.querySelector("#controls:not(.hidden) #btn-long:not(:disabled)"),
  { polling: 50 },
);
const visible = (page, id) => page.waitForFunction(
  (elId) => {
    const el = document.getElementById(elId);
    return Boolean(el && !el.classList.contains("hidden"));
  },
  { polling: 50 },
  id,
);

async function newPage(context, { time, fallback = false, stale = false } = {}) {
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.evaluateOnNewDocument(({ time, fallback, stale }) => {
    if (fallback) Object.defineProperty(navigator, "locks", { value: undefined });
    if (stale) {
      // En suspenderad flik kan få sitt storage-event först efter spelarens klick.
      for (const event of ["storage", "focus", "visibilitychange"])
        window.addEventListener(event, e => e.stopImmediatePropagation(), true);
    }
    if (time) {
      const Clock = Date;
      let now = Clock.parse(time);
      window.Date = class extends Clock {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
      };
      window.advanceClock = iso => { now = Clock.parse(iso); };
    }
  }, { time, fallback, stale });
  return page;
}

async function start(page, query = "") {
  await page.goto(base + "/" + query);
  await ready(page);
}

async function play(page, choices) {
  for (const [i, choice] of choices.entries()) {
    if (i) { await page.click("#btn-next"); await ready(page); }
    await page.click("#btn-" + choice);
    await visible(page, "round-result");
  }
}

async function tabs(browser, fallback) {
  const context = await browser.createBrowserContext();
  try {
    const a = await newPage(context, { fallback });
    const b = await newPage(context, { fallback, stale: true });
    const observer = await newPage(context, { fallback });
    await Promise.all([start(a), start(b), start(observer)]);
    const ids = await Promise.all([a, b, observer].map(async p => (await savedState(p)).playerId));
    assert.equal(new Set(ids).size, 1);
    await a.bringToFront();
    await play(a, ["pass", "pass", "pass", "pass", "pass"]);
    await visible(observer, "day-summary");
    await b.evaluate(() => document.getElementById("btn-short").click());
    await visible(b, "day-summary");
    const state = await savedState(b);
    assert.equal(Object.values(state.days)[0].rounds.length, 5);
    assert.equal(state.stats.days, 1);
    assert.equal(state.streak, 1);
    assert.ok(Object.values(state.days)[0].rounds.every(r => r.choice === "pass"));
  } finally { await context.close(); }
}

async function simultaneous(browser) {
  const context = await browser.createBrowserContext();
  try {
    const a = await newPage(context), b = await newPage(context);
    await Promise.all([start(a), start(b)]);
    // Håll låset tills båda flikarna valt på samma diagram.
    await a.evaluate(() => new Promise(held => {
      navigator.locks.request("chartle-v4", () => new Promise(release => {
        window.releaseTestLock = release;
        held();
      }));
    }));
    await Promise.all([a, b].map(p => p.evaluate(() => document.getElementById("btn-long").click())));
    await a.evaluate(() => window.releaseTestLock());
    await b.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem("chartle-v4")).days)[0]?.rounds.length === 1);
    await Promise.all([a, b].map(p => p.waitForFunction(() =>
      !document.getElementById("round-result").classList.contains("hidden") ||
      (!document.getElementById("btn-long").disabled && document.getElementById("round-no").textContent === "2"))));
    assert.equal(Object.values((await savedState(a)).days)[0].rounds.length, 1);
  } finally { await context.close(); }
}

async function midnight(browser) {
  const context = await browser.createBrowserContext();
  try {
    const page = await newPage(context, { time: "2026-11-19T22:59:55Z" });
    await start(page);
    await page.evaluate(() => {
      window.advanceClock("2026-11-19T23:00:05Z");
      document.dispatchEvent(new Event("visibilitychange"));
      document.getElementById("btn-long").click();
    });
    await visible(page, "new-day");
    assert.ok(await page.$eval("#btn-long", b => b.disabled));
    assert.deepEqual((await savedState(page)).days, {});
    assert.match(await page.$eval("#today-link", el => el.textContent), /#139/);
    await page.evaluateOnNewDocument(() => window.advanceClock("2026-11-19T23:00:06Z"));
    await Promise.all([page.waitForNavigation(), page.click("#today-link")]);
    await ready(page);
    assert.equal(await page.$eval("#puzzle-no", el => el.textContent), "#139");
  } finally { await context.close(); }
}

async function zeroAndBenchmark(browser) {
  const context = await browser.createBrowserContext();
  try {
    const page = await newPage(context, { time: "2026-07-06T12:00:00Z" });
    await start(page);
    await play(page, ["long", "long", "short", "short", "pass"]);
    await page.click("#btn-next");
    await visible(page, "day-summary");
    const state = await savedState(page);
    assert.deepEqual(state.days[2].rounds.map(r => r.r), [0.30, 0.35, 0.35, -1, 0]);
    assert.equal(state.stats.positiveDays, 1);
    assert.equal(state.streak, 1);
    assert.equal(await page.$eval("#summary-r", el => el.textContent), "0.0R");
    const baseline = [5, 6, 7, 8, 9].map(i => game.computeR(require("../docs/puzzles/" + i + ".json"), "long", 5).r)
      .reduce(game.addR, 0);
    assert.equal(state.days[2].rounds.reduce((sum, r) => game.addR(sum, r.long5R), 0), baseline);
    const text = await page.$eval("#benchmark", el => el.textContent);
    assert.equal(Number.parseFloat(text.split("gett ")[1]), baseline);
    assert.match(text, /mer/);
    // Samma resultat före uppgraderingen ska få jämförelsen vid nästa läsning.
    await page.evaluate(() => {
      const old = JSON.parse(localStorage.getItem("chartle-v4"));
      old.v = 3;
      old.streak = old.stats.positiveDays = 0;
      old.days[2].rounds.forEach(r => delete r.long5R);
      localStorage.setItem("chartle", JSON.stringify(old));
      localStorage.removeItem("chartle-v4");
    });
    await page.reload();
    await page.waitForFunction(expected => document.getElementById("benchmark").textContent === expected, {}, text);
    assert.equal((await savedState(page)).streak, 1);
    assert.ok((await savedState(page)).days[2].rounds.every(r => Number.isFinite(r.long5R)));
  } finally { await context.close(); }
}

async function loadingAndPractice(browser) {
  const context = await browser.createBrowserContext();
  try {
    const page = await newPage(context);
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    let held;
    const puzzleRequest = new Promise(resolve => { held = resolve; });
    page.on("request", req => {
      if (held && new URL(req.url()).pathname.startsWith("/puzzles/")) {
        held(req);
        held = null;
      } else req.continue();
    });
    await page.goto(base, { waitUntil: "domcontentloaded" });
    const pending = await puzzleRequest;
    assert.ok(await page.$eval("#btn-long", b => b.disabled));
    await visible(page, "chart-loading");
    await page.keyboard.press("l");
    await pending.continue();
    await ready(page);
    assert.deepEqual((await savedState(page)).days, {});
    await page.click("#btn-try");
    await page.waitForFunction(() => new URLSearchParams(location.search).has("p"));
    await ready(page);
    const first = page.url();
    const today = game.stockholmDayIndex() * game.ROUNDS;
    assert.ok(!Array.from({ length: game.ROUNDS }, (_, i) => game.puzzleFileIndex(today + i))
      .includes(Number(new URL(first).searchParams.get("p"))));
    await page.click('[data-stop="2"]');
    await play(page, ["long"]);
    assert.match(await page.$eval("#result-exit", el => el.textContent), /dag \d+/i);
    assert.ok(await page.$eval("#chart", chart => !!chart.querySelector("[data-exit]")));
    await page.click("#btn-next");
    await page.waitForFunction(prev => location.href !== prev, {}, first);
    await ready(page);
    assert.notEqual(page.url(), first);
    // SPA-växling mellan övningsdiagram behåller valt stopp.
    assert.equal(await page.$eval(".stop-btn.selected", b => b.dataset.stop), "2");
    assert.deepEqual((await savedState(page)).days, {});
    // Webbläsarens bakåtknapp tar tillbaka till föregående övningsdiagram.
    await page.goBack();
    await page.waitForFunction(prev => location.href === prev, {}, first);
    await ready(page);
    await start(page, "?p=1246");
    await page.click('[data-stop="2"]');
    await play(page, ["long"]);
    assert.match(await page.$eval("#result-exit", el => el.textContent), /poängtak/);
    const marker = await page.$eval("#chart [data-exit]", el => [
      Number(el.dataset.exitIndex),
      Number(el.dataset.exitPrice),
    ]);
    const outcome = game.computeR(require("../docs/puzzles/1246.json"), "long", 2);
    assert.deepEqual(marker, [outcome.exitIndex, outcome.exitPrice]);
    await page.click("#btn-replay");
    await ready(page);
    assert.equal(await page.$eval("#chart", chart => !!chart.querySelector("[data-exit]")), false);
  } finally { await context.close(); }
}

(async () => {
  const browser = await puppeteer.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    await tabs(browser, false);
    await tabs(browser, true);
    await simultaneous(browser);
    await midnight(browser);
    await zeroAndBenchmark(browser);
    await loadingAndPractice(browser);
    assert.deepEqual(errors, []);
    console.log("Fliksynk, dygnsskifte, poäng, jämförelse, laddning och övningsrundor verifierade.");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
