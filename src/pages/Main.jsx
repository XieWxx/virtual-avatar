import React from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { AppShell, PageHead, CharAvatar, SectionTitle, SearchBar } from '../components'
import { CHARACTERS, CATEGORIES, PLAY_MODES, buildCharacterPrompt } from '../data'
import {
  getPublishedPersonas,
  findCharacterById,
  fetchPersonaDetailFromApi,
  personaRevision as getPersonaDeletionRevision,
  PERSONA_DELETION_LEDGER_KEY,
  API_PERSONAS_CACHE_KEY,
  API_PERSONA_DETAIL_CACHE_KEY,
  getApiPersonaItems,
  reactPersonaViaApi,
  syncPersonasFromApi,
  PERSONAS_UPDATED_EVENT,
} from '../utils/customPersonas'
import {
  BONDS_UPDATED_EVENT,
  getEffectiveBondSchema,
  getUserBond,
  syncBondFromApi,
  applySilentMcpTurn,
  deriveBondChemistry,
} from '../utils/userBonds'
import {
  API_BOOTSTRAP_EVENT, SESSION_CHANGED_EVENT, SESSION_TOKEN_KEY, PENDING_LOGOUT_KEY,
  USER_INFO_KEY, PUBLISHED_PERSONAS_KEY, LOCAL_DRAFT_PERSONAS_KEY, getSessionKey,
} from '../utils/apiClient'
import { HOLO_CARDS } from '../components/HoloCard'
import { TAG_GROUPS } from '../data/tagCatalog'
import { estimatePromptStats } from '../utils/personaTools'
import { CHAR_ART_MAP } from '../utils/characterArt'
import FormattedChatContent from '../components/FormattedChatContent'
import WorldClockControls from '../components/WorldClockControls'
import LocationContextControls from '../components/LocationContextControls'
import { formatLocationContext, getLocationContext } from '../utils/locationWeather'
import AgentAccessCard from '../components/AgentAccessCard'
import AppIcon from '../icons/AppIcon'
import { loadByokConfig, validateByokConfig, streamByokChat } from '../utils/byokClient'
import ByokConfigCard from '../components/ByokConfigCard'
import { notify } from '../components/AppFeedbackContext'
import { useRequireAuth } from '../components/AuthDialog'
import ReportModal from '../components/ReportModal'
import {
  WORLD_CLOCK_EVENT,
  addInboxMessage,
  clearInbox,
  getEffectiveNow,
  getInbox,
  getTimeSettings,
  getWorldState,
  syncWorldClockFromApi,
} from '../utils/worldClock'
import {
  AUTO_ADVANCE_TURNS,
  AUTO_STORY_EVENT,
  advanceActManually,
  buildStoryActs,
  formatActHookMessage,
  getAutoStoryState,
  recordEffectiveTurn,
  restartAutoStory,
  setAutoStoryEnabled,
  syncAutoStoryFromApi,
} from '../utils/autoStory'
import {
  AGENT_ACCESS_EVENT,
  copyPlainText,
  getShortCommand,
  isAgentConnected,
  syncAgentStatusFromApi,
} from '../utils/shortCode'

const isPublicPersona = persona => !['unlisted', 'private'].includes(persona?.visibility)
const matchesTags = (persona, included, excluded) => {
  const tags = persona.tags || []
  return included.every(tag => tags.includes(tag)) && excluded.every(tag => !tags.includes(tag))
}
const cardPromptTier = persona => {
  if (persona.promptStats?.tier) return persona.promptStats.tier
  const tokens = persona.promptStats?.estimatedTokens ?? estimatePromptStats(persona.compiledPrompt || persona.desc || persona.identity || persona.quote || '').estimatedTokens
  return tokens <= 800 ? '轻量' : tokens <= 1800 ? '标准' : '精修长卡'
}
const CardMeta = ({ persona }) => <div className="flex flex-wrap gap-1 px-3 pb-2"><span className="max-w-full break-words text-[10px] rounded-full bg-surface px-2 py-0.5 text-obsidian/55">{cardPromptTier(persona)}</span>{(persona.featureBadges || []).slice(0, 2).map(badge => <span key={badge} className="max-w-full break-words text-[10px] rounded-full bg-lavender/60 px-2 py-0.5 text-plum">{badge}</span>)}</div>

const OFFICIAL_COVER_ASPECTS = {
  c1: 'aspect-[3/4]',
  c2: 'aspect-[4/5]',
  c3: 'aspect-square',
  c4: 'aspect-[5/6]',
  c5: 'aspect-[3/4]',
  c6: 'aspect-[4/5]',
}

const SQUARE_COVER_ASPECTS = [
  'aspect-[3/4]',
  'aspect-square',
  'aspect-[4/5]',
  'aspect-[5/6]',
  'aspect-[3/4]',
  'aspect-[5/4]',
  'aspect-[4/5]',
  'aspect-square',
  'aspect-[3/4]',
  'aspect-[5/6]',
  'aspect-[4/5]',
]

const SQUARE_AUTHORS = [
  { name: '小满', bg: 'linear-gradient(135deg,#8b6ef3,#c084fc)' },
  { name: '阿栀', bg: 'linear-gradient(135deg,#38bdf8,#6366f1)' },
  { name: '眠眠', bg: 'linear-gradient(135deg,#34d399,#0d9488)' },
  { name: '晚星', bg: 'linear-gradient(135deg,#60a5fa,#3b82f6)' },
  { name: '柚子', bg: 'linear-gradient(135deg,#fb7185,#f97316)' },
  { name: '阿澈', bg: 'linear-gradient(135deg,#2dd4bf,#0284c7)' },
  { name: '松果', bg: 'linear-gradient(135deg,#a78bfa,#7c3aed)' },
  { name: '南枝', bg: 'linear-gradient(135deg,#f472b6,#db2777)' },
]

// 后端广场种子角色 id（h1~h11）与前端全息卡 id 的对应关系（服务端种子固定顺序）
const SQUARE_SEED_TO_HOLO = {
  h1: 'mochi',
  h2: 'voxel',
  h3: 'sprout',
  h4: 'cloudy',
  h5: 'blaze',
  h6: 'ripple',
  h7: 'amethyst',
  h8: 'saturn',
  h9: 'nebula',
  h10: 'helios',
  h11: 'astral',
}

function useMasonryCols(desktopCols = 3) {
  const getCols = () => {
    if (typeof window === 'undefined') return desktopCols
    if (window.innerWidth < 640) return 2
    if (window.innerWidth < 1024) return 3
    return desktopCols
  }
  const [cols, setCols] = React.useState(getCols)

  React.useEffect(() => {
    const onResize = () => setCols(getCols())
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [desktopCols])

  return cols
}

function MasonryWaterfall({ items, desktopCols = 3, getWeight, renderItem }) {
  const colCount = useMasonryCols(desktopCols)

  const columns = React.useMemo(() => {
    const buckets = Array.from({ length: colCount }, () => [])
    const heights = Array(colCount).fill(0)
    items.forEach((item, index) => {
      let target = 0
      for (let i = 1; i < colCount; i++) {
        if (heights[i] < heights[target]) target = i
      }
      buckets[target].push({ item, index })
      heights[target] += getWeight ? getWeight(item, index) : 1
    })
    return buckets
  }, [items, colCount, getWeight])

  const gridColsClass =
    colCount === 2
      ? 'grid-cols-2'
      : colCount === 3
        ? 'grid-cols-3'
        : 'grid-cols-4'

  return (
    <div className={`grid ${gridColsClass} gap-3 sm:gap-3.5 lg:gap-4 items-start`}>
      {columns.map((col, colIdx) => (
        <div key={colIdx} className="flex flex-col gap-3 sm:gap-3.5 lg:gap-4 min-w-0">
          {col.map(({ item, index }) => renderItem(item, index))}
        </div>
      ))}
    </div>
  )
}

/* ---------------- 发现页（小红书瀑布流 ·「官方精选」与「广场投稿」） ---------------- */

/**
 * 把服务端返回的最新计数（usesCount / likesCount / likedByMe）合并进前端角色对象。
 * 服务端未收录该角色时保持前端基线数据。
 */
function mergeApiCounts(character, apiItems) {
  if (!character || !Array.isArray(apiItems) || apiItems.length === 0) return character
  const hit = apiItems.find(item => item.id === character.id)
  if (!hit) return character
  return {
    ...character,
    publishedAt: hit.publishedAt ?? character.publishedAt,
    uses: hit.usesCount ?? character.uses,
    likes: hit.likesCount ?? character.likes,
    likedByMe: Boolean(hit.likedByMe),
    savedByMe: Boolean(hit.savedByMe),
    shortCode: hit.shortCode || character.shortCode || '',
    tags: Array.isArray(hit.tags) && hit.tags.length ? hit.tags : character.tags,
    visibility: hit.visibility || character.visibility || 'public',
    promptStats: hit.promptStats || character.promptStats,
    featureBadges: Array.isArray(hit.featureBadges) ? hit.featureBadges : character.featureBadges,
  }
}

export function Home() {
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = searchParams.get('tab') === 'square' ? 'square' : 'official'
  const setTab = (next) => {
    if (next === 'square') setSearchParams({ tab: 'square' })
    else setSearchParams({})
  }

  const [cat, setCat] = React.useState('全部')
  const [mode, setMode] = React.useState('全部模式')
  const [sort, setSort] = React.useState('热度')
  const [q, setQ] = React.useState('')
  const [debouncedQuery, setDebouncedQuery] = React.useState('')
  const [filterOpen, setFilterOpen] = React.useState(false)
  const [includeTags, setIncludeTags] = React.useState([])
  const [excludeTags, setExcludeTags] = React.useState([])
  const [tagQuery, setTagQuery] = React.useState('')
  const toggleTag = (tag, include) => {
    if (include) { setIncludeTags(old => old.includes(tag) ? old.filter(t => t !== tag) : [...old, tag]); setExcludeTags(old => old.filter(t => t !== tag)) }
    else { setExcludeTags(old => old.includes(tag) ? old.filter(t => t !== tag) : [...old, tag]); setIncludeTags(old => old.filter(t => t !== tag)) }
  }
  const [publishedPersonas, setPublishedPersonas] = React.useState(() => getPublishedPersonas())
  const [apiPersonas, setApiPersonas] = React.useState(() => getApiPersonaItems())
  const nav = useNavigate()
  const kw = debouncedQuery.trim().toLowerCase()
  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(q), 200)
    return () => window.clearTimeout(timer)
  }, [q])

  // 挂载时拉取服务端角色列表（含最新计数、审核通过投稿）
  React.useEffect(() => {
    let cancelled = false
    syncPersonasFromApi()
      .then(res => {
        if (cancelled) return
        if (res) setApiPersonas(res.items || [])
        else setApiPersonas(getApiPersonaItems())
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  React.useEffect(() => {
    const sync = () => {
      setPublishedPersonas(getPublishedPersonas())
      setApiPersonas(getApiPersonaItems())
    }
    window.addEventListener(PERSONAS_UPDATED_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(PERSONAS_UPDATED_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  const officialList = (cat === '全部' ? CHARACTERS : CHARACTERS.filter(c => c.category === cat))
    .filter(c => mode === '全部模式' || c.playMode === mode)
    .filter(c => !kw || [c.name, c.category, c.playMode, c.relationLine, c.catch, c.identity, ...(c.tags || [])].join(' ').toLowerCase().includes(kw))
    .map(c => mergeApiCounts(c, apiPersonas))
    .filter(c => isPublicPersona(c) && matchesTags(c, includeTags, excludeTags))

  const publishedSquareCards = React.useMemo(
    () =>
      publishedPersonas
        // 仅「已上架」的投稿进入公开广场；待审核 / 已驳回只对作者与运营可见
        .filter(p => (!p.auditStatus || p.auditStatus === 'approved') && isPublicPersona(apiPersonas.find(item => item.id === p.id) || p))
        .map(p => {
          const api = apiPersonas.find(item => item.id === p.id)
          return {
            id: p.id,
            charId: p.id,
            isUserPublished: true,
            name: p.name,
            trait: p.typeLabel || p.category,
            rarity: p.playMode === '短期剧本' ? 'SCRIPT' : '共创',
            image: p.coverImage || '/holo-pack/assets/characters/mochi.png',
            isCustomCover: Boolean(p.isCustomCover),
            category: p.category,
            uses: api?.usesCount ?? p.uses ?? 1,
            likes: api?.likesCount ?? p.likes ?? 1,
            likedByMe: Boolean(api?.likedByMe ?? p.likedByMe),
            savedByMe: Boolean(api?.savedByMe ?? p.savedByMe),
            identity: p.identity,
            callYou: p.callShort || p.callYou,
            surfaceShort: p.surfaceShort,
            innerShort: p.innerShort,
            stats: p.stats || { clingy: 75, tsundere: 45, sweet: 88 },
            quote: p.catch,
            taboo: p.tabooShort || p.relationship?.boundary || '防代打 / 不越界',
            win: p.grad || 'linear-gradient(145deg,#6a5cff,#b06bff)',
            authorName: p.authorName || '我（工坊共创）',
            publishedAt: p.publishedAt || '',
            tags: api?.tags?.length ? api.tags : (p.tags || []),
            visibility: api?.visibility || p.visibility || 'public',
            promptStats: api?.promptStats || p.promptStats,
            featureBadges: api?.featureBadges || p.featureBadges || [],
          }
        }),
    [publishedPersonas, apiPersonas]
  )

  const squareBase = React.useMemo(() => {
    const userCards = publishedSquareCards.filter(isPublicPersona)


    // 1) 内置全息卡：叠加后端 square_seed 的最新计数与点赞态
    const builtInFiltered = HOLO_CARDS.map(card => {
      const seedId = Object.keys(SQUARE_SEED_TO_HOLO).find(
        key => SQUARE_SEED_TO_HOLO[key] === card.id
      )
      const api = seedId ? apiPersonas.find(item => item.id === seedId) : null
      if (!api) return { ...card, serverId: seedId, visibility: card.visibility || 'public' }
      return {
        ...card,
        uses: api.usesCount ?? card.uses,
        likes: api.likesCount ?? card.likes,
        likedByMe: Boolean(api.likedByMe),
        savedByMe: Boolean(api.savedByMe),
        serverId: api.id,
        tags: api.tags?.length ? api.tags : card.tags,
        visibility: api.visibility || card.visibility || 'public',
        promptStats: api.promptStats || card.promptStats,
        featureBadges: api.featureBadges || card.featureBadges || [],
      }
    })

    // 2) 后端审核通过的投稿（user_custom 且已上架）
    const approvedSubmissions = apiPersonas
      .filter(item => isPublicPersona(item) && !item.isReactionStub && item.sourceType === 'user_custom' && (!item.auditStatus || item.auditStatus === 'approved'))
      .filter(item => !publishedPersonas.some(p => p.id === item.id))
      .map(item => ({
        id: item.id,
        charId: item.id,
        isUserPublished: true,
        isServerSubmission: true,
        name: item.name,
        trait: item.typeLabel || item.category,
        rarity: item.playMode === '短期剧本' ? 'SCRIPT' : '共创',
        image: item.coverImage || '/holo-pack/assets/characters/mochi.png',
        isCustomCover: Boolean(item.isCustomCover),
        category: item.category,
        uses: item.usesCount ?? 0,
        likes: item.likesCount ?? 0,
        likedByMe: Boolean(item.likedByMe),
        savedByMe: Boolean(item.savedByMe),
        identity: item.identity,
        callYou: item.callYou || item.callShort || '你',
        surfaceShort: item.surfaceShort || '待展开',
        innerShort: item.innerShort || '待展开',
        stats: item.stats || { clingy: 75, tsundere: 45, sweet: 88 },
        quote: item.catch || item.catchphrase || '',
        taboo: item.tabooShort || '防代打 / 不越界',
        win: item.grad || 'linear-gradient(145deg,#6a5cff,#b06bff)',
        authorName: item.authorName || '共创作者',
        publishedAt: item.publishedAt || '',
        tags: item.tags || [],
        visibility: item.visibility || 'public',
        promptStats: item.promptStats,
        featureBadges: item.featureBadges || [],
      }))

    return [...userCards, ...approvedSubmissions, ...builtInFiltered]
  }, [publishedSquareCards, apiPersonas, publishedPersonas])
  const squareCards = React.useMemo(() => {
    const filtered = squareBase.filter(c =>
      isPublicPersona(c) && matchesTags(c, includeTags, excludeTags) &&
      (cat === '全部' || c.category === cat) &&
      (!kw || [c.name, c.category, c.trait, c.rarity, c.identity, c.quote, c.authorName, ...(c.tags || [])].filter(Boolean).join(' ').toLowerCase().includes(kw)))
    const userCards = filtered.filter(c => c.isUserPublished && !c.isServerSubmission)
    const submissions = filtered.filter(c => c.isServerSubmission)
    const builtIn = filtered.filter(c => !c.isUserPublished).sort((a, b) => (sort === '热度' ? b.uses - a.uses : a.id.localeCompare(b.id)))
    return [...userCards, ...submissions, ...builtIn]
  }, [squareBase, cat, kw, sort, includeTags, excludeTags])
  const tagBase = tab === 'official'
    ? CHARACTERS.map(c => mergeApiCounts(c, apiPersonas)).filter(c => isPublicPersona(c) && (cat === '全部' || c.category === cat) && (mode === '全部模式' || c.playMode === mode))
    : squareBase.filter(c => cat === '全部' || c.category === cat)
  const tagCounts = Object.fromEntries(Object.values(TAG_GROUPS).flat().map(tag => [tag, tagBase.filter(c => (c.tags || []).includes(tag) && matchesTags(c, includeTags.filter(t => t !== tag), excludeTags.filter(t => t !== tag))).length]))
  const getOfficialWeight = React.useCallback((c, idx) => {
    const ratioWeight =
      OFFICIAL_COVER_ASPECTS[c.id] === 'aspect-[3/4]'
        ? 1.33
        : OFFICIAL_COVER_ASPECTS[c.id] === 'aspect-[4/5]'
          ? 1.25
          : OFFICIAL_COVER_ASPECTS[c.id] === 'aspect-[5/6]'
            ? 1.2
            : 1.0
    const bodyWeight = c.playMode === '短期剧本' ? 0.62 : idx % 2 === 0 ? 0.56 : 0.46
    return ratioWeight + bodyWeight
  }, [])

  const getSquareWeight = React.useCallback((_, idx) => {
    const ratio = SQUARE_COVER_ASPECTS[idx % SQUARE_COVER_ASPECTS.length]
    const ratioWeight =
      ratio === 'aspect-[3/4]'
        ? 1.33
        : ratio === 'aspect-[4/5]'
          ? 1.25
          : ratio === 'aspect-[5/6]'
            ? 1.2
            : ratio === 'aspect-[5/4]'
              ? 0.8
              : 1.0
    const bodyWeight = idx % 3 === 0 ? 0.52 : 0.42
    return ratioWeight + bodyWeight
  }, [])

  const filterCount = ((tab === 'official' ? mode !== '全部模式' : sort !== '热度') ? 1 : 0) + includeTags.length + excludeTags.length
  return (
    <AppShell>
      <div className="pt-6 md:pt-8 [&_button]:min-h-[44px]">
        {/* 顶部标题 + 发现分段切换 */}
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
          <div>
            <h1 className="text-3xl md:text-4xl font-black tracking-tight text-obsidian font-display">
              {tab === 'official' ? '今晚选谁' : '共创广场'}
            </h1>
            <p className="text-obsidian/55 text-sm mt-1.5">
              {tab === 'official'
                ? '官方精选人设 · 刷瀑布流先看反差与剧情钩子，点开即看完整档案。'
                : '大家都在聊 · 经审核上架的共创人设笔记，支持翻卡预览人设底色。'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link to="/app/rankings" className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-plum px-4 text-sm font-bold text-white shadow-sm focus-visible:outline focus-visible:outline-2"><AppIcon name="bar chart" size={16} />热度榜单</Link>
            <div className="inline-flex p-1 rounded-full bg-white border border-black/[0.08] shadow-sm">
              <button
                onClick={() => setTab('official')}
                className={`px-4 py-2 rounded-full text-xs md:text-sm font-bold transition ${
                  tab === 'official' ? 'bg-obsidian text-white' : 'text-obsidian/60 hover:text-obsidian'
                }`}
              >
                官方精选
              </button>
              <button
                onClick={() => setTab('square')}
                className={`px-4 py-2 rounded-full text-xs md:text-sm font-bold transition ${
                  tab === 'square' ? 'bg-obsidian text-white' : 'text-obsidian/60 hover:text-obsidian'
                }`}
              >
                广场投稿
              </button>
            </div>
          </div>
        </div>

        {/* 统一搜索栏 */}
        <div className="mt-4 flex items-center gap-2">
          <SearchBar
            value={q}
            onChange={setQ}
            placeholder={tab === 'official' ? '搜索角色名、模式、关系、台词、标签…' : '搜索投稿角色名、关系、台词、稀有度…'}
          />
          <button type="button" className="min-w-[72px] min-h-[44px] rounded-xl border border-black/[0.08] bg-white px-3 text-sm font-bold" aria-expanded={filterOpen} aria-controls="home-filters" onClick={() => setFilterOpen(v => !v)}>
            筛选{filterCount ? ` · ${filterCount}` : ''}
          </button>
        </div>

        <div id="home-filters" hidden={!filterOpen} className="mt-2 rounded-2xl bg-white border border-black/[0.06] p-3 flex flex-wrap items-center gap-2" role="region" aria-label="筛选条件">
          {tab === 'official' ? PLAY_MODES.map(m => <button type="button" key={m} className={`chip ${mode === m ? 'active' : ''}`} onClick={() => setMode(m)}>{m}</button>) : ['热度', '最新'].map(s => <button type="button" key={s} className={`chip ${sort === s ? 'active' : ''}`} onClick={() => setSort(s)}>{s}</button>)}
          <button type="button" className="chip" onClick={() => { setMode('全部模式'); setSort('热度'); setIncludeTags([]); setExcludeTags([]) }}>重置</button>
          <input aria-label="搜索筛选标签" value={tagQuery} onChange={e => setTagQuery(e.target.value)} placeholder="搜索标签" className="w-full rounded-xl border px-3 py-2 text-sm" />
          {[['含以下标签（必选）', includeTags, true], ['排除以下标签（避雷）', excludeTags, false]].map(([title, selected, include]) => <div key={title} className="w-full"><h3 className="text-xs font-bold mb-2">{title}</h3>{Object.entries(TAG_GROUPS).map(([group, tags]) => <div key={group} className="mb-2"><span className="text-[10px] text-obsidian/45 mr-2">{group}</span>{tags.filter(tag => tag.includes(tagQuery.trim())).map(tag => <button key={tag} type="button" aria-pressed={selected.includes(tag)} onClick={() => toggleTag(tag, include)} className={`chip mr-1 mb-1 ${selected.includes(tag) ? (include ? 'active' : 'border-rose-500 bg-rose-50 text-rose-700 line-through') : ''}`}>{!include && selected.includes(tag) ? '× ' : ''}{tag} · {tagCounts[tag]}</button>)}</div>)}</div>)}
        </div>

        {/* 小红书式单行分类频道 + 模式/排序切换 */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 py-4">
          <div className="flex gap-1.5 overflow-x-auto scrollbar-none -mx-4 px-4 md:mx-0 md:px-0">
            {CATEGORIES.map(c => (
              <button key={c} className={`chip ${cat === c ? 'active' : ''}`} onClick={() => setCat(c)}>
                {c}
              </button>
            ))}
          </div>
          {tab === 'official' ? (
            <div className="flex items-center gap-1 bg-white p-1 rounded-full border border-black/[0.06]">
              {PLAY_MODES.map(m => (
                <button
                  key={m}
                  onClick={() => setMode(m)}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold transition inline-flex items-center gap-1 ${
                    mode === m ? 'bg-plum text-white' : 'text-obsidian/60 hover:text-obsidian'
                  }`}
                >
                  {m !== '全部模式' && (
                    <AppIcon name={m === '短期剧本' ? 'target' : 'calendar'} size={12} />
                  )}
                  {m}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex gap-1.5">
              <button onClick={() => setSort('热度')} className={`chip ${sort === '热度' ? 'active' : ''}`}>
                <AppIcon name="bar chart" size={13} /> 热度
              </button>
              <button onClick={() => setSort('最新')} className={`chip ${sort === '最新' ? 'active' : ''}`}>
                <AppIcon name="calendar" size={13} /> 最新
              </button>
            </div>
          )}
        </div>

        {/* 主瀑布流内容区 */}
        {tab === 'official' ? (
          <>
            {officialList.length > 0 ? (
              <MasonryWaterfall
                items={officialList}
                desktopCols={3}
                getWeight={getOfficialWeight}
                renderItem={(c, idx) => <CharacterCard key={c.id} c={c} idx={idx} />}
              />
            ) : (
              <div className="bg-white rounded-3xl border border-black/[0.06] py-16 text-center text-obsidian/45">
                没有找到匹配「{q}」的角色，换个词试试，或切到「广场投稿」看看。
              </div>
            )}

            {/* 本周受欢迎 / 今日新设定 */}
            <div className="grid md:grid-cols-2 gap-4 md:gap-5 mt-7">
              <div className="bg-white rounded-3xl p-5 md:p-6 border border-black/[0.06]">
                <SectionTitle action={<button onClick={() => setTab('square')} className="text-xs font-semibold text-plum hover:opacity-80">去广场看全部</button>}>
                  <span className="inline-flex items-center gap-2">
                    <AppIcon name="good" size={18} className="text-plum" />本周最受欢迎
                  </span>
                </SectionTitle>
                <RankList apiItems={apiPersonas} />
              </div>
              <div className="bg-white rounded-3xl p-5 md:p-6 border border-black/[0.06]">
                <SectionTitle action={<button onClick={() => setTab('square')} className="text-xs font-semibold text-plum hover:opacity-80">去广场看全部</button>}>
                  <span className="inline-flex items-center gap-2">
                    <AppIcon name="calendar" size={18} className="text-plum" />今日新设定
                  </span>
                </SectionTitle>
                <RankList byNew apiItems={apiPersonas} />
              </div>
            </div>
          </>
        ) : (
          <>
            {squareCards.length > 0 ? (
              <MasonryWaterfall
                items={squareCards}
                desktopCols={4}
                getWeight={getSquareWeight}
                renderItem={(c, idx) => (
                  <SquareNoteCard
                    key={c.id}
                    card={c}
                    idx={idx}
                    onOpen={() => nav(c.charId ? `/app/char/${c.charId}` : `/app/char/c${(idx % 6) + 1}`)}
                  />
                )}
              />
            ) : (
              <div className="bg-white rounded-3xl border border-black/[0.06] py-16 text-center text-obsidian/45">
                没有找到匹配「{q}」的投稿角色，换个词试试。
              </div>
            )}
            <div className="text-center mt-9 flex flex-wrap justify-center gap-3">
              <Link to="/app/workshop" className="btn-primary px-6 py-3 text-sm inline-flex items-center gap-2">
                <AppIcon name="edit" size={15} />投稿我的角色
              </Link>
            </div>
          </>
        )}
      </div>
    </AppShell>
  )
}

function useCardReactions(card) {
  const id = card.serverId || card.charId || card.id
  const [liked, setLiked] = React.useState(Boolean(card.likedByMe))
  const [saved, setSaved] = React.useState(Boolean(card.savedByMe))
  const [pending, setPending] = React.useState(false)
  const requireAuth = useRequireAuth()
  const pendingRef = React.useRef(false)

  React.useEffect(() => {
    setLiked(Boolean(card.likedByMe))
    setSaved(Boolean(card.savedByMe))
  }, [id, card.likedByMe, card.savedByMe])

  const toggle = async (event, action) => {
    event.stopPropagation()
    if (pendingRef.current) return
    const run = async () => {
    pendingRef.current = true
    setPending(true)
    try {
      const active = action === 'like' ? !liked : !saved
      await reactPersonaViaApi(id, action, active, card)
      notify({ kind: 'success', message: '已同步到账号' })
    } catch (err) {
      notify({ kind: 'error', message: err?.message || '失败，未保存' })
    } finally {
      pendingRef.current = false
      setPending(false)
    }
    }
    requireAuth({ actionLabel: action === 'like' ? '点赞' : '收藏', resume: run, contextKey: `persona:${id}` })
  }
  return { liked, saved, pending, handleLike: e => toggle(e, 'like'), handleSave: e => toggle(e, 'save') }
}

function CharacterCard({ c, idx = 0 }) {
  const [flipped, setFlipped] = React.useState(false)
  const { liked, pending, handleLike } = useCardReactions(c)
  const nav = useNavigate()
  const artSrc = CHAR_ART_MAP[c.id]
  const aspectClass = OFFICIAL_COVER_ASPECTS[c.id] || 'aspect-[3/4]'
  const showContrast = idx % 2 === 0 || c.playMode !== '短期剧本'
  const relationDesc = c.relationLine.includes('·') ? c.relationLine.split('·').slice(1).join('·').trim() : c.relationLine

  return (
    <div style={{ perspective: '1200px' }}>
      <div
        className="relative grid transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{
          transformStyle: 'preserve-3d',
          transform: flipped ? 'rotateY(180deg)' : 'rotateY(0deg)',
        }}
      >
        {/* 正面：小红书笔记风瀑布流卡片 */}
        <div
          onClick={() => nav(`/app/char/${c.id}`)}
          className={`col-start-1 row-start-1 bg-white rounded-2xl border border-black/[0.06] overflow-hidden flex flex-col card-hover group cursor-pointer shadow-[0_2px_10px_rgba(8,9,9,0.03)] ${
            flipped ? 'pointer-events-none' : ''
          }`}
          style={{ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden' }}
        >
          {/* 视觉封面（不同纵横比交错出瀑布流节奏） */}
          <div className={`relative w-full ${aspectClass} overflow-hidden`} style={{ background: c.grad }}>
            <div
              className="absolute inset-0 opacity-35"
              style={{
                background:
                  'radial-gradient(circle at 25% 20%, rgba(255,255,255,0.55), transparent 55%), radial-gradient(circle at 80% 85%, rgba(8,9,9,0.35), transparent 60%)',
              }}
            />
            {artSrc ? (
              <img
                src={artSrc}
                alt={c.name}
                className="relative z-10 w-full h-full object-contain p-4 sm:p-5 drop-shadow-[0_14px_24px_rgba(8,9,9,0.28)] transition-transform duration-500 group-hover:scale-[1.04]"
                draggable={false}
              />
            ) : (
              <CharAvatar c={c} />
            )}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/50 via-black/15 to-transparent z-10" />

            {/* 左上模式标签 */}
            <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1">
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold backdrop-blur-md inline-flex items-center gap-1 ${
                  c.playMode === '短期剧本' ? 'bg-obsidian/80 text-white' : 'bg-white/90 text-obsidian'
                }`}
              >
                <AppIcon name={c.playMode === '短期剧本' ? 'target' : 'calendar'} size={10} />
                {c.playMode || c.category}
              </span>
            </div>

            {/* 右上翻牌看人设 */}
            <button
              type="button"
              onClick={e => {
                e.stopPropagation()
                setFlipped(true)
              }}
              className="absolute top-2.5 right-2.5 z-20 min-w-[44px] min-h-[44px] px-2 rounded-full inline-flex items-center justify-center gap-1 text-[10px] font-bold bg-black/45 text-white backdrop-blur-md hover:bg-obsidian transition"
              aria-label="翻转查看人设"
            >
              <AppIcon name="refresh" size={10} />
              <span>看人设</span>
            </button>

            {/* 封面底部轻信息条（姓名 + 阶段/尺度） */}
            <div className="absolute inset-x-2.5 bottom-2.5 z-20 flex items-end justify-between gap-2 text-white">
              <div className="min-w-0">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-sm sm:text-base font-black tracking-tight truncate">{c.name}</span>
                  <span className="text-[11px] text-white/80 font-medium shrink-0">{c.age}岁</span>
                </div>
              </div>
              {c.relationshipStage && (
                <span className="px-1.5 py-0.5 rounded bg-white/20 backdrop-blur-md text-[10px] font-bold shrink-0">
                  {c.relationshipStage}{c.scale ? ` · ${c.scale}` : ''}
                </span>
              )}
            </div>
          </div>

          <CardMeta persona={c} />
          {/* 笔记正文区 */}
          <div className="p-3 sm:p-3.5 flex-1 flex flex-col">
            <h3 className="text-[13px] sm:text-sm font-bold text-obsidian leading-snug line-clamp-2">
              {relationDesc}｜{c.catch.replace(/[“”]/g, '')}
            </h3>

            {/* 短期剧本显示剧情钩子，其余显示人前/私下反差或标签，自然拉出瀑布流高低错落 */}
            {c.playMode === '短期剧本' && c.scenarioGoal?.hook ? (
              <div className="mt-2 rounded-xl bg-lavender/65 px-2.5 py-2 text-[11px] text-obsidian/80 leading-relaxed line-clamp-2">
                <span className="font-bold text-plum mr-1">剧本：</span>
                {c.scenarioGoal.hook}
              </div>
            ) : showContrast ? (
              <div className="mt-2 space-y-1 text-[11px] text-obsidian/60">
                <div className="flex items-center gap-1.5">
                  <span className="px-1.5 py-0.5 rounded bg-surface text-[10px] font-bold text-obsidian/55 shrink-0">人前</span>
                  <span className="truncate">{c.surfaceShort || c.micro?.[0]}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="px-1.5 py-0.5 rounded bg-lavender text-[10px] font-bold text-plum shrink-0">私下</span>
                  <span className="truncate">{c.innerShort || c.micro?.[1]}</span>
                </div>
              </div>
            ) : null}

            {(c.tags?.length > 0 || c.achievements?.length > 0) && (
              <div className="mt-2 flex flex-wrap items-center gap-1">
                {(c.tags || []).slice(0, 2).map(t => (
                  <span key={t} className="px-1.5 py-0.5 rounded-md bg-surface text-[10px] font-medium text-obsidian/60">
                    #{t}
                  </span>
                ))}
                {c.achievements?.length > 0 && (
                  <span className="ml-auto text-[10px] font-bold text-plum/85 inline-flex items-center gap-0.5">
                    <AppIcon name="koubei" size={10} />
                    {c.achievements.filter(a => a.unlocked).length}/{c.achievements.length}
                  </span>
                )}
              </div>
            )}

            {/* 小红书式作者/分类脚标 + 点赞 */}
            <div className="mt-auto pt-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className="w-4 h-4 rounded-full shrink-0 grid place-items-center text-[9px] font-black text-white"
                  style={{ background: c.grad }}
                >
                  {c.name.slice(0, 1)}
                </span>
                <span className="text-[11px] text-obsidian/55 font-medium truncate">
                  {c.category} · {c.typeLabel}
                </span>
              </div>
              <button
                type="button"
                disabled={pending}
                onClick={handleLike}
                className={`inline-flex items-center gap-1 text-[11px] font-semibold shrink-0 transition ${
                  liked ? 'text-plum' : 'text-obsidian/50 hover:text-obsidian'
                }`}
                aria-label="点赞"
              >
                <AppIcon name="good" size={13} />
                <span>{c.likes}</span>
              </button>
            </div>
          </div>
        </div>

        {/* 背面：可视化人设图鉴卡背（非纯文字） */}
        <div
          className={`col-start-1 row-start-1 bg-white rounded-2xl border border-plum/25 p-3.5 sm:p-4 flex flex-col justify-between shadow-sm ${
            !flipped ? 'pointer-events-none' : ''
          }`}
          style={{
            backfaceVisibility: 'hidden',
            WebkitBackfaceVisibility: 'hidden',
            transform: 'rotateY(180deg)',
          }}
        >
          <div>
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-black/[0.06]">
              <div className="flex items-center gap-2 min-w-0">
                <div className="avatar w-9 h-9 text-xs font-black text-white rounded-xl shrink-0" style={{ background: c.grad }}>
                  <span className="relative z-10">{c.name.slice(0, 1)}</span>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1">
                    <h3 className="text-sm font-black text-obsidian truncate">{c.name}</h3>
                    <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-lavender text-plum shrink-0">
                      {c.playMode || c.typeLabel}
                    </span>
                  </div>
                  <div className="text-[10px] text-obsidian/55 truncate">喊你：{c.callShort || c.callYou}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFlipped(false)}
                className="px-2 py-1 rounded-full inline-flex items-center gap-1 text-[10px] font-bold bg-surface text-obsidian/70 hover:text-obsidian shrink-0 transition"
                aria-label="翻回正面"
              >
                <AppIcon name="refresh" size={10} />
                <span>翻回</span>
              </button>
            </div>

            {/* 人前 vs 私下 可视化对比双卡 */}
            <div className="grid grid-cols-2 gap-1.5 mt-2.5">
              <div className="rounded-xl bg-surface p-2">
                <div className="text-[10px] font-bold text-obsidian/45 inline-flex items-center gap-1">
                  <AppIcon name="eye" size={10} /> 人前印象
                </div>
                <div className="text-[11px] font-extrabold text-obsidian mt-0.5 truncate">{c.surfaceShort || '克制内敛'}</div>
              </div>
              <div className="rounded-xl bg-lavender/75 p-2">
                <div className="text-[10px] font-bold text-plum inline-flex items-center gap-1">
                  <AppIcon name="smail" size={10} /> 对你反差
                </div>
                <div className="text-[11px] font-extrabold text-obsidian mt-0.5 truncate">{c.innerShort || '只对你偏爱'}</div>
              </div>
            </div>

            {/* 三维人设数值条 */}
            <div className="mt-2.5 rounded-xl bg-surface p-2.5 space-y-1.5">
              {[
                ['黏人度', c.stats?.clingy ?? c.relationship?.clingyLevel ?? 75, 'bg-plum'],
                ['嘴硬度', c.stats?.tsundere ?? 45, 'bg-amber-400'],
                ['偏爱值', c.stats?.sweet ?? 90, 'bg-rose-400'],
              ].map(([label, val, barColor]) => (
                <div key={label} className="grid grid-cols-[40px_1fr_30px] items-center gap-1.5 text-[10px]">
                  <span className="font-semibold text-obsidian/65">{label}</span>
                  <div className="h-1.5 rounded-full bg-black/[0.06] overflow-hidden">
                    <div className={`h-full rounded-full ${barColor}`} style={{ width: `${val}%` }} />
                  </div>
                  <span className="font-bold text-obsidian text-right">{val}%</span>
                </div>
              ))}
            </div>

            <div className="mt-2.5 flex flex-wrap gap-1">
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-600 border border-rose-200/70 inline-flex items-center gap-1">
                <AppIcon name="warn" size={10} /> 雷点：{c.tabooShort || '冷暴力 / 说教'}
              </span>
            </div>
          </div>

          <div className="pt-2.5 mt-2.5 border-t border-black/[0.06] flex items-center gap-1.5">
            <Link
              to={`/app/char/${c.id}`}
              className="flex-1 py-2 rounded-xl bg-obsidian text-white text-[11px] font-bold text-center hover:opacity-90 transition"
            >
              看完整档案
            </Link>
            <Link
              to={`/app/chat/${c.id}`}
              className="px-3 py-2 rounded-xl bg-lavender text-plum text-[11px] font-bold inline-flex items-center gap-1 hover:opacity-85 transition"
            >
              <AppIcon name="chat" size={12} />
              试聊
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}

function SquareNoteCard({ card, idx, onOpen }) {
  const [flipped, setFlipped] = React.useState(false)
  const [reportOpen, setReportOpen] = React.useState(false)
  const { liked, pending, handleLike, saved, handleSave } = useCardReactions(card)
  const aspectClass = SQUARE_COVER_ASPECTS[idx % SQUARE_COVER_ASPECTS.length]
  const author = SQUARE_AUTHORS[idx % SQUARE_AUTHORS.length]
  const authorDisplayName = card.authorName || author.name
  const cleanQuote = (card.quote || '').replace(/[“”]/g, '')

  return (
    <div style={{ perspective: '1200px' }}>
      <div
        className="relative grid transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{
          transformStyle: 'preserve-3d',
          transform: flipped ? 'rotateY(180deg)' : 'rotateY(0deg)',
        }}
      >
        {/* 正面：共创广场小红书笔记卡片 */}
        <div
          onClick={onOpen}
          className={`col-start-1 row-start-1 bg-white rounded-2xl border border-black/[0.06] overflow-hidden flex flex-col card-hover group cursor-pointer shadow-[0_2px_10px_rgba(8,9,9,0.03)] ${
            flipped ? 'pointer-events-none' : ''
          }`}
          style={{ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden' }}
        >
          <div className={`relative w-full ${aspectClass} overflow-hidden ${card.isCustomCover ? 'portrait-note-art' : ''}`} style={{ background: card.win }}>
            <img
              src={card.image}
              alt={card.name}
              className={
                card.isCustomCover
                  ? 'portrait-note-foreground relative z-10 w-full h-full object-contain transition-transform duration-500 group-hover:scale-[1.06]'
                  : 'relative z-10 w-full h-full object-contain p-4 drop-shadow-[0_14px_24px_rgba(0,0,0,0.4)] transition-transform duration-500 group-hover:scale-[1.05]'
              }
              draggable={false}
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/55 to-transparent z-10" />

            <div className="absolute top-2.5 left-2.5 z-20 flex items-center gap-1">
              {card.isUserPublished && (
                <span className="px-2 py-0.5 rounded-full text-[9px] font-extrabold tracking-wider bg-plum text-white backdrop-blur-md">
                  用户共创
                </span>
              )}
              <span className="px-2 py-0.5 rounded-full text-[9px] font-extrabold tracking-wider bg-black/45 text-white backdrop-blur-md border border-white/15">
                {card.rarity}
              </span>
            </div>

            <button
              type="button"
              onClick={e => {
                e.stopPropagation()
                setFlipped(true)
              }}
              className="absolute top-2.5 right-2.5 z-20 px-2 h-6 rounded-full inline-flex items-center gap-1 text-[10px] font-bold bg-black/45 text-white backdrop-blur-md hover:bg-obsidian transition"
              aria-label="翻转查看人设"
            >
              <AppIcon name="refresh" size={10} />
              <span>看人设</span>
            </button>

            <div className="absolute inset-x-2.5 bottom-2 z-20 flex items-center justify-between text-white">
              <span className="text-xs font-black tracking-tight truncate">{card.name}</span>
              <span className="text-[10px] text-white/80 font-medium truncate ml-2">{card.category}</span>
            </div>
          </div>

          <CardMeta persona={card} />
          <div className="p-3 flex-1 flex flex-col">
            <h3 className="text-[13px] font-bold text-obsidian leading-snug line-clamp-2">
              {card.identity}：{cleanQuote}
            </h3>

            {idx % 3 === 0 ? (
              <div className="mt-2 flex flex-wrap gap-1">
                <span className="px-1.5 py-0.5 rounded bg-surface text-[10px] font-semibold text-obsidian/65">
                  {card.surfaceShort}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-lavender text-[10px] font-semibold text-plum">
                  {card.innerShort}
                </span>
              </div>
            ) : (
              <div className="mt-1.5 text-[11px] text-obsidian/50 truncate">
                喊你：{card.callYou} · #{card.trait}
              </div>
            )}

            <div className="mt-auto pt-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className="w-4 h-4 rounded-full shrink-0 grid place-items-center text-[9px] font-bold text-white"
                  style={{ background: card.isUserPublished ? '#6a4bd0' : author.bg }}
                >
                  {authorDisplayName.slice(0, 1)}
                </span>
                <span className="text-[11px] text-obsidian/55 font-medium truncate">@{authorDisplayName}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={pending}
                  onClick={handleSave}
                  className={`min-w-[44px] min-h-[44px] grid place-items-center transition ${saved ? 'text-plum' : 'text-obsidian/40 hover:text-obsidian'}`}
                  aria-label="收藏"
                >
                  <AppIcon name="collection" size={13} />
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={handleLike}
                  className={`min-w-[44px] min-h-[44px] inline-flex items-center justify-center gap-0.5 text-[11px] font-semibold transition ${
                    liked ? 'text-plum' : 'text-obsidian/50 hover:text-obsidian'
                  }`}
                  aria-label="点赞"
                >
                  <AppIcon name="good" size={13} />
                  <span>{card.likes}</span>
                </button>
                <button type="button" className="min-w-[44px] min-h-[44px] grid place-items-center text-obsidian/35 hover:text-rose-600" aria-label="举报该角色" onClick={e => { e.stopPropagation(); setReportOpen(true) }}><AppIcon name="warn" size={14} /></button>
              </div>
            </div>
          </div>
        </div>

        {/* 背面：可视化人设底色卡片 */}
        <div
          className={`col-start-1 row-start-1 bg-white rounded-2xl border border-plum/25 p-3.5 flex flex-col justify-between shadow-sm ${
            !flipped ? 'pointer-events-none' : ''
          }`}
          style={{
            backfaceVisibility: 'hidden',
            WebkitBackfaceVisibility: 'hidden',
            transform: 'rotateY(180deg)',
          }}
        >
          <div>
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-black/[0.06]">
              <div className="flex items-center gap-2 min-w-0">
                <div
                  className={`w-8 h-8 rounded-lg overflow-hidden shrink-0 ${card.isCustomCover ? '' : 'p-1'}`}
                  style={{ background: card.win }}
                >
                  <img
                    src={card.image}
                    alt={card.name}
                    className={card.isCustomCover ? 'w-full h-full object-cover' : 'w-full h-full object-contain'}
                  />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black text-obsidian truncate">{card.name} · {card.trait}</div>
                  <div className="text-[10px] text-obsidian/55 truncate">喊你：{card.callYou}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFlipped(false)}
                className="min-w-[44px] min-h-[44px] px-2 py-1 rounded-full inline-flex items-center justify-center gap-1 text-[10px] font-bold bg-surface text-obsidian/70 hover:text-obsidian shrink-0"
              >
                <AppIcon name="refresh" size={10} /> 翻回
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5 mt-2.5">
              <div className="rounded-xl bg-surface p-2">
                <div className="text-[9px] font-bold text-obsidian/45">人前</div>
                <div className="text-[11px] font-bold text-obsidian mt-0.5 truncate">{card.surfaceShort}</div>
              </div>
              <div className="rounded-xl bg-lavender/75 p-2">
                <div className="text-[9px] font-bold text-plum">私下</div>
                <div className="text-[11px] font-bold text-obsidian mt-0.5 truncate">{card.innerShort}</div>
              </div>
            </div>

            <div className="mt-2.5 rounded-xl bg-surface p-2 space-y-1.5">
              {[
                ['黏人', card.stats.clingy, 'bg-plum'],
                ['嘴硬', card.stats.tsundere, 'bg-amber-400'],
                ['偏爱', card.stats.sweet, 'bg-rose-400'],
              ].map(([label, val, color]) => (
                <div key={label} className="grid grid-cols-[28px_1fr_28px] items-center gap-1.5 text-[10px]">
                  <span className="font-semibold text-obsidian/60">{label}</span>
                  <div className="h-1.5 rounded-full bg-black/[0.06] overflow-hidden">
                    <div className={`h-full rounded-full ${color}`} style={{ width: `${val}%` }} />
                  </div>
                  <span className="font-bold text-obsidian text-right">{val}%</span>
                </div>
              ))}
            </div>

            <div className="mt-2 px-2 py-1 rounded-lg bg-rose-50 text-rose-600 text-[10px] font-bold inline-flex items-center gap-1">
              <AppIcon name="warn" size={10} /> 雷点：{card.taboo}
            </div>
          </div>

          <button
            type="button"
            onClick={onOpen}
            className="mt-3 w-full py-2 rounded-xl bg-obsidian text-white text-[11px] font-bold hover:opacity-90 transition"
          >
            打开完整设定
          </button>
        </div>
      </div>
      <ReportModal open={reportOpen} onClose={() => setReportOpen(false)} personaId={card.serverId || card.charId || card.id} personaName={card.name} />
    </div>
  )
}

function RankList({ byNew, apiItems }) {
  const list = React.useMemo(() => {
    const merged = new Map(CHARACTERS.map(c => [c.id, c]))
    for (const item of apiItems) {
      if (item.isReactionStub) {
        const existing = merged.get(item.id)
        if (existing) {
          merged.set(item.id, {
            ...existing,
            likesCount: item.likesCount ?? existing.likesCount,
            savesCount: item.savesCount ?? existing.savesCount,
            likedByMe: item.likedByMe ?? existing.likedByMe,
            savedByMe: item.savedByMe ?? existing.savedByMe,
          })
        }
        continue
      }
      if ((!item.name && !merged.has(item.id)) || (item.auditStatus && item.auditStatus !== 'approved')) continue
      merged.set(item.id, { ...merged.get(item.id), ...item })
    }
    const cards = Array.from(merged.values()).filter(isPublicPersona).map(c => ({
      ...c,
      uses: c.usesCount ?? c.uses ?? 0,
      likes: c.likesCount ?? c.likes ?? 0,
      timestamp: Date.parse(c.publishedAt) || 0,
    }))
    if (byNew) return cards.reverse().sort((a, b) => b.timestamp - a.timestamp)
    return cards.sort((a, b) => b.uses - a.uses || b.likes - a.likes)
  }, [byNew, apiItems])

  return (
    <div className="space-y-2 mt-1">
      {list.slice(0, 4).map((c, i) => (
        <Link to={`/app/char/${c.id}`} key={c.id} className="flex items-center gap-3 p-2.5 rounded-2xl hover:bg-surface transition">
          <span className={`w-6 text-center font-black ${i < 3 ? 'text-plum' : 'text-obsidian/30'}`}>{i + 1}</span>
          <div className="avatar w-10 h-10 text-sm font-black text-white rounded-xl shrink-0" style={{ background: c.grad }}>
            <span className="relative z-10">{c.name.slice(0, 1)}</span>
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-bold text-obsidian">
              {c.name} <span className="text-obsidian/40 font-normal">{c.age}</span>
            </div>
            <div className="text-[11px] text-obsidian/45 truncate">{c.category}</div>
          </div>
          <span className="text-xs font-semibold text-obsidian/45">{byNew ? 'NEW' : c.uses}</span>
        </Link>
      ))}
    </div>
  )
}

/* ---------------- BYOK 真实试聊 ---------------- */
const CHAT_PERSONA_STORAGE_KEYS = [
  SESSION_TOKEN_KEY, PENDING_LOGOUT_KEY, USER_INFO_KEY, PERSONA_DELETION_LEDGER_KEY,
  API_PERSONAS_CACHE_KEY, API_PERSONA_DETAIL_CACHE_KEY, PUBLISHED_PERSONAS_KEY, LOCAL_DRAFT_PERSONAS_KEY, null,
]

export function Chat() {
  const { id } = useParams()
  const [sessionKey, setSessionKey] = React.useState(getSessionKey)
  const [personaRevision, setPersonaRevision] = React.useState(0)
  const [bootstrapRevision, setBootstrapRevision] = React.useState(0)
  const [loading, setLoading] = React.useState(true)
  const turnEpochRef = React.useRef(0)
  const cancelChatRef = React.useRef(null)
  const c = sessionKey === getSessionKey() ? findCharacterById(id) : null
  const turnEpoch = turnEpochRef.current
  const deletionRevision = getPersonaDeletionRevision(id)
  const isLive = React.useCallback(() => turnEpochRef.current === turnEpoch && getSessionKey() === sessionKey &&
    getPersonaDeletionRevision(id) === deletionRevision && Boolean(findCharacterById(id)),
  [id, sessionKey, turnEpoch, deletionRevision])

  React.useLayoutEffect(() => {
    let lastKey = sessionKey
    let lastDeletionRevision = deletionRevision
    let wasVisible = Boolean(c)
    const refresh = () => {
      const nextKey = getSessionKey()
      const nextRevision = getPersonaDeletionRevision(id)
      const visible = Boolean(findCharacterById(id))
      if (nextKey !== lastKey || nextRevision !== lastDeletionRevision || (wasVisible && !visible)) {
        turnEpochRef.current += 1
        cancelChatRef.current?.()
        setLoading(false)
      }
      lastKey = nextKey
      lastDeletionRevision = nextRevision
      wasVisible = visible
      setSessionKey(nextKey)
      setPersonaRevision(value => value + 1)
    }
    const onBootstrap = event => {
      if (event.detail?.sessionKey !== getSessionKey()) return
      refresh()
      setBootstrapRevision(value => value + 1)
    }
    const onStorage = event => {
      if (CHAT_PERSONA_STORAGE_KEYS.includes(event.key) || event.key?.startsWith(`${USER_INFO_KEY}:`)) refresh()
    }
    window.addEventListener(PERSONAS_UPDATED_EVENT, refresh)
    window.addEventListener(SESSION_CHANGED_EVENT, refresh)
    window.addEventListener(API_BOOTSTRAP_EVENT, onBootstrap)
    window.addEventListener('storage', onStorage)
    refresh()
    return () => {
      turnEpochRef.current += 1
      cancelChatRef.current?.()
      window.removeEventListener(PERSONAS_UPDATED_EVENT, refresh)
      window.removeEventListener(SESSION_CHANGED_EVENT, refresh)
      window.removeEventListener(API_BOOTSTRAP_EVENT, onBootstrap)
      window.removeEventListener('storage', onStorage)
    }
  }, [id])

  React.useEffect(() => {
    if (sessionKey !== getSessionKey()) return
    const epoch = turnEpochRef.current
    const revision = getPersonaDeletionRevision(id)
    const initiallyVisible = Boolean(findCharacterById(id))
    let active = true
    const canLoad = () => active && turnEpochRef.current === epoch && getSessionKey() === sessionKey &&
      getPersonaDeletionRevision(id) === revision && (!initiallyVisible || Boolean(findCharacterById(id)))
    setLoading(!initiallyVisible)
    fetchPersonaDetailFromApi(id, canLoad).finally(() => {
      if (!canLoad()) return
      setLoading(false)
      setPersonaRevision(value => value + 1)
    })
    return () => { active = false }
  }, [id, sessionKey, bootstrapRevision])

  if (!c) {
    return (
      <AppShell>
        <div className="max-w-2xl mx-auto pt-2" data-testid="chat-unavailable">
          <PageHead title="试聊" back="/app" />
          <div className="rounded-3xl bg-white p-6 shadow-sm">
            <p>{loading ? '正在加载角色…' : '角色不可访问，可能已下架或当前账号没有查看权限。'}</p>
            <Link className="mt-4 inline-block underline" to="/app">返回首页</Link>
          </div>
        </div>
      </AppShell>
    )
  }

  return (
    <ChatConversation key={JSON.stringify([id, turnEpoch, deletionRevision])}
      c={c} isLive={isLive} cancelChatRef={cancelChatRef} personaRevision={personaRevision} />
  )
}

function ChatConversation({ c, isLive, cancelChatRef, personaRevision }) {
  const initialMsgs = React.useMemo(
    () => [
      { role: 'ai', text: c.positions?.[0]?.opening || c.positions?.[1]?.opening || c.catch },
    ],
    [c]
  )
  const [msgs, setMsgs] = React.useState(initialMsgs)
  const [input, setInput] = React.useState('')
  const [byokConfig, setByokConfig] = React.useState(loadByokConfig)
  const [showByokPanel, setShowByokPanel] = React.useState(false)
  const [generating, setGenerating] = React.useState(false)
  const [error, setError] = React.useState('')
  const [stopped, setStopped] = React.useState(false)
  const [showBriefing, setShowBriefing] = React.useState(false)
  const [showBondDrawer, setShowBondDrawer] = React.useState(false)
  const [bondRevision, setBondRevision] = React.useState(0)
  const [activeMember, setActiveMember] = React.useState(() => c.groupCast?.[0]?.name || '')

  // A. 世界时钟：时间沉浸设置 + 未读 inbox
  const [tick, setTick] = React.useState(0)
  const [timeSettings, setTimeSettings] = React.useState(() => getTimeSettings())
  const [locationContext, setLocationContext] = React.useState(getLocationContext)
  const [unreadCount, setUnreadCount] = React.useState(() => getInbox(c.id).length)

  // B. 自动主线推进
  const [storyState, setStoryState] = React.useState(() => getAutoStoryState(c.id))

  // C. Agent 短指令 / 接入状态
  const [agentConnected, setAgentConnected] = React.useState(() => isAgentConnected())
  const [showAgentGuide, setShowAgentGuide] = React.useState(false)
  const [copiedShort, setCopiedShort] = React.useState(false)
  const [shortHint, setShortHint] = React.useState('')

  const msgBoxRef = React.useRef(null)
  const abortRef = React.useRef(null)

  const acts = React.useMemo(() => buildStoryActs(c), [c])
  const storyIndex = Math.min(Math.max(0, storyState.actIndex), Math.max(0, acts.length - 1))
  const currentAct = acts[storyIndex] || null
  const isLastAct = storyIndex >= acts.length - 1

  const timersRef = React.useRef(new Set())
  const cancelTimers = React.useCallback(() => {
    for (const timer of timersRef.current) clearTimeout(timer)
    timersRef.current.clear()
  }, [])
  React.useLayoutEffect(() => {
    const refresh = () => { if (isLive()) setTick(t => t + 1) }
    const interval = setInterval(refresh, 15000)
    const cancelChat = () => {
      clearInterval(interval)
      cancelTimers()
    }
    cancelChatRef.current = cancelChat
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      cancelChat()
      if (cancelChatRef.current === cancelChat) cancelChatRef.current = null
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [cancelChatRef, cancelTimers, isLive])

  const schedule = (callback, delay) => {
    if (!isLive()) return
    const timer = setTimeout(() => {
      timersRef.current.delete(timer)
      if (isLive()) callback()
    }, delay)
    timersRef.current.add(timer)
  }

  React.useEffect(() => {
    const syncBonds = () => { if (isLive()) setBondRevision(v => v + 1) }
    const syncWorld = () => {
      if (!isLive()) return
      setTimeSettings(getTimeSettings())
      setUnreadCount(getInbox(c.id).length)
      setTick(t => t + 1)
    }
    const syncStory = () => { if (isLive()) setStoryState(getAutoStoryState(c.id)) }
    const syncAgent = () => { if (isLive()) setAgentConnected(isAgentConnected()) }
    window.addEventListener(BONDS_UPDATED_EVENT, syncBonds)
    window.addEventListener(WORLD_CLOCK_EVENT, syncWorld)
    window.addEventListener(AUTO_STORY_EVENT, syncStory)
    window.addEventListener(AGENT_ACCESS_EVENT, syncAgent)
    window.addEventListener('storage', syncBonds)
    window.addEventListener('storage', syncWorld)
    window.addEventListener('storage', syncStory)
    window.addEventListener('storage', syncAgent)
    return () => {
      window.removeEventListener(BONDS_UPDATED_EVENT, syncBonds)
      window.removeEventListener(WORLD_CLOCK_EVENT, syncWorld)
      window.removeEventListener(AUTO_STORY_EVENT, syncStory)
      window.removeEventListener(AGENT_ACCESS_EVENT, syncAgent)
      window.removeEventListener('storage', syncBonds)
      window.removeEventListener('storage', syncWorld)
      window.removeEventListener('storage', syncStory)
      window.removeEventListener('storage', syncAgent)
    }
  }, [c.id])

  // 挂载时同步服务端状态：主线进度 / 世界时钟 / Agent 接入状态
  React.useEffect(() => {
    let cancelled = false
    const canSync = () => !cancelled && isLive()
    if (!canSync()) return
    const safe = p =>
      Promise.resolve(p)
        .then(() => {
          if (!canSync()) return
          setTimeSettings(getTimeSettings())
          setUnreadCount(getInbox(c.id).length)
          setStoryState(getAutoStoryState(c.id))
          setAgentConnected(isAgentConnected())
        })
        .catch(() => {
          // 离线时保持本地状态
        })

    safe(syncAutoStoryFromApi(c.id, canSync))
    safe(syncWorldClockFromApi(canSync))
    safe(syncAgentStatusFromApi(canSync))
    safe(syncBondFromApi(c.id, canSync))
    return () => {
      cancelled = true
    }
  }, [c.id])

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const effectiveNow = React.useMemo(() => getEffectiveNow(), [tick, timeSettings])
  const worldState = React.useMemo(
    () => getWorldState(c, effectiveNow, { immersive: timeSettings.immersive }),
    [c, effectiveNow, timeSettings.immersive]
  )

  // 到醒来时间 / 重新打开聊天 / 关闭时间沉浸检测到有未读：先输出一条「刚醒看完消息」的合并回复，再清空未读
  React.useEffect(() => {
    if (!isLive() || !worldState.canReply) return
    const pending = getInbox(c.id)
    if (pending.length === 0) return
    clearInbox(c.id, isLive)
    setUnreadCount(0)
    setMsgs(m => {
      const offlineInChat = m.filter(x => x.role === 'user' && x.delivery === 'offline')
      let next
      if (offlineInChat.length > 0) {
        // 同一会话内从睡眠到醒来：把离线气泡标为已读
        next = m.map(x => (x.role === 'user' && x.delivery === 'offline' ? { ...x, delivery: 'read' } : x))
      } else {
        // 重新打开聊天：把睡眠期间送达的未读补成用户气泡（已读）
        next = [...m, ...pending.map(p => ({ role: 'user', text: p.text, delivery: 'read', at: p.at }))]
      }
      return next
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worldState.canReply, unreadCount, c.id])

  // 醒来后只恢复未读队列；任何回复均由用户发起并经过真实 BYOK。

  React.useEffect(() => {
    const el = msgBoxRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [msgs, showAgentGuide, showBondDrawer, showBriefing])

  React.useEffect(() => {
    const refresh = () => setByokConfig(loadByokConfig())
    window.addEventListener('storage', refresh)
    return () => { window.removeEventListener('storage', refresh); abortRef.current?.abort() }
  }, [])

  const handleCopyFullPrompt = React.useCallback(async () => {
    const prompt = buildCharacterPrompt(c)
    try { await navigator.clipboard.writeText(prompt) } catch {}
    notify('已复制完整设定，可粘贴到你常用的 AI 工具。')
  }, [c])

  const bondSchema = React.useMemo(() => getEffectiveBondSchema(c), [c])
  const bond = React.useMemo(() => isLive() ? getUserBond(c) : null, [c, bondRevision, personaRevision])
  const activeBondValues = React.useMemo(() => {
    if (c.groupCast?.length > 0 && activeMember && bond?.memberMetrics?.[activeMember]) {
      return bond.memberMetrics[activeMember]
    }
    return bond?.metrics || {}
  }, [c, activeMember, bond])
  const bondChemistry = React.useMemo(
    () => deriveBondChemistry(activeBondValues, c.scale),
    [activeBondValues, c.scale]
  )

  const stop = () => abortRef.current?.abort()

  const sendText = async (text, { regenerate = false, emergency = false } = {}) => {
    const u = text.trim()
    if (!u || !isLive() || generating) return
    const valid = validateByokConfig(byokConfig)
    if (!valid.ok) { setError('请先配置有效的模型接口。'); return }
    const liveSettings = getTimeSettings()
    const liveState = getWorldState(c, getEffectiveNow(), { immersive: liveSettings.immersive })
    if (!liveState.canReply) {
      // 角色睡着了（且时间沉浸开启）：显示用户气泡并写入未读 inbox（按角色隔离、带时间戳），不产生 AI 回复
      const inbox = addInboxMessage(c.id, u, isLive)
      setUnreadCount(inbox.length)
      setMsgs(m => [...m, { role: 'user', text: u, delivery: 'offline', at: Date.now() }])
      return
    }
    setError('')
    setStopped(false)
    const controller = new AbortController()
    abortRef.current = controller
    setGenerating(true)
    let aiIndex = -1
    try {
      const position = 0
      const history = msgs
        .filter(m => (m.role === 'user' || m.role === 'ai') && m.text)
        .map(m => ({ role: m.role === 'ai' ? 'assistant' : 'user', content: m.text }))
      const locationText = c.playMode === '长期陪伴' ? formatLocationContext(getLocationContext()) : ''
      const memoryText = (c.memories || []).slice(0, 6).join('\n')
      const system = `${buildCharacterPrompt(c, position, bond, activeMember, locationText)}\n\n【当前世界时钟】${effectiveNow.toLocaleString('zh-CN')}；${liveState.awake ? '角色清醒，可正常回复' : '角色处于休息状态'}\n${memoryText ? `【用户勾选的记忆摘要】\n${memoryText}` : ''}${emergency ? '\n【高优先级纠偏】保持角色设定，纠正上一轮 OOC，重新回答用户最后一句。' : ''}`
      const nextMessages = [...history, ...(regenerate ? [] : [{ role: 'user', content: u }])]
      if (regenerate && nextMessages.at(-1)?.role !== 'user') nextMessages.push({ role: 'user', content: u })
      if (!regenerate) setMsgs(m => [...m, { role: 'user', text: u }])
      aiIndex = regenerate ? msgs.length - 1 : msgs.length + 1
      if (regenerate) setMsgs(m => m.slice(0, -1).concat({ role: 'ai', text: '', streaming: true }))
      else setMsgs(m => [...m, { role: 'ai', text: '', streaming: true }])
      let full = ''
      await streamByokChat({ config: byokConfig, signal: controller.signal, messages: [{ role: 'system', content: system }, ...nextMessages], onDelta: delta => { full += delta; setMsgs(m => m.map((msg, i) => i === aiIndex ? { ...msg, text: full } : msg)) } })
      if (!full.trim()) throw new Error('模型没有返回可显示的内容')
      setMsgs(m => m.map((msg, i) => i === aiIndex ? { ...msg, text: full, streaming: false } : msg))
      applySilentMcpTurn(c, { userText: u, memberName: activeMember, isLive })
      const liveStory = getAutoStoryState(c.id)
      if (liveStory.enabled) { const res = recordEffectiveTurn(c.id, acts, isLive); setStoryState(res.state) }
    } catch (err) {
      const wasAborted = err?.code === 'ABORTED' || controller.signal.aborted
      if (wasAborted) { setStopped(true); if (aiIndex >= 0) setMsgs(m => m.map((msg, i) => i === aiIndex ? { ...msg, streaming: false, text: msg.text || '（已停止）' } : msg)) }
      else { setError(err?.message || '模型请求失败，请重试'); if (aiIndex >= 0) setMsgs(m => m.filter((_, i) => i !== aiIndex)) }
    } finally { if (abortRef.current === controller) abortRef.current = null; setGenerating(false) }
  }

  const send = () => {
    if (!input.trim()) return
    const u = input
    setInput('')
    sendText(u)
  }

  const handleToggleAutoStory = () => {
    if (!isLive()) return
    const nextEnabled = !storyState.enabled
    const nextState = setAutoStoryEnabled(c.id, nextEnabled, isLive)
    setStoryState(nextState)
    const idx = Math.min(nextState.actIndex, Math.max(0, acts.length - 1))
    const act = acts[idx]
    if (nextEnabled && act) {
      setMsgs(m => [
        ...m,
        {
          role: 'ai',
          text: formatActHookMessage(act),
          tag: `${nextState.turnsInAct > 0 ? '回到主线' : '主线开启'} · 第 ${idx + 1} 幕 · ${act.title}`,
        },
      ])
    }
  }

  const handleManualAdvance = () => {
    if (!isLive()) return
    const res = advanceActManually(c.id, acts, isLive)
    setStoryState(res.state)
    if (res.advanced) {
      const act = acts[res.state.actIndex]
      if (act) {
        setMsgs(m => [
          ...m,
          {
            role: 'ai',
            text: formatActHookMessage(act),
            tag: `手动推进 · 第 ${res.state.actIndex + 1} 幕 · ${act.title}`,
          },
        ])
      }
    }
  }

  const handleRestartStory = () => {
    if (!isLive()) return
    const next = restartAutoStory(c.id, isLive)
    setStoryState(next)
    const act = acts[0]
    if (act) {
      setMsgs(m => [...m, { role: 'ai', text: formatActHookMessage(act), tag: `重开主线 · 第 1 幕 · ${act.title}` }])
    }
  }

  // 接入状态变为已接入后，清掉之前「还没接入」的提示
  React.useEffect(() => {
    if (agentConnected) setShortHint('')
  }, [agentConnected])

  const handleCopyShortCommand = async () => {
    if (!isLive()) return
    if (!agentConnected) {
      setShortHint('还没接入 Agent：先复制接入配置并在支持 MCP 的客户端完成一次调用，服务端检测到真实接入后即可复制短指令。')
      setShowAgentGuide(true)
      setShowBondDrawer(false)
      setShowBriefing(false)
      return
    }
    let ok = false
    try {
      ok = await copyPlainText(getShortCommand(c))
    } catch {
      ok = false
    }
    if (!isLive()) return
    if (!ok) {
      // 复制失败：不显示「已复制」，改为引导手动复制
      setCopiedShort(false)
      setShortHint('自动复制受限：请手动选中上方「管我一下 + 短码」文本复制（部分浏览器需要 HTTPS 或剪贴板授权）。')
      return
    }
    setCopiedShort(true)
    setShortHint('')
    schedule(() => setCopiedShort(false), 1800)
  }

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
      storyBackground: c.howMet || c.desc,
      playerRole: {
        title: '你的身份牌',
        callYou: c.callShort || c.callYou,
        summary: c.relationshipStageNote || c.desc,
      },
      relationships:
        c.groupCast && c.groupCast.length > 0
          ? c.groupCast.map(m => ({ from: m.name, role: '', callYou: m.callYou, relation: m.relation, bond: m.tag }))
          : [{ from: c.name, role: '', callYou: c.callShort || c.callYou, relation: c.relationLine, bond: c.identity }],
      knownClues: (c.memories || []).map((m, i) =>
        typeof m === 'string' ? { title: `记忆碎片 ${i + 1}`, detail: m } : { title: m.title || '线索', detail: m.detail || '' }
      ),
    }
  }, [c])

  if (!validateByokConfig(byokConfig).ok) {
    return (
      <AppShell>
        <div className="max-w-2xl mx-auto pt-2">
          <PageHead title={`与 ${c.name} 试聊`} back="/app" />
          <ByokConfigCard
            onSaved={cfg => { setByokConfig(cfg); setShowByokPanel(false) }}
            onCleared={() => setByokConfig(loadByokConfig())}
            onCopyPrompt={handleCopyFullPrompt}
          />
          <p className="mt-3 text-xs text-obsidian/50">配置成功后会自动进入可聊状态；模型配置只保存在本机。</p>
        </div>
      </AppShell>
    )
  }

  return (
    <AppShell>
      <div className="max-w-2xl mx-auto pt-2">
        <PageHead
          title={`与 ${c.name} 试聊`}
          subtitle={`${c.typeLabel || c.category} · 喊你「${c.callShort || c.callYou}」`}
          back={`/app/char/${c.id}`}
        />
        <div
          className="bg-white rounded-3xl border border-black/[0.06] shadow-sm flex flex-col overflow-hidden"
          style={{ height: 'calc(100vh - 230px)', minHeight: '480px' }}
        >
          {/* character header */}
          <div className="flex flex-wrap items-center gap-2.5 p-4 border-b border-black/[0.06]">
            <div className="avatar w-12 h-12 text-lg font-black text-white rounded-xl shrink-0 overflow-hidden" style={{ background: c.grad }}>
              {c.coverImage ? (
                <img
                  src={c.coverImage}
                  alt={c.name}
                  className={c.isCustomCover ? 'relative z-10 w-full h-full object-cover' : 'relative z-10 w-full h-full object-contain p-1'}
                />
              ) : (
                <span className="relative z-10">{c.name.slice(0, 1)}</span>
              )}
            </div>
            <div className="flex-1 min-w-[140px]">
              <div className="font-bold text-obsidian truncate">
                {c.name}{' '}
                <span className="text-obsidian/40 text-xs font-normal">
                  {typeof c.age === 'number' ? `${c.age}岁` : c.age || '群像'}
                </span>
              </div>
              <div className="text-[11px] text-plum font-medium truncate">
                ● 外部 MCP 后台静默同步 · 对话正文零数值暴露
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowBondDrawer(v => !v)
                setShowBriefing(false)
              }}
              className={`chip !py-1.5 !text-xs ${showBondDrawer ? 'active' : ''}`}
            >
              <AppIcon name="link" size={13} />
              后台 MCP 状态 · {bondSchema.length}项
            </button>
            <button type="button" className="chip !py-1.5 !text-xs" onClick={() => setShowByokPanel(v => !v)}>模型配置</button>
            <button
              type="button"
              onClick={() => {
                setShowBriefing(v => !v)
                setShowBondDrawer(false)
              }}
              className={`chip !py-1.5 !text-xs ${showBriefing ? 'active' : ''}`}
            >
              <AppIcon name="account book" size={13} />
              {showBriefing ? '收起剧本' : '剧本速查'}
            </button>
            <button onClick={() => setMsgs(initialMsgs)} className="chip !py-1.5 !text-xs">
              <AppIcon name="refresh" size={13} />重开
            </button>
          </div>
          {showByokPanel && (
            <div className="mt-3">
              <ByokConfigCard
                compact
                onSaved={cfg => { setByokConfig(cfg); setShowByokPanel(false) }}
                onCleared={() => setByokConfig(loadByokConfig())}
                onCopyPrompt={handleCopyFullPrompt}
              />
            </div>
          )}

          {/* A. 世界时钟控制条：此刻状态胶囊 + 时间沉浸开关 */}
          <div className="px-4 py-2.5 border-b border-black/[0.05] bg-white">
            <WorldClockControls character={c} />
            <LocationContextControls character={c} onContextChange={setLocationContext} />
          </div>

          {/* B + C. 自动主线推进 + Agent 短指令 */}
          <div className="px-4 py-2 bg-surface/70 border-b border-black/[0.05] flex flex-wrap items-center gap-x-3 gap-y-2 text-[11px]">
            <label className="inline-flex items-center gap-1.5 font-bold text-obsidian cursor-pointer select-none">
              <input
                type="checkbox"
                data-testid="autostory-toggle"
                checked={storyState.enabled}
                onChange={handleToggleAutoStory}
                className="accent-plum"
              />
              <AppIcon name="target" size={13} className="text-plum" />
              自动主线推进
            </label>
            {storyState.enabled && currentAct ? (
              <>
                <span
                  data-testid="autostory-current"
                  className="px-2.5 py-1 rounded-full bg-white border border-plum/20 text-plum font-bold"
                >
                  当前：第 {storyIndex + 1} 幕 · {currentAct.title}
                </span>
                <span className="text-obsidian/45">
                  本幕有效对话 {Math.min(storyState.turnsInAct, AUTO_ADVANCE_TURNS)}/{AUTO_ADVANCE_TURNS} 轮后自动推进
                </span>
                <button
                  type="button"
                  data-testid="manual-advance-act"
                  onClick={handleManualAdvance}
                  disabled={isLastAct}
                  className="chip !py-1 !px-2.5 !text-[11px] disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {isLastAct ? '已是最后一幕' : '手动推进下一幕'}
                  {!isLastAct && <AppIcon name="right" size={11} />}
                </button>
                {isLastAct && (
                  <button
                    type="button"
                    data-testid="restart-story"
                    onClick={handleRestartStory}
                    className="chip !py-1 !px-2.5 !text-[11px]"
                  >
                    回到第 1 幕
                  </button>
                )}
              </>
            ) : (
              <span className="text-obsidian/45">关闭中 · 保持一问一答</span>
            )}
            <span className="ml-auto inline-flex flex-wrap items-center gap-1.5">
              <span
                data-testid="chat-agent-status"
                className={`px-2 py-0.5 rounded-full font-bold ${
                  agentConnected
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                    : 'bg-white text-obsidian/55 border border-black/[0.08]'
                }`}
              >
                {agentConnected ? '已接入 ✓' : 'Agent 未接入'}
              </span>
              <button
                type="button"
                data-testid="chat-copy-short-command"
                onClick={handleCopyShortCommand}
                className="chip !py-1 !px-2.5 !text-[11px]"
              >
                <AppIcon name={copiedShort ? 'selected' : agentConnected ? 'content' : 'lock'} size={11} />
                {copiedShort ? '已复制短指令' : '复制短指令'}
              </button>
              <button
                type="button"
                data-testid="toggle-agent-guide"
                onClick={() => {
                  setShowAgentGuide(v => !v)
                  setShowBondDrawer(false)
                  setShowBriefing(false)
                }}
                className={`chip !py-1 !px-2.5 !text-[11px] ${showAgentGuide ? 'active' : ''}`}
              >
                <AppIcon name="link" size={11} />
                {showAgentGuide ? '收起接入引导' : '首次接入引导'}
              </button>
            </span>
          </div>
          {shortHint && (
            <div
              data-testid="chat-short-hint"
              className="px-4 py-2 bg-amber-50 text-amber-800 text-[11px] font-semibold border-b border-amber-100 leading-relaxed"
            >
              {shortHint}
            </div>
          )}
          {showAgentGuide && (
            <div className="px-4 py-3.5 bg-[#f7f5fd] border-b border-plum/15 max-h-80 overflow-y-auto">
              <AgentAccessCard character={c} compact />
            </div>
          )}

          {/* format legend */}
          <div className="px-4 py-2 bg-surface/80 border-b border-black/[0.05] flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-obsidian/55 font-medium">已启用第一人称分层格式 · 属性仅在后台静默演化：</span>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="px-2 py-0.5 rounded-md font-bold bg-[#ece8fa] text-[#5747a8]">环境 场景</span>
              <span className="px-2 py-0.5 rounded-md font-bold bg-white text-obsidian/65 border border-black/[0.06]">动作 神态</span>
              <span className="px-2 py-0.5 rounded-md font-bold bg-white text-obsidian border border-black/[0.08]">正文 = 真实说出口的话</span>
            </div>
          </div>
          {/* collapsible 外部 MCP 静默档案抽屉（非聊天正文） */}
          {showBondDrawer && (
            <div className="px-4 py-3.5 bg-[#f7f5fd] border-b border-plum/15 space-y-3 max-h-72 overflow-y-auto text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-black text-obsidian">
                  <AppIcon name="lock" size={13} className="text-plum" />
                  <span>{bondChemistry.title}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded-full bg-white text-plum text-[10px] font-bold border border-plum/15">
                    {bond?.moodTag || '已对齐开场状态'}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-obsidian text-white text-[10px] font-bold">
                    MCP 同步 {bond?.turnCount || 0} 轮
                  </span>
                </div>
              </div>

              <div className="text-[11px] text-obsidian/65 leading-relaxed">
                每次对话前后 Agent 会静默调用 <code className="px-1 py-0.5 rounded bg-white text-plum font-mono text-[10px]">get_persona_state</code> / <code className="px-1 py-0.5 rounded bg-white text-plum font-mono text-[10px]">update_bond_metrics</code> 参考并微调；玩家只读不可手动修改，聊天框内绝不输出数值。
              </div>

              {c.groupCast && c.groupCast.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-bold text-plum">对象视角：</span>
                  {c.groupCast.map(m => {
                    const isSel = activeMember === m.name
                    return (
                      <button
                        key={m.name}
                        type="button"
                        onClick={() => setActiveMember(m.name)}
                        className="px-2.5 py-1 rounded-full text-[11px] font-bold transition"
                        style={
                          isSel
                            ? { background: '#6a4bd0', color: '#fff' }
                            : { background: '#fff', color: '#080909', border: '1px solid rgba(8,9,9,.08)' }
                        }
                      >
                        {m.name}
                      </button>
                    )
                  })}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {bondSchema.map(m => {
                  const val = activeBondValues?.[m.key] ?? m.initialValue ?? 50
                  return (
                    <div key={m.key} className="rounded-xl bg-white p-2.5 border border-black/[0.05]">
                      <div className="flex items-center justify-between gap-1">
                        <span
                          className="text-[10px] font-bold px-1.5 py-0.5 rounded"
                          style={{ background: m.badgeBg || '#ece8fa', color: m.badgeText || '#5747a8' }}
                        >
                          {m.label}
                        </span>
                        <span className="text-xs font-black text-obsidian tabular-nums">{val}</span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full rounded-full overflow-hidden bg-black/[0.07]">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{ width: `${Math.max(0, Math.min(100, val))}%`, background: m.barColor || '#6a4bd0' }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>

              {bond?.eventLogs && bond.eventLogs[0] && (
                <div className="rounded-xl bg-white/90 px-3 py-2 border border-plum/15 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-obsidian/80 font-medium">
                    最近一次静默微调：
                    {bond.eventLogs[0].memberName ? `[${bond.eventLogs[0].memberName}] ` : ''}
                    {bond.eventLogs[0].note}
                  </span>
                  <span className="text-[10px] font-mono text-plum">
                    {Object.entries(bond.eventLogs[0].deltas || {})
                      .map(([k, d]) => `${bondSchema.find(s => s.key === k)?.label || k}${d >= 0 ? `+${d}` : d}`)
                      .join(' · ')}
                  </span>
                </div>
              )}
            </div>
          )}
          {/* collapsible 剧本杀速查抽屉 */}
          {showBriefing && (
            <div className="px-4 py-3.5 bg-lavender/45 border-b border-plum/15 space-y-2.5 max-h-64 overflow-y-auto text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-black text-obsidian">{briefing.bookTitle}</span>
                <span className="px-2 py-0.5 rounded-full bg-white text-plum text-[10px] font-bold">
                  喊你：{briefing.playerRole?.callYou || c.callShort || c.callYou}
                </span>
              </div>
              <p className="text-obsidian/80 leading-relaxed whitespace-pre-line">{briefing.storyBackground}</p>
              {briefing.playerRole?.summary && (
                <div className="rounded-xl bg-white/90 p-2.5 border border-plum/15">
                  <div className="text-[10px] font-bold text-plum mb-0.5">{briefing.playerRole.title}</div>
                  <div className="text-[11px] text-obsidian/80 leading-relaxed whitespace-pre-line">{briefing.playerRole.summary}</div>
                </div>
              )}
              {briefing.relationships?.length > 0 && (
                <div className="grid sm:grid-cols-2 gap-1.5">
                  {briefing.relationships.map((r, idx) => (
                    <div key={idx} className="rounded-xl bg-white p-2.5 border border-black/[0.05]">
                      <div className="flex items-center justify-between gap-1 font-bold text-obsidian">
                        <span>{r.from}{r.role ? ` · ${r.role}` : ''}</span>
                        <span className="text-[10px] text-plum">喊你「{r.callYou}」</span>
                      </div>
                      <div className="text-[11px] text-obsidian/65 mt-0.5">{r.relation}{r.bond ? ` · ${r.bond}` : ''}</div>
                    </div>
                  ))}
                </div>
              )}
              {briefing.knownClues?.length > 0 && (
                <div className="rounded-xl bg-white/80 p-2.5 space-y-1">
                  <div className="text-[10px] font-bold text-plum">已知开本线索</div>
                  {briefing.knownClues.map((clue, i) => (
                    <div key={i} className="text-[11px] text-obsidian/75">
                      <span className="font-bold text-obsidian">· {clue.title}：</span>
                      {clue.detail}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {/* messages */}
          <div ref={msgBoxRef} className="flex-1 overflow-y-auto scrollbar-none p-5 space-y-4">
            {msgs.map((m, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className={`flex gap-3 ${m.role === 'user' ? 'flex-row-reverse' : ''}`}
              >
                {m.role === 'ai' && (
                  <div className="avatar w-9 h-9 text-xs font-black text-white rounded-xl shrink-0 self-start overflow-hidden" style={{ background: c.grad }}>
                    {c.coverImage ? (
                      <img
                        src={c.coverImage}
                        alt={c.name}
                        className={c.isCustomCover ? 'relative z-10 w-full h-full object-cover' : 'relative z-10 w-full h-full object-contain p-0.5'}
                      />
                    ) : (
                      <span className="relative z-10">{c.name.slice(0, 1)}</span>
                    )}
                  </div>
                )}
                <div className={`flex flex-col max-w-[78%] min-w-0 ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                  {m.role === 'ai' && m.tag && (
                    <span
                      data-testid="ai-msg-tag"
                      className="mb-1 px-2 py-0.5 rounded-full bg-[#ece8fa] text-[#5747a8] text-[10px] font-bold"
                    >
                      {m.tag}
                    </span>
                  )}
                  <div
                    className={`px-4 py-3 rounded-2xl text-sm leading-relaxed ${
                      m.role === 'ai' ? 'bg-surface text-obsidian rounded-tl-sm' : 'bg-plum text-white rounded-tr-sm'
                    }`}
                  >
                    {m.role === 'ai' ? <FormattedChatContent text={m.text} /> : m.text}
                  </div>
                  {m.role === 'user' && m.delivery && (
                    <span
                      data-testid={`msg-delivery-${m.delivery}`}
                      className={`mt-1 text-[10px] font-semibold ${
                        m.delivery === 'offline' ? 'text-amber-700' : 'text-emerald-700'
                      }`}
                    >
                      {m.delivery === 'offline' ? '已送达 · 他睡了，还没看到' : '已读 · 他刚醒看到'}
                    </span>
                  )}
                </div>
                {m.role === 'user' && (
                  <div className="w-9 h-9 rounded-xl bg-lavender text-plum font-bold grid place-items-center text-xs shrink-0 self-start">
                    我
                  </div>
                )}
              </motion.div>
            ))}
          </div>
          {/* input */}
          <div className="p-4 border-t border-black/[0.06]">
            {error && <div className="mb-3 rounded-xl bg-rose-50 p-3 text-xs text-rose-700" role="alert">{error}<button type="button" className="ml-2 underline font-bold" onClick={() => sendText(msgs.filter(m => m.role === 'user').at(-1)?.text || input)}>重试</button></div>}
            {stopped && <div className="mb-3 text-xs text-obsidian/55">已停止生成</div>}
            {!generating && msgs.at(-1)?.role === 'ai' && msgs.some(m => m.role === 'user') && <div className="mb-3 flex flex-wrap gap-2"><button type="button" className="chip min-h-[44px]" onClick={() => sendText(msgs.filter(m => m.role === 'user').at(-1).text, { regenerate: true })}>重新生成</button><button type="button" className="chip min-h-[44px]" onClick={() => sendText(msgs.filter(m => m.role === 'user').at(-1).text, { regenerate: true, emergency: true })}>聊崩急救</button></div>}
            <div className="flex items-center gap-2">
              <button
                onClick={() => sendText('今天有点累了，想听你说话。')}
                className="chip min-h-[44px] min-w-[44px] !px-3"
                aria-label="发送快捷问候"
                title="发送快捷问候"
              >
                <AppIcon name="smail" size={16} />
              </button>
              <input
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && send()}
                placeholder={
                  worldState.canReply
                  ? '输入你想说的话……'
                    : `${c.name} 睡着了，留言会在醒来后补回……`
                }
                data-testid="chat-input"
                className="flex-1 rounded-2xl bg-surface border border-black/[0.08] px-4 py-3 text-sm text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35"
              />
              <button onClick={generating ? stop : send} className="btn-primary w-12 h-12 grid place-items-center rounded-2xl" aria-label={generating ? '停止生成' : '发送'} data-testid="chat-send">
                <AppIcon name={generating ? 'stop' : 'send'} size={18} />
              </button>
            </div>
            <div className="flex items-center justify-center flex-wrap gap-2 mt-3">
              {['抱一下你', '别人约我喝咖啡', '嘴再硬一句试试', '今天发生件委屈事', '晚上记得早点睡'].map(t => (
                <button key={t} onClick={() => sendText(t)} className="chip min-h-[44px] !py-1 !px-3 !text-[11px]">
                  {t}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  )
}
