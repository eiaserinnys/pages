CREATE TABLE view_links (
  link_id TEXT PRIMARY KEY,
  rev_id TEXT NOT NULL REFERENCES revisions(rev_id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('publish', 'dashboard')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX idx_view_links_rev_id ON view_links (rev_id);
