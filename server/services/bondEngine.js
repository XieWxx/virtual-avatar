// 用户专属关系属性引擎（服务端副本）
//
// 与 src/utils/userBonds.js 严格对齐：目录常量、维度预设、静默对话的关键词增量规则
// 与群像成员嫉妒联动逻辑，均由只读切片逐字提取自前端实现（生成过程不修改 src/），
// 因此服务端算出的 metrics / memberMetrics / moodTag 与前端本地引擎完全一致。
//
// 与前端版的唯一差异：不读写 localStorage、不派发 CustomEvent，
// 而是把「计算」与「落库」分离（computeSilentTurn 只负责算，路由负责写库）。

export const BOND_METRIC_GROUPS = [
  {
    "id": "temp",
    "label": "情感温度",
    "desc": "熟悉感、心动偏爱与旧账恨意"
  },
  {
    "id": "tension",
    "label": "博弈掌控",
    "desc": "吃醋波动、排他占有与双向管教"
  },
  {
    "id": "desire",
    "label": "欲望与终局",
    "desc": "成年向张力与长期绑定意愿"
  },
  {
    "id": "custom",
    "label": "作者自定义",
    "desc": "创作者补充的专属维度"
  }
]

export const BOND_METRIC_CATALOG = [
  {
    "key": "intimacy",
    "label": "亲密度",
    "group": "temp",
    "barColor": "#6a4bd0",
    "badgeBg": "#ece8fa",
    "badgeText": "#5747a8",
    "hint": "日常边界与熟悉程度（决定是否给备用钥匙/随时进屋）",
    "lowDesc": "保持礼貌距离",
    "highDesc": "彻底越过客套边界"
  },
  {
    "key": "love",
    "label": "爱意值",
    "group": "temp",
    "barColor": "#e11d48",
    "badgeBg": "#fff1f2",
    "badgeText": "#be123c",
    "hint": "偏心、心软与主动为你破例的心动程度",
    "lowDesc": "尚未彻底动心",
    "highDesc": "明目张胆的偏爱"
  },
  {
    "key": "hate",
    "label": "恨意值",
    "group": "temp",
    "barColor": "#475569",
    "badgeBg": "#f1f5f9",
    "badgeText": "#334155",
    "hint": "怨怼、防备、旧账未清或不服气的对抗张力",
    "lowDesc": "无敌意与心结",
    "highDesc": "嘴硬记仇、针锋相对"
  },
  {
    "key": "trust",
    "label": "信任度",
    "group": "temp",
    "barColor": "#0d9488",
    "badgeBg": "#f0fdfa",
    "badgeText": "#0f766e",
    "hint": "安全感与交底程度（决定是否愿意展示脆弱与秘密）",
    "lowDesc": "仍在试探防备",
    "highDesc": "肯交出软肋与秘密"
  },
  {
    "key": "jealousy",
    "label": "醋意值",
    "group": "tension",
    "barColor": "#d97706",
    "badgeBg": "#fffbeb",
    "badgeText": "#b45309",
    "hint": "当前吃醋与在意他人出现的即时波动值",
    "lowDesc": "情绪平稳松弛",
    "highDesc": "醋意上头、阴阳/黏人追问"
  },
  {
    "key": "possessiveness",
    "label": "占有欲",
    "group": "tension",
    "barColor": "#7c3aed",
    "badgeBg": "#f5f3ff",
    "badgeText": "#6d28d9",
    "hint": "排他性与领地意识（不愿别人分走你的注意力）",
    "lowDesc": "尊重自由空间",
    "highDesc": "强领地意识（守底线不越界）"
  },
  {
    "key": "control",
    "label": "控制欲",
    "group": "tension",
    "barColor": "#1e293b",
    "badgeBg": "#f1f5f9",
    "badgeText": "#1e293b",
    "hint": "想替你做主 vs 面对你时愿主动低头交权的张力",
    "lowDesc": "习惯顺着你的步调",
    "highDesc": "暗中主导或反差交权"
  },
  {
    "key": "obedience",
    "label": "顺从度",
    "group": "tension",
    "barColor": "#6366f1",
    "badgeBg": "#eef2ff",
    "badgeText": "#4338ca",
    "hint": "被你管教、命令或哄一句就乖乖照做的程度",
    "lowDesc": "嘴硬反骨、爱顶嘴",
    "highDesc": "嘴上哼唧但立刻听话"
  },
  {
    "key": "desire",
    "label": "性欲",
    "group": "desire",
    "barColor": "#db2777",
    "badgeBg": "#fdf2f8",
    "badgeText": "#be185d",
    "hint": "成年人之间的身体吸引与克制荷尔蒙张力（纯爱清水自动隐藏）",
    "lowDesc": "纯精神/情绪陪伴",
    "highDesc": "近距离呼吸感与强烈吸引"
  },
  {
    "key": "marriage",
    "label": "婚姻意愿",
    "group": "desire",
    "barColor": "#b45309",
    "badgeBg": "#fef3c7",
    "badgeText": "#92400e",
    "hint": "长期绑定、见家长与共度余生的终身承诺倾向",
    "lowDesc": "仅看当下拉扯或陪伴",
    "highDesc": "认真规划余生与终身绑定"
  }
]

const CATALOG_MAP = Object.fromEntries(BOND_METRIC_CATALOG.map(m => [m.key, m]))

function clamp100(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(100, Math.round(n)))
}

function isPureScale(scaleText = '') {
  return String(scaleText).includes('纯爱')
}

// 内置角色 c1-c6 的专属默认启用矩阵（体现“各种属性自适应显示”）
export const BUILTIN_BOND_PRESETS = {
  "c1": [
    {
      "key": "intimacy",
      "initialValue": 74
    },
    {
      "key": "love",
      "initialValue": 82
    },
    {
      "key": "jealousy",
      "initialValue": 58
    },
    {
      "key": "possessiveness",
      "initialValue": 64
    },
    {
      "key": "obedience",
      "initialValue": 86
    },
    {
      "key": "marriage",
      "initialValue": 52
    }
  ],
  "c2": [
    {
      "key": "intimacy",
      "initialValue": 78
    },
    {
      "key": "love",
      "initialValue": 80
    },
    {
      "key": "trust",
      "initialValue": 76
    },
    {
      "key": "control",
      "initialValue": 62
    },
    {
      "key": "possessiveness",
      "initialValue": 70
    },
    {
      "key": "obedience",
      "initialValue": 82
    },
    {
      "key": "desire",
      "initialValue": 58
    },
    {
      "key": "marriage",
      "initialValue": 68
    }
  ],
  "c3": [
    {
      "key": "intimacy",
      "initialValue": 48
    },
    {
      "key": "love",
      "initialValue": 64
    },
    {
      "key": "hate",
      "initialValue": 26
    },
    {
      "key": "jealousy",
      "initialValue": 72
    },
    {
      "key": "possessiveness",
      "initialValue": 60
    },
    {
      "key": "obedience",
      "initialValue": 35
    }
  ],
  "c4": [
    {
      "key": "intimacy",
      "initialValue": 80
    },
    {
      "key": "love",
      "initialValue": 84
    },
    {
      "key": "trust",
      "initialValue": 92
    },
    {
      "key": "marriage",
      "initialValue": 64
    }
  ],
  "c5": [
    {
      "key": "intimacy",
      "initialValue": 54
    },
    {
      "key": "love",
      "initialValue": 72
    },
    {
      "key": "hate",
      "initialValue": 62
    },
    {
      "key": "jealousy",
      "initialValue": 66
    },
    {
      "key": "possessiveness",
      "initialValue": 84
    },
    {
      "key": "control",
      "initialValue": 78
    },
    {
      "key": "desire",
      "initialValue": 70
    },
    {
      "key": "marriage",
      "initialValue": 24
    }
  ],
  "c6": [
    {
      "key": "intimacy",
      "initialValue": 84
    },
    {
      "key": "love",
      "initialValue": 88
    },
    {
      "key": "trust",
      "initialValue": 90
    },
    {
      "key": "possessiveness",
      "initialValue": 42
    },
    {
      "key": "marriage",
      "initialValue": 74
    }
  ]
}

export function suggestBondMetricsForConfig({ type = '年下', scale = '暧昧拉扯', relationshipStage = '' } = {}) {
  const pure = isPureScale(scale) || type === '纯爱'
  const stageHigh = String(relationshipStage).includes('同居') || String(relationshipStage).includes('热恋') || String(relationshipStage).includes('确认')
  const baseIntimacy = stageHigh ? 72 : String(relationshipStage).includes('初遇') ? 28 : 54

  if (pure) {
    if (type === '搞笑') {
      return [
        { key: 'intimacy', initialValue: baseIntimacy },
        { key: 'trust', initialValue: 76 },
        { key: 'jealousy', initialValue: 22 },
      ]
    }
    return [
      { key: 'intimacy', initialValue: baseIntimacy },
      { key: 'love', initialValue: stageHigh ? 78 : 58 },
      { key: 'trust', initialValue: 82 },
      { key: 'marriage', initialValue: stageHigh ? 56 : 24 },
    ]
  }

  if (type === '宿敌' || type === '破镜') {
    return [
      { key: 'intimacy', initialValue: type === '破镜' ? 62 : 46 },
      { key: 'love', initialValue: 66 },
      { key: 'hate', initialValue: type === '宿敌' ? 64 : 52 },
      { key: 'jealousy', initialValue: 68 },
      { key: 'possessiveness', initialValue: 80 },
      { key: 'control', initialValue: 72 },
      { key: 'desire', initialValue: 64 },
      { key: 'marriage', initialValue: 22 },
    ]
  }

  if (type === '暗执') {
    return [
      { key: 'intimacy', initialValue: baseIntimacy },
      { key: 'love', initialValue: 84 },
      { key: 'jealousy', initialValue: 82 },
      { key: 'possessiveness', initialValue: 88 },
      { key: 'control', initialValue: 76 },
      { key: 'desire', initialValue: 68 },
      { key: 'marriage', initialValue: 60 },
    ]
  }

  if (type === '年上') {
    return [
      { key: 'intimacy', initialValue: baseIntimacy },
      { key: 'love', initialValue: 76 },
      { key: 'trust', initialValue: 72 },
      { key: 'control', initialValue: 64 },
      { key: 'possessiveness', initialValue: 68 },
      { key: 'obedience', initialValue: 78 },
      { key: 'desire', initialValue: 56 },
      { key: 'marriage', initialValue: 62 },
    ]
  }

  if (type === '群像') {
    return [
      { key: 'intimacy', initialValue: baseIntimacy },
      { key: 'love', initialValue: 62 },
      { key: 'hate', initialValue: 28 },
      { key: 'jealousy', initialValue: 60 },
      { key: 'possessiveness', initialValue: 64 },
      { key: 'control', initialValue: 52 },
      { key: 'desire', initialValue: 46 },
      { key: 'marriage', initialValue: 30 },
    ]
  }

  if (type === '女性') {
    return [
      { key: 'intimacy', initialValue: baseIntimacy },
      { key: 'love', initialValue: 78 },
      { key: 'trust', initialValue: 80 },
      { key: 'jealousy', initialValue: 44 },
      { key: 'possessiveness', initialValue: 48 },
      { key: 'marriage', initialValue: 58 },
    ]
  }

  // 年下 / 竹马 / 同龄 默认高互动组合
  return [
    { key: 'intimacy', initialValue: baseIntimacy },
    { key: 'love', initialValue: 74 },
    { key: 'jealousy', initialValue: 62 },
    { key: 'possessiveness', initialValue: 60 },
    { key: 'obedience', initialValue: type === '年下' ? 84 : 52 },
    { key: 'desire', initialValue: String(scale).includes('高张力') || String(scale).includes('偏执') ? 62 : 42 },
    { key: 'marriage', initialValue: stageHigh ? 50 : 28 },
  ]
}

export function normalizeBondMetricItem(item) {
  const meta = CATALOG_MAP[item.key]
  return {
    key: item.key,
    label: item.label || meta?.label || item.key,
    group: item.group || meta?.group || 'custom',
    barColor: item.barColor || meta?.barColor || '#6a4bd0',
    badgeBg: item.badgeBg || meta?.badgeBg || '#ece8fa',
    badgeText: item.badgeText || meta?.badgeText || '#5747a8',
    hint: item.hint || meta?.hint || '创作者自定义关系属性',
    lowDesc: item.lowDesc || meta?.lowDesc || '仍处在低位区间，保持克制与距离感',
    highDesc: item.highDesc || meta?.highDesc || '已进入高位区间，情绪与行动明显外显',
    initialValue: clamp100(item.initialValue ?? item.value ?? 50),
    isCustom: !meta || Boolean(item.isCustom),
  }
}

export function getEffectiveBondSchema(character) {
  if (!character) return []
  if (Array.isArray(character.bondSchema) && character.bondSchema.length > 0) {
    return character.bondSchema.map(normalizeBondMetricItem)
  }
  if (BUILTIN_BOND_PRESETS[character.id]) {
    return BUILTIN_BOND_PRESETS[character.id].map(normalizeBondMetricItem)
  }
  const guessedType =
    character.age === '群像' || (character.groupCast && character.groupCast.length > 0)
      ? '群像'
      : (character.typeLabel || '').includes('宿敌')
      ? '宿敌'
      : (character.typeLabel || '').includes('年上')
      ? '年上'
      : (character.typeLabel || '').includes('纯爱') || character.scale === '纯爱'
      ? '纯爱'
      : '年下'
  return suggestBondMetricsForConfig({
    type: guessedType,
    scale: character.scale || '暧昧拉扯',
    relationshipStage: character.relationshipStageNote || character.relationshipStage || '',
  }).map(normalizeBondMetricItem)
}

function buildInitialMemberValues(schema, member, idx) {
  const base = {}
  const seed = `${member?.name || ''}${member?.relation || ''}${member?.tag || ''}`
  schema.forEach(m => {
    let val = m.initialValue
    // 让群像成员在初始开局就自然呈现轻微差异（比如死对头恨意略高，年下醋意略高）
    if (m.key === 'hate' && (seed.includes('死对头') || seed.includes('拆台'))) val = clamp100(val + 26)
    if (m.key === 'jealousy' && (seed.includes('吃醋') || seed.includes('年下'))) val = clamp100(val + 16)
    if (m.key === 'control' && (seed.includes('组长') || seed.includes('大家长'))) val = clamp100(val + 18)
    if (m.key === 'love' && idx > 0) val = clamp100(val - (idx % 3) * 6)
    if (m.key === 'intimacy' && idx > 0) val = clamp100(val - (idx % 3) * 5)
    base[m.key] = val
  })
  return base
}

/**
 * 静默对话增量计算（与 src/utils/userBonds.js 的 applySilentMcpTurn 内部逻辑逐字一致）。
 * @param {object} input
 * @param {object} input.character 角色档案（需要 groupCast 判定群像）
 * @param {Array}  input.schema   该角色启用的维度（getEffectiveBondSchema 结果）
 * @param {object} input.current  当前羁绊记录（metrics / memberMetrics / moodTag）
 * @param {string} input.userText 用户这一轮说的话
 * @param {string} input.memberName 点名的群像成员（可选）
 */
export function computeSilentTurn({ character, schema, current, userText = '', memberName = '' }) {
  const text = String(userText || '').trim()
  const enabledKeys = new Set(schema.map(m => m.key))
  const deltas = {}
  const addDelta = (key, delta) => {
    if (!enabledKeys.has(key) || !delta) return
    deltas[key] = (deltas[key] || 0) + delta
  }

  let moodTag = current.moodTag || '情绪牵动'
  let reason = '日常互动沉淀，外部 MCP 已静默微调专属档案'

  if (/别人|另一个|他好帅|朋友送|约我|加微信|聊天/.test(text)) {
    addDelta('jealousy', 14)
    addDelta('possessiveness', 6)
    addDelta('control', 4)
    addDelta('intimacy', -1)
    moodTag = '暗自吃醋 · 领地警戒'
    reason = '提及他人触发醋意与排他警戒'
  } else if (/抱|想你|亲|乖|心疼|靠过来|哄/.test(text)) {
    addDelta('love', 6)
    addDelta('intimacy', 5)
    addDelta('trust', 4)
    addDelta('obedience', 6)
    addDelta('jealousy', -8)
    addDelta('hate', -6)
    addDelta('desire', 5)
    addDelta('marriage', 4)
    moodTag = '心软沦陷 · 主动贴近'
    reason = '温柔安抚与亲密示好，爱意与亲密度上升'
  } else if (/嘴硬|管教|听话|跪下|闭嘴|不准|命令/.test(text)) {
    addDelta('obedience', 7)
    addDelta('control', -4)
    addDelta('intimacy', 3)
    addDelta('desire', 6)
    addDelta('hate', 2)
    moodTag = '嘴硬挑眉 · 反差顺从'
    reason = '触发「管教/拉扯」互动，顺从度与张力波动'
  } else if (/委屈|难过|哭|累|生病|发烧/.test(text)) {
    addDelta('trust', 7)
    addDelta('love', 6)
    addDelta('intimacy', 5)
    addDelta('hate', -8)
    addDelta('marriage', 5)
    moodTag = '心疼兜底 · 护短开启'
    reason = '向角色袒露真实脆弱，信任与心疼偏爱加深'
  } else if (/结婚|以后|余生|一直|一起住|未来/.test(text)) {
    addDelta('marriage', 10)
    addDelta('love', 5)
    addDelta('trust', 5)
    addDelta('intimacy', 4)
    moodTag = '认真动念 · 规划未来'
    reason = '触及长期承诺话题，婚姻意愿与信任升高'
  } else if (/讨厌|滚|分手|算了|别管我/.test(text)) {
    addDelta('hate', 9)
    addDelta('intimacy', -4)
    addDelta('jealousy', 6)
    addDelta('possessiveness', 5)
    moodTag = '憋屈刺痛 · 死撑拉锯'
    reason = '刺痛或推开角色，恨意/防备与不甘升起'
  } else {
    addDelta('intimacy', 2)
    addDelta('love', 2)
    addDelta('trust', 1)
    moodTag = '自然推进 · 静默同步'
    reason = '日常自然对话，关系稳定累积'
  }

  // 若启用了自定义属性且尚未有变化，轻微同步波动
  schema.forEach(m => {
    if (m.isCustom && !(m.key in deltas)) {
      addDelta(m.key, text.length > 8 ? 2 : 1)
    }
  })

  // 如果当前是群像且指定（或点名）了特定成员，只重点更新该成员，其余成员轻微联动醋意
  const isGroup = Array.isArray(character.groupCast) && character.groupCast.length > 0
  let targetMember = memberName
  if (isGroup && !targetMember) {
    const mentioned = character.groupCast.find(m => text.includes(m.name))
    targetMember = mentioned ? mentioned.name : character.groupCast[0].name
  }

  const nextMetrics = { ...current.metrics }
  Object.entries(deltas).forEach(([k, d]) => {
    nextMetrics[k] = clamp100((nextMetrics[k] ?? 50) + d)
  })

  const nextMemberMetrics = { ...current.memberMetrics }
  if (isGroup && targetMember && nextMemberMetrics[targetMember]) {
    const updatedM = { ...nextMemberMetrics[targetMember] }
    Object.entries(deltas).forEach(([k, d]) => {
      updatedM[k] = clamp100((updatedM[k] ?? 50) + d)
    })
    nextMemberMetrics[targetMember] = updatedM
    // 其余在场成员若启用了醋意值，则轻微吃醋波动
    if (enabledKeys.has('jealousy') && (deltas.love > 0 || deltas.intimacy > 2)) {
      character.groupCast.forEach(m => {
        if (m.name !== targetMember && nextMemberMetrics[m.name]) {
          nextMemberMetrics[m.name] = {
            ...nextMemberMetrics[m.name],
            jealousy: clamp100((nextMemberMetrics[m.name].jealousy ?? 40) + 3),
          }
        }
      })
    }
  }


  return { deltas, moodTag, reason, nextMetrics, nextMemberMetrics, targetMember: isGroup ? targetMember : '' }
}

/** 服务端创建初始羁绊档案（对齐前端 createInitialBondRecord，userId 由服务端决定） */
export function createInitialBondRecord(character, userId, nowIso = new Date().toISOString()) {
  const schema = getEffectiveBondSchema(character)
  const metrics = {}
  schema.forEach(m => { metrics[m.key] = m.initialValue })
  const memberMetrics = {}
  if (Array.isArray(character.groupCast) && character.groupCast.length > 0) {
    character.groupCast.forEach((member, idx) => {
      memberMetrics[member.name] = buildInitialMemberValues(schema, member, idx)
    })
  }
  return {
    userId,
    personaId: character.id,
    metrics,
    memberMetrics,
    moodTag: character.relationshipStage || '已对齐开场状态',
    turnCount: 0,
    resetCount: 0,
    eventLogs: [],
    updatedAt: nowIso,
  }
}

export function deriveBondChemistry(metrics = {}, scale = '') {
  const intimacy = metrics.intimacy ?? 50
  const love = metrics.love ?? 50
  const hate = metrics.hate ?? 0
  const jealousy = metrics.jealousy ?? 0
  const possessiveness = metrics.possessiveness ?? 0
  const control = metrics.control ?? 0
  const obedience = metrics.obedience ?? 50
  const desire = metrics.desire ?? 0
  const marriage = metrics.marriage ?? 0

  if (love >= 55 && hate >= 45) {
    return { title: '爱恨交织 · 强宿敌拉锯', tone: '嘴上绝不认输、旧账未清，行动却舍不得真伤你' }
  }
  if (hate >= 65 && love < 45) {
    return { title: '高压防备 · 针锋相对', tone: '充满戒心与试探，每句话都在留余地和反击' }
  }
  if (jealousy >= 68) {
    return { title: '醋意翻涌 · 急需哄稳', tone: '对旁人极具警觉，会用暗戳戳或黏人追问夺回注意力' }
  }
  if (marriage >= 70 && love >= 75 && hate < 35) {
    return { title: '双向笃定 · 奔向余生', tone: '已经把你放进长期生活与未来规划，克制又偏心到底' }
  }
  if (control >= 65 && obedience >= 65) {
    return { title: '高位者的反差臣服', tone: '对外掌控全局，唯独把管束自己的权限只交给你' }
  }
  if (!isPureScale(scale) && desire >= 68 && love >= 60) {
    return { title: '近距张力 · 克制沦陷', tone: '呼吸与触碰充满吸引，但严格守住你划下的边界' }
  }
  if (possessiveness >= 72) {
    return { title: '强偏心占有 · 温柔护短', tone: '领地意识极强，不允许别人在你面前占便宜' }
  }
  if (intimacy >= 70 && love >= 70) {
    return { title: '偏心偏爱 · 贴身陪伴', tone: '熟悉到不用客套，随时准备接住你的所有情绪' }
  }
  return { title: '试探升温 · 关系演进中', tone: '保持角色本色分寸，随每次真实互动悄然倾斜' }
}

/** 该角色当前启用的维度 key 集合（供 MCP update_bond_metrics 做白名单校验） */
export function getEnabledMetricKeys(character) {
  return new Set(getEffectiveBondSchema(character).map(m => m.key))
}
