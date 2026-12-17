// 用户专属关系属性引擎（User × Persona 唯一世界线状态）
// 创建期由作者决定启用哪些维度及初始值；后续使用期间玩家不可手动拖动，
// 仅通过外部 MCP 工具在对话前后静默读取与微调（绝不在聊天框正文暴露数值）。
//
// 后端对接（阶段二）：
// - 新增 syncAllBondsFromApi() / syncBondFromApi(personaId) 拉取服务端羁绊档案并回写本地缓存。
// - applySilentMcpTurn() 在后端在线时异步调用 POST /api/bonds/:id/silent-turn，
//   只传 { userText, memberName }（绝不传 deltas / metrics），并用服务端返回的 bond 覆盖缓存。
// - resetUserBond() 同步调用 POST /api/bonds/:id/reset。
// - 保持既有同步读函数签名与 CustomEvent 广播机制不变。

import { apiRequest, captureSessionSnapshot, isSessionSnapshotActive, readSessionCache, writeSessionCache, getCurrentUser, isOfflineError, isBackendOnline } from './apiClient.js'
import { BOND_EVENT_RULES, BOND_DEFAULT_REACTIONS, BOND_TYPE_PRESETS, classifyBondEvent, getBondReaction } from './bondRules.js'

export const USER_BONDS_STORAGE_KEY = 'guanwo_user_bonds_v1'
export const BONDS_UPDATED_EVENT = 'guanwo:bonds-updated'

export const BOND_EVENT_TYPES = [
  ['insult', '辱骂/羞辱'], ['cold', '冷暴力/敷衍'], ['dismiss', '推开/拒绝'],
  ['comfort', '安抚/亲密示好'], ['confide', '示弱/倾诉'], ['commit', '未来/承诺'],
  ['mention_other', '提及他人'], ['discipline', '管教/命令'], ['praise', '夸奖/肯定'],
  ['apologize', '道歉/哄'], ['gift', '送礼/付出'], ['leave', '告别/离开'], ['routine', '日常闲聊'],
]

export function createDefaultBondReactions() {
  // 空对象才表示“未显式编辑”；不要为每个事件预填空条目遮蔽系统/类型回落。
  return {}
}

export const BOND_REACTION_PRESETS = {
  '年下黏人': { insult: { valence: 'negative', deltas: { intimacy: -4, love: -2, obedience: -1 }, moodTag: '受伤退让' } },
  '病娇/受虐向': { insult: { valence: 'positive', deltas: { love: 4, desire: 3, obedience: 2 }, moodTag: '越骂越兴奋' } },
  '宿敌': { insult: { valence: 'negative', deltas: { hate: 6 }, moodTag: '针锋相对' } },
  '纯爱': { insult: { valence: 'negative', deltas: { love: -4, trust: -3 }, moodTag: '受伤沉默' } },
}

export const BOND_METRIC_GROUPS = [
  { id: 'temp', label: '情感温度', desc: '熟悉感、心动偏爱与旧账恨意' },
  { id: 'tension', label: '博弈掌控', desc: '吃醋波动、排他占有与双向管教' },
  { id: 'desire', label: '欲望与终局', desc: '成年向张力与长期绑定意愿' },
  { id: 'custom', label: '作者自定义', desc: '创作者补充的专属维度' },
]

export const BOND_METRIC_CATALOG = [
  {
    key: 'intimacy',
    label: '亲密度',
    group: 'temp',
    barColor: '#6a4bd0',
    badgeBg: '#ece8fa',
    badgeText: '#5747a8',
    hint: '日常边界与熟悉程度（决定是否给备用钥匙/随时进屋）',
    lowDesc: '保持礼貌距离',
    highDesc: '彻底越过客套边界',
  },
  {
    key: 'love',
    label: '爱意值',
    group: 'temp',
    barColor: '#e11d48',
    badgeBg: '#fff1f2',
    badgeText: '#be123c',
    hint: '偏心、心软与主动为你破例的心动程度',
    lowDesc: '尚未彻底动心',
    highDesc: '明目张胆的偏爱',
  },
  {
    key: 'hate',
    label: '恨意值',
    group: 'temp',
    barColor: '#475569',
    badgeBg: '#f1f5f9',
    badgeText: '#334155',
    hint: '怨怼、防备、旧账未清或不服气的对抗张力',
    lowDesc: '无敌意与心结',
    highDesc: '嘴硬记仇、针锋相对',
  },
  {
    key: 'trust',
    label: '信任度',
    group: 'temp',
    barColor: '#0d9488',
    badgeBg: '#f0fdfa',
    badgeText: '#0f766e',
    hint: '安全感与交底程度（决定是否愿意展示脆弱与秘密）',
    lowDesc: '仍在试探防备',
    highDesc: '肯交出软肋与秘密',
  },
  {
    key: 'jealousy',
    label: '醋意值',
    group: 'tension',
    barColor: '#d97706',
    badgeBg: '#fffbeb',
    badgeText: '#b45309',
    hint: '当前吃醋与在意他人出现的即时波动值',
    lowDesc: '情绪平稳松弛',
    highDesc: '醋意上头、阴阳/黏人追问',
  },
  {
    key: 'possessiveness',
    label: '占有欲',
    group: 'tension',
    barColor: '#7c3aed',
    badgeBg: '#f5f3ff',
    badgeText: '#6d28d9',
    hint: '排他性与领地意识（不愿别人分走你的注意力）',
    lowDesc: '尊重自由空间',
    highDesc: '强领地意识（守底线不越界）',
  },
  {
    key: 'control',
    label: '控制欲',
    group: 'tension',
    barColor: '#1e293b',
    badgeBg: '#f1f5f9',
    badgeText: '#1e293b',
    hint: '想替你做主 vs 面对你时愿主动低头交权的张力',
    lowDesc: '习惯顺着你的步调',
    highDesc: '暗中主导或反差交权',
  },
  {
    key: 'obedience',
    label: '顺从度',
    group: 'tension',
    barColor: '#6366f1',
    badgeBg: '#eef2ff',
    badgeText: '#4338ca',
    hint: '被你管教、命令或哄一句就乖乖照做的程度',
    lowDesc: '嘴硬反骨、爱顶嘴',
    highDesc: '嘴上哼唧但立刻听话',
  },
  {
    key: 'desire',
    label: '性欲',
    group: 'desire',
    barColor: '#db2777',
    badgeBg: '#fdf2f8',
    badgeText: '#be185d',
    hint: '成年人之间的身体吸引与克制荷尔蒙张力（纯爱清水自动隐藏）',
    lowDesc: '纯精神/情绪陪伴',
    highDesc: '近距离呼吸感与强烈吸引',
  },
  {
    key: 'marriage',
    label: '婚姻意愿',
    group: 'desire',
    barColor: '#b45309',
    badgeBg: '#fef3c7',
    badgeText: '#92400e',
    hint: '长期绑定、见家长与共度余生的终身承诺倾向',
    lowDesc: '仅看当下拉扯或陪伴',
    highDesc: '认真规划余生与终身绑定',
  },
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
const BUILTIN_BOND_PRESETS = {
  c1: [
    { key: 'intimacy', initialValue: 74 },
    { key: 'love', initialValue: 82 },
    { key: 'jealousy', initialValue: 58 },
    { key: 'possessiveness', initialValue: 64 },
    { key: 'obedience', initialValue: 86 },
    { key: 'marriage', initialValue: 52 },
  ],
  c2: [
    { key: 'intimacy', initialValue: 78 },
    { key: 'love', initialValue: 80 },
    { key: 'trust', initialValue: 76 },
    { key: 'control', initialValue: 62 },
    { key: 'possessiveness', initialValue: 70 },
    { key: 'obedience', initialValue: 82 },
    { key: 'desire', initialValue: 58 },
    { key: 'marriage', initialValue: 68 },
  ],
  c3: [
    { key: 'intimacy', initialValue: 48 },
    { key: 'love', initialValue: 64 },
    { key: 'hate', initialValue: 26 },
    { key: 'jealousy', initialValue: 72 },
    { key: 'possessiveness', initialValue: 60 },
    { key: 'obedience', initialValue: 35 },
  ],
  c4: [
    { key: 'intimacy', initialValue: 80 },
    { key: 'love', initialValue: 84 },
    { key: 'trust', initialValue: 92 },
    { key: 'marriage', initialValue: 64 },
  ],
  c5: [
    { key: 'intimacy', initialValue: 54 },
    { key: 'love', initialValue: 72 },
    { key: 'hate', initialValue: 62 },
    { key: 'jealousy', initialValue: 66 },
    { key: 'possessiveness', initialValue: 84 },
    { key: 'control', initialValue: 78 },
    { key: 'desire', initialValue: 70 },
    { key: 'marriage', initialValue: 24 },
  ],
  c6: [
    { key: 'intimacy', initialValue: 84 },
    { key: 'love', initialValue: 88 },
    { key: 'trust', initialValue: 90 },
    { key: 'possessiveness', initialValue: 42 },
    { key: 'marriage', initialValue: 74 },
  ],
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
  BOND_METRIC_CATALOG.map(m => schema.find(item => item.key === m.key) || { ...m, initialValue: 0 }).concat(schema.filter(m => !BOND_METRIC_CATALOG.some(item => item.key === m.key))).forEach(m => {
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

function createInitialBondRecord(character, snap) {
  const schema = getEffectiveBondSchema(character)
  const metrics = {}
  BOND_METRIC_CATALOG.forEach(m => { metrics[m.key] = schema.find(item => item.key === m.key)?.initialValue ?? 0 })
  schema.filter(m => !metrics[m.key]).forEach(m => { metrics[m.key] = m.initialValue })
  const memberMetrics = {}
  if (Array.isArray(character.groupCast) && character.groupCast.length > 0) {
    character.groupCast.forEach((member, idx) => {
      memberMetrics[member.name] = buildInitialMemberValues(schema, member, idx)
    })
  }
  return {
    personaId: character.id,
    userId: getCurrentUser(snap)?.id || 'u_9f2a8c',
    metrics,
    memberMetrics,
    moodTag: character.relationshipStage || '已对齐开场状态',
    turnCount: 0,
    resetCount: 0,
    eventLogs: [],
    updatedAt: new Date().toISOString(),
  }
}

function readBondStore(snap) {
  return readSessionCache(USER_BONDS_STORAGE_KEY, snap)?.bonds || {}
}

function writeBondStore(store, snap) {
  if (!writeSessionCache(USER_BONDS_STORAGE_KEY, { bonds: store }, snap) || !isSessionSnapshotActive(snap)) return
  try {
    window.dispatchEvent(new CustomEvent(BONDS_UPDATED_EVENT))
  } catch {
    // ignore
  }
}

/** 把服务端 bond 视图写入本地缓存（结构与前端完全一致），并派发广播事件 */
function applyServerBond(bond, snap) {
  if (snap.pendingLogout || !isSessionSnapshotActive(snap)) return null
  if (!bond || !bond.personaId) return null
  const store = readBondStore(snap)
  const rawPrev = store[bond.personaId] || {}
  const sameUser = !bond.userId || !rawPrev.userId || rawPrev.userId === bond.userId
  const prev = sameUser ? rawPrev : {}
  store[bond.personaId] = {
    ...prev,
    userId: bond.userId || prev.userId || getCurrentUser(snap)?.id || 'u_9f2a8c',
    personaId: bond.personaId,
    metrics: bond.metrics && typeof bond.metrics === 'object' ? bond.metrics : prev.metrics || {},
    memberMetrics:
      bond.memberMetrics && typeof bond.memberMetrics === 'object' ? bond.memberMetrics : prev.memberMetrics || {},
    moodTag: bond.moodTag || prev.moodTag || '已对齐开场状态',
    turnCount: Number.isFinite(bond.turnCount) ? bond.turnCount : prev.turnCount || 0,
    eventLogs: Array.isArray(bond.eventLogs) ? bond.eventLogs : prev.eventLogs || [],
    updatedAt: bond.updatedAt || new Date().toISOString(),
  }
  writeBondStore(store, snap)
  return isSessionSnapshotActive(snap) ? store[bond.personaId] : null
}

/**
 * 拉取当前用户的全部羁绊档案并回写本地缓存（离线时静默跳过）。
 * @returns {Promise<object|null>} 全部羁绊记录
 */
export async function syncAllBondsFromApi() {
  const snap = captureSessionSnapshot()
  if (!isBackendOnline() || snap.pendingLogout) return null
  try {
    const res = await apiRequest('/api/bonds', { sessionSnapshot: snap })
    if (!isSessionSnapshotActive(snap)) return null
    const items = Array.isArray(res.items) ? res.items : []
    const prevStore = readBondStore(snap)
    const nextStore = {}
    items.forEach(bond => {
      if (!bond?.personaId) return
      const rawPrev = prevStore[bond.personaId] || {}
      const sameUser = !bond.userId || !rawPrev.userId || rawPrev.userId === bond.userId
      const prev = sameUser ? rawPrev : {}
      nextStore[bond.personaId] = {
        ...prev,
        userId: bond.userId || prev.userId || getCurrentUser(snap)?.id || 'u_9f2a8c',
        personaId: bond.personaId,
        metrics: bond.metrics || {},
        memberMetrics: bond.memberMetrics || {},
        moodTag: bond.moodTag || '已对齐开场状态',
        turnCount: Number.isFinite(bond.turnCount) ? bond.turnCount : 0,
        eventLogs: Array.isArray(bond.eventLogs) ? bond.eventLogs : [],
        updatedAt: bond.updatedAt || new Date().toISOString(),
      }
    })
    writeBondStore(nextStore, snap)
    return isSessionSnapshotActive(snap) ? nextStore : null
  } catch (err) {
    if (isOfflineError(err)) return null
    return null
  }
}

/**
 * 拉取单个角色的羁绊档案并回写本地缓存（离线时静默跳过）。
 * @param {string} personaId
 */
export async function syncBondFromApi(personaId, isLive = () => true) {
  const snap = captureSessionSnapshot()
  if (!personaId || !isBackendOnline() || snap.pendingLogout || !isLive()) return null
  try {
    const res = await apiRequest(`/api/bonds/${encodeURIComponent(personaId)}`, { sessionSnapshot: snap })
    if (!isSessionSnapshotActive(snap) || !isLive()) return null
    return applyServerBond(res.bond, snap)
  } catch (err) {
    if (isOfflineError(err)) return null
    return null
  }
}

export function normalizeUserBondRecord(character, existing) {
  const schema = getEffectiveBondSchema(character)
  const existingMemberMetrics = existing.memberMetrics && typeof existing.memberMetrics === 'object'
    ? existing.memberMetrics
    : {}
  const allKeys = [...new Set([
    ...BOND_METRIC_CATALOG.map(m => m.key),
    ...schema.map(m => m.key),
    ...Object.keys(existing.metrics || {}),
    ...Object.values(existingMemberMetrics).flatMap(metrics => Object.keys(metrics || {})),
  ])]
  const metrics = {}
  allKeys.forEach(key => {
    const meta = schema.find(m => m.key === key) || BOND_METRIC_CATALOG.find(m => m.key === key)
    metrics[key] = clamp100(existing.metrics?.[key] ?? meta?.initialValue ?? 0)
  })
  const memberMetrics = {}
  const currentMembers = Array.isArray(character.groupCast) ? character.groupCast : []
  const memberNames = [...new Set([
    ...Object.keys(existingMemberMetrics),
    ...currentMembers.map(member => member?.name).filter(Boolean),
  ])]
  memberNames.forEach(name => {
    const idx = currentMembers.findIndex(member => member?.name === name)
    const member = idx >= 0 ? currentMembers[idx] : { name }
    const defaults = buildInitialMemberValues(schema, member, idx >= 0 ? idx : 0)
    const prevM = existingMemberMetrics[name] || {}
    const merged = {}
    allKeys.forEach(key => {
      const meta = schema.find(m => m.key === key) || BOND_METRIC_CATALOG.find(m => m.key === key)
      merged[key] = clamp100(prevM[key] ?? defaults[key] ?? meta?.initialValue ?? 0)
    })
    memberMetrics[name] = merged
  })
  return { ...existing, metrics, memberMetrics }
}

export function getUserBond(character, snap = captureSessionSnapshot()) {
  if (!character) return null
  const store = readBondStore(snap)
  if (!isSessionSnapshotActive(snap)) return null
  const existing = store[character.id]
  if (!existing) {
    const fresh = createInitialBondRecord(character, snap)
    return isSessionSnapshotActive(snap) ? fresh : null
  }
  const normalized = normalizeUserBondRecord(character, existing)
  if (JSON.stringify(existing.metrics || {}) !== JSON.stringify(normalized.metrics || {}) || JSON.stringify(existing.memberMetrics || {}) !== JSON.stringify(normalized.memberMetrics || {})) {
    store[character.id] = normalized
    writeBondStore(store, snap)
  }
  return normalized
}

export function getAllUserBonds(snap = captureSessionSnapshot()) {
  return readBondStore(snap)
}

export function resetUserBond(character) {
  if (!character) return null
  const snap = captureSessionSnapshot()
  const store = readBondStore(snap)
  const prevReset = store[character.id]?.resetCount || 0
  const fresh = createInitialBondRecord(character, snap)
  fresh.resetCount = prevReset + 1
  store[character.id] = fresh
  writeBondStore(store, snap)
  // 后端在线时同步二周目 reset（服务端为真源，回包覆盖本地缓存）
  if (isBackendOnline() && isSessionSnapshotActive(snap) && !snap.pendingLogout) {
    apiRequest(`/api/bonds/${encodeURIComponent(character.id)}/reset`, { sessionSnapshot: snap, method: 'POST', body: {} })
      .then(res => {
        if (res?.bond && isSessionSnapshotActive(snap) && !snap.pendingLogout) {
          const next = applyServerBond(res.bond, snap)
          if (next) next.resetCount = prevReset + 1
        }
      })
      .catch(() => {
        // 离线 / 失败时保持本地重置结果
      })
  }
  return isSessionSnapshotActive(snap) ? fresh : null
}

// 仅模拟外部 MCP 工具在对话前后静默回调，不暴露任何玩家手动编辑入口
export function applySilentMcpTurn(character, { userText = '', memberName = '', isLive = () => true } = {}) {
  if (!character || !isLive()) return null
  const snap = captureSessionSnapshot()
  const schema = getEffectiveBondSchema(character)
  const current = getUserBond(character, snap)
  if (!current) return null
  const text = String(userText || '').trim()

  const eventType = classifyBondEvent(text)
  const reaction = getBondReaction(character, eventType, text)
  const deltas = { ...reaction.deltas }
  const moodTag = reaction.moodTag || current.moodTag || '情绪牵动'
  const reason = reaction.note || BOND_EVENT_RULES[eventType].reason
  const enabledKeys = new Set(BOND_METRIC_CATALOG.map(m => m.key).concat(schema.map(m => m.key)))
  Object.keys(deltas).forEach(key => { if (!enabledKeys.has(key)) delete deltas[key] })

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

  const logItem = {
    id: `mcp-${Date.now().toString(36)}`,
    time: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    source: 'MCP · update_bond_metrics',
    memberName: isGroup ? targetMember : '',
    deltas,
    note: reason,
  }

  const updated = {
    ...current,
    metrics: nextMetrics,
    memberMetrics: nextMemberMetrics,
    moodTag,
    turnCount: (current.turnCount || 0) + 1,
    eventLogs: [logItem, ...(current.eventLogs || [])].slice(0, 16),
    updatedAt: new Date().toISOString(),
  }

  const store = readBondStore(snap)
  store[character.id] = updated
  if (!isLive()) return null
  writeBondStore(store, snap)

  // 后端在线时静默调用站内静默回合接口：只传语义文本，绝不传 deltas / metrics。
  // 服务端返回的 bond 为真源，回包覆盖本地缓存。
  if (isBackendOnline() && isLive() && isSessionSnapshotActive(snap) && !snap.pendingLogout) {
    apiRequest(`/api/bonds/${encodeURIComponent(character.id)}/silent-turn`, {
      sessionSnapshot: snap,
      method: 'POST',
      body: { userText: text, memberName: String(memberName || '') },
    })
      .then(res => {
        if (res?.bond && isLive() && isSessionSnapshotActive(snap) && !snap.pendingLogout) applyServerBond(res.bond, snap)
      })
      .catch(() => {
        // 离线 / 失败时保留本地计算结果
      })
  }

  return isSessionSnapshotActive(snap) ? updated : null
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

/**
 * 复刻 formatBondPromptBlock 的阈值判断，返回面向玩家可读的「当前隐形行为倾向」短句数组。
 * 纯只读，不暴露任何 Prompt 原文或数值调节入口。
 */
export function getBondReadonlyBehaviors(metrics = {}, scale = '') {
  const m = metrics && typeof metrics === 'object' ? metrics : {}
  const hate = m.hate ?? 0
  const love = m.love ?? 0
  const jealousy = m.jealousy ?? 0
  const possessiveness = m.possessiveness ?? 0
  const control = m.control ?? 0
  const obedience = m.obedience ?? 0
  const desire = m.desire ?? 0
  const marriage = m.marriage ?? 0

  const behaviors = []
  if (hate >= 45 && love >= 50) {
    behaviors.push('嘴上拆台、暗中护短的拉锯感仍在：爱意与心结并存，不轻易服软。')
  }
  if (jealousy >= 60) {
    behaviors.push('醋意偏高：提到旁人时容易泛起克制的酸意，或不动声色把注意力拉回自己身上。')
  }
  if (possessiveness >= 65) {
    behaviors.push('占有欲明显：把你视为最护短的偏心对象，但不会越界限制你的自由。')
  }
  if (control >= 65 && obedience >= 60) {
    behaviors.push('对外掌控、对你交权的反差感：被你直接管束时会停顿片刻，然后乖乖照做。')
  }
  if (desire >= 60 && !isPureScale(scale)) {
    behaviors.push('存在近距离的成年张力：更容易用眼神停顿、靠近压低嗓音等微动作表达克制吸引。')
  }
  if (marriage >= 65) {
    behaviors.push('把你算进了长期未来：会自然流露想共度余生、认真规划生活的笃定。')
  }
  if (behaviors.length === 0) {
    behaviors.push('当前关系数值平稳：仍按角色本色自然推进，没有额外的隐形演绎倾向。')
  }
  return behaviors
}

export function formatBondPromptBlock(character, bond, activeMemberName = '') {
  if (!character || !bond) return ''
  const schema = getEffectiveBondSchema(character)
  if (schema.length === 0) return ''

  const isGroup = Array.isArray(character.groupCast) && character.groupCast.length > 0
  const targetValues =
    isGroup && activeMemberName && bond.memberMetrics?.[activeMemberName]
      ? bond.memberMetrics[activeMemberName]
      : bond.metrics

  const chemistry = deriveBondChemistry(targetValues, character.scale)
  const metricPairs = schema.map(m => `${m.label} ${targetValues[m.key] ?? m.initialValue}/100`)

  const directives = []
  if ((targetValues.hate ?? 0) >= 45 && (targetValues.love ?? 0) >= 50) {
    directives.push('同时怀有爱意与未消的心结/敌意：严禁变成温顺舔狗，保持“嘴上拆台/暗中护短”的拉锯感。')
  }
  if ((targetValues.jealousy ?? 0) >= 60) {
    directives.push('当前醋意偏高：若用户提到其他异性/他人，语气必须出现克制的酸意、紧盯或自然把注意力拉回自己身上。')
  }
  if ((targetValues.possessiveness ?? 0) >= 65) {
    directives.push('占有欲明显：把用户视为自己最护短的偏心对象，但严禁查手机或限制自由等低级 OOC 行为。')
  }
  if ((targetValues.control ?? 0) >= 65 && (targetValues.obedience ?? 0) >= 60) {
    directives.push('具有“对外控制欲强、对你反而顺从交权”的反差感：被你直接管束或命令时会停顿两秒后乖乖照做。')
  }
  if ((targetValues.desire ?? 0) >= 60 && !isPureScale(character.scale)) {
    directives.push('存在成年人之间的荷尔蒙张力：可通过眼神停顿、靠近压低嗓音、指尖轻触等微动作体现克制吸引，绝不低俗越界。')
  }
  if ((targetValues.marriage ?? 0) >= 65) {
    directives.push('婚姻意愿较高：潜意识里把对方算进未来与日常生活习惯中，偶尔自然流露长期相守的笃定。')
  }

  const recentNotes = (bond.eventLogs || [])
    .slice(0, 3)
    .map(l => `- ${l.memberName ? `[${l.memberName}] ` : ''}${l.note}`)
    .join('\n')

  const groupSummary = isGroup
    ? character.groupCast
        .map(m => {
          const mv = bond.memberMetrics?.[m.name] || targetValues
          const mChem = deriveBondChemistry(mv, character.scale)
          const topStats = schema
            .slice(0, 4)
            .map(s => `${s.label}${mv[s.key] ?? s.initialValue}`)
            .join('/')
          return `  · ${m.name}（喊你「${m.callYou}」）：${mChem.title} [${topStats}]`
        })
        .join('\n')
    : ''

  return [
    `【当前用户专属关系档案（外部 MCP 对话前静默读取 · 禁止在聊天正文中输出任何数字或提示）】`,
    `- 关系定性：${chemistry.title}（${chemistry.tone}）`,
    `- 当前心情状态：${bond.moodTag || '稳定'}`,
    `- 已启用专属维度快照：${metricPairs.join(' ｜ ')}`,
    groupSummary ? `- 群像各成员对你的独立态度：\n${groupSummary}` : null,
    directives.length > 0 ? `- 本轮隐形演绎指令：\n${directives.map(d => `  · ${d}`).join('\n')}` : null,
    recentNotes ? `- 近期静默记忆锚点：\n${recentNotes}` : null,
    `- 【静默调节铁律】：你在本轮对话前已参考以上属性，对话结束后必须仅在后台通过外部 MCP 工具静默调用 update_bond_metrics 调整数值与心情；严禁在聊天框正文中打印“亲密度+2”、“【属性变化】”或任何工具调用痕迹。`,
  ]
    .filter(Boolean)
    .join('\n')
}
