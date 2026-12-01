-- Analysis 3: population density vs net reported cases per 100,000, 2020-12-31 -> 2021-12-26.
-- Eligible: 50 states + DC (state_fips <> '72'), April 2020 population > 0, land area > 0,
-- and observations on exactly both endpoint dates. Denominator: 3,144 counties in the 50 states + DC.
SELECT c.state_fips, s.state_name, c.county_fips, c.county_name,
       d.population, c.area_sq_km, d.population_density,
       b.cases - a.cases                             AS net_cases,
       (b.cases - a.cases) * 100000.0 / d.population AS rate_per_100k
FROM counties c
JOIN states s             ON s.state_fips = c.state_fips
JOIN county_demographic d ON d.state_fips = c.state_fips AND d.county_fips = c.county_fips AND d.date = '2020-04-01'
JOIN covid a ON a.state_fips = c.state_fips AND a.county_fips = c.county_fips AND a.date = '2020-12-31'
JOIN covid b ON b.state_fips = c.state_fips AND b.county_fips = c.county_fips AND b.date = '2021-12-26'
WHERE c.state_fips <> '72' AND d.population > 0 AND c.area_sq_km > 0
ORDER BY c.state_fips, c.county_fips;
