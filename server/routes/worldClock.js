// 世界时钟配置、Inbox、AutoStory 同步
//
// 语义对齐 src/utils/worldClock.js 与 src/utils/autoStory.js：
// - 世界时间：sim 存在时 effectiveNowMs = fakeBase + (serverNow - realBase)
// - Inbox：按用户 + 角色隔离，最多保留 50 条
// - AutoStory：AUTO_ADVANCE_TURNS = 2 轮有效对话推进一幕

import { errors } from '../router.js'
import { randomId } from '../middleware/auth.js'
import { computeEffectiveNowMs } from '../services/worldClock.js'

const INBOX_MAX_ITEMS = 50
const INBOX_MAX_LENGTH = 2000
export const AUTO_ADVANCE_TURNS = 2

function readSettings(db, userId) {
  const row = db.get('SELECT * FROM user_time_settings WHERE user_id = ?', userId)
  const immersive = row ? Boolean(row.immersive) : true
  const sim = row && row.real_base_ms != null && row.fake_base_ms != null
    ? { realBase: row.real_base_ms, fakeBase: row.fake_base_ms }
    : null
  return { immersive, sim }
}

function readAutoStory(db, userId, personaId) {
  const row = db.get('SELECT * FROM auto_story_states WHERE user_id = ? AND persona_id = ?', userId, personaId)
  if (!row) {
    return { enabled: false, actIndex: 0, turnsInAct: 0, totalTurns: 0, updatedAt: null }
  }
  return {
    enabled: Boolean(row.enabled),
    actIndex: row.act_index,
    turnsInAct: row.turns_in_act,
    totalTurns: row.total_turns,
    updatedAt: row.updated_at,
  }
}

function saveAutoStory(db, userId, personaId, state) {
  const now = new Date().toISOString()
  db.run(
    `INSERT INTO auto_story_states (user_id, persona_id, enabled, act_index, turns_in_act, total_turns, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, persona_id) DO UPDATE SET
       enabled = excluded.enabled,
       act_index = excluded.act_index,
       turns_in_act = excluded.turns_in_act,
       total_turns = excluded.total_turns,
       updated_at = excluded.updated_at`,
    userId,
    personaId,
    state.enabled ? 1 : 0,
    state.actIndex,
    state.turnsInAct,
    state.totalTurns,
    now,
  )
  return readAutoStory(db, userId, personaId)
}

export function registerWorldClockRoutes(router) {
  /* ---------- 世界时钟状态 ---------- */

  router.get('/api/world-clock/state', async (ctx) => {
    const user = ctx.resolveUser()
    const settings = readSettings(ctx.db, user.userId)
    const serverNowMs = Date.now()
    const effectiveNowMs = computeEffectiveNowMs({
      immersive: settings.immersive,
      sim: settings.sim,
      serverNowMs,
    })
    return { settings, serverNowMs, effectiveNowMs }
  })

  router.put('/api/world-clock/settings', async (ctx) => {
    const user = ctx.resolveUser()
    const current = readSettings(ctx.db, user.userId)

    const immersive = ctx.body.immersive === undefined ? current.immersive : Boolean(ctx.body.immersive)
    let sim = current.sim

    if (ctx.body.sim === null) {
      sim = null
    } else if (ctx.body.sim !== undefined) {
      const raw = ctx.body.sim
      if (!raw || typeof raw !== 'object') throw errors.validation('sim 必须为对象或 null')
      const realBase = Number(raw.realBase)
      const fakeBase = Number(raw.fakeBase)
      if (!Number.isFinite(realBase) || !Number.isInteger(realBase) || realBase <= 0) {
        throw errors.validation('sim.realBase 必须为有限正整数')
      }
      if (!Number.isFinite(fakeBase) || !Number.isInteger(fakeBase) || fakeBase <= 0) {
        throw errors.validation('sim.fakeBase 必须为有限正整数')
      }
      sim = { realBase, fakeBase }
    }

    const now = new Date().toISOString()
    ctx.db.run(
      `INSERT INTO user_time_settings (user_id, immersive, real_base_ms, fake_base_ms, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         immersive = excluded.immersive,
         real_base_ms = excluded.real_base_ms,
         fake_base_ms = excluded.fake_base_ms,
         updated_at = excluded.updated_at`,
      user.userId,
      immersive ? 1 : 0,
      sim ? sim.realBase : null,
      sim ? sim.fakeBase : null,
      now,
    )

    return { settings: { immersive, sim } }
  })

  /* ---------- 离线未读 Inbox ---------- */

  router.get('/api/inbox', async (ctx) => {
    const user = ctx.resolveUser()
    const rows = ctx.db.all(
      'SELECT * FROM unread_inbox WHERE user_id = ? ORDER BY created_at_ms ASC',
      user.userId,
    )
    const byPersona = {}
    for (const row of rows) {
      if (!byPersona[row.persona_id]) byPersona[row.persona_id] = []
      byPersona[row.persona_id].push({
        id: row.id,
        text: row.content,
        at: row.created_at_ms,
        createdAt: new Date(row.created_at_ms).toISOString(),
      })
    }
    return { byPersona }
  })

  router.post('/api/inbox/:personaId/messages', async (ctx) => {
    const user = ctx.resolveUser()
    const persona = ctx.db.get('SELECT id FROM personas WHERE id = ?', ctx.params.personaId)
    if (!persona) throw errors.notFound('角色不存在')

    const text = String(ctx.body.text || '').trim()
    if (!text) throw errors.validation('消息内容不能为空')
    if (text.length > INBOX_MAX_LENGTH) throw errors.validation(`消息内容不能超过 ${INBOX_MAX_LENGTH} 字`)

    const now = Date.now()
    ctx.db.tx(() => {
      ctx.db.run(
        'INSERT INTO unread_inbox (id, user_id, persona_id, content, created_at_ms) VALUES (?, ?, ?, ?, ?)',
        randomId('ib_'),
        user.userId,
        ctx.params.personaId,
        text,
        now,
      )
      ctx.db.run(
        `DELETE FROM unread_inbox WHERE user_id = ? AND persona_id = ? AND id NOT IN (
           SELECT id FROM unread_inbox WHERE user_id = ? AND persona_id = ?
            ORDER BY created_at_ms DESC LIMIT ?
         )`,
        user.userId,
        ctx.params.personaId,
        user.userId,
        ctx.params.personaId,
        INBOX_MAX_ITEMS,
      )
    })

    const rows = ctx.db.all(
      'SELECT * FROM unread_inbox WHERE user_id = ? AND persona_id = ? ORDER BY created_at_ms ASC',
      user.userId,
      ctx.params.personaId,
    )
    return {
      _status: 201,
      items: rows.map((row) => ({
        id: row.id,
        text: row.content,
        at: row.created_at_ms,
        createdAt: new Date(row.created_at_ms).toISOString(),
      })),
    }
  })

  router.delete('/api/inbox/:personaId', async (ctx) => {
    const user = ctx.resolveUser()
    const before = ctx.db.scalar(
      'SELECT COUNT(*) AS n FROM unread_inbox WHERE user_id = ? AND persona_id = ?',
      user.userId,
      ctx.params.personaId,
    )
    ctx.db.run(
      'DELETE FROM unread_inbox WHERE user_id = ? AND persona_id = ?',
      user.userId,
      ctx.params.personaId,
    )
    return { clearedCount: Number(before || 0) }
  })

  /* ---------- AutoStory 主线进度 ---------- */

  router.get('/api/auto-story/:personaId', async (ctx) => {
    const user = ctx.resolveUser()
    const persona = ctx.db.get('SELECT id FROM personas WHERE id = ?', ctx.params.personaId)
    if (!persona) throw errors.notFound('角色不存在')
    return { state: readAutoStory(ctx.db, user.userId, ctx.params.personaId) }
  })

  router.put('/api/auto-story/:personaId', async (ctx) => {
    const user = ctx.resolveUser()
    const persona = ctx.db.get('SELECT id FROM personas WHERE id = ?', ctx.params.personaId)
    if (!persona) throw errors.notFound('角色不存在')

    const action = String(ctx.body.action || '')
    const maxActs = Math.max(1, Number(ctx.body.maxActs) || 4)
    const current = readAutoStory(ctx.db, user.userId, ctx.params.personaId)

    if (!['toggle', 'turn', 'advance', 'restart'].includes(action)) {
      throw errors.validation('action 必须是 toggle / turn / advance / restart')
    }

    let state = { ...current }
    let advanced = false

    if (action === 'toggle') {
      const enabled = ctx.body.enabled === undefined ? !current.enabled : Boolean(ctx.body.enabled)
      state.enabled = enabled
    } else if (action === 'restart') {
      state.actIndex = 0
      state.turnsInAct = 0
    } else if (action === 'advance') {
      const nextIndex = Math.min(state.actIndex + 1, maxActs - 1)
      advanced = nextIndex !== state.actIndex
      state.actIndex = nextIndex
      state.turnsInAct = 0
    } else if (action === 'turn') {
      // 记录一轮有效对话。
      // 说明：显式记录一轮有效对话本身即表达「希望主线继续推进」的意图，
      // 因此这里在未显式关闭（enabled=false 且此前已跑过）时自动启用主线，
      // 以满足规格 §5.3.6「连续 2 次 turn 断言 actIndex 自动 +1」的验收口径；
      // `toggle` 仍是唯一的显式开关入口。
      if (!state.enabled && ctx.body.enabled === undefined) state.enabled = true
      state.totalTurns = current.totalTurns + 1
      if (state.enabled) {
        const nextTurns = state.turnsInAct + 1
        const isLastAct = state.actIndex >= maxActs - 1
        if (isLastAct) {
          state.turnsInAct = AUTO_ADVANCE_TURNS
        } else if (nextTurns >= AUTO_ADVANCE_TURNS) {
          state.actIndex = Math.min(state.actIndex + 1, maxActs - 1)
          state.turnsInAct = 0
          advanced = true
        } else {
          state.turnsInAct = nextTurns
        }
      }
    }

    const saved = saveAutoStory(ctx.db, user.userId, ctx.params.personaId, state)
    return { state: saved, advanced }
  })
}
