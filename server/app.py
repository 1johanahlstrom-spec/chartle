#!/usr/bin/env python3
"""Chartles lilla leaderboard-API, byggt enbart med Pythons standardbibliotek."""

from __future__ import annotations

import datetime
import ipaddress
import json
import math
import os
import re
import signal
import sqlite3
import threading
import time
import unicodedata
import uuid
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo


DB_PATH = Path(os.environ.get("CHARTLE_DB_PATH", "/data/chartle.db"))
MAX_BODY_BYTES = 8_192
MAX_LEADERBOARD_ROWS = 100
MAX_WORKERS = 32
MAX_PENDING_REQUESTS = MAX_WORKERS * 2
SOCKET_TIMEOUT = 15.0
HEALTH_CACHE_TTL = 5.0
LEADERBOARD_CACHE_TTL = 30.0
LEADERBOARD_CACHE_MAX_KEYS = 64

# Måste stämma med EPOCH_DAYS och tidszonen i docs/game.js.
EPOCH_DATE = datetime.date(2026, 7, 5)
GAME_TZ = ZoneInfo("Europe/Stockholm")

# Tak för nya inskick: varje runda kapas vid ±10R i docs/game.js (5 × 10 = 50R).
# DB_MAX_DAY_R ligger kvar på 300 i SQL-schemat så att eventuella historiska
# rader från före capen (upp till 251.4R) alltid överlever uppstart och
# tabellmigreringar utan CHECK-fel.
MAX_DAY_R = 50.0
DB_MAX_DAY_R = 300.0

# Tillåt dagens dag samt gårdagen (marginal precis efter Stockholmsmidnatt),
# men inte bakåtdatering av veckor gamla dagar i 30-dagarslistan.
MAX_BACKDATE_DAYS = 1

ROUNDS_PER_DAY = 5
MIN_CONSENSUS_PLAYERS = 3
_PICK_RE = re.compile(r"^(?:L[258]|S[258]|P)$")

_HISTOGRAM_BUCKETS: tuple[tuple[str, str, float | None, float | None], ...] = (
    ("lt_m3", "<-3R", None, -3.0),
    ("m3_m1", "-3..-1R", -3.0, -1.0),
    ("m1_0", "-1..0R", -1.0, 0.0),
    ("0_2", "0..+2R", 0.0, 2.0),
    ("2_5", "+2..+5R", 2.0, 5.0),
    ("gt_5", "+5R+", 5.0, None),
)

# Rate limiting per IP. Hindrar att någon fyller databasen med nya UUID:n.
RATE_LIMIT = 10
RATE_WINDOW = 3600.0
RATE_MAX_KEYS = 10_000

# Avvisa kontrolltecken, osynliga formattecken (t.ex. zero-width space och
# bidi-override \u202e), surrogat, privat bruk, omslutande märken samt radbrytare.
_FORBIDDEN_NAME_CATEGORIES = frozenset({"Cc", "Cf", "Cs", "Co", "Me", "Zl", "Zp"})
_COMBINING_MARK_CATEGORIES = frozenset({"Mn", "Mc"})
MAX_COMBINING_MARKS = 4


def current_puzzle_no(now: datetime.datetime | None = None) -> int:
    """Dagens Chartle-nummer räknat i speltidszonen, inte i serverns tid."""
    today = (now or datetime.datetime.now(GAME_TZ)).astimezone(GAME_TZ).date()
    return (today - EPOCH_DATE).days + 1


def _db_path(db_path: Path | None) -> Path:
    return DB_PATH if db_path is None else db_path


def connect(db_path: Path | None = None) -> sqlite3.Connection:
    path = _db_path(db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 10000")
    return connection


def day_r_check() -> str:
    """CHECK-villkoret för day_r i SQL-schemat (rymmer även historiska för-cap-rader)."""
    return f"CHECK (day_r BETWEEN {-DB_MAX_DAY_R:g} AND {DB_MAX_DAY_R:g})"


def scores_ddl(table: str = "scores") -> str:
    return f"""
        CREATE TABLE {table} (
            id         INTEGER PRIMARY KEY,
            day        INTEGER NOT NULL CHECK (day >= 1),
            player_id  TEXT NOT NULL,
            name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 20),
            day_r      REAL NOT NULL {day_r_check()},
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (day, player_id)
        )
    """


def rebuild_scores(db: sqlite3.Connection) -> None:
    """Bygg om scores-tabellen med aktuellt CHECK-villkor, med raderna kvar.

    SQLite kan inte ALTER:a en CHECK-constraint — tabellen måste skapas på nytt
    och innehållet kopieras över. Görs i en egen transaktion: Pythons sqlite3
    öppnar ingen implicit transaktion för DDL, så utan BEGIN skulle ett avbrott
    mitt i kunna lämna databasen utan scores-tabell.
    """
    db.execute("BEGIN IMMEDIATE")
    try:
        db.execute("DROP TABLE IF EXISTS scores_rebuild")
        db.execute(scores_ddl("scores_rebuild"))
        db.execute(
            "INSERT INTO scores_rebuild(id, day, player_id, name, day_r, created_at) "
            "SELECT id, day, player_id, name, day_r, created_at FROM scores"
        )
        db.execute("DROP TABLE scores")          # tar med sig tabellens index
        db.execute("ALTER TABLE scores_rebuild RENAME TO scores")
        db.execute("COMMIT")
    except Exception:
        db.execute("ROLLBACK")
        raise
    print(f"Byggde om scores-tabellen till {day_r_check()}", flush=True)


def init_db(db_path: Path | None = None) -> None:
    # OBS: "with sqlite3.connect(...)" commitar men STÄNGER INTE anslutningen —
    # därför database(), som gör båda.
    with database(db_path) as db:
        db.execute("PRAGMA journal_mode = WAL")
        existing = db.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'scores'"
        ).fetchone()
        if existing is None:
            db.execute(scores_ddl())
        elif day_r_check() not in existing["sql"]:
            # Databaser skapade före höjningen av MAX_DAY_R har kvar det gamla
            # taket i schemat och skulle avvisa giltiga poäng på SQL-nivå.
            rebuild_scores(db)
        db.execute(
            "CREATE INDEX IF NOT EXISTS scores_day_r_idx ON scores(day, day_r DESC)"
        )
        db.execute(
            "CREATE INDEX IF NOT EXISTS scores_player_idx ON scores(player_id, id DESC)"
        )
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS round_picks (
                day       INTEGER NOT NULL CHECK (day >= 1),
                player_id TEXT NOT NULL,
                picks     TEXT NOT NULL,
                PRIMARY KEY (day, player_id)
            )
            """
        )
    clear_health_cache()
    clear_leaderboard_cache()


def database_healthy(db_path: Path | None = None) -> bool:
    """Kontrollera att databasen faktiskt går att läsa och skriva."""
    try:
        with database(db_path) as db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("SELECT 1 FROM scores LIMIT 1").fetchone()
            db.execute("ROLLBACK")
        return True
    except (OSError, sqlite3.Error):
        return False


_health_lock = threading.Lock()
_health_cache: tuple[Path, int, float, bool] | None = None


def clear_health_cache() -> None:
    global _health_cache
    with _health_lock:
        _health_cache = None


def cached_database_healthy(
    db_path: Path | None = None, ttl: float = HEALTH_CACHE_TTL
) -> bool:
    """Cacha skrivkontrollen kort så publik /api/health inte kan svälta ut SQLite."""
    global _health_cache
    path = _db_path(db_path)
    fn_id = id(database_healthy)
    now = time.monotonic()
    with _health_lock:
        if (
            ttl > 0
            and _health_cache is not None
            and _health_cache[0] == path
            and _health_cache[1] == fn_id
            and now - _health_cache[2] < ttl
        ):
            return _health_cache[3]
        healthy = database_healthy(path)
        _health_cache = (path, fn_id, time.monotonic(), healthy)
        return healthy


@contextmanager
def database(db_path: Path | None = None):
    db = connect(db_path)
    try:
        yield db
        if db.in_transaction:
            db.commit()
    finally:
        db.close()


def reject_constant(value: str) -> float:
    """Pythons json accepterar NaN/Infinity som standard — det gör inte vi."""
    raise ValueError(f"Ogiltigt värde: {value}")


def resolve_client_ip(x_real_ip: str | None, peer: str) -> str:
    """Klientadressen som Caddy skickade, annars socketens peer.

    Caddy sätter X-Real-IP från {client_ip} (se Caddyfile), som i sin tur
    plockar fram den riktiga klienten ur Tailscale Funnels X-Forwarded-For.
    Värdet är extern indata: en trasig sträng får aldrig bli en egen
    rate-limit-hink, och en klient får inte kunna välja den själv.
    """
    if x_real_ip:
        try:
            return str(ipaddress.ip_address(x_real_ip.strip()))
        except ValueError:
            pass
    return peer


def requested_player_id(headers) -> str | None:
    """Valfritt spelar-ID från X-Player-Id, för att markera "jag" i listan.

    ID:t skickas som header i stället för query-parameter så att det inte
    hamnar i åtkomstloggar. Ett ogiltigt värde ignoreras: då visas listan
    bara utan markering, i stället för att hela anropet faller.
    """
    raw = headers.get("X-Player-Id")
    if not raw:
        return None
    try:
        return str(uuid.UUID(raw.strip()))
    except (AttributeError, ValueError):
        return None


def public_rows(rows, me_id: str | None) -> list[dict]:
    """Ta bort player_id ur API-svaret och markera den egna raden i stället.

    player_id är spelarens hemliga nyckel: den som känner till den kan skicka
    in poäng i spelarens namn. Listan behöver den bara för att kunna visa
    "det här är du", och det avgörs här på servern.
    """
    result = []
    for row in rows:
        item = dict(row)
        player_id = item.pop("player_id")
        item["me"] = me_id is not None and player_id == me_id
        result.append(item)
    return result


def clean_score(
    payload: object, *, max_backdate_days: int | None = MAX_BACKDATE_DAYS
) -> tuple[int, str, str, float]:
    if not isinstance(payload, dict):
        raise ValueError("JSON-objekt krävs")

    day = payload.get("day")
    if isinstance(day, bool) or not isinstance(day, int):
        raise ValueError("Ogiltig dag")
    # Serverns Stockholm-klocka är auktoritativ. Klientens klocka ska varken
    # kunna boka morgondagens leaderboard i förväg eller bakåtdatera gamla dagar.
    today = current_puzzle_no()
    min_day = 1 if max_backdate_days is None else max(1, today - max_backdate_days)
    if not min_day <= day <= today:
        raise ValueError("Ogiltig dag")

    try:
        player_id = str(uuid.UUID(str(payload.get("player_id", ""))))
    except ValueError as error:
        raise ValueError("Ogiltigt spelar-id") from error

    name = payload.get("name")
    if not isinstance(name, str):
        raise ValueError("Ogiltigt namn")
    name = unicodedata.normalize("NFC", " ".join(name.strip().split()))
    if not 1 <= len(name) <= 20:
        raise ValueError("Namnet måste vara 1–20 tecken")
    combining_total = 0
    prev_combining = False
    for index, char in enumerate(name):
        category = unicodedata.category(char)
        if category in _FORBIDDEN_NAME_CATEGORIES:
            raise ValueError("Namnet innehåller ogiltiga tecken")
        if category in _COMBINING_MARK_CATEGORIES:
            # Stoppa Zalgo-stapling men tillåt enstaka diakrit/variationsväljare (t.ex. emoji).
            combining_total += 1
            if index == 0 or prev_combining or combining_total > MAX_COMBINING_MARKS:
                raise ValueError("Namnet innehåller ogiltiga tecken")
            prev_combining = True
        else:
            prev_combining = False

    day_r = payload.get("day_r")
    if isinstance(day_r, bool) or not isinstance(day_r, (int, float)):
        raise ValueError("Ogiltig poäng")
    if isinstance(day_r, float) and not math.isfinite(day_r):
        raise ValueError("Ogiltig poäng")
    # Intervallkollen görs före float() — ett gigantiskt int (10**400) skulle
    # annars ge OverflowError och 500 i stället för ett rent 400-svar.
    if not -MAX_DAY_R <= day_r <= MAX_DAY_R:
        raise ValueError("Ogiltig poäng")
    day_r = round(float(day_r), 2)
    if day_r == 0:
        day_r = 0.0

    return day, player_id, name, day_r


def clean_picks(payload: object) -> list[str] | None:
    """Validera valfria rundval (5 poster av formen L2/L5/L8/S2/S5/S8/P)."""
    if not isinstance(payload, dict) or "picks" not in payload or payload["picks"] is None:
        return None
    raw_picks = payload["picks"]
    if not isinstance(raw_picks, list) or len(raw_picks) != ROUNDS_PER_DAY:
        raise ValueError("Ogiltiga rundval")
    cleaned: list[str] = []
    for item in raw_picks:
        if not isinstance(item, str) or not _PICK_RE.match(item):
            raise ValueError("Ogiltiga rundval")
        cleaned.append(item)
    return cleaned


def insert_score(
    payload: object,
    db_path: Path | None = None,
    *,
    max_backdate_days: int | None = MAX_BACKDATE_DAYS,
) -> None:
    score = clean_score(payload, max_backdate_days=max_backdate_days)
    picks = clean_picks(payload)
    with database(db_path) as db:
        db.execute(
            "INSERT INTO scores(day, player_id, name, day_r) VALUES (?, ?, ?, ?)",
            score,
        )
        if picks is not None:
            db.execute(
                "INSERT OR REPLACE INTO round_picks(day, player_id, picks) VALUES (?, ?, ?)",
                (score[0], score[1], json.dumps(picks, separators=(",", ":"))),
            )
    clear_leaderboard_cache()


_lb_cache_lock = threading.Lock()
# Nyckel: (db_path, kind, scope_key) -> (created_monotonic, db_fingerprint, snapshot)
_lb_cache: dict[tuple[Path, str, object], tuple[float, tuple[int, int, int, int], object]] = {}


def clear_leaderboard_cache() -> None:
    with _lb_cache_lock:
        _lb_cache.clear()


def _db_fingerprint(path: Path) -> tuple[int, int, int, int]:
    """Billig filstämpel för huvudfil + WAL så cachen aldrig visar inaktuell data."""
    try:
        st = os.stat(path)
        main_sig = (st.st_mtime_ns, st.st_size)
    except OSError:
        main_sig = (0, 0)
    wal_path = Path(f"{path}-wal")
    try:
        wst = os.stat(wal_path)
        wal_sig = (wst.st_mtime_ns, wst.st_size)
    except OSError:
        wal_sig = (0, 0)
    return (*main_sig, *wal_sig)


def _cached_snapshot(
    db_path: Path | None,
    kind: str,
    scope_key: object,
    loader,
):
    path = _db_path(db_path)
    key = (path, kind, scope_key)
    fp = _db_fingerprint(path)
    now = time.monotonic()
    with _lb_cache_lock:
        entry = _lb_cache.get(key)
        if (
            entry is not None
            and now - entry[0] < LEADERBOARD_CACHE_TTL
            and entry[1] == fp
        ):
            return entry[2]
    snapshot = loader()
    fp_after = _db_fingerprint(path)
    with _lb_cache_lock:
        if len(_lb_cache) >= LEADERBOARD_CACHE_MAX_KEYS and key not in _lb_cache:
            oldest = min(_lb_cache, key=lambda k: _lb_cache[k][0])
            del _lb_cache[oldest]
        _lb_cache[key] = (time.monotonic(), fp_after, snapshot)
    return snapshot


def _project_ranked(snapshot: list[dict], limit: int, me_id: str | None) -> dict:
    total_players = len(snapshot)
    top_rows = []
    me_row = None
    for idx, row in enumerate(snapshot):
        is_me = me_id is not None and row["player_id"] == me_id
        if idx < limit or is_me:
            item = {k: v for k, v in row.items() if k != "player_id"}
            item["me"] = is_me
            if idx < limit:
                top_rows.append(item)
            if is_me:
                me_row = item
    return {"rows": top_rows, "total_players": total_players, "me": me_row}


def _load_today_snapshot(day: int, db_path: Path | None = None) -> list[dict]:
    with database(db_path) as db:
        rows = db.execute(
            """
            SELECT
                RANK() OVER (ORDER BY day_r DESC) AS rank,
                player_id,
                name,
                day_r
            FROM scores
            WHERE day = ?
            ORDER BY day_r DESC, created_at ASC, id ASC
            """,
            (day,),
        ).fetchall()
    return [dict(row) for row in rows]


def _normalize_zero(value: float) -> float:
    return 0.0 if value == 0 else value


def _bucket_index(value: float) -> int:
    for idx, (_bid, _label, low, high) in enumerate(_HISTOGRAM_BUCKETS):
        if low is None and high is not None and value < high:
            return idx
        if low is not None and high is None and value >= low:
            return idx
        if low is not None and high is not None and low <= value < high:
            return idx
    return len(_HISTOGRAM_BUCKETS) - 1


def _build_today_summary(snapshot: list[dict], me_row: dict | None) -> dict:
    count = len(snapshot)
    counts = [0] * len(_HISTOGRAM_BUCKETS)
    me_bucket = _bucket_index(float(me_row["day_r"])) if me_row is not None else -1

    if count == 0:
        histogram = [
            {"id": bid, "label": label, "count": 0, "is_me": False}
            for bid, label, _low, _high in _HISTOGRAM_BUCKETS
        ]
        return {
            "count": 0,
            "avg_r": 0.0,
            "median_r": 0.0,
            "positive_pct": 0,
            "histogram": histogram,
            "me_percentile": None,
        }

    # snapshot är redan sorterad på day_r DESC.
    values = [float(row["day_r"]) for row in snapshot]
    for val in values:
        counts[_bucket_index(val)] += 1
    avg_r = _normalize_zero(round(sum(values) / count, 2))
    mid = count // 2
    median_raw = values[mid] if count % 2 == 1 else (values[mid - 1] + values[mid]) / 2.0
    median_r = _normalize_zero(round(median_raw, 2))
    positive_pct = round(sum(1 for val in values if val >= 0) * 100 / count)
    histogram = [
        {
            "id": bid,
            "label": label,
            "count": counts[idx],
            "is_me": idx == me_bucket,
        }
        for idx, (bid, label, _low, _high) in enumerate(_HISTOGRAM_BUCKETS)
    ]
    me_percentile = None
    if me_row is not None and count >= 2:
        me_percentile = max(1, min(100, math.ceil(int(me_row["rank"]) * 100 / count)))
    return {
        "count": count,
        "avg_r": avg_r,
        "median_r": median_r,
        "positive_pct": positive_pct,
        "histogram": histogram,
        "me_percentile": me_percentile,
    }


def _load_round_consensus(day: int, db_path: Path | None = None) -> list[dict] | None:
    with database(db_path) as db:
        rows = db.execute(
            "SELECT picks FROM round_picks WHERE day = ?",
            (day,),
        ).fetchall()
    parsed: list[list[str]] = []
    for row in rows:
        try:
            items = json.loads(row["picks"])
        except (TypeError, ValueError):
            continue
        if (
            isinstance(items, list)
            and len(items) == ROUNDS_PER_DAY
            and all(isinstance(p, str) and _PICK_RE.match(p) for p in items)
        ):
            parsed.append(items)
    total = len(parsed)
    if total < MIN_CONSENSUS_PLAYERS:
        return None
    consensus: list[dict] = []
    for idx in range(ROUNDS_PER_DAY):
        long_n = sum(1 for p in parsed if p[idx].startswith("L"))
        short_n = sum(1 for p in parsed if p[idx].startswith("S"))
        long_pct = round(long_n * 100 / total)
        short_pct = round(short_n * 100 / total)
        pass_pct = max(0, 100 - long_pct - short_pct)
        consensus.append(
            {
                "long_pct": long_pct,
                "short_pct": short_pct,
                "pass_pct": pass_pct,
                "total": total,
            }
        )
    return consensus


def today_leaderboard_with_rank(
    day: int, limit: int, db_path: Path | None = None, me_id: str | None = None
) -> dict:
    snapshot = _cached_snapshot(
        db_path, "today", day, lambda: _load_today_snapshot(day, db_path)
    )
    result = _project_ranked(snapshot, limit, me_id)
    result["summary"] = _build_today_summary(snapshot, result["me"])
    result["round_consensus"] = _cached_snapshot(
        db_path, "picks", day, lambda: _load_round_consensus(day, db_path)
    )
    return result


def today_leaderboard(
    day: int, limit: int, db_path: Path | None = None, me_id: str | None = None
) -> list[dict]:
    data = today_leaderboard_with_rank(day, limit, db_path, me_id)
    return [{k: v for k, v in row.items() if k != "rank"} for row in data["rows"]]


# Båda listorna räknar på samma rullande fönster: en enskild lyckoträff ska
# blekna med tiden, och nya spelare ska kunna komma ikapp. Utan fönstret blir
# totallistan permanent låst av den som spelade den dag som råkade innehålla
# en squeeze.
LEADERBOARD_WINDOW_DAYS = 30

# Snittlistan kräver några dagar för att inte toppas av någon som spelat en
# enda bra dag — det är ju precis den snedfördelningen listan finns för.
MIN_DAYS_FOR_AVERAGE = 3

_LEADERBOARD_RANK_ORDER = {
    "total": "total_r DESC, days DESC",
    "average": "avg_r DESC, days DESC",
}
_LEADERBOARD_POS_ORDER = {
    "total": "total_r DESC, days DESC, name COLLATE NOCASE ASC, player_id ASC",
    "average": "avg_r DESC, days DESC, name COLLATE NOCASE ASC, player_id ASC",
}


def _load_window_snapshot(
    since: int, order: str, db_path: Path | None = None
) -> list[dict]:
    having = "HAVING days >= ?" if order == "average" else ""
    params: tuple = (since, MIN_DAYS_FOR_AVERAGE) if order == "average" else (since,)
    with database(db_path) as db:
        rows = db.execute(
            f"""
            WITH aggregated AS (
                SELECT
                    scores.player_id,
                    (
                        SELECT latest.name
                        FROM scores AS latest
                        WHERE latest.player_id = scores.player_id
                        ORDER BY latest.id DESC
                        LIMIT 1
                    ) AS name,
                    ROUND(SUM(scores.day_r), 2) AS total_r,
                    ROUND(AVG(scores.day_r), 2) AS avg_r,
                    COUNT(*) AS days
                FROM scores
                WHERE scores.day > ?
                GROUP BY scores.player_id
                {having}
            )
            SELECT
                RANK() OVER (ORDER BY {_LEADERBOARD_RANK_ORDER[order]}) AS rank,
                player_id,
                name,
                total_r,
                avg_r,
                days
            FROM aggregated
            ORDER BY {_LEADERBOARD_POS_ORDER[order]}
            """,
            params,
        ).fetchall()
    return [dict(row) for row in rows]


def window_leaderboard_with_rank(
    limit: int,
    db_path: Path | None = None,
    order: str = "total",
    me_id: str | None = None,
) -> dict:
    """Ställning över de senaste LEADERBOARD_WINDOW_DAYS dagarna inklusive egen placering.

    order väljs ur en whitelist — värdet går rakt in i SQL:en och får aldrig
    komma från en query-parameter utan att passera _LEADERBOARD_RANK_ORDER.
    """
    if order not in _LEADERBOARD_RANK_ORDER:
        raise ValueError(f"Ogiltig sortering: {order}")
    since = current_puzzle_no() - LEADERBOARD_WINDOW_DAYS
    snapshot = _cached_snapshot(
        db_path, order, since, lambda: _load_window_snapshot(since, order, db_path)
    )
    result = _project_ranked(snapshot, limit, me_id)
    if order == "average":
        result["min_days"] = MIN_DAYS_FOR_AVERAGE
        if me_id is not None and result["me"] is None:
            with database(db_path) as db:
                my_days = db.execute(
                    "SELECT COUNT(*) FROM scores WHERE player_id = ? AND day > ?",
                    (me_id, since),
                ).fetchone()[0]
            result["my_days"] = int(my_days)
    return result


def window_leaderboard(
    limit: int,
    db_path: Path | None = None,
    order: str = "total",
    me_id: str | None = None,
) -> list[dict]:
    """Ställning över de senaste LEADERBOARD_WINDOW_DAYS dagarna."""
    data = window_leaderboard_with_rank(limit, db_path, order, me_id)
    return [{k: v for k, v in row.items() if k != "rank"} for row in data["rows"]]


def total_leaderboard(
    limit: int, db_path: Path | None = None, me_id: str | None = None
) -> list[dict]:
    return window_leaderboard(limit, db_path, "total", me_id)


def average_leaderboard(
    limit: int, db_path: Path | None = None, me_id: str | None = None
) -> list[dict]:
    return window_leaderboard(limit, db_path, "average", me_id)


def _load_streak_snapshot(today: int, db_path: Path | None = None) -> list[dict]:
    """Aktiva positiva sviter (konsekutiva dagar med day_r >= 0 t.o.m. idag eller igår)."""
    with database(db_path) as db:
        rows = db.execute(
            """
            SELECT player_id, name, day, day_r, id
            FROM scores
            WHERE day <= ?
            ORDER BY player_id ASC, day DESC, id DESC
            """,
            (today,),
        ).fetchall()

    by_player: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        by_player[row["player_id"]].append(dict(row))

    active: list[dict] = []
    for player_id, entries in by_player.items():
        latest_name = max(entries, key=lambda r: r["id"])["name"]
        total_days = len(entries)
        most_recent_day = int(entries[0]["day"])
        if most_recent_day < today - 1:
            continue
        streak = 0
        streak_cents = 0
        expected_day = most_recent_day
        for entry in entries:
            entry_day = int(entry["day"])
            entry_r = float(entry["day_r"])
            if entry_day != expected_day or entry_r < 0:
                break
            streak += 1
            streak_cents += round(entry_r * 100)
            expected_day -= 1
        if streak >= 1:
            active.append(
                {
                    "player_id": player_id,
                    "name": latest_name,
                    "streak": streak,
                    "streak_r": _normalize_zero(round(streak_cents / 100.0, 2)),
                    "days": total_days,
                }
            )

    active.sort(
        key=lambda item: (
            -item["streak"],
            -item["streak_r"],
            item["name"].casefold(),
            item["player_id"],
        )
    )
    ranked: list[dict] = []
    prev_key = None
    prev_rank = 0
    for idx, item in enumerate(active):
        tie_key = (item["streak"], item["streak_r"])
        rank = prev_rank if tie_key == prev_key else idx + 1
        prev_key = tie_key
        prev_rank = rank
        ranked.append({"rank": rank, **item})
    return ranked


def streak_leaderboard_with_rank(
    limit: int, db_path: Path | None = None, me_id: str | None = None
) -> dict:
    today = current_puzzle_no()
    snapshot = _cached_snapshot(
        db_path, "streak", today, lambda: _load_streak_snapshot(today, db_path)
    )
    return _project_ranked(snapshot, limit, me_id)


def streak_leaderboard(
    limit: int, db_path: Path | None = None, me_id: str | None = None
) -> list[dict]:
    data = streak_leaderboard_with_rank(limit, db_path, me_id)
    return [{k: v for k, v in row.items() if k != "rank"} for row in data["rows"]]


class RateLimiter:
    """Glidande fönster per IP med begränsat minne."""

    def __init__(
        self,
        limit: int = RATE_LIMIT,
        window: float = RATE_WINDOW,
        max_keys: int = RATE_MAX_KEYS,
    ) -> None:
        self.limit = limit
        self.window = window
        self.max_keys = max(1, max_keys)
        self.hits: dict[str, list[float]] = defaultdict(list)
        self.lock = threading.Lock()
        self._last_sweep = time.monotonic()

    def _sweep(self, now: float) -> None:
        for other, stamps in list(self.hits.items()):
            fresh = [t for t in stamps if now - t < self.window]
            if fresh:
                self.hits[other] = fresh
            else:
                del self.hits[other]
        self._last_sweep = now

    def check_with_retry(self, key: str) -> tuple[bool, int]:
        """(True, 0) inom kvoten, annars (False, sekunder till nästa försök)."""
        now = time.monotonic()
        with self.lock:
            if now - self._last_sweep >= 60.0 or len(self.hits) >= self.max_keys:
                self._sweep(now)
            if key not in self.hits and len(self.hits) >= self.max_keys:
                oldest = min(self.hits, key=lambda k: self.hits[k][-1])
                del self.hits[oldest]
            recent = [t for t in self.hits.get(key, ()) if now - t < self.window]
            if len(recent) >= self.limit:
                self.hits[key] = recent
                retry_after = max(1, math.ceil(self.window - (now - recent[0])))
                return False, retry_after
            recent.append(now)
            self.hits[key] = recent
            return True, 0

    def check(self, key: str) -> bool:
        """True om anropet ryms inom kvoten (och räknas då in)."""
        allowed, _ = self.check_with_retry(key)
        return allowed


post_limiter = RateLimiter()

_SOCKET_ERRORS = (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError)


class ChartleHandler(BaseHTTPRequestHandler):
    server_version = "ChartleAPI/1.0"

    def setup(self) -> None:
        super().setup()
        self.connection.settimeout(SOCKET_TIMEOUT)

    def client_ip(self) -> str:
        # Bakom Caddy är client_address proxyns IP. Caddy sätter X-Real-IP
        # till den riktiga klienten — se trusted_proxies i Caddyfile.
        return resolve_client_ip(
            self.headers.get("X-Real-IP"), self.client_address[0]
        )

    def send_json(
        self,
        status: int,
        body: object,
        *,
        send_body: bool = True,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        data = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode()
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            if extra_headers:
                for header_name, header_val in extra_headers.items():
                    self.send_header(header_name, header_val)
            self.end_headers()
            if send_body:
                self.wfile.write(data)
        except _SOCKET_ERRORS:
            # Klienten avbröt anslutningen — inget server- eller databasfel.
            pass

    def _handle_get(self, *, send_body: bool) -> None:
        parsed = urlparse(self.path)
        query = parse_qs(parsed.query)
        me_id = requested_player_id(self.headers)
        with_rank = query.get("with_rank", [""])[0] in ("1", "true")
        try:
            if parsed.path == "/api/health":
                healthy = cached_database_healthy()
                status = 200 if healthy else 503
                body: object = {"status": "ok" if healthy else "unhealthy"}
            elif parsed.path == "/api/leaderboard/today":
                day = positive_int(query, "day")
                limit = row_limit(query)
                status = 200
                body = (
                    today_leaderboard_with_rank(day, limit, me_id=me_id)
                    if with_rank
                    else today_leaderboard(day, limit, me_id=me_id)
                )
            elif parsed.path == "/api/leaderboard/total":
                limit = row_limit(query)
                status = 200
                body = (
                    window_leaderboard_with_rank(limit, order="total", me_id=me_id)
                    if with_rank
                    else total_leaderboard(limit, me_id=me_id)
                )
            elif parsed.path == "/api/leaderboard/average":
                limit = row_limit(query)
                status = 200
                body = (
                    window_leaderboard_with_rank(limit, order="average", me_id=me_id)
                    if with_rank
                    else average_leaderboard(limit, me_id=me_id)
                )
            elif parsed.path == "/api/leaderboard/streak":
                limit = row_limit(query)
                status = 200
                body = (
                    streak_leaderboard_with_rank(limit, me_id=me_id)
                    if with_rank
                    else streak_leaderboard(limit, me_id=me_id)
                )
            else:
                self.send_json(404, {"error": "Hittades inte"}, send_body=send_body)
                return
        except ValueError as error:
            self.send_json(400, {"error": str(error)}, send_body=send_body)
            return
        except (OSError, sqlite3.Error) as error:
            # En låst eller trasig databas ska bli ett tydligt 503, inte en
            # stack trace och en stängd anslutning utan svar.
            print(f"Databasfel vid GET {parsed.path}: {error}", flush=True)
            self.send_json(
                503, {"error": "Databasen är inte tillgänglig"}, send_body=send_body
            )
            return
        self.send_json(status, body, send_body=send_body)

    def do_GET(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        self._handle_get(send_body=True)

    def do_HEAD(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        self._handle_get(send_body=False)

    def do_POST(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        if urlparse(self.path).path != "/api/scores":
            self.send_json(404, {"error": "Hittades inte"})
            return
        allowed, retry_after = post_limiter.check_with_retry(self.client_ip())
        if not allowed:
            self.send_json(
                429,
                {"error": "För många inskick — försök senare"},
                extra_headers={"Retry-After": str(retry_after)},
            )
            return
        try:
            raw_length = self.headers.get("Content-Length", "0")
            try:
                length = int(raw_length)
            except ValueError as error:
                raise ValueError("Ogiltig storlek") from error
            if not 0 < length <= MAX_BODY_BYTES:
                raise ValueError("Ogiltig storlek")
            raw_body = self.rfile.read(length)
            if len(raw_body) != length:
                raise ValueError("Ofullständigt anrop")
            payload = json.loads(raw_body.decode("utf-8"), parse_constant=reject_constant)
        except _SOCKET_ERRORS:
            return
        except UnicodeDecodeError:
            self.send_json(400, {"error": "Ogiltig teckenkodning"})
            return
        except json.JSONDecodeError:
            self.send_json(400, {"error": "Ogiltig JSON"})
            return
        except ValueError as error:
            self.send_json(400, {"error": str(error)})
            return

        try:
            insert_score(payload)
        except ValueError as error:
            self.send_json(400, {"error": str(error)})
            return
        except sqlite3.IntegrityError:
            self.send_json(409, {"error": "Poängen är redan inskickad"})
            return
        except (OSError, sqlite3.Error) as error:
            print(f"Databasfel vid POST /api/scores: {error}", flush=True)
            self.send_json(503, {"error": "Databasen är inte tillgänglig"})
            return
        self.send_json(201, {"status": "created"})

    def _method_not_allowed(self) -> None:
        self.send_json(
            405,
            {"error": "Metoden stöds inte"},
            extra_headers={"Allow": "GET, HEAD, POST"},
        )

    def do_PUT(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        self._method_not_allowed()

    def do_DELETE(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        self._method_not_allowed()

    def do_PATCH(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        self._method_not_allowed()

    def do_OPTIONS(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        self._method_not_allowed()

    def log_request(self, code: int | str = "-", size: int | str = "-") -> None:
        # Docker healthcheck pollar /api/health var 30:e sekund (~2 880 rader/dygn).
        # Tysta normala 200-svar men logga alltid fel (t.ex. 503).
        if urlparse(self.path).path == "/api/health" and str(code) == "200":
            return
        super().log_request(code, size)

    def log_message(self, fmt: str, *args: object) -> None:
        print(f"{self.address_string()} - {fmt % args}", flush=True)


_OVERLOAD_BODY = json.dumps(
    {"error": "Servern är tillfälligt full"}, ensure_ascii=False, separators=(",", ":")
).encode("utf-8")
_OVERLOAD_RESPONSE = (
    b"HTTP/1.1 503 Service Unavailable\r\n"
    b"Content-Type: application/json; charset=utf-8\r\n"
    b"Cache-Control: no-store\r\n"
    b"Retry-After: 5\r\n"
    b"Connection: close\r\n"
    + f"Content-Length: {len(_OVERLOAD_BODY)}\r\n\r\n".encode("ascii")
    + _OVERLOAD_BODY
)


class BoundedThreadingHTTPServer(HTTPServer):
    """HTTP-server med begränsad trådpool OCH ködjup så trafiktoppar inte fyller minnet."""

    allow_reuse_address = True
    request_queue_size = 64

    def __init__(
        self,
        server_address: tuple[str, int],
        handler_class: type[BaseHTTPRequestHandler],
        max_workers: int = MAX_WORKERS,
        max_pending: int = MAX_PENDING_REQUESTS,
    ) -> None:
        self.executor = ThreadPoolExecutor(
            max_workers=max_workers, thread_name_prefix="chartle-http"
        )
        self._pending = threading.BoundedSemaphore(max(max_workers, max_pending))
        super().__init__(server_address, handler_class)

    def process_request(self, request, client_address) -> None:
        if not self._pending.acquire(blocking=False):
            try:
                request.settimeout(1.0)
                request.sendall(_OVERLOAD_RESPONSE)
            except OSError:
                pass
            finally:
                self.shutdown_request(request)
            return
        try:
            self.executor.submit(self._process_request_thread, request, client_address)
        except RuntimeError:
            self._pending.release()
            self.shutdown_request(request)

    def _process_request_thread(self, request, client_address) -> None:
        try:
            self.finish_request(request, client_address)
        except Exception:
            self.handle_error(request, client_address)
        finally:
            self.shutdown_request(request)
            self._pending.release()

    def server_close(self) -> None:
        super().server_close()
        self.executor.shutdown(wait=True)


def positive_int(query: dict[str, list[str]], key: str) -> int:
    try:
        value = int(query[key][0])
    except (KeyError, IndexError, TypeError, ValueError) as error:
        raise ValueError(f"Ogiltig parameter: {key}") from error
    if value < 1:
        raise ValueError(f"Ogiltig parameter: {key}")
    return value


def row_limit(query: dict[str, list[str]]) -> int:
    if "limit" not in query:
        return 25
    return min(positive_int(query, "limit"), MAX_LEADERBOARD_ROWS)


def main() -> None:
    init_db()
    server = BoundedThreadingHTTPServer(("0.0.0.0", 8080), ChartleHandler)

    def request_shutdown(_signum: int, _frame: object) -> None:
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, request_shutdown)
    signal.signal(signal.SIGINT, request_shutdown)

    print(f"Chartle API lyssnar på port 8080 (max {MAX_WORKERS} arbetare)", flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
