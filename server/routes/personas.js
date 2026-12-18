// 官方/广场角色查询、工坊发布 CRUD、点赞/收藏/领用、短码反查、封面上传、举报
//
// 安全红线（公开域）：任何返回都绝不含 private_memories、他人 user_bonds、作者 social_links。

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { errors, HttpError } from '../router.js'
import { createPersonaSnapshot, replacePersonaAssets } from './assets.js'
import { getPublicConfig, randomId } from '../middleware/auth.js'
import { assignShortCode, isValidShortCode } from '../services/shortCode.js'
import { REPORT_REASON_TYPES, isAllowedCoverImage, precheckPersona } from '../services/moderation.js'
import { RULES, consume } from '../middleware/rateLimit.js'
import { BOND_METRIC_CATALOG } from '../services/bondEngine.js'
import { requireHumanVerification } from '../services/turnstile.js'

const MAX_LIMIT = 100
const DEFAULT_LIMIT = 50
const MAX_NAME_LENGTH = 24
const MAX_DETAIL_LENGTH = 500
const UPLOAD_BODY_LIMIT = 3 * 1024 * 1024
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024

function validateBondReactionDeltas(reactions, bondSchema = []) {
  const allowed = new Set([
    ...BOND_METRIC_CATALOG.map(metric => metric.key),
    ...(Array.isArray(bondSchema) ? bondSchema.map(metric => metric?.key).filter(Boolean) : []),
  ])
  for (const [eventType, reaction] of Object.entries(reactions || {})) {
    const entries = eventType === 'keywords'
      ? Object.entries(reaction || {}).flatMap(([word, config]) => [[`keywords.${word}`, config]])
      : [[eventType, reaction]]
    for (const [entryName, entry] of entries) {
      if (eventType === 'keywords' && !String(entryName.slice('keywords.'.length)).trim()) {
        throw errors.validation('反应表 keywords 的敏感词不能为空')
      }
      for (const [key, value] of Object.entries(entry?.deltas || {})) {
        if (!allowed.has(key)) throw errors.validation(`反应表 ${entryName}.${key} 不是标准或角色自定义维度`)
        const num = Number(value)
        if (!Number.isInteger(num) || num < -30 || num > 30) throw errors.validation(`反应表 ${entryName}.${key} 增量必须是整数且在 [-30, 30] 内`)
      }
    }
  }
}

/** 公开卡片字段（前端卡片所需 + 短码 + 计数），绝不包含私人记忆与作者社媒 */
export function toPublicCard(row, shortCode, reaction = {}) {
  const profile = parseProfile(row)
  const tags = cleanTags(profile.tags)
  const prompt = typeof profile.compiledPrompt === 'string' && profile.compiledPrompt.trim()
    ? profile.compiledPrompt
    : [row.identity, profile.desc, profile.personality, profile.rules, profile.worldviewDetails].filter(value => typeof value === 'string').join('\n')
  const chars = prompt.length
  const cjkCount = (prompt.match(/[\u3400-\u9fff]/g) || []).length
  const estimatedTokens = Math.ceil(cjkCount * 1.45 + (chars - cjkCount) * 0.38)
  const featureBadges = ['可酒馆导入']
  const hasContent = value => Array.isArray(value) ? value.length > 0 : (typeof value === 'string' ? value.trim().length > 0 : Boolean(value && typeof value === 'object' && Object.keys(value).length))
  if (hasContent(profile.exampleDialogues)) featureBadges.push('含示例对话')
  if (hasContent(profile.storyStarters)) featureBadges.push('含开场建议')
  if (hasContent(profile.memories)) featureBadges.push('含记忆包')
  if ([profile.lorebook, profile.worldviewDetails, profile.clues].some(hasContent)) featureBadges.push('含世界书')
  if ([profile.bondSchema, profile.bondReactions].some(hasContent)) featureBadges.push('含规则表')
  return {
    visibility: row.visibility || 'public',
    tags, promptStats: { chars, estimatedTokens, tier: estimatedTokens <= 800 ? '轻量' : estimatedTokens <= 1800 ? '标准' : '精修长卡' }, featureBadges,
    id: row.id,
    name: row.name,
    age: row.age,
    category: row.category,
    playMode: row.play_mode,
    typeLabel: row.type_label,
    identity: row.identity,
    catchphrase: row.catchphrase,
    catch: row.catchphrase,
    coverImage: row.cover_image,
    isCustomCover: Boolean(row.is_custom_cover),
    grad: row.grad,
    sourceType: row.source_type,
    authorName: row.author_name,
    shortCode: shortCode || '',
    likesCount: row.likes_count,
    savesCount: row.saves_count,
    usesCount: row.uses_count,
    likedByMe: Boolean(reaction.likedByMe),
    savedByMe: Boolean(reaction.savedByMe),
    publishedAt: row.published_at,
  }
}

function cleanTags(tags) {
  return [...new Set((Array.isArray(tags) ? tags : []).filter(tag => typeof tag === 'string').map(tag => tag.trim()).filter(Boolean).map(tag => tag.slice(0, 24)))].slice(0, 10)
}

function parseProfile(row) {
  try {
    return JSON.parse(row.profile_json)
  } catch {
    return {}
  }
}

/** 组装详情对象：完整 profile_json 展开 + 短码 + 计数 */
export function toPublicPersona(row, shortCode, reaction = {}) {
  const profile = parseProfile(row)
  const { promptStats, featureBadges } = toPublicCard(row, shortCode, reaction)
  const { privateMemories, private_memories, socialLinks, social_links, ...safeProfile } = profile
  return {
    id: row.id,
    name: row.name,
    age: row.age,
    category: row.category,
    playMode: row.play_mode,
    typeLabel: row.type_label,
    identity: row.identity,
    catchphrase: row.catchphrase,
    catch: row.catchphrase,
    coverImage: row.cover_image,
    isCustomCover: Boolean(row.is_custom_cover),
    grad: row.grad,
    sourceType: row.source_type,
    authorName: row.author_name,
    shortCode: shortCode || '',
    likesCount: row.likes_count,
    savesCount: row.saves_count,
    usesCount: row.uses_count,
    likedByMe: Boolean(reaction.likedByMe),
    savedByMe: Boolean(reaction.savedByMe),
    publishedAt: row.published_at,
    auditStatus: row.audit_status,
    ...safeProfile,
    visibility: row.visibility || 'public',
    tags: cleanTags(profile.tags),
    promptStats,
    featureBadges,
  }
}

export function hydratePersonaAssets(db, persona, viewerUserId = '') {
  const id = persona.id
  const authorUserId = db.get('SELECT author_user_id FROM personas WHERE id = ?', id)?.author_user_id ?? null
  persona.attachedLorebooks = db.all("SELECT l.* FROM persona_lorebooks p JOIN lorebooks l ON l.id=p.lorebook_id WHERE p.persona_id=? AND l.deleted_at IS NULL AND (l.owner_user_id=? OR (l.visibility='public' AND l.audit_status='approved')) AND (? IS NULL OR ? = '' OR p.owner_user_id=?) ORDER BY p.position", id, viewerUserId, authorUserId, authorUserId, authorUserId).map(l => ({ id:l.id, title:l.title, description:l.description, visibility:l.visibility, entries:db.all('SELECT * FROM lorebook_entries WHERE lorebook_id=? ORDER BY sort_order',l.id).map(e => ({ id:e.id,title:e.title,keywords:JSON.parse(e.keywords_json||'[]'),content:e.content,enabled:Boolean(e.enabled),priority:e.priority,sortOrder:e.sort_order,triggerCondition:JSON.parse(e.trigger_condition_json||'{}') })) }))
  persona.lorebooks = persona.attachedLorebooks
  persona.lorebookIds = persona.lorebooks.map(x => x.id)
  persona.attachedRulebooks = db.all("SELECT r.* FROM persona_rulebooks p JOIN rulebooks r ON r.id=p.rulebook_id WHERE p.persona_id=? AND r.deleted_at IS NULL AND (r.owner_user_id=? OR (r.visibility='public' AND r.audit_status='approved')) AND (? IS NULL OR ? = '' OR p.owner_user_id=?) ORDER BY p.position",id,viewerUserId,authorUserId,authorUserId,authorUserId).map(r => ({ id:r.id,title:r.title,rules:JSON.parse(r.rules_json||'{}'),generationHints:JSON.parse(r.generation_hints_json||'{}') }))
  persona.rulebooks = persona.attachedRulebooks
  persona.rulebookIds = persona.rulebooks.map(x => x.id)
  if (persona.lorebookIds.length && !persona.featureBadges.includes('含世界书')) persona.featureBadges.push('含世界书')
  if (persona.rulebookIds.length && !persona.featureBadges.includes('含规则表')) persona.featureBadges.push('含规则表')
  return persona
}

function publicCardWithAssets(db, row, code, reaction, viewerUserId) {
  const card = toPublicCard(row, code, reaction)
  if (db.get("SELECT 1 FROM persona_lorebooks p JOIN lorebooks l ON l.id=p.lorebook_id WHERE p.persona_id=? AND l.deleted_at IS NULL AND (l.owner_user_id=? OR (l.visibility='public' AND l.audit_status='approved')) AND (? IS NULL OR ? = '' OR p.owner_user_id=?) LIMIT 1",row.id,viewerUserId||'',row.author_user_id,row.author_user_id,row.author_user_id) && !card.featureBadges.includes('含世界书')) card.featureBadges.push('含世界书')
  if (db.get("SELECT 1 FROM persona_rulebooks p JOIN rulebooks r ON r.id=p.rulebook_id WHERE p.persona_id=? AND r.deleted_at IS NULL AND (r.owner_user_id=? OR (r.visibility='public' AND r.audit_status='approved')) AND (? IS NULL OR ? = '' OR p.owner_user_id=?) LIMIT 1",row.id,viewerUserId||'',row.author_user_id,row.author_user_id,row.author_user_id) && !card.featureBadges.includes('含规则表')) card.featureBadges.push('含规则表')
  return card
}

function shortCodeOf(db, personaId) {
  const row = db.get('SELECT code FROM short_codes WHERE persona_id = ?', personaId)
  return row?.code || ''
}

function assertPersonaVisible(row, user) {
  if ((row.audit_status !== 'approved' || row.visibility === 'private') && row.author_user_id !== user?.userId && user?.role !== 'admin') {
    throw errors.notFound('角色不存在')
  }
}

function reactionOf(db, userId, personaId) {
  if (!userId) return { likedByMe: false, savedByMe: false }
  const rows = db.all(
    'SELECT reaction_type FROM persona_reactions WHERE user_id = ? AND persona_id = ?',
    userId,
    personaId,
  )
  return {
    likedByMe: rows.some((r) => r.reaction_type === 'like'),
    savedByMe: rows.some((r) => r.reaction_type === 'save'),
  }
}

export function registerPersonaRoutes(router) {
  /* ---------- 1. 公开广场列表 ---------- */

  router.get('/api/personas', async (ctx) => {
    const tab = String(ctx.query.tab || 'all')
    const category = String(ctx.query.category || '').trim()
    const playMode = String(ctx.query.playMode || '').trim()
    const sort = String(ctx.query.sort || 'hot')
    const q = String(ctx.query.q || '').trim()
    const limit = Math.min(MAX_LIMIT, Math.max(1, Number(ctx.query.limit) || DEFAULT_LIMIT))
    const offset = Math.max(0, Number(ctx.query.offset) || 0)
    const includeTags = String(ctx.query.includeTags || '').split(',').map(tag => tag.trim()).filter(Boolean)
    const excludeTags = String(ctx.query.excludeTags || '').split(',').map(tag => tag.trim()).filter(Boolean)
    const afterId = sort === 'id' ? String(ctx.query.afterId || '') : ''

    const where = ["audit_status = 'approved'", "visibility = 'public'"]
    const params = []

    if (tab === 'official') {
      where.push("source_type = 'official'")
    } else if (tab === 'square') {
      where.push("source_type IN ('square_seed', 'user_custom')")
    }

    if (category && category !== '全部') {
      where.push('category = ?')
      params.push(category)
    }
    if (playMode && playMode !== '全部模式') {
      where.push('play_mode = ?')
      params.push(playMode)
    }
    if (q) {
      where.push('(name LIKE ? OR identity LIKE ? OR type_label LIKE ?)')
      const like = `%${q}%`
      params.push(like, like, like)
    }

    const orderBy = sort === 'new'
      ? 'published_at DESC, updated_at DESC, id DESC'
      : sort === 'id'
        ? 'id ASC'
        : 'uses_count DESC, likes_count DESC, published_at DESC, id ASC'

    const filter = where.join(' AND ')
    const userId = ctx.optionalUser()?.userId
    const { snapshot, items, total, tagCounts } = ctx.db.tx(db => {
      const baseline = db.all(`SELECT * FROM personas WHERE ${filter} ORDER BY id ASC`, ...params)
      const tagCounts = {}
      const tagged = baseline.map(row => ({ row, tags: toPublicCard(row, '').tags }))
      for (const { tags } of tagged) for (const tag of tags) tagCounts[tag] = (tagCounts[tag] || 0) + 1
      const filtered = tagged.filter(({ tags }) => includeTags.every(tag => tags.includes(tag)) && !excludeTags.some(tag => tags.includes(tag)))
      const snapshot = baseline.map(row => ({ id: row.id, auditStatus: row.audit_status, visibility: row.visibility, sourceType: row.source_type, name: row.name, age: row.age, category: row.category, playMode: row.play_mode, typeLabel: row.type_label, identity: row.identity, catchphrase: row.catchphrase, coverImage: row.cover_image, grad: row.grad, authorName: row.author_name, publishedAt: row.published_at, tags: toPublicCard(row, '').tags }))
      const ids = new Set(filtered.map(({ row }) => row.id))
      const ordered = db.all(`SELECT * FROM personas WHERE ${filter} ORDER BY ${orderBy}`, ...params)
        .filter(row => ids.has(row.id) && (!afterId || row.id > afterId))
      const page = afterId ? ordered.slice(0, limit) : ordered.slice(offset, offset + limit)
      const items = page.map(row => publicCardWithAssets(db, row, shortCodeOf(db, row.id), reactionOf(db, userId, row.id), userId))
      return { snapshot, items, total: filtered.length, tagCounts }
    })
    const catalogVersion = crypto.createHash('sha1').update(JSON.stringify(snapshot)).digest('hex')
    return { items, total, catalogVersion, tagCounts }
  })

  /* ---------- 2. 角色详情 ---------- */

  router.get('/api/personas/:id', async (ctx) => {
    const row = ctx.db.get('SELECT * FROM personas WHERE id = ?', ctx.params.id)
    if (!row) throw errors.notFound('角色不存在')

    const user = ctx.optionalUser()
    assertPersonaVisible(row, user)

    const persona = toPublicPersona(row, shortCodeOf(ctx.db, row.id), reactionOf(ctx.db, user?.userId, row.id))
    hydratePersonaAssets(ctx.db, persona, user?.userId)
    if (row.audit_status !== 'approved') {
      persona.auditReason = row.audit_reason
    }
    return { persona }
  })

  /* ---------- 3. 我创作的角色 ---------- */

  router.get('/api/mine/personas', async (ctx) => {
    const user = ctx.resolveUser()
    const rows = ctx.db.all(
      'SELECT * FROM personas WHERE author_user_id = ? ORDER BY updated_at DESC',
      user.userId,
    )
    const items = rows.map((row) => ({
      ...publicCardWithAssets(ctx.db, row, shortCodeOf(ctx.db, row.id), reactionOf(ctx.db, user.userId, row.id), user.userId),
      auditStatus: row.audit_status,
      auditReason: row.audit_reason,
      machineAudit: (() => {
        try { return JSON.parse(row.machine_audit_json) } catch { return null }
      })(),
    }))
    return { items }
  })

  /* ---------- 4. 工坊发布 ---------- */

  router.post('/api/personas', async (ctx) => {
    const user = ctx.resolveUser()
    const limit = consume(`publish:${user.userId}`, RULES.publishUser.capacity, RULES.publishUser.refillMs)
    if (!limit.allowed) throw errors.rateLimited('发布过于频繁，请 1 小时后再试')

    const payload = ctx.body || {}
    await requireHumanVerification(ctx)
    const name = String(payload.name || '').trim()
    const age = Number(payload.age)
    const playMode = String(payload.playMode || '')
    const category = String(payload.category || '').trim()
    const visibility = payload.visibility === undefined ? 'public' : payload.visibility
    if (!['public', 'unlisted', 'private'].includes(visibility)) throw errors.validation('visibility 无效')

    // 1) 必填字段与长度上限
    if (!name) throw errors.validation('角色名称不能为空')
    if (name.length > MAX_NAME_LENGTH) throw errors.validation(`角色名称不能超过 ${MAX_NAME_LENGTH} 字`)
    if (!Number.isInteger(age)) throw errors.validation('年龄必须为整数')
    if (!['长期陪伴', '短期剧本'].includes(playMode)) throw errors.validation('playMode 必须是「长期陪伴」或「短期剧本」')
    if (!category) throw errors.validation('角色分类不能为空')
    if (!isAllowedCoverImage(payload.coverImage)) {
      throw errors.validation('封面仅支持 /holo-pack/ 或 /uploads/ 站内地址，请先调用 /api/uploads/cover')
    }
    validateBondReactionDeltas(payload.bondReactions, payload.bondSchema)

    // 2) 机审预检（年龄 >= 24、红线违禁词、导流拦截）
    const pub = getPublicConfig(ctx.db)
    const audit = precheckPersona(payload, { extraBannedWords: pub.extraBannedWords })
    if (!audit.passed) {
      throw errors.moderation('机审未通过，请修改后重新提交', audit.reasons)
    }

    const now = new Date().toISOString()
    const personaId = `user_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`
    const autoApprove = ctx.config.autoApproveCleanPublish && !pub.requireManualReview
    const auditStatus = autoApprove ? 'approved' : 'pending_review'

    const profile = { ...payload, tags: cleanTags(payload.tags) }
    delete profile.privateMemories
    delete profile.private_memories
    delete profile.socialLinks
    delete profile.social_links
    delete profile.lorebookIds
    delete profile.rulebookIds

    const result = ctx.db.tx(() => {
      ctx.db.run(
        `INSERT INTO personas (
           id, source_type, author_user_id, author_name, name, age, category, play_mode, type_label, visibility,
           identity, catchphrase, cover_image, is_custom_cover, grad, audit_status, audit_reason,
           machine_audit_json, profile_json, likes_count, saves_count, uses_count, published_at, updated_at
         ) VALUES (?, 'user_custom', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, 0, 0, 0, ?, ?)`,
        personaId,
        user.userId,
        String(payload.authorName || user.user.nickname || '匿名创作者').slice(0, 24),
        name,
        age,
        category,
        playMode,
        String(payload.typeLabel || ''),
        visibility,
        String(payload.identity || ''),
        String(payload.catch || payload.catchphrase || ''),
        String(payload.coverImage || ''),
        payload.isCustomCover ? 1 : 0,
        String(payload.grad || 'linear-gradient(145deg,#6a5cff,#b06bff)'),
        auditStatus,
        JSON.stringify(audit),
        JSON.stringify(profile),
        now,
        now,
      )
      if (payload.lorebookIds !== undefined) replacePersonaAssets(ctx.db, 'persona_lorebooks', 'lorebook_id', 'lorebooks', personaId, user, payload.lorebookIds)
      if (payload.rulebookIds !== undefined) replacePersonaAssets(ctx.db, 'persona_rulebooks', 'rulebook_id', 'rulebooks', personaId, user, payload.rulebookIds)
      createPersonaSnapshot(ctx.db, { personaId, ownerUserId: user.userId, source: 'publish', createdBy: user.userId })
      const shortCode = assignShortCode(ctx.db, personaId)
      return shortCode
    })

    const row = ctx.db.get('SELECT * FROM personas WHERE id = ?', personaId)
    return {
      _status: 201,
      persona: hydratePersonaAssets(ctx.db, toPublicPersona(row, result), user.userId),
      shortCode: result,
      auditStatus,
    }
  })

  /* ---------- 5. 更新 / 删除 ---------- */

  router.put('/api/personas/:id', async (ctx) => {
    const user = ctx.resolveUser()
    const row = ctx.db.get('SELECT * FROM personas WHERE id = ?', ctx.params.id)
    if (!row) throw errors.notFound('角色不存在')
    if (row.source_type !== 'user_custom') throw errors.forbidden('内置角色不可修改', 'BUILTIN_PERSONA_READONLY')
    if (row.author_user_id !== user.userId && user.role !== 'admin') {
      throw errors.forbidden('只能修改自己创作的角色', 'NOT_PERSONA_OWNER')
    }

    const payload = ctx.body || {}
    await requireHumanVerification(ctx)
    const visibility = payload.visibility === undefined ? row.visibility : payload.visibility
    if (!['public', 'unlisted', 'private'].includes(visibility)) throw errors.validation('visibility 无效')
    const name = String(payload.name || row.name).trim()
    const age = Number(payload.age ?? row.age)
    const playMode = String(payload.playMode || row.play_mode)

    if (!name) throw errors.validation('角色名称不能为空')
    if (name.length > MAX_NAME_LENGTH) throw errors.validation(`角色名称不能超过 ${MAX_NAME_LENGTH} 字`)
    if (!Number.isInteger(age)) throw errors.validation('年龄必须为整数')
    if (!['长期陪伴', '短期剧本'].includes(playMode)) throw errors.validation('playMode 必须是「长期陪伴」或「短期剧本」')
    if (!isAllowedCoverImage(payload.coverImage ?? row.cover_image)) {
      throw errors.validation('封面仅支持 /holo-pack/ 或 /uploads/ 站内地址')
    }
    validateBondReactionDeltas(payload.bondReactions, payload.bondSchema || parseProfile(row).bondSchema)

    const pub = getPublicConfig(ctx.db)
    const audit = precheckPersona({ ...parseProfile(row), ...payload }, { extraBannedWords: pub.extraBannedWords })
    if (!audit.passed) throw errors.moderation('机审未通过，请修改后重新提交', audit.reasons)

    const profile = { ...parseProfile(row), ...payload }
    profile.tags = cleanTags(profile.tags)
    delete profile.privateMemories
    delete profile.private_memories
    delete profile.socialLinks
    delete profile.social_links
    delete profile.lorebookIds
    delete profile.rulebookIds

    const now = new Date().toISOString()
    // 修改后按配置重新进入待审（已下架保持 takedown；驳回修改可重提；原本已上架且不强制人工审核时保持上架）
    const nextStatus = row.audit_status === 'takedown'
      ? 'takedown'
      : (row.audit_status === 'approved' && !pub.requireManualReview)
        ? 'approved'
        : (pub.requireManualReview ? 'pending_review' : 'approved')
    const nextReason = row.audit_status === 'takedown' ? row.audit_reason : ''
    const assetOwnerId = row.author_user_id || user.userId

    ctx.db.tx(() => {
      ctx.db.run(
        `UPDATE personas SET name = ?, age = ?, play_mode = ?, category = ?, type_label = ?, identity = ?,
           catchphrase = ?, cover_image = ?, is_custom_cover = ?, grad = ?, audit_status = ?, audit_reason = ?,
           machine_audit_json = ?, profile_json = ?, visibility = ?, updated_at = ?
         WHERE id = ?`,
        name,
        age,
        playMode,
        String(payload.category || row.category),
        String(payload.typeLabel ?? row.type_label),
        String(payload.identity ?? row.identity),
        String(payload.catch || payload.catchphrase || row.catchphrase),
        String(payload.coverImage ?? row.cover_image),
        typeof payload.isCustomCover === 'boolean' ? (payload.isCustomCover ? 1 : 0) : row.is_custom_cover,
        String(payload.grad ?? row.grad),
        nextStatus,
        nextReason,
        JSON.stringify(audit),
        JSON.stringify(profile),
        visibility,
        now,
        row.id,
      )
      if (payload.lorebookIds !== undefined) replacePersonaAssets(ctx.db, 'persona_lorebooks', 'lorebook_id', 'lorebooks', row.id, user, payload.lorebookIds, assetOwnerId)
      if (payload.rulebookIds !== undefined) replacePersonaAssets(ctx.db, 'persona_rulebooks', 'rulebook_id', 'rulebooks', row.id, user, payload.rulebookIds, assetOwnerId)
      createPersonaSnapshot(ctx.db, { personaId: row.id, ownerUserId: assetOwnerId, source: 'publish', createdBy: user.userId })
      if (user.role === 'admin') {
        ctx.db.run(
          `INSERT INTO admin_audit_logs (id, admin_user_id, action, target_type, target_id, detail_json, created_at)
           VALUES (?, ?, 'update_persona', 'persona', ?, ?, ?)`,
          randomId('al_'),
          user.userId,
          row.id,
          JSON.stringify({ from: row.audit_status, to: nextStatus }),
          now,
        )
      }
    })

    const updated = ctx.db.get('SELECT * FROM personas WHERE id = ?', row.id)
    return { persona: hydratePersonaAssets(ctx.db, toPublicPersona(updated, shortCodeOf(ctx.db, row.id)), user.userId), auditStatus: nextStatus }
  })

  router.patch('/api/personas/:id/visibility', ctx => {
    const user = ctx.resolveUser()
    const row = ctx.db.get('SELECT * FROM personas WHERE id = ?', ctx.params.id)
    if (!row) throw errors.notFound('角色不存在')
    if (row.source_type !== 'user_custom') throw errors.forbidden('内置角色不可修改', 'BUILTIN_PERSONA_READONLY')
    if (row.author_user_id !== user.userId && user.role !== 'admin') throw errors.forbidden('只能修改自己创作的角色', 'NOT_PERSONA_OWNER')
    const visibility = ctx.body?.visibility
    if (!['public', 'unlisted', 'private'].includes(visibility)) throw errors.validation('visibility 无效')
    ctx.db.run('UPDATE personas SET visibility=?, updated_at=? WHERE id=?', visibility, new Date().toISOString(), row.id)
    const updated = ctx.db.get('SELECT * FROM personas WHERE id = ?', row.id)
    return { persona: toPublicPersona(updated, shortCodeOf(ctx.db, row.id), reactionOf(ctx.db, user.userId, row.id)), visibility }
  })

  router.delete('/api/personas/:id', async (ctx) => {
    const user = ctx.resolveUser()
    const row = ctx.db.get('SELECT * FROM personas WHERE id = ?', ctx.params.id)
    if (!row) throw errors.notFound('角色不存在')
    if (row.source_type !== 'user_custom') throw errors.forbidden('内置角色不可删除', 'BUILTIN_PERSONA_READONLY')
    if (row.author_user_id !== user.userId && user.role !== 'admin') {
      throw errors.forbidden('只能删除自己创作的角色', 'NOT_PERSONA_OWNER')
    }

    ctx.db.tx(() => {
      ctx.db.run('DELETE FROM short_codes WHERE persona_id = ?', row.id)
      ctx.db.run('DELETE FROM persona_reactions WHERE persona_id = ?', row.id)
      ctx.db.run('DELETE FROM private_memories WHERE persona_id = ?', row.id)
      ctx.db.run('DELETE FROM user_bonds WHERE persona_id = ?', row.id)
      ctx.db.run('DELETE FROM user_achievements WHERE persona_id = ?', row.id)
      ctx.db.run('DELETE FROM unread_inbox WHERE persona_id = ?', row.id)
      ctx.db.run('DELETE FROM auto_story_states WHERE persona_id = ?', row.id)
      ctx.db.run('DELETE FROM reports WHERE persona_id = ?', row.id)
      ctx.db.run('DELETE FROM user_collection_items WHERE persona_id = ?', row.id)
      ctx.db.run('DELETE FROM persona_lorebooks WHERE persona_id = ?', row.id)
      ctx.db.run('DELETE FROM persona_rulebooks WHERE persona_id = ?', row.id)
      ctx.db.run('DELETE FROM asset_snapshots WHERE persona_id = ?', row.id)
      ctx.db.run('DELETE FROM persona_tag_suggestion_votes WHERE suggestion_id IN (SELECT id FROM persona_tag_suggestions WHERE persona_id = ?)', row.id)
      ctx.db.run('DELETE FROM persona_tag_suggestions WHERE persona_id = ?', row.id)
      ctx.db.run('DELETE FROM persona_use_events WHERE persona_id = ?', row.id)
      ctx.db.run('DELETE FROM personas WHERE id = ?', row.id)
    })

    return {}
  })

  /* ---------- 6. 封面上传 ---------- */

  router.post('/api/uploads/cover', async (ctx) => {
    const user = ctx.resolveUser()

    let buffer = null
    const contentType = String(ctx.req.headers['content-type'] || '')
    if (contentType.includes('application/json')) {
      const raw = await ctx.readRawBody(UPLOAD_BODY_LIMIT)
      let parsed
      try {
        parsed = JSON.parse(raw.toString('utf8'))
      } catch {
        throw errors.validation('请求体不是合法 JSON')
      }
      const dataUrl = String(parsed.dataUrl || '')
      const match = dataUrl.match(/^data:(image\/(png|jpeg|webp));base64,(.+)$/i)
      if (!match) throw errors.validation('dataUrl 必须是 image/png | image/jpeg | image/webp 的 base64 数据')
      buffer = Buffer.from(match[3], 'base64')
    } else {
      buffer = await ctx.readRawBody(UPLOAD_BODY_LIMIT)
    }

    if (!buffer || !buffer.length) throw errors.validation('上传内容为空')
    if (buffer.length > MAX_UPLOAD_BYTES) throw errors.tooLarge('图片解码后不能超过 2MB')

    const ext = detectImageType(buffer)
    if (!ext) throw errors.validation('仅支持 PNG / JPEG / WEBP 图片（禁止 SVG）')

    const filename = `${crypto.randomUUID()}.${ext}`
    const dir = ctx.config.uploadsDir
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, filename), buffer)

    return { _status: 201, url: `/uploads/${filename}` }
  })

  /* ---------- 7. 点赞 / 收藏 / 领用 ---------- */

  router.post('/api/personas/:id/react', async (ctx) => {
    const user = ctx.resolveUser()
    const row = ctx.db.get('SELECT * FROM personas WHERE id = ?', ctx.params.id)
    if (!row) throw errors.notFound('角色不存在')

    assertPersonaVisible(row, user)
    const action = String(ctx.body.action || '')
    if (row.audit_status === 'pending_review') {
      if (action !== 'use') throw errors.forbidden('角色审核中，暂不支持点赞或收藏')
    } else if (row.audit_status !== 'approved') {
      throw errors.forbidden('角色已下架或未通过审核，暂不支持互动')
    }
    const active = ctx.body.active === undefined ? true : Boolean(ctx.body.active)
    const now = new Date().toISOString()

    if (action === 'use') {
      ctx.db.tx(() => {
        ctx.db.run('UPDATE personas SET uses_count = uses_count + 1, updated_at = ? WHERE id = ?', now, row.id)
        ctx.db.run('INSERT INTO persona_use_events (id, persona_id, user_id, created_at) VALUES (?, ?, ?, ?)', randomId('use_'), row.id, user?.userId || null, now)
      })
    } else if (action === 'like' || action === 'save') {
      ctx.db.tx(() => {
        if (active) {
          const inserted = ctx.db.run(
            `INSERT OR IGNORE INTO persona_reactions (user_id, persona_id, reaction_type, created_at)
             VALUES (?, ?, ?, ?)`,
            user.userId,
            row.id,
            action,
            now,
          )
          if (inserted.changes > 0) {
            const column = action === 'like' ? 'likes_count' : 'saves_count'
            ctx.db.run(`UPDATE personas SET ${column} = ${column} + 1, updated_at = ? WHERE id = ?`, now, row.id)
          }
        } else {
          const removed = ctx.db.run(
            'DELETE FROM persona_reactions WHERE user_id = ? AND persona_id = ? AND reaction_type = ?',
            user.userId,
            row.id,
            action,
          )
          if (removed.changes > 0) {
            const column = action === 'like' ? 'likes_count' : 'saves_count'
            ctx.db.run(`UPDATE personas SET ${column} = MAX(0, ${column} - 1), updated_at = ? WHERE id = ?`, now, row.id)
          }
          if (action === 'save') {
            ctx.db.run(
              'DELETE FROM user_collection_items WHERE persona_id = ? AND collection_id IN (SELECT id FROM user_collections WHERE user_id = ?)',
              row.id,
              user.userId,
            )
          }
        }
      })
    } else {
      throw errors.validation('action 必须是 like / save / use')
    }

    const updated = ctx.db.get('SELECT likes_count, saves_count, uses_count FROM personas WHERE id = ?', row.id)
    const reaction = reactionOf(ctx.db, user.userId, row.id)
    return {
      likesCount: updated.likes_count,
      savesCount: updated.saves_count,
      usesCount: updated.uses_count,
      likedByMe: reaction.likedByMe,
      savedByMe: reaction.savedByMe,
    }
  })

  /* ---------- 8. 短码反查 ---------- */

  router.get('/api/short-codes/:code', async (ctx) => {
    const code = String(ctx.params.code || '').trim().toUpperCase()
    if (!isValidShortCode(code)) {
      throw new HttpError(400, 'INVALID_SHORT_CODE', '短码格式不正确（必须为 6 位且不含 0 / O / 1 / I）')
    }

    const row = ctx.db.get(
      `SELECT p.*, s.code AS short_code FROM short_codes s
         JOIN personas p ON p.id = s.persona_id
        WHERE s.code = ? AND p.audit_status = 'approved' AND p.visibility IN ('public', 'unlisted')`,
      code,
    )
    if (!row) throw errors.notFound('短码不存在或对应角色未过审')

    const profile = parseProfile(row)
    const { privateMemories, private_memories, socialLinks, social_links, ...safeProfile } = profile

    const persona = {
      id: row.id,
      visibility: row.visibility || 'public',
      tags: cleanTags(profile.tags),
      name: row.name,
      age: row.age,
      category: row.category,
      playMode: row.play_mode,
      typeLabel: row.type_label,
      identity: row.identity,
      catch: row.catchphrase,
      catchphrase: row.catchphrase,
      grad: row.grad,
      coverImage: row.cover_image,
      shortCode: row.short_code,
      compiledPrompt: safeProfile.compiledPrompt || '',
      bondSchema: safeProfile.bondSchema || [],
      stickers: safeProfile.stickers || [],
    }

    return { persona }
  })

  /* ---------- 9. 举报 ---------- */

  router.post('/api/reports', async (ctx) => {
    const user = ctx.resolveUser()
    if (user.mode === 'demo') throw errors.unauthorized('举报前请先登录')
    const limit = consume(`report:${user.userId}`, RULES.publishUser.capacity, RULES.publishUser.refillMs)
    if (!limit.allowed) throw errors.rateLimited('举报提交过于频繁，请 1 小时后再试')

    const personaId = String(ctx.body.personaId || '')
    const reasonType = String(ctx.body.reasonType || '')
    const detail = String(ctx.body.detail || '')

    if (!personaId) throw errors.validation('personaId 不能为空')
    if (!REPORT_REASON_TYPES.includes(reasonType)) {
      throw errors.validation(`reasonType 必须是 ${REPORT_REASON_TYPES.join(' / ')}`)
    }
    if (detail.length > MAX_DETAIL_LENGTH) {
      throw errors.validation(`举报补充说明不能超过 ${MAX_DETAIL_LENGTH} 字`)
    }
    const persona = ctx.db.get('SELECT id FROM personas WHERE id = ?', personaId)
    if (!persona) throw errors.notFound('被举报角色不存在')

    const reportId = randomId('rp_')
    ctx.db.run(
      `INSERT INTO reports (id, reporter_user_id, persona_id, reason_type, detail, status, admin_note, handled_by, created_at, handled_at)
       VALUES (?, ?, ?, ?, ?, 'pending', '', NULL, ?, NULL)`,
      reportId,
      user.userId,
      personaId,
      reasonType,
      detail,
      new Date().toISOString(),
    )

    return { _status: 201, reportId }
  })
}

/** 通过魔数识别图片类型；SVG 等一律拒绝 */
export function detectImageType(buffer) {
  if (!buffer || buffer.length < 12) return null
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg'
  // WEBP: 'RIFF' .... 'WEBP'
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF'
    && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp'
  return null
}
