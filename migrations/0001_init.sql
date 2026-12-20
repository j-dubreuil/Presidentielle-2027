-- Candidats (déclarés, pressentis, officiels, retirés)
CREATE TABLE IF NOT EXISTS candidates (
  id TEXT PRIMARY KEY,                -- slug : "marine-le-pen"
  name TEXT NOT NULL,
  party TEXT,
  status TEXT NOT NULL DEFAULT 'pressenti', -- declare | pressenti | officiel | retire
  status_note TEXT,
  status_source_url TEXT,
  announced_on TEXT,                  -- AAAA-MM-JJ
  website TEXT,                       -- domaine officiel (candidat ou parti), ajouté aux sources autorisées
  last_checked TEXT,                  -- dernière mise à jour automatique (ISO)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Déclarations et propositions sourcées
CREATE TABLE IF NOT EXISTS statements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  theme TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'declaration', -- programme | declaration | entretien
  summary TEXT NOT NULL,
  quote TEXT,
  source_url TEXT NOT NULL,
  source_name TEXT,
  published_on TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (candidate_id, theme, source_url)
);
CREATE INDEX IF NOT EXISTS idx_statements_cand_theme ON statements(candidate_id, theme, published_on DESC);
CREATE INDEX IF NOT EXISTS idx_statements_created ON statements(created_at DESC);

-- Synthèse courante de la position d'un candidat sur un thème
CREATE TABLE IF NOT EXISTS positions (
  candidate_id TEXT NOT NULL REFERENCES candidates(id),
  theme TEXT NOT NULL,
  synthesis TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (candidate_id, theme)
);

-- Journal des exécutions automatiques
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                 -- candidate | discovery
  target TEXT,
  ok INTEGER NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Signalements d'erreurs par les visiteurs
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  statement_id INTEGER,
  candidate_id TEXT,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
