-- County Trends: weekly net reported cases per 100,000 for the requested counties.
-- Same weekly definition as report/sql/a1_weekly.sql: a week ends on a Sunday t, and
--   net = C(t) - C(t-7)   (cumulative cases exactly 7 calendar days apart; no interpolation)
--   rate = net * 100000 / population on :population_date (April 2020)
-- Unlike the report, every Sunday in [:start, :end] is returned for every county, with LEFT JOINs,
-- so a week whose observations are missing comes back as a row with has_end / has_start = 0 and the
-- API returns a null rate for it (a gap in the chart). C(t-7) may fall before :start.
--
-- :fips is a JSON array of five-digit FIPS text, e.g. '["04019","04013"]', bound as one parameter;
-- json_each keeps the request order in `key`. FIPS stay text: substr splits state and county codes.
WITH RECURSIVE
sundays(t) AS (
  SELECT date(:start, 'weekday 0')                  -- first Sunday on or after :start
  UNION ALL
  SELECT date(t, '+7 days') FROM sundays WHERE date(t, '+7 days') <= :end
),
sel(ord, state_fips, county_fips) AS (
  SELECT key, substr(value, 1, 2), substr(value, 3, 3) FROM json_each(:fips)
)
SELECT sel.ord,
       sel.state_fips || sel.county_fips AS fips,
       w.t                               AS week_end,
       e.county_fips IS NOT NULL         AS has_end,
       e.cases                           AS end_cases,
       b.county_fips IS NOT NULL         AS has_start,
       b.cases                           AS start_cases,
       d.population
FROM sel
CROSS JOIN sundays w
LEFT JOIN covid e              ON e.state_fips = sel.state_fips AND e.county_fips = sel.county_fips
                              AND e.date = w.t
LEFT JOIN covid b              ON b.state_fips = sel.state_fips AND b.county_fips = sel.county_fips
                              AND b.date = date(w.t, '-7 days')
LEFT JOIN county_demographic d ON d.state_fips = sel.state_fips AND d.county_fips = sel.county_fips
                              AND d.date = :population_date
WHERE w.t <= :end                                   -- the seed row when the range has no Sunday
ORDER BY sel.ord, w.t;
