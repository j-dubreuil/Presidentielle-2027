-- Droit de lecture automatique du texte intégral, par site (robots.txt et réserve TDM), revérifié chaque semaine.
CREATE TABLE IF NOT EXISTS host_access (
  host TEXT PRIMARY KEY,
  allowed INTEGER NOT NULL,
  disallow TEXT,                 -- JSON : règles [autorisé, motif] applicables à notre robot
  reason TEXT,
  checked_at TEXT NOT NULL
);

-- Nettoyage des premières déclarations, extraites des seuls titres et chapôs : trop vagues, hors sujet ou en double.
DELETE FROM statements WHERE id IN (4, 7, 9, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20, 21, 25, 26, 27, 28, 30, 33);
UPDATE statements SET theme = 'economie' WHERE id = 3;

-- Les articles déjà lus sont remis en file : ils seront réanalysés avec les nouvelles règles.
UPDATE articles SET processed = 0 WHERE candidate_ids != '[]' AND source_domain NOT LIKE '%google%' AND url NOT LIKE '%news.google.com%';
