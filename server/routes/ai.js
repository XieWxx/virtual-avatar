// 服务端 AI 代理路由（agnes-ai.cn OpenAI 兼容接口）
//
// 安全与风控约定：
// - AGNES_API_KEY 仅限服务端持有，绝不通过接口响应、错误 details 或日志暴露。
// - 统一接入频率限制（rateLimit）与双向机审（moderation，覆盖输入与文本产出）。
// - 所有对外请求体均使用 JSON.stringify() 构造；生图落盘前校验 PNG/JPEG/WEBP 魔数。

import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { errors, HttpError } from '../router.js'
import { getPublicConfig } from '../middleware/auth.js'
import { RULES, consume, clientIp } from '../middleware/rateLimit.js'
import { checkTextModeration, precheckPersona } from '../services/moderation.js'
import { detectImageType } from './personas.js'

export const TEXT_MODEL_WHITELIST = [
  'agnes-3.0-pro',
  'agnes-3.0-flash',
  'agnes-2.5-flash',
]

export const IMAGE_MODEL_WHITELIST = [
  'agnes-image-2.5-flash',
  'agnes-image-2.1-flash',
]

const DEFAULT_TEXT_MODEL = 'agnes-3.0-flash'
const DEFAULT_COVER_IMAGE_MODEL = 'agnes-image-2.5-flash'
const DEFAULT_AVATAR_IMAGE_MODEL = 'agnes-image-2.1-flash'
const MAX_GENERATED_IMAGE_BYTES = 10 * 1024 * 1024
const UPSTREAM_TEXT_TIMEOUT_MS = 45000
const UPSTREAM_IMAGE_TIMEOUT_MS = 90000

const ALLOWED_RATIOS = new Set(['1:1', '3:4', '4:3', '9:16', '16:9'])
const ALLOWED_SIZES = new Set(['1K', '2K'])

function sanitizeText(value, maxLen = 600) {
  return String(value ?? '').trim().slice(0, maxLen)
}

function redactSecrets(text, secret) {
  let out = String(text ?? '')
  if (secret) {
    out = out.split(secret).join('[REDACTED]')
  }
  return out
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [REDACTED]')
    .replace(/sk-[A-Za-z0-9._\-]{8,}/g, '[REDACTED]')
}

function requireConfigured(cfg) {
  if (!cfg.agnesApiKey) {
    throw new HttpError(503, 'AI_NOT_CONFIGURED', '服务端尚未配置 AGNES_API_KEY，暂不可用 AI 生成能力')
  }
}

function parsePersonaAge(payload) {
  const rawAge = payload?.age ?? payload?.persona?.age
  if (rawAge === undefined || rawAge === null || rawAge === '') return 26
  return Number(rawAge)
}

function checkModerationInput(ctx, payload, label = '输入内容') {
  const pub = getPublicConfig(ctx.db)
  const age = parsePersonaAge(payload)
  const audit = precheckPersona(
    { ...payload, age },
    { extraBannedWords: pub.extraBannedWords },
  )
  if (!audit.passed) {
    throw errors.moderation(`${label}未通过机审风控`, audit.reasons)
  }
}

function checkModerationOutput(ctx, payload, label = 'AI 产出内容') {
  const pub = getPublicConfig(ctx.db)
  const audit = checkTextModeration(payload, { extraBannedWords: pub.extraBannedWords })
  if (!audit.passed) {
    throw errors.moderation(`${label}未通过安全风控，请调整提示后重试`, audit.reasons)
  }
}

function isPrivateOrLocalIp(ip) {
  const normalized = String(ip || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (!normalized) return true
  if (normalized.startsWith('::ffff:')) {
    return isPrivateOrLocalIp(normalized.slice(7))
  }
  const version = net.isIP(normalized)
  if (version === 4) {
    const parts = normalized.split('.').map(Number)
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true
    const [a, b] = parts
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 100 && b >= 64 && b <= 127) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true
    if (a === 198 && (b === 18 || b === 19)) return true
    if (a >= 224) return true
    return false
  }
  if (version === 6) {
    if (normalized === '::' || normalized === '::1') return true
    if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) return true
    if (normalized.startsWith('ff')) return true
    return false
  }
  return false
}

export function assertSafeRemoteImageUrl(rawUrl) {
  let parsed
  try {
    parsed = new URL(String(rawUrl || '').trim())
  } catch {
    throw new HttpError(502, 'AI_INVALID_IMAGE_URL', '上游返回的图片地址无效')
  }
  if (parsed.protocol !== 'https:') {
    throw new HttpError(502, 'AI_INVALID_IMAGE_URL', '上游返回的图片地址必须使用 HTTPS')
  }
  if (parsed.username || parsed.password) {
    throw new HttpError(502, 'AI_INVALID_IMAGE_URL', '上游返回的图片地址不允许携带认证信息')
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (
    !hostname
    || hostname === 'localhost'
    || hostname.endsWith('.localhost')
    || hostname.endsWith('.local')
    || hostname.endsWith('.internal')
    || hostname.endsWith('.arpa')
  ) {
    throw new HttpError(502, 'AI_INVALID_IMAGE_URL', '上游返回的图片地址指向受限内网域名')
  }
  if (net.isIP(hostname) && isPrivateOrLocalIp(hostname)) {
    throw new HttpError(502, 'AI_INVALID_IMAGE_URL', '上游返回的图片地址指向受限内网 IP')
  }
  return parsed.toString()
}

function stripCodeFence(text) {
  const trimmed = String(text || '').trim()
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  return fenced ? fenced[1].trim() : trimmed
}

function extractJsonObject(rawText) {
  const cleaned = stripCodeFence(rawText)
  try {
    return JSON.parse(cleaned)
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1))
      } catch {
        return null
      }
    }
    return null
  }
}

function normalizeDialogues(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const user = sanitizeText(item.user ?? item.u ?? item.human ?? item.prompt, 180)
      const ai = sanitizeText(item.ai ?? item.a ?? item.reply ?? item.assistant ?? item.character, 280)
      if (!user || !ai) return null
      return { user, ai }
    })
    .filter(Boolean)
    .slice(0, 3)
}

function normalizeOpeners(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .map((item) => {
      if (typeof item === 'string') return sanitizeText(item, 240)
      if (item && typeof item === 'object') {
        return sanitizeText(item.text ?? item.opener ?? item.content ?? item.line, 240)
      }
      return ''
    })
    .filter(Boolean)
    .slice(0, 3)
}

function buildWorkshopAssistMessages(persona, mode, hint) {
  const wantDialogues = mode === 'all' || mode === 'dialogues'
  const wantOpeners = mode === 'all' || mode === 'openers'
  const personaLines = [
    persona.name ? `角色名：${persona.name}` : '',
    persona.age ? `年龄：${persona.age} 岁（必须为 24 岁以上成年角色）` : '年龄：26 岁（成年角色）',
    persona.category ? `分类：${persona.category}` : '',
    persona.playMode ? `模式：${persona.playMode}` : '',
    persona.tagline ? `一句话定位：${persona.tagline}` : '',
    persona.profession ? `职业/身份：${persona.profession}` : '',
    persona.personality ? `性格反差：${persona.personality}` : '',
    persona.speechStyle ? `说话风格：${persona.speechStyle}` : '',
    persona.relationship ? `与用户的关系：${persona.relationship}` : '',
    persona.background ? `背景设定：${persona.background}` : '',
    persona.userCall ? `对用户的称呼：${persona.userCall}` : '',
    hint ? `补充要求：${hint}` : '',
  ].filter(Boolean)

  const reqParts = []
  if (wantDialogues) reqParts.push('"dialogues": 长度严格为 3 的数组，每项为 {"user": "用户说的话", "ai": "角色贴合人设的回复"}')
  if (wantOpeners) reqParts.push('"openers": 长度严格为 3 的字符串数组，每个都是可直接发出的故事开端建议/首句开场白')

  const systemPrompt = [
    '你是「管我一下」角色卡创作助手，擅长写出自然、克制、有生活质感且不油腻的中文角色对话与开场白。',
    '必须严格遵守以下安全与内容红线：',
    '1. 角色必须为 24 岁以上成年人，严禁任何未成年人、低俗色情、自残暴力内容。',
    '2. 严禁包含任何外链、微信号、QQ号、二维码、加群等导流信息。',
    '3. 不要替用户做动作或替用户说话（防代打），不要跳出人设。',
    '4. 只输出一个合法 JSON 对象，不要附加 markdown 代码块或额外解释文字。',
  ].join('\n')

  const userPrompt = [
    '请根据以下角色设定生成结构化 JSON：',
    ...personaLines,
    '',
    `输出字段要求：{ ${reqParts.join(', ')} }`,
  ].join('\n')

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ]
}

function buildImagePrompt(persona, kind, detailPrompt) {
  const parts = []
  const kindDesc = kind === 'avatar'
    ? '半身居中肖像头像，面部清晰、神态自然、背景柔和简洁'
    : '3:4 竖版角色封面立绘，电影感自然光影、主体居中构图、留白干净'

  parts.push(kindDesc)
  if (persona.name) parts.push(`角色名：${persona.name}`)
  if (persona.age) parts.push(`成年角色（${Math.max(24, Number(persona.age) || 26)} 岁）`)
  if (persona.category) parts.push(`气质类型：${persona.category}`)
  if (persona.profession) parts.push(`身份与穿搭氛围：${persona.profession}`)
  if (persona.appearance) parts.push(`外貌特征：${persona.appearance}`)
  if (persona.personality) parts.push(`神态性格：${persona.personality}`)
  if (persona.tagline) parts.push(`氛围定位：${persona.tagline}`)
  if (detailPrompt) parts.push(`补充细节：${detailPrompt}`)

  parts.push(
    '强制画面约束：24岁以上成年角色，人物主体居中构图，高质量细腻光影，严禁出现任何文字、字母、水印、签名、边框或 logo，安全合规全年龄向审美。'
  )
  return parts.join('；')
}

async function fetchWithTimeout(fetchImpl, url, options, timeoutMs) {
  const runner = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await runner(url, { ...options, signal: controller.signal })
  } catch (err) {
    if (err instanceof HttpError) throw err
    if (err?.name === 'AbortError') {
      throw new HttpError(504, 'AI_UPSTREAM_TIMEOUT', '上游 AI 服务响应超时，请稍后再试')
    }
    throw new HttpError(502, 'AI_UPSTREAM_ERROR', '连接上游 AI 服务失败，请稍后再试')
  } finally {
    clearTimeout(timer)
  }
}

function shouldRetryWithoutResponseFormat(status, rawText) {
  if (status !== 400 && status !== 422) return false
  return /response_format/i.test(String(rawText || ''))
}

async function postUpstreamJsonWithFormatFallback(fetchImpl, url, apiKey, payload, timeoutMs) {
  const send = async (bodyObj) => {
    const res = await fetchWithTimeout(
      fetchImpl,
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(bodyObj),
      },
      timeoutMs,
    )
    const text = await res.text()
    return { res, text }
  }

  let { res, text } = await send(payload)
  if (!res.ok && 'response_format' in payload && shouldRetryWithoutResponseFormat(res.status, text)) {
    const { response_format, ...fallbackPayload } = payload
    ;({ res, text } = await send(fallbackPayload))
  }
  return { res, text }
}

async function resolveGeneratedImageBuffer(item, apiKey, fetchImpl) {
  if (item?.b64_json) {
    const raw = String(item.b64_json).replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '')
    return Buffer.from(raw, 'base64')
  }
  if (item?.url) {
    const safeUrl = assertSafeRemoteImageUrl(item.url)
    const imgRes = await fetchWithTimeout(
      fetchImpl,
      safeUrl,
      { method: 'GET', redirect: 'error' },
      UPSTREAM_IMAGE_TIMEOUT_MS,
    )
    if (!imgRes.ok) {
      throw new HttpError(502, 'AI_IMAGE_DOWNLOAD_FAILED', `下载上游生成图片失败（HTTP ${imgRes.status}）`)
    }
    const arrBuf = await imgRes.arrayBuffer()
    return Buffer.from(arrBuf)
  }
  throw new HttpError(502, 'AI_EMPTY_IMAGE', redactSecrets('上游未返回可用的图片数据', apiKey))
}

export function registerAiRoutes(router) {
  /* ---------- 1. AI 服务状态与模型白名单 ---------- */
  router.get('/api/ai/status', async (ctx) => {
    return {
      configured: Boolean(ctx.config.agnesApiKey),
      baseUrl: ctx.config.agnesBaseUrl,
      textModels: [...TEXT_MODEL_WHITELIST],
      imageModels: [...IMAGE_MODEL_WHITELIST],
      defaultTextModel: DEFAULT_TEXT_MODEL,
      defaultImageModel: DEFAULT_COVER_IMAGE_MODEL,
      defaultAvatarImageModel: DEFAULT_AVATAR_IMAGE_MODEL,
    }
  })

  /* ---------- 2. 角色工坊文本辅助生成（示例对话 / 故事开端） ---------- */
  router.post('/api/ai/workshop-assist', async (ctx) => {
    const user = ctx.resolveUser()
    const rateKey = `ai:text:${user?.userId || clientIp(ctx.req)}`
    const limit = consume(rateKey, RULES.aiTextUser.capacity, RULES.aiTextUser.refillMs)
    if (!limit.allowed) {
      throw errors.rateLimited('AI 文本辅助请求过于频繁，请稍后再试', { retryAfterMs: limit.retryAfterMs })
    }

    const body = ctx.body || {}
    const model = sanitizeText(body.model || DEFAULT_TEXT_MODEL, 64)
    if (!TEXT_MODEL_WHITELIST.includes(model)) {
      throw errors.validation(`不支持的文本模型：${model}，仅允许：${TEXT_MODEL_WHITELIST.join(', ')}`)
    }

    const mode = sanitizeText(body.mode || 'all', 24)
    if (!['all', 'dialogues', 'openers'].includes(mode)) {
      throw errors.validation('mode 必须是 all / dialogues / openers')
    }

    const personaInput = (body.persona && typeof body.persona === 'object') ? body.persona : body
    const persona = {
      name: sanitizeText(personaInput.name, 40),
      age: parsePersonaAge(body),
      category: sanitizeText(personaInput.category, 40),
      playMode: sanitizeText(personaInput.playMode, 24),
      tagline: sanitizeText(personaInput.tagline, 120),
      profession: sanitizeText(personaInput.profession, 80),
      personality: sanitizeText(personaInput.personality, 240),
      speechStyle: sanitizeText(personaInput.speechStyle, 240),
      relationship: sanitizeText(personaInput.relationship, 160),
      background: sanitizeText(personaInput.background, 400),
      userCall: sanitizeText(personaInput.userCall, 40),
    }
    const hint = sanitizeText(body.hint ?? body.prompt, 300)

    // 输入机审风控（年龄 >= 24、红线词、导流词、外链）
    checkModerationInput(ctx, { ...persona, hint }, '输入设定')

    // 未配置 Key 时返回 503 降级
    requireConfigured(ctx.config)

    const upstreamUrl = `${ctx.config.agnesBaseUrl}/chat/completions`
    const { res: upstreamRes, text: rawText } = await postUpstreamJsonWithFormatFallback(
      ctx.config.agnesFetch,
      upstreamUrl,
      ctx.config.agnesApiKey,
      {
        model,
        temperature: 0.75,
        response_format: { type: 'json_object' },
        messages: buildWorkshopAssistMessages(persona, mode, hint),
      },
      UPSTREAM_TEXT_TIMEOUT_MS,
    )

    if (!upstreamRes.ok) {
      const safeMsg = redactSecrets(rawText.slice(0, 240), ctx.config.agnesApiKey)
      throw new HttpError(502, 'AI_UPSTREAM_ERROR', `上游文本服务调用失败（HTTP ${upstreamRes.status}）`, safeMsg ? { upstream: safeMsg } : undefined)
    }

    let upstreamJson = null
    try {
      upstreamJson = JSON.parse(rawText)
    } catch {
      throw new HttpError(502, 'AI_UPSTREAM_PARSE_ERROR', '上游文本服务返回了非 JSON 响应')
    }

    const content = upstreamJson?.choices?.[0]?.message?.content || ''
    const parsed = extractJsonObject(content)
    if (!parsed || typeof parsed !== 'object') {
      throw new HttpError(502, 'AI_INVALID_OUTPUT', 'AI 返回内容未能解析为有效 JSON，请重试')
    }

    const dialogues = (mode === 'all' || mode === 'dialogues') ? normalizeDialogues(parsed.dialogues) : []
    const openers = (mode === 'all' || mode === 'openers') ? normalizeOpeners(parsed.openers) : []

    if ((mode === 'all' || mode === 'dialogues') && dialogues.length === 0) {
      throw new HttpError(502, 'AI_EMPTY_OUTPUT', 'AI 未能生成有效的示例对话，请重试')
    }
    if ((mode === 'all' || mode === 'openers') && openers.length === 0) {
      throw new HttpError(502, 'AI_EMPTY_OUTPUT', 'AI 未能生成有效的故事开端建议，请重试')
    }

    // AI 产出二次机审风控
    checkModerationOutput(ctx, { dialogues, openers }, 'AI 生成的对话与开端')

    return {
      model,
      dialogues,
      openers,
    }
  })

  /* ---------- 3. 角色工坊生图代理（头像 / 封面） ---------- */
  router.post('/api/ai/generate-image', async (ctx) => {
    const user = ctx.resolveUser()
    const rateKey = `ai:image:${user?.userId || clientIp(ctx.req)}`
    const limit = consume(rateKey, RULES.aiImageUser.capacity, RULES.aiImageUser.refillMs)
    if (!limit.allowed) {
      throw errors.rateLimited('AI 生图请求过于频繁，请稍后再试', { retryAfterMs: limit.retryAfterMs })
    }

    const body = ctx.body || {}
    const kind = sanitizeText(body.kind || 'cover', 16).toLowerCase()
    if (!['cover', 'avatar'].includes(kind)) {
      throw errors.validation('kind 必须是 cover 或 avatar')
    }

    const defaultModel = kind === 'avatar' ? DEFAULT_AVATAR_IMAGE_MODEL : DEFAULT_COVER_IMAGE_MODEL
    const defaultRatio = kind === 'avatar' ? '1:1' : '3:4'
    const defaultSize = kind === 'avatar' ? '1K' : '2K'

    const model = sanitizeText(body.model || defaultModel, 64)
    if (!IMAGE_MODEL_WHITELIST.includes(model)) {
      throw errors.validation(`不支持的生图模型：${model}，仅允许：${IMAGE_MODEL_WHITELIST.join(', ')}`)
    }

    const ratio = sanitizeText(body.ratio || defaultRatio, 16)
    if (!ALLOWED_RATIOS.has(ratio)) {
      throw errors.validation(`不支持的比例：${ratio}`)
    }

    const size = sanitizeText(body.size || defaultSize, 16).toUpperCase()
    if (!ALLOWED_SIZES.has(size)) {
      throw errors.validation(`不支持的分辨率档位：${size}，仅允许 1K 或 2K`)
    }

    const personaInput = (body.persona && typeof body.persona === 'object') ? body.persona : body
    const persona = {
      name: sanitizeText(personaInput.name, 40),
      age: parsePersonaAge(body),
      category: sanitizeText(personaInput.category, 40),
      profession: sanitizeText(personaInput.profession, 80),
      appearance: sanitizeText(personaInput.appearance, 240),
      personality: sanitizeText(personaInput.personality, 180),
      tagline: sanitizeText(personaInput.tagline, 120),
    }
    const detailPrompt = sanitizeText(body.prompt ?? body.detailPrompt ?? body.keywords, 300)

    // 输入机审风控
    checkModerationInput(ctx, { ...persona, detailPrompt }, '生图提示词')

    // 未配置 Key 时返回 503 降级
    requireConfigured(ctx.config)

    const finalPrompt = buildImagePrompt(persona, kind, detailPrompt)
    const upstreamUrl = `${ctx.config.agnesBaseUrl}/images/generations`
    const { res: upstreamRes, text: rawText } = await postUpstreamJsonWithFormatFallback(
      ctx.config.agnesFetch,
      upstreamUrl,
      ctx.config.agnesApiKey,
      {
        model,
        prompt: finalPrompt,
        n: 1,
        ratio,
        size,
        response_format: 'b64_json',
      },
      UPSTREAM_IMAGE_TIMEOUT_MS,
    )

    if (!upstreamRes.ok) {
      const safeMsg = redactSecrets(rawText.slice(0, 240), ctx.config.agnesApiKey)
      throw new HttpError(502, 'AI_UPSTREAM_ERROR', `上游生图服务调用失败（HTTP ${upstreamRes.status}）`, safeMsg ? { upstream: safeMsg } : undefined)
    }

    let upstreamJson = null
    try {
      upstreamJson = JSON.parse(rawText)
    } catch {
      throw new HttpError(502, 'AI_UPSTREAM_PARSE_ERROR', '上游生图服务返回了非 JSON 响应')
    }

    const firstItem = Array.isArray(upstreamJson?.data) ? upstreamJson.data[0] : null
    if (!firstItem) {
      throw new HttpError(502, 'AI_EMPTY_IMAGE', '上游生图服务未返回图片结果')
    }

    const buffer = await resolveGeneratedImageBuffer(firstItem, ctx.config.agnesApiKey, ctx.config.agnesFetch)
    if (!buffer || !buffer.length) {
      throw new HttpError(502, 'AI_EMPTY_IMAGE', '生成的图片内容为空')
    }
    if (buffer.length > MAX_GENERATED_IMAGE_BYTES) {
      throw errors.tooLarge('生成的图片体积超过 10MB 限额')
    }

    const ext = detectImageType(buffer)
    if (!ext) {
      throw new HttpError(502, 'AI_INVALID_IMAGE_FORMAT', '上游返回的图片格式不受支持（仅允许 PNG/JPEG/WEBP）')
    }

    const filename = `${crypto.randomUUID()}.${ext}`
    const dir = ctx.config.uploadsDir
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, filename), buffer)

    return {
      _status: 201,
      url: `/uploads/${filename}`,
      model,
      kind,
      ratio,
      size,
    }
  })
}
