// 会话解析（Cookie/Header/演示用户兜底）、Admin 鉴权、MCP Bearer Token 校验
//
// 安全要点：
// - 显式携带无效/过期会话时直接 401，绝不静默降级为演示用户（防误操作）。
// - Admin 校验使用 crypto.timingSafeEqual 恒定时间比较，避免时序侧信道。
// - MCP Bearer Token 仅存 SHA-256 哈希，明文只在签发/轮换时一次性返回。

import crypto from 'node:crypto'
import { errors } from '../router.js'

const SESSION_COOKIE = 'gw_session'
const SESSION_PREFIX = 'gw_sess_'

export function sha256(input) {
  return crypto.createHash('sha256').update(String(input)).digest('hex')
}

export function randomId(prefix = '') {
  const raw = crypto.randomBytes(12).toString('hex')
  return prefix ? `${prefix}${raw}` : raw
}

/** scrypt 密码哈希：'scrypt$<saltHex>$<hashHex>' */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex')
  return `scrypt$${salt}$${derived}`
}

export function verifyPassword(password, stored) {
  if (!stored || !String(stored).startsWith('scrypt$')) return false
  const [, salt, expected] = String(stored).split('$')
  try {
    const derived = crypto.scryptSync(String(password), salt, 64)
    const expectedBuf = Buffer.from(expected, 'hex')
    if (expectedBuf.length !== derived.length) return false
    return crypto.timingSafeEqual(derived, expectedBuf)
  } catch {
    return false
  }
}

export function createSessionToken() {
  return `${SESSION_PREFIX}${crypto.randomBytes(24).toString('hex')}`
}

/** 生成 MCP Bearer Token：gw_live_<key>_<rand> */
export function createMcpToken(userKey) {
  return `gw_live_${userKey}_${crypto.randomBytes(16).toString('hex')}`
}

export function maskToken(raw) {
  const token = String(raw || '')
  const prefix = token.slice(0, 12)
  const last4 = token.slice(-4)
  return `${prefix}••••••${last4}`
}

/** 恒定时间字符串比较（长度不同也不抛异常） */
export function safeEqual(a, b) {
  const bufA = Buffer.from(String(a ?? ''), 'utf8')
  const bufB = Buffer.from(String(b ?? ''), 'utf8')
  if (bufA.length !== bufB.length) {
    // 仍执行一次比较以保持耗时恒定
    crypto.timingSafeEqual(bufA, bufA)
    return false
  }
  return crypto.timingSafeEqual(bufA, bufB)
}

/* ---------------- Cookie 解析 ---------------- */

export function parseCookies(header) {
  const out = {}
  if (!header) return out
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=')
    if (idx < 0) continue
    const key = part.slice(0, idx).trim()
    const val = part.slice(idx + 1).trim()
    if (!key) continue
    try {
      out[key] = decodeURIComponent(val)
    } catch {
      out[key] = val
    }
  }
  return out
}

export function sessionCookieHeader(token, maxAgeSeconds) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
  ]
  if (Number.isFinite(maxAgeSeconds)) parts.push(`Max-Age=${Math.floor(maxAgeSeconds)}`)
  return parts.join('; ')
}

export function clearSessionCookieHeader() {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
}

/* ---------------- 会话解析 ---------------- */

/**
 * 解析当前请求的用户上下文。
 * 返回 { userId, role, isDemo, mode, user }；mode = 'session' | 'demo'。
 * 显式携带无效会话 → 抛 401。
 */
export function resolveUserContext(req, db, config) {
  const cookies = parseCookies(req.headers.cookie)
  const authHeader = String(req.headers.authorization || '')
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : ''
  const headerSession = String(req.headers['x-session-token'] || '').trim()
  const cookieSession = req.headers['x-session-cleared'] === '1'
    ? ''
    : String(cookies[SESSION_COOKIE] || '').trim()

  // MCP Token（gw_live_ 前缀）不是会话凭证，忽略
  const candidates = [bearer, headerSession, cookieSession].filter(
    (t) => t && !t.startsWith('gw_live_'),
  )
  const explicit = candidates.length > 0

  if (explicit) {
    const token = candidates[0]
    const row = db.get(
      'SELECT s.token_hash, s.user_id, s.expires_at, s.revoked_at, u.id, u.role, u.status, u.nickname, u.email, u.is_demo, u.mcp_user_key, u.social_links_json, u.created_at, u.updated_at FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?',
      sha256(token),
    )
    if (!row) throw errors.unauthorized('会话无效或已过期，请重新登录')
    if (row.revoked_at) throw errors.unauthorized('会话已被撤销，请重新登录')
    if (new Date(row.expires_at).getTime() <= Date.now()) throw errors.unauthorized('会话已过期，请重新登录')
    if (row.status !== 'active') throw errors.unauthorized('账号已被禁用')

    db.run('UPDATE user_sessions SET last_used_at = ? WHERE token_hash = ?', new Date().toISOString(), sha256(token))

    return {
      userId: row.user_id,
      role: row.role,
      isDemo: Boolean(row.is_demo),
      mode: 'session',
      user: row,
    }
  }

  // 未携带会话：按配置回退演示用户
  if (config.allowDemoFallback) {
    const row = db.get(
      'SELECT id, role, status, nickname, email, is_demo, mcp_user_key, social_links_json, created_at, updated_at FROM users WHERE id = ?',
      'u_9f2a8c',
    )
    if (row) {
      return {
        userId: row.id,
        role: row.role,
        isDemo: Boolean(row.is_demo),
        mode: 'demo',
        user: row,
      }
    }
  }

  throw errors.unauthorized('请先登录')
}

/**
 * Admin 鉴权：user.role === 'admin' 或请求头 X-Admin-Key 与配置恒定时间相等。
 */
export function assertAdmin(req, user, config) {
  if (user && user.role === 'admin') return
  const provided = req.headers['x-admin-key']
  if (provided && safeEqual(provided, config.adminKey)) return
  throw errors.forbidden('需要管理员权限', 'ADMIN_REQUIRED')
}

/**
 * MCP Bearer 校验：解析 Authorization: Bearer <token>，查 mcp_tokens（active），
 * 且 users.mcp_user_key === req.params.userKey 且 users.status === 'active'。
 */
export function resolveMcpAuth(req, db, userKey) {
  const authHeader = String(req.headers.authorization || '')
  const token = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : ''
  if (!token) {
    throw errors.unauthorized('缺少 MCP Bearer Token')
  }

  const row = db.get(
    `SELECT t.id AS token_id, t.user_id, u.mcp_user_key, u.status, u.role
       FROM mcp_tokens t JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ? AND t.status = 'active'`,
    sha256(token),
  )
  if (!row) throw errors.unauthorized('MCP Token 无效或已失效')
  if (row.status !== 'active') throw errors.unauthorized('账号已被禁用')
  if (String(row.mcp_user_key) !== String(userKey)) {
    throw errors.unauthorized('MCP Token 与 :userKey 不匹配')
  }

  db.run('UPDATE mcp_tokens SET last_used_at = ? WHERE id = ?', new Date().toISOString(), row.token_id)

  return { userId: row.user_id, role: row.role, mcpUserKey: row.mcp_user_key }
}

/* ---------------- 配置读取助手 ---------------- */

export function getAppConfig(db, key, fallback = null) {
  const row = db.get('SELECT value_json FROM app_configs WHERE key = ?', key)
  if (!row) return fallback
  try {
    return JSON.parse(row.value_json)
  } catch {
    return fallback
  }
}

export function setAppConfig(db, key, value) {
  db.run(
    `INSERT INTO app_configs (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    key,
    JSON.stringify(value),
    new Date().toISOString(),
  )
}

export function getPublicConfig(db) {
  return {
    extraBannedWords: getAppConfig(db, 'extra_banned_words', []) || [],
    featuredPersonaIds: getAppConfig(db, 'featured_persona_ids', []) || [],
    requireManualReview: getAppConfig(db, 'require_manual_review', true) !== false,
  }
}
