// 后端 REST 客户端（唯一的后端出入口）
//
// 设计约束（对齐《后端架构与接口规格说明书》第 4 节）：
// 1. 本模块是「叶子模块」——不 import 任何其它 src 模块，避免与各 Store 形成循环依赖。
//    需要触发 Store 同步时，通过 registerMcpEventHandler 注册回调，或由页面显式调用。
// 2. 所有请求都走统一错误信封 { status, code, message, details }，网络失败 / HTTP 503 标记为「后端离线」。
// 3. BYOK 纯前端铁律：发送前用 assertNoByokSecret 拦截误传的大模型 Key 字段。
// 4. 会话令牌存 localStorage（guanwo_session_token_v1），登录/注册后写入、登出清除，
//    同时仍带 Cookie（credentials: 'include'）以兼容 HttpOnly gw_session。

export const PENDING_LOGOUT_KEY = 'guanwo_pending_logout_v1'
export const PUBLISHED_PERSONAS_KEY = 'guanwo_published_personas_v1'
export const SESSION_TOKEN_KEY = 'guanwo_session_token_v1'
export const SESSION_COMMIT_KEY = 'guanwo_session_commit_v1'
export const LIVE_MCP_INFO_KEY = 'guanwo_live_mcp_info_v1'
export const BOOTSTRAP_KEY = 'guanwo_api_bootstrap_v1'
export const USER_INFO_KEY = 'guanwo_api_user_v1'
export const CONFIG_KEY = 'guanwo_api_config_v1'
export const LOCAL_DRAFT_PERSONAS_KEY = 'guanwo_local_draft_personas_v1'

export const BACKEND_STATE_EVENT = 'guanwo:backend-state'
export const API_BOOTSTRAP_EVENT = 'guanwo:api-bootstrap'
export const SESSION_CHANGED_EVENT = 'guanwo:session-changed'
export const LIVE_MCP_UPDATED_EVENT = 'guanwo:live-mcp-updated'

export const DEFAULT_TIMEOUT_MS = 3500
const POLL_FALLBACK_MS = 10000

/* ---------------- 统一错误对象 ---------------- */

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'NETWORK_ERROR', details = null, offline = false } = {}) {
    super(message || '请求失败')
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
    this.offline = offline
  }
}

/** 判断是否为「后端不可达 / 服务不可用」类错误（用于静默降级到 localStorage） */
export function isOfflineError(err) {
  if (!err) return false
  if (err.offline) return true
  if (err.status === 503) return true
  return err.code === 'NETWORK_ERROR' || err.code === 'SERVICE_UNAVAILABLE'
}

/* ---------------- BYOK 防护 ---------------- */

// 与服务端 byokGuard 同源字段名（不区分大小写）
const BYOK_FIELDS = ['apikey', 'openaikey', 'deepseekkey', 'llmkey', 'modelapikey']

function hasByokField(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 5) return false
  for (const [key, val] of Object.entries(value)) {
    if (BYOK_FIELDS.includes(String(key).toLowerCase())) return true
    if (val && typeof val === 'object' && hasByokField(val, depth + 1)) return true
  }
  return false
}

/**
 * BYOK 纯前端铁律：请求体里若出现大模型 Key 字段名，立即拒绝发送。
 * 用户的模型 Key 只允许存在浏览器本地，绝不进入任何 REST 请求。
 */
export function assertNoByokSecret(payload) {
  if (hasByokField(payload)) {
    throw new ApiError('禁止把大模型 API Key 发送到服务端（Key 仅保存在本机）', {
      status: 400,
      code: 'BYOK_FORBIDDEN',
    })
  }
  return true
}

/* ---------------- 会话令牌 ---------------- */

let sessionEpoch = 0
let confirmedUser = null

export function getSessionEpoch() { return sessionEpoch }
export function getSessionKey() { return readSessionIdentity().key }
function bumpSessionEpoch() {
  sessionEpoch += 1
  confirmedUser = null
}

function notifySessionChanged(token) {
  try {
    window.dispatchEvent(new CustomEvent(SESSION_CHANGED_EVENT, { detail: { token } }))
  } catch {
    // ignore
  }
}

function getStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

function rawSessionToken() {
  const storage = getStorage()
  if (!storage) return ''
  try {
    return storage.getItem(SESSION_TOKEN_KEY) || ''
  } catch {
    return ''
  }
}
export function getSessionToken() {
  const token = rawSessionToken()
  return token && isPendingLogout(token) ? '' : token
}

let pendingLogoutInMemory = false
let pendingLogoutToken = ''

function appliesPendingLogout(marker, token) {
  if (marker === '1') return true
  try {
    const expected = JSON.parse(marker)?.token
    return Boolean(expected && token === expected)
  } catch {
    return false
  }
}

export function isPendingLogout(token = rawSessionToken()) {
  if (pendingLogoutInMemory || (pendingLogoutToken && token === pendingLogoutToken)) return true
  try {
    return appliesPendingLogout(getStorage()?.getItem(PENDING_LOGOUT_KEY), token)
  } catch {
    return false
  }
}

export function setPendingLogout(pending, { notify = true, forToken = '', expectedToken } = {}) {
  if (!pending && expectedToken !== undefined && rawSessionToken() !== expectedToken) return false
  pendingLogoutInMemory = Boolean(pending && !forToken)
  pendingLogoutToken = pending ? forToken : ''
  try {
    const storage = getStorage()
    if (pending) storage?.setItem(PENDING_LOGOUT_KEY, forToken ? JSON.stringify({ token: forToken }) : '1')
    else storage?.removeItem(PENDING_LOGOUT_KEY)
    if (storage) {
      pendingLogoutInMemory = false
      pendingLogoutToken = ''
    }
  } catch {
    // 保留当前页面的登出隔离。
  }
  if (notify) {
    bumpSessionEpoch()
    notifySessionChanged(getSessionToken())
  }
  return true
}

// 同步计算高熵会话令牌的 128 位 FNV-1a 标签，持久化缓存无需保存令牌。
export function computeSessionTag(token, pendingLogout) {
  if (!token || pendingLogout) return 'guest'
  let hash = 0x6c62272e07bb014262b821756295c58dn
  for (const char of token) {
    hash = BigInt.asUintN(128, (hash ^ BigInt(char.codePointAt(0))) * 0x1000000000000000000013bn)
  }
  return hash.toString(16).padStart(32, '0')
}

function readSessionIdentity() {
  const epoch = sessionEpoch
  const token = rawSessionToken()
  const pendingLogout = isPendingLogout(token)
  return { key: `${epoch}:${token}:${pendingLogout}`, epoch, token, pendingLogout }
}

export function captureSessionSnapshot() {
  const snapshot = readSessionIdentity()
  return { ...snapshot, tag: computeSessionTag(snapshot.token, snapshot.pendingLogout) }
}

export function isSessionSnapshotActive(snapshot) {
  if (!snapshot || snapshot.epoch !== sessionEpoch) return false
  const current = readSessionIdentity()
  // 核验两次，覆盖读取 token 与登出标记之间发生的换号。
  return current.key === snapshot.key && current.token === snapshot.token &&
    current.pendingLogout === snapshot.pendingLogout && readSessionIdentity().key === snapshot.key &&
    snapshot.token === rawSessionToken() && snapshot.epoch === sessionEpoch
}

export function announceSessionChange(snapshot) {
  if (isSessionSnapshotActive(snapshot)) notifySessionChanged(snapshot.token)
}

export function getSessionTag() {
  return captureSessionSnapshot().tag
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.storageArea && event.storageArea !== getStorage()) return
    if (![SESSION_TOKEN_KEY, PENDING_LOGOUT_KEY, null].includes(event.key)) return
    const token = getSessionToken()
    if (event.key === PENDING_LOGOUT_KEY &&
        !appliesPendingLogout(event.oldValue, token) && !appliesPendingLogout(event.newValue, token)) return
    bumpSessionEpoch()
    notifySessionChanged(token)
  })
}

let transactionCounter = 0
function nextTxId() {
  transactionCounter += 1
  return `${Date.now()}:${Math.random()}:${transactionCounter}`
}

function readSessionCommit(storage) {
  try { return JSON.parse(storage.getItem(SESSION_COMMIT_KEY) || 'null') } catch { return null }
}

function writeSessionValue(storage, value) {
  if (value) storage.setItem(SESSION_TOKEN_KEY, value)
  else storage.removeItem(SESSION_TOKEN_KEY)
}

export function setSessionToken(token, { notify = true, preservePendingLogout = false, expectedToken } = {}) {
  const storage = getStorage()
  if (!storage) return false
  const value = String(token || '')
  if (expectedToken !== undefined && rawSessionToken() !== expectedToken) return false
  const seq = (Number(readSessionCommit(storage)?.seq) || 0) + 1
  const txId = nextTxId()
  try {
    storage.setItem(SESSION_COMMIT_KEY, JSON.stringify({ txId, seq, token: value }))
  } catch {
    return false
  }
  const beforeCommit = readSessionCommit(storage)
  if (expectedToken !== undefined && rawSessionToken() !== expectedToken) {
    if (beforeCommit?.txId === txId) {
      try { storage.setItem(SESSION_COMMIT_KEY, JSON.stringify({ txId: nextTxId(), seq: seq + 1, token: rawSessionToken() })) } catch { /* best effort */ }
    }
    return false
  }
  if (beforeCommit?.txId !== txId && expectedToken !== undefined) return false
  try { writeSessionValue(storage, value) } catch { return false }
  const latestCommit = readSessionCommit(storage)
  if (latestCommit?.txId !== txId && rawSessionToken() === value) {
    try { writeSessionValue(storage, latestCommit?.token || '') } catch { return false }
    bumpSessionEpoch()
    if (readSessionCommit(storage)?.txId === latestCommit?.txId && rawSessionToken() === (latestCommit?.token || '')) {
      notifySessionChanged(latestCommit?.token || '')
    }
    return false
  }
  if (latestCommit?.txId !== txId || rawSessionToken() !== value) return false
  if (value && !preservePendingLogout) setPendingLogout(false, { notify: false })
  bumpSessionEpoch()
  if (notify) notifySessionChanged(value)
  return true
}

export function clearSessionToken() {
  return setSessionToken('')
}

export function clearSessionTokenIfMatches(expectedToken) {
  if (!expectedToken || rawSessionToken() !== expectedToken) return false
  setPendingLogout(true, { forToken: expectedToken })
  return true
}

export function sessionCacheKey(baseKey, snapshot = captureSessionSnapshot()) {
  return `${baseKey}:${snapshot.tag}`
}

export function buildSessionSnapshotForToken(token) {
  return { token, tag: computeSessionTag(token, false), pendingLogout: false }
}

const PERSONA_SHARED_CACHE_KEYS = new Set([
  'guanwo_api_personas_cache_v1',
  'guanwo_api_persona_detail_v1',
])

const USER_SCOPED_CACHE_KEYS = [
  LIVE_MCP_INFO_KEY,
  BOOTSTRAP_KEY,
  USER_INFO_KEY,
  CONFIG_KEY,
  'guanwo_user_bonds_v1',
  'guanwo_private_memories_v1',
  'guanwo_user_achievements_v1',
  'guanwo_api_achievements_v1',
  'guanwo_agent_connection_v1',
  'guanwo_time_settings_v1',
  'guanwo_unread_inbox_v1',
  'guanwo_autostory_v1',
  ...PERSONA_SHARED_CACHE_KEYS,
  PUBLISHED_PERSONAS_KEY,
]

const USER_CACHE_RESET_EVENTS = [
  LIVE_MCP_UPDATED_EVENT,
  'guanwo:agent-access-updated',
  'guanwo-personas-updated',
  'guanwo:bonds-updated',
  'guanwo:achievements-updated',
  'guanwo:private-memories-updated',
  'guanwo:world-clock-updated',
  'guanwo:autostory-updated',
]

/** 登录 / 注册 / 登出切换账号时清空用户隔离缓存并广播刷新事件 */
export function isLegacyDraft(persona) {
  return persona?.auditStatus === 'local_only' || (!persona?.auditStatus && persona?.id?.startsWith('u-'))
}

export function clearUserSessionCaches(snapshot = captureSessionSnapshot()) {
  if (!isSessionSnapshotActive(snapshot)) return false
  bumpSessionEpoch()
  const clearedKey = `${sessionEpoch}:${snapshot.token}:${snapshot.pendingLogout}`
  const stillClearing = () => getSessionKey() === clearedKey
  const storage = getStorage()
  if (storage) {
    USER_SCOPED_CACHE_KEYS.forEach((key) => {
      if (!stillClearing()) return
      if (key === PUBLISHED_PERSONAS_KEY) {
        const stored = readJsonCache(key)
        if (!Array.isArray(stored)) return
        const drafts = stored.filter(isLegacyDraft)
        if (drafts.length) {
          if (stillClearing()) writeJsonCache(key, drafts)
          return
        }
      }
      if (PERSONA_SHARED_CACHE_KEYS.has(key)) {
        const cache = readJsonCache(key)
        if (cache?.ledgerRev > 0 && cache.tombstones) {
          const { ledgerRev, tombstones } = cache
          // 删除标记由同源页面共享，清理账号数据时保留。
          if (stillClearing()) writeJsonCache(key, { ledgerRev, tombstones, source: 'delete' })
          return
        }
      }
      if (!stillClearing()) return
      try {
        storage.removeItem(key)
        if ([LIVE_MCP_INFO_KEY, BOOTSTRAP_KEY, USER_INFO_KEY, CONFIG_KEY].includes(key)) {
          storage.removeItem(sessionCacheKey(key, snapshot))
        }
      } catch {
        // ignore
      }
    })
  }
  if (typeof window !== 'undefined') {
    USER_CACHE_RESET_EVENTS.forEach((ev) => {
      if (!stillClearing()) return
      try {
        window.dispatchEvent(new CustomEvent(ev))
      } catch {
        // ignore
      }
    })
    // 登录和登出紧接着更新令牌，由令牌变更统一广播。
    queueMicrotask(() => {
      if (stillClearing()) notifySessionChanged(snapshot.token)
    })
  }
  return stillClearing()
}

/* ---------------- 后端在线态 ---------------- */

let backendOnline = true
let lastHealthCheckAt = 0

export function isBackendOnline() {
  return backendOnline
}

export function getBackendState() {
  return { online: backendOnline, lastHealthCheckAt }
}

export function setBackendOnline(online) {
  const next = Boolean(online)
  if (backendOnline === next) return backendOnline
  backendOnline = next
  try {
    window.dispatchEvent(new CustomEvent(BACKEND_STATE_EVENT, { detail: { online: backendOnline } }))
  } catch {
    // ignore
  }
  return backendOnline
}

/* ---------------- 本地缓存读写 ---------------- */

export function readJsonCache(key, fallback = null) {
  const storage = getStorage()
  if (!storage) return fallback
  try {
    const raw = storage.getItem(key)
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : fallback
  } catch {
    return fallback
  }
}

export function writeJsonCache(key, value) {
  const storage = getStorage()
  if (!storage) return false
  try {
    storage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

/* ---------------- 实时 MCP 凭证缓存（供 data.js 读取） ---------------- */

function currentOrigin() {
  if (typeof window === 'undefined' || !window.location?.origin) return ''
  return window.location.origin
}

/** 把后端返回的绝对端点改写为「当前页面 origin + 端点路径」，保证同源可直连 */
function toOriginUrl(origin, rawUrl, userKey, kind) {
  const suffix = userKey ? `/${kind}/${userKey}` : ''
  if (!origin) return rawUrl || suffix
  if (!rawUrl) return `${origin}${suffix}`
  try {
    const parsed = new URL(rawUrl, origin)
    const path = parsed.pathname && parsed.pathname.startsWith('/') ? parsed.pathname : suffix
    return `${origin}${path}`
  } catch {
    return `${origin}${suffix || rawUrl}`
  }
}

function removeCacheIfMatches(key, entry) {
  try {
    const storage = getStorage()
    if (storage?.getItem(key) === JSON.stringify(entry)) storage.removeItem(key)
  } catch {
    // 浏览器可能禁用持久化存储。
  }
}

/** 读取后端下发的实时 MCP 凭证（已归一化） */
export function readLiveMcpInfo(snapshot = captureSessionSnapshot()) {
  return snapshot.pendingLogout ? null : readSessionCache(sessionCacheKey(LIVE_MCP_INFO_KEY, snapshot), snapshot)
}

/**
 * 写入后端下发的实时 MCP 凭证（端点 + 脱敏 Token + 连接状态）。
 * 端点一律按当前页面 origin 动态拼接，保证开发代理与生产同源部署都能直连。
 */
export function writeLiveMcpInfo(info, snapshot = captureSessionSnapshot()) {
  if (!info || typeof info !== 'object' || snapshot.pendingLogout || !isSessionSnapshotActive(snapshot)) return null
  const prev = readLiveMcpInfo(snapshot) || {}
  const origin = currentOrigin()
  const nextUserKey = info.userKey || info.mcpUserKey || ''
  const userChanged = Boolean(nextUserKey && prev.userKey && nextUserKey !== prev.userKey)
  const base = userChanged ? {} : prev
  const userKey = nextUserKey || base.userKey || ''
  const nextTokenFull =
    info.tokenFull !== undefined
      ? (info.tokenFull || info.tokenFullPreview || (userChanged ? '' : (info.tokenFull === '' ? '' : base.tokenFull || '')))
      : (info.tokenFullPreview !== undefined
          ? (info.tokenFullPreview || (userChanged ? '' : base.tokenFull || ''))
          : (userChanged ? '' : base.tokenFull || ''))
  const merged = {
    ...base,
    ...info,
    endpoint: toOriginUrl(origin, info.endpoint || base.endpoint, userKey, 'sse'),
    sseEndpoint: toOriginUrl(origin, info.sseEndpoint || info.endpoint || base.sseEndpoint, userKey, 'sse'),
    httpEndpoint: toOriginUrl(origin, info.httpEndpoint || base.httpEndpoint, userKey, 'mcp'),
    tokenMasked: info.tokenMasked || base.tokenMasked || '',
    tokenFull: nextTokenFull,
    connected: Boolean(info.connected ?? base.connected),
    lastClientName: info.lastClientName ?? base.lastClientName ?? '',
    lastTransport: info.lastTransport ?? base.lastTransport ?? '',
    lastPersonaId: info.lastPersonaId ?? base.lastPersonaId ?? '',
    lastSeenAt: info.lastSeenAt ?? base.lastSeenAt ?? null,
    userKey,
    updatedAt: new Date().toISOString(),
  }
  const entry = { ...merged, sessionTag: snapshot.tag }
  if (!isSessionSnapshotActive(snapshot)) return null
  const key = sessionCacheKey(LIVE_MCP_INFO_KEY, snapshot)
  const written = writeJsonCache(key, entry)
  if (!isSessionSnapshotActive(snapshot)) {
    if (written) removeCacheIfMatches(key, entry)
    return null
  }
  if (!written) return null
  try {
    // 广播：详情页 / 我的页据此刷新 MCP 端点与 Token 展示
    window.dispatchEvent(new CustomEvent(LIVE_MCP_UPDATED_EVENT, { detail: merged }))
  } catch {
    // ignore
  }
  return merged
}

/* ---------------- 核心请求 ---------------- */

function buildUrl(path, query) {
  const base = String(path || '')
  if (!query || typeof query !== 'object') return base
  const params = new URLSearchParams()
  Object.entries(query).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return
    params.append(key, String(value))
  })
  const qs = params.toString()
  if (!qs) return base
  return base + (base.includes('?') ? '&' : '?') + qs
}

/**
 * 统一 REST 请求。
 * @param {string} path 例如 '/api/personas'
 * @param {object} options { method, body, headers, query, timeout, signal }
 * @returns {Promise<object>} 服务端响应体（同时含扁平字段与 data 镜像）
 * @throws {ApiError}
 */
export async function apiRequest(path, options = {}) {
  const startSnapshot = captureSessionSnapshot()
  const { method = 'GET', body, headers = {}, query, timeout = DEFAULT_TIMEOUT_MS, signal, sessionSnapshot = startSnapshot } = options

  if (body !== undefined && body !== null) {
    assertNoByokSecret(body)
  }

  if (sessionSnapshot.key !== startSnapshot.key || !isSessionSnapshotActive(startSnapshot)) {
    throw new ApiError('会话已切换，请重试。', { code: 'SESSION_CHANGED' })
  }
  const controller = new AbortController()
  let timedOut = false
  let callerAborted = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, timeout)
  const abortFromCaller = () => { callerAborted = true; controller.abort() }
  if (signal) {
    if (signal.aborted) abortFromCaller()
    else signal.addEventListener('abort', abortFromCaller, { once: true })
  }
  const { token, pendingLogout } = startSnapshot

  const requestHeaders = {
    Accept: 'application/json',
    ...headers,
  }
  const sessionEndpoint = ['/api/auth/login', '/api/auth/register', '/api/auth/logout', '/api/health'].includes(path)
  const explicitAnonymous = !sessionEndpoint && (!token || pendingLogout)
  if (token && !explicitAnonymous) requestHeaders['X-Session-Token'] = token
  if (explicitAnonymous) requestHeaders['X-Session-Cleared'] = '1'
  if (body !== undefined && body !== null) requestHeaders['Content-Type'] = 'application/json'

  let response
  try {
    response = await fetch(buildUrl(path, query), {
      method,
      headers: requestHeaders,
      credentials: 'include',
      body: body === undefined || body === null ? undefined : JSON.stringify(body),
      signal: controller.signal,
    })
  } catch {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', abortFromCaller)
    if (!callerAborted && isSessionSnapshotActive(startSnapshot)) setBackendOnline(false)
    if (callerAborted) throw new ApiError('请求已取消', { status: 0, code: 'ABORTED', offline: false })
    throw new ApiError(timedOut ? '连接超时，已切换到本地模式' : '后端不可达，已切换到本地模式', { status: 0, code: 'NETWORK_ERROR', offline: true })
  }
  clearTimeout(timer)
  if (signal) signal.removeEventListener('abort', abortFromCaller)

  let payload = null
  try {
    const text = await response.text()
    payload = text ? JSON.parse(text) : null
  } catch {
    payload = null
  }

  if (response.status === 503) {
    const code = payload?.error?.code || 'SERVICE_UNAVAILABLE'
    if (code === 'AI_NOT_CONFIGURED') {
      if (isSessionSnapshotActive(startSnapshot)) setBackendOnline(true)
      throw new ApiError(payload?.error?.message || '服务端尚未配置 AI 服务，请稍后重试', {
        status: 503,
        code,
        details: payload?.error?.details ?? null,
        offline: false,
      })
    }
    if (isSessionSnapshotActive(startSnapshot)) setBackendOnline(false)
    throw new ApiError(payload?.error?.message || '后端服务暂不可用，已切换到本地模式', {
      status: 503,
      code,
      details: payload?.error?.details ?? null,
      offline: true,
    })
  }

  if (!response.ok || (payload && payload.ok === false)) {
    const error = payload?.error || {}
    throw new ApiError(error.message || `请求失败（HTTP ${response.status}）`, {
      status: response.status,
      code: error.code || `HTTP_${response.status}`,
      details: error.details ?? null,
      offline: false,
    })
  }

  if (isSessionSnapshotActive(startSnapshot)) setBackendOnline(true)
  return payload || {}
}

/* ---------------- 健康检查 ---------------- */

export async function checkBackendHealth() {
  const startKey = getSessionKey()
  try {
    const res = await apiRequest('/api/health', { timeout: 2500 })
    if (getSessionKey() !== startKey) return { ok: true, data: res }
    setBackendOnline(true)
    lastHealthCheckAt = Date.now()
    return { ok: true, data: res }
  } catch (err) {
    if (getSessionKey() !== startKey) return { ok: false, error: err }
    setBackendOnline(false)
    lastHealthCheckAt = Date.now()
    return { ok: false, error: err }
  }
}

/* ---------------- 冷启动引导 ---------------- */

/**
 * GET /api/bootstrap：一次性拿到当前用户、脱敏 MCP 凭证与连接状态、运营配置。
 * 写入本地缓存并派发 API_BOOTSTRAP_EVENT；各 Store 的实际拉取由页面显式调用
 * （App.jsx 统一编排，避免 bootstrap 与页面重复请求）。
 */
export async function bootstrapFromApi() {
  const startSnapshot = captureSessionSnapshot()
  const startKey = startSnapshot.key
  if (startSnapshot.pendingLogout) return null
  const writtenCaches = []
  try {
    const res = await apiRequest('/api/bootstrap', { sessionSnapshot: startSnapshot })
    if (!cacheCurrentUser(res.user, startSnapshot)) return null
    const payload = {
      user: res.user || null,
      mcpStatus: res.mcpStatus || {},
      config: res.config || {},
      updatedAt: new Date().toISOString(),
    }
    for (const [key, value] of [[BOOTSTRAP_KEY, { ...payload, sessionTag: startSnapshot.tag }], [CONFIG_KEY, { ...payload.config, sessionTag: startSnapshot.tag }]]) {
      if (!isSessionSnapshotActive(startSnapshot)) return null
      const scopedKey = sessionCacheKey(key, startSnapshot)
      if (writeJsonCache(scopedKey, value)) writtenCaches.push([scopedKey, value])
      if (!isSessionSnapshotActive(startSnapshot)) return null
    }
    if (payload.mcpStatus && Object.keys(payload.mcpStatus).length > 0) {
      writeLiveMcpInfo({
        ...payload.mcpStatus,
        userKey: payload.user?.mcpUserKey || payload.mcpStatus.userKey || '',
      }, startSnapshot)
    }
    if (!isSessionSnapshotActive(startSnapshot)) return null
    // /api/me/mcp 额外返回演示用户的明文 Token（仅演示态），用于 MCP 配置一键复制
    try {
      const meMcp = await apiRequest('/api/me/mcp', { sessionSnapshot: startSnapshot })
      if (!isSessionSnapshotActive(startSnapshot)) return null
      if (meMcp?.httpEndpoint) {
        writeLiveMcpInfo({
          userKey: meMcp.userKey || payload.user?.mcpUserKey || '',
          endpoint: meMcp.endpoint,
          sseEndpoint: meMcp.sseEndpoint,
          httpEndpoint: meMcp.httpEndpoint,
          tokenMasked: meMcp.tokenMasked,
          ...(meMcp.tokenFullPreview ? { tokenFull: meMcp.tokenFullPreview } : { tokenFullPreview: null }),
        }, startSnapshot)
      }
    } catch {
      // 非演示账号没有明文预览，属正常情况
    }
    if (!isSessionSnapshotActive(startSnapshot)) return null
    try {
      window.dispatchEvent(new CustomEvent(API_BOOTSTRAP_EVENT, { detail: { ...payload, sessionKey: startKey } }))
    } catch {
      // ignore
    }
    return isSessionSnapshotActive(startSnapshot) ? payload : null
  } catch (err) {
    if (!isSessionSnapshotActive(startSnapshot)) return null
    if (isOfflineError(err)) setBackendOnline(false)
    return null
  } finally {
    if (!isSessionSnapshotActive(startSnapshot)) {
      for (const [key, value] of writtenCaches) removeCacheIfMatches(key, value)
    }
  }
}

export function getBootstrapCache(snapshot = captureSessionSnapshot()) {
  return snapshot.pendingLogout || !isSessionSnapshotActive(snapshot) ? null : readSessionCache(sessionCacheKey(BOOTSTRAP_KEY, snapshot), snapshot)
}

export function hasUserId(user) {
  return (typeof user?.id === 'string' && user.id.trim() !== '') || Number.isSafeInteger(user?.id)
}

export function readSessionCache(key, snapshot) {
  if (!isSessionSnapshotActive(snapshot)) return null
  const entry = readJsonCache(key)
  return entry?.sessionTag === snapshot.tag && isSessionSnapshotActive(snapshot) ? entry : null
}

export function writeSessionCache(key, value, snapshot) {
  if (!isSessionSnapshotActive(snapshot)) return false
  return writeJsonCache(key, { ...value, sessionTag: snapshot.tag }) && isSessionSnapshotActive(snapshot)
}

export function cacheCurrentUser(user, sessionKeyOrSnapshot) {
  const snapshot = typeof sessionKeyOrSnapshot === 'string' ? captureSessionSnapshot() : sessionKeyOrSnapshot
  if (!snapshot || (typeof sessionKeyOrSnapshot === 'string' && snapshot.key !== sessionKeyOrSnapshot) ||
      snapshot.pendingLogout || !hasUserId(user) || (!snapshot.token && !Boolean(user.isDemo))) return false
  const current = getCurrentUser(snapshot)
  if (current && String(current.id) !== String(user.id)) return false
  if (!isSessionSnapshotActive(snapshot)) return false
  const entry = { user, sessionTag: snapshot.tag }
  const key = sessionCacheKey(USER_INFO_KEY, snapshot)
  const written = writeJsonCache(key, entry)
  if (!isSessionSnapshotActive(snapshot)) {
    if (confirmedUser?.sessionTag === snapshot.tag) confirmedUser = null
    if (written) removeCacheIfMatches(key, entry)
    return false
  }
  if (!written) return false
  confirmedUser = entry
  return true
}

export function getCurrentUser(snapshot = captureSessionSnapshot()) {
  if (snapshot.pendingLogout) return null
  const cached = confirmedUser?.sessionTag === snapshot.tag
    ? confirmedUser
    : readSessionCache(sessionCacheKey(USER_INFO_KEY, snapshot), snapshot)
  return hasUserId(cached?.user) && (snapshot.token || Boolean(cached.user.isDemo)) &&
    isSessionSnapshotActive(snapshot) ? cached.user : null
}

export function getPublicConfig(snapshot = captureSessionSnapshot()) {
  return snapshot.pendingLogout || !isSessionSnapshotActive(snapshot) ? null : readSessionCache(sessionCacheKey(CONFIG_KEY, snapshot), snapshot)
}

/* ---------------- 实时事件（SSE） ---------------- */

// mcp_status / bond_updated / achievement_unlocked / memory_saved → 各 Store 的回调
const mcpEventHandlers = new Map()

export function registerMcpEventHandler(type, handler) {
  if (!type || typeof handler !== 'function') return () => {}
  const list = mcpEventHandlers.get(type) || []
  list.push(handler)
  mcpEventHandlers.set(type, list)
  return () => {
    const current = mcpEventHandlers.get(type) || []
    mcpEventHandlers.set(
      type,
      current.filter(fn => fn !== handler)
    )
  }
}

function dispatchMcpEvent(type, payload, snapshot) {
  const list = mcpEventHandlers.get(type) || []
  list.forEach(handler => {
    try {
      if (isSessionSnapshotActive(snapshot)) handler(payload, snapshot)
    } catch {
      // 单个订阅者异常不影响其它订阅者
    }
  })
}

let eventSource = null
let pollTimer = null
let eventController = null

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

function startPolling(streamSnapshot) {
  if (pollTimer || streamSnapshot.pendingLogout || !isSessionSnapshotActive(streamSnapshot)) return
  const timer = setInterval(() => {
    const isCurrent = () => pollTimer === timer && isSessionSnapshotActive(streamSnapshot)
    if (!isCurrent()) return
    apiRequest('/api/mcp/status', { timeout: 3000, sessionSnapshot: streamSnapshot })
      .then(res => {
        if (!isCurrent()) return
        setBackendOnline(true)
        if (!isCurrent()) return
        writeLiveMcpInfo({
          connected: res.connected,
          lastClientName: res.lastClientName,
          lastTransport: res.lastTransport,
          lastPersonaId: res.lastPersonaId,
          lastSeenAt: res.lastSeenAt,
          endpoint: res.endpoint,
          httpEndpoint: res.httpEndpoint,
          sseEndpoint: res.sseEndpoint,
        }, streamSnapshot)
        if (isCurrent()) dispatchMcpEvent('mcp_status', res, streamSnapshot)
      })
      .catch(err => {
        if (!isCurrent()) return
        if (isOfflineError(err)) setBackendOnline(false)
      })
  }, POLL_FALLBACK_MS)
  pollTimer = timer
}

function closeEventSource() {
  if (eventSource) {
    try {
      eventSource.close()
    } catch {
      // ignore
    }
    eventSource = null
  }
}

/**
 * 订阅后端实时事件流。
 * 通过单次票据连接 EventSource；连接失败时退化为 10s 轮询 '/api/mcp/status'。
 * @returns {{ close: () => void }}
 */
export function subscribeMcpEvents() {
  if (typeof window === 'undefined') return { close: () => {} }
  eventController?.close()

  let generation = 0
  const open = async () => {
    const streamSnapshot = captureSessionSnapshot()
    const attempt = ++generation
    const isCurrentAttempt = () =>
      generation === attempt && !streamSnapshot.pendingLogout && isSessionSnapshotActive(streamSnapshot)
    if (!isCurrentAttempt()) return
    if (typeof EventSource === 'undefined') {
      startPolling(streamSnapshot)
      return
    }
    let source
    try {
      const { ticket } = await apiRequest('/api/mcp/events-ticket', { method: 'POST', sessionSnapshot: streamSnapshot })
      if (!isCurrentAttempt()) return
      if (!ticket) throw new Error('缺少 MCP 事件票据')
      source = new EventSource(`/api/mcp/events?ticket=${encodeURIComponent(ticket)}`)
    } catch {
      if (isCurrentAttempt()) startPolling(streamSnapshot)
      return
    }
    eventSource = source
    const isCurrentStream = () => {
      if (eventSource !== source) return false
      if (isCurrentAttempt()) return true
      closeEventSource()
      return false
    }

    source.onopen = () => {
      if (!isCurrentStream()) return
      setBackendOnline(true)
      if (isCurrentStream()) stopPolling()
    }

    source.onerror = () => {
      if (!isCurrentStream()) return
      closeEventSource()
      startPolling(streamSnapshot)
    }

    const handle = (type, raw) => {
      if (!isCurrentStream()) return
      let payload = raw
      try {
        payload = raw ? JSON.parse(raw) : {}
      } catch {
        payload = {}
      }
      if (isCurrentStream() && type === 'mcp_status') {
        writeLiveMcpInfo(payload, streamSnapshot)
      }
      if (isCurrentStream()) dispatchMcpEvent(type, payload, streamSnapshot)
    }

    ;['mcp_status', 'bond_updated', 'achievement_unlocked', 'memory_saved'].forEach(type => {
      source.addEventListener(type, ev => handle(type, ev?.data))
    })
  }

  open()

  const onSessionChanged = () => {
    // 登录 / 登出后重连，确保切换到对应用户的事件流
    closeEventSource()
    stopPolling()
    open()
  }
  window.addEventListener(SESSION_CHANGED_EVENT, onSessionChanged)

  const controller = {
    close() {
      if (eventController !== controller) return
      window.removeEventListener(SESSION_CHANGED_EVENT, onSessionChanged)
      generation += 1
      closeEventSource()
      stopPolling()
      eventController = null
    },
  }
  eventController = controller
  return controller
}

export function unsubscribeMcpEvents() {
  if (eventController) eventController.close()
}

/* ---------------- AI 工坊代理（服务端持有 AGNES_API_KEY） ---------------- */

/** 查询后端 AI 代理可用状态与模型白名单（仅探测状态，不暴露 Key）。 */
export async function getAiStatus() {
  return apiRequest('/api/ai/status', { timeout: 5000 })
}

/** 调用服务端文本辅助生成接口（示例对话 + 故事开端）。 */
export async function generateWorkshopAssist(payload) {
  return apiRequest('/api/ai/workshop-assist', {
    method: 'POST',
    body: payload,
    timeout: 45000,
  })
}

/** 调用服务端生图代理接口（封面 3:4 2K / 头像 1:1 1K），返回站内 /uploads/... 路径。 */
export async function generateWorkshopImage(payload) {
  return apiRequest('/api/ai/generate-image', {
    method: 'POST',
    body: payload,
    timeout: 90000,
  })
}
