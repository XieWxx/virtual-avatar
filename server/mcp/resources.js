// character:///{code} 资源读取实现
//
// 返回角色完整 Markdown 设定、规则、立场、标签与表情包目录。
// 安全红线：绝不包含任何用户的私人记忆本（private_memories）。

import { isValidShortCode } from '../services/shortCode.js'

export const RESOURCE_TEMPLATES = [
  {
    uriTemplate: 'character:///{code}',
    name: '角色人设与指令卡片',
    mimeType: 'text/markdown',
  },
]

function parseProfile(row) {
  try {
    return JSON.parse(row.profile_json)
  } catch {
    return {}
  }
}

function section(title, body) {
  if (!body) return null
  return `## ${title}\n${body}`
}

/**
 * 渲染角色 Markdown 卡片。
 * @param {object} db
 * @param {string} code 6 位短码
 * @param {string} userId 当前调用方（用于「未过审但属于本人」的可读性判断）
 */
export function renderCharacterResource(db, code, userId) {
  const normalized = String(code || '').trim().toUpperCase()
  if (!isValidShortCode(normalized)) {
    const err = new Error('短码格式不正确（必须为 6 位且不含 0 / O / 1 / I）')
    err.rpcCode = -32002
    throw err
  }

  const row = db.get(
    `SELECT p.* FROM short_codes s JOIN personas p ON p.id = s.persona_id WHERE s.code = ?`,
    normalized,
  )
  if (!row) {
    const err = new Error(`资源不存在：character:///${normalized}`)
    err.rpcCode = -32002
    throw err
  }
  if ((row.audit_status !== 'approved' || row.visibility === 'private') && !(userId && row.author_user_id === userId)) {
    const err = new Error(`资源不可读：character:///${normalized}`)
    err.rpcCode = -32002
    throw err
  }

  const profile = parseProfile(row)
  const { privateMemories, private_memories, socialLinks, social_links, ...safe } = profile

  const stickers = Array.isArray(safe.stickers) ? safe.stickers : []
  const achievements = Array.isArray(safe.achievements) ? safe.achievements : []
  const tags = Array.isArray(safe.tags) ? safe.tags : []

  const lines = []
  lines.push(`# ${row.name}（${row.age}岁 · 成年人）｜${row.identity || row.type_label || ''}`)
  lines.push('')
  lines.push(`- 短码：\`${normalized}\`　角色 ID：\`${row.id}\``)
  lines.push(`- 模式：${row.play_mode}　关系阶段：${safe.relationshipStage || '已确认'}　尺度标注：${safe.scale || '暧昧'}`)
  lines.push(`- 分类：${row.category}　类型：${row.type_label || '—'}`)
  if (tags.length) lines.push(`- 标签：${tags.join(' / ')}`)

  const person = safe.personality
  if (person) {
    lines.push('')
    lines.push(section('核心反差', [
      person.surface ? `- 表面：${person.surface}` : null,
      person.inner ? `- 内在：${person.inner}` : null,
      person.contrast ? `- 反差：${person.contrast}` : null,
    ].filter(Boolean).join('\n')))
  }

  if (safe.howMet || safe.deepProfile) {
    lines.push('')
    lines.push(section('初识来历', safe.howMet || safe.deepProfile))
  }

  if (safe.relationship) {
    const rel = safe.relationship
    lines.push('')
    lines.push(section('关系立场', [
      rel.dynamic ? `- 关系动态：${rel.dynamic}` : null,
      rel.jealousy ? `- 吃醋点：${rel.jealousy}` : null,
      rel.boundary ? `- 雷点：${rel.boundary}` : null,
    ].filter(Boolean).join('\n')))
  }

  if (Array.isArray(safe.rules) && safe.rules.length) {
    lines.push('')
    lines.push(section('行为规则', safe.rules.map((r) => `- ${r}`).join('\n')))
  }

  if (Array.isArray(safe.quotes) && safe.quotes.length) {
    lines.push('')
    lines.push(section('招牌台词', safe.quotes.map((q) => `- ${q}`).join('\n')))
  }

  if (Array.isArray(safe.emotions) && safe.emotions.length) {
    lines.push('')
    lines.push(section('情绪反应', safe.emotions.map((e) => `- ${e}`).join('\n')))
  }

  if (stickers.length) {
    lines.push('')
    lines.push(section('表情包目录', stickers.map((s) => `- \`${s.id || ''}\` [${s.mood || ''}] ${s.label || ''}｜${s.caption || ''}`).join('\n')))
  }

  if (achievements.length) {
    lines.push('')
    lines.push(section('成就图鉴', achievements.map((a) => `- \`${a.id}\` ${a.title || ''}（${a.rarity || ''}）${a.condition ? `：${a.condition}` : ''}`).join('\n')))
  }

  if (safe.compiledPrompt) {
    lines.push('')
    lines.push('## 编译后系统指令')
    lines.push('```text')
    lines.push(safe.compiledPrompt)
    lines.push('```')
  }

  return lines.join('\n')
}

/** 当前用户可访问的角色资源列表 */
export function listCharacterResources(db, userId) {
  const rows = db.all(
    `SELECT p.id, p.name, p.identity, s.code FROM short_codes s JOIN personas p ON p.id = s.persona_id
      WHERE p.audit_status = 'approved' AND p.visibility = 'public' ORDER BY p.source_type, p.id`,
  )
  return rows.map((row) => ({
    uri: `character:///${row.code}`,
    name: row.name,
    description: row.identity || `角色 ${row.name} 的人设与指令卡片`,
    mimeType: 'text/markdown',
  }))
}
