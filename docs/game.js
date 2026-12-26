// Ren spellogik utan DOM- eller nätverksberoenden.
// Laddas som vanligt <script> av index.html och som modul av tests/test_game.js
// — så att exakt samma kod testas som körs i webbläsaren.
(function (root) {
  "use strict";

  const EPOCH_DAYS = Math.floor(Date.UTC(2026, 6, 5) / 86400000);  // 2026-07-05 = Chartle #1
  const ROUNDS = 5;
  const ENTRY = 100;                                // normaliserat: sista synliga close = 100
  const STOP_LEVELS = Object.freeze([2, 5, 8]);

  // Pusselsetets version för den första serien. Den ingår i varje pussel-URL
  // (?v=N) eftersom Caddy och service workern cachas hårt/evigt. Ändras en
  // publicerad pusselfil — t.ex. av repair_splits.py — måste versionen bumpas,
  // annars fortsätter gamla webbläsare att spela den gamla filen från cachen.
  const PUZZLE_VERSION = 1;

  // Publicerade pusselbanker i kronologisk ordning. Lägg till nästa års bank
  // som en ny post (t.ex. { dir: "puzzles-v2", count: 1825, version: 1 })
  // utan att ändra befintliga rader — då slipper gamla dagar numreras om.
  const PUZZLE_SERIES = Object.freeze([
    Object.freeze({ dir: "puzzles", count: 1825, version: PUZZLE_VERSION }),
  ]);

  const TOTAL_PUZZLES = PUZZLE_SERIES.reduce((sum, series) => sum + series.count, 0);
  const DAYS_OF_CONTENT = TOTAL_PUZZLES / ROUNDS;   // 365 dagar innan pusslen börjar om

  // Tak per runda. R har annars ingen gräns åt något håll — nämnaren är
  // stoppavståndet, så ett 2 %-stopp på GME-squeezen 2021-02-23 ger +224.5R
  // och ett gap ned genom stoppen kan ge -31.2R. En enda sådan runda var värd
  // 20 vanliga speldagar på totallistan.
  //
  // Symmetriskt med flit: att bara kapa uppsidan hade gjort spelet brutalt
  // negativt. Räknat över alla pussel × riktning × stop ligger 3.1 % över
  // +10R och 0.19 % under -10R — capen klipper alltså svansen, inte spelet.
  // Realistiskt också: ingen sitter kvar hela vägen upp i en squeeze.
  const MAX_R = 10;

  function capR(r) {
    return Math.max(-MAX_R, Math.min(MAX_R, r));
  }

  // En runda sparas i hundradels R. Summera i heltal även för äldre sparningar.
  const centsR = (r) => Math.round(r * 100);
  const dayR = (day) => day.rounds.reduce((sum, round) => sum + centsR(round.r), 0) / 100;
  const addR = (a, b) => (centsR(a) + centsR(b)) / 100;

  // Dygnet bryts vid midnatt i Europe/Stockholm — ALDRIG i enhetens lokala tid.
  // Annars får spelare i olika tidszoner olika pussel samma dag, och
  // leaderboardens "idag" blandar ihop kalenderdygn.
  function stockholmDayIndex(at) {
    const parts = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Stockholm",
      year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(at || new Date());
    const get = (type) => Number(parts.find((p) => p.type === type).value);
    const days = Math.floor(Date.UTC(get("year"), get("month") - 1, get("day")) / 86400000);
    return days - EPOCH_DAYS;
  }

  // Millisekunder kvar till nästa Stockholmsmidnatt (hanterar även 23h/25h
  // sommartidsdygn genom att verifiera att stockholmDayIndex verkligen växlar).
  function msUntilStockholmMidnight(at) {
    const now = at || new Date();
    const today = stockholmDayIndex(now);
    const parts = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Stockholm",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    }).formatToParts(now);
    const get = (type) => Number(parts.find((p) => p.type === type).value);
    const elapsedMs = (get("hour") * 3600 + get("minute") * 60 + get("second")) * 1000 +
      now.getMilliseconds();
    let target = now.getTime() + (86400000 - elapsedMs);
    if (stockholmDayIndex(new Date(target - 3600000)) > today) target -= 3600000;
    else if (stockholmDayIndex(new Date(target)) === today) target += 3600000;
    return Math.max(0, target - now.getTime());
  }

  // Kandidatpussel för övningsläget: hoppa över dagens OCH kommande dagars
  // pussel så att träning inte avslöjar morgondagens eller veckans Chartle.
  function practicePool(dayIndex, excludeIndex = null, skipFutureDays = 30, total = TOTAL_PUZZLES) {
    const skip = new Set();
    const daysToSkip = Math.max(1, Math.min(skipFutureDays + 1, Math.floor(total / ROUNDS) - 1));
    for (let d = 0; d < daysToSkip; d++) {
      const base = (dayIndex + d) * ROUNDS;
      for (let r = 0; r < ROUNDS; r++) skip.add(puzzleFileIndex(base + r, total));
    }
    if (Number.isInteger(excludeIndex)) skip.add(puzzleFileIndex(excludeIndex, total));
    const pool = [];
    for (let i = 0; i < total; i++) {
      if (!skip.has(i)) pool.push(i);
    }
    return pool;
  }

  // Modulo som alltid landar i 0..total-1, även för negativa tal
  // (felställd klocka före epoken) och skräp (?p=abc → NaN).
  function puzzleFileIndex(raw, total = TOTAL_PUZZLES) {
    if (!Number.isFinite(raw)) return 0;
    return ((Math.trunc(raw) % total) + total) % total;
  }

  // Slår upp vilken pusselbank (katalog, lokal filindex, version) ett globalt
  // pusselnummer pekar på. Förberedelse för år 2 (puzzles-v2/) utan omnumrering.
  function puzzleLocation(raw, seriesList = PUZZLE_SERIES) {
    const total = seriesList.reduce((sum, series) => sum + series.count, 0);
    let offset = puzzleFileIndex(raw, total);
    for (const series of seriesList) {
      if (offset < series.count) {
        return { dir: series.dir, index: offset, version: series.version };
      }
      offset -= series.count;
    }
    const first = seriesList[0];
    return { dir: first.dir, index: 0, version: first.version };
  }

  // Enda stället som bygger en pussel-URL. app.js hämtar rundor härifrån och
  // pwa.js förhämtar dagens fem — annars kunde de två glida isär och ladda
  // olika versioner av samma pussel.
  function puzzleUrl(raw, seriesList = PUZZLE_SERIES) {
    const loc = puzzleLocation(raw, seriesList);
    return `${loc.dir}/${loc.index}.json?v=${loc.version}`;
  }

  // Validera hela kontraktet innan data når diagrammet eller poänglogiken.
  // Filerna är statiska, men en ofullständig deploy ska ge ett begripligt
  // laddfel i stället för en krasch flera funktionsanrop senare.
  function validatePuzzle(puzzle) {
    if (!puzzle || typeof puzzle !== "object") throw new Error("Pusslet är inte ett objekt");
    if (!Number.isInteger(puzzle.visible) || puzzle.visible < 1)
      throw new Error("Pusslet har ogiltigt visible");
    const fields = ["o", "h", "l", "c", "v"];
    const length = Array.isArray(puzzle.o) ? puzzle.o.length : 0;
    if (length <= puzzle.visible) throw new Error("Pusslet saknar utfallsdagar");
    for (const field of fields) {
      const values = puzzle[field];
      if (!Array.isArray(values) || values.length !== length ||
          values.some((value) => !Number.isFinite(value)))
        throw new Error(`Pusslet har ogiltigt fält: ${field}`);
    }
    for (let i = 0; i < length; i++) {
      if (puzzle.l[i] <= 0 || puzzle.v[i] < 0 || puzzle.l[i] > puzzle.h[i] ||
          puzzle.o[i] < puzzle.l[i] || puzzle.o[i] > puzzle.h[i] ||
          puzzle.c[i] < puzzle.l[i] || puzzle.c[i] > puzzle.h[i])
        throw new Error(`Pusslet har ogiltig candle: ${i}`);
    }
    if (typeof puzzle.meta !== "string" || !puzzle.meta)
      throw new Error("Pusslet saknar meta");
    return puzzle;
  }

  // Glidande medelvärde (SMA) på close. Måste matas med de redan visade
  // candlesen — aldrig hela serien — annars läcker framtida data. De första
  // (period-1) punkterna blir null → diagrammet ritar ingen ofullständig linje.
  function sma(closes, period) {
    const out = [];
    let sum = 0;
    for (let i = 0; i < closes.length; i++) {
      sum += closes[i];
      if (i >= period) sum -= closes[i - period];
      out.push(i >= period - 1 ? sum / period : null);
    }
    return out;
  }

  // Beräkna prisaxelns spann så att varken candles, entry eller vald stoppnivå
  // klipps ur bild (varken vid förhandsvisning före beslut eller under utspelning).
  function priceBounds(puzzle, n, options = {}) {
    const { choice = null, stopPct = null, previewStop = null } = options;
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < n; i++) {
      if (puzzle.l[i] < min) min = puzzle.l[i];
      if (puzzle.h[i] > max) max = puzzle.h[i];
    }
    if (choice === "long" && Number.isFinite(stopPct) && stopPct > 0) {
      min = Math.min(min, ENTRY - stopPct);
      max = Math.max(max, ENTRY);
    } else if (choice === "short" && Number.isFinite(stopPct) && stopPct > 0) {
      max = Math.max(max, ENTRY + stopPct);
      min = Math.min(min, ENTRY);
    } else if (choice === null && Number.isFinite(previewStop) && previewStop > 0) {
      min = Math.min(min, ENTRY - previewStop);
      max = Math.max(max, ENTRY + previewStop);
    }
    const span = Math.max(max - min, 1);
    const pad = span * 0.08;
    return { min: min - pad, max: max + pad };
  }

  // R-multipel. Long: stop under entry. Gap förbi stoppen fylls på open, så
  // sämre än -1R kan hända — precis som på riktigt. Ingen stop träffad → exit
  // på sista utfallsdagens close. R = resultat / risk.
  function computeR(puzzle, choice, stopPct) {
    if (!["long", "short", "pass"].includes(choice)) throw new Error("Ogiltigt val");
    if (!Number.isFinite(stopPct) || stopPct <= 0) throw new Error("Ogiltig stop-nivå");
    if (choice === "pass") return { r: 0, stopped: false };
    const sign = choice === "long" ? 1 : -1;
    const stopLevel = ENTRY - sign * stopPct;
    const exit = (index, price, reason) => {
      const rawR = sign * (price - ENTRY) / stopPct;
      return { r: capR(rawR), rawR, stopped: reason !== "close",
        exitIndex: index, exitPrice: price, reason };
    };
    for (let i = puzzle.visible; i < puzzle.o.length; i++) {
      const open = puzzle.o[i];
      if (choice === "long" ? open < stopLevel : open > stopLevel) return exit(i, open, "gap");
      if (choice === "long" ? puzzle.l[i] <= stopLevel : puzzle.h[i] >= stopLevel)
        return exit(i, stopLevel, "stop");
    }
    const last = puzzle.c.length - 1;
    return exit(last, puzzle.c[last], "close");
  }

  // --- Statistik ---------------------------------------------------------
  // Aggregeras EN gång per avslutad dag och lagras separat från state.days.
  // Det är hela poängen: pruneDays behåller bara de 30 senaste dagarna, så
  // statistik som räknas om ur state.days skulle krympa bakåt över tid.
  function emptyStopStats() {
    return {
      2: { n: 0, wins: 0, stopped: 0, sumR: 0 },
      5: { n: 0, wins: 0, stopped: 0, sumR: 0 },
      8: { n: 0, wins: 0, stopped: 0, sumR: 0 },
    };
  }

  function ensureStopStats(stats) {
    if (!isObject(stats.stops)) stats.stops = emptyStopStats();
    for (const level of STOP_LEVELS) {
      const key = String(level);
      if (!isObject(stats.stops[key])) stats.stops[key] = { n: 0, wins: 0, stopped: 0, sumR: 0 };
    }
    return stats.stops;
  }

  function emptyWinLoss() {
    return { wins: 0, sumWinR: 0, losses: 0, sumLossR: 0 };
  }

  function ensureWinLoss(stats) {
    if (!isObject(stats.winLoss)) stats.winLoss = emptyWinLoss();
    return stats.winLoss;
  }

  function ensureCategories(stats) {
    if (!isObject(stats.categories)) stats.categories = {};
    return stats.categories;
  }

  function emptyStats() {
    return {
      days: 0,            // avslutade dagar (alla ROUNDS rundor spelade)
      positiveDays: 0,    // dagar med total R >= 0, samma tröskel som streaken
      sumR: 0,            // summan av de dagar som räknats in här
      bestDay: null,      // null = ingen dag spelad än, till skillnad från 0R
      maxStreak: 0,
      choices: {
        long: { n: 0, wins: 0, sumR: 0 },
        short: { n: 0, wins: 0, sumR: 0 },
        pass: { n: 0, wins: 0, sumR: 0 },
      },
      stops: emptyStopStats(),
      winLoss: emptyWinLoss(),
      categories: {},
    };
  }

  // sumR hålls skild från state.totalR med flit. totalR är livstidssumman och
  // överlever pruneDays; sumR täcker exakt de dagar som ligger i stats. För en
  // spelare som migrerar från v2 skiljer de sig — då är sumR/days rätt snitt
  // och totalR/days fel, eftersom bortstädade dagar finns i den ena men inte
  // den andra.
  function recordDay(stats, rounds, streak) {
    const total = dayR({ rounds });
    stats.days += 1;
    stats.sumR = addR(stats.sumR, total);
    if (total >= 0) stats.positiveDays += 1;
    if (stats.bestDay === null || total > stats.bestDay) stats.bestDay = total;
    stats.maxStreak = Math.max(stats.maxStreak, streak || 0);
    const stops = ensureStopStats(stats);
    const winLoss = ensureWinLoss(stats);
    const categories = ensureCategories(stats);

    for (const round of rounds) {
      const choice = stats.choices[round.choice];
      if (!choice) continue;                     // okänt val i gammal data
      choice.n += 1;
      choice.sumR = addR(choice.sumR, round.r);
      if (round.r > 0) choice.wins += 1;
      if (round.choice !== "pass") {
        if (round.r > 0) {
          winLoss.wins += 1;
          winLoss.sumWinR = addR(winLoss.sumWinR, round.r);
        } else if (round.r < 0) {
          winLoss.losses += 1;
          winLoss.sumLossR = addR(winLoss.sumLossR, round.r);
        }
        const stopKey = String(round.stopPct);
        const stop = stops[stopKey];
        if (stop) {
          stop.n += 1;
          stop.sumR = addR(stop.sumR, round.r);
          if (round.r > 0) stop.wins += 1;
          if (round.stopped === true) stop.stopped += 1;
        }
        if (typeof round.category === "string" && round.category) {
          const cat = categories[round.category] || { n: 0, wins: 0, sumR: 0 };
          cat.n += 1;
          cat.sumR = addR(cat.sumR, round.r);
          if (round.r > 0) cat.wins += 1;
          categories[round.category] = cat;
        }
      }
    }
    return stats;
  }

  function winLossFromDays(days, roundsPerDay) {
    const wl = emptyWinLoss();
    const keys = Object.keys(days || {}).map(Number).sort((a, b) => a - b);
    for (const key of keys) {
      const day = days[key];
      if (!day || !Array.isArray(day.rounds) || day.rounds.length < roundsPerDay) continue;
      for (const round of day.rounds) {
        if (round.choice === "pass") continue;
        if (round.r > 0) {
          wl.wins += 1;
          wl.sumWinR = addR(wl.sumWinR, round.r);
        } else if (round.r < 0) {
          wl.losses += 1;
          wl.sumLossR = addR(wl.sumLossR, round.r);
        }
      }
    }
    return wl;
  }

  function categoriesFromDays(days, roundsPerDay) {
    const categories = {};
    const keys = Object.keys(days || {}).map(Number).sort((a, b) => a - b);
    for (const key of keys) {
      const day = days[key];
      if (!day || !Array.isArray(day.rounds) || day.rounds.length < roundsPerDay) continue;
      for (const round of day.rounds) {
        if (round.choice === "pass") continue;
        if (typeof round.category !== "string" || !round.category) continue;
        const cat = categories[round.category] || { n: 0, wins: 0, sumR: 0 };
        cat.n += 1;
        cat.sumR = addR(cat.sumR, round.r);
        if (round.r > 0) cat.wins += 1;
        categories[round.category] = cat;
      }
    }
    return categories;
  }

  function stopsFromDays(days, roundsPerDay) {
    const stops = emptyStopStats();
    const keys = Object.keys(days || {}).map(Number).sort((a, b) => a - b);
    for (const key of keys) {
      const day = days[key];
      if (!day || !Array.isArray(day.rounds) || day.rounds.length < roundsPerDay) continue;
      for (const round of day.rounds) {
        if (round.choice === "pass") continue;
        const stop = stops[String(round.stopPct)];
        if (!stop) continue;
        stop.n += 1;
        stop.sumR = addR(stop.sumR, round.r);
        if (round.r > 0) stop.wins += 1;
        if (round.stopped === true) stop.stopped += 1;
      }
    }
    return stops;
  }

  // Migrering v2 → v3: bygg upp statistiken ur de dagar som råkar finnas kvar.
  // Ofullständig för den som spelat mer än KEEP_DAYS dagar — det är accepterat,
  // alternativet är att börja på noll för alla befintliga spelare.
  function statsFromDays(days, roundsPerDay) {
    const stats = emptyStats();
    const keys = Object.keys(days || {}).map(Number).sort((a, b) => a - b);
    for (const key of keys) {
      const day = days[key];
      if (day && Array.isArray(day.rounds) && day.rounds.length >= roundsPerDay) {
        recordDay(stats, day.rounds, 0);
      }
    }
    return stats;
  }

  // v3 kan ha bokfört exakt noll som en förlust. Rätta de dagar som fortfarande
  // finns kvar och behåll livstidsvärden som inte går att härleda ur historiken.
  function repairZeroDays(state) {
    let repaired = 0, streak = 0, previous = null;
    for (const number of Object.keys(state.days).map(Number).sort((a, b) => a - b)) {
      const day = state.days[number];
      if (day.rounds.length !== ROUNDS) continue;
      const total = dayR(day);
      if (total === 0 && day.rounds.reduce((sum, round) => sum + round.r, 0) < 0) repaired++;
      streak = total >= 0 ? (previous === number - 1 ? streak : 0) + 1 : 0;
      previous = number;
      if (repaired) {
        state.stats.maxStreak = Math.max(state.stats.maxStreak, streak);
        if (state.lastPlayedDay === number - 1) state.streak = Math.max(state.streak, streak);
      }
    }
    state.stats.positiveDays = Math.min(state.stats.days, state.stats.positiveDays + repaired);
    if (state.stats.bestDay !== null) state.stats.bestDay = centsR(state.stats.bestDay) / 100;
  }

  // Anropas på det senast lästa tillståndet medan fliken äger skrivlåset.
  function recordRound(state, dayIndex, index, round) {
    const number = dayIndex + 1;
    const day = state.days[number] || { rounds: [] };
    if (index !== day.rounds.length || index >= ROUNDS) return false;
    state.days[number] = day;
    day.rounds.push(round);
    if (day.rounds.length === ROUNDS) {
      const total = dayR(day);
      state.totalR = addR(state.totalR, total);
      state.streak = total >= 0 ? (state.lastPlayedDay === dayIndex - 1 ? state.streak : 0) + 1 : 0;
      state.lastPlayedDay = dayIndex;
      recordDay(state.stats, day.rounds, state.streak);
    }
    return true;
  }

  // Härledda tal för statistikpanelen. Håller divisionerna på ett ställe så att
  // 0 spelade dagar aldrig blir NaN i UI:t.
  function statsSummary(stats) {
    const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);
    const wl = isObject(stats.winLoss) ? stats.winLoss : emptyWinLoss();
    const avgWinR = wl.wins ? wl.sumWinR / wl.wins : 0;
    const avgLossR = wl.losses ? wl.sumLossR / wl.losses : 0;
    const profitFactor = wl.sumLossR < 0 ? wl.sumWinR / Math.abs(wl.sumLossR) : null;
    const summary = {
      days: stats.days,
      positiveDays: stats.positiveDays,
      positivePct: pct(stats.positiveDays, stats.days),
      avgR: stats.days ? stats.sumR / stats.days : 0,
      bestDay: stats.bestDay,
      maxStreak: stats.maxStreak,
      wins: wl.wins,
      losses: wl.losses,
      avgWinR,
      avgLossR,
      profitFactor,
      choices: {},
      stops: {},
      categories: {},
    };
    for (const [name, choice] of Object.entries(stats.choices)) {
      summary.choices[name] = {
        n: choice.n,
        winPct: pct(choice.wins, choice.n),
        avgR: choice.n ? choice.sumR / choice.n : 0,
      };
    }
    const stops = isObject(stats.stops) ? stats.stops : emptyStopStats();
    for (const level of STOP_LEVELS) {
      const key = String(level);
      const stop = isObject(stops[key]) ? stops[key] : { n: 0, wins: 0, stopped: 0, sumR: 0 };
      summary.stops[key] = {
        n: stop.n,
        winPct: pct(stop.wins, stop.n),
        stoppedPct: pct(stop.stopped, stop.n),
        avgR: stop.n ? stop.sumR / stop.n : 0,
      };
    }
    const cats = isObject(stats.categories) ? stats.categories : {};
    for (const [name, cat] of Object.entries(cats)) {
      if (!isObject(cat) || !cat.n) continue;
      summary.categories[name] = {
        n: cat.n,
        winPct: pct(cat.wins, cat.n),
        avgR: cat.sumR / cat.n,
      };
    }
    return summary;
  }

  // Streaken ska visas som noll så snart en hel dag missats, inte först när
  // nästa dag spelas klart. Beräknas vid visning utan att förstöra sparningen
  // om enhetens klocka tillfälligt råkar stå fel.
  function visibleStreak(streak, lastPlayedDay, todayIndex) {
    const current = Number.isInteger(streak) && streak > 0 ? streak : 0;
    // Äldre state (före lastPlayedDay) har ingen dag att jämföra med — behåll
    // streaken i stället för att nollställa den vid uppgraderingen.
    if (!Number.isInteger(lastPlayedDay)) return current;
    if (lastPlayedDay < todayIndex - 1) return 0;
    return current;
  }

  function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  function isNonNegInt(value) {
    return Number.isInteger(value) && value >= 0;
  }

  // localStorage är extern indata. En avbruten äldre migrering, ett tillägg eller
  // manuell redigering ska inte kunna göra hela appen oanvändbar vid uppstart.
  function sanitizeStoredState(raw) {
    if (!isObject(raw)) return {};
    const state = { ...raw };
    if (!isObject(state.days)) state.days = {};
    else {
      const cleanDays = {};
      for (const [key, day] of Object.entries(state.days)) {
        if (!/^[1-9]\d*$/.test(key) || !isObject(day) || !Array.isArray(day.rounds)) continue;
        if (!day.rounds.every((round) =>
          isObject(round) && ["long", "short", "pass"].includes(round.choice) &&
          Number.isFinite(round.r))) continue;
        const cleanRounds = day.rounds.map((round) => {
          const item = { ...round };
          if (item.stopPct !== undefined && (!Number.isFinite(item.stopPct) || item.stopPct <= 0)) {
            delete item.stopPct;
          }
          if (item.stopped !== undefined && typeof item.stopped !== "boolean") {
            delete item.stopped;
          }
          if (item.category !== undefined &&
              !(typeof item.category === "string" && item.category.length > 0 && item.category.length <= 32)) {
            delete item.category;
          }
          return item;
        });
        const cleanDay = { ...day, rounds: cleanRounds };
        if (cleanDay.submitted !== undefined && typeof cleanDay.submitted !== "boolean") {
          delete cleanDay.submitted;
        }
        cleanDays[key] = cleanDay;
      }
      state.days = cleanDays;
    }
    if (!Number.isFinite(state.totalR)) state.totalR = 0;
    if (!isNonNegInt(state.streak)) state.streak = 0;
    if (state.lastPlayedDay !== undefined && !isNonNegInt(state.lastPlayedDay))
      delete state.lastPlayedDay;
    if (state.playerId !== undefined &&
        !(typeof state.playerId === "string" && UUID.test(state.playerId)))
      delete state.playerId;
    else if (state.playerId !== undefined)
      state.playerId = state.playerId.toLowerCase();   // servern jämför gemener
    if (state.playerName !== undefined &&
        !(typeof state.playerName === "string" && state.playerName.trim().length <= 20 &&
          state.playerName.trim().length > 0))
      delete state.playerName;

    const validChoice = (choice) => isObject(choice) &&
      isNonNegInt(choice.n) && isNonNegInt(choice.wins) && choice.wins <= choice.n &&
      Number.isFinite(choice.sumR);
    const validStop = (stop) => isObject(stop) &&
      isNonNegInt(stop.n) && isNonNegInt(stop.wins) && isNonNegInt(stop.stopped) &&
      stop.wins <= stop.n && stop.stopped <= stop.n && Number.isFinite(stop.sumR);
    const validWinLoss = (wl) => isObject(wl) &&
      isNonNegInt(wl.wins) && isNonNegInt(wl.losses) &&
      Number.isFinite(wl.sumWinR) && wl.sumWinR >= 0 &&
      Number.isFinite(wl.sumLossR) && wl.sumLossR <= 0;
    const validStats = isObject(state.stats) && isObject(state.stats.choices) &&
      isNonNegInt(state.stats.days) && isNonNegInt(state.stats.positiveDays) &&
      state.stats.positiveDays <= state.stats.days &&
      Number.isFinite(state.stats.sumR) && isNonNegInt(state.stats.maxStreak) &&
      (state.stats.bestDay === null || Number.isFinite(state.stats.bestDay)) &&
      ["long", "short", "pass"].every((name) => validChoice(state.stats.choices[name]));
    if (state.stats !== undefined && !validStats) delete state.stats;
    else if (validStats) {
      const upgraded = { ...state.stats };
      const hasValidStops = isObject(upgraded.stops) &&
        STOP_LEVELS.every((level) => validStop(upgraded.stops[String(level)]));
      if (!hasValidStops) {
        // Äldre v4-sparning saknar stoppstatistik — fyll i från sparade dagar
        // utan att kassera spelarens befintliga livstidsstatistik.
        upgraded.stops = stopsFromDays(state.days, ROUNDS);
      }
      if (!validWinLoss(upgraded.winLoss)) {
        upgraded.winLoss = winLossFromDays(state.days, ROUNDS);
      }
      if (!isObject(upgraded.categories)) {
        upgraded.categories = categoriesFromDays(state.days, ROUNDS);
      } else {
        upgraded.categories = Object.fromEntries(
          Object.entries(upgraded.categories).filter(([k, v]) =>
            typeof k === "string" && k.length > 0 && k.length <= 32 && validChoice(v))
        );
      }
      state.stats = upgraded;
    }
    if (state.colorblind !== undefined && typeof state.colorblind !== "boolean") {
      delete state.colorblind;
    }
    if (state.logScale !== undefined && typeof state.logScale !== "boolean") {
      delete state.logScale;
    }
    return state;
  }

  const api = {
    EPOCH_DAYS, ROUNDS, TOTAL_PUZZLES, DAYS_OF_CONTENT, ENTRY, MAX_R, STOP_LEVELS,
    PUZZLE_VERSION, PUZZLE_SERIES,
    stockholmDayIndex, msUntilStockholmMidnight, practicePool,
    puzzleFileIndex, puzzleLocation, puzzleUrl, validatePuzzle,
    sma, priceBounds, computeR,
    centsR, dayR, addR, emptyStats, emptyStopStats, emptyWinLoss,
    recordDay, recordRound, repairZeroDays,
    statsFromDays, statsSummary, visibleStreak, sanitizeStoredState,
  };

  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ChartleGame = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
