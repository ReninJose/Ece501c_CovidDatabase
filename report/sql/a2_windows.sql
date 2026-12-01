-- Analysis 2: four selected Arizona wave windows (endpoints chosen from the observed Arizona weekly series).
-- Net cases in a window = C(t1) - C(t0). Duration = t1 - t0 days. Average weekly rate = rate * 7 / duration.
-- A county is eligible for a window if population > 0 and it has observations on exactly t0 and t1.
-- Denominator: all Arizona counties in `counties`. Arizona row = pooled over eligible counties.
WITH waves(wave, label, t0, t1) AS (VALUES
  (1, 'W1', '2020-05-24', '2020-09-13'),
  (2, 'W2', '2020-09-13', '2021-03-21'),
  (3, 'W3', '2021-06-06', '2021-12-26'),
  (4, 'W4', '2021-12-26', '2022-03-06')),
az AS (SELECT c.county_fips, d.population FROM counties c
       JOIN county_demographic d ON d.state_fips = c.state_fips AND d.county_fips = c.county_fips
       WHERE c.state_fips = '04' AND d.date = '2020-04-01' AND d.population > 0),
r AS (SELECT w.wave, w.label, w.t0, w.t1, az.county_fips, az.population, b.cases - a.cases AS net_cases
      FROM waves w CROSS JOIN az
      JOIN covid a ON a.state_fips = '04' AND a.county_fips = az.county_fips AND a.date = w.t0
      JOIN covid b ON b.state_fips = '04' AND b.county_fips = az.county_fips AND b.date = w.t1)
SELECT wave, label, t0, t1,
       CAST(julianday(t1) - julianday(t0) AS INTEGER)                     AS duration_days,
       COUNT(*)                                                          AS counties_eligible,
       (SELECT COUNT(*) FROM counties WHERE state_fips = '04')           AS counties_denominator,
       SUM(net_cases)                                                    AS net_cases,
       SUM(net_cases) * 100000.0 / SUM(population)                       AS az_rate_per_100k,
       SUM(net_cases) * 100000.0 / SUM(population) * 7.0
         / (julianday(t1) - julianday(t0))                               AS az_avg_weekly_rate,
       SUM(net_cases < 0)                                                AS counties_negative_net
FROM r GROUP BY wave ORDER BY wave;
