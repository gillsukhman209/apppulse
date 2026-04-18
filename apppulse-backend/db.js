const Database = require("better-sqlite3");
const path = require("path");

const DB_PATH = path.join(__dirname, "apppulse.db");

let db;

function getDb() {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma("journal_mode = WAL");

    db.exec(`
      CREATE TABLE IF NOT EXISTS analyses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        summary TEXT,
        raw_data TEXT
      )
    `);

    console.log("[DB] Database initialized at", DB_PATH);
  }
  return db;
}

function saveAnalysis(summary, rawData) {
  const database = getDb();
  const stmt = database.prepare(
    "INSERT INTO analyses (summary, raw_data) VALUES (?, ?)"
  );
  const result = stmt.run(summary, JSON.stringify(rawData));
  console.log(`[DB] Saved analysis #${result.lastInsertRowid}`);
  return result.lastInsertRowid;
}

function getLatestAnalysis() {
  const database = getDb();
  const row = database
    .prepare("SELECT * FROM analyses ORDER BY created_at DESC LIMIT 1")
    .get();

  if (row && row.raw_data) {
    try {
      row.raw_data = JSON.parse(row.raw_data);
    } catch {
      // Keep as string if not valid JSON
    }
  }

  return row || null;
}

function getAnalysisHistory(limit = 30) {
  const database = getDb();
  const rows = database
    .prepare("SELECT * FROM analyses ORDER BY created_at DESC LIMIT ?")
    .all(limit);

  return rows.map((row) => {
    if (row.raw_data) {
      try {
        row.raw_data = JSON.parse(row.raw_data);
      } catch {
        // Keep as string
      }
    }
    return row;
  });
}

function clearAllData() {
  const database = getDb();
  const result = database.prepare("DELETE FROM analyses").run();
  console.log(`[DB] Cleared all data (${result.changes} rows deleted)`);
  return result.changes;
}

module.exports = { saveAnalysis, getLatestAnalysis, getAnalysisHistory, clearAllData };
