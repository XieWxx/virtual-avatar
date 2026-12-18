// HTTP 入口、优雅停机、静态托管 dist/ 与 uploads/、SPA 回退
//
// createApp() 工厂便于测试复用（验收脚本用临时库 + 独立端口启动一个实例）。

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { config as defaultConfig, loadConfig } from './config.js'
import { openDatabase } from './db/client.js'
import { createRouter, corsMiddleware, byokGuard, errors, readJsonBody, sendError, sendJson, sendOk, HttpError } from './router.js'
import { resolveUserContext } from './middleware/auth.js'
import { registerAuthRoutes } from './routes/auth.js'
import { registerPersonaRoutes } from './routes/personas.js'
import { registerAssetRoutes } from './routes/assets.js'
import { registerCollectionRoutes } from './routes/collections.js'
import { registerBondRoutes } from './routes/bonds.js'
import { registerMemoryRoutes } from './routes/memories.js'
import { registerAchievementRoutes } from './routes/achievements.js'
import { registerWorldClockRoutes } from './routes/worldClock.js'
import { registerMcpStatusRoutes } from './routes/mcpStatus.js'
import { registerAdminRoutes } from './routes/admin.js'
import { registerAiRoutes } from './routes/ai.js'
import { registerTagSuggestionRoutes } from './routes/tagSuggestions.js'
import { registerRankingRoutes } from './routes/rankings.js'
import { registerMarketRoutes } from './routes/market.js'
import { registerMcpTransport } from './mcp/transport.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '..')

const JSON_BODY_LIMIT = 1024 * 1024          // 普通 JSON 限 1MB
const UPLOAD_BODY_LIMIT = 3 * 1024 * 1024    // /api/uploads/cover 限 3MB

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
}

function contentTypeFor(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
}

/** 安全的路径解析：确保 target 位于 root 之内（防路径穿越） */
export function safeResolve(root, requestPath) {
  let decoded
  try {
    decoded = decodeURIComponent(requestPath.split('?')[0])
  } catch {
    return null
  }
  const target = path.resolve(root, `.${path.posix.normalize(decoded)}`)
  const rootResolved = path.resolve(root)
  if (target !== rootResolved && !target.startsWith(rootResolved + path.sep)) return null
  return target
}

export function createApp(overrides = {}) {
  const cfg = overrides.config ? { ...loadConfig(overrides.config), ...overrides.config } : loadConfig(overrides)
  const { db, service } = openDatabase(cfg.dbPath)

  const router = createRouter()

  registerAuthRoutes(router)
  registerPersonaRoutes(router)
  registerAssetRoutes(router)
  registerCollectionRoutes(router)
  registerBondRoutes(router)
  registerMemoryRoutes(router)
  registerAchievementRoutes(router)
  registerWorldClockRoutes(router)
  registerMcpStatusRoutes(router)
  registerAdminRoutes(router)
  registerAiRoutes(router)
  registerTagSuggestionRoutes(router)
  registerRankingRoutes(router)
  registerMarketRoutes(router)
  registerMcpTransport(router, { db: () => service })

  const server = http.createServer(async (req, res) => {
    const startedAt = Date.now()
    let url
    try {
      url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`)
    } catch {
      sendJson(res, 400, { ok: false, error: { code: 'VALIDATION_ERROR', message: '非法请求地址' } })
      return
    }
    const pathname = url.pathname

    try {
      // 1) CORS 与预检
      await router.run(req, res, { req, res, pathname, url })

      // 2) MCP / 上传等需要原始 body 的路由自行处理
      const matched = router.find(req.method, pathname)
      const isMcp = pathname.startsWith('/mcp/') || pathname.startsWith('/sse/')
      const isUpload = pathname === '/api/uploads/cover'

      if (!matched) {
        if (req.method === 'GET' || req.method === 'HEAD') {
          const served = await serveStatic(req, res, pathname, cfg)
          if (served) return
        }
        throw errors.notFound('接口不存在')
      }

      const ctx = {
        req,
        res,
        db: service,
        config: cfg,
        params: matched.params,
        query: Object.fromEntries(url.searchParams.entries()),
        body: {},
        /** 读取原始 body（上传 / MCP 用） */
        readRawBody: (limit) => readRawBody(req, limit),
        /** 解析会话用户（需要登录的接口） */
        resolveUser: () => {
          if (!ctx._user) ctx._user = resolveUserContext(req, service, cfg)
          return ctx._user
        },
        /** 可选的会话用户（公开接口附加 likedByMe 等） */
        optionalUser: () => {
          try {
            return ctx.resolveUser()
          } catch {
            return null
          }
        },
      }

      // 3) 读取 JSON body（限额 1MB；上传 3MB）
      if (!isMcp && !isUpload && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        const contentLength = Number(req.headers['content-length'] || 0)
        const isChunked = String(req.headers['transfer-encoding'] || '').includes('chunked')
        if (contentLength > 0 || isChunked) {
          ctx.body = await readJsonBody(req, JSON_BODY_LIMIT)
        }
      }

      // 4) BYOK 防护：请求体或 Query 含大模型 Key 字段名即拒绝
      byokGuard(ctx.body, ctx.query)

      // 5) 执行路由处理器
      const result = await matched.route.handler(ctx)
      if (res.writableEnded) return
      if (result === undefined) return

      const status = result && typeof result === 'object' && '_status' in result ? result._status : 200
      const headers = {}
      if (ctx._user?.mode === 'demo') headers['X-Auth-Mode'] = 'demo'
      sendOk(res, result, status, headers)

      if (cfg.logRequests) {
        console.log(`[server] ${req.method} ${pathname} -> ${res.statusCode} (${Date.now() - startedAt}ms)`)
      }
    } catch (err) {
      if (res.writableEnded) return
      sendError(res, err)
      if (cfg.logRequests) {
        console.error(`[server] ${req.method} ${pathname} -> ${res.statusCode} ${err.message}`)
      }
    }
  })

  // CORS 中间件挂在最前
  router.use(corsMiddleware)

  return {
    server,
    db: service,
    config: cfg,
    router,
    async close() {
      await new Promise((resolve) => server.close(resolve))
      service.close()
    },
  }
}

/** 读取原始 body */
function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    const fail = (err) => {
      if (settled) return
      settled = true
      reject(err)
    }
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        fail(errors.tooLarge(`请求体超过 ${Math.floor(limit / 1024)}KB 限额`))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      resolve(Buffer.concat(chunks))
    })
    req.on('error', fail)
  })
}

/** 静态托管：/uploads/* 与 dist/*，未命中且 Accept 含 text/html 时回退 index.html */
async function serveStatic(req, res, pathname, cfg) {
  // 上传文件
  if (pathname.startsWith('/uploads/')) {
    const target = safeResolve(cfg.uploadsDir, pathname.slice('/uploads'.length))
    if (!target) {
      sendJson(res, 403, { ok: false, error: { code: 'FORBIDDEN', message: '非法路径' } })
      return true
    }
    if (fs.existsSync(target) && fs.statSync(target).isFile()) {
      streamFile(req, res, target, 'public, max-age=31536000, immutable')
      return true
    }
    return false
  }

  // 前端构建产物
  const distIndex = path.join(cfg.distDir, 'index.html')
  const target = safeResolve(cfg.distDir, pathname)
  if (target && fs.existsSync(target) && fs.statSync(target).isFile()) {
    const rel = path.relative(cfg.distDir, target).split(path.sep).join('/')
    const cache = rel.startsWith('assets/')
      ? 'public, max-age=31536000, immutable'
      : (rel === 'index.html' ? 'no-cache' : 'public, max-age=3600')
    streamFile(req, res, target, cache)
    return true
  }

  // SPA History 回退
  const accept = String(req.headers.accept || '')
  if (accept.includes('text/html') && fs.existsSync(distIndex)) {
    streamFile(req, res, distIndex, 'no-cache')
    return true
  }

  return false
}

function streamFile(req, res, filePath, cacheControl) {
  const stat = fs.statSync(filePath)
  res.writeHead(200, {
    'Content-Type': contentTypeFor(filePath),
    'Content-Length': stat.size,
    'Cache-Control': cacheControl,
    'Last-Modified': stat.mtime.toUTCString(),
  })
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  fs.createReadStream(filePath).pipe(res)
}

/* ---------------- 进程入口 ---------------- */

export function startServer(cfg = defaultConfig) {
  const app = createApp({ config: cfg })
  const { server, config: appConfig } = app

  server.listen(appConfig.port, appConfig.host, () => {
    console.log(`[server] 管我一下后端已启动 http://${appConfig.host}:${appConfig.port}`)
    console.log(`[server] 数据库：${appConfig.dbPath}`)
    console.log(`[server] 上传目录：${appConfig.uploadsDir}`)
    console.log(`[server] 演示模式：${appConfig.allowDemoFallback ? '开启（未登录回退 u_9f2a8c）' : '关闭'}`)
  })

  const shutdown = (signal) => {
    console.log(`[server] 收到 ${signal}，开始优雅停机…`)
    server.close(() => {
      app.db.close()
      console.log('[server] 已关闭')
      process.exit(0)
    })
    // 兜底：5 秒后强制退出
    setTimeout(() => process.exit(0), 5000).unref()
  }

  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))

  return app
}

const invokedDirectly = process.argv[1]
  && (import.meta.url === new URL(`file://${process.argv[1]}`).href)
if (invokedDirectly) {
  startServer(loadConfig())
}
