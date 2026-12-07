"""Jämför hela datumintervall per ticker i publicerade och nyexporterade pussel."""

import base64
import json
from collections import defaultdict
from datetime import date


def windows(directory):
    files = sorted(directory.glob("*.json"))
    if not files:
        raise ValueError(f"Inga pusselfiler i {directory}")
    for path in files:
        try:
            puzzle = json.loads(path.read_text(encoding="utf-8"))
            meta = json.loads(base64.b64decode(puzzle["meta"], validate=True))
            ticker = meta["ticker"].strip().upper()
            start = date.fromisoformat(meta["start"])
            end = date.fromisoformat(meta["end"])
            if not ticker or start > end:
                raise ValueError("ogiltigt datumintervall eller ticker")
        except (AttributeError, KeyError, TypeError, ValueError) as error:
            raise ValueError(f"Kan inte kontrollera {path}: {error}") from error
        yield ticker, start, end, path


def published_windows(directories):
    history = defaultdict(list)
    for directory in dict.fromkeys(directories):
        for ticker, start, end, path in windows(directory):
            history[ticker].append((start, end, path))
    return history


def conflict(history, ticker, start, end):
    for first, last, path in history.get(ticker.upper(), ()):
        if start <= last and first <= end:
            return path
    return None


def verify_export(directory, published):
    # Gamla banker får ha överlapp sinsemellan. Varje NYTT fönster jämförs
    # med alla gamla och med de redan genomgångna filerna från samma export.
    seen = {ticker: list(entries) for ticker, entries in published.items()}
    count = 0
    for ticker, start, end, path in windows(directory):
        previous = conflict(seen, ticker, start, end)
        if previous is not None:
            raise ValueError(f"Överlapp för {ticker} {start}–{end}: {path} och {previous}")
        seen.setdefault(ticker, []).append((start, end, path))
        count += 1
    return count
