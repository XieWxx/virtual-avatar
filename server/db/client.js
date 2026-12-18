// DatabaseSync 单例（WAL、foreign_keys=ON、busy_timeout=5000）
//
// 只用 Node 22 内置的 node:sqlite，零第三方依赖。
// createApp() 工厂允许注入自定义 dbPath（验收脚本用临时库），因此这里导出工厂而非硬编码单例。

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SCHEMA_PATH = path.join(__dirname, 'schema.sql')

export function createDb(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  }
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA synchronous = NORMAL;')
  db.exec('PRAGMA busy_timeout = 5000;')
  return db
}

export function applySchema(db) {
  const sql = fs.readFileSync(SCHEMA_PATH, 'utf8')
  const marketColumns = {
    audit_status: "TEXT NOT NULL DEFAULT 'approved' CHECK (audit_status IN ('pending_review', 'approved', 'rejected', 'takedown'))",
    audit_reason: "TEXT NOT NULL DEFAULT ''",
    author_name: "TEXT NOT NULL DEFAULT ''",
    source_asset_id: 'TEXT DEFAULT NULL',
    source_author_name: "TEXT NOT NULL DEFAULT ''",
    clones_count: 'INTEGER NOT NULL DEFAULT 0',
  }
  for (const table of ['lorebooks', 'rulebooks', 'stage_templates']) {
    const columns = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(column => column.name))
    if (!columns.size) continue
    const required = table === 'stage_templates' ? { ...marketColumns, deleted_at: 'TEXT' } : marketColumns
    for (const [name, definition] of Object.entries(required)) {
      if (!columns.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`)
    }
  }
  // CREATE INDEX in schema requires the column to exist on legacy databases.
  const columns = db.prepare('PRAGMA table_info(personas)').all()
  if (columns.length && !columns.some(column => column.name === 'visibility')) {
    db.exec("ALTER TABLE personas ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public'")
  }
  db.exec(sql)
  const memoryColumns = new Set(db.prepare('PRAGMA table_info(private_memories)').all().map(column => column.name))
  for (const [name, definition] of Object.entries({
    layer: "TEXT NOT NULL DEFAULT 'core'",
    category: "TEXT NOT NULL DEFAULT 'general'",
    fields_json: "TEXT NOT NULL DEFAULT '{}'",
    keywords_json: "TEXT NOT NULL DEFAULT '[]'",
    expires_at: "TEXT NOT NULL DEFAULT ''",
  })) {
    if (!memoryColumns.has(name)) db.exec(`ALTER TABLE private_memories ADD COLUMN ${name} ${definition}`)
  }
}

/**
 * 轻量 DB 访问层：run / get / all / tx
 * node:sqlite 的 StatementSync 已足够，无需再包一层 ORM。
 */
export function createDbService(db) {
  const cache = new Map()

  function stmt(sql) {
    let s = cache.get(sql)
    if (!s) {
      s = db.prepare(sql)
      cache.set(sql, s)
    }
    return s
  }

  const api = {
    raw: db,

    run(sql, ...params) {
      return stmt(sql).run(...params)
    },

    get(sql, ...params) {
      const row = stmt(sql).get(...params)
      return row ? { ...row } : undefined
    },

    all(sql, ...params) {
      return stmt(sql).all(...params).map((r) => ({ ...r }))
    },

    /** 取单列值 */
    scalar(sql, ...params) {
      const row = stmt(sql).get(...params)
      if (!row) return undefined
      const keys = Object.keys(row)
      return keys.length ? row[keys[0]] : undefined
    },

    /** 事务包装：BEGIN IMMEDIATE ... COMMIT / ROLLBACK */
    tx(fn) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const result = fn(api)
        db.exec('COMMIT')
        return result
      } catch (err) {
        try { db.exec('ROLLBACK') } catch { /* ignore */ }
        throw err
      }
    },

    close() {
      try { db.close() } catch { /* ignore */ }
    },
  }

  return api
}

/** 便捷：一次性建库 + 建表 + 包装 */
export function openDatabase(dbPath) {
  const db = createDb(dbPath)
  applySchema(db)
  return { db, service: createDbService(db) }
}
