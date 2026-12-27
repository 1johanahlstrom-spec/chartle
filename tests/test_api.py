import json
import math
import socket
import sqlite3
import tempfile
import threading
import unittest
import uuid
from contextlib import closing
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import server.app as app
from server.app import (
    DB_MAX_DAY_R,
    LEADERBOARD_WINDOW_DAYS,
    MAX_BACKDATE_DAYS,
    MAX_DAY_R,
    MIN_DAYS_FOR_AVERAGE,
    BoundedThreadingHTTPServer,
    ChartleHandler,
    RateLimiter,
    average_leaderboard,
    cached_database_healthy,
    clean_picks,
    clear_health_cache,
    clear_leaderboard_cache,
    clean_score,
    current_puzzle_no,
    database_healthy,
    init_db,
    insert_score,
    requested_player_id,
    resolve_client_ip,
    streak_leaderboard,
    streak_leaderboard_with_rank,
    today_leaderboard,
    today_leaderboard_with_rank,
    total_leaderboard,
    window_leaderboard,
    window_leaderboard_with_rank,
)


class LeaderboardTest(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tempdir.name) / "chartle.db"
        init_db(self.db_path)
        self.alice = str(uuid.uuid4())
        self.bob = str(uuid.uuid4())

    def tearDown(self):
        self.tempdir.cleanup()

    def score(self, day, player_id, name, day_r):
        insert_score(
            {"day": day, "player_id": player_id, "name": name, "day_r": day_r},
            self.db_path,
            max_backdate_days=None,
        )

    @staticmethod
    def recent(offset=0):
        """Ett dagnummer som ligger inom det rullande fönstret.

        Hårdkodad dag 1 fungerar bara så länge spelet är yngre än
        LEADERBOARD_WINDOW_DAYS — sedan faller den tyst ur listan och testet
        blir grönt av fel anledning.
        """
        return current_puzzle_no() - offset

    def test_today_is_sorted(self):
        self.score(1, self.alice, "Alice", 1.25)
        self.score(1, self.bob, "Bob", 2.5)
        rows = today_leaderboard(1, 25, self.db_path)
        self.assertEqual([row["name"] for row in rows], ["Bob", "Alice"])

    def test_total_uses_latest_name(self):
        self.score(self.recent(1), self.alice, "Alice", 1.25)
        self.score(self.recent(0), self.alice, "Alicia", 2.25)
        rows = total_leaderboard(25, self.db_path)
        self.assertEqual(rows[0]["name"], "Alicia")
        self.assertEqual(rows[0]["total_r"], 3.5)
        self.assertEqual(rows[0]["days"], 2)

    def test_duplicate_day_is_rejected(self):
        self.score(1, self.alice, "Alice", 1)
        with self.assertRaises(sqlite3.IntegrityError):
            self.score(1, self.alice, "Alice", 2)

    def test_invalid_input_is_rejected(self):
        with self.assertRaises(ValueError):
            self.score(0, self.alice, "Alice", 1)
        with self.assertRaises(ValueError):
            self.score(1, "not-a-uuid", "Alice", 1)
        with self.assertRaises(ValueError):
            self.score(1, self.alice, "", 1)
        with self.assertRaises(ValueError):
            self.score(1, self.alice, "Alice", MAX_DAY_R + 1)

    def test_invisible_bidi_and_zalgo_name_characters_are_rejected(self):
        for bad_name in (
            "\u200b",
            "Ada\u202e",
            "Ada\x7f",
            "Ada\u200e",
            "A\u0300\u0301\u0302",
            "\u0301Ada",
            "A\u20dd",
        ):
            with self.subTest(name=repr(bad_name)), self.assertRaises(ValueError):
                self.score(1, self.alice, bad_name, 1)

        # Normala diakriter (även NFD-klistrade) och enkel emoji med variation selector godkänns.
        _, _, nfc_name, _ = clean_score(
            {"day": current_puzzle_no(), "player_id": self.alice, "name": "A\u030asa ❤️", "day_r": -0.001}
        )
        self.assertEqual(nfc_name, "Åsa ❤️")
        _, _, _, zero_r = clean_score(
            {"day": current_puzzle_no(), "player_id": self.alice, "name": "Ada", "day_r": -0.001}
        )
        self.assertEqual(zero_r, 0.0)
        self.assertEqual(math.copysign(1.0, zero_r), 1.0)

    def test_future_and_backdated_days_are_rejected(self):
        """Ingen ska kunna boka framtida dagar eller bakåtdatera veckor gamla resultat."""
        today = current_puzzle_no()
        with self.assertRaises(ValueError):
            insert_score({"day": today + 5, "player_id": self.alice, "name": "Alice", "day_r": 1}, self.db_path)
        with self.assertRaises(ValueError):
            insert_score({"day": today + 1, "player_id": self.bob, "name": "Bob", "day_r": 1}, self.db_path)
        # Idag och igår (marginal vid midnatt) accepteras.
        insert_score({"day": today, "player_id": self.alice, "name": "Alice", "day_r": 1}, self.db_path)
        if today > 1:
            insert_score({"day": today - 1, "player_id": self.alice, "name": "Alice", "day_r": 1}, self.db_path)
        # Äldre än MAX_BACKDATE_DAYS avvisas.
        too_old = today - MAX_BACKDATE_DAYS - 1
        if too_old >= 1:
            with self.assertRaises(ValueError):
                insert_score({"day": too_old, "player_id": self.bob, "name": "Bob", "day_r": 1}, self.db_path)

    def test_absurd_scores_are_rejected(self):
        for bad in (MAX_DAY_R + 0.01, -(MAX_DAY_R + 0.01), 301, -301, 10 ** 400, float("inf"), float("nan")):
            with self.subTest(day_r=bad), self.assertRaises(ValueError):
                self.score(1, self.alice, "Alice", bad)

    def test_realistic_scores_are_accepted_with_two_decimals(self):
        self.score(self.recent(1), self.alice, "Alice", 12.5)
        self.score(self.recent(0), self.alice, "Alice", -8.25)
        rows = total_leaderboard(25, self.db_path)
        self.assertEqual(rows[0]["total_r"], 4.25)

    def test_total_tie_breaks_on_hundredths_not_tenths(self):
        self.score(self.recent(0), self.alice, "Alice", 4.26)
        self.score(self.recent(0), self.bob, "Bob", 4.34)
        rows = total_leaderboard(25, self.db_path)
        self.assertEqual([row["name"] for row in rows], ["Bob", "Alice"])
        self.assertEqual([row["total_r"] for row in rows], [4.34, 4.26])

    def test_total_only_counts_the_rolling_window(self):
        """En lyckoträff ska blekna, inte låsa listan för alltid."""
        old = current_puzzle_no() - LEADERBOARD_WINDOW_DAYS - 1
        if old >= 1:
            self.score(old, self.alice, "Alice", 50)
        self.score(self.recent(0), self.bob, "Bob", 3)
        rows = total_leaderboard(25, self.db_path)
        self.assertEqual([row["name"] for row in rows], ["Bob"])

    def test_average_ranks_consistency_over_volume(self):
        """Snittlistan ska belöna jämnhet, inte antal spelade dagar."""
        for offset in range(4):
            self.score(self.recent(offset), self.alice, "Alice", 2)
        for offset in range(4):
            self.score(self.recent(offset), self.bob, "Bob", 9 if offset == 0 else -1)

        by_total = [row["name"] for row in total_leaderboard(25, self.db_path)]
        by_average = [row["name"] for row in average_leaderboard(25, self.db_path)]
        self.assertEqual(by_total, ["Alice", "Bob"])
        self.assertEqual(by_average, ["Alice", "Bob"])
        self.assertEqual(average_leaderboard(25, self.db_path)[0]["avg_r"], 2.0)

    def test_average_needs_a_minimum_number_of_days(self):
        """Annars toppas snittlistan av den som spelat exakt en bra dag."""
        self.score(self.recent(0), self.alice, "Endagsunder", 10)
        self.assertEqual(average_leaderboard(25, self.db_path), [])
        ranked = window_leaderboard_with_rank(25, self.db_path, "average", me_id=self.alice)
        self.assertEqual(ranked["min_days"], MIN_DAYS_FOR_AVERAGE)
        self.assertEqual(ranked["my_days"], 1)
        self.assertIsNone(ranked["me"])

        for offset in range(MIN_DAYS_FOR_AVERAGE):
            self.score(self.recent(offset), self.bob, "Bob", 1)
        self.assertEqual(
            [row["name"] for row in average_leaderboard(25, self.db_path)], ["Bob"]
        )

    def test_ties_share_the_same_rank(self):
        """Lika poäng ger delad placering (RANK), inte slumpmässig UUID-tiebreak."""
        today = self.recent(0)
        charlie = str(uuid.uuid4())
        self.score(today, self.alice, "Alice", 4.0)
        self.score(today, self.bob, "Bob", 4.0)
        self.score(today, charlie, "Charlie", 2.0)

        today_res = today_leaderboard_with_rank(today, 25, self.db_path)
        self.assertEqual([r["rank"] for r in today_res["rows"]], [1, 1, 3])

        window_res = window_leaderboard_with_rank(25, self.db_path, "total")
        self.assertEqual([r["rank"] for r in window_res["rows"]], [1, 1, 3])

    def test_leaderboard_with_rank_reports_player_outside_top_limit(self):
        today = self.recent(0)
        charlie = str(uuid.uuid4())
        self.score(today, self.bob, "Bob", 5.0)
        self.score(today, charlie, "Charlie", 3.0)
        self.score(today, self.alice, "Alice", 1.0)

        today_res = today_leaderboard_with_rank(today, 2, self.db_path, me_id=self.alice)
        self.assertEqual(today_res["total_players"], 3)
        self.assertEqual([r["name"] for r in today_res["rows"]], ["Bob", "Charlie"])
        self.assertEqual(today_res["me"]["rank"], 3)
        self.assertEqual(today_res["me"]["name"], "Alice")
        self.assertNotIn("player_id", today_res["me"])

        window_res = window_leaderboard_with_rank(2, self.db_path, "total", me_id=self.alice)
        self.assertEqual(window_res["total_players"], 3)
        self.assertEqual(len(window_res["rows"]), 2)
        self.assertEqual(window_res["me"]["rank"], 3)
        self.assertEqual(window_res["me"]["total_r"], 1.0)

    def test_leaderboard_order_is_whitelisted(self):
        """order går rakt in i SQL:en och får aldrig komma från en query-parameter."""
        with self.assertRaises(ValueError):
            window_leaderboard(25, self.db_path, "day_r DESC; DROP TABLE scores")

    def test_max_capped_day_score_is_accepted_and_above_rejected(self):
        today = current_puzzle_no()
        self.score(today, self.alice, "Alice", MAX_DAY_R)
        rows = today_leaderboard(today, 25, self.db_path)
        self.assertEqual(rows[0]["day_r"], MAX_DAY_R)
        with self.assertRaises(ValueError):
            self.score(today, self.bob, "Bob", MAX_DAY_R + 0.5)

    def test_player_ids_are_never_public(self):
        """UUID:t är spelarens hemliga nyckel — listan får bara visa "me"."""
        self.score(self.recent(0), self.alice, "Alice", 1.5)
        self.score(self.recent(0), self.bob, "Bob", 2.5)
        rows = today_leaderboard(self.recent(0), 25, self.db_path, me_id=self.alice)
        self.assertTrue(all("player_id" not in row for row in rows))
        by_name = {row["name"]: row for row in rows}
        self.assertTrue(by_name["Alice"]["me"])
        self.assertFalse(by_name["Bob"]["me"])

    def test_window_lists_also_hide_player_ids(self):
        for offset in range(4):
            self.score(self.recent(offset), self.alice, "Alice", 1)
            self.score(self.recent(offset), self.bob, "Bob", 2)
        for rows in (
            total_leaderboard(25, self.db_path, me_id=self.alice),
            average_leaderboard(25, self.db_path, me_id=self.alice),
        ):
            self.assertTrue(rows)
            self.assertTrue(all("player_id" not in row for row in rows))
            self.assertTrue(all(row["me"] is (row["name"] == "Alice") for row in rows))

    def test_indexes_and_check_constraint_match_schema(self):
        with closing(sqlite3.connect(self.db_path)) as db:
            schema = db.execute(
                "SELECT sql FROM sqlite_master WHERE name = 'scores'"
            ).fetchone()[0]
            indexes = {
                row[0]
                for row in db.execute(
                    "SELECT name FROM sqlite_master WHERE type = 'index'"
                ).fetchall()
            }
        self.assertIn(f"BETWEEN {-DB_MAX_DAY_R:g} AND {DB_MAX_DAY_R:g}", schema)
        self.assertIn("scores_day_r_idx", indexes)
        self.assertIn("scores_player_idx", indexes)

    def test_latest_name_subquery_uses_player_index_without_temp_sort(self):
        self.score(self.recent(0), self.alice, "Alice", 2.0)
        with closing(sqlite3.connect(self.db_path)) as db:
            plan = "\n".join(
                row[3]
                for row in db.execute(
                    """
                    EXPLAIN QUERY PLAN
                    SELECT latest.name
                    FROM scores AS latest
                    WHERE latest.player_id = ?
                    ORDER BY latest.id DESC
                    LIMIT 1
                    """,
                    (self.alice,),
                ).fetchall()
            )
        self.assertIn("scores_player_idx", plan)
        self.assertNotIn("TEMP B-TREE", plan)

    def test_leaderboard_cache_hits_and_invalidates_on_write(self):
        clear_leaderboard_cache()
        today = self.recent(0)
        self.score(today, self.alice, "Alice", 2.0)

        calls = []
        real_loader = app._load_today_snapshot

        def counting(day, db_path=None):
            calls.append(day)
            return real_loader(day, db_path)

        with mock.patch("server.app._load_today_snapshot", side_effect=counting):
            first = today_leaderboard_with_rank(today, 25, self.db_path, me_id=self.alice)
            second = today_leaderboard_with_rank(today, 25, self.db_path, me_id=self.bob)
            self.assertEqual(len(calls), 1)
            self.assertTrue(first["me"]["me"])
            self.assertIsNone(second["me"])

            # Nytt inskick invaliderar cachen direkt.
            self.score(today, self.bob, "Bob", 5.0)
            third = today_leaderboard_with_rank(today, 25, self.db_path, me_id=self.bob)
            self.assertEqual(len(calls), 2)
            self.assertEqual([r["name"] for r in third["rows"]], ["Bob", "Alice"])

    def test_today_summary_histogram_and_percentile(self):
        today = self.recent(0)
        empty = today_leaderboard_with_rank(today, 25, self.db_path)
        self.assertEqual(empty["summary"]["count"], 0)
        self.assertEqual(empty["summary"]["avg_r"], 0.0)
        self.assertEqual(empty["summary"]["median_r"], 0.0)
        self.assertIsNone(empty["summary"]["me_percentile"])
        self.assertEqual(len(empty["summary"]["histogram"]), 6)

        # 1 spelare -> me_percentile är None
        self.score(today, self.alice, "Alice", 3.0)
        solo = today_leaderboard_with_rank(today, 25, self.db_path, me_id=self.alice)
        self.assertEqual(solo["summary"]["count"], 1)
        self.assertIsNone(solo["summary"]["me_percentile"])

        # 4 spelare: +6.0, +3.0, -0.5, -4.0 -> median = (+3.0 + -0.5)/2 = 1.25, avg = 1.12
        charlie = str(uuid.uuid4())
        dave = str(uuid.uuid4())
        self.score(today, self.bob, "Bob", 6.0)
        self.score(today, charlie, "Charlie", -0.5)
        self.score(today, dave, "Dave", -4.0)

        res = today_leaderboard_with_rank(today, 25, self.db_path, me_id=self.alice)
        summary = res["summary"]
        self.assertEqual(summary["count"], 4)
        self.assertEqual(summary["avg_r"], 1.12)
        self.assertEqual(summary["median_r"], 1.25)
        self.assertEqual(summary["positive_pct"], 50)
        self.assertEqual(summary["me_percentile"], 50)  # plats 2 av 4 -> Topp 50%
        buckets = {b["id"]: b for b in summary["histogram"]}
        self.assertEqual(buckets["lt_m3"]["count"], 1)
        self.assertEqual(buckets["m1_0"]["count"], 1)
        self.assertEqual(buckets["2_5"]["count"], 1)
        self.assertTrue(buckets["2_5"]["is_me"])
        self.assertEqual(buckets["gt_5"]["count"], 1)
        self.assertFalse(buckets["gt_5"]["is_me"])

    def test_round_picks_validation_and_consensus_threshold(self):
        today = self.recent(0)
        self.assertIsNone(clean_picks({"day": today}))
        self.assertEqual(
            clean_picks({"picks": ["L2", "S5", "P", "L8", "S2"]}),
            ["L2", "S5", "P", "L8", "S2"],
        )
        for bad in (
            ["L5", "S5"],                      # för få
            ["L5", "S5", "P", "L2", "L3"],     # ogiltig stopp 3
            ["X5", "S5", "P", "L2", "L8"],     # ogiltig riktning
            "L5,S5,P,L2,L8",                   # inte en lista
        ):
            with self.subTest(picks=bad), self.assertRaises(ValueError):
                clean_picks({"picks": bad})

        # Färre än 3 spelare med picks -> round_consensus är None.
        p1 = ["L5", "S2", "P", "L8", "L5"]
        p2 = ["L2", "S5", "L5", "P", "S8"]
        p3 = ["S5", "S8", "P", "L5", "L2"]
        insert_score(
            {"day": today, "player_id": self.alice, "name": "Alice", "day_r": 2.0, "picks": p1},
            self.db_path,
            max_backdate_days=None,
        )
        insert_score(
            {"day": today, "player_id": self.bob, "name": "Bob", "day_r": 1.0, "picks": p2},
            self.db_path,
            max_backdate_days=None,
        )
        before = today_leaderboard_with_rank(today, 25, self.db_path)
        self.assertIsNone(before["round_consensus"])

        charlie = str(uuid.uuid4())
        insert_score(
            {"day": today, "player_id": charlie, "name": "Charlie", "day_r": 3.0, "picks": p3},
            self.db_path,
            max_backdate_days=None,
        )
        after = today_leaderboard_with_rank(today, 25, self.db_path)
        consensus = after["round_consensus"]
        self.assertEqual(len(consensus), 5)
        # Runda 1: L, L, S -> 67% long, 33% short, 0% pass
        self.assertEqual(consensus[0], {"long_pct": 67, "short_pct": 33, "pass_pct": 0, "total": 3})
        # Runda 2: S, S, S -> 100% short
        self.assertEqual(consensus[1], {"long_pct": 0, "short_pct": 100, "pass_pct": 0, "total": 3})
        # Runda 3: P, L, P -> 33% long, 0% short, 67% pass
        self.assertEqual(consensus[2], {"long_pct": 33, "short_pct": 0, "pass_pct": 67, "total": 3})

    def test_streak_leaderboard_counts_active_positive_streaks(self):
        today = self.recent(0)
        charlie = str(uuid.uuid4())
        dave = str(uuid.uuid4())
        eve = str(uuid.uuid4())

        # Alice: 3 dagar i rad t.o.m. idag (inkl. 0.0R som är positivt!)
        self.score(today - 2, self.alice, "AliceOld", 1.0)
        self.score(today - 1, self.alice, "Alice", 0.0)
        self.score(today, self.alice, "Alice", 2.5)

        # Bob: 2 dagar i rad t.o.m. igår (inte spelat idag än -> fortfarande aktiv!)
        self.score(today - 3, self.bob, "Bob", -1.0)
        self.score(today - 2, self.bob, "Bob", 1.5)
        self.score(today - 1, self.bob, "Bob", 2.0)

        # Charlie: negativ idag -> aktiv svit bruten (ska inte synas)
        self.score(today - 1, charlie, "Charlie", 3.0)
        self.score(today, charlie, "Charlie", -0.5)

        # Dave: missade igår (senaste dag today - 2) -> aktiv svit bruten
        self.score(today - 2, dave, "Dave", 5.0)

        # Eve: delad svit 2 dagar och samma streak_r 3.5 som Bob -> delad 2:a-plats!
        self.score(today - 1, eve, "Eve", 1.5)
        self.score(today, eve, "Eve", 2.0)

        ranked = streak_leaderboard_with_rank(2, self.db_path, me_id=eve)
        self.assertEqual(ranked["total_players"], 3)
        self.assertEqual([r["name"] for r in ranked["rows"]], ["Alice", "Bob"])
        self.assertEqual(ranked["rows"][0]["streak"], 3)
        self.assertEqual(ranked["rows"][0]["streak_r"], 3.5)
        self.assertEqual(ranked["rows"][0]["rank"], 1)
        self.assertEqual(ranked["rows"][1]["rank"], 2)
        self.assertEqual(ranked["me"]["name"], "Eve")
        self.assertEqual(ranked["me"]["rank"], 2)
        self.assertTrue(ranked["me"]["me"])
        self.assertNotIn("player_id", ranked["me"])

        plain = streak_leaderboard(25, self.db_path, me_id=self.alice)
        self.assertEqual([r["name"] for r in plain], ["Alice", "Bob", "Eve"])
        self.assertTrue(plain[0]["me"])
        self.assertTrue(all("rank" not in r and "player_id" not in r for r in plain))


class SchemaMigrationTest(unittest.TestCase):
    """En databas med det gamla ±100-taket ska byggas om utan att tappa rader."""

    OLD_SCHEMA = """
        CREATE TABLE scores (
            id         INTEGER PRIMARY KEY,
            day        INTEGER NOT NULL CHECK (day >= 1),
            player_id  TEXT NOT NULL,
            name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 20),
            day_r      REAL NOT NULL CHECK (day_r BETWEEN -100 AND 100),
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (day, player_id)
        )
    """

    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tempdir.name) / "chartle.db"
        with closing(sqlite3.connect(self.db_path)) as db:
            with db:
                db.execute(self.OLD_SCHEMA)
                db.execute(
                    "INSERT INTO scores(day, player_id, name, day_r) VALUES (?, ?, ?, ?)",
                    (1, str(uuid.uuid4()), "Gammal", 12.5),
                )

    def tearDown(self):
        self.tempdir.cleanup()

    def test_rows_survive_the_rebuild(self):
        init_db(self.db_path)
        rows = today_leaderboard(1, 25, self.db_path)
        self.assertEqual([row["name"] for row in rows], ["Gammal"])
        self.assertEqual(rows[0]["day_r"], 12.5)

    def test_new_limit_applies_after_the_rebuild(self):
        init_db(self.db_path)
        # SQL-schemat behåller DB_MAX_DAY_R=300 för gamla för-cap-rader,
        # medan insert_score validerar mot MAX_DAY_R=50 för nya inskick.
        with closing(sqlite3.connect(self.db_path)) as db:
            with db:
                db.execute(
                    "INSERT INTO scores(day, player_id, name, day_r) VALUES (?, ?, ?, ?)",
                    (2, str(uuid.uuid4()), "Historisk", 251.4),
                )
        self.assertEqual(today_leaderboard(2, 25, self.db_path)[0]["day_r"], 251.4)
        insert_score(
            {"day": current_puzzle_no(), "player_id": str(uuid.uuid4()), "name": "Ny", "day_r": 50.0},
            self.db_path,
        )
        self.assertEqual(today_leaderboard(current_puzzle_no(), 25, self.db_path)[0]["day_r"], 50.0)

    def test_rebuild_is_idempotent(self):
        init_db(self.db_path)
        init_db(self.db_path)
        self.assertEqual(len(today_leaderboard(1, 25, self.db_path)), 1)
        with closing(sqlite3.connect(self.db_path)) as db:
            leftovers = db.execute(
                "SELECT name FROM sqlite_master WHERE name = 'scores_rebuild'"
            ).fetchall()
        self.assertEqual(leftovers, [], "temporär tabell lämnades kvar")


class RateLimiterTest(unittest.TestCase):
    def test_blocks_after_limit_per_ip(self):
        limiter = RateLimiter(limit=3, window=3600)
        self.assertEqual([limiter.check("1.2.3.4") for _ in range(4)],
                         [True, True, True, False])

    def test_other_ips_are_unaffected(self):
        limiter = RateLimiter(limit=1, window=3600)
        self.assertTrue(limiter.check("1.2.3.4"))
        self.assertFalse(limiter.check("1.2.3.4"))
        self.assertTrue(limiter.check("5.6.7.8"))

    def test_window_expiry_frees_the_quota(self):
        limiter = RateLimiter(limit=1, window=0.0)
        self.assertTrue(limiter.check("1.2.3.4"))
        self.assertTrue(limiter.check("1.2.3.4"))

    def test_check_with_retry_reports_positive_retry_after(self):
        limiter = RateLimiter(limit=1, window=120.0)
        self.assertEqual(limiter.check_with_retry("1.2.3.4"), (True, 0))
        allowed, retry_after = limiter.check_with_retry("1.2.3.4")
        self.assertFalse(allowed)
        self.assertGreaterEqual(retry_after, 1)
        self.assertLessEqual(retry_after, 120)

    def test_memory_is_bounded_by_max_keys(self):
        limiter = RateLimiter(limit=2, window=3600, max_keys=3)
        for i in range(10):
            self.assertTrue(limiter.check(f"10.0.0.{i}"))
        self.assertLessEqual(len(limiter.hits), 3)


class ClientIpTest(unittest.TestCase):
    def test_uses_a_valid_forwarded_address(self):
        self.assertEqual(resolve_client_ip("203.0.113.7", "172.18.0.5"), "203.0.113.7")

    def test_invalid_forwarded_address_falls_back_to_peer(self):
        for bad in ("", "inte-en-ip", "1.2.3.4, 5.6.7.8", "999.999.999.999"):
            with self.subTest(value=bad):
                self.assertEqual(resolve_client_ip(bad, "172.18.0.5"), "172.18.0.5")

    def test_ipv6_is_normalised(self):
        self.assertEqual(resolve_client_ip("2001:0db8::1", "172.18.0.5"), "2001:db8::1")

    def test_optional_player_header_is_validated(self):
        player = str(uuid.uuid4())
        self.assertEqual(requested_player_id({"X-Player-Id": player}), player)
        self.assertEqual(requested_player_id({"X-Player-Id": f" {player.upper()} "}), player)
        self.assertIsNone(requested_player_id({"X-Player-Id": "inte-ett-uuid"}))
        self.assertIsNone(requested_player_id({}))


class HealthTest(unittest.TestCase):
    def test_database_health_checks_the_real_database(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "chartle.db"
            self.assertFalse(database_healthy(path))
            init_db(path)
            self.assertTrue(database_healthy(path))

    def test_cached_health_avoids_repeated_write_locks(self):
        clear_health_cache()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "chartle.db"
            init_db(path)
            calls = []
            real = app.database_healthy

            def counting(p=None):
                calls.append(p)
                return real(p)

            with mock.patch("server.app.database_healthy", side_effect=counting):
                self.assertTrue(cached_database_healthy(path, ttl=10.0))
                self.assertTrue(cached_database_healthy(path, ttl=10.0))
            self.assertEqual(len(calls), 1)
        clear_health_cache()


class ApiHttpTest(unittest.TestCase):
    """End-to-end HTTP-tester mot ChartleHandler med isolerad tempdatabas."""

    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tempdir.name) / "chartle.db"
        init_db(self.db_path)
        self.db_patch = mock.patch("server.app.DB_PATH", self.db_path)
        self.limiter_patch = mock.patch(
            "server.app.post_limiter", RateLimiter(limit=3, window=3600)
        )
        self.db_patch.start()
        self.limiter_patch.start()
        try:
            self.server = BoundedThreadingHTTPServer(("127.0.0.1", 0), ChartleHandler, max_workers=4)
        except PermissionError:
            self.db_patch.stop()
            self.limiter_patch.stop()
            self.tempdir.cleanup()
            self.skipTest("miljön tillåter inte lokala sockets")
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.limiter_patch.stop()
        self.db_patch.stop()
        clear_health_cache()
        self.tempdir.cleanup()

    def request_full(self, method, path, body=None, headers=None):
        data = body if isinstance(body, bytes) else (
            json.dumps(body).encode("utf-8") if body is not None else None
        )
        req_headers = dict(headers or {})
        if data is not None and "Content-Type" not in req_headers:
            req_headers["Content-Type"] = "application/json"
        req = Request(self.base + path, data=data, headers=req_headers, method=method)
        try:
            with urlopen(req, timeout=3) as resp:
                raw = resp.read()
                return resp.status, (json.loads(raw) if raw else None), dict(resp.headers.items())
        except HTTPError as err:
            raw = err.read()
            resp_headers = dict(err.headers.items())
            err.close()
            return err.code, (json.loads(raw) if raw else None), resp_headers

    def request(self, method, path, body=None, headers=None):
        status, body, _ = self.request_full(method, path, body, headers)
        return status, body

    def test_health_get_head_and_failure(self):
        status, body = self.request("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(body, {"status": "ok"})

        status, body = self.request("HEAD", "/api/health")
        self.assertEqual(status, 200)
        self.assertIsNone(body)

        with mock.patch("server.app.database_healthy", return_value=False):
            status, body = self.request("GET", "/api/health")
        self.assertEqual(status, 503)
        self.assertEqual(body, {"status": "unhealthy"})

    def test_post_score_lifecycle_validation_and_rate_limit(self):
        today = current_puzzle_no()
        alice = str(uuid.uuid4())
        bob = str(uuid.uuid4())
        carol = str(uuid.uuid4())

        # 201 Created
        status, body = self.request(
            "POST", "/api/scores",
            {"day": today, "player_id": alice, "name": "Alice", "day_r": 2.35},
            {"X-Real-IP": "198.51.100.1"},
        )
        self.assertEqual(status, 201)
        self.assertEqual(body, {"status": "created"})

        # 409 Conflict på samma spelare och dag
        status, _ = self.request(
            "POST", "/api/scores",
            {"day": today, "player_id": alice, "name": "Alice", "day_r": 5.0},
            {"X-Real-IP": "198.51.100.1"},
        )
        self.assertEqual(status, 409)

        # 400 på ogiltig JSON, NaN, osynligt namn och framtida dag
        status, body = self.request(
            "POST", "/api/scores", b'{"day": NaN}', {"X-Real-IP": "198.51.100.2"}
        )
        self.assertEqual(status, 400)
        self.assertIn("error", body)

        status, body = self.request(
            "POST", "/api/scores",
            {"day": today, "player_id": bob, "name": "\u200b", "day_r": 1.0},
            {"X-Real-IP": "198.51.100.2"},
        )
        self.assertEqual(status, 400)
        self.assertIn("Namnet", body["error"])

        status, _ = self.request(
            "POST", "/api/scores",
            {"day": today + 2, "player_id": bob, "name": "Bob", "day_r": 1.0},
            {"X-Real-IP": "198.51.100.2"},
        )
        self.assertEqual(status, 400)

        # 429 efter 3 försök från samma X-Real-IP, inkl. Retry-After-header
        status, _, resp_headers = self.request_full(
            "POST", "/api/scores",
            {"day": today, "player_id": bob, "name": "Bob", "day_r": 1.0},
            {"X-Real-IP": "198.51.100.2"},
        )
        self.assertEqual(status, 429)
        self.assertGreaterEqual(int(resp_headers.get("Retry-After", "0")), 1)

        status, _ = self.request(
            "POST", "/api/scores",
            {"day": today, "player_id": bob, "name": "Bob", "day_r": 4.5},
            {"X-Real-IP": "198.51.100.3"},
        )
        self.assertEqual(status, 201)
        status, _ = self.request(
            "POST", "/api/scores",
            {"day": today, "player_id": carol, "name": "Carol", "day_r": 0.5},
            {"X-Real-IP": "198.51.100.4"},
        )
        self.assertEqual(status, 201)

        # GET /api/leaderboard/today med with_rank=1 + X-Player-Id utanför topp 2
        status, ranked = self.request(
            "GET",
            f"/api/leaderboard/today?day={today}&limit=2&with_rank=1",
            headers={"X-Player-Id": carol},
        )
        self.assertEqual(status, 200)
        self.assertEqual(ranked["total_players"], 3)
        self.assertEqual([r["name"] for r in ranked["rows"]], ["Bob", "Alice"])
        self.assertEqual(ranked["me"]["rank"], 3)
        self.assertEqual(ranked["me"]["name"], "Carol")
        self.assertTrue(ranked["me"]["me"])
        self.assertEqual(ranked["summary"]["count"], 3)
        self.assertEqual(ranked["summary"]["me_percentile"], 100)
        self.assertIsNone(ranked["round_consensus"])

        # Bakåtkompatibel lista utan with_rank
        status, plain = self.request(
            "GET",
            f"/api/leaderboard/today?day={today}&limit=2",
            headers={"X-Player-Id": alice},
        )
        self.assertEqual(status, 200)
        self.assertIsInstance(plain, list)
        self.assertEqual([r["name"] for r in plain], ["Bob", "Alice"])
        self.assertTrue(plain[1]["me"])

        # GET /api/leaderboard/streak (med och utan with_rank)
        status, streak_ranked = self.request(
            "GET",
            "/api/leaderboard/streak?limit=2&with_rank=1",
            headers={"X-Player-Id": carol},
        )
        self.assertEqual(status, 200)
        self.assertEqual(streak_ranked["total_players"], 3)
        self.assertEqual(streak_ranked["rows"][0]["name"], "Bob")
        self.assertEqual(streak_ranked["me"]["name"], "Carol")
        self.assertEqual(streak_ranked["me"]["streak"], 1)

        status, streak_plain = self.request("GET", "/api/leaderboard/streak?limit=2")
        self.assertEqual(status, 200)
        self.assertIsInstance(streak_plain, list)
        self.assertEqual(len(streak_plain), 2)

        # Ogiltiga picks avvisas med 400 utan att spara raden
        dave = str(uuid.uuid4())
        status, err = self.request(
            "POST", "/api/scores",
            {"day": today, "player_id": dave, "name": "Dave", "day_r": 1.0, "picks": ["BAD"]},
            {"X-Real-IP": "198.51.100.5"},
        )
        self.assertEqual(status, 400)
        self.assertIn("rundval", err["error"])

        # Giltiga picks från 3 spelare ger round_consensus via HTTP
        for idx, (name, picks) in enumerate((
            ("P1", ["L5", "S2", "P", "L8", "L5"]),
            ("P2", ["L2", "S5", "P", "L5", "S2"]),
            ("P3", ["S5", "S8", "L5", "P", "L2"]),
        )):
            status, _ = self.request(
                "POST", "/api/scores",
                {
                    "day": today,
                    "player_id": str(uuid.uuid4()),
                    "name": name,
                    "day_r": 1.0 + idx,
                    "picks": picks,
                },
                {"X-Real-IP": f"198.51.100.{20 + idx}"},
            )
            self.assertEqual(status, 201)

        status, with_consensus = self.request(
            "GET", f"/api/leaderboard/today?day={today}&limit=10&with_rank=1"
        )
        self.assertEqual(status, 200)
        self.assertEqual(len(with_consensus["round_consensus"]), 5)
        self.assertEqual(with_consensus["round_consensus"][0]["total"], 3)
        self.assertEqual(with_consensus["round_consensus"][0]["long_pct"], 67)
        self.assertEqual(with_consensus["round_consensus"][1]["short_pct"], 100)

        # 400, 404 och 405 på ogiltiga anrop (inkl. OPTIONS + Allow-header)
        status, _ = self.request("GET", "/api/leaderboard/today?day=abc")
        self.assertEqual(status, 400)
        status, _ = self.request("POST", "/api/okand", {"x": 1})
        self.assertEqual(status, 404)
        status, _, resp_headers = self.request_full("DELETE", "/api/scores")
        self.assertEqual(status, 405)
        self.assertIn("POST", resp_headers.get("Allow", ""))
        status, body, resp_headers = self.request_full("OPTIONS", "/api/scores")
        self.assertEqual(status, 405)
        self.assertIn("error", body)
        self.assertIn("GET", resp_headers.get("Allow", ""))

    def test_overload_rejects_excess_connections_with_503(self):
        # Fyll alla väntande platser i serverns semafor och verifiera direkt 503.
        acquired = 0
        while self.server._pending.acquire(blocking=False):
            acquired += 1
        try:
            with socket.create_connection(("127.0.0.1", self.server.server_port), timeout=2) as sock:
                sock.sendall(b"GET /api/health HTTP/1.1\r\nHost: localhost\r\n\r\n")
                raw = sock.recv(4096)
            self.assertIn(b"503 Service Unavailable", raw)
            self.assertIn(b"Retry-After: 5", raw)
            _, _, body_bytes = raw.partition(b"\r\n\r\n")
            self.assertIn("error", json.loads(body_bytes.decode("utf-8")))
        finally:
            for _ in range(acquired):
                self.server._pending.release()


if __name__ == "__main__":
    unittest.main()
