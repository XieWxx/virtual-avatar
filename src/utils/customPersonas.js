import { CHARACTERS } from '../data'
import { normalizeBondMetricItem, suggestBondMetricsForConfig } from './userBonds'
import { apiRequest, isBackendOnline, isOfflineError } from './apiClient'

const STORAGE_KEY = 'guanwo_published_personas_v1'
export const API_PERSONAS_CACHE_KEY = 'guanwo_api_personas_cache_v1'
export const API_PERSONA_DETAIL_CACHE_KEY = 'guanwo_api_persona_detail_v1'
export const PERSONAS_UPDATED_EVENT = 'guanwo-personas-updated'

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

export function getPublishedPersonas() {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage?.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writePublishedPersonas(list) {
  if (typeof window === 'undefined') return false
  try {
    window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(list))
  } catch {
    return false
  }
  try {
    window.dispatchEvent(new CustomEvent(PERSONAS_UPDATED_EVENT))
  } catch {
    // ignore
  }
  return true
}

export function savePublishedPersona(persona) {
  const list = getPublishedPersonas()
  const idx = list.findIndex(item => item.id === persona.id)
  const next = idx >= 0
    ? list.map(item => (item.id === persona.id ? persona : item))
    : [persona, ...list]
  writePublishedPersonas(next)
  return persona
}

export function deletePublishedPersona(id) {
  const list = getPublishedPersonas().filter(item => item.id !== id)
  writePublishedPersonas(list)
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

function readApiPersonaCache() {
  const storage = getStorage()
  if (!storage) return { items: [], updatedAt: '' }
  try {
    const raw = storage.getItem(API_PERSONAS_CACHE_KEY)
    if (!raw) return { items: [], updatedAt: '' }
    const parsed = JSON.parse(raw)
    return {
      items: Array.isArray(parsed?.items) ? parsed.items : [],
      updatedAt: parsed?.updatedAt || '',
    }
  } catch {
    return { items: [], updatedAt: '' }
  }
}

function writeApiPersonaCache(items) {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.setItem(
      API_PERSONAS_CACHE_KEY,
      JSON.stringify({ items: Array.isArray(items) ? items : [], updatedAt: new Date().toISOString() })
    )
  } catch {
    // ignore
  }
}

function readApiPersonaDetailCache() {
  const storage = getStorage()
  if (!storage) return {}
  try {
    const raw = storage.getItem(API_PERSONA_DETAIL_CACHE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function writeApiPersonaDetailCache(map) {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.setItem(API_PERSONA_DETAIL_CACHE_KEY, JSON.stringify(map || {}))
  } catch {
    // ignore
  }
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
  return {
    ...(fallback || {}),
    ...raw,
    uses: Number(raw.uses ?? raw.usesCount ?? fallback?.uses ?? 0),
    likes: Number(raw.likes ?? raw.likesCount ?? fallback?.likes ?? 0),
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
  const detail = readApiPersonaDetailCache()[id]
  const card = readApiPersonaCache().items.find(item => item.id === id) || null
  if (detail) return normalizeApiPersona(detail, card)
  return card ? normalizeApiPersona(card) : null
}

// 同一时刻只允许一个角色列表同步请求在飞（Home / RankList / App 会并发触发）
let personasSyncPromise = null

/**
 * 并发拉取公开广场列表（官方 / 广场种子 / 已过审投稿）与「我创作的角色」，
 * 写回本地缓存并派发 PERSONAS_UPDATED_EVENT。
 * @returns {Promise<{items:Array, mine:Array}|null>}
 */
export async function syncPersonasFromApi() {
  if (!isBackendOnline()) return null
  if (personasSyncPromise) return personasSyncPromise

  personasSyncPromise = (async () => {
    try {
      const [listRes, mineRes] = await Promise.all([
        apiRequest('/api/personas', { query: { tab: 'all', limit: 100 } }),
        apiRequest('/api/mine/personas'),
      ])

      const items = Array.isArray(listRes?.items) ? listRes.items : []
      const mine = Array.isArray(mineRes?.items) ? mineRes.items : []

      // 1) 公开卡片（含最新 usesCount / likesCount / likedByMe）缓存
      writeApiPersonaCache(items)

      // 2) 我创作的角色（user_custom）：以当前账号服务端返回为主重建列表，保留未同步的 local_only 草稿
      const local = getPublishedPersonas()
      const localById = new Map(local.map(p => [p.id, p]))
      const merged = []
      const seen = new Set()

      mine.forEach(item => {
        seen.add(item.id)
        const existing = localById.get(item.id)
        if (existing) {
          merged.push(normalizeApiPersona({
            ...existing,
            auditStatus: item.auditStatus || existing.auditStatus || 'approved',
            auditReason: item.auditReason || existing.auditReason || '',
            shortCode: item.shortCode || existing.shortCode || '',
            uses: item.usesCount ?? existing.uses,
            likes: item.likesCount ?? existing.likes,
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

      local.forEach(p => {
        if (!seen.has(p.id) && p.auditStatus === 'local_only') {
          merged.push(p)
        }
      })

      writePublishedPersonas(merged)

      return { items, mine }
    } catch (err) {
      if (isOfflineError(err)) return null
      return null
    } finally {
      personasSyncPromise = null
    }
  })()

  return personasSyncPromise
}

/**
 * 拉取单个角色详情并缓存（供详情页在服务端异步加载共创 / 广场角色）。
 * @param {string} id
 * @returns {Promise<object|null>} 角色详情
 */
export async function fetchPersonaDetailFromApi(id) {
  if (!id || !isBackendOnline()) return null
  try {
    const res = await apiRequest(`/api/personas/${encodeURIComponent(id)}`)
    const persona = res?.persona || null
    if (!persona) return null

    const cache = readApiPersonaCache()
    const existing = cache.items.find(item => item.id === persona.id) || null
    const normalized = normalizeApiPersona(persona, existing)

    // 1) 详情缓存
    const detailMap = readApiPersonaDetailCache()
    detailMap[persona.id] = { ...normalized, cachedAt: new Date().toISOString() }
    writeApiPersonaDetailCache(detailMap)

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
    writeApiPersonaCache(items)

    try {
      window.dispatchEvent(new CustomEvent(PERSONAS_UPDATED_EVENT))
    } catch {
      // ignore
    }
    return normalized
  } catch (err) {
    if (isOfflineError(err)) return null
    return null
  }
}

/** 读取服务端角色详情缓存（详情页首次渲染先用缓存，避免闪退） */
export function getApiPersonaDetail(id) {
  if (!id) return null
  const detail = readApiPersonaDetailCache()[id]
  return detail ? normalizeApiPersona(detail) : null
}

/**
 * 上传封面：优先走 POST /api/uploads/cover（返回 /uploads/... 站内路径），
 * 离线时回退为 DataURL 交给前端本地保存。
 * @param {File} file
 * @returns {Promise<string>} 封面地址
 */
export async function uploadCoverViaApi(file) {
  const dataUrl = await compressImageFileToDataUrl(file, 760, 0.84)
  if (!isBackendOnline()) return dataUrl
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
export async function publishPersonaViaApi(persona, { isEdit = false } = {}) {
  // 服务端只接受站内封面路径（/holo-pack/ 或 /uploads/）；离线期保存的 DataURL 需先转存
  let coverImage = persona.coverImage || ''
  if (coverImage.startsWith('data:')) {
    try {
      const res = await apiRequest('/api/uploads/cover', {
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
    positions: persona.positions || [],
    personality: persona.personality || {},
    relationship: persona.relationship || {},
    rules: persona.rules || [],
    quotes: persona.quotes || [],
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
    const res = isEdit
      ? await apiRequest(`/api/personas/${encodeURIComponent(persona.id)}`, { method: 'PUT', body: payload })
      : await apiRequest('/api/personas', { method: 'POST', body: payload })

    const serverPersona = res?.persona || null
    const shortCode = res?.shortCode || serverPersona?.shortCode || ''
    const auditStatus = res?.auditStatus || serverPersona?.auditStatus || 'pending_review'

    // 本地缓存同步：保留完整的本地人设字段，并附加服务端分配的 id / 短码 / 审核态
    const local = getPublishedPersonas()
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
    const filtered = local.filter(item => item.id !== persona.id && item.id !== nextLocalId)
    writePublishedPersonas([merged, ...filtered])

    return { persona: merged, shortCode, auditStatus, offline: false }
  } catch (err) {
    if (isOfflineError(err)) {
      // 离线：静默回退为本地保存
      savePublishedPersona(persona)
      return { persona, shortCode: '', auditStatus: 'local_only', offline: true }
    }
    throw err
  }
}

/**
 * 删除工坊人设（服务端为主；离线时静默回退本地删除）。
 * @param {string} id
 */
export async function deletePersonaViaApi(id) {
  if (!id) return false
  try {
    await apiRequest(`/api/personas/${encodeURIComponent(id)}`, { method: 'DELETE' })
    deletePublishedPersona(id)
    return true
  } catch (err) {
    if (isOfflineError(err)) {
      deletePublishedPersona(id)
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
 */
export async function reactPersonaViaApi(id, action, active = true) {
  if (!id) return null
  try {
    const res = await apiRequest(`/api/personas/${encodeURIComponent(id)}/react`, {
      method: 'POST',
      body: { action, active: Boolean(active) },
    })
    // 回写缓存计数
    const cache = readApiPersonaCache()
    const items = cache.items.map(item => {
      if (item.id !== id) return item
      return {
        ...item,
        likesCount: res?.likesCount ?? item.likesCount,
        savesCount: res?.savesCount ?? item.savesCount,
        usesCount: res?.usesCount ?? item.usesCount,
        likedByMe: res?.likedByMe ?? item.likedByMe,
        savedByMe: res?.savedByMe ?? item.savedByMe,
      }
    })
    writeApiPersonaCache(items)

    // 同步本地已发布列表的计数
    const local = getPublishedPersonas()
    const idx = local.findIndex(item => item.id === id)
    if (idx >= 0) {
      const next = local.slice()
      next[idx] = {
        ...next[idx],
        likes: res?.likesCount ?? next[idx].likes,
        uses: res?.usesCount ?? next[idx].uses,
        likedByMe: res?.likedByMe ?? next[idx].likedByMe,
        savedByMe: res?.savedByMe ?? next[idx].savedByMe,
      }
      writePublishedPersonas(next)
    }

    try {
      window.dispatchEvent(new CustomEvent(PERSONAS_UPDATED_EVENT))
    } catch {
      // ignore
    }
    return res
  } catch (err) {
    if (isOfflineError(err)) return null
    return null
  }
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
    tags: [
      preview.worldviewObj.label,
      preview.effectiveStage,
      isGroup ? `${groupCast.length}人群像` : preview.effectiveFlavor.label,
    ],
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
    scriptBriefing: preview.scriptBriefing,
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
    bondSchema: (
      Array.isArray(cfg.bondMetrics) && cfg.bondMetrics.length > 0
        ? cfg.bondMetrics
        : suggestBondMetricsForConfig({
            type: cfg.type,
            scale: preview.effectiveScale,
            relationshipStage: preview.effectiveStage,
          })
    ).map(normalizeBondMetricItem),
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
