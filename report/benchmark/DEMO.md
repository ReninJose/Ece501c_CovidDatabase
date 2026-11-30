# SQL demo: Arizona 2021 index benchmark

This demo shows how adding an index on `covid(state_fips, date)` changes one query. Before the index, the observed plan is a scan of the existing county-first primary-key index (`county_fips`, `state_fips`, `date`). After the index, SQLite searches directly by state and date.

The demo runs on a **temporary copy** of the database. `database/covid.db` is only opened read-only to make the copy, and is never changed. The index exists only in the benchmark and this demo; it is not part of `database/DDL.sql`.

## Commands

Paste this block, as one unit, into bash or zsh from the project root:

```bash
(
  DEMO_DIR="$(mktemp -d "${TMPDIR:-/tmp}/covid_demo.XXXXXX")" || exit 1
  trap 'rm -rf "$DEMO_DIR"' EXIT
  trap 'exit 130' INT TERM HUP
  sqlite3 -readonly "file:database/covid.db?mode=ro" ".backup '$DEMO_DIR/covid.db'" &&
  sqlite3 "$DEMO_DIR/covid.db" < report/benchmark/demo.sql
)
```

How it works:
- `mktemp -d` creates a new directory with a unique name, so runs never collide or reuse an old copy.
- `.backup` copies the database into it (212 MB, about 1 s). The source is opened read-only.
- `demo.sql` runs on the copy and takes about 5 s.
- The parentheses run everything in a subshell. Its `EXIT` trap deletes the directory when the block ends: after a normal finish, after an error, or after Ctrl-C (the `INT TERM HUP` trap exits so that the `EXIT` trap runs).

If you run `demo.sql` on `database/covid.db` by mistake, it stops at step 0 with `Runtime error ... malformed JSON` and changes nothing.

## What the demo shows

| Step | Shows |
|---|---|
| 1 | The only index on `covid` is the primary key, `sqlite_autoindex_covid_1` |
| 2 | Query plan before the new index |
| 3 | Row count, case sum and death sum for the query, then a timed run |
| 4 | `CREATE INDEX idx_covid_state_date ON covid(state_fips, date)`, timed |
| 5 | Query plan after the new index |
| 6 | The same summary as step 3, then a timed run |
| 7 | Storage used by the table and both indexes |

### Query

```sql
SELECT county_fips, date, cases, deaths FROM covid
WHERE state_fips = '04' AND date BETWEEN '2021-01-01' AND '2021-12-31'
ORDER BY county_fips, date;
```

Steps 3 and 6 wrap this query as `SELECT COUNT(*), SUM(cases), SUM(deaths) FROM (...)`, so the terminal shows one row instead of 5,475. The wrapped query uses the same plan.

### Query plans (`EXPLAIN QUERY PLAN`)

Before the index:
```
SCAN covid USING INDEX sqlite_autoindex_covid_1
USE TEMP B-TREE FOR LAST TERM OF ORDER BY
```
SQLite reads every entry of the primary-key index and keeps only the Arizona 2021 rows.

After the index:
```
SEARCH covid USING INDEX idx_covid_state_date (state_fips=? AND date>? AND date<?)
USE TEMP B-TREE FOR ORDER BY
```
SQLite goes straight to the Arizona entries for 2021. The final sort is still done in a temporary B-tree, because the new index is ordered by date, not by county.

### Reported results

These are the numbers in the report. They come from `benchmark_index.py`: one warm-up run, then 21 timed runs, on a copy of the database.

| | Before | After |
|---|---|---|
| Median runtime | **230.0 ms** (230.027) | **5.67 ms** (5.672) |
| Min to max | 219.6 – 996.4 ms | 5.37 – 6.07 ms |
| Rows returned | 5,475 | 5,475 (identical SHA-256) |

- **Speedup:** about 40.6× at the median.
- **Index build time:** 2.15 s.
- **Index storage cost: 73.4 MB.** For comparison, the `covid` table is 101.8 MB and the primary-key index is 100.0 MB. MB here means 1,048,576 bytes, measured with the `dbstat` virtual table.

`demo.sql` times **one** warm run per side with the CLI's `.timer`, so its times vary from run to run and are not medians. Report the medians above.

## Fallback: saved output

If the live demo can't run, use these files from `report/benchmark/results/`:

- `benchmark.json`: full benchmark output, including all 21 timings per side.
- `plan_before.txt` and `plan_after.txt`: the two query plans.
- `demo_transcript.txt`: a recorded run of `demo.sql`. A condensed copy is below, without the step-0 guard and the column-divider lines.

**`benchmark.json`** (excerpt; the full file also lists the 21 individual timings per side)
```json
{
  "query": "SELECT county_fips, date, cases, deaths FROM covid WHERE state_fips = ? AND date BETWEEN ? AND ? ORDER BY county_fips, date",
  "params": ["04", "2021-01-01", "2021-12-31"],
  "index": "CREATE INDEX idx_covid_state_date ON covid(state_fips, date)",
  "index_build_s": 2.149,
  "runs": 21,
  "identical_rows": true,
  "speedup_median": 40.55,
  "sqlite_version": "3.51.0",
  "python": "3.13.13",
  "machine": "macOS-26.2-arm64-arm-64bit-Mach-O",
  "before": {"rows": 5475, "median_ms": 230.027, "min_ms": 219.602, "max_ms": 996.445,
             "sha256": "cac96ebc69dc31ef8920205df781acfc2f8c593b9e03c1d739f6e244ecd2935a"},
  "after":  {"rows": 5475, "median_ms": 5.672, "min_ms": 5.374, "max_ms": 6.066,
             "sha256": "cac96ebc69dc31ef8920205df781acfc2f8c593b9e03c1d739f6e244ecd2935a"}
}
```

**`demo_transcript.txt`** (condensed; recorded 2026-11-29, SQLite 3.51.0, Apple M1 Pro, one warm run per side)
```
== 1. Indexes on covid before the change
sqlite_autoindex_covid_1

== 2. Query plan BEFORE
|--SCAN covid USING INDEX sqlite_autoindex_covid_1
`--USE TEMP B-TREE FOR LAST TERM OF ORDER BY

== 3. Timing BEFORE (warm-up, then one timed run)
n_rows  sum_cases  sum_deaths
5475    350481319  6590799
Run Time: real 0.226 user 0.190195 sys 0.034371

== 4. Create the index (timed)
Run Time: real 2.354 user 1.868884 sys 0.329527

== 5. Query plan AFTER
|--SEARCH covid USING INDEX idx_covid_state_date (state_fips=? AND date>? AND date<?)
`--USE TEMP B-TREE FOR ORDER BY

== 6. Timing AFTER (warm-up, then one timed run; summary must match step 3)
n_rows  sum_cases  sum_deaths
5475    350481319  6590799
Run Time: real 0.003 user 0.002867 sys 0.000074

== 7. Storage (MB = 1,048,576 bytes) from the dbstat virtual table
covid                     101.8
idx_covid_state_date      73.4
sqlite_autoindex_covid_1  100.0
```

## Repeating the measured benchmark

To repeat the 21-run measurement, rather than the single-run demo:

```bash
(
  BENCH_DIR="$(mktemp -d "${TMPDIR:-/tmp}/covid_bench.XXXXXX")" || exit 1
  trap 'rm -rf "$BENCH_DIR"' EXIT
  trap 'exit 130' INT TERM HUP
  python report/benchmark/benchmark_index.py "$BENCH_DIR/covid.db" --runs 21
)
```

This overwrites `report/benchmark/results/benchmark.json` and the plan files with new timings. Copy them somewhere first if you want to keep the numbers in the report.
