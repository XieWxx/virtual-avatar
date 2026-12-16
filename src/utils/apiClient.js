// 后端 REST 客户端（唯一的后端出入口）
//
// 设计约束（对齐《后端架构与接口规格说明书》第 4 节）：
// 1. 本模块是「叶子模块」——不 import 任何其它 src 模块，避免与各 Store 形成循环依赖。
//    需要触发 Store 同步时，通过 registerMcpEventHandler 注册回调，或由页面显式调用。
// 2. 所有请求都走统一错误信封 { status, code, message, details }，网络失败 / HTTP 503 标记为「后端离线」。
// 3. BYOK 纯前端铁律：发送前用 assertNoByokSecret 拦截误传的大模型 Key 字段。
// 4. 会话令牌存 localStorage（guanwo_session_token_v1），登录/注册后写入、登出清除，
//    同时仍带 Cookie（credentials: 'include'）以兼容 HttpOnly gw_session。

export const SESSION_TOKEN_KEY = 'guanwo_session_token_v1'
export const LIVE_MCP_INFO_KEY = 'guanwo_live_mcp_info_v1'
export const BOOTSTRAP_KEY = 'guanwo_api_bootstrap_v1'
export const USER_INFO_KEY = 'guanwo_api_user_v1'
export const CONFIG_KEY = 'guanwo_api_config_v1'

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

function getStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

export function getSessionToken() {
  const storage = getStorage()
  if (!storage) return ''
  try {
    return storage.getItem(SESSION_TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

export function setSessionToken(token) {
  const storage = getStorage()
  if (!storage) return ''
  const value = String(token || '')
  try {
    if (value) storage.setItem(SESSION_TOKEN_KEY, value)
    else storage.removeItem(SESSION_TOKEN_KEY)
  } catch {
    // ignore
  }
  try {
    window.dispatchEvent(new CustomEvent(SESSION_CHANGED_EVENT, { detail: { token: value } }))
  } catch {
    // ignore
  }
  return value
}

export function clearSessionToken() {
  return setSessionToken('')
}

const USER_SCOPED_CACHE_KEYS = [
  LIVE_MCP_INFO_KEY,
  BOOTSTRAP_KEY,
  USER_INFO_KEY,
  CONFIG_KEY,
  'guanwo_user_bonds_v1',
  'guanwo_private_memories_v1',
  'guanwo_user_achievements_v1',
  'guanwo_api_achievements_v1',
  'guanwo_published_personas_v1',
  'guanwo_agent_connection_v1',
  'guanwo_time_settings_v1',
  'guanwo_unread_inbox_v1',
  'guanwo_autostory_v1',
  'guanwo_api_personas_cache_v1',
  'guanwo_api_persona_detail_v1',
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
export function clearUserSessionCaches() {
  const storage = getStorage()
  if (storage) {
    USER_SCOPED_CACHE_KEYS.forEach((key) => {
      try {
        storage.removeItem(key)
      } catch {
        // ignore
      }
    })
  }
  if (typeof window !== 'undefined') {
    USER_CACHE_RESET_EVENTS.forEach((ev) => {
      try {
        window.dispatchEvent(new CustomEvent(ev))
      } catch {
        // ignore
      }
    })
  }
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

/** 读取后端下发的实时 MCP 凭证（已归一化） */
export function readLiveMcpInfo() {
  return readJsonCache(LIVE_MCP_INFO_KEY, null)
}

/**
 * 写入后端下发的实时 MCP 凭证（端点 + 脱敏 Token + 连接状态）。
 * 端点一律按当前页面 origin 动态拼接，保证开发代理与生产同源部署都能直连。
 */
export function writeLiveMcpInfo(info) {
  if (!info || typeof info !== 'object') return readLiveMcpInfo()
  const prev = readLiveMcpInfo() || {}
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
  writeJsonCache(LIVE_MCP_INFO_KEY, merged)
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
  const { method = 'GET', body, headers = {}, query, timeout = DEFAULT_TIMEOUT_MS, signal } = options

  if (body !== undefined && body !== null) {
    assertNoByokSecret(body)
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  const token = getSessionToken()

  const requestHeaders = {
    Accept: 'application/json',
    ...headers,
  }
  if (token) requestHeaders['X-Session-Token'] = token
  if (body !== undefined && body !== null) requestHeaders['Content-Type'] = 'application/json'

  let response
  try {
    response = await fetch(buildUrl(path, query), {
      method,
      headers: requestHeaders,
      credentials: 'include',
      body: body === undefined || body === null ? undefined : JSON.stringify(body),
      signal: signal || controller.signal,
    })
  } catch (err) {
    clearTimeout(timer)
    setBackendOnline(false)
    throw new ApiError('后端不可达，已切换到本地模式', { status: 0, code: 'NETWORK_ERROR', offline: true })
  }
  clearTimeout(timer)

  let payload = null
  try {
    const text = await response.text()
    payload = text ? JSON.parse(text) : null
  } catch {
    payload = null
  }

  if (response.status === 503) {
    setBackendOnline(false)
    throw new ApiError(payload?.error?.message || '后端服务暂不可用，已切换到本地模式', {
      status: 503,
      code: payload?.error?.code || 'SERVICE_UNAVAILABLE',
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

  setBackendOnline(true)
  return payload || {}
}

/* ---------------- 健康检查 ---------------- */

export async function checkBackendHealth() {
  try {
    const res = await apiRequest('/api/health', { timeout: 2500 })
    setBackendOnline(true)
    lastHealthCheckAt = Date.now()
    return { ok: true, data: res }
  } catch (err) {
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
  try {
    const res = await apiRequest('/api/bootstrap')
    const payload = {
      user: res.user || null,
      mcpStatus: res.mcpStatus || {},
      config: res.config || {},
      updatedAt: new Date().toISOString(),
    }
    writeJsonCache(BOOTSTRAP_KEY, payload)
    writeJsonCache(USER_INFO_KEY, payload.user)
    writeJsonCache(CONFIG_KEY, payload.config)
    if (payload.mcpStatus && Object.keys(payload.mcpStatus).length > 0) {
      writeLiveMcpInfo({
        ...payload.mcpStatus,
        userKey: payload.user?.mcpUserKey || payload.mcpStatus.userKey || '',
      })
    }
    // /api/me/mcp 额外返回演示用户的明文 Token（仅演示态），用于 MCP 配置一键复制
    try {
      const meMcp = await apiRequest('/api/me/mcp')
      if (meMcp?.httpEndpoint) {
        writeLiveMcpInfo({
          userKey: meMcp.userKey || payload.user?.mcpUserKey || '',
          endpoint: meMcp.endpoint,
          sseEndpoint: meMcp.sseEndpoint,
          httpEndpoint: meMcp.httpEndpoint,
          tokenMasked: meMcp.tokenMasked,
          ...(meMcp.tokenFullPreview ? { tokenFull: meMcp.tokenFullPreview } : { tokenFullPreview: null }),
        })
      }
    } catch {
      // 非演示账号没有明文预览，属正常情况
    }
    try {
      window.dispatchEvent(new CustomEvent(API_BOOTSTRAP_EVENT, { detail: payload }))
    } catch {
      // ignore
    }
    return payload
  } catch (err) {
    if (isOfflineError(err)) setBackendOnline(false)
    return null
  }
}

export function getBootstrapCache() {
  return readJsonCache(BOOTSTRAP_KEY, null)
}

export function getCurrentUser() {
  return readJsonCache(USER_INFO_KEY, null)
}

export function getPublicConfig() {
  return readJsonCache(CONFIG_KEY, null)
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

function dispatchMcpEvent(type, payload) {
  const list = mcpEventHandlers.get(type) || []
  list.forEach(handler => {
    try {
      handler(payload)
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

function startPolling() {
  if (pollTimer) return
  pollTimer = setInterval(() => {
    apiRequest('/api/mcp/status', { timeout: 3000 })
      .then(res => {
        setBackendOnline(true)
        dispatchMcpEvent('mcp_status', res)
        writeLiveMcpInfo({
          connected: res.connected,
          lastClientName: res.lastClientName,
          lastTransport: res.lastTransport,
          lastPersonaId: res.lastPersonaId,
          lastSeenAt: res.lastSeenAt,
          endpoint: res.endpoint,
          httpEndpoint: res.httpEndpoint,
          sseEndpoint: res.sseEndpoint,
        })
      })
      .catch(() => {
        setBackendOnline(false)
      })
  }, POLL_FALLBACK_MS)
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
 * 优先使用 EventSource('/api/mcp/events')；连接失败时退化为 10s 轮询 '/api/mcp/status'。
 * @returns {{ close: () => void }}
 */
export function subscribeMcpEvents() {
  if (typeof window === 'undefined') return { close: () => {} }

  const open = () => {
    if (typeof EventSource === 'undefined') {
      startPolling()
      return
    }
    try {
      eventSource = new EventSource('/api/mcp/events', { withCredentials: true })
    } catch {
      startPolling()
      return
    }

    eventSource.onopen = () => {
      setBackendOnline(true)
      stopPolling()
    }

    eventSource.onerror = () => {
      closeEventSource()
      startPolling()
    }

    const handle = (type, raw) => {
      let payload = raw
      try {
        payload = raw ? JSON.parse(raw) : {}
      } catch {
        payload = {}
      }
      if (type === 'mcp_status') {
        writeLiveMcpInfo(payload)
      }
      dispatchMcpEvent(type, payload)
    }

    ;['mcp_status', 'bond_updated', 'achievement_unlocked', 'memory_saved'].forEach(type => {
      eventSource.addEventListener(type, ev => handle(type, ev?.data))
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

  eventController = {
    close() {
      window.removeEventListener(SESSION_CHANGED_EVENT, onSessionChanged)
      closeEventSource()
      stopPolling()
      eventController = null
    },
  }
  return eventController
}

export function unsubscribeMcpEvents() {
  if (eventController) eventController.close()
}
