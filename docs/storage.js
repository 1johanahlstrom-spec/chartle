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
    state.streak = ChartleGame.visibleStreak(state.streak, state.lastPlayedDay, ChartleGame.stockholmDayIndex());
    state.playerId ||= playerId();
    return state;
  }

  function read() {
    return decode(localStorage.getItem(key) ?? localStorage.getItem("chartle"));
  }

  // Web Locks kräver en säker kontext. På exempelvis en lokal HTTP-adress
  // serialiserar en IndexedDB-skrivtransaktion samma synkrona operation.
  function exclusive(action) {
    if (navigator.locks) return navigator.locks.request(key, action);
    return new Promise((resolve, reject) => {
      const open = indexedDB.open("chartle-lock", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("lock");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction("lock", "readwrite");
        let result, error;
        tx.objectStore("lock").get(key).onsuccess = () => {
          try { result = action(); } catch (err) { error = err; tx.abort(); }
        };
        tx.oncomplete = () => { db.close(); resolve(result); };
        tx.onabort = () => { db.close(); reject(error || tx.error); };
      };
    });
  }

  function update(edit = () => false) {
    return exclusive(() => {
      const encoded = localStorage.getItem(key);
      const state = decode(encoded ?? localStorage.getItem("chartle"));
      const changed = edit(state);
      const days = Object.keys(state.days).map(Number).sort((a, b) => b - a);
      for (const day of days.slice(keepDays)) delete state.days[day];
      const next = JSON.stringify(state);
      if (next !== encoded) localStorage.setItem(key, next);
      return { state, changed };
    });
  }

  return { key, read, update, empty: () => decode(null) };
})();
