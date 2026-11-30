-- Analysis 1: each focus county's peak week (highest weekly net reported cases per 100,000).
-- Same weekly definition as a1_weekly.sql.
WITH focus(county_fips) AS (VALUES ('005'), ('013'), ('019')),
pop AS (SELECT county_fips, population FROM county_demographic WHERE state_fips = '04' AND date = '2020-04-01'),
weekly AS (
  SELECT c.county_name, e.county_fips, p.population, e.date AS week_end,
         e.cases - s.cases AS net_cases,
         (e.cases - s.cases) * 100000.0 / p.population AS rate_per_100k
  FROM covid e
  JOIN covid s    ON s.state_fips = e.state_fips AND s.county_fips = e.county_fips
                 AND s.date = date(e.date, '-7 days')
  JOIN pop p      ON p.county_fips = e.county_fips
  JOIN counties c ON c.state_fips = e.state_fips AND c.county_fips = e.county_fips
  WHERE e.state_fips = '04' AND e.county_fips IN (SELECT county_fips FROM focus)
    AND strftime('%w', e.date) = '0'),
ranked AS (
  SELECT weekly.*,
         ROW_NUMBER() OVER (PARTITION BY county_fips ORDER BY rate_per_100k DESC) AS rn,
         COUNT(*)     OVER (PARTITION BY county_fips) AS n_weeks,
         SUM(net_cases < 0) OVER (PARTITION BY county_fips) AS n_negative_weeks
  FROM weekly)
SELECT county_name, county_fips, population, date(week_end, '-6 days') AS week_first_day, week_end,
       net_cases, rate_per_100k, n_weeks, n_negative_weeks
FROM ranked WHERE rn = 1 ORDER BY county_fips;
