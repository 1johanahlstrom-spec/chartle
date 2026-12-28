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

  // Punktdecimaler i R-tal bevaras konsekvent i hela appen och testerna (+10.0R, 0.0R).
  function fmtR(r) {
    const raw = centsR(r);
    const cents = raw === 0 ? 0 : raw;
    return (cents > 0 ? "+" : "") + (cents / 100).toFixed(cents % 10 ? 2 : 1) + "R";
  }

  function round1(value) {
    const rounded = Math.round(value * 10) / 10;
    return rounded === 0 ? 0 : rounded;
  }

  function round2(value) {
    const rounded = Math.round(value * 100) / 100;
    return rounded === 0 ? 0 : rounded;
  }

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

  // --- Volatilitetskontext (strikt kausal: enbart 0..puzzle.visible-1) -------
  // Ger spelaren ADR(20) och ATR(14) i procent av stängningskursen (100) före
  // beslut — aldrig framtida candles — så stoppnivån kan vägas mot dagsrörelsen.
  function visibleVolatility(puzzle, stopPct = 5) {
    const visible = puzzle.visible;
    const h = puzzle.h.slice(0, visible);
    const l = puzzle.l.slice(0, visible);
    const c = puzzle.c.slice(0, visible);

    const adrWindow = Math.min(20, visible);
    let adrSum = 0;
    let adrCount = 0;
    for (let i = visible - adrWindow; i < visible; i++) {
      if (l[i] > 0) {
        adrSum += ((h[i] / l[i]) - 1) * 100;
        adrCount++;
      }
    }
    const adr20Pct = adrCount > 0 ? round2(adrSum / adrCount) : 0;

    // Wilders ATR(14) på de synliga candlesen.
    const tr = new Array(visible);
    tr[0] = h[0] - l[0];
    for (let i = 1; i < visible; i++) {
      tr[i] = Math.max(
        h[i] - l[i],
        Math.abs(h[i] - c[i - 1]),
        Math.abs(l[i] - c[i - 1]),
      );
    }
    const atrPeriod = 14;
    let atrVal = 0;
    if (visible > atrPeriod) {
      let seed = 0;
      for (let i = 1; i <= atrPeriod; i++) seed += tr[i];
      atrVal = seed / atrPeriod;
      for (let i = atrPeriod + 1; i < visible; i++) {
        atrVal = (atrVal * (atrPeriod - 1) + tr[i]) / atrPeriod;
      }
    } else if (visible > 1) {
      let sum = 0;
      for (let i = 1; i < visible; i++) sum += tr[i];
      atrVal = sum / (visible - 1);
    } else {
      atrVal = tr[0] || 0;
    }
    const lastClose = c[visible - 1] > 0 ? c[visible - 1] : ENTRY;
    const atr14Pct = round2((atrVal / lastClose) * 100);

    const validStop = Number.isFinite(stopPct) && stopPct > 0 ? stopPct : 5;
    const stopToAtr = atr14Pct > 0 ? round2(validStop / atr14Pct) : null;
    const stopToAdr = adr20Pct > 0 ? round2(validStop / adr20Pct) : null;
    const tightWarning = Boolean(
      (stopToAtr !== null && stopToAtr < 1) ||
      (stopToAtr === null && stopToAdr !== null && stopToAdr < 1)
    );

    return { atr14Pct, adr20Pct, stopToAtr, stopToAdr, tightWarning };
  }

  // --- Historisk marknadsregim (1962–2024, utan att ändra pussel-JSON) ------
  function historicalEra(decisionDate, category = "") {
    if (typeof decisionDate !== "string") return null;
    const match = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(decisionDate.trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (!Number.isInteger(year) || month < 1 || month > 12) return null;
    const ym = year * 100 + month;

    if (ym <= 196208) return { label: "Kennedy-kraschen", period: "1962" };
    if (ym <= 196812) return { label: "60-talets Go-Go-marknad", period: "1962–1968" };
    if (ym <= 197006) return { label: "1969–70 års nedgång", period: "1969–1970" };
    if (ym <= 197212) return { label: "Nifty Fifty-eran", period: "1970–1972" };
    if (ym <= 197412) return { label: "Oljekrisen & björnmarknaden", period: "1973–1974" };
    if (ym <= 197912) return { label: "Stagflationsåren", period: "1975–1979" };
    if (ym <= 198208) return { label: "Volcker-chocken", period: "1980–1982" };
    if (ym <= 198709) return { label: "80-talets tjurmarknad", period: "1982–1987" };
    if (ym <= 198712) return { label: "Black Monday-kraschen", period: "1987" };
    if (ym <= 199006) return { label: "Sena 80-talets återhämtning", period: "1988–1990" };
    if (ym <= 199103) return { label: "Gulfkriget & 90-talsrecessionen", period: "1990–1991" };
    if (ym <= 199712) return { label: "90-talets tjurmarknad", period: "1991–1997" };
    if (ym <= 200003) return { label: "IT-bubblans uppgång", period: "1998–2000" };
    if (ym <= 200210) return { label: "IT-kraschen", period: "2000–2002" };
    if (ym <= 200710) return { label: "00-talets uppgångsfas", period: "2003–2007" };
    if (ym <= 200903) return { label: "Finanskrisen", period: "2007–2009" };
    if (ym <= 201412) return { label: "QE-återhämtningen", period: "2009–2014" };
    if (ym <= 201912) return { label: "Lågräntemarknaden", period: "2015–2019" };
    if (ym <= 202004) return { label: "Coronakraschen", period: "2020" };
    if (ym <= 202012) return { label: "Corona-återhämtningen", period: "2020" };
    if (ym <= 202111) {
      const label = (category === "parabolic" || category === "momentum")
        ? "Meme- & tillväxtrallyt"
        : "Stimulansmarknaden 2021";
      return { label, period: "2021" };
    }
    if (ym <= 202212) return { label: "Räntechocken 2022", period: "2022" };
    if (ym <= 202412) return { label: "AI- & storbolagsrallyt", period: "2023–2024" };
    return { label: "Nutida marknad", period: String(year) };
  }

  // --- Rundanalys: MFE/MAE, stopp-facit och taktisk återkoppling -------------
  function stopMatrix(puzzle) {
    const hindsight = { long: {}, short: {}, pass: 0 };
    for (const level of STOP_LEVELS) {
      hindsight.long[level] = centsR(computeR(puzzle, "long", level).r) / 100;
      hindsight.short[level] = centsR(computeR(puzzle, "short", level).r) / 100;
    }
    return hindsight;
  }

  function bestHindsightOption(hindsight) {
    // Ordning för tie-break vid exakt lika R (t.ex. +10R-taket): hellre 5% > 8% > 2%.
    const stopOrder = [5, 8, 2];
    let best = { choice: "pass", stopPct: null, r: 0 };
    for (const side of ["long", "short"]) {
      for (const lvl of stopOrder) {
        const r = hindsight[side][lvl];
        if (r > best.r) best = { choice: side, stopPct: lvl, r };
      }
    }
    return best;
  }

  function analyzeRound(puzzle, choice, stopPct = 5, meta = null) {
    const outcome = computeR(puzzle, choice, stopPct);
    const hindsight = stopMatrix(puzzle);
    const bestAlt = bestHindsightOption(hindsight);
    const lastIdx = puzzle.c.length - 1;
    const lastClose = puzzle.c[lastIdx];
    const full10dPct = round1(lastClose - ENTRY);
    const era = meta ? historicalEra(meta.decision, meta.category) : null;

    let mfeIndex = puzzle.visible;
    let mfePrice = ENTRY;
    let maeIndex = puzzle.visible;
    let maePrice = ENTRY;
    let mfePct = 0;
    let maePct = 0;
    let mfeR = 0;
    let maeR = 0;

    if (choice === "pass") {
      let maxHigh = -Infinity;
      let minLow = Infinity;
      for (let i = puzzle.visible; i <= lastIdx; i++) {
        if (puzzle.h[i] > maxHigh) { maxHigh = puzzle.h[i]; mfeIndex = i; }
        if (puzzle.l[i] < minLow) { minLow = puzzle.l[i]; maeIndex = i; }
      }
      mfePrice = round2(maxHigh);
      maePrice = round2(minLow);
      mfePct = round2(Math.max(0, maxHigh - ENTRY));
      maePct = round2(Math.min(0, minLow - ENTRY));
      mfeR = 0;
      maeR = 0;
    } else {
      const sign = choice === "long" ? 1 : -1;
      const stopLevel = ENTRY - sign * stopPct;
      const endIdx = outcome.exitIndex;
      let bestFavMove = -Infinity;
      let worstAdvMove = Infinity;
      let bestFavPrice = ENTRY;
      let worstAdvPrice = ENTRY;

      for (let i = puzzle.visible; i <= endIdx; i++) {
        let favP;
        let advP;
        if (i === endIdx && outcome.reason === "gap") {
          favP = puzzle.o[i];
          advP = puzzle.o[i];
        } else if (i === endIdx && outcome.reason === "stop") {
          // Intradagsordning mellan high och low är okänd på stoppdagen;
          // använd open som konservativ gynnande kurs och stopLevel som sämsta.
          favP = choice === "long"
            ? Math.max(puzzle.o[i], stopLevel)
            : Math.min(puzzle.o[i], stopLevel);
          advP = stopLevel;
        } else {
          favP = choice === "long" ? puzzle.h[i] : puzzle.l[i];
          advP = choice === "long" ? puzzle.l[i] : puzzle.h[i];
        }
        const favMove = sign * (favP - ENTRY);
        const advMove = sign * (advP - ENTRY);
        if (favMove > bestFavMove) {
          bestFavMove = favMove;
          bestFavPrice = favP;
          mfeIndex = i;
        }
        if (advMove < worstAdvMove) {
          worstAdvMove = advMove;
          worstAdvPrice = advP;
          maeIndex = i;
        }
      }

      mfePrice = round2(bestFavPrice);
      maePrice = round2(worstAdvPrice);
      mfePct = round2(Math.max(0, bestFavMove));
      maePct = round2(Math.min(0, worstAdvMove));
      mfeR = round2(mfePct / stopPct);
      maeR = round2(maePct / stopPct);
    }

    const dirLabel = (c) => (c === "long" ? "Long" : c === "short" ? "Short" : "Avstå");
    const fmtAlt = (alt) => (alt.choice === "pass" ? "Avstå" : `${dirLabel(alt.choice)} ${alt.stopPct} %`);

    // Kontrollera om ett bredare stopp på samma sida hade överlevt och gett vinst.
    let bestWider = null;
    if (choice !== "pass") {
      for (const lvl of STOP_LEVELS) {
        if (lvl > stopPct) {
          const altR = hindsight[choice][lvl];
          if (bestWider === null || altR > bestWider.r) bestWider = { stopPct: lvl, r: altR };
        }
      }
    }

    const sign = choice === "long" ? 1 : choice === "short" ? -1 : 0;
    const endMoveInChoiceDir = sign * (lastClose - ENTRY);
    const wickedOut = Boolean(
      choice !== "pass" &&
      outcome.stopped &&
      endMoveInChoiceDir >= stopPct &&
      ((bestWider && bestWider.r >= 0.5) || endMoveInChoiceDir >= stopPct * 1.5)
    );

    const l5 = hindsight.long[5];
    const s5 = hindsight.short[5];
    const bothLost5 = l5 < 0 && s5 < 0;
    const passSave = Boolean(
      choice === "pass" && (
        (l5 <= 0 && s5 <= 0 && (l5 < 0 || s5 < 0)) ||
        Math.max(l5, s5) <= 0.25
      )
    );

    // Taktisk bedömning (verdict) på idiomatisk svenska.
    let verdict;
    if (choice === "pass") {
      if (bothLost5) {
        verdict = {
          code: "pass_trap",
          label: "Undvek fälla",
          detail: "Både Long 5 % och Short 5 % slutade på minus — stark disciplin.",
          tone: "win",
        };
      } else if (passSave) {
        verdict = {
          code: "pass_chop",
          label: "Disciplinerat avstå",
          detail: "Skvalpigt eller stillastående läge — varken Long eller Short med 5 % stopp gav över +0.25R.",
          tone: "neutral",
        };
      } else if (bestAlt.r >= 2) {
        verdict = {
          code: "pass_missed",
          label: "Missad rörelse",
          detail: `Kapitalet skyddades, men ${fmtAlt(bestAlt)} hade gett ${fmtR(bestAlt.r)}.`,
          tone: "neutral",
        };
      } else {
        verdict = {
          code: "pass_ok",
          label: "Avstod",
          detail: `Du stod utanför. Bästa alternativet var ${fmtAlt(bestAlt)} (${fmtR(bestAlt.r)}).`,
          tone: "neutral",
        };
      }
    } else {
      const r = centsR(outcome.r) / 100;
      const sameSideBest = STOP_LEVELS
        .map((lvl) => ({ stopPct: lvl, r: hindsight[choice][lvl] }))
        .sort((a, b) => b.r - a.r)[0];

      if (r >= MAX_R) {
        verdict = {
          code: "cap_win",
          label: "Fullträff (+10R-taket)",
          detail: outcome.rawR > MAX_R
            ? `Maxpoäng! Okappat utfall var ${fmtR(outcome.rawR)}.`
            : "Maxpoäng! Prickade rundans fulla poängtak.",
          tone: "win",
        };
      } else if (r >= 2.5) {
        const giveback = mfeR - r >= 1.5
          ? ` Toppade på ${fmtR(mfeR)} under perioden.`
          : "";
        verdict = {
          code: "big_win",
          label: "Skarp entry",
          detail: `Stark risk/reward med ${stopPct} % stopp.${giveback}`,
          tone: "win",
        };
      } else if (r > 0) {
        let detail = `Vinst med ${stopPct} % stopp (topp ${fmtR(mfeR)}, botten ${fmtR(maeR)}).`;
        if (mfeR - r >= 1.5) {
          detail = `Vinst till slut, men affären var uppe på ${fmtR(mfeR)} innan den gav tillbaka.`;
        } else if (sameSideBest && sameSideBest.stopPct !== stopPct && sameSideBest.r - r >= 1.5) {
          detail = `Rätt håll! Ett ${sameSideBest.stopPct} %-stopp hade gett ${fmtR(sameSideBest.r)}.`;
        }
        verdict = {
          code: "win",
          label: "Vinnande affär",
          detail,
          tone: "win",
        };
      } else if (r === 0) {
        verdict = {
          code: "flat",
          label: "Oförändrad",
          detail: "Kursen stängde exakt på entry 100 efter tio dagar.",
          tone: "neutral",
        };
      } else if (outcome.reason === "gap") {
        const widerNote = bestWider && bestWider.r > 0
          ? ` ${bestWider.stopPct} % stopp hade överlevt och gett ${fmtR(bestWider.r)}.`
          : "";
        verdict = {
          code: "gap_stop",
          label: wickedOut ? "Gap-stoppad före vändning" : "Gap förbi stopp",
          detail: `Öppningsgapet gav slippage utöver -1.0R (${fmtR(r)}).${widerNote}`,
          tone: "loss",
        };
      } else if (wickedOut) {
        const detail = bestWider && bestWider.r > 0
          ? `Rätt riktning, men ${stopPct} %-stoppet klipptes. ${bestWider.stopPct} % hade gett ${fmtR(bestWider.r)}.`
          : `Rätt riktning till slut (${full10dPct > 0 ? "+" : ""}${full10dPct} % på 10d), men stoppet på ${stopPct} % träffades först.`;
        verdict = {
          code: "wicked_out",
          label: "För tajt stopp",
          detail,
          tone: "warn",
        };
      } else if (outcome.stopped) {
        if (mfeR >= 1) {
          verdict = {
            code: "reversed_stop",
            label: "Vände mot dig",
            detail: `Affären var uppe på ${fmtR(mfeR)} innan den vände ner i stoppet.`,
            tone: "loss",
          };
        } else if (-endMoveInChoiceDir >= stopPct * 1.5) {
          verdict = {
            code: "stop_saved",
            label: "Stoppet gjorde sitt jobb",
            detail: `Kursen rörde sig ${Math.abs(full10dPct)} % emot dig på 10d — stoppet begränsade skadan.`,
            tone: "loss",
          };
        } else {
          verdict = {
            code: "stopped",
            label: "Utstoppad",
            detail: `Stoppet träffades. Bästa alternativet var ${fmtAlt(bestAlt)} (${fmtR(bestAlt.r)}).`,
            tone: "loss",
          };
        }
      } else {
        verdict = {
          code: "loss_close",
          label: "Kontrollerad förlust",
          detail: `Stoppet höll men kursen stängde emot dig (${fmtR(r)}).`,
          tone: "loss",
        };
      }
    }

    return {
      mfeR, mfePct, mfeIndex, mfePrice,
      maeR, maePct, maeIndex, maePrice,
      full10dPct, wickedOut, passSave,
      hindsight, bestAlt, verdict, era,
    };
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

  function emptyMilestones() {
    return {
      bestRound: 0,
      passSaves: 0,
      beatBenchmarkDays: 0,
      perfectDays: 0,
      maxDrawdownR: 0,
      cumR: 0,
      peakR: 0,
      unlockedBadges: [],
    };
  }

  function ensureMilestones(stats) {
    if (!isObject(stats.milestones)) stats.milestones = emptyMilestones();
    else {
      const m = stats.milestones;
      if (!Number.isFinite(m.bestRound)) m.bestRound = 0;
      if (!isNonNegInt(m.passSaves)) m.passSaves = 0;
      if (!isNonNegInt(m.beatBenchmarkDays)) m.beatBenchmarkDays = 0;
      if (!isNonNegInt(m.perfectDays)) m.perfectDays = 0;
      if (!Number.isFinite(m.maxDrawdownR) || m.maxDrawdownR > 0) m.maxDrawdownR = 0;
      if (!Number.isFinite(m.cumR)) m.cumR = 0;
      if (!Number.isFinite(m.peakR) || m.peakR < 0) m.peakR = 0;
      if (!Array.isArray(m.unlockedBadges)) m.unlockedBadges = [];
    }
    return stats.milestones;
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
      milestones: emptyMilestones(),
    };
  }

  function emptyState() {
    return {
      v: 4,
      days: {},
      totalR: 0,
      streak: 0,
      stats: emptyStats(),
      theme: "dark",
      sound: true,
      indicators: { bb: false, sr: false, rsi: false },
      onboardingDismissed: false,
      survivalBest: { rounds: 0, totalR: 0 },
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
    const milestones = ensureMilestones(stats);

    milestones.cumR = addR(milestones.cumR, total);
    milestones.peakR = Math.max(milestones.peakR, milestones.cumR);
    milestones.maxDrawdownR = Math.min(milestones.maxDrawdownR, addR(milestones.cumR, -milestones.peakR));

    if (rounds.length > 0 && rounds.every((round) => round.r >= 0) && total >= 3) {
      milestones.perfectDays += 1;
    }
    if (rounds.length > 0 && rounds.every((round) => Number.isFinite(round.long5R))) {
      const long5Sum = rounds.reduce((sum, round) => addR(sum, round.long5R), 0);
      if (addR(total, -long5Sum) >= 3) milestones.beatBenchmarkDays += 1;
    }

    for (const round of rounds) {
      const roundedR = centsR(round.r) / 100;
      if (roundedR > milestones.bestRound) milestones.bestRound = roundedR;
      if (round.choice === "pass" && round.passSave === true) {
        milestones.passSaves += 1;
      }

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

  function milestonesFromDays(days, roundsPerDay) {
    const m = emptyMilestones();
    const keys = Object.keys(days || {}).map(Number).sort((a, b) => a - b);
    for (const key of keys) {
      const day = days[key];
      if (!day || !Array.isArray(day.rounds) || day.rounds.length < roundsPerDay) continue;
      const total = dayR(day);
      m.cumR = addR(m.cumR, total);
      m.peakR = Math.max(m.peakR, m.cumR);
      m.maxDrawdownR = Math.min(m.maxDrawdownR, addR(m.cumR, -m.peakR));
      if (day.rounds.every((round) => round.r >= 0) && total >= 3) m.perfectDays += 1;
      if (day.rounds.every((round) => Number.isFinite(round.long5R))) {
        const long5Sum = day.rounds.reduce((sum, round) => addR(sum, round.long5R), 0);
        if (addR(total, -long5Sum) >= 3) m.beatBenchmarkDays += 1;
      }
      for (const round of day.rounds) {
        const r = centsR(round.r) / 100;
        if (r > m.bestRound) m.bestRound = r;
        if (round.choice === "pass" && round.passSave === true) m.passSaves += 1;
      }
    }
    return m;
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
  function statsFromDays(days, roundsPerDay = ROUNDS) {
    const stats = emptyStats();
    const keys = Object.keys(days || {}).map(Number).sort((a, b) => a - b);
    let streak = 0;
    let prevKey = null;
    for (const key of keys) {
      const day = days[key];
      if (day && Array.isArray(day.rounds) && day.rounds.length >= roundsPerDay) {
        const total = dayR(day);
        streak = total >= 0 ? (prevKey === key - 1 ? streak + 1 : 1) : 0;
        prevKey = key;
        recordDay(stats, day.rounds, streak);
      }
    }
    return stats;
  }

  function recomputeStats(days, roundsPerDay = ROUNDS) {
    return statsFromDays(days, roundsPerDay);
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
      const milestones = ensureMilestones(state.stats);
      const unlocked = evaluateBadges(state).filter((b) => b.unlocked).map((b) => b.id);
      milestones.unlockedBadges = [...new Set([...milestones.unlockedBadges, ...unlocked])];
    }
    return true;
  }

  function drawdownFromDays(days, roundsPerDay = ROUNDS) {
    if (!isObject(days)) return 0;
    const keys = Object.keys(days).map(Number).sort((a, b) => a - b);
    let cum = 0;
    let peak = 0;
    let maxDD = 0;
    for (const key of keys) {
      const day = days[key];
      if (!day || !Array.isArray(day.rounds) || day.rounds.length < roundsPerDay) continue;
      cum = addR(cum, dayR(day));
      if (cum > peak) peak = cum;
      const dd = addR(cum, -peak);
      if (dd < maxDD) maxDD = dd;
    }
    return maxDD;
  }

  // Härledda tal för statistikpanelen. Tar antingen stats-objektet eller hela
  // state (bakåtkompatibelt med befintliga anrop och tester).
  function statsSummary(input, daysArg = null) {
    const isState = isObject(input) && isObject(input.stats) && !Number.isInteger(input.days);
    const stats = isState ? input.stats : (isObject(input) ? input : emptyStats());
    const days = daysArg || (isState && isObject(input.days) ? input.days : null);
    const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);
    const wl = isObject(stats.winLoss) ? stats.winLoss : emptyWinLoss();
    const choices = isObject(stats.choices) ? stats.choices : emptyStats().choices;
    const activeTrades = (choices.long?.n || 0) + (choices.short?.n || 0);
    const netTradeR = addR(choices.long?.sumR || 0, choices.short?.sumR || 0);
    const avgWinR = wl.wins ? wl.sumWinR / wl.wins : 0;
    const avgLossR = wl.losses ? wl.sumLossR / wl.losses : 0;
    const profitFactor = wl.sumLossR < 0 ? wl.sumWinR / Math.abs(wl.sumLossR) : null;
    const expectancyR = activeTrades > 0 ? round2(netTradeR / activeTrades) : 0;
    const storedDD = isObject(stats.milestones) && Number.isFinite(stats.milestones.maxDrawdownR)
      ? Math.min(0, stats.milestones.maxDrawdownR) : 0;
    const daysDD = days ? drawdownFromDays(days, ROUNDS) : 0;
    const maxDrawdownR = round2(Math.min(storedDD, daysDD));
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
      expectancyR,
      maxDrawdownR,
      choices: {},
      stops: {},
      categories: {},
    };
    for (const [name, choice] of Object.entries(choices)) {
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

  // --- Trader-rang, märken & personliga coaching-insikter --------------------
  const TRADER_RANKS = Object.freeze([
    Object.freeze({ tier: 1, title: "Lärling", minScore: 0, minDays: 0 }),
    Object.freeze({ tier: 2, title: "Chartläsare", minScore: 15, minDays: 2 }),
    Object.freeze({ tier: 3, title: "Teknisk analytiker", minScore: 45, minDays: 5 }),
    Object.freeze({ tier: 4, title: "Swingtrader", minScore: 100, minDays: 10 }),
    Object.freeze({ tier: 5, title: "Riskmästare", minScore: 190, minDays: 20 }),
    Object.freeze({ tier: 6, title: "Portföljförvaltare", minScore: 320, minDays: 35 }),
    Object.freeze({ tier: 7, title: "Börslegend", minScore: 500, minDays: 60 }),
  ]);

  function computeTraderRank(state) {
    const safeState = isObject(state) ? state : {};
    const stats = isObject(safeState.stats) ? safeState.stats : emptyStats();
    const summary = statsSummary(safeState);
    const days = stats.days || 0;
    const positiveDays = stats.positiveDays || 0;
    const totalR = Number.isFinite(safeState.totalR) ? safeState.totalR : (stats.sumR || 0);
    const maxStreak = Math.max(stats.maxStreak || 0, Number.isInteger(safeState.streak) ? safeState.streak : 0);
    const activeTrades = (summary.choices.long?.n || 0) + (summary.choices.short?.n || 0);
    const edgeBonus = activeTrades >= 10 && summary.expectancyR > 0
      ? Math.min(80, Math.round(summary.expectancyR * 40)) : 0;
    const score = Math.max(
      0,
      days * 5 + positiveDays * 3 + Math.max(0, Math.round(totalR * 4)) + maxStreak * 6 + edgeBonus,
    );

    let currentIdx = 0;
    for (let i = TRADER_RANKS.length - 1; i >= 0; i--) {
      if (score >= TRADER_RANKS[i].minScore && days >= TRADER_RANKS[i].minDays) {
        currentIdx = i;
        break;
      }
    }
    const cur = TRADER_RANKS[currentIdx];
    const maxTier = TRADER_RANKS.length;
    if (currentIdx === maxTier - 1) {
      return {
        tier: cur.tier,
        maxTier,
        title: cur.title,
        nextTitle: null,
        progressPct: 100,
        nextHint: "Högsta rangen uppnådd!",
        score,
      };
    }

    const next = TRADER_RANKS[currentIdx + 1];
    const scoreSpan = Math.max(1, next.minScore - cur.minScore);
    const daysSpan = Math.max(1, next.minDays - cur.minDays);
    const scoreFrac = Math.min(1, Math.max(0, (score - cur.minScore) / scoreSpan));
    const daysFrac = Math.min(1, Math.max(0, (days - cur.minDays) / daysSpan));
    const progressPct = Math.min(99, Math.max(0, Math.round(((scoreFrac + daysFrac) / 2) * 100)));

    const daysLeft = Math.max(0, next.minDays - days);
    const ptsLeft = Math.max(0, next.minScore - score);
    let nextHint;
    if (daysLeft > 0 && ptsLeft > 0) {
      nextHint = `${daysLeft} ${daysLeft === 1 ? "dag" : "dagar"} och ${ptsLeft} poäng till ${next.title}`;
    } else if (daysLeft > 0) {
      nextHint = `Spela ${daysLeft} ${daysLeft === 1 ? "dag" : "dagar"} till för ${next.title}`;
    } else {
      nextHint = `Samla ${ptsLeft} poäng till för ${next.title}`;
    }

    return {
      tier: cur.tier,
      maxTier,
      title: cur.title,
      nextTitle: next.title,
      progressPct,
      nextHint,
      score,
    };
  }

  function evaluateBadges(state) {
    const safeState = isObject(state) ? state : {};
    const stats = isObject(safeState.stats) ? safeState.stats : emptyStats();
    const days = isObject(safeState.days) ? safeState.days : {};
    const summary = statsSummary(safeState);
    const storedM = isObject(stats.milestones) ? stats.milestones : emptyMilestones();
    const derivedM = milestonesFromDays(days, ROUNDS);

    const bestRound = Math.max(storedM.bestRound || 0, derivedM.bestRound || 0);
    const passSaves = Math.max(storedM.passSaves || 0, derivedM.passSaves || 0);
    const beatBenchmarkDays = Math.max(storedM.beatBenchmarkDays || 0, derivedM.beatBenchmarkDays || 0);
    const perfectDays = Math.max(storedM.perfectDays || 0, derivedM.perfectDays || 0);
    const unlockedSet = new Set(Array.isArray(storedM.unlockedBadges) ? storedM.unlockedBadges : []);

    const maxStreak = Math.max(stats.maxStreak || 0, Number.isInteger(safeState.streak) ? safeState.streak : 0);
    const shortChoice = stats.choices?.short || { n: 0, wins: 0, sumR: 0 };
    const longChoice = stats.choices?.long || { n: 0, wins: 0, sumR: 0 };
    const activeTrades = (longChoice.n || 0) + (shortChoice.n || 0);
    const survivalRounds = safeState.survivalBest?.rounds || 0;

    const defs = [
      {
        id: "first_day",
        icon: "first",
        title: "Första klockan",
        desc: "Spela klart din första Chartle-dag",
        check: (stats.days || 0) >= 1,
      },
      {
        id: "sniper",
        icon: "sniper",
        title: "Sniper",
        desc: "Ta hem minst +5.0R på en enskild runda",
        check: bestRound >= 5,
      },
      {
        id: "cap_hit",
        icon: "cap",
        title: "Takträff",
        desc: "Slå i poängtaket (+10.0R) på en runda",
        check: bestRound >= MAX_R,
      },
      {
        id: "perfect_day",
        icon: "perfect",
        title: "Ren bräda",
        desc: "En dag utan förlustrunda och minst +3.0R",
        check: perfectDays >= 1,
      },
      {
        id: "ice_in_veins",
        icon: "ice",
        title: "Is i magen",
        desc: "Undvik 5 fällor med disciplinerade Avstå-beslut",
        check: passSaves >= 5,
      },
      {
        id: "bear_hunter",
        icon: "bear",
        title: "Björnjägare",
        desc: "Minst 5 vinnande Shorts med positivt snitt",
        check: (shortChoice.wins || 0) >= 5 && (shortChoice.sumR || 0) > 0,
      },
      {
        id: "beat_benchmark",
        icon: "benchmark",
        title: "Bättre än index",
        desc: "Slå Long 5 % med minst +3.0R på en dag",
        check: beatBenchmarkDays >= 1,
      },
      {
        id: "streak_7",
        icon: "streak7",
        title: "Veckosvit",
        desc: "Håll en streak på 7 dagar i rad",
        check: maxStreak >= 7,
      },
      {
        id: "streak_30",
        icon: "streak30",
        title: "Månadsmästare",
        desc: "Håll en streak på 30 dagar i rad",
        check: maxStreak >= 30,
      },
      {
        id: "positive_edge",
        icon: "edge",
        title: "Positiv edge",
        desc: "Positiv expectancy (E > 0) efter minst 25 affärer",
        check: activeTrades >= 25 && summary.expectancyR > 0,
      },
      {
        id: "century",
        icon: "century",
        title: "Hundra affärer",
        desc: "Ta minst 100 aktiva affärer (Long eller Short)",
        check: activeTrades >= 100,
      },
      {
        id: "survivor",
        icon: "survivor",
        title: "Överlevare",
        desc: "Klara minst 5 rundor i Överlevnadsläget",
        check: survivalRounds >= 5,
      },
    ];

    return defs.map(({ id, icon, title, desc, check }) => ({
      id,
      icon,
      title,
      desc,
      unlocked: Boolean(check || unlockedSet.has(id)),
    }));
  }

  const COACHING_CAT_LABEL = {
    momentum: "momentum-namn",
    parabolic: "parabolic-kandidater",
    boring: "stabila tråkbolag",
    decliners: "strukturella förlorare",
    classic: "klassiska blue chips",
    techclassic: "tech-veteraner",
  };

  function coachingInsights(statsOrState, daysArg = null) {
    const summary = statsSummary(statsOrState, daysArg);
    const activeTrades = (summary.choices.long?.n || 0) + (summary.choices.short?.n || 0);
    if (summary.days < 1 || activeTrades < 3) return [];

    const insights = [];

    // 1. Stopp-effektivitet (utstoppning på 2 % eller tydlig vinnarstopp)
    const s2 = summary.stops["2"];
    const s5 = summary.stops["5"];
    if (s2 && s2.n >= 3 && s2.stoppedPct >= 65 && (s2.avgR < 0 || (s5 && s5.n >= 3 && s5.avgR > s2.avgR))) {
      insights.push({
        tone: "warn",
        title: "Tajta 2 %-stopp",
        text: `Du blir utstoppad i ${s2.stoppedPct} % av affärerna med 2 % stopp (snitt ${fmtR(s2.avgR)}). Ge volatila charts mer andrum med 5 % eller 8 %.`,
      });
    } else {
      const qualifiedStops = STOP_LEVELS
        .map((lvl) => ({ lvl, ...summary.stops[String(lvl)] }))
        .filter((s) => s.n >= 3)
        .sort((a, b) => b.avgR - a.avgR);
      if (qualifiedStops.length >= 2 && qualifiedStops[0].avgR - qualifiedStops[qualifiedStops.length - 1].avgR >= 0.5) {
        const best = qualifiedStops[0];
        const worst = qualifiedStops[qualifiedStops.length - 1];
        insights.push({
          tone: best.avgR > 0 ? "win" : "neutral",
          title: `Starkast med ${best.lvl} % stopp`,
          text: `${best.lvl} % ger ${fmtR(best.avgR)} i snitt mot ${fmtR(worst.avgR)} med ${worst.lvl} % stopp.`,
        });
      }
    }

    // 2. Riktningsbalans (Long vs Short)
    const l = summary.choices.long;
    const sh = summary.choices.short;
    if (l && sh && l.n >= 3 && sh.n >= 3 && Math.abs(l.avgR - sh.avgR) >= 0.5) {
      const strong = l.avgR > sh.avgR ? { name: "Long", ...l } : { name: "Short", ...sh };
      const weak = l.avgR > sh.avgR ? { name: "Short", ...sh } : { name: "Long", ...l };
      insights.push({
        tone: strong.avgR > 0 && weak.avgR >= 0 ? "win" : "neutral",
        title: `Tydlig edge på ${strong.name}`,
        text: `${strong.name} snittar ${fmtR(strong.avgR)} (${strong.winPct} % träff) jämfört med ${fmtR(weak.avgR)} på ${weak.name}.`,
      });
    }

    // 3. Bolagstyp-edge
    const cats = Object.entries(summary.categories || {})
      .filter(([, c]) => c.n >= 3)
      .sort((a, b) => b[1].avgR - a[1].avgR);
    if (cats.length >= 2 && cats[0][1].avgR - cats[cats.length - 1][1].avgR >= 0.6) {
      const [bestKey, bestCat] = cats[0];
      const [worstKey, worstCat] = cats[cats.length - 1];
      insights.push({
        tone: bestCat.avgR > 0 ? "win" : "neutral",
        title: "Skarpast i rätt bolagstyp",
        text: `Bäst i ${COACHING_CAT_LABEL[bestKey] || bestKey} (${fmtR(bestCat.avgR)}), tyngre i ${COACHING_CAT_LABEL[worstKey] || worstKey} (${fmtR(worstCat.avgR)}).`,
      });
    }

    // 4. Expectancy / Gap-exponering / Avstå-disciplin
    if (summary.losses >= 5 && summary.avgLossR < -1.25) {
      insights.push({
        tone: "warn",
        title: "Hög gap-exponering",
        text: `Din snittförlust ligger på ${fmtR(summary.avgLossR)} (sämre än -1.0R). Se upp med översträckta charts och gap-risk.`,
      });
    } else if (activeTrades >= 10 && summary.expectancyR >= 0.25) {
      insights.push({
        tone: "win",
        title: "Stabil expectancy",
        text: `Du snittar ${fmtR(summary.expectancyR)} per aktiv affär över ${activeTrades} affärer — en tydlig edge.`,
      });
    } else if ((summary.choices.pass?.n || 0) === 0 && summary.days >= 3) {
      insights.push({
        tone: "neutral",
        title: "Glöm inte Avstå",
        text: "Du har tagit position i varje runda. Att stå utanför i otydliga charts skyddar din expectancy.",
      });
    }

    return insights.slice(0, 2);
  }

  // --- Vän-duell (?c=...) ----------------------------------------------------
  // Genererar en delbar 5-rundors duell ur practicePool så att varken dagens
  // eller kommande 30 dagars Chartle avslöjas.
  function pickDuelPuzzles(todayDay, count = ROUNDS, rng = Math.random) {
    const pool = practicePool(todayDay, null, 30);
    const n = Math.max(1, Math.min(count, pool.length));
    const arr = pool.slice();
    for (let i = 0; i < n; i++) {
      const j = i + Math.floor(rng() * (arr.length - i));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr.slice(0, n);
  }

  function encodeDuelParam(ids) {
    if (!Array.isArray(ids) || ids.length === 0) throw new Error("Duell kräver minst ett pussel");
    return ids.map((id) => puzzleFileIndex(id).toString(36)).join("-");
  }

  function decodeDuelParam(str, expectedCount = ROUNDS) {
    if (typeof str !== "string" || !str.trim()) return null;
    const parts = str.trim().toLowerCase().split(/[-.]/);
    if (parts.length !== expectedCount) return null;
    const ids = [];
    const seen = new Set();
    for (const part of parts) {
      if (!/^[0-9a-z]{1,4}$/.test(part)) return null;
      const val = parseInt(part, 36);
      if (!Number.isInteger(val) || val < 0 || val >= TOTAL_PUZZLES || seen.has(val)) return null;
      seen.add(val);
      ids.push(val);
    }
    return ids;
  }

  function sanitizeChallengerName(name) {
    if (typeof name !== "string") return "";
    return name.replace(/[\u0000-\u001f\u007f]/g, "").trim().replace(/\s+/g, " ").slice(0, 20);
  }

  function buildDuelUrl(baseUrl, ids, targetR = null, challengerName = "") {
    const cleanBase = String(baseUrl || "").split(/[?#]/)[0];
    const params = new URLSearchParams();
    params.set("c", encodeDuelParam(ids));
    if (Number.isFinite(targetR)) {
      const clamped = Math.max(-MAX_R * ROUNDS, Math.min(MAX_R * ROUNDS, targetR));
      params.set("b", (centsR(clamped) / 100).toFixed(2));
    }
    const cleanName = sanitizeChallengerName(challengerName);
    if (cleanName) params.set("by", cleanName);
    return `${cleanBase}?${params.toString()}`;
  }

  function parseDuelQuery(search) {
    const params = new URLSearchParams(search || "");
    const ids = decodeDuelParam(params.get("c"));
    if (!ids) return null;
    let targetR = null;
    if (params.has("b")) {
      const parsed = Number(params.get("b"));
      if (Number.isFinite(parsed) && Math.abs(parsed) <= MAX_R * ROUNDS) {
        targetR = centsR(parsed) / 100;
      }
    }
    const challengerName = sanitizeChallengerName(params.get("by") || "");
    return { ids, targetR, challengerName };
  }

  // --- Överlevnadsläge (?mode=survival) --------------------------------------
  const SURVIVAL_DRAWDOWN_LIMIT = -3.0;
  const SURVIVAL_MAX_CONSECUTIVE_PASS = 2;

  function createSurvivalRun() {
    return {
      rounds: 0,
      totalR: 0,
      peakR: 0,
      drawdownR: 0,
      consecutivePasses: 0,
      alive: true,
      history: [],
    };
  }

  function advanceSurvivalRun(run, roundResult) {
    if (!run || !run.alive) {
      return {
        ...(run || createSurvivalRun()),
        alive: false,
        history: Array.isArray(run?.history) ? run.history.slice() : [],
      };
    }
    const choice = roundResult?.choice;
    if (!["long", "short", "pass"].includes(choice)) throw new Error("Ogiltigt val");
    if (choice === "pass" && run.consecutivePasses >= SURVIVAL_MAX_CONSECUTIVE_PASS) {
      throw new Error("Max antal Avstå i rad uppnått");
    }
    const r = Number.isFinite(roundResult.r) ? centsR(roundResult.r) / 100 : 0;
    const nextTotalR = addR(run.totalR, r);
    const nextPeakR = Math.max(run.peakR, nextTotalR);
    const nextDrawdownR = addR(nextTotalR, -nextPeakR);
    const nextPasses = choice === "pass" ? run.consecutivePasses + 1 : 0;
    const alive = centsR(nextDrawdownR) > centsR(SURVIVAL_DRAWDOWN_LIMIT);
    const entry = {
      choice,
      r,
      ...(Number.isFinite(roundResult.stopPct) ? { stopPct: roundResult.stopPct } : {}),
      ...(typeof roundResult.stopped === "boolean" ? { stopped: roundResult.stopped } : {}),
      ...(typeof roundResult.ticker === "string" ? { ticker: roundResult.ticker } : {}),
      ...(Number.isInteger(roundResult.year) ? { year: roundResult.year } : {}),
      ...(Number.isInteger(roundResult.puzzleIndex) ? { puzzleIndex: roundResult.puzzleIndex } : {}),
    };
    return {
      rounds: alive ? run.rounds + 1 : run.rounds,
      totalR: nextTotalR,
      peakR: nextPeakR,
      drawdownR: nextDrawdownR,
      consecutivePasses: nextPasses,
      alive,
      history: run.history.concat([entry]),
    };
  }

  // --- Delning & rundvalskodning ---------------------------------------------
  function roundEmoji(round, colorblind = false) {
    if (!round || round.choice === "pass") return "⬜";
    if (colorblind) return round.r > 0 ? "🟦" : round.r < 0 ? "🟧" : "⬜";
    return round.r > 0 ? "🟩" : round.r < 0 ? "🟥" : "⬜";
  }

  function summaryEmoji(rounds, colorblind = false) {
    return (Array.isArray(rounds) ? rounds : []).map((r) => roundEmoji(r, colorblind)).join(" ");
  }

  function encodeRoundPick(round) {
    if (!round || round.choice === "pass") return "P";
    const prefix = round.choice === "long" ? "L" : round.choice === "short" ? "S" : null;
    if (!prefix) return "P";
    const stop = STOP_LEVELS.includes(round.stopPct) ? round.stopPct : 5;
    return `${prefix}${stop}`;
  }

  function formatShareText(opts = {}) {
    const mode = opts.mode || "daily";
    const cb = Boolean(opts.colorblind);
    const url = typeof opts.url === "string" && opts.url ? opts.url : "";

    if (mode === "duel") {
      const rounds = Array.isArray(opts.rounds) ? opts.rounds : [];
      const total = Number.isFinite(opts.totalR) ? opts.totalR : dayR({ rounds });
      const strip = rounds.map((r) => roundEmoji(r, cb)).join("");
      const lines = [`Chartle Duell ${strip} ${fmtR(total)}`];
      if (Number.isFinite(opts.targetR)) {
        const diff = addR(total, -opts.targetR);
        const who = opts.challengerName ? `${opts.challengerName}s` : "utmanarens";
        if (diff > 0) lines.push(`Slog ${who} ${fmtR(opts.targetR)} med ${fmtR(diff)}!`);
        else if (diff < 0) lines.push(`${fmtR(diff)} bakom ${who} ${fmtR(opts.targetR)}.`);
        else lines.push(`Lika mot ${who} ${fmtR(opts.targetR)}!`);
      } else {
        lines.push("Kan du slå mitt resultat på samma fem charts?");
      }
      if (url) lines.push(url);
      return lines.join("\n");
    }

    if (mode === "survival") {
      const roundsCount = Number.isInteger(opts.rounds) ? opts.rounds : 0;
      const total = Number.isFinite(opts.totalR) ? opts.totalR : 0;
      const lines = [
        `Chartle Överlevnad · ${roundsCount} ${roundsCount === 1 ? "runda" : "rundor"} · ${fmtR(total)}`,
      ];
      if (Number.isInteger(opts.bestRounds) && opts.bestRounds > 0) {
        lines.push(`Personbästa: ${opts.bestRounds} ${opts.bestRounds === 1 ? "runda" : "rundor"}`);
      }
      if (url) lines.push(url);
      return lines.join("\n");
    }

    // Standard: daglig Chartle
    const rounds = Array.isArray(opts.rounds) ? opts.rounds : [];
    const total = Number.isFinite(opts.totalR) ? opts.totalR : dayR({ rounds });
    const streak = Number.isInteger(opts.streak) ? opts.streak : 0;
    const strip = rounds.map((r) => roundEmoji(r, cb)).join("");
    const header = `Chartle #${opts.puzzleNo} ${strip} ${fmtR(total)}${streak > 1 ? ` 🔥${streak}` : ""}`;
    const dirLine = rounds
      .map((r) => (r.choice === "long" ? "📈" : r.choice === "short" ? "📉" : "🤚") + roundEmoji(r, cb))
      .join(" ");
    const lines = [header];
    if (dirLine) lines.push(dirLine);
    const extras = [];
    if (Number.isFinite(opts.benchmarkDelta)) {
      const signPrefix = opts.benchmarkDelta === 0 ? "±0.0R" : fmtR(opts.benchmarkDelta);
      extras.push(`${signPrefix} mot Long 5 %`);
    }
    if (Number.isInteger(opts.percentile) && opts.percentile >= 1 && opts.percentile <= 100) {
      extras.push(`Topp ${opts.percentile} %`);
    }
    if (extras.length) lines.push(extras.join(" · "));
    if (url) lines.push(url);
    return lines.join("\n");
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
          if (item.passSave !== undefined && typeof item.passSave !== "boolean") {
            delete item.passSave;
          }
          if (item.long5R !== undefined && !Number.isFinite(item.long5R)) {
            delete item.long5R;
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
      const validMilestones = (m) => isObject(m) &&
        Number.isFinite(m.bestRound) &&
        isNonNegInt(m.passSaves) &&
        isNonNegInt(m.beatBenchmarkDays) &&
        Array.isArray(m.unlockedBadges);
      if (!validMilestones(upgraded.milestones)) {
        upgraded.milestones = milestonesFromDays(state.days, ROUNDS);
      } else {
        const m = upgraded.milestones;
        const cleanBadges = [...new Set(
          m.unlockedBadges.filter((id) => typeof id === "string" && id.length > 0 && id.length <= 32)
        )].slice(0, 32);
        upgraded.milestones = {
          bestRound: centsR(m.bestRound) / 100,
          passSaves: m.passSaves,
          beatBenchmarkDays: m.beatBenchmarkDays,
          perfectDays: isNonNegInt(m.perfectDays) ? m.perfectDays : 0,
          maxDrawdownR: Number.isFinite(m.maxDrawdownR) && m.maxDrawdownR <= 0
            ? centsR(m.maxDrawdownR) / 100 : 0,
          cumR: Number.isFinite(m.cumR) ? centsR(m.cumR) / 100 : 0,
          peakR: Number.isFinite(m.peakR) && m.peakR >= 0 ? centsR(m.peakR) / 100 : 0,
          unlockedBadges: cleanBadges,
        };
      }
      state.stats = upgraded;
    }
    if (state.colorblind !== undefined && typeof state.colorblind !== "boolean") {
      delete state.colorblind;
    }
    if (state.logScale !== undefined && typeof state.logScale !== "boolean") {
      delete state.logScale;
    }
    if (state.theme !== undefined && state.theme !== "dark" && state.theme !== "light") {
      delete state.theme;
    }
    if (state.sound !== undefined && typeof state.sound !== "boolean") {
      delete state.sound;
    }
    if (state.onboardingDismissed !== undefined && typeof state.onboardingDismissed !== "boolean") {
      delete state.onboardingDismissed;
    }
    if (state.indicators !== undefined) {
      if (isObject(state.indicators)) {
        const ind = state.indicators;
        state.indicators = {
          bb: typeof ind.bb === "boolean" ? ind.bb : false,
          sr: typeof ind.sr === "boolean" ? ind.sr : false,
          rsi: typeof ind.rsi === "boolean" ? ind.rsi : false,
        };
      } else {
        delete state.indicators;
      }
    }
    if (state.survivalBest !== undefined) {
      if (isObject(state.survivalBest) &&
          isNonNegInt(state.survivalBest.rounds) &&
          Number.isFinite(state.survivalBest.totalR)) {
        state.survivalBest = {
          rounds: state.survivalBest.rounds,
          totalR: centsR(state.survivalBest.totalR) / 100,
        };
      } else {
        delete state.survivalBest;
      }
    }
    return state;
  }

  const api = {
    EPOCH_DAYS, ROUNDS, TOTAL_PUZZLES, DAYS_OF_CONTENT, ENTRY, MAX_R, STOP_LEVELS,
    PUZZLE_VERSION, PUZZLE_SERIES,
    SURVIVAL_DRAWDOWN_LIMIT, SURVIVAL_MAX_CONSECUTIVE_PASS, TRADER_RANKS,
    stockholmDayIndex, msUntilStockholmMidnight, practicePool,
    puzzleFileIndex, puzzleLocation, puzzleUrl, validatePuzzle,
    sma, priceBounds, computeR, visibleVolatility, historicalEra,
    stopMatrix, analyzeRound,
    centsR, dayR, addR, fmtR,
    emptyStats, emptyStopStats, emptyWinLoss, emptyMilestones, emptyState,
    recordDay, recordRound, repairZeroDays,
    statsFromDays, recomputeStats, statsSummary, visibleStreak, sanitizeStoredState,
    computeTraderRank, evaluateBadges, coachingInsights,
    pickDuelPuzzles, encodeDuelParam, decodeDuelParam, buildDuelUrl, parseDuelQuery,
    createSurvivalRun, advanceSurvivalRun,
    roundEmoji, summaryEmoji, encodeRoundPick, formatShareText,
  };

  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ChartleGame = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
