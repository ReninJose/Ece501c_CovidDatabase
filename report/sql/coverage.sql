-- Queries behind the counts and coverage numbers in report/main.tex.
-- Run read-only:  sqlite3 -readonly "file:database/covid.db?mode=ro" < report/sql/coverage.sql
.headers on

-- Table row counts (Table 1)
SELECT 'states' t, COUNT(*) n FROM states UNION ALL SELECT 'counties', COUNT(*) FROM counties
UNION ALL SELECT 'county_demographic', COUNT(*) FROM county_demographic UNION ALL SELECT 'covid', COUNT(*) FROM covid;

-- covid coverage by year (Table 1)
SELECT substr(date,1,4) yr, COUNT(*) n_rows, MIN(date) first_date, MAX(date) last_date,
       COUNT(DISTINCT date) n_dates, COUNT(DISTINCT state_fips||county_fips) n_counties
FROM covid GROUP BY yr;

-- Population snapshot dates
SELECT date, COUNT(*) n_rows, COUNT(DISTINCT state_fips) n_states FROM county_demographic GROUP BY date;

-- Integrity
PRAGMA quick_check;
PRAGMA foreign_key_check;

-- Missing deaths by jurisdiction
SELECT s.state_name, v.state_fips, COUNT(*) total_rows, SUM(v.deaths IS NULL) null_deaths
FROM covid v JOIN states s USING(state_fips) GROUP BY v.state_fips HAVING null_deaths > 0;

-- 50 states + DC: counties, counties with covid rows, jurisdictions
SELECT COUNT(*) n_counties,
       SUM(EXISTS(SELECT 1 FROM covid v WHERE v.state_fips=c.state_fips AND v.county_fips=c.county_fips)) with_covid,
       COUNT(DISTINCT state_fips) n_jurisdictions
FROM counties c WHERE state_fips <> '72';

-- Unmatched counties (no covid rows)
SELECT c.state_fips, c.county_fips, c.county_name FROM counties c
WHERE NOT EXISTS (SELECT 1 FROM covid v WHERE v.county_fips=c.county_fips AND v.state_fips=c.state_fips)
ORDER BY 1, 2;

-- Counties (excl. PR) with missing days inside their observed range (Table 2)
SELECT v.state_fips||v.county_fips fips, c.county_name, s.state_name, MIN(date) first_date, MAX(date) last_date,
       COUNT(*) n_obs, CAST(julianday(MAX(date))-julianday(MIN(date))+1 AS INT) span_days
FROM covid v JOIN counties c USING(state_fips,county_fips) JOIN states s USING(state_fips)
WHERE v.state_fips <> '72' GROUP BY 1 HAVING n_obs <> span_days;

-- Day-over-day decreases in cumulative totals (all jurisdictions)
WITH d AS (SELECT state_fips, county_fips, cases-LAG(cases) OVER w dc, deaths-LAG(deaths) OVER w dd
           FROM covid WINDOW w AS (PARTITION BY state_fips, county_fips ORDER BY date))
SELECT SUM(dc<0) case_decreases, SUM(dd<0) death_decreases,
       COUNT(DISTINCT CASE WHEN dc<0 OR dd<0 THEN state_fips||county_fips END) counties_affected FROM d;

-- Analysis 1 coverage: Coconino, Maricopa, Pima (exact 7-day pairs)
SELECT c.county_fips, c.county_name, d.population, MIN(v.date) first_date, MAX(v.date) last_date, COUNT(v.date) n_obs,
  (SELECT COUNT(*) FROM covid a JOIN covid b
     ON b.state_fips=a.state_fips AND b.county_fips=a.county_fips AND b.date=date(a.date,'+7 days')
   WHERE a.state_fips='04' AND a.county_fips=c.county_fips) n_7day_pairs
FROM counties c JOIN county_demographic d USING(county_fips,state_fips) LEFT JOIN covid v USING(county_fips,state_fips)
WHERE c.state_fips='04' AND c.county_fips IN ('005','013','019') GROUP BY c.county_fips;

-- Analysis 2 coverage: Arizona counties with covid rows and gapless series
SELECT COUNT(*) n_counties, SUM(has) with_covid, MAX(first_date) latest_first, MIN(last_date) earliest_last, SUM(complete) gapless
FROM (SELECT c.county_fips, COUNT(v.date) > 0 has, MIN(v.date) first_date, MAX(v.date) last_date,
             COUNT(v.date) = CAST(julianday(MAX(v.date))-julianday(MIN(v.date))+1 AS INT) complete
      FROM counties c LEFT JOIN covid v USING(county_fips,state_fips) WHERE c.state_fips='04' GROUP BY c.county_fips);
