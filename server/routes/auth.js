// 注册、登录、验证码、登出、找回密码、个人档案与社媒署名、MCP Token 轮换
//
// 响应信封：{ ok:true, ...顶层字段, data:{ 同名字段 } }
// （同时满足规格 §3.1.1 的 data 包装与 §3.2 各表列举的扁平字段，便于前端两种取值方式都能工作）

import crypto from 'node:crypto'
import { errors, sendOk } from '../router.js'
import {
  clearSessionCookieHeader,
  createMcpToken,
  createSessionToken,
  getAppConfig,
  getPublicConfig,
  hashPassword,
  maskToken,
  randomId,
  sha256,
  sessionCookieHeader,
  verifyPassword,
} from '../middleware/auth.js'
import { sendCode } from '../services/mailer.js'
import { checkSocialLinks } from '../services/moderation.js'
import { RULES, clientIp, consume } from '../middleware/rateLimit.js'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const EMAIL_CODE_TTL_MS = 5 * 60 * 1000
const EMAIL_CODE_COOLDOWN_MS = 60 * 1000

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase()
}

function publicUser(user) {
  if (!user) return null
  let socialLinks = {}
  try {
    socialLinks = JSON.parse(user.social_links_json || '{}')
  } catch {
    socialLinks = {}
  }
  return {
    id: user.id ?? user.user_id,
    email: user.email || null,
    nickname: user.nickname || '旅人',
    role: user.role,
    isDemo: Boolean(user.is_demo),
    mcpUserKey: user.mcp_user_key,
    socialLinks,
    status: user.status,
    createdAt: user.created_at,
  }
}

/** 从请求推导同源基地址（开发期走 Vite 代理时 host 需透传） */
export function resolveBaseUrl(req, config) {
  if (config.publicBaseUrl) return config.publicBaseUrl.replace(/\/$/, '')
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim()
  const proto = forwardedProto || 'http'
  const host = String(req.headers.host || `127.0.0.1:${config.port}`)
  return `${proto}://${host}`
}

export function mcpEndpoints(baseUrl, userKey) {
  return {
    endpoint: `${baseUrl}/sse/${userKey}`,
    sseEndpoint: `${baseUrl}/sse/${userKey}`,
    httpEndpoint: `${baseUrl}/mcp/${userKey}`,
  }
}

/** 取该用户当前 active 的 MCP Token 行 */
export function getActiveMcpToken(db, userId) {
  return db.get(
    `SELECT * FROM mcp_tokens WHERE user_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1`,
    userId,
  )
}

function issueSession(db, req, userId, config) {
  const token = createSessionToken()
  const now = new Date()
  const expiresAt = new Date(now.getTime() + config.sessionTtlMs)
  db.run(
    `INSERT INTO user_sessions (token_hash, user_id, user_agent, expires_at, revoked_at, created_at, last_used_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?)`,
    sha256(token),
    userId,
    String(req.headers['user-agent'] || ''),
    expiresAt.toISOString(),
    now.toISOString(),
    now.toISOString(),
  )
  return { token, expiresAt }
}

function writeSessionCookie(res, token, config) {
  res.setHeader('Set-Cookie', sessionCookieHeader(token, config.sessionTtlMs / 1000))
}

export function registerAuthRoutes(router) {
  /* ---------- A. 健康检查与冷启动引导 ---------- */

  router.get('/api/health', async (ctx) => {
    let sqlite = 'ok'
    try {
      ctx.db.get('SELECT 1 AS ok')
    } catch {
      sqlite = 'error'
    }
    if (sqlite !== 'ok') {
      ctx.res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' })
      ctx.res.end(JSON.stringify({ ok: false, error: { code: 'SERVICE_UNAVAILABLE', message: '数据库不可用' } }))
      return undefined
    }
    return {
      status: 'up',
      nodeVersion: process.version,
      sqlite,
      serverTime: new Date().toISOString(),
    }
  })

  router.get('/api/bootstrap', async (ctx) => {
    const user = ctx.resolveUser()
    const token = getActiveMcpToken(ctx.db, user.userId)
    const connection = ctx.db.get('SELECT * FROM mcp_connections WHERE user_id = ?', user.userId)
    const baseUrl = resolveBaseUrl(ctx.req, ctx.config)
    const endpoints = mcpEndpoints(baseUrl, user.mcpUserKey || user.userId)
    const pub = getPublicConfig(ctx.db)

    return {
      user: publicUser(user.user),
      mcpStatus: {
        ...endpoints,
        connected: Boolean(connection?.connected),
        lastClientName: connection?.last_client_name || '',
        lastTransport: connection?.last_transport || '',
        lastPersonaId: connection?.last_persona_id || '',
        lastSeenAt: connection?.last_seen_at || null,
        tokenMasked: token?.token_masked || '',
      },
      config: {
        publicMode: ctx.config.allowDemoFallback,
        requireManualReview: pub.requireManualReview,
      },
    }
  })

  /* ---------- B. 账号与凭证 ---------- */

  router.post('/api/auth/email-code', async (ctx) => {
    const ip = clientIp(ctx.req)
    const ipLimit = consume(`email-code:ip:${ip}`, RULES.emailCodeIp.capacity, RULES.emailCodeIp.refillMs)
    if (!ipLimit.allowed) throw errors.rateLimited('同一 IP 发送验证码过于频繁，请 10 分钟后再试')

    const email = normalizeEmail(ctx.body.email)
    const purpose = String(ctx.body.purpose || '')
    if (!EMAIL_RE.test(email)) throw errors.validation('邮箱格式不正确')
    if (!['register', 'login', 'reset_password'].includes(purpose)) {
      throw errors.validation('purpose 必须是 register / login / reset_password')
    }

    const emailLimit = consume(`email-code:mail:${purpose}:${email}`, RULES.emailCodeEmail.capacity, RULES.emailCodeEmail.refillMs)
    if (!emailLimit.allowed) throw errors.rateLimited('该邮箱 60 秒内已发送过验证码，请稍后再试')

    const existing = ctx.db.get('SELECT id FROM users WHERE email = ?', email)
    if (purpose === 'register' && existing) throw errors.conflict('该邮箱已注册，请直接登录')
    if (purpose !== 'register' && !existing) throw errors.notFound('该邮箱尚未注册')

    // 冷却期复查（同邮箱同用途 60 秒一次）
    const recent = ctx.db.get(
      `SELECT created_at FROM email_verifications WHERE email = ? AND purpose = ?
        ORDER BY created_at DESC LIMIT 1`,
      email,
      purpose,
    )
    if (recent && Date.now() - new Date(recent.created_at).getTime() < EMAIL_CODE_COOLDOWN_MS) {
      throw errors.rateLimited('验证码发送过于频繁，请 60 秒后再试')
    }

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0')
    const now = new Date()
    ctx.db.run(
      `INSERT INTO email_verifications (id, email, purpose, code_hash, attempts, expires_at, consumed_at, created_at)
       VALUES (?, ?, ?, ?, 0, ?, NULL, ?)`,
      randomId('ev_'),
      email,
      purpose,
      sha256(`${email}:${purpose}:${code}`),
      new Date(now.getTime() + EMAIL_CODE_TTL_MS).toISOString(),
      now.toISOString(),
    )

    const result = await sendCode({ email, code, purpose }, ctx.config)

    const payload = {
      cooldownSeconds: 60,
      expiresInSeconds: Math.floor(EMAIL_CODE_TTL_MS / 1000),
    }
    if (result.devCode) payload.devCode = result.devCode
    return payload
  })

  router.post('/api/auth/register', async (ctx) => {
    const email = normalizeEmail(ctx.body.email)
    const code = String(ctx.body.code || '').trim()
    const password = String(ctx.body.password || '')
    const nickname = String(ctx.body.nickname || '').trim()

    if (!EMAIL_RE.test(email)) throw errors.validation('邮箱格式不正确')
    if (!code) throw errors.validation('验证码不能为空')
    if (password.length < 8) throw errors.validation('密码长度至少 8 位')
    if (password.length > 72) throw errors.validation('密码长度不能超过 72 位')
    if (nickname && nickname.length > 24) throw errors.validation('昵称不能超过 24 字')
    if (ctx.db.get('SELECT id FROM users WHERE email = ?', email)) throw errors.conflict('该邮箱已注册')

    const verification = ctx.db.get(
      `SELECT * FROM email_verifications WHERE email = ? AND purpose = 'register' AND consumed_at IS NULL
        ORDER BY created_at DESC LIMIT 1`,
      email,
    )
    if (!verification) throw errors.validation('请先获取邮箱验证码')
    if (verification.expires_at && new Date(verification.expires_at).getTime() <= Date.now()) {
      throw errors.validation('验证码已过期，请重新获取')
    }
    if (Number(verification.attempts) >= 5) {
      throw errors.rateLimited('验证码错误次数过多，请重新获取验证码')
    }
    if (sha256(`${email}:register:${code}`) !== verification.code_hash) {
      ctx.db.run('UPDATE email_verifications SET attempts = attempts + 1 WHERE id = ?', verification.id)
      throw errors.unauthorized('验证码不正确')
    }

    const userId = `u_${crypto.randomBytes(4).toString('hex')}`
    const token = createMcpToken(userId)
    const now = new Date().toISOString()

    const result = ctx.db.tx(() => {
      ctx.db.run(
        `INSERT INTO users (id, email, password_hash, nickname, role, is_demo, mcp_user_key, social_links_json, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'user', 0, ?, '{"xiaohongshu":"","douyin":"","weibo":""}', 'active', ?, ?)`,
        userId,
        email,
        hashPassword(password),
        nickname || '旅人',
        userId,
        now,
        now,
      )
      ctx.db.run(
        `INSERT INTO mcp_tokens (id, user_id, token_hash, token_prefix, token_last4, token_masked, demo_plaintext, status, created_at, revoked_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, 'active', ?, NULL, NULL)`,
        randomId('mt_'),
        userId,
        sha256(token),
        token.slice(0, 12),
        token.slice(-4),
        maskToken(token),
        now,
      )
      ctx.db.run(
        `INSERT INTO mcp_connections (user_id, connected, last_client_name, last_transport, last_session_id, last_persona_id, last_seen_at, updated_at)
         VALUES (?, 0, '', '', '', '', NULL, ?)`,
        userId,
        now,
      )
      ctx.db.run(
        `INSERT INTO user_time_settings (user_id, immersive, real_base_ms, fake_base_ms, updated_at) VALUES (?, 1, NULL, NULL, ?)`,
        userId,
        now,
      )
      ctx.db.run('UPDATE email_verifications SET consumed_at = ? WHERE id = ?', now, verification.id)
      return token
    })

    const session = issueSession(ctx.db, ctx.req, userId, ctx.config)
    writeSessionCookie(ctx.res, session.token, ctx.config)

    const user = ctx.db.get('SELECT * FROM users WHERE id = ?', userId)
    const baseUrl = resolveBaseUrl(ctx.req, ctx.config)
    const endpoints = mcpEndpoints(baseUrl, userId)

    return {
      _status: 201,
      user: publicUser(user),
      sessionToken: session.token,
      mcp: {
        ...endpoints,
        tokenOnce: result,
        tokenMasked: maskToken(result),
      },
    }
  })

  router.post('/api/auth/login', async (ctx) => {
    const ipLimit = consume(`login:ip:${clientIp(ctx.req)}`, RULES.loginIp.capacity, RULES.loginIp.refillMs)
    if (!ipLimit.allowed) throw errors.rateLimited('登录尝试过于频繁，请 10 分钟后再试')

    const email = normalizeEmail(ctx.body.email)
    const password = ctx.body.password !== undefined ? String(ctx.body.password) : null
    const code = ctx.body.code !== undefined ? String(ctx.body.code).trim() : null
    if (!EMAIL_RE.test(email)) throw errors.validation('邮箱格式不正确')
    if (!password && !code) throw errors.validation('请提供密码或邮箱验证码')

    const user = ctx.db.get('SELECT * FROM users WHERE email = ?', email)
    if (!user) throw errors.unauthorized('邮箱或凭证不正确')
    if (user.status !== 'active') throw errors.unauthorized('账号已被禁用')

    if (password !== null) {
      if (!verifyPassword(password, user.password_hash)) throw errors.unauthorized('邮箱或密码不正确')
    } else {
      const verification = ctx.db.get(
        `SELECT * FROM email_verifications WHERE email = ? AND purpose = 'login' AND consumed_at IS NULL
          ORDER BY created_at DESC LIMIT 1`,
        email,
      )
      if (!verification) throw errors.unauthorized('验证码不正确')
      if (verification.expires_at && new Date(verification.expires_at).getTime() <= Date.now()) {
        throw errors.unauthorized('验证码已过期')
      }
      if (Number(verification.attempts) >= 5) {
        throw errors.rateLimited('验证码错误次数过多，请重新获取验证码')
      }
      if (sha256(`${email}:login:${code}`) !== verification.code_hash) {
        ctx.db.run('UPDATE email_verifications SET attempts = attempts + 1 WHERE id = ?', verification.id)
        throw errors.unauthorized('验证码不正确')
      }
      ctx.db.run('UPDATE email_verifications SET consumed_at = ? WHERE id = ?', new Date().toISOString(), verification.id)
    }

    const session = issueSession(ctx.db, ctx.req, user.id, ctx.config)
    writeSessionCookie(ctx.res, session.token, ctx.config)
    return { user: publicUser(user), sessionToken: session.token }
  })

  router.post('/api/auth/reset-password', async (ctx) => {
    const ipLimit = consume(`reset:ip:${clientIp(ctx.req)}`, RULES.loginIp.capacity, RULES.loginIp.refillMs)
    if (!ipLimit.allowed) throw errors.rateLimited('重置尝试过于频繁，请 10 分钟后再试')

    const email = normalizeEmail(ctx.body.email)
    const code = String(ctx.body.code || '').trim()
    const newPassword = String(ctx.body.newPassword || '')
    if (!EMAIL_RE.test(email)) throw errors.validation('邮箱格式不正确')
    if (!code) throw errors.validation('验证码不能为空')
    if (newPassword.length < 8) throw errors.validation('密码长度至少 8 位')
    if (newPassword.length > 72) throw errors.validation('密码长度不能超过 72 位')

    const user = ctx.db.get('SELECT * FROM users WHERE email = ?', email)
    if (!user) throw errors.unauthorized('邮箱或验证码不正确')

    const verification = ctx.db.get(
      `SELECT * FROM email_verifications WHERE email = ? AND purpose = 'reset_password' AND consumed_at IS NULL
        ORDER BY created_at DESC LIMIT 1`,
      email,
    )
    if (!verification) throw errors.unauthorized('验证码不正确')
    if (verification.expires_at && new Date(verification.expires_at).getTime() <= Date.now()) {
      throw errors.unauthorized('验证码已过期')
    }
    if (Number(verification.attempts) >= 5) {
      throw errors.rateLimited('验证码错误次数过多，请重新获取验证码')
    }
    if (sha256(`${email}:reset_password:${code}`) !== verification.code_hash) {
      ctx.db.run('UPDATE email_verifications SET attempts = attempts + 1 WHERE id = ?', verification.id)
      throw errors.unauthorized('验证码不正确')
    }

    ctx.db.tx(() => {
      ctx.db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', hashPassword(newPassword), new Date().toISOString(), user.id)
      ctx.db.run('UPDATE email_verifications SET consumed_at = ? WHERE id = ?', new Date().toISOString(), verification.id)
      // 撤销全部既有会话，强制重新登录
      ctx.db.run('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', new Date().toISOString(), user.id)
    })

    return {}
  })

  router.post('/api/auth/logout', async (ctx) => {
    const cookies = String(ctx.req.headers.cookie || '')
    const authHeader = String(ctx.req.headers.authorization || '')
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : ''
    const headerSession = String(ctx.req.headers['x-session-token'] || '').trim()
    const rawCookieEntry = cookies.split(';').map((p) => p.trim()).find((p) => p.startsWith('gw_session='))
    let cookieSession = ''
    if (rawCookieEntry) {
      try {
        cookieSession = decodeURIComponent(rawCookieEntry.slice('gw_session='.length))
      } catch {
        cookieSession = ''
      }
    }
    const token = [bearer, headerSession, cookieSession].find((t) => t && !t.startsWith('gw_live_'))

    if (token) {
      ctx.db.run('UPDATE user_sessions SET revoked_at = ? WHERE token_hash = ?', new Date().toISOString(), sha256(token))
    }
    ctx.res.setHeader('Set-Cookie', clearSessionCookieHeader())
    return {}
  })

  router.get('/api/me', async (ctx) => {
    const user = ctx.resolveUser()
    return { user: publicUser(user.user) }
  })

  router.patch('/api/me/profile', async (ctx) => {
    const user = ctx.resolveUser()
    const nickname = ctx.body.nickname !== undefined ? String(ctx.body.nickname).trim() : null
    const socialLinks = ctx.body.socialLinks

    if (nickname !== null) {
      if (nickname.length < 1 || nickname.length > 24) throw errors.validation('昵称长度需在 1~24 字之间')
    }
    if (socialLinks !== undefined) {
      if (!socialLinks || typeof socialLinks !== 'object' || Array.isArray(socialLinks)) {
        throw errors.validation('socialLinks 必须是对象')
      }
      const allowed = ['xiaohongshu', 'douyin', 'weibo']
      for (const key of Object.keys(socialLinks)) {
        if (!allowed.includes(key)) throw errors.validation(`socialLinks 不支持字段：${key}`)
      }
      const check = checkSocialLinks(socialLinks)
      if (!check.passed) {
        throw new (await import('../router.js')).HttpError(422, 'SOCIAL_LINK_REJECTED', '社媒署名含外链或主动导流内容', check.reasons)
      }
    }

    const now = new Date().toISOString()
    const current = ctx.db.get('SELECT * FROM users WHERE id = ?', user.userId)
    let links = {}
    try {
      links = JSON.parse(current.social_links_json || '{}')
    } catch {
      links = {}
    }
    if (socialLinks !== undefined) {
      for (const key of ['xiaohongshu', 'douyin', 'weibo']) {
        if (socialLinks[key] !== undefined) links[key] = String(socialLinks[key]).trim()
      }
    }
    const nextNickname = nickname === null ? current.nickname : nickname

    ctx.db.run(
      'UPDATE users SET nickname = ?, social_links_json = ?, updated_at = ? WHERE id = ?',
      nextNickname,
      JSON.stringify(links),
      now,
      user.userId,
    )

    const updated = ctx.db.get('SELECT * FROM users WHERE id = ?', user.userId)
    return { user: publicUser(updated) }
  })

  router.get('/api/me/mcp', async (ctx) => {
    const user = ctx.resolveUser()
    const token = getActiveMcpToken(ctx.db, user.userId)
    const connection = ctx.db.get('SELECT * FROM mcp_connections WHERE user_id = ?', user.userId)
    const baseUrl = resolveBaseUrl(ctx.req, ctx.config)
    const userKey = user.mcpUserKey || user.userId
    const endpoints = mcpEndpoints(baseUrl, userKey)

    // 仅演示用户在未轮换前可回显明文（兼容 AgentAccessCard.jsx 开箱一键复制）
    const tokenFullPreview = token?.demo_plaintext && user.isDemo ? token.demo_plaintext : null

    return {
      userKey,
      ...endpoints,
      tokenMasked: token?.token_masked || '',
      tokenFullPreview,
      connection: {
        connected: Boolean(connection?.connected),
        lastClientName: connection?.last_client_name || '',
        lastTransport: connection?.last_transport || '',
        lastPersonaId: connection?.last_persona_id || '',
        lastSeenAt: connection?.last_seen_at || null,
      },
    }
  })

  router.post('/api/me/mcp/rotate', async (ctx) => {
    const user = ctx.resolveUser()
    const raw = createMcpToken(user.mcpUserKey || user.userId)
    const now = new Date().toISOString()

    ctx.db.tx(() => {
      ctx.db.run(
        `UPDATE mcp_tokens SET status = 'revoked', revoked_at = ? WHERE user_id = ? AND status = 'active'`,
        now,
        user.userId,
      )
      ctx.db.run(
        `INSERT INTO mcp_tokens (id, user_id, token_hash, token_prefix, token_last4, token_masked, demo_plaintext, status, created_at, revoked_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, 'active', ?, NULL, NULL)`,
        randomId('mt_'),
        user.userId,
        sha256(raw),
        raw.slice(0, 12),
        raw.slice(-4),
        maskToken(raw),
        now,
      )
      // 使依赖旧 Token 的现有 MCP 会话失效
      ctx.db.run('DELETE FROM mcp_sessions WHERE user_id = ?', user.userId)
    })

    const baseUrl = resolveBaseUrl(ctx.req, ctx.config)
    const endpoints = mcpEndpoints(baseUrl, user.mcpUserKey || user.userId)

    return {
      tokenPlaintext: raw,
      tokenMasked: maskToken(raw),
      httpEndpoint: endpoints.httpEndpoint,
    }
  })
}

/** 供其它路由复用：读取 app_configs 中的运营配置 */
export function readConfig(db, key, fallback) {
  return getAppConfig(db, key, fallback)
}
