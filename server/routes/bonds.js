// 羁绊读取、静默对话更新、二周目 reset
//
// 安全红线（规格 §3.2 D 声明）：
// - 严禁暴露任何 PATCH/PUT /api/bonds/:personaId 或修改单项数值的 REST 接口；
//   路由表显式不注册，且 POST /api/bonds/:personaId/metrics 返回 403 METRIC_DIRECT_EDIT_FORBIDDEN（防御试探）。
// - 唯一能改变数值的公开路径是 silent-turn（由服务端依据语义关键词自行计算）。

import { errors } from '../router.js'
import { computeSilentTurn, createInitialBondRecord, getEffectiveBondSchema } from '../services/bondEngine.js'
import { randomId } from '../middleware/auth.js'

const EVENT_LOG_KEEP = 16
const EVENT_LOG_DB_KEEP = 50

/** 读取角色档案（profile_json 展开），供羁绊引擎做维度预设推导 */
export function loadCharacter(db, personaId) {
  const row = db.get('SELECT * FROM personas WHERE id = ?', personaId)
  if (!row) return null
  let profile = {}
  try {
    profile = JSON.parse(row.profile_json)
  } catch {
    profile = {}
  }
  return { id: row.id, ...profile }
}

/** 懒初始化或读取当前用户的羁绊档案 */
export function getOrCreateBond(db, userId, personaId) {
  const existing = db.get('SELECT * FROM user_bonds WHERE user_id = ? AND persona_id = ?', userId, personaId)
  if (existing) return existing

  const character = loadCharacter(db, personaId)
  if (!character) return null

  const initial = createInitialBondRecord(character, userId)
  const now = new Date().toISOString()
  const id = randomId('b_')
  db.run(
    `INSERT INTO user_bonds (id, user_id, persona_id, metrics_json, member_metrics_json, mood_tag, turn_count, memories_seeded, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
    id,
    userId,
    personaId,
    JSON.stringify(initial.metrics),
    JSON.stringify(initial.memberMetrics),
    initial.moodTag,
    now,
    now,
  )
  return db.get('SELECT * FROM user_bonds WHERE id = ?', id)
}

/** 组装对外的羁绊对象（结构与前端 userBonds.js 完全一致） */
export function toBondView(db, bond) {
  const logs = db.all(
    'SELECT member_name, deltas_json, note, source, display_time FROM bond_event_logs WHERE bond_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?',
    bond.id,
    EVENT_LOG_KEEP,
  )
  let metrics = {}
  let memberMetrics = {}
  try { metrics = JSON.parse(bond.metrics_json) } catch { metrics = {} }
  try { memberMetrics = JSON.parse(bond.member_metrics_json) } catch { memberMetrics = {} }

  return {
    userId: bond.user_id,
    personaId: bond.persona_id,
    metrics,
    memberMetrics,
    moodTag: bond.mood_tag,
    turnCount: bond.turn_count,
    eventLogs: logs.map((l) => {
      let deltas = {}
      try { deltas = JSON.parse(l.deltas_json) } catch { deltas = {} }
      return {
        id: l.source,
        time: l.display_time,
        source: l.source,
        memberName: l.member_name,
        deltas,
        note: l.note,
      }
    }),
    updatedAt: bond.updated_at,
  }
}

export function registerBondRoutes(router) {
  /* ---------- 1. 全部羁绊 / 单个羁绊 ---------- */

  router.get('/api/bonds', async (ctx) => {
    const user = ctx.resolveUser()
    const rows = ctx.db.all(
      'SELECT * FROM user_bonds WHERE user_id = ? ORDER BY updated_at DESC',
      user.userId,
    )
    const items = rows.map((row) => toBondView(ctx.db, row))
    return { items }
  })

  router.get('/api/bonds/:personaId', async (ctx) => {
    const user = ctx.resolveUser()
    const persona = ctx.db.get('SELECT id FROM personas WHERE id = ?', ctx.params.personaId)
    if (!persona) throw errors.notFound('角色不存在')

    const bond = getOrCreateBond(ctx.db, user.userId, ctx.params.personaId)
    if (!bond) throw errors.notFound('角色不存在')
    return { bond: toBondView(ctx.db, bond) }
  })

  /* ---------- 2. 静默对话增量（唯一公开的数值变更入口） ---------- */

  router.post('/api/bonds/:personaId/silent-turn', async (ctx) => {
    const user = ctx.resolveUser()
    const personaId = ctx.params.personaId

    const persona = ctx.db.get('SELECT * FROM personas WHERE id = ?', personaId)
    if (!persona) throw errors.notFound('角色不存在')

    // 明确拒绝任何直传数值参数
    if (ctx.body && (ctx.body.deltas !== undefined || ctx.body.metrics !== undefined)) {
      throw errors.forbidden(
        '静默回合不接受任何数值参数，羁绊数值只能由服务端依据语义自动计算',
        'METRIC_DIRECT_EDIT_FORBIDDEN',
      )
    }

    const userText = String(ctx.body.userText || '')
    const memberName = String(ctx.body.memberName || '')

    const character = loadCharacter(ctx.db, personaId)
    const schema = getEffectiveBondSchema(character)
    if (!schema.length) throw errors.validation('该角色未启用任何羁绊维度')

    const bond = getOrCreateBond(ctx.db, user.userId, personaId)
    if (!bond) throw errors.notFound('角色不存在')

    let currentMetrics = {}
    let currentMemberMetrics = {}
    try { currentMetrics = JSON.parse(bond.metrics_json) } catch { currentMetrics = {} }
    try { currentMemberMetrics = JSON.parse(bond.member_metrics_json) } catch { currentMemberMetrics = {} }

    const computed = computeSilentTurn({
      character,
      schema,
      current: { metrics: currentMetrics, memberMetrics: currentMemberMetrics, moodTag: bond.mood_tag },
      userText,
      memberName,
    })

    const now = new Date()
    const nowIso = now.toISOString()
    const displayTime = now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

    ctx.db.tx(() => {
      ctx.db.run(
        `UPDATE user_bonds SET metrics_json = ?, member_metrics_json = ?, mood_tag = ?, turn_count = turn_count + 1, updated_at = ?
         WHERE id = ?`,
        JSON.stringify(computed.nextMetrics),
        JSON.stringify(computed.nextMemberMetrics),
        computed.moodTag,
        nowIso,
        bond.id,
      )
      ctx.db.run(
        `INSERT INTO bond_event_logs (id, bond_id, member_name, deltas_json, note, source, display_time, created_at)
         VALUES (?, ?, ?, ?, ?, '站内试聊 · 静默MCP', ?, ?)`,
        randomId('bl_'),
        bond.id,
        computed.targetMember || '',
        JSON.stringify(computed.deltas),
        computed.reason,
        displayTime,
        nowIso,
      )
      // 数据库仅保留最近 50 条事件日志
      ctx.db.run(
        `DELETE FROM bond_event_logs WHERE bond_id = ? AND id NOT IN (
           SELECT id FROM bond_event_logs WHERE bond_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?
         )`,
        bond.id,
        bond.id,
        EVENT_LOG_DB_KEEP,
      )
    })

    const updated = ctx.db.get('SELECT * FROM user_bonds WHERE id = ?', bond.id)
    return { bond: toBondView(ctx.db, updated) }
  })

  /* ---------- 3. 二周目 reset ---------- */

  router.post('/api/bonds/:personaId/reset', async (ctx) => {
    const user = ctx.resolveUser()
    const personaId = ctx.params.personaId

    const persona = ctx.db.get('SELECT id FROM personas WHERE id = ?', personaId)
    if (!persona) throw errors.notFound('角色不存在')

    const character = loadCharacter(ctx.db, personaId)
    const bond = getOrCreateBond(ctx.db, user.userId, personaId)
    if (!bond) throw errors.notFound('角色不存在')

    const initial = createInitialBondRecord(character, user.userId)
    const now = new Date().toISOString()

    ctx.db.tx(() => {
      ctx.db.run(
        `UPDATE user_bonds SET metrics_json = ?, member_metrics_json = ?, mood_tag = ?, turn_count = 0, updated_at = ?
         WHERE id = ?`,
        JSON.stringify(initial.metrics),
        JSON.stringify(initial.memberMetrics),
        '已对齐开场状态',
        now,
        bond.id,
      )
      ctx.db.run('DELETE FROM bond_event_logs WHERE bond_id = ?', bond.id)
    })

    const updated = ctx.db.get('SELECT * FROM user_bonds WHERE id = ?', bond.id)
    return { bond: toBondView(ctx.db, updated) }
  })

  /* ---------- 红线守卫：显式拦截直接改数值的试探请求 ---------- */

  const metricGuard = async (ctx) => {
    throw errors.forbidden(
      '羁绊数值不可通过 REST 直接修改，只能由外部 MCP 或站内静默回合自动演化',
      'METRIC_DIRECT_EDIT_FORBIDDEN',
    )
  }
  router.post('/api/bonds/:personaId/metrics', metricGuard)
  router.patch('/api/bonds/:personaId/metrics', metricGuard)
  router.put('/api/bonds/:personaId/metrics', metricGuard)
}
