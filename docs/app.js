// Chartle — dagens chart-pussel, 5 rundor per dag (samt övning, duell & överlevnad).
// Spelstate i localStorage (chartle-v4). Leaderboard via eget API (se config.js).
// Strikt CSP: noll inline-stilar (bara CSS-klasser och SVG-attribut).

// Ren spellogik bor i game.js / indicators.js och testas av tests/test_game.js
// och tests/test_indicators.js.
const {
  ROUNDS, DAYS_OF_CONTENT, ENTRY, STOP_LEVELS,
  SURVIVAL_DRAWDOWN_LIMIT, SURVIVAL_MAX_CONSECUTIVE_PASS,
  stockholmDayIndex, msUntilStockholmMidnight, practicePool,
  puzzleFileIndex, puzzleUrl, validatePuzzle, computeR,
  visibleVolatility, analyzeRound,
  centsR, dayR, addR, fmtR, recordRound, statsSummary, visibleStreak,
  computeTraderRank, evaluateBadges, coachingInsights,
  pickDuelPuzzles, encodeDuelParam, buildDuelUrl, parseDuelQuery,
  createSurvivalRun, advanceSurvivalRun,
  roundEmoji, summaryEmoji, encodeRoundPick, formatShareText,
} = ChartleGame;

const $ = (id) => document.getElementById(id);
const SVG_NS = "http://www.w3.org/2000/svg";

// --- Dagens pussel-nummer & aktivt spelläge ---------------------------------
const dayIndex = stockholmDayIndex();      // 0 = första dagen
const puzzleNo = dayIndex + 1;

// Fyra lägen: "daily" (standard), "practice" (?p=N), "duel" (?c=...), "survival" (?mode=survival).
// Bara "daily" skriver till state.days och daglig statistik.
let mode = "daily";
let practiceIndex = 0;
let duelState = null;       // { ids, targetR, challengerName, rounds: [] }
let survivalState = null;   // { run, deck, deckPos, currentPuzzleIndex, isNewBest }

function readModeFromLocation() {
  const params = new URLSearchParams(location.search);
  if (params.has("p")) {
    mode = "practice";
    practiceIndex = puzzleFileIndex(parseInt(params.get("p"), 10));
    duelState = null;
    survivalState = null;
    return;
  }
  const duel = parseDuelQuery(location.search);
  if (duel) {
    mode = "duel";
    practiceIndex = 0;
    duelState = { ...duel, rounds: [] };
    survivalState = null;
    return;
  }
  if (params.get("mode") === "survival") {
    mode = "survival";
    practiceIndex = 0;
    duelState = null;
    survivalState = createSurvivalSession();
    return;
  }
  mode = "daily";
  practiceIndex = 0;
  duelState = null;
  survivalState = null;
}

function shuffledPracticeDeck() {
  const pool = practicePool(stockholmDayIndex(), null, 30).slice();
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool;
}

function createSurvivalSession() {
  const deck = shuffledPracticeDeck();
  return {
    run: createSurvivalRun(),
    deck,
    deckPos: 0,
    currentPuzzleIndex: deck[0] ?? 0,
    isNewBest: false,
  };
}

readModeFromLocation();

function fileIndexFor(round) {
  if (mode === "practice") return practiceIndex;
  if (mode === "duel" && duelState) return duelState.ids[Math.max(0, Math.min(duelState.ids.length - 1, round))];
  if (mode === "survival" && survivalState) {
    const histEntry = survivalState.run.history[round];
    if (histEntry && Number.isInteger(histEntry.puzzleIndex)) return histEntry.puzzleIndex;
    return survivalState.currentPuzzleIndex;
  }
  return puzzleFileIndex(dayIndex * ROUNDS + round);
}

function updateTitleNo() {
  if (mode === "practice") $("puzzle-no").textContent = `övning #${practiceIndex}`;
  else if (mode === "duel") $("puzzle-no").textContent = "duell";
  else if (mode === "survival") $("puzzle-no").textContent = "överlevnad";
  else $("puzzle-no").textContent = `#${puzzleNo}`;
}

updateTitleNo();

// --- Lagring -----------------------------------------------------------------
let state;

async function changeState(edit) {
  const result = await ChartleStorage.update(edit);
  state = result.state;
  $("save-notice").classList.add("hidden");
  return result.changed;
}

function day() { return state.days[puzzleNo] || { rounds: [] }; }

function currentStreak() {
  return visibleStreak(state.streak, state.lastPlayedDay, stockholmDayIndex());
}

function showSaveError() {
  $("save-notice").textContent = "Sparningen är otillgänglig. Tillåt lokal lagring och försök igen, eller spela en övningsrunda.";
  $("save-notice").classList.remove("hidden");
}

// --- Övningssession (sessionStorage, rör aldrig lokal sparning) -------------
const PRACTICE_SESSION_KEY = "chartle-practice-session";

function readPracticeSession() {
  try {
    const raw = JSON.parse(sessionStorage.getItem(PRACTICE_SESSION_KEY));
    if (raw && Number.isInteger(raw.n) && raw.n >= 0 && Number.isFinite(raw.sumR)) return raw;
  } catch { /* sessionStorage kan saknas i strikt läge */ }
  return { n: 0, sumR: 0 };
}

function recordPracticeSession(r) {
  const next = readPracticeSession();
  next.n += 1;
  next.sumR = addR(next.sumR, r);
  try { sessionStorage.setItem(PRACTICE_SESSION_KEY, JSON.stringify(next)); } catch { /* ignoreras */ }
  renderPracticeSession();
}

function renderPracticeSession() {
  if (mode !== "practice") return;
  const s = readPracticeSession();
  $("practice-session").textContent = s.n
    ? `Session: ${s.n} ${s.n === 1 ? "runda" : "rundor"} · ${fmtR(s.sumR)}.`
    : "";
}

// --- Preferenser & Chart-tillstånd -------------------------------------------
let puzzle = null;
let meta = null;
let selectedStop = 5;
let highlightSide = null;
let playback = null;          // aktiv playOutcome-kontroller { skip(), cancel() }
let isPlaying = false;        // true under candle-utspelning
let activeRound = null;       // endast spelbar efter avslutad rendering
let viewingRoundIndex = null; // 0-baserad runda som spelas upp eller visar resultatkort
let inspectedRound = ROUNDS - 1;
let loadedRoundKey = null;
let lastChartSpec = null;
let loadId = 0;

// Dagens community-metadata från leaderboard/today?with_rank=1
let todaySummary = null;
let todayConsensus = null;
let lastBenchmarkDelta = null;

function isColorblind() { return Boolean(state?.colorblind); }
function isLogScale() { return Boolean(state?.logScale); }
function isLightTheme() { return state?.theme === "light"; }
function isSoundEnabled() { return state?.sound !== false; }
function activeTheme() { return isLightTheme() ? "light" : "dark"; }

function activeIndicators() {
  const ind = state?.indicators;
  return {
    bb: Boolean(ind?.bb),
    sr: Boolean(ind?.sr),
    rsi: Boolean(ind?.rsi),
  };
}

function applyTheme() {
  const cb = isColorblind();
  const light = isLightTheme();
  const soundOn = isSoundEnabled();
  const log = isLogScale();
  const ind = activeIndicators();

  document.body.classList.toggle("cb-mode", cb);
  document.body.classList.toggle("theme-light", light);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute("content", light ? "#f2f5f9" : "#0b0f14");

  const cbToggle = $("cb-toggle");
  if (cbToggle) cbToggle.checked = cb;

  const themeToggle = $("theme-toggle");
  if (themeToggle) themeToggle.checked = light;
  const themeBtn = $("btn-theme");
  if (themeBtn) themeBtn.setAttribute("aria-pressed", String(light));

  if (window.ChartleSound) ChartleSound.setEnabled(soundOn);
  const soundToggle = $("sound-toggle");
  if (soundToggle) soundToggle.checked = soundOn;
  const soundBtn = $("btn-sound");
  if (soundBtn) {
    soundBtn.setAttribute("aria-pressed", String(soundOn));
    soundBtn.classList.toggle("is-muted", !soundOn);
  }

  const logBtn = $("btn-log-scale");
  if (logBtn) {
    logBtn.classList.toggle("selected", log);
    logBtn.setAttribute("aria-pressed", String(log));
  }

  for (const [id, key] of [
    ["btn-ind-bb", "bb"],
    ["btn-ind-sr", "sr"],
    ["btn-ind-rsi", "rsi"],
  ]) {
    const btn = $(id);
    if (!btn) continue;
    btn.classList.toggle("selected", ind[key]);
    btn.setAttribute("aria-pressed", String(ind[key]));
  }
}

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function setPlayingUi(playing) {
  $("chart").classList.toggle("playing", playing);
  $("playback-hint").classList.toggle("hidden", !playing);
  $("playback-hud").classList.toggle("hidden", !playing);
  if (playing) $("controls").classList.add("hidden");
}

function updateStopReadout(side = highlightSide) {
  const el = $("stop-levels-readout");
  if (!el) return;
  const longStop = ENTRY - selectedStop;
  const shortStop = ENTRY + selectedStop;
  el.classList.remove("is-long", "is-short");
  if (side === "long") {
    el.textContent = `Long stopp ${longStop} (-1R)`;
    el.classList.add("is-long");
  } else if (side === "short") {
    el.textContent = `Short stopp ${shortStop} (-1R)`;
    el.classList.add("is-short");
  } else {
    el.textContent = `Stopp: ${longStop} / ${shortStop}`;
  }
}

function updateAtrBadge(stopPct = selectedStop) {
  const el = $("atr-badge");
  if (!el) return;
  if (!puzzle) {
    el.classList.add("hidden");
    el.classList.remove("is-tight");
    el.textContent = "";
    return;
  }
  const fn = window.ChartleIndicators?.volatilityContext || visibleVolatility;
  const ctx = fn(puzzle, stopPct);
  if (!ctx || !Number.isFinite(ctx.atr14Pct)) {
    el.classList.add("hidden");
    return;
  }
  const ratioPart = Number.isFinite(ctx.stopToAtr)
    ? ` · ${ctx.stopToAtr.toFixed(1)}× ATR`
    : "";
  el.textContent = `ATR ${ctx.atr14Pct.toFixed(1)}%${ratioPart}`;
  el.classList.toggle("is-tight", Boolean(ctx.tightWarning));
  const adrTxt = Number.isFinite(ctx.adr20Pct) ? ` · ADR(20) ${ctx.adr20Pct.toFixed(1)}%` : "";
  const warnTxt = ctx.tightWarning ? " · Tajt stopp i förhållande till normal dagsrörelse" : "";
  el.title = `ATR(14) ${ctx.atr14Pct.toFixed(1)}%${adrTxt} · ${stopPct}% stopp${ratioPart}${warnTxt}`;
  el.classList.remove("hidden");
}

function drawChart(n, choice = null, stopPct = selectedStop, outcome = null, interactive = true) {
  const preDecision = outcome === null && choice === null;
  lastChartSpec = {
    puzzle,
    n,
    choice,
    stopPct,
    outcome,
    previewStop: preDecision ? selectedStop : null,
    highlightSide: preDecision ? highlightSide : null,
    colorblind: isColorblind(),
    logScale: isLogScale(),
    theme: activeTheme(),
    indicators: activeIndicators(),
    interactive,
    onHoverChoice: preDecision ? (side) => updateStopReadout(side || highlightSide) : null,
  };
  ChartleChart.render($("chart"), lastChartSpec);
}

function redrawChart() {
  if (!lastChartSpec || !puzzle) return;
  drawChart(
    lastChartSpec.n,
    lastChartSpec.choice,
    lastChartSpec.stopPct,
    lastChartSpec.outcome,
    lastChartSpec.interactive,
  );
}

// --- UI-hjälpare -------------------------------------------------------------
const CHOICE_LABEL = { long: "↗ Long", short: "↘ Short", pass: "Avstå" };
const CATEGORY_LABEL = {
  momentum: "momentum-namn",
  parabolic: "parabolic-kandidat",
  boring: "stabilt tråkbolag",
  decliners: "strukturell förlorare",
  classic: "klassiskt blue chip",
  techclassic: "tech-veteran",
};

function fmtNum(value) {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(Math.round(rounded * 10) === rounded * 10 ? 1 : 2);
}

function setRColorClass(el, r) {
  el.classList.remove("r-pos", "r-neg", "r-flat");
  el.classList.add(r > 0 ? "r-pos" : r < 0 ? "r-neg" : "r-flat");
}

function resultEmoji(round) {
  return roundEmoji(round, isColorblind());
}

function shareBaseUrl() {
  const configured = (window.CHARTLE_CONFIG || {}).SHARE_URL;
  return configured || (location.origin + location.pathname);
}

function updateOnboarding() {
  const strip = $("onboarding-strip");
  if (!strip || !state) return;
  const show = mode === "daily" &&
    (state.stats?.days || 0) === 0 &&
    day().rounds.length === 0 &&
    !state.onboardingDismissed &&
    !isPlaying;
  strip.classList.toggle("hidden", !show);
}

function updateModeNav() {
  $("btn-mode-practice")?.classList.toggle("is-active", mode === "practice");
  $("btn-mode-survival")?.classList.toggle("is-active", mode === "survival");
  $("btn-mode-duel")?.classList.toggle("is-active", mode === "duel");
}

function updateModeBanners() {
  $("practice-banner").classList.toggle("hidden", mode !== "practice");
  $("duel-banner").classList.toggle("hidden", mode !== "duel");
  $("survival-banner").classList.toggle("hidden", mode !== "survival");

  if (mode === "practice") {
    renderPracticeSession();
  } else if (mode === "duel" && duelState) {
    const shownCount = isPlaying && viewingRoundIndex !== null
      ? viewingRoundIndex
      : duelState.rounds.length;
    const shownRounds = duelState.rounds.slice(0, shownCount);
    const sumR = dayR({ rounds: shownRounds });
    const roundDisplay = viewingRoundIndex !== null
      ? viewingRoundIndex + 1
      : Math.min(duelState.rounds.length + 1, ROUNDS);
    const finished = duelState.rounds.length >= ROUNDS && viewingRoundIndex === null;
    const who = duelState.challengerName || "utmanaren";
    const targetTxt = Number.isFinite(duelState.targetR)
      ? ` mot ${who} (mål ${fmtR(duelState.targetR)})`
      : "";
    $("duel-info").textContent = finished
      ? `Duell${targetTxt} klar · Resultat: ${fmtR(sumR)}`
      : `Duell${targetTxt} · Runda ${roundDisplay} av ${ROUNDS} · Nu: ${fmtR(sumR)}`;
  } else if (mode === "survival" && survivalState) {
    const run = survivalState.run;
    const roundNo = viewingRoundIndex !== null
      ? viewingRoundIndex + 1
      : run.history.length + (run.alive ? 1 : 0);
    const passBlocked = run.alive && run.consecutivePasses >= SURVIVAL_MAX_CONSECUTIVE_PASS;
    const best = state?.survivalBest?.rounds || 0;
    const bestTxt = best > 0 ? ` · Bästa ${best}` : "";
    const passTxt = passBlocked ? " · Avstå låst (max 2 i rad)" : "";
    $("survival-info").textContent = run.alive
      ? `Överlevnad · Runda ${roundNo} · ${fmtR(run.totalR)} (topp ${fmtR(run.peakR)})${bestTxt}${passTxt}`
      : `Överlevnad slut efter ${run.rounds} ${run.rounds === 1 ? "runda" : "rundor"} · ${fmtR(run.totalR)}${bestTxt}`;
    const ddEl = $("survival-dd");
    ddEl.textContent = `DD ${fmtR(run.drawdownR)} / ${fmtR(SURVIVAL_DRAWDOWN_LIMIT)}`;
    ddEl.classList.toggle("is-danger", run.drawdownR <= -1.5 || !run.alive);
  }
  updateModeNav();
}

function renderRoundDots(rounds, currentIdx, revealedCount, activeInspectIdx = null) {
  const wrap = $("round-progress");
  wrap.replaceChildren();
  for (let i = 0; i < ROUNDS; i++) {
    const dot = document.createElement("span");
    dot.className = "round-dot";
    if (i < revealedCount && rounds[i]) {
      const r = rounds[i];
      if (r.choice === "pass" || r.r === 0) dot.classList.add("is-pass");
      else if (r.r > 0) dot.classList.add("is-win");
      else dot.classList.add("is-loss");
      if (activeInspectIdx === i) dot.classList.add("is-current");
    } else if (i === currentIdx) {
      dot.classList.add("is-current");
    }
    wrap.appendChild(dot);
  }
}

function updateHeader() {
  $("streak").textContent = `🔥 ${currentStreak()}`;
  const totalEl = $("total-r");
  totalEl.textContent = `Σ ${fmtR(state.totalR)}`;
  setRColorClass(totalEl, state.totalR);

  const isDaily = mode === "daily";
  const d = isDaily ? day() : { rounds: [] };
  const inRoundOutcome = isDaily && viewingRoundIndex !== null;
  const done = isDaily && !inRoundOutcome && d.rounds.length >= ROUNDS;

  const shownRoundNo = inRoundOutcome
    ? viewingRoundIndex + 1
    : Math.min(d.rounds.length + 1, ROUNDS);
  $("round-no").textContent = String(shownRoundNo);
  $("round-label").classList.toggle("hidden", done);
  $("round-done-label").classList.toggle("hidden", !done);
  if (done) {
    const viewingSummary = !$("day-summary").classList.contains("hidden");
    $("round-done-label").textContent = viewingSummary
      ? `Granskar runda ${inspectedRound + 1} av ${ROUNDS}`
      : "Klart idag";
  }

  const revealedCount = isDaily && isPlaying && viewingRoundIndex !== null
    ? viewingRoundIndex
    : d.rounds.length;
  const visibleDailyR = dayR({ rounds: d.rounds.slice(0, revealedCount) });
  const dayREl = $("day-r");
  dayREl.textContent = fmtR(visibleDailyR);
  setRColorClass(dayREl, visibleDailyR);

  const viewingSummary = done && !$("day-summary").classList.contains("hidden");
  renderRoundDots(
    d.rounds,
    inRoundOutcome ? viewingRoundIndex : d.rounds.length,
    revealedCount,
    viewingSummary ? inspectedRound : (inRoundOutcome && !isPlaying ? viewingRoundIndex : null),
  );

  $("tagline").classList.toggle("hidden", !isDaily);
  $("btn-try").classList.toggle("hidden", !isDaily || d.rounds.length > 0 || isPlaying);
  updateOnboarding();
  updateModeBanners();
}

function setDecisions(enabled) {
  const passBlocked = mode === "survival" && survivalState &&
    survivalState.run.consecutivePasses >= SURVIVAL_MAX_CONSECUTIVE_PASS;
  document.querySelectorAll(".decision, .stop-btn").forEach(btn => {
    btn.disabled = !enabled || (btn.id === "btn-pass" && passBlocked);
  });
  const passBtn = $("btn-pass");
  if (passBtn) {
    passBtn.title = passBlocked ? "Max 2 Avstå i rad i Överlevnadsläget" : "";
  }
}

function checkDay(scrollOnChange = false) {
  if (mode !== "daily") return true;
  const today = stockholmDayIndex();
  if (today === dayIndex) return true;
  $("today-link").textContent = `Spela dagens Chartle #${today + 1}`;
  $("new-day").classList.remove("hidden");
  activeRound = null;
  setDecisions(false);
  if (scrollOnChange) $("new-day").scrollIntoView({ behavior: "smooth", block: "nearest" });
  return false;
}

function showCalendarNotice() {
  if (mode !== "daily") {
    $("notice").classList.add("hidden");
    return;
  }
  let msg = "";
  if (dayIndex < 0) {
    msg = "Enhetens datum verkar vara felställt: Chartle startade 2026-07-05. " +
          "Kontrollera klockan, annars kan resultat inte skickas in.";
  } else if (dayIndex >= DAYS_OF_CONTENT) {
    const lap = Math.floor(dayIndex / DAYS_OF_CONTENT) + 1;
    msg = `Varv ${lap}: alla ${DAYS_OF_CONTENT} dagars charts är spelade, ` +
          "så de börjar om från början. Nya charts är på gång!";
  }
  if (!msg) {
    $("notice").classList.add("hidden");
    return;
  }
  $("notice").textContent = msg;
  $("notice").classList.remove("hidden");
}

// --- Spelflöde ---------------------------------------------------------------
function exitExplanation(round, outcome) {
  if (round.choice === "pass") return "Du avstod och fick 0.0R.";
  const exitDay = outcome.exitIndex - puzzle.visible + 1;
  const price = fmtNum(outcome.exitPrice);
  const stop = ENTRY + (round.choice === "long" ? -round.stopPct : round.stopPct);
  const action = outcome.reason === "gap"
    ? `Dag ${exitDay} öppnade kursen förbi stoppet vid ${fmtNum(stop)}. Du gick ur på öppningskursen ${price}.`
    : outcome.reason === "stop"
      ? `Dag ${exitDay} träffades stoppet vid ${price}.`
      : `Du gick ur vid stängning dag ${exitDay} på ${price}.`;
  return `Du gick ${round.choice === "long" ? "Long" : "Short"} vid 100 med ${round.stopPct} punkters risk. ` +
    action + " " +
    (outcome.rawR === outcome.r ? `Det gav ${fmtR(round.r)}.`
      : `Utfallet var ${fmtR(outcome.rawR)}. Rundans poängtak gav ${fmtR(round.r)}.`);
}

function showReviewCaption(roundIndex, round, outcome) {
  const box = $("review-caption");
  box.replaceChildren();
  const strong = (text) => { const el = document.createElement("strong"); el.textContent = text; return el; };
  const dir = round.choice === "pass" ? "Avstå" : `${round.choice === "long" ? "Long" : "Short"} ${round.stopPct}%`;
  const retStr = meta.fwdRetPct === 0 ? "0%" : `${meta.fwdRetPct > 0 ? "+" : "−"}${fmtNum(Math.abs(meta.fwdRetPct))}%`;
  let exitText = "Avstod";
  if (round.choice !== "pass" && outcome && Number.isInteger(outcome.exitIndex)) {
    const exitDay = outcome.exitIndex - puzzle.visible + 1;
    exitText = outcome.reason === "gap" ? `Gap förbi stopp dag ${exitDay} (${fmtNum(outcome.exitPrice)})`
      : outcome.reason === "stop" ? `Stopp dag ${exitDay} (${fmtNum(outcome.exitPrice)})`
        : `Stängning dag ${exitDay} (${fmtNum(outcome.exitPrice)})`;
  }
  const rSpan = document.createElement("strong");
  rSpan.textContent = fmtR(round.r);
  setRColorClass(rSpan, round.r);
  const parts = [
    strong(`Runda ${roundIndex + 1}: ${meta.ticker}`),
    ` (${CATEGORY_LABEL[meta.category] || meta.category}, ${meta.decision}) · ${dir} → `,
    rSpan,
    ` · ${exitText} · 10d: ${retStr}`,
  ];
  if (mode === "daily" && Array.isArray(todayConsensus) && todayConsensus[roundIndex]) {
    const c = todayConsensus[roundIndex];
    parts.push(` · Fältet: ${c.long_pct}% L / ${c.short_pct}% S / ${c.pass_pct}% A`);
  }
  box.append(...parts);
  box.classList.remove("hidden");
}

function showRoundResult(round, outcome, analysis) {
  const card = $("round-result");
  card.classList.remove("outcome-big-win", "outcome-win", "outcome-loss", "outcome-pass");
  if (round.choice === "pass" || round.r === 0) card.classList.add("outcome-pass");
  else if (round.r >= 2.5) card.classList.add("outcome-big-win");
  else if (round.r > 0) card.classList.add("outcome-win");
  else card.classList.add("outcome-loss");

  const verdictEl = $("result-verdict");
  if (analysis?.verdict) {
    verdictEl.textContent = analysis.verdict.label;
    verdictEl.classList.remove("tone-win", "tone-loss", "tone-warn", "hidden");
    if (["win", "loss", "warn"].includes(analysis.verdict.tone)) {
      verdictEl.classList.add(`tone-${analysis.verdict.tone}`);
    }
  } else {
    verdictEl.classList.add("hidden");
  }

  const eraEl = $("result-era");
  if (analysis?.era) {
    eraEl.textContent = `${analysis.era.label} · ${analysis.era.period}`;
    eraEl.classList.remove("hidden");
  } else {
    eraEl.classList.add("hidden");
  }

  $("result-score").textContent = `${CHOICE_LABEL[round.choice]} → ${fmtR(round.r)}`;
  setRColorClass($("result-score"), round.r);
  $("result-exit").textContent = exitExplanation(round, outcome);

  const price = meta.entryPrice >= 1
    ? ` vid kursen $${meta.entryPrice} (justerat för split och utdelning)`
    : "";
  const fact = $("result-facit");
  fact.replaceChildren();
  const strong = (text) => { const el = document.createElement("strong"); el.textContent = text; return el; };
  fact.append("Det var ", strong(meta.ticker),
    ` (${CATEGORY_LABEL[meta.category] || meta.category}), beslutsdagen var `,
    strong(meta.decision), `${price}.`, document.createElement("br"),
    meta.fwdRetPct === 0 ? "Efter tio dagar var kursen oförändrad." :
      `De följande tio dagarna ${meta.fwdRetPct > 0 ? "steg" : "föll"} aktien ${fmtNum(Math.abs(meta.fwdRetPct))}%.`);

  // MFE / MAE + taktisk detalj (undvik att upprepa topp/botten när detaljen redan nämner dem)
  const excEl = $("result-excursion");
  excEl.replaceChildren();
  if (analysis) {
    if (round.choice !== "pass") {
      const mfeStrong = strong(fmtR(analysis.mfeR));
      setRColorClass(mfeStrong, analysis.mfeR);
      const maeStrong = strong(fmtR(analysis.maeR));
      setRColorClass(maeStrong, analysis.maeR);
      excEl.append("Topp ", mfeStrong, " · Botten ", maeStrong);
      if (analysis.wickedOut) {
        excEl.append(" · ", strong(analysis.verdict?.detail || "Utstoppad före vändning"));
      } else if (analysis.verdict?.detail && !/\btopp\b/i.test(analysis.verdict.detail)) {
        excEl.append(` · ${analysis.verdict.detail}`);
      }
    } else {
      excEl.append(analysis.verdict?.detail || `10d rörelse: +${fmtNum(analysis.mfePct)}% / ${fmtNum(analysis.maePct)}%.`);
    }
    excEl.classList.remove("hidden");
  } else {
    excEl.classList.add("hidden");
  }

  // Stopp-matris (2% / 5% / 8% Long & Short)
  const hindEl = $("result-hindsight");
  hindEl.replaceChildren();
  if (analysis?.hindsight) {
    const best = analysis.bestAlt;
    for (const [side, shortTag] of [["long", "L"], ["short", "S"]]) {
      for (const lvl of STOP_LEVELS) {
        const val = analysis.hindsight[side][lvl];
        const chip = document.createElement("span");
        chip.className = "hindsight-chip";
        if (round.choice === side && round.stopPct === lvl) chip.classList.add("is-chosen");
        if (best && best.choice === side && best.stopPct === lvl && best.r > 0) chip.classList.add("is-best");
        const valEl = document.createElement("strong");
        valEl.textContent = fmtR(val);
        setRColorClass(valEl, val);
        chip.append(`${shortTag}${lvl}% `, valEl);
        hindEl.appendChild(chip);
      }
    }
    hindEl.classList.remove("hidden");
  } else {
    hindEl.classList.add("hidden");
  }

  // Åtgärdsknappar efter läge
  const nextBtn = $("btn-next");
  if (mode === "practice") {
    nextBtn.textContent = "Nästa övning →";
  } else if (mode === "duel") {
    nextBtn.textContent = duelState.rounds.length >= ROUNDS ? "Duellresultat →" : "Nästa chart →";
  } else if (mode === "survival") {
    nextBtn.textContent = survivalState.run.alive ? "Nästa runda →" : "Visa resultat →";
  } else {
    const done = day().rounds.length >= ROUNDS;
    nextBtn.textContent = done ? "Dagens resultat →" : "Nästa chart →";
  }
  $("controls").classList.add("hidden");
  $("btn-replay").classList.toggle("hidden", mode !== "practice");
  $("btn-practice-next").classList.toggle("hidden", mode !== "practice");
  card.classList.remove("hidden");
}

function summaryRoundsForMode() {
  if (mode === "duel" && duelState) return duelState.rounds;
  if (mode === "survival" && survivalState) return survivalState.run.history;
  return day().rounds;
}

function updateActiveHistoryRow() {
  document.querySelectorAll("#round-history tr.history-row").forEach((tr, i) => {
    const active = i === inspectedRound;
    tr.classList.toggle("active-round", active);
    tr.setAttribute("aria-current", active ? "true" : "false");
    const btn = tr.querySelector(".history-btn");
    if (btn) btn.setAttribute("aria-pressed", String(active));
  });
}

function inspectSummaryRound(index) {
  const rounds = summaryRoundsForMode();
  if (!rounds[index]) return;
  inspectedRound = index;
  updateActiveHistoryRow();
  updateHeader();
  loadRound(index, rounds[index]);
  const chartBox = $("chart").getBoundingClientRect();
  if (chartBox.top < 0) {
    $("chart").scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "nearest",
    });
  }
}

function renderRoundHistory(rounds) {
  const list = $("round-history");
  list.replaceChildren();
  const table = document.createElement("table");
  const caption = document.createElement("caption");
  caption.className = "sr-only";
  caption.textContent = "Spelade rundor. Välj en runda för att visa dess diagram.";
  table.appendChild(caption);
  const tbody = document.createElement("tbody");
  rounds.forEach((round, i) => {
    const tr = document.createElement("tr");
    tr.className = "history-row";
    tr.dataset.round = String(i);
    const name = round.ticker ? `${round.ticker} ${round.year || ""}`.trim() : "—";
    const td = (txt, cls) => {
      const el = document.createElement("td");
      el.textContent = txt;
      if (cls) el.className = cls;
      return el;
    };
    const nameCell = document.createElement("td");
    nameCell.className = "history-name";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "history-btn";
    btn.textContent = name;
    btn.setAttribute("aria-label", `Visa diagram för runda ${i + 1}: ${name}`);
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      inspectSummaryRound(i);
    });
    nameCell.appendChild(btn);

    const rCell = td(fmtR(round.r), "history-r");
    setRColorClass(rCell, round.r);
    tr.append(
      td(`${i + 1}.`, "history-no"),
      td(resultEmoji(round), "history-emoji"),
      nameCell,
      td(round.choice === "pass" ? CHOICE_LABEL.pass
        : `${CHOICE_LABEL[round.choice]} · ${round.stopPct || 5}%`, "history-choice"),
      rCell,
    );
    tr.addEventListener("click", () => inspectSummaryRound(i));
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  list.appendChild(table);
  updateActiveHistoryRow();
}

let countdownTimer = null;
function updateCountdown() {
  const el = $("countdown") || $("comeback");
  if (!el || $("day-summary").classList.contains("hidden") || mode !== "daily") return;
  if (stockholmDayIndex() !== dayIndex) {
    el.textContent = "Nya charts finns ute nu!";
    return;
  }
  const ms = msUntilStockholmMidnight();
  const totalSec = Math.ceil(ms / 1000);
  const h = String(Math.floor(totalSec / 3600)).padStart(2, "0");
  const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
  const s = String(totalSec % 60).padStart(2, "0");
  el.textContent = `Fem nya charts om ${h}:${m}:${s}`;
}

function startCountdown() {
  if (countdownTimer) clearInterval(countdownTimer);
  updateCountdown();
  countdownTimer = setInterval(updateCountdown, 1000);
}

function setSummaryButtonLabels() {
  const shareLabel = $("btn-share")?.querySelector("span");
  if (shareLabel) {
    if (mode === "duel" && duelState?.targetR === null) shareLabel.textContent = "Dela utmaning";
    else if (mode === "duel") shareLabel.textContent = "Dela duellresultat";
    else shareLabel.textContent = "Dela resultat";
  }
  const duelBtn = $("btn-duel-create");
  if (duelBtn) {
    duelBtn.textContent = mode === "duel" ? "Ny duell" : "Utmana vän";
  }
  const survBtn = $("btn-survival-start");
  if (survBtn) {
    survBtn.textContent = mode === "survival" ? "Spela igen" : "Överlevnad";
  }
}

function showDaySummary() {
  viewingRoundIndex = null;
  const d = day();
  const total = dayR(d);
  inspectedRound = Math.min(inspectedRound, d.rounds.length - 1);
  if (inspectedRound < 0) inspectedRound = d.rounds.length - 1;

  const summary = $("day-summary");
  summary.querySelector("h2").textContent = "Dagens resultat";
  summary.querySelector(".summary-hero").classList.toggle("is-positive-day", total > 0);
  $("summary-emoji").textContent = summaryEmoji(d.rounds, isColorblind());
  $("summary-r").textContent = fmtR(total);
  setRColorClass($("summary-r"), total);
  renderRoundHistory(d.rounds);
  setSummaryButtonLabels();

  $("controls").classList.add("hidden");
  $("round-result").classList.add("hidden");
  $("leaderboard").classList.remove("hidden");
  $("comeback").classList.remove("hidden");
  $("share-feedback").textContent = "";
  summary.classList.remove("hidden");
  updateHeader();

  const expectedKey = `daily:${fileIndexFor(inspectedRound)}`;
  if (puzzle && meta && loadedRoundKey === expectedKey && d.rounds[inspectedRound]) {
    const r = d.rounds[inspectedRound];
    const outcome = Number.isFinite(r.stopPct) && r.stopPct > 0
      ? computeR(puzzle, r.choice, r.stopPct) : null;
    showReviewCaption(inspectedRound, r, outcome);
  }
  startCountdown();
  renderBenchmark();
  initLeaderboard();
}

function showDuelSummary() {
  viewingRoundIndex = null;
  const rounds = duelState.rounds;
  const total = dayR({ rounds });
  inspectedRound = Math.max(0, rounds.length - 1);

  const summary = $("day-summary");
  const hasTarget = Number.isFinite(duelState.targetR);
  let heading = "Duell klar — utmana en vän!";
  let sub = `Dela länken nedan så får din vän exakt samma fem charts att slå dina ${fmtR(total)}.`;
  let wonDuel = total > 0;
  if (hasTarget) {
    const diff = addR(total, -duelState.targetR);
    const who = duelState.challengerName ? `${duelState.challengerName}s` : "utmanarens";
    if (diff > 0) {
      heading = "Du vann duellen!";
      sub = `Du slog ${who} ${fmtR(duelState.targetR)} med ${fmtR(diff)}. Skapa en ny duell för att utmana tillbaka!`;
      wonDuel = true;
    } else if (diff < 0) {
      heading = "Duellen avgjord";
      sub = `Du hamnade ${fmtR(Math.abs(diff)).replace("+", "")} bakom ${who} ${fmtR(duelState.targetR)}. Starta en ny duell för revansch!`;
      wonDuel = false;
    } else {
      heading = "Oavgjord duell!";
      sub = `Exakt lika mot ${who} ${fmtR(duelState.targetR)}!`;
      wonDuel = total >= 0;
    }
  }

  summary.querySelector("h2").textContent = heading;
  summary.querySelector(".summary-hero").classList.toggle("is-positive-day", wonDuel);
  $("summary-emoji").textContent = summaryEmoji(rounds, isColorblind());
  $("summary-r").textContent = fmtR(total);
  setRColorClass($("summary-r"), total);
  $("benchmark").textContent = sub;
  $("community-pulse").classList.add("hidden");
  renderRoundHistory(rounds);
  setSummaryButtonLabels();

  $("controls").classList.add("hidden");
  $("round-result").classList.add("hidden");
  $("leaderboard").classList.add("hidden");
  $("comeback").classList.add("hidden");
  $("share-feedback").textContent = "";
  summary.classList.remove("hidden");
  updateHeader();

  const lastRound = rounds[inspectedRound];
  if (puzzle && meta && lastRound) {
    const outcome = computeR(puzzle, lastRound.choice, lastRound.stopPct || 5);
    showReviewCaption(inspectedRound, lastRound, outcome);
  }
}

function showSurvivalSummary() {
  viewingRoundIndex = null;
  const run = survivalState.run;
  const best = state.survivalBest || { rounds: run.rounds, totalR: run.totalR };
  inspectedRound = Math.max(0, run.history.length - 1);

  const summary = $("day-summary");
  summary.querySelector("h2").textContent = survivalState.isNewBest
    ? "Nytt överlevnadsrekord!"
    : "Överlevnad slut";
  summary.querySelector(".summary-hero").classList.toggle("is-positive-day", run.totalR > 0);
  $("summary-emoji").textContent = summaryEmoji(run.history, isColorblind());
  const roundWord = run.rounds === 1 ? "runda" : "rundor";
  $("summary-r").textContent = `${run.rounds} ${roundWord} · ${fmtR(run.totalR)}`;
  setRColorClass($("summary-r"), run.totalR);
  const bestWord = best.rounds === 1 ? "runda" : "rundor";
  $("benchmark").textContent =
    `Topp ${fmtR(run.peakR)} · Slutlig drawdown ${fmtR(run.drawdownR)} (gräns ${fmtR(SURVIVAL_DRAWDOWN_LIMIT)}). ` +
    `Personbästa: ${best.rounds} ${bestWord} (${fmtR(best.totalR)}).`;
  $("community-pulse").classList.add("hidden");
  renderRoundHistory(run.history);
  setSummaryButtonLabels();

  $("controls").classList.add("hidden");
  $("round-result").classList.add("hidden");
  $("leaderboard").classList.add("hidden");
  $("comeback").classList.add("hidden");
  $("share-feedback").textContent = "";
  summary.classList.remove("hidden");
  updateHeader();

  const lastRound = run.history[inspectedRound];
  if (puzzle && meta && lastRound) {
    const outcome = computeR(puzzle, lastRound.choice, lastRound.stopPct || 5);
    showReviewCaption(inspectedRound, lastRound, outcome);
  }
}

async function fetchRound(round) {
  const resp = await fetch(puzzleUrl(fileIndexFor(round)));
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return validatePuzzle(await resp.json());
}

async function renderBenchmark() {
  if (mode !== "daily") return;
  const d = day();
  const el = $("benchmark");
  let scores = d.rounds.map(round => round.long5R);
  if (scores.some(r => !Number.isFinite(r))) {
    el.textContent = "Hämtar jämförelsen med Long…";
    try {
      scores = await Promise.all(scores.map(async (r, i) => Number.isFinite(r) ? r :
        centsR(computeR(await fetchRound(i), "long", 5).r) / 100));
    } catch {
      el.textContent = "Jämförelsen med Long visas när dagens diagram kan hämtas.";
      lastBenchmarkDelta = null;
      return;
    }
    try {
      await changeState(latest => {
        const rounds = latest.days[puzzleNo]?.rounds;
        if (rounds?.length !== ROUNDS) return false;
        rounds.forEach((round, i) => { round.long5R = scores[i]; });
        return true;
      });
    } catch { /* Jämförelsen går fortfarande att visa från minnet. */ }
  }
  const baseline = scores.reduce(addR, 0);
  const difference = addR(dayR(d), -baseline);
  lastBenchmarkDelta = difference;
  const comparison = difference === 0 ? "Du fick samma poäng." :
    `Dina val gav ${fmtR(Math.abs(difference)).replace("+", "")} ${difference > 0 ? "mer" : "mindre"}.`;
  el.textContent = `Long med 5 % stopp i alla fem rundor hade gett ${fmtR(baseline)}. ${comparison}`;
}

async function revealAndScore(choice) {
  if (activeRound === null) return;
  if (mode === "daily" && !checkDay(true)) return;
  if (mode === "survival" && choice === "pass" &&
      survivalState?.run.consecutivePasses >= SURVIVAL_MAX_CONSECUTIVE_PASS) return;

  const index = activeRound;
  const request = loadId;
  activeRound = null;
  highlightSide = null;
  updateStopReadout(null);
  setDecisions(false);

  const res = computeR(puzzle, choice, selectedStop);
  const analysis = analyzeRound(puzzle, choice, selectedStop, meta);
  const round = {
    choice,
    stopPct: selectedStop,
    r: centsR(res.r) / 100,
    stopped: res.stopped,
    ticker: meta.ticker,
    year: Number(meta.decision.slice(0, 4)),
    category: meta.category,
    long5R: centsR(computeR(puzzle, "long", 5).r) / 100,
    passSave: analysis.passSave,
  };

  if (mode === "practice") {
    recordPracticeSession(round.r);
  } else if (mode === "duel" && duelState) {
    duelState.rounds.push({ ...round, puzzleIndex: fileIndexFor(index) });
  } else if (mode === "survival" && survivalState) {
    survivalState.run = advanceSurvivalRun(survivalState.run, {
      ...round,
      puzzleIndex: fileIndexFor(index),
    });
    const run = survivalState.run;
    const prevBest = state.survivalBest || { rounds: 0, totalR: 0 };
    const isBetter = run.rounds > prevBest.rounds ||
      (run.rounds > 0 && run.rounds === prevBest.rounds && run.totalR > prevBest.totalR);
    if (isBetter) {
      survivalState.isNewBest = true;
      const nextBest = { rounds: run.rounds, totalR: run.totalR };
      state.survivalBest = nextBest;
      try {
        await changeState(latest => {
          const cur = latest.survivalBest || { rounds: 0, totalR: 0 };
          if (nextBest.rounds > cur.rounds ||
              (nextBest.rounds === cur.rounds && nextBest.totalR > cur.totalR)) {
            latest.survivalBest = nextBest;
            return true;
          }
          return false;
        });
      } catch { /* Överlevnadsläge fortsätter även om lagring nekas. */ }
      if (request !== loadId) return;
    }
  } else {
    try {
      const saved = await changeState(latest => {
        if (stockholmDayIndex() !== dayIndex) return false;
        const ok = recordRound(latest, dayIndex, index, round);
        if (ok) latest.onboardingDismissed = true;
        return ok;
      });
      if (request !== loadId || !checkDay()) return;
      if (!saved) { renderSavedDay(); return; }
    } catch {
      showSaveError();
      if (request === loadId && checkDay()) {
        activeRound = index;
        setDecisions(true);
      }
      return;
    }
  }

  viewingRoundIndex = index;
  isPlaying = true;
  updateHeader();

  const totalSteps = Math.max(1, puzzle.o.length - puzzle.visible);
  $("playback-day").textContent = `Dag 1 / ${totalSteps}`;
  const pbR = $("playback-r");
  pbR.textContent = "0.0R";
  setRColorClass(pbR, 0);
  setPlayingUi(true);

  let playbackCompleted = false;
  const renderOpts = {
    colorblind: isColorblind(),
    logScale: isLogScale(),
    theme: activeTheme(),
    indicators: activeIndicators(),
  };

  const controller = ChartleChart.playOutcome({
    container: $("chart"),
    puzzle,
    choice,
    stopPct: round.stopPct,
    outcome: res,
    renderOpts,
    onStep: ({ step, totalSteps: steps, liveR, rDelta, stoppedHere, isGap }) => {
      if (request !== loadId) return;
      $("playback-day").textContent = `Dag ${step} / ${steps}`;
      const rEl = $("playback-r");
      rEl.textContent = fmtR(liveR);
      setRColorClass(rEl, liveR);
      if (window.ChartleSound) {
        if (stoppedHere) ChartleSound.playStopHit(isGap);
        else if (choice !== "pass") ChartleSound.playCandleTick(rDelta);
      }
    },
    onComplete: () => {
      if (request !== loadId) return;
      playbackCompleted = true;
      playback = null;
      isPlaying = false;
      setPlayingUi(false);
      lastChartSpec = {
        puzzle,
        n: puzzle.o.length,
        choice,
        stopPct: round.stopPct,
        outcome: res,
        previewStop: null,
        highlightSide: null,
        colorblind: isColorblind(),
        logScale: isLogScale(),
        theme: activeTheme(),
        indicators: activeIndicators(),
        interactive: true,
        onHoverChoice: null,
      };
      $("chart").setAttribute("aria-label", "Kursdiagram med 70 candlesticks inklusive tio utfallsdagar, MA10, MA20 och volym");
      if (window.ChartleSound && !prefersReducedMotion()) {
        ChartleSound.playRoundResult(round.r, choice);
      }
      updateHeader();
      showRoundResult(round, res, analysis);
    },
  });
  if (!playbackCompleted) playback = controller;
}

function skipPlayback() {
  if (playback) playback.skip();
}

function cancelPlayback() {
  if (playback) {
    playback.cancel();
    playback = null;
  }
  isPlaying = false;
  setPlayingUi(false);
}

function showLoadError(round, finishedRound) {
  ChartleChart.destroy($("chart"));
  lastChartSpec = null;
  updateAtrBadge();
  const box = document.createElement("div");
  box.className = "load-error";
  const msg = document.createElement("p");
  msg.textContent = "Kunde inte ladda charten. Kontrollera nätverket och försök igen.";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "retry-btn";
  retry.textContent = "Försök igen";
  retry.addEventListener("click", () => loadRound(round, finishedRound));
  box.append(msg, retry);
  $("chart").replaceChildren(box);
  $("controls").classList.add("hidden");
  $("review-caption").classList.add("hidden");
}

function resetPracticeBoard() {
  if (!puzzle || !meta) { loadRound(0); return; }
  cancelPlayback();
  viewingRoundIndex = null;
  highlightSide = null;
  updateStopReadout(null);
  updateAtrBadge(selectedStop);
  $("round-result").classList.add("hidden");
  $("review-caption").classList.add("hidden");
  drawChart(puzzle.visible);
  $("chart").setAttribute("aria-label", `Kursdiagram med ${puzzle.visible} candlesticks, MA10, MA20 och volym`);
  activeRound = 0;
  setDecisions(true);
  $("controls").classList.remove("hidden");
}

async function loadRound(round, finishedRound = null) {
  const request = ++loadId;
  cancelPlayback();
  viewingRoundIndex = null;
  activeRound = null;
  highlightSide = null;
  updateStopReadout(null);
  setDecisions(false);
  $("controls").classList.add("hidden");
  $("round-result").classList.add("hidden");
  $("review-caption").classList.add("hidden");
  if (!finishedRound) $("day-summary").classList.add("hidden");
  $("chart").setAttribute("aria-busy", "true");
  $("chart-loading").classList.remove("hidden");
  try {
    const loaded = await fetchRound(round);
    if (request !== loadId) return;
    const parsed = JSON.parse(atob(loaded.meta));
    if (!parsed || typeof parsed !== "object" || typeof parsed.ticker !== "string" ||
        typeof parsed.decision !== "string" || !Number.isFinite(parsed.fwdRetPct))
      throw new Error("Pusslet har ogiltig metadata");
    puzzle = loaded;
    meta = parsed;
    loadedRoundKey = `${mode}:${fileIndexFor(round)}`;
    const n = finishedRound ? puzzle.o.length : puzzle.visible;
    let outcome = null;
    if (finishedRound) {
      const stopPct = Number.isFinite(finishedRound.stopPct) && finishedRound.stopPct > 0
        ? finishedRound.stopPct : 5;
      outcome = computeR(puzzle, finishedRound.choice, stopPct);
      updateAtrBadge(stopPct);
      drawChart(n, finishedRound.choice, stopPct, outcome, true);
      showReviewCaption(round, { ...finishedRound, stopPct }, outcome);
    } else {
      updateAtrBadge(selectedStop);
      drawChart(n, null, selectedStop, null, true);
    }
    if (request !== loadId) return;
    $("chart").setAttribute("aria-label", `Kursdiagram med ${n} candlesticks, MA10, MA20 och volym`);
    if (!finishedRound && checkDay()) {
      activeRound = round;
      setDecisions(true);
      $("controls").classList.remove("hidden");
    }
    updateHeader();
  } catch (err) {
    if (request !== loadId) return;
    console.error("Kunde inte ladda runda", round, err);
    showLoadError(round, finishedRound);
  } finally {
    if (request === loadId) {
      $("chart").setAttribute("aria-busy", "false");
      $("chart-loading").classList.add("hidden");
    }
  }
}

function advanceAfterRoundResult() {
  viewingRoundIndex = null;
  if (mode === "practice") {
    nextSequentialPractice();
    return;
  }
  if (mode === "duel" && duelState) {
    if (duelState.rounds.length >= ROUNDS) {
      if (window.ChartleSound && !prefersReducedMotion()) {
        ChartleSound.playDayComplete(dayR({ rounds: duelState.rounds }));
      }
      showDuelSummary();
    } else {
      loadRound(duelState.rounds.length);
    }
    return;
  }
  if (mode === "survival" && survivalState) {
    if (!survivalState.run.alive) {
      if (window.ChartleSound && !prefersReducedMotion()) {
        ChartleSound.playDayComplete(survivalState.run.totalR);
      }
      showSurvivalSummary();
    } else {
      survivalState.deckPos += 1;
      if (survivalState.deckPos >= survivalState.deck.length) {
        survivalState.deck = shuffledPracticeDeck();
        survivalState.deckPos = 0;
      }
      survivalState.currentPuzzleIndex = survivalState.deck[survivalState.deckPos];
      loadRound(survivalState.run.history.length);
    }
    return;
  }
  const d = day();
  if (d.rounds.length >= ROUNDS) {
    inspectedRound = ROUNDS - 1;
    if (window.ChartleSound && !prefersReducedMotion()) {
      ChartleSound.playDayComplete(dayR(d));
    }
    showDaySummary();
  } else if (checkDay(true)) {
    loadRound(d.rounds.length);
  }
}

$("btn-next").addEventListener("click", advanceAfterRoundResult);
$("btn-practice-next").addEventListener("click", randomPractice);
$("btn-skip-playback").addEventListener("click", skipPlayback);

document.querySelectorAll(".stop-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".stop-btn").forEach(b => b.classList.remove("selected"));
    btn.classList.add("selected");
    document.querySelectorAll(".stop-btn").forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
    selectedStop = parseInt(btn.dataset.stop, 10);
    if (window.ChartleSound) ChartleSound.playStopSelect();
    updateStopReadout();
    updateAtrBadge(selectedStop);
    if (activeRound !== null && puzzle) drawChart(puzzle.visible);
  });
});

function setHighlightSide(side) {
  if (highlightSide === side || activeRound === null || !puzzle) return;
  highlightSide = side;
  updateStopReadout(side);
  drawChart(puzzle.visible);
}

for (const [id, side] of [["btn-long", "long"], ["btn-short", "short"]]) {
  const btn = $(id);
  btn.addEventListener("mouseenter", () => setHighlightSide(side));
  btn.addEventListener("mouseleave", () => setHighlightSide(null));
  btn.addEventListener("focus", () => setHighlightSide(side));
  btn.addEventListener("blur", () => setHighlightSide(null));
}

$("btn-long").addEventListener("click", () => revealAndScore("long"));
$("btn-short").addEventListener("click", () => revealAndScore("short"));
$("btn-pass").addEventListener("click", () => revealAndScore("pass"));

// Klick i charten hoppar över utspelningen.
$("chart").addEventListener("click", skipPlayback);

// Lås upp Web Audio vid första användargesten.
const unlockAudioOnce = () => { if (window.ChartleSound) ChartleSound.unlock(); };
document.addEventListener("pointerdown", unlockAudioOnce, { once: true, passive: true });
document.addEventListener("keydown", unlockAudioOnce, { once: true, passive: true });

// --- Tangentbord -------------------------------------------------------------
const KEY_DECISION = { l: "btn-long", s: "btn-short", a: "btn-pass", p: "btn-pass" };
const KEY_STOP = { 1: "2", 2: "5", 3: "8" };

function anyModalOpen() {
  return !$("stats-backdrop").classList.contains("hidden") ||
    !$("help-backdrop").classList.contains("hidden");
}

function clickDecision(id) {
  if ($("controls").classList.contains("hidden")) return;
  const btn = $(id);
  if (btn && !btn.disabled) btn.click();
}

document.addEventListener("keydown", (event) => {
  const tag = event.target?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" ||
      event.metaKey || event.ctrlKey || event.altKey) return;
  if (anyModalOpen()) return;

  const key = event.key.toLowerCase();
  if (key === "g") {
    const logBtn = $("btn-log-scale");
    if (logBtn && !logBtn.disabled) { event.preventDefault(); logBtn.click(); }
    return;
  }
  if (key === "m") {
    const soundBtn = $("btn-sound");
    if (soundBtn && !soundBtn.disabled) { event.preventDefault(); soundBtn.click(); }
    return;
  }
  if (key === "t") {
    const themeBtn = $("btn-theme");
    if (themeBtn && !themeBtn.disabled) { event.preventDefault(); themeBtn.click(); }
    return;
  }
  if (key === " " || key === "spacebar") {
    if (playback) { event.preventDefault(); skipPlayback(); }
    return;
  }
  if (key === "enter") {
    const focused = event.target?.closest?.("button, a, [role='button']");
    if (focused && focused.id !== "btn-next") return;
    if (!$("round-result").classList.contains("hidden")) { event.preventDefault(); $("btn-next").click(); }
    return;
  }
  if (!$("day-summary").classList.contains("hidden") && !event.target?.closest?.("#lb-tabs")) {
    const rounds = summaryRoundsForMode();
    if (rounds.length > 0) {
      if (key >= "1" && key <= String(Math.min(9, rounds.length))) {
        event.preventDefault();
        inspectSummaryRound(Number(key) - 1);
        return;
      }
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        const delta = event.key === "ArrowRight" ? 1 : -1;
        const next = (inspectedRound + delta + rounds.length) % rounds.length;
        inspectSummaryRound(next);
        return;
      }
    }
  }
  if (KEY_STOP[key] && !$("controls").classList.contains("hidden")) {
    const btn = document.querySelector(`.stop-btn[data-stop="${KEY_STOP[key]}"]`);
    if (btn && !btn.disabled) btn.click();
    return;
  }
  if (KEY_DECISION[key]) clickDecision(KEY_DECISION[key]);
});

// --- Modaler (statistik & hjälp) ---------------------------------------------
let activeModal = null;
let focusBeforeModal = null;
const pageRegions = () => [...document.querySelectorAll("body > header, body > main, body > footer")];

function openModal(backdropId, panelId, closeBtnId) {
  if (activeModal) closeModal();
  focusBeforeModal = document.activeElement;
  activeModal = { backdropId, panelId };
  for (const region of pageRegions()) region.inert = true;
  $(backdropId).classList.remove("hidden");
  $(closeBtnId).focus();
}

function closeModal() {
  if (!activeModal) return;
  const { backdropId } = activeModal;
  activeModal = null;
  $(backdropId).classList.add("hidden");
  for (const region of pageRegions()) region.inert = false;
  if (focusBeforeModal && typeof focusBeforeModal.focus === "function") focusBeforeModal.focus();
  else $("btn-stats").focus();
  focusBeforeModal = null;
}

document.addEventListener("keydown", (event) => {
  if (!activeModal) return;
  if (event.key === "Escape") { closeModal(); return; }
  if (event.key !== "Tab") return;
  const panel = $(activeModal.panelId);
  const focusable = [...panel.querySelectorAll(
    'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )].filter(el => !el.closest(".hidden") && !el.classList.contains("sr-only"));
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault(); last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault(); first.focus();
  }
});

// --- SVG-ikoner för utmärkelser (noll råa emojis, noll inline-stilar) --------
const BADGE_ICON_PATHS = {
  first: ["M10 3v14", "M5 7h10", "M6.5 14.5l3.5-3.5 3.5 3.5"],
  sniper: ["M10 3v3M10 14v3M3 10h3M14 10h3", "M10 10m-4.5 0a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0 -9 0"],
  cap: ["M4 14l4-5 3 3 5-6", "M12 6h4v4", "M4 17h12"],
  perfect: ["M10 3l2.1 4.3 4.7.7-3.4 3.3.8 4.7L10 13.8 5.8 16l.8-4.7L3.2 8l4.7-.7z"],
  ice: ["M10 3v14M4 6.5l12 7M16 6.5l-12 7"],
  bear: ["M4 6l5 5 3-3 4 6", "M12 14h4v-4"],
  benchmark: ["M4 15h12", "M6 12V9M10 12V6M14 12V4"],
  streak7: ["M11 3L5.5 11h4.5l-1 6 5.5-8H10z"],
  streak30: ["M4 14l2-7 4 3 4-3 2 7z", "M4 16.5h12"],
  edge: ["M4 14l4-4 3 2 5-6", "M4 16h12"],
  century: ["M4 6v8", "M9.5 6a2.5 4 0 1 0 0 8a2.5 4 0 1 0 0 -8", "M15.5 6a2.5 4 0 1 0 0 8a2.5 4 0 1 0 0 -8"],
  survivor: ["M10 3l6 2.5v4.5c0 3.7-2.6 6.2-6 7.5-3.4-1.3-6-3.8-6-7.5V5.5z"],
};

function createSvgIcon(paths) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("width", "15");
  svg.setAttribute("height", "15");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.7");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

// --- Statistik ---------------------------------------------------------------
function buildRecentCurvePoints() {
  const keys = Object.keys(state.days || {}).map(Number).sort((a, b) => a - b);
  const points = [];
  let cum = 0;
  for (const dayNo of keys) {
    const d = state.days[dayNo];
    if (!d || !Array.isArray(d.rounds) || d.rounds.length < ROUNDS) continue;
    const dR = dayR(d);
    cum = addR(cum, dR);
    points.push({ day: dayNo, dayR: dR, cumR: cum });
  }
  return points;
}

function renderStats() {
  applyTheme();
  const s = statsSummary(state);
  const empty = s.days === 0;
  $("stats-empty").classList.toggle("hidden", !empty);
  $("stats-tiles").classList.toggle("hidden", empty);
  $("stats-choices").classList.toggle("hidden", empty);
  if (empty) {
    $("stats-rank-card").classList.add("hidden");
    $("stats-expectancy").classList.add("hidden");
    $("stats-advanced").classList.add("hidden");
    $("stats-coaching").classList.add("hidden");
    $("stats-curve-wrap").classList.add("hidden");
    $("stats-badges-wrap").classList.add("hidden");
    $("stats-stops-wrap").classList.add("hidden");
    $("stats-categories-wrap").classList.add("hidden");
    $("stats-note").textContent = state.survivalBest?.rounds > 0
      ? `Överlevnadsbästa: ${state.survivalBest.rounds} rundor (${fmtR(state.survivalBest.totalR)}).`
      : "";
    return;
  }

  // Trader-rang & progressmätare (<progress> utan inline-stil)
  const rank = computeTraderRank(state);
  const rankCard = $("stats-rank-card");
  rankCard.replaceChildren();
  const rankTop = document.createElement("div");
  rankTop.className = "rank-card-top";
  const rankTitle = document.createElement("span");
  rankTitle.className = "rank-title";
  rankTitle.textContent = rank.title;
  const rankTier = document.createElement("span");
  rankTier.className = "rank-tier-pill";
  rankTier.textContent = `Nivå ${rank.tier}/${rank.maxTier}`;
  rankTop.append(rankTitle, rankTier);
  const meter = document.createElement("progress");
  meter.className = "rank-meter";
  meter.value = rank.progressPct;
  meter.max = 100;
  meter.setAttribute("aria-label", `Framsteg i rang: ${rank.progressPct}%`);
  const rankHint = document.createElement("div");
  rankHint.className = "rank-hint";
  rankHint.textContent = rank.nextHint;
  rankCard.append(rankTop, meter, rankHint);
  rankCard.classList.remove("hidden");

  // Exakt 6 .stat-tile-rutor (E2E-kontrakt)
  const tiles = [
    ["Spelade dagar", String(s.days), null],
    ["Positiva dagar", `${s.positivePct}%`, null],
    ["Snitt per dag", fmtR(s.avgR), s.avgR],
    ["Bästa dag", fmtR(s.bestDay), s.bestDay],
    ["Nuvarande streak", `🔥 ${currentStreak()}`, null],
    ["Längsta streak", `🔥 ${s.maxStreak}`, null],
  ];
  const tileBox = $("stats-tiles");
  tileBox.replaceChildren();
  for (const [label, value, colorVal] of tiles) {
    const tile = document.createElement("div");
    tile.className = "stat-tile";
    const v = document.createElement("div");
    v.className = "stat-value";
    v.textContent = value;
    if (colorVal !== null && colorVal !== 0) setRColorClass(v, colorVal);
    const l = document.createElement("div");
    l.className = "stat-label";
    l.textContent = label;
    tile.append(v, l);
    tileBox.appendChild(tile);
  }

  // Snittvinst / Snittförlust / Profit factor
  const expEl = $("stats-expectancy");
  const hasTrades = (s.wins + s.losses) > 0;
  expEl.classList.toggle("hidden", !hasTrades);
  if (hasTrades) {
    expEl.replaceChildren();
    const span = (txt, r) => {
      const el = document.createElement("strong");
      el.textContent = txt;
      if (r !== null) setRColorClass(el, r);
      return el;
    };
    const parts = [
      "Snittvinst ", span(s.wins ? fmtR(s.avgWinR) : "—", s.wins ? s.avgWinR : null),
      " · Snittförlust ", span(s.losses ? fmtR(s.avgLossR) : "—", s.losses ? s.avgLossR : null),
    ];
    if (s.profitFactor !== null) {
      parts.push(" · Profit factor ", span(fmtNum(Math.round(s.profitFactor * 100) / 100), s.profitFactor >= 1 ? 1 : -1));
    }
    expEl.append(...parts);
  }

  // Avancerade nyckeltal: Expectancy / affär & Max drawdown
  const advEl = $("stats-advanced");
  advEl.replaceChildren();
  const makeAdv = (label, value, colorVal) => {
    const row = document.createElement("div");
    row.className = "adv-metric";
    const lbl = document.createElement("span");
    lbl.textContent = label;
    const val = document.createElement("strong");
    val.textContent = value;
    if (colorVal !== null && colorVal !== 0) setRColorClass(val, colorVal);
    row.append(lbl, val);
    return row;
  };
  advEl.append(
    makeAdv("Expectancy / affär", fmtR(s.expectancyR), s.expectancyR),
    makeAdv("Max drawdown", fmtR(s.maxDrawdownR), s.maxDrawdownR < 0 ? s.maxDrawdownR : 0),
  );
  advEl.classList.remove("hidden");

  // Personliga coaching-insikter
  const insights = coachingInsights(state);
  const coachEl = $("stats-coaching");
  coachEl.replaceChildren();
  if (insights.length > 0) {
    for (const item of insights) {
      const card = document.createElement("div");
      card.className = "coach-item";
      if (item.tone === "win" || item.tone === "warn") card.classList.add(`tone-${item.tone}`);
      const title = document.createElement("strong");
      title.textContent = item.title;
      card.append(title, item.text);
      coachEl.appendChild(card);
    }
    coachEl.classList.remove("hidden");
  } else {
    coachEl.classList.add("hidden");
  }

  // 30-dagars R-kurva
  const points = buildRecentCurvePoints();
  const showCurve = points.length >= 2;
  $("stats-curve-wrap").classList.toggle("hidden", !showCurve);
  if (showCurve) {
    ChartleChart.renderSparkline($("stats-curve"), points, {
      colorblind: isColorblind(),
      theme: activeTheme(),
    });
  }

  // Utmärkelser (12 märken med skarpa SVG-ikoner)
  const badges = evaluateBadges(state);
  const badgesEl = $("stats-badges");
  badgesEl.replaceChildren();
  for (const b of badges) {
    const card = document.createElement("div");
    card.className = `badge-card ${b.unlocked ? "is-unlocked" : "is-locked"}`;
    const iconBox = document.createElement("span");
    iconBox.className = "badge-icon";
    iconBox.appendChild(createSvgIcon(BADGE_ICON_PATHS[b.icon] || BADGE_ICON_PATHS.first));
    const body = document.createElement("div");
    const title = document.createElement("span");
    title.className = "badge-title";
    title.textContent = b.title;
    const desc = document.createElement("span");
    desc.className = "badge-desc";
    desc.textContent = b.desc;
    body.append(title, desc);
    card.append(iconBox, body);
    badgesEl.appendChild(card);
  }
  $("stats-badges-wrap").classList.remove("hidden");

  // Riktningstabell
  const table = $("stats-choices");
  table.replaceChildren();
  const thead = document.createElement("thead");
  const header = document.createElement("tr");
  for (const text of ["Riktning", "Antal", "Träff", "Snitt"]) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = text;
    header.appendChild(th);
  }
  thead.appendChild(header);
  table.appendChild(thead);
  const tbody = document.createElement("tbody");
  for (const name of ["long", "short", "pass"]) {
    const choice = s.choices[name];
    const tr = document.createElement("tr");
    const td = (txt, colorVal = null) => {
      const el = document.createElement("td");
      el.textContent = txt;
      if (colorVal !== null && colorVal !== 0) setRColorClass(el, colorVal);
      return el;
    };
    tr.append(
      td(CHOICE_LABEL[name]),
      td(String(choice.n)),
      td(name === "pass" ? "—" : `${choice.winPct}%`),
      td(name === "pass" ? "—" : fmtR(choice.avgR), name === "pass" || !choice.n ? null : choice.avgR),
    );
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);

  // Stoppnivå-tabell (2% / 5% / 8%)
  const totalStopTrades = STOP_LEVELS.reduce((sum, lvl) => sum + s.stops[String(lvl)].n, 0);
  $("stats-stops-wrap").classList.toggle("hidden", totalStopTrades === 0);
  if (totalStopTrades > 0) {
    const stopTable = $("stats-stops");
    stopTable.replaceChildren();
    const sHead = document.createElement("thead");
    const sRow = document.createElement("tr");
    for (const text of ["Stop", "Antal", "Utstoppad", "Träff", "Snitt"]) {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = text;
      sRow.appendChild(th);
    }
    sHead.appendChild(sRow);
    stopTable.appendChild(sHead);
    const sBody = document.createElement("tbody");
    for (const level of STOP_LEVELS) {
      const st = s.stops[String(level)];
      const tr = document.createElement("tr");
      const td = (txt, colorVal = null) => {
        const el = document.createElement("td");
        el.textContent = txt;
        if (colorVal !== null && colorVal !== 0) setRColorClass(el, colorVal);
        return el;
      };
      tr.append(
        td(`${level}%`),
        td(String(st.n)),
        td(st.n ? `${st.stoppedPct}%` : "—"),
        td(st.n ? `${st.winPct}%` : "—"),
        td(st.n ? fmtR(st.avgR) : "—", st.n ? st.avgR : null),
      );
      sBody.appendChild(tr);
    }
    stopTable.appendChild(sBody);
  }

  // Per bolagstyp
  const catEntries = Object.entries(s.categories || {}).sort((a, b) => b[1].n - a[1].n);
  $("stats-categories-wrap").classList.toggle("hidden", catEntries.length === 0);
  if (catEntries.length > 0) {
    const catTable = $("stats-categories");
    catTable.replaceChildren();
    const cHead = document.createElement("thead");
    const cRow = document.createElement("tr");
    for (const text of ["Bolagstyp", "Affärer", "Träff", "Snitt"]) {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = text;
      cRow.appendChild(th);
    }
    cHead.appendChild(cRow);
    catTable.appendChild(cHead);
    const cBody = document.createElement("tbody");
    for (const [key, cat] of catEntries) {
      const tr = document.createElement("tr");
      const td = (txt, colorVal = null) => {
        const el = document.createElement("td");
        el.textContent = txt;
        if (colorVal !== null && colorVal !== 0) setRColorClass(el, colorVal);
        return el;
      };
      const label = CATEGORY_LABEL[key] || key;
      tr.append(
        td(label.charAt(0).toUpperCase() + label.slice(1)),
        td(String(cat.n)),
        td(`${cat.winPct}%`),
        td(fmtR(cat.avgR), cat.avgR),
      );
      cBody.appendChild(tr);
    }
    catTable.appendChild(cBody);
  }

  const baseNote = s.days === 1
    ? "Baserat på 1 spelad dag."
    : `Baserat på ${s.days} spelade dagar.`;
  const survNote = state.survivalBest?.rounds > 0
    ? ` Överlevnadsbästa: ${state.survivalBest.rounds} rundor (${fmtR(state.survivalBest.totalR)}).`
    : "";
  $("stats-note").textContent = baseNote + survNote;
}

function openStats() {
  renderStats();
  clearImportConfirmation();
  $("backup-feedback").textContent = "";
  openModal("stats-backdrop", "stats-panel", "btn-stats-close");
}

function openHelp() {
  openModal("help-backdrop", "help-panel", "btn-help-close");
}

$("btn-stats").addEventListener("click", openStats);
$("btn-stats-close").addEventListener("click", closeModal);
$("stats-backdrop").addEventListener("click", (event) => {
  if (event.target === $("stats-backdrop")) closeModal();
});

$("btn-help").addEventListener("click", openHelp);
$("btn-help-close").addEventListener("click", closeModal);
$("help-backdrop").addEventListener("click", (event) => {
  if (event.target === $("help-backdrop")) closeModal();
});

// --- Inställningar: Tema, Ljud, Indikatorer, Log, Färgblind, Onboarding ------
async function setThemePreference(nextTheme) {
  state.theme = nextTheme;
  applyTheme();
  redrawChart();
  if (todaySummary && !$("community-pulse").classList.contains("hidden")) {
    renderCommunityPulse(todaySummary);
  }
  if (!$("stats-backdrop").classList.contains("hidden")) renderStats();
  try {
    await changeState(latest => {
      latest.theme = nextTheme;
      return true;
    });
  } catch {
    state.theme = nextTheme;
    showSaveError();
  }
  applyTheme();
  redrawChart();
}

$("btn-theme").addEventListener("click", () => {
  if (window.ChartleSound) ChartleSound.playClick();
  setThemePreference(isLightTheme() ? "dark" : "light");
});
$("theme-toggle").addEventListener("change", (event) => {
  setThemePreference(event.target.checked ? "light" : "dark");
});

async function setSoundPreference(nextSound) {
  state.sound = Boolean(nextSound);
  applyTheme();
  if (state.sound && window.ChartleSound) {
    ChartleSound.unlock();
    ChartleSound.playClick();
  }
  try {
    await changeState(latest => {
      latest.sound = Boolean(nextSound);
      return true;
    });
  } catch {
    state.sound = Boolean(nextSound);
    showSaveError();
  }
  applyTheme();
}

$("btn-sound").addEventListener("click", () => setSoundPreference(!isSoundEnabled()));
$("sound-toggle").addEventListener("change", (event) => setSoundPreference(event.target.checked));

$("btn-onboarding-dismiss").addEventListener("click", async () => {
  state.onboardingDismissed = true;
  updateOnboarding();
  try {
    await changeState(latest => {
      latest.onboardingDismissed = true;
      return true;
    });
  } catch { /* Redan gömd lokalt. */ }
});

for (const [id, key] of [
  ["btn-ind-bb", "bb"],
  ["btn-ind-sr", "sr"],
  ["btn-ind-rsi", "rsi"],
]) {
  $(id)?.addEventListener("click", async () => {
    const cur = activeIndicators();
    const nextVal = !cur[key];
    state.indicators = { ...cur, [key]: nextVal };
    if (window.ChartleSound) ChartleSound.playClick();
    applyTheme();
    redrawChart();
    try {
      await changeState(latest => {
        latest.indicators = { ...(latest.indicators || { bb: false, sr: false, rsi: false }), [key]: nextVal };
        return true;
      });
    } catch {
      state.indicators = { ...cur, [key]: nextVal };
      showSaveError();
    }
    applyTheme();
    redrawChart();
  });
}

$("btn-log-scale").addEventListener("click", async () => {
  const next = !isLogScale();
  state.logScale = next;
  if (window.ChartleSound) ChartleSound.playClick();
  applyTheme();
  redrawChart();
  try {
    await changeState(latest => {
      latest.logScale = next;
      return true;
    });
  } catch {
    state.logScale = next;
    showSaveError();
  }
  applyTheme();
  redrawChart();
});

$("cb-toggle").addEventListener("change", async (event) => {
  const checked = event.target.checked;
  state.colorblind = checked;
  applyTheme();
  updateHeader();
  redrawChart();
  try {
    await changeState(latest => {
      latest.colorblind = checked;
      return true;
    });
  } catch {
    state.colorblind = checked;
    showSaveError();
  }
  applyTheme();
  updateHeader();
  redrawChart();
  if (!$("day-summary").classList.contains("hidden")) {
    const rounds = summaryRoundsForMode();
    $("summary-emoji").textContent = summaryEmoji(rounds, isColorblind());
    renderRoundHistory(rounds);
    if (todaySummary && mode === "daily") renderCommunityPulse(todaySummary);
  }
  renderStats();
});

// --- Export & import av sparning ---------------------------------------------
$("btn-export-copy").addEventListener("click", async () => {
  try {
    const data = ChartleStorage.exportData();
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(data);
      setFeedback("backup-feedback", "Sparningen kopierades till urklipp.", "success");
    } else {
      $("import-box").classList.remove("hidden");
      $("import-text").value = data;
      $("import-text").select();
      setFeedback("backup-feedback", "Kopiera texten i rutan ovan.", "success");
    }
  } catch (err) {
    console.error("Export misslyckades:", err);
    setFeedback("backup-feedback", "Kunde inte kopiera sparningen.", "error");
  }
});

$("btn-export-file").addEventListener("click", () => {
  try {
    const data = ChartleStorage.exportData();
    const blob = new Blob([data], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `chartle-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setFeedback("backup-feedback", "Säkerhetskopia nedladdad.", "success");
  } catch (err) {
    console.error("Fil-export misslyckades:", err);
    setFeedback("backup-feedback", "Kunde inte ladda ner sparningen.", "error");
  }
});

let pendingImportText = null;

function clearImportConfirmation() {
  pendingImportText = null;
  $("import-confirm").classList.add("hidden");
  $("import-confirm-text").textContent = "";
}

$("btn-import-toggle").addEventListener("click", () => {
  $("import-box").classList.toggle("hidden");
  clearImportConfirmation();
  if (!$("import-box").classList.contains("hidden")) $("import-text").focus();
});

function requestImportConfirmation(rawText) {
  try {
    const { summary } = ChartleStorage.parseBackup(rawText);
    pendingImportText = rawText;
    const who = summary.playerName ? `"${summary.playerName}"` : "anonym profil";
    const daysTxt = `${summary.days} ${summary.days === 1 ? "dag" : "dagar"}`;
    $("import-confirm-text").textContent =
      `Återställ ${who} (${daysTxt} · Σ ${fmtR(summary.totalR)} · 🔥 ${summary.streak})? ` +
      "Din nuvarande lokala sparning ersätts.";
    $("import-confirm").classList.remove("hidden");
    setFeedback("backup-feedback", "");
    $("btn-import-confirm").focus();
  } catch (err) {
    clearImportConfirmation();
    setFeedback("backup-feedback", err?.message || "Kunde inte läsa säkerhetskopian.", "error");
  }
}

async function confirmImport() {
  if (!pendingImportText) return;
  const rawText = pendingImportText;
  try {
    const result = await ChartleStorage.importData(rawText);
    state = result.state;
    submitLockedPermanently = false;
    clearImportConfirmation();
    applyTheme();
    renderStats();
    renderSavedDay();
    $("import-text").value = "";
    $("import-box").classList.add("hidden");
    setFeedback("backup-feedback", "Sparningen återställdes!", "success");
  } catch (err) {
    clearImportConfirmation();
    setFeedback("backup-feedback", err?.message || "Kunde inte läsa säkerhetskopian.", "error");
  }
}

$("btn-import-apply").addEventListener("click", () => requestImportConfirmation($("import-text").value));
$("btn-import-confirm").addEventListener("click", confirmImport);
$("btn-import-cancel").addEventListener("click", () => {
  clearImportConfirmation();
  setFeedback("backup-feedback", "Återställningen avbröts.");
});
$("import-file").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  try {
    const text = await file.text();
    requestImportConfirmation(text);
  } catch {
    setFeedback("backup-feedback", "Kunde inte läsa filen.", "error");
  }
});

// --- Lägesbyten (Övning, Duell, Överlevnad) & Delning ------------------------
function enterPractice(idx, pushHistory = true) {
  mode = "practice";
  practiceIndex = puzzleFileIndex(idx);
  duelState = null;
  survivalState = null;
  if (pushHistory && typeof history?.pushState === "function") {
    history.pushState({ mode: "practice", p: practiceIndex }, "", `?p=${practiceIndex}`);
  }
  updateTitleNo();
  $("notice").classList.add("hidden");
  $("new-day").classList.add("hidden");
  $("day-summary").classList.add("hidden");
  updateHeader();
  loadRound(0);
}

function randomPractice() {
  const available = practicePool(stockholmDayIndex(), mode === "practice" ? practiceIndex : null);
  const idx = available[Math.floor(Math.random() * available.length)];
  enterPractice(idx, true);
}

function nextSequentialPractice() {
  const available = practicePool(stockholmDayIndex(), mode === "practice" ? practiceIndex : null);
  const next = available.find((i) => i > practiceIndex) ?? available[0];
  enterPractice(next, true);
}

function startNewDuel(pushHistory = true) {
  const ids = pickDuelPuzzles(stockholmDayIndex(), ROUNDS);
  mode = "duel";
  practiceIndex = 0;
  duelState = { ids, targetR: null, challengerName: "", rounds: [] };
  survivalState = null;
  if (pushHistory && typeof history?.pushState === "function") {
    history.pushState({ mode: "duel" }, "", `?c=${encodeDuelParam(ids)}`);
  }
  updateTitleNo();
  $("notice").classList.add("hidden");
  $("new-day").classList.add("hidden");
  $("day-summary").classList.add("hidden");
  updateHeader();
  loadRound(0);
}

function enterSurvival(pushHistory = true) {
  mode = "survival";
  practiceIndex = 0;
  duelState = null;
  survivalState = createSurvivalSession();
  if (pushHistory && typeof history?.pushState === "function") {
    history.pushState({ mode: "survival" }, "", "?mode=survival");
  }
  updateTitleNo();
  $("notice").classList.add("hidden");
  $("new-day").classList.add("hidden");
  $("day-summary").classList.add("hidden");
  updateHeader();
  loadRound(0);
}

window.addEventListener("popstate", () => {
  readModeFromLocation();
  updateTitleNo();
  showCalendarNotice();
  checkDay();
  renderSavedDay();
});

$("btn-try").addEventListener("click", randomPractice);
$("btn-practice").addEventListener("click", randomPractice);
$("btn-mode-practice").addEventListener("click", randomPractice);
$("btn-duel-create").addEventListener("click", () => startNewDuel(true));
$("btn-mode-duel").addEventListener("click", () => startNewDuel(true));
$("btn-survival-start").addEventListener("click", () => enterSurvival(true));
$("btn-mode-survival").addEventListener("click", () => enterSurvival(true));
$("btn-replay").addEventListener("click", resetPracticeBoard);

function buildShareTextForCurrentSummary() {
  const baseUrl = shareBaseUrl();
  if (mode === "duel" && duelState) {
    const total = dayR({ rounds: duelState.rounds });
    const duelUrl = buildDuelUrl(baseUrl, duelState.ids, total, state.playerName || "");
    return formatShareText({
      mode: "duel",
      rounds: duelState.rounds,
      totalR: total,
      targetR: duelState.targetR,
      challengerName: duelState.challengerName,
      colorblind: isColorblind(),
      url: duelUrl,
    });
  }
  if (mode === "survival" && survivalState) {
    return formatShareText({
      mode: "survival",
      rounds: survivalState.run.rounds,
      totalR: survivalState.run.totalR,
      bestRounds: state.survivalBest?.rounds || survivalState.run.rounds,
      colorblind: isColorblind(),
      url: `${baseUrl.split(/[?#]/)[0]}?mode=survival`,
    });
  }
  const d = day();
  return formatShareText({
    mode: "daily",
    puzzleNo,
    rounds: d.rounds,
    totalR: dayR(d),
    streak: currentStreak(),
    benchmarkDelta: lastBenchmarkDelta,
    percentile: todaySummary?.me_percentile ?? null,
    colorblind: isColorblind(),
    url: baseUrl,
  });
}

function buildShareCardOptions() {
  if (mode === "duel" && duelState) {
    const total = dayR({ rounds: duelState.rounds });
    const subtitle = Number.isFinite(duelState.targetR)
      ? `Duell mot ${duelState.challengerName || "utmanare"} (${fmtR(duelState.targetR)})`
      : "5 utvalda anonymiserade charts";
    return {
      title: "Chartle Duell",
      subtitle,
      rounds: duelState.rounds,
      totalR: total,
      colorblind: isColorblind(),
      theme: activeTheme(),
    };
  }
  if (mode === "survival" && survivalState) {
    const run = survivalState.run;
    const best = state.survivalBest?.rounds || run.rounds;
    return {
      title: "Chartle Överlevnad",
      subtitle: `${run.rounds} ${run.rounds === 1 ? "runda" : "rundor"} · Bästa ${best}`,
      rounds: run.history,
      totalR: run.totalR,
      colorblind: isColorblind(),
      theme: activeTheme(),
    };
  }
  const d = day();
  return {
    title: `Chartle #${puzzleNo}`,
    subtitle: "Dagens 5 anonymiserade charts",
    rounds: d.rounds,
    totalR: dayR(d),
    streak: currentStreak(),
    benchmarkDelta: lastBenchmarkDelta,
    percentile: todaySummary?.me_percentile ?? null,
    colorblind: isColorblind(),
    theme: activeTheme(),
  };
}

$("btn-share").addEventListener("click", async () => {
  const txt = buildShareTextForCurrentSummary();
  try {
    if (navigator.share) {
      await navigator.share({ text: txt });
    } else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(txt);
      setFeedback("share-feedback", mode === "duel" ? "Duelllänk kopierad till urklipp!" : "Kopierat till urklipp!", "success");
    } else {
      setFeedback("share-feedback", "Urklipp stöds inte här — kopiera resultatet manuellt.", "error");
    }
  } catch (err) {
    if (err?.name === "AbortError") return;
    console.error("Delning misslyckades:", err);
    setFeedback("share-feedback", "Kunde inte kopiera till urklipp.", "error");
  }
});

$("btn-share-card").addEventListener("click", async () => {
  if (!window.ChartleShareCard) return;
  try {
    const res = await ChartleShareCard.shareOrDownload(buildShareCardOptions());
    if (res.method === "share") setFeedback("share-feedback", "Bildkort delat!", "success");
    else if (res.method === "clipboard") setFeedback("share-feedback", "Bildkort kopierat till urklipp!", "success");
    else if (res.method === "download") setFeedback("share-feedback", "Bildkort nedladdat (PNG)!", "success");
  } catch (err) {
    console.error("Bildkort misslyckades:", err);
    setFeedback("share-feedback", "Kunde inte skapa bildkort.", "error");
  }
});

// --- Community Pulse (dagens fält + SVG-histogram utan inline-stilar) --------
function renderCommunityPulse(summary) {
  const box = $("community-pulse");
  if (!box) return;
  if (mode !== "daily" || !summary || !Number.isInteger(summary.count) || summary.count < 1) {
    box.classList.add("hidden");
    box.replaceChildren();
    return;
  }

  box.replaceChildren();
  const head = document.createElement("div");
  head.className = "pulse-head";
  const metaSpan = document.createElement("span");
  const strong = (txt, r = null) => {
    const el = document.createElement("strong");
    el.textContent = txt;
    if (r !== null) setRColorClass(el, r);
    return el;
  };
  metaSpan.append(
    `Dagens fält (${summary.count}): Median `,
    strong(fmtR(summary.median_r), summary.median_r),
    " · Snitt ",
    strong(fmtR(summary.avg_r), summary.avg_r),
    ` · ${summary.positive_pct}% på plus`,
  );
  head.appendChild(metaSpan);

  if (Number.isInteger(summary.me_percentile)) {
    const pill = document.createElement("span");
    pill.className = "pulse-percentile";
    pill.textContent = `Topp ${summary.me_percentile}%`;
    head.appendChild(pill);
  }
  box.appendChild(head);

  const hist = Array.isArray(summary.histogram) ? summary.histogram : [];
  if (hist.length > 0) {
    const light = isLightTheme();
    const cb = isColorblind();
    const barDefault = light ? "#cbd5e1" : "#2c3a4d";
    const barPos = cb ? (light ? "#1d4ed8" : "#3b82f6") : (light ? "#0d8a6f" : "#22c59b");
    const barNeg = cb ? (light ? "#c2510a" : "#f59e0b") : (light ? "#cc2936" : "#f05252");
    const barMe = light ? "#1a66cc" : "#4fa3ff";
    const txtMuted = light ? "#556478" : "#8a97a8";
    const txtStrong = light ? "#0f172a" : "#edf2f7";

    const W = 360;
    const H = 74;
    const padX = 8;
    const padTop = 14;
    const padBot = 18;
    const plotW = W - padX * 2;
    const plotH = H - padTop - padBot;
    const maxCount = Math.max(1, ...hist.map((b) => b.count || 0));
    const slotW = plotW / hist.length;
    const barW = Math.min(40, slotW * 0.68);

    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "pulse-hist-svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Fördelning av dagens poäng i fältet");

    const baseLine = document.createElementNS(SVG_NS, "line");
    baseLine.setAttribute("x1", String(padX));
    baseLine.setAttribute("x2", String(W - padX));
    baseLine.setAttribute("y1", String(padTop + plotH + 0.5));
    baseLine.setAttribute("y2", String(padTop + plotH + 0.5));
    baseLine.setAttribute("stroke", light ? "#d8e0ea" : "#263345");
    baseLine.setAttribute("stroke-width", "1");
    svg.appendChild(baseLine);

    hist.forEach((bucket, idx) => {
      const cx = padX + (idx + 0.5) * slotW;
      const count = bucket.count || 0;
      const h = count > 0 ? Math.max(4, (count / maxCount) * plotH) : 2;
      const y = padTop + plotH - h;
      const isPositiveBucket = idx >= 3;
      const fill = bucket.is_me ? barMe : (count > 0 ? (isPositiveBucket ? barPos : barNeg) : barDefault);

      const rect = document.createElementNS(SVG_NS, "rect");
      rect.setAttribute("x", (cx - barW / 2).toFixed(1));
      rect.setAttribute("y", y.toFixed(1));
      rect.setAttribute("width", barW.toFixed(1));
      rect.setAttribute("height", h.toFixed(1));
      rect.setAttribute("rx", "3");
      rect.setAttribute("fill", fill);
      rect.setAttribute("opacity", bucket.is_me ? "1" : count > 0 ? "0.72" : "0.4");
      rect.setAttribute("data-hist-bucket", bucket.id || String(idx));
      if (bucket.is_me) rect.setAttribute("data-hist-me", "true");
      svg.appendChild(rect);

      if (count > 0) {
        const cntTxt = document.createElementNS(SVG_NS, "text");
        cntTxt.setAttribute("x", cx.toFixed(1));
        cntTxt.setAttribute("y", Math.max(10, y - 3).toFixed(1));
        cntTxt.setAttribute("fill", bucket.is_me ? txtStrong : txtMuted);
        cntTxt.setAttribute("font-size", "9");
        cntTxt.setAttribute("font-weight", bucket.is_me ? "700" : "500");
        cntTxt.setAttribute("text-anchor", "middle");
        cntTxt.textContent = bucket.is_me ? `${count} (du)` : String(count);
        svg.appendChild(cntTxt);
      }

      const lbl = document.createElementNS(SVG_NS, "text");
      lbl.setAttribute("x", cx.toFixed(1));
      lbl.setAttribute("y", String(H - 4));
      lbl.setAttribute("fill", bucket.is_me ? txtStrong : txtMuted);
      lbl.setAttribute("font-size", "8.5");
      lbl.setAttribute("font-weight", bucket.is_me ? "700" : "500");
      lbl.setAttribute("text-anchor", "middle");
      lbl.textContent = bucket.label || "";
      svg.appendChild(lbl);
    });

    box.appendChild(svg);
  }
  box.classList.remove("hidden");
}

// --- Leaderboard (eget API + SQLite) -----------------------------------------
const LB = window.CHARTLE_CONFIG || {};
const lbEnabled = LB.LEADERBOARD_ENABLED === true;
const apiBase = (LB.API_BASE || "").replace(/\/$/, "");
let lbTab = "today";

async function lbRequest(path, options = {}) {
  const resp = await fetch(`${apiBase}/api/${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(state.playerId ? { "X-Player-Id": state.playerId } : {}),
      ...(options.headers || {}),
    },
  });
  return resp;
}

function setFeedback(id, text, kind = "") {
  const el = $(id);
  el.textContent = text;
  el.classList.toggle("error", kind === "error");
  el.classList.toggle("success", kind === "success");
}

let submitLockedPermanently = false;

async function submitScore() {
  const name = $("lb-name").value.trim();
  const playerId = state.playerId;
  const d = day();
  if (d.rounds.length !== ROUNDS || d.submitted === true) return;
  if (!name) { setFeedback("lb-feedback", "Skriv ett namn först.", "error"); return; }
  if (puzzleNo < 1) {
    setFeedback("lb-feedback", "Chartle har inte startat än.", "error");
    return;
  }

  $("btn-submit-score").disabled = true;
  setFeedback("lb-feedback", "Skickar…");
  let permanent = false;
  try {
    const picks = d.rounds.map(encodeRoundPick);
    const resp = await lbRequest("scores", {
      method: "POST",
      body: JSON.stringify({
        day: puzzleNo,
        player_id: playerId,
        name,
        day_r: dayR(d),
        picks,
      }),
    });
    if (resp.ok || resp.status === 409) {
      try {
        await changeState(latest => {
          const submittedDay = latest.days[puzzleNo];
          if (latest.playerId !== playerId || submittedDay?.rounds.length !== ROUNDS) return false;
          submittedDay.submitted = true;
          latest.playerName = name;
          return true;
        });
      } catch { showSaveError(); }
      setFeedback("lb-feedback", "Inskickat! 🏆", "success");
      $("lb-submit-row").classList.add("hidden");
      renderLeaderboard();
      return;
    }
    let serverMsg = "";
    try {
      const errBody = await resp.json();
      if (typeof errBody?.error === "string") serverMsg = errBody.error;
    } catch { /* icke-JSON-svar */ }

    if (resp.status === 429) {
      setFeedback("lb-feedback", serverMsg || "För många inskick — vänta en stund.", "error");
    } else if (resp.status === 400) {
      const nameError = /namn/i.test(serverMsg);
      permanent = !nameError;
      submitLockedPermanently = permanent;
      setFeedback(
        "lb-feedback",
        serverMsg || "Servern kunde inte ta emot resultatet. Dagens poäng finns kvar lokalt.",
        "error",
      );
    } else {
      setFeedback("lb-feedback", "Kunde inte skicka in — försök igen.", "error");
    }
  } catch (err) {
    console.error("Inskick misslyckades:", err);
    setFeedback("lb-feedback", "Ingen kontakt med servern — försök igen.", "error");
  } finally {
    if (!day().submitted && !permanent) $("btn-submit-score").disabled = false;
  }
}

const LB_QUERY = {
  today: () => `leaderboard/today?day=${puzzleNo}&limit=25&with_rank=1`,
  total: () => "leaderboard/total?limit=25&with_rank=1",
  average: () => "leaderboard/average?limit=25&with_rank=1",
  streak: () => "leaderboard/streak?limit=25&with_rank=1",
};
const LB_EMPTY = {
  today: "Inga resultat ännu — bli först!",
  total: "Inga resultat de senaste 30 dagarna.",
  average: "Ingen har spelat minst 3 dagar de senaste 30 dagarna ännu.",
  streak: "Inga aktiva positiva sviter just nu.",
};

let leaderboardRequest = 0;
async function renderLeaderboard() {
  const list = $("lb-list");
  const myRank = $("lb-my-rank");
  const hint = $("lb-hint");
  const requestNo = ++leaderboardRequest;
  list.replaceChildren();
  const loadingP = document.createElement("p");
  loadingP.className = "lb-loading";
  loadingP.textContent = "Laddar…";
  list.appendChild(loadingP);
  myRank.classList.add("hidden");
  myRank.textContent = "";

  if (lbTab === "average") {
    hint.textContent = "Kräver minst 3 spelade dagar de senaste 30 dagarna.";
    hint.classList.remove("hidden");
  } else if (lbTab === "streak") {
    hint.textContent = "Aktiva sviter med ≥ 0R i rad fram till idag eller igår.";
    hint.classList.remove("hidden");
  } else {
    hint.classList.add("hidden");
  }

  const query = LB_QUERY[lbTab]();
  let rows;
  let totalPlayers = 0;
  let me = null;
  let minDays = 3;
  let myDays = null;
  let payload = null;
  try {
    const resp = await lbRequest(query);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    payload = await resp.json();
    if (Array.isArray(payload)) {
      rows = payload;
    } else {
      rows = Array.isArray(payload?.rows) ? payload.rows : [];
      totalPlayers = Number.isInteger(payload?.total_players) ? payload.total_players : rows.length;
      me = payload?.me || null;
      if (Number.isInteger(payload?.min_days)) minDays = payload.min_days;
      if (Number.isInteger(payload?.my_days)) myDays = payload.my_days;
    }
  } catch (err) {
    if (requestNo !== leaderboardRequest) return;
    console.error("Kunde inte ladda leaderboard:", err);
    list.replaceChildren();
    const errP = document.createElement("p");
    errP.className = "lb-loading";
    errP.textContent = "Kunde inte ladda listan.";
    list.appendChild(errP);
    return;
  }
  if (requestNo !== leaderboardRequest) return;

  if (lbTab === "today" && payload && !Array.isArray(payload)) {
    todaySummary = payload.summary || null;
    todayConsensus = Array.isArray(payload.round_consensus) ? payload.round_consensus : null;
    renderCommunityPulse(todaySummary);
    // Uppdatera review-caption med fältets konsensus om dagens diagram redan visas.
    if (mode === "daily" && todayConsensus && puzzle && meta && !$("day-summary").classList.contains("hidden")) {
      const d = day();
      const r = d.rounds[inspectedRound];
      if (r && loadedRoundKey === `daily:${fileIndexFor(inspectedRound)}`) {
        const stopPct = Number.isFinite(r.stopPct) && r.stopPct > 0 ? r.stopPct : 5;
        showReviewCaption(inspectedRound, { ...r, stopPct }, computeR(puzzle, r.choice, stopPct));
      }
    }
  }

  if (lbTab === "average") {
    hint.textContent = `Kräver minst ${minDays} spelade dagar de senaste 30 dagarna.`;
  }

  const showMyAverageProgress = () => {
    if (lbTab !== "average" || me !== null || !Number.isInteger(myDays) || myDays <= 0 || myDays >= minDays) return;
    const left = minDays - myDays;
    myRank.textContent = `Du har ${myDays} av ${minDays} dagar de senaste 30 dagarna — spela ${left} ${left === 1 ? "dag" : "dagar"} till för att synas här.`;
    myRank.classList.remove("hidden");
  };

  if (!rows.length) {
    list.replaceChildren();
    const empty = document.createElement("p");
    empty.className = "lb-loading";
    empty.textContent = LB_EMPTY[lbTab];
    list.appendChild(empty);
    showMyAverageProgress();
    return;
  }

  list.replaceChildren();
  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const hrow = document.createElement("tr");
  const metricHead = lbTab === "average" ? "Snitt" : lbTab === "streak" ? "Streak" : "Poäng";
  for (const label of ["#", "Spelare", metricHead]) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = label;
    hrow.appendChild(th);
  }
  thead.appendChild(hrow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  const formatScoreCell = (row) => {
    if (lbTab === "streak") return `🔥 ${row.streak}d`;
    const val = lbTab === "today" ? row.day_r : lbTab === "average" ? row.avg_r : row.total_r;
    return fmtR(Number(val));
  };
  const formatExtra = (row) => {
    if (lbTab === "today") return "";
    if (lbTab === "streak") return ` · ${fmtR(Number(row.streak_r))}`;
    return ` · ${row.days} ${row.days === 1 ? "dag" : "dagar"}`;
  };

  rows.forEach((row, i) => {
    const tr = document.createElement("tr");
    if (row.me === true) tr.className = "me";
    const rank = Number.isInteger(row.rank) ? row.rank : i + 1;
    const medal = ["🥇", "🥈", "🥉"][rank - 1] || `${rank}.`;
    const td = (txt) => { const el = document.createElement("td"); el.textContent = txt; return el; };
    tr.append(td(medal), td(row.name + formatExtra(row)), td(formatScoreCell(row)));
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  list.appendChild(table);

  if (me && Number.isInteger(me.rank) && !rows.some((r) => r.me === true)) {
    const ofTotal = totalPlayers > 0 ? ` av ${totalPlayers}` : "";
    myRank.textContent = `Din plats: #${me.rank}${ofTotal} (${me.name}${formatExtra(me)}) · ${formatScoreCell(me)}`;
    myRank.classList.remove("hidden");
  } else {
    showMyAverageProgress();
  }
}

function initLeaderboard() {
  if (!lbEnabled) {
    const list = $("lb-list");
    list.replaceChildren();
    const msg = document.createElement("p");
    msg.className = "lb-loading";
    msg.textContent = "Leaderboarden är inte igång ännu.";
    list.appendChild(msg);
    $("lb-submit-row").classList.add("hidden");
    $("lb-tabs").classList.add("hidden");
    return;
  }
  $("lb-tabs").classList.remove("hidden");
  if (state.playerName) $("lb-name").value = state.playerName;
  $("lb-submit-row").classList.toggle("hidden", day().submitted === true);
  renderLeaderboard();
}

$("lb-submit-row").addEventListener("submit", (event) => {
  event.preventDefault();
  submitScore();
});
$("lb-name").addEventListener("input", () => {
  if (!day().submitted && !submitLockedPermanently) $("btn-submit-score").disabled = false;
});

const lbTabs = [...document.querySelectorAll(".lb-tab")];
function selectLbTab(btn) {
  lbTabs.forEach(b => {
    const active = b === btn;
    b.classList.toggle("selected", active);
    b.setAttribute("aria-selected", String(active));
    b.tabIndex = active ? 0 : -1;
  });
  $("lb-list").setAttribute("aria-labelledby", btn.id);
  lbTab = btn.dataset.tab;
  $("lb-feedback").textContent = "";
  renderLeaderboard();
}

lbTabs.forEach((btn, i) => {
  btn.addEventListener("click", () => selectLbTab(btn));
  btn.addEventListener("keydown", (event) => {
    let next = null;
    if (event.key === "ArrowRight") next = lbTabs[(i + 1) % lbTabs.length];
    else if (event.key === "ArrowLeft") next = lbTabs[(i - 1 + lbTabs.length) % lbTabs.length];
    else if (event.key === "Home") next = lbTabs[0];
    else if (event.key === "End") next = lbTabs[lbTabs.length - 1];
    if (!next) return;
    event.preventDefault();
    next.focus();
    selectLbTab(next);
  });
});

// --- Start och synkronisering mellan flikar ----------------------------------
function renderSavedDay() {
  updateTitleNo();
  updateHeader();
  if (mode === "practice") {
    loadRound(0);
    return;
  }
  if (mode === "duel" && duelState) {
    if (duelState.rounds.length >= ROUNDS) {
      inspectedRound = ROUNDS - 1;
      loadRound(inspectedRound, duelState.rounds[inspectedRound]);
      showDuelSummary();
    } else {
      loadRound(duelState.rounds.length);
    }
    return;
  }
  if (mode === "survival" && survivalState) {
    if (!survivalState.run.alive) {
      inspectedRound = Math.max(0, survivalState.run.history.length - 1);
      loadRound(inspectedRound, survivalState.run.history[inspectedRound]);
      showSurvivalSummary();
    } else {
      loadRound(survivalState.run.history.length);
    }
    return;
  }
  const d = day();
  if (d.rounds.length >= ROUNDS) {
    inspectedRound = ROUNDS - 1;
    puzzle = null;
    meta = null;
    loadedRoundKey = null;
    loadRound(inspectedRound, d.rounds[inspectedRound]);
    showDaySummary();
  } else {
    loadRound(d.rounds.length);
  }
}

function syncSavedDay() {
  if (!state) return;
  checkDay();
  const previous = day();
  const wasSubmitted = previous.submitted === true;
  const wasColorblind = isColorblind();
  const wasLogScale = isLogScale();
  const wasTheme = activeTheme();
  const wasSound = isSoundEnabled();
  const wasInd = JSON.stringify(activeIndicators());
  try { state = ChartleStorage.read(); } catch { showSaveError(); return; }
  const prefsChanged = wasColorblind !== isColorblind() ||
    wasLogScale !== isLogScale() ||
    wasTheme !== activeTheme() ||
    wasSound !== isSoundEnabled() ||
    wasInd !== JSON.stringify(activeIndicators());
  if (prefsChanged) {
    applyTheme();
    redrawChart();
    if (todaySummary && mode === "daily" && !$("community-pulse").classList.contains("hidden")) {
      renderCommunityPulse(todaySummary);
    }
  }
  if (mode === "daily" && previous.rounds.length !== day().rounds.length) {
    renderSavedDay();
  } else {
    updateHeader();
    if (mode === "daily" && lbEnabled && day().submitted) {
      $("lb-submit-row").classList.add("hidden");
      if (!wasSubmitted && !$("day-summary").classList.contains("hidden")) renderLeaderboard();
    }
  }
  if (!$("stats-backdrop").classList.contains("hidden")) renderStats();
}

window.addEventListener("storage", event => {
  if (event.key === ChartleStorage.key || event.key === null) syncSavedDay();
});
window.addEventListener("focus", syncSavedDay);
window.addEventListener("pageshow", syncSavedDay);
document.addEventListener("visibilitychange", () => { if (!document.hidden) syncSavedDay(); });
window.addEventListener("online", () => {
  if (mode === "daily" && !$("day-summary").classList.contains("hidden")) renderBenchmark();
});

async function init() {
  try { await changeState(); }
  catch { state = ChartleStorage.empty(); showSaveError(); }
  applyTheme();
  updateStopReadout(null);
  $("btn-stats").disabled = false;
  showCalendarNotice();
  checkDay();
  renderSavedDay();
  setInterval(() => { if (mode === "daily") checkDay(); }, 30_000);
}

init();
