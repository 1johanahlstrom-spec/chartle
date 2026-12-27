// Alla ändringar av samma sparning läser och skriver under samma lås, även
// migrering och leaderboardkvitton. Gamla appversioner använder nyckeln chartle.
const ChartleStorage = (() => {
  const key = "chartle-v4";
  const keepDays = 30;

  function playerId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;  // UUID version 4, RFC-variant
    b[8] = (b[8] & 0x3f) | 0x80;
    const hex = [...b].map(x => x.toString(16).padStart(2, "0")).join("");
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16),
      hex.slice(16, 20), hex.slice(20)].join("-");
  }

  function decode(encoded) {
    let raw;
    try { raw = JSON.parse(encoded); } catch { raw = null; }
    const state = ChartleGame.sanitizeStoredState(raw);
    state.days ||= {};
    state.totalR ||= 0;
    state.streak ||= 0;
    if (state.v !== 4) {
      delete state.results;
      if (state.v === 3 && state.stats) ChartleGame.repairZeroDays(state);
      else {
        state.stats = ChartleGame.statsFromDays(state.days, ChartleGame.ROUNDS);
        state.stats.maxStreak = Math.max(state.stats.maxStreak, state.streak);
      }
      state.v = 4;
    }
    state.stats ||= ChartleGame.statsFromDays(state.days, ChartleGame.ROUNDS);
    if (state.theme === undefined) state.theme = "dark";
    if (state.sound === undefined) state.sound = true;
    if (state.onboardingDismissed === undefined) state.onboardingDismissed = false;
    if (!state.indicators) state.indicators = { bb: false, sr: false, rsi: false };
    if (!state.survivalBest) state.survivalBest = { rounds: 0, totalR: 0 };
    state.playerId ||= playerId();
    return state;
  }

  function read() {
    return decode(localStorage.getItem(key) ?? localStorage.getItem("chartle"));
  }

  // Web Locks kräver en säker kontext. På exempelvis en lokal HTTP-adress
  // serialiserar en IndexedDB-skrivtransaktion samma synkrona operation.
  // Om även IndexedDB är blockerat (t.ex. strikt privatläge) körs operationen
  // direkt mot localStorage i stället för att sparningen slutar fungera.
  function exclusive(action) {
    if (navigator.locks) return navigator.locks.request(key, action);
    if (typeof indexedDB === "undefined") {
      return Promise.resolve().then(action);
    }
    return new Promise((resolve, reject) => {
      let open;
      try {
        open = indexedDB.open("chartle-lock", 1);
      } catch {
        try { resolve(action()); } catch (err) { reject(err); }
        return;
      }
      let settled = false;
      const fallback = () => {
        if (settled) return;
        settled = true;
        try { resolve(action()); } catch (err) { reject(err); }
      };
      open.onupgradeneeded = () => {
        if (!open.result.objectStoreNames.contains("lock")) {
          open.result.createObjectStore("lock");
        }
      };
      open.onerror = fallback;
      open.onblocked = fallback;
      open.onsuccess = () => {
        if (settled) { open.result.close(); return; }
        const db = open.result;
        let tx;
        try {
          tx = db.transaction("lock", "readwrite");
        } catch {
          db.close();
          fallback();
          return;
        }
        let result, error, ran = false;
        tx.objectStore("lock").get(key).onsuccess = () => {
          ran = true;
          try { result = action(); } catch (err) { error = err; tx.abort(); }
        };
        tx.oncomplete = () => { db.close(); if (!settled) { settled = true; resolve(result); } };
        tx.onabort = () => {
          db.close();
          if (settled) return;
          if (!ran) { fallback(); return; }
          settled = true;
          reject(error || tx.error);
        };
      };
    });
  }

  function pruneAndEncode(state) {
    const days = Object.keys(state.days).map(Number).sort((a, b) => b - a);
    for (const day of days.slice(keepDays)) delete state.days[day];
    return JSON.stringify(state);
  }

  function update(edit = () => false) {
    return exclusive(() => {
      const encoded = localStorage.getItem(key);
      const state = decode(encoded ?? localStorage.getItem("chartle"));
      const changed = edit(state);
      const next = pruneAndEncode(state);
      if (next !== encoded) localStorage.setItem(key, next);
      return { state, changed };
    });
  }

  function exportData() {
    return JSON.stringify(read(), null, 2);
  }

  function parseBackup(rawText) {
    if (typeof rawText !== "string" || !rawText.trim()) {
      throw new Error("Tom säkerhetskopia");
    }
    let parsed;
    try { parsed = JSON.parse(rawText); }
    catch { throw new Error("Ogiltig JSON i säkerhetskopian"); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) ||
        (!parsed.days && !parsed.stats && !parsed.playerId)) {
      throw new Error("Filen liknar inte en Chartle-sparning");
    }
    const state = decode(JSON.stringify(parsed));
    return {
      state,
      summary: {
        playerName: state.playerName || "",
        playerId: state.playerId,
        days: state.stats?.days || 0,
        totalR: state.totalR || 0,
        streak: ChartleGame.visibleStreak(
          state.streak,
          state.lastPlayedDay,
          ChartleGame.stockholmDayIndex(),
        ),
        rank: ChartleGame.computeTraderRank(state).title,
        survivalBest: state.survivalBest,
      },
    };
  }

  function importData(rawText) {
    let parsed;
    try { parsed = parseBackup(rawText); }
    catch (err) { return Promise.reject(err); }
    return exclusive(() => {
      const state = decode(JSON.stringify(parsed.state));
      const next = pruneAndEncode(state);
      localStorage.setItem(key, next);
      return { state, changed: true };
    });
  }

  return { key, read, update, exportData, parseBackup, importData, empty: () => decode(null) };
})();
