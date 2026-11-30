-- County list for the County Trends selector: every county area in the 50 states + DC.
-- fips is built by text concatenation, so leading zeros are preserved. population is April 2020
-- (:population_date) and NULL when the county has no population row.
SELECT c.state_fips || c.county_fips AS fips,
       c.county_name                 AS name,
       s.state_name                  AS state,
       d.population
FROM counties c
JOIN states s                  ON s.state_fips = c.state_fips
LEFT JOIN county_demographic d ON d.state_fips = c.state_fips AND d.county_fips = c.county_fips
                              AND d.date = :population_date
WHERE c.state_fips <> '72'
ORDER BY s.state_name, c.county_name;
