-- County snapshot for the US map: every county area in the 50 states + DC (state_fips <> '72'),
-- with its covid row on :date (if any) and its population on :population_date (April 2020).
-- LEFT JOINs keep counties without a covid row; has_row tells "no row" apart from NULL values.
-- fips is built by text concatenation, so leading zeros are preserved ('01' || '001' = '01001').
SELECT c.state_fips || c.county_fips  AS fips,
       s.state_name                   AS state,
       c.county_name                  AS name,
       v.county_fips IS NOT NULL      AS has_row,
       v.cases,
       v.deaths,
       d.population
FROM counties c
JOIN states s                  ON s.state_fips = c.state_fips
LEFT JOIN covid v              ON v.state_fips = c.state_fips AND v.county_fips = c.county_fips
                              AND v.date = :date
LEFT JOIN county_demographic d ON d.state_fips = c.state_fips AND d.county_fips = c.county_fips
                              AND d.date = :population_date
WHERE c.state_fips <> '72'
ORDER BY fips;
