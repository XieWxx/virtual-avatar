// Node 22 fixtures for browser storage, async API responses, and page session handlers.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transform } from 'esbuild'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('.') && !/\.\w+$/.test(specifier.split('?')[0])) {
      return nextResolve(specifier + '.js', context)
    }
    return nextResolve(specifier, context)
  },
})

class Storage {
  values = new Map()
  fail = new Set()
  getItem(key) {
    this.beforeRead?.(key)
    return this.values.get(key) ?? null
  }
  setItem(key, value) {
    this.beforeWrite?.(key, value)
    if (this.fail.has(key)) throw new Error('quota exceeded')
    this.values.set(key, String(value))
    this.afterWrite?.(key, value)
  }
  removeItem(key) { this.values.delete(key) }
}

const storage = new Storage()
function mountWindow() {
  globalThis.window = Object.assign(new EventTarget(), {
    localStorage: storage,
    sessionStorage: new Storage(),
  })
}

mountWindow()
const api = await import('../src/utils/apiClient.js')
const personas = await import('../src/utils/customPersonas.js')
const drain = () => new Promise(resolve => setImmediate(resolve))
const json = (value, status = 200) => new Response(JSON.stringify(value), { status })

function authenticate(id) {
  api.setSessionToken(`fixture-token-${id}`)
  assert.equal(api.cacheCurrentUser({ id }, api.getSessionKey()), true)
}

test('身份待确认草稿跨模块重载、跨标签保留，只由匹配会话认领', async () => {
  api.setSessionToken('fixture-token-A')
  assert.equal(personas.getLocalOwnerId(), null)
  assert.equal(api.cacheCurrentUser({}, api.getSessionKey()), false)
  assert.ok(personas.savePublishedPersona({ id: 'u-draft', auditStatus: 'local_only' }))

  const raw = storage.getItem(api.LOCAL_DRAFT_PERSONAS_KEY)
  assert.equal(JSON.parse(raw)[0].localOwnerId, '__pending_auth__')
  assert.equal(raw.includes('fixture-token-A'), false)

  mountWindow()
  const fresh = await import('../src/utils/customPersonas.js?reload')
  assert.equal(fresh.getPublishedPersonas()[0].id, 'u-draft')
  authenticate('B')
  assert.deepEqual(fresh.getPublishedPersonas(), [])

  authenticate('A')
  assert.equal(fresh.getPublishedPersonas()[0].localOwnerId, 'A')
  assert.equal(JSON.parse(storage.getItem(api.LOCAL_DRAFT_PERSONAS_KEY))[0].sessionTag, undefined)
})

test('写入失败准确返回失败，混合缓存仅保留带归属或隔离的旧草稿', () => {
  authenticate('A')
  const key = api.PUBLISHED_PERSONAS_KEY
  const ownerKey = 'guanwo_legacy_draft_owners_v1'
  storage.setItem(key, JSON.stringify([
    { id: 'u-legacy', localOwnerId: 'A', auditStatus: 'local_only' },
    { id: 'u-unknown', auditStatus: 'local_only' },
    { id: 'user-private', ownerId: 'A', auditStatus: 'pending_review' },
  ]))
  storage.fail.add(api.LOCAL_DRAFT_PERSONAS_KEY)
  assert.equal(personas.migrateLegacyLocalDrafts(), false)
  assert.equal(api.readJsonCache(ownerKey)['u-legacy'], 'A')
  assert.equal(personas.savePublishedPersona({ id: 'u-failed', auditStatus: 'local_only' }), null)
  api.clearUserSessionCaches()
  assert.deepEqual(api.readJsonCache(key).map(row => row.id), ['u-legacy', 'u-unknown'])
  authenticate('B')
  assert.deepEqual(personas.getPublishedPersonas(), [])
  storage.fail.delete(api.LOCAL_DRAFT_PERSONAS_KEY)
  authenticate('A')
  assert.ok(personas.getPublishedPersonas().some(row => row.id === 'u-legacy'))
  assert.ok(!personas.getPublishedPersonas().some(row => row.id === 'u-unknown'))
})

test('缓存跨账号隔离，两条删除路径清理详情与列表，403 不产生占位', async () => {
  authenticate('A')
  await drain()
  const record = { id: 'user-private', name: 'Private', auditStatus: 'pending_review', likedByMe: true }
  globalThis.fetch = async (_url, { method }) => method === 'DELETE' ? json({}) : json({ persona: record })
  await personas.fetchPersonaDetailFromApi(record.id)
  assert.ok(personas.savePublishedPersona(record))
  assert.equal(personas.getApiPersonaDetail(record.id).likedByMe, true)
  authenticate('B')
  assert.equal(personas.getApiPersonaDetail(record.id), null)
  assert.equal(personas.getApiPersonaById(record.id), null)
  assert.ok(!personas.getPublishedPersonas().some(row => row.id === record.id))
  authenticate('A')

  const events = []
  window.addEventListener(personas.PERSONAS_UPDATED_EVENT, event => events.push(event.detail))
  personas.deletePublishedPersona(record.id)
  assert.equal(personas.getApiPersonaDetail(record.id), null)
  assert.equal(personas.getApiPersonaById(record.id), null)
  await personas.fetchPersonaDetailFromApi(record.id)
  assert.equal(await personas.deletePersonaViaApi(record.id), true)
  assert.equal(personas.getApiPersonaDetail(record.id), null)
  assert.equal(personas.getApiPersonaById(record.id), null)
  assert.equal(events.filter(event => event?.source === 'delete').length, 2)

  globalThis.fetch = async () => json({ error: { message: '审核中' } }, 403)
  assert.equal(await personas.reactPersonaViaApi(record.id, 'like'), null)
  assert.equal(personas.getApiPersonaById(record.id), null)
})

test('详情页按当前会话重拉三类数据并响应缓存删除', async () => {
  authenticate('A')
  const source = await readFile(new URL('../src/pages/DetailPage.jsx', import.meta.url), 'utf8')
  const start = source.indexOf('  React.useEffect(() => {', source.indexOf('  const [liveMcpInfo'))
  const end = source.indexOf('  }, [id])', start) + '  }, [id])'.length
  const revisions = { persona: 0, bond: 0 }
  const requests = []
  let liveSession
  let cleanup
  const setters = {}
  for (const name of ['ShortCodeHint', 'ShortCodeCopied', 'Memory', 'SelTag', 'PosterOpen',
    'ShowPrompt', 'ShowMcpModal', 'ShowReportModal', 'ReportDetail', 'ReportStatus']) {
    setters[`set${name}`] = () => {}
  }
  runInNewContext(source.slice(start, end), {
    ...api, ...personas, ...setters, window,
    id: 'user-private',
    React: { useEffect: effect => { cleanup = effect() } },
    setPersonaRevision: update => { revisions.persona = update(revisions.persona) },
    setBondRevision: update => { revisions.bond = update(revisions.bond) },
    getLiveMcpInfo: api.getSessionKey,
    setLiveMcpInfo: value => { liveSession = value },
    shortCodeRequest: { current: 0 },
    fetchPersonaDetailFromApi: () => requests.push(['detail', api.getSessionKey()]),
    syncBondFromApi: () => requests.push(['bond', api.getSessionKey()]),
    syncAchievementsFromApi: () => requests.push(['achievements', api.getSessionKey()]),
  })
  assert.equal(requests.length, 3)

  authenticate('B')
  assert.equal(requests.length, 6)
  assert.ok(requests.slice(-3).every(([, key]) => key === api.getSessionKey()))
  assert.equal(liveSession, api.getSessionKey())
  const previous = { ...revisions }
  window.dispatchEvent(new CustomEvent(personas.PERSONAS_UPDATED_EVENT, {
    detail: { id: 'user-private', source: 'delete' },
  }))
  assert.equal(revisions.persona, previous.persona + 1)
  assert.equal(revisions.bond, previous.bond + 1)
  assert.equal(requests.length, 6)
  dispatchStorage(personas.PERSONA_DELETION_LEDGER_KEY, JSON.stringify({ rev: 1, byId: { 'user-private': 1 } }))
  dispatchStorage(personas.API_PERSONAS_CACHE_KEY, JSON.stringify({ source: 'delete', items: [] }))
  dispatchStorage(personas.API_PERSONA_DETAIL_CACHE_KEY, JSON.stringify({ source: 'delete', items: {} }))
  assert.equal(revisions.persona, previous.persona + 4)
  assert.equal(requests.length, 6)
  window.dispatchEvent(new CustomEvent(api.API_BOOTSTRAP_EVENT, { detail: { sessionKey: api.getSessionKey() } }))
  assert.equal(requests.length, 9)
  cleanup()
})

test('MCP 票据晚到后失效，持久化登出阻止 SSE / 轮询并忽略 Cookie', async () => {
  authenticate('A')
  const sources = []
  globalThis.EventSource = class {
    constructor(url) { this.url = url; sources.push(this) }
    addEventListener() {}
    close() { this.closed = true }
  }
  const calls = []
  let resolveTicket
  globalThis.fetch = (url, options) => {
    calls.push([url, options.headers])
    if (url === '/api/mcp/events-ticket') return new Promise(resolve => { resolveTicket = resolve })
    return Promise.resolve(json({}))
  }
  const controller = api.subscribeMcpEvents()
  assert.equal(calls[0][1]['X-Session-Token'], 'fixture-token-A')
  api.setPendingLogout(true)
  api.clearSessionToken()
  resolveTicket(json({ ticket: 'obsolete' }))
  await drain()
  assert.equal(sources.length, 0)
  assert.equal(calls.length, 1)

  const reloaded = await import('../src/utils/apiClient.js?reload')
  assert.equal(reloaded.isPendingLogout(), true)
  let pollingAttempts = 0
  const realSetInterval = globalThis.setInterval
  globalThis.setInterval = (...args) => {
    pollingAttempts += 1
    return realSetInterval(...args)
  }
  const pendingController = reloaded.subscribeMcpEvents()
  await drain()
  globalThis.setInterval = realSetInterval
  assert.equal(calls.length, 1)
  assert.equal(pollingAttempts, 0)
  pendingController.close()
  await api.apiRequest('/api/mcp/status')
  assert.equal(calls[1][1]['X-Session-Cleared'], '1')
  assert.equal(calls[1][1]['X-Session-Token'], undefined)
  api.setPendingLogout(false, { notify: false })
  authenticate('B')
  resolveTicket(json({ ticket: 'one time/?' }))
  await drain()
  assert.equal(sources[0].url, '/api/mcp/events?ticket=one%20time%2F%3F')
  api.setPendingLogout(true)
  assert.equal(sources[0].closed, true)
  controller.close()
  api.setPendingLogout(false, { notify: false })
})

test('Admin 会话变更清空已有数据与编辑态，丢弃旧会话审核响应', async () => {
  authenticate('B')
  const source = await readFile(new URL('../src/pages/More.jsx', import.meta.url), 'utf8')
  const start = source.indexOf('export function Admin()')
  const end = source.indexOf('  const metrics = dashboard?.metrics', start)
  const component = source.slice(start, end).replace('export function', 'function')
  const slots = []
  const cleanups = []
  let index = 0
  let mounted = false
  let delayedReview
  let delayedRefresh
  let holdRefresh = false
  const React = {
    useState(initial) {
      const i = index++
      if (!mounted) slots[i] = typeof initial === 'function' ? initial() : initial
      return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next }]
    },
    useRef(current) {
      const i = index++
      if (!mounted) slots[i] = { current }
      return slots[i]
    },
    useCallback(fn) { return fn },
    useEffect(effect) { if (!mounted) cleanups.push(effect()) },
  }
  const Admin = runInNewContext(component + `
    return { unlocked, dashboard, submissions, reports, config, rejectReasons, bannedInput,
      featuredInput, adminHint, adminError, busy, handleReview, refresh,
      setRejectReasons, setAdminHint, setBannedInput, setFeaturedInput }
  }
  Admin
  `, {
    ...api, React, window, readAdminKey: () => '', ADMIN_KEY_STORAGE: 'fixture-admin',
    apiRequest(path) {
      if (path.endsWith('/review')) return new Promise(resolve => { delayedReview = resolve })
      if (holdRefresh && path.endsWith('/dashboard')) return new Promise(resolve => { delayedRefresh = resolve })
      if (api.getSessionToken() !== 'fixture-token-B') return Promise.reject({ status: 403 })
      return Promise.resolve({ metrics: { count: 1 }, items: [{ id: 'admin-only' }], config: { extraBannedWords: ['old'] } })
    },
  })
  const render = () => {
    index = 0
    const state = Admin()
    mounted = true
    return state
  }
  render()
  await drain()
  let view = render()
  assert.equal(view.unlocked, true)
  assert.equal(view.submissions.length, 1)
  assert.equal(view.reports.length, 1)
  view.setRejectReasons({ item: 'old input' })
  view.setBannedInput('old words')
  view.setFeaturedInput('old ids')
  const review = view.handleReview('item', 'reject')
  view.setAdminHint('old hint')
  holdRefresh = true
  const refresh = view.refresh()
  holdRefresh = false

  authenticate('C')
  view = render()
  assert.equal(view.unlocked, false)
  assert.equal(view.dashboard, null)
  assert.equal(view.config, null)
  assert.equal(view.submissions.length + view.reports.length, 0)
  assert.equal(Object.keys(view.rejectReasons).length, 0)
  assert.equal(view.adminHint + view.adminError + view.bannedInput + view.featuredInput, '')
  assert.equal(view.busy, false)

  delayedReview({})
  delayedRefresh({ metrics: { count: 99 } })
  assert.equal(await refresh, false)
  await review
  await drain()
  view = render()
  assert.equal(view.unlocked, false)
  assert.equal(view.dashboard, null)
  assert.equal(view.adminHint, '')
  assert.match(view.adminError, /需要管理员权限/)
  for (const cleanup of cleanups) cleanup()
})

test('羁绊与私人记忆的旧会话响应全部丢弃，登出期间跳过同步', async () => {
  const bonds = await import('../src/utils/userBonds.js')
  const memories = await import('../src/utils/privateMemories.js')
  const character = { id: 'c1', name: 'Fixture' }
  const key = memories.PRIVATE_MEMORIES_STORAGE_KEY
  authenticate('bond-A')
  api.setBackendOnline(true)
  storage.setItem(key, JSON.stringify({ c1: [{ id: 'legacy', content: '无标签旧缓存' }] }))
  assert.deepEqual(memories.getPrivateMemories(character), [])

  const requests = []
  globalThis.fetch = (url, { method }) => new Promise(resolve => requests.push({ url, method, resolve }))
  bonds.resetUserBond(character)
  bonds.applySilentMcpTurn(character, { userText: '测试' })
  const reading = memories.syncPrivateMemories(character.id)
  const [item] = memories.addPrivateMemory(character, 'A 的记忆')
  memories.updatePrivateMemory(character, item.id, 'A 的修改')
  assert.equal(api.readJsonCache(key)?.sessionTag, api.getSessionTag())
  assert.equal(api.readJsonCache(key).items.c1[0].content, 'A 的修改')
  memories.deletePrivateMemory(character, item.id)
  assert.deepEqual(requests.map(({ method }) => method), ['POST', 'POST', 'GET', 'POST', 'PATCH', 'DELETE'])

  authenticate('bond-B')
  assert.deepEqual(memories.getPrivateMemories(character), [])
  assert.deepEqual(bonds.getAllUserBonds(), {})
  for (const { url, resolve } of requests) {
    resolve(url.includes('/api/bonds/')
      ? json({ bond: { personaId: character.id, userId: 'bond-A', turnCount: 77 } })
      : json({ items: [{ id: 'old', content: 'A 的晚到记忆' }] }))
  }
  assert.equal(await reading, null)
  await drain()
  assert.deepEqual(memories.getPrivateMemories(character), [])
  assert.deepEqual(bonds.getAllUserBonds(), {})

  api.setPendingLogout(true)
  bonds.resetUserBond(character)
  bonds.applySilentMcpTurn(character)
  await memories.syncPrivateMemories(character.id)
  const [guest] = memories.addPrivateMemory(character, '访客')
  memories.updatePrivateMemory(character, guest.id, '编辑')
  memories.deletePrivateMemory(character, guest.id)
  assert.equal(requests.length, 6)
  api.setPendingLogout(false)
})

test('另一标签删除后，详情、互动和目录的在途响应都无法回填', async () => {
  authenticate('ledger')
  api.setBackendOnline(true)
  const tabA = await import('../src/utils/customPersonas.js?ledger-A')
  const tabB = await import('../src/utils/customPersonas.js?ledger-B')
  const row = { id: 'user-ledger-fixture', name: '跨标签删除', auditStatus: 'approved' }
  globalThis.fetch = async () => json({ persona: row })
  await tabA.fetchPersonaDetailFromApi(row.id)
  assert.ok(tabA.savePublishedPersona(row))

  const pending = new Map()
  globalThis.fetch = url => new Promise(resolve => pending.set(url.split('?')[0], resolve))
  const results = [
    tabA.fetchPersonaDetailFromApi(row.id),
    tabA.reactPersonaViaApi(row.id, 'like'),
    tabA.syncPersonasFromApi(),
  ]
  assert.equal(pending.size, 4)
  await tabB.deletePublishedPersona(row.id)
  assert.ok(api.readJsonCache(tabA.PERSONA_DELETION_LEDGER_KEY).byId[row.id] > 0)
  const replies = [
    { persona: row }, { likedByMe: true, likesCount: 1 },
    { items: [row], total: 1, catalogVersion: 'old' }, { items: [row] },
  ]
  Array.from(pending.values()).forEach((resolve, index) => resolve(json(replies[index])))
  assert.deepEqual(await Promise.all(results), [null, null, null])
  assert.equal(tabA.getApiPersonaDetail(row.id), null)
  assert.equal(tabA.getApiPersonaById(row.id), null)
  assert.ok(!tabA.getPublishedPersonas().some(persona => persona.id === row.id))

  globalThis.fetch = async () => json({ persona: row })
  const before = api.readJsonCache(tabA.PERSONA_DELETION_LEDGER_KEY).byId[row.id]
  await tabB.publishPersonaViaApi(row)
  assert.ok(api.readJsonCache(tabA.PERSONA_DELETION_LEDGER_KEY).byId[row.id] > before)
  assert.equal((await tabA.fetchPersonaDetailFromApi(row.id)).id, row.id)
})

test('目录游标完整同步超过 5000 条，游标不前进时保留旧缓存', async () => {
  authenticate('paging')
  api.setBackendOnline(true)
  const rows = Array.from({ length: 5101 }, (_, index) => ({ id: `paging-${index}` }))
  let calls = 0
  globalThis.fetch = async url => {
    const parsed = new URL(url, 'https://fixture.invalid')
    if (parsed.pathname === '/api/mine/personas') return json({ items: [] })
    calls += 1
    const cursor = parsed.searchParams.get('afterId')
    const start = cursor ? rows.findIndex(row => row.id === cursor) + 1 : 0
    return json({ total: rows.length, catalogVersion: 'stable', items: rows.slice(start, start + 100) })
  }
  assert.equal((await personas.syncPersonasFromApi()).items.length, 5101)
  assert.equal(calls, 52)

  globalThis.fetch = async () => json({ total: rows.length, catalogVersion: 'stuck', items: rows.slice(0, 100) })
  assert.equal(await personas.syncPersonasFromApi(), null)
  assert.equal(personas.getApiPersonaItems().length, 5101)
})

test('清缓存重写失败保留源草稿，57bfa80 无主草稿需主动认领', () => {
  authenticate('recovery-A')
  const key = api.PUBLISHED_PERSONAS_KEY
  const drafts = [
    { id: 'u-recover', name: '旧版草稿', auditStatus: 'local_only' },
    { id: 'u-discard', name: '待丢弃' },
  ]
  storage.setItem(key, JSON.stringify([...drafts, { id: 'user-private-A', ownerId: 'recovery-A', auditStatus: 'approved' }]))
  storage.fail.add(key)
  api.clearUserSessionCaches()
  assert.equal(api.readJsonCache(key).length, 3)
  authenticate('recovery-B')
  assert.deepEqual(personas.getPublishedPersonas(), [])
  assert.deepEqual(personas.getUnclaimedLegacyDrafts(), drafts)
  assert.equal(personas.claimLegacyDraft(drafts[0].id), null)
  assert.deepEqual(personas.getPublishedPersonas(), [])

  storage.fail.delete(key)
  storage.fail.add(api.LOCAL_DRAFT_PERSONAS_KEY)
  assert.equal(personas.claimLegacyDraft(drafts[0].id), null)
  assert.deepEqual(personas.getUnclaimedLegacyDrafts(), drafts)
  storage.fail.delete(api.LOCAL_DRAFT_PERSONAS_KEY)
  assert.equal(personas.claimLegacyDraft(drafts[0].id).localOwnerId, 'recovery-B')
  assert.deepEqual(personas.getPublishedPersonas().map(row => row.id), ['u-recover'])
  assert.ok(!api.readJsonCache(key).some(row => row.id === 'u-recover'))
  assert.equal(personas.discardUnclaimedLegacyDraft('u-discard'), true)
  authenticate('recovery-A')
  assert.ok(!personas.getPublishedPersonas().some(row => row.id === 'u-recover'))
  assert.deepEqual(personas.getUnclaimedLegacyDrafts(), [])
})

function loadComponent(source, name, end, globals, exposed) {
  const cleanups = []
  const effects = []
  const slots = []
  let cursor = 0
  let mounted = false
  const React = {
    useState(initial) {
      const i = cursor++
      if (!mounted) slots[i] = typeof initial === 'function' ? initial() : initial
      return [slots[i], update => { slots[i] = typeof update === 'function' ? update(slots[i]) : update }]
    },
    useRef(current) {
      const i = cursor++
      if (!mounted) slots[i] = { current }
      return slots[i]
    },
    useCallback: callback => callback,
    useMemo: compute => compute(),
    useEffect(effect) { if (!mounted) effects.push(effect) },
  }
  const start = source.indexOf(`function ${name}()`)
  const component = runInNewContext(source.slice(start, end) + `return { ${exposed} }\n}\n${name}`, {
    ...api, ...personas, React, window, ...globals,
  })
  return {
    render() {
      cursor = 0
      const view = component()
      mounted = true
      for (const effect of effects.splice(0)) cleanups.push(effect())
      return view
    },
    close() { for (const cleanup of cleanups) cleanup?.() },
  }
}

function dispatchStorage(key, newValue) {
  window.dispatchEvent(Object.assign(new Event('storage'), { key, newValue, storageArea: storage }))
}

async function mountMine(globals = {}) {
  const source = await readFile(new URL('../src/pages/More.jsx', import.meta.url), 'utf8')
  return loadComponent(source, 'Mine', source.indexOf('\n  return (', source.indexOf('function Mine()')), {
    getLiveMcpInfo: () => null, isAgentConnected: () => false,
    getAllUserBonds: () => ({}), getAllMergedAchievements: () => [], getPrivateMemoryCharacters: () => [],
    apiRequest: async () => ({}), syncPersonasFromApi: async () => null,
    syncAllBondsFromApi: async () => null, syncAchievementsFromApi: async () => null,
    syncAgentStatusFromApi: async () => null, CHARACTERS: [],
    BONDS_UPDATED_EVENT: 'bond', ACHIEVEMENTS_UPDATED_EVENT: 'achievement', PRIVATE_MEMORIES_EVENT: 'memory',
    AGENT_ACCESS_EVENT: 'agent',
    ...globals,
  }, 'completeAuthentication, submitAuth, posterState, openPoster, currentUser')
}

test('登录提交前与令牌写入瞬间换号均保留 B 的身份和登出状态', async () => {
  for (const guest of [false, true]) {
    for (const phase of ['commit', 'token']) {
      if (guest) api.clearSessionToken()
      else authenticate('race-origin')
      const mine = await mountMine()
      const view = mine.render()
      const startKey = api.getSessionKey()
      const tokenA = `fixture-token-race-A-${guest}-${phase}`
      const tokenB = `fixture-token-race-B-${guest}-${phase}`
      const broadcasts = []
      const onSession = event => broadcasts.push(event.detail.token)
      window.addEventListener(api.SESSION_CHANGED_EVENT, onSession)
      storage.beforeWrite = key => {
        if (key !== (phase === 'commit' ? api.SESSION_COMMIT_KEY : api.SESSION_TOKEN_KEY)) return
        storage.beforeWrite = null
        api.setSessionToken(tokenB)
        assert.equal(api.cacheCurrentUser({ id: 'race-B' }, api.getSessionKey()), true)
      }
      try {
        assert.throws(() => view.completeAuthentication({ sessionToken: tokenA, user: { id: 'race-A' } }, startKey), /会话已切换/)
        assert.equal(storage.getItem(api.SESSION_TOKEN_KEY), tokenB)
        assert.equal(api.getSessionToken(), tokenB)
        assert.equal(api.getCurrentUser()?.id, 'race-B')
        assert.equal(api.isPendingLogout(), false)
        assert.ok(!broadcasts.includes(tokenA))
      } finally {
        storage.beforeWrite = null
        window.removeEventListener(api.SESSION_CHANGED_EVENT, onSession)
        mine.close()
      }
    }
  }
})

test('登录提交在 navigator.locks 可用时请求会话互斥锁', async () => {
  authenticate('lock-origin')
  const requests = []
  const mine = await mountMine({
    navigator: { locks: { request: async (key, callback) => { requests.push(key); return callback() } } },
    apiRequest: async () => ({ sessionToken: 'fixture-token-lock-target', user: { id: 'lock-target' } }),
  })
  try {
    const view = mine.render()
    await view.submitAuth()
    assert.deepEqual(requests, [api.SESSION_TOKEN_KEY])
    assert.equal(api.getSessionToken(), 'fixture-token-lock-target')
  } finally { mine.close() }
})

test('登录提交遇到令牌或用户资料写入失败时不会提交 B 的身份', async () => {
  authenticate('auth-A')
  const mine = await mountMine()
  const view = mine.render()
  const notifications = []
  const onSession = event => notifications.push(event.detail.token)
  window.addEventListener(api.SESSION_CHANGED_EVENT, onSession)
  try {
    storage.fail.add(api.SESSION_TOKEN_KEY)
    const startKey = api.getSessionKey()
    assert.equal(api.setSessionToken('fixture-token-auth-B'), false)
    assert.equal(api.getSessionKey(), startKey)
    assert.deepEqual(notifications, [])
    assert.equal(api.getCurrentUser().id, 'auth-A')
    assert.throws(() => view.completeAuthentication({ sessionToken: 'fixture-token-auth-B', user: { id: 'auth-B' } }, startKey), /无法保存登录会话/)
    await drain()
    assert.equal(api.getSessionToken(), '')
    assert.equal(storage.getItem(api.SESSION_TOKEN_KEY), 'fixture-token-auth-A')
    assert.equal(api.getCurrentUser(), null)
    assert.equal(personas.getLocalOwnerId(), 'guest')
    assert.equal(mine.render().currentUser, null)
    assert.ok(!notifications.includes('fixture-token-auth-B'))

    storage.fail.delete(api.SESSION_TOKEN_KEY)
    storage.fail.add(api.sessionCacheKey(api.USER_INFO_KEY, api.buildSessionSnapshotForToken('fixture-token-auth-B')))
    assert.throws(() => view.completeAuthentication({ sessionToken: 'fixture-token-auth-B', user: { id: 'auth-B' } }, api.getSessionKey()), /无法保存账号资料/)
    assert.equal(api.getCurrentUser(), null)
    assert.equal(mine.render().currentUser, null)
    storage.fail.delete(api.sessionCacheKey(api.USER_INFO_KEY, api.buildSessionSnapshotForToken('fixture-token-auth-B')))
    view.completeAuthentication({ sessionToken: 'fixture-token-auth-B', user: { id: 'auth-B' } }, api.getSessionKey())
    assert.equal(api.getSessionToken(), 'fixture-token-auth-B')
    assert.equal(personas.getLocalOwnerId(), 'auth-B')
    assert.equal(mine.render().currentUser.id, 'auth-B')
  } finally {
    mine.close()
    window.removeEventListener(api.SESSION_CHANGED_EVENT, onSession)
    storage.fail.delete(api.SESSION_TOKEN_KEY)
    storage.fail.delete(api.USER_INFO_KEY)
    api.setPendingLogout(false)
  }
})

test('工坊跨标签切换拦截旧按钮并重置表单，同会话确认身份保留草稿；我的海报清空', async () => {
  const engine = await import('../src/utils/workshopEngine.js')
  const bonds = await import('../src/utils/userBonds.js')
  api.setSessionToken('fixture-token-editor-A')
  const source = await readFile(new URL('../src/pages/WorkshopPage.jsx', import.meta.url), 'utf8')
  let publishResolve
  let saves = 0
  const workshop = loadComponent(source, 'WorkshopPage', source.indexOf('  const editedCount'), {
    ...engine, ...bonds,
    savePublishedPersona: () => { saves += 1; return { id: 'u-editor' } },
    publishPersonaViaApi: () => new Promise(resolve => { publishResolve = resolve }),
  }, 'name, setName, coverImage, setCoverImage, publishedId, setPublishedId, publishError, saved, setSaved, publishStatus, scenarioHook, setScenarioHook, saveCard, publishCard')
  const mine = await mountMine()
  let view = workshop.render()
  mine.render()
  view.setName('A 的人设')
  view.setCoverImage('A 的封面')
  view.setPublishedId('user-A')
  view.setScenarioHook('A 的剧本')
  view.setSaved(true)
  assert.equal(api.cacheCurrentUser({ id: 'editor-A' }, api.getSessionKey()), true)
  window.dispatchEvent(new CustomEvent(api.API_BOOTSTRAP_EVENT, {
    detail: { user: { id: 'editor-A' }, sessionKey: api.getSessionKey() },
  }))
  view = workshop.render()
  assert.equal(view.name, 'A 的人设')
  const pending = view.publishCard()
  const poster = mine.render()
  poster.openPoster({ initialTemplate: 'achievement', achievement: { id: 'A' } })
  assert.equal(mine.render().posterState.sessionKey, api.getSessionKey())

  // 存储已改变，模拟事件尚未送达时点击旧按钮。
  storage.setItem(api.SESSION_TOKEN_KEY, 'fixture-token-editor-B')
  view.saveCard()
  assert.equal(saves, 0)
  assert.notEqual(mine.render().posterState.sessionKey, api.getSessionKey())
  dispatchStorage(api.SESSION_TOKEN_KEY, api.getSessionToken())
  assert.equal(mine.render().posterState, null)
  poster.openPoster({ initialTemplate: 'achievement', achievement: { id: 'A' } })
  assert.equal(mine.render().posterState, null)
  publishResolve({ persona: { id: 'user-A-late' }, auditStatus: 'approved' })
  await pending
  view = workshop.render()
  assert.equal(view.name, engine.PRESET_BY_TYPE['年下'].name)
  assert.equal(view.coverImage, '')
  assert.equal(view.publishedId, null)
  assert.equal(view.publishStatus, null)
  assert.equal(view.saved, false)
  assert.equal(view.scenarioHook, engine.DEFAULT_SCENARIO.hook)
  assert.match(view.publishError, /账号会话已切换/)
  workshop.close()
  mine.close()
})

test('资料、记忆、羁绊和成就写入瞬间换号，缓存与事件均保持会话隔离', async () => {
  const memories = await import('../src/utils/privateMemories.js')
  const bonds = await import('../src/utils/userBonds.js')
  const achievements = await import('../src/utils/userAchievements.js')
  const character = { id: 'session-race', name: 'Fixture' }
  const cases = [
    [`${api.USER_INFO_KEY}:${api.computeSessionTag('fixture-token-write-A', false)}`, null, token => api.cacheCurrentUser({ id: 'write-A' }, token), false],
    [memories.PRIVATE_MEMORIES_STORAGE_KEY, memories.PRIVATE_MEMORIES_EVENT,
      () => memories.syncPrivateMemories(character.id), null],
    [bonds.USER_BONDS_STORAGE_KEY, bonds.BONDS_UPDATED_EVENT, () => bonds.syncBondFromApi(character.id), null],
    [achievements.USER_ACHIEVEMENTS_STORAGE_KEY, achievements.ACHIEVEMENTS_UPDATED_EVENT,
      () => achievements.syncAchievementsFromApi(), null],
  ]
  for (const [key, event, run, failure] of cases) {
    authenticate('write-A')
    api.setBackendOnline(true)
    const snapshot = api.captureSessionSnapshot()
    const tokenB = 'fixture-token-write-B'
    let events = 0
    const onWrite = () => { events += 1 }
    if (event) window.addEventListener(event, onWrite)
    globalThis.fetch = async (_url, { headers }) => {
      assert.equal(headers['X-Session-Token'], snapshot.token)
      return json({
        items: [{ id: 'from-A', unlocked: true, content: 'A private' }],
        bond: { personaId: character.id, moodTag: 'A private' },
      })
    }
    storage.beforeWrite = (writtenKey, raw) => {
      if (writtenKey !== key) return
      storage.beforeWrite = null
      assert.equal(JSON.parse(raw).sessionTag, snapshot.tag)
      storage.setItem(api.SESSION_TOKEN_KEY, tokenB)
    }
    try {
      assert.equal(await run(snapshot.key), failure)
      const cached = api.readJsonCache(key)
      assert.ok(!cached || cached.sessionTag !== api.computeSessionTag(tokenB, false))
      assert.equal(api.getCurrentUser(), null)
      assert.equal(events, 0)
    } finally {
      storage.beforeWrite = null
      if (event) window.removeEventListener(event, onWrite)
    }
  }
  assert.deepEqual(memories.getPrivateMemories(character), [])
  assert.equal(bonds.getAllUserBonds()[character.id], undefined)
})

test('登录保存资料失败时保留已经并发提交的账号', async () => {
  authenticate('login-origin')
  const mine = await mountMine()
  const view = mine.render()
  const token = 'fixture-token-login-A'
  storage.beforeWrite = key => {
    if (key !== api.sessionCacheKey(api.USER_INFO_KEY, api.buildSessionSnapshotForToken(token))) return
    storage.beforeWrite = null
    authenticate('login-B')
    throw new Error('登录 A 的资料保存失败')
  }
  try {
    assert.throws(() => view.completeAuthentication({ sessionToken: token, user: { id: 'login-A' } }, api.getSessionKey()),
      /无法保存账号资料/)
    assert.equal(api.getSessionToken(), 'fixture-token-login-B')
    assert.equal(api.isPendingLogout(), false)
    assert.equal(api.getCurrentUser().id, 'login-B')
  } finally {
    storage.beforeWrite = null
    mine.close()
  }
})

test('MCP 状态、引导和我的页读取或写入时换号，旧端点与事件均被拦截', async () => {
  const { applyAgentStatus } = await import('../src/utils/shortCode.js')
  const events = []
  const onMcp = event => events.push(event.detail)
  window.addEventListener(api.LIVE_MCP_UPDATED_EVENT, onMcp)
  const endpointA = 'https://example.test/mcp/account-a'
  const endpointB = 'https://example.test/mcp/account-b'
  try {
    for (const source of ['status', 'bootstrap', 'more']) {
      for (const phase of ['read', 'write', 'replace']) {
        authenticate('mcp-race-A')
        storage.removeItem(api.LIVE_MCP_INFO_KEY)
        events.length = 0
        let switched = false
        let mine
        const switchAccount = key => {
          if (key !== api.sessionCacheKey(api.LIVE_MCP_INFO_KEY, api.buildSessionSnapshotForToken('fixture-token-mcp-race-A'))) return
          storage.beforeRead = storage.beforeWrite = storage.afterWrite = null
          authenticate('mcp-race-B')
          switched = true
          if (phase === 'replace') assert.ok(api.writeLiveMcpInfo({ httpEndpoint: endpointB }))
        }

        if (source === 'more') {
          let finishMcp
          mine = await mountMine({
            apiRequest: (path, { sessionSnapshot }) => {
              assert.equal(sessionSnapshot.token, 'fixture-token-mcp-race-A')
              return path === '/api/me' ? Promise.resolve({ user: { id: 'mcp-race-A' } })
                : new Promise(resolve => { finishMcp = resolve })
            },
          })
          mine.render()
          await drain()
          finishMcp({ httpEndpoint: endpointA })
        }

        if (phase === 'read') storage.beforeRead = switchAccount
        else if (phase === 'write') storage.beforeWrite = switchAccount
        else storage.afterWrite = switchAccount
        try {
          if (source === 'status') assert.equal(applyAgentStatus({ httpEndpoint: endpointA }), null)
          if (source === 'bootstrap') {
            globalThis.fetch = async () => json({
              user: { id: 'mcp-race-A' }, mcpStatus: { httpEndpoint: endpointA }, config: { fixture: true },
            })
            assert.equal(await api.bootstrapFromApi(), null)
            assert.equal(storage.getItem(api.BOOTSTRAP_KEY), null)
            assert.equal(storage.getItem(api.CONFIG_KEY), null)
          }
          if (source === 'more') await drain()
          assert.equal(switched, true, `${source}/${phase}`)
          const cached = api.readJsonCache(api.sessionCacheKey(api.LIVE_MCP_INFO_KEY))
          if (phase === 'replace') {
            assert.equal(cached.sessionTag, api.getSessionTag())
            assert.equal(cached.httpEndpoint, endpointB)
            assert.deepEqual(events.map(event => event.httpEndpoint), [endpointB])
          } else {
            assert.ok(!cached || cached.sessionTag === api.getSessionTag())
            assert.ok(!cached || cached.httpEndpoint === endpointB)
            assert.deepEqual(events, [])
          }
        } finally {
          mine?.close()
          storage.beforeRead = storage.beforeWrite = storage.afterWrite = null
        }
      }
    }
  } finally {
    window.removeEventListener(api.LIVE_MCP_UPDATED_EVENT, onMcp)
  }
})

test('登录 A 的资料写入失败时并发 B 令牌不被回滚删除', async () => {
  authenticate('rollback-origin')
  const mine = await mountMine()
  const view = mine.render()
  const token = 'fixture-token-rollback-A'
  let concurrentSnapshot
  storage.beforeWrite = (key, raw) => {
    if (key !== api.sessionCacheKey(api.USER_INFO_KEY, api.buildSessionSnapshotForToken(token))) return
    storage.beforeWrite = null
    authenticate('rollback-B')
    concurrentSnapshot = api.captureSessionSnapshot()
    throw new Error('A 资料保存失败')
  }
  try {
    assert.throws(() => view.completeAuthentication({ sessionToken: token, user: { id: 'rollback-A' } }, api.getSessionKey()),
      /无法保存账号资料/)
    assert.equal(storage.getItem(api.SESSION_TOKEN_KEY), 'fixture-token-rollback-B')
    assert.equal(api.getSessionToken(), 'fixture-token-rollback-B')
    assert.equal(api.isPendingLogout(), false)
    assert.equal(api.isSessionSnapshotActive(concurrentSnapshot), true)
    assert.equal(api.getCurrentUser().id, 'rollback-B')
    assert.equal(api.readJsonCache(api.sessionCacheKey(api.USER_INFO_KEY, api.buildSessionSnapshotForToken(token))), null)
  } finally {
    storage.beforeWrite = null
    mine.close()
  }
})

test('无令牌冷启动完成两次演示引导请求并缓存用户，挂起登出仍阻止引导', async () => {
  api.clearSessionToken()
  api.setPendingLogout(false)
  api.clearUserSessionCaches()
  const user = { id: 'u_9f2a8c', isDemo: true, mcpUserKey: 'demo' }
  const config = { fixture: 'demo-bootstrap' }
  const mcpStatus = { connected: true, endpoint: 'https://example.test/sse/demo' }
  const meMcp = { httpEndpoint: 'https://example.test/mcp/demo', tokenFullPreview: 'demo-fixture' }
  const calls = []
  const events = []
  const onBootstrap = event => events.push(event.detail)
  window.addEventListener(api.API_BOOTSTRAP_EVENT, onBootstrap)
  globalThis.fetch = async (path, { headers }) => {
    calls.push(path)
    assert.equal(headers['X-Session-Cleared'], '1')
    assert.equal(headers['X-Session-Token'], undefined)
    return json(path === '/api/bootstrap' ? { user, config, mcpStatus } : meMcp)
  }
  try {
    const guest = api.captureSessionSnapshot()
    assert.equal(api.cacheCurrentUser({ id: 'regular' }, guest), false)
    api.writeJsonCache(api.USER_INFO_KEY, { user: { id: 'regular' }, sessionTag: 'guest' })
    assert.equal(api.getCurrentUser(), null)
    assert.equal((await api.bootstrapFromApi()).user.id, user.id)
    assert.deepEqual(calls, ['/api/bootstrap', '/api/me/mcp'])
    assert.deepEqual(api.getBootstrapCache().user, user)
    assert.equal(api.getPublicConfig().fixture, config.fixture)
    assert.deepEqual(api.readJsonCache(api.sessionCacheKey(api.USER_INFO_KEY)), { user, sessionTag: 'guest' })
    assert.deepEqual(api.getCurrentUser(), user)
    const live = api.readLiveMcpInfo()
    assert.equal(live.sessionTag, 'guest')
    assert.equal(live.httpEndpoint, meMcp.httpEndpoint)
    assert.equal(live.tokenFull, meMcp.tokenFullPreview)
    assert.equal(personas.getLocalOwnerId(), 'guest')
    assert.equal(events.length, 1)

    api.setPendingLogout(true)
    assert.equal(await api.bootstrapFromApi(), null)
    assert.equal(api.getCurrentUser(), null)
    assert.equal(api.cacheCurrentUser(user, api.captureSessionSnapshot()), false)
    assert.equal(api.readLiveMcpInfo(), null)
    assert.equal(calls.length, 2)
    assert.equal(events.length, 1)
  } finally {
    window.removeEventListener(api.API_BOOTSTRAP_EVENT, onBootstrap)
    api.setPendingLogout(false)
  }
})

test('引导在写入任一基础缓存时换号，撤回旧缓存并停止后续请求', async () => {
  for (const target of [api.BOOTSTRAP_KEY, api.CONFIG_KEY]) {
    authenticate('bootstrap-cache-A')
    api.clearUserSessionCaches()
    const calls = []
    const events = []
    const onBootstrap = event => events.push(event.detail)
    window.addEventListener(api.API_BOOTSTRAP_EVENT, onBootstrap)
    globalThis.fetch = async path => {
      calls.push(path)
      return json({ user: { id: 'bootstrap-cache-A' }, config: { fixture: 'stale' } })
    }
    storage.beforeWrite = key => {
      if (key !== api.sessionCacheKey(target)) return
      storage.beforeWrite = null
      authenticate('bootstrap-cache-B')
    }
    try {
      assert.equal(await api.bootstrapFromApi(), null)
      assert.equal(api.getCurrentUser().id, 'bootstrap-cache-B')
      assert.equal(storage.getItem(api.BOOTSTRAP_KEY), null)
      assert.equal(storage.getItem(api.CONFIG_KEY), null)
      assert.deepEqual(calls, ['/api/bootstrap'])
      assert.deepEqual(events, [])
    } finally {
      storage.beforeWrite = null
      window.removeEventListener(api.API_BOOTSTRAP_EVENT, onBootstrap)
    }
  }
})

test('账本配额失败时共享墓碑在有锁及无锁标签页拒绝在途详情和目录', async () => {
  const ledgerKey = personas.PERSONA_DELETION_LEDGER_KEY
  const previousLocks = Object.getOwnPropertyDescriptor(navigator, 'locks')
  try {
    for (const mode of ['locked', 'unlocked']) {
      let lockRequests = 0
      Object.defineProperty(navigator, 'locks', { configurable: true, value: mode === 'locked'
        ? { request: async (key, update) => { assert.equal(key, ledgerKey); lockRequests += 1; return update() } }
        : undefined })
      authenticate(`quota-${mode}`)
      api.setBackendOnline(true)
      const tabA = await import(`../src/utils/customPersonas.js?quota-A-${mode}`)
      const tabB = await import(`../src/utils/customPersonas.js?quota-B-${mode}`)
      const row = { id: `quota-${mode}`, auditStatus: 'approved', name: mode }
      globalThis.fetch = async () => json({ persona: row })
      assert.ok(await tabA.fetchPersonaDetailFromApi(row.id))
      assert.ok(tabA.savePublishedPersona(row))
      const pending = []
      globalThis.fetch = () => new Promise(resolve => pending.push(resolve))
      const detail = tabA.fetchPersonaDetailFromApi(row.id)
      const listing = tabA.syncPersonasFromApi()
      assert.equal(pending.length, 3)
      storage.fail.add(ledgerKey)
      assert.equal(await tabB.deletePublishedPersona(row.id), true)
      const backup = api.readJsonCache(personas.PERSONA_TOMBSTONE_BACKUP_KEY)
      assert.ok(backup.byId[row.id] > 0)
      assert.equal(backup.rev, backup.byId[row.id])
      pending[0](json({ persona: row }))
      pending[1](json({ items: [row], total: 1, catalogVersion: 'before-delete' }))
      pending[2](json({ items: [row] }))
      assert.deepEqual(await Promise.all([detail, listing]), [null, null])
      assert.equal(tabA.findCharacterById(row.id), null)
      api.clearUserSessionCaches()
      assert.deepEqual(api.readJsonCache(personas.PERSONA_TOMBSTONE_BACKUP_KEY), backup)
      assert.equal(lockRequests > 0, mode === 'locked')
    }
  } finally {
    if (previousLocks) Object.defineProperty(navigator, 'locks', previousLocks)
    else delete navigator.locks
    storage.fail.delete(ledgerKey)
  }
})

test('无锁写入中途删除后撤销旧缓存，所有标记写入失败时返回失败', async () => {
  authenticate('delete-during-write')
  api.setBackendOnline(true)
  const tabA = await import('../src/utils/customPersonas.js?during-write-A')
  const tabB = await import('../src/utils/customPersonas.js?during-write-B')
  const keys = [
    personas.PERSONA_DELETION_LEDGER_KEY, personas.API_PERSONAS_CACHE_KEY, personas.API_PERSONA_DETAIL_CACHE_KEY,
    personas.PERSONA_TOMBSTONE_BACKUP_KEY,
  ]
  storage.fail.add(keys[0])
  try {
    for (const type of ['detail', 'list', 'react']) {
      const row = { id: `delete-during-${type}`, auditStatus: 'approved', name: type }
      globalThis.fetch = async () => json({ persona: row })
      assert.ok(await tabA.fetchPersonaDetailFromApi(row.id))
      const writeKey = type === 'detail' ? keys[2] : keys[1]
      let deleted = false
      storage.beforeWrite = (key, raw) => {
        if (key !== writeKey || !JSON.parse(raw).items) return
        storage.beforeWrite = null
        assert.equal(tabB.deletePublishedPersona(row.id), true)
        deleted = true
      }
      globalThis.fetch = async () => json({
        persona: row, items: [row], total: 1, catalogVersion: 'old', likedByMe: true,
      })
      const run = {
        detail: () => tabA.fetchPersonaDetailFromApi(row.id),
        list: () => tabA.syncPersonasFromApi(),
        react: () => tabA.reactPersonaViaApi(row.id, 'like'),
      }
      assert.equal(await run[type](), null)
      assert.equal(deleted, true)
      assert.equal(tabA.findCharacterById(row.id), null)
    }

    const row = { id: 'all-delete-keys-unwritable', auditStatus: 'approved' }
    globalThis.fetch = async () => json({ persona: row })
    assert.ok(await tabA.fetchPersonaDetailFromApi(row.id))
    const pending = []
    globalThis.fetch = (_url, { method }) => method === 'DELETE'
      ? Promise.resolve(json({})) : new Promise(resolve => pending.push(resolve))
    const sameTabDetail = tabA.fetchPersonaDetailFromApi(row.id)
    const otherTabDetail = tabB.fetchPersonaDetailFromApi(row.id)
    const otherTabList = tabB.syncPersonasFromApi()
    assert.equal(pending.length, 4)
    for (const key of [...keys, `${personas.PERSONA_DELETION_LEDGER_KEY}:${row.id}`, `${personas.PERSONA_TOMBSTONE_BACKUP_KEY}:${row.id}`]) storage.fail.add(key)
    assert.equal(await tabA.deletePersonaViaApi(row.id), false)
    pending.forEach(finish => finish(json({ persona: row, items: [row], total: 1, catalogVersion: 'old' })))
    assert.deepEqual(await Promise.all([sameTabDetail, otherTabDetail, otherTabList]), [null, null, null])
    assert.equal(tabA.findCharacterById(row.id), null)
    assert.equal(tabB.findCharacterById(row.id), null)
  } finally {
    storage.beforeWrite = null
    for (const key of [...keys, `${personas.PERSONA_DELETION_LEDGER_KEY}:all-delete-keys-unwritable`, `${personas.PERSONA_TOMBSTONE_BACKUP_KEY}:all-delete-keys-unwritable`]) storage.fail.delete(key)
  }
})

test('无锁详情提交期间只有独立备份键可写，且详情键无法单独确认删除', async () => {
  authenticate('backup-only')
  api.setBackendOnline(true)
  assert.equal(navigator.locks, undefined)
  const tabB = await import('../src/utils/customPersonas.js?backup-only-B')
  const { API_PERSONA_DETAIL_CACHE_KEY: detailKey, API_PERSONAS_CACHE_KEY: listKey,
    PERSONA_DELETION_LEDGER_KEY: ledgerKey, PERSONA_TOMBSTONE_BACKUP_KEY: backupKey } = personas
  const row = { id: 'backup-only-role', name: 'backup-only', auditStatus: 'approved' }
  const blocked = [ledgerKey, `${ledgerKey}:${row.id}`, listKey, api.PUBLISHED_PERSONAS_KEY]
  for (const key of blocked) storage.fail.add(key)
  globalThis.fetch = async () => json({ persona: row })
  let deleted
  storage.beforeWrite = key => {
    if (key !== detailKey) return
    storage.beforeWrite = null
    storage.fail.add(detailKey)
    try {
      deleted = tabB.deletePublishedPersona(row.id)
    } finally {
      storage.fail.delete(detailKey)
    }
  }
  try {
    assert.equal(await personas.fetchPersonaDetailFromApi(row.id), null)
    assert.equal(deleted, true)
    assert.equal(api.readJsonCache(detailKey)?.items?.[row.id], undefined)
    const revision = api.readJsonCache(backupKey).byId[row.id]
    assert.ok(revision > 0)
    const reloaded = await import('../src/utils/customPersonas.js?backup-only-reloaded')
    assert.equal(reloaded.personaRevision(row.id), revision)
    assert.equal(reloaded.findCharacterById(row.id), null)

    storage.fail.add(backupKey)
    storage.fail.add(`${backupKey}:only-detail-key`)
    storage.fail.add(`${ledgerKey}:only-detail-key`)
    const onlyDetail = { ...row, id: 'only-detail-key' }
    globalThis.fetch = async () => json({ persona: onlyDetail })
    assert.ok(await personas.fetchPersonaDetailFromApi(onlyDetail.id))
    assert.equal(tabB.deletePublishedPersona(onlyDetail.id), false)
    assert.equal(reloaded.personaRevision(onlyDetail.id), 0)

    // setItem 即使没有抛错，也必须能从共享存储读回本次墓碑。
    storage.fail.delete(backupKey)
    storage.fail.add(`${ledgerKey}:dropped-tombstone`)
    const backupBeforeDrop = storage.getItem(backupKey)
    storage.afterWrite = (key, raw) => {
      if (key === `${backupKey}:dropped-tombstone`) storage.values.delete(key)
      if (key === backupKey && JSON.parse(raw).byId['dropped-tombstone']) storage.setItem(backupKey, backupBeforeDrop)
    }
    assert.equal(tabB.deletePublishedPersona('dropped-tombstone'), false)
    assert.equal(reloaded.personaRevision('dropped-tombstone'), 0)
  } finally {
    storage.beforeWrite = storage.afterWrite = null
    for (const key of [...blocked, backupKey, detailKey]) storage.fail.delete(key)
  }
})

test('编辑请求离线回退在删除锁内拒绝跨标签删除的角色', async () => {
  authenticate('offline-edit')
  api.setBackendOnline(true)
  const tabA = await import('../src/utils/customPersonas.js?offline-edit-A')
  const tabB = await import('../src/utils/customPersonas.js?offline-edit-B')
  const row = { id: 'user-offline-edit', auditStatus: 'approved', name: 'Before deletion' }
  assert.ok(tabA.savePublishedPersona(row))
  let failRequest
  globalThis.fetch = () => new Promise((_resolve, reject) => { failRequest = reject })
  const pending = tabA.publishPersonaViaApi({ ...row, name: 'Edited' }, { isEdit: true })
  assert.equal(await tabB.deletePublishedPersona(row.id), true)
  failRequest(new Error('offline'))
  await assert.rejects(pending, /角色状态已变化/)
  assert.equal(tabA.findCharacterById(row.id), null)
  assert.ok(!api.readJsonCache(api.LOCAL_DRAFT_PERSONAS_KEY, []).some(item => item.id === row.id))
})

test('审核未通过和待审核作品仍可试聊及复制，领用 403 保留作者缓存', async () => {
  authenticate('review-author')
  api.setBackendOnline(true)
  const source = await readFile(new URL('../src/pages/DetailPage.jsx', import.meta.url), 'utf8')
  const handlers = source.slice(source.indexOf('  const canUsePersona'), source.indexOf('  const copyWithMemory'))
  for (const status of ['rejected', 'pending_review']) {
    const row = { id: `review-${status}`, auditStatus: status, name: status }
    globalThis.fetch = async () => json({ persona: row })
    assert.ok(await personas.fetchPersonaDetailFromApi(row.id))
    assert.ok(personas.savePublishedPersona(row))
    globalThis.fetch = async () => json({ error: { message: '审核受限' } }, 403)
    const pending = []
    const navigations = []
    const copies = []
    const { startChat, copy } = runInNewContext(handlers + '\n;({ startChat, copy })', {
      ...api, ...personas, id: row.id, persona: row, sessionKey: api.getSessionKey(),
      reactPersonaViaApi: (...args) => pending.push(personas.reactPersonaViaApi(...args)),
      nav: target => navigations.push(target), copyText: text => copies.push(text), fullPrompt: 'author prompt',
      setCopied: () => {}, setTimeout: () => {},
    })
    startChat()
    copy()
    assert.deepEqual(navigations, [`/app/chat/${row.id}`])
    assert.deepEqual(copies, ['author prompt'])
    assert.deepEqual(await Promise.all(pending), [null, null])
    assert.equal(personas.getApiPersonaDetail(row.id).auditStatus, status)
    assert.equal(personas.getPublishedPersonas().find(item => item.id === row.id).auditStatus, status)
    assert.equal(personas.getApiPersonaById(row.id).isReactionStub, undefined)
  }
})

function chatFixture() {
  let current
  let hook
  const changed = (before, after) => !before || !after ||
    before.length !== after.length || before.some((value, index) => !Object.is(value, after[index]))
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    Fragment: 'fragment',
    useState(initial) {
      const frame = current
      const index = hook++
      if (!(index in frame.slots)) frame.slots[index] = typeof initial === 'function' ? initial() : initial
      return [frame.slots[index], update => {
        frame.slots[index] = typeof update === 'function' ? update(frame.slots[index]) : update
      }]
    },
    useRef(initial) { return React.useState(() => ({ current: initial }))[0] },
    useMemo(compute) { return compute() },
    useCallback(callback, deps) {
      const ref = React.useRef({})
      if (changed(ref.current.deps, deps)) ref.current = { callback, deps }
      return ref.current.callback
    },
    useEffect(effect, deps) {
      const ref = React.useRef({})
      if (changed(ref.current.deps, deps)) {
        current.effects.push(() => {
          ref.current.cleanup?.()
          ref.current = { deps, cleanup: effect() }
        })
      }
    },
  }
  React.useLayoutEffect = React.useEffect
  const frame = () => ({ slots: [], effects: [] })
  return {
    React,
    frame,
    render(component, state, props) {
      current = state
      hook = 0
      const result = component(props)
      return result
    },
    flush(state) { for (const effect of state.effects.splice(0)) effect() },
    close(state) { for (const value of state.slots) value?.current?.cleanup?.() },
  }
}

function findChatNode(node, predicate) {
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = findChatNode(child, predicate)
      if (match) return match
    }
    return null
  }
  if (!node?.props) return null
  return predicate(node) ? node : findChatNode(node.props.children, predicate)
}

test('Chat 换号或删除同步取消两层回复与复制定时器，隐藏旧角色、消息和输入', async () => {
  const source = await readFile(new URL('../src/pages/Main.jsx', import.meta.url), 'utf8')
  const { code } = await transform(source.slice(source.indexOf('const CHAT_PERSONA_STORAGE_KEYS')).replace('export function Chat', 'function Chat'),
    { loader: 'jsx' })
  for (const stage of ['before-reply', 'before-act', 'deleted']) {
    authenticate(`chat-A-${stage}`)
    const id = `chat-private-${stage}`
    const row = { id, name: `Private ${stage}`, auditStatus: 'pending_review', catch: 'Private opening' }
    assert.ok(personas.savePublishedPersona(row))
    const fixture = chatFixture()
    const timers = new Map()
    const canceled = []
    let sequence = 0
    let bondReads = 0
    let silentTurns = 0
    let storyTurns = 0
    const syncGuards = new Map()
    const trackSync = name => (...args) => {
      const guard = args.at(-1)
      assert.equal(guard(), true)
      syncGuards.set(name, guard)
      return Promise.resolve(null)
    }
    const acts = [{ title: 'Opening' }, { title: 'Second act' }]
    const Chat = runInNewContext(code + '\nChat', {
      ...api, ...personas, React: fixture.React, window,
      personaRevision: personas.personaRevision, getPersonaDeletionRevision: personas.personaRevision,
      AppShell: 'app-shell', PageHead: 'page-head', Link: 'link', AppIcon: 'icon',
      WorldClockControls: 'world-controls', AgentAccessCard: 'access-card',
      FormattedChatContent: 'formatted-chat', motion: { div: 'animated-div' },
      useParams: () => ({ id }), document: new EventTarget(),
      setInterval: () => 1, clearInterval: () => {},
      setTimeout: (callback, delay) => { timers.set(++sequence, { callback, delay }); return sequence },
      clearTimeout: timer => { if (timers.delete(timer)) canceled.push(timer) },
      getTimeSettings: () => ({ immersive: true }), getInbox: () => [],
      getEffectiveNow: () => 0, getWorldState: () => ({ canReply: true }),
      getAutoStoryState: () => ({ enabled: true, actIndex: 0, turnsInAct: 1 }),
      buildStoryActs: () => acts, AUTO_ADVANCE_TURNS: 2,
      BONDS_UPDATED_EVENT: 'fixture-bonds', WORLD_CLOCK_EVENT: 'fixture-clock',
      AUTO_STORY_EVENT: 'fixture-story', AGENT_ACCESS_EVENT: 'fixture-agent',
      getEffectiveBondSchema: () => [],
      getUserBond: () => { bondReads += 1; return { metrics: {} } },
      deriveBondChemistry: () => ({}),
      isAgentConnected: () => true, copyPlainText: async () => true, getShortCommand: () => 'fixture code',
      fetchPersonaDetailFromApi: trackSync('detail'), syncBondFromApi: trackSync('bond'),
      syncAutoStoryFromApi: trackSync('story'), syncWorldClockFromApi: trackSync('clock'),
      syncAgentStatusFromApi: trackSync('agent'),
      applySilentMcpTurn: () => { silentTurns += 1 },
      recordEffectiveTurn: () => {
        storyTurns += 1
        return { state: { enabled: true, actIndex: 1 }, advanced: true }
      },
      formatActHookMessage: act => act.title,
    })
    const parent = fixture.frame()
    let child
    let key
    const render = () => {
      const view = fixture.render(Chat, parent)
      let tree = view
      if (typeof view.type === 'function') {
        if (key !== view.props.key) {
          if (child) fixture.close(child)
          child = fixture.frame()
          key = view.props.key
        }
        tree = fixture.render(view.type, child, view.props)
        fixture.flush(child)
      } else if (child) {
        fixture.close(child)
        child = null
      }
      fixture.flush(parent)
      return tree
    }
    const byId = (tree, testId) => findChatNode(tree, node => node.props['data-testid'] === testId)
    try {
      let tree = render()
      assert.ok(findChatNode(tree, node => node.type === 'page-head' && node.props.title.includes(row.name)))
      assert.equal(syncGuards.size, 5)
      byId(tree, 'chat-input').props.onChange({ target: { value: 'A private message' } })
      tree = render()
      const oldSend = byId(tree, 'chat-send').props.onClick
      oldSend()
      byId(tree, 'chat-input').props.onChange({ target: { value: 'A unsent input' } })
      await byId(tree, 'chat-copy-short-command').props.onClick()
      tree = render()
      assert.equal(byId(tree, 'chat-input').props.value, 'A unsent input')
      assert.ok(findChatNode(tree, node => node.props.children.includes('A private message')))
      assert.equal(silentTurns, 1)
      const first = [...timers].find(([, timer]) => timer.delay === 360)
      assert.ok(first)
      if (stage === 'before-act') {
        timers.delete(first[0])
        first[1].callback()
        assert.ok([...timers.values()].some(timer => timer.delay === 650))
        assert.equal(storyTurns, 1)
      }
      const oldCallbacks = [...timers.values()].map(timer => timer.callback)
      const oldGuards = [...syncGuards.values()]
      const previousReads = bondReads
      if (stage === 'deleted') {
        assert.equal(await personas.deletePublishedPersona(id), true)
      } else {
        const token = `fixture-token-chat-B-${stage}`
        storage.setItem(api.SESSION_TOKEN_KEY, token)
        dispatchStorage(api.SESSION_TOKEN_KEY, token)
      }
      assert.equal(timers.size, 0)
      assert.equal(canceled.length, 2)
      assert.ok(oldGuards.every(guard => guard() === false))
      oldSend()
      for (const callback of oldCallbacks) callback()
      tree = render()
      assert.ok(byId(tree, 'chat-unavailable'))
      assert.equal(byId(tree, 'chat-input'), null)
      assert.equal(findChatNode(tree, node => node.props.children.includes('A private message')), null)
      assert.equal(findChatNode(tree, node => node.type === 'page-head' && node.props.title.includes(row.name)), null)
      assert.equal(bondReads, previousReads)
      assert.equal(silentTurns, 1)
      assert.equal(storyTurns, stage === 'before-act' ? 1 : 0)

      if (stage !== 'deleted') {
        authenticate(`chat-B-${stage}`)
        assert.ok(personas.savePublishedPersona({ ...row, name: 'B character', catch: 'B opening' }))
        tree = render()
        assert.equal(byId(tree, 'chat-input').props.value, '')
        assert.equal(findChatNode(tree, node => node.props.children.includes('A private message')), null)
        assert.ok(findChatNode(tree, node => node.type === 'page-head' && node.props.title.includes('B character')))
      }
    } finally {
      if (child) fixture.close(child)
      fixture.close(parent)
      await drain()
    }
  }
})

test('无 Web Locks 时 X 与 Y 的删除版本独立提交', () => {
  authenticate('dual-delete')
  const x = 'dual-delete-X'
  const y = 'dual-delete-Y'
  let resultY
  storage.beforeWrite = key => {
    if (key !== `${personas.PERSONA_DELETION_LEDGER_KEY}:${x}`) return
    storage.beforeWrite = null
    resultY = personas.deletePublishedPersona(y)
    assert.equal(resultY, true)
    assert.ok(personas.personaRevision(y) >= 1)
  }
  try {
    assert.equal(personas.deletePublishedPersona(x), true)
    assert.ok(personas.personaRevision(x) >= 1)
    assert.ok(personas.personaRevision(y) >= 1)
    assert.ok(api.readJsonCache(`${personas.PERSONA_DELETION_LEDGER_KEY}:${x}`)?.rev >= 1)
    assert.ok(api.readJsonCache(`${personas.PERSONA_DELETION_LEDGER_KEY}:${y}`)?.rev >= 1)
  } finally {
    storage.beforeWrite = null
  }
})

test('AgentAccessCard 在 MCP 缓存拒绝写入后仍展示连接、端点与脱敏 Token', async () => {
  authenticate('card-quota')
  const source = await readFile(new URL('../src/components/AgentAccessCard.jsx', import.meta.url), 'utf8')
  const start = source.indexOf('export default function AgentAccessCard')
  const end = source.indexOf('\nfunction c_name', start)
  const body = source.slice(start, end).replace('export default function', 'function')
  const compiled = (await transform(`${body}\nAgentAccessCard`, { loader: 'jsx', jsxFactory: 'React.createElement', format: 'esm' })).code
  const slots = []
  const effects = []
  let cursor = 0
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
      return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next }]
    },
    useEffect: effect => { effects.push(effect) },
    useMemo: compute => compute(),
    useCallback: fn => fn,
    useRef: value => ({ current: value }),
  }
  const endpoint = 'https://example.test/mcp/card-quota'
  const tokenMasked = 'gw_****quota'
  const component = runInNewContext(compiled, {
    ...api, React, window, TABS: [{ id: 'mcp', label: 'MCP JSON' }, { id: 'cmd', label: '一行命令' }, { id: 'skill', label: 'Skill.md' }], soft: {}, muted: {}, setInterval: () => 1, clearInterval: () => {}, setTimeout: () => 1,
    apiRequest: async path => path === '/api/me/mcp'
      ? { userKey: 'card-quota', endpoint, sseEndpoint: endpoint, httpEndpoint: endpoint, tokenMasked }
      : { connected: true, lastClientName: 'Fixture Client' },
    getLiveMcpInfo: () => api.readLiveMcpInfo(),
    getShortCode: () => 'ABCDEF',
    buildMcpConfigJson: () => '{}', buildMcpOneLineCommand: () => 'command', buildSkillMarkdown: () => 'skill',
    isAgentConnected: () => false, isBackendOnline: () => true,
    syncAgentStatusFromApi: async () => ({ connected: true }),
    copyPlainText: async () => true, setAgentConnected: () => {},
    AGENT_ACCESS_EVENT: 'agent', AppIcon: () => null, c_name: c => c?.name || '角色',
  })
  const key = api.sessionCacheKey(api.LIVE_MCP_INFO_KEY)
  storage.fail.add(key)
  storage.fail.add(api.LIVE_MCP_INFO_KEY)
  try {
    cursor = 0
    component({ character: { id: 'c1', name: 'Fixture' } })
    for (const effect of effects.splice(0)) effect()
    await drain()
    cursor = 0
    const tree = component({ character: { id: 'c1', name: 'Fixture' } })
    const flatten = value => {
      if (value == null || value === false) return ''
      if (Array.isArray(value)) return value.map(flatten).join('')
      if (typeof value === 'object') return flatten(value.children)
      return String(value)
    }
    const shown = flatten(tree)
    assert.match(shown, /已接入/)
    assert.ok(shown.includes(endpoint))
    assert.match(shown, /gw_\*\*\*\*quota/)
  } finally {
    storage.fail.delete(key)
    storage.fail.delete(api.LIVE_MCP_INFO_KEY)
  }
})

test('A 的引导写入交错 B 登录时不覆盖 B 的配置和 MCP 缓存', async () => {
  authenticate('scope-A')
  const a = api.captureSessionSnapshot()
  const bToken = 'fixture-token-scope-B'
  const b = api.buildSessionSnapshotForToken(bToken)
  const configB = { fixture: 'B', sessionTag: b.tag }
  const mcpB = { httpEndpoint: 'https://example.test/mcp/B', sessionTag: b.tag }
  let switched = false
  storage.beforeWrite = key => {
    if (key !== api.sessionCacheKey(api.CONFIG_KEY, a)) return
    storage.beforeWrite = null
    authenticate('scope-B')
    storage.setItem(api.sessionCacheKey(api.CONFIG_KEY, b), JSON.stringify(configB))
    storage.setItem(api.sessionCacheKey(api.LIVE_MCP_INFO_KEY, b), JSON.stringify(mcpB))
    switched = true
  }
  globalThis.fetch = async path => json(path === '/api/bootstrap'
    ? { user: { id: 'scope-A' }, config: { fixture: 'A' }, mcpStatus: {} }
    : {})
  try {
    assert.equal(await api.bootstrapFromApi(), null)
    assert.equal(switched, true)
    assert.deepEqual(api.getPublicConfig(), configB)
    assert.deepEqual(api.readLiveMcpInfo(), mcpB)
  } finally {
    storage.beforeWrite = null
  }
})

test('默认群像成员均为 24 岁以上，沈知夏为成年插画师', async () => {
  const { DEFAULT_CAST, createBlankCastMember, buildPersonaPreview, normalizeCastAge } = await import('../src/utils/workshopEngine.js')
  const { workshopPreviewToCharacter } = await import('../src/utils/customPersonas.js')
  assert.equal(DEFAULT_CAST.length, 5)
  assert.ok(DEFAULT_CAST.every(m => Number.isInteger(m.age) && m.age >= 24 && m.age <= 120))
  assert.equal(createBlankCastMember().age, 24)
  assert.equal(normalizeCastAge(''), 24)
  assert.equal(normalizeCastAge(150), 120)
  const preview = buildPersonaPreview({
    type: '群像',
    cast: DEFAULT_CAST.map((m, i) => ({
      ...m,
      age: i === 0 ? 18 : i === 1 ? '' : i === 2 ? 150 : m.age,
    })),
  })
  assert.ok(preview.groupCast.every(m => Number.isInteger(m.age) && m.age >= 24 && m.age <= 120))
  assert.equal(preview.groupCast[0].age, 24)
  assert.equal(preview.groupCast[1].age, 24)
  assert.equal(preview.groupCast[2].age, 120)
  assert.match(preview.compiledPrompt, /沈砚（24岁）/)
  const savedChar = workshopPreviewToCharacter({ type: '群像', cast: preview.groupCast }, {
    ...preview,
    groupCast: preview.groupCast.map((m, i) => ({ ...m, age: i === 0 ? '' : i === 1 ? 200 : m.age })),
  })
  assert.equal(savedChar.groupCast[0].age, 24)
  assert.equal(savedChar.groupCast[1].age, 120)
  const archive = buildPersonaPreview({ type: '年下' })
  assert.match(archive.compiledPrompt, /沈知夏（24岁插画师亲妹妹）/)
  assert.doesNotMatch(archive.compiledPrompt, /高中生亲妹妹/)
})
