-- Arizona 2021 index benchmark: live demo for the sqlite3 command-line shell.
-- Run ONLY on a temporary copy of database/covid.db (see report/benchmark/DEMO.md):
--   sqlite3 "$DEMO_DB" < report/benchmark/demo.sql
-- Step 4 creates an index, so this script refuses to run on database/covid.db itself.
--
-- The timed statement wraps the exact benchmark query (same as benchmark_index.py) in a one-row summary
-- (rows, SUM(cases), SUM(deaths)) so the terminal is not flooded with 5,475 rows. The wrapper keeps the
-- same access path (checked with EXPLAIN QUERY PLAN), and identical summaries before and after show that
-- the index does not change the result. Each timing is one warm run (a warm-up run precedes it); the
-- report's medians (230.0 ms before, 5.67 ms after) come from 21 runs in benchmark_index.py.

.bail on
.headers on
.mode column

.print '== 0. Guard: stop here if this is the original database/covid.db'
SELECT CASE WHEN (SELECT file FROM pragma_database_list WHERE name = 'main') LIKE '%/database/covid.db'
            THEN json('refusing to modify database/covid.db: use a temporary copy')
            ELSE 'OK: working on a copy' END AS guard;

.print ''
.print '== 1. Indexes on covid before the change'
SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'covid';

.print ''
.print '== 2. Query plan BEFORE'
EXPLAIN QUERY PLAN
SELECT county_fips, date, cases, deaths FROM covid
WHERE state_fips = '04' AND date BETWEEN '2021-01-01' AND '2021-12-31'
ORDER BY county_fips, date;

.print ''
.print '== 3. Timing BEFORE (warm-up, then one timed run)'
SELECT COUNT(*) AS n_rows, SUM(cases) AS sum_cases, SUM(deaths) AS sum_deaths FROM (
  SELECT county_fips, date, cases, deaths FROM covid
  WHERE state_fips = '04' AND date BETWEEN '2021-01-01' AND '2021-12-31'
  ORDER BY county_fips, date);
.timer on
SELECT COUNT(*) AS n_rows, SUM(cases) AS sum_cases, SUM(deaths) AS sum_deaths FROM (
  SELECT county_fips, date, cases, deaths FROM covid
  WHERE state_fips = '04' AND date BETWEEN '2021-01-01' AND '2021-12-31'
  ORDER BY county_fips, date);
.timer off

.print ''
.print '== 4. Create the index (timed)'
.timer on
CREATE INDEX idx_covid_state_date ON covid(state_fips, date);
.timer off

.print ''
.print '== 5. Query plan AFTER'
EXPLAIN QUERY PLAN
SELECT county_fips, date, cases, deaths FROM covid
WHERE state_fips = '04' AND date BETWEEN '2021-01-01' AND '2021-12-31'
ORDER BY county_fips, date;

.print ''
.print '== 6. Timing AFTER (warm-up, then one timed run; summary must match step 3)'
SELECT COUNT(*) AS n_rows, SUM(cases) AS sum_cases, SUM(deaths) AS sum_deaths FROM (
  SELECT county_fips, date, cases, deaths FROM covid
  WHERE state_fips = '04' AND date BETWEEN '2021-01-01' AND '2021-12-31'
  ORDER BY county_fips, date);
.timer on
SELECT COUNT(*) AS n_rows, SUM(cases) AS sum_cases, SUM(deaths) AS sum_deaths FROM (
  SELECT county_fips, date, cases, deaths FROM covid
  WHERE state_fips = '04' AND date BETWEEN '2021-01-01' AND '2021-12-31'
  ORDER BY county_fips, date);
.timer off

.print ''
.print '== 7. Storage (MB = 1,048,576 bytes) from the dbstat virtual table'
SELECT name, ROUND(SUM(pgsize) / 1048576.0, 1) AS mb
FROM dbstat
WHERE name IN ('covid', 'sqlite_autoindex_covid_1', 'idx_covid_state_date')
GROUP BY name ORDER BY name;
