"""Steg 2-4: Bygg 1825 pussel från rådatapaketet och skriv JSON till docs/puzzles/.

Varje pussel = 70 handelsdagar: 60 synliga candles + 10 dagars utfall.
Priser normaliseras så att sista synliga close (entry) = 100.
Volym normaliseras så att högsta synliga volym = 100.
Facit (ticker, datum, kategori) base64-kodas i "meta" — lätt obfuskering, som Wordle.

Samma rådatapaket och publicerade perioder ger samma 1825 pussel (seed 42). Skriptet
vägrar därför skriva över ett befintligt pusselset utan CHARTLE_ALLOW_REBUILD=1.
"""

import argparse
import base64
import json
import math
import os
import random
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent      # skriptet ska gå att köra var ifrån som helst
ROOT = HERE.parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from puzzle_windows import conflict, published_windows, verify_export  # noqa: E402

VISIBLE = 60          # candles spelaren ser
OUTCOME = 10          # dagar som spelas fram
WINDOW = VISIBLE + OUTCOME
STRIDE = 10           # testa nytt kandidatfönster var 10:e dag
MIN_GAP = WINDOW      # inget överlapp mellan valda fönster i samma ticker
MAX_PER_TICKER = 45
MAX_FLAT = 0.25       # max andel platta candles (high==low) i synligt fönster
MIN_LEVELS = 25       # min distinkta prisnivåer i synligt fönster (likviditet)
MAX_GAP_DAYS = 10     # max kalenderdagar mellan två handelsdagar (helger + helgdag)

# Samma split-detektor som tests/test_puzzles.py — filtrerar bort ojusterade
# 1960-talssplits redan vid kandidatvalet så nya pusselbanker aldrig drabbas.
SPLIT_RATIOS = (2.0, 3.0, 4.0, 5.0, 10.0)
SPLIT_TOLERANCE = 0.02

# Tak per år: hindrar att ett enda krasch- eller bubbelår (1973, 1987, 2000,
# 2020) äter hela budgeten så att urvalet sprids över decennierna 1962–2026.
TOTAL_TARGET = 1825   # 5 pussel/dag i 365 dagar
MAX_PER_YEAR_TOTAL = 80
NEUTRAL_THRESHOLD = 0.025
MAX_R = 10.0

# Kapning av synlig trendstyrka i kvalitetspoängen så att extrema svansar
# (squeezes/krascher) inte äter upp hela urvalet. Urvalet är helt utfallsblint —
# varken kvalitetspoängen eller kandidatkvoten tittar på framtida avkastning,
# vilket eliminerar både urvalsbias ("tells") och artificiell svansförstärkning.
QUALITY_TREND_CAP = 0.35
IDEAL_DAILY_MOVE = 0.02
DAY_MAX_SAME_LABEL = 3


def valid_ohlcv(o, h, l, c, v) -> bool:
    """Kontrollera att varje candle har giltiga, ändliga OHLCV-värden."""
    for oi, hi, li, ci, vi in zip(o, h, l, c, v):
        if not (
            math.isfinite(oi)
            and math.isfinite(hi)
            and math.isfinite(li)
            and math.isfinite(ci)
            and math.isfinite(vi)
        ):
            return False
        if li <= 0 or vi < 0 or li > hi or oi < li or oi > hi or ci < li or ci > hi:
            return False
    return True


def has_unadjusted_split(closes) -> bool:
    """True om serien har ett endagsfall som träffar en hel splitkvot (2:1, 3:1 …)."""
    for prev, curr in zip(closes, closes[1:]):
        if curr <= 0:
            return True
        quotient = prev / curr
        for ratio in SPLIT_RATIOS:
            if abs(quotient / ratio - 1.0) < SPLIT_TOLERANCE:
                return True
    return False


def classify_outcome(fwd_ret: float) -> str:
    """Etikett enbart för facitmetadata/dagsspridning — ingen dödzon."""
    if fwd_ret >= NEUTRAL_THRESHOLD:
        return "long"
    if fwd_ret <= -NEUTRAL_THRESHOLD:
        return "short"
    return "neutral"


def score_candidate(fwd_ret: float, vis_ret: float, range_pos: float, avg_daily_move: float):
    """Klassificera utfallet för metadata och poängsätt ENBART utifrån synlig kvalitet.

    Varken klassificeringen eller poängen kastar bort mellanrörelser (2,5–5 %)
    och urvalet använder ingen kvot per framtida utfall — då uppstår varken
    synliga "tells" (t.ex. lugn volatilitet = neutral) eller konstgjord
    bimodal svansförstärkning där blint gissande slår Avstå.
    """
    label = classify_outcome(fwd_ret)

    # Belöna sund, spelbar daglig volatilitet runt ~2 % samt måttlig struktur i
    # synliga fönstret — symmetriskt för upp- och nedtrender.
    vol_score = -abs(avg_daily_move - IDEAL_DAILY_MOVE) * 10.0
    trend_score = 0.15 * min(abs(vis_ret), QUALITY_TREND_CAP)
    # Lätt preferens bort från extrema ytterkanter på 0.0/1.0, symmetriskt.
    balance_score = -0.05 * abs(range_pos - 0.5)
    quality = vol_score + trend_score + balance_score
    return label, quality


def schedule_days(chosen: list[dict], rounds_per_day: int = 5, seed: int = 42) -> list[dict]:
    """Ordna valda pussel i speldagar utan ticker-dubbletter eller homogena dagar.

    En ren shuffle(chosen) skapar dussintals dagar där samma bolag dyker upp två
    gånger samma dag och flera dagar med fem identiska facit i rad.
    """
    if len(chosen) % rounds_per_day != 0:
        raise ValueError(f"Antalet pussel ({len(chosen)}) är inte delbart med {rounds_per_day}")
    num_days = len(chosen) // rounds_per_day
    rng = random.Random(seed)
    items = list(chosen)
    rng.shuffle(items)

    # Placera de mest förekommande tickerna först — minskar risken för krockar
    # mot slutet när få platser återstår.
    ticker_counts: dict[str, int] = {}
    for cand in items:
        ticker_counts[cand["ticker"]] = ticker_counts.get(cand["ticker"], 0) + 1
    items.sort(key=lambda c: -ticker_counts[c["ticker"]])

    days: list[list[dict]] = [[] for _ in range(num_days)]
    day_tickers: list[set[str]] = [set() for _ in range(num_days)]
    day_labels: list[dict[str, int]] = [{} for _ in range(num_days)]
    day_indices = list(range(num_days))

    for cand in items:
        rng.shuffle(day_indices)
        ticker = cand["ticker"]
        label = cand["label"]

        # Steg 1: fyll dagarna jämnt och undvik både ticker-dubblett och > DAY_MAX_SAME_LABEL.
        best_day = None
        best_score = None
        for d in day_indices:
            if len(days[d]) >= rounds_per_day:
                continue
            if ticker in day_tickers[d]:
                continue
            same_label = day_labels[d].get(label, 0)
            if same_label >= DAY_MAX_SAME_LABEL:
                continue
            score = (len(days[d]), same_label)
            if best_score is None or score < best_score:
                best_score = score
                best_day = d
                if score == (0, 0):
                    break

        # Steg 2: om facittaket inte går att hålla, kräv åtminstone unik ticker.
        if best_day is None:
            for d in day_indices:
                if len(days[d]) < rounds_per_day and ticker not in day_tickers[d]:
                    best_day = d
                    break

        # Steg 3: placera i en ledig dag och reparera sedan med ett byte.
        if best_day is None:
            for d in day_indices:
                if len(days[d]) < rounds_per_day:
                    best_day = d
                    break

        days[best_day].append(cand)
        day_tickers[best_day].add(ticker)
        day_labels[best_day][label] = day_labels[best_day].get(label, 0) + 1

    # Reparera eventuella sena krockar genom lokala byten mellan två dagar.
    def day_ok(day_items: list[dict]) -> bool:
        if len({c["ticker"] for c in day_items}) != len(day_items):
            return False
        counts: dict[str, int] = {}
        for c in day_items:
            lbl = c["label"]
            counts[lbl] = counts.get(lbl, 0) + 1
            if counts[lbl] > DAY_MAX_SAME_LABEL:
                return False
        return True

    for d in range(num_days):
        if day_ok(days[d]):
            continue
        for i in range(len(days[d])):
            if day_ok(days[d]):
                break
            for other in range(num_days):
                if other == d:
                    continue
                swapped = False
                for j in range(len(days[other])):
                    days[d][i], days[other][j] = days[other][j], days[d][i]
                    if day_ok(days[d]) and day_ok(days[other]):
                        swapped = True
                        break
                    days[d][i], days[other][j] = days[other][j], days[d][i]
                if swapped:
                    break

    # Blanda dagarnas ordning och undvik samma ticker två dagar i rad.
    rng.shuffle(days)
    ordered_days: list[list[dict]] = []
    remaining = list(days)
    while remaining:
        if not ordered_days:
            ordered_days.append(remaining.pop(0))
            continue
        prev_tickers = {c["ticker"] for c in ordered_days[-1]}
        pick_idx = 0
        best_overlap = len(prev_tickers & {c["ticker"] for c in remaining[0]})
        if best_overlap > 0:
            for k in range(1, len(remaining)):
                overlap = len(prev_tickers & {c["ticker"] for c in remaining[k]})
                if overlap < best_overlap:
                    best_overlap = overlap
                    pick_idx = k
                    if overlap == 0:
                        break
        ordered_days.append(remaining.pop(pick_idx))

    ordered: list[dict] = []
    for day in ordered_days:
        rng.shuffle(day)
        ordered.extend(day)
    return ordered


def _simulate_r(puzzle: dict, choice: str, stop_pct: int) -> float:
    sign = 1 if choice == "long" else -1
    stop_level = 100.0 - sign * stop_pct
    for i in range(puzzle["visible"], len(puzzle["o"])):
        open_p = puzzle["o"][i]
        if (open_p < stop_level) if choice == "long" else (open_p > stop_level):
            raw = sign * (open_p - 100.0) / stop_pct
            return max(-MAX_R, min(MAX_R, raw))
        if (puzzle["l"][i] <= stop_level) if choice == "long" else (puzzle["h"][i] >= stop_level):
            return -1.0
    raw = sign * (puzzle["c"][-1] - 100.0) / stop_pct
    return max(-MAX_R, min(MAX_R, raw))


def analyze_bank(directory: Path, rounds_per_day: int = 5) -> dict:
    """Beräkna fördelning, dagspridning, blinda strategiers EV och eventuella tells."""
    files = sorted(directory.glob("*.json"), key=lambda p: (int(p.stem) if p.stem.isdigit() else -1, p.name))
    if not files:
        raise ValueError(f"Inga pusselfiler i {directory}")

    puzzles = []
    for path in files:
        puzzle = json.loads(path.read_text(encoding="utf-8"))
        meta = json.loads(base64.b64decode(puzzle["meta"], validate=True))
        puzzles.append((puzzle, meta))

    answers: dict[str, int] = {}
    categories: dict[str, int] = {}
    decades: dict[int, int] = {}
    for _, meta in puzzles:
        ans = meta["answer"]
        answers[ans] = answers.get(ans, 0) + 1
        cat = meta.get("category", "?")
        categories[cat] = categories.get(cat, 0) + 1
        dec = (int(meta["decision"][:4]) // 10) * 10
        decades[dec] = decades.get(dec, 0) + 1

    num_days = len(puzzles) // rounds_per_day
    same_day_dup_tickers = 0
    adjacent_day_dup_tickers = 0
    max_same_label_dist: dict[int, int] = {}
    prev_tickers: set[str] = set()
    for d in range(num_days):
        day_slice = puzzles[d * rounds_per_day:(d + 1) * rounds_per_day]
        tickers = [m["ticker"] for _, m in day_slice]
        ticker_set = set(tickers)
        if len(ticker_set) < len(tickers):
            same_day_dup_tickers += 1
        if prev_tickers & ticker_set:
            adjacent_day_dup_tickers += 1
        prev_tickers = ticker_set
        lbl_counts: dict[str, int] = {}
        for _, m in day_slice:
            lbl = m["answer"]
            lbl_counts[lbl] = lbl_counts.get(lbl, 0) + 1
        top_lbl = max(lbl_counts.values())
        max_same_label_dist[top_lbl] = max_same_label_dist.get(top_lbl, 0) + 1

    blind_ev: dict[str, dict[str, float]] = {}
    for side in ("long", "short"):
        for stop in (2, 5, 8):
            rs = [_simulate_r(p, side, stop) for p, _ in puzzles]
            wins = sum(1 for r in rs if r > 0)
            blind_ev[f"{side}_{stop}"] = {
                "avg_r": round(sum(rs) / len(rs), 3),
                "day_avg_r": round(sum(rs) / max(num_days, 1), 2),
                "win_pct": round(wins / len(rs) * 100.0, 1),
            }

    tells: dict[str, dict[str, float]] = {}
    for lbl in ("long", "short", "neutral"):
        vrets, rpos, adms = [], [], []
        for p, m in puzzles:
            if m["answer"] != lbl:
                continue
            vis = p["visible"]
            c, h, l = p["c"][:vis], p["h"][:vis], p["l"][:vis]
            vrets.append((c[-1] / c[0] - 1.0) * 100.0)
            rng = max(h) - min(l)
            rpos.append((c[-1] - min(l)) / rng if rng > 0 else 0.5)
            adm = sum(abs(c[k] / c[k - 1] - 1.0) for k in range(1, vis)) / (vis - 1) * 100.0
            adms.append(adm)
        if vrets:
            tells[lbl] = {
                "vis_ret_pct": round(sum(vrets) / len(vrets), 1),
                "range_pos": round(sum(rpos) / len(rpos), 2),
                "avg_daily_move_pct": round(sum(adms) / len(adms), 2),
            }

    return {
        "count": len(puzzles),
        "days": num_days,
        "answers": answers,
        "categories": categories,
        "decades": dict(sorted(decades.items())),
        "same_day_dup_tickers": same_day_dup_tickers,
        "adjacent_day_dup_tickers": adjacent_day_dup_tickers,
        "max_same_label_dist": dict(sorted(max_same_label_dist.items())),
        "blind_ev": blind_ev,
        "tells": tells,
    }


def print_bank_stats(stats: dict) -> None:
    print(f"Pussel: {stats['count']} ({stats['days']} dagar)")
    print(f"Utfall: {stats['answers']}")
    print(f"Kategorier: {stats['categories']}")
    print(f"Decennier: {stats['decades']}")
    print(
        f"Ticker-dubbletter samma dag: {stats['same_day_dup_tickers']}/{stats['days']} | "
        f"angränsande dagar: {stats['adjacent_day_dup_tickers']}/{stats['days']}"
    )
    print(f"Max samma etikett per dag: {stats['max_same_label_dist']}")
    print("\nBlinda strategier (snitt R):")
    for key, vals in stats["blind_ev"].items():
        side, stop = key.split("_")
        print(
            f"  {side:5s} {stop}%: {vals['avg_r']:+.3f}R/runda "
            f"({vals['day_avg_r']:+.2f}R/dag, träff {vals['win_pct']:.1f}%)"
        )
    print("\nSynliga egenskaper per utfall (bias-kontroll):")
    for lbl, vals in stats["tells"].items():
        print(
            f"  {lbl:7s}: vis_ret={vals['vis_ret_pct']:+.1f}%, "
            f"range_pos={vals['range_pos']:.2f}, "
            f"avg_daily_move={vals['avg_daily_move_pct']:.2f}%"
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="Bygg eller kontrollera en pusselbank.")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--output", type=Path, help="katalog för den nya banken")
    mode.add_argument("--check", type=Path, help="kontrollera en export utan att bygga eller skriva")
    mode.add_argument("--stats", type=Path, help="visa kvalitets- och bias-diagnostik för en pusselbank")
    parser.add_argument("--published", type=Path, action="append", default=[],
                        help="ytterligare publicerad bank, kan anges flera gånger")
    args = parser.parse_args()
    if args.stats:
        try:
            stats = analyze_bank(args.stats.resolve())
        except (OSError, ValueError) as error:
            sys.exit(str(error))
        print_bank_stats(stats)
        sys.exit(0)
    docs = ROOT / "docs"
    current = docs / "puzzles"
    outdir = (args.output or current).resolve()
    prior = [current] if current.exists() or args.check or outdir != current else []
    prior.extend(sorted(path for path in docs.glob("puzzles-v[0-9]*") if path.is_dir()))
    prior.extend(path.resolve() for path in args.published)
    if args.check:
        try:
            target = args.check.resolve()
            # Om filerna redan lagts i docs/ är de kandidater, inte sin egen historik.
            history = published_windows(path for path in prior if path != target)
            count = verify_export(target, history)
        except (OSError, ValueError) as error:
            sys.exit(str(error))
        print(f"{count} pussel kontrollerade utan överlapp.")
        sys.exit(0)

    # Att bygga om numrerar om ALLA pussel: shuffle(seed=42) är bara deterministisk
    # givet exakt samma kandidatlista, och den beror på rådatapaketet. Ny rådata ger
    # ny ordning → spelare får om-numrerade och upprepade pussel, och epoken i
    # docs/game.js pekar fel. Därför krävs ett uttryckligt medgivande.
    existing = sorted(outdir.glob("*.json")) if outdir.exists() else []
    if existing and os.environ.get("CHARTLE_ALLOW_REBUILD") != "1":
        sys.exit(
            f"AVBRYTER: {len(existing)} pussel finns redan i {outdir}.\n"
            "Bygg nästa serie med --output till en ny katalog.\n"
            "En ombyggnad numrerar om alla pussel och bryter epoken för spelare\n"
            "som redan börjat. Tagga nuvarande set först (git tag puzzles-v1),\n"
            "bumpa PUZZLE_VERSION i docs/game.js och kör sedan om med\n"
            "CHARTLE_ALLOW_REBUILD=1 om du verkligen menar det."
        )

    try:
        # En ombyggnad på plats (CHARTLE_ALLOW_REBUILD=1) får inte utesluta
        # sin egen tidigare katalog ur kandidatpoolen.
        history = published_windows(path for path in prior if path != outdir)
    except (OSError, ValueError) as error:
        sys.exit(str(error))

    import pandas as pd  # kontroll av exporter kräver bara standardbiblioteket

    bundle_path = HERE / "rawdata-bundle.pkl"
    if bundle_path.exists():
        bundle = pd.read_pickle(bundle_path)
        if not isinstance(bundle, dict) or bundle.get("version") != 1:
            sys.exit(f"AVBRYTER: okänt format i {bundle_path}")
        data, categories = bundle["data"], bundle["categories"]
    else:
        # Bakåtkompatibilitet för det befintliga lokala datasetet.
        data = pd.read_pickle(HERE / "rawdata.pkl")
        categories = pd.read_pickle(HERE / "categories.pkl")
    ticker_cat = {t: cat for cat, ts in categories.items() for t in ts}
    tickers = sorted(ticker_cat)

    cleaned_dfs = {}
    candidates = []
    for ticker in tickers:
        df = data[ticker].dropna(how="all")
        df = df[["Open", "High", "Low", "Close", "Volume"]].dropna()
        cleaned_dfs[ticker] = df
        dates = df.index
        o, h, l, c, v = (df[col].to_numpy() for col in ["Open", "High", "Low", "Close", "Volume"])

        for i in range(0, len(df) - WINDOW + 1, STRIDE):
            start, end = dates[i].date(), dates[i + WINDOW - 1].date()
            if conflict(history, ticker, start, end) is not None:
                continue
            win_o = o[i:i + WINDOW]
            win_h = h[i:i + WINDOW]
            win_l = l[i:i + WINDOW]
            win_c = c[i:i + WINDOW]
            win_v = v[i:i + WINDOW]
            if not valid_ohlcv(win_o, win_h, win_l, win_c, win_v):
                continue
            if has_unadjusted_split(win_c):
                continue
            vis_h, vis_l = win_h[:VISIBLE], win_l[:VISIBLE]
            entry = win_c[VISIBLE - 1]
            final = win_c[WINDOW - 1]
            # Era-oberoende likviditetsfilter: priser är justerade (gamla blue chips
            # landar på ören efter split/utdelning), så inget absolut prisgolv.
            flat_frac = (vis_h == vis_l).mean()
            levels = len({round(float(x) / entry * 100, 2) for x in win_c[:VISIBLE]})
            if win_v[:VISIBLE].max() == 0 or flat_frac > MAX_FLAT or levels < MIN_LEVELS:
                continue
            # Kräv sammanhängande handel: inga stora datumhål (halter/dålig data).
            span = (dates[i + WINDOW - 1] - dates[i]).days
            if span > WINDOW * 2.2:
                continue
            gaps = dates[i + 1:i + WINDOW] - dates[i:i + WINDOW - 1]
            if gaps.max().days > MAX_GAP_DAYS:
                continue

            fwd_ret = float(final / entry - 1)
            vis_ret = float(win_c[VISIBLE - 1] / win_c[0] - 1)
            rng = float(vis_h.max() - vis_l.min())
            range_pos = float(entry - vis_l.min()) / rng if rng > 0 else 0.5
            avg_daily_move = float(pd.Series(win_c[:VISIBLE]).pct_change().abs().mean())

            scored = score_candidate(fwd_ret, vis_ret, range_pos, avg_daily_move)
            if scored is None:
                continue
            label, quality = scored

            candidates.append({
                "ticker": ticker, "i": i, "label": label, "quality": quality,
                "year": dates[i + VISIBLE - 1].year,
                "start": str(start),
                "decision": str(dates[i + VISIBLE - 1].date()),
                "end": str(end),
                "fwd_ret": round(fwd_ret * 100, 1),
                "entry_price": round(float(entry), 2),
            })

    print(f"Kandidater totalt: {len(candidates)}")
    for lbl in ("long", "short", "neutral"):
        print(f"  {lbl}: {sum(1 for x in candidates if x['label'] == lbl)}")

    # Helt utfallsblint urval: alla kandidater tävlar i samma pool utifrån
    # synlig kvalitet + lätt deterministiskt brus, med tak per ticker och år.
    # Framtida utfall påverkar ALDRIG urvalet → noll urvalsbias och realistisk
    # marknadsfördelning där Avstå faktiskt lönar sig i sidledes/whipsaw-charts.
    rng = random.Random(42)
    candidates.sort(key=lambda x: -(x["quality"] + rng.uniform(-0.12, 0.12)))

    chosen = []
    per_ticker = {t: [] for t in tickers}
    per_year: dict[int, int] = {}

    for cand in candidates:
        if len(chosen) >= TOTAL_TARGET:
            break
        used = per_ticker[cand["ticker"]]
        if len(used) >= MAX_PER_TICKER:
            continue
        if per_year.get(cand["year"], 0) >= MAX_PER_YEAR_TOTAL:
            continue
        if any(abs(cand["i"] - j) < MIN_GAP for j in used):
            continue
        used.append(cand["i"])
        per_year[cand["year"]] = per_year.get(cand["year"], 0) + 1
        chosen.append(cand)

    for lbl in ("long", "short", "neutral"):
        print(f"Valda {lbl}: {sum(1 for x in chosen if x['label'] == lbl)}")

    if len(chosen) != TOTAL_TARGET:
        # En assert försvinner med python -O och ger ingen vägledning. Ett kort set
        # ska stoppa bygget innan staging-katalogen rör det publicerade setet.
        sys.exit(
            f"AVBRYTER: bara {len(chosen)} av {TOTAL_TARGET} pussel kunde "
            "väljas. Rådatan är för tunn eller filtren för hårda — inget skrevs."
        )

    # Stratifierad dagordning: inga ticker-dubbletter på samma speldag och inga
    # homogena 5-av-5-dagar, ändå helt deterministisk (seed 42).
    chosen = schedule_days(chosen, rounds_per_day=5, seed=42)

    # Skriv till en staging-katalog och byt in den först när ALLT lyckats.
    outdir.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=f".{outdir.name}-", dir=outdir.parent) as scratch:
        staging = Path(scratch) / "new"
        staging.mkdir()
        for idx, cand in enumerate(chosen):
            ticker, i = cand["ticker"], cand["i"]
            df = cleaned_dfs[ticker]
            w = df.iloc[i:i + WINDOW]
            entry = float(w["Close"].iloc[VISIBLE - 1])
            vmax = float(w["Volume"].iloc[:VISIBLE].max())

            def norm(col):
                return [round(float(x) / entry * 100, 2) for x in w[col]]

            meta = {
                "ticker": ticker,
                "category": ticker_cat[ticker],
                "start": cand["start"],
                "decision": cand["decision"],
                "end": cand["end"],
                "entryPrice": cand["entry_price"],
                "fwdRetPct": cand["fwd_ret"],
                "answer": cand["label"],
            }
            puzzle = {
                "id": idx,
                "visible": VISIBLE,
                "o": norm("Open"), "h": norm("High"), "l": norm("Low"), "c": norm("Close"),
                "v": [round(float(x) / vmax * 100, 2) for x in w["Volume"]],
                "meta": base64.b64encode(json.dumps(meta).encode()).decode(),
            }
            (staging / f"{idx}.json").write_text(json.dumps(puzzle, separators=(",", ":")))

        try:
            verify_export(staging, history)
        except (OSError, ValueError) as error:
            sys.exit(str(error))

        old = Path(scratch) / "old"
        if outdir.exists():
            contents = set(outdir.iterdir())
            if contents != set(existing):
                sys.exit(f"AVBRYTER: utmatningskatalogen har annat innehåll eller ändrades under bygget: {outdir}")
            outdir.rename(old)
        try:
            staging.rename(outdir)
        except OSError:
            if old.exists() and not outdir.exists():
                old.rename(outdir)
            raise

    sizes = sum(f.stat().st_size for f in outdir.glob("*.json"))
    print(f"\nSkrev {len(chosen)} pussel till {outdir} ({sizes // 1024} KB totalt)")


if __name__ == "__main__":
    main()
