const initSqlJs = require("sql.js");
const fs = require("fs");
const path = require("path");

const dataDir = path.join(__dirname, "..", "data");
const dbPath = path.join(dataDir, "nba-arena.sqlite");
const tempDbPath = `${dbPath}.${process.pid}.tmp`;

fs.mkdirSync(dataDir, { recursive: true });

module.exports = (async () => {
  const SQL = await initSqlJs();
  const db = fs.existsSync(dbPath)
    ? new SQL.Database(fs.readFileSync(dbPath))
    : new SQL.Database();

  db.run("PRAGMA foreign_keys = ON");
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS favorites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      item_type TEXT NOT NULL CHECK(item_type IN ('team','player')),
      item_id TEXT NOT NULL,
      item_name TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, item_type, item_id),
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_favorites_user_created
      ON favorites(user_id, created_at DESC);
  `);

  let dirty = false;
  let saveTimer = null;
  let saving = false;

  function writeDatabaseFile() {
    const bytes = Buffer.from(db.export());
    fs.writeFileSync(tempDbPath, bytes);
    try {
      fs.renameSync(tempDbPath, dbPath);
    } catch (renameError) {
      // Windows may reject replace-existing rename in some file states; preserve a fallback.
      fs.copyFileSync(tempDbPath, dbPath);
      fs.unlinkSync(tempDbPath);
    }
  }

  function flush() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!dirty || saving) return;
    saving = true;
    try {
      writeDatabaseFile();
      dirty = false;
    } catch (error) {
      dirty = true;
      console.error("NBA Arena database save failed:", error.message);
    } finally {
      saving = false;
    }
  }

  function scheduleSave() {
    dirty = true;
    if (saveTimer) return;
    saveTimer = setTimeout(flush, 300);
    if (typeof saveTimer.unref === "function") saveTimer.unref();
  }

  // Persist the initial schema (and create the file) once during startup.
  writeDatabaseFile();

  process.once("beforeExit", flush);
  process.on("exit", flush);
  const gracefulStop = code => {
    flush();
    process.exit(code);
  };
  process.once("SIGINT", () => gracefulStop(130));
  process.once("SIGTERM", () => gracefulStop(0));

  return {
    prepare(sql) {
      return {
        run(...params) {
          db.run(sql, params);
          const result = db.exec("SELECT last_insert_rowid() AS id");
          scheduleSave();
          return { lastInsertRowid: result[0]?.values[0][0] };
        },
        get(...params) {
          const stmt = db.prepare(sql);
          try {
            stmt.bind(params);
            return stmt.step() ? stmt.getAsObject() : undefined;
          } finally {
            stmt.free();
          }
        },
        all(...params) {
          const stmt = db.prepare(sql);
          const results = [];
          try {
            stmt.bind(params);
            while (stmt.step()) results.push(stmt.getAsObject());
            return results;
          } finally {
            stmt.free();
          }
        }
      };
    }
  };
})();