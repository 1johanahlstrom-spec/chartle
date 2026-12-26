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
