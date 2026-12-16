import React from 'react'
import { Link, useParams } from 'react-router-dom'
import AppIcon from '../icons/AppIcon'
import SharePosterModal from '../components/SharePosterModal'
import { findCharacterById, PERSONAS_UPDATED_EVENT } from '../utils/customPersonas'
import { ACHIEVEMENTS_UPDATED_EVENT, findAchievementById, syncAchievementsFromApi } from '../utils/userAchievements'
import { BONDS_UPDATED_EVENT, getEffectiveBondSchema, getUserBond, syncBondFromApi } from '../utils/userBonds'
import { resolveCharacterArt } from '../utils/characterArt'
import { AGENT_ACCESS_EVENT, copyPlainText, getShortCommand, isAgentConnected } from '../utils/shortCode'
import { buildPosterCaption } from '../utils/posterCanvas'

const RARITY_META = {
  SECRET: {
    short: '隐秘典藏',
    color: '#f4c66a',
    color2: '#c9a6ff',
    bg: 'linear-gradient(135deg,#241340 0%,#4b2a7a 52%,#8a6b2e 100%)',
    glow: 'rgba(244,198,106,0.42)',
    stars: 5,
  },
  ULTRA: {
    short: '至臻心动',
    color: '#e6be6a',
    color2: '#f8e3b0',
    bg: 'linear-gradient(135deg,#3a2711 0%,#7a5620 55%,#d9a441 100%)',
    glow: 'rgba(230,190,106,0.42)',
    stars: 4,
  },
  HOLO: {
    short: '全息幻彩',
    color: '#6fd6ff',
    color2: '#c3a6ff',
    bg: 'linear-gradient(135deg,#0d2947 0%,#463599 55%,#1d8fb8 100%)',
    glow: 'rgba(111,214,255,0.4)',
    stars: 3,
  },
  RARE: {
    short: '稀有定格',
    color: '#a695ff',
    color2: '#d8ccff',
    bg: 'linear-gradient(135deg,#2b2358 0%,#5d4bc4 100%)',
    glow: 'rgba(139,116,232,0.4)',
    stars: 2,
  },
  COMMON: {
    short: '日常心动',
    color: '#cbd5e1',
    color2: '#eef2f7',
    bg: 'linear-gradient(135deg,#334155 0%,#64748b 100%)',
    glow: 'rgba(148,163,184,0.35)',
    stars: 1,
  },
}

function getRarityMeta(rarity) {
  const key = String(rarity || 'COMMON').toUpperCase()
  return { key, ...(RARITY_META[key] || RARITY_META.COMMON) }
}

function SiteHeader() {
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
          心动定格馆
        </div>
        <div className="shrink-0 min-w-[72px] flex justify-end">
          <span className="text-[10px] font-bold tracking-[0.16em] text-obsidian/35 hidden sm:inline">
            MOMENT ARCHIVE
          </span>
        </div>
      </div>
    </header>
  )
}

function LockNotice() {
  return (
    <div className="mb-5 flex justify-center">
      <div className="inline-flex items-start sm:items-center gap-2 rounded-2xl sm:rounded-full bg-white/75 border border-plum/15 px-4 py-2.5 text-[11px] md:text-xs font-semibold text-obsidian/60 leading-relaxed shadow-[0_10px_30px_-24px_rgba(87,71,168,0.5)]">
        <AppIcon name="lock" size={13} className="text-plum mt-0.5 sm:mt-0 shrink-0" />
        <span>
          仅外部 Agent 在真实对话中自主调用 <span className="font-mono text-plum">unlock_achievement</span> 定格 ·{' '}
          <span className="font-bold text-plum">禁止手动点亮</span>
        </span>
      </div>
    </div>
  )
}

function AchievementNotFound({ id }) {
  return (
    <div
      className="min-h-screen text-obsidian"
      style={{ background: 'linear-gradient(180deg,#f6f4fc 0%,#ece8fa 100%)' }}
    >
      <SiteHeader />
      <div className="max-w-lg mx-auto px-4 pt-16">
        <div className="bg-white rounded-3xl border border-plum/10 p-8 text-center shadow-[0_24px_60px_-36px_rgba(87,71,168,0.4)]">
          <div className="w-16 h-16 rounded-2xl bg-lavender text-plum grid place-items-center mx-auto">
            <AppIcon name="koubei" size={28} />
          </div>
          <h1 className="text-xl font-black text-obsidian mt-4">未找到这枚心动成就</h1>
          <p className="text-xs text-obsidian/55 leading-relaxed mt-2">
            没有找到编号为「{String(id || '未知')}」的成就线索，可能对应角色已被下架，或链接输入有误。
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

function AchievementDetailInner({ achievement, character, revision }) {
  const unlocked = Boolean(achievement.unlocked)
  const rarity = getRarityMeta(achievement.rarity)

  const artSrc = resolveCharacterArt(character)
  const [artFailed, setArtFailed] = React.useState(false)

  // 立绘地址变化（角色切换 / 封面更新）时重置加载失败标记，避免旧角色的失败态残留
  React.useEffect(() => {
    setArtFailed(false)
  }, [artSrc])

  const bond = React.useMemo(() => getUserBond(character), [character, revision])
  const schema = React.useMemo(() => getEffectiveBondSchema(character), [character])

  const [agentConnected, setAgentConnectedState] = React.useState(() => isAgentConnected())
  React.useEffect(() => {
    const sync = () => setAgentConnectedState(isAgentConnected())
    window.addEventListener(AGENT_ACCESS_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(AGENT_ACCESS_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  const [posterOpen, setPosterOpen] = React.useState(false)
  const [copied, setCopied] = React.useState(false)
  const [showFallback, setShowFallback] = React.useState(false)
  const [unlockCmdCopied, setUnlockCmdCopied] = React.useState(false)
  const [unlockCmdHint, setUnlockCmdHint] = React.useState('')
  const fallbackRef = React.useRef(null)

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

  const caption = React.useMemo(
    () =>
      buildPosterCaption({
        template: 'achievement',
        character,
        achievement,
        options: { showMonologue: true, hideClient: false, includeShortCode: true },
      }),
    [character, achievement]
  )

  const handleCopyCaption = async () => {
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

  const shortCommand = getShortCommand(character)
  const unlockInstruction = `请先发送「${shortCommand || `管我一下 ${character.name}`}」唤醒 ${character.name}，在真实对话中触发「${achievement.title}」剧情后，由外部 Agent 自主调用 unlock_achievement 为我定格这一瞬。`

  const handleCopyUnlockCommand = async () => {
    let ok = false
    try {
      ok = await copyPlainText(unlockInstruction)
    } catch {
      ok = false
    }
    if (ok) {
      setUnlockCmdHint('')
      setUnlockCmdCopied(true)
      setTimeout(() => setUnlockCmdCopied(false), 1800)
    } else {
      setUnlockCmdCopied(false)
      setUnlockCmdHint('自动复制受限，请手动选中上方短指令文本复制。')
    }
  }

  const quoteDisplay = (() => {
    const raw = String(achievement.quote || '').trim()
    if (!raw) return ''
    if (/^[“"「『]/.test(raw)) return raw
    return `“${raw}”`
  })()

  const coverBlock = (extraClass = '') => (
    <div
      className={`overflow-hidden grid place-items-center text-white font-black ${extraClass}`}
      style={{ background: character.grad || 'linear-gradient(145deg,#6a5cff,#b06bff)' }}
    >
      {artSrc && !artFailed ? (
        <img
          src={artSrc}
          alt={character.name}
          className={character.isCustomCover ? 'w-full h-full object-cover' : 'w-full h-full object-contain p-0.5'}
          onError={() => setArtFailed(true)}
        />
      ) : (
        <span>{String(character.name || '?').slice(0, 1)}</span>
      )}
    </div>
  )

  const charPill = (
    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-white/80 text-obsidian border border-black/[0.06]">
      <AppIcon name="target" size={12} className="text-plum" />
      {character.name}
      {character.isUserPublished && (
        <span className="px-1.5 py-0.5 rounded-full bg-lavender text-plum text-[9px] font-black">共创</span>
      )}
    </span>
  )

  return (
    <div
      className="min-h-screen text-obsidian"
      style={{
        background: unlocked
          ? `radial-gradient(820px 480px at 50% -4%, ${rarity.glow}, transparent 62%), linear-gradient(180deg,#f6f4fc 0%,#f0eefa 46%,#ece8fa 100%)`
          : 'radial-gradient(820px 480px at 50% -4%, rgba(155,140,255,0.18), transparent 62%), linear-gradient(180deg,#f6f4fc 0%,#f0eefa 46%,#ece8fa 100%)',
      }}
    >
      <SiteHeader />

      <main className="max-w-3xl mx-auto px-4 md:px-6 pt-6 pb-24">
        <LockNotice />

        {unlocked ? (
          /* ---------- 状态 A：典藏心动定格卡 ---------- */
          <article className="rounded-[32px] overflow-hidden bg-white border border-black/[0.06] shadow-[0_38px_86px_-46px_rgba(87,71,168,0.58)] popin">
            {/* 稀有度光环头图 */}
            <div className="relative overflow-hidden px-6 pt-8 pb-9 text-center" style={{ background: rarity.bg }}>
              <div
                className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[420px] h-[420px] rounded-full"
                style={{ background: `radial-gradient(circle, ${rarity.glow}, transparent 66%)` }}
                aria-hidden="true"
              />
              <div
                className="pointer-events-none absolute -left-16 bottom-0 w-56 h-56 rounded-full"
                style={{ background: `radial-gradient(circle, ${rarity.color2}33, transparent 68%)` }}
                aria-hidden="true"
              />
              <div
                className="pointer-events-none absolute inset-0 opacity-[0.12]"
                style={{
                  backgroundImage: 'radial-gradient(rgba(255,255,255,0.9) 1px, transparent 1px)',
                  backgroundSize: '22px 22px',
                }}
                aria-hidden="true"
              />

              <div className="relative">
                <div className="flex items-center justify-between gap-2 text-[10px] font-bold tracking-[0.18em] text-white/55">
                  <span>MOMENT ARCHIVE</span>
                  <span
                    className="px-3 py-1 rounded-full text-[10px] font-black tracking-normal border"
                    style={{
                      color: rarity.color,
                      borderColor: `${rarity.color}88`,
                      background: 'rgba(255,255,255,0.10)',
                    }}
                  >
                    {rarity.key} · {rarity.short}
                  </span>
                </div>

                <div className="flex items-center justify-center gap-2 mt-4" aria-label={`稀有度 ${rarity.key}`}>
                  {Array.from({ length: rarity.stars }).map((_, idx) => (
                    <span
                      key={idx}
                      className="text-lg leading-none"
                      style={{ color: rarity.color, textShadow: `0 0 16px ${rarity.glow}` }}
                    >
                      ★
                    </span>
                  ))}
                </div>

                <div className="relative w-20 h-20 md:w-24 md:h-24 mx-auto mt-4">
                  <div
                    className="absolute -inset-2 rounded-full"
                    style={{ background: `radial-gradient(circle, ${rarity.glow}, transparent 70%)` }}
                    aria-hidden="true"
                  />
                  {coverBlock('relative w-20 h-20 md:w-24 md:h-24 rounded-full ring-[3px] ring-white/35 shadow-[0_18px_36px_-16px_rgba(0,0,0,0.55)] text-2xl')}
                </div>

                <h1 className="text-2xl md:text-[32px] font-black tracking-tight text-white mt-4 leading-tight drop-shadow-[0_2px_12px_rgba(0,0,0,0.25)]">
                  {achievement.title}
                </h1>

                <div className="flex flex-wrap items-center justify-center gap-2 mt-3">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-white/15 text-white border border-white/15">
                    {character.name}
                    {character.isUserPublished && (
                      <span className="px-1.5 py-0.5 rounded-full bg-white/20 text-white text-[9px] font-black">共创</span>
                    )}
                  </span>
                  {achievement.playMode && (
                    <span className="px-3 py-1 rounded-full text-[11px] font-semibold bg-white/10 text-white/80 border border-white/10">
                      {achievement.playMode}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-white/70 mt-3">
                  <span className="inline-flex items-center gap-1">
                    <AppIcon name="calendar" size={12} /> 定格于 {achievement.unlockedAt || '—'}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <AppIcon name="link" size={12} /> 来源客户端 {achievement.client || '外部 Agent · MCP'}
                  </span>
                </div>
              </div>
            </div>

            {/* 正文 */}
            <div className="p-5 md:p-7 space-y-4">
              {/* 触发当场原话 */}
              <section
                className="rounded-2xl bg-surface border border-plum/10 p-4 md:p-5 relative overflow-hidden"
                style={{ boxShadow: `inset 4px 0 0 ${rarity.color}` }}
              >
                <div className="flex items-center gap-2 text-[11px] font-bold tracking-wider" style={{ color: rarity.key === 'COMMON' ? '#64748b' : rarity.color === '#cbd5e1' ? '#64748b' : '#6a4bd0' }}>
                  <AppIcon name="chat" size={13} />
                  触发当场原话
                </div>
                <p className="text-base md:text-lg font-bold text-obsidian leading-relaxed mt-2.5">
                  {quoteDisplay || '这一瞬，被悄悄定格进了只属于你们的档案。'}
                </p>
              </section>

              {/* 角色内心独白私密便签 */}
              {achievement.monologue && (
                <section className="rounded-2xl bg-lavender/75 border border-plum/10 p-4 md:p-5 relative">
                  <div className="flex items-center gap-2 text-[11px] font-bold tracking-wider text-plum">
                    <AppIcon name="smail" size={13} />
                    角色内心独白 · 私密便签
                  </div>
                  <p className="text-xs md:text-sm text-[#4a4370] leading-relaxed mt-2 font-medium">
                    {achievement.monologue}
                  </p>
                  <span
                    className="absolute right-4 top-4 text-[20px] leading-none opacity-30 select-none"
                    style={{ color: rarity.key === 'COMMON' ? '#94a3b8' : rarity.color }}
                    aria-hidden="true"
                  >
                    ❞
                  </span>
                </section>
              )}

              {/* 解锁条件回顾 */}
              <section className="rounded-2xl bg-white border border-black/[0.06] p-4 md:p-5">
                <div className="flex items-center gap-2 text-[11px] font-bold tracking-wider text-obsidian/45">
                  <AppIcon name="target" size={13} className="text-plum" />
                  解锁条件回顾
                </div>
                <p className="text-xs md:text-sm text-obsidian/75 leading-relaxed mt-2">
                  {achievement.condition || '在真实对话中触发对应剧情，由外部 Agent 自主调用 unlock_achievement 定格这一瞬。'}
                </p>
              </section>

              {/* 操作按钮 */}
              <div className="pt-1 space-y-2.5">
                <button
                  type="button"
                  onClick={() => setPosterOpen(true)}
                  className="w-full py-3 rounded-2xl bg-obsidian text-white text-sm font-bold inline-flex items-center justify-center gap-2 hover:opacity-92 transition shadow-[0_16px_32px_-18px_rgba(8,9,9,0.6)]"
                >
                  <AppIcon name="picture" size={16} />
                  生成心动分享海报
                </button>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={handleCopyCaption}
                    className="py-2.5 rounded-2xl bg-lavender text-plum text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-90 transition"
                  >
                    <AppIcon name={copied ? 'selected' : 'content'} size={14} />
                    {copied ? '已复制心动定格文案' : '复制心动定格文案'}
                  </button>
                  <Link
                    to={`/app/mine/bond/${achievement.charId}`}
                    className="py-2.5 rounded-2xl bg-white border border-plum/20 text-plum text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:border-plum/40 transition"
                  >
                    <AppIcon name="target" size={14} />
                    查看专属羁绊档案
                  </Link>
                </div>

                <Link
                  to={`/app/chat/${achievement.charId}`}
                  className="w-full py-2.5 rounded-2xl bg-surface border border-black/[0.06] text-obsidian/70 text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:border-plum/25 hover:text-plum transition"
                >
                  <AppIcon name="chat" size={14} />
                  继续去试聊
                </Link>

                {showFallback && (
                  <div className="rounded-2xl border border-plum/20 bg-surface p-2.5 text-left">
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

                <div className="text-center text-[10px] text-obsidian/40 leading-relaxed pt-1">
                  每一枚成就仅由外部 Agent 在真实对话中自主定格，档案页不提供手动点亮入口。
                </div>
              </div>
            </div>
          </article>
        ) : (
          /* ---------- 状态 B：神秘锁态线索卡 ---------- */
          <article className="rounded-[32px] overflow-hidden bg-white border border-black/[0.06] shadow-[0_30px_70px_-46px_rgba(87,71,168,0.42)] popin">
            {/* 磨砂斜纹锁封头区 */}
            <div
              className="relative overflow-hidden px-6 pt-8 pb-8 text-center"
              style={{
                background:
                  'repeating-linear-gradient(135deg, rgba(155,140,255,0.10) 0px, rgba(155,140,255,0.10) 10px, rgba(255,255,255,0.55) 10px, rgba(255,255,255,0.55) 20px), linear-gradient(135deg,#f3f0fc,#e6e1f7 55%,#f6f4fc)',
              }}
            >
              <div
                className="pointer-events-none absolute -top-16 right-0 w-48 h-48 rounded-full"
                style={{ background: `radial-gradient(circle, ${rarity.glow}, transparent 70%)`, opacity: 0.5 }}
                aria-hidden="true"
              />
              <div className="relative">
                <div className="flex items-center justify-between gap-2 text-[10px] font-bold tracking-[0.18em] text-obsidian/40">
                  <span>SEALED MOMENT</span>
                  <span
                    className="px-3 py-1 rounded-full text-[10px] font-black tracking-normal border bg-white/75"
                    style={{ color: rarity.key === 'COMMON' ? '#64748b' : rarity.color === '#cbd5e1' ? '#64748b' : '#6a4bd0', borderColor: `${rarity.color}99` }}
                  >
                    {rarity.key} · {rarity.short}
                  </span>
                </div>

                <div className="w-16 h-16 rounded-2xl bg-white/85 border border-black/[0.06] text-obsidian/45 grid place-items-center mx-auto mt-4 shadow-[0_14px_30px_-18px_rgba(87,71,168,0.4)]">
                  <AppIcon name="lock" size={28} />
                </div>

                <div className="text-[11px] font-bold tracking-wider text-plum/70 mt-3">待触发 · 心动定格线索</div>
                <h1 className="text-xl md:text-2xl font-black tracking-tight text-obsidian mt-1.5 leading-tight">
                  {achievement.title}
                </h1>

                <div className="flex flex-wrap items-center justify-center gap-2 mt-3">
                  {charPill}
                  {achievement.playMode && (
                    <span className="px-3 py-1 rounded-full text-[11px] font-semibold bg-white/80 text-obsidian/65 border border-black/[0.06]">
                      {achievement.playMode}
                    </span>
                  )}
                  <span className="px-3 py-1 rounded-full text-[11px] font-semibold bg-white/80 text-obsidian/65 border border-black/[0.06]">
                    稀有度 {rarity.key}
                  </span>
                </div>
              </div>
            </div>

            {/* 线索正文 */}
            <div className="p-5 md:p-7 space-y-4">
              {/* 清晰展示解锁线索 */}
              <section className="rounded-2xl bg-surface border border-plum/10 p-4 md:p-5">
                <div className="flex items-center gap-2 text-[11px] font-bold tracking-wider text-plum">
                  <AppIcon name="target" size={13} />
                  解锁线索
                </div>
                <p className="text-sm md:text-[15px] font-bold text-obsidian leading-relaxed mt-2">
                  {achievement.condition || '在真实对话中触发对应剧情，由外部 Agent 自主调用 unlock_achievement 定格这一瞬。'}
                </p>
                <p className="text-[11px] text-obsidian/50 leading-relaxed mt-2">
                  这枚成就仅能由外部 Agent 在真实对话中自主定格，档案页不提供手动点亮入口。
                </p>
              </section>

              {/* 原话与独白加密占位条 */}
              <div className="space-y-2.5">
                <div className="relative rounded-2xl p-4 bg-surface border border-black/[0.05] overflow-hidden">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-obsidian/45">
                    <span className="inline-flex items-center gap-1.5">
                      <AppIcon name="chat" size={13} /> 触发当场原话
                    </span>
                    <span className="inline-flex items-center gap-1 text-obsidian/35">
                      <AppIcon name="lock" size={11} /> 已加密
                    </span>
                  </div>
                  <div className="mt-3 space-y-2" aria-hidden="true">
                    <div className="h-2.5 rounded-full bg-gradient-to-r from-obsidian/[0.09] via-plum/15 to-obsidian/[0.06] w-[88%]" />
                    <div className="h-2.5 rounded-full bg-gradient-to-r from-obsidian/[0.07] via-plum/10 to-obsidian/[0.05] w-[64%]" />
                  </div>
                  <div className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/85 border border-plum/15 text-[10px] font-bold text-plum">
                    <AppIcon name="lock" size={11} /> 原话将在心动定格瞬间解封
                  </div>
                </div>

                <div className="relative rounded-2xl p-4 bg-lavender/55 border border-plum/10 overflow-hidden">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-obsidian/45">
                    <span className="inline-flex items-center gap-1.5">
                      <AppIcon name="smail" size={13} /> 角色内心独白
                    </span>
                    <span className="inline-flex items-center gap-1 text-obsidian/35">
                      <AppIcon name="lock" size={11} /> 已加密
                    </span>
                  </div>
                  <div className="mt-3 space-y-2" aria-hidden="true">
                    <div className="h-2.5 rounded-full bg-gradient-to-r from-plum/15 via-white/70 to-plum/10 w-[76%]" />
                    <div className="h-2.5 rounded-full bg-gradient-to-r from-plum/10 via-white/60 to-plum/[0.08] w-[52%]" />
                  </div>
                  <div className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/85 border border-plum/15 text-[10px] font-bold text-plum">
                    <AppIcon name="lock" size={11} /> 独白将在心动定格瞬间解封
                  </div>
                </div>
              </div>

              {/* 外部 Agent 连接状态提示 */}
              {agentConnected ? (
                <section className="rounded-2xl bg-emerald-50/80 border border-emerald-200/70 p-4">
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                    <AppIcon name="selected" size={13} /> 外部 Agent 已接入 ✓
                  </div>
                  <p className="text-[11px] text-emerald-800/75 leading-relaxed mt-1.5">
                    在真实对话中触发对应剧情，外部 Agent 自主调用 <span className="font-mono">unlock_achievement</span> 即可定格这一瞬。可复制下面的短指令发给你的 Agent：
                  </p>
                  <div className="mt-2.5 rounded-xl bg-white/85 border border-emerald-200/60 p-3 text-[11px] font-mono text-obsidian/75 leading-relaxed break-all">
                    {unlockInstruction}
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyUnlockCommand}
                    className="mt-2.5 px-3.5 py-2 rounded-full bg-white border border-emerald-200 text-emerald-700 text-[11px] font-bold inline-flex items-center gap-1.5 hover:bg-emerald-50 transition"
                  >
                    <AppIcon name={unlockCmdCopied ? 'selected' : 'content'} size={12} />
                    {unlockCmdCopied ? '已复制解锁短指令' : '复制解锁短指令'}
                  </button>
                  {unlockCmdHint && (
                    <div className="mt-2 text-[10px] font-semibold text-amber-700 leading-relaxed">{unlockCmdHint}</div>
                  )}
                </section>
              ) : (
                <section className="rounded-2xl bg-lavender/60 border border-plum/15 p-4">
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold text-plum">
                    <AppIcon name="link" size={13} /> 尚未检测到外部 Agent 接入
                  </div>
                  <p className="text-[11px] text-obsidian/55 leading-relaxed mt-1.5">
                    前往「我的他」绑定 MCP 连接器接入外部 Agent 后，在真实对话中等候这一瞬自然发生（原型可在「我的他」模拟 Agent 已连接）。
                  </p>
                  <Link
                    to="/app/mine"
                    className="mt-2.5 px-3.5 py-2 rounded-full bg-white border border-plum/20 text-plum text-[11px] font-bold inline-flex items-center gap-1.5 hover:border-plum/40 transition"
                  >
                    <AppIcon name="key" size={12} /> 去「我的他」查看接入方式
                  </Link>
                </section>
              )}

              {/* 禁用海报按钮 */}
              <div>
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  className="w-full py-3 rounded-2xl bg-obsidian/[0.08] text-obsidian/35 text-sm font-bold inline-flex items-center justify-center gap-2 cursor-not-allowed"
                >
                  <AppIcon name="picture" size={16} />
                  生成心动分享海报
                </button>
                <div className="text-center text-[11px] text-obsidian/40 mt-1.5">
                  解锁定格后可生成分享海报
                </div>
              </div>

              {/* 行动按钮 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <Link
                  to={`/app/chat/${achievement.charId}`}
                  className="py-3 rounded-2xl bg-obsidian text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-92 transition"
                >
                  带着线索去试聊 →
                </Link>
                <Link
                  to={`/app/mine/bond/${achievement.charId}`}
                  className="py-3 rounded-2xl bg-lavender text-plum text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-90 transition"
                >
                  <AppIcon name="target" size={14} />
                  查看专属羁绊档案
                </Link>
              </div>
            </div>
          </article>
        )}
      </main>

      {unlocked && (
        <SharePosterModal
          open={posterOpen}
          onClose={() => setPosterOpen(false)}
          initialTemplate="achievement"
          character={character}
          achievement={achievement}
          bond={bond}
          schema={schema}
        />
      )}
    </div>
  )
}

export default function MineAchievementDetail() {
  const { id } = useParams()
  const [revision, setRevision] = React.useState(0)

  React.useEffect(() => {
    const sync = () => setRevision(v => v + 1)
    window.addEventListener(PERSONAS_UPDATED_EVENT, sync)
    window.addEventListener(ACHIEVEMENTS_UPDATED_EVENT, sync)
    window.addEventListener(BONDS_UPDATED_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(PERSONAS_UPDATED_EVENT, sync)
      window.removeEventListener(ACHIEVEMENTS_UPDATED_EVENT, sync)
      window.removeEventListener(BONDS_UPDATED_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  const achievement = React.useMemo(() => findAchievementById(id), [id, revision])

  // 直达路由时同步服务端成就图鉴与对应角色档案
  React.useEffect(() => {
    let cancelled = false
    const safe = p =>
      Promise.resolve(p)
        .then(() => {
          if (!cancelled) setRevision(v => v + 1)
        })
        .catch(() => {
          // 离线时保持本地缓存
        })

    safe(syncAchievementsFromApi())

    return () => {
      cancelled = true
    }
  }, [id])

  React.useEffect(() => {
    const charId = achievement?.charId
    if (!charId) return
    let cancelled = false
    Promise.resolve(syncBondFromApi(charId))
      .then(() => {
        if (!cancelled) setRevision(v => v + 1)
      })
      .catch(() => {
        // 离线时保持本地缓存
      })
    return () => {
      cancelled = true
    }
  }, [achievement?.charId])

  if (!achievement) return <AchievementNotFound id={id} />

  const foundChar = findCharacterById(achievement.charId)
  const character =
    foundChar || {
      id: achievement.charId,
      name: achievement.charName || '专属角色',
      grad: achievement.charGrad || 'linear-gradient(145deg,#6a5cff,#b06bff)',
      isUserPublished: Boolean(achievement.isCustomChar),
      playMode: achievement.playMode || '',
    }

  return (
    <AchievementDetailInner
      key={`${achievement.id}-${achievement.unlocked ? 'unlocked' : 'locked'}`}
      achievement={achievement}
      character={character}
      revision={revision}
    />
  )
}
