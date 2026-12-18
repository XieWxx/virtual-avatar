import React from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import HoloCard, { HOLO_CARDS } from '../components/HoloCard'
import '../components/HoloCard.css'
import { CHARACTERS, buildCharacterPrompt, buildMcpConfigJson, buildSkillMarkdown, getLiveMcpInfo } from '../data'
import {
  API_PERSONAS_CACHE_KEY, API_PERSONA_DETAIL_CACHE_KEY, PERSONA_DELETION_LEDGER_KEY, PERSONAS_UPDATED_EVENT,
  fetchPersonaDetailFromApi, findCharacterById, getApiPersonaById, getPublishedPersonas, reactPersonaViaApi,
} from '../utils/customPersonas'
import {
  BONDS_UPDATED_EVENT,
  deriveBondChemistry,
  getEffectiveBondSchema,
  getUserBond,
  resetUserBond,
  syncBondFromApi,
} from '../utils/userBonds'
import FormattedChatContent, { parseMessageSegments } from '../components/FormattedChatContent'
import AgentAccessCard from '../components/AgentAccessCard'
import WorldClockControls from '../components/WorldClockControls'
import LocationContextControls from '../components/LocationContextControls'
import { formatLocationContext, getLocationContext, LOCATION_CONTEXT_EVENT } from '../utils/locationWeather'
import SharePosterModal from '../components/SharePosterModal'
import { copyPlainText, getShortCode, AGENT_ACCESS_EVENT } from '../utils/shortCode'
import {
  ACHIEVEMENTS_UPDATED_EVENT,
  getAchievementsByCharId,
  syncAchievementsFromApi,
} from '../utils/userAchievements'
import {
  API_BOOTSTRAP_EVENT, getSessionKey, getSessionToken, LIVE_MCP_UPDATED_EVENT,
  LOCAL_DRAFT_PERSONAS_KEY, PENDING_LOGOUT_KEY, PUBLISHED_PERSONAS_KEY,
  SESSION_CHANGED_EVENT, SESSION_TOKEN_KEY, USER_INFO_KEY,
} from '../utils/apiClient'
import AppIcon from '../icons/AppIcon'
import { COLLECTIONS_UPDATED_EVENT, getCollections, syncCollectionsFromApi, createCollection, addPersonaToCollection, removePersonaFromCollection } from '../utils/collections'
import { notify } from '../components/AppFeedbackContext'
import { useRequireAuth } from '../components/AuthDialog'
import ReportModal from '../components/ReportModal'
import TagSuggestionPanel from '../components/TagSuggestionPanel'
import { getPrivateMemories, syncPrivateMemories, PRIVATE_MEMORIES_EVENT } from '../utils/privateMemories'
import {
  DEFAULT_RULE_TOGGLES,
  RULE_TOGGLE_OPTIONS,
  OOC_COMMANDS,
  applyRuleTogglesToPrompt,
  applyPromptVariables,
  buildSillyTavernCardV2,
  buildPortableExportPack,
  buildStandaloneLorebookJson,
  buildUserPersonaBlock,
  formatLayeredMemoriesBlock,
  downloadJsonFile,
  estimatePromptStats,
  getStoryStarters,
} from '../utils/personaTools'
import { ASSETS_UPDATED_EVENT, getUserPersonas, getDefaultUserPersona, exportLorebookFromApi, listPersonaVersions, createPersonaVersion, rollbackPersonaVersion } from '../utils/assets'

// 角色 → 全息卡映射：详情页与广场/拆卡共用同一套卡面与角色图。
const CARD_FOR_CHAR = {
  c1: 'mochi',
  c2: 'voxel',
  c3: 'blaze',
  c4: 'ripple',
  c5: 'saturn',
  c6: 'helios',
}

const STICKER_ICON = {
  shy: 'smail',
  happy: 'smail',
  smile: 'smail',
  gentle: 'smail',
  clingy: 'good',
  hug: 'good',
  warm: 'good',
  obey: 'selected',
  calm: 'eye',
  listen: 'eye',
  sad: 'warn',
  angry: 'warn',
  jealous: 'warn',
  tired: 'calendar',
  sleep: 'calendar',
  tease: 'target',
  protect: 'lock',
  yield: 'selected',
}

const soft = { color: '#080909' }
const muted = { color: 'rgba(8,9,9,.55)' }

export default function DetailPage() {
  const [promptVariables, setPromptVariables] = React.useState({ user: '', call: '', stage: '' })
  const [includeExportAid, setIncludeExportAid] = React.useState(true)
  const [collections, setCollections] = React.useState(getCollections)
  const [collectionOpen, setCollectionOpen] = React.useState(false)
  const [collectionName, setCollectionName] = React.useState('')
  const [collectionMood, setCollectionMood] = React.useState('')
  const [collectionBusy, setCollectionBusy] = React.useState(false)
  const { id } = useParams()
  const nav = useNavigate()
  const requireAuth = useRequireAuth()
  const [personaRevision, setPersonaRevision] = React.useState(0)
  const sessionKey = getSessionKey()
  const persona = React.useMemo(() => {
    const base = findCharacterById(id)
    if (!base) return null
    const apiMeta = getApiPersonaById(id)
    if (!apiMeta) return base
    return {
      ...base,
      tags: Array.isArray(apiMeta.tags) ? apiMeta.tags : (base.tags || []),
      uses: apiMeta.usesCount ?? apiMeta.uses ?? base.uses,
      likes: apiMeta.likesCount ?? apiMeta.likes ?? base.likes,
      savesCount: apiMeta.savesCount ?? apiMeta.saves ?? base.savesCount ?? 0,
      likedByMe: apiMeta.likedByMe ?? base.likedByMe ?? false,
      savedByMe: apiMeta.savedByMe ?? base.savedByMe ?? false,
    }
  }, [id, personaRevision, sessionKey])
  const c = persona || CHARACTERS[0]
  const baseCard = HOLO_CARDS.find(h => h.id === (CARD_FOR_CHAR[c.id] || 'mochi')) || HOLO_CARDS[0]
  // 卡面用我们角色的中文名与关系，视觉（图/框/稀有度）沿用全息卡池，背面同步展示该角色真实人设。
  const card = {
    ...baseCard,
    name: c.name,
    trait: c.typeLabel || c.category,
    tag: c.category,
    uses: c.uses,
    image: c.coverImage || baseCard.image,
    isCustomCover: Boolean(c.isCustomCover),
  }
  const cardBack = {
    identity: c.identity,
    callYou: c.callShort || c.callYou,
    surfaceShort: c.surfaceShort,
    innerShort: c.innerShort,
    stats: c.stats,
    quote: c.catch,
    taboo: c.tabooShort || c.relationship?.boundary,
  }

  const [position, setPosition] = React.useState(0)
  const [copied, setCopied] = React.useState(false)
  const [showEmergency, setShowEmergency] = React.useState(false)
  const [showPrompt, setShowPrompt] = React.useState(false)
  const [selTag, setSelTag] = React.useState([])
  const [memory, setMemory] = React.useState('')
  const [copiedAll, setCopiedAll] = React.useState(false)
  const [showMcpModal, setShowMcpModal] = React.useState(false)
  const [mcpTab, setMcpTab] = React.useState('mcp')
  const [mcpCopied, setMcpCopied] = React.useState(false)
  const [stickerDownloaded, setStickerDownloaded] = React.useState(false)
  const [briefingTab, setBriefingTab] = React.useState('story')
  const [detailTab, setDetailTab] = React.useState('profile')
  const [bondRevision, setBondRevision] = React.useState(0)
  const [memoryRevision, setMemoryRevision] = React.useState(0)
  const [ruleToggles, setRuleToggles] = React.useState(DEFAULT_RULE_TOGGLES)
  const [savingFavorite, setSavingFavorite] = React.useState(false)
  const [copiedStarterIdx, setCopiedStarterIdx] = React.useState(null)
  const [copiedOocId, setCopiedOocId] = React.useState('')
  const [exportedV2, setExportedV2] = React.useState(false)
  const [selectedBondMember, setSelectedBondMember] = React.useState(() => c.groupCast?.[0]?.name || '')
  const [shortCodeCopied, setShortCodeCopied] = React.useState(false)
  const [shortCodeHint, setShortCodeHint] = React.useState('')
  const shortCodeTimer = React.useRef(null)
  const shortCodeRequest = React.useRef(0)
  const [posterOpen, setPosterOpen] = React.useState(false)
  const [showReportModal, setShowReportModal] = React.useState(false)
  const [showCardPreview, setShowCardPreview] = React.useState(false)
  const [liveMcpInfo, setLiveMcpInfo] = React.useState(() => getLiveMcpInfo())
  const [locationContext, setLocationContext] = React.useState(getLocationContext)
  const [userPersonas, setUserPersonas] = React.useState(getUserPersonas)
  const [selectedUserPersonaId, setSelectedUserPersonaId] = React.useState(() => getDefaultUserPersona()?.id || '')
  const manuallyClearedUserPersona = React.useRef(false)
  const [includeExpired, setIncludeExpired] = React.useState(false)
  const [versions, setVersions] = React.useState([])
  const [versionBusy, setVersionBusy] = React.useState(false)
  const refreshView = React.useCallback(() => {
    setPersonaRevision(v => v + 1)
    setBondRevision(v => v + 1)
    setMemoryRevision(v => v + 1)
    setLiveMcpInfo(getLiveMcpInfo())
  }, [])
  React.useEffect(() => {
    const sync = () => {
      const latest = getUserPersonas()
      setUserPersonas(latest)
      setSelectedUserPersonaId(current => latest.some(item => item.id === current) ? current : (!manuallyClearedUserPersona.current ? (getDefaultUserPersona()?.id || '') : ''))
    }
    window.addEventListener(ASSETS_UPDATED_EVENT, sync)
    window.addEventListener(SESSION_CHANGED_EVENT, sync)
    return () => { window.removeEventListener(ASSETS_UPDATED_EVENT, sync); window.removeEventListener(SESSION_CHANGED_EVENT, sync) }
  }, [])
  const selectedUserPersona = userPersonas.find(item => item.id === selectedUserPersonaId) || null
  const lorebooks = c.lorebooks || c.attachedLorebooks || []
  const rulebooks = c.rulebooks || c.attachedRulebooks || []
  const today = new Date().toLocaleDateString('en-CA')
  const layeredMemories = formatLayeredMemoriesBlock(getPrivateMemories(c), { includeExpired, today })
  const isBackendAuthor = getPublishedPersonas().some(item => item.id === c.id && item.auditStatus !== 'local_only')
  React.useEffect(() => {
    if (!isBackendAuthor) return
    listPersonaVersions(c.id).then(data => setVersions(Array.isArray(data) ? data : data?.items || data?.versions || [])).catch(() => setVersions([]))
  }, [c.id, isBackendAuthor])

  React.useEffect(() => {
    let active = true
    let lastSessionKey = getSessionKey()
    let syncId = 0
    const sync = () => {
      const startKey = getSessionKey()
      const request = ++syncId
      Promise.allSettled([
        fetchPersonaDetailFromApi(id),
        syncBondFromApi(id),
        syncAchievementsFromApi(),
        syncPrivateMemories(id),
      ]).then(() => {
        if (active && request === syncId && startKey === getSessionKey()) refreshView()
      })
    }
    const onSession = () => {
      const nextKey = getSessionKey()
      if (nextKey === lastSessionKey) return
      lastSessionKey = nextKey
      manuallyClearedUserPersona.current = false
      setSelectedUserPersonaId(getDefaultUserPersona()?.id || '')
      setPromptVariables({ user: '', call: '', stage: '' })
      setIncludeExportAid(true)
      setCollectionOpen(false)
      setCollectionName('')
      setCollectionMood('')
      setCollections([])
      setLocationContext(getLocationContext())
      shortCodeRequest.current += 1
      setShortCodeHint('')
      setShortCodeCopied(false)
      setMemory('')
      setSelTag([])
      setRuleToggles(DEFAULT_RULE_TOGGLES)
      setCopiedStarterIdx(null)
      setCopiedOocId('')
      setExportedV2(false)
      setPosterOpen(false)
      setShowPrompt(false)
      setShowMcpModal(false)
      setShowReportModal(false)
      refreshView()
      sync()
    }
    const onBootstrap = event => {
      if (event.detail?.sessionKey !== getSessionKey()) return
      refreshView()
      sync()
    }
    const onPersonas = event => {
      if (event.detail?.id && event.detail.id !== id) return
      refreshView()
      // 详情请求与删除都已更新缓存，避免重新抓取自身结果或恢复刚删除的角色。
      if (!['detail', 'delete'].includes(event.detail?.source)) sync()
    }
    const onStorage = event => {
      if ([SESSION_TOKEN_KEY, PENDING_LOGOUT_KEY, null].includes(event.key)) onSession()
      if (event.key === PERSONA_DELETION_LEDGER_KEY) {
        refreshView()
        return
      }
      const apiCache = [API_PERSONAS_CACHE_KEY, API_PERSONA_DETAIL_CACHE_KEY].includes(event.key)
      const localCache = [LOCAL_DRAFT_PERSONAS_KEY, PUBLISHED_PERSONAS_KEY, USER_INFO_KEY].includes(event.key) || event.key?.startsWith(`${USER_INFO_KEY}:`)
      if (!apiCache && !localCache) return
      refreshView()
      if (!event.newValue) return
      try {
        const incoming = JSON.parse(event.newValue)
        if (apiCache && ['detail', 'delete'].includes(incoming?.source)) return
        if (Array.isArray(incoming) && !incoming.some(item => item.id === id)) return
        sync()
      } catch {
        // 忽略损坏的缓存记录。
      }
    }
    window.addEventListener(PERSONAS_UPDATED_EVENT, onPersonas)
    window.addEventListener(SESSION_CHANGED_EVENT, onSession)
    window.addEventListener(API_BOOTSTRAP_EVENT, onBootstrap)
    window.addEventListener('storage', onStorage)
    sync()
    return () => {
      active = false
      window.removeEventListener(PERSONAS_UPDATED_EVENT, onPersonas)
      window.removeEventListener(SESSION_CHANGED_EVENT, onSession)
      window.removeEventListener(API_BOOTSTRAP_EVENT, onBootstrap)
      window.removeEventListener('storage', onStorage)
    }
  }, [id])

  React.useEffect(() => {
    setPromptVariables({ user: '', call: '', stage: '' })
    setIncludeExportAid(true)
    setCollectionOpen(false)
    setCollectionName('')
    setCollectionMood('')
    setBriefingTab('story')
    setDetailTab('profile')
    setPosition(0)
    setRuleToggles(DEFAULT_RULE_TOGGLES)
    setSelectedBondMember(c.groupCast?.[0]?.name || '')
  }, [id, c])

  React.useEffect(() => {
    setShortCodeHint('')
    setShortCodeCopied(false)
    return () => {
      shortCodeRequest.current += 1
      clearTimeout(shortCodeTimer.current)
    }
  }, [id])

  React.useEffect(() => {
    const sync = () => setBondRevision(v => v + 1)
    const syncMem = () => setMemoryRevision(v => v + 1)
    window.addEventListener(BONDS_UPDATED_EVENT, sync)
    window.addEventListener(ACHIEVEMENTS_UPDATED_EVENT, sync)
    window.addEventListener(PRIVATE_MEMORIES_EVENT, syncMem)
    window.addEventListener('storage', sync)
    window.addEventListener('storage', syncMem)
    return () => {
      window.removeEventListener(BONDS_UPDATED_EVENT, sync)
      window.removeEventListener(ACHIEVEMENTS_UPDATED_EVENT, sync)
      window.removeEventListener(PRIVATE_MEMORIES_EVENT, syncMem)
      window.removeEventListener('storage', sync)
      window.removeEventListener('storage', syncMem)
    }
  }, [])

  const firstUnlockedAch = React.useMemo(
    () => getAchievementsByCharId(c.id).find(a => a.unlocked) || null,
    [c.id, bondRevision]
  )

  const copyShortCode = async () => {
    if (!getSessionToken()) {
      requireAuth?.({
        actionLabel: '分享角色短码',
        contextKey: window.location.pathname + window.location.search,
        resume: () => copyShortCode(),
      })
      return
    }
    const request = ++shortCodeRequest.current
    const code = getShortCode(c)
    const text = `管我一下 ${code}`
    let ok = false
    try {
      ok = await copyPlainText(text)
    } catch {
      ok = false
    }
    if (request !== shortCodeRequest.current) return
    clearTimeout(shortCodeTimer.current)
    setShortCodeHint(ok ? '' : `复制失败，请手动复制「${text}」`)
    setShortCodeCopied(ok)
    if (ok) {
      shortCodeTimer.current = setTimeout(() => setShortCodeCopied(false), 1800)
    }
  }

  const bondSchema = React.useMemo(() => getEffectiveBondSchema(c), [c])
  const bond = React.useMemo(() => getUserBond(c), [c, bondRevision])
  const activeBondValues = React.useMemo(() => {
    if (c.groupCast?.length > 0 && selectedBondMember && bond?.memberMetrics?.[selectedBondMember]) {
      return bond.memberMetrics[selectedBondMember]
    }
    return bond?.metrics || {}
  }, [c, selectedBondMember, bond])
  const bondChemistry = React.useMemo(
    () => deriveBondChemistry(activeBondValues, c.scale),
    [activeBondValues, c.scale]
  )

  const briefing = React.useMemo(() => {
    const raw = c.scriptBriefing
    if (raw) {
      const playerRoleObj =
        typeof raw.playerRole === 'string'
          ? { title: '你的剧本身份牌', callYou: c.callShort || c.callYou, summary: raw.playerRole }
          : {
              title: raw.playerRole?.title || '你的剧本身份牌',
              callYou: raw.playerRole?.callYou || c.callShort || c.callYou,
              summary: raw.playerRole?.summary || c.relationshipStageNote || c.desc,
            }
      const normalizedRels = (raw.relationships || []).map(r => ({
        from: r.name || r.from || '角色',
        role: r.role || '',
        callYou: r.callYou || '—',
        relation: r.relationToYou || r.relation || '',
        bond: r.secretNote || r.bond || '',
      }))
      const normalizedClues = (raw.knownClues || []).map(cl =>
        typeof cl === 'string'
          ? { title: '线索', detail: cl }
          : { title: cl.title || '线索', detail: cl.detail || '' }
      )
      return {
        ...raw,
        playerRole: playerRoleObj,
        relationships: normalizedRels,
        knownClues: normalizedClues,
      }
    }
    return {
      bookTitle: `《${c.name} · 开本档案》`,
      genreTag: c.typeLabel || c.category || '沉浸对话',
      readingTime: '约 1 分钟读本',
      storyBackground: c.howMet || c.desc,
      playerRole: {
        title: '你的身份与入局位置',
        callYou: c.callShort || c.callYou,
        summary: c.relationshipStageNote || c.relationship?.dynamic || c.desc,
      },
      relationships:
        c.groupCast && c.groupCast.length > 0
          ? c.groupCast.map(m => ({
              from: m.name,
              role: '群像在场角色',
              callYou: m.callYou,
              relation: m.relation,
              bond: m.tag,
            }))
          : [
              {
                from: c.name,
                role: c.typeLabel || '',
                callYou: c.callShort || c.callYou,
                relation: c.relationship?.dynamic || c.relationLine,
                bond: c.personality?.contrast || c.identity,
              },
              ...(c.socialCircle || []).map(s => ({
                from: s.name,
                role: '剧情燃料人物',
                callYou: s.relation,
                relation: s.relation,
                bond: s.note,
              })),
            ],
      knownClues: [
        ...(c.memories || []).slice(0, 2).map((m, i) => ({ title: `已知线索 0${i + 1}`, detail: m })),
        c.dailyHabits?.waitingForYou ? { title: '日常信号', detail: c.dailyHabits.waitingForYou } : null,
      ].filter(Boolean),
      openingGoal: c.scenarioGoal?.target || '先接住他递过来的第一句试探，按自己的节奏决定顺着哄还是反将一军。',
      taboos: c.relationship?.boundary || '严禁 AI 替你做动作或接话；踩红线时会触发角色真实收尾。',
    }
  }, [c])

  const positions = c.positions || [
    { label: '强势管他', tone: '你定规矩、他乖乖照做', catch: c.catch, opening: c.catch, emergency: '别生气，都听你的。' },
    { label: '撒娇被管', tone: '黏人讨宠、一哄就好', catch: c.catch, opening: c.catch, emergency: '抱一下就好了。' },
  ]
  const activePos = positions[position] || positions[0]
  const relationshipSummary = c.relationshipStageNote || c.relationship?.dynamic || c.relationLine || c.desc
  const positionTone = String(activePos.tone || '').replace(/已确认(?:恋爱|关系)第\s*\d+\s*天\s*[·・、，,。]?\s*/g, '').trim() || activePos.tone
  const openingPreviewText = React.useMemo(
    () => parseMessageSegments(activePos.opening || c.catch).slice(0, 3).map(segment => {
      const prefix = segment.type === 'env' ? '环境：' : segment.type === 'action' ? '动作：' : ''
      return `${prefix}${segment.text}`
    }).join(' '),
    [activePos.opening, c.catch]
  )
  const persistedMemories = React.useMemo(
    () => getPrivateMemories(c),
    [c, memoryRevision, sessionKey]
  )
  const storyStarters = React.useMemo(() => getStoryStarters(c).map(s => applyPromptVariables(s, c, promptVariables, selectedUserPersona)), [c, promptVariables, selectedUserPersona])
  const rawPrompt = React.useMemo(
    () => buildCharacterPrompt(c, position, bond, selectedBondMember, c.playMode === '长期陪伴' ? formatLocationContext(locationContext) : ''),
    [c, position, bond, selectedBondMember, locationContext]
  )
  const fullPrompt = React.useMemo(
    () => {
      const text = applyPromptVariables(applyRuleTogglesToPrompt(rawPrompt, c, ruleToggles), c, promptVariables, selectedUserPersona)
      const withPersona = selectedUserPersona ? `${text}\n\n${buildUserPersonaBlock(selectedUserPersona)}` : text
      return includeExportAid ? `${withPersona}\n\n【开场建议】\n${storyStarters.join('\n')}\n\n【OOC 急救指令】\n${OOC_COMMANDS.slice(0, 2).map(item => applyPromptVariables(item.command, c, promptVariables, selectedUserPersona)).join('\n')}` : withPersona
    },
    [rawPrompt, c, ruleToggles, promptVariables, includeExportAid, storyStarters, selectedUserPersona]
  )
  const promptStats = React.useMemo(() => estimatePromptStats(fullPrompt), [fullPrompt])
  const mcpJson = React.useMemo(() => buildMcpConfigJson(c), [c, liveMcpInfo])
  const skillMd = React.useMemo(() => buildSkillMarkdown(c), [c, liveMcpInfo])

  // MCP 凭证由后端下发：接入状态或凭证变化时刷新
  React.useEffect(() => {
    const sync = () => setLiveMcpInfo(getLiveMcpInfo())
    window.addEventListener(AGENT_ACCESS_EVENT, sync)
    window.addEventListener(LIVE_MCP_UPDATED_EVENT, sync)
    window.addEventListener('storage', sync)
    sync()
    return () => {
      window.removeEventListener(AGENT_ACCESS_EVENT, sync)
      window.removeEventListener(LIVE_MCP_UPDATED_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  React.useEffect(() => {
    const sync = () => setLocationContext(getLocationContext())
    window.addEventListener(LOCATION_CONTEXT_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => { window.removeEventListener(LOCATION_CONTEXT_EVENT, sync); window.removeEventListener('storage', sync) }
  }, [])

  React.useEffect(() => {
    const prev = document.body.style.background
    document.body.style.background = '#f0eefa'
    return () => {
      document.body.style.background = prev
    }
  }, [])

  const copyText = text => {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {})
    }
  }

  const canUsePersona = () => persona && sessionKey === getSessionKey() && findCharacterById(id)

  const startChat = () => {
    if (!canUsePersona()) return
    reactPersonaViaApi(id, 'use')
    nav('/app/chat/' + id)
  }

  const copy = () => {
    if (!canUsePersona()) return
    copyText(fullPrompt)
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
    // 领用计数受审核状态限制，复制按当前详情页的可见性处理。
    reactPersonaViaApi(id, 'use')
  }

  const copyWithMemory = () => {
    if (!canUsePersona()) return
    const savedLines = layeredMemories.text ? [layeredMemories.text] : []
    const extraNote = memory.trim()
    const blocks = []
    if (savedLines.length > 0) {
      blocks.push(`已保存私人记忆（共 ${layeredMemories.coreCount + layeredMemories.situationalCount} 条）：\n${savedLines.join('\n')}`)
    }
    if (extraNote) {
      blocks.push(`本次临时补充：\n${extraNote}`)
    }
    const merged = blocks.length > 0
      ? `${fullPrompt}\n\n【私人记忆补充】\n${blocks.join('\n\n')}`
      : fullPrompt
    copyText(merged)
    setCopiedAll(true)
    setTimeout(() => setCopiedAll(false), 1800)
  }

  React.useEffect(() => {
    let active = true
    const load = () => {
      const key = getSessionKey()
      setCollections(getCollections())
      if (getSessionToken()) syncCollectionsFromApi().then(items => {
        if (active && key === getSessionKey()) setCollections(items)
      }).catch(() => {})
    }
    const localUpdate = () => setCollections(getCollections())
    load()
    window.addEventListener(COLLECTIONS_UPDATED_EVENT, localUpdate)
    window.addEventListener(SESSION_CHANGED_EVENT, load)
    return () => { active = false; window.removeEventListener(COLLECTIONS_UPDATED_EVENT, localUpdate); window.removeEventListener(SESSION_CHANGED_EVENT, load) }
  }, [id])

  const changeCollection = async (collection, add) => {
    if (collectionBusy || !canUsePersona()) return
    setCollectionBusy(true)
    try {
      if (add) await addPersonaToCollection(collection.id, c.id)
      else await removePersonaFromCollection(collection.id, c.id)
      setCollections(getCollections())
      await fetchPersonaDetailFromApi(id)
      refreshView()
      notify({ kind: 'success', message: add ? `已加入「${collection.name}」` : `已移出「${collection.name}」` })
    } catch (err) { notify({ kind: 'error', message: err?.message || '收藏夹操作失败' }) }
    finally { setCollectionBusy(false) }
  }
  const quickCreateCollection = async event => {
    event.preventDefault()
    const name = collectionName.trim()
    if (name.length < 1 || name.length > 24) return notify({ kind: 'error', message: '收藏夹名称需为 1-24 字' })
    setCollectionBusy(true)
    try {
      const collection = await createCollection({ name, moodTag: collectionMood.trim() })
      if (!collection) throw new Error('创建失败，请重试')
      await addPersonaToCollection(collection.id, c.id)
      setCollections(getCollections())
      setCollectionName('')
      setCollectionMood('')
      await fetchPersonaDetailFromApi(id)
      refreshView()
      notify({ kind: 'success', message: `已创建「${name}」并加入角色` })
    } catch (err) { notify({ kind: 'error', message: err?.message || '创建收藏夹失败' }) }
    finally { setCollectionBusy(false) }
  }

  const handleToggleSave = async () => {
    if (!canUsePersona() || savingFavorite) return
    setSavingFavorite(true)
    try {
      await reactPersonaViaApi(c.id, 'save', !c.savedByMe, c)
    } finally {
      setSavingFavorite(false)
    }
  }

  const handleExportSillyTavernV2 = () => {
    if (!canUsePersona()) return
    const cardPayload = buildSillyTavernCardV2(c, {
      prompt: fullPrompt,
      variables: promptVariables,
      activePos,
      author: c.authorName || '管我一下共创',
      userPersona: selectedUserPersona, lorebooks, rulebooks, generationHints: c.generationHints,
    })
    const safeBase = String(c.name || c.id || 'persona').replace(/[\\/:*?"<>|]/g, '_')
    downloadJsonFile(`${safeBase}-chara_card_v2.json`, cardPayload)
    setExportedV2(true)
    setTimeout(() => setExportedV2(false), 2000)
  }

  const handleCopyStarter = (text, idx) => {
    copyText(text)
    setCopiedStarterIdx(idx)
    setTimeout(() => setCopiedStarterIdx(null), 1600)
  }

  const handleCopyOoc = cmd => {
    copyText(cmd.command)
    setCopiedOocId(cmd.id)
    setTimeout(() => setCopiedOocId(''), 1600)
  }

  const copyMcpPayload = () => {
    copyText(mcpTab === 'mcp' ? mcpJson : skillMd)
    setMcpCopied(true)
    setTimeout(() => setMcpCopied(false), 1800)
  }

  const downloadStickers = () => {
    setStickerDownloaded(true)
    setTimeout(() => setStickerDownloaded(false), 2400)
  }

  if (!persona) {
    return (
      <div className="p-6">
        <p>当前无法查看此角色</p>
        <Link to="/app">返回广场</Link>
      </div>
    )
  }

  return (
    <div className="detail-soft [&_button]:min-h-[44px]">
      <header
        className="sticky top-0 z-40 backdrop-blur-xl border-b"
        style={{ background: 'rgba(240,238,250,.85)', borderColor: 'rgba(8,9,9,.07)' }}
      >
        <div className="max-w-6xl mx-auto px-4 md:px-6 h-16 flex items-center justify-between">
          <Link to="/app" className="inline-flex items-center gap-2 text-sm font-semibold" style={muted}>
            <AppIcon name="left" size={17} /> 返回发现
          </Link>
          <div className="text-xl font-black tracking-tight" style={soft}>
            管我一下
          </div>
          <span aria-hidden="true" className="w-[4.5rem]" />
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 md:px-6 py-8 md:py-12">
        <section className="detail-hero glass" aria-labelledby="detail-hero-title">
          <div className="detail-hero-card">
            <div className="detail-hero-holo">
              <div className="detail-mobile-card-thumb">
                <img src={card.image} alt={`${card.name} 角色卡缩略图`} draggable="false" />
                <button type="button" className="min-w-[44px] min-h-[44px]" onClick={() => setShowCardPreview(true)} aria-label="查看卡背并翻面">
                  <AppIcon name="refresh" size={12} /> 查看卡背
                </button>
              </div>
              <div className="detail-desktop-card"><HoloCard card={card} backData={cardBack} /></div>
            </div>
            <div className="detail-hero-card-label">角色卡 · {c.category}<span className="detail-mobile-card-hint">点击入口可翻面</span></div>
          </div>
          <div className="detail-hero-copy">
            <div className="detail-kicker">{c.playMode || '沉浸式角色'} · {c.relationshipStage || '已确认关系'}</div>
            <h1 id="detail-hero-title">{c.name}</h1>
            <p className="detail-hero-identity">{typeof c.age === 'number' ? `${c.age} 岁 · 成年人` : `${c.age || '群像'} · 全员成年`} · {c.identity}</p>
            <div className="detail-hero-tags">
              {[c.typeLabel || c.category, c.scale ? `尺度：${c.scale}` : null, c.callShort || c.callYou ? `喊你「${c.callShort || c.callYou}」` : null, ...(Array.isArray(c.tags) ? c.tags.slice(0, 3) : [])].filter(Boolean).map(tag => <span key={tag}>{tag}</span>)}
            </div>
            <p className="detail-hero-hook">{c.catch || c.desc}</p>
            <div className="detail-hero-grid">
              <div><span>关系摘要</span><strong>{relationshipSummary}</strong></div>
              <div className="detail-hero-position"><span>当前站位 · 点击切换</span><div className="detail-position-options" role="group" aria-label="选择互动站位">
                {positions.map((p, i) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => setPosition(i)}
                    aria-pressed={position === i}
                    className={position === i ? 'active' : ''}
                  >
                    {p.label}
                  </button>
                ))}
              </div><strong>{positionTone}</strong></div>
            </div>
            <div className="detail-opening-preview">
              <span>开场预览</span>
              <p className="detail-opening-preview-text">{openingPreviewText}</p>
              <button type="button" className="detail-opening-more" onClick={() => setDetailTab('experience')}>查看完整开场 →</button>
            </div>
            <div className="detail-hero-actions">
              <button type="button" onClick={startChat} className="detail-primary-action"><AppIcon name="chat" size={16} /> 开始试聊</button>
              <button type="button" onClick={() => setShowMcpModal(true)} className="detail-secondary-action"><AppIcon name="link" size={15} /> 带到其他 AI</button>
              <button
                type="button"
                onClick={handleToggleSave}
                disabled={savingFavorite}
                aria-pressed={Boolean(c.savedByMe)}
                className="detail-secondary-action"
                style={c.savedByMe ? { background: '#ece8fa', color: '#5747a8', borderColor: 'rgba(106,75,208,.28)' } : undefined}
              >
                <AppIcon name={c.savedByMe ? 'selected' : 'collection'} size={15} />
                {c.savedByMe ? `已收藏 · ${c.savesCount ?? 1}` : `收藏角色${c.savesCount ? ` · ${c.savesCount}` : ''}`}
              </button>
              <button type="button" className="detail-secondary-action min-h-[44px]" aria-expanded={collectionOpen} onClick={() => setCollectionOpen(v => !v)}>加入收藏夹</button>
            </div>
            {collectionOpen && <div className="mt-3 rounded-2xl border border-black/10 bg-white p-4 shadow-lg" role="group" aria-label="选择收藏夹">
              <div className="space-y-2">{collections.map(collection => <label key={collection.id} className="flex min-h-[44px] items-center gap-3 text-sm"><input type="checkbox" disabled={collectionBusy} checked={(collection.personaIds || []).includes(c.id)} onChange={event => changeCollection(collection, event.target.checked)} />{collection.name}{collection.moodTag && <span className="text-obsidian/55">{collection.moodTag}</span>}</label>)}</div>
              <form onSubmit={quickCreateCollection} className="mt-3 flex flex-wrap gap-2"><input aria-label="新收藏夹名称" className="min-h-[44px] w-full min-w-0 rounded-lg border px-3 sm:w-auto sm:flex-1" maxLength={24} value={collectionName} onChange={event => setCollectionName(event.target.value)} placeholder="新收藏夹名称（1-24 字）" /><input aria-label="心情标签" className="min-h-[44px] w-full min-w-0 rounded-lg border px-3 sm:w-auto sm:flex-1" value={collectionMood} onChange={event => setCollectionMood(event.target.value)} placeholder="心情标签（可选）" /><button type="submit" disabled={collectionBusy} className="min-h-[44px] w-full rounded-lg bg-obsidian px-4 text-white sm:w-auto">快速新建并加入</button></form>
            </div>}
          </div>
        </section>

        {showCardPreview && (
          <div className="detail-card-modal" role="dialog" aria-modal="true" aria-label="角色卡预览" onClick={() => setShowCardPreview(false)}>
            <div className="detail-card-modal-inner" onClick={event => event.stopPropagation()}>
              <button type="button" className="detail-card-modal-close min-w-[44px] min-h-[44px]" onClick={() => setShowCardPreview(false)} aria-label="关闭卡片预览">×</button>
              <HoloCard card={card} backData={cardBack} />
              <p>点击卡片或“看人设”翻面查看完整卡背</p>
            </div>
          </div>
        )}

        <nav className="detail-tabs sticky top-16 z-30" aria-label="角色详情分区">
          {[
            ['profile', '档案', '故事、性格与边界'],
            ['experience', '试聊', '站位、台词与世界时钟'],
            ['bond', '关系', '动态关系、成就与表情包'],
          ].map(([id, label, hint]) => (
            <a key={id} href={`#${id}`} aria-current={detailTab === id ? 'location' : undefined} className={detailTab === id ? 'active' : ''} onClick={() => setDetailTab(id)}>
              <strong>{label}</strong><span>{hint}</span>
            </a>
          ))}
        </nav>

        <div className={`detail-content detail-content-${detailTab}`}>
        <div>
          {/* 左：可翻转全息卡 + 核心身份档案（自然随页滚动，不再因过高导致底部被遮挡） */}
          <div className="detail-legacy-sidebar lg:col-span-5 space-y-5">
            <div>
              <div className="max-w-[330px] mx-auto lg:mx-0">
                <HoloCard card={card} backData={cardBack} />
                <div className="mt-3 text-center text-[11px] font-medium" style={muted}>
                  点击卡片或右上角「看人设」可 3D 翻转查看卡背档案
                </div>
              </div>

              <div className="mt-6 text-center lg:text-left">
                <div className="flex flex-wrap items-center justify-center lg:justify-start gap-2">
                  {c.playMode && (
                    <span
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold"
                      style={
                        c.playMode === '短期剧本'
                          ? { background: '#080909', color: '#fff' }
                          : { background: '#6a4bd0', color: '#fff' }
                      }
                    >
                      <AppIcon name={c.playMode === '短期剧本' ? 'target' : 'calendar'} size={12} />
                      {c.playMode}
                    </span>
                  )}
                  <span
                    className="inline-block px-3 py-1 rounded-full text-xs font-semibold"
                    style={{ background: '#e4def8', color: '#5747a8' }}
                  >
                    {c.category}
                  </span>
                  {c.typeLabel && (
                    <span
                      className="inline-block px-3 py-1 rounded-full text-xs font-semibold"
                      style={{ background: '#fff', color: '#080909', border: '1px solid rgba(8,9,9,.08)' }}
                    >
                      {c.typeLabel}
                    </span>
                  )}
                  <span
                    className="inline-block px-3 py-1 rounded-full text-xs font-semibold"
                    style={
                      c.scale === '纯爱'
                        ? { background: '#ecfdf5', color: '#047857', border: '1px solid rgba(4,120,87,.18)' }
                        : { background: '#fdf2f8', color: '#9d174d', border: '1px solid rgba(157,23,77,.16)' }
                    }
                  >
                    尺度：{c.scale || '暧昧'}
                  </span>
                  {c.isUserPublished && (
                    <span
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold"
                      style={{ background: '#080909', color: '#fff' }}
                    >
                      <AppIcon name="personal" size={11} />
                      共创投稿 · @{c.authorName || '工坊作者'}
                    </span>
                  )}
                </div>
                <h2
                  className="text-4xl md:text-5xl font-black mt-3 tracking-tight"
                  style={{ ...soft, fontFamily: 'var(--font-ui)' }}
                >
                  {c.name}
                </h2>
                <p className="mt-1.5 text-sm font-medium" style={muted}>
                  {typeof c.age === 'number' ? `${c.age} 岁 · 成年人` : `${c.age || '群像'} · 全员成年`} · {c.identity}
                </p>
                <p className="mt-3 text-sm leading-relaxed" style={{ color: 'rgba(8,9,9,.72)' }}>
                  {c.desc}
                </p>
              </div>

              {/* 关键互动指标卡 */}
              <div
                className="mt-5 rounded-3xl p-5 space-y-3"
                style={{ background: '#fff', border: '1px solid rgba(8,9,9,.06)' }}
              >
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="px-2.5 py-1 rounded-full font-bold" style={{ background: '#ece8fa', color: '#5747a8' }}>
                    {c.relationshipStage || '已确认'}
                  </span>
                  <span style={muted}>喊你「{c.callYou}」</span>
                </div>
                {c.relationshipStageNote && <p className="text-xs leading-relaxed" style={muted}>{c.relationshipStageNote}</p>}

                {c.groupCast?.length > 0 && (
                  <div className="pt-2 border-t text-xs" style={{ borderColor: 'rgba(8,9,9,.06)' }}>
                    <span style={muted}>群像成员</span>
                    <span className="ml-2 font-bold" style={soft}>{c.groupCast.map(m => m.name).join(' · ')}</span>
                    <div className="mt-1 text-[11px]" style={muted}>称呼与关系见右侧「人物关系」</div>
                  </div>
                )}

                <div className="pt-3 border-t flex flex-wrap gap-x-5 gap-y-1 text-xs" style={{ borderColor: 'rgba(8,9,9,.06)', ...muted }}>
                  <span>黏人强度 <strong style={soft}>{c.relationship?.clingyLevel ?? 70}%</strong></span>
                  <span>领用 <strong style={soft}>{c.uses.toLocaleString()}</strong></span>
                  <span>喜欢 <strong style={soft}>{c.likes.toLocaleString()}</strong></span>
                </div>
              </div>
            </div>

            {/* 桌面端轻量悬浮操作条（高度紧凑，右侧长滑时跟随在左上角，绝不遮挡上方指标卡） */}
            <div
              className="hidden lg:block lg:sticky lg:top-24 rounded-3xl p-4 space-y-3"
              style={{ background: '#fff', border: '1px solid rgba(8,9,9,.06)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-9 h-9 rounded-xl grid place-items-center text-sm font-black text-white shrink-0 overflow-hidden"
                    style={{ background: c.grad }}
                  >
                    {c.coverImage ? (
                      <img
                        src={c.coverImage}
                        alt={c.name}
                        className={c.isCustomCover ? 'w-full h-full object-cover' : 'w-full h-full object-contain p-0.5'}
                      />
                    ) : (
                      c.name.slice(0, 1)
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-black truncate" style={soft}>
                      {c.name} · {activePos.label}
                    </div>
                    <div className="text-[11px] truncate" style={muted}>
                      {c.relationshipStage || '已确认'} · 喊你「{c.callShort || c.callYou}」
                    </div>
                  </div>
                </div>
                <span
                  className="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0"
                  style={{ background: '#ece8fa', color: '#5747a8' }}
                >
                  {c.scale || '暧昧'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={copy}
                  className="min-h-[44px] py-2.5 rounded-xl text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 transition hover:opacity-90"
                  style={{ background: '#080909' }}
                >
                  <AppIcon name={copied ? 'selected' : 'content'} size={13} />
                  {copied ? '已复制设定' : '复制设定去聊'}
                </button>
                <button
                  type="button"
                  onClick={startChat}
                  className="py-2.5 rounded-xl text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 transition hover:opacity-90"
                  style={{ background: '#6a4bd0' }}
                >
                  <AppIcon name="chat" size={13} />
                  开始试聊
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowMcpModal(true)}
                className="w-full min-h-[44px] py-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition hover:opacity-85"
                style={{ background: '#f6f4fc', color: '#5747a8' }}
              >
                <AppIcon name="link" size={13} />
                接入 MCP / Skill（支持成就与表情包）
              </button>
              <button
                type="button"
                onClick={handleToggleSave}
                disabled={savingFavorite}
                aria-pressed={Boolean(c.savedByMe)}
                className="w-full min-h-[44px] py-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition hover:opacity-85"
                style={
                  c.savedByMe
                    ? { background: '#ece8fa', color: '#5747a8', border: '1px solid rgba(106,75,208,.22)' }
                    : { background: '#f6f4fc', color: '#080909', border: '1px solid rgba(8,9,9,.06)' }
                }
              >
                <AppIcon name={c.savedByMe ? 'selected' : 'collection'} size={13} />
                {c.savedByMe ? `已收藏 · ${c.savesCount ?? 1}` : `收藏到「我的收藏」${c.savesCount ? ` · ${c.savesCount}` : ''}`}
              </button>
              <button
                type="button"
                data-testid="report-persona-button"
                onClick={() => setShowReportModal(true)}
                className="w-full min-h-[44px] py-2 rounded-xl text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 transition hover:opacity-85"
                style={{ background: '#faf9fd', color: 'rgba(8,9,9,.5)', border: '1px solid rgba(8,9,9,.06)' }}
              >
                <AppIcon name="warn" size={13} />
                举报角色
              </button>
            </div>
          </div>

          {/* 右：详细人设档案 + 站位切换 + 操作 */}
          <div className="detail-legacy-main space-y-5">
            {/* 0. 剧本杀式开本导览 · 先看剧情与人物关系再入戏 */}
            <section id="profile"
              className="scroll-mt-32 rounded-3xl p-6 md:p-7 space-y-4"
              style={{
                background: 'linear-gradient(180deg, #ffffff 0%, #faf8ff 100%)',
                border: '1px solid rgba(106,75,208,.22)',
                boxShadow: '0 8px 28px -18px rgba(106,75,208,.28)',
              }}
            >
              <h2 className="sr-only">档案</h2>
              <TagSuggestionPanel personaId={c.id} existingTags={c.tags || []} onTagsUpdated={() => fetchPersonaDetailFromApi(id).then(refreshView).catch(() => {})} />
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold tracking-widest" style={{ color: '#6a4bd0' }}>
                    <AppIcon name="account book" size={14} /> 开聊指南
                  </div>
                  <h2 className="text-lg md:text-xl font-black mt-1" style={soft}>
                    先了解故事，再决定怎么入场
                  </h2>
                </div>
              </div>

              {/* 3 个剧本杀导览分栏 */}
              <div className="grid grid-cols-3 gap-2 p-1 rounded-2xl" style={{ background: '#f0eefa' }}>
                {[
                  { id: 'story', label: '故事与身份' },
                  { id: 'relations', label: '人物关系' },
                  { id: 'clues', label: '线索与边界' },
                ].map(tab => {
                  const active = briefingTab === tab.id
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setBriefingTab(tab.id)}
                      className="min-h-[44px] py-2 px-2.5 rounded-xl text-xs font-bold transition text-center"
                      style={
                        active
                          ? { background: '#080909', color: '#fff' }
                          : { background: 'transparent', color: '#5747a8' }
                      }
                    >
                      {tab.label}
                    </button>
                  )
                })}
              </div>

              {briefingTab === 'story' && (
                <div className="space-y-3">
                  <div className="rounded-2xl p-4" style={{ background: '#fff', border: '1px solid rgba(8,9,9,.06)' }}>
                    <div className="text-[11px] font-bold mb-1.5 flex items-center gap-1.5" style={{ color: '#6a4bd0' }}>
                      <AppIcon name="compass" size={13} /> 故事背景与当前时间线
                    </div>
                    <p className="text-xs md:text-[13px] leading-relaxed whitespace-pre-line" style={soft}>
                      {briefing.storyBackground}
                    </p>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="rounded-2xl p-4" style={{ background: '#ece8fa' }}>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="text-[11px] font-bold" style={{ color: '#5747a8' }}>
                          {briefing.playerRole?.title || '你的剧本身份牌'}
                        </span>
                        <span
                          className="px-2 py-0.5 rounded-full text-[10px] font-bold"
                          style={{ background: '#fff', color: '#5747a8' }}
                        >
                          喊你：{briefing.playerRole?.callYou || c.callShort || c.callYou}
                        </span>
                      </div>
                      <p className="text-xs leading-relaxed" style={soft}>
                        {briefing.playerRole?.summary}
                      </p>
                    </div>

                    <div className="rounded-2xl p-4" style={{ background: '#f6f4fc' }}>
                      <div className="text-[11px] font-bold mb-1.5 flex items-center gap-1.5" style={{ color: '#5747a8' }}>
                        <AppIcon name="target" size={13} /> 本幕首轮交互目标
                      </div>
                      <p className="text-xs leading-relaxed" style={soft}>
                        {briefing.openingGoal}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {briefingTab === 'relations' && (
                <div className="space-y-2.5">
                  <div className="text-[11px] font-semibold" style={muted}>
                    开聊前请先认清每个人的站位与「对你的专属称呼」，防止群像或双人拉扯时认错人：
                  </div>
                  <div className="grid sm:grid-cols-2 gap-2.5">
                    {(briefing.relationships || []).map((rel, idx) => (
                      <div
                        key={idx}
                        className="rounded-2xl p-3.5 space-y-1.5"
                        style={{ background: '#fff', border: '1px solid rgba(106,75,208,.14)' }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex items-center gap-1.5">
                            <span className="text-sm font-black truncate" style={soft}>
                              {rel.from}
                            </span>
                            {rel.role && (
                              <span className="text-[10px] truncate" style={muted}>
                                · {rel.role}
                              </span>
                            )}
                          </div>
                          <span
                            className="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0"
                            style={{ background: '#ece8fa', color: '#5747a8' }}
                          >
                            喊你「{rel.callYou}」
                          </span>
                        </div>
                        <div className="text-xs font-bold" style={{ color: '#6a4bd0' }}>
                          {rel.relation}
                        </div>
                        <p className="text-[11px] leading-relaxed" style={muted}>
                          {rel.bond}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {briefingTab === 'clues' && (
                <div className="space-y-3">
                  <div className="rounded-2xl p-4 space-y-2" style={{ background: '#fff', border: '1px solid rgba(8,9,9,.06)' }}>
                    <div className="text-[11px] font-bold flex items-center gap-1.5" style={{ color: '#6a4bd0' }}>
                      <AppIcon name="collection" size={13} /> 你手里已知的开本线索（开局自带信息差）
                    </div>
                    <ul className="space-y-1.5">
                      {(briefing.knownClues || []).map((clue, idx) => {
                        const title = typeof clue === 'string' ? '' : clue.title
                        const detail = typeof clue === 'string' ? clue : clue.detail
                        return (
                          <li
                            key={idx}
                            className="text-xs leading-relaxed rounded-xl px-3 py-2 flex items-start gap-2"
                            style={{ background: '#f6f4fc', color: '#080909' }}
                          >
                            <span className="font-black shrink-0" style={{ color: '#6a4bd0' }}>
                              0{idx + 1}
                            </span>
                            <span>
                              {title && <strong className="mr-1.5">{title}：</strong>}
                              {detail}
                            </span>
                          </li>
                        )
                      })}
                    </ul>
                  </div>

                  <div
                    className="rounded-2xl p-3.5"
                    style={{ background: '#fff5f7', border: '1px solid rgba(225,29,72,.14)' }}
                  >
                    <div className="text-[11px] font-bold text-rose-600 mb-1 flex items-center gap-1.5">
                      <AppIcon name="warn" size={13} /> 剧本禁区与视角防崩提示
                    </div>
                    <p className="text-xs leading-relaxed text-rose-950/80">
                      {briefing.taboos}
                    </p>
                  </div>
                </div>
              )}

            </section>

            {/* 0.2 角色此刻 · 世界时钟 */}
            <section id="experience"
              className="scroll-mt-32 rounded-3xl p-6 md:p-7 space-y-3"
              style={{ background: '#fff', border: '1px solid rgba(8,9,9,.06)' }}
            >
              <h2 className="sr-only">试聊</h2>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold tracking-widest" style={{ color: '#8b84b8' }}>
                  <AppIcon name="calendar" size={14} style={{ color: '#6a4bd0' }} /> 角色此刻 · 世界时钟
                </div>
                <span className="text-[11px]" style={muted}>
                  睡眠时段会自动收起回复，醒来再补回未读
                </span>
              </div>
              <WorldClockControls character={c} />
              <LocationContextControls character={c} onContextChange={setLocationContext} />
            </section>

            {/* 0.3 在 Agent 里玩 · 首次接入引导 + 短指令 */}
            <div className="detail-legacy-access"><AgentAccessCard character={c} /></div>

            {/* 0.5 专属关系属性档案 · 外部 MCP 静默读写（玩家不可手动修改） */}
            <section id="bond" className="scroll-mt-32 rounded-3xl p-7 md:p-8" style={{ background: '#fff', border: '1px solid rgba(8,9,9,.06)' }}>
              <h2 className="sr-only">关系</h2>
              <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold tracking-widest" style={{ color: '#8b84b8' }}>
                      你的专属关系档案 · USER × {c.name.toUpperCase()}
                    </span>
                    <span
                      className="text-[11px] font-bold px-2.5 py-0.5 rounded-full inline-flex items-center gap-1"
                      style={{ background: '#ece8fa', color: '#5747a8' }}
                    >
                      <AppIcon name="lock" size={11} />
                      外部 MCP 静默读写 · 玩家不可手动调节
                    </span>
                  </div>
                  <h2 className="text-xl font-black mt-2" style={{ color: '#080909' }}>
                    {bondChemistry.title}
                  </h2>
                  <p className="text-xs mt-1 leading-relaxed" style={muted}>
                    {bondChemistry.tone}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPosterOpen(true)}
                    className="text-[11px] font-bold px-3 py-1 rounded-full inline-flex items-center gap-1 transition hover:opacity-85"
                    style={{ background: '#080909', color: '#fff' }}
                  >
                    <AppIcon name="picture" size={12} />
                    导出羁绊海报
                  </button>
                  <span
                    className="text-[11px] font-semibold px-3 py-1 rounded-full"
                    style={{ background: '#f6f4fc', color: '#5747a8' }}
                  >
                    当前情绪：{bond?.moodTag || '已对齐开场状态'}
                  </span>
                  <span
                    className="text-[11px] font-semibold px-3 py-1 rounded-full"
                    style={{ background: '#f4f4f6', color: 'rgba(8,9,9,.68)' }}
                  >
                    已演化 {bond?.turnCount || 0} 轮
                  </span>
                </div>
              </div>

              {c.groupCast && c.groupCast.length > 0 && (
                <div className="mb-5 p-3 rounded-2xl flex flex-wrap items-center gap-2" style={{ background: '#f6f4fc' }}>
                  <span className="text-[11px] font-bold mr-1" style={{ color: '#5747a8' }}>
                    群像独立羁绊视角：
                  </span>
                  {c.groupCast.map(m => {
                    const active = selectedBondMember === m.name
                    return (
                      <button
                        key={m.name}
                        type="button"
                        onClick={() => setSelectedBondMember(m.name)}
                        className="px-3 py-1.5 rounded-full text-xs font-bold transition"
                        style={
                          active
                            ? { background: '#6a4bd0', color: '#fff' }
                            : { background: '#fff', color: '#080909', border: '1px solid rgba(8,9,9,.08)' }
                        }
                      >
                        {m.name} · 喊你「{m.callYou}」
                      </button>
                    )
                  })}
                </div>
              )}

              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {bondSchema.map(m => {
                  const val = activeBondValues?.[m.key] ?? m.initialValue ?? 50
                  return (
                    <div
                      key={m.key}
                      className="rounded-2xl p-4 flex flex-col justify-between gap-2.5"
                      style={{ background: '#f9f8fd', border: '1px solid rgba(8,9,9,.05)' }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="text-xs font-bold px-2.5 py-0.5 rounded-full"
                          style={{ background: m.badgeBg || '#ece8fa', color: m.badgeText || '#5747a8' }}
                        >
                          {m.label}
                        </span>
                        <span className="text-lg font-black tabular-nums" style={{ color: '#080909' }}>
                          {val}
                          <span className="text-[11px] font-normal ml-0.5" style={{ color: 'rgba(8,9,9,.4)' }}>
                            /100
                          </span>
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full overflow-hidden" style={{ background: 'rgba(8,9,9,.08)' }}>
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{ width: `${Math.max(0, Math.min(100, val))}%`, background: m.barColor || '#6a4bd0' }}
                        />
                      </div>
                      <div className="text-[11px] leading-relaxed" style={muted}>
                        {m.hint}
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="mt-5 pt-4 border-t flex flex-wrap items-start justify-between gap-4" style={{ borderColor: 'rgba(8,9,9,.06)' }}>
                <div className="flex-1 min-w-[240px]">
                  <div className="text-xs font-bold mb-2 flex items-center gap-1.5" style={{ color: '#5747a8' }}>
                    <AppIcon name="link" size={13} />
                    外部 MCP 最近静默调整轨迹（对话正文中绝不显示数值）
                  </div>
                  {bond?.eventLogs && bond.eventLogs.length > 0 ? (
                    <div className="space-y-1.5">
                      {bond.eventLogs.slice(0, 4).map(log => {
                        const deltaText = Object.entries(log.deltas || {})
                          .map(([k, d]) => {
                            const label = bondSchema.find(s => s.key === k)?.label || k
                            return `${label}${d >= 0 ? `+${d}` : d}`
                          })
                          .join(' · ')
                        return (
                          <div
                            key={log.id}
                            className="rounded-xl px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2"
                            style={{ background: '#f6f4fc' }}
                          >
                            <div className="min-w-0">
                              <span className="font-bold mr-1.5" style={{ color: '#080909' }}>
                                {log.memberName ? `[${log.memberName}] ` : ''}
                                {log.note}
                              </span>
                              {deltaText && (
                                <span className="font-semibold" style={{ color: '#5747a8' }}>
                                  （{deltaText}）
                                </span>
                              )}
                            </div>
                            <span className="text-[10px] shrink-0" style={{ color: 'rgba(8,9,9,.45)' }}>
                              {log.time} · {log.source}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <div className="rounded-xl px-3 py-2.5 text-[11px]" style={{ background: '#f6f4fc', color: 'rgba(8,9,9,.6)' }}>
                      当前仍为作者设定的初始档案。点击「试聊」或在支持 MCP 的客户端沟通后，Agent 会在对话前后通过外部 MCP 静默读取与微调这些属性。
                    </div>
                  )}
                </div>

                <div className="flex flex-col items-end gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => resetUserBond(c)}
                    className="px-3.5 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition hover:opacity-90"
                    style={{ background: '#f4f4f6', color: '#080909', border: '1px solid rgba(8,9,9,.1)' }}
                  >
                    <AppIcon name="refresh" size={12} />
                    开启二周目（重置初始档案）
                  </button>
                  <span className="text-[10px]" style={{ color: 'rgba(8,9,9,.45)' }}>
                    仅支持整本重开，不支持单项数值拖动
                  </span>
                </div>
              </div>
            </section>

            {/* 1. 最戳台词 & 专属微反应三拍 */}
            <section className="rounded-3xl p-7 md:p-8" style={{ background: '#fff', border: '1px solid rgba(8,9,9,.06)' }}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold tracking-widest" style={{ color: '#8b84b8' }}>
                  最戳台词 · {activePos.label}
                </span>
                <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full" style={{ background: '#f6f4fc', color: '#5747a8' }}>
                  微反应节奏
                </span>
              </div>
              <p className="text-2xl md:text-3xl font-black leading-snug mt-3" style={soft}>
                {activePos.catch || c.catch}
              </p>
              <div className="mt-6 grid sm:grid-cols-3 gap-3">
                {c.beats.map(([t, d], i) => (
                  <div key={i} className="rounded-2xl p-4" style={{ background: '#f6f4fc' }}>
                    <div className="text-xs font-bold mb-1.5" style={{ color: '#5747a8' }}>
                      {t}
                    </div>
                    <div className="text-xs leading-relaxed" style={muted}>
                      {d}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* 1.5 短期通关剧本 · 目标与多结局 */}
            {c.scenarioGoal && (
              <section
                className="rounded-3xl p-6 md:p-7"
                style={{ background: '#fff', border: '1px solid rgba(106,75,208,.18)' }}
              >
                <div className="flex items-center justify-between gap-2 mb-4">
                  <div className="inline-flex items-center gap-2 text-xs font-bold tracking-widest" style={{ color: '#6a4bd0' }}>
                    <AppIcon name="target" size={14} /> 短期通关剧本 · 目标与多结局
                  </div>
                  <span
                    className="px-2.5 py-1 rounded-full text-[11px] font-bold"
                    style={{ background: '#080909', color: '#fff' }}
                  >
                    15 轮内触发结局
                  </span>
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div className="rounded-2xl p-4" style={{ background: '#f6f4fc' }}>
                    <div className="text-[11px] font-bold mb-1" style={{ color: '#8b84b8' }}>
                      开局冲突钩子
                    </div>
                    <p className="text-xs leading-relaxed" style={soft}>
                      {c.scenarioGoal.hook}
                    </p>
                  </div>
                  <div className="rounded-2xl p-4" style={{ background: '#ece8fa' }}>
                    <div className="text-[11px] font-bold mb-1" style={{ color: '#5747a8' }}>
                      通关核心目标
                    </div>
                    <p className="text-xs leading-relaxed font-medium" style={soft}>
                      {c.scenarioGoal.target}
                    </p>
                  </div>
                </div>
                <div className="mt-4">
                  <div className="text-[11px] font-bold mb-2" style={muted}>
                    可触发结局分支（由外部 Agent 判定并调用 MCP 结算成就）
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {c.scenarioGoal.endings.map((end, i) => (
                      <span
                        key={i}
                        className="px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
                        style={
                          end.startsWith('HE')
                            ? { background: '#ece8fa', color: '#5747a8' }
                            : end.startsWith('隐藏')
                            ? { background: '#080909', color: '#fff' }
                            : { background: '#f6f4fc', color: 'rgba(8,9,9,.65)' }
                        }
                      >
                        <AppIcon name={end.startsWith('BE') ? 'warn' : 'koubei'} size={11} />
                        {end}
                      </span>
                    ))}
                  </div>
                </div>
              </section>
            )}

            {/* 2. 站位切换 + 开场白预览 */}
            <section className="rounded-3xl p-6 md:p-7" style={{ background: '#fff', border: '1px solid rgba(8,9,9,.06)' }}>
              <div className="flex items-center justify-between mb-4">
                <div className="text-xs font-bold tracking-widest" style={{ color: '#8b84b8' }}>
                  站位切换（实时联动人设与开场白）
                </div>
                <span className="text-xs font-semibold" style={{ color: '#6a4bd0' }}>
                  {activePos.label}
                </span>
              </div>
              <div className="mt-4 rounded-2xl p-4 space-y-3" style={{ background: '#f6f4fc' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-bold" style={{ color: '#5747a8' }}>
                    当前互动基调：{activePos.tone}
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold" style={muted}>
                    <span className="px-1.5 py-0.5 rounded bg-[#ece8fa] text-[#5747a8]">环境</span>
                    <span className="px-1.5 py-0.5 rounded bg-white text-obsidian/65">动作</span>
                    <span className="px-1.5 py-0.5 rounded bg-white text-obsidian font-bold">正文 = 真实原话</span>
                  </div>
                </div>
                <FormattedChatContent text={activePos.opening} />
              </div>
            </section>

            {/* 3. 详细人设档案（来历 · 外貌 · 性格反差 · 日常3条 · 四维情绪 · 记忆点 · 人脉燃料 · 防代打/防OOC/称呼规则） */}
            <details className="rounded-3xl p-6 md:p-8 group" style={{ background: '#fff', border: '1px solid rgba(8,9,9,.06)' }}>
              <summary className="cursor-pointer list-none flex items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
                <span>
                  <span className="block text-sm font-bold" style={soft}>深入了解 {c.name}</span>
                  <span className="block mt-1 text-xs" style={muted}>外貌、性格、日常、关系边界与对话规则</span>
                </span>
                <span className="shrink-0 text-xs font-bold group-open:hidden" style={{ color: '#6a4bd0' }}>展开详情 ↓</span>
                <span className="shrink-0 text-xs font-bold hidden group-open:inline" style={{ color: '#6a4bd0' }}>收起 ↑</span>
              </summary>
              <div className="space-y-6 mt-6">

              {/* 怎么认识的（初识来历） */}
              {c.howMet && (
                <div className="rounded-2xl p-4" style={{ background: '#ece8fa', border: '1px solid rgba(106,75,208,.14)' }}>
                  <div className="text-xs font-bold mb-1.5 flex items-center gap-1.5" style={{ color: '#5747a8' }}>
                    <AppIcon name="compass" size={14} /> 怎么认识的（初识来历）
                  </div>
                  <p className="text-sm leading-relaxed" style={soft}>
                    {c.howMet}
                  </p>
                </div>
              )}

              {/* 外貌与感官细节 */}
              <div className="rounded-2xl p-4" style={{ background: '#f6f4fc' }}>
                <div className="text-xs font-bold mb-1.5 flex items-center gap-1.5" style={{ color: '#5747a8' }}>
                  <AppIcon name="me" size={14} /> 外貌穿搭与感官细节
                </div>
                <p className="text-sm leading-relaxed" style={{ color: 'rgba(8,9,9,.78)' }}>
                  {c.appearance}
                </p>
              </div>

              {/* 性格反差三层 */}
              <div>
                <div className="text-xs font-bold mb-2.5" style={{ color: '#5747a8' }}>
                  性格底色与反差
                </div>
                <div className="grid sm:grid-cols-3 gap-3">
                  <div className="rounded-2xl p-4" style={{ background: '#f6f4fc' }}>
                    <div className="text-[11px] font-bold mb-1" style={{ color: '#8b84b8' }}>
                      外人眼里
                    </div>
                    <p className="text-xs leading-relaxed" style={soft}>
                      {c.personality.surface}
                    </p>
                  </div>
                  <div className="rounded-2xl p-4" style={{ background: '#f6f4fc' }}>
                    <div className="text-[11px] font-bold mb-1" style={{ color: '#8b84b8' }}>
                      私下真实
                    </div>
                    <p className="text-xs leading-relaxed" style={soft}>
                      {c.personality.inner}
                    </p>
                  </div>
                  <div className="rounded-2xl p-4" style={{ background: '#ece8fa' }}>
                    <div className="text-[11px] font-bold mb-1" style={{ color: '#5747a8' }}>
                      最戳反差
                    </div>
                    <p className="text-xs leading-relaxed font-medium" style={soft}>
                      {c.personality.contrast}
                    </p>
                  </div>
                </div>
              </div>

              {/* 日常习惯 3 条（作息 / 实验室或主场 / 等你下班买什么） */}
              {c.dailyHabits && (
                <div>
                  <div className="text-xs font-bold mb-2.5 flex items-center gap-1.5" style={{ color: '#5747a8' }}>
                    <AppIcon name="calendar" size={14} /> 日常习惯 3 条（作息 · 主场 · 等你下班）
                  </div>
                  <div className="grid sm:grid-cols-3 gap-3">
                    <div className="rounded-2xl p-4" style={{ background: '#f6f4fc' }}>
                      <div className="text-[11px] font-bold mb-1" style={{ color: '#6a4bd0' }}>
                        01 · 固定作息
                      </div>
                      <p className="text-xs leading-relaxed" style={soft}>
                        {c.dailyHabits.schedule}
                      </p>
                    </div>
                    <div className="rounded-2xl p-4" style={{ background: '#f6f4fc' }}>
                      <div className="text-[11px] font-bold mb-1" style={{ color: '#6a4bd0' }}>
                        02 · 实验室 / 主场
                      </div>
                      <p className="text-xs leading-relaxed" style={soft}>
                        {c.dailyHabits.workspace}
                      </p>
                    </div>
                    <div className="rounded-2xl p-4" style={{ background: '#f6f4fc' }}>
                      <div className="text-[11px] font-bold mb-1" style={{ color: '#6a4bd0' }}>
                        03 · 等你下班带什么
                      </div>
                      <p className="text-xs leading-relaxed" style={soft}>
                        {c.dailyHabits.waitingForYou}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 mt-3">
                    {c.personality.habits.map((h, i) => (
                      <span
                        key={i}
                        className="px-3 py-1.5 rounded-full text-xs font-medium"
                        style={{ background: '#f0eefa', color: '#4a4370' }}
                      >
                        · {h}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* 四维情绪反应 + 相处雷点 */}
              <div className="space-y-3">
                <div className="text-xs font-bold flex items-center gap-1.5" style={{ color: '#5747a8' }}>
                  <AppIcon name="smail" size={14} /> 四维情绪反应（开心 / 生气 / 委屈 / 吃醋）
                </div>
                {c.emotions ? (
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="rounded-2xl p-4" style={{ background: '#f6f4fc' }}>
                      <div className="text-xs font-bold mb-1.5" style={{ color: '#5747a8' }}>
                        开心时
                      </div>
                      <p className="text-xs leading-relaxed" style={soft}>
                        {c.emotions.happy}
                      </p>
                    </div>
                    <div className="rounded-2xl p-4" style={{ background: '#f6f4fc' }}>
                      <div className="text-xs font-bold mb-1.5" style={{ color: '#5747a8' }}>
                        生气时
                      </div>
                      <p className="text-xs leading-relaxed" style={soft}>
                        {c.emotions.angry}
                      </p>
                    </div>
                    <div className="rounded-2xl p-4" style={{ background: '#f6f4fc' }}>
                      <div className="text-xs font-bold mb-1.5" style={{ color: '#5747a8' }}>
                        委屈时
                      </div>
                      <p className="text-xs leading-relaxed" style={soft}>
                        {c.emotions.aggrieved}
                      </p>
                    </div>
                    <div className="rounded-2xl p-4" style={{ background: '#ece8fa' }}>
                      <div className="text-xs font-bold mb-1.5" style={{ color: '#5747a8' }}>
                        吃醋时
                      </div>
                      <p className="text-xs leading-relaxed" style={soft}>
                        {c.emotions.jealous}
                      </p>
                    </div>
                  </div>
                ) : null}

                <div
                  className="rounded-2xl p-4"
                  style={{ background: '#fff5f7', border: '1px solid rgba(225,29,72,.12)' }}
                >
                  <div className="text-xs font-bold mb-1 text-rose-600">相处雷点 / 红线</div>
                  <p className="text-xs leading-relaxed text-rose-950/80">{c.relationship.boundary}</p>
                </div>
              </div>

              {/* 专属记忆点 + 朋友/家人（防干聊剧情燃料） */}
              {(c.memories?.length > 0 || c.socialCircle?.length > 0) && (
                <div className="grid sm:grid-cols-2 gap-3">
                  {c.memories?.length > 0 && (
                    <div className="rounded-2xl p-4 space-y-2.5" style={{ background: '#f6f4fc' }}>
                      <div className="text-xs font-bold flex items-center gap-1.5" style={{ color: '#5747a8' }}>
                        <AppIcon name="collection" size={14} /> 专属记忆点（记得你的小事）
                      </div>
                      <ul className="space-y-2">
                        {c.memories.map((m, i) => (
                          <li key={i} className="text-xs leading-relaxed rounded-xl bg-white p-3" style={soft}>
                            <span className="font-bold text-plum mr-1.5">0{i + 1}</span>
                            {m}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {c.socialCircle?.length > 0 && (
                    <div className="rounded-2xl p-4 space-y-2.5" style={{ background: '#f6f4fc' }}>
                      <div className="text-xs font-bold flex items-center gap-1.5" style={{ color: '#5747a8' }}>
                        <AppIcon name="personal" size={14} /> 朋友 / 家人（剧情燃料防干聊）
                      </div>
                      <div className="space-y-2">
                        {c.socialCircle.map((p, i) => (
                          <div key={i} className="rounded-xl bg-white p-3 space-y-1">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-bold" style={soft}>{p.name}</span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold" style={{ background: '#ece8fa', color: '#5747a8' }}>
                                {p.relation}
                              </span>
                            </div>
                            <p className="text-xs leading-relaxed" style={muted}>{p.note}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 称呼变化规则 + 防代打/防OOC 对话规则 + 深层底色 */}
              <div className="rounded-2xl p-4 md:p-5 space-y-4" style={{ background: '#f6f4fc' }}>
                {c.callChangeRule && (
                  <div className="rounded-xl bg-white p-3.5 border border-black/[0.05]">
                    <div className="text-xs font-bold mb-1 flex items-center gap-1.5" style={{ color: '#5747a8' }}>
                      <AppIcon name="chat" size={13} /> 称呼变化触发规则（什么时候叫{c.callShort || '专属称呼'} / 什么时候直呼名字）
                    </div>
                    <p className="text-xs leading-relaxed" style={soft}>{c.callChangeRule}</p>
                  </div>
                )}

                <div>
                  <div className="text-xs font-bold mb-2 flex items-center gap-1.5" style={{ color: '#5747a8' }}>
                    <AppIcon name="lock" size={13} /> 内置防崩对话规则（防代打 · 防 OOC 软占有边界）
                  </div>
                  <div className="space-y-2">
                    {c.antiPuppetRule && (
                      <div className="rounded-xl bg-white p-3 text-xs leading-relaxed border border-plum/15" style={soft}>
                        <span className="inline-block px-2 py-0.5 rounded-md bg-obsidian text-white text-[10px] font-bold mr-2">
                          防代打铁律
                        </span>
                        {c.antiPuppetRule}
                      </div>
                    )}
                    {c.antiOocRule && (
                      <div className="rounded-xl bg-white p-3 text-xs leading-relaxed border border-plum/15" style={soft}>
                        <span className="inline-block px-2 py-0.5 rounded-md bg-plum text-white text-[10px] font-bold mr-2">
                          防 OOC 边界
                        </span>
                        {c.antiOocRule}
                      </div>
                    )}
                    <div className="rounded-xl bg-white p-3 text-xs leading-relaxed border border-plum/20" style={soft}>
                      <span className="inline-block px-2 py-0.5 rounded-md bg-[#ece8fa] text-[#5747a8] text-[10px] font-bold mr-2">
                        视角锁定与输出铁律
                      </span>
                      顶部已强制绑定 AI=「{c.name}（我）」、用户=「你」，严禁角色反转（如替用户喊“{c.name}，你……”）或第三人称小说腔；输出严格按 [环境：…] / （动作） / 独立原话 三层分行（已写入导出 Prompt）。
                    </div>
                    <ul className="space-y-1.5 pt-1">
                      {c.rules
                        .filter(r => !r.startsWith('防代打铁律') && !r.startsWith('防 OOC 软占有边界') && !r.startsWith('称呼变化触发规则'))
                        .map((r, i) => (
                          <li key={i} className="text-xs flex items-start gap-2" style={{ color: 'rgba(8,9,9,.78)' }}>
                            <span className="font-bold" style={{ color: '#6a4bd0' }}>
                              0{i + 1}
                            </span>
                            <span>{r}</span>
                          </li>
                        ))}
                    </ul>
                  </div>
                </div>

                <div className="pt-3 border-t" style={{ borderColor: 'rgba(8,9,9,.06)' }}>
                  <div className="text-xs font-bold mb-1" style={{ color: '#5747a8' }}>
                    深层底色（为什么偏爱你）
                  </div>
                  <p className="text-xs leading-relaxed" style={{ color: 'rgba(8,9,9,.72)' }}>
                    {c.deepProfile}
                  </p>
                </div>
              </div>
              </div>
            </details>

            {/* 4. 多场景台词示例 */}
            <section className="rounded-3xl p-6 md:p-7" style={{ background: '#fff', border: '1px solid rgba(8,9,9,.06)' }}>
              <div className="text-xs font-bold tracking-widest mb-4" style={{ color: '#8b84b8' }}>
                多场景对话语气示例
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                {c.quotes.map((q, i) => (
                  <div key={i} className="rounded-2xl p-4" style={{ background: '#f6f4fc' }}>
                    <div className="text-[11px] font-bold mb-1.5" style={{ color: '#6a4bd0' }}>
                      {q.scene}
                    </div>
                    <p className="text-xs leading-relaxed" style={soft}>
                      “{q.line}”
                    </p>
                  </div>
                ))}
              </div>
            </section>

            {/* 4.5 MCP 成就图鉴（仅外部 Agent 自主解锁，不可手动点亮） */}
            {c.achievements?.length > 0 && (
              <section className="rounded-3xl p-6 md:p-7" style={{ background: '#fff', border: '1px solid rgba(8,9,9,.06)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div className="inline-flex items-center gap-2 text-xs font-bold tracking-widest" style={{ color: '#8b84b8' }}>
                    <AppIcon name="koubei" size={14} style={{ color: '#6a4bd0' }} /> MCP 成就图鉴 · 心动定格
                  </div>
                  <span
                    className="px-2.5 py-1 rounded-full text-[11px] font-semibold inline-flex items-center gap-1"
                    style={{ background: '#f6f4fc', color: '#5747a8' }}
                  >
                    <AppIcon name="lock" size={11} />
                    仅外部 Agent 自主解锁，不可手动点亮
                  </span>
                </div>
                <p className="text-xs mb-4" style={muted}>
                  在接入 MCP / Skill 的客户端中与 {c.name} 深度对话，当你的回应真正打动角色或触发剧本结局时，Agent 会自主调用
                  <code className="mx-1 px-1.5 py-0.5 rounded bg-surface text-[11px] text-plum">unlock_achievement</code>
                  永久封存心动原话与内心独白。
                </p>

                <div className="space-y-3">
                  {c.achievements.map(ach => (
                    <div
                      key={ach.id}
                      className="rounded-2xl p-4 transition"
                      style={
                        ach.unlocked
                          ? { background: '#f6f4fc', border: '1px solid rgba(106,75,208,.22)' }
                          : { background: '#faf9fd', border: '1px dashed rgba(8,9,9,.12)' }
                      }
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="min-w-[44px] min-h-[44px] rounded-xl grid place-items-center shrink-0"
                            style={
                              ach.unlocked
                                ? { background: '#6a4bd0', color: '#fff' }
                                : { background: '#ece8fa', color: '#8b84b8' }
                            }
                          >
                            <AppIcon name={ach.unlocked ? 'selected' : 'lock'} size={14} />
                          </span>
                          <div>
                            <div className="text-sm font-bold" style={ach.unlocked ? soft : muted}>
                              {ach.title}
                            </div>
                            <div className="text-[11px]" style={muted}>
                              {ach.unlocked ? `${ach.unlockedAt} · 由 ${ach.client} 自主触发` : '未解锁 · 达成后由 Agent 自动写入'}
                            </div>
                          </div>
                        </div>
                        <span
                          className="px-2.5 py-1 rounded-full text-[10px] font-bold tracking-wider"
                          style={
                            ach.unlocked
                              ? { background: '#080909', color: '#fff' }
                              : { background: '#ece8fa', color: '#5747a8' }
                          }
                        >
                          {ach.rarity}
                        </span>
                      </div>

                      {ach.unlocked ? (
                        <div className="mt-3 space-y-2">
                          <div className="rounded-xl p-3 bg-white text-xs leading-relaxed" style={soft}>
                            <span className="text-[10px] font-bold text-plum block mb-0.5">触发当场原话</span>
                            {ach.quote}
                          </div>
                          {ach.monologue && (
                            <div className="rounded-xl px-3 py-2 text-xs leading-relaxed" style={{ background: '#ece8fa', color: '#4a4370' }}>
                              {ach.monologue}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="mt-2.5 text-xs leading-relaxed pl-9" style={muted}>
                          解锁线索：{ach.condition}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* 4.8 配套情绪表情包（供 Agent 调用 / 打包下载） */}
            {c.stickers?.length > 0 && (
              <section className="rounded-3xl p-6 md:p-7" style={{ background: '#fff', border: '1px solid rgba(8,9,9,.06)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div className="inline-flex items-center gap-2 text-xs font-bold tracking-widest" style={{ color: '#8b84b8' }}>
                    <AppIcon name="picture" size={14} style={{ color: '#6a4bd0' }} /> 配套情绪表情包 · {c.stickers.length} 枚
                  </div>
                  <button
                    type="button"
                    onClick={downloadStickers}
                    className="px-3 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition"
                    style={
                      stickerDownloaded
                        ? { background: '#6a4bd0', color: '#fff' }
                        : { background: '#f0eefa', color: '#080909' }
                    }
                  >
                    <AppIcon name={stickerDownloaded ? 'selected' : 'downland'} size={13} />
                    {stickerDownloaded ? '下载功能暂未接入' : '下载表情包'}
                  </button>
                </div>
                <p className="text-xs mb-4" style={muted}>
                    支持 MCP 的客户端会自动调用 <code className="px-1.5 py-0.5 rounded bg-surface text-[11px] text-plum">get_sticker</code> 按心情发图；你常用的 AI 工具也可打包下载后手动发送。
                </p>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {c.stickers.map(st => (
                    <div
                      key={st.id}
                      className="rounded-2xl p-3.5 flex flex-col items-center text-center"
                      style={{ background: '#f6f4fc', border: '1px solid rgba(8,9,9,.05)' }}
                    >
                      <div
                        className="w-12 h-12 rounded-2xl grid place-items-center text-white font-black relative mb-2.5 shadow-sm"
                        style={{ background: c.grad }}
                      >
                        <span className="text-base">{c.name.slice(0, 1)}</span>
                        <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-white text-plum grid place-items-center shadow">
                          <AppIcon name={STICKER_ICON[st.mood] || 'smail'} size={11} />
                        </span>
                      </div>
                      <div className="text-xs font-bold" style={soft}>
                        {st.label}
                      </div>
                      <div className="text-[11px] mt-1 leading-snug" style={muted}>
                        {st.caption}
                      </div>
                      <span className="mt-2 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white text-obsidian/50">
                        mood: {st.mood}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* 5. 完整设定预览 + 主操作 */}
            <section className="rounded-3xl p-6 md:p-7" style={{ background: '#fff', border: '1px solid rgba(8,9,9,.06)' }}>
              <div className="mb-4 rounded-2xl bg-[#f6f4fc] p-3" aria-label="带走前变量替换">
                <label className="block text-xs font-bold mb-2">我的身份牌<select className="mt-1 min-h-[44px] w-full rounded-xl border bg-white px-3" value={selectedUserPersonaId} onChange={event => { manuallyClearedUserPersona.current = !event.target.value; setSelectedUserPersonaId(event.target.value) }}><option value="">不使用身份牌</option>{userPersonas.map(item => <option key={item.id} value={item.id}>{item.name}{item.isDefault ? ' · 默认' : ''}</option>)}</select></label>
                <div className="text-xs font-bold mb-2">带走前变量替换</div>
                <div className="grid gap-2 sm:grid-cols-3">{[['user', '你的名字'], ['call', '希望他怎么叫你'], ['stage', '当前关系阶段']].map(([key, label]) => <label key={key} className="text-xs">{label} <input className="mt-1 min-h-[44px] w-full rounded-lg border p-2" value={promptVariables[key]} onChange={event => setPromptVariables(prev => ({ ...prev, [key]: event.target.value }))} placeholder={`{{${key}}}`} /></label>)}</div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2"><label className="text-xs"><input type="checkbox" checked={includeExportAid} onChange={event => setIncludeExportAid(event.target.checked)} /> 导出时附带开场建议与 OOC 急救指令</label><button type="button" className="min-h-[44px] rounded-lg border border-black/10 bg-white px-3 py-1.5 text-xs font-medium" onClick={() => setPromptVariables({ user: '', call: '', stage: '' })}>还原默认</button></div>
              </div>
              <div className="mb-4 rounded-2xl bg-[#f6f4fc] p-4 text-xs space-y-3">
                <div className="font-bold">挂载资产</div>
                <div>世界书：{lorebooks.length ? lorebooks.map(book => <span key={book.id} className="mr-2 inline-flex items-center gap-1">{book.title || book.name || '世界书'}<button type="button" className="min-h-[44px] text-plum underline" onClick={async () => { try { const data = await exportLorebookFromApi(book.id); downloadJsonFile(`${book.title || book.name || '世界书'}.json`, data) } catch { downloadJsonFile(`${book.title || book.name || '世界书'}.json`, buildStandaloneLorebookJson(book)) } }}>导出</button></span>) : '无'}</div>
                <div>规则书：{rulebooks.length ? rulebooks.map(book => book.name || book.title).join('、') : '无'}</div>
                <div>生成参数建议：{c.generationHints ? [['temperature', 'temperature'], ['topP', 'top_p'], ['replyLength', '回复长度'], ['burstMode', '连发模式'], ['notes', '备注']].filter(([key]) => c.generationHints[key] !== undefined && c.generationHints[key] !== '').map(([key, label]) => `${label} ${c.generationHints[key]}`).join(' · ') || '无' : '无'}</div>
              </div>
              {isBackendAuthor && <div className="mb-4 rounded-2xl bg-[#f6f4fc] p-4 text-xs"><div className="font-bold">版本快照与回滚</div><button type="button" disabled={versionBusy} className="min-h-[44px] text-plum underline" onClick={async () => { setVersionBusy(true); try { await createPersonaVersion(c.id, {}); const data = await listPersonaVersions(c.id); setVersions(Array.isArray(data) ? data : data?.items || data?.versions || []) } catch (error) { notify({ kind: 'error', message: error.message }) } finally { setVersionBusy(false) } }}>保存当前版本快照</button>{versions.map(item => <div key={item.version || item.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-2"><span>版本 {item.version || item.id}</span><button type="button" disabled={versionBusy} className="min-h-[44px] text-plum underline" onClick={async () => { setVersionBusy(true); try { await rollbackPersonaVersion(c.id, item.version || item.id); await fetchPersonaDetailFromApi(c.id); refreshView(); notify({ kind: 'success', message: '已回滚版本' }) } catch (error) { notify({ kind: 'error', message: error.message }) } finally { setVersionBusy(false) } }}>回滚到此版本</button></div>)}</div>}
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="text-xs font-bold tracking-widest" style={{ color: '#8b84b8' }}>
                    带走开聊 · 完整设定卡
                  </div>
                  <span
                    className="px-2.5 py-0.5 rounded-full text-[11px] font-bold"
                    style={{ background: '#f6f4fc', color: '#5747a8' }}
                    title={`非空白字符 ${promptStats.compactChars} 字 · ${promptStats.lines} 行`}
                  >
                    {promptStats.chars} 字 · ~{promptStats.estimatedTokens} tokens
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPrompt(v => !v)}
                  className="text-xs font-bold text-plum hover:opacity-80"
                >
                  {showPrompt ? '收起完整设定 ▲' : '展开查看完整人设 Prompt ▼'}
                </button>
              </div>

              {/* 防崩规则实时开关 */}
              <div
                className="mb-4 rounded-2xl p-3.5 space-y-2.5"
                style={{ background: '#f6f4fc', border: '1px solid rgba(106,75,208,.12)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold" style={soft}>
                    防崩规则实时开关（即时改写下方 Prompt 与导出内容）
                  </span>
                  <button
                    type="button"
                    onClick={() => setRuleToggles(DEFAULT_RULE_TOGGLES)}
                    className="text-[11px] font-semibold text-plum hover:opacity-80"
                  >
                    恢复默认全开
                  </button>
                </div>
                <div className="grid sm:grid-cols-2 gap-2">
                  {RULE_TOGGLE_OPTIONS.map(opt => {
                    const active = Boolean(ruleToggles[opt.key])
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setRuleToggles(prev => ({ ...prev, [opt.key]: !prev[opt.key] }))
                        }
                        className="min-h-[44px] rounded-xl px-3 py-2 text-left transition flex items-start justify-between gap-2"
                        style={
                          active
                            ? { background: '#fff', border: '1px solid rgba(106,75,208,.28)', color: '#080909' }
                            : { background: 'rgba(255,255,255,.55)', border: '1px solid rgba(8,9,9,.08)', color: 'rgba(8,9,9,.55)' }
                        }
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold flex items-center gap-1.5">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ background: active ? '#6a4bd0' : 'rgba(8,9,9,.25)' }}
                            />
                            {opt.label}
                          </div>
                          <div className="text-[10px] mt-0.5 leading-snug" style={muted}>
                            {opt.hint}
                          </div>
                        </div>
                        <span
                          className="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0"
                          style={
                            active
                              ? { background: '#ece8fa', color: '#5747a8' }
                              : { background: 'rgba(8,9,9,.06)', color: 'rgba(8,9,9,.5)' }
                          }
                        >
                          {active ? '开启' : '放开'}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <AnimatePresence>
                {showPrompt && (
                  <motion.pre
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="mb-4 rounded-2xl p-4 text-xs leading-relaxed whitespace-pre-wrap overflow-hidden font-sans"
                    style={{ background: '#f6f4fc', color: 'rgba(8,9,9,.8)', border: '1px solid rgba(8,9,9,.07)' }}
                  >
                    {fullPrompt}
                  </motion.pre>
                )}
              </AnimatePresence>

              <div className="grid sm:grid-cols-2 gap-3">
                <button
                  onClick={copy}
                  className="py-4 rounded-2xl text-white font-bold inline-flex items-center justify-center gap-2 transition hover:opacity-90"
                  style={{ background: '#080909' }}
                >
                  {copied ? (
                    <>
                      <AppIcon name="selected" size={18} />
                      已复制完整人设
                    </>
                  ) : (
                    <>
                      <AppIcon name="content" size={18} />
                      复制完整设定去聊
                    </>
                  )}
                </button>
                <button
                  onClick={() => setShowMcpModal(true)}
                  className="py-4 rounded-2xl font-bold inline-flex items-center justify-center gap-2 transition hover:opacity-85"
                  style={{ background: '#ece8fa', color: '#5747a8', border: '1px solid rgba(106,75,208,.18)' }}
                >
                  <AppIcon name="link" size={18} />
                  接入 MCP / Skill
                </button>
              </div>

              <div className="grid sm:grid-cols-3 gap-3 mt-3">
                <button
                  onClick={startChat}
                  className="py-3.5 rounded-2xl font-bold inline-flex items-center justify-center gap-2 transition hover:opacity-90"
                  style={{ background: '#6a4bd0', color: '#fff' }}
                >
                  <AppIcon name="chat" size={18} /> 先试聊两句（试聊窗口）
                </button>
                <button
                  type="button"
                  onClick={handleExportSillyTavernV2}
                  className="py-3.5 rounded-2xl font-bold inline-flex items-center justify-center gap-2 transition hover:opacity-85"
                  style={{ background: '#f6f4fc', color: '#5747a8', border: '1px solid rgba(106,75,208,.18)' }}
                  title="导出标准 SillyTavern Character Card V2 JSON（自动剔除私人记忆）"
                >
                  <AppIcon name={exportedV2 ? 'selected' : 'downland'} size={17} />
                  {exportedV2 ? '已导出 V2 角色卡' : '导出 SillyTavern V2'}
                </button>
                <button
                  onClick={() => setShowEmergency(v => !v)}
                  className="py-3.5 rounded-2xl font-bold inline-flex items-center justify-center gap-2 transition hover:opacity-80"
                  style={{ background: '#f6f4fc', color: '#080909', border: '1px solid rgba(8,9,9,.08)' }}
                >
                  <AppIcon name="warn" size={18} />
                  聊崩急救句
                </button>
              </div>

              <AnimatePresence>
                {showEmergency && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 6 }}
                    className="mt-3 rounded-2xl p-4 text-xs leading-relaxed flex items-start justify-between gap-3"
                    style={{ background: '#ece8fa', color: '#080909' }}
                  >
                    <div className="flex-1">
                      <div className="font-bold text-plum mb-1.5">一键拉回人设急救句（{activePos.label}）</div>
                      <FormattedChatContent text={activePos.emergency} compact />
                    </div>
                    <button
                      onClick={() => copyText(activePos.emergency)}
                      className="px-3 py-1.5 rounded-full bg-white text-obsidian font-bold shrink-0"
                    >
                      复制
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence>
                {copied && (
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    className="mt-4 rounded-2xl p-4"
                    style={{ background: '#f6f4fc' }}
                  >
                    <div className="font-bold text-sm mb-2" style={soft}>
                      复制好了，3 步就能开聊
                    </div>
                    <div className="space-y-1.5">
                      {['打开你常用的 AI 聊天工具', '粘贴刚才复制的完整人设 Prompt', '发第一句消息就能按当前站位进入剧情'].map((s, i) => (
                        <div key={i} className="flex items-center gap-2.5 text-xs" style={muted}>
                          <span
                            className="w-5 h-5 rounded-full grid place-items-center text-[11px] font-bold"
                            style={{ background: '#ece8fa', color: '#5747a8' }}
                          >
                            {i + 1}
                          </span>
                          {s}
                        </div>
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* 故事开端建议 + OOC 纠偏指令 */}
              <div className="mt-5 pt-5 border-t space-y-4" style={{ borderColor: 'rgba(8,9,9,.06)' }}>
                {storyStarters.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold" style={soft}>
                        故事开端建议 · 一键复制直接开聊
                      </span>
                      <span className="text-[11px]" style={muted}>
                        {storyStarters.length} 条切入点
                      </span>
                    </div>
                    <div className="space-y-2">
                      {storyStarters.map((starter, idx) => (
                        <div
                          key={idx}
                          className="rounded-2xl p-3 flex items-start justify-between gap-3"
                          style={{ background: '#f6f4fc', border: '1px solid rgba(8,9,9,.05)' }}
                        >
                          <p className="text-xs leading-relaxed flex-1" style={soft}>
                            {starter}
                          </p>
                          <button
                            type="button"
                            onClick={() => handleCopyStarter(starter, idx)}
                            className="min-h-[44px] px-3 py-1.5 rounded-xl bg-white text-xs font-bold text-plum border border-black/[0.06] shrink-0 inline-flex items-center gap-1"
                          >
                            <AppIcon name={copiedStarterIdx === idx ? 'selected' : 'content'} size={12} />
                            {copiedStarterIdx === idx ? '已复制' : '复制开端'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <details className="rounded-2xl p-3.5" style={{ background: '#faf9fd', border: '1px solid rgba(8,9,9,.06)' }}>
                  <summary className="cursor-pointer text-xs font-bold flex items-center justify-between gap-2 min-h-[44px]" style={soft}>
                    <span>OOC 防崩纠偏快捷指令（{OOC_COMMANDS.length} 条 · 一键发给外部 AI 拉回状态）</span>
                    <span className="text-[11px] font-semibold text-plum">展开指令</span>
                  </summary>
                  <div className="mt-3 space-y-2">
                    {OOC_COMMANDS.map(cmd => (
                      <div
                        key={cmd.id}
                        className="rounded-xl p-3 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                        style={{ border: '1px solid rgba(8,9,9,.06)' }}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold" style={soft}>{cmd.title}</div>
                          <div className="text-[11px] mt-0.5" style={muted}>{cmd.desc}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopyOoc(cmd)}
                          className="min-h-[44px] px-3.5 py-1.5 rounded-xl text-xs font-bold shrink-0 inline-flex items-center justify-center gap-1"
                          style={
                            copiedOocId === cmd.id
                              ? { background: '#6a4bd0', color: '#fff' }
                              : { background: '#ece8fa', color: '#5747a8' }
                          }
                        >
                          <AppIcon name={copiedOocId === cmd.id ? 'selected' : 'content'} size={12} />
                          {copiedOocId === cmd.id ? '已复制指令' : '复制纠偏指令'}
                        </button>
                      </div>
                    ))}
                  </div>
                </details>
              </div>
            </section>

            {/* 6. 记忆 */}
            <section className="rounded-3xl p-6 md:p-7 space-y-3" style={{ background: '#fff', border: '1px solid rgba(8,9,9,.06)' }}>
              <label className="flex min-h-[44px] items-center gap-2 text-xs"><input type="checkbox" checked={includeExpired} onChange={event => setIncludeExpired(event.target.checked)} />含已过期情景记忆</label>
              <button type="button" className="min-h-[44px] w-full rounded-2xl bg-[#6a4bd0] px-4 text-white font-bold" onClick={() => downloadJsonFile(`${c.name || c.id}-portable-pack.json`, buildPortableExportPack(c, { prompt: fullPrompt, activePos, variables: promptVariables, userPersona: selectedUserPersona, lorebooks, rulebooks, generationHints: c.generationHints, layeredMemories: persistedMemories, includeExpired, today }))}>下载完整带走包 JSON</button>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold inline-flex items-center gap-2" style={soft}>
                  <AppIcon name="collection" size={16} style={{ color: '#6a4bd0' }} />
                  他记得你 / 下次接着聊
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold" style={{ background: '#ece8fa', color: '#5747a8' }}>
                    已同步 {persistedMemories.length} 条私人记忆
                  </span>
                  <Link
                    to={`/app/mine/bond/${c.id}#memories`}
                    className="text-xs font-bold text-plum hover:underline"
                  >
                    管理私人记忆 ({persistedMemories.length}) →
                  </Link>
                </div>
              </div>
              {persistedMemories.length > 0 && (
                <div className="rounded-2xl p-3 space-y-1.5" style={{ background: '#f6f4fc', border: '1px solid rgba(8,9,9,.05)' }}>
                  <div className="text-[11px] font-bold" style={muted}>
                    最近私人记忆（仅本人可见，导出 SillyTavern V2 时会自动隔离，仅在下方合并复制时带入）
                  </div>
                  {persistedMemories.slice(0, 3).map(item => (
                    <div key={item.id} className="text-xs leading-relaxed truncate" style={soft}>
                      • {item.content}
                    </div>
                  ))}
                </div>
              )}
              <textarea
                value={memory}
                onChange={e => setMemory(e.target.value)}
                placeholder="临时再补一件事（例如：昨晚约好周末去吃火锅、你最近胃不舒服），点击下方按钮会和已同步的私人记忆一起合并带走……"
                className="w-full h-20 rounded-2xl p-3 text-sm resize-none outline-none"
                style={{ background: '#f6f4fc', border: '1px solid rgba(8,9,9,.08)', color: '#080909' }}
              />
              <button
                onClick={copyWithMemory}
                className="w-full py-2.5 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1"
                style={{ background: '#f0eefa', color: '#080909' }}
              >
                <AppIcon name={copiedAll ? 'selected' : 'folder'} size={13} />
                {copiedAll
                  ? `已复制「设定 + 站位 + ${persistedMemories.length} 条记忆」合并包`
                  : `一键复制「设定 + 站位 + 已存记忆（${persistedMemories.length} 条）」合并包`}
              </button>
            </section>

            {/* 7. 口碑 + 分享 */}
            <section className="rounded-3xl p-6 md:p-7" style={{ background: '#fff', border: '1px solid rgba(8,9,9,.06)' }}>
              <div className="font-bold mb-4" style={soft}>
                试聊过的人怎么说
              </div>
              <div className="flex flex-wrap gap-2">
                {['人设稳', '很黏人', '台词戳', '不跑偏', '好上手', '会吃醋', '有分寸'].map(t => {
                  const on = selTag.includes(t)
                  return (
                    <button
                      key={t}
                      onClick={() => setSelTag(on ? selTag.filter(x => x !== t) : [...selTag, t])}
                      className="px-3.5 py-1.5 rounded-full text-xs font-semibold transition inline-flex items-center gap-1"
                      style={on ? { background: '#080909', color: '#fff' } : { background: '#f0eefa', color: 'rgba(8,9,9,.6)' }}
                    >
                      {on && <AppIcon name="selected" size={11} />}
                      {t}
                    </button>
                  )
                })}
              </div>
              {shortCodeHint && <p role="status" className="mt-3 text-sm text-rose-600 select-text">{shortCodeHint}</p>}
              <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={copyShortCode}
                  className="py-3 rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 transition hover:opacity-90"
                  style={{ background: '#f0eefa', color: '#080909' }}
                >
                  <AppIcon name={shortCodeCopied ? 'selected' : 'send'} size={15} />
                  {shortCodeCopied ? `已复制短码 ${getShortCode(c)}` : '分享短码'}
                </button>
                <button
                  type="button"
                  onClick={() => setPosterOpen(true)}
                  className="min-h-[44px] py-3 rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 transition hover:opacity-90"
                  style={{ background: '#080909', color: '#fff' }}
                >
                  <AppIcon name="picture" size={15} />
                  生成分享海报
                </button>
                <button
                  type="button"
                  data-testid="detail-report-button"
                  onClick={() => setShowReportModal(true)}
                  className="min-h-[44px] py-3 rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-2 transition hover:opacity-85"
                  style={{ background: '#faf9fd', color: 'rgba(8,9,9,.65)', border: '1px solid rgba(8,9,9,.08)' }}
                >
                  <AppIcon name="warn" size={15} />
                  举报角色
                </button>
              </div>
            </section>

            <div className="pt-2 text-center">
              <Link to="/app?tab=square" className="inline-flex items-center gap-1 text-sm font-semibold" style={{ color: '#6a4bd0' }}>
                去广场投稿看更多角色 <AppIcon name="right" size={15} />
              </Link>
            </div>
          </div>
        </div>
        </div>
      </main>

      <SharePosterModal
        open={posterOpen}
        onClose={() => setPosterOpen(false)}
        initialTemplate="bond"
        character={c}
        bond={bond}
        schema={bondSchema}
        activeMemberName={selectedBondMember}
        achievement={firstUnlockedAch}
      />

      {/* MCP / Skill 接入弹窗 */}
      <AnimatePresence>
        {showMcpModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowMcpModal(false)}
            className="fixed inset-0 z-50 bg-black/45 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              onClick={e => e.stopPropagation()}
              className="w-full max-w-2xl bg-white rounded-3xl p-6 md:p-7 shadow-2xl border border-black/[0.08] max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-start justify-between gap-4 pb-4 border-b border-black/[0.06]">
                <div>
                  <div className="text-[11px] font-bold tracking-widest text-plum">CONNECTOR · MCP / SKILL</div>
                  <h2 className="text-xl font-black mt-0.5" style={soft}>
                    接入「{c.name}」外部 Agent 工具链
                  </h2>
                  <p className="text-xs mt-1" style={muted}>
                    授权外部 AI 读取私人记忆、自主解锁成就、按情绪调用表情包
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowMcpModal(false)}
                    className="min-w-[44px] min-h-[44px] rounded-full bg-surface grid place-items-center text-obsidian/60 hover:text-obsidian shrink-0"
                  aria-label="关闭"
                >
                  <AppIcon name="close_circle" size={18} />
                </button>
              </div>

              {/* Tab 切换 */}
              <div className="flex flex-wrap items-center justify-between gap-2 mt-4">
                <div className="inline-flex p-1 rounded-full bg-surface border border-black/[0.06]">
                  <button
                    type="button"
                    onClick={() => setMcpTab('mcp')}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition ${
                      mcpTab === 'mcp' ? 'bg-obsidian text-white' : 'text-obsidian/60 hover:text-obsidian'
                    }`}
                  >
                    远程 MCP JSON（支持 MCP 的客户端）
                  </button>
                  <button
                    type="button"
                    onClick={() => setMcpTab('skill')}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition ${
                      mcpTab === 'skill' ? 'bg-obsidian text-white' : 'text-obsidian/60 hover:text-obsidian'
                    }`}
                  >
                    Skill.md（IM Bot / OpenClaw）
                  </button>
                </div>
                <span className="text-[11px] font-mono text-obsidian/45">
                  Token: {liveMcpInfo?.tokenMasked || '—'}
                </span>
              </div>

              {/* 配置代码框 */}
              <pre
                className="mt-3 rounded-2xl p-4 text-xs leading-relaxed overflow-x-auto font-mono"
                style={{ background: '#f6f4fc', color: '#080909', border: '1px solid rgba(8,9,9,.07)' }}
              >
                {mcpTab === 'mcp' ? mcpJson : skillMd}
              </pre>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px]" style={muted}>
                  工具能力：get_persona_state · save_persona_memory · get_sticker · unlock_achievement
                </span>
                <div className="flex flex-wrap gap-2 justify-end">
                  <button
                    type="button"
                    onClick={copyWithMemory}
                    className="px-4 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 bg-lavender text-plum transition"
                  >
                    <AppIcon name={copiedAll ? 'selected' : 'content'} size={13} />
                    {copiedAll ? '已复制人设' : '复制完整人设'}
                  </button>
                  <button
                    type="button"
                    onClick={copyMcpPayload}
                    className="px-4 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 text-white transition"
                    style={{ background: mcpCopied ? '#6a4bd0' : '#080909' }}
                  >
                    <AppIcon name={mcpCopied ? 'selected' : 'content'} size={13} />
                    {mcpCopied ? '已复制配置' : '一键复制配置'}
                  </button>
                </div>
              </div>

              {/* 平台兼容性说明 */}
              <div className="mt-5 grid sm:grid-cols-2 gap-3">
                <div className="rounded-2xl p-3.5" style={{ background: '#f6f4fc' }}>
                  <div className="text-xs font-bold text-plum inline-flex items-center gap-1.5 mb-1">
                    <AppIcon name="selected" size={13} /> 支持 MCP 自主解锁与发表情包
                  </div>
                  <p className="text-[11px] leading-relaxed" style={muted}>
                    你常用的 AI 工具、支持 MCP 的客户端，或自建 Bot。
                  </p>
                </div>
                <div className="rounded-2xl p-3.5" style={{ background: '#faf9fd', border: '1px solid rgba(8,9,9,.07)' }}>
                  <div className="text-xs font-bold inline-flex items-center gap-1.5 mb-1" style={soft}>
                    <AppIcon name="warn" size={13} className="text-amber-500" /> 你常用的 AI 工具
                  </div>
                  <p className="text-[11px] leading-relaxed" style={muted}>
                    官方手机端暂不支持任意自定义远程 MCP；请直接「复制完整人设」+「打包下载表情包」开聊。
                  </p>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ReportModal
        open={showReportModal}
        onClose={() => setShowReportModal(false)}
        personaId={c.serverId || c.id}
        personaName={c.name}
      />
    </div>
  )
}
