// Streamable HTTP（POST/GET/DELETE /mcp/:userKey）与 Mcp-Session-Id 会话管理
//
// - POST：单个 JSON-RPC 对象或批处理数组（最多 20 条）；全为 Notification 时返回 202 空体
// - GET ：text/event-stream 长连接，25s keepalive
// - DELETE：销毁会话
// - GET /sse/:userKey：兼容旧版客户端，下发 event: endpoint 提示后转入同一套处理器

import crypto from 'node:crypto'
import { errors, sendJson } from '../router.js'
import { resolveMcpAuth } from '../middleware/auth.js'
import { emit } from '../services/mcpEvents.js'
import { RULES, consume } from '../middleware/rateLimit.js'
import { dispatch, JSONRPC_ERRORS } from './jsonrpc.js'

const MAX_BATCH = 20
const KEEPALIVE_MS = 25 * 1000
const SESSION_TTL_MS = 1000 * 60 * 60 * 24

function parseCookies(header) {
  const out = {}
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=')
    if (idx < 0) continue
    const key = part.slice(0, idx).trim()
    const rawVal = part.slice(idx + 1).trim()
    try {
      out[key] = decodeURIComponent(rawVal)
    } catch {
      out[key] = rawVal
    }
  }
  return out
}

/** 刷新 mcp_connections（连接状态检测表） */
function touchConnection(db, userId, patch = {}) {
  const now = new Date().toISOString()
  const existing = db.get('SELECT * FROM mcp_connections WHERE user_id = ?', userId)
  if (!existing) {
    db.run(
      `INSERT INTO mcp_connections (user_id, connected, last_client_name, last_transport, last_session_id, last_persona_id, last_seen_at, updated_at)
       VALUES (?, 1, ?, ?, ?, ?, ?, ?)`,
      userId,
      patch.lastClientName ?? '',
      patch.lastTransport ?? 'streamable_http',
      patch.lastSessionId ?? '',
      patch.lastPersonaId ?? '',
      now,
      now,
    )
    return
  }
  db.run(
    `UPDATE mcp_connections SET connected = 1,
       last_client_name = COALESCE(NULLIF(?, ''), last_client_name),
       last_transport = COALESCE(NULLIF(?, ''), last_transport),
       last_session_id = COALESCE(NULLIF(?, ''), last_session_id),
       last_persona_id = COALESCE(NULLIF(?, ''), last_persona_id),
       last_seen_at = ?, updated_at = ?
     WHERE user_id = ?`,
    patch.lastClientName ?? '',
    patch.lastTransport ?? '',
    patch.lastSessionId ?? '',
    patch.lastPersonaId ?? '',
    now,
    now,
    userId,
  )
}

/** 校验 Mcp-Session-Id 归属与有效期 */
function validateSession(db, sessionId, userId) {
  if (!sessionId) return null
  const row = db.get('SELECT * FROM mcp_sessions WHERE session_id = ?', sessionId)
  if (!row) return { invalid: true, reason: '会话不存在' }
  if (row.user_id !== userId) return { invalid: true, reason: '会话不属于当前用户' }
  if (new Date(row.expires_at).getTime() <= Date.now()) return { invalid: true, reason: '会话已过期' }
  return { invalid: false, session: row }
}

function createSession(db, userId, { clientName, clientVersion, protocolVersion }) {
  const sessionId = crypto.randomUUID()
  const now = new Date()
  db.run(
    `INSERT INTO mcp_sessions (session_id, user_id, client_name, client_version, protocol_version, initialized, expires_at, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    sessionId,
    userId,
    clientName || '',
    clientVersion || '',
    protocolVersion || '2025-03-26',
    new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
    now.toISOString(),
    now.toISOString(),
  )
  return sessionId
}

export function registerMcpTransport(router, deps) {
  const { db: getDb } = deps

  async function handlePost(req, res, ctx, userKey, options = {}) {
    const db = getDb()
    const auth = resolveMcpAuth(req, db, userKey)

    // 限流：同 Token 120 次/分钟
    const tokenKey = String(req.headers.authorization || '').slice(7).trim()
    const limit = consume(`mcp:${tokenKey}`, RULES.mcpToken.capacity, RULES.mcpToken.refillMs)
    if (!limit.allowed) {
      const body = { jsonrpc: '2.0', id: null, error: { code: JSONRPC_ERRORS.RATE_LIMITED, message: 'MCP 请求过于频繁，请稍后再试' } }
      sendJson(res, 429, body, { 'Retry-After': '60' })
      return
    }

    let raw
    try {
      raw = await ctx.readRawBody(4 * 1024 * 1024)
    } catch {
      sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: JSONRPC_ERRORS.PARSE_ERROR, message: '请求体读取失败' } })
      return
    }

    let payload
    try {
      payload = JSON.parse(raw.toString('utf8') || 'null')
    } catch {
      sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: JSONRPC_ERRORS.PARSE_ERROR, message: '请求体不是合法 JSON' } })
      return
    }

    const isBatch = Array.isArray(payload)
    if (isBatch && payload.length > MAX_BATCH) {
      sendJson(res, 400, {
        jsonrpc: '2.0', id: null,
        error: { code: JSONRPC_ERRORS.INVALID_REQUEST, message: `批处理最多 ${MAX_BATCH} 条` },
      })
      return
    }
    const messages = isBatch ? payload : [payload]

    // Mcp-Session-Id 校验（initialize 之外；兼容旧版 SSE 客户端 ?sessionId= 参数）
    const sessionId = String(req.headers['mcp-session-id'] || ctx.query?.sessionId || '')
    let session = null
    if (sessionId) {
      const check = validateSession(db, sessionId, auth.userId)
      if (check.invalid) {
        sendJson(res, 404, {
          jsonrpc: '2.0', id: null,
          error: { code: JSONRPC_ERRORS.INVALID_REQUEST, message: `Mcp-Session-Id 无效：${check.reason}，请重新 initialize` },
        })
        return
      }
      session = check.session
      db.run('UPDATE mcp_sessions SET last_seen_at = ? WHERE session_id = ?', new Date().toISOString(), sessionId)
    }

    const wantsSse = String(req.headers.accept || '').includes('text/event-stream')
      && !String(req.headers.accept || '').includes('application/json')

    // 响应头容器：initialize 时回填 Mcp-Session-Id
    const responseHeaders = {}
    let createdSessionId = ''

    const ctxBase = {
      db,
      auth,
      clientName: session?.client_name || '',
      sessionId: sessionId || '',
      onInitialize: async (info) => {
        const newSessionId = createSession(db, auth.userId, info)
        ctxBase.sessionId = newSessionId
        ctxBase.clientName = info.clientName
        createdSessionId = newSessionId
        responseHeaders['Mcp-Session-Id'] = newSessionId
        touchConnection(db, auth.userId, {
          lastClientName: info.clientName,
          lastTransport: options.transport || 'streamable_http',
          lastSessionId: newSessionId,
        })
        emit(auth.userId, 'mcp_status', {
          connected: true,
          lastClientName: info.clientName,
          lastTransport: options.transport || 'streamable_http',
          sessionId: newSessionId,
        })
      },
      onInitialized: async () => {
        if (ctxBase.sessionId) {
          db.run('UPDATE mcp_sessions SET initialized = 1, last_seen_at = ? WHERE session_id = ?', new Date().toISOString(), ctxBase.sessionId)
        }
      },
    }

    // 任何合法调用都刷新连接状态
    touchConnection(db, auth.userId, {
      lastTransport: options.transport || 'streamable_http',
      lastSessionId: ctxBase.sessionId || sessionId,
    })
    emit(auth.userId, 'mcp_status', {
      connected: true,
      lastClientName: ctxBase.clientName,
      lastTransport: options.transport || 'streamable_http',
    })

    const responses = []
    for (const message of messages) {
      const result = await dispatch(message, ctxBase)
      if (result) responses.push(result)
    }

    // 全部为 Notification → 202 空体
    if (responses.length === 0) {
      res.writeHead(202, {
        ...(createdSessionId ? { 'Mcp-Session-Id': createdSessionId } : {}),
        'Content-Length': 0,
      })
      res.end()
      return
    }

    const body = isBatch ? responses : responses[0]
    if (wantsSse) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        ...(createdSessionId ? { 'Mcp-Session-Id': createdSessionId } : {}),
      })
      res.write(`event: message\ndata: ${JSON.stringify(body)}\n\n`)
      res.end()
      return
    }
    sendJson(res, 200, body, createdSessionId ? { 'Mcp-Session-Id': createdSessionId } : {})
  }

  /* ---------- POST /mcp/:userKey ---------- */

  router.post('/mcp/:userKey', async (ctx) => {
    await handlePost(ctx.req, ctx.res, ctx, ctx.params.userKey)
    return undefined
  })

  /* ---------- GET /mcp/:userKey ---------- */

  router.get('/mcp/:userKey', async (ctx) => {
    const db = getDb()
    const auth = resolveMcpAuth(ctx.req, db, ctx.params.userKey)

    const sessionId = String(ctx.req.headers['mcp-session-id'] || ctx.query?.sessionId || '')
    if (sessionId) {
      const check = validateSession(db, sessionId, auth.userId)
      if (check.invalid) throw errors.notFound(`Mcp-Session-Id 无效：${check.reason}`)
    }

    touchConnection(db, auth.userId, { lastTransport: 'streamable_http', lastSessionId: sessionId })

    ctx.res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    ctx.res.write(': connected\n\n')

    const keepalive = setInterval(() => {
      try {
        ctx.res.write(': keepalive\n\n')
      } catch {
        // ignore
      }
    }, KEEPALIVE_MS)

    const cleanup = () => {
      clearInterval(keepalive)
    }
    ctx.req.on('close', cleanup)
    ctx.req.on('error', cleanup)
    ctx.res.on('close', cleanup)

    return undefined
  })

  /* ---------- DELETE /mcp/:userKey ---------- */

  router.delete('/mcp/:userKey', async (ctx) => {
    const db = getDb()
    const auth = resolveMcpAuth(ctx.req, db, ctx.params.userKey)

    const sessionId = String(ctx.req.headers['mcp-session-id'] || ctx.query?.sessionId || '')
    if (!sessionId) throw errors.validation('缺少 Mcp-Session-Id')
    const check = validateSession(db, sessionId, auth.userId)
    if (check.invalid) throw errors.notFound(`Mcp-Session-Id 无效：${check.reason}`)

    db.run('DELETE FROM mcp_sessions WHERE session_id = ?', sessionId)
    return {}
  })

  /* ---------- GET /sse/:userKey（兼容旧版客户端） ---------- */

  router.get('/sse/:userKey', async (ctx) => {
    const db = getDb()
    const auth = resolveMcpAuth(ctx.req, db, ctx.params.userKey)

    ctx.res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })

    // 下发 endpoint 事件，客户端据此改为 POST 到 Streamable HTTP 端点
    const sessionId = crypto.randomUUID()
    const now = new Date()
    db.run(
      `INSERT INTO mcp_sessions (session_id, user_id, client_name, client_version, protocol_version, initialized, expires_at, created_at, last_seen_at)
       VALUES (?, ?, '', '', '2025-03-26', 0, ?, ?, ?)`,
      sessionId,
      auth.userId,
      new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
      now.toISOString(),
      now.toISOString(),
    )
    touchConnection(db, auth.userId, { lastTransport: 'sse', lastSessionId: sessionId })

    ctx.res.write(`event: endpoint\ndata: /mcp/${ctx.params.userKey}?sessionId=${sessionId}\n\n`)

    const keepalive = setInterval(() => {
      try {
        ctx.res.write(': keepalive\n\n')
      } catch {
        // ignore
      }
    }, KEEPALIVE_MS)

    const cleanup = () => clearInterval(keepalive)
    ctx.req.on('close', cleanup)
    ctx.req.on('error', cleanup)
    ctx.res.on('close', cleanup)

    return undefined
  })
}
