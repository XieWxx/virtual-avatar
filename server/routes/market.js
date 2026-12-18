import { errors } from '../router.js'
import { randomId, getPublicConfig } from '../middleware/auth.js'
import { RULES, consume } from '../middleware/rateLimit.js'
import { checkTextModeration } from '../services/moderation.js'

const tables = { lorebook: 'lorebooks', rulebook: 'rulebooks', stage_template: 'stage_templates' }
const parse = (value, fallback) => { try { return JSON.parse(value) } catch { return fallback } }
const summary = (db, kind, row) => kind === 'lorebook' ? { entryCount: Number(db.scalar('SELECT COUNT(*) FROM lorebook_entries WHERE lorebook_id=?', row.id)) } : kind === 'rulebook' ? (() => { const parsed = parse(row.rules_json, {}); return { meterCount: (parsed.meters || []).length, ruleCount: (parsed.compositeRules || []).length + (parsed.rules || []).length } })() : { worldview: row.worldview, subScene: row.sub_scene }
const item = (db, kind, row, full = false) => {
  const result = { id: row.id, kind, title: row.title, description: row.description, authorName: row.author_name, clonesCount: row.clones_count, sourceAssetId: row.source_asset_id, sourceAuthorName: row.source_author_name, updatedAt: row.updated_at, summary: summary(db, kind, row) }
  if (full && kind === 'lorebook') result.entries = db.all('SELECT * FROM lorebook_entries WHERE lorebook_id=? ORDER BY sort_order,created_at', row.id).map(e => ({ id:e.id, title:e.title, keywords:parse(e.keywords_json,[]), content:e.content, enabled:Boolean(e.enabled), priority:e.priority, sortOrder:e.sort_order, triggerCondition:parse(e.trigger_condition_json,{}) }))
  if (full && kind === 'rulebook') { result.rules = parse(row.rules_json,{}); result.generationHints = parse(row.generation_hints_json,{}) }
  if (full && kind === 'stage_template') { result.worldview = row.worldview; result.subScene = row.sub_scene; result.content = parse(row.content_json,{}) }
  return result
}
const tableOf = kind => { if (!tables[kind]) throw errors.validation('kind 无效'); return tables[kind] }
const publicWhere = "visibility='public' AND audit_status='approved' AND deleted_at IS NULL"
export function registerMarketRoutes(router) {
  router.get('/api/market/assets', c => {
    const kind=String(c.query.kind||'all'), q=String(c.query.q||'').trim(), sort=String(c.query.sort||'popular'), limit=Number(c.query.limit??30), offset=Number(c.query.offset??0)
    if (kind!=='all' && !tables[kind] || !['popular','new'].includes(sort) || !Number.isInteger(limit) || limit<1 || limit>50 || !Number.isInteger(offset) || offset<0) throw errors.validation('市场查询参数无效')
    const kinds=kind==='all'?Object.keys(tables):[kind]
    const rows=kinds.flatMap(k=>c.db.all(`SELECT * FROM ${tables[k]} WHERE ${publicWhere}${q?' AND (title LIKE ? OR description LIKE ?)':''}`,...(q?[`%${q}%`,`%${q}%`]:[])).map(r=>({...r,kind:k})))
    rows.sort((a,b)=>sort==='popular' ? b.clones_count-a.clones_count || b.updated_at.localeCompare(a.updated_at) : b.updated_at.localeCompare(a.updated_at))
    const total=rows.length
    const page=rows.slice(offset,offset+limit)
    return { total, items:page.map(r=>item(c.db,r.kind,r)) }
  })
  router.get('/api/market/assets/:kind/:id', c => {
    const kind=c.params.kind, table=tableOf(kind), r=c.db.get(`SELECT * FROM ${table} WHERE id=? AND deleted_at IS NULL`,c.params.id)
    if (!r) throw errors.notFound()
    const u=c.optionalUser()
    if (!(r.visibility==='public' && r.audit_status==='approved') && !(u && (r.owner_user_id===u.userId || u.role==='admin'))) throw errors.notFound()
    return { item:item(c.db,kind,r,true) }
  })
  router.post('/api/market/assets/:kind/:id/clone', c => {
    const u=c.resolveUser(); if(u.mode==='demo') throw errors.unauthorized('复用前请登录')
    const rate=consume(`marketClone:${u.userId}`,RULES.marketCloneUser.capacity,RULES.marketCloneUser.refillMs); if(!rate.allowed) throw errors.rateLimited()
    const kind=c.params.kind, table=tableOf(kind), source=c.db.get(`SELECT * FROM ${table} WHERE id=? AND deleted_at IS NULL`,c.params.id)
    if(!source || !(source.owner_user_id===u.userId || source.visibility==='public' && source.audit_status==='approved')) throw errors.notFound()
    const title=c.body?.title===undefined?`${source.title}（复用）`.slice(0,100):String(c.body.title).trim()
    if(!title || title.length>100) throw errors.validation('标题无效')
    const audit=checkTextModeration(title,{extraBannedWords:getPublicConfig(c.db).extraBannedWords}); if(!audit.passed) throw errors.moderation('标题未通过机审',audit.reasons)
    const id=randomId(kind==='lorebook'?'lore_':kind==='rulebook'?'rule_':'stage_'), now=new Date().toISOString()
    c.db.tx(()=>{
      if(kind==='lorebook') {
        c.db.run('INSERT INTO lorebooks (id,owner_user_id,title,description,visibility,audit_status,author_name,source_asset_id,source_author_name,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',id,u.userId,title,source.description,'private','approved',u.user?.nickname||'旅人',source.id,source.author_name||'共创作者',now,now)
        for(const e of c.db.all('SELECT * FROM lorebook_entries WHERE lorebook_id=? ORDER BY sort_order,created_at',source.id)) c.db.run('INSERT INTO lorebook_entries (id,lorebook_id,title,keywords_json,content,enabled,priority,sort_order,trigger_condition_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',randomId('entry_'),id,e.title,e.keywords_json,e.content,e.enabled,e.priority,e.sort_order,e.trigger_condition_json,now,now)
      } else if(kind==='rulebook') c.db.run('INSERT INTO rulebooks (id,owner_user_id,title,description,rules_json,generation_hints_json,visibility,audit_status,author_name,source_asset_id,source_author_name,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',id,u.userId,title,source.description,source.rules_json,source.generation_hints_json,'private','approved',u.user?.nickname||'旅人',source.id,source.author_name||'共创作者',now,now)
      else c.db.run('INSERT INTO stage_templates (id,owner_user_id,title,worldview,sub_scene,description,content_json,visibility,audit_status,author_name,source_asset_id,source_author_name,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',id,u.userId,title,source.worldview,source.sub_scene,source.description,source.content_json,'private','approved',u.user?.nickname||'旅人',source.id,source.author_name||'共创作者',now,now)
      c.db.run(`UPDATE ${table} SET clones_count=clones_count+1 WHERE id=?`,source.id)
    })
    return {_status:201,item:{...item(c.db,kind,c.db.get(`SELECT * FROM ${table} WHERE id=?`,id),true),visibility:'private'},sourceClonesCount:Number(c.db.scalar(`SELECT clones_count FROM ${table} WHERE id=?`,source.id))}
  })
}
