PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS groups (group_id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS bosses (
 id INTEGER PRIMARY KEY AUTOINCREMENT, group_id TEXT NOT NULL, name TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('cycle','fixed')), interval_min INTEGER,
 days_json TEXT, time_hm TEXT, enabled INTEGER NOT NULL DEFAULT 1,
 FOREIGN KEY(group_id) REFERENCES groups(group_id)
);
CREATE INDEX IF NOT EXISTS idx_boss_group ON bosses(group_id, enabled);
CREATE TABLE IF NOT EXISTS kills (
 id INTEGER PRIMARY KEY AUTOINCREMENT, group_id TEXT NOT NULL, boss_id INTEGER NOT NULL,
 killed_at INTEGER NOT NULL, user_id TEXT,
 FOREIGN KEY(boss_id) REFERENCES bosses(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_kills_latest ON kills(group_id,boss_id,killed_at DESC);
CREATE TABLE IF NOT EXISTS reminders_sent (id INTEGER PRIMARY KEY AUTOINCREMENT, reminder_key TEXT UNIQUE NOT NULL, sent_at INTEGER NOT NULL);
