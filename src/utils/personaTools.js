// 角色详情与创作工坊通用工具：Token 估算、防崩规则实时开关、OOC 指令、开端建议与 SillyTavern V2 导出
import { formatRulebooksPromptBlock } from './ruleConflict.js'

export const DEFAULT_RULE_TOGGLES = {
  antiPuppet: true,
  antiOoc: true,
  strictFormat: true,
  silentBond: true,
}

export const PROMPT_VARIABLES = ['char', 'user', 'call', 'stage']

export function resolvePromptVariables(character = {}, overrides = {}, userPersona = null) {
  return {
    char: String(overrides.char || character.name || '角色'),
    user: String(overrides.user || userPersona?.name || '你'),
    call: String(overrides.call || userPersona?.callName || character.callShort || character.callYou || '你'),
    stage: String(overrides.stage || character.relationshipStageNote || '初识'),
  }
}

export function applyPromptVariables(text, character = {}, overrides = {}, userPersona = null) {
  const values = resolvePromptVariables(character, overrides, userPersona)
  let result = String(text || '').replace(/\{\{(char|user|call|stage)\}\}/g, (_, key) => values[key])
  const originalCall = character.callShort || character.callYou
  if (overrides.call?.trim() && originalCall && originalCall !== values.call && originalCall !== '你') {
    result = result.split(originalCall).join(values.call)
  }
  return result
}

export function buildUserPersonaBlock(userPersona = null) {
  if (!userPersona || typeof userPersona !== 'object') return ''
  const fields = [['姓名','name'],['称呼','callName'],['性别','gender'],['代词','pronouns'],['简介','bio'],['关系偏好','relationshipPreferences']]
  const lines = fields.map(([label,key]) => userPersona[key] ? `${label}：${typeof userPersona[key] === 'string' ? userPersona[key] : JSON.stringify(userPersona[key])}` : '').filter(Boolean)
  return lines.length ? `【用户身份牌】\n${lines.join('\n')}\n注：仅使用此身份牌中的用户信息；不得推断、引用或泄露其他用户的数据。` : ''
}

const loreEntries = books => (books || []).filter(b => b && b.enabled !== false && b.mounted !== false).flatMap(b => (b.entries || []).filter(e => e && e.enabled !== false).map(e => ({ ...e, name: e.title || e.name, keys: e.keywords ?? e.keys, insertion_order: e.sortOrder ?? e.insertion_order, comment: e.triggerCondition?.note || e.comment, bookName: b.title || b.name || '' })))
export function formatLorebooksBlock(lorebooks = []) { return loreEntries(lorebooks).map(e => `【世界书：${e.name || e.bookName || '条目'}】\n${e.content || ''}`).join('\n\n') }
export function lorebooksToCharacterBook(lorebooks = [], personaName = '') {
  return { name: personaName || '世界书', entries: loreEntries(lorebooks).map((e,i) => ({ name: e.name || '条目', keys: Array.isArray(e.keys) ? e.keys : (e.keys ? [e.keys] : []), content: e.content || '', enabled: e.enabled !== false, insertion_order: e.insertion_order ?? i, priority: e.priority ?? 10, comment: e.comment || '', extensions: e.extensions || {} })) }
}
export function buildStandaloneLorebookJson(lorebook = {}) { return { name: lorebook.title || lorebook.name || '世界书', entries: (lorebook.entries || []).map((e,i) => ({ name: e.title || e.name || '条目', keys: Array.isArray(e.keywords ?? e.keys) ? (e.keywords ?? e.keys) : ((e.keywords ?? e.keys) ? [e.keywords ?? e.keys] : []), content: e.content || '', enabled: e.enabled !== false, insertion_order: e.sortOrder ?? e.insertion_order ?? i, priority: e.priority ?? 10, comment: e.triggerCondition?.note || e.comment || '', extensions: e.extensions || {} })) } }

export const CATEGORY_LABELS = { general:'通用', call:'称呼', diet:'忌口', promise:'约定', date:'重要日期', taboo:'雷点', preference:'偏好', event:'事件', emotion:'情绪', relationship:'关系', fact:'事实' }
export function formatLayeredMemoriesBlock(memories = [], { includeExpired = false, today = '' } = {}) {
  const rows = Array.isArray(memories) ? memories : []
  const core = rows.filter(m => m && (m.layer === 'core' || m.type === 'core' || m.isCore))
  const situationalAll = rows.filter(m => m && !core.includes(m))
  const expired = situationalAll.filter(m => !includeExpired && today && m.expiresAt && m.expiresAt < today)
  const situational = situationalAll.filter(m => !expired.includes(m))
  const render = m => { const fields = m.fields && typeof m.fields === 'object' ? Object.entries(m.fields).map(([k,v])=>`${k}：${v}`).join('；') : (m.content || m.detail || m.text || ''); return `- ${m.title || m.name || '记忆'}${m.category ? `（${CATEGORY_LABELS[m.category] || m.category}）` : ''}：${fields}` }
  const parts = []
  if (core.length) parts.push(`【核心常驻记忆】\n${core.map(render).join('\n')}`)
  if (situational.length) parts.push(`【情景记忆】\n${situational.map(m => `- 关键词：${(m.keywords || m.triggers || []).join ? (m.keywords || m.triggers || []).join('、') : (m.keywords || '')}\n  ${render(m)}`).join('\n')}`)
  return { text: parts.join('\n\n'), coreCount: core.length, situationalCount: situational.length, expiredSkippedCount: expired.length }
}

export const RULE_TOGGLE_OPTIONS = [
  {
    key: 'antiPuppet',
    label: '防代打铁律',
    hint: '严禁 AI 替你说话、做动作或描写你的心理活动',
  },
  {
    key: 'antiOoc',
    label: '防 OOC 边界',
    hint: '锁死角色性格反差与相处红线，不滑向油腻说教',
  },
  {
    key: 'strictFormat',
    label: '三层分层格式',
    hint: '强制按 [环境] / (动作) / 原话 分行并锁定第一人称',
  },
  {
    key: 'silentBond',
    label: '静默数值协议',
    hint: '禁止在聊天正文泄露亲密度数值或系统提示框',
  },
]

export const OOC_COMMANDS = [
  {
    id: 'ooc-anti-puppet',
    title: '拉回防代打与第一人称',
    desc: '当 AI 开始替你接话或写第三人称小说旁白时使用',
    command: '【OOC：请严格使用第一人称「我」扮演角色本身，严禁替「你（用户）」描写任何动作、心理或台词，只写你自己的反应。】',
  },
  {
    id: 'ooc-format',
    title: '恢复三层分层格式',
    desc: '当对话变回一大段散文、动作和说话混在一起时使用',
    command: '【OOC：请恢复三层分隔格式回复：切换场景时首行写 [环境：...]，动作神态单独放进（...）中，说出口的原话另起一行不加引号。】',
  },
  {
    id: 'ooc-tone',
    title: '纠偏人设语气（防说教）',
    desc: '当角色突然变温柔老好人、油腻霸总或开始讲大道理时使用',
    command: '【OOC：收起说教与客套，立刻回到角色原本的性格反差、说话口吻和专属称呼，保持日常克制的真实质感。】',
  },
  {
    id: 'ooc-advance',
    title: '自然推进剧情 / 给台阶',
    desc: '聊到卡住、原地打转时，让角色主动递出一个小事件',
    command: '【OOC：请保留当前人设口吻，在下一条回复里顺手带出一个具体的生活细节或小事件推进剧情，不要重复上一轮句式。】',
  },
  {
    id: 'ooc-recap',
    title: '仅整理记忆（不入正文）',
    desc: '长对话后让 AI 复盘你们的约定与状态，方便继续聊',
    command: '【OOC：请暂停演绎，用 3–5 条简短要点总结目前为止的剧情进展、重要约定与角色当前心情；确认收到后我再继续接戏。】',
  },
]

/**
 * 估算 Prompt 字符数、非空白字数、行数与近似 Token 数（兼顾中文与英文混合）。
 * @param {string} text
 */
export function estimatePromptStats(text) {
  const raw = String(text || '')
  if (!raw) {
    return { chars: 0, compactChars: 0, lines: 0, cjkCount: 0, estimatedTokens: 0 }
  }
  const cjkMatches = raw.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g)
  const cjkCount = cjkMatches ? cjkMatches.length : 0
  const compactChars = raw.replace(/\s+/g, '').length
  const nonCjkChars = Math.max(0, compactChars - cjkCount)
  const lines = raw.split(/\r?\n/).length
  const estimatedTokens = Math.max(1, Math.round(cjkCount * 1.45 + nonCjkChars * 0.38))
  return {
    chars: raw.length,
    compactChars,
    lines,
    cjkCount,
    estimatedTokens,
  }
}

/**
 * 实时将「防崩规则开关」应用到生成的 Prompt 文本上。
 * 当某项规则关闭时，剔除对应强制段落或补充放开说明，确保字符数与 Token 数实时变化。
 */
export function applyRuleTogglesToPrompt(rawPrompt, character = null, toggles = DEFAULT_RULE_TOGGLES) {
  const opts = { ...DEFAULT_RULE_TOGGLES, ...(toggles || {}) }
  let text = String(rawPrompt || '').trim()
  if (!text) return ''

  const lines = text.split('\n')
  const filteredLines = []
  let inOutputFormatBlock = false

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]

    if (line.startsWith('【输出格式与视角铁律')) {
      inOutputFormatBlock = true
      if (!opts.strictFormat) continue
    } else if (inOutputFormatBlock && line.startsWith('【') && !line.startsWith('【状态栏')) {
      inOutputFormatBlock = false
    }

    if (!opts.strictFormat) {
      if (inOutputFormatBlock) continue
      if (line.includes('输出格式铁律') || line.includes('三层分隔')) continue
    }

    if (!opts.antiPuppet) {
      if (line.includes('防代打') || line.includes('严禁替用户') || line.includes('严禁角色反转')) continue
    }

    if (!opts.antiOoc) {
      if (line.includes('防 OOC') || line.includes('防OOC') || line.includes('相处雷点')) continue
    }

    if (!opts.silentBond) {
      if (line.includes('静默属性同步铁律') || line.includes('严禁在聊天框正文输出任何属性数值')) continue
    }

    filteredLines.push(line)
  }

  let out = filteredLines.join('\n').replace(/\n{3,}/g, '\n\n').trim()

  const disabledNotes = []
  if (!opts.antiPuppet) disabledNotes.push('已关闭「防代打铁律」：允许 AI 根据剧情需要顺带描写轻量互动或用户侧反应。')
  if (!opts.antiOoc) disabledNotes.push('已关闭「防 OOC 边界」：允许角色在剧情张力下适度突破原有克制边界。')
  if (!opts.strictFormat) disabledNotes.push('已关闭「三层分层格式」：允许使用自由散文/自然对话格式回复，不强制拆行。')
  if (!opts.silentBond) disabledNotes.push('已关闭「静默数值协议」：不强制屏蔽关系状态/情绪标签提示。')

  if (disabledNotes.length > 0) {
    out = `${out}\n\n【实时规则微调（仅当前导出生效）】\n${disabledNotes.map(n => `- ${n}`).join('\n')}`
  } else if (character?.customCompiledPrompt) {
    // 自定义工作坊长 Prompt 本身已内嵌防呆规则，保持原样即可
    return out
  }

  return out
}

/**
 * 提取或补全 3 条「故事开端建议」。
 */
export function getStoryStarters(character) {
  if (!character || typeof character !== 'object') return []
  if (Array.isArray(character.storyStarters) && character.storyStarters.length > 0) {
    return character.storyStarters
      .map(item => String(item || '').trim())
      .filter(Boolean)
      .slice(0, 4)
  }

  const name = character.name || '他'
  const callYou = character.callShort || character.callYou || '你'
  const hook = character.scenarioGoal?.hook
  const mem = Array.isArray(character.memories) ? character.memories[0] : ''
  const quoteLine = Array.isArray(character.quotes) && character.quotes[0]?.line ? character.quotes[0].line : ''

  const starters = []
  if (hook) {
    starters.push(`顺着开局试探接话：先别解释，直接把刚才发生的小事递到 ${name} 面前看反应。`)
  } else {
    starters.push(`刚推门回家就撞见 ${name} 在等「${callYou}」，你顺手把手里的热饮/外套递过去问他怎么还没睡。`)
  }
  if (mem) {
    starters.push(`旧事重提切入：翻出「${mem.slice(0, 36)}」这件事试探他有没有记在心里。`)
  } else {
    starters.push(`轻微吃醋/拉扯测试：故意晚回十分钟消息，只回一句「刚才在外面忙」，看 ${name} 怎么把话圆回来。`)
  }
  if (quoteLine) {
    starters.push(`接住他的口头禅「${quoteLine.slice(0, 28)}${quoteLine.length > 28 ? '…' : ''}」反向逗他破防或讨要承诺。`)
  } else {
    starters.push(`深夜情绪树洞开场：直接把今天最委屈或最累的一件小事告诉 ${name}，看他怎么哄「${callYou}」。`)
  }
  return starters.slice(0, 3)
}

/**
 * 构建标准 SillyTavern Character Card V2（chara_card_v2）JSON 对象。
 * 严格隔离并剔除所有私人记忆（privateMemories / private_memories）。
 */
export function buildSillyTavernCardV2(character, { prompt = '', activePos = null, author = '', variables = {}, userPersona = null, lorebooks = [], rulebooks = [], generationHints = null, layeredMemories = null } = {}) {
  const safeChar = character && typeof character === 'object' ? { ...character } : {}
  // 显式剥离私人记忆，防止任何私人隐私泄露到导出文件中
  delete safeChar.privateMemories
  delete safeChar.private_memories

  const pos = activePos || safeChar.positions?.[0] || {}
  const dialogues = Array.isArray(safeChar.exampleDialogues) && safeChar.exampleDialogues.length > 0
    ? safeChar.exampleDialogues
    : (Array.isArray(safeChar.quotes)
        ? safeChar.quotes.slice(0, 3).map(q => ({
            user: `（关于「${q.scene || '日常'}」对${safeChar.name || '你'}开口）`,
            ai: q.line || safeChar.catch || '',
          }))
        : [])

  const mesExample = dialogues
    .filter(d => d && (d.user || d.ai))
    .map(d => `<START>\n{{user}}: ${String(d.user || '').trim()}\n{{char}}: ${String(d.ai || '').trim()}`)
    .join('\n\n')

  const descriptionParts = [
    safeChar.identity ? `身份定位：${safeChar.identity}` : '',
    safeChar.desc ? `角色简介：${safeChar.desc}` : '',
    safeChar.appearance ? `外貌感官：${safeChar.appearance}` : '',
    safeChar.deepProfile ? `深层底色：${safeChar.deepProfile}` : '',
  ].filter(Boolean)

  const personalityParts = [
    safeChar.personality?.surface ? `表面：${safeChar.personality.surface}` : '',
    safeChar.personality?.inner ? `内在：${safeChar.personality.inner}` : '',
    safeChar.personality?.contrast ? `反差：${safeChar.personality.contrast}` : '',
  ].filter(Boolean)

  const scenarioText = [
    safeChar.relationship?.dynamic || safeChar.relationLine || '',
    safeChar.scenarioGoal?.hook ? `开局情境：${safeChar.scenarioGoal.hook}` : '',
    safeChar.scenarioGoal?.target ? `互动目标：${safeChar.scenarioGoal.target}` : '',
  ]
    .filter(Boolean)
    .join('\n')

  const starters = getStoryStarters(safeChar)

  const rawPromptText = String(prompt || '').trim()
  const personaBlock = rawPromptText.includes('【用户身份牌】') ? '' : buildUserPersonaBlock(userPersona)
  // V2 是公开角色卡，调用方即使误传私人记忆也不得进入卡片。
  const memoriesBlock = ''
  const ruleBlock = rulebooks?.length ? formatRulebooksPromptBlock(rulebooks, generationHints) : ''
  const loreBlock = formatLorebooksBlock(lorebooks)
  const systemPrompt = [rawPromptText, personaBlock, loreBlock, memoriesBlock, ruleBlock].filter(Boolean).join('\n\n')
  const card = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: safeChar.name || '未命名角色',
      description: descriptionParts.join('\n\n'),
      personality: personalityParts.join('\n'),
      scenario: scenarioText,
      first_mes: pos.opening || safeChar.catch || '',
      mes_example: mesExample,
      creator_notes: [
        safeChar.relationshipStageNote || '',
        safeChar.relationship?.boundary ? `相处红线：${safeChar.relationship.boundary}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      system_prompt: systemPrompt,
      post_history_instructions: safeChar.antiPuppetRule || '',
      alternate_greetings: starters,
      tags: Array.isArray(safeChar.tags) ? safeChar.tags : [],
      creator: author || safeChar.authorName || '管我一下工坊',
      character_version: '1.0',
      extensions: {
        guanwo: {
          id: safeChar.id || '',
          playMode: safeChar.playMode || '长期陪伴',
          category: safeChar.category || '',
          scale: safeChar.scale || '',
          callYou: safeChar.callYou || '',
          storyStarters: starters,
          userPersona: userPersona || null,
          lorebooks: lorebooks || [],
          rulebooks: rulebooks || [],
          generationHints: generationHints || null,
        },
      },
    },
  }
  for (const key of ['description', 'personality', 'scenario', 'first_mes', 'mes_example', 'creator_notes', 'system_prompt', 'post_history_instructions']) {
    card.data[key] = applyPromptVariables(card.data[key], safeChar, variables, userPersona)
  }
  card.data.alternate_greetings = card.data.alternate_greetings.map(value => applyPromptVariables(value, safeChar, variables, userPersona))
  card.data.character_book = lorebooksToCharacterBook(lorebooks, safeChar.name || '')
  return card
}

export function buildPortableExportPack(character, options = {}) {
  const { userPersona = null, lorebooks = [], rulebooks = [], generationHints = null, layeredMemories = null, ...cardOptions } = options
  const safeCharacter = character && typeof character === 'object' ? { ...character } : {}
  delete safeCharacter.privateMemories; delete safeCharacter.private_memories
  let memories
  if (Array.isArray(layeredMemories)) {
    memories = formatLayeredMemoriesBlock(layeredMemories, { includeExpired: options.includeExpired, today: options.today })
  } else if (layeredMemories && typeof layeredMemories === 'object' && Array.isArray(layeredMemories.entries)) {
    memories = formatLayeredMemoriesBlock(layeredMemories.entries, { includeExpired: options.includeExpired, today: options.today })
  } else if (layeredMemories && typeof layeredMemories === 'object' && 'text' in layeredMemories) {
    memories = layeredMemories
  } else {
    memories = formatLayeredMemoriesBlock([], { includeExpired: options.includeExpired, today: options.today })
  }
  const sillyTavernV2 = buildSillyTavernCardV2(safeCharacter, { ...cardOptions, userPersona, lorebooks, rulebooks, generationHints })
  const systemPrompt = [sillyTavernV2.data.system_prompt, memories.text].filter(Boolean).join('\n\n')
  return { packVersion: '1.0', exportedAt: new Date().toISOString(), character: safeCharacter, userPersona, lorebooks, rulebooks, generationHints, memories, systemPrompt, sillyTavernV2 }
}

/**
 * 触发浏览器下载 JSON 文件。
 */
export function downloadJsonFile(filename, data) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2)
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return true
}
