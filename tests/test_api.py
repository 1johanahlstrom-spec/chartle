import json
import sqlite3
import tempfile
import threading
import unittest
import uuid
from contextlib import closing
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import server.app as app
from server.app import (
    LEADERBOARD_WINDOW_DAYS,
    MAX_DAY_R,
    MIN_DAYS_FOR_AVERAGE,
    ChartleHandler,
    RateLimiter,
    average_leaderboard,
    cached_database_healthy,
    clear_health_cache,
    current_puzzle_no,
    database_healthy,
    init_db,
    insert_score,
    requested_player_id,
    resolve_client_ip,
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

    def test_invisible_and_bidi_name_characters_are_rejected(self):
        for bad_name in ("\u200b", "Ada\u202e", "Ada\x7f", "Ada\u200e"):
            with self.subTest(name=repr(bad_name)), self.assertRaises(ValueError):
                self.score(1, self.alice, bad_name, 1)

    def test_future_days_are_rejected(self):
        """Ingen ska kunna fylla listan för dagar som inte inträffat än."""
        future = current_puzzle_no() + 5
        with self.assertRaises(ValueError):
            self.score(future, self.alice, "Alice", 1)
        self.score(current_puzzle_no(), self.alice, "Alice", 1)
        with self.assertRaises(ValueError):
            self.score(current_puzzle_no() + 1, self.bob, "Bob", 1)

    def test_absurd_scores_are_rejected(self):
        for bad in (301, -301, 10 ** 400, float("inf"), float("nan")):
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
            self.score(old, self.alice, "Alice", 250)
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

        for offset in range(MIN_DAYS_FOR_AVERAGE):
            self.score(self.recent(offset), self.bob, "Bob", 1)
        self.assertEqual(
            [row["name"] for row in average_leaderboard(25, self.db_path)], ["Bob"]
        )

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

    def test_extreme_but_playable_scores_are_accepted(self):
        today = current_puzzle_no()
        self.score(today, self.alice, "Alice", 251.4)
        rows = today_leaderboard(today, 25, self.db_path)
        self.assertEqual(rows[0]["day_r"], 251.4)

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
        self.assertIn(f"BETWEEN {-MAX_DAY_R:g} AND {MAX_DAY_R:g}", schema)
        self.assertIn("scores_day_r_idx", indexes)
        self.assertIn("scores_player_idx", indexes)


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
        insert_score(
            {"day": 2, "player_id": str(uuid.uuid4()), "name": "Ny", "day_r": 251.4},
            self.db_path,
        )
        self.assertEqual(today_leaderboard(2, 25, self.db_path)[0]["day_r"], 251.4)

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
            self.server = ThreadingHTTPServer(("127.0.0.1", 0), ChartleHandler)
        except PermissionError:
            self.db_patch.stop()
            self.limiter_patch.stop()
            self.tempdir.cleanup()
            self.skipTest("miljön tillåter inte lokala sockets")
        self.server.daemon_threads = True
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

    def request(self, method, path, body=None, headers=None):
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
                return resp.status, (json.loads(raw) if raw else None)
        except HTTPError as err:
            raw = err.read()
            err.close()
            return err.code, (json.loads(raw) if raw else None)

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

        # 429 efter 3 försök från samma X-Real-IP, medan annan IP går igenom
        status, _ = self.request(
            "POST", "/api/scores",
            {"day": today, "player_id": bob, "name": "Bob", "day_r": 1.0},
            {"X-Real-IP": "198.51.100.2"},
        )
        self.assertEqual(status, 429)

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

        # 400 och 404 på ogiltiga GET/POST
        status, _ = self.request("GET", "/api/leaderboard/today?day=abc")
        self.assertEqual(status, 400)
        status, _ = self.request("POST", "/api/okand", {"x": 1})
        self.assertEqual(status, 404)


if __name__ == "__main__":
    unittest.main()
