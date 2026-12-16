// GET /api/mcp/status 与 SSE GET /api/mcp/events
//
// SSE 事件流：mcp_status / bond_updated / achievement_unlocked / memory_saved
// 每 25s 发送 ': heartbeat\n\n'；连接断开或异常时前端自动退化为 10s 轮询 /api/mcp/status

import { randomId } from '../middleware/auth.js'
import { errors } from '../router.js'
import { subscribe } from '../services/mcpEvents.js'
import { mcpEndpoints, resolveBaseUrl } from './auth.js'

const TICKET_TTL_MS = 30_000
const HEARTBEAT_MS = 25 * 1000

export function registerMcpStatusRoutes(router) {
  const tickets = new Map()

  router.post('/api/mcp/events-ticket', async (ctx) => {
    const user = ctx.resolveUser()
    const ticket = randomId('mcp_evt_')
    const expiry = setTimeout(() => tickets.delete(ticket), TICKET_TTL_MS)
    expiry.unref()
    tickets.set(ticket, {
      userId: user.userId,
      sessionHash: user.user.token_hash,
      expiresAt: Date.now() + TICKET_TTL_MS,
      expiry,
    })
    ctx.res.setHeader('Cache-Control', 'no-store')
    return { ticket }
  })

  router.get('/api/mcp/status', async (ctx) => {
    const user = ctx.resolveUser()
    const connection = ctx.db.get('SELECT * FROM mcp_connections WHERE user_id = ?', user.userId)
    const baseUrl = resolveBaseUrl(ctx.req, ctx.config)
    const endpoints = mcpEndpoints(baseUrl, user.user.mcp_user_key || user.userId)

    return {
      connected: Boolean(connection?.connected),
      lastClientName: connection?.last_client_name || '',
      lastTransport: connection?.last_transport || '',
      lastPersonaId: connection?.last_persona_id || '',
      lastSeenAt: connection?.last_seen_at || null,
      ...endpoints,
    }
  })

  router.get('/api/mcp/events', async (ctx) => {
    const ticket = tickets.get(ctx.query.ticket)
    if (!ticket) throw errors.unauthorized('MCP 事件票据无效或已过期')
    tickets.delete(ctx.query.ticket)
    clearTimeout(ticket.expiry)

    const isActive = () => {
      if (!ticket.sessionHash) return ctx.config.allowDemoFallback
      const session = ctx.db.get(
        `SELECT s.expires_at FROM user_sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = ? AND s.user_id = ? AND s.revoked_at IS NULL AND u.status = 'active'`,
        ticket.sessionHash, ticket.userId,
      )
      return Boolean(session && new Date(session.expires_at).getTime() > Date.now())
    }
    if (ticket.expiresAt <= Date.now() || !isActive()) {
      throw errors.unauthorized('MCP 事件票据无效或已过期')
    }

    ctx.res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    ctx.res.write(': connected\n\n')

    const unsubscribe = subscribe(ticket.userId, (event) => {
      try {
        if (!isActive()) return ctx.res.end()
        ctx.res.write(`event: ${event.type}\ndata: ${JSON.stringify(event.payload)}\n\n`)
      } catch {
        // 连接已断开，交由 close 事件清理
      }
    })

    const heartbeat = setInterval(() => {
      try {
        if (!isActive()) return ctx.res.end()
        ctx.res.write(': heartbeat\n\n')
      } catch {
        // ignore
      }
    }, HEARTBEAT_MS)

    const cleanup = () => {
      clearInterval(heartbeat)
      unsubscribe()
    }
    ctx.req.on('error', cleanup)
    ctx.res.on('close', cleanup)

    // 保持连接：返回 undefined 表示响应已由处理器自行完成
    return undefined
  })
}
