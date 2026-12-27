// Enhetstester och strikta noll-läckage-bevis för docs/indicators.js.
// Körs med: node --test tests/test_indicators.js (ingår även i node --test tests/)
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const indicators = require("../docs/indicators.js");
const game = require("../docs/game.js");

const ROOT = path.resolve(__dirname, "..");

function loadPuzzle(id) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "docs", "puzzles", `${id}.json`), "utf8"));
}

function makePuzzle(outcome, visClose = 100) {
  const flat = (v) => Array(60).fill(v);
  const p = {
    visible: 60,
    o: flat(visClose),
    h: flat(visClose),
    l: flat(visClose),
    c: flat(visClose),
    v: flat(50),
  };
  for (const day of outcome) {
    p.o.push(day.o);
    p.h.push(day.h);
    p.l.push(day.l);
    p.c.push(day.c);
    p.v.push(day.v ?? 50);
  }
  return p;
}

function approx(actual, expected, eps = 1e-9, msg = "") {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${msg ? msg + ": " : ""}förväntade ${expected} ± ${eps}, fick ${actual}`,
  );
}

// --- 1. SMA & EMA ----------------------------------------------------------------
test("sma matchar ChartleGame.sma exakt och lämnar null för (period-1)", () => {
  const series = [10, 12, 11, 15, 14, 18, 20];
  assert.deepStrictEqual(indicators.sma(series, 3), game.sma(series, 3));
  assert.deepStrictEqual(indicators.sma([1, 2], 5), [null, null]);
  assert.deepStrictEqual(indicators.sma([], 3), []);
});

test("ema seedas med SMA och följer k = 2 / (period + 1)", () => {
  const series = [10, 12, 14, 16, 18];
  const out = indicators.ema(series, 3);
  assert.strictEqual(out[0], null);
  assert.strictEqual(out[1], null);
  approx(out[2], 12); // SMA(10,12,14) = 12
  // k = 2/4 = 0.5
  approx(out[3], 16 * 0.5 + 12 * 0.5); // 14
  approx(out[4], 18 * 0.5 + 14 * 0.5); // 16
});

// --- 2. ATR & ADR ----------------------------------------------------------------
test("atr inkluderar gap-rörelser i True Range och använder Wilders utjämning", () => {
  // Bar 0: H=102 L=98 C=100 -> TR=4
  // Bar 1: gap upp, H=112 L=108 C=110 -> TR = max(4, |112-100|, |108-100|) = 12
  // Bar 2: H=111 L=107 C=109 -> TR = max(4, |111-110|, |107-110|) = 4
  // Period 2:
  //   index 0: null
  //   index 1: (4 + 12) / 2 = 8
  //   index 2: (8 * 1 + 4) / 2 = 6
  const h = [102, 112, 111];
  const l = [98, 108, 107];
  const c = [100, 110, 109];
  const out = indicators.atr(h, l, c, 2);
  assert.strictEqual(out[0], null);
  approx(out[1], 8);
  approx(out[2], 6);
});

test("adr räknar genomsnittlig dagsrange ((h / l) - 1) * 100", () => {
  const h = [105, 110, 102];
  const l = [100, 100, 100];
  // dagsrange: 5%, 10%, 2% -> ADR(2): [null, 7.5, 6.0]
  const out = indicators.adr(h, l, 2);
  assert.strictEqual(out[0], null);
  approx(out[1], 7.5);
  approx(out[2], 6.0);
});

// --- 3. Bollinger Bands ----------------------------------------------------------
test("bollinger ger mid = SMA och exakt 2σ-band", () => {
  const flat = [100, 100, 100, 100];
  const bf = indicators.bollinger(flat, 3, 2);
  assert.strictEqual(bf.mid[1], null);
  approx(bf.mid[2], 100);
  approx(bf.upper[2], 100);
  approx(bf.lower[2], 100);

  // [10, 20, 30] -> mean=20, var=((100+0+100)/3)=200/3, sd=sqrt(200/3)
  const b = indicators.bollinger([10, 20, 30], 3, 2);
  const sd = Math.sqrt(200 / 3);
  approx(b.mid[2], 20);
  approx(b.upper[2], 20 + 2 * sd);
  approx(b.lower[2], 20 - 2 * sd);
});

// --- 4. Kausala Swing Pivots -----------------------------------------------------
test("swingPivots kräver full högerbekräftelse och hanterar platåer utan dubbletter", () => {
  // Platåtopp på index 3 och 4 (värde 20), följt av 3 lägre candles (index 5,6,7).
  const h = [10, 12, 15, 20, 20, 16, 14, 12];
  const l = [8, 9, 11, 14, 15, 12, 10, 9];
  const pivots = indicators.swingPivots(h, l, 3, 3);
  assert.deepStrictEqual(pivots.highs, [{ index: 4, price: 20 }]);

  // Om vi bara har 7 candles (index 0..6) kan index 4 inte bekräftas med right=3 (4+3 = 7 !< 7).
  const unconfirmed = indicators.swingPivots(h.slice(0, 7), l.slice(0, 7), 3, 3);
  assert.deepStrictEqual(unconfirmed.highs, []);
});

test("swingPivots hittar både swing-toppar och swing-bottnar", () => {
  const h = [10, 12, 14, 18, 15, 13, 11, 12, 14, 16];
  const l = [9, 10, 12, 14, 12, 9, 6, 8, 10, 12];
  const pivots = indicators.swingPivots(h, l, 2, 2);
  assert.deepStrictEqual(pivots.highs, [{ index: 3, price: 18 }]);
  assert.deepStrictEqual(pivots.lows, [{ index: 6, price: 6 }]);
});

// --- 5. Wilder's RSI -------------------------------------------------------------
test("rsi hanterar helt platt, monotont stigande och monotont fallande serier", () => {
  const flat = indicators.rsi(Array(20).fill(100), 14);
  assert.strictEqual(flat[13], null);
  approx(flat[14], 50);
  approx(flat[19], 50);

  const up = indicators.rsi(Array.from({ length: 20 }, (_, i) => 100 + i), 14);
  approx(up[14], 100);
  approx(up[19], 100);

  const down = indicators.rsi(Array.from({ length: 20 }, (_, i) => 100 - i), 14);
  approx(down[14], 0);
  approx(down[19], 0);
});

test("rsi följer Wilders formel exakt på blandad serie", () => {
  // Period 2: deltas = [+2, -1, +3]
  // i=2: avgGain = 2/2 = 1, avgLoss = 1/2 = 0.5 -> RS = 2 -> RSI = 100 - 100/3 = 66.6667
  // i=3: avgGain = (1*1 + 3)/2 = 2, avgLoss = (0.5*1 + 0)/2 = 0.25 -> RS = 8 -> RSI = 100 - 100/9 = 88.8889
  const out = indicators.rsi([10, 12, 11, 14], 2);
  assert.strictEqual(out[0], null);
  assert.strictEqual(out[1], null);
  approx(out[2], 100 - 100 / 3);
  approx(out[3], 100 - 100 / 9);
});

// --- 6. STRIKTA NOLL-LÄCKAGE-BEVIS (Riktiga pussel!) -----------------------------
test("NOLL FRAMTIDSLÄCKAGE: alla indikatorer på slice(0, n) är helt oberoende av utfallsdagarna", () => {
  for (const id of [0, 42, 1246]) {
    const orig = loadPuzzle(id);
    const n = orig.visible; // 60

    // Skapa en extremt muterad kopia där utfallsdagarna (60..69) kraschar/raketstiger.
    const mutated = structuredClone(orig);
    for (let i = n; i < mutated.o.length; i++) {
      mutated.o[i] = i % 2 === 0 ? 50000 : 0.05;
      mutated.h[i] = 60000;
      mutated.l[i] = 0.01;
      mutated.c[i] = i % 2 === 0 ? 55000 : 0.02;
      mutated.v[i] = 999999;
    }

    // 1. Kausal prefix-invarians: full serie slicead till 0..n === serie beräknad enbart på 0..n
    assert.deepStrictEqual(
      indicators.sma(orig.c, 20).slice(0, n),
      indicators.sma(orig.c.slice(0, n), 20),
      `SMA läckte på pussel ${id}`,
    );
    assert.deepStrictEqual(
      indicators.ema(orig.c, 20).slice(0, n),
      indicators.ema(orig.c.slice(0, n), 20),
      `EMA läckte på pussel ${id}`,
    );
    assert.deepStrictEqual(
      indicators.atr(orig.h, orig.l, orig.c, 14).slice(0, n),
      indicators.atr(orig.h.slice(0, n), orig.l.slice(0, n), orig.c.slice(0, n), 14),
      `ATR läckte på pussel ${id}`,
    );
    assert.deepStrictEqual(
      indicators.adr(orig.h, orig.l, 20).slice(0, n),
      indicators.adr(orig.h.slice(0, n), orig.l.slice(0, n), 20),
      `ADR läckte på pussel ${id}`,
    );
    const bbFull = indicators.bollinger(orig.c, 20, 2);
    const bbVis = indicators.bollinger(orig.c.slice(0, n), 20, 2);
    assert.deepStrictEqual(bbFull.mid.slice(0, n), bbVis.mid, `BB mid läckte på pussel ${id}`);
    assert.deepStrictEqual(bbFull.upper.slice(0, n), bbVis.upper, `BB upper läckte på pussel ${id}`);
    assert.deepStrictEqual(bbFull.lower.slice(0, n), bbVis.lower, `BB lower läckte på pussel ${id}`);
    assert.deepStrictEqual(
      indicators.rsi(orig.c, 14).slice(0, n),
      indicators.rsi(orig.c.slice(0, n), 14),
      `RSI läckte på pussel ${id}`,
    );

    // 2. Swing-pivots: aldrig index > n - 1 - right, och bekräftade pivots ändras aldrig av framtiden!
    const right = 3;
    const pivotsVis = indicators.swingPivots(orig.h.slice(0, n), orig.l.slice(0, n), 3, right);
    const pivotsMutFull = indicators.swingPivots(mutated.h, mutated.l, 3, right);
    for (const p of [...pivotsVis.highs, ...pivotsVis.lows]) {
      assert.ok(p.index <= n - 1 - right, `Pivot ${p.index} överskred kausal gräns på pussel ${id}`);
    }
    assert.deepStrictEqual(
      pivotsVis.highs,
      pivotsMutFull.highs.filter((p) => p.index <= n - 1 - right),
      `Swing highs ändrades av framtida candles på pussel ${id}`,
    );
    assert.deepStrictEqual(
      pivotsVis.lows,
      pivotsMutFull.lows.filter((p) => p.index <= n - 1 - right),
      `Swing lows ändrades av framtida candles på pussel ${id}`,
    );

    // 3. volatilityContext på hela pusselobjektet får aldrig påverkas av utfallsdagarna!
    for (const stop of [2, 5, 8]) {
      assert.deepStrictEqual(
        indicators.volatilityContext(orig, stop),
        indicators.volatilityContext(mutated, stop),
        `volatilityContext(${stop}%) läckte framtid på pussel ${id}`,
      );
    }
  }
});

// --- 7. Volatility Context på riktiga pussel -------------------------------------
test("volatilityContext skiljer lågvolatila tråkbolag från högvolatila aktier", () => {
  const kmb = loadPuzzle(42);   // lugnt blue chip (ATR ~1.25%)
  const gme = loadPuzzle(1246); // extrem volatilitet (ATR > 30%)

  const kmbCtx2 = indicators.volatilityContext(kmb, 2);
  assert.ok(kmbCtx2.atr14Pct > 0.5 && kmbCtx2.atr14Pct < 2.5);
  assert.ok(kmbCtx2.adr20Pct > 0.5 && kmbCtx2.adr20Pct < 3.0);
  approx(kmbCtx2.stopToAtr, 2 / kmbCtx2.atr14Pct);
  approx(kmbCtx2.stopToAdr, 2 / kmbCtx2.adr20Pct);
  assert.strictEqual(kmbCtx2.tightWarning, false);

  const gmeCtx5 = indicators.volatilityContext(gme, 5);
  assert.ok(gmeCtx5.atr14Pct > 15);
  assert.ok(gmeCtx5.stopToAtr < 0.4);
  assert.strictEqual(gmeCtx5.tightWarning, true);
});

// --- 8. Trade Excursion (MFE / MAE / dailyR) -------------------------------------
test("tradeExcursion beräknar MFE, MAE och dag-för-dag R för long till stängning", () => {
  const p = makePuzzle([
    { o: 100, h: 104, l: 97, c: 102 },  // dag 1: +0.4R, MAE -3% (-0.6R)
    { o: 102, h: 115, l: 101, c: 112 }, // dag 2: +2.4R, MFE +15% (+3.0R)
    { o: 112, h: 113, l: 106, c: 108 }, // dag 3 (close): +1.6R
  ]);
  const outcome = game.computeR(p, "long", 5);
  const exc = indicators.tradeExcursion(p, "long", 5, outcome);

  assert.strictEqual(exc.exitIndex, 62);
  approx(exc.mfePct, 15);
  approx(exc.mfeR, 3.0);
  assert.strictEqual(exc.mfeIndex, 61);
  approx(exc.mfePrice, 115);

  approx(exc.maePct, -3);
  approx(exc.maeR, -0.6);
  assert.strictEqual(exc.maeIndex, 60);
  approx(exc.maePrice, 97);

  assert.strictEqual(exc.dailyR.length, 3);
  approx(exc.dailyR[0], 0.4);
  approx(exc.dailyR[1], 2.4);
  approx(exc.dailyR[2], 1.6);
  assert.strictEqual(exc.dailyR[2], outcome.r);
});

test("tradeExcursion hanterar short-affär med inverterad riktning", () => {
  const p = makePuzzle([
    { o: 100, h: 103, l: 98, c: 99 },  // dag 1: +0.2R, MAE -3% (h=103)
    { o: 99, h: 100, l: 85, c: 90 },   // dag 2: +2.0R, MFE +15% (l=85)
  ]);
  const outcome = game.computeR(p, "short", 5);
  const exc = indicators.tradeExcursion(p, "short", 5, outcome);

  approx(exc.mfePct, 15);
  approx(exc.mfeR, 3.0);
  assert.strictEqual(exc.mfeIndex, 61);
  approx(exc.mfePrice, 85);

  approx(exc.maePct, -3);
  approx(exc.maeR, -0.6);
  assert.strictEqual(exc.maeIndex, 60);
  approx(exc.maePrice, 103);
  assert.deepStrictEqual(exc.dailyR.map((v) => Math.round(v * 100) / 100), [0.2, 2]);
});

test("tradeExcursion fryser dailyR vid stop-out och klampar stoppdagens MFE/MAE", () => {
  const p = makePuzzle([
    { o: 100, h: 106, l: 99, c: 105 }, // dag 1: +1.0R, MFE +6%
    { o: 104, h: 112, l: 90, c: 92 },  // dag 2: stoppad på 95 (-1.0R)! Intraday h=112 får inte räknas som MFE!
    { o: 92, h: 140, l: 91, c: 135 },  // dag 3: efter stopp — får inte påverka MFE eller dailyR!
  ]);
  const outcome = game.computeR(p, "long", 5);
  const exc = indicators.tradeExcursion(p, "long", 5, outcome);

  assert.strictEqual(exc.exitIndex, 61);
  approx(exc.mfePct, 6);        // från dag 1, inte dag 2:s 112 eller dag 3:s 140
  assert.strictEqual(exc.mfeIndex, 60);
  approx(exc.maePct, -5);       // stoppnivå 95, inte low 90
  approx(exc.maeR, -1.0);
  assert.strictEqual(exc.maeIndex, 61);
  assert.deepStrictEqual(exc.dailyR, [1, -1, -1]);
});

test("tradeExcursion vid direkt gap förbi stoppen dag 1 ger mfeIndex = null och korrekt gap-MAE", () => {
  const p = makePuzzle([
    { o: 90, h: 94, l: 88, c: 93 }, // gapar direkt till 90 (-2.0R)
    { o: 93, h: 110, l: 92, c: 108 },
  ]);
  const outcome = game.computeR(p, "long", 5);
  const exc = indicators.tradeExcursion(p, "long", 5, outcome);

  assert.strictEqual(exc.mfeR, 0);
  assert.strictEqual(exc.mfeIndex, null);
  approx(exc.maePct, -10);
  approx(exc.maeR, -2.0);
  assert.strictEqual(exc.maeIndex, 60);
  assert.deepStrictEqual(exc.dailyR, [-2, -2]);
});

test("tradeExcursion för Avstå och för GME-squeeze (#1246) respekterar ±10R-taket", () => {
  const gme = loadPuzzle(1246);
  const passExc = indicators.tradeExcursion(gme, "pass", 5, game.computeR(gme, "pass", 5));
  assert.strictEqual(passExc.exitIndex, null);
  assert.strictEqual(passExc.mfeIndex, null);
  assert.strictEqual(passExc.maeIndex, null);
  assert.deepStrictEqual(passExc.dailyR, Array(10).fill(0));

  const long2 = game.computeR(gme, "long", 2);
  const gmeExc = indicators.tradeExcursion(gme, "long", 2, long2);
  assert.strictEqual(gmeExc.mfeR, 10);
  assert.ok(gmeExc.mfePct > 400);
  assert.strictEqual(gmeExc.dailyR.length, 10);
  assert.strictEqual(gmeExc.dailyR[9], 10);

  // Utan explicit outcome ska fallback ge identiskt resultat.
  assert.deepStrictEqual(indicators.tradeExcursion(gme, "long", 2), gmeExc);
});

// --- 9. Strikt CSP-hygien och SVG-kontrakt i docs/chart.js ----------------------
test("docs/chart.js använder aldrig inline style-attribut eller .style-egenskaper", () => {
  const src = fs.readFileSync(path.join(ROOT, "docs", "chart.js"), "utf8");
  assert.doesNotMatch(src, /\.style\./, "chart.js får inte sätta element.style.* (bryter CSP)");
  assert.doesNotMatch(src, /["']style["']\s*:/, "chart.js får inte sätta style-attribut (bryter CSP)");
  assert.doesNotMatch(src, /setAttribute\(\s*["']style["']/, "chart.js får inte anropa setAttribute('style', ...)");
});

function createMockDom() {
  class ClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    sync() {
      const val = [...this.set].join(" ");
      if (val) this.el.attrs.set("class", val);
      else this.el.attrs.delete("class");
    }
    add(...cs) { cs.forEach((c) => this.set.add(c)); this.sync(); }
    remove(...cs) { cs.forEach((c) => this.set.delete(c)); this.sync(); }
    contains(c) { return this.set.has(c); }
  }
  class MockEl {
    constructor(tag) {
      this.tag = tag;
      this.attrs = new Map();
      this.children = [];
      this.textContent = "";
      this.listeners = new Map();
      this.classList = new ClassList(this);
      this.clientWidth = 780;
      this.clientHeight = 420;
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
      if (k === "class") {
        this.classList.set = new Set(String(v).split(/\s+/).filter(Boolean));
      }
    }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    appendChild(c) { this.children.push(c); return c; }
    append(...cs) { cs.forEach((c) => this.children.push(c)); }
    replaceChildren(...cs) { this.children = [...cs]; }
    addEventListener(t, fn) {
      if (!this.listeners.has(t)) this.listeners.set(t, []);
      this.listeners.get(t).push(fn);
    }
    removeEventListener(t, fn) {
      this.listeners.set(t, (this.listeners.get(t) || []).filter((x) => x !== fn));
    }
    dispatch(t, ev) { for (const fn of (this.listeners.get(t) || [])) fn(ev); }
    contains(node) { return node === this || this.children.some((c) => c.contains(node)); }
    getBoundingClientRect() {
      return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const c of this.children) c.findAll(pred, out);
      return out;
    }
  }
  const doc = {
    body: { classList: new ClassList(new MockEl("body")) },
    createElementNS: (_ns, tag) => new MockEl(tag),
    listeners: new Map(),
    addEventListener(t, fn) {
      if (!this.listeners.has(t)) this.listeners.set(t, []);
      this.listeners.get(t).push(fn);
    },
    removeEventListener(t, fn) {
      this.listeners.set(t, (this.listeners.get(t) || []).filter((x) => x !== fn));
    },
    dispatch(t, ev) { for (const fn of (this.listeners.get(t) || [])) fn(ev); },
  };
  const win = {
    listeners: new Map(),
    addEventListener(t, fn) {
      if (!this.listeners.has(t)) this.listeners.set(t, []);
      this.listeners.get(t).push(fn);
    },
    removeEventListener(t, fn) {
      this.listeners.set(t, (this.listeners.get(t) || []).filter((x) => x !== fn));
    },
    dispatch(t, ev) { for (const fn of (this.listeners.get(t) || [])) fn(ev); },
    matchMedia: () => ({ matches: false }),
  };
  return { MockEl, doc, win };
}

test("chart.js renderar högeraxel, indikatorer, fri-Y-hårkors, mätlinjal, utfall och sparkline", () => {
  const { MockEl, doc, win } = createMockDom();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevInd = globalThis.ChartleIndicators;
  const prevGame = globalThis.ChartleGame;
  globalThis.document = doc;
  globalThis.window = win;
  globalThis.ChartleIndicators = indicators;
  globalThis.ChartleGame = game;

  try {
    const chart = require("../docs/chart.js");
    const p0 = loadPuzzle(0);
    const p42 = loadPuzzle(42);
    const p1246 = loadPuzzle(1246);
    const container = new MockEl("div");
    const hoverEvents = [];

    // Standard-rendering: exakt 2 [data-ma], 60 candles, 100-piller, noll inline-stilar
    chart.render(container, {
      puzzle: p0, n: 60, stopPct: 5, previewStop: 5,
      onHoverChoice: (s) => hoverEvents.push(s),
    });
    let svg = container.children[0];
    assert.strictEqual(svg.findAll((e) => e.getAttribute("data-candle") !== null).length, 60);
    assert.strictEqual(svg.findAll((e) => e.getAttribute("data-ma") !== null).length, 2);
    assert.strictEqual(svg.findAll((e) => e.getAttribute("data-entry-pill") === "true").length, 1);
    assert.strictEqual(svg.findAll((e) => e.getAttribute("style") !== null).length, 0);

    // Fri-Y-hårkors + utfallszon-hover + mätlinjal + Escape
    svg.clientWidth = 780;
    svg.clientHeight = 420;
    svg.dispatch("pointermove", { clientX: 350, clientY: 110 });
    const cross = svg.findAll((e) => e.getAttribute("data-crosshair") === "true")[0];
    const readout = svg.findAll((e) => e.getAttribute("data-crosshair-readout") === "true")[0];
    assert.strictEqual(cross.classList.contains("hidden"), false);
    assert.ok(readout.textContent.includes("C ") && readout.textContent.includes("V "));
    assert.ok(!/\+\d+d/.test(readout.textContent));

    svg.dispatch("pointermove", { clientX: 690, clientY: 30 });
    assert.strictEqual(cross.classList.contains("hidden"), true);
    assert.strictEqual(svg.findAll((e) => e.getAttribute("data-risk-zone") === "long").length, 1);
    svg.dispatch("pointermove", { clientX: 690, clientY: 200 });
    assert.strictEqual(svg.findAll((e) => e.getAttribute("data-risk-zone") === "short").length, 1);
    svg.dispatch("pointerleave", {});
    assert.deepStrictEqual(hoverEvents, ["long", "short", null]);

    svg.dispatch("pointerdown", { pointerType: "mouse", button: 0, clientX: 180, clientY: 200 });
    svg.dispatch("pointermove", { pointerType: "mouse", clientX: 480, clientY: 100 });
    win.dispatch("pointerup", {});
    const ruler = svg.findAll((e) => e.getAttribute("data-ruler") === "true")[0];
    assert.strictEqual(ruler.classList.contains("hidden"), false);
    doc.dispatch("keydown", { key: "Escape" });
    assert.strictEqual(ruler.classList.contains("hidden"), true);

    // Mobil 358px visar Vol20; GME #1246 de-överlappar etiketter
    const mob = new MockEl("div");
    mob.clientWidth = 358;
    mob.clientHeight = 340;
    chart.render(mob, { puzzle: p0, n: 60, stopPct: 5, previewStop: 5 });
    const mobLegend = mob.children[0].findAll((e) => e.getAttribute("class") === "legend-label").map((e) => e.textContent);
    assert.ok(mobLegend.includes("Vol20"));

    chart.render(mob, { puzzle: p1246, n: 60, stopPct: 2, previewStop: 2, highlightSide: "long" });
    const prevG = mob.children[0].findAll((e) => e.getAttribute("data-layer") === "preview")[0];
    const pYs = prevG.findAll((e) => e.tag === "text").map((t) => parseFloat(t.getAttribute("y"))).sort((a, b) => a - b);
    for (let i = 1; i < pYs.length; i++) {
      assert.ok(pYs[i] - pYs[i - 1] >= 12.9, `Överlappande etiketter på GME: ${pYs}`);
    }

    // Alla 4 tema x färgblind + valfria indikatorer (BB, S/R, RSI)
    for (const theme of ["dark", "light"]) {
      for (const colorblind of [false, true]) {
        chart.render(container, {
          puzzle: p0, n: 60, stopPct: 5, previewStop: 5, theme, colorblind,
          indicators: { bb: true, sr: true, rsi: true },
        });
        svg = container.children[0];
        assert.strictEqual(svg.getAttribute("data-theme"), theme);
        assert.strictEqual(svg.findAll((e) => e.getAttribute("data-ma") !== null).length, 2);
        assert.strictEqual(svg.findAll((e) => e.getAttribute("data-indicator") === "bb").length, 1);
        assert.strictEqual(svg.findAll((e) => e.getAttribute("data-indicator") === "sr").length, 1);
        assert.strictEqual(svg.findAll((e) => e.getAttribute("data-indicator") === "rsi").length, 1);
      }
    }

    // Utspelning med gap-stopp, post-exit nedtoning, MFE och idempotent skip()
    const gapPuzzle = structuredClone(p42);
    gapPuzzle.o[62] = 92; gapPuzzle.h[62] = 93; gapPuzzle.l[62] = 90; gapPuzzle.c[62] = 91;
    const gapOut = game.computeR(gapPuzzle, "long", 5);
    let doneCount = 0;
    const ctrl = chart.playOutcome({
      container, puzzle: gapPuzzle, choice: "long", stopPct: 5, outcome: gapOut,
      renderOpts: { theme: "dark" },
      onComplete: () => { doneCount += 1; },
    });
    ctrl.skip();
    ctrl.skip();
    assert.strictEqual(doneCount, 1);
    svg = container.children[0];
    assert.strictEqual(svg.findAll((e) => e.getAttribute("data-candle") !== null).length, 70);
    assert.strictEqual(svg.findAll((e) => e.getAttribute("data-pnl-ribbon") === "true").length, 1);
    assert.strictEqual(svg.findAll((e) => e.getAttribute("data-gap-connector") === "true").length, 1);
    assert.strictEqual(svg.findAll((e) => e.getAttribute("data-post-exit") === "true").length, 7);
    assert.strictEqual(svg.findAll((e) => e.getAttribute("data-mfe-marker") === "true").length, 1);

    // Sparkline med både boolean och options-objekt
    const sp = new MockEl("div");
    const pts = [
      { day: 1, dayR: 2, cumR: 2 },
      { day: 2, dayR: -3.5, cumR: -1.5 },
      { day: 3, dayR: 4, cumR: 2.5 },
      { day: 4, dayR: -0.5, cumR: 2 },
    ];
    chart.renderSparkline(sp, pts, true);
    assert.ok(sp.children[0].findAll((e) => e.getAttribute("data-sparkline-readout") === "true")[0].textContent.includes("Perioden:"));
    chart.renderSparkline(sp, pts, { colorblind: false, theme: "light" });
    assert.strictEqual(sp.children[0].findAll((e) => e.getAttribute("data-sparkline-peak") === "true").length, 1);
    assert.strictEqual(sp.children[0].findAll((e) => e.getAttribute("data-sparkline-trough") === "true").length, 1);

    chart.destroy(container);
    chart.destroy(mob);
    assert.strictEqual((doc.listeners.get("keydown") || []).length, 0);
    assert.strictEqual((win.listeners.get("pointerup") || []).length, 0);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.ChartleIndicators = prevInd;
    globalThis.ChartleGame = prevGame;
  }
});
