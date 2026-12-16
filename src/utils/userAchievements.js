// 成就徽章墙聚合 Store：合并内置角色 CHARACTERS 与用户共创角色 getPublishedPersonas() 的全部 achievements，
// 并叠加本地运行时解锁覆盖层（仅由外部 MCP / Agent 静默写入，UI 严禁提供手动点亮入口）。
//
// 后端对接（阶段二）：GET /api/achievements 只读合并已解锁成就并回写本地覆盖层。
// 前端绝不提供任何手工点亮成就的 REST 调用（成就只由外部 MCP unlock_achievement 写入）。
import { CHARACTERS } from '../data'
import { getPublishedPersonas } from './customPersonas'
import { apiRequest, isBackendOnline, registerMcpEventHandler } from './apiClient'

export const USER_ACHIEVEMENTS_STORAGE_KEY = 'guanwo_user_achievements_v1'
export const ACHIEVEMENTS_UPDATED_EVENT = 'guanwo:achievements-updated'

function getStorage() {
  try {
    if (typeof window === 'undefined') return null
    return window.localStorage || null
  } catch {
    return null
  }
}

function readOverlay() {
  const storage = getStorage()
  if (!storage) return {}
  try {
    const raw = storage.getItem(USER_ACHIEVEMENTS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function writeOverlay(overlay) {
  const storage = getStorage()
  if (!storage) return false
  try {
    storage.setItem(USER_ACHIEVEMENTS_STORAGE_KEY, JSON.stringify(overlay))
  } catch {
    // ignore storage quota errors in prototype
    return false
  }
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(ACHIEVEMENTS_UPDATED_EVENT))
    }
  } catch {
    // ignore
  }
  return true
}

function mergeCharacterPool(publishedPersonas) {
  const published = Array.isArray(publishedPersonas) ? publishedPersonas : getPublishedPersonas()
  const seen = new Set()
  const pool = []
  ;[...published, ...CHARACTERS].forEach(char => {
    if (!char || !char.id || seen.has(char.id)) return
    seen.add(char.id)
    pool.push(char)
  })
  return pool
}

/* ---------------- 服务端成就只读缓存 ---------------- */

export const SERVER_ACHIEVEMENTS_CACHE_KEY = 'guanwo_api_achievements_v1'

function readServerAchievements() {
  const storage = getStorage()
  if (!storage) return { items: [], stats: null }
  try {
    const raw = storage.getItem(SERVER_ACHIEVEMENTS_CACHE_KEY)
    if (!raw) return { items: [], stats: null }
    const parsed = JSON.parse(raw)
    return {
      items: Array.isArray(parsed?.items) ? parsed.items : [],
      stats: parsed?.stats || null,
    }
  } catch {
    return { items: [], stats: null }
  }
}

/**
 * 拉取服务端成就图鉴（只读），把已解锁成就写入本地覆盖层并广播事件。
 * 注意：这里只做「读取 + 同步」，前端绝不提供任何手工点亮成就的 REST 调用。
 */
export async function syncAchievementsFromApi() {
  if (!isBackendOnline()) return null
  try {
    const res = await apiRequest('/api/achievements')
    const items = Array.isArray(res.items) ? res.items : []

    // 1) 已解锁成就写入覆盖层（以当前账号服务端返回为准，避免跨账号残留）
    const prevOverlay = readOverlay()
    const overlay = {}
    items.forEach(item => {
      if (!item?.id || !item.unlocked) return
      const prev = prevOverlay[item.id] && typeof prevOverlay[item.id] === 'object' ? prevOverlay[item.id] : {}
      overlay[item.id] = {
        ...prev,
        unlocked: true,
        unlockedAt: item.unlockedAt || prev.unlockedAt || '',
        client: item.client || prev.client || '',
        quote: item.quote ?? prev.quote ?? '',
        monologue: item.monologue ?? prev.monologue ?? '',
        condition: item.condition ?? prev.condition ?? '',
        updatedAt: new Date().toISOString(),
      }
    })
    writeOverlay(overlay)

    // 2) 全量图鉴缓存（供广场种子角色等本地没有的角色也能展示成就）
    const storage = getStorage()
    if (storage) {
      try {
        storage.setItem(
          SERVER_ACHIEVEMENTS_CACHE_KEY,
          JSON.stringify({ items, stats: res.stats || null, updatedAt: new Date().toISOString() })
        )
      } catch {
        // ignore
      }
    }
    return items
  } catch {
    return null
  }
}

/**
 * 获取合并后的全部成就（内置 + 共创 + 服务端图鉴 + 本地运行时解锁覆盖层）。
 * 每条记录补充 charId / charName / charGrad / charCover / isCustomChar / playMode / scale 字段。
 */
export function getAllMergedAchievements(publishedPersonas) {
  const overlay = readOverlay()
  const pool = mergeCharacterPool(publishedPersonas)
  const seenAch = new Set()
  const list = []

  pool.forEach(char => {
    const rawList = Array.isArray(char.achievements) ? char.achievements : []
    rawList.forEach(ach => {
      if (!ach || !ach.id || seenAch.has(ach.id)) return
      seenAch.add(ach.id)
      const merged = {
        ...ach,
        charId: char.id,
        charName: char.name,
        charGrad: char.grad || '',
        charCover: char.coverImage || '',
        isCustomChar: Boolean(char.isUserPublished),
        playMode: char.playMode || '',
        scale: char.scale || '',
      }
      const ov = overlay[ach.id]
      if (ov && typeof ov === 'object' && ov.unlocked !== false) {
        merged.unlocked = true
        if (ov.unlockedAt) merged.unlockedAt = ov.unlockedAt
        if (ov.client) merged.client = ov.client
        if (ov.quote) merged.quote = ov.quote
        if (ov.monologue) merged.monologue = ov.monologue
        if (ov.condition) merged.condition = ov.condition
      }
      list.push(merged)
    })
  })

  // 服务端图鉴补充本地角色池里没有的角色（例如广场种子卡 h1~h11）
  const server = readServerAchievements()
  server.items.forEach(ach => {
    if (!ach || !ach.id || seenAch.has(ach.id)) return
    seenAch.add(ach.id)
    const ov = overlay[ach.id]
    const merged = {
      ...ach,
      charId: ach.charId || '',
      charName: ach.charName || '',
      charGrad: ach.charGrad || '',
      charCover: ach.charCover || '',
      isCustomChar: Boolean(ach.isCustomChar),
      playMode: ach.playMode || '',
      scale: ach.scale || '',
    }
    if (ov && typeof ov === 'object' && ov.unlocked !== false) {
      merged.unlocked = true
      if (ov.unlockedAt) merged.unlockedAt = ov.unlockedAt
      if (ov.client) merged.client = ov.client
      if (ov.quote) merged.quote = ov.quote
      if (ov.monologue) merged.monologue = ov.monologue
      if (ov.condition) merged.condition = ov.condition
    }
    list.push(merged)
  })

  return list
}

/** 按角色 id 获取该角色的成就列表（已合并覆盖层）。 */
export function getAchievementsByCharId(charId) {
  if (!charId) return []
  return getAllMergedAchievements().filter(a => a.charId === charId)
}

/** 按成就 id 精确查询，未命中返回 null。 */
export function findAchievementById(achId) {
  if (!achId) return null
  return getAllMergedAchievements().find(a => a.id === achId) || null
}

/**
 * 仅供内部 / 外部 MCP 工具预留的静默解锁入口（UI 上严禁绑定任何手动点亮按钮）。
 * payload: { unlockedAt?, client?, quote?, monologue?, condition? }
 */
export function unlockAchievementFromMcp(achId, payload = {}) {
  if (!achId) return null
  const overlay = readOverlay()
  const prev = overlay[achId] && typeof overlay[achId] === 'object' ? overlay[achId] : {}
  const now = new Date()
  const unlockedAt =
    payload.unlockedAt ||
    prev.unlockedAt ||
    now.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  const record = {
    ...prev,
    unlocked: true,
    unlockedAt,
    client: payload.client || prev.client || '外部 MCP · unlock_achievement',
    quote: payload.quote ?? prev.quote ?? '',
    monologue: payload.monologue ?? prev.monologue ?? '',
    updatedAt: now.toISOString(),
  }
  if (payload.condition) record.condition = payload.condition
  overlay[achId] = record
  writeOverlay(overlay)
  return findAchievementById(achId) || { ...record, id: achId, charId: payload.charId || '' }
}

/* ---------------- 实时事件：外部 MCP 解锁成就 → 同步覆盖层 ---------------- */

registerMcpEventHandler('achievement_unlocked', payload => {
  if (!payload?.achievementId) return
  const overlay = readOverlay()
  const prev = overlay[payload.achievementId] && typeof overlay[payload.achievementId] === 'object'
    ? overlay[payload.achievementId]
    : {}
  overlay[payload.achievementId] = {
    ...prev,
    unlocked: true,
    unlockedAt: prev.unlockedAt || new Date().toISOString(),
    client: prev.client || '外部 MCP · unlock_achievement',
    quote: payload.quote ?? prev.quote ?? '',
    monologue: payload.monologue ?? prev.monologue ?? '',
    updatedAt: new Date().toISOString(),
  }
  writeOverlay(overlay)
})
