const sqlite3 = require('sqlite3');
const { open } = require('sqlite');
const path = require('path');

let dbInstance = null;
let sqlLogs = []; // In-memory SQL log storage for visualizer polling
const MAX_LOGS = 100;

// Log executed queries
function logQuery(sql, params) {
  const logEntry = {
    id: Math.random().toString(36).substr(2, 9),
    sql,
    params: params.map(p => {
      // Obfuscate encrypted keys or long fields for cleaner display, but keep readable
      if (typeof p === 'string' && p.length > 50) {
        return p.substring(0, 20) + '...' + p.substring(p.length - 20);
      }
      return p;
    }),
    timestamp: new Date().toLocaleTimeString()
  };
  sqlLogs.push(logEntry);
  if (sqlLogs.length > MAX_LOGS) {
    sqlLogs.shift();
  }
  console.log(`\x1b[36m[SQL EXEC - ${logEntry.timestamp}]\x1b[0m ${sql}`);
  if (params && params.length > 0) {
    console.log(`  \x1b[90mParams: ${JSON.stringify(params)}\x1b[0m`);
  }
}

// Fetch accumulated SQL logs
function getSqlLogs() {
  return sqlLogs;
}

// Clear accumulated SQL logs
function clearSqlLogs() {
  sqlLogs = [];
}

async function initSchema(db) {
  // 1. Create Users Table
  await db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL CHECK (length(username) >= 3),
      email TEXT UNIQUE NOT NULL CHECK (email LIKE '%@%'),
      master_password_hash TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);
  logQuery('CREATE TABLE IF NOT EXISTS users ...', []);

  // 2. Create Vault Items Table (One-to-Many with users)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS vault_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      login_username TEXT,
      encrypted_password TEXT NOT NULL,
      url TEXT,
      note TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);
  logQuery('CREATE TABLE IF NOT EXISTS vault_items ...', []);

  // 3. Create Tags Table (One-to-Many with users)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(name, user_id)
    );
  `);
  logQuery('CREATE TABLE IF NOT EXISTS tags ...', []);

  // 4. Create Vault Item Tags Table (Many-to-Many join table)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS vault_item_tags (
      vault_item_id INTEGER NOT NULL,
      tag_id INTEGER NOT NULL,
      PRIMARY KEY (vault_item_id, tag_id),
      FOREIGN KEY (vault_item_id) REFERENCES vault_items(id) ON DELETE CASCADE,
      FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
    );
  `);
  logQuery('CREATE TABLE IF NOT EXISTS vault_item_tags ...', []);
}

async function getDatabase() {
  if (dbInstance) return dbInstance;

  const dbPath = path.join(__dirname, 'vault.db');
  
  // Open connection
  const db = await open({
    filename: dbPath,
    driver: sqlite3.Database
  });

  // Enable foreign key constraints (disabled by default in SQLite)
  await db.run('PRAGMA foreign_keys = ON;');
  logQuery('PRAGMA foreign_keys = ON;', []);

  // Set up schema
  await initSchema(db);

  // Wrap db methods to capture queries
  dbInstance = {
    async run(sql, params = []) {
      logQuery(sql, params);
      return await db.run(sql, params);
    },
    async get(sql, params = []) {
      logQuery(sql, params);
      return await db.get(sql, params);
    },
    async all(sql, params = []) {
      logQuery(sql, params);
      return await db.all(sql, params);
    },
    async exec(sql) {
      logQuery(sql, []);
      return await db.exec(sql);
    }
  };

  return dbInstance;
}

module.exports = {
  getDatabase,
  getSqlLogs,
  clearSqlLogs
};
