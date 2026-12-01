-- Analysis 2: county rates and ranks per wave, for counties eligible in ALL four windows
-- (population > 0 and observations on every window endpoint). Rank 1 = highest rate in that wave.
-- rank_change = previous wave's rank - this wave's rank (positive = moved up toward rank 1).
WITH waves(wave, label, t0, t1) AS (VALUES
  (1, 'W1', '2020-05-24', '2020-09-13'),
  (2, 'W2', '2020-09-13', '2021-03-21'),
  (3, 'W3', '2021-06-06', '2021-12-26'),
  (4, 'W4', '2021-12-26', '2022-03-06')),
az AS (SELECT c.county_fips, c.county_name, d.population FROM counties c
       JOIN county_demographic d ON d.state_fips = c.state_fips AND d.county_fips = c.county_fips
       WHERE c.state_fips = '04' AND d.date = '2020-04-01' AND d.population > 0),
r AS (SELECT w.wave, w.label, w.t0, w.t1, az.county_fips, az.county_name, az.population,
             b.cases - a.cases AS net_cases,
             (b.cases - a.cases) * 100000.0 / az.population AS rate_per_100k,
             (b.cases - a.cases) * 100000.0 / az.population * 7.0 / (julianday(w.t1) - julianday(w.t0)) AS avg_weekly_rate
      FROM waves w CROSS JOIN az
      JOIN covid a ON a.state_fips = '04' AND a.county_fips = az.county_fips AND a.date = w.t0
      JOIN covid b ON b.state_fips = '04' AND b.county_fips = az.county_fips AND b.date = w.t1),
eligible AS (SELECT county_fips FROM r GROUP BY county_fips HAVING COUNT(*) = (SELECT COUNT(*) FROM waves)),
ranked AS (SELECT r.*, RANK() OVER (PARTITION BY wave ORDER BY rate_per_100k DESC) AS rank
           FROM r WHERE county_fips IN (SELECT county_fips FROM eligible))
SELECT wave, label, county_fips, county_name, population, net_cases, rate_per_100k, avg_weekly_rate, rank,
       LAG(rank) OVER (PARTITION BY county_fips ORDER BY wave) - rank AS rank_change
FROM ranked ORDER BY wave, rank;
