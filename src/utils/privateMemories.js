// 私人记忆本本地 Store（仅保存在本地档案，供外部 MCP 静默读取，不进入公开广场）
// 数据结构：Record<personaId, Array<{ id, content, source: 'seed' | 'user' | 'mcp', memberName?, createdAt, updatedAt }>>
//
// 后端对接（阶段二）：在线时以服务端为真源（GET/POST/PATCH/DELETE /api/memories/:personaId），
// 离线时静默回退 localStorage。同步读函数签名与 PRIVATE_MEMORIES_EVENT 广播保持不变。
import { getAllUserBonds } from './userBonds'
import { apiRequest, isBackendOnline, isOfflineError } from './apiClient'

export const PRIVATE_MEMORIES_STORAGE_KEY = 'guanwo_private_memories_v1'
export const PRIVATE_MEMORIES_EVENT = 'guanwo:private-memories-updated'
export const PRIVATE_MEMORY_MAX_LENGTH = 200
const MAX_ITEMS_PER_CHARACTER = 80

function getStorage() {
  try {
    if (typeof window === 'undefined') return null
    return window.localStorage || null
  } catch {
    return null
  }
}

function readStore() {
  const storage = getStorage()
  if (!storage) return {}
  try {
    const raw = storage.getItem(PRIVATE_MEMORIES_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function writeStoreRaw(store) {
  const storage = getStorage()
  if (!storage) return false
  try {
    storage.setItem(PRIVATE_MEMORIES_STORAGE_KEY, JSON.stringify(store))
    return true
  } catch {
    // 原型里忽略存储配额错误
    return false
  }
}

function writeStoreAndNotify(store) {
  if (!writeStoreRaw(store)) return
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(PRIVATE_MEMORIES_EVENT))
    }
  } catch {
    // ignore
  }
}

function normalizeContent(content) {
  return String(content ?? '').trim().slice(0, PRIVATE_MEMORY_MAX_LENGTH)
}

function makeMemoryId(prefix = 'mem') {
  const rand = Math.random().toString(36).slice(2, 7)
  return `${prefix}-${Date.now().toString(36)}-${rand}`
}

function sortMemoriesDesc(list) {
  return list.slice().sort((a, b) => {
    const ta = String(a?.updatedAt || a?.createdAt || '')
    const tb = String(b?.updatedAt || b?.createdAt || '')
    return tb.localeCompare(ta)
  })
}

/** 把服务端记忆列表覆盖写入本地缓存并广播事件 */
function applyServerMemories(personaId, items) {
  if (!personaId) return []
  const store = readStore()
  const list = Array.isArray(items) ? items : []
  store[personaId] = list
  writeStoreAndNotify(store)
  return sortMemoriesDesc(list)
}

/**
 * 从服务端拉取某角色的私人记忆并覆盖本地缓存（离线时静默跳过）。
 * @param {string} personaId
 */
export async function syncPrivateMemories(personaId) {
  if (!personaId || !isBackendOnline()) return null
  try {
    const res = await apiRequest(`/api/memories/${encodeURIComponent(personaId)}`)
    return applyServerMemories(personaId, res.items)
  } catch (err) {
    if (isOfflineError(err)) return null
    return null
  }
}

function buildSeedMemories(character) {
  const id = character?.id
  const rawList = Array.isArray(character?.memories) ? character.memories : []
  if (!id || rawList.length === 0) return []
  const now = new Date().toISOString()
  return rawList
    .map(item => normalizeContent(item))
    .filter(Boolean)
    .map((content, idx) => ({
      id: `seed-${id}-${idx + 1}`,
      content,
      source: 'seed',
      createdAt: now,
      updatedAt: now,
    }))
}

function getOrInitList(character, store, { persistSeeds = false } = {}) {
  const id = character?.id
  if (!id) return { list: [], initialized: false }
  if (Array.isArray(store[id])) {
    return { list: store[id], initialized: false }
  }
  const seeds = buildSeedMemories(character)
  if (seeds.length > 0) {
    if (persistSeeds) {
      store[id] = seeds
      writeStoreRaw(store)
    }
    return { list: seeds, initialized: true }
  }
  return { list: [], initialized: false }
}

/**
 * 读取某角色的私人记忆。
 * 若本地暂无该角色记录且 character.memories 存在，则以 source: 'seed' 冷启动兜底并落盘（不派发事件，避免渲染期循环）。
 */
export function getPrivateMemories(character) {
  if (!character?.id) return []
  const store = readStore()
  if (Array.isArray(store[character.id])) {
    return sortMemoriesDesc(store[character.id])
  }
  const seeds = buildSeedMemories(character)
  if (seeds.length > 0) {
    store[character.id] = seeds
    writeStoreRaw(store)
    return sortMemoriesDesc(seeds)
  }
  return []
}

/** 新增一条私人记忆，返回该角色最新的记忆列表（新→旧）。 */
export function addPrivateMemory(character, content, memberName = '') {
  if (!character?.id) return []
  const text = normalizeContent(content)
  if (!text) return getPrivateMemories(character)
  const store = readStore()
  const { list } = getOrInitList(character, store, { persistSeeds: true })
  const now = new Date().toISOString()
  const item = {
    id: makeMemoryId('mem'),
    content: text,
    source: 'user',
    createdAt: now,
    updatedAt: now,
  }
  const member = String(memberName || '').trim()
  if (member) item.memberName = member
  const next = [item, ...list].slice(0, MAX_ITEMS_PER_CHARACTER)
  store[character.id] = next
  writeStoreAndNotify(store)
  syncAddMemoryToApi(character.id, text, member)
  return sortMemoriesDesc(next)
}

/** 行内编辑一条私人记忆，返回最新列表。 */
export function updatePrivateMemory(character, memoryId, content) {
  if (!character?.id || !memoryId) return getPrivateMemories(character)
  const text = normalizeContent(content)
  if (!text) return getPrivateMemories(character)
  const store = readStore()
  const { list } = getOrInitList(character, store, { persistSeeds: true })
  let changed = false
  const now = new Date().toISOString()
  const next = list.map(item => {
    if (item.id !== memoryId) return item
    changed = true
    return { ...item, content: text, updatedAt: now }
  })
  if (!changed) return sortMemoriesDesc(list)
  store[character.id] = next
  writeStoreAndNotify(store)
  syncUpdateMemoryToApi(character.id, memoryId, text)
  return sortMemoriesDesc(next)
}

/** 删除一条私人记忆，返回最新列表（即使删空也不会重新生成 seed）。 */
export function deletePrivateMemory(character, memoryId) {
  if (!character?.id || !memoryId) return getPrivateMemories(character)
  const store = readStore()
  const { list } = getOrInitList(character, store, { persistSeeds: true })
  const next = list.filter(item => item.id !== memoryId)
  store[character.id] = next
  writeStoreAndNotify(store)
  syncDeleteMemoryToApi(character.id, memoryId)
  return sortMemoriesDesc(next)
}

/* ---------------- 服务端同步（在线时以服务端为真源） ---------------- */

function syncAddMemoryToApi(personaId, content, memberName) {
  if (!isBackendOnline()) return
  apiRequest(`/api/memories/${encodeURIComponent(personaId)}`, {
    method: 'POST',
    body: { content, memberName: memberName || '' },
  })
    .then(res => {
      if (res?.items) applyServerMemories(personaId, res.items)
    })
    .catch(() => {
      // 离线 / 失败时保留本地乐观写入
    })
}

function syncUpdateMemoryToApi(personaId, memoryId, content) {
  if (!isBackendOnline()) return
  apiRequest(`/api/memories/${encodeURIComponent(personaId)}/${encodeURIComponent(memoryId)}`, {
    method: 'PATCH',
    body: { content },
  })
    .then(res => {
      if (res?.items) applyServerMemories(personaId, res.items)
    })
    .catch(() => {
      // ignore
    })
}

function syncDeleteMemoryToApi(personaId, memoryId) {
  if (!isBackendOnline()) return
  apiRequest(`/api/memories/${encodeURIComponent(personaId)}/${encodeURIComponent(memoryId)}`, {
    method: 'DELETE',
  })
    .then(res => {
      if (res?.items) applyServerMemories(personaId, res.items)
    })
    .catch(() => {
      // ignore
    })
}

/**
 * 动态汇总「有私人记忆或有羁绊记录」的角色摘要，按最近更新时间倒序。
 * 返回：[{ character, personaId, name, memories, memoryCount, preview, updatedAt, hasBondRecord, bond }]
 */
export function getPrivateMemoryCharacters(allCharacters = []) {
  if (!Array.isArray(allCharacters)) return []
  const store = readStore()
  const bondStore = getAllUserBonds() || {}
  const seen = new Set()
  const entries = []

  allCharacters.forEach(character => {
    if (!character || !character.id || seen.has(character.id)) return
    const localList = store[character.id]
    const hasLocalMemories = Array.isArray(localList) && localList.length > 0
    const bondRec = bondStore[character.id] || null
    const hasBondRecord = Boolean(bondRec)
    if (!hasLocalMemories && !hasBondRecord) return
    seen.add(character.id)
    const memories = getPrivateMemories(character)
    const latest = memories[0] || null
    entries.push({
      character,
      personaId: character.id,
      name: character.name,
      memories,
      memoryCount: memories.length,
      preview: latest?.content || '',
      updatedAt: latest?.updatedAt || bondRec?.updatedAt || character.publishedAt || '',
      hasBondRecord,
      bond: bondRec,
    })
  })

  return entries.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
}
