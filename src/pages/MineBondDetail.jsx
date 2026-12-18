import React from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import AppIcon from '../icons/AppIcon'
import SharePosterModal from '../components/SharePosterModal'
import { fetchPersonaDetailFromApi, findCharacterById, PERSONAS_UPDATED_EVENT } from '../utils/customPersonas'
import {
  BOND_METRIC_GROUPS,
  BONDS_UPDATED_EVENT,
  deriveBondChemistry,
  getBondReadonlyBehaviors,
  getEffectiveBondSchema,
  getUserBond,
  resetUserBond,
  syncBondFromApi,
} from '../utils/userBonds'
import {
  PRIVATE_MEMORIES_EVENT,
  PRIVATE_MEMORY_MAX_LENGTH,
  addPrivateMemory,
  deletePrivateMemory,
  getPrivateMemories,
  syncPrivateMemories,
  updatePrivateMemory,
} from '../utils/privateMemories'
import { ACHIEVEMENTS_UPDATED_EVENT, getAchievementsByCharId, syncAchievementsFromApi } from '../utils/userAchievements'
import { resolveCharacterArt } from '../utils/characterArt'
import { CATEGORY_LABELS } from '../utils/personaTools'

const emptyMemoryMeta = { layer: 'core', category: 'general', keywords: '', expiresAt: '', fieldKey: '', fieldValue: '' }
const memoryMetaFrom = item => ({ layer: item.layer || 'core', category: item.category || 'general', keywords: (item.keywords || []).join(', '), expiresAt: item.expiresAt || '', fieldKey: Object.keys(item.fields || {})[0] || '', fieldValue: Object.values(item.fields || {})[0] || '' })
const memoryMetaPayload = meta => ({ layer: meta.layer, category: meta.category, keywords: meta.keywords.split(/[,，]/).map(s => s.trim()).filter(Boolean), expiresAt: meta.expiresAt, fields: meta.fieldKey.trim() ? { [meta.fieldKey.trim()]: meta.fieldValue.trim() } : {} })
function MemoryMetaEditor({ value, onChange }) {
  const set = (key, next) => onChange({ ...value, [key]: next })
  return <details className="mt-2 rounded-xl bg-[#f0eefa] p-3 text-xs"><summary className="min-h-[44px] cursor-pointer font-bold text-plum">结构化信息 · 可选</summary><div className="grid gap-2 sm:grid-cols-2"><label>记忆层级<select className="mt-1 min-h-[44px] w-full rounded-lg border p-2" value={value.layer} onChange={e => set('layer', e.target.value)}><option value="core">核心常驻</option><option value="situational">情景短期</option></select></label><label>分类<select className="mt-1 min-h-[44px] w-full rounded-lg border p-2" value={value.category} onChange={e => set('category', e.target.value)}>{['general', 'call', 'diet', 'promise', 'date', 'taboo'].map(key => <option key={key} value={key}>{CATEGORY_LABELS[key]}</option>)}</select></label><label>关键词<input className="mt-1 min-h-[44px] w-full rounded-lg border p-2" value={value.keywords} onChange={e => set('keywords', e.target.value)} placeholder="逗号分隔" /></label><label>到期日期<input type="date" className="mt-1 min-h-[44px] w-full rounded-lg border p-2" value={value.expiresAt} onChange={e => set('expiresAt', e.target.value)} /></label><label>补充字段名<input className="mt-1 min-h-[44px] w-full rounded-lg border p-2" value={value.fieldKey} onChange={e => set('fieldKey', e.target.value)} /></label><label>补充字段值<input className="mt-1 min-h-[44px] w-full rounded-lg border p-2" value={value.fieldValue} onChange={e => set('fieldValue', e.target.value)} /></label></div><p className="mt-2 text-obsidian/60">情景记忆到期后可归档，并会在我的页面提醒。</p></details>
}

const SOURCE_META = {
  seed: { label: '初识档案', cls: 'bg-lavender text-plum' },
  user: { label: '我记下的', cls: 'bg-white text-obsidian/60 border border-black/[0.06]' },
  mcp: { label: 'MCP 静默记录', cls: 'bg-emerald-50 text-emerald-700 border border-emerald-200/70' },
}

function formatMemoryDate(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso)
  return d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
}

function clampMetric(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(100, Math.round(n)))
}

function SoftHeader({ right }) {
  return (
    <header
      className="sticky top-0 z-40 backdrop-blur-xl border-b"
      style={{ background: 'rgba(240,238,250,0.88)', borderColor: 'rgba(8,9,9,0.07)' }}
    >
      <div className="max-w-4xl mx-auto px-4 md:px-6 h-16 flex items-center justify-between gap-3">
        <Link
          to="/app/mine"
          className="inline-flex items-center gap-1.5 text-sm font-bold text-obsidian/70 hover:text-plum transition shrink-0"
        >
          <AppIcon name="left" size={17} /> 返回我的他
        </Link>
        <div className="font-display font-black text-base md:text-lg tracking-tight text-obsidian truncate">
          专属羁绊档案
        </div>
        <div className="shrink-0 min-w-[72px] flex justify-end">{right}</div>
      </div>
    </header>
  )
}

function BondNotFound({ id }) {
  return (
    <div className="min-h-screen" style={{ background: 'linear-gradient(180deg,#f6f4fc 0%,#ece8fa 100%)' }}>
      <SoftHeader right={null} />
      <div className="max-w-lg mx-auto px-4 pt-16">
        <div className="bg-white rounded-3xl border border-plum/10 p-8 text-center shadow-[0_24px_60px_-36px_rgba(87,71,168,0.4)]">
          <div className="w-16 h-16 rounded-2xl bg-lavender text-plum grid place-items-center mx-auto">
            <AppIcon name="lock" size={28} />
          </div>
          <h1 className="text-xl font-black text-obsidian mt-4">未找到这封专属档案</h1>
          <p className="text-xs text-obsidian/55 leading-relaxed mt-2">
            没有找到编号为「{String(id || '未知')}」的羁绊档案，可能已被创作者下架、删除，或链接输入有误。
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 mt-6">
            <Link
              to="/app/mine"
              className="px-4 py-2.5 rounded-full bg-obsidian text-white text-xs font-bold hover:opacity-90"
            >
              返回我的他
            </Link>
            <Link
              to="/app"
              className="px-4 py-2.5 rounded-full bg-lavender text-plum text-xs font-bold hover:opacity-85"
            >
              去发现广场
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}

function MineBondDetailInner({ character }) {
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()

  const groupCast = Array.isArray(character.groupCast) ? character.groupCast : []
  const isGroup = groupCast.length > 0

  const [revision, setRevision] = React.useState(0)
  React.useEffect(() => {
    const sync = () => setRevision(v => v + 1)
    window.addEventListener(BONDS_UPDATED_EVENT, sync)
    window.addEventListener(PRIVATE_MEMORIES_EVENT, sync)
    window.addEventListener(ACHIEVEMENTS_UPDATED_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(BONDS_UPDATED_EVENT, sync)
      window.removeEventListener(PRIVATE_MEMORIES_EVENT, sync)
      window.removeEventListener(ACHIEVEMENTS_UPDATED_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  const [memberName, setMemberName] = React.useState(() => {
    const fromUrl = new URLSearchParams(location.search).get('member')
    if (fromUrl && groupCast.some(m => m.name === fromUrl)) return fromUrl
    return groupCast[0]?.name || ''
  })

  React.useEffect(() => {
    const fromUrl = new URLSearchParams(location.search).get('member')
    if (fromUrl && groupCast.some(m => m.name === fromUrl)) {
      setMemberName(fromUrl)
    } else {
      setMemberName(groupCast[0]?.name || '')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search, character.id])

  const selectMember = name => {
    setMemberName(name)
    const next = new URLSearchParams(location.search)
    next.set('member', name)
    setSearchParams(next, { replace: true })
  }

  const bond = React.useMemo(() => getUserBond(character), [character, revision])
  const schema = React.useMemo(() => getEffectiveBondSchema(character), [character])
  const activeMember = isGroup ? groupCast.find(m => m.name === memberName) || groupCast[0] || null : null
  const effectiveMemberName = activeMember?.name || ''

  const activeValues = React.useMemo(() => {
    if (isGroup && effectiveMemberName && bond?.memberMetrics?.[effectiveMemberName]) {
      return bond.memberMetrics[effectiveMemberName]
    }
    return bond?.metrics || {}
  }, [isGroup, effectiveMemberName, bond])

  const chemistry = React.useMemo(
    () => deriveBondChemistry(activeValues, character.scale || ''),
    [activeValues, character.scale]
  )

  const behaviors = React.useMemo(
    () => getBondReadonlyBehaviors(activeValues, character.scale || ''),
    [activeValues, character.scale]
  )

  const artSrc = resolveCharacterArt(character)
  const [artFailed, setArtFailed] = React.useState(false)
  React.useEffect(() => {
    setArtFailed(false)
  }, [artSrc])

  const uid = String(bond?.userId || 'u_9f2a8c')
    .replace(/^u_/i, '')
    .toUpperCase()

  const resetCount = bond?.resetCount || 0
  const turnCount = bond?.turnCount || 0
  const callYouText = activeMember?.callYou || character.callShort || ''

  // Zone 2 分组筛选
  const [metricGroup, setMetricGroup] = React.useState('all')
  const groupTabs = React.useMemo(
    () => [
      { id: 'all', label: '全部', desc: '全部已启用维度', count: schema.length },
      ...BOND_METRIC_GROUPS.map(g => ({
        ...g,
        count: schema.filter(m => m.group === g.id).length,
      })),
    ],
    [schema]
  )
  const filteredSchema = React.useMemo(
    () => (metricGroup === 'all' ? schema : schema.filter(m => m.group === metricGroup)),
    [schema, metricGroup]
  )

  // Zone 3A 演化轨迹
  const [logFilter, setLogFilter] = React.useState('all')
  const [logsExpanded, setLogsExpanded] = React.useState(false)
  const allLogs = Array.isArray(bond?.eventLogs) ? bond.eventLogs : []
  const filteredLogs = React.useMemo(() => {
    if (isGroup && logFilter === 'member') {
      return allLogs.filter(l => l.memberName === effectiveMemberName)
    }
    return allLogs
  }, [allLogs, isGroup, logFilter, effectiveMemberName])
  const visibleLogs = logsExpanded ? filteredLogs.slice(0, 16) : filteredLogs.slice(0, 5)

  // Zone 3B 私人记忆本
  const [memories, setMemories] = React.useState(() => getPrivateMemories(character))
  React.useEffect(() => {
    setMemories(getPrivateMemories(character))
  }, [character, revision])

  const [draft, setDraft] = React.useState('')
  const [draftMeta, setDraftMeta] = React.useState(emptyMemoryMeta)
  const [editId, setEditId] = React.useState(null)
  const [editDraft, setEditDraft] = React.useState('')
  const [editMeta, setEditMeta] = React.useState(emptyMemoryMeta)
  const memoriesRef = React.useRef(null)
  const draftRef = React.useRef(null)

  React.useEffect(() => {
    if (location.hash !== '#memories') return undefined
    const timer = setTimeout(() => {
      try {
        memoriesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        draftRef.current?.focus({ preventScroll: true })
      } catch {
        // ignore
      }
    }, 90)
    return () => clearTimeout(timer)
  }, [location.hash, character.id])

  const handleAddMemory = e => {
    if (e?.preventDefault) e.preventDefault()
    const text = draft.trim()
    if (!text) return
    const next = addPrivateMemory(character, text, effectiveMemberName, memoryMetaPayload(draftMeta))
    setMemories(next)
    setDraft('')
    setDraftMeta(emptyMemoryMeta)
  }

  const startEditMemory = mem => {
    setEditId(mem.id)
    setEditDraft(mem.content || '')
    setEditMeta(memoryMetaFrom(mem))
  }

  const cancelEditMemory = () => {
    setEditId(null)
    setEditDraft('')
  }

  const handleSaveEditMemory = memoryId => {
    const text = editDraft.trim()
    if (!text) return
    const next = updatePrivateMemory(character, memoryId, text, memoryMetaPayload(editMeta))
    setMemories(next)
    setEditId(null)
    setEditDraft('')
  }

  const handleDeleteMemory = memoryId => {
    const next = deletePrivateMemory(character, memoryId)
    setMemories(next)
    if (editId === memoryId) cancelEditMemory()
  }

  // 本角色成就进度
  const achievements = React.useMemo(
    () => getAchievementsByCharId(character.id),
    [character.id, revision]
  )
  const unlockedAchievements = achievements.filter(a => a.unlocked)
  const firstUnlockedAchievement = unlockedAchievements[0] || null

  // 二周目危险区
  const [confirmReset, setConfirmReset] = React.useState(false)
  const [resetNotice, setResetNotice] = React.useState('')

  const handleConfirmReset = () => {
    const fresh = resetUserBond(character)
    setRevision(v => v + 1)
    setConfirmReset(false)
    setResetNotice(
      `已开启第 ${(fresh?.resetCount || resetCount + 1) + 1} 周目 · 初始档案已重置，成就徽章与私人记忆本已完整保留。`
    )
  }

  // 海报弹窗
  const [posterOpen, setPosterOpen] = React.useState(false)

  const latestLog = allLogs[0] || null
  const latestDeltas = latestLog?.deltas && typeof latestLog.deltas === 'object' ? latestLog.deltas : {}
  const showDeltaForMetric = key => {
    if (!(key in latestDeltas)) return null
    const raw = latestDeltas[key]
    const num = Number(raw)
    if (!Number.isFinite(num) || num === 0) return null
    if (isGroup && latestLog?.memberName && latestLog.memberName !== effectiveMemberName) return null
    return num
  }

  const targetName = activeMember?.name || character.name

  return (
    <div
      className="min-h-screen text-obsidian"
      style={{
        background:
          'radial-gradient(900px 520px at 8% -6%, rgba(155,140,255,0.20), transparent 62%), radial-gradient(760px 480px at 100% 8%, rgba(244,216,242,0.34), transparent 60%), linear-gradient(180deg,#f6f4fc 0%,#f0eefa 48%,#ece8fa 100%)',
      }}
    >
      <SoftHeader
        right={
          <Link
            to={`/app/char/${character.id}`}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-obsidian/45 hover:text-plum transition whitespace-nowrap"
          >
            公开设定原卡 ↗
          </Link>
        }
      />

      <main className="max-w-4xl mx-auto px-4 md:px-6 pt-5 pb-24 space-y-5">
        {/* Zone 1 · 专属关系抬头卡 */}
        <section className="relative overflow-hidden rounded-3xl bg-white border border-plum/10 p-5 md:p-7 shadow-[0_26px_60px_-38px_rgba(87,71,168,0.45)]">
          <div
            className="pointer-events-none absolute -right-4 -bottom-7 font-mono font-black text-[64px] md:text-[82px] leading-none select-none whitespace-nowrap"
            style={{ color: 'rgba(106,75,208,0.055)' }}
            aria-hidden="true"
          >
            {`USER × ${character.name} · NO.${uid}`}
          </div>
          <div
            className="pointer-events-none absolute -left-16 -top-20 w-56 h-56 rounded-full"
            style={{ background: 'radial-gradient(circle, rgba(106,75,208,0.12), transparent 68%)' }}
            aria-hidden="true"
          />

          <div className="relative flex flex-col sm:flex-row gap-5 items-start">
            {/* 立绘 + 锁角标 */}
            <div className="relative shrink-0">
              <div
                className="w-24 h-24 md:w-28 md:h-28 rounded-2xl overflow-hidden grid place-items-center text-white font-black text-3xl shadow-[0_16px_36px_-18px_rgba(87,71,168,0.65)] ring-2 ring-white"
                style={{ background: character.grad || 'linear-gradient(145deg,#6a5cff,#b06bff)' }}
              >
                {artSrc && !artFailed ? (
                  <img
                    src={artSrc}
                    alt={character.name}
                    className={
                      character.isCustomCover ? 'w-full h-full object-cover' : 'w-full h-full object-contain p-1'
                    }
                    onError={() => setArtFailed(true)}
                  />
                ) : (
                  <span>{String(character.name || '?').slice(0, 1)}</span>
                )}
              </div>
              <span
                className="absolute -bottom-1.5 -right-1.5 w-8 h-8 rounded-full bg-obsidian text-white grid place-items-center border-[2.5px] border-white shadow"
                title="私密档案 · 仅本人可见"
              >
                <AppIcon name="lock" size={13} />
              </span>
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[10px] md:text-[11px] font-bold tracking-[0.18em] text-plum/60">
                  USER × {character.name} · NO.{uid}
                </span>
                {character.isUserPublished && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-lavender text-plum">
                    共创角色
                  </span>
                )}
              </div>

              <h1 className="text-2xl md:text-3xl font-black tracking-tight text-obsidian mt-1.5 leading-tight">
                {chemistry.title}
              </h1>
              <p className="text-xs md:text-sm text-obsidian/60 leading-relaxed mt-1.5">
                {chemistry.tone}
              </p>

              <div className="flex flex-wrap items-center gap-1.5 mt-3.5">
                <span className="px-3 py-1 rounded-full text-[11px] font-bold bg-lavender text-plum">
                  当前情绪：{bond?.moodTag || '已对齐开场状态'}
                </span>
                <span className="px-3 py-1 rounded-full text-[11px] font-semibold bg-surface text-obsidian/65 border border-black/[0.04]">
                  第 {resetCount + 1} 周目 · 已演化 {turnCount} 轮
                </span>
                {callYouText && (
                  <span className="px-3 py-1 rounded-full text-[11px] font-semibold bg-surface text-obsidian/65 border border-black/[0.04]">
                    喊你「{callYouText}」
                  </span>
                )}
              </div>

              <div className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-obsidian/[0.035] border border-black/[0.06] text-[11px] font-semibold text-obsidian/60">
                <AppIcon name="lock" size={12} className="text-plum shrink-0" />
                仅外部 MCP 静默读写 · 不可手动拖动
              </div>

              <div className="flex flex-wrap items-center gap-2 mt-4">
                <button
                  type="button"
                  onClick={() => setPosterOpen(true)}
                  className="px-4 py-2.5 rounded-full bg-obsidian text-white text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-90 transition shadow-[0_12px_26px_-14px_rgba(8,9,9,0.6)]"
                >
                  <AppIcon name="picture" size={14} />
                  生成羁绊分享海报
                </button>
                <Link
                  to={`/app/chat/${character.id}`}
                  className="px-4 py-2.5 rounded-full bg-lavender text-plum text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-85 transition"
                >
                  <AppIcon name="chat" size={14} />
                  继续试聊
                </Link>
              </div>
            </div>
          </div>

          {/* 群像成员独立视角切换条 */}
          {isGroup && (
            <div className="relative mt-5 pt-4 border-t border-black/[0.06]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold text-plum inline-flex items-center gap-1.5 mr-1">
                  <AppIcon name="pepole" size={14} />
                  群像成员独立视角：
                </span>
                {groupCast.map(m => {
                  const active = effectiveMemberName === m.name
                  return (
                    <button
                      key={m.name}
                      type="button"
                      onClick={() => selectMember(m.name)}
                      className={`px-3 py-1.5 rounded-full text-xs font-bold transition border ${
                        active
                          ? 'bg-plum text-white border-plum shadow-[0_10px_22px_-14px_rgba(106,75,208,0.8)]'
                          : 'bg-white text-obsidian border-black/[0.08] hover:border-plum/35'
                      }`}
                    >
                      {m.name} · 喊你「{m.callYou}」
                    </button>
                  )
                })}
              </div>
              {activeMember?.relation && (
                <div className="text-[11px] text-obsidian/45 mt-2">
                  当前视角：{activeMember.name} · {activeMember.relation}
                  {activeMember.tag ? ` · ${activeMember.tag}` : ''}
                </div>
              )}
            </div>
          )}

          {/* 当前隐形行为倾向条 */}
          <div className="relative mt-5 rounded-2xl bg-lavender/60 border border-plum/10 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-plum">
                <AppIcon name="eye" size={14} />
                当前隐形行为倾向
                <span className="text-[10px] font-semibold text-obsidian/40">· 只读解释</span>
              </div>
              <span className="text-[10px] text-obsidian/40">
                依据当前维度阈值自动翻译，不暴露 Prompt 原文
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {behaviors.map((b, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-start gap-1.5 rounded-xl bg-white/80 border border-plum/10 px-3 py-2 text-[11px] md:text-xs font-medium text-obsidian/75 leading-relaxed"
                >
                  <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-plum shrink-0" />
                  {b}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* Zone 2 · 核心动态属性矩阵（只读 HUD） */}
        <section className="rounded-3xl bg-white border border-black/[0.06] p-5 md:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div>
              <div className="inline-flex items-center gap-2 text-lg font-bold text-obsidian">
                <AppIcon name="target" size={18} className="text-plum" />
                核心动态属性矩阵
              </div>
              <p className="text-[11px] text-obsidian/50 mt-1 leading-relaxed">
                {isGroup ? `当前视角：${targetName} · ` : ''}
                所有数值只读展示，仅由外部 MCP 在真实对话前后静默演化
              </p>
            </div>
            <span className="px-3 py-1 rounded-full text-[11px] font-semibold bg-lavender text-plum inline-flex items-center gap-1">
              <AppIcon name="lock" size={11} /> 关系状态由互动实时更新 · 不可手动调整
            </span>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-1 mb-4">
            {groupTabs.map(g => {
              const active = metricGroup === g.id
              return (
                <button
                  key={g.id}
                  type="button"
                  title={g.desc}
                  onClick={() => setMetricGroup(g.id)}
                  className={`px-3.5 py-1.5 rounded-full text-[11px] font-bold whitespace-nowrap border transition ${
                    active
                      ? 'bg-obsidian text-white border-obsidian'
                      : 'bg-surface text-obsidian/60 border-black/[0.05] hover:border-plum/30'
                  }`}
                >
                  {g.label}
                  <span className={`ml-1 font-mono ${active ? 'text-white/60' : 'text-obsidian/35'}`}>{g.count}</span>
                </button>
              )
            })}
          </div>

          {filteredSchema.length === 0 ? (
            <div className="rounded-2xl bg-surface p-5 text-center text-xs text-obsidian/55">
              该分组下暂未启用任何关系维度，切换其他分组看看吧。
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 gap-3">
              {filteredSchema.map(m => {
                const val = clampMetric(activeValues?.[m.key] ?? m.initialValue ?? 50)
                const isLow = val < 35
                const isHigh = val >= 70
                const delta = showDeltaForMetric(m.key)
                const barColor = m.barColor || '#6a4bd0'
                return (
                  <div
                    key={m.key}
                    className="relative rounded-2xl p-4 bg-surface border border-black/[0.05]"
                    style={isHigh ? { boxShadow: 'inset 0 0 0 1px rgba(106,75,208,0.14)' } : undefined}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span
                          className="px-2.5 py-0.5 rounded-full text-[11px] font-bold"
                          style={{ background: m.badgeBg || '#ece8fa', color: m.badgeText || '#5747a8' }}
                        >
                          {m.label}
                        </span>
                        {m.isCustom && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white text-plum border border-plum/20">
                            ✦ 自定义
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {delta !== null && (
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                              delta > 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'
                            }`}
                            title="最近一轮外部 MCP 静默调整"
                          >
                            {delta > 0 ? `+${delta}` : `${delta}`}
                          </span>
                        )}
                        <span className="font-mono text-2xl font-black tabular-nums text-obsidian leading-none">
                          {val}
                          <span className="text-[11px] font-medium text-obsidian/40">/100</span>
                        </span>
                      </div>
                    </div>

                    {/* 只读刻槽进度条：无滑块、无 +/- 按钮，叠加 20/40/60/80 细刻度线 */}
                    <div
                      className="relative mt-3.5 h-3 rounded-full"
                      style={{ background: 'rgba(106,75,208,0.12)' }}
                      aria-hidden="true"
                    >
                      <div
                        className="absolute left-0 top-0 h-full rounded-full transition-all duration-500"
                        style={{ width: `${val}%`, background: barColor }}
                      />
                      {[20, 40, 60, 80].map(p => (
                        <span
                          key={p}
                          className="absolute top-[-2px] bottom-[-2px] w-px bg-white/80"
                          style={{ left: `${p}%` }}
                        />
                      ))}
                      {isHigh && (
                        <span
                          className="absolute -right-1 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full ring-2 ring-white"
                          style={{ background: barColor, boxShadow: `0 0 10px 2px ${barColor}80` }}
                        />
                      )}
                    </div>

                    <div className="mt-3 text-[11px] leading-relaxed">
                      {isLow ? (
                        <>
                          <span className="font-bold text-amber-600">{m.lowDesc}</span>
                          <span className="text-obsidian/45"> · {m.hint}</span>
                        </>
                      ) : isHigh ? (
                        <>
                          <span className="font-bold text-plum">{m.highDesc}</span>
                          <span className="text-obsidian/45"> · {m.hint}</span>
                        </>
                      ) : (
                        <span className="font-semibold text-obsidian/70">{m.hint}</span>
                      )}
                    </div>
                    {isHigh && (
                      <div className="mt-2 inline-flex items-center gap-1 text-[10px] font-bold text-plum">
                        <AppIcon name="selected" size={11} /> 已进入高位区间
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {/* Zone 3A · MCP 静默演化轨迹 */}
        <section className="rounded-3xl bg-white border border-black/[0.06] p-5 md:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div>
              <div className="inline-flex items-center gap-2 text-lg font-bold text-obsidian">
                <AppIcon name="link" size={18} className="text-plum" />
                MCP 静默演化轨迹
              </div>
              <p className="text-[11px] text-obsidian/50 mt-1 leading-relaxed">
                记录外部 MCP 在每轮对话后的静默微调 · 聊天正文中绝不播报任何数值
              </p>
            </div>
            <span className="text-[11px] font-mono text-obsidian/40">
              共 {filteredLogs.length} 条记录
            </span>
          </div>

          {isGroup && (
            <div className="flex flex-wrap items-center gap-1.5 mb-3">
              <button
                type="button"
                onClick={() => setLogFilter('all')}
                className={`px-3 py-1 rounded-full text-[11px] font-bold border transition ${
                  logFilter === 'all'
                    ? 'bg-obsidian text-white border-obsidian'
                    : 'bg-surface text-obsidian/60 border-black/[0.05]'
                }`}
              >
                全部成员
              </button>
              <button
                type="button"
                onClick={() => setLogFilter('member')}
                className={`px-3 py-1 rounded-full text-[11px] font-bold border transition ${
                  logFilter === 'member'
                    ? 'bg-obsidian text-white border-obsidian'
                    : 'bg-surface text-obsidian/60 border-black/[0.05]'
                }`}
              >
                仅看当前成员（{effectiveMemberName}）
              </button>
            </div>
          )}

          {filteredLogs.length === 0 ? (
            <div className="rounded-2xl bg-surface p-5 text-center">
              <div className="w-11 h-11 rounded-2xl bg-white text-plum grid place-items-center mx-auto border border-black/[0.04]">
                <AppIcon name="calendar" size={18} />
              </div>
              <div className="text-xs font-bold text-obsidian/70 mt-3">还没有演化轨迹</div>
              <p className="text-[11px] text-obsidian/50 leading-relaxed mt-1 max-w-md mx-auto">
                当前仍是作者设定的初始档案。去试聊或通过外部 MCP 客户端和他的 Agent 对话后，每一次静默微调都会留在这里。
              </p>
              <Link
                to={`/app/chat/${character.id}`}
                className="mt-3 inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-lavender text-plum text-[11px] font-bold"
              >
                去和{targetName}试聊两句 <AppIcon name="right" size={12} />
              </Link>
            </div>
          ) : (
            <>
              <div className="space-y-2">
                {visibleLogs.map((log, idx) => {
                  const deltaEntries = Object.entries(log?.deltas || {})
                    .map(([k, d]) => ({ key: k, delta: Number(d), label: schema.find(s => s.key === k)?.label || k }))
                    .filter(item => Number.isFinite(item.delta) && item.delta !== 0)
                  return (
                    <div
                      key={log.id || `${log.time || 'log'}-${idx}`}
                      className="rounded-2xl p-3.5 bg-surface border border-black/[0.04]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-obsidian/45">
                        <span className="inline-flex items-center gap-1.5 font-mono">
                          <AppIcon name="calendar" size={11} /> {log.time || '--:--'}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-white border border-black/[0.04] font-semibold">
                          {log.source || 'MCP'}
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-obsidian mt-1.5 leading-relaxed flex flex-wrap items-center gap-1.5">
                        {log.memberName && (
                          <span className="px-2 py-0.5 rounded-full bg-lavender text-plum text-[10px] font-bold">
                            {log.memberName}
                          </span>
                        )}
                        <span>{log.note || '外部 MCP 静默同步了专属档案'}</span>
                      </div>
                      {deltaEntries.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-2">
                          {deltaEntries.map(item => (
                            <span
                              key={item.key}
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold font-mono ${
                                item.delta > 0
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-rose-50 text-rose-600'
                              }`}
                            >
                              {item.label} {item.delta > 0 ? `+${item.delta}` : `${item.delta}`}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
              {filteredLogs.length > 5 && (
                <button
                  type="button"
                  onClick={() => setLogsExpanded(v => !v)}
                  className="mt-3 min-h-[44px] w-full py-2 rounded-2xl bg-surface text-[11px] font-bold text-plum hover:bg-lavender/60 transition inline-flex items-center justify-center gap-1.5"
                >
                  <AppIcon name={logsExpanded ? 'under' : 'down_s'} size={12} />
                  {logsExpanded
                    ? '收起演化轨迹'
                    : `展开全部 ${Math.min(filteredLogs.length, 16)} 条轨迹（最多展示 16 条）`}
                </button>
              )}
            </>
          )}
        </section>

        {/* Zone 3B · 私人记忆本 */}
        <section
          id="memories"
          ref={memoriesRef}
          className="scroll-mt-24 rounded-3xl bg-white border border-black/[0.06] p-5 md:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div>
              <div className="inline-flex items-center gap-2 text-lg font-bold text-obsidian">
                <AppIcon name="collection" size={18} className="text-plum" />
                私人记忆本 · 他记得你的事
              </div>
              <p className="text-[11px] text-obsidian/50 mt-1 leading-relaxed inline-flex items-start gap-1.5">
                <AppIcon name="lock" size={12} className="text-plum mt-0.5 shrink-0" />
                仅保存在本地档案，供外部 MCP 静默读取，绝不进入公开广场。
              </p>
            </div>
            <span className="px-3 py-1 rounded-full text-[11px] font-bold bg-lavender text-plum">
              共 {memories.length} 条
            </span>
          </div>

          <form onSubmit={handleAddMemory} className="rounded-2xl bg-surface border border-black/[0.05] p-3.5">
            <textarea
              ref={draftRef}
              value={draft}
              onChange={e => setDraft(e.target.value.slice(0, PRIVATE_MEMORY_MAX_LENGTH))}
              maxLength={PRIVATE_MEMORY_MAX_LENGTH}
              rows={2}
              placeholder={`记一件希望${targetName}记得的小事（例如：不爱吃香菜、周末约好去看海），最多 200 字…`}
              className="w-full rounded-xl bg-white border border-black/[0.07] p-3 text-sm text-obsidian leading-relaxed outline-none resize-none placeholder:text-obsidian/35 focus:border-plum/50 transition"
            />
            <MemoryMetaEditor value={draftMeta} onChange={setDraftMeta} />
            <div className="flex flex-wrap items-center justify-between gap-2 mt-2.5">
              <span className="text-[10px] text-obsidian/45">
                {isGroup && activeMember ? `将以「${activeMember.name}」的名义记下 · ` : ''}
                <span className="font-mono">{draft.length}/{PRIVATE_MEMORY_MAX_LENGTH}</span>
              </span>
              <button
                type="submit"
                disabled={!draft.trim()}
                className="px-3.5 py-1.5 rounded-full bg-obsidian text-white text-[11px] font-bold inline-flex items-center gap-1.5 disabled:opacity-35 disabled:cursor-not-allowed hover:opacity-90 transition"
              >
                <AppIcon name="add" size={12} />
                记进私人记忆本
              </button>
            </div>
          </form>

          <div className="mt-3 space-y-2">
            {memories.length === 0 ? (
              <div className="rounded-2xl bg-surface p-5 text-center text-xs text-obsidian/55 leading-relaxed">
                还没有记下任何专属记忆。写下第一条，之后外部 MCP 在对话前会静默读取它。
              </div>
            ) : (
              memories.map(mem => {
                const meta = SOURCE_META[mem.source] || SOURCE_META.user
                const isEditing = editId === mem.id
                return (
                  <div
                    key={mem.id}
                    className={`rounded-2xl p-3.5 border transition ${
                      isEditing ? 'bg-lavender/45 border-plum/25' : 'bg-surface border-black/[0.05]'
                    }`}
                  >
                    {isEditing ? (
                      <div>
                        <textarea
                          value={editDraft}
                          onChange={e => setEditDraft(e.target.value.slice(0, PRIVATE_MEMORY_MAX_LENGTH))}
                          maxLength={PRIVATE_MEMORY_MAX_LENGTH}
                          rows={2}
                          className="w-full rounded-xl bg-white border border-plum/25 p-3 text-sm text-obsidian leading-relaxed outline-none resize-none focus:border-plum/50"
                        />
                        <MemoryMetaEditor value={editMeta} onChange={setEditMeta} />
                        <div className="flex flex-wrap items-center justify-between gap-2 mt-2">
                          <span className="font-mono text-[10px] text-obsidian/45">
                            {editDraft.length}/{PRIVATE_MEMORY_MAX_LENGTH}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleSaveEditMemory(mem.id)}
                              disabled={!editDraft.trim()}
                              className="px-3 py-1.5 rounded-full bg-obsidian text-white text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-35"
                            >
                              <AppIcon name="selected" size={11} /> 保存
                            </button>
                            <button
                              type="button"
                              onClick={cancelEditMemory}
                              className="px-3 py-1.5 rounded-full bg-white text-obsidian/65 text-[11px] font-bold border border-black/[0.08] inline-flex items-center gap-1"
                            >
                              <AppIcon name="close_circle" size={11} /> 取消
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm text-obsidian leading-relaxed">{mem.content}</div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-2">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${meta.cls}`}>
                              {meta.label}
                            </span>
                            <span className="rounded-full bg-lavender px-2 py-0.5 text-[10px] text-plum">{mem.layer === 'situational' ? '情景短期' : '核心常驻'}</span><span className="rounded-full bg-white px-2 py-0.5 text-[10px] text-plum">{CATEGORY_LABELS[mem.category || 'general']}</span>{(mem.keywords || []).map(word => <span key={word} className="rounded-full bg-white px-2 py-0.5 text-[10px] text-plum">#{word}</span>)}{mem.expiresAt && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] text-amber-800">{mem.expiresAt < new Date().toLocaleDateString('en-CA') ? '已过期' : `到期 ${mem.expiresAt}`}</span>}
                            {mem.memberName && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-lavender text-plum">
                                {mem.memberName}
                              </span>
                            )}
                            {formatMemoryDate(mem.updatedAt || mem.createdAt) && (
                              <span className="text-[10px] text-obsidian/40 font-mono">
                                {formatMemoryDate(mem.updatedAt || mem.createdAt)}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => startEditMemory(mem)}
                            className="px-2.5 py-1 rounded-full bg-white border border-black/[0.07] text-[11px] font-bold text-obsidian/65 hover:text-plum hover:border-plum/30 inline-flex items-center gap-1 transition"
                          >
                            <AppIcon name="edit" size={11} /> 编辑
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteMemory(mem.id)}
                            className="px-2.5 py-1 rounded-full bg-white border border-black/[0.07] text-[11px] font-bold text-rose-500 hover:text-rose-600 hover:border-rose-200 inline-flex items-center gap-1 transition"
                          >
                            <AppIcon name="delete" size={11} /> 删除
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </section>

        {/* 本角色心动成就进度 */}
        <section className="rounded-3xl bg-white border border-black/[0.06] p-5 md:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="inline-flex items-center gap-2 text-lg font-bold text-obsidian">
              <AppIcon name="koubei" size={18} className="text-plum" />
              本角色心动成就进度
            </div>
            <span className="text-[11px] font-bold text-plum">
              已定格 {unlockedAchievements.length} / {achievements.length} 枚
            </span>
          </div>

          <div className="h-2 rounded-full bg-lavender overflow-hidden mb-4">
            <div
              className="h-full rounded-full bg-plum transition-all duration-500"
              style={{
                width: `${achievements.length > 0 ? Math.round((unlockedAchievements.length / achievements.length) * 100) : 0}%`,
              }}
            />
          </div>

          {achievements.length === 0 ? (
            <div className="rounded-2xl bg-surface p-4 text-xs text-obsidian/55 leading-relaxed">
              这个角色暂未配置心动成就线索，后续可通过共创工坊补充。
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 gap-3">
              {achievements.map(ach => (
                <Link
                  key={ach.id}
                  to={`/app/mine/achievement/${ach.id}`}
                  className={`rounded-2xl p-4 transition border flex flex-col justify-between gap-2.5 ${
                    ach.unlocked
                      ? 'bg-surface border-plum/15 hover:border-plum/40'
                      : 'bg-surface/70 border-dashed border-black/[0.12] hover:border-plum/30'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-obsidian inline-flex items-center gap-1.5 min-w-0">
                        <AppIcon
                          name={ach.unlocked ? 'koubei' : 'lock'}
                          size={13}
                          className={ach.unlocked ? 'text-plum shrink-0' : 'text-obsidian/35 shrink-0'}
                        />
                        <span className="truncate">{ach.title}</span>
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                          ach.unlocked ? 'bg-obsidian text-white' : 'bg-white text-obsidian/50 border border-black/[0.06]'
                        }`}
                      >
                        {ach.rarity || 'COMMON'}
                      </span>
                    </div>
                    <div className="text-[11px] text-obsidian/50 leading-relaxed mt-1.5 line-clamp-2">
                      {ach.condition || '在真实对话中等候这一瞬自然发生。'}
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-bold">
                    <span className={ach.unlocked ? 'text-plum' : 'text-obsidian/40'}>
                      {ach.unlocked ? '已心动定格' : '待触发线索'}
                    </span>
                    <span className="inline-flex items-center gap-1 text-plum">
                      {ach.unlocked ? '查看心动定格' : '查看线索'} <AppIcon name="right" size={12} />
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* 危险区 · 开启二周目 */}
        <section className="rounded-3xl bg-rose-50/60 border border-rose-200/70 p-5 md:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-2 text-sm font-bold text-rose-600">
                <AppIcon name="warn" size={16} />
                危险区 · 开启二周目
              </div>
              <p className="text-[11px] text-obsidian/55 leading-relaxed mt-1.5 max-w-xl">
                开启二周目会把当前情绪、属性矩阵与演化轨迹重置回作者设定的初始档案（第 {resetCount + 1} 周目 → 第{' '}
                {resetCount + 2} 周目），成就徽章与私人记忆本会完整保留。
              </p>
            </div>
            <button
              type="button"
              onClick={() => setConfirmReset(v => !v)}
              className="px-4 py-2 rounded-full bg-white border border-rose-200 text-rose-600 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-rose-50 transition shrink-0"
            >
              <AppIcon name="refresh" size={13} />
              开启二周目（重置初始档案）
            </button>
          </div>

          {confirmReset && (
            <div className="mt-4 rounded-2xl bg-white border border-rose-200 p-4 popin">
              <div className="text-xs font-bold text-rose-600">请再次确认：此操作不可撤销</div>
              <p className="text-[11px] text-obsidian/55 leading-relaxed mt-1">
                确认后第 {resetCount + 1} 周目的 {turnCount} 轮演化记录与全部属性将回到作者初始设定；已定格的心动成就与私人记忆本不会丢失。
              </p>
              <div className="flex flex-wrap items-center gap-2 mt-3">
                <button
                  type="button"
                  onClick={handleConfirmReset}
                  className="px-4 py-2 rounded-full bg-rose-600 text-white text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-90 transition"
                >
                  <AppIcon name="refresh" size={13} />
                  确认重置 · 开启第 {resetCount + 2} 周目
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="px-4 py-2 rounded-full bg-surface text-obsidian/65 text-xs font-bold border border-black/[0.06]"
                >
                  取消
                </button>
              </div>
            </div>
          )}

          {resetNotice && (
            <div className="mt-3 rounded-2xl bg-emerald-50 border border-emerald-200/70 px-3.5 py-2.5 text-[11px] font-semibold text-emerald-700 inline-flex items-center gap-1.5">
              <AppIcon name="selected" size={12} /> {resetNotice}
            </div>
          )}
        </section>

        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-obsidian/45">
          <Link to="/app/mine" className="inline-flex items-center gap-1 font-semibold hover:text-plum transition">
            <AppIcon name="left" size={12} /> 返回我的他
          </Link>
          <span className="font-mono">USER × {character.name} · NO.{uid}</span>
        </div>
      </main>

      <SharePosterModal
        open={posterOpen}
        onClose={() => setPosterOpen(false)}
        initialTemplate="bond"
        character={character}
        bond={bond}
        schema={schema}
        activeMemberName={effectiveMemberName}
        achievement={firstUnlockedAchievement}
      />
    </div>
  )
}

export default function MineBondDetail() {
  const { id } = useParams()
  const [revision, setRevision] = React.useState(0)

  React.useEffect(() => {
    const sync = () => setRevision(v => v + 1)
    window.addEventListener(PERSONAS_UPDATED_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(PERSONAS_UPDATED_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  // 直达路由时同步服务端数据：羁绊档案 + 私人记忆 + 成就图鉴
  React.useEffect(() => {
    let cancelled = false
    const safe = p =>
      Promise.resolve(p)
        .then(() => {
          if (!cancelled) setRevision(v => v + 1)
        })
        .catch(() => {
          // 离线时保持本地档案
        })

    safe(fetchPersonaDetailFromApi(id))
    safe(syncBondFromApi(id))
    safe(syncPrivateMemories(id))
    safe(syncAchievementsFromApi())

    return () => {
      cancelled = true
    }
  }, [id])

  const character = React.useMemo(() => findCharacterById(id), [id, revision])

  if (!character) return <BondNotFound id={id} />
  return <MineBondDetailInner key={character.id} character={character} />
}
