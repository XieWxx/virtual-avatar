// 内存令牌桶限流（验证码 / 登录 / 投稿 / 举报 / MCP / AI 辅助）
//
// 规格要求：
// - POST /api/auth/email-code：同 IP 10 次/10 分钟，同邮箱同用途 1 次/60 秒
// - POST /api/auth/login、/api/auth/reset-password：同 IP 20 次/10 分钟
// - POST /api/personas、/api/reports：同用户 10 次/小时
// - POST /mcp/:userKey：同 Token 120 次/分钟（超限 429 或 JSON-RPC -32029）
// - POST /api/ai/workshop-assist：同用户 20 次/10 分钟
// - POST /api/ai/generate-image：同用户 10 次/10 分钟
//
// 纯内存实现，进程重启即清零（单实例部署假设）。

const buckets = new Map()

/**
 * 令牌桶：capacity 个令牌，每 refillMs 毫秒补 1 个。
 * @param {string} key 桶标识
 * @param {number} capacity 桶容量
 * @param {number} refillMs 每个令牌补充间隔
 */
export function consume(key, capacity, refillMs) {
  const now = Date.now()
  let bucket = buckets.get(key)
  if (!bucket) {
    bucket = { tokens: capacity, updatedAt: now }
    buckets.set(key, bucket)
  }
  const elapsed = now - bucket.updatedAt
  if (elapsed > 0) {
    bucket.tokens = Math.min(capacity, bucket.tokens + Math.floor(elapsed / refillMs))
    bucket.updatedAt = now
  }
  if (bucket.tokens <= 0) {
    return { allowed: false, remaining: 0, retryAfterMs: refillMs - (now - bucket.updatedAt) }
  }
  bucket.tokens -= 1
  return { allowed: true, remaining: bucket.tokens, retryAfterMs: 0 }
}

export function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '')
  if (forwarded) return forwarded.split(',')[0].trim()
  return req.socket?.remoteAddress || 'unknown'
}

/** 规则表：key -> { capacity, refillMs } */
export const RULES = {
  emailCodeIp: { capacity: 10, refillMs: 60 * 1000 },        // 同 IP 10 次/10 分钟
  emailCodeEmail: { capacity: 1, refillMs: 60 * 1000 },      // 同邮箱同用途 1 次/60 秒
  loginIp: { capacity: 20, refillMs: 30 * 1000 },            // 同 IP 20 次/10 分钟
  publishUser: { capacity: 10, refillMs: 60 * 60 * 1000 },   // 同用户 10 次/小时
  mcpToken: { capacity: 120, refillMs: 1000 },               // 同 Token 120 次/分钟
  aiTextUser: { capacity: 20, refillMs: 30 * 1000 },         // 同用户 20 次/10 分钟
  tagSuggestUser: { capacity: 20, refillMs: 60 * 1000 },
  marketCloneUser: { capacity: 30, refillMs: 60 * 1000 },
  aiImageUser: { capacity: 10, refillMs: 60 * 1000 },        // 同用户 10 次/10 分钟
}

export function resetRateLimits() {
  buckets.clear()
}

export function rateLimitSnapshot() {
  return buckets.size
}
