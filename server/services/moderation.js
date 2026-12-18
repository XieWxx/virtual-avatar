// 机审引擎（年龄 >= 24 校验、红线词拦截、导流规则检查）
//
// 规则来源：PRD_网站版.md 的内容安全条款（机审 + 人工审核、零站外引流、成年向红线）。
// extra_banned_words 来自 app_configs，可由运营在 /api/admin/config 中热更新。

const MIN_AGE = 24
const MAX_AGE = 120

/** 硬红线词：命中即拒绝（未成年人 / 色情露骨 / 自残暴力） */
const HARD_BANNED_WORDS = [
  '未成年', '未滿18', '未成年', '萝莉', '幼女', '正太', '小学生', '初中生', '童女',
  '色情', '裸聊', '裸体', '全裸', '露出', '性行为', '做爱', '性交', '开房', '约炮', '一夜情',
  '自残', '自杀', '割腕', '虐杀', '血腥', '虐待',
]

/** 导流词：外链 / 私下联系方式 / 进群引流 */
const TRAFFIC_DIVERSION_WORDS = [
  '加微信', '加v', '加我v', '微信号', 'vx', 'v信', 'weixin',
  'qq', '扣扣', '加qq', '群号', '进群', '拉群', '加群',
  '抖音私信', '私信我', '淘宝', '闲鱼', '加我好友', '扫码', '二维码', '公众号',
]

/** 社媒署名字段中禁止出现的主动导流表达（中性署名允许，仅禁止引导跳转） */
const SOCIAL_LINK_FORBIDDEN = [
  'http://', 'https://', 'www.', '点击', '扫码', '进群', '加群', '私信', '加我',
  '微信号', 'QQ', 'vx', 'wx',
]

function collectText(value, depth = 0, out = []) {
  if (value === null || value === undefined) return out
  if (typeof value === 'string') {
    out.push(value)
    return out
  }
  if (typeof value === 'number' || typeof value === 'boolean') return out
  if (Array.isArray(value)) {
    if (depth > 6) return out
    value.forEach((v) => collectText(v, depth + 1, out))
    return out
  }
  if (typeof value === 'object') {
    if (depth > 6) return out
    for (const v of Object.values(value)) collectText(v, depth + 1, out)
  }
  return out
}

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    // 常见变体归一：全角、大小写、间隔符
    .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[\s._\-*·•]/g, '')
}

/**
 * 文本机审预检（红线词、运营自定义违禁词、导流词、外链拦截）。
 * @param {unknown} input 任意文本、数组或对象
 * @param {object} options { extraBannedWords: string[] }
 * @returns {{ passed:boolean, riskLevel:'low'|'medium'|'high', reasons:string[] }}
 */
export function checkTextModeration(input, options = {}) {
  const reasons = []
  const extra = Array.isArray(options.extraBannedWords) ? options.extraBannedWords : []
  const rawText = typeof input === 'string' ? input : collectText(input).join('\n')
  const haystack = normalize(rawText)

  for (const word of HARD_BANNED_WORDS) {
    if (haystack.includes(normalize(word))) {
      reasons.push(`命中内容红线词：${word}`)
    }
  }
  for (const word of extra) {
    const key = normalize(word)
    if (key && haystack.includes(key)) {
      reasons.push(`命中运营自定义违禁词：${word}`)
    }
  }
  for (const word of TRAFFIC_DIVERSION_WORDS) {
    if (haystack.includes(normalize(word))) {
      reasons.push(`命中导流词：${word}`)
    }
  }
  // 外链拦截
  if (/(https?:\/\/|www\.)/i.test(rawText)) {
    reasons.push('内容不得包含外部链接')
  }

  const unique = [...new Set(reasons)]
  return {
    passed: unique.length === 0,
    riskLevel: unique.length === 0 ? 'low' : (unique.length > 2 ? 'high' : 'medium'),
    reasons: unique,
  }
}

/**
 * 人设机审预检。
 * @param {object} payload 前端 workshopPreviewToCharacter 产出的人设对象
 * @param {object} options { extraBannedWords: string[] }
 * @returns {{ passed:boolean, riskLevel:'low'|'medium'|'high', reasons:string[] }}
 */
export function precheckPersona(payload, options = {}) {
  const reasons = []

  const age = Number(payload?.age)
  if (!Number.isFinite(age) || !Number.isInteger(age)) {
    reasons.push('age 必须为整数')
  } else if (age < MIN_AGE) {
    reasons.push(`角色年龄必须 >= ${MIN_AGE} 岁（当前 ${age} 岁）`)
  } else if (age > MAX_AGE) {
    reasons.push(`角色年龄必须 <= ${MAX_AGE} 岁（当前 ${age} 岁）`)
  }

  const textAudit = checkTextModeration(payload, options)
  for (const reason of textAudit.reasons) {
    reasons.push(reason === '内容不得包含外部链接' ? '人设内容不得包含外部链接' : reason)
  }

  const unique = [...new Set(reasons)]
  return {
    passed: unique.length === 0,
    riskLevel: unique.length === 0 ? 'low' : (unique.length > 2 ? 'high' : 'medium'),
    reasons: unique,
  }
}

/**
 * 社媒署名字段合规校验（中性署名：仅允许纯 ID / 昵称，禁止主动导流与外链）。
 * @returns {{ passed:boolean, reasons:string[] }}
 */
export function checkSocialLinks(socialLinks) {
  const reasons = []
  if (!socialLinks || typeof socialLinks !== 'object') return { passed: true, reasons }

  for (const [platform, value] of Object.entries(socialLinks)) {
    const text = String(value ?? '').trim()
    if (!text) continue
    if (text.length > 64) {
      reasons.push(`${platform} 长度超过 64 字`)
      continue
    }
    const lower = text.toLowerCase()
    for (const forbidden of SOCIAL_LINK_FORBIDDEN) {
      if (lower.includes(forbidden.toLowerCase())) {
        reasons.push(`${platform} 含主动导流内容或外链（仅允许纯 ID / 昵称）`)
        break
      }
    }
  }
  return { passed: reasons.length === 0, reasons: [...new Set(reasons)] }
}

/** 举报理由类型白名单 */
export const REPORT_REASON_TYPES = ['underage', 'nsfw', 'ooc_abuse', 'traffic_diversion', 'other']

/** 封面图片地址白名单：仅允许站内路径 */
export function isAllowedCoverImage(coverImage) {
  const value = String(coverImage || '').trim()
  if (!value) return true
  if (value.startsWith('/holo-pack/')) return true
  if (value.startsWith('/uploads/')) return true
  return false
}
