
const initSqlJs = require("sql.js");
const fs = require("fs");
const path = require("path");

const dataDir = path.join(__dirname, "..", "data");
const dbPath = path.join(dataDir, "nba-arena.sqlite");

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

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
  `);

  function save() {
    fs.writeFileSync(dbPath, Buffer.from(db.export()));
  }

  save();

  return {
    prepare(sql) {
      return {
        run(...params) {
          db.run(sql, params);
          const result = db.exec(
            "SELECT last_insert_rowid() AS id"
          );
          save();

          return {
            lastInsertRowid: result[0]?.values[0][0]
          };
        },

        get(...params) {
          const stmt = db.prepare(sql);
          stmt.bind(params);

          let result;
          if (stmt.step()) {
            result = stmt.getAsObject();
          }

          stmt.free();
          return result;
        },

        all(...params) {
          const stmt = db.prepare(sql);
          stmt.bind(params);

          const results = [];

          while (stmt.step()) {
            results.push(stmt.getAsObject());
          }

          stmt.free();
          return results;
        }
      };
    }
  };
})();

