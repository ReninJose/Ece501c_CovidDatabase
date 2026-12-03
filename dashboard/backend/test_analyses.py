"""Checks for /api/waves and /api/density against a running API and the saved report results.

Standard library only (no pytest or httpx). Start the API, then from the project root:
    python -m unittest dashboard.backend.test_analyses -v
Set TRENDS_API to test a server on another address (default http://127.0.0.1:8000).
"""
import csv
import json
import unittest
from pathlib import Path

from dashboard.backend.test_trends import get

ROOT = Path(__file__).resolve().parents[2]
RESULTS = ROOT / "report" / "results"
SUMMARY = json.loads((RESULTS / "summary.json").read_text())

# The 20 county areas the report (main.tex, Section "Coverage") lists as having no covid rows.
EXCLUDED = {
    "09110", "09120", "09130", "09140", "09150", "09160", "09170", "09180", "09190",  # Connecticut
    "36005", "36047", "36061", "36081", "36085",                                       # New York City
    "02060", "02164", "02105", "02282", "02063", "02066",                              # Alaska
}


def read_csv(name):
    with open(RESULTS / name, newline="") as f:
        return list(csv.DictReader(f))


def body(path):
    status, data = get(path)
    assert status == 200, (status, data)
    return data


class WavesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = body("/api/waves")
        cls.cells = {(c["fips"][2:], w["wave"]): (c, w) for c in cls.data["counties"] for w in c["waves"]}

    def test_shape(self):
        self.assertEqual(len(self.data["windows"]), 4)
        self.assertEqual(len(self.data["counties"]), 15)
        for c in self.data["counties"]:
            self.assertTrue(c["fips"].startswith("04"))
            self.assertEqual([w["wave"] for w in c["waves"]], [1, 2, 3, 4])

    def test_windows_match_report(self):
        saved = read_csv("a2_windows.csv")
        self.assertEqual(len(saved), 4)
        for s, w in zip(saved, self.data["windows"]):
            for k in ("wave", "duration_days", "counties_eligible", "counties_denominator", "net_cases",
                      "counties_negative_net"):
                self.assertEqual(w[k], int(s[k]), (s["label"], k))
            for k in ("label", "t0", "t1"):
                self.assertEqual(w[k], s[k])
            for k in ("az_rate_per_100k", "az_avg_weekly_rate"):
                self.assertEqual(w[k], float(s[k]), (s["label"], k))
        self.assertEqual(self.data["windows"], SUMMARY["analysis2"]["windows"])

    def test_every_cell_matches_report(self):
        saved = read_csv("a2_county_ranks.csv")
        self.assertEqual(len(saved), 60)
        self.assertEqual(len(self.cells), 60)
        for s in saved:
            c, w = self.cells[(s["county_fips"], int(s["wave"]))]
            key = (s["county_name"], s["label"])
            self.assertEqual(c["name"], s["county_name"], key)
            self.assertEqual(c["population"], int(s["population"]), key)
            self.assertEqual(w["label"], s["label"], key)
            self.assertEqual(w["net_cases"], int(s["net_cases"]), key)
            self.assertEqual(w["rate_per_100k"], float(s["rate_per_100k"]), key)  # full window
            self.assertEqual(w["avg_weekly_rate"], float(s["avg_weekly_rate"]), key)
            self.assertEqual(w["rank"], int(s["rank"]), key)
            self.assertEqual(w["rank_change"], int(s["rank_change"]) if s["rank_change"] else None, key)

    def test_weekly_rate_is_full_window_rate_scaled_by_length(self):
        days = {w["wave"]: w["duration_days"] for w in self.data["windows"]}
        for c, w in self.cells.values():
            self.assertAlmostEqual(w["avg_weekly_rate"], w["rate_per_100k"] * 7 / days[w["wave"]], places=9)

    def test_ranks_are_within_each_wave(self):
        for wave in (1, 2, 3, 4):
            cells = [w for (_, n), (_, w) in self.cells.items() if n == wave]
            by_rate = sorted(cells, key=lambda w: -w["rate_per_100k"])
            self.assertEqual([w["rank"] for w in by_rate], list(range(1, 16)))
            # Same window length, so ranking by the weekly rate gives the same order.
            self.assertEqual(sorted(cells, key=lambda w: -w["avg_weekly_rate"]), by_rate)

    def test_rank1_matches_report(self):
        top = {self.data["windows"][n - 1]["label"]: c["name"].replace(" County", "")
               for (_, n), (c, w) in self.cells.items() if w["rank"] == 1}
        self.assertEqual(top, SUMMARY["analysis2"]["rank1"])


class DensityTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = body("/api/density")
        cls.points = {p["fips"]: p for p in cls.data["points"]}

    def test_coverage_matches_report(self):
        saved = read_csv("a3_coverage.csv")[0]
        self.assertEqual(self.data["coverage"], {"eligible": 3124, "denominator": 3144})
        self.assertEqual(self.data["coverage"]["eligible"], int(saved["eligible"]))
        self.assertEqual(self.data["coverage"]["denominator"], int(saved["denominator"]))
        self.assertEqual(len(self.data["points"]), 3124)
        self.assertEqual(len(self.points), 3124)

    def test_every_point_matches_report(self):
        saved = read_csv("a3_density.csv")
        self.assertEqual(len(saved), 3124)
        for s in saved:
            p = self.points[s["state_fips"] + s["county_fips"]]
            key = (s["state_name"], s["county_name"])
            self.assertEqual(p["name"], s["county_name"], key)
            self.assertEqual(p["state"], s["state_name"], key)
            self.assertEqual(p["population"], int(s["population"]), key)
            self.assertEqual(p["density"], float(s["population_density"]), key)
            self.assertEqual(p["net_cases"], int(s["net_cases"]), key)
            self.assertEqual(p["rate_per_100k"], float(s["rate_per_100k"]), key)
            self.assertEqual(p["arizona"], s["state_fips"] == "04", key)

    def test_arizona_matches_report(self):
        az = sorted((p for p in self.data["points"] if p["arizona"]), key=lambda p: p["name"])
        saved = SUMMARY["analysis3"]["arizona"]
        self.assertEqual(len(az), 15)
        self.assertEqual([(p["name"], p["density"], p["rate_per_100k"]) for p in az],
                         [(r["county_name"], r["population_density"], r["rate_per_100k"]) for r in saved])

    def test_excluded_are_the_reported_20(self):
        excluded = {c["fips"] for c in self.data["excluded"]}
        self.assertEqual(excluded, EXCLUDED)
        self.assertFalse(excluded & set(self.points))
        by_state = {}
        for c in self.data["excluded"]:
            by_state[c["fips"][:2]] = by_state.get(c["fips"][:2], 0) + 1
            self.assertTrue(c["reason"])
        self.assertEqual(by_state, {"02": 6, "09": 9, "36": 5})

    def test_spearman_matches_report(self):
        self.assertAlmostEqual(self.data["spearman_rho"], SUMMARY["analysis3"]["spearman_rho"], places=12)

    def test_quintiles_match_report(self):
        for q, s in zip(self.data["quintiles"], SUMMARY["analysis3"]["quintiles"]):
            self.assertEqual((q["q"], q["n"], q["density_min"], q["density_max"]),
                             (s["q"], s["n"], s["dens_min"], s["dens_max"]))
            self.assertAlmostEqual(q["median_rate"], s["median"], places=9)

    def test_period(self):
        self.assertEqual((self.data["meta"]["start"], self.data["meta"]["end"]), ("2020-12-31", "2021-12-26"))


if __name__ == "__main__":
    unittest.main()
