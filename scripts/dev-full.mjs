// 零依赖并发启动器（同时拉起 server + vite，转发退出信号）
//
// 流程：
// 1. spawn('node', ['--no-warnings', '--watch', 'server/index.js'])
// 2. 轮询 http://127.0.0.1:3001/api/health 等待就绪（最长 15s）
// 3. 就绪后启动 vite
// 4. 监听 SIGINT / SIGTERM，一并清理子进程退出
//
// 注意：本脚本不会占用或杀死任何已存在的 5173 进程；Vite 若发现 5173 被占用会自动顺延端口。

import { spawn } from 'node:child_process'
import process from 'node:process'

const HOST = process.env.HOST || '127.0.0.1'
const PORT = process.env.PORT || '3001'
const HEALTH_URL = `http://${HOST}:${PORT}/api/health`
const READY_TIMEOUT_MS = 15000
const POLL_INTERVAL_MS = 250

const children = []
let shuttingDown = false

function log(...args) {
  console.log('[dev:full]', ...args)
}

function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  log(`收到 ${signal}，正在停止子进程…`)
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      try {
        child.kill(signal === 'SIGINT' ? 'SIGINT' : 'SIGTERM')
      } catch {
        // ignore
      }
    }
  }
  setTimeout(() => {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) {
        try { child.kill('SIGKILL') } catch { /* ignore */ }
      }
    }
    process.exit(0)
  }, 1500).unref()
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

async function waitForHealth() {
  const deadline = Date.now() + READY_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (shuttingDown) return false
    try {
      const res = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(1500) })
      if (res.ok) {
        const body = await res.json().catch(() => ({}))
        if (body.ok) return true
      }
    } catch {
      // 后端尚未就绪，继续轮询
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS))
  }
  return false
}

async function main() {
  log(`启动后端（watch 模式）→ ${HEALTH_URL}`)
  const server = spawn(process.execPath, ['--no-warnings', '--watch', 'server/index.js'], {
    stdio: 'inherit',
    env: { ...process.env },
  })
  children.push(server)
  server.on('exit', (code, signal) => {
    log(`后端进程退出（code=${code} signal=${signal}）`)
    if (!shuttingDown) shutdown('SIGTERM')
  })

  const ready = await waitForHealth()
  if (!ready) {
    log('后端健康检查超时，终止启动流程')
    shutdown('SIGTERM')
    return
  }
  log('后端已就绪')

  log('启动前端 Vite 开发服务器…')
  const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '0.0.0.0'], {
    stdio: 'inherit',
    env: { ...process.env },
  })
  children.push(vite)
  vite.on('exit', (code, signal) => {
    log(`Vite 进程退出（code=${code} signal=${signal}）`)
    if (!shuttingDown) shutdown('SIGTERM')
  })
}

main().catch((err) => {
  console.error('[dev:full] 启动失败：', err)
  shutdown('SIGTERM')
})
