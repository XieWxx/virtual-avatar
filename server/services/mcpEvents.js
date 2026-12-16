// 内存 SSE 广播中心（实时推送 MCP 连接状态、羁绊与成就变更）
//
// 事件类型：mcp_status / bond_updated / achievement_unlocked / memory_saved
// 每个用户可同时挂载多个订阅端（如 /api/mcp/events 与 /mcp/:userKey 的 GET 长连接）。

const channels = new Map() // userId -> Set<subscriber>

function ensureChannel(userId) {
  let set = channels.get(userId)
  if (!set) {
    set = new Set()
    channels.set(userId, set)
  }
  return set
}

/**
 * 订阅某用户的事件流。
 * @param {string} userId
 * @param {(event:{type:string, payload:object}) => void} handler
 * @returns {() => void} 取消订阅函数
 */
export function subscribe(userId, handler) {
  const set = ensureChannel(userId)
  const subscriber = { handler }
  set.add(subscriber)
  return () => {
    set.delete(subscriber)
    if (set.size === 0) channels.delete(userId)
  }
}

/** 向某用户广播事件 */
export function emit(userId, type, payload = {}) {
  const set = channels.get(userId)
  if (!set || set.size === 0) return 0
  const event = { type, payload, at: new Date().toISOString() }
  let delivered = 0
  for (const subscriber of [...set]) {
    try {
      subscriber.handler(event)
      delivered += 1
    } catch {
      set.delete(subscriber)
    }
  }
  if (set.size === 0) channels.delete(userId)
  return delivered
}

export function subscriberCount(userId) {
  return channels.get(userId)?.size || 0
}

export function resetChannels() {
  channels.clear()
}
