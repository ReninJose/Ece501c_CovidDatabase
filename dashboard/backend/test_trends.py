"""Checks for /api/trends and /api/counties against a running API and the saved report results.

Standard library only (no pytest or httpx). Start the API, then from the project root:
    python -m unittest dashboard.backend.test_trends -v
Set TRENDS_API to test a server on another address (default http://127.0.0.1:8000).
"""
import csv
import json
import os
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from dashboard.backend.main import week_of

ROOT = Path(__file__).resolve().parents[2]
RESULTS = ROOT / "report" / "results"
API = os.environ.get("TRENDS_API", "http://127.0.0.1:8000").rstrip("/")
DEFAULTS = ["04019", "04013", "04005"]  # Pima, Maricopa, Coconino


def get(path, **params):
    """GET path?params (lists become repeated parameters). Returns (status, json body)."""
    q = urllib.parse.urlencode(params, doseq=True)
    try:
        with urllib.request.urlopen(f"{API}{path}{'?' + q if q else ''}", timeout=30) as res:
            return res.status, json.load(res)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


def trends(fips, **params):
    status, body = get("/api/trends", fips=fips, **params)
    assert status == 200, (status, body)
    return {s["fips"]: s for s in body["series"]}, body


def week(series, day):
    return next(w for w in series["weeks"] if w["week_end"] == day)


class ReportComparison(unittest.TestCase):
    """The three default series must reproduce report/sql/a1_weekly.sql and a1_peaks.sql."""

    @classmethod
    def setUpClass(cls):
        cls.series, cls.body = trends(DEFAULTS)
        with open(RESULTS / "a1_weekly.csv") as f:
            cls.weekly = list(csv.DictReader(f))
        with open(RESULTS / "a1_peaks.csv") as f:
            cls.peaks = {r["county_fips"]: r for r in csv.DictReader(f)}

    def test_default_range_is_full_data_range(self):
        self.assertEqual([self.body["meta"]["start"], self.body["meta"]["end"]], ["2020-01-21", "2023-03-23"])
        self.assertEqual(list(self.series), DEFAULTS)  # request order kept

    def test_every_sunday_is_returned(self):
        for s in self.series.values():
            days = [w["week_end"] for w in s["weeks"]]
            self.assertEqual(days[0], "2020-01-26")
            self.assertEqual(days[-1], "2023-03-19")
            self.assertEqual(len(days), 165)

    def test_weekly_values_match_report(self):
        for fips, s in self.series.items():
            expected = {r["week_end"]: r for r in self.weekly if "04" + r["county_fips"] == fips}
            got = {w["week_end"]: w for w in s["weeks"] if w["rate_per_100k"] is not None}
            self.assertEqual(sorted(got), sorted(expected), fips)
            for day, r in expected.items():
                self.assertEqual(got[day]["net_cases"], int(r["net_cases"]), (fips, day))
                self.assertAlmostEqual(got[day]["rate_per_100k"], float(r["rate_per_100k"]), delta=1e-9, msg=(fips, day))
            print(f"\n  {fips} {s['name']}: {len(got)} computable weeks match a1_weekly.csv", end="")

    def test_peaks_match_report(self):
        for fips, s in self.series.items():
            r = self.peaks[fips[2:]]
            peak = max((w for w in s["weeks"] if w["rate_per_100k"] is not None), key=lambda w: w["rate_per_100k"])
            self.assertEqual(peak["week_end"], r["week_end"], fips)
            self.assertTrue(peak["week_end"].startswith("2022-01"), fips)
            self.assertEqual(peak["net_cases"], int(r["net_cases"]))
            self.assertAlmostEqual(peak["rate_per_100k"], float(r["rate_per_100k"]), delta=1e-9)
            self.assertEqual(s["population"], int(r["population"]))
            computable = [w for w in s["weeks"] if w["rate_per_100k"] is not None]
            self.assertEqual(len(computable), int(r["n_weeks"]))
            self.assertEqual(sum(w["net_cases"] < 0 for w in computable), int(r["n_negative_weeks"]))
            print(f"\n  {fips} peak {peak['week_end']}: {peak['rate_per_100k']:.3f} per 100k", end="")


class WeekDefinition(unittest.TestCase):
    def test_start_observation_may_precede_start(self):
        full, _ = trends(["04019"])
        cut, _ = trends(["04019"], start="2022-01-23", end="2022-01-23")
        self.assertEqual(cut["04019"]["weeks"], [week(full["04019"], "2022-01-23")])

    def test_range_starting_midweek_uses_next_sunday(self):
        s, _ = trends(["04019"], start="2022-01-18", end="2022-01-31")
        self.assertEqual([w["week_end"] for w in s["04019"]["weeks"]], ["2022-01-23", "2022-01-30"])

    def test_negative_revisions_are_preserved(self):
        s, _ = trends(["04005", "04019"])
        for fips, day, net in [("04005", "2021-05-23", -12), ("04005", "2021-05-30", -8),
                               ("04019", "2021-06-06", -24), ("04019", "2022-05-01", -5)]:
            w = week(s[fips], day)
            self.assertEqual((w["status"], w["net_cases"]), ("reported", net), (fips, day))
            self.assertLess(w["rate_per_100k"], 0)

    def test_reported_zero_is_zero_not_null(self):
        s, _ = trends(["04013"], start="2020-02-01", end="2020-02-29")
        for w in s["04013"]["weeks"]:  # Maricopa: one case through February 2020
            self.assertEqual((w["status"], w["net_cases"], w["rate_per_100k"]), ("reported", 0, 0.0), w["week_end"])

    def test_missing_rows_are_null_gaps(self):
        # Clark County, ID: first row 2020-07-19, then no rows 2020-07-22 to 2020-07-27. So 07-19 has no
        # start row (first report), 07-26 no end row, 08-02 no start row; 08-09 and 08-16 are computable.
        # (Only 8 counties in the database have missing days after their first report, all in mid-2020,
        # and none has a missing week between two computable weeks; the chart's line break is checked
        # in the browser with an injected response, see dashboard/README.md.)
        s, _ = trends(["16033"], start="2020-07-19", end="2020-08-16")
        statuses = [(w["week_end"], w["status"], w["net_cases"]) for w in s["16033"]["weeks"]]
        self.assertEqual(statuses, [("2020-07-19", "no_start_row", None), ("2020-07-26", "no_end_row", None),
                                    ("2020-08-02", "no_start_row", None), ("2020-08-09", "reported", 6),
                                    ("2020-08-16", "reported", 6)])
        for w in s["16033"]["weeks"]:
            self.assertEqual(w["rate_per_100k"] is None, w["status"] != "reported")

    def test_weeks_before_first_report_are_null(self):
        s, _ = trends(["04019"], start="2020-01-21", end="2020-03-31")
        # Pima's first row is 2020-03-09: every Sunday before it has no end row, and the first Sunday
        # after it (2020-03-15) has no start row, because 2020-03-08 is before the first report.
        first = [(w["week_end"], w["status"]) for w in s["04019"]["weeks"][:8]]
        sundays = ["2020-01-26", "2020-02-02", "2020-02-09", "2020-02-16", "2020-02-23", "2020-03-01", "2020-03-08"]
        self.assertEqual(first, [(d, "no_end_row") for d in sundays] + [("2020-03-15", "no_start_row")])

    def test_county_without_any_data_is_all_null(self):
        s, _ = trends(["36061"])  # New York County: NYT reports NYC as one series
        self.assertTrue(s["36061"]["weeks"])
        self.assertTrue(all(w["rate_per_100k"] is None and w["status"] == "no_end_row" for w in s["36061"]["weeks"]))

    def test_null_cases_and_missing_population(self):
        # No such rows exist in the database, so check the status logic directly.
        base = {"week_end": "2021-01-03", "has_end": 1, "has_start": 1, "end_cases": 10, "start_cases": 4, "population": 1000}
        self.assertEqual(week_of({**base, "end_cases": None})["status"], "null_cases")
        self.assertEqual(week_of({**base, "start_cases": None})["status"], "null_cases")
        w = week_of({**base, "population": None})
        self.assertEqual((w["status"], w["net_cases"], w["rate_per_100k"]), ("no_population", 6, None))
        self.assertEqual(week_of({**base, "population": 0})["status"], "no_population")
        self.assertEqual(week_of(base)["rate_per_100k"], 600.0)

    def test_range_without_sunday_is_empty(self):
        s, _ = trends(["04019"], start="2021-06-07", end="2021-06-12")  # Monday to Saturday
        self.assertEqual(s["04019"]["weeks"], [])
        self.assertEqual(s["04019"]["population"], 1043435)

    def test_duplicates_dropped_and_order_kept(self):
        s, _ = trends(["04005", "04019", "04005"], start="2022-01-01", end="2022-01-31")
        self.assertEqual(list(s), ["04005", "04019"])


class Validation(unittest.TestCase):
    def assert422(self, params, fragment=""):
        status, body = get("/api/trends", **params)
        self.assertEqual(status, 422, (params, body))
        if fragment:
            self.assertIn(fragment, json.dumps(body["detail"]), params)

    def test_invalid_fips(self):
        for bad in ["4019", "04-19", "040190", "abcde", " 4019", "04019 "]:
            self.assert422({"fips": bad}, "five digits")
        self.assert422({"fips": "99999"}, "Unknown county")
        self.assert422({"fips": "72001"}, "Unknown county")  # Puerto Rico: outside the 50 states + DC
        self.assert422({}, "fips")  # required

    def test_too_many_counties(self):
        nine = ["04001", "04003", "04005", "04007", "04009", "04011", "04012", "04013", "04015"]
        self.assert422({"fips": nine}, "between 1 and 8")
        self.assertEqual(get("/api/trends", fips=nine[:8])[0], 200)

    def test_invalid_dates(self):
        self.assert422({"fips": "04019", "start": "2021-02-30"}, "not a calendar date")
        self.assert422({"fips": "04019", "start": "2021/02/01"})
        self.assert422({"fips": "04019", "end": "21-02-01"})
        self.assert422({"fips": "04019", "start": "2022-02-01", "end": "2022-01-01"}, "on or before")
        self.assert422({"fips": "04019", "start": "2019-12-31"}, "between")
        self.assert422({"fips": "04019", "end": "2023-03-24"}, "between")

    def test_injection_is_rejected(self):
        self.assert422({"fips": "04019'); DROP TABLE covid;--"}, "five digits")
        self.assert422({"fips": "04019", "start": "2020-01-21' OR '1'='1"})


class Counties(unittest.TestCase):
    def test_county_list(self):
        status, body = get("/api/counties")
        self.assertEqual(status, 200)
        self.assertEqual(len(body), 3144)
        self.assertTrue(all(isinstance(c["fips"], str) and len(c["fips"]) == 5 and c["fips"].isdigit() for c in body))
        by = {c["fips"]: c for c in body}
        self.assertEqual((by["01001"]["name"], by["01001"]["state"]), ("Autauga County", "AL"))  # leading zero kept
        self.assertEqual(by["04019"]["population"], 1043435)
        self.assertNotIn("72001", by)


if __name__ == "__main__":
    unittest.main(verbosity=2)
