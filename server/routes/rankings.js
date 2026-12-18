import { errors } from '../router.js'
import { toPublicCard } from './personas.js'

function integer(value, fallback, min, max) {
  if (value === undefined) return fallback
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < min || number > max) throw errors.validation('分页参数无效')
  return number
}

export function registerRankingRoutes(router) {
  router.get('/api/rankings', async (ctx) => {
    const window = ctx.query.window || '7d'
    const sort = ctx.query.sort || 'hot'
    if (!['7d', '30d', 'all'].includes(window)) throw errors.validation('window 无效')
    if (!['hot', 'likes', 'saves', 'uses'].includes(sort)) throw errors.validation('sort 无效')
    const limit = integer(ctx.query.limit, 20, 1, 50)
    const offset = integer(ctx.query.offset, 0, 0, Number.MAX_SAFE_INTEGER)
    const since = window === 'all' ? null : new Date(Date.now() - (window === '7d' ? 7 : 30) * 86400_000).toISOString()
    const userId = ctx.optionalUser()?.userId || null
    const total = ctx.db.get("SELECT COUNT(*) AS count FROM personas WHERE visibility = 'public' AND audit_status = 'approved'").count
    const uses = window === 'all' ? 'p.uses_count' : 'COUNT(e.id)'
    const order = { hot: 'hot_score', likes: 'p.likes_count', saves: 'p.saves_count', uses: 'window_uses' }[sort]
    const rows = ctx.db.all(`SELECT p.*, s.code AS short_code, ${uses} AS window_uses,
      (${uses} * 3 + p.likes_count * 2 + p.saves_count * 2) AS hot_score,
      EXISTS(SELECT 1 FROM persona_reactions r WHERE r.persona_id = p.id AND r.user_id = ? AND r.reaction_type = 'like') AS liked_by_me,
      EXISTS(SELECT 1 FROM persona_reactions r WHERE r.persona_id = p.id AND r.user_id = ? AND r.reaction_type = 'save') AS saved_by_me
      FROM personas p LEFT JOIN short_codes s ON s.persona_id = p.id
      ${since ? 'LEFT JOIN persona_use_events e ON e.persona_id = p.id AND e.created_at >= ?' : ''}
      WHERE p.visibility = 'public' AND p.audit_status = 'approved'
      GROUP BY p.id ORDER BY ${order} DESC, p.uses_count DESC, p.published_at DESC, p.id ASC LIMIT ? OFFSET ?`,
      ...[userId, userId, ...(since ? [since] : []), limit, offset])
    return { window, sort, total, items: rows.map((row, index) => ({
      ...toPublicCard(row, row.short_code, { likedByMe: row.liked_by_me, savedByMe: row.saved_by_me }),
      windowUses: row.window_uses, hotScore: row.hot_score, rank: offset + index + 1,
    })) }
  })

  router.get('/api/creator/analytics', async (ctx) => {
    const user = ctx.resolveUser()
    if (user.mode === 'demo') throw errors.unauthorized('请登录后查看创作者数据')
    const since7 = new Date(Date.now() - 7 * 86400_000).toISOString()
    const since30 = new Date(Date.now() - 30 * 86400_000).toISOString()
    const rows = ctx.db.all(`SELECT p.id, p.name, p.uses_count, p.likes_count, p.saves_count,
      p.audit_status, p.visibility, p.published_at, s.code AS short_code,
      (SELECT COUNT(*) FROM persona_use_events e WHERE e.persona_id = p.id AND e.created_at >= ?) AS window_7d_uses,
      (SELECT COUNT(*) FROM persona_use_events e WHERE e.persona_id = p.id AND e.created_at >= ?) AS window_30d_uses
      FROM personas p LEFT JOIN short_codes s ON s.persona_id = p.id
      WHERE p.author_user_id = ? ORDER BY p.published_at DESC, p.id ASC`, since7, since30, user.userId)
    const items = rows.map(row => ({ id: row.id, name: row.name, usesCount: row.uses_count,
      likesCount: row.likes_count, savesCount: row.saves_count, window7dUses: row.window_7d_uses,
      window30dUses: row.window_30d_uses, auditStatus: row.audit_status, visibility: row.visibility,
      publishedAt: row.published_at, shortCode: row.short_code || '' }))
    const assets = ['lorebooks', 'rulebooks', 'stage_templates'].flatMap(table =>
      ctx.db.all(`SELECT id, title, visibility, audit_status, clones_count FROM ${table} WHERE owner_user_id = ? AND deleted_at IS NULL ORDER BY id`, user.userId)
        .map(row => ({ kind: table, id: row.id, title: row.title, visibility: row.visibility,
          auditStatus: row.audit_status, clonesCount: row.clones_count })))
    const sum = key => items.reduce((total, item) => total + item[key], 0)
    return { summary: { totalPersonas: items.length, approvedPersonas: items.filter(item => item.auditStatus === 'approved').length,
      totalUses: sum('usesCount'), totalLikes: sum('likesCount'), totalSaves: sum('savesCount'),
      window7dUses: sum('window7dUses'), totalAssetClones: assets.reduce((total, asset) => total + asset.clonesCount, 0) }, items, assets }
  })
}
