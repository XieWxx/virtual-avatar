// 前后端共用的羁绊事件分类与反应解析纯函数。此文件不得依赖浏览器或服务端运行时。
export const BOND_EVENT_RULES = {
  insult: { label: '辱骂/羞辱', patterns: [/傻|贱|妈的|他妈|滚|死|蠢|废物|烦死|操|艹|草你/], moodTag: '刺痛退让 · 心口发冷', deltas: { intimacy: -4, love: -2, hate: 3, obedience: -1 }, reason: '辱骂或羞辱性言语触发受伤与防备' },
  cold: { label: '冷暴力/敷衍', patterns: [/随便|哦+|呵呵|不想说|已读|不回|无所谓|忙着呢/], moodTag: '冷处理 · 情绪下沉', deltas: { intimacy: -2, trust: -2, love: -1 }, reason: '冷淡敷衍使关系温度与安全感下降' },
  dismiss: { label: '推开/拒绝', patterns: [/讨厌|分手|别管我|算了|走开|不需要你/], moodTag: '憋屈刺痛 · 死撑拉锯', deltas: { intimacy: -4, love: -2, hate: 2 }, reason: '推开或拒绝触发距离感与拉锯' },
  comfort: { label: '安抚/亲密示好', patterns: [/抱|想你|亲|乖|心疼|靠过来|哄/], moodTag: '心软沦陷 · 主动贴近', deltas: { love: 6, intimacy: 5, trust: 4, obedience: 6, jealousy: -8, hate: -6, desire: 5, marriage: 4 }, reason: '温柔安抚与亲密示好使关系升温' },
  confide: { label: '示弱/倾诉', patterns: [/委屈|难过|哭|累|生病|发烧|害怕|脆弱/], moodTag: '心疼兜底 · 护短开启', deltas: { trust: 7, love: 6, intimacy: 5, hate: -8, marriage: 5 }, reason: '袒露脆弱使信任与心疼偏爱加深' },
  commit: { label: '未来/承诺', patterns: [/结婚|以后|余生|一直|一起住|未来/], moodTag: '认真动念 · 规划未来', deltas: { marriage: 10, love: 5, trust: 5, intimacy: 4 }, reason: '长期承诺话题提升绑定意愿与信任' },
  mention_other: { label: '提及他人', patterns: [/别人|另一个|他好帅|朋友送|约我|加微信/], moodTag: '暗自吃醋 · 领地警戒', deltas: { jealousy: 14, possessiveness: 6, control: 4, intimacy: -1 }, reason: '提及他人触发醋意与排他警戒' },
  discipline: { label: '管教/命令', patterns: [/嘴硬|管教|听话|跪下|闭嘴|不准|命令/], moodTag: '嘴硬挑眉 · 反差顺从', deltas: { obedience: 7, control: -4, intimacy: 3, desire: 6, hate: 2 }, reason: '管教与拉扯带来顺从度和张力波动' },
  praise: { label: '夸奖/肯定', patterns: [/厉害|做得好|优秀|夸你|表扬|认可|喜欢你/], moodTag: '被肯定 · 暗自得意', deltas: { love: 4, intimacy: 3, trust: 2 }, reason: '夸奖与肯定增强被重视感' },
  apologize: { label: '道歉/哄', patterns: [/对不起|我错了|原谅|哄你|别生气/], moodTag: '松动和解 · 防备回落', deltas: { hate: -5, trust: 4, intimacy: 3, love: 2 }, reason: '道歉与安抚降低防备并推动和解' },
  gift: { label: '送礼/付出', patterns: [/给你买|礼物|送你|惊喜|为你准备/], moodTag: '收到偏爱 · 心防松动', deltas: { love: 4, intimacy: 4, trust: 3 }, reason: '实际付出带来被偏爱的确认' },
  leave: { label: '告别/离开', patterns: [/拜拜|走了|再见|离开|告辞/], moodTag: '目送离开 · 不舍压下', deltas: { intimacy: -2, love: 1, jealousy: 1 }, reason: '告别与离开带来轻微不舍与距离波动' },
  routine: { label: '日常闲聊', patterns: [], moodTag: '情绪稳定 · 静默同步', deltas: {}, reason: '普通闲聊不改变羁绊数值' },
}

export const BOND_TYPE_PRESETS = {
  '年下黏人': { insult: { valence: 'negative', deltas: { intimacy: -4, love: -2, obedience: -1 } } },
  '傲娇/毒舌': { comfort: { valence: 'mixed', deltas: { love: 2, hate: 1 } } },
  '病娇/受虐向': { insult: { valence: 'positive', deltas: { love: 4, desire: 3, obedience: 2 } } },
  '宿敌': { insult: { valence: 'negative', deltas: { hate: 6, love: 0 } }, apologize: { valence: 'negative', deltas: { hate: -4 } } },
  '纯爱': { insult: { valence: 'negative', deltas: { love: -4, trust: -3 } } },
  '暗执': { mention_other: { valence: 'negative', deltas: { jealousy: 10, possessiveness: 8 } } },
  '搞笑': { routine: { valence: 'neutral', deltas: { intimacy: 0 } } },
}

export const BOND_DEFAULT_REACTIONS = Object.fromEntries(Object.entries(BOND_EVENT_RULES).map(([key, item]) => [key, {
  valence: Object.values(item.deltas).some(v => v < 0) && Object.values(item.deltas).some(v => v > 0) ? 'mixed' : Object.values(item.deltas).some(v => v < 0) ? 'negative' : Object.values(item.deltas).some(v => v > 0) ? 'positive' : 'neutral',
  deltas: item.deltas, moodTag: item.moodTag, note: item.reason,
}]))

export function classifyBondEvent(userText = '', explicitType = '') {
  if (explicitType && BOND_EVENT_RULES[explicitType]) return explicitType
  const text = String(userText || '').trim()
  // “死机/死线”本身是技术/工作语境；先剥离它再判断，避免整句早退吞掉“滚啊”等辱骂。
  if (/死机|死线/.test(text) && !BOND_EVENT_RULES.insult.patterns.some(pattern => pattern.test(text.replace(/死机|死线/g, '')))) return 'routine'
  for (const [key, rule] of Object.entries(BOND_EVENT_RULES)) if (rule.patterns.some(pattern => pattern.test(text))) return key
  return 'routine'
}

export function getBondReaction(character, eventType, userText = '') {
  const configured = character?.bondReactions?.[eventType]
  const typeLabel = character?.typeLabel || character?.type || ''
  const preset = character?.typePresets?.[eventType] || BOND_TYPE_PRESETS[typeLabel]?.[eventType]
  const base = BOND_DEFAULT_REACTIONS[eventType] || BOND_DEFAULT_REACTIONS.routine
  const configuredEdited = configured && (Object.keys(configured.deltas || {}).length > 0 || configured.valence || configured.moodTag || configured.note)
  const reaction = { ...base, ...(preset || {}), ...(configuredEdited ? configured : {}), deltas: configuredEdited ? configured.deltas : (preset?.deltas || base.deltas || {}) }
  const keywordDeltas = {}
  let keywordNote = ''
  for (const [word, config] of Object.entries(character?.bondReactions?.keywords || {})) if (String(userText).includes(word)) {
    for (const [key, value] of Object.entries(config?.deltas || {})) keywordDeltas[key] = (keywordDeltas[key] || 0) + Number(value || 0)
    keywordNote = config.note || keywordNote
  }
  return { ...reaction, deltas: { ...reaction.deltas, ...Object.fromEntries(Object.entries(keywordDeltas).map(([k, v]) => [k, (reaction.deltas[k] || 0) + v])) }, note: keywordNote || reaction.note }
}

export function buildBondReactionSummary(character) {
  const labels = { insult: '被骂', comfort: '被哄', dismiss: '被推开', mention_other: '提及他人', commit: '谈未来', routine: '日常闲聊' }
  return Object.entries(labels).map(([key, label]) => `${label} → ${getBondReaction(character, key).moodTag || '情绪稳定'}`).join('；')
}

export function validateBondReactionConsistency(character) {
  const text = `${character?.personality?.contrast || ''} ${character?.identity || ''} ${character?.compiledPrompt || ''}`
  const warnings = []
  if (/越骂越兴奋|越骂越爱/.test(text) && !(getBondReaction(character, 'insult').deltas.love > 0 || getBondReaction(character, 'insult').deltas.desire > 0)) warnings.push('人设文字描述越骂越兴奋/越骂越爱，但 insult 反应表未配置正向 love/desire')
  if (/说爱就烦|讨厌别人示好/.test(text) && !(getBondReaction(character, 'comfort').deltas.love < 0 || getBondReaction(character, 'comfort').deltas.hate > 0)) warnings.push('人设文字描述排斥示好，但 comfort 反应表未体现负向 love 或正向 hate')
  return warnings
}
