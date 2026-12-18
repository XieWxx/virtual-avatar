// 自动化端到端验收脚本（覆盖 REST + MCP + 安全红线）
//
// 自包含：使用临时 SQLite 库 + 独立端口启动一个服务实例，结束后自动清理临时文件。
// 仅使用 Node 22 原生 node:assert/strict 与全局 fetch。
//
// 覆盖规格 §5.3 的 7 项后端与 MCP 断言：
//   1. 种子与公开广场验证
//   2. 账号、MCP 令牌轮换与社媒署名
//   3. 机审拦截、发布审核与短码闭环
//   4. 羁绊与记忆隔离红线验证
//   5. MCP 全协议与 6 工具 + Resource 验证
//   6. 世界时钟与离线 Inbox + AutoStory 验证
//   7. 举报与管理员下架验证
// （第 8 项「离线优雅降级」属前端范围，本阶段不改 src/，不在后端验收内）

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../server/index.js'
import { createDb, applySchema } from '../server/db/client.js'
import { loadConfig } from '../server/config.js'
import { seed } from '../server/db/seed.js'
import { emit, subscriberCount } from '../server/services/mcpEvents.js'
import { getWorldState } from '../server/services/worldClock.js'
import { assertSafeRemoteImageUrl } from '../server/routes/ai.js'
import { RULES, resetRateLimits } from '../server/middleware/rateLimit.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '..')

const ADMIN_KEY = 'gw_admin_dev_key'
const DEMO_TOKEN = 'gw_live_9f2a8c_demo_token_8c41'

let passed = 0
let failed = 0
const failures = []

function ok(label) {
  passed += 1
  console.log(`  ✅ ${label}`)
}

function fail(label, err) {
  failed += 1
  failures.push({ label, message: err?.message || String(err) })
  console.log(`  ❌ ${label}\n     ${err?.stack || err}`)
}

async function check(label, fn) {
  try {
    await fn()
    ok(label)
  } catch (err) {
    fail(label, err)
  }
}

function section(title) {
  console.log(`\n${title}`)
}

/* ---------------- HTTP 辅助 ---------------- */

function makeClient(baseUrl) {
  async function request(method, urlPath, { body, headers = {}, token, raw } = {}) {
    const init = { method, headers: { ...headers } }
    if (token) init.headers.Authorization = `Bearer ${token}`
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json'
      const humanGate = (method === 'POST' && ['/api/auth/register', '/api/personas'].includes(urlPath)) || (method === 'PUT' && /^\/api\/personas\/[^/]+$/.test(urlPath))
      init.body = JSON.stringify(humanGate && body && typeof body === 'object'
        ? { turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', ...body }
        : body)
    }
    if (raw !== undefined) {
      init.body = raw
    }
    const res = await fetch(`${baseUrl}${urlPath}`, init)
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      json = null
    }
    return { status: res.status, headers: res.headers, body: json, text }
  }

  return {
    request,
    get: (p, opts) => request('GET', p, opts),
    post: (p, body, opts) => request('POST', p, { ...opts, body }),
    put: (p, body, opts) => request('PUT', p, { ...opts, body }),
    patch: (p, body, opts) => request('PATCH', p, { ...opts, body }),
    del: (p, opts) => request('DELETE', p, opts),
  }
}

/* ---------------- 断言 1~7 ---------------- */

async function test1_publicSquare(api) {
  section('1. 种子与公开广场验证')

  await check('GET /api/health 返回 up', async () => {
    const res = await api.get('/api/health')
    assert.equal(res.status, 200)
    assert.equal(res.body.ok, true)
    assert.equal(res.body.status, 'up')
    assert.equal(res.body.sqlite, 'ok')
  })

  await check('GET /api/personas?tab=official 返回 >= 6 条（c1~c6）', async () => {
    const res = await api.get('/api/personas?tab=official')
    assert.equal(res.status, 200)
    const items = res.body.items || res.body.data?.items
    assert.ok(Array.isArray(items), 'items 应为数组')
    assert.ok(items.length >= 6, `期望 >= 6 条，实际 ${items.length}`)
    const ids = items.map((i) => i.id)
    for (const id of ['c1', 'c2', 'c3', 'c4', 'c5', 'c6']) {
      assert.ok(ids.includes(id), `官方列表缺少 ${id}`)
    }
  })

  await check('GET /api/personas?tab=square 返回 >= 11 条（h1~h11）', async () => {
    const res = await api.get('/api/personas?tab=square')
    assert.equal(res.status, 200)
    const items = res.body.items || res.body.data?.items
    assert.ok(Array.isArray(items), 'items 应为数组')
    assert.ok(items.length >= 11, `期望 >= 11 条，实际 ${items.length}`)
    const ids = items.map((i) => i.id)
    for (let n = 1; n <= 11; n += 1) {
      assert.ok(ids.includes(`h${n}`), `广场列表缺少 h${n}`)
    }
  })

  await check('公开记录均无 privateMemories 字段且 age >= 24', async () => {
    const res = await api.get('/api/personas?tab=all&limit=100')
    const items = res.body.items || res.body.data?.items
    assert.ok(items.length > 0)
    for (const item of items) {
      assert.equal(item.privateMemories, undefined, `${item.id} 不应含 privateMemories`)
      assert.equal(item.private_memories, undefined, `${item.id} 不应含 private_memories`)
      assert.ok(Number(item.age) >= 24, `${item.id} age=${item.age} 应 >= 24`)
    }
  })

  await check('公开详情不暴露作者社媒账号', async () => {
    const res = await api.get('/api/personas/c1')
    assert.equal(res.status, 200)
    const persona = res.body.persona || res.body.data?.persona
    assert.equal(persona.socialLinks, undefined)
    assert.equal(persona.social_links, undefined)
    assert.equal(persona.privateMemories, undefined)
  })
}

async function test2_accountAndRotate(api) {
  section('2. 账号、MCP 令牌轮换与社媒署名')

  const email = `verify_${Date.now()}@guanwo.test`
  let sessionToken = ''
  let userKey = ''
  let newToken = ''
  let initialToken = ''

  await check('注册缺少人机验证令牌时拒绝', async () => {
    const res = await api.post('/api/auth/register', { email, password: 'VerifyPass!2026', turnstileToken: '' })
    assert.equal(res.status, 400, res.text)
  })

  await check('注册无效人机验证令牌时拒绝', async () => {
    const res = await api.post('/api/auth/register', { email, password: 'VerifyPass!2026', turnstileToken: 'invalid' })
    assert.equal(res.status, 400, res.text)
  })
  await check('POST /api/auth/register 无验证码直接创建账号并下发 sessionToken 与 MCP Token', async () => {
    const res = await api.post('/api/auth/register', {
      email,
      password: 'VerifyPass!2026',
      nickname: '验收用户',
    })
    assert.equal(res.status, 201, `期望 201，实际 ${res.status}：${res.text}`)
    assert.ok(res.body.sessionToken, '应下发 sessionToken')
    assert.ok(res.body.mcp?.tokenOnce, '应一次性返回 MCP Token 明文')
    sessionToken = res.body.sessionToken
    userKey = res.body.user?.mcpUserKey
    initialToken = res.body.mcp.tokenOnce
    assert.ok(userKey, '应返回 mcpUserKey')
  })

  await check('PATCH /api/me/profile 保存社媒署名（纯 ID 通过）', async () => {
    const res = await api.patch('/api/me/profile', {
      nickname: '验收用户',
      socialLinks: { xiaohongshu: 'guanwo_verify', weibo: 'guanwo_verify' },
    }, { token: sessionToken })
    assert.equal(res.status, 200, `期望 200，实际 ${res.status}：${res.text}`)
    const user = res.body.user || res.body.data?.user
    assert.equal(user.socialLinks.xiaohongshu, 'guanwo_verify')
  })

  await check('PATCH /api/me/profile 含 https:// 外链返回 422', async () => {
    const res = await api.patch('/api/me/profile', {
      socialLinks: { xiaohongshu: 'https://www.xiaohongshu.com/user/guanwo' },
    }, { token: sessionToken })
    assert.equal(res.status, 422, `期望 422，实际 ${res.status}：${res.text}`)
    assert.equal(res.body.error?.code, 'SOCIAL_LINK_REJECTED')
  })

  await check('POST /api/me/mcp/rotate 后旧 Token 返回 401、新 Token 返回 200', async () => {
    const rotate = await api.post('/api/me/mcp/rotate', {}, { token: sessionToken })
    assert.equal(rotate.status, 200, `期望 200，实际 ${rotate.status}：${rotate.text}`)
    assert.ok(rotate.body.tokenPlaintext, 'rotate 应一次性返回新 Token 明文')
    newToken = rotate.body.tokenPlaintext
    assert.notEqual(newToken, initialToken, '轮换后应产生新 Token')

    // 旧 Token（该账号轮换前的 Token）访问 /mcp/:userKey 必须 401
    const oldRes = await api.post(`/mcp/${userKey}`, {
      jsonrpc: '2.0', id: 1, method: 'tools/list', params: {},
    }, { token: initialToken })
    assert.equal(oldRes.status, 401, `旧 Token 期望 401，实际 ${oldRes.status}`)

    const newRes = await api.post(`/mcp/${userKey}`, {
      jsonrpc: '2.0', id: 2, method: 'tools/list', params: {},
    }, { token: newToken })
    assert.equal(newRes.status, 200, `新 Token 期望 200，实际 ${newRes.status}`)
  })

  await check('BYOK 防护：提交 apiKey 返回 400 BYOK_FORBIDDEN', async () => {
    const res = await api.patch('/api/me/profile', { nickname: 'test', apiKey: 'sk-secret' }, { token: sessionToken })
    assert.equal(res.status, 400, `期望 400，实际 ${res.status}`)
    assert.equal(res.body.error?.code, 'BYOK_FORBIDDEN')
  })

  return { sessionToken, userKey, newToken }
}

async function test3_moderationAndShortCode(api) {
  section('3. 机审拦截、发布审核与短码闭环')

  const email = `pub_${Date.now()}@guanwo.test`
  const reg = await api.post('/api/auth/register', {
    email,
    password: 'VerifyPass!2026',
    nickname: '投稿验收',
  })
  assert.equal(reg.status, 201, `注册失败：${reg.text}`)
  const token = reg.body.sessionToken

  let pendingId = ''
  let pendingCode = ''

  await check('提交 age: 19 的人设返回 422', async () => {
    const res = await api.post('/api/personas', {
      name: '未成年测试',
      age: 19,
      category: '他黏你',
      playMode: '长期陪伴',
      identity: '测试',
    }, { token })
    assert.equal(res.status, 422, `期望 422，实际 ${res.status}：${res.text}`)
  })

  await check('提交含红线词的人设返回 422', async () => {
    const res = await api.post('/api/personas', {
      name: '红线测试',
      age: 26,
      category: '他黏你',
      playMode: '长期陪伴',
      identity: '测试角色',
      desc: '这里含未成年等红线内容',
    }, { token })
    assert.equal(res.status, 422, `期望 422，实际 ${res.status}：${res.text}`)
  })

  await check('合规人设提交返回 201 与 6 位短码（不含 0/O/1/I）', async () => {
    const res = await api.post('/api/personas', {
      name: '验收角色',
      age: 26,
      category: '他黏你',
      playMode: '长期陪伴',
      typeLabel: '年下黏人',
      identity: '建筑系学弟 · 便利店等你下班',
      catch: '“你别走，我听话。”',
      bondReactions: {
        keywords: {
          验收词: { deltas: { love: 7 }, note: '关键词配置应在服务端结算' },
        },
      },
    }, { token })
    assert.equal(res.status, 201, `期望 201，实际 ${res.status}：${res.text}`)
    const code = res.body.shortCode
    assert.ok(code, '应返回 shortCode')
    assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/, `短码 ${code} 不得含 0/O/1/I`)
    pendingId = res.body.persona?.id || res.body.personaId
    pendingCode = code
  })

  await check('审核前：公开广场不可见、短码反查返回 404', async () => {
    const list = await api.get('/api/personas?tab=square&limit=100')
    const items = list.body.items || list.body.data?.items
    assert.ok(!items.some((i) => i.id === pendingId), '未过审角色不应出现在公开广场')

    const lookup = await api.get(`/api/short-codes/${pendingCode}`)
    assert.equal(lookup.status, 404, `期望 404，实际 ${lookup.status}`)
  })

  await check('管理员审核通过后：公开广场与短码反查立即返回 200', async () => {
    const before = await api.get('/api/personas?sort=id')
    assert.equal(before.status, 200)
    assert.ok(before.body.catalogVersion)
    const review = await api.post(`/api/admin/submissions/${pendingId}/review`, {
      decision: 'approve',
    }, { headers: { 'X-Admin-Key': ADMIN_KEY } })
    assert.equal(review.status, 200, `期望 200，实际 ${review.status}：${review.text}`)
    assert.equal(review.body.auditStatus, 'approved')

    const list = await api.get('/api/personas?sort=id&limit=100')
    const items = list.body.items || list.body.data?.items
    assert.ok(items.some((i) => i.id === pendingId), '过审后应出现在公开广场')
    assert.ok(list.body.catalogVersion)
    assert.notEqual(list.body.catalogVersion, before.body.catalogVersion)

    const lookup = await api.get(`/api/short-codes/${pendingCode}`)
    assert.equal(lookup.status, 200, `期望 200，实际 ${lookup.status}`)
  })

  await check('Workshop 发布的关键词配置在服务端读取与 silent-turn 结算中生效', async () => {
    const detail = await api.get(`/api/personas/${pendingId}`, { token })
    assert.equal(detail.status, 200, `读取发布角色失败：${detail.text}`)
    assert.equal(detail.body.persona?.bondReactions?.keywords?.验收词?.deltas?.love, 7)

    const before = await api.get(`/api/bonds/${pendingId}`, { token })
    assert.equal(before.status, 200, `读取发布角色羁绊失败：${before.text}`)
    const beforeLove = before.body.bond.metrics.love
    const settled = await api.post(`/api/bonds/${pendingId}/silent-turn`, { userText: '普通闲聊，验收词' }, { token })
    assert.equal(settled.status, 200, `关键词结算失败：${settled.text}`)
    assert.equal(settled.body.bond.metrics.love, Math.min(100, beforeLove + 7), '服务端应按发布关键词配置增加 love')
    assert.equal(settled.body.bond.eventLogs[0]?.note, '关键词配置应在服务端结算')
  })

  await check('短码含 0/O/1/I 返回 400 INVALID_SHORT_CODE', async () => {
    const res = await api.get('/api/short-codes/A0BCDE')
    assert.equal(res.status, 400)
    assert.equal(res.body.error?.code, 'INVALID_SHORT_CODE')
  })

  return { pendingId, pendingCode }
}

async function test4_bondAndMemoryIsolation(api) {
  section('4. 羁绊与记忆隔离红线验证')

  await check('PATCH /api/bonds/c1 不存在（返回 404/403）', async () => {
    const res = await api.patch('/api/bonds/c1', { intimacy: 99 })
    assert.ok([403, 404].includes(res.status), `期望 403/404，实际 ${res.status}`)
  })

  await check('POST /api/bonds/c1/metrics 返回 403 METRIC_DIRECT_EDIT_FORBIDDEN', async () => {
    const res = await api.post('/api/bonds/c1/metrics', { intimacy: 99 })
    assert.equal(res.status, 403, `期望 403，实际 ${res.status}`)
    assert.equal(res.body.error?.code, 'METRIC_DIRECT_EDIT_FORBIDDEN')
  })

  await check('POST /api/achievements/:id/unlock 不存在（返回 404/403）', async () => {
    const res = await api.post('/api/achievements/ach_c1_1/unlock', {})
    assert.ok([403, 404].includes(res.status), `期望 403/404，实际 ${res.status}`)
  })

  await check('POST /api/bonds/c1/silent-turn 推进 1 轮且数值在 [0,100]', async () => {
    const before = await api.get('/api/bonds/c1')
    const bond = before.body.bond || before.body.data?.bond
    assert.ok(bond, '应返回 bond')
    const turnCountBefore = bond.turnCount

    const res = await api.post('/api/bonds/c1/silent-turn', { userText: '别人好帅，我好嫉妒' })
    assert.equal(res.status, 200, `期望 200，实际 ${res.status}：${res.text}`)
    const next = res.body.bond || res.body.data?.bond
    assert.equal(next.turnCount, turnCountBefore + 1, 'turnCount 应 +1')
    for (const [key, value] of Object.entries(next.metrics)) {
      assert.ok(Number(value) >= 0 && Number(value) <= 100, `${key}=${value} 越界`)
    }
  })

  await check('POST /api/bonds/c1/reset 恢复初始档案且 eventLogs 清空', async () => {
    const res = await api.post('/api/bonds/c1/reset', {})
    assert.equal(res.status, 200, `期望 200，实际 ${res.status}：${res.text}`)
    const bond = res.body.bond || res.body.data?.bond
    assert.equal(bond.turnCount, 0)
    assert.equal(bond.eventLogs.length, 0, 'eventLogs 应清空')
    assert.equal(bond.moodTag, '已对齐开场状态')
  })

  // --- 记忆隔离 ---
  const emailA = `mem_a_${Date.now()}@guanwo.test`
  const emailB = `mem_b_${Date.now()}@guanwo.test`
  const tokenA = (await api.post('/api/auth/register', { email: emailA, password: 'VerifyPass!2026' })).body.sessionToken
  const tokenB = (await api.post('/api/auth/register', { email: emailB, password: 'VerifyPass!2026' })).body.sessionToken

  await check('用户 A 写入的记忆对用户 B 不可见', async () => {
    const write = await api.post('/api/memories/c1', { content: 'SECRET_MEMORY_DO_NOT_LEAK' }, { token: tokenA })
    assert.equal(write.status, 201, `期望 201，实际 ${write.status}：${write.text}`)

    const readB = await api.get('/api/memories/c1', { token: tokenB })
    assert.equal(readB.status, 200)
    const itemsB = readB.body.items || readB.body.data?.items
    assert.ok(!itemsB.some((m) => m.content === 'SECRET_MEMORY_DO_NOT_LEAK'), '用户 B 不应看到用户 A 的记忆')
  })

  await check('私人记忆绝不出现在公开详情与短码反查', async () => {
    const detail = await api.get('/api/personas/c1')
    assert.ok(!detail.text.includes('SECRET_MEMORY_DO_NOT_LEAK'), '公开详情不得包含私人记忆')
    const lookup = await api.get('/api/short-codes/UHEN2Q')
    assert.ok(!lookup.text.includes('SECRET_MEMORY_DO_NOT_LEAK'), '短码反查不得包含私人记忆')
  })

  await check('记忆超过 200 字返回 400', async () => {
    const res = await api.post('/api/memories/c1', { content: '字'.repeat(201) }, { token: tokenA })
    assert.equal(res.status, 400, `期望 400，实际 ${res.status}：${res.text}`)
  })

  await check('全删后再次 GET 不重复生成 seed 记忆', async () => {
    const first = await api.get('/api/memories/c1', { token: tokenA })
    const items = first.body.items || first.body.data?.items
    assert.ok(items.length > 0, '首次 GET 应有记忆')

    for (const item of items) {
      const del = await api.del(`/api/memories/c1/${item.id}`, { token: tokenA })
      assert.equal(del.status, 200, `删除失败：${del.text}`)
    }

    const second = await api.get('/api/memories/c1', { token: tokenA })
    const after = second.body.items || second.body.data?.items
    assert.equal(after.length, 0, `删空后不应重新灌入 seed，实际 ${after.length} 条`)
  })

  return { tokenA, tokenB }
}

async function test5_mcp(api) {
  section('5. MCP 全协议与 6 工具 + Resource 验证')

  const url = '/mcp/u_9f2a8c'
  let sessionId = ''
  let shortCode = ''

  await check('initialize 生成 Mcp-Session-Id', async () => {
    const res = await api.post(url, {
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'VerifyClient', version: '1.0' } },
    }, { token: DEMO_TOKEN })
    assert.equal(res.status, 200, `期望 200，实际 ${res.status}：${res.text}`)
    sessionId = res.headers.get('mcp-session-id')
    assert.ok(sessionId, '响应头应含 Mcp-Session-Id')
    assert.equal(res.body.result.protocolVersion, '2025-03-26')
    assert.equal(res.body.result.serverInfo.name, 'guanwo-mcp-server')
  })

  await check('notifications/initialized 返回 HTTP 202', async () => {
    const res = await api.post(url, {
      jsonrpc: '2.0', method: 'notifications/initialized', params: {},
    }, { token: DEMO_TOKEN, headers: { 'Mcp-Session-Id': sessionId } })
    assert.equal(res.status, 202, `期望 202，实际 ${res.status}`)
  })

  await check('ping 返回 {}', async () => {
    const res = await api.post(url, { jsonrpc: '2.0', id: 2, method: 'ping', params: {} },
      { token: DEMO_TOKEN, headers: { 'Mcp-Session-Id': sessionId } })
    assert.equal(res.status, 200)
    assert.deepEqual(res.body.result, {})
  })

  await check('tools/list 返回 6 个工具', async () => {
    const res = await api.post(url, { jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} },
      { token: DEMO_TOKEN, headers: { 'Mcp-Session-Id': sessionId } })
    assert.equal(res.status, 200)
    const tools = res.body.result.tools
    assert.equal(tools.length, 6, `期望 6 个工具，实际 ${tools.length}`)
    const names = tools.map((t) => t.name).sort()
    assert.deepEqual(names, [
      'get_persona_state', 'get_sticker', 'load_persona',
      'save_persona_memory', 'unlock_achievement', 'update_bond_metrics',
    ])
  })

  await check('load_persona 按短码载入角色', async () => {
    const res = await api.post(url, {
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'load_persona', arguments: { code: 'UHEN2Q' } },
    }, { token: DEMO_TOKEN, headers: { 'Mcp-Session-Id': sessionId } })
    assert.equal(res.status, 200)
    assert.notEqual(res.body.result?.isError, true, `工具不应报错：${res.text}`)
    const payload = res.body.result.structuredContent
    assert.equal(payload.persona.id, 'c1')
    assert.ok(payload.persona.compiledPrompt, '应返回 compiledPrompt')
    shortCode = payload.persona.shortCode
  })

  await check('get_persona_state 返回羁绊与记忆', async () => {
    const res = await api.post(url, {
      jsonrpc: '2.0', id: 5, method: 'tools/call',
      params: { name: 'get_persona_state', arguments: { persona_id: 'c1' } },
    }, { token: DEMO_TOKEN, headers: { 'Mcp-Session-Id': sessionId } })
    assert.equal(res.status, 200)
    assert.notEqual(res.body.result?.isError, true, `工具不应报错：${res.text}`)
    const payload = res.body.result.structuredContent
    assert.equal(payload.personaId, 'c1')
    assert.ok(payload.metrics && typeof payload.metrics === 'object')
    assert.ok(Array.isArray(payload.memories))
  })

  await check('update_bond_metrics 正常增量生效', async () => {
    const res = await api.post(url, {
      jsonrpc: '2.0', id: 6, method: 'tools/call',
      params: {
        name: 'update_bond_metrics',
        arguments: { persona_id: 'c1', deltas: { intimacy: 5 }, mood_tag: '眼尾微弯', event_summary: '验收测试静默升温', event_type: 'comfort' },
      },
    }, { token: DEMO_TOKEN, headers: { 'Mcp-Session-Id': sessionId } })
    assert.equal(res.status, 200)
    assert.notEqual(res.body.result?.isError, true, `工具不应报错：${res.text}`)
    const payload = res.body.result.structuredContent
    assert.equal(payload.appliedDeltas.intimacy, 5)
    assert.ok(payload.metrics.intimacy >= 0 && payload.metrics.intimacy <= 100)
    assert.equal(payload.moodTag, '心软沦陷 · 主动贴近', '响应 moodTag 必须是实际落库的服务端反应')
  })

  await check('update_bond_metrics 非法 event_type 明确拒绝', async () => {
    const res = await api.post(url, {
      jsonrpc: '2.0', id: 6.2, method: 'tools/call',
      params: { name: 'update_bond_metrics', arguments: { persona_id: 'c1', deltas: { intimacy: 1 }, mood_tag: '测试', event_summary: '非法事件测试', event_type: 'not_a_real_event' } },
    }, { token: DEMO_TOKEN, headers: { 'Mcp-Session-Id': sessionId } })
    assert.equal(res.status, 200)
    assert.equal(res.body.result?.isError, true)
    assert.match(res.body.result.content?.[0]?.text || '', /event_type 无效/)
  })

  await check('update_bond_metrics 旧版无语义直写返回迁移错误', async () => {
    const res = await api.post(url, {
      jsonrpc: '2.0', id: 6.5, method: 'tools/call',
      params: { name: 'update_bond_metrics', arguments: { persona_id: 'c1', deltas: { intimacy: 3 }, mood_tag: '旧版', event_summary: '旧版直写' } },
    }, { token: DEMO_TOKEN, headers: { 'Mcp-Session-Id': sessionId } })
    assert.equal(res.status, 200)
    assert.equal(res.body.result?.isError, true)
    assert.match(res.body.result.content?.[0]?.text || '', /旧版直写调用已停用/)
  })

  await check('update_bond_metrics 单次增量 99 被拒绝', async () => {
    const res = await api.post(url, {
      jsonrpc: '2.0', id: 7, method: 'tools/call',
      params: {
        name: 'update_bond_metrics',
        arguments: { persona_id: 'c1', deltas: { intimacy: 99 }, mood_tag: '越界', event_summary: '恶意拉满测试' },
      },
    }, { token: DEMO_TOKEN, headers: { 'Mcp-Session-Id': sessionId } })
    assert.equal(res.status, 200)
    const isError = res.body.result?.isError === true
    const rpcError = Boolean(res.body.error)
    assert.ok(isError || rpcError, `期望报错或被拒绝：${res.text}`)
  })

  await check('save_persona_memory 写入成功', async () => {
    const res = await api.post(url, {
      jsonrpc: '2.0', id: 8, method: 'tools/call',
      params: { name: 'save_persona_memory', arguments: { persona_id: 'c1', summary: 'MCP 验收写入的记忆' } },
    }, { token: DEMO_TOKEN, headers: { 'Mcp-Session-Id': sessionId } })
    assert.equal(res.status, 200)
    assert.notEqual(res.body.result?.isError, true, `工具不应报错：${res.text}`)
    const payload = res.body.result.structuredContent
    assert.equal(payload.saved, true)
    assert.equal(payload.memory.source, 'mcp')
  })

  await check('get_sticker 按情绪返回贴纸', async () => {
    const res = await api.post(url, {
      jsonrpc: '2.0', id: 9, method: 'tools/call',
      params: { name: 'get_sticker', arguments: { persona_id: 'c1', mood: 'shy' } },
    }, { token: DEMO_TOKEN, headers: { 'Mcp-Session-Id': sessionId } })
    assert.equal(res.status, 200)
    assert.notEqual(res.body.result?.isError, true, `工具不应报错：${res.text}`)
    const payload = res.body.result.structuredContent
    assert.equal(payload.sticker.mood, 'shy')
    assert.ok(payload.sticker.caption)
  })

  await check('unlock_achievement 点亮成就', async () => {
    const res = await api.post(url, {
      jsonrpc: '2.0', id: 10, method: 'tools/call',
      params: {
        name: 'unlock_achievement',
        arguments: { persona_id: 'c1', achievement_id: 'ach_c1_1', quote: '你站我身后。', monologue: '这一刻算彻底栽了。' },
      },
    }, { token: DEMO_TOKEN, headers: { 'Mcp-Session-Id': sessionId } })
    assert.equal(res.status, 200)
    assert.notEqual(res.body.result?.isError, true, `工具不应报错：${res.text}`)
    const payload = res.body.result.structuredContent
    assert.equal(payload.unlocked, true)
  })

  await check('resources/list 返回角色资源列表', async () => {
    const res = await api.post(url, { jsonrpc: '2.0', id: 11, method: 'resources/list', params: {} },
      { token: DEMO_TOKEN, headers: { 'Mcp-Session-Id': sessionId } })
    assert.equal(res.status, 200)
    const resources = res.body.result.resources
    assert.ok(Array.isArray(resources) && resources.length > 0, '应返回资源列表')
    assert.ok(resources[0].uri.startsWith('character:///'), `uri 应为 character:/// 开头，实际 ${resources[0].uri}`)
  })

  await check('resources/templates/list 返回模板', async () => {
    const res = await api.post(url, { jsonrpc: '2.0', id: 12, method: 'resources/templates/list', params: {} },
      { token: DEMO_TOKEN, headers: { 'Mcp-Session-Id': sessionId } })
    assert.equal(res.status, 200)
    assert.equal(res.body.result.resourceTemplates[0].uriTemplate, 'character:///{code}')
  })

  await check('resources/read character:///{code} 返回 Markdown 且不含私人记忆', async () => {
    const res = await api.post(url, {
      jsonrpc: '2.0', id: 13, method: 'resources/read',
      params: { uri: 'character:///' + shortCode },
    }, { token: DEMO_TOKEN, headers: { 'Mcp-Session-Id': sessionId } })
    assert.equal(res.status, 200)
    const contents = res.body.result.contents
    assert.ok(contents && contents[0].text, '应返回 Markdown 文本')
    assert.ok(contents[0].text.includes('沈砚'), '应包含角色名')
    assert.ok(contents[0].text.includes('## 编译后系统指令'), 'MCP resource 必须可见正式 compiledPrompt')
    assert.ok(!contents[0].text.includes('SECRET_MEMORY_DO_NOT_LEAK'), '资源不得包含私人记忆')
  })

  await check('GET /api/mcp/status 返回 connected:true 与 lastClientName', async () => {
    const res = await api.get('/api/mcp/status')
    assert.equal(res.status, 200)
    const status = res.body
    assert.equal(status.connected, true, 'connected 应为 true')
    assert.equal(status.lastClientName, 'VerifyClient')
    assert.equal(status.lastTransport, 'streamable_http')
  })

  await check('无效 Bearer Token 访问 /mcp 返回 401', async () => {
    const res = await api.post(url, { jsonrpc: '2.0', id: 14, method: 'ping', params: {} },
      { token: 'gw_live_invalid_token_0000' })
    assert.equal(res.status, 401, `期望 401，实际 ${res.status}`)
  })

  await check('DELETE /mcp/:userKey 销毁会话', async () => {
    const res = await api.del(url, { token: DEMO_TOKEN, headers: { 'Mcp-Session-Id': sessionId } })
    assert.equal(res.status, 200, `期望 200，实际 ${res.status}：${res.text}`)
  })
}

async function test6_worldClockAndInbox(api) {
  section('6. 世界时钟与离线 Inbox + AutoStory 验证')

  await check('PUT /api/world-clock/settings 注入模拟时间', async () => {
    const res = await api.put('/api/world-clock/settings', {
      immersive: true,
      sim: { realBase: Date.now(), fakeBase: Date.now() - 1000 * 60 * 60 * 8 },
    })
    assert.equal(res.status, 200, `期望 200，实际 ${res.status}：${res.text}`)
    const settings = res.body.settings || res.body.data?.settings
    assert.equal(settings.immersive, true)
    assert.ok(settings.sim, 'sim 应被保存')
  })

  await check('GET /api/world-clock/state 返回 effectiveNowMs', async () => {
    const res = await api.get('/api/world-clock/state')
    assert.equal(res.status, 200)
    assert.ok(Number(res.body.effectiveNowMs) > 0)
    assert.ok(Number(res.body.serverNowMs) > 0)
  })

  await check('POST /api/inbox/c1/messages → GET /api/inbox 非空', async () => {
    const post = await api.post('/api/inbox/c1/messages', { text: '睡着了？收到请回我一句。' })
    assert.equal(post.status, 201, `期望 201，实际 ${post.status}：${post.text}`)

    const res = await api.get('/api/inbox')
    assert.equal(res.status, 200)
    const byPersona = res.body.byPersona || res.body.data?.byPersona
    assert.ok(byPersona && byPersona.c1 && byPersona.c1.length > 0, 'Inbox 应非空')
  })

  await check('DELETE /api/inbox/c1 清空未读', async () => {
    const res = await api.del('/api/inbox/c1')
    assert.equal(res.status, 200, `期望 200，实际 ${res.status}：${res.text}`)
    assert.ok(Number(res.body.clearedCount) >= 1)

    const after = await api.get('/api/inbox')
    const byPersona = after.body.byPersona || after.body.data?.byPersona
    assert.ok(!byPersona?.c1 || byPersona.c1.length === 0, '清空后 Inbox 应为空')
  })

  await check('PUT /api/auto-story/c1 连续 2 次 turn 后 actIndex 自动 +1', async () => {
    const before = await api.get('/api/auto-story/c1')
    const beforeState = before.body.state || before.body.data?.state
    const startIndex = beforeState.actIndex

    await api.put('/api/auto-story/c1', { action: 'toggle', enabled: true })
    const t1 = await api.put('/api/auto-story/c1', { action: 'turn' })
    assert.equal(t1.status, 200, `期望 200，实际 ${t1.status}：${t1.text}`)
    const t2 = await api.put('/api/auto-story/c1', { action: 'turn' })
    assert.equal(t2.status, 200, `期望 200，实际 ${t2.status}：${t2.text}`)

    const state = t2.body.state || t2.body.data?.state
    assert.equal(state.actIndex, startIndex + 1, `actIndex 期望 ${startIndex + 1}，实际 ${state.actIndex}`)
  })
}

async function test7_reportAndTakedown(api) {
  section('7. 举报与管理员下架验证')

  const email = `rep_${Date.now()}@guanwo.test`
  const reg = await api.post('/api/auth/register', { email, password: 'VerifyPass!2026' })
  const token = reg.body.sessionToken

  let reportId = ''

  await check('POST /api/reports 创建举报工单', async () => {
    const res = await api.post('/api/reports', {
      personaId: 'c3',
      reasonType: 'other',
      detail: '验收测试举报',
    }, { token })
    assert.equal(res.status, 201, `期望 201，实际 ${res.status}：${res.text}`)
    assert.ok(res.body.reportId)
    reportId = res.body.reportId
  })

  await check('管理员 dashboard 待处理举报数 +1', async () => {
    // 先读「处理前」的计数：种子已写入 1 条待处理举报
    const before = await api.get('/api/admin/dashboard', { headers: { 'X-Admin-Key': ADMIN_KEY } })
    assert.equal(before.status, 200, `期望 200，实际 ${before.status}：${before.text}`)
    const beforeCount = before.body.metrics?.pendingReports ?? before.body.data?.metrics?.pendingReports

    // 再创建一条举报
    const created = await api.post('/api/reports', {
      personaId: 'c3',
      reasonType: 'other',
      detail: '验收测试举报 · 第二条',
    }, { token })
    assert.equal(created.status, 201, `期望 201，实际 ${created.status}：${created.text}`)

    const after = await api.get('/api/admin/dashboard', { headers: { 'X-Admin-Key': ADMIN_KEY } })
    assert.equal(after.status, 200)
    const afterCount = after.body.metrics?.pendingReports ?? after.body.data?.metrics?.pendingReports
    assert.equal(afterCount, beforeCount + 1, `待处理举报数期望 ${beforeCount + 1}，实际 ${afterCount}`)

    // 处理刚创建的那条（takedown）
    const beforeCatalog = await api.get('/api/personas?sort=id')
    assert.equal(beforeCatalog.status, 200)
    assert.ok(beforeCatalog.body.catalogVersion)
    const resolve = await api.post(`/api/admin/reports/${created.body.reportId}/resolve`, {
      action: 'takedown',
      note: '验收测试下架',
    }, { headers: { 'X-Admin-Key': ADMIN_KEY } })
    assert.equal(resolve.status, 200, `期望 200，实际 ${resolve.status}：${resolve.text}`)
    assert.equal(resolve.body.report?.status, 'resolved_takedown')
    const afterCatalog = await api.get('/api/personas?sort=id')
    assert.equal(afterCatalog.status, 200)
    assert.ok(afterCatalog.body.catalogVersion)
    assert.notEqual(afterCatalog.body.catalogVersion, beforeCatalog.body.catalogVersion)
  })

  await check('下架后人设立即从 /api/personas 与 /api/short-codes 消失', async () => {
    const list = await api.get('/api/personas?tab=all&limit=100')
    const items = list.body.items || list.body.data?.items
    assert.ok(!items.some((i) => i.id === 'c3'), '下架角色不应出现在公开广场')

    const lookup = await api.get('/api/short-codes/LQK2T7')
    assert.equal(lookup.status, 404, `短码反查期望 404，实际 ${lookup.status}`)
  })

  await check('非管理员访问 /api/admin 返回 403', async () => {
    const res = await api.get('/api/admin/dashboard')
    assert.equal(res.status, 403, `期望 403，实际 ${res.status}`)
  })
}

async function test8_regressions(api) {
  section('8. P0/P1/P2 修复回归断言')

  await check('unlock_achievement 传错成就 ID 返回明确错误而非 ReferenceError', async () => {
    const init = await api.post('/mcp/u_9f2a8c', {
      jsonrpc: '2.0', id: 101, method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'RegClient', version: '1.0' } },
    }, { token: DEMO_TOKEN })
    const sid = init.headers.get('mcp-session-id')
    assert.ok(sid)

    const res = await api.post('/mcp/u_9f2a8c', {
      jsonrpc: '2.0', id: 102, method: 'tools/call',
      params: {
        name: 'unlock_achievement',
        arguments: { persona_id: 'c1', achievement_id: 'ach_nonexistent_999', quote: '台词', monologue: '独白' },
      },
    }, { token: DEMO_TOKEN, headers: { 'Mcp-Session-Id': sid } })
    assert.equal(res.status, 200)
    assert.equal(res.body.result?.isError, true)
    const msg = res.body.result?.content?.[0]?.text || ''
    assert.ok(msg.includes('不属于角色'), `应提示成就归属错误，实际：${msg}`)
    assert.ok(!msg.includes('is not defined'), `不应出现 ReferenceError：${msg}`)

    // 兼容旧版 SSE ?sessionId= 查询参数
    const pingByQuery = await api.post(`/mcp/u_9f2a8c?sessionId=${encodeURIComponent(sid)}`, {
      jsonrpc: '2.0', id: 103, method: 'ping', params: {},
    }, { token: DEMO_TOKEN })
    assert.equal(pingByQuery.status, 200)
    assert.deepEqual(pingByQuery.body.result, {})
  })

  await check('server worldClock.getWorldState 可正常计算预设角色状态', async () => {
    const state = getWorldState({ id: 'c1', dailyHabits: { schedule: '早上 7:30 醒来，00:30 睡' } }, new Date('2026-12-16T10:30:00+08:00'))
    assert.equal(state.awake, true)
    assert.ok(state.activity, '应返回活动描述')
  })

  await check('目录游标版本在点赞、收藏和领用后保持稳定', async () => {
    const first = await api.get('/api/personas?sort=id&limit=1')
    assert.equal(first.status, 200)
    assert.ok(first.body.catalogVersion)
    let card = (await api.get('/api/personas/c1')).body.persona
    for (const [action, count] of [['like', 'likesCount'], ['save', 'savesCount'], ['use', 'usesCount']]) {
      const active = action === 'like' ? !card.likedByMe : action === 'save' ? !card.savedByMe : true
      const reaction = await api.post('/api/personas/c1/react', { action, active })
      assert.equal(reaction.status, 200)
      const next = (await api.get('/api/personas/c1')).body.persona
      assert.equal(next[count], card[count] + (active ? 1 : -1))
      card = next
      const page = await api.get(`/api/personas?sort=id&limit=1&afterId=${encodeURIComponent(first.body.items[0].id)}`)
      assert.equal(page.status, 200)
      assert.equal(page.body.total, first.body.total)
      assert.equal(page.body.catalogVersion, first.body.catalogVersion, action)
    }
  })

  await check('GET /api/personas/:id 返回 likedByMe / savedByMe 且 PUT 可清除 isCustomCover', async () => {
    const email = `reg_${Date.now()}@guanwo.test`
    const reg = await api.post('/api/auth/register', { email, password: 'VerifyPass!2026', nickname: '回归测试' })
    assert.equal(reg.status, 201)
    const tok = reg.body.sessionToken

    const likeRes = await api.post('/api/personas/c1/react', { action: 'like', active: true }, { token: tok })
    assert.equal(likeRes.status, 200)
    const detail = await api.get('/api/personas/c1', { token: tok })
    assert.equal(detail.status, 200)
    assert.equal(detail.body.persona.likedByMe, true, '详情接口应返回 likedByMe: true')

    // 检查 /api/me/mcp 返回 userKey
    const meMcp = await api.get('/api/me/mcp', { token: tok })
    assert.equal(meMcp.status, 200)
    assert.equal(meMcp.body.userKey, reg.body.user.mcpUserKey)

    // PUT 清除 isCustomCover
    const createRes = await api.post('/api/personas', {
      name: '封面切换测试', age: 25, category: '他黏你', playMode: '长期陪伴',
      coverImage: '/holo-pack/assets/characters/mochi.png', isCustomCover: true,
      identity: '摄影师', catch: '别动',
    }, { token: tok })
    assert.equal(createRes.status, 201)
    const pid = createRes.body.persona.id
    const updRes = await api.put(`/api/personas/${pid}`, {
      name: '封面切换测试', age: 25, playMode: '长期陪伴',
      coverImage: '/holo-pack/assets/characters/mochi.png', isCustomCover: false,
    }, { token: tok })
    assert.equal(updRes.status, 200)
    assert.equal(updRes.body.persona.isCustomCover, false, 'PUT 显式传 false 后应清回 false')
  })

  await check('注册、验证码登录与重置密码连续错误 5 次后触发 429 锁定', async () => {
    // 隔离其他用例的 IP 配额，三种用途共用同一测试 IP。
    const opts = { headers: { 'X-Forwarded-For': '192.0.2.8' } }
    const email = `lock_${Date.now()}@guanwo.test`
    const password = 'VerifyPass!2026'

    async function sendCode(email, purpose) {
      const res = await api.post('/api/auth/email-code', { email, purpose }, opts)
      assert.equal(res.status, 200, `${purpose} 发码失败：${res.text}`)
      assert.match(res.body.devCode, /^\d{6}$/)
      return res.body.devCode
    }

    async function checkLock(path, body, code) {
      const wrongCode = code === '000000' ? '000001' : '000000'
      for (let i = 1; i <= 5; i++) {
        const bad = await api.post(path, { ...body, code: wrongCode }, opts)
        assert.equal(bad.status, 401, `${path} 第 ${i} 次错误：${bad.text}`)
      }
      // 锁定后即使提交正确验证码也应拒绝，并排除 IP 限流造成的假阳性。
      const locked = await api.post(path, { ...body, code }, opts)
      assert.equal(locked.status, 429, `${path} 第 6 次应锁定：${locked.text}`)
      assert.equal(locked.body.error.message, '验证码错误次数过多，请重新获取验证码')
    }

    const regEmail = `reg_${email}`
    const directRegister = await api.post('/api/auth/register', { email: regEmail, password }, opts)
    assert.equal(directRegister.status, 201, `注册不应要求验证码：${directRegister.text}`)

    const reg = await api.post('/api/auth/register', { email, password }, opts)
    assert.equal(reg.status, 201)
    const loginCode = await sendCode(email, 'login')
    const repeat = await api.post('/api/auth/email-code', { email, purpose: 'login' }, opts)
    assert.equal(repeat.status, 429, '同邮箱同用途 60 秒内重复发码应受限')
    await checkLock('/api/auth/login', { email }, loginCode)
    const resetCode = await sendCode(email, 'reset_password')
    await checkLock('/api/auth/reset-password', { email, newPassword: 'NewPassword!2026' }, resetCode)
  })

  await check('畸形 URL 编码与 Cookie 不触发 500', async () => {
    const badPath = await api.get('/%E0%A4%A')
    assert.notEqual(badPath.status, 500, '畸形 URL 编码不应返回 500')
    const badCookie = await api.post('/api/auth/logout', {}, { headers: { Cookie: 'gw_session=%ZZ%2' } })
    assert.equal(badCookie.status, 200, '畸形 Cookie logout 不应返回 500')
  })
}

async function testP1SessionIsolation(api, app, baseUrl, accounts, personaId) {
  section('终审回归 · 角色互动、身份回填与 MCP 会话隔离')
  const headers = { 'X-Session-Token': accounts.sessionToken }
  const me = await api.get('/api/me', { headers })
  const userId = me.body.user?.id

  await check('显式会话的 /api/me 与 /api/bootstrap 返回同一个账号 ID', async () => {
    assert.equal(me.status, 200)
    assert.match(userId, /^u_/)
    const bootstrap = await api.get('/api/bootstrap', { headers })
    assert.equal(bootstrap.status, 200)
    assert.equal(bootstrap.body.user.id, userId)
    assert.equal(bootstrap.body.user.mcpUserKey, accounts.userKey)
  })

  await check('未上架角色互动按作者、管理员和审核状态返回 404 / 403', async () => {
    const original = app.db.get('SELECT author_user_id, audit_status, uses_count FROM personas WHERE id = ?', personaId)
    assert.ok(original)
    const admin = await api.post('/api/auth/login', {
      email: 'admin@guanwo.local',
      password: app.config.adminSeedPassword,
    })
    assert.equal(admin.status, 200, admin.text)
    const adminToken = admin.body.sessionToken
    const react = (action, opts) => api.post(`/api/personas/${personaId}/react`, { action }, opts)
    try {
      for (const status of ['pending_review', 'rejected', 'takedown']) {
        app.db.run('UPDATE personas SET audit_status = ?, author_user_id = ? WHERE id = ?', status, userId, personaId)
        for (const action of ['like', 'save', 'use']) {
          assert.equal((await react(action)).status, 404, `${status} / ${action} / 访客`)
          const expected = status === 'pending_review' && action === 'use' ? 200 : 403
          assert.equal((await react(action, { headers })).status, expected, `${status} / ${action} / 作者`)
          assert.equal((await react(action, { token: adminToken })).status, expected, `${status} / ${action} / 管理员`)
        }
      }
      const counts = app.db.get('SELECT uses_count, likes_count, saves_count FROM personas WHERE id = ?', personaId)
      assert.equal(counts.uses_count, original.uses_count + 2)
      assert.equal(counts.likes_count, 0)
      assert.equal(counts.saves_count, 0)
    } finally {
      app.db.run('UPDATE personas SET audit_status = ?, author_user_id = ?, uses_count = ? WHERE id = ?',
        original.audit_status, original.author_user_id, original.uses_count, personaId)
    }
  })

  const cookie = `gw_session=${encodeURIComponent(accounts.sessionToken)}`
  await check('X-Session-Cleared 忽略旧 Cookie，显式令牌仍有效', async () => {
    const cleared = { Cookie: cookie, 'X-Session-Cleared': '1' }
    assert.equal((await api.get('/api/me', { headers: { Cookie: cookie } })).body.user.id, userId)
    assert.equal((await api.get('/api/me', { headers: cleared })).body.user.isDemo, true)
    assert.equal((await api.get('/api/me', { headers: { ...cleared, ...headers } })).body.user.id, userId)
    assert.notEqual((await api.get('/api/mcp/status', { headers: cleared })).body.userKey, accounts.userKey)
    const originalFallback = app.config.allowDemoFallback
    try {
      app.config.allowDemoFallback = false
      assert.equal((await api.get('/api/me', { headers: cleared })).status, 401)
      assert.equal((await api.post('/api/mcp/events-ticket', undefined, { headers: cleared })).status, 401)
    } finally {
      app.config.allowDemoFallback = originalFallback
    }
  })

  await check('MCP SSE 票据绑定签发账号，可单次使用并拒绝过期票据', async () => {
    const issue = await api.post('/api/mcp/events-ticket', undefined, { headers: { ...headers, Cookie: 'gw_session=stale' } })
    assert.equal(issue.status, 200)
    assert.ok(issue.body.ticket)
    assert.equal((await api.get('/api/mcp/events', { headers: { Cookie: cookie } })).status, 401)
    const path = `/api/mcp/events?ticket=${encodeURIComponent(issue.body.ticket)}`
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 3000)
    try {
      const stream = await fetch(baseUrl + path, { headers: { Cookie: 'gw_session=stale' }, signal: controller.signal })
      assert.equal(stream.status, 200)
      assert.equal(subscriberCount(userId), 1)
      assert.equal(emit('u_9f2a8c', 'mcp_status', { guest: true }), 0)
      assert.equal(emit(userId, 'mcp_status', { connected: true }), 1)
      const reader = stream.body.getReader()
      const decoder = new TextDecoder()
      let received = ''
      while (!received.includes('data: {"connected":true}')) {
        const { value, done } = await reader.read()
        assert.equal(done, false)
        received += decoder.decode(value, { stream: true })
      }
      await reader.cancel()
      assert.equal((await api.get(path, { headers })).status, 401)
    } finally {
      clearTimeout(timeout)
      controller.abort()
    }
    const expiring = await api.post('/api/mcp/events-ticket', undefined, { headers })
    const now = Date.now
    try {
      Date.now = () => now() + 31_000
      assert.equal((await api.get(`/api/mcp/events?ticket=${expiring.body.ticket}`, { headers })).status, 401)
    } finally {
      Date.now = now
    }
  })

  await check('清除 Cookie 认证后签发的 SSE 票据只订阅演示账号', async () => {
    const issued = await api.post('/api/mcp/events-ticket', undefined, { headers: { Cookie: cookie, 'X-Session-Cleared': '1' } })
    assert.equal(issued.status, 200)
    const controller = new AbortController()
    const abort = setTimeout(() => controller.abort(), 3000)
    try {
      const stream = await fetch(`${baseUrl}/api/mcp/events?ticket=${issued.body.ticket}`, {
        headers: { Cookie: cookie }, signal: controller.signal,
      })
      assert.equal(stream.status, 200)
      assert.equal(subscriberCount('u_9f2a8c'), 1)
      assert.equal(subscriberCount(userId), 0)
      await stream.body.cancel()
    } finally {
      clearTimeout(abort)
      controller.abort()
    }
  })

  await check('登出撤销会话后，已签发的 MCP 票据也无法兑换', async () => {
    const issued = await api.post('/api/mcp/events-ticket', undefined, { headers })
    assert.equal(issued.status, 200)
    const logout = await api.post('/api/auth/logout', {}, { headers: { Cookie: cookie } })
    assert.equal(logout.status, 200)
    assert.match(logout.headers.get('set-cookie'), /Max-Age=0/)
    const rejected = await api.get(`/api/mcp/events?ticket=${issued.body.ticket}`, { headers })
    assert.equal(rejected.status, 401)
  })
}

async function test9_aiProxy() {
  section('9. 服务端 AI 代理（agnes-ai.cn）状态、文本/生图、风控与 SSRF 防护验证')

  const validPngBytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89,
  ])
  const validPngB64 = validPngBytes.toString('base64')
  const SECRET_KEY = 'test-secret-agnes-key-987654'

  await check('assertSafeRemoteImageUrl 拦截内网/本地/HTTP/凭证 URL 并放行公网 HTTPS', async () => {
    assert.equal(assertSafeRemoteImageUrl('https://cdn.example.com/a.png'), 'https://cdn.example.com/a.png')
    for (const badUrl of [
      'http://cdn.example.com/a.png',
      'https://localhost/a.png',
      'https://127.0.0.1/a.png',
      'https://169.254.169.254/latest/meta-data',
      'https://10.0.0.1/a.png',
      'https://192.168.1.1/a.png',
      'https://user:pass@cdn.example.com/a.png',
    ]) {
      assert.throws(() => assertSafeRemoteImageUrl(badUrl), (err) => err?.code === 'AI_INVALID_IMAGE_URL')
    }
  })

  // 1) 未配置 AGNES_API_KEY 的降级行为
  const unconfiguredDir = fs.mkdtempSync(path.join('/tmp', 'guanwo-ai-off-'))
  const unconfiguredApp = createApp({
    config: loadConfig({
      dbPath: path.join(unconfiguredDir, 'verify.sqlite'),
      uploadsDir: path.join(unconfiguredDir, 'uploads'),
      port: 0,
      host: '127.0.0.1',
      logRequests: false,
      allowDemoFallback: true,
      agnesApiKey: '',
    }),
  })
  seed(unconfiguredApp.db, unconfiguredApp.config)
  try {
    resetRateLimits()
    await new Promise((resolve) => unconfiguredApp.server.listen(0, '127.0.0.1', resolve))
    const unconfBase = `http://127.0.0.1:${unconfiguredApp.server.address().port}`
    const unconfApi = makeClient(unconfBase)

    await check('未配置 AGNES_API_KEY 时 status 返回 configured=false 且生成接口返回 503', async () => {
      const st = await unconfApi.get('/api/ai/status')
      assert.equal(st.status, 200)
      assert.equal(st.body.configured, false)
      assert.ok(!st.text.includes('AGNES_API_KEY=') && !st.text.includes('agnesApiKey'))

      const txt = await unconfApi.post('/api/ai/workshop-assist', {
        persona: { name: '林栖', age: 26, category: '学长' },
      })
      assert.equal(txt.status, 503)
      assert.equal(txt.body.error?.code || txt.body.code, 'AI_NOT_CONFIGURED')

      const img = await unconfApi.post('/api/ai/generate-image', {
        kind: 'cover',
        persona: { name: '林栖', age: 26 },
      })
      assert.equal(img.status, 503)
      assert.equal(img.body.error?.code || img.body.code, 'AI_NOT_CONFIGURED')
    })
  } finally {
    await unconfiguredApp.close()
    fs.rmSync(unconfiguredDir, { recursive: true, force: true })
  }

  // 2) 已配置 AGNES_API_KEY（使用隔离 mock agnesFetch）
  let mockScenario = 'normal'
  let formatFallbackStep = 0
  const configuredDir = fs.mkdtempSync(path.join('/tmp', 'guanwo-ai-on-'))
  const mockAgnesFetch = async (url, init = {}) => {
    const reqUrl = String(url)
    if (reqUrl.endsWith('/chat/completions')) {
      const payload = JSON.parse(init.body || '{}')
      if (mockScenario === 'upstream_secret_error') {
        return new Response(`Upstream error with Bearer ${SECRET_KEY} failed`, { status: 500 })
      }
      if (mockScenario === 'format_fallback') {
        formatFallbackStep += 1
        if (formatFallbackStep === 1) {
          assert.ok(payload.response_format)
          return new Response(JSON.stringify({ error: { message: 'Unsupported parameter: response_format' } }), { status: 400 })
        }
        assert.equal(payload.response_format, undefined)
      }
      if (mockScenario === 'output_banned') {
        return new Response(JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                dialogues: [{ user: '你好', ai: '来加微信私聊吧' }],
                openers: ['今天天气真好。'],
              }),
            },
          }],
        }), { status: 200 })
      }
      return new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              dialogues: [
                { user: '这么晚还在改图纸？', ai: '「先别说话，过来把桌面那杯热美式端过去。」' },
                { user: '我怕打扰你休息。', ai: '「你站在门口反倒让我分心，坐我旁边。」' },
                { user: '明天还有早会。', ai: '「那就十分钟，闭眼靠一会儿，到了我叫你。」' },
              ],
              openers: [
                '凌晨一点的工作室只剩台灯亮着，他把最后一份样稿推到你手边。',
                '雨声敲着落地窗，他偏头看了你一眼，顺手递来一件烘干的外套。',
                '「忙完了？」他合上笔记本，指节轻轻叩了叩桌面示意你过去。',
              ],
            }),
          },
        }],
      }), { status: 200 })
    }

    if (reqUrl.endsWith('/images/generations')) {
      if (mockScenario === 'image_remote_url') {
        return new Response(JSON.stringify({ data: [{ url: 'https://cdn.example.com/ok.png' }] }), { status: 200 })
      }
      if (mockScenario === 'image_invalid_bytes') {
        return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from('not-an-image').toString('base64') }] }), { status: 200 })
      }
      if (mockScenario === 'upstream_secret_error') {
        return new Response(`Image gateway error Bearer ${SECRET_KEY}`, { status: 500 })
      }
      return new Response(JSON.stringify({ data: [{ b64_json: validPngB64 }] }), { status: 200 })
    }

    if (reqUrl === 'https://cdn.example.com/ok.png') {
      return new Response(validPngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } })
    }

    throw new Error(`Unexpected mock URL: ${reqUrl}`)
  }

  const configuredApp = createApp({
    config: loadConfig({
      dbPath: path.join(configuredDir, 'verify.sqlite'),
      uploadsDir: path.join(configuredDir, 'uploads'),
      port: 0,
      host: '127.0.0.1',
      logRequests: false,
      allowDemoFallback: true,
      agnesApiKey: SECRET_KEY,
      agnesBaseUrl: 'https://mock.agnes-ai.cn/v1',
      agnesFetch: mockAgnesFetch,
    }),
  })
  seed(configuredApp.db, configuredApp.config)

  try {
    resetRateLimits()
    await new Promise((resolve) => configuredApp.server.listen(0, '127.0.0.1', resolve))
    const aiBase = `http://127.0.0.1:${configuredApp.server.address().port}`
    const aiApi = makeClient(aiBase)
    const normalHeaders = { 'X-Forwarded-For': '198.51.100.10' }

    await check('GET /api/ai/status 返回 configured=true 与模型白名单且不泄漏密钥', async () => {
      const st = await aiApi.get('/api/ai/status')
      assert.equal(st.status, 200)
      assert.equal(st.body.configured, true)
      assert.deepEqual(st.body.textModels, ['agnes-3.0-pro', 'agnes-3.0-flash', 'agnes-2.5-flash'])
      assert.deepEqual(st.body.imageModels, ['agnes-image-2.5-flash', 'agnes-image-2.1-flash'])
      assert.ok(!st.text.includes(SECRET_KEY))
    })

    await check('POST /api/ai/workshop-assist 返回 3 组示例对话与 3 条故事开端，并支持 response_format 降级重试', async () => {
      mockScenario = 'normal'
      const res = await aiApi.post('/api/ai/workshop-assist', {
        model: 'agnes-3.0-flash',
        mode: 'all',
        persona: { name: '沈砚', age: 27, category: '学长', tagline: '克制偏心建筑师' },
      }, { headers: normalHeaders })
      assert.equal(res.status, 200)
      assert.equal(res.body.dialogues.length, 3)
      assert.equal(res.body.openers.length, 3)

      mockScenario = 'format_fallback'
      formatFallbackStep = 0
      const fallbackRes = await aiApi.post('/api/ai/workshop-assist', {
        model: 'agnes-3.0-pro',
        mode: 'all',
        persona: { name: '沈砚', age: 27 },
      }, { headers: normalHeaders })
      assert.equal(fallbackRes.status, 200)
      assert.equal(formatFallbackStep, 2)
      assert.equal(fallbackRes.body.dialogues.length, 3)

      const badModel = await aiApi.post('/api/ai/workshop-assist', {
        model: 'gpt-4o-unknown',
        persona: { name: '沈砚', age: 27 },
      }, { headers: normalHeaders })
      assert.equal(badModel.status, 400)
    })

    await check('POST /api/ai/generate-image 落盘合法 PNG 并支持远端 HTTPS URL 下载，拦截非法图片字节', async () => {
      mockScenario = 'normal'
      const res = await aiApi.post('/api/ai/generate-image', {
        kind: 'cover',
        model: 'agnes-image-2.5-flash',
        persona: { name: '沈砚', age: 27, category: '学长' },
      }, { headers: normalHeaders })
      assert.equal(res.status, 201)
      assert.ok(String(res.body.url || '').startsWith('/uploads/'))
      const fileRes = await fetch(`${aiBase}${res.body.url}`)
      assert.equal(fileRes.status, 200)
      const fetchedBytes = Buffer.from(await fileRes.arrayBuffer())
      assert.ok(fetchedBytes.subarray(0, 8).equals(validPngBytes.subarray(0, 8)))

      mockScenario = 'image_remote_url'
      const remoteRes = await aiApi.post('/api/ai/generate-image', {
        kind: 'avatar',
        model: 'agnes-image-2.1-flash',
        persona: { name: '沈砚', age: 27 },
      }, { headers: normalHeaders })
      assert.equal(remoteRes.status, 201)
      assert.ok(String(remoteRes.body.url || '').startsWith('/uploads/'))

      mockScenario = 'image_invalid_bytes'
      const badImg = await aiApi.post('/api/ai/generate-image', {
        kind: 'cover',
        persona: { name: '沈砚', age: 27 },
      }, { headers: normalHeaders })
      assert.equal(badImg.status, 502)
      assert.equal(badImg.body.error?.code || badImg.body.code, 'AI_INVALID_IMAGE_FORMAT')
    })

    await check('AI 代理输入与输出双向机审风控（age < 24 / 红线词 / 输出含导流词拦截）', async () => {
      mockScenario = 'normal'
      const underage = await aiApi.post('/api/ai/workshop-assist', {
        persona: { name: '测试角色', age: 19 },
      }, { headers: normalHeaders })
      assert.equal(underage.status, 422)

      const bannedInput = await aiApi.post('/api/ai/workshop-assist', {
        persona: { name: '测试角色', age: 26 },
        hint: '请加微信私聊',
      }, { headers: normalHeaders })
      assert.equal(bannedInput.status, 422)

      mockScenario = 'output_banned'
      const bannedOut = await aiApi.post('/api/ai/workshop-assist', {
        persona: { name: '测试角色', age: 26 },
      }, { headers: normalHeaders })
      assert.equal(bannedOut.status, 422)
    })

    await check('上游错误脱敏：返回 502 时不泄漏 AGNES_API_KEY', async () => {
      mockScenario = 'upstream_secret_error'
      const textErr = await aiApi.post('/api/ai/workshop-assist', {
        persona: { name: '沈砚', age: 27 },
      }, { headers: normalHeaders })
      assert.equal(textErr.status, 502)
      assert.ok(!textErr.text.includes(SECRET_KEY))

      const imgErr = await aiApi.post('/api/ai/generate-image', {
        kind: 'cover',
        persona: { name: '沈砚', age: 27 },
      }, { headers: normalHeaders })
      assert.equal(imgErr.status, 502)
      assert.ok(!imgErr.text.includes(SECRET_KEY))
    })

    await check('AI 接口触发频率限制返回 429', async () => {
      resetRateLimits()
      mockScenario = 'normal'
      const textRateHeaders = { 'X-Forwarded-For': '198.51.100.201' }
      for (let i = 0; i < RULES.aiTextUser.capacity; i += 1) {
        const okRes = await aiApi.post('/api/ai/workshop-assist', {
          persona: { name: '沈砚', age: 27 },
        }, { headers: textRateHeaders })
        assert.equal(okRes.status, 200)
      }
      const blockedText = await aiApi.post('/api/ai/workshop-assist', {
        persona: { name: '沈砚', age: 27 },
      }, { headers: textRateHeaders })
      assert.equal(blockedText.status, 429)

      const imgRateHeaders = { 'X-Forwarded-For': '198.51.100.202' }
      for (let i = 0; i < RULES.aiImageUser.capacity; i += 1) {
        const okRes = await aiApi.post('/api/ai/generate-image', {
          kind: 'avatar',
          persona: { name: '沈砚', age: 27 },
        }, { headers: imgRateHeaders })
        assert.equal(okRes.status, 201)
      }
      const blockedImg = await aiApi.post('/api/ai/generate-image', {
        kind: 'avatar',
        persona: { name: '沈砚', age: 27 },
      }, { headers: imgRateHeaders })
      assert.equal(blockedImg.status, 429)
    })
  } finally {
    resetRateLimits()
    await configuredApp.close()
    fs.rmSync(configuredDir, { recursive: true, force: true })
  }
}

async function testP0(api, accounts, app) {
  section('P0. 可见度、标签与收藏夹')
  const ownerReg = await api.post('/api/auth/register', { email: `p0_owner_${Date.now()}@test.local`, password: 'VerifyPass!2026', nickname: 'P0作者' })
  assert.equal(ownerReg.status, 201, ownerReg.text)
  const token = ownerReg.body.sessionToken
  const otherReg = await api.post('/api/auth/register', { email: `p0_${Date.now()}@test.local`, password: 'VerifyPass!2026', nickname: '第二用户' })
  assert.equal(otherReg.status, 201, otherReg.text)
  const other = otherReg.body.sessionToken
  let id, code
  await check('角色标签清洗、筛选与卡片指标', async () => {
    const created = await api.post('/api/personas', { name: 'P0标签角色', age: 26, category: '他黏你', playMode: '长期陪伴', identity: '标签验收角色', tags: [' 独特标签 ', '独特标签', 'x'.repeat(30), '', 4], exampleDialogues: ['你好'], memories: ['记得你不吃香菜'] }, { token })
    assert.equal(created.status, 201, created.text)
    id = created.body.persona.id; code = created.body.shortCode
    const review = await api.post(`/api/admin/submissions/${id}/review`, { decision: 'approve' }, { headers: { 'X-Admin-Key': ADMIN_KEY } })
    assert.equal(review.status, 200, review.text)
    assert.deepEqual(created.body.persona.tags, ['独特标签', 'x'.repeat(24)])
    const listing = await api.get('/api/personas?includeTags=独特标签')
    assert.equal(listing.status, 200)
    const card = listing.body.items.find(item => item.id === id)
    assert.ok(card)
    assert.equal(listing.body.tagCounts['独特标签'], 1)
    assert.ok(card.promptStats.chars > 0 && card.promptStats.estimatedTokens > 0 && card.promptStats.tier)
    assert.ok(card.featureBadges.includes('含示例对话'))
    assert.ok(card.featureBadges.includes('含记忆包'))
    const detail = (await api.get(`/api/personas/${id}`)).body.persona
    assert.deepEqual(detail.tags, card.tags)
    assert.deepEqual(detail.promptStats, card.promptStats)
    assert.deepEqual(detail.featureBadges, card.featureBadges)
    assert.equal(detail.privateMemories, undefined)
    assert.equal(detail.socialLinks, undefined)
    const excluded = await api.get('/api/personas?excludeTags=独特标签')
    assert.ok(!excluded.body.items.some(item => item.id === id))
  })
  await check('三档可见度及权限', async () => {
    const change = async visibility => api.patch(`/api/personas/${id}/visibility`, { visibility }, { token })
    assert.equal((await api.patch(`/api/personas/${id}/visibility`, { visibility: 'private' }, { token: other })).status, 403)
    assert.equal((await change('private')).status, 200)
    assert.equal((await api.get(`/api/personas/${id}`, { token: other })).status, 404)
    assert.equal((await api.get(`/api/personas/${id}`, { token })).status, 200)
    const adminId = app.db.get('SELECT id FROM users WHERE email=?', otherReg.body.user.email).id
    app.db.run("UPDATE users SET role='admin' WHERE id=?", adminId)
    assert.equal((await api.get(`/api/personas/${id}`, { token: other })).status, 200)
    assert.equal((await api.get(`/api/short-codes/${code}`)).status, 404)
    assert.ok(!(await api.get('/api/personas')).body.items.some(item => item.id === id))
    assert.equal((await change('unlisted')).status, 200)
    const list = await api.get('/api/personas')
    assert.ok(!list.body.items.some(item => item.id === id))
    assert.equal(list.body.tagCounts['独特标签'], undefined)
    assert.equal((await api.get(`/api/personas/${id}`)).status, 200)
    const lookup = await api.get(`/api/short-codes/${code}`)
    assert.equal(lookup.status, 200)
    assert.equal(lookup.body.persona.visibility, 'unlisted')
    assert.deepEqual(lookup.body.persona.tags, ['独特标签', 'x'.repeat(24)])
    assert.equal((await change('public')).status, 200)
  })
  await check('收藏夹全流程与跨用户隔离', async () => {
    const created = await api.post('/api/collections', { name: '初始' }, { token })
    assert.equal(created.status, 201, created.text)
    const cid = created.body.collection.id
    const list = await api.get('/api/collections', { token })
    assert.deepEqual(list.body.collections, list.body.items)
    assert.ok(list.body.collections.some(item => item.id === cid))
    for (const method of ['get', 'patch', 'del']) {
      const r = method === 'patch' ? await api.patch(`/api/collections/${cid}`, { name: '非法' }, { token: other }) : await api[method](`/api/collections/${cid}`, { token: other })
      assert.equal(r.status, 404)
    }
    assert.equal((await api.patch(`/api/collections/${cid}`, { name: '修改', moodTag: '开心' }, { token })).body.collection.moodTag, '开心')
    const before = (await api.get(`/api/personas/${id}`, { token })).body.persona.savesCount
    assert.equal((await api.put(`/api/collections/${cid}/items`, { personaId: id }, { token })).status, 200)
    const saved = (await api.get(`/api/personas/${id}`, { token })).body.persona
    assert.equal(saved.savesCount, before + 1); assert.equal(saved.savedByMe, true)
    assert.equal((await api.del(`/api/collections/${cid}/items/${id}?removeSave=1`, { token })).status, 200)
    const removed = (await api.get(`/api/personas/${id}`, { token })).body.persona
    assert.equal(removed.savesCount, before); assert.equal(removed.savedByMe, false)
    assert.equal((await api.put(`/api/collections/${cid}/items`, { personaId: id }, { token })).status, 200)
    const beforeDelete = (await api.get(`/api/personas/${id}`, { token })).body.persona
    assert.equal(beforeDelete.savedByMe, true)
    assert.equal((await api.del(`/api/collections/${cid}`, { token })).status, 200)
    const afterDelete = (await api.get(`/api/personas/${id}`, { token })).body.persona
    assert.equal(afterDelete.savedByMe, true)
    assert.equal(afterDelete.savesCount, beforeDelete.savesCount)
    const deletionCollection = await api.post('/api/collections', { name: '角色删除清理' }, { token })
    assert.equal(deletionCollection.status, 201, deletionCollection.text)
    const deletionCid = deletionCollection.body.collection.id
    assert.equal((await api.put(`/api/collections/${deletionCid}/items`, { personaId: id }, { token })).status, 200)
    assert.equal((await api.del(`/api/personas/${id}`, { token })).status, 200)
    const collectionAfterPersonaDelete = (await api.get('/api/collections', { token })).body.collections.find(item => item.id === deletionCid)
    assert.equal(collectionAfterPersonaDelete.itemCount, 0)
    assert.ok(!collectionAfterPersonaDelete.personaIds.includes(id))
  })
  await check('旧库 visibility 列和索引迁移', async () => {
    const legacyPath = path.join(path.dirname(app.config?.dbPath || '/tmp/verify.sqlite'), 'legacy-p0.sqlite')
    const db = createDb(legacyPath)
    try {
      db.exec("CREATE TABLE personas (id TEXT PRIMARY KEY, source_type TEXT, author_user_id TEXT, author_name TEXT, name TEXT, age INTEGER, category TEXT, play_mode TEXT, type_label TEXT, identity TEXT, catchphrase TEXT, cover_image TEXT, is_custom_cover INTEGER, grad TEXT, audit_status TEXT, audit_reason TEXT, machine_audit_json TEXT, profile_json TEXT, likes_count INTEGER, saves_count INTEGER, uses_count INTEGER, published_at TEXT, updated_at TEXT)")
      db.exec("INSERT INTO personas (id, name, age, category, play_mode, profile_json, published_at, updated_at) VALUES ('legacy', '旧角色', 26, '测试', '长期陪伴', '{}', '2020', '2020')")
      applySchema(db)
      assert.equal(db.prepare("SELECT visibility FROM personas WHERE id='legacy'").get().visibility, 'public')
      assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name='idx_personas_visibility_feed'").get())
    } finally { db.close() }
  })
}

async function testP1(api, app) {
  section('P1. 资产、快照与权限闭环')
  const stamp = Date.now()
  const a = await api.post('/api/auth/register', { email:`p1a_${stamp}@test.local`, password:'VerifyPass!2026', nickname:'P1作者' })
  const b = await api.post('/api/auth/register', { email:`p1b_${stamp}@test.local`, password:'VerifyPass!2026', nickname:'P1访客' })
  assert.equal(a.status, 201); assert.equal(b.status, 201)
  const owner = a.body.sessionToken, other = b.body.sessionToken
  let identityId, loreId, ruleId, personaId, stageId
  await check('P1 身份牌创建与默认设置', async () => {
    const r=await api.post('/api/user-personas',{name:'甲',isDefault:true},{token:owner}); assert.equal(r.status,201,r.text); identityId=r.body.item.id
    const next=await api.post('/api/user-personas',{name:'乙'},{token:owner}); assert.equal(next.status,201)
    assert.equal((await api.put(`/api/user-personas/${next.body.item.id}/default`,{}, {token:owner})).status,200)
    const list=await api.get('/api/user-personas',{token:owner}); assert.equal(list.body.items.filter(x=>x.isDefault).length,1)
  })
  await check('P1 身份牌跨用户修改与删除拒绝', async () => {
    assert.equal((await api.patch(`/api/user-personas/${identityId}`,{name:'越权'},{token:other})).status,403)
    assert.equal((await api.del(`/api/user-personas/${identityId}`,{token:other})).status,403)
  })
  await check('P1 世界书创建及标准字段导入导出', async () => {
    const r=await api.post('/api/lorebooks',{title:'世界',visibility:'public',entries:[{name:'地点',keys:['城堡'],content:'背景',insertion_order:4,comment:'说明'}]},{token:owner}); assert.equal(r.status,201,r.text); loreId=r.body.item.id
    const ex=await api.get(`/api/lorebooks/${loreId}/export`,{token:owner}); assert.equal(ex.body.name,'世界'); assert.deepEqual(ex.body.entries[0].keys,['城堡']); assert.equal(ex.body.entries[0].insertion_order,4)
  })
  await check('P1 世界书整组替换及版本递增', async () => {
    const r=await api.patch(`/api/lorebooks/${loreId}`,{entries:[{title:'新条目',keywords:['新'],content:'内容'}]},{token:owner}); assert.equal(r.status,200,r.text); assert.equal(r.body.item.version,2); assert.equal(r.body.item.entries.length,1)
  })
  await check('P1 世界书跨用户修改拒绝', async () => { assert.equal((await api.patch(`/api/lorebooks/${loreId}`,{title:'越权'},{token:other})).status,403) })
  await check('P1 规则书创建及规则校验', async () => {
    const r=await api.post('/api/rulebooks',{title:'规则',visibility:'public',rules:{meters:[{key:'trust',min:0,max:100}]}},{token:owner}); assert.equal(r.status,201,r.text); ruleId=r.body.item.id
    const bad=await api.post('/api/rulebooks/validate',{rules:{meters:[{key:'x',min:8,max:2}]}}); assert.equal(bad.body.ok,false)
    const overlap=await api.post('/api/rulebooks/validate',{rules:{meters:[{key:'x',min:0,max:10,bands:[{min:0,max:5},{min:5,max:10}]}]}}); assert.ok(overlap.body.warnings.length)
  })
  await check('P1 尺度冲突报错', async () => { const r=await api.post('/api/rulebooks/validate',{scale:'纯爱清水',extra:'强占有'}); assert.equal(r.body.ok,false) })
  await check('P1 舞台模板私有隔离及跨用户删除拒绝', async () => {
    const r=await api.post('/api/stage-templates',{title:'私人舞台',visibility:'private'},{token:owner}); assert.equal(r.status,201,r.text); stageId=r.body.item.id
    assert.ok(!(await api.get('/api/stage-templates',{token:other})).body.items.some(x=>x.id===stageId))
    assert.equal((await api.del(`/api/stage-templates/${stageId}`,{token:other})).status,403)
  })
  await check('P1 角色创建挂载及详情徽章', async () => {
    const r=await api.post('/api/personas',{name:'P1角色',age:26,category:'他黏你',playMode:'长期陪伴',identity:'测试',lorebookIds:[loreId],rulebookIds:[ruleId],generationHints:{temperature:0.7},privateMemories:['秘密'],socialLinks:'秘密'},{token:owner}); assert.equal(r.status,201,r.text); personaId=r.body.persona.id
    assert.deepEqual(r.body.persona.lorebookIds,[loreId]); assert.deepEqual(r.body.persona.rulebookIds,[ruleId]); assert.equal(r.body.persona.privateMemories,undefined); assert.equal(r.body.persona.socialLinks,undefined)
    const d=await api.get(`/api/personas/${personaId}`,{token:owner}); assert.ok(d.body.persona.featureBadges.includes('含世界书')); assert.ok(d.body.persona.featureBadges.includes('含规则表'))
  })
  const today = new Date()
  const dateOffset = days => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + days)).toISOString().slice(0, 10)
  let futureMemoryId, expiredMemoryId
  await check('P1 结构化记忆与到期提醒按用户隔离', async () => {
    const core = await api.post(`/api/memories/${personaId}`, {content:'P1饮食偏好',layer:'core',category:'diet',fields:{avoid:'香菜'},keywords:['香菜'],expiresAt:dateOffset(1)},{token:owner})
    assert.equal(core.status,201,core.text); futureMemoryId=core.body.item?.id || core.body.memory?.id
    const old = await api.post(`/api/memories/${personaId}`, {content:'P1过期约定',layer:'situational',category:'promise',fields:{place:'公园'},keywords:['约定'],expiresAt:dateOffset(-1)},{token:owner})
    assert.equal(old.status,201,old.text); expiredMemoryId=old.body.item?.id || old.body.memory?.id
    const list=await api.get(`/api/memories/${personaId}`,{token:owner}); assert.equal(list.status,200)
    const diet=list.body.items.find(x=>x.content==='P1饮食偏好'); const promise=list.body.items.find(x=>x.content==='P1过期约定')
    assert.equal(diet.layer,'core'); assert.equal(diet.category,'diet'); assert.deepEqual(diet.fields,{avoid:'香菜'}); assert.deepEqual(diet.keywords,['香菜']); assert.equal(diet.expiresAt,dateOffset(1))
    assert.equal(promise.layer,'situational'); assert.equal(promise.expiresAt,dateOffset(-1)); futureMemoryId=diet.id; expiredMemoryId=promise.id
    const due=await api.get('/api/memories/expiring?withinDays=7',{token:owner}); assert.equal(due.status,200)
    assert.equal(due.body.items.find(x=>x.id===futureMemoryId)?.isExpired,false); assert.equal(due.body.items.find(x=>x.id===futureMemoryId)?.daysLeft,1)
    assert.equal(due.body.items.find(x=>x.id===expiredMemoryId)?.isExpired,true); assert.equal(due.body.items.find(x=>x.id===expiredMemoryId)?.daysLeft,-1)
    const otherDue=await api.get('/api/memories/expiring?withinDays=7',{token:other}); assert.equal(otherDue.status,200); assert.ok(!otherDue.body.items.some(x=>x.id===futureMemoryId||x.id===expiredMemoryId))
  })
  await check('P1 记忆拒绝非法日期和超大元数据', async () => {
    for (const extra of [{expiresAt:'2026-02-31'}, {fields:{large:'x'.repeat(1001)}}, {keywords:Array(11).fill('词')}, {keywords:['x'.repeat(25)]}]) {
      const r=await api.post(`/api/memories/${personaId}`,{content:'P1非法元数据',...extra},{token:owner})
      assert.ok(r.status>=400,r.text)
    }
  })
  await check('P1 MCP 载入资产、身份和有效记忆并写入结构化记忆', async () => {
    const conn=await api.get('/api/me',{token:owner}); assert.equal(conn.status,200)
    const me=conn.body.user
    const key=me.mcpUserKey
    const auth=a.body.mcp.tokenOnce
    const call=(id,name,args)=>api.post(`/mcp/${key}`,{jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}},{token:auth})
    const loaded=await call(901,'load_persona',{code:personaId}); assert.equal(loaded.status,200,loaded.text); assert.notEqual(loaded.body.result?.isError,true,loaded.text)
    const data=loaded.body.result.structuredContent; assert.ok(data.userPersona?.id); assert.notEqual(data.userPersona.name,'P1访客'); assert.ok(data.lorebooks.some(x=>x.id===loreId)); assert.ok(data.rulebooks.some(x=>x.id===ruleId)); assert.equal(data.generationHints.temperature,0.7); assert.ok(!data.memories.some(x=>x.id===expiredMemoryId))
    const saved=await call(902,'save_persona_memory',{persona_id:personaId,summary:'P1 MCP 日期',layer:'situational',category:'date',fields:{event:'纪念日'},keywords:['纪念日'],expires_at:dateOffset(1)})
    assert.equal(saved.status,200,saved.text); assert.notEqual(saved.body.result?.isError,true,saved.text)
    const stored=(await api.get(`/api/memories/${personaId}`,{token:owner})).body.items.find(x=>x.content==='P1 MCP 日期')
    assert.equal(stored.layer,'situational'); assert.equal(stored.category,'date'); assert.deepEqual(stored.fields,{event:'纪念日'}); assert.deepEqual(stored.keywords,['纪念日']); assert.equal(stored.expiresAt,dateOffset(1))
    for (const extra of [{expires_at:'2026-02-31'}, {fields:{large:'x'.repeat(1001)}}, {keywords:Array(11).fill('词')}, {keywords:['x'.repeat(25)]}]) {
      const rejected=await call(903,'save_persona_memory',{persona_id:personaId,summary:'P1 MCP 非法元数据',...extra})
      assert.equal(rejected.body.result?.isError,true,rejected.text)
    }
  })
  await check('P1 私有资产跨用户挂载拒绝', async () => {
    const l=await api.post('/api/lorebooks',{title:'A 私有世界',visibility:'private'},{token:owner}); assert.equal(l.status,201,l.text)
    const r=await api.post('/api/rulebooks',{title:'A 私有规则',visibility:'private'},{token:owner}); assert.equal(r.status,201,r.text)
    const p=await api.post('/api/personas',{name:'B角色',age:26,category:'他黏你',playMode:'长期陪伴',identity:'测试'},{token:other}); assert.equal(p.status,201,p.text)
    assert.equal((await api.put(`/api/personas/${p.body.persona.id}/lorebooks`,{lorebookIds:[l.body.item.id]},{token:other})).status,403)
    assert.equal((await api.put(`/api/personas/${p.body.persona.id}/rulebooks`,{rulebookIds:[r.body.item.id]},{token:other})).status,403)
  })
  await check('P1 快照与回滚保持公开结构', async () => {
    const v=await api.get(`/api/personas/${personaId}/versions`,{token:owner}); assert.ok(v.body.items.length>=1)
    const detail=await api.get(`/api/personas/${personaId}/versions/${v.body.items[0].version}`,{token:owner}); assert.equal(detail.status,200,detail.text); assert.equal(detail.body.snapshot.snapshot.persona.name,'P1角色'); assert.deepEqual(detail.body.snapshot.snapshot.lorebookIds,[loreId]); assert.deepEqual(detail.body.snapshot.snapshot.rulebookIds,[ruleId])
    const edit=await api.put(`/api/personas/${personaId}`,{name:'P1修改角色',lorebookIds:[],rulebookIds:[]},{token:owner}); assert.equal(edit.status,200,edit.text)
    const roll=await api.post(`/api/personas/${personaId}/rollback`,{targetVersion:1},{token:owner}); assert.equal(roll.status,200,roll.text); assert.equal(roll.body.persona.name,'P1角色'); assert.deepEqual(roll.body.persona.lorebookIds,[loreId]); assert.equal(roll.body.persona.profile_json,undefined)
  })
  await check('P1 快照跨用户访问拒绝', async () => { assert.equal((await api.get(`/api/personas/${personaId}/versions`,{token:other})).status,403) })
}

/* ---------------- 主流程 ---------------- */

async function main() {
  console.log('管我一下PC · 后端端到端验收（verify:api）\n')

  const tmpDir = fs.mkdtempSync(path.join('/tmp', 'guanwo-verify-'))
  const dbPath = path.join(tmpDir, 'verify.sqlite')
  const uploadsDir = path.join(tmpDir, 'uploads')

  const cfg = loadConfig({
    dbPath,
    uploadsDir,
    port: 0,
    host: '127.0.0.1',
    logRequests: false,
    allowDemoFallback: true,
    adminKey: ADMIN_KEY,
    turnstileVerifier: async token => token === 'XXXX.DUMMY.TOKEN.XXXX',
  })

  const app = createApp({ config: cfg })
  seed(app.db, cfg)

  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const address = app.server.address()
  const baseUrl = `http://127.0.0.1:${address.port}`
  const api = makeClient(baseUrl)

  console.log(`临时服务已启动：${baseUrl}`)
  console.log(`临时数据库：${dbPath}`)

  try {
    await test1_publicSquare(api)
    const accounts = await test2_accountAndRotate(api)
    const { pendingId } = await test3_moderationAndShortCode(api)
    await testP1SessionIsolation(api, app, baseUrl, accounts, pendingId)
    await testP0(api, accounts, app)
    await testP1(api, app)
    await test4_bondAndMemoryIsolation(api)
    await test5_mcp(api)
    await test6_worldClockAndInbox(api)
    await test7_reportAndTakedown(api)
    await test8_regressions(api)
    await test9_aiProxy()
  } catch (err) {
    failed += 1
    failures.push({ label: '未捕获的异常', message: err?.stack || String(err) })
    console.error('\n[verify:api] 未捕获异常：', err)
  } finally {
    await app.close()
    // 清理临时文件
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
      console.log(`\n已清理临时目录：${tmpDir}`)
    } catch (err) {
      console.error(`[verify:api] 清理临时目录失败：${err.message}`)
    }
  }

  console.log('\n————————————————————————————————')
  console.log(`通过 ${passed} 项，失败 ${failed} 项`)
  if (failed > 0) {
    console.log('\n失败明细：')
    for (const f of failures) {
      console.log(`  · ${f.label}\n    ${f.message}`)
    }
    process.exitCode = 1
  } else {
    console.log('全部断言通过 ✅')
  }
}

main().catch((err) => {
  console.error('[verify:api] 执行失败：', err)
  process.exitCode = 1
})
