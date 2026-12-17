// 轻量路径参数路由 + 中间件链（CORS、Body 限额、BYOK 防护、统一错误）
//
// 设计目标：零第三方依赖，覆盖约 30 个 REST 接口 + MCP 传输层。
// 路由表以「METHOD + 路径模板」注册，模板支持 :param 占位符。

/** 请求体超限 / 参数非法等业务错误统一走 HttpError */
export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message || code)
    this.status = status
    this.code = code
    this.details = details
  }
}

export const errors = {
  validation: (message = '参数校验未通过', details) => new HttpError(400, 'VALIDATION_ERROR', message, details),
  byok: () => new HttpError(400, 'BYOK_FORBIDDEN', '禁止提交大模型 API Key（服务端不接收任何 BYOK 密钥）'),
  unauthorized: (message = '未认证或凭证已失效') => new HttpError(401, 'UNAUTHORIZED', message),
  forbidden: (message = '无权限访问该资源', code = 'FORBIDDEN') => new HttpError(403, code, message),
  notFound: (message = '资源不存在') => new HttpError(404, 'NOT_FOUND', message),
  conflict: (message = '资源冲突', details) => new HttpError(409, 'CONFLICT', message, details),
  tooLarge: (message = '请求体超出限额') => new HttpError(413, 'PAYLOAD_TOO_LARGE', message),
  moderation: (message = '机审未通过', details) => new HttpError(422, 'MODERATION_REJECTED', message, details),
  metricDeviation: (message = '提交的羁绊增量与服务端结算不一致') => new HttpError(422, 'METRIC_DEVIATION', message),
  rateLimited: (message = '请求过于频繁，请稍后再试', details) => new HttpError(429, 'RATE_LIMITED', message, details),
  internal: (message = '服务器内部错误') => new HttpError(500, 'INTERNAL_ERROR', message),
}

/** 把路径模板编译为匹配器 */
function compile(template) {
  const segments = template.split('/').filter(Boolean)
  return {
    template,
    segments,
    match(pathname) {
      const parts = pathname.split('/').filter(Boolean)
      if (parts.length !== segments.length) return null
      const params = {}
      for (let i = 0; i < segments.length; i += 1) {
        const seg = segments[i]
        if (seg.startsWith(':')) {
          params[seg.slice(1)] = decodeURIComponent(parts[i])
        } else if (seg !== parts[i]) {
          return null
        }
      }
      return params
    },
  }
}

export function createRouter() {
  const routes = []
  const middlewares = []

  function register(method, template, handler, options = {}) {
    routes.push({ method, ...compile(template), handler, options })
  }

  const router = {
    use(fn) {
      middlewares.push(fn)
      return router
    },
    get: (t, h, o) => register('GET', t, h, o),
    post: (t, h, o) => register('POST', t, h, o),
    put: (t, h, o) => register('PUT', t, h, o),
    patch: (t, h, o) => register('PATCH', t, h, o),
    delete: (t, h, o) => register('DELETE', t, h, o),

    /** 查找匹配路由；路径存在但方法不匹配时按 404 处理（规格 §3.1.1 状态码清单不含 405） */
    find(method, pathname) {
      for (const route of routes) {
        const params = route.match(pathname)
        if (!params) continue
        if (route.method !== method) continue
        return { route, params }
      }
      return null
    },

    /** 执行中间件链（洋葱模型） */
    async run(req, res, ctx) {
      let index = -1
      const dispatch = async (i) => {
        if (i <= index) throw new Error('next() called multiple times')
        index = i
        if (i === middlewares.length) return undefined
        const mw = middlewares[i]
        return mw(req, res, ctx, () => dispatch(i + 1))
      }
      return dispatch(0)
    },

    get routes() {
      return routes
    },
  }

  return router
}

/* ---------------- 通用响应封装 ---------------- */

export function sendJson(res, status, payload, headers = {}) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...headers,
  })
  res.end(body)
}

/**
 * 成功响应信封。
 *
 * 规格内部存在两种表述：§3.1.1 说「返回 { ok: true, data: ... }」，
 * 而 §3.2 各路由表列举的是扁平字段（如 { ok:true, bond } / { ok:true, items:[...], total }）。
 * 为同时满足两种读取方式，这里输出「扁平字段 + data 镜像」：
 *   { ok: true, bond: {...}, data: { bond: {...} } }
 *   { ok: true, items: [...], total: 6, data: { items: [...], total: 6 } }
 *
 * 处理器可用返回体中的 `_status` 指定 HTTP 状态码（该键不会出现在响应体里）。
 */
export function sendOk(res, data, status = 200, headers = {}) {
  const { _status, ...fields } = data && typeof data === 'object' && !Array.isArray(data)
    ? data
    : { value: data }
  const payload = { ok: true, ...fields }
  payload.data = fields
  sendJson(res, status, payload, headers)
}

export function sendError(res, err, headers = {}) {
  const status = err instanceof HttpError ? err.status : 500
  const code = err instanceof HttpError ? err.code : 'INTERNAL_ERROR'
  const message = err instanceof HttpError ? err.message : '服务器内部错误'
  const payload = { ok: false, error: { code, message } }
  if (err instanceof HttpError && err.details !== undefined) {
    payload.error.details = err.details
  }
  sendJson(res, status, payload, headers)
}

/* ---------------- 请求体读取 ---------------- */

export function readBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let finished = false

    const fail = (err) => {
      if (finished) return
      finished = true
      req.destroy()
      reject(err)
    }

    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limitBytes) {
        fail(errors.tooLarge(`请求体超过 ${Math.floor(limitBytes / 1024)}KB 限额`))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (finished) return
      finished = true
      resolve(Buffer.concat(chunks))
    })
    req.on('error', fail)
  })
}

export async function readJsonBody(req, limitBytes) {
  const raw = await readBody(req, limitBytes)
  if (!raw.length) return {}
  try {
    const parsed = JSON.parse(raw.toString('utf8'))
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    throw errors.validation('请求体不是合法的 JSON')
  }
}

/* ---------------- BYOK 防护 ---------------- */

// 敏感字段名（不区分大小写），命中即拒绝
const BYOK_FIELDS = ['apikey', 'openaikey', 'deepseekkey', 'llmkey', 'modelapikey']

function hasByokField(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 4) return false
  for (const [key, val] of Object.entries(value)) {
    if (BYOK_FIELDS.includes(String(key).toLowerCase())) return true
    if (val && typeof val === 'object' && hasByokField(val, depth + 1)) return true
  }
  return false
}

/**
 * BYOK 纯前端铁律：请求体或 Query 中出现大模型 Key 字段名即拒绝。
 * 服务端不接收、更不落库任何用户自带的模型密钥。
 */
export function byokGuard(body, query) {
  if (hasByokField(body)) throw errors.byok()
  if (query) {
    for (const key of Object.keys(query)) {
      if (BYOK_FIELDS.includes(key.toLowerCase())) throw errors.byok()
    }
  }
}

/* ---------------- CORS ---------------- */

export function corsMiddleware(req, res, ctx, next) {
  const origin = req.headers.origin
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
    res.setHeader('Access-Control-Allow-Credentials', 'true')
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Admin-Key,X-Session-Token,X-Session-Cleared,Mcp-Session-Id,Mcp-Protocol-Version')
  res.setHeader('Access-Control-Expose-Headers', 'X-Session-Token,X-Auth-Mode,Mcp-Session-Id')
  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return undefined
  }
  return next()
}
