# Chartle — utvecklarnoteringar

Dagligt chart-pussel (Wordle för trading). Statisk webbapp med ett litet
egenhostat Python/SQLite-API för leaderboarden. Full beskrivning i README.md.

## Arkitektur i korthet

- `pipeline/` — Python-skript som körs EN gång lokalt för att generera pussel.
  Kräver `rawdata-bundle.pkl` (skapas av `fetch_data.py`, gitignorerad;
  äldre `rawdata.pkl` + `categories.pkl` stöds). Seed 42 ger samma
  1825 pussel för samma rådata och publiceringshistorik.
- `docs/` — webbklienten (vanilla JS + egen SVG-diagramritare i `docs/chart.js`,
  inga externa beroenden, ingen byggkedja).
- `server/` — leaderboard-API med Pythons standardbibliotek och SQLite.
- `compose.yaml` + `Caddyfile` — egenhostad drift på localhost:8137; Tailscale
  Funnel publicerar porten med HTTPS på Funnel-port 10000.
- Epoch: 2026-07-05 = Chartle #1. Runda r på dag d laddar via `PUZZLE_SERIES` i
  `docs/game.js` (`puzzles/{(d*5 + r) % 1825}.json?v=PUZZLE_VERSION` under år 1;
  lägg till `{ dir: "puzzles-v2", count: 1825, version: 1 }` för år 2 utan att
  röra v1). Ändra ALDRIG epoch eller pusselordningen efter lansering — då får
  spelare om-numrerade/upprepade pussel. `build_puzzles.py` vägrar därför skriva
  över ett befintligt set utan `CHARTLE_ALLOW_REBUILD=1`, och skriver via
  staging-katalog. Bygg nästa serie med `--output` och kontrollera exporten med
  `--check` enligt README.
- **PUZZLE_VERSION** i `docs/game.js` ingår i varje pussel-URL eftersom Caddy
  cachar `/puzzles/*` (och `/puzzles-v*/*`) som `immutable` och service workern
  cache-first i `ASSET_CACHE`. Bumpa den vid varje ändring av en publicerad
  pusselfil, annars fortsätter installerade klienter spela den gamla filen.
  `repair_splits.py --apply` kräver `CHARTLE_ALLOW_INPLACE_REPAIR=1` och påminner
  om bumpen.
- **Frontendversionen** (`?v=` i `index.html`, `APP_SHELL` och `SHELL_CACHE` i
  `service-worker.js`) måste vara samma nummer. `tests/test_contract.py` vaktar
  det. Cachen är delad i `SHELL_CACHE` (network-first för HTML/JS/CSS) och
  `ASSET_CACHE` (cache-first för pussel och ikoner) — då överlever cachade
  pussel vanliga frontend-deployer samtidigt som ny kod slår igenom direkt.
- **Dygnsgränsen är Europe/Stockholm**, inte klientens lokala tid. Både
  `docs/game.js` (`stockholmDayIndex`) och `server/app.py`
  (`current_puzzle_no`) räknar så — ändras den ena måste den andra följa med.
- `docs/game.js` innehåller all ren spellogik och testas av
  `tests/test_game.js`. Lägg ny logik där, inte i `app.js` (som är DOM-bunden
  och otestbar utan browser).

## Regler och fällor

- **Deploy**: egen Ubuntu-server via `compose.yaml`. Caddy serverar `docs/` och
  proxar `/api/*` på `127.0.0.1:8137`; Tailscale Funnel sköter publik HTTPS.
- **Priser i pussel-JSON är normaliserade**: sista synliga close = 100.
  All poänglogik (R-multiplar, stops) i `game.js` bygger på det.
- **MA10/MA20 räknas klientsidan** i `game.js` (`sma()`), inte i pusseldatan.
  Måste beräknas på `puzzle.c.slice(0, n)` — aldrig hela serien — annars läcker
  medelvärdet framtida candles under de 10 utspelningsdagarna. Första
  (period-1) punkterna är `null` så diagrammet inte ritar en ofullständig linje.
- **Facit är base64-kodat** i `meta`-fältet — medveten lätt obfuskering,
  ingen säkerhet.
- **Två separata tak på poängen.** `MAX_R` i `docs/game.js` kapar varje runda
  vid ±10R — R har annars ingen gräns åt något håll, eftersom nämnaren är
  stoppavståndet (2 %-stopp på pussel 1246 ger okappat +224,5R, ett gap ned
  ger -31,2R). Capen måste vara symmetrisk. `MAX_DAY_R` i `server/app.py` är
  `50.0` (5 × 10R) för nya inskick och `MAX_BACKDATE_DAYS = 1` tillåter bara
  idag och igår (marginal vid midnatt). `DB_MAX_DAY_R` i SQL-schemat ligger kvar
  på `300.0` så att eventuella historiska rader från före capen alltid överlever
  uppstart och tabellmigreringar. Ändras `DB_MAX_DAY_R` byggs `scores` om vid
  start; SQLite kan inte ALTER:a en CHECK-constraint.
- **localStorage-schema v4.** `docs/storage.js` importerar den äldre nyckeln
  `chartle` vid första start och stödjer export/import med förhandsvisning och
  bekräftelse för enhetsbyte. Ändra sparningen via `ChartleStorage.update` så
  att läsning, rundkontroll och skrivning delar samma lås i alla flikar (med
  reservväg om både Web Locks och IndexedDB är blockerade). `chartle-v4` rymmer
  livstidsstatistik (inkl. stoppnivåer 2/5/8 %, vinst/förlust-snitt, bolagstyp
  samt färgblind palett och log-skala) och de senaste 30 speldagarna.
  Migreringen bevarar totalsumman, fyller i saknade fält ur kvarvarande dagar
  och rättar felräknade nolldagar. `visibleStreak` beräknas vid visning utan att
  skriva över `state.streak` på disk. Nya rundor lagrar även `category` och
  `long5R` för statistiken och jämförelsen i dagssummeringen.
- **Avnoterade tickers**: yfinance tappar historik när bolag avnoteras
  (WBA → ersatt med KHC, SQ → XYZ). Kör om `fetch_data.py` med ersättare om
  fler försvinner. Skriptet avbryter om <90 % av tickerna ger data, så en
  halvtrasig nedladdning skriver inte över `rawdata-bundle.pkl`.
- **Yahoos splithistorik saknar 60-talet.** Två MCD-fönster (pussel 1480 och
  1482) hade en ojusterad 2:1-split i utfallsdelen — charten "kraschade" 50 %
  under utspelningen och 1480 hade dessutom inverterat facit. Lagade med
  `pipeline/repair_splits.py`; `tests/test_puzzles.py` vaktar mot återfall
  genom att leta prisfall som träffar en exakt splitkvot.
- **Dataspann 1962–2024**: yfinance har daglig OHLC från **1962-01-02** för
  klassiska blue chips — allt äldre (30/40/50-tal) finns bara i betalkällor.
  85 tickers, varav de långlivade (kategorierna `classic` + `techclassic`)
  bidrar med vintage-chart. Moderna tickers returnerar automatiskt bara sin
  nutida historik.
- **INGET absolut prisgolv i urvalet**: priser är split/utdelningsjusterade,
  så gamla blue chips landar på ören (IBM 1962 ≈ $1.44). Det gamla
  `entry < 2`-filtret hade raderat hela 60-talet. Ersatt av era-oberoende
  likviditetsfilter i `build_puzzles.py` (`MIN_LEVELS` distinkta prisnivåer +
  `MAX_FLAT` platta candles) som fångar både gammalt illikvitt och moderna
  penny-stocks (CELH, SPCE). `MAX_PER_YEAR` sprider urvalet över decennierna.
- Repo-ägare: `1johanahlstrom-spec`. GitHub Pages-adressen är historisk;
  produktionen körs via Caddy och Tailscale Funnel enligt README.

## Vanliga kommandon

```bash
cd docs && python3 -m http.server 8137   # kör lokalt
# övningsläge: http://localhost:8137/?p=42 (rör inte streak/poäng)
```

Leaderboard: API:t använder `/data/chartle.db` i den persistenta Docker-volymen
`chartle_data`. `docs/config.js` styr om leaderboarden är aktiv och använder
same-origin `/api` i normal serverdrift.
