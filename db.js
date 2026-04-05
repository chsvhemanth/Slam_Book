const Database = require("better-sqlite3");
const path = require("path");

const dbPath = process.env.DB_PATH || path.join(__dirname, "slambook.db");
const db = new Database(dbPath);

db.pragma("journal_mode = WAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    email TEXT DEFAULT '',
    bio TEXT DEFAULT '',
    photo_url TEXT DEFAULT '',
    email_notifications INTEGER DEFAULT 0,
    allow_anonymous INTEGER DEFAULT 1,
    require_approval INTEGER DEFAULT 1,
    is_public_form INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS responses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_user_id INTEGER NOT NULL,
    from_user_id INTEGER,
    from_name TEXT,
    is_anonymous INTEGER DEFAULT 0,
    first_impression TEXT NOT NULL,
    best_memory TEXT NOT NULL,
    one_word TEXT NOT NULL,
    fun_rating INTEGER NOT NULL,
    looks_rating INTEGER NOT NULL,
    kindness_rating INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    is_favorite INTEGER NOT NULL DEFAULT 0,
    is_flagged INTEGER NOT NULL DEFAULT 0,
    moderation_note TEXT DEFAULT '',
    submitter_fingerprint TEXT DEFAULT '',
    media_path TEXT DEFAULT '',
    media_type TEXT DEFAULT '',
    group_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (target_user_id) REFERENCES users(id),
    FOREIGN KEY (from_user_id) REFERENCES users(id),
    FOREIGN KEY (group_id) REFERENCES groups_data(id)
  );

  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    response_id INTEGER NOT NULL,
    reporter_user_id INTEGER NOT NULL,
    target_user_id INTEGER NOT NULL,
    reason TEXT NOT NULL,
    notes TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (response_id) REFERENCES responses(id),
    FOREIGN KEY (reporter_user_id) REFERENCES users(id),
    FOREIGN KEY (target_user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS groups_data (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    invite_code TEXT UNIQUE NOT NULL,
    owner_user_id INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (owner_user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS group_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(group_id, user_id),
    FOREIGN KEY (group_id) REFERENCES groups_data(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    link_url TEXT DEFAULT '/dashboard',
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL
  );
`);

// Lightweight schema migrations for users who already created a DB before features were added.
const applySafeMigration = (sql) => {
  try {
    db.exec(sql);
  } catch (_) {
    // Ignore duplicate-column style errors.
  }
};

applySafeMigration("ALTER TABLE responses ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0;");
applySafeMigration("ALTER TABLE responses ADD COLUMN group_id INTEGER;");
applySafeMigration("ALTER TABLE responses ADD COLUMN is_flagged INTEGER NOT NULL DEFAULT 0;");
applySafeMigration("ALTER TABLE responses ADD COLUMN moderation_note TEXT DEFAULT '';");
applySafeMigration("ALTER TABLE responses ADD COLUMN submitter_fingerprint TEXT DEFAULT '';");
applySafeMigration("ALTER TABLE responses ADD COLUMN media_path TEXT DEFAULT '';");
applySafeMigration("ALTER TABLE responses ADD COLUMN media_type TEXT DEFAULT '';");
applySafeMigration("ALTER TABLE users ADD COLUMN email TEXT DEFAULT '';");
applySafeMigration("ALTER TABLE users ADD COLUMN email_notifications INTEGER DEFAULT 0;");

module.exports = db;
