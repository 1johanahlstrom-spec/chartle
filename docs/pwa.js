// Service workern ger den installerade appen ett fungerande skal även när
// nätet tillfälligt saknas. Fel här får aldrig hindra själva spelet.
if ("serviceWorker" in navigator) {
  let lastWorker, lastDay;
  function prefetch(worker, retry = false) {
    if (!worker || !window.ChartleGame) return;
    const day = ChartleGame.stockholmDayIndex();
    if (!retry && worker === lastWorker && day === lastDay) return;
    lastWorker = worker;
    lastDay = day;
    const urls = Array.from({ length: ChartleGame.ROUNDS }, (_, round) =>
      ChartleGame.puzzleUrl(day * ChartleGame.ROUNDS + round));
    worker.postMessage({ type: "CACHE_PUZZLES", urls });
  }
  // En ny worker äger en ny cache. En återupptagen flik kan också ha passerat
  // Stockholmsmidnatt sedan de förra fem diagrammen hämtades.
  navigator.serviceWorker.addEventListener("controllerchange", () => prefetch(navigator.serviceWorker.controller));
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) prefetch(navigator.serviceWorker.controller);
  });
  window.addEventListener("online", () => prefetch(navigator.serviceWorker.controller, true));
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("service-worker.js")
      .then(() => navigator.serviceWorker.ready)
      .then(registration => prefetch(registration.active))
      .catch((error) => console.warn("Kunde inte aktivera offline-stöd:", error));
  });
}
