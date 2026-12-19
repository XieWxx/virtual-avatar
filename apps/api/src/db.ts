import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
export function openDatabase(
  path = process.env.DATABASE_PATH ?? "./data/app.sqlite",
) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),token_hash TEXT NOT NULL UNIQUE,expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mcp_tokens(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),label TEXT NOT NULL,prefix TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL,revoked_at TEXT);
CREATE TABLE IF NOT EXISTS characters(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id),status TEXT NOT NULL,version INTEGER NOT NULL,payload TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_characters_owner ON characters(owner_id,status);
CREATE INDEX IF NOT EXISTS idx_characters_public ON characters(status,updated_at DESC);
CREATE TABLE IF NOT EXISTS character_favorites(user_id TEXT NOT NULL REFERENCES users(id),character_id TEXT NOT NULL REFERENCES characters(id),created_at TEXT NOT NULL,PRIMARY KEY(user_id,character_id));
CREATE INDEX IF NOT EXISTS idx_favorites_user_created ON character_favorites(user_id, created_at DESC, character_id DESC);
CREATE TABLE IF NOT EXISTS instances(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),character_id TEXT NOT NULL REFERENCES characters(id),state TEXT NOT NULL,boundaries TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(user_id,character_id));
CREATE INDEX IF NOT EXISTS idx_instances_user_updated ON instances(user_id, updated_at DESC, id DESC);
CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,instance_id TEXT NOT NULL REFERENCES instances(id),user_id TEXT NOT NULL REFERENCES users(id),event TEXT NOT NULL,source TEXT NOT NULL,idempotency_key TEXT NOT NULL,event_version INTEGER NOT NULL,rule_version INTEGER NOT NULL,result TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(user_id,instance_id,idempotency_key));
CREATE INDEX IF NOT EXISTS idx_events_instance ON events(instance_id,created_at);
CREATE TABLE IF NOT EXISTS state_logs(id TEXT PRIMARY KEY,instance_id TEXT NOT NULL REFERENCES instances(id),user_id TEXT NOT NULL REFERENCES users(id),kind TEXT NOT NULL,before_json TEXT NOT NULL,after_json TEXT NOT NULL,created_at TEXT NOT NULL,event TEXT,source TEXT,event_version INTEGER,rule_version INTEGER,summary TEXT,save_id TEXT);
CREATE INDEX IF NOT EXISTS idx_logs_instance ON state_logs(instance_id,created_at);
CREATE TABLE IF NOT EXISTS saves(id TEXT PRIMARY KEY,instance_id TEXT NOT NULL REFERENCES instances(id),user_id TEXT NOT NULL REFERENCES users(id),name TEXT NOT NULL,kind TEXT NOT NULL,save_version INTEGER NOT NULL,rule_version INTEGER NOT NULL,state TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_saves_instance ON saves(instance_id,created_at);`);
  const existing = new Set(
    (
      db.prepare("PRAGMA table_info(state_logs)").all() as { name: string }[]
    ).map((column) => column.name),
  );
  for (const [name, type] of [
    ["event", "TEXT"],
    ["source", "TEXT"],
    ["event_version", "INTEGER"],
    ["rule_version", "INTEGER"],
    ["summary", "TEXT"],
    ["save_id", "TEXT"],
  ]) {
    if (!existing.has(name))
      db.exec(`ALTER TABLE state_logs ADD COLUMN ${name} ${type}`);
  }
  return db;
}
export type DB = DatabaseSync;
export function one<T>(db: DB, sql: string, ...args: any[]): T | undefined {
  return db.prepare(sql).get(...args) as T | undefined;
}
export function all<T>(db: DB, sql: string, ...args: any[]): T[] {
  return db.prepare(sql).all(...args) as T[];
}
export function run(db: DB, sql: string, ...args: any[]) {
  return db.prepare(sql).run(...args);
}
export function transaction<T>(db: DB, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
