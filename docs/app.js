// Chartle — dagens chart-pussel, 5 rundor per dag.
// Spelstate i localStorage. Leaderboard via eget API (se config.js).

// Ren spellogik (dygnsgräns, pusselval, SMA, R-beräkning) bor i game.js och
// testas av tests/test_game.js.
const {
  ROUNDS, DAYS_OF_CONTENT, ENTRY,
  stockholmDayIndex, puzzleFileIndex, puzzleUrl, validatePuzzle, computeR,
  centsR, dayR, addR, recordRound, statsSummary, visibleStreak,
} = ChartleGame;

const $ = (id) => document.getElementById(id);

// --- Dagens pussel-nummer ---------------------------------------------------
const dayIndex = stockholmDayIndex();      // 0 = första dagen
const puzzleNo = dayIndex + 1;

// Övningsläge: ?p=N laddar ett enskilt pussel utan att röra streak/poäng
const params = new URLSearchParams(location.search);
const practice = params.has("p");

$("puzzle-no").textContent = practice ? `övning ${params.get("p")}` : `#${puzzleNo}`;

function fileIndexFor(round) {
  return puzzleFileIndex(practice ? parseInt(params.get("p"), 10) : dayIndex * ROUNDS + round);
}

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

// --- Chart --------------------------------------------------------------------
let puzzle = null;
let meta = null;
let selectedStop = 5;
let playback = null;      // pågående utspelning, null när ingen är igång
let activeRound = null;   // endast spelbar efter avslutad rendering
let inspectedRound = ROUNDS - 1;
let loadId = 0;
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function setPlayingUi(playing) {
  $("chart").classList.toggle("playing", playing);
  $("playback-hint").classList.toggle("hidden", !playing);
}

function drawChart(n, choice = null, stopPct = selectedStop, outcome = null) {
  ChartleChart.render($("chart"), {
    puzzle,
    n,
    choice,
    stopPct,
    outcome,
    previewStop: outcome === null && choice === null ? selectedStop : null,
  });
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

function setRColorClass(el, r) {
  el.classList.remove("r-pos", "r-neg", "r-flat");
  el.classList.add(r > 0 ? "r-pos" : r < 0 ? "r-neg" : "r-flat");
}

function resultEmoji(round) {
  if (round.choice === "pass") return "⬜";
  return round.r > 0 ? "🟩" : round.r < 0 ? "🟥" : "⬜";
}

function updateHeader() {
  $("streak").textContent = `🔥 ${currentStreak()}`;
  $("total-r").textContent = `Σ ${fmtR(state.totalR)}`;
  const d = practice ? { rounds: [] } : day();
  $("round-no").textContent = Math.min(d.rounds.length + 1, ROUNDS);
  $("day-r").textContent = fmtR(dayR(d));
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
function showRoundResult(round, outcome) {
  $("result-score").textContent = `${CHOICE_LABEL[round.choice]} → ${fmtR(round.r)}`;
  setRColorClass($("result-score"), round.r);

  const number = (value) => value.toLocaleString("sv-SE", { maximumFractionDigits: 2 });
  let explanation = "Du avstod och fick 0 R.";
  if (round.choice !== "pass") {
    const exitDay = outcome.exitIndex - puzzle.visible + 1;
    const price = number(outcome.exitPrice);
    const stop = ENTRY + (round.choice === "long" ? -round.stopPct : round.stopPct);
    const action = outcome.reason === "gap" ? `Dag ${exitDay} öppnade kursen förbi stoppet vid ${number(stop)}. Du gick ur på öppningskursen ${price}.`
      : outcome.reason === "stop" ? `Dag ${exitDay} träffades stoppet vid ${price}.` : `Du gick ur vid stängning dag ${exitDay} på ${price}.`;
    explanation = `Du gick ${round.choice === "long" ? "Long" : "Short"} vid 100 med ${round.stopPct} punkters risk. ` +
      action + " " +
      (outcome.rawR === outcome.r ? `Det gav ${fmtR(round.r)}.`
        : `Utfallet var ${fmtR(outcome.rawR)}. Rundans poängtak gav ${fmtR(round.r)}.`);
  }
  $("result-exit").textContent = explanation;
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
      `De följande tio dagarna ${meta.fwdRetPct > 0 ? "steg" : "föll"} aktien ${number(Math.abs(meta.fwdRetPct))} %.`);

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
  });
}

function inspectSummaryRound(index) {
  const d = day();
  if (!d.rounds[index]) return;
  inspectedRound = index;
  updateActiveHistoryRow();
  loadRound(index, d.rounds[index]);
}

// Rundhistorik: vad de fem emojierna faktiskt stod för. Klick på en rad
// laddar motsvarande diagram med entry, stop och utgång för eftergranskning.
function renderRoundHistory(rounds) {
  const list = $("round-history");
  list.replaceChildren();
  const table = document.createElement("table");
  rounds.forEach((round, i) => {
    const tr = document.createElement("tr");
    tr.className = "history-row";
    tr.tabIndex = 0;
    tr.setAttribute("role", "button");
    tr.dataset.round = String(i);
    const name = round.ticker ? `${round.ticker} ${round.year || ""}`.trim() : "—";
    tr.setAttribute("aria-label", `Visa diagram för runda ${i + 1}: ${name}`);
    const td = (txt, cls) => {
      const el = document.createElement("td");
      el.textContent = txt;
      if (cls) el.className = cls;
      return el;
    };
    const rCell = td(fmtR(round.r), "history-r");
    setRColorClass(rCell, round.r);
    tr.append(
      td(`${i + 1}.`, "history-no"),
      td(resultEmoji(round), "history-emoji"),
      td(name, "history-name"),
      // Stop-nivån är meningslös för Avstå — ingen position togs.
      td(round.choice === "pass" ? CHOICE_LABEL.pass
        : `${CHOICE_LABEL[round.choice]} · ${round.stopPct}%`, "history-choice"),
      rCell,
    );
    tr.addEventListener("click", () => inspectSummaryRound(i));
    tr.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        inspectSummaryRound(i);
      }
    });
    table.appendChild(tr);
  });
  list.appendChild(table);
  updateActiveHistoryRow();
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
  setDecisions(false);

  const res = computeR(puzzle, choice, selectedStop);
  // ticker och år sparas här och inte bara i puzzle: dagssummeringen ska kunna
  // visa alla fem rundorna efter en omladdning, då bara sista pusslet laddas om.
  const round = {
    choice, stopPct: selectedStop,
    r: centsR(res.r) / 100, stopped: res.stopped,
    ticker: meta.ticker, year: Number(meta.decision.slice(0, 4)),
    long5R: centsR(computeR(puzzle, "long", 5).r) / 100,
  };

  if (!practice) {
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
  const draw = n => drawChart(n, choice, round.stopPct, res);
  let n = puzzle.visible;
  const finish = () => {
    if (!playback) return;                 // redan avslutad
    clearInterval(playback.timer);
    playback = null;
    setPlayingUi(false);
    draw(puzzle.o.length);
    $("chart").setAttribute("aria-label", "Kursdiagram med 70 candlesticks inklusive tio utfallsdagar, MA10, MA20 och volym");
    showRoundResult(round, res);
  };
  setPlayingUi(true);
  playback = {
    timer: setInterval(() => {
      n++;
      if (n >= puzzle.o.length) { finish(); return; }
      draw(n);
    }, 200),
    finish,
  };
  if (reduceMotion) playback.finish();
}

// Hoppa direkt till facit. Tio candles à 200 ms × fem rundor är tio sekunders
// väntan per dag för den som spelar varje morgon.
function skipPlayback() {
  if (playback) playback.finish();
}

function showLoadError(round, finishedRound) {
  ChartleChart.destroy($("chart"));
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
}

async function loadRound(round, finishedRound = null) {
  const request = ++loadId;
  if (playback) { clearInterval(playback.timer); playback = null; }
  setPlayingUi(false);
  activeRound = null;
  setDecisions(false);
  $("controls").classList.add("hidden");
  $("round-result").classList.add("hidden");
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
    const n = finishedRound ? puzzle.o.length : puzzle.visible;
    if (finishedRound && Number.isFinite(finishedRound.stopPct) && finishedRound.stopPct > 0) {
      const { choice, stopPct } = finishedRound;
      drawChart(n, choice, stopPct, computeR(puzzle, choice, stopPct));
    } else if (finishedRound) {
      drawChart(n, finishedRound.choice, 5, { r: finishedRound.r, stopped: false });
    } else {
      drawChart(n);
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

// Alla beslutsknappar bor i #controls, så det är den sektionen som avgör om
// ett val är möjligt just nu — inte knappens närmaste förälder (#decision-row,
// som aldrig döljs).
function clickDecision(id) {
  if ($("controls").classList.contains("hidden")) return;
  const btn = $(id);
  if (btn && !btn.disabled) btn.click();
}

document.addEventListener("keydown", (event) => {
  // Aldrig kapa tangenter från namnfältet, och aldrig krocka med webbläsarens
  // egna genvägar (Ctrl/Cmd/Alt).
  if (event.target.tagName === "INPUT" || event.metaKey || event.ctrlKey || event.altKey) return;
  if (!$("stats-backdrop").classList.contains("hidden")) return;   // modalen äger tangenterna

  const key = event.key.toLowerCase();
  if (key === " " || key === "spacebar") {
    if (playback) { event.preventDefault(); skipPlayback(); }
    return;
  }
  if (key === "enter") {
    if (!$("round-result").classList.contains("hidden")) { event.preventDefault(); $("btn-next").click(); }
    return;
  }
  if (KEY_STOP[key] && !$("controls").classList.contains("hidden")) {
    const btn = document.querySelector(`.stop-btn[data-stop="${KEY_STOP[key]}"]`);
    if (btn && !btn.disabled) btn.click();
    return;
  }
  if (KEY_DECISION[key]) clickDecision(KEY_DECISION[key]);
});

// --- Statistik --------------------------------------------------------------------
// Siffrorna kommer från state.stats, som aggregeras vid varje avslutad dag.
// Att räkna om dem ur state.days går inte: pruneDays behåller bara 30 dagar.
function renderStats() {
  const s = statsSummary(state.stats);
  const empty = s.days === 0;
  $("stats-empty").classList.toggle("hidden", !empty);
  $("stats-tiles").classList.toggle("hidden", empty);
  $("stats-choices").classList.toggle("hidden", empty);
  if (empty) { $("stats-note").textContent = ""; return; }

  const tiles = [
    ["Spelade dagar", String(s.days)],
    ["Positiva dagar", `${s.positivePct}%`],
    ["Snitt per dag", fmtR(s.avgR)],
    ["Bästa dag", fmtR(s.bestDay)],
    ["Nuvarande streak", `🔥 ${currentStreak()}`],
    ["Längsta streak", `🔥 ${s.maxStreak}`],
  ];
  const tileBox = $("stats-tiles");
  tileBox.replaceChildren();
  for (const [label, value] of tiles) {
    const tile = document.createElement("div");
    tile.className = "stat-tile";
    const v = document.createElement("div");
    v.className = "stat-value";
    v.textContent = value;
    const l = document.createElement("div");
    l.className = "stat-label";
    l.textContent = label;
    tile.append(v, l);
    tileBox.appendChild(tile);
  }

  const table = $("stats-choices");
  table.replaceChildren();
  const header = document.createElement("tr");
  for (const text of ["", "Antal", "Träff", "Snitt"]) {
    const th = document.createElement("th");
    th.textContent = text;
    header.appendChild(th);
  }
  table.appendChild(header);
  for (const name of ["long", "short", "pass"]) {
    const choice = s.choices[name];
    const tr = document.createElement("tr");
    const td = (txt) => { const el = document.createElement("td"); el.textContent = txt; return el; };
    // Avstå ger alltid exakt 0R — en "träffprocent" där vore bara vilseledande.
    tr.append(
      td(CHOICE_LABEL[name]),
      td(String(choice.n)),
      td(name === "pass" ? "—" : `${choice.winPct}%`),
      td(name === "pass" ? "—" : fmtR(choice.avgR)),
    );
    table.appendChild(tr);
  }

  $("stats-note").textContent = s.days === 1
    ? "Baserat på 1 spelad dag."
    : `Baserat på ${s.days} spelade dagar.`;
}

let focusBeforeStats = null;
function openStats() {
  renderStats();
  focusBeforeStats = document.activeElement;
  $("stats-backdrop").classList.remove("hidden");
  $("btn-stats-close").focus();
}
function closeStats() {
  $("stats-backdrop").classList.add("hidden");
  if (focusBeforeStats && typeof focusBeforeStats.focus === "function") focusBeforeStats.focus();
  else $("btn-stats").focus();
}

$("btn-stats").addEventListener("click", openStats);
$("btn-stats-close").addEventListener("click", closeStats);
// Klick på bakgrunden stänger — men inte klick inuti panelen.
$("stats-backdrop").addEventListener("click", (event) => {
  if (event.target === $("stats-backdrop")) closeStats();
});
document.addEventListener("keydown", (event) => {
  if ($("stats-backdrop").classList.contains("hidden")) return;
  if (event.key === "Escape") { closeStats(); return; }
  if (event.key !== "Tab") return;
  const focusable = [...$("stats-panel").querySelectorAll(
    'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )];
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault(); last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault(); first.focus();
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

function randomPractice() {
  const today = stockholmDayIndex() * ROUNDS;
  const skip = new Set(Array.from({ length: ROUNDS }, (_, r) => puzzleFileIndex(today + r)));
  if (practice) skip.add(fileIndexFor(0));
  const available = Array.from({ length: ChartleGame.TOTAL_PUZZLES }, (_, i) => i).filter(i => !skip.has(i));
  const idx = available[Math.floor(Math.random() * available.length)];
  location.href = `?p=${idx}`;
}
$("btn-try").addEventListener("click", randomPractice);
$("btn-practice").addEventListener("click", randomPractice);
$("btn-replay").addEventListener("click", () => loadRound(0));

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
  average: "Ingen har spelat tillräckligt många dagar ännu.",
};

let leaderboardRequest = 0;
async function renderLeaderboard() {
  const list = $("lb-list");
  const myRank = $("lb-my-rank");
  const requestNo = ++leaderboardRequest;
  list.innerHTML = "<p class='lb-loading'>Laddar…</p>";
  myRank.classList.add("hidden");
  myRank.textContent = "";
  const query = LB_QUERY[lbTab]();
  let rows;
  let totalPlayers = 0;
  let me = null;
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
  if (!rows.length) {
    list.replaceChildren();
    const empty = document.createElement("p");
    empty.className = "lb-loading";
    empty.textContent = LB_EMPTY[lbTab];
    list.appendChild(empty);
    return;
  }

  list.replaceChildren();
  const table = document.createElement("table");
  const scoreFor = (row) => lbTab === "today" ? row.day_r : lbTab === "average" ? row.avg_r : row.total_r;
  rows.forEach((row, i) => {
    const tr = document.createElement("tr");
    if (row.me === true) tr.className = "me";
    const extra = lbTab === "today" ? "" : ` · ${row.days} ${row.days === 1 ? "dag" : "dagar"}`;
    const medal = ["🥇", "🥈", "🥉"][i] || `${i + 1}.`;
    const td = (txt) => { const el = document.createElement("td"); el.textContent = txt; return el; };
    tr.append(td(medal), td(row.name + extra), td(fmtR(Number(scoreFor(row)))));
    table.appendChild(tr);
  });
  list.appendChild(table);

  // Visa egen placering under tabellen om spelaren ligger utanför topp 25.
  if (me && Number.isInteger(me.rank) && me.rank > rows.length) {
    const extra = lbTab === "today" ? "" : ` · ${me.days} ${me.days === 1 ? "dag" : "dagar"}`;
    const ofTotal = totalPlayers > 0 ? ` av ${totalPlayers}` : "";
    myRank.textContent = `Din plats: #${me.rank}${ofTotal} (${me.name}${extra}) · ${fmtR(Number(scoreFor(me)))}`;
    myRank.classList.remove("hidden");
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
document.querySelectorAll(".lb-tab").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".lb-tab").forEach(b => b.classList.remove("selected"));
    btn.classList.add("selected");
    document.querySelectorAll(".lb-tab").forEach(b => b.setAttribute("aria-selected", String(b === btn)));
    lbTab = btn.dataset.tab;
    $("lb-feedback").textContent = "";   // gällde den förra vyn
    renderLeaderboard();
  });
});

// --- Start och synkronisering mellan flikar ----------------------------------------------
function renderSavedDay() {
  updateHeader();
  if (practice) {
    $("practice-banner").classList.remove("hidden");
    loadRound(0);
    return;
  }
  const d = day();
  if (d.rounds.length >= ROUNDS) {
    inspectedRound = ROUNDS - 1;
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
  try { state = ChartleStorage.read(); } catch { showSaveError(); return; }
  if (!practice && previous.rounds.length !== day().rounds.length) renderSavedDay();
  else {
    updateHeader();
    if (lbEnabled && day().submitted) $("lb-submit-row").classList.add("hidden");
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
  $("btn-stats").disabled = false;
  showCalendarNotice();
  checkDay();
  renderSavedDay();
  if (!practice) setInterval(checkDay, 30_000);
}

init();
