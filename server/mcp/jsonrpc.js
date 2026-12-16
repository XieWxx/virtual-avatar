// JSON-RPC 2.0 分发（initialize / ping / tools/* / resources/*）
//
// 协议版本遵循 MCP Streamable HTTP 2025-03-26。

import { MCP_TOOLS, callTool } from './tools.js'
import { RESOURCE_TEMPLATES, listCharacterResources, renderCharacterResource } from './resources.js'

export const PROTOCOL_VERSION = '2025-03-26'
export const SERVER_INFO = { name: 'guanwo-mcp-server', version: '1.0.0' }

export const JSONRPC_ERRORS = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  RESOURCE_NOT_FOUND: -32002,
  RATE_LIMITED: -32029,
}

export function makeResult(id, result) {
  return { jsonrpc: '2.0', id, result }
}

export function makeError(id, code, message, data) {
  const error = { code, message }
  if (data !== undefined) error.data = data
  return { jsonrpc: '2.0', id: id ?? null, error }
}

/** 判断一个请求是否为 Notification（无 id 字段） */
export function isNotification(message) {
  return !Object.prototype.hasOwnProperty.call(message, 'id') || message.id === undefined
}

/**
 * 分发单条 JSON-RPC 请求。
 * @param {object} message 请求体
 * @param {object} ctx { db, auth, clientName, sessionId, dbService }
 * @returns {Promise<object|null>} 响应对象；Notification 返回 null
 */
export async function dispatch(message, ctx) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    return makeError(null, JSONRPC_ERRORS.INVALID_REQUEST, '请求必须是 JSON-RPC 对象')
  }
  const { id, method, params } = message
  const notification = isNotification(message)

  try {
    switch (method) {
      case 'initialize': {
        const clientInfo = params?.clientInfo || {}
        ctx.onInitialize?.({
          clientName: String(clientInfo.name || ''),
          clientVersion: String(clientInfo.version || ''),
          protocolVersion: String(params?.protocolVersion || PROTOCOL_VERSION),
        })
        if (notification) return null
        return makeResult(id, {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          serverInfo: SERVER_INFO,
        })
      }

      case 'notifications/initialized': {
        ctx.onInitialized?.()
        return null
      }

      case 'ping':
        if (notification) return null
        return makeResult(id, {})

      case 'tools/list':
        if (notification) return null
        return makeResult(id, { tools: MCP_TOOLS })

      case 'tools/call': {
        const name = String(params?.name || '')
        const args = params?.arguments || {}
        if (!name) {
          return makeError(id, JSONRPC_ERRORS.INVALID_PARAMS, '缺少工具名 name')
        }
        const known = MCP_TOOLS.some((t) => t.name === name)
        if (!known) {
          return makeError(id, JSONRPC_ERRORS.METHOD_NOT_FOUND, `未知工具：${name}`)
        }
        try {
          const result = await callTool(name, args, ctx)
          if (notification) return null
          return makeResult(id, {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            structuredContent: result,
            isError: false,
          })
        } catch (err) {
          if (notification) return null
          return makeResult(id, {
            content: [{ type: 'text', text: err.message || '工具执行失败' }],
            isError: true,
          })
        }
      }

      case 'resources/list':
        if (notification) return null
        return makeResult(id, { resources: listCharacterResources(ctx.db, ctx.auth.userId) })

      case 'resources/templates/list':
        if (notification) return null
        return makeResult(id, { resourceTemplates: RESOURCE_TEMPLATES })

      case 'resources/read': {
        const uri = String(params?.uri || '')
        // URI 形如 character:///{code}（三斜杠），此处只取末段短码
        const match = uri.match(/^character:\/\/\/?(.+)$/i)
        if (!match) {
          return makeError(id, JSONRPC_ERRORS.INVALID_PARAMS, `不支持的资源 URI：${uri}`)
        }
        const code = decodeURIComponent(match[1].trim())
        try {
          const text = renderCharacterResource(ctx.db, code, ctx.auth.userId)
          if (notification) return null
          return makeResult(id, {
            contents: [{ uri, mimeType: 'text/markdown', text }],
          })
        } catch (err) {
          if (notification) return null
          return makeError(id, err.rpcCode || JSONRPC_ERRORS.RESOURCE_NOT_FOUND, err.message || '资源不存在')
        }
      }

      default:
        if (notification) return null
        return makeError(id, JSONRPC_ERRORS.METHOD_NOT_FOUND, `未知方法：${method}`)
    }
  } catch (err) {
    if (notification) return null
    return makeError(id, JSONRPC_ERRORS.INTERNAL_ERROR, err.message || '内部错误')
  }
}
