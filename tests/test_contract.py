import datetime
import json
import re
import unittest
from pathlib import Path

from server.app import EPOCH_DATE


ROOT = Path(__file__).resolve().parent.parent


class CrossLanguageContractTest(unittest.TestCase):
    """Bevakar konstanter som måste hållas synkade mellan JS och Python."""

    def test_game_epoch_matches_server_epoch(self):
        source = (ROOT / "docs" / "game.js").read_text(encoding="utf-8")
        match = re.search(r"Date\.UTC\((\d+),\s*(\d+),\s*(\d+)\)", source)
        self.assertIsNotNone(match, "EPOCH_DAYS saknas i game.js")
        year, zero_based_month, day = map(int, match.groups())
        self.assertEqual(
            datetime.date(year, zero_based_month + 1, day),
            EPOCH_DATE,
        )

    def test_content_constants_match_puzzle_files(self):
        source = (ROOT / "docs" / "game.js").read_text(encoding="utf-8")
        code = "\n".join(line.split("//", 1)[0] for line in source.splitlines())
        rounds = int(re.search(r"const ROUNDS = (\d+)", code).group(1))
        series = re.findall(r'dir:\s*"([^"]+)",\s*count:\s*(\d+)', code)
        self.assertTrue(series, "PUZZLE_SERIES saknas i game.js")
        total = 0
        for dirname, count_str in series:
            count = int(count_str)
            files = list((ROOT / "docs" / dirname).glob("*.json"))
            self.assertEqual(count, len(files), dirname)
            total += count
        self.assertEqual(total % rounds, 0)

    def test_pwa_manifest_references_existing_assets(self):
        docs = ROOT / "docs"
        manifest = json.loads((docs / "manifest.webmanifest").read_text(encoding="utf-8"))
        self.assertEqual(manifest["display"], "standalone")
        self.assertTrue(manifest["icons"])
        any_srcs = set()
        maskable_srcs = set()
        for icon in manifest["icons"]:
            self.assertTrue((docs / icon["src"]).is_file())
            self.assertNotIn(" ", icon["purpose"], "separera any och maskable i manifestet")
            if icon["purpose"] == "any":
                any_srcs.add(icon["src"])
            elif icon["purpose"] == "maskable":
                maskable_srcs.add(icon["src"])
        self.assertTrue(maskable_srcs, "maskable-ikoner saknas i manifestet")
        self.assertTrue(any_srcs.isdisjoint(maskable_srcs), "maskable ska ha egna ikoner med marginal")

        html = (docs / "index.html").read_text(encoding="utf-8")
        self.assertIn('rel="manifest" href="manifest.webmanifest"', html)
        worker = (docs / "service-worker.js").read_text(encoding="utf-8")
        for src in maskable_srcs:
            self.assertIn(f'"{src}"', worker)

    def test_next_generation_disallows_overlapping_windows_and_uses_blind_selection(self):
        source = (ROOT / "pipeline" / "build_puzzles.py").read_text(encoding="utf-8")
        self.assertRegex(source, r"MIN_GAP\s*=\s*WINDOW")
        self.assertIn("MAX_PER_YEAR_TOTAL", source)
        self.assertIn("--stats", source)

    def test_frontend_assets_and_service_worker_share_a_version(self):
        """?v= i index.html, APP_SHELL och SHELL_CACHE måste bumpas tillsammans.

        Service workern kan annars installera en blandning av gammal och ny
        kod, och en glömd bump är osynlig tills något går sönder i produktion.
        """
        docs = ROOT / "docs"
        html = (docs / "index.html").read_text(encoding="utf-8")
        worker = (docs / "service-worker.js").read_text(encoding="utf-8")

        html_versions = set(re.findall(r"\?v=(\d+)", html))
        self.assertEqual(len(html_versions), 1, f"blandade versioner i index.html: {html_versions}")
        shell_versions = set(re.findall(r"\?v=(\d+)", worker))
        self.assertEqual(shell_versions, html_versions)
        cache_version = re.search(r'const SHELL_CACHE = "chartle-shell-v(\d+)"', worker)
        self.assertIsNotNone(cache_version)
        self.assertEqual({cache_version.group(1)}, html_versions)
        self.assertIn('const ASSET_CACHE = "chartle-assets-v', worker)
        self.assertIn("chart.js?v=", html)
        self.assertIn("chart.js?v=", worker)

    def test_puzzle_urls_are_versioned_everywhere(self):
        """En lagad pusselfil får aldrig serveras under en gammal cache-URL."""
        game = (ROOT / "docs" / "game.js").read_text(encoding="utf-8")
        app = (ROOT / "docs" / "app.js").read_text(encoding="utf-8")
        pwa = (ROOT / "docs" / "pwa.js").read_text(encoding="utf-8")
        self.assertRegex(game, r"const PUZZLE_VERSION = \d+;")
        self.assertRegex(game, r"function puzzleUrl\(raw")
        self.assertIn("puzzleUrl(fileIndexFor(round))", app)
        self.assertIn("ChartleGame.puzzleUrl", pwa)

    def test_caddy_forwarding_caching_and_strict_csp(self):
        """Funnel-adressen får inte kollapsa rate limitingen, och CSP saknar unsafe-inline."""
        caddy = (ROOT / "Caddyfile").read_text(encoding="utf-8")
        self.assertIn("trusted_proxies", caddy)
        self.assertIn("header_up X-Real-IP {client_ip}", caddy)
        self.assertIn("max_size 16KB", caddy)
        self.assertIn("*.html", caddy)
        self.assertIn("/puzzles-v*/*", caddy)
        csp_match = re.search(r'Content-Security-Policy\s+"([^"]+)"', caddy)
        self.assertIsNotNone(csp_match, "Content-Security-Policy saknas i Caddyfile")
        csp = csp_match.group(1)
        self.assertIn("style-src 'self'", csp)
        self.assertNotIn("'unsafe-inline'", csp)

    def test_compose_hardening(self):
        compose = (ROOT / "compose.yaml").read_text(encoding="utf-8")
        self.assertEqual(compose.count("read_only: true"), 2)
        self.assertEqual(compose.count("pids_limit: 128"), 2)
        self.assertEqual(compose.count("healthcheck:"), 2)
        self.assertIn("cap_drop:", compose)

    def test_repair_script_requires_a_puzzle_version_bump(self):
        repair = (ROOT / "pipeline" / "repair_splits.py").read_text(encoding="utf-8")
        self.assertIn("CHARTLE_ALLOW_INPLACE_REPAIR", repair)
        self.assertIn("PUZZLE_VERSION", repair)

    def test_service_worker_prefetches_daily_puzzles(self):
        worker = (ROOT / "docs" / "service-worker.js").read_text(encoding="utf-8")
        client = (ROOT / "docs" / "pwa.js").read_text(encoding="utf-8")
        self.assertIn("CACHE_PUZZLES", worker)
        self.assertIn("CACHE_PUZZLES", client)

    def test_accessibility_and_meta_are_present(self):
        docs = ROOT / "docs"
        html = (docs / "index.html").read_text(encoding="utf-8")
        self.assertIn("<main>", html)
        self.assertIn('aria-pressed="true"', html)
        self.assertIn('role="tablist"', html)
        self.assertIn('role="tabpanel"', html)
        self.assertIn('for="lb-name"', html)
        self.assertIn('<form id="lb-submit-row"', html)
        self.assertIn('id="help-panel"', html)
        self.assertIn('id="btn-log-scale"', html)
        self.assertIn('id="import-confirm"', html)
        self.assertRegex(html, r'property="og:url"\s+content="https://[^"]+"')
        self.assertRegex(html, r'property="og:image"\s+content="https://[^"]+/og-card\.png"')
        self.assertTrue((docs / "og-card.png").is_file())


if __name__ == "__main__":
    unittest.main()
