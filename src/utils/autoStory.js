// 自动主线推进（autoStory）：为角色生成 3–4 幕主线、持久化当前幕与进度。
// 纯前端原型：按「有效对话轮次」（用户发言且角色正常回复，不含睡着后的离线留言）自动推进，
// 也提供「手动推进下一幕」兜底。
//
// 后端对接（阶段二）：在线时以服务端为真源
// - GET /api/auto-story/:personaId 读取主线进度
// - PUT /api/auto-story/:personaId 同步 toggle / turn / advance / restart
import { apiRequest, isBackendOnline, captureSessionSnapshot, isSessionSnapshotActive, readSessionCache, writeSessionCache } from './apiClient'

export const AUTO_STORY_STORAGE_KEY = 'guanwo_autostory_v1'
export const AUTO_STORY_EVENT = 'guanwo:autostory-updated'
export const AUTO_ADVANCE_TURNS = 2

function readStore(snap) {
  return readSessionCache(AUTO_STORY_STORAGE_KEY, snap)?.items || {}
}

function writeStore(store, snap, isLive = () => true) {
  if (!isLive() || !writeSessionCache(AUTO_STORY_STORAGE_KEY, { items: store }, snap) || !isLive()) return
  try {
    window.dispatchEvent(new CustomEvent(AUTO_STORY_EVENT))
  } catch {
    // ignore
  }
}

function cleanText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim()
}

function trimEnd(text, max = 46) {
  const str = cleanText(text).replace(/[。；;，,]+$/, '')
  if (str.length <= max) return str
  return `${str.slice(0, max)}…`
}

/**
 * 为角色生成 3–4 幕主线结构。
 * - 有 scenarioGoal 的剧本角色：以 hook / target / endings 拆成 4 幕
 * - 其他角色：使用与身份、关系阶段相关的通用 4 幕
 */
export function buildStoryActs(character) {
  const c = character || {}
  const goal = c.scenarioGoal
  if (goal && (goal.hook || goal.target)) {
    const hook = cleanText(goal.hook) || `${c.name}的故事从一句没头没尾的话开始。`
    const target = cleanText(goal.target)
    const endings = Array.isArray(goal.endings) ? goal.endings : []
    return [
      {
        index: 0,
        title: '入局 · 风起',
        summary: '接住开场情境，让两个人真正对上话',
        goal: target || '把开场的情境接住',
        hook,
      },
      {
        index: 1,
        title: '试探 · 拉扯',
        summary: '彼此试探底线，谁都不肯先把话说满',
        goal: target || '在拉扯里试探对方的真实态度',
        hook: '空气里还留着没说完的话。谁都没有先低头，可注意力却一直落在对方身上，话里话外都在试探。',
      },
      {
        index: 2,
        title: '转折 · 破防',
        summary: '有人先露出破绽，却还嘴硬着不肯承认',
        goal: target ? `朝目标再近一步：${trimEnd(target, 34)}` : '逼出对方藏起来的真心话',
        hook: '原本绷着的那口气松了一点，有人先露出了破绽，却还嘴硬着不肯承认。气氛开始变得不一样。',
      },
      {
        index: 3,
        title: '收束 · 摊牌',
        summary: '把话说开，走向属于你们的结局',
        goal: endings.length ? `可能的走向：${endings.join(' / ')}` : target || '把最关键的那句话说出口',
        hook: endings.length
          ? `话终于说到了最关键的地方。接下来往哪走，就看这一句了——${trimEnd(endings[0], 28)}？`
          : '话终于说到了最关键的地方。接下来往哪走，就看这一句了。',
      },
    ]
  }

  const identity = cleanText(c.identity) || `${c.name}出现在你面前`
  const dynamic = cleanText(c.relationship?.dynamic || c.relationshipStageNote || '')
  return [
    {
      index: 0,
      title: '日常 · 碰面',
      summary: '从最平常的一天开场',
      goal: '自然接住第一句话，把日常气氛聊热',
      hook: `${identity}。很平常的一天，却因为一句话起了波澜。`,
    },
    {
      index: 1,
      title: '靠近 · 试探',
      summary: '话题慢慢绕到你们之间',
      goal: '在来回试探里拉近距离',
      hook: '话题不知不觉绕到了你们之间。谁都没有把话说满，气氛却慢慢变了。',
    },
    {
      index: 2,
      title: '转折 · 心事',
      summary: '一句话碰到心里最软的地方',
      goal: dynamic ? `把「${trimEnd(dynamic, 26)}」背后的心事说开` : '让对方把藏着的情绪说出口',
      hook: '一句没留神的话，碰到了心里最软的那块地方。原本藏得很好的情绪，露出了一点缝隙。',
    },
    {
      index: 3,
      title: '收束 · 更进一步',
      summary: '该说的总要说到',
      goal: '把关系往前推一步，落在你们自己的答案上',
      hook: '该说的总要说到。这一步迈出去，你们之间的关系会落在哪里？',
    },
  ]
}

/** 把剧情钩子包装成对话里自然出现的场景行（不是“系统”提示） */
export function formatActHookMessage(act) {
  const hook = cleanText(act?.hook)
  return hook ? `[环境：${hook}]` : '[环境：故事翻开了新的一页。]'
}

export function getAutoStoryState(charId, snap = captureSessionSnapshot()) {
  if (!charId) {
    return { enabled: false, actIndex: 0, turnsInAct: 0, totalTurns: 0, updatedAt: null }
  }
  const store = readStore(snap)
  const record = store[charId] || {}
  const actIndex = Number.isInteger(record.actIndex) && record.actIndex >= 0 ? record.actIndex : 0
  const turnsInAct = Number.isFinite(record.turnsInAct) && record.turnsInAct >= 0 ? record.turnsInAct : 0
  const totalTurns = Number.isFinite(record.totalTurns) && record.totalTurns >= 0 ? record.totalTurns : 0
  return {
    enabled: Boolean(record.enabled),
    actIndex,
    turnsInAct,
    totalTurns,
    updatedAt: record.updatedAt || null,
  }
}

function saveState(charId, state, snap, isLive) {
  const store = { ...readStore(snap) }
  store[charId] = { ...state, updatedAt: new Date().toISOString() }
  writeStore(store, snap, isLive)
  return getAutoStoryState(charId, snap)
}

/** 把服务端返回的主线状态写回本地缓存 */
function applyServerState(charId, state, snap, isLive) {
  if (!charId || !state) return getAutoStoryState(charId, snap)
  const store = { ...readStore(snap) }
  store[charId] = {
    enabled: Boolean(state.enabled),
    actIndex: Number.isFinite(state.actIndex) ? state.actIndex : 0,
    turnsInAct: Number.isFinite(state.turnsInAct) ? state.turnsInAct : 0,
    totalTurns: Number.isFinite(state.totalTurns) ? state.totalTurns : 0,
    updatedAt: state.updatedAt || new Date().toISOString(),
  }
  writeStore(store, snap, isLive)
  return getAutoStoryState(charId, snap)
}

/**
 * 拉取服务端主线进度并回写本地缓存（离线时静默跳过）。
 * @param {string} charId
 */
export async function syncAutoStoryFromApi(charId, isLive = () => true) {
  const snap = captureSessionSnapshot()
  if (!charId || !isBackendOnline() || snap.pendingLogout || !isLive()) return null
  try {
    const res = await apiRequest(`/api/auto-story/${encodeURIComponent(charId)}`, { sessionSnapshot: snap })
    if (!isSessionSnapshotActive(snap) || !isLive()) return null
    return applyServerState(charId, res?.state, snap, isLive)
  } catch {
    return null
  }
}

/** 把主线操作同步到服务端（离线静默跳过） */
function syncActionToApi(charId, action, extra, snap, isLive) {
  if (!isBackendOnline() || snap.pendingLogout || !isSessionSnapshotActive(snap) || !isLive()) return
  apiRequest(`/api/auto-story/${encodeURIComponent(charId)}`, {
    sessionSnapshot: snap,
    method: 'PUT',
    body: { action, ...extra },
  })
    .then(res => {
      if (res?.state && isSessionSnapshotActive(snap) && isLive()) applyServerState(charId, res.state, snap, isLive)
    })
    .catch(() => {
      // 离线 / 失败时保留本地状态
    })
}

function clampActIndex(index, acts) {
  const len = Array.isArray(acts) && acts.length > 0 ? acts.length : 1
  if (!Number.isInteger(index) || index < 0) return 0
  return Math.min(index, len - 1)
}

/** 开关自动主线推进（默认关），进度保留 */
export function setAutoStoryEnabled(charId, enabled, isLive = () => true) {
  const snap = captureSessionSnapshot()
  const current = getAutoStoryState(charId, snap)
  const next = saveState(charId, { ...current, enabled: Boolean(enabled) }, snap, isLive)
  syncActionToApi(charId, 'toggle', { enabled: Boolean(enabled) }, snap, isLive)
  return next
}

/** 更新当前幕（保证不越界） */
export function setAutoStoryAct(charId, actIndex, acts, isLive = () => true) {
  const snap = captureSessionSnapshot()
  const current = getAutoStoryState(charId, snap)
  return saveState(charId, { ...current, actIndex: clampActIndex(actIndex, acts), turnsInAct: 0 }, snap, isLive)
}

/**
 * 记录一轮有效对话（用户发言 + 角色正常回复）。开启时按轮次自动推进。
 * @returns {{ state: object, advanced: boolean, completed: boolean, fromActIndex: number, toActIndex: number }}
 */
export function recordEffectiveTurn(charId, acts, isLive = () => true) {
  const snap = captureSessionSnapshot()
  const list = Array.isArray(acts) && acts.length > 0 ? acts : []
  const current = getAutoStoryState(charId, snap)
  if (!current.enabled) {
    return {
      state: current,
      advanced: false,
      completed: false,
      fromActIndex: current.actIndex,
      toActIndex: current.actIndex,
    }
  }
  const maxIndex = Math.max(0, list.length - 1)
  const actIndex = Math.min(current.actIndex, maxIndex)
  const nextTurns = current.turnsInAct + 1
  const isLastAct = actIndex >= maxIndex

  if (isLastAct) {
    const state = saveState(charId, {
      ...current,
      actIndex,
      turnsInAct: AUTO_ADVANCE_TURNS,
      totalTurns: current.totalTurns + 1,
    }, snap, isLive)
    syncActionToApi(charId, 'turn', { enabled: true }, snap, isLive)
    return { state, advanced: false, completed: true, fromActIndex: actIndex, toActIndex: actIndex }
  }

  if (nextTurns >= AUTO_ADVANCE_TURNS) {
    const nextIndex = actIndex + 1
    const state = saveState(charId, {
      ...current,
      actIndex: nextIndex,
      turnsInAct: 0,
      totalTurns: current.totalTurns + 1,
    }, snap, isLive)
    syncActionToApi(charId, 'turn', { enabled: true }, snap, isLive)
    return { state, advanced: true, completed: false, fromActIndex: actIndex, toActIndex: nextIndex }
  }

  const state = saveState(charId, {
    ...current,
    actIndex,
    turnsInAct: nextTurns,
    totalTurns: current.totalTurns + 1,
  }, snap, isLive)
  syncActionToApi(charId, 'turn', { enabled: true }, snap, isLive)
  return { state, advanced: false, completed: false, fromActIndex: actIndex, toActIndex: actIndex }
}

/** 手动推进下一幕（兜底）；已在最后一幕时返回 advanced=false */
export function advanceActManually(charId, acts, isLive = () => true) {
  const snap = captureSessionSnapshot()
  const list = Array.isArray(acts) && acts.length > 0 ? acts : []
  const current = getAutoStoryState(charId, snap)
  const maxIndex = Math.max(0, list.length - 1)
  const actIndex = Math.min(current.actIndex, maxIndex)
  if (actIndex >= maxIndex) {
    return { state: { ...current, actIndex: maxIndex }, advanced: false, completed: true, fromActIndex: actIndex, toActIndex: actIndex }
  }
  const nextIndex = actIndex + 1
  const state = saveState(charId, { ...current, actIndex: nextIndex, turnsInAct: 0 }, snap, isLive)
  syncActionToApi(charId, 'advance', { maxActs: list.length }, snap, isLive)
  return { state, advanced: true, completed: false, fromActIndex: actIndex, toActIndex: nextIndex }
}

/** 回到第 1 幕（保留开关状态） */
export function restartAutoStory(charId, isLive = () => true) {
  const snap = captureSessionSnapshot()
  const current = getAutoStoryState(charId, snap)
  const state = saveState(charId, { ...current, actIndex: 0, turnsInAct: 0 }, snap, isLive)
  syncActionToApi(charId, 'restart', {}, snap, isLive)
  return state
}
