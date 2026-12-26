// Chartle — dagens chart-pussel, 5 rundor per dag.
// Spelstate i localStorage. Leaderboard via eget API (se config.js).

// Ren spellogik (dygnsgräns, pusselval, SMA, R-beräkning) bor i game.js och
// testas av tests/test_game.js.
const {
  ROUNDS, DAYS_OF_CONTENT, ENTRY, STOP_LEVELS,
  stockholmDayIndex, msUntilStockholmMidnight, practicePool,
  puzzleFileIndex, puzzleUrl, validatePuzzle, computeR,
  centsR, dayR, addR, recordRound, statsSummary, visibleStreak,
} = ChartleGame;

const $ = (id) => document.getElementById(id);

// --- Dagens pussel-nummer ---------------------------------------------------
const dayIndex = stockholmDayIndex();      // 0 = första dagen
const puzzleNo = dayIndex + 1;

// Övningsläge: ?p=N laddar ett enskilt pussel utan att röra streak/poäng.
// Växling mellan övningsdiagram sker utan sidomladdning (history.pushState).
let practice = false;
let practiceIndex = 0;

function readPracticeFromLocation() {
  const params = new URLSearchParams(location.search);
  practice = params.has("p");
  practiceIndex = practice ? puzzleFileIndex(parseInt(params.get("p"), 10)) : 0;
}

readPracticeFromLocation();

function fileIndexFor(round) {
  return practice ? practiceIndex : puzzleFileIndex(dayIndex * ROUNDS + round);
}

function updateTitleNo() {
  $("puzzle-no").textContent = practice ? `övning #${practiceIndex}` : `#${puzzleNo}`;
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
  if (!practice) return;
  const s = readPracticeSession();
  $("practice-session").textContent = s.n
    ? `Session: ${s.n} ${s.n === 1 ? "runda" : "rundor"} · ${fmtR(s.sumR)}.`
    : "";
}

// --- Chart --------------------------------------------------------------------
let puzzle = null;
let meta = null;
let selectedStop = 5;
let highlightSide = null;
let playback = null;      // pågående utspelning, null när ingen är igång
let activeRound = null;   // endast spelbar efter avslutad rendering
let inspectedRound = ROUNDS - 1;
let loadedRoundKey = null;
let lastChartSpec = null;
let loadId = 0;

function isColorblind() {
  return Boolean(state?.colorblind);
}

function isLogScale() {
  return Boolean(state?.logScale);
}

function applyTheme() {
  const cb = isColorblind();
  document.body.classList.toggle("cb-mode", cb);
  const toggle = $("cb-toggle");
  if (toggle) toggle.checked = cb;
  const log = isLogScale();
  const logBtn = $("btn-log-scale");
  if (logBtn) {
    logBtn.classList.toggle("selected", log);
    logBtn.setAttribute("aria-pressed", String(log));
  }
}

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function setPlayingUi(playing) {
  $("chart").classList.toggle("playing", playing);
  $("playback-hint").classList.toggle("hidden", !playing);
}

function drawChart(n, choice = null, stopPct = selectedStop, outcome = null, interactive = true) {
  lastChartSpec = {
    puzzle,
    n,
    choice,
    stopPct,
    outcome,
    previewStop: outcome === null && choice === null ? selectedStop : null,
    highlightSide: outcome === null && choice === null ? highlightSide : null,
    colorblind: isColorblind(),
    logScale: isLogScale(),
    interactive,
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

// --- UI-hjälpare ------------------------------------------------------------------
const CHOICE_LABEL = { long: "📈 Long", short: "📉 Short", pass: "🤚 Avstå" };
const CATEGORY_LABEL = {
  momentum: "momentum-namn",
  parabolic: "parabolic-kandidat",
  boring: "stabilt tråkbolag",
  decliners: "strukturell förlorare",
  classic: "klassiskt blue chip",
  techclassic: "tech-veteran",
};

function fmtR(r) {
  const cents = centsR(r);
  return (cents > 0 ? "+" : "") + (cents / 100).toFixed(cents % 10 ? 2 : 1) + "R";
}

function fmtNum(value) {
  return value.toLocaleString("sv-SE", { maximumFractionDigits: 2 });
}

function setRColorClass(el, r) {
  el.classList.remove("r-pos", "r-neg", "r-flat");
  el.classList.add(r > 0 ? "r-pos" : r < 0 ? "r-neg" : "r-flat");
}

function resultEmoji(round) {
  if (round.choice === "pass") return "⬜";
  if (isColorblind()) return round.r > 0 ? "🟦" : round.r < 0 ? "🟧" : "⬜";
  return round.r > 0 ? "🟩" : round.r < 0 ? "🟥" : "⬜";
}

function updateHeader() {
  $("streak").textContent = `🔥 ${currentStreak()}`;
  const totalEl = $("total-r");
  totalEl.textContent = `Σ ${fmtR(state.totalR)}`;
  setRColorClass(totalEl, state.totalR);
  const d = practice ? { rounds: [] } : day();
  const done = !practice && d.rounds.length >= ROUNDS;
  $("round-no").textContent = Math.min(d.rounds.length + 1, ROUNDS);
  $("round-label").classList.toggle("hidden", done);
  $("round-done-label").classList.toggle("hidden", !done);
  if (done) {
    const viewingSummary = !$("day-summary").classList.contains("hidden");
    $("round-done-label").textContent = viewingSummary
      ? `Granskar runda ${inspectedRound + 1} av ${ROUNDS}`
      : "Klart idag";
  }
  $("day-r").textContent = fmtR(dayR(d));
  const dots = [];
  for (let i = 0; i < ROUNDS; i++) {
    dots.push(d.rounds[i] ? resultEmoji(d.rounds[i]) : "○");
  }
  $("round-progress").textContent = dots.join("");
  $("tagline").classList.toggle("hidden", practice);
  $("btn-try").classList.toggle("hidden", practice || d.rounds.length > 0);
}

function setDecisions(enabled) {
  document.querySelectorAll(".decision, .stop-btn").forEach(btn => { btn.disabled = !enabled; });
}

function checkDay(scrollOnChange = false) {
  if (practice) return true;
  const today = stockholmDayIndex();
  if (today === dayIndex) return true;
  $("today-link").textContent = `Spela dagens Chartle #${today + 1}`;
  $("new-day").classList.remove("hidden");
  activeRound = null;
  setDecisions(false);
  if (scrollOnChange) $("new-day").scrollIntoView({ behavior: "smooth", block: "nearest" });
  return false;
}

// Varna när kalendern lämnat det byggda innehållet. Efter 365 dagar går
// pusselindex tillbaka till 0 och hela året spelas om i samma ordning.
function showCalendarNotice() {
  if (practice) return;
  let msg = "";
  if (dayIndex < 0) {
    // Går bara att nå med en felställd klocka — epoken ligger i det förflutna.
    msg = "Enhetens datum verkar vara felställt: Chartle startade 2026-07-05. " +
          "Kontrollera klockan, annars kan resultat inte skickas in.";
  } else if (dayIndex >= DAYS_OF_CONTENT) {
    const lap = Math.floor(dayIndex / DAYS_OF_CONTENT) + 1;
    msg = `Varv ${lap}: alla ${DAYS_OF_CONTENT} dagars charts är spelade, ` +
          "så de börjar om från början. Nya charts är på gång!";
  }
  if (!msg) return;
  $("notice").textContent = msg;
  $("notice").classList.remove("hidden");
}

// --- Spelflöde -------------------------------------------------------------------
function exitExplanation(round, outcome) {
  if (round.choice === "pass") return "Du avstod och fick 0 R.";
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
  const dir = round.choice === "pass" ? "Avstå" : `${round.choice === "long" ? "Long" : "Short"} ${round.stopPct} %`;
  const retStr = meta.fwdRetPct === 0 ? "0 %" : `${meta.fwdRetPct > 0 ? "+" : "−"}${fmtNum(Math.abs(meta.fwdRetPct))} %`;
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
  box.append(
    strong(`Runda ${roundIndex + 1}: ${meta.ticker}`),
    ` (${CATEGORY_LABEL[meta.category] || meta.category}, ${meta.decision}) · ${dir} → `,
    rSpan,
    ` · ${exitText} · 10d: ${retStr}`,
  );
  box.classList.remove("hidden");
}

function showRoundResult(round, outcome) {
  $("result-score").textContent = `${CHOICE_LABEL[round.choice]} → ${fmtR(round.r)}`;
  setRColorClass($("result-score"), round.r);
  $("result-exit").textContent = exitExplanation(round, outcome);
  // entryPrice är split- och utdelningsjusterat. För gamla blue chips blir det
  // ören (XOM 1962 ≈ $0.09) och säger ingenting om vad aktien faktiskt kostade
  // — då utelämnar vi priset hellre än att skriva ut något missvisande.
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
      `De följande tio dagarna ${meta.fwdRetPct > 0 ? "steg" : "föll"} aktien ${fmtNum(Math.abs(meta.fwdRetPct))}\u00a0%.`);

  const done = practice || day().rounds.length >= ROUNDS;
  $("btn-next").textContent = practice ? "Nytt övningsdiagram →"
    : done ? "Dagens resultat →" : "Nästa chart →";
  $("controls").classList.add("hidden");
  $("btn-replay").classList.toggle("hidden", !practice);
  $("round-result").classList.remove("hidden");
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
  const d = day();
  if (!d.rounds[index]) return;
  inspectedRound = index;
  updateActiveHistoryRow();
  updateHeader();
  loadRound(index, d.rounds[index]);
  // På mobil ligger diagrammet ofta ovanför skärmkanten när man klickar i tabellen.
  const chartBox = $("chart").getBoundingClientRect();
  if (chartBox.top < 0) {
    $("chart").scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "nearest",
    });
  }
}

// Rundhistorik: vad de fem emojierna faktiskt stod för. Klick på en rad
// laddar motsvarande diagram med entry, stop, utgång och facittext.
function renderRoundHistory(rounds) {
  const list = $("round-history");
  list.replaceChildren();
  const table = document.createElement("table");
  const caption = document.createElement("caption");
  caption.className = "sr-only";
  caption.textContent = "Dagens fem rundor. Välj en runda för att visa dess diagram.";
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
      // Stop-nivån är meningslös för Avstå — ingen position togs.
      td(round.choice === "pass" ? CHOICE_LABEL.pass
        : `${CHOICE_LABEL[round.choice]} · ${round.stopPct}%`, "history-choice"),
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
  const el = $("comeback");
  if (!el || $("day-summary").classList.contains("hidden") || practice) return;
  if (stockholmDayIndex() !== dayIndex) {
    el.textContent = "Nya charts finns ute nu! 🌅";
    return;
  }
  const ms = msUntilStockholmMidnight();
  const totalSec = Math.ceil(ms / 1000);
  const h = String(Math.floor(totalSec / 3600)).padStart(2, "0");
  const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
  const s = String(totalSec % 60).padStart(2, "0");
  el.textContent = `Fem nya charts om ${h}:${m}:${s} 🌅`;
}

function startCountdown() {
  if (countdownTimer) clearInterval(countdownTimer);
  updateCountdown();
  countdownTimer = setInterval(updateCountdown, 1000);
}

function showDaySummary() {
  const d = day();
  const total = dayR(d);
  inspectedRound = Math.min(inspectedRound, d.rounds.length - 1);
  if (inspectedRound < 0) inspectedRound = d.rounds.length - 1;
  $("summary-emoji").textContent = d.rounds.map(resultEmoji).join(" ");
  $("summary-r").textContent = fmtR(total);
  setRColorClass($("summary-r"), total);
  renderRoundHistory(d.rounds);

  $("controls").classList.add("hidden");
  $("round-result").classList.add("hidden");
  $("day-summary").classList.remove("hidden");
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

async function fetchRound(round) {
  const resp = await fetch(puzzleUrl(fileIndexFor(round)));
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return validatePuzzle(await resp.json());
}

async function renderBenchmark() {
  const d = day();
  const el = $("benchmark");
  let scores = d.rounds.map(round => round.long5R);
  if (scores.some(r => !Number.isFinite(r))) {
    // Äldre rundor saknar jämförelsen. Själva dagsresultatet finns redan lokalt.
    el.textContent = "Hämtar jämförelsen med Long…";
    try {
      scores = await Promise.all(scores.map(async (r, i) => Number.isFinite(r) ? r :
        centsR(computeR(await fetchRound(i), "long", 5).r) / 100));
    } catch {
      el.textContent = "Jämförelsen med Long visas när dagens diagram kan hämtas.";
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
  const comparison = difference === 0 ? "Du fick samma poäng." :
    `Dina val gav ${fmtR(Math.abs(difference)).replace("+", "")} ${difference > 0 ? "mer" : "mindre"}.`;
  el.textContent = `Long med 5 % stopp i alla fem rundor hade gett ${fmtR(baseline)}. ${comparison}`;
}

async function revealAndScore(choice) {
  if (activeRound === null || !checkDay(true)) return;
  const index = activeRound;
  const request = loadId;
  activeRound = null;
  highlightSide = null;
  setDecisions(false);

  const res = computeR(puzzle, choice, selectedStop);
  // ticker och år sparas här och inte bara i puzzle: dagssummeringen ska kunna
  // visa alla fem rundorna efter en omladdning, då bara sista pusslet laddas om.
  const round = {
    choice, stopPct: selectedStop,
    r: centsR(res.r) / 100, stopped: res.stopped,
    ticker: meta.ticker, year: Number(meta.decision.slice(0, 4)),
    category: meta.category,
    long5R: centsR(computeR(puzzle, "long", 5).r) / 100,
  };

  if (practice) {
    recordPracticeSession(round.r);
  } else {
    try {
      const saved = await changeState(latest =>
        stockholmDayIndex() === dayIndex && recordRound(latest, dayIndex, index, round));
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
  updateHeader();

  // Animera fram de 10 utfallsdagarna, en candle i taget
  const draw = (n, interactive) => drawChart(n, choice, round.stopPct, res, interactive);
  let n = puzzle.visible;
  const finish = () => {
    if (!playback) return;                 // redan avslutad
    clearInterval(playback.timer);
    playback = null;
    setPlayingUi(false);
    draw(puzzle.o.length, true);
    $("chart").setAttribute("aria-label", "Kursdiagram med 70 candlesticks inklusive tio utfallsdagar, MA10, MA20 och volym");
    showRoundResult(round, res);
  };
  setPlayingUi(true);
  playback = {
    timer: setInterval(() => {
      n++;
      if (n >= puzzle.o.length) { finish(); return; }
      draw(n, false);
    }, 200),
    finish,
  };
  if (prefersReducedMotion()) playback.finish();
}

// Hoppa direkt till facit. Tio candles à 200 ms × fem rundor är tio sekunders
// väntan per dag för den som spelar varje morgon.
function skipPlayback() {
  if (playback) playback.finish();
}

function showLoadError(round, finishedRound) {
  ChartleChart.destroy($("chart"));
  lastChartSpec = null;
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
  if (playback) { clearInterval(playback.timer); playback = null; }
  setPlayingUi(false);
  highlightSide = null;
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
  if (playback) { clearInterval(playback.timer); playback = null; }
  setPlayingUi(false);
  activeRound = null;
  highlightSide = null;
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
    loadedRoundKey = `${practice ? "practice" : "daily"}:${fileIndexFor(round)}`;
    const n = finishedRound ? puzzle.o.length : puzzle.visible;
    let outcome = null;
    if (finishedRound) {
      const stopPct = Number.isFinite(finishedRound.stopPct) && finishedRound.stopPct > 0
        ? finishedRound.stopPct : 5;
      outcome = computeR(puzzle, finishedRound.choice, stopPct);
      drawChart(n, finishedRound.choice, stopPct, outcome, true);
      showReviewCaption(round, { ...finishedRound, stopPct }, outcome);
    } else {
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

$("btn-next").addEventListener("click", () => {
  if (practice) { randomPractice(); return; }
  const d = day();
  if (d.rounds.length >= ROUNDS) {
    inspectedRound = ROUNDS - 1;
    showDaySummary();
  } else if (checkDay(true)) {
    loadRound(d.rounds.length);
  }
});

document.querySelectorAll(".stop-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".stop-btn").forEach(b => b.classList.remove("selected"));
    btn.classList.add("selected");
    document.querySelectorAll(".stop-btn").forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
    selectedStop = parseInt(btn.dataset.stop, 10);
    if (activeRound !== null && puzzle) drawChart(puzzle.visible);
  });
});

function setHighlightSide(side) {
  if (highlightSide === side || activeRound === null || !puzzle) return;
  highlightSide = side;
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

// --- Tangentbord ---------------------------------------------------------------
// L/S/A väljer riktning, 1/2/3 stop-nivå, Enter går vidare, mellanslag hoppar
// över utspelningen. Klickar bara på knappar som faktiskt är aktiva, så
// genvägarna kan aldrig göra något musen inte kunde.
const KEY_DECISION = { l: "btn-long", s: "btn-short", a: "btn-pass", p: "btn-pass" };
const KEY_STOP = { 1: "2", 2: "5", 3: "8" };

function anyModalOpen() {
  return !$("stats-backdrop").classList.contains("hidden") ||
    !$("help-backdrop").classList.contains("hidden");
}

// Alla beslutsknappar bor i #controls, så det är den sektionen som avgör om
// ett val är möjligt just nu — inte knappens närmaste förälder (#decision-row,
// som aldrig döljs).
function clickDecision(id) {
  if ($("controls").classList.contains("hidden")) return;
  const btn = $(id);
  if (btn && !btn.disabled) btn.click();
}

document.addEventListener("keydown", (event) => {
  // Aldrig kapa tangenter från textfält, och aldrig krocka med webbläsarens
  // egna genvägar (Ctrl/Cmd/Alt) eller öppna modaler.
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
  if (key === " " || key === "spacebar") {
    if (playback) { event.preventDefault(); skipPlayback(); }
    return;
  }
  if (key === "enter") {
    // Kapa aldrig Enter om spelaren tabbat till en annan knapp eller länk (t.ex.
    // "Prova samma diagram igen", statistik eller "Tillbaka till dagens Chartle").
    const focused = event.target?.closest?.("button, a, [role='button']");
    if (focused && focused.id !== "btn-next") return;
    if (!$("round-result").classList.contains("hidden")) { event.preventDefault(); $("btn-next").click(); }
    return;
  }
  // I dagssummeringen växlar 1–5 och vänster/höger pil mellan dagens fem rundor
  // (utom när fokus ligger på leaderboard-flikarna, som använder pilarna själva).
  if (!$("day-summary").classList.contains("hidden") && !event.target?.closest?.("#lb-tabs")) {
    if (key >= "1" && key <= String(ROUNDS)) {
      event.preventDefault();
      inspectSummaryRound(Number(key) - 1);
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const delta = event.key === "ArrowRight" ? 1 : -1;
      const next = (inspectedRound + delta + ROUNDS) % ROUNDS;
      inspectSummaryRound(next);
      return;
    }
  }
  if (KEY_STOP[key] && !$("controls").classList.contains("hidden")) {
    const btn = document.querySelector(`.stop-btn[data-stop="${KEY_STOP[key]}"]`);
    if (btn && !btn.disabled) btn.click();
    return;
  }
  if (KEY_DECISION[key]) clickDecision(KEY_DECISION[key]);
});

// --- Modaler (statistik & hjälp) -------------------------------------------------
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

// --- Statistik --------------------------------------------------------------------
// Siffrorna kommer från state.stats, som aggregeras vid varje avslutad dag.
// Att räkna om dem ur state.days går inte: pruneDays behåller bara 30 dagar.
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
  const s = statsSummary(state.stats);
  const empty = s.days === 0;
  $("stats-empty").classList.toggle("hidden", !empty);
  $("stats-tiles").classList.toggle("hidden", empty);
  $("stats-choices").classList.toggle("hidden", empty);
  if (empty) {
    $("stats-expectancy").classList.add("hidden");
    $("stats-curve-wrap").classList.add("hidden");
    $("stats-stops-wrap").classList.add("hidden");
    $("stats-categories-wrap").classList.add("hidden");
    $("stats-note").textContent = "";
    return;
  }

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

  // Snittvinst / Snittförlust / Profit factor över tagna affärer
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

  // 30-dagars R-kurva
  const points = buildRecentCurvePoints();
  const showCurve = points.length >= 2;
  $("stats-curve-wrap").classList.toggle("hidden", !showCurve);
  if (showCurve) {
    ChartleChart.renderSparkline($("stats-curve"), points, { colorblind: isColorblind() });
  }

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
    // Avstå ger alltid exakt 0R — en "träffprocent" där vore bara vilseledande.
    tr.append(
      td(CHOICE_LABEL[name]),
      td(String(choice.n)),
      td(name === "pass" ? "—" : `${choice.winPct}%`),
      td(name === "pass" ? "—" : fmtR(choice.avgR), name === "pass" || !choice.n ? null : choice.avgR),
    );
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);

  // Stoppnivå-tabell (2 % / 5 % / 8 %)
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

  // Per bolagstyp (tagna affärer i nya rundor)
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

  $("stats-note").textContent = s.days === 1
    ? "Baserat på 1 spelad dag."
    : `Baserat på ${s.days} spelade dagar.`;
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

$("btn-log-scale").addEventListener("click", async () => {
  const next = !isLogScale();
  state.logScale = next;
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
    const d = day();
    $("summary-emoji").textContent = d.rounds.map(resultEmoji).join(" ");
    renderRoundHistory(d.rounds);
  }
  renderStats();
});

// --- Export & import av sparning --------------------------------------------------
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

// --- Delning ------------------------------------------------------------------------
function shareText() {
  const d = day();
  const streak = currentStreak();
  let txt = `Chartle #${puzzleNo} ${d.rounds.map(resultEmoji).join("")} ${fmtR(dayR(d))}`;
  if (streak > 1) txt += ` 🔥${streak}`;
  // Adressen sätts i config.js. Fallback = sidan spelaren faktiskt spelar på.
  const url = (window.CHARTLE_CONFIG || {}).SHARE_URL || (location.origin + location.pathname);
  return txt + "\n" + url;
}

function enterPractice(idx, pushHistory = true) {
  practice = true;
  practiceIndex = puzzleFileIndex(idx);
  if (pushHistory && typeof history?.pushState === "function") {
    history.pushState({ p: practiceIndex }, "", `?p=${practiceIndex}`);
  }
  updateTitleNo();
  $("notice").classList.add("hidden");
  $("new-day").classList.add("hidden");
  $("day-summary").classList.add("hidden");
  $("practice-banner").classList.remove("hidden");
  renderPracticeSession();
  updateHeader();
  loadRound(0);
}

function randomPractice() {
  const available = practicePool(stockholmDayIndex(), practice ? practiceIndex : null);
  const idx = available[Math.floor(Math.random() * available.length)];
  enterPractice(idx, true);
}

window.addEventListener("popstate", () => {
  const wasPractice = practice;
  readPracticeFromLocation();
  if (practice) {
    enterPractice(practiceIndex, false);
  } else if (wasPractice) {
    $("practice-banner").classList.add("hidden");
    updateTitleNo();
    showCalendarNotice();
    checkDay();
    renderSavedDay();
  }
});
$("btn-try").addEventListener("click", randomPractice);
$("btn-practice").addEventListener("click", randomPractice);
$("btn-replay").addEventListener("click", resetPracticeBoard);

$("btn-share").addEventListener("click", async () => {
  const txt = shareText();
  try {
    if (navigator.share) {
      await navigator.share({ text: txt });
    } else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(txt);
      setFeedback("share-feedback", "Kopierat till urklipp!", "success");
    } else {
      setFeedback("share-feedback", "Urklipp stöds inte här — kopiera resultatet manuellt.", "error");
    }
  } catch (err) {
    if (err?.name === "AbortError") return;
    console.error("Delning misslyckades:", err);
    setFeedback("share-feedback", "Kunde inte kopiera till urklipp.", "error");
  }
});

// --- Leaderboard (eget API + SQLite) ---------------------------------------------------
const LB = window.CHARTLE_CONFIG || {};
const lbEnabled = LB.LEADERBOARD_ENABLED === true;
const apiBase = (LB.API_BASE || "").replace(/\/$/, "");
let lbTab = "today";

async function lbRequest(path, options = {}) {
  const resp = await fetch(`${apiBase}/api/${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      // Servern markerar vår rad med "me" och slipper skicka ut spelarens
      // UUID till alla som tittar på listan.
      ...(state.playerId ? { "X-Player-Id": state.playerId } : {}),
      ...(options.headers || {}),
    },
  });
  return resp;
}

// Feedbacken var alltid grön, även för fel. Färgen ska säga samma sak som
// texten — annars ser "Kunde inte skicka in" ut som en bekräftelse.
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
  if (day().rounds.length !== ROUNDS || day().submitted === true) return;
  if (!name) { setFeedback("lb-feedback", "Skriv ett namn först.", "error"); return; }
  if (puzzleNo < 1) {
    setFeedback("lb-feedback", "Chartle har inte startat än.", "error");
    return;
  }

  $("btn-submit-score").disabled = true;
  setFeedback("lb-feedback", "Skickar…");
  let permanent = false;
  try {
    const resp = await lbRequest("scores", {
      method: "POST",
      body: JSON.stringify({
        day: puzzleNo,
        player_id: playerId,
        name,
        day_r: dayR(day()),
      }),
    });
    if (resp.ok || resp.status === 409) {   // 409 = redan inskickad idag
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
    // Knappen måste tillbaka vid nätverksfel eller korrigerbart namnfel.
    if (!day().submitted && !permanent) $("btn-submit-score").disabled = false;
  }
}

// "30 dagar" och "Snitt" räknar på samma rullande fönster, bara sorterat
// olika — totalen belönar den som spelat mycket, snittet den som spelat jämnt.
const LB_QUERY = {
  today: () => `leaderboard/today?day=${puzzleNo}&limit=25&with_rank=1`,
  total: () => "leaderboard/total?limit=25&with_rank=1",
  average: () => "leaderboard/average?limit=25&with_rank=1",
};
const LB_EMPTY = {
  today: "Inga resultat ännu — bli först!",
  total: "Inga resultat de senaste 30 dagarna.",
  average: "Ingen har spelat minst 3 dagar de senaste 30 dagarna ännu.",
};

let leaderboardRequest = 0;
async function renderLeaderboard() {
  const list = $("lb-list");
  const myRank = $("lb-my-rank");
  const hint = $("lb-hint");
  const requestNo = ++leaderboardRequest;
  list.innerHTML = "<p class='lb-loading'>Laddar…</p>";
  myRank.classList.add("hidden");
  myRank.textContent = "";
  hint.classList.toggle("hidden", lbTab !== "average");
  if (lbTab === "average") hint.textContent = "Kräver minst 3 spelade dagar de senaste 30 dagarna.";
  const query = LB_QUERY[lbTab]();
  let rows;
  let totalPlayers = 0;
  let me = null;
  let minDays = 3;
  let myDays = null;
  try {
    const resp = await lbRequest(query);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const payload = await resp.json();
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
    // Ett långsamt svar från en flik användaren redan lämnat får inte skriva
    // över den nya flikens lista — därför jämförs sekvensnumret före varje
    // skrivning till DOM:en.
    if (requestNo !== leaderboardRequest) return;
    console.error("Kunde inte ladda leaderboard:", err);
    list.innerHTML = "<p class='lb-loading'>Kunde inte ladda listan.</p>";
    return;
  }
  if (requestNo !== leaderboardRequest) return;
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
  for (const label of ["#", "Spelare", lbTab === "average" ? "Snitt" : "Poäng"]) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = label;
    hrow.appendChild(th);
  }
  thead.appendChild(hrow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  const scoreFor = (row) => lbTab === "today" ? row.day_r : lbTab === "average" ? row.avg_r : row.total_r;
  rows.forEach((row, i) => {
    const tr = document.createElement("tr");
    if (row.me === true) tr.className = "me";
    const rank = Number.isInteger(row.rank) ? row.rank : i + 1;
    const extra = lbTab === "today" ? "" : ` · ${row.days} ${row.days === 1 ? "dag" : "dagar"}`;
    const medal = ["🥇", "🥈", "🥉"][rank - 1] || `${rank}.`;
    const td = (txt) => { const el = document.createElement("td"); el.textContent = txt; return el; };
    tr.append(td(medal), td(row.name + extra), td(fmtR(Number(scoreFor(row)))));
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  list.appendChild(table);

  // Visa egen placering under tabellen om spelaren ligger utanför topp 25.
  if (me && Number.isInteger(me.rank) && !rows.some((r) => r.me === true)) {
    const extra = lbTab === "today" ? "" : ` · ${me.days} ${me.days === 1 ? "dag" : "dagar"}`;
    const ofTotal = totalPlayers > 0 ? ` av ${totalPlayers}` : "";
    myRank.textContent = `Din plats: #${me.rank}${ofTotal} (${me.name}${extra}) · ${fmtR(Number(scoreFor(me)))}`;
    myRank.classList.remove("hidden");
  } else {
    showMyAverageProgress();
  }
}

function initLeaderboard() {
  if (!lbEnabled) {
    $("leaderboard").innerHTML = "<h3>🏆 Leaderboard</h3><p class='lb-loading'>Leaderboarden är inte igång ännu.</p>";
    return;
  }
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
  $("lb-feedback").textContent = "";   // gällde den förra vyn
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

// --- Start och synkronisering mellan flikar ----------------------------------------------
function renderSavedDay() {
  updateTitleNo();
  updateHeader();
  if (practice) {
    $("practice-banner").classList.remove("hidden");
    renderPracticeSession();
    loadRound(0);
    return;
  }
  $("practice-banner").classList.add("hidden");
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
  try { state = ChartleStorage.read(); } catch { showSaveError(); return; }
  if (wasColorblind !== isColorblind() || wasLogScale !== isLogScale()) {
    applyTheme();
    redrawChart();
  }
  if (!practice && previous.rounds.length !== day().rounds.length) renderSavedDay();
  else {
    updateHeader();
    if (lbEnabled && day().submitted) {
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
  if (!$("day-summary").classList.contains("hidden")) renderBenchmark();
});

async function init() {
  try { await changeState(); }
  catch { state = ChartleStorage.empty(); showSaveError(); }
  applyTheme();
  $("btn-stats").disabled = false;
  showCalendarNotice();
  checkDay();
  renderSavedDay();
  if (!practice) setInterval(checkDay, 30_000);
}

init();
