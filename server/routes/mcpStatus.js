// GET /api/mcp/status 与 SSE GET /api/mcp/events
//
// SSE 事件流：mcp_status / bond_updated / achievement_unlocked / memory_saved
// 每 25s 发送 ': heartbeat\n\n'；连接断开或异常时前端自动退化为 10s 轮询 /api/mcp/status

import { subscribe } from '../services/mcpEvents.js'
import { mcpEndpoints, resolveBaseUrl } from './auth.js'

const HEARTBEAT_MS = 25 * 1000

export function registerMcpStatusRoutes(router) {
  router.get('/api/mcp/status', async (ctx) => {
    const user = ctx.resolveUser()
    const connection = ctx.db.get('SELECT * FROM mcp_connections WHERE user_id = ?', user.userId)
    const baseUrl = resolveBaseUrl(ctx.req, ctx.config)
    const endpoints = mcpEndpoints(baseUrl, user.mcpUserKey || user.userId)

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
    const user = ctx.resolveUser()

    ctx.res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    ctx.res.write(': connected\n\n')

    const unsubscribe = subscribe(user.userId, (event) => {
      try {
        ctx.res.write(`event: ${event.type}\ndata: ${JSON.stringify(event.payload)}\n\n`)
      } catch {
        // 连接已断开，交由 close 事件清理
      }
    })

    const heartbeat = setInterval(() => {
      try {
        ctx.res.write(': heartbeat\n\n')
      } catch {
        // ignore
      }
    }, HEARTBEAT_MS)

    const cleanup = () => {
      clearInterval(heartbeat)
      unsubscribe()
    }
    ctx.req.on('close', cleanup)
    ctx.req.on('error', cleanup)
    ctx.res.on('close', cleanup)

    // 保持连接：返回 undefined 表示响应已由处理器自行完成
    return undefined
  })
}
