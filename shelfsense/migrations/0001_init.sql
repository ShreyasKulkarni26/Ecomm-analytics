CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  product_name TEXT NOT NULL,
  product_url TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'INR',
  keywords TEXT NOT NULL DEFAULT '[]',
  sources TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS snapshots (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  analysis_mode TEXT NOT NULL DEFAULT 'live_rules',
  payload TEXT NOT NULL,
  FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_snapshots_profile ON snapshots(profile_id, generated_at DESC);

CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id TEXT NOT NULL,
  run_date TEXT NOT NULL,
  sku_count INTEGER NOT NULL,
  median_price REAL NOT NULL,
  p25_price REAL NOT NULL,
  p75_price REAL NOT NULL,
  avg_discount_pct REAL NOT NULL,
  avg_image_count REAL NOT NULL,
  changes_count INTEGER NOT NULL,
  UNIQUE(profile_id, run_date)
);
