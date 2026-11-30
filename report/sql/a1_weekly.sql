-- Analysis 1: weekly net reported cases per 100,000 for Coconino (005), Maricopa (013), Pima (019), AZ.
-- A week ends on a Sunday (t) and starts at the cumulative observation exactly 7 calendar days earlier (t-7).
-- net = C(t) - C(t-7): cases reported on days t-6 .. t. Both observations must exist; no interpolation.
-- Rate uses April 2020 population. Weeks ending in 2023 are partial-year (data end 2023-03-23).
WITH focus(county_fips) AS (VALUES ('005'), ('013'), ('019')),
pop AS (SELECT county_fips, population FROM county_demographic WHERE state_fips = '04' AND date = '2020-04-01')
SELECT c.county_name,
       e.county_fips,
       e.date                                       AS week_end,
       e.cases - s.cases                            AS net_cases,
       (e.cases - s.cases) * 100000.0 / p.population AS rate_per_100k
FROM covid e
JOIN covid s    ON s.state_fips = e.state_fips AND s.county_fips = e.county_fips
               AND s.date = date(e.date, '-7 days')
JOIN pop p      ON p.county_fips = e.county_fips
JOIN counties c ON c.state_fips = e.state_fips AND c.county_fips = e.county_fips
WHERE e.state_fips = '04'
  AND e.county_fips IN (SELECT county_fips FROM focus)
  AND strftime('%w', e.date) = '0'
ORDER BY e.county_fips, e.date;
