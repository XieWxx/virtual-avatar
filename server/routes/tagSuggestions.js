import { TAG_CATALOG } from '../../src/data/tagCatalog.js'
import { errors, HttpError } from '../router.js'
import { assertAdmin, getPublicConfig, randomId } from '../middleware/auth.js'
import { RULES, consume } from '../middleware/rateLimit.js'
import { checkTextModeration } from '../services/moderation.js'

const SELECT = `SELECT s.*, u.nickname AS suggested_by_name FROM persona_tag_suggestions s LEFT JOIN users u ON u.id=s.suggested_by`
function persona(db, id, user) {
  const row = db.get('SELECT * FROM personas WHERE id=?', id)
  if (!row || ((row.visibility !== 'public' || row.audit_status !== 'approved') && row.author_user_id !== user?.userId && user?.role !== 'admin')) throw errors.notFound('角色不存在')
  return row
}
function item(db, row, userId) {
  return { id:row.id, personaId:row.persona_id, tag:row.tag, isCatalog:!!row.is_catalog, status:row.status, votesCount:row.votes_count, votedByMe:!!(userId && db.get('SELECT 1 FROM persona_tag_suggestion_votes WHERE suggestion_id=? AND user_id=?',row.id,userId)), suggestedByName:row.suggested_by_name || '', reviewNote:row.review_note, createdAt:row.created_at, updatedAt:row.updated_at }
}
function named(db,id) { return db.get(`${SELECT} WHERE s.id=?`,id) }
function mergeTag(db, personaId, tag, now) {
  const row=db.get('SELECT profile_json FROM personas WHERE id=?',personaId)
  let profile
  try { profile=JSON.parse(row.profile_json) || {} } catch { profile={} }
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) profile={}
  const tags=[...new Set([...(Array.isArray(profile.tags)?profile.tags:[]).filter(x=>typeof x==='string').map(x=>x.trim()).filter(Boolean),tag])]
  profile.tags=tags.includes(tag) && tags.indexOf(tag)>=10 ? [...tags.slice(0,9),tag] : tags.slice(0,10)
  db.run('UPDATE personas SET profile_json=?,updated_at=? WHERE id=?',JSON.stringify(profile),now,personaId)
  return profile.tags
}
function maybeAutoApprove(db, row, count, now) {
  if (row.status === 'pending' && row.is_catalog === 1 && count >= 5) {
    db.run("UPDATE persona_tag_suggestions SET status='approved',review_note='白名单标签达到 5 票自动通过',reviewed_at=?,updated_at=? WHERE id=?", now, now, row.id)
    mergeTag(db, row.persona_id, row.tag, now)
    return true
  }
  return false
}
function realUser(ctx) { const user=ctx.resolveUser(); if(user.mode==='demo') throw errors.unauthorized('请登录后再建议标签'); return user }
export function registerTagSuggestionRoutes(router) {
  router.get('/api/personas/:id/tag-suggestions', async ctx=>{
    const user=ctx.optionalUser(), p=persona(ctx.db,ctx.params.id,user)
    const privileged=!!(user && (user.role==='admin' || p.author_user_id===user.userId))
    const rows=ctx.db.all(`${SELECT} WHERE s.persona_id=? ${privileged?'':"AND s.status IN ('pending','approved')"} ORDER BY s.votes_count DESC,s.created_at DESC`,p.id)
    return {items:rows.map(row=>item(ctx.db,row,user?.userId)),catalogTags:TAG_CATALOG,isAuthor:!!(user && p.author_user_id && p.author_user_id===user.userId)}
  })
  router.post('/api/personas/:id/tag-suggestions', async ctx=>{
    const user=realUser(ctx)
    if (!consume(`tagSuggest:${user.userId}`,RULES.tagSuggestUser.capacity,RULES.tagSuggestUser.refillMs).allowed) throw errors.rateLimited()
    const p=persona(ctx.db,ctx.params.id,user)
    if(p.audit_status!=='approved' && p.author_user_id!==user.userId) throw errors.forbidden('角色暂不允许互动')
    const tag=String(ctx.body?.tag || '').trim()
    if(tag.length<1 || tag.length>24 || !/[\p{L}\p{N}]/u.test(tag)) throw new HttpError(422,'INVALID_TAG','标签须为 1-24 字且包含文字或数字')
    const audit=checkTextModeration(tag,{extraBannedWords:getPublicConfig(ctx.db).extraBannedWords})
    if(!audit.passed) throw new HttpError(422,'TAG_REJECTED','标签未通过内容审核',audit)
    let duplicated=false, autoApproved=false, id
    ctx.db.tx(db=>{
      const existing=db.get('SELECT * FROM persona_tag_suggestions WHERE persona_id=? AND tag=?',p.id,tag)
      if(existing) {
        if(existing.status==='rejected') throw new HttpError(422,'TAG_REJECTED','该标签已被驳回')
        duplicated=true; id=existing.id
        if(existing.status==='pending') {
          const now=new Date().toISOString()
          if(!db.get('SELECT 1 FROM persona_tag_suggestion_votes WHERE suggestion_id=? AND user_id=?',id,user.userId)) {
            db.run('INSERT INTO persona_tag_suggestion_votes (suggestion_id,user_id,created_at) VALUES (?,?,?)',id,user.userId,now)
          }
          const count=Number(db.scalar('SELECT COUNT(*) FROM persona_tag_suggestion_votes WHERE suggestion_id=?',id))
          db.run('UPDATE persona_tag_suggestions SET votes_count=?,updated_at=? WHERE id=?',count,now,id)
          autoApproved=maybeAutoApprove(db,existing,count,now)
        }
      } else {
        id=randomId('ts_'); const now=new Date().toISOString()
        db.run("INSERT INTO persona_tag_suggestions (id,persona_id,tag,is_catalog,suggested_by,status,votes_count,review_note,created_at,updated_at) VALUES (?,?,?,?,?,'pending',1,'',?,?)",id,p.id,tag,TAG_CATALOG.includes(tag)?1:0,user.userId,now,now)
        db.run('INSERT INTO persona_tag_suggestion_votes (suggestion_id,user_id,created_at) VALUES (?,?,?)',id,user.userId,now)
      }
    })
    return duplicated ? {item:item(ctx.db,named(ctx.db,id),user.userId),duplicated:true,autoApproved} : {_status:201,item:item(ctx.db,named(ctx.db,id),user.userId),autoApproved:false}
  })
  router.post('/api/tag-suggestions/:id/vote', async ctx=>{
    const user=realUser(ctx), row=named(ctx.db,ctx.params.id)
    if(!row) throw errors.notFound('标签建议不存在')
    persona(ctx.db,row.persona_id,user)
    if(row.status==='rejected' && row.suggested_by!==user.userId && user.role!=='admin') throw errors.notFound('标签建议不存在')
    const active=ctx.body?.active===undefined?true:Boolean(ctx.body.active)
    let autoApproved=false
    ctx.db.tx(db=>{
      const was=!!db.get('SELECT 1 FROM persona_tag_suggestion_votes WHERE suggestion_id=? AND user_id=?',row.id,user.userId)
      const now=new Date().toISOString()
      if(active && !was) db.run('INSERT INTO persona_tag_suggestion_votes (suggestion_id,user_id,created_at) VALUES (?,?,?)',row.id,user.userId,now)
      if(!active && was) db.run('DELETE FROM persona_tag_suggestion_votes WHERE suggestion_id=? AND user_id=?',row.id,user.userId)
      const count=Number(db.scalar('SELECT COUNT(*) FROM persona_tag_suggestion_votes WHERE suggestion_id=?',row.id))
      db.run('UPDATE persona_tag_suggestions SET votes_count=?,updated_at=? WHERE id=?',count,now,row.id)
      autoApproved=maybeAutoApprove(db,row,count,now)
    })
    return {item:item(ctx.db,named(ctx.db,row.id),user.userId),autoApproved}
  })
  router.get('/api/admin/tag-suggestions', async ctx=>{
    const user=ctx.resolveUser(); assertAdmin(ctx.req,user.user,ctx.config)
    const status=ctx.query.status || 'all'
    if(!['pending','approved','rejected','all'].includes(status)) throw errors.validation('status 无效')
    const rows=ctx.db.all(`${SELECT} JOIN personas p ON p.id=s.persona_id WHERE (?='all' OR s.status=?) ORDER BY s.created_at DESC`,status,status)
    return {items:rows.map(row=>({...item(ctx.db,row,user.userId),personaName:ctx.db.get('SELECT name FROM personas WHERE id=?',row.persona_id)?.name || ''}))}
  })
  router.post('/api/tag-suggestions/:id/review', async ctx=>{
    const user=ctx.resolveUser(), row=named(ctx.db,ctx.params.id)
    if(!row) throw errors.notFound('标签建议不存在')
    const p=ctx.db.get('SELECT * FROM personas WHERE id=?',row.persona_id)
    const author=user.mode!=='demo' && p?.author_user_id===user.userId
    let admin=false
    try { assertAdmin(ctx.req,user.user,ctx.config); admin=true } catch { /* author may review */ }
    if(!author && !admin) throw errors.forbidden('无权审核标签建议')
    const decision=ctx.body?.decision
    if(!['approve','reject'].includes(decision)) throw errors.validation('decision 必须是 approve 或 reject')
    const note=String(ctx.body?.note || '').trim().slice(0,200), now=new Date().toISOString()
    let personaTags=[]
    ctx.db.tx(db=>{
      db.run('UPDATE persona_tag_suggestions SET status=?,review_note=?,reviewed_by=?,reviewed_at=?,updated_at=? WHERE id=?',decision==='approve'?'approved':'rejected',note,user.mode==='demo'?null:user.userId,now,now,row.id)
      if(decision==='approve') personaTags=mergeTag(db,row.persona_id,row.tag,now)
      else { try { personaTags=JSON.parse(p.profile_json)?.tags || [] } catch { personaTags=[] } }
      if(admin) db.run("INSERT INTO admin_audit_logs (id,admin_user_id,action,target_type,target_id,detail_json,created_at) VALUES (?,?,'review_tag_suggestion','tag_suggestion',?,?,?)",randomId('al_'),user.mode==='demo'?'admin_key':user.userId,row.id,JSON.stringify({decision,note}),now)
    })
    return {item:item(ctx.db,named(ctx.db,row.id),user.userId),personaTags}
  })
}
