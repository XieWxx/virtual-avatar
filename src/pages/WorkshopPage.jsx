import React from 'react'
import { Link } from 'react-router-dom'
import { AppShell, PageHead } from '../components'
import FormattedChatContent from '../components/FormattedChatContent'
import AppIcon from '../icons/AppIcon'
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
} from '../utils/userBonds'

import {
  API_BOOTSTRAP_EVENT, getSessionKey, getSessionTag, PENDING_LOGOUT_KEY,
  SESSION_CHANGED_EVENT, SESSION_TOKEN_KEY, USER_INFO_KEY,
} from '../utils/apiClient'

const SAMPLE_COVERS = [
  { label: '暖光系', src: '/holo-pack/assets/characters/mochi.png' },
  { label: '酷感系', src: '/holo-pack/assets/characters/blaze.png' },
  { label: '智性系', src: '/holo-pack/assets/characters/saturn.png' },
  { label: '温柔系', src: '/holo-pack/assets/characters/helios.png' },
]

export default function WorkshopPage() {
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

  // 5 项轻输入（空则使用该类型默认值实时预览）
  const [name, setName] = React.useState(PRESET_BY_TYPE['年下'].name)
  const [callYou, setCallYou] = React.useState(PRESET_BY_TYPE['年下'].callYou)
  const [relation, setRelation] = React.useState(PRESET_BY_TYPE['年下'].relation)
  const [quote, setQuote] = React.useState(PRESET_BY_TYPE['年下'].quote)
  const [extra, setExtra] = React.useState(PRESET_BY_TYPE['年下'].extra)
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

  const [showDeep, setShowDeep] = React.useState(true)
  const [copied, setCopied] = React.useState(false)
  const [saved, setSaved] = React.useState(false)
  const [publishing, setPublishing] = React.useState(false)
  const [publishStatus, setPublishStatus] = React.useState(null)
  const [publishError, setPublishError] = React.useState('')

  const currentWorldviewObj = WORLDVIEW_DETAILS.find(w => w.id === worldview) || WORLDVIEW_DETAILS[0]
  const currentFlavors = PLAY_FLAVORS[playMode] || PLAY_FLAVORS['长期陪伴']

  const applyPreset = (nextType, nextWorldview = worldview) => {
    const p = PRESET_BY_TYPE[nextType]
    const wvObj = WORLDVIEW_DETAILS.find(w => w.id === nextWorldview) || WORLDVIEW_DETAILS[0]
    const effectiveAncient = nextWorldview === '__custom__' ? customWorldviewAncient : wvObj.ancient
    const nextScale = nextType === '纯爱' ? '纯爱清水' : p.scale
    const nextStage = p.stage || '热恋确认'
    setType(nextType)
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
    setSectionOverrides({})
    setEditingSectionId(null)
    setSaved(false)
    setPublishedId(null)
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
      // 在线时上传到服务端（返回 /uploads/... 站内路径），离线时回退为本地 DataURL
      const url = await uploadCoverViaApi(file)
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
  })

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
    try {
      await navigator.clipboard.writeText(preview.compiledPrompt)
    } catch {}
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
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
        scenarioHook,
        scenarioGoal,
        bondMetrics,
      },
      preview,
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
    const startKey = getSessionKey()
    const stillCurrent = () => canWriteEditor() && startKey === getSessionKey()
    setPublishError('')
    setPublishStatus(null)
    setPublishing(true)
    const persona = buildCurrentPersona()
    try {
      const result = await publishPersonaViaApi(persona, {
        isEdit: Boolean(publishedId && String(publishedId).startsWith('user_')),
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
      if (canWriteEditor()) setPublishing(false)
    }
  }

  const editedCount = Object.keys(sectionOverrides).length

  const inputCls =
    'w-full rounded-2xl bg-surface border border-black/[0.08] px-4 py-3 text-sm text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35 transition'

  return (
    <AppShell>
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3">
        <PageHead
          title="创作工坊"
          subtitle="先定细化流派、原型反差、关系阶段与世界观舞台，再填 5 项核心设定，系统自动展开约 2000 字完整档案（支持单项微调）"
        />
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

      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* 左侧：细化配置 + 5项核心填写 */}
        <div className="lg:col-span-7 space-y-5">
          {/* ① 模式流派、原型与语气、关系阶段、世界观舞台 */}
          <section className="bg-white rounded-3xl p-5 md:p-6 border border-black/[0.06] space-y-6">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] font-bold tracking-widest text-[#8b84b8]">
                  STEP 01 · 玩法流派、原型反差、关系阶段与世界观舞台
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
              <div className="grid grid-cols-2 gap-2 mt-2.5">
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
                  className={`col-span-2 p-2.5 rounded-2xl border text-left transition flex items-center justify-between gap-2 ${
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
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {PERSONA_TYPES.map(t => {
                  const active = type === t.id
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => applyPreset(t.id, worldview)}
                      className={`p-3 rounded-2xl border text-left transition ${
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
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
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
                  className={`col-span-2 sm:col-span-4 p-2.5 rounded-2xl border text-left transition flex items-center justify-between gap-2 ${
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

          {/* ② 用户只需填 5 项 + 角色画像上传 */}
          <section className="bg-white rounded-3xl p-5 md:p-6 border border-black/[0.06]">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
              <div>
                <div className="text-[11px] font-bold tracking-widest text-[#8b84b8]">STEP 02 · 轻填写不填表 + 立绘封面</div>
                <h2 className="text-lg font-bold text-obsidian mt-0.5">
                  {type === '群像' ? `只需填 5 项（含 ${cast.length} 位独立称呼/关系卡）` : '只需填这 5 项，系统自动展开约 2000 字'}
                </h2>
              </div>
              <span className="text-xs text-plum font-semibold bg-lavender px-3 py-1 rounded-full">
                已实时生成 {preview.archiveCharCount.toLocaleString()} 字完整档案 ↓
              </span>
            </div>

            {type === '群像' ? (
              <div className="space-y-4">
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
                              className="w-7 h-7 rounded-xl bg-white border border-black/[0.07] text-obsidian/45 hover:text-rose-600 hover:border-rose-200 grid place-items-center shrink-0 transition"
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
                      onChange={e => setCallYou(e.target.value)}
                      className={inputCls}
                      placeholder={preview.isAncient ? '如：姑娘 / 师姐' : '如：姐姐'}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-obsidian/70 mb-1.5">③ 一句话关系定位</label>
                  <input value={relation} onChange={e => setRelation(e.target.value)} className={inputCls} placeholder="一句话说明你们是什么关系" />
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
                  <input value={quote} onChange={e => setQuote(e.target.value)} className={inputCls} placeholder="写一句最像他的话" />
                </div>

                {type !== '女性' && (
                  <div>
                    <label className="block text-xs font-bold text-obsidian/70 mb-1.5">
                      ⑤ {type === '纯爱' ? '日常作息与碎事记忆（已删占有欲）' : '雷点底线 / 核心规则补充'}
                    </label>
                    <input
                      value={extra}
                      onChange={e => setExtra(e.target.value)}
                      className={inputCls}
                      placeholder={type === '纯爱' ? '如：十一点催喝热牛奶、记得你不吃香菜' : '如：严禁代打、不查手机不限制社交'}
                    />
                  </div>
                )}
              </div>
            )}

            {/* 角色立绘 / 作品封面上传（发布广场与详情页全息卡展示） */}
            <div className="mt-5 rounded-2xl p-4 bg-surface/90 border border-black/[0.06] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-obsidian inline-flex items-center gap-1.5">
                    <AppIcon name="picture" size={14} className="text-plum" />
                    角色立绘 / 作品封面图片（发布到广场展示用）
                  </div>
                  <div className="text-[11px] text-obsidian/50 mt-0.5">
                    支持本地上传 JPG/PNG/WebP 立绘或头像，自动压缩保存并在广场瀑布流、全息卡正面与试聊页展示
                  </div>
                </div>
                {coverImage && (
                  <button
                    type="button"
                    onClick={() => {
                      setCoverImage('')
                      setPublishedId(null)
                    }}
                    className="px-2.5 py-1 rounded-full bg-white border border-black/[0.08] text-[11px] font-semibold text-obsidian/65 hover:text-rose-600 transition"
                  >
                    移除图片
                  </button>
                )}
              </div>

              <div className="grid sm:grid-cols-[132px_1fr] gap-4 items-center">
                <label className="relative block aspect-[3/4] rounded-2xl overflow-hidden bg-white border border-dashed border-plum/35 hover:border-plum cursor-pointer group transition">
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleCoverUpload}
                    className="sr-only"
                    aria-label="上传角色图片"
                  />
                  {coverImage ? (
                    <>
                      <img
                        src={coverImage}
                        alt="角色封面预览"
                        className={`w-full h-full ${coverImage.includes('/holo-pack/') ? 'object-contain p-2 bg-lavender/40' : 'object-cover'}`}
                      />
                      <span className="absolute inset-x-2 bottom-2 py-1 rounded-full bg-black/65 text-white text-[10px] font-bold text-center backdrop-blur-sm opacity-90 group-hover:opacity-100">
                        点击更换图片
                      </span>
                    </>
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center">
                      <span className="w-9 h-9 rounded-full bg-lavender text-plum grid place-items-center mb-1.5">
                        <AppIcon name="picture" size={17} />
                      </span>
                      <span className="text-xs font-bold text-obsidian">
                        {uploadingCover ? '正在压缩…' : '上传角色图片'}
                      </span>
                      <span className="text-[10px] text-obsidian/45 mt-0.5">竖图 3:4 效果最佳</span>
                    </div>
                  )}
                </label>

                <div className="space-y-3">
                  <div>
                    <div className="text-[11px] font-bold text-obsidian/65 mb-1.5">或直接选用原型立绘示例：</div>
                    <div className="flex flex-wrap gap-2">
                      {SAMPLE_COVERS.map(sc => {
                        const active = coverImage === sc.src
                        return (
                          <button
                            key={sc.src}
                            type="button"
                            onClick={() => {
                              setCoverImage(sc.src)
                              setPublishedId(null)
                            }}
                            className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold inline-flex items-center gap-1.5 transition ${
                              active
                                ? 'bg-obsidian text-white border-obsidian'
                                : 'bg-white text-obsidian/75 border-black/[0.08] hover:border-plum/35'
                            }`}
                          >
                            <img src={sc.src} alt={sc.label} className="w-4 h-4 rounded object-contain" />
                            {sc.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-obsidian/65 mb-1">发布署名（展示在广场笔记角标）</label>
                    <input
                      value={authorName}
                      onChange={e => {
                        setAuthorName(e.target.value)
                        setPublishedId(null)
                      }}
                      className="w-full rounded-xl bg-white border border-black/[0.08] px-3 py-2 text-xs text-obsidian outline-none focus:border-plum/50"
                      placeholder="如：阿满 / 你的共创昵称"
                    />
                  </div>
                  {uploadError && (
                    <div className="text-[11px] font-semibold text-rose-600">{uploadError}</div>
                  )}
                </div>
              </div>
            </div>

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

            {/* 底部操作 */}
            <div className="mt-6 pt-5 border-t border-black/[0.06] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    onClick={publishCard}
                    disabled={publishing}
                    className="btn-primary px-6 py-3 text-sm inline-flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    <AppIcon name="send" size={15} />
                    {publishing
                      ? '提交中…'
                      : publishedId
                        ? '已发布到广场 · 点击更新'
                        : '发布到广场展示'}
                  </button>
                  <button type="button" onClick={saveCard} className="btn-ghost px-5 py-3 text-sm inline-flex items-center gap-2">
                    <AppIcon name="selected" size={15} />
                    {saved ? '已保存到本地' : '保存角色卡'}
                  </button>
                  <button type="button" onClick={copyPrompt} className="btn-ghost px-4 py-3 text-sm inline-flex items-center gap-2">
                    <AppIcon name="content" size={15} />
                    {copied ? `已复制 ${preview.archiveCharCount} 字` : '一键复制档案'}
                  </button>
                </div>
                <Link to="/app/holo" className="text-xs font-semibold text-plum hover:opacity-80 inline-flex items-center gap-1">
                  去拆包体验 <AppIcon name="right" size={13} />
                </Link>
              </div>

              {/* 机审拦截 / 审核状态提示 */}
              {publishError && (
                <div
                  data-testid="publish-error"
                  className="rounded-2xl px-3.5 py-3 text-xs font-semibold leading-relaxed"
                  style={{ background: '#fef2f2', color: '#b91c1c', border: '1px solid rgba(185,28,28,.18)' }}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <AppIcon name="warn" size={13} />
                    {publishError}
                  </span>
                </div>
              )}

              {publishStatus && (
                <div
                  data-testid="publish-status"
                  className={`rounded-2xl px-3.5 py-3 text-xs font-semibold leading-relaxed ${
                    publishStatus.type === 'success'
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                      : publishStatus.type === 'pending'
                        ? 'bg-lavender/75 text-plum border border-plum/25'
                        : 'bg-surface text-obsidian/70 border border-black/[0.06]'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <AppIcon name={publishStatus.type === 'success' ? 'selected' : 'calendar'} size={13} />
                    {publishStatus.text}
                  </span>
                </div>
              )}

              {publishedId && (
                <div className="rounded-2xl bg-lavender/75 border border-plum/25 p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-obsidian font-semibold inline-flex items-center gap-2">
                    <AppIcon name="selected" size={15} className="text-plum" />
                    <span>
                      「{preview.effectiveName}」已发布！已携带{coverImage ? '你的角色立绘与' : ''}剧本杀开本导览上架至发现广场。
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to="/app?tab=square"
                      className="px-3.5 py-1.5 rounded-full bg-white text-obsidian text-xs font-bold border border-black/[0.08] hover:border-plum/40 transition"
                    >
                      去广场看瀑布流 →
                    </Link>
                    <Link
                      to={`/app/char/${publishedId}`}
                      className="px-3.5 py-1.5 rounded-full bg-obsidian text-white text-xs font-bold hover:opacity-90 transition"
                    >
                      打开剧本杀开本页 →
                    </Link>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>

        {/* 右侧：实时生成引擎预览 + 系统自动补全 */}
        <div className="lg:col-span-5 space-y-5 lg:sticky lg:top-24">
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
        </div>
      </div>

      {/* STEP 03 · 展开后的完整约 2000 字档案（外貌 / 背景 / 日常 / 情绪 / 规则全补齐，支持改单项不重填） */}
      <section className="mt-8 bg-white rounded-3xl p-5 md:p-7 border border-black/[0.06]">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-5 border-b border-black/[0.06]">
          <div>
            <div className="text-[11px] font-bold tracking-widest text-[#8b84b8]">
              STEP 03 · 系统已展开至约 2000 字完整人设档案（外貌 · 背景 · 日常 · 四维情绪 · 规则全补齐）
            </div>
            <h2 className="text-xl font-bold text-obsidian mt-1 flex flex-wrap items-center gap-2.5">
              <span>{preview.effectiveName} · 完整展开档案</span>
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
          <div className="flex flex-wrap items-center gap-2 shrink-0">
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
              onClick={copyPrompt}
              className="btn-primary px-5 py-2.5 text-xs inline-flex items-center gap-1.5"
            >
              <AppIcon name={copied ? 'selected' : 'content'} size={14} />
              {copied ? `已复制完整 ${preview.archiveCharCount} 字档案` : '复制完整 2000 字档案'}
            </button>
          </div>
        </div>

        <div className="mt-6 grid md:grid-cols-2 gap-4">
          {preview.archiveSections.map((sec, idx) => {
            const isEditing = editingSectionId === sec.id
            const charLen = sec.content.replace(/\s+/g, '').length
            return (
              <div
                key={sec.id}
                className={`rounded-2xl p-4 md:p-5 border transition ${
                  idx === preview.archiveSections.length - 1 ? 'md:col-span-2' : ''
                } ${
                  sec.isEdited
                    ? 'bg-lavender/45 border-plum/30'
                    : 'bg-surface/75 border-black/[0.06]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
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
                  <div className="flex items-center gap-2">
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
                      <div className="flex items-center gap-2">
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
                  <div className="text-xs leading-relaxed text-obsidian/80 whitespace-pre-line">
                    {sec.content}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </section>
    </AppShell>
  )
}
