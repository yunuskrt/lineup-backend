-- How often duels end in a draw, by competition and era.
-- Read-only: paste it into Neon's SQL Editor.
-- draw_percent leaves out forfeits: those never reached an end.
WITH duels AS (
  SELECT
    c.name AS competition,
    CASE
      WHEN se.start_year <= 2007 THEN '2000-07'
      WHEN se.start_year <= 2015 THEN '2008-15'
      ELSE '2016-25'
    END AS era,
    EXISTS (
      SELECT 1 FROM game_participants p
      WHERE p.session_id = g.id AND p.duel_outcome = 'draw'
    ) AS is_draw,
    EXISTS (
      SELECT 1 FROM game_participants p
      WHERE p.session_id = g.id AND p.duel_outcome = 'forfeit_win'
    ) AS is_forfeit
  FROM game_sessions g
  JOIN matches m ON m.id = g.match_id
  JOIN seasons se ON se.id = m.season_id
  JOIN competitions c ON c.id = se.competition_id
  WHERE g.mode = 'duel' AND g.status = 'over'
)
SELECT
  COALESCE(competition, 'All') AS competition,
  COALESCE(era, 'All') AS era,
  count(*)::int AS duels,
  (count(*) FILTER (WHERE is_draw))::int AS draws,
  (count(*) FILTER (WHERE is_forfeit))::int AS forfeits,
  round(
    100.0 * count(*) FILTER (WHERE is_draw)
      / NULLIF(count(*) FILTER (WHERE NOT is_forfeit), 0),
    1
  )::float AS draw_percent
FROM duels
GROUP BY GROUPING SETS ((competition, era), (competition), (era), ())
ORDER BY
  GROUPING(competition) DESC, competition, GROUPING(era) DESC, era;
