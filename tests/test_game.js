// Tester för spellogiken i docs/game.js.  Körs med:  node --test tests/
const test = require("node:test");
const assert = require("node:assert");

const game = require("../docs/game.js");
const { ROUNDS, TOTAL_PUZZLES, DAYS_OF_CONTENT } = game;

// Bygger ett pussel med 60 synliga candles på entry 100 och angivna utfallsdagar.
function makePuzzle(outcome) {
  const flat = (v) => Array(60).fill(v);
  const p = { visible: 60, o: flat(100), h: flat(100), l: flat(100), c: flat(100) };
  for (const day of outcome) {
    p.o.push(day.o); p.h.push(day.h); p.l.push(day.l); p.c.push(day.c);
  }
  return p;
}

// --- 1. Dygnsgränsen -----------------------------------------------------------
// Dessa värden är absoluta: de gäller oavsett vilken tidszon maskinen står i.
// Kör därför hela sviten under flera TZ (se tests/run.sh) — det är körningen
// under t.ex. TZ=Pacific/Auckland som faktiskt bevisar att lokal tid ignoreras.
test("dygnsgränsen följer svensk tid, inte maskinens", () => {
  // 22:30Z den 22 juli = 00:30 den 23 juli i Stockholm (sommartid, UTC+2).
  assert.strictEqual(game.stockholmDayIndex(new Date("2026-07-22T22:30:00Z")), 18);
  // 12:00Z samma dygn är fortfarande den 22 juli i Stockholm.
  assert.strictEqual(game.stockholmDayIndex(new Date("2026-07-22T12:00:00Z")), 17);
  // 23:00Z den 22 juli är redan den 23:e i Auckland — men inte hos oss.
  assert.strictEqual(game.stockholmDayIndex(new Date("2026-07-22T21:00:00Z")), 17);
});

test("vintertid: gränsen flyttar till 23:00Z", () => {
  // 2026-01-15 är normaltid i Sverige (UTC+1).
  const before = game.stockholmDayIndex(new Date("2026-01-15T22:59:59Z"));
  const after = game.stockholmDayIndex(new Date("2026-01-15T23:00:01Z"));
  assert.strictEqual(after - before, 1);
});

test("dagindex ökar med precis 1 över svensk midnatt", () => {
  // 2026-07-22 är sommartid i Sverige (UTC+2), så midnatt = 21:59:59Z / 22:00:01Z.
  const before = game.stockholmDayIndex(new Date("2026-07-22T21:59:59Z"));
  const after = game.stockholmDayIndex(new Date("2026-07-22T22:00:01Z"));
  assert.strictEqual(after - before, 1);
});

test("epokdagen är dagindex 0 och Chartle #1", () => {
  assert.strictEqual(game.stockholmDayIndex(new Date("2026-07-05T10:00:00Z")), 0);
});

test("msUntilStockholmMidnight stämmer vid normaltid, sommartid och 23h/25h-omställning", () => {
  // Normal sommartidsdag (UTC+2): 21:00:00Z = 23:00:00 i Stockholm → 1h kvar.
  assert.strictEqual(
    game.msUntilStockholmMidnight(new Date("2026-07-22T21:00:00.000Z")),
    3600_000,
  );
  // Vårdagjämningens sommartidsomställning 2026-03-29 (23h-dygn):
  // 00:00:00Z = 01:00:00 CET; midnatt inträffar 22:00:00Z (22h senare, inte 23h).
  assert.strictEqual(
    game.msUntilStockholmMidnight(new Date("2026-03-29T00:00:00.000Z")),
    22 * 3600_000,
  );
  // Höstens omställning 2026-10-25 (25h-dygn):
  // 2026-10-24T23:00:00Z = 01:00:00 CEST; midnatt inträffar 2026-10-25T23:00:00Z (24h senare).
  assert.strictEqual(
    game.msUntilStockholmMidnight(new Date("2026-10-24T23:00:00.000Z")),
    24 * 3600_000,
  );
});

test("practicePool hoppar över dagens och kommande 30 dagars pussel", () => {
  const pool = game.practicePool(10, 500, 30);
  const set = new Set(pool);
  // Dagens (dag 10) och kommande 30 dagar (dag 11..40) får inte finnas i poolen.
  for (let d = 10; d <= 40; d++) {
    for (let r = 0; r < ROUNDS; r++) {
      assert.strictEqual(set.has(game.puzzleFileIndex(d * ROUNDS + r)), false, `dag ${d} runda ${r}`);
    }
  }
  assert.strictEqual(set.has(500), false);
  // Gårdagens pussel (dag 9) är tillåtet.
  assert.strictEqual(set.has(game.puzzleFileIndex(9 * ROUNDS)), true);
});

// --- 2. Pusselordningen --------------------------------------------------------
test("ett år täcker varje pussel exakt en gång, utan hopp eller dubletter", () => {
  const seen = [];
  for (let d = 0; d < DAYS_OF_CONTENT; d++) {
    for (let r = 0; r < ROUNDS; r++) seen.push(game.puzzleFileIndex(d * ROUNDS + r));
  }
  assert.strictEqual(seen.length, TOTAL_PUZZLES);
  assert.strictEqual(new Set(seen).size, TOTAL_PUZZLES);
});

test("dag 365 börjar om från pussel 0 (dokumenterad årsvarvning)", () => {
  const day365 = [0, 1, 2, 3, 4].map((r) => game.puzzleFileIndex(DAYS_OF_CONTENT * ROUNDS + r));
  assert.deepStrictEqual(day365, [0, 1, 2, 3, 4]);
});

test("skräpindex ger alltid ett giltigt pussel, aldrig NaN", () => {
  for (const raw of [NaN, Infinity, -Infinity, undefined, -5, -1, 99999, 1.7]) {
    const idx = game.puzzleFileIndex(raw);
    assert.ok(Number.isInteger(idx) && idx >= 0 && idx < TOTAL_PUZZLES,
      `puzzleFileIndex(${raw}) gav ${idx}`);
  }
});

test("pussel-URL:en är versionsstämplad och stödjer flera årsserier", () => {
  // Caddy cachar /puzzles/* som immutable och service workern cache-first.
  assert.match(String(game.PUZZLE_VERSION), /^\d+$/);
  assert.strictEqual(game.puzzleUrl(0), `puzzles/0.json?v=${game.PUZZLE_VERSION}`);
  assert.strictEqual(game.puzzleUrl(TOTAL_PUZZLES), `puzzles/0.json?v=${game.PUZZLE_VERSION}`);
  assert.strictEqual(game.puzzleUrl(NaN), `puzzles/0.json?v=${game.PUZZLE_VERSION}`);

  // Två årsserier: år 1 ligger i puzzles/ (0..1824) och år 2 i puzzles-v2/ (0..1824)
  // utan att gamla pusselindex ändras.
  const twoYears = [
    { dir: "puzzles", count: 1825, version: 1 },
    { dir: "puzzles-v2", count: 1825, version: 2 },
  ];
  assert.strictEqual(game.puzzleUrl(0, twoYears), "puzzles/0.json?v=1");
  assert.strictEqual(game.puzzleUrl(1824, twoYears), "puzzles/1824.json?v=1");
  assert.strictEqual(game.puzzleUrl(1825, twoYears), "puzzles-v2/0.json?v=2");
  assert.strictEqual(game.puzzleUrl(3649, twoYears), "puzzles-v2/1824.json?v=2");
  assert.strictEqual(game.puzzleUrl(3650, twoYears), "puzzles/0.json?v=1");
});

test("priceBounds håller alltid stoppnivån synlig i diagrammet", () => {
  const flat = makePuzzle([{ o: 100, h: 101, l: 99, c: 100 }]);
  // Förhandsvisning av 8 % stopp på en lugn chart (99–101) ska expandera Y-axeln.
  const preview = game.priceBounds(flat, 60, { previewStop: 8 });
  assert.ok(preview.min < 92, `min ${preview.min} ska ligga under 92`);
  assert.ok(preview.max > 108, `max ${preview.max} ska ligga över 108`);
  // Efter beslut inkluderas den valda sidans stopp.
  const longBounds = game.priceBounds(flat, 61, { choice: "long", stopPct: 8 });
  assert.ok(longBounds.min < 92);
  const shortBounds = game.priceBounds(flat, 61, { choice: "short", stopPct: 8 });
  assert.ok(shortBounds.max > 108);
});

test("pusselkontraktet validerar alla serier och candles", () => {
  const valid = makePuzzle([{ o: 101, h: 103, l: 99, c: 102 }]);
  valid.v = Array(valid.o.length).fill(10);
  valid.meta = "e30=";
  assert.strictEqual(game.validatePuzzle(valid), valid);

  for (const mutate of [
    (p) => { p.h.pop(); },
    (p) => { p.v[0] = -1; },
    (p) => { p.l[0] = 101; },
    (p) => { p.c[0] = NaN; },
    (p) => { p.meta = ""; },
  ]) {
    const broken = structuredClone(valid);
    mutate(broken);
    assert.throws(() => game.validatePuzzle(broken));
  }
});

// --- 3. Rättning: gap, exakta träffar och exit -----------------------------------
test("gap förbi stoppen fylls på open — sämre än -1R", () => {
  // Stop 5 % → stopnivå 95. Dagen öppnar på 90, alltså (90-100)/5 = -2R.
  const p = makePuzzle([{ o: 90, h: 92, l: 88, c: 91 }]);
  const res = game.computeR(p, "long", 5);
  assert.strictEqual(res.r, -2);
  assert.strictEqual(res.stopped, true);
});

test("gap uppåt för short fylls på open", () => {
  const p = makePuzzle([{ o: 110, h: 112, l: 109, c: 111 }]);
  const res = game.computeR(p, "short", 5);
  assert.strictEqual(res.r, -2);
  assert.strictEqual(res.stopped, true);
});

test("stop träffad intraday ger exakt -1R", () => {
  const p = makePuzzle([{ o: 99, h: 99, l: 95, c: 97 }]);
  const res = game.computeR(p, "long", 5);
  assert.strictEqual(res.r, -1);
  assert.strictEqual(res.stopped, true);
});

test("ingen stop träffad → exit på sista utfallsdagens close", () => {
  const p = makePuzzle([
    { o: 101, h: 103, l: 100, c: 102 },
    { o: 102, h: 108, l: 101, c: 107 },
  ]);
  const res = game.computeR(p, "long", 5);
  assert.strictEqual(res.r, (107 - 100) / 5);
  assert.strictEqual(res.stopped, false);
});

test("R kapas vid +10R — en squeeze får inte äga totallistan", () => {
  // 2 %-stop, close på 549 = +449 %: okappat (549-100)/2 = +224.5R.
  const p = makePuzzle([{ o: 500, h: 560, l: 480, c: 549 }]);
  const res = game.computeR(p, "long", 2);
  assert.strictEqual(res.r, game.MAX_R);
  assert.strictEqual(res.stopped, false);
});

test("capen är symmetrisk — gap ned kapas vid -10R", () => {
  // Utan cap: (40-100)/2 = -30R. Att bara kapa uppsidan hade gjort spelet
  // brutalt negativt, eftersom gap förbi stoppen är vanligare än squeezes.
  const p = makePuzzle([{ o: 40, h: 45, l: 38, c: 42 }]);
  const res = game.computeR(p, "long", 2);
  assert.strictEqual(res.r, -game.MAX_R);
  assert.strictEqual(res.stopped, true);
});

test("capen rör inte vanliga utfall", () => {
  // Normalspelet ska vara oförändrat: bara 3.1 % av alla kombinationer i
  // pusseldatan ligger över +10R.
  const p = makePuzzle([{ o: 101, h: 112, l: 100, c: 110 }]);
  assert.strictEqual(game.computeR(p, "long", 5).r, 2);
  assert.strictEqual(game.computeR(p, "short", 5).r, -1);
});

test("avstå ger alltid 0R", () => {
  const p = makePuzzle([{ o: 50, h: 50, l: 50, c: 50 }]);
  assert.deepStrictEqual(game.computeR(p, "pass", 5), { r: 0, stopped: false });
});

test("ogiltigt val och stop avvisas innan poäng räknas", () => {
  const p = makePuzzle([{ o: 100, h: 101, l: 99, c: 100 }]);
  assert.throws(() => game.computeR(p, "buy", 5), /Ogiltigt val/);
  for (const stop of [0, -1, NaN, Infinity]) {
    assert.throws(() => game.computeR(p, "long", stop), /Ogiltig stop-nivå/);
  }
});

// --- 4. Statistik ------------------------------------------------------------------
// Bygger en avslutad dag av R-värden. Val väljs efter tecknet så att
// riktningsstatistiken går att kontrollera.
function makeDay(values) {
  return values.map((r) => ({ choice: r === 0 ? "pass" : r > 0 ? "long" : "short", r }));
}

test("recordDay summerar dagar, bästa dag och maxstreak", () => {
  const stats = game.emptyStats();
  game.recordDay(stats, makeDay([1, 2, 0]), 1);      // total +3
  game.recordDay(stats, makeDay([-1, -2, 0]), 0);    // total -3
  game.recordDay(stats, makeDay([4, 0, 0]), 1);      // total +4

  assert.strictEqual(stats.days, 3);
  assert.strictEqual(stats.positiveDays, 2);
  assert.strictEqual(stats.sumR, 4);
  assert.strictEqual(stats.bestDay, 4);
  assert.strictEqual(stats.maxStreak, 1);
});

test("en dag på exakt 0R räknas som positiv — samma tröskel som streaken", () => {
  const stats = game.emptyStats();
  game.recordDay(stats, makeDay([1, -1]), 1);
  assert.strictEqual(stats.positiveDays, 1);
  assert.strictEqual(stats.bestDay, 0);              // 0, inte null
});

test("Chartle #2 summeras i hundradelar och kan bara avslutas en gång", () => {
  const state = { days: {}, stats: game.emptyStats(), totalR: 7.13, lastPlayedDay: 0, streak: 2 };
  const rounds = makeDay([0.30, 0.35, 0.35, -1, 0]);
  assert.equal(game.recordRound(state, 1, 2, rounds[2]), false);
  rounds.forEach((round, i) => {
    assert.equal(game.recordRound(state, 1, i, round), true);
    assert.equal(game.recordRound(state, 1, i, round), false);
  });
  assert.equal(game.dayR(state.days[2]), 0);
  assert.equal(state.streak, 3);
  assert.equal(state.stats.positiveDays, 1);
  assert.equal(state.stats.days, 1);
  assert.equal(state.totalR, 7.13);
});

test("en felräknad v3-nolldag kan rättas utan att tappa äldre livstidsstatistik", () => {
  const stats = { ...game.emptyStats(), days: 60, positiveDays: 40, maxStreak: 11 };
  const state = { stats, streak: 0, lastPlayedDay: 16, days: {
    16: { rounds: makeDay([1, 1, 1, 1, 1]) },
    17: { rounds: makeDay([0.30, 0.35, 0.35, -1, 0]) },
  } };
  game.repairZeroDays(state);
  assert.equal(state.stats.positiveDays, 41);
  assert.equal(state.streak, 2);
  assert.equal(state.stats.maxStreak, 11);
});

test("facit anger samma handelsdag och pris som användes i poängräkningen", () => {
  const moves = makePuzzle([{ o: 101, h: 103, l: 99, c: 102 }, { o: 90, h: 110, l: 85, c: 108 }]);
  const long = game.computeR(moves, "long", 5);
  const short = game.computeR(moves, "short", 5);
  assert.deepEqual([long.exitIndex, long.exitPrice, long.reason, long.r], [61, 90, "gap", -2]);
  assert.deepEqual([short.exitIndex, short.exitPrice, short.reason, short.r], [61, 105, "stop", -1]);
  const end = game.computeR(makePuzzle([{ o: 100, h: 150, l: 99, c: 140 }]), "long", 2);
  assert.deepEqual([end.exitIndex, end.exitPrice, end.reason, end.rawR, end.r], [60, 140, "close", 20, 10]);
});

test("riktningsstatistiken räknar träffar och snitt per val", () => {
  const stats = game.emptyStats();
  game.recordDay(stats, makeDay([2, -1, 0, 4, 0]), 1);
  const summary = game.statsSummary(stats);

  assert.strictEqual(summary.choices.long.n, 2);     // +2 och +4
  assert.strictEqual(summary.choices.long.winPct, 100);
  assert.strictEqual(summary.choices.long.avgR, 3);
  assert.strictEqual(summary.choices.short.n, 1);    // -1, ingen träff
  assert.strictEqual(summary.choices.short.winPct, 0);
  assert.strictEqual(summary.choices.pass.n, 2);
});

test("stopp-, vinst/förlust- och kategoristatistik räknas korrekt", () => {
  const stats = game.emptyStats();
  game.recordDay(stats, [
    { choice: "long", stopPct: 2, r: 4, stopped: false, category: "momentum" },
    { choice: "long", stopPct: 2, r: -1, stopped: true, category: "momentum" },
    { choice: "short", stopPct: 5, r: 2, stopped: false, category: "parabolic" },
    { choice: "short", stopPct: 8, r: -1, stopped: true, category: "classic" },
    { choice: "pass", stopPct: 5, r: 0, stopped: false, category: "boring" },
  ], 1);
  const summary = game.statsSummary(stats);
  assert.deepStrictEqual(summary.stops["2"], { n: 2, winPct: 50, stoppedPct: 50, avgR: 1.5 });
  assert.deepStrictEqual(summary.stops["5"], { n: 1, winPct: 100, stoppedPct: 0, avgR: 2 });
  assert.deepStrictEqual(summary.stops["8"], { n: 1, winPct: 0, stoppedPct: 100, avgR: -1 });
  assert.strictEqual(summary.wins, 2);
  assert.strictEqual(summary.losses, 2);
  assert.strictEqual(summary.avgWinR, 3);
  assert.strictEqual(summary.avgLossR, -1);
  assert.strictEqual(summary.profitFactor, 3);
  assert.deepStrictEqual(summary.categories.momentum, { n: 2, winPct: 50, avgR: 1.5 });
  assert.deepStrictEqual(summary.categories.parabolic, { n: 1, winPct: 100, avgR: 2 });
  assert.strictEqual(summary.categories.boring, undefined);
});

test("äldre v4-sparning utan stops, winLoss, categories och inställningar uppgraderas", () => {
  const legacyStats = game.emptyStats();
  legacyStats.days = 10;
  legacyStats.positiveDays = 7;
  legacyStats.sumR = 12;
  legacyStats.bestDay = 4;
  legacyStats.maxStreak = 5;
  delete legacyStats.stops;
  delete legacyStats.winLoss;
  delete legacyStats.categories;
  const cleaned = game.sanitizeStoredState({
    v: 4,
    totalR: 12,
    streak: 2,
    colorblind: "ja",
    logScale: 1,
    days: {
      1: {
        submitted: "ja",
        rounds: [
          { choice: "long", stopPct: 5, r: 2, stopped: false, category: "momentum" },
          { choice: "short", stopPct: 2, r: -1, stopped: true, category: "classic" },
          { choice: "pass", stopPct: -5, r: 0, stopped: "nej" },
          { choice: "pass", stopPct: 5, r: 0, stopped: false },
          { choice: "pass", stopPct: 5, r: 0, stopped: false },
        ],
      },
    },
    stats: legacyStats,
  });
  assert.strictEqual(cleaned.stats.days, 10);
  assert.strictEqual(cleaned.stats.stops["5"].n, 1);
  assert.strictEqual(cleaned.stats.stops["2"].stopped, 1);
  assert.strictEqual(cleaned.stats.winLoss.wins, 1);
  assert.strictEqual(cleaned.stats.winLoss.losses, 1);
  assert.strictEqual(cleaned.stats.categories.momentum.n, 1);
  assert.strictEqual(cleaned.colorblind, undefined);
  assert.strictEqual(cleaned.logScale, undefined);
  assert.strictEqual(cleaned.days[1].submitted, undefined);
  assert.strictEqual(cleaned.days[1].rounds[2].stopPct, undefined);
  assert.strictEqual(cleaned.days[1].rounds[2].stopped, undefined);
});

test("sanitizeStoredState kastar inkonsekvent eller negativ statistik", () => {
  const badDays = { ...game.emptyStats(), days: -1 };
  assert.strictEqual(game.sanitizeStoredState({ stats: badDays }).stats, undefined);
  const badPos = { ...game.emptyStats(), days: 2, positiveDays: 5 };
  assert.strictEqual(game.sanitizeStoredState({ stats: badPos }).stats, undefined);
  const badWins = game.emptyStats();
  badWins.choices.long = { n: 2, wins: 4, sumR: 1 };
  assert.strictEqual(game.sanitizeStoredState({ stats: badWins }).stats, undefined);
});

test("statsSummary ger nollor och inga NaN utan spelade dagar", () => {
  const summary = game.statsSummary(game.emptyStats());
  assert.strictEqual(summary.days, 0);
  assert.strictEqual(summary.positivePct, 0);
  assert.strictEqual(summary.avgR, 0);
  assert.strictEqual(summary.bestDay, null);
  for (const name of ["long", "short", "pass"]) {
    assert.strictEqual(summary.choices[name].avgR, 0, name);
    assert.strictEqual(summary.choices[name].winPct, 0, name);
  }
});

test("migrering från v2 räknar bara dagar som spelats klart", () => {
  const days = {
    5: { rounds: makeDay([1, 1, 1, 1, 1]) },         // klar → +5R
    6: { rounds: makeDay([2, -1, 0]) },              // avbruten mitt i dagen
    7: { rounds: makeDay([-1, -1, -1, -1, -1]) },    // klar → -5R
  };
  const stats = game.statsFromDays(days, ROUNDS);
  assert.strictEqual(stats.days, 2);
  assert.strictEqual(stats.sumR, 0);
  assert.strictEqual(stats.bestDay, 5);
  assert.strictEqual(stats.positiveDays, 1);
  assert.strictEqual(stats.maxStreak, 1);
});

test("statsFromDays och recomputeStats räknar maxStreak över på varandra följande positiva dagar", () => {
  const days = {
    1: { rounds: makeDay([1, 0, 0, 0, 0]) },         // +1R → streak 1
    2: { rounds: makeDay([0, 0, 0, 0, 0]) },         // 0R  → streak 2
    3: { rounds: makeDay([2, 0, 0, 0, 0]) },         // +2R → streak 3
    4: { rounds: makeDay([-1, 0, 0, 0, 0]) },        // -1R → streak 0
    5: { rounds: makeDay([1, 0, 0, 0, 0]) },         // +1R → streak 1
    7: { rounds: makeDay([1, 0, 0, 0, 0]) },         // lucka (dag 6 saknas) → streak 1
  };
  const stats = game.recomputeStats(days, ROUNDS);
  assert.strictEqual(stats.days, 6);
  assert.strictEqual(stats.positiveDays, 5);
  assert.strictEqual(stats.maxStreak, 3);
  const badges = game.evaluateBadges(game.emptyState());
  const capBadge = badges.find((b) => b.id === "cap_hit");
  assert.strictEqual(capBadge?.title, "Takträff");
});

test("migrering utan sparade dagar ger tom men giltig statistik", () => {
  assert.deepStrictEqual(game.statsFromDays(undefined, ROUNDS), game.emptyStats());
  assert.deepStrictEqual(game.statsFromDays({}, ROUNDS), game.emptyStats());
});

test("statistiken överlever att state.days städas bort", () => {
  // Poängen med att aggregera: stats får inte krympa när pruneDays kastar dagar.
  const stats = game.emptyStats();
  for (let i = 0; i < 40; i++) game.recordDay(stats, makeDay([1, 1, 1, 1, 1]), i + 1);
  assert.strictEqual(stats.days, 40);
  assert.strictEqual(stats.maxStreak, 40);
  assert.strictEqual(game.statsSummary(stats).avgR, 5);
});

test("streaken visas som noll direkt när en dag missats", () => {
  // 8 = idag. Spelade man i förrgår (6) är gårdagen missad och streaken bruten
  // redan nu — inte först när dag 8 spelas klart.
  assert.strictEqual(game.visibleStreak(4, 6, 8), 0);
  assert.strictEqual(game.visibleStreak(4, 7, 8), 4);      // igår = kan fortsätta
  assert.strictEqual(game.visibleStreak(4, 8, 8), 4);      // dagen redan klar
  assert.strictEqual(game.visibleStreak(4, undefined, 8), 4); // äldre state
  assert.strictEqual(game.visibleStreak(-3, 7, 8), 0);
});

test("korrupt men giltig JSON-state återställs utan uppstartskrasch", () => {
  for (const raw of [null, "text", [], 42]) {
    assert.deepStrictEqual(game.sanitizeStoredState(raw), {});
  }
  const cleaned = game.sanitizeStoredState({ days: [], totalR: "x", streak: -2, stats: {} });
  assert.deepStrictEqual(cleaned.days, {});
  assert.strictEqual(cleaned.totalR, 0);
  assert.strictEqual(cleaned.streak, 0);
  assert.strictEqual(cleaned.stats, undefined);
});

test("sanitizeStoredState kastar bort trasig spelarinfo och statistik", () => {
  const cleaned = game.sanitizeStoredState({
    days: { abc: { rounds: [] }, "-1": { rounds: [] }, 1: { rounds: [] } },
    lastPlayedDay: "igår",
    playerId: "inte-ett-uuid",
    playerName: "   ",
    stats: { ...game.emptyStats(), bestDay: "x" },
  });
  assert.deepStrictEqual(cleaned.days, { 1: { rounds: [] } });
  assert.strictEqual(cleaned.lastPlayedDay, undefined);
  assert.strictEqual(cleaned.playerId, undefined);
  assert.strictEqual(cleaned.playerName, undefined);
  assert.strictEqual(cleaned.stats, undefined);

  const valid = game.sanitizeStoredState({
    lastPlayedDay: 3,
    playerId: "11111111-1111-4111-8111-111111111111",
    playerName: "Ada",
  });
  assert.strictEqual(valid.lastPlayedDay, 3);
  assert.strictEqual(valid.playerId, "11111111-1111-4111-8111-111111111111");
  assert.strictEqual(valid.playerName, "Ada");
});

// --- 5. MA läcker inte framtiden --------------------------------------------------
test("sma ger null för de första (period-1) punkterna", () => {
  const out = game.sma([1, 2, 3, 4, 5], 3);
  assert.deepStrictEqual(out.slice(0, 2), [null, null]);
  assert.strictEqual(out[2], 2);       // (1+2+3)/3
  assert.strictEqual(out[4], 4);       // (3+4+5)/3
});

test("sma på synliga candles är oberoende av framtida data", () => {
  const visible = [10, 11, 12, 13, 14];
  const withFuture = visible.concat([99, 99, 99]);
  assert.deepStrictEqual(game.sma(visible, 3), game.sma(withFuture.slice(0, 5), 3));
});

// --- 6. Volatilitetskontext, historisk era & rundanalys ------------------------
test("visibleVolatility beräknar ADR(20) och ATR(14) utan framtida läckage", () => {
  const base = {
    visible: 60,
    o: Array.from({ length: 70 }, () => 100),
    h: Array.from({ length: 70 }, (_, i) => (i < 60 ? 102 : 250)),
    l: Array.from({ length: 70 }, (_, i) => (i < 60 ? 98 : 40)),
    c: Array.from({ length: 70 }, () => 100),
  };
  const quietFuture = {
    visible: 60,
    o: base.o.slice(),
    h: Array.from({ length: 70 }, (_, i) => (i < 60 ? 102 : 100.5)),
    l: Array.from({ length: 70 }, (_, i) => (i < 60 ? 98 : 99.5)),
    c: base.c.slice(),
  };
  const v1 = game.visibleVolatility(base, 2);
  const v2 = game.visibleVolatility(quietFuture, 2);
  assert.deepStrictEqual(v1, v2);
  assert.strictEqual(v1.atr14Pct, 4);
  assert.strictEqual(v1.adr20Pct, 4.08);       // (102/98 - 1) * 100 = 4.0816%
  assert.strictEqual(v1.stopToAtr, 0.5);
  assert.strictEqual(v1.tightWarning, true);

  const wider = game.visibleVolatility(base, 8);
  assert.strictEqual(wider.stopToAtr, 2);
  assert.strictEqual(wider.tightWarning, false);
});

test("historicalEra mappar kända börsregimer 1962–2024 och hanterar skräp", () => {
  assert.match(game.historicalEra("1987-10-19").label, /Black Monday/i);
  assert.match(game.historicalEra("2000-09-15").label, /IT-krasch/i);
  assert.match(game.historicalEra("2008-10-10").label, /Finanskris/i);
  assert.match(game.historicalEra("2020-03-23").label, /Coronakrasch/i);
  assert.match(game.historicalEra("2021-02-23", "parabolic").label, /Meme/i);
  assert.match(game.historicalEra("2022-06-15").label, /Räntechock/i);
  assert.match(game.historicalEra("2024-03-01").label, /AI/i);
  assert.strictEqual(game.historicalEra("ogiltigt"), null);
  assert.strictEqual(game.historicalEra(null), null);
});

test("analyzeRound räknar MFE/MAE, wickedOut, stopp-matris och taktisk dom", () => {
  // Priset dippar ned till 97.5 dag 1 (klipper 2%-stopp) och drar sedan till 110.
  const wickedPuzzle = makePuzzle([
    { o: 99.5, h: 100.5, l: 97.5, c: 99 },
    { o: 99, h: 112, l: 98.5, c: 110 },
  ]);
  const wicked = game.analyzeRound(wickedPuzzle, "long", 2, {
    decision: "2020-03-23",
    category: "momentum",
  });
  assert.strictEqual(wicked.wickedOut, true);
  assert.strictEqual(wicked.maeR, -1);
  assert.strictEqual(wicked.hindsight.long[2], -1);
  assert.strictEqual(wicked.hindsight.long[5], 2);
  assert.strictEqual(wicked.hindsight.long[8], 1.25);
  assert.deepStrictEqual(wicked.bestAlt, { choice: "long", stopPct: 5, r: 2 });
  assert.strictEqual(wicked.verdict.code, "wicked_out");
  assert.strictEqual(wicked.verdict.tone, "warn");
  assert.match(wicked.era.label, /Coronakrasch/i);

  // Vinnande Long till stängning med MFE över slutet och MAE under entry.
  const winPuzzle = makePuzzle([
    { o: 100, h: 102, l: 97, c: 101 },
    { o: 101, h: 120, l: 100, c: 115 },
  ]);
  const win = game.analyzeRound(winPuzzle, "long", 5);
  assert.strictEqual(win.mfePct, 20);
  assert.strictEqual(win.mfeR, 4);
  assert.strictEqual(win.mfeIndex, 61);
  assert.strictEqual(win.maePct, -3);
  assert.strictEqual(win.maeR, -0.6);
  assert.strictEqual(win.maeIndex, 60);
  assert.strictEqual(win.wickedOut, false);
  assert.strictEqual(win.verdict.code, "big_win");
  assert.strictEqual(win.verdict.tone, "win");

  // Dubbelfälla (whipsaw): både Long 5% och Short 5% stoppas ut -> passSave!
  const trapPuzzle = makePuzzle([
    { o: 100, h: 106, l: 94, c: 100 },
  ]);
  const passTrap = game.analyzeRound(trapPuzzle, "pass", 5);
  assert.strictEqual(passTrap.passSave, true);
  assert.strictEqual(passTrap.verdict.code, "pass_trap");
  assert.strictEqual(passTrap.verdict.tone, "win");
  assert.strictEqual(passTrap.hindsight.long[5], -1);
  assert.strictEqual(passTrap.hindsight.short[5], -1);
  assert.strictEqual(passTrap.bestAlt.choice, "pass");

  // Gap ned förbi stopp: konserverad MFE = 0, MAE = -2R.
  const gapPuzzle = makePuzzle([{ o: 90, h: 95, l: 88, c: 92 }]);
  const gap = game.analyzeRound(gapPuzzle, "long", 5);
  assert.strictEqual(gap.mfeR, 0);
  assert.strictEqual(gap.maeR, -2);
  assert.strictEqual(gap.verdict.code, "gap_stop");
  assert.strictEqual(gap.verdict.tone, "loss");
});

// --- 7. Trader-rang, märken, expectancy, drawdown & coaching -------------------
test("computeTraderRank klättrar från Lärling till Börslegend med både tid och resultat", () => {
  const fresh = game.computeTraderRank(game.emptyState());
  assert.strictEqual(fresh.tier, 1);
  assert.strictEqual(fresh.maxTier, 7);
  assert.strictEqual(fresh.title, "Lärling");
  assert.strictEqual(fresh.nextTitle, "Chartläsare");
  assert.strictEqual(fresh.progressPct, 0);

  // Hög totalR men bara 1 spelad dag ska inte hoppa över dagkravet.
  const oneDay = game.emptyState();
  oneDay.totalR = 40;
  oneDay.stats.days = 1;
  oneDay.stats.positiveDays = 1;
  const gated = game.computeTraderRank(oneDay);
  assert.strictEqual(gated.tier, 1);
  assert.ok(gated.progressPct < 100);

  // Veteran når högsta rangen.
  const legend = game.emptyState();
  legend.totalR = 120;
  legend.streak = 20;
  legend.stats.days = 65;
  legend.stats.positiveDays = 45;
  legend.stats.maxStreak = 20;
  const top = game.computeTraderRank(legend);
  assert.strictEqual(top.tier, 7);
  assert.strictEqual(top.title, "Börslegend");
  assert.strictEqual(top.nextTitle, null);
  assert.strictEqual(top.progressPct, 100);
});

test("evaluateBadges och recordRound spårar milstolpar och märken bakåtkompatibelt", () => {
  const emptyBadges = game.evaluateBadges(game.emptyState());
  assert.strictEqual(emptyBadges.length, 12);
  assert.ok(emptyBadges.every((b) => !b.unlocked && /^[a-z0-9_]+$/.test(b.icon)));

  const state = game.emptyState();
  const rounds = [
    { choice: "long", stopPct: 2, r: 10, stopped: false, long5R: 2, category: "momentum" },
    { choice: "pass", stopPct: 5, r: 0, stopped: false, long5R: -1, passSave: true },
    { choice: "pass", stopPct: 5, r: 0, stopped: false, long5R: -1, passSave: true },
    { choice: "pass", stopPct: 5, r: 0, stopped: false, long5R: -1, passSave: true },
    { choice: "pass", stopPct: 5, r: 0, stopped: false, long5R: -1, passSave: true },
  ];
  rounds.forEach((round, i) => assert.strictEqual(game.recordRound(state, 0, i, round), true));
  state.survivalBest = { rounds: 6, totalR: 4.5 };

  const badges = Object.fromEntries(game.evaluateBadges(state).map((b) => [b.id, b.unlocked]));
  assert.strictEqual(badges.first_day, true);
  assert.strictEqual(badges.sniper, true);
  assert.strictEqual(badges.cap_hit, true);
  assert.strictEqual(badges.perfect_day, true);
  assert.strictEqual(badges.beat_benchmark, true);
  assert.strictEqual(badges.survivor, true);
  assert.strictEqual(badges.ice_in_veins, false); // 4 passSaves, behöver 5
  assert.ok(state.stats.milestones.unlockedBadges.includes("cap_hit"));
  assert.strictEqual(state.stats.milestones.passSaves, 4);
  assert.strictEqual(state.stats.milestones.beatBenchmarkDays, 1);
});

test("statsSummary beräknar expectancyR och maxDrawdownR för både stats och helt state", () => {
  const state = game.emptyState();
  const mk = (vals) => vals.map((r) => ({ choice: r === 0 ? "pass" : "long", stopPct: 5, r, stopped: r < 0 }));
  // Dag 1: +3R (peak +3), Dag 2: -2R (cum +1, dd -2), Dag 3: -2R (cum -1, dd -4), Dag 4: +5R (cum +4)
  [mk([3, 0, 0, 0, 0]), mk([-1, -1, 0, 0, 0]), mk([-1, -1, 0, 0, 0]), mk([5, 0, 0, 0, 0])].forEach((rounds, d) => {
    rounds.forEach((round, i) => game.recordRound(state, d, i, round));
  });
  const fromState = game.statsSummary(state);
  const fromStats = game.statsSummary(state.stats);
  // 6 aktiva affärer: +3, -1, -1, -1, -1, +5 = +4R / 6 = +0.67R
  assert.strictEqual(fromState.expectancyR, 0.67);
  assert.strictEqual(fromState.maxDrawdownR, -4);
  assert.strictEqual(fromStats.expectancyR, 0.67);
  assert.strictEqual(fromStats.maxDrawdownR, -4);
});

test("coachingInsights ger konkreta svenska råd vid tydliga mönster", () => {
  assert.deepStrictEqual(game.coachingInsights(game.emptyState()), []);

  const stats = game.emptyStats();
  game.recordDay(stats, [
    { choice: "long", stopPct: 2, r: -1, stopped: true, category: "momentum" },
    { choice: "long", stopPct: 2, r: -1, stopped: true, category: "momentum" },
    { choice: "long", stopPct: 2, r: -1, stopped: true, category: "momentum" },
    { choice: "short", stopPct: 5, r: 2, stopped: false, category: "parabolic" },
    { choice: "short", stopPct: 5, r: 2, stopped: false, category: "parabolic" },
  ], 1);
  game.recordDay(stats, [
    { choice: "short", stopPct: 5, r: 1, stopped: false, category: "parabolic" },
    { choice: "long", stopPct: 5, r: 1, stopped: false, category: "momentum" },
    { choice: "pass", stopPct: 5, r: 0, stopped: false },
    { choice: "pass", stopPct: 5, r: 0, stopped: false },
    { choice: "pass", stopPct: 5, r: 0, stopped: false },
  ], 2);

  const insights = game.coachingInsights(stats);
  assert.ok(insights.length >= 1 && insights.length <= 2);
  assert.strictEqual(insights[0].tone, "warn");
  assert.match(insights[0].title, /2 %/);
});

// --- 8. Vän-duell (?c=...) & Överlevnadsläge -----------------------------------
test("pickDuelPuzzles avslöjar aldrig dagens eller kommande 30 dagars pussel", () => {
  const today = 15;
  const forbidden = new Set();
  for (let d = today; d <= today + 30; d++) {
    for (let r = 0; r < ROUNDS; r++) forbidden.add(game.puzzleFileIndex(d * ROUNDS + r));
  }
  const ids = game.pickDuelPuzzles(today, ROUNDS);
  assert.strictEqual(ids.length, ROUNDS);
  assert.strictEqual(new Set(ids).size, ROUNDS);
  for (const id of ids) assert.strictEqual(forbidden.has(id), false, `läckte pussel ${id}`);
});

test("encodeDuelParam, decodeDuelParam, buildDuelUrl och parseDuelQuery rundtrippar säkert", () => {
  const ids = [42, 108, 731, 904, 1205];
  const encoded = game.encodeDuelParam(ids);
  assert.deepStrictEqual(game.decodeDuelParam(encoded), ids);

  // Ogiltiga strängar ger null.
  for (const bad of ["", "1-2-3", "1-1-2-3-4", "zzzz-1-2-3-4", "1-2-3-4-!@#"]) {
    assert.strictEqual(game.decodeDuelParam(bad), null, bad);
  }

  const url = game.buildDuelUrl("https://chartle.example/?old=1", ids, 4.25, "  Johan\x00  ");
  const parsed = game.parseDuelQuery(new URL(url).search);
  assert.deepStrictEqual(parsed, { ids, targetR: 4.25, challengerName: "Johan" });
});

test("Överlevnadsläget mäter drawdown från topp och begränsar Avstå i rad", () => {
  let run = game.createSurvivalRun();
  assert.strictEqual(run.alive, true);
  assert.strictEqual(run.rounds, 0);

  run = game.advanceSurvivalRun(run, { choice: "long", r: 2.0, stopPct: 5 });
  assert.strictEqual(run.rounds, 1);
  assert.strictEqual(run.peakR, 2);
  assert.strictEqual(run.drawdownR, 0);

  run = game.advanceSurvivalRun(run, { choice: "pass", r: 0 });
  run = game.advanceSurvivalRun(run, { choice: "pass", r: 0 });
  assert.strictEqual(run.consecutivePasses, 2);
  assert.throws(() => game.advanceSurvivalRun(run, { choice: "pass", r: 0 }), /Avstå/);

  // En affär nollställer pass-räknaren; tre -1R-förluster från topp +2R ger -3.0R drawdown -> slut!
  run = game.advanceSurvivalRun(run, { choice: "long", r: -1.0 });
  assert.strictEqual(run.consecutivePasses, 0);
  assert.strictEqual(run.drawdownR, -1);
  assert.strictEqual(run.alive, true);

  run = game.advanceSurvivalRun(run, { choice: "short", r: -1.0 });
  assert.strictEqual(run.drawdownR, -2);
  assert.strictEqual(run.alive, true);

  run = game.advanceSurvivalRun(run, { choice: "long", r: -1.0 });
  assert.strictEqual(run.drawdownR, -3);
  assert.strictEqual(run.alive, false);
  assert.strictEqual(run.rounds, 5);           // 5 överlevda rundor före utslagningen
  assert.strictEqual(run.history.length, 6);
});

// --- 9. Delning, picks & nya chartle-v4-fält -----------------------------------
test("summaryEmoji, encodeRoundPick och formatShareText följer kontrakten", () => {
  const rounds = [
    { choice: "long", stopPct: 5, r: 2.0 },
    { choice: "short", stopPct: 2, r: -1.0 },
    { choice: "pass", stopPct: 5, r: 0 },
    { choice: "long", stopPct: 8, r: 1.5 },
    { choice: "long", stopPct: 5, r: 0 },
  ];
  assert.strictEqual(game.summaryEmoji(rounds, false), "🟩 🟥 ⬜ 🟩 ⬜");
  assert.strictEqual(game.summaryEmoji(rounds, true), "🟦 🟧 ⬜ 🟦 ⬜");
  assert.deepStrictEqual(rounds.map(game.encodeRoundPick), ["L5", "S2", "P", "L8", "L5"]);

  const dailyTxt = game.formatShareText({
    mode: "daily",
    puzzleNo: 12,
    rounds,
    totalR: 2.5,
    streak: 4,
    benchmarkDelta: 1.2,
    percentile: 15,
    url: "https://chartle.example/",
  });
  assert.match(dailyTxt, /^Chartle #12 🟩🟥⬜🟩⬜ \+2\.5R 🔥4\n/);
  assert.match(dailyTxt, /\+1\.2R mot Long 5 % · Topp 15 %/);
  assert.match(dailyTxt, /https:\/\/chartle\.example\/$/);

  const duelTxt = game.formatShareText({
    mode: "duel",
    rounds,
    totalR: 2.5,
    targetR: 1.0,
    challengerName: "Ada",
    url: "https://chartle.example/?c=1-2-3-4-5",
  });
  assert.match(duelTxt, /Chartle Duell/);
  assert.match(duelTxt, /Slog Adas \+1\.0R med \+1\.5R!/);

  const survTxt = game.formatShareText({
    mode: "survival",
    rounds: 9,
    totalR: 6.4,
    bestRounds: 12,
  });
  assert.match(survTxt, /Chartle Överlevnad · 9 rundor · \+6\.4R/);
});

test("sanitizeStoredState validerar nya additiva chartle-v4-fält utan att bryta bakåtkompatibilitet", () => {
  const valid = game.sanitizeStoredState({
    v: 4,
    theme: "light",
    sound: false,
    onboardingDismissed: true,
    indicators: { bb: true, sr: false, rsi: true },
    survivalBest: { rounds: 11, totalR: 7.45 },
    stats: {
      ...game.emptyStats(),
      milestones: {
        bestRound: 6.5,
        passSaves: 3,
        beatBenchmarkDays: 2,
        perfectDays: 1,
        maxDrawdownR: -2.5,
        cumR: 8.0,
        peakR: 10.5,
        unlockedBadges: ["first_day", "sniper", "sniper"],
      },
    },
  });
  assert.strictEqual(valid.theme, "light");
  assert.strictEqual(valid.sound, false);
  assert.strictEqual(valid.onboardingDismissed, true);
  assert.deepStrictEqual(valid.indicators, { bb: true, sr: false, rsi: true });
  assert.deepStrictEqual(valid.survivalBest, { rounds: 11, totalR: 7.45 });
  assert.deepStrictEqual(valid.stats.milestones.unlockedBadges, ["first_day", "sniper"]);

  const invalid = game.sanitizeStoredState({
    theme: "neon",
    sound: "ja",
    onboardingDismissed: 1,
    indicators: "bb",
    survivalBest: { rounds: -3, totalR: NaN },
  });
  assert.strictEqual(invalid.theme, undefined);
  assert.strictEqual(invalid.sound, undefined);
  assert.strictEqual(invalid.onboardingDismissed, undefined);
  assert.strictEqual(invalid.indicators, undefined);
  assert.strictEqual(invalid.survivalBest, undefined);
});

test("ChartleStorage bevarar nya chartle-v4-fält vid decode, update, export och import", async () => {
  const fs = require("node:fs");
  const vm = require("node:vm");
  const store = new Map();
  const sandbox = {
    ChartleGame: game,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: (k) => { store.delete(k); },
    },
    navigator: {},
    crypto: require("node:crypto").webcrypto,
  };
  const code = fs.readFileSync(require.resolve("../docs/storage.js"), "utf8");
  vm.runInNewContext(`${code}\nthis.__storage = ChartleStorage;`, sandbox);
  const storage = sandbox.__storage;

  const initial = storage.read();
  assert.strictEqual(initial.theme, "dark");
  assert.strictEqual(initial.sound, true);
  assert.deepStrictEqual({ ...initial.indicators }, { bb: false, sr: false, rsi: false });
  assert.deepStrictEqual({ ...initial.survivalBest }, { rounds: 0, totalR: 0 });

  await storage.update((s) => {
    s.theme = "light";
    s.sound = false;
    s.indicators.rsi = true;
    s.survivalBest = { rounds: 7, totalR: 5.2 };
    return true;
  });
  const exported = storage.exportData();
  const preview = storage.parseBackup(exported);
  assert.strictEqual(preview.summary.rank, "Lärling");
  assert.deepStrictEqual({ ...preview.summary.survivalBest }, { rounds: 7, totalR: 5.2 });

  store.clear();
  await storage.importData(exported);
  const restored = storage.read();
  assert.strictEqual(restored.theme, "light");
  assert.strictEqual(restored.sound, false);
  assert.strictEqual(restored.indicators.rsi, true);
  assert.deepStrictEqual({ ...restored.survivalBest }, { rounds: 7, totalR: 5.2 });
});
