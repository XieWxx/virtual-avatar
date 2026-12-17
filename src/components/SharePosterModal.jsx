import React from 'react'
import AppIcon from '../icons/AppIcon'
import { findCharacterById } from '../utils/customPersonas'
import {
  BONDS_UPDATED_EVENT,
  deriveBondChemistry,
  getEffectiveBondSchema,
  getUserBond,
} from '../utils/userBonds'
import { copyPlainText } from '../utils/shortCode'
import {
  SENSITIVE_METRIC_KEYS,
  buildPosterCaption,
  generatePosterPng,
  renderPosterDataUrl,
} from '../utils/posterCanvas'

function ToggleRow({ checked, onChange, title, desc, icon = 'lock', disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={onChange}
      className={`w-full flex items-start justify-between gap-3 rounded-2xl px-3 py-2.5 text-left transition border ${
        checked ? 'bg-lavender/70 border-plum/25' : 'bg-surface border-black/[0.05] hover:border-plum/20'
      } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
    >
      <span className="flex items-start gap-2 min-w-0">
        <AppIcon name={icon} size={14} className="text-plum mt-0.5 shrink-0" />
        <span className="min-w-0">
          <span className="block text-xs font-bold text-obsidian leading-snug">{title}</span>
          {desc && <span className="block text-[10px] text-obsidian/50 leading-relaxed mt-0.5">{desc}</span>}
        </span>
      </span>
      <span
        className={`relative w-9 h-5 rounded-full shrink-0 mt-0.5 transition ${checked ? 'bg-plum' : 'bg-obsidian/15'}`}
      >
        <span
          className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${
            checked ? 'left-[18px]' : 'left-0.5'
          }`}
        />
      </span>
    </button>
  )
}

export default function SharePosterModal({
  open = false,
  onClose,
  initialTemplate = 'bond',
  character = null,
  bond = null,
  schema = null,
  activeMemberName = '',
  activeMember = '',
  achievement = null,
}) {
  const [template, setTemplate] = React.useState('bond')
  const [theme, setTheme] = React.useState('lavender')
  const [posterMode, setPosterMode] = React.useState('pack')
  const [hideSensitive, setHideSensitive] = React.useState(true)
  const [hideValues, setHideValues] = React.useState(false)
  const [includeShortCode, setIncludeShortCode] = React.useState(true)
  const [showMonologue, setShowMonologue] = React.useState(false)
  const [hideClient, setHideClient] = React.useState(false)
  const [metricSelection, setMetricSelection] = React.useState(null)
  const [selectedMember, setSelectedMember] = React.useState('')
  const [result, setResult] = React.useState(null)
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState('')
  const [retryNonce, setRetryNonce] = React.useState(0)
  const [downloading, setDownloading] = React.useState(false)
  const [downloadTip, setDownloadTip] = React.useState('')
  const [copied, setCopied] = React.useState(false)
  const [showFallback, setShowFallback] = React.useState(false)
  const fallbackRef = React.useRef(null)
  const requestIdRef = React.useRef(0)

  const initialMember = React.useMemo(() => {
    if (activeMemberName) return activeMemberName
    if (typeof activeMember === 'string') return activeMember
    return activeMember?.name || ''
  }, [activeMemberName, activeMember])

  const resolvedAchievement = React.useMemo(() => {
    if (!achievement || !achievement.unlocked) return null
    return achievement
  }, [achievement])

  const bondChar = React.useMemo(() => {
    if (character) return character
    if (resolvedAchievement?.charId) return findCharacterById(resolvedAchievement.charId)
    return null
  }, [character, resolvedAchievement])

  const achievementChar = React.useMemo(() => {
    if (!resolvedAchievement) return null
    if (bondChar && bondChar.id === resolvedAchievement.charId) return bondChar
    const found = resolveCharSafe(resolvedAchievement.charId)
    if (found) return found
    return {
      id: resolvedAchievement.charId || '',
      name: resolvedAchievement.charName || '专属角色',
      grad: resolvedAchievement.charGrad || 'linear-gradient(145deg,#6a5cff,#b06bff)',
      isUserPublished: Boolean(resolvedAchievement.isCustomChar),
      playMode: resolvedAchievement.playMode || '',
    }
  }, [resolvedAchievement, bondChar])

  const canBond = Boolean(bondChar && bondChar.id)
  const canAchievement = Boolean(resolvedAchievement && achievementChar)

  // 弹窗打开时重置控制台状态
  React.useEffect(() => {
    if (!open) return
    setTheme('lavender')
    setPosterMode('pack')
    setHideSensitive(true)
    setHideValues(false)
    setIncludeShortCode(true)
    setShowMonologue(false)
    setHideClient(false)
    setMetricSelection(null)
    setResult(null)
    setError('')
    setCopied(false)
    setShowFallback(false)
    setDownloadTip('')
    const memberInit =
      initialMember && bondChar?.groupCast?.some(m => m.name === initialMember)
        ? initialMember
        : bondChar?.groupCast?.[0]?.name || ''
    setSelectedMember(memberInit)
    const prefer =
      initialTemplate === 'achievement' && resolvedAchievement
        ? 'achievement'
        : initialTemplate === 'bond' && canBond
        ? 'bond'
        : canBond
        ? 'bond'
        : canAchievement
        ? 'achievement'
        : 'bond'
    setTemplate(prefer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTemplate, character?.id, achievement?.id])

  const activeTemplate =
    template === 'achievement' && canAchievement
      ? 'achievement'
      : template === 'bond' && canBond
      ? 'bond'
      : canAchievement
      ? 'achievement'
      : 'bond'

  const [bondRev, setBondRev] = React.useState(0)
  React.useEffect(() => {
    if (!open) return
    const sync = () => setBondRev(v => v + 1)
    window.addEventListener(BONDS_UPDATED_EVENT, sync)
    return () => window.removeEventListener(BONDS_UPDATED_EVENT, sync)
  }, [open])

  // 优先读取本地最新羁绊快照（BONDS_UPDATED_EVENT 触发 bondRev 递增后重取），
  // 只有在本地无记录时才回退到父级传入的初始 bond prop。
  const resolvedBond = React.useMemo(() => {
    const fresh = bondChar ? getUserBond(bondChar) : null
    return fresh || bond || null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bond, bondChar, bondRev])

  const resolvedSchema = React.useMemo(() => {
    if (Array.isArray(schema) && schema.length > 0) return schema
    if (bondChar) return getEffectiveBondSchema(bondChar)
    return []
  }, [schema, bondChar])

  const isGroup = Boolean(bondChar?.groupCast && bondChar.groupCast.length > 0)
  const effectiveMember = React.useMemo(() => {
    if (!isGroup) return ''
    if (selectedMember && bondChar.groupCast.some(m => m.name === selectedMember)) return selectedMember
    return bondChar.groupCast[0]?.name || ''
  }, [isGroup, selectedMember, bondChar])

  const activeValues = React.useMemo(() => {
    if (isGroup && effectiveMember && resolvedBond?.memberMetrics?.[effectiveMember]) {
      return resolvedBond.memberMetrics[effectiveMember]
    }
    return resolvedBond?.metrics || {}
  }, [isGroup, effectiveMember, resolvedBond])

  const chemistry = React.useMemo(
    () => deriveBondChemistry(activeValues, bondChar?.scale || ''),
    [activeValues, bondChar]
  )

  const defaultMetricKeys = React.useMemo(() => {
    const sensitiveSet = new Set(SENSITIVE_METRIC_KEYS)
    return resolvedSchema
      .filter(m => !hideSensitive || !sensitiveSet.has(m.key))
      .slice(0, 6)
      .map(m => m.key)
  }, [resolvedSchema, hideSensitive])

  const effectiveMetricKeys = metricSelection === null ? defaultMetricKeys : metricSelection

  const posterOptions = React.useMemo(() => {
    if (!open) return null
    if (activeTemplate === 'achievement') {
      if (!canAchievement) return null
      return {
        template: 'achievement',
        posterMode,
        theme,
        character: achievementChar,
        achievement: resolvedAchievement,
        options: {
        showMonologue: showMonologue === true,
          hideClient,
          includeShortCode,
        },
      }
    }
    if (!canBond) return null
    return {
      template: 'bond',
      posterMode,
      theme,
      character: bondChar,
      bond: resolvedBond || {},
      schema: resolvedSchema,
      activeValues,
      chemistry,
      activeMemberName: effectiveMember,
      options: {
        hideSensitive,
        selectedMetricKeys: (hideSensitive ? effectiveMetricKeys.filter(k => !SENSITIVE_METRIC_KEYS.includes(k)) : effectiveMetricKeys),
        hideValues,
        includeShortCode,
      },
    }
  }, [
    open,
    activeTemplate,
    canAchievement,
    canBond,
    theme,
    posterMode,
    achievementChar,
    resolvedAchievement,
    showMonologue,
    hideClient,
    includeShortCode,
    bondChar,
    resolvedBond,
    resolvedSchema,
    activeValues,
    chemistry,
    effectiveMember,
    hideSensitive,
    effectiveMetricKeys,
    hideValues,
  ])

  const caption = React.useMemo(() => (posterOptions ? buildPosterCaption(posterOptions) : ''), [posterOptions])

  // 生成预览 DataURL
  React.useEffect(() => {
    if (!open || !posterOptions) {
      setResult(null)
      setLoading(false)
      return undefined
    }
    const requestId = ++requestIdRef.current
    setLoading(true)
    setError('')
    renderPosterDataUrl({ ...posterOptions, allowLocalPreview: true })
      .then(res => {
        if (requestId !== requestIdRef.current) return
        setResult(res)
        setLoading(false)
      })
      .catch(err => {
        if (requestId !== requestIdRef.current) return
        setLoading(false)
        setError(err?.message || '海报绘制失败，请重试')
      })
    return () => {
      if (requestId === requestIdRef.current) requestIdRef.current += 1
    }
  }, [open, posterOptions, retryNonce])

  // Esc 关闭 + 锁定背景滚动
  React.useEffect(() => {
    if (!open) return undefined
    const onKey = e => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
    }
  }, [open, onClose])

  // 复制失败兜底 textarea 自动聚焦全选
  React.useEffect(() => {
    if (showFallback && fallbackRef.current) {
      try {
        fallbackRef.current.focus()
        fallbackRef.current.select()
      } catch {
        // ignore
      }
    }
  }, [showFallback])

  if (!open) return null

  const displayName =
    activeTemplate === 'achievement'
      ? achievementChar?.name || resolvedAchievement?.charName || '专属角色'
      : bondChar?.name || '专属角色'
  const localOnly = Boolean((activeTemplate === 'achievement' ? achievementChar : bondChar)?.auditStatus === 'local_only' || !(activeTemplate === 'achievement' ? achievementChar : bondChar)?.serverId && /^(u|local|draft)[-_]/i.test(String((activeTemplate === 'achievement' ? achievementChar : bondChar)?.id || '')))

  const handleToggleHideSensitive = () => {
    const next = !hideSensitive
    if (!next && !window.confirm('关闭防社死后，性欲、恨意值、控制欲等敏感维度可能出现在海报中。仍要继续吗？')) return
    setHideSensitive(next)
    if (next) {
      setMetricSelection(cur => (cur ? cur.filter(k => !SENSITIVE_METRIC_KEYS.includes(k)) : cur))
    }
  }

  const toggleMetricKey = key => {
    setMetricSelection(prev => {
      const base = prev === null ? defaultMetricKeys : prev
      if (base.includes(key)) return base.filter(k => k !== key)
      if (hideSensitive && SENSITIVE_METRIC_KEYS.includes(key)) return prev === null ? base : prev
      if (base.length >= 6) return prev === null ? base : prev
      return [...base, key]
    })
  }

  const handleDownload = async () => {
    if (!posterOptions || downloading) return
    setDownloading(true)
    setDownloadTip('')
    try {
      const out = await generatePosterPng(posterOptions)
      const fileName = `管我一下-${displayName}-${
        activeTemplate === 'bond' ? '羁绊档案' : '心动定格'
      }-${posterMode}.png`
      let href = ''
      let shouldRevoke = false
      if (out.blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        href = URL.createObjectURL(out.blob)
        shouldRevoke = true
      } else if (out.dataUrl) {
        href = out.dataUrl
      }
      if (!href) throw new Error('图片导出失败')
      const a = document.createElement('a')
      a.href = href
      a.download = fileName
      a.rel = 'noopener'
      document.body.appendChild(a)
      a.click()
      a.remove()
      if (shouldRevoke) {
        setTimeout(() => {
          try {
            URL.revokeObjectURL(href)
          } catch {
            // ignore
          }
        }, 2000)
      }
      setDownloadTip(`已导出高清 PNG（${out.width}×${out.height}${out.skipCover ? ' · 已用渐变兜底' : ''}）`)
    } catch (err) {
      setDownloadTip(err?.message || '下载失败，请长按预览图保存')
    } finally {
      setDownloading(false)
    }
  }

  const handleCopyCaption = async () => {
    if (!caption) return
    let ok = false
    try {
      ok = await copyPlainText(caption)
    } catch {
      ok = false
    }
    if (ok) {
      setCopied(true)
      setShowFallback(false)
      setTimeout(() => setCopied(false), 1800)
    } else {
      // 复制失败：绝不显示「已复制」，展开手动复制框
      setCopied(false)
      setShowFallback(true)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/55 backdrop-blur-sm flex items-center justify-center p-3 md:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="生成分享海报"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose?.()
      }}
    >
      <div
        className="w-full max-w-5xl bg-white rounded-3xl shadow-2xl border border-black/[0.08] overflow-hidden popin flex flex-col max-h-[94vh]"
        onMouseDown={e => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between gap-3 px-4 md:px-6 py-3.5 border-b border-black/[0.06] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-2xl bg-lavender text-plum grid place-items-center shrink-0">
              <AppIcon name="picture" size={18} />
            </span>
            <div className="min-w-0">
              <div className="text-sm md:text-base font-black text-obsidian truncate">
                生成分享海报 · {displayName}
              </div>
              <div className="text-[11px] text-obsidian/50 truncate">
                纯前端 Canvas 2D 绘制 · 750×1000 逻辑画布 · 高清 PNG
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭海报弹窗"
            className="w-9 h-9 rounded-full bg-surface grid place-items-center text-obsidian/60 hover:text-obsidian shrink-0"
          >
            <AppIcon name="close_circle" size={18} />
          </button>
        </div>

        {/* 主体：桌面双栏 / 移动上下流式 */}
        <div className="flex-1 overflow-y-auto grid md:grid-cols-[minmax(0,1fr)_350px]">
          {/* 左：预览 */}
          <div className="bg-gradient-to-b from-lavender/80 to-surface/70 px-4 py-5 md:p-6 flex flex-col items-center justify-center">
            <div className="w-full max-w-[330px] sm:max-w-[370px] md:max-w-[400px]">
              <div
                className="relative w-full rounded-[26px] overflow-hidden bg-white/70 border border-black/[0.06] shadow-[0_24px_60px_-28px_rgba(60,40,140,0.45)]"
                style={{ aspectRatio: '3 / 4' }}
              >
                {result?.dataUrl ? (
                  <img
                    src={result.dataUrl}
                    alt="分享海报预览"
                    className="w-full h-full object-contain block select-none"
                    draggable={false}
                  />
                ) : (
                  <div className="absolute inset-0 grid place-items-center text-center px-6">
                    {error ? (
                      <div>
                        <AppIcon name="warn" size={28} className="text-rose-400 mx-auto" />
                        <div className="text-xs font-bold text-obsidian/70 mt-2">{error}</div>
                        <button
                          type="button"
                          onClick={() => setRetryNonce(n => n + 1)}
                          className="mt-3 px-4 py-1.5 rounded-full bg-obsidian text-white text-[11px] font-bold"
                        >
                          重新绘制
                        </button>
                      </div>
                    ) : (
                      <div>
                        <AppIcon name="refresh" size={26} className="text-plum mx-auto animate-spin" />
                        <div className="text-xs font-semibold text-obsidian/55 mt-2">正在绘制高清海报…</div>
                      </div>
                    )}
                  </div>
                )}
                {loading && result?.dataUrl && (
                  <div className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-full bg-black/55 text-white text-[10px] font-bold inline-flex items-center gap-1">
                    <AppIcon name="refresh" size={10} className="animate-spin" /> 重绘中
                  </div>
                )}
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-obsidian/50">
                <span>
                  {result ? `输出尺寸：${result.width}×${result.height} px · PNG` : '正在准备画布…'}
                </span>
                <span className="inline-flex items-center gap-1">
                  <AppIcon name="no_eye" size={12} />
                  手机端可长按预览图保存
                </span>
              </div>
            </div>
          </div>

          {/* 右：控制台 */}
          <div className="p-4 md:p-5 space-y-4 md:border-l border-black/[0.06] bg-white">
            {!canBond && !canAchievement && (
              <div className="rounded-2xl bg-surface p-4 text-xs text-obsidian/60">
                暂无可生成海报的角色或已解锁成就。
              </div>
            )}

            {/* 模板切换 */}
            {canBond && canAchievement ? (
              <div>
                <div className="text-[11px] font-bold text-obsidian/45 tracking-wider mb-2">海报模板</div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTemplate('bond')}
                    className={`rounded-2xl px-3 py-2.5 text-xs font-bold inline-flex items-center justify-center gap-1.5 border transition ${
                      activeTemplate === 'bond'
                        ? 'bg-obsidian text-white border-obsidian'
                        : 'bg-surface text-obsidian/65 border-black/[0.06] hover:border-plum/25'
                    }`}
                  >
                    <AppIcon name="target" size={14} />
                    羁绊档案海报
                  </button>
                  <button
                    type="button"
                    onClick={() => setTemplate('achievement')}
                    className={`rounded-2xl px-3 py-2.5 text-xs font-bold inline-flex items-center justify-center gap-1.5 border transition ${
                      activeTemplate === 'achievement'
                        ? 'bg-obsidian text-white border-obsidian'
                        : 'bg-surface text-obsidian/65 border-black/[0.06] hover:border-plum/25'
                    }`}
                  >
                    <AppIcon name="koubei" size={14} />
                    心动定格海报
                  </button>
                </div>
              </div>
            ) : (
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-lavender text-plum text-[11px] font-bold">
                <AppIcon name={activeTemplate === 'achievement' ? 'koubei' : 'target'} size={13} />
                {activeTemplate === 'achievement' ? '心动定格海报' : 'User × Persona 羁绊档案海报'}
              </div>
            )}

            {/* 三种视觉模式 */}
            <div>
              <div className="text-[11px] font-bold text-obsidian/45 tracking-wider mb-2">视觉模式</div>
              <div className="flex gap-3">
                {[['pack', '拆包卡片'], ['receipt', '票据'], ['cinema', '电影海报']].map(([mode, label]) => <button key={mode} type="button" onClick={() => setPosterMode(mode)} aria-pressed={posterMode === mode} className={`w-24 h-32 rounded-xl p-1.5 border-2 text-left ${posterMode === mode ? 'border-[#6a4bd0]' : 'border-black/[0.08]'}`}><span className={`relative block h-24 rounded-lg overflow-hidden ${mode === 'receipt' ? 'bg-[#fffaf0]' : mode === 'cinema' ? 'bg-[#151522]' : 'bg-[#191725]'}`}><span className={`absolute inset-1.5 rounded border ${mode === 'pack' ? 'border-[#c5baff]' : mode === 'receipt' ? 'border-dashed border-[#928b80]' : 'border-white/20'}`} /><span className={`absolute ${mode === 'receipt' ? 'right-2 top-2 w-4 h-4 rounded bg-[#d7cfc2]' : 'left-1/2 top-3 -translate-x-1/2 w-12 h-10 rounded-full bg-gradient-to-br from-[#d8c9f7] to-[#8c76bd]'}`} /><span className={`absolute ${mode === 'receipt' ? 'left-2 top-3 w-12 h-2 bg-[#25221f]' : 'left-2 right-2 bottom-4 h-2 rounded bg-white/80'}`} /><span className={`absolute ${mode === 'receipt' ? 'right-2 bottom-2 w-6 h-6 bg-white border border-[#25221f]' : 'right-2 bottom-2 w-6 h-6 bg-white'}`} /></span><span className="block text-[10px] font-bold mt-1 text-center">{label}</span></button>)}
              </div>
            </div>


            {/* 群像成员切换（模板 A） */}
            {activeTemplate === 'bond' && isGroup && (
              <div>
                <div className="text-[11px] font-bold text-obsidian/45 tracking-wider mb-2">
                  群像成员视角
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {bondChar.groupCast.map(m => {
                    const active = effectiveMember === m.name
                    return (
                      <button
                        key={m.name}
                        type="button"
                        onClick={() => setSelectedMember(m.name)}
                        className={`px-3 py-1.5 rounded-full text-[11px] font-bold border transition ${
                          active
                            ? 'bg-plum text-white border-plum'
                            : 'bg-surface text-obsidian/65 border-black/[0.06] hover:border-plum/25'
                        }`}
                      >
                        {m.name}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {/* 隐私防社死开关区 */}
            <div className="space-y-2">
              <div className="text-[11px] font-bold text-obsidian/45 tracking-wider flex items-center gap-1.5">
                <AppIcon name="lock" size={12} className="text-plum" />
                隐私防社死设置
              </div>

              {activeTemplate === 'bond' && (
                <>
                  <ToggleRow
                    icon={hideSensitive ? 'no_eye' : 'eye'}
                    checked={hideSensitive}
                    onChange={handleToggleHideSensitive}
                    title="隐藏敏感维度（防社死）"
                    desc="自动隐藏 性欲 / 恨意值 / 控制欲，不绘制到海报里"
                  />
                  <ToggleRow
                    icon="no_eye"
                    checked={hideValues}
                    onChange={() => setHideValues(v => !v)}
                    title="隐藏精确数值（仅晒定性/进度条）"
                    desc="只保留进度条与定性短句，不出现具体分数"
                  />
                  <div className="rounded-2xl bg-surface border border-black/[0.05] p-3">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-xs font-bold text-obsidian inline-flex items-center gap-1.5">
                        <AppIcon name="collection" size={13} className="text-plum" />
                        手动勾选展示维度（最多 6 项）
                      </span>
                      <span className="text-[10px] font-bold text-plum">
                        {effectiveMetricKeys.length}/6
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {resolvedSchema.map(m => {
                        const isSensitive = SENSITIVE_METRIC_KEYS.includes(m.key)
                        const blockedBySensitive = hideSensitive && isSensitive
                        const checked = effectiveMetricKeys.includes(m.key)
                        const atMax = !checked && effectiveMetricKeys.length >= 6
                        const disabled = blockedBySensitive || atMax
                        return (
                          <button
                            key={m.key}
                            type="button"
                            disabled={disabled}
                            aria-pressed={checked}
                            onClick={() => toggleMetricKey(m.key)}
                            className={`px-2.5 py-1.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 border transition ${
                              checked
                                ? 'bg-obsidian text-white border-obsidian'
                                : 'bg-white text-obsidian/60 border-black/[0.08] hover:border-plum/30'
                            } ${disabled ? 'opacity-40 cursor-not-allowed' : ''}`}
                          >
                            <span
                              className={`w-3.5 h-3.5 rounded-md grid place-items-center border ${
                                checked ? 'bg-white/20 border-white/40 text-white' : 'border-black/15 text-transparent'
                              }`}
                            >
                              <AppIcon name="selected" size={9} />
                            </span>
                            {m.label}
                            {isSensitive && <span className="text-[9px] opacity-75">敏感</span>}
                          </button>
                        )
                      })}
                    </div>
                    {hideSensitive && (
                      <div className="text-[10px] text-obsidian/45 mt-2 leading-relaxed">
                        开启防社死后，性欲 / 恨意值 / 控制欲 已被自动隐藏并禁用勾选。
                      </div>
                    )}
                  </div>
                </>
              )}

              {activeTemplate === 'achievement' && (
                <>
                  <ToggleRow
                    icon="smail"
                    checked={showMonologue}
                    onChange={() => { if (!showMonologue && !window.confirm('开启后，角色私密独白会出现在海报中。仍要继续吗？')) return; setShowMonologue(v => !v) }}
                    title="展示内心独白"
                    desc="在海报便签区保留角色私密独白"
                  />
                  <ToggleRow
                    icon={hideClient ? 'no_eye' : 'eye'}
                    checked={hideClient}
                    onChange={() => setHideClient(v => !v)}
                    title="隐藏解锁客户端"
                    desc="不暴露解锁时使用的客户端 / MCP 来源"
                  />
                </>
              )}

              <ToggleRow
                icon="key"
                checked={includeShortCode}
                onChange={() => setIncludeShortCode(v => !v)}
                title="附带 6 位唤醒短码"
                desc="在底部展示「管我一下 + 短码」，方便好友直接唤醒角色"
              />
            </div>

            {/* 导出操作 */}
            <div className="space-y-2 pt-1">
              {localOnly && <div role="status" className="rounded-xl bg-[#fff7e8] text-[#7c571c] border border-[#efd39c] p-3 text-xs leading-relaxed">发布至广场后即可生成可扫码直达的分享海报。</div>}
              <button
                type="button"
                disabled={!posterOptions || localOnly || downloading || loading || Boolean(error)}
                onClick={handleDownload}
                className="w-full py-3 rounded-2xl bg-obsidian text-white text-sm font-bold inline-flex items-center justify-center gap-2 hover:opacity-92 disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                <AppIcon name="downland" size={16} />
                {downloading ? '正在导出高清 PNG…' : '下载高清 PNG'}
              </button>
              <div className="text-[10px] text-obsidian/45 text-center leading-relaxed">
                建议使用系统浏览器打开；移动端可直接长按上方预览图保存到相册。
              </div>

              <button
                type="button"
                disabled={!caption}
                onClick={handleCopyCaption}
                className="w-full py-2.5 rounded-2xl bg-lavender text-plum text-xs font-bold inline-flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-40 transition"
              >
                <AppIcon name={copied ? 'selected' : 'content'} size={14} />
                {copied ? '已复制配图文案' : '复制配图文案'}
              </button>

              {showFallback && (
                <div className="rounded-2xl border border-plum/20 bg-surface p-2">
                  <div className="text-[10px] font-bold text-plum mb-1.5 px-1">
                    自动复制受限，请在下方手动复制：
                  </div>
                  <textarea
                    ref={fallbackRef}
                    readOnly
                    value={caption}
                    rows={5}
                    onFocus={e => e.target.select()}
                    className="w-full rounded-xl bg-white border border-black/[0.08] p-2.5 text-[11px] leading-relaxed text-obsidian outline-none resize-none font-mono"
                  />
                </div>
              )}

              {downloadTip && (
                <div className="text-[11px] font-semibold text-plum text-center leading-relaxed">
                  {downloadTip}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function resolveCharSafe(id) {
  try {
    return findCharacterById(id)
  } catch {
    return null
  }
}
