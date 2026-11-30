-- Analysis 3: the five NYC boroughs (excluded: NYT reports NYC as one series without county FIPS).
-- Population share uses the April 2020 population of ALL 3,144 counties in the 50 states + DC as denominator.
-- max_plotted_density = highest density among the counties eligible for the scatterplot (a3_density.sql).
WITH eligible AS (
  SELECT d.population_density
  FROM counties c
  JOIN county_demographic d ON d.state_fips = c.state_fips AND d.county_fips = c.county_fips AND d.date = '2020-04-01'
  JOIN covid a ON a.state_fips = c.state_fips AND a.county_fips = c.county_fips AND a.date = '2020-12-31'
  JOIN covid b ON b.state_fips = c.state_fips AND b.county_fips = c.county_fips AND b.date = '2021-12-26'
  WHERE c.state_fips <> '72' AND d.population > 0 AND c.area_sq_km > 0),
denom AS (
  SELECT COUNT(*) AS n_counties, SUM(population) AS population
  FROM county_demographic WHERE state_fips <> '72' AND date = '2020-04-01')
SELECT c.county_fips, c.county_name, d.population, d.population_density,
       (SELECT MAX(population_density) FROM eligible)                        AS max_plotted_density,
       d.population_density > (SELECT MAX(population_density) FROM eligible) AS exceeds_max_plotted,
       (SELECT n_counties FROM denom)                                        AS denominator_counties,
       (SELECT population FROM denom)                                        AS denominator_population
FROM counties c
JOIN county_demographic d ON d.state_fips = c.state_fips AND d.county_fips = c.county_fips AND d.date = '2020-04-01'
WHERE c.state_fips = '36' AND c.county_fips IN ('005', '047', '061', '081', '085')
ORDER BY d.population_density DESC;
