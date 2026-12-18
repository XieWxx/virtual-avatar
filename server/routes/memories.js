// 私人记忆本 CRUD（严格本人鉴权隔离）
//
// 冷启动语义对齐 src/utils/privateMemories.js：
// - 首次 GET 时若 user_bonds.memories_seeded === 0，在事务内把角色开局 profile.memories
//   以 source='seed' 写入 private_memories 并置 memories_seeded = 1；
// - 用户之后删空全部记忆，memories_seeded 仍为 1，不会重复灌入。
// 边界：content trim 后 1~200 字；单用户单角色上限 80 条（超出淘汰最旧）。

import { errors } from '../router.js'
import { randomId } from '../middleware/auth.js'
import { getOrCreateBond, loadCharacter } from './bonds.js'

export const MEMORY_MAX_LENGTH = 200
export const MEMORY_MAX_ITEMS = 80

function safeParse(value, fallback) {
  try { return JSON.parse(value || JSON.stringify(fallback)) } catch { return fallback }
}

function isValidCalendarDate(str) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return false
  const d = new Date(`${str}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === str
}

function toMemoryView(row) {
  return {
    id: row.id,
    personaId: row.persona_id,
    memberName: row.member_name,
    content: row.content,
    source: row.source,
    layer: row.layer,
    category: row.category,
    fields: safeParse(row.fields_json, {}),
    keywords: safeParse(row.keywords_json, []),
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function memoryMetadata(body, previous = {}) {
  const layer = body.layer ?? previous.layer ?? 'core'
  const category = body.category ?? previous.category ?? 'general'
  const fields = body.fields ?? safeParse(previous.fields_json, {})
  const keywords = body.keywords ?? safeParse(previous.keywords_json, [])
  const expiresAt = body.expiresAt ?? previous.expires_at ?? ''
  if (!['core', 'situational'].includes(layer)) throw errors.validation('记忆层级不合法')
  if (!['general', 'call', 'diet', 'promise', 'date', 'taboo'].includes(category)) throw errors.validation('记忆分类不合法')
  if (!fields || typeof fields !== 'object' || Array.isArray(fields) || JSON.stringify(fields).length > 1000) throw errors.validation('记忆字段不合法')
  if (!Array.isArray(keywords) || keywords.length > 10 || keywords.some(word => typeof word !== 'string' || word.length > 24)) throw errors.validation('关键词不合法')
  if (typeof expiresAt !== 'string' || (expiresAt && !isValidCalendarDate(expiresAt))) throw errors.validation('到期日期不合法')
  return { layer, category, fieldsJson: JSON.stringify(fields), keywordsJson: JSON.stringify(keywords), expiresAt }
}

function listMemories(db, userId, personaId) {
  const rows = db.all(
    'SELECT * FROM private_memories WHERE user_id = ? AND persona_id = ? ORDER BY updated_at DESC, created_at DESC',
    userId,
    personaId,
  )
  return rows.map(toMemoryView)
}

/** 首次访问时灌入 seed 记忆（幂等；memories_seeded 标记保证不重复） */
export function seedMemoriesIfNeeded(db, userId, personaId) {
  const bond = getOrCreateBond(db, userId, personaId)
  if (!bond) return null
  if (Number(bond.memories_seeded) === 1) return bond

  const character = loadCharacter(db, personaId)
  const seeds = Array.isArray(character?.memories) ? character.memories : []
  const now = new Date().toISOString()

  db.tx(() => {
    const existing = db.all(
      'SELECT id FROM private_memories WHERE user_id = ? AND persona_id = ?',
      userId,
      personaId,
    )
    if (existing.length === 0) {
      seeds
        .map((text) => String(text ?? '').trim().slice(0, MEMORY_MAX_LENGTH))
        .filter(Boolean)
        .slice(0, MEMORY_MAX_ITEMS)
        .forEach((content, idx) => {
          db.run(
            `INSERT INTO private_memories (id, user_id, persona_id, member_name, content, source, created_at, updated_at)
             VALUES (?, ?, ?, '', ?, 'seed', ?, ?)`,
            `seed-${userId}-${personaId}-${idx + 1}`,
            userId,
            personaId,
            content,
            now,
            now,
          )
        })
    }
    db.run('UPDATE user_bonds SET memories_seeded = 1, updated_at = ? WHERE id = ?', now, bond.id)
  })

  return db.get('SELECT * FROM user_bonds WHERE id = ?', bond.id)
}

export function registerMemoryRoutes(router) {
  router.get('/api/memories/expiring', async (ctx) => {
    const user = ctx.resolveUser()
    const withinDays = Number(ctx.query.withinDays ?? 7)
    if (!Number.isInteger(withinDays) || withinDays < 0 || withinDays > 90) throw errors.validation('withinDays 必须在 0 到 90 之间')
    const today = new Date().toISOString().slice(0, 10)
    const cutoff = new Date(Date.now() + withinDays * 86400000).toISOString().slice(0, 10)
    const rows = ctx.db.all(`SELECT m.*, p.name AS persona_name FROM private_memories m JOIN personas p ON p.id = m.persona_id WHERE m.user_id = ? AND m.expires_at != '' AND m.expires_at <= ? ORDER BY m.expires_at`, user.userId, cutoff)
    return { items: rows.map(row => ({ ...toMemoryView(row), personaName: row.persona_name, daysLeft: Math.round((Date.parse(`${row.expires_at}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000), isExpired: row.expires_at < today })) }
  })
  /* ---------- 读取（首次触发 seed 灌入） ---------- */

  router.get('/api/memories/:personaId', async (ctx) => {
    const user = ctx.resolveUser()
    const persona = ctx.db.get('SELECT id FROM personas WHERE id = ?', ctx.params.personaId)
    if (!persona) throw errors.notFound('角色不存在')

    seedMemoriesIfNeeded(ctx.db, user.userId, ctx.params.personaId)
    const items = listMemories(ctx.db, user.userId, ctx.params.personaId)
    return { items, maxLength: MEMORY_MAX_LENGTH, maxItems: MEMORY_MAX_ITEMS }
  })

  /* ---------- 新增 ---------- */

  router.post('/api/memories/:personaId', async (ctx) => {
    const user = ctx.resolveUser()
    const persona = ctx.db.get('SELECT id FROM personas WHERE id = ?', ctx.params.personaId)
    if (!persona) throw errors.notFound('角色不存在')

    const content = String(ctx.body.content ?? '').trim()
    if (!content) throw errors.validation('记忆内容不能为空')
    if (content.length > MEMORY_MAX_LENGTH) {
      throw errors.validation(`记忆内容不能超过 ${MEMORY_MAX_LENGTH} 字`)
    }
    const memberName = String(ctx.body.memberName || '').trim().slice(0, 40)
    const meta = memoryMetadata(ctx.body)

    seedMemoriesIfNeeded(ctx.db, user.userId, ctx.params.personaId)

    const now = new Date().toISOString()
    const id = randomId('mem_')

    ctx.db.tx(() => {
      ctx.db.run(
        `INSERT INTO private_memories (id, user_id, persona_id, member_name, content, source, layer, category, fields_json, keywords_json, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'user', ?, ?, ?, ?, ?, ?, ?)`,
        id,
        user.userId,
        ctx.params.personaId,
        memberName,
        content,
        meta.layer, meta.category, meta.fieldsJson, meta.keywordsJson, meta.expiresAt,
        now,
        now,
      )
      // 超过 80 条淘汰最旧记录
      ctx.db.run(
        `DELETE FROM private_memories WHERE user_id = ? AND persona_id = ? AND id NOT IN (
           SELECT id FROM private_memories WHERE user_id = ? AND persona_id = ?
            ORDER BY updated_at DESC, created_at DESC LIMIT ?
         )`,
        user.userId,
        ctx.params.personaId,
        user.userId,
        ctx.params.personaId,
        MEMORY_MAX_ITEMS,
      )
    })

    const items = listMemories(ctx.db, user.userId, ctx.params.personaId)
    return { _status: 201, items, maxLength: MEMORY_MAX_LENGTH, maxItems: MEMORY_MAX_ITEMS }
  })

  /* ---------- 行内编辑 ---------- */

  router.patch('/api/memories/:personaId/:memoryId', async (ctx) => {
    const user = ctx.resolveUser()
    const content = String(ctx.body.content ?? '').trim()
    if (!content) throw errors.validation('记忆内容不能为空')
    if (content.length > MEMORY_MAX_LENGTH) {
      throw errors.validation(`记忆内容不能超过 ${MEMORY_MAX_LENGTH} 字`)
    }

    const existing = ctx.db.get(
      'SELECT * FROM private_memories WHERE id = ? AND user_id = ? AND persona_id = ?',
      ctx.params.memoryId,
      user.userId,
      ctx.params.personaId,
    )
    if (!existing) throw errors.notFound('记忆不存在')
    const meta = memoryMetadata(ctx.body, existing)

    const now = new Date().toISOString()
    ctx.db.run(
      'UPDATE private_memories SET content = ?, layer = ?, category = ?, fields_json = ?, keywords_json = ?, expires_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND persona_id = ?',
      content,
      meta.layer, meta.category, meta.fieldsJson, meta.keywordsJson, meta.expiresAt,
      now,
      ctx.params.memoryId,
      user.userId,
      ctx.params.personaId,
    )

    const items = listMemories(ctx.db, user.userId, ctx.params.personaId)
    return { items, maxLength: MEMORY_MAX_LENGTH, maxItems: MEMORY_MAX_ITEMS }
  })

  /* ---------- 删除 ---------- */

  router.delete('/api/memories/:personaId/:memoryId', async (ctx) => {
    const user = ctx.resolveUser()
    const existing = ctx.db.get(
      'SELECT * FROM private_memories WHERE id = ? AND user_id = ? AND persona_id = ?',
      ctx.params.memoryId,
      user.userId,
      ctx.params.personaId,
    )
    if (!existing) throw errors.notFound('记忆不存在')

    ctx.db.run(
      'DELETE FROM private_memories WHERE id = ? AND user_id = ? AND persona_id = ?',
      ctx.params.memoryId,
      user.userId,
      ctx.params.personaId,
    )

    const items = listMemories(ctx.db, user.userId, ctx.params.personaId)
    return { items, maxLength: MEMORY_MAX_LENGTH, maxItems: MEMORY_MAX_ITEMS }
  })
}
