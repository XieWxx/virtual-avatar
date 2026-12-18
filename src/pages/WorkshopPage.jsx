import React from 'react'
import { TAG_GROUPS } from '../data/tagCatalog'
import HumanVerification from '../components/HumanVerification'
import { useRequireAuth } from '../components/AuthDialog'
import { Link, useSearchParams } from 'react-router-dom'
import { AppShell, PageHead } from '../components'
import FormattedChatContent from '../components/FormattedChatContent'
import AppIcon from '../icons/AppIcon'
import CustomSelect from '../components/CustomSelect'
import {
  PERSONA_TYPES,
  TONE_FILTERS,
  WORLDVIEW_DETAILS,
  RELATIONSHIP_STAGES,
  SCALES,
  GROUP_COUNTS,
  ORIENTATIONS,
  PLAY_MODE_OPTIONS,
  PLAY_FLAVORS,
  DEFAULT_SCENARIO,
  DEFAULT_CAST,
  PRESET_BY_TYPE,
  buildPersonaPreview,
  createBlankCastMember,
  normalizeCastAge,
} from '../utils/workshopEngine'
import {
  compressImageFileToDataUrl,
  getPublishedPersonas,
  getLocalOwnerId,
  savePublishedPersona,
  uploadCoverViaApi,
  publishPersonaViaApi,
  workshopPreviewToCharacter,
} from '../utils/customPersonas'
import {
  BOND_METRIC_CATALOG,
  BOND_METRIC_GROUPS,
  normalizeBondMetricItem,
  suggestBondMetricsForConfig,
  BOND_EVENT_TYPES,
  createDefaultBondReactions,
  BOND_REACTION_PRESETS,
} from '../utils/userBonds'
import { validateBondReactionConsistency } from '../utils/bondRules'
import { STAGE_TEMPLATES } from '../data/stageTemplates'
import { ASSETS_UPDATED_EVENT, getStageTemplates, createStageTemplate, getLorebooks, getRulebooks, syncAllAssetsFromApi, validateRulebookViaApi } from '../utils/assets'
import { DEFAULT_GENERATION_HINTS, detectRuleConflicts } from '../utils/ruleConflict'

import {
  API_BOOTSTRAP_EVENT, getSessionKey, getSessionTag, PENDING_LOGOUT_KEY,
  SESSION_CHANGED_EVENT, SESSION_TOKEN_KEY, USER_INFO_KEY, getSessionToken,
  getAiStatus, generateWorkshopAssist, generateWorkshopImage,
} from '../utils/apiClient'

const IMAGE_STYLES = ['日系清透插画', '韩系半厚涂', '电影氛围肖像', '胶片颗粒光影', '柔和晚风色调']
const presetTags = type => type === '宿敌' || type === '搞笑' ? ['欢喜冤家', '外冷内热', '现代都市'] : type === '纯爱' ? ['温柔', '日常陪伴', '边界清晰'] : ['日常陪伴', '主动关怀', '现代都市']
const VariableChips = ({ onInsert }) => <div className="flex flex-wrap items-center gap-1 mt-1"><span className="text-[10px] text-obsidian/50">插入变量</span>{['user', 'call', 'char', 'stage'].map(key => <button key={key} type="button" onClick={() => onInsert(`{{${key}}}`)} className="rounded-full border border-plum/20 px-3 py-1.5 text-[10px] text-plum min-h-[44px]">{`{{${key}}}`}</button>)}</div>

const SAMPLE_COVERS = [
  { label: '暖光系', src: '/holo-pack/assets/characters/mochi.png' },
  { label: '酷感系', src: '/holo-pack/assets/characters/blaze.png' },
  { label: '智性系', src: '/holo-pack/assets/characters/saturn.png' },
  { label: '温柔系', src: '/holo-pack/assets/characters/helios.png' },
]

function validateReactionEntries(reactions, schema) {
  const allowed = new Set([...BOND_METRIC_CATALOG.map(m => m.key), ...(schema || []).map(m => m.key)])
  for (const [event, reaction] of Object.entries(reactions || {})) {
    const entries = event === 'keywords' ? Object.entries(reaction || {}).map(([word, config]) => [`keywords.${word}`, config]) : [[event, reaction]]
    for (const [entryName, entry] of entries) {
      if (event === 'keywords' && !entryName.slice('keywords.'.length).trim()) return '关键词不能为空。'
      for (const [key, value] of Object.entries(entry?.deltas || {})) {
        if (!allowed.has(key)) return `${entryName}.${key} 不是标准或角色自定义维度。`
        if (!Number.isInteger(Number(value)) || Number(value) < -30 || Number(value) > 30) return `${entryName}.${key} 增量必须是整数且在 [-30, 30] 内。`
      }
    }
  }
  return ''
}

const VALENCE_LABELS = { positive: '正向', negative: '负向', neutral: '中性', mixed: '混合' }
const metricLabel = key => [...BOND_METRIC_CATALOG, ...(BOND_METRIC_GROUPS.flatMap(group => group.items || []))].find(item => item.key === key)?.label || key
const metricKey = (value, metrics = []) => {
  const text = String(value || '').trim()
  return [...BOND_METRIC_CATALOG, ...metrics, ...(BOND_METRIC_GROUPS.flatMap(group => group.items || []))].find(item => item.key === text || item.label === text)?.key || text
}
const visibleDeltas = deltas => Object.entries(deltas || {}).map(([key, value]) => `${metricLabel(key)}:${value}`).join(', ')
function parseReactionDeltas(text, metrics) {
  const allowed = new Set([...BOND_METRIC_CATALOG.map(item => item.key), ...metrics.map(item => item.key)])
  const deltas = {}
  for (const part of text.split(/[,，]/).map(item => item.trim()).filter(Boolean)) {
    const match = part.match(/^([^:：]+)\s*[:：]\s*([+-]?\d+)$/)
    if (!match) return { error: `「${part}」格式应为「维度名:整数」，多项用逗号分隔。` }
    const key = metricKey(match[1], metrics)
    if (!allowed.has(key)) return { error: `「${match[1].trim()}」不是已配置的维度。` }
    const value = Number(match[2])
    if (value < -30 || value > 30) return { error: `「${match[1].trim()}」增量须在 -30 到 30 之间。` }
    deltas[key] = value
  }
  return { deltas }
}

export default function WorkshopPage() {
  const requireAuth = useRequireAuth()
  const editorOwnerRef = React.useRef(getLocalOwnerId() ?? getSessionTag())
  const editorSessionRef = React.useRef(getSessionKey())
  const editorTagRef = React.useRef(getSessionTag())
  const editorRevision = React.useRef(0)
  const renderedRevision = editorRevision.current
  const [playMode, setPlayMode] = React.useState('长期陪伴')
  const [playFlavor, setPlayFlavor] = React.useState(PLAY_FLAVORS['长期陪伴'][0].id)
  const [customFlavor, setCustomFlavor] = React.useState('')

  const [type, setType] = React.useState('年下')
  const [showCustomArchetype, setShowCustomArchetype] = React.useState(false)
  const [customArchetypeLabel, setCustomArchetypeLabel] = React.useState('')

  const [tones, setTones] = React.useState(PRESET_BY_TYPE['年下'].tones || [])
  const [showCustomTone, setShowCustomTone] = React.useState(false)
  const [customTone, setCustomTone] = React.useState('')

  const [worldview, setWorldview] = React.useState('现代都市')
  const [customWorldviewName, setCustomWorldviewName] = React.useState('')
  const [customWorldviewAncient, setCustomWorldviewAncient] = React.useState(false)
  const [showWorldviewDetailsEdit, setShowWorldviewDetailsEdit] = React.useState(false)
  const [customProps, setCustomProps] = React.useState('')
  const [customLanguageRule, setCustomLanguageRule] = React.useState('')

  const [subScene, setSubScene] = React.useState(WORLDVIEW_DETAILS[0].subScenes[0])
  const [customSubScene, setCustomSubScene] = React.useState('')

  const [relationshipStage, setRelationshipStage] = React.useState('热恋确认')
  const [customStageName, setCustomStageName] = React.useState('')
  const [customStageDesc, setCustomStageDesc] = React.useState('')

  const [scale, setScale] = React.useState('暧昧拉扯')
  const [showCustomScale, setShowCustomScale] = React.useState(false)
  const [customScaleNote, setCustomScaleNote] = React.useState('')

  const [clingy, setClingy] = React.useState(86)
  const [burst, setBurst] = React.useState(true)
  const [groupCount, setGroupCount] = React.useState(5)
  const [orientation, setOrientation] = React.useState(ORIENTATIONS[0])
  const [scenarioHook, setScenarioHook] = React.useState(DEFAULT_SCENARIO.hook)
  const [scenarioGoal, setScenarioGoal] = React.useState(DEFAULT_SCENARIO.goal)

  // 专属动态属性配置（创建期可加减与设初值，使用期锁定由外部 MCP 静默读写）
  const [bondMetrics, setBondMetrics] = React.useState(() =>
    suggestBondMetricsForConfig({ type: '年下', scale: '暧昧拉扯', relationshipStage: '热恋确认' }).map(normalizeBondMetricItem)
  )
  const [bondCustomized, setBondCustomized] = React.useState(false)
  const [customBondLabel, setCustomBondLabel] = React.useState('')
  const [customBondHint, setCustomBondHint] = React.useState('')
  const [customBondInit, setCustomBondInit] = React.useState(50)
  const [bondReactions, setBondReactions] = React.useState(() => createDefaultBondReactions())
  const [reactionEvent, setReactionEvent] = React.useState('insult')
  const [reactionDeltaDraft, setReactionDeltaDraft] = React.useState('')
  const [reactionDeltaError, setReactionDeltaError] = React.useState('')
  const [keywordWord, setKeywordWord] = React.useState('')
  const [keywordDeltaText, setKeywordDeltaText] = React.useState('亲密度:1')
  const [keywordNote, setKeywordNote] = React.useState('')
  React.useEffect(() => {
    setReactionDeltaDraft(visibleDeltas(bondReactions[reactionEvent]?.deltas))
    setReactionDeltaError('')
  }, [reactionEvent, bondReactions])

  // 5 项轻输入（空则使用该类型默认值实时预览）
  const [name, setName] = React.useState('')
  const [callYou, setCallYou] = React.useState('')
  const [relation, setRelation] = React.useState('')
  const [quote, setQuote] = React.useState('')
  const [extra, setExtra] = React.useState('')
  const [tags, setTags] = React.useState(() => presetTags('年下'))
  const [visibility, setVisibility] = React.useState('public')
  const [tagSearch, setTagSearch] = React.useState('')
  const [outfit, setOutfit] = React.useState('')
  const [cast, setCast] = React.useState(DEFAULT_CAST)
  const [coverImage, setCoverImage] = React.useState('')
  const [authorName, setAuthorName] = React.useState('我（工坊共创）')
  const [uploadingCover, setUploadingCover] = React.useState(false)
  const [uploadError, setUploadError] = React.useState('')
  const [publishedId, setPublishedId] = React.useState(null)

  // 单项微调状态（不重填 5 项，直接改完整档案的任一模块）
  const [sectionOverrides, setSectionOverrides] = React.useState({})
  const [editingSectionId, setEditingSectionId] = React.useState(null)
  const [draftText, setDraftText] = React.useState('')

  const [exampleDialogues, setExampleDialogues] = React.useState([])
  const [storyStarters, setStoryStarters] = React.useState([])
  const [aiStatus, setAiStatus] = React.useState({
    loaded: false,
    configured: true,
    textModels: ['agnes-3.0-pro', 'agnes-3.0-flash', 'agnes-2.5-flash'],
    imageModels: ['agnes-image-2.5-flash', 'agnes-image-2.1-flash'],
    defaultTextModel: 'agnes-3.0-flash',
    defaultImageModel: 'agnes-image-2.5-flash',
    defaultAvatarImageModel: 'agnes-image-2.1-flash',
  })
  const [aiTextModel, setAiTextModel] = React.useState('agnes-3.0-flash')
  const [aiTextMode, setAiTextMode] = React.useState('all')
  const [aiHint, setAiHint] = React.useState('')
  const [aiAssistBusy, setAiAssistBusy] = React.useState(false)
  const [aiTextError, setAiTextError] = React.useState('')
  const [aiTextSuccess, setAiTextSuccess] = React.useState('')
  const [aiImageKind, setAiImageKind] = React.useState('cover')
  const [aiImageModel, setAiImageModel] = React.useState('agnes-image-2.5-flash')
  const [imagePromptNote, setImagePromptNote] = React.useState('')
  const [imageStyles, setImageStyles] = React.useState([])
  const [aiImageBusy, setAiImageBusy] = React.useState(false)
  const [aiImageError, setAiImageError] = React.useState('')
  const [aiImageSuccess, setAiImageSuccess] = React.useState('')

  const [showDeep, setShowDeep] = React.useState(false)
  const [showAdvanced, setShowAdvanced] = React.useState(false)
  const [searchParams] = useSearchParams()
  const marketKind = searchParams.get('marketKind')
  const clonedId = searchParams.get('clonedId')
  const handledCloneRef = React.useRef(null)
  const [assets, setAssets] = React.useState(() => ({ stages: getStageTemplates(), lorebooks: getLorebooks(), rulebooks: getRulebooks() }))
  const [stageTemplateId, setStageTemplateId] = React.useState('')
  const [lorebookIds, setLorebookIds] = React.useState([])
  const [rulebookIds, setRulebookIds] = React.useState([])
  const [generationHints, setGenerationHints] = React.useState({ ...DEFAULT_GENERATION_HINTS })
  const [knownClues, setKnownClues] = React.useState(null)
  const [assetFeedback, setAssetFeedback] = React.useState('')
  React.useEffect(() => {
    const refresh = () => setAssets({ stages: getStageTemplates(), lorebooks: getLorebooks(), rulebooks: getRulebooks() })
    const sync = () => syncAllAssetsFromApi().then(refresh).catch(() => {})
    window.addEventListener(ASSETS_UPDATED_EVENT, refresh)
    window.addEventListener(SESSION_CHANGED_EVENT, sync)
    sync()
    return () => { window.removeEventListener(ASSETS_UPDATED_EVENT, refresh); window.removeEventListener(SESSION_CHANGED_EVENT, sync) }
  }, [])
  const [copied, setCopied] = React.useState(false)
  const [saved, setSaved] = React.useState(false)
  const [publishing, setPublishing] = React.useState(false)
  const [publishStatus, setPublishStatus] = React.useState(null)
  const [publishError, setPublishError] = React.useState('')
  const [generated, setGenerated] = React.useState(false)
  const [step, setStep] = React.useState(1)
  const [publishTurnstileToken, setPublishTurnstileToken] = React.useState('')
  const [publishChallengeKey, setPublishChallengeKey] = React.useState(0)
  const [validationAttempted, setValidationAttempted] = React.useState(false)
  const firstRequiredRef = React.useRef(null)
  const previewHeadingRef = React.useRef(null)

  const currentWorldviewObj = WORLDVIEW_DETAILS.find(w => w.id === worldview) || WORLDVIEW_DETAILS[0]
  const currentFlavors = PLAY_FLAVORS[playMode] || PLAY_FLAVORS['长期陪伴']

  React.useEffect(() => {
    if (step === 2) {
      previewHeadingRef.current?.scrollIntoView({ block: 'start' })
      previewHeadingRef.current?.focus()
    }
  }, [step])

  const applyPreset = (nextType, nextWorldview = worldview) => {
    const p = PRESET_BY_TYPE[nextType]
    const wvObj = WORLDVIEW_DETAILS.find(w => w.id === nextWorldview) || WORLDVIEW_DETAILS[0]
    const effectiveAncient = nextWorldview === '__custom__' ? customWorldviewAncient : wvObj.ancient
    const nextScale = nextType === '纯爱' ? '纯爱清水' : p.scale
    const nextStage = p.stage || '热恋确认'
    setType(nextType)
    setTags(presetTags(nextType))
    setShowCustomArchetype(false)
    setCustomArchetypeLabel('')
    setName(p.name)
    setCallYou(effectiveAncient ? '姑娘 / 师姐' : p.callYou)
    setRelation(p.relation)
    setQuote(p.quote)
    setExtra(p.extra)
    setOutfit(p.outfit || '')
    setBurst(p.burst)
    setClingy(p.clingy)
    setTones(p.tones || [])
    setCustomTone('')
    setShowCustomTone(false)
    setScale(nextScale)
    setRelationshipStage(nextStage)
    setCustomStageName('')
    setCustomStageDesc('')
    setBondMetrics(
      suggestBondMetricsForConfig({ type: nextType, scale: nextScale, relationshipStage: nextStage }).map(normalizeBondMetricItem)
    )
    setBondCustomized(false)
    setBondReactions(createDefaultBondReactions())
    setSectionOverrides({})
    setEditingSectionId(null)
    setExampleDialogues([])
    setStoryStarters([])
    setStageTemplateId('')
    setLorebookIds([])
    setRulebookIds([])
    setGenerationHints({ ...DEFAULT_GENERATION_HINTS })
    setKnownClues(null)
    setAssetFeedback('')
    setAiTextError('')
    setAiTextSuccess('')
    setAiImageError('')
    setAiImageSuccess('')
    setSaved(false)
    setPublishedId(null)
    setGenerated(false)
  }

  const syncEditorSession = () => {
    const session = getSessionKey()
    const tag = getSessionTag()
    const owner = getLocalOwnerId() ?? tag
    const sameOwner = editorOwnerRef.current === owner ||
      (tag !== 'guest' && (editorOwnerRef.current === tag || owner === tag))
    const sameSession = tag === editorTagRef.current && sameOwner
    // 若已确认身份的缓存暂时被清除，保留原归属供下一次确认比对。
    if (!sameSession || owner !== tag) editorOwnerRef.current = owner
    editorTagRef.current = tag
    editorSessionRef.current = session
    if (sameSession) return

    editorRevision.current += 1
    applyPreset('年下', '现代都市')
    setVisibility('public')
    setTagSearch('')
    setImageStyles([])
    setPlayMode('长期陪伴')
    setPlayFlavor(PLAY_FLAVORS['长期陪伴'][0].id)
    setCustomFlavor('')
    setWorldview('现代都市')
    setCustomWorldviewName('')
    setCustomWorldviewAncient(false)
    setShowWorldviewDetailsEdit(false)
    setCustomProps('')
    setCustomLanguageRule('')
    setSubScene(WORLDVIEW_DETAILS[0].subScenes[0])
    setCustomSubScene('')
    setShowCustomScale(false)
    setCustomScaleNote('')
    setGroupCount(5)
    setOrientation(ORIENTATIONS[0])
    setCast(DEFAULT_CAST)
    setScenarioHook(DEFAULT_SCENARIO.hook)
    setScenarioGoal(DEFAULT_SCENARIO.goal)
    setCustomBondLabel('')
    setCustomBondHint('')
    setCustomBondInit(50)
    setCoverImage('')
    setAuthorName('我（工坊共创）')
    setDraftText('')
    setExampleDialogues([])
    setStoryStarters([])
    setAiHint('')
    setImagePromptNote('')
    setAiAssistBusy(false)
    setAiImageBusy(false)
    setAiTextError('')
    setAiTextSuccess('')
    setAiImageError('')
    setAiImageSuccess('')
    setUploadingCover(false)
    setUploadError('')
    setCopied(false)
    setPublishing(false)
    setPublishStatus(null)
    setPublishError('账号会话已切换，已重置工坊为当前会话默认态，避免旧账号草稿误存')
  }

  const canWriteEditor = () => {
    syncEditorSession()
    return renderedRevision === editorRevision.current && getSessionKey() === editorSessionRef.current
  }

  React.useEffect(() => {
    const onStorage = event => {
      if ([SESSION_TOKEN_KEY, PENDING_LOGOUT_KEY, USER_INFO_KEY, null].includes(event.key)) syncEditorSession()
    }
    window.addEventListener(SESSION_CHANGED_EVENT, syncEditorSession)
    window.addEventListener(API_BOOTSTRAP_EVENT, syncEditorSession)
    window.addEventListener('storage', onStorage)
    syncEditorSession()
    return () => {
      window.removeEventListener(SESSION_CHANGED_EVENT, syncEditorSession)
      window.removeEventListener(API_BOOTSTRAP_EVENT, syncEditorSession)
      window.removeEventListener('storage', onStorage)
    }
    // 会话重置使用显式默认预设，独立于当前表单字段。
  }, [])

  React.useEffect(() => {
    let cancelled = false
    getAiStatus()
      .then(res => {
        if (cancelled || !res) return
        setAiStatus({
          loaded: true,
          configured: Boolean(res.configured),
          textModels: Array.isArray(res.textModels) && res.textModels.length ? res.textModels : ['agnes-3.0-pro', 'agnes-3.0-flash', 'agnes-2.5-flash'],
          imageModels: Array.isArray(res.imageModels) && res.imageModels.length ? res.imageModels : ['agnes-image-2.5-flash', 'agnes-image-2.1-flash'],
          defaultTextModel: res.defaultTextModel || 'agnes-3.0-flash',
          defaultImageModel: res.defaultImageModel || 'agnes-image-2.5-flash',
          defaultAvatarImageModel: res.defaultAvatarImageModel || 'agnes-image-2.1-flash',
        })
        if (res.defaultTextModel) setAiTextModel(res.defaultTextModel)
      })
      .catch(() => {
        if (!cancelled) setAiStatus(prev => ({ ...prev, loaded: true }))
      })
    return () => { cancelled = true }
  }, [])

  const handleScaleSelect = nextScale => {
    setScale(nextScale)
    if (!bondCustomized) {
      setBondMetrics(
        suggestBondMetricsForConfig({
          type,
          scale: nextScale,
          relationshipStage: relationshipStage === '__custom__' ? customStageName : relationshipStage,
        }).map(normalizeBondMetricItem)
      )
    }
    setSaved(false)
    setPublishedId(null)
  }

  const resetRecommendedBonds = () => {
    setBondMetrics(
      suggestBondMetricsForConfig({
        type,
        scale: type === '纯爱' ? '纯爱清水' : scale,
        relationshipStage: relationshipStage === '__custom__' ? customStageName : relationshipStage,
      }).map(normalizeBondMetricItem)
    )
    setBondCustomized(false)
    setSaved(false)
    setPublishedId(null)
  }

  const toggleBondMetric = catalogItem => {
    setBondMetrics(prev => {
      const exists = prev.some(m => m.key === catalogItem.key)
      if (exists) {
        if (prev.length <= 1) return prev
        return prev.filter(m => m.key !== catalogItem.key)
      }
      const defaultInitial =
        catalogItem.key === 'hate'
          ? 20
          : catalogItem.key === 'jealousy'
          ? 45
          : catalogItem.key === 'desire'
          ? 48
          : 60
      return [...prev, normalizeBondMetricItem({ key: catalogItem.key, initialValue: defaultInitial })]
    })
    setBondCustomized(true)
    setSaved(false)
    setPublishedId(null)
  }

  const updateBondMetricInitial = (key, value) => {
    const val = Math.max(0, Math.min(100, Number(value) || 0))
    setBondMetrics(prev => prev.map(m => (m.key === key ? { ...m, initialValue: val } : m)))
    setBondCustomized(true)
    setSaved(false)
    setPublishedId(null)
  }

  const addCustomBondMetric = () => {
    const label = customBondLabel.trim()
    if (!label) return
    const key = `custom_${Date.now().toString(36)}`
    const item = normalizeBondMetricItem({
      key,
      label,
      group: 'custom',
      hint: customBondHint.trim() || '创作者自定义关系属性（仅外部 MCP 静默读写）',
      initialValue: customBondInit,
      isCustom: true,
    })
    setBondMetrics(prev => [...prev, item])
    setCustomBondLabel('')
    setCustomBondHint('')
    setCustomBondInit(50)
    setBondCustomized(true)
    setSaved(false)
    setPublishedId(null)
  }

  const handlePlayModeChange = nextMode => {
    setPlayMode(nextMode)
    const firstFlavor = PLAY_FLAVORS[nextMode][0]
    setPlayFlavor(firstFlavor.id)
    if (nextMode === '短期剧本' && firstFlavor.hook) {
      setScenarioHook(firstFlavor.hook)
      setScenarioGoal(firstFlavor.goal)
    }
    setSaved(false)
    setPublishedId(null)
  }

  const handleFlavorSelect = f => {
    setPlayFlavor(f.id)
    if (playMode === '短期剧本' && f.hook) {
      setScenarioHook(f.hook)
      setScenarioGoal(f.goal)
    }
    setSaved(false)
    setPublishedId(null)
  }

  const toggleTone = t => {
    setTones(prev => {
      if (prev.includes(t)) return prev.filter(x => x !== t)
      if (prev.length >= 2) return [prev[1], t]
      return [...prev, t]
    })
    setSaved(false)
  }

  const handleWorldview = wId => {
    if (wId === '__custom__') {
      setWorldview('__custom__')
      setSubScene('__custom__')
      setSaved(false)
      return
    }
    const wvObj = WORLDVIEW_DETAILS.find(w => w.id === wId) || WORLDVIEW_DETAILS[0]
    setWorldview(wId)
    setSubScene(wvObj.subScenes[0])
    setCustomProps('')
    setCustomLanguageRule('')
    if (wvObj.ancient && (callYou === '姐姐' || callYou === '老铁 / 宝')) {
      setCallYou(wId === '东方仙侠' ? '师姐' : wId === '西幻异世' ? '阁下' : '姑娘')
    }
    setSaved(false)
  }

  const updateCast = (idx, field, val) => {
    setCast(prev => prev.map((item, i) => (i === idx ? { ...item, [field]: val } : item)))
    setSaved(false)
    setPublishedId(null)
  }

  const handleGroupCountPreset = n => {
    setGroupCount(n)
    setCast(prev => {
      if (prev.length === n) return prev
      if (prev.length > n) return prev.slice(0, n)
      const next = [...prev]
      while (next.length < n) {
        const def = DEFAULT_CAST[next.length]
        next.push(def ? { ...def } : createBlankCastMember(next.length))
      }
      return next
    })
    setSaved(false)
    setPublishedId(null)
  }

  const addCastMember = () => {
    if (cast.length >= 8) return
    setCast(prev => {
      const def = DEFAULT_CAST[prev.length]
      const next = [...prev, def ? { ...def } : createBlankCastMember(prev.length)]
      setGroupCount(next.length)
      return next
    })
    setSaved(false)
    setPublishedId(null)
  }

  const removeCastMember = idx => {
    if (cast.length <= 2) return
    setCast(prev => {
      const next = prev.filter((_, i) => i !== idx)
      setGroupCount(next.length)
      return next
    })
    setSaved(false)
    setPublishedId(null)
  }

  const handleCoverUpload = async e => {
    const file = e.target.files?.[0]
    if (!file || !canWriteEditor()) return
    const startKey = getSessionKey()
    const stillCurrent = () => startKey === getSessionKey() && canWriteEditor()
    setUploadError('')
    setUploadingCover(true)
    try {
      const { removePortraitBackground } = await import('../utils/removePortraitBackground')
      const cutout = await removePortraitBackground(file)
      if (!stillCurrent()) return
      // 只上传透明 PNG；抠图失败时保留之前的封面并给出错误。
      const url = await uploadCoverViaApi(cutout)
      if (!stillCurrent()) return
      setCoverImage(url)
      setPublishedId(null)
    } catch (err) {
      if (stillCurrent()) setUploadError(err?.message || '图片处理失败，请换一张图片试试')
    } finally {
      if (stillCurrent()) setUploadingCover(false)
      e.target.value = ''
    }
  }

  const preview = buildPersonaPreview({
    playMode,
    playFlavor,
    customFlavor,
    type,
    customArchetypeLabel,
    tones,
    customTone,
    worldview,
    customWorldviewName,
    customWorldviewAncient,
    customProps,
    customLanguageRule,
    subScene,
    customSubScene,
    relationshipStage,
    customStageName,
    customStageDesc,
    scale: type === '纯爱' ? '纯爱清水' : scale,
    customScaleNote,
    clingy,
    burst,
    groupCount: type === '群像' ? cast.length : groupCount,
    orientation,
    name,
    callYou,
    relation,
    quote,
    extra,
    outfit,
    cast,
    scenarioHook,
    scenarioGoal,
    sectionOverrides,
    bondReactions,
  })
  const selectedLorebooks = assets.lorebooks.filter(item => lorebookIds.includes(item.id))
  const selectedRulebooks = assets.rulebooks.filter(item => rulebookIds.includes(item.id))
  const ruleConflicts = detectRuleConflicts({ scale: type === '纯爱' ? '纯爱清水' : scale, extra, clingy, bondMetrics, bondReactions, rulebooks: selectedRulebooks })
  const currentKnownClues = knownClues ?? preview.scriptBriefing?.knownClues ?? []
  const selectStage = id => {
    const template = [...STAGE_TEMPLATES, ...assets.stages].find(item => item.id === id)
    setStageTemplateId(id)
    if (!id || !template) { setKnownClues(null); return }
    const propsList = template.content?.props ?? template.props ?? []
    const languageRuleVal = template.content?.languageRule ?? template.languageRule ?? ''
    const cluesVal = template.content?.knownClues ?? template.knownClues ?? []
    const matched = WORLDVIEW_DETAILS.find(item => item.label === template.worldview || item.id === template.worldview)
    setWorldview(matched?.id || '__custom__')
    setCustomWorldviewName(matched ? '' : template.worldview || '')
    setSubScene('__custom__')
    setCustomSubScene(template.subScene || '')
    setCustomProps(Array.isArray(propsList) ? propsList.join('、') : String(propsList))
    setCustomLanguageRule(languageRuleVal)
    setKnownClues(Array.isArray(cluesVal) ? cluesVal.map(item => ({ ...item })) : [])
    setSaved(false)
  }
  React.useEffect(() => {
    if (!marketKind || !clonedId) return
    const key = `${marketKind}:${clonedId}`
    if (handledCloneRef.current === key) return
    const collection = marketKind === 'stage_template' ? assets.stages : marketKind === 'lorebook' ? assets.lorebooks : marketKind === 'rulebook' ? assets.rulebooks : []
    const found = collection.find(item => String(item.id) === clonedId)
    if (!found) return
    handledCloneRef.current = key
    setShowAdvanced(true)
    if (marketKind === 'stage_template') selectStage(clonedId)
    if (marketKind === 'lorebook') { setLorebookIds(ids => ids.includes(clonedId) ? ids : [...ids, clonedId]); setSaved(false) }
    if (marketKind === 'rulebook') { setRulebookIds(ids => ids.includes(clonedId) ? ids : [...ids, clonedId]); setSaved(false) }
    setAssetFeedback(`已从公开市场导入并选中：${found.title || found.name}`)
  }, [assets, marketKind, clonedId])
  const saveStageTemplate = async () => {
    try {
      await createStageTemplate({ title: `${name.trim() || '我的'}舞台`, worldview: worldview === '__custom__' ? customWorldviewName : worldview, subScene: subScene === '__custom__' ? customSubScene : subScene, description: '', visibility: 'private', content: { props: customProps.split(/[、,，]/).map(item => item.trim()).filter(Boolean), languageRule: customLanguageRule, knownClues: currentKnownClues } })
      setAssets({ stages: getStageTemplates(), lorebooks: getLorebooks(), rulebooks: getRulebooks() })
      setAssetFeedback('舞台模板已保存。')
    } catch (error) { setAssetFeedback(error?.message || '保存舞台模板失败。') }
  }
  const revalidateRules = async () => {
    try {
      const result = await validateRulebookViaApi({ rulebooks: selectedRulebooks, scale: type === '纯爱' ? '纯爱清水' : scale, extra, clingy, bondMetrics, bondReactions })
      const errors = Array.isArray(result?.errors) ? result.errors : []
      const warnings = Array.isArray(result?.warnings) ? result.warnings : []
      const describe = item => typeof item === 'string' ? item : item?.message || String(item)
      setAssetFeedback([errors.length ? `服务端规则复检未通过：${errors.map(describe).join('；')}` : result?.ok ? '服务端规则复检通过（无冲突）。' : '服务端规则复检未通过。', warnings.length ? `提示：${warnings.map(describe).join('；')}` : ''].filter(Boolean).join(' '))
    } catch (error) { setAssetFeedback(error?.message || '服务端复检暂不可用。') }
  }

  const requiredFields = [
    ['角色名称', name], ['对你的称呼', callYou], ['关系定位', relation], ['代表台词', quote], ['边界 / 雷点', extra],
  ]
  const missingRequired = requiredFields.filter(([, value]) => !String(value || '').trim()).map(([label]) => label)
  React.useEffect(() => {
    setGenerated(false)
    setStep(1)
  }, [name, callYou, relation, quote, extra])
  const generateArchive = () => {
    setValidationAttempted(true)
    if (reactionDeltaError) setShowAdvanced(true)
    if (missingRequired.length) {
      setPublishError(`请先完整填写 5 项必要设定：还缺少 ${missingRequired.join('、')}。`)
      setGenerated(false)
      setStep(1)
      firstRequiredRef.current?.focus()
      return
    }
    setPublishError('')
    setGenerated(true)
    setStep(2)
  }

  const startEditSection = sec => {
    setEditingSectionId(sec.id)
    setDraftText(sec.content)
  }

  const saveEditSection = id => {
    setSectionOverrides(prev => ({ ...prev, [id]: draftText.trim() }))
    setEditingSectionId(null)
    setSaved(false)
  }

  const resetOneSection = id => {
    setSectionOverrides(prev => {
      const next = { ...prev }
      delete next[id]
      return next
    })
    setEditingSectionId(null)
    setSaved(false)
  }

  const resetAllSections = () => {
    setSectionOverrides({})
    setEditingSectionId(null)
    setSaved(false)
  }

  const copyPrompt = async () => {
    if (!generated || missingRequired.length) {
      setPublishError('请先完整填写 5 项必要设定，并显式点击「生成完整档案」后再复制。')
      return
    }
    try {
      await navigator.clipboard.writeText(preview.compiledPrompt)
    } catch {}
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  const handleAiImageKindChange = nextKind => {
    setAiImageKind(nextKind)
    setAiImageModel(
      nextKind === 'avatar'
        ? (aiStatus.defaultAvatarImageModel || 'agnes-image-2.1-flash')
        : (aiStatus.defaultImageModel || 'agnes-image-2.5-flash')
    )
    setAiImageError('')
    setAiImageSuccess('')
  }

  const ageCandidates = [preview?.age, ...(playMode === '群像' ? cast.map(member => member.age) : [])].map(Number)
  const safeAdultAge = Math.max(24, ageCandidates.find(age => Number.isFinite(age) && age >= 24) ?? 24)

  const buildAiPersonaContext = () => ({
    name: String(name || preview.effectiveName || '').trim(),
    age: safeAdultAge,
    category: preview.effectiveType || type,
    playMode,
    tagline: String(quote || preview.effectiveQuote || '').trim(),
    profession: String(relation || preview.effectiveRelation || '').trim(),
    personality: tones.length ? tones.join('、') : String(extra || preview.effectiveExtra || '').trim(),
    speechStyle: String(quote || preview.effectiveQuote || '').trim(),
    relationship: `${relationshipStage} · ${String(relation || preview.effectiveRelation || '').trim()}`,
    background: String(extra || preview.effectiveExtra || '').trim(),
    userCall: String(callYou || preview.effectiveCall || '').trim(),
    appearance: String(outfit || extra || '').trim(),
  })

  const formatAiError = (err, fallback) => {
    if (err?.code === 'AI_NOT_CONFIGURED' || err?.status === 503) {
      setAiStatus(prev => ({ ...prev, loaded: true, configured: false }))
      return '服务端暂未启用 AI 生成服务，请稍后再试或继续手动编辑。'
    }
    if (err?.status === 422 && Array.isArray(err?.details) && err.details.length) {
      return `内容风控拦截：${err.details.join('；')}`
    }
    return err?.message || fallback
  }

  const handleAiTextAssist = async (modeOverride = null) => {
    if (!canWriteEditor() || aiAssistBusy) return
    const startKey = getSessionKey()
    const stillCurrent = () => startKey === getSessionKey() && canWriteEditor()
    const targetMode = modeOverride || aiTextMode
    setAiTextError('')
    setAiTextSuccess('')
    setAiAssistBusy(true)
    try {
      const res = await generateWorkshopAssist({
        model: aiTextModel,
        mode: targetMode,
        age: safeAdultAge,
        hint: aiHint.trim(),
        persona: buildAiPersonaContext(),
      })
      if (!stillCurrent()) return
      if (Array.isArray(res?.dialogues) && res.dialogues.length) {
        setExampleDialogues(res.dialogues)
      }
      if (Array.isArray(res?.openers) && res.openers.length) {
        setStoryStarters(res.openers)
      }
      setSaved(false)
      setPublishedId(null)
      setAiTextSuccess(`已使用 ${res?.model || aiTextModel} 生成建议，可在下方直接修改或增删。`)
    } catch (err) {
      if (!stillCurrent()) return
      setAiTextError(formatAiError(err, 'AI 生成建议失败，请稍后重试。'))
    } finally {
      if (stillCurrent()) setAiAssistBusy(false)
    }
  }

  const handleAiImageGenerate = async () => {
    if (!canWriteEditor() || aiImageBusy) return
    const startKey = getSessionKey()
    const stillCurrent = () => startKey === getSessionKey() && canWriteEditor()
    const ratio = aiImageKind === 'avatar' ? '1:1' : '3:4'
    const size = aiImageKind === 'avatar' ? '1K' : '2K'
    setAiImageError('')
    setAiImageSuccess('')
    setAiImageBusy(true)
    try {
      const res = await generateWorkshopImage({
        kind: aiImageKind,
        model: aiImageModel,
        ratio,
        size,
        age: safeAdultAge,
        prompt: [...imageStyles, imagePromptNote.trim()].filter(Boolean).join('，'),
        persona: buildAiPersonaContext(),
      })
      if (!stillCurrent()) return
      if (res?.url) {
        setCoverImage(res.url)
        setPublishedId(null)
        setSaved(false)
        setAiImageSuccess(`已生成${aiImageKind === 'avatar' ? '肖像头像' : '封面立绘'}（${ratio} · ${size}）并填入封面预览。`)
      } else {
        setAiImageError('未获取到生成的图片地址，请重试。')
      }
    } catch (err) {
      if (!stillCurrent()) return
      setAiImageError(formatAiError(err, 'AI 生图失败，请调整描述后重试。'))
    } finally {
      if (stillCurrent()) setAiImageBusy(false)
    }
  }

  const updateDialogueItem = (index, field, value) => {
    setExampleDialogues(prev => prev.map((item, i) => (i === index ? { ...item, [field]: value } : item)))
    setSaved(false)
    setPublishedId(null)
  }

  const addDialogueItem = () => {
    setExampleDialogues(prev => (prev.length >= 6 ? prev : [...prev, { user: '', ai: '' }]))
    setSaved(false)
    setPublishedId(null)
  }

  const removeDialogueItem = index => {
    setExampleDialogues(prev => prev.filter((_, i) => i !== index))
    setSaved(false)
    setPublishedId(null)
  }

  const updateStarterItem = (index, value) => {
    setStoryStarters(prev => prev.map((item, i) => (i === index ? value : item)))
    setSaved(false)
    setPublishedId(null)
  }

  const addStarterItem = () => {
    setStoryStarters(prev => (prev.length >= 6 ? prev : [...prev, '']))
    setSaved(false)
    setPublishedId(null)
  }

  const removeStarterItem = index => {
    setStoryStarters(prev => prev.filter((_, i) => i !== index))
    setSaved(false)
    setPublishedId(null)
  }

  const buildCurrentPersona = () =>
    workshopPreviewToCharacter(
      {
        type,
        playMode,
        worldview,
        subScene,
        relationshipStage,
        scale: type === '纯爱' ? '纯爱清水' : scale,
        clingy,
        burst,
        name,
        callYou,
        relation,
        quote,
        extra,
        outfit,
        orientation,
        cast,
        coverImage,
        authorName,
        tags,
        visibility,
        scenarioHook,
        scenarioGoal,
        bondMetrics,
        bondReactions,
        stageTemplateId,
        lorebookIds, lorebooks: selectedLorebooks, attachedLorebooks: selectedLorebooks,
        rulebookIds, rulebooks: selectedRulebooks, attachedRulebooks: selectedRulebooks,
        generationHints,
        scriptBriefing: { ...preview.scriptBriefing, knownClues: currentKnownClues },
        exampleDialogues: exampleDialogues
          .map(d => ({ user: String(d?.user || '').trim(), ai: String(d?.ai || '').trim() }))
          .filter(d => d.user && d.ai),
        storyStarters: storyStarters.map(s => String(s || '').trim()).filter(Boolean),
      },
      { ...preview, scriptBriefing: { ...preview.scriptBriefing, knownClues: currentKnownClues } },
      publishedId
    )

  const persistCurrentPersona = () => {
    if (!canWriteEditor()) return null
    const persona = buildCurrentPersona()
    const existing = getPublishedPersonas().find(item => item.id === persona.id)
    const stored = existing?.auditStatus && existing.auditStatus !== 'local_only'
      ? savePublishedPersona({ ...existing, ...persona, auditStatus: existing.auditStatus })
      : savePublishedPersona({ ...persona, auditStatus: 'local_only' })
    if (stored) setPublishedId(stored.id)
    return stored
  }

  const saveCard = () => {
    if (!canWriteEditor()) return
    if (!generated || missingRequired.length) {
      setPublishError('请先完整填写 5 项必要设定，并显式点击「生成完整档案」后再保存。')
      return
    }
    setPublishError('')
    setPublishStatus(null)
    if (!persistCurrentPersona()) {
      setSaved(false)
      setPublishError('无法写入本地草稿，请检查浏览器存储空间。')
      return
    }
    setSaved(true)
    setTimeout(() => { if (canWriteEditor()) setSaved(false) }, 2600)
  }

  /**
   * 发布到广场：在线时走服务端（机审 + 审核状态），离线时静默回退为本地保存。
   */
  const publishCard = async () => {
    if (!canWriteEditor()) return
    if (ruleConflicts.errors.length) { setPublishError(`规则冲突：${ruleConflicts.errors.join('；')}`); return }
    const startKey = getSessionKey()
    const stillCurrent = () => canWriteEditor() && startKey === getSessionKey()
    if (!generated || missingRequired.length) {
      setPublishError('请先完整填写 5 项必要设定，并显式点击「生成完整档案」后再发布。')
      return
    }
    if (!getSessionToken()) {
      requireAuth?.({
        actionLabel: '发布角色到广场',
        contextKey: '/app/workshop',
        resume: () => publishCard(),
      })
      return
    }
    if (!publishTurnstileToken) { setPublishError('请先完成人机验证，再发布到广场。'); return }
    setPublishError('')
    setPublishStatus(null)
    setPublishing(true)
    const persona = buildCurrentPersona()
    const reactionWarnings = validateBondReactionConsistency(persona)
    const reactionError = validateReactionEntries(persona.bondReactions, persona.bondSchema)
    if (reactionError) {
      setPublishing(false)
      setPublishError(`反应表校验失败：${reactionError}`)
      return
    }
    if (reactionWarnings.length) {
      setPublishing(false)
      setPublishError(`人设文本与反应表存在一致性提示：${reactionWarnings.join('；')}`)
      return
    }
    try {
      const result = await publishPersonaViaApi(persona, {
        isEdit: Boolean(publishedId && String(publishedId).startsWith('user_')),
        turnstileToken: publishTurnstileToken,
      })
      if (!stillCurrent()) return
      setPublishedId(result.persona?.id || persona.id)
      if (result.offline) {
        setPublishStatus({
          type: 'info',
          text: '当前后端不可达，已保存到本地。恢复连接后可再次发布到广场。',
        })
      } else if (result.auditStatus === 'approved') {
        setPublishStatus({
          type: 'success',
          text: `已上架广场${result.shortCode ? ` · 短码 ${result.shortCode}` : ''}`,
        })
      } else {
        setPublishStatus({
          type: 'pending',
          text: `已提交审核（${result.auditStatus === 'pending_review' ? '待运营审核' : result.auditStatus}）${
            result.shortCode ? ` · 短码 ${result.shortCode}` : ''
          }，过审后自动进入广场。`,
        })
      }
      setSaved(true)
      setTimeout(() => { if (canWriteEditor()) setSaved(false) }, 2600)
    } catch (err) {
      if (!stillCurrent()) return
      const reasons = Array.isArray(err?.details) ? err.details : []
      const reasonText = reasons.length ? reasons.join('；') : err?.message || '发布失败，请稍后重试'
      setPublishError(
        err?.status === 422
          ? `机审未通过：${reasonText}`
          : err?.status === 429
            ? `操作过于频繁：${reasonText}`
            : `发布失败：${reasonText}`
      )
    } finally {
      setPublishChallengeKey(v => v + 1)
      setPublishTurnstileToken('')
      if (canWriteEditor()) setPublishing(false)
    }
  }

  const editedCount = Object.keys(sectionOverrides).length

  const inputCls =
    'w-full rounded-2xl bg-surface border border-black/[0.08] px-4 py-3 text-sm text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35 transition'

  const renderAiTextAssistCard = ({ compact = false } = {}) => (
    <section className="min-w-0 rounded-2xl bg-surface/80 border border-plum/15 p-4 md:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 break-words">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-plum">
            <AppIcon name="smail" size={14} />
            AI 创作助手 · 示例对话与故事开端建议
          </div>
          <p className="text-[11px] text-obsidian/55 mt-1">
            根据当前人设语气、称呼与关系自动生成 3 组示例对话和 3 条开场白，生成后可逐条微调或增删，随作品一同发布。
          </p>
        </div>
        {aiStatus.loaded && !aiStatus.configured && (
          <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200/70">
            服务端 AI 暂未启用（可手动填写）
          </span>
        )}
      </div>

      <div className={`grid grid-cols-1 ${compact ? 'sm:grid-cols-2' : 'xl:grid-cols-[minmax(0,180px)_minmax(0,180px)_minmax(0,1fr)]'} gap-2.5 items-end`}>
        <label className="block min-w-0 text-[11px] font-bold text-obsidian/65">
          文本模型
          <select
            value={aiTextModel}
            onChange={e => setAiTextModel(e.target.value)}
            disabled={aiAssistBusy}
            aria-label="选择 AI 文本模型"
            className="mt-1 w-full min-h-[44px] rounded-xl bg-white border border-black/[0.08] px-3 py-2 text-xs font-semibold text-obsidian outline-none focus:border-plum"
          >
            {aiStatus.textModels.map(m => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </label>

        <label className="block min-w-0 text-[11px] font-bold text-obsidian/65">
          生成内容
          <select
            value={aiTextMode}
            onChange={e => setAiTextMode(e.target.value)}
            disabled={aiAssistBusy}
            aria-label="选择生成范围"
            className="mt-1 w-full min-h-[44px] rounded-xl bg-white border border-black/[0.08] px-3 py-2 text-xs font-semibold text-obsidian outline-none focus:border-plum"
          >
            <option value="all">示例对话 + 开端（各 3 条）</option>
            <option value="dialogues">仅生成 3 组示例对话</option>
            <option value="openers">仅生成 3 条故事开端</option>
          </select>
        </label>

        <label className={`block min-w-0 text-[11px] font-bold text-obsidian/65 ${compact ? 'sm:col-span-2' : ''}`}>
          补充氛围 / 剧情方向（可选）
          <input
            value={aiHint}
            onChange={e => setAiHint(e.target.value)}
            disabled={aiAssistBusy}
            maxLength={240}
            placeholder="例如：雨夜加班后顺路接你、嘴硬但偷偷给你留热饮"
            className="mt-1 w-full min-h-[44px] rounded-xl bg-white border border-black/[0.08] px-3 py-2 text-xs font-normal text-obsidian outline-none focus:border-plum"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => handleAiTextAssist()}
          disabled={aiAssistBusy || (aiStatus.loaded && !aiStatus.configured)}
          className="btn-primary min-h-[44px] px-4 py-2 text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <AppIcon name="refresh" size={13} />
          {aiAssistBusy ? '正在生成人设对话…' : '一键 AI 生成'}
        </button>
        <button
          type="button"
          onClick={addDialogueItem}
          disabled={exampleDialogues.length >= 6}
          className="btn-ghost min-h-[44px] px-3.5 py-2 text-xs inline-flex items-center gap-1 disabled:opacity-50"
        >
          <AppIcon name="add" size={12} /> 手动加一组对话
        </button>
        <button
          type="button"
          onClick={addStarterItem}
          disabled={storyStarters.length >= 6}
          className="btn-ghost min-h-[44px] px-3.5 py-2 text-xs inline-flex items-center gap-1 disabled:opacity-50"
        >
          <AppIcon name="add" size={12} /> 手动加一条开端
        </button>
      </div>

      {aiTextError && (
        <div role="alert" className="break-words rounded-xl bg-rose-50 border border-rose-200/70 p-3 text-xs text-rose-700">
          {aiTextError}
        </div>
      )}
      {aiTextSuccess && (
        <div className="break-words rounded-xl bg-lavender/75 border border-plum/15 p-3 text-xs text-plum font-medium">
          {aiTextSuccess}
        </div>
      )}

      {(exampleDialogues.length > 0 || storyStarters.length > 0) && (
        <div className="grid grid-cols-1 gap-4 pt-2 border-t border-black/[0.06]">
          {exampleDialogues.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-obsidian">示例对话（{exampleDialogues.length} 组 · 可直接编辑）</span>
                <button
                  type="button"
                  onClick={() => handleAiTextAssist('dialogues')}
                  disabled={aiAssistBusy || (aiStatus.loaded && !aiStatus.configured)}
                  className="text-[11px] font-semibold text-plum hover:opacity-80 disabled:opacity-50"
                >
                  仅换一批对话
                </button>
              </div>
              {exampleDialogues.map((dlg, idx) => (
                <div key={idx} className="rounded-xl bg-white border border-black/[0.06] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-lavender text-plum">
                      示例 #{idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeDialogueItem(idx)}
                      className="text-[11px] font-semibold text-rose-500 hover:text-rose-600 inline-flex items-center gap-1"
                    >
                      <AppIcon name="delete" size={11} /> 移除
                    </button>
                  </div>
                  <input
                    value={dlg.user || ''}
                    onChange={e => updateDialogueItem(idx, 'user', e.target.value)}
                    placeholder="你说的话（如：今天累坏了，懒得做饭）"
                    className="w-full rounded-lg bg-surface border border-black/[0.06] px-3 py-2 text-xs text-obsidian outline-none focus:border-plum"
                  />
                  <textarea
                    value={dlg.ai || ''}
                    onChange={e => updateDialogueItem(idx, 'ai', e.target.value)}
                    rows={2}
                    placeholder="角色贴合人设的回复"
                    className="w-full rounded-lg bg-surface border border-black/[0.06] px-3 py-2 text-xs text-obsidian outline-none focus:border-plum resize-y"
                  />
                </div>
              ))}
            </div>
          )}

          {storyStarters.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-obsidian">故事开端建议（{storyStarters.length} 条 · 可直接编辑）</span>
                <button
                  type="button"
                  onClick={() => handleAiTextAssist('openers')}
                  disabled={aiAssistBusy || (aiStatus.loaded && !aiStatus.configured)}
                  className="text-[11px] font-semibold text-plum hover:opacity-80 disabled:opacity-50"
                >
                  仅换一批开端
                </button>
              </div>
              {storyStarters.map((starter, idx) => (
                <div key={idx} className="flex items-start gap-2 rounded-xl bg-white border border-black/[0.06] p-2.5">
                  <span className="mt-2 px-2 py-0.5 rounded-full bg-surface text-[10px] font-bold text-obsidian/65 shrink-0">
                    #{idx + 1}
                  </span>
                  <textarea
                    value={starter}
                    onChange={e => updateStarterItem(idx, e.target.value)}
                    rows={2}
                    placeholder="输入一条可直接发出开聊的故事开端…"
                    className="flex-1 min-w-0 rounded-lg bg-surface border border-black/[0.06] px-3 py-2 text-xs text-obsidian outline-none focus:border-plum resize-y"
                  />
                  <button
                    type="button"
                    onClick={() => removeStarterItem(idx)}
                    aria-label={`移除第 ${idx + 1} 条开端`}
                    className="mt-1 px-2.5 py-2 rounded-lg text-[11px] font-semibold text-rose-500 hover:bg-rose-50 shrink-0"
                  >
                    <AppIcon name="delete" size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )

  return (
    <AppShell>
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-3 [&_button]:min-h-[44px]">
        <PageHead
          title="创作工坊"
          subtitle="两步完成：快速设定 → 预览与保存"
        />
        <nav aria-label="创作步骤" className="mb-5 flex flex-wrap items-center gap-2 rounded-2xl bg-white border border-black/[0.06] p-2 text-sm font-bold">
          <span aria-current={step === 1 ? 'step' : undefined} className={`min-h-[44px] inline-flex items-center px-3 rounded-xl ${step === 1 ? 'bg-obsidian text-white' : 'text-obsidian/50'}`}>1 快速设定</span>
          <span className="text-obsidian/30">→</span>
          <span aria-current={step === 2 ? 'step' : undefined} className={`min-h-[44px] inline-flex items-center px-3 rounded-xl ${step === 2 ? 'bg-obsidian text-white' : 'text-obsidian/50'}`}>2 完整档案与发布</span>
        </nav>
        <div className="pb-2 md:pb-5 flex items-center gap-2">
          <button
            onClick={() => applyPreset(type, worldview)}
            className="btn-ghost px-4 py-2 text-xs inline-flex items-center gap-1.5"
          >
            <AppIcon name="refresh" size={14} />
            重置当前类型示例
          </button>
        </div>
      </div>

      {aiStatus.loaded && !aiStatus.configured && (
        <div className="w-full mb-4">
          <div className="rounded-2xl bg-amber-50/90 border border-amber-200/80 px-4 py-3 text-xs text-amber-800 flex flex-wrap items-center justify-between gap-2">
            <span>当前服务端暂未启用 AI 辅助生成与生图服务，不影响正常手动创作、本地保存与发布。</span>
          </div>
        </div>
      )}

      {step === 1 && <div className="w-full max-w-[896px] mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
      <div className="min-w-0 space-y-6">
          {/* 用户只需填 5 项 */}
          <section className="bg-white rounded-[20px] sm:rounded-[24px] p-5 sm:p-6 lg:p-7 border border-black/[0.06] min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
              <div>
                <div className="text-[11px] font-bold tracking-widest text-[#8b84b8]">五项核心设定</div>
                <h2 className="text-lg font-bold text-obsidian mt-0.5">
                  {type === '群像' ? `只需填 5 项（含 ${cast.length} 位独立称呼/关系卡）` : '只需填这 5 项，系统自动展开约 2000 字'}
                </h2>
              </div>
              <span className="text-xs text-plum font-semibold bg-lavender px-3 py-1 rounded-full">
                {generated ? `已生成 ${preview.archiveCharCount.toLocaleString()} 字完整档案` : '填写 5 项后点击下方生成'}
              </span>
            </div>

            {type === '群像' ? (
              <div className="space-y-4">
                <div className="text-sm font-bold text-plum">已完成 {5 - missingRequired.length}/5</div>
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-obsidian/70 mb-1.5">
                      ① {preview.isAncient ? '宗门 / 府邸舞台' : '合租 / 场景舞台'}
                    </label>
                    <input value={name} onChange={e => setName(e.target.value)} className={inputCls} placeholder="如：栖霞小院合租企划" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-obsidian/70 mb-1.5">
                      ② 默认兜底称呼（某角色留空时使用）
                    </label>
                    <input value={callYou} onChange={e => setCallYou(e.target.value)} className={inputCls} placeholder="如：小满 / 小师妹" />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-obsidian/70 mb-1.5">③ 群像关系总纲（系统自动展开关系网）</label>
                  <input value={relation} onChange={e => setRelation(e.target.value)} className={inputCls} placeholder="一句话说清这群人和你的关系" />
                </div>

                <div>
                  <label className="block text-xs font-bold text-obsidian/70 mb-1.5">④ 同框开场 / 防串话底线</label>
                  <input value={extra} onChange={e => setExtra(e.target.value)} className={inputCls} placeholder="如：严禁互相抢话、保持各自口吻" />
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                    <div>
                      <label className="text-xs font-bold text-obsidian/70">⑤ 群像角色卡并列（可独立调整对你的称呼、关系与标签）</label>
                      <div className="text-[11px] text-obsidian/45">每个角色对你的称呼和关系会自动写入顶部锁定指令与剧本杀关系图谱</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-plum font-semibold">{cast.length} 张角色卡</span>
                      <button
                        type="button"
                        onClick={addCastMember}
                        disabled={cast.length >= 8}
                        className="px-2.5 py-1 rounded-full bg-lavender text-plum text-[11px] font-bold hover:opacity-85 disabled:opacity-40 inline-flex items-center gap-1 transition"
                      >
                        <AppIcon name="add" size={11} /> 添加角色
                      </button>
                    </div>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    {cast.map((m, idx) => (
                      <div key={m.id || idx} className="rounded-2xl bg-surface p-3.5 border border-black/[0.06] space-y-2">
                        <div className="flex items-center gap-2">
                          <span className="w-5 h-5 rounded-full bg-obsidian text-white text-[10px] font-bold grid place-items-center shrink-0">
                            {idx + 1}
                          </span>
                          <input
                            value={m.name}
                            onChange={e => updateCast(idx, 'name', e.target.value)}
                            placeholder={`角色 ${idx + 1} 名字`}
                            aria-label={`群像角色 ${idx + 1} 名字`}
                            className="w-full bg-white rounded-xl border border-black/[0.07] px-3 py-1.5 text-xs font-bold text-obsidian outline-none focus:border-plum/50"
                          />
                          {cast.length > 2 && (
                            <button
                              type="button"
                              onClick={() => removeCastMember(idx)}
                              aria-label={`删除角色 ${m.name || idx + 1}`}
                              title="移除该角色卡"
                              className="min-w-[44px] min-h-[44px] rounded-xl bg-white border border-black/[0.07] text-obsidian/45 hover:text-rose-600 hover:border-rose-200 grid place-items-center shrink-0 transition"
                            >
                              <AppIcon name="delete" size={12} />
                            </button>
                          )}
                        </div>
                        <label className="flex items-center gap-2 text-[10px] font-bold text-obsidian/50">
                          年龄
                          <input
                            type="number"
                            min="24"
                            max="120"
                            step="1"
                            value={m.age ?? 24}
                            onChange={e => updateCast(idx, 'age', e.target.value)}
                            onBlur={e => updateCast(idx, 'age', normalizeCastAge(e.target.value))}
                            aria-label={`角色 ${idx + 1} 年龄`}
                            className="w-20 bg-white rounded-xl border border-black/[0.07] px-2.5 py-1.5 text-xs text-obsidian outline-none focus:border-plum/50"
                          />
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <div className="text-[10px] font-bold text-obsidian/50 mb-1">对你的称呼</div>
                            <input
                              value={m.callYou || ''}
                              onChange={e => updateCast(idx, 'callYou', e.target.value)}
                              placeholder="如：姐姐 / 小朋友"
                              aria-label={`角色 ${idx + 1} 对你的称呼`}
                              className="w-full bg-white rounded-xl border border-black/[0.07] px-2.5 py-1.5 text-xs text-plum font-semibold outline-none focus:border-plum/50"
                            />
                          </div>
                          <div>
                            <div className="text-[10px] font-bold text-obsidian/50 mb-1">与你的关系</div>
                            <input
                              value={m.relation || ''}
                              onChange={e => updateCast(idx, 'relation', e.target.value)}
                              placeholder="如：傲娇年下 / 死对头"
                              aria-label={`角色 ${idx + 1} 与你的关系`}
                              className="w-full bg-white rounded-xl border border-black/[0.07] px-2.5 py-1.5 text-xs text-obsidian outline-none focus:border-plum/50"
                            />
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-bold text-obsidian/50 mb-1">性格与分工标签</div>
                          <input
                            value={m.tag}
                            onChange={e => updateCast(idx, 'tag', e.target.value)}
                            placeholder="一句话性格/反差标签"
                            aria-label={`角色 ${idx + 1} 性格标签`}
                            className="w-full bg-white rounded-xl border border-black/[0.07] px-3 py-1.5 text-xs text-obsidian/80 outline-none focus:border-plum/50"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-obsidian/70 mb-1.5">
                      ① {preview.isAncient ? '身份等级与名号' : type === '女性' ? '她是谁 / 昵称' : '他是谁 / 昵称'}
                    </label>
                    <input
                      value={name}
                      ref={firstRequiredRef}
                      aria-invalid={validationAttempted && !name.trim()}
                      onChange={e => setName(e.target.value)}
                      className={inputCls}
                      placeholder={preview.isAncient ? '如：镇北侯世子 / 少阁主' : type === '女性' ? '如：温叙（独立策展人）' : '如：沈砚（建筑系研二学弟）'}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-obsidian/70 mb-1.5">
                      ② {preview.isAncient ? '称呼礼制（怎么叫你）' : type === '年下' ? '核心称呼（如：姐姐）' : type === '女性' ? '她怎么叫你' : '他怎么叫你'}
                    </label>
                    <input
                      value={callYou}
                      aria-invalid={validationAttempted && !callYou.trim()}
                      onChange={e => setCallYou(e.target.value)}
                      className={inputCls}
                      placeholder={preview.isAncient ? '如：姑娘 / 师姐' : '如：姐姐'}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-obsidian/70 mb-1.5">③ 一句话关系定位</label>
                  <input value={relation} aria-invalid={validationAttempted && !relation.trim()} onChange={e => setRelation(e.target.value)} className={inputCls} placeholder="一句话说明你们是什么关系" />
                </div>

                {type === '女性' && (
                  <div>
                    <label className="block text-xs font-bold text-obsidian/70 mb-1.5">
                      ④ 外貌穿搭与氛围细节（女性向细化字段）
                    </label>
                    <input
                      value={outfit}
                      onChange={e => setOutfit(e.target.value)}
                      className={inputCls}
                      placeholder="如：米白羊绒开衫、银框细链眼镜、木质冷香"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-obsidian/70 mb-1.5">
                    {type === '女性' ? '⑤ 代表台词（说话质感）' : type === '搞笑' ? '④ 高能台词示例（搞笑类型占比最高）' : preview.isAncient ? '④ 半文半白代表台词' : '④ 最戳的一句台词'}
                  </label>
                  <input value={quote} aria-invalid={validationAttempted && !quote.trim()} onChange={e => setQuote(e.target.value)} className={inputCls} placeholder="写一句最像他的话" />
                  <VariableChips onInsert={token => setQuote(value => `${value}${token}`)} />
                </div>

                {type !== '女性' && (
                  <div>
                    <label className="block text-xs font-bold text-obsidian/70 mb-1.5">
                      ⑤ {type === '纯爱' ? '日常作息与碎事记忆（已删占有欲）' : '雷点底线 / 核心规则补充'}
                    </label>
                    <input
                      value={extra}
                      aria-invalid={validationAttempted && !extra.trim()}
                      onChange={e => setExtra(e.target.value)}
                      className={inputCls}
                      placeholder={type === '纯爱' ? '如：十一点催喝热牛奶、记得你不吃香菜' : '如：严禁代打、不查手机不限制社交'}
                    />
                    <VariableChips onInsert={token => setExtra(value => `${value}${token}`)} />
                  </div>
                )}
              </div>
            )}



            {playMode === '短期剧本' && (
              <div className="mt-5 rounded-2xl p-4 bg-lavender/65 border border-plum/20 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-plum inline-flex items-center gap-1.5">
                    <AppIcon name="target" size={14} /> 短期剧本专属配置（仅补 2 项即可通关）
                  </div>
                  <span className="text-[11px] font-semibold text-obsidian/55">自动生成 HE / BE / 隐藏结局</span>
                </div>
                <div>
                  <label className="block text-xs font-bold text-obsidian/70 mb-1">开局冲突情境</label>
                  <input
                    value={scenarioHook}
                    onChange={e => setScenarioHook(e.target.value)}
                    className="w-full rounded-xl bg-white border border-black/[0.08] px-3.5 py-2.5 text-xs text-obsidian outline-none focus:border-plum/50"
                    placeholder="如：冷战第 3 天，今晚下雨他拎着夜宵回来……"
                  />
                  <VariableChips onInsert={token => setScenarioHook(value => `${value}${token}`)} />
                </div>
                <div>
                  <label className="block text-xs font-bold text-obsidian/70 mb-1">通关核心目标</label>
                  <input
                    value={scenarioGoal}
                    onChange={e => setScenarioGoal(e.target.value)}
                    className="w-full rounded-xl bg-white border border-black/[0.08] px-3.5 py-2.5 text-xs text-obsidian outline-none focus:border-plum/50"
                    placeholder="如：15 轮内戳破他的嘴硬防线"
                  />
                </div>
              </div>
            )}


          </section>

          <details open={showAdvanced} onToggle={event => setShowAdvanced(event.currentTarget.open)} className="group min-w-0">
            <summary className="list-none cursor-pointer rounded-[20px] sm:rounded-[24px] border border-plum/20 bg-lavender/45 p-5 sm:p-6 lg:p-7 min-h-[56px] flex items-center justify-between gap-4 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0"><span className="block text-base font-bold text-obsidian">高级设置 · {stageTemplateId || lorebookIds.length > 0 || rulebookIds.length > 0 || knownClues !== null || showDeep || showCustomScale || customFlavor.trim() || customArchetypeLabel.trim() || customWorldviewName.trim() || customStageName.trim() || bondCustomized ? '已自定义配置' : '默认配置（可展开微调）'}</span><span className="block mt-1 text-xs leading-relaxed text-obsidian/60 break-words">玩法：{playMode} · 原型：{customArchetypeLabel.trim() || type} · 世界观：{worldview === '__custom__' ? (customWorldviewName || '自定义') : worldview} · 关系阶段：{relationshipStage === '__custom__' ? (customStageName || '自定义') : relationshipStage}</span></span>
              <span className="shrink-0 rounded-full bg-white px-3 py-1.5 text-xs font-bold text-plum group-open:bg-plum group-open:text-white">{showAdvanced ? '收起' : '展开'}</span>
            </summary>
          <section className="rounded-2xl bg-white border border-plum/20 p-5 space-y-4 min-w-0">
            <h2 className="text-base font-bold">资产配置</h2>
            <div className="flex flex-wrap items-center gap-3"><Link to="/app/market" className="inline-flex min-h-[44px] items-center text-plum underline">去公开资产市场挑选并复用</Link><button type="button" className="btn-ghost min-h-[44px] px-4" onClick={async () => { try { await syncAllAssetsFromApi(); setAssets({ stages: getStageTemplates(), lorebooks: getLorebooks(), rulebooks: getRulebooks() }); setAssetFeedback('可用资产已刷新。') } catch (error) { setAssetFeedback(error?.message || '刷新失败，请检查网络连接。') } }}>刷新可用资产</button></div>
            <label className="block text-xs font-bold">舞台模板<select value={stageTemplateId} onChange={event => selectStage(event.target.value)} className="mt-2 w-full min-w-0 min-h-[44px] rounded-xl border px-3"><option value="">不使用模板</option><optgroup label="系统预设">{STAGE_TEMPLATES.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</optgroup><optgroup label="我的模板">{assets.stages.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</optgroup></select></label>
            <button type="button" onClick={saveStageTemplate} className="btn-ghost min-h-[44px] px-4">将当前舞台存为我的模板</button>
            {[['世界书', assets.lorebooks, lorebookIds, setLorebookIds], ['规则书', assets.rulebooks, rulebookIds, setRulebookIds]].map(([label, items, ids, setter]) => <fieldset key={label} className="min-w-0"><legend className="text-xs font-bold">挂载{label}</legend>{items.length ? <div className="grid sm:grid-cols-2 gap-2 mt-2">{items.map(item => <label key={item.id} className="flex items-center gap-2 min-w-0 min-h-[44px] rounded-xl border px-3 text-xs"><input type="checkbox" checked={ids.includes(item.id)} onChange={() => setter(old => old.includes(item.id) ? old.filter(id => id !== item.id) : [...old, item.id])} /><span className="min-w-0 break-words">{item.title || item.name}</span></label>)}</div> : <p className="mt-2 text-xs">暂无{label}，<Link className="text-plum underline" to="/app/mine?section=assets">前往创建</Link></p>}</fieldset>)}
            <div aria-live="polite" className="space-y-1">{ruleConflicts.errors.map(message => <p key={message} className="text-xs text-rose-700 break-words">{message}</p>)}{ruleConflicts.warnings.map(message => <p key={message} className="text-xs text-amber-700 break-words">{message}</p>)}{assetFeedback && <p className="text-xs text-plum break-words">{assetFeedback}</p>}</div>
            <button type="button" onClick={revalidateRules} className="btn-ghost min-h-[44px] px-4">服务端复检规则</button>
            <details><summary className="cursor-pointer min-h-[44px] py-3 text-xs font-bold">生成参数建议</summary><div className="grid sm:grid-cols-2 gap-3">{[['temperature', 'Temperature'], ['topP', 'Top P'], ['replyLength', '回复长度'], ['burstMode', '连发模式'], ['notes', '备注']].map(([key, label]) => <label key={key} className="text-xs">{label}<input type={key === 'temperature' || key === 'topP' ? 'number' : 'text'} {...(key === 'temperature' || key === 'topP' ? { min: '0', max: key === 'temperature' ? '2' : '1', step: '0.05' } : {})} value={generationHints[key]} onChange={event => setGenerationHints(old => { const numeric = Number(event.target.value); return { ...old, [key]: key === 'temperature' || key === 'topP' ? (Number.isFinite(numeric) ? numeric : old[key]) : event.target.value } })} className="mt-1 w-full min-w-0 min-h-[44px] rounded-xl border px-3" /></label>)}</div></details>
            <details><summary className="cursor-pointer min-h-[44px] py-3 text-xs font-bold">开本线索触发条件（{currentKnownClues.length}）</summary>{currentKnownClues.map((clue, index) => <label key={`${clue.title}-${index}`} className="block mt-2 text-xs min-w-0">{clue.title}<input value={clue.triggerCondition || ''} onChange={event => setKnownClues(currentKnownClues.map((item, itemIndex) => itemIndex === index ? { ...item, triggerCondition: event.target.value } : item))} className="mt-1 w-full min-w-0 min-h-[44px] rounded-xl border px-3" placeholder="触发条件" /></label>)}</details>
          </section>
          {/* ① 模式流派、原型与语气、关系阶段、世界观舞台 */}
          <section className="bg-white rounded-[20px] sm:rounded-[24px] p-5 sm:p-6 lg:p-7 border border-black/[0.06] space-y-6 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] font-bold tracking-widest text-[#8b84b8]">
                  玩法流派、原型反差、关系阶段与世界观舞台
                </div>
                <h2 className="text-lg font-bold text-obsidian mt-0.5">定好情绪张力、舞台细节与关系边界</h2>
              </div>
              <span className="px-3 py-1 rounded-full text-xs font-semibold bg-lavender text-[#5747a8] shrink-0">
                展开约 2000 字
              </span>
            </div>

            {/* 1. 玩法模式 + 细分流派 */}
            <div>
              <div className="text-xs font-bold text-obsidian/70 mb-2.5">1. 玩法模式与具体流派</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {PLAY_MODE_OPTIONS.map(m => {
                  const active = playMode === m.id
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handlePlayModeChange(m.id)}
                      className={`p-3.5 rounded-2xl border text-left transition flex items-start gap-3 ${
                        active
                          ? 'bg-plum text-white border-plum shadow-sm'
                          : 'bg-surface/70 text-obsidian border-black/[0.06] hover:border-plum/35'
                      }`}
                    >
                      <span
                        className={`w-8 h-8 rounded-xl grid place-items-center shrink-0 mt-0.5 ${
                          active ? 'bg-white/20 text-white' : 'bg-white text-plum'
                        }`}
                      >
                        <AppIcon name={m.id === '短期剧本' ? 'target' : 'calendar'} size={15} />
                      </span>
                      <div>
                        <div className="text-sm font-bold">{m.label}</div>
                        <div className={`text-[11px] mt-0.5 leading-snug ${active ? 'text-white/80' : 'text-obsidian/55'}`}>
                          {m.hint}
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>

              {/* 对应模式下的细化流派 + 自定义流派 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-2.5">
                {currentFlavors.map(f => {
                  const active = playFlavor === f.id
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => handleFlavorSelect(f)}
                      className={`p-2.5 rounded-2xl border text-left transition ${
                        active
                          ? 'bg-lavender/90 border-plum/45 text-obsidian'
                          : 'bg-surface/60 border-black/[0.06] text-obsidian/75 hover:border-plum/25'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className={`text-xs font-bold ${active ? 'text-plum' : 'text-obsidian'}`}>{f.label}</span>
                        {active && <span className="w-1.5 h-1.5 rounded-full bg-plum shrink-0" />}
                      </div>
                      <div className="text-[11px] text-obsidian/55 mt-0.5 leading-snug">{f.desc}</div>
                    </button>
                  )
                })}
                <button
                  type="button"
                  onClick={() => {
                    setPlayFlavor('__custom__')
                    setSaved(false)
                  }}
                    className={`col-span-full p-3.5 min-h-[80px] rounded-2xl border text-left transition flex items-center justify-between gap-2 ${
                    playFlavor === '__custom__'
                      ? 'bg-lavender/90 border-plum/45 text-obsidian'
                      : 'bg-white border-dashed border-plum/30 text-obsidian/75 hover:border-plum/50'
                  }`}
                >
                  <div>
                    <span className={`text-xs font-bold ${playFlavor === '__custom__' ? 'text-plum' : 'text-obsidian'}`}>
                      + 自定义流派
                    </span>
                    <span className="text-[11px] text-obsidian/50 ml-2">
                      {customFlavor.trim() ? `当前：${customFlavor.trim()}` : '写一个你想要的相处或剧本节奏'}
                    </span>
                  </div>
                  {playFlavor === '__custom__' && <span className="w-1.5 h-1.5 rounded-full bg-plum shrink-0" />}
                </button>
              </div>

              {playFlavor === '__custom__' && (
                <div className="mt-2">
                  <input
                    value={customFlavor}
                    onChange={e => {
                      setCustomFlavor(e.target.value)
                      setSaved(false)
                    }}
                    className="w-full rounded-xl bg-surface border border-plum/30 px-3.5 py-2 text-xs text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
                    placeholder="输入自定义流派，如：表面同事互怼，私下每天偷跑去对方公寓蹭饭"
                  />
                </div>
              )}
            </div>

            {/* 2. 11大角色原型 + 自定义原型标签 + 语气反差滤镜 */}
            <div className="pt-5 border-t border-black/[0.06]">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <span className="text-xs font-bold text-obsidian/70">2. 核心关系原型（覆盖高张力宿敌 / 破镜 / 竹马 / 暗执）</span>
                <span className="text-[11px] font-semibold text-obsidian/45">{PERSONA_TYPES.length} 种原型 + 自定义</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                {PERSONA_TYPES.map(t => {
                  const active = type === t.id
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => applyPreset(t.id, worldview)}
                      className={`p-3.5 min-h-[80px] rounded-2xl border text-left transition ${
                        active
                          ? 'bg-obsidian text-white border-obsidian shadow-sm'
                          : 'bg-surface/70 text-obsidian border-black/[0.06] hover:border-plum/35 hover:bg-lavender/45'
                      }`}
                    >
                      <div className="text-xs sm:text-sm font-bold">{t.label}</div>
                      <div className={`text-[10px] sm:text-[11px] mt-0.5 leading-snug ${active ? 'text-white/75' : 'text-obsidian/50'}`}>
                        {t.hint}
                      </div>
                    </button>
                  )
                })}
                <button
                  type="button"
                  onClick={() => setShowCustomArchetype(v => !v)}
                  className={`p-3 rounded-2xl border text-left transition ${
                    showCustomArchetype || customArchetypeLabel.trim()
                      ? 'bg-plum text-white border-plum shadow-sm'
                      : 'bg-white border-dashed border-plum/30 text-obsidian hover:border-plum/50 hover:bg-lavender/45'
                  }`}
                >
                  <div className="text-xs sm:text-sm font-bold">+ 自定义原型标签</div>
                  <div className={`text-[10px] sm:text-[11px] mt-0.5 leading-snug ${
                    showCustomArchetype || customArchetypeLabel.trim() ? 'text-white/80' : 'text-obsidian/50'
                  }`}>
                    {customArchetypeLabel.trim() ? `当前：${customArchetypeLabel.trim()}` : `基于「${type}」底色自定义`}
                  </div>
                </button>
              </div>

              {(showCustomArchetype || customArchetypeLabel.trim()) && (
                <div className="mt-2.5 flex items-center gap-2">
                  <input
                    value={customArchetypeLabel}
                    onChange={e => {
                      setCustomArchetypeLabel(e.target.value)
                      setSaved(false)
                    }}
                    className="flex-1 rounded-xl bg-surface border border-plum/30 px-3.5 py-2 text-xs text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
                    placeholder={`自定义显示原型标签（保留「${type}」规则底色），如：冷面法医 / 落魄世子`}
                  />
                  {customArchetypeLabel.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        setCustomArchetypeLabel('')
                        setSaved(false)
                      }}
                      className="px-3 py-2 rounded-xl bg-surface text-[11px] font-semibold text-obsidian/65 hover:text-obsidian border border-black/[0.06]"
                    >
                      清空
                    </button>
                  )}
                </div>
              )}

              {/* 语气反差滤镜（最多选2个 + 自定义语气） */}
              <div className="mt-3.5 bg-surface/80 rounded-2xl p-3 border border-black/[0.05]">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-[11px] font-bold text-obsidian/70">叠加语气与反差滤镜（最多选 2 项，自动写入发言风格）</span>
                  <span className="text-[10px] font-bold text-plum">
                    {tones.length}/2 预设{customTone.trim() ? ' + 自定义' : ''}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {TONE_FILTERS.map(t => {
                    const active = tones.includes(t)
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => toggleTone(t)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                          active
                            ? 'bg-plum text-white border-plum'
                            : 'bg-white text-obsidian/65 border-black/[0.08] hover:border-plum/35'
                        }`}
                      >
                        {t}
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    onClick={() => setShowCustomTone(v => !v)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                      showCustomTone || customTone.trim()
                        ? 'bg-obsidian text-white border-obsidian'
                        : 'bg-white border-dashed border-plum/35 text-plum hover:border-plum'
                    }`}
                  >
                    + 自定义语气
                  </button>
                </div>

                {(showCustomTone || customTone.trim()) && (
                  <div className="mt-2.5 flex items-center gap-2">
                    <input
                      value={customTone}
                      onChange={e => {
                        setCustomTone(e.target.value)
                        setSaved(false)
                      }}
                      className="flex-1 rounded-xl bg-white border border-plum/30 px-3 py-1.5 text-xs text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
                      placeholder="输入自定义语气滤镜，如：表面温顺实则记仇 / 说话带懒散尾音"
                    />
                    {customTone.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          setCustomTone('')
                          setSaved(false)
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-white text-[11px] font-semibold text-obsidian/65 hover:text-obsidian border border-black/[0.08]"
                      >
                        清空
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* 3. 8档细化关系阶段 + 自定义阶段（严格对齐开场白） */}
            <div className="pt-5 border-t border-black/[0.06]">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <span className="text-xs font-bold text-obsidian/70">3. 关系阶段细化（从初遇试探到冷战破镜，严格对齐开场白）</span>
                <span className="text-[11px] font-semibold text-plum bg-lavender px-2.5 py-0.5 rounded-full">
                  当前：{preview.effectiveStage}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {RELATIONSHIP_STAGES.map(st => {
                  const active = relationshipStage === st.id
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => {
                        setRelationshipStage(st.id)
                        setSaved(false)
                      }}
                      className={`p-2.5 rounded-2xl border text-left transition ${
                        active
                          ? 'bg-obsidian text-white border-obsidian shadow-sm'
                          : 'bg-surface/75 text-obsidian border-black/[0.06] hover:border-plum/35'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold">{st.label}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                            active ? 'bg-white/20 text-white' : 'bg-white text-obsidian/45'
                          }`}
                        >
                          {st.group}
                        </span>
                      </div>
                      <div className={`text-[10px] mt-1 leading-snug ${active ? 'text-white/75' : 'text-obsidian/50'}`}>
                        {st.desc}
                      </div>
                    </button>
                  )
                })}
                <button
                  type="button"
                  onClick={() => {
                    setRelationshipStage('__custom__')
                    setSaved(false)
                  }}
                    className={`col-span-full p-3.5 min-h-[80px] rounded-2xl border text-left transition flex items-center justify-between gap-2 ${
                    relationshipStage === '__custom__'
                      ? 'bg-obsidian text-white border-obsidian shadow-sm'
                      : 'bg-white border-dashed border-plum/30 text-obsidian hover:border-plum/50'
                  }`}
                >
                  <div>
                    <span className="text-xs font-bold">+ 自定义关系阶段</span>
                    <span className={`text-[11px] ml-2 ${relationshipStage === '__custom__' ? 'text-white/75' : 'text-obsidian/50'}`}>
                      {customStageName.trim() ? `当前：${customStageName.trim()}` : '自由填写当前关系名与分寸边界'}
                    </span>
                  </div>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 ${
                      relationshipStage === '__custom__' ? 'bg-white/20 text-white' : 'bg-surface text-obsidian/50'
                    }`}
                  >
                    自定义
                  </span>
                </button>
              </div>

              {relationshipStage === '__custom__' && (
                <div className="mt-2.5 grid sm:grid-cols-2 gap-2">
                  <input
                    value={customStageName}
                    onChange={e => {
                      setCustomStageName(e.target.value)
                      setSaved(false)
                    }}
                    className="rounded-xl bg-surface border border-plum/30 px-3.5 py-2 text-xs text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
                    placeholder="阶段名称，如：契约假结婚 / 地下恋半年"
                  />
                  <input
                    value={customStageDesc}
                    onChange={e => {
                      setCustomStageDesc(e.target.value)
                      setSaved(false)
                    }}
                    className="rounded-xl bg-surface border border-plum/30 px-3.5 py-2 text-xs text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
                    placeholder="一句话分寸感，如：人前装不熟，关上门才敢牵手"
                  />
                </div>
              )}
            </div>

            {/* 4. 8大世界观 + 自定义世界观 + 典型舞台选点 + 规则注入 */}
            <div className="pt-5 border-t border-black/[0.06]">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <span className="text-xs font-bold text-obsidian/70">4. 世界观与开局舞台细节</span>
                {preview.isAncient ? (
                  <span className="text-[11px] font-semibold text-plum bg-lavender px-2.5 py-0.5 rounded-full">
                    已注入：礼制称谓 · 时代道具 · 禁现代网络词
                  </span>
                ) : (
                  <span className="text-[11px] font-semibold text-obsidian/50">
                    选定后自动注入随身道具与语言法则
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {WORLDVIEW_DETAILS.map(w => {
                  const active = worldview === w.id
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => handleWorldview(w.id)}
                      className={`p-2.5 rounded-2xl border text-left transition ${
                        active
                          ? 'bg-plum text-white border-plum shadow-sm'
                          : 'bg-surface/75 text-obsidian border-black/[0.06] hover:border-plum/35'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold">{w.label}</span>
                        <span className={`text-[9px] font-semibold ${active ? 'text-white/80' : 'text-obsidian/45'}`}>
                          {w.tag}
                        </span>
                      </div>
                      <div className={`text-[10px] mt-1 line-clamp-2 leading-snug ${active ? 'text-white/80' : 'text-obsidian/50'}`}>
                        {w.desc}
                      </div>
                    </button>
                  )
                })}
                <button
                  type="button"
                  onClick={() => handleWorldview('__custom__')}
                  className={`col-span-2 sm:col-span-4 p-2.5 rounded-2xl border text-left transition flex items-center justify-between gap-2 ${
                    worldview === '__custom__'
                      ? 'bg-plum text-white border-plum shadow-sm'
                      : 'bg-white border-dashed border-plum/30 text-obsidian hover:border-plum/50'
                  }`}
                >
                  <div>
                    <span className="text-xs font-bold">+ 自定义世界观</span>
                    <span className={`text-[11px] ml-2 ${worldview === '__custom__' ? 'text-white/80' : 'text-obsidian/50'}`}>
                      {customWorldviewName.trim() ? `当前：${customWorldviewName.trim()}` : '自由构建时代背景、礼制与语言禁忌'}
                    </span>
                  </div>
                  <span className={`text-[9px] font-semibold shrink-0 ${worldview === '__custom__' ? 'text-white/80' : 'text-obsidian/45'}`}>
                    自定义舞台
                  </span>
                </button>
              </div>

              {worldview === '__custom__' && (
                <div className="mt-2.5 grid sm:grid-cols-2 gap-2.5 items-center bg-surface/80 rounded-2xl p-3 border border-plum/20">
                  <input
                    value={customWorldviewName}
                    onChange={e => {
                      setCustomWorldviewName(e.target.value)
                      setSaved(false)
                    }}
                    className="rounded-xl bg-white border border-black/[0.08] px-3.5 py-2 text-xs text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
                    placeholder="世界观名称，如：末世废土避难所 / 九十年代港风"
                  />
                  <label className="flex items-center gap-2 text-xs font-semibold text-obsidian/80 cursor-pointer select-none px-1">
                    <input
                      type="checkbox"
                      checked={customWorldviewAncient}
                      onChange={e => {
                        setCustomWorldviewAncient(e.target.checked)
                        setSaved(false)
                      }}
                      className="rounded accent-plum cursor-pointer"
                    />
                    古风 / 礼制规则（注入半文半白称谓与禁现代词）
                  </label>
                </div>
              )}

              {/* 展开当前世界观的舞台子场景与注入规则 */}
              <div className="mt-3 rounded-2xl bg-lavender/45 border border-plum/15 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-plum">选定开局具体舞台（自动写入开场白环境行）：</span>
                  <div className="flex flex-wrap gap-1.5">
                    {currentWorldviewObj.subScenes.map(sc => (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => {
                          setSubScene(sc)
                          setSaved(false)
                        }}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                          subScene === sc
                            ? 'bg-obsidian text-white border-obsidian'
                            : 'bg-white text-obsidian/70 border-black/[0.08] hover:border-plum/35'
                        }`}
                      >
                        {sc}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        setSubScene('__custom__')
                        setSaved(false)
                      }}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                        subScene === '__custom__'
                          ? 'bg-obsidian text-white border-obsidian'
                          : 'bg-white border-dashed border-plum/35 text-plum hover:border-plum'
                      }`}
                    >
                      + 自定义舞台
                    </button>
                  </div>
                </div>

                {subScene === '__custom__' && (
                  <div>
                    <input
                      value={customSubScene}
                      onChange={e => {
                        setCustomSubScene(e.target.value)
                        setSaved(false)
                      }}
                      className="w-full rounded-xl bg-white border border-plum/30 px-3 py-1.5 text-xs text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
                      placeholder="输入具体开局舞台，如：凌晨两点天台烧烤摊 / 停电的画室"
                    />
                  </div>
                )}

                <div className="grid sm:grid-cols-2 gap-2 text-[11px] text-obsidian/70 pt-2 border-t border-plum/10">
                  <div>
                    <span className="font-bold text-obsidian">随身道具细节：</span>
                    {preview.worldviewObj.props}
                  </div>
                  <div>
                    <span className="font-bold text-obsidian">语感与禁忌锁：</span>
                    {preview.worldviewObj.languageRule}
                  </div>
                </div>

                <div className="pt-1 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setShowWorldviewDetailsEdit(v => !v)}
                    className="text-[11px] font-semibold text-plum hover:opacity-80 underline underline-offset-2"
                  >
                    {showWorldviewDetailsEdit ? '收起随身道具与语感自定义' : '自定义随身道具与语感'}
                  </button>
                  {(customProps.trim() || customLanguageRule.trim()) && (
                    <span className="text-[10px] font-semibold text-plum">已覆写默认世界观细节</span>
                  )}
                </div>

                {showWorldviewDetailsEdit && (
                  <div className="grid sm:grid-cols-2 gap-2 pt-1">
                    <input
                      value={customProps}
                      onChange={e => {
                        setCustomProps(e.target.value)
                        setSaved(false)
                      }}
                      className="rounded-xl bg-white border border-plum/25 px-3 py-1.5 text-xs text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
                      placeholder={`道具：${currentWorldviewObj.props}`}
                    />
                    <input
                      value={customLanguageRule}
                      onChange={e => {
                        setCustomLanguageRule(e.target.value)
                        setSaved(false)
                      }}
                      className="rounded-xl bg-white border border-plum/25 px-3 py-1.5 text-xs text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
                      placeholder={`语感：${currentWorldviewObj.languageRule}`}
                    />
                  </div>
                )}
              </div>
            </div>

            {/* 条件分支：群像人数 / 女性取向 */}
            {type === '群像' && (
              <div className="pt-5 border-t border-black/[0.06]">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <span className="text-xs font-bold text-obsidian/70">
                    群像人数（角色卡并列 · 可单独增减成员及调整对你的称呼与关系）
                  </span>
                  <span className="text-[11px] font-bold text-plum">当前共 {cast.length} 位角色</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {GROUP_COUNTS.map(n => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => handleGroupCountPreset(n)}
                      className={`chip ${cast.length === n ? 'active' : ''}`}
                    >
                      {n} 人{n === 5 ? '（1v5）' : ''}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={addCastMember}
                    disabled={cast.length >= 8}
                    className="px-3 py-1.5 rounded-full text-xs font-semibold border border-dashed border-plum/40 text-plum hover:border-plum bg-white disabled:opacity-40 inline-flex items-center gap-1 transition"
                  >
                    <AppIcon name="add" size={12} /> 添加 1 位（最多 8 人）
                  </button>
                </div>
              </div>
            )}

            {type === '女性' && (
              <div className="pt-5 border-t border-black/[0.06]">
                <div className="text-xs font-bold text-obsidian/70 mb-2.5">性别 / 取向设定</div>
                <div className="flex flex-wrap gap-2">
                  {ORIENTATIONS.map(o => (
                    <button
                      key={o}
                      onClick={() => setOrientation(o)}
                      className={`chip ${orientation === o ? 'active' : ''}`}
                    >
                      {o}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 5. 4档张力尺度 + 自定义边界 + 黏人滑杆 + 连发开关 */}
            <div className="pt-5 border-t border-black/[0.06] space-y-4">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-bold text-obsidian/70">5. 张力尺度与边界标注</span>
                  <button
                    type="button"
                    onClick={() => setShowCustomScale(v => !v)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                      showCustomScale || customScaleNote.trim()
                        ? 'bg-obsidian text-white border-obsidian'
                        : 'bg-white border-dashed border-plum/35 text-plum hover:border-plum'
                    }`}
                  >
                    + 自定义尺度/边界
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {SCALES.map(s => {
                    const disabled = type === '纯爱' && s.id !== '纯爱清水'
                    const active = (type === '纯爱' ? '纯爱清水' : scale) === s.id
                    return (
                      <button
                        key={s.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => handleScaleSelect(s.id)}
                        className={`p-2.5 rounded-2xl text-left border transition ${
                          active
                            ? 'bg-obsidian text-white border-obsidian'
                            : disabled
                            ? 'bg-surface text-obsidian/25 border-black/[0.05] cursor-not-allowed'
                            : 'bg-surface/75 text-obsidian border-black/[0.08] hover:border-plum/30'
                        }`}
                      >
                        <div className="text-xs font-bold">{s.id}</div>
                        <div className={`text-[10px] mt-0.5 leading-snug ${active ? 'text-white/75' : 'text-obsidian/50'}`}>
                          {s.desc}
                        </div>
                      </button>
                    )
                  })}
                </div>

                {(showCustomScale || customScaleNote.trim()) && (
                  <div className="mt-2.5 flex items-center gap-2">
                    <input
                      value={customScaleNote}
                      onChange={e => {
                        setCustomScaleNote(e.target.value)
                        setSaved(false)
                      }}
                      className="flex-1 rounded-xl bg-surface border border-plum/30 px-3.5 py-2 text-xs text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
                      placeholder="补充自定义尺度或边界红线，如：允许深夜拉扯试探，但严禁强迫与羞辱"
                    />
                    {customScaleNote.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          setCustomScaleNote('')
                          setSaved(false)
                        }}
                        className="px-3 py-2 rounded-xl bg-surface text-[11px] font-semibold text-obsidian/65 hover:text-obsidian border border-black/[0.06]"
                      >
                        清空
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="grid sm:grid-cols-2 gap-4 items-center">
                <div>
                  <div className="flex items-center justify-between text-xs font-bold text-obsidian/70 mb-2">
                    <span>{type === '纯爱' ? '陪伴浓度（无占有欲）' : '黏人 / 主动推进强度'}</span>
                    <span className="text-plum">{clingy}%</span>
                  </div>
                  <input
                    type="range"
                    min="10"
                    max="100"
                    value={clingy}
                    onChange={e => setClingy(Number(e.target.value))}
                    className="w-full accent-plum cursor-pointer"
                  />
                </div>

                <div className="flex items-center justify-between gap-3 bg-surface rounded-2xl px-3.5 py-2.5">
                  <div>
                    <div className="text-xs font-bold text-obsidian">连发消息节奏</div>
                    <div className="text-[11px] text-obsidian/45">单轮拆 2~3 条碎片短句连发</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={burst}
                    onClick={() => setBurst(!burst)}
                    className={`w-11 h-6 rounded-full transition relative shrink-0 ${
                      burst ? 'bg-plum' : 'bg-black/15'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                        burst ? 'translate-x-5' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>

            {/* 6. 专属关系属性配置（创建期可加减/设初值 · 使用期锁定由外部 MCP 静默调整） */}
            <div className="pt-5 border-t border-black/[0.06] space-y-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-obsidian/80">
                      6. 专属关系属性（仅创建期可加减/设初值 · 后续由外部 MCP 静默调节）
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-lavender text-plum">
                      已选 {bondMetrics.length} 项自适应维度
                    </span>
                  </div>
                  <p className="text-[11px] text-obsidian/55 mt-0.5">
                    开聊后玩家不可手动改数值；每次对话前后由外部 Agent 通过 MCP 静默参考与微调，绝不在聊天框暴露数值过程。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={resetRecommendedBonds}
                  className="px-3 py-1.5 rounded-full bg-surface border border-black/[0.08] text-[11px] font-semibold text-obsidian/75 hover:border-plum/40 hover:text-plum inline-flex items-center gap-1 shrink-0 transition"
                >
                  <AppIcon name="refresh" size={11} />
                  按原型与尺度智能推荐
                </button>
              </div>

              {/* 预设属性点选池 */}
              <div className="rounded-2xl bg-surface/80 border border-black/[0.05] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold text-obsidian/70">选择要为该角色启用的动态维度（未选维度不会显示在角色档案中）：</span>
                  {type === '纯爱' && (
                    <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                      纯爱模式默认隐藏性欲/恨意
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {BOND_METRIC_CATALOG.map(m => {
                    const enabled = bondMetrics.some(x => x.key === m.key)
                    return (
                      <button
                        key={m.key}
                        type="button"
                        onClick={() => toggleBondMetric(m)}
                        className={`px-2.5 py-1.5 rounded-full text-[11px] font-semibold border inline-flex items-center gap-1 transition ${
                          enabled
                            ? 'bg-obsidian text-white border-obsidian shadow-sm'
                            : 'bg-white text-obsidian/70 border-black/[0.08] hover:border-plum/35'
                        }`}
                      >
                        <AppIcon name={enabled ? 'selected' : 'add'} size={11} />
                        {m.label}
                      </button>
                    )
                  })}
                </div>

                {/* 自定义补充属性 */}
                <div className="pt-2.5 border-t border-black/[0.06] grid sm:grid-cols-[1fr_1fr_110px_auto] gap-2 items-center">
                  <input
                    value={customBondLabel}
                    onChange={e => setCustomBondLabel(e.target.value)}
                    placeholder="添加自定义属性（如：黑化值 / 愧疚感）"
                    aria-label="自定义属性名称"
                    className="rounded-xl bg-white border border-black/[0.08] px-3 py-1.5 text-xs text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
                  />
                  <input
                    value={customBondHint}
                    onChange={e => setCustomBondHint(e.target.value)}
                    placeholder="简述触发条件（可选）"
                    aria-label="自定义属性说明"
                    className="rounded-xl bg-white border border-black/[0.08] px-3 py-1.5 text-xs text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
                  />
                  <div className="flex items-center gap-1.5 bg-white rounded-xl border border-black/[0.08] px-2.5 py-1.5">
                    <span className="text-[10px] font-bold text-obsidian/50 shrink-0">初值</span>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={customBondInit}
                      onChange={e => setCustomBondInit(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                      aria-label="自定义属性初始值"
                      className="w-full text-xs font-bold text-plum outline-none bg-transparent"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={addCustomBondMetric}
                    disabled={!customBondLabel.trim()}
                    className="px-3 py-1.5 rounded-xl bg-plum text-white text-xs font-bold hover:opacity-90 disabled:opacity-40 inline-flex items-center justify-center gap-1 shrink-0 transition"
                  >
                    <AppIcon name="add" size={11} /> 添加
                  </button>
                </div>
              </div>

              {/* 已启用属性初始值调节面板（仅创建期可调） */}
              <div className="grid sm:grid-cols-2 gap-2.5">
                {bondMetrics.map(m => {
                  const groupLabel = BOND_METRIC_GROUPS.find(g => g.id === m.group)?.label || '自定义'
                  return (
                    <div key={m.key} className="rounded-2xl bg-surface p-3 border border-black/[0.06] space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ background: m.barColor }}
                          />
                          <span className="text-xs font-bold text-obsidian truncate">{m.label}</span>
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-white text-obsidian/55 shrink-0">
                            {groupLabel}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs font-black text-plum">{m.initialValue}</span>
                          {bondMetrics.length > 1 && (
                            <button
                              type="button"
                              onClick={() => toggleBondMetric(m)}
                              aria-label={`移除属性 ${m.label}`}
                              title="移除该属性"
                              className="text-obsidian/40 hover:text-rose-600 transition"
                            >
                              <AppIcon name="delete" size={12} />
                            </button>
                          )}
                        </div>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        value={m.initialValue}
                        onChange={e => updateBondMetricInitial(m.key, e.target.value)}
                        aria-label={`${m.label}初始值`}
                        className="w-full accent-plum cursor-pointer"
                      />
                      <div className="text-[10px] text-obsidian/50 truncate">{m.hint}</div>
                    </div>
                  )
                })}
              </div>
            </div>
          </section>

          {/* 反应表：事件极性与数值由角色配置，服务端按同一表结算 */}
          <section className="bg-white rounded-[20px] sm:rounded-[24px] p-5 sm:p-6 lg:p-7 border border-black/[0.06] space-y-3 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-sm font-bold text-obsidian">7. 事件反应表（反应方向与幅度）</div>
                <div className="text-[11px] text-obsidian/55 mt-1">未配置事件回落到系统默认模板；可填写未启用维度，底层仍会保存。</div>
              </div>
              <CustomSelect id="reaction-event" ariaLabel="反应事件" value={reactionEvent} onChange={setReactionEvent} options={BOND_EVENT_TYPES.map(([value, label]) => ({ value, label }))} className="sm:w-56" size="sm" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Object.keys(BOND_REACTION_PRESETS).map(label => <button key={label} type="button" onClick={() => { setBondReactions(prev => ({ ...prev, ...BOND_REACTION_PRESETS[label] })); setSaved(false); setPublishedId(null) }} className="px-2.5 py-1.5 rounded-full bg-lavender text-plum text-[11px] font-semibold hover:bg-plum hover:text-white transition">套用{label}预设</button>)}
            </div>
            <div className="rounded-2xl border border-dashed border-plum/25 bg-lavender/25 p-3 space-y-2">
              <div className="text-xs font-bold text-plum">个体敏感词（命中后叠加到事件增量）</div>
              <div className="grid md:grid-cols-[1fr_1.5fr_1.5fr_auto] gap-2">
                <input value={keywordWord} onChange={e => setKeywordWord(e.target.value)} className="rounded-xl border border-black/[0.08] px-3 py-2 text-xs" placeholder="词，如：全名" />
                <input value={keywordDeltaText} onChange={e => setKeywordDeltaText(e.target.value)} className="rounded-xl border border-black/[0.08] px-3 py-2 text-xs" placeholder="增量，如 亲密度:5, 爱意值:2" />
                <input value={keywordNote} onChange={e => setKeywordNote(e.target.value)} className="rounded-xl border border-black/[0.08] px-3 py-2 text-xs" placeholder="备注" />
                <button type="button" className="rounded-xl bg-plum px-3 py-2 text-xs font-bold text-white" onClick={() => {
                  const word = keywordWord.trim()
                  if (!word) { setReactionDeltaError('请先填写敏感词。'); return }
                  const parsed = parseReactionDeltas(keywordDeltaText, bondMetrics)
                  if (parsed.error) { setReactionDeltaError(parsed.error); return }
                  const { deltas } = parsed
                  setReactionDeltaError('')
                  setBondReactions(prev => ({ ...prev, keywords: { ...(prev.keywords || {}), [word]: { deltas, note: keywordNote.trim() } } }))
                  setKeywordWord(''); setKeywordNote(''); setSaved(false); setPublishedId(null)
                }}>添加/覆盖</button>
              </div>
              {Object.entries(bondReactions.keywords || {}).map(([word, config]) => <div key={word} className="flex items-center justify-between rounded-xl bg-white px-3 py-2 text-[11px]">
                <span><b>{word}</b> · {visibleDeltas(config.deltas) || '零增量'}{config.note ? ` · ${config.note}` : ''}</span>
                <button type="button" className="text-rose-600" onClick={() => setBondReactions(prev => { const keywords = { ...(prev.keywords || {}) }; delete keywords[word]; return { ...prev, keywords } })}>删除</button>
              </div>)}
            </div>
            {(() => {
              const reaction = bondReactions[reactionEvent] || { valence: 'neutral', deltas: {}, moodTag: '', note: '' }
              const setReaction = (field, value) => { setBondReactions(prev => ({ ...prev, [reactionEvent]: { ...prev[reactionEvent], [field]: value } })); setSaved(false); setPublishedId(null) }
              const warnings = preview.bondReactionWarnings || []
              return <div className="grid sm:grid-cols-2 gap-3">
                <label className="text-xs text-obsidian/70">反应极性
                  <CustomSelect id="reaction-valence" ariaLabel="反应极性" value={reaction.valence || 'neutral'} onChange={nextValue => setReaction('valence', nextValue)} options={['positive', 'negative', 'neutral', 'mixed'].map(value => ({ value, label: VALENCE_LABELS[value] }))} className="mt-1 w-full" size="sm" />
                </label>
                <label className="text-xs text-obsidian/70">维度增量（使用中文维度名，如「爱意值:4, 性欲:3」）
                  <input value={reactionDeltaDraft} onChange={e => setReactionDeltaDraft(e.target.value)} onBlur={() => {
                    const parsed = parseReactionDeltas(reactionDeltaDraft, bondMetrics)
                    if (parsed.error) { setReactionDeltaError(parsed.error); return }
                    setReactionDeltaError('')
                    setReaction('deltas', parsed.deltas)
                  }} placeholder="如：爱意值:4, 性欲:3" className="mt-1 w-full rounded-xl border border-black/[0.08] px-3 py-2 text-xs" />
                </label>
                {reactionDeltaError && <p className="md:col-span-2 text-xs text-rose-700" role="alert">{reactionDeltaError}</p>}
                <label className="text-xs text-obsidian/70">心情标签
                  <input maxLength="40" value={reaction.moodTag || ''} onChange={e => setReaction('moodTag', e.target.value)} className="mt-1 w-full rounded-xl border border-black/[0.08] px-3 py-2 text-xs" placeholder="如：刺痛退让 · 心口发冷" />
                </label>
                <label className="text-xs text-obsidian/70">创作者备注
                  <input value={reaction.note || ''} onChange={e => setReaction('note', e.target.value)} className="mt-1 w-full rounded-xl border border-black/[0.08] px-3 py-2 text-xs" placeholder="只给创作者，不注入台词" />
                </label>
                <div className="md:col-span-2 rounded-xl bg-lavender/50 px-3 py-2 text-[11px] text-obsidian/70">
                  预览：{Object.entries(reaction.deltas || {}).length ? Object.entries(reaction.deltas).map(([k, v]) => `${metricLabel(k)}${v >= 0 ? '+' : ''}${v}`).join(' · ') : '零增量'}；普通闲聊默认零增量。
                  {reactionEvent === 'insult' && /positive/.test(reaction.valence || '') && <span className="ml-2 text-amber-700">提示：辱骂配置为正向反应，请确认是否为反常规人设。</span>}
                </div>
                {warnings.length > 0 && <div className="md:col-span-2 rounded-xl bg-amber-50 px-3 py-2 text-[11px] text-amber-800">一致性提示：{warnings.join('；')}</div>}
              </div>
            })()}
          </section>

        <details className="space-y-5">
          <summary className="list-none cursor-pointer rounded-2xl bg-white border border-plum/20 px-4 py-3 text-sm font-bold text-obsidian [&::-webkit-details-marker]:hidden">
            实时试聊与动态权重预览
          </summary>
          {/* 实时试聊 + 动态权重 */}
          <section className="bg-white rounded-3xl p-5 md:p-6 border border-black/[0.06]">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 text-sm font-bold text-obsidian">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                实时生成预览
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    playMode === '短期剧本' ? 'bg-obsidian text-white' : 'bg-lavender text-plum'
                  }`}
                >
                  {preview.effectiveStage} · {preview.effectiveScale}
                </span>
              </div>
              <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-lavender text-[#5747a8]">
                {preview.archiveCharCount.toLocaleString()} 字
              </span>
            </div>

            {playMode === '短期剧本' && (
              <div className="mb-3 rounded-2xl bg-lavender/60 p-3 text-xs space-y-1 border border-plum/15">
                <div className="font-bold text-plum inline-flex items-center gap-1">
                  <AppIcon name="target" size={12} /> 通关目标
                </div>
                <div className="text-obsidian/80 leading-relaxed">{preview.effectiveGoal}</div>
              </div>
            )}

            {/* 模板权重条 */}
            <div className="mb-4 p-3 rounded-2xl bg-surface">
              <div className="flex items-center justify-between text-[11px] text-obsidian/55 mb-2">
                <span>当前模板结构权重（{preview.effectiveTypeLabel} · {preview.worldviewObj.label}）</span>
              </div>
              <div className="h-2 rounded-full overflow-hidden flex gap-0.5 bg-black/5">
                <div className="bg-obsidian h-full transition-all" style={{ width: `${preview.weights[0].pct}%` }} />
                <div className="bg-plum h-full transition-all" style={{ width: `${preview.weights[1].pct}%` }} />
                <div className="bg-[#b7a8f5] h-full transition-all" style={{ width: `${preview.weights[2].pct}%` }} />
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2 text-[11px] text-obsidian/65">
                {preview.weights.map((w, i) => (
                  <span key={w.label} className="inline-flex items-center gap-1">
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ background: i === 0 ? '#080909' : i === 1 ? '#6a4bd0' : '#b7a8f5' }}
                    />
                    {w.label} {w.pct}%
                  </span>
                ))}
              </div>
            </div>

            {/* 聊天气泡（已严格对齐关系阶段，并做环境/动作/原话分层） */}
            <div className="rounded-2xl bg-surface p-4 space-y-2.5 min-h-[210px]">
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-obsidian/45 pb-1">
                <span>
                  对齐「{preview.effectiveStage}」阶段开场白 · {burst ? '连发碎片模式' : '单条模式'}
                </span>
                <span className="text-[10px] font-semibold text-plum">
                  环境 / 动作 / 原话已分层
                </span>
              </div>
              {preview.opening.map((line, i) => (
                <div key={`o-${i}`} className="flex justify-start">
                  <div className="max-w-[88%] px-3.5 py-2.5 rounded-2xl rounded-tl-sm bg-white text-obsidian shadow-sm">
                    <FormattedChatContent text={line} compact />
                  </div>
                </div>
              ))}
              <div className="flex justify-end">
                <div className="max-w-[80%] px-3.5 py-2.5 rounded-2xl rounded-tr-sm bg-plum text-white text-sm">
                  我回来了
                </div>
              </div>
              {preview.replySample.map((line, i) => (
                <div key={`r-${i}`} className="flex justify-start">
                  <div className="max-w-[88%] px-3.5 py-2.5 rounded-2xl rounded-tl-sm bg-white text-obsidian shadow-sm">
                    <FormattedChatContent text={line} compact />
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* 群像关系网（仅群像显示：展示各自对你的称呼与关系） */}
          {type === '群像' && (
            <section className="bg-white rounded-3xl p-5 border border-black/[0.06]">
              <div className="flex items-center justify-between mb-3">
                <div className="text-xs font-bold text-obsidian">群像独立称呼与关系网（{preview.relationWeb.length}人）</div>
                <span className="text-[10px] font-semibold text-plum bg-lavender px-2 py-0.5 rounded-full">防串话已锁定</span>
              </div>
              <div className="space-y-2">
                {preview.relationWeb.map((r, i) => (
                  <div key={i} className="text-xs bg-surface rounded-xl px-3 py-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-bold text-obsidian shrink-0">{r.from}</span>
                        <span className="px-2 py-0.5 rounded-full bg-lavender text-plum text-[10px] font-bold shrink-0">
                          喊你「{r.callYou}」
                        </span>
                      </div>
                      <span className="text-[11px] font-semibold text-obsidian/70 truncate">{r.relation}</span>
                    </div>
                    <div className="text-[11px] text-obsidian/50 truncate">{r.bond}</div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 剧本杀开本导览预览 */}
          <section className="bg-white rounded-3xl p-5 border border-black/[0.06]">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-obsidian">
                <AppIcon name="account book" size={14} className="text-plum" />
                配套「剧本杀开本导览」预览
              </div>
              <span className="text-[10px] font-semibold text-obsidian/50">发布后自动生成开聊前必读</span>
            </div>
            <div className="rounded-2xl bg-lavender/50 p-3.5 border border-plum/15 space-y-2">
              <div className="text-xs font-black text-obsidian">{preview.scriptBriefing.bookTitle}</div>
              <div className="text-[11px] text-obsidian/75 leading-relaxed line-clamp-2">
                <span className="font-bold text-plum">你的身份：</span>
                {preview.scriptBriefing.playerRole}
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                <span className="px-2 py-0.5 rounded-full bg-white text-[10px] font-semibold text-obsidian/70">
                  人物关系图谱 {preview.scriptBriefing.relationships.length} 条
                </span>
                <span className="px-2 py-0.5 rounded-full bg-white text-[10px] font-semibold text-obsidian/70">
                  已知线索 {preview.scriptBriefing.knownClues.length} 条
                </span>
                {coverImage && (
                  <span className="px-2 py-0.5 rounded-full bg-obsidian text-white text-[10px] font-semibold">
                    已配立绘封面
                  </span>
                )}
              </div>
            </div>
          </section>

          {/* 专属关系属性初始配置预览（发布后锁定，由 MCP 静默读写） */}
          <section className="bg-white rounded-3xl p-5 border border-black/[0.06] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-obsidian">
                <AppIcon name="lock" size={14} className="text-plum" />
                专属关系属性预览（{bondMetrics.length} 项）
              </div>
              <span className="px-2 py-0.5 rounded-full bg-lavender text-plum text-[10px] font-bold">
                开聊后锁定 · MCP 静默调整
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {bondMetrics.map(m => (
                <div
                  key={m.key}
                  className="px-2.5 py-1 rounded-xl bg-surface border border-black/[0.06] text-[11px] inline-flex items-center gap-1.5"
                >
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: m.barColor }} />
                  <span className="font-semibold text-obsidian">{m.label}</span>
                  <span className="font-black text-plum">{m.initialValue}</span>
                </div>
              ))}
            </div>
            <div className="text-[11px] text-obsidian/50 leading-relaxed">
              每次用户与该角色对话前后，外部 Agent 将通过 <code className="text-plum">get_persona_state</code> / <code className="text-plum">update_bond_metrics</code> 在后台静默参考与调节以上属性，聊天流内不显示过程。
            </div>
          </section>

          {/* 系统自动补全防崩规则摘要 */}
          <section className="bg-white rounded-3xl p-5 md:p-6 border border-black/[0.06]">
            <div className="flex items-center justify-between mb-3">
              <div className="inline-flex items-center gap-1.5 text-sm font-bold text-obsidian">
                <AppIcon name="selected" size={16} className="text-plum" />
                自动补齐规则（防代打 / 防 OOC / 称呼 / 分层）
              </div>
              <button
                onClick={() => setShowDeep(!showDeep)}
                className="text-xs font-semibold text-plum hover:opacity-80"
              >
                {showDeep ? '收起' : '展开'}
              </button>
            </div>

            <div className="space-y-2">
              {preview.rules.slice(0, 4).map((r, i) => (
                <div key={i} className="text-xs text-obsidian/75 bg-surface rounded-xl px-3 py-2 leading-relaxed">
                  • {r}
                </div>
              ))}
            </div>

            {showDeep && (
              <div className="mt-3 pt-3 border-t border-black/[0.06] space-y-2">
                <div className="text-[11px] font-bold text-[#8b84b8]">更多展开模块请看下方「完整档案（支持单项微调）」</div>
                {preview.deepFields.slice(0, 2).map(d => (
                  <div key={d.k} className="text-xs leading-relaxed">
                    <span className="font-bold text-obsidian">{d.k}：</span>
                    <span className="text-obsidian/60 line-clamp-2">{d.v}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </details>
          </details>
        <details className="mt-6 rounded-2xl bg-white border border-black/[0.06] p-4">
          <summary className="cursor-pointer text-sm font-bold text-obsidian flex items-center justify-between gap-2 min-h-[44px]">
            <span className="inline-flex items-center gap-1.5">
              <AppIcon name="smail" size={15} className="text-plum" />
              AI 辅助生成示例对话与故事开端（可选）
            </span>
            <span className="text-[11px] font-semibold text-plum">
              {exampleDialogues.length || storyStarters.length
                ? `已备好 ${exampleDialogues.length} 组对话 · ${storyStarters.length} 条开端`
                : '展开配置'}
            </span>
          </summary>
          <div className="mt-4">
            {renderAiTextAssistCard({ compact: true })}
          </div>
        </details>
        <section className="mt-6 rounded-2xl bg-white border border-dashed border-plum/25 p-5 space-y-3">
          <div className="text-sm font-bold text-obsidian">生成完整档案</div>
          <p className="text-xs text-obsidian/60">当前缺少：{missingRequired.length ? missingRequired.join('、') : '无'}。</p>
          {validationAttempted && missingRequired.length > 0 && <div role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">请补齐：{missingRequired.join('、')}</div>}
          <button type="button" onClick={generateArchive} className="w-full sm:w-auto sm:min-w-[200px] min-h-[48px] btn-primary px-5 py-2.5 text-sm">生成完整档案</button>
        </section>
      </div>
      </div>}
      {/* 完整档案与发布（外貌 / 背景 / 日常 / 情绪 / 规则全补齐，支持改单项不重填） */}
      {step === 2 && generated && (<section className="w-full mt-8 bg-white rounded-[20px] sm:rounded-[24px] p-5 sm:p-6 lg:p-7 border border-black/[0.06] min-w-0" aria-labelledby="workshop-preview-title">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-5 border-b border-black/[0.06]">
          <div className="min-w-0 break-words">
            <div className="text-[11px] font-bold tracking-widest text-[#8b84b8]">
              完整档案与发布 · 系统已展开至约 2000 字（外貌 · 背景 · 日常 · 四维情绪 · 规则全补齐）
            </div>
            <h2 ref={previewHeadingRef} id="workshop-preview-title" tabIndex={-1} className="text-xl font-bold text-obsidian mt-1 flex flex-wrap items-center gap-2.5">
              <span className="min-w-0 break-words">{preview.effectiveName} · 完整展开档案</span>
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-plum text-white">
                {preview.wordTarget}
              </span>
              {editedCount > 0 && (
                <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-obsidian text-white">
                  已单项微调 {editedCount} 项
                </span>
              )}
            </h2>
            <p className="text-xs text-obsidian/55 mt-1">
              展开后不满意任何局部细节，直接点该模块右上角「微调这一项」即可原地修改，不用回上面重新填表。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 min-w-0 lg:justify-end">
            {editedCount > 0 && (
              <button
                type="button"
                onClick={resetAllSections}
                className="btn-ghost px-4 py-2.5 text-xs inline-flex items-center gap-1.5"
              >
                <AppIcon name="refresh" size={13} />
                还原全部系统生成
              </button>
            )}
            <button
              type="button"
              onClick={() => setStep(1)}
              className="btn-ghost px-4 py-2.5 text-xs"
            >返回修改快速设定</button>
            <button
              type="button"
              onClick={copyPrompt}
              className="btn-primary px-5 py-2.5 text-xs inline-flex items-center gap-1.5"
            >
              <AppIcon name={copied ? 'selected' : 'content'} size={14} />
              {copied ? `已复制完整 ${preview.archiveCharCount} 字档案` : '复制完整 2000 字档案'}
            </button>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-6 items-start">
          <div className="min-w-0 space-y-4">
          <div className="grid grid-cols-1 gap-4">
          {preview.archiveSections.map((sec) => {
            const isEditing = editingSectionId === sec.id
            const charLen = sec.content.replace(/\s+/g, '').length
            return (
              <div
                key={sec.id}
                className={`rounded-2xl p-4 md:p-5 border transition ${
                  sec.isEdited
                    ? 'bg-lavender/45 border-plum/30'
                    : 'bg-surface/75 border-black/[0.06]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-obsidian text-white">
                      {sec.category}
                    </span>
                    <h3 className="text-sm font-bold text-obsidian">{sec.title}</h3>
                    {sec.isEdited && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-plum text-white">
                        已微调
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="text-[11px] text-obsidian/45">{charLen} 字</span>
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={() => startEditSection(sec)}
                        className="px-2.5 py-1 rounded-full bg-white border border-black/[0.08] text-[11px] font-semibold text-obsidian hover:border-plum/45 hover:text-plum inline-flex items-center gap-1 transition"
                      >
                        <AppIcon name="edit" size={11} />
                        微调这一项
                      </button>
                    )}
                  </div>
                </div>

                {isEditing ? (
                  <div className="space-y-2.5">
                    <textarea
                      value={draftText}
                      onChange={e => setDraftText(e.target.value)}
                      rows={5}
                      className="w-full rounded-xl bg-white border border-plum/40 p-3 text-xs leading-relaxed text-obsidian outline-none focus:border-plum resize-y"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => saveEditSection(sec.id)}
                          className="px-3.5 py-1.5 rounded-full bg-obsidian text-white text-xs font-bold inline-flex items-center gap-1"
                        >
                          <AppIcon name="selected" size={12} />
                          保存这一项
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingSectionId(null)}
                          className="px-3 py-1.5 rounded-full bg-white border border-black/[0.08] text-xs font-semibold text-obsidian/65"
                        >
                          取消
                        </button>
                      </div>
                      {sec.isEdited && (
                        <button
                          type="button"
                          onClick={() => resetOneSection(sec.id)}
                          className="text-xs font-semibold text-plum hover:opacity-80"
                        >
                          还原系统生成
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="text-xs leading-relaxed text-obsidian/80 whitespace-pre-line break-words">
                    {sec.content}
                  </div>
                )}
              </div>
            )
          })}
          </div>
          {renderAiTextAssistCard()}
          </div>

          <aside className="min-w-0 space-y-5 break-words">
            <section className="rounded-2xl bg-surface/90 border border-black/[0.06] p-4 space-y-4">
              <div>
                <div className="text-xs font-bold text-obsidian inline-flex items-center gap-1.5"><AppIcon name="picture" size={14} className="text-plum" />角色立绘 / 作品封面</div>
                <p className="text-[11px] text-obsidian/50 mt-1">5:7 透明立绘预览，支持本地上传或 AI 一键绘制，发布至广场时使用。</p>
              </div>
              <div className="flex flex-col items-center">
                <label className="relative block w-full max-w-[240px] aspect-[5/7] rounded-2xl overflow-hidden border border-dashed border-plum/35 cursor-pointer" style={{ background: 'radial-gradient(circle at 50% 36%, #fce7e9, #aa97c9 70%, #554c85)' }}>
                  <input type="file" accept="image/*" onChange={handleCoverUpload} disabled={uploadingCover || aiImageBusy} className="sr-only" aria-label="上传角色图片" />
                  {coverImage ? <img src={coverImage} alt="角色封面预览" className="w-full h-full object-contain p-1" /> : <div className="w-full h-full grid place-items-center text-center p-3 text-xs font-bold text-obsidian">上传角色图片</div>}
                  {(uploadingCover || aiImageBusy) && (
                    <span className="absolute inset-0 grid place-items-center bg-black/60 text-white text-xs font-bold">
                      {aiImageBusy ? 'AI 正在绘制立绘…' : '正在抠出人物…'}
                    </span>
                  )}
                </label>
                {coverImage && (
                  <button type="button" onClick={() => { setCoverImage(''); setPublishedId(null) }} className="mt-2 min-h-[44px] px-4 py-1.5 rounded-full bg-white border border-black/[0.08] text-[11px] font-semibold text-obsidian/70 hover:text-rose-600 transition">
                    清除封面
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {SAMPLE_COVERS.map(sc => <button key={sc.src} type="button" onClick={() => { setCoverImage(sc.src); setPublishedId(null) }} className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold ${coverImage === sc.src ? 'bg-obsidian text-white' : 'bg-white text-obsidian/75 border-black/[0.08]'}`}><img src={sc.src} alt={sc.label} className="w-4 h-4 rounded object-contain inline-block mr-1" />{sc.label}</button>)}
              </div>

              <div className="rounded-xl bg-white border border-plum/15 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-plum inline-flex items-center gap-1">
                    <AppIcon name="picture" size={12} /> AI 生成封面 / 头像
                  </span>
                  <span className="text-[10px] font-semibold text-obsidian/50">
                    {aiImageKind === 'avatar' ? '1:1 · 1K' : '3:4 · 2K'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="选择 AI 生图类型">
                  <button
                    type="button"
                    onClick={() => handleAiImageKindChange('cover')}
                    disabled={aiImageBusy}
                    aria-pressed={aiImageKind === 'cover'}
                    className={`min-h-[44px] px-2 py-1.5 rounded-xl text-[11px] font-bold border transition ${
                      aiImageKind === 'cover'
                        ? 'bg-obsidian text-white border-obsidian'
                        : 'bg-surface text-obsidian/75 border-black/[0.06]'
                    }`}
                  >
                    封面立绘 3:4
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAiImageKindChange('avatar')}
                    disabled={aiImageBusy}
                    aria-pressed={aiImageKind === 'avatar'}
                    className={`min-h-[44px] px-2 py-1.5 rounded-xl text-[11px] font-bold border transition ${
                      aiImageKind === 'avatar'
                        ? 'bg-obsidian text-white border-obsidian'
                        : 'bg-surface text-obsidian/75 border-black/[0.06]'
                    }`}
                  >
                    肖像头像 1:1
                  </button>
                </div>
                <label className="block min-w-0 text-[11px] font-bold text-obsidian/65">
                  绘图模型
                  <select
                    value={aiImageModel}
                    onChange={e => setAiImageModel(e.target.value)}
                    disabled={aiImageBusy}
                    aria-label="选择 AI 生图模型"
                    className="mt-1 w-full min-h-[44px] rounded-xl bg-surface border border-black/[0.08] px-3 py-2 text-xs font-semibold text-obsidian outline-none focus:border-plum"
                  >
                    {aiStatus.imageModels.map(m => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </label>
                <div role="group" aria-label="画风预设" className="flex flex-wrap gap-1">{IMAGE_STYLES.map(style => <button key={style} type="button" aria-pressed={imageStyles.includes(style)} onClick={() => setImageStyles(old => old.includes(style) ? old.filter(x => x !== style) : [...old, style])} className={`chip text-[10px] ${imageStyles.includes(style) ? 'active' : ''}`}>{style}</button>)}</div>
                <label className="block min-w-0 text-[11px] font-bold text-obsidian/65">
                  画风 / 画面补充词（可选）
                  <input
                    value={imagePromptNote}
                    onChange={e => setImagePromptNote(e.target.value)}
                    disabled={aiImageBusy}
                    maxLength={240}
                    placeholder="例如：黑色风衣、冷白逆光、雨夜街景"
                    className="mt-1 w-full min-h-[44px] rounded-xl bg-surface border border-black/[0.08] px-3 py-2 text-xs font-normal text-obsidian outline-none focus:border-plum"
                  />
                </label>
                <p className="text-[10px] leading-relaxed text-obsidian/50">
                  自动附带合规约束：成年角色、人物居中、无文字水印、全年龄向安全审美。
                </p>
                <button
                  type="button"
                  onClick={handleAiImageGenerate}
                  disabled={aiImageBusy || uploadingCover || (aiStatus.loaded && !aiStatus.configured)}
                  className="btn-primary w-full min-h-[44px] px-3 py-2 text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <AppIcon name="picture" size={13} />
                  {aiImageBusy ? 'AI 绘制中（约 10-30 秒）…' : `AI 生成${aiImageKind === 'avatar' ? '肖像头像' : '封面立绘'}`}
                </button>
                {aiImageError && (
                  <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200/70 p-2.5 text-[11px] text-rose-700">
                    {aiImageError}
                  </div>
                )}
                {aiImageSuccess && (
                  <div className="rounded-xl bg-lavender/75 border border-plum/15 p-2.5 text-[11px] text-plum font-medium">
                    {aiImageSuccess}
                  </div>
                )}
              </div>

              <label className="block min-w-0 text-[11px] font-bold text-obsidian/65">发布署名<input value={authorName} onChange={e => { setAuthorName(e.target.value); setPublishedId(null) }} className="mt-1 min-h-[44px] w-full rounded-xl bg-white border border-black/[0.08] px-3 py-2 text-xs font-normal" placeholder="如：阿满 / 你的共创昵称" /></label>
              {uploadError && (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold text-rose-600">{uploadError}</div>
                  <button type="button" onClick={() => { setUploadError(''); document.querySelector('input[aria-label="上传角色图片"]')?.click() }} className="btn-ghost min-h-[44px] px-3 py-2 text-xs">
                    重新上传 / 重试抠图
                  </button>
                </div>
              )}
            </section>

            <section className="rounded-2xl bg-white border border-black/[0.06] p-4 space-y-3">
              <div><label className="text-xs font-bold" htmlFor="workshop-tag-search">角色标签 · {tags.length}/10</label>{tags.length >= 10 && <p className="text-[11px] text-rose-700" role="status">已达 10 个标签上限，取消已选标签后可更换</p>}<input id="workshop-tag-search" value={tagSearch} onChange={e => setTagSearch(e.target.value)} placeholder="搜索标签" className="mt-1 min-h-[44px] w-full rounded-xl border px-3 py-2 text-xs" />{Object.entries(TAG_GROUPS).map(([group, options]) => <div key={group} className="mt-2"><div className="text-[10px] text-obsidian/50">{group}</div><div className="flex flex-wrap gap-1 mt-1">{options.filter(tag => tag.includes(tagSearch.trim())).map(tag => <button key={tag} type="button" aria-pressed={tags.includes(tag)} disabled={tags.length >= 10 && !tags.includes(tag)} onClick={() => setTags(old => old.includes(tag) ? old.filter(x => x !== tag) : old.length < 10 ? [...old, tag] : old)} className={`chip text-[10px] disabled:opacity-40 disabled:cursor-not-allowed ${tags.includes(tag) ? 'active' : ''}`}>{tag}</button>)}</div></div>)}</div>
              <fieldset><legend className="text-xs font-bold">可见度</legend>{[['public', '公开到广场'], ['unlisted', '仅链接/短码可见'], ['private', '仅自己可见']].map(([value, label]) => <label key={value} className="flex items-center gap-2 text-xs mt-2"><input type="radio" name="workshop-visibility" checked={visibility === value} onChange={() => setVisibility(value)} />{label}</label>)}</fieldset>
              <HumanVerification onToken={setPublishTurnstileToken} resetKey={publishChallengeKey} />
              <div aria-live="polite">{ruleConflicts.errors.map(message => <p key={message} className="text-xs text-rose-700 break-words">规则冲突：{message}</p>)}{ruleConflicts.warnings.map(message => <p key={message} className="text-xs text-amber-700 break-words">规则提醒：{message}</p>)}</div>
              <p className="text-xs text-obsidian/55">本地保存与发布状态分开显示；发布需登录并完成验证。</p>
              <button type="button" onClick={publishCard} disabled={publishing} className="btn-primary w-full min-h-[48px] px-4 py-3 text-sm disabled:opacity-60">{publishing ? '提交中…' : publishedId ? '已发布到广场 · 点击更新' : '发布至广场'}</button>
              <button type="button" onClick={saveCard} className="btn-ghost w-full min-h-[44px] px-4 py-3 text-sm">{saved ? '已保存到本地' : '保存角色卡'}</button>
              <button type="button" onClick={() => setStep(1)} className="btn-ghost w-full min-h-[44px] px-4 py-3 text-sm">返回修改</button>
              <button type="button" onClick={copyPrompt} className="btn-ghost w-full min-h-[44px] px-4 py-3 text-sm">{copied ? `已复制 ${preview.archiveCharCount} 字` : '一键复制档案'}</button>
              {publishError && <div data-testid="publish-error" className="rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{publishError}</div>}
              {publishStatus && <div data-testid="publish-status" className="rounded-xl bg-lavender/75 p-3 text-xs text-plum">{publishStatus.text}</div>}
              {publishedId && <Link to={`/app/char/${publishedId}`} className="block text-center text-xs font-bold text-plum underline">打开已发布档案 →</Link>}
            </section>
          </aside>
        </div>
      </section>)}
    </AppShell>
  )
}
