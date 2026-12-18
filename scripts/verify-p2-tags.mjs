import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createApp } from '../server/index.js'
import { loadConfig } from '../server/config.js'
import { seed } from '../server/db/seed.js'
import { TAG_CATALOG } from '../src/data/tagCatalog.js'
import { checkTextModeration } from '../server/services/moderation.js'

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'guanwo-p2-tags-'))
const config=loadConfig({dbPath:path.join(dir,'verify.sqlite'),uploadsDir:path.join(dir,'uploads'),port:0,host:'127.0.0.1',allowDemoFallback:true,adminKey:'p2_admin_key',turnstileVerifier:async token=>token==='XXXX.DUMMY.TOKEN.XXXX'})
const app=createApp({config})
let count=0
try {
  assert.equal(TAG_CATALOG.length,84)
  assert.equal(new Set(TAG_CATALOG).size,84)
  for(const tag of TAG_CATALOG) { assert.ok(tag.trim().length>=1 && tag.trim().length<=24,`标签长度异常: ${tag}`); assert.equal(checkTextModeration(tag).passed,true,`标签未通过机审: ${tag}`) }
  count++
  seed(app.db,config)
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve))
  const base=`http://127.0.0.1:${app.server.address().port}`
  async function request(method,url,body,token,admin=false) {
    const headers={}
    if(body!==undefined) headers['Content-Type']='application/json'
    if(token) headers.Authorization=`Bearer ${token}`
    if(admin) headers['X-Admin-Key']=config.adminKey
    const payload=body===undefined?undefined:JSON.stringify((url==='/api/auth/register'||url==='/api/personas')?{turnstileToken:'XXXX.DUMMY.TOKEN.XXXX',...body}:body)
    const response=await fetch(base+url,{method,headers,body:payload})
    return {status:response.status,body:await response.json()}
  }
  const get=(url,token,admin)=>request('GET',url,undefined,token,admin)
  const post=(url,body,token,admin)=>request('POST',url,body,token,admin)
  const users=[]
  for(let i=0;i<6;i++) {
    const r=await post('/api/auth/register',{email:`p2_${i}_${Date.now()}@test.local`,password:'VerifyPass!2026',nickname:`P2用户${i}`})
    assert.equal(r.status,201,JSON.stringify(r.body)); users.push(r.body.sessionToken)
  }
  const created=await post('/api/personas',{name:'P2验证角色',age:26,category:'他黏你',playMode:'长期陪伴',identity:'标签测试'},users[0])
  assert.equal(created.status,201,JSON.stringify(created.body))
  const id=created.body.persona.id, url=`/api/personas/${id}/tag-suggestions`
  const reviewed=await post(`/api/admin/submissions/${id}/review`,{decision:'approve'},undefined,true)
  assert.equal(reviewed.status,200,JSON.stringify(reviewed.body))
  assert.equal((await post(url,{tag:'温柔'})).status,401); count++
  const first=await post(url,{tag:'温柔'},users[0]); assert.equal(first.status,201,JSON.stringify(first.body)); count++
  const sid=first.body.item.id
  const duplicate=await post(url,{tag:'温柔'},users[1]); assert.equal(duplicate.status,200,JSON.stringify(duplicate.body)); assert.equal(duplicate.body.duplicated,true); assert.equal(duplicate.body.item.votesCount,2); count++
  assert.equal((await post(url,{tag:'未成年'},users[0])).status,422)
  assert.equal((await post(url,{tag:'https://example.com'},users[0])).status,422); count++
  assert.equal((await post(`/api/tag-suggestions/${sid}/vote`,{})).status,401); count++
  for(let i=2;i<5;i++) assert.equal((await post(`/api/tag-suggestions/${sid}/vote`,{},users[i])).status,200)
  const list=await get(url,users[0]); assert.equal(list.body.items.find(x=>x.id===sid).status,'approved')
  assert.ok((await get(`/api/personas/${id}`)).body.persona.tags.includes('温柔')); count++
  const custom=await post(url,{tag:'独特标签'},users[0]); assert.equal(custom.status,201,JSON.stringify(custom.body))
  const cid=custom.body.item.id
  for(let i=1;i<5;i++) assert.equal((await post(`/api/tag-suggestions/${cid}/vote`,{},users[i])).status,200)
  assert.equal((await get(url)).body.items.find(x=>x.id===cid).status,'pending'); count++
  assert.equal((await post(`/api/tag-suggestions/${cid}/review`,{decision:'approve'},users[1])).status,403); count++
  const author=await post(`/api/tag-suggestions/${cid}/review`,{decision:'approve'},users[0]); assert.equal(author.status,200,JSON.stringify(author.body)); assert.ok(author.body.personaTags.includes('独特标签')); count++
  const reject=await post(url,{tag:'另一标签'},users[0]); assert.equal(reject.status,201)
  const adminReview=await post(`/api/tag-suggestions/${reject.body.item.id}/review`,{decision:'reject'},undefined,true); assert.equal(adminReview.status,200,JSON.stringify(adminReview.body)); count++
  assert.equal((await get('/api/admin/tag-suggestions?status=all',users[1])).status,403); count++
  const adminUser=app.db.get('SELECT user_id FROM user_sessions WHERE token_hash=?', (await import('../server/middleware/auth.js')).sha256(users[5]))
  app.db.run("UPDATE users SET role='admin' WHERE id=?",adminUser.user_id)
  const directList=await get('/api/admin/tag-suggestions?status=all',users[5]); assert.equal(directList.status,200,JSON.stringify(directList.body)); count++
  const pending=await post(url,{tag:'管理员直登标签'},users[0]); assert.equal(pending.status,201,JSON.stringify(pending.body))
  const directReview=await post(`/api/tag-suggestions/${pending.body.item.id}/review`,{decision:'approve'},users[5]); assert.equal(directReview.status,200,JSON.stringify(directReview.body)); assert.ok(directReview.body.personaTags.includes('管理员直登标签')); assert.equal((await get(url,users[0])).body.items.find(x=>x.id===pending.body.item.id).status,'approved'); count++
  const dupAuto=await post(url,{tag:'直球表达'},users[0]); assert.equal(dupAuto.status,201)
  for(let i=1;i<4;i++) assert.equal((await post(`/api/tag-suggestions/${dupAuto.body.item.id}/vote`,{},users[i])).status,200)
  const fifthDup=await post(url,{tag:'直球表达'},users[4]); assert.equal(fifthDup.status,200,JSON.stringify(fifthDup.body)); assert.equal(fifthDup.body.duplicated,true); assert.equal(fifthDup.body.autoApproved,true); assert.equal(fifthDup.body.item.status,'approved'); assert.ok((await get(`/api/personas/${id}`)).body.persona.tags.includes('直球表达')); count++
  const adminList=await get('/api/admin/tag-suggestions?status=all',undefined,true); assert.equal(adminList.status,200,JSON.stringify(adminList.body)); assert.ok(adminList.body.items.some(x=>x.id===cid && x.personaName)); count++
  console.log(`P2 标签验证通过：${count} 组断言`)
} finally {
  if(app.server.listening) await app.close(); else app.db.close()
  fs.rmSync(dir,{recursive:true,force:true})
}
