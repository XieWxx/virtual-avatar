// 角色 6 位短指令 & Agent 接入状态（纯前端 localStorage 原型模拟，无真实后端）
//
// - 短码字符集去掉容易混淆的 0 / O / 1 / I，按角色 id 确定性生成，并持久化到 localStorage 映射表。
// - 接入状态为全局布尔值（原型里没有真实检测能力，用按钮模拟已连接）。
//
// 后端对接（阶段二）：
// - syncAgentStatusFromApi() 读取 GET /api/mcp/status 的真实接入状态（客户端名 / 传输协议 / 最近时间）。
// - resolveShortCodeViaApi(code) 反查 GET /api/short-codes/:code。
// - 服务端下发的 shortCode 会写回 guanwo_persona_short_codes_v1，与本地确定性算法同源。
import { apiRequest, captureSessionSnapshot, isSessionSnapshotActive, readSessionCache, writeSessionCache, isBackendOnline, registerMcpEventHandler, writeLiveMcpInfo } from './apiClient'

export const CODE_STORAGE_KEY = 'guanwo_persona_short_codes_v1'
export const AGENT_CONNECTION_STORAGE_KEY = 'guanwo_agent_connection_v1'
export const AGENT_ACCESS_EVENT = 'guanwo:agent-access-updated'

// 32 个字符：A-Z 去掉 I、O，再加 2-9（去掉 0、1）
export const SHORT_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const SHORT_CODE_LENGTH = 6
export const SHORT_COMMAND_PREFIX = '管我一下'

function getStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

function readJson(key, fallback) {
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

function writeJson(key, value) {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.setItem(key, JSON.stringify(value))
  } catch {
    // 原型里忽略存储配额错误
  }
}

function dispatchAccessEvent() {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(AGENT_ACCESS_EVENT))
    }
  } catch {
    // ignore
  }
}

// 确定性哈希：FNV-1a + xorshift 混洗，同一 id 永远得到同一串候选字符
function seedHash(input) {
  let h = 2166136261
  const str = String(input)
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function generateCode(seed) {
  let h = seedHash(seed)
  let code = ''
  for (let i = 0; i < SHORT_CODE_LENGTH; i += 1) {
    h ^= h << 13
    h >>>= 0
    h ^= h >>> 17
    h ^= h << 5
    h >>>= 0
    code += SHORT_CODE_ALPHABET[h % SHORT_CODE_ALPHABET.length]
  }
  return code
}

export function isValidShortCode(code) {
  return /^[A-HJ-NP-Z2-9]{6}$/.test(String(code || '').toUpperCase())
}

export function getAllShortCodes() {
  return readJson(CODE_STORAGE_KEY, {})
}

/**
 * 取角色 6 位短码：同一角色确定性生成并持久化；若与已存短码碰撞则加盐重新生成。
 * 服务端下发的短码优先（与前端同源算法，但以服务端为真源）。
 */
export function getShortCode(character) {
  const id = typeof character === 'string' ? character : character?.id
  if (!id) return ''
  const map = { ...readJson(CODE_STORAGE_KEY, {}) }
  if (typeof map[id] === 'string' && isValidShortCode(map[id])) {
    return map[id]
  }
  const used = new Set(Object.values(map))
  let candidate = generateCode(`guanwo:short-code:v1:${id}`)
  let salt = 0
  while (used.has(candidate)) {
    salt += 1
    candidate = generateCode(`guanwo:short-code:v1:${id}#${salt}`)
  }
  map[id] = candidate
  writeJson(CODE_STORAGE_KEY, map)
  return candidate
}

/** 把服务端下发的短码写入本地映射表（与本地确定性算法同源，服务端为真源） */
export function syncShortCodeMap(entries) {
  if (!entries || typeof entries !== 'object') return {}
  const map = { ...readJson(CODE_STORAGE_KEY, {}) }
  let changed = false
  Object.entries(entries).forEach(([personaId, code]) => {
    if (!personaId || !isValidShortCode(code)) return
    if (map[personaId] !== code) {
      map[personaId] = code
      changed = true
    }
  })
  if (changed) writeJson(CODE_STORAGE_KEY, map)
  return map
}

/** 复制给用户的短指令：`管我一下 A7K9M2` */
export function getShortCommand(character) {
  const code = getShortCode(character)
  return code ? `${SHORT_COMMAND_PREFIX} ${code}` : ''
}

/** 反查短码对应的角色 id（供说明 / 测试使用） */
export function findCharacterIdByShortCode(code) {
  const target = String(code || '').trim().toUpperCase()
  if (!isValidShortCode(target)) return ''
  const map = readJson(CODE_STORAGE_KEY, {})
  const hit = Object.entries(map).find(([, value]) => value === target)
  return hit ? hit[0] : ''
}

/** 解析「管我一下 + 6 位短码」格式的消息，返回短码或空串 */
export function parseShortCommand(text) {
  const raw = String(text || '').trim()
  const match = raw.match(new RegExp(`^${SHORT_COMMAND_PREFIX}\\s*[:：]?\\s*([A-Za-z0-9]{6})$`))
  if (!match) return ''
  const code = match[1].toUpperCase()
  return isValidShortCode(code) ? code : ''
}

/* ---------------- Agent 接入状态（全局持久化，原型模拟 + 后端真实状态） ---------------- */

export function getAgentConnection() {
  const raw = readSessionCache(AGENT_CONNECTION_STORAGE_KEY, captureSessionSnapshot())?.value
  return {
    connected: Boolean(raw?.connected),
    connectedAt: raw?.connectedAt || '',
    personaId: raw?.personaId || '',
    lastClientName: raw?.lastClientName || '',
    lastTransport: raw?.lastTransport || '',
    lastPersonaId: raw?.lastPersonaId || '',
    lastSeenAt: raw?.lastSeenAt || null,
  }
}

export function isAgentConnected() {
  return getAgentConnection().connected
}

export function setAgentConnected(connected, meta = {}) {
  const snap = captureSessionSnapshot()
  const next = connected
    ? {
        connected: true,
        connectedAt: new Date().toISOString(),
        personaId: meta.personaId || 'global',
        lastClientName: meta.lastClientName || '',
        lastTransport: meta.lastTransport || '',
        lastPersonaId: meta.lastPersonaId || meta.personaId || '',
        lastSeenAt: meta.lastSeenAt || new Date().toISOString(),
      }
    : {
        connected: false,
        connectedAt: '',
        personaId: '',
        lastClientName: '',
        lastTransport: '',
        lastPersonaId: '',
        lastSeenAt: null,
      }
  if (writeSessionCache(AGENT_CONNECTION_STORAGE_KEY, { value: next }, snap)) dispatchAccessEvent()
  return next
}

export function resetAgentConnection() {
  return setAgentConnected(false)
}

/**
 * 读取服务端真实 MCP 接入状态（客户端名 / 传输协议 / 最近活跃时间）。
 * 离线时静默跳过，保留本地演示标志。
 */
export async function syncAgentStatusFromApi(isLive = () => true) {
  const snap = captureSessionSnapshot()
  if (!isBackendOnline() || snap.pendingLogout || !isLive()) return null
  try {
    const res = await apiRequest('/api/mcp/status', { sessionSnapshot: snap })
    if (!isSessionSnapshotActive(snap) || !isLive()) return null
    return applyAgentStatus(res, snap, isLive) ? res : null
  } catch {
    return null
  }
}

/** 把服务端 MCP 状态写入本地连接缓存并广播 */
export function applyAgentStatus(res, snap = captureSessionSnapshot(), isLive = () => true) {
  if (snap.pendingLogout || !isSessionSnapshotActive(snap) || !isLive()) return null
  if (!res || typeof res !== 'object') return getAgentConnection()
  const next = {
    connected: Boolean(res.connected),
    connectedAt: res.connected ? res.lastSeenAt || new Date().toISOString() : '',
    personaId: res.lastPersonaId || '',
    lastClientName: res.lastClientName || '',
    lastTransport: res.lastTransport || '',
    lastPersonaId: res.lastPersonaId || '',
    lastSeenAt: res.lastSeenAt || null,
  }
  if (!isSessionSnapshotActive(snap) || !isLive()) return null
  writeSessionCache(AGENT_CONNECTION_STORAGE_KEY, { value: next }, snap)
  if (!isSessionSnapshotActive(snap) || !isLive()) return null
  if (res.endpoint || res.httpEndpoint) {
    writeLiveMcpInfo({
      endpoint: res.endpoint,
      sseEndpoint: res.sseEndpoint,
      httpEndpoint: res.httpEndpoint,
      connected: res.connected,
      lastClientName: res.lastClientName,
      lastTransport: res.lastTransport,
      lastPersonaId: res.lastPersonaId,
      lastSeenAt: res.lastSeenAt,
    }, snap)
  }
  if (!isSessionSnapshotActive(snap) || !isLive()) return null
  dispatchAccessEvent()
  return next
}

/**
 * 反查 6 位短码对应的角色（GET /api/short-codes/:code）。
 * @param {string} code
 * @returns {Promise<object|null>} 角色摘要
 */
export async function resolveShortCodeViaApi(code) {
  const normalized = String(code || '').trim().toUpperCase()
  if (!isValidShortCode(normalized)) return null
  if (!isBackendOnline()) return null
  try {
    const res = await apiRequest(`/api/short-codes/${encodeURIComponent(normalized)}`)
    const persona = res?.persona || null
    if (persona?.id && persona?.shortCode) {
      syncShortCodeMap({ [persona.id]: persona.shortCode })
    }
    return persona
  } catch {
    return null
  }
}

/* ---------------- 实时事件：MCP 接入状态变化 ---------------- */

registerMcpEventHandler('mcp_status', (payload, snap) => {
  if (!payload || typeof payload !== 'object') return
  applyAgentStatus({
    connected: payload.connected,
    lastClientName: payload.lastClientName,
    lastTransport: payload.lastTransport,
    lastPersonaId: payload.lastPersonaId,
    lastSeenAt: payload.lastSeenAt,
  }, snap)
})

/* ---------------- 剪贴板小工具（带降级方案） ---------------- */

function fallbackCopy(text) {
  try {
    if (typeof document === 'undefined') return false
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.top = '-1000px'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

/**
 * 复制纯文本：优先异步 Clipboard API，真实等待写入结果；失败 / 不可用时回退 execCommand。
 * 返回值是真实布尔结果——只有确实写入成功才返回 true，调用方据此决定是否展示「已复制」。
 */
export async function copyPlainText(text) {
  const value = String(text ?? '')
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      return true
    }
  } catch {
    // 无权限 / 非安全上下文 / 用户拒绝：走 execCommand 兜底
  }
  return fallbackCopy(value)
}
