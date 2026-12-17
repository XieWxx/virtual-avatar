// 后端配置集中管理（环境变量 + 默认值）
//
// 约定：
// - PORT / HOST / DB_PATH / UPLOADS_DIR 支持环境变量覆盖，便于本地与生产切换。
// - 未配置 RESEND_API_KEY / SMTP_HOST 时，邮件走内置 Console Mock 模式。

import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const ROOT_DIR = path.resolve(__dirname, '..')

function boolEnv(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback
  return value === '1' || String(value).toLowerCase() === 'true'
}

export function loadConfig(overrides = {}) {
  const env = process.env
  const mailMode = env.MAIL_MODE
    || (env.RESEND_API_KEY ? 'resend' : (env.SMTP_HOST ? 'smtp' : 'mock'))

  const config = {
    host: env.HOST || '127.0.0.1',
    port: Number(env.PORT || 3001),
    dbPath: env.DB_PATH || path.join(ROOT_DIR, 'server', 'data', 'guanwo.sqlite'),
    uploadsDir: env.UPLOADS_DIR || path.join(ROOT_DIR, 'server', 'data', 'uploads'),
    distDir: path.join(ROOT_DIR, 'dist'),
    publicDir: path.join(ROOT_DIR, 'public'),

    adminKey: env.ADMIN_KEY || 'gw_admin_dev_key',
    adminSeedPassword: env.ADMIN_SEED_PASSWORD || 'GuanwoAdmin!2026',
    sessionSecret: env.SESSION_SECRET || 'gw_dev_session_secret_change_me',
    sessionTtlMs: Number(env.SESSION_TTL_MS || 1000 * 60 * 60 * 24 * 30),

    // 未登录访问是否回退为演示用户 u_9f2a8c
    allowDemoFallback: boolEnv(env.ALLOW_DEMO_FALLBACK, true),
    // 开发期机审通过后直接上架（默认关闭，走人工审核）
    autoApproveCleanPublish: boolEnv(env.AUTO_APPROVE_CLEAN_PUBLISH, false),

    mailMode,
    resendApiKey: env.RESEND_API_KEY || '',
    resendFrom: env.RESEND_FROM || 'Guanwo <no-reply@guanwo.app>',
    smtpHost: env.SMTP_HOST || '',
    smtpPort: Number(env.SMTP_PORT || 587),
    smtpUser: env.SMTP_USER || '',
    smtpPass: env.SMTP_PASS || '',
    smtpFrom: env.SMTP_FROM || 'no-reply@guanwo.app',
    turnstileSecretKey: env.TURNSTILE_SECRET_KEY || '',

    nodeEnv: env.NODE_ENV || 'development',
    publicBaseUrl: env.PUBLIC_BASE_URL || '',
    logRequests: boolEnv(env.LOG_REQUESTS, true),
    ...overrides,
  }

  config.isProduction = config.nodeEnv === 'production'
  return config
}

export const config = loadConfig()
