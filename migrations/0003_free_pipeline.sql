-- Pipeline gratuit : flux RSS + Workers AI
ALTER TABLE candidates ADD COLUMN aliases TEXT;          -- noms courts reconnus dans les articles, séparés par des virgules
ALTER TABLE positions ADD COLUMN dirty INTEGER NOT NULL DEFAULT 0; -- synthèse à régénérer

CREATE TABLE IF NOT EXISTS feed_state (
  url TEXT PRIMARY KEY,
  last_fetched TEXT,
  last_status TEXT,
  last_count INTEGER
);

CREATE TABLE IF NOT EXISTS articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT,
  source_name TEXT,
  source_domain TEXT,
  published_on TEXT,
  candidate_ids TEXT NOT NULL,     -- JSON : candidats nommés dans l'article
  priority INTEGER NOT NULL DEFAULT 0,
  processed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_articles_queue ON articles(processed, priority DESC, published_on DESC);

CREATE TABLE IF NOT EXISTS ai_usage (
  day TEXT PRIMARY KEY,
  neurons REAL NOT NULL DEFAULT 0
);

UPDATE candidates SET aliases = 'attal' WHERE id = 'gabriel-attal';
UPDATE candidates SET aliases = 'bardella' WHERE id = 'jordan-bardella';
UPDATE candidates SET aliases = 'lisnard' WHERE id = 'david-lisnard';
UPDATE candidates SET aliases = 'melenchon' WHERE id = 'jean-luc-melenchon';
UPDATE candidates SET aliases = 'retailleau' WHERE id = 'bruno-retailleau';
UPDATE candidates SET aliases = 'villepin' WHERE id = 'dominique-de-villepin';
UPDATE candidates SET aliases = 'zemmour' WHERE id = 'eric-zemmour';
UPDATE candidates SET aliases = 'glucksmann' WHERE id = 'raphael-glucksmann';
UPDATE candidates SET aliases = 'delphine batho' WHERE id = 'delphine-batho';
UPDATE candidates SET aliases = 'tondelier' WHERE id = 'marine-tondelier';
UPDATE candidates SET aliases = 'arthaud' WHERE id = 'nathalie-arthaud';
UPDATE candidates SET aliases = 'kazib' WHERE id = 'anasse-kazib';
UPDATE candidates SET aliases = 'asselineau' WHERE id = 'francois-asselineau';
UPDATE candidates SET aliases = 'polony' WHERE id = 'natacha-polony';
UPDATE candidates SET aliases = 'dupont-aignan' WHERE id = 'nicolas-dupont-aignan';
UPDATE candidates SET aliases = 'philippot' WHERE id = 'florian-philippot';
