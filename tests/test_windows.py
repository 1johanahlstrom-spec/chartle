import base64
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from pipeline.build_puzzles import (
    DAY_MAX_SAME_LABEL,
    analyze_bank,
    has_unadjusted_split,
    schedule_days,
    score_candidate,
    valid_ohlcv,
)
from pipeline.puzzle_windows import published_windows, verify_export

ROOT = Path(__file__).resolve().parent.parent


def write_window(directory, name, ticker, start, end):
    directory.mkdir(exist_ok=True)
    meta = json.dumps(dict(ticker=ticker, start=start, end=end)).encode()
    (directory / name).write_text(json.dumps({"meta": base64.b64encode(meta).decode()}))


class WindowTest(unittest.TestCase):
    def test_new_windows_checked_against_every_published_bank_and_each_other(self):
        with tempfile.TemporaryDirectory() as temp:
            first, second, new = [Path(temp) / name for name in ("first", "second", "new")]
            write_window(first, "0.json", "ABC", "2020-01-01", "2020-03-31")
            write_window(first, "1.json", "ABC", "2020-02-01", "2020-04-30")
            write_window(second, "0.json", "ABC", "2021-01-01", "2021-03-31")
            history = published_windows([first, second])
            for start, end in [("2020-02-10", "2020-02-15"), ("2020-04-30", "2020-05-20"),
                               ("2020-05-01", "2021-02-01")]:
                with self.subTest(start=start):
                    write_window(new, "0.json", "abc", start, end)
                    with self.assertRaisesRegex(ValueError, "Överlapp för ABC"):
                        verify_export(new, history)
            write_window(new, "0.json", "ABC", "2020-05-01", "2020-05-20")
            write_window(new, "1.json", "XYZ", "2020-05-01", "2020-05-20")
            self.assertEqual(verify_export(new, history), 2)
            write_window(new, "2.json", "XYZ", "2020-05-20", "2020-05-21")
            with self.assertRaisesRegex(ValueError, "Överlapp för XYZ"):
                verify_export(new, history)

    def test_cli_rejects_copy_from_real_published_bank_and_accepts_unused_period(self):
        with tempfile.TemporaryDirectory() as temp:
            target = Path(temp)
            command = [sys.executable, str(ROOT / "pipeline/build_puzzles.py"), "--check", temp]
            shutil.copyfile(ROOT / "docs/puzzles/0.json", target / "0.json")
            failed = subprocess.run(command, capture_output=True, text=True)
            self.assertNotEqual(failed.returncode, 0)
            self.assertIn("Överlapp", failed.stderr)
            write_window(target, "0.json", "MU", "1940-01-01", "1940-04-01")
            self.assertIn("1 pussel", subprocess.check_output(command, text=True))

    def test_unreadable_history_stops_verification(self):
        with tempfile.TemporaryDirectory() as temp:
            target = Path(temp)
            with self.assertRaisesRegex(ValueError, "Inga pusselfiler"):
                published_windows([target])
            (target / "0.json").write_text('{"meta":"!!!"}')
            with self.assertRaisesRegex(ValueError, "0.json"):
                published_windows([target])

    def test_candidate_validation_blocks_splits_and_invalid_ohlcv(self):
        self.assertTrue(valid_ohlcv([100], [105], [98], [102], [10]))
        self.assertFalse(valid_ohlcv([100], [105], [98], [102], [-1]))
        self.assertFalse(valid_ohlcv([106], [105], [98], [102], [10]))
        self.assertFalse(valid_ohlcv([100], [105], [0], [102], [10]))

        self.assertFalse(has_unadjusted_split([100, 102, 99, 105]))
        self.assertTrue(has_unadjusted_split([100, 102, 51, 52]))     # 2:1-split
        self.assertTrue(has_unadjusted_split([100, 33.4, 34]))        # 3:1-split

    def test_candidate_scoring_is_forward_blind_with_no_dead_zone(self):
        normal_lbl, normal_q = score_candidate(0.20, 0.10, 0.8, 0.02)
        small_up_lbl, small_up_q = score_candidate(0.03, 0.10, 0.8, 0.02)
        small_dn_lbl, small_dn_q = score_candidate(-0.03, 0.10, 0.8, 0.02)
        squeeze_lbl, squeeze_q = score_candidate(2.50, 0.10, 0.8, 0.02)
        short_lbl, short_q = score_candidate(-0.20, 0.10, 0.8, 0.02)
        neutral_lbl, neutral_q = score_candidate(0.01, 0.10, 0.8, 0.02)
        self.assertEqual(normal_lbl, "long")
        self.assertEqual(small_up_lbl, "long")
        self.assertEqual(small_dn_lbl, "short")
        self.assertEqual(squeeze_lbl, "long")
        self.assertEqual(short_lbl, "short")
        self.assertEqual(neutral_lbl, "neutral")
        # Samma synliga chart ska ge exakt samma kvalitetspoäng oavsett utfall.
        for q in (small_up_q, small_dn_q, squeeze_q, short_q, neutral_q):
            self.assertAlmostEqual(normal_q, q)
        # Upp- och nedtrender med samma magnitud ska poängsättas symmetriskt.
        _, up_q = score_candidate(0.10, 0.20, 0.8, 0.02)
        _, down_q = score_candidate(0.10, -0.20, 0.2, 0.02)
        self.assertAlmostEqual(up_q, down_q)

    def test_schedule_days_avoids_duplicate_tickers_adjacent_repeats_and_homogeneous_days(self):
        tickers = [f"T{i:02d}" for i in range(40)]
        labels = ["long"] * 170 + ["short"] * 150 + ["neutral"] * 180  # 500 = 100 dagar
        chosen = [
            {"ticker": tickers[i % len(tickers)], "label": labels[i], "i": i}
            for i in range(len(labels))
        ]
        ordered = schedule_days(chosen, rounds_per_day=5, seed=42)
        self.assertEqual(len(ordered), len(chosen))
        self.assertEqual(ordered, schedule_days(chosen, rounds_per_day=5, seed=42))
        prev_tickers = set()
        adjacent_overlaps = 0
        for day_start in range(0, len(ordered), 5):
            day = ordered[day_start:day_start + 5]
            day_tickers = {c["ticker"] for c in day}
            self.assertEqual(len(day_tickers), 5)
            if prev_tickers & day_tickers:
                adjacent_overlaps += 1
            prev_tickers = day_tickers
            counts = {}
            for c in day:
                counts[c["label"]] = counts.get(c["label"], 0) + 1
            self.assertLessEqual(max(counts.values()), DAY_MAX_SAME_LABEL)
        self.assertEqual(adjacent_overlaps, 0)

    def test_stats_cli_reports_ev_and_bias_diagnostics(self):
        puzzle_dir = ROOT / "docs" / "puzzles"
        if not puzzle_dir.is_dir():
            self.skipTest("docs/puzzles saknas")
        stats = analyze_bank(puzzle_dir)
        self.assertEqual(stats["count"], 1825)
        self.assertEqual(stats["days"], 365)
        self.assertIn("long_5", stats["blind_ev"])
        self.assertIn("neutral", stats["tells"])
        out = subprocess.check_output(
            [sys.executable, str(ROOT / "pipeline/build_puzzles.py"), "--stats", str(puzzle_dir)],
            text=True,
        )
        self.assertIn("Blinda strategier", out)
        self.assertIn("bias-kontroll", out)
