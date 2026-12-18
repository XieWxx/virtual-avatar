// 运营后台（数据看板、投稿审核、举报处理、内容配置）
//
// 统一鉴权：user.role === 'admin' OR req.headers['x-admin-key'] === config.ADMIN_KEY（恒定时间比较）

import { errors } from '../router.js'
import { assertAdmin, getAppConfig, randomId, setAppConfig } from '../middleware/auth.js'

function dayStartIso() {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.toISOString()
}

export function registerAdminRoutes(router) {
  /* ---------- 1. 数据看板 ---------- */

  router.get('/api/admin/dashboard', async (ctx) => {
    const user = ctx.resolveUser()
    assertAdmin(ctx.req, user.user, ctx.config)

    const todayStart = dayStartIso()
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()

    const todaySubmissions = Number(ctx.db.scalar(
      "SELECT COUNT(*) AS n FROM personas WHERE published_at >= ?",
      todayStart,
    ) || 0)
    const pendingCount = Number(ctx.db.scalar(
      "SELECT COUNT(*) AS n FROM personas WHERE audit_status = 'pending_review'",
    ) || 0)
    const totalUses = Number(ctx.db.scalar('SELECT COALESCE(SUM(uses_count), 0) AS n FROM personas') || 0)
    const pendingReports = Number(ctx.db.scalar(
      "SELECT COUNT(*) AS n FROM reports WHERE status = 'pending'",
    ) || 0)
    const totalUsers = Number(ctx.db.scalar('SELECT COUNT(*) AS n FROM users') || 0)
    const totalMcpConnected = Number(ctx.db.scalar(
      'SELECT COUNT(*) AS n FROM mcp_connections WHERE connected = 1',
    ) || 0)

    const activeUsers7d = Number(ctx.db.scalar(
      `SELECT COUNT(DISTINCT user_id) AS n FROM user_bonds WHERE updated_at >= ?`,
      sevenDaysAgo,
    ) || 0)
    const retention7dRate = totalUsers > 0 ? Number((activeUsers7d / totalUsers).toFixed(4)) : 0

    const recentActivity = ctx.db.all(
      `SELECT id, admin_user_id, action, target_type, target_id, detail_json, created_at
         FROM admin_audit_logs ORDER BY created_at DESC LIMIT 20`,
    ).map((row) => ({
      id: row.id,
      adminUserId: row.admin_user_id,
      action: row.action,
      targetType: row.target_type,
      targetId: row.target_id,
      detail: (() => { try { return JSON.parse(row.detail_json) } catch { return {} } })(),
      createdAt: row.created_at,
    }))

    return {
      metrics: {
        todaySubmissions,
        pendingCount,
        totalUses,
        retention7dRate,
        pendingReports,
        totalUsers,
        totalMcpConnected,
        pendingTagSuggestions: Number(ctx.db.scalar("SELECT COUNT(*) FROM persona_tag_suggestions WHERE status='pending'")||0),
        pendingMarketAssets: ['lorebooks','rulebooks','stage_templates'].reduce((n,t)=>n+Number(ctx.db.scalar(`SELECT COUNT(*) FROM ${t} WHERE audit_status='pending_review' AND deleted_at IS NULL`)||0),0),
      },
      recentActivity,
    }
  })

  const assetTables = { lorebook:'lorebooks', rulebook:'rulebooks', stage_template:'stage_templates' }
  router.get('/api/admin/assets', ctx => {
    const user=ctx.resolveUser(); assertAdmin(ctx.req,user.user,ctx.config)
    const kind=String(ctx.query.kind||'all'), status=String(ctx.query.status||'all')
    if(kind!=='all' && !assetTables[kind] || !['all','pending_review','approved','rejected','takedown'].includes(status)) throw errors.validation('筛选参数无效')
    const kinds=kind==='all'?Object.keys(assetTables):[kind]
    const items=kinds.flatMap(k=>ctx.db.all(`SELECT * FROM ${assetTables[k]} WHERE deleted_at IS NULL AND visibility='public' ${status==='all'?'':'AND audit_status=?'} ORDER BY updated_at DESC LIMIT 200`,...(status==='all'?[]:[status])).map(r=>({id:r.id,kind:k,title:r.title,description:r.description,authorName:r.author_name,visibility:r.visibility,auditStatus:r.audit_status,auditReason:r.audit_reason,clonesCount:r.clones_count,updatedAt:r.updated_at})))
    return {items:items.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))}
  })
  router.post('/api/admin/assets/:kind/:id/review', ctx => {
    const user=ctx.resolveUser(); assertAdmin(ctx.req,user.user,ctx.config)
    const kind=ctx.params.kind, table=assetTables[kind], decision=String(ctx.body?.decision||''), reason=String(ctx.body?.reason||'').trim()
    if(!table || !['approve','reject','takedown'].includes(decision) || decision!=='approve' && !reason) throw errors.validation('审核参数无效')
    const row=ctx.db.get(`SELECT * FROM ${table} WHERE id=? AND deleted_at IS NULL`,ctx.params.id)
    if(!row) throw errors.notFound()
    const auditStatus={approve:'approved',reject:'rejected',takedown:'takedown'}[decision], auditReason=decision==='approve'?'':reason, now=new Date().toISOString()
    ctx.db.tx(()=>{
      ctx.db.run(`UPDATE ${table} SET audit_status=?,audit_reason=?,updated_at=? WHERE id=?`,auditStatus,auditReason,now,row.id)
      ctx.db.run('INSERT INTO admin_audit_logs (id,admin_user_id,action,target_type,target_id,detail_json,created_at) VALUES (?,?,?,?,?,?,?)',randomId('al_'),user.userId,'review_market_asset',kind,row.id,JSON.stringify({from:row.audit_status,to:auditStatus,reason:auditReason}),now)
    })
    return {kind,id:row.id,auditStatus,auditReason}
  })

  /* ---------- 2. 投稿列表 ---------- */

  router.get('/api/admin/submissions', async (ctx) => {
    const user = ctx.resolveUser()
    assertAdmin(ctx.req, user.user, ctx.config)

    const status = String(ctx.query.status || 'all')
    const where = []
    const params = []
    if (['pending_review', 'approved', 'rejected', 'takedown'].includes(status)) {
      where.push('audit_status = ?')
      params.push(status)
    }

    const rows = ctx.db.all(
      `SELECT * FROM personas ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY published_at DESC LIMIT 200`,
      ...params,
    )

    const items = rows.map((row) => ({
      id: row.id,
      name: row.name,
      category: row.category,
      authorName: row.author_name,
      age: row.age,
      playMode: row.play_mode,
      auditStatus: row.audit_status,
      auditReason: row.audit_reason,
      machineAudit: (() => { try { return JSON.parse(row.machine_audit_json) } catch { return null } })(),
      createdAt: row.published_at,
    }))

    return { items }
  })

  /* ---------- 3. 投稿审核 ---------- */

  router.post('/api/admin/submissions/:personaId/review', async (ctx) => {
    const user = ctx.resolveUser()
    assertAdmin(ctx.req, user.user, ctx.config)

    const decision = String(ctx.body.decision || '')
    const reason = String(ctx.body.reason || '').trim()
    if (!['approve', 'reject'].includes(decision)) throw errors.validation('decision 必须是 approve 或 reject')
    if (decision === 'reject' && !reason) throw errors.validation('驳回必须填写 reason')

    const row = ctx.db.get('SELECT * FROM personas WHERE id = ?', ctx.params.personaId)
    if (!row) throw errors.notFound('投稿不存在')

    const auditStatus = decision === 'approve' ? 'approved' : 'rejected'
    const now = new Date().toISOString()

    ctx.db.tx(() => {
      ctx.db.run(
        'UPDATE personas SET audit_status = ?, audit_reason = ?, updated_at = ? WHERE id = ?',
        auditStatus,
        decision === 'reject' ? reason : '',
        now,
        row.id,
      )
      ctx.db.run(
        `INSERT INTO admin_audit_logs (id, admin_user_id, action, target_type, target_id, detail_json, created_at)
         VALUES (?, ?, ?, 'persona', ?, ?, ?)`,
        randomId('al_'),
        user.userId,
        decision === 'approve' ? 'approve_persona' : 'reject_persona',
        row.id,
        JSON.stringify({ from: row.audit_status, to: auditStatus, reason }),
        now,
      )
    })

    return { personaId: row.id, auditStatus }
  })

  /* ---------- 4. 举报处理 ---------- */

  router.get('/api/admin/reports', async (ctx) => {
    const user = ctx.resolveUser()
    assertAdmin(ctx.req, user.user, ctx.config)

    const status = String(ctx.query.status || 'all')
    const where = []
    const params = []
    if (['pending', 'resolved_keep', 'resolved_takedown'].includes(status)) {
      where.push('status = ?')
      params.push(status)
    }

    const rows = ctx.db.all(
      `SELECT * FROM reports ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT 200`,
      ...params,
    )

    const items = rows.map((row) => ({
      id: row.id,
      reporterUserId: row.reporter_user_id,
      personaId: row.persona_id,
      reasonType: row.reason_type,
      detail: row.detail,
      status: row.status,
      adminNote: row.admin_note,
      handledBy: row.handled_by,
      createdAt: row.created_at,
      handledAt: row.handled_at,
    }))

    return { items }
  })

  router.post('/api/admin/reports/:reportId/resolve', async (ctx) => {
    const user = ctx.resolveUser()
    assertAdmin(ctx.req, user.user, ctx.config)

    const action = String(ctx.body.action || '')
    const note = String(ctx.body.note || '').trim()
    if (!['keep', 'takedown'].includes(action)) throw errors.validation('action 必须是 keep 或 takedown')

    const report = ctx.db.get('SELECT * FROM reports WHERE id = ?', ctx.params.reportId)
    if (!report) throw errors.notFound('举报工单不存在')

    const now = new Date().toISOString()
    const status = action === 'takedown' ? 'resolved_takedown' : 'resolved_keep'

    ctx.db.tx(() => {
      ctx.db.run(
        'UPDATE reports SET status = ?, admin_note = ?, handled_by = ?, handled_at = ? WHERE id = ?',
        status,
        note,
        user.userId,
        now,
        report.id,
      )
      if (action === 'takedown') {
        // 立即从公开广场与短码反查下架
        ctx.db.run(
          "UPDATE personas SET audit_status = 'takedown', audit_reason = ?, updated_at = ? WHERE id = ?",
          note || '举报核实后下架',
          now,
          report.persona_id,
        )
      }
      ctx.db.run(
        `INSERT INTO admin_audit_logs (id, admin_user_id, action, target_type, target_id, detail_json, created_at)
         VALUES (?, ?, ?, 'report', ?, ?, ?)`,
        randomId('al_'),
        user.userId,
        action === 'takedown' ? 'takedown_report' : 'keep_report',
        report.id,
        JSON.stringify({ personaId: report.persona_id, action, note }),
        now,
      )
    })

    const updated = ctx.db.get('SELECT * FROM reports WHERE id = ?', report.id)
    return {
      report: {
        id: updated.id,
        reporterUserId: updated.reporter_user_id,
        personaId: updated.persona_id,
        reasonType: updated.reason_type,
        detail: updated.detail,
        status: updated.status,
        adminNote: updated.admin_note,
        handledBy: updated.handled_by,
        createdAt: updated.created_at,
        handledAt: updated.handled_at,
      },
    }
  })

  /* ---------- 5. 运营配置 ---------- */

  router.get('/api/admin/config', async (ctx) => {
    const user = ctx.resolveUser()
    assertAdmin(ctx.req, user.user, ctx.config)

    return {
      config: {
        extraBannedWords: getAppConfig(ctx.db, 'extra_banned_words', []) || [],
        featuredPersonaIds: getAppConfig(ctx.db, 'featured_persona_ids', []) || [],
        requireManualReview: getAppConfig(ctx.db, 'require_manual_review', true) !== false,
      },
    }
  })

  router.put('/api/admin/config', async (ctx) => {
    const user = ctx.resolveUser()
    assertAdmin(ctx.req, user.user, ctx.config)

    const now = new Date().toISOString()
    const next = {
      extraBannedWords: getAppConfig(ctx.db, 'extra_banned_words', []) || [],
      featuredPersonaIds: getAppConfig(ctx.db, 'featured_persona_ids', []) || [],
      requireManualReview: getAppConfig(ctx.db, 'require_manual_review', true) !== false,
    }

    if (ctx.body.extraBannedWords !== undefined) {
      const list = ctx.body.extraBannedWords
      if (!Array.isArray(list)) throw errors.validation('extraBannedWords 必须是数组')
      next.extraBannedWords = list.map((w) => String(w).trim()).filter(Boolean).slice(0, 200)
      setAppConfig(ctx.db, 'extra_banned_words', next.extraBannedWords)
    }
    if (ctx.body.featuredPersonaIds !== undefined) {
      const list = ctx.body.featuredPersonaIds
      if (!Array.isArray(list)) throw errors.validation('featuredPersonaIds 必须是数组')
      next.featuredPersonaIds = list.map((id) => String(id).trim()).filter(Boolean).slice(0, 100)
      setAppConfig(ctx.db, 'featured_persona_ids', next.featuredPersonaIds)
    }
    if (ctx.body.requireManualReview !== undefined) {
      next.requireManualReview = Boolean(ctx.body.requireManualReview)
      setAppConfig(ctx.db, 'require_manual_review', next.requireManualReview)
    }

    ctx.db.run(
      `INSERT INTO admin_audit_logs (id, admin_user_id, action, target_type, target_id, detail_json, created_at)
       VALUES (?, ?, 'update_config', 'app_config', 'app_configs', ?, ?)`,
      randomId('al_'),
      user.userId,
      JSON.stringify(next),
      now,
    )

    return { config: next }
  })
}
