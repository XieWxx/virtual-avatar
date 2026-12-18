import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../server/index.js'
import { loadConfig } from '../server/config.js'
import { seed } from '../server/db/seed.js'
import { DatabaseSync } from 'node:sqlite'
import { applySchema } from '../server/db/client.js'
import { sha256 } from '../server/middleware/auth.js'

const dir=fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'p2-market-'))
const cfg=loadConfig({dbPath:path.join(dir,'verify.sqlite'),uploadsDir:path.join(dir,'uploads'),port:0,host:'127.0.0.1',allowDemoFallback:true,adminKey:'gw_admin_dev_key',logRequests:false,turnstileVerifier:async t=>t==='XXXX.DUMMY.TOKEN.XXXX'})
const app=createApp({config:cfg})
const now=new Date().toISOString()
const token='gw_sess_p2_owner', otherToken='gw_sess_p2_other'
const req=async(method,url,body,auth)=>{const res=await fetch(`http://127.0.0.1:${app.server.address().port}${url}`,{method,headers:{...(auth?{Authorization:`Bearer ${auth}`}:{}) ,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:res.status,body:await res.json()}}
try {
  const legacyDb=new DatabaseSync(path.join(dir,'legacy.sqlite'))
  try {
    legacyDb.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT, nickname TEXT, role TEXT, is_demo INTEGER, mcp_user_key TEXT, status TEXT, created_at TEXT, updated_at TEXT); CREATE TABLE personas (id TEXT PRIMARY KEY, source_type TEXT, author_user_id TEXT, author_name TEXT, name TEXT, age INTEGER, category TEXT, play_mode TEXT, visibility TEXT, audit_status TEXT, profile_json TEXT, uses_count INTEGER, published_at TEXT, updated_at TEXT); CREATE TABLE lorebooks (id TEXT PRIMARY KEY, owner_user_id TEXT, title TEXT, description TEXT, visibility TEXT, version INTEGER, created_at TEXT, updated_at TEXT, deleted_at TEXT); CREATE TABLE rulebooks (id TEXT PRIMARY KEY, owner_user_id TEXT, title TEXT, description TEXT, rules_json TEXT, generation_hints_json TEXT, visibility TEXT, version INTEGER, created_at TEXT, updated_at TEXT, deleted_at TEXT); CREATE TABLE stage_templates (id TEXT PRIMARY KEY, owner_user_id TEXT, title TEXT, worldview TEXT, sub_scene TEXT, description TEXT, content_json TEXT, visibility TEXT, created_at TEXT, updated_at TEXT)")
    applySchema(legacyDb)
    applySchema(legacyDb)
    for(const table of ['lorebooks','rulebooks','stage_templates']) {
      const columns=new Set(legacyDb.prepare(`PRAGMA table_info(${table})`).all().map(x=>x.name))
      for(const column of ['audit_status','audit_reason','clones_count','source_asset_id','author_name','deleted_at']) assert(columns.has(column),`${table}.${column} missing`)
    }
    for(const table of ['persona_use_events','persona_tag_suggestions','persona_tag_suggestion_votes']) assert(legacyDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table),`${table} missing`)
  } finally { legacyDb.close() }
  seed(app.db,cfg)
  for(const [id,t] of [['p2_owner',token],['p2_other',otherToken],['p2_admin','gw_sess_p2_admin']]) {
    app.db.run("INSERT INTO users (id,email,nickname,role,is_demo,mcp_user_key,status,created_at,updated_at) VALUES (?,?,?,'user',0,?,'active',?,?)",id,`${id}@test.local`,id,id,now,now)
    app.db.run('INSERT INTO user_sessions (token_hash,user_id,user_agent,expires_at,created_at,last_used_at) VALUES (?,?,?,?,?,?)',sha256(t),id,'verify',new Date(Date.now()+86400000).toISOString(),now,now)
  }
  app.db.run("UPDATE users SET role='admin' WHERE id='p2_admin'")
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve))
  let r=await req('GET','/api/market/assets'); assert.equal(r.status,200); for(const id of ['mkt_lore_seed_1','mkt_rule_seed_1','mkt_stage_seed_1']) assert(r.body.items.some(i=>i.id===id))
  app.db.run("INSERT INTO lorebooks (id,owner_user_id,title,visibility,audit_status,author_name,created_at,updated_at) VALUES ('p2_unlisted','p2_other','隐藏','unlisted','approved','other',?,?)",now,now)
  app.db.run("INSERT INTO lorebooks (id,owner_user_id,title,visibility,audit_status,author_name,created_at,updated_at) VALUES ('p2_pending','p2_other','待审','public','pending_review','other',?,?)",now,now)
  r=await req('GET','/api/lorebooks?scope=accessible',undefined,token); assert.equal(r.status,200); assert(!r.body.items.some(i=>['p2_unlisted','p2_pending'].includes(i.id)))
  r=await req('POST','/api/lorebooks',{title:'审核测试',visibility:'public',entries:[{title:'甲',content:'第一条'},{title:'乙',content:'第二条'}]},token); assert.equal(r.status,201); const id=r.body.item.id; assert.equal(r.body.item.auditStatus,'pending_review')
  r=await req('GET','/api/market/assets'); assert(!r.body.items.some(i=>i.id===id))
  r=await req('POST','/api/lorebooks',{title:'违规',description:'https://example.com'},token); assert.equal(r.status,422)
  r=await req('POST',`/api/market/assets/lorebook/${id}/clone`,{}); assert.equal(r.status,401)
  const adminToken='gw_sess_p2_admin'
  assert.equal((await req('GET','/api/admin/assets',undefined,otherToken)).status,403)
  assert.equal((await req('POST',`/api/admin/assets/lorebook/${id}/review`,{decision:'approve'},otherToken)).status,403)
  r=await req('GET','/api/admin/assets?kind=lorebook&status=all',undefined,adminToken); assert.equal(r.status,200,JSON.stringify(r.body))
  assert.equal((await req('POST',`/api/admin/assets/lorebook/${id}/review`,{decision:'reject'},adminToken)).status,400)
  r=await req('POST',`/api/admin/assets/lorebook/${id}/review`,{decision:'reject',reason:'内容需修改'},adminToken); assert.equal(r.status,200,JSON.stringify(r.body))
  r=await req('GET','/api/market/assets'); assert(!r.body.items.some(i=>i.id===id))
  r=await req('POST',`/api/admin/assets/lorebook/${id}/review`,{decision:'approve'},adminToken); assert.equal(r.status,200,JSON.stringify(r.body))
  // Admin key is accepted as a request header.
  const admin=async(decision,reason='')=>{const res=await fetch(`http://127.0.0.1:${app.server.address().port}/api/admin/assets/lorebook/${id}/review`,{method:'POST',headers:{'Content-Type':'application/json','x-admin-key':'gw_admin_dev_key'},body:JSON.stringify({decision,reason})});return {status:res.status,body:await res.json()}}
  r=await admin('approve'); assert.equal(r.status,200)
  r=await req('GET','/api/market/assets'); assert(r.body.items.some(i=>i.id===id))
  const original=await req('GET',`/api/market/assets/lorebook/${id}`); assert.equal(original.status,200)
  r=await req('POST',`/api/market/assets/lorebook/${id}/clone`,{},otherToken); assert.equal(r.status,201); const clonedId=r.body.item.id; assert.equal(r.body.item.visibility,'private'); assert.equal(r.body.item.sourceAssetId,id); assert.equal(r.body.item.sourceAuthorName,'p2_owner'); assert.equal(r.body.item.entries.length,2); assert.equal(r.body.sourceClonesCount,1)
  assert([403,404].includes((await req('PATCH',`/api/lorebooks/${clonedId}`,{title:'越权修改'},token)).status))
  assert([403,404].includes((await req('DELETE',`/api/lorebooks/${clonedId}`,undefined,token)).status))
  r=await req('PATCH',`/api/lorebooks/${clonedId}`,{title:'独立副本',entries:[{title:'副本条目',content:'独立内容'}]},otherToken); assert.equal(r.status,200,JSON.stringify(r.body))
  r=await req('GET',`/api/market/assets/lorebook/${id}`); assert.equal(r.status,200); assert.equal(r.body.item.title,original.body.item.title); assert.deepEqual(r.body.item.entries,original.body.item.entries)
  r=await req('POST',`/api/admin/assets/lorebook/${id}/review`,{decision:'takedown',reason:'审核下架'},adminToken); assert.equal(r.status,200,JSON.stringify(r.body))
  r=await req('GET','/api/market/assets'); assert(!r.body.items.some(i=>i.id===id))
  await req('PUT','/api/admin/config',{requireManualReview:false},adminToken)
  r=await req('PATCH',`/api/lorebooks/${id}`,{title:'尝试绕过下架'},token); assert.equal(r.status,200); assert.equal(r.body.item.auditStatus,'takedown')
  assert.equal((await req('POST','/api/personas',{name:'跨用户越权挂载',age:26,category:'他黏你',playMode:'长期陪伴',identity:'越权验证',visibility:'public',lorebookIds:[id],turnstileToken:'XXXX.DUMMY.TOKEN.XXXX'},otherToken)).status,403)
  const pubOwnerPersona=await req('POST','/api/personas',{name:'下架资产挂载隔离',age:26,category:'他黏你',playMode:'长期陪伴',identity:'资产隔离验证',visibility:'public',lorebookIds:[id],turnstileToken:'XXXX.DUMMY.TOKEN.XXXX'},token)
  assert.equal(pubOwnerPersona.status,201,JSON.stringify(pubOwnerPersona.body))
  assert.equal((await req('POST',`/api/admin/submissions/${pubOwnerPersona.body.persona.id}/review`,{decision:'approve'},adminToken)).status,200)
  const pubOwnerDetail=await req('GET',`/api/personas/${pubOwnerPersona.body.persona.id}`)
  assert.equal(pubOwnerDetail.status,200); assert.equal((pubOwnerDetail.body.persona.lorebookIds||[]).length,0)
  const pubOtherPersona=await req('POST','/api/personas',{name:'Unlisted挂载隔离',age:26,category:'他黏你',playMode:'长期陪伴',identity:'资产隔离验证',visibility:'public',lorebookIds:['p2_unlisted'],turnstileToken:'XXXX.DUMMY.TOKEN.XXXX'},otherToken)
  assert.equal(pubOtherPersona.status,201,JSON.stringify(pubOtherPersona.body))
  assert.equal((await req('POST',`/api/admin/submissions/${pubOtherPersona.body.persona.id}/review`,{decision:'approve'},adminToken)).status,200)
  const pubOtherDetail=await req('GET',`/api/personas/${pubOtherPersona.body.persona.id}`)
  assert.equal(pubOtherDetail.status,200); assert.equal((pubOtherDetail.body.persona.lorebookIds||[]).length,0)
  console.log('P2 market verification passed')
} finally {await new Promise(resolve=>app.server.close(resolve));app.db.close();fs.rmSync(dir,{recursive:true,force:true})}
