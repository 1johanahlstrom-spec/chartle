"""Steg 1: Hämta historisk dagsdata (OHLCV) för alla tickers och spara lokalt.

Körs en gång. Resultatet sparas som rawdata-bundle.pkl så att build_puzzles.py
kan jobba offline utan att ladda ner igen.

Spannet börjar 1962-01-01: Yahoo/yfinance har daglig OHLC från 1962 för de
klassiska blue-chipsen (allt äldre finns bara i betalkällor). Moderna tickers
(NVDA, PLTR ...) returnerar automatiskt bara sin nutida historik — de gamla
bolagen bidrar med 60/70/80/90-talschart, vilket är hela poängen.
"""

import argparse
import sys
from pathlib import Path

import pandas as pd
import yfinance as yf

HERE = Path(__file__).resolve().parent      # skriptet ska gå att köra var ifrån som helst
MIN_OK_FRACTION = 0.9                       # andel tickers som måste ge data
DEFAULT_END = "2027-01-01"                  # exklusivt slutdatum → inkluderar t.o.m. 2026

# --- Moderna tickers (2015-2026-eran), samma som ursprungssetet ---------------
momentum = ["NVDA", "SMCI", "MU", "AMD", "TSLA",
            "PLTR", "GME", "AMC", "CELH", "ELF",
            "ANF", "CVNA", "APP", "NFLX", "META",
            "SHOP", "ROKU", "ENPH", "XYZ", "COIN"]  # XYZ = f.d. SQ (Block)

parabolic = ["UPST", "AI", "MARA", "RIOT", "BYND",
             "PTON", "ZM", "DOCU", "TDOC", "SPCE"]

boring = ["KO", "PG", "JNJ", "WMT", "PEP",
          "MCD", "VZ", "T", "SO", "DUK", "KMB", "CL"]

decliners = ["KHC", "PYPL", "INTC", "BA",  # KHC ersätter WBA (avnoterad 2025)
             "F", "VFC", "MMM", "LUMN"]

# --- Vintage: långlivade stora US-bolag med daglig data 1962-2014 -------------
# Old-economy blue chips (industri, konsument, energi, finans, hälsa).
classic = ["IBM", "GE", "XOM", "CVX", "DIS", "MRK", "CAT", "GD", "HON",
           "MO", "DE", "DD", "EMR", "PFE", "AXP", "BAC", "WFC", "TGT",
           "GIS", "HSY", "ABT", "LOW", "HD", "COST", "NKE", "AMGN",
           "UNH", "JPM", "C"]

# Tech med både 90-talets mani och dot-com-kraschen i historiken.
techclassic = ["MSFT", "AAPL", "ORCL", "CSCO", "QCOM", "TXN"]

CATEGORIES = {
    "momentum": momentum,
    "parabolic": parabolic,
    "boring": boring,
    "decliners": decliners,
    "classic": classic,
    "techclassic": techclassic,
}


def all_tickers() -> list[str]:
    tickers = [t for group in CATEGORIES.values() for t in group]
    duplicates = sorted({t for t in tickers if tickers.count(t) > 1})
    if duplicates:
        raise ValueError(f"Dubbletter i tickerlistan: {duplicates}")
    return tickers


def main() -> None:
    parser = argparse.ArgumentParser(description="Hämta rådata till rawdata-bundle.pkl.")
    parser.add_argument(
        "--end",
        default=DEFAULT_END,
        help=f"exklusivt slutdatum ÅÅÅÅ-MM-DD (standard: {DEFAULT_END})",
    )
    args = parser.parse_args()

    tickers = all_tickers()
    print(f"Antal tickers: {len(tickers)} (start=1962-01-01, end={args.end})")

    # auto_adjust=True justerar OHLC för både split och utdelning. Det är
    # avgörande: utan det ser varje split ut som en krasch mitt i charten.
    try:
        data = yf.download(tickers, start="1962-01-01", end=args.end,
                           group_by="ticker", auto_adjust=True, threads=True)
    except Exception as error:                  # nätverksfel, API-ändringar, rate limit
        sys.exit(f"AVBRYTER: nedladdningen misslyckades ({error}). Befintlig data är orörd.")

    if data.empty:
        sys.exit("AVBRYTER: ingen data hämtades alls. Befintlig data är orörd.")

    # Kontrollera vilka tickers som faktiskt fick data
    ok, failed = [], []
    for t in tickers:
        if t in data.columns.get_level_values(0):
            df = data[t].dropna(how="all")
            if len(df) > 100:
                ok.append(t)
                continue
        failed.append(t)

    print(f"OK: {len(ok)}/{len(tickers)} tickers")
    if failed:
        print(f"MISSLYCKADES: {failed}")

    # Skriv ALDRIG över ett fungerande rådatapaket med ett stympat dataset. Filen är
    # gitignorerad, så det finns ingen kopia att gå tillbaka till.
    min_ok = int(len(tickers) * MIN_OK_FRACTION)
    if len(ok) < min_ok:
        sys.exit(
            f"AVBRYTER: bara {len(ok)} av {len(tickers)} tickers gav data "
            f"(kräver minst {min_ok}). rawdata-bundle.pkl lämnas orörd.\n"
            "Är fler bolag avnoterade? Byt ut dem i listorna ovan och kör om."
        )

    # Spara bara det som faktiskt har data — annars kraschar build_puzzles.py med
    # KeyError på en ticker som saknas i rådatan.
    data = data[ok]
    categories_ok = {cat: [t for t in ts if t in ok] for cat, ts in CATEGORIES.items()}

    # Data och kategorier hör ihop och skrivs därför som EN atomiskt ersatt fil.
    # Ett avbrott kan aldrig lämna byggsteget med halva den nya generationen.
    bundle = {
        "version": 1,
        "generated_at": pd.Timestamp.now(tz="UTC").isoformat(),
        "end": args.end,
        "data": data,
        "categories": categories_ok,
    }
    tmp = HERE / "rawdata-bundle.pkl.tmp"
    pd.to_pickle(bundle, tmp)
    tmp.replace(HERE / "rawdata-bundle.pkl")

    print(f"Klart! Sparat {len(ok)} tickers till {HERE / 'rawdata-bundle.pkl'}")


if __name__ == "__main__":
    main()
