// End-to-end-verifiering i en riktig webbläsare mot den körande stacken.
// Ingår INTE i tests/run.sh — puppeteer drar ner en egen Chromium (~170 MB).
//
//   docker compose up -d
//   npm ci
//   npm run test:e2e
//
// Kollar det som bara syns i en browser: att strikt CSP (utan 'unsafe-inline')
// fungerar, att SVG-diagrammet faktiskt ritas med stopp-förhandsvisning, att
// omladdning inte ger en ny gissning, att rundhistoriken går att klicka på,
// att leaderboard-inskick fungerar via Enter och markerar "me", att trasiga
// pussel ger felmeddelande + försök-igen-knapp, att mobilvyn inte scrollar i
// sidled, och att schemamigreringen v2 → v4 ger rätt statistik.
const puppeteer = require("puppeteer");

const BASE = process.env.CHARTLE_URL || "http://127.0.0.1:8137";
const problems = [];
const log = (...a) => console.log(...a);

function watch(page, label, expectErrors = label === "404") {
  // "404"-sidan matar avsiktligt fram fel — där är felen själva testet.
  // Offline-scenariot gör samma sak och markerar det med expectErrors=true.
  page.on("console", (m) => {
    const t = m.text();
    if (expectErrors && !/Refused to|Content Security Policy/i.test(t)) return;
    if (m.type() === "error" || /Refused to|Content Security Policy/i.test(t))
      problems.push(`[${label}] console: ${t}`);
  });
  page.on("pageerror", (e) => problems.push(`[${label}] pageerror: ${e.message}`));
  page.on("requestfailed", (r) =>
    problems.push(`[${label}] requestfailed: ${r.url()} ${r.failure()?.errorText}`));
  page.on("response", (r) => {
    if (r.status() >= 400 && !(expectErrors && r.url().includes("/puzzles/")))
      problems.push(`[${label}] ${r.status()} ${r.url()}`);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });

  // ---- 1. Desktop: laddning, strikt CSP, SVG-diagram & stopp-förhandsvisning ----
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  watch(page, "desktop");
  // OBS: inte evaluateOnNewDocument — den körs även vid reload och hade
  // rensat state mitt i testet av "omladdning ger ingen ny gissning".
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => localStorage.clear());
  await page.goto(BASE, { waitUntil: "networkidle0" });
  await page.waitForSelector("#controls:not(.hidden) #btn-long:not(:disabled)");

  const chart = await page.evaluate(() => {
    const el = document.querySelector("#chart");
    return {
      hasChart: typeof window.ChartleChart !== "undefined",
      hasGame: typeof window.ChartleGame !== "undefined",
      svgCount: el.querySelectorAll("svg.chart-svg").length,
      candles: el.querySelectorAll("[data-candle]").length,
      bars: el.querySelectorAll("[data-volume]").length,
      maLines: el.querySelectorAll("[data-ma]").length,
      stopPreviews: [...el.querySelectorAll("[data-stop-preview]")].map((n) => ({
        side: n.dataset.stopPreview,
        level: Number(n.dataset.stopLevel),
      })),
      divider: !!el.querySelector("[data-decision-divider]"),
      legend: [...el.querySelectorAll(".legend-label")].map((n) => n.textContent),
      puzzleNo: document.querySelector("#puzzle-no").textContent,
      noticeHidden: document.querySelector("#notice").classList.contains("hidden"),
    };
  });
  log("1. Rendering:", JSON.stringify(chart, null, 2));
  if (!chart.hasChart) problems.push("ChartleChart laddades inte");
  if (!chart.hasGame) problems.push("ChartleGame laddades inte");
  if (chart.svgCount !== 1) problems.push(`Förväntade 1 SVG-diagram, fick ${chart.svgCount}`);
  if (chart.candles !== 60) problems.push(`Förväntade 60 candles, fick ${chart.candles}`);
  if (chart.bars !== 60) problems.push(`Förväntade 60 volymstaplar, fick ${chart.bars}`);
  if (chart.maLines !== 2) problems.push(`Förväntade 2 MA-linjer, fick ${chart.maLines}`);
  if (!chart.divider) problems.push("Beslutsdagslinjen saknas i diagrammet");
  if (chart.stopPreviews.length !== 2 || chart.stopPreviews[0].level !== 95)
    problems.push(`Förhandsvisning av 5 %-stopp saknas: ${JSON.stringify(chart.stopPreviews)}`);

  // Växla stopp till 8 % och kontrollera att förhandsvisningen uppdateras live.
  await page.click('.stop-btn[data-stop="8"]');
  const preview8 = await page.evaluate(() =>
    [...document.querySelectorAll("#chart [data-stop-preview]")].map((n) => Number(n.dataset.stopLevel)));
  if (preview8[0] !== 92 || preview8[1] !== 108)
    problems.push(`Stopp-förhandsvisning uppdaterades inte vid 8 %: ${JSON.stringify(preview8)}`);
  await page.click('.stop-btn[data-stop="5"]');

  // Hover på Long ska visa riskzon och +1R/+2R-referenslinjer.
  await page.hover("#btn-long");
  const hoverPreview = await page.evaluate(() => ({
    riskZone: document.querySelector("#chart [data-risk-zone]")?.dataset.riskZone || null,
    targets: [...document.querySelectorAll("#chart [data-target-preview]")].map((n) => n.dataset.targetPreview),
  }));
  if (hoverPreview.riskZone !== "long" || !hoverPreview.targets.length)
    problems.push(`Hover på Long saknade riskzon/mål: ${JSON.stringify(hoverPreview)}`);

  // Log-skala: knapp + tangent G växlar data-scale och sparas i localStorage.
  await page.click("#btn-log-scale");
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("chartle-v4"))?.logScale === true, { timeout: 5000 });
  const logOn = await page.evaluate(() => ({
    scale: document.querySelector("#chart svg.chart-svg")?.dataset.scale,
    pressed: document.querySelector("#btn-log-scale").getAttribute("aria-pressed"),
    stored: JSON.parse(localStorage.getItem("chartle-v4"))?.logScale,
  }));
  if (logOn.scale !== "log" || logOn.pressed !== "true" || logOn.stored !== true)
    problems.push(`Log-skala aktiverades inte: ${JSON.stringify(logOn)}`);
  await page.keyboard.press("g");
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("chartle-v4"))?.logScale === false, { timeout: 5000 });
  const logOff = await page.evaluate(() => document.querySelector("#chart svg.chart-svg")?.dataset.scale);
  if (logOff !== "linear") problems.push(`Tangent G återställde inte linjär skala: ${logOff}`);

  // Interaktivt hårkors: rörelse över diagrammet visar OHLC + relativ volym,
  // utan att läcka framtida utfallsdagar (+1d..+10d) före beslut.
  const chartBox = await page.$eval("#chart svg.chart-svg", (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  await page.mouse.move(chartBox.x + chartBox.w * 0.45, chartBox.y + chartBox.h * 0.4);
  const crosshair = await page.evaluate(() => ({
    visible: !document.querySelector("#chart [data-crosshair]")?.classList.contains("hidden"),
    text: document.querySelector("#chart [data-crosshair-readout]")?.textContent || "",
  }));
  if (!crosshair.visible || !crosshair.text.includes("C ") || !crosshair.text.includes("V "))
    problems.push(`Hårkorset visade inte OHLC+volym: ${JSON.stringify(crosshair)}`);
  if (/\+\d+d/.test(crosshair.text))
    problems.push(`Hårkorset läckte utfallsdag före beslut: "${crosshair.text}"`);
  await page.mouse.move(1, 1);

  // ---- 2. Spela en runda ----
  await page.click("#btn-long");
  await page.waitForSelector("#round-result:not(.hidden)", { timeout: 15000 });
  const round1 = await page.evaluate(() => ({
    score: document.querySelector("#result-score").textContent,
    facit: document.querySelector("#result-facit").textContent,
    candles: document.querySelectorAll("#chart [data-candle]").length,
    exitMarker: !!document.querySelector("#chart [data-exit]"),
    next: document.querySelector("#btn-next").textContent,
    stored: JSON.parse(localStorage.getItem("chartle-v4")),
  }));
  log("\n2. Efter runda 1:", round1.score, "|", round1.next);
  log("   facit:", round1.facit.slice(0, 110));
  log("   candles efter utspelning:", round1.candles);
  if (round1.candles !== 70) problems.push(`Utspelningen ritade ${round1.candles}/70 candles`);
  if (!round1.exitMarker) problems.push("Utgångsdiamanten ritades inte efter Long");
  const dayKey = Object.keys(round1.stored.days)[0];
  if (round1.stored.days[dayKey].rounds.length !== 1)
    problems.push("Rundan sparades inte i localStorage");

  // ---- 3. Omladdning mitt i dagen ger ingen ny gissning ----
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForSelector("#controls:not(.hidden) #btn-long:not(:disabled)");
  const afterReload = await page.evaluate(() => ({
    roundNo: document.querySelector("#round-no").textContent,
    rounds: JSON.parse(localStorage.getItem("chartle-v4")).days[
      Object.keys(JSON.parse(localStorage.getItem("chartle-v4")).days)[0]].rounds.length,
    controlsVisible: !document.querySelector("#controls").classList.contains("hidden"),
  }));
  log("\n3. Efter omladdning: runda", afterReload.roundNo, "| sparade rundor:", afterReload.rounds);
  if (afterReload.rounds !== 1) problems.push("Omladdning ändrade antalet spelade rundor");
  if (afterReload.roundNo !== "2") problems.push(`Efter omladdning visas runda ${afterReload.roundNo}, väntade 2`);

  // ---- 4. Spela klart dagen ----
  for (let i = 2; i <= 5; i++) {
    await page.waitForSelector("#controls:not(.hidden) #btn-long:not(:disabled)", { timeout: 10000 });
    await page.click(i % 2 ? "#btn-short" : "#btn-pass");
    await page.waitForSelector("#round-result:not(.hidden)", { timeout: 15000 });
    await page.click("#btn-next");
    await sleep(300);
  }
  await page.waitForSelector("#day-summary:not(.hidden)", { timeout: 10000 });
  const summary = await page.evaluate(() => ({
    emoji: document.querySelector("#summary-emoji").textContent,
    total: document.querySelector("#summary-r").textContent,
    lbVisible: !!document.querySelector("#lb-list"),
    state: JSON.parse(localStorage.getItem("chartle-v4")),
    history: [...document.querySelectorAll("#round-history tr")].map((tr) =>
      [...tr.querySelectorAll("td")].map((td) => td.textContent)),
  }));
  log("\n4. Dagens resultat:", summary.emoji, summary.total);
  log("   streak:", summary.state.streak, "| totalR:", summary.state.totalR,
      "| playerId:", summary.state.playerId?.slice(0, 8));
  if (summary.emoji.split(" ").filter(Boolean).length !== 5)
    problems.push(`Emoji-raden har ${summary.emoji.split(" ").length} tecken, väntade 5`);
  if (!summary.state.playerId) problems.push("playerId saknas");

  // ---- 4b. Klickbar rundhistorik ----
  log("   rundhistorik:");
  summary.history.forEach((row) => log("     " + row.join("  ")));
  if (summary.history.length !== 5)
    problems.push(`Rundhistoriken har ${summary.history.length} rader, väntade 5`);
  const missingTicker = summary.history.filter((row) => !row[2] || row[2] === "—");
  if (missingTicker.length)
    problems.push(`${missingTicker.length} rundor saknar ticker i historiken`);
  const storedRounds = summary.state.days[Object.keys(summary.state.days)[0]].rounds;
  if (!storedRounds.every((r) => r.ticker && r.year))
    problems.push("ticker/year sparades inte på rundorna i localStorage");
  summary.history.forEach((row, i) => {
    const shown = parseFloat(row[4]);
    if (Math.abs(shown - storedRounds[i].r) > 0.06)
      problems.push(`Runda ${i + 1}: historiken visar ${row[4]}, sparat ${storedRounds[i].r}R`);
  });

  // Klicka på rad 1 (som var Long) och kontrollera att den blir aktiv, visar
  // rundans facittext, uppdaterar tagline och ritar 70 candles + utgång.
  await page.click('#round-history tr[data-round="0"]');
  await sleep(300);
  const inspected = await page.evaluate(() => ({
    activeRound: document.querySelector("#round-history tr.active-round")?.dataset.round,
    candles: document.querySelectorAll("#chart [data-candle]").length,
    exitMarker: !!document.querySelector("#chart [data-exit]"),
    caption: document.querySelector("#review-caption")?.textContent || "",
    captionHidden: document.querySelector("#review-caption")?.classList.contains("hidden"),
    doneLabel: document.querySelector("#round-done-label")?.textContent || "",
  }));
  if (inspected.activeRound !== "0" || inspected.candles !== 70 || !inspected.exitMarker ||
      inspected.captionHidden || !inspected.caption.includes("Runda 1:") ||
      !inspected.doneLabel.includes("Granskar runda 1"))
    problems.push(`Klick på rundhistorik fungerade inte: ${JSON.stringify(inspected)}`);

  // Tangentbordsgenväg 2 i dagssummeringen ska växla till runda 2.
  await page.keyboard.press("2");
  await sleep(250);
  const kbRound = await page.evaluate(() => document.querySelector("#round-history tr.active-round")?.dataset.round);
  if (kbRound !== "1") problems.push(`Tangent 2 i dagssummeringen valde runda ${kbRound}, väntade 1`);

  // ---- 4b2. Hjälpmodalen öppnas och stängs med Escape ----
  await page.click("#btn-help");
  await page.waitForSelector("#help-backdrop:not(.hidden)", { timeout: 5000 });
  const helpInert = await page.evaluate(() => document.querySelector("main").inert);
  if (!helpInert) problems.push("Bakgrunden blev inte inert när hjälpmodalen öppnades");
  await page.keyboard.press("Escape");
  await sleep(150);
  const helpClosed = await page.evaluate(() =>
    document.querySelector("#help-backdrop").classList.contains("hidden") &&
    !document.querySelector("main").inert);
  if (!helpClosed) problems.push("Escape stängde inte hjälpmodalen ordentligt");

  // ---- 4c. Statistikpanelen ----
  if (summary.state.v !== 4) problems.push(`state.v är ${summary.state.v}, väntade 4`);
  await page.click("#btn-stats");
  await page.waitForSelector("#stats-backdrop:not(.hidden)", { timeout: 5000 });
  const stats = await page.evaluate(() => ({
    tiles: [...document.querySelectorAll(".stat-tile")].map((t) => [
      t.querySelector(".stat-label").textContent,
      t.querySelector(".stat-value").textContent,
    ]),
    choiceRows: [...document.querySelectorAll("#stats-choices tr")].slice(1).map((tr) =>
      [...tr.querySelectorAll("td")].map((td) => td.textContent)),
    stopRows: [...document.querySelectorAll("#stats-stops tr")].slice(1).length,
    catRows: [...document.querySelectorAll("#stats-categories tr")].slice(1).length,
    expectancyHidden: document.querySelector("#stats-expectancy").classList.contains("hidden"),
    note: document.querySelector("#stats-note").textContent,
    emptyHidden: document.querySelector("#stats-empty").classList.contains("hidden"),
    stored: JSON.parse(localStorage.getItem("chartle-v4")).stats,
  }));
  log("\n4c. Statistik:", JSON.stringify(stats.tiles), "|", stats.note);
  stats.choiceRows.forEach((row) => log("     " + row.join("  ")));
  if (stats.tiles.length !== 6) problems.push(`Statistiken visar ${stats.tiles.length} rutor, väntade 6`);
  if (!stats.emptyHidden) problems.push("Tomtexten visas trots en spelad dag");
  if (stats.stored.days !== 1) problems.push(`stats.days är ${stats.stored.days}, väntade 1`);
  if (stats.stopRows !== 3) problems.push(`Stopptabellen har ${stats.stopRows} rader, väntade 3`);
  if (stats.catRows < 1) problems.push("Kategoritabellen fylldes inte i efter spelad dag");
  if (stats.expectancyHidden) problems.push("Snittvinst/Snittförlust visades inte");
  const counted = ["long", "short", "pass"].reduce((s, c) => s + stats.stored.choices[c].n, 0);
  if (counted !== 5) problems.push(`Statistiken räknade ${counted} rundor, väntade 5`);
  if (stats.choiceRows.length !== 3)
    problems.push(`Valtabellen har ${stats.choiceRows.length} rader, väntade 3`);
  const passRow = stats.choiceRows[2];
  if (passRow[2] !== "—" || passRow[3] !== "—")
    problems.push(`Avstå-raden visar ${passRow[2]}/${passRow[3]}, väntade —/—`);

  // Färgblind palett: växlar CSS-klass, emojier och sparas i localStorage.
  await page.click("#cb-toggle");
  await sleep(150);
  const cbOn = await page.evaluate(() => ({
    bodyClass: document.body.classList.contains("cb-mode"),
    emoji: document.querySelector("#summary-emoji").textContent,
    stored: JSON.parse(localStorage.getItem("chartle-v4")).colorblind,
  }));
  if (!cbOn.bodyClass || cbOn.stored !== true || !/[🟦🟧⬜]/.test(cbOn.emoji))
    problems.push(`Färgblindläge fungerade inte: ${JSON.stringify(cbOn)}`);
  await page.click("#cb-toggle");
  await sleep(150);

  // Export & import med bekräftelsesteg (ska inte skriva över förrän bekräftat).
  const backupJson = await page.evaluate(() => ChartleStorage.exportData());
  const originalPid = summary.state.playerId;
  await page.click("#btn-import-toggle");
  await page.evaluate((txt) => {
    const parsed = JSON.parse(txt);
    parsed.playerName = "BackupTest";
    parsed.stats.days = 7;
    document.querySelector("#import-text").value = JSON.stringify(parsed);
  }, backupJson);
  await page.click("#btn-import-apply");
  await sleep(150);
  const pendingConfirm = await page.evaluate(() => ({
    confirmVisible: !document.querySelector("#import-confirm").classList.contains("hidden"),
    confirmText: document.querySelector("#import-confirm-text").textContent,
    currentDays: JSON.parse(localStorage.getItem("chartle-v4")).stats.days,
  }));
  if (!pendingConfirm.confirmVisible || !pendingConfirm.confirmText.includes("BackupTest") ||
      pendingConfirm.currentDays !== 1)
    problems.push(`Importbekräftelsen skyddade inte nuvarande sparning: ${JSON.stringify(pendingConfirm)}`);
  await page.click("#btn-import-confirm");
  await sleep(250);
  const afterImport = await page.evaluate(() => JSON.parse(localStorage.getItem("chartle-v4")));
  if (afterImport.stats.days !== 7 || afterImport.playerName !== "BackupTest")
    problems.push(`Bekräftad import återställde inte sparningen: ${JSON.stringify(afterImport.stats)}`);
  // Återställ originalsparningen (med 1 dag) så leaderboard-steget nedan testar en ren profil.
  await page.evaluate(async (raw) => { await ChartleStorage.importData(raw); }, backupJson);
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForSelector("#day-summary:not(.hidden)", { timeout: 10000 });
  const restoredPid = await page.evaluate(() => JSON.parse(localStorage.getItem("chartle-v4")).playerId);
  if (restoredPid !== originalPid) problems.push("playerId ändrades efter återställning");

  await page.click("#btn-stats");
  await page.waitForSelector("#stats-backdrop:not(.hidden)", { timeout: 5000 });
  if (process.env.CHARTLE_SCREENSHOTS) await page.screenshot({ path: "statistik.png" });
  await page.keyboard.press("Escape");
  await sleep(200);
  const closed = await page.evaluate(() =>
    document.querySelector("#stats-backdrop").classList.contains("hidden"));
  log("   stängs med Escape:", closed);
  if (!closed) problems.push("Escape stängde inte statistikpanelen");

  // ---- 4d. Tangentbord, skip och övningsläge ----
  const kb = await (await browser.createBrowserContext()).newPage();
  watch(kb, "tangentbord");
  await kb.goto(`${BASE}/?p=1246`, { waitUntil: "networkidle0" });
  await kb.waitForSelector("#controls:not(.hidden) #btn-long:not(:disabled)");
  const practiceUi = await kb.evaluate(() => ({
    banner: !document.querySelector("#practice-banner").classList.contains("hidden"),
    puzzleNo: document.querySelector("#puzzle-no").textContent,
    shortcuts: !!document.querySelector("#shortcuts"),
  }));
  log("\n4d. Övningsläge:", JSON.stringify(practiceUi));
  if (!practiceUi.banner) problems.push("Övningsbannern visas inte i ?p=-läget");

  await kb.keyboard.press("1");                    // 1 = 2 % stop
  const stopAfterKey = await kb.evaluate(() =>
    document.querySelector(".stop-btn.selected").dataset.stop);
  log("   tangent 1 valde stop:", stopAfterKey + "%");
  if (stopAfterKey !== "2") problems.push(`Tangent 1 gav stop ${stopAfterKey}%, väntade 2%`);

  const started = Date.now();
  await kb.keyboard.press("l");                    // l = long
  await sleep(300);                                // låt utspelningen komma igång
  await kb.keyboard.press("Space");                // hoppa över resten
  await kb.waitForSelector("#round-result:not(.hidden)", { timeout: 5000 });
  const skipped = Date.now() - started;
  const afterSkip = await kb.evaluate(() => ({
    score: document.querySelector("#result-score").textContent,
    candles: document.querySelectorAll("#chart [data-candle]").length,
    stored: localStorage.getItem("chartle-v4"),
  }));
  log("   long via tangent, skip efter", skipped, "ms →", afterSkip.score);
  log("   candles efter skip:", afterSkip.candles);
  if (skipped > 1500) problems.push(`Skip tog ${skipped} ms — utspelningen avbröts inte`);
  if (afterSkip.candles !== 70) problems.push(`Efter skip ritades ${afterSkip.candles}/70 candles`);
  if (!afterSkip.score.includes("+10.0R"))
    problems.push(`Väntade +10.0R (capad) på pussel 1246, fick "${afterSkip.score}"`);
  // Enter på #btn-replay ska aktivera omspelning — inte kapas av #btn-next.
  await kb.focus("#btn-replay");
  await kb.keyboard.press("Enter");
  await kb.waitForSelector("#controls:not(.hidden) #btn-long:not(:disabled)", { timeout: 5000 });
  if (!kb.url().includes("p=1246"))
    problems.push(`Enter på #btn-replay navigerade bort från p=1246 till ${kb.url()}`);
  const practiceState = JSON.parse(afterSkip.stored || "{}");
  if (Object.keys(practiceState.days || {}).length)
    problems.push("Övningsläget sparade en spelad dag");

  // ---- 5. Leaderboard: skicka in med Enter + alla tre flikarna ----
  await page.bringToFront();
  await sleep(600);
  const testName = "E2E-Testare";
  await page.type("#lb-name", testName);
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => document.querySelector("#lb-feedback").textContent.includes("Inskickat"),
    { timeout: 10000 }
  );
  await sleep(500);
  const submittedView = await page.evaluate(() => ({
    submitHidden: document.querySelector("#lb-submit-row").classList.contains("hidden"),
    meRow: document.querySelector("#lb-list tr.me")?.textContent.trim() || "",
    listText: document.querySelector("#lb-list").textContent.trim(),
  }));
  log("\n5. Leaderboard efter inskick:", JSON.stringify(submittedView));
  if (!submittedView.submitHidden) problems.push("Inskicksraden doldes inte efter lyckat POST /api/scores");
  if (!submittedView.meRow.includes(testName))
    problems.push(`Egen rad markerades inte med .me på leaderboarden: "${submittedView.meRow}"`);

  for (const tab of ["total", "average"]) {
    await page.click(`.lb-tab[data-tab="${tab}"]`);
    await sleep(600);
    const view = await page.evaluate(() => ({
      text: document.querySelector("#lb-list").textContent.trim(),
      label: document.querySelector(".lb-tab.selected").textContent,
      myRank: document.querySelector("#lb-my-rank").textContent.trim(),
      myRankHidden: document.querySelector("#lb-my-rank").classList.contains("hidden"),
    }));
    log(`   ${view.label}:`, view.text.slice(0, 90));
    if (view.text.includes("Kunde inte ladda"))
      problems.push(`Fliken ${tab} kunde inte hämta sin lista`);
    if (tab === "average" && (view.myRankHidden || !view.myRank.includes("1 av 3")))
      problems.push(`Snittfliken saknade 1-av-3-progress i #lb-my-rank: ${JSON.stringify(view)}`);
  }
  await page.click('.lb-tab[data-tab="today"]');

  // ---- 6. Trasigt pussel ger felmeddelande + försök igen, inte vit ruta ----
  const broken = await browser.newPage();
  watch(broken, "404");
  await broken.setBypassServiceWorker(true);
  await broken.setRequestInterception(true);
  broken.on("request", (r) =>
    r.url().includes("/puzzles/") ? r.respond({ status: 404, body: "nope" }) : r.continue());
  await broken.goto(BASE, { waitUntil: "networkidle0" });
  await sleep(500);
  const errText = await broken.evaluate(() => ({
    chart: document.querySelector("#chart").textContent.trim(),
    hasRetry: !!document.querySelector("#chart .retry-btn"),
    controlsHidden: document.querySelector("#controls").classList.contains("hidden"),
  }));
  log("\n6. Vid 404:", JSON.stringify(errText));
  if (!errText.chart.includes("Kunde inte ladda")) problems.push("404 gav inget felmeddelande");
  if (!errText.hasRetry) problems.push("404 saknar Försök igen-knapp");
  if (!errText.controlsHidden) problems.push("Knapparna syns fortfarande efter laddningsfel");

  // ---- 7. Skräp i ?p= ----
  const junk = await browser.newPage();
  watch(junk, "?p=abc");
  await junk.goto(`${BASE}/?p=abc`, { waitUntil: "networkidle0" });
  await junk.waitForSelector("#controls:not(.hidden)");
  const junkOk = await junk.evaluate(() =>
    document.querySelectorAll("#chart [data-candle]").length);
  log("7. ?p=abc ritade candles:", junkOk);
  if (junkOk !== 60) problems.push(`?p=abc ritade ${junkOk} candles`);

  // ---- 8. Mobil ----
  const mob = await (await browser.createBrowserContext()).newPage();
  watch(mob, "mobil");
  await mob.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await mob.goto(BASE, { waitUntil: "networkidle0" });
  await mob.waitForSelector("#controls:not(.hidden)");
  const mobile = await mob.evaluate(() => {
    const c = document.querySelector("#chart");
    return {
      chartWidth: c.getBoundingClientRect().width,
      chartHeight: Math.round(c.getBoundingClientRect().height),
      bodyScrollsSideways: document.documentElement.scrollWidth > window.innerWidth + 1,
      candles: c.querySelectorAll("[data-candle]").length,
    };
  });
  log("8. Mobil 390px:", JSON.stringify(mobile));
  if (mobile.bodyScrollsSideways) problems.push("Sidan scrollar i sidled på mobil");
  if (mobile.chartHeight !== 340) problems.push(`Mobil charthöjd ${mobile.chartHeight}, väntade 340`);
  if (mobile.candles !== 60) problems.push(`Mobil ritade ${mobile.candles}/60 candles`);
  if (process.env.CHARTLE_SCREENSHOTS) {
    await mob.screenshot({ path: "mobil.png" });
    await page.screenshot({ path: "desktop.png", fullPage: true });
  }

  // ---- 9. Migrering v2 → v4 av befintligt localStorage ----
  const mig = await (await browser.createBrowserContext()).newPage();
  watch(mig, "migrering");
  await mig.evaluateOnNewDocument(() => {
    const round = (choice, r) => ({ choice, stopPct: 5, r, stopped: false });
    localStorage.setItem("chartle", JSON.stringify({
      v: 2, totalR: 12.5, streak: 3, lastPlayedDay: 1,
      playerId: "11111111-1111-4111-8111-111111111111",
      days: {
        1: {
          rounds: [round("long", 2), round("short", 1), round("pass", 0),
                   round("long", -1), round("long", 3)],
        },
        2: { rounds: [round("long", -1), round("pass", 0)] },
      },
    }));
  });
  await mig.goto(BASE, { waitUntil: "networkidle0" });
  await mig.waitForSelector("#controls:not(.hidden)");
  const migrated = await mig.evaluate(() => JSON.parse(localStorage.getItem("chartle-v4")));
  log("\n9. Migrering v2 → v4:", JSON.stringify(migrated.stats));
  if (migrated.v !== 4) problems.push(`Migreringen gav v=${migrated.v}, väntade 4`);
  if (migrated.stats.days !== 1)
    problems.push(`Migreringen räknade ${migrated.stats.days} dagar, väntade 1 (halvspelad dag ska hoppas över)`);
  if (migrated.stats.sumR !== 5) problems.push(`stats.sumR är ${migrated.stats.sumR}, väntade 5`);
  if (migrated.stats.bestDay !== 5) problems.push(`stats.bestDay är ${migrated.stats.bestDay}, väntade 5`);
  if (migrated.stats.maxStreak !== 3)
    problems.push(`maxStreak är ${migrated.stats.maxStreak}, väntade 3 (befintlig streak ska seedas)`);
  if (migrated.stats.choices.long.n !== 3 || migrated.stats.choices.long.wins !== 2)
    problems.push(`long räknades som ${JSON.stringify(migrated.stats.choices.long)}, väntade n=3 wins=2`);
  if (migrated.totalR !== 12.5) problems.push(`totalR ändrades till ${migrated.totalR}, väntade 12.5`);
  const legacy = await mig.evaluate(() => {
    document.querySelector("#btn-stats").click();
    const tiles = document.querySelectorAll(".stat-tile").length;
    document.querySelector("#btn-stats-close").click();
    return tiles;
  });
  if (legacy !== 6) problems.push(`Statistik efter migrering visade ${legacy} rutor, väntade 6`);

  // Sparkline visas när minst 2 avslutade dagar finns i state.days.
  await mig.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("chartle-v4"));
    s.days[3] = {
      rounds: [
        { choice: "long", stopPct: 5, r: 1, stopped: false },
        { choice: "pass", stopPct: 5, r: 0, stopped: false },
        { choice: "pass", stopPct: 5, r: 0, stopped: false },
        { choice: "pass", stopPct: 5, r: 0, stopped: false },
        { choice: "pass", stopPct: 5, r: 0, stopped: false },
      ],
    };
    localStorage.setItem("chartle-v4", JSON.stringify(s));
  });
  await mig.reload({ waitUntil: "networkidle0" });
  const spark = await mig.evaluate(() => {
    document.querySelector("#btn-stats").click();
    const res = {
      visible: !document.querySelector("#stats-curve-wrap").classList.contains("hidden"),
      hasSvg: !!document.querySelector("#stats-curve svg.sparkline-svg"),
      label: document.querySelector("#stats-curve [data-sparkline-readout]")?.textContent || "",
    };
    document.querySelector("#btn-stats-close").click();
    return res;
  });
  if (!spark.visible || !spark.hasSvg || !spark.label.includes("Perioden:"))
    problems.push(`30-dagarskurvan ritades inte korrekt: ${JSON.stringify(spark)}`);

  // ---- 10. Färdigspelad dag utan nät: summeringen måste ändå visas ----
  const offline = await (await browser.createBrowserContext()).newPage();
  watch(offline, "offline", true);
  await offline.setBypassServiceWorker(true);
  await offline.setRequestInterception(true);
  offline.on("request", (r) =>
    r.url().includes("/puzzles/") ? r.respond({ status: 404, body: "nope" }) : r.continue());
  await offline.evaluateOnNewDocument((today) => {
    const round = (choice, r) => ({ choice, stopPct: 5, r, stopped: false, ticker: "TEST", year: 2020 });
    localStorage.setItem("chartle", JSON.stringify({
      v: 3,
      totalR: 5,
      streak: 2,
      lastPlayedDay: today,
      playerId: "11111111-1111-4111-8111-111111111111",
      playerName: "Offline",
      days: {
        [today + 1]: {
          rounds: [round("long", 1), round("pass", 0), round("short", 1),
                   round("pass", 0), round("long", 3)],
          submitted: true,
        },
      },
    }));
  }, require("../docs/game.js").stockholmDayIndex());
  await offline.goto(BASE, { waitUntil: "networkidle0" });
  await offline.waitForSelector("#day-summary:not(.hidden)", { timeout: 10000 });
  const offlineSummary = await offline.evaluate(() => ({
    emoji: document.querySelector("#summary-emoji").textContent,
    total: document.querySelector("#summary-r").textContent,
    chartError: document.querySelector("#chart").textContent.includes("Kunde inte ladda"),
    streak: document.querySelector("#streak").textContent,
  }));
  log("\n10. Färdig dag offline:", JSON.stringify(offlineSummary));
  if (offlineSummary.emoji.split(" ").filter(Boolean).length !== 5)
    problems.push("Offline-summeringen visar inte alla fem rundor");
  if (offlineSummary.total !== "+5.0R")
    problems.push(`Offline-summeringen visar ${offlineSummary.total}, väntade +5.0R`);
  if (!offlineSummary.chartError) problems.push("Offline-pusslet gav inget felmeddelande");
  if (!offlineSummary.streak.includes("2")) problems.push("Streaken försvann i offline-summeringen");

  await browser.close();

  log("\n" + "=".repeat(60));
  if (problems.length) {
    log(`PROBLEM (${problems.length}):`);
    problems.forEach((p) => log("  ✗ " + p));
    process.exit(1);
  }
  log("Allt grönt — inga CSP-fel, inga konsolfel, spelflödet och leaderboarden fungerar.");
})();
