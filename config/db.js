const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, '..', 'littlebabli.db');
const db = new Database(dbPath);

// Enable WAL mode for better performance
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    pin TEXT DEFAULT NULL,
    createdAt TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    userId TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    mood TEXT DEFAULT NULL,
    category TEXT DEFAULT 'Daily',
    voiceNote TEXT DEFAULT NULL,
    isPinned INTEGER DEFAULT 0,
    isArchived INTEGER DEFAULT 0,
    isLocked INTEGER DEFAULT 0,
    lockPassword TEXT DEFAULT NULL,
    createdAt TEXT DEFAULT (datetime('now')),
    updatedAt TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS note_images (
    id TEXT PRIMARY KEY,
    noteId TEXT NOT NULL,
    filename TEXT NOT NULL,
    originalName TEXT NOT NULL,
    createdAt TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (noteId) REFERENCES notes(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS note_tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    noteId TEXT NOT NULL,
    tag TEXT NOT NULL,
    FOREIGN KEY (noteId) REFERENCES notes(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_notes_userId ON notes(userId);
  CREATE INDEX IF NOT EXISTS idx_notes_createdAt ON notes(createdAt);
  CREATE INDEX IF NOT EXISTS idx_note_tags_noteId ON note_tags(noteId);
  CREATE INDEX IF NOT EXISTS idx_note_tags_tag ON note_tags(tag);
  CREATE INDEX IF NOT EXISTS idx_note_images_noteId ON note_images(noteId);
`);

// Migration for existing tables
try { db.prepare("ALTER TABLE notes ADD COLUMN isPinned INTEGER DEFAULT 0").run(); } catch(e) {}
try { db.prepare("ALTER TABLE notes ADD COLUMN isArchived INTEGER DEFAULT 0").run(); } catch(e) {}
try { db.prepare("ALTER TABLE notes ADD COLUMN isLocked INTEGER DEFAULT 0").run(); } catch(e) {}
try { db.prepare("ALTER TABLE notes ADD COLUMN lockPassword TEXT DEFAULT NULL").run(); } catch(e) {}

module.exports = db;
