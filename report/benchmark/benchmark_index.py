"""Benchmark the Arizona state-and-date query with and without covid(state_fips, date).

Runs only on a COPY of database/covid.db; the source database is opened read-only.

Usage (from the project root):
    python report/benchmark/benchmark_index.py <scratch_copy_path> [--runs 21]
"""
import argparse
import hashlib
import json
import platform
import shutil
import sqlite3
import statistics
import time
from pathlib import Path

SOURCE_DB = Path("database/covid.db")
OUT_DIR = Path(__file__).parent / "results"

QUERY = """
SELECT county_fips, date, cases, deaths
FROM covid
WHERE state_fips = ? AND date BETWEEN ? AND ?
ORDER BY county_fips, date
"""
PARAMS = ("04", "2021-01-01", "2021-12-31")
INDEX_DDL = "CREATE INDEX idx_covid_state_date ON covid(state_fips, date)"


def query_plan(conn):
    rows = conn.execute("EXPLAIN QUERY PLAN " + QUERY, PARAMS).fetchall()
    return "\n".join(row[3] for row in rows)


def time_query(conn, runs):
    conn.execute(QUERY, PARAMS).fetchall()  # warm-up: page cache, statement cache
    times_ms = []
    for _ in range(runs):
        start = time.perf_counter()
        rows = conn.execute(QUERY, PARAMS).fetchall()
        times_ms.append((time.perf_counter() - start) * 1000)
    digest = hashlib.sha256(repr(rows).encode()).hexdigest()
    return times_ms, len(rows), digest


def measure(conn, runs, label):
    plan = query_plan(conn)
    (OUT_DIR / f"plan_{label}.txt").write_text(plan + "\n")
    times_ms, n_rows, digest = time_query(conn, runs)
    return {
        "plan": plan,
        "rows": n_rows,
        "sha256": digest,
        "median_ms": round(statistics.median(times_ms), 3),
        "min_ms": round(min(times_ms), 3),
        "max_ms": round(max(times_ms), 3),
        "runs_ms": [round(t, 3) for t in times_ms],
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("copy_path", type=Path)
    parser.add_argument("--runs", type=int, default=21)
    args = parser.parse_args()

    if args.copy_path.resolve() == SOURCE_DB.resolve():
        raise SystemExit("Refusing to benchmark the source database; pass a copy path")

    # Copy through the backup API so the source is only ever opened read-only
    src = sqlite3.connect(f"file:{SOURCE_DB}?mode=ro", uri=True)
    if args.copy_path.exists():
        args.copy_path.unlink()
    dst = sqlite3.connect(args.copy_path)
    src.backup(dst)
    src.close()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    before = measure(dst, args.runs, "before")

    start = time.perf_counter()
    dst.execute(INDEX_DDL)
    dst.commit()
    index_build_s = round(time.perf_counter() - start, 3)

    after = measure(dst, args.runs, "after")
    dst.close()

    result = {
        "query": " ".join(QUERY.split()),
        "params": PARAMS,
        "index": INDEX_DDL,
        "index_build_s": index_build_s,
        "runs": args.runs,
        "identical_rows": before["sha256"] == after["sha256"] and before["rows"] == after["rows"],
        "speedup_median": round(before["median_ms"] / after["median_ms"], 2),
        "sqlite_version": sqlite3.sqlite_version,
        "python": platform.python_version(),
        "machine": platform.platform(),
        "before": before,
        "after": after,
    }
    (OUT_DIR / "benchmark.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({k: v for k, v in result.items() if k not in ("before", "after")}, indent=2))
    for label in ("before", "after"):
        r = result[label]
        print(f"{label}: median {r['median_ms']} ms (min {r['min_ms']}, max {r['max_ms']}), rows {r['rows']}\n{r['plan']}")


if __name__ == "__main__":
    main()
