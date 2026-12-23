CREATE TABLE IF NOT EXISTS threads(id TEXT PRIMARY KEY,title TEXT NOT NULL,owner_id TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY AUTOINCREMENT,thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,owner_id TEXT,display_name TEXT NOT NULL,body TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY AUTOINCREMENT,post_id INTEGER,thread_id TEXT,reason TEXT NOT NULL,detail TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'open',created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS rate_events(key TEXT NOT NULL,action TEXT NOT NULL,created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS posts_thread_id_idx ON posts(thread_id,id DESC);
CREATE INDEX IF NOT EXISTS reports_status_created_idx ON reports(status,created_at DESC);
CREATE INDEX IF NOT EXISTS rate_events_lookup_idx ON rate_events(key,action,created_at);
