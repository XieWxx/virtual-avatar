import { CHARACTERS } from '../data'
import { normalizeBondMetricItem, suggestBondMetricsForConfig } from './userBonds'
import { normalizeCastAge } from './workshopEngine'
import {
  apiRequest, captureSessionSnapshot, isSessionSnapshotActive, getCurrentUser, getSessionKey, getSessionTag, getSessionToken,
  isBackendOnline, isLegacyDraft, isOfflineError, isPendingLogout,
  LOCAL_DRAFT_PERSONAS_KEY, PUBLISHED_PERSONAS_KEY as STORAGE_KEY, readJsonCache, writeJsonCache,
} from './apiClient'

export const API_PERSONAS_CACHE_KEY = 'guanwo_api_personas_cache_v1'
export const API_PERSONA_DETAIL_CACHE_KEY = 'guanwo_api_persona_detail_v1'
export const PERSONAS_UPDATED_EVENT = 'guanwo-personas-updated'
const REACTION_FIELDS = ['likesCount', 'savesCount', 'likedByMe', 'savedByMe']
const PENDING_AUTH_OWNER = '__pending_auth__'
const LEGACY_DRAFT_OWNERS_KEY = 'guanwo_legacy_draft_owners_v1'
export const PERSONA_DELETION_LEDGER_KEY = 'guanwo_persona_deletions_v1'
export const PERSONA_TOMBSTONE_BACKUP_KEY = 'guanwo_persona_tombstones_v1'
const PERSONA_LEDGER_KEYS = [PERSONA_DELETION_LEDGER_KEY, PERSONA_TOMBSTONE_BACKUP_KEY]
const knownDeletedIds = new Set()
const ledgerKeyForId = id => `${PERSONA_DELETION_LEDGER_KEY}:${id}`
const backupKeyForId = id => `${PERSONA_TOMBSTONE_BACKUP_KEY}:${id}`

const PERSONA_CACHE_KEYS = [API_PERSONA_DETAIL_CACHE_KEY, API_PERSONAS_CACHE_KEY]

function readDeletionLedger() {
  let rev = 0
  const byId = Object.create(null)
  const merge = (revision, revisions) => {
    if (Number.isSafeInteger(revision)) rev = Math.max(rev, revision)
    for (const [id, value] of Object.entries(revisions || {})) {
      if (!Number.isSafeInteger(value) || value <= 0) continue
      byId[id] = Math.max(byId[id] || 0, value)
      rev = Math.max(rev, value)
    }
  }
  for (const key of PERSONA_LEDGER_KEYS) {
    const stored = readJsonCache(key)
    merge(stored?.rev, stored?.byId)
  }
  try {
    const storage = window.localStorage
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i)
      for (const prefix of PERSONA_LEDGER_KEYS) if (key?.startsWith(`${prefix}:`)) knownDeletedIds.add(key.slice(prefix.length + 1))
    }
  } catch { /* storage enumeration unavailable */ }
  for (const id of knownDeletedIds) {
    for (const key of [ledgerKeyForId(id), backupKeyForId(id)]) {
      const stored = readJsonCache(key)
      if (stored?.id === id && Number.isSafeInteger(stored.rev) && stored.rev > 0) {
        byId[id] = Math.max(byId[id] || 0, stored.rev)
        rev = Math.max(rev, stored.rev)
      }
    }
  }
  // 继续识别旧版本已经保存在缓存中的删除版本。
  for (const key of PERSONA_CACHE_KEYS) {
    const cache = readJsonCache(key)
    merge(cache?.ledgerRev, cache?.tombstones)
  }
  return { rev, byId }
}

export function personaRevision(id) {
  return readDeletionLedger().byId[id] || 0
}

function isPersonaRevisionCurrent(id, idRevision, globalRevision) {
  const ledger = readDeletionLedger()
  return ledger.rev === globalRevision && (ledger.byId[id] || 0) === idRevision
}

function advancePersonaRevision(id) {
  const { rev, byId } = readDeletionLedger()
  const nextRev = rev + 1
  const entry = { rev: nextRev, byId: { ...byId, [id]: nextRev } }
  knownDeletedIds.add(id)
  const perIdEntry = { id, rev: nextRev }
  const primaryWritten = writeJsonCache(ledgerKeyForId(id), perIdEntry)
  const globalWritten = writeJsonCache(PERSONA_DELETION_LEDGER_KEY, entry)
  if (primaryWritten && globalWritten && readJsonCache(ledgerKeyForId(id))?.rev >= nextRev) return true

  for (const key of PERSONA_CACHE_KEYS) removePersonaCache(key)
  const latest = readDeletionLedger()
  for (const [otherId, revision] of Object.entries(latest.byId)) {
    entry.byId[otherId] = Math.max(entry.byId[otherId] || 0, revision)
  }
  entry.rev = Math.max(nextRev, latest.rev)
  const backupWritten = writeJsonCache(backupKeyForId(id), perIdEntry)
  writeJsonCache(PERSONA_TOMBSTONE_BACKUP_KEY, entry)
  return (primaryWritten && readJsonCache(ledgerKeyForId(id))?.rev >= nextRev) ||
    (backupWritten && readJsonCache(backupKeyForId(id))?.rev >= nextRev)
}

function withDeletionLedgerLock(update) {
  // Web Locks 序列化同源标签页的读改写，旧浏览器沿用同步存储。
  return globalThis.navigator?.locks
    ? globalThis.navigator.locks.request(PERSONA_DELETION_LEDGER_KEY, update)
    : update()
}

const GRADS = [
  'linear-gradient(145deg,#6a5cff,#b06bff)',
  'linear-gradient(145deg,#2b2b4a,#6a4bd0)',
  'linear-gradient(145deg,#ff6a6a,#ff9a62)',
  'linear-gradient(145deg,#2c4b7c,#6b8de3)',
  'linear-gradient(145deg,#3a224d,#9c4d7a)',
  'linear-gradient(145deg,#1d5c55,#4fb0a0)',
]

export function compressImageFileToDataUrl(file, maxSize = 760, quality = 0.84) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('未选择图片文件'))
      return
    }
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('图片格式暂不支持解析'))
      img.onload = () => {
        try {
          const ratio = Math.min(1, maxSize / Math.max(img.width || 1, img.height || 1))
          const w = Math.max(1, Math.round((img.width || 600) * ratio))
          const h = Math.max(1, Math.round((img.height || 600) * ratio))
          const canvas = document.createElement('canvas')
          canvas.width = w
          canvas.height = h
          const ctx = canvas.getContext('2d')
          if (!ctx) {
            resolve(String(reader.result || ''))
            return
          }
          ctx.drawImage(img, 0, 0, w, h)
          const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg'
          const dataUrl = canvas.toDataURL(mime, mime === 'image/jpeg' ? quality : undefined)
          resolve(dataUrl || String(reader.result || ''))
        } catch (err) {
          resolve(String(reader.result || ''))
        }
      }
      img.src = String(reader.result || '')
    }
    reader.readAsDataURL(file)
  })
}

function readPersonaList(key) {
  try {
    const raw = getStorage()?.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writePersonaList(key, list) {
  const storage = getStorage()
  if (!storage) return false
  try {
    storage.setItem(key, JSON.stringify(list))
  } catch {
    return false
  }
  return true
}

function notifyPersonasUpdated(detail) {
  try {
    window.dispatchEvent(new CustomEvent(PERSONAS_UPDATED_EVENT, { detail }))
  } catch {
    // ignore
  }
}

export function getLocalOwnerId() {
  if (!getSessionToken() || isPendingLogout()) return 'guest'
  const user = getCurrentUser()
  return user ? String(user.id) : null
}

function matchesDraft(draft, ownerId, sessionTag) {
  return draft.localOwnerId === PENDING_AUTH_OWNER
    ? sessionTag !== 'guest' && draft.sessionTag === sessionTag
    : ownerId !== null && draft.localOwnerId === ownerId
}

function readLegacyOwners() {
  return new Map(Object.entries(readJsonCache(LEGACY_DRAFT_OWNERS_KEY, {})))
}

export function getUnclaimedLegacyDrafts() {
  const owners = readLegacyOwners()
  const recovered = new Set(readPersonaList(LOCAL_DRAFT_PERSONAS_KEY)
    .filter(draft => draft.recoveredLegacyDraft).map(draft => draft.id))
  return readPersonaList(STORAGE_KEY).filter(draft => isLegacyDraft(draft) &&
    !draft.localOwnerId && !owners.has(draft.id) && !recovered.has(draft.id))
}

function recoverLegacyDrafts(ids) {
  const wanted = new Set(ids)
  const candidates = getUnclaimedLegacyDrafts().filter(draft => wanted.has(draft.id))
  if (!candidates.length) return []
  const ownerId = getLocalOwnerId()
  const sessionTag = getSessionTag()
  const drafts = readPersonaList(LOCAL_DRAFT_PERSONAS_KEY)
  const recovered = candidates.map(draft => ({
    ...draft,
    auditStatus: 'local_only',
    localOwnerId: ownerId ?? PENDING_AUTH_OWNER,
    ...(ownerId === null ? { sessionTag } : {}),
    recoveredLegacyDraft: true,
  }))
  const recoveredIds = new Set(recovered.map(draft => draft.id))
  const next = [...recovered, ...drafts.filter(draft =>
    !recoveredIds.has(draft.id) || !matchesDraft(draft, ownerId, sessionTag))]
  if (!writePersonaList(LOCAL_DRAFT_PERSONAS_KEY, next)) return []
  const original = readPersonaList(STORAGE_KEY)
  const remaining = original.filter(draft => !candidates.some(candidate =>
    candidate.id === draft.id && isLegacyDraft(draft) && !draft.localOwnerId))
  // 先保存目标，再移除源。若源写入失败，回滚；回滚失败时由恢复标记防止再次认领。
  if (!writePersonaList(STORAGE_KEY, remaining) && writePersonaList(LOCAL_DRAFT_PERSONAS_KEY, drafts)) return []
  notifyPersonasUpdated()
  return recovered
}

export function claimLegacyDraft(id) {
  return recoverLegacyDrafts([id])[0] || null
}

export function claimAllUnclaimedLegacyDrafts() {
  return recoverLegacyDrafts(getUnclaimedLegacyDrafts().map(draft => draft.id))
}

export function discardUnclaimedLegacyDraft(id) {
  if (!getUnclaimedLegacyDrafts().some(draft => draft.id === id)) return false
  const remaining = readPersonaList(STORAGE_KEY).filter(draft =>
    draft.id !== id || !isLegacyDraft(draft) || draft.localOwnerId)
  if (!writePersonaList(STORAGE_KEY, remaining)) return false
  notifyPersonasUpdated()
  return true
}

export function migrateLegacyLocalDrafts() {
  const ownerId = getLocalOwnerId()
  const sessionTag = getSessionTag()
  const published = readPersonaList(STORAGE_KEY)
  const legacy = published.filter(isLegacyDraft)
  const drafts = readPersonaList(LOCAL_DRAFT_PERSONAS_KEY)
  const owners = readLegacyOwners()
  const migrated = new Set()
  let claimsPending = false

  if (ownerId !== null && sessionTag !== 'guest') {
    for (const draft of drafts.filter(item => item.localOwnerId === PENDING_AUTH_OWNER && item.sessionTag === sessionTag)) {
      const { sessionTag: _tag, ...data } = draft
      const index = drafts.findIndex(item => item.id === draft.id && item.localOwnerId === ownerId)
      const claimed = { ...data, localOwnerId: ownerId }
      if (index === -1) drafts.push(claimed)
      else drafts[index] = claimed
      drafts.splice(drafts.indexOf(draft), 1)
      claimsPending = true
    }
  }

  let ownersChanged = false
  for (const draft of legacy) {
    // 缺少可验证归属的旧版草稿留在原处，避免换号后被认领。
    const draftOwner = draft.localOwnerId || owners.get(draft.id)
    if (!draftOwner || draftOwner === PENDING_AUTH_OWNER) continue
    if (owners.get(draft.id) !== draftOwner) {
      owners.set(draft.id, draftOwner)
      ownersChanged = true
    }
    migrated.add(draft.id)
    if (!drafts.some(item => item.id === draft.id && item.localOwnerId === draftOwner)) {
      drafts.push({ ...draft, auditStatus: 'local_only', localOwnerId: draftOwner })
    }
  }

  if (ownersChanged) writeJsonCache(LEGACY_DRAFT_OWNERS_KEY, Object.fromEntries(owners))
  if ((migrated.size || claimsPending) && !writePersonaList(LOCAL_DRAFT_PERSONAS_KEY, drafts)) return false
  if (migrated.size) {
    if (!writePersonaList(STORAGE_KEY, published.filter(item => !isLegacyDraft(item) || !migrated.has(item.id)))) return false
    for (const id of migrated) owners.delete(id)
    writeJsonCache(LEGACY_DRAFT_OWNERS_KEY, Object.fromEntries(owners))
  }
  return migrated.size === legacy.length
}

export function getPublishedPersonas() {
  migrateLegacyLocalDrafts()
  const ownerId = getLocalOwnerId()
  const sessionTag = getSessionTag()
  const drafts = readPersonaList(LOCAL_DRAFT_PERSONAS_KEY)
  const revisions = readDeletionLedger().byId
  const isCurrent = row => (row.cachedPersonaRevision || 0) >= (revisions[row.id] || 0)
  const byId = new Map()
  for (const draft of drafts) {
    if (isCurrent(draft) && matchesDraft(draft, ownerId, sessionTag) &&
        (!byId.has(draft.id) || draft.localOwnerId === PENDING_AUTH_OWNER)) byId.set(draft.id, draft)
  }
  const legacyOwners = readLegacyOwners()
  for (const persona of readPersonaList(STORAGE_KEY)) {
    if (!isCurrent(persona) || (isPendingLogout() && !isLegacyDraft(persona))) continue
    const storedOwner = isLegacyDraft(persona)
      ? persona.localOwnerId || legacyOwners.get(persona.id)
      : persona.ownerId
    if (ownerId !== null && storedOwner === ownerId && !byId.has(persona.id)) byId.set(persona.id, persona)
  }
  return [...byId.values()]
}

function removeLocalDrafts(ids) {
  const ownerId = getLocalOwnerId()
  const sessionTag = getSessionTag()
  const drafts = readPersonaList(LOCAL_DRAFT_PERSONAS_KEY)
  const remaining = drafts.filter(draft => !ids.includes(draft.id) || !matchesDraft(draft, ownerId, sessionTag))
  return remaining.length === drafts.length || writePersonaList(LOCAL_DRAFT_PERSONAS_KEY, remaining)
}

export function savePublishedPersona(persona, beforeWrite = () => {}) {
  migrateLegacyLocalDrafts()
  const ownerId = getLocalOwnerId()
  const sessionTag = getSessionTag()
  const cachedPersonaRevision = personaRevision(persona.id)
  if (isLegacyDraft(persona)) {
    if (ownerId === null && sessionTag === 'guest') return null
    const drafts = readPersonaList(LOCAL_DRAFT_PERSONAS_KEY)
    const draft = {
      ...persona,
      auditStatus: 'local_only',
      cachedPersonaRevision,
      localOwnerId: ownerId ?? PENDING_AUTH_OWNER,
      ...(ownerId === null ? { sessionTag } : {}),
    }
    const next = [draft, ...drafts.filter(item => item.id !== draft.id || !matchesDraft(item, ownerId, sessionTag))]
    if (beforeWrite() === false) return null
    if (!writePersonaList(LOCAL_DRAFT_PERSONAS_KEY, next)) return null
    try {
      beforeWrite()
    } catch (err) {
      const saved = readPersonaList(LOCAL_DRAFT_PERSONAS_KEY)
      writePersonaList(LOCAL_DRAFT_PERSONAS_KEY, saved.filter(item => JSON.stringify(item) !== JSON.stringify(draft)))
      throw err
    }
    notifyPersonasUpdated()
    return draft
  }
  if (ownerId === null || isPendingLogout()) return null
  const published = { ...persona, ownerId, cachedPersonaRevision }
  const previous = readPersonaList(STORAGE_KEY)
  const list = [published, ...previous.filter(item => isLegacyDraft(item) || item.id !== persona.id || item.ownerId !== ownerId)]
  if (beforeWrite() === false || !writePersonaList(STORAGE_KEY, list)) return null
  try {
    if (beforeWrite() === false) {
      revertPersonaCacheWrite(STORAGE_KEY, list, previous)
      return null
    }
  } catch (err) {
    revertPersonaCacheWrite(STORAGE_KEY, list, previous)
    throw err
  }
  notifyPersonasUpdated()
  return published
}

function removePersonaCache(key) {
  try {
    getStorage()?.removeItem(key)
  } catch {
    // 浏览器可能禁用持久化存储。
  }
}

function prunePersonaApiCaches(shouldRemove) {
  for (const key of PERSONA_CACHE_KEYS) {
    const cache = readJsonCache(key)
    if (!cache?.items) continue
    const list = Array.isArray(cache.items)
    const ids = list ? cache.items.map(item => item.id) : Object.keys(cache.items)
    if (!ids.some(shouldRemove)) continue
    const items = list
      ? cache.items.filter(item => !shouldRemove(item.id))
      : Object.fromEntries(Object.entries(cache.items).filter(([id]) => !shouldRemove(id)))
    const { ledgerRev, tombstones } = cache
    const itemsRev = cache.itemsRev ?? cache.ledgerRev ?? 0
    if (writeJsonCache(key, { ...cache, items, itemsRev, ledgerRev, tombstones, source: 'delete' })) continue
    if (!writeJsonCache(key, { ledgerRev, tombstones, source: 'delete' })) removePersonaCache(key)
  }
}

function clearPersonaApiCaches(id) {
  const persisted = advancePersonaRevision(id)
  prunePersonaApiCaches(candidate => candidate === id)
  return persisted
}

export function deletePublishedPersona(id) {
  const startKey = getSessionKey()
  return withDeletionLedgerLock(() => {
    if (getSessionKey() !== startKey) return false
    return removePublishedPersona(id)
  })
}

function removePublishedPersona(id) {
  migrateLegacyLocalDrafts()
  const draftsRemoved = removeLocalDrafts([id])
  const ownerId = getLocalOwnerId()
  const owners = readLegacyOwners()
  const previous = readPersonaList(STORAGE_KEY)
  const list = previous.filter(item => item.id !== id || ownerId === null ||
    (isLegacyDraft(item) ? item.localOwnerId || owners.get(item.id) : item.ownerId) !== ownerId)
  const invalidated = clearPersonaApiCaches(id)
  const removed = list.length === previous.length || writePersonaList(STORAGE_KEY, list)
  notifyPersonasUpdated({ id, source: 'delete' })
  return invalidated && removed && draftsRemoved
}

export function getAllCharacters() {
  return [...getPublishedPersonas(), ...CHARACTERS]
}

export function getCharacterById(id) {
  if (!id) return CHARACTERS[0]
  const published = getPublishedPersonas()
  return (
    published.find(x => x.id === id) ||
    CHARACTERS.find(x => x.id === id) ||
    findApiPersonaById(id) ||
    CHARACTERS[0]
  )
}
/* ---------------- 后端同步（阶段二） ---------------- */

function getStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

function readScopedPersonaCache(key) {
  const ownerId = getLocalOwnerId()
  if (ownerId === null || isPendingLogout()) return null
  const cache = readJsonCache(key)
  if (cache?.ownerId !== ownerId || !cache.items) return null
  const { byId } = readDeletionLedger()
  const visible = id => (byId[id] || 0) <= (cache.itemsRev ?? cache.ledgerRev ?? 0)
  const items = Array.isArray(cache.items)
    ? cache.items.filter(item => visible(item.id))
    : Object.fromEntries(Object.entries(cache.items).filter(([id]) => visible(id)))
  return { ...cache, items }
}

function readApiPersonaCache() {
  const cache = readScopedPersonaCache(API_PERSONAS_CACHE_KEY)
  return Array.isArray(cache?.items) ? cache : { items: [], updatedAt: '' }
}

function revertPersonaCacheWrite(key, entry, previous) {
  try {
    const storage = getStorage()
    if (storage?.getItem(key) !== JSON.stringify(entry)) return
    if (previous !== undefined && writeJsonCache(key, previous)) return
    storage.removeItem(key)
  } catch {
    // 读取缓存时仍会用独立删除版本过滤旧数据。
  }
}

function trackPersonaCacheWrites(isCurrent, itemsRev) {
  const writes = []
  const recheck = () => {
    if (isCurrent()) return true
    for (const [key, entry, previous] of writes.splice(0).reverse()) {
      revertPersonaCacheWrite(key, entry, previous)
    }
    return false
  }
  const write = (key, entry, previous) => {
    if (!recheck()) return false
    const written = writeJsonCache(key, entry)
    if (written) writes.push([key, entry, previous])
    return recheck() && written
  }
  const writeApiCache = (key, items, source) => {
    const ownerId = getLocalOwnerId()
    const { ledgerRev, tombstones } = readJsonCache(key) || {}
    if (ownerId === null || isPendingLogout()) return false
    return write(key, { ownerId, items, source, ledgerRev, tombstones, itemsRev, updatedAt: new Date().toISOString() })
  }
  return {
    recheck,
    writePublished: (list, previous) => write(STORAGE_KEY, list, previous),
    writeApiPersonaCache: (items, source) => writeApiCache(API_PERSONAS_CACHE_KEY, items, source),
    writeApiPersonaDetailCache: (items, source) => writeApiCache(API_PERSONA_DETAIL_CACHE_KEY, items, source),
  }
}

function readApiPersonaDetailCache() {
  return readScopedPersonaCache(API_PERSONA_DETAIL_CACHE_KEY)?.items || Object.create(null)
}

/** 读取后端返回的公开卡片列表（用于合并最新计数与 likedByMe） */
export function getApiPersonaItems() {
  return readApiPersonaCache().items
}

/** 按 id 读取后端卡片的最新计数 */
export function getApiPersonaById(id) {
  if (!id) return null
  return readApiPersonaCache().items.find(item => item.id === id) || null
}

/** 将服务端卡片摘要或详情对象归一化为前端页面可直接渲染的完整角色结构 */
export function normalizeApiPersona(raw, fallback = null) {
  if (!raw || typeof raw !== 'object') return fallback
  const catchText = raw.catch || raw.catchphrase || fallback?.catch || '「别乱跑，过来。」'
  const identityText = raw.identity || fallback?.identity || '专属陪伴角色'
  const boundaryText =
    raw.relationship?.boundary ||
    raw.tabooShort ||
    fallback?.relationship?.boundary ||
    '严禁 AI 替你做动作或接话；踩红线时会触发角色真实收尾。'
  const personality = {
    surface: raw.personality?.surface || raw.surfaceShort || fallback?.personality?.surface || '表面克制从容，很会拿捏分寸',
    inner: raw.personality?.inner || raw.innerShort || fallback?.personality?.inner || '私下其实极其偏心，只在意你的回应',
    contrast: raw.personality?.contrast || fallback?.personality?.contrast || `${raw.typeLabel || raw.category || '专属'} · 嘴上克制但行动永远偏心`,
    habits: Array.isArray(raw.personality?.habits)
      ? raw.personality.habits
      : Array.isArray(fallback?.personality?.habits)
      ? fallback.personality.habits
      : [],
  }
  const relationship = {
    dynamic: raw.relationship?.dynamic || raw.relationLine || fallback?.relationship?.dynamic || `${raw.typeLabel || '专属'} · 双向拉扯`,
    clingyLevel: raw.relationship?.clingyLevel ?? raw.stats?.clingy ?? fallback?.relationship?.clingyLevel ?? 75,
    jealousy: raw.relationship?.jealousy ?? fallback?.relationship?.jealousy ?? 55,
    boundary: boundaryText,
  }
  const beats =
    Array.isArray(raw.beats) && raw.beats.length > 0
      ? raw.beats
      : Array.isArray(fallback?.beats) && fallback.beats.length > 0
      ? fallback.beats
      : [
          ['开场反应', identityText],
          ['人前反差', personality.surface],
          ['私下偏心', personality.inner],
        ]
  const positions =
    Array.isArray(raw.positions) && raw.positions.length > 0
      ? raw.positions
      : Array.isArray(fallback?.positions) && fallback.positions.length > 0
      ? fallback.positions
      : [
          { label: '强势管他', tone: '你定规矩、他乖乖照做', catch: catchText, opening: catchText, emergency: '别生气，都听你的。' },
          { label: '撒娇被管', tone: '黏人讨宠、一哄就好', catch: catchText, opening: catchText, emergency: '抱一下就好了。' },
        ]
  const rawExampleDialogues = Array.isArray(raw.exampleDialogues)
    ? raw.exampleDialogues
    : Array.isArray(fallback?.exampleDialogues)
    ? fallback.exampleDialogues
    : []
  const exampleDialogues = rawExampleDialogues
    .map(item => (item && typeof item === 'object'
      ? { user: String(item.user || '').trim(), ai: String(item.ai || '').trim() }
      : null))
    .filter(item => item && (item.user || item.ai))
  const rawStoryStarters = Array.isArray(raw.storyStarters)
    ? raw.storyStarters
    : Array.isArray(fallback?.storyStarters)
    ? fallback.storyStarters
    : []
  const storyStarters = rawStoryStarters
    .map(item => String(item || '').trim())
    .filter(Boolean)
  return {
    ...(fallback || {}),
    ...raw,
    stageTemplateId: raw.stageTemplateId ?? fallback?.stageTemplateId ?? '',
    lorebookIds: Array.isArray(raw.lorebookIds) ? raw.lorebookIds : (fallback?.lorebookIds || []),
    lorebooks: Array.isArray(raw.lorebooks) ? raw.lorebooks : (fallback?.lorebooks || []),
    attachedLorebooks: Array.isArray(raw.attachedLorebooks) ? raw.attachedLorebooks : (fallback?.attachedLorebooks || []),
    rulebookIds: Array.isArray(raw.rulebookIds) ? raw.rulebookIds : (fallback?.rulebookIds || []),
    rulebooks: Array.isArray(raw.rulebooks) ? raw.rulebooks : (fallback?.rulebooks || []),
    attachedRulebooks: Array.isArray(raw.attachedRulebooks) ? raw.attachedRulebooks : (fallback?.attachedRulebooks || []),
    generationHints: raw.generationHints ?? fallback?.generationHints ?? null,
    scriptBriefing: raw.scriptBriefing ?? fallback?.scriptBriefing ?? null,
    visibility: raw.visibility || fallback?.visibility || 'public',
    promptStats: raw.promptStats || fallback?.promptStats || null,
    featureBadges: Array.isArray(raw.featureBadges) ? raw.featureBadges : (fallback?.featureBadges || []),
    uses: Number(raw.uses ?? raw.usesCount ?? fallback?.uses ?? 0),
    likes: Number(raw.likes ?? raw.likesCount ?? fallback?.likes ?? 0),
    savesCount: Number(raw.savesCount ?? raw.saves ?? fallback?.savesCount ?? 0),
    likedByMe: Boolean(raw.likedByMe ?? fallback?.likedByMe),
    savedByMe: Boolean(raw.savedByMe ?? fallback?.savedByMe),
    isUserPublished: Boolean(raw.isUserPublished || raw.sourceType === 'user_custom'),
    catch: catchText,
    catchphrase: raw.catchphrase || catchText,
    desc: raw.desc || fallback?.desc || identityText,
    identity: identityText,
    appearance: raw.appearance || fallback?.appearance || identityText,
    relationLine: raw.relationLine || fallback?.relationLine || `${raw.typeLabel || raw.category || '共创'} · ${raw.playMode || '长期陪伴'}`,
    callYou: raw.callYou || raw.callShort || fallback?.callYou || '你',
    grad: raw.grad || fallback?.grad || 'linear-gradient(145deg,#6a5cff,#b06bff)',
    emoji: raw.emoji || fallback?.emoji || '✦',
    stats: raw.stats && typeof raw.stats === 'object' ? raw.stats : (fallback?.stats || { clingy: 75, tsundere: 45, sweet: 88 }),
    beats,
    personality,
    relationship,
    positions,
    rules: Array.isArray(raw.rules) ? raw.rules : (fallback?.rules || []),
    quotes: Array.isArray(raw.quotes) ? raw.quotes : (fallback?.quotes || []),
    exampleDialogues,
    storyStarters,
    memories: Array.isArray(raw.memories) ? raw.memories : (fallback?.memories || []),
    socialCircle: Array.isArray(raw.socialCircle) ? raw.socialCircle : (fallback?.socialCircle || []),
    tags: Array.isArray(raw.tags) ? raw.tags : (fallback?.tags || []),
    stickers: Array.isArray(raw.stickers) ? raw.stickers : (fallback?.stickers || []),
    achievements: Array.isArray(raw.achievements) ? raw.achievements : (fallback?.achievements || []),
    groupCast: Array.isArray(raw.groupCast) ? raw.groupCast : (fallback?.groupCast || []),
  }
}

/** 按 id 读取后端缓存的角色（详情缓存优先，其次列表卡片，均归一化补齐兜底结构） */
export function findApiPersonaById(id) {
  if (!id) return null
  const details = readApiPersonaDetailCache()
  const detail = Object.hasOwn(details, id) ? details[id] : null
  const card = readApiPersonaCache().items.find(item => item.id === id && !item.isReactionStub) || null
  if (detail) return normalizeApiPersona(detail, card)
  return card ? normalizeApiPersona(card) : null
}

// 同一会话共用角色列表同步请求（Home / RankList / App 会并发触发）
const MAX_PERSONA_PAGES = 500
let personasSyncPromise = null
let personasSyncKey = ''

/**
 * 并发拉取公开广场列表（官方 / 广场种子 / 已过审投稿）与「我创作的角色」，
 * 写回本地缓存并派发 PERSONAS_UPDATED_EVENT。
 * @returns {Promise<{items:Array, mine:Array}|null>}
 */
export async function syncPersonasFromApi() {
  const startKey = getSessionKey()
  if (!isBackendOnline() || isPendingLogout() || getLocalOwnerId() === null) return null
  const startLedger = readDeletionLedger()
  const startGlobalRev = startLedger.rev
  const startRevs = new Map()
  const revisionsCurrent = rows => rows.every(item =>
    personaRevision(item.id) === (startRevs.get(item.id) ?? 0))
  const isCurrent = () => {
    if (getSessionKey() !== startKey) return false
    const ledger = readDeletionLedger()
    return ledger.rev === startGlobalRev &&
      Object.entries(ledger.byId).every(([id, revision]) => revision === startLedger.byId[id]) &&
      Object.keys(ledger.byId).length === Object.keys(startLedger.byId).length
  }
  const syncKey = `${startKey}:${startGlobalRev}`
  if (personasSyncPromise && personasSyncKey === syncKey) return personasSyncPromise

  personasSyncKey = syncKey
  personasSyncPromise = (async () => {
    try {
      const query = { tab: 'all', sort: 'id', limit: 100 }
      const [listRes, mineRes] = await Promise.all([
        apiRequest('/api/personas', { query }),
        apiRequest('/api/mine/personas'),
      ])
      if (getSessionKey() !== startKey) return null

      const expectedTotal = listRes?.total
      const catalogVersion = listRes?.catalogVersion
      if (!Number.isSafeInteger(expectedTotal) || expectedTotal < 0 || !catalogVersion) return null
      const itemsById = new Map()
      let pageItems = Array.isArray(listRes?.items) ? listRes.items : []
      for (const item of pageItems) itemsById.set(item.id, item)
      for (let page = 1; page < MAX_PERSONA_PAGES && pageItems.length && itemsById.size < expectedTotal; page += 1) {
        const afterId = pageItems[pageItems.length - 1].id
        const pageRes = await apiRequest('/api/personas', { query: { ...query, afterId } })
        if (getSessionKey() !== startKey || pageRes?.catalogVersion !== catalogVersion || pageRes?.total !== expectedTotal) return null
        pageItems = Array.isArray(pageRes?.items) ? pageRes.items : []
        const previousSize = itemsById.size
        for (const item of pageItems) {
          if (!itemsById.has(item.id)) itemsById.set(item.id, item)
        }
        if (itemsById.size === previousSize) return null
      }
      const items = [...itemsById.values()]
      const mine = Array.isArray(mineRes?.items) ? mineRes.items : []
      for (const item of [...items, ...mine, ...readPersonaList(STORAGE_KEY)]) {
        if (!startRevs.has(item.id)) startRevs.set(item.id, startLedger.byId[item.id] || 0)
      }

      return await withDeletionLedgerLock(() => {
        // 1) 公开卡片（含最新 usesCount / likesCount / likedByMe）缓存
        if (!isCurrent() || !revisionsCurrent([...items, ...mine, ...readPersonaList(STORAGE_KEY)])) return null
        if (items.length !== expectedTotal) {
          console.warn(`[guanwo] 角色列表分页未拉齐（${items.length}/${expectedTotal}）`)
          return null
        }
        const writes = trackPersonaCacheWrites(() => isCurrent() && revisionsCurrent([...items, ...mine, ...readPersonaList(STORAGE_KEY)]), startGlobalRev)
        if (!writes.writeApiPersonaCache(items)) return null

        // 2) 重建当前账号的服务端创作列表。本地草稿保存在独立键中。
        const migrated = migrateLegacyLocalDrafts()
        const stored = readPersonaList(STORAGE_KEY)
        const ownerId = getLocalOwnerId()
        const local = stored.filter(item => !isLegacyDraft(item) && item.ownerId === ownerId)
        const localById = new Map(local.map(p => [p.id, p]))
        const merged = []

        mine.forEach(item => {
          const existing = localById.get(item.id)
          if (existing) {
            merged.push(normalizeApiPersona({
              ...existing,
              visibility: item.visibility || existing.visibility || 'public',
              tags: Array.isArray(item.tags) && item.tags.length ? item.tags : (existing.tags || []),
              promptStats: item.promptStats || existing.promptStats || null,
              featureBadges: Array.isArray(item.featureBadges) ? item.featureBadges : (existing.featureBadges || []),
              auditStatus: item.auditStatus || existing.auditStatus || 'approved',
              auditReason: item.auditReason || existing.auditReason || '',
              shortCode: item.shortCode || existing.shortCode || '',
              uses: item.usesCount ?? existing.uses,
              likes: item.likesCount ?? existing.likes,
              savesCount: item.savesCount ?? existing.savesCount ?? 0,
              likedByMe: item.likedByMe !== undefined ? Boolean(item.likedByMe) : Boolean(existing.likedByMe),
              savedByMe: item.savedByMe !== undefined ? Boolean(item.savedByMe) : Boolean(existing.savedByMe),
              exampleDialogues: Array.isArray(item.exampleDialogues) && item.exampleDialogues.length > 0 ? item.exampleDialogues : existing.exampleDialogues,
              storyStarters: Array.isArray(item.storyStarters) && item.storyStarters.length > 0 ? item.storyStarters : existing.storyStarters,
              coverImage: item.coverImage || existing.coverImage || '',
              isCustomCover: typeof item.isCustomCover === 'boolean' ? item.isCustomCover : existing.isCustomCover,
              grad: item.grad || existing.grad || '',
              isUserPublished: true,
            }))
          } else {
            merged.push(normalizeApiPersona({
              ...item,
              isUserPublished: true,
              authorName: item.authorName || '我（工坊共创）',
              auditStatus: item.auditStatus || 'pending_review',
            }))
          }
        })

        if (!writes.recheck()) return null
        const revisions = readDeletionLedger().byId
        const owned = merged.map(item => ({ ...item, ownerId, cachedPersonaRevision: revisions[item.id] || 0 }))
        const written = writes.writePublished(migrated ? owned : [...owned, ...stored.filter(isLegacyDraft)], stored)
        if (!writes.recheck()) return null
        if (written) notifyPersonasUpdated()
        return { items, mine }
      })
    } catch {
      return null
    } finally {
      if (personasSyncKey === syncKey) personasSyncPromise = null
    }
  })()

  return personasSyncPromise
}

/**
 * 拉取单个角色详情并缓存（供详情页在服务端异步加载共创 / 广场角色）。
 * @param {string} id
 * @returns {Promise<object|null>} 角色详情
 */
export async function fetchPersonaDetailFromApi(id, isLive = () => true) {
  const startKey = getSessionKey()
  if (!isLive() || !id || !isBackendOnline() || isPendingLogout() || getLocalOwnerId() === null) return null
  if (getPublishedPersonas().some(item => item.id === id && isLegacyDraft(item))) return null
  const startLedger = readDeletionLedger()
  const startIdRev = startLedger.byId[id] || 0
  const isCurrent = () => getSessionKey() === startKey && isLive() &&
    isPersonaRevisionCurrent(id, startIdRev, startLedger.rev)
  try {
    const res = await apiRequest(`/api/personas/${encodeURIComponent(id)}`)
    return await withDeletionLedgerLock(() => {
      if (!isCurrent()) return null
      const persona = res?.persona || null
      if (persona?.id !== id) return null

      const writes = trackPersonaCacheWrites(isCurrent, startLedger.rev)
      const cache = readApiPersonaCache()
      const existing = cache.items.find(item => item.id === persona.id) || null
      const normalized = normalizeApiPersona(persona, existing?.isReactionStub ? null : existing)

      // 1) 详情缓存
      const detailMap = readApiPersonaDetailCache()
      detailMap[persona.id] = { ...normalized, cachedAt: new Date().toISOString() }
      if (!writes.writeApiPersonaDetailCache(detailMap, 'detail')) return null

      // 2) 列表缓存中合并计数与点赞/收藏态
      const items = cache.items.filter(item => item.id !== persona.id)
      items.push({
        ...normalized,
        likesCount: persona.likesCount ?? normalized.likes ?? 0,
        savesCount: persona.savesCount ?? normalized.savesCount ?? 0,
        usesCount: persona.usesCount ?? normalized.uses ?? 0,
        likedByMe: persona.likedByMe !== undefined ? Boolean(persona.likedByMe) : Boolean(existing?.likedByMe),
        savedByMe: persona.savedByMe !== undefined ? Boolean(persona.savedByMe) : Boolean(existing?.savedByMe),
      })
      writes.writeApiPersonaCache(items, 'detail')
      if (!writes.recheck()) return null
      notifyPersonasUpdated({ id, source: 'detail' })
      return normalized
    })
  } catch (err) {
    if (err?.status === 404 && isLive()) await clearMissingPersona(id, startKey, startIdRev)
    return null
  }
}

function clearMissingPersona(id, startKey, startIdRev) {
  return withDeletionLedgerLock(() => {
    if (getSessionKey() !== startKey || personaRevision(id) !== startIdRev) return
    const ownerId = getLocalOwnerId()
    const records = readPersonaList(STORAGE_KEY)
    const visible = records.filter(item => item.id !== id || isLegacyDraft(item) || item.ownerId !== ownerId)
    clearPersonaApiCaches(id)
    if (visible.length !== records.length) writePersonaList(STORAGE_KEY, visible)
    notifyPersonasUpdated({ id, source: 'delete' })
  })
}

/** 读取服务端角色详情缓存（详情页首次渲染先用缓存，避免闪退） */
export function getApiPersonaDetail(id) {
  if (!id) return null
  const details = readApiPersonaDetailCache()
  const detail = Object.hasOwn(details, id) ? details[id] : null
  return detail ? normalizeApiPersona(detail) : null
}

/**
 * 上传封面：优先走 POST /api/uploads/cover（返回 /uploads/... 站内路径），
 * 离线时回退为 DataURL 交给前端本地保存。
 * @param {File} file
 * @returns {Promise<string>} 封面地址
 */
export async function uploadCoverViaApi(file) {
  const startKey = getSessionKey()
  const dataUrl = await compressImageFileToDataUrl(file, 760, 0.84)
  if (getSessionKey() !== startKey) throw new Error('会话已切换，请重新选择封面。')
  if (!isBackendOnline() || isPendingLogout()) return dataUrl
  try {
    const res = await apiRequest('/api/uploads/cover', {
      method: 'POST',
      body: { dataUrl },
      timeout: 8000,
    })
    if (res?.url) return res.url
    return dataUrl
  } catch (err) {
    if (isOfflineError(err)) return dataUrl
    throw err
  }
}

/**
 * 发布 / 更新工坊人设。
 * @param {object} persona workshopPreviewToCharacter 产出的人设对象
 * @param {{ isEdit?: boolean }} options isEdit=true 时走 PUT 更新
 * @returns {Promise<{ persona:object, shortCode:string, auditStatus:string, offline:boolean }>}
 * @throws {Error} 服务端业务错误（422 机审不通过 / 400 / 429）时抛出带可读原因的错误
 */
export async function publishPersonaViaApi(persona, { isEdit = false, turnstileToken = '' } = {}) {
  const startSnapshot = captureSessionSnapshot()
  const assertCurrentSession = () => {
    if (startSnapshot.pendingLogout || !isSessionSnapshotActive(startSnapshot)) {
      throw new Error('会话已切换，请重新发布。')
    }
  }
  const assertCurrentEdit = () => {
    assertCurrentSession()
    if (isEdit && personaRevision(persona.id) !== startIdRev) {
      throw new Error('角色状态已变化，请刷新后重试。')
    }
  }
  const startIdRev = isEdit ? personaRevision(persona.id) : 0
  assertCurrentSession()
  // 服务端只接受站内封面路径（/holo-pack/ 或 /uploads/）；离线期保存的 DataURL 需先转存
  let coverImage = persona.coverImage || ''
  if (coverImage.startsWith('data:')) {
    try {
      const res = await apiRequest('/api/uploads/cover', {
        sessionSnapshot: startSnapshot,
        method: 'POST',
        body: { dataUrl: coverImage },
        timeout: 8000,
      })
      if (res?.url) coverImage = res.url
    } catch {
      // 转存失败时保留原值，交由服务端校验给出可读错误
    }
  }

  const payload = {
    stageTemplateId: persona.stageTemplateId || undefined,
    lorebookIds: Array.isArray(persona.lorebookIds) ? persona.lorebookIds : [],
    rulebookIds: Array.isArray(persona.rulebookIds) ? persona.rulebookIds : [],
    generationHints: persona.generationHints ?? null,
    scriptBriefing: persona.scriptBriefing ?? null,
    tags: Array.isArray(persona.tags) ? persona.tags : [],
    visibility: persona.visibility || 'public',
    turnstileToken,
    name: persona.name,
    age: Number(persona.age) || 25,
    category: persona.category,
    playMode: persona.playMode,
    typeLabel: persona.typeLabel || '',
    identity: persona.identity || '',
    catch: persona.catch || '',
    coverImage,
    isCustomCover: Boolean(persona.isCustomCover),
    grad: persona.grad || '',
    authorName: persona.authorName || '',
    bondSchema: persona.bondSchema || [],
    bondReactions: persona.bondReactions || {},
    positions: persona.positions || [],
    personality: persona.personality || {},
    relationship: persona.relationship || {},
    rules: persona.rules || [],
    quotes: persona.quotes || [],
    exampleDialogues: Array.isArray(persona.exampleDialogues) ? persona.exampleDialogues : [],
    storyStarters: Array.isArray(persona.storyStarters) ? persona.storyStarters : [],
    groupCast: persona.groupCast || [],
    stickers: persona.stickers || [],
    achievements: persona.achievements || [],
    dailyHabits: persona.dailyHabits || {},
    emotions: persona.emotions || {},
    memories: persona.memories || [],
    socialCircle: persona.socialCircle || [],
    stats: persona.stats || {},
    scenarioGoal: persona.scenarioGoal || undefined,
    customCompiledPrompt: persona.customCompiledPrompt || '',
    compiledPrompt: persona.compiledPrompt || '',
    emoji: persona.emoji || '✦',
    desc: persona.desc || '',
    relationLine: persona.relationLine || '',
    callYou: persona.callYou || '',
    callShort: persona.callShort || '',
    surfaceShort: persona.surfaceShort || '',
    innerShort: persona.innerShort || '',
    tabooShort: persona.tabooShort || '',
    relationshipStage: persona.relationshipStage || '',
    relationshipStageNote: persona.relationshipStageNote || '',
    scale: persona.scale || '',
  }

  try {
    assertCurrentSession()
    const res = isEdit
      ? await apiRequest(`/api/personas/${encodeURIComponent(persona.id)}`, { sessionSnapshot: startSnapshot, method: 'PUT', body: payload })
      : await apiRequest('/api/personas', { sessionSnapshot: startSnapshot, method: 'POST', body: payload })
    assertCurrentSession()

    const serverPersona = res?.persona || null
    const shortCode = res?.shortCode || serverPersona?.shortCode || ''
    const auditStatus = res?.auditStatus || serverPersona?.auditStatus || 'pending_review'

    // 本地缓存同步：保留完整的本地人设字段，并附加服务端分配的 id / 短码 / 审核态
    const nextLocalId = serverPersona?.id || persona.id
    const merged = normalizeApiPersona({
      ...persona,
      ...(serverPersona || {}),
      id: nextLocalId,
      isUserPublished: true,
      coverImage: serverPersona?.coverImage || coverImage || persona.coverImage || '',
      shortCode,
      auditStatus,
      auditReason: serverPersona?.auditReason || '',
      publishedAt: serverPersona?.publishedAt || persona.publishedAt || new Date().toISOString(),
    })
    return await withDeletionLedgerLock(() => {
      assertCurrentEdit()
      // 重新发布同一个 id 时推进边界，旧请求不能覆盖新版本。
      if (personaRevision(nextLocalId)) advancePersonaRevision(nextLocalId)

      migrateLegacyLocalDrafts()
      const ownerId = getLocalOwnerId()
      const filtered = readPersonaList(STORAGE_KEY).filter(item =>
        isLegacyDraft(item) || item.ownerId !== ownerId || (item.id !== persona.id && item.id !== nextLocalId))
      const cachedPersonaRevision = personaRevision(nextLocalId)
      assertCurrentSession()
      if (ownerId !== null && writePersonaList(STORAGE_KEY, [{ ...merged, ownerId, cachedPersonaRevision }, ...filtered])) {
        removeLocalDrafts([persona.id, nextLocalId])
        notifyPersonasUpdated()
      }
      return { persona: merged, shortCode, auditStatus, offline: false }
    })
  } catch (err) {
    assertCurrentSession()
    if (isOfflineError(err)) {
      return await withDeletionLedgerLock(() => {
        assertCurrentEdit()
        const draft = savePublishedPersona({ ...persona, auditStatus: 'local_only' }, assertCurrentEdit)
        if (!draft) throw new Error('无法写入本地草稿，请检查浏览器存储空间。')
        return { persona: draft, shortCode: '', auditStatus: 'local_only', offline: true }
      })
    }
    throw err
  }
}

/**
 * 删除工坊人设（服务端为主；离线时静默回退本地删除）。
 * @param {string} id
 */
export async function deletePersonaViaApi(id) {
  const startKey = getSessionKey()
  if (!id) return false
  const startIdRev = personaRevision(id)
  if (getPublishedPersonas().some(item => item.id === id && item.auditStatus === 'local_only')
    && !readPersonaList(STORAGE_KEY).some(item => item.id === id)
    && id.startsWith('u-')) {
    if (!await deletePublishedPersona(id)) throw new Error('无法保存角色删除状态，请检查浏览器存储。')
    return false
  }
  try {
    await apiRequest(`/api/personas/${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (getSessionKey() !== startKey) return false
    return await deletePublishedPersona(id)
  } catch (err) {
    if (getSessionKey() !== startKey) return false
    if (err?.status === 404) {
      await clearMissingPersona(id, startKey, startIdRev)
      throw err
    }
    if (isOfflineError(err)) {
      if (!await deletePublishedPersona(id)) throw new Error('无法保存角色删除状态，请检查浏览器存储。')
      return false
    }
    throw err
  }
}

/**
 * 点赞 / 收藏 / 领用（POST /api/personas/:id/react），并回写本地缓存计数。
 * @param {string} id
 * @param {'like'|'save'|'use'} action
 * @param {boolean} active
 * @param {object} baseline 首次离线互动时的卡片基线
 */
export async function reactPersonaViaApi(id, action, active = true, baseline = {}) {
  const startKey = getSessionKey()
  if (!id || isPendingLogout() || getLocalOwnerId() === null) return null
  const startLedger = readDeletionLedger()
  const startIdRev = startLedger.byId[id] || 0
  const isCurrent = () => getSessionKey() === startKey &&
    isPersonaRevisionCurrent(id, startIdRev, startLedger.rev)
  let res
  try {
    res = await apiRequest(`/api/personas/${encodeURIComponent(id)}/react`, {
      method: 'POST',
      body: { action, active: Boolean(active) },
    })
    if (getSessionKey() !== startKey) return null
  } catch (err) {
    if (getSessionKey() !== startKey) return null
    if (err?.status === 404) await clearMissingPersona(id, startKey, startIdRev)
    if (!isOfflineError(err) || !['like', 'save'].includes(action)) return null
    if (startIdRev && !findCharacterById(id)) return null
    const previous = { ...baseline, ...(getApiPersonaById(id) || {}) }
    const flag = action === 'like' ? 'likedByMe' : 'savedByMe'
    const count = action === 'like' ? 'likesCount' : 'savesCount'
    const total = previous[count] ?? (action === 'like' ? previous.likes : previous.saves) ?? 0
    const delta = Number(Boolean(active)) - Number(Boolean(previous[flag]))
    res = { [flag]: Boolean(active), [count]: Math.max(0, Number(total) + delta) }
  }

  return withDeletionLedgerLock(() => {
    if (!isCurrent() || getLocalOwnerId() === null) return null
    const writes = trackPersonaCacheWrites(isCurrent, startLedger.rev)
    const items = readApiPersonaCache().items
    let existing = items.find(item => item.id === id)
    if (!existing && action !== 'use') {
      existing = { id, isReactionStub: true }
      items.push(existing)
    }
    if (existing) {
      for (const key of REACTION_FIELDS) {
        if (res?.[key] != null) existing[key] = res[key]
      }
      if (!existing.isReactionStub && res?.usesCount != null) existing.usesCount = res.usesCount
    }
    if (!writes.writeApiPersonaCache(items)) return null
    const details = readApiPersonaDetailCache()
    if (Object.hasOwn(details, id)) {
      const detail = details[id]
      for (const key of REACTION_FIELDS) {
        if (res?.[key] != null) detail[key] = res[key]
      }
      if (res?.likesCount != null) detail.likes = res.likesCount
      if (res?.usesCount != null) detail.uses = res.usesCount
      writes.writeApiPersonaDetailCache(details)
      if (!writes.recheck()) return null
    }

    // 同步本地已发布列表的计数
    const local = getPublishedPersonas().find(item => item.id === id)
    if (!writes.recheck()) return null
    if (local) {
      savePublishedPersona({
        ...local,
        likes: res?.likesCount ?? local.likes,
        uses: res?.usesCount ?? local.uses,
        likedByMe: res?.likedByMe ?? local.likedByMe,
        savedByMe: res?.savedByMe ?? local.savedByMe,
      }, isCurrent)
      return writes.recheck() ? res : null
    }
    try {
      window.dispatchEvent(new CustomEvent(PERSONAS_UPDATED_EVENT))
    } catch {
      // ignore
    }
    return res
  })
}

/**
 * 严格按 id 精确查询（合并共创角色、内置角色与服务端缓存角色），未命中返回 null，绝不静默回退到 CHARACTERS[0]。
 */
export function findCharacterById(id) {
  if (!id) return null
  const published = getPublishedPersonas()
  return (
    published.find(x => x.id === id) ||
    CHARACTERS.find(x => x.id === id) ||
    findApiPersonaById(id) ||
    null
  )
}

export function workshopPreviewToCharacter(cfg, preview, existingId = null) {
  const id = existingId || `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const grad = GRADS[id.length % GRADS.length]
  const isGroup = cfg.type === '群像'
  const category =
    cfg.scale === '纯爱清水'
      ? '深夜陪聊'
      : cfg.type === '宿敌' || cfg.type === '破镜'
      ? '强强拉扯'
      : cfg.type === '年上' || cfg.type === '暗执'
      ? '你管他'
      : cfg.type === '搞笑' || cfg.type === '同龄'
      ? '嘴硬心软'
      : '他黏你'

  const stageShort =
    preview.effectiveStage.includes('同居')
      ? '同居'
      : preview.effectiveStage.includes('热恋')
      ? '已确认'
      : '暧昧'

  const groupCast = isGroup
    ? (preview.groupCast || cfg.cast || []).map((m, idx) => ({
        id: m.id || `m-${idx + 1}`,
        age: normalizeCastAge(m.age),
        name: m.name || `角色${idx + 1}`,
        callYou: m.callYou || preview.effectiveCall,
        relation: m.relation || '群像同框羁绊',
        tag: m.tag || '同框角色',
      }))
    : []

  const callSummary = isGroup
    ? groupCast.map(m => `${m.name}喊你「${m.callYou}」`).slice(0, 3).join(' / ')
    : preview.effectiveCall

  const openingJoined = (preview.opening || []).join('\n\n')
  const replyJoined = (preview.replySample || []).join('\n\n')

  const getSec = (secId) =>
    preview.archiveSections?.find(s => s.id === secId)?.content || ''

  const hasCover = Boolean(cfg.coverImage && cfg.coverImage.trim())
  const isUploadedPhoto = Boolean(
    hasCover &&
      (cfg.coverImage.startsWith('data:') ||
        cfg.coverImage.startsWith('blob:') ||
        cfg.coverImage.startsWith('/uploads/'))
  )

  return {
    id,
    visibility: cfg.visibility || 'public',
    isUserPublished: true,
    publishedAt: new Date().toISOString(),
    authorName: (cfg.authorName || '').trim() || '我（工坊共创）',
    coverImage: hasCover ? cfg.coverImage : '',
    isCustomCover: isUploadedPhoto,
    name: preview.effectiveName,
    age: isGroup ? '群像' : 25,
    category,
    typeLabel: preview.effectiveTypeLabel,
    emoji: isGroup ? '👥' : '✦',
    grad,
    identity: isGroup
      ? `${preview.worldviewObj.label} · ${groupCast.length}人同框剧本`
      : `${preview.worldviewObj.label} · ${preview.effectiveFlavor.label}`,
    callYou: callSummary,
    callShort: isGroup ? `${groupCast.length}人各自称呼` : preview.effectiveCall,
    surfaceShort: preview.effectiveTones[0] || preview.effectiveTypeLabel,
    innerShort: preview.effectiveStage,
    tabooShort: (preview.effectiveExtra || '不越界 / 防代打').slice(0, 14),
    stats: {
      clingy: Number(cfg.clingy) || 75,
      tsundere: cfg.type === '宿敌' || cfg.type === '破镜' || cfg.type === '搞笑' ? 85 : 42,
      sweet: cfg.type === '纯爱' ? 96 : 88,
    },
    relationLine: `${preview.effectiveTypeLabel} · ${preview.effectiveRel}`,
    catch: `“${preview.effectiveQuote.replace(/[“”]/g, '')}”`,
    micro: [
      `“${preview.effectiveQuote.replace(/[“”]/g, '')}”`,
      preview.effectiveSubScene,
    ],
    uses: 1,
    likes: 1,
    tags: Array.isArray(cfg.tags) && cfg.tags.length > 0
      ? [...new Set(cfg.tags.map(tag => String(tag || '').trim()).filter(Boolean))].slice(0, 10)
      : [preview.worldviewObj.label, preview.effectiveStage, isGroup ? `${groupCast.length}人群像` : preview.effectiveFlavor.label],
    playMode: preview.playMode,
    mcpSlug: id,
    relationshipStage: stageShort,
    relationshipStageNote: `${preview.effectiveStage} · ${preview.effectiveRel}`,
    scale: preview.effectiveScale === '纯爱清水' ? '纯爱' : preview.effectiveScale,
    desc: preview.effectiveRel,
    howMet: getSec('howMet') || preview.effectiveRel,
    appearance: getSec('appearance') || preview.worldviewObj.props,
    personality: {
      surface: preview.effectiveTones.join(' · ') || preview.effectiveTypeLabel,
      inner: preview.effectiveRel,
      contrast: getSec('background') || preview.effectiveRel,
      habits: preview.worldviewObj.props.split('、').slice(0, 3),
    },
    dailyHabits: {
      schedule: `常驻舞台：${preview.worldviewObj.label} · ${preview.effectiveSubScene}`,
      workspace: `核心道具：${preview.worldviewObj.props}`,
      waitingForYou: `陪伴浓度 ${cfg.clingy}% · ${cfg.burst ? '短句连发节奏' : '沉稳长段对话'}`,
    },
    emotions: {
      happy: `语气带出「${preview.effectiveTones[0] || preview.effectiveTypeLabel}」特有的松弛偏心`,
      angry: '按设定底线收住情绪，不乱吼也不冷暴力',
      aggrieved: `只有在你冷落时才会显露「${preview.effectiveStage}」阶段的在意`,
      jealous: `围绕「${preview.effectiveCall}」的专属称呼试探拉扯`,
    },
    memories: [
      `记得你们初识舞台「${preview.effectiveSubScene}」的细节与约定`,
      `记得你的底线标注：${preview.effectiveExtra}`,
    ],
    socialCircle: isGroup
      ? groupCast.map(m => ({
          name: `${m.name}（喊你「${m.callYou}」）`,
          relation: m.relation,
          note: m.tag,
        }))
      : [
          {
            name: preview.worldviewObj.label,
            relation: '剧情舞台',
            note: preview.effectiveSubScene,
          },
        ],
    groupCast,
    stageTemplateId: cfg.stageTemplateId || '',
    lorebookIds: Array.isArray(cfg.lorebookIds) ? cfg.lorebookIds : [],
    lorebooks: Array.isArray(cfg.lorebooks) ? cfg.lorebooks : [],
    attachedLorebooks: Array.isArray(cfg.attachedLorebooks) ? cfg.attachedLorebooks : [],
    rulebookIds: Array.isArray(cfg.rulebookIds) ? cfg.rulebookIds : [],
    rulebooks: Array.isArray(cfg.rulebooks) ? cfg.rulebooks : [],
    attachedRulebooks: Array.isArray(cfg.attachedRulebooks) ? cfg.attachedRulebooks : [],
    generationHints: cfg.generationHints ?? preview.generationHints ?? null,
    scriptBriefing: preview.scriptBriefing,
    // compiledPrompt 是发布与 MCP 读取的正式字段；保留旧字段仅兼容旧本地草稿。
    compiledPrompt: preview.compiledPrompt,
    customCompiledPrompt: preview.compiledPrompt,
    callChangeRule: isGroup
      ? groupCast.map(m => `${m.name}固定称呼你「${m.callYou}」（${m.relation}）`).join('；')
      : `日常称呼你「${preview.effectiveCall}」，情绪变化时按阶段自然过渡`,
    antiPuppetRule: '严禁替用户说话、做动作或描写用户心理，把每轮回应权留给用户。',
    antiOocRule: `${preview.effectiveScale}边界：${preview.effectiveExtra}`,
    relationship: {
      dynamic: preview.effectiveRel,
      clingyLevel: Number(cfg.clingy) || 75,
      jealousy: '克制吃醋不越界',
      boundary: preview.effectiveExtra,
    },
    beats: [
      ['舞台开场', preview.effectiveSubScene],
      ['关系阶段', `${preview.effectiveStage} · ${preview.effectiveScale}`],
      ['核心拉扯', preview.effectiveQuote],
    ],
    quotes: [
      { scene: preview.effectiveSubScene, line: preview.effectiveQuote.replace(/[“”]/g, '') },
      { scene: '阶段试探回应', line: replyJoined || preview.effectiveQuote.replace(/[“”]/g, '') },
      ...(isGroup
        ? groupCast.slice(0, 2).map(m => ({
            scene: `${m.name}（${m.relation}）`,
            line: `${m.callYou}，先把这事交给我处理。`,
          }))
        : []),
    ],
    rules: preview.rules || [],
    exampleDialogues: Array.isArray(cfg.exampleDialogues)
      ? cfg.exampleDialogues
          .map(d => (d && typeof d === 'object' ? { user: String(d.user || '').trim(), ai: String(d.ai || '').trim() } : null))
          .filter(d => d && (d.user || d.ai))
      : [],
    storyStarters: Array.isArray(cfg.storyStarters)
      ? cfg.storyStarters.map(s => String(s || '').trim()).filter(Boolean)
      : [],
    bondSchema: (
      Array.isArray(cfg.bondMetrics) && cfg.bondMetrics.length > 0
        ? cfg.bondMetrics
        : suggestBondMetricsForConfig({
            type: cfg.type,
            scale: preview.effectiveScale,
            relationshipStage: preview.effectiveStage,
          })
    ).map(normalizeBondMetricItem),
    bondReactions: cfg.bondReactions || {},
    bondReactionSummary: Object.entries(cfg.bondReactions || {}).filter(([, r]) => r?.moodTag || Object.keys(r?.deltas || {}).length).map(([k, r]) => `${k} → ${r.moodTag || r.valence || '已配置'}`).join('；'),
    deepProfile: getSec('background') || preview.effectiveRel,
    scenarioGoal:
      preview.playMode === '短期剧本'
        ? {
            hook: preview.effectiveHook,
            target: preview.effectiveGoal,
            endings: [
              `HE · ${preview.effectiveFlavor.label}破防`,
              '隐藏 · 反客为主的偏爱',
              'BE · 错过当下台阶',
            ],
          }
        : undefined,
    stickers: (preview.stickerMoods || []).map((s, idx) => ({
      id: `st-${idx + 1}`,
      mood: s.mood,
      label: s.label,
      caption: `${preview.effectiveCall}，看这里`,
    })),
    achievements: (preview.mcpAchievementsPreview || []).map((a, idx) => ({
      id: `ach-${id}-${idx + 1}`,
      title: a.title,
      rarity: a.rarity,
      unlocked: false,
      condition: a.condition,
    })),
    positions: [
      {
        label: isGroup ? '群像主视角开本' : '默认开本入戏',
        tone: `${preview.effectiveStage} · ${preview.effectiveScale}`,
        catch: preview.effectiveQuote,
        opening: openingJoined || preview.effectiveQuote,
        emergency: replyJoined || preview.effectiveQuote,
      },
      {
        label: '主动拉扯试探',
        tone: `${preview.effectiveFlavor.label} · ${preview.effectiveTones.join(' + ') || preview.effectiveTypeLabel}`,
        catch: preview.effectiveQuote,
        opening: replyJoined || openingJoined || preview.effectiveQuote,
        emergency: preview.effectiveQuote,
      },
    ],
  }
}
