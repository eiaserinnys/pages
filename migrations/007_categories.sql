CREATE TABLE categories (
  category_id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  created_at TEXT NOT NULL
);
ALTER TABLE documents ADD COLUMN category_id TEXT REFERENCES categories(category_id);
CREATE INDEX documents_category_id_idx ON documents(category_id);
