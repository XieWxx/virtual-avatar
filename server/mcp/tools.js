// 6 个 MCP 工具完整实现与 JSON Schema 定义
//
// 全部工具严格按调用方（鉴权后的 MCP 客户端）身份读写数据：
// - 记忆只写当前 auth.userId 的行
// - 羁绊只改当前 auth.userId 的档案
// - 成就只解锁当前 auth.userId 的记录
// 绝不跨用户读写。

import { errors } from '../router.js'
import { computeSilentTurn, createInitialBondRecord, getEffectiveBondSchema, classifyBondEvent, BOND_EVENT_TYPES, BOND_METRIC_CATALOG, buildBondReactionSummary, validateBondReactionConsistency } from '../services/bondEngine.js'

function safeParse(value, fallback) {
  try { return JSON.parse(value || JSON.stringify(fallback)) } catch { return fallback }
}

function isValidCalendarDate(str) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return false
  const d = new Date(`${str}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === str
}
import { emit } from '../services/mcpEvents.js'
import { randomId } from '../middleware/auth.js'

const DELTA_MIN = -30
const DELTA_MAX = 30
const MEMORY_MAX_LENGTH = 200
const MEMORY_MAX_ITEMS = 80
const EVENT_LOG_KEEP = 16
const EVENT_LOG_DB_KEEP = 50

export const MCP_TOOLS = [
  {
    name: 'load_persona',
    description: '按 6 位短码或角色 ID 载入角色人设卡、编译后的系统指令、当前羁绊快照与私人记忆，供支持 MCP 的客户端装填上下文。',
    inputSchema: {
      type: 'object',
      required: ['code'],
      properties: {
        code: { type: 'string', description: '6位短码（不含0/O/1/I）或角色ID' },
      },
    },
  },
  {
    name: 'get_persona_state',
    description: '读取当前用户与某角色的实时羁绊状态（数值、心情、回合数、事件日志）、私人记忆与成就解锁情况。',
    inputSchema: {
      type: 'object',
      required: ['persona_id'],
      properties: {
        persona_id: { type: 'string' },
        include_expired: { type: 'boolean' },
      },
    },
  },
  {
    name: 'update_bond_metrics',
    description: '在对话结束后静默调整羁绊维度数值与心情。数值自动钳制在 [0,100]，单次增量限制在 [-30,+30]。',
    inputSchema: {
      type: 'object',
      required: ['persona_id', 'deltas', 'mood_tag', 'event_summary'],
      properties: {
        persona_id: { type: 'string' },
        deltas: {
          type: 'object',
          additionalProperties: { type: 'number', minimum: DELTA_MIN, maximum: DELTA_MAX },
        },
        mood_tag: { type: 'string', minLength: 1, maxLength: 40 },
        event_summary: { type: 'string', minLength: 1, maxLength: 120 },
        member_name: { type: 'string', maxLength: 40 },
        user_text: { type: 'string', maxLength: 2000, description: '本轮用户原话；提供后由服务端统一识别事件并结算' },
        event_type: { type: 'string', enum: ['insult', 'cold', 'dismiss', 'comfort', 'confide', 'commit', 'mention_other', 'discipline', 'praise', 'apologize', 'gift', 'leave', 'routine'] },
      },
    },
  },
  {
    name: 'save_persona_memory',
    description: '把一条重要记忆写入当前用户的私人记忆本（最多 200 字，上限 80 条）。',
    inputSchema: {
      type: 'object',
      required: ['persona_id', 'summary'],
      properties: {
        persona_id: { type: 'string' },
        summary: { type: 'string', minLength: 1, maxLength: MEMORY_MAX_LENGTH },
        member_name: { type: 'string', maxLength: 40 },
        layer: { type: 'string', enum: ['core', 'situational'] },
        category: { type: 'string', enum: ['general', 'call', 'diet', 'promise', 'date', 'taboo'] },
        fields: { type: 'object' },
        keywords: { type: 'array', items: { type: 'string' } },
        expires_at: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      },
    },
  },
  {
    name: 'get_sticker',
    description: '按情绪取角色表情包/贴纸，含文案与图片地址。',
    inputSchema: {
      type: 'object',
      required: ['persona_id', 'mood'],
      properties: {
        persona_id: { type: 'string' },
        mood: { type: 'string', minLength: 1, maxLength: 32 },
      },
    },
  },
  {
    name: 'unlock_achievement',
    description: '为当前用户点亮某个成就定格（幂等；已解锁不覆盖时间戳）。',
    inputSchema: {
      type: 'object',
      required: ['persona_id', 'achievement_id', 'quote', 'monologue'],
      properties: {
        persona_id: { type: 'string' },
        achievement_id: { type: 'string' },
        quote: { type: 'string', minLength: 1, maxLength: 300 },
        monologue: { type: 'string', minLength: 1, maxLength: 400 },
      },
    },
  },
]

/* ---------------- 内部工具函数 ---------------- */

function parseProfile(row) {
  try {
    return JSON.parse(row.profile_json)
  } catch {
    return {}
  }
}

function loadCharacter(db, personaId) {
  const row = db.get('SELECT * FROM personas WHERE id = ?', personaId)
  if (!row) return null
  return { id: row.id, row, ...parseProfile(row) }
}

function shortCodeOf(db, personaId) {
  const row = db.get('SELECT code FROM short_codes WHERE persona_id = ?', personaId)
  return row?.code || ''
}

function ensureBond(db, userId, personaId) {
  const existing = db.get('SELECT * FROM user_bonds WHERE user_id = ? AND persona_id = ?', userId, personaId)
  if (existing) {
    const character = loadCharacter(db, personaId)
    if (!character) return existing
    const initial = createInitialBondRecord(character, userId)
    let metrics = {}
    let memberMetrics = {}
    try { metrics = JSON.parse(existing.metrics_json) } catch { metrics = {} }
    try { memberMetrics = JSON.parse(existing.member_metrics_json) } catch { memberMetrics = {} }
    const mergedMetrics = { ...initial.metrics, ...metrics }
    const mergedMembers = { ...initial.memberMetrics }
    for (const [name, values] of Object.entries(memberMetrics || {})) mergedMembers[name] = { ...(initial.memberMetrics[name] || {}), ...values }
    for (const [name, values] of Object.entries(initial.memberMetrics || {})) mergedMembers[name] = { ...(mergedMembers[name] || {}), ...values }
    if (JSON.stringify(mergedMetrics) !== existing.metrics_json || JSON.stringify(mergedMembers) !== existing.member_metrics_json) {
      db.run('UPDATE user_bonds SET metrics_json = ?, member_metrics_json = ?, updated_at = ? WHERE id = ?', JSON.stringify(mergedMetrics), JSON.stringify(mergedMembers), new Date().toISOString(), existing.id)
      return db.get('SELECT * FROM user_bonds WHERE id = ?', existing.id)
    }
    return existing
  }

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

function bondSnapshot(db, bond) {
  let metrics = {}
  let memberMetrics = {}
  try { metrics = JSON.parse(bond.metrics_json) } catch { metrics = {} }
  try { memberMetrics = JSON.parse(bond.member_metrics_json) } catch { memberMetrics = {} }
  const logs = db.all(
    'SELECT member_name, deltas_json, note, source, display_time FROM bond_event_logs WHERE bond_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?',
    bond.id,
    EVENT_LOG_KEEP,
  ).map((l) => {
    let deltas = {}
    try { deltas = JSON.parse(l.deltas_json) } catch { deltas = {} }
    return {
      time: l.display_time,
      source: l.source,
      memberName: l.member_name,
      deltas,
      note: l.note,
    }
  })
  return {
    userId: bond.user_id,
    personaId: bond.persona_id,
    metrics,
    memberMetrics,
    moodTag: bond.mood_tag,
    turnCount: bond.turn_count,
    eventLogs: logs,
    updatedAt: bond.updated_at,
  }
}

function memoriesOf(db, userId, personaId, includeExpired = false) {
  return db.all(
    'SELECT * FROM private_memories WHERE user_id = ? AND persona_id = ? ORDER BY updated_at DESC, created_at DESC',
    userId,
    personaId,
  ).filter(row => includeExpired || row.layer !== 'situational' || !row.expires_at || row.expires_at >= new Date().toISOString().slice(0, 10)).map((row) => ({
    layer: row.layer, category: row.category, fields: safeParse(row.fields_json, {}), keywords: safeParse(row.keywords_json, []), expiresAt: row.expires_at,
    id: row.id,
    content: row.content,
    memberName: row.member_name,
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }))
}

function seedMemoriesIfNeeded(db, userId, personaId) {
  const bond = ensureBond(db, userId, personaId)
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

/** 角色对当前用户是否可读（已过审或是本人创作） */
function canAccessPersona(db, row, userId) {
  if (row.visibility === 'private' && !(userId && row.author_user_id === userId)) return false
  if (row.audit_status === 'approved') return true
  return Boolean(userId && row.author_user_id === userId)
}

/* ---------------- 工具实现 ---------------- */

export async function callTool(name, args, ctx) {
  const db = ctx.db
  const userId = ctx.auth.userId

  switch (name) {
    case 'load_persona': {
      const raw = String(args?.code || '').trim()
      if (!raw) throw new Error('缺少参数 code')

      let row = null
      const upper = raw.toUpperCase()
      if (/^[A-HJ-NP-Z2-9]{6}$/.test(upper)) {
        row = db.get(
          `SELECT p.* FROM short_codes s JOIN personas p ON p.id = s.persona_id WHERE s.code = ?`,
          upper,
        )
      }
      if (!row) {
        row = db.get('SELECT * FROM personas WHERE id = ?', raw)
      }
      if (!row) throw new Error(`未找到角色：${raw}`)
      if (!canAccessPersona(db, row, userId)) throw new Error(`角色尚未过审：${raw}`)

      const now = new Date().toISOString()
      db.run('UPDATE personas SET uses_count = uses_count + 1, updated_at = ? WHERE id = ?', now, row.id)
      db.run(
        'UPDATE mcp_connections SET last_persona_id = ?, last_seen_at = ?, updated_at = ? WHERE user_id = ?',
        row.id,
        now,
        now,
        userId,
      )

      const profile = parseProfile(row)
      const bond = ensureBond(db, userId, row.id)
      const { privateMemories, private_memories, socialLinks, social_links, ...safeProfile } = profile

      return {
        persona: {
          id: row.id,
          name: row.name,
          age: row.age,
          category: row.category,
          playMode: row.play_mode,
          typeLabel: row.type_label,
          identity: row.identity,
          catchphrase: row.catchphrase,
          coverImage: row.cover_image,
          grad: row.grad,
          shortCode: shortCodeOf(db, row.id),
          compiledPrompt: safeProfile.compiledPrompt || '',
          bondReactionSummary: buildBondReactionSummary({ ...safeProfile, id: row.id }),
          bondReactionWarnings: validateBondReactionConsistency({ ...safeProfile, id: row.id }),
        },
        userPersona: (() => { const r = db.get('SELECT * FROM user_personas WHERE user_id=? AND is_default=1 AND deleted_at IS NULL', userId); return r ? { id:r.id,name:r.name,callName:r.call_name,gender:r.gender,pronouns:r.pronouns,bio:r.bio,relationshipPreferences:JSON.parse(r.relationship_preferences_json||'[]') } : null })(),
        lorebooks: db.all("SELECT l.* FROM persona_lorebooks p JOIN lorebooks l ON l.id=p.lorebook_id WHERE p.persona_id=? AND l.deleted_at IS NULL AND (l.owner_user_id=? OR l.visibility!='private') AND (? IS NULL OR ? = '' OR p.owner_user_id=?) ORDER BY p.position",row.id,userId,row.author_user_id,row.author_user_id,row.author_user_id).map(l=>({id:l.id,title:l.title,entries:db.all('SELECT * FROM lorebook_entries WHERE lorebook_id=? ORDER BY sort_order',l.id).map(e=>({title:e.title,keywords:JSON.parse(e.keywords_json||'[]'),content:e.content,enabled:Boolean(e.enabled)}))})),
        rulebooks: db.all("SELECT r.* FROM persona_rulebooks p JOIN rulebooks r ON r.id=p.rulebook_id WHERE p.persona_id=? AND r.deleted_at IS NULL AND (r.owner_user_id=? OR r.visibility!='private') AND (? IS NULL OR ? = '' OR p.owner_user_id=?) ORDER BY p.position",row.id,userId,row.author_user_id,row.author_user_id,row.author_user_id).map(r=>({id:r.id,title:r.title,rules:JSON.parse(r.rules_json||'{}'),generationHints:JSON.parse(r.generation_hints_json||'{}')})),
        generationHints: safeProfile.generationHints || {},
        bond: bond ? bondSnapshot(db, bond) : null,
        memories: memoriesOf(db, userId, row.id),
        stickers: safeProfile.stickers || [],
      }
    }

    case 'get_persona_state': {
      const personaId = String(args?.persona_id || '').trim()
      if (!personaId) throw new Error('缺少参数 persona_id')

      const row = db.get('SELECT * FROM personas WHERE id = ?', personaId)
      if (!row) throw new Error(`角色不存在：${personaId}`)
      if (!canAccessPersona(db, row, userId)) throw new Error(`角色尚未过审：${personaId}`)

      const bond = seedMemoriesIfNeeded(db, userId, personaId)
      const profile = parseProfile(row)
      const allAchievements = Array.isArray(profile.achievements) ? profile.achievements : []
      const unlockedRows = db.all(
        'SELECT * FROM user_achievements WHERE user_id = ? AND persona_id = ?',
        userId,
        personaId,
      )
      const unlockedIds = new Set(unlockedRows.map((r) => r.achievement_id))

      return {
        personaId,
        personaName: row.name,
        metrics: bond ? bondSnapshot(db, bond).metrics : {},
        memberMetrics: bond ? bondSnapshot(db, bond).memberMetrics : {},
        moodTag: bond?.mood_tag || '',
        turnCount: bond?.turn_count || 0,
        eventLogs: bond ? bondSnapshot(db, bond).eventLogs : [],
        memories: memoriesOf(db, userId, personaId, args?.include_expired === true),
        achievements: allAchievements.map((ach) => ({
          id: ach.id,
          title: ach.title,
          rarity: ach.rarity,
          condition: ach.condition,
          unlocked: unlockedIds.has(ach.id),
        })),
        unlockedAchievementIds: [...unlockedIds],
      }
    }

    case 'update_bond_metrics': {
      const personaId = String(args?.persona_id || '').trim()
      const deltas = args?.deltas
      const moodTag = String(args?.mood_tag || '').trim()
      const eventSummary = String(args?.event_summary || '').trim()
      const memberName = String(args?.member_name || '').trim()
      const userText = args?.user_text === undefined ? '' : String(args.user_text || '').trim()
      const eventType = args?.event_type ? String(args.event_type).trim() : ''

      if (!personaId) throw new Error('缺少参数 persona_id')
      if (!deltas || typeof deltas !== 'object' || Array.isArray(deltas)) throw new Error('deltas 必须是对象')
      if (!moodTag) throw new Error('缺少参数 mood_tag')
      if (!eventSummary) throw new Error('缺少参数 event_summary')
      if (moodTag.length > 40) throw new Error('mood_tag 不能超过 40 字')
      if (eventSummary.length > 120) throw new Error('event_summary 不能超过 120 字')
      if (eventType && !BOND_EVENT_TYPES[eventType]) throw errors.validation(`event_type 无效：${eventType}；必须是 ${Object.keys(BOND_EVENT_TYPES).join(', ')}`)
      if (!userText && !eventType) throw errors.metricDeviation('旧版直写调用已停用：必须提供 user_text 或 event_type，由服务端决定羁绊增量')

      const row = db.get('SELECT * FROM personas WHERE id = ?', personaId)
      if (!row) throw new Error(`角色不存在：${personaId}`)
      if (!canAccessPersona(db, row, userId)) throw new Error(`角色尚未过审：${personaId}`)

      const character = loadCharacter(db, personaId)
      const schema = getEffectiveBondSchema(character)
      const allowed = new Set(BOND_METRIC_CATALOG.map((m) => m.key).concat(schema.map((m) => m.key)))
      if (!allowed.size) throw new Error('该角色未启用任何羁绊维度')

      const bond = ensureBond(db, userId, personaId)
      if (!bond) throw new Error('羁绊档案初始化失败')
      let metrics = {}
      let memberMetrics = {}
      try { metrics = JSON.parse(bond.metrics_json) } catch { metrics = {} }
      try { memberMetrics = JSON.parse(bond.member_metrics_json) } catch { memberMetrics = {} }

      let authoritative = null
      if (userText || eventType) {
        authoritative = computeSilentTurn({
          character: { ...character, bondReactions: character.bondReactions },
          schema,
          current: { metrics, memberMetrics, moodTag: bond.mood_tag },
          userText,
          memberName,
          eventType,
        })
        const supplied = {}
        for (const [key, rawValue] of Object.entries(deltas)) {
          const num = Number(rawValue)
          if (!Number.isFinite(num)) throw new Error(`维度 ${key} 的增量必须是数字`)
          supplied[key] = Math.trunc(num)
        }
        const compareKeys = new Set([...Object.keys(supplied), ...Object.keys(authoritative.deltas)])
        for (const key of compareKeys) {
          const actual = Number(authoritative.deltas[key] || 0)
          const proposed = Number(supplied[key] || 0)
          if (actual && proposed && Math.sign(actual) !== Math.sign(proposed)) {
            throw errors.metricDeviation(`维度 ${key} 的增量方向与服务端结算冲突`)
          }
          if (Math.abs(proposed - actual) > 15) {
            throw errors.metricDeviation(`维度 ${key} 的增量偏离服务端结算超过 15（服务端 ${actual}，提交 ${proposed}）`)
          }
        }
      }

      // 校验并归一化 deltas
      const normalized = {}
      const sourceDeltas = authoritative ? authoritative.deltas : deltas
      for (const [key, rawValue] of Object.entries(sourceDeltas)) {
        if (!allowed.has(key)) {
          throw new Error(`维度 ${key} 不在角色启用集合 [${[...allowed].join(', ')}] 内`)
        }
        const num = Number(rawValue)
        if (!Number.isFinite(num)) throw new Error(`维度 ${key} 的增量必须是数字`)
        const intValue = Math.trunc(num)
        if (intValue < DELTA_MIN || intValue > DELTA_MAX) {
          throw new Error(`维度 ${key} 的单次增量必须在 [${DELTA_MIN}, ${DELTA_MAX}] 之间（收到 ${intValue}）`)
        }
        if (intValue !== 0) normalized[key] = intValue
      }

      const clamp = (v) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)))
      const nextMetrics = { ...metrics }
      for (const [key, delta] of Object.entries(normalized)) {
        nextMetrics[key] = clamp((nextMetrics[key] ?? 50) + delta)
      }

      const nextMemberMetrics = { ...memberMetrics }
      const isGroup = Array.isArray(character.groupCast) && character.groupCast.length > 0
      if (isGroup && memberName && nextMemberMetrics[memberName]) {
        const updatedM = { ...nextMemberMetrics[memberName] }
        for (const [key, delta] of Object.entries(normalized)) {
          updatedM[key] = clamp((updatedM[key] ?? 50) + delta)
        }
        nextMemberMetrics[memberName] = updatedM
        // 同场未点名成员轻微嫉妒联动（与前端规则一致）
        if (allowed.has('jealousy') && ((normalized.love || 0) > 0 || (normalized.intimacy || 0) > 2)) {
          for (const member of character.groupCast) {
            if (member.name !== memberName && nextMemberMetrics[member.name]) {
              nextMemberMetrics[member.name] = {
                ...nextMemberMetrics[member.name],
                jealousy: clamp((nextMemberMetrics[member.name].jealousy ?? 40) + 3),
              }
            }
          }
        }
      }

      const now = new Date()
      const nowIso = now.toISOString()
      const displayTime = now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      const clientName = ctx.clientName || 'MCP Client'

      db.tx(() => {
        db.run(
          `UPDATE user_bonds SET metrics_json = ?, member_metrics_json = ?, mood_tag = ?, turn_count = turn_count + 1, updated_at = ?
           WHERE id = ?`,
          JSON.stringify(nextMetrics),
          JSON.stringify(nextMemberMetrics),
          authoritative?.moodTag || moodTag,
          nowIso,
          bond.id,
        )
        db.run(
          `INSERT INTO bond_event_logs (id, bond_id, member_name, deltas_json, note, source, display_time, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          randomId('bl_'),
          bond.id,
          memberName,
          JSON.stringify(normalized),
          authoritative?.reason || eventSummary,
          `MCP · ${clientName}`,
          displayTime,
          nowIso,
        )
        db.run(
          `DELETE FROM bond_event_logs WHERE bond_id = ? AND id NOT IN (
             SELECT id FROM bond_event_logs WHERE bond_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?
           )`,
          bond.id,
          bond.id,
          EVENT_LOG_DB_KEEP,
        )
      })

      emit(userId, 'bond_updated', {
        personaId,
        metrics: nextMetrics,
        memberMetrics: nextMemberMetrics,
        moodTag: authoritative?.moodTag || moodTag,
        eventType: authoritative?.eventType || classifyBondEvent('', eventType),
        turnCount: bond.turn_count + 1,
      })

      return {
        personaId,
        metrics: nextMetrics,
        memberMetrics: nextMemberMetrics,
        appliedDeltas: normalized,
          moodTag: authoritative?.moodTag || moodTag,
        turnCount: bond.turn_count + 1,
      }
    }

    case 'save_persona_memory': {
      const personaId = String(args?.persona_id || '').trim()
      const summary = String(args?.summary || '').trim().slice(0, MEMORY_MAX_LENGTH)
      const memberName = String(args?.member_name || '').trim().slice(0, 40)

      if (!personaId) throw new Error('缺少参数 persona_id')
      if (!summary) throw new Error('缺少参数 summary')

      const row = db.get('SELECT * FROM personas WHERE id = ?', personaId)
      if (!row) throw new Error(`角色不存在：${personaId}`)
      if (!canAccessPersona(db, row, userId)) throw new Error(`角色尚未过审：${personaId}`)

      const layer = args?.layer ?? 'core', category = args?.category ?? 'general', fields = args?.fields ?? {}, keywords = args?.keywords ?? [], expiresAt = args?.expires_at ?? ''
      if (!['core','situational'].includes(layer) || !['general','call','diet','promise','date','taboo'].includes(category)) throw new Error('记忆分类无效')
      if (!fields || typeof fields !== 'object' || Array.isArray(fields) || JSON.stringify(fields).length > 1000 || !Array.isArray(keywords) || keywords.length > 10 || keywords.some(x => typeof x !== 'string' || x.length > 24) || typeof expiresAt !== 'string' || (expiresAt && !isValidCalendarDate(expiresAt))) throw new Error('记忆字段无效')
      seedMemoriesIfNeeded(db, userId, personaId)

      // 幂等去重：跳过内容完全相同的最近项
      const duplicate = db.get(
        `SELECT id FROM private_memories WHERE user_id = ? AND persona_id = ? AND content = ?
          ORDER BY updated_at DESC LIMIT 1`,
        userId,
        personaId,
        summary,
      )
      if (duplicate) {
        const totalCount = Number(db.scalar(
          'SELECT COUNT(*) AS n FROM private_memories WHERE user_id = ? AND persona_id = ?',
          userId,
          personaId,
        ) || 0)
        return {
          saved: true,
          duplicate: true,
          memory: { id: duplicate.id, content: summary, memberName, source: 'mcp', createdAt: null },
          totalCount,
        }
      }

      const now = new Date().toISOString()
      const id = randomId('mem_')
      db.tx(() => {
        db.run(
          `INSERT INTO private_memories (id, user_id, persona_id, member_name, content, source, layer, category, fields_json, keywords_json, expires_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'mcp', ?, ?, ?, ?, ?, ?, ?)`,
          id,
          userId,
          personaId,
          memberName,
          summary,
          layer, category, JSON.stringify(fields), JSON.stringify(keywords), expiresAt,
          now,
          now,
        )
        db.run(
          `DELETE FROM private_memories WHERE user_id = ? AND persona_id = ? AND id NOT IN (
             SELECT id FROM private_memories WHERE user_id = ? AND persona_id = ?
              ORDER BY updated_at DESC, created_at DESC LIMIT ?
           )`,
          userId,
          personaId,
          userId,
          personaId,
          MEMORY_MAX_ITEMS,
        )
      })

      const totalCount = Number(db.scalar(
        'SELECT COUNT(*) AS n FROM private_memories WHERE user_id = ? AND persona_id = ?',
        userId,
        personaId,
      ) || 0)

      emit(userId, 'memory_saved', { personaId, memoryId: id, content: summary })

      return {
        saved: true,
        memory: { id, content: summary, memberName, source: 'mcp', createdAt: now },
        totalCount,
      }
    }

    case 'get_sticker': {
      const personaId = String(args?.persona_id || '').trim()
      const mood = String(args?.mood || '').trim()
      if (!personaId) throw new Error('缺少参数 persona_id')
      if (!mood) throw new Error('缺少参数 mood')

      const row = db.get('SELECT * FROM personas WHERE id = ?', personaId)
      if (!row) throw new Error(`角色不存在：${personaId}`)
      if (!canAccessPersona(db, row, userId)) throw new Error(`角色尚未过审：${personaId}`)

      const profile = parseProfile(row)
      const stickers = Array.isArray(profile.stickers) ? profile.stickers : []
      if (!stickers.length) throw new Error('该角色没有可用表情包')

      const lower = mood.toLowerCase()
      const exact = stickers.find((s) => String(s.mood || '').toLowerCase() === lower)
      const semantic = exact || stickers.find((s) => String(s.label || '').toLowerCase().includes(lower))
      const chosen = semantic || stickers[0]

      const imageUrl = row.cover_image || row.grad || ''

      return {
        personaId,
        personaName: row.name,
        mood: chosen.mood || mood,
        sticker: {
          id: chosen.id || '',
          label: chosen.label || '',
          caption: chosen.caption || '',
          mood: chosen.mood || mood,
          imageUrl,
        },
      }
    }

    case 'unlock_achievement': {
      const personaId = String(args?.persona_id || '').trim()
      const achievementId = String(args?.achievement_id || '').trim()
      const quote = String(args?.quote || '').trim()
      const monologue = String(args?.monologue || '').trim()
      if (!personaId) throw new Error('缺少参数 persona_id')
      if (!achievementId) throw new Error('缺少参数 achievement_id')
      if (!quote) throw new Error('缺少参数 quote')
      if (!monologue) throw new Error('缺少参数 monologue')
      if (quote.length > 300) throw new Error('quote 不能超过 300 字')
      if (monologue.length > 400) throw new Error('monologue 不能超过 400 字')

      const row = db.get('SELECT * FROM personas WHERE id = ?', personaId)
      if (!row) throw new Error(`角色不存在：${personaId}`)
      if (!canAccessPersona(db, row, userId)) throw new Error(`角色尚未过审：${personaId}`)

      const profile = parseProfile(row)
      const achievements = Array.isArray(profile.achievements) ? profile.achievements : []
      const normalizedId = achievementId.replace(/_/g, '-')
      const target = achievements.find((a) => a && (a.id === achievementId || a.id === normalizedId))
      if (!target) throw new Error(`成就 ${achievementId} 不属于角色 ${personaId}`)

      const existing = db.get(
        'SELECT * FROM user_achievements WHERE user_id = ? AND achievement_id = ?',
        userId,
        target.id,
      )
      if (existing) {
        return {
          unlocked: true,
          alreadyUnlocked: true,
          achievement: {
            id: existing.achievement_id,
            title: target.title || '',
            rarity: target.rarity || '',
            quote: existing.quote,
            monologue: existing.monologue,
            client: existing.client_name,
            unlockedAt: existing.unlocked_at,
          },
        }
      }

      const connection = db.get('SELECT * FROM mcp_connections WHERE user_id = ?', userId)
      const clientName = connection?.last_client_name || ctx.clientName || 'MCP Client'
      const now = new Date().toISOString()
      db.run(
        `INSERT INTO user_achievements (id, user_id, persona_id, achievement_id, client_name, quote, monologue, unlocked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        randomId('ua_'),
        userId,
        personaId,
        target.id,
        clientName,
        quote,
        monologue,
        now,
      )

      emit(userId, 'achievement_unlocked', { personaId, achievementId: target.id, quote })

      return {
        unlocked: true,
        alreadyUnlocked: false,
        achievement: {
          id: target.id,
          title: target.title || '',
          rarity: target.rarity || '',
          quote,
          monologue,
          client: clientName,
          unlockedAt: now,
        },
      }
    }

    default:
      throw errors.notFound(`未知工具：${name}`)
  }
}

export { computeSilentTurn }
