-- Analysis 3 coverage: eligible counties vs denominator (all counties in the 50 states + DC).
SELECT (SELECT COUNT(*) FROM counties WHERE state_fips <> '72') AS denominator,
       COUNT(*)                                                 AS eligible,
       COUNT(DISTINCT c.state_fips)                             AS jurisdictions_with_eligible
FROM counties c
JOIN county_demographic d ON d.state_fips = c.state_fips AND d.county_fips = c.county_fips AND d.date = '2020-04-01'
JOIN covid a ON a.state_fips = c.state_fips AND a.county_fips = c.county_fips AND a.date = '2020-12-31'
JOIN covid b ON b.state_fips = c.state_fips AND b.county_fips = c.county_fips AND b.date = '2021-12-26'
WHERE c.state_fips <> '72' AND d.population > 0 AND c.area_sq_km > 0;
