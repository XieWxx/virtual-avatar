// 私人记忆本本地 Store（仅保存在本地档案，供外部 MCP 静默读取，不进入公开广场）
// 数据结构：Record<personaId, Array<{ id, content, source: 'seed' | 'user' | 'mcp', memberName?, createdAt, updatedAt }>>
//
// 后端对接（阶段二）：在线时以服务端为真源（GET/POST/PATCH/DELETE /api/memories/:personaId），
// 离线时静默回退 localStorage。同步读函数签名与 PRIVATE_MEMORIES_EVENT 广播保持不变。
import { getAllUserBonds } from './userBonds'
import { apiRequest, captureSessionSnapshot, isSessionSnapshotActive, readSessionCache, writeSessionCache, isBackendOnline } from './apiClient'

export const PRIVATE_MEMORIES_STORAGE_KEY = 'guanwo_private_memories_v1'
export const PRIVATE_MEMORIES_EVENT = 'guanwo:private-memories-updated'
export const PRIVATE_MEMORY_MAX_LENGTH = 200
const MAX_ITEMS_PER_CHARACTER = 80

function readStore(snap) {
  const items = readSessionCache(PRIVATE_MEMORIES_STORAGE_KEY, snap)?.items
  return items && typeof items === 'object' && !Array.isArray(items) ? items : {}
}

function writeStoreRaw(store, snap) {
  return writeSessionCache(PRIVATE_MEMORIES_STORAGE_KEY, { items: store }, snap)
}

function writeStoreAndNotify(store, snap) {
  if (!writeStoreRaw(store, snap) || !isSessionSnapshotActive(snap)) return
  try {
    window.dispatchEvent(new CustomEvent(PRIVATE_MEMORIES_EVENT))
  } catch {
    // ignore
  }
}

function normalizeContent(content) {
  return String(content ?? '').trim().slice(0, PRIVATE_MEMORY_MAX_LENGTH)
}

function normalizeMeta(meta = {}) {
  const result = {}
  if (['core', 'situational'].includes(meta.layer)) result.layer = meta.layer
  if (['general', 'call', 'diet', 'promise', 'date', 'taboo'].includes(meta.category)) result.category = meta.category
  if (meta.fields && typeof meta.fields === 'object' && !Array.isArray(meta.fields)) {
    try { if (JSON.stringify(meta.fields).length <= 1000) result.fields = meta.fields } catch { /* ignore unserializable metadata */ }
  }
  if (Array.isArray(meta.keywords)) result.keywords = meta.keywords.map(value => String(value).trim().slice(0, 24)).filter(Boolean).slice(0, 10)
  if (meta.expiresAt === '') result.expiresAt = ''
  else if (typeof meta.expiresAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(meta.expiresAt)) {
    const [year, month, day] = meta.expiresAt.split('-').map(Number)
    const date = new Date(Date.UTC(year, month - 1, day))
    if (date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day) result.expiresAt = meta.expiresAt
  }
  return result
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
function applyServerMemories(personaId, items, snap) {
  if (!personaId || !isSessionSnapshotActive(snap)) return null
  const store = readStore(snap)
  const list = Array.isArray(items) ? items : []
  store[personaId] = list
  writeStoreAndNotify(store, snap)
  return isSessionSnapshotActive(snap) ? sortMemoriesDesc(list) : null
}

/**
 * 从服务端拉取某角色的私人记忆并覆盖本地缓存（离线时静默跳过）。
 * @param {string} personaId
 */
export async function syncPrivateMemories(personaId) {
  const snap = captureSessionSnapshot()
  if (!personaId || !isBackendOnline() || snap.pendingLogout) return null
  try {
    const res = await apiRequest(`/api/memories/${encodeURIComponent(personaId)}`, { sessionSnapshot: snap })
    if (!isSessionSnapshotActive(snap)) return null
    return applyServerMemories(personaId, res.items, snap)
  } catch {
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

function getOrInitList(character, store, snap, { persistSeeds = false } = {}) {
  const id = character?.id
  if (!id) return { list: [], initialized: false }
  if (Array.isArray(store[id])) {
    return { list: store[id], initialized: false }
  }
  const seeds = buildSeedMemories(character)
  if (seeds.length > 0) {
    if (persistSeeds) {
      store[id] = seeds
      writeStoreRaw(store, snap)
    }
    return { list: seeds, initialized: true }
  }
  return { list: [], initialized: false }
}

/**
 * 读取某角色的私人记忆。
 * 若本地暂无该角色记录且 character.memories 存在，则以 source: 'seed' 冷启动兜底并落盘（不派发事件，避免渲染期循环）。
 */
export function getPrivateMemories(character, snap = captureSessionSnapshot()) {
  if (!character?.id) return []
  const store = readStore(snap)
  if (Array.isArray(store[character.id])) {
    return sortMemoriesDesc(store[character.id])
  }
  const seeds = buildSeedMemories(character)
  if (seeds.length > 0) {
    store[character.id] = seeds
    writeStoreRaw(store, snap)
    return isSessionSnapshotActive(snap) ? sortMemoriesDesc(seeds) : []
  }
  return []
}

/** 新增一条私人记忆，返回该角色最新的记忆列表（新→旧）。 */
export function addPrivateMemory(character, content, memberName = '', meta = {}) {
  const snap = captureSessionSnapshot()
  if (!character?.id) return []
  const text = normalizeContent(content)
  if (!text) return getPrivateMemories(character, snap)
  const store = readStore(snap)
  const { list } = getOrInitList(character, store, snap, { persistSeeds: true })
  const now = new Date().toISOString()
  const item = {
    id: makeMemoryId('mem'),
    content: text,
    ...normalizeMeta(meta),
    source: 'user',
    createdAt: now,
    updatedAt: now,
  }
  const member = String(memberName || '').trim()
  if (member) item.memberName = member
  const next = [item, ...list].slice(0, MAX_ITEMS_PER_CHARACTER)
  store[character.id] = next
  writeStoreAndNotify(store, snap)
  syncAddMemoryToApi(character.id, text, member, normalizeMeta(meta), snap)
  return isSessionSnapshotActive(snap) ? sortMemoriesDesc(next) : []
}

/** 行内编辑一条私人记忆，返回最新列表。 */
export function updatePrivateMemory(character, memoryId, content, meta = {}) {
  const snap = captureSessionSnapshot()
  if (!character?.id || !memoryId) return getPrivateMemories(character, snap)
  const text = normalizeContent(content)
  if (!text) return getPrivateMemories(character, snap)
  const store = readStore(snap)
  const { list } = getOrInitList(character, store, snap, { persistSeeds: true })
  let changed = false
  const now = new Date().toISOString()
  const next = list.map(item => {
    if (item.id !== memoryId) return item
    changed = true
    return { ...item, content: text, ...normalizeMeta(meta), updatedAt: now }
  })
  if (!changed) return isSessionSnapshotActive(snap) ? sortMemoriesDesc(list) : []
  store[character.id] = next
  writeStoreAndNotify(store, snap)
  syncUpdateMemoryToApi(character.id, memoryId, text, normalizeMeta(meta), snap)
  return isSessionSnapshotActive(snap) ? sortMemoriesDesc(next) : []
}

/** 删除一条私人记忆，返回最新列表（即使删空也不会重新生成 seed）。 */
export function deletePrivateMemory(character, memoryId) {
  const snap = captureSessionSnapshot()
  if (!character?.id || !memoryId) return getPrivateMemories(character, snap)
  const store = readStore(snap)
  const { list } = getOrInitList(character, store, snap, { persistSeeds: true })
  const next = list.filter(item => item.id !== memoryId)
  store[character.id] = next
  writeStoreAndNotify(store, snap)
  syncDeleteMemoryToApi(character.id, memoryId, snap)
  return isSessionSnapshotActive(snap) ? sortMemoriesDesc(next) : []
}

/* ---------------- 服务端同步（在线时以服务端为真源） ---------------- */

function syncAddMemoryToApi(personaId, content, memberName, meta, snap) {
  if (!isBackendOnline() || snap.pendingLogout || !isSessionSnapshotActive(snap)) return
  apiRequest(`/api/memories/${encodeURIComponent(personaId)}`, {
    sessionSnapshot: snap,
    method: 'POST',
    body: { content, memberName: memberName || '', ...meta },
  })
    .then(res => {
      if (res?.items && isSessionSnapshotActive(snap)) applyServerMemories(personaId, res.items, snap)
    })
    .catch(() => {
      // 离线 / 失败时保留本地乐观写入
    })
}

function syncUpdateMemoryToApi(personaId, memoryId, content, meta, snap) {
  if (!isBackendOnline() || snap.pendingLogout || !isSessionSnapshotActive(snap)) return
  apiRequest(`/api/memories/${encodeURIComponent(personaId)}/${encodeURIComponent(memoryId)}`, {
    sessionSnapshot: snap,
    method: 'PATCH',
    body: { content, ...meta },
  })
    .then(res => {
      if (res?.items && isSessionSnapshotActive(snap)) applyServerMemories(personaId, res.items, snap)
    })
    .catch(() => {
      // ignore
    })
}

function syncDeleteMemoryToApi(personaId, memoryId, snap) {
  if (!isBackendOnline() || snap.pendingLogout || !isSessionSnapshotActive(snap)) return
  apiRequest(`/api/memories/${encodeURIComponent(personaId)}/${encodeURIComponent(memoryId)}`, {
    sessionSnapshot: snap,
    method: 'DELETE',
  })
    .then(res => {
      if (res?.items && isSessionSnapshotActive(snap)) applyServerMemories(personaId, res.items, snap)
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
  const snap = captureSessionSnapshot()
  if (!Array.isArray(allCharacters)) return []
  const store = readStore(snap)
  const bondStore = getAllUserBonds(snap) || {}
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
    const memories = getPrivateMemories(character, snap)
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

  if (!isSessionSnapshotActive(snap)) return []
  return entries.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
}

export function getExpiringMemories(allCharacters = [], withinDays = 7) {
  const snap = captureSessionSnapshot()
  const store = readStore(snap)
  const names = new Map(allCharacters.map(character => [character.id, character.name]))
  const today = new Date(); today.setHours(0, 0, 0, 0)
  return Object.entries(store).flatMap(([personaId, items]) => (Array.isArray(items) ? items : []).flatMap(item => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(item.expiresAt || '')) return []
    const date = new Date(`${item.expiresAt}T00:00:00`)
    if (Number.isNaN(date.getTime())) return []
    const daysLeft = Math.round((date - today) / 86400000)
    return daysLeft <= withinDays ? [{ ...item, personaId, personaName: names.get(personaId) || '', daysLeft, isExpired: daysLeft < 0 }] : []
  })).sort((a, b) => a.daysLeft - b.daysLeft)
}

export async function syncExpiringMemoriesFromApi(withinDays = 7, allCharacters = []) {
  const snap = captureSessionSnapshot()
  if (!isBackendOnline() || snap.pendingLogout) return getExpiringMemories(allCharacters, withinDays)
  try {
    const data = await apiRequest(`/api/memories/expiring?withinDays=${encodeURIComponent(withinDays)}`, { sessionSnapshot: snap })
    return isSessionSnapshotActive(snap) ? (data.items || data.memories || []) : []
  } catch { return getExpiringMemories(allCharacters, withinDays) }
}
